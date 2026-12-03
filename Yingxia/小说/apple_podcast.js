// ShunSources v5.7 -> Yingxia / CatVod QuickJS pilot port.
// Standalone Yingxia QuickJS spider: no bare "catvod" module import is required.
// Adapted from the user's supplied podcast.js. The original source's RSS and
// Apple Podcasts directory logic is retained; SSTS host calls are replaced by
// Yingxia's asynchronous Yingxia net API.

const TOPICS = ["新闻", "故事", "文化", "科技", "历史", "商业"];
const DIRECTORY = "https://itunes.apple.com/search";
const SOURCE_REFERER = "https://itunes.apple.com/";

function cleanString(value) {
  return String(value == null ? "" : value).trim();
}

function normalizeHttp(value) {
  let url = cleanString(value);
  if (url.startsWith("//")) url = "https:" + url;
  return /^https?:\/\/[^/\s?#]+[^\s]*$/i.test(url) ? url : "";
}

function decodeEntities(value) {
  return cleanString(value)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function element(xml, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp("<" + escaped + "(?=[\\s>])[^>]*>([\\s\\S]*?)<\\/" + escaped + "\\s*>", "i");
  const match = re.exec(xml || "");
  return match ? match[1] : "";
}

function attribute(tag, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp("\\s" + escaped + "\\s*=\\s*([\"'])([\\s\\S]*?)\\1", "i");
  const match = re.exec(tag || "");
  return match ? match[2] : "";
}

function xmlText(value) {
  let raw = cleanString(value);
  const cdata = /^<!\[CDATA\[([\s\S]*)\]\]>$/.exec(raw);
  if (cdata) raw = cdata[1];
  return decodeEntities(raw).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function safeVodText(value) {
  return cleanString(value).replace(/[#＃]/g, "＃").replace(/[$＄]/g, "＄").replace(/[\r\n]+/g, " ");
}

function makeBookId(feedUrl) {
  return "rss:" + encodeURIComponent(feedUrl);
}

function feedFromBookId(bookId) {
  const prefix = "rss:";
  if (!String(bookId).startsWith(prefix)) throw new Error("播客条目 ID 无效");
  return decodeURIComponent(String(bookId).slice(prefix.length));
}

function makeEpisodeId(mediaUrl) {
  return "episode:" + encodeURIComponent(mediaUrl);
}

function mediaFromEpisodeId(episodeId) {
  const prefix = "episode:";
  if (!String(episodeId).startsWith(prefix)) throw new Error("播客章节 ID 无效");
  const url = normalizeHttp(decodeURIComponent(String(episodeId).slice(prefix.length)));
  if (!url) throw new Error("RSS 没有提供有效的音频地址");
  return url;
}

function buildVod(book) {
  return {
    vod_id: makeBookId(book.bookUrl),
    vod_name: book.title || "RSS 播客",
    vod_pic: book.coverUrl || "",
    vod_director: book.author || "",
    vod_actor: book.artist || "",
    vod_content: book.intro || "",
    vod_remarks: "播客 / RSS"
  };
}

class ShunApplePodcast {
  // Yingxia QuickJS JS Spider contract (Docs/DEVELOPMENT.md, "JS Spider runtime").
  // These method names and JSON-string return values are the host-facing API.
  init(ext) {
    this.ext = ext == null ? {} : ext;
  }

  async home(filter) {
    return JSON.stringify(await this.homeContent(filter));
  }

  async homeVod() {
    return JSON.stringify({ list: [] });
  }

  async category(tid, pg, filter, extend) {
    return JSON.stringify(await this.categoryContent(tid, pg, filter, extend));
  }

  async detail(id) {
    return JSON.stringify(await this.detailContent([id]));
  }

  async search(key, quick, pg) {
    return JSON.stringify(await this.searchContent(key, pg == null ? "1" : pg, quick));
  }

  async play(flag, id, flags) {
    return JSON.stringify(await this.playerContent(flag, id, flags));
  }

  async requestText(url, options = {}) {
    if (!this.net || typeof this.net.req !== "function") {
      throw new Error("当前 Yingxia JavaScript 运行时没有提供 CatVod net.req");
    }
    const response = await this.net.req(url, Object.assign({ timeout: 20000 }, options));
    const status = Number(response && response.code);
    if (status && (status < 200 || status >= 300)) {
      throw new Error("请求失败 HTTP " + status + "：" + url);
    }
    if (response && response.error) throw new Error(String(response.error));
    const body = response && response.content;
    if (typeof body === "string") return body;
    if (body == null) throw new Error("服务器没有返回正文：" + url);
    // The CatVod QuickJS contract normally returns text for a text request.
    // Keep a defensive conversion for runtimes which expose a byte-like value.
    if (body instanceof ArrayBuffer) {
      return new TextDecoder("utf-8").decode(new Uint8Array(body));
    }
    if (ArrayBuffer.isView(body)) {
      return new TextDecoder("utf-8").decode(body);
    }
    return String(body);
  }

  async requestJson(url, options = {}) {
    const text = await this.requestText(url, options);
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new Error("接口没有返回有效 JSON：" + (error && error.message ? error.message : error));
    }
  }

  async readFeed(feedUrl, includeEpisodes) {
    const xml = await this.requestText(feedUrl, {
      headers: { Accept: "application/rss+xml, application/xml, text/xml, */*" }
    });

    // Protect CDATA from XML tag-boundary searches, as in ShunSources v5.7.
    const sections = [];
    const safeXml = xml
      .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, part => "\u0001" + (sections.push(part) - 1) + "\u0002")
      .replace(/<!--[\s\S]*?-->/g, "");

    const restore = value => String(value || "").replace(/\u0001(\d+)\u0002/g, (_, index) => sections[Number(index)] || "");
    const field = (block, tag) => xmlText(restore(element(block, tag)));
    const channel = element(safeXml, "channel");
    if (!channel) throw new Error("这个链接没有返回播客 RSS 频道");

    const metadata = channel.replace(/<item(?:\s[^>]*)?>[\s\S]*?<\/item\s*>/gi, "");
    const artTag = /<itunes:image\s[^>]*>/i.exec(metadata);
    const imageFromTag = artTag ? normalizeHttp(decodeEntities(attribute(artTag[0], "href"))) : "";
    const imageFromImage = normalizeHttp(field(element(metadata, "image"), "url"));

    const detail = {
      title: field(metadata, "title") || "RSS 播客",
      author: field(metadata, "itunes:author") || field(metadata, "managingEditor"),
      intro: field(metadata, "description").replace(/\s+/g, " ").trim(),
      coverUrl: imageFromTag || imageFromImage,
      episodes: []
    };

    if (!includeEpisodes) return detail;

    const itemRe = /<item(?:\s[^>]*)?>([\s\S]*?)<\/item\s*>/gi;
    const seen = Object.create(null);
    let itemMatch;
    while ((itemMatch = itemRe.exec(channel))) {
      const itemXml = itemMatch[1];
      const enclosureRe = /<enclosure\s(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
      let enclosure;
      while ((enclosure = enclosureRe.exec(itemXml))) {
        const mime = attribute(enclosure[0], "type").toLowerCase();
        const mediaUrl = normalizeHttp(decodeEntities(attribute(enclosure[0], "url")));
        if (!mediaUrl) continue;
        if (!/^audio\//.test(mime) && !/\.(mp3|m4a|m4b|aac|ogg|opus|wav|flac|m3u8)(?:[?#]|$)/i.test(mediaUrl)) continue;
        if (!seen[mediaUrl]) {
          seen[mediaUrl] = true;
          detail.episodes.push({
            title: field(itemXml, "title") || "第 " + (detail.episodes.length + 1) + " 期",
            url: mediaUrl
          });
        }
        break;
      }
    }

    if (!detail.episodes.length) throw new Error("RSS 中没有可播放的音频附件");
    return detail;
  }

  async searchDirectory(query, country) {
    const url = DIRECTORY + "?media=podcast&entity=podcast&limit=40&country=" + country + "&term=" + encodeURIComponent(query);
    const data = await this.requestJson(url, { headers: { Referer: SOURCE_REFERER } });
    const books = [];
    const seen = Object.create(null);
    (data.results || []).forEach(row => {
      const feedUrl = normalizeHttp(row.feedUrl);
      const title = row.collectionName || row.trackName;
      if (!feedUrl || !title || seen[feedUrl]) return;
      seen[feedUrl] = true;
      books.push({
        bookUrl: feedUrl,
        title,
        author: row.artistName || "",
        coverUrl: normalizeHttp(row.artworkUrl600) || normalizeHttp(row.artworkUrl100) || normalizeHttp(row.artworkUrl60),
        intro: ""
      });
    });
    return books;
  }

  async searchBooks(keywords) {
    const query = cleanString(keywords);
    if (!query) return [];

    // Preserve the original source behaviour: a pasted HTTP(S)/feed:// URL is
    // treated as a direct RSS feed; a normal term goes to Apple's directory.
    const possibleFeed = normalizeHttp(query.replace(/^feed:\/\//i, "https://"));
    if (possibleFeed) {
      const detail = await this.readFeed(possibleFeed, false);
      return [{
        bookUrl: possibleFeed,
        title: detail.title,
        author: detail.author,
        coverUrl: detail.coverUrl,
        intro: detail.intro
      }];
    }

    let books = await this.searchDirectory(query, "cn");
    if (!books.length) books = await this.searchDirectory(query, "us");
    return books;
  }

  async homeContent() {
    return {
      class: TOPICS.map(topic => ({ type_id: topic, type_name: topic }))
    };
  }

  async categoryContent(tid, pg) {
    const page = Number(pg) || 1;
    if (page > 1 || TOPICS.indexOf(String(tid)) < 0) return { list: [], pagecount: 1 };
    const books = await this.searchDirectory(String(tid), "cn");
    return { list: books.map(buildVod), page: 1, pagecount: 1 };
  }

  async searchContent(key, pg, quick) {
    // CatVod callers have used both (key, quick) and (key, pg, quick).
    if (typeof pg === "boolean") {
      quick = pg;
      pg = "1";
    }
    const page = Number(pg) || 1;
    if (page > 1) return { list: [], page: page, pagecount: 1 };
    const books = await this.searchBooks(key);
    return { list: books.map(buildVod), page: 1, pagecount: 1 };
  }

  async detailContent(ids) {
    const list = [];
    for (const id of (ids || [])) {
      const feedUrl = normalizeHttp(feedFromBookId(id));
      if (!feedUrl) throw new Error("播客 RSS 地址无效");
      const detail = await this.readFeed(feedUrl, true);
      const vod = buildVod({
        bookUrl: feedUrl,
        title: detail.title,
        author: detail.author,
        coverUrl: detail.coverUrl,
        intro: detail.intro
      });
      vod.vod_play_from = "RSS 音频";
      vod.vod_play_url = detail.episodes.map(episode =>
        safeVodText(episode.title) + "$" + makeEpisodeId(episode.url)
      ).join("#");
      list.push(vod);
    }
    return { list };
  }

  playerContent(flag, id) {
    const mediaUrl = mediaFromEpisodeId(id);
    const result = { parse: 0, url: mediaUrl };
    if (/\.m3u8(?:[?#]|$)/i.test(mediaUrl)) result.format = "application/x-mpegURL";
    else if (/\.(mp3|mpeg)(?:[?#]|$)/i.test(mediaUrl)) result.format = "audio/mpeg";
    else if (/\.(m4a|m4b|mp4)(?:[?#]|$)/i.test(mediaUrl)) result.format = "audio/mp4";
    return result;
  }
}

// Yingxia invokes the JavaScript module's default export as a factory function.
// Return a spider instance here; do not export the class itself as the default.
export default function createShunApplePodcast() {
  const spider = new ShunApplePodcast();
  // Preserve a host-provided network adapter if the loader binds it to the
  // factory call. Some loaders attach it to the returned spider afterwards.
  if (typeof this !== "undefined" && this && this.net) spider.net = this.net;
  return spider;
}
