from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import create_access_token, hash_password, verify_password
from app.models.usage_record import UsageRecord
from app.models.user import User
from app.schemas.auth import (
    ChangePasswordRequest,
    LoginRequest,
    RegisterRequest,
    ResetPasswordRequest,
    TokenResponse,
    UpdateProfileRequest,
    UpdateRecoveryCodeRequest,
    UserResponse,
)
from app.services.entitlement_service import (
    UNLIMITED_USAGE_SECONDS,
    add_entitlement_seconds,
    get_remaining_seconds,
    sync_remaining_seconds,
)


def to_user_response(user: User) -> UserResponse:
    return UserResponse(
        id=user.id,
        username=user.username,
        nickname=user.nickname,
        remaining_seconds=get_remaining_seconds(user),
        is_admin=user.is_admin,
    )


def register_user(db: Session, payload: RegisterRequest) -> TokenResponse:
    username = payload.username.strip()
    existing = db.scalar(select(User).where(User.username == username))
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="用户名已存在")

    user_count = db.scalar(select(func.count(User.id))) or 0
    user = User(
        username=username,
        nickname=(payload.nickname or username).strip(),
        password_hash=hash_password(payload.password),
        recovery_code_hash=hash_password(payload.recovery_code),
        remaining_seconds=(
            0 if settings.usage_time_limit_enabled else UNLIMITED_USAGE_SECONDS
        ),
        is_admin=user_count == 0,
    )
    db.add(user)
    db.flush()
    if settings.usage_time_limit_enabled and settings.default_trial_seconds > 0:
        add_entitlement_seconds(user, settings.default_trial_seconds)
        db.add(
            UsageRecord(
                user_id=user.id,
                session_id=None,
                seconds_delta=settings.default_trial_seconds,
                reason="register_trial",
            )
        )
    db.commit()
    db.refresh(user)
    return TokenResponse(access_token=create_access_token(str(user.id)), user=to_user_response(user))


def reset_password(db: Session, payload: ResetPasswordRequest) -> None:
    username = payload.username.strip()
    user = db.scalar(select(User).where(User.username == username))
    if not user or not user.recovery_code_hash:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="用户名或找回码错误")
    if not verify_password(payload.recovery_code, user.recovery_code_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="用户名或找回码错误")

    user.password_hash = hash_password(payload.new_password)
    db.commit()


def update_profile(db: Session, user: User, payload: UpdateProfileRequest) -> UserResponse:
    nickname = (payload.nickname or user.username).strip()
    if not nickname:
        nickname = user.username
    user.nickname = nickname
    db.commit()
    db.refresh(user)
    return to_user_response(user)


def change_password(db: Session, user: User, payload: ChangePasswordRequest) -> None:
    if not verify_password(payload.current_password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="当前密码错误")
    user.password_hash = hash_password(payload.new_password)
    db.commit()


def update_recovery_code(db: Session, user: User, payload: UpdateRecoveryCodeRequest) -> None:
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="登录密码错误")
    user.recovery_code_hash = hash_password(payload.new_recovery_code)
    db.commit()


def login_user(db: Session, payload: LoginRequest) -> TokenResponse:
    username = payload.username.strip()
    user = db.scalar(select(User).where(User.username == username))
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="用户名或密码错误")

    sync_remaining_seconds(user)
    db.commit()
    db.refresh(user)
    return TokenResponse(access_token=create_access_token(str(user.id)), user=to_user_response(user))
