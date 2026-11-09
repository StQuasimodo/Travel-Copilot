"""仅下发来源状态与登录二维码，不下发 Cookie、服务地址或 Bearer token。"""
from fastapi import APIRouter

from app.api.dependencies import NotesDep
from app.core.errors import AppError, ErrorCode
from app.services.travel_notes.xiaohongshu import NoteLoginQr, NoteSourceStatus, XiaohongshuMcpProvider

router = APIRouter(prefix='/travel-notes', tags=['travel-notes'])


@router.get('/status', response_model=NoteSourceStatus)
async def source_status(provider: NotesDep) -> NoteSourceStatus:
    if isinstance(provider, XiaohongshuMcpProvider):
        return await provider.status()
    sample = provider.is_sample_data
    return NoteSourceStatus(provider=provider.provider_id, configured=provider.supports_search,
        is_sample_data=sample, message='当前为示例数据，非真实小红书数据。' if sample else '当前已关闭经验来源。')


@router.post('/login/qrcode', response_model=NoteLoginQr)
async def login_qrcode(provider: NotesDep) -> NoteLoginQr:
    if not isinstance(provider, XiaohongshuMcpProvider):
        raise AppError(ErrorCode.TRAVEL_NOTES_NOT_CONFIGURED, '请先启用小红书经验来源。', status_code=409)
    return await provider.login_qrcode()
