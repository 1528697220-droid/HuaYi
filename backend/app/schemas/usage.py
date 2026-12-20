from datetime import datetime

from pydantic import BaseModel, Field


class RedeemDurationCodeRequest(BaseModel):
    code: str = Field(min_length=3, max_length=4096)


class UsageBalanceResponse(BaseModel):
    remaining_seconds: int


class RedeemDurationCodeResponse(BaseModel):
    added_seconds: int
    remaining_seconds: int


class UsageSessionResponse(BaseModel):
    session_id: int
    remaining_seconds: int
    charged_seconds: int
    status: str
    last_heartbeat_at: datetime


class EndUsageSessionRequest(BaseModel):
    session_id: int


class HeartbeatUsageSessionRequest(BaseModel):
    session_id: int
