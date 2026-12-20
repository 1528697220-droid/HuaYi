from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.user import User
from app.schemas.usage import (
    EndUsageSessionRequest,
    HeartbeatUsageSessionRequest,
    RedeemDurationCodeRequest,
    RedeemDurationCodeResponse,
    UsageBalanceResponse,
    UsageSessionResponse,
)
from app.services.usage_service import (
    end_usage_session,
    heartbeat_usage_session,
    redeem_duration_code,
    start_usage_session,
)
from app.services.entitlement_service import sync_remaining_seconds


router = APIRouter()


def to_session_response(session, remaining_seconds: int) -> UsageSessionResponse:
    return UsageSessionResponse(
        session_id=session.id,
        remaining_seconds=remaining_seconds,
        charged_seconds=session.charged_seconds,
        status=session.status,
        last_heartbeat_at=session.last_heartbeat_at,
    )


@router.get("/me", response_model=UsageBalanceResponse)
def usage_me(current_user: User = Depends(get_current_user)) -> UsageBalanceResponse:
    sync_remaining_seconds(current_user)
    return UsageBalanceResponse(remaining_seconds=current_user.remaining_seconds)


@router.post("/code/redeem", response_model=RedeemDurationCodeResponse)
async def redeem_code(
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> RedeemDurationCodeResponse:
    payload = await _read_redeem_payload_async(request)
    added_seconds, remaining_seconds = redeem_duration_code(db, current_user, payload.code)
    return RedeemDurationCodeResponse(
        added_seconds=added_seconds,
        remaining_seconds=remaining_seconds,
    )


async def _read_redeem_payload_async(request: Request) -> RedeemDurationCodeRequest:
    raw = await request.body()
    if not raw:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="卡密不能为空")
    content_type = request.headers.get("content-type", "")
    if "application/json" in content_type:
        try:
            data = await request.json()
        except Exception as error:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="兑换请求格式错误") from error
        if isinstance(data, dict):
            code = data.get("code") or data.get("card_key") or data.get("cardKey") or data.get("kami")
        else:
            code = data
    else:
        code = raw.decode("utf-8", errors="replace")
    if not isinstance(code, str) or not code.strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="卡密不能为空")
    return RedeemDurationCodeRequest(code=code.strip())


@router.post("/session/start", response_model=UsageSessionResponse)
def start_session(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> UsageSessionResponse:
    session = start_usage_session(db, current_user)
    return to_session_response(session, current_user.remaining_seconds)


@router.post("/session/heartbeat", response_model=UsageSessionResponse)
def heartbeat_session(
    payload: HeartbeatUsageSessionRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> UsageSessionResponse:
    session = heartbeat_usage_session(db, current_user, payload.session_id)
    return to_session_response(session, current_user.remaining_seconds)


@router.post("/session/end", response_model=UsageSessionResponse)
def end_session(
    payload: EndUsageSessionRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> UsageSessionResponse:
    session = end_usage_session(db, current_user, payload.session_id)
    return to_session_response(session, current_user.remaining_seconds)
