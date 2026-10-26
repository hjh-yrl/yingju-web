/* v44(任务1): 全局错误边界——单个页面渲染崩溃不影响整个 app，且绝不触发登出
   v45(任务1): componentDidCatch 加 debug 日志；兜底 UI 增加"重新登录"入口便于恢复 */
import React from 'react';
import { AlertTriangle, LogIn, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface State {
  hasError: boolean;
  message?: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message };
  }

  componentDidCatch(error: Error, info: unknown) {
    console.error('[ErrorBoundary] 页面渲染崩溃（已隔离，不影响登录态）', error, info);
  }

  handleReset = () => {
    this.setState({ hasError: false, message: undefined });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[60vh] w-full flex-col items-center justify-center gap-4 p-8 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <AlertTriangle className="h-7 w-7" />
          </div>
          <div className="space-y-1">
            <p className="text-base font-semibold text-foreground">页面出了点问题</p>
            <p className="max-w-md text-pretty text-xs text-muted-foreground">
              页面渲染时发生异常，但你的登录状态与数据均不受影响。可重试、刷新页面或重新登录继续操作。
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button onClick={() => window.location.reload()}>
              <RefreshCw className="mr-1 h-4 w-4" />刷新页面
            </Button>
            <Button variant="outline" onClick={() => { localStorage.removeItem('yingju_token'); window.location.href = '/login'; }}>
              <LogIn className="mr-1 h-4 w-4" />重新登录
            </Button>
            <Button variant="ghost" onClick={this.handleReset}>重试</Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
