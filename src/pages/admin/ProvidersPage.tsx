/* 管理后台: 模型供应商管理（含自定义 Token 平台/中转网关接入） */
import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity, AudioLines, Cpu, DownloadCloud, FileCog, Image as ImageIcon, KeyRound, Lightbulb,
  Pencil, Plug, Plus, RefreshCw, Search, Trash2, Video, Wand2,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useApp } from '@/contexts/AppContext';
import { api } from '@/services/api';
import { toast } from 'sonner';
import type { ModelProvider, ModelTypeOption, ProviderAuthType, ProviderProtocol } from '@/types';
import { FetchModelsDialog } from './FetchModelsDialog';

const typeMeta: Record<string, { label: string; icon: React.ElementType; cls: string }> = {
  llm: { label: 'LLM 文本', icon: Cpu, cls: 'border-primary/50 text-primary' },
  chat: { label: '文本对话', icon: Cpu, cls: 'border-primary/50 text-primary' },
  completion: { label: '文本生成', icon: Cpu, cls: 'border-primary/50 text-primary' },
  image: { label: '图像生成', icon: ImageIcon, cls: 'border-chart-3/60 text-chart-3' },
  video: { label: '视频生成', icon: Video, cls: 'border-chart-4/60 text-chart-4' },
  tts: { label: '语音合成', icon: AudioLines, cls: 'border-chart-5/60 text-chart-5' },
  asr: { label: '语音识别', icon: AudioLines, cls: 'border-chart-5/60 text-chart-5' },
  audio: { label: '音频生成', icon: AudioLines, cls: 'border-chart-5/60 text-chart-5' },
  embedding: { label: '嵌入向量', icon: Cpu, cls: 'border-primary/50 text-primary' },
  vision: { label: '图像理解', icon: ImageIcon, cls: 'border-chart-3/60 text-chart-3' },
  reasoning: { label: '推理模型', icon: Lightbulb, cls: 'border-primary/50 text-primary' },
  '3d': { label: '文生3D', icon: Plug, cls: 'border-chart-4/60 text-chart-4' },
};

const authLabel: Record<ProviderAuthType, string> = {
  bearer: 'OpenAI 兼容 Bearer Token',
  'api-key': 'API-Key Header',
  custom: '自定义 Header',
};
const protocolLabel: Record<ProviderProtocol, string> = { openai: 'OpenAI 兼容（chat completions）', native: '厂商原生', 'dashscope-video': 'DashScope 原生视频', 'ark-video': '火山方舟 Ark 视频' };

interface FormState {
  name: string; type: string; apiUrl: string; apiKey: string; models: string;
  authType: ProviderAuthType; customHeaderName: string; customHeaderValue: string;
  protocol: ProviderProtocol; remark: string; status: 'active' | 'inactive';
}

const emptyForm: FormState = {
  name: '', type: 'chat', apiUrl: '', apiKey: '', models: '',
  authType: 'bearer', customHeaderName: '', customHeaderValue: '',
  protocol: 'openai', remark: '', status: 'active',
};

