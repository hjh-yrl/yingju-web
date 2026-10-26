/* 项目列表页(工作台首页) */

import {
  Boxes,
  Clock,
  FileText,
  Film,
  FolderPlus,
  Mic,
  MonitorSmartphone,
  Plus,
  Settings2,
  Trash2,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
/* [B6] 视频拆解入口①：项目列表页「新建项目」旁的「导入视频」 */
import { VideoReverseDialog } from '@/components/scripts/VideoReverseDialog';
/* [v237] 口播视频生成入口（位于「导入视频」左侧） */
import { NarrationDialog } from '@/components/scripts/NarrationDialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useApp } from '@/contexts/AppContext';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';
import type { Project, VisualStyle } from '@/types';

const statusMap: Record<Project['status'], { label: string; cls: string }> = {
  draft: { label: '草稿', cls: 'border-muted-foreground/40 text-muted-foreground' },
  producing: { label: '制作中', cls: 'border-primary/60 text-primary' },
  completed: { label: '已完成', cls: 'border-success/60 text-success' },
};

/* [v181][bugfix] 项目进度推导：**与项目详情页（StudioPage）的 4 个节点完全同口径**。
   节点 = 剧本管理 / 资产管理 / 分镜管理 / 合成导出（即顶部导航的 4 个入口），
   每个节点**满足其完成判据才算 1 个进度**（0~4）。
   判据与 StudioPage 的 done{} 一一对应，保证「卡片显示的进度」与「点进去看到的状态」一致：
     剧本   → 已生成幕（StudioPage 用 episodes>0，此处用后端 sceneCount>0，同生共死）
     资产   → 至少一个资产已出图完成（status='done'）
     分镜   → 已拆出分镜（shotCount>0）
     合成导出 → 已导出完成（exportProgress>=100）
   原先读死字段 p.currentNode（后端建项目写死 'script' 后再无更新）→ 卡片恒显示「剧本 1/8」；
   且分母写死 8 为早期 8 步流水线遗留，与现在的 4 节点界面对不上（用户报的 bug）。 */
const PROGRESS_STAGES = ['剧本', '资产', '分镜', '合成导出'] as const;

function deriveProgress(p: Project): { label: string; done: number; total: number } {
  const total = PROGRESS_STAGES.length;
  const assets = Array.isArray(p.assets) ? p.assets : [];
  const steps = [
    (p.sceneCount ?? 0) > 0,                        // 剧本：已生成幕
    assets.some((a) => a.status === 'done'),        // 资产：已有出图完成的资产
    (p.shotCount ?? 0) > 0,                         // 分镜：已拆出分镜
    (p.exportProgress ?? 0) >= 100,                 // 合成导出：已导出完成
  ];
  const done = steps.filter(Boolean).length;
  const firstUndone = steps.findIndex((v) => !v);
  const label = firstUndone === -1 ? '全部完成' : PROGRESS_STAGES[firstUndone];
  return { label, done, total };
}

export const DashboardPage: React.FC = () => {
  const { projects, currentUser, createProject, deleteProject, transactions, refreshProjects } = useApp();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [episodes, setEpisodes] = useState(3);
  const [aspectRatio, setAspectRatio] = useState('9:16');
  /* [v189] 需求7：新建弹窗补「视频分辨率」，默认 480P（此前只能在项目卡片编辑弹窗里改，且默认为 720P） */
  const [resolution, setResolution] = useState('480P');
  /* [v116] 新建项目时直接选视觉风格（替代原「剧集类型」字段） */
  const [styleId, setStyleId] = useState('');
  /* [v211] 是否需要剧本：默认「需要剧本」；选「不需剧本」→ 创建后顶部导航不出现「剧本管理」，
     直接在分镜里手动搭拍摄脚本 */
  const [needScript, setNeedScript] = useState(true);
  const [systemStyles, setSystemStyles] = useState<VisualStyle[]>([]);
  /* [B6] 视频拆解弹窗开关（项目列表页入口） */
  const [reverseOpen, setReverseOpen] = useState(false);
  /* [v164] 从任务中心点「视频拆解」卡片跳回来时带的 taskId（恢复那次拆解的结果） */
  const [reverseTaskId, setReverseTaskId] = useState('');
  /* [v237] 口播视频生成弹窗开关（与「导入视频」并列，位于其左侧） */
  const [narrationOpen, setNarrationOpen] = useState(false);

  /* [v164] 任务卡点击 → `/dashboard?reverseTask=<id>`：打开拆解弹窗并恢复结果。
     处理完立即清掉参数，避免用户手动关窗后又被弹出来。 */
  useEffect(() => {
    const rid = searchParams.get('reverseTask') || '';
    if (!rid) return;
    setReverseTaskId(rid);
    setReverseOpen(true);
    setSearchParams((prev) => { prev.delete('reverseTask'); return prev; }, { replace: true });
  }, [searchParams, setSearchParams]);

  /* [v133l] 顶部 + 按钮带 ?create=1 参数 → 自动弹出新建弹窗；
     弹窗关闭后清除参数避免二次弹出
     [v181][bugfix] 依赖改为 searchParams：原先空依赖只在挂载时执行一次，
     导致已停留在项目列表页时再次点「新建」（URL 从 / 变 /?create=1，组件不重挂载）
     弹窗弹不出来（切项目后第二次点击不弹的根因）；打开后立即清参，不会循环触发 */
  useEffect(() => {
    if (searchParams.get('create') === '1') {
      setOpen(true);
      /* 清除 ?create=1 参数，同时保留路径 */
      setSearchParams((prev) => { prev.delete('create'); return prev; }, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  /* [v116] 打开新建弹窗时加载系统视觉风格列表 */
  React.useEffect(() => {
    if (!open) return;
    api.listVisualStyles('system')
      .then((r) => {
        setSystemStyles(r.styles ?? []);
        /* 默认选中第一个系统风格 */
        setStyleId((prev) => prev || (r.styles?.[0]?.id ?? ''));
      })
      .catch(() => setSystemStyles([]));
  }, [open]);

  /* [v70] 项目卡片：编辑画面比例/分辨率 */
  const [editTarget, setEditTarget] = useState<Project | null>(null);
  const [editRatio, setEditRatio] = useState('9:16');
  const [editRes, setEditRes] = useState('720P');
  const [editSaving, setEditSaving] = useState(false);

  const openEditDialog = (p: Project) => {
    setEditTarget(p);
    setEditRatio(p.aspectRatio || '9:16');
    setEditRes(p.videoResolution || '720P');
  };

  const saveEditDialog = async () => {
    if (!editTarget) return;
    setEditSaving(true);
    try {
      await api.updateProject(editTarget.id, {
        aspectRatio: editRatio as Project['aspectRatio'],
        videoResolution: editRes as Project['videoResolution'],
      });
      toast.success('画面比例/分辨率已更新');
      setEditTarget(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '保存失败');
    }
    setEditSaving(false);
  };

  const myProjects = projects.filter((p) => p.ownerId === currentUser?.id);

  const handleCreate = async () => {
    if (!name.trim()) return;
    /* [v116] 新建项目：不再传剧集类型（删字段），传 名称/集数/画幅
       [v189] 需求7：把「视频分辨率」一并带入创建（默认 480P） */
    /* [v211] 把「是否需要剧本」一起落库 */
    const id = await createProject(name.trim(), '短剧', episodes, aspectRatio, resolution, needScript);
    if (!id) return;
    if (styleId) {
      try {
        await api.setVisualStyleSelection({ projectId: id, styleId });
      } catch (e) {
        toast.error(e instanceof Error ? e.message : '风格绑定失败');
      }
    }
    setOpen(false);
    setName('');
    setEpisodes(3);
    setAspectRatio('9:16');
    /* [v189] 需求7：分辨率重置回默认 480P */
    setResolution('480P');
    setStyleId('');
    /* [v211] 下次打开恢复默认「需要剧本」 */
    setNeedScript(true);
    navigate(`/project/${id}`);
  };

  return (
    <div className="p-4 md:p-6 space-y-6">
      {/* 页头 */}
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold text-balance">项目列表</h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {/* [v237] 口播视频生成：位于「导入视频」**左侧**（用户指定位置） */}
          <Button variant="outline" data-testid="dashboard-narration" onClick={() => setNarrationOpen(true)}>
            <Mic className="h-4 w-4 mr-2" /> 口播视频生成
          </Button>
          {/* [B6] 视频拆解入口①：与「新建项目」并列 */}
          <Button variant="outline" onClick={() => setReverseOpen(true)}>
            <Film className="h-4 w-4 mr-2" /> 导入视频
          </Button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button>
                <Plus className="h-4 w-4 mr-2" /> 新建项目
              </Button>
            </DialogTrigger>
          <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
            <DialogHeader>
              <DialogTitle>新建创作项目</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="project-name">项目名称</Label>
                <Input
                  id="project-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：都市逆袭：豪门弃少"
                />
              </div>
              {/* v68: 总集数由下拉框改为数字输入框
                  [v181] 不再限死最高 99 集：去掉 max 钳制，集数由用户自己定，仅保底 ≥1 */}
              <div className="space-y-2">
                <Label htmlFor="project-episodes">总集数</Label>
                <Input
                  id="project-episodes"
                  type="number"
                  min={1}
                  value={episodes}
                  onChange={(e) => {
                    const v = Math.max(1, Number(e.target.value) || 1);
                    setEpisodes(v);
                  }}
                />
                <p className="text-xs text-muted-foreground">作为剧本生成与全剧结构的总量</p>
              </div>
              {/* [v116] 新建时选择视觉风格（替代原「剧集类型」字段；创建后自动绑定到项目） */}
              <div className="space-y-2">
                <Label>风格</Label>
                {systemStyles.length === 0 ? (
                  <p className="text-xs text-muted-foreground">系统风格库暂无风格，创建后可在顶栏「视觉风格」中设置</p>
                ) : (
                  <div className="grid grid-cols-4 gap-2">
                    {systemStyles.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        data-testid={`create-style-${s.id}`}
                        onClick={() => setStyleId(s.id)}
                        title={s.definition || '（未填写风格定义）'}
                        className={cn(
                          'relative block aspect-[9/16] w-full overflow-hidden rounded-lg border-2 transition-all',
                          styleId === s.id ? 'border-primary shadow-card' : 'border-transparent hover:border-primary/40',
                        )}
                      >
                        {s.imageUrl ? (
                          <img src={s.imageUrl} alt={s.name} className="h-full w-full object-cover" />
                        ) : (
                          <span className="flex h-full w-full items-center justify-center bg-gradient-to-br from-primary/15 via-muted to-primary/5 text-[10px] text-primary/60">
                            {s.name}
                          </span>
                        )}
                        <span className="absolute left-1 top-1 max-w-[calc(100%-0.5rem)] truncate rounded bg-black/55 px-1.5 py-[2px] text-[11px] font-medium leading-tight text-white">
                          {s.name}
                        </span>
                        {styleId === s.id ? (
                          <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="h-2.5 w-2.5"><path d="M5 13l4 4L19 7" strokeLinecap="round" strokeLinejoin="round" /></svg>
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                )}
                <p className="text-xs text-muted-foreground">创建后该风格将绑定到项目，生成资产时自动套用风格提示词</p>
              </div>
              <div className="space-y-2">
                <Label>画面比例</Label>
                <div className="flex flex-wrap gap-2">
                  {['9:16', '16:9', '4:3', '3:4', '1:1'].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setAspectRatio(r)}
                      className={cn(
                        'rounded-full border px-4 py-1.5 text-sm font-medium transition-colors',
                        aspectRatio === r
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-background text-muted-foreground hover:border-primary/60 hover:text-foreground'
                      )}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
              {/* [v189] 需求7：新建时即可选视频分辨率，默认 480P（与项目卡片编辑弹窗同款按钮组） */}
              <div className="space-y-2">
                <Label>视频分辨率</Label>
                <div className="flex gap-2">
                  {['480P', '720P'].map((r) => (
                    <button
                      key={r}
                      type="button"
                      data-testid={`create-resolution-${r}`}
                      onClick={() => setResolution(r)}
                      className={cn(
                        'rounded-full border px-4 py-1.5 text-sm font-medium transition-colors',
                        resolution === r
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-background text-muted-foreground hover:border-primary/60 hover:text-foreground'
                      )}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
              {/* [v211] 是否需要剧本：默认「需要剧本」；选「不需剧本」时下方给出说明 */}
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  {[{ v: true, label: '需要剧本' }, { v: false, label: '不需剧本' }].map((o) => (
                    <button
                      key={String(o.v)}
                      type="button"
                      data-testid={`create-need-script-${o.v ? 'yes' : 'no'}`}
                      data-active={needScript === o.v ? '1' : '0'}
                      onClick={() => setNeedScript(o.v)}
                      className={cn(
                        'rounded-full border px-4 py-1.5 text-sm font-medium transition-colors',
                        needScript === o.v
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-background text-muted-foreground hover:border-primary/60 hover:text-foreground',
                      )}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
                {!needScript && (
                  <p className="text-xs text-muted-foreground" data-testid="create-need-script-hint">
                    将跳过剧本信息，需手动在分镜视频中搭建拍摄脚本并制作视频。
                  </p>
                )}
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setOpen(false)}>取消</Button>
              <Button onClick={handleCreate} disabled={!name.trim()}>
                <FolderPlus className="h-4 w-4 mr-2" /> 创建并进入
              </Button>
            </DialogFooter>
          </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* [B6] 视频拆解弹窗（不传 projectId → 弹窗内填项目名新建）
          [v162c] allowPickProject：项目列表入口额外提供「选择已有项目」，
          用户可把拆解结果直接挂到任意已有项目，不必每次新建（用户明确要求）。 */}
      <VideoReverseDialog
        open={reverseOpen}
        onOpenChange={setReverseOpen}
        allowPickProject
        resumeTaskId={reverseTaskId || undefined}
        onCommitted={async (pid) => { await refreshProjects(); navigate(`/project/${pid}`); }}
      />

      {/* [v237] 口播视频生成：关窗后任务仍在跑，生成完自动重新弹窗（逻辑在组件内轮询） */}
      <NarrationDialog
        open={narrationOpen}
        onOpenChange={setNarrationOpen}
        onCreated={async (pid) => { await refreshProjects(); navigate(`/project/${pid}`); }}
      />

      {/* [v176-需求3] 删数据概览条：移除「我的项目 / 制作中 / 积分余额 / 近期消耗」四块 */}

      {/* 项目卡片网格 */}
      {myProjects.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-3 py-16 text-muted-foreground">
            <MonitorSmartphone className="h-10 w-10 opacity-40" />
            <p className="text-sm">还没有项目，点击「新建项目」开始创作</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {myProjects.map((p) => {
            /* [v181][bugfix] 进度按真实产物推导，不再读失修的死字段 currentNode */
            const prog = deriveProgress(p);
            const st = statusMap[p.status];
            return (
              <Card key={p.id} className="shadow-card hover:shadow-hover transition-shadow h-full flex flex-col group">
                <CardContent className="p-5 flex-1 flex flex-col gap-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="shrink-0 border-primary/40 text-primary">{p.type}</Badge>
                        <Badge variant="outline" className={`shrink-0 ${st.cls}`}>{st.label}</Badge>
                      </div>
                      <h3 className="mt-2 text-base font-semibold truncate text-balance" title={p.name}>{p.name}</h3>
                    </div>
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="ghost" size="icon" className="shrink-0 h-8 w-8 text-muted-foreground hover:text-destructive" aria-label="删除项目">
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
                        <AlertDialogHeader>
                          <AlertDialogTitle>确认删除项目？</AlertDialogTitle>
                          <AlertDialogDescription>
                            将删除「{p.name}」及其关联的所有数据（剧本 / 资产 / 分镜 / 视频等），此操作不可恢复。
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>取消</AlertDialogCancel>
                          <AlertDialogAction
                            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                            onClick={() => deleteProject(p.id)}
                          >
                            确认删除
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                    {/* [v70] 项目卡片：编辑画面比例/分辨率 */}
                    <Button variant="ghost" size="icon" className="shrink-0 h-8 w-8 text-muted-foreground hover:text-primary" aria-label="项目设置" onClick={() => openEditDialog(p)}>
                      <Settings2 className="h-4 w-4" />
                    </Button>
                  </div>

                  {/* 工作流进度（[v181] 按真实产物推导） */}
                  <div>
                    <div className="flex items-center justify-between text-xs text-muted-foreground mb-1.5">
                      <span className="flex items-center gap-1">
                        <FileText className="h-3 w-3" />
                        当前进度：{prog.label}
                      </span>
                      <span className="font-mono">{prog.done}/{prog.total}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${(prog.done / prog.total) * 100}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-3 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {p.updatedAt.split(' ')[0]}
                    </span>
                    {/* [v70] 展示项目画面比例/分辨率 */}
                    <span className="flex items-center gap-1">
                      <MonitorSmartphone className="h-3 w-3" />
                      {p.aspectRatio || '9:16'} · {p.videoResolution || '720P'}
                    </span>
                    <span className="flex items-center gap-1">
                      <Boxes className="h-3 w-3" />
                      {p.assets?.length ?? 0} 资产
                    </span>
                    <span className="flex items-center gap-1">
                      <Film className="h-3 w-3" />
                      {Array.isArray(p.storyboards) ? p.storyboards.length : 0} 分镜
                    </span>
                  </div>

                  <Button className="mt-auto w-full" variant={p.status === 'completed' ? 'secondary' : 'default'} onClick={() => navigate(`/project/${p.id}`)}>
                    {p.status === 'completed' ? '查看成片' : '继续创作'}
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* [v70] 项目设置弹窗：编辑画面比例/分辨率 */}
      <Dialog open={!!editTarget} onOpenChange={(v) => { if (!v && !editSaving) setEditTarget(null); }}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
          <DialogHeader>
            <DialogTitle>项目设置 · {editTarget?.name}</DialogTitle>
            <DialogDescription>调整该项目的画面比例与视频分辨率，后续生成的视频将使用新配置</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>画面比例</Label>
              <div className="flex flex-wrap gap-2">
                {['9:16', '16:9', '4:3', '3:4', '1:1'].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setEditRatio(r)}
                    className={cn(
                      'rounded-full border px-4 py-1.5 text-sm font-medium transition-colors',
                      editRatio === r
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-muted-foreground hover:border-primary/60 hover:text-foreground'
                    )}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              <Label>视频分辨率</Label>
              <div className="flex gap-2">
                {['480P', '720P'].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setEditRes(r)}
                    className={cn(
                      'rounded-full border px-4 py-1.5 text-sm font-medium transition-colors',
                      editRes === r
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-muted-foreground hover:border-primary/60 hover:text-foreground'
                    )}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditTarget(null)} disabled={editSaving}>取消</Button>
            <Button onClick={() => void saveEditDialog()} disabled={editSaving}>
              {editSaving ? '保存中…' : '保存设置'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
