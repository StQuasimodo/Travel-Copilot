"""固定或运营方配置的外部源；不接受用户任意代理地址或核验标记。"""

import json
from datetime import date, datetime, timedelta, timezone
from typing import Annotated, Literal
from urllib.parse import urlsplit

import httpx
from pydantic import Field, ValidationError, model_validator

from app.core.config import Settings
from app.core.errors import AppError, ErrorCode
from app.schemas.workspace import QuoteInput, RateInput, StrictInput, VenueFactInput


class WeatherInput(StrictInput):
    latitude: float = Field(ge=-90, le=90, strict=True)
    longitude: float = Field(ge=-180, le=180, strict=True)
    location_label: str = Field(min_length=1, max_length=120)
    timezone: str = Field(min_length=1, max_length=80)


class WeatherDaily(StrictInput):
    time: list[date] = Field(max_length=16)
    weather_code: list[Annotated[int, Field(ge=0, le=999, strict=True)] | None] = Field(
        max_length=16
    )
    temperature_2m_max: list[Annotated[float, Field(ge=-100, le=80)] | None] = Field(max_length=16)
    temperature_2m_min: list[Annotated[float, Field(ge=-100, le=80)] | None] = Field(max_length=16)
    precipitation_probability_max: list[Annotated[float, Field(ge=0, le=100)] | None] = Field(
        max_length=16
    )


class Observation(StrictInput):
    kind: Literal["fact", "rate", "quote", "crowd", "delay"]
    observed_at: datetime
    expires_at: datetime
    source_label: str = Field(min_length=1, max_length=120)
    value: dict

    @model_validator(mode="after")
    def freshness(self):
        now = datetime.now(timezone.utc)
        if not self.observed_at.tzinfo or not self.expires_at.tzinfo:
            raise ValueError("数据时间必须包含时区")
        if (
            self.observed_at > now + timedelta(minutes=5)
            or self.expires_at <= now
            or self.expires_at <= self.observed_at
        ):
            raise ValueError("数据过期或时间无效")
        if self.expires_at - self.observed_at > timedelta(days=31):
            raise ValueError("数据有效期过长")
        if self.kind in {"fact", "rate", "quote"}:
            schema = {"fact": VenueFactInput, "rate": RateInput, "quote": QuoteInput}[self.kind]
            self.value = schema.model_validate(self.value).model_dump(mode="json")
        else:
            self.value = Disruption.model_validate(self.value).model_dump(mode="json")
        return self


class Disruption(StrictInput):
    provider: Literal["amap", "baidu", "huawei"]
    provider_place_id: str = Field(min_length=1, max_length=128)
    valid_on: date
    level: Literal["low", "moderate", "high", "unknown"] = "unknown"
    delay_minutes: int | None = Field(default=None, ge=0, le=1440, strict=True)
    description: str = Field(min_length=1, max_length=500)


async def bounded_json(
    client: httpx.AsyncClient, url: str, *, params: dict | None = None, headers: dict | None = None
) -> dict:
    try:
        async with client.stream("GET", url, params=params, headers=headers) as response:
            response.raise_for_status()
            content = bytearray()
            async for chunk in response.aiter_bytes():
                content.extend(chunk)
                if len(content) > 1024 * 1024:
                    raise ValueError("response too large")
        return json.loads(content)
    except (httpx.HTTPError, ValueError, TypeError) as exc:
        raise AppError(
            ErrorCode.VALIDATION_FAILED,
            "外部资料暂不可用，请稍后重试；未替换已有记录。",
            status_code=502,
        ) from exc


async def weather(payload: WeatherInput, client: httpx.AsyncClient) -> dict:
    from app.schemas.reservations import valid_zone

    valid_zone(payload.timezone)
    result = await bounded_json(
        client,
        "https://api.open-meteo.com/v1/forecast",
        params={
            "latitude": payload.latitude,
            "longitude": payload.longitude,
            "timezone": payload.timezone,
            "forecast_days": 16,
            "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
        },
    )
    daily = result.get("daily", {})
    keys = [
        "time",
        "weather_code",
        "temperature_2m_max",
        "temperature_2m_min",
        "precipitation_probability_max",
    ]
    if any(not isinstance(daily.get(key), list) or len(daily[key]) > 16 for key in keys):
        raise AppError(ErrorCode.VALIDATION_FAILED, "天气响应格式不正确。", status_code=502)
    if len({len(daily[key]) for key in keys}) != 1:
        raise AppError(ErrorCode.VALIDATION_FAILED, "天气响应日期与数据不一致。", status_code=502)
    try:
        daily = WeatherDaily.model_validate({key: daily[key] for key in keys}).model_dump(
            mode="json"
        )
    except ValidationError as exc:
        raise AppError(
            ErrorCode.VALIDATION_FAILED, "天气响应数值或日期无效。", status_code=502
        ) from exc
    return {
        "location_label": payload.location_label,
        "timezone": payload.timezone,
        "daily": daily,
        "source_label": "Open-Meteo 天气预报",
        "source_url": "https://open-meteo.com/",
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "confidence": "forecast",
        "notice": "用户指定WGS84坐标；预报可能变化，不能认定场馆关闭、室内属性或路线可行。",
    }


