"""健康检查与配置状态。

关键安全约定：这里只报告"是否已配置"，绝不回显任何 Key 的内容或片段。
"""

from __future__ import annotations

from fastapi import APIRouter

from app.core.config import get_settings
from app.db.session import get_engine

router = APIRouter(tags=["health"])


@router.get("/health", summary="健康检查与依赖配置状态")
def health() -> dict[str, object]:
    settings = get_settings()

    database_ok = True
    database_error: str | None = None
    try:
        with get_engine().connect() as connection:
            connection.exec_driver_sql("SELECT 1")
    except Exception as exc:  # noqa: BLE001 - 健康检查必须自己吞掉异常并如实报告
        database_ok = False
        database_error = str(exc)[:200]

    dependencies = settings.dependency_status()
    ready = database_ok and dependencies["deepseek"] and dependencies["amap_web_service"]

    hints: list[str] = []
    if not dependencies["deepseek"]:
        hints.append("未配置 DEEPSEEK_API_KEY：无法生成 AI 行程。")
    if not dependencies["amap_web_service"]:
        hints.append("未配置 AMAP_WEB_SERVICE_KEY：无法查询真实地点与路线。")
    if not dependencies["amap_js_api"]:
        hints.append("未配置 NEXT_PUBLIC_AMAP_JS_KEY：前端地图无法显示。")

    return {
        "status": "ok" if database_ok else "degraded",
        "ready_for_planning": ready,
        "environment": settings.app_env,
        "database": {"ok": database_ok, "error": database_error},
        "dependencies": dependencies,
        "model": settings.deepseek_model,
        "travel_notes_provider": settings.travel_notes_provider,
        "limits": {
            "max_candidates": settings.planner_max_candidates,
            "external_api_concurrency": settings.external_api_concurrency,
            "plan_rate_limit_seconds": settings.plan_rate_limit_seconds,
            "cache_poi_ttl_seconds": settings.cache_poi_ttl_seconds,
            "cache_route_ttl_seconds": settings.cache_route_ttl_seconds,
        },
        "hints": hints,
    }


@router.get("/meta/options", summary="表单可选项（前端枚举来源）")
def options() -> dict[str, object]:
    """把枚举集中下发给前端，避免前后端选项不一致。"""
    from app.schemas.enums import (
        ActivityKind,
        Confidence,
        CostSource,
        Interest,
        Pace,
        Tolerance,
        TransitMode,
        WalkingTolerance,
    )

    def values(enum_type) -> list[str]:  # noqa: ANN001
        return [item.value for item in enum_type]

    return {
        "interests": values(Interest),
        "interest_labels": {
            Interest.HISTORY_CULTURE.value: "历史文化",
            Interest.FOOD.value: "美食",
            Interest.NATURE.value: "自然风景",
            Interest.PHOTOGRAPHY.value: "拍照",
            Interest.SHOPPING.value: "购物",
            Interest.ENTERTAINMENT.value: "娱乐",
            Interest.NIGHTLIFE.value: "夜生活",
            Interest.FAMILY.value: "亲子",
        },
        "paces": values(Pace),
        "pace_labels": {"relaxed": "轻松", "moderate": "适中", "packed": "紧凑"},
        "walking_tolerances": values(WalkingTolerance),
        "walking_labels": {
            "low": "每天 3 公里以内",
            "medium": "每天 3-6 公里",
            "high": "每天 6-10 公里",
            "very_high": "10 公里以上也可以",
        },
        "tolerances": values(Tolerance),
        "activity_kinds": values(ActivityKind),
        "transit_modes": values(TransitMode),
        "confidence_levels": values(Confidence),
        "cost_sources": values(CostSource),
    }
