/* 管理后台: 从供应商拉取模型弹窗 —— 展示推断类型（可编辑下拉）+ 批量保存 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Loader2, RefreshCw, Search, Sparkles, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/services/api';
import { toast } from 'sonner';
import type { ModelTypeOption } from '@/types';

interface FetchedModel {
  code: string;
  name: string;
  type: string;      /* 当前类型（推断值或手动改后的值） */
  inferred: string;  /* 后端推断的原始类型 */
  existing: boolean; /* 是否已导入过 */
  manual: boolean;   /* 是否被用户手动改过 */
}

/* 8api/智数云 等不开放 /models 接口的 OpenAI 聚合商常用模型预设
 * 类型与后端 typeOptions 保持一致（chat / image / video 等），用户可手动调整
 * 编码对齐 8api 官方文档 (help.now.cn) 中实际暴露的模型 ID
 */
const PRESET_AGGREGATOR: FetchedModel[] = [
  /* ===== 文本（chat） ===== */
  { code: 'gpt-4o',                       name: 'GPT-4o',                       type: 'chat',  inferred: 'chat',  existing: false, manual: false },
  { code: 'gpt-4o-mini',                  name: 'GPT-4o mini',                  type: 'chat',  inferred: 'chat',  existing: false, manual: false },
  { code: 'claude-3-5-sonnet-20241022',   name: 'Claude 3.5 Sonnet',            type: 'chat',  inferred: 'chat',  existing: false, manual: false },
  { code: 'gemini-2.0-flash',             name: 'Gemini 2.0 Flash',             type: 'chat',  inferred: 'chat',  existing: false, manual: false },
  { code: 'deepseek-chat',                name: 'DeepSeek V3',                  type: 'chat',  inferred: 'chat',  existing: false, manual: false },
  { code: 'qwen-max',                     name: '通义千问 Max',                  type: 'chat',  inferred: 'chat',  existing: false, manual: false },
  { code: 'glm-4-plus',                   name: '智谱 GLM-4 Plus',               type: 'chat',  inferred: 'chat',  existing: false, manual: false },
  { code: 'moonshot-v1-128k',             name: '月之暗面 Kimi 128K',            type: 'chat',  inferred: 'chat',  existing: false, manual: false },
  /* ===== 图像（image） ===== */
  { code: 'gpt-image-1',                  name: 'OpenAI GPT Image 1',            type: 'image', inferred: 'image', existing: false, manual: false },
  { code: 'doubao-seedream-3-0-t2i-250415', name: '豆包 Seedream 3.0 文生图',    type: 'image', inferred: 'image', existing: false, manual: false },
  /* ===== 视频（video） ===== */
  { code: 'kling-v2-6',                   name: '可灵 v2.6 文生视频',            type: 'video', inferred: 'video', existing: false, manual: false },
  { code: 'MiniMax-Hailuo-2.3-T2V',       name: '海螺 2.3 文生视频',             type: 'video', inferred: 'video', existing: false, manual: false },
  { code: 'Wan-AI/Wan2.5-T2V',            name: '通义万相 2.5 文生视频',          type: 'video', inferred: 'video', existing: false, manual: false },
];

