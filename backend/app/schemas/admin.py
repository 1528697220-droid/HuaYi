from datetime import datetime

from pydantic import BaseModel, Field


class CreateDurationCodeRequest(BaseModel):
    code: str | None = Field(default=None, max_length=64)
    minutes: int = Field(gt=0, le=525600)


class DurationCodeResponse(BaseModel):
    id: int
    code: str
    seconds: int
    is_used: bool
    used_by_user_id: int | None
    used_at: datetime | None
    expires_at: datetime | None
    disabled: bool
    created_at: datetime

