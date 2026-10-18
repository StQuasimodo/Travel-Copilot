"""查看图片持久映射表，并解析出图源对图片内容的描述。

用途：人工复核"这张图和这个地点到底对不对得上"。
描述来自 Unsplash 自己的 URL slug，不是本项目的判断。
"""

from __future__ import annotations

import re
import sqlite3
import sys
from pathlib import Path

DB = Path(__file__).resolve().parents[1] / "travel.db"
SLUG_RE = re.compile(r"/photos/([a-z0-9-]+?)-([A-Za-z0-9_-]{11})$")


def describe(url: str | None) -> str:
    if not url:
        return "-"
    match = SLUG_RE.search(url)
    return match.group(1).replace("-", " ") if match else "(无法解析)"


def main() -> int:
    if not DB.exists():
        print(f"数据库不存在：{DB}")
        return 1

    connection = sqlite3.connect(DB)
    rows = connection.execute(
        "SELECT status, provider, query, author_name, source_page_url FROM place_images ORDER BY id"
    ).fetchall()

    print(f"共 {len(rows)} 条映射\n")
    print(f"{'检索词':<32} {'状态':<8} {'摄影师':<22} 图源对图片的描述")
    print("-" * 110)
    for status, provider, query, author, page in rows:
        print(f"{query[:30]:<32} {status:<8} {(author or '')[:20]:<22} {describe(page)}")

    print()
    print("判读方法：把「图源对图片的描述」与「检索词」对照。")
    print("  描述与地点类型吻合 → 大体可用；")
    print("  描述是泛化物（a large building / body of water）→ 难以确认；")
    print("  描述与地点类型矛盾（森林里的红楼 ≠ 湖边餐馆）→ 明显错配，应换检索词。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
