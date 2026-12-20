import { useEffect, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { Loader2, LogIn, Minus, Square, UserPlus, X } from 'lucide-react';

import { UiButton, UiInput } from '@/components/ui';
import { sendEmailCodeApi } from '@/api/authApi';
import { useAuthStore } from '@/stores/authStore';

const LOGIN_PREFS_STORAGE_KEY = 'huayi:auth-login-prefs';
const AUTO_LOGIN_SUPPRESSED_SESSION_KEY = 'huayi:auth-auto-login-suppressed';

interface LoginPrefs {
  rememberLogin: boolean;
  username: string;
  password: string;
}

function readLoginPrefs(): LoginPrefs {
  try {
    const raw = window.localStorage.getItem(LOGIN_PREFS_STORAGE_KEY);
    if (!raw) {
      return { rememberLogin: false, username: '', password: '' };
    }
    const parsed = JSON.parse(raw) as Partial<LoginPrefs>;
    const legacyParsed = parsed as Partial<LoginPrefs> & { rememberMe?: boolean; autoLogin?: boolean };
    const rememberLogin = Boolean(parsed.rememberLogin || legacyParsed.rememberMe || legacyParsed.autoLogin);
    return {
      rememberLogin,
      username: typeof parsed.username === 'string' ? parsed.username : '',
      password: typeof parsed.password === 'string' ? parsed.password : '',
    };
  } catch {
    return { rememberLogin: false, username: '', password: '' };
  }
}

function writeLoginPrefs(prefs: LoginPrefs): void {
  try {
    if (!prefs.rememberLogin) {
      window.localStorage.removeItem(LOGIN_PREFS_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(LOGIN_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage failures
  }
}

export function AuthPage() {
  const initialLoginPrefs = readLoginPrefs();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState(initialLoginPrefs.username);
  const [password, setPassword] = useState(initialLoginPrefs.password);
  const [registrationPassword, setRegistrationPassword] = useState('');
  const [nickname, setNickname] = useState('');
  const [email, setEmail] = useState('');
  const [emailCode, setEmailCode] = useState('');
  const [sendingCode, setSendingCode] = useState(false);
  const [codeCooldown, setCodeCooldown] = useState(0);
  const [codeNotice, setCodeNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [rememberLogin, setRememberLogin] = useState(initialLoginPrefs.rememberLogin);
  const [autoLoginTried, setAutoLoginTried] = useState(false);
  const isLoading = useAuthStore((state) => state.isLoading);
  const error = useAuthStore((state) => state.error);
  const login = useAuthStore((state) => state.login);
  const register = useAuthStore((state) => state.register);

  const isRegister = mode === 'register';
  const isDesktop = isTauri();
  // 账号体系在 huayi-canvas.top（Done Hub）：用户名 3–12 位，或直接填写邮箱地址（≤64 字符）；密码 8–20 个字符。
  const trimmedUsername = username.trim();
  const looksLikeEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 64;
  const isLoginUsernameValid = trimmedUsername.length > 0 && trimmedUsername.length <= 64;
  const isRegisterUsernameValid = /^[\w.-]{3,12}$/.test(trimmedUsername) || looksLikeEmail(trimmedUsername);
  const isLoginPasswordValid = password.length > 0 && password.length <= 64;
  const isRegistrationPasswordValid = registrationPassword.length >= 8 && registrationPassword.length <= 20;
  const isNicknameValid = nickname.trim().length <= 20;
  const trimmedEmail = email.trim();
  const isEmailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail);
  // Done Hub 的邮箱验证码是 6 位小写十六进制（uuid 截取），可能包含 a-f 字母。
  const isEmailCodeValid = /^[0-9a-fA-F]{6}$/.test(emailCode.trim());

  useEffect(() => {
    if (codeCooldown <= 0) return;
    const timer = window.setTimeout(() => setCodeCooldown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [codeCooldown]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    if (mode !== 'login' || autoLoginTried || !rememberLogin || !username.trim() || !password) {
      return;
    }
    if (window.sessionStorage.getItem(AUTO_LOGIN_SUPPRESSED_SESSION_KEY) === '1') {
      return;
    }
    setAutoLoginTried(true);
    void login(username.trim(), password)
      .then(() => window.sessionStorage.removeItem(AUTO_LOGIN_SUPPRESSED_SESSION_KEY))
      .catch(() => undefined);
  }, [autoLoginTried, login, mode, password, rememberLogin, username]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isLoading) return;
    if (isRegister) {
      if (!isRegisterUsernameValid || !isRegistrationPasswordValid || !isNicknameValid || !isEmailValid || !isEmailCodeValid) return;
      await register(trimmedUsername, registrationPassword, trimmedEmail, emailCode.trim().toLowerCase(), nickname || undefined)
        .then(() => {
          setRegistrationPassword('');
          setEmailCode('');
        })
        .catch(() => undefined);
      return;
    }
    if (!isLoginUsernameValid || !isLoginPasswordValid) return;
    await login(trimmedUsername, password)
      .then(() => {
        window.sessionStorage.removeItem(AUTO_LOGIN_SUPPRESSED_SESSION_KEY);
        writeLoginPrefs({
          rememberLogin,
          username: trimmedUsername,
          password,
        });
      })
      .catch(() => undefined);
  };

  const switchMode = (nextMode: 'login' | 'register') => {
    setMode(nextMode);
    setRegistrationPassword('');
    setEmailCode('');
    setCodeNotice(null);
  };

  const handleSendCode = async () => {
    if (sendingCode || codeCooldown > 0) return;
    if (!isEmailValid) {
      setCodeNotice({ type: 'error', text: '请输入有效的邮箱地址' });
      return;
    }
    setSendingCode(true);
    setCodeNotice(null);
    try {
      const result = await sendEmailCodeApi(trimmedEmail);
      setCodeNotice({ type: 'ok', text: result.message || '验证码已发送，请查收邮箱' });
      setCodeCooldown(60);
    } catch (err) {
      const message = err instanceof Error ? err.message : '验证码发送失败，请稍后重试';
      setCodeNotice({ type: 'error', text: message });
    } finally {
      setSendingCode(false);
    }
  };

  const handleRememberMeChange = (checked: boolean) => {
    setRememberLogin(checked);
    if (!checked) {
      writeLoginPrefs({ rememberLogin: false, username: '', password: '' });
    }
  };

  const handleMinimize = async () => {
    if (!isDesktop) return;
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().minimize();
  };

  const handleMaximize = async () => {
    if (!isDesktop) return;
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const appWindow = getCurrentWindow();
    if (await appWindow.isMaximized()) {
      await appWindow.unmaximize();
    } else {
      await appWindow.maximize();
    }
  };

  const handleClose = async () => {
    if (!isDesktop) return;
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().close();
  };

  const handleDragStart = async (event: React.MouseEvent) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('button') || target?.closest('input')) return;
    if (!isDesktop) return;
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await getCurrentWindow().startDragging();
  };

  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-[#080809] px-4 text-white">
      <div className="absolute left-0 right-0 top-0 z-20 flex h-11 select-none items-center justify-between bg-[#080809] px-3" onMouseDown={handleDragStart}>
        <div className="flex items-center gap-2 pl-1">
          <img src="/app-icon.png" alt="" className="h-7 w-7 rounded-lg object-contain" draggable={false} />
          <span className="text-sm font-semibold text-white/88">华艺画布</span>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" onMouseDown={(event) => event.stopPropagation()} onClick={() => void handleMinimize()} className="flex h-8 w-8 items-center justify-center rounded-lg text-white/45 transition-colors hover:bg-white/10 hover:text-white" title="最小化" aria-label="最小化"><Minus className="h-4 w-4" /></button>
          <button type="button" onMouseDown={(event) => event.stopPropagation()} onClick={() => void handleMaximize()} className="flex h-8 w-8 items-center justify-center rounded-lg text-white/45 transition-colors hover:bg-white/10 hover:text-white" title="最大化" aria-label="最大化"><Square className="h-3.5 w-3.5" strokeWidth={1.9} /></button>
          <button type="button" onMouseDown={(event) => event.stopPropagation()} onClick={() => void handleClose()} className="flex h-8 w-8 items-center justify-center rounded-lg text-white/45 transition-colors hover:bg-red-500 hover:text-white" title="关闭" aria-label="关闭"><X className="h-4 w-4" /></button>
        </div>
      </div>
      <div className="pointer-events-none absolute inset-0 opacity-60">
        <div className="absolute left-[18%] top-[18%] h-56 w-56 rounded-full bg-accent/14 blur-3xl" />
        <div className="absolute bottom-[12%] right-[18%] h-64 w-64 rounded-full bg-purple-500/10 blur-3xl" />
        <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,0.018)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.018)_1px,transparent_1px)] bg-[size:32px_32px]" />
      </div>
      <form onSubmit={handleSubmit} className={'relative flex w-full max-w-[360px] flex-col rounded-2xl border border-white/10 bg-[#14151a]/92 p-5 shadow-[0_24px_80px_rgba(0,0,0,0.62)] backdrop-blur-2xl ' + (isRegister ? 'h-[min(590px,calc(100vh-84px))]' : 'h-[min(460px,calc(100vh-84px))]')}>
        <div className="mb-4 grid shrink-0 grid-cols-2 rounded-xl border border-white/10 bg-black/22 p-1">
          {([
            ['login', '登录'],
            ['register', '注册'],
          ] as const).map(([nextMode, label]) => (
            <button key={nextMode} type="button" disabled={isLoading} onClick={() => switchMode(nextMode)} className={'rounded-lg px-2 py-1.5 text-xs transition-colors ' + (mode === nextMode ? 'bg-white text-black' : 'text-white/45 hover:bg-white/[0.06] hover:text-white')}>
              {label}
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <div className="space-y-3">
            <label className="block text-[11px] text-white/48">用户名<UiInput value={username} onChange={(event) => {
              const value = event.target.value;
              const previous = username.trim();
              setUsername(value);
              if (!isRegister) return;
              const next = value.trim();
              if (looksLikeEmail(next)) {
                setEmail((prev) => (prev === '' || prev === previous ? next : prev));
              } else if (previous && email === previous) {
                setEmail('');
              }
            }} autoComplete="username" maxLength={64} placeholder={isRegister ? '3-12位用户名，或直接填写邮箱' : '用户名或邮箱'} className="mt-1 h-8 rounded-lg border-white/10 bg-white/[0.055] text-xs text-white placeholder:text-white/25" /></label>
            {isRegister ? (
              <>
                <label className="block text-[11px] text-white/48">昵称（可选）<UiInput value={nickname} onChange={(event) => setNickname(event.target.value)} maxLength={20} placeholder="显示名称" className="mt-1 h-8 rounded-lg border-white/10 bg-white/[0.055] text-xs text-white placeholder:text-white/25" /></label>
                <label className="block text-[11px] text-white/48">邮箱<UiInput value={email} onChange={(event) => setEmail(event.target.value)} type="email" autoComplete="email" maxLength={254} placeholder="name@example.com（用于找回密码）" className="mt-1 h-8 rounded-lg border-white/10 bg-white/[0.055] text-xs text-white placeholder:text-white/25" /></label>
                <label className="block text-[11px] text-white/48">邮箱验证码
                  <div className="mt-1 flex items-center gap-2">
                    <UiInput value={emailCode} onChange={(event) => setEmailCode(event.target.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 6).toLowerCase())} autoComplete="one-time-code" maxLength={6} placeholder="6 位验证码（含字母）" className="h-8 min-w-0 flex-1 rounded-lg border-white/10 bg-white/[0.055] text-xs text-white placeholder:text-white/25" />
                    <button type="button" disabled={sendingCode || codeCooldown > 0 || !isEmailValid} onClick={() => void handleSendCode()} className="h-8 shrink-0 rounded-lg border border-white/10 bg-white/[0.07] px-2.5 text-[11px] font-semibold text-white/80 transition-colors hover:bg-white/[0.12] hover:text-white disabled:cursor-not-allowed disabled:opacity-45">
                      {sendingCode ? '发送中…' : codeCooldown > 0 ? `${codeCooldown}s 后重发` : '发送验证码'}
                    </button>
                  </div>
                </label>
                {codeNotice ? <div className={'rounded-lg border px-3 py-1.5 text-[11px] leading-relaxed ' + (codeNotice.type === 'ok' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-red-500/30 bg-red-500/10 text-red-200')}>{codeNotice.text}</div> : null}
              </>
            ) : null}
            <label className="block text-[11px] text-white/48">密码<UiInput value={isRegister ? registrationPassword : password} onChange={(event) => (isRegister ? setRegistrationPassword(event.target.value) : setPassword(event.target.value))} type="password" autoComplete={isRegister ? 'new-password' : 'current-password'} placeholder={isRegister ? '8-20 位字符' : '密码'} maxLength={20} className="mt-1 h-8 rounded-lg border-white/10 bg-white/[0.055] text-xs text-white placeholder:text-white/25" /></label>
            {mode === 'login' ? <div className="flex items-center pt-1 text-xs text-white/50"><label className="inline-flex cursor-pointer items-center gap-2 transition-colors hover:text-white/75"><input type="checkbox" checked={rememberLogin} onChange={(event) => handleRememberMeChange(event.target.checked)} className="h-3.5 w-3.5 accent-blue-500" /><span>记住登录</span><span className="text-white/34">（仅保存在本机）</span></label></div> : null}
            {error ? <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">{error}</div> : null}
          </div>
        </div>
        <div className="mt-4 shrink-0">
          <UiButton type="submit" variant="primary" disabled={isLoading || !trimmedUsername || (isRegister ? (!isRegisterUsernameValid || !isRegistrationPasswordValid || !isNicknameValid || !isEmailValid || !isEmailCodeValid) : !isLoginPasswordValid)} className="h-9 w-full rounded-xl bg-white text-xs font-semibold text-black hover:bg-white/88">
            {isLoading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {isRegister ? <UserPlus className="mr-2 h-4 w-4" /> : <LogIn className="mr-2 h-4 w-4" />}
            {isRegister ? '注册并进入' : '登录'}
          </UiButton>
        </div>
      </form>
    </div>
  );
}
