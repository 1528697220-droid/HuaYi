import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { getMeApi, loginApi, registerApi, type UserDto } from '@/api/authApi';
import { clearHuayiProvider, syncHuayiProvider } from '@/features/huayi/huayiProvider';
import { applyLocalNickname } from '@/features/auth/localNickname';

const DEV_AUTH_BYPASS_ENABLED = import.meta.env.DEV && import.meta.env.VITE_DEV_SKIP_LOGIN === '1';

const authStorage = createJSONStorage(() => {
  const storage = window.localStorage;
  return {
    getItem: (name) => storage.getItem(name),
    setItem: (name, value) => {
      if (!DEV_AUTH_BYPASS_ENABLED) storage.setItem(name, value);
    },
    removeItem: (name) => {
      if (!DEV_AUTH_BYPASS_ENABLED) storage.removeItem(name);
    },
  };
});

interface AuthState {
  token: string | null;
  user: UserDto | null;
  isLoading: boolean;
  error: string | null;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, password: string, email: string, code: string, nickname?: string) => Promise<void>;
  loginAsDevUser: () => void;
  refreshMe: () => Promise<void>;
  logout: () => void;
  setUser: (user: UserDto | null) => void;
}

function getErrorMessage(error: unknown): string {
  const rawMessage = error instanceof Error ? error.message : String(error);
  const normalized = rawMessage.toLowerCase();

  if (
    normalized.includes('expired')
    || rawMessage.includes('过期')
    || rawMessage.includes('到期')
    || rawMessage.includes('失效')
  ) {
    return '卡密已到期，请重新兑换卡密';
  }

  if (
    normalized.includes('error sending request')
    || normalized.includes('failed to send request')
    || normalized.includes('failed to fetch')
    || normalized.includes('network')
    || normalized.includes('connection')
    || normalized.includes('timed out')
    || normalized.includes('timeout')
    || normalized.includes('dns')
    || normalized.includes('tls')
    || normalized.includes('ssl')
  ) {
    return '网络验证服务暂时无法连接，请检查网络后重试';
  }

  return rawMessage;
}

function suppressAutoLoginForCurrentSession(): void {
  try {
    window.sessionStorage.setItem('huayi:auth-auto-login-suppressed', '1');
  } catch {
    // ignore storage failures
  }
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      token: null,
      user: null,
      isLoading: false,
      error: null,

      login: async (username, password) => {
        set({ isLoading: true, error: null });
        try {
          const result = await loginApi({ username, password });
          if (get().user?.id !== result.user.id) clearHuayiProvider();
          set({ token: result.access_token, user: applyLocalNickname(result.user), isLoading: false });
          await syncHuayiProvider().catch(() => undefined);
        } catch (error) {
          set({ isLoading: false, error: getErrorMessage(error) });
          throw error;
        }
      },

      register: async (username, password, email, code, nickname) => {
        set({ isLoading: true, error: null });
        try {
          const result = await registerApi({
            username,
            password,
            email,
            code,
            ...(nickname?.trim() ? { nickname: nickname.trim() } : {}),
          });
          clearHuayiProvider();
          set({ token: result.access_token, user: applyLocalNickname(result.user), isLoading: false });
          await syncHuayiProvider().catch(() => undefined);
        } catch (error) {
          set({ isLoading: false, error: getErrorMessage(error) });
          throw error;
        }
      },

      loginAsDevUser: () => {
        if (!DEV_AUTH_BYPASS_ENABLED) return;
        set({
          token: 'dev-local-token',
          user: {
            id: 0,
            username: 'dev',
            nickname: '本地开发用户',
            remaining_seconds: 999 * 3600,
            is_admin: true,
          },
          error: null,
          isLoading: false,
        });
      },

      refreshMe: async () => {
        const token = get().token;
        if (!token) {
          set({ user: null });
          return;
        }
        if (token === 'dev-local-token') {
          return;
        }
        const user = await getMeApi(token);
        if (token !== get().token) return;
        set({ user: applyLocalNickname(user) });
        await syncHuayiProvider().catch(() => undefined);
      },

      logout: () => {
        suppressAutoLoginForCurrentSession();
        clearHuayiProvider();
        set({ token: null, user: null, error: null });
      },

      setUser: (user) => set({ user }),
    }),
    {
      name: 'suifeng-auth',
      partialize: (state) => ({ token: state.token, user: state.user }),
      merge: (persisted, current) => {
        const saved = persisted as Partial<AuthState> | undefined;
        const token = saved?.token;
        if (typeof token !== 'string' || !saved?.user || token === 'dev-local-token') return current;
        return { ...current, token, user: saved.user };
      },
      storage: authStorage,
    }
  )
);

if (DEV_AUTH_BYPASS_ENABLED && typeof window !== 'undefined') {
  useAuthStore.getState().loginAsDevUser();
}
