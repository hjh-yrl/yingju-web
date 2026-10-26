/* 管理后台: 模型目录管理（供应商下模型条目） */
import React, { useCallback, useEffect, useState } from 'react';
import { AudioLines, Cpu, Image as ImageIcon, Layers, LayoutGrid, Pencil, Plus, RefreshCw, Search, Settings2, Trash2, Video } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/services/api';
import { toast } from 'sonner';
import type { CatalogModel, ModelProvider, ModelTypeOption } from '@/types';
import { ChannelsDialog } from './ChannelsDialog';
import { TypeOptionsDialog } from './TypeOptionsDialog';

const typeMeta: Record<string, { label: string; icon: React.ElementType }> = {
  llm: { label: 'LLM 文本', icon: Cpu },
  chat: { label: '文本对话', icon: Cpu },
  completion: { label: '文本生成', icon: Cpu },
  image: { label: '图像生成', icon: ImageIcon },
  video: { label: '视频生成', icon: Video },
  tts: { label: '语音合成', icon: AudioLines },
  asr: { label: '语音识别', icon: AudioLines },
  audio: { label: '音频生成', icon: AudioLines },
  embedding: { label: '嵌入向量', icon: Cpu },
  vision: { label: '图像理解/多模态', icon: ImageIcon },
  reasoning: { label: '推理模型', icon: Cpu },
  '3d': { label: '文生3D', icon: ImageIcon },
};

/* 类型元信息查找（支持后台自定义类型回退显示编码） */
function typeLabelOf(code: string): string {
  return typeMeta[code]?.label ?? code;
}

/* [v141] 视频子类型（工作模式）元信息：文生 / 图生（首帧）/ 图生（首尾帧）/ 参考生 / 视频复刻
   [v151] 支持**多选**：一个模型可同时具备多种工作模式（如 Seedance 同时支持首尾帧与参考生）。
   [v225] 新增「视频复刻」：以参考视频 + 文本复刻生成视频，需填时长。
   存储格式：逗号分隔，如 `image2video,image2video_firstlast,reference2video,video_replica`。 */
