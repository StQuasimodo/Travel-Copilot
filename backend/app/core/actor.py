"""请求身份上下文；不保存认证令牌或密码。"""

from contextvars import ContextVar
from dataclasses import dataclass


@dataclass(frozen=True)
class Actor:
    id: str
    username: str
    is_admin: bool


current_actor: ContextVar[Actor | None] = ContextVar("workspace_actor", default=None)
