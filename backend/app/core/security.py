import hashlib
from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
import jwt

from app.core.config import settings


def normalize_password_for_bcrypt(password: str) -> str:
    """Keep bcrypt input under its 72-byte limit while accepting long/Chinese passwords."""
    return hashlib.sha256(password.encode("utf-8")).hexdigest()


def hash_password(password: str) -> str:
    normalized = normalize_password_for_bcrypt(password).encode("utf-8")
    return bcrypt.hashpw(normalized, bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    normalized_password = normalize_password_for_bcrypt(password)
    password_hash_bytes = password_hash.encode("utf-8")
    if bcrypt.checkpw(normalized_password.encode("utf-8"), password_hash_bytes):
        return True

    # Backward compatibility for accounts created before password normalization.
    try:
        raw_password = password.encode("utf-8")
        return len(raw_password) <= 72 and bcrypt.checkpw(raw_password, password_hash_bytes)
    except ValueError:
        return False


def create_access_token(subject: str, expires_delta: timedelta | None = None) -> str:
    expire = datetime.now(timezone.utc) + (
        expires_delta or timedelta(minutes=settings.access_token_expire_minutes)
    )
    payload: dict[str, Any] = {"sub": subject, "exp": expire}
    return jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str) -> dict[str, Any]:
    return jwt.decode(token, settings.jwt_secret_key, algorithms=[settings.jwt_algorithm])
