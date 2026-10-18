"""图片检索路由。

只暴露一个只读端点：按关键词取一张图片。
没有"上传""下载""代理"接口 —— 图片走图源自己的 CDN（热链），
我们不做二次分发，这既是条款要求，也避免了带宽与版权风险。
"""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.schemas.image import ImageAssetOut, ImageSearchResponse
from app.services.images import ImageOrientation, ImagePurpose, get_image_service
from app.services.images.aliases import resolve_query

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/images", tags=["images"])


@router.get("/search", response_model=ImageSearchResponse)
def search_image(
    query: str = Query(min_length=1, max_length=120, description="检索关键词，通常是地点名 + 城市"),
    orientation: ImageOrientation = Query(default=ImageOrientation.LANDSCAPE),
    purpose: ImagePurpose = Query(default=ImagePurpose.COVER),
    db: Session = Depends(get_db),
) -> ImageSearchResponse:
    service = get_image_service()
    # 把中文地名解析成图库更容易命中的检索词（实测英文查询准确率显著更高）。
    # 解析结果会记进 place_images.query，便于人工复核到底搜了什么。
    resolved = resolve_query(query)
    result = service.lookup(
        resolved or query,
        db=db,
        orientation=orientation,
        purpose=purpose,
    )

    image = (
        ImageAssetOut(
            provider=result.asset.provider,
            image_id=result.asset.image_id,
            url=result.asset.url,
            thumb_url=result.asset.thumb_url,
            width=result.asset.width,
            height=result.asset.height,
            author_name=result.asset.author_name,
            author_url=result.asset.author_url,
            source_page_url=result.asset.source_page_url,
            attribution=result.asset.attribution,
            query=result.asset.query,
            resolved_query=resolved or query,
        )
        if result.asset
        else None
    )

    return ImageSearchResponse(
        status=result.status,  # type: ignore[arg-type]
        image=image,
        provider=service.provider_name,
        from_cache=result.from_cache,
        error_code=result.error_code,
        error_message=result.error_message,
    )
