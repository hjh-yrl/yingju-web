/* 租户子后台: 本租户可用模型配置（从平台已启用模型池勾选开放） */
import React, { useCallback, useEffect, useState } from 'react';
import { AudioLines, CheckCheck, Cpu, Image as ImageIcon, RefreshCw, Video } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/services/api';
import { toast } from 'sonner';
import type { CatalogModel } from '@/types';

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
  vision: { label: '图像理解', icon: ImageIcon },
  reasoning: { label: '推理模型', icon: Cpu },
  '3d': { label: '文生3D', icon: Video },
};

export const TenantModelsPage: React.FC = () => {
  const [available, setAvailable] = useState<CatalogModel[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [avail, mine] = await Promise.all([api.tenantAvailableModels(), api.tenantModels()]);
      setAvailable(avail.models);
      setSelected(new Set(mine.models.map((m) => m.id)));
    } catch (e) { toast.error(e instanceof Error ? e.message : '加载失败'); }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const save = async () => {
    setSaving(true);
    try {
      await api.tenantSetModels(Array.from(selected));
      toast.success(`已保存：本租户开放 ${selected.size} 个模型`);
    } catch (e) { toast.error(e instanceof Error ? e.message : '保存失败'); }
    setSaving(false);
  };

  const group = (t: string) => {
    const list = available.filter((m) => m.type === t);
    return (
      <Card className="shadow-card">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            {(() => { const I = typeMeta[t]?.icon ?? Cpu; return <I className="h-4 w-4 text-primary" />; })()}
            {typeMeta[t]?.label ?? t}（{list.filter((m) => selected.has(m.id)).length}/{list.length}）
          </CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {list.length ? list.map((m) => (
            <label key={m.id} className="flex items-center gap-3 rounded-lg border p-3 min-h-12 cursor-pointer hover:bg-muted/50 has-[:checked]:border-primary has-[:checked]:bg-primary/5">
              <Checkbox checked={selected.has(m.id)} onCheckedChange={() => toggle(m.id)} />
              <span className="flex-1 min-w-0">
                <span className="flex items-center gap-1.5 font-medium text-sm">
                  {m.name}
                  {m.isDefault && <Badge className="text-[10px] px-1.5">默认</Badge>}
                </span>
                <span className="block text-xs text-muted-foreground font-mono truncate">{m.providerName} · {m.code}</span>
              </span>
            </label>
          )) : <p className="text-sm text-muted-foreground col-span-2 py-4">平台暂未启用该类型模型</p>}
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold text-balance">本租户可用模型</h1>
          <p className="text-sm text-muted-foreground mt-1">从平台已启用的模型池中勾选对本租户用户开放的模型；未配置时默认开放平台全部已启用模型</p>
        </div>
        <div className="flex gap-2 shrink-0">
          <Button variant="outline" onClick={load}><RefreshCw className="h-4 w-4 mr-2" />刷新</Button>
          <Button onClick={save} disabled={saving}>
            <CheckCheck className="h-4 w-4 mr-2" />保存配置（{selected.size}）
          </Button>
        </div>
      </div>

      {loading ? (
        <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">加载中…</CardContent></Card>
      ) : !available.length ? (
        <Card className="border-dashed">
          <CardContent className="py-10 text-center text-sm text-muted-foreground">平台暂未配置任何已启用模型，请联系平台管理员</CardContent>
        </Card>
      ) : (
        /* 按模型实际类型动态分组（支持 11 细分类型与后台自定义类型） */
        (() => {
          const types = Array.from(new Set(available.map((m) => m.type)));
          const first = types[0] ?? 'chat';
          return (
            <Tabs defaultValue={first}>
              <TabsList className="w-full flex flex-wrap h-auto">
                {types.map((k) => (
                  <TabsTrigger key={k} value={k} className="whitespace-nowrap">{typeMeta[k]?.label ?? k}（{available.filter((m) => m.type === k).length}）</TabsTrigger>
                ))}
              </TabsList>
              {types.map((k) => (
                <TabsContent key={k} value={k} className="mt-4">{group(k)}</TabsContent>
              ))}
            </Tabs>
          );
        })()
      )}
    </div>
  );
};
