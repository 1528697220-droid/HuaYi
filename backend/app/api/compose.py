from __future__ import annotations

import base64
import json
import mimetypes
import shutil
import subprocess
import threading
import urllib.request
from datetime import datetime
from pathlib import Path
from time import time
from typing import Any
from urllib.parse import unquote, urlparse
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import SessionLocal, get_db
from app.core.deps import get_current_user
from app.core.native_tools import find_ffmpeg
from app.models.compose_job import ComposeJob
from app.models.user import User


router = APIRouter()

MAX_REMOTE_ASSET_BYTES = 260 * 1024 * 1024
MAX_SEGMENTS = 80
DEFAULT_WIDTH = 1080
DEFAULT_HEIGHT = 1920


class ComposeTimelineSegmentRequest(BaseModel):
    index: int
    videoUrl: str | None = None
    imageUrl: str | None = None
    audioUrl: str | None = None
    keepVideoAudio: bool = False
    text: str | None = None
    startSeconds: float = 0
    durationSeconds: float = 4


class ComposeRecommendedOutputRequest(BaseModel):
    format: str = "mp4"
    aspectRatio: str = "9:16"
    fps: int = 30
    resolution: str = "1080x1920"


class ComposeManifestRequest(BaseModel):
    schema: str = "suifeng-short-drama-compose-manifest-v1"
    generatedAt: str | None = None
    recommendedOutput: ComposeRecommendedOutputRequest = Field(default_factory=ComposeRecommendedOutputRequest)
    assets: dict[str, Any] = Field(default_factory=dict)
    timeline: list[ComposeTimelineSegmentRequest]
    ffmpegPlan: list[str] = Field(default_factory=list)


class ComposeExportRequest(BaseModel):
    manifest: ComposeManifestRequest


class ComposeExportResponse(BaseModel):
    url: str
    path: str
    filename: str
    size: int
    duration_seconds: float
    warnings: list[str]


class ComposeExportJobResponse(BaseModel):
    job_id: str
    status: str
    message: str


class ComposeExportJobStatusResponse(BaseModel):
    job_id: str
    status: str
    message: str
    result: ComposeExportResponse | None = None
    error: str | None = None
    created_at: float
    updated_at: float


def _public_media_url(request: Request, relative_path: str) -> str:
    return str(request.base_url).rstrip("/") + "/media/" + relative_path.replace("\\", "/")


def _parse_resolution(value: str) -> tuple[int, int]:
    normalized = (value or "").lower().replace("*", "x")
    if "x" not in normalized:
        return DEFAULT_WIDTH, DEFAULT_HEIGHT
    left, right = normalized.split("x", 1)
    try:
        width = max(2, min(4096, int(left.strip())))
        height = max(2, min(4096, int(right.strip())))
        return width + width % 2, height + height % 2
    except ValueError:
        return DEFAULT_WIDTH, DEFAULT_HEIGHT


def _guess_extension(source: str, fallback: str) -> str:
    parsed = urlparse(source)
    suffix = Path(unquote(parsed.path)).suffix.lower()
    if suffix and len(suffix) <= 12:
        return suffix
    if source.startswith("data:"):
        mime = source.split(";", 1)[0].removeprefix("data:")
        return mimetypes.guess_extension(mime) or fallback
    return fallback


def _path_from_media_url(source: str) -> Path | None:
    parsed = urlparse(source)
    if not parsed.path or "/media/" not in parsed.path:
        return None
    relative = unquote(parsed.path.split("/media/", 1)[1]).replace("/", "\\")
    candidate = (settings.media_dir / relative).resolve()
    media_root = settings.media_dir.resolve()
    try:
        candidate.relative_to(media_root)
    except ValueError:
        return None
    return candidate if candidate.exists() else None


def _write_data_url(source: str, destination: Path) -> Path:
    try:
        header, payload = source.split(",", 1)
        if ";base64" not in header:
            raise ValueError("not base64 data url")
        raw = base64.b64decode(payload)
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="素材 Data URL 无法解析。") from exc
    if len(raw) > MAX_REMOTE_ASSET_BYTES:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="素材过大，无法合成。")
    destination.write_bytes(raw)
    return destination