async def observations(
    settings: Settings, destination: str, client: httpx.AsyncClient
) -> list[dict]:
    parsed = urlsplit(settings.travel_data_base_url)
    if (
        parsed.scheme != "https"
        or not parsed.hostname
        or parsed.username
        or parsed.password
        or parsed.query
        or parsed.fragment
    ):
        raise AppError(
            ErrorCode.VALIDATION_FAILED, "运营方尚未配置授权旅行资料源（HTTPS）。", status_code=409
        )
    headers = (
        {"Authorization": "Bearer " + settings.travel_data_api_key}
        if settings.travel_data_api_key
        else {}
    )
    result = await bounded_json(
        client,
        settings.travel_data_base_url.rstrip("/") + "/observations",
        params={"destination": destination},
        headers=headers,
    )
    entries = result.get("observations")
    if not isinstance(entries, list) or len(entries) > 200:
        raise AppError(ErrorCode.VALIDATION_FAILED, "资料源响应超出约定。", status_code=502)
    try:
        return [
            {
                **Observation.model_validate(entry).model_dump(mode="json"),
                "source": "authorized_provider",
            }
            for entry in entries
        ]
    except ValidationError as exc:
        raise AppError(
            ErrorCode.VALIDATION_FAILED, "资料源包含过期或不合约定的数据，未采纳。", status_code=502
        ) from exc


def fresh_fact(sections: dict, provider: str, identity: str, day: str | None) -> dict | None:
    if day is None:
        return None
    now = datetime.now(timezone.utc)
    for entry in sections.get("observations", []):
        value = entry["value"]
        if entry["kind"] != "fact" or entry["source"] != "authorized_provider":
            continue
        if datetime.fromisoformat(entry["expires_at"]) <= now:
            continue
        if (
            value["provider"] == provider
            and value["provider_place_id"] == identity
            and value["valid_on"] == day
        ):
            return value
    return None


def alternatives(sections: dict, currency: str, dates: list[str]) -> dict:
    from decimal import ROUND_HALF_UP, Decimal

    entries = [{"value": value, "source": value["source"]} for value in sections.get("quotes", [])]
    entries += [
        {"value": value["value"], "source": value["source"]}
        for value in sections.get("observations", [])
        if value["kind"] == "quote"
        and datetime.fromisoformat(value["expires_at"]) > datetime.now(timezone.utc)
    ]
    grouped = {}
    partial = []
    for entry in entries:
        value = entry["value"]
        if value["currency"] != currency:
            continue
        if not dates or any(
            day < value["valid_from"] or day > value["valid_until"] for day in dates
        ):
            continue
        if value.get("coverage") != "whole_category":
            partial.append(value)
            continue
        grouped.setdefault(value["category"], []).append(
            {
                **value,
                "source": entry["source"],
                "total": float(
                    (Decimal(str(value["amount"])) * Decimal(str(value["quantity"]))).quantize(
                        Decimal(".01"), rounding=ROUND_HALF_UP
                    )
                ),
            }
        )
    plans = []
    for label, selector in [("较低报价", 0), ("中位报价", 1), ("较高报价", 2)]:
        selected = []
        for category, values in grouped.items():
            ordered = sorted(values, key=lambda value: value["total"])
            selected.append(ordered[(0, len(ordered) // 2, len(ordered) - 1)[selector]])
        plans.append(
            {
                "label": label,
                "items": selected,
                "known_subtotal": float(
                    sum((Decimal(str(value["total"])) for value in selected), Decimal(0))
                ),
            }
        )
    return {
        "currency": currency,
        "plans": plans,
        "partial_quotes": partial,
        "missing_categories": [
            key
            for key in ["activities", "meals", "transport", "lodging", "other"]
            if key not in grouped
        ],
        "notice": "仅把明确标为覆盖整类、整段日期适用的数量报价用于方案小计；单项报价另列、未知类别不按零。写入预算需主动确认，仍是费用参考，不是可预订价格或实付。",
    }


def closed_ids(sections: dict, provider: str, request) -> set[str]:
    if request.start_date is None:
        return set()
    days = {
        (request.start_date + timedelta(days=index)).isoformat()
        for index in range(request.resolved_days)
    }
    identities = set()
    for entry in sections.get("observations", []):
        if entry["kind"] != "fact" or entry["source"] != "authorized_provider":
            continue
        if datetime.fromisoformat(entry["expires_at"]) <= datetime.now(timezone.utc):
            continue
        value = entry["value"]
        if value["provider"] == provider and value["valid_on"] in days and value["closed"] is True:
            identities.add(value["provider_place_id"])
    return identities


def itinerary_impacts(sections: dict, detail) -> list[dict]:
    now = datetime.now(timezone.utc)
    impacts = []
    for entry in sections.get("observations", []):
        if entry["source"] != "authorized_provider" or entry["kind"] not in {
            "fact",
            "crowd",
            "delay",
        }:
            continue
        if datetime.fromisoformat(entry["expires_at"]) <= now:
            continue
        value = entry["value"]
        if entry["kind"] == "fact" and value["closed"] is not True:
            continue
        if entry["kind"] == "crowd" and value["level"] not in {"moderate", "high"}:
            continue
        if entry["kind"] == "delay" and not value.get("delay_minutes"):
            continue
        for day in detail.itinerary.days:
            if day.date is None or day.date != value["valid_on"]:
                continue
            for activity in day.activities:
                place = activity.place
                if (
                    place is None
                    or place.provider.value != value["provider"]
                    or place.provider_place_id != value["provider_place_id"]
                ):
                    continue
                impacts.append(
                    {
                        "day_index": day.day_index,
                        "activity_key": activity.key,
                        "title": activity.title,
                        "kind": entry["kind"],
                        "message": "授权资料提示关闭，建议核对并更换日期或地点。"
                        if entry["kind"] == "fact"
                        else value["description"],
                        "delay_minutes": value.get("delay_minutes"),
                        "source_label": entry["source_label"],
                        "expires_at": entry["expires_at"],
                        "notice": "这是资料影响提示，未自动改变原路线耗时、预约、活动时间或完成状态。",
                    }
                )
    return impacts
