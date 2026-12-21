
#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Merge independent Yingxia/Legado book-source JSON files.

Input:  <repo>/小说/**/*.json
Output: <repo>/novel-sources.json
The output is outside the input directory, so it can never be re-merged as a source.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
SOURCE_DIR = ROOT / "小说"
OUTPUT_FILE = ROOT / "novel-sources.json"
REQUIRED_FIELDS = ("bookSourceUrl", "bookSourceName")

# 书源分组优先级：数字越小，排列越靠前
GROUP_ORDER = {
    "有声书": 0,
    "小说": 1,
}


def sort_sources(sources: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """按 bookSourceGroup 排序，同组内保持原始读取顺序。"""
    return sorted(
        sources,
        key=lambda source: GROUP_ORDER.get(
            str(source.get("bookSourceGroup", "")).strip(),
            2,  # 未分组或其他分组放在最后
        ),
    )


def load_sources() -> tuple[list[dict[str, Any]], int]:
    # Git does not track empty directories. If the final source file is deleted,
    # SOURCE_DIR will therefore be absent after checkout; treat that as an empty
    # source set and publish [] rather than leaving a stale aggregate behind.
    files = (
        sorted(path for path in SOURCE_DIR.rglob("*.json") if path.is_file())
        if SOURCE_DIR.is_dir()
        else []
    )

    # An empty or absent source directory is valid: generate [] so deleting the
    # last individual source also clears the published aggregate.
    merged: list[dict[str, Any]] = []
    seen_urls: dict[str, Path] = {}

    for file_path in files:
        relative = file_path.relative_to(ROOT)
        try:
            with file_path.open("r", encoding="utf-8-sig") as handle:
                payload = json.load(handle)
        except Exception as exc:
            raise SystemExit(f"JSON 解析失败：{relative}: {exc}") from exc

        # Each file may contain one source object or an array of source objects.
        if isinstance(payload, dict):
            entries = [payload]
        elif isinstance(payload, list):
            entries = payload
        else:
            raise SystemExit(f"{relative} 必须是 JSON 对象或 JSON 数组。")

        for index, source in enumerate(entries, start=1):
            if not isinstance(source, dict):
                raise SystemExit(f"{relative} 第 {index} 项不是 JSON 对象。")

            missing = [
                field
                for field in REQUIRED_FIELDS
                if not str(source.get(field, "")).strip()
            ]
            if missing:
                raise SystemExit(
                    f"{relative} 第 {index} 项缺少字段：{', '.join(missing)}"
                )

            source_url = str(source["bookSourceUrl"]).strip()
            if source_url in seen_urls:
                first = seen_urls[source_url].relative_to(ROOT)
                raise SystemExit(
                    f"bookSourceUrl 重复：{source_url}\n"
                    f"首次出现：{first}\n再次出现：{relative}\n"
                    "请检查是否重复放入同一个书源。"
                )

            seen_urls[source_url] = file_path
            merged.append(source)

    # 合并完成后，按有声书、小说的顺序排列
    merged = sort_sources(merged)

    return merged, len(files)


def main() -> None:
    sources, file_count = load_sources()
    OUTPUT_FILE.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_FILE.write_text(
        json.dumps(sources, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    print(f"扫描目录：{SOURCE_DIR.relative_to(ROOT)}")
    print(f"读取 JSON 文件：{file_count}")
    print(f"合并书源数量：{len(sources)}")
    print("书源分组排序：有声书 → 小说 → 其他")
    print(f"生成文件：{OUTPUT_FILE.relative_to(ROOT)}")

    for source in sources:
        group = str(source.get("bookSourceGroup", "")).strip() or "未分组"
        print(
            f" - [{group}] {source['bookSourceName']} "
            f"({source['bookSourceUrl']})"
        )


if __name__ == "__main__":
    main()
