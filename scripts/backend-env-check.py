from __future__ import annotations

import importlib.util
import os
import shutil
import sys
from pathlib import Path


REQUIRED_MODULES = [
    ("fastapi", "FastAPI 后端框架"),
    ("uvicorn", "FastAPI 开发服务器"),
    ("sqlalchemy", "SQLite ORM"),
    ("jwt", "JWT 登录令牌"),
    ("passlib", "密码哈希"),
    ("multipart", "素材上传 multipart"),
    ("pydantic", "数据校验"),
]

OPTIONAL_MODULES = [
    ("celery", "异步任务队列"),
    ("redis", "Redis 队列连接"),
]


def has_module(name: str) -> bool:
    return importlib.util.find_spec(name) is not None


def print_module_group(title: str, modules: list[tuple[str, str]]) -> bool:
    print(f"\n{title}")
    ok = True
    for name, description in modules:
        available = has_module(name)
        ok = ok and available
        mark = "OK" if available else "MISSING"
        print(f"  [{mark}] {name:<12} {description}")
    return ok


def find_ffmpeg() -> str | None:
    env_path = os.getenv("FFMPEG_PATH")
    if env_path and Path(env_path).exists():
        return str(Path(env_path).resolve())
    from_path = shutil.which("ffmpeg")
    if from_path:
        return from_path
    for root in ("C:\\", "D:\\", "F:\\"):
        root_path = Path(root)
        if not root_path.exists():
            continue
        for pattern in ("ffmpeg*/bin/ffmpeg.exe", "ffmpeg*/ffmpeg*/bin/ffmpeg.exe"):
            for candidate in root_path.glob(pattern):
                if candidate.exists():
                    return str(candidate.resolve())
    return None


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    print("Suifeng Short Drama backend environment check")
    print(f"Python: {sys.executable}")
    print(f"Project: {root}")

    required_ok = print_module_group("Required Python modules", REQUIRED_MODULES)
    print_module_group("Optional queue modules", OPTIONAL_MODULES)

    ffmpeg = find_ffmpeg()
    print("\nNative tools")
    print(f"  [{'OK' if ffmpeg else 'MISSING'}] ffmpeg      {ffmpeg or 'MP4 合成需要安装 FFmpeg'}")

    print("\nNext commands")
    print("  Install deps:  pip install -r backend/requirements.txt")
    print("  Start backend: powershell -ExecutionPolicy Bypass -File scripts/start-backend.ps1")
    print("  Smoke test:    python scripts/backend-smoke-test.py http://127.0.0.1:8000")
    print("  Start worker:  powershell -ExecutionPolicy Bypass -File scripts/start-worker.ps1")

    return 0 if required_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
