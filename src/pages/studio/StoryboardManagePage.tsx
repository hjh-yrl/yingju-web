/* v43 变更：①「制作」按钮改为跳转视频工作台并自动定位分镜；②分镜生成弹窗接入上游429友好提示+渠道繁忙橙色条 */
/* v41(任务1/2/3): 分镜管理页按截图整体重做（深色/紫调）
   - 左侧栏: 剧集下拉 + 添加剧集入口 + 搜索(剧集/场景/分镜) + 集→场景SC→分镜SB 三级树（选中 #6366F1 紫高亮）
   - 顶部操作区: 选中场景/分镜时显示「SC01:小路」+ 重命名；按钮组「场景添加/视频复刻/分镜生成/编辑/删除」
   - 右侧详情区双卡片: 左=视频预览(SB号+刷新/播放器/暂无视频占位/内容摘要/制作+删除)，右=分镜详情(标题+调度状态链接/对白/角色表[角色/起始状态/终止状态]等宽列)
   - 任务2: 添加分镜弹窗（名称/序号/提示词/起始&终止角色状态/镜头时长默认2.0 → POST /shots）
   - 任务3: 分镜生成弹窗（红色警告条+必勾确认+剧集/分镜/镜头参数+LLM模型+提示词 → POST /shots/generate）
   - 保留: 分镜级视频轮询、编辑弹窗（复用旧表单）、批量重生成逻辑简化为按需
   视觉: 卡片 #1A1B23/#2A2B35 渐层(以主题 token 实现 dark 下深色渐层) / 主 #6366F1 / 危险 #EF4444 / 成功 #10B981 / 圆角 8px */

import {
  ArrowLeft, Camera, ChevronRight, ChevronsDownUp, ChevronsUpDown, Clapperboard, Film, Loader2, Monitor, Pencil, Plus,
  RefreshCw, Search, Sparkles, Trash2, Video as VideoIcon,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ChannelBusyBanner } from '@/components/common/ChannelBusyBanner';
/* [v258] 按钮内积分消耗标签（口径见 CostTag.tsx 顶部注释） */
import { CREDIT_APPROX, CREDIT_UNIT, CostTag, videoUnit } from '@/components/common/CostTag';
import { readGlobalChatModel } from '@/components/common/GlobalModelSelect';
import { VersionHistoryButton } from '@/components/common/VersionHistoryButton';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useApp } from '@/contexts/AppContext';
import { handleGenerateError, isAbortError } from '@/lib/apiError';
import { cn } from '@/lib/utils';
import { ApiError, api } from '@/services/api';
import { insertOptimisticScriptTask, refreshTasksNow } from '@/hooks/useTaskCenter';
import { ASPECT_CLASS, VIDEO_RESOLUTIONS } from '@/services/constants';
import type { CatalogModel, DurationEstimate, Episode, Scene, Shot } from '@/types';
import { ShotMakePanel } from './ShotMakePanel';

/* [v236b] 原来这里写死 9 项（与配音节点/成片工作台的 6 项完全不同，且其中
   御姐女声/青年女声/中年男声/中年女声/低沉男声/温柔男声 在后端 VOICE_MAP 里根本没有映射
   —— 选了会被原样透传给 MiniMax 或回落默认音色）。
   现统一读后台「系统音色库」。 */
const SHOT_SIZES = ['大远景', '远景', '全景', '中景', '中近景', '近景', '特写', '大特写', '逆光'];
const MOVEMENTS = ['固定', '推近', '拉远', '摇镜', '跟拍', '环绕', '手持', '航拍'];
const STATUS_LABEL: Record<string, string> = { pending: '待生成', rendering: '生成中', generating: '生成中', done: '已完成', failed: '失败' };
/* v41(任务3): 对白语速选项 */
const SPEED_OPTIONS = [
  { value: '0.75', label: '极慢 0.75x' }, { value: '1', label: '慢 1.0x' }, { value: '1.25', label: '静快 1.25x' },
  { value: '1.5', label: '快 1.5x' }, { value: '2', label: '极快 2.0x' },
];
const COUNT_OPTIONS = [
  { value: '0', label: '自动（按每幕对白字数分配）' },
  { value: '4', label: '4 个' }, { value: '6', label: '6 个' },
  { value: '8', label: '8 个' }, { value: '10', label: '10 个' },
  { value: '12', label: '12 个' }, { value: '15', label: '15 个' },
  { value: '-1', label: '自定义' },
];
/* [V10] 一键生成的默认视频参数（用户指定：视频模型 seedance2.0-mini、分辨率 480P）。
   模型 code 取模型目录中的实际值，避免用展示名提交导致后端找不到模型。
   480P 同时把视频单价系数从 1.0 降到 0.6（180 积分/条 vs 300），更省积分。 */
const ONE_CLICK_VIDEO_MODEL = 'doubao-seedance-2-0-mini-260615';
const ONE_CLICK_RESOLUTION = '480P';

/* [V11] 一键生成的「终点阶段」选项：用户可截断流程，只跑到需要的步骤。
   例：只要分镜脚本 + 分镜镜头 → 选「分镜镜头生成」，不生成视频（省 180 积分/条）。
   [V11-②] 新增「组装成片」终点（默认选项）：视频跑完后自动合成一条成片记录。
   [V13] 末项文案去掉「全流程 +」前缀 —— 用户要求直接叫「组装成片」，
        与起点下拉的「从组装成片开始」措辞对齐。 */
const OC_LAST_STAGES = [
  { value: 'storyboard', label: '仅分镜脚本', desc: '只生成分镜，不做镜头/资产/提示词/视频' },
  { value: 'lens', label: '分镜脚本 + 分镜镜头', desc: '生成分镜及其镜头，不生成视频' },
  { value: 'asset', label: '加到「自动匹配资产」', desc: '额外匹配参考图并写入分镜' },
  { value: 'prompt', label: '加到「提示词提取」', desc: '额外提取视频提示词，不生成视频' },
  { value: 'video', label: '到视频生成为止', desc: '生成完所有分镜视频即结束，不组装成片' },
  { value: 'compose', label: '组装成片', desc: '前面全跑，视频跑完后自动合成一条成片（默认）' },
] as const;

/* [V12-问题1] 一键生成的「起点阶段」选项：用户可以跳过已经做完的步骤，从中间某步开始跑。
   典型场景（用户原话）：「我已经生成好分镜和分镜镜头了，我想一键自动匹配资产和生成提示词提取和视频生成到合成」
   → 起点选「自动匹配资产」即可，分镜/镜头两步会被完整跳过（不重复调 LLM、不白扣钱）。
   [V13] 新增「从组装成片开始」：该集视频全部出片后，只想按当前时间线重拼一次成片
        （不动分镜/不重跑视频、不重复扣 180 积分/条）。
   [v246] 六个起点**一律可选、不再按已有数据置灰**；
        前置条件只在后端 create() 校验并报错，前端只展示统计数据。 */
const OC_START_STAGES = [
  { value: 'storyboard', label: '从分镜生成开始', desc: '全流程，会重新生成分镜（默认）' },
  { value: 'lens', label: '从分镜镜头开始', desc: '跳过分镜生成，直接为已有分镜补镜头' },
  { value: 'asset', label: '从自动匹配资产开始', desc: '跳过分镜 + 镜头，直接匹配参考图' },
  { value: 'prompt', label: '从提示词提取开始', desc: '跳过分镜/镜头/资产，直接提提示词' },
  { value: 'video', label: '从视频生成开始', desc: '跳过分镜/镜头/资产/提示词，直接用已有提示词提交视频' },
  { value: 'compose', label: '从组装成片开始', desc: '用该集已出片的视频直接合成成片，不重跑前面步骤' },
] as const;

/* [V11] 阶段顺序（与后端 PipelineService.STAGE_ORDER 同源）：用下标比较判断「某步骤是否会执行」，
   避免写一串 `=== 'asset' || === 'prompt' || ...` 在新增终点后漏改。
   ⚠️ 显式标注 string[] —— 若写成 `as const`，indexOf 入参会被收窄成字面量联合，
   ocLastStage（string）传进去直接编译报错。 */
const STAGE_ORDER_UI: readonly string[] = ['storyboard', 'lens', 'asset', 'prompt', 'video', 'compose'];
/** 终点 last 是否已达到或越过 from（即 from 这一步会不会执行） */
const stageReaches = (last: string, from: string) => STAGE_ORDER_UI.indexOf(last) >= STAGE_ORDER_UI.indexOf(from);
/** [V13] 起点 start 是否不晚于 upTo（即 upTo 这一步仍会执行）。
    与 stageReaches 互补：终点判断用 reaches，起点判断用 within，
    这样「起点=组装成片」时「生成视频」等前置步骤才不会被误列进执行清单。 */
const stageWithin = (start: string, upTo: string) => STAGE_ORDER_UI.indexOf(start) <= STAGE_ORDER_UI.indexOf(upTo);

const statusBadge = (s: string) =>
  s === 'done' ? 'bg-success/10 text-success border-success/40'
    : s === 'failed' ? 'bg-destructive/10 text-destructive border-destructive/40'
      : s === 'rendering' || s === 'generating' ? 'bg-accent/10 text-accent border-accent/40'
        : 'bg-muted text-muted-foreground border-border';

interface ShotEditForm {
  shotSize: string; cameraMovement: string; visualDescription: string; motionDescription: string;
  cameraMovementDescription: string; characterAction: string; originalDialogue: string;
  promptImage: string; promptVideo: string; dialogue: string; subtitleText: string;
  /* [v236c] 已移除 ttsVoice / ttsSpeed：分镜上再设一遍 TTS 音色与语速是重复配置，
     配音音色统一在成片工作台的配音面板里选一次即可。后端 shots.tts_voice/tts_speed 列保留（配音链仍在读）。 */
  durationSec: string;
  /* [v271] skill 库的 5 个维度。没装 skill 时是空串，界面上留空即可（不伪造默认值）。 */
  composition: string; lightingTone: string; comicEffect: string; transition: string; remark: string;
}

const shotToForm = (s: Shot): ShotEditForm => ({
  shotSize: s.shotSize ?? '', cameraMovement: s.cameraMovement ?? '',
  visualDescription: s.visualDescription ?? '', motionDescription: s.motionDescription ?? '',
  cameraMovementDescription: s.cameraMovementDescription ?? '', characterAction: s.characterAction ?? '',
  originalDialogue: s.originalDialogue ?? '', promptImage: s.promptImage ?? '', promptVideo: s.promptVideo ?? '',
  dialogue: s.dialogue ?? '', subtitleText: s.subtitleText ?? '',
  durationSec: String(s.durationSec ?? 2),
  composition: s.composition ?? '', lightingTone: s.lightingTone ?? '',
  comicEffect: s.comicEffect ?? '', transition: s.transition ?? '', remark: s.remark ?? '',
});

/* v41(任务2): 添加分镜弹窗表单 */
interface AddShotForm {
  title: string; shotNo: string; prompt: string; startCharacterState: string; endCharacterState: string; durationSec: string;
}
/* v41(任务3): 分镜生成弹窗表单
   [v139] 时长三层语义：targetDuration=剧集总时长；shotAvg/shotMax=每个分镜时长；
   lensAvg/lensMax=每个镜头(lens)时长。旧 sceneTarget/sceneMax（幕时长）已废弃移除。 */
interface GenShotsForm {
  targetDuration: string; dialogueSpeed: string;
  shotAvgDuration: string; shotMaxDuration: string;
  lensAvgDuration: string; lensMaxDuration: string;
  shotCountLimit: string; customShotCount: string;
  model: string; prompt: string;
}

