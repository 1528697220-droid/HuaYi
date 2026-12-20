from __future__ import annotations

import mimetypes
import re
from pathlib import Path
from uuid import uuid4
import json

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile, status
from pydantic import BaseModel

from app.core.config import settings
from app.core.deps import get_current_user
from app.models.user import User


router = APIRouter()

ALLOWED_ASSET_TYPES = {"image", "video", "audio"}
ALLOWED_MIME_PREFIXES = {
    "image": "image/",
    "video": "video/",
    "audio": "audio/",
}
ALLOWED_CATEGORIES = {"role", "scene", "storyboard", "voice", "sfx", "final", "other"}
DEFAULT_CATEGORY = "other"
MAX_UPLOAD_BYTES = 200 * 1024 * 1024
CHUNK_SIZE = 1024 * 1024
SAFE_NAME_PATTERN = re.compile(r"[^A-Za-z0-9._-]+")


class AssetUploadResponse(BaseModel):
    url: str
    type: str
    name: str
    size: int
    mime_type: str
    path: str


class AssetItemResponse(BaseModel):
    url: str
    type: str
    name: str
    size: int
    mime_type: str
    path: str
    updated_at: float
    category: str = DEFAULT_CATEGORY


class RenameAssetRequest(BaseModel):
    name: str
    category: str | None = None


class UpdateAssetCategoryRequest(BaseModel):
    category: str


def _safe_filename(filename: str) -> str:
    path_name = Path(filename or "asset").name
    cleaned = SAFE_NAME_PATTERN.sub("-", path_name).strip(".-_")
    return cleaned or "asset"


def _resolve_extension(filename: str, mime_type: str) -> str:
    suffix = Path(filename).suffix.lower()
    if suffix and len(suffix) <= 12:
        return suffix
    guessed = mimetypes.guess_extension(mime_type or "")
    return guessed or ""


def _asset_public_url(request: Request, relative_path: str) -> str:
    return str(request.base_url).rstrip("/") + "/media/" + relative_path.replace("\\", "/")


def _meta_path(file_path: Path) -> Path:
    return file_path.with_name(f"{file_path.name}.meta.json")


def _read_asset_meta(file_path: Path) -> dict[str, str]:
    meta_file = _meta_path(file_path)
    if not meta_file.exists():
        return {}
    try:
        parsed = json.loads(meta_file.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    if not isinstance(parsed, dict):
        return {}
    return {str(key): str(value) for key, value in parsed.items()}


def _write_asset_meta(file_path: Path, meta: dict[str, str]) -> None:
    _meta_path(file_path).write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")


def _normalize_category(category: str | None) -> str:
    normalized = (category or DEFAULT_CATEGORY).strip().lower()
    return normalized if normalized in ALLOWED_CATEGORIES else DEFAULT_CATEGORY


def _resolve_user_asset_path(current_user: User, relative_path: str) -> Path:
    user_root = (settings.media_dir / str(current_user.id)).resolve()
    candidate = (settings.media_dir / relative_path).resolve()
    try:
        candidate.relative_to(user_root)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无权操作该素材。") from exc
    if not candidate.exists() or not candidate.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="素材不存在。")
    return candidate


def _resolve_asset_type_from_mime(mime_type: str) -> str:
    for asset_type, prefix in ALLOWED_MIME_PREFIXES.items():
        if mime_type.startswith(prefix):
            return asset_type
    return "image"


def _build_asset_item(request: Request, current_user: User, file_path: Path) -> AssetItemResponse:
    relative_path = file_path.relative_to(settings.media_dir).as_posix()
    mime_type = mimetypes.guess_type(file_path.name)[0] or "application/octet-stream"
    parent_type = file_path.parent.name if file_path.parent.name in ALLOWED_ASSET_TYPES else ""
    asset_type = parent_type or _resolve_asset_type_from_mime(mime_type)
    stat = file_path.stat()
    meta = _read_asset_meta(file_path)
    return AssetItemResponse(
        url=_asset_public_url(request, relative_path),
        type=asset_type,
        name=file_path.name,
        size=stat.st_size,
        mime_type=mime_type,
        path=relative_path,
        updated_at=stat.st_mtime,
        category=_normalize_category(meta.get("category")),
    )


