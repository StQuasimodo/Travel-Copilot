"""底图瓦片配置。

为什么底图要单独配置（见 AGENTS.md §3 与 docs/MAP_PROVIDERS.md §6）：
"能显示地图"不等于"可以随便用某个瓦片服务器"。OpenStreetMap 官方瓦片服务器的
使用政策明确禁止把它当作产品级后端与批量下载，因此**不能**把它当成无限量免费资源。

默认选择 OpenFreeMap：无 Key、官方声明无请求数上限、官方 FAQ 明确允许商业使用。
同时提供自定义瓦片覆盖，便于高流量部署改为自建或商业服务。
"""

from __future__ import annotations

from app.core.config import Settings
from app.schemas.map import TileSourceConfig

# 默认：OpenFreeMap（矢量瓦片，配合 MapLibre GL JS 使用）
OPENFREEMAP = TileSourceConfig(
    id="openfreemap",
    url_template="https://tiles.openfreemap.org/styles/liberty",
    attribution="OpenFreeMap © OpenMapTiles Data from OpenStreetMap",
    max_zoom=20,
    requires_key=False,
    usage_note=(
        "OpenFreeMap 公共实例声明无请求数上限、无需 Key，官方 FAQ 明确允许商业使用。"
        "仍建议在上线前核对其最新条款；高流量或合规要求高的部署可改为自建瓦片。"
    ),
)

# 备选：OpenStreetMap 官方瓦片（栅格）。仅适合低流量个人使用。
# 明确记录其限制，避免用户误以为可以无限量使用。
OSM_OFFICIAL = TileSourceConfig(
    id="osm-official",
    url_template="https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution="© OpenStreetMap 贡献者",
    max_zoom=19,
    requires_key=False,
    usage_note=(
        "⚠ OpenStreetMap 官方瓦片服务器的使用政策禁止批量下载，并明确要求"
        "「大量使用」不得指向其服务器。它只适合极低流量的个人自用；"
        "公开部署或高流量场景请改用 OpenFreeMap、自建瓦片或商业瓦片服务。"
    ),
)

TILE_SOURCES: dict[str, TileSourceConfig] = {
    OPENFREEMAP.id: OPENFREEMAP,
    OSM_OFFICIAL.id: OSM_OFFICIAL,
}

# 前端渲染器类型：矢量瓦片用 maplibre，栅格瓦片用 leaflet/raster
VECTOR_TILE_SOURCES = frozenset({OPENFREEMAP.id})


def resolve_tile_source(settings: Settings) -> TileSourceConfig:
    """按配置解析当前底图。

    优先级：自定义瓦片 URL > 命名瓦片源 > 默认 OpenFreeMap。
    自定义时 attribution 必填，否则前端无法满足署名要求 —— 这里给一个明确占位，
    提示用户补齐，而不是静默使用无署名的底图（那会违反几乎所有瓦片服务条款）。
    """
    if settings.map_tile_url_template.strip():
        return TileSourceConfig(
            id="custom",
            url_template=settings.map_tile_url_template.strip(),
            attribution=settings.map_tile_attribution.strip()
            or "底图版权信息未配置（请在 MAP_TILE_ATTRIBUTION 中补充）",
            max_zoom=max(1, min(settings.map_tile_max_zoom, 22)),
            requires_key=False,
            usage_note="使用自定义瓦片服务；请自行确认其使用条款允许你的部署方式。",
        )

    key = (settings.map_tile_source or OPENFREEMAP.id).strip().lower()
    return TILE_SOURCES.get(key, OPENFREEMAP)


def renderer_for(tile: TileSourceConfig) -> str:
    """根据瓦片类型决定前端渲染器。"""
    return "maplibre" if tile.id in VECTOR_TILE_SOURCES else "leaflet"


__all__ = [
    "OSM_OFFICIAL",
    "OPENFREEMAP",
    "TILE_SOURCES",
    "VECTOR_TILE_SOURCES",
    "renderer_for",
    "resolve_tile_source",
]
