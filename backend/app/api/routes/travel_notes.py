"""游客经验来源状态接口。"""
from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict

from app.api.dependencies import NotesDep

router = APIRouter(prefix='/travel-notes', tags=['travel-notes'])


class NoteSourceStatus(BaseModel):
    model_config = ConfigDict(extra='forbid')
    provider: str
    configured: bool
    connected: bool | None = None
    logged_in: bool | None = None
    is_sample_data: bool = False
    error_code: str | None = None
    message: str


@router.get('/status', response_model=NoteSourceStatus)
async def source_status(provider: NotesDep) -> NoteSourceStatus:
    sample = provider.is_sample_data
    if provider.provider_id == 'deepseek_search':
        message = (
            '已启用 DeepSeek 联网搜索（返回公开网页摘要，仅供参考，非独立核实事实）。'
            if provider.supports_search
            else '已选择 DeepSeek 联网搜索，但尚未配置 DEEPSEEK_API_KEY。'
        )
    elif sample:
        message = '当前为示例数据，非真实游客笔记。'
    else:
        message = '当前已关闭经验来源。'
    return NoteSourceStatus(
        provider=provider.provider_id,
        configured=provider.supports_search,
        is_sample_data=sample,
        message=message,
    )
