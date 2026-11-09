import hmac
from typing import Literal

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.exc import IntegrityError

from app.api.dependencies import SessionDep
from app.core.actor import current_actor
from app.core.config import get_settings
from app.core.errors import AppError, ErrorCode
from app.repositories import accounts
from app.services.accounts import (
    dummy_password_hash,
    hash_password,
    hash_token,
    limit_attempts,
    session_for,
    verify_password,
)

router = APIRouter(tags=["accounts"])


class Credentials(BaseModel):
    model_config = ConfigDict(extra="forbid")
    username: str = Field(pattern=r"^[a-zA-Z0-9_-]{3,40}$")
    password: str = Field(min_length=12, max_length=128, repr=False, strict=True)
    bootstrap_token: str = Field(default="", max_length=256, repr=False)


def deny(message: str, status: int = 403) -> None:
    raise AppError(ErrorCode.VALIDATION_FAILED, message, status_code=status)


@router.get("/accounts/status")
def status() -> dict:
    return {"enabled": get_settings().accounts_enabled}


@router.get("/accounts/session")
def read_session() -> dict:
    actor = current_actor.get()
    return {
        "enabled": get_settings().accounts_enabled,
        "user": {"username": actor.username, "is_admin": actor.is_admin} if actor else None,
    }


@router.post("/accounts/register")
def register(
    payload: Credentials, response: Response, request: Request, session: SessionDep
) -> dict:
    settings = get_settings()
    if not settings.accounts_enabled:
        deny("账户模式尚未启用。", 409)
    limit_attempts(request.client.host if request.client else "unknown", payload.username)
    first = accounts.count(session) == 0
    if first and (
        not settings.accounts_bootstrap_token
        or not hmac.compare_digest(payload.bootstrap_token, settings.accounts_bootstrap_token)
    ):
        deny("首次管理员注册需要运营方配置的初始化令牌。")
    try:
        user = accounts.register(
            session, payload.username.lower(), hash_password(payload.password), first
        )
        token = session_for(session, user.id)
        session.commit()
    except IntegrityError:
        session.rollback()
        deny("用户名已存在。", 409)
    response.set_cookie(
        "travel_session",
        token,
        httponly=True,
        secure=request.url.scheme == "https",
        samesite="strict",
        max_age=604800,
    )
    response.headers["Cache-Control"] = "no-store"
    return {"username": user.username, "is_admin": user.is_admin}


@router.post("/accounts/login")
def login(payload: Credentials, response: Response, request: Request, session: SessionDep) -> dict:
    if not get_settings().accounts_enabled:
        deny("账户模式尚未启用。", 409)
    limit_attempts(request.client.host if request.client else "unknown", payload.username)
    user = accounts.account(session, payload.username.lower())
    if not verify_password(payload.password, user.password_hash if user else dummy_password_hash()):
        deny("用户名或密码不正确。", 401)
    if user is None:
        deny("用户名或密码不正确。", 401)
    token = session_for(session, user.id)
    session.commit()
    response.set_cookie(
        "travel_session",
        token,
        httponly=True,
        secure=request.url.scheme == "https",
        samesite="strict",
        max_age=604800,
    )
    response.headers["Cache-Control"] = "no-store"
    return {"username": user.username, "is_admin": user.is_admin}


@router.post("/accounts/logout")
def logout(request: Request, response: Response, session: SessionDep) -> dict:
    accounts.logout(session, hash_token(request.cookies.get("travel_session", "")))
    session.commit()
    response.delete_cookie("travel_session")
    return {"logged_out": True}


class MemberInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    username: str = Field(min_length=3, max_length=40)
    role: Literal["editor", "viewer"] | None


@router.get("/trips/{trip_id}/members")
def members(trip_id: str, session: SessionDep) -> dict:
    actor = current_actor.get()
    membership = accounts.membership(session, trip_id, actor.id) if actor else None
    return {
        "enabled": get_settings().accounts_enabled,
        "current_role": membership.role if membership else None,
        "members": accounts.members(session, trip_id),
    }


@router.post("/trips/{trip_id}/members")
def change_member(trip_id: str, payload: MemberInput, session: SessionDep) -> dict:
    actor = current_actor.get()
    owner = accounts.membership(session, trip_id, actor.id) if actor else None
    if owner is None or owner.role != "owner":
        deny("只有行程所有者可修改成员。")
    target = accounts.account(session, payload.username.lower())
    if target is None:
        deny("找不到该账户。", 404)
    if target.id == actor.id:
        deny("不能移除或降级行程所有者。")
    accounts.set_member(session, trip_id, target.id, payload.role)
    session.commit()
    return members(trip_id, session)


@router.get("/accounts/legacy")
def legacy(session: SessionDep) -> list:
    actor = current_actor.get()
    if actor is None or not actor.is_admin:
        deny("只有管理员可查看未归属的历史行程。")
    return accounts.legacy_trips(session)


class ClaimInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    trip_id: str = Field(min_length=1, max_length=64)


@router.post("/accounts/legacy/claim")
def claim(payload: ClaimInput, session: SessionDep) -> dict:
    actor = current_actor.get()
    if actor is None or not actor.is_admin:
        deny("只有管理员可主动归属未认领的历史行程。")
    if not accounts.claim(session, payload.trip_id, actor.id):
        deny("行程不存在或已有成员，未修改归属。", 409)
    session.commit()
    return {"claimed": True}
