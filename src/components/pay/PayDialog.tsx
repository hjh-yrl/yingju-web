import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import QRCodeDataUrl from '@/components/ui/qrcodedataurl';
import { useApp } from '@/contexts/AppContext';
import type { PayCreateResult } from '@/types';

/**
 * [v293] 支付弹窗：建单 → 展示二维码/跳转 → 轮询到账。
 *
 * <p>几个刻意的做法：
 * <ul>
 *   <li><b>不弹 toast</b>：错误、等待、成功全部在弹窗内显示（项目约定：不用弹窗式反馈）。</li>
 *   <li><b>轮询不靠回调</b>：后端的 /pay/status 会主动查平台，前端只管问自己的后端，
 *       不需要知道支付平台的存在。</li>
 *   <li><b>关闭即停</b>：关弹窗立刻清掉定时器，避免用户关了页面还在后台打接口。</li>
 * </ul>
 */
interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** 建单参数：packageId（买套餐）或 money（自定义金额），二选一 */
  payload: { packageId?: string; money?: number } | null;
  onPaid?: () => void;
}

type Phase = 'creating' | 'waiting' | 'paid' | 'error';

const POLL_INTERVAL_MS = 2500;
/** 最多轮询 100 次 ≈ 4 分钟，之后提示重新获取（订单本身 30 分钟过期） */
const MAX_POLLS = 100;

export const PayDialog: React.FC<Props> = ({ open, onOpenChange, payload, onPaid }) => {
  const { createPay, payStatus, refreshAfterPay } = useApp();

  const [phase, setPhase] = useState<Phase>('creating');
  const [session, setSession] = useState<PayCreateResult | null>(null);
  const [err, setErr] = useState('');
  const [polls, setPolls] = useState(0);

  /* React 18 StrictMode 下 effect 会跑两遍，不加这个守卫会建出两笔订单 */
  const creatingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const start = useCallback(async () => {
    if (!payload || creatingRef.current) return;
    creatingRef.current = true;
    setPhase('creating');
    setErr('');
    setSession(null);
    setPolls(0);
    try {
      const r = await createPay(payload);
      setSession(r);
      setPhase('waiting');
      if ((r.payType === 'jump' || r.payType === 'html') && r.payInfo) {
        window.open(r.payInfo, '_blank', 'noopener');
      }
    } catch (e) {
      setPhase('error');
      setErr(e instanceof Error ? e.message : '发起支付失败');
    } finally {
      creatingRef.current = false;
    }
  }, [createPay, payload]);

  /* 打开即建单；关闭时停轮询并清状态 */
  useEffect(() => {
    if (!open) {
      stopPolling();
      return;
    }
    void start();
    return stopPolling;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, payload?.packageId, payload?.money]);

  /* 轮询 */
  useEffect(() => {
    if (!open || phase !== 'waiting' || !session) return;
    stopPolling();
    timerRef.current = setInterval(async () => {
      try {
        const s = await payStatus(session.outTradeNo);
        if (s.status === 'paid') {
          stopPolling();
          setPhase('paid');
          await refreshAfterPay();
          onPaid?.();
        } else if (s.status === 'closed' || s.status === 'refunded') {
          stopPolling();
          setPhase('error');
          setErr(s.status === 'closed' ? '订单已关闭，请重新发起支付' : '订单已退款');
        } else {
          setPolls((n) => {
            const next = n + 1;
            if (next >= MAX_POLLS) {
              stopPolling();
              setPhase('error');
              setErr('二维码可能已过期，请重新获取');
            }
            return next;
          });
        }
      } catch {
        /* 单次轮询失败不打断：网络抖动很常见，下一轮继续 */
      }
    }, POLL_INTERVAL_MS);
    return stopPolling;
  }, [open, phase, session, payStatus, refreshAfterPay, onPaid, stopPolling]);

  const money = session ? `¥${Number(session.amount).toFixed(2)}` : '';
  const credits = session ? session.credits.toLocaleString() : '';

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) stopPolling(); onOpenChange(v); }}>
      <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {phase === 'paid' ? '支付成功' : phase === 'error' ? '支付未完成' : '扫码支付'}
          </DialogTitle>
          <DialogDescription>
            {phase === 'paid'
              ? `已到账 ${credits} 积分`
              : session
                ? `${money} · 到账 ${credits} 积分`
                : '正在创建订单…'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col items-center gap-3 py-2">
          {phase === 'creating' && (
            <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> 正在创建订单…
            </div>
          )}

          {phase === 'waiting' && (
            <>
              {session?.payType === 'qrcode' && session.payInfo ? (
                <div className="rounded-md border border-border bg-white p-2">
                  <QRCodeDataUrl text={session.payInfo} width={240} />
                </div>
              ) : (
                <div className="flex h-60 w-60 items-center justify-center rounded-md border border-dashed border-border text-xs text-muted-foreground text-center px-4">
                  {session?.payType === 'jump'
                    ? '已在新窗口打开支付页；若被浏览器拦截，请点下方链接'
                    : '正在准备支付页面…'}
                </div>
              )}
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 className="h-3 w-3 animate-spin" /> 等待支付完成，付完自动到账
              </div>
              <div className="flex items-center gap-3">
                {session?.payInfo && session.payType !== 'qrcode' && (
                  <a
                    href={session.payInfo}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
                  >
                    <ExternalLink className="h-3 w-3" /> 打开支付页
                  </a>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    if (!session) return;
                    try {
                      const s = await payStatus(session.outTradeNo);
                      if (s.status === 'paid') {
                        stopPolling();
                        setPhase('paid');
                        await refreshAfterPay();
                        onPaid?.();
                      }
                    } catch { /* 忽略，继续轮询 */ }
                  }}
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                >
                  <RefreshCw className="h-3 w-3" /> 我已支付，刷新状态
                </button>
              </div>
            </>
          )}

          {phase === 'paid' && (
            <div className="flex flex-col items-center gap-2 py-8">
              <CheckCircle2 className="h-12 w-12 text-success" />
              <div className="text-sm font-medium">已到账 {credits} 积分</div>
              <div className="text-xs text-muted-foreground">余额与流水已同步</div>
            </div>
          )}

          {phase === 'error' && (
            <div className="w-full space-y-3 py-4">
              <p className="text-sm text-destructive text-center break-words">{err || '支付未完成'}</p>
              <Button variant="outline" className="w-full" onClick={() => void start()}>
                重新获取
              </Button>
            </div>
          )}
        </div>

        {phase === 'paid' && (
          <Button className="w-full" onClick={() => onOpenChange(false)}>完成</Button>
        )}
        {phase === 'waiting' && (
          <Button variant="ghost" className="w-full" onClick={() => onOpenChange(false)}>
            稍后支付
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
};
