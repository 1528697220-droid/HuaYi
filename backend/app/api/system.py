from __future__ import annotations

import importlib.util
import socket
from pathlib import Path
from urllib.parse import urlparse

from fastapi import APIRouter
from pydantic import BaseModel

from app.core.config import settings
from app.core.native_tools import find_ffmpeg


router = APIRouter()


class SystemStatusResponse(BaseModel):
    ok: bool
    app_name: str
    media_dir: str
    media_dir_exists: bool
    data_dir: str
    data_dir_exists: bool
    ffmpeg_available: bool
    ffmpeg_path: str | None
    celery_available: bool
    redis_package_available: bool
    redis_url: str
    redis_reachable: bool
    celery_broker_url: str
    celery_result_backend: str
    max_upload_mb: int


@router.get("/status", response_model=SystemStatusResponse)
def get_system_status() -> SystemStatusResponse:
    ffmpeg_path = find_ffmpeg()
    media_dir = Path(settings.media_dir)
    data_dir = Path(settings.data_dir)
    redis_reachable = _is_redis_reachable(settings.redis_url)
    return SystemStatusResponse(
        ok=True,
        app_name=settings.app_name,
        media_dir=str(media_dir.resolve()),
        media_dir_exists=media_dir.exists(),
        data_dir=str(data_dir.resolve()),
        data_dir_exists=data_dir.exists(),
        ffmpeg_available=bool(ffmpeg_path),
        ffmpeg_path=ffmpeg_path,
        celery_available=importlib.util.find_spec("celery") is not None,
        redis_package_available=importlib.util.find_spec("redis") is not None,
        redis_url=settings.redis_url,
        redis_reachable=redis_reachable,
        celery_broker_url=settings.celery_broker_url,
        celery_result_backend=settings.celery_result_backend,
        max_upload_mb=200,
    )


def _is_redis_reachable(redis_url: str) -> bool:
    parsed = urlparse(redis_url)
    host = parsed.hostname or "127.0.0.1"
    port = parsed.port or 6379
    try:
        with socket.create_connection((host, port), timeout=0.5):
            return True
    except OSError:
        return False
