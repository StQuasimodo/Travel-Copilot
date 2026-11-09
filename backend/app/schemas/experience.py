"""导入只接收原文与出处，不接受用户自报为 verified 的字段。"""
from datetime import datetime
from typing import Literal
from urllib.parse import parse_qsl, urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class ImportExperienceRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    city: str = Field(min_length=1, max_length=40)
    place_name: str = Field(min_length=1, max_length=120)
    title: str = Field(min_length=1, max_length=200)
    content: str = Field(min_length=1, max_length=20000)
    import_method: Literal['text', 'file'] = 'text'
    file_name: str | None = Field(default=None, max_length=200)
    source_url: str | None = Field(default=None, max_length=500)
    published_at: datetime | None = None

    @field_validator('city', 'place_name', 'title', 'content')
    @classmethod
    def nonblank(cls, value: str) -> str:
        value = value.strip()
        if not value or '\x00' in value:
            raise ValueError('字段不能为空或包含空字符')
        return value

    @field_validator('source_url')
    @classmethod
    def citation_only(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        value = value.strip()
        try:
            parsed = urlsplit(value)
            sensitive = {'xsec_token', 'access_token', 'token', 'api_key', 'key', 'password', 'authorization'}
            if (parsed.scheme in {'https','http'} and parsed.hostname and not parsed.username and not parsed.password
                    and not sensitive.intersection(key.lower() for key, _ in parse_qsl(parsed.query) + parse_qsl(parsed.fragment))):
                return value
        except ValueError:
            pass
        raise ValueError('来源链接仅支持无账号密码或访问令牌的 http/https 地址；链接只存为出处，不自动抓取')

    @field_validator('published_at')
    @classmethod
    def dated_source(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.tzinfo is None:
            raise ValueError('发布日期需包含时区；不清楚可留空')
        return value

    @model_validator(mode='after')
    def file_provenance(self) -> 'ImportExperienceRequest':
        if self.import_method == 'file' and (not self.file_name or not self.file_name.strip()):
            raise ValueError('文件导入必须提供原始文件名')
        if self.file_name is not None and ('\x00' in self.file_name or '/' in self.file_name or '\\' in self.file_name):
            raise ValueError('文件名不得包含路径或空字符')
        return self


class ImportedExperienceRecord(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: str
    city: str
    place_name: str
    title: str
    excerpt: str
    import_method: Literal['text', 'file']
    file_name: str | None
    source_url: str | None
    published_at: datetime | None
    imported_at: datetime
    source_label: str = '用户导入（未经独立核实）'


class ImportedExperienceDetail(ImportedExperienceRecord):
    content: str


class ImportExperienceResponse(BaseModel):
    record: ImportedExperienceDetail
    created: bool


class ExperienceListResponse(BaseModel):
    records: list[ImportedExperienceRecord]
    total: int
