/* 节点3: 智能分镜脚本 */
import React, { useState } from 'react';
import { toast } from 'sonner';
import { ArrowRight, LayoutGrid, Loader2, Plus, Sparkles, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { useApp } from '@/contexts/AppContext';
import { api } from '@/services/api';
import { generateStoryboardsDemo, uid } from '@/services/constants';
import type { NodeProps } from './ScriptNode';

export const StoryboardNode: React.FC<NodeProps> = ({ project, update, advance }) => {
  const { callModel, applyBalance } = useApp();
  const [loading, setLoading] = useState(false);
  // 后端 storyboards 字段在新建项目/分镜表为空时可能是 null 或 {}，统一 Array.isArray 兜底
  const storyboards = Array.isArray(project.storyboards) ? project.storyboards : [];

  const handleGenerate = async () => {
    setLoading(true);
    try {
      const r = await api.generateShots(project.id);
      if (r.success) {
        applyBalance(r.balance);
        const demo = generateStoryboardsDemo(project.script);
        update({ storyboards: demo.map((d) => ({ ...d, id: uid() })) });
        toast.success(`分镜生成成功，共 ${r.count} 个镜头`);
        advance?.();
      } else {
        toast.error('分镜生成失败');
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '分镜生成失败');
    } finally {
      setLoading(false);
    }
  };

  const patchBoard = (id: string, patch: Partial<(typeof storyboards)[number]>) => {
    update({ storyboards: storyboards.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
  };

  const removeBoard = (id: string) => update({ storyboards: storyboards.filter((s) => s.id !== id) });

  const addBoard = () => {
    update({
      storyboards: [
        ...storyboards,
        { id: uid(), shot: storyboards.length + 1, scene: '新镜头', description: '', dialogue: '', duration: '5s' },
      ],
    });
  };

  return (
    <div className="space-y-4">
      <Card className="shadow-card">
        <CardContent className="flex flex-col md:flex-row md:items-center gap-3 p-4">
          <div className="flex-1 min-w-0">
            <div className="font-semibold flex items-center gap-2">
              <LayoutGrid className="h-4 w-4 text-primary" /> 智能分镜脚本
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              结合剧本与素材资产，生成分镜表：镜头编号 / 景别描述 / 对白 / 时长（共 {storyboards.length} 个镜头）
            </p>
          </div>
          <div className="flex gap-2 shrink-0">
            <Button onClick={handleGenerate} disabled={loading || !project.script}>
              {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
              {loading ? 'LLM 编排中…' : storyboards.length ? '重新生成分镜' : 'AI 生成分镜'}
            </Button>
            <Button variant="outline" onClick={addBoard}><Plus className="h-4 w-4 mr-2" />添加镜头</Button>
          </div>
        </CardContent>
      </Card>

      {!project.script && (
        <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">请先完成剧本节点</CardContent></Card>
      )}

      {storyboards.map((sb) => (
        <Card key={sb.id} className="shadow-card">
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center gap-2 flex-wrap">
              <Badge className="shrink-0 font-mono">镜头 {String(sb.shot).padStart(2, '0')}</Badge>
              <Input value={sb.scene} onChange={(e) => patchBoard(sb.id, { scene: e.target.value })} className="flex-1 min-w-[140px] h-8 text-xs text-muted-foreground" />
              <Input value={sb.duration} onChange={(e) => patchBoard(sb.id, { duration: e.target.value })} className="w-20 h-8 text-xs font-mono" />
              <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive" onClick={() => removeBoard(sb.id)} aria-label="删除镜头">
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <div className="text-[10px] text-muted-foreground">画面描述（景别 / 运镜）</div>
                <Textarea value={sb.description} onChange={(e) => patchBoard(sb.id, { description: e.target.value })} rows={3} className="text-xs" />
              </div>
              <div className="space-y-1">
                <div className="text-[10px] text-muted-foreground">对白 / 台词</div>
                <Textarea value={sb.dialogue} onChange={(e) => patchBoard(sb.id, { dialogue: e.target.value })} rows={3} className="text-xs" />
              </div>
            </div>
          </CardContent>
        </Card>
      ))}

      {storyboards.length > 0 && (
        <div className="flex justify-end">
          <Button onClick={advance}>下一节点：图片渲染 <ArrowRight className="h-4 w-4 ml-2" /></Button>
        </div>
      )}
    </div>
  );
};
