/* [v237] 口播视频生成：项目列表「导入视频」左侧入口
   三步一条链（用户需求原文 1~8 条）：
     ① 输入页：视频源（上传视频 / 裁剪视频）+ 参考图片（≤9 张，带顺序编号）+ 分段档位（15s / 30s）
     ② 点「生成提示词」→ **立即关窗**，任务在后台跑；跑完**自动弹窗**展示提示词全文 +「下一步」
     ③ 下一步：项目名称 / 总集数(默认1) / 风格 / 画面比例 / 视频分辨率 / 是否需要剧本(默认**不需要**)
        → 按「片段N：」每个片段落一个分镜，参考图全部带入，片段正文写进视频提示词
   约定：
   · 无 toast —— 失败一律内联文案（项目口径，用户明确否决弹窗式反馈）
   · 关窗 ≠ 取消：轮询在组件内继续跑，done 时自动把弹窗打开
   · 不新增「深度思考」类开关（用户要求去掉） */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Clapperboard, Clock, Film, ImagePlus, Link2, Loader2, Mic, RotateCcw, Scissors, Sparkles, UserRound, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { VideoTrimWorkbench, type WorkbenchVideo } from '@/components/studio/VideoTrimWorkbench';
/* [v292] 从本地人像库挑形象（标准人脸特写）当参考图 —— 口播/数字人的形象入口 */
import { PortraitPickerDialog } from '@/components/assets/PortraitPickerDialog';
/* [v239] 提交后让右侧任务栏立刻出现任务（乐观插入 + 静默刷新） */
import { insertOptimisticNarrationTask, refreshTasksNow } from '@/hooks/useTaskCenter';
/* [v290] 抖音直链取流：必须 no-referrer，否则被防盗链 403（详见该文件注释里的四组实测） */
import { fetchDouyinPreview } from '@/lib/douyinPreview';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';
import type { NarrationClassifyItem, NarrationTaskDto, VisualStyle } from '@/types';

const RATIOS = ['9:16', '16:9', '4:3', '3:4', '1:1'];
const RESOLUTIONS = ['480P', '720P'];
const MAX_REF = 9;
/** 轮询间隔：一次 chat 调用通常 5~20s，2s 足够灵敏又不打爆后端 */
const POLL_MS = 2000;

/** [v240] 类目枚举 —— 与后端 `NarrationService.KINDS` 逐字一致，改一处必须改三处 */
const KINDS = [
  { v: 'character', label: '人物' },
  { v: 'scene', label: '场景' },
  { v: 'prop', label: '道具' },
  { v: 'costume', label: '服饰' },
  { v: 'hairstyle', label: '发型' },
  { v: 'shoes', label: '鞋' },
  { v: 'unknown', label: '待分类' },
] as const;

/** [v240] 低于此置信度在确认区标「待确认」（不拦，只提示） */
const LOW_CONFIDENCE = 0.6;

/**
 * [v242] 年龄段枚举 —— 与后端 `NarrationService.AGE_CODES` 和
 * 资产工作台 `AGE_PRESETS`（AssetStudioPanel.tsx）**逐字一致**。
 * 落人物资产时要用它建「年龄段」节点，改名字会让资产工作台里对不上。
 */
const AGES = ['婴儿', '幼儿', '儿童', '少年', '青年', '成年', '中年', '老年', '高龄'] as const;
/** 模型没给年龄时的默认值（与后端 DEFAULT_AGE_NAME 一致） */
const DEFAULT_AGE = '青年';

/** [v240] 参考图：原图 + 分类用缩略图（分类阶段用缩略图省 token） */
type RefImage = { url: string; thumb: string };

type Step = 'input' | 'prompt' | 'project';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 落库成功后回传新项目 id（父组件负责跳转） */
  onCreated: (projectId: string) => void;
  /** [v263c] 顶栏「切换 → 跳舞复刻」：由调用方关掉本弹窗、打开跳舞复刻弹窗（两者都是弹窗，不走路由） */
  onSwitchToDance?: () => void;
};

