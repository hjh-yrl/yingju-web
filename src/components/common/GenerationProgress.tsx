/* v45(任务2): 生成进度展示组件——阶段文案 + 进度条 + 百分比 + 计数
   供剧本/资产/分镜生成弹框复用，保持弹框打开并展示实时进度 */
import React from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import { Progress } from '@/components/ui/progress';

export interface GenProgressState {
  phase: string; /* 当前阶段文案，如 "正在调用 LLM..." */
  done: number; /* 已完成数 */
  total: number; /* 总数 */
  percent: number; /* 0-100 */
  finished: boolean; /* 是否完成 */
  error?: string; /* 错误信息 */
}

export const GenerationProgress: React.FC<{ state: GenProgressState }> = ({ state }) => {
  const isError = !!state.error;
  return (
    <div
      className={
        'rounded-lg border p-4 ' +
        (isError ? 'border-destructive/40 bg-destructive/5' : 'border-primary/30 bg-primary/5')
      }
    >
      <div className="flex items-center gap-2">
        {!state.finished && !isError ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
        ) : isError ? (
          <AlertCircle className="h-4 w-4 shrink-0 text-destructive" />
        ) : null}
        <p className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{state.phase}</p>
        <span className="shrink-0 text-sm font-semibold text-primary">{state.percent}%</span>
      </div>
      <Progress value={state.percent} className="mt-3 h-2" />
      {state.total > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          已生成 <span className="font-medium text-foreground">{state.done}</span> / {state.total}
        </p>
      )}
      {isError ? (
        <div className="mt-2 max-h-32 overflow-auto rounded border border-destructive/30 bg-destructive/10 p-2">
          <p className="text-xs font-medium text-destructive">错误详情</p>
          <p className="mt-1 break-all whitespace-pre-wrap text-xs leading-relaxed text-destructive/90">
            {state.error}
          </p>
        </div>
      ) : null}
    </div>
  );
};