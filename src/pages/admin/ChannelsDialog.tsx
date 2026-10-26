/* 模型渠道管理弹窗：多渠道 + 优先级排序 + 健康状态 + 24h 统计（超级后台） */
import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, Loader2, Pencil, Plus, PowerOff, RefreshCw, Trash2, X,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { toast } from 'sonner';
import { api } from '@/services/api';
import type { ModelChannel, ModelProvider } from '@/types';

interface Props {
  open: boolean;
  model: { id: string; name: string; type: string } | null;
  providers: ModelProvider[];
  onClose: () => void;
}

interface ChannelForm {
  providerId: string;
  weight: string;
  timeout: string;
  retries: string;
  remark: string;
}

const emptyForm: ChannelForm = { providerId: '', weight: '1', timeout: '', retries: '', remark: '' };

export const ChannelsDialog: React.FC<Props> = ({ open, model, providers, onClose }) => {
  const [channels, setChannels] = useState<ModelChannel[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  /* 添加 / 编辑 */
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<ModelChannel | null>(null);
  const [form, setForm] = useState<ChannelForm>(emptyForm);

  const reload = useCallback(async () => {
    if (!model) return;
    setLoading(true);
    try {
      const r = await api.modelChannels(model.id);
      setChannels(r.channels);
      setSelected(new Set());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '加载渠道失败');
    }
    setLoading(false);
  }, [model]);

  useEffect(() => {
    if (open) void reload();
  }, [open, reload]);

  const openAdd = () => { setEditing(null); setForm(emptyForm); setEditorOpen(true); };
  const openEdit = (c: ModelChannel) => {
    setEditing(c);
    setForm({
      providerId: c.providerId, weight: String(c.weight),
      timeout: c.timeout === null ? '' : String(c.timeout),
      retries: c.retries === null ? '' : String(c.retries),
      remark: c.remark,
    });
    setEditorOpen(true);
  };

  const submit = async () => {
    if (!form.providerId) { toast.error('请选择供应商'); return; }
    setBusy(true);
    try {
      const payload = {
        providerId: form.providerId,
        weight: Number(form.weight) || 1,
        timeout: form.timeout === '' ? null : Number(form.timeout),
        retries: form.retries === '' ? null : Number(form.retries),
        remark: form.remark,
      };
      if (editing) await api.updateModelChannel(editing.id, payload);
      else if (model) await api.addModelChannel(model.id, payload);
      toast.success(editing ? '渠道已更新' : '渠道已添加（默认排到末尾）');
      setEditorOpen(false);
      await reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '保存失败');
    }
    setBusy(false);
  };

  const move = async (c: ModelChannel, dir: 'up' | 'down') => {
    setBusy(true);
    try {
      await api.moveModelChannel(c.id, dir);
      await reload();
    } catch (e) { toast.error(e instanceof Error ? e.message : '调整失败'); }
    setBusy(false);
  };

  const toggleStatus = async (c: ModelChannel) => {
    setBusy(true);
    try {
      await api.setModelChannelStatus(c.id, !c.enabled);
      await reload();
    } catch (e) { toast.error(e instanceof Error ? e.message : '操作失败'); }
    setBusy(false);
  };

  const remove = async (c: ModelChannel) => {
    setBusy(true);
    try {
      await api.deleteModelChannel(c.id);
      toast.success('渠道已删除');
      await reload();
    } catch (e) { toast.error(e instanceof Error ? e.message : '删除失败'); }
    setBusy(false);
  };

  const batch = async (enabled: boolean) => {
    if (!selected.size) { toast.error('请先勾选渠道'); return; }
    setBusy(true);
    try {
      const r = await api.batchModelChannelStatus([...selected], enabled);
      toast.success(`已${enabled ? '启用' : '停用'} ${r.count} 个渠道`);
      await reload();
    } catch (e) { toast.error(e instanceof Error ? e.message : '批量操作失败'); }
    setBusy(false);
  };

  const toggleSel = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const statusBadge = (s: ModelChannel['lastStatus'], err: string) => {
    if (s === 'ok') return <Badge className="gap-1 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-0"><CheckCircle2 className="h-3 w-3" />正常</Badge>;
    if (s === 'fail') return <Badge className="gap-1 bg-red-500/15 text-red-600 dark:text-red-400 border-0" title={err}><AlertTriangle className="h-3 w-3" />异常</Badge>;
    return <Badge variant="secondary" className="border-0">未探测</Badge>;
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-4xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>渠道管理 · {model?.name}</DialogTitle>
          <DialogDescription>
            同一模型可绑定多个渠道（不同供应商或多 Key 轮换），调用按优先级自动故障转移；按模型计费不因转移多扣。
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={openAdd} disabled={busy} className="gap-1"><Plus className="h-3.5 w-3.5" />添加渠道</Button>
          <Button size="sm" variant="outline" onClick={() => void reload()} disabled={loading || busy} className="gap-1"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />刷新</Button>
          <div className="flex-1" />
          <Button size="sm" variant="secondary" onClick={() => void batch(true)} disabled={busy || !selected.size} className="gap-1"><PowerOff className="h-3.5 w-3.5 rotate-180" />批量启用</Button>
          <Button size="sm" variant="outline" onClick={() => void batch(false)} disabled={busy || !selected.size} className="gap-1"><PowerOff className="h-3.5 w-3.5" />批量停用</Button>
        </div>

        <div className="w-full max-w-full overflow-x-auto bg-card rounded-md border border-border">
          <Table className="[&>div]:max-w-full">
            <TableHeader>
              <TableRow>
                <TableHead className="w-10 whitespace-nowrap" />
                <TableHead className="whitespace-nowrap">优先级</TableHead>
                <TableHead className="whitespace-nowrap">渠道（供应商 · Key）</TableHead>
                <TableHead className="whitespace-nowrap">权重</TableHead>
                <TableHead className="whitespace-nowrap">状态</TableHead>
                <TableHead className="whitespace-nowrap">健康</TableHead>
                <TableHead className="whitespace-nowrap">近24h 成功/失败</TableHead>
                <TableHead className="whitespace-nowrap">排序</TableHead>
                <TableHead className="whitespace-nowrap">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && (
                <TableRow><TableCell colSpan={9} className="text-center py-8 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin inline mr-2" />加载中…</TableCell></TableRow>
              )}
              {!loading && !channels.length && (
                <TableRow><TableCell colSpan={9} className="text-center py-8 text-muted-foreground">暂无渠道，点击「添加渠道」为该模型配置多渠道故障转移</TableCell></TableRow>
              )}
              {!loading && channels.map((c, i) => {
                const total = c.stats.success + c.stats.fail;
                const rate = total ? Math.round((c.stats.success / total) * 100) : 0;
                return (
                  <TableRow key={c.id} className={c.enabled ? '' : 'opacity-55'}>
                    <TableCell><Checkbox checked={selected.has(c.id)} onCheckedChange={() => toggleSel(c.id)} aria-label="选择渠道" /></TableCell>
                    <TableCell className="whitespace-nowrap font-medium">{c.priority}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div className="font-medium">{c.providerName}</div>
                      <div className="text-xs text-muted-foreground">{c.apiKeyTail || '内置演示渠道'}{c.remark ? ` · ${c.remark}` : ''}</div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{c.weight}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Badge className={c.enabled ? 'bg-primary/15 text-primary border-0' : 'bg-muted text-muted-foreground border-0'}>
                        {c.enabled ? '启用' : '停用'}
                      </Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{statusBadge(c.lastStatus, c.lastError)}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs">
                      <span className="text-emerald-600 dark:text-emerald-400">{c.stats.success}</span>
                      <span className="mx-1 text-muted-foreground">/</span>
                      <span className="text-red-600 dark:text-red-400">{c.stats.fail}</span>
                      {total > 0 && <span className="ml-2 text-muted-foreground">{rate}%</span>}
                      {c.lastError && <div className="text-[11px] text-red-500/80 max-w-[180px] truncate" title={c.lastError}>{c.lastError}</div>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div className="flex gap-1">
                        <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => void move(c, 'up')} disabled={busy || i === 0} aria-label="上移"><ArrowUp className="h-3.5 w-3.5" /></Button>
                        <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => void move(c, 'down')} disabled={busy || i === channels.length - 1} aria-label="下移"><ArrowDown className="h-3.5 w-3.5" /></Button>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div className="flex gap-1">
                        <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => openEdit(c)} aria-label="编辑"><Pencil className="h-3.5 w-3.5" /></Button>
                        <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => void toggleStatus(c)} aria-label={c.enabled ? '停用' : '启用'}>
                          <PowerOff className={`h-3.5 w-3.5 ${c.enabled ? '' : 'text-emerald-600'}`} />
                        </Button>
                        <Button size="icon" variant="ghost" className="h-7 w-7 text-red-500 hover:text-red-600" onClick={() => void remove(c)} aria-label="删除"><Trash2 className="h-3.5 w-3.5" /></Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
        <p className="text-xs text-muted-foreground">
          调用顺序：优先级 1 → 2 → 3…（同优先级按权重加权随机）；渠道失败（超时/5xx/鉴权/限流）自动重试后降级下一渠道，全部失败返回聚合错误。
        </p>

        {/* 添加 / 编辑渠道 */}
        <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
          <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
            <DialogHeader>
              <DialogTitle>{editing ? '编辑渠道' : '添加渠道'}</DialogTitle>
              <DialogDescription>
                {editing ? '修改渠道配置（优先级通过列表上移/下移调整）' : '从已配置供应商中选择，同一供应商可添加多条（多 Key 轮换），默认排到末尾'}
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-2">
              <div className="grid gap-2">
                <Label>供应商（渠道指向的 Base URL 与 Key）</Label>
                <Select value={form.providerId} onValueChange={(v) => setForm((f) => ({ ...f, providerId: v }))}>
                  <SelectTrigger><SelectValue placeholder="选择供应商" /></SelectTrigger>
                  <SelectContent>
                    {providers.filter((p) => p.status === 'active').map((p) => (
                      <SelectItem key={p.id} value={p.id}>{p.name}（{p.type}）</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="grid gap-2">
                  <Label>权重</Label>
                  <Input type="number" min={1} value={form.weight} onChange={(e) => setForm((f) => ({ ...f, weight: e.target.value }))} />
                </div>
                <div className="grid gap-2">
                  <Label>超时(秒)</Label>
                  <Input type="number" placeholder="继承" value={form.timeout} onChange={(e) => setForm((f) => ({ ...f, timeout: e.target.value }))} />
                </div>
                <div className="grid gap-2">
                  <Label>重试次数</Label>
                  <Input type="number" placeholder="继承" value={form.retries} onChange={(e) => setForm((f) => ({ ...f, retries: e.target.value }))} />
                </div>
              </div>
              <div className="grid gap-2">
                <Label>备注</Label>
                <Input placeholder="如：主力 Key / 备用通道" value={form.remark} onChange={(e) => setForm((f) => ({ ...f, remark: e.target.value }))} />
              </div>
            </div>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setEditorOpen(false)}><X className="h-4 w-4 mr-1" />取消</Button>
              <Button onClick={() => void submit()} disabled={busy}>{busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}{editing ? '保存' : '添加'}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
};
