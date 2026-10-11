"""无厂商 Key 模式。

这个"Provider"刻意不提供任何地点检索、地理编码或路线能力 —— 它的存在是为了让
"没有 Key"这件事**显式、可检测**，而不是让业务代码到处写 if key is None。

为什么不做"免费搜索兜底"：没有任何一家地图服务商提供合法、稳定、可商用的免 Key
中文地点检索接口。用未授权的第三方接口或个人 Key 兜底，既违反服务条款，
也会让开源项目在他人自部署时随时失效（见 docs/MAP_PROVIDERS.md §5）。
因此这里如实声明"没有该能力"，并让 UI 显示清晰的配置入口。
"""

from __future__ import annotations

from app.schemas.map import (
    AuthMode,
    CoordSystem,
    MapCapabilities,
    MapProviderId,
    TileSourceConfig,
)

# 无 Key 模式下的默认底图：OpenStreetMap 官方瓦片。
#
# 使用前必须知道的约束（官方瓦片使用政策，见 docs/MAP_PROVIDERS.md §6 的引用）：
# - 必须署名 OpenStreetMap 贡献者；
# - 禁止批量下载、禁止把公共瓦片服务器当作产品级后端；
# - 低流量、轻量使用可以，高流量部署必须改为自建瓦片或商业服务。
#
# 因此这里把瓦片地址做成完全可覆盖的配置，而不是把 OSM 官方服务器写死成唯一选择。
DEFAULT_TILE_SOURCE = TileSourceConfig(
    id="osm-official",
    url_template="https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution="© OpenStreetMap 贡献者",
    max_zoom=19,
    subdomains=[],
    requires_key=False,
    usage_note=(
        "OpenStreetMap 官方瓦片服务器仅适用于低流量场景：必须署名，"
        "禁止批量下载或作为产品级后端。高流量部署请自建瓦片或改用商业瓦片服务。"
    ),
)

# 备选：无需 Key 的自托管友好瓦片服务。默认不启用，供用户在配置中切换。
ALTERNATIVE_TILE_SOURCES: tuple[TileSourceConfig, ...] = (
    TileSourceConfig(
        id="openfreemap",
        url_template="https://tiles.openfreemap.org/styles/liberty",
        attribution="© OpenMapTiles © OpenStreetMap 贡献者",
        max_zoom=20,
        requires_key=False,
        usage_note="OpenFreeMap 为开放矢量瓦片服务，无 Key、无使用上限声明；上线前请自行核对其最新条款。",
    ),
)


class NoKeyMapProvider:
    """未配置任何服务商 Key 时的占位 Provider。

    它不实现 PlaceSearchProvider / RouteProvider 等协议 —— 这是刻意的：
    上层用 isinstance 检查即可知道"搜不了地点"，不需要额外的布尔标志。
    """

    provider_id = MapProviderId.NONE
    display_name = "未配置地图服务"

    def capabilities(self) -> MapCapabilities:
        return MapCapabilities(
            provider=MapProviderId.NONE,
            display_name=self.display_name,
            server_configured=False,
            browser_configured=False,
            auth_mode=AuthMode.NONE,
            coordinate_system=CoordSystem.WGS84,
            supported=set(),
            enabled=set(),
            traffic_requires_upgrade=False,
            notes=[
                "未配置任何地图服务商 Key，因此不提供地点检索、地理编码与真实路线规划。",
                "底图仍可显示（使用开放瓦片），已有坐标的地点可以正常标注。",
                "没有真实路线数据时，地点之间只会画明确标注的示意连线，不会伪装成道路导航路线。",
            ],
        )


__all__ = ["ALTERNATIVE_TILE_SOURCES", "DEFAULT_TILE_SOURCE", "NoKeyMapProvider"]