export const ProvidersPage: React.FC = () => {
  /* 拉取模型弹窗目标供应商 */
  const [fetchTarget, setFetchTarget] = useState<ModelProvider | null>(null);
  const { providers, addProvider, updateProvider, deleteProvider, testProvider, reloadProviders } = useApp();
  const [keyword, setKeyword] = useState('');
  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [fetching, setFetching] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);

  /* 直接测连接（表单内未保存也可测） */
  const [preTesting, setPreTesting] = useState(false);
  const testInline = async () => {
    if (!/^https?:\/\//.test(form.apiUrl.trim())) { toast.error('请先填写以 http(s):// 开头的 Base URL'); return; }
    const editing = providers.find((p) => p.id === editId);
    /* 编辑已有供应商且未填新 key 时，用库中已保存密钥测试（避免空 key 导致 401 误报） */
    if (editId && editing?.hasKey && !form.apiKey.trim()) {
      toast.info('使用已保存的密钥测试…');
      setPreTesting(true);
      try {
        const r = await api.testProvider(editId);
        toast.success(`连通正常 · 延迟 ${r.latency}ms · 发现 ${r.modelCount} 个模型`);
      } catch (e) { toast.error(e instanceof Error ? e.message : '测试失败'); }
      setPreTesting(false);
      return;
    }
    setPreTesting(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (form.apiKey && form.authType === 'bearer') headers.Authorization = `Bearer ${form.apiKey}`;
      if (form.apiKey && form.authType === 'api-key') { headers['X-API-Key'] = form.apiKey; headers['api-key'] = form.apiKey; }
      if (form.authType === 'custom' && form.customHeaderName) headers[form.customHeaderName] = form.customHeaderValue || form.apiKey;
      const base = form.apiUrl.trim().replace(/\/+$/, '');
      const endpoints = /\/v\d+$/.test(base) ? [`${base}/models`] : [`${base}/v1/models`, `${base}/models`];
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 10000);
      const started = Date.now();
      let res: Response | null = null;
      for (const ep of endpoints) {
        try {
          res = await fetch(ep, { headers, signal: ctl.signal });
          if (res && res.ok) break;
          if (res && (res.status === 401 || res.status === 403)) break;
        } catch (e) { throw e; }
      }
      clearTimeout(timer);
      if (!res) { toast.error('请求未发出'); return; }
      if (res.status === 401 || res.status === 403) { toast.error('鉴权失败：请检查 API Key 与鉴权方式'); return; }
      if (res.status === 404) { toast.error('404：网关不支持模型列表接口，请确认路径'); return; }
      if (!res.ok) { toast.error(`服务端返回 HTTP ${res.status}`); return; }
      const data = await res.json().catch(() => null);
      const list = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
      toast.success(`连接成功 · 延迟 ${Date.now() - started}ms · 发现 ${list.length} 个模型`);
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      toast.error(msg.includes('abort') ? '连接超时（10s）：请检查 Base URL 与网络' : `连接失败：${msg}`);
    }
    setPreTesting(false);
  };

  const openCreate = () => { setEditId(null); setForm(emptyForm); setOpen(true); };
  const openEdit = (p: ModelProvider) => {
    const ch = p.customHeaders ?? {};
    const [hn, hv] = [Object.keys(ch)[0] ?? '', Object.values(ch)[0] ?? ''];
    setEditId(p.id);
    setForm({
      name: p.name, type: p.type, apiUrl: p.apiUrl, apiKey: '', models: (p.models ?? []).join(', '),
      authType: p.authType ?? 'bearer', customHeaderName: hn, customHeaderValue: hv,
      protocol: p.protocol ?? 'openai', remark: p.remark ?? '', status: p.status,
    });
    setOpen(true);
  };

  const customHeaders = form.authType === 'custom' && form.customHeaderName.trim()
    ? { [form.customHeaderName.trim()]: form.customHeaderValue.trim() } : undefined;

  const handleSubmit = async () => {
    if (!form.name.trim()) { toast.error('请填写供应商名称'); return; }
    if (!/^https?:\/\//.test(form.apiUrl.trim())) { toast.error('Base URL 需以 http:// 或 https:// 开头'); return; }
    const models = form.models.split(/[,，\s]+/).filter(Boolean);
    if (editId) {
      await updateProvider(editId, {
        name: form.name.trim(), type: form.type as ModelProvider['type'], apiUrl: form.apiUrl.trim(), models,
        authType: form.authType, protocol: form.protocol, remark: form.remark,
        status: form.status, ...(customHeaders ? { customHeaders } : {}), ...(form.apiKey ? { apiKey: form.apiKey } : {}),
      });
    } else {
      await addProvider({
        name: form.name.trim(), type: form.type as ModelProvider['type'], apiUrl: form.apiUrl.trim(), models, status: form.status,
        apiKey: form.apiKey, authType: form.authType, protocol: form.protocol,
        remark: form.remark, ...(customHeaders ? { customHeaders } : {}),
      });
    }
    setOpen(false);
    setForm(emptyForm);
    setEditId(null);
  };

  const handleTest = async (id: string) => {
    setTesting(id);
    try {
      const r = await api.testProvider(id);
      toast.success(`连通正常 · 延迟 ${r.latency}ms · 发现 ${r.modelCount} 个模型`);
    } catch (e) { toast.error(e instanceof Error ? e.message : '测试失败'); }
    setTesting(null);
  };

  const handleFetchModels = async (id: string) => {
    /* 打开拉取弹窗（展示推断类型可编辑列表，批量保存由弹窗完成） */
    setFetchTarget(providers.find((p) => p.id === id) ?? null);
  };

  const filtered = providers.filter((p) => p.name.includes(keyword) || (p.models ?? []).some((m) => m.toLowerCase().includes(keyword.toLowerCase())));

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold text-balance">模型供应商管理</h1>
          <p className="text-sm text-muted-foreground mt-1">统一配置模型与密钥、定价倍率、启用状态 · 支持自有 Token 平台 / 中转网关</p>
        </div>
        <Button className="shrink-0" onClick={openCreate}><Plus className="h-4 w-4 mr-2" />接入新供应商</Button>
      </div>

      {/* 我的自定义平台引导 */}
      <Card className="border-primary/30 bg-primary/5">
        <CardHeader className="pb-2"><CardTitle className="text-sm flex items-center gap-2"><Lightbulb className="h-4 w-4 text-primary" />我的自定义平台 · 接入指引</CardTitle></CardHeader>
        <CardContent className="text-sm text-muted-foreground space-y-1.5">
          <p>① 适用于<b className="text-foreground">自有 Token 平台、中转网关、云厂商 OpenAI 兼容端点</b>（单一 Base URL + API Key 转发多个模型）。</p>
          <p>② Base URL 填到根路径或 /v1，如 <code className="font-mono text-xs bg-muted px-1 rounded">https://api.example.com/v1</code>；保存后可用「拉取模型」自动导入网关模型列表。</p>
          <p>③ 鉴权方式按平台要求选择：OpenAI 兼容 Bearer Token / API-Key Header / 自定义 Header（填写网关要求的 Header 名与值）。</p>
          <p>④ API Key 加密存储且不回显；协议默认 OpenAI 兼容（chat completions），厂商原生可后续扩展。</p>
        </CardContent>
      </Card>

      <div className="relative max-w-sm">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索供应商 / 模型…" className="pl-8" />
      </div>

      <Card className="shadow-card">
        <CardContent className="p-0">
          <div className="w-full max-w-full overflow-x-auto bg-card">
            <Table className="[&>div]:max-w-full">
              <TableHeader>
                <TableRow>
                  <TableHead className="whitespace-nowrap">供应商</TableHead>
                  <TableHead className="whitespace-nowrap">类型</TableHead>
                  <TableHead className="whitespace-nowrap">Base URL</TableHead>
                  <TableHead className="whitespace-nowrap">鉴权</TableHead>
                  <TableHead className="whitespace-nowrap">密钥</TableHead>
                  <TableHead className="whitespace-nowrap">可用模型</TableHead>
                  <TableHead className="whitespace-nowrap">状态</TableHead>
                  <TableHead className="whitespace-nowrap text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!filtered.length ? (
                  <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground py-10">暂无供应商，点击右上角接入</TableCell></TableRow>
                ) : filtered.map((p) => {
                  const meta = typeMeta[p.type];
                  const Icon = meta?.icon ?? Cpu;
                  return (
                    <TableRow key={p.id}>
                      <TableCell className="whitespace-nowrap">
                        <span className="flex items-center gap-2 font-medium">
                          <Icon className="h-4 w-4 text-primary shrink-0" />
                          {p.name}
                          {p.protocol === 'native' && <Badge variant="outline" className="text-[10px]">原生</Badge>}
                        </span>
                        {p.remark && <p className="text-[10px] text-muted-foreground mt-0.5 max-w-[180px] truncate">{p.remark}</p>}
                      </TableCell>
                      <TableCell className="whitespace-nowrap"><Badge variant="outline" className={meta?.cls ?? ''}>{meta?.label ?? p.type}</Badge></TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground max-w-[220px] truncate">{p.apiUrl}</TableCell>
                      <TableCell className="whitespace-nowrap text-xs">{authLabel[p.authType ?? 'bearer']}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Badge variant={p.hasKey ? 'secondary' : 'outline'} className="text-[10px] gap-1">
                          <KeyRound className="h-3 w-3" />{p.hasKey ? '已配置' : '未配置'}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <span className="text-xs text-muted-foreground">{p.models?.length ?? 0} 个</span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Badge variant={p.status === 'active' ? 'default' : 'secondary'} className="text-[10px]">
                          {p.status === 'active' ? '启用' : '停用'}
                        </Badge>
                        {p.testStatus && p.testStatus !== 'untested' && (
                          <Badge variant="outline" className={`text-[10px] ml-1 ${p.testStatus === 'passed' ? 'border-success/60 text-success' : 'border-destructive/60 text-destructive'}`}>
                            {p.testStatus === 'passed' ? '测试通过' : '测试失败'}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-right">
                        <span className="flex gap-1 justify-end">
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={testing === p.id} onClick={() => handleTest(p.id)}>
                            {testing === p.id ? <RefreshCw className="h-3 w-3 mr-1 animate-spin" /> : <Activity className="h-3 w-3 mr-1" />}测试
                          </Button>
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={fetching === p.id} onClick={() => handleFetchModels(p.id)}>
                            {fetching === p.id ? <RefreshCw className="h-3 w-3 mr-1 animate-spin" /> : <DownloadCloud className="h-3 w-3 mr-1" />}拉取模型
                          </Button>
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => openEdit(p)}><Pencil className="h-3 w-3" /></Button>
                          <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-destructive hover:text-destructive" onClick={() => deleteProvider(p.id)}><Trash2 className="h-3 w-3" /></Button>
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

      <p className="text-xs text-muted-foreground flex items-center gap-1 flex-wrap">
        <Wand2 className="h-3.5 w-3.5 shrink-0" />拉取模型后自动进入
        <Link to="/admin/models" className="text-primary underline-offset-2 hover:underline">模型目录</Link>
        管理（编码/名称/类型/默认/倍率/启停）
      </p>

      {/* 新建/编辑供应商弹窗 */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editId ? '编辑供应商' : '接入新供应商'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>供应商名称</Label>
              <Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="例如：我的 Token 平台 / 某中转网关" />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>供应商类型</Label>
                <Select value={form.type} onValueChange={(v) => setForm((f) => ({ ...f, type: v }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {Object.entries(typeMeta).map(([k, m]) => (
                      <SelectItem key={k} value={k}>{m.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>协议</Label>
                <Select value={form.protocol} onValueChange={(v) => setForm((f) => ({ ...f, protocol: v as ProviderProtocol }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="openai">OpenAI 兼容</SelectItem>
                    <SelectItem value="native">厂商原生</SelectItem>
                    <SelectItem value="dashscope-video">DashScope 原生视频</SelectItem>
                    <SelectItem value="ark-video">火山方舟 Ark 视频</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label>Base URL（支持自定义路径）</Label>
              <Input value={form.apiUrl} onChange={(e) => setForm((f) => ({ ...f, apiUrl: e.target.value }))} placeholder="https://api.example.com/v1" className="font-mono" />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>鉴权方式</Label>
                <Select value={form.authType} onValueChange={(v) => setForm((f) => ({ ...f, authType: v as ProviderAuthType }))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="bearer">OpenAI 兼容 Bearer Token</SelectItem>
                    <SelectItem value="api-key">API-Key Header</SelectItem>
                    <SelectItem value="custom">自定义 Header</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>API Key{editId ? '（留空则不修改）' : ''}</Label>
                <Input type="password" value={form.apiKey} onChange={(e) => setForm((f) => ({ ...f, apiKey: e.target.value }))} placeholder={editId && (providers.find((p) => p.id === editId)?.hasKey) ? '已配置，留空不修改' : 'sk-…'} className="font-mono" />
                {editId && providers.find((p) => p.id === editId)?.hasKey && !form.apiKey.trim() && (
                  <p className="text-[11px] text-muted-foreground">未填写新密钥时，测试连接将使用已保存的密钥</p>
                )}
              </div>
            </div>
            {form.authType === 'custom' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>自定义 Header 名</Label>
                  <Input value={form.customHeaderName} onChange={(e) => setForm((f) => ({ ...f, customHeaderName: e.target.value }))} placeholder="例如 X-Auth-Token" className="font-mono" />
                </div>
                <div className="space-y-2">
                  <Label>Header 值</Label>
                  <Input type="password" value={form.customHeaderValue} onChange={(e) => setForm((f) => ({ ...f, customHeaderValue: e.target.value }))} placeholder="网关要求的鉴权值" className="font-mono" />
                </div>
              </div>
            )}
            <div className="space-y-2">
              <Label>初始模型列表（逗号分隔，保存后可「拉取模型」自动导入）</Label>
              <Textarea rows={2} value={form.models} onChange={(e) => setForm((f) => ({ ...f, models: e.target.value }))} placeholder="gpt-4o, claude-3-5-sonnet, gemini-2.0-flash" className="font-mono text-xs" />
            </div>
            <div className="space-y-2">
              <Label>备注</Label>
              <Input value={form.remark} onChange={(e) => setForm((f) => ({ ...f, remark: e.target.value }))} placeholder="例如：自有 Token 平台，2026-01 接入" />
            </div>
            <div className="flex items-center justify-between">
              <Label>启用状态</Label>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">{form.status === 'active' ? '启用' : '停用'}</span>
                <Switch checked={form.status === 'active'} onCheckedChange={(v) => setForm((f) => ({ ...f, status: v ? 'active' : 'inactive' }))} />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>取消</Button>
            <Button variant="outline" disabled={preTesting} onClick={testInline}>
              {preTesting ? <RefreshCw className="h-4 w-4 mr-2 animate-spin" /> : <Plug className="h-4 w-4 mr-2" />}
              测试连接
            </Button>
            <Button onClick={handleSubmit}>{editId ? '保存' : '接入'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 拉取模型弹窗: 推断类型可编辑 + 批量保存 */}
      <FetchModelsDialog
        open={!!fetchTarget}
        providerId={fetchTarget?.id ?? ''}
        providerName={fetchTarget?.name ?? ''}
        onClose={() => setFetchTarget(null)}
        onSaved={() => void reloadProviders()}
      />
    </div>
  );
};
