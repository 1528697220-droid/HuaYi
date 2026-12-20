from datetime import datetime, timedelta

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.user import User

UNLIMITED_USAGE_SECONDS = 2_147_483_647


def ensure_user_expiry_column(db: Session) -> None:
    bind = db.get_bind()
    if bind.dialect.name != "sqlite":
        return
    rows = db.execute(text("PRAGMA table_info(users)")).mappings().all()
    existing_columns = {row["name"] for row in rows}
    changed = False
    if "expires_at" not in existing_columns:
        db.execute(text("ALTER TABLE users ADD COLUMN expires_at DATETIME"))
        changed = True
    if "recovery_code_hash" not in existing_columns:
        db.execute(text("ALTER TABLE users ADD COLUMN recovery_code_hash VARCHAR(255)"))
        changed = True
    if changed:
        db.commit()


def get_remaining_seconds(user: User, now: datetime | None = None) -> int:
    if not settings.usage_time_limit_enabled:
        return UNLIMITED_USAGE_SECONDS
    now = now or datetime.utcnow()
    if user.expires_at:
        return max(0, int((user.expires_at - now).total_seconds()))
    return max(0, int(user.remaining_seconds or 0))


def sync_remaining_seconds(user: User, now: datetime | None = None) -> int:
    remaining_seconds = get_remaining_seconds(user, now)
    user.remaining_seconds = remaining_seconds
    return remaining_seconds


def add_entitlement_seconds(user: User, seconds: int, now: datetime | None = None) -> int:
    if not settings.usage_time_limit_enabled:
        user.remaining_seconds = UNLIMITED_USAGE_SECONDS
        return UNLIMITED_USAGE_SECONDS
    now = now or datetime.utcnow()
    base = user.expires_at if user.expires_at and user.expires_at > now else now
    user.expires_at = base + timedelta(seconds=max(0, int(seconds)))
    return sync_remaining_seconds(user, now)
