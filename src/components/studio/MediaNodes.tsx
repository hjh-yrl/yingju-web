/* 节点4: 图片渲染 + 节点5: 视频生成 */
import React, { useState } from 'react';
import { ArrowRight, Film, Image as ImageIcon, Loader2, Play, RefreshCw, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import { useApp } from '@/contexts/AppContext';
import { uid } from '@/services/constants';
import type { NodeProps } from './ScriptNode';

/* 分镜渲染图片池（生成后由真实素材 URL 替换） */
const SHOT_POOL = ['https://miaoda-site-img.cdn.bcebos.com/images/baidu_image_search_26ba400b-5f8a-4d30-b2e6-0fa2073b7d19.jpg', 'https://miaoda-image.bj.bcebos.com/pexel_round1/01/pexels_805882_4281921.jpg', 'https://miaoda-site-img.cdn.bcebos.com/images/baidu_image_search_6695fb48-cfdb-4e39-b43b-c8b3baf1a7cb.jpg', 'https://miaoda-site-img.cdn.bcebos.com/images/baidu_image_search_7082c972-e2d1-431a-95d6-60377303a110.jpg', 'https://miaoda-site-img.cdn.bcebos.com/images/baidu_image_search_f9fecbbb-9ce3-4212-9938-6ef56520bedb.jpg', 'https://miaoda-site-img.cdn.bcebos.com/images/baidu_image_search_ad21d958-7863-41a3-93da-3eabe7381d93.jpg'];

/* 图片渲染节点 */
export const ImageRenderNode: React.FC<NodeProps> = ({ project, update, advance }) => {
  const { callModel } = useApp();
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [current, setCurrent] = useState(-1);

  // 后端 storyboards 字段在新建项目/分镜表为空时可能是 null 或 {}，统一 Array.isArray 兜底
  const storyboards = Array.isArray(project.storyboards) ? project.storyboards : [];

  const renderAll = async () => {
    if (!storyboards.length) return;
    setLoading(true);
    setProgress(0);
    for (let i = 0; i < storyboards.length; i++) {
      setCurrent(i);
      const res = await callModel('image', { projectId: project.id });
      if (!res.success) continue;
      const sb = storyboards[i];
      update({
        storyboards: storyboards.map((s) =>
          s.id === sb.id ? { ...s, imageUrl: SHOT_POOL[i % SHOT_POOL.length] } : s
        ),
      });
      setProgress(Math.round(((i + 1) / storyboards.length) * 100));
    }
    setCurrent(-1);
    setLoading(false);
  };

  const renderOne = async (id: string, i: number) => {
    const res = await callModel('image', { projectId: project.id });
    if (!res.success) return;
    update({
      storyboards: storyboards.map((s) => (s.id === id ? { ...s, imageUrl: SHOT_POOL[i % SHOT_POOL.length] } : s)),
    });
  };

  const doneCount = storyboards.filter((s) => s.imageUrl).length;

  return (
    <div className="space-y-4">
      <Card className="shadow-card">
        <CardContent className="flex flex-col md:flex-row md:items-center gap-3 p-4">
          <div className="flex-1 min-w-0">
            <div className="font-semibold flex items-center gap-2">
              <ImageIcon className="h-4 w-4 text-primary" /> 图片渲染
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              按分镜脚本逐镜头渲染 9:16 竖屏关键帧（{doneCount}/{storyboards.length} 完成）
            </p>
          </div>
          <Button className="shrink-0" onClick={renderAll} disabled={loading || !storyboards.length}>
            {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
            {loading ? `渲染中 ${progress}%` : '一键渲染全部分镜'}
          </Button>
        </CardContent>
        {loading && <div className="px-4 pb-4"><Progress value={progress} /></div>}
      </Card>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
        {storyboards.map((sb, i) => (
          <Card key={sb.id} className="shadow-card overflow-hidden h-full flex flex-col">
            <div className="duotone-frame aspect-[9/16] max-h-64 w-full bg-muted flex items-center justify-center relative">
              {sb.imageUrl ? (
                <img src={sb.imageUrl} alt={`镜头${sb.shot}关键帧`} className="h-full w-full object-cover" />
              ) : (
                <div className="text-center px-4">
                  <ImageIcon className="h-6 w-6 mx-auto text-muted-foreground/50" />
                  <p className="text-[10px] text-muted-foreground mt-2 leading-relaxed">{sb.description?.slice(0, 40)}</p>
                </div>
              )}
              {current === i && (
                <div className="absolute inset-0 flex items-center justify-center bg-background/60">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                </div>
              )}
              <Badge className="absolute top-2 left-2 font-mono text-[10px]">#{String(sb.shot).padStart(2, '0')}</Badge>
            </div>
            <CardContent className="p-2.5 flex-1 flex flex-col gap-2">
              <p className="text-[10px] text-muted-foreground leading-relaxed line-clamp-2 flex-1">{sb.description}</p>
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => renderOne(sb.id, i)}>
                <RefreshCw className="h-3 w-3 mr-1" />{sb.imageUrl ? '重渲染' : '渲染'}
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>

      {doneCount === storyboards.length && storyboards.length > 0 && (
        <div className="flex justify-end">
          <Button onClick={advance}>下一节点：视频生成 <ArrowRight className="h-4 w-4 ml-2" /></Button>
        </div>
      )}
    </div>
  );
};

/* 视频生成节点 */
export const VideoNode: React.FC<NodeProps> = ({ project, update, advance }) => {
  const { callModel } = useApp();
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [current, setCurrent] = useState(-1);

  // 同上：VideoNode 也要兜底
  const storyboards = Array.isArray(project.storyboards) ? project.storyboards : [];

  const generateAll = async () => {
    const targets = storyboards.filter((s) => s.imageUrl);
    if (!targets.length) return;
    setLoading(true);
    setProgress(0);
    for (let i = 0; i < targets.length; i++) {
      setCurrent(i);
      const res = await callModel('video', { projectId: project.id });
      if (!res.success) continue;
      update({
        storyboards: storyboards.map((s) => (s.id === targets[i].id ? { ...s, videoStatus: 'done' } : s)),
      });
      setProgress(Math.round(((i + 1) / targets.length) * 100));
    }
    setCurrent(-1);
    setLoading(false);
  };

  const generateOne = async (id: string) => {
    const res = await callModel('video', { projectId: project.id });
    if (!res.success) return;
    update({ storyboards: storyboards.map((s) => (s.id === id ? { ...s, videoStatus: 'done' } : s)) });
  };

  const videoDone = storyboards.filter((s) => s.videoStatus === 'done').length;
  const imageDone = storyboards.filter((s) => s.imageUrl).length;

  return (
    <div className="space-y-4">
      <Card className="shadow-card">
        <CardContent className="flex flex-col md:flex-row md:items-center gap-3 p-4">
          <div className="flex-1 min-w-0">
            <div className="font-semibold flex items-center gap-2">
              <Film className="h-4 w-4 text-primary" /> 视频生成
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              基于关键帧图生视频，生成动态镜头片段（{videoDone}/{imageDone} 完成，视频模型耗时较长）
            </p>
          </div>
          <Button className="shrink-0" onClick={generateAll} disabled={loading || imageDone === 0}>
            {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
            {loading ? `生成中 ${progress}%` : '一键生成全部视频'}
          </Button>
        </CardContent>
        {loading && <div className="px-4 pb-4"><Progress value={progress} /></div>}
      </Card>

      {imageDone === 0 && (
        <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">请先在「图片渲染」节点完成关键帧渲染</CardContent></Card>
      )}

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3">
        {storyboards.map((sb, i) => (
          <Card key={sb.id} className="shadow-card overflow-hidden h-full flex flex-col">
            <div className="relative aspect-[9/16] max-h-64 w-full bg-muted flex items-center justify-center">
              {sb.imageUrl ? (
                <div className="duotone-frame absolute inset-0">
                  <img src={sb.imageUrl} alt={`镜头${sb.shot}视频封面`} className="h-full w-full object-cover" />
                </div>
              ) : (
                <Film className="h-6 w-6 text-muted-foreground/50" />
              )}
              {sb.videoStatus === 'done' ? (
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/90 text-primary-foreground shadow-card">
                    <Play className="h-5 w-5 ml-0.5" />
                  </div>
                </div>
              ) : (
                <Badge variant="outline" className="absolute bottom-2 right-2 text-[10px]">待生成</Badge>
              )}
              {current === i && (
                <div className="absolute inset-0 flex items-center justify-center bg-background/60">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                </div>
              )}
              <Badge className="absolute top-2 left-2 font-mono text-[10px]">#{String(sb.shot).padStart(2, '0')} · {sb.duration}</Badge>
            </div>
            <CardContent className="p-2.5 flex-1 flex flex-col gap-2">
              <p className="text-[10px] text-muted-foreground leading-relaxed line-clamp-2 flex-1">{sb.description}</p>
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => generateOne(sb.id)} disabled={!sb.imageUrl}>
                <RefreshCw className="h-3 w-3 mr-1" />{sb.videoStatus === 'done' ? '重新生成' : '生成视频'}
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>

      {videoDone === imageDone && imageDone > 0 && (
        <div className="flex justify-end">
          <Button onClick={advance}>下一节点：配音生成 <ArrowRight className="h-4 w-4 ml-2" /></Button>
        </div>
      )}
    </div>
  );
};

export const uidHelper = uid;
