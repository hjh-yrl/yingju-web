/* 节点2: 素材资产生成（场地/人物/道具） */
import React, { useState } from 'react';
import { ArrowRight, Boxes, ImageOff, Loader2, MapPin, Plus, RefreshCw, Sparkles, Trash2, User, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useApp } from '@/contexts/AppContext';
import { generateAssetsDemo, uid } from '@/services/constants';
import type { Asset, AssetKind } from '@/types';
import type { NodeProps } from './ScriptNode';

/* 图片池（生成后由真实素材 URL 替换） */
const IMAGE_POOL: Record<AssetKind, string[]> = {
  场地: ['https://miaoda-site-img.cdn.bcebos.com/images/baidu_image_search_26ba400b-5f8a-4d30-b2e6-0fa2073b7d19.jpg', 'https://miaoda-site-img.cdn.bcebos.com/images/baidu_image_search_6695fb48-cfdb-4e39-b43b-c8b3baf1a7cb.jpg', 'https://miaoda-image.cdn.bcebos.com/img/corpus/b86d274e90ef440aa1bdb2c228f9b0f0.jpg'],
  人物: ['https://miaoda-image.bj.bcebos.com/pexel_round1/01/pexels_805882_4281921.jpg', 'https://miaoda-site-img.cdn.bcebos.com/images/baidu_image_search_7082c972-e2d1-431a-95d6-60377303a110.jpg', 'https://miaoda-site-img.cdn.bcebos.com/images/baidu_image_search_58421c3c-fca3-4465-a03f-3a90197c8569.jpg'],
  道具: ['https://miaoda-site-img.cdn.bcebos.com/images/baidu_image_search_6f4b1f24-397c-4dc4-8cad-445c027f306f.jpg', 'https://miaoda-site-img.cdn.bcebos.com/images/baidu_image_search_6f4b1f24-397c-4dc4-8cad-445c027f306f.jpg'],
};

const kindIcon: Record<AssetKind, React.ElementType> = { 场地: MapPin, 人物: User, 道具: Wrench };
const KINDS: AssetKind[] = ['场地', '人物', '道具'];

