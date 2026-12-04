#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""书音 FM（Mekui / ECMS）Yingxia CatVod Python Spider。

基于用户提供的书音 FM 页面 HTML 与其实际加载的前端 JS 资源还原：
- 列表/分类/专辑详情 API：页面同源 /ecmsapi/index.php（默认 https://m.mekui.com）
- 章节列表 API： mod=movie&act=movielist&id=<work_id>&page=<n>&pagesize=50
- 播放地址 API：页面同源 /ecmsapi/index.php?act=wapseries&mod=movie&...
- wapseries 的 token：参数名排序后拼接，追加固定 token 字段，再做 MD5。
- 播放结果优先取 data.SeriesUrl，其次取 data.signed_urls[0]。

重要：api.aikeu.com/api.php 的 kw/sign 是书音服务端返回的上游音频 URL，
本 Spider 不猜测、不重新生成它的 sign；直接将该 URL 交给播放器跟随 HTTP 302。

本文件只依赖 Python 标准库。真实网站请求仍需在 Yingxia 运行环境验证。
"""

import base64
import gzip
import hashlib
import html
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib
from http.cookiejar import CookieJar

try:
    from base.spider import Spider as SpiderBase
except Exception:
    class SpiderBase(object):
        def __init__(self):
            pass


SITE_HOST = "https://m.mekui.com"
API_ROOT = SITE_HOST + "/ecmsapi"
ECMS_TOKEN_SECRET = "056a308c515e16b2fe5a5c631319339cbc60a8ee0e03d016"
ECMS_HMAC_KEY = "2e6520b7f5a45933f384d4457cba21e1a09da1cf74d864786ea3f9a8f4de5f2f"
PAGE_SIZE = 30
CHAPTER_PAGE_SIZE = 50
MAX_CHAPTERS = 5000
TIMEOUT = 15

# 固定展示的四个栏目。ID 沿用此前书音 FM 栏目导航/旧版源中记录的 classid。
# 分类标题由本地常量控制；分类内容仍通过 ECMS movie/list API 动态获取。
FIXED_CATEGORIES = (
    ("28", "有声小说"),
    ("29", "广播剧"),
    ("30", "评书"),
    ("31", "百家讲坛"),
)
FIXED_CATEGORY_IDS = frozenset(item[0] for item in FIXED_CATEGORIES)

UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 "
    "Mobile/15E148 Safari/604.1"
)

ALBUM_PATTERNS = (
    re.compile(r"/album/(\d+)-(\d+)\.html", re.I),
    re.compile(r"/album-(\d+)-(\d+)\.html", re.I),
)
EPISODE_PATTERNS = (
    re.compile(r"/audio/(\d+)-(\d+)-(\d+)\.html", re.I),
    re.compile(r"/audio-(\d+)-(\d+)-(\d+)\.html", re.I),
)


def _as_text(value):
    if value is None:
        return ""
    if isinstance(value, bytes):
        return value.decode("utf-8", "ignore")
    return str(value).strip()


def _clean_text(value):
    value = html.unescape(_as_text(value))
    value = value.replace("\xa0", " ").replace("\u3000", " ")
    value = re.sub(r"<script\b[^>]*>[\s\S]*?</script\s*>", " ", value, flags=re.I)
    value = re.sub(r"<style\b[^>]*>[\s\S]*?</style\s*>", " ", value, flags=re.I)
    value = re.sub(r"<[^>]+>", " ", value)
    return re.sub(r"\s+", " ", value).strip()


def _to_int(value, default=1, minimum=1):
    try:
        return max(minimum, int(str(value).strip()))
    except Exception:
        return default


def _first(mapping, names, default=""):
    if not isinstance(mapping, dict):
        return default
    for name in names:
        value = mapping.get(name)
        if value not in (None, "", [], {}):
            return value
    return default


def _absolute_url(url, base=SITE_HOST):
    url = html.unescape(_as_text(url)).replace("\\/", "/").strip()
    if not url or url.startswith(("javascript:", "data:", "mailto:", "#")):
        return ""
    return urllib.parse.urljoin(base.rstrip("/") + "/", url)


def _album_ids(value):
    text = _as_text(value)
    for pattern in ALBUM_PATTERNS:
        match = pattern.search(text)
        if match:
            return match.group(1), match.group(2)
    match = re.fullmatch(r"(\d+)-(\d+)", text)
    if match:
        return match.group(1), match.group(2)
    return "", ""


def _episode_ids(value):
    text = _as_text(value)
    for pattern in EPISODE_PATTERNS:
        match = pattern.search(text)
        if match:
            return match.group(1), match.group(2), match.group(3)
    return "", "", ""


def _pack_episode_id(class_id, work_id, chapter_id):
    raw = "%s|%s|%s" % (class_id, work_id, chapter_id)
    token = base64.urlsafe_b64encode(raw.encode("utf-8")).decode("ascii").rstrip("=")
    return "b64:" + token


def _unpack_episode_id(value):
    value = _as_text(value)
    if value.startswith("b64:"):
        token = value[4:]
        token += "=" * ((4 - len(token) % 4) % 4)
        try:
            raw = base64.urlsafe_b64decode(token.encode("ascii")).decode("utf-8", "ignore")
            parts = raw.split("|")
            if len(parts) == 3 and all(parts):
                return parts[0], parts[1], parts[2]
        except Exception:
            return "", "", ""
    # 兼容直接传入单集 URL、三段 ID 或者旧版 URL-safe 编码。
    class_id, work_id, chapter_id = _episode_ids(value)
    if class_id:
        return class_id, work_id, chapter_id
    match = re.fullmatch(r"(\d+)[|,](\d+)[|,](\d+)", value)
    if match:
        return match.group(1), match.group(2), match.group(3)
    try:
        decoded = urllib.parse.unquote(value)
        return _episode_ids(decoded)
    except Exception:
        return "", "", ""


def _ecms_token(work_id, chapter_id, timestamp, userid=""):
    """逐字复刻 04s9cdslxlkz7.js 中 wapseries 参数 token 的输入规则。"""
    params = {
        "act": "wapseries",
        "mod": "movie",
        "id": str(work_id),
        "movieId": str(chapter_id),
        "t": str(timestamp),
    }
    if userid not in (None, ""):
        params["userid"] = str(userid)
    raw = "&".join("%s=%s" % (key, params[key]) for key in sorted(params))
    raw += "&token=" + ECMS_TOKEN_SECRET
    return hashlib.md5(raw.encode("utf-8")).hexdigest()


def _hmac_sha256_hex(key_text, message):
    # JS 中给的是 64 字符文本密钥；按 HMAC key 字符串原样 UTF-8 编码。
    import hmac
    return hmac.new(key_text.encode("utf-8"), message.encode("utf-8"), hashlib.sha256).hexdigest()


def _normalize_series_url(url):
    """与站点 JS 一致：aikeu/MP3 地址原样保留，其他签名 URL 刷新 t/sign。"""
    url = _as_text(url)
    if not url:
        return ""
    try:
        parsed = urllib.parse.urlsplit(url)
        host = (parsed.hostname or "").lower()
        if "aikeu.com" in host or re.search(r"\.mp3(?:$|[?#])", parsed.path, re.I):
            return url
        query = urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
        now = str(int(time.time()))
        kept = []
        time_written = False
        for key, value in query:
            if key.lower() == "sign":
                continue
            if key.lower() == "t":
                if not time_written:
                    kept.append((key, now))
                    time_written = True
                continue
            kept.append((key, value))
        if not time_written:
            kept.append(("t", now))
        unsigned = urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path,
                                            urllib.parse.urlencode(kept), parsed.fragment))
        sign = _hmac_sha256_hex(ECMS_HMAC_KEY, unsigned)
        separator = "&" if "?" in unsigned else "?"
        return unsigned + separator + "sign=" + sign
    except Exception:
        return url


def _walk_dicts(value):
    """遍历导航 API 可能出现的嵌套分类结构。"""
    if isinstance(value, dict):
        yield value
        for child in value.values():
            if isinstance(child, (dict, list)):
                for item in _walk_dicts(child):
                    yield item
    elif isinstance(value, list):
        for child in value:
            for item in _walk_dicts(child):
                yield item


def _extract_rows(payload, keys=None):
    if keys is None:
        keys = ("list", "rows", "moielist", "movielist", "movieList", "movies", "records", "result", "items")
    if isinstance(payload, list):
        return payload
    if not isinstance(payload, dict):
        return []
    data = payload.get("data")
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        for key in keys:
            value = data.get(key)
            if isinstance(value, list):
                return value
        # 某些 API 将列表再包一层 data。
        nested = data.get("data")
        if isinstance(nested, list):
            return nested
        if isinstance(nested, dict):
            for key in keys:
                value = nested.get(key)
                if isinstance(value, list):
                    return value
    for key in keys:
        value = payload.get(key)
        if isinstance(value, list):
            return value
    return []


def _payload_data(payload):
    if not isinstance(payload, dict):
        return {}
    value = payload.get("data")
    return value if isinstance(value, dict) else {}


class Spider(SpiderBase):
    def __init__(self):
        try:
            super(Spider, self).__init__()
        except Exception:
            pass
        self.siteName = "书音FM"
        self.siteUrl = SITE_HOST
        self.page_host = SITE_HOST
        self.api_root = API_ROOT
        self.play_api_host = SITE_HOST
        self.userid = ""
        self.line_index = -1
        self.timeout = TIMEOUT
        self._cookiejar = CookieJar()
        self._opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self._cookiejar))
        self._category_names = dict(FIXED_CATEGORIES)
        self._work_cache = {}
        self._chapter_cache = {}
        self._last_error = ""

    def init(self, extend=""):
        """可选 ext JSON：{"host":"https://m.mekui.com","api":"https://api.mekui.com/ecmsapi","lineIndex":-1,"userid":""}"""
        config = {}
        if isinstance(extend, dict):
            config = extend
        elif extend:
            try:
                parsed = json.loads(str(extend))
                if isinstance(parsed, dict):
                    config = parsed
                elif isinstance(parsed, str):
                    config = {"host": parsed}
            except Exception:
                config = {"host": _as_text(extend)}

        host = _as_text(config.get("host") or config.get("site") or "")
        if host:
            if not host.startswith(("http://", "https://")):
                host = "https://" + host
            parsed = urllib.parse.urlsplit(host)
            if parsed.hostname:
                self.page_host = host.rstrip("/")
                self.siteUrl = self.page_host
                self.play_api_host = self.page_host
                self.api_root = self.page_host + "/ecmsapi"

        api_root = _as_text(config.get("api") or config.get("api_root") or "")
        if api_root:
            self.api_root = api_root.rstrip("/")
            if self.api_root.endswith("/index.php"):
                self.api_root = self.api_root[:-len("/index.php")]
        self.userid = _as_text(config.get("userid") or config.get("userId") or "")
        try:
            self.line_index = int(config.get("lineIndex", -1))
        except Exception:
            self.line_index = -1
        try:
            self.timeout = max(5, min(45, int(config.get("timeout", TIMEOUT))))
        except Exception:
            self.timeout = TIMEOUT
        return True

    def getName(self):
        return self.siteName

    def isVideoFormat(self, url):
        return bool(re.search(r"\.(?:mp3|m4a|m4b|aac|ogg|oga|wav|flac|m3u8|mp4|ts)(?:[?#]|$)", _as_text(url), re.I))

    def manualVideoCheck(self):
        return False

    def _request(self, url, method="GET", data=None, referer=None, accept=None):
        headers = {
            "User-Agent": UA,
            "Referer": referer or (self.page_host.rstrip("/") + "/"),
            "Accept": accept or "application/json, text/plain, */*",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
            "Accept-Encoding": "gzip, deflate",
            "Connection": "keep-alive",
        }
        if data is not None:
            headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8"
        request = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with self._opener.open(request, timeout=self.timeout) as response:
                raw = response.read()
                encoding = (response.headers.get("Content-Encoding") or "").lower()
                if raw.startswith(b"\x1f\x8b") or encoding == "gzip":
                    try:
                        raw = gzip.decompress(raw)
                    except Exception:
                        pass
                elif encoding == "deflate":
                    try:
                        raw = zlib.decompress(raw)
                    except Exception:
                        try:
                            raw = zlib.decompress(raw, -zlib.MAX_WBITS)
                        except Exception:
                            pass
                charset = response.headers.get_content_charset() or "utf-8"
                return raw.decode(charset, "ignore"), response.getcode(), response.geturl()
        except urllib.error.HTTPError as exc:
            try:
                raw = exc.read()
                body = raw.decode("utf-8", "ignore")
            except Exception:
                body = ""
            return body, exc.code, getattr(exc, "url", url)
        except Exception as exc:
            self._last_error = "%s: %s" % (type(exc).__name__, exc)
            return "", 0, url

    def _api_json(self, params, root=None, referer=None):
        query = urllib.parse.urlencode(params, doseq=True)
        base = (root or self.api_root).rstrip("/")
        url = base + "/index.php?" + query
        body, code, final_url = self._request(url, referer=referer or self.page_host + "/")
        if code != 200 or not body:
            return {"code": 0, "message": "API 请求失败（HTTP %s）：%s" % (code, self._last_error), "data": None}
        try:
            parsed = json.loads(body)
            if isinstance(parsed, dict):
                return parsed
            return {"code": 0, "message": "API 返回不是 JSON 对象", "data": parsed}
        except Exception as exc:
            return {"code": 0, "message": "API JSON 解析失败：%s" % exc, "data": None}

    def _api_movie_list(self, class_id="0", page=1, pagesize=PAGE_SIZE, sort="", keyword=""):
        params = {
            "act": "list",
            "mod": "movie",
            "classid": str(class_id or "0"),
            "page": str(page),
            "pagesize": str(pagesize),
        }
        if sort:
            params["sort"] = sort
        if keyword:
            # ECMS 搜索兼容字段；与站点通用 movie/list 接口的扩展参数机制一致。
            params.update({"keyboard": keyword, "show": "title", "tempid": "5"})
        return self._api_json(params)

    def _map_vod(self, item, fallback_class="0"):
        if not isinstance(item, dict):
            return None
        work_id = _as_text(_first(item, ("id", "movieid", "movie_id", "workid", "work_id")))
        if not work_id:
            return None
        class_id = _as_text(_first(item, ("classid", "class_id", "cid"), fallback_class)) or str(fallback_class or "0")
        name = _clean_text(_first(item, ("title", "movie_name", "moviename", "name", "filename")))
        if not name:
            name = "专辑 " + work_id
        cover = _absolute_url(_first(item, ("titlepic", "title_pic", "pic", "cover", "cover_url", "image")), self.page_host)
        status = _clean_text(_first(item, ("filetype", "status", "state", "remarks")))
        count = _as_text(_first(item, ("chapterTotalCount", "chapter_count", "episodes", "totalchapter", "total_chapter", "chapternum", "movienum")))
        remarks = status
        if count and count.isdigit() and int(count) > 0:
            if remarks:
                remarks += " · "
            remarks += count + "集"
        category = _clean_text(_first(item, ("firstclassname", "classname", "class_name", "category", "type_name")))
        if not category:
            category = self._category_names.get(class_id, "")
        vod = {
            "vod_id": class_id + "-" + work_id,
            "vod_name": name,
            "vod_pic": cover,
            "vod_remarks": remarks,
            "vod_actor": _clean_text(_first(item, ("player", "playadmin", "author", "actor"))),
            "vod_content": _clean_text(_first(item, ("moviesay", "description", "intro", "content", "synopsis"))),
            "type_name": category,
        }
        if category:
            vod["type_name"] = category
        return vod

    def _extract_category_items(self, payload):
        rows = _extract_rows(payload, ("list", "rows", "data", "column", "columns", "columnlist", "navigation", "navlist", "category", "categories", "classlist", "class"))
        if not rows:
            data = _payload_data(payload)
            if data:
                # 导航数据有时直接是 category tree，而非 list 字段。
                rows = list(_walk_dicts(data))
        output = []
        seen = set()
        for row in rows:
            if not isinstance(row, dict):
                continue
            cid = _as_text(_first(row, ("classid", "class_id", "id", "cid")))
            name = _clean_text(_first(row, ("classname", "class_name", "name", "title", "columnname")))
            if not cid or not name or not cid.isdigit():
                continue
            if cid in seen or cid == "0":
                continue
            seen.add(cid)
            self._category_names[cid] = name
            output.append({"type_id": cid, "type_name": name})
        return output

    def homeContent(self, filter):
        # 固定只展示四个指定栏目，不再请求 navigation API 生成分类列表。
        return {
            "class": [
                {"type_id": cid, "type_name": name}
                for cid, name in FIXED_CATEGORIES
            ],
            "filters": {},
        }

    def homeVideoContent(self):
        payload = self._api_movie_list("0", 1, 20, "onclick desc")
        rows = _extract_rows(payload)
        items = []
        for row in rows:
            vod = self._map_vod(row, "0")
            if vod:
                items.append(vod)
        return {"list": items[:30]}

    def categoryContent(self, tid, pg, filter, extend):
        page = _to_int(pg, 1)
        class_id = _as_text(tid or "")
        if class_id not in FIXED_CATEGORY_IDS:
            return {"page": page, "pagecount": 1, "limit": PAGE_SIZE, "total": 0, "list": []}
        payload = self._api_movie_list(class_id, page, PAGE_SIZE)
        rows = _extract_rows(payload)
        items = []
        for row in rows:
            vod = self._map_vod(row, class_id)
            if vod:
                items.append(vod)
        data = _payload_data(payload)
        page_count = _to_int(_first(data, ("totalpage", "totalPage", "pagecount", "pageCount", "pages"), 1), 1)
        total = _to_int(_first(data, ("total", "count", "totalnum", "totalNum"), len(items)), len(items))
        if page_count < page and items:
            page_count = page
        return {
            "page": page,
            "pagecount": max(1, page_count),
            "limit": PAGE_SIZE,
            "total": total,
            "list": items,
        }

    def searchContent(self, key, quick, pg="1"):
        keyword = _as_text(key)
        page = _to_int(pg, 1)
        if not keyword:
            return {"page": page, "pagecount": 1, "limit": PAGE_SIZE, "total": 0, "list": []}
        payload = self._api_movie_list("0", page, PAGE_SIZE, "", keyword)
        rows = _extract_rows(payload)
        items = []
        for row in rows:
            vod = self._map_vod(row, "0")
            if vod:
                items.append(vod)

        # 兼容搜索页的 SSR 入口：搜索 API 参数在当前公开 JS 中未单独暴露，
        # 所以当通用 list 接口不返回结果时，再尝试站点 /search?keyword= 页面。
        if not items:
            query = urllib.parse.urlencode({"keyword": keyword, "page": page})
            body, code, final_url = self._request(self.page_host.rstrip("/") + "/search?" + query,
                                                   referer=self.page_host + "/search")
            if code == 200 and body:
                found = {}
                for match in re.finditer(r"(?:href|\\u0026quot;href\\u0026quot;)\s*=\s*[\"']?([^\"' >]+)", body, re.I):
                    class_id, work_id = _album_ids(match.group(1))
                    if class_id and work_id:
                        found[class_id + "-" + work_id] = {
                            "id": work_id, "classid": class_id,
                            "title": "专辑 " + work_id,
                        }
                for row in found.values():
                    vod = self._map_vod(row, "0")
                    if vod:
                        items.append(vod)
        data = _payload_data(payload)
        total = _to_int(_first(data, ("total", "count", "totalnum"), len(items)), len(items))
        page_count = _to_int(_first(data, ("totalpage", "totalPage", "pagecount"), 1), 1)
        return {"page": page, "pagecount": max(page, page_count), "limit": PAGE_SIZE, "total": total, "list": items}

    def _get_work(self, work_id):
        cached = self._work_cache.get(str(work_id))
        if cached:
            return cached
        payload = self._api_json({"mod": "movie", "act": "detail", "id": str(work_id)})
        data = _payload_data(payload)
        work = data.get("detail") if isinstance(data.get("detail"), dict) else data
        if not isinstance(work, dict) or not _as_text(_first(work, ("id", "movieid", "movie_id"))):
            return None
        self._work_cache[str(work_id)] = work
        return work

    def _get_chapters(self, work_id, work=None):
        cached = self._chapter_cache.get(str(work_id))
        if cached:
            return cached
        inline = []
        if isinstance(work, dict):
            inline = work.get("chapters") or work.get("chapterlist") or work.get("moielist") or []
        if isinstance(inline, list) and inline:
            self._chapter_cache[str(work_id)] = inline
            return inline

        # 前端播放器每页按 50 集调用 getMovieList(id, page, 50)，
        # API 返回字段为 data.moielist（注意站点字段拼写）或 data.list。
        chapters = []
        for page in range(1, (MAX_CHAPTERS // CHAPTER_PAGE_SIZE) + 2):
            payload = self._api_json({
                "mod": "movie", "act": "movielist", "id": str(work_id),
                "page": str(page), "pagesize": str(CHAPTER_PAGE_SIZE),
            })
            rows = _extract_rows(payload, ("moielist", "list", "movielist", "rows", "data"))
            if not rows:
                break
            old_len = len(chapters)
            seen = {str(_first(ch, ("id", "movieid", "chapterid"))) for ch in chapters if isinstance(ch, dict)}
            for row in rows:
                if not isinstance(row, dict):
                    continue
                chapter_id = _as_text(_first(row, ("id", "movieid", "chapterid")))
                if chapter_id and chapter_id not in seen:
                    chapters.append(row)
                    seen.add(chapter_id)
                if len(chapters) >= MAX_CHAPTERS:
                    break
            if len(chapters) >= MAX_CHAPTERS or len(chapters) == old_len or len(rows) < CHAPTER_PAGE_SIZE:
                break
        self._chapter_cache[str(work_id)] = chapters
        return chapters

    def _parse_album_html_fallback(self, class_id, work_id):
        """API detail 失败时只补充页面 meta 信息；不凭空构造章节。"""
        url = self.page_host.rstrip("/") + "/album/%s-%s.html" % (class_id, work_id)
        body, code, final_url = self._request(url, referer=self.page_host + "/")
        if code != 200 or not body:
            # 兼容站点的旧式连字符路由。
            url = self.page_host.rstrip("/") + "/album-%s-%s.html" % (class_id, work_id)
            body, code, final_url = self._request(url, referer=self.page_host + "/")
        if code != 200 or not body:
            return {}
        meta = {}
        patterns = {
            "title": r"<title[^>]*>(.*?)</title>",
            "cover": r'<meta[^>]+(?:property|name)=[\"\'](?:og:image|twitter:image)[\"\'][^>]+content=[\"\']([^\"\']+)',
            "intro": r'<meta[^>]+name=[\"\']description[\"\'][^>]+content=[\"\']([^\"\']*)',
        }
        for key, pattern in patterns.items():
            match = re.search(pattern, body, re.I | re.S)
            if match:
                meta[key] = _clean_text(match.group(1))
        if meta.get("cover"):
            meta["cover"] = _absolute_url(meta["cover"], final_url or self.page_host)
        return meta

    def detailContent(self, ids):
        raw_id = ids[0] if isinstance(ids, (list, tuple)) and ids else ids
        class_id, work_id = _album_ids(raw_id)
        if not work_id:
            return {"list": []}
        work = self._get_work(work_id)
        fallback = self._parse_album_html_fallback(class_id, work_id) if not work else {}
        if not work:
            work = {"id": work_id, "classid": class_id, "title": fallback.get("title", "专辑 " + work_id),
                    "titlepic": fallback.get("cover", ""), "moviesay": fallback.get("intro", "")}

        work_class = _as_text(_first(work, ("classid", "class_id"), class_id)) or class_id
        chapters = self._get_chapters(work_id, work)
        playlist = []
        for index, chapter in enumerate(chapters):
            if not isinstance(chapter, dict):
                continue
            chapter_id = _as_text(_first(chapter, ("id", "movieid", "chapterid")))
            if not chapter_id:
                continue
            title = _clean_text(_first(chapter, ("title", "moviename", "name", "filename"))) or ("第%d集" % (index + 1))
            playlist.append(title + "$" + _pack_episode_id(work_class, work_id, chapter_id))

        title = _clean_text(_first(work, ("title", "name", "moviename"))) or ("专辑 " + work_id)
        cover = _absolute_url(_first(work, ("titlepic", "title_pic", "pic", "cover", "cover_url")) or fallback.get("cover", ""), self.page_host)
        actor = _clean_text(_first(work, ("player", "playadmin", "author", "actor")))
        intro = _clean_text(_first(work, ("moviesay", "description", "intro", "content", "synopsis")) or fallback.get("intro", ""))
        status = _clean_text(_first(work, ("filetype", "status", "state")))
        category = _clean_text(_first(work, ("firstclassname", "classname", "class_name", "category", "movietype")))
        count = len(playlist)
        remarks = status
        if count:
            remarks = (remarks + " · " if remarks else "") + str(count) + "集"

        vod = {
            "vod_id": work_class + "-" + work_id,
            "vod_name": title,
            "vod_pic": cover,
            "vod_bg": cover,
            "vod_actor": actor,
            "vod_director": "",
            "vod_remarks": remarks,
            "vod_content": intro,
            "vod_play_from": "书音FM" if playlist else "",
            "vod_play_url": "#".join(playlist),
        }
        if category:
            vod["vod_class"] = category
        year = re.search(r"20\d{2}", _as_text(_first(work, ("newstime", "year", "publish_time"))))
        if year:
            vod["vod_year"] = year.group(0)
        return {"list": [vod]}

    def _get_ecms_lines(self):
        payload = self._api_json({"mod": "system", "act": "pubvarclass", "classid": "1"}, root=self.play_api_host.rstrip("/") + "/ecmsapi")
        rows = _extract_rows(payload, ("data", "list", "rows"))
        return rows

    def _fetch_wapseries(self, work_id, chapter_id):
        timestamp = str(int(time.time()))
        token = _ecms_token(work_id, chapter_id, timestamp, self.userid)
        params = {
            "act": "wapseries",
            "mod": "movie",
            "id": str(work_id),
            "movieId": str(chapter_id),
            "t": timestamp,
            "token": token,
        }
        if self.userid:
            params["userid"] = self.userid
        root = self.play_api_host.rstrip("/") + "/ecmsapi"
        payload = self._api_json(params, root=root)
        if payload.get("code") != 1 or not isinstance(payload.get("data"), dict):
            message = _as_text(_first(payload, ("message", "msg", "error"), "获取播放地址失败"))
            return None, message
        data = payload["data"]
        selected_line = self.line_index
        url = ""
        if selected_line < 0:
            url = _as_text(data.get("SeriesUrl"))
            if not url:
                signed = data.get("signed_urls")
                if isinstance(signed, list) and signed:
                    url = _as_text(signed[0])
        else:
            lines = self._get_ecms_lines()
            if lines:
                if selected_line >= len(lines):
                    selected_line = 0
                signed = data.get("signed_urls")
                if isinstance(signed, list) and selected_line < len(signed):
                    url = _as_text(signed[selected_line])
                if not url:
                    line = lines[selected_line] if selected_line < len(lines) else {}
                    base = _as_text(_first(line, ("varvalue", "url", "base", "value")))
                    ext = _as_text(_first(line, ("varsay", "ext", "filetype"), "mp3")) or "mp3"
                    if base:
                        url = base.rstrip("/") + "/%s/%s.%s" % (work_id, chapter_id, ext.lstrip("."))
            else:
                url = _as_text(data.get("SeriesUrl"))
        if not url:
            return None, "接口成功但没有返回 SeriesUrl 或 signed_urls"
        return _normalize_series_url(url), ""

    def playerContent(self, flag, id, vipFlags):
        class_id, work_id, chapter_id = _unpack_episode_id(id)
        if not work_id or not chapter_id:
            return {"parse": 1, "jx": 0, "url": "", "msg": "章节 ID 无效"}
        media_url, error = self._fetch_wapseries(work_id, chapter_id)
        if not media_url:
            return {"parse": 1, "jx": 0, "url": "", "msg": error or "书音 FM 音频地址解析失败"}
        episode_url = self.page_host.rstrip("/") + "/audio/%s-%s-%s.html" % (class_id or "0", work_id, chapter_id)
        return {
            "parse": 0,
            "jx": 0,
            "url": media_url,
            "header": {
                "User-Agent": UA,
                "Referer": episode_url,
            },
        }

    def action(self, action):
        return {}

    def liveContent(self):
        return ""

    def localProxy(self, params):
        return [404, "text/plain; charset=utf-8", "Proxy not configured"]

    def destroy(self):
        self._work_cache.clear()
        self._chapter_cache.clear()
        self._category_names.clear()
