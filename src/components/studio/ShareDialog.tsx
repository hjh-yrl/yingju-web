/* [v274] 成片分享弹窗：生成 / 复制 / 关闭分享链接
 *
 * 交互原则（对齐本项目）：
 * - 点了立即生效：生成后**就地换成链接视图**，不弹成功提示；
 * - 复制用按钮文案变成「已复制」来表达，1.5s 后复原 —— 不用 toast；
 * - 「关闭分享」是不可逆的对外动作（对方立刻打不开），走确认。
 */
import { Check, Copy, ExternalLink, Link2, Loader2, Share2, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/services/api';
import type { ShareLinkDto } from '@/types';

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  projectId: string;
}

export function ShareDialog({ open, onOpenChange, projectId }: Props) {
  const [share, setShare] = useState<ShareLinkDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [expireDays, setExpireDays] = useState('7');
  const [confirmOff, setConfirmOff] = useState(false);

  const fullUrl = share ? `${window.location.origin}${share.url}` : '';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.projectShare(projectId);
      setShare(r.share);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '读取分享设置失败');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const create = async () => {
    setCreating(true);
    try {
      const s = await api.createProjectShare(projectId, undefined, Number(expireDays));
      setShare(s);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '生成分享链接失败');
    } finally {
      setCreating(false);
    }
  };

  const copy = async () => {
    if (!fullUrl) return;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error('浏览器不允许自动复制，请手动选中链接复制');
    }
  };

  const disable = async () => {
    if (!share) return;
    try {
      await api.disableShare(share.id);
      setShare({ ...share, enabled: false });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '关闭分享失败');
    } finally {
      setConfirmOff(false);
    }
  };

  const usable = !!share && share.enabled && !share.expired;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Share2 className="h-4 w-4 text-primary" /> 分享成片
            </DialogTitle>
          </DialogHeader>

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> 读取分享设置
            </div>
          ) : usable ? (
            <div className="space-y-3">
              <div>
                <Label className="text-xs text-muted-foreground">分享链接（拿到链接的人不用登录就能看）</Label>
                <div className="mt-1 flex items-center gap-2">
                  <input
                    readOnly
                    value={fullUrl}
                    data-testid="share-url"
                    onFocus={(e) => e.currentTarget.select()}
                    className="h-9 min-w-0 flex-1 rounded-md border border-border bg-muted/40 px-2 text-xs"
                  />
                  <Button size="sm" className="h-9 shrink-0" onClick={copy} data-testid="share-copy">
                    {copied ? <Check className="mr-1 h-3.5 w-3.5" /> : <Copy className="mr-1 h-3.5 w-3.5" />}
                    {copied ? '已复制' : '复制'}
                  </Button>
                  <Button variant="outline" size="sm" className="h-9 shrink-0" asChild>
                    <a href={share.url} target="_blank" rel="noreferrer" title="新窗口打开预览">
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </Button>
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground">
                已打开 {share.viewCount} 次
                {share.expiresAt ? ` · ${share.expiresAt} 自动失效` : ' · 永不过期'}
                {' · 分享页只展示成片，不暴露剧本和资产'}
              </p>
              <div className="flex justify-end">
                <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setConfirmOff(true)}>
                  <XCircle className="mr-1 h-3.5 w-3.5" /> 关闭分享
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                生成一条公开链接，对方不用注册就能播放和下载这个项目的全部成片。
              </p>
              <div className="flex items-end gap-2">
                <div>
                  <Label className="text-xs text-muted-foreground">有效期</Label>
                  <Select value={expireDays} onValueChange={setExpireDays}>
                    <SelectTrigger className="mt-1 h-9 w-[130px]" aria-label="分享有效期">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="1">1 天</SelectItem>
                      <SelectItem value="7">7 天</SelectItem>
                      <SelectItem value="30">30 天</SelectItem>
                      <SelectItem value="0">永久</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Button className="h-9" onClick={create} disabled={creating} data-testid="share-create">
                  {creating ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Link2 className="mr-1 h-3.5 w-3.5" />}
                  生成分享链接
                </Button>
              </div>
              {share && !share.enabled && (
                <p className="text-[11px] text-muted-foreground">之前的链接已关闭，重新生成会得到一条新链接。</p>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmOff} onOpenChange={setConfirmOff}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>关闭分享？</AlertDialogTitle>
            <AlertDialogDescription>
              关闭后这条链接会立刻失效，已经发出去的人也打不开。之后可以重新生成一条新链接。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={disable}>
              关闭分享
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
