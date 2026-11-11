/* 项目列表页(工作台首页) */

import {
  ArrowDownWideNarrow,
  Boxes,
  ChevronDown,
  Clapperboard,
  Clock,
  FileText,
  Film,
  FolderPlus,
  Mic,
  MonitorSmartphone,
  Plus,
  Search,
  Settings2,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
/* [B6] 视频拆解入口①：项目列表页「新建项目」旁的「导入视频」 */
import { VideoReverseDialog } from '@/components/scripts/VideoReverseDialog';
/* [v237] 口播视频生成入口（位于「导入视频」左侧） */
import { NarrationDialog } from '@/components/scripts/NarrationDialog';
/* [v263] 跳舞复刻弹窗（入口在「口播视频生成」左侧） */
import { DanceReplicaDialog } from '@/components/scripts/DanceReplicaDialog';
/* [v293] 数字人口播弹窗（入口在「舞蹈复刻」左侧）—— 图 + 台词 → 说这句话的视频 */
import { DigitalHumanDialog } from '@/components/scripts/DigitalHumanDialog';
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
/* [v274] 项目列表筛选/排序选择器 */
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useApp } from '@/contexts/AppContext';
/* [v274] 搜索输入防抖（每敲一个字都打后端没必要） */
import { useDebounce } from '@/hooks/use-debounce';
/* [v257] 空状态里的「问 AI 助手」示例问题（点一下直接发给右下角助手） */
import { AskAssistantChip } from '@/components/common/AskAssistant';
/* [v260] 项目进度判据（与顶部步骤条、项目总览共用同一份） */
import { progressSummary } from '@/lib/projectProgress';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';
import type { Project, VisualStyle } from '@/types';

const statusMap: Record<Project['status'], { label: string; cls: string }> = {
  draft: { label: '草稿', cls: 'border-muted-foreground/40 text-muted-foreground' },
  producing: { label: '制作中', cls: 'border-primary/60 text-primary' },
  completed: { label: '已完成', cls: 'border-success/60 text-success' },
};

/* [v181][bugfix] 项目进度推导：**与项目详情页（StudioPage）的 4 个节点完全同口径**。
   [v260] 判据已统一收口到 `lib/projectProgress.ts`（deriveStages / progressSummary）——
   顶部步骤条、项目总览、这张卡片三处都调同一份，避免各写一份后互相漂移
   （历史上就出现过「卡片显示剧本 1/8、点进去完全对不上」）。 */


/* [v257] 新建项目模板：新用户的第一道门槛不是「找不到按钮」，而是「6 个字段不知道怎么选」
   （总集数填几？要不要剧本？480P 还是 720P？）。
   预设 = 把这些默认值打包成一个说得清的选项；needScript 仍是每张卡的真实落库字段，
   不是假开关 —— 选「口播短片」建出来的项目就是 needScript=false，顶部不出现「剧本管理」。

   🔴 代价只写绝对真实的信息（billing_configs 实测）：
      480P 的 resolution_multiplier = 0.6，720P = 1.0 → 480P 确实省 40%；
      AI 生成按 token 实扣（script 1.2 / storyboard 1.2 / video 3.0 × token_to_credit），
      **没有固定单价** → 所以一律写「消耗积分」，绝不写「约 X 积分」这种会骗人的假数字。 */
type PresetKey = 'drama' | 'narration' | 'custom';

const PRESETS: Array<{
  key: Exclude<PresetKey, 'custom'>;
  title: string;
  /** 两行说明：第一行是「选了会得到什么配置」，第二行是「流程会怎样」 */
  desc: [string, string];
  episodes: number;
  needScript: boolean;
  recommended?: boolean;
}> = [
  {
    key: 'drama',
    title: 'AI 短剧',
    desc: ['3 集 · 竖屏 9:16', '先写剧本，再拆分镜'],
    episodes: 3,
    needScript: true,
    recommended: true,
  },
  {
    key: 'narration',
    title: '口播短片',
    desc: ['1 集 · 竖屏 9:16', '跳过剧本，直接搭分镜'],
    episodes: 1,
    needScript: false,
  },
];

