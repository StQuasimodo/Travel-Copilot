import importlib.util
import shutil
import httpx
from fastapi import APIRouter
from starlette.concurrency import run_in_threadpool

from app.core.config import get_settings
from app.services.extraction import ExtractInput, fail, file_text, ocr_available, ocr_options, url_text

router = APIRouter(prefix="/imports", tags=["imports"])


@router.get("/capabilities")
def capabilities() -> dict:
    settings = get_settings()
    has_pypdf = importlib.util.find_spec("pypdf") is not None
    return {
        "pdf": has_pypdf or bool(shutil.which("pdftotext") and shutil.which("prlimit")),
        "ocr": ocr_available(),
        "ocr_language": ocr_options()[1],
        "allowed_hosts": [host for host in settings.import_allowed_hosts.split(",") if host],
    }


@router.post("/extract")
async def extract(payload: ExtractInput) -> dict:
    if bool(payload.url) == bool(payload.content_base64):
        fail("请选择网页或文件中的一种。")
    if payload.url:
        async with httpx.AsyncClient(timeout=10, follow_redirects=False, trust_env=False) as client:
            return await url_text(payload.url, get_settings(), client)
    return await run_in_threadpool(file_text, payload)
