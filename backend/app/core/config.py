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
    accounts_enabled: bool = False
    accounts_bootstrap_token: str = Field(default='',repr=False)

    # ── DeepSeek ──────────────────────────────────────────────
    deepseek_api_key: str = ""
    deepseek_base_url: str = "https://api.deepseek.com"
    deepseek_model: str = "deepseek-flash"
    deepseek_timeout_seconds: float = Field(default=60.0, gt=0, le=120)
    deepseek_max_retries: int = Field(default=2, ge=0, le=2)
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

    # ── 百度地图 ──────────────────────────────────────────────
    # 百度使用 AK（服务端）与浏览器端 AK 两种；两者不能混用。
    baidu_map_ak: str = ""
    next_public_baidu_map_ak: str = ""

    # ── 地图 Provider 选择 ────────────────────────────────────
    # auto = 按"已配置凭证"自动选择；也可显式指定 amap / baidu / none
    map_provider: str = "auto"
    # 是否允许使用某个 Provider 的实时路况能力。
    # 默认 false：高德交通态势属于高级服务接口（官方要求商务咨询），
    # 普通个人 Key 不应假定可用（见 docs/MAP_PROVIDERS.md §3）。
    map_traffic_enabled: bool = False

    # ── 无 Key 模式底图 ───────────────────────────────────────
    # 底图必须有明确使用许可并携带署名。默认使用 OpenFreeMap：
    # 无 Key、无请求数上限声明、官方明确允许商业使用（见 docs/MAP_PROVIDERS.md §6）。
    map_tile_source: str = "openfreemap"
    # 自定义瓦片（自建或商业服务）；填写后优先于 map_tile_source
    map_tile_url_template: str = ""
    map_tile_attribution: str = ""
    map_tile_max_zoom: int = 20

    # 浏览器端渲染器：maplibre（默认，零配置可用）| amap（需浏览器端 JS API Key）
    # 默认 maplibre 的原因：它不需要任何 Key 就能显示真实底图，
    # 因此"克隆下来就能看到地图"成立；高德原生底图作为可选增强。
    map_renderer: str = "maplibre"

    # ── 成本与限流 ────────────────────────────────────────────
    planner_max_candidates: int = Field(default=40, ge=5, le=200)
    # 高德免费 Key 的并发额度很小（实测规划流程并发检索会触发 10021），
    # 默认降到 2；追求速度可在 .env 调高，但要自己承担限流风险
    external_api_concurrency: int = Field(default=2, ge=1, le=16)
    plan_rate_limit_seconds: int = Field(default=60, ge=0, le=3600)
    planner_timeout_seconds: float = Field(default=150, gt=0, le=170)
    planner_max_map_requests: int = Field(default=200, ge=1, le=2000)
    planner_max_llm_requests: int = Field(default=4, ge=1, le=12)
    cache_poi_ttl_seconds: int = Field(default=86400, ge=0)
    cache_route_ttl_seconds: int = Field(default=1800, ge=0)

    # ── 图片图源 ──────────────────────────────────────────────
    # auto: 配了 Key 就用对应图源，没配则降级为本地渐变占位
    image_provider: str = "auto"
    # 密钥只允许存在于服务端环境变量，绝不进入响应体、日志或构建产物
    unsplash_access_key: str = ""
    unsplash_timeout_seconds: float = 8.0
    # 检索结果缓存时长（秒）。默认 24h；配合持久映射可把配额消耗降到最低
    image_cache_ttl_seconds: float = 86400.0

    # ── 游客经验数据源 ────────────────────────────────────────
    travel_notes_provider: str = "fixture"
    travel_notes_api_key: str = ""
    travel_notes_api_base_url: str = ""
    travel_notes_timeout_seconds: float = Field(default=10, gt=0, le=60)
    travel_notes_total_timeout_seconds: float = Field(default=30, gt=0, le=120)
    travel_notes_cache_ttl_seconds: float = Field(default=300, ge=0, le=3600)

    # ── 日志 ──────────────────────────────────────────────────
    log_level: str = "INFO"
    travel_data_base_url: str = ''
    travel_data_api_key: str = Field(default='', repr=False)
    import_allowed_hosts: str = 'zh.wikipedia.org,en.wikipedia.org'
    ocr_tessdata_dir: str = ''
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
    def baidu_configured(self) -> bool:
        return bool(self.baidu_map_ak.strip())

    @property
    def map_browser_configured(self) -> bool:
        """是否存在任意可用的浏览器端地图凭证。"""
        return bool(
            self.next_public_amap_js_key.strip() or self.next_public_baidu_map_ak.strip()
        )

    @property
    def any_map_service_configured(self) -> bool:
        """是否存在任意可用的服务端地图凭证（决定能否做真实检索与路线）。"""
        return self.amap_configured or self.baidu_configured

    def dependency_status(self) -> dict[str, bool]:
        """只暴露配置与否，绝不回显任何密钥内容。"""
        return {
            "deepseek": self.llm_configured,
            "amap_web_service": self.amap_configured,
            "baidu_web_service": self.baidu_configured,
            "amap_js_api": bool(self.next_public_amap_js_key.strip()),
            "baidu_js_api": bool(self.next_public_baidu_map_ak.strip()),
            "travel_notes": self.travel_notes_provider != "disabled" and (
                self.travel_notes_provider != "xiaohongshu_mcp" or bool(self.travel_notes_api_base_url.strip())),
        }


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
