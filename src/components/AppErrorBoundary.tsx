import { Component, type ErrorInfo, type ReactNode } from 'react';

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  error: Error | null;
  copied: boolean;
}

/**
 * 顶层错误边界。
 * 窗口是无边框 + 深色背景，一旦渲染期抛错而没人接住，React 会卸载整棵树，
 * 用户看到的只有一块纯黑窗口。这里把错误显式渲染出来，避免"黑屏"无法自查。
 */
export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { error: null, copied: false };

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[AppErrorBoundary] render crashed', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleCopy = async () => {
    const { error } = this.state;
    const text = error ? `${error.name}: ${error.message}\n${error.stack ?? ''}` : '';
    try {
      await navigator.clipboard.writeText(text);
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 1500);
    } catch {
      // 剪贴板不可用时忽略
    }
  };

  render() {
    const { error, copied } = this.state;
    if (!error) {
      return this.props.children;
    }

    return (
      <div className="flex h-full w-full items-center justify-center bg-[#0f0f0f] px-6 text-[#f5f5f7]">
        <div className="w-full max-w-[560px] rounded-2xl border border-white/10 bg-[#17171c] p-6 text-center shadow-[0_24px_80px_rgba(0,0,0,0.55)]">
          <div className="text-[15px] font-semibold">界面渲染出错</div>
          <p className="mt-2 text-xs text-white/45">
            已拦截异常，避免窗口变成黑屏。可以重新加载继续，或把下面的信息发给开发者。
          </p>
          <pre className="mt-4 max-h-[180px] overflow-auto whitespace-pre-wrap break-all rounded-xl border border-white/10 bg-black/40 p-3 text-left text-[11px] leading-relaxed text-red-300/90">
            {error.name}: {error.message}
            {error.stack ? `\n${error.stack}` : ''}
          </pre>
          <div className="mt-4 flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={this.handleReload}
              className="rounded-lg bg-[#6558d3] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#7468e0]"
            >
              重新加载
            </button>
            <button
              type="button"
              onClick={this.handleCopy}
              className="rounded-lg border border-white/12 px-4 py-2 text-xs font-semibold text-white/70 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              {copied ? '已复制' : '复制错误信息'}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