def _download_asset(source: str, work_dir: Path, fallback_ext: str) -> Path:
    media_path = _path_from_media_url(source)
    if media_path:
        return media_path

    extension = _guess_extension(source, fallback_ext)
    destination = work_dir / f"asset-{uuid4().hex}{extension}"
    if source.startswith("data:"):
        return _write_data_url(source, destination)

    parsed = urlparse(source)
    if parsed.scheme not in {"http", "https"}:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"不支持的素材地址：{source[:80]}")

    with urllib.request.urlopen(source, timeout=30) as response:
        size = 0
        with destination.open("wb") as output:
            while True:
                chunk = response.read(1024 * 1024)
                if not chunk:
                    break
                size += len(chunk)
                if size > MAX_REMOTE_ASSET_BYTES:
                    destination.unlink(missing_ok=True)
                    raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="远程素材过大，无法合成。")
                output.write(chunk)
    return destination


def _run_ffmpeg(args: list[str], *, cwd: Path | None = None) -> None:
    completed = subprocess.run(
        args,
        cwd=str(cwd) if cwd else None,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="ignore",
    )
    if completed.returncode != 0:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=(completed.stderr or completed.stdout or "FFmpeg 合成失败。")[-2000:],
        )


def _concat_file_line(path: Path) -> str:
    normalized = path.resolve().as_posix().replace("'", "'\\''")
    return f"file '{normalized}'"


def _format_srt_timestamp(seconds: float) -> str:
    safe_seconds = max(0.0, seconds)
    total_milliseconds = int(round(safe_seconds * 1000))
    total_seconds = total_milliseconds // 1000
    milliseconds = total_milliseconds % 1000
    hours = total_seconds // 3600
    minutes = (total_seconds % 3600) // 60
    secs = total_seconds % 60
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{milliseconds:03d}"


def _wrap_subtitle_text(text: str, max_chars: int = 22) -> str:
    normalized = " ".join(line.strip() for line in text.replace("\r", "\n").split("\n") if line.strip())
    if len(normalized) <= max_chars:
        return normalized
    lines: list[str] = []
    current = ""
    for char in normalized:
        current += char
        if len(current) >= max_chars:
            lines.append(current)
            current = ""
    if current:
        lines.append(current)
    return "\n".join(lines[:3])


def _write_segment_subtitle(work_dir: Path, index: int, text: str | None, duration: float) -> Path | None:
    subtitle_text = (text or "").strip()
    if not subtitle_text:
        return None
    path = work_dir / f"subtitle-{index:04d}.srt"
    body = _wrap_subtitle_text(subtitle_text)
    path.write_text(
        "\n".join([
            "1",
            f"{_format_srt_timestamp(0)} --> {_format_srt_timestamp(duration)}",
            body,
            "",
        ]),
        encoding="utf-8-sig",
    )
    return path


def _build_video_filter(
    *,
    width: int,
    height: int,
    fps: int,
    subtitle_file: Path | None = None,
) -> str:
    filters = [
        f"scale={width}:{height}:force_original_aspect_ratio=decrease",
        f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2",
        f"fps={fps}",
        "setsar=1",
    ]
    if subtitle_file:
        font_size = max(24, min(56, height // 28))
        margin_v = max(48, height // 14)
        # The ffmpeg command runs with cwd=work_dir, so the subtitle path is just a safe file name.
        filters.append(
            "subtitles="
            f"{subtitle_file.name}:"
            "force_style="
            f"'FontName=Microsoft YaHei,FontSize={font_size},"
            "PrimaryColour=&H00FFFFFF,OutlineColour=&HCC000000,"
            "BorderStyle=1,Outline=2,Shadow=1,"
            f"Alignment=2,MarginV={margin_v}'"
        )
    return ",".join(filters)


def _encode_segment_with_audio(
    ffmpeg: str,
    *,
    visual_source: Path | None,
    audio_source: Path | None,
    output_segment: Path,
    work_dir: Path,
    duration: float,
    width: int,
    height: int,
    fps: int,
    is_image: bool,
    subtitle_text: str | None,
    keep_video_audio: bool = False,
) -> bool:
    subtitle_file = _write_segment_subtitle(work_dir, int(output_segment.stem.split("-")[-1]), subtitle_text, duration)

    if visual_source is None:
        input_args = ["-f", "lavfi", "-i", f"color=c=black:s={width}x{height}:r={fps}"]
    elif is_image:
        input_args = ["-loop", "1", "-i", str(visual_source)]
    else:
        input_args = ["-i", str(visual_source)]

    if audio_source is None:
        audio_args = ["-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100"]
    else:
        audio_args = ["-i", str(audio_source)]

    def encode(video_filter: str, original_audio: bool) -> None:
        _run_ffmpeg([
            ffmpeg,
            "-y",
            *input_args,
            *([] if original_audio else audio_args),
            "-t",
            str(duration),
            "-vf",
            video_filter,
            "-map",
            "0:v:0",
            "-map",
            "0:a:0" if original_audio else "1:a:0",
            *(["-af", "apad", "-ar", "44100", "-ac", "2"] if original_audio else []),
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-shortest",
            str(output_segment),
        ], cwd=work_dir)

    def run_with_filter(video_filter: str) -> None:
        if keep_video_audio and visual_source is not None and not is_image and audio_source is None:
            try:
                encode(video_filter, True)
                return
            except HTTPException as exc:
                # Silent videos still need a matching AAC stream for concat.
                if "matches no streams" not in str(exc.detail).lower():
                    raise
        encode(video_filter, False)

    if not subtitle_file:
        run_with_filter(_build_video_filter(width=width, height=height, fps=fps))
        return False

    try:
        run_with_filter(_build_video_filter(width=width, height=height, fps=fps, subtitle_file=subtitle_file))
        return True
    except HTTPException:
        run_with_filter(_build_video_filter(width=width, height=height, fps=fps))
        return False


def _export_mp4_for_user(
    request: Any,
    manifest: ComposeManifestRequest,
    user_id: int,
) -> ComposeExportResponse:
    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="当前电脑/服务器未安装 FFmpeg，暂时无法导出 MP4。请安装 FFmpeg 后重试。",
        )

    if not manifest.timeline:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="成片清单没有 timeline 片段。")
    if len(manifest.timeline) > MAX_SEGMENTS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"片段过多，当前最多支持 {MAX_SEGMENTS} 个。")

    output_root = settings.media_dir / str(user_id) / "exports"
    work_dir = output_root / f"work-{uuid4().hex}"
    output_root.mkdir(parents=True, exist_ok=True)
    work_dir.mkdir(parents=True, exist_ok=True)

    width, height = _parse_resolution(manifest.recommendedOutput.resolution)
    fps = max(1, min(60, int(manifest.recommendedOutput.fps or 30)))
    warnings: list[str] = []
    segment_paths: list[Path] = []

    try:
        (work_dir / "manifest.json").write_text(manifest.model_dump_json(indent=2), encoding="utf-8")
        for item in sorted(manifest.timeline, key=lambda segment: segment.index):
            duration = max(0.5, min(120.0, float(item.durationSeconds or 4)))
            output_segment = work_dir / f"segment-{item.index:04d}.mp4"
            visual_source: Path | None = None
            audio_source: Path | None = None
            is_image = False

            if item.videoUrl:
                visual_source = _download_asset(item.videoUrl, work_dir, ".mp4")
            elif item.imageUrl:
                visual_source = _download_asset(item.imageUrl, work_dir, ".png")
                is_image = True
            else:
                warnings.append(f"片段 {item.index} 没有视频或图片，已生成黑底占位。")

            if item.audioUrl:
                audio_source = _download_asset(item.audioUrl, work_dir, ".mp3")

            subtitle_burned = _encode_segment_with_audio(
                ffmpeg,
                visual_source=visual_source,
                audio_source=audio_source,
                output_segment=output_segment,
                work_dir=work_dir,
                duration=duration,
                width=width,
                height=height,
                fps=fps,
                is_image=is_image,
                subtitle_text=item.text,
                keep_video_audio=item.keepVideoAudio,
            )
            if item.text and item.text.strip() and not subtitle_burned:
                warnings.append(f"片段 {item.index} 字幕未烧录：当前 FFmpeg 不支持 subtitles 滤镜或字体配置不可用。")
            segment_paths.append(output_segment)

        concat_file = work_dir / "concat.txt"
        concat_file.write_text("\n".join(_concat_file_line(path) for path in segment_paths), encoding="utf-8")
        filename = f"short-drama-{int(time())}-{uuid4().hex[:8]}.mp4"
        output_path = output_root / filename
        _run_ffmpeg([
            ffmpeg, "-y", "-f", "concat", "-safe", "0", "-i", str(concat_file),
            "-c", "copy", "-movflags", "+faststart", str(output_path),
        ])

        relative_path = output_path.relative_to(settings.media_dir).as_posix()
        return ComposeExportResponse(
            url=_public_media_url(request, relative_path),
            path=relative_path,
            filename=filename,
            size=output_path.stat().st_size,
            duration_seconds=sum(max(0.5, min(120.0, float(item.durationSeconds or 4))) for item in manifest.timeline),
            warnings=warnings,
        )
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


