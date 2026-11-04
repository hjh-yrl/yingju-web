/* [v263] 跳舞复刻弹窗（原计划是独立页 /dance-replica，用户改为「单独的弹窗」）
   ---------------------------------------------------------------------------
   需求来源（用户原话）：「上传人物素材，然后上传参考视频，直接就去生成」
   + 「页面如下」（截图：素材 / 参考视频 / 模型选择 / 保留音乐节奏 / 模型 + 清晰度 / 开始生成）
   + 「算了，做成单独的弹窗吧，不要单独的页面了」→ 与「口播视频生成」同形态，落在项目列表页。

   [v266] 现在的流程与「口播视频生成」**完全同构**（用户原话「路径和口播生成视频一样，
   先识别资产，要有下一步创建项目」）：
     ① 素材：人物图 + 参考视频（上传 / 素材库 / 链接解析）
     ② 下一步 → 识别资产（复用 `/narration/classify`，模型认出类目+姓名+年龄段，用户可就地改）
     ③ 下一步 → 填写项目信息（名称 / 比例 / 分辨率）
     ④ 创建项目（`POST /dance/commit`）→ 建「项目 + 1 集 + 1 幕 + 1 分镜」，
        人物图落资产并自动批准，参考视频挂分镜、`generation_params.mode=video_replica`
   ⚠️ 创建项目**不扣积分**；扣费发生在制作页点「生成视频」时（按条 180/300），
      所以本弹窗不把价格贴成按钮标签（CostTag.tsx 顶部口径第 ③ 条）。

   布局：顶栏（当前视频功能 + 切换）固定 / 中间可滚动 / 底部按钮固定。
   为什么不用「整页滚动」：弹窗高度有限，把 CTA 固定在底部，用户随时能点到。 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines, ChevronDown, Clapperboard, FolderOpen, ImagePlus, Layers,
  Link2, Loader2, Mic, MonitorPlay, Play, RotateCcw, Scissors, Sparkles, Trash2, Upload, X,
} from 'lucide-react';
import { AssetPickerDialog } from '@/components/assets/AssetPickerDialog';
/* [v264] 积分单价唯一口径（与 billing_configs 对齐），不要再在本文件里手写数字 */
import { videoUnit } from '@/components/common/CostTag';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { useApp } from '@/contexts/AppContext';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { api } from '@/services/api';
import { cn } from '@/lib/utils';
/* [v290] 抖音直链取流：必须 no-referrer，否则被防盗链 403（见该文件注释里的四组实测） */
import { fetchDouyinPreview } from '@/lib/douyinPreview';
/* [v269] 深度动捕：把用户上传的舞蹈视频在**浏览器内**转成深度图视频（ONNX Depth-Anything），
   它才是实际下发给模型的那一份参考视频 —— 见 startDepth 的注释。 */
import { captureDepthVideo, prefetchDepthModel, warmupDepthModel, type DepthProgress } from '@/lib/depthCapture';
/* [v266] 识别结果的结构与口播共用（后端同一个 classify 端点） */
import type { NarrationClassifyItem } from '@/types';
/* [v270] 裁剪工作台：与口播共用（后端 /narration/video-timeline + /narration/trim-video，
   DanceController 注释里本就写明跳舞复刻复用口播这组端点） */
import { VideoTrimWorkbench, type WorkbenchVideo } from '@/components/studio/VideoTrimWorkbench';

/* ------------------------------------------------------------------ 定价 */

/* [v263b] 用户明确要求「¥10.50 / ¥7.80 这里不要」→ 按钮上**只显示积分**，不再显示金额。
   随之删掉了 CREDIT_TO_YUAN / MEMBER_PRICE_RATE / listYuan / memberYuan / yuan()。
   以后若要恢复金额展示，先确认「1 积分等于多少钱」和「会员折扣率」这两个口径，别再从设计图反推。 */

/* [v264] 🔴 计价口径从「7 积分/秒」改成**按条**（用户拍板）。
   原实现按秒算，15 秒 = 105；但后端 `ShotGenService.videoCost()` 是**按条**扣、
   跟秒数完全无关（base=3.0×0.001×100000=300，再乘分辨率系数），
   720P/16:9 实扣 300、480P 实扣 180 —— 界面少报了近 3 倍。
   现在统一走 `videoUnit()`（`CostTag.tsx` 里与 billing_configs 对齐的唯一口径），
   界面显示什么，实际就扣什么。
   ⚠️ `videoUnit` 只吃分辨率：16:9 / 9:16 系数都是 1.0 所以准确；
   若将来弹窗加了比例选择，1:1(0.85) / 3:4(0.9) 要一并传进系数，否则又会不一致。 */

/** [v264] 上游单段参考视频硬上限（官方 [2,15]s，model_catalog.max_duration 也是 15）。
    超长会被 `ReplicaMediaService` 裁到前 15 秒 —— 必须提前告诉用户，不能默默裁。 */
const MAX_REF_SECONDS = 15;
/** 官方下限：太短上游直接报错，不如提前拦。 */
const MIN_REF_SECONDS = 2;

const RESOLUTIONS = ['480P', '720P'];

/** 复刻模式：标准 = 轻量复刻；增强 = 动作/镜头/节奏复刻更强（待接口接入时映射到上游档位）。 */
type ReplicaMode = 'standard' | 'enhance';
const MODES: { value: ReplicaMode; title: string; desc: string }[] = [
  { value: 'standard', title: '标准模式', desc: '轻量视频复刻。' },
  { value: 'enhance', title: '增强模式', desc: '动作、镜头和节奏复刻更强。' },
];

type Busy = null | 'character' | 'video' | 'resolve';

/* [v266] 步骤机：与口播同一条路径，但**没有提示词阶段** ——
   素材 → 识别资产（用户确认）→ 填写项目信息 → 创建项目。
   差别只在最后一步：跳舞要把参考视频挂到分镜上、并写死复刻模式。 */
type Step = 'input' | 'project' | 'generate';

/* [v266] 类目 / 年龄段枚举 —— 与口播弹窗 `NarrationDialog` 和后端
   `NarrationService.assetKindOf / AGE_CODES` 逐字一致，改一处必须改三处 */
const KINDS = [
  { v: 'character', label: '人物' },
  { v: 'scene', label: '场景' },
  { v: 'prop', label: '道具' },
  { v: 'costume', label: '服饰' },
  { v: 'hairstyle', label: '发型' },
  { v: 'shoes', label: '鞋' },
  { v: 'unknown', label: '待分类' },
] as const;
const AGES = ['婴儿', '幼儿', '儿童', '少年', '青年', '成年', '中年', '老年', '高龄'] as const;
const DEFAULT_AGE = '青年';
/** 低于此置信度标「待确认」（只提示，不拦） */
const LOW_CONFIDENCE = 0.6;
/** 识别轮询间隔 */
const POLL_MS = 2000;
const RATIOS = ['9:16', '16:9', '4:3', '3:4', '1:1'];

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 顶栏「切换 → 口播视频生成」：由调用方关掉本弹窗、打开口播弹窗（两者都是弹窗，不再走路由） */
  onSwitchToNarration?: () => void;
  /** [v266] 创建项目成功后回传 projectId（父组件负责跳转，与口播一致） */
  onCreated?: (projectId: string) => void;
  /** [v268] 项目刚建好（人还没走）：父组件**只刷新项目列表**、不要跳转。
      与 {@link onCreated} 的分工：这里刷新，`onCreated` 才是跳转 ——
      建完留在弹窗做生成，跳转要等用户点「查看项目」。 */
  onProjectReady?: (projectId: string) => void | Promise<void>;
};

