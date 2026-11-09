"""在内存中验证完整的新需求；规划成功前不改动数据库。"""
from __future__ import annotations

from pydantic import ValidationError

from app.core.errors import AppError, ErrorCode
from app.schemas.plan import PreferenceOverrides
from app.schemas.travel import TravelRequest


def revised_request(request: TravelRequest, overrides: PreferenceOverrides | None) -> TravelRequest:
    values = request.model_dump(mode='json')
    if overrides is not None:
        changes = overrides.model_dump(mode='json', exclude_none=True)
        if 'total_budget' in changes:
            values.update(budget_scope='total', budget_per_person=None, budget_mode='specified')
        values.update(changes)
    try:
        return TravelRequest.model_validate(values)
    except ValidationError as exc:
        raise AppError(
            ErrorCode.VALIDATION_FAILED, '修改后的旅行需求不符合要求。', status_code=422,
            details={'fields': [{'field': '.'.join(map(str, item['loc'])) or 'request',
                                 'message': item['msg']}
                                for item in exc.errors(include_input=False)]},
        ) from None