@router.post("/export-mp4", response_model=ComposeExportResponse)
def export_mp4(
    request: Request,
    payload: ComposeExportRequest,
    current_user: User = Depends(get_current_user),
) -> ComposeExportResponse:
    return _export_mp4_for_user(request, payload.manifest, current_user.id)


@router.post("/export-mp4/jobs", response_model=ComposeExportJobResponse)
def create_export_mp4_job(
    request: Request,
    payload: ComposeExportRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ComposeExportJobResponse:
    job_id = uuid4().hex
    job = ComposeJob(
        id=job_id,
        user_id=current_user.id,
        status="queued",
        message="任务已创建，等待导出。",
        manifest_json=payload.manifest.model_dump_json(),
    )
    db.add(job)
    db.commit()

    base_url = str(request.base_url)
    manifest = payload.manifest
    user_id = current_user.id

    def runner() -> None:
        _update_compose_job(job_id, status="running", message="正在合成 MP4。")
        try:
            fake_request = _RequestUrlAdapter(base_url)
            result = _export_mp4_for_user(fake_request, manifest, user_id)
            _update_compose_job(
                job_id,
                status="succeeded",
                message="MP4 导出完成。",
                result_json=result.model_dump_json(),
            )
        except HTTPException as exc:
            _update_compose_job(job_id, status="failed", message="MP4 导出失败。", error=str(exc.detail))
        except Exception as exc:  # pragma: no cover - defensive background error handling
            _update_compose_job(job_id, status="failed", message="MP4 导出失败。", error=str(exc))

    threading.Thread(target=runner, daemon=True).start()
    return ComposeExportJobResponse(job_id=job_id, status="queued", message="任务已创建，等待导出。")


@router.get("/export-mp4/jobs", response_model=list[ComposeExportJobStatusResponse])
def list_export_mp4_jobs(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[ComposeExportJobStatusResponse]:
    jobs = (
        db.query(ComposeJob)
        .filter(ComposeJob.user_id == current_user.id)
        .order_by(ComposeJob.created_at.desc())
        .limit(50)
        .all()
    )
    return [_compose_job_to_status(job) for job in jobs]


@router.get("/export-mp4/jobs/{job_id}", response_model=ComposeExportJobStatusResponse)
def get_export_mp4_job(
    job_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ComposeExportJobStatusResponse:
    job = db.get(ComposeJob, job_id)
    if not job or job.user_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="导出任务不存在。")
    return _compose_job_to_status(job)


def _compose_job_to_status(job: ComposeJob) -> ComposeExportJobStatusResponse:
    result = ComposeExportResponse.model_validate_json(job.result_json) if job.result_json else None
    return ComposeExportJobStatusResponse(
        job_id=job.id,
        status=job.status,
        message=job.message,
        result=result,
        error=job.error,
        created_at=job.created_at.timestamp(),
        updated_at=job.updated_at.timestamp(),
    )


def _update_compose_job(
    job_id: str,
    *,
    status: str,
    message: str,
    result_json: str | None = None,
    error: str | None = None,
) -> None:
    db = SessionLocal()
    try:
        job = db.get(ComposeJob, job_id)
        if not job:
            return
        job.status = status
        job.message = message
        job.result_json = result_json
        job.error = error
        job.updated_at = datetime.utcnow()
        db.commit()
    finally:
        db.close()


class _RequestUrlAdapter:
    def __init__(self, base_url: str) -> None:
        self.base_url = base_url
