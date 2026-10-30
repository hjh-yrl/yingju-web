/* [v274] 剧本 / 分镜 版本历史：一个按钮 + 一个下拉列表，不占工具栏宽度
 *
 * 设计取舍（对齐项目交互原则）：
 * - 点了立即生效：存档、回滚都不弹成功提示 —— 列表里多出一行 / 内容变回去，本身就是反馈。
 * - 回滚**不加二次确认**：服务端回滚前会自动存一条 source=rollback 的可逆点，
 *   所以「回滚」永远能再回滚回去，不属于不可逆操作。
 * - 删除版本**要确认**：快照删了就真没了（且不受自动裁剪保护）。
 * - 列表里不展示 snapshot 正文（单条 100KB~400KB），想看内容就是回滚它。
 */
import { History, Loader2, RotateCcw, Save, Trash2 } from 'lucide-react';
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
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { api } from '@/services/api';
import type { VersionDto, VersionKind, VersionSource } from '@/types';

/** 版本来源的中文标签 + 颜色：让用户一眼看出「这条是导入前自动存的」还是「我自己存的」 */
const SOURCE_LABEL: Record<string, { text: string; cls: string }> = {
  manual: { text: '手动存档', cls: 'border-primary/50 text-primary' },
  generate: { text: '生成前', cls: '' },
  rewrite: { text: '重写前', cls: '' },
  import: { text: '导入前', cls: '' },
  rollback: { text: '回滚前', cls: 'border-amber-500/50 text-amber-600 dark:text-amber-400' },
};

function sourceBadge(source: VersionSource) {
  const meta = SOURCE_LABEL[source] ?? { text: source, cls: '' };
  return (
    <Badge variant="outline" className={`shrink-0 px-1.5 py-0 text-[10px] font-normal ${meta.cls}`}>
      {meta.text}
    </Badge>
  );
}

interface Props {
  projectId: string;
  kind: VersionKind;
  /** 回滚成功后触发：调用方重新拉一遍剧本/分镜，让编辑器显示回滚后的内容 */
  onRestored?: () => void;
  /** 不传则打开面板时自己查一次项目权限 —— 只读成员不该看到「存一版/回滚」 */
  canEdit?: boolean;
}

export function VersionHistoryButton({ projectId, kind, onRestored, canEdit }: Props) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<VersionDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<VersionDto | null>(null);
  /* 权限未由调用方给出时自己查一次（打开面板才查，不占首屏请求） */
  const [allowed, setAllowed] = useState<boolean>(canEdit ?? true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await api.versions(projectId, kind);
      setList(resp.versions ?? []);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '版本列表加载失败');
    } finally {
      setLoading(false);
    }
  }, [projectId, kind]);

  /* 每次打开都重新拉：版本可能被别人的生成/导入改动过，缓存会看到过期列表 */
  useEffect(() => {
    if (!open) return;
    void load();
    if (canEdit === undefined) {
      void api
        .projectAccess(projectId)
        .then((a) => setAllowed(a.canEdit))
        /* 查权限失败就按「能编辑」处理：真没权限时服务端会 403 并给出原因，比这里静默禁用更好排查 */
        .catch(() => setAllowed(true));
    }
  }, [open, load, canEdit, projectId]);

  const archive = async () => {
    setBusy('archive');
    try {
      await api.createVersion(projectId, kind);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '存档失败');
    } finally {
      setBusy(null);
    }
  };

  const rollback = async (v: VersionDto) => {
    setBusy(v.id);
    try {
      await api.rollbackVersion(v.id);
      await load();
      onRestored?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '回滚失败');
    } finally {
      setBusy(null);
    }
  };

  const remove = async (v: VersionDto) => {
    setBusy(v.id);
    try {
      await api.deleteVersion(v.id);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除失败');
    } finally {
      setBusy(null);
    }
  };

  const label = kind === 'script' ? '剧本版本' : '分镜版本';

  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" title={`${label}历史`}>
            <History className="h-3.5 w-3.5 mr-1" /> 版本
          </Button>
        </DropdownMenuTrigger>
        {/* w-[380px]：够放下「v3 · 3 集 12 幕 64 条对白 · 10-29 10:12」不换行 */}
        <DropdownMenuContent align="end" className="w-[380px] p-0">
          <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
            <span className="text-xs font-medium text-muted-foreground">{label}历史</span>
            {allowed && (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={archive}
                disabled={busy === 'archive'}
              >
                {busy === 'archive' ? (
                  <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5 mr-1" />
                )}
                存一版
              </Button>
            )}
          </div>

          <div className="max-h-[320px] overflow-y-auto">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> 加载中
              </div>
            ) : list.length === 0 ? (
              <p className="px-3 py-8 text-center text-xs leading-relaxed text-muted-foreground">
                还没有版本。点「存一版」把当前{kind === 'script' ? '剧本' : '分镜'}存下来，
                <br />
                之后随时可以回滚到这一版。
              </p>
            ) : (
              list.map((v) => (
                <div
                  key={v.id}
                  data-testid="version-row"
                  data-version-no={v.versionNo}
                  data-version-source={v.source}
                  className="group flex items-center gap-2 border-b border-border/60 px-3 py-2 last:border-b-0 hover:bg-muted/40"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="shrink-0 text-xs font-semibold tabular-nums">v{v.versionNo}</span>
                      {sourceBadge(v.source)}
                      <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">
                        {v.createdAt.slice(5, 16)}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-xs text-muted-foreground" title={v.summary}>
                      {v.summary}
                    </div>
                  </div>
                  {allowed && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        data-testid="version-rollback"
                        title={`回滚到 v${v.versionNo}（回滚前会自动存一版当前内容，可再回滚回来）`}
                        aria-label={`回滚到 v${v.versionNo}`}
                        disabled={busy !== null}
                        onClick={() => rollback(v)}
                      >
                        {busy === v.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3.5 w-3.5" />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-muted-foreground hover:text-destructive"
                        title="删除这一版"
                        aria-label={`删除 v${v.versionNo}`}
                        disabled={busy !== null}
                        onClick={() => setPendingDelete(v)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>

      {/* 删除确认放在下拉外面：下拉关闭时会连带卸载内部节点，弹窗会被一起干掉 */}
      <AlertDialog open={!!pendingDelete} onOpenChange={(o) => !o && setPendingDelete(null)}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>删除 v{pendingDelete?.versionNo}？</AlertDialogTitle>
            <AlertDialogDescription>
              删除后这一版快照不可恢复（{pendingDelete?.summary}）。当前内容不受影响。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                if (pendingDelete) void remove(pendingDelete);
                setPendingDelete(null);
              }}
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
