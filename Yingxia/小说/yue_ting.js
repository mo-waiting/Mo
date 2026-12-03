// ShunSources v5.7 -> Yingxia QuickJS port of 悦听有声书.
// Standalone Yingxia QuickJS spider: no bare "catvod" module import is required.
// The source uses public WordPress pages and AudioIgniter playlist JSON.
// SSTS host.getString/parseHtml calls have been replaced with async Yingxia net.req
// plus narrowly-scoped HTML extraction for this site's documented page structure.

const SITE = "https://www.ytysxs.com/";
const CATEGORIES = [
  ["首页推荐", ""],
  ["仙侠", "xianxia/"],
  ["玄幻", "xuanhuan/"],
  ["历史", "lishi/"],
  ["言情", "yanqing/"],
  ["都市", "dushi/"],
  ["灵异", "kbly/"],
  ["科幻", "kehuan/"],
  ["完结", "tag/wanjie/"]
];
const PAGE_SIZE = 20;

function text(value) {
  return String(value == null ? "" : value).replace(/\s+/g, " ").trim();
}

function decodeEntities(value) {
  return String(value == null ? "" : value)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => codePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => codePoint(parseInt(d, 10)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function codePoint(number) {
  if (!Number.isFinite(number) || number < 0 || number > 0x10ffff) return "";
  if (number <= 0xffff) return String.fromCharCode(number);
  number -= 0x10000;
  return String.fromCharCode(0xd800 + (number >> 10), 0xdc00 + (number & 0x3ff));
}

function attr(tag, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp("(?:^|\\s)" + escaped + "\\s*=\\s*([\\\"'])([\\s\\S]*?)\\1", "i");
  const match = re.exec(tag || "");
  return match ? decodeEntities(match[2]) : "";
}

function absoluteUrl(value, base = SITE) {
  const raw = text(value);
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^\/\//.test(raw)) {
    const protocol = (/^(https?):/i.exec(base) || ["", "https"])[1];
    return protocol + ":" + raw;
  }
  const originMatch = /^(https?:\/\/[^/]+)/i.exec(base);
  if (!originMatch) return "";
  if (raw.charAt(0) === "/") return originMatch[1] + raw;
  const cleanBase = String(base).split("#")[0].split("?")[0];
  const directory = cleanBase.slice(0, cleanBase.lastIndexOf("/") + 1);
  return directory + raw;
}

function plainText(html) {
  return decodeEntities(String(html || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, " ")
    .replace(/<br\s*\/?\s*>/gi, " ")
    .replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ").trim();
}

// Return the complete element matching a class token, including nested divs.
// This avoids relying on SSTS' Jsoup-like document API inside Yingxia QuickJS.
function elementByClass(html, className) {
  const openTag = /<([a-z][a-z0-9:-]*)\b[^>]*>/gi;
  let match;
  while ((match = openTag.exec(html || ""))) {
    const classValue = attr(match[0], "class").split(/\s+/);
    if (classValue.indexOf(className) < 0) continue;
    const tag = match[1];
    const start = openTag.lastIndex;
    const tokenRe = new RegExp("<\\/?" + tag + "\\b[^>]*>", "gi");
    tokenRe.lastIndex = start;
    let depth = 1;
    let token;
    while ((token = tokenRe.exec(html))) {
      const value = token[0];
      if (/^<\//.test(value)) depth--;
      else if (!/\/>$/.test(value)) depth++;
      if (depth === 0) return html.slice(start, token.index);
    }
    return html.slice(start);
  }
  return "";
}

function firstTag(html, tagName) {
  const re = new RegExp("<" + tagName + "\\b[^>]*>([\\s\\S]*?)<\\/" + tagName + "\\s*>", "i");
  const match = re.exec(html || "");
  return match ? match[1] : "";
}

function allTags(html, tagName) {
  const result = [];
  const re = new RegExp("<" + tagName + "\\b[^>]*>([\\s\\S]*?)<\\/" + tagName + "\\s*>", "gi");
  let match;
  while ((match = re.exec(html || ""))) result.push({ full: match[0], inner: match[1], index: match.index });
  return result;
}

function parseBookInfo(rawTitle) {
  const segments = text(rawTitle).split("|");
  const titlePart = segments[0] || "";
  const titleMatch = /《([^》]+)》/.exec(titlePart);
  let author = "";
  let artist = "";
  for (let i = 1; i < segments.length; i++) {
    const part = text(segments[i]);
    if (/著$/.test(part)) author = part.replace(/著$/, "");
    if (/播$/.test(part)) artist = part.replace(/播$/, "");
  }
  const title = titleMatch ? titleMatch[1] : titlePart.replace(/有[聲声](?:書|书)?(?:小說|小说)?/g, "").trim();
  return { title: title || text(rawTitle), author, artist };
}

function bookId(url) { return "book:" + encodeURIComponent(url); }
function urlFromBookId(id) {
  const value = String(id || "");
  if (!value.startsWith("book:")) throw new Error("悦听有声书：书籍 ID 无效");
  return absoluteUrl(decodeURIComponent(value.slice(5)));
}
function episodeId(url) { return "audio:" + encodeURIComponent(url); }
function urlFromEpisodeId(id) {
  const value = String(id || "");
  if (!value.startsWith("audio:")) throw new Error("悦听有声书：章节 ID 无效");
  const url = absoluteUrl(decodeURIComponent(value.slice(6)));
  if (!url) throw new Error("悦听有声书：音频地址无效");
  return url;
}

function toVod(book) {
  return {
    vod_id: bookId(book.bookUrl),
    vod_name: book.title || "未命名有声书",
    vod_pic: book.coverUrl || "",
    vod_director: book.author || "",
    vod_actor: book.artist || "",
    vod_content: book.intro || "",
    vod_remarks: book.status || "有声书"
  };
}

function safeEpisodeTitle(value) {
  return text(value).replace(/[$＄]/g, "＄").replace(/[#＃]/g, "＃").replace(/[\r\n]+/g, " ");
}

function imageFromBlock(html, base) {
  const images = /<img\b[^>]*>/gi;
  let match;
  while ((match = images.exec(html || ""))) {
    for (const key of ["data-src", "data-original", "src"]) {
      const url = absoluteUrl(attr(match[0], key), base);
      if (url) return url;
    }
  }
  const anchors = /<a\b[^>]*>/gi;
  while ((match = anchors.exec(html || ""))) {
    const style = attr(match[0], "style");
    const bg = /url\([\"']?([^\)\"']+)/i.exec(style);
    if (bg) return absoluteUrl(bg[1], base);
  }
  return "";
}

function findArticleBooks(html, base) {
  const articles = allTags(html, "article");
  const books = [];
  const seen = Object.create(null);
  articles.forEach(article => {
    const anchors = /<a\b[^>]*>([\s\S]*?)<\/a\s*>/gi;
    let link;
    let chosen = null;
    while ((link = anchors.exec(article.inner))) {
      const href = absoluteUrl(attr(link[0].slice(0, link[0].indexOf(">") + 1), "href"), base);
      if (/^https?:\/\/(?:www\.)?ytysxs\.com\/\d+\.html(?:[?#].*)?$/i.test(href)) {
        chosen = { url: href, title: plainText(link[1]) };
        break;
      }
    }
    if (!chosen || seen[chosen.url]) return;
    seen[chosen.url] = true;
    const info = parseBookInfo(chosen.title);
    books.push({
      bookUrl: chosen.url,
      title: info.title,
      author: info.author,
      artist: info.artist,
      coverUrl: imageFromBlock(article.inner, base),
      intro: plainText(elementByClass(article.inner, "archive-content"))
    });
  });
  return books;
}

function getPageNumber(url) {
  const m = /\/page\/(\d+)\//.exec(url) || /[?&]paged=(\d+)/.exec(url);
  return m ? Number(m[1]) : 1;
}

function getPagination(html, currentPage) {
  let maxPage = currentPage;
  const links = /<a\b[^>]*>([\s\S]*?)<\/a\s*>/gi;
  let match;
  while ((match = links.exec(html || ""))) {
    const head = match[0].slice(0, match[0].indexOf(">") + 1);
    const cls = attr(head, "class");
    const num = /^\d+$/.test(plainText(match[1])) ? Number(plainText(match[1])) : getPageNumber(attr(head, "href"));
    if (/page-numbers/.test(cls) && num > maxPage) maxPage = num;
  }
  return Math.max(currentPage, maxPage);
}

function playlistUrls(html, base) {
  const result = [];
  const seen = Object.create(null);
  const tags = /<[a-z][a-z0-9:-]*\b[^>]*>/gi;
  let match;
  while ((match = tags.exec(html || ""))) {
    const value = attr(match[0], "data-tracks-url");
    if (!value) continue;
    const url = absoluteUrl(value, base);
    if (!/^https?:\/\/(?:www\.)?ytysxs\.com\/\?audioigniter_playlist_id=\d+$/i.test(url)) continue;
    if (!seen[url]) { seen[url] = true; result.push(url); }
  }
  return result;
}

class YueTingYouSheng {
  async requestText(url, options = {}) {
    if (!this.net || typeof this.net.req !== "function") throw new Error("当前 Yingxia JavaScript 运行时没有提供 net.req");
    const response = await this.net.req(url, Object.assign({
      timeout: 20000,
      headers: { Referer: SITE }
    }, options));
    const code = Number(response && response.code);
    if (code && (code < 200 || code >= 300)) throw new Error("悦听有声书请求失败 HTTP " + code + "：" + url);
    if (response && response.error) throw new Error(String(response.error));
    if (typeof (response && response.content) !== "string") throw new Error("悦听有声书没有返回文本：" + url);
    return response.content;
  }

  async listPage(url) {
    const html = await this.requestText(url);
    const page = getPageNumber(url);
    return { list: findArticleBooks(html, url).map(toVod), page, pagecount: getPagination(html, page) };
  }

  async homeContent() {
    return { class: CATEGORIES.map((item, index) => ({ type_id: String(index), type_name: item[0] })) };
  }

  async categoryContent(tid, pg) {
    const index = Number(tid);
    if (!Number.isInteger(index) || index < 0 || index >= CATEGORIES.length) return { list: [], page: 1, pagecount: 1 };
    const page = Math.max(1, Number(pg) || 1);
    const slug = CATEGORIES[index][1];
    let url = slug ? absoluteUrl(slug, SITE) : SITE;
    if (page > 1) {
      url = url.replace(/\/$/, "") + "/page/" + page + "/";
    }
    return this.listPage(url);
  }

  async searchContent(key, pg, quick) {
    const query = text(key);
    const page = Math.max(1, Number(typeof pg === "boolean" ? 1 : pg) || 1);
    if (!query) return { list: [], page, pagecount: 1 };
    const url = SITE + "?s=" + encodeURIComponent(query) + (page > 1 ? "&paged=" + page : "");
    return this.listPage(url);
  }

  async detailContent(ids) {
    const list = [];
    for (const id of (ids || [])) {
      const url = urlFromBookId(id);
      const html = await this.requestText(url);
      const content = elementByClass(html, "single-content");
      const heading = elementByClass(html, "entry-title");
      const h1Text = plainText(heading) || plainText(firstTag(html, "h1"));
      const info = parseBookInfo(h1Text);
      let coverUrl = imageFromBlock(elementByClass(content, "wp-caption") || content, url);
      const abstract = elementByClass(content, "abstract");
      let intro = plainText(firstTag(abstract, "fieldset")).replace(/^摘要[：:]?\s*/, "");
      if (!intro) intro = plainText(firstTag(content, "p"));
      let author = info.author;
      let artist = info.artist;
      allTags(content, "p").forEach(p => {
        const raw = plainText(p.inner);
        let m = /^作者[：:]\s*([^，,。；;]+)/.exec(raw);
        if (m) author = m[1];
        m = /^主播[：:]\s*(.+)/.exec(raw);
        if (m) artist = m[1];
      });
      const tags = plainText(elementByClass(html, "tag-links")) + " " + allTags(content, "h6").map(p => plainText(p.inner)).join(" ");
      const status = /完[結结]/.test(tags) ? "完本" : "";
      const playlists = playlistUrls(content, url);
      const episodes = [];
      const seenAudio = Object.create(null);
      for (let i = 0; i < playlists.length; i++) {
        const body = await this.requestText(playlists[i], { headers: { Referer: SITE, Accept: "application/json, text/plain, */*" } });
        let tracks;
        try { tracks = JSON.parse(body); } catch (error) { throw new Error("悦听有声书音频目录 JSON 解析失败：" + error.message); }
        if (!Array.isArray(tracks)) throw new Error("悦听有声书音频目录格式发生变化");
        tracks.forEach(track => {
          const audio = absoluteUrl(track && track.audio, url);
          if (!audio || seenAudio[audio]) return;
          seenAudio[audio] = true;
          episodes.push({ title: text(track.title) || ("第 " + (episodes.length + 1) + " 段"), url: audio });
          if (!artist && track.subtitle) artist = text(track.subtitle);
          if (!coverUrl) coverUrl = absoluteUrl(track.cover || track.cover_link, url);
        });
      }
      if (!episodes.length) throw new Error("悦听有声书：原站没有返回可播放的 AudioIgniter 音频目录");
      const vod = toVod({
        bookUrl: url,
        title: info.title || h1Text || "未命名有声书",
        author,
        artist,
        coverUrl,
        intro,
        status
      });
      vod.vod_play_from = "悦听有声书";
      vod.vod_play_url = episodes.map(e => safeEpisodeTitle(e.title) + "$" + episodeId(e.url)).join("#");
      list.push(vod);
    }
    return { list };
  }

  playerContent(flag, id) {
    const url = urlFromEpisodeId(id);
    return { parse: 0, url, header: { Referer: SITE } };
  }
}

// Yingxia invokes the JavaScript module's default export as a factory function.
// Return a spider instance here; do not export the class itself as the default.
export default function createYueTingYouSheng() {
  const spider = new YueTingYouSheng();
  // Preserve a host-provided network adapter if the loader binds it to the
  // factory call. Some loaders attach it to the returned spider afterwards.
  if (typeof this !== "undefined" && this && this.net) spider.net = this.net;
  return spider;
}