export const DanceReplicaDialog: React.FC<Props> = ({ open, onOpenChange, onSwitchToNarration, onCreated, onProjectReady }) => {
  /* [v266] 当前步骤 */
  const [step, setStep] = useState<Step>('input');

  /* ---- 素材：人物图（上限 1 张，与设计图「1/1 张」一致） ---- */
  const [characterUrl, setCharacterUrl] = useState('');
  /** 分类用缩略图（省 token）；素材库选来的没有缩略图，回落用原图 */
  const [characterThumb, setCharacterThumb] = useState('');
  /* ---- 参考视频 ---- */
  const [videoUrl, setVideoUrl] = useState('');
  /* [v290] 链接解析的预览地址（抖音直链取成的 blob）。
     云端主站出网只有 ~1Mbps，转存一条 10MB 视频要 76~92 秒；
     后端改成 async 后 1 秒就回直链，这里立刻取流放出来，转存在后台跑完再换正式 URL。 */
  const [previewUrl, setPreviewUrl] = useState('');
  const [storeState, setStoreState] = useState<'idle' | 'storing' | 'done' | 'failed'>('idle');
  const previewUrlRef = useRef('');
  const storePollRef = useRef<number | null>(null);
  /** 秒；从视频元数据真读，读不到为 0（此时不显示总价，只显示单价） */
  const [videoSeconds, setVideoSeconds] = useState(0);
  /* ---- [v269] 深度动捕（实际下发给模型的那一份参考视频） ----
     用户原话：「去生成视频的时候，你实际后台提交的是已经去深度动捕的视频，
     模型生成完视频之后，你再去把原来的视频的音频合成上去，成为全新的分镜视频返回」。
     ⇒ 深度视频（无声）→ 下发；原视频（有声）→ 只用来抽音轨。两者身份不能混。 */
  const [depthUrl, setDepthUrl] = useState('');
  const [depthState, setDepthState] = useState<'idle' | 'capturing' | 'done' | 'failed'>('idle');
  const [depthPct, setDepthPct] = useState(0);
  /** 进度阶段 / 失败原因（全程内联文案，不弹 toast） */
  const [depthNote, setDepthNote] = useState('');
  const depthAbortRef = useRef<AbortController | null>(null);
  /* ---- 链接解析 ---- */
  const [linkInput, setLinkInput] = useState('');
  /* ---- 生成参数 ---- */
  const [mode, setMode] = useState<ReplicaMode>('enhance');
  const [keepAudio, setKeepAudio] = useState(true);
  const [model, setModel] = useState('');
  const [resolution, setResolution] = useState('480P');
  /* ---- 模型列表（当前账号可用、支持视频复刻的） ---- */
  const [models, setModels] = useState<{ code: string; name: string }[]>([]);
  /* ---- [v266] 识别资产 ---- */
  const [classifyId, setClassifyId] = useState('');
  const [classifying, setClassifying] = useState(false);
  const [classifyStep, setClassifyStep] = useState('');
  /** 识别结果（用户可改 kind/name/age）；长度恒等于图片数 */
  const [items, setItems] = useState<NarrationClassifyItem[]>([]);
  /* ---- [v266] 填写项目信息 ---- */
  const [projectName, setProjectName] = useState('');
  const [aspectRatio, setAspectRatio] = useState('9:16');
  const [creating, setCreating] = useState(false);
  /* ---- [v267] 第三步：在弹窗内直接生成视频 ----
     用户原话：「我希望在那个舞蹈复刻的弹窗一次性解决完到生成视频那一步，
     不用再去分镜制作那里再点一次任务提交」。 */
  const [createdProjectId, setCreatedProjectId] = useState('');
  const [createdShotId, setCreatedShotId] = useState('');
  const [genning, setGenning] = useState(false);
  const [genProgress, setGenProgress] = useState(0);
  const [genVideoUrl, setGenVideoUrl] = useState('');
  const [genError, setGenError] = useState('');
  const genTimerRef = useRef<number | null>(null);
  /* 提交成功后回填真实扣费（后端算的，前端不自己乘） */
  const [genCharged, setGenCharged] = useState(0);
  const { applyBalance } = useApp();
  /* ---- UI 状态（全程内联文案，不弹 toast —— 项目统一口径） ---- */
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  /* [v270] 裁剪工作台开关（v269b 因「后端时间轴接口未接入」砍过入口 —— 其实接口一直在，
     只是没接前端；这次对接 /narration/* 那组，与口播弹窗同一套） */
  const [trimOpen, setTrimOpen] = useState(false);

  const charInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  /** 清空/替换素材时把上一次的提示一起清掉，避免旧错误挂在新素材上 */
  const resetFeedback = () => { setError(''); setNotice(''); };

  /* 关闭弹窗时重置「未保存」的提示，但保留已选素材（用户可能只是临时关一下）
     [v267] 生成态一并清理：轮询必须停，否则关掉弹窗还在后台空转打接口。
     ⚠️ 只清**前端**状态：视频任务在后端继续跑，分镜上照样会出片。 */
  useEffect(() => {
    if (open) return;
    setError(''); setNotice(''); setPickerOpen(false); setPreviewOpen(false); setTrimOpen(false);
    /* [v269] 关掉弹窗必须停掉浏览器内的深度推理 —— 一段 15s 视频要算十几秒到几分钟，
       不停会在后台白烧 CPU/GPU。产物一并作废（重开时重新算，避免拿到旧图配新视频）。 */
    depthAbortRef.current?.abort();
    setDepthUrl(''); setDepthState('idle'); setDepthPct(0); setDepthNote('');
    if (genTimerRef.current !== null) { window.clearInterval(genTimerRef.current); genTimerRef.current = null; }
    setStep('input');
    setCreatedProjectId(''); setCreatedShotId('');
    setGenning(false); setGenProgress(0); setGenVideoUrl(''); setGenError(''); setGenCharged(0);
  }, [open]);

  /* 卸载兜底：组件被直接摘掉时轮询也要停 */
  useEffect(() => () => {
    if (genTimerRef.current !== null) { window.clearInterval(genTimerRef.current); genTimerRef.current = null; }
  }, []);

  /* [v285] 深度模型 52MB 的预取**退回本弹窗内**（v284 曾提到 UserLayout「进系统就下」，
     云端实测把服务器出网占满 → 任务列表一直转、点项目没反应，已撤回）。

     现在只在「用户明确打开跳舞复刻」时后台预取：这一刻用户本来就要等这个功能，
     不会因为他在别的页面正常使用时被抢带宽。
     ⚠️ 仍走本站 nginx（和 API 同一条出网），所以**不要在别的时机提前**；
        真要「进系统就下」，前提是先把模型搬到 OSS/CDN（另一条带宽链路）。
     只预取到磁盘缓存，不建 session、不占内存；pickVideo 的 warmupDepthModel 到时直接命中。 */
  useEffect(() => {
    if (!open) return;
    prefetchDepthModel();
  }, [open]);

  /* ---- 模型下拉：只列「能吃参考视频」的视频模型 ----
     取不到就回落到设计图上的 Seedance 2.0 Mini，保证界面不会空着。 */
  useEffect(() => {
    if (!open || models.length) return;   /* 只拉一次；弹窗没开就不打接口 */
    let alive = true;
    void api.availableModels('video')
      .then((r) => {
        if (!alive) return;
        const all = r.models ?? [];
        const usable = all.filter((m) => (m.videoSubType ?? '').includes('video_replica'));
        const list = (usable.length ? usable : all).map((m) => ({ code: m.code, name: m.name || m.code }));
        setModels(list.length ? list : [{ code: 'doubao-seedance-2-0-mini-260615', name: 'Seedance 2.0 Mini' }]);
      })
      .catch(() => {
        if (alive) setModels([{ code: 'doubao-seedance-2-0-mini-260615', name: 'Seedance 2.0 Mini' }]);
      });
    return () => { alive = false; };
  }, [open, models.length]);

  /* 模型列表到位后落到第一个（用户没选过时） */
  useEffect(() => {
    if (!model && models.length) setModel(models[0].code);
  }, [model, models]);

  /* ---- 时长：参考视频就位后真读元数据 ----
     用途只有两个：① 展示总价；② 让用户知道复刻多长。读不到就退回「按秒计」的单价文案。 */
  useEffect(() => {
    /* [v290] 优先用 blob 预览地址取时长：它是本地文件，元数据读得比远端 URL 快且不受转存影响 */
    const src = previewUrl || videoUrl;
    if (!src) { setVideoSeconds(0); return; }
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.src = src;
    const onMeta = () => {
      const d = Number.isFinite(v.duration) ? v.duration : 0;
      setVideoSeconds(d);
      v.removeAttribute('src');
    };
    v.addEventListener('loadedmetadata', onMeta);
    return () => { v.removeEventListener('loadedmetadata', onMeta); v.removeAttribute('src'); };
  }, [videoUrl, previewUrl]);

  /* [v264] 积分：**按条**（随清晰度变），不再按秒。
     与后端 videoCost 同源：720P=300 / 480P=180，改清晰度数字立刻变。 */
  const credits = videoUnit(resolution);
  /** 超过上游上限时实际会被用到的秒数（提示用，不参与计价） */
  const effectiveSeconds = Math.min(videoSeconds, MAX_REF_SECONDS);
  const tooLong = videoSeconds > MAX_REF_SECONDS + 0.05;
  const tooShort = videoSeconds > 0 && videoSeconds < MIN_REF_SECONDS;

  /* ------------------------------------------------------------------ 上传 */

  const pickCharacter = useCallback(async (file?: File) => {
    if (!file) return;
    resetFeedback();
    setBusy('character');
    try {
      /* 复用口播的通用图片上传（存 MinIO → 返回公网 URL）。本阶段不新增后端接口。 */
      const r = await api.narrationUploadImage(file);
      setCharacterUrl(r.url);
      /* [v266] 缩略图给识别用（后端拿它分类，省 token）；失败时与 url 同值 */
      setCharacterThumb(r.thumbUrl || r.url);
      /* 换了人物图 → 上一次的识别结果作废，否则会用旧名字/旧类目落库 */
      setItems([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : '人物图上传失败');
    } finally { setBusy(null); }
  }, []);

  /**
   * [v269] 深度动捕：原视频 → 深度图视频（浏览器内推理，原片不出本机）。
   *
   * <p><b>为什么必须做这一步</b>：直接拿原片当参考视频，模型会**连长相/背景/服装一起抄**，
   * 用户换的人物图根本压不过去。换成深度图之后，模型只能看到「人形轮廓 + 景深」，
   * 长相只能从 {@code @Image1} 那张人物图取，背景没有可抄的东西 → 才可能做到
   * 「保持长相、复刻动作、不换背景」三件事同时成立。
   *
   * <p><b>音轨怎么办</b>：深度视频是 canvas 逐帧编码出来的 webm，**天生没有音轨**
   * （这也是用户说「渲染成深度动捕视频上传是没有声音」的原因）。所以音轨只能在提交时
   * 从**原始视频**分离、生成完成后回合成 —— 那条链路见 {@code ShotGenService.restoreReplicaAudio}。
   *
   * <p><b>失败不拦路</b>：模型下载失败 / 浏览器没有 WebCodecs / 用户点「不等了」，
   * 一律回落「直接用原视频生成」（与 v236 之前的口径一致），只在内联文案里说清楚。
   */
  const startDepth = useCallback(async (src: Blob) => {
    depthAbortRef.current?.abort();
    const ac = new AbortController();
    depthAbortRef.current = ac;
    setDepthUrl('');
    setDepthState('capturing');
    setDepthPct(0);
    setDepthNote('');
    try {
      const r = await captureDepthVideo(src, {
        fps: 12,
        maxSeconds: MAX_REF_SECONDS,
        outWidth: 480,
        signal: ac.signal,
        onProgress: (p: DepthProgress) => {
          if (p.phase === 'model') { setDepthPct(2); setDepthNote('加载深度模型…'); return; }
          if (p.phase === 'mux') { setDepthPct(98); setDepthNote('封装深度视频…'); return; }
          const pct = p.total > 0 ? Math.min(95, Math.round((p.done / p.total) * 95)) : 0;
          setDepthPct(pct);
          setDepthNote(p.etaSec && p.etaSec > 3 ? `还剩约 ${Math.round(p.etaSec)} 秒` : '');
        },
      });
      if (ac.signal.aborted) return;
      /* 上传 webm：后端 `narration/upload-video` 收 webm 并按扩展名给 video/webm；
         真正下发前还会被 `muteReferenceVideo` 转成 h264/mp4（上游不认 VP8）。 */
      const up = await api.narrationUploadVideo(new File([r.blob], 'depth.webm', { type: 'video/webm' }));
      if (ac.signal.aborted) return;
      setDepthUrl(up.url);
      setDepthState('done');
      setDepthPct(100);
      /* 完成态不显示任何文案（用户要求）；depthNote 也一并清空，避免下次进入 capturing 时带出旧文本 */
      setDepthNote('');
    } catch (e) {
      if (ac.signal.aborted) return;
      setDepthState('failed');
      setDepthPct(0);
      setDepthNote(e instanceof Error ? e.message : '解析失败');
    }
  }, []);

  const pickVideo = useCallback(async (file?: File) => {
    if (!file) return;
    resetFeedback();
    setBusy('video');
    /* 模型 49MB：与上传并行开始下，用户上传那几秒正好覆盖一部分下载时间 */
    void warmupDepthModel().catch(() => undefined);
    try {
      const r = await api.narrationUploadVideo(file);
      setVideoUrl(r.url);
      /* [v290] 换成上传的本地视频：链接解析留下的预览 blob 和后台转存都不再需要，
         不清的话预览框还会显示上一条抖音视频，用户会以为上传没生效 */
      stopStorePoll();
      setPreview('');
      setStoreState('done');
      /* [v269] 原视频上传成功 → 立刻在浏览器内做深度动捕（原片不出本机，只上传深度图） */
      void startDepth(file);
    } catch (e) {
      setError(e instanceof Error ? e.message : '参考视频上传失败');
    } finally { setBusy(null); }
  }, [startDepth]);

  /** [v290] 设置预览 objectURL：先 revoke 上一个，否则连解析几个大视频会把内存吃满 */
  const setPreview = useCallback((next: string) => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    previewUrlRef.current = next;
    setPreviewUrl(next);
  }, []);

  /** [v290] 停转存轮询。换链接/卸载必须调，否则旧任务的回调晚到会把新视频状态覆盖掉 */
  const stopStorePoll = useCallback(() => {
    if (storePollRef.current !== null) {
      window.clearInterval(storePollRef.current);
      storePollRef.current = null;
    }
  }, []);

  /** [v290] 轮询后台转存：done 才拿到能真正下发给后端的正式地址 */
  const startStorePoll = useCallback((taskId: string) => {
    stopStorePoll();
    const tick = async () => {
      try {
        const s = await api.narrationResolveStore(taskId);
        if (s.status === 'done' && s.url) {
          setVideoUrl(s.url);
          setStoreState('done');
          stopStorePoll();
        } else if (s.status === 'failed' || s.status === 'unknown') {
          setStoreState('failed');
          setError(s.status === 'unknown'
            ? '后台转存已过期，请重新解析链接'
            : `视频转存失败：${s.error || '未知原因'}`);
          stopStorePoll();
        }
      } catch {
        /* 单次网络抖动不打断轮询，下一轮再试 */
      }
    };
    void tick();
    storePollRef.current = window.setInterval(tick, 2000);
  }, [stopStorePoll]);

  /* [v290] 卸载时释放最后的 objectURL 并停轮询 */
  useEffect(() => () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    if (storePollRef.current !== null) {
      window.clearInterval(storePollRef.current);
    }
  }, []);

  /* 链接解析：后端「解析 → 下载 → 转存 MinIO」后返回可播放地址。
     [v281] 详情接口正常 1s 内；降级 chrome 时冷启动 ≈40s（v245 实测），
     所以必须给「解析中」态并禁止重复提交。

     [v287] 🔴 修「云端点解析转圈特别久」：原来把「为深度动捕取回整段视频字节」
     （`await fetch(r.url).blob()`，实测这类视频 43MB）留在 `setBusy(null)` **之前**，
     于是「解析中」的转圈要等整个文件下完才结束 —— 云端出网带宽小，这 43MB 就是几十秒。
     解析接口本身只要 1s（实测），用户看到的「慢」几乎全是这一段。
     现在：解析一拿到 URL 就结束转圈，取字节扔到后台做，失败也只影响深度动捕。 */
  const resolveLink = useCallback(async () => {
    const url = linkInput.trim();
    if (!url) { setError('请先粘贴链接'); return; }
    resetFeedback();
    setBusy('resolve');
    /* [v290] 换新链接：清掉上一次的预览 blob 和转存轮询 */
    stopStorePoll();
    setPreview('');
    setVideoUrl('');
    setStoreState('idle');
    try {
      /* [v290] async：后端 1 秒内返回抖音直链，转存丢后台（云端出网 1Mbps，同步转存要几十秒） */
      const r = await api.narrationResolveLink(url, { async: true });
      if (r.durationMs > 0) setVideoSeconds(r.durationMs / 1000);
      /* 取一次流，两用：
         ① 立刻出画面（blob 在本地，preload 能直接解出首帧）
         ② 直接喂深度动捕 —— 原实现是再 fetch 一遍 r.url，本地已有字节就不该下载第二次 */
      const urls = r.previewUrls?.length ? r.previewUrls : (r.url ? [r.url] : []);
      if (urls.length) {
        try {
          const blob = await fetchDouyinPreview(urls);
          setPreview(URL.createObjectURL(blob));
          /* [v269] 解析出来的视频同样要做深度动捕；取流失败就跳过 —— 增强项，绝不能挡用户继续 */
          void startDepth(blob);
        } catch {
          setDepthState('failed');
          setDepthNote('视频取回失败，本次直接用原视频生成');
        }
      }
      /* 正式地址（能真正下发给后端的那个）要等后台转存完成 */
      if (r.url) {
        setVideoUrl(r.url);
        setStoreState('done');
      } else if (r.storeTaskId) {
        setStoreState('storing');
        startStorePoll(r.storeTaskId);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '链接解析失败');
    } finally { setBusy(null); }
  }, [linkInput, startDepth, stopStorePoll, setPreview, startStorePoll]);

  /* 一键粘贴：优先 Clipboard API；被拒绝时直接说明，不让用户对着空框发呆 */
  const pasteFromClipboard = useCallback(async () => {
    resetFeedback();
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) setLinkInput(text.trim());
      else setError('剪贴板是空的');
    } catch {
      setError('浏览器不允许读取剪贴板，请手动粘贴');
    }
  }, []);

  /* ------------------------------------------------------------------ 裁剪
     [v270] v269b 砍「裁剪」入口时的理由是「后端时间轴接口未接入」——其实接口一直在
     （/narration/video-timeline + /narration/trim-video，DanceController 注释本就写明
     跳舞复刻复用口播那组端点），只是前端没接。这次对接，与口播弹窗同一套工作台。 */
  const trimVideos: WorkbenchVideo[] = videoUrl
    ? [{ url: videoUrl, label: '参考视频' }]
    : [];

  /** 裁完的片段替换参考视频；深度产物按新片段重跑（与删/换视频同一口径） */
  const onTrimPick = useCallback((url: string, sec?: number) => {
    setVideoUrl(url);
    if (typeof sec === 'number' && sec > 0) setVideoSeconds(sec);
    resetFeedback();
    depthAbortRef.current?.abort();
    setDepthUrl(''); setDepthState('idle'); setDepthPct(0); setDepthNote('');
    void warmupDepthModel().catch(() => undefined);
    void fetch(url)
      .then((x) => x.blob())
      .then((blob) => startDepth(blob))
      .catch(() => {
        setDepthState('failed');
        setDepthNote('视频取回失败，本次直接用原视频生成');
      });
  }, [startDepth]);

  /* ------------------------------------------------------------------ 提交 */

  /**
   * [v266] 「下一步」的前置校验，通过后交给 {@link doClassify}。
   *
   * 这一步**不扣积分、不建项目**，只是把人物图交给模型识别。
   * 真正的扣费发生在项目建好之后、用户在制作页点「生成视频」时
   * （{@code ShotGenService.videoCost}，按条 180/300）——所以这里不显示也不承诺价格。
   */
  const goClassify = () => {
    resetFeedback();
    if (!characterUrl) { setError('请先上传人物图'); return; }
    /* [v290] 已能预览但文件还在后台往存储里传：给出准确原因，别让用户以为没反应 */
    if (!videoUrl) {
      setError(storeState === 'storing'
        ? '视频还在后台转存，稍等几秒再生成'
        : '请上传参考视频，或粘贴链接后点「解析视频」');
      return;
    }
    if (tooShort) { setError(`参考视频不能短于 ${MIN_REF_SECONDS} 秒`); return; }
    /* [v269] 解析（浏览器内深度动捕）还在跑 → 别让用户以为按钮坏了。
       [v269b] 已删掉「跳过解析」入口，所以这里只提示等待、不再指引第二条出路 */
    if (depthState === 'capturing') {
      setError(`视频还在解析（${depthPct}%），完成后再点`);
      return;
    }
    void doClassify();
  };

  /* ------------------------------------------------------------------ [v266] 识别资产 */

  /**
   * 下一步：把人物图交给大模型判断类目/姓名/年龄段。
   * **不关弹窗**，按钮置灰转圈，结果回来后给用户改 —— 与口播 v240 的口径一致。
   */
  const doClassify = async () => {
    if (!characterUrl) { setError('请先上传人物图'); return; }
    setError('');
    setNotice('');
    setItems([]);
    setClassifying(true);
    setClassifyStep('识别中…');
    try {
      const thumb = characterThumb || characterUrl;
      const r = await api.narrationClassify({ refImages: [characterUrl], thumbImages: [thumb] });
      setClassifyId(r.taskId);
    } catch (e) {
      setClassifying(false);
      setClassifyStep('');
      setError(e instanceof Error ? e.message : '识别提交失败');
    }
  };

  /* 识别轮询：done → 落 items（用户可改）；failed → 就地报错并允许重点「下一步」 */
  useEffect(() => {
    if (!classifyId) return;
    let alive = true;
    const tick = async () => {
      try {
        const t = await api.narrationClassifyTask(classifyId);
        if (!alive) return;
        setClassifyStep(t.currentStep || '识别中…');
        if (t.status === 'done') {
          setClassifyId('');
          setClassifying(false);
          setClassifyStep('');
          /* 跳舞只有一张图；后端理论上也只回一条，兜底只取第一条 */
          setItems((t.items ?? []).slice(0, 1));
        } else if (t.status === 'failed') {
          setClassifyId('');
          setClassifying(false);
          setClassifyStep('');
          setError(t.error || '识别失败，请重试');
        }
      } catch {
        /* 单次轮询失败不打断，下一轮继续（后端在跑，failed 兜底） */
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [classifyId]);

  /** 用户改类目/名称/年龄段：只改本地，创建项目时随请求带给后端 */
  const patchItem = (patch: Partial<NarrationClassifyItem>) => {
    setItems((prev) => prev.map((it, i) => (i === 0 ? { ...it, ...patch } : it)));
  };

  /* ------------------------------------------------------------------ [v266] 创建项目 */

  /** 识别确认无误 → 进入「填写项目信息」；顺手用识别到的人物名当项目名默认值 */
  const goProject = () => {
    if (!items.length) { setError('请先点「下一步」完成资产识别'); return; }
    setError('');
    setNotice('');
    if (!projectName.trim()) {
      const who = items[0]?.name?.trim();
      setProjectName(who ? `跳舞复刻 - ${who}` : '跳舞复刻');
    }
    setStep('project');
  };

  const doCreate = async () => {
    const item = items[0];
    if (!item) { setError('请先完成资产识别'); return; }
    const name = projectName.trim();
    if (!name) { setError('请填写项目名称'); return; }
    if (tooShort) { setError(`参考视频不能短于 ${MIN_REF_SECONDS} 秒`); return; }
    setError('');
    setCreating(true);
    try {
      const r = await api.danceCommit({
        characterImageUrl: characterUrl,
        characterName: item.name?.trim() || '主角',
        characterAge: item.kind === 'character' ? (item.age || DEFAULT_AGE) : '',
        referenceVideoUrl: videoUrl,
        /* 时长如实上报：后端按它落分镜时长（上限 15 秒，由后端收敛） */
        durationSec: videoSeconds,
        projectName: name,
        aspectRatio,
        videoResolution: resolution,
        /* [v268] 档位与「保留音乐」必须在这里交给后端 —— 后端据此选提示词模板、
           并在生成完成后决定要不要把音轨合成回去。此前这两个开关纯前端装饰，一个字节都没发出去。 */
        replicaMode: mode,
        keepAudio,
        /* [v269] 深度动捕产物 = 实际下发给模型的那一份；空串表示没做/失败 → 后端回落原视频。
           ⚠️ 它与 referenceVideoUrl（原视频，音轨来源 + UI 回放 + 幂等键）是两份不同的文件。 */
        depthVideoUrl: depthUrl,
      });
      setNotice('');
      /* [v267] 不再「建完就跳走」：留在弹窗进第三步，把生成也一并做完。
         ⚠️ 建项目本身不扣积分；扣费发生在下一步「开始生成」被点下时（后端 videoCost 算，按条）。 */
      setCreatedProjectId(r.projectId);
      setCreatedShotId(r.shotId);
      /* [v268] 🔴 项目建好了但人不跳走 → 项目列表必须**当场刷新**，
         否则首页还是旧列表，用户要手动刷新页面才看得到新项目（用户报的就是这个）。
         只刷新、不跳转：跳转交给第三步结束时的「查看项目」。 */
      void onProjectReady?.(r.projectId);
      setGenVideoUrl('');
      setGenError('');
      setGenProgress(0);
      setGenCharged(0);
      setStep('generate');
    } catch (e) {
      setError(e instanceof Error ? e.message : '创建项目失败');
    } finally {
      setCreating(false);
    }
  };

  /* -------------------------------------------------- [v267] 第三步：生成视频 */

  /** 复刻时长：与 {@code NarrationService.commitDance} 的收敛口径逐字一致
   *  （读不到真实时长→按上限 15，再截 [3,15]），保证「下单时长 = 落库时长」。 */
  const replicaSecForSubmit = useMemo(() => {
    const src = videoSeconds > 0 ? Math.round(videoSeconds) : MAX_REF_SECONDS;
    return Math.min(MAX_REF_SECONDS, Math.max(3, src));
  }, [videoSeconds]);

  const stopGenPoll = useCallback(() => {
    if (genTimerRef.current !== null) {
      window.clearInterval(genTimerRef.current);
      genTimerRef.current = null;
    }
  }, []);

  /** 轮询出片结果：与制作页同一个端点（shots/{id}/video-task），不新增后端接口 */
  const startGenPoll = useCallback((sid: string) => {
    stopGenPoll();
    let polls = 0;
    const tick = async () => {
      polls += 1;
      if (polls > 200) {
        stopGenPoll();
        setGenning(false);
        setGenError('生成超时。任务仍在后台执行，可关闭后去项目里查看，无需重复提交。');
        return;
      }
      try {
        const t = await api.getShotVideoTask(sid);
        setGenProgress(t.status === 'queued' ? 0 : Math.min(99, t.progress ?? 0));
        if (t.status === 'completed') {
          stopGenPoll();
          setGenning(false);
          setGenProgress(100);
          setGenVideoUrl(t.url || t.shot?.videoUrl || '');
        } else if (t.status === 'failed') {
          stopGenPoll();
          setGenning(false);
          setGenError(t.error || '生成失败，积分已退回');
        }
      } catch {
        /* 单次轮询失败不打断（后端还在跑），下一轮继续 */
      }
    };
    genTimerRef.current = window.setInterval(() => void tick(), 3000);
    void tick();
  }, [stopGenPoll]);

  /** 开始生成：这里是**唯一扣费点**，按钮上明码标价，点下去才花积分 */
  const doGenerate = async () => {
    if (!createdShotId) { setGenError('项目还没创建完成，请返回上一步'); return; }
    if (!model) { setGenError('没有可用的视频模型，请稍后重试或联系管理员'); return; }
    setGenError('');
    setGenning(true);
    setGenProgress(0);
    setGenVideoUrl('');
    try {
      const r = await api.generateShotVideo(createdShotId, {
        aspectRatio,
        resolution,
        model,
        /* 提示词不从这里传：commitDance 已把复刻指令写进 shot.prompt_video，
           后端 prompt 为空时用 buildVideoPrompt(shot) 回退到它 —— 两处各写一份必然漂移。 */
        /* 参考图 = 人物图（与制作页提交同形）：复刻靠它保持长相，不带图等于让人物凭空生成 */
        imageUrls: [characterUrl],
        imageUrl: characterUrl,
        parameters: { duration: replicaSecForSubmit, mode: 'video_replica' },
      });
      applyBalance(r.balance);
      if (r.credits > 0) setGenCharged(r.credits);
      if (r.status === 'submitted' || !r.success) {
        startGenPoll(createdShotId);
        return;
      }
      /* 同步就出片（演示渠道）：不等轮询 */
      stopGenPoll();
      setGenning(false);
      setGenProgress(100);
      setGenVideoUrl(r.shot?.videoUrl || '');
    } catch (e) {
      setGenning(false);
      setGenError(e instanceof Error ? e.message : '提交生成失败');
    }
  };

  /* ------------------------------------------------------------------ 旧提交入口（已由上面两步取代） */

  const modeInfo = useMemo(() => MODES.find((m) => m.value === mode)!, [mode]);

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* p-0 + 自绘顶栏 → 传 hideClose，内置 X 会和顶栏「切换」叠在一起 */}
      {/* 🔴 千万不要在这里加 `relative`：DialogContent 自身的定位是 `fixed left-[50%] top-[50%]`
          + `translate-*-[-50%]`（居中就靠它）。`cn()` 里 className 排在默认值之后，
          tailwind-merge 会把 `fixed` 直接换成 `relative` → 弹窗掉进文档流、跑到页面下方
          （用户报「弹窗跑到下面了，没有在正中间」）。下面那个浮动 × 用 `absolute` 定位，
          以 `fixed` 元素本身作包含块即可，**不需要祖先加 relative**。 */}
      <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-[700px] p-0 gap-0" hideClose data-testid="dance-dialog">
        {/* [v267b] 顶栏（图标 + 「当前视频功能 / 跳舞复刻」+ 切换）**只在第一步显示**。
            用户原话：「跳舞复刻那一栏，包括右边的切换按钮在下一步的时候都不要显示了，
            只在刚打开弹窗的时候显示」——第 2/3 步是「填项目信息」「生成视频」，
            功能名已经写在标题里，再顶一遍只是占高度。
            标题：第一步顶栏已写「跳舞复刻」，标题对读屏保留、视觉隐藏；后两步标题是**状态信息**，显示出来。 */}
        <DialogHeader className={step === 'input' ? 'sr-only' : 'px-5 pt-5 pr-14'}>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            {step === 'input' ? '跳舞复刻' : step === 'project' ? '填写项目信息' : '生成视频'}
          </DialogTitle>
        </DialogHeader>

        {/* 后两步没有顶栏了，但关闭入口不能跟着消失（否则只剩 Esc / 点遮罩能关） */}
        {step !== 'input' && (
          <Button
            variant="ghost" size="icon" className="absolute right-3 top-3 h-8 w-8 rounded-full"
            aria-label="关闭" onClick={() => onOpenChange(false)} data-testid="dance-close"
          >
            <X className="h-4 w-4" />
          </Button>
        )}

        <div className="flex max-h-[86vh] flex-col">
          {/* ===================== 顶栏（固定，仅第一步） ===================== */}
          {step === 'input' && (
          <div className="flex shrink-0 items-center gap-3 border-b border-border p-3">
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary/10">
              <Clapperboard className="h-5 w-5 text-primary" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] leading-4 text-muted-foreground">当前视频功能</div>
              <div className="truncate text-base font-semibold leading-6">跳舞复刻</div>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="shrink-0 rounded-full" data-testid="dance-switch">
                  切换 <ChevronDown className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuLabel className="text-xs text-muted-foreground">视频功能</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled className="gap-2">
                  <Clapperboard className="h-4 w-4" /> 跳舞复刻
                  <Badge variant="secondary" className="ml-auto text-[10px]">当前</Badge>
                </DropdownMenuItem>
                <DropdownMenuItem className="gap-2" onClick={() => onSwitchToNarration?.()}>
                  <Mic className="h-4 w-4" /> 口播视频生成
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              variant="ghost" size="icon" className="h-8 w-8 shrink-0 rounded-full"
              aria-label="关闭" onClick={() => onOpenChange(false)} data-testid="dance-close"
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          )}

          {/* ===================== 中间（可滚动） ===================== */}
          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-5">
          {step === 'input' && (
            <>
            {/* 素材 · 人物图 */}
            <section className="space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold leading-6">素材</h2>
                  <p className="text-xs text-muted-foreground">上传人物图</p>
                </div>
                <Button
                  variant="outline" size="sm"
                  className="shrink-0 rounded-full text-destructive hover:text-destructive"
                  disabled={!characterUrl}
                  onClick={() => { setCharacterUrl(''); resetFeedback(); }}
                  data-testid="dance-character-clear"
                >
                  <Trash2 className="h-3.5 w-3.5" /> 清空
                </Button>
              </div>

              {characterUrl ? (
                <div className="space-y-2">
                  <div className="relative w-[120px]">
                    <img src={characterUrl} alt="人物图" className="aspect-[3/4] w-full rounded-xl border border-border object-cover" />
                    <button
                      type="button" aria-label="移除人物图"
                      onClick={() => { setCharacterUrl(''); resetFeedback(); }}
                      className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/85"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                    <span className="absolute inset-x-0 bottom-0 rounded-b-xl bg-black/55 py-0.5 text-center text-[10px] leading-4 text-white">
                      图1
                    </span>
                  </div>
                  <div className="text-xs font-medium text-primary" data-testid="dance-character-count">1/1 张</div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => charInputRef.current?.click()}
                  disabled={busy === 'character'}
                  className="flex h-[120px] w-[120px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border bg-card text-xs text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary"
                  data-testid="dance-character-upload"
                >
                  {busy === 'character' ? <Loader2 className="h-5 w-5 animate-spin" /> : <ImagePlus className="h-5 w-5" />}
                  {busy === 'character' ? '上传中…' : '上传人物图'}
                </button>
              )}
              <input
                ref={charInputRef} type="file" accept="image/*" className="hidden"
                onChange={(e) => { void pickCharacter(e.target.files?.[0]); e.target.value = ''; }}
              />

              <div>
                <Button variant="outline" size="sm" className="rounded-full" onClick={() => setPickerOpen(true)} data-testid="dance-asset-library">
                  <FolderOpen className="h-3.5 w-3.5" /> 素材库
                </Button>
              </div>
            </section>

            {/* 参考视频 */}
            <section className="space-y-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold leading-6">参考视频</h2>
                <p className="text-xs text-muted-foreground">若视频镜头较多，部分镜头编辑效果不佳，建议分镜后单独编辑</p>
              </div>

              <div className="grid grid-cols-1 gap-3 rounded-2xl border border-border bg-card p-3 sm:grid-cols-[128px_auto_1fr] sm:items-center">
                {previewUrl || videoUrl ? (
                  <div className="relative w-[128px]">
                    {/* [v290] 转存未完成时先用 blob 预览，完成后自动切正式 URL */}
                    <video src={previewUrl || videoUrl} muted playsInline preload="auto" className="aspect-[3/4] w-full rounded-xl border border-border object-cover" />
                    <span className="absolute left-1 top-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] leading-4 text-white">1/1 ↑</span>
                    <button
                      type="button" aria-label="移除参考视频"
                      onClick={() => {
                        setVideoUrl(''); setVideoSeconds(0); resetFeedback();
                        /* [v290] 预览 blob 与后台轮询一起清掉，否则移除后画面还在 */
                        stopStorePoll();
                        setPreview('');
                        setStoreState('idle');
                        /* [v269] 换/删视频必须把上一条的深度产物一起作废，否则会用旧深度图配新视频 */
                        depthAbortRef.current?.abort();
                        setDepthUrl(''); setDepthState('idle'); setDepthPct(0); setDepthNote('');
                      }}
                      className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-black/60 text-white transition-colors hover:bg-black/85"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button" aria-label="播放预览"
                      onClick={() => setPreviewOpen(true)}
                      className="absolute left-1/2 top-1/2 grid h-9 w-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white transition-colors hover:bg-black/75"
                    >
                      <Play className="h-4 w-4" />
                    </button>
                    {/* [v269b] 曾因「后端时间轴接口未接入」移除「裁剪」入口；
                        [v270] 接口本就复用 /narration/*（见 DanceController 注释）→ 加回，入口放底部条 */}
                    <div className="absolute inset-x-0 bottom-0 flex items-center justify-between rounded-b-xl bg-black/40 px-1.5 py-1 text-[10px] leading-4 text-white/80">
                      <span>视1</span>
                      <button
                        type="button" aria-label="裁剪参考视频" title="裁剪"
                        onClick={() => setTrimOpen(true)}
                        data-testid="dance-trim-video"
                        className="flex items-center gap-0.5 rounded px-1 text-white transition-colors hover:bg-white/20 hover:text-white"
                      >
                        <Scissors className="h-3 w-3" /> 裁剪
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => videoInputRef.current?.click()}
                    disabled={busy === 'video'}
                    className="flex h-[170px] w-[128px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border bg-background text-xs text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary"
                    data-testid="dance-video-upload"
                  >
                    {busy === 'video' ? <Loader2 className="h-5 w-5 animate-spin" /> : <Upload className="h-5 w-5" />}
                    {busy === 'video' ? '上传中…' : '上传视频'}
                  </button>
                )}
                <input
                  ref={videoInputRef} type="file" accept="video/mp4,video/quicktime,video/webm,video/x-matroska"
                  className="hidden"
                  onChange={(e) => { void pickVideo(e.target.files?.[0]); e.target.value = ''; }}
                />

                <div className="hidden text-xs text-muted-foreground sm:block">或</div>

                <div className="flex flex-col gap-2">
                  {/* [v269c] 只支持抖音：后端这条链路只有 DouyinLinkResolver（小红书/快手/视频号解析不了），
                      占位符不能承诺别的平台，否则用户粘完要等一轮报错
                      [v270] 用户拍板文案只留「粘贴抖音分享链接」六个字：
                      ① 占位符去掉示例链接、去掉「分享文案」；② 副说明「仅支持抖音链接，解析后自动转存」整句删除 */}
                  <Input
                    placeholder="粘贴抖音分享链接"
                    className="h-10 bg-background text-xs"
                    value={linkInput}
                    disabled={!!videoUrl || busy === 'resolve'}
                    onChange={(e) => setLinkInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void resolveLink(); } }}
                    data-testid="dance-link-input"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        variant="outline" size="sm" className="rounded-full"
                        disabled={!!videoUrl || busy === 'resolve'}
                        onClick={() => void pasteFromClipboard()}
                      >
                        <Link2 className="h-3.5 w-3.5" /> 一键粘贴
                      </Button>
                      <Button
                        size="sm" className="rounded-full"
                        disabled={!!videoUrl || busy === 'resolve' || !linkInput.trim()}
                        onClick={() => void resolveLink()}
                        data-testid="dance-resolve-link"
                      >
                        {busy === 'resolve' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                        {busy === 'resolve' ? '解析中…' : '解析视频'}
                      </Button>
                    </div>
                  </div>
                </div>
              </div>

              {/* [v269] 解析（浏览器内深度动捕）状态：进度内联显示（不弹 toast）；失败了不拦路，回落原视频。
                  [v269b] 用户要求对外**不出现「深度动捕」这个词**，统一叫「解析中」；
                  完成时也不再报一句成功文案（只在转圈消失、按钮恢复可用）——
                  这条链路的产物是给模型用的中间件，不是用户需要关心的结果。 */}
              {/* [v290] 用 previewUrl||videoUrl：链接解析后深度动捕立刻就在跑（喂的是已下载的 blob），
                  此时 videoUrl 还没填，用 videoUrl 判断会让进度条整段时间不显示 */}
              {(previewUrl || videoUrl) && depthState !== 'idle' && (
                <div className="space-y-1.5" data-testid="dance-depth">
                  {depthState === 'capturing' && (
                    <>
                      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                        <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                        <span className="shrink-0" data-testid="dance-depth-pct">解析中 {depthPct}%</span>
                        {depthNote && <span className="truncate">{depthNote}</span>}
                      </div>
                      <Progress value={depthPct} className="h-1" />
                    </>
                  )}
                  {depthState === 'failed' && (
                    <p className="text-[11px] text-amber-600 dark:text-amber-400" data-testid="dance-depth-failed">
                      解析未完成{depthNote ? `（${depthNote}）` : ''}，本次直接用原视频生成
                    </p>
                  )}
                </div>
              )}

              {videoSeconds > 0 && (
                <div className="space-y-1" data-testid="dance-video-duration">
                  <p className="text-[11px] text-muted-foreground">
                    参考视频时长 {videoSeconds.toFixed(1)} 秒
                    {tooLong
                      ? `，超过单段上限 ${MAX_REF_SECONDS} 秒`
                      : `，生成按 ${credits} 积分/条`}
                  </p>
                  {/* [v264] 超长必须显式告知（用户拍板「自动裁前 15 秒并明确提示」）：
                      后端 ReplicaMediaService 会把参考视频裁到前 15 秒，界面不能装作没这回事。 */}
                  {tooLong && (
                    <p className="text-[11px] text-amber-600 dark:text-amber-400" data-testid="dance-video-too-long">
                      只会使用前 {MAX_REF_SECONDS} 秒（{effectiveSeconds.toFixed(0)} 秒）复刻，生成按 {credits} 积分/条。
                    </p>
                  )}
                  {tooShort && (
                    <p className="text-[11px] text-destructive" data-testid="dance-video-too-short">
                      参考视频不能短于 {MIN_REF_SECONDS} 秒。
                    </p>
                  )}
                </div>
              )}
            </section>

            {/* 模型选择（复刻模式） */}
            <section className="space-y-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold leading-6">模型选择</h2>
                <p className="text-xs text-muted-foreground">选择适合当前素材的视频复刻模式。</p>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {MODES.map((m) => {
                  const active = mode === m.value;
                  return (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => setMode(m.value)}
                      data-testid={`dance-mode-${m.value}`}
                      className={cn(
                        'rounded-xl border p-3 text-left transition-colors',
                        active ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border bg-card hover:border-primary/50',
                      )}
                    >
                      <div className="text-sm font-semibold">{m.title}</div>
                      <div className="mt-0.5 text-xs text-muted-foreground">{m.desc}</div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* 保留原声 */}
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-card p-3">
              <Checkbox
                checked={keepAudio}
                onCheckedChange={(v) => setKeepAudio(v === true)}
                className="mt-0.5"
                data-testid="dance-keep-audio"
              />
              <span className="min-w-0 text-xs leading-5">
                <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                  <AudioLines className="h-3.5 w-3.5" /> 保留参考视频里的音乐和节奏
                </span>
                <span className="text-muted-foreground">适合舞蹈、卡点、BGM 视频。</span>
              </span>
            </label>

            {/* 模型 + 清晰度 */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Select value={model} onValueChange={setModel}>
                <SelectTrigger className="h-auto gap-2.5 rounded-xl bg-card px-3 py-2.5" data-testid="dance-model-select">
                  <Layers className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1 text-left">
                    <div className="text-[11px] leading-4 text-muted-foreground">模型</div>
                    <SelectValue placeholder="选择模型" />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  {models.map((m) => <SelectItem key={m.code} value={m.code}>{m.name}</SelectItem>)}
                </SelectContent>
              </Select>

              <Select value={resolution} onValueChange={setResolution}>
                <SelectTrigger className="h-auto gap-2.5 rounded-xl bg-card px-3 py-2.5" data-testid="dance-resolution-select">
                  <MonitorPlay className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1 text-left">
                    <div className="text-[11px] leading-4 text-muted-foreground">清晰度</div>
                    <SelectValue />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  {RESOLUTIONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            {/* [v266] 识别结果确认区：模型认出的类目 + 姓名 + 年龄段，用户可就地改；
                确认（= 点「下一步」）后才进「填写项目信息」。与口播 v240 同一交互。 */}
            {items.length > 0 && items[0] && (
              <section className="space-y-2 rounded-xl border border-border/70 bg-muted/25 p-3" data-testid="dance-classify-result">
                <div className="flex items-center gap-2">
                  <Label className="text-xs">识别结果</Label>
                  <span className="text-[11px] text-muted-foreground">不对就改，确认无误点「下一步」</span>
                </div>
                <div className="flex items-center gap-2 rounded-md border border-border bg-background px-2 py-1.5">
                  <img
                    src={characterThumb || characterUrl}
                    alt="人物图"
                    className="h-9 w-9 shrink-0 rounded border border-border object-cover"
                  />
                  <span className="w-10 shrink-0 text-[11px] tabular-nums text-muted-foreground">图 1</span>
                  <select
                    data-testid="dance-kind"
                    value={items[0].kind}
                    onChange={(e) => patchItem({ kind: e.target.value })}
                    className="h-7 shrink-0 rounded-md border border-border bg-background px-1.5 text-xs text-foreground"
                  >
                    {KINDS.map((k) => (
                      <option key={k.v} value={k.v}>{k.label}</option>
                    ))}
                  </select>
                  {/* 只有「人物」有年龄段：落库时按它建「年龄段」节点（资产工作台三级树的中间层） */}
                  {items[0].kind === 'character' ? (
                    <select
                      data-testid="dance-age"
                      value={items[0].age || DEFAULT_AGE}
                      onChange={(e) => patchItem({ age: e.target.value })}
                      title="年龄段：落人物资产时建成「年龄段」节点"
                      className="h-7 w-[70px] shrink-0 rounded-md border border-border bg-background px-1 text-xs text-foreground"
                    >
                      {AGES.map((a) => (
                        <option key={a} value={a}>{a}</option>
                      ))}
                    </select>
                  ) : (
                    <span className="w-[70px] shrink-0" aria-hidden />
                  )}
                  <Input
                    data-testid="dance-name"
                    value={items[0].name}
                    onChange={(e) => patchItem({ name: e.target.value })}
                    className="h-7 min-w-0 flex-1 text-xs"
                    placeholder="名称"
                  />
                  {(items[0].confidence ?? 0) < LOW_CONFIDENCE ? (
                    <span
                      className="w-12 shrink-0 text-right text-[11px] text-warning"
                      title={items[0].evidence || undefined}
                      data-testid="dance-lowconf"
                    >
                      待确认
                    </span>
                  ) : (
                    <span className="w-12 shrink-0" aria-hidden />
                  )}
                </div>
              </section>
            )}
            </>
          )}

          {/* ============ ② 填写项目信息（与口播同一个收尾步骤） ============ */}
          {step === 'project' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="dance-pname">项目名称</Label>
                  <Input
                    id="dance-pname"
                    data-testid="dance-project-name"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    placeholder="例如：跳舞复刻 - 街舞女生"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>复刻时长</Label>
                  <div className="flex h-9 items-center rounded-md border border-border bg-muted/40 px-3 text-sm">
                    {effectiveSeconds > 0 ? `${effectiveSeconds.toFixed(1)} 秒` : '—'}
                    {tooLong && (
                      <span className="ml-2 text-[11px] text-amber-600 dark:text-amber-400">
                        已按上限 {MAX_REF_SECONDS} 秒截取
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>画面比例</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {RATIOS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        data-testid={`dance-ratio-${r}`}
                        onClick={() => setAspectRatio(r)}
                        className={cn(
                          'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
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
                <div className="space-y-1.5">
                  <Label>视频分辨率</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {RESOLUTIONS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        data-testid={`dance-vres-${r}`}
                        onClick={() => setResolution(r)}
                        className={cn(
                          'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                          resolution === r
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-background text-muted-foreground hover:border-primary/60 hover:text-foreground',
                        )}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 落库摘要：让用户清楚「创建后会发生什么」——资产进库 + 分镜挂参考视频 */}
              <div className="space-y-1 rounded-xl border border-border/70 bg-muted/25 p-3 text-xs text-muted-foreground">
                <p>
                  创建后：项目下自动建 1 个分镜，挂上人物图
                  {items[0]?.name ? `「${items[0].name}」` : ''} 与参考视频，人物资产自动批准进资产库。
                </p>
                <p>
                  {/* 🔴 这里是**预估**不是扣费：创建项目本身不花积分，扣费发生在下一步点「开始生成」时。
                      按口径，导航/建项目类动作不能把价格贴成按钮标签（CostTag.tsx 顶部第 ③ 条）。 */}
                  下一步就能直接生成：按 <span className="font-medium text-foreground">{credits} 积分/条</span>
                  （{resolution}，与后台计费同源），点「开始生成」时才扣。
                </p>
              </div>
            </div>
          )}

          {/* ---------------- [v267] 第三步：生成视频（留在弹窗里做完，不用跳制作页） ---------------- */}
          {step === 'generate' && (
            <div className="space-y-4" data-testid="dance-generate-panel">
              <div className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl border border-border/70 bg-muted/25 p-3 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">人物</span>
                  <span className="truncate font-medium text-foreground">{items[0]?.name || '主角'}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">复刻时长</span>
                  <span className="font-medium text-foreground">{replicaSecForSubmit} 秒</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">比例 / 分辨率</span>
                  <span className="font-medium text-foreground">{aspectRatio} · {resolution}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">模型</span>
                  <span className="truncate font-medium text-foreground">
                    {models.find((m) => m.code === model)?.name || model || '—'}
                  </span>
                </div>
              </div>

              {/* 生成中：进度 + 明确告知「关掉弹窗不会停」 */}
              {genning && (
                <div className="space-y-2 rounded-xl border border-border/70 p-3" data-testid="dance-gen-progress">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-1.5 font-medium text-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> 生成中
                    </span>
                    <span className="text-muted-foreground">{genProgress}%</span>
                  </div>
                  <Progress value={genProgress} className="h-1.5" />
                  <p className="text-[11px] text-muted-foreground">
                    可以关掉这个弹窗，任务会在后台继续跑，成片照样落到项目里。
                  </p>
                </div>
              )}

              {!!genVideoUrl && (
                <div className="space-y-2" data-testid="dance-gen-video">
                  <video src={genVideoUrl} controls autoPlay loop className="w-full rounded-xl border border-border" />
                  <p className="text-center text-[11px] text-muted-foreground">
                    生成完成{genCharged > 0 ? `，消耗 ${genCharged} 积分` : ''}
                  </p>
                </div>
              )}

              {!!genError && (
                <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive" data-testid="dance-gen-error">
                  {genError}
                </p>
              )}

              {!genning && !genVideoUrl && !genError && (
                <p className="text-xs text-muted-foreground">
                  项目已建好（人物资产已入库并自动批准）。点下面「开始生成」就出片，不用再去分镜制作页提交。
                </p>
              )}
            </div>
          )}
          </div>

          {/* ===================== 底部（固定） ===================== */}
          <div className="shrink-0 space-y-2 border-t border-border bg-card/40 p-4">
            {error && <p className="text-xs text-destructive" data-testid="dance-error">{error}</p>}
            {notice && <p className="text-xs text-muted-foreground" data-testid="dance-notice">{notice}</p>}

            {step === 'input' ? (
              items.length > 0 ? (
                <div className="flex gap-2">
                  <Button
                    variant="ghost"
                    className="h-12 rounded-full"
                    disabled={classifying || !!busy}
                    onClick={() => void doClassify()}
                    data-testid="dance-reclassify"
                  >
                    <RotateCcw className="h-4 w-4" /> 重新识别
                  </Button>
                  <Button
                    className="h-12 flex-1 rounded-full text-base font-semibold"
                    onClick={goProject}
                    data-testid="dance-next"
                  >
                    下一步：填写项目信息
                  </Button>
                </div>
              ) : (
                <Button
                  className="h-12 w-full rounded-full text-base font-semibold"
                  disabled={!!busy || classifying || depthState === 'capturing'}
                  onClick={goClassify}
                  data-testid="dance-classify"
                >
                  {classifying || depthState === 'capturing' ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  {/* 识别中显示后端给的阶段性文案（与口播一致），**不关弹窗** */}
                  {classifying
                    ? (classifyStep || '识别中…')
                    : depthState === 'capturing'
                      ? `解析中 ${depthPct}%…`
                      : '下一步'}
                </Button>
              )
            ) : step === 'project' ? (
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  className="h-12 rounded-full"
                  disabled={creating}
                  onClick={() => { setStep('input'); setError(''); }}
                  data-testid="dance-back"
                >
                  上一步
                </Button>
                <Button
                  className="h-12 flex-1 rounded-full text-base font-semibold"
                  disabled={creating}
                  onClick={() => void doCreate()}
                  data-testid="dance-create"
                >
                  {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  创建项目
                </Button>
              </div>
            ) : (
              /* [v267] 第三步按钮组：
                 · 已有成片 → 「查看项目」进项目（生成已完成，这是唯一需要跳走的时候）
                 · 生成中   → 置灰的进度按钮，另给「关掉」退路（后台继续跑）
                 · 待生成   → 「开始生成」= **唯一扣费点**，价格直接写在按钮上 */
              <div className="flex gap-2">
                {genVideoUrl ? (
                  <Button
                    className="h-12 w-full rounded-full text-base font-semibold"
                    onClick={() => { onCreated?.(createdProjectId); onOpenChange(false); }}
                    data-testid="dance-open-project"
                  >
                    查看项目
                  </Button>
                ) : genning ? (
                  <Button
                    variant="outline"
                    className="h-12 w-full rounded-full"
                    onClick={() => onOpenChange(false)}
                    data-testid="dance-gen-close"
                  >
                    关掉，后台继续生成
                  </Button>
                ) : (
                  <>
                    <Button
                      variant="outline"
                      className="h-12 rounded-full"
                      onClick={() => onOpenChange(false)}
                      data-testid="dance-gen-later"
                    >
                      稍后再说
                    </Button>
                    <Button
                      className="h-12 flex-1 rounded-full text-base font-semibold"
                      disabled={!model || genning}
                      onClick={() => void doGenerate()}
                      data-testid="dance-gen-start"
                    >
                      <Play className="h-4 w-4" />
                      {genError ? '重试生成' : '开始生成'}
                      <span className="ml-1 font-normal opacity-80">{credits} 积分</span>
                    </Button>
                  </>
                )}
              </div>
            )}

            <p className="text-center text-[11px] text-muted-foreground">
              {step === 'input'
                ? (characterUrl && videoUrl
                    ? `${modeInfo.title} · ${resolution} · 素材已就绪`
                    : '需上传人物图和参考视频后才能进入下一步')
                : step === 'project'
                  ? '创建项目不扣积分，下一步生成视频时才计费'
                  : (genVideoUrl ? '成片已落到项目里，可随时去项目里继续剪辑合成' : '积分按下单时的分辨率结算，生成失败会自动退回')}
            </p>
          </div>
        </div>

        {/* 素材库（人物）：嵌套在弹窗里，Radix 支持嵌套，层级自动压在父弹窗之上 */}
        <AssetPickerDialog
          open={pickerOpen}
          onOpenChange={setPickerOpen}
          kind="人物"
          title="从素材库选择人物"
          onConfirm={(assets) => {
            const first = assets[0];
            if (first?.imageUrl) {
              setCharacterUrl(first.imageUrl);
              /* [v266] 素材库给的是已落库的图，没有单独缩略图 → 分类直接用原图；
                 同时清掉上一次识别结果（换了人物，旧类目/旧名字必须作废） */
              setCharacterThumb(first.imageUrl);
              setItems([]);
              resetFeedback();
            }
            setPickerOpen(false);
          }}
        />

        {/* 视频预览：用嵌套 Dialog 而不是 fixed 遮罩 ——
            DialogContent 带 transform 动画，内部 fixed 会相对弹窗定位而不是视口。 */}
        <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
          <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-[520px] p-3" hideClose>
            <DialogHeader className="sr-only"><DialogTitle>参考视频预览</DialogTitle></DialogHeader>
            {(previewUrl || videoUrl) && <video src={previewUrl || videoUrl} controls autoPlay className="w-full rounded-lg" />}
            <Button variant="outline" size="sm" className="mt-1" onClick={() => setPreviewOpen(false)}>关闭</Button>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>

    {/* [v270] 裁剪工作台与主弹窗**并列**、不嵌进 DialogContent：
        DialogContent 自带 transform，内部 Dialog 的 fixed 定位会相对弹窗而不是视口（v267c 同族坑）。 */}
    <VideoTrimWorkbench
      open={trimOpen}
      onClose={() => setTrimOpen(false)}
      videos={trimVideos}
      initialUrl={videoUrl}
      title="裁剪参考视频"
      listLabel="当前参考视频"
      minSec={MIN_REF_SECONDS}
      maxSec={MAX_REF_SECONDS}
      timeline={api.narrationTimeline}
      trim={api.narrationTrim}
      onPick={onTrimPick}
    />
    </>
  );
};
