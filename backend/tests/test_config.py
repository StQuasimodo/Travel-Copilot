"""配置加载测试。

为什么需要这些测试：如果 .env 的加载路径不对，用户照着 README 填了 Key 却不生效，
而且**不会报错**，只会表现为"功能莫名不可用"——这是最难排查的一类故障。
因此这里锁定三件事：
1. 项目根目录的 .env 能被读到（后端从 backend/ 目录启动也能读到）；
2. backend/.env 作为备选路径同样生效；
3. 密钥类字段绝不出现在 dependency_status 或任何可序列化输出中。
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from app.core.config import BACKEND_DIR, PROJECT_ROOT, Settings


def test_env_file_paths_point_at_project_root_and_backend() -> None:
    """两个候选路径必须分别指向项目根目录与 backend/ 目录。"""
    assert (PROJECT_ROOT / ".env.example").exists(), "项目根目录应存在 .env.example"
    assert BACKEND_DIR.name == "backend"
    assert (BACKEND_DIR / "app" / "main.py").exists()
    assert PROJECT_ROOT == BACKEND_DIR.parent


def test_project_root_env_file_is_loaded(tmp_path: Path) -> None:
    """项目根目录的 .env 必须能覆盖默认值 —— 这正是 README 让用户放 .env 的位置。

    为什么用子进程验证：pydantic-settings 的 env_file 由 Settings.model_config 定义，
    构造参数 _env_file 的优先级与之相互影响，直接单测容易测出"假象"。
    这里改为模拟真实使用方式：写一份 .env 到项目根目录，再从 backend/ 目录启动一个进程。
    为避免污染工作区，真正的 .env 不存在时才创建临时文件。
    """
    import os
    import subprocess
    import sys

    real_env = PROJECT_ROOT / ".env"
    if real_env.exists():
        pytest.skip("工作区已有真实 .env，跳过以免覆盖用户配置")

    real_env.write_text(
        "AMAP_WEB_SERVICE_KEY=VERIFY-KEY-ROOT-ENV\nDEEPSEEK_MODEL=VERIFY-MODEL-ROOT-ENV\n",
        encoding="utf-8",
    )
    try:
        script = (
            "from app.core.config import Settings\n"
            "s = Settings()\n"
            "print(s.amap_web_service_key)\n"
            "print(s.deepseek_model)\n"
        )
        # 关键：必须清掉 conftest 为隔离而设置的同名环境变量。
        # pydantic-settings 的优先级是「环境变量 > .env」，
        # 而 conftest 里有 os.environ.setdefault("AMAP_WEB_SERVICE_KEY", "")，
        # 若不清掉，子进程读到的是那个空字符串，测试会误报".env 未生效"。
        clean_env = {
            key: value
            for key, value in os.environ.items()
            if key not in {"AMAP_WEB_SERVICE_KEY", "DEEPSEEK_MODEL", "DEEPSEEK_API_KEY"}
        }
        clean_env["PYTHONIOENCODING"] = "utf-8"
        result = subprocess.run(
            [sys.executable, "-c", script],
            cwd=BACKEND_DIR,
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=clean_env,
        )
        assert result.returncode == 0, f"子进程失败：{result.stderr[-500:]}"
        # 只断言"两个值都被读到"，不断言顺序：输出顺序与真正要验证的行为无关
        assert "VERIFY-KEY-ROOT-ENV" in result.stdout, f"根目录 .env 未被加载：{result.stdout}"
        assert "VERIFY-MODEL-ROOT-ENV" in result.stdout
    finally:
        real_env.unlink(missing_ok=True)


def test_settings_defaults_are_usable_without_any_env_file() -> None:
    """没有任何 .env 时也必须能构造出可用配置（零配置可启动）。"""
    settings = Settings(_env_file=None)  # type: ignore[call-arg]
    assert settings.map_provider == "auto"
    assert settings.map_renderer == "maplibre"
    assert settings.map_tile_source == "openfreemap"
    assert settings.map_traffic_enabled is False
    assert settings.llm_configured is False
    assert settings.amap_configured is False
    assert settings.baidu_configured is False
    # 无任何凭证时不应声称"可用于规划"
    assert settings.any_map_service_configured is False


def test_sqlite_url_is_resolved_to_backend_directory() -> None:
    """相对 SQLite 路径必须解析到 backend/，否则数据库位置会随启动目录漂移。"""
    settings = Settings(_env_file=None, database_url="sqlite:///./travel.db")  # type: ignore[call-arg]
    resolved = settings.sqlalchemy_url
    assert resolved.startswith("sqlite:///")
    assert "travel.db" in resolved
    # 必须落在 backend 目录下，而不是进程当前目录
    assert BACKEND_DIR.as_posix() in resolved


def test_absolute_sqlite_url_is_left_untouched() -> None:
    absolute = "sqlite:///D:/somewhere/other.db"
    settings = Settings(_env_file=None, database_url=absolute)  # type: ignore[call-arg]
    assert settings.sqlalchemy_url == absolute


def test_dependency_status_exposes_only_booleans() -> None:
    """依赖状态会出现在 /api/health 里，只能是布尔值。"""
    settings = Settings(  # type: ignore[call-arg]
        _env_file=None,
        deepseek_api_key="SECRET-LLM",
        amap_web_service_key="SECRET-AMAP",
        baidu_map_ak="SECRET-BAIDU",
        next_public_amap_js_key="SECRET-JS",
    )
    status = settings.dependency_status()
    assert all(isinstance(value, bool) for value in status.values())

    serialized = json.dumps(
        {"status": status, "model": settings.deepseek_model}, ensure_ascii=False
    )
    for secret in ("SECRET-LLM", "SECRET-AMAP", "SECRET-BAIDU", "SECRET-JS"):
        assert secret not in serialized


def test_env_example_contains_no_real_credentials() -> None:
    """仓库里的模板只能有占位符与说明，绝不能出现真实凭证。

    判定依据是**值的形态**而不是变量名：像 DEEPSEEK_MAX_TOKENS=8192 这种
    纯数字配置不是密钥，不该被误报；而任何"看起来像密钥的长字符串"都必须拦下。
    """
    content = (PROJECT_ROOT / ".env.example").read_text(encoding="utf-8")
    suspicious: list[str] = []
    for line in content.splitlines():
        stripped = line.strip()
        if stripped.startswith("#") or "=" not in stripped:
            continue
        name, _, raw_value = stripped.partition("=")
        value = raw_value.strip()
        if not value:
            continue  # 留空 = 让用户自己填，正是期望状态
        if _looks_like_placeholder(value):
            continue
        if _looks_like_credential(name.strip(), value):
            suspicious.append(f"{name.strip()}={value}")

    assert suspicious == [], f".env.example 中可能存在真实凭证：{suspicious}"


def _looks_like_placeholder(value: str) -> bool:
    """中文说明、"你的xxx"、尖括号占位、example 等都属于占位符。"""
    lowered = value.lower()
    if any(token in value for token in ("你的", "示例", "占位")):
        return True
    if value.startswith("<") and value.endswith(">"):
        return True
    return any(token in lowered for token in ("your-", "example", "placeholder", "changeme"))


def _looks_like_credential(name: str, value: str) -> bool:
    """判断一个值是否像真实凭证。

    真实密钥的形态很固定：**不含分隔符的长字符串**（如 sk-xxxx、32 位十六进制）。
    而 URL、数据库地址、逗号分隔的坐标、域名列表都含 `://`、`.` 或 `,`，
    它们是配置而不是密钥。因此这里先排除"结构性"的值，再看长度与字符构成。
    """
    lowered = value.lower()
    if lowered in {"true", "false", "null", "none"}:
        return False
    if value.isdigit():
        return False  # 端口、超时、token 上限等数量型配置

    # 结构性值：URL、路径、域名、坐标列表、逗号分隔列表
    if any(marker in value for marker in ("://", "/", "\\", ",", ";", " ")):
        return False
    if "." in value:
        return False  # 域名、文件扩展名、坐标

    # 到这里剩下的都是单段无分隔符的值。真实密钥通常较长。
    if len(value) < 24:
        return False
    has_alpha = any(char.isalpha() for char in value)
    has_digit = any(char.isdigit() for char in value)
    return has_alpha and has_digit


def test_env_example_documents_all_new_map_variables() -> None:
    """新增的地图配置项必须在模板里有说明，否则用户无从得知。"""
    content = (PROJECT_ROOT / ".env.example").read_text(encoding="utf-8")
    for variable in (
        "MAP_PROVIDER",
        "MAP_RENDERER",
        "MAP_TRAFFIC_ENABLED",
        "MAP_TILE_SOURCE",
        "MAP_TILE_URL_TEMPLATE",
        "MAP_TILE_ATTRIBUTION",
        "BAIDU_MAP_AK",
        "AMAP_WEB_SERVICE_KEY",
        "DEEPSEEK_API_KEY",
    ):
        assert variable in content, f".env.example 缺少 {variable}"
