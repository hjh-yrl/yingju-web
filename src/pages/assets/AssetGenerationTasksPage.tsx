/* v38(任务2): 资产生成任务总览页 —— 列出所有自动资产生成任务（进行中/已完成/失败）
   v39(P0 修复): ①轮询改为页面可见时才进行（Visibility API），切后台暂停防 429 放大
   ②进行中任务可取消；③失败任务展示上次错误原因；④新增 canceled 已取消状态 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowLeft, Ban, CheckCircle2, ChevronDown, ChevronRight, Clock3, Loader2, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { toast } from 'sonner';
import { api } from '@/services/api';
import { cn } from '@/lib/utils';

type TaskItem = { id: string; kind: string; name: string; status: string; imageUrl: string; error: string };
type Task = {
  id: string; projectId: string; status: string; total: number; done: number; failed: number;
  credits: number; modelCode: string; modelName: string; assetTypes: string; error: string;
  createdAt: string; updatedAt: string;
};

const STATUS_META: Record<string, { label: string; cls: string }> = {
  running: { label: '进行中', cls: 'bg-primary/15 text-primary' },
  done: { label: '已完成', cls: 'bg-success/15 text-success' },
  failed: { label: '失败', cls: 'bg-destructive/15 text-destructive' },
  canceled: { label: '已取消', cls: 'bg-muted text-muted-foreground' }, /* v39 */
};

