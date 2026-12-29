"""有界提取，结果只供预览，不把导入内容当作外部事实。"""

import base64
import ipaddress
import os
import shutil
import socket
import subprocess
import tempfile
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from pydantic import Field

from app.core.config import BACKEND_DIR, Settings, get_settings
from app.core.errors import AppError, ErrorCode
from app.schemas.experience import ImportExperienceRequest
from app.schemas.workspace import StrictInput

MAX_FILE = 5 * 1024 * 1024


def find_tesseract_binary() -> str | None:
    """跨平台查找 tesseract 可执行文件（Windows 额外探测默认安装目录）。"""
    found = shutil.which("tesseract")
    if found:
        return found
    if os.name == "nt":
        for base in (os.environ.get("ProgramFiles"), os.environ.get("ProgramFiles(x86)")):
            if not base:
                continue
            candidate = Path(base) / "Tesseract-OCR" / "tesseract.exe"
            if candidate.is_file():
                return str(candidate)
    return None


def ocr_available() -> bool:
    if os.name == "nt":
        return find_tesseract_binary() is not None
    return bool(find_tesseract_binary() and shutil.which("prlimit"))


def ocr_options() -> tuple[list[str], str]:
    directory = Path(get_settings().ocr_tessdata_dir or BACKEND_DIR / "data" / "ocr")
    if (directory / "chi_sim.traineddata").is_file() and (directory / "eng.traineddata").is_file():
        return ["--tessdata-dir", str(directory), "-l", "chi_sim+eng"], "简体中文与英文"
    return ["-l", "eng"], "英文（简体中文语言包尚未安装）"


class ExtractInput(StrictInput):
    url: str | None = Field(default=None, max_length=500)
    file_name: str | None = Field(default=None, min_length=1, max_length=200)
    content_base64: str | None = Field(default=None, max_length=7 * 1024 * 1024, repr=False)


def fail(message: str, status: int = 422) -> None:
    raise AppError(ErrorCode.VALIDATION_FAILED, message, status_code=status)


class TextParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.parts: list[str] = []
        self.suppressed = 0

    def handle_starttag(self, tag: str, attrs: list) -> None:
        if tag in {"script", "style", "noscript"}:
            self.suppressed += 1
        if tag in {"p", "div", "br", "li", "h1", "h2", "h3"}:
            self.parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in {"script", "style", "noscript"}:
            self.suppressed = max(0, self.suppressed - 1)

    def handle_data(self, value: str) -> None:
        if not self.suppressed:
            self.parts.append(value)


def url_allowed(url: str, settings: Settings) -> None:
    try:
        ImportExperienceRequest.citation_only(url)
    except ValueError:
        fail("网页地址包含账号、访问令牌或无效格式，请使用公开链接。")
    parsed = urlsplit(url)
    allowed = {
        host.strip().lower() for host in settings.import_allowed_hosts.split(",") if host.strip()
    }
    try:
        port = parsed.port
    except ValueError:
        fail("网页端口格式无效。")
    if parsed.scheme != "https" or not parsed.hostname or port not in {None, 443}:
        fail("仅支持公开的 HTTPS 网页链接（443 端口）；其他内容请粘贴原文或导入文件。")
    if allowed and parsed.hostname.lower() not in allowed:
        fail("当前已配置允许域名列表，该网页不在允许列表中；可在本地设置中留空允许列表或添加该域名。")
    try:
        addresses = socket.getaddrinfo(parsed.hostname, 443, type=socket.SOCK_STREAM)
        if not addresses or any(not ipaddress.ip_address(row[4][0].split("%", 1)[0]).is_global for row in addresses):
            fail("不能提取内网或保留地址。")
    except (socket.gaierror, ValueError):
        fail("网页域名暂时无法解析。", 502)


async def url_text(url: str, settings: Settings, client: httpx.AsyncClient) -> dict:
    from starlette.concurrency import run_in_threadpool

    await run_in_threadpool(url_allowed, url, settings)
    try:
        async with client.stream(
            "GET", url, headers={"Accept": "text/html,text/plain"}
        ) as response:
            response.raise_for_status()
            content_type = response.headers.get("content-type", "").split(";")[0].strip().lower()
            if content_type not in {
                "text/html",
                "text/plain",
            }:
                fail("网页不是HTML或文本，请下载文件后导入。")
            raw = bytearray()
            async for chunk in response.aiter_bytes():
                raw.extend(chunk)
                if len(raw) > 2 * 1024 * 1024:
                    fail("网页超过2 MiB提取上限。")
            content = raw.decode(response.encoding or "utf-8", errors="replace")
            if "html" in content_type:
                parser = TextParser()
                parser.feed(content)
                content = "".join(parser.parts)
    except httpx.HTTPError as exc:
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            "网页无法公开读取；不绕过登录、付费墙或反爬限制。",
            status_code=502,
        ) from exc
    return result(content, "url", source_url=url)


