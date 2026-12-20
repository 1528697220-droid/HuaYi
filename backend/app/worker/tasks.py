from __future__ import annotations

from app.worker.celery_app import celery_app


@celery_app.task(name="system.ping")
def ping() -> dict[str, str]:
    return {"status": "ok"}


@celery_app.task(name="compose.placeholder")
def compose_placeholder(manifest: dict) -> dict[str, object]:
    """Placeholder task for future async FFmpeg composition."""
    return {
        "status": "queued-placeholder",
        "timeline_count": len(manifest.get("timeline", [])) if isinstance(manifest, dict) else 0,
    }
