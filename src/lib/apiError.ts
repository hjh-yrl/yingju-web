/* v43(任务2): 上游 429 限流错误的统一识别与友好提示 */
import { toast } from 'sonner';
import { ApiError } from '@/services/api';

/** 判断错误是否为上游渠道繁忙（429） */
export function isUpstreamLimited(e: unknown): e is ApiError {
  return e instanceof ApiError && e.code === 'UPSTREAM_RATE_LIMITED';
}

/**
 * 弹出"上游渠道繁忙"友好提示，并提供「稍后重试」按钮。
 * - retryAfter: 后端从 Retry-After 头解析的建议等待秒数
 * - onRetry: 用户点击「稍后重试」时的回调
 */
export function toastUpstreamLimited(retryAfter: number | undefined, onRetry?: () => void): void {
  const wait = retryAfter && retryAfter > 0 ? retryAfter : 30;
  toast.error(`上游渠道繁忙，预计 ${wait}s 后可重试`, {
    duration: 6000,
    action: onRetry
      ? { label: '稍后重试', onClick: onRetry }
      : undefined,
  });
}

/**
 * 统一处理生成类接口的异常：上游繁忙走友好提示，其余走通用错误。
 * 返回 true 表示已处理（上游繁忙），false 表示未处理（调用方应继续走通用错误提示）。
 */
export function handleGenerateError(e: unknown, fallbackMsg: string, onRetry?: () => void): boolean {
  if (isUpstreamLimited(e)) {
    toastUpstreamLimited((e as ApiError).retryAfter, onRetry);
    return true;
  }
  /* v44: 请求被取消（切页面/AbortController）静默忽略，不弹提示 */
  if (isAbortError(e)) return false;
  toast.error(e instanceof Error ? e.message : fallbackMsg);
  return false;
}

/* v44(任务1): 判断是否为请求被取消（AbortController），用于在 catch 中静默忽略 */
export function isAbortError(e: unknown): boolean {
  return e instanceof ApiError && e.code === 'ABORTED';
}