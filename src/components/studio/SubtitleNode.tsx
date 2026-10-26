/* 节点7: 字幕生成 */
import React, { useState } from 'react';
import { ArrowRight, Captions, Loader2, Plus, Sparkles, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApp } from '@/contexts/AppContext';
import { generateSubtitlesDemo, uid } from '@/services/constants';
import type { NodeProps } from './ScriptNode';

export const SubtitleNode: React.FC<NodeProps> = ({ project, update, advance }) => {
  const { callModel } = useApp();
  const [loading, setLoading] = useState(false);
  // 后端 subtitles 字段可能是 null 或 {}，统一 Array.isArray 兜底
  const subtitles = Array.isArray(project.subtitles) ? project.subtitles : [];
  // storyboards 同样兜底（生字幕需要看分镜）
  const storyboards = Array.isArray(project.storyboards) ? project.storyboards : [];

  const handleGenerate = async () => {
    setLoading(true);
    const res = await callModel('subtitle', { projectId: project.id });
    setLoading(false);
    if (!res.success) return;
    update({ subtitles: generateSubtitlesDemo(storyboards) });
  };

  const patchSub = (id: string, patch: Partial<(typeof subtitles)[number]>) => {
    update({ subtitles: subtitles.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
  };

  const removeSub = (id: string) => update({ subtitles: subtitles.filter((s) => s.id !== id) });

  const addSub = () => {
    const last = subtitles[subtitles.length - 1];
    update({
      subtitles: [
        ...subtitles,
        { id: uid(), index: (last?.index ?? 0) + 1, text: '新字幕', start: '00:00,00', end: '00:03,00' },
      ],
    });
  };

  return (
    <div className="space-y-4">
      <Card className="shadow-card">
        <CardContent className="flex flex-col md:flex-row md:items-center gap-3 p-4">
          <div className="flex-1 min-w-0">
            <div className="font-semibold flex items-center gap-2">
              <Captions className="h-4 w-4 text-primary" /> 字幕生成
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              基于对白自动生成字幕文本与时间轴（SRT 格式，共 {subtitles.length} 条）
            </p>
          </div>
          <div className="flex gap-2 shrink-0">
            <Button onClick={handleGenerate} disabled={loading || !storyboards.length}>
              {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
              {loading ? '生成中…' : subtitles.length ? '重新生成' : 'AI 生成字幕'}
            </Button>
            <Button variant="outline" onClick={addSub}><Plus className="h-4 w-4 mr-2" />添加</Button>
          </div>
        </CardContent>
      </Card>

      {subtitles.length > 0 && (
        <Card className="shadow-card">
          <CardContent className="p-0">
            <div className="w-full max-w-full overflow-x-auto bg-card">
              <Table className="[&>div]:max-w-full">
                <TableHeader>
                  <TableRow>
                    <TableHead className="whitespace-nowrap w-14">序号</TableHead>
                    <TableHead className="whitespace-nowrap w-36">开始时间</TableHead>
                    <TableHead className="whitespace-nowrap w-36">结束时间</TableHead>
                    <TableHead className="whitespace-nowrap">字幕文本</TableHead>
                    <TableHead className="whitespace-nowrap w-12"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {subtitles.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell className="font-mono text-xs">{s.index}</TableCell>
                      <TableCell>
                        <Input value={s.start} onChange={(e) => patchSub(s.id, { start: e.target.value })} className="h-8 font-mono text-xs" />
                      </TableCell>
                      <TableCell>
                        <Input value={s.end} onChange={(e) => patchSub(s.id, { end: e.target.value })} className="h-8 font-mono text-xs" />
                      </TableCell>
                      <TableCell>
                        <Input value={s.text} onChange={(e) => patchSub(s.id, { text: e.target.value })} className="h-8 text-xs" />
                      </TableCell>
                      <TableCell>
                        <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => removeSub(s.id)} aria-label="删除字幕">
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {subtitles.length > 0 && (
        <>
          <Card className="shadow-card">
            <CardContent className="p-4">
              <Badge variant="outline" className="mb-2 font-mono">SRT 预览</Badge>
              <pre className="text-[10px] leading-relaxed text-muted-foreground font-mono overflow-x-auto">
{subtitles.map((s) => `${s.index}\n${s.start} --> ${s.end}\n${s.text}\n`).join('\n')}
              </pre>
            </CardContent>
          </Card>
          <div className="flex justify-end">
            <Button onClick={advance}>下一节点：合成导出 <ArrowRight className="h-4 w-4 ml-2" /></Button>
          </div>
        </>
      )}
    </div>
  );
};
