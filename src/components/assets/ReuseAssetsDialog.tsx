/* [v274] 资产跨项目复用：把上一季（同系列）的角色/场地/道具整套拷到当前项目
 *
 * 交互原则：
 * - 点了立即生效，不弹成功提示（对话框自己关掉 + 列表刷新就是反馈）；只有失败才报错。
 * - 系列只是分组：选「同系列」只是帮来源项目排序，不改变任何权限。
 * - 复用是「拷一份到当前项目」，源项目那份不受影响；改名/改图互不牵连（图片文件共用，删文件由服务端判断）。
 */
import { Check, FolderInput, Loader2, Plus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/services/api';
import type { ReusableAsset, SeriesDto } from '@/types';

interface ProjectOption {
  id: string;
  name: string;
}

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** 目标项目：资产会拷进这里。资产库页可能没选项目 → 允许在弹窗里改 */
  defaultTargetProjectId?: string;
  projects: ProjectOption[];
  /** 复用成功后让资产库重新拉列表 */
  onReused?: () => void;
}

const KIND_ORDER = ['人物', '场地', '道具'];

export function ReuseAssetsDialog({ open, onOpenChange, defaultTargetProjectId, projects, onReused }: Props) {
  const [targetId, setTargetId] = useState(defaultTargetProjectId ?? '');
  const [sourceId, setSourceId] = useState('');
  const [siblingIds, setSiblingIds] = useState<string[]>([]);
  const [seriesList, setSeriesList] = useState<SeriesDto[]>([]);
  const [mySeriesId, setMySeriesId] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<ReusableAsset[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [newSeriesOpen, setNewSeriesOpen] = useState(false);
  const [newSeriesName, setNewSeriesName] = useState('');

  /* 打开时：定目标项目、拉系列、拉当前项目的系列归属与同系列项目 */
  useEffect(() => {
    if (!open) return;
    setTargetId((t) => t || defaultTargetProjectId || projects[0]?.id || '');
    void api.series().then((r) => setSeriesList(r.series ?? [])).catch(() => setSeriesList([]));
  }, [open, defaultTargetProjectId, projects]);

  useEffect(() => {
    if (!open || !targetId) return;
    void (async () => {
      try {
        const [ps, sib] = await Promise.all([api.projectSeries(targetId), api.seriesSiblings(targetId)]);
        setMySeriesId(ps.seriesId);
        setSiblingIds(sib.ids ?? []);
      } catch {
        setMySeriesId(null);
        setSiblingIds([]);
      }
    })();
  }, [open, targetId]);

  /* 来源项目：同系列的排前面（系列剧第二季默认选上一季），其余按传入顺序 */
  const sourceOptions = useMemo(() => {
    const others = projects.filter((p) => p.id !== targetId);
    const same = others.filter((p) => siblingIds.includes(p.id));
    const rest = others.filter((p) => !siblingIds.includes(p.id));
    return [...same, ...rest];
  }, [projects, targetId, siblingIds]);

  /* 目标项目确定后自动选来源：优先同系列第一个，否则第一个其它项目 */
  useEffect(() => {
    if (!open) return;
    setSourceId((s) => (s && sourceOptions.some((o) => o.id === s) ? s : (sourceOptions[0]?.id ?? '')));
  }, [open, sourceOptions]);

  const loadCandidates = useCallback(async (sid: string) => {
    if (!sid) {
      setCandidates([]);
      return;
    }
    setLoading(true);
    try {
      const r = await api.reuseCandidates(sid);
      setCandidates(r.assets ?? []);
      /* 默认全不选：复用是「有意识地挑」，全选容易把场地道具也一起搬过去 */
      setSelected(new Set());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '加载可复用资产失败');
      setCandidates([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void loadCandidates(sourceId);
  }, [open, sourceId, loadCandidates]);

  const grouped = useMemo(() => {
    const m = new Map<string, ReusableAsset[]>();
    for (const a of candidates) {
      const list = m.get(a.kind) ?? [];
      list.push(a);
      m.set(a.kind, list);
    }
    return [...m.entries()].sort(
      (a, b) => KIND_ORDER.indexOf(a[0]) - KIND_ORDER.indexOf(b[0]),
    );
  }, [candidates]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const joinSeries = async (seriesId: string) => {
    if (!targetId) return;
    try {
      await api.setProjectSeries(targetId, seriesId);
      setMySeriesId(seriesId);
      const sib = await api.seriesSiblings(targetId);
      setSiblingIds(sib.ids ?? []);
      setSeriesList(await api.series().then((r) => r.series ?? []));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '设置系列失败');
    }
  };

  const createAndJoin = async () => {
    const name = newSeriesName.trim();
    if (!name) return;
    try {
      const s = await api.createSeries(name);
      setNewSeriesName('');
      setNewSeriesOpen(false);
      await joinSeries(s.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '新建系列失败');
    }
  };

  const submit = async () => {
    if (!targetId || !sourceId || selected.size === 0) return;
    setSaving(true);
    try {
      await api.reuseAssets(targetId, sourceId, [...selected]);
      onReused?.();
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '复用失败');
    } finally {
      setSaving(false);
    }
  };

  const targetName = projects.find((p) => p.id === targetId)?.name ?? '';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FolderInput className="h-4 w-4 text-primary" /> 从其它项目复用资产
          </DialogTitle>
        </DialogHeader>

        {/* 目标 / 来源 */}
        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <Label className="text-xs text-muted-foreground">复用到的项目</Label>
            <Select value={targetId} onValueChange={setTargetId}>
              <SelectTrigger className="mt-1 h-9" aria-label="复用到的项目">
                <SelectValue placeholder="选择目标项目" />
              </SelectTrigger>
              <SelectContent>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className="text-xs text-muted-foreground">来源项目</Label>
            <Select value={sourceId} onValueChange={setSourceId}>
              <SelectTrigger className="mt-1 h-9" aria-label="来源项目">
                <SelectValue placeholder="选择来源项目" />
              </SelectTrigger>
              <SelectContent>
                {sourceOptions.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}{siblingIds.includes(p.id) ? '（同系列）' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* 系列归属：只在目标项目有系列信息时才有意义，但入口一直给（新建即加入） */}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2">
          <span className="text-xs text-muted-foreground">系列</span>
          {newSeriesOpen ? (
            <>
              <Input
                className="h-8 w-48 text-xs"
                placeholder="系列名，如 战神归来"
                value={newSeriesName}
                onChange={(e) => setNewSeriesName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void createAndJoin(); }}
              />
              <Button size="sm" className="h-8" onClick={createAndJoin} disabled={!newSeriesName.trim()}>创建并加入</Button>
              <Button size="sm" variant="ghost" className="h-8" onClick={() => setNewSeriesOpen(false)}>取消</Button>
            </>
          ) : (
            <>
              <Select
                value={mySeriesId ?? 'none'}
                onValueChange={(v) => void joinSeries(v === 'none' ? '' : v)}
              >
                <SelectTrigger className="h-8 w-52 text-xs" aria-label="所属系列">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">不加入系列</SelectItem>
                  {seriesList.map((s) => (
                    <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button size="sm" variant="ghost" className="h-8" onClick={() => setNewSeriesOpen(true)}>
                <Plus className="h-3.5 w-3.5 mr-1" /> 新建系列
              </Button>
              <span className="text-xs text-muted-foreground">
                {siblingIds.length > 0
                  ? `同系列还有 ${siblingIds.length} 个项目，来源默认选它`
                  : '把这部剧加入系列后，下一季可以直接复用同一套角色造型'}
              </span>
            </>
          )}
        </div>

        {/* 候选资产 */}
        <div className="max-h-[46vh] overflow-y-auto rounded-lg border border-border">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> 加载中
            </div>
          ) : !sourceId ? (
            <p className="py-10 text-center text-sm text-muted-foreground">先选择来源项目</p>
          ) : candidates.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              这个项目还没有资产。资产是「项目里的角色 / 场地 / 道具」，去那部剧里生成后再回来复用。
            </p>
          ) : (
            grouped.map(([kind, list]) => (
              <div key={kind}>
                <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-border bg-muted/60 px-3 py-1.5 backdrop-blur">
                  <span className="text-xs font-medium">{kind}</span>
                  <span className="text-[11px] text-muted-foreground">{list.length}</span>
                </div>
                {list.map((a) => {
                  const on = selected.has(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => toggle(a.id)}
                      data-testid="reuse-candidate"
                      data-selected={on ? '1' : '0'}
                      className={`flex w-full items-center gap-3 border-b border-border/60 px-3 py-2 text-left last:border-b-0 hover:bg-muted/40 ${on ? 'bg-primary/5' : ''}`}
                    >
                      <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? 'border-primary bg-primary text-primary-foreground' : 'border-border'}`}>
                        {on && <Check className="h-3 w-3" />}
                      </span>
                      {a.imageUrl ? (
                        <img src={a.imageUrl} alt="" className="h-10 w-10 shrink-0 rounded object-cover" />
                      ) : (
                        <div className="h-10 w-10 shrink-0 rounded bg-muted" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-sm">{a.name}</span>
                          {a.reviewStatus === 'approved' && (
                            <Badge variant="outline" className="shrink-0 px-1 py-0 text-[10px] text-primary border-primary/50">已批准</Badge>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                          {a.childCount > 0 ? `${a.childCount} 个年龄段/造型 · ` : ''}{a.imageCount} 张图
                          {a.description ? ` · ${a.description}` : ''}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted-foreground">
            {selected.size > 0
              ? `已选 ${selected.size} 项，会连同年龄段 / 造型 / 图片一起拷到「${targetName}」`
              : '选中的资产会整棵拷贝过去（含年龄段、造型、参考图）'}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>取消</Button>
            <Button size="sm" onClick={submit} disabled={saving || selected.size === 0 || !targetId || !sourceId}>
              {saving ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <FolderInput className="h-3.5 w-3.5 mr-1" />}
              复用 {selected.size > 0 ? selected.size : ''} 项
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