export function NarrationDialog({ open, onOpenChange, onCreated, onSwitchToDance }: Props) {
  const [step, setStep] = useState<Step>('input');

  /* ---- ① 输入页状态 ---- */
  const [sourceUrl, setSourceUrl] = useState('');
  const [sourceName, setSourceName] = useState('');
  /* [v245] 源视频来源：链接解析出来的要如实记 'link'（后端 narration_task.source_kind 会原样落库） */
  const [sourceKind, setSourceKind] = useState<'upload' | 'link'>('upload');
  /* [v245] 链接入口（视频源右侧）：粘贴抖音分享文案 → 解析 → 替换左侧源视频 */
  const [linkInput, setLinkInput] = useState('');
  const [resolving, setResolving] = useState(false);
  const [refImages, setRefImages] = useState<RefImage[]>([]);
  const [segment, setSegment] = useState<15 | 30>(15);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [trimOpen, setTrimOpen] = useState(false);
  /* [v292] 人像库选择器开关 */
  const [portraitOpen, setPortraitOpen] = useState(false);

  /* ---- [v290] 链接解析：预览与转存解耦 ----
   * 云端主站在北京、MinIO 在杭州，走公网、主站出网只有 ~1Mbps：
   * 一条 10.79MB 的视频「下载」0.5 秒、「转存」76~92 秒（本地同代码只要 1.5 秒，证明是管道不是代码）。
   * 所以后端改成 async：1 秒内把抖音直链还回来，前端立刻取流放出来给用户看，
   * 转存在后台慢慢跑，跑完再用正式 URL 替换 —— 用户不必为「文件进桶」干等一分半。 */
  /** 预览用的 blob objectURL（来自抖音直链）。转存未完成时靠它出画面 */
  const [previewUrl, setPreviewUrl] = useState('');
  /** 预览下载进度 0~100；-1 表示当前没在下载 */
  const [previewPct, setPreviewPct] = useState(-1);
  /** 后台转存状态；上传本地视频不涉及转存，保持 idle */
  const [storeState, setStoreState] = useState<'idle' | 'storing' | 'done' | 'failed'>('idle');
  /** objectURL 必须显式 revoke，否则连续解析几个大视频会把内存吃光 */
  const previewUrlRef = useRef('');
  const storePollRef = useRef<number | null>(null);

  /* ---- ①' 分类阶段（v240：下一步 → 分类 → 用户确认 → 才生成提示词） ---- */
  const [classifyId, setClassifyId] = useState('');
  const [classifying, setClassifying] = useState(false);
  const [classifyStep, setClassifyStep] = useState('');
  /** 分类结果（用户可改 kind/name）—— 长度恒等于图片数 */
  const [items, setItems] = useState<NarrationClassifyItem[]>([]);

  /* ---- 任务态 ---- */
  const [taskId, setTaskId] = useState('');
  const [task, setTask] = useState<NarrationTaskDto | null>(null);
  const [submitting, setSubmitting] = useState(false);

  /* ---- ③ 项目信息 ---- */
  const [projectName, setProjectName] = useState('');
  const [episodes, setEpisodes] = useState(1);
  const [styleId, setStyleId] = useState('');
  const [aspectRatio, setAspectRatio] = useState('9:16');
  const [resolution, setResolution] = useState('720P');
  /* 用户要求「默认选中不需要剧本」—— 注意与「新建项目」弹窗默认 true 相反 */
  const [needScript, setNeedScript] = useState(false);
  const [styles, setStyles] = useState<VisualStyle[]>([]);
  const [creating, setCreating] = useState(false);

  const [err, setErr] = useState('');

  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  /* 打开时按需加载风格（只在进入第③步前拉一次） */
  useEffect(() => {
    if (!open || step !== 'project' || styles.length) return;
    api.listVisualStyles('system')
      .then((r) => {
        setStyles(r.styles ?? []);
        setStyleId((prev) => prev || (r.styles?.[0]?.id ?? ''));
      })
      .catch(() => setStyles([]));
  }, [open, step, styles.length]);

  /* 轮询：关窗也在跑，done/failed 时自动把弹窗打开（需求的「自动弹窗」就在这里实现） */
  useEffect(() => {
    if (!taskId) return;
    let alive = true;
    const tick = async () => {
      try {
        const t = await api.narrationTask(taskId);
        if (!alive) return;
        setTask(t);
        if (t.status === 'done') {
          setTaskId('');
          setStep('prompt');
          onOpenChange(true);
        } else if (t.status === 'failed') {
          setTaskId('');
          setStep('input');
          setErr(t.error || '提示词生成失败，请重试');
          onOpenChange(true);
        }
      } catch {
        /* 轮询偶发失败不打断：下一轮继续（任务在后端跑，报错由 failed 态兜底） */
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [taskId, onOpenChange]);

  const resetAll = useCallback(() => {
    setStep('input');
    setSourceUrl('');
    setSourceName('');
    setSourceKind('upload');
    setLinkInput('');
    setResolving(false);
    /* [v290] 预览 blob / 转存轮询一并清掉：否则关窗再开还留着上一条视频的画面 */
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = '';
    }
    setPreviewUrl('');
    setPreviewPct(-1);
    setStoreState('idle');
    if (storePollRef.current !== null) {
      window.clearInterval(storePollRef.current);
      storePollRef.current = null;
    }
    setRefImages([]);
    setSegment(15);
    setTask(null);
    /* [v240] 分类态一并清掉：换了素材就必须重新识别，不能拿上一批的结论套新图 */
    setClassifyId('');
    setClassifying(false);
    setClassifyStep('');
    setItems([]);
    setProjectName('');
    setEpisodes(1);
    setAspectRatio('9:16');
    setResolution('720P');
    setNeedScript(false);
    setStyleId('');
    setErr('');
  }, []);

  /** 素材一变，上一次的分类结论立刻作废（否则会把 A 图的类目安到 B 图上） */
  const invalidateClassify = () => {
    setClassifyId('');
    setClassifyStep('');
    setItems([]);
  };

  const pickVideo = async (file: File | undefined) => {
    if (!file) return;
    setErr('');
    setUploadingVideo(true);
    /* [v290] 换成上传的本地视频：链接解析留下的预览 blob 和后台转存都不再需要，
       不清的话预览框还会显示上一条抖音视频，用户会以为上传没生效 */
    stopStorePoll();
    setPreview('');
    setPreviewPct(-1);
    setStoreState('idle');
    try {
      const r = await api.narrationUploadVideo(file);
      setSourceUrl(r.url);
      setSourceName(file.name);
      setSourceKind('upload');
    } catch (e) {
      setErr(e instanceof Error ? e.message : '视频上传失败');
    } finally {
      setUploadingVideo(false);
    }
  };

  /** [v290] 设置预览 objectURL：先 revoke 上一个，否则连续解析几个大视频会把内存吃满 */
  const setPreview = useCallback((next: string) => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    previewUrlRef.current = next;
    setPreviewUrl(next);
  }, []);

  /** [v290] 停转存轮询。换链接时必须调：旧任务的回调晚到会把新视频的状态覆盖掉 */
  const stopStorePoll = useCallback(() => {
    if (storePollRef.current !== null) {
      window.clearInterval(storePollRef.current);
      storePollRef.current = null;
    }
  }, []);

  /**
   * [v290] 轮询后台转存。
   *
   * <p>拿到 done 才填 {@code sourceUrl} —— 裁剪和提交只认自己桶里的正式地址，blob 交给后端是没用的。
   * failed/unknown 说明这次转存废了，只能请用户重解析；但预览 blob 还在，用户至少能继续看。
   */
  const startStorePoll = useCallback((taskId: string) => {
    stopStorePoll();
    const tick = async () => {
      try {
        const s = await api.narrationResolveStore(taskId);
        if (s.status === 'done' && s.url) {
          setSourceUrl(s.url);
          setStoreState('done');
          stopStorePoll();
        } else if (s.status === 'failed' || s.status === 'unknown') {
          setStoreState('failed');
          setErr(s.status === 'unknown'
            ? '后台转存已过期，请重新解析链接'
            : `视频转存失败：${s.error || '未知原因'}`);
          stopStorePoll();
        }
      } catch {
        /* 单次网络抖动不打断轮询，下一轮再试 */
      }
    };
    void tick();
    storePollRef.current = window.setInterval(tick, POLL_MS);
  }, [stopStorePoll]);

  /* [v290] 卸载时释放最后的 objectURL 并停轮询（弹窗关掉不重开也不该留下垃圾） */
  useEffect(() => () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    if (storePollRef.current !== null) {
      window.clearInterval(storePollRef.current);
    }
  }, []);

  /**
   * [v245] 「解析视频」：分享链接 → 后端 解析/下载/转存 → 左侧预览框直接出画面。
   *
   * <p>[v281] 耗时不固定（详情接口正常 1s 内；接口不可用降级 chrome 时冷启动 ≈40s），
   * 所以按钮期间锁死、文案改成「解析中」，
   * 不弹任何 toast —— 解析结果本身就是反馈（左侧出画面 / 下方出红字）。
   * 解析成功即等同于换了一个源视频，因此顺带把旧的分类结论作废没有意义（参考图没变，不动作废）。
   *
   * <p><b>[v290] 改成 async 两段式</b>：同步拿到的只有抖音直链（{@code previewUrls}），
   * 用 {@link fetchDouyinPreview} 取成 blob 立刻出画面；转存跑在后台，
   * 轮询到 done 才把 {@code sourceUrl} 填上（裁剪/提交只认正式地址）。
   */
  const doResolveLink = async () => {
    const link = linkInput.trim();
    if (!link) {
      setErr('请先粘贴视频链接');
      return;
    }
    setErr('');
    setResolving(true);
    /* 换新链接：上一次的预览 blob 和轮询都得清掉，否则内存泄漏 + 状态串台 */
    stopStorePoll();
    setPreview('');
    setSourceUrl('');
    setStoreState('idle');
    try {
      const r = await api.narrationResolveLink(link, { async: true });
      setSourceName(r.title?.trim() || '链接视频');
      setSourceKind('link');
      setLinkInput('');

      /* ---- ① 先出画面：直链必须 no-referrer，带 Referer 会被防盗链 403 ---- */
      const urls = r.previewUrls?.length ? r.previewUrls : (r.url ? [r.url] : []);
      if (urls.length) {
        setPreviewPct(0);
        try {
          const blob = await fetchDouyinPreview(urls, (loaded, total) => {
            setPreviewPct(total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : -1);
          });
          setPreview(URL.createObjectURL(blob));
        } catch {
          /* 直链全挂也不致命：后台转存完成后还有正式地址兜底 */
          setErr('视频预览加载失败，正在等后台转存完成…');
        } finally {
          setPreviewPct(-1);
        }
      }

      /* ---- ② 转存状态：done 直接可用；storing 就轮询；failed/unknown 让用户重解析 ---- */
      if (r.url) {
        setSourceUrl(r.url);
        setStoreState('done');
      } else if (r.storeTaskId) {
        setStoreState('storing');
        startStorePoll(r.storeTaskId);
      } else {
        setStoreState('failed');
        setErr('后端未返回视频地址，请重试');
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : '解析失败，请检查链接');
    } finally {
      setResolving(false);
    }
  };

  const pickImages = async (files: FileList | null) => {
    if (!files || !files.length) return;
    setErr('');
    const room = MAX_REF - refImages.length;
    if (room <= 0) {
      setErr(`参考图片最多 ${MAX_REF} 张`);
      return;
    }
    setUploadingImage(true);
    try {
      const next: RefImage[] = [];
      for (const f of Array.from(files).slice(0, room)) {
        const r = await api.narrationUploadImage(f);
        if (r.url) next.push({ url: r.url, thumb: r.thumbUrl || r.url });
      }
      setRefImages((prev) => [...prev, ...next]);
      invalidateClassify();
    } catch (e) {
      setErr(e instanceof Error ? e.message : '图片上传失败');
    } finally {
      setUploadingImage(false);
    }
  };

  /**
   * [v292] 从人像库选好的形象并入参考图。
   *
   * <p>人像库的图已经在自有存储里，<b>不需要再走一次上传</b>，直接拼成 RefImage
   * （thumb 用同一地址：这些图本身只有几百 KB，没必要再生成缩略图）。
   * 顺序 = 用户在人像库里的勾选顺序，追加在已有参考图之后 —— 口播模板的
   * 「图片N」按这个下标生成，所以不能打乱已有顺序。
   */
  const addPortraits = (urls: string[]) => {
    setRefImages((prev) => {
      const have = new Set(prev.map((x) => x.url));
      const room = MAX_REF - prev.length;
      const add = urls.filter((u) => !have.has(u)).slice(0, Math.max(0, room));
      return add.length ? [...prev, ...add.map((u) => ({ url: u, thumb: u }))] : prev;
    });
    /* 参考图集合变了 → 上一次的分类结论立刻作废（否则类目会错位到别的图上） */
    invalidateClassify();
  };

  /** [v240] 下一步：把图片交给大模型分类。**不关弹窗**，按钮置灰转圈，结果回来后给用户确认。 */
  const doClassify = async () => {
    if (!refImages.length) {
      setErr('请先上传参考图片');
      return;
    }
    setErr('');
    setItems([]);
    setClassifying(true);
    setClassifyStep('识别中…');
    try {
      const r = await api.narrationClassify({
        refImages: refImages.map((x) => x.url),
        thumbImages: refImages.map((x) => x.thumb),
      });
      setClassifyId(r.taskId);
    } catch (e) {
      setClassifying(false);
      setClassifyStep('');
      setErr(e instanceof Error ? e.message : '识别提交失败');
    }
  };

  /* 分类轮询：done → 把结果落到 items（用户可改）；failed → 就地报错并允许重点「下一步」 */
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
          setItems(t.items ?? []);
        } else if (t.status === 'failed') {
          setClassifyId('');
          setClassifying(false);
          setClassifyStep('');
          setErr(t.error || '识别失败，请重试');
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

  /** 用户改类目/名称：只改本地，生成提示词时随请求带给后端 */
  const patchItem = (index: number, patch: Partial<NarrationClassifyItem>) => {
    setItems((prev) => prev.map((it) => (it.index === index ? { ...it, ...patch } : it)));
  };

  const submitPrompt = async () => {
    /* [v290] 已能预览、但文件还在后台往存储里传：后端此时拿不到可用地址，
       直接说清楚在等什么，别让用户点了没反应还以为卡死 */
    if (!sourceUrl && storeState === 'storing') {
      setErr('视频还在后台转存，稍等几秒再生成');
      return;
    }
    if (!sourceUrl && refImages.length === 0) {
      setErr('请先上传源视频或参考图片');
      return;
    }
    if (!items.length) {
      setErr('请先点「下一步」完成参考图识别');
      return;
    }
    setErr('');
    setSubmitting(true);
    try {
      const r = await api.narrationPrompt({
        /* [v245] 如实上报来源：链接解析出来的记 'link'，其余记 'upload' */
        sourceKind,
        sourceUrl,
        refImages: refImages.map((x) => x.url),
        segmentSeconds: segment,
        /* [v240] 把用户确认过的分类一起带过去（后端存库，生成时注入正文）
           [v242] 人物额外带年龄段：后端落人物资产要建「根角色 → 年龄段 → 主造型」三级树，
           没有年龄就只能建一行扁平记录（资产工作台打开是「还没建年龄段」的空页） */
        refKinds: items.map((it) => ({
          index: it.index,
          kind: it.kind,
          name: it.name,
          age: it.kind === 'character' ? (it.age || DEFAULT_AGE) : '',
        })),
      });
      setTaskId(r.taskId);
      /* [v239] 用户要求「点击生成提示词之后，右侧任务栏立马出现任务」：
         先同步插一条本地条目（0ms 可见），再静默拉一次真实数据
         （silent=true → 不弹「已刷新」toast，用户硬性否决反馈弹窗）。 */
      insertOptimisticNarrationTask({ taskId: r.taskId, segmentSeconds: segment });
      void refreshTasksNow(true);
      /* 需求 5：点完就关窗，后台跑；跑完由轮询自动重新打开 */
      onOpenChange(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : '提交失败');
    } finally {
      setSubmitting(false);
    }
  };

  const doCreate = async () => {
    if (!task) return;
    const name = projectName.trim();
    if (!name) {
      setErr('请填写项目名称');
      return;
    }
    setErr('');
    setCreating(true);
    try {
      const r = await api.narrationCommit({
        taskId: task.id,
        projectName: name,
        totalEpisodes: Math.max(1, episodes),
        styleId,
        aspectRatio,
        videoResolution: resolution,
        needScript,
      });
      resetAll();
      onOpenChange(false);
      /* 落库后任务卡会带上 projectId（可点击跳项目）→ 静默同步一次，不等下一轮轮询 */
      void refreshTasksNow(true);
      onCreated(r.projectId);
    } catch (e) {
      setErr(e instanceof Error ? e.message : '创建项目失败');
    } finally {
      setCreating(false);
    }
  };

  /* 裁剪工作台的数据源：只有源视频一段 */
  const trimVideos: WorkbenchVideo[] = sourceUrl
    ? [{ url: sourceUrl, label: sourceName || '源视频' }]
    : [];

  const title = step === 'input' ? '口播视频生成' : step === 'prompt' ? '提示词已生成' : '填写项目信息';

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          /* 生成中不许关成「丢失」：关窗只是收起来，任务照跑（轮询还在） */
          onOpenChange(o);
        }}
      >
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-3xl">
          {/* [v263c] 顶栏「当前视频功能 + 切换」——与「跳舞复刻」弹窗同一套形态，
              两个弹窗可以互相切换（用户：「你既然加了，那就都加切换」）。
              `-mx-6 -mt-6` 抵掉 DialogContent 默认 p-6 做整边出血；`pr-12` 给内置关闭 X 让位。 */}
          <div className="-mx-6 -mt-6 mb-1 flex items-center gap-3 border-b border-border px-4 py-3 pr-12">
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary/10">
              <Mic className="h-5 w-5 text-primary" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] leading-4 text-muted-foreground">当前视频功能</div>
              <div className="truncate text-base font-semibold leading-6">口播视频生成</div>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="shrink-0 rounded-full" data-testid="narration-switch">
                  切换 <ChevronDown className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuLabel className="text-xs text-muted-foreground">视频功能</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled className="gap-2">
                  <Mic className="h-4 w-4" /> 口播视频生成
                  <Badge variant="secondary" className="ml-auto text-[10px]">当前</Badge>
                </DropdownMenuItem>
                <DropdownMenuItem className="gap-2" onClick={() => onSwitchToDance?.()}>
                  <Clapperboard className="h-4 w-4" /> 跳舞复刻
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {/* 输入页时顶栏已经写了功能名 → 标题对读屏保留、视觉隐藏，避免同一个名字出现两次；
              提示词 / 项目信息两步的标题是**新的状态信息**，照常显示。 */}
          <DialogHeader className={step === 'input' ? 'sr-only' : undefined}>
            <DialogTitle className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              {title}
              {taskId && (
                <span className="ml-2 flex items-center gap-1.5 text-xs font-normal text-muted-foreground">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {task?.currentStep || '后台生成中…'}
                </span>
              )}
            </DialogTitle>
          </DialogHeader>

          {/* ============ ① 输入页 ============ */}
          {step === 'input' && (
            <div className="space-y-3.5">
              {/* [v245b] 视频源：左预览 + 右链接入口（用户要求「限制一个上传，视频源右边放一个链接入口，
                  下方有个解析视频按钮；参考图片放在视频源下方」+「解析完视频之后把视频放在左侧」）。
                  「裁剪」不再隐藏 —— 常驻、无源视频时置灰（置灰比消失更容易让用户知道有这个能力）。 */}
              <section className="rounded-xl border border-border/70 bg-muted/25 p-3">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <Film className="h-3.5 w-3.5 text-primary" />
                    视频源
                  </span>
                  {sourceUrl ? (
                    <span className="flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-[11px] text-success">
                      <Check className="h-3 w-3" />
                      已就绪
                    </span>
                  ) : previewUrl ? (
                    /* [v290] 已经能看，但文件还在往存储里传 —— 用状态本身表达，不弹任何提示 */
                    <span
                      data-testid="narration-store-pending"
                      className="flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary"
                    >
                      <Loader2 className="h-3 w-3 animate-spin" />
                      可预览 · 后台转存中
                    </span>
                  ) : (
                    <span className="text-[11px] text-muted-foreground">上传本地视频或粘贴链接</span>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
                  {/* 左：预览 + 操作 */}
                  <div className="space-y-2">
                    <div className="overflow-hidden rounded-lg border border-border bg-black shadow-sm">
                      {previewUrl || sourceUrl ? (
                        <video
                          data-testid="narration-source-video"
                          /* [v290] 转存没完成时先用 blob 预览地址，完成后自动切到正式 URL */
                          src={previewUrl || sourceUrl}
                          className="aspect-video w-full object-contain"
                          /* [v290] preview=auto 而不是 metadata：blob 在本地，让它直接解出首帧，
                             否则用户看到的是黑框，得手动点播放才算「看到视频」 */
                          preload="auto"
                          muted
                          controls
                        />
                      ) : (
                        <div className="flex aspect-video w-full flex-col items-center justify-center gap-1.5 text-muted-foreground">
                          {resolving
                            ? <Loader2 className="h-5 w-5 animate-spin text-primary" />
                            : <Film className="h-5 w-5 opacity-40" />}
                          <span className="text-[11px]">
                            {resolving
                              ? (previewPct >= 0 ? `正在下载视频 ${previewPct}%` : '正在解析链接…')
                              : '暂无源视频'}
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid="narration-upload-video"
                        disabled={uploadingVideo || resolving}
                        onClick={() => videoInputRef.current?.click()}
                      >
                        {uploadingVideo
                          ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          : <Film className="h-3.5 w-3.5" />}
                        {uploadingVideo ? '上传中…' : '上传视频'}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid="narration-trim-video"
                        disabled={!sourceUrl}
                        title={sourceUrl ? undefined : '请先上传或解析视频'}
                        onClick={() => setTrimOpen(true)}
                      >
                        <Scissors className="h-3.5 w-3.5" />
                        裁剪
                      </Button>
                      <input
                        ref={videoInputRef}
                        type="file"
                        accept="video/mp4,video/quicktime,video/x-msvideo,video/x-matroska,video/webm"
                        className="hidden"
                        onChange={(e) => {
                          void pickVideo(e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                      {sourceName && (
                        <span
                          className="min-w-0 flex-1 truncate rounded-md border border-border/60 bg-background px-2 py-1 text-[11px] text-muted-foreground"
                          title={sourceName}
                        >
                          {sourceName}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* 右：链接入口 + 解析视频 */}
                  <div className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background p-2.5">
                    <span className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                      <Link2 className="h-3.5 w-3.5" />
                      链接入口
                    </span>
                    <Input
                      id="narration-link"
                      data-testid="narration-link-input"
                      placeholder="粘贴抖音分享链接或文案"
                      className="h-9 bg-background text-xs"
                      value={linkInput}
                      disabled={resolving}
                      onChange={(e) => setLinkInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void doResolveLink();
                        }
                      }}
                    />
                    <Button
                      type="button"
                      size="sm"
                      className="h-9 w-full"
                      data-testid="narration-resolve-link"
                      disabled={resolving}
                      onClick={() => void doResolveLink()}
                    >
                      {resolving
                        ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        : <Link2 className="h-3.5 w-3.5" />}
                      {resolving ? '解析中…' : '解析视频'}
                    </Button>
                    <p className="mt-auto text-[11px] leading-4 text-muted-foreground">
                      解析成功后自动填入左侧，无需再上传
                    </p>
                  </div>
                </div>
              </section>

              {/* 参考图片：放在视频源下方（空态用整行虚线框，比孤零零一个小方块好看也好点） */}
              <section className="rounded-xl border border-border/70 bg-muted/25 p-3">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <ImagePlus className="h-3.5 w-3.5 text-primary" />
                    参考图片
                    {/* [v292] 人像库入口放在标题行：口播最常要的就是一张人脸特写，
                        放在「添加图片」旁边会让用户以为必须先上传本地文件 */}
                    <button
                      type="button"
                      data-testid="narration-pick-portrait"
                      onClick={() => setPortraitOpen(true)}
                      className="ml-1 flex items-center gap-1 rounded-full border border-primary/40 bg-primary/5 px-2 py-0.5 text-[11px] font-normal text-primary transition-colors hover:bg-primary/10"
                    >
                      <UserRound className="h-3 w-3" />
                      从人像库选
                    </button>
                  </span>
                  <span className="rounded-full border border-border/60 bg-background px-2 py-0.5 text-[11px] text-muted-foreground">
                    {refImages.length}/{MAX_REF}
                  </span>
                </div>

                {refImages.length === 0 ? (
                  <button
                    type="button"
                    data-testid="narration-add-image"
                    disabled={uploadingImage}
                    onClick={() => imageInputRef.current?.click()}
                    className="flex h-[92px] w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border bg-background/60 text-muted-foreground transition-colors hover:border-primary/50 hover:bg-primary/5 hover:text-primary disabled:opacity-50"
                  >
                    {uploadingImage
                      ? <Loader2 className="h-5 w-5 animate-spin" />
                      : <ImagePlus className="h-5 w-5" />}
                    <span className="text-[11px]">{uploadingImage ? '上传中…' : '添加参考图片'}</span>
                  </button>
                ) : (
                  <div className="grid grid-cols-4 gap-2 md:grid-cols-6">
                    {refImages.map((r, i) => (
                      <div key={`${r.url}-${i}`} className="group relative overflow-hidden rounded-lg border border-border bg-background">
                        <img src={r.thumb || r.url} alt={`图片${i + 1}`} className="aspect-square w-full object-cover" />
                        {/* 顺序编号：模板里的 {refList} 就是按这个顺序写「图片1、图片2…」 */}
                        <span className="absolute left-1 top-1 flex h-4 min-w-4 items-center justify-center rounded bg-primary/90 px-1 text-[10px] font-medium text-primary-foreground">
                          {i + 1}
                        </span>
                        <button
                          type="button"
                          aria-label="移除"
                          onClick={() => {
                            setRefImages((prev) => prev.filter((_, k) => k !== i));
                            /* 删图会打乱序号 → 上一次的分类结论必须作废，否则类目会错位到别的图上 */
                            invalidateClassify();
                          }}
                          className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/65 text-white opacity-0 transition-opacity group-hover:opacity-100"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    ))}
                    {refImages.length < MAX_REF && (
                      <button
                        type="button"
                        data-testid="narration-add-image"
                        disabled={uploadingImage}
                        onClick={() => imageInputRef.current?.click()}
                        className="flex aspect-square w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border bg-background/60 text-muted-foreground transition-colors hover:border-primary/50 hover:bg-primary/5 hover:text-primary disabled:opacity-50"
                      >
                        {uploadingImage ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
                        <span className="text-[10px]">添加</span>
                      </button>
                    )}
                  </div>
                )}
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    void pickImages(e.target.files);
                    e.target.value = '';
                  }}
                />
              </section>

              {/* 剪辑档位：压成一行「标签 + 分段按钮」，省一屏高度 */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/25 px-3 py-2.5">
                <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <Clock className="h-3.5 w-3.5 text-primary" />
                  生成视频时长
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {([15, 30] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      data-testid={`narration-segment-${s}`}
                      data-active={segment === s ? '1' : '0'}
                      onClick={() => setSegment(s)}
                      className={cn(
                        'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                        segment === s
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border bg-background text-muted-foreground hover:border-primary/60 hover:text-foreground',
                      )}
                    >
                      {s} 秒片段
                    </button>
                  ))}
                </div>
              </div>

              {err && (
                <p className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                  {err}
                </p>
              )}

              {/* [v240] 分类确认区：模型认出的类目 + 名称，用户可就地改；确认（= 点「生成提示词」）后才走原流程 */}
              {items.length > 0 && (
                <section className="space-y-2 rounded-xl border border-border/70 bg-muted/25 p-3" data-testid="narration-classify-result">
                  <div className="flex items-center gap-2">
                    <Label className="text-xs">识别结果 · 共 {items.length} 张</Label>
                    <span className="text-[11px] text-muted-foreground">不对就改，确认无误点右下角「生成提示词」</span>
                  </div>
                  <div className="max-h-[30vh] space-y-1.5 overflow-y-auto pr-1">
                    {items.map((it) => {
                      const low = (it.confidence ?? 0) < LOW_CONFIDENCE;
                      return (
                        <div key={it.index} className="flex items-center gap-2 rounded-md border border-border bg-background px-2 py-1.5">
                          <img
                            src={refImages[it.index - 1]?.thumb || refImages[it.index - 1]?.url}
                            alt={`图片${it.index}`}
                            className="h-9 w-9 shrink-0 rounded border border-border object-cover"
                          />
                          <span className="w-10 shrink-0 text-[11px] tabular-nums text-muted-foreground">图 {it.index}</span>
                          <select
                            data-testid={`narration-kind-${it.index}`}
                            value={it.kind}
                            onChange={(e) => patchItem(it.index, { kind: e.target.value })}
                            className="h-7 shrink-0 rounded-md border border-border bg-background px-1.5 text-xs text-foreground"
                          >
                            {KINDS.map((k) => (
                              <option key={k.v} value={k.v}>{k.label}</option>
                            ))}
                          </select>
                          {/* [v242] 只有「人物」要年龄段：落库时按它建「年龄段」节点（资产工作台三级树的中间层），
                              其它类目没有这个概念。
                              非人物行留等宽占位：否则人物行的名称输入框会比其它行短一截，
                              四行右边界参差不齐（实测 448 vs 370）。 */}
                          {it.kind === 'character' ? (
                            <select
                              data-testid={`narration-age-${it.index}`}
                              value={it.age || DEFAULT_AGE}
                              onChange={(e) => patchItem(it.index, { age: e.target.value })}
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
                            data-testid={`narration-name-${it.index}`}
                            value={it.name}
                            onChange={(e) => patchItem(it.index, { name: e.target.value })}
                            className="h-7 min-w-0 flex-1 text-xs"
                            placeholder="名称"
                          />
                          {/* [v242b] 不再显示置信度百分比 —— 真实模型每张都给 94%~98%，
                              用户原话「这个百分比数字是什么意思？」：它从不会给出低分值，
                              既提供不了信息、又占了一列宽度。只保留**真正有决策价值**的低置信提示：
                              模型拿不准时才出现「待确认」，hover 看它给的一句依据。 */}
                          {low ? (
                            <span
                              className="w-12 shrink-0 text-right text-[11px] text-warning"
                              title={it.evidence || undefined}
                              data-testid={`narration-lowconf-${it.index}`}
                            >
                              待确认
                            </span>
                          ) : (
                            /* 占位：保证每一行右侧宽度一致，否则名称输入框宽度会逐行抖动 */
                            <span className="w-12 shrink-0" aria-hidden />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              <DialogFooter className="gap-2">
                {items.length > 0 ? (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      data-testid="narration-reclassify"
                      disabled={classifying || submitting}
                      onClick={() => void doClassify()}
                    >
                      <RotateCcw className="mr-1.5 h-4 w-4" />
                      重新识别
                    </Button>
                    <Button
                      type="button"
                      data-testid="narration-generate"
                      /* [v290] 转存没完成时后端拿不到可用地址，先禁用；文案直接说明在等什么 */
                      disabled={submitting || uploadingVideo || uploadingImage || storeState === 'storing'}
                      title={storeState === 'storing' ? '视频还在后台转存，稍候几秒' : undefined}
                      onClick={() => void submitPrompt()}
                    >
                      {submitting || storeState === 'storing'
                        ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                        : <Sparkles className="mr-1.5 h-4 w-4" />}
                      {storeState === 'storing' ? '视频转存中…' : '生成提示词'}
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    data-testid="narration-classify"
                    /* 识别中「置灰 + 转圈」，且**不关弹窗**（用户明确要求） */
                    disabled={classifying || uploadingVideo || uploadingImage}
                    onClick={() => void doClassify()}
                  >
                    {classifying ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
                    {classifying ? (classifyStep || '识别中…') : '下一步'}
                  </Button>
                )}
              </DialogFooter>
            </div>
          )}

          {/* ============ ② 提示词结果 ============ */}
          {step === 'prompt' && task && (
            <div className="space-y-3">
              <div className="max-h-[58vh] overflow-y-auto whitespace-pre-wrap rounded-lg border border-border bg-muted/30 p-3 text-sm leading-relaxed">
                {task.resultPrompt}
              </div>
              <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                <span>共 {task.fragmentCount} 个片段 · {task.segmentSeconds}s 档</span>
                <span className="ml-auto">保存为项目后，每个片段生成一个分镜</span>
              </div>
              {err && <p className="text-xs text-destructive">{err}</p>}
              <DialogFooter>
                <Button type="button" data-testid="narration-next" onClick={() => setStep('project')}>
                  下一步
                </Button>
              </DialogFooter>
            </div>
          )}

          {/* ============ ③ 项目信息 ============ */}
          {step === 'project' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="narration-pname">项目名称</Label>
                  <Input
                    id="narration-pname"
                    data-testid="narration-project-name"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    placeholder="例如：口播带货 - 秋冬护手霜"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="narration-episodes">总集数</Label>
                  <Input
                    id="narration-episodes"
                    type="number"
                    min={1}
                    value={episodes}
                    onChange={(e) => setEpisodes(Math.max(1, Number(e.target.value) || 1))}
                  />
                </div>
              </div>

              {/* 风格 */}
              <div className="space-y-1.5">
                <Label>项目风格</Label>
                {styles.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">系统风格库暂无风格，创建后可在顶栏「视觉风格」中设置</p>
                ) : (
                  <div className="grid grid-cols-3 gap-2.5 md:grid-cols-4">
                    {styles.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setStyleId(s.id)}
                        title={s.definition || '（未填写风格定义）'}
                        className={cn(
                          'relative block aspect-[4/3] w-full overflow-hidden rounded-lg border-2 transition-all',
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
                            <Check className="h-2.5 w-2.5" />
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>画面比例</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {RATIOS.map((r) => (
                      <button
                        key={r}
                        type="button"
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

              {/* 是否需要剧本：默认「不需要」 */}
              <div className="space-y-1.5">
                <Label>是否需要剧本</Label>
                <div className="flex gap-2">
                  {[
                    { v: false, label: '不需要剧本' },
                    { v: true, label: '需要剧本' },
                  ].map((o) => (
                    <button
                      key={String(o.v)}
                      type="button"
                      data-testid={`narration-need-script-${o.v ? 'yes' : 'no'}`}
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
              </div>

              {err && <p className="text-xs text-destructive">{err}</p>}

              <DialogFooter className="gap-2">
                <Button type="button" variant="outline" onClick={() => setStep('prompt')} disabled={creating}>
                  上一步
                </Button>
                <Button type="button" data-testid="narration-create" disabled={creating} onClick={() => void doCreate()}>
                  {creating ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
                  创建项目
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* [v292] 人像库选择器：选好的图直接并入上方「参考图片」，
          剩余空位随当前已选数量传入（避免选完超上限才报错） */}
      <PortraitPickerDialog
        open={portraitOpen}
        onOpenChange={setPortraitOpen}
        max={Math.max(0, MAX_REF - refImages.length)}
        selectedUrls={refImages.map((x) => x.url)}
        title="从人像库选择形象"
        onConfirm={addPortraits}
      />

      {/* 裁剪工作台复用：接口全部换成 /narration/*（没有 projectId），
          选区上限跟随分段档位（15s 档最多 15s，30s 档最多 30s） */}
      <VideoTrimWorkbench
        open={trimOpen}
        onClose={() => setTrimOpen(false)}
        videos={trimVideos}
        initialUrl={sourceUrl}
        title="裁剪源视频"
        listLabel="当前源视频"
        minSec={1}
        maxSec={segment}
        timeline={api.narrationTimeline}
        trim={api.narrationTrim}
        onPick={(url) => {
          setSourceUrl(url);
          setSourceName('已裁剪片段');
          /* [v290] 裁剪产物本身就在自己存储里，必须把链接预览清掉，
             否则 {previewUrl || sourceUrl} 会一直显示原抖音视频，用户会以为裁剪没生效 */
          setPreview('');
          setPreviewPct(-1);
          setStoreState('done');
        }}
      />
    </>
  );
}