@router.get("", response_model=list[AssetItemResponse])
def list_assets(
    request: Request,
    asset_type: str | None = Query(default=None),
    current_user: User = Depends(get_current_user),
) -> list[AssetItemResponse]:
    normalized_type = asset_type.strip().lower() if asset_type else None
    if normalized_type and normalized_type not in ALLOWED_ASSET_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="素材类型必须是 image、video 或 audio。",
        )

    user_root = settings.media_dir / str(current_user.id)
    if not user_root.exists():
        return []

    search_roots = [user_root / normalized_type] if normalized_type else [
        user_root / item for item in sorted(ALLOWED_ASSET_TYPES)
    ]
    items: list[AssetItemResponse] = []
    for root in search_roots:
        if not root.exists():
            continue
        for file_path in root.rglob("*"):
            if not file_path.is_file():
                continue
            if file_path.name.endswith(".meta.json"):
                continue
            items.append(_build_asset_item(request, current_user, file_path))

    return sorted(items, key=lambda item: item.updated_at, reverse=True)


@router.patch("/{asset_path:path}", response_model=AssetItemResponse)
def rename_asset(
    asset_path: str,
    payload: RenameAssetRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
) -> AssetItemResponse:
    source = _resolve_user_asset_path(current_user, asset_path)
    next_name = _safe_filename(payload.name)
    if not Path(next_name).suffix:
        next_name = f"{next_name}{source.suffix}"
    destination = source.with_name(next_name)
    if destination.exists() and destination != source:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="同名素材已存在。")
    source_meta = _read_asset_meta(source)
    if payload.category is not None:
        source_meta["category"] = _normalize_category(payload.category)
    old_meta_path = _meta_path(source)
    source.rename(destination)
    if old_meta_path.exists():
        old_meta_path.unlink(missing_ok=True)
    if source_meta:
        _write_asset_meta(destination, source_meta)
    return _build_asset_item(request, current_user, destination)


@router.patch("/{asset_path:path}/category", response_model=AssetItemResponse)
def update_asset_category(
    asset_path: str,
    payload: UpdateAssetCategoryRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
) -> AssetItemResponse:
    source = _resolve_user_asset_path(current_user, asset_path)
    meta = _read_asset_meta(source)
    meta["category"] = _normalize_category(payload.category)
    _write_asset_meta(source, meta)
    return _build_asset_item(request, current_user, source)


@router.delete("/{asset_path:path}", status_code=status.HTTP_204_NO_CONTENT)
def delete_asset(
    asset_path: str,
    current_user: User = Depends(get_current_user),
) -> Response:
    source = _resolve_user_asset_path(current_user, asset_path)
    _meta_path(source).unlink(missing_ok=True)
    source.unlink()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/upload", response_model=AssetUploadResponse)
async def upload_asset(
    request: Request,
    asset_type: str = "image",
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
) -> AssetUploadResponse:
    normalized_type = asset_type.strip().lower()
    if normalized_type not in ALLOWED_ASSET_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="素材类型必须是 image、video 或 audio。",
        )

    mime_type = file.content_type or "application/octet-stream"
    expected_prefix = ALLOWED_MIME_PREFIXES[normalized_type]
    if not mime_type.startswith(expected_prefix):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"上传文件类型不匹配：期望 {expected_prefix}，实际 {mime_type}。",
        )

    original_name = _safe_filename(file.filename or f"{normalized_type}-asset")
    extension = _resolve_extension(original_name, mime_type)
    user_dir = settings.media_dir / str(current_user.id) / normalized_type
    user_dir.mkdir(parents=True, exist_ok=True)

    stem = Path(original_name).stem[:80] or normalized_type
    stored_name = f"{uuid4().hex}-{stem}{extension}"
    destination = user_dir / stored_name
    size = 0

    try:
        with destination.open("wb") as output:
            while True:
                chunk = await file.read(CHUNK_SIZE)
                if not chunk:
                    break
                size += len(chunk)
                if size > MAX_UPLOAD_BYTES:
                    output.close()
                    destination.unlink(missing_ok=True)
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail="素材文件过大，当前后端单个素材最大 200MB。",
                    )
                output.write(chunk)
    finally:
        await file.close()

    relative_path = f"{current_user.id}/{normalized_type}/{stored_name}"
    return AssetUploadResponse(
        url=_asset_public_url(request, relative_path),
        type=normalized_type,
        name=original_name,
        size=size,
        mime_type=mime_type,
        path=relative_path,
    )
