"""xiaohongshu-mcp 的只读 REST 适配器。登录 Cookie 始终留在上游浏览器。"""
from __future__ import annotations

import base64
import binascii
import hashlib
import re
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlsplit

import httpx
from pydantic import BaseModel, ConfigDict, Field

from app.core.cache import TtlCache
from app.core.config import Settings
from app.core.errors import AppError, ErrorCode, UpstreamError
from app.services.planner.policies import normalized_name
from app.services.travel_notes.base import ExperienceNote, NoteSearchFilters

_REFERENCES = TtlCache[str, str](maxsize=512, ttl_seconds=300, name='xhs_references')
_DETAILS = TtlCache[str, dict[str, Any]](maxsize=256, ttl_seconds=300, name='xhs_details')
_SEARCHES = TtlCache[str, list[dict[str, Any]]](maxsize=128, ttl_seconds=300, name='xhs_searches')
_NOTE_ID = re.compile(r'^[A-Za-z0-9_-]{1,128}$')


class NoteSourceStatus(BaseModel):
    model_config = ConfigDict(extra='forbid')
    provider: str
    configured: bool
    connected: bool | None = None
    logged_in: bool | None = None
    is_sample_data: bool = False
    error_code: str | None = None
    message: str


class NoteLoginQr(BaseModel):
    model_config = ConfigDict(extra='forbid')
    image: str | None = None
    expires_in_seconds: int = Field(default=240, ge=1, le=600)
    logged_in: bool = False


def _published_at(value: object) -> datetime | None:
    if isinstance(value, bool) or not isinstance(value, (float, int)) or value <= 0:
        return None
    try:
        return datetime.fromtimestamp(value / 1000 if value > 10_000_000_000 else value, timezone.utc)
    except (ValueError, OverflowError, OSError):
        return None


def _parse_note(raw: dict[str, Any], note_id: str, keyword: str | None = None) -> ExperienceNote:
    if raw.get('noteId') != note_id or not isinstance(raw.get('desc'), str):
        raise UpstreamError(ErrorCode.UPSTREAM_INVALID_RESPONSE, '小红书详情缺少正文或笔记标识不一致。', provider='xiaohongshu_mcp')
    title = raw.get('title') if isinstance(raw.get('title'), str) else ''
    content = raw['desc'].strip()
    if not content:
        raise UpstreamError(ErrorCode.UPSTREAM_INVALID_RESPONSE, '小红书未返回可用正文。', provider='xiaohongshu_mcp')
    # 这是文本关联，不是地理位置核实；不把查询词自动填成匹配地点。
    matched = keyword if keyword and normalized_name(keyword) in normalized_name(title + content) else None
    return ExperienceNote(note_id=note_id, title=title[:200], summary=content[:600],
        source_label='小红书原文（非官方服务；地点关联待核实）',
        url=f'https://www.xiaohongshu.com/explore/{note_id}',
        published_at=_published_at(raw.get('time')), fetched_at=raw.get('_fetched_at') or datetime.now(timezone.utc),
        place_name=matched, evidence_count=1, is_sample_data=False)


