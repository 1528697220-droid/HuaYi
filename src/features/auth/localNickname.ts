const LOCAL_NICKNAME_STORAGE_KEY = 'huayi:auth-local-nicknames';

type LocalNicknameMap = Record<string, string>;

function readNicknameMap(): LocalNicknameMap {
  try {
    const raw = window.localStorage.getItem(LOCAL_NICKNAME_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>)
        .filter((entry): entry is [string, string] =>
          typeof entry[0] === 'string' && typeof entry[1] === 'string'
        )
    );
  } catch {
    return {};
  }
}

function writeNicknameMap(map: LocalNicknameMap): void {
  try {
    window.localStorage.setItem(LOCAL_NICKNAME_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage failures
  }
}

export function getLocalNickname(username?: string | null): string {
  const key = username?.trim();
  if (!key) return '';
  return readNicknameMap()[key]?.trim() ?? '';
}

export function setLocalNickname(username: string, nickname: string): string {
  const key = username.trim();
  const nextNickname = nickname.trim();
  if (!key) return '';
  const map = readNicknameMap();
  if (nextNickname) {
    map[key] = nextNickname;
  } else {
    delete map[key];
  }
  writeNicknameMap(map);
  return nextNickname;
}

export function applyLocalNickname<T extends { username: string; nickname: string | null }>(
  user: T
): T {
  const localNickname = getLocalNickname(user.username);
  const serverNickname = typeof user.nickname === 'string' ? user.nickname.trim() : '';
  return {
    ...user,
    nickname: serverNickname || localNickname || null,
  };
}