export const AssetGenerationTasksPage: React.FC = () => {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [itemsMap, setItemsMap] = useState<Record<string, TaskItem[]>>({});
  const [canceling, setCanceling] = useState<Set<string>>(new Set());
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await api.listAssetGenerationTasks();
      setTasks(r.tasks);
      /* 自动展开进行中的任务 */
      setExpanded((prev) => {
        const n = new Set(prev);
        for (const t of r.tasks) if (t.status === 'running') n.add(t.id);
        return n;
      });
    } catch { /* 静默 */ }
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  /* v39(P0): 有进行中任务 且 页面可见 才轮询（切后台暂停，降低服务端压力） */
  useEffect(() => {
    const hasRunning = tasks.some((t) => t.status === 'running');
    const start = () => { if (!pollRef.current) pollRef.current = setInterval(() => { void load(); }, 5000); };
    const stop = () => { if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; } };
    if (!hasRunning) { stop(); return; }
    if (document.visibilityState === 'visible') start();
    const onVis = () => { if (document.visibilityState === 'visible') { void load(); start(); } else stop(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); stop(); };
  }, [tasks, load]);

  /* v39: 取消进行中的任务 */
  const cancelTask = useCallback(async (id: string) => {
    setCanceling((prev) => new Set(prev).add(id));
    try {
      await api.cancelAssetGenerationTask(id);
      toast.success('任务已取消，未开始的项不再执行');
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '取消失败');
    } finally {
      setCanceling((prev) => { const n = new Set(prev); n.delete(id); return n; });
    }
  }, [load]);

  const toggle = async (id: string) => {
    setExpanded((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
    if (!itemsMap[id]) {
      try {
        const r = await api.getAssetsBatchTask(id);
        setItemsMap((prev) => ({ ...prev, [id]: r.task.assets }));
      } catch { /* 忽略 */ }
    }
  };

  const fmtTime = (s: string) => {
    const d = new Date(s);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="icon" asChild className="shrink-0"><Link to="/assets"><ArrowLeft className="h-4 w-4" /></Link></Button>
            <h1 className="text-2xl font-bold text-balance">资产生成任务</h1>
          </div>
          <p className="text-sm text-muted-foreground mt-1 ml-10">查看自动资产生成任务进度、扣费与明细</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => { setLoading(true); void load(); }} className="shrink-0">
          <RefreshCw className={cn('h-4 w-4 mr-2', loading && 'animate-spin')} />刷新
        </Button>
      </div>

      {loading && tasks.length === 0 ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin mr-2" />加载中…</div>
      ) : tasks.length === 0 ? (
        <Card><CardContent className="py-16 text-center text-sm text-muted-foreground">暂无资产生成任务，可在资产库点击「自动生成」创建</CardContent></Card>
      ) : (
        <div className="space-y-3">
          {tasks.map((t) => {
            const meta = STATUS_META[t.status] ?? { label: t.status, cls: 'bg-muted text-muted-foreground' };
            const finished = t.done + t.failed;
            const items = itemsMap[t.id] ?? [];
            const open = expanded.has(t.id);
            return (
              <Card key={t.id} className="shadow-card">
                <CardContent className="p-4">
                  {/* v39(P0): 取消按钮放卡片右上角，不触发展开（stopPropagation） */}
                  <button type="button" className="w-full text-left" onClick={() => void toggle(t.id)}>
                  <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge className={cn('border-0 text-xs', meta.cls)}>{meta.label}</Badge>
                          <span className="text-sm font-medium truncate">{t.modelName || t.modelCode || '默认模型'}</span>
                          {t.status === 'running' && <Loader2 className="h-3.5 w-3.5 animate-spin text-primary shrink-0" />}
                        </div>
                        <div className="flex items-center gap-3 mt-2 text-xs text-muted-foreground flex-wrap">
                          <span>进度 {t.done}/{t.total}{t.failed ? ` · 失败 ${t.failed}` : ''}</span>
                          <span>扣费 {t.credits} 积分</span>
                          {/* [v230] 反推任务复用本页数据源（asset_types='reverse_look' 哨兵）：
                              这里把哨兵翻成人话，避免页面上直接露出 'reverse_look' 这种内部码 */}
                          <span>类型 {t.assetTypes === 'reverse_look' ? '造型反推' : (t.assetTypes || '全部')}</span>
                          <span>{fmtTime(t.createdAt)}</span>
                        </div>
                        {t.status !== 'running' && (
                          <Progress value={t.total ? Math.round((finished / t.total) * 100) : 0} className="h-1.5 mt-2" />
                        )}
                        {/* v39: 上次错误（失败/取消任务展示原因） */}
                        {t.error && t.status !== 'running' && (
                          <div className="mt-2 text-xs text-destructive flex items-start gap-1 min-w-0">
                            <AlertCircle className="h-3 w-3 mt-0.5 shrink-0" />
                            <span className="break-words">{t.error}</span>
                          </div>
                        )}
                      </div>
                      <div className="shrink-0 pt-1 text-muted-foreground">
                        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      </div>
                    </div>
                  </button>
                  {t.status === 'running' && (
                    <div className="mt-3 flex justify-end">
                      <Button
                        variant="outline" size="sm" disabled={canceling.has(t.id)}
                        onClick={(e) => { e.stopPropagation(); void cancelTask(t.id); }}
                      >
                        {canceling.has(t.id) ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Ban className="h-4 w-4 mr-2" />}
                        取消任务
                      </Button>
                    </div>
                  )}

                  {open && (
                    <div className="mt-3 border-t border-border pt-3">
                      {items.length === 0 ? (
                        <p className="text-xs text-muted-foreground">暂无明细</p>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          {items.map((it) => (
                            <div key={it.id} className="flex items-center gap-2 rounded-md border border-border p-2">
                              <div className="w-10 h-14 rounded bg-muted overflow-hidden shrink-0 flex items-center justify-center">
                                {it.imageUrl ? <img src={it.imageUrl} alt={it.name} className="w-full h-full object-cover" />
                                  : <Clock3 className="h-4 w-4 text-muted-foreground" />}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <Badge variant="outline" className="shrink-0 h-5 text-[10px]">{it.kind}</Badge>
                                  <span className="text-xs truncate">{it.name}</span>
                                </div>
                                <div className="mt-1">
                                  {it.status === 'done' ? <span className="text-[10px] text-success flex items-center gap-1"><CheckCircle2 className="h-3 w-3" />成功</span>
                                    : it.status === 'failed' ? <span className="text-[10px] text-destructive flex items-center gap-1" title={it.error}><AlertCircle className="h-3 w-3" />失败</span>
                                    : <span className="text-[10px] text-muted-foreground flex items-center gap-1"><Clock3 className="h-3 w-3" />待生成</span>}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
};