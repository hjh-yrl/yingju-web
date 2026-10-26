/* 模型页（只读）: 普通用户查看管理员配置的可用模型 + 选择各节点绑定的模型（不可编辑供应商/密钥） */
import React, { useEffect, useState } from 'react';
import { Boxes, Captions, FileText, Film, Image as ImageIcon, Info, LayoutGrid, Mic, Package, ShieldCheck } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from 'sonner';
import { api } from '@/services/api';
import { NODE_NAME } from '@/services/constants';
import { useApp } from '@/contexts/AppContext';
import type { CatalogModel, WorkflowNodeId } from '@/types';

const typeIcon: Record<string, React.ElementType> = {
  llm: FileText, chat: FileText, completion: FileText, image: ImageIcon, video: Film,
  tts: Mic, asr: Mic, audio: Mic, embedding: FileText, vision: ImageIcon, reasoning: FileText, '3d': Film,
};

/* 节点 → 期望的模型类型（细分类型，多个兼容取值用于过滤存量数据） */
const nodeModelType: Record<WorkflowNodeId, string[]> = {
  script: ['chat', 'completion', 'reasoning', 'llm'],
  assets: ['image', 'vision'],
  storyboard: ['chat', 'reasoning', 'llm'],
  image: ['image'],
  video: ['video', '3d'],
  voice: ['tts', 'audio'],
  subtitle: ['chat', 'completion', 'llm'],
  export: ['video', '3d'],
};
/* 兼容旧粗分类映射（存量数据兜底） */
const typeLabel: Record<string, string> = {
  llm: 'LLM 文本', chat: '文本对话', completion: '文本生成', image: '图像生成', video: '视频生成',
  tts: '语音合成', asr: '语音识别', audio: '音频生成', embedding: '嵌入向量', vision: '图像理解', reasoning: '推理模型', '3d': '文生3D',
};

const NODE_ORDER: WorkflowNodeId[] = ['script', 'assets', 'storyboard', 'image', 'video', 'voice', 'subtitle', 'export'];

const nodeIcons: Record<WorkflowNodeId, React.ElementType> = {
  script: FileText, assets: Boxes, storyboard: LayoutGrid, image: ImageIcon,
  video: Film, voice: Mic, subtitle: Captions, export: Package,
};

export const ModelsPage: React.FC = () => {
  const { nodeConfigs, updateNodeConfig } = useApp();
  const [models, setModels] = useState<CatalogModel[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingNode, setSavingNode] = useState<WorkflowNodeId | null>(null);

  useEffect(() => {
    api.availableModels()
      .then((r) => setModels(r.models))
      .catch(() => setModels([]))
      .finally(() => setLoading(false));
  }, []);

  /* 选择节点绑定模型（仅可选管理员启用的模型，后端二次校验） */
  const bindNodeModel = async (nodeId: WorkflowNodeId, modelId: string) => {
    const m = models.find((x) => x.id === modelId || x.code === modelId);
    if (!m) return;
    setSavingNode(nodeId);
    try {
      await updateNodeConfig(nodeId, { providerId: m.providerId, modelId: m.code });
      toast.success(`「${NODE_NAME[nodeId]}」已绑定模型：${m.name}`);
    } catch (e) { toast.error(e instanceof Error ? e.message : '绑定失败'); }
    setSavingNode(null);
  };

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold text-balance">可用模型</h1>
          <p className="text-sm text-muted-foreground mt-1">由平台管理员统一配置下发，各节点可直接选择使用</p>
        </div>
        <Badge variant="secondary" className="shrink-0 gap-1 py-1.5">
          <ShieldCheck className="h-3.5 w-3.5" /> 只读视图
        </Badge>
      </div>

      <Card className="border-primary/30 bg-primary/5">
        <CardContent className="p-4 flex gap-3 items-start">
          <Info className="h-4 w-4 text-primary shrink-0 mt-0.5" />
          <p className="text-sm text-muted-foreground">
            模型供应商、API 密钥与计费倍率由平台管理员在超级后台统一管理；如需接入新的模型或网关，请联系平台管理员。
          </p>
        </CardContent>
      </Card>

      <Tabs defaultValue="list">
        <TabsList className="grid w-full grid-cols-2 md:w-auto">
          <TabsTrigger value="list">可用模型列表</TabsTrigger>
          <TabsTrigger value="nodes">节点模型绑定</TabsTrigger>
        </TabsList>

        <TabsContent value="list" className="mt-4">
          <Card className="shadow-card">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">可用模型（{models.length}）</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="w-full max-w-full overflow-x-auto bg-card">
                <Table className="[&>div]:max-w-full">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="whitespace-nowrap">模型名称</TableHead>
                      <TableHead className="whitespace-nowrap">模型编码</TableHead>
                      <TableHead className="whitespace-nowrap">类型</TableHead>
                      <TableHead className="whitespace-nowrap">供应商</TableHead>
                      <TableHead className="whitespace-nowrap">状态</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loading ? (
                      <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground py-10">加载中…</TableCell></TableRow>
                    ) : !models.length ? (
                      <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground py-10">暂无可用模型，请联系管理员配置</TableCell></TableRow>
                    ) : (
                      models.map((m) => {
                        const Icon = typeIcon[m.type] ?? FileText;
                        return (
                          <TableRow key={m.id}>
                            <TableCell className="whitespace-nowrap font-medium">
                              <span className="flex items-center gap-2">
                                <Icon className="h-4 w-4 text-primary shrink-0" />
                                {m.name}
                                {m.isDefault && <Badge className="text-[10px] px-1.5">默认</Badge>}
                              </span>
                            </TableCell>
                            <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">{m.code}</TableCell>
                            <TableCell className="whitespace-nowrap">{typeLabel[m.type] ?? m.type}</TableCell>
                            <TableCell className="whitespace-nowrap">{m.providerName ?? '—'}</TableCell>
                            <TableCell className="whitespace-nowrap">
                              <Badge variant={m.status === 'enabled' ? 'default' : 'secondary'} className="text-[10px]">
                                {m.status === 'enabled' ? '已启用' : '已停用'}
                              </Badge>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="nodes" className="mt-4">
          <Card className="shadow-card">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">节点模型绑定</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="w-full max-w-full overflow-x-auto bg-card">
                <Table className="[&>div]:max-w-full">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="whitespace-nowrap">工作流节点</TableHead>
                      <TableHead className="whitespace-nowrap">模型类型</TableHead>
                      <TableHead className="whitespace-nowrap">绑定模型（管理员已启用）</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {NODE_ORDER.map((id) => {
                      const Icon = nodeIcons[id];
                      const mt = nodeModelType[id];
                      const list = models.filter((m) => mt.includes(m.type));
                      const bound = list.find((m) => m.code === nodeConfigs[id]?.modelId);
                      return (
                        <TableRow key={id}>
                          <TableCell className="whitespace-nowrap font-medium">
                            <span className="flex items-center gap-2"><Icon className="h-4 w-4 text-primary shrink-0" />{NODE_NAME[id]}</span>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">{typeLabel[mt[0]] ?? mt[0]}</TableCell>
                          <TableCell className="whitespace-nowrap">
                            <Select
                              value={bound?.id ?? ''}
                              onValueChange={(v) => bindNodeModel(id, v)}
                              disabled={savingNode === id || !list.length}
                            >
                              <SelectTrigger className="h-8 w-[240px] text-xs">
                                <SelectValue placeholder={list.length ? '请选择模型' : '暂无可用模型'} />
                              </SelectTrigger>
                              <SelectContent>
                                {list.map((m) => (
                                  <SelectItem key={m.id} value={m.id}>
                                    {m.name}{m.isDefault ? '（默认）' : ''} · {m.providerName}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
          <p className="text-xs text-muted-foreground">绑定范围仅限管理员启用的模型；密钥、Base URL、计费倍率等由平台统一管理，此处不可见/不可改。</p>
        </TabsContent>
      </Tabs>
    </div>
  );
};
