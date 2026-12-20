from __future__ import annotations

import ast
import sys
from dataclasses import dataclass
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


@dataclass
class Check:
    name: str
    ok: bool
    detail: str


REQUIRED_FILES = [
    "backend/app/main.py",
    "backend/app/core/database.py",
    "backend/app/core/security.py",
    "backend/app/api/auth.py",
    "backend/app/api/usage.py",
    "backend/app/api/assets.py",
    "backend/app/api/compose.py",
    "backend/app/api/script_analysis.py",
    "backend/app/api/script_assets.py",
    "backend/app/api/system.py",
    "backend/app/api/admin.py",
    "scripts/start-backend.ps1",
    "scripts/setup-backend.ps1",
    "scripts/backend-smoke-test.py",
    "scripts/backend-env-check.py",
    "scripts/backend-script-skills-check.py",
]

REQUIRED_REQUIREMENTS = [
    "fastapi",
    "uvicorn",
    "SQLAlchemy",
    "PyJWT",
    "passlib",
    "python-multipart",
    "celery",
    "redis",
]

EXPECTED_ROUTES = {
    "backend/app/api/auth.py": [
        ("/register", "post"),
        ("/login", "post"),
        ("/me", "get"),
    ],
    "backend/app/api/usage.py": [
        ("/me", "get"),
        ("/code/redeem", "post"),
        ("/session/start", "post"),
        ("/session/heartbeat", "post"),
        ("/session/end", "post"),
    ],
    "backend/app/api/assets.py": [
        ("", "get"),
        ("/upload", "post"),
    ],
    "backend/app/api/compose.py": [
        ("/export-mp4", "post"),
        ("/export-mp4/jobs", "post"),
        ("/export-mp4/jobs", "get"),
        ("/export-mp4/jobs/{job_id}", "get"),
    ],
    "backend/app/api/script_analysis.py": [
        ("/analyze", "post"),
    ],
    "backend/app/api/script_assets.py": [
        ("/extract", "post"),
    ],
    "backend/app/api/system.py": [
        ("/status", "get"),
    ],
    "backend/app/api/admin.py": [
        ("/duration-codes", "get"),
        ("/duration-codes", "post"),
    ],
}


def main() -> int:
    checks: list[Check] = []
    checks.extend(check_required_files())
    checks.append(check_requirements())
    checks.extend(check_expected_routes())
    checks.append(check_main_router_includes())
    checks.append(check_script_skills())

    print("Backend static check")
    for check in checks:
        print(f"[{'OK' if check.ok else 'FAIL'}] {check.name}: {check.detail}")

    return 1 if any(not check.ok for check in checks) else 0


def check_required_files() -> list[Check]:
    results: list[Check] = []
    for rel in REQUIRED_FILES:
        path = ROOT / rel
        results.append(Check(f"file:{rel}", path.exists(), "exists" if path.exists() else "missing"))
    return results


def check_requirements() -> Check:
    path = ROOT / "backend/requirements.txt"
    if not path.exists():
        return Check("requirements", False, "backend/requirements.txt missing")
    text = path.read_text(encoding="utf-8-sig")
    missing = [item for item in REQUIRED_REQUIREMENTS if item.lower() not in text.lower()]
    return Check("requirements", not missing, "ok" if not missing else f"missing {missing}")


def check_expected_routes() -> list[Check]:
    results: list[Check] = []
    for rel, expected_routes in EXPECTED_ROUTES.items():
        path = ROOT / rel
        if not path.exists():
            results.append(Check(f"routes:{rel}", False, "file missing"))
            continue
        found = extract_router_routes(path)
        missing = [route for route in expected_routes if route not in found]
        results.append(Check(f"routes:{rel}", not missing, "ok" if not missing else f"missing {missing}"))
    return results


def extract_router_routes(path: Path) -> set[tuple[str, str]]:
    tree = ast.parse(path.read_text(encoding="utf-8-sig"), filename=str(path))
    routes: set[tuple[str, str]] = set()
    for node in ast.walk(tree):
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        for decorator in node.decorator_list:
            if not isinstance(decorator, ast.Call):
                continue
            func = decorator.func
            if not isinstance(func, ast.Attribute):
                continue
            if func.attr not in {"get", "post", "put", "delete", "patch"}:
                continue
            if not decorator.args:
                continue
            first_arg = decorator.args[0]
            if isinstance(first_arg, ast.Constant) and isinstance(first_arg.value, str):
                routes.add((first_arg.value, func.attr))
    return routes


def check_main_router_includes() -> Check:
    path = ROOT / "backend/app/main.py"
    if not path.exists():
        return Check("main_router_includes", False, "main.py missing")
    text = path.read_text(encoding="utf-8-sig")
    required = ["auth.router", "usage.router", "assets.router", "compose.router", "script_analysis.router", "script_assets.router", "system.router", "admin.router"]
    missing = [item for item in required if item not in text]
    return Check("main_router_includes", not missing, "ok" if not missing else f"missing {missing}")


def check_script_skills() -> Check:
    try:
        import importlib.util

        script_path = ROOT / "scripts/backend-script-skills-check.py"
        spec = importlib.util.spec_from_file_location("backend_script_skills_check", script_path)
        if spec is None or spec.loader is None:
            return Check("script_skills", False, "cannot load backend-script-skills-check.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        result = module.main()
        return Check("script_skills", result == 0, "ok" if result == 0 else f"exit={result}")
    except Exception as exc:
        return Check("script_skills", False, str(exc))


if __name__ == "__main__":
    raise SystemExit(main())
