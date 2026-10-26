/* [B6] 视频拆解弹窗——粘贴抖音链接 / 上传视频文件 → 后端解析+抽帧+视觉理解 → 预览初稿 → 确认落库
   设计约束（用户拍板）：
   - 两个标签页：粘贴链接 / 上传视频（上传这条最稳，保留）
   - 必须先预览、再确认落库（预览阶段不写任何库，可反复重试）
   - 进度用内联进度区表达，绝不弹 toast（用户硬性要求「所见即所得」）
   - 拆解结果是「一份可编辑的初稿」，落库后可在剧本/分镜里继续改
   [v162] 用户 11 项优化点：
   - 优化点1/12「导入视频下面填写项目名称的时候需要有项目信息 / 要有新建项目的那些信息」
     → 新建项目区补「画面比例 + 集数」（与项目列表「新建项目」弹窗口径一致）
   - 优化点2「导入视频链接需要有历史记录」→ 链接输入带历史下拉（localStorage，可回选/清除）
   - 优化点3「15s 分镜分成三个了，应该要放在分镜镜头里面」→ 预览改按 groups 展示
     「分镜 → N 个镜头」二级结构（15s 内 = 1 分镜 + N 镜头，超 15s 由大模型判分镜数）
   [v162c] 用户追加两项：
   - 「导入视频那个题材不要啊，应该是新建项目的风格」→ **删掉「题材」（短剧/漫剧）选择器**，
     只保留与「新建项目」一致的「风格」图片选择器（风格才是 v116 起真正生效的那一项）。
   - 「导入视频下面的项目可以选择任意的一个已有的项目，不需要每次都新建，在项目列表那里」
     → 项目列表入口（allowPickProject）多出「选择已有项目 / 新建项目」切换：
     选已有项目时隐藏新建字段、不绑风格，落库直接追加到所选项目（后端 commit 支 projectId 分支）。 */

import {
  AlertCircle, CheckCircle2, FileVideo, FolderOpen, FolderPlus, History, Link2, Loader2, Sparkles, Trash2, UploadCloud, Video, Wand2,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useApp } from '@/contexts/AppContext';
import type { TaskItem } from '@/hooks/useTaskCenter';
/* [v164] 任务中心增删入口：拆解任务落 script_tasks 后，提交时要**毫秒级**插到右侧任务列表；
   取消/失败时把对应任务条移除（用户要求「取消了就删掉」「失败也删掉并释放弹窗」）。 */
import { refreshTasksNow, removeTaskItem, upsertTaskItem } from '@/hooks/useTaskCenter';
import { cn } from '@/lib/utils';
import { ApiError, api } from '@/services/api';
import { VIDEO_RESOLUTIONS } from '@/services/constants';
/* [v169] 拆解「重试」的来源参数持久化：提交时把来源（链接/上传 token）+ 落库参数存到
   localStorage，供任务卡的「重试」按钮回传。为什么必须由前端存 —— 见该模块头部注释。 */
import { clearReverseRetryParams, saveReverseRetryParams } from '@/services/videoReverseRetryParams';
import type { CatalogModel, Episode, VideoReverseResult, VideoReverseTaskResp, VisualStyle } from '@/types';

type SourceTab = 'link' | 'upload';

/* [v163-需求4] 一键生成的「终点阶段」选项（用户原话：「像之前的分镜管理一键生成那样，
   但这次只需要跑到哪一步为止」）。
   ⚠️ 起点固定为「自动匹配资产」——视频拆解落库时已经把 剧本/幕/分镜/镜头/资产 全部写好，
   再从「分镜生成」跑一遍等于把刚拆出来的分镜整集替换掉（且白扣一次 LLM）。因此这里
   **只暴露终点**，不给起点选择；选项也相应少了 storyboard/lens 两项（它们必然已完成）。 */
const AUTO_LAST_STAGES = [
  { value: '', label: '仅导入，不生成', desc: '只落库剧本/分镜/资产，不跑任何生成步骤' },
  { value: 'asset', label: '自动匹配资产', desc: '为分镜匹配参考图并写入（默认）' },
  { value: 'prompt', label: '加到「提示词提取」', desc: '额外提取视频提示词，不生成视频' },
  { value: 'video', label: '到视频生成为止', desc: '生成完所有分镜视频即结束，不组装成片' },
  { value: 'compose', label: '组装成片', desc: '前面全跑，视频跑完后自动合成一条成片' },
] as const;

/* [v168] 后端「一键生成」在没传视频模型时的兜底默认值（PipelineService.blankTo 里同值）。
   仅用于**兜底兜底**：正常情况下用户在下面选，或后端模型目录的 isDefault 给出默认项。 */
const FALLBACK_VIDEO_MODEL = 'doubao-seedance-2-0-mini-260615';
/* [v168b] 一键生成的默认分辨率：480P。
   与「分镜管理 → 一键生成」的 ONE_CLICK_RESOLUTION 保持一致（480P 单价系数 0.6，比 720P 省）。 */
const DEFAULT_AUTO_RESOLUTION = '480P';

/* [v162] 画面比例选项（与「新建项目」弹窗一致，白名单同后端 SHOT_RATIOS） */
const RATIOS = ['9:16', '16:9', '4:3', '3:4', '1:1'];
/* [v162] 链接历史：最近 8 条，localStorage 持久化（用户优化点2） */
const LINK_HISTORY_KEY = 'yingju:video-reverse:link-history';
const LINK_HISTORY_MAX = 8;

const readLinkHistory = (): string[] => {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = JSON.parse(localStorage.getItem(LINK_HISTORY_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [];
  } catch {
    return [];
  }
};

const pushLinkHistory = (link: string): string[] => {
  const v = link.trim();
  if (!v) return readLinkHistory();
  const next = [v, ...readLinkHistory().filter((x) => x !== v)].slice(0, LINK_HISTORY_MAX);
  try { localStorage.setItem(LINK_HISTORY_KEY, JSON.stringify(next)); } catch { /* 写失败忽略 */ }
  return next;
};

interface VideoReverseDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** 已有项目时传入 → 结果落到该项目；否则让用户填项目名新建 */
  projectId?: string;
  projectName?: string;
  /** [v162c] 允许「选择已有项目」（项目列表入口传 true）：
   *  入口页没有预设项目，但用户往往想把拆解结果挂到已有项目里而不是每次新建。
   *  传 false（默认）保持旧行为 —— 只新建，避免项目内页面出现多余的切换。 */
  allowPickProject?: boolean;
  /** 落库成功回调（返回新/已有 projectId） */
  onCommitted: (projectId: string) => void;
  /** [v164] 恢复某次拆解：从右侧任务列表点「视频拆解」卡片进来时传入 taskId，
   *  弹窗打开后直接拉取那次的拆解结果（已完成 → 显示确认页；仍在跑 → 显示进度并续轮询）。
   *  为什么要这个入口：拆解任务改成「提交即关窗、进度在任务列表看」之后，
   *  用户必须能**从任务卡回到这里**才能确认导入（用户明确要求这一点）。 */
  resumeTaskId?: string;
}

/** [v157] 进度阶段展示（后端已改为「原生视频理解」为主路径、抽帧为兜底，
 *  故这里用「关键词分组」匹配真实 stage，而不是靠某一句固定文案）。 */
const STAGES = ['准备视频', '传输视频', 'AI 解析视频', '转存封面', '整理初稿'];
/** 每个展示阶段对应的后端 stage 关键词（命中任一即算进入该阶段）
 *  [v174-需求6] 长视频会被切片后逐段理解，故补上「切分视频 / AI 正在拆解第 N 段 / 合并分段拆解结果」
 *  三处新文案，避免分段任务跑起来时进度条停在高亮不动的状态。 */
const STAGE_KEYS: string[][] = [
  ['读取上传视频', '解析抖音链接'],
  ['下载视频', '上传视频到识别通道', '抽取画面帧', '切分视频'],
  ['AI 正在观看完整视频', 'AI 正在阅读画面', 'AI 正在拆解第', '视觉理解'],
  ['转存预览封面', '上传封面'],
  ['合并分段拆解结果', '整理拆解结果', '整理初稿'],
];

/* [v164] 生成拆解任务 id（= 后端 script_tasks.id，前后端共用同一个 key）。
   为什么要前端生成：提交后要**毫秒级**把任务卡插进右侧列表，等后端返回 id 就晚了。
   格式对齐任务中心的卡片 id 约定（`script-<id>` 由 TaskCenter 侧拼），这里存裸 id。 */
const newReverseTaskId = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  /* 兜底：UUID v4 形状（后端只当字符串用，不校验版本位） */
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
};

