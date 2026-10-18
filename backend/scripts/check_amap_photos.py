"""验证高德 POI 是否真的返回 photos，以及图片可用性。

回答三个之前无法验证的问题：
  1. 真实 POI 的 photos 覆盖度（多少个地点带图）
  2. 图片 URL 是否允许前端直连（防盗链）
  3. 图片尺寸是否够用

会真实调用高德 API（消耗配额），但只查少量关键词。
"""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.config import get_settings  # noqa: E402
from app.services.amap.client import AmapClient  # noqa: E402


async def main() -> int:
    settings = get_settings()
    if not settings.amap_configured:
        print("未配置 AMAP_WEB_SERVICE_KEY")
        return 1

    client = AmapClient(settings)

    queries = ["西湖", "灵隐寺", "楼外楼", "杭州东站", "外婆家"]
    total = 0
    with_photos = 0

    print(f"{'关键词':<10} {'POI数':<6} {'带图数':<7} 首图 URL")
    print("-" * 96)

    import asyncio as _a

    for keyword in queries:
        # 高德对同一 Key 有 QPS 限制（实测连续 5 次会触发 10021）
        await _a.sleep(1.2)
        try:
            places = await client.search_places(keywords=keyword, city="杭州", page_size=10)
        except Exception as exc:  # noqa: BLE001
            print(f"{keyword:<10} 查询失败: {exc}")
            continue

        if not places:
            print(f"{keyword:<10} 0      0       (无结果)")
            continue

        pics = [p for p in places if p.photo_urls]
        total += len(places)
        with_photos += len(pics)

        first = pics[0].photo_urls[0] if pics else "-"
        print(f"{keyword:<10} {len(places):<6} {len(pics):<7} {first[:70]}")

        # 顺便打印第一个带图 POI 的所有图片，检查张数
        if pics:
            print(f"{'':<10} 例：{pics[0].name} 共 {len(pics[0].photo_urls)} 张")

    print()
    print(f"合计：{total} 个 POI，{with_photos} 个带图（覆盖率 {with_photos / total * 100:.0f}%）" if total else "无数据")

    await client.aclose()
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
