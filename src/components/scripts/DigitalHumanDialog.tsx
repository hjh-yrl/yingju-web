/* [v293] 数字人口播弹窗：一张正脸照 + 一句台词 → 说这句话的短视频。
 *
 * 🔴 先理解一件事（否则会以为 UI 少了个「提示词」框）：
 *   火山 s2v（声音驱动）接口里**没有文本字段**。
 *   「说什么话」完全由音频决定，`prompt` 只控制动作/表情（微笑、轻微点头）。
 *   所以这里的「台词」框不是提示词 —— 点生成时后端先把它合成语音，再拿语音驱动口型。
 *   界面上看着是一个框，底层是「TTS → 形象创建 → 视频生成」三段调用。
 *
 * 约定（与项目其它弹窗一致）：
 *   · **无 toast / 无弹窗反馈**：失败一律内联红字，进度写在按钮和状态条上。
 *   · **试听与生成分开**：改台词往往要试好几句语气，试听只跑 TTS，
 *     不跑视频（视频按秒计费，这是成本控制的关键，不是产品上的锦上添花）。
 *   · **人像复用 PortraitPickerDialog**：那边已经有 3:4 人脸卡片、搜索、空库提示，
 *     没必要在这里重做一个挑图器（重复实现 = 两处口径漂移）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Play, Sparkles, Square, UserRound, Video, X } from 'lucide-react';
import { AssetPickerDialog } from '@/components/assets/AssetPickerDialog';
import { PortraitPickerDialog } from '@/components/assets/PortraitPickerDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { insertOptimisticDigitalHumanTask, refreshTasksNow } from '@/hooks/useTaskCenter';
import { api } from '@/services/api';
import type { DigitalHumanTask, DigitalHumanVoice } from '@/types';

type Props = {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /* [v296] 从右侧任务栏点进来时带的 `?dhTask=<id>`：打开弹窗并直接定位到这条任务。
     任务栏（UserLayout）与弹窗（DashboardPage）没有共同父级，状态传不过来，
     所以走 URL 参数 —— 顺带让「刷新后仍能恢复」自然成立。 */
  initialTaskId?: string;
  /* [v308] 从「形象换装」点「去口播」进来时预填的形象图。
     不预填的话用户刚换好一套行头，进来还得在人像库里再翻一次自己刚存的图。 */
  initialImageUrl?: string;
};

/** 轮询间隔：一次 15s 视频实测几十秒到几分钟，3 秒足够灵敏 */
const POLL_MS = 3000;

/** 状态 → 中文说明。与后端 DigitalHumanFlowService 的状态常量逐字对应 */
const STATUS_TEXT: Record<string, string> = {
  pending: '排队中',
  tts: '合成语音中',
  creating: '创建数字人形象中',
  generating: '生成视频中',
  done: '已完成',
  failed: '已失败',
  cancelled: '已取消',
};

/** 中间态集合：这些状态下才需要轮询 */
const RUNNING = new Set(['pending', 'tts', 'creating', 'generating']);