export const VideoReverseDialog: React.FC<VideoReverseDialogProps> = ({
  open,
  onOpenChange,
  projectId: presetProjectId,
  projectName: presetProjectName,
  allowPickProject = false,
  onCommitted,
  resumeTaskId,
}) => {
  /* [v162c] 项目列表入口可从「我的项目」里挑一个已有项目落库（用户：不需要每次都新建）。
     取 AppContext 的 projects 做数据源 —— 与项目列表页同一份缓存，不需要额外请求。 */
  const { projects, currentUser } = useApp();
  const myProjects = useMemo(
    () => projects.filter((p) => !currentUser?.id || p.ownerId === currentUser.id),
    [projects, currentUser?.id],
  );
  /* [v162c] 落库目标模式：「新建项目」/「选择已有项目」。
     默认 new —— 保持项目列表入口原有行为不变，避免用户没注意就把内容导进别的项目；
     要挂到已有项目只需在顶部点一下切换。projectId 已预设（项目内入口）时整个切换器不渲染。 */
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [pickProjectId, setPickProjectId] = useState('');
  /* 真正用于提交的 projectId：预设优先；否则取「选择已有项目」下选中的那个 */
  const targetProjectId = presetProjectId
    || (allowPickProject && mode === 'existing' ? pickProjectId : '');
  /* 挂已有项目时不写风格绑定（风格跟项目走，已有项目早就绑好了） */
  const willCreateProject = !targetProjectId;
  const [tab, setTab] = useState<SourceTab>('link');
  const [link, setLink] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [uploadToken, setUploadToken] = useState('');
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [projectName, setProjectName] = useState('');
  /* [v162] 新建项目的两项基础信息（用户优化点1/12：画面比例 + 集数）
     [v162c] 「题材」已按用户要求移除（「导入视频那个题材不要啊」），
     项目题材由后端固定为「短剧」——用户可见的区分项是「风格」。 */
  const [aspectRatio, setAspectRatio] = useState('9:16');
  const [episodes, setEpisodes] = useState(1);
  /* [v162b] 用户 #15「导入视频的项目信息要生效、要跟新建项目一样」——
     核对项目列表「新建项目」弹窗后确认：它的字段是「项目名称 / 总集数 / 风格 / 画面比例」，
     其中「风格」是 v116 用来替代旧「剧集类型」的核心项（带图片选择器，创建后绑定到项目、
     生成资产时自动套用风格提示词）。此前本弹窗只有题材/画面比例/集数、独缺「风格」，
     所以用户感觉「跟新建项目不一样」。这里补齐风格选择，并在 commit 后写入项目风格绑定。 */
  const [styleId, setStyleId] = useState('');
  const [systemStyles, setSystemStyles] = useState<VisualStyle[]>([]);
  /* [v162] 链接历史（localStorage）与下拉展开态 */
  const [linkHistory, setLinkHistory] = useState<string[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [task, setTask] = useState<VideoReverseTaskResp | null>(null);
  const [starting, setStarting] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState('');
  /* [v163-需求4] 一键生成终点阶段：'' = 仅导入不生成（默认，保持原有「导入只是导入」的语义）；
     其余值 = 落库后自动接一条流水线跑到该阶段为止。 */
  const [autoLastStage, setAutoLastStage] = useState<string>('');
  /* [v168] 一键生成的视频模型（用户原话：「视频拆解的时候如果用户选择到视频生成及合成，
     多一行视频模型选择，默认选择后台配置的默认模型」）。
     - 仅当终点含视频（video / compose）时才渲染这一行；
     - 默认值优先级：后端模型目录 isDefault > 列表第一个 > 硬编码兜底（与「分镜管理」一键生成同口径，
       绝不硬编码某个厂商）；
     - 选完透传给后端 autoVideoModel → 流水线用该模型提交视频。 */
  const [autoVideoModel, setAutoVideoModel] = useState<string>('');
  const [videoModels, setVideoModels] = useState<CatalogModel[]>([]);
  /* [v168b] 一键生成的视频分辨率（用户：「分辨率的选择也加一下呀，要跟原来分镜一键生成那里一样哇」）。
     默认 480P，与「分镜管理 → 一键生成」同口径；仅终点含视频时渲染，随请求透传 autoResolution。 */
  const [autoResolution, setAutoResolution] = useState<string>(DEFAULT_AUTO_RESOLUTION);
  /* 终点是否真的会跑到「视频生成」（compose 含视频，故一并算上） */
  const needVideoModel = autoLastStage === 'video' || autoLastStage === 'compose';
  /* [v163-需求4] 导入 + 一键生成成功后的内联完成态（非空即表示已落库并已起流程，
     此时不再关窗，改为展示「已导入 / 生成已在后台运行」+ 跳转入口） */
  const [doneResult, setDoneResult] = useState<{ projectId: string; episodeId: string; pipelineId: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pollRef = useRef<number | null>(null);
  /* [v164] 乐观任务卡的锚点：提交时就记下开始时间与目标项目，
     轮询回来的响应可能还没带 projectId（新建项目要等 commit 才有），
     先用这两个值把卡片撑起来，避免卡片"没有项目、跳不过去"。 */
  const cardStartedAtRef = useRef<string>('');
  const pendingProjectIdRef = useRef<string>('');
  /* [v164] 轮询回调里要读"弹窗当前是否打开"（决定要不要自动拉回确认页）。
     用 ref 而不是直接把 open 放进 useCallback 依赖：后者会让 startPolling 每次开关窗都重建，
     而它是 setTimeout 循环的闭包宿主 —— 重建会导致轮询被意外打断/重复起。 */
  const openRef = useRef(open);
  useEffect(() => { openRef.current = open; }, [open]);
  /* [v164] 提交时的「落库参数」快照。
     为什么需要：提交后弹窗立即关闭 → reset() 把项目名/画面比例/集数等**表单态**清空了，
     而用户稍后从任务卡回到确认页时还要用这些值去 commit。用 ref 存一份，
     重开确认页时按需回填，避免用户"填过的项目名又没了、还得重输"。 */
  const commitCtxRef = useRef<{
    projectId: string;
    projectName: string;
    aspectRatio: string;
    episodes: number;
    styleId: string;
    autoLastStage: string;
    /* [v168] 视频模型也要进快照：弹窗关闭后会 reset()，从任务卡回到确认页时
       得靠快照把用户选过的模型带到 commit 请求里，否则会退回后端兜底默认值。 */
    autoVideoModel: string;
    /* [v168b] 分辨率同理进快照 */
    autoResolution: string;
  } | null>(null);

  /* 打开时载入链接历史（不 reset，历史是跨次保留的） */
  useEffect(() => {
    if (open) setLinkHistory(readLinkHistory());
  }, [open]);

  /* [v162b] 打开且需新建项目时加载系统视觉风格（与项目列表「新建项目」弹窗同源同接口），
     默认选中第一个，保证用户的「导入视频」和「新建项目」看到的是同一套风格选项。
     [v162c] 条件由 presetProjectId 改为 willCreateProject：选了「已有项目」时不加载风格
     （已有项目的风格早就绑好了，这里再显示会让人以为还能改）。 */
  useEffect(() => {
    if (!open || !willCreateProject) return;
    api.listVisualStyles('system')
      .then((r) => {
        setSystemStyles(r.styles ?? []);
        setStyleId((prev) => prev || (r.styles?.[0]?.id ?? ''));
      })
      .catch(() => setSystemStyles([]));
  }, [open, willCreateProject]);

  /* [v168] 加载可用视频模型（终点含视频时的那一行下拉用）。
     默认选「后台配置的默认模型」= 模型目录里 isDefault=1 的那条；
     目录没标默认时退回第一个，最后才用硬编码兜底 —— 与「分镜管理 → 一键生成」口径一致。
     ⚠️ 这里**显式排序**：`/models/available` 的返回顺序由 SQL 决定、MySQL 不保证稳定，
     而库里可能存在**不止一条** is_default=1 的视频模型（实测本环境就有 2 条）
     → 不排序会出现「同一份配置、每次打开弹窗默认模型不一样」。
     排序键：isDefault 优先，其次按 code 字典序（纯确定性兜底）。 */
  useEffect(() => {
    if (!open) return;
    api.availableModels('video')
      .then((r) => {
        const list = (r.models || [])
          .filter((m) => m.status === 'enabled')
          .sort((a, b) => (Number(b.isDefault) - Number(a.isDefault)) || a.code.localeCompare(b.code));
        setVideoModels(list);
        setAutoVideoModel((prev) => {
          if (prev) return prev;                                  /* 用户已经选过 → 不覆盖 */
          return list.find((m) => m.isDefault)?.code ?? list[0]?.code ?? FALLBACK_VIDEO_MODEL;
        });
      })
      .catch(() => setVideoModels([]));
  }, [open]);

  /* [v164] 把拆解进度同步到右侧任务中心的卡片（按 id 覆盖式 upsert，不会插出两条）。
     ⚠️ 只在这里维护「title / 进度 / 状态」；取消按钮由 TaskCenter 按 type=script 自动渲染
     （isScriptRunning 条件恰好命中：status=running 且无 pipelineId）。 */
  const syncTaskCard = useCallback((taskId: string, r: VideoReverseTaskResp) => {
    const id = `script-${taskId}`;
    const nowIso = new Date().toISOString();
    /* 🔴 [v169] 失败**不再移除卡片** —— 这是本次需求的核心前提。
       v164 的原设计是「失败了也删掉」（用户当时不想列表留红色噪音），
       但在 v169「失败要能重试」下它变成了死结：卡片都没了，哪来的「重试」按钮可点？
       而一旦删掉，用户就只能回去重新粘贴链接（用户原话明确不接受：
       「我肯定不希望重新去粘贴链接」）。
       故此处改为：失败**保留卡片**（红色 + 失败原因 + 重试按钮），
       用户想清掉仍有「移除」可用（canRemove 对 failed 本来就成立）。 */
    if (r.status === 'failed') {
      upsertTaskItem({
        id,
        type: 'script',
        title: '视频拆解',
        status: 'failed',
        progress: Math.min(100, Math.max(0, r.progress ?? 0)),
        startedAt: cardStartedAtRef.current || nowIso,
        updatedAt: nowIso,
        projectId: r.projectId || pendingProjectIdRef.current || undefined,
        step: '拆解失败',
        error: r.error || '拆解失败，请重试',
        /* [v169] 数据层标记可重试 → TaskCenter 据此渲染「重试」按钮。
           ⚠️ 必须与 isReverseTask 同时成立：普通 script 任务（剧本/分镜）没有
           「原任务重试」接口，不能误显示重试按钮。 */
        isReverseTask: true,
        reverseTaskId: taskId,
        retryable: true,
      });
      return;
    }
    upsertTaskItem({
      id,
      type: 'script',
      title: '视频拆解',
      status: r.status === 'done' || r.status === 'committed' ? 'done' : 'running',
      progress: Math.min(100, Math.max(0, r.progress ?? 0)),
      startedAt: cardStartedAtRef.current || nowIso,
      updatedAt: nowIso,
      /* 跳转目标：任务卡点击 → 剧本编辑页（拆解产出的初稿落点）。
         未落库时用提交时记下的 projectId；落库后后端返回真实 projectId 覆盖。 */
      projectId: r.projectId || pendingProjectIdRef.current || undefined,
      /* stage 原文透传：卡片第二行会显示「· 下载视频」这类具体阶段，用户知道卡在哪一步 */
      /* [v165-优化点2] 拆解完成后端**已自动落库**，卡片文案同步改成「已导入」——
         旧文案「拆解完成，待确认导入」会误导用户以为还要再点一次确认（现在不需要了）。
         仅当自动落库失败（done 但无 projectId）时保留「待确认导入」的降级提示。 */
      step: r.status === 'committed'
        ? '已导入'
        : (r.status === 'done'
          ? (r.projectId ? '已导入' : '拆解完成，导入待重试')
          : (r.stage || undefined)),
      error: r.error || undefined,
    });
  }, []);

  const reset = useCallback(() => {    setTab('link');
    setLink('');
    setFile(null);
    setUploadToken('');
    setUploading(false);
    setProjectName('');
    /* [v162] 基础信息回默认，避免上一条视频的选择带到下一条 */
    setAspectRatio('9:16');
    setEpisodes(1);
    setStyleId('');
    /* [v162c] 落库目标也回默认：默认「新建项目」，避免上次选的已有项目被误用 */
    setMode('new');
    setPickProjectId('');
    setHistoryOpen(false);
    setTask(null);
    setStarting(false);
    setCommitting(false);
    setError('');
    /* [v163-需求4] 一键生成终点回默认「仅导入，不生成」——避免上一条视频的选择带到下一条 */
    setAutoLastStage('');
    setDoneResult(null);
    if (inputRef.current) inputRef.current.value = '';
    if (pollRef.current) { window.clearTimeout(pollRef.current); pollRef.current = null; }
  }, []);

  /* [v162c] 打开时若允许选已有项目，默认预选第一个（用户少点一次），
     并保证 pickProjectId 一定指向当前项目集合里的有效 id（项目被删/列表刷新后不会残留脏 id）。 */
  useEffect(() => {
    if (!open || !allowPickProject || presetProjectId) return;
    setPickProjectId((prev) => (prev && myProjects.some((p) => p.id === prev) ? prev : (myProjects[0]?.id ?? '')));
  }, [open, allowPickProject, presetProjectId, myProjects]);

  /* 关闭时清空 + 停轮询 */
  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);


  /* [v164] 轮询任务状态（1.5s 间隔，终态即停）。
     改动背景（用户原话）：
       「一但开始了拆解之后，你就不应该在弹窗了，拆解的任务应该在任务列表看，然后点击任务可以看到
        拆解完的数据，确认之后可以导入」
     于是本函数不再只是"刷弹窗内联进度"，而是**同步右侧任务卡**：
       · running → upsert 卡片（标题「视频拆解」，进度按 stage 百分比，可被任务中心取消）；
       · done    → 卡片收口为已完成，弹窗**自动打开回到确认页**（用户点任务即可查看/导入）；
       · failed  → 卡片移除（用户要求「失败了也删掉并释放弹窗」），弹窗回输入页并显示错误；
       · cancelled（任务中心点的取消）→ 卡片移除，弹窗关闭，回到输入页。 */
  const startPolling = useCallback((taskId: string) => {
    const tick = async () => {
      try {
        const r = await api.videoReverseTask(taskId);
        /* 被取消（任务中心已把卡片移除）→ 停轮询、重置弹窗，不再回写任何状态 */
        if (r.status === 'cancelled') {
          setTask(null);
          setStarting(false);
          return;
        }
        setTask(r);
        syncTaskCard(taskId, r);
        /* [v165-优化点2] 🔴 拆解完成 → **不再自动弹回确认框**。
           用户原话：「视频拆解完成之后，不需要再弹那个视频拆解的框再让用户确认，
           且视频拆解那个框的开始拆解这个按钮名称改为开始任务」。
           后端此时已经按发起时的参数把内容**自动落库**（剧本/幕/分镜/镜头/资产全部写好），
           所以「完成」意味着「已经在项目里了」，用户不需要也不应该被拉回来点第二次。
           旧行为（v164）是 `onOpenChange(true)` 自动弹回结果页等确认 —— 现在明确废弃。
           ⚠️ 只清理本弹窗的提交态：不关窗（用户可能正在看别的页面），也不动任务卡。 */
        if (r.status === 'committed') {
          /* [v169] 落库成功 → 这条任务已终结（不会再需要重试），清掉来源参数
             （含抖音链接），避免 localStorage 长期留着一堆用不上的链接。 */
          clearReverseRetryParams(taskId);
          setStarting(false);
          return;
        }
        /* 降级路径：自动落库失败时后端把状态留在 done（预览态仍在），
           这时才把弹窗拉回来，让用户用确认按钮手动重试导入。
           只有「落库真的没成功」才打扰用户 —— 与优化点2 的诉求不冲突。 */
        if (r.status === 'done' && !r.projectId && !openRef.current) {
          setDoneResult(null);
          onOpenChange(true);
        }
        if (r.status === 'failed') {
          /* 🔴 [v169] 失败**不再自动弹回弹窗**（v164 行为已改）。
             为什么：本次需求是「失败后从右侧任务卡点『重试』」，而弹窗是模态的 ——
             它一弹出来就盖住了右侧任务列表，用户得先关窗才能去点那个重试按钮，
             与「失败了就地重试」的诉求正相反（用户原话：「右侧的任务希望有个按钮可以重试」）。
             现在失败信息由**任务卡承载**（红色 + 失败原因 + 重试按钮，见 syncTaskCard），
             弹窗这边只记录错误文案：用户若自己再打开弹窗，仍能看到上次的失败原因。 */
          setError(r.error || '拆解失败，可重新拆解');
        }
        if (r.status === 'done' || r.status === 'failed' || r.status === 'committed') return;
        pollRef.current = window.setTimeout(() => void tick(), 1500);
      } catch (e) {
        /* 任务不存在/已过期（后端内存态随重启丢失）→ 卡片移除，弹窗回输入页 */
        removeTaskItem(`script-${taskId}`);
        setError(e instanceof Error ? e.message : '查询进度失败');
        setStarting(false);
      }
    };
    void tick();
  }, [onOpenChange, syncTaskCard]);

  /* [v164] 恢复 effect：从任务列表点「视频拆解」卡片进来时，按 taskId 复原那次拆解的结果。
     ⚠️ 必须定义在 startPolling **之后**：它调用 startPolling，而 useCallback 是 const 声明，
        放在前面会触发 TDZ（ReferenceError: Cannot access 'startPolling' before initialization），
        整个 VideoReverseDialog 渲染崩溃。这是 v164 实测踩到的真实 P0，勿随意上移。 */
  /* [v164] 从任务列表点「视频拆解」卡片进来：按 taskId 恢复那次的拆解结果。
     三种情况都要接住：
       · 已完成 → 直接显示结果预览 + 「确认导入」按钮（用户点卡片就是为了这一步）；
       · 仍在跑 → 显示内联进度并**续上轮询**（用户可以看到当前阶段，也能等它跑完）；
       · 查不到（后端内存态随重启丢失）→ 提示重新拆解，并清掉那条僵尸任务卡。 */
  useEffect(() => {
    if (!open || !resumeTaskId || task?.taskId === resumeTaskId) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await api.videoReverseTask(resumeTaskId);
        if (cancelled) return;
        setTask(r);
        /* 补上乐观卡片的锚点，后续 syncTaskCard 用它保持 startedAt 稳定 */
        pendingProjectIdRef.current = r.projectId || presetProjectId || '';
        /* [v164] 从任务卡恢复时，本次提交的落库参数快照已不在（页面可能刷新过），
           但挂点页能提供项目上下文 —— 用它兜底，保证确认页能顺利落库。
           项目内入口（presetProjectId 有值）走「挂已有项目」；项目列表入口保持默认新建。 */
        if (!commitCtxRef.current) {
          commitCtxRef.current = {
            projectId: r.projectId || presetProjectId || '',
            projectName: presetProjectId ? '' : (presetProjectName || ''),
            aspectRatio: '9:16',
            episodes: 1,
            styleId: '',
            autoLastStage: '',
            autoVideoModel: '',
            autoResolution: DEFAULT_AUTO_RESOLUTION,
          };
        }
        if (r.status === 'running' || r.status === 'pending') {
          startPolling(resumeTaskId);
        } else if (r.status === 'committed') {
          /* 已经导入过了：直接给完成态，避免用户重复点「确认导入」 */
          setDoneResult({ projectId: r.projectId || presetProjectId || '', episodeId: '', pipelineId: '' });
        }
      } catch (e) {
        if (cancelled) return;
        removeTaskItem(`script-${resumeTaskId}`);
        setError(e instanceof Error ? e.message : '该拆解任务已过期，请重新拆解');
      }
    })();
    return () => { cancelled = true; };
    /* task?.taskId 进依赖：避免轮询把 task 换成同一个 id 时反复重拉 */
  }, [open, resumeTaskId, task?.taskId, presetProjectId, startPolling]);

  useEffect(() => () => { if (pollRef.current) window.clearTimeout(pollRef.current); }, []);

  /* 上传视频 → 拿 uploadToken */
  const acceptFile = useCallback(async (f: File) => {
    setError('');
    if (!/\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(f.name)) {
      setError('仅支持 mp4 / mov / m4v / webm / mkv / avi 格式');
      return;
    }
    if (f.size > 200 * 1024 * 1024) {
      setError('文件超过 200MB 限制');
      return;
    }
    setFile(f);
    setUploadToken('');
    setUploading(true);
    try {
      const r = await api.videoReverseUpload(f);
      setUploadToken(r.uploadToken);
    } catch (e) {
      setError(e instanceof Error ? e.message : '上传失败，请重试');
      setFile(null);
    }
    setUploading(false);
  }, []);

  /* 开始任务（原「开始拆解」）
     [v164] 交互改造（用户原话：「一但开始了拆解之后，你就不应该在弹窗了，拆解的任务应该在
     任务列表看，然后点击任务可以看到拆解完的数据，确认之后可以导入」）：
       ① 前端**先**生成 taskId 并乐观插入任务卡 → 点完**立即**在右侧列表看到「视频拆解」；
       ② 关闭弹窗（进度交给任务列表承载，不在弹窗里干等）；
     [v165-优化点2] 按钮文案「开始拆解」→「开始任务」，且**落库参数随本次提交一起发**：
       用户原话：「视频拆解完成之后，不需要再弹那个视频拆解的框再让用户确认，
       且视频拆解那个框的开始拆解这个按钮名称改为开始任务」。
       语义升级 —— 点「开始任务」= 一次确认到位（项目名/画面比例/集数/风格/一键生成终点
       全部随请求交给后端），拆解跑完后端直接落库，用户不必再回来点「确认导入」。 */
  const startPreview = async () => {
    setError('');
    if (tab === 'link' && !link.trim()) { setError('请粘贴抖音分享链接'); return; }
    if (tab === 'upload' && !uploadToken) { setError('请先上传视频文件'); return; }
    /* [v162c] 未指定已有项目时才需要项目名（新建）；选了已有项目直接用该 id */
    if (!targetProjectId && !projectName.trim()) { setError('请填写项目名称，或选择挂到已有项目'); return; }
    setStarting(true);
    setTask(null);
    /* ① 预生成 id + 毫秒级乐观插入任务卡（不等 HTTP 往返） */
    const taskId = newReverseTaskId();
    const startedAt = new Date().toISOString();
    cardStartedAtRef.current = startedAt;
    pendingProjectIdRef.current = targetProjectId || '';
    /* [v164] 存下落库参数快照：弹窗马上要关了，而确认页还得用这些值（见字段注释） */
    commitCtxRef.current = {
      projectId: targetProjectId || '',
      projectName: targetProjectId ? '' : projectName.trim(),
      aspectRatio,
      episodes,
      styleId,
      autoLastStage,
      autoVideoModel,
      autoResolution,
    };
    upsertTaskItem({
      id: `script-${taskId}`,
      type: 'script',
      title: '视频拆解',
      status: 'running',
      progress: 0,
      startedAt,
      updatedAt: startedAt,
      projectId: targetProjectId || undefined,
      step: '已提交，排队中',
    });
    try {
      const r = await api.videoReversePreview({
        source: tab,
        link: tab === 'link' ? link.trim() : undefined,
        uploadToken: tab === 'upload' ? uploadToken : undefined,
        projectId: targetProjectId || undefined,
        projectName: targetProjectId ? undefined : projectName.trim(),
        taskId,
        /* [v165-优化点2] 落库参数随「开始任务」一起提交 —— 后端拆解跑完直接落库，
           不再回头找用户点第二次「确认导入」（见 startPreview 上方注释）。 */
        aspectRatio: targetProjectId ? undefined : aspectRatio,
        totalEpisodes: targetProjectId ? undefined : episodes,
        styleId: targetProjectId ? undefined : styleId,
        autoLastStage: autoLastStage || undefined,
        /* [v168] 只在「终点会跑到视频生成」时才带上模型：
           选「仅导入/匹配资产/提示词提取」时不传，避免后端起流程时用到不该用的模型。 */
        autoVideoModel: needVideoModel ? (autoVideoModel || undefined) : undefined,
        /* [v168b] 分辨率同口径：只在这条流程真会提交视频时才带 */
        autoResolution: needVideoModel ? autoResolution : undefined,
      });
      /* [v162] 提交成功才记历史（避免把打错的链接也记下来）；用户优化点2 */
      if (tab === 'link') setLinkHistory(pushLinkHistory(link));
      /* [v169] 登记「重试来源参数」：必须**在提交成功后**才写，且**带上后端最终认下的 taskId**
         （r.taskId 可能与本地预生成的不同 —— 后端在不传 taskId 时才自己生成）。
         为什么放这里而不是提交前：提交失败会立刻 removeTaskItem，留着参数就是一条孤儿记录。
         ⚠️ 上传来源的 uploadToken 也要存：后端 uploads 是内存态，只要后端没重启且没超 2 小时，
            重试就能原样复用；真过期了后端会明确报错让用户重传（见 retryReverseTask）。 */
      saveReverseRetryParams(r.taskId || taskId, {
        source: tab,
        link: tab === 'link' ? link.trim() : undefined,
        uploadToken: tab === 'upload' ? uploadToken : undefined,
        projectId: targetProjectId || undefined,
        projectName: targetProjectId ? undefined : projectName.trim(),
        aspectRatio: aspectRatio,
        totalEpisodes: episodes,
        styleId: styleId,
        autoLastStage: autoLastStage || undefined,
        autoVideoModel: needVideoModel ? (autoVideoModel || undefined) : undefined,
        autoResolution: needVideoModel ? autoResolution : undefined,
      });
      /* 后端返回的 projectId 覆盖（挂已有项目时即为此值；新建项目时为空，等 commit） */
      if (r.projectId) pendingProjectIdRef.current = r.projectId;
      setTask({ taskId: r.taskId || taskId, status: 'running', stage: STAGES[0], progress: 0 });
      /* ② 立刻关闭弹窗：进度在右侧任务列表看，不在弹窗里干等（用户核心诉求） */
      onOpenChange(false);
      startPolling(r.taskId || taskId);
    } catch (e) {
      /* 提交失败 → 撤掉乐观卡片（否则任务列表留一条永远不动的假任务） */
      removeTaskItem(`script-${taskId}`);
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : '提交失败');
    }
    setStarting(false);
  };

  /* 确认落库 */
  const confirmCommit = async () => {
    if (!task?.taskId) return;
    setError('');
    setCommitting(true);
    /* [v164] 优先用提交时的快照：用户提交 → 弹窗关闭 → 从任务卡回到确认页时，
       表单态（项目名/比例/集数/风格/终点）已被 reset() 清空，直接读 state 会丢参数
       （表现为"项目名变默认值、集数变 1"）。快照为空（同一次会话内直接确认）时回落到 state。 */
    const ctx = commitCtxRef.current;
    const effProjectId = ctx ? ctx.projectId : targetProjectId;
    const effProjectName = ctx ? ctx.projectName : (targetProjectId ? '' : projectName.trim());
    const effAspectRatio = ctx ? ctx.aspectRatio : aspectRatio;
    const effEpisodes = ctx ? ctx.episodes : episodes;
    const effStyleId = ctx ? ctx.styleId : styleId;
    const effAutoLastStage = ctx ? ctx.autoLastStage : autoLastStage;
    const effAutoVideoModel = ctx ? ctx.autoVideoModel : autoVideoModel;
    const effAutoResolution = ctx ? ctx.autoResolution : autoResolution;
    /* 终点是否含视频：commit 与 preview 两处判据必须一致（快照里的终点才算数） */
    const effNeedVideo = effAutoLastStage === 'video' || effAutoLastStage === 'compose';
    try {
      const r = await api.videoReverseCommit({
        taskId: task.taskId,
        projectId: effProjectId || undefined,
        projectName: effProjectId ? undefined : (effProjectName || task.result?.title || '视频拆解'),
        /* [v162] 新建项目时带上画面比例/集数（挂到已有项目时后端会忽略）
           [v162c] 题材已移除：不再传 projectType，后端固定按「短剧」建（用户要求去掉该字段）。 */
        aspectRatio: effProjectId ? undefined : effAspectRatio,
        totalEpisodes: effProjectId ? undefined : effEpisodes,
        /* [v163-需求4] 一键生成：终点非空时后端落库后自动起流水线（起点固定 asset） */
        autoLastStage: effAutoLastStage || undefined,
        /* [v168] 终点含视频时才带模型（口径与 startPreview 一致） */
        autoVideoModel: effNeedVideo ? (effAutoVideoModel || undefined) : undefined,
        /* [v168b] 分辨率同口径 */
        autoResolution: effNeedVideo ? effAutoResolution : undefined,
      });
      /* [v162b] 新建项目后立即绑定所选视觉风格 —— 与项目列表「新建项目」的
         `setVisualStyleSelection` 行为一致（用户 #15：导入视频要跟新建项目一样）。
         失败不阻断导入：风格只影响后续资产生成的提示词，项目本身已建好。
         [v162c] 仅新建时绑；挂已有项目时项目风格已存在，不覆盖。
         [v164] 条件里的 willCreateProject 同理改用快照口径（effProjectId 为空 = 新建）。 */
      if (!effProjectId && effStyleId) {
        try {
          await api.setVisualStyleSelection({ projectId: r.projectId, styleId: effStyleId });
        } catch { /* 静默：风格绑定失败不影响已导入的剧本/资产 */ }
      }
      /* [v163-需求4] 打开了「一键生成」时**不自动关窗**：改用内联完成态告诉用户
         「已导入 + 生成已在后台跑」并给出「查看生成进度」入口。
         理由：一键生成会持续几分钟到几十分钟，直接关窗会让用户以为什么都没发生
         （用户明确要求不用弹窗/toast，只能靠界面状态本身表达）。 */
      if (r.pipelineId) {
        setDoneResult({ projectId: r.projectId, episodeId: r.episodeId ?? '', pipelineId: r.pipelineId });
        onCommitted(r.projectId);
        setCommitting(false);
        return;
      }
      onCommitted(r.projectId);
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : '导入失败，请重试');
    }
    setCommitting(false);
  };

  const res: VideoReverseResult | undefined = task?.result;
  const running = !!task && (task.status === 'running' || task.status === 'pending');
  /* [v165-优化点2] committed = 后端已自动落库（拆解完成即导入，无需用户确认）。
     它同样是「结果可用」的终态：结果页照常展示拆解内容，但**不再给「确认导入」按钮**
     （点进去只是查看已导入的内容 + 生成进度入口）。 */
  const committed = task?.status === 'committed';
  const done = (task?.status === 'done' || committed) && !!res;
  const failed = task?.status === 'failed';
  /* [v165-优化点2] 完成态下要跳转的目标项目：自动落库（committed）时后端在 task 里回传，
     手动确认导入时在 doneResult 里。两者取其一，供「查看剧本 / 查看生成进度」使用。 */
  const resultProjectId = doneResult?.projectId || task?.projectId || '';

  /* [v157] 进度阶段判定：按后端 stage 文案的关键词分组匹配；命中不了再按 progress 均分兜底 */
  const stageIdx = useMemo(() => {
    const s = task?.stage ?? '';
    const i = STAGE_KEYS.findIndex((keys) => keys.some((k) => s.includes(k)));
    if (i >= 0) return i;
    const p = task?.progress ?? 0;
    return Math.min(STAGES.length - 1, Math.floor((p / 100) * STAGES.length));
  }, [task?.stage, task?.progress]);

  const assetCount = res?.assets?.length ?? 0;
  /* [v162] 分镜/镜头两级统计（用户优化点3）：
     优先用后端 groups（分镜 → N 镜头）；旧数据无 groups 时回退 shots 平铺计数，镜头数按 0 展示。
     ⚠️ 展示口径必须与落库口径一致：落库写的是 groups.size() 条 shots + 各组 lenses 条 shot_lenses，
     否则用户会看到「预览 3 条分镜，导入后变 1 条」的错觉。 */
  const groups = res?.groups ?? [];
  const shotCount = groups.length > 0 ? groups.length : (res?.shots?.length ?? 0);
  const lensCount = groups.reduce((n, g) => n + (g.lenses?.length ?? 0), 0);
  const sceneCount = res?.episodes?.reduce((n, e) => n + (e.scenes?.length ?? 0), 0) ?? 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-4xl max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>视频拆解</DialogTitle>
          <DialogDescription>
            粘贴抖音分享链接或上传视频文件，AI 反推出一份可编辑的剧本 / 资产 / 分镜初稿
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* 数据源标签页（拆解中锁定，避免中途换源） */}
          <div className="inline-flex rounded-lg border border-border p-0.5 bg-muted/40">
            {(['link', 'upload'] as SourceTab[]).map((t) => (
              <button
                key={t}
                type="button"
                disabled={running || done || uploading}
                onClick={() => { setTab(t); setError(''); }}
                className={cn(
                  'px-4 h-8 text-sm rounded-md transition-colors inline-flex items-center gap-1.5 disabled:opacity-50',
                  tab === t ? 'bg-card text-foreground font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t === 'link' ? <Link2 className="h-3.5 w-3.5" /> : <UploadCloud className="h-3.5 w-3.5" />}
                {t === 'link' ? '粘贴链接' : '上传视频'}
              </button>
            ))}
          </div>

          {/* 输入区 */}
          {tab === 'link' ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="vr-link">抖音分享链接</Label>
                {/* [v162] 历史记录入口（用户优化点2）——有历史才显示，避免空入口占位 */}
                {linkHistory.length > 0 && !running && !done ? (
                  <button
                    type="button"
                    onClick={() => setHistoryOpen((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                  >
                    <History className="h-3 w-3" />历史记录（{linkHistory.length}）
                  </button>
                ) : null}
              </div>
              {/* [v172b-优化点1] ⚠️ 真因澄清（用户纠正）：
                  「导入框出现横向滚动条」的主因**不是**这个输入元素，而是**下方的历史记录下拉**——
                  点输入框 → 下拉展开 → 每条历史是 `truncate`（nowrap）的长链接，
                  把弹窗 grid 列按 max-content 顶到 3944px → 整个弹窗横滚 3098px
                  （已修在 `components/ui/dialog.tsx` 的 `grid-cols-[minmax(0,1fr)]`）。
                  此处仍用 textarea 而非单行 input，是为解决**元素级**横滚：
                  单行 input 里 312 字符的抖音分享文案只能左右横滚，用户看不到开头。
                  textarea 允许换行，整段可见。 */}
              <textarea
                id="vr-link"
                value={link}
                disabled={running || done}
                onChange={(e) => setLink(e.target.value)}
                onFocus={() => { if (linkHistory.length > 0 && !running && !done) setHistoryOpen(true); }}
                rows={3}
                spellCheck={false}
                placeholder="复制抖音 App「分享 → 复制链接」的内容，或直接粘贴 https://www.douyin.com/video/..."
                className="w-full resize-none rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 md:text-sm break-all"
              />
              {/* [v162] 历史下拉：点一条即回填（再点「开始拆解」即可复用），可单条删除或清空 */}
              {historyOpen && linkHistory.length > 0 && !running && !done ? (
                <div className="rounded-lg border border-border bg-card overflow-hidden">
                  <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-border bg-muted/30">
                    <span className="text-[11px] text-muted-foreground">最近导入的链接</span>
                    <button
                      type="button"
                      className="inline-flex items-center gap-0.5 text-[11px] text-muted-foreground hover:text-destructive"
                      onClick={() => {
                        try { localStorage.removeItem(LINK_HISTORY_KEY); } catch { /* 忽略 */ }
                        setLinkHistory([]);
                        setHistoryOpen(false);
                      }}
                    >
                      <Trash2 className="h-3 w-3" />清空
                    </button>
                  </div>
                  <div className="max-h-40 overflow-y-auto">
                    {linkHistory.map((h) => (
                      <div key={h} className="group flex items-center gap-1 px-2.5 py-1.5 border-b border-border/40 last:border-0 hover:bg-muted/50">
                        <button
                          type="button"
                          className="min-w-0 flex-1 truncate text-left text-xs text-foreground"
                          title={h}
                          onClick={() => { setLink(h); setHistoryOpen(false); }}
                        >
                          {h}
                        </button>
                        <button
                          type="button"
                          aria-label="删除该条历史"
                          className="hidden h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive group-hover:flex"
                          onClick={() => {
                            const next = linkHistory.filter((x) => x !== h);
                            try { localStorage.setItem(LINK_HISTORY_KEY, JSON.stringify(next)); } catch { /* 忽略 */ }
                            setLinkHistory(next);
                            if (next.length === 0) setHistoryOpen(false);
                          }}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
              <p className="text-xs text-muted-foreground">支持短链 v.douyin.com/xxx 与完整链接，粘贴整段分享文字也可以</p>
            </div>
          ) : (
            <div
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                if (running || done) return;
                const f = e.dataTransfer.files?.[0];
                if (f) void acceptFile(f);
              }}
              onClick={() => { if (!running && !done) inputRef.current?.click(); }}
              className={cn(
                'rounded-lg border-2 border-dashed p-6 text-center transition-colors',
                running || done ? 'cursor-default opacity-70' : 'cursor-pointer',
                dragOver ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50 hover:bg-muted/50',
              )}
            >
              <input
                ref={inputRef}
                type="file"
                accept=".mp4,.mov,.m4v,.webm,.mkv,.avi,video/*"
                className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void acceptFile(f); }}
              />
              {uploading ? (
                <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-5 w-5 animate-spin text-primary" /> 正在上传视频…
                </div>
              ) : file ? (
                <div className="flex items-center justify-center gap-2 text-sm">
                  <FileVideo className="h-5 w-5 text-primary" />
                  <span className="font-medium truncate max-w-[240px]">{file.name}</span>
                  <Badge variant="secondary">{(file.size / 1024 / 1024).toFixed(1)} MB</Badge>
                  {uploadToken && <CheckCircle2 className="h-4 w-4 text-primary" />}
                  {!running && !done && (
                    <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs"
                      onClick={(e) => { e.stopPropagation(); setFile(null); setUploadToken(''); if (inputRef.current) inputRef.current.value = ''; }}>
                      重新选择
                    </Button>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5 text-sm text-muted-foreground">
                  <UploadCloud className="h-7 w-7 mx-auto text-primary/60" />
                  <p>拖拽视频到此处，或点击选择</p>
                  <p className="text-xs">支持 mp4 / mov / webm 等常见格式，单文件不超过 200MB</p>
                </div>
              )}
            </div>
          )}

          {/* [v162c] 落库目标切换：新建项目 / 选择已有项目（仅项目列表入口提供）
              用户原话「导入视频下面的项目可以选择任意的一个已有的项目，不需要每次都新建，
              在项目列表那里」→ 入口就在项目列表页的「导入视频」弹窗里。 */}
          {!presetProjectId && allowPickProject && (
            <div className="inline-flex rounded-lg border border-border p-0.5 bg-muted/40">
              {([
                { k: 'new' as const, label: '新建项目', icon: FolderPlus },
                { k: 'existing' as const, label: '选择已有项目', icon: FolderOpen },
              ]).map(({ k, label, icon: Icon }) => (
                <button
                  key={k}
                  type="button"
                  disabled={running || done}
                  onClick={() => { setMode(k); setError(''); }}
                  className={cn(
                    'px-4 h-8 text-sm rounded-md transition-colors inline-flex items-center gap-1.5 disabled:opacity-50',
                    mode === k ? 'bg-card text-foreground font-medium shadow-sm' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              ))}
            </div>
          )}

          {/* 选择已有项目时的项目选择器（数据源 = 项目列表同一份缓存） */}
          {!presetProjectId && allowPickProject && mode === 'existing' && (
            <div className="space-y-1.5">
              <Label htmlFor="vr-existing">导入到哪个项目</Label>
              {myProjects.length === 0 ? (
                <p className="text-xs text-muted-foreground">还没有任何项目，请先切换为「新建项目」</p>
              ) : (
                <>
                  <select
                    id="vr-existing"
                    value={pickProjectId}
                    disabled={running || done}
                    onChange={(e) => setPickProjectId(e.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring disabled:opacity-50"
                  >
                    {myProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}（{p.type} · {p.aspectRatio || '9:16'} · {Array.isArray(p.storyboards) ? p.storyboards.length : 0} 分镜）
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-muted-foreground">
                    拆解出的剧本 / 资产 / 分镜将追加到该项目，不会覆盖已有内容
                  </p>
                </>
              )}
            </div>
          )}

          {/* 需要新建项目时填基础信息（挂到已有项目则不需要）
              [v162] 用户优化点1/12：「导入视频下面填写项目名称的时候需要有项目信息 /
              要有新建项目的那些信息」→ 与项目列表「新建项目」弹窗保持一致。
              [v162c] 去掉「题材」（用户：导入视频那个题材不要啊）；保留「风格」（新建项目的核心项）。 */}
          {willCreateProject && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="vr-pname">项目名称</Label>
                <Input
                  id="vr-pname"
                  value={projectName}
                  disabled={running || done}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder={presetProjectName ? undefined : '例如：爆款短剧拆解 - 都市逆袭'}
                />
              </div>

              {/* [v162b] 风格（与新建项目一致）：新建项目里 v116 用「风格」替代了旧「剧集类型」，
                  是创建后绑定到项目、生成资产时自动套用提示词的核心项，导入视频必须同步提供。 */}
              <div className="space-y-1.5">
                <Label>风格</Label>
                {systemStyles.length === 0 ? (
                  <p className="text-xs text-muted-foreground">系统风格库暂无风格，创建后可在顶栏「视觉风格」中设置</p>
                ) : (
                  <div className="grid grid-cols-3 gap-2.5">
                    {systemStyles.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        disabled={running || done}
                        onClick={() => setStyleId(s.id)}
                        title={s.definition || '（未填写风格定义）'}
                        className={cn(
                          'relative block aspect-[4/3] w-full overflow-hidden rounded-lg border-2 transition-all disabled:opacity-50',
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
                <p className="text-[11px] text-muted-foreground">创建后自动绑定到项目，生成资产时套用该风格提示词</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* 画面比例 */}
                <div className="space-y-1.5">
                  <Label>画面比例</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {RATIOS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        disabled={running || done}
                        onClick={() => setAspectRatio(r)}
                        className={cn(
                          'rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-50',
                          aspectRatio === r
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-background text-muted-foreground hover:border-primary/60 hover:text-foreground',
                        )}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>
                {/* 集数；[v181] 不再限死 99 集 */}
                <div className="space-y-1.5">
                  <Label htmlFor="vr-episodes">集数</Label>
                  <Input
                    id="vr-episodes"
                    type="number"
                    min={1}
                    value={episodes}
                    disabled={running || done}
                    onChange={(e) => setEpisodes(Math.max(1, Number(e.target.value) || 1))}
                    placeholder="默认按视频内容推断"
                  />
                  <p className="text-[11px] text-muted-foreground">留 1 表示按拆解出的集数自动推断</p>
                </div>
              </div>
            </div>
          )}

          {/* 内联进度区（不使用 toast） */}
          {task && (
            <div className="rounded-lg border border-border bg-card p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  {done ? <CheckCircle2 className="h-3.5 w-3.5 text-primary" />
                    : failed ? <AlertCircle className="h-3.5 w-3.5 text-destructive" />
                      : <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />}
                  {done ? '拆解完成' : failed ? '拆解失败' : (task.stage || '处理中…')}
                </span>
                <span className="text-muted-foreground tabular-nums">{task.progress ?? 0}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                <div
                  className={cn('h-full rounded-full transition-all duration-500',
                    failed ? 'bg-destructive' : 'bg-primary')}
                  style={{ width: `${Math.max(3, failed ? 100 : (task.progress ?? 0))}%` }}
                />
              </div>
              {!done && !failed && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {STAGES.map((s, i) => (
                    <span key={s} className={cn('text-[10px] px-1.5 py-0.5 rounded',
                      i < stageIdx ? 'text-primary bg-primary/10'
                        : i === stageIdx ? 'text-foreground bg-muted font-medium'
                          : 'text-muted-foreground/60')}>
                      {s}
                    </span>
                  ))}
                </div>
              )}
              {failed && <p className="text-xs text-destructive break-words">{task.error || '未知错误'}</p>}
            </div>
          )}

          {/* 错误（内联，不弹 toast） */}
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2">
              <AlertCircle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
              <p className="text-xs text-destructive break-words min-w-0">{error}</p>
            </div>
          )}

          {/* 结果预览 */}
          {done && res && (
            <div className="space-y-3">
              {/* 统计条（[v162] 增「镜头」一列：分镜与镜头是两级，只报分镜数会让用户以为镜头丢了） */}
              <div className="grid grid-cols-5 gap-2 text-center">
                <div className="rounded-md bg-primary/5 py-1.5"><p className="text-base font-bold text-primary">{res.episodes?.length ?? 0}</p><p className="text-[10px] text-muted-foreground">集</p></div>
                <div className="rounded-md bg-primary/5 py-1.5"><p className="text-base font-bold text-primary">{sceneCount}</p><p className="text-[10px] text-muted-foreground">幕</p></div>
                <div className="rounded-md bg-primary/5 py-1.5"><p className="text-base font-bold text-primary">{shotCount}</p><p className="text-[10px] text-muted-foreground">分镜</p></div>
                <div className="rounded-md bg-primary/5 py-1.5"><p className="text-base font-bold text-primary">{lensCount}</p><p className="text-[10px] text-muted-foreground">镜头</p></div>
                <div className="rounded-md bg-primary/5 py-1.5"><p className="text-base font-bold text-primary">{assetCount}</p><p className="text-[10px] text-muted-foreground">资产</p></div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                {/* 左：概览 + 资产 */}
                <div className="md:col-span-2 space-y-3">
                  <div className="rounded-lg border border-border bg-card p-3 space-y-2">
                    <p className="text-xs font-semibold text-muted-foreground">内容概览</p>
                    {res.title && <p className="text-sm font-medium break-words">{res.title}</p>}
                    {res.logline && <p className="text-xs text-muted-foreground break-words">{res.logline}</p>}
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {res.videoType && <Badge variant="outline" className="text-[10px]">{res.videoType}</Badge>}
                      {res.visualStyle && <Badge variant="outline" className="text-[10px]">{res.visualStyle}</Badge>}
                      <Badge variant="outline" className="text-[10px]">{res.hasDialogue ? '有对白' : '无对白'}</Badge>
                      {res.hasNarration && <Badge variant="outline" className="text-[10px]">有旁白</Badge>}
                    </div>
                    {res.coverUrl && (
                      <img src={res.coverUrl} alt="封面" className="w-full rounded-md border border-border object-cover max-h-32" />
                    )}
                    {/* [v172-优化点4] 源视频永久保存提示：用户要求「解析视频后把视频存到 MinIO，不要删除」，
                        这里把落库后的原片地址露出来，用户点开即可回看（不再依赖抖音原链接是否失效）。 */}
                    {res.sourceVideoUrl && (
                      <div className="pt-0.5">
                        <a
                          href={res.sourceVideoUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline break-all"
                        >
                          <Video className="h-3 w-3 shrink-0" />
                          源视频（已永久保存）
                        </a>
                      </div>
                    )}
                  </div>

                  {assetCount > 0 && (
                    <div className="rounded-lg border border-border bg-card overflow-hidden">
                      <p className="px-3 py-2 text-xs font-semibold text-muted-foreground border-b border-border bg-muted/30">拆出的资产（草稿）</p>
                      <div className="max-h-52 overflow-y-auto">
                        {res.assets!.map((a, i) => (
                          <div key={i} className="flex items-start gap-2 px-3 py-1.5 border-b border-border/40 last:border-0 text-xs">
                            <Badge variant="outline" className="shrink-0 h-5 text-[10px]">{a.kind}</Badge>
                            <span className="min-w-0 flex-1 break-words">
                              <span className="font-medium">{a.name}</span>
                              {a.description && <span className="text-muted-foreground"> — {a.description.slice(0, 40)}{a.description.length > 40 ? '…' : ''}</span>}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* 右：分镜初稿（[v162] 二级结构：分镜 → N 个镜头） */}
                <div className="md:col-span-3 rounded-lg border border-border bg-card overflow-hidden flex flex-col">
                  <p className="px-3 py-2 text-xs font-semibold text-muted-foreground border-b border-border bg-muted/30">
                    分镜初稿（前 100 条{groups.length > 0 ? ' · 分镜下含镜头' : ''}）
                  </p>
                  <div className="overflow-y-auto max-h-80 min-w-0">
                    {groups.length > 0 ? (
                      /* [v162] 有 groups 时按「分镜 → 镜头」两级渲染：
                         15s 内的视频会是 1 个分镜 + N 个镜头（用户优化点3 的原话诉求）。 */
                      groups.slice(0, 100).map((g, i) => (
                        <div key={i} className="px-3 py-2 border-b border-border/40 last:border-0 text-xs space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] text-muted-foreground font-mono shrink-0">SB{g.shotNo}</span>
                            <span className="text-[10px] text-muted-foreground shrink-0">幕{g.sceneNo}</span>
                            <span className="font-medium truncate">{g.title}</span>
                            <span className="text-[10px] text-muted-foreground shrink-0 ml-auto">
                              {g.durationSec != null ? `${g.durationSec}s` : ''}
                              {g.lenses?.length ? ` · ${g.lenses.length} 个镜头` : ''}
                            </span>
                          </div>
                          {g.visualDescription && (
                            <p className="text-muted-foreground break-words">{g.visualDescription.slice(0, 90)}{g.visualDescription.length > 90 ? '…' : ''}</p>
                          )}
                          {/* 该分镜下的镜头列表（落库后即 shot_lenses） */}
                          {(g.lenses ?? []).map((l, j) => (
                            <div key={j} className="ml-3 border-l-2 border-primary/25 pl-2 space-y-0.5">
                              <div className="flex items-center gap-1.5">
                                <span className="text-[10px] text-primary/80 font-mono shrink-0">SH{l.lensNo}</span>
                                <span className="text-[10px] text-muted-foreground shrink-0">
                                  {l.startSec != null ? `${l.startSec}s` : ''}
                                  {l.durationSec != null ? `+${l.durationSec}s` : ''}
                                </span>
                                <span className="truncate">{l.title}</span>
                                <span className="text-[10px] text-muted-foreground shrink-0 ml-auto">
                                  {[l.shotSize, l.cameraMovement].filter(Boolean).join(' · ')}
                                </span>
                              </div>
                              {l.description && (
                                <p className="text-muted-foreground/90 break-words">{l.description.slice(0, 80)}{l.description.length > 80 ? '…' : ''}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      ))
                    ) : (
                      /* 旧任务无 groups：维持原平铺渲染，不显示「镜头」层级 */
                      (res.shots ?? []).slice(0, 100).map((s, i) => (
                        <div key={i} className="px-3 py-2 border-b border-border/40 last:border-0 text-xs space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] text-muted-foreground font-mono shrink-0">#{s.shotNo}</span>
                            <span className="text-[10px] text-muted-foreground shrink-0">幕{s.sceneNo}</span>
                            <span className="font-medium truncate">{s.title}</span>
                            <span className="text-[10px] text-muted-foreground shrink-0 ml-auto">{s.shotSize} · {s.cameraMovement}</span>
                          </div>
                          {s.visualDescription && <p className="text-muted-foreground break-words">{s.visualDescription.slice(0, 90)}{s.visualDescription.length > 90 ? '…' : ''}</p>}
                          {(s.dialogue || s.narration) && (
                            <p className="text-foreground/80 break-words">「{(s.dialogue || s.narration)!.slice(0, 60)}{(s.dialogue || s.narration)!.length > 60 ? '…' : ''}」</p>
                          )}
                        </div>
                      ))
                    )}
                    {shotCount === 0 && <p className="px-3 py-6 text-center text-xs text-muted-foreground">未识别出分镜</p>}
                  </div>
                </div>
              </div>

              <p className="text-xs text-muted-foreground">
                确认后会作为<strong className="text-foreground">一份可编辑初稿</strong>落库（
                {targetProjectId ? '导入所选已有项目' : '新建项目'}），之后可在剧本 / 分镜页继续修改。
              </p>

            </div>
          )}

          {/* [v163-需求4] 一键生成：终点阶段选择（用户：「像之前的分镜管理一键生成那样，
              但这次只需要跑到哪一步为止」）。
              起点固定「自动匹配资产」，故这里只给终点；选「仅导入，不生成」= 保持旧行为。
              ⚠️ 必须渲染在 `{done && res}` **之外** —— 此块原先嵌在「拆解结果预览」里，
              于是「还没点『开始拆解』时整个弹窗里看不到一键生成」（用户 2026-10-13 反馈
              「还是没有看到一键生成这个页面啊」）。它是**落库前的选项**，与是否已拆解无关，
              放在这里始终可见，用户一打开弹窗就能看到并选好终点。 */}
          <div className="rounded-lg border border-border bg-card p-3 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                <Sparkles className="h-3.5 w-3.5 text-primary" />一键生成
              </span>
              <span className="text-[11px] text-muted-foreground">
                导入后从「自动匹配资产」起跑，跑到选定的这一步为止
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {AUTO_LAST_STAGES.map((s) => (
                <button
                  key={s.value || 'none'}
                  type="button"
                  disabled={committing}
                  title={s.desc}
                  onClick={() => setAutoLastStage(s.value)}
                  className={cn(
                    'rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-50',
                    autoLastStage === s.value
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-background text-muted-foreground hover:border-primary/60 hover:text-foreground',
                  )}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {AUTO_LAST_STAGES.find((s) => s.value === autoLastStage)?.desc}
              {autoLastStage === 'video' || autoLastStage === 'compose'
                ? '。视频生成会按每条分镜扣积分。' : ''}
            </p>
            {/* [v168] 终点含「视频生成」时（video / compose）多一行视频模型选择。
                用户原话：「视频拆解的时候如果用户选择到视频生成及合成，多一行视频模型选择，
                默认选择后台配置的默认模型」。
                [v168b] 用户追加：「分辨率的选择也加一下呀，要跟原来分镜一键生成那里一样哇」→
                与「分镜管理 → 一键生成」同口径：并排两列「视频模型 + 分辨率」，
                分辨率默认 480P（单价系数 0.6，比 720P 便宜，与 ONE_CLICK_RESOLUTION 一致）。 */}
            {needVideoModel && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-border pt-2">
                <div className="space-y-1.5">
                  <Label className="text-xs">视频模型</Label>
                  <Select value={autoVideoModel} onValueChange={setAutoVideoModel} disabled={committing}>
                    <SelectTrigger className="h-9">
                      <SelectValue placeholder={videoModels.length ? '选择模型' : '加载中…'} />
                    </SelectTrigger>
                    <SelectContent>
                      {videoModels.length ? videoModels.map((m) => (
                        <SelectItem key={m.code} value={m.code}>
                          {m.name || m.code}{m.isDefault ? '（默认）' : ''}{m.simulated ? '（演示）' : ''}
                        </SelectItem>
                      )) : (
                        /* 目录拉取失败/为空时保住可用性：至少给出后端兜底默认模型，不让这一行变空 */
                        <SelectItem value={FALLBACK_VIDEO_MODEL}>{FALLBACK_VIDEO_MODEL}</SelectItem>
                      )}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">分辨率</Label>
                  <Select value={autoResolution} onValueChange={setAutoResolution} disabled={committing}>
                    <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {VIDEO_RESOLUTIONS.map((r) => (
                        <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* [v163-需求4] 导入 + 一键生成完成态（内联，不弹窗）：
            明确告诉用户「已经导入好了、生成正在后台跑」并给出跳转入口。
            [v165-优化点2] 拆解完成即自动落库（status=committed）时也展示本区块 ——
            用户点任务卡回来需要看到「东西已经在项目里了」的确认，而不是一片空的输入表单。 */}
        {(doneResult || committed) && (
          <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3">
            <p className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground">
              <CheckCircle2 className="h-4 w-4 text-primary" />
              {/* autoLastStage 非空 = 用户选过一键生成终点，后端会起流水线 →
                  文案强调「生成已在后台运行」；否则只是纯导入。 */}
              {autoLastStage ? '已导入，生成已在后台运行' : '已导入'}
            </p>
            <p className="text-xs text-muted-foreground">
              {autoLastStage
                ? `剧本 / 分镜 / 资产已落库；一键生成跑到「${AUTO_LAST_STAGES.find((s) => s.value === autoLastStage)?.label ?? autoLastStage}」后自动结束，可关闭本窗口，不影响后台继续跑。`
                : '剧本 / 幕 / 分镜 / 镜头 / 资产已全部落库，可在剧本页继续编辑。'}
            </p>
            <div className="flex flex-wrap gap-2 pt-0.5">
              {/* 跳转目标项目：committed 时来自 task.projectId（后端自动落库后回传），
                  doneResult 时来自确认导入的响应。 */}
              {resultProjectId && (
                <Button
                  type="button" size="sm" variant="outline"
                  onClick={() => { window.location.href = `/project/${resultProjectId}/script-edit`; }}
                >
                  查看剧本
                </Button>
              )}
              {/* 跳分镜管理页看流程进度：一键流程的进度与暂停/继续都在那里 */}
              {resultProjectId && autoLastStage && (
                <Button
                  type="button" size="sm" variant="outline"
                  onClick={() => { window.location.href = `/project/${resultProjectId}/storyboard-management`; }}
                >
                  查看生成进度
                </Button>
              )}
            </div>
          </div>
        )}

        <DialogFooter className="gap-2">
          {doneResult || committed ? (
            <Button onClick={() => onOpenChange(false)}>
              <CheckCircle2 className="h-4 w-4 mr-2" />完成
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={committing}>
                {done ? '关闭' : '取消'}
              </Button>
              {/* [v165-优化点2] 已自动落库（committed）→ 不渲染「确认导入」：
                  用户原话「视频拆解完成之后，不需要再弹那个视频拆解的框再让用户确认」。
                  只有自动落库失败（done 但无 projectId）时才保留手动确认作为降级重试入口。 */}
              {!done ? (
                <Button onClick={startPreview} disabled={starting || running || uploading || (tab === 'upload' && !uploadToken)}>
                  {starting || running ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Wand2 className="h-4 w-4 mr-2" />}
                  {/* [v165-优化点2] 用户原话：「视频拆解那个框的开始拆解这个按钮名称改为开始任务」 */}
                  {running ? '任务进行中…' : '开始任务'}
                </Button>
              ) : committed ? null : (
                <Button onClick={confirmCommit} disabled={committing}>
                  {committing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <UploadCloud className="h-4 w-4 mr-2" />}
                  {autoLastStage ? '重试导入并一键生成' : '重试导入'}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
