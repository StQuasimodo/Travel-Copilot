"""导入、查看与移除自有资料，不抓取 URL，不调用模型。"""
from typing import Annotated
from fastapi import APIRouter, Query
from sqlalchemy.exc import IntegrityError
from app.api.dependencies import SessionDep
from app.core.errors import NotFoundError
from app.repositories import experiences as repository
from app.schemas.experience import (
    ExperienceListResponse, ImportExperienceRequest, ImportExperienceResponse, ImportedExperienceDetail,
)

router=APIRouter(prefix='/experiences',tags=['experiences'])


@router.get('',response_model=ExperienceListResponse)
def list_experiences(session: SessionDep, city: Annotated[str | None,Query(max_length=40)]=None,
    place: Annotated[str | None,Query(max_length=120)]=None,
    limit: Annotated[int,Query(ge=1,le=100)]=20,offset: Annotated[int,Query(ge=0)]=0) -> ExperienceListResponse:
    rows,total=repository.listing(session,city,place,limit,offset)
    return ExperienceListResponse(records=rows,total=total)


@router.post('',response_model=ImportExperienceResponse)
def import_experience(payload: ImportExperienceRequest,session: SessionDep) -> ImportExperienceResponse:
    identity=repository.fingerprint(payload)
    row=repository.find(session,identity)
    created=row is None
    if row is None:
        try:
            row=repository.insert(session,payload);session.commit()
        except IntegrityError:
            session.rollback()
            row=repository.find(session,identity)
            if row is None: raise
            created=False
    return ImportExperienceResponse(record=repository.detail(row),created=created)


@router.get('/{identity}',response_model=ImportedExperienceDetail)
def get_experience(identity: str,session: SessionDep) -> ImportedExperienceDetail:
    row=repository.find(session,identity)
    if row is None: raise NotFoundError('找不到这条导入资料',resource='experience',resource_id=identity)
    return repository.detail(row)


@router.delete('/{identity}',status_code=204)
def delete_experience(identity: str,session: SessionDep) -> None:
    row=repository.find(session,identity)
    if row is None: raise NotFoundError('找不到这条导入资料',resource='experience',resource_id=identity)
    repository.remove(session,row);session.commit()
