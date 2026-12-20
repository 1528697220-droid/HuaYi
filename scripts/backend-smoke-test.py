from __future__ import annotations

import json
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path

BASE_URL = sys.argv[1].rstrip('/') if len(sys.argv) > 1 else 'http://127.0.0.1:8000'


@dataclass
class CheckResult:
    name: str
    ok: bool
    detail: str


def request_json(path: str, method: str = 'GET', payload: dict | None = None, token: str | None = None) -> tuple[int, object]:
    data = None if payload is None else json.dumps(payload).encode('utf-8')
    headers = {'Accept': 'application/json'}
    if payload is not None:
        headers['Content-Type'] = 'application/json'
    if token:
        headers['Authorization'] = f'Bearer {token}'
    req = urllib.request.Request(f'{BASE_URL}{path}', data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            raw = resp.read().decode('utf-8')
            return resp.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode('utf-8', errors='ignore')
        try:
            parsed = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            parsed = raw
        return exc.code, parsed


def run_check(name: str, fn) -> CheckResult:
    try:
        detail = fn()
        return CheckResult(name, True, detail)
    except Exception as exc:
        return CheckResult(name, False, str(exc))


def main() -> int:
    stamp = int(time.time())
    username = f'smoke{stamp}'
    password = 'Smoke123'
    recovery_code = str(stamp)[-6:]
    token_holder: dict[str, object] = {}

    checks = [
        run_check('health', lambda: _check_status('/api/health')),
        run_check('system_status', lambda: _check_status('/api/system/status')),
        run_check('register', lambda: _register(username, password, recovery_code, token_holder)),
        run_check('login', lambda: _login(username, password, token_holder)),
        run_check('usage_me', lambda: _usage_me(token_holder)),
        run_check('usage_session', lambda: _usage_session(token_holder)),
        run_check('admin_duration_code_optional', lambda: _admin_duration_code_optional(token_holder, stamp)),
        run_check('assets_list', lambda: _assets_list(token_holder)),
        run_check('script_analysis', _script_analysis),
        run_check('script_assets', _script_assets),
    ]

    print(f'Backend smoke test: {BASE_URL}')
    for item in checks:
        mark = 'OK' if item.ok else 'FAIL'
        print(f'[{mark}] {item.name}: {item.detail}')

    failed = [item for item in checks if not item.ok]
    return 1 if failed else 0


def _check_status(path: str) -> str:
    status, payload = request_json(path)
    if status != 200:
        raise RuntimeError(f'status={status}, payload={payload}')
    return str(payload)[:240]


def _register(
    username: str,
    password: str,
    recovery_code: str,
    token_holder: dict[str, object],
) -> str:
    status, payload = request_json('/api/auth/register', 'POST', {
        'username': username,
        'password': password,
        'recovery_code': recovery_code,
    })
    if status not in {200, 201}:
        raise RuntimeError(f'status={status}, payload={payload}')
    if isinstance(payload, dict) and isinstance(payload.get('access_token'), str):
        token_holder['token'] = payload['access_token']
    if isinstance(payload, dict) and isinstance(payload.get('user'), dict):
        token_holder['is_admin'] = bool(payload['user'].get('is_admin'))
        token_holder['remaining_seconds'] = int(payload['user'].get('remaining_seconds') or 0)
    return f'user={username}, admin={token_holder.get("is_admin")}'


def _login(username: str, password: str, token_holder: dict[str, object]) -> str:
    status, payload = request_json('/api/auth/login', 'POST', {
        'username': username,
        'password': password,
    })
    if status != 200:
        raise RuntimeError(f'status={status}, payload={payload}')
    if not isinstance(payload, dict) or not isinstance(payload.get('access_token'), str):
        raise RuntimeError(f'missing access_token: {payload}')
    token_holder['token'] = payload['access_token']
    return 'token received'


def _usage_me(token_holder: dict[str, object]) -> str:
    token = _require_token(token_holder)
    status, payload = request_json('/api/usage/me', token=token)
    if status != 200:
      raise RuntimeError(f'status={status}, payload={payload}')
    if not isinstance(payload, dict) or not isinstance(payload.get('remaining_seconds'), int):
      raise RuntimeError(f'expected remaining_seconds, got {payload}')
    token_holder['remaining_seconds'] = payload['remaining_seconds']
    return f"remaining_seconds={payload['remaining_seconds']}"


def _usage_session(token_holder: dict[str, object]) -> str:
    token = _require_token(token_holder)
    remaining_seconds = int(token_holder.get('remaining_seconds') or 0)
    if remaining_seconds <= 0:
      return 'skipped: no remaining software usage seconds'
    status, payload = request_json('/api/usage/session/start', 'POST', {}, token=token)
    if status != 200:
      raise RuntimeError(f'start status={status}, payload={payload}')
    if not isinstance(payload, dict) or not isinstance(payload.get('session_id'), int):
      raise RuntimeError(f'missing session_id: {payload}')
    session_id = payload['session_id']
    status, payload = request_json('/api/usage/session/heartbeat', 'POST', {'session_id': session_id}, token=token)
    if status != 200:
      raise RuntimeError(f'heartbeat status={status}, payload={payload}')
    status, payload = request_json('/api/usage/session/end', 'POST', {'session_id': session_id}, token=token)
    if status != 200:
      raise RuntimeError(f'end status={status}, payload={payload}')
    return f'session_id={session_id}'


def _admin_duration_code_optional(token_holder: dict[str, object], stamp: int) -> str:
    token = _require_token(token_holder)
    if not token_holder.get('is_admin'):
        return 'skipped: registered smoke user is not admin'
    code = f'SMOKE-{stamp}'
    status, payload = request_json('/api/admin/duration-codes', 'POST', {
        'code': code,
        'minutes': 1,
    }, token=token)
    if status == 404:
        redeem_status, redeem_payload = request_json(
            '/api/usage/code/redeem',
            'POST',
            {'code': code},
            token=token,
        )
        if redeem_status != 404:
            raise RuntimeError(
                f'duration code creation is hidden, but redeem status={redeem_status}, '
                f'payload={redeem_payload}'
            )
        return 'duration code management and redemption are disabled'
    if status != 200:
        raise RuntimeError(f'create code status={status}, payload={payload}')
    status, payload = request_json('/api/usage/code/redeem', 'POST', {'code': code}, token=token)
    if status != 200:
        raise RuntimeError(f'redeem status={status}, payload={payload}')
    if not isinstance(payload, dict) or payload.get('added_seconds') != 60:
        raise RuntimeError(f'unexpected redeem payload={payload}')
    return 'duration code created and redeemed'


def _assets_list(token_holder: dict[str, object]) -> str:
    token = _require_token(token_holder)
    status, payload = request_json('/api/assets', token=token)
    if status != 200:
        raise RuntimeError(f'status={status}, payload={payload}')
    if not isinstance(payload, list):
        raise RuntimeError(f'expected list, got {type(payload).__name__}')
    return f'{len(payload)} assets'


def _sample_script() -> str:
    return '\n'.join([
        '剧名：逆袭归来',
        '',
        '场景1：高级办公室',
        '林夏：三年前你们夺走的一切，今天我会一点一点拿回来。',
        '顾沉站在落地窗前，递出一枚旧玉佩。',
        '',
        '场景2：河边夜色',
        '顾沉：跟我走，真相不在这里。',
        '小舟停在岸边。',
    ])


def _script_analysis() -> str:
    status, payload = request_json('/api/script-analysis/analyze', 'POST', {'scriptText': _sample_script()})
    if status != 200:
        raise RuntimeError(f'status={status}, payload={payload}')
    if not isinstance(payload, dict):
        raise RuntimeError(f'expected dict, got {type(payload).__name__}')
    required = [
        'scriptTitle',
        'overallNarrativeAnalysis',
        'sceneListAnalysis',
        'characterImageAnalysis',
        'rhythmDesignAnalysis',
        'foreshadowLayout',
        'audioDesign',
        'visualSymbol',
        'extensibilitySuggestion',
    ]
    missing = [key for key in required if key not in payload]
    if missing:
        raise RuntimeError(f'missing fields: {missing}')
    scenes = payload.get('sceneListAnalysis')
    if not isinstance(scenes, list) or len(scenes) < 2:
        raise RuntimeError(f'expected at least 2 scenes, got {scenes}')
    return f"scenes={len(scenes)} title={payload.get('scriptTitle')}"


def _script_assets() -> str:
    status, payload = request_json('/api/script-assets/extract', 'POST', {'scriptText': _sample_script()})
    if status != 200:
        raise RuntimeError(f'status={status}, payload={payload}')
    if not isinstance(payload, dict) or not isinstance(payload.get('assetsList'), list):
        raise RuntimeError(f'expected assetsList, got {payload}')
    assets = payload['assetsList']
    types = {item.get('type') for item in assets if isinstance(item, dict)}
    if not {'role', 'scene', 'tool'}.issubset(types):
        raise RuntimeError(f'expected role/scene/tool assets, got types={types}, assets={assets}')
    names = {item.get('name') for item in assets if isinstance(item, dict)}
    if '剧名' in names:
        raise RuntimeError(f'title was incorrectly extracted as role: {assets}')
    return f'assets={len(assets)} types={sorted(types)}'


def _require_token(token_holder: dict[str, object]) -> str:
    token = token_holder.get('token')
    if not token:
        raise RuntimeError('missing token from auth checks')
    return str(token)


if __name__ == '__main__':
    raise SystemExit(main())
