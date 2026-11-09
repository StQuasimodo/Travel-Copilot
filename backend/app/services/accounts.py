"""可选的本地账户模式；会话仅存摘要，密码使用随机盐scrypt。"""

import hashlib
import hmac
import secrets
import threading
import time
from datetime import datetime, timedelta, timezone
from functools import lru_cache

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse

from app.core.actor import current_actor
from app.core.cache import TtlCache
from app.core.config import get_settings
from app.core.errors import AppError, ErrorCode
from app.db.session import get_session_factory
from app.repositories import accounts

_attempts = TtlCache[str, tuple[int, float]](maxsize=4096, ttl_seconds=300, name="account_attempts")
_attempt_lock = threading.Lock()


def limit_attempts(host: str, username: str) -> None:
    with _attempt_lock:
        for label, maximum in [(f"host:{host}", 100), (f"user:{username.lower()}", 15)]:
            previous = _attempts.get(label)
            count, started = (
                previous
                if previous and time.monotonic() - previous[1] < 300
                else (0, time.monotonic())
            )
            if count >= maximum:
                raise AppError(
                    ErrorCode.VALIDATION_FAILED,
                    "账户尝试过于频繁，请5分钟后再试。",
                    status_code=429,
                )
            _attempts.set(label, (count + 1, started))


def hash_token(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def hash_password(password: str, salt: str | None = None) -> str:
    salt = salt or secrets.token_hex(16)
    value = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()
    return f"{salt}:{value}"


def verify_password(password: str, stored: str) -> bool:
    try:
        return hmac.compare_digest(hash_password(password, stored.split(":")[0]), stored)
    except (ValueError, TypeError):
        return False


@lru_cache(maxsize=1)
def dummy_password_hash() -> str:
    return hash_password("dummy-login-verification-only")


def session_for(session, user_id: str) -> str:
    token = secrets.token_urlsafe(32)
    accounts.save_session(
        session, hash_token(token), user_id, datetime.now(timezone.utc) + timedelta(days=7)
    )
    return token


class AccountMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        settings = get_settings()
        if (
            not settings.accounts_enabled
            or not request.url.path.startswith("/api/")
            or request.method == "OPTIONS"
        ):
            return await call_next(request)
        if request.url.path in {"/api/health", "/api/accounts/status"}:
            return await call_next(request)
        public = (
            "/api/health",
            "/api/accounts/status",
            "/api/accounts/register",
            "/api/accounts/login",
            "/api/accounts/session",
        )
        if request.url.path.startswith("/api/shares/public/"):
            return await call_next(request)
        failure = lambda message, code, status: JSONResponse(
            {"error": {"code": code, "message": message}},
            status_code=status,
            headers={"Cache-Control": "no-store"},
        )
        origin = request.headers.get("origin")
        if (
            request.method not in {"GET", "HEAD"}
            and origin
            and origin not in {*settings.cors_origin_list, str(request.base_url).rstrip("/")}
        ):
            return failure("来源不受信任，操作未执行。", "AUTH_FORBIDDEN", 403)
        with get_session_factory()() as session:
            actor = accounts.authenticate(
                session, hash_token(request.cookies.get("travel_session", ""))
            )
            if actor is None and request.url.path not in public:
                return failure("请先登录。", "AUTH_REQUIRED", 401)
            parts = request.url.path.strip("/").split("/")
            if (
                actor
                and len(parts) > 2
                and parts[:2] == ["api", "trips"]
                and parts[2] not in {"backups", "journeys"}
            ):
                member = accounts.membership(session, parts[2], actor.id)
                if not member:
                    return failure("找不到该旅行计划。", "NOT_FOUND", 404)
                if request.method not in {"GET", "HEAD"} and member.role == "viewer":
                    return failure("当前成员只有只读权限。", "AUTH_FORBIDDEN", 403)
            if (
                actor
                and request.url.path.startswith("/api/travel-notes/login")
                and not actor.is_admin
            ):
                return failure("只有管理员可管理共享数据源登录。", "AUTH_FORBIDDEN", 403)
        token = current_actor.set(actor)
        try:
            return await call_next(request)
        finally:
            current_actor.reset(token)
