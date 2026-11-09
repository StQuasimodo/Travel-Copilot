"""统一错误类型与稳定错误码。

前端依赖 error.code 渲染不同的引导文案，因此这些取值属于对外契约，
修改时必须同步更新 frontend/lib/types.ts 与 docs/ARCHITECTURE.md。
"""

from __future__ import annotations

from enum import StrEnum
from typing import Any


class ErrorCode(StrEnum):
    """稳定的机器可读错误码。"""

    # 配置类：用户尚未提供凭证，属于可预期的状态而非故障
    LLM_NOT_CONFIGURED = "LLM_NOT_CONFIGURED"
    AMAP_NOT_CONFIGURED = "AMAP_NOT_CONFIGURED"
    BAIDU_NOT_CONFIGURED = "BAIDU_NOT_CONFIGURED"
    MAP_PROVIDER_NOT_CONFIGURED = "MAP_PROVIDER_NOT_CONFIGURED"
    MAP_CAPABILITY_UNAVAILABLE = "MAP_CAPABILITY_UNAVAILABLE"
    MAP_BROWSER_NOT_CONFIGURED = "MAP_BROWSER_NOT_CONFIGURED"

    TRAVEL_NOTES_NOT_CONFIGURED = "TRAVEL_NOTES_NOT_CONFIGURED"
    TRAVEL_NOTES_LOGIN_REQUIRED = "TRAVEL_NOTES_LOGIN_REQUIRED"
    TRAVEL_NOTES_REFERENCE_EXPIRED = "TRAVEL_NOTES_REFERENCE_EXPIRED"

    # 输入类
    VALIDATION_FAILED = "VALIDATION_FAILED"
    NOT_FOUND = "NOT_FOUND"

    # 外部服务类
    UPSTREAM_TIMEOUT = "UPSTREAM_TIMEOUT"
    UPSTREAM_AUTH_FAILED = "UPSTREAM_AUTH_FAILED"
    UPSTREAM_QUOTA_EXCEEDED = "UPSTREAM_QUOTA_EXCEEDED"
    UPSTREAM_RATE_LIMITED = "UPSTREAM_RATE_LIMITED"
    UPSTREAM_INVALID_RESPONSE = "UPSTREAM_INVALID_RESPONSE"
    UPSTREAM_UNAVAILABLE = "UPSTREAM_UNAVAILABLE"

    # 规划类
    PLANNING_FAILED = "PLANNING_FAILED"
    NO_CANDIDATE_PLACES = "NO_CANDIDATE_PLACES"
    PLAN_RATE_LIMITED = "PLAN_RATE_LIMITED"
    INSTRUCTION_UNSUPPORTED = "INSTRUCTION_UNSUPPORTED"
    PLAN_IN_PROGRESS = "PLAN_IN_PROGRESS"
    PLAN_DEADLINE_EXCEEDED = "PLAN_DEADLINE_EXCEEDED"
    PLAN_BUDGET_EXCEEDED = "PLAN_BUDGET_EXCEEDED"

    # 兜底
    INTERNAL_ERROR = "INTERNAL_ERROR"


class AppError(Exception):
    """所有可预期错误的基类。

    携带稳定错误码、面向用户的中文提示，以及可选的排查细节。
    details 中绝不允许放入密钥或完整请求体。
    """

    def __init__(
        self,
        code: ErrorCode,
        message: str,
        *,
        status_code: int = 400,
        details: dict[str, Any] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.details = details or {}

    def to_payload(self) -> dict[str, Any]:
        payload: dict[str, Any] = {"code": self.code.value, "message": self.message}
        if self.details:
            payload["details"] = self.details
        return payload


class NotConfiguredError(AppError):
    """缺少必需的外部服务凭证。"""

    def __init__(self, code: ErrorCode, message: str, hint: str) -> None:
        super().__init__(code, message, status_code=409, details={"hint": hint})


class UpstreamError(AppError):
    """外部服务调用失败。"""

    def __init__(
        self,
        code: ErrorCode,
        message: str,
        *,
        provider: str,
        status_code: int = 502,
        details: dict[str, Any] | None = None,
    ) -> None:
        merged = {"provider": provider}
        if details:
            merged.update(details)
        super().__init__(code, message, status_code=status_code, details=merged)


class NotFoundError(AppError):
    def __init__(self, message: str, *, resource: str, resource_id: str | int) -> None:
        super().__init__(
            ErrorCode.NOT_FOUND,
            message,
            status_code=404,
            details={"resource": resource, "id": str(resource_id)},
        )
