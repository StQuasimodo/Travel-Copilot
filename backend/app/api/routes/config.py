"""地图配置与 JS API 脚本代理。

安全设计（依据高德官方 JS API 2.0 安全密钥文档）：
- 官方明确要求 securityJsCode 不应以明文出现在前端源码中，建议通过后端代理。
  因此这里提供 /config/map/script，由后端拼接安全密钥后返回 JS API 加载脚本，
  浏览器引用同源脚本，源码里看不到安全密钥。
- 服务端 Web 服务 Key 与签名密钥永远不在这里出现。
- 浏览器 Key 仍必须配合高德控制台的域名白名单，这是最后一道防线。
"""

from __future__ import annotations

import httpx
from fastapi import APIRouter, Query, Response

from app.core.config import get_settings
from app.core.errors import ErrorCode, UpstreamError
from app.core.logging import get_logger
from app.schemas.plan import MapConfigResponse

logger = get_logger(__name__)
router = APIRouter(prefix="/config", tags=["config"])


@router.get("/map", response_model=MapConfigResponse, summary="下发浏览器端地图配置")
def map_config() -> MapConfigResponse:
    settings = get_settings()
    configured = settings.map_browser_configured
    hint = None
    if not configured:
        hint = (
            "未配置 NEXT_PUBLIC_AMAP_JS_KEY，地图将显示为未配置状态。"
            "请在高德控制台创建「Web端(JS API)」类型的 Key，并配置域名白名单（localhost 与你的生产域名）。"
        )
    elif not settings.next_public_amap_security_code:
        hint = (
            "未配置安全密钥（securityJsCode）。2021-12-02 之后申请的 Key 必须配置安全密钥，"
            "否则地图可能无法加载。"
        )

    return MapConfigResponse(
        configured=configured,
        js_key=settings.next_public_amap_js_key or None,
        proxy_script_path="/api/config/map/script",
        default_center=settings.next_public_amap_default_center,
        default_zoom=settings.next_public_amap_default_zoom,
        hint=hint,
    )


@router.get("/map/script", summary="代理高德 JS API 加载脚本（注入安全密钥）")
async def map_script() -> Response:
    """返回一段 JS，在其中注入 securityJsCode 后再加载高德 JS API。

    这样安全密钥不会出现在前端源码与 bundle 里，只在运行时由同源接口下发。
    """
    settings = get_settings()
    if not settings.map_browser_configured:
        raise UpstreamError(
            ErrorCode.MAP_BROWSER_NOT_CONFIGURED,
            "浏览器端地图未配置，无法加载高德 JS API。",
            provider="amap",
            status_code=409,
            details={
                "hint": "请在 .env 中设置 NEXT_PUBLIC_AMAP_JS_KEY（类型须为「Web端(JS API)」）。"
            },
        )

    script = _build_loader_script(
        js_key=settings.next_public_amap_js_key,
        security_code=settings.next_public_amap_security_code,
    )
    return Response(
        content=script,
        media_type="application/javascript; charset=utf-8",
        headers={
            # 地图加载脚本不需要被缓存，避免轮换 Key 后仍加载旧配置
            "Cache-Control": "no-store",
        },
    )


def _build_loader_script(*, js_key: str, security_code: str) -> str:
    """生成注入安全密钥并加载 JS API 2.0 的脚本。

    高德 JS API 2.0 要求在任何加载之前设置 window._AMapSecurityConfig。
    """
    import json

    key_literal = json.dumps(js_key)
    security_literal = json.dumps(security_code)
    return f"""(function () {{
  if (window.__travelCopilotAmapLoader) {{ return; }}
  window.__travelCopilotAmapLoader = true;
  window._AMapSecurityConfig = {{ securityJsCode: {security_literal} }};
  var script = document.createElement('script');
  script.src = 'https://webapi.amap.com/maps?v=2.0&key=' + encodeURIComponent({key_literal}) + '&plugin=AMap.Scale,AMap.ToolBar';
  script.async = true;
  script.onerror = function () {{
    window.dispatchEvent(new CustomEvent('amap-load-error'));
  }};
  document.head.appendChild(script);
}})();
"""


@router.get("/map/static", summary="静态地图 URL（服务端生成，URL 含 Key，勿下发前端）")
async def static_map_preview(
    lng: float = Query(ge=-180.0, le=180.0),
    lat: float = Query(ge=-90.0, le=90.0),
    zoom: int = Query(default=13, ge=1, le=18),
    width: int = Query(default=750, ge=64, le=1024),
    height: int = Query(default=420, ge=64, le=1024),
) -> Response:
    """把静态地图图片直接代理回前端，避免把带 Key 的 URL 暴露出去。"""
    from app.schemas.place import GeoPoint
    from app.services.amap.client import AmapClient

    settings = get_settings()
    client = AmapClient(settings)
    try:
        url = client.static_map_url(
            center=GeoPoint(lng=lng, lat=lat), zoom=zoom, size=f"{width}*{height}"
        )
    finally:
        await client.aclose()

    try:
        async with httpx.AsyncClient(
            timeout=10.0, follow_redirects=False, trust_env=False
        ) as http:
            upstream = await http.get(url)
            upstream.raise_for_status()
    except httpx.TimeoutException as exc:
        raise UpstreamError(
            ErrorCode.UPSTREAM_TIMEOUT,
            "静态地图服务响应超时，请稍后重试。",
            provider="amap",
        ) from exc
    except httpx.HTTPStatusError as exc:
        raise UpstreamError(
            ErrorCode.UPSTREAM_UNAVAILABLE,
            f"静态地图服务返回异常状态（HTTP {exc.response.status_code}）。",
            provider="amap",
        ) from exc
    except httpx.HTTPError as exc:
        raise UpstreamError(
            ErrorCode.UPSTREAM_UNAVAILABLE,
            "静态地图服务暂时不可用，请稍后重试。",
            provider="amap",
        ) from exc

    return Response(
        content=upstream.content,
        media_type=upstream.headers.get("content-type", "image/png"),
        headers={"Cache-Control": "public, max-age=600"},
    )


__all__ = ["router"]
