"""FastAPI 应用入口。

约定：
- 所有可预期错误以 {error: {code, message, details}} 返回，前端据 code 渲染提示。
- CORS 只允许配置中列出的前端源。
- 启动时创建数据库表；数据库不可用不会让进程崩溃，而是由 /api/health 如实报告。
"""

from __future__ import annotations

import uuid
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api.routes import config as config_routes
from app.api.routes import health as health_routes
from app.api.routes import map as map_routes, images as image_routes
from app.api.routes import places as place_routes
from app.api.routes import routes as route_routes
from app.api.routes import trips as trip_routes
from app.api.routes import travel_notes as travel_notes_routes
from app.api.routes import experiences as experience_routes
from app.api.routes import budgets as budget_routes
from app.api.routes import exports as export_routes
from app.api.routes import preflight as preflight_routes
from app.api.routes import execution as execution_routes
from app.api.routes import expenses as expense_routes
from app.api.routes import schedule as schedule_routes
from app.api.routes import reservations as reservation_routes
from app.api.routes import backups as backup_routes
from app.api.routes import accounts as account_routes
from app.api.routes import workspace as workspace_routes
from app.api.routes import journeys as journey_routes, shares as share_routes
from app.api.routes import agent as agent_routes
from app.api.routes import replacement as replacement_routes
from app.api.routes import extraction as extraction_routes
from app.api.routes import offline as offline_routes
from app.api.routes import workspace_archive as workspace_archive_routes
from app.services.accounts import AccountMiddleware
from app.core.config import get_settings
from app.core.errors import AppError, ErrorCode
from app.core.logging import configure_logging, get_logger

logger = get_logger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    configure_logging()
    logger.info(
        "app.starting",
        extra={"environment": settings.app_env, "model": settings.deepseek_model},
    )

    try:
        from app.db.session import init_db

        init_db()
        logger.info("app.database_ready")
    except Exception as exc:  # noqa: BLE001 - 数据库不可用时仍应能启动并由健康检查报告
        logger.error("app.database_init_failed", extra={"error": str(exc)[:300]})

    status = settings.dependency_status()
    if not status["deepseek"] or not status["amap_web_service"]:
        logger.warning(
            "app.missing_credentials",
            extra={
                "deepseek_configured": status["deepseek"],
                "amap_configured": status["amap_web_service"],
                "note": "缺少凭证时规划接口会返回明确错误码，不会伪造成功结果。",
            },
        )

    yield
    logger.info("app.stopping")


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Travel Copilot API",
        version="0.1.0",
        description=(
            "AI 旅行规划后端：真实地图数据 + DeepSeek 结构化规划 + 确定性约束校验。"
            "所有地点均来自高德 POI 检索，交通耗时来自高德路径规划。"
        ),
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=settings.accounts_enabled,
        allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "Accept", "X-Backup-Preview", "X-Import-Key", "X-Offline-Preview"],
    )
    app.add_middleware(AccountMiddleware)

    @app.middleware("http")
    async def attach_request_id(request: Request, call_next):  # noqa: ANN001, ANN202
        request_id = request.headers.get("x-request-id") or uuid.uuid4().hex[:12]
        request.state.request_id = request_id
        response = await call_next(request)
        response.headers["x-request-id"] = request_id
        return response

    @app.exception_handler(AppError)
    async def handle_app_error(_request: Request, exc: AppError) -> JSONResponse:
        if exc.status_code >= 500:
            logger.error("app.error", extra={"code": exc.code.value, "error": exc.message})
        else:
            logger.info("app.handled_error", extra={"code": exc.code.value, "status": exc.status_code})
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": exc.to_payload()},
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=422,
            content={
                "error": {
                    "code": ErrorCode.VALIDATION_FAILED.value,
                    "message": "输入校验未通过，请检查填写的内容。",
                    "details": {"fields": _format_validation_errors(exc)},
                }
            },
        )

    @app.exception_handler(Exception)
    async def handle_unexpected(_request: Request, exc: Exception) -> JSONResponse:
        logger.exception("app.unhandled_error", extra={"error": str(exc)[:300]})
        return JSONResponse(
            status_code=500,
            content={
                "error": {
                    "code": ErrorCode.INTERNAL_ERROR.value,
                    "message": "服务器内部错误，请查看后端日志。",
                }
            },
        )

    app.include_router(health_routes.router, prefix="/api")
    app.include_router(account_routes.router, prefix="/api")
    app.include_router(workspace_routes.router, prefix="/api")
    app.include_router(journey_routes.router, prefix="/api")
    app.include_router(share_routes.router, prefix="/api")
    app.include_router(agent_routes.router, prefix="/api")
    app.include_router(replacement_routes.router, prefix="/api")
    app.include_router(extraction_routes.router, prefix="/api")
    app.include_router(offline_routes.router, prefix="/api")
    app.include_router(workspace_archive_routes.router, prefix="/api")
    app.include_router(trip_routes.router, prefix="/api")
    app.include_router(travel_notes_routes.router, prefix="/api")
    app.include_router(experience_routes.router, prefix="/api")
    app.include_router(budget_routes.router, prefix="/api")
    app.include_router(export_routes.router, prefix="/api")
    app.include_router(preflight_routes.router, prefix="/api")
    app.include_router(execution_routes.router, prefix="/api")
    app.include_router(expense_routes.router, prefix="/api")
    app.include_router(schedule_routes.router, prefix="/api")
    app.include_router(reservation_routes.router, prefix="/api")
    app.include_router(backup_routes.router, prefix="/api")
    app.include_router(place_routes.router, prefix="/api")
    app.include_router(route_routes.router, prefix="/api")
    app.include_router(config_routes.router, prefix="/api")
    # 地图 Provider 架构的对外入口（配置 / 能力 / 诊断 / 路线 / 路况 / 地理编码）
    app.include_router(map_routes.router, prefix="/api")
    app.include_router(image_routes.router, prefix="/api")

    @app.get("/", include_in_schema=False)
    async def root() -> dict[str, str]:
        return {
            "service": "Travel Copilot API",
            "docs": "/docs",
            "health": "/api/health",
        }

    return app


def _format_validation_errors(exc: RequestValidationError) -> list[dict[str, Any]]:
    """把 Pydantic 错误整理成前端可直接展示的字段列表。"""
    formatted: list[dict[str, Any]] = []
    for error in exc.errors()[:20]:
        location = ".".join(str(part) for part in error.get("loc", ()) if part != "body")
        formatted.append(
            {
                "field": location or "(请求体)",
                "message": error.get("msg", "格式不正确"),
                "type": error.get("type", "unknown"),
            }
        )
    return formatted


app = create_app()
