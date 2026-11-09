from typing import Literal

from pydantic import Field

from app.schemas.plan import PreferenceOverrides
from app.schemas.workspace import StrictInput


class AgentDecision(StrictInput):
    action: Literal[
        "inspect_request", "inspect_itinerary", "inspect_issues", "inspect_budget", "propose"
    ]
    summary: str = Field(min_length=1, max_length=300)
    overrides: PreferenceOverrides | None = None