export const FetchModelsDialog: React.FC<{
  open: boolean;
  providerId: string;
  providerName: string;
  onClose: () => void;
  onSaved?: () => void;
}> = ({ open, providerId, providerName, onClose, onSaved }) => {
  const [models, setModels] = useState<FetchedModel[]>([]);
  const [typeOptions, setTypeOptions] = useState<ModelTypeOption[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [emptyMessage, setEmptyMessage] = useState<string>('');
  const [search, setSearch] = useState('');

  /* 搜索过滤 */
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return models;
    return models.filter((m) =>
      m.code.toLowerCase().includes(q) || m.name.toLowerCase().includes(q));
  }, [models, search]);

  const load = useCallback(async () => {
    setLoading(true);
    setEmptyMessage('');
    try {
      const r = await api.fetchProviderModels(providerId);
      setModels(r.models.map((m) => ({ ...m, inferred: m.type, manual: false })));
      setTypeOptions(r.typeOptions ?? []);
      setSelected(new Set(r.models.map((m) => m.code)));
      if (r.empty && r.message) {
        setEmptyMessage(r.message);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '拉取失败');
      onClose();
    }
    setLoading(false);
  }, [providerId, onClose]);

  useEffect(() => {
    if (open && providerId) void load();
  }, [open, providerId, load]);

  const typeName = (code: string) => typeOptions.find((t) => t.code === code)?.name ?? code;

  const changeType = (code: string, newType: string) => {
    setModels((ms) => ms.map((m) => (m.code === code ? { ...m, type: newType, manual: m.inferred !== newType } : m)));
  };

  const toggleSel = (code: string) => {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(code)) n.delete(code); else n.add(code);
      return n;
    });
  };

  const submit = async () => {
    if (!selected.size) { toast.warning('请至少勾选一个模型'); return; }
    setSaving(true);
    try {
      const items = models.filter((m) => selected.has(m.code)).map((m) => ({ code: m.code, name: m.name, type: m.type }));
      const r = await api.batchSaveModels(providerId, items);
      toast.success(`保存成功：新增 ${r.saved} 个，更新 ${r.updated} 个`);
      onSaved?.();
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '保存失败');
    }
    setSaving(false);
  };

  const modifiedCount = models.filter((m) => m.manual).length;

  /* 一键插入聚合商常用模型预设（8api/智数云等不开放 /models 的场景） */
  const usePreset = () => {
    setModels(PRESET_AGGREGATOR);
    setSelected(new Set(PRESET_AGGREGATOR.map((m) => m.code)));
    setEmptyMessage('');
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v && !saving) onClose(); }}>
      <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-3xl">
        <DialogHeader>
          <DialogTitle>拉取模型 · {providerName}</DialogTitle>
          <DialogDescription>
            类型由模型名称智能推断，可手动修改后批量保存（手动修改的值优先，未改的按推断值写入）
            {modifiedCount > 0 && <span className="text-primary"> · 已手动修改 {modifiedCount} 个</span>}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2 py-1">
          <div className="relative flex-1 min-w-[180px] max-w-[280px]">
            <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索模型编码或名称…" className="h-8 pl-8 pr-7 text-xs" />
            {search && (
              <button type="button" onClick={() => setSearch('')}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground">
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set(filtered.map((m) => m.code)))} className="text-xs h-7">全选</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())} className="text-xs h-7">全不选</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set(filtered.filter((m) => !m.existing).map((m) => m.code)))} className="text-xs h-7">仅选新</Button>
          <div className="flex-1" />
          <Button size="sm" variant="secondary" onClick={() => void load()} disabled={loading} className="gap-1 h-7">
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />重新拉取
          </Button>
          <span className="text-xs text-muted-foreground">
            共 {filtered.length}{search ? `（全部 ${models.length}）` : ''} 个 · 已选 {selected.size} 个
          </span>
        </div>

        <div className="w-full max-w-full overflow-x-auto bg-card rounded-md border border-border max-h-[55vh] overflow-y-auto">
          <Table className="[&>div]:max-w-full">
            <TableHeader className="sticky top-0 bg-card z-10">
              <TableRow>
                <TableHead className="w-10 whitespace-nowrap" />
                <TableHead className="whitespace-nowrap">模型编码</TableHead>
                <TableHead className="whitespace-nowrap">展示名称</TableHead>
                <TableHead className="whitespace-nowrap">模型类型（可编辑）</TableHead>
                <TableHead className="whitespace-nowrap">状态</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && (
                <TableRow><TableCell colSpan={5} className="text-center py-8 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin inline mr-2" />拉取中…</TableCell></TableRow>
              )}
              {!loading && !filtered.length && (
                <TableRow>
                  <TableCell colSpan={5} className="text-center py-8 text-muted-foreground">
                    {search ? (
                      <div className="space-y-1">
                        <div>未找到匹配 " <strong>{search}</strong>" 的模型</div>
                        <Button size="sm" variant="ghost" className="text-xs" onClick={() => setSearch('')}>清除搜索</Button>
                      </div>
                    ) : (
                    <div className="space-y-2">
                      <div>{emptyMessage || '未拉取到模型，请检查供应商 Base URL 与 Key；如使用 OpenAI 聚合/自建网关，可点击下方按钮插入常用模型示例后再编辑'}</div>
                      <Button size="sm" variant="outline" onClick={usePreset} className="gap-1">
                        <Sparkles className="h-3.5 w-3.5" />插入 8api/智数云 常用模型示例（13 个）
                      </Button>
                      <div className="text-[10px] text-muted-foreground/80">插入后可编辑名称/类型，仅勾选实际开通的项，再点「批量保存」</div>
                    </div>
                    )}
                  </TableCell>
                </TableRow>
              )}
              {!loading && filtered.map((m) => (
                <TableRow key={m.code}>
                  <TableCell><Checkbox checked={selected.has(m.code)} onCheckedChange={() => toggleSel(m.code)} aria-label="选择模型" /></TableCell>
                  <TableCell className="whitespace-nowrap font-mono text-xs">{m.code}</TableCell>
                  <TableCell className="whitespace-nowrap max-w-[200px] truncate" title={m.name}>{m.name}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    <Select value={m.type} onValueChange={(v) => changeType(m.code, v)}>
                      <SelectTrigger className="h-8 w-[180px] text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {typeOptions.map((t) => (
                          <SelectItem key={t.code} value={t.code}>{t.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {m.existing
                      ? <Badge variant="secondary" className="text-[10px]">已导入</Badge>
                      : <Badge className="bg-primary/15 text-primary border-0 text-[10px]">新增</Badge>}
                    {m.manual && <Badge className="ml-1 bg-amber-500/15 text-amber-600 dark:text-amber-400 border-0 text-[10px]">已手动改</Badge>}
                    {m.manual && m.inferred !== m.type && (
                      <div className="text-[10px] text-muted-foreground mt-0.5">推断：{typeName(m.inferred)}</div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>取消</Button>
          <Button onClick={() => void submit()} disabled={saving || !models.length} className="gap-1">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            批量保存（{selected.size}）
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
