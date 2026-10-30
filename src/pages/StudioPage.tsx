/* 项目创作工作流页: 项目信息条 + 5 步流程卡 + 整体进度 + 右侧项目信息卡
   复杂操作统一跳转专业页（剧本管理/资产库/分镜管理/视频工作台），本页只做流程总览与导出 */
/* v32: 删除「生产流水线」入口（流水线页已下线） */

import {
  BookOpen, Boxes, Check, Clapperboard,
  FileDown, Film, LayoutGrid, Monitor, Users,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
/* [v281] 页头只读标签行（编辑入口在 剧本信息 → 基本信息） */
import { ScriptTagsRow } from '@/components/scripts/ScriptTagsRow';
import { useApp } from '@/contexts/AppContext';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';
import type { Project } from '@/types';

const statusMap = { draft: '草稿', producing: '制作中', completed: '已完成' } as const;

/* 流程步骤定义（无独立「剧本」节点，剧本统一在剧本管理页） */
interface StepDef {
  key: 'script' | 'assets' | 'storyboard' | 'export';
  name: string;
  desc: string;
  icon: React.ElementType;
  to?: (id: string) => string;
}

const STEPS: StepDef[] = [
  /* [v260] name 与顶部步骤条（lib/projectProgress 的 label）保持**同一套词**：
     两处并排出现，一个叫「剧本管理」一个叫「剧本确认」会让人以为不是同一件事。 */
  { key: 'script', name: '剧本确认', desc: '生成与编辑集-幕层级剧本，集数与设定一一对应', icon: BookOpen, to: (id) => `/project/${id}/script-edit` },
  /* [v162d] 用户优化点1：「从项目列表点击操作，从里面的资产管理点击进入之后，没有自动筛选项目」。
     这里原来写的是 `to: () => '/assets'`（**丢了项目 id**），进入资产库后左侧项目筛选停在「全部项目」，
     用户还得手动再选一次本项目；同一入口在侧边栏（UserLayout 的「资产管理」）是带 `?projectId=` 的，
     两处行为不一致正是本 bug 的来源。资产库读取的是 query 参数 `projectId`（AssetsPage:103）。 */
  { key: 'assets', name: '资产生成', desc: '场地 / 角色 / 道具视觉资产，个人库与公共库引用', icon: Boxes, to: (id) => `/assets?projectId=${id}` },
  /* [v116] 分镜管理内含视频制作工作台（已合并）：一张卡承载分镜 + 视频制作 */
  { key: 'storyboard', name: '分镜制作', desc: '按集-幕拆分镜头，维护景别 / 运镜 / 时长 / 台词，内含视频制作工作台', icon: LayoutGrid, to: (id) => `/project/${id}/storyboard-management` },
  /* v53: 合成导出 → 成片工作台（类剪映，一键合成），不再本页伪模拟 */
  { key: 'export', name: '合成导出', desc: '进入成片工作台，一键烧录字幕 / 拼接 / 竖屏封装下载', icon: FileDown, to: (id) => `/project/${id}/render-studio` },
];

/* 项目统计（用于进度与信息卡） */
interface Stats { episodes: number; scenes: number; shots: number; videos: number }

export const StudioPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { projects, updateProject, deleteProject, refreshProjects } = useApp();
  const project = projects.find((p) => p.id === id);

  const [stats, setStats] = useState<Stats>({ episodes: 0, scenes: 0, shots: 0, videos: 0 });

  /* [v259][bugfix] 用户报：「在资产管理里创建了资产，回来后进度不更新，要刷新整页才显示」。
     🔴 根因：进度判据 done.assets 读的是 useApp().projects —— **全局列表缓存**，
        而资产页（AssetsPage / AssetStudioPanel）的写操作**从不调用 refreshProjects**
        （全站只有 DashboardPage / ScriptEditPage / AssistantDock 三处会调）
        → 缓存里的 assets 数组还是进入项目时的旧快照 → some(status==='done') 恒为 false。
        刷新整页会重新拉列表，所以表现为「刷新之后才对」。
     🔴 修法（治根）：本页进入/切换项目时强制刷新一次全局项目列表。
        为什么不另外存一份 api.project(id) 的局部 state：
          那样会出现「两份项目数据」，而 updateProject（标记制作中/改画幅）只更新全局那份，
          局部快照会把它盖回去 —— 又是新的不一致。统一刷全局，只有一份真相。
        为什么不在资产页收口调 refreshProjects：写入口有生成/上传/批量/审核/删除/反推 6 个以上，
        每加一个就会漏一次（同类问题 v191 已复发 3 次）→ 改成「谁要看进度谁自己保证新鲜」。 */
  useEffect(() => {
    if (!id) return;
    void refreshProjects();
  }, [id, refreshProjects]);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    Promise.all([api.projectEpisodes(id), api.projectShots(id)])
      .then(([ep, sh]) => {
        if (!alive) return;
        const episodes = ep.episodes.length;
        const scenes = ep.episodes.reduce((n, e) => n + (e.scenes?.length ?? 0), 0);
        const shots = sh.shots.length;
        const videos = sh.shots.filter((s) => s.videoUrl).length;
        setStats({ episodes, scenes, shots, videos });
      })
      .catch(() => setStats({ episodes: 0, scenes: 0, shots: 0, videos: 0 }));
    return () => { alive = false; };
  }, [id, project?.currentNode]);

  if (!project) {
    return (
      <div className="p-6">
        <Card>
          <CardContent className="py-16 text-center text-sm text-muted-foreground">
            项目不存在或已被删除。
            <Link to="/" className="text-primary hover:underline ml-1">返回项目列表</Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  const update = (patch: Partial<Project>) => updateProject(project.id, patch);
  // 后端 assets 字段一般是数组，但接口可能漂移，统一 Array.isArray 兜底
  const assets = Array.isArray(project.assets) ? project.assets : [];

  /* 各步骤完成态 */
  const done: Record<StepDef['key'], boolean> = {
    script: stats.episodes > 0,
    assets: assets.some((a) => a.status === 'done'),
    storyboard: stats.shots > 0,
    export: project.exportProgress >= 100,
  };
  const stepStats: Record<StepDef['key'], string> = {
    script: `${stats.episodes} 集 · ${stats.scenes} 幕`,
    assets: `${assets.filter((a) => a.status === 'done').length} 个资产`,
    storyboard: `${stats.shots} 个镜头 · ${stats.videos} 已出片`,
    export: project.exportProgress >= 100 ? '已导出' : `${Math.round(project.exportProgress)}%`,
  };
  /* [v211] 「不需剧本」的项目没有剧本环节 → 总览也只列 资产/分镜/合成 三步（进度分母随之变化） */
  const steps = project.needScript === false ? STEPS.filter((s) => s.key !== 'script') : STEPS;

  /* 智能下一步：第一个未完成的步骤 */
  const nextStep = steps.find((s) => !done[s.key]);
  const nextLabel: Record<StepDef['key'], string> = {
    script: '去生成剧本',
    assets: '去准备资产',
    storyboard: '去编排分镜',
    export: '开始合成导出',
  };

  return (
    <div className="flex flex-col xl:flex-row">
      <div className="flex-1 min-w-0 p-4 md:p-6 space-y-5">
        {/* 项目信息条 */}
        <div className="flex flex-col gap-3">
          <div className="flex flex-col md:flex-row md:items-center gap-3">
            {/* [v260] 原来这里有个「← 项目列表」链接 —— 已删：顶部步骤条最左就是
                「← 返回项目列表」，同一屏两个返回入口没必要（用户要的就是那一个）。 */}
            <div className="flex-1 min-w-0 flex items-center gap-2 flex-wrap">
              <Clapperboard className="h-4 w-4 text-primary shrink-0" />
              <h1 className="text-xl font-bold truncate text-balance">{project.name}</h1>
              <Badge variant="outline" className="shrink-0">{project.type}</Badge>
              <Badge variant="outline" className="shrink-0">{statusMap[project.status]}</Badge>
              <Badge variant="outline" className="shrink-0 font-mono">{project.aspectRatio} · {project.videoResolution}</Badge>
              <Badge variant="outline" className="shrink-0">{project.totalEpisodes ?? 3} 集</Badge>
            </div>
            {/* [v260] 原来这里有个「剧本管理」快捷按钮 —— 已删：顶部步骤条的「剧本确认」
                就是同一个入口，且还带完成态。项目信息行只留名称与属性即可。 */}
          </div>
          {/* [v281] 剧本标签（只读）：位置与参考图一致 —— 项目标题 / 集数·比例·分辨率 这一行下面。
              空标签时整行不渲染，不会在这里留一条空白。标签来源是「AI 生成剧本」与「导入剧本识别」，
              用户手改入口仍在 剧本信息 → 基本信息。 */}
          <ScriptTagsRow tags={project.tags} className="-mt-2" />
          {/* [v260] 原来这里有一条 v257 加的「下一步」高亮条 —— 现已删除：
              顶部 ProjectStepBar 常驻在同位置（且有完成态和右侧「下一步」按钮），
              一屏出现两个「下一步」只会让人犹豫点哪个。这里只留 4 张阶段详情卡。 */}
        </div>

        {/* 流程卡（[v257] 视觉分级：当前步高亮 + 实心主按钮；未轮到的步骤灰化但不锁死，
            原有「任何一步都能随时点进去」的能力完全保留 —— 只是让注意力落在当前这一步） */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {steps.map((step, i) => {
            const Icon = step.icon;
            const isDone = done[step.key];
            const isCurrent = step.key === nextStep?.key;
            /* 既没完成、也不是当前步 = 还没轮到它（仅降权，不禁用） */
            const isLocked = !isDone && !isCurrent;
            return (
              <Card
                key={step.key}
                className={cn(
                  'shadow-card h-full flex flex-col transition-all',
                  isCurrent && 'border-primary ring-1 ring-primary/25 shadow-hover',
                  isLocked && 'opacity-60',
                )}
              >
                <CardContent className="p-4 flex flex-col flex-1 min-w-0">
                  <div className="flex items-start gap-3 mb-3">
                    <span className={cn(
                      'flex h-10 w-10 shrink-0 items-center justify-center rounded-md border',
                      isDone
                        ? 'border-success/60 bg-success/10 text-success'
                        : isCurrent
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'border-border bg-muted text-muted-foreground'
                    )}>
                      {isDone ? <Check className="h-5 w-5" /> : <Icon className="h-5 w-5" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-mono text-muted-foreground shrink-0">{String(i + 1).padStart(2, '0')}</span>
                        <h3 className="font-semibold text-sm truncate text-balance">{step.name}</h3>
                        {isDone && <Badge className="bg-success/15 text-success border-success/40 hover:bg-success/15 text-[10px] shrink-0">已完成</Badge>}
                        {isCurrent && <Badge className="bg-primary/15 text-primary border-primary/40 hover:bg-primary/15 text-[10px] shrink-0">当前</Badge>}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1 text-pretty leading-relaxed">{step.desc}</p>
                    </div>
                  </div>
                  <div className="mt-auto flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground font-mono truncate">{stepStats[step.key]}</span>
                    {step.to ? (
                      <Button asChild size="sm" variant={isCurrent ? 'default' : isDone ? 'outline' : 'ghost'} className="shrink-0">
                        <Link to={step.to(project.id)}>{isCurrent ? nextLabel[step.key] : '进入'}</Link>
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground shrink-0">本页下方</span>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>

        {/* 合成导出（v53: 跳转成片工作台一键合成） */}
        <Card className="shadow-card">
          <CardContent className="p-4 flex flex-col md:flex-row md:items-center gap-3">
            <div className="flex items-center gap-2 text-sm font-semibold flex-1 min-w-0">
              <FileDown className="h-4 w-4 text-primary shrink-0" /> 合成导出
            </div>
            <p className="text-xs text-muted-foreground flex-1 min-w-0 text-pretty">
              已出片 {stats.videos} / {stats.shots} 镜 · 当前导出进度
              {project.exportProgress >= 100 ? ' 已完成' : ` ${Math.round(project.exportProgress)}%`}
            </p>
            <Button asChild size="sm" className="shrink-0">
              <Link to={`/project/${project.id}/render-studio`}>
                <Monitor className="h-3.5 w-3.5 mr-1" /> 进入成片工作台
              </Link>
            </Button>
          </CardContent>
        </Card>

        {/* 底部管理操作 */}
        <Card className="shadow-card">
          <CardContent className="p-4 flex flex-col md:flex-row md:items-center gap-3">
            <div className="flex items-center gap-2 text-sm font-semibold flex-1 min-w-0">
              <Users className="h-4 w-4 text-primary shrink-0" /> 项目管理
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              <Button variant="outline" size="sm" onClick={() => updateProject(project.id, { status: project.status === 'producing' ? 'draft' : 'producing' })}>
                {project.status === 'producing' ? '标记为草稿' : '标记为制作中'}
              </Button>
              <Button asChild variant="outline" size="sm" className="text-destructive border-destructive/40 hover:bg-destructive/10">
                <Link to="/" onClick={() => { if (window.confirm(`确定删除项目「${project.name}」？该操作不可恢复。`)) void deleteProject(project.id); }}>
                  删除项目
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 右侧: 项目封面 + 元信息卡（轻量，不再占用 9:16 预览） */}
      <aside className="xl:w-72 shrink-0 border-t xl:border-t-0 xl:border-l border-border p-4 md:p-6">
        <div className="xl:sticky xl:top-20 space-y-3">
          <div className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
            <Film className="h-3.5 w-3.5 text-primary" /> 项目信息
          </div>
          <Card className="shadow-card overflow-hidden">
            <div className="aspect-[4/3] w-full bg-gradient-to-br from-primary/20 via-primary/5 to-accent/10 flex items-center justify-center">
              <Clapperboard className="h-10 w-10 text-primary/50" />
            </div>
            <CardContent className="p-4 space-y-3">
              <h3 className="font-semibold text-sm truncate text-balance">{project.name}</h3>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-md bg-muted p-2">
                  <div className="text-muted-foreground">类型</div>
                  <div className="font-medium mt-0.5">{project.type}</div>
                </div>
                <div className="rounded-md bg-muted p-2">
                  <div className="text-muted-foreground">状态</div>
                  <div className="font-medium mt-0.5">{statusMap[project.status]}</div>
                </div>
                <div className="rounded-md bg-muted p-2">
                  <div className="text-muted-foreground">画幅 / 分辨率</div>
                  <div className="font-medium mt-0.5 font-mono">{project.aspectRatio} · {project.videoResolution}</div>
                </div>
                <div className="rounded-md bg-muted p-2">
                  <div className="text-muted-foreground">集数</div>
                  <div className="font-medium mt-0.5">{project.totalEpisodes ?? 3} 集</div>
                </div>
                <div className="rounded-md bg-muted p-2">
                  <div className="text-muted-foreground">分镜数</div>
                  <div className="font-medium mt-0.5">{stats.shots}</div>
                </div>
                <div className="rounded-md bg-muted p-2">
                  <div className="text-muted-foreground">视频数</div>
                  <div className="font-medium mt-0.5">{stats.videos}</div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </aside>
    </div>
  );
};