export const StoryboardManagePage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { projects, currentUser, applyBalance, updateProject } = useApp();
  const project = projects.find((p) => p.id === id);

  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [shots, setShots] = useState<Shot[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState<string | null>(null);

  /* 树选中态（剧集下拉 + 场景/分镜选中） */
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string | null>(null);
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [selectedShotId, setSelectedShotId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  /* [v175-需求1] 分镜导航「展开全部分镜 / 收缩全部分镜」三态：
     'selection'（默认）= 只铺当前选中场景的分镜；'all' = 所有场景都铺；
     'none' = 全部收起（只留 集→幕 两层）。点场景时若处于 'none' 则自动回到 'selection'。 */
  const [shotsMode, setShotsMode] = useState<'selection' | 'all' | 'none'>('selection');
  /* [v177-复] 单场景展开 override：在三态默认行为之上，用户点 SC 行左侧 chevron 单独控制某个场景的铺出。
     key = sceneId，value = 该场景是否铺出分镜。键存在即覆盖默认（不受 shotsMode / selectedSceneId 影响），
     未设置时退回三态默认。这样 all 模式下也能把单个 SC 收起来（之前是 no-op）。 */
  const [sceneShotsOverride, setSceneShotsOverride] = useState<Record<string, boolean>>({});

  /* 编辑弹窗（复用旧表单） */
  const [editShot, setEditShot] = useState<Shot | null>(null);
  const [editForm, setEditForm] = useState<ShotEditForm | null>(null);
  const [saving, setSaving] = useState(false);

  /* v41(任务2): 添加分镜弹窗 */
  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState<AddShotForm>({ title: '', shotNo: '', prompt: '', startCharacterState: '', endCharacterState: '', durationSec: '2' });
  const [adding, setAdding] = useState(false);

  /* v41(任务3): 分镜生成弹窗 */
  const [genOpen, setGenOpen] = useState(false);
  /* [v273] 「本集大概多长」估算。后端纯算术、不扣费、不落库。
     用途：在点生成**之前**就把「剧本内容量 vs 剧集设定时长」的偏差摊开 ——
     实测一集 66 句对白按 1.25x 读完要 240 秒，而 targetDuration 默认只填了 60 秒，
     这类矛盾以前要等成片做出来才会被发现。 */
  const [durEst, setDurEst] = useState<DurationEstimate | null>(null);
  const [genForm, setGenForm] = useState<GenShotsForm>({
    /* [v193-需求2] 分镜「最大时长」默认值 30 → 18 秒（与后端 ShotGenService 默认值同步）。
       口径：shotAvg=每个分镜目标时长，shotMax=每个分镜上限；30 秒的上限会让 LLM
       倾向把单镜写得很长，18 秒更贴合短剧节奏。 */
    targetDuration: '60', dialogueSpeed: '1.25',
    shotAvgDuration: '15', shotMaxDuration: '18',
    lensAvgDuration: '2', lensMaxDuration: '5',
    shotCountLimit: '0', customShotCount: '', model: '', prompt: '',
  });
  const [genAck, setGenAck] = useState(false);
  const [genRunning, setGenRunning] = useState(false);
  /* [后台执行] 生成分镜时登记任务并关弹窗后台跑（任务中心可看进度） */
  const [genBackground, setGenBackground] = useState(false);
  /* [V10] 一键生成：分镜 → 镜头 → 资产 → 提示词 → 视频，后端后台跑，可在任务中心暂停/继续 */
  const [pipelineRunning, setPipelineRunning] = useState(false);
  const [oneClickOpen, setOneClickOpen] = useState(false);
  /* [v156-问题2] 一键生成独立参数表单：用户点「一键生成」后可确认/修改分镜生成参数，
     不再静默复用「分镜生成」弹窗的表单（此前用户看不到实际会用什么模型/时长/数量就跑了）。 */
  const [ocForm, setOcForm] = useState<GenShotsForm>({
    /* [v193-需求2] 同 genForm：一键生成的分镜最大时长默认也改为 18 秒 */
    targetDuration: '60', dialogueSpeed: '1.25',
    shotAvgDuration: '15', shotMaxDuration: '18',
    lensAvgDuration: '2', lensMaxDuration: '5',
    shotCountLimit: '0', customShotCount: '', model: '', prompt: '',
  });
  /* [v156-问题2] 一键生成的视频模型 / 分辨率（在弹窗内可选，默认 seedance2.0-mini + 480P） */
  const [ocVideoModel, setOcVideoModel] = useState<string>(ONE_CLICK_VIDEO_MODEL);
  const [ocResolution, setOcResolution] = useState<string>(ONE_CLICK_RESOLUTION);
  /* [v156-问题2] 一键生成用的视频模型列表（弹窗内选择） */
  const [videoModels, setVideoModels] = useState<CatalogModel[]>([]);
  /* [V11] 终点阶段：跑到该阶段结束就收尾（默认 compose=组装成片，前面全跑） */
  const [ocLastStage, setOcLastStage] = useState<string>('compose');
  /* [V12-问题1] 起点阶段：从哪一步开始跑（默认 storyboard=全流程）。
     用户已生成好分镜/镜头时可选 asset/prompt/video，跳过前面的步骤不重复扣费。
     [V13] 新增 compose=只重新组装成片。 */
  const [ocStartStage, setOcStartStage] = useState<string>('storyboard');
  /* [V12-问题1] 该集现有分镜/镜头/提示词统计（用于禁用前置条件不满足的起点选项）
     [V13] 增加 videoCount：已出片分镜数 → 决定「从组装成片开始」是否可选 */
  const [ocReady, setOcReady] = useState<{ shotCount: number; lensCount: number; promptCount: number; videoCount: number } | null>(null);
  /* [V11-②] 组装成片是否混入配音：用户明确要求**默认不勾选**（与成片工作台 Switch 默认 true 故意不同） */
  const [ocRenderWithVoice, setOcRenderWithVoice] = useState(false);
  /* [v156-问题2] 一键生成必须显式确认（避免误点直接覆盖整集分镜 + 跑完整链路） */
  const [ocAck, setOcAck] = useState(false);
  /* v43(任务2): 上游渠道繁忙标记 */
  const [genChannelBusy, setGenChannelBusy] = useState(false);
  /* 可用 chat 模型（LLM 分镜生成） */
  const [chatModels, setChatModels] = useState<CatalogModel[]>([]);

  /* [v156-问题1 修复] 原先这里硬编码偏好 qwen（正则 `qwen.*(3\.7|plus)` 会命中 qwen3.5-plus），
     导致页面一加载 genForm.model 就被写成 qwen3.5-plus —— 而「一键生成」直接复用 genForm.model，
     于是分镜脚本 / 分镜镜头都跑了 qwen（慢），与顶栏全局选中的模型（如 deepseek-v4-flash）不一致。
     现改为与顶栏全局选择对齐：global > 目录默认(isDefault) > 第一个，绝不硬编码某个厂商。
     ⚠️ 必须声明在 openGenDialog 之前 —— 后者依赖数组引用了它，否则 TDZ 报错。 */
  const pickDefaultChatModel = useCallback((list: CatalogModel[]) => {
    const g = readGlobalChatModel();
    if (g && list.some((m) => m.code === g)) return g;
    return list.find((m) => m.isDefault)?.code ?? list[0]?.code ?? '';
  }, []);

  /* [v90] 打开「分镜生成」弹窗：LLM 模型默认取顶栏全局选择的模型（chat 列表里没有则留空，由后端挑默认） */
  /* [v197] 必须同时带上「点的那一幕所属的集」：此前弹窗只 setSelectedSceneId，
     而标题读 currentEpisode、提交读 selectedEpisodeId（默认第一集）→ 在 E02 的幕头点生成，
     弹窗标题和请求体都还是 E01。这里显式收集 id，让标题/请求/落库三处口径一致。 */
  const openGenDialog = useCallback((episodeId?: string) => {
    if (episodeId) setSelectedEpisodeId(episodeId);
    const g = readGlobalChatModel();
    /* [v156] 全局模型不可用时退回目录默认模型，而不是留空（留空会让后端按 is_default 兜底，
       出现「弹窗显示空、实际跑 deepseek」的认知差） */
    setGenForm((f) => ({ ...f, model: g && chatModels.some((m) => m.code === g) ? g : pickDefaultChatModel(chatModels) }));
    setGenOpen(true);
  }, [chatModels, pickDefaultChatModel]);

  /** [v273] 秒 → 「3 分 52 秒」；不足 1 分钟直接给秒 */
  const fmtDur = (sec: number): string => {
    const s = Math.round(sec);
    if (s < 60) return `${s} 秒`;
    const m = Math.floor(s / 60);
    const r = s % 60;
    return r ? `${m} 分 ${r} 秒` : `${m} 分`;
  };

  /* [v273] 估算本集时长：只在弹窗打开时拉；改语速/分镜目标时长/目标时长都会重算。
     targetDuration 是逐字符 onChange，加 400ms 防抖，避免输入「240」打三次请求。
     失败一律静默（不弹提示）——这是辅助信息，不该干扰生成。 */
  useEffect(() => {
    if (!genOpen || !project?.id) {
      setDurEst(null);
      return;
    }
    const timer = window.setTimeout(() => {
      api.estimateShotsDuration(project.id, {
        episodeId: selectedEpisodeId ?? undefined,
        dialogueSpeed: Number(genForm.dialogueSpeed) || 1.25,
        shotAvgDuration: Number(genForm.shotAvgDuration) || 15,
        targetDuration: Number(genForm.targetDuration) || undefined,
      })
        .then(setDurEst)
        .catch(() => setDurEst(null));
    }, 400);
    return () => window.clearTimeout(timer);
  }, [genOpen, project?.id, selectedEpisodeId, genForm.dialogueSpeed, genForm.shotAvgDuration, genForm.targetDuration]);

  useEffect(() => {
    api.availableModels('chat')
      .then((r) => {
        setChatModels(r.models);
        setGenForm((f) => ({ ...f, model: pickDefaultChatModel(r.models) }));
      })
      .catch(() => setChatModels([]));
  }, [pickDefaultChatModel]);

  /* [v156-问题2] 拉取可用视频模型，供「一键生成」弹窗内选择 */
  useEffect(() => {
    api.availableModels('video')
      .then((r) => setVideoModels((r.models || []).filter((m) => m.status === 'enabled')))
      .catch(() => setVideoModels([]));
  }, []);

  /* v41(任务1): 场景重命名弹窗 */
  const [renameScene, setRenameScene] = useState<Scene | null>(null);
  const [renameTitle, setRenameTitle] = useState('');
  const [renaming, setRenaming] = useState(false);
  /* v41(任务1): 场景添加弹窗 */
  const [sceneAddOpen, setSceneAddOpen] = useState(false);
  const [sceneAddTitle, setSceneAddTitle] = useState('');
  const [sceneAdding, setSceneAdding] = useState(false);
  /* [v220-需求2] 剧集添加弹窗：need_script=0（不需剧本）的项目此前没有剧本生成入口，
     也就永远建不出"集"→ 连幕都没地方挂。这里提供手动建集，编号由后端按 max+1 自动算。 */
  const [episodeAddOpen, setEpisodeAddOpen] = useState(false);
  const [episodeAddTitle, setEpisodeAddTitle] = useState('');
  const [episodeAdding, setEpisodeAdding] = useState(false);
  /* [v220-需求1] 新增场景后的定位请求：setEpisodes 是异步渲染，必须等下一帧再滚（见下方 effect） */
  const [pendingLocateSceneId, setPendingLocateSceneId] = useState<string | null>(null);
  /* [v220-需求2补] 新增剧集后的定位请求（同理，空集要等渲染出来才滚得到） */
  const [pendingLocateEpisodeId, setPendingLocateEpisodeId] = useState<string | null>(null);
  /* [v115] 场景删除确认弹窗（删除 SC01 这类场景） */
  const [sceneDeleteOpen, setSceneDeleteOpen] = useState(false);
  const [sceneDeleting, setSceneDeleting] = useState(false);
  /* v80m: 项目信息弹窗（显示项目名称 + 项目背景） */
  const [projInfoOpen, setProjInfoOpen] = useState(false);
  /* [v80n] 页内嵌分镜制作工作台：点「制作」在当前页打开 ShotMakePanel（左右固定栏 + 中间可滚动），不再跳独立页面 */
  const [makeShotId, setMakeShotId] = useState<string | null>(null);

  /* [v126c] silent=true 的「静默刷新」：不切 loading。
     原因：loading=true 时下方会渲染成转圈占位 → 页内嵌的 ShotMakePanel **被卸载再挂载**，
     导致 ① 滚动位置归零（用户报「点 ✓ 保存后页面自己跳到上面」）
          ② panel 内所有本地状态（shotOverride 等）丢失。
     凡是"就地刷新数据"的场景（onChanged）都必须走 silent，只有初次进入/切换项目才用 loading 占位。 */
  const load = useCallback(async (signal?: AbortSignal, silent = false) => {
    if (!id) return;
    if (!silent) setLoading(true);
    try {
      const [ep, sh] = await Promise.all([api.projectEpisodes(id, { signal }), api.projectShots(id, { signal })]);
      if (signal?.aborted) return;
      setEpisodes(ep.episodes);
      setShots(sh.shots);
      if (ep.episodes[0]) setSelectedEpisodeId((prev) => prev ?? ep.episodes[0].id);
      const firstScene = ep.episodes[0]?.scenes?.[0];
      if (firstScene) setSelectedSceneId((prev) => prev ?? firstScene.id);
      if (!sh.shots.some((s) => s.id === selectedShotId)) {
        const sc = firstScene;
        const st = sh.shots.find((s) => sc && s.sceneId === sc.id) ?? sh.shots[0];
        if (st) setSelectedShotId(st.id);
      }
    } catch (e) {
      /* v44: 切页面导致的取消静默忽略；其余展示真实错误信息 */
      if (isAbortError(e)) return;
      toast.error(e instanceof ApiError ? e.message : '分镜数据加载失败');
    }
    if (!silent) setLoading(false);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const ctrl = new AbortController();
    void load(ctrl.signal);
    return () => ctrl.abort();
  }, [load]);

  /* [自动刷新] 任务中心完成提醒：分镜生成任务 done/failed → 自动刷新本页分镜数据 */
  useEffect(() => {
    if (!id) return;
    const onTaskChange = (e: Event) => {
      const d = (e as CustomEvent<{ type: string; status: string; title: string; projectId?: string }>).detail;
      if (!d || d.type !== 'script' || !String(d.title).includes('分镜')) return;
      if (d.projectId && d.projectId !== id) return;
      void load();
    };
    window.addEventListener('yingju:task-change', onTaskChange);
    return () => window.removeEventListener('yingju:task-change', onTaskChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, load]);

  const currentEpisode = useMemo(() => episodes.find((e) => e.id === selectedEpisodeId) ?? null, [episodes, selectedEpisodeId]);
  const currentScenes = useMemo(() => currentEpisode?.scenes ?? [], [currentEpisode]);
  const currentScene = useMemo(() => currentScenes.find((s) => s.id === selectedSceneId) ?? null, [currentScenes, selectedSceneId]);
  const sceneShots = useMemo(
    () => shots.filter((s) => selectedSceneId && s.sceneId === selectedSceneId).sort((a, b) => a.shotNo - b.shotNo),
    [shots, selectedSceneId]
  );
  const selectedShot = useMemo(() => shots.find((s) => s.id === selectedShotId) ?? null, [shots, selectedShotId]);

  /* [v231] 支持 `?shot=<id>` 直达：从右侧任务列表点「视频生成」任务跳过来时，
     落在**本页**并自动把制作工作台打开在该分镜上（用户要求：任务点击要进新界面，
     而不是已被淘汰的 /video-studio 老工作台）。
     三个必须点：
       ① 依赖里要有 searchParams / setSearchParams —— 只写 [] 会「第一次行、第二次不行」（v181 踩过）；
       ② 必须等 `shots` 到位再定位，否则会拿空数组找不到分镜；
       ③ 定位完**消费掉参数**（replace），否则用户点「返回」/刷新又被拉回制作面板，出不去。
     找不到该分镜（已删除 / 不属于本项目）时什么都不做，参数留着也无害。 */
  const [searchParams, setSearchParams] = useSearchParams();
  const jumpShotId = searchParams.get('shot');
  useEffect(() => {
    if (!jumpShotId || !shots.length) return;
    const t = shots.find((s) => s.id === jumpShotId);
    if (!t) return;
    setMakeShotId(t.id);
    setSelectedShotId(t.id);
    if (t.sceneId) {
      setSelectedSceneId(t.sceneId);
      /* 所属集也要一起选中：左侧树/顶部标题读的是 selectedEpisodeId（跨集跳转时不然会对不上） */
      const owner = episodes.find((e) => (e.scenes || []).some((s) => s.id === t.sceneId));
      if (owner) setSelectedEpisodeId(owner.id);
    }
    const next = new URLSearchParams(searchParams);
    next.delete('shot');
    setSearchParams(next, { replace: true });
  }, [jumpShotId, shots, episodes, searchParams, setSearchParams]);

  /* [v177-复] 单场景是否铺出分镜：用户 override 优先 > 三态默认。
     键存在即覆盖（不受 shotsMode / selectedSceneId 影响），
     未设置时按 shotsMode 推：all→全铺、none→全缩、selection→只铺选中场景
     [v178] 搜索期间（search 非空）所有场景强制铺出：用户期望搜到的分镜/场景/剧集能直接看到 */
  const isSceneShotsOpen = useCallback((scId: string): boolean => {
    if (search.trim()) return true;
    if (scId in sceneShotsOverride) return sceneShotsOverride[scId];
    if (shotsMode === 'all') return true;
    if (shotsMode === 'none') return false;
    return selectedSceneId === scId;
  }, [search, shotsMode, selectedSceneId, sceneShotsOverride]);

  const toggleSceneShots = useCallback((scId: string) => {
    setSceneShotsOverride((m) => ({ ...m, [scId]: !isSceneShotsOpen(scId) }));
  }, [isSceneShotsOpen]);

  /* 树搜索过滤（剧集/场景/分镜名称匹配） */
  const searchHit = useCallback((text: string) => {
    const q = search.trim().toLowerCase();
    return !q || text.toLowerCase().includes(q);
  }, [search]);

  /* 分镜级视频任务轮询（沿用 v27 逻辑：5s 一次，上限 60 次） */
  const pollTimers = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());
  const stopPollShot = useCallback((shotId: string) => {
    const t = pollTimers.current.get(shotId);
    if (t) { clearInterval(t); pollTimers.current.delete(shotId); }
  }, []);
  const startPollShot = useCallback((shotId: string) => {
    stopPollShot(shotId);
    let polls = 0;
    const timer = setInterval(async () => {
      polls += 1;
      if (polls > 60) { stopPollShot(shotId); return; }
      try {
        const r = await api.getShotVideoTask(shotId);
        setShots((prev) => prev.map((s) => (s.id === shotId ? { ...s, ...r.shot } : s)));
        if (r.shot.videoStatus === 'done') { stopPollShot(shotId); toast.success('视频生成完成，已可播放'); }
        else if (r.shot.videoStatus === 'failed') { stopPollShot(shotId); toast.error(`视频生成失败：${r.shot.videoError || r.error || '未知错误'}`); }
      } catch { /* 单次失败忽略 */ }
    }, 5000);
    pollTimers.current.set(shotId, timer);
  }, [stopPollShot]);
  useEffect(() => () => { pollTimers.current.forEach((t) => clearInterval(t)); pollTimers.current.clear(); }, []);

  /* [v80n] 视频预览卡片「制作」= 打开页内嵌分镜制作工作台并定位该分镜（不再跳转 /video-studio） */
  const goMakeVideo = (shot: Shot) => {
    setMakeShotId(shot.id);
  };

  /* v41(任务1): 视频预览卡片「刷新」= 手动查一次任务状态 + 重载 */
  const refreshShot = async (shot: Shot) => {
    try {
      const r = await api.getShotVideoTask(shot.id);
      setShots((prev) => prev.map((s) => (s.id === shot.id ? { ...s, ...r.shot } : s)));
      if (r.shot.videoStatus === 'generating') { startPollShot(shot.id); toast.info('仍在生成中，已开启自动刷新'); }
      else if (r.shot.videoStatus === 'done') toast.success('视频已生成，可播放');
      else if (r.shot.videoStatus === 'failed') toast.error(`生成失败：${r.shot.videoError || '未知错误'}`);
      else toast.info(`当前状态：${STATUS_LABEL[r.shot.videoStatus] ?? r.shot.videoStatus}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '刷新失败');
    }
  };

  /* v41(任务2): 提交添加分镜 → POST /shots → 树刷新 + 自动选中 */
  const submitAddShot = async () => {
    if (!id || !selectedSceneId) { toast.error('请先在左侧树中选择场景'); return; }
    if (!addForm.title.trim()) { toast.error('请填写分镜名称'); return; }
    setAdding(true);
    try {
      const r = await api.createShot({
        projectId: id, sceneId: selectedSceneId,
        title: addForm.title.trim(),
        shotNo: Number(addForm.shotNo) > 0 ? Number(addForm.shotNo) : undefined,
        visualDescription: addForm.prompt.trim(),
        promptVideo: addForm.prompt.trim(),
        startCharacterState: addForm.startCharacterState.trim(),
        endCharacterState: addForm.endCharacterState.trim(),
        durationSec: Number(addForm.durationSec) > 0 ? Number(addForm.durationSec) : 2,
      } as Parameters<typeof api.createShot>[0]);
      await load();
      setSelectedShotId(r.shot.id);
      setAddOpen(false);
      setAddForm({ title: '', shotNo: '', prompt: '', startCharacterState: '', endCharacterState: '', durationSec: '2' });
      toast.success(`分镜「${r.shot.title}」已添加`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '添加分镜失败');
    }
    setAdding(false);
  };

  /* v41(任务3): 提交分镜生成 → POST /shots/generate（覆盖剧集现有分镜）
     [后台执行增强] genBackground=true 时：登记 script_task（任务中心可见）→ 立即收起弹窗 →
     HTTP 继续在后台跑，完成自动 load 分镜 + toast（失败后端已 PATCH failed，前端补提示） */
  const submitGenShots = async () => {
    if (!id) return;
    if (!genForm.targetDuration || Number(genForm.targetDuration) <= 0) { toast.error('请填写剧集目标时长'); return; }
    if (genForm.shotCountLimit === '-1' && !(Number(genForm.customShotCount) > 0)) { toast.error('请填写自定义分镜数量'); return; }
    const opts = {
      episodeId: selectedEpisodeId ?? undefined,
      targetDuration: Number(genForm.targetDuration),
      dialogueSpeed: Number(genForm.dialogueSpeed),
      shotAvgDuration: Number(genForm.shotAvgDuration) || 15,
      /* [v193-需求2] 兜底值与默认值一致（18），避免用户清空输入框后回落成 30 */
      shotMaxDuration: Number(genForm.shotMaxDuration) || 18,
      lensAvgDuration: Number(genForm.lensAvgDuration) || 2,
      lensMaxDuration: Number(genForm.lensMaxDuration) || 5,
      shotCountLimit: Number(genForm.shotCountLimit),
      customShotCount: Number(genForm.customShotCount) || 0,
      model: genForm.model || undefined,
      prompt: genForm.prompt.trim() || undefined,
    };
    if (genBackground) {
      // 后台执行：登记任务 → 立即关弹窗 → 请求继续跑
      setGenRunning(true);
      setGenOpen(false);
      setGenAck(false);
      const taskTitle = `分镜生成${selectedEpisodeId ? '（单集）' : ''}`;
      let taskId: string | undefined;
      try {
        /* [v58c-问题1] 标题走 taskLabel（原来塞进 modelName 导致任务中心标题错显「剧本生成」） */
        const created = await api.createScriptTask(id, 1, undefined, taskTitle);
        taskId = created.task.id;
      } catch { /* 任务登记失败不阻断 */ }
      /* [v191] 与剧本生成同族修复（用户要求「提交后任务直接出现在任务列表」）：
         任务行刚落库，但**没有东西通知任务中心** → 只能等它那轮 15s/5s 定时轮询，
         用户看到「提交完了列表空着」。先同步乐观插入（0ms 可见），再强拉一次。
         ⚠️ 放在 try **外面**：乐观插入与 taskId 是两个独立关注点，共用一个 catch 会
            「插入抛异常 → 连带 taskId 的作用域语义变模糊」，也没必要让登记失败影响它。
         ⚠️ 字段必须与后端将要写的值一致，否则覆盖瞬间跳变：
            标题 = 上面建行时传的 taskLabel；step = ShotGenService 受理时写的「分镜生成中」。 */
      if (taskId) {
        insertOptimisticScriptTask({
          taskId,
          total: 1,
          projectId: id,
          title: taskTitle,
          step: '分镜生成中',
        });
        void refreshTasksNow();
        toast.success('已在后台开始分镜生成，可到「任务中心」查看进度');
      }
      try {
        const r = await api.generateShots(id, { ...opts, taskId });
        applyBalance(r.balance);
        await load();
        if (r.warning) toast.info(r.warning);
        toast.success(`分镜生成完成：已替换 ${r.count} 个镜头（消耗 ${r.credits} 积分）`);
      } catch (e) {
        handleGenerateError(e, '分镜生成失败');
      } finally {
        setGenRunning(false);
      }
      return;
    }
    setGenRunning(true);
    try {
      /* 登记任务（进任务中心，失败忽略不影响生成） */
      const taskTitle2 = `分镜生成${selectedEpisodeId ? '（单集）' : ''}`;
      let taskId: string | undefined;
      try {
        /* [v58c-问题1] 标题走 taskLabel（原来塞进 modelName 导致任务中心标题错显「剧本生成」） */
        const created = await api.createScriptTask(id, 1, undefined, taskTitle2);
        taskId = created.task.id;
      } catch { /* ignore */ }
      /* [v191] 同族修复：见上面 genBackground 分支的注释（乐观插入 + 强拉，毫秒级出现在任务列表） */
      if (taskId) {
        insertOptimisticScriptTask({ taskId, total: 1, projectId: id, title: taskTitle2, step: '分镜生成中' });
        void refreshTasksNow();
      }
      const r = await api.generateShots(id, { ...opts, taskId });
      applyBalance(r.balance);
      await load();
      /* 选中第一集第一个新分镜 */
      const sc = episodes.find((e) => e.id === (r.episodeId ?? selectedEpisodeId))?.scenes?.[0];
      if (sc) setSelectedSceneId(sc.id);
      setSelectedShotId(null);
      toast.success(`分镜脚本生成中，已替换 ${r.count} 个镜头（消耗 ${r.credits} 积分）`);
      if (r.warning) toast.info(r.warning);
      setGenOpen(false);
      setGenAck(false);
      setGenForm((f) => ({ ...f, prompt: '' }));
    } catch (e) {
      /* v43(任务2): 上游 429 走友好提示 + 渠道繁忙标记 */
      if (handleGenerateError(e, '分镜生成失败', () => void submitGenShots())) setGenChannelBusy(true);
    }
    setGenRunning(false);
  };

  /* [v156-问题2] 打开「一键生成」弹窗：用当前生效的模型/参数预填独立表单，
     用户确认或修改后才提交（此前是静默复用 genForm，看不到实际参数）。 */
  const openOneClickDialog = useCallback(() => {
    const g = readGlobalChatModel();
    const model = g && chatModels.some((m) => m.code === g) ? g : pickDefaultChatModel(chatModels);
    /* 分镜参数沿用「分镜生成」弹窗的当前值（用户刚填过就不用重填），其余给合理默认 */
    setOcForm((f) => ({ ...f, ...genForm, model: model || f.model }));
    /* [V11] 每次打开都回到默认终点（组装成片，前面全跑），避免上次选的截断被误带进来 */
    setOcLastStage('compose');
    /* [V12-问题1] 起点每次打开也回到「从分镜生成开始」（全流程），避免上次选的起点被误带进来 */
    setOcStartStage('storyboard');
    /* [V12-问题1] 拉一次该集已有分镜/镜头/提示词统计 → 起点下拉里的选项按前置条件禁用 */
    setOcReady(null);
    if (id) {
      void api.pipelineReadiness(id, selectedEpisodeId ?? undefined)
        .then((r) => setOcReady({ shotCount: r.shotCount, lensCount: r.lensCount, promptCount: r.promptCount, videoCount: r.videoCount }))
        .catch(() => setOcReady(null));
    }
    /* [V11-②] 混入配音默认不勾选（用户明确要求） */
    setOcRenderWithVoice(false);
    setOcAck(false);
    setOneClickOpen(true);
  }, [chatModels, genForm, pickDefaultChatModel, id, selectedEpisodeId]);

  /* [v246] 「起点阶段」不再按已有数据置灰。
     原逻辑：该集没有分镜 → 「从分镜镜头开始」及以下全禁用；没有镜头 → 「从自动匹配资产」及以下全禁用。
     代价是用户看到一片灰又不知道缺什么，改成一律可选；
     前置条件只在后端 create() 校验（缺分镜 / compose 无已出片视频会 400 并给出明确文案）。
     ocReady 仍保留：只用于下方「当前剧集：N 个分镜 / N 个已有镜头…」那行统计展示。 */
  /* [V12-问题1] 起点不能晚于终点（否则区间为空）。选起点时若越过当前终点，把终点一起往后抬，
     避免用户看到「起点=视频生成 / 终点=仅分镜脚本」这种自相矛盾的组合（后端也会回收，但前端别让它发生）。 */
  const onOcStartStageChange = (v: string) => {
    setOcStartStage(v);
    if (STAGE_ORDER_UI.indexOf(v) > STAGE_ORDER_UI.indexOf(ocLastStage)) {
      setOcLastStage(v);
    }
  };
  /* [V13] 反向联动：选终点时若早于当前起点（例：起点=组装成片，却把终点选成「到视频生成为止」），
     把起点一起回收成该终点 —— 与后端 create() 的「起点晚于终点 → 起点回收到终点」同口径，
     避免前端出现空区间组合（那会导致流程什么都不跑就结束）。 */
  const onOcLastStageChange = (v: string) => {
    setOcLastStage(v);
    if (STAGE_ORDER_UI.indexOf(v) < STAGE_ORDER_UI.indexOf(ocStartStage)) {
      setOcStartStage(v);
    }
  };

  /* [V10][v156] 一键生成：把「分镜生成 → 分镜镜头生成 → 自动匹配资产 → 提示词提取 → 视频生成」
     串成一条后台流程，交给后端异步执行（关页面也继续，可在任务中心暂停/继续）。
     默认视频模型 seedance2.0-mini（doubao-seedance-2-0-mini-260615）、分辨率 480P。
     [v156] 参数改为读取弹窗内的独立表单 ocForm（用户可确认/修改），不再静默复用 genForm。 */
  const submitOneClick = async () => {
    if (!id) return;
    /* [V13] 只有真的会跑「分镜生成」时才要求填目标时长/分镜数量 ——
       起点=组装成片（或任何晚于 storyboard 的起点）时这些参数根本不参与执行，
       仍旧强制必填会把用户挡在弹窗外（明明只是重拼一次成片）。 */
    const willRunStoryboard = stageWithin(ocStartStage, 'storyboard') && stageReaches(ocLastStage, 'storyboard');
    if (willRunStoryboard) {
      if (!ocForm.targetDuration || Number(ocForm.targetDuration) <= 0) { toast.error('请填写剧集目标时长'); return; }
      if (ocForm.shotCountLimit === '-1' && !(Number(ocForm.customShotCount) > 0)) { toast.error('请填写自定义分镜数量'); return; }
    }
    setPipelineRunning(true);
    try {
      const r = await api.createPipeline({
        projectId: id,
        episodeId: selectedEpisodeId ?? undefined,
        targetDuration: Number(ocForm.targetDuration) || undefined,
        dialogueSpeed: Number(ocForm.dialogueSpeed) || undefined,
        shotAvgDuration: Number(ocForm.shotAvgDuration) || undefined,
        shotMaxDuration: Number(ocForm.shotMaxDuration) || undefined,
        lensAvgDuration: Number(ocForm.lensAvgDuration) || undefined,
        lensMaxDuration: Number(ocForm.lensMaxDuration) || undefined,
        shotCountLimit: Number(ocForm.shotCountLimit) || undefined,
        customShotCount: Number(ocForm.customShotCount) || undefined,
        model: ocForm.model || undefined,
        prompt: ocForm.prompt.trim() || undefined,
        videoModel: ocVideoModel,
        resolution: ocResolution,
        /* [V12-问题1] 起点阶段：分镜/镜头已生成好时可从 asset/prompt/video 起步，跳过已完成的步骤 */
        startStage: ocStartStage,
        lastStage: ocLastStage,
        /* [V11-②] 组装成片开关：终点是 compose 时后端必然组装；这里显式回传混音开关（默认 false=不混入配音） */
        renderCompose: ocLastStage === 'compose',
        renderWithVoice: ocRenderWithVoice,
      });
      /* 一键流程跑在后台，前端只需让它立刻出现在任务中心（用户要求「每一步的任务右边的任务列表都要显示」） */
      void refreshTasksNow();
      setOneClickOpen(false);
      toast.success(`一键生成已启动（流程 ${r.id.slice(0, 8)}），进度见右侧任务列表`);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : '一键生成启动失败');
    }
    setPipelineRunning(false);
  };

  const saveEdit = async () => {
    if (!editShot || !editForm) return;
    setSaving(true);
    try {
      const r = await api.updateShot(editShot.id, {
        shotSize: editForm.shotSize, cameraMovement: editForm.cameraMovement,
        visualDescription: editForm.visualDescription, motionDescription: editForm.motionDescription,
        cameraMovementDescription: editForm.cameraMovementDescription, characterAction: editForm.characterAction,
        originalDialogue: editForm.originalDialogue, promptImage: editForm.promptImage, promptVideo: editForm.promptVideo,
        dialogue: editForm.dialogue, subtitleText: editForm.subtitleText,
        /* [v236c] 不再提交 ttsVoice / ttsSpeed：编辑弹窗已移除这两项，传空会把成片工作台设好的配音参数冲掉 */
        durationSec: Number(editForm.durationSec) || 2,
        /* [v271] skill 的 5 个维度一起提交，否则界面上改了保存后会被后端的旧值覆盖 */
        composition: editForm.composition, lightingTone: editForm.lightingTone,
        comicEffect: editForm.comicEffect, transition: editForm.transition, remark: editForm.remark,
        /* v41(任务2): 角色状态随编辑保存 */
        startCharacterState: editShot.startCharacterState ?? '',
        endCharacterState: editShot.endCharacterState ?? '',
      } as Parameters<typeof api.updateShot>[1]);
      setShots((prev) => prev.map((s) => (s.id === editShot.id ? r.shot : s)));
      setEditShot(null);
      toast.success('分镜已更新');
    } catch { toast.error('保存失败，请重试'); }
    setSaving(false);
  };

  const removeShot = async (shotId: string) => {
    try {
      await api.deleteShot(shotId);
      setShots((prev) => prev.filter((s) => s.id !== shotId));
      if (selectedShotId === shotId) setSelectedShotId(null);
      toast.success('分镜已删除');
    } catch { toast.error('删除失败'); }
  };

  /* v41(任务1): 场景重命名 */
  const submitRenameScene = async () => {
    if (!renameScene) return;
    if (!renameTitle.trim()) { toast.error('场景名称不能为空'); return; }
    setRenaming(true);
    try {
      const r = await api.updateScene(renameScene.id, { title: renameTitle.trim() } as Parameters<typeof api.updateScene>[1]);
      setEpisodes((prev) => prev.map((e) => ({
        ...e,
        scenes: (e.scenes ?? []).map((s) => (s.id === renameScene.id ? (r.scene ?? { ...s, title: renameTitle.trim() }) : s)),
      })));
      setRenameScene(null);
      toast.success('场景已重命名');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '重命名失败');
    }
    setRenaming(false);
  };

  /* v41(任务1): 场景添加（当前剧集下） */
  const submitAddScene = async () => {
    if (!id || !selectedEpisodeId) { toast.error('请先选择剧集'); return; }
    if (!sceneAddTitle.trim()) { toast.error('请填写场景名称'); return; }
    setSceneAdding(true);
    try {
      const r = await api.createScene({ episodeId: selectedEpisodeId, title: sceneAddTitle.trim() } as Parameters<typeof api.createScene>[0]);
      setEpisodes((prev) => prev.map((e) => (e.id === selectedEpisodeId ? { ...e, scenes: [...(e.scenes ?? []), r.scene] } : e)));
      setSelectedSceneId(r.scene.id);
      /* [v220-需求1] 先登记"渲染完成后要滚到这一幕"，由 effect 在下一帧执行。
         原先只 setSelectedSceneId：新幕若在可视区外（或本身 0 分镜、中栏根本没渲染），
         用户就完全看不到它，只能自己猜着往下拖。 */
      setPendingLocateSceneId(r.scene.id);
      setSceneAddOpen(false);
      setSceneAddTitle('');
      /* [v220] 这里原本是 toast.success（"场景已添加"）——按用户要求「不要弹窗/toast」，
         改为由界面本身表达：新场景被选中高亮 + 中栏自动滚到它的幕头。 */
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '添加场景失败');
    }
    setSceneAdding(false);
  };

  /* [v220-需求2] 手动添加剧集（不需剧本的项目也能建集）
     后端 POST /projects/{pid}/episodes 已存在且自带编号递增（episodeNo = max+1），
     title 留空时后端兜底为「第N集」。建成后自动选中该集，紧接着点「场景添加」就会落到这一集下。 */
  const submitAddEpisode = async () => {
    if (!id) return;
    setEpisodeAdding(true);
    try {
      const r = await api.createEpisode(id, { title: episodeAddTitle.trim() || undefined });
      setEpisodes((prev) => [...prev, r.episode].sort((a, b) => a.episodeNo - b.episodeNo));
      setSelectedEpisodeId(r.episode.id);
      setSelectedSceneId(null);
      setSelectedShotId(null);
      /* 若正开着制作工作台，先退回列表，否则中栏还是旧分镜的编辑面板，看不到新建的集 */
      setMakeShotId(null);
      setEpisodeAddOpen(false);
      setEpisodeAddTitle('');
      /* [v220-需求2补] 空集现在会渲染（集标题 + 添加场景占位），渲染完成后再滚到它 */
      setPendingLocateEpisodeId(r.episode.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '添加剧集失败');
    }
    setEpisodeAdding(false);
  };

  /* [v115] 删除场景（含其下全部分镜）：
     调 DELETE /scenes/{id}（后端级联删 shots + shot_lenses + shot_video_history），
     删除后刷新数据并自动选中同集剩余第一个场景，无则清空选中态 */
  const submitDeleteScene = async () => {
    if (!currentScene) return;
    const sc = currentScene;
    /* 先拍快照：当前剧集删除该场景后剩余的场景（自动选中第一个） */
    const remainScenes = (episodes.find((e) => e.id === selectedEpisodeId)?.scenes ?? []).filter((s) => s.id !== sc.id);
    const nextSceneId = remainScenes[0]?.id ?? null;
    setSceneDeleting(true);
    try {
      await api.deleteScene(sc.id);
      setSceneDeleteOpen(false);
      toast.success(`场景「${sc.title}」已删除`);
      setSelectedSceneId(nextSceneId);
      setSelectedShotId(null);
      void load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除场景失败');
    }
    setSceneDeleting(false);
  };

  /* v41(任务2): 打开添加分镜弹窗时建议下一个 SB 编号（场景内最大+1） */
  /* [v196] 支持指定幕：中栏改成连续滚动后，每个幕头都有自己的「分镜添加」按钮，
     不能再用闭包里的 selectedSceneId（setState 是异步的，同步算下一个镜号会算到旧幕）。
     ⚠️ 只修「算镜号」这一处；真正的落库仍走 selectedSceneId，故调用方会先 setSelectedSceneId。 */
  const openAddShot = (sceneId?: string) => {
    const sid = sceneId ?? selectedSceneId;
    if (!sid) { toast.error('请先在左侧树中选择场景'); return; }
    const maxNo = shots.filter((s) => s.sceneId === sid).reduce((m, s) => Math.max(m, s.shotNo), 0);
    setAddForm((f) => ({ ...f, title: '', shotNo: String(maxNo + 1), prompt: '', startCharacterState: '', endCharacterState: '', durationSec: '2' }));
    setAddOpen(true);
  };

  /* v41(任务1): 角色表数据：解析 start/end_character_state（格式「角色：状态」，多角色换行/分号分隔）
     [v196] 从「按 selectedShot 的 useMemo」改成「按分镜入参的函数」：
     中栏改成全部分镜连续滚动后，每张卡要算自己的角色行，不能再共用当前选中分镜。 */
  const charRowsOf = useCallback((shot: Shot): { name: string; start: string; end: string }[] => {
    const parse = (raw: string) => (raw ?? '').split(/[;；\n]/).map((l) => l.trim()).filter(Boolean)
      .map((l) => { const i = l.indexOf('：') >= 0 ? l.indexOf('：') : l.indexOf(':'); return i > 0 ? { name: l.slice(0, i).trim(), state: l.slice(i + 1).trim() } : null; })
      .filter((x): x is { name: string; state: string } => !!x);
    const starts = parse(shot.startCharacterState ?? '');
    const ends = parse(shot.endCharacterState ?? '');
    const names = Array.from(new Set([...starts.map((x) => x.name), ...ends.map((x) => x.name)]));
    if (!names.length) {
      /* 无结构化角色状态时：若有对白/动作，展示一条占位行避免空表 */
      return shot.characterAction || shot.dialogue
        ? [{ name: '出场角色', start: shot.startCharacterState ?? '—', end: shot.endCharacterState ?? '—' }]
        : [];
    }
    return names.map((n) => ({
      name: n,
      start: starts.find((x) => x.name === n)?.state ?? '—',
      end: ends.find((x) => x.name === n)?.state ?? '—',
    }));
  }, []);

  /* [v196] 中栏改成「全部内容连续滚动」：按 集 → 幕 → 分镜 顺序把全部分镜铺成一页，
     想看别的分镜直接滚动即可，不必再到左侧导航逐条点击；左树点击降级为「定位到对应卡片」。
     ⚠️ hooks 必须写在这儿的权限早退 return 之前，否则会触发「Rendered fewer hooks than expected」。 */
  const detailScrollRef = useRef<HTMLDivElement>(null);

  /* [v196-2] 滚动联动用的两个 ref：
     · selectedShotIdRef —— 滚动回调里读当前选中，避免把 handler 绑死在 selectedShotId 上反复解绑
     · spyLockRef —— 程序化滚动（左树点击）期间暂停联动，否则高亮会一路"扫"过去、抖动 */
  const selectedShotIdRef = useRef<string | null>(null);
  const spyLockRef = useRef(false);
  useEffect(() => { selectedShotIdRef.current = selectedShotId; }, [selectedShotId]);

  /* 只滚中栏容器；用相对偏移算，避免 scrollIntoView 把外层祖先一起滚 */
  const scrollToKey = useCallback((selector: string) => {
    const c = detailScrollRef.current;
    if (!c) return;
    const el = c.querySelector(selector) as HTMLElement | null;
    if (!el) return;
    /* 长距离平滑滚动会持续 2s+，期间暂停联动；到 scrollend 或超时后自动解锁 */
    spyLockRef.current = true;
    const unlock = () => { spyLockRef.current = false; };
    c.addEventListener('scrollend', unlock, { once: true });
    window.setTimeout(unlock, 2500);
    /* 幕头是 sticky 的，会盖住容器顶部：定位分镜卡时必须把幕头高度让出来，
       否则卡片的「SBxx：标题」正好被压在幕头下面（v196-2 截图确认过）。
       定位「幕头」自己时不需要让位。 */
    const isHead = selector.includes('data-scene-head') || selector.includes('data-episode-wrap');
    const headH = isHead ? 0 : (c.querySelector('[data-scene-head]') as HTMLElement | null)?.getBoundingClientRect().height ?? 0;
    c.scrollTo({
      top: c.scrollTop + el.getBoundingClientRect().top - c.getBoundingClientRect().top - (isHead ? 8 : headH + 12),
      behavior: 'smooth',
    });
  }, []);

  /* [v220-需求1] 新增场景后自动定位（中栏滚到新幕头 + 左树把该场景滚进可视区）。
     必须放 effect + rAF：submitAddScene 里 setEpisodes 只是登记状态，DOM 要等这一轮渲染结束
     才出现新的 [data-scene-head]，同步调用 scrollToKey 必然 querySelector 到 null（静默什么都不做）。 */
  useEffect(() => {
    if (!pendingLocateSceneId) return;
    const scId = pendingLocateSceneId;
    setPendingLocateSceneId(null);
    const raf = requestAnimationFrame(() => {
      scrollToKey(`[data-scene-head="${scId}"]`);
      document.querySelector<HTMLElement>(`[data-nav-scene="${scId}"]`)?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(raf);
  }, [pendingLocateSceneId, scrollToKey]);

  /* [v220-需求2补] 新增剧集后定位到中栏该集的标题（空集也有自己的 [data-episode-wrap] 容器） */
  useEffect(() => {
    if (!pendingLocateEpisodeId) return;
    const epId = pendingLocateEpisodeId;
    setPendingLocateEpisodeId(null);
    const raf = requestAnimationFrame(() => {
      scrollToKey(`[data-episode-wrap="${epId}"]`);
      document.querySelector<HTMLElement>(`[data-nav-episode="${epId}"]`)?.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(raf);
  }, [pendingLocateEpisodeId, scrollToKey]);

  /* [v196-2] 滚动联动：中栏滚到哪张卡，左侧导航就高亮哪一条，并把它滚进导航可视区 */
  useEffect(() => {
    const c = detailScrollRef.current;
    if (!c) return;
    let raf = 0;
    const onScroll = () => {
      if (spyLockRef.current || raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        const cTop = c.getBoundingClientRect().top;
        const cards = Array.from(c.querySelectorAll<HTMLElement>('[data-shot-card]'));
        if (!cards.length) return;
        /* 判据：顶边已越过「吸顶幕头」的最后一张卡 = 用户正在看的那张（阈值要把幕头高度算进去，
           否则刚滚到一半的卡会被误判成当前卡） */
        const headH = (c.querySelector('[data-scene-head]') as HTMLElement | null)?.getBoundingClientRect().height ?? 0;
        const limit = 24 + headH;
        let cur = cards[0];
        for (const el of cards) {
          if (el.getBoundingClientRect().top - cTop <= limit) cur = el;
          else break;
        }
        const sid = cur.dataset.shotCard ?? null;
        if (!sid || sid === selectedShotIdRef.current) return;
        selectedShotIdRef.current = sid;
        setSelectedShotId(sid);
        const scWrap = cur.closest<HTMLElement>('[data-scene-wrap]');
        const epWrap = cur.closest<HTMLElement>('[data-episode-wrap]');
        if (scWrap?.dataset.sceneWrap) setSelectedSceneId(scWrap.dataset.sceneWrap);
        if (epWrap?.dataset.episodeWrap) setSelectedEpisodeId(epWrap.dataset.episodeWrap);
      });
    };
    c.addEventListener('scroll', onScroll, { passive: true });
    return () => { c.removeEventListener('scroll', onScroll); if (raf) window.cancelAnimationFrame(raf); };
    /* 依赖用「数据量」而不是 detailGroups：后者声明在本 effect 之后（TDZ 报错），
       且这里只在滚动时查 DOM，不关心分组对象本身。 */
  }, [episodes.length, shots.length]);

  /* 导航跟随：放在 effect 里而不是滚动回调里 —— 换幕时该幕的分镜行要等 setSelectedSceneId
     触发重渲染后才存在（默认只有选中幕才铺开），回调里当场查会查不到。 */
  useEffect(() => {
    if (!selectedShotId) return;
    document.querySelector<HTMLElement>(`[data-nav-shot="${selectedShotId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selectedShotId]);

  /* 全部分镜分组（空幕不渲染卡片，但左树仍可见） */
  const detailGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return episodes
      .map((ep) => {
        const groups = (ep.scenes ?? [])
          .map((sc) => ({
            scene: sc,
            shots: shots.filter((s) => s.sceneId === sc.id).sort((a, b) => a.shotNo - b.shotNo),
          }))
          /* [v220-需求1] 🔴 这里原先有 `.filter(g => g.shots.length > 0)`，把 0 分镜的场景整幕滤掉。
             导致刚「场景添加」出来的新幕**中栏根本不渲染**——用户怎么拖滚动条都看不到它，
             点左树该场景也定位不到（[data-scene-head] 节点不存在，scrollToKey 静默 return）。
             空幕必须渲染出来：它的幕头正是「分镜生成 / 分镜添加」两个入口，是往新幕里补内容的唯一路径。 */
          .filter((g) => {
            if (!q) return true;
            return (g.scene.title ?? '').toLowerCase().includes(q)
              || g.shots.some((s) => `${s.title ?? ''}${s.shotSize ?? ''}`.toLowerCase().includes(q));
          });
        return { episode: ep, scenes: groups };
      })
      /* [v220-需求2补] 🔴 这里原先有 `.filter(g => g.scenes.length > 0)`，把**整个没有场景的集**滤掉。
         所以刚「剧集添加」出来的空集在中栏根本不存在 —— 用户反馈「剧集手动添加中间那块也没有滚动条」
         就是它（与需求1「0 分镜场景被滤掉」完全同源）。
         空集必须渲染：集标题 + 「该集还没有场景 / 添加场景」占位，这才是往新集里补内容的入口。
         只有**带搜索词**时才允许隐藏空集（否则搜「小路」会带出一堆无关的空集）。 */
      .filter((g) => {
        if (!q) return true;
        if (g.scenes.length > 0) return true;
        return (g.episode.title ?? '').toLowerCase().includes(q);
      });
  }, [episodes, shots, search]);

  /* 项目级权限校验 */

  if (!project || (currentUser && project.ownerId !== currentUser.id)) {
    return (
      <div className="p-6">
        <Card><CardContent className="py-16 text-center text-sm text-muted-foreground">
          {project ? '仅项目所有者可访问分镜管理页。' : '项目不存在或无权访问。'}
          <Link to="/" className="text-primary hover:underline ml-1">返回项目列表</Link>
        </CardContent></Card>
      </div>
    );
  }

  const aspectClass = ASPECT_CLASS[project.aspectRatio] ?? 'aspect-[9/16]';

  /* [v195 优化] 视频预览框的宽度上限必须随比例走。
     原先所有比例共用 max-w-sm(384px)，竖屏 9:16 就会被算成 384 × 16/9 ≈ 683px 高，
     把整张卡片撑得很长（用户报障）。这里按「视觉高度 ≈ 390px」反推各比例的宽度上限：
       9:16 → 220 × 16/9 ≈ 391   3:4 → 280 × 4/3 ≈ 373
       1:1  → 340               横屏 16:9 / 4:3 维持原 384（本来就不高） */
  const PREVIEW_MAX_W: Record<string, string> = {
    '9:16': 'max-w-[220px]',
    '3:4': 'max-w-[280px]',
    '1:1': 'max-w-[340px]',
  };
  const previewMaxW = PREVIEW_MAX_W[project.aspectRatio] ?? 'max-w-sm';

  return (
    /* [v84] 页面高度锁定到视口（顶栏 4rem）并 overflow-hidden：滚动只发生在中栏内部，
       左侧「分镜导航」块与右侧任务列表一样保持固定不动（此前页面整体滚动会把左导航一起带走） */
    <div className="flex flex-col h-full lg:h-[calc(100vh-var(--app-header-h,4rem))] lg:overflow-hidden">
      {/* 顶部工具栏（项目级） */}
      <div className="border-b border-border bg-card px-4 py-3 flex flex-col md:flex-row md:items-center gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1 flex-wrap">
          <Link to={`/project/${project.id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground shrink-0">
            <ArrowLeft className="h-4 w-4" />工作流
          </Link>
          <Clapperboard className="h-4 w-4 text-primary shrink-0" />
          <h1 className="text-sm font-bold truncate text-balance">分镜管理 · {project.name}</h1>
          <Badge variant="outline" className="shrink-0 font-mono">{project.aspectRatio} · {project.videoResolution}</Badge>
          <Badge variant="outline" className="shrink-0">{shots.length} 条分镜</Badge>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {/* [V10] 一键生成：分镜→镜头→资产→提示词→视频，后端后台跑（任务中心可暂停/继续）
              [v156-问题2] 改为打开参数确认弹窗，用户可核对/修改后再启动 */}
          <Button size="sm" disabled={pipelineRunning || !project}
            onClick={openOneClickDialog}
            title={`一键跑完整链路：分镜生成 → 分镜镜头生成 → 自动匹配资产 → 提示词提取 → 视频生成（可在弹窗内确认参数与模型）`}>
            {pipelineRunning ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 mr-1" />}
            一键生成
            {/* [v258] 这条链路的大头是视频：每镜一条视频 = 180(480P)/300(720P)，
                另有资产 200/张、分镜/提示词的少量 token 费 → 标「每镜」单价 + tooltip 说清总价看镜头数 */}
            <CostTag
              credits={videoUnit(project.videoResolution)}
              suffix="/镜"
              hint={`每镜至少 ${videoUnit(project.videoResolution)} 积分（视频生成，按项目 ${project.videoResolution} 计价）；另加分镜/镜头/资产/提示词的少量消耗。总价 = 镜头数 × 单价 + 资产数 × 200`}
            />
          </Button>
          {/* v80m: 场景添加移到顶部（项目信息左边）；项目信息改为弹窗展示项目名称+背景；去视频工作台按钮已删除（v80n） */}
          {/* [v220-需求2] 剧集添加放在「场景添加」左边：剧集通常由剧本生成带出，但 need_script=0
              （不需剧本）的项目没有任何建集入口 → 连「幕」都没地方挂。编号由后端按 max+1 自动算。 */}
          <Button variant="outline" size="sm" onClick={() => setEpisodeAddOpen(true)} data-testid="episode-add-btn">
            <Clapperboard className="h-3.5 w-3.5 mr-1" />剧集添加
          </Button>
          <Button variant="outline" size="sm" onClick={() => setSceneAddOpen(true)} data-testid="scene-add-btn">
            <Plus className="h-3.5 w-3.5 mr-1" />场景添加
          </Button>
          <Button variant="outline" size="sm" onClick={() => setProjInfoOpen(true)}>
            <Film className="h-3.5 w-3.5 mr-1" />项目信息
          </Button>
          {/* [v274] 分镜版本历史：回滚后重拉整页数据（镜头/画面状态都跟着回去） */}
          {project && (
            <VersionHistoryButton
              projectId={project.id}
              kind="storyboard"
              onRestored={() => void load()}
            />
          )}
        </div>
      </div>

      {/* 主体: 左导航块（固定块高度，对齐资产导航/右侧任务列表）+ 中间长滚动区（对齐资产工作台） */}
      <div className="flex-1 min-h-0 overflow-hidden p-4 md:p-6">
        <div className="flex h-full gap-4">
          {/* ===== 左侧导航块: 剧集下拉 + 搜索 + 集→场景SC→分镜SB 树 ===== */}
          <aside data-testid="storyboard-nav" className="hidden md:flex w-72 shrink-0 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-card">
            {/* [v82] 导航块头（对齐「资产导航」/「任务列表」的块头样式）
                [v175-需求1] 原右侧的分镜总数 Badge 已按要求删除，改为「展开全部分镜 / 收缩全部分镜」两个按钮 */}
            <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2.5">
              <Clapperboard className="h-4 w-4 shrink-0 text-primary" />
              <span className="text-sm font-semibold">分镜导航</span>
              <div className="ml-auto flex items-center gap-0.5 shrink-0">
                {/* [v179-复] 顶栏三态按钮带「清空单场景 override」语义：
                    用户先单独 toggle SC01 收起来 → sceneShotsOverride[sc01]=false → 再点「全部会展开」
                    会被该 override 短路（按 override > 三态默认优先级）→ 看起来按钮不起效。
                    修复：点「全展开/全收缩」同时 setSceneShotsOverride({})，让顶栏三态当作「全局重置」语义。
                    单场景 chevron 的微调行为不受影响 —— 下一次点 chevron 还会再写 override。 */}
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => { setShotsMode('all'); setSceneShotsOverride({}); }}
                  /* [v179-复] 不再用 shotsMode='all' 作为 disabled 条件：
     若用户先单独 toggle SC01 → 状态变成 all + override[sc01]=false（SC01 收起），
     此时按钮看着 disabled，但视觉上 SC01 还收着 → 用户会更迷惑。
     改为只在「没分镜」时禁用，让按钮始终可点（点击 = 全局重置语义） */
                  disabled={!shots.length}
                  aria-label="展开全部分镜"
                  title="展开全部分镜"
                >
                  <ChevronsUpDown className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => { setShotsMode('none'); setSceneShotsOverride({}); }}
                  disabled={!shots.length}
                  aria-label="收缩全部分镜"
                  title="收缩全部分镜"
                >
                  <ChevronsDownUp className="h-4 w-4" />
                </Button>
              </div>
            </div>
            {/* [v175-需求2] 剧集筛选下拉 + 「新增剧本」按钮已按要求移除：
                树里已经铺出全部剧集，下拉冗余；新增剧本走剧本管理页。仅保留搜索。 */}
            <div className="p-3 border-b border-border shrink-0">
              {/* 搜索: 剧集/场景/分镜 */}
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索剧集/场景/分镜" className="pl-8 h-8 text-xs" />
              </div>
            </div>
            {/* [v175-需求2] 树: 剧集(E) → 场景(SC) → 分镜(SB) 三级全部展开。
                旧版只渲染当前剧集 currentScenes（单层折叠），新需求要求把项目下所有
                剧集都铺出来，靠缩进表达层级。搜索仍按 EP / SC / SB 名称匹配过滤。 */}
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              {loading ? (
                <div className="py-10 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
              ) : !episodes.length ? (
                <div className="px-4 py-8 text-center space-y-3">
                  {/* [v220-需求2] 原本文案只说「请先生成剧本」——但 need_script=0（不需剧本）的项目
                      永远没有剧本入口，用户就彻底卡死、连一集都建不出来。这里给手动建集。
                      [v257] 三处修正：
                        ① 「去生成剧本」原来跳 `/script?project=xxx` —— **这个路由根本不存在**
                           （routes.tsx 里剧本页是 `/project/:id/script-edit`，且 ScriptEditPage 只读
                           useParams().id，不读 ?project=）→ 点了就丢项目，等于死链。改成真实路由。
                        ② 文案说清「为什么会没有剧集」和「两条路分别是什么」。
                        ③ need_script=false 的项目，「手动添加剧集」才是主按钮（这时候它是唯一入口）。 */}
                  <p className="text-xs text-muted-foreground text-pretty leading-relaxed">
                    {project.needScript === false
                      ? '还没有剧集。先建一集，再往里添加场景和分镜。'
                      : '还没有剧集。生成剧本会自动带出集和幕；也可以先手动建一集。'}
                  </p>
                  <div className="flex flex-col gap-2">
                    {project.needScript !== false && (
                      <Button size="sm" onClick={() => navigate(`/project/${project.id}/script-edit`)}>
                        去生成剧本
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant={project.needScript === false ? 'default' : 'outline'}
                      onClick={() => setEpisodeAddOpen(true)}
                    >
                      {project.needScript === false ? '添加剧集' : '手动添加剧集'}
                    </Button>
                  </div>
                </div>
              ) : (() => {
                /* 计算每个 (ep, sc) 的分镜列表一次：避免在嵌套 map 里反复 filter+sorted */
                const shotMap = new Map<string, Shot[]>();
                for (const st of shots) {
                  /* [v175] sceneId 是 string | null（按 Episode/Scene 拆树时容错），缺失的丢掉 */
                  if (st.sceneId == null) continue;
                  const arr = shotMap.get(st.sceneId) ?? [];
                  arr.push(st);
                  shotMap.set(st.sceneId, arr);
                }
                shotMap.forEach((arr) => arr.sort((a, b) => a.shotNo - b.shotNo));
                /* 搜索过滤：剧集/场景/分镜任一命中即保留该节点（保留父链） */
                const hit = (txt: string) => searchHit(txt);
                const epMatched = (ep: Episode): boolean => {
                  if (hit(ep.title || '')) return true;
                  return (ep.scenes ?? []).some((sc) => {
                    if (hit(sc.title || '')) return true;
                    return (shotMap.get(sc.id) ?? []).some((st) => hit(st.title || '') || hit(st.visualDescription ?? ''));
                  });
                };
                const scMatched = (sc: Scene): boolean => {
                  if (hit(sc.title || '')) return true;
                  return (shotMap.get(sc.id) ?? []).some((st) => hit(st.title || '') || hit(st.visualDescription ?? ''));
                };
                const visEps = episodes.filter((ep) => !search.trim() || epMatched(ep));
                if (!visEps.length) {
                  return <div className="px-4 py-8 text-center text-xs text-muted-foreground">无匹配结果</div>;
                }
                return visEps.map((ep) => {
                  const visScs = (ep.scenes ?? []).filter((sc) => !search.trim() || scMatched(sc));
                  const epShotsTotal = (ep.scenes ?? []).reduce((s, sc) => s + (shotMap.get(sc.id)?.length ?? 0), 0);
                  return (
                    <div key={ep.id} className="border-b border-border/50 last:border-0">
                      {/* 剧集节点（不可点击进入，仅展示；跳转由顶部下拉负责） */}
                      <div
                        data-nav-episode={ep.id}
                        onClick={() => {
                          /* 点击剧集 = 选中该集第一幕第一镜（不展开/折叠，仅定位） */
                          setSelectedEpisodeId(ep.id);
                          const sc = ep.scenes?.[0];
                          if (sc) {
                            setSelectedSceneId(sc.id);
                            const st = shotMap.get(sc.id)?.[0];
                            setSelectedShotId(st?.id ?? null);
                            if (makeShotId && st) setMakeShotId(st.id);
                          }
                        }}
                        className={cn('w-full flex items-center gap-2 px-3 py-2 text-left cursor-pointer',
                          selectedEpisodeId === ep.id && 'bg-primary/5')}
                      >
                        <Film className="h-3.5 w-3.5 text-primary shrink-0" />
                        <span className="text-xs font-bold tracking-wide text-primary">E{String(ep.episodeNo).padStart(2, '0')}</span>
                        <span className="text-xs truncate flex-1 min-w-0 font-semibold">{ep.title || `第${ep.episodeNo}集`}</span>
                        <Badge variant="secondary" className="text-[10px] shrink-0">{visScs.length}幕/{epShotsTotal}镜</Badge>
                      </div>
                      {visScs.map((sc) => {
                        const scShots = shotMap.get(sc.id) ?? [];
                        /* [v177-复] 单场景是否铺出：override 优先，三态兜底 */
                        const shotsOpen = isSceneShotsOpen(sc.id);
                        return (
                          <div key={sc.id}>
                            {/* 场景节点：点击 = 选中该场景（同时铺出它的分镜） */}
                            <button
                              type="button"
                              /* [v220-需求1] 供「新增场景后自动定位」把该场景滚进左树可视区 */
                              data-nav-scene={sc.id}
                              onClick={() => {
                                setSelectedEpisodeId(ep.id);
                                setSelectedSceneId(sc.id);
                                const st = scShots[0];
                                setSelectedShotId(st?.id ?? null);
                                /* [v84] 制作工作台已打开时：点场景 = 把工作台切到该场景第一个分镜 */
                                if (makeShotId && st) setMakeShotId(st.id);
                                /* [v196] 否则 = 滚到该幕的幕头 */
                                else scrollToKey(`[data-scene-head="${sc.id}"]`);
                              }}
                              className={cn('w-full flex items-center gap-2 pl-6 pr-3 py-1.5 text-left',
                                selectedSceneId === sc.id && 'bg-primary/10')}
                            >
                              {/* [v177-复] chevron 单独可点（stopPropagation 阻止冒泡到外层 button 的「选中场景」）：
                                  在 all 模式下也能单独收起/展开某一个场景，键不存在不阻挡 */}
                              <span
                                role="button"
                                tabIndex={0}
                                aria-label={shotsOpen ? '折叠该场景分镜' : '展开该场景分镜'}
                                data-testid={`scene-toggle-${sc.id}`}
                                onClick={(e) => { e.stopPropagation(); toggleSceneShots(sc.id); }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    toggleSceneShots(sc.id);
                                  }
                                }}
                                className="-ml-1 mr-0.5 inline-flex items-center justify-center cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-primary/60 rounded"
                              >
                                <ChevronRight className={cn('h-3 w-3 text-muted-foreground transition-transform', shotsOpen && 'rotate-90')} />
                              </span>
                              <span className="text-[11px] font-bold tracking-wide text-primary/80">SC{String(sc.sceneNo).padStart(2, '0')}</span>
                              <span className="text-xs truncate flex-1 min-w-0">{sc.title}</span>
                              <Badge variant="secondary" className="text-[10px] shrink-0">{scShots.length}镜</Badge>
                            </button>
                            {/* 分镜节点 */}
                            {shotsOpen && scShots.map((st) => (
                              <button
                                key={st.id}
                                type="button"
                                /* [v196-2] 供中栏滚动联动定位并让导航自动跟随 */
                                data-nav-shot={st.id}
                                onClick={() => {
                                  setSelectedEpisodeId(ep.id);
                                  setSelectedSceneId(sc.id);
                                  setSelectedShotId(st.id);
                                  /* [v84] 制作工作台已打开时：点分镜 = 工作台直接切到该镜头 */
                                  if (makeShotId) setMakeShotId(st.id);
                                  /* [v196] 中栏已是「全量连续滚动」→ 左树点击降级为定位到该分镜卡 */
                                  else scrollToKey(`[data-shot-card="${st.id}"]`);
                                }}
                                className={cn(
                                  'w-full flex items-center gap-2 pl-12 pr-3 py-1.5 text-left text-xs',
                                  selectedShotId === st.id
                                    ? 'bg-primary text-primary-foreground border-l-2 border-primary font-semibold'
                                    : 'border-l-2 border-transparent text-muted-foreground'
                                )}
                              >
                                <span className="font-mono font-bold tracking-wider">SB{String(st.shotNo).padStart(2, '0')}</span>
                                <span className="truncate flex-1 min-w-0">{st.title || st.shotSize}</span>
                                {st.videoStatus === 'done' && <span className="h-1.5 w-1.5 rounded-full bg-success shrink-0" />}
                              </button>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  );
                });
              })()}
            </div>
          </aside>

          {/* ===== 右侧: 顶部操作区 + 双卡片详情 / 页内嵌制作工作台 ===== */}
          {/* [v84] main 不再自己滚动：改为 flex 列容器，由内部（制作工作台 / 详情区）各自滚动 */}
          <main className="min-w-0 flex-1 min-h-0 flex flex-col">
            {loading ? (
              <div className="py-20 flex justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
            ) : makeShotId ? (
              /* [v80n] 页内嵌分镜制作工作台：[v82] 布局改为「外层左导航块固定 + 中间长滚动」，工作台内部不再分栏 */
              <ShotMakePanel
                projectId={project.id}
                aspectRatio={project.aspectRatio}
                /* [v262] 传项目分辨率：制作页的分辨率默认必须跟项目，
                   否则 480P 的项目进去默认按 720P 下单，每条静默多扣 120 积分 */
                videoResolution={project.videoResolution}
                episodes={episodes}
                shots={shots}
                targetShotId={makeShotId}
                onBack={() => setMakeShotId(null)}
                /* [v126c] silent=true：就地刷新不切 loading，避免 ShotMakePanel 被卸载重挂 → 滚动跳顶 / 本地状态丢 */
                onChanged={() => void load(undefined, true)}
              />
            ) : (
              <div ref={detailScrollRef} className="min-h-0 flex-1 space-y-6 overflow-y-auto lg:pr-1">
                {/* [v196] 中间区改成「全部内容一页滚动」：按 集 → 幕 → 分镜 顺序铺开全部分镜。
                    想看别的分镜直接往下滚，不必再到左侧导航逐条点击；左树点击降级为「定位到对应卡片」。
                    ⚠️ 幕头 sticky 吸附，滚动时始终知道自己在看哪一幕。 */}
                {detailGroups.length === 0 ? (
                  <Card><CardContent className="py-16 text-center space-y-3">
                    <Film className="h-10 w-10 mx-auto text-muted-foreground/40" />
                    <p className="text-sm text-muted-foreground">{search.trim() ? '没有匹配的分镜' : '当前项目还没有剧集'}</p>
                    {/* [v220-需求2补] 现在「有集但没幕」会走空集占位，这里只剩「一集都没有」的情况 */}
                    <p className="text-xs text-muted-foreground">可点顶部「剧集添加」建集，再在集下添加场景。</p>
                  </CardContent></Card>
                ) : (
                  detailGroups.map(({ episode: ep, scenes: epGroups }) => {
                    const epShotCount = epGroups.reduce((n, g) => n + g.shots.length, 0);
                    return (
                      <div key={ep.id} data-episode-wrap={ep.id} className="space-y-5">
                        {/* 集标题（轻量，不做吸附，避免和幕头抢位置） */}
                        <div className="flex items-center gap-2 px-1">
                          <Film className="h-3.5 w-3.5 text-primary shrink-0" />
                          <span className="text-xs font-bold tracking-wide text-primary shrink-0">E{String(ep.episodeNo).padStart(2, '0')}</span>
                          <span className="text-xs font-semibold truncate min-w-0">{ep.title || `第${ep.episodeNo}集`}</span>
                          <Badge variant="secondary" className="text-[10px] shrink-0 ml-auto">{epGroups.length}幕/{epShotCount}镜</Badge>
                        </div>

                        {epGroups.length === 0 ? (
                          /* [v220-需求2补] 空集占位：没有它，新建的集在中栏是一片空白（用户会以为没建成）。
                             这里同时给「添加场景」，且先选中本集，保证建出来的幕落在这一集下。 */
                          <div data-episode-empty={ep.id}
                            className="rounded-lg border border-dashed border-border px-4 py-8 text-center space-y-2">
                            <p className="text-xs text-muted-foreground">该集还没有场景</p>
                            <Button size="sm" variant="outline"
                              onClick={() => { setSelectedEpisodeId(ep.id); setSceneAddOpen(true); }}>
                              <Plus className="h-3 w-3 mr-1" />添加场景
                            </Button>
                          </div>
                        ) : epGroups.map(({ scene: sc, shots: scShots }) => (
                          <section key={sc.id} data-scene-wrap={sc.id} className="space-y-5">
                            {/* 幕头：sticky 吸附 + 幕级操作（原来在顶部操作条，现随幕走，避免「按钮操作的是哪一幕」歧义） */}
                            <div
                              data-scene-head={sc.id}
                              className="sticky top-0 z-10 rounded-lg border border-border bg-card/95 px-3 py-2 backdrop-blur"
                            >
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-bold text-primary truncate min-w-0">SC{String(sc.sceneNo).padStart(2, '0')}：{sc.title}</span>
                                <Badge variant="secondary" className="text-[10px] shrink-0">{scShots.length}镜</Badge>
                                <div className="ml-auto flex items-center gap-1 shrink-0">
                                  <Button variant="ghost" size="sm" className="h-7 w-7 p-0" title="重命名场景"
                                    onClick={() => { setSelectedSceneId(sc.id); setRenameScene(sc); setRenameTitle(sc.title); }}>
                                    <Pencil className="h-3.5 w-3.5" />
                                  </Button>
                                  {/* [v115] 删除场景入口（带系统内二次确认） */}
                                  <Button variant="ghost" size="sm" className="h-7 w-7 p-0 text-destructive hover:text-destructive" title="删除场景"
                                    onClick={() => { setSelectedSceneId(sc.id); setSceneDeleteOpen(true); }}>
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button variant="outline" size="sm" className="h-7 text-xs"
                                    onClick={() => { setSelectedEpisodeId(ep.id); setSelectedSceneId(sc.id); openGenDialog(ep.id); }}>
                                    <Sparkles className="h-3 w-3 mr-1" />分镜生成
                                  </Button>
                                  <Button variant="outline" size="sm" className="h-7 text-xs"
                                    onClick={() => { setSelectedEpisodeId(ep.id); setSelectedSceneId(sc.id); openAddShot(sc.id); }}>
                                    <Plus className="h-3 w-3 mr-1" />分镜添加
                                  </Button>
                                </div>
                              </div>
                            </div>

                            {scShots.map((shot) => {
                              const rows = charRowsOf(shot);
                              return (
                                /* [v197] 去掉 items-start：网格项默认 stretch，左右两卡才能等高。
                                   此前 items-start 让两卡各按自己内容高度排版 → 右侧对白长时比左侧高出一大截。 */
                                <div key={shot.id} data-shot-card={shot.id} className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                                  {/* ===== 左卡片: 视频预览 ===== */}
                                  <Card className="bg-gradient-to-b from-card to-muted/40 flex flex-col">
                                    {/* [v197] 改成 flex 列 + 操作条 mt-auto：卡片被拉高后多余空间留在
                                        「内容摘要」与「操作按钮」之间，按钮始终贴底，两卡视觉上齐平。 */}
                                    <CardContent className="p-4 h-full flex flex-col gap-3">
                                      {/* 头部: SB号 + 标题 + 刷新 */}
                                      <div className="flex items-center gap-2">
                                        <span className="text-sm font-bold font-mono text-primary shrink-0">SB{String(shot.shotNo).padStart(2, '0')}：{shot.title || shot.shotSize}</span>
                                        <Button variant="ghost" size="sm" className="h-7 w-7 p-0 ml-auto shrink-0" title="刷新视频状态" onClick={() => void refreshShot(shot)}>
                                          <RefreshCw className={cn('h-3.5 w-3.5', shot.videoStatus === 'generating' && 'animate-spin')} />
                                        </Button>
                                      </div>
                                      {/* 播放器 / 占位 */}
                                      <div className={cn('w-full mx-auto rounded-lg overflow-hidden border border-border bg-muted relative', previewMaxW, aspectClass)}>
                                        {shot.videoUrl ? (
                                          <video src={shot.videoUrl} controls preload="metadata" className="w-full h-full object-cover" />
                                        ) : shot.videoStatus === 'generating' ? (
                                          <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-muted-foreground">
                                            <Loader2 className="h-8 w-8 animate-spin text-primary" />
                                            <p className="text-xs">视频生成中 {shot.videoProgress ?? 0}%</p>
                                          </div>
                                        ) : (
                                          <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-muted-foreground">
                                            <VideoIcon className="h-8 w-8" />
                                            <p className="text-xs">暂无分镜视频</p>
                                          </div>
                                        )}
                                      </div>
                                      {/* 内容摘要 */}
                                      <p className="text-xs text-muted-foreground leading-relaxed line-clamp-3 min-h-8">
                                        {shot.visualDescription || shot.promptVideo || '暂无分镜内容摘要'}
                                      </p>
                                      {/* 底部操作: 制作 / 编辑 / 删除（原来「编辑」在顶部操作条，现随卡片走）
                                          [v197] mt-auto：卡片被右侧拉高时，按钮贴底而不是浮在半空 */}
                                      <div className="flex items-center gap-2 pt-1 mt-auto">
                                        <Button size="sm" className="flex-1" onClick={() => goMakeVideo(shot)}>
                                          <Sparkles className="h-3.5 w-3.5 mr-1" />
                                          {shot.videoStatus === 'done' ? '重新制作' : '制作'}
                                        </Button>
                                        <Button size="sm" variant="outline" title="编辑分镜"
                                          onClick={() => { setEditShot(shot); setEditForm(shotToForm(shot)); }}>
                                          <Pencil className="h-3.5 w-3.5 mr-1" />编辑
                                        </Button>
                                        <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" onClick={() => removeShot(shot.id)}>
                                          <Trash2 className="h-3.5 w-3.5 mr-1" />删除
                                        </Button>
                                      </div>
                                    </CardContent>
                                  </Card>

                                  {/* ===== 右卡片: 分镜详情 ===== */}
                                  <Card className="bg-gradient-to-b from-card to-muted/40">
                                    <CardContent className="p-4 space-y-4">
                                      {/* 标题 + 调度状态 */}
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <p className="text-sm font-bold truncate flex-1 min-w-0">分镜（SB{String(shot.shotNo).padStart(2, '0')}）：{shot.title || shot.shotSize}</p>
                                        <Link to={`/project/${project.id}`} className="text-xs text-primary hover:underline shrink-0">调度状态</Link>
                                        <Badge variant="outline" className={cn('shrink-0', statusBadge(shot.videoStatus))}>{STATUS_LABEL[shot.videoStatus] ?? shot.videoStatus}</Badge>
                                      </div>
                                      {/* 对白段落 */}
                                      <div className="rounded-lg border border-border bg-background/60 p-3 space-y-2 text-xs">
                                        <p className="font-semibold text-muted-foreground">对白</p>
                                        <p className="leading-relaxed text-pretty">{shot.dialogue || shot.originalDialogue || '（本分镜无对白）'}</p>
                                        {(shot.characterAction || shot.motionDescription) && (
                                          <p className="text-muted-foreground leading-relaxed">{shot.characterAction}{shot.motionDescription ? `；${shot.motionDescription}` : ''}</p>
                                        )}
                                      </div>
                                      {/* 角色表: 角色 / 起始状态 / 终止状态（等宽列 + 浅色分割线） */}
                                      <div className="rounded-lg border border-border bg-background/60 overflow-hidden">
                                        <p className="px-3 pt-3 pb-2 text-xs font-semibold text-muted-foreground">角色状态</p>
                                        {rows.length ? (
                                          <table className="w-full text-xs">
                                            <thead>
                                              <tr className="border-b border-border/60 text-muted-foreground">
                                                <th className="text-left font-medium px-3 py-2 w-1/4">角色</th>
                                                <th className="text-left font-medium px-3 py-2 w-[37.5%]">起始状态</th>
                                                <th className="text-left font-medium px-3 py-2 w-[37.5%]">终止状态</th>
                                              </tr>
                                            </thead>
                                            <tbody>
                                              {rows.map((r) => (
                                                <tr key={r.name} className="border-b border-border/40 last:border-0">
                                                  <td className="px-3 py-2 font-medium whitespace-nowrap">{r.name}</td>
                                                  <td className="px-3 py-2 text-muted-foreground">{r.start}</td>
                                                  <td className="px-3 py-2 text-muted-foreground">{r.end}</td>
                                                </tr>
                                              ))}
                                            </tbody>
                                          </table>
                                        ) : (
                                          <p className="px-3 pb-3 text-xs text-muted-foreground">本分镜暂无角色状态记录</p>
                                        )}
                                      </div>
                                      {/* 参数小结 */}
                                      <div className="grid grid-cols-2 gap-2 text-xs">
                                        <div className="rounded-md border border-border bg-background/60 p-2.5">
                                          <p className="text-muted-foreground mb-0.5">景别 / 运镜</p>
                                          <p className="font-medium">{shot.shotSize || '—'} / {shot.cameraMovement || '—'}</p>
                                        </div>
                                        <div className="rounded-md border border-border bg-background/60 p-2.5">
                                          <p className="text-muted-foreground mb-0.5">镜头时长</p>
                                          <p className="font-medium">{shot.durationSec}s</p>
                                        </div>
                                      </div>
                                      {/* [v271] 备注标记（钩子镜头 / 反应镜 / 定格悬念）——审核和排序时最有用的一列。
                                          只在该分镜真有标记时出现，不占固定高度；没装 skill 就是空的，不显示。 */}
                                      {shot.remark && (
                                        <div className="mt-2 flex flex-wrap gap-1">
                                          {shot.remark.split('/').map((t) => t.trim()).filter(Boolean).map((t) => (
                                            <Badge key={t} variant="secondary" className="text-[10px] font-normal">{t}</Badge>
                                          ))}
                                        </div>
                                      )}
                                    </CardContent>
                                  </Card>
                                </div>
                              );
                            })}
                          </section>
                        ))}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </main>
        </div>
      </div>

      {/* ===== 编辑弹窗（沿用旧表单） ===== */}
      <Dialog open={!!editShot} onOpenChange={(o) => !o && setEditShot(null)}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-2xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Camera className="h-4 w-4 text-primary" />
              编辑分镜 SB{editShot ? String(editShot.shotNo).padStart(2, '0') : '--'}
            </DialogTitle>
          </DialogHeader>
          {editForm && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>景别</Label>
                  <Select value={editForm.shotSize} onValueChange={(v) => setEditForm((f) => ({ ...f!, shotSize: v }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{SHOT_SIZES.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>运镜</Label>
                  <Select value={editForm.cameraMovement} onValueChange={(v) => setEditForm((f) => ({ ...f!, cameraMovement: v }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{MOVEMENTS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
              {/* [v271] skill 库的 5 个维度。装了 skill 才有值，也可以手工改。
                  用 Input 而不是 Select：词库由 skill 决定、会随 skill 改版变化，
                  在这里硬编码枚举会与 skill 冲突（两处词库不一致 → 改哪个都不对）。 */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2">
                  <Label>构图</Label>
                  <Input value={editForm.composition} onChange={(e) => setEditForm((f) => ({ ...f!, composition: e.target.value }))} placeholder="三分 / 中心 / 框架 / 对角线 / 上下分割" />
                </div>
                <div className="space-y-2">
                  <Label>光影色调</Label>
                  <Input value={editForm.lightingTone} onChange={(e) => setEditForm((f) => ({ ...f!, lightingTone: e.target.value }))} placeholder="冷调悬疑 / 暖调治愈 / 低饱和暗调" />
                </div>
                <div className="space-y-2">
                  <Label>转场</Label>
                  <Input value={editForm.transition} onChange={(e) => setEditForm((f) => ({ ...f!, transition: e.target.value }))} placeholder="硬切 / 淡入淡出 / 闪白跳切" />
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>漫画特效</Label>
                  <Input value={editForm.comicEffect} onChange={(e) => setEditForm((f) => ({ ...f!, comicEffect: e.target.value }))} placeholder="无 / 速度线 / 冲击线 / 冷汗" />
                </div>
                <div className="space-y-2">
                  <Label>备注标记</Label>
                  <Input value={editForm.remark} onChange={(e) => setEditForm((f) => ({ ...f!, remark: e.target.value }))} placeholder="钩子镜头 / 反应镜 / 定格悬念" />
                </div>
              </div>
              <div className="space-y-2">
                <Label>画面描述</Label>
                <Textarea value={editForm.visualDescription} onChange={(e) => setEditForm((f) => ({ ...f!, visualDescription: e.target.value }))} rows={2} placeholder="描述镜头画面" />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2"><Label>运动描述</Label><Textarea value={editForm.motionDescription} onChange={(e) => setEditForm((f) => ({ ...f!, motionDescription: e.target.value }))} rows={2} /></div>
                <div className="space-y-2"><Label>运镜描述</Label><Textarea value={editForm.cameraMovementDescription} onChange={(e) => setEditForm((f) => ({ ...f!, cameraMovementDescription: e.target.value }))} rows={2} /></div>
              </div>
              <div className="space-y-2">
                <Label>人物动作</Label>
                <Input value={editForm.characterAction} onChange={(e) => setEditForm((f) => ({ ...f!, characterAction: e.target.value }))} placeholder="角色动作描述" />
              </div>
              <div className="space-y-2">
                <Label>原文对白</Label>
                <Textarea value={editForm.originalDialogue} onChange={(e) => setEditForm((f) => ({ ...f!, originalDialogue: e.target.value }))} rows={2} placeholder="原文对白" />
              </div>
              <div className="space-y-2">
                <Label>对白（配音文本）</Label>
                <Textarea value={editForm.dialogue} onChange={(e) => setEditForm((f) => ({ ...f!, dialogue: e.target.value }))} rows={2} />
              </div>
              <div className="space-y-2">
                <Label>字幕文本</Label>
                <Input value={editForm.subtitleText} onChange={(e) => setEditForm((f) => ({ ...f!, subtitleText: e.target.value }))} />
              </div>
              {/* [v236c] 原本这里还有「TTS 音色 / 语速」两项，已移除：
                  ① 它们是重复配置（配音音色在成片工作台的配音面板里统一选）；
                  ② 产品不需要在分镜级别调配音参数，多一层只会让用户以为必须设。
                  保留时长——它参与分镜切分与视频时长，是分镜自身的属性。 */}
              <div className="space-y-2 max-w-[180px]">
                <Label>时长(秒)</Label>
                <Input type="number" step="0.5" value={editForm.durationSec} onChange={(e) => setEditForm((f) => ({ ...f!, durationSec: e.target.value }))} />
              </div>
              {/* v41(任务2): 角色状态编辑 */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2"><Label>起始角色状态</Label><Textarea rows={2} placeholder="格式：角色名：状态描述（多角色换行或分号分隔）" value={editShot?.startCharacterState ?? ''} onChange={(e) => setEditShot((s) => (s ? { ...s, startCharacterState: e.target.value } : s))} /></div>
                <div className="space-y-2"><Label>终止角色状态</Label><Textarea rows={2} placeholder="格式：角色名：状态描述" value={editShot?.endCharacterState ?? ''} onChange={(e) => setEditShot((s) => (s ? { ...s, endCharacterState: e.target.value } : s))} /></div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditShot(null)}>取消</Button>
            <Button onClick={saveEdit} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ===== v41(任务2): 添加分镜弹窗 ===== */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Plus className="h-4 w-4 text-primary" />添加分镜</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {currentScene && (
              <p className="text-xs text-muted-foreground">目标场景：SC{String(currentScene.sceneNo).padStart(2, '0')}：{currentScene.title}（剧集 {currentEpisode?.episodeNo ?? '--'}）</p>
            )}
            <div className="space-y-2">
              <Label>分镜名称 <span className="text-destructive">*</span></Label>
              <Input value={addForm.title} onChange={(e) => setAddForm((f) => ({ ...f, title: e.target.value }))} placeholder="如：林荫漫步" />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>分镜序号</Label>
                <Input type="number" min={1} value={addForm.shotNo} onChange={(e) => setAddForm((f) => ({ ...f, shotNo: e.target.value }))} placeholder="自动建议，可修改" />
              </div>
              <div className="space-y-2">
                <Label>镜头时长（秒）</Label>
                <Input type="number" step="0.5" min={0.5} value={addForm.durationSec} onChange={(e) => setAddForm((f) => ({ ...f, durationSec: e.target.value }))} />
              </div>
            </div>
            <div className="space-y-2">
              <Label>提示词 / 分镜内容</Label>
              <Textarea rows={3} value={addForm.prompt} onChange={(e) => setAddForm((f) => ({ ...f, prompt: e.target.value }))} placeholder="描述画面内容、氛围、动作等（生成视频的提示词）" />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2"><Label>起始角色状态（可选）</Label><Textarea rows={2} value={addForm.startCharacterState} onChange={(e) => setAddForm((f) => ({ ...f, startCharacterState: e.target.value }))} placeholder="格式：角色名：状态" /></div>
              <div className="space-y-2"><Label>终止角色状态（可选）</Label><Textarea rows={2} value={addForm.endCharacterState} onChange={(e) => setAddForm((f) => ({ ...f, endCharacterState: e.target.value }))} placeholder="格式：角色名：状态" /></div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>取消</Button>
            <Button onClick={() => void submitAddShot()} disabled={adding || !addForm.title.trim()}>
              {adding ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}提交
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ===== v41(任务3): 分镜生成弹窗 ===== */}
      <Dialog open={genOpen} onOpenChange={(o) => { setGenOpen(o); if (!o) setGenAck(false); }}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-2xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-balance">剧集 {currentEpisode?.episodeNo ?? '--'}：{currentEpisode?.title ?? ''} - 生成分镜脚本</DialogTitle>
          </DialogHeader>
          {/* v43(任务2): 上游渠道繁忙橙色提示条 */}
          <ChannelBusyBanner show={genChannelBusy} />
          {/* 红色警告条 */}
          <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2.5 flex items-start gap-2">
            <span className="text-destructive shrink-0 leading-5">⚠</span>
            <p className="text-xs text-destructive font-medium leading-5">注意：分镜生成后，该剧集下现有分镜及其视频内容会被替换。</p>
          </div>
          <div className="space-y-4">
            {/* 剧集参数 */}
            <div>
              <p className="text-xs font-semibold text-muted-foreground mb-2">剧集参数</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>目标时长（秒）<span className="text-destructive">*</span></Label>
                  <Input type="number" min={1} value={genForm.targetDuration} onChange={(e) => setGenForm((f) => ({ ...f, targetDuration: e.target.value }))} placeholder="剧集总时长" />
                </div>
                <div className="space-y-2">
                  <Label>对白语速</Label>
                  <Select value={genForm.dialogueSpeed} onValueChange={(v) => setGenForm((f) => ({ ...f, dialogueSpeed: v }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{SPEED_OPTIONS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
              {/* [v273] 本集时长估算：点生成之前就把「剧本内容量 vs 设定时长」摊开。
                  纯算术、不扣费；无剧本时整块不渲染（不占位、不出「0 秒」这种噪音）。 */}
              {durEst && durEst.dialogueLines > 0 ? (
                <div className="mt-2 space-y-0.5">
                  <p className="text-[11px] leading-5 text-muted-foreground">
                    本集 {durEst.dialogueLines} 句对白（约 {durEst.dialogueChars} 字），按 {durEst.charsPerSecond} 字/秒读，
                    台词 {fmtDur(durEst.speechSeconds)}；按「每分镜 3-4 句」切 {durEst.shotCount} 个分镜
                    （平均每分镜 {Math.round(durEst.dialogueChars / durEst.shotCount)} 字 ≈ {Math.round(durEst.speechSeconds / durEst.shotCount)} 秒），
                    成片约 <span className="font-medium text-foreground">{fmtDur(durEst.estimatedSeconds)}</span>
                    <span className="text-muted-foreground/70">（{fmtDur(durEst.minSeconds)} ~ {fmtDur(durEst.maxSeconds)}）</span>
                  </p>
                  {/* [v275] 🔴 这里原来写的是「按每分镜 X 秒切 N 个分镜」——**错的**，暗示了因果。
                      从 v149 起分镜数只由「每分镜 3-4 句」决定，跟分镜目标时长完全无关：
                      目标 10 秒还是 15 秒，11 个分镜都不会变。用户看到「按 10 秒切 11 个」会以为是自己调出来的。
                      真正受目标时长影响的是「单个分镜多长」——目标小于台词读得完的时间时，
                      后端 resolveShotDuration 会按「读得完」撑长，所以这里直接说出来。 */}
                  {durEst.shotCount > 0 && Number(genForm.shotAvgDuration) > 0
                    && durEst.speechSeconds / durEst.shotCount > Number(genForm.shotAvgDuration) ? (
                    <p className="text-[11px] leading-5 text-muted-foreground">
                      目标每分镜 {genForm.shotAvgDuration} 秒读不完这些台词，实际会被撑到约 {Math.round(durEst.speechSeconds / durEst.shotCount)} 秒
                    </p>
                  ) : null}
                  {durEst.deviationRatio != null && Math.abs(durEst.deviationRatio) > 0.3 ? (
                    <p className="text-[11px] leading-5 text-amber-600 dark:text-amber-400">
                      与设定的 {Math.round(durEst.targetDuration ?? 0)} 秒差得多：
                      {durEst.deviationRatio > 0
                        ? `实际是设定值的 ${(durEst.deviationRatio + 1).toFixed(1)} 倍，建议调到 ${Math.round(durEst.estimatedSeconds)} 秒左右`
                        : `只到设定值的 ${Math.round((durEst.deviationRatio + 1) * 100)}%，可以调低或增加剧情`}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
            {/* 分镜时长（每个分镜） */}
            <div>
              <p className="text-xs font-semibold text-muted-foreground mb-2">分镜时长（每个分镜）</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2"><Label>目标时长（秒）</Label><Input type="number" step="0.5" min={0.5} value={genForm.shotAvgDuration} onChange={(e) => setGenForm((f) => ({ ...f, shotAvgDuration: e.target.value }))} /></div>
                <div className="space-y-2"><Label>最大时长（秒）</Label><Input type="number" step="0.5" min={0.5} value={genForm.shotMaxDuration} onChange={(e) => setGenForm((f) => ({ ...f, shotMaxDuration: e.target.value }))} /></div>
              </div>
            </div>
            {/* 镜头时长（每个镜头） */}
            <div>
              <p className="text-xs font-semibold text-muted-foreground mb-2">镜头时长（每个镜头）</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2"><Label>目标时长（秒）</Label><Input type="number" step="0.5" min={0.5} value={genForm.lensAvgDuration} onChange={(e) => setGenForm((f) => ({ ...f, lensAvgDuration: e.target.value }))} /></div>
                <div className="space-y-2"><Label>最大时长（秒）</Label><Input type="number" step="0.5" min={0.5} value={genForm.lensMaxDuration} onChange={(e) => setGenForm((f) => ({ ...f, lensMaxDuration: e.target.value }))} /></div>
              </div>
            </div>
            {/* 分镜数量（SB）—— 注意：这里控制的是「分镜（SB）」，不是「镜头（SH）」 */}
            <div>
              <p className="text-xs font-semibold text-muted-foreground mb-2">分镜数量（SB）</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>分镜数量</Label>
                  <Select value={genForm.shotCountLimit} onValueChange={(v) => setGenForm((f) => ({ ...f, shotCountLimit: v }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{COUNT_OPTIONS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground">控制「分镜（SB）」的数量。选「自动」时按每幕对白字数自动分配，对白长的幕分到更多分镜、每幕至少 1 个</p>
                </div>
                {genForm.shotCountLimit === '-1' && (
                  <div className="space-y-2">
                    <Label>自定义数量</Label>
                    <Input type="number" min={1} value={genForm.customShotCount} onChange={(e) => setGenForm((f) => ({ ...f, customShotCount: e.target.value }))} placeholder="输入分镜数量" />
                  </div>
                )}
                <div className="space-y-2 md:col-span-2">
                  <Label>LLM 模型</Label>
                  <Select value={genForm.model} onValueChange={(v) => setGenForm((f) => ({ ...f, model: v }))}>
                    <SelectTrigger><SelectValue placeholder={chatModels.length ? '选择模型' : '暂无可用 chat 模型'} /></SelectTrigger>
                    <SelectContent>
                      {chatModels.length
                        ? chatModels.map((m) => <SelectItem key={m.code} value={m.code}>{m.name}{m.simulated ? '（演示）' : ''}</SelectItem>)
                        : <SelectItem value="none" disabled>暂无可用模型，将使用本地拆分器</SelectItem>}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>
            {/* 输入提示词 */}
            <div className="space-y-2">
              <Label>输入提示词（可选）</Label>
              <Textarea rows={3} value={genForm.prompt} onChange={(e) => setGenForm((f) => ({ ...f, prompt: e.target.value }))} placeholder="补充说明或指导分镜脚本生成，如节奏要求、重点场面等" />
            </div>
            {/* 后台执行勾选（[资产库增强] 对齐资产生成：登记任务并关弹窗后台跑） */}
            <label className="flex items-start gap-2 rounded-md border border-border bg-muted/40 p-3 cursor-pointer select-none">
              <Checkbox checked={genBackground} onCheckedChange={(v) => setGenBackground(v === true)} className="mt-0.5" />
              <span className="text-xs leading-5">
                <b>后台执行</b>：提交后立即关闭本弹窗，分镜在任务中心后台生成；完成后自动刷新并提醒，无需等待
              </span>
            </label>
            {/* 确认勾选 */}
            <label className="flex items-start gap-2 rounded-md border border-border bg-muted/40 p-3 cursor-pointer select-none">
              <Checkbox checked={genAck} onCheckedChange={(v) => setGenAck(v === true)} className="mt-0.5" />
              <span className="text-xs leading-5">我已知晓现有分镜将被替换</span>
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setGenOpen(false); setGenAck(false); }}>取消</Button>
            <Button onClick={() => void submitGenShots()} disabled={!genAck || genRunning}>
              {genRunning ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
              {genRunning ? '生成中…' : genBackground ? '后台开始生成' : '提交生成'}
              {/* [v258] 分镜脚本按 token 实扣（流水 avg 25.5，min 2 / max 82）→ 只能给「约」，按集计 */}
              {!genRunning && <CostTag credits={CREDIT_APPROX.storyboardPerEpisode} approx suffix="/集" />}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ===== [V10] 一键生成确认弹窗 =====
          一条流水线跑完 分镜 → 镜头 → 资产 → 提示词 → 视频，全程后端执行，
          关掉页面也继续，可在右侧任务列表按流程暂停/继续。 */}
      <Dialog open={oneClickOpen} onOpenChange={(o) => { setOneClickOpen(o); if (!o) setOcAck(false); }}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-2xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-balance">
              一键生成 · 剧集 {currentEpisode?.episodeNo ?? '--'}：{currentEpisode?.title ?? ''}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 text-sm">
            {/* ===== [V12-问题1] 起点阶段：跳过已经做完的步骤，从中间某步开始跑 =====
                用户场景：「分镜和分镜镜头已经生成好了，想一键自动匹配资产 + 提提示词 + 视频 + 合成」。
                选项按当前剧集的实际数据禁用（没分镜就不能从资产开始；没镜头就不能从资产/提示词开始…）。 */}
            <div className="space-y-2">
              <Label>从哪一步开始</Label>
              <Select value={ocStartStage} onValueChange={onOcStartStageChange}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {OC_START_STAGES.map((s) => (
                    <SelectItem key={s.value} value={s.value}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {OC_START_STAGES.find((s) => s.value === ocStartStage)?.desc}
                {ocReady ? `（当前剧集：${ocReady.shotCount} 个分镜 / ${ocReady.lensCount} 个已有镜头 / ${ocReady.promptCount} 个已有提示词 / ${ocReady.videoCount} 个已出片）` : ''}
              </p>
            </div>
            {/* ===== [V11] 终点阶段：用户可截断流程（只要分镜/镜头时不必跑视频） ===== */}
            <div className="space-y-2">
              <Label>跑到哪一步为止</Label>
              <Select value={ocLastStage} onValueChange={onOcLastStageChange}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {OC_LAST_STAGES.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {/* [V13] 「组装成片」的静态 desc 写的是「前面全跑」，但起点晚于分镜时前面并不跑 ——
                    必须按当前起点动态给措辞，否则用户在「从组装成片开始」下会看到
                    「前面全跑，视频跑完后自动合成一条成片」这种与实际相反的说明。 */}
                {ocLastStage === 'compose' && !stageWithin(ocStartStage, 'storyboard')
                  ? '用该剧集已出片的视频直接合成一条成片，不重跑前面已完成的步骤。'
                  : OC_LAST_STAGES.find((s) => s.value === ocLastStage)?.desc}
              </p>
            </div>
            {/* 执行顺序说明（按所选起点/终点动态列出实际会跑的步骤）
                [V13] 起点判断从 `!stageReaches(start, next)` 改为 `stageWithin(start, 本步)`：
                原写法在「起点=组装成片」时会把「生成视频」也列进来（video 早于 compose，
                `!stageReaches('compose','video')` = false 反而漏判），执行清单会与实际不符。 */}
            <div className="rounded-md border border-border bg-muted/40 px-3 py-2.5 text-xs leading-relaxed">
              <div className="font-medium mb-1">将按顺序自动执行：</div>
              <ol className="list-decimal ml-4 space-y-0.5 text-muted-foreground">
                {stageReaches(ocLastStage, 'storyboard') && stageWithin(ocStartStage, 'storyboard') && (
                  <li>生成分镜（覆盖{selectedEpisodeId ? '当前剧集' : '第一集'}现有分镜）</li>
                )}
                {stageReaches(ocLastStage, 'lens') && stageWithin(ocStartStage, 'lens') && <li>生成分镜镜头</li>}
                {stageReaches(ocLastStage, 'asset') && stageWithin(ocStartStage, 'asset') && <li>自动匹配资产（写入参考图）</li>}
                {stageReaches(ocLastStage, 'prompt') && stageWithin(ocStartStage, 'prompt') && <li>提取视频提示词</li>}
                {stageReaches(ocLastStage, 'video') && stageWithin(ocStartStage, 'video') && <li>生成视频</li>}
                {ocLastStage === 'compose' && stageWithin(ocStartStage, 'compose') && <li>组装成片（{ocRenderWithVoice ? '混入配音' : '不混入配音'}）</li>}
              </ol>
              {ocLastStage !== 'compose' && (
                <p className="mt-1.5 text-muted-foreground">跑到「{OC_LAST_STAGES.find((s) => s.value === ocLastStage)?.label}」后自动结束。</p>
              )}
            </div>
            {/* 红色警告：按起点/终点动态说明会被替换/生成的内容 —— 起点不是分镜时不覆盖分镜，措辞要跟着变。
                [V13] 起点=组装成片时，既不动分镜也不重跑视频（只读已出片素材），措辞必须单独给，
                不能再沿用「已有视频会被重新生成」这句，否则会吓到用户以为要重新花 180 积分/条。 */}
            <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2.5 flex items-start gap-2">
              <span className="text-destructive shrink-0 leading-5">⚠</span>
              <p className="text-xs text-destructive font-medium leading-5">
                {ocStartStage === 'storyboard'
                  ? `该剧集下现有分镜${stageReaches(ocLastStage, 'video') ? '及其视频内容' : ''}会被替换。`
                  : ocStartStage === 'compose'
                    ? '将从「组装成片」开始跑：用该剧集已出片的视频直接合成成片，不重新生成分镜与视频（不会重复扣积分）。'
                    : `将从「${OC_START_STAGES.find((s) => s.value === ocStartStage)?.label.replace(/^从/, '').replace(/开始$/, '')}」开始跑，前面已完成的步骤不会被覆盖；${stageReaches(ocLastStage, 'video') ? '该剧集下已有视频会被重新生成。' : ''}`}
              </p>
            </div>

            {/* ===== [v156-问题2] 分镜生成参数（用户可确认/修改） =====
                [V13] 按「本次真的会跑哪些阶段」收起：起点晚于分镜时，剧集/分镜/镜头/数量参数
                完全不参与执行，显示出来只会让用户以为要重跑一遍（且误以为要重新扣费）。 */}
            {stageWithin(ocStartStage, 'storyboard') && (
            <div>
              <p className="text-xs font-semibold text-muted-foreground mb-2">剧集参数</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>目标时长（秒）<span className="text-destructive">*</span></Label>
                  <Input type="number" min={1} value={ocForm.targetDuration} onChange={(e) => setOcForm((f) => ({ ...f, targetDuration: e.target.value }))} placeholder="剧集总时长" />
                </div>
                <div className="space-y-2">
                  <Label>对白语速</Label>
                  <Select value={ocForm.dialogueSpeed} onValueChange={(v) => setOcForm((f) => ({ ...f, dialogueSpeed: v }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{SPEED_OPTIONS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
            </div>
            )}
            {stageWithin(ocStartStage, 'storyboard') && (
            <div>
              <p className="text-xs font-semibold text-muted-foreground mb-2">分镜时长（每个分镜）</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2"><Label>目标时长（秒）</Label><Input type="number" step="0.5" min={0.5} value={ocForm.shotAvgDuration} onChange={(e) => setOcForm((f) => ({ ...f, shotAvgDuration: e.target.value }))} /></div>
                <div className="space-y-2"><Label>最大时长（秒）</Label><Input type="number" step="0.5" min={0.5} value={ocForm.shotMaxDuration} onChange={(e) => setOcForm((f) => ({ ...f, shotMaxDuration: e.target.value }))} /></div>
              </div>
            </div>
            )}
            {stageWithin(ocStartStage, 'lens') && (
            <div>
              <p className="text-xs font-semibold text-muted-foreground mb-2">镜头时长（每个镜头）</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2"><Label>目标时长（秒）</Label><Input type="number" step="0.5" min={0.5} value={ocForm.lensAvgDuration} onChange={(e) => setOcForm((f) => ({ ...f, lensAvgDuration: e.target.value }))} /></div>
                <div className="space-y-2"><Label>最大时长（秒）</Label><Input type="number" step="0.5" min={0.5} value={ocForm.lensMaxDuration} onChange={(e) => setOcForm((f) => ({ ...f, lensMaxDuration: e.target.value }))} /></div>
              </div>
            </div>
            )}
            {stageWithin(ocStartStage, 'storyboard') && (
            <div>
              <p className="text-xs font-semibold text-muted-foreground mb-2">分镜数量（SB）</p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Select value={ocForm.shotCountLimit} onValueChange={(v) => setOcForm((f) => ({ ...f, shotCountLimit: v }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{COUNT_OPTIONS.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                {ocForm.shotCountLimit === '-1' && (
                  <div className="space-y-2">
                    <Label>自定义分镜数量</Label>
                    <Input type="number" min={1} value={ocForm.customShotCount} onChange={(e) => setOcForm((f) => ({ ...f, customShotCount: e.target.value }))} placeholder="输入分镜数量" />
                  </div>
                )}
              </div>
            </div>
            )}

            {/* ===== LLM 模型 / 视频参数 / 提示词 =====
                [V13] 三项各自按「本次是否会用到」判断：
                · LLM 模型 → 只要还会跑分镜/镜头/提示词（任一）就有用；
                · 视频模型/分辨率 → 只在真的会提交视频时才有用（起点晚于 video 时不用）；
                · 提示词输入框 → 只在会跑分镜生成时作为「补充说明」传给 LLM。 */}
            {stageWithin(ocStartStage, 'prompt') && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>LLM 模型（分镜脚本 / 分镜镜头）</Label>
                <Select value={ocForm.model} onValueChange={(v) => setOcForm((f) => ({ ...f, model: v }))}>
                  <SelectTrigger><SelectValue placeholder={chatModels.length ? '选择模型' : '暂无可用 chat 模型'} /></SelectTrigger>
                  <SelectContent>
                    {chatModels.length
                      ? chatModels.map((m) => <SelectItem key={m.code} value={m.code}>{m.name}{m.isDefault ? '（默认）' : ''}{m.simulated ? '（演示）' : ''}</SelectItem>)
                      : <SelectItem value="none" disabled>暂无可用模型</SelectItem>}
                  </SelectContent>
                </Select>
              </div>
              {/* [V11] 终点不到视频生成时，视频模型 / 分辨率无意义 → 隐藏（compose 终点含视频，需显示）
                  [V13] 起点晚于 video（= assemble 起点）时同理隐藏 —— 本次不会提交任何视频任务。 */}
              {stageReaches(ocLastStage, 'video') && stageWithin(ocStartStage, 'video') && (
                <>
                  <div className="space-y-2">
                    <Label>视频模型</Label>
                    <Select value={ocVideoModel} onValueChange={setOcVideoModel}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {videoModels.length
                          ? videoModels.map((m) => <SelectItem key={m.code} value={m.code}>{m.name}{m.isDefault ? '（默认）' : ''}</SelectItem>)
                          : <SelectItem value={ONE_CLICK_VIDEO_MODEL}>{ONE_CLICK_VIDEO_MODEL}</SelectItem>}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>分辨率</Label>
                    <Select value={ocResolution} onValueChange={setOcResolution}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {VIDEO_RESOLUTIONS.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </>
              )}
            </div>
            )}
            {/* [V11-②] 组装成片选项：终点含「组装成片」时才出现；混入配音默认**不勾选**（用户明确要求） */}
            {ocLastStage === 'compose' && (
              <label className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2.5 cursor-pointer select-none">
                <Checkbox checked={ocRenderWithVoice} onCheckedChange={(v) => setOcRenderWithVoice(v === true)} className="mt-0.5" />
                <span className="text-xs leading-5">组装成片时混入配音音轨</span>
              </label>
            )}
            {/* [V13] 输入提示词只在会跑「分镜生成」时才作为补充说明传给 LLM；
                起点晚于 storyboard 时该字段无人读取，显示出来只会误导用户以为要重跑分镜。 */}
            {stageWithin(ocStartStage, 'storyboard') && (
            <div className="space-y-2">
              <Label>输入提示词（可选）</Label>
              <Textarea rows={3} value={ocForm.prompt} onChange={(e) => setOcForm((f) => ({ ...f, prompt: e.target.value }))} placeholder="补充说明或指导分镜脚本生成，如节奏要求、重点场面等" />
            </div>
            )}

            {/* [V13] 耗时提示按实际会跑的阶段给 —— 只拼成片时不能再吓唬用户「可能需要数十分钟」。 */}
            <p className="text-xs text-muted-foreground leading-relaxed">
              {ocStartStage === 'compose' && ocLastStage === 'compose'
                ? '组装成片只需拼接已出片的视频，通常 1~3 分钟即可完成，可关闭页面，进度见右侧任务列表。'
                : <>
                    {stageWithin(ocStartStage, 'lens') && stageReaches(ocLastStage, 'lens')
                      && '分镜镜头生成较慢（每个分镜需一次大模型调用），整集可能需要数十分钟。'}
                    流程在后台运行，可关闭页面，进度见右侧任务列表，可随时暂停 / 继续。
                  </>}
            </p>
            {/* [v156-问题2] 显式确认，避免误点直接覆盖整集 */}
            <label className="flex items-start gap-2 rounded-md border border-border bg-muted/40 p-3 cursor-pointer select-none">
              <Checkbox checked={ocAck} onCheckedChange={(v) => setOcAck(v === true)} className="mt-0.5" />
              <span className="text-xs leading-5">
                {ocStartStage === 'storyboard'
                  ? `我已知晓现有分镜${stageReaches(ocLastStage, 'video') ? '及其视频' : ''}将被替换，并确认以上参数`
                  : ocStartStage === 'compose'
                    ? '我已知晓将用已有视频直接合成成片（不重生成分镜与视频），并确认以上参数'
                    : `我已知晓将跳过已完成的步骤（不覆盖分镜），并确认以上参数${stageReaches(ocLastStage, 'video') ? '（已有视频会被重新生成）' : ''}`}
              </span>
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setOneClickOpen(false); setOcAck(false); }}>取消</Button>
            <Button onClick={() => void submitOneClick()} disabled={!ocAck || pipelineRunning}>
              {pipelineRunning ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Sparkles className="h-4 w-4 mr-2" />}
              {pipelineRunning ? '启动中…' : '开始一键生成'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!renameScene} onOpenChange={(o) => !o && setRenameScene(null)}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-sm">
          <DialogHeader><DialogTitle>重命名场景</DialogTitle></DialogHeader>
          <div className="space-y-2">
            <Label>场景名称</Label>
            <Input value={renameTitle} onChange={(e) => setRenameTitle(e.target.value)} placeholder="如：小路" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameScene(null)}>取消</Button>
            <Button onClick={() => void submitRenameScene()} disabled={renaming}>
              {renaming ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}确定
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ===== [v220-需求2] 剧集添加弹窗 ===== */}
      <Dialog open={episodeAddOpen} onOpenChange={setEpisodeAddOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-sm">
          <DialogHeader><DialogTitle>添加剧集</DialogTitle></DialogHeader>
          <div className="space-y-2">
            <Label>剧集名称</Label>
            <Input
              data-testid="episode-add-title"
              value={episodeAddTitle}
              onChange={(e) => setEpisodeAddTitle(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void submitAddEpisode(); }}
              placeholder="留空则为「第N集」"
            />
            <p className="text-xs text-muted-foreground">编号自动接在最后一集之后。建好后会自动选中它，接着点「场景添加」就会挂到这一集下。</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEpisodeAddOpen(false)}>取消</Button>
            <Button onClick={() => void submitAddEpisode()} disabled={episodeAdding}>
              {episodeAdding ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}确定
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ===== v41(任务1): 场景添加弹窗 ===== */}
      <Dialog open={sceneAddOpen} onOpenChange={setSceneAddOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-sm">
          <DialogHeader><DialogTitle>添加场景</DialogTitle></DialogHeader>
          <div className="space-y-2">
            <Label>场景名称</Label>
            <Input value={sceneAddTitle} onChange={(e) => setSceneAddTitle(e.target.value)} placeholder="如：小路" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSceneAddOpen(false)}>取消</Button>
            <Button onClick={() => void submitAddScene()} disabled={sceneAdding || !sceneAddTitle.trim()}>
              {sceneAdding ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}确定
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ===== [v115] 删除场景确认弹窗 ===== */}
      <Dialog open={sceneDeleteOpen} onOpenChange={setSceneDeleteOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-sm">
          <DialogHeader><DialogTitle>确认删除场景</DialogTitle></DialogHeader>
          <div className="space-y-1.5 text-sm">
            <p>确定要删除场景 <span className="font-semibold text-destructive">SC{currentScene ? String(currentScene.sceneNo).padStart(2, '0') : '--'}：{currentScene?.title ?? ''}</span> 吗？</p>
            <p className="text-xs text-muted-foreground">该场景下的 {sceneShots.length} 条分镜及其视频/镜头数据将一并删除，此操作不可恢复。</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSceneDeleteOpen(false)}>取消</Button>
            <Button variant="destructive" onClick={() => void submitDeleteScene()} disabled={sceneDeleting}>
              {sceneDeleting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ===== v80m: 项目信息弹窗（项目名称 + 项目背景） ===== */}
      {/* [v162] 点10：原为只读展示 script.logline，现改为可编辑 —— 直接读写项目级
          projects.logline（一句话概括）与 projects.background（项目背景 / 世界观），
          生成剧本时后端 ScriptGenService 会把两者作为【项目设定】拼进 prompt。 */}
      <Dialog open={projInfoOpen} onOpenChange={setProjInfoOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
          <DialogHeader><DialogTitle>项目信息</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>项目名称</Label>
              <Input
                value={project?.name ?? ''}
                onChange={(e) => project && updateProject(project.id, { name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              {/* [v185] 输入框绑 loglineOriginal（用户原话列，AI 永不写入）。
                  原先绑 logline 时 AI 结果会回写进这一列 → 输入框被追加 AI 内容、越滚越长。 */}
              <Label>一句话概括（Logline）</Label>
              <Textarea
                rows={2}
                value={project?.loglineOriginal ?? ''}
                onChange={(e) => project && updateProject(project.id, { loglineOriginal: e.target.value })}
                placeholder="用一句话说清故事核心。"
              />
            </div>
            <div className="space-y-1.5">
              <Label>项目背景 / 世界观</Label>
              <Textarea
                rows={6}
                value={project?.backgroundOriginal ?? ''}
                onChange={(e) => project && updateProject(project.id, { backgroundOriginal: e.target.value })}
                placeholder="故事发生的时代背景、世界观设定、核心规则……"
              />
            </div>
            {/* [v185] AI 走向只读区（原话置顶 + AI 结果附在下面）。
                数据源 script.content.brainstorm，每轮生成整体替换（不累积）。
                只读的原因同 ScriptEditPage：AI 内容混进可编辑框 → 用户改一次就被当原话沉淀。 */}
            {!!project?.script?.brainstorm && (
              <div className="space-y-1.5 rounded-lg border border-border bg-muted/40 p-3">
                <Label className="text-xs text-muted-foreground">AI 重构结论（只读，每次生成会整体替换）</Label>
                <div className="max-h-48 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap text-foreground/80">
                  {project.script.brainstorm}
                </div>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setProjInfoOpen(false)}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
