"""本地设置与 SQLite 热备份快照接口测试（全部使用临时目录，不触碰用户 .env 与数据库）。"""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.api.routes import settings as settings_route
from app.core.config import get_settings
from app.main import app


def test_read_and_update_local_settings_never_exposes_plaintext_keys(
    tmp_path: Path, monkeypatch
) -> None:
    env_file = tmp_path / ".env"
    env_file.write_text("# comment\nCUSTOM_KEEP=hello\nDEEPSEEK_MODEL=deepseek-chat\n", encoding="utf-8")

    monkeypatch.setattr(settings_route, "_env_file_path", lambda: env_file)
    monkeypatch.setenv("DEEPSEEK_API_KEY", "sk-initial-secret-9999")
    monkeypatch.setenv("AMAP_WEB_SERVICE_KEY", "")
    monkeypatch.setenv("TRAVEL_NOTES_PROVIDER", "fixture")
    get_settings.cache_clear()

    try:
        with TestClient(app) as client:
            res = client.get("/api/settings")
            assert res.status_code == 200
            body = res.json()
            assert "sk-initial-secret-9999" not in res.text
            assert body["keys"]["deepseek_api_key"]["configured"] is True
            assert body["keys"]["deepseek_api_key"]["masked"] == "sk-i••••9999"
            assert body["keys"]["amap_web_service_key"]["configured"] is False

            # 更新非敏感项与新 Key
            upd = client.put(
                "/api/settings",
                json={
                    "travel_notes_provider": "deepseek_search",
                    "plan_rate_limit_seconds": 5,
                    "amap_web_service_key": "amap-new-secret-1234",
                    "next_public_amap_js_key": "amap-js-key-5678",
                },
            )
            assert upd.status_code == 200, upd.text
            upd_body = upd.json()
            assert "amap-new-secret-1234" not in upd.text
            assert upd_body["restart_frontend_recommended"] is True
            assert upd_body["settings"]["travel_notes_provider"] == "deepseek_search"
            assert upd_body["settings"]["plan_rate_limit_seconds"] == 5
            assert upd_body["settings"]["keys"]["amap_web_service_key"]["masked"] == "amap••••1234"

            # 确认保留原注释和未知键
            saved_text = env_file.read_text(encoding="utf-8")
            assert "# comment" in saved_text
            assert "CUSTOM_KEEP=hello" in saved_text
            assert "TRAVEL_NOTES_PROVIDER=deepseek_search" in saved_text

            # 拒绝换行注入
            bad = client.put("/api/settings", json={"deepseek_api_key": "abc\nINJECTED=1"})
            assert bad.status_code == 422
    finally:
        get_settings.cache_clear()


def test_database_backup_snapshot_create_and_list(tmp_path: Path, monkeypatch) -> None:
    backup_dir = tmp_path / "backups"
    monkeypatch.setattr(settings_route, "_backup_dir", lambda: backup_dir)

    with TestClient(app) as client:
        before = client.get("/api/settings/backups")
        assert before.status_code == 200
        assert before.json()["backups"] == []

        created = client.post("/api/settings/backups")
        assert created.status_code == 200, created.text
        item = created.json()
        assert item["filename"].startswith("travel-") and item["filename"].endswith(".db")
        assert item["size_bytes"] > 0

        after = client.get("/api/settings/backups")
        assert after.status_code == 200
        assert len(after.json()["backups"]) == 1
        assert after.json()["backups"][0]["filename"] == item["filename"]