export function DigitalHumanDialog({ open, onOpenChange, initialTaskId, initialImageUrl }: Props) {
  /* ---- 形象 ---- */
  const [imageUrl, setImageUrl] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  /* [v297] 第二个来源：角色资产。
     OmniHuman 1.5 本来就是「单图出片」，没有训练/绑定形象的概念 ——
     那就没道理逼用户再去人像库找一张。项目里已有的角色造型图，本来就是同一张脸、同一个设定，
     直接选进来出片才是正常路径。
     为什么是两个独立弹窗而不是合并成一个「超级选择器」：
     PortraitPickerDialog 是扁平 3:4 网格 + 标签搜索，AssetPickerDialog 是角色→年龄段→造型三级树 + 我的/公共/全部，
     两者数据结构、筛选维度、空态文案全不同，硬合会让两边都变难用
     （v292 建 PortraitPickerDialog 时已经因为同样的理由拒绝复用过一次）。 */
  const [assetPickerOpen, setAssetPickerOpen] = useState(false);
  /** 当前形象的来源说明（选了角色资产时显示「谁·哪个造型」，避免只看一张图不知道是谁） */
  const [imageLabel, setImageLabel] = useState('');
  /* [v297] 是否来自角色资产。为什么要单独记：
     角色资产里的图绝大多数是**全身/多视图设定图**，而 OmniHuman 明确要求「单人、人脸占比大」——
     拿一张三人并排的设定图去驱动，出来的脸会糊、甚至认错主体。
     这个不能靠程序判断（没有面部检测），只能在选了这类图时给一行提示，别让用户白跑一次生成。 */
  const [imageFromAsset, setImageFromAsset] = useState(false);

  /* ---- 台词与音色 ---- */
  const [dialogue, setDialogue] = useState('');
  const [voiceType, setVoiceType] = useState('');
  const [prompt, setPrompt] = useState('');
  const [voices, setVoices] = useState<DigitalHumanVoice[]>([]);
  const [ttsReady, setTtsReady] = useState(true);
  const [ttsHint, setTtsHint] = useState('');

  /* ---- 试听 ---- */
  const [previewAudio, setPreviewAudio] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  /* ---- 任务 ---- */
  const [taskId, setTaskId] = useState('');
  const [task, setTask] = useState<DigitalHumanTask | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState('');

  /* 打开时拉音色 + 就绪状态：未配置 TTS 就不要让用户白填半天台词再报错 */
  useEffect(() => {
    if (!open) return;
    api.digitalHumanVoices()
      .then((r) => {
        const list = r.voices ?? [];
        setVoices(list);
        setTtsReady(r.ttsReady);
        setTtsHint(r.ttsHint ?? '');
        /* [v301] 默认选第一个**可用**的音色：列表里可能包含「训练中/训练失败」的复刻音色，
           选到它们点生成会被后端拒绝，用户还以为功能坏了 */
        const firstReady = list.find((v) => !v.status || v.status === 'ready');
        setVoiceType((prev) => prev || (firstReady?.voiceType ?? ''));
      })
      .catch(() => {
        setVoices([]);
        setTtsReady(false);
        setTtsHint('无法获取音色列表，请检查登录状态');
      });
  }, [open]);

  /* 轮询任务：关窗不停（任务在后端跑），done/failed 时把弹窗重新拉起来 */
  useEffect(() => {
    if (!taskId) return;
    let alive = true;
    const tick = async () => {
      try {
        const t = await api.digitalHumanTask(taskId);
        if (!alive) return;
        setTask(t);
        if (!RUNNING.has(t.status)) {
          setTaskId('');
          onOpenChange(true);
        }
      } catch {
        /* 单次网络抖动不打断，下一轮继续 */
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [taskId, onOpenChange]);

  /* [v296] 从任务栏点进来：直接定位到指定任务（轮询 effect 会接手拉状态）。
     ⚠️ 依赖里带 open：弹窗是常驻渲染的，外部只在「打开」这一刻才有意义；
     不加 open 会在关闭状态下也把 taskId 设上，于是后台白转轮询。 */
  useEffect(() => {
    if (!open || !initialTaskId) return;
    setTaskId(initialTaskId);
  }, [open, initialTaskId]);

  /* [v296] 关窗期间的兜底：组件常驻，轮询靠 taskId 驱动，done 时会自动把弹窗拉回来
     （见下面轮询 effect 的 onOpenChange(true)）——用户要求「生成完之后再弹窗打开」。 */

  /* [v296] 恢复任务时把形象/台词回填，让「再做一条」有基础值。
     只在当前为空时填，避免覆盖用户正在编辑的内容。 */
  useEffect(() => {
    if (!task) return;
    if (!imageUrl && task.imageUrl) setImageUrl(task.imageUrl);
    if (!dialogue && task.dialogue) setDialogue(task.dialogue);
  }, [task, imageUrl, dialogue]);

  /* [v308] 从「形象换装」点「去口播」进来：预填刚存的那张成品。
     🔴 用 ref 记「已经应用过哪一张」而不是「imageUrl 非空就跳过」：
       用户是明确点进来的，就是要用这张新图 —— 若因上一次已选过形象就跳过，
       他会以为自己刚存的形象没生效。同一张图重复打开弹窗不重复覆盖。 */
  const appliedInitialRef = useRef('');
  useEffect(() => {
    if (!open || !initialImageUrl) return;
    if (appliedInitialRef.current === initialImageUrl) return;
    appliedInitialRef.current = initialImageUrl;
    setImageUrl(initialImageUrl);
    setImageLabel('我的形象');
  }, [open, initialImageUrl]);

  const resetAll = useCallback(() => {
    /* [v295] 🔴 保留形象，只清「这一条」的输入。
       原先连 imageUrl 一起清掉，制造了一个没有报错、后端零日志的静默失败：
       用户点「再做一条」→ 形象被悄悄清空 → 重新填台词 → 按钮一直是灰的 →
       点下去不触发 onClick，后端连请求都收不到，用户只会觉得「点了没反应」。
       同一张脸连做多条是高频用法，形象不该属于「这一条」。 */
    setDialogue('');
    setPrompt('');
    setPreviewAudio('');
    setTask(null);
    setErr('');
  }, []);

  /** 试听：只跑 TTS，不碰视频 —— 视频按秒计费，试听不该烧那个钱 */
  const doPreview = async () => {
    if (!dialogue.trim()) {
      setErr('请先输入台词');
      return;
    }
    setErr('');
    setPreviewing(true);
    try {
      const r = await api.digitalHumanTts({ dialogue: dialogue.trim(), voiceType });
      if (!r.ok || !r.audioUrl) {
        setErr(r.reason || '语音合成失败');
        setPreviewAudio('');
        return;
      }
      setPreviewAudio(r.audioUrl);
      /* 拿到地址立即播一次：用户点「试听」就是要听到，不该再让他点一次播放 */
      window.setTimeout(() => {
        if (audioRef.current) {
          audioRef.current.currentTime = 0;
          void audioRef.current.play().catch(() => {
            /* 浏览器可能拦截自动播放，此时控件还在，用户可以手动点 */
          });
        }
      }, 60);
    } catch (e) {
      setErr(e instanceof Error ? e.message : '语音合成失败');
    } finally {
      setPreviewing(false);
    }
  };

  const doGenerate = async () => {
    if (!imageUrl) {
      setErr('请先选择形象');
      return;
    }
    if (!dialogue.trim()) {
      setErr('请先输入台词');
      return;
    }
    setErr('');
    setSubmitting(true);
    try {
      const r = await api.digitalHumanGenerate({
        imageUrl,
        dialogue: dialogue.trim(),
        voiceType,
        prompt: prompt.trim() || undefined,
        resolution: '1080',
      });
      setTask(r.task);
      setTaskId(r.task.id);
      /* [v296] 用户要求的交互：提交成功 → **弹窗立刻关闭**，进度交给右侧任务栏。
         为什么不留在弹窗里看进度：一次 15s 视频要几十秒到几分钟，
         把用户按在一个只能干等的弹窗里是浪费；任务栏本来就是他看进度的地方。
         生成完成后由轮询 effect 的 onOpenChange(true) 自动把弹窗拉回来。
         ⚠️ 顺序不能反：先把任务插进任务栏，再关窗 —— 否则中间有几十毫秒
            弹窗没了、栏里也还没出现，用户体感就是「点了什么都没发生」。 */
      insertOptimisticDigitalHumanTask({ taskId: r.task.id });
      void refreshTasksNow(true);
      onOpenChange(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : '提交失败');
    } finally {
      setSubmitting(false);
    }
  };

  const canSubmit = !!imageUrl && !!dialogue.trim() && ttsReady && !submitting && !taskId;
  const busy = !!taskId;

  /* [v295] 按钮灰着时必须说清差什么。
     disabled 的按钮不触发 onClick —— 点了既没有请求、也没有任何反馈，
     后台日志干净得像什么都没发生，是这类「点了没反应」最难查的一种。
     只报第一个缺失项，不堆清单（项目约定：文案极简）。 */
  const blockHint = !imageUrl ? '还差一步：先选形象'
    : !dialogue.trim() ? '还差一步：输入台词'
      : !ttsReady ? '语音合成未就绪，暂时无法生成'
        : '';

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-3xl" data-testid="dh-dialog">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UserRound className="h-4 w-4 text-primary" />
              数字人口播
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-3.5">
            {/* ---- 顶层：形象 + 台词（左右分栏，形象占小半边） ---- */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,200px)_minmax(0,1fr)]">
              {/* 左：形象 */}
              <section className="rounded-xl border border-border/70 bg-muted/25 p-3">
                {/* [v297] 已选图时才在顶部放「换图」入口；未选时入口在下面的空态框里，
                    避免同一屏出现两组一模一样的按钮。 */}
                {imageUrl && (
                  <div className="mb-2 flex items-center justify-between gap-1">
                    <span className="shrink-0 text-xs font-medium text-foreground">形象</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        data-testid="dh-pick-portrait"
                        onClick={() => setPickerOpen(true)}
                        className="rounded-full border border-primary/40 bg-primary/5 px-2 py-0.5 text-[11px] text-primary transition-colors hover:bg-primary/10"
                      >
                        人像库
                      </button>
                      <button
                        type="button"
                        data-testid="dh-pick-asset"
                        onClick={() => setAssetPickerOpen(true)}
                        className="rounded-full border border-primary/40 bg-primary/5 px-2 py-0.5 text-[11px] text-primary transition-colors hover:bg-primary/10"
                      >
                        角色资产
                      </button>
                    </div>
                  </div>
                )}
                {imageUrl ? (
                  <div className="relative overflow-hidden rounded-lg border border-border bg-background">
                    {/* 3:4 竖版：与 s2v 要求的人脸特写比例一致 */}
                    <img
                      src={imageUrl}
                      alt="已选形象"
                      data-testid="dh-portrait-preview"
                      className="aspect-[3/4] w-full object-cover"
                    />
                    {/* [v298] 右上角悬浮「移除形象」。
                        之前选了图只能**再选另一张**才能换，想回到「没选」的状态没有任何入口 ——
                        用户原话「选择了之后没办法取消掉了」。
                        常显而不是 hover 才出现：这是唯一的撤销入口，藏起来等于没有
                        （移动端根本没有 hover）。半透明黑底保证在任何底图上都看得见。 */}
                    <button
                      type="button"
                      data-testid="dh-clear-image"
                      onClick={() => {
                        setImageUrl('');
                        setImageLabel('');
                        setImageFromAsset(false);
                        /* 形象换了/没了，上一次的产物不再对应当前输入 —— 一起清掉，避免看成新结果 */
                        setTask(null);
                        setErr('');
                      }}
                      title="移除形象"
                      aria-label="移除形象"
                      className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-white/25 bg-black/55 text-white shadow-sm backdrop-blur-[2px] transition-colors hover:bg-destructive hover:border-destructive"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  /* [v297] 空态直接给两个来源：用户第一次进来就知道「角色资产里的图也能用」，
                     而不是必须先点开人像库、发现找不到人、再退出去找别的入口。 */
                  <div className="flex aspect-[3/4] w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-background/60">
                    <UserRound className="h-5 w-5 text-muted-foreground/50" />
                    <span className="text-[11px] text-muted-foreground">选一张正脸照</span>
                    <div className="flex w-full flex-col gap-1 px-2.5">
                      <button
                        type="button"
                        data-testid="dh-pick-portrait-empty"
                        onClick={() => setPickerOpen(true)}
                        className="rounded-md border border-border bg-background py-1 text-[11px] text-foreground transition-colors hover:border-primary/50 hover:text-primary"
                      >
                        人像库
                      </button>
                      <button
                        type="button"
                        data-testid="dh-pick-asset-empty"
                        onClick={() => setAssetPickerOpen(true)}
                        className="rounded-md border border-primary/40 bg-primary/5 py-1 text-[11px] text-primary transition-colors hover:bg-primary/10"
                      >
                        角色资产
                      </button>
                    </div>
                  </div>
                )}
                <p
                  data-testid="dh-image-source"
                  className="mt-2 text-[11px] leading-4 text-muted-foreground"
                >
                  {imageLabel || '正面、清晰、单人'}
                </p>
                {imageFromAsset && (
                  <p className="text-[11px] leading-4 text-warning">
                    角色图多为全身设定图，脸部占比越大出片越自然
                  </p>
                )}
              </section>

              {/* 右：台词（本功能的主角） */}
              <section className="flex flex-col rounded-xl border border-border/70 bg-muted/25 p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-medium text-foreground">台词 · 数字人要说的话</span>
                  <span className="text-[11px] tabular-nums text-muted-foreground">
                    {dialogue.length}/2000
                  </span>
                </div>
                <Textarea
                  data-testid="dh-dialogue"
                  value={dialogue}
                  onChange={(e) => setDialogue(e.target.value.slice(0, 2000))}
                  placeholder="输入让数字人说的话，例如：大家好，今天给大家推荐一款很好用的护手霜。"
                  className="min-h-[104px] flex-1 resize-none bg-background text-sm leading-relaxed"
                />

                {/* 音色 + 试听：放同一行，试听紧贴音色（改音色就想听效果） */}
                <div className="mt-2 flex items-center gap-2">
                  <select
                    data-testid="dh-voice"
                    value={voiceType}
                    onChange={(e) => {
                      setVoiceType(e.target.value);
                      /* 换了音色，之前那段试听就不再对应当前选择了 —— 清掉避免误以为生效 */
                      setPreviewAudio('');
                    }}
                    className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                  >
                    {voices.map((v) => (
                      /* [v301] 训练中/失败的音色照样列出但禁用：直接隐藏会让用户以为
                         「我刚传的那个音色不见了」 */
                      <option
                        key={v.voiceType}
                        value={v.voiceType}
                        disabled={!!v.status && v.status !== 'ready'}
                      >
                        {v.label}
                        {v.status === 'training' ? '（训练中）' : ''}
                        {v.status === 'failed' ? '（训练失败）' : ''}
                        {v.source === 'cloned' ? ' · 我的复刻' : ''}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    data-testid="dh-preview"
                    disabled={previewing || !dialogue.trim() || !ttsReady}
                    onClick={() => void doPreview()}
                  >
                    {previewing
                      ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      : <Play className="mr-1.5 h-3.5 w-3.5" />}
                    {previewing ? '合成中' : '试听'}
                  </Button>
                </div>

                {/* 试听结果：有音频就直接给播放器（不用再点一次「播放」） */}
                {previewAudio && (
                  <audio
                    ref={audioRef}
                    data-testid="dh-preview-audio"
                    src={previewAudio}
                    controls
                    className="mt-2 h-8 w-full"
                  />
                )}
              </section>
            </div>

            {/* ---- 动作提示（可选，写在折叠下方避免干扰主流程） ---- */}
            <div className="rounded-xl border border-border/70 bg-muted/25 px-3 py-2.5">
              <div className="flex items-center gap-2">
                <Label htmlFor="dh-prompt" className="shrink-0 text-xs text-muted-foreground">
                  动作表情（可选）
                </Label>
                <Input
                  id="dh-prompt"
                  data-testid="dh-prompt"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="例如：微笑、轻微点头"
                  className="h-8 bg-background text-xs"
                />
              </div>
              {/* 这行文案是为了消除「为什么没有提示词控制台词」的疑惑 */}
              <p className="mt-1.5 text-[11px] leading-4 text-muted-foreground">
                这里只控制表情动作，<span className="text-foreground">说什么话由上面的台词决定</span>
              </p>
            </div>

            {/* ---- TTS 未就绪：直接说清楚，别让用户点了才失败 ---- */}
            {!ttsReady && (
              <p
                data-testid="dh-tts-missing"
                className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning"
              >
                {ttsHint || '未配置语音合成，暂时无法生成'}
              </p>
            )}

            {err && (
              <p
                data-testid="dh-error"
                className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive"
              >
                {err}
              </p>
            )}

            {/* ---- 任务进度 / 结果：状态写在界面上，不弹任何提示 ---- */}
            {task && (
              <section
                data-testid="dh-task"
                data-status={task.status}
                className={cn(
                  'rounded-xl border px-3 py-2.5',
                  task.status === 'done' ? 'border-success/30 bg-success/5'
                    : task.status === 'failed' ? 'border-destructive/25 bg-destructive/5'
                      : 'border-primary/25 bg-primary/5',
                )}
              >
                <div className="flex items-center gap-2 text-xs">
                  {RUNNING.has(task.status)
                    ? <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                    : task.status === 'done'
                      ? <Sparkles className="h-3.5 w-3.5 text-success" />
                      : <Square className="h-3.5 w-3.5 text-destructive" />}
                  <span className="font-medium" data-testid="dh-task-status">
                    {STATUS_TEXT[task.status] ?? task.status}
                  </span>
                  {RUNNING.has(task.status) && task.currentStep && (
                    <span className="text-muted-foreground">· {task.currentStep}</span>
                  )}
                  {task.status === 'failed' && task.creditsRefunded > 0 && (
                    <span className="ml-auto text-muted-foreground">
                      已退还 {task.creditsRefunded} 积分
                    </span>
                  )}
                </div>

                {task.error && (
                  <p className="mt-1.5 text-[11px] leading-4 text-destructive">{task.error}</p>
                )}

                {task.videoUrl && (
                  <video
                    data-testid="dh-video"
                    src={task.videoUrl}
                    controls
                    className="mt-2 max-h-[42vh] w-full rounded-lg border border-border bg-black"
                  />
                )}

                {RUNNING.has(task.status) && (
                  <p className="mt-1.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Video className="h-3 w-3" />
                    可以关掉窗口，生成完会自动弹回来
                  </p>
                )}
              </section>
            )}

            <DialogFooter className="gap-2">
              {task && !RUNNING.has(task.status) ? (
                /* 终态：给「再做一条」，并把上一条结果留在屏幕上供查看 */
                <Button
                  type="button"
                  data-testid="dh-again"
                  onClick={() => {
                    resetAll();
                  }}
                >
                  再做一条
                </Button>
              ) : (
                <>
                  <span
                    className="mr-auto text-[11px] text-muted-foreground"
                    data-testid="dh-block-hint"
                  >
                    {busy ? '' : (blockHint || '生成消耗 300 积分，失败全额退还')}
                  </span>
                  <Button
                    type="button"
                    data-testid="dh-generate"
                    disabled={!canSubmit}
                    onClick={() => void doGenerate()}
                  >
                    {submitting || busy
                      ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      : <Sparkles className="mr-1.5 h-4 w-4" />}
                    {busy ? '生成中…' : '生成数字人视频'}
                  </Button>
                </>
              )}
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>

      {/* 人像库选择器：单选（数字人只需要一张正脸），选完立即填进预览 */}
      <PortraitPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        max={1}
        selectedUrls={imageUrl ? [imageUrl] : []}
        title="选择数字人形象"
        onConfirm={(urls, picked) => {
          if (urls.length) {
            const url = urls[urls.length - 1];
            setImageUrl(url);
            setImageLabel('来自人像库');
            setImageFromAsset(false);
            /* [v303] 这个形象绑过音色就自动带出来 ——
               「形象可以绑定音色，当选择形象时自动选择绑定的音色」。
               只在**真的绑了**的时候才改：没绑就保留用户当前选的，
               否则每次换形象都会把他手动挑的音色冲掉。 */
            const bound = picked.find((p) => p.imageUrl === url)?.voiceType;
            if (bound) {
              setVoiceType(bound);
              /* 音色换了，上一段试听就不再对应当前选择，清掉免得误以为生效 */
              setPreviewAudio('');
            }
            /* 换了形象，上一次的产物不再对应当前输入 —— 清掉避免看成新结果 */
            setTask(null);
            setErr('');
          }
        }}
      />

      {/* [v297] 角色资产选择器：角色 → 年龄段 → 造型 三级树，只给「已批准的图」（后端挑好的）。
          单选：数字人只要一张脸。选完把角色·造型名记下来显示在预览下方 ——
          光看一张小图，用户分不清选的是哪个角色的哪个造型。 */}
      <AssetPickerDialog
        open={assetPickerOpen}
        onOpenChange={setAssetPickerOpen}
        kind="人物"
        multiple={false}
        title="从角色资产选择形象"
        onConfirm={(assets) => {
          const a = assets[assets.length - 1];
          if (!a?.imageUrl) return;
          setImageUrl(a.imageUrl);
          /* [v297] 造型名与角色名相同时（数据里很常见，比如角色「林深」的主造型也叫「林深」），
             AssetPickerDialog 给的 name 是「林深·林深」→ 显示出来像 bug。
             这里按「去重后的段」拼，不做字符串特判，任何重复段都能收掉。 */
          const tidy = a.name.split('·').map((s) => s.trim())
            .filter((s, i, arr) => s && arr.indexOf(s) === i).join('·');
          setImageLabel(`来自角色资产 · ${tidy || a.name}`);
          setImageFromAsset(true);
          setTask(null);
          setErr('');
        }}
      />
    </>
  );
}