const videoSubTypeMeta: Record<string, { label: string; hint: string }> = {
  text2video: { label: '文生视频', hint: '仅文本提示词生成视频' },
  image2video: { label: '图生视频-首帧', hint: '以首帧图 + 文本生成视频' },
  image2video_firstlast: { label: '图生视频-首尾帧', hint: '以首帧 + 尾帧图生成视频（上游按 first_frame/last_frame 下发）' },
  reference2video: { label: '参考生视频', hint: '以多张参考图 + 文本生成视频' },
  video_replica: { label: '视频复刻', hint: '以参考视频 + 文本复刻生成视频（需填时长）' },
};
/* [v151] 多选值解析/序列化（与后端 ShotGenService.hasSubType 口径一致：拆逗号 + trim） */
const parseSubTypes = (v?: string | null): string[] =>
  (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

interface FormState { providerId: string; code: string; name: string; type: string; videoSubType: string; maxDuration: string; upstreamModel: string; isDefault: boolean; status: 'enabled' | 'disabled'; priceRate: string }
const emptyForm: FormState = { providerId: '', code: '', name: '', type: 'chat', videoSubType: '', maxDuration: '', upstreamModel: '', isDefault: false, status: 'enabled', priceRate: '1.0' };

export const ModelsCatalogPage: React.FC = () => {
  const [models, setModels] = useState<CatalogModel[]>([]);
  const [providers, setProviders] = useState<ModelProvider[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [keyword, setKeyword] = useState('');
  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  /* 渠道管理弹窗 */
  const [channelModel, setChannelModel] = useState<{ id: string; name: string; type: string } | null>(null);
  /* 类型筛选 / 分组视图 / 类型选项管理 */
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [grouped, setGrouped] = useState(false);
  const [typeOptions, setTypeOptions] = useState<ModelTypeOption[]>([]);
  const [typeOptOpen, setTypeOptOpen] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [m, p] = await Promise.all([api.adminModels(), api.adminProviders()]);
      setModels(m.models);
      setProviders(p.providers);
      if (m.typeOptions) setTypeOptions(m.typeOptions);
    } catch (e) {
      /* 加载失败 ≠ 目录为空: 保留已加载数据并显示错误态，避免误判"目录不见了" */
      setLoadError(e instanceof Error ? e.message : '加载失败');
      toast.error(`模型目录加载失败：${e instanceof Error ? e.message : '网络异常'}，请点击重试`);
    }
    setLoading(false);
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const openCreate = () => { setEditId(null); setForm((f) => ({ ...emptyForm, type: f.type, videoSubType: f.videoSubType, maxDuration: f.maxDuration })); setOpen(true); };  const openEdit = (m: CatalogModel) => {
    setEditId(m.id);
    setForm({ providerId: m.providerId, code: m.code, name: m.name, type: m.type, videoSubType: m.videoSubType ?? '', maxDuration: m.maxDuration ? String(m.maxDuration) : '', upstreamModel: m.upstreamModel ?? '', isDefault: m.isDefault, status: m.status, priceRate: String(m.priceRate) });
    setOpen(true);
  };

  const handleSubmit = async () => {
    if (!form.providerId) { toast.error('请选择供应商'); return; }
    if (!form.code.trim()) { toast.error('请填写模型编码'); return; }
    try {
      if (editId) {
        await api.updateModel(editId, { name: form.name.trim() || form.code.trim(), type: form.type as CatalogModel['type'], upstreamModel: form.upstreamModel.trim(), isDefault: form.isDefault, status: form.status, priceRate: Number(form.priceRate) || 1, videoSubType: form.videoSubType || null, maxDuration: form.maxDuration ? (Number(form.maxDuration) || 0) : null });
      } else {
        await api.saveModel({ providerId: form.providerId, code: form.code.trim(), name: form.name.trim() || form.code.trim(), type: form.type, upstreamModel: form.upstreamModel.trim(), isDefault: form.isDefault, status: form.status, priceRate: Number(form.priceRate) || 1, videoSubType: form.videoSubType || null, maxDuration: form.maxDuration ? (Number(form.maxDuration) || 0) : null });
      }
      toast.success(editId ? '模型已更新' : '模型已添加');
      setOpen(false);
      reload();
    } catch (e) { toast.error(e instanceof Error ? e.message : '保存失败'); }
  };

  const toggleStatus = async (m: CatalogModel) => {
    try {
      await api.setModelStatus(m.id, m.status === 'enabled' ? 'disabled' : 'enabled');
      setModels((prev) => prev.map((x) => (x.id === m.id ? { ...x, status: x.status === 'enabled' ? 'disabled' : 'enabled' } : x)));
      toast.success(`「${m.name}」已${m.status === 'enabled' ? '停用' : '启用'}`);
    } catch (e) { toast.error(e instanceof Error ? e.message : '操作失败'); }
  };

  const handleDelete = async (m: CatalogModel) => {
    try {
      await api.deleteModel(m.id);
      setModels((prev) => prev.filter((x) => x.id !== m.id));
      toast.success(`模型「${m.name}」已删除`);
    } catch (e) { toast.error(e instanceof Error ? e.message : '删除失败'); }
  };

  const filtered = models.filter((m) =>
    m.name.includes(keyword) || m.code.toLowerCase().includes(keyword.toLowerCase()) || (m.providerName ?? '').includes(keyword));
  const visible = typeFilter === 'all' ? filtered : filtered.filter((m) => m.type === typeFilter);
  /* 分组视图: 按模型类型聚合 */
  const groups = typeOptions.length
    ? typeOptions.map((t) => ({ type: t.code, name: t.name, list: visible.filter((m) => m.type === t.code) })).filter((g) => g.list.length)
    : Array.from(new Set(visible.map((m) => m.type))).map((t) => ({ type: t, name: typeLabelOf(t), list: visible.filter((m) => m.type === t) }));

  const activeProviders = providers.filter((p) => p.status === 'active');

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold text-balance">模型目录</h1>
          <p className="text-sm text-muted-foreground mt-1">供应商下的模型条目：编码 / 展示名 / 类型 / 默认 / 计价倍率 / 启停</p>
        </div>
        <div className="flex gap-2 shrink-0">
          <Button variant="outline" onClick={reload}><RefreshCw className="h-4 w-4 mr-2" />刷新</Button>
          <Button variant="outline" onClick={() => setTypeOptOpen(true)}><Settings2 className="h-4 w-4 mr-2" />类型选项</Button>
          <Button onClick={openCreate}><Plus className="h-4 w-4 mr-2" />添加模型</Button>
        </div>
      </div>

      <div className="flex flex-col md:flex-row gap-3 md:items-center">
        <div className="relative flex-1 min-w-0 max-w-sm">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索模型 / 编码 / 供应商…" className="pl-8" />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <SelectTrigger className="w-[170px] h-9 text-sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部类型（{models.length}）</SelectItem>
              {typeOptions.map((t) => (
                <SelectItem key={t.code} value={t.code}>
                  {t.name}（{models.filter((m) => m.type === t.code).length}）
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant={grouped ? 'default' : 'outline'} size="sm" className="h-9 gap-1" onClick={() => setGrouped((g) => !g)}>
            <LayoutGrid className="h-4 w-4" />{grouped ? '分组视图' : '平铺视图'}
          </Button>
        </div>
      </div>

      {/* 加载失败错误态: 与"目录为空"明确区分，提示重试 */}
      {loadError && (
        <Card className="border-destructive/50 bg-destructive/5">
          <CardContent className="py-6 flex flex-col items-center gap-3 text-center">
            <p className="text-sm text-destructive">模型目录加载失败：{loadError}</p>
            <p className="text-xs text-muted-foreground">数据仍在数据库中，通常是网络抖动或登录态过期所致，点击重试即可恢复</p>
            <Button variant="outline" size="sm" onClick={() => { void reload(); }}><RefreshCw className="h-4 w-4 mr-2" />重试加载</Button>
          </CardContent>
        </Card>
      )}

      {/* 分组视图: 按类型聚合展示 */}
      {grouped && (
        <div className="space-y-4">
          {groups.map((g) => (
            <Card key={g.type} className="shadow-card">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm flex items-center gap-2">
                  <span className="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-primary">
                    {(() => { const I = typeMeta[g.type]?.icon ?? Cpu; return <I className="h-3.5 w-3.5" />; })()}
                  </span>
                  {g.name}
                  <Badge variant="secondary" className="border-0">{g.list.length}</Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <div className="w-full max-w-full overflow-x-auto bg-card">
                  <Table className="[&>div]:max-w-full">
                    <TableHeader>
                      <TableRow>
                        <TableHead className="whitespace-nowrap">模型名称</TableHead>
                        <TableHead className="whitespace-nowrap">编码</TableHead>
                        <TableHead className="whitespace-nowrap">供应商</TableHead>
                        <TableHead className="whitespace-nowrap">渠道</TableHead>
                        <TableHead className="whitespace-nowrap">倍率</TableHead>
                        <TableHead className="whitespace-nowrap">状态</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {g.list.map((m) => (
                        <TableRow key={m.id}>
                          <TableCell className="whitespace-nowrap font-medium">
                            {m.name}{!!m.isDefault && <Badge className="text-[10px] px-1.5 ml-1">默认</Badge>}
                          </TableCell>
                          <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">{m.code}</TableCell>
                          <TableCell className="whitespace-nowrap">{m.providerName ?? '—'}</TableCell>
                          <TableCell className="whitespace-nowrap">
                            <button type="button" onClick={() => setChannelModel({ id: m.id, name: m.name, type: m.type })} className="inline-flex items-center gap-1 text-xs text-primary hover:underline underline-offset-2">
                              <Layers className="h-3.5 w-3.5" />
                              {m.channels != null ? `${m.channels.enabled ?? 0}/${m.channels.total ?? 0} 个` : '配置渠道'}
                            </button>
                          </TableCell>
                          <TableCell className="whitespace-nowrap font-mono text-xs">×{m.priceRate}</TableCell>
                          <TableCell className="whitespace-nowrap">
                            <Badge variant={m.status === 'enabled' ? 'default' : 'secondary'} className="text-[10px]">{m.status === 'enabled' ? '启用' : '停用'}</Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          ))}
          {!groups.length && (
            <Card className="shadow-card"><CardContent className="py-10 text-center text-muted-foreground text-sm">当前筛选下暂无模型</CardContent></Card>
          )}
        </div>
      )}

      <Card className={`shadow-card ${grouped ? 'hidden' : ''}`}>
        <CardHeader className="pb-3"><CardTitle className="text-base">模型条目（{visible.length}）</CardTitle></CardHeader>
        <CardContent className="p-0">
          <div className="w-full max-w-full overflow-x-auto bg-card">
            <Table className="[&>div]:max-w-full">
              <TableHeader>
                <TableRow>
                  <TableHead className="whitespace-nowrap">模型名称</TableHead>
                  <TableHead className="whitespace-nowrap">编码</TableHead>
                  <TableHead className="whitespace-nowrap">供应商</TableHead>
                  <TableHead className="whitespace-nowrap">类型</TableHead>
                  <TableHead className="whitespace-nowrap">渠道</TableHead>
                  <TableHead className="whitespace-nowrap">倍率</TableHead>
                  <TableHead className="whitespace-nowrap">状态</TableHead>
                  <TableHead className="whitespace-nowrap text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground py-10">加载中…</TableCell></TableRow>
                ) : !visible.length ? (
                  <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground py-10">暂无模型，可在「模型供应商」页拉取或手动添加</TableCell></TableRow>
                ) : visible.map((m) => {
                  const Icon = typeMeta[m.type]?.icon ?? Cpu;
                  return (
                    <TableRow key={m.id}>
                      <TableCell className="whitespace-nowrap font-medium">
                        <span className="flex items-center gap-2">
                          <Icon className="h-4 w-4 text-primary shrink-0" />
                          {m.name}
                          {!!m.isDefault && <Badge className="text-[10px] px-1.5">默认</Badge>}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">{m.code}</TableCell>
                      <TableCell className="whitespace-nowrap">{m.providerName ?? '—'}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        <span className="flex flex-wrap items-center gap-1">
                          {typeMeta[m.type]?.label ?? m.type}
                          {m.type === 'video' && parseSubTypes(m.videoSubType).map((st) => (
                            <Badge key={st} variant="outline" className="text-[10px] px-1.5 border-primary/30 text-primary">{videoSubTypeMeta[st]?.label ?? st}</Badge>
                          ))}
                          {m.type === 'video' && !!m.maxDuration && (
                            <Badge variant="outline" className="text-[10px] px-1.5 text-muted-foreground">≤{m.maxDuration}s</Badge>
                          )}
                        </span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setChannelModel({ id: m.id, name: m.name, type: m.type })}
                          className="inline-flex items-center gap-1 text-xs text-primary hover:underline underline-offset-2"
                        >
                          <Layers className="h-3.5 w-3.5" />
                          {m.channels != null ? `${m.channels.enabled ?? 0}/${m.channels.total ?? 0} 个` : '配置渠道'}
                        </button>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">×{m.priceRate}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Badge variant={m.status === 'enabled' ? 'default' : 'secondary'} className="text-[10px]">
                          {m.status === 'enabled' ? '启用' : '停用'}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right">
                        <span className="flex gap-1 justify-end items-center">
                          <Switch checked={m.status === 'enabled'} onCheckedChange={() => toggleStatus(m)} />
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => openEdit(m)}><Pencil className="h-3 w-3" /></Button>
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-destructive hover:text-destructive" onClick={() => handleDelete(m)}><Trash2 className="h-3 w-3" /></Button>
                        </span>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg max-h-[90dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editId ? '编辑模型' : '添加模型'}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>所属供应商</Label>
              <Select value={form.providerId} onValueChange={(v) => setForm((f) => ({ ...f, providerId: v }))} disabled={!!editId}>
                <SelectTrigger><SelectValue placeholder="选择供应商" /></SelectTrigger>
                <SelectContent>
                  {activeProviders.length ? activeProviders.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.name}（{typeMeta[p.type]?.label}）</SelectItem>
                  )) : <SelectItem value="none">暂无启用的供应商</SelectItem>}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>模型编码（code）</Label>
              <Input value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} placeholder="例如 gpt-4o / seedance-2.0" className="font-mono" disabled={!!editId} />
            </div>
            <div className="space-y-2">
              <Label>展示名称</Label>
              <Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="例如 GPT-4o / 即梦视频 2.1" />
            </div>
            <div className="space-y-2">
              <Label>上游模型名（upstream_model）</Label>
              <Input value={form.upstreamModel} onChange={(e) => setForm((f) => ({ ...f, upstreamModel: e.target.value }))} placeholder="留空则用模型编码提交" className="font-mono" />
              <p className="text-xs text-muted-foreground">拉取的模型名与上游不一致时，在此填写提交给第三方的枚举值（如 viduq2-pro、v3.0）。留空则用模型编码提交。</p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>模型类型</Label>
                <Select value={form.type} onValueChange={(v) => setForm((f) => ({ ...f, type: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(typeOptions.length ? typeOptions.map((t) => ({ code: t.code, name: t.name })) : Object.entries(typeMeta).map(([k, m]) => ({ code: k, name: m.label }))).map((t) => (
                      <SelectItem key={t.code} value={t.code}>{t.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>计价倍率</Label>
                <Input type="number" step="0.1" value={form.priceRate} onChange={(e) => setForm((f) => ({ ...f, priceRate: e.target.value }))} placeholder="1.0" />
              </div>
            </div>
            {form.type === 'video' && (
              <div className="space-y-2">
                <Label>视频子类型（工作模式）· 可多选</Label>
                {/* [v151] 单值 Select → 多选按钮组：一个模型可同时具备多种工作模式
                    （如 Seedance 同时支持「首尾帧」与「参考生视频」），存逗号分隔值 */}
                <div className="flex flex-wrap gap-1.5">
                  {Object.entries(videoSubTypeMeta).map(([k, m]) => {
                    const on = parseSubTypes(form.videoSubType).includes(k);
                    return (
                      <button
                        key={k}
                        type="button"
                        title={m.hint}
                        onClick={() => setForm((f) => {
                          const cur = parseSubTypes(f.videoSubType);
                          const next = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k];
                          /* 保持 videoSubTypeMeta 的声明顺序，便于比对与排查 */
                          const ordered = Object.keys(videoSubTypeMeta).filter((x) => next.includes(x));
                          return { ...f, videoSubType: ordered.join(',') };
                        })}
                        className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${
                          on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:border-primary/50'
                        }`}
                      >{m.label}</button>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground">
                  决定该模型在视频生成台「生成模式」下拉中的归属（可多选，一个模型可同时支持多种模式）。未选择时前端回退按编码后缀识别（仅兼容旧数据）。
                  {!!form.videoSubType && (
                    <> 当前：{parseSubTypes(form.videoSubType).map((k) => videoSubTypeMeta[k]?.label ?? k).join(' / ')}</>
                  )}
                </p>
                <div className="space-y-2 pt-2">
                  <Label>最大视频时长（秒）</Label>
                  <Input type="number" min={1} value={form.maxDuration} onChange={(e) => setForm((f) => ({ ...f, maxDuration: e.target.value }))} placeholder="默认 15（Seedance 2.5 可填 30）" />
                  <p className="text-xs text-muted-foreground">
                    视频时长钳制上限：留空则按模型族回退（Seedance 2.5 / sora 2.5 系列=30s，其余=15s）。
                    {form.maxDuration && Number(form.maxDuration) > 0 && `当前配置：${Number(form.maxDuration)}s`}
                  </p>
                </div>
              </div>
            )}
            <div className="flex items-center justify-between">
              <Label>设为该类型默认模型</Label>
              <Switch checked={form.isDefault} onCheckedChange={(v) => setForm((f) => ({ ...f, isDefault: v }))} />
            </div>
            <div className="flex items-center justify-between">
              <Label>启用状态</Label>
              <Switch checked={form.status === 'enabled'} onCheckedChange={(v) => setForm((f) => ({ ...f, status: v ? 'enabled' : 'disabled' }))} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>取消</Button>
            <Button onClick={handleSubmit}>{editId ? '保存' : '添加'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 渠道管理弹窗（多渠道 + 优先级 + 故障转移） */}
      <ChannelsDialog
        open={!!channelModel}
        model={channelModel}
        providers={providers}
        onClose={() => { setChannelModel(null); void reload(); }}
      />

      {/* 模型类型选项配置弹窗 */}
      <TypeOptionsDialog open={typeOptOpen} onClose={() => setTypeOptOpen(false)} onChanged={() => void reload()} />
    </div>
  );
};