export const DashboardPage: React.FC = () => {
  /* [v274] 不再解构 currentUser：列表过滤已交给后端，前端按 ownerId 二次过滤会把
     将来「我是成员但不是 owner」的项目挡在外面。 */
  const { projects, createProject, deleteProject, transactions, refreshProjects } = useApp();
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
  /* [v257] 预设模板 + 高级设置折叠：默认 drama 的默认值与改造前**完全一致**
     （3 集 / 9:16 / 480P / 需要剧本），所以老用户的创建习惯零变化。 */
  const [preset, setPreset] = useState<PresetKey>('drama');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  /* [v257] 用户开始手动改字段 = 他已经不满足于模板了 → 标记成「自定义」，避免卡片高亮与真实配置不符 */
  const markCustom = () => setPreset('custom');
  /* [B6] 视频拆解弹窗开关（项目列表页入口） */
  const [reverseOpen, setReverseOpen] = useState(false);
  /* [v164] 从任务中心点「视频拆解」卡片跳回来时带的 taskId（恢复那次拆解的结果） */
  const [reverseTaskId, setReverseTaskId] = useState('');
  /* [v237] 口播视频生成弹窗开关（与「导入视频」并列，位于其左侧） */
  const [narrationOpen, setNarrationOpen] = useState(false);
  /* [v263] 跳舞复刻弹窗开关（位于「口播视频生成」左侧） */
  const [danceOpen, setDanceOpen] = useState(false);
  /* [v293] 数字人口播弹窗开关（位于「舞蹈复刻」左侧，用户指定位置） */
  const [digitalHumanOpen, setDigitalHumanOpen] = useState(false);

  /* [v259][bugfix] 进入列表页时刷新一次项目数据。
     卡片上的「当前进度 x/4」是拿 project.assets / shotCount 推导的，而资产库、分镜管理、
     剧本页的写操作**都不会通知这层全局缓存** → 不刷新就只能看到「上一次进这个页面时」的旧进度
     （用户在项目内页已经踩过同一个坑，这里一并处理，避免同一个根因在列表页复现）。 */
  useEffect(() => {
    void refreshProjects();
  }, [refreshProjects]);

  /* [v164] 任务卡点击 → `/dashboard?reverseTask=<id>`：打开拆解弹窗并恢复结果。
     处理完立即清掉参数，避免用户手动关窗后又被弹出来。 */
  useEffect(() => {
    const rid = searchParams.get('reverseTask') || '';
    if (!rid) return;
    setReverseTaskId(rid);
    setReverseOpen(true);
    setSearchParams((prev) => { prev.delete('reverseTask'); return prev; }, { replace: true });
  }, [searchParams, setSearchParams]);

  /* [v296] 数字人口播任务卡点击 → `/?dhTask=<id>`：打开弹窗并定位到那条任务。
     🔴 是 `/?`，不是 `/dashboard?` —— 本页在路由表里挂的就是 `/`，
        `/dashboard` 会命中 `path="*"` 的兜底 `Navigate to="/" replace`，
       **query 被整条丢掉**，弹窗永远打不开（点了像没反应）。实测踩到。
     与上面 reverseTask 同一套口径：处理完立即清参，否则用户手动关窗后会被参数again弹出来。
     🔴 必须**同时** setDigitalHumanOpen(true)：弹窗是常驻渲染的（open 控制显隐），
        只设 taskId 不置 open 的话，任务在跑也看不见任何东西。 */
  const [digitalHumanTaskId, setDigitalHumanTaskId] = useState('');
  useEffect(() => {
    const did = searchParams.get('dhTask') || '';
    if (!did) return;
    setDigitalHumanTaskId(did);
    setDigitalHumanOpen(true);
    setSearchParams((prev) => { prev.delete('dhTask'); return prev; }, { replace: true });
  }, [searchParams, setSearchParams]);

  /* [v308] 形象换装页点「去口播」→ `/?dhPortrait=<portraitId>`：打开弹窗并预填这张成品。
     传 id 不传 URL：地址栏里塞一长串图片地址既难看又会被各种转发弄坏；
     id 是稳定的，查一次列表就能拿到地址（列表本来就按「公共 + 自己」过滤）。
     🔴 仍必须是 `/?`：本页挂在 `/`，写 `/dashboard` 会命中通配兜底把 query 丢掉（v296 踩过）。 */
  const [digitalHumanPortraitUrl, setDigitalHumanPortraitUrl] = useState('');
  useEffect(() => {
    const pid = searchParams.get('dhPortrait') || '';
    if (!pid) return;
    setSearchParams((prev) => { prev.delete('dhPortrait'); return prev; }, { replace: true });
    void (async () => {
      try {
        const r = await api.listPortraits(true);
        const hit = r.items?.find((x) => x.id === pid);
        if (hit?.imageUrl) {
          setDigitalHumanPortraitUrl(hit.imageUrl);
          setDigitalHumanOpen(true);
        }
      } catch {
        /* 查不到就只是不预填，弹窗本身照常可用 —— 不能因为这一步失败就把入口堵死 */
      }
    })();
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

  /* [v274] 项目列表搜索 / 筛选 / 排序 —— 数据源是后端，不是全局 projects 的内存过滤。
     🔴 刻意**不把 `projects` 放进 effect 依赖**：`updateProject` 是乐观更新（先改本地再落后端），
     若依赖了 projects，改完名字会立刻再拉一次 GET，而后端 PATCH 可能还没落库 →
     界面闪回旧名字。所以刷新只由「筛选条件变化」和本地的 reloadKey 驱动。 */
  const [kwInput, setKwInput] = useState('');
  const kw = useDebounce(kwInput, 300);
  const [filterStatus, setFilterStatus] = useState<'all' | Project['status']>('all');
  const [filterType, setFilterType] = useState<string>('all');
  const [sortKey, setSortKey] = useState<'createdAt' | 'updatedAt' | 'name'>('createdAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [servedList, setServedList] = useState<Project[] | null>(null);
  const [listReloadKey, setListReloadKey] = useState(0);

  const hasFilter = kw.trim() !== '' || filterStatus !== 'all' || filterType !== 'all';

  useEffect(() => {
    let dead = false;
    api
      .projects({
        keyword: kw.trim() || undefined,
        status: filterStatus === 'all' ? undefined : filterStatus,
        type: filterType === 'all' ? undefined : filterType,
        sort: sortKey,
        order: sortOrder,
      })
      .then((r) => {
        if (!dead) setServedList(r.projects);
      })
      .catch(() => {
        /* 失败时保留上一次结果，不要清空列表（清空会让用户以为项目没了） */
      });
    return () => {
      dead = true;
    };
  }, [kw, filterStatus, filterType, sortKey, sortOrder, listReloadKey]);

  /* 后端返回的已是「我可见的项目」，不再按 ownerId 前端二次过滤（[v274] 原写过
     `projects.filter(p => p.ownerId === currentUser?.id)`，接团队成员后会屏蔽成员项目）。
     首帧 servedList 为 null 时用全局缓存兜底，避免列表闪一下空白。 */
  const myProjects = servedList ?? projects;
  const noProjectAtAll = projects.length === 0;

  /* [v257] 选中模板 → 一次性把 4 个字段填好并收起高级设置（用户不用再答那 4 道题）。
     选「自定义」不清空已填值，只是把高级设置展开让用户自己改。 */
  const applyPreset = (k: PresetKey) => {
    setPreset(k);
    setAdvancedOpen(k === 'custom');
    if (k === 'drama') {
      setEpisodes(3);
      setAspectRatio('9:16');
      setResolution('480P');
      setNeedScript(true);
    } else if (k === 'narration') {
      setEpisodes(1);
      setAspectRatio('9:16');
      setResolution('480P');
      setNeedScript(false);
    }
  };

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
    /* [v257] 模板与折叠状态也一起复位，避免上次选了「口播」下次打开还停在口播 */
    setPreset('drama');
    setAdvancedOpen(false);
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
          {/* [v293] 数字人口播：位于「舞蹈复刻」**左侧**（用户指定位置）→ 弹窗 */}
          <Button variant="outline" data-testid="dashboard-digital-human" onClick={() => setDigitalHumanOpen(true)}>
            <UserRound className="h-4 w-4 mr-2" /> 数字人口播
          </Button>
          {/* [v263] 跳舞复刻：位于「口播视频生成」**左侧**（用户指定位置）→ 弹窗 */}
          <Button variant="outline" data-testid="dashboard-dance-replica" onClick={() => setDanceOpen(true)}>
            <Clapperboard className="h-4 w-4 mr-2" /> 舞蹈复刻
          </Button>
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
              {/* [v257] 明确告诉用户「不用纠结」——新用户看到 6 个字段会以为都要想清楚 */}
              <DialogDescription>选一个模板就行，这些设置创建后随时能改</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              {/* [v257] 全弹窗唯一必填项 */}
              <div className="space-y-2">
                <Label htmlFor="project-name">项目名称</Label>
                <Input
                  id="project-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：都市逆袭：豪门弃少"
                  autoFocus
                />
              </div>

              {/* [v257] 模板：把「集数/比例/分辨率/要不要剧本」4 个决策收敛成 1 个选择 */}
              <div className="space-y-2">
                <Label>从哪开始</Label>
                <div className="grid grid-cols-3 gap-2" data-testid="create-presets">
                  {PRESETS.map((p) => {
                    const active = preset === p.key;
                    return (
                      <button
                        key={p.key}
                        type="button"
                        data-testid={`create-preset-${p.key}`}
                        data-active={active ? '1' : '0'}
                        onClick={() => applyPreset(p.key)}
                        className={cn(
                          'relative flex flex-col items-start gap-1 rounded-lg border-2 p-2.5 text-left transition-all',
                          active ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40',
                        )}
                      >
                        {p.recommended ? (
                          <span className="absolute -top-2 right-1.5 rounded-full bg-primary px-1.5 py-[1px] text-[10px] font-medium text-primary-foreground">
                            推荐
                          </span>
                        ) : null}
                        <span className={cn('text-sm font-semibold', active ? 'text-primary' : 'text-foreground')}>{p.title}</span>
                        <span className="text-[11px] leading-snug text-muted-foreground">{p.desc[0]}</span>
                        <span className="text-[11px] leading-snug text-muted-foreground">{p.desc[1]}</span>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    data-testid="create-preset-custom"
                    data-active={preset === 'custom' ? '1' : '0'}
                    onClick={() => applyPreset('custom')}
                    className={cn(
                      'relative flex flex-col items-start gap-1 rounded-lg border-2 p-2.5 text-left transition-all',
                      preset === 'custom' ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40',
                    )}
                  >
                    <span className={cn('text-sm font-semibold', preset === 'custom' ? 'text-primary' : 'text-foreground')}>自定义</span>
                    <span className="text-[11px] leading-snug text-muted-foreground">自己选集数</span>
                    <span className="text-[11px] leading-snug text-muted-foreground">比例和分辨率</span>
                  </button>
                </div>
                {/* 选完把「我刚选了什么」摊开写出来，别让用户靠记忆核对 */}
                <p className="text-xs text-muted-foreground" data-testid="create-preset-summary">
                  将创建：{episodes} 集 · {aspectRatio} · {resolution} · {needScript ? '需要剧本' : '跳过剧本（直接在分镜里搭）'}
                </p>
              </div>

              {/* [v257] 高级设置：原来的 5 个字段全部搬进来，默认收起（新用户看不见就不用答） */}
              <div className="rounded-lg border border-border">
                <button
                  type="button"
                  data-testid="create-advanced-toggle"
                  onClick={() => setAdvancedOpen((v) => !v)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  <span>高级设置（集数 / 比例 / 分辨率 / 剧本 / 风格）</span>
                  <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 transition-transform', advancedOpen && 'rotate-180')} />
                </button>
                {advancedOpen && (
                  <div className="space-y-4 border-t border-border p-3">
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
                          markCustom();
                        }}
                      />
                      <p className="text-xs text-muted-foreground">作为剧本生成与全剧结构的总量</p>
                    </div>
                    {/* [v211] 是否需要剧本：默认「需要剧本」；选「不需剧本」时下方给出说明。
                        [v257] 这个字段新用户根本不会答（他不知道剧本和分镜的关系）→ 已收进高级设置，
                        模板里的「口播短片」就是 needScript=false 的快捷路径。 */}
                    <div className="space-y-2">
                      <Label>是否需要剧本</Label>
                      <div className="flex items-center gap-2">
                        {[{ v: true, label: '需要剧本' }, { v: false, label: '不需剧本' }].map((o) => (
                          <button
                            key={String(o.v)}
                            type="button"
                            data-testid={`create-need-script-${o.v ? 'yes' : 'no'}`}
                            data-active={needScript === o.v ? '1' : '0'}
                            onClick={() => { setNeedScript(o.v); markCustom(); }}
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
                    <div className="space-y-2">
                      <Label>画面比例</Label>
                      <div className="flex flex-wrap gap-2">
                        {['9:16', '16:9', '4:3', '3:4', '1:1'].map((r) => (
                          <button
                            key={r}
                            type="button"
                            onClick={() => { setAspectRatio(r); markCustom(); }}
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
                    {/* [v189] 需求7：新建时即可选视频分辨率，默认 480P
                        [v257] 补上真实代价：billing_configs 里 480P 倍率 0.6、720P 1.0 → 480P 省 40% */}
                    <div className="space-y-2">
                      <Label>视频分辨率</Label>
                      <div className="flex gap-2">
                        {[
                          { v: '480P', hint: '省 40% 积分' },
                          { v: '720P', hint: '标准' },
                        ].map((r) => (
                          <button
                            key={r.v}
                            type="button"
                            data-testid={`create-resolution-${r.v}`}
                            onClick={() => { setResolution(r.v); markCustom(); }}
                            className={cn(
                              'rounded-full border px-4 py-1.5 text-sm font-medium transition-colors',
                              resolution === r.v
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-border bg-background text-muted-foreground hover:border-primary/60 hover:text-foreground'
                            )}
                          >
                            {r.v}
                            <span className={cn('ml-1 text-[10px]', resolution === r.v ? 'text-primary-foreground/70' : 'text-muted-foreground/70')}>
                              {r.hint}
                            </span>
                          </button>
                        ))}
                      </div>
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
                  </div>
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

      {/* [v293] 数字人口播：图 + 台词 → 说这句话的视频。
          [v296] 点生成即关窗、任务进右侧任务栏、完成后再自动弹回来（轮询在组件内）。
          initialTaskId：从任务栏点卡片进来时定位到那条任务。 */}
      <DigitalHumanDialog
        open={digitalHumanOpen}
        onOpenChange={setDigitalHumanOpen}
        initialTaskId={digitalHumanTaskId || undefined}
        initialImageUrl={digitalHumanPortraitUrl || undefined}
      />

      {/* [v237] 口播视频生成：关窗后任务仍在跑，生成完自动重新弹窗（逻辑在组件内轮询） */}
      <NarrationDialog
        open={narrationOpen}
        onOpenChange={setNarrationOpen}
        onCreated={async (pid) => { await refreshProjects(); navigate(`/project/${pid}`); }}
        /* [v263c] 与「跳舞复刻」互为切换：关一个开另一个 */
        onSwitchToDance={() => { setNarrationOpen(false); setDanceOpen(true); }}
      />

      {/* [v263] 跳舞复刻：同样做成弹窗（用户：「算了，做成单独的弹窗吧，不要单独的页面了」）。
          两者互相「切换」= 关一个开另一个，不走路由、不新增页面。 */}
      <DanceReplicaDialog
        open={danceOpen}
        onOpenChange={setDanceOpen}
        /* [v266] 创建项目后与口播同一条收尾：刷新列表 + 直接进新项目 */
        onCreated={async (pid) => { await refreshProjects(); navigate(`/project/${pid}`); }}
        /* [v268] 建完项目**不跳走**（还要在弹窗里继续生成）→ 这里只刷新列表，
           否则用户得手动刷页面才看得到新项目。跳转由上一条 onCreated 负责。 */
        onProjectReady={async () => { await refreshProjects(); }}
        onSwitchToNarration={() => { setDanceOpen(false); setNarrationOpen(true); }}
      />

      {/* [v176-需求3] 删数据概览条：移除「我的项目 / 制作中 / 积分余额 / 近期消耗」四块 */}

      {/* [v274] 项目列表工具条：搜索 / 筛选 / 排序。
          完全没有任何项目时不渲染（新用户看到搜索框只会疑惑「我什么都没有搜什么」）。 */}
      {!noProjectAtAll && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] max-w-sm flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={kwInput}
              onChange={(e) => setKwInput(e.target.value)}
              placeholder="搜索项目名称或一句话概括"
              className="pr-9 pl-9"
              aria-label="搜索项目"
            />
            {kwInput && (
              <button
                type="button"
                onClick={() => setKwInput('')}
                aria-label="清空搜索"
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <Select value={filterStatus} onValueChange={(v) => setFilterStatus(v as 'all' | Project['status'])}>
            <SelectTrigger className="w-[120px]" aria-label="按状态筛选">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部状态</SelectItem>
              <SelectItem value="draft">草稿</SelectItem>
              <SelectItem value="producing">制作中</SelectItem>
              <SelectItem value="completed">已完成</SelectItem>
            </SelectContent>
          </Select>

          <Select value={filterType} onValueChange={setFilterType}>
            <SelectTrigger className="w-[110px]" aria-label="按类型筛选">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部类型</SelectItem>
              <SelectItem value="短剧">短剧</SelectItem>
              <SelectItem value="漫剧">漫剧</SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={`${sortKey}-${sortOrder}`}
            onValueChange={(v) => {
              const [k, o] = v.split('-');
              setSortKey(k as 'createdAt' | 'updatedAt' | 'name');
              setSortOrder(o as 'asc' | 'desc');
            }}
          >
            <SelectTrigger className="w-[150px]" aria-label="排序方式">
              <ArrowDownWideNarrow className="mr-1 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="createdAt-desc">最新创建</SelectItem>
              <SelectItem value="createdAt-asc">最早创建</SelectItem>
              <SelectItem value="updatedAt-desc">最近更新</SelectItem>
              <SelectItem value="name-asc">名称正序</SelectItem>
              <SelectItem value="name-desc">名称倒序</SelectItem>
            </SelectContent>
          </Select>

          {hasFilter && (
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={() => {
                setKwInput('');
                setFilterStatus('all');
                setFilterType('all');
              }}
            >
              清空筛选
            </Button>
          )}

          <span className="ml-auto text-xs text-muted-foreground">
            共 {myProjects.length} 个项目
          </span>
        </div>
      )}

      {/* 项目卡片网格 */}
      {noProjectAtAll ? (
        /* [v257] 空状态从「一句灰字」改成决策卡：
           ① 一个明确主按钮（原来只写了「点击新建项目」，等于让用户自己去右上角找）
           ② 两条可点的 AI 助手示例问题（新用户不会想到右下角悬浮球能干活） */
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-4 py-14 text-center">
            <MonitorSmartphone className="h-10 w-10 text-muted-foreground/40" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">还没有项目</p>
              <p className="text-xs text-muted-foreground">选个模板开始，第一集很快就能出来</p>
            </div>
            <Button onClick={() => setOpen(true)}>
              <Plus className="h-4 w-4 mr-2" /> 新建项目
            </Button>
            <div className="flex flex-col items-center gap-2 pt-1">
              <span className="text-[11px] text-muted-foreground">或者直接让 AI 助手帮你起头</span>
              <div className="flex flex-wrap justify-center gap-2">
                <AskAssistantChip
                  label="「帮我写一个都市逆袭的短剧，3 集」"
                  text="帮我做一个都市逆袭题材的短剧：3 集，竖屏 9:16，需要剧本。先帮我建项目并生成剧本。"
                />
                <AskAssistantChip
                  label="「我不知道从哪开始」"
                  text="我是新用户，第一次用这个平台。请用最短的流程告诉我：要做出第一集成片，我第一步该点哪里、第二步做什么。"
                />
              </div>
            </div>
          </CardContent>
        </Card>
      ) : myProjects.length === 0 ? (
        /* [v274] 有项目但筛出来为空 —— 与「一个新项目都没有」是两回事，
           这里绝不能复用上面那张「新建第一个项目」的决策卡（会让人误以为数据丢了）。 */
        <Card>
          <CardContent className="flex flex-col items-center justify-center gap-3 py-14 text-center">
            <Search className="h-8 w-8 text-muted-foreground/50" />
            <p className="text-sm text-muted-foreground">没有符合当前条件的项目</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setKwInput('');
                setFilterStatus('all');
                setFilterType('all');
              }}
            >
              清空筛选条件
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {myProjects.map((p) => {
            /* [v181][bugfix] 进度按真实产物推导，不再读失修的死字段 currentNode */
            const prog = progressSummary(p);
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
                            /* [v274] 删除接口没有返回值可供本地 remove 后自洽 —— 列表数据源是后端，
                               必须显式触发一次重拉，否则刚删的卡片还挂在页面上。 */
                            onClick={async () => {
                              await deleteProject(p.id);
                              setListReloadKey((k) => k + 1);
                            }}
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
