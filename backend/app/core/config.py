"""应用配置。

所有配置项来自环境变量（或项目根目录的 .env 文件）。
密钥类字段只允许在后端进程内使用，绝不可序列化到任何 API 响应中。
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# backend/app/core/config.py -> backend/
BACKEND_DIR = Path(__file__).resolve().parents[2]
PROJECT_ROOT = BACKEND_DIR.parent


class Settings(BaseSettings):
    """集中式配置。字段名与环境变量名大小写不敏感地对应。"""

    model_config = SettingsConfigDict(
        env_file=(PROJECT_ROOT / ".env", BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # ── 应用 ──────────────────────────────────────────────────
    app_env: str = "development"
    backend_host: str = "127.0.0.1"
    backend_port: int = 8000
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    database_url: str = "sqlite:///./travel.db"

    # ── DeepSeek ──────────────────────────────────────────────
    deepseek_api_key: str = ""
    deepseek_base_url: str = "https://api.deepseek.com"
    deepseek_model: str = "deepseek-flash"
    deepseek_timeout_seconds: float = 60.0
    deepseek_max_retries: int = 2
    deepseek_max_tokens: int = 8192
    deepseek_thinking_enabled: bool = False

    # ── 高德 · 服务端（Web 服务 API）──────────────────────────
    amap_web_service_key: str = ""
    amap_web_service_secret: str = ""
    amap_sign_enabled: bool = False

    # ── 高德 · 浏览器端（JS API 2.0）──────────────────────────
    next_public_amap_js_key: str = ""
    next_public_amap_security_code: str = ""
    next_public_amap_default_center: str = "116.397428,39.90923"
    next_public_amap_default_zoom: int = 11

    # ── 成本与限流 ────────────────────────────────────────────
    planner_max_candidates: int = Field(default=40, ge=5, le=200)
    external_api_concurrency: int = Field(default=4, ge=1, le=16)
    plan_rate_limit_seconds: int = Field(default=60, ge=0, le=3600)
    cache_poi_ttl_seconds: int = Field(default=86400, ge=0)
    cache_route_ttl_seconds: int = Field(default=1800, ge=0)

    # ── 游客经验数据源 ────────────────────────────────────────
    travel_notes_provider: str = "fixture"
    travel_notes_api_key: str = ""
    travel_notes_api_base_url: str = ""

    # ── 日志 ──────────────────────────────────────────────────
    log_level: str = "INFO"
    log_json: bool = False

    # ── 派生属性 ──────────────────────────────────────────────

    @field_validator("deepseek_base_url")
    @classmethod
    def _strip_trailing_slash(cls, value: str) -> str:
        return value.rstrip("/")

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def sqlalchemy_url(self) -> str:
        """把相对 SQLite 路径解析到 backend/ 目录，避免受启动目录影响。"""
        url = self.database_url
        prefix = "sqlite:///./"
        if url.startswith(prefix):
            filename = url[len(prefix) :]
            return f"sqlite:///{(BACKEND_DIR / filename).as_posix()}"
        return url

    @property
    def llm_configured(self) -> bool:
        return bool(self.deepseek_api_key.strip())

    @property
    def amap_configured(self) -> bool:
        return bool(self.amap_web_service_key.strip())

    @property
    def map_browser_configured(self) -> bool:
        return bool(self.next_public_amap_js_key.strip())

    def dependency_status(self) -> dict[str, bool]:
        """只暴露配置与否，绝不回显任何密钥内容。"""
        return {
            "deepseek": self.llm_configured,
            "amap_web_service": self.amap_configured,
            "amap_js_api": self.map_browser_configured,
            "travel_notes": self.travel_notes_provider != "disabled",
        }


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
