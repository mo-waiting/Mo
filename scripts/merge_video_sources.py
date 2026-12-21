#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build a TVBox/Yingxia video-source bundle from 影视.

Inputs:
  - 影视/影视源.json: existing source manifest (preserved as an editable file)
  - 影视/*.py and *.js: independently maintained spider scripts
  - optional additional *.json files containing a site object or {"sites": [...]}

Output:
  - video-sources.json: a clean TVBox-style {"sites": [...]} bundle

Existing manifest metadata is preserved. Script files not yet listed in the manifest
are discovered and registered automatically. Stale manifest references to deleted
local scripts are dropped, so the generated bundle always reflects the current folder.
"""
from __future__ import annotations

import ast
import hashlib
import json
import os
import re
from pathlib import Path
from typing import Any
from urllib.parse import quote, unquote

ROOT = Path(__file__).resolve().parents[1]
SOURCE_DIR = ROOT / "影视"
MANIFEST_FILE = SOURCE_DIR / "影视源.json"
OUTPUT_FILE = ROOT / "video-sources.json"
DEFAULT_REPOSITORY = "mo-waiting/Mo"
DEFAULT_BRANCH = "main"
PROXY_PREFIX = "https://githubproxy.cc/https://raw.githubusercontent.com/"

# Optional friendly keys for newly auto-discovered non-ASCII filenames.
KEY_OVERRIDES = {
    "红果短剧.py": "hongguo",
}


def _read_json(path: Path) -> Any:
    # The checked-in 影视源.json previously had one trailing comma. We accept that
    # legacy formatting while still writing strict JSON to every generated file.
    raw = path.read_text(encoding="utf-8-sig")
    try:
        return json.loads(raw)
    except json.JSONDecodeError as first_error:
        cleaned = re.sub(r",(?=\s*[}\]])", "", raw)
        try:
            return json.loads(cleaned)
        except json.JSONDecodeError:
            raise SystemExit(f"JSON 解析失败：{path.relative_to(ROOT)}: {first_error}") from first_error


def _normalize_site_payload(payload: Any, path: Path) -> list[dict[str, Any]]:
    if isinstance(payload, dict) and isinstance(payload.get("sites"), list):
        entries = payload["sites"]
    elif isinstance(payload, dict) and payload.get("key") and payload.get("api"):
        entries = [payload]
    elif isinstance(payload, list):
        entries = payload
    else:
        raise SystemExit(
            f"{path.relative_to(ROOT)} 必须是包含 sites 数组的对象、单个站点对象或站点数组。"
        )

    output: list[dict[str, Any]] = []
    for index, entry in enumerate(entries, start=1):
        if not isinstance(entry, dict):
            raise SystemExit(f"{path.relative_to(ROOT)} 第 {index} 项不是对象。")
        if not str(entry.get("key", "")).strip():
            raise SystemExit(f"{path.relative_to(ROOT)} 第 {index} 项缺少 key。")
        if not str(entry.get("name", "")).strip():
            raise SystemExit(f"{path.relative_to(ROOT)} 第 {index} 项缺少 name。")
        if not str(entry.get("api", "")).strip():
            raise SystemExit(f"{path.relative_to(ROOT)} 第 {index} 项缺少 api。")
        # Copy so later updates cannot mutate the parsed object.
        output.append(dict(entry))
    return output


def _local_script_from_api(api: str) -> str | None:
    decoded = unquote(str(api))
    match = re.search(r"(?:^|/)(?:Yingxia/)?影视/(.+?\.(?:py|js))(?:[?#]|$)", decoded, re.I)
    return match.group(1) if match else None


def _python_spider_info(path: Path) -> tuple[str, bool, bool]:
    """Extract the effective module-level Spider.getName() without importing it."""
    try:
        tree = ast.parse(path.read_text(encoding="utf-8-sig"))
    except Exception:
        return path.stem, True, True

    spider_classes = [
        node for node in tree.body
        if isinstance(node, ast.ClassDef) and node.name == "Spider"
    ]
    if not spider_classes:
        return path.stem, True, True
    cls = spider_classes[-1]  # the last module-level Spider is the import-visible one

    constants: dict[str, str] = {}
    for node in tree.body:
        if isinstance(node, (ast.Assign, ast.AnnAssign)):
            value = node.value
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            if isinstance(value, ast.Constant) and isinstance(value.value, str):
                for target in targets:
                    if isinstance(target, ast.Name):
                        constants[target.id] = value.value

    assignments: dict[str, str] = {}
    for node in ast.walk(cls):
        if isinstance(node, (ast.Assign, ast.AnnAssign)):
            value = node.value
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            if isinstance(value, ast.Constant) and isinstance(value.value, str):
                for target in targets:
                    if (
                        isinstance(target, ast.Attribute)
                        and isinstance(target.value, ast.Name)
                        and target.value.id == "self"
                    ):
                        assignments[target.attr] = value.value

    methods = [n for n in cls.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == "getName"]
    if methods:
        method = methods[-1]
        for node in ast.walk(method):
            if not isinstance(node, ast.Return) or node.value is None:
                continue
            value = node.value
            if isinstance(value, ast.Constant) and isinstance(value.value, str) and value.value.strip():
                name = value.value.strip()
                methods_set = {n.name for n in cls.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}
                return name, ("searchContent" in methods_set), ("categoryContent" in methods_set)
            if isinstance(value, ast.Name) and value.id in constants:
                name = constants[value.id]
                methods_set = {n.name for n in cls.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}
                return name, ("searchContent" in methods_set), ("categoryContent" in methods_set)
            if isinstance(value, ast.Attribute) and isinstance(value.value, ast.Name) and value.value.id == "self":
                if value.attr in assignments:
                    name = assignments[value.attr]
                    methods_set = {n.name for n in cls.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}
                    return name, ("searchContent" in methods_set), ("categoryContent" in methods_set)
            # e.g. self.cfg.get("appName", "河豚")
            if isinstance(value, ast.Call) and value.args:
                default = value.args[-1]
                if isinstance(default, ast.Constant) and isinstance(default.value, str) and default.value.strip():
                    name = default.value.strip()
                    methods_set = {n.name for n in cls.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}
                    return name, ("searchContent" in methods_set), ("categoryContent" in methods_set)

    # Common fallback: a file may define a human-readable name in a module constant.
    for name in ("SOURCE_NAME", "SITE_NAME", "NAME"):
        if constants.get(name):
            methods_set = {n.name for n in cls.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}
            return constants[name], ("searchContent" in methods_set), ("categoryContent" in methods_set)
    methods_set = {n.name for n in cls.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}
    return path.stem, ("searchContent" in methods_set), ("categoryContent" in methods_set)


def _auto_key(path: Path) -> str:
    override = KEY_OVERRIDES.get(path.name)
    if override:
        return override
    stem = path.stem.lower()
    ascii_key = re.sub(r"[^a-z0-9]+", "_", stem).strip("_")
    if ascii_key:
        return ascii_key
    digest = hashlib.sha1(path.name.encode("utf-8")).hexdigest()[:10]
    return "auto_" + digest


def _script_api(path: Path, repository: str, branch: str) -> str:
    relative = path.relative_to(ROOT).as_posix()
    encoded_path = quote(relative, safe="/")
    return f"{PROXY_PREFIX}{repository}/refs/heads/{quote(branch, safe='/')}/{encoded_path}"


def _auto_site(path: Path, repository: str, branch: str) -> dict[str, Any]:
    api = _script_api(path, repository, branch)
    if path.suffix.lower() == ".py":
        name, has_search, has_category = _python_spider_info(path)
    else:
        name, has_search, has_category = path.stem, True, True
    return {
        "key": _auto_key(path),
        "name": name,
        "type": 3,
        "api": api,
        "searchable": 1 if has_search else 0,
        "quickSearch": 1 if has_search else 0,
        "filterable": 1 if has_category else 0,
    }


def _collect_sources() -> tuple[list[dict[str, Any]], int, int, int]:
    SOURCE_DIR.mkdir(parents=True, exist_ok=True)
    repository = os.environ.get("GITHUB_REPOSITORY", DEFAULT_REPOSITORY).strip()
    branch = os.environ.get("GITHUB_REF_NAME", DEFAULT_BRANCH).strip() or DEFAULT_BRANCH

    files = sorted(p for p in SOURCE_DIR.rglob("*.py") if p.is_file())
    files += sorted(p for p in SOURCE_DIR.rglob("*.js") if p.is_file())
    local_by_name = {p.relative_to(SOURCE_DIR).as_posix(): p for p in files}

    entries: list[dict[str, Any]] = []
    manifest_count = 0
    if MANIFEST_FILE.is_file():
        entries.extend(_normalize_site_payload(_read_json(MANIFEST_FILE), MANIFEST_FILE))
        manifest_count = 1

    # Allow future hand-authored per-source JSON fragments without requiring one huge manifest.
    for json_file in sorted(SOURCE_DIR.glob("*.json")):
        if json_file.resolve() == MANIFEST_FILE.resolve():
            continue
        payload = _read_json(json_file)
        try:
            entries.extend(_normalize_site_payload(payload, json_file))
            manifest_count += 1
        except SystemExit as exc:
            # Ignore ordinary metadata/config JSON; fail only when it looks intended as a site file.
            if isinstance(payload, dict) and any(k in payload for k in ("sites", "key", "api")):
                raise
            print(f"跳过非站点 JSON：{json_file.relative_to(ROOT)}（{exc}）")

    # Remove manifest rows which point to a local script that has since been deleted.
    retained: list[dict[str, Any]] = []
    removed_stale = 0
    registered_names: set[str] = set()
    for entry in entries:
        local_name = _local_script_from_api(str(entry.get("api", "")))
        if local_name:
            if local_name not in local_by_name:
                removed_stale += 1
                print(f"移除已删除脚本的旧站点登记：{entry.get('name')} -> {local_name}")
                continue
            # Rewrite legacy nested URLs to the new root-level 影视/ script path.
            entry["api"] = _script_api(local_by_name[local_name], repository, branch)
            registered_names.add(local_name)
        retained.append(entry)

    auto_added = 0
    for path in files:
        local_name = path.relative_to(SOURCE_DIR).as_posix()
        if local_name in registered_names:
            continue
        entry = _auto_site(path, repository, branch)
        retained.append(entry)
        registered_names.add(local_name)
        auto_added += 1
        print(f"自动发现新影视源：{entry['name']} ({path.name})")

    # Validate key/API uniqueness instead of silently dropping an entry.
    seen_keys: dict[str, str] = {}
    seen_apis: dict[str, str] = {}
    for entry in retained:
        key = str(entry["key"]).strip()
        api = str(entry["api"]).strip()
        if key in seen_keys:
            raise SystemExit(f"影视源 key 重复：{key}（{seen_keys[key]} / {entry['name']}）")
        if api in seen_apis:
            raise SystemExit(f"影视源 api 重复：{api}（{seen_apis[api]} / {entry['name']}）")
        seen_keys[key] = str(entry["name"])
        seen_apis[api] = str(entry["name"])

    # Local script mappings must point to a present file and all auto-added items are type 3.
    for entry in retained:
        local_name = _local_script_from_api(str(entry.get("api", "")))
        if local_name and local_name not in local_by_name:
            raise SystemExit(f"站点 {entry['name']} 指向不存在的脚本：{local_name}")

    return retained, len(files), manifest_count, auto_added


def main() -> None:
    sites, script_count, manifest_count, auto_added = _collect_sources()
    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_FILE.write_text(
        json.dumps({"sites": sites}, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    # Validate the generated file with the strict standard JSON parser.
    generated = json.loads(OUTPUT_FILE.read_text(encoding="utf-8"))
    if not isinstance(generated.get("sites"), list):
        raise SystemExit("生成文件缺少 sites 数组。")

    print(f"扫描目录：{SOURCE_DIR.relative_to(ROOT)}")
    print(f"发现 Python/JS 独立脚本：{script_count}")
    print(f"读取站点 JSON 配置文件：{manifest_count}")
    print(f"自动补充未登记脚本：{auto_added}")
    print(f"最终影视源数量：{len(sites)}")
    print(f"生成文件：{OUTPUT_FILE.relative_to(ROOT)}")
    for site in sites:
        print(f" - {site['name']} [{site['key']}] -> {site['api']}")


if __name__ == "__main__":
    main()
