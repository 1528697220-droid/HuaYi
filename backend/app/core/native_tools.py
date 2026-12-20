from __future__ import annotations

import os
import shutil
from pathlib import Path


def find_ffmpeg() -> str | None:
    """Find ffmpeg.exe on Windows even when the current process has a stale PATH."""
    env_path = os.getenv("FFMPEG_PATH")
    if env_path and Path(env_path).exists():
        return str(Path(env_path).resolve())

    from_path = shutil.which("ffmpeg")
    if from_path:
        return from_path

    candidates: list[Path] = []
    for root in ("C:\\", "D:\\", "F:\\"):
        root_path = Path(root)
        if not root_path.exists():
            continue
        candidates.extend(root_path.glob("ffmpeg*/bin/ffmpeg.exe"))
        candidates.extend(root_path.glob("ffmpeg*/ffmpeg*/bin/ffmpeg.exe"))

    for candidate in candidates:
        if candidate.exists():
            return str(candidate.resolve())
    return None
