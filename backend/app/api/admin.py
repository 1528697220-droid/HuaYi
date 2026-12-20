import secrets
import string

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.core.deps import get_current_user
from app.models.duration_code import DurationCode
from app.models.user import User
from app.schemas.admin import CreateDurationCodeRequest, DurationCodeResponse


router = APIRouter()


def require_admin(user: User = Depends(get_current_user)) -> User:
    if not user.is_admin:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="需要管理员权限")
    return user


def require_usage_time_limit_enabled() -> None:
    if not settings.usage_time_limit_enabled:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="软件时长激活功能暂未开放",
        )


@router.get("/duration-codes", response_model=list[DurationCodeResponse])
def list_duration_codes(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
    _usage_time_limit: None = Depends(require_usage_time_limit_enabled),
) -> list[DurationCode]:
    return list(db.scalars(select(DurationCode).order_by(DurationCode.created_at.desc())).all())


@router.post("/duration-codes", response_model=DurationCodeResponse)
def create_duration_code(
    payload: CreateDurationCodeRequest,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
    _usage_time_limit: None = Depends(require_usage_time_limit_enabled),
) -> DurationCode:
    code = (payload.code or make_code()).strip().upper()
    existing = db.scalar(select(DurationCode).where(DurationCode.code == code))
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="时长码已存在")
    item = DurationCode(code=code, seconds=payload.minutes * 60)
    db.add(item)
    db.commit()
    db.refresh(item)
    return item


@router.post("/duration-codes/{code_id}/disable", response_model=DurationCodeResponse)
def disable_duration_code(
    code_id: int,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
    _usage_time_limit: None = Depends(require_usage_time_limit_enabled),
) -> DurationCode:
    item = db.get(DurationCode, code_id)
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="时长码不存在")
    item.disabled = True
    db.commit()
    db.refresh(item)
    return item


def make_code(length: int = 16) -> str:
    alphabet = string.ascii_uppercase + string.digits
    raw = "".join(secrets.choice(alphabet) for _ in range(length))
    return "-".join(raw[index:index + 4] for index in range(0, len(raw), 4))
