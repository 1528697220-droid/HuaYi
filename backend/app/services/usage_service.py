from datetime import datetime
import json
import urllib.error
import urllib.request
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.duration_code import DurationCode
from app.models.usage_record import UsageRecord
from app.models.usage_session import UsageSession
from app.models.user import User
from app.services.entitlement_service import (
    UNLIMITED_USAGE_SECONDS,
    add_entitlement_seconds,
    sync_remaining_seconds,
)


def redeem_duration_code(db: Session, user: User, code: str) -> tuple[int, int]:
    if not settings.usage_time_limit_enabled:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="软件时长激活功能暂未开放",
        )
    normalized_code = code.strip()
    duration_code = db.scalar(select(DurationCode).where(DurationCode.code == normalized_code))
    now = datetime.utcnow()
    if not duration_code:
        return redeem_xxgkami_card(db, user, normalized_code)
    if duration_code.disabled:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="时长码已禁用")
    if duration_code.is_used:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="时长码已被使用")
    if duration_code.expires_at and duration_code.expires_at < now:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="时长码已过期")

    add_entitlement_seconds(user, duration_code.seconds, now)
    duration_code.is_used = True
    duration_code.used_by_user_id = user.id
    duration_code.used_at = now
    db.add(
        UsageRecord(
            user_id=user.id,
            session_id=None,
            seconds_delta=duration_code.seconds,
            reason="redeem_code",
        )
    )
    db.commit()
    db.refresh(user)
    return duration_code.seconds, user.remaining_seconds


def redeem_xxgkami_card(db: Session, user: User, card_key: str) -> tuple[int, int]:
    if not settings.xxgkami_api_key:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="时长码不存在，且未配置小小怪卡密接口")
    if not card_key:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="卡密不能为空")

    payload = {
        "api_key": settings.xxgkami_api_key,
        "card_key": card_key,
        "device_id": f"huayi-canvas-user-{user.id}",
        "ip_address": "",
        "machine_code": f"huayi-canvas-user-{user.id}",
    }
    result = _post_xxgkami_use_card(payload)
    if not _is_xxgkami_success(result):
        message = str(result.get("message") or result.get("msg") or "卡密兑换失败")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=message)

    added_seconds = _extract_xxgkami_seconds(result) or settings.xxgkami_redeem_seconds
    if added_seconds <= 0:
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="小小怪卡密兑换时长未配置")

    add_entitlement_seconds(user, added_seconds)
    db.add(
        UsageRecord(
            user_id=user.id,
            session_id=None,
            seconds_delta=added_seconds,
            reason="xxgkami_redeem",
        )
    )
    db.commit()
    db.refresh(user)
    return added_seconds, user.remaining_seconds


def _post_xxgkami_use_card(payload: dict[str, str]) -> dict[str, Any]:
    url = _xxgkami_use_card_url()
    body = json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=settings.xxgkami_timeout_seconds) as response:
            raw = response.read().decode("utf-8", errors="replace")
    except urllib.error.HTTPError as error:
        raw = error.read().decode("utf-8", errors="replace")
        parsed = _parse_json_object(raw)
        if parsed:
            return parsed
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"小小怪卡密接口请求失败：HTTP {error.code}")
    except Exception as error:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=f"小小怪卡密接口连接失败：{error}") from error

    parsed = _parse_json_object(raw)
    if not parsed:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="小小怪卡密接口返回格式错误")
    return parsed


def _xxgkami_use_card_url() -> str:
    base_url = settings.xxgkami_base_url.rstrip("/")
    if base_url.endswith("/v1"):
        return f"{base_url}/use_card"
    return f"{base_url}/v1/use_card"


def _parse_json_object(raw: str) -> dict[str, Any] | None:
    try:
        value = json.loads(raw)
    except json.JSONDecodeError:
        return None
    return value if isinstance(value, dict) else None


def _is_xxgkami_success(result: dict[str, Any]) -> bool:
    success = result.get("success")
    code = result.get("code")
    return success is True or code == 200 or code == "200"


def _extract_xxgkami_seconds(result: dict[str, Any]) -> int | None:
    candidates: list[Any] = [
        result.get("seconds"),
        result.get("duration_seconds"),
        result.get("durationSeconds"),
        result.get("time_seconds"),
    ]
    data = result.get("data")
    if isinstance(data, dict):
        candidates.extend([
            data.get("seconds"),
            data.get("duration_seconds"),
            data.get("durationSeconds"),
            data.get("time_seconds"),
        ])
    for value in candidates:
        try:
            seconds = int(value)
        except (TypeError, ValueError):
            continue
        if seconds > 0:
            return seconds
    return None

def start_usage_session(db: Session, user: User) -> UsageSession:
    sync_remaining_seconds(user)
    if user.remaining_seconds <= 0:
        raise HTTPException(status_code=status.HTTP_402_PAYMENT_REQUIRED, detail="软件使用时长已用完")

    now = datetime.utcnow()
    active_session = db.scalar(
        select(UsageSession).where(
            UsageSession.user_id == user.id,
            UsageSession.status == "active",
        )
    )
    if active_session:
        charge_usage_session_until(db, user, active_session, now)
        return active_session

    session = UsageSession(
        user_id=user.id,
        started_at=now,
        last_heartbeat_at=now,
        status="active",
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return session


def heartbeat_usage_session(db: Session, user: User, session_id: int) -> UsageSession:
    session = get_active_session_for_user(db, user, session_id)
    charge_usage_session_until(db, user, session, datetime.utcnow())
    return session


def end_usage_session(db: Session, user: User, session_id: int) -> UsageSession:
    session = get_active_session_for_user(db, user, session_id)
    now = datetime.utcnow()
    charge_usage_session_until(db, user, session, now)
    session.ended_at = now
    session.status = "ended"
    db.commit()
    db.refresh(session)
    return session


def get_active_session_for_user(db: Session, user: User, session_id: int) -> UsageSession:
    session = db.get(UsageSession, session_id)
    if not session or session.user_id != user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="使用会话不存在")
    if session.status != "active":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="使用会话已结束")
    return session


def charge_usage_session_until(
    db: Session,
    user: User,
    session: UsageSession,
    now: datetime,
) -> None:
    if not settings.usage_time_limit_enabled:
        user.remaining_seconds = UNLIMITED_USAGE_SECONDS
        session.last_heartbeat_at = now
        db.commit()
        db.refresh(session)
        db.refresh(user)
        return

    if user.expires_at:
        sync_remaining_seconds(user, now)
        session.last_heartbeat_at = now
        if user.remaining_seconds <= 0:
            session.status = "exhausted"
            session.ended_at = now
        db.commit()
        db.refresh(session)
        db.refresh(user)
        return

    elapsed_seconds = max(0, int((now - session.last_heartbeat_at).total_seconds()))
    if elapsed_seconds <= 0:
        session.last_heartbeat_at = now
        db.commit()
        db.refresh(session)
        return

    charged_seconds = min(elapsed_seconds, user.remaining_seconds)
    user.remaining_seconds -= charged_seconds
    session.charged_seconds += charged_seconds
    session.last_heartbeat_at = now
    if charged_seconds > 0:
        db.add(
            UsageRecord(
                user_id=user.id,
                session_id=session.id,
                seconds_delta=-charged_seconds,
                reason="software_usage",
            )
        )
    if user.remaining_seconds <= 0:
        session.status = "exhausted"
        session.ended_at = now
    db.commit()
    db.refresh(session)
    db.refresh(user)
