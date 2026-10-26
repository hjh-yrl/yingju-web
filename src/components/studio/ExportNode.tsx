/* 节点8: 合成导出 */
import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Loader2, MonitorSmartphone, Package, Play, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { useApp } from '@/contexts/AppContext';
import { toast } from 'sonner';
import type { NodeProps } from './ScriptNode';

const STAGES = [
  { label: '对齐视频片段时间轴', weight: 25 },
  { label: '混流配音音轨', weight: 25 },
  { label: '烧录字幕', weight: 20 },
  { label: '9:16 竖屏封装导出', weight: 30 },
];

export const ExportNode: React.FC<NodeProps> = ({ project, update }) => {
  const { callModel } = useApp();
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(project.exportProgress);
  const [stage, setStage] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  const startExport = async () => {
    const res = await callModel('export', { projectId: project.id });
    if (!res.success) return;
    setLoading(true);
    setProgress(0);
    setStage(0);
    timer.current = setInterval(() => {
      setProgress((p) => {
        const next = Math.min(100, p + 2 + Math.random() * 4);
        setStage(next >= 100 ? 3 : next >= 70 ? 2 : next >= 45 ? 1 : 0);
        if (next >= 100) {
          if (timer.current) clearInterval(timer.current);
          setLoading(false);
          update({ exportProgress: 100, status: 'completed', exportUrl: '#', currentNode: 'export' });
        }
        return next;
      });
    }, 220);
  };

  const done = project.exportProgress >= 100;
  // 后端 storyboards 字段在新建项目/分镜表为空时可能是 null 或 {}，统一用 Array.isArray 兜底
  const storyboards = Array.isArray(project.storyboards) ? project.storyboards : [];
  const firstImage = storyboards.find((s) => s.imageUrl)?.imageUrl;
  const totalDuration = storyboards.reduce((s, b) => s + (parseFloat(b.duration) || 0), 0);

  return (
    <div className="space-y-4">
      <Card className="shadow-card">
        <CardContent className="p-4 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center gap-3">
            <div className="flex-1 min-w-0">
              <div className="font-semibold flex items-center gap-2">
                <Package className="h-4 w-4 text-primary" /> 合成导出
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                视频片段 + 配音 + 字幕 合成为完整 9:16 竖屏成片（{storyboards.length} 镜头 / 约 {Math.round(totalDuration)} 秒）
              </p>
            </div>
            {!done && (
              <Button className="shrink-0" onClick={startExport} disabled={loading}>
                {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
                {loading ? `合成中 ${Math.round(progress)}%` : '开始合成成片'}
              </Button>
            )}
            {done && (
              <Badge className="gap-1 shrink-0"><CheckCircle2 className="h-3 w-3" />合成完成</Badge>
            )}
          </div>

          {(loading || done) && (
            <div className="space-y-2">
              <Progress value={done ? 100 : progress} />
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {STAGES.map((st, i) => (
                  <span key={st.label} className={`text-[10px] flex items-center gap-1 ${!done && stage === i ? 'text-primary font-semibold' : (done || i < stage) ? 'text-success' : 'text-muted-foreground'}`}>
                    {!done && stage === i ? <Loader2 className="h-3 w-3 animate-spin" /> : (done || i < stage) ? <CheckCircle2 className="h-3 w-3" /> : <MonitorSmartphone className="h-3 w-3" />}
                    {st.label}
                  </span>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {done && (
        <Card className="shadow-card">
          <CardContent className="p-6 flex flex-col md:flex-row items-center gap-6">
            <div className="viewfinder-corners relative w-[180px] shrink-0 rounded-xl border-2 border-border overflow-hidden">
              <div className="duotone-frame aspect-[9/16] w-full bg-muted">
                {firstImage ? (
                  <img src={firstImage} alt="成片封面" className="h-full w-full object-cover" />
                ) : (
                  <div className="h-full w-full flex items-center justify-center"><Package className="h-8 w-8 text-muted-foreground/50" /></div>
                )}
              </div>
              <div className="absolute inset-0 flex items-center justify-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/90 text-primary-foreground shadow-card">
                  <Play className="h-5 w-5 ml-0.5" />
                </div>
              </div>
            </div>
            <div className="flex-1 min-w-0 space-y-3 text-center md:text-left">
              <h3 className="text-lg font-bold text-balance">{project.name} · 成片</h3>
              <p className="text-sm text-muted-foreground">
                {project.type} · {storyboards.length} 个镜头 · 约 {Math.round(totalDuration)} 秒 · 1080×1920 (9:16)
              </p>
              <div className="flex flex-col md:flex-row gap-2 md:justify-start justify-center">
                <Button onClick={() => toast.success('成片已加入下载队列：1080×1920 MP4')}>
                  <Download className="h-4 w-4 mr-2" />下载成片 MP4
                </Button>
                <Button variant="outline" onClick={() => toast.success('SRT 字幕文件已导出')}>
                  导出 SRT 字幕
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
};