class XiaohongshuMcpProvider:
    provider_id = 'xiaohongshu_mcp'
    display_name = '小红书（非官方浏览器服务）'
    is_sample_data = False
    supports_search = True
    supports_detail = True
    supports_comments = False  # 第一版不额外采集评论，不将计数冒充评论内容。

    def __init__(self, settings: Settings, *, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self._base = settings.travel_notes_api_base_url.strip().rstrip('/')
        self._key = settings.travel_notes_api_key.strip()
        self._ttl = settings.travel_notes_cache_ttl_seconds
        self._namespace = hashlib.sha256(f'{self._base}\0{self._key}'.encode()).hexdigest()
        self._checked_login = False
        headers = {'Authorization': f'Bearer {self._key}'} if self._key else {}
        self._client = httpx.AsyncClient(timeout=settings.travel_notes_timeout_seconds,
            headers=headers, transport=transport, trust_env=False, follow_redirects=False)

    @property
    def configured(self) -> bool:
        try:
            parsed = urlsplit(self._base)
            return parsed.scheme in {'http', 'https'} and bool(parsed.hostname) and not (
                parsed.username or parsed.password or parsed.query or parsed.fragment)
        except ValueError:
            return False

    async def aclose(self) -> None:
        await self._client.aclose()

    def _cache_key(self, suffix: str) -> str:
        return f'{self._namespace}:{suffix}'

    async def _request(self, method: str, path: str, **kwargs: Any) -> dict[str, Any]:
        if not self.configured:
            raise AppError(ErrorCode.TRAVEL_NOTES_NOT_CONFIGURED, '请配置小红书服务地址。', status_code=409)
        try:
            response = await self._client.request(method, self._base + path, **kwargs)
        except httpx.TimeoutException:
            raise UpstreamError(ErrorCode.UPSTREAM_TIMEOUT, '小红书服务请求超时。', provider=self.provider_id) from None
        except httpx.HTTPError:
            raise UpstreamError(ErrorCode.UPSTREAM_UNAVAILABLE, '无法连接小红书服务。', provider=self.provider_id) from None
        codes = {401: ErrorCode.UPSTREAM_AUTH_FAILED, 403: ErrorCode.UPSTREAM_AUTH_FAILED,
                 429: ErrorCode.UPSTREAM_RATE_LIMITED}
        if response.status_code in codes:
            raise UpstreamError(codes[response.status_code], '小红书服务鉴权失败或请求受限，请检查服务配置。', provider=self.provider_id)
        if response.status_code >= 400:
            raise UpstreamError(ErrorCode.UPSTREAM_UNAVAILABLE, '小红书服务暂时不可用，请检查登录状态。', provider=self.provider_id)
        try:
            body = response.json()
        except ValueError:
            body = None
        # 不记录或透传上游错误正文，里面可能有访问令牌和浏览器状态。
        if not isinstance(body, dict) or body.get('success') is not True or not isinstance(body.get('data'), dict):
            raise UpstreamError(ErrorCode.UPSTREAM_INVALID_RESPONSE, '小红书服务返回了无法识别的响应。', provider=self.provider_id)
        return body['data']

    async def status(self) -> NoteSourceStatus:
        if not self.configured:
            return NoteSourceStatus(provider=self.provider_id, configured=False, message='小红书服务地址未配置。',
                                    error_code=ErrorCode.TRAVEL_NOTES_NOT_CONFIGURED)
        try:
            data = await self._request('GET', '/api/v1/login/status')
            logged_in = data.get('is_logged_in')
            if type(logged_in) is not bool:
                raise UpstreamError(ErrorCode.UPSTREAM_INVALID_RESPONSE, '登录状态响应缺少有效标记。', provider=self.provider_id)
            return NoteSourceStatus(provider=self.provider_id, configured=True, connected=True, logged_in=logged_in,
                error_code=None if logged_in else ErrorCode.TRAVEL_NOTES_LOGIN_REQUIRED,
                message='服务已连接，账号已登录；笔记内容仍需核实。' if logged_in else '服务已连接，请扫码登录小红书。')
        except AppError as exc:
            return NoteSourceStatus(provider=self.provider_id, configured=True, connected=False,
                                    error_code=exc.code.value, message=exc.message)

    async def login_qrcode(self) -> NoteLoginQr:
        # 交互式登录不占规划预算，允许浏览器完成首次页面加载。
        data = await self._request('GET', '/api/v1/login/qrcode', timeout=60)
        if data.get('is_logged_in') is True:
            return NoteLoginQr(logged_in=True)
        image = data.get('img')
        if not isinstance(image, str) or len(image) > 2_000_000 or not re.fullmatch(r'data:image/png;base64,[A-Za-z0-9+/=\r\n]+', image):
            raise UpstreamError(ErrorCode.UPSTREAM_INVALID_RESPONSE, '小红书服务未返回有效登录二维码。', provider=self.provider_id)
        try:
            payload = image.split(',', 1)[1].replace('\r', '').replace('\n', '')
            if not base64.b64decode(payload, validate=True).startswith(b'\x89PNG\r\n\x1a\n'):
                raise ValueError
        except (ValueError, binascii.Error):
            raise UpstreamError(ErrorCode.UPSTREAM_INVALID_RESPONSE, '登录二维码内容无效。', provider=self.provider_id) from None
        _REFERENCES.clear()
        _DETAILS.clear()
        _SEARCHES.clear()
        return NoteLoginQr(image=image)

    async def _ensure_login(self) -> None:
        if not self._checked_login:
            status = await self.status()
            if not status.logged_in:
                code = ErrorCode(status.error_code) if status.error_code else ErrorCode.TRAVEL_NOTES_LOGIN_REQUIRED
                raise AppError(code, status.message, status_code=409)
            self._checked_login = True

    async def _detail(self, note_id: str, token: str) -> dict[str, Any]:
        key = self._cache_key(note_id)
        cached = _DETAILS.get(key)
        if cached is not None:
            return cached
        data = await self._request('POST', '/api/v1/feeds/detail', json={
            'feed_id': note_id, 'xsec_token': token, 'load_all_comments': False})
        content = data.get('data')
        raw = content.get('note') if isinstance(content, dict) else None
        if not isinstance(raw, dict):
            raise UpstreamError(ErrorCode.UPSTREAM_INVALID_RESPONSE, '小红书详情响应缺少笔记正文。', provider=self.provider_id)
        _parse_note(raw, note_id)  # 写缓存之前校验，防止坏数据在请求间传播。
        # 不缓存浏览器 token、作者或互动数据；只保留当前功能需要的字段。
        safe = {field: raw.get(field) for field in ['noteId', 'title', 'desc', 'time']}
        safe['_fetched_at'] = datetime.now(timezone.utc)
        _DETAILS.set(key, safe, ttl_seconds=self._ttl)
        return safe

    async def search_notes(self, keyword: str, filters: NoteSearchFilters | None = None) -> list[ExperienceNote]:
        await self._ensure_login()
        filters = filters or NoteSearchFilters()
        query = ' '.join(part for part in [filters.city, keyword, '旅行攻略'] if part)
        key = self._cache_key(query)
        feeds = _SEARCHES.get(key)
        if feeds is None:
            data = await self._request('POST', '/api/v1/feeds/search', json={'keyword': query})
            feeds = data.get('feeds')
            if not isinstance(feeds, list):
                raise UpstreamError(ErrorCode.UPSTREAM_INVALID_RESPONSE, '小红书搜索响应缺少结果列表。', provider=self.provider_id)
            feeds = [
                {'id': item.get('id'), 'xsecToken': item.get('xsecToken')}
                for item in feeds[:20] if isinstance(item, dict) and item.get('modelType', 'note') == 'note'
            ]
            _SEARCHES.set(key, feeds, ttl_seconds=self._ttl)
        notes = []
        for feed in feeds[:min(filters.limit, 3)]:
            note_id, token = feed.get('id'), feed.get('xsecToken')
            if not isinstance(note_id, str) or not _NOTE_ID.fullmatch(note_id) or not isinstance(token, str) or not token:
                continue
            _REFERENCES.set(self._cache_key(note_id), token, ttl_seconds=self._ttl)
            raw = await self._detail(note_id, token)
            note = _parse_note(raw, note_id, keyword)
            if note.place_name is not None:
                notes.append(note)
        return notes

    async def get_note_detail(self, note_id: str) -> ExperienceNote | None:
        await self._ensure_login()
        if not _NOTE_ID.fullmatch(note_id):
            return None
        token = _REFERENCES.get(self._cache_key(note_id))
        if token is None:
            raise AppError(ErrorCode.TRAVEL_NOTES_REFERENCE_EXPIRED, '笔记访问引用已过期，请重新搜索。', status_code=409)
        return _parse_note(await self._detail(note_id, token), note_id)

    async def get_note_comments(self, note_id: str) -> list[str]:
        return []