export const AssetsNode: React.FC<NodeProps> = ({ project, update, advance }) => {
  const { callModel } = useApp();
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<AssetKind>('场地');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [form, setForm] = useState<{ kind: AssetKind; name: string; description: string }>({ kind: '场地', name: '', description: '' });
  // 后端 assets 字段一般是数组（List<ProjectAssetDto>），但接口返回形状可能漂移，统一 Array.isArray 兜底
  const assets = Array.isArray(project.assets) ? project.assets : [];

  const pickImage = (kind: AssetKind, i: number) => IMAGE_POOL[kind][i % IMAGE_POOL[kind].length];

  const handleGenerateAll = async () => {
    setLoading(true);
    const res = await callModel('assets', { projectId: project.id });
    setLoading(false);
    if (!res.success) return;
    const demo = generateAssetsDemo(project.script);
    const counters: Record<string, number> = { 场地: 0, 人物: 0, 道具: 0 };
    const newAssets: Asset[] = demo.map((d) => {
      const idx = counters[d.kind]++;
      return { id: uid(), kind: d.kind, name: d.name, description: d.description, imageUrl: pickImage(d.kind, idx), status: 'done' as const };
    });
    update({ assets: newAssets });
  };

  const handleRegenerate = async (asset: Asset) => {
    const res = await callModel('assets', { projectId: project.id });
    if (!res.success) return;
    update({
      assets: assets.map((a) => (a.id === asset.id ? { ...a, status: 'done', imageUrl: pickImage(a.kind, Math.floor(Math.random() * 3)) } : a)),
    });
  };

  const handleAdd = () => {
    if (!form.name.trim()) return;
    update({
      assets: [...assets, { id: uid(), kind: form.kind, name: form.name.trim(), description: form.description, imageUrl: pickImage(form.kind, assets.length), status: 'done' }],
    });
    setDialogOpen(false);
    setForm({ kind: '场地', name: '', description: '' });
  };

  const removeAsset = (id: string) => update({ assets: assets.filter((a) => a.id !== id) });
  const filtered = assets.filter((a) => a.kind === tab);
  const allKindsReady = KINDS.every((k) => assets.some((a) => a.kind === k));

  return (
    <div className="space-y-4">
      <Card className="shadow-card">
        <CardContent className="flex flex-col md:flex-row md:items-center gap-3 p-4">
          <div className="flex-1 min-w-0">
            <div className="font-semibold flex items-center gap-2">
              <Boxes className="h-4 w-4 text-primary" /> 素材资产生成
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              基于剧本场景 / 角色 / 道具描述，调用图像模型批量生成视觉资产（已 {assets.length} 项）
            </p>
          </div>
          <div className="flex gap-2 shrink-0">
            <Button onClick={handleGenerateAll} disabled={loading || !project.script}>
              {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
              {loading ? '图像模型生成中…' : assets.length ? '重新生成全部' : 'AI 生成全套资产'}
            </Button>
            <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
              <DialogTrigger asChild>
                <Button variant="outline"><Plus className="h-4 w-4 mr-2" />手动添加</Button>
              </DialogTrigger>
              <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
                <DialogHeader><DialogTitle>手动添加素材</DialogTitle></DialogHeader>
                <div className="space-y-3">
                  <div className="space-y-2">
                    <Label>资产类型</Label>
                    <Select value={form.kind} onValueChange={(v) => setForm({ ...form, kind: v as AssetKind })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>{KINDS.map((k) => <SelectItem key={k} value={k}>{k}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="asset-name">名称</Label>
                    <Input id="asset-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例如：雨夜大宅" />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="asset-desc">视觉描述（用于图片渲染）</Label>
                    <Textarea id="asset-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} placeholder="描述画面氛围、光线、构图等" />
                  </div>
                </div>
                <DialogFooter>
                  <Button variant="outline" onClick={() => setDialogOpen(false)}>取消</Button>
                  <Button onClick={handleAdd} disabled={!form.name.trim()}>添加</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        </CardContent>
      </Card>

      {!project.script && (
        <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">请先在「剧本」节点完成剧本生成或导入</CardContent></Card>
      )}

      {assets.length > 0 && (
        <>
          <Tabs value={tab} onValueChange={(v) => setTab(v as AssetKind)}>
            <TabsList>
              {KINDS.map((k) => {
                const Icon = kindIcon[k];
                return (
                  <TabsTrigger key={k} value={k}>
                    <Icon className="h-3.5 w-3.5 mr-1" />{k}（{assets.filter((a) => a.kind === k).length}）
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </Tabs>

          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
            {filtered.map((a) => (
              <Card key={a.id} className="shadow-card overflow-hidden h-full flex flex-col group">
                <div className="duotone-frame aspect-[9/16] max-h-56 w-full bg-muted flex items-center justify-center">
                  {a.imageUrl ? (
                    <img src={a.imageUrl} alt={a.name} className="h-full w-full object-cover" />
                  ) : (
                    <ImageOff className="h-6 w-6 text-muted-foreground" />
                  )}
                </div>
                <CardContent className="p-3 flex-1 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-semibold truncate">{a.name}</span>
                    <Badge variant="outline" className="shrink-0 text-[10px]">{a.kind}</Badge>
                  </div>
                  <p className="text-[10px] text-muted-foreground leading-relaxed line-clamp-2 flex-1">{a.description}</p>
                  <div className="flex gap-1">
                    <Button variant="outline" size="sm" className="h-7 flex-1 text-xs" onClick={() => handleRegenerate(a)}>
                      <RefreshCw className="h-3 w-3 mr-1" />重生成
                    </Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive" onClick={() => removeAsset(a.id)} aria-label="删除素材">
                      <Trash2 className="h-3 w-3" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}

      {allKindsReady && (
        <div className="flex justify-end">
          <Button onClick={advance}>下一节点：分镜脚本 <ArrowRight className="h-4 w-4 ml-2" /></Button>
        </div>
      )}
    </div>
  );
};
