"""图片匹配度抽查。

背景：Unsplash 是按关键词检索的通用图库，"查询成功"不等于"这张图就是该景点"。
Unsplash 返回的 `source_page_url` slug 里含有它对图片内容的英文描述
（例如 .../a-boat-floating-on-top-of-a-lake-next-to-a-tall-building-udBx7xseX2g），
这是判断匹配度最直接的客观依据 —— 不需要人眼看图也能发现明显不匹配。

本脚本不判断"好不好看"，只回答："图源认为这张图拍的是什么？"
结论仍需人工确认，但能把明显错配的挑出来。

用法：
    python scripts/check_image_matching.py [关键词...]
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.services.images.unsplash import UnsplashProvider  # noqa: E402
from app.core.config import get_settings  # noqa: E402

# 项目里真实存在的演示地点 + 几个典型景点作为对照
DEFAULT_QUERIES = [
    "西湖 杭州",
    "灵隐寺 杭州",
    "楼外楼 杭州",
    "外滩 上海",
    "故宫 北京",
]

SLUG_RE = re.compile(r"/photos/([a-z0-9-]+?)-([A-Za-z0-9_-]{11})$")


def describe_from_slug(slug: str) -> str:
    """把 Unsplash 的 URL slug 还原成英文描述。"""
    match = SLUG_RE.search(slug or "")
    if not match:
        return "(无法解析描述)"
    return match.group(1).replace("-", " ")


def main() -> int:
    settings = get_settings()
    if not settings.unsplash_access_key:
        print("未配置 UNSPLASH_ACCESS_KEY，无法抽查")
        return 1

    queries = sys.argv[1:] or DEFAULT_QUERIES
    provider = UnsplashProvider(
        settings.unsplash_access_key, timeout_seconds=settings.unsplash_timeout_seconds
    )

    print(f"{'关键词':<14} {'状态':<10} 图源对图片内容的描述")
    print("-" * 92)

    for query in queries:
        try:
            asset = provider.search(query)
        except Exception as exc:  # noqa: BLE001 - 抽查脚本，打印原因比中断更有用
            print(f"{query:<14} {'失败':<10} {exc}")
            continue

        if asset is None:
            print(f"{query:<14} {'无结果':<10} -")
            continue

        description = describe_from_slug(asset.source_page_url or "")
        print(f"{query:<14} {'ok':<10} {description}")

    print()
    print("说明：")
    print("  1. 上面的描述来自 Unsplash 自己对图片的命名，不是本项目的判断。")
    print("  2. 「查询成功」不代表图片属于该景点 —— 需要人工比对描述与地点是否吻合。")
    print("  3. 明显不吻合的关键词，应改用更具体的检索词（如「杭州 西湖 断桥」）")
    print("     或为该地点提供人工确认的图片，而不是放任自动匹配。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
