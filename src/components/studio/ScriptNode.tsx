/* 节点1: 剧本生成/导入 */
import React, { useState } from 'react';
import { toast } from 'sonner';
import { ArrowRight, BookOpen, FileUp, Loader2, Plus, Sparkles, Trash2, Wand2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { useApp } from '@/contexts/AppContext';
import { api } from '@/services/api';
import { generateScriptDemo, uid } from '@/services/constants';
import type { Project, ScriptScene } from '@/types';

export interface NodeProps {
  project: Project;
  update: (patch: Partial<Project>) => void;
  advance?: () => void;
}

const GENRES = ['都市逆袭', '甜宠恋爱', '古风玄幻', '悬疑反转', '家庭伦理', '穿越重生'];

export const ScriptNode: React.FC<NodeProps> = ({ project, update, advance }) => {
  const { callModel } = useApp();
  const [theme, setTheme] = useState('');
  const [genre, setGenre] = useState('都市逆袭');
  const [episodes, setEpisodes] = useState(String(project.totalEpisodes ?? 3));
  const [importText, setImportText] = useState('');
  const [importTitle, setImportTitle] = useState('');
  const [loading, setLoading] = useState(false);

  const [genInfo, setGenInfo] = useState<{ total: number; actual: number } | null>(null);

  const handleGenerate = async () => {
    const n = Math.min(10, Math.max(1, Number(episodes) || 3));
    setEpisodes(String(n));
    setLoading(true);
    try {
      const res = await api.generateScript(project.id, {
        theme: theme.trim() || undefined, genre, totalEpisodes: n,
      });
      setGenInfo({ total: res.totalEpisodes, actual: res.actualEpisodes });
      update({
        script: {
          ...generateScriptDemo(`${theme || genre}·${n}集竖屏短剧`),
          title: `${theme || genre}·${n}集竖屏短剧`,
          logline: `围绕「${theme || genre}」展开的 ${n} 集竖屏短剧，已按集维度生成 ${res.actualEpisodes} 集。`,
        },
        totalEpisodes: n,
        status: 'producing',
      } as Parameters<typeof update>[0]);
      toast.success(`剧本生成成功：要求 ${res.totalEpisodes} 集，实际生成 ${res.actualEpisodes} 集${res.autoAssetStarted ? '，已自动开始生成资产' : ''}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '剧本生成失败');
    }
    setLoading(false);
  };

  const handleImport = async () => {
    if (!importText.trim()) return;
    setLoading(true);
    const res = await callModel('script', { projectId: project.id });
    setLoading(false);
    if (res.success) {
      const blocks = importText.split(/\n\s*\n/).filter(Boolean);
      const scenes: ScriptScene[] = blocks.map((b, i) => ({
        id: uid(),
        scene: `第${['一', '二', '三', '四', '五', '六', '七', '八'][i] ?? i + 1}幕`,
        location: b.split('\n')[0].slice(0, 20),
        characters: Array.from(b.matchAll(/「([^」]*)」/g)).length ? ['见对白'] : [],
        content: b,
      }));
      update({
        script: { title: importTitle || '导入剧本', logline: '外部导入剧本，已自动解析分幕结构。', scenes },
        status: 'producing',
      });
    }
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.endsWith('.txt')) return;
    const reader = new FileReader();
    reader.onload = () => {
      setImportText(String(reader.result ?? ''));
      setImportTitle(file.name.replace(/\.txt$/, ''));
    };
    reader.readAsText(file);
  };

  const patchScene = (id: string, patch: Partial<ScriptScene>) => {
    if (!project.script) return;
    update({
      script: { ...project.script, scenes: project.script.scenes.map((s) => (s.id === id ? { ...s, ...patch } : s)) },
    });
  };

  const removeScene = (id: string) => {
    if (!project.script) return;
    update({ script: { ...project.script, scenes: project.script.scenes.filter((s) => s.id !== id) } });
  };

  const addScene = () => {
    if (!project.script) return;
    update({
      script: {
        ...project.script,
        scenes: [...project.script.scenes, { id: uid(), scene: `第${project.script.scenes.length + 1}幕`, location: '新场景', characters: [], content: '' }],
      },
    });
  };

  const script = project.script;

  return (
    <div className="space-y-4">
      {!script ? (
        <Card className="shadow-card">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <BookOpen className="h-4 w-4 text-primary" /> 剧本生成 / 导入
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Tabs defaultValue="ai">
              <TabsList className="mb-4">
                <TabsTrigger value="ai"><Wand2 className="h-3.5 w-3.5 mr-1" />AI 生成剧本</TabsTrigger>
                <TabsTrigger value="import"><FileUp className="h-3.5 w-3.5 mr-1" />导入剧本</TabsTrigger>
              </TabsList>

              <TabsContent value="ai" className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="space-y-2 md:col-span-2">
                    <Label htmlFor="theme">剧本主题 / 创意关键词</Label>
                    <Input id="theme" value={theme} onChange={(e) => setTheme(e.target.value)} placeholder="例如：被豪门驱逐的弃少，凭神秘戒指崛起复仇" />
                  </div>
                  <div className="space-y-2">
                    <Label>题材风格</Label>
                    <Select value={genre} onValueChange={setGenre}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {GENRES.map((g) => <SelectItem key={g} value={g}>{g}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-2 max-w-[200px]">
                  <Label htmlFor="episodes">集数（每集约 90 秒，1-10）</Label>
                  <Input id="episodes" type="number" min={1} max={10} value={episodes} onChange={(e) => setEpisodes(e.target.value)} />
                  {genInfo && (
                    <p className="text-xs text-muted-foreground">上次生成：要求 {genInfo.total} 集 / 实际 {genInfo.actual} 集</p>
                  )}
                </div>
                <Button onClick={handleGenerate} disabled={loading}>
                  {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
                  {loading ? 'LLM 创作中…' : 'AI 生成剧本'}
                </Button>
              </TabsContent>

              <TabsContent value="import" className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="import-title">剧本标题</Label>
                  <Input id="import-title" value={importTitle} onChange={(e) => setImportTitle(e.target.value)} placeholder="导入剧本的标题" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="import-text">粘贴剧本文本（空行分幕）</Label>
                  <Textarea id="import-text" value={importText} onChange={(e) => setImportText(e.target.value)} rows={8} placeholder="第一幕&#10;夜·都市街头……&#10;&#10;第二幕&#10;日·创业园区……" />
                </div>
                <div className="flex flex-col md:flex-row gap-2">
                  <Button onClick={handleImport} disabled={loading || !importText.trim()}>
                    {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <FileUp className="h-4 w-4 mr-2" />}
                    解析并导入
                  </Button>
                  <label className="inline-flex">
                    <input type="file" accept=".txt" onChange={handleFile} className="text-xs text-muted-foreground file:mr-2 file:rounded-md file:border file:border-border file:bg-card file:px-3 file:py-2 file:text-xs file:text-foreground hover:file:bg-muted cursor-pointer" />
                  </label>
                </div>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      ) : (
        <>
          <Card className="shadow-card">
            <CardHeader>
              <CardTitle className="text-base truncate">{script.title}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-2">
                <Label>一句话梗概（Logline）</Label>
                <Input value={script.logline} onChange={(e) => update({ script: { ...script, logline: e.target.value } })} />
              </div>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>共 {script.scenes.length} 幕 · 支持逐幕编辑</span>
                <Button variant="outline" size="sm" onClick={addScene}><Plus className="h-3.5 w-3.5 mr-1" />添加一幕</Button>
              </div>
            </CardContent>
          </Card>

          {script.scenes.map((s) => (
            <Card key={s.id} className="shadow-card">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-center gap-2">
                  <Input value={s.scene} onChange={(e) => patchScene(s.id, { scene: e.target.value })} className="max-w-[140px] font-semibold" />
                  <Input value={s.location} onChange={(e) => patchScene(s.id, { location: e.target.value })} className="flex-1 min-w-0 text-muted-foreground" />
                  <Button variant="ghost" size="icon" className="shrink-0 h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => removeScene(s.id)} aria-label="删除该幕">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                <Textarea value={s.content} onChange={(e) => patchScene(s.id, { content: e.target.value })} rows={6} className="font-mono text-xs leading-relaxed" />
              </CardContent>
            </Card>
          ))}

          <div className="flex justify-end">
            <Button onClick={advance}>
              下一节点：素材资产 <ArrowRight className="h-4 w-4 ml-2" />
            </Button>
          </div>
          <Separator className="my-2" />
          <p className="text-xs text-muted-foreground">
            提示：剧本修改后，后续节点（素材 / 分镜 / 渲染）需重新执行以保持一致。
          </p>
        </>
      )}
    </div>
  );
};