def file_text(payload: ExtractInput) -> dict:
    if not payload.file_name or not payload.content_base64:
        fail("请选择文件。")
    if "/" in payload.file_name or "\\" in payload.file_name or "\x00" in payload.file_name:
        fail("文件名不能含路径。")
    try:
        raw = base64.b64decode(payload.content_base64, validate=True)
    except ValueError:
        fail("文件编码无效。")
    if len(raw) > MAX_FILE:
        fail("文件超过5 MiB上限。", 413)
    suffix = Path(payload.file_name).suffix.lower()
    if suffix in {".txt", ".md", ".markdown"}:
        try:
            return result(raw.decode("utf-8-sig"), "text", file_name=payload.file_name)
        except UnicodeDecodeError:
            fail("文本文件必须使用UTF-8编码。")
    pdf = suffix == ".pdf" and raw.startswith(b"%PDF-")
    image = (suffix == ".png" and raw.startswith(b"\x89PNG\r\n\x1a\n")) or (
        suffix in {".jpg", ".jpeg"} and raw.startswith(b"\xff\xd8\xff")
    )
    if not pdf and not image:
        fail("仅支持文本、PDF、PNG或JPEG；文件内容与扩展名必须一致。")
    if pdf:
        extracted = _extract_pdf_with_pypdf(raw)
        if extracted is not None:
            return result(extracted, "pdf", file_name=payload.file_name)
    binary = shutil.which("pdftotext") if pdf else find_tesseract_binary()
    need_prlimit = os.name != "nt"
    if not binary or (need_prlimit and not shutil.which("prlimit")):
        fail(
            "当前运行环境未安装图片 OCR 工具（tesseract）；文本与 PDF 已原生支持，图片内容请先安装 Tesseract-OCR 或粘贴原文。",
            409,
        )
    with tempfile.TemporaryDirectory(prefix="travel-extract-") as directory:
        source = Path(directory) / ("source" + suffix)
        source.write_bytes(raw)
        output = Path(directory) / "extracted"
        command = (
            [binary, "-f", "1", "-l", "20", "-enc", "UTF-8", str(source), str(output) + ".txt"]
            if pdf
            else [binary, str(source), str(output), *ocr_options()[0]]
        )
        if need_prlimit:
            command = ["prlimit", "--as=536870912", "--cpu=12", "--fsize=2097152", "--", *command]
        run_kwargs: dict = {
            "stdout": subprocess.DEVNULL,
            "stderr": subprocess.DEVNULL,
            "timeout": 15,
            "check": False,
        }
        if os.name == "nt" and hasattr(subprocess, "CREATE_NO_WINDOW"):
            run_kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
        try:
            completed = subprocess.run(command, **run_kwargs)
            if completed.returncode != 0:
                fail("文件提取失败或超出资源限制；扫描PDF可先转为单张图片。")
            content = Path(str(output) + ".txt").read_text(encoding="utf-8", errors="replace")
        except (OSError, subprocess.TimeoutExpired):
            fail("文件提取不可用或超时。")
    return result(content, "pdf" if pdf else "ocr", file_name=payload.file_name)


def _extract_pdf_with_pypdf(raw: bytes) -> str | None:
    """使用纯 Python 的 pypdf 提取前 20 页文字（Windows/macOS/Linux 通用）。"""
    try:
        from io import BytesIO
        from pypdf import PdfReader
    except ImportError:
        return None
    try:
        reader = PdfReader(BytesIO(raw))
        if reader.is_encrypted:
            fail("不支持加密或受密码保护的 PDF；请先解密或粘贴原文。")
        pages_text: list[str] = []
        for page in reader.pages[:20]:
            text = (page.extract_text() or "").strip()
            if text:
                pages_text.append(text)
        return "\n\n".join(pages_text)
    except AppError:
        raise
    except Exception as exc:  # noqa: BLE001
        fail("PDF 文件已损坏或格式不受支持；请确认文件完整或粘贴原文。")
        raise AssertionError from exc


def result(content: str, method: str, **values) -> dict:
    content = content.strip().replace("\x00", "")
    if not content:
        fail("没有提取到文本；扫描PDF请转为图片再OCR，或粘贴原文。")
    return {
        "content": content[:20000],
        "truncated": len(content) > 20000,
        "method": method,
        "notice": f"提取结果未经核实，请检查识别错误和缺失内容，确认后再保存到资料库。PDF最多20页；图片OCR语言：{ocr_options()[1]}。",
        **values,
    }
