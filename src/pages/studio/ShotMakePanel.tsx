/* [v81] 分镜制作工作台（页内嵌组件，针对单个镜头做视频制作）：
 *   - [v82] 删除左栏「导航卡」（项目/镜头信息）：视频预览框左边的信息全部去掉
 *   - [v82] 顶部信息块：「返回分镜管理」按钮 + 镜头信息合并为一块（对齐资产工作台顶部信息栏），中栏塌缩为单列长滚动（滚动交给外层 main）
 *   - [v83] 顶部信息块精简：只留「返回分镜管理」+「SB号：标题」（放大为粗体主标题）+ 状态徽标；
 *     去掉「分镜制作 · 项目名」与右侧「比例·分辨率 / SC场景 / 历史数」（比例·分辨率在下方参数卡仍显示）
 *   - 中栏（长滚动）：视频预览（左浮历史缩略图列 + 右上候选/批准/拒绝审核按钮组，对齐资产工作台）
 *     + 文生/图生切换 + 模型/比例/分辨率/时长/运镜 + 提示词编辑 + LLM 扩写
 *   - [v81] 删除右栏「镜头任务进度 + 历史生成」两块：历史缩略图列移到预览区左侧，审核操作放预览区右上
 *   - 视频生成核心逻辑：提交 → 轮询 → 进度 → 历史（[v231] 原 VideoWorkbenchPage 已删除，本组件是唯一入口）
 *   - 支持定位：父组件点「制作」时传 targetShotId，进入后自动选中该分镜；
 *     [v84] 点左侧「分镜导航」里的分镜会改 targetShotId → 工作台直接切到该镜头
 *   - [v84] 布局：顶部信息块 shrink-0 固定，其下全部块（预览 + 生成参数）收进中栏内部滚动区；
 *     外层页面高度锁定（StoryboardManagePage 用 lg:h-[calc(100vh-4rem)] + overflow-hidden），
 *     页面不再整体滚动 → 左侧「分镜导航」高度固定、不随内容滚动；切换镜头时重置历史缩略图选中下标
 *   - [v86] 预览区对齐资产工作台：① 历史缩略图从「左侧独立浅色列」改为预览框内**左上浮层**（暗底毛玻璃 / 透明背景）；
 *     ② 候选/拒绝/批准 **常态显示**（未点缩略图时作用于当前主视频对应的历史项，无历史记录才禁用）；
 *     ③ 右上浮层按钮组 = 刷新 · 全屏 → 下载（**无「上传」**，下载占左位）→ 候选 · 拒绝 → 批准（绿色宽按钮）
 *   - [v89] 「分镜镜头」面板 = **当前分镜（SB01）的镜头（SH01/SH02...）列表**（独立一块 Card，在预览卡下方）：
 *     生成/列表都针对当前分镜；点镜头只展开该镜头详情（**不切换工作台分镜、不带动左侧导航**）；
 *     「镜头生成」= 按分镜内容用 LLM 拆镜头（数量/模型/补充提示词，会替换现有镜头）；字段改完点「保存」才写库
 *   - [v126] 「分镜视频提示词」编辑态：点「编辑」后提示词框右上角浮出透明底 **✓（保存）** 与 **✕（取消编辑）**图标按钮；
 *     并修掉「改了提示词、生成完视频提示词不见了」——此前提示词只写本地 state 从不落库，
 *     panel 一重挂载（返回列表再进制作 / 刷新）即回退 DB 旧值。现由 ✓ 显式保存 + 生成时后端写回 `prompt_video` 双保险。
 */

import {
  AlertCircle, ArrowLeft, Camera, Check, CheckCircle2, ChevronDown, ChevronUp, Clapperboard, Clock3, Download, Film, Image as ImageIcon, Loader2, Maximize2,
  Pencil, Play, Plus, RefreshCw, Sparkles, Square, Trash2, Upload, Video, Wand2, X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { AssetPickerDialog } from '@/components/assets/AssetPickerDialog';
import { ChannelBusyBanner } from '@/components/common/ChannelBusyBanner';
/* [v258] 按钮内积分消耗标签（口径见 CostTag.tsx 顶部注释） */
import { CostTag, videoUnit } from '@/components/common/CostTag';
import { FloatBtn, FloatLabel } from '@/components/common/FloatBtn';
import { readGlobalChatModel } from '@/components/common/GlobalModelSelect';
/* [v222] 参考视频工作台（全屏选片 + 时间轴裁剪） */
import { VideoTrimWorkbench } from '@/components/studio/VideoTrimWorkbench';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useApp } from '@/contexts/AppContext';
import { refreshTasksNow } from '@/hooks/useTaskCenter';
import { handleGenerateError } from '@/lib/apiError';
import { pickDefaultModel } from '@/lib/modelDefaults';
import { runtimeConfig } from '@/lib/runtimeConfig';
/* [v267] 模式 × 模型能力判定抽到共用模块（跳舞复刻弹窗也要用同一套口径），
   见 `@/lib/videoModes`。这里只保留本页特有的「下拉排序 / 自动回落」逻辑。 */
import { isI2vCode, isR2vCode, isTextOnlyVideoCode, modelSupportsMode, type VideoGenMode } from '@/lib/videoModes';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';
import { ASPECT_CLASS } from '@/services/constants';
import type { Asset, AssetKind, CatalogModel, Episode, Shot, ShotGenerationParams, ShotLens, VideoHistoryItem } from '@/types';

/* [v93] 已去掉文生/图生手动切换开关 —— 模态由「所选模型 + 当前参考图」自动决定。
   [v124b] 提交门槛随之改为按模型判断：i2v 需参考图，t2v 等文生模型无需参考图（原「必须有参考图」硬门槛已去掉）。
   [v129] 参考图上限 4 → 9：上游参考生视频（r2v）支持 1~9 张参考图（DashScope happyhorse-r2v 规格） */
const MAX_REF_IMAGES = 9;
/* [v221] 参考视频上限：官方（doc/6492/2595411）Seedance 2.0 系列最多 3 段、
   单段 [2,15]s、所有视频总时长 ≤15s、单个 ≤200MB、仅 mp4/mov。 */
const MAX_REF_VIDEOS = 3;
const REF_VIDEO_MAX_SEC = 15;
const REF_VIDEO_MIN_SEC = 2;
/* [v221] 官方上限 15s，但容器实际时长普遍比"名义 15s"多 0.1s 左右（编码补头）：
   实测库里 duration_sec=15.0 的成片，浏览器 <video>.duration 报 15.1 →
   严格 `>15` 会把「本来就是 15 秒的片子」全部判超限。留 0.5s 容差。 */
const REF_VIDEO_TOLERANCE_SEC = 0.5;
const ASPECTS = ['9:16', '16:9', '4:3', '3:4', '1:1'];
/* [v87] 视频预览框右侧的三类参考块（道具 / 人物 / 场地），kind 值与资产库一致 */
const REF_KINDS = [
  { kind: '道具', label: '道具参考', addLabel: '添加道具' },
  { kind: '人物', label: '人物参考', addLabel: '添加人物造型' },
  { kind: '场地', label: '场地参考', addLabel: '添加场地' },
] as const;
/* [v92] 参数区「已选参考」分组展示顺序（对齐截图：场景图 / 角色图 / 道具图） */
const REF_SUMMARY = [
  { kind: '场地', label: '场地图', empty: '暂无场地' },
  { kind: '人物', label: '角色图', empty: '暂无角色' },
  { kind: '道具', label: '道具图', empty: '暂无道具' },
] as const;
/* [v88] 分镜镜头面板用的选项（与分镜管理编辑弹窗口径一致） */
/* [v154 导演表] 与后端 DirectorDict.java 严格保持同一份值域；改为枚举后镜头语言可校验、可统计 */
const SHOT_SIZES = ['大远景', '远景', '全景', '中景', '中近景', '近景', '特写', '大特写'];
const MOVEMENTS = ['固定', '推', '拉', '摇', '移', '跟', '升降', '手持', '环绕'];
/* [v154] 机位角度：原为自由文本 Input，实测存量值写成整句（「工人正面，略仰，背景虚化」）无法校验 */
const ANGLES = ['平视', '俯拍', '仰拍', '过肩', '主观POV', '侧拍'];
/* [v154] 导演表新增字段 */
const AXES = ['LR', 'RL', '-'];
const BEATS = ['铺垫', '推进', '冲突', '爆发', '回落'];
const SOUND_DESIGNS = ['环境声', '音效为主', '静场', '无'];
/* [v94] 分辨率增加 1080P（后端 videoCost 与 8api size 映射均已支持 1080p） */
const RESOLUTIONS = ['480P', '720P', '1080P'];
/* [v132] 视频生成模式：不同模式过滤不同模型族，控制参考图显隐
   [v225] 新增 video_replica「视频复刻」：选中时右侧出现「视频时长」填写（不填不让提交），
   并隐藏「分镜镜头」面板与首/尾帧取景框（这两块对复刻没有意义）。 */
/* [v267] 模式 × 模型能力判定抽到共用模块（跳舞复刻弹窗也要用同一套口径），
   见 `@/lib/videoModes`。这里只保留本页特有的「下拉排序 / 自动回落」逻辑。 */
const GEN_MODES: { value: VideoGenMode; label: string }[] = [
  { value: 'text2video', label: '文生视频' },
  { value: 'image2video_first', label: '图生视频-基于首帧' },
  { value: 'image2video_firstlast', label: '图生视频-基于首尾帧' },
  { value: 'reference2video', label: '参考生视频' },
  { value: 'video_replica', label: '视频复刻' },
];

/* [v235] 视频生成参数记忆 —— 用户原话「比例、分辨率、生成模式、视频时长、模型这几个参数
   修改后要保留，不要一刷新、或者重新进入制作页就又变回默认」。
   实现口径（刻意做小）：
     · 只记这 5 个值，存 localStorage（`yingju:videoGenParams`），不落库、不加列、不动后端；
     · **静默生效，不弹任何提示**（用户明确否决 toast/弹窗反馈）；
     · 首次进入（localStorage 为空）= 完全沿用原默认行为，零回归；
     · 有留存值时，下面几处「自动选默认」的逻辑会让位（见各 effect 的 hasSaved 判断），
       否则刚恢复的值会被默认逻辑立刻盖掉——这正是本需求过去反复失效的原因。 */
type VideoGenParams = {
  aspectRatio?: string; resolution?: string; mode?: VideoGenMode; model?: string; replicaDuration?: string;
  /* [v262] 留存该分辨率时**项目本身**的分辨率。
     用途：项目分辨率在项目设置里被改过（如 720P → 480P）时，使旧留存值作废。
     没有这一条，「制作页按 720P 下单、多扣 120 积分」会从「改项目设置」这个入口复发。 */
  baseResolution?: string;
};
/* [v262] 🔴 留存值按**项目隔离**：`yingju:videoGenParams:<projectId>`。
   原先是全局单键，两个后果：
     ① 在 720P 项目里选过 720P，再进 480P 项目，初值仍取到全局留存的 720P
        （且初值兜底写死 '720P'，项目分辨率根本没参与），于是每条静默多扣 120 积分；
     ② 同类问题还有比例：9:16 的项目会继承别的项目存下的 16:9。
   旧全局键 `yingju:videoGenParams` **不再读取**（读它等于把 bug 带回来）；
   首次进入 = 回到「跟随项目」，符合本特性「首次进入零回归」的口径。 */
const VIDEO_PARAMS_LS_KEY = (projectId: string) => `yingju:videoGenParams:${projectId}`;
/* 读一次（首渲染同步取值，避免「先默认后恢复」的闪烁与竞态） */
const readVideoGenParams = (projectId: string): VideoGenParams => {
  try {
    const raw = localStorage.getItem(VIDEO_PARAMS_LS_KEY(projectId));
    return raw ? (JSON.parse(raw) as VideoGenParams) : {};
  } catch { return {}; }
};
const saveVideoGenParams = (projectId: string, p: VideoGenParams) => {
  try { localStorage.setItem(VIDEO_PARAMS_LS_KEY(projectId), JSON.stringify(p)); } catch { /* 隐私模式等：忽略 */ }
};

/* [v129] 视频模型「模态 × 参考图」互斥 —— 口径对齐后端 ShotGenService 的提交前校验。
   三族（与后端 isR2vCode / isI2vCode / isTextOnlyVideoCode 完全一致）：
     · `-r2v`              = 参考生视频：接受 **1~9 张**参考图，必须 ≥1 张（本次改造的主模态）
     · `-i2v`              = 首帧图生视频：只认第 1 张当前帧，多传无意义
     · `-t2v` / video-edit = 只吃文字，带参考图会被上游拒
   返回 '' = 当前状态可用，否则返回不可用原因文案。
   [v124b] 用户要求去掉「必须有参考图才能提交」：提交门槛改为**按所选模型判断**——
     · 选了参考图类模型（r2v / i2v）→ 才要求至少 1 张参考图；
     · 选了 t2v 等文生模型 → 无需参考图即可提交（后端本就不要求）。
   于是下拉的置灰也对称化：无参考图时参考图类模型同样置灰（不再是「只提示不置灰」），
   与提交门槛完全一致，用户看到能选的就是真能提交的。 */
/* [v267] `isR2vCode` / `isI2vCode` / `isTextOnlyVideoCode` 已上移到 `@/lib/videoModes`（弹窗共用） */
/* 参考图类模型（需要参考图才可提交）：参考生视频 r2v + 首帧图生 i2v */
const isRefVideoCode = (code: string) => isR2vCode(code) || isI2vCode(code);
const videoModelConflict = (code: string, hasRef: boolean) => {
  if (hasRef && isTextOnlyVideoCode(code)) return '不接受参考图';
  if (!hasRef && isRefVideoCode(code)) return '需先添加参考图';
  return '';
};
/* 当前模型在当前参考图状态下是否可直接提交（取消提交按钮的参考图硬门槛后，用它做门槛判断） */
const isVideoModelReady = (code: string, hasRef: boolean) =>
  !!code && videoModelConflict(code, hasRef) === '';

/* [v267] `parseSubTypes` / `hasSubType` / `modelSupportsMode` 已上移到 `@/lib/videoModes`
   （跳舞复刻弹窗要在弹窗内直接下单生成视频，必须与这里同一套「哪个模型支持哪个模式」口径）。 */
/* 下拉展示顺序：参考图类模型在前（其中 r2v 优先于 i2v，因为 r2v 才是本次的主模态）
   → 真实渠道在前（演示渠道 demo/mock 垫底）→ code 字典序。
   与参考图状态无关，保持列表稳定（用户加/删参考图时顺序不跳动）。 */
const compareVideoModel = (a: { code: string; simulated?: boolean }, b: { code: string; simulated?: boolean }) => {
  const rank = (c: string) => (isR2vCode(c) ? 0 : (isI2vCode(c) ? 1 : 2));
  return rank(a.code) - rank(b.code)
    || (a.simulated ? 1 : 0) - (b.simulated ? 1 : 0)
    || a.code.localeCompare(b.code);
};
/* 自动回落时挑「最合适」的可用模型（不是简单取列表第一个）：
   · 演示渠道（demo-video / mock-video-gen，出占位视频）永远排最后，绝不自动落到它上面；
   · 有参考图 → 优先 r2v（参考生视频，多图），其次 i2v；无参考图 → 优先 t2v；
   · 都不满足才退到其它可用模型，最后按下拉同一顺序取第一个。 */
const pickFallbackVideoModel = (models: { code: string; name: string; simulated?: boolean }[], hasRef: boolean) => {
  const score = (m: { code: string; simulated?: boolean }) => {
    if (m.simulated) return 9;
    const c = (m.code || '').toLowerCase();
    if (hasRef) return isR2vCode(c) ? 0 : (isI2vCode(c) ? 1 : 2);
    return c.includes('-t2v') ? 0 : (isRefVideoCode(c) ? 3 : 1);
  };
  return models
    .filter((m) => isVideoModelReady(m.code, hasRef))
    .sort((a, b) => score(a) - score(b) || compareVideoModel(a, b))[0];
};

const DURATIONS = ['3s', '5s', '8s', '10s'];

/**
 * [v288] 分镜快照是否声明自己是「视频复刻」。
 *
 * <p>要认**两处**，因为后端历史上会把顶层 `mode` 洗掉：
 * <ul>
 *   <li>`generationParams.mode` —— 正常写法（commitDance 落库时就写这个）；</li>
 *   <li>`generationParams.parameters.mode` —— 历史脏数据。后端 `generationParamsJson` 会把
 *       本次请求的 parameters 原样抄进子对象，而顶层 mode 曾被改写成 `reference2video`；
 *       只有子对象里那份还留着真身。</li>
 * </ul>
 *
 * <p>只认精确等于 `'video_replica'`，不做前缀/模糊匹配 —— 这个值一旦判错，
 * 提交上去就是普通参考生视频（下发真人原片被上游合规拒），代价是真金白银。
 */
export const shotGpDeclaresReplica = (gp?: ShotGenerationParams): boolean => {
  if (!gp) return false;
  if (gp.mode === 'video_replica') return true;
  const pm = gp.parameters?.['mode'];
  return typeof pm === 'string' && pm.trim() === 'video_replica';
};

/* [v152] 分镜上首/尾帧字段的空值归一（后端 NOT NULL 用 '' 表示空；老数据可能是 "null" 串） */
const nzFrame = (v?: string | null): string => {
  if (v == null) return '';
  const s = v.trim();
  return s === '' || s === 'null' || s === 'undefined' ? '' : s;
};

/* [v152] data URL（截帧产物）→ File，供 /upload-image 上传转 Storage 永久 URL。
   上游（Ark/8api）读不到 data URL，必须先转存。 */
const dataUrlToFile = (dataUrl: string, filename: string): File => {
  const [head, body] = dataUrl.split(',');
  const mime = /:(.*?);/.exec(head)?.[1] ?? 'image/png';
  const bin = atob(body ?? '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new File([bytes], filename, { type: mime });
};

const STATUS_LABEL: Record<string, string> = { pending: '待生成', rendering: '生成中', generating: '生成中', done: '已完成', failed: '失败' };
const statusBadge = (s: string) =>
  s === 'done' ? 'bg-success/10 text-success border-success/40'
    : s === 'failed' ? 'bg-destructive/10 text-destructive border-destructive/40'
      : s === 'rendering' || s === 'generating' ? 'bg-accent/10 text-accent border-accent/40'
        : 'bg-muted text-muted-foreground border-border';

/** [v81] 视频历史审核状态徽标（候选 / 已批准 / 已拒绝），对齐资产生成记录审核流 */
const ReviewBadge: React.FC<{ status?: string; className?: string }> = ({ status, className }) => {
  if (status === 'approved') {
    return <Badge className={cn('gap-1 text-[10px] bg-success/10 text-success border-success/40', className)}><CheckCircle2 className="h-3 w-3" />已批准</Badge>;
  }
  if (status === 'candidate') {
    return (
      <Badge variant="outline" className={cn('gap-1 text-[10px] border-primary/60 text-primary', className)}>
        <Clock3 className="h-3 w-3" />候选
      </Badge>
    );
  }
  if (status === 'rejected') {
    return (
      <Badge variant="outline" className={cn('gap-1 text-[10px] border-destructive/60 text-destructive', className)}>
        <AlertCircle className="h-3 w-3" />已拒绝
      </Badge>
    );
  }
  return <Badge variant="outline" className={cn('gap-1 text-[10px] text-muted-foreground', className)}><Clock3 className="h-3 w-3" />草稿</Badge>;
};

interface GenTask {
  id: string; name: string; shotId: string; progress: number; startedAt: number;
  status: 'rendering' | 'done' | 'failed' | 'canceled';
  error?: string; videoUrl?: string; updatedAt?: string; endedAt?: number;
}

/* [v152] 首帧 / 尾帧取景框 —— 参考生视频与图生视频（首帧 / 首尾帧）两种模式共用同一形态。
   参考生模式下官方三场景互斥（首帧 / 首尾帧 / 全模态参考生视频），首尾帧靠**提示词**指定，
   故此处选中的图会并入参考图列表并由后端自动补「首帧为图片N / 尾帧定格为图片M」标注。 */
const FrameSlotBox: React.FC<{
  label: string;
  slot: 'first' | 'last';
  url: string;
  uploading: boolean;
  seq?: number;    /* [v152] 参考图序号（@ImageN），有值时在右下角显示数字下标 */
  onZoom: (url: string, name: string) => void;
  onCapture: (slot: 'first' | 'last') => void;
  onClear: (slot: 'first' | 'last') => void;
}> = ({ label, slot, url, uploading, seq, onZoom, onCapture, onClear }) => (
  <div className="space-y-1" data-testid={`frame-slot-${slot}`}>
    <p className="text-[11px] text-muted-foreground">{label}</p>
    <div className="rounded-lg border border-border bg-muted/30 p-1.5 shadow-sm">
      {uploading ? (
        <div className="flex h-16 w-16 items-center justify-center rounded border border-dashed border-border bg-card">
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        </div>
      ) : url ? (
        <div className="flex flex-wrap gap-2">
          <div className="group relative h-16 w-16 shrink-0 overflow-hidden rounded border border-border">
            <img src={url} alt={label} className="h-full w-full object-cover" />
            {/* [v152] 右下角编号，与场地/角色/道具图的数字下标同形态 */}
            {seq && seq > 0 ? (
              <span className="absolute bottom-0.5 right-0.5 rounded bg-black/60 px-1 text-[9px] leading-4 text-white">{seq}</span>
            ) : null}
            <span className="absolute inset-x-0 top-0 hidden items-center justify-center gap-1 bg-black/60 py-1 group-hover:flex">
              <button type="button" title="放大查看"
                onClick={(e) => { e.stopPropagation(); onZoom(url, label); }}
                className="rounded bg-sky-500/80 px-1.5 py-0.5 text-[9px] text-white hover:bg-sky-500">查看</button>
              <button type="button" title="替换截取"
                onClick={(e) => { e.stopPropagation(); onCapture(slot); }}
                className="rounded bg-primary/80 px-1.5 py-0.5 text-[9px] text-white hover:bg-primary">截帧</button>
              <button type="button" title="移除"
                onClick={(e) => { e.stopPropagation(); onClear(slot); }}
                className="rounded bg-destructive/80 px-1.5 py-0.5 text-[9px] text-white hover:bg-destructive">移除</button>
            </span>
          </div>
        </div>
      ) : (
        <button type="button" title={`从已批准视频截取${label}`}
          onClick={() => onCapture(slot)}
          className="flex h-16 w-16 flex-col items-center justify-center rounded border border-dashed border-border bg-card px-1 text-center transition-colors hover:border-primary/60 hover:text-primary">
          <span className="text-[10px] leading-tight text-muted-foreground/80">暂未选择</span>
          <span className="text-[9px] leading-tight text-primary/70">点击截帧</span>
        </button>
      )}
    </div>
  </div>
);

export const ShotMakePanel: React.FC<{
  projectId: string;
  aspectRatio: string;
  /* [v262] 项目分辨率。用户没在制作页显式改过时，分辨率必须跟项目走。
     此前本组件只接了 aspectRatio，分辨率初值硬回落到 '720P' →
     480P 的项目进去默认按 720P 下单，每条静默多扣 120 积分（300 − 180）。 */
  videoResolution?: string;
  episodes: Episode[];
  shots: Shot[];
  targetShotId?: string | null;
  onBack: () => void;
  onChanged?: () => void;
}> = ({ projectId, aspectRatio: projectAspect, videoResolution: projectResolution, episodes, shots, targetShotId, onBack, onChanged }) => {
  const { applyBalance } = useApp();

  /* 树选中态（初始按 targetShotId 定位） */
  const [selectedEpisodeId, setSelectedEpisodeId] = useState<string | null>(null);
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [selectedShotId, setSelectedShotId] = useState<string | null>(null);

  /* 生成参数
     [v235] 5 个参数（比例/分辨率/生成模式/视频时长/模型）初值优先取**上次留存值**，
     取不到才回落到各自原默认（projectAspect / 项目分辨率 / reference2video / '' / ''）。
     [v262] 留存值改为**按项目**读取（见 VIDEO_PARAMS_LS_KEY）。 */
  const savedParams = useMemo(() => readVideoGenParams(projectId), [projectId]);
  const [aspect, setAspect] = useState(savedParams.aspectRatio || projectAspect || '9:16');
  /* [v262] 分辨率优先级：本项目留存值（且留存时项目分辨率没变过）> 项目分辨率 > '720P'。
     🔴 这里只管「默认值」；用户改了下拉就是显式覆盖，后端 `pick(req.resolution(), project…)`
     会照覆盖值下单、也照覆盖值扣费——语义与改之前一致，唯一变化是默认不再写死 720P。 */
  const [resolution, setResolution] = useState(() => {
    const projRes = projectResolution || '720P';
    const savedRes = savedParams.resolution;
    const savedValid = !!savedRes && RESOLUTIONS.includes(savedRes)
      && savedParams.baseResolution === projRes;   /* 项目设置改过 → 留存值作废 */
    return savedValid ? savedRes! : projRes;
  });
  const [genMode, setGenMode] = useState<VideoGenMode>(savedParams.mode || 'reference2video');
  /* [v225] 视频复刻专用时长（秒）：空 = 不让提交；填了原样透传给后端 parameters.duration
     [v235] 同样纳入留存（用户点名的 5 个参数之一） */
  const [replicaDuration, setReplicaDuration] = useState(savedParams.replicaDuration || '');
  /* [v267] 用户本次会话里**手动改过生成模式**的分镜 id 集合。
     用途：分镜自身声明了 video_replica 时我们会把模式顶上去（见下方「分镜声明的模式」effect），
     但用户主动改成别的模式后不能被再次顶回 —— 否则「改一次就被弹回去」比不改还难受。 */
  const modeTouchedRef = useRef<Set<string>>(new Set());
  /* [v267] 已经按分镜声明应用过模式的 shotId（每个分镜只应用一次，避免每次渲染都重置） */
  const shotModeAppliedRef = useRef<string>('');
  const [model, setModel] = useState('');
  const [videoModels, setVideoModels] = useState<{ code: string; name: string; simulated?: boolean; tag?: string; videoSubType?: string | null }[]>([]);
  const [videoModelsRaw, setVideoModelsRaw] = useState<CatalogModel[]>([]);
  /* [v133] 按当前生成模式过滤可选模型。优先用 DB videoSubType 字段，回退到 code 后缀匹配（兼容旧数据）
     [v151] videoSubType 支持**多选**（逗号分隔，如 Seedance = `image2video,image2video_firstlast,reference2video`），
     且首尾帧模式独立成一档（不再与首帧共用 image2video）→ 统一走 modelSupportsMode。 */
  const modelsForMode = useMemo(
    () => videoModels.filter((m) => modelSupportsMode(m, genMode)),
    [genMode, videoModels],
  );
  /* [v132] 模式切换 → 自动选该模式下第一个可用模型
     [v235] ⚠️ 必须等模型列表**真的加载完**再判：videoModels 初始为 []，原写法会走 else 分支
     `setModel('')`，把刚从 localStorage 还原的模型名清空（这正是「刷新后模型变默认」的直接原因）。 */
  useEffect(() => {
    if (videoModels.length === 0) return;   /* 列表未到位 → 不判定、不清空 */
    if (modelsForMode.length > 0) {
      if (!modelsForMode.some((m) => m.code === model)) {
        setModel(modelsForMode[0].code);
      }
    } else {
      setModel('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [genMode, videoModels]);

  /* [v132] 切到文生视频 → 备份参考图后清空（切回参考生时恢复，避免丢失用户选择） */
  /* [v133] 切换到图生视频不再清空（首尾帧用独立 state，与 refImageUrls 分离） */
  const refImageBackup = useRef<string[]>([]);
  useEffect(() => {
    if (genMode === 'text2video' && refImageUrls.length > 0) {
      refImageBackup.current = [...refImageUrls];
      setRefImageUrls([]);
    }
    if (genMode === 'reference2video' && refImageBackup.current.length > 0 && refImageUrls.length === 0) {
      setRefImageUrls(refImageBackup.current);
      refImageBackup.current = [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [genMode]);
  /* [v113] 时长/运镜控件已按用户要求去除；duration 在提交时按镜头总秒数动态计算（见 handleGenerateVideo） */
  const [channelBusy, setChannelBusy] = useState(false);
  const [refImageUrls, setRefImageUrls] = useState<string[]>([]);
  const [firstFrameUrl, setFirstFrameUrl] = useState('');  /* [v133] 图生首帧，独立于 refImageUrls */
  const [lastFrameUrl, setLastFrameUrl] = useState('');    /* [v133] 图生尾帧，独立于 refImageUrls */
  /* [v151] 切换分镜时从 DB 回填首/尾帧图（first_frame_url / last_frame_url）——
     原先这两个是纯前端 state，切走再回来/刷新即丢，且首尾帧模式下尾帧永远空白。
     同分镜内不回填（与 promptDraft 同规则），避免轮询刷新把用户刚截的帧冲掉。
     [v152] ⚠️ **必须等 shots 里真有该分镜才回填**：原实现一进面板就 `frameSyncedFor.current = selectedShotId`
     锁死门闩，若此刻父组件 shots 尚未拉到（或该分镜不在当前列表）→ 以空值回填 → 紧接着的
     「参考图落库 effect」把空 firstFrameUrl/lastFrameUrl PATCH 回库 → **刷新一次就把已保存的首尾帧清空**。
     修复：找不到分镜时直接 return（不锁门闩），等 shots 到位后这次 effect 再回填。 */
  const frameSyncedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedShotId || frameSyncedFor.current === selectedShotId) return;
    const s = shots.find((x) => x.id === selectedShotId);
    if (!s) return;   /* [v152] 数据未到位 → 不锁门闩、不回填，等下一次 shots 变化 */
    frameSyncedFor.current = selectedShotId;
    setFirstFrameUrl(s.firstFrameUrl ?? '');
    setLastFrameUrl(s.lastFrameUrl ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedShotId, shots]);
  /* [v150] 截帧候选范围：scene=本幕（默认，含同幕其他分镜的成片）/ shot=仅本分镜 / project=全项目。
     必须在 approvedVideos 的 useMemo 之前声明（否则 TDZ）。 */
  const [frameCaptureScope, setFrameCaptureScope] = useState<'scene' | 'shot' | 'project'>('scene');
  const [refPickerOpen, setRefPickerOpen] = useState(false);

  /* 任务队列 + 轮询 */
  const [tasks, setTasks] = useState<GenTask[]>([]);
  const [confirmTask, setConfirmTask] = useState<GenTask | null>(null);
  const [cancelingId, setCancelingId] = useState<string | null>(null);
  const [progressMap, setProgressMap] = useState<Record<string, number>>({});
  const progressRef = useRef<Record<string, number>>({});
  const progressTimers = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());
  const pollTimers = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());
  const pollCtxMap = useRef<Map<string, { taskId: string; localTaskId: string }>>(new Map());

  /* 预览 + 历史 */
  const [previewOpen, setPreviewOpen] = useState(false);
  const [workbenchPreviewOverride, setWorkbenchPreviewOverride] = useState<string | null>(null);
  const [videoHistory, setVideoHistory] = useState<VideoHistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  /* [v81] 当前预览的是历史缩略图列第几项（-1 = 无历史，显示分镜当前视频） */
  const [histIdx, setHistIdx] = useState(-1);
  /* [v81] 正在执行审核的历史 id */
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  /* [v81] 拒绝确认弹窗：待拒绝的历史 */
  const [rejectTarget, setRejectTarget] = useState<VideoHistoryItem | null>(null);

  /* LLM 扩写 */
  const [chatModels, setChatModels] = useState<{ code: string; name: string }[]>([]);
  const [expandModel, setExpandModel] = useState('');
  const [expanding, setExpanding] = useState(false);

  /* [v112] 提示词框双击 → @ImageN 引用选择小弹窗（选中后把 @ImageN 插入光标处） */
  const [refPickOpen, setRefPickOpen] = useState(false);

  /* [v144] 记录提示词框最近一次光标位置 {start,end}。
     输入 @ / 双击 @ImageN 打开引用弹窗时 textarea 会失焦（焦点被 Dialog/按钮抢走），
     此时 document.activeElement 判断失效 → 靠此 ref 还原真实插入点，避免插到文本末尾 */
  const promptCursorRef = useRef<{ start: number; end: number } | null>(null);

  /* [v146] 提示词框独立本地 state：输入框只绑定 promptDraft，不随轮询/进度 setShotOverride 重建的
     mergedShot 抖动（否则生成中打字，每轮 poll 到一次 mergedShot 重建 → 受控 value 重设 → 光标跳到末尾）。
     同步规则：切到新分镜（promptDraftSyncedFor ≠ 当前分镜）时无条件用新分镜值；
     同一分镜内轮询/后端快照变化不覆盖（保持用户编辑）。 */
  const [promptDraft, setPromptDraft] = useState('');
  const [promptDraftSyncedFor, setPromptDraftSyncedFor] = useState<string | null>(null);
  useEffect(() => {
    const s = selectedShot ? (shotOverride[selectedShotId || ''] ?? selectedShot) : null;
    const next = s?.promptVideo ?? '';
    const sid = selectedShotId || null;
    setPromptDraft((prev) => {
      /* 切到新分镜 → 无条件同步；同一分镜内 → 保持用户编辑（prev 非空不覆盖） */
      if (promptDraftSyncedFor !== sid) return next;
      return prev || next;
    });
    setPromptDraftSyncedFor(sid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedShotId]);

  /* 父组件 shots 是快照，轮询结果用本地镜像合并展示 */
  const [shotOverride, setShotOverride] = useState<Record<string, Partial<Shot>>>({});
  const setShotsLocal = useCallback((shot: Shot | undefined, shotId: string) => {
    if (shot) setShotOverride((o) => ({ ...o, [shotId]: shot }));
  }, []);

  /* [v113] 后端快照回填：视频提交/轮询完成后用后端 shot 覆盖本地，但**保留前端未保存的提示词编辑**
     —— 用户填了提示词但还没存 DB 时，后端 shot.promptVideo 是旧值，直接覆盖会让提示词框变空（用户报 bug2） */
  const mergeShotFromBackend = useCallback((backendShot: Shot | undefined, shotId: string) => {
    if (!backendShot) return;
    setShotOverride((o) => {
      const cur = o[shotId];
      const merged = { ...backendShot };
      /* 前端本地 promptVideo 非空且与后端不同 → 视为用户在 UI 的未保存编辑，保留前端值 */
      if (cur?.promptVideo && cur.promptVideo !== backendShot.promptVideo) {
        merged.promptVideo = cur.promptVideo;
      }
      return { ...o, [shotId]: merged };
    });
  }, []);

  const selectedShot = useMemo(() => shots.find((s) => s.id === selectedShotId) ?? null, [shots, selectedShotId]);
  const mergedShot = useMemo<Shot | null>(() => {
    if (!selectedShot) return null;
    const override = selectedShotId ? shotOverride[selectedShotId] : undefined;
    return override ? { ...selectedShot, ...override } : selectedShot;
  }, [selectedShot, shotOverride, selectedShotId]);

  /* [v267] 🔴 分镜**自身**声明的生成模式优先于 localStorage 留存值。
     用户原话：「你自动创建完之后的模式是参考生视频，这不对，应该是视频复刻，并自动填写时长」。
     根因：后端跳舞复刻建分镜时已写 `generation_params={"mode":"video_replica"}`（见
     NarrationService.commitDance），但本面板的模式/时长初值**只读 localStorage**
     （`readVideoGenParams`），分镜自己的 generationParams 从来没被读过 → 打开就是参考生视频、
     复刻时长空着，用户还得手改。
     口径（刻意收窄，保证零回归）：
       · 只在分镜**自己声明 video_replica** 时才顶模式，其它模式一律不碰；
       · 时长取分镜自身的 duration_sec（commitDance 已按参考视频真实时长落库）；
       · 同一次会话里用户手动改过模式 → 尊重用户，不再顶回。
     [v288] 🔴 判据要认**两处**：顶层 `generationParams.mode`，以及历史数据里被后端
     `generationParamsJson` 顺手抄进 `generationParams.parameters.mode` 的那份。
     之前只认顶层 —— 而顶层恰好会被后端改写（复刻分镜按图判出来是 reference2video），
     于是「做完了再点一次提交」时面板不再顶到复刻模式，提交上去就是普通参考生：
     下发的参考视频变成原始真人视频、深度动捕产物被丢在库里没人用（用户报的两个问题同源）。 */
  useEffect(() => {
    const sid = mergedShot?.id;
    if (!sid) return;
    if (!shotGpDeclaresReplica(mergedShot?.generationParams)) return;
    if (modeTouchedRef.current.has(sid)) return;
    if (shotModeAppliedRef.current === sid) return;
    shotModeAppliedRef.current = sid;
    setGenMode('video_replica');
    const sec = Number(mergedShot.durationSec) || 0;
    setReplicaDuration(sec > 0 ? String(Math.round(sec * 10) / 10) : '');
    /* deps 必须含 parameters.mode：历史脏数据的真身只在那里，漏了它就会出现
       「库里明明是复刻、面板不顶到复刻模式」（第一次进页面时 generationParams 还没加载完的场景）。 */
  }, [mergedShot?.id, mergedShot?.generationParams?.mode,
      mergedShot?.generationParams?.parameters?.['mode'], mergedShot?.durationSec]);
  const generatingCount = useMemo(() => shots.filter((s) => s.videoStatus === 'generating').length, [shots]);
  const currentModelSimulated = videoModelsRaw.some((m) => m.code === model && m.simulated);
  const selectedShotHistory = useMemo(
    () => (selectedShotId ? videoHistory.filter((h) => h.shotId === selectedShotId) : []),
    [videoHistory, selectedShotId]
  );
  /* [v150] 帧截取候选范围修复：原实现只取「当前分镜」已批准视频，
     导致同一幕里前一个分镜（如 SC03 的 SB04）已批准的成片取不到 ——
     SB05 自己 0 条历史时列表恒为空，用户无法用同幕上一分镜的成片截首帧。
     现改为可切范围（本幕默认 / 本分镜 / 全项目），并把「上一分镜」置顶 + 标注来源分镜。 */
  const shotById = useMemo(() => {
    const m = new Map<string, Shot>();
    for (const s of shots) m.set(s.id, s);
    return m;
  }, [shots]);
  const sceneIdOfSelected = mergedShot?.sceneId ?? selectedShot?.sceneId ?? null;
  /* 同幕内紧邻的上一分镜（分镜号最大的那个更小号分镜），用于置顶推荐 */
  const prevShotNoInScene = useMemo(() => {
    if (!mergedShot || !sceneIdOfSelected) return null;
    const sib = shots.filter((s) => s.sceneId === sceneIdOfSelected && s.shotNo < mergedShot.shotNo);
    return sib.length ? Math.max(...sib.map((s) => s.shotNo)) : null;
  }, [shots, mergedShot, sceneIdOfSelected]);
  const approvedVideos = useMemo(() => {
    const ok = videoHistory.filter((h) => h.reviewStatus === 'approved' && h.videoUrl);
    const scoped =
      frameCaptureScope === 'shot'
        ? ok.filter((h) => h.shotId === selectedShotId)
        : frameCaptureScope === 'scene'
          ? ok.filter((h) => (shotById.get(h.shotId)?.sceneId ?? null) === sceneIdOfSelected)
          : ok;
    const noOf = (h: VideoHistoryItem) => shotById.get(h.shotId)?.shotNo ?? 0;
    return [...scoped].sort((a, b) => {
      const pa = noOf(a) === prevShotNoInScene ? 0 : 1;
      const pb = noOf(b) === prevShotNoInScene ? 0 : 1;
      if (pa !== pb) return pa - pb;                      /* 上一分镜置顶 */
      if (noOf(a) !== noOf(b)) return noOf(a) - noOf(b);  /* 其余按分镜号升序 */
      return (b.createdAt ?? '').localeCompare(a.createdAt ?? '');  /* 同分镜内新片在前 */
    });
  }, [videoHistory, frameCaptureScope, selectedShotId, sceneIdOfSelected, shotById, prevShotNoInScene]);
  /* [v81] 当前预览视频：优先历史缩略图列选中项（histIdx >= 0），否则分镜当前主视频 */
  const previewSrc = useMemo<string | null>(() => {
    if (histIdx >= 0) {
      const h = selectedShotHistory[histIdx];
      if (h?.videoStatus === 'done' && h.videoUrl) return h.videoUrl;
    }
    return workbenchPreviewOverride ?? mergedShot?.videoUrl ?? null;
  }, [histIdx, selectedShotHistory, workbenchPreviewOverride, mergedShot]);

  /* [v86] 审核目标：候选/拒绝/批准 常态可用 ——
     优先「历史缩略图里选中的那条」；没选中时回退到「当前主视频对应的历史记录」（找不到则最新一条）。
     这样不点缩略图也能对当前预览的视频直接审核（对齐资产工作台右上按钮组的常态行为） */
  const reviewTarget = useMemo<VideoHistoryItem | null>(() => {
    if (!selectedShotHistory.length) return null;
    if (histIdx >= 0) return selectedShotHistory[histIdx] ?? null;
    const cur = mergedShot?.videoUrl;
    return (cur ? selectedShotHistory.find((h) => h.videoUrl && h.videoUrl === cur) : undefined)
      ?? selectedShotHistory[0];
  }, [histIdx, selectedShotHistory, mergedShot]);

  /* [v86] 刷新预览：换 key 强制 video 重新加载（对齐资产工作台「刷新」= 重新加载） */
  const [previewTs, setPreviewTs] = useState(0);

  /* [v117] 修复「每个分镜点制作都有老周预载」：移除进入面板时自动拉 suggest-assets 填充相册。
     相册只显示用户手动「添加X」过的图（manualRefs），进入即空（用户口径：不应该是空的）。 */
  /* [v87] 当前「选择」针对的类型（决定资产选择器按 kind 过滤） */
  const [pickKind, setPickKind] = useState<AssetKind | null>(null);

  /* [v90] 手动「添加X」进来的参考（带 kind，才能归到对应参考块） */
  const [manualRefs, setManualRefs] = useState<{ id: string; kind: AssetKind; name: string; imageUrl: string }[]>([]);

  /* ===== [v102] 参考图持久化 —— 修 bug：选完参考后「返回分镜管理」再进来选中全丢
     → 选中列表落库到 shots.ref_images（参考图统一存这个字段），
       手动「添加X」的资产元数据（带 kind）另存 localStorage（按镜头），保证回显后仍能归到相册。
     [v104] 去掉「无历史参考时自动勾选建议资产（老周默认进来）」的逻辑。
     [v105] 去掉 600ms 防抖改为即时落库：删除参考后马上点「返回分镜管理」，
       cleanup 会取消防抖 timer → PATCH 从未发出 → 返回后旧数据又显示（用户实测 bug）。
       现在 refImageUrls 一变就立即 PATCH（restoringRef 保护回显不写）。 */
  const restoringRef = useRef(false);
  const refPersistTimer = useRef<number | null>(null);
  /* [v122] 最近一次「已知后端值」（JSON 串）—— 落库前先比对，值相同直接跳过（不写库）。
     修 bug：回显保护原先只靠 `setTimeout(0)` 把 restoringRef 置回 false，抢在「回显那次 state 变化」
     触发的 effect 之前。一旦 React 并发渲染被推迟（父组件刷新 / 任务轮询 / 重挂载），这个 flag 会
     提前失效 → 回显用的**后端旧值**（常见为空数组）被当成「用户清空参考图」PATCH 回去，
     表现为「已保存的参考图被前端悄悄清空」（实测：批量写入后 2 个分镜的 ref_images 变回 []）。
     改为值比对后与渲染时序无关。 */
  const lastSyncedRefs = useRef<string>('[]');
  const manualRefsKey = (sid: string) => `yingju:refManual:${sid}`;
  /* [v105] url → kind 映射：点选/添加时记录，回显/重拉建议资产后 URL 对不上也能正确分组 */
  const [refKindMap, setRefKindMap] = useState<Record<string, string>>({});
  /* [v153b] 项目内「资产图 url → {id,name,kind}」索引：回显已保存参考图时精确分组 + 显示真实名称。
     数据源 GET /assets/ref-index?project_id=xxx（含各资产的封面图与变体图）。 */
  const [assetIndex, setAssetIndex] = useState<Record<string, { id: string; name: string; kind: string }>>({});
  /* [v109] 被 hover X 删除的 url 集合（持久化，返回再进来相册保持隐藏）；重新「添加X」该资产时解除隐藏 */
  const hiddenRefsKey = (sid: string) => `yingju:refHidden:${sid}`;
  const [hiddenRefUrls, setHiddenRefUrls] = useState<string[]>([]);
  /* [v124b] 参考图「已按当前分镜回显完成」的闸门（存完成回显的分镜 id）。
     模型自动回落必须等它：否则首次进面板时 refImageUrls 还是初始空数组，会把本该保留的 i2v
     误判成「无参考图」而静默换成 t2v；等参考图回显后又切回 i2v 并弹一次无意义的提示。 */
  const [refsHydratedFor, setRefsHydratedFor] = useState<string>('');

  /* 切换分镜：回显该分镜已保存的参考 + 手动资产元数据 */
  useEffect(() => {
    const sid = mergedShot?.id;
    restoringRef.current = true;
    if (!sid) {
      /* [v153] 同步基线改为与落库载荷同构的对象串（见下方落库 effect） */
      lastSyncedRefs.current = JSON.stringify({ refs: [], first: '', last: '' });
      setRefImageUrls([]);
      setManualRefs([]);
      setHiddenRefUrls([]);
    } else {
      /* [v152] 回显时把首/尾帧槽位也纳入 ref_images 的同步基线（顺序 = 参考图 + 首帧 + 尾帧），
         否则回显触发的落库 effect 会认为「用户改了参考图」而多发一次无意义 PATCH。
         [v153] ⚠️ 但首/尾帧**不进 refImageUrls 状态**（用户报「首帧图被加到角色图里」）：
         ref_images 语义收窄为「仅场地/角色/道具三组参考图」，首尾帧由 first_frame_url /
         last_frame_url 独立承载。若把首/尾帧也塞进 refImageUrls，refKindOf 的兜底轮转会把它们
         按 idx%3 猜成「场地/角色/道具」（第 5 张 → 4%3=1 → 人物 → 就显示成角色图了），
         正是用户看到的「首帧图混进角色图」。 */
      const restoredRaw = Array.isArray(mergedShot?.refImages) ? [...mergedShot.refImages] : [];
      const rf = nzFrame(mergedShot?.firstFrameUrl);
      const rl = nzFrame(mergedShot?.lastFrameUrl);
      /* 纯参考图（剥离首/尾帧，兼容 v153 之前把首尾帧写进 ref_images 的脏数据） */
      const restoredRefs = restoredRaw.filter((u) => u !== rf && u !== rl);
      /* [v153] 基线 = 一次 PATCH 的完整载荷（参考图 + 首帧 + 尾帧），与落库 effect 的比对口径一致。
         ref_images 语义收窄为「仅场地/角色/道具三组」，首尾帧由 first_frame_url / last_frame_url 承载。 */
      lastSyncedRefs.current = JSON.stringify({ refs: restoredRefs, first: rf, last: rl });
      setRefImageUrls(restoredRefs);
      try {
        const raw = localStorage.getItem(manualRefsKey(sid));
        setManualRefs(raw ? (JSON.parse(raw) as { id: string; kind: AssetKind; name: string; imageUrl: string }[]) : []);
      } catch { setManualRefs([]); }
      /* [v109] 回显该分镜已删除（隐藏）的参考 url */
      try {
        const raw = localStorage.getItem(hiddenRefsKey(sid));
        setHiddenRefUrls(raw ? (JSON.parse(raw) as string[]) : []);
      } catch { setHiddenRefUrls([]); }
    }
    setRefsHydratedFor(sid ?? '');   /* [v124b] 标记「该分镜参考图已回显完成」，放行模型自动回落 */
    /* [v126c] 切分镜时收起提示词编辑态：否则 ✓ 会把「上一个分镜的备份值」写到当前分镜（✕ 同理） */
    setPromptEditing(false);
    const t = window.setTimeout(() => { restoringRef.current = false; }, 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mergedShot?.id]);

  /* 手动资产元数据（kind）本地留档 */
  useEffect(() => {
    const sid = mergedShot?.id;
    if (!sid) return;
    try { localStorage.setItem(manualRefsKey(sid), JSON.stringify(manualRefs)); } catch { /* 忽略 */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manualRefs, mergedShot?.id]);

  /* [v109] 被删除（隐藏）的参考 url 本地留档（按分镜） */
  useEffect(() => {
    const sid = mergedShot?.id;
    if (!sid) return;
    try { localStorage.setItem(hiddenRefsKey(sid), JSON.stringify(hiddenRefUrls)); } catch { /* 忽略 */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hiddenRefUrls, mergedShot?.id]);

  /* [v153b] 拉「项目内资产图 url → 名称/类型」索引，供参考图回显精确分组 + 相册补全。
     修 bug（用户报「删除没生效 / 删不掉」）：面板下方已保存的参考图必须能在相册里找到并删掉，
     而相册原先只认 manualRefs（本地会话记忆，刷新即空）→ 那些图没有删除入口。 */
  useEffect(() => {
    if (!projectId) return;
    let alive = true;
    void api.refAssetIndex(projectId).then((r) => {
      if (!alive) return;
      const idx: Record<string, { id: string; name: string; kind: string }> = {};
      for (const it of r?.items ?? []) {
        if (it?.url) idx[it.url] = { id: it.assetId ?? '', name: it.name ?? '', kind: it.kind ?? '' };
      }
      setAssetIndex(idx);
      /* 顺带回填 refKindMap：已保存的参考图刷新后也能落到正确分组（不覆盖已有的显式空 kind） */
      setRefKindMap((prev) => {
        const next = { ...prev };
        for (const it of r?.items ?? []) {
          if (!it?.url || !it.kind) continue;
          if (!(it.url in next)) next[it.url] = it.kind;
        }
        return next;
      });
    }).catch(() => { /* 忽略：索引拉取失败时退回原兜底逻辑 */ });
    return () => { alive = false; };
  }, [projectId]);

  /* [v92] 参考 url 属于哪一类（手动添加资产），用于「已选参考」分组展示
     [v105] 优先用点选/添加时记录下的 refKindMap（url→kind），兜底再反查资产列表；
       历史回显的 refImage 可能不在相册里，此时按
       refImageUrls 顺序轮转兜底到场地图/角色图/道具图，保证回显图一定进得了下方小框（不再"有图却显示不出来"）
     [v117] 相册不再有 suggest 建议资产，反查只查 manualRefs
     [v152] 声明位置上移到「参考图落库 effect」之前 —— 该 effect 依赖下面的 sortedRefImageUrls/orderedRefUrls。 */
  const refKindOf = useCallback((url: string): string => {
    /* [v133] 用 in 代替 falsy 检查：空字符串是有意标记（如截帧图片/首尾帧不归入任何 REF_SUMMARY 组） */
    if (url in refKindMap) return refKindMap[url];
    /* [v152] 首/尾帧图不在三组之内：兜底轮转会把它们误判为场地/角色/道具（idx % 3），
       必须在 fallback 之前显式排除，否则首帧图会出现在道具图里（用户报「怎么加到道具图也加上了」）。 */
    if (url === firstFrameUrl || url === lastFrameUrl) return '';
    const hit = manualRefs.find((a) => a.imageUrl === url);
    if (hit) return hit.kind;
    /* [v153b] 资产库真实类型优先（ref-index 拉到的项目全量资产图 url→kind）。
       这比下面的 idx%3 轮转可靠得多——轮转会把图按位置瞎猜成场地/人物/道具，是「图分到错组」的根源。 */
    const idxHit = assetIndex[url];
    if (idxHit?.kind) return idxHit.kind;
    /* 最后兜底：按引用列表顺序轮转（0→场地,1→人物,2→道具…），让所有回显图都能归组显示 */
    const idx = refImageUrls.indexOf(url);
    return idx >= 0 ? REF_SUMMARY[idx % REF_SUMMARY.length].kind : '';
  }, [refKindMap, manualRefs, assetIndex, refImageUrls, firstFrameUrl, lastFrameUrl]);

  /* [v130] 参考图按「场地→人物→道具」分组排序（与 refSeqOf 编号一致），
     保证 prompt 里的 @ImageN 和 images[] 数组下标一一对应。
     上游按 images[N-1] 对应 [Image N]；此前直接传 refImageUrls 原始顺序，
     当用户添加顺序与分组不一致时 prompt 引用即错位。
     [v152] 声明位置上移到落库 effect 之前（同 refKindOf）。 */
  const sortedRefImageUrls = useMemo(
    () => REF_SUMMARY.flatMap((g) => refImageUrls.filter((u) => refKindOf(u) === g.kind)),
    [refImageUrls, refKindOf],
  );

  /* [v241] 本项目资产库（已批准 + 有封面图）→ 供下方「场地 / 角色 / 道具」三块卡片直接展示。
     用户原话：「分镜视频的制作界面要引入我们资产库的图片」—— 此前三块卡片的候选只来自
     「手动添加(manualRefs) ∪ 该分镜已保存的 ref_images」，**资产库里的图根本看不到**，
     要先把图加进参考才出现（等于没有"从资产库挑"这回事）。
     🔴 只取 projectId **严格相等**的本项目资产：后端 list 的口径是「本项目 + project_id IS NULL
     （我的全局素材）」，全局素材实测有 400+ 张，全铺进三块卡片会把面板撑爆；
     全局素材仍走「＋ 添加场地/人物/道具」按钮里的选择器（那里有搜索与分类）。
     🔴 只收 approved：草稿/待审的图不该被当正式参考，那是资产库审核流的事。 */
  const [projectAssets, setProjectAssets] = useState<Asset[]>([]);
  useEffect(() => {
    if (!projectId) {
      setProjectAssets([]);
      return;
    }
    let alive = true;
    void api.listAssets('my', undefined, projectId).then((r) => {
      if (!alive) return;
      setProjectAssets((r?.assets ?? []).filter(
        (a) => a.projectId === projectId && a.reviewStatus === 'approved' && !!a.imageUrl,
      ));
    }).catch(() => { /* 忽略：拿不到就退回原数据源，不影响手动添加/已保存的参考图 */ });
    return () => { alive = false; };
  }, [projectId]);

  /* [v153b] 相册数据源 = 手动「添加X」的资产(manualRefs) ∪ **该分镜已保存的参考图**(refImageUrls)。
     修 bug（用户报「删除没生效 / 删不掉」）：此前相册只渲染 manualRefs，而它是**本地会话**记忆
     （localStorage 按分镜存），刷新/重进后为空 → 已保存的参考图仍显示在「引用素材」下方，
     但相册里找不到它 → **没有 hover X 删除入口**，用户以为"删了没用"。
     （实测：面板下方 3 张图，相册里 0 张，全部无入口。）
     这里把 refImageUrls 里属于三组的图补进相册，保证「下方显示的每一张都能在相册里删」。
     名称/分组优先取资产库真实元数据（assetIndex），取不到才退回占位名 + refKindOf 分组。 */
  const albumRefs = useMemo(() => {
    const out = manualRefs.filter((a) => !!a.imageUrl);
    const have = new Set(out.map((a) => a.imageUrl));
    for (const u of refImageUrls) {
      if (have.has(u)) continue;
      const hit = assetIndex[u];
      const kind = (hit?.kind as string) || refKindOf(u);
      if (!kind) continue;               /* 首/尾帧等不属于三组 → 不进相册 */
      have.add(u);
      out.push({
        id: hit?.id ?? u,
        kind: kind as AssetKind,
        name: hit?.name ?? (u.split('/').pop() || '参考图').slice(0, 24),
        imageUrl: u,
      });
    }
    /* [v241] 再并一路「本项目资产库」：让三块卡片直接能看到资产库的图（点 ＋ 才加入参考）。
       放在最后 = 已保存参考图/手动添加的元数据优先，同 url 不重复出现。 */
    for (const a of projectAssets) {
      if (have.has(a.imageUrl)) continue;
      have.add(a.imageUrl);
      out.push({ id: a.id, kind: a.kind as AssetKind, name: a.name, imageUrl: a.imageUrl });
    }
    return out;
  }, [manualRefs, refImageUrls, refKindOf, assetIndex, projectAssets]);

  /* ===== [v152] 首帧 / 尾帧图（与 refImageUrls 的关系与顺序） =====
     背景：v151 之前 first_frame_url 被写死成 ref_images[0]，v152 起「参考生模式也能选首尾帧」，
     首/尾帧成了 ref_images 之外**额外的两个命名槽位**，于是出现两个必须防的坑：
       ① 参考图落库 effect 写的是「不含首尾帧」的列表 → 会把刚并入的首尾帧当场刷掉；
       ② 全量 PATCH 参考图（删图/隐藏）会连带清空独立维护的 first_frame_url/last_frame_url。
     口径（[v153] 收敛，严格遵守，别再各写一份）：
       · **落库的 ref_images 只含「场地/角色/道具」三组参考图，不含首/尾帧**；
       · 首/尾帧只由 first_frame_url / last_frame_url 承载（由 applyFrameImage 独立维护）；
       · **下发上游/用于 @ImageN 编号**时用 submitRefImageUrls：把首/尾帧追加在参考图之后
         （首帧不在最前——否则所有 @ImageN 编号 +1 漂移，用户直接报过）。
     声明位置：必须在「参考图落库 effect」之前（该 effect 直接使用本 memo）。 */
  const orderedRefUrls = useMemo(
    () => sortedRefImageUrls.filter((u) => u !== firstFrameUrl && u !== lastFrameUrl),
    [sortedRefImageUrls, firstFrameUrl, lastFrameUrl]);

  /* [v152] **提交/展示用**的参考图数组（= 真实会下发上游的 images[]）：
     把首/尾帧追加进来（顺序 = 参考图 + 首帧 + 尾帧），与后端合并口径完全一致。
     注意这是「下发给上游/用于 @ImageN 编号」的口径，**不是落库口径**——
     落库的 ref_images 只含场地/角色/道具三组（见 orderedRefUrls），首尾帧走独立字段。 */
  const submitRefImageUrls = useMemo(
    () => [
      ...sortedRefImageUrls.filter((u) => u !== firstFrameUrl && u !== lastFrameUrl),
      ...(firstFrameUrl ? [firstFrameUrl] : []),
      ...(lastFrameUrl ? [lastFrameUrl] : []),
    ].slice(0, MAX_REF_IMAGES),
    [sortedRefImageUrls, firstFrameUrl, lastFrameUrl],
  );

  /* 参考变化 → 即时落库（回显/父组件回灌不写；不再用防抖，避免卸载时丢失请求） */
  useEffect(() => {
    const sid = mergedShot?.id;
    if (!sid || restoringRef.current) return;
    /* [v152] ⚠️ **数据未就绪时绝不落库**：父组件 shots 是异步拉取的，首帧渲染时可能是空数组，
       此时 orderedRefUrls=[] 且 lastSyncedRefs 仍为空串 → 会被判成「用户清空了参考图」，
       直接把 DB 里已保存的 ref_images / first_frame_url / last_frame_url **全部清空**。
       必须确认该分镜确实存在于当前 shots 列表中（= 回显已完成）才允许写。 */
    if (!shots.some((s) => s.id === sid)) return;
    /* [v122] 与「已知后端值」比对：相同 → 这次只是回显/父组件回灌，不是用户真的改了参考 → 不写库。
       修掉「把旧值（空数组）当用户清空写回去、把已保存参考图清空」的竞态。
       [v153] 比对口径 = 一次 PATCH 的完整载荷（参考图 + 首帧 + 尾帧），与回显基线同构。 */
    const next = JSON.stringify({ refs: orderedRefUrls, first: firstFrameUrl ?? '', last: lastFrameUrl ?? '' });
    if (next === lastSyncedRefs.current) return;
    const prev = lastSyncedRefs.current;
    lastSyncedRefs.current = next;
    if (refPersistTimer.current) window.clearTimeout(refPersistTimer.current);
    /* [v105] 参考一变立即 PATCH（不加防抖）：用户删除后马上返回也能落库
       [v130] 落库前按场地→人物→道具排序，保证 DB 存储顺序 = prompt 里 @ImageN 编号 = images[] 下标
       [v153] ref_images 只写三组参考图（不含首尾帧）；首尾帧在本 effect 中与 refImages
       **同一次请求**写独立字段，避免两条链路互相覆盖。 */
    const sortedForDb = orderedRefUrls;
    const patch: Record<string, unknown> = {
      refImages: sortedForDb,
      firstFrameUrl: firstFrameUrl ?? '',
      lastFrameUrl: lastFrameUrl ?? '',
    };
    setShotsLocal({ ...(mergedShot as Shot), ...patch }, sid);
    void api.updateShot(sid, patch)
      /* [v122] 落库失败回滚基线，让后续仍有机会重试（原先静默 catch 会让「未落库」被误记为已同步） */
      .then(() => { onChanged?.(); })   /* [v133] 通知父组件重拉 shots，避免「返回列表再进来」丢参考图 */
      .catch(() => { lastSyncedRefs.current = prev; });
    return () => { if (refPersistTimer.current) window.clearTimeout(refPersistTimer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderedRefUrls, firstFrameUrl, lastFrameUrl, mergedShot?.id]);

  /* [v92] 参数区「收起/展开」+ 提示词输入框 ref（「编辑」按钮聚焦用） */
  const [paramsOpen, setParamsOpen] = useState(true);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);

  /* [v126] 提示词编辑态：点「编辑」进入 → 提示词框右上角浮出 ✓保存 / ✕取消编辑两个透明底图标按钮。
     根因修复（用户报「改了提示词，生成完视频提示词不见了」）：此前提示词只写本地 state、从不落库，
     panel 一重挂载（返回列表再进制作 / 刷新页面）就回退到 DB 旧值。
     现在：①「✓保存」显式 PATCH 落库；② 点「任务提交」生成时后端也会把本次实际用的提示词写回
     `prompt_video`（见 ShotGenService 预占位 update）→ 生成完再进来提示词仍在。 */
  const [promptEditing, setPromptEditing] = useState(false);
  const promptBackupRef = useRef('');

  /* [v90] 缩略图放大预览（[v221] 扩展为也能播放视频：参考视频点击即播放） */
  const [zoomRef, setZoomRef] = useState<{ imageUrl?: string; videoUrl?: string; name: string } | null>(null);

  /* ===== [v221] 视频参考（≤3 段，Seedance 2.0 参考生视频） =====
     数据落 shots.ref_video_urls（JSON 数组，V26），旧单值 ref_video_url 由后端回落兼容。
     与参考图不同：这里没有「相册/kind 分组/隐藏」那一套，增删直接 PATCH 落库。 */
  const [videoRefError, setVideoRefError] = useState('');
  const [videoRefUploading, setVideoRefUploading] = useState(false);
  const [videoPickOpen, setVideoPickOpen] = useState(false);
  /* 视频时长缓存（url → 秒）：官方限单段 [2,15]s 且总时长 ≤15s，加入前必须探一次 */
  const videoDurRef = useRef<Record<string, number>>({});

  const refVideos = useMemo(() => {
    const arr = (mergedShot?.refVideoUrls ?? []).filter((u) => !!u);
    if (arr.length) return arr.slice(0, MAX_REF_VIDEOS);
    const legacy = mergedShot?.refVideoUrl?.trim();
    return legacy ? [legacy] : [];
  }, [mergedShot?.refVideoUrls, mergedShot?.refVideoUrl]);

  const saveRefVideos = useCallback((next: string[]) => {
    const sid = mergedShot?.id;
    if (!sid) return;
    const list = [...new Set(next.filter(Boolean))].slice(0, MAX_REF_VIDEOS);
    setShotsLocal({ ...(mergedShot as Shot), refVideoUrls: list, refVideoUrl: list[0] ?? '' }, sid);
    void api.updateShot(sid, { refVideoUrls: list })
      .then(() => { onChanged?.(); })
      .catch(() => { /* 落库失败：下次操作会重试；本地已提示 */ setVideoRefError('参考视频保存失败，请重试'); });
  }, [mergedShot, setShotsLocal, onChanged]);

  /* 读视频时长（秒）：加载失败/超时返回 0（= 未知，按未知放行，不阻断用户） */
  const probeVideoSec = useCallback((url: string) => new Promise<number>((resolve) => {
    const cached = videoDurRef.current[url];
    if (cached !== undefined) { resolve(cached); return; }
    const v = document.createElement('video');
    v.preload = 'metadata';
    let done = false;
    const finish = (sec: number) => {
      if (done) return;
      done = true;
      videoDurRef.current[url] = sec;
      v.removeAttribute('src');
      v.load();
      resolve(sec);
    };
    v.onloadedmetadata = () => finish(Number.isFinite(v.duration) ? Math.round(v.duration * 10) / 10 : 0);
    v.onerror = () => finish(0);
    /* 3s 拿不到 metadata 就按「未知」放行：不让用户点一下就干等 8 秒（UI 上会像没反应） */
    window.setTimeout(() => finish(0), 3000);
    v.src = url;
  }), []);

  /* secHint：库里的权威时长（shot_video_history.duration_sec）。「获取视频」优先用它——
     浏览器 <video>.duration 会对 15s 片报 15.1（容器补头），比库里的值不准。 */
  const addRefVideo = useCallback(async (url: string, secHint?: number) => {
    if (!url || refVideos.includes(url)) return;
    if (refVideos.length >= MAX_REF_VIDEOS) {
      setVideoRefError(`最多 ${MAX_REF_VIDEOS} 段参考视频`);
      return;
    }
    const probe = await probeVideoSec(url);
    const sec = secHint && secHint > 0 ? secHint : probe;
    if (sec && secHint) videoDurRef.current[url] = sec;
    if (sec && (sec < REF_VIDEO_MIN_SEC || sec > REF_VIDEO_MAX_SEC + REF_VIDEO_TOLERANCE_SEC)) {
      setVideoRefError(`单段需 ${REF_VIDEO_MIN_SEC}~${REF_VIDEO_MAX_SEC} 秒，该视频 ${sec} 秒`);
      return;
    }
    let total = sec;
    for (const u of refVideos) total += videoDurRef.current[u] ?? 0;
    if (total > REF_VIDEO_MAX_SEC + REF_VIDEO_TOLERANCE_SEC) {
      setVideoRefError(`参考视频总时长不能超过 ${REF_VIDEO_MAX_SEC} 秒（当前 ${Math.round(total * 10) / 10} 秒）`);
      return;
    }
    setVideoRefError('');
    saveRefVideos([...refVideos, url]);
  }, [refVideos, probeVideoSec, saveRefVideos]);

  const removeRefVideo = useCallback((url: string) => {
    setVideoRefError('');
    saveRefVideos(refVideos.filter((u) => u !== url));
  }, [refVideos, saveRefVideos]);

  /* [v221] 「获取视频」候选 = 本项目已生成成功且未重复的视频（数据源就是面板已有的 videoHistory，
     不额外加接口）；标签用 shotById 补 SB 号与标题。 */
  const projectVideoOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: { url: string; cover?: string; shotId: string; shotNo?: number; title?: string; sec?: number }[] = [];
    for (const h of videoHistory) {
      if (h.videoStatus !== 'done' || !h.videoUrl || seen.has(h.videoUrl)) continue;
      seen.add(h.videoUrl);
      const s = shotById.get(h.shotId);
      out.push({
        url: h.videoUrl, cover: h.coverUrl, shotId: h.shotId,
        shotNo: s?.shotNo, title: s?.title, sec: h.durationSec ? Number(h.durationSec) : undefined,
      });
    }
    return out;
  }, [videoHistory, shotById]);

  const handleUploadRefVideo = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !projectId) return;
    if (!/\.(mp4|mov)$/i.test(file.name)) { setVideoRefError('仅支持 mp4 / mov 格式'); return; }
    if (file.size > 60 * 1024 * 1024) { setVideoRefError('视频大小超过 60MB'); return; }
    setVideoRefUploading(true);
    setVideoRefError('');
    try {
      const r = await api.uploadRefVideo(projectId, file);
      await addRefVideo(r.url);
    } catch (err) {
      setVideoRefError(err instanceof Error ? err.message : '上传失败');
    } finally {
      setVideoRefUploading(false);
    }
  }, [projectId, addRefVideo]);

  /* [v152] 参考生视频模式也支持「首帧/尾帧」取景框 —— 对齐官方 Seedance 案例。
     官方口径：图生视频-首帧 / 图生视频-首尾帧 / 全模态参考生视频是**三种互斥场景**；
     但「全模态参考生视频可通过提示词指定参考图片作为首帧/尾帧」，即参考生场景下首尾帧
     靠**提示词**表达 —— 正是官方 demo（两张图都打 reference_image，提示词里写
     「首帧为图片1 / 尾帧定格为图片2」）的做法。
     故本框中选中的图：① 自动加入参考图列表（保证真正下发给上游）② 提交时自动在提示词里
     标注「首帧为 [ImageN] / 尾帧定格为 [ImageN]」。
     数据仍存 shots.first_frame_url / last_frame_url，与图生模式共用同一份存储。 */
  const [frameUploading, setFrameUploading] = useState<'first' | 'last' | null>(null);

  const zoomImage = useCallback((url: string, name: string) => { setZoomRef({ imageUrl: url, name }); }, []);
  /* [v221] 参考视频点击 = 播放（同一个弹窗，换成 <video controls autoplay>） */
  const zoomVideo = useCallback((url: string, name: string) => { setZoomRef({ videoUrl: url, name }); }, []);

  /* [v152] 把 data URL（截帧产生的）转成 Storage 永久 URL —— 上游读不到 data URL。
     普通 http(s) URL 原样返回。 */
  const ensureHostedUrl = useCallback(async (url: string, slot: 'first' | 'last'): Promise<string> => {
    const raw = (url ?? '').trim();
    if (!raw) return '';
    if (!raw.startsWith('data:')) return raw;
    setFrameUploading(slot);
    try {
      const up = await api.uploadRefImage(projectId, dataUrlToFile(raw, `${slot}-frame.png`));
      const hosted = up?.url ?? '';
      if (!hosted) throw new Error('上传返回为空');
      return hosted;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '首尾帧图上传失败');
      return '';
    } finally {
      setFrameUploading(null);
    }
  }, [projectId]);

  /* [v152] 设置/清除首帧、尾帧图。
     - 选中：先转 Storage URL，再写入 firstFrameUrl/lastFrameUrl（PATCH 落库）。
     - 清除：从 firstFrameUrl/lastFrameUrl 移除。
     [v153] ⚠️ **首/尾帧一律不并入 refImageUrls**（用户报「首帧图被加到角色图里」）：
     此前把首尾帧也塞进 refImageUrls，refKindOf 的兜底轮转按 idx%3 会把它猜成场地/角色/道具
     （第 5 张 → 4%3=1 → 人物 → 显示成角色图），且落库后刷新 @ImageN 编号整体漂移。
     现在 refImageUrls 只代表「场地/角色/道具三组参考图」；首尾帧由独立字段承载，
     下发给上游时才在 submitRefImageUrls 里拼接（见其注释）。 */
  const applyFrameImage = useCallback(async (raw: string, slot: 'first' | 'last'): Promise<string | null> => {
    const hosted = await ensureHostedUrl(raw, slot);
    if (!hosted) return null;
    /* [v153b] 首/尾帧不属于场地/人物/道具三组 → 空 kind */
    setRefKindMap((prev) => ({ ...prev, [hosted]: '' }));
    setHiddenRefUrls((prev) => prev.filter((u) => u !== hosted));
    /* [v153b] ⚠️ 防御性保证：首/尾帧**绝不能**残留在 refImageUrls 里。
       它若留在参考图列表，refKindOf 的兜底轮转（idx % 3）会把它分到场地/角色/道具某一组，
       用户就会在「道具图」里看到一张自己没选过的首帧图（用户报过的现象）。
       历史脏数据（上传的首帧图被并入 ref_images）已在 DB 侧清洗，这里再堵一次入口。 */
    setRefImageUrls((prev) => prev.filter((u) => u !== hosted));
    if (slot === 'first') setFirstFrameUrl(hosted);
    else setLastFrameUrl(hosted);
    return hosted;
  }, [ensureHostedUrl]);

  const clearFrameImage = useCallback((slot: 'first' | 'last') => {
    const cur = slot === 'first' ? firstFrameUrl : lastFrameUrl;
    if (slot === 'first') setFirstFrameUrl('');
    else setLastFrameUrl('');
    if (!cur) return;
    /* [v153] 首/尾帧不在 refImageUrls 里（不再并入），故无需从参考图列表移除 */
  }, [firstFrameUrl, lastFrameUrl]);

  /* [v87] 参考块「加入参考」的落点（[v129] 参考生视频提交用 refImageUrls，支持多图）
     [v109] 重新添加已删除（隐藏）的图 = 重新添加 → 解除隐藏（相册恢复显示）
     [v188] 由 toggleRef 拆成 addRef：参考块缩略图的点击语义变了 ——
       用户 2026-10-16 原话「自动匹配的资产点击一下为什么直接删除了，逻辑应该是直接打开放大图」。
       自动匹配进来的资产**本来就已经在 refImageUrls 里**，而旧实现是「在参考里 → 点一下移除」，
       于是这些图一碰就消失，用户以为是把图删掉了（实测反馈）。
       现在点击统一是「打开放大图」，「加入参考 / 从参考移除」都收进 hover 浮层按钮。
       故这里只保留**幂等的添加**语义（已在参考里则什么都不做，绝不误删）。 */
  const addRef = useCallback((url: string) => {
    setRefImageUrls((prev) => (prev.includes(url) ? prev : [...prev, url].slice(0, MAX_REF_IMAGES)));
    setHiddenRefUrls((prev) => (prev.includes(url) ? prev.filter((u) => u !== url) : prev));
  }, []);

  /* ===== [v89] 「分镜镜头」面板：列出**当前分镜**（SB01）的镜头（SH01/SH02...） =====
     用户口径：SB01 是分镜、SH01 是它的分镜镜头；列表与生成都**针对当前分镜**；
     点镜头只展开该镜头详情，**不切换**工作台的分镜。字段改动先落 draft，点「保存」才写库。 */
  const [shotPanelOpen, setShotPanelOpen] = useState(true);
  const [lenses, setLenses] = useState<ShotLens[]>([]);
  const [lensesLoading, setLensesLoading] = useState(false);
  const [expandedLensId, setExpandedLensId] = useState<string | null>(null);
  const [lensDraft, setLensDraft] = useState<Record<string, Partial<ShotLens>>>({});
  const [savingLensId, setSavingLensId] = useState<string | null>(null);
  const [deleteLensTarget, setDeleteLensTarget] = useState<ShotLens | null>(null);
  const [deletingLens, setDeletingLens] = useState(false);
  /* 镜头生成弹窗（数量 0 = 按分镜时长 / 3 秒自动决定） */
  const [lensGenOpen, setLensGenOpen] = useState(false);
  const [lensGenCount, setLensGenCount] = useState('0');
  const [lensGenModel, setLensGenModel] = useState('');
  const [lensGenPrompt, setLensGenPrompt] = useState('');
  const [lensGenerating, setLensGenerating] = useState(false);

  const loadLenses = useCallback(async (shotId: string | null | undefined) => {
    if (!shotId) { setLenses([]); return; }
    setLensesLoading(true);
    try {
      const r = await api.listShotLenses(shotId);
      setLenses(r.items ?? []);
    } catch { setLenses([]); } finally { setLensesLoading(false); }
  }, []);

  /* 切换分镜 → 重新拉该分镜的镜头 */
  useEffect(() => { void loadLenses(mergedShot?.id); }, [mergedShot?.id, loadLenses]);

  const lensTotalDuration = useMemo(
    () => lenses.reduce((sum, l) => sum + (Number(l.durationSec) || 0), 0),
    [lenses],
  );
  /* 行数据 = 后端镜头 + 未保存的草稿 */
  const rowOfLens = useCallback(
    (l: ShotLens): ShotLens => ({ ...l, ...(lensDraft[l.id] ?? {}) }),
    [lensDraft],
  );
  /* 改任一字段：写入草稿并自动展开该行（保证能看到「保存」按钮） */
  const patchLensDraft = useCallback((lensId: string, patch: Partial<ShotLens>) => {
    setLensDraft((d) => ({ ...d, [lensId]: { ...(d[lensId] ?? {}), ...patch } }));
    setExpandedLensId((cur) => cur ?? lensId);
  }, []);
  const resetLensDraft = useCallback((lensId: string) => {
    setLensDraft((d) => { const n = { ...d }; delete n[lensId]; return n; });
  }, []);
  const saveLensRow = useCallback(async (l: ShotLens) => {
    const patch = lensDraft[l.id];
    if (!patch) return;
    setSavingLensId(l.id);
    try {
      await api.updateShotLens(l.id, patch);
      resetLensDraft(l.id);
      toast.success(`SH${String(l.lensNo).padStart(2, '0')} 已保存`);
      await loadLenses(mergedShot?.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '保存失败');
    } finally { setSavingLensId(null); }
  }, [lensDraft, resetLensDraft, loadLenses, mergedShot?.id]);
  /* 镜头生成：针对当前分镜生成，生成后替换该分镜现有镜头 */
  const runLensGenerate = useCallback(async () => {
    const sid = mergedShot?.id;
    if (!sid) { toast.error('请先选择分镜'); return; }
    setLensGenerating(true);
    try {
      const count = Number(lensGenCount) || 0;
      const r = await api.generateShotLenses(sid, {
        ...(count > 0 ? { count } : {}),
        ...(lensGenModel ? { model: lensGenModel } : {}),
        ...(lensGenPrompt.trim() ? { prompt: lensGenPrompt.trim() } : {}),
      });
      setLenses(r.items ?? []);
      setLensDraft({});
      setExpandedLensId((r.items ?? [])[0]?.id ?? null);
      setLensGenOpen(false);
      toast.success(`已为该分镜生成 ${(r.items ?? []).length} 个镜头`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '镜头生成失败');
    } finally { setLensGenerating(false); }
  }, [mergedShot?.id, lensGenCount, lensGenModel, lensGenPrompt]);
  /* 手动新增一个镜头 */
  const addLensRow = useCallback(async () => {
    const sid = mergedShot?.id;
    if (!sid) return;
    try {
      const l = await api.createShotLens(sid);
      setLenses((prev) => [...prev, l]);
      setExpandedLensId(l.id);
      toast.success(`已新增 SH${String(l.lensNo).padStart(2, '0')}`);
    } catch (e) { toast.error(e instanceof Error ? e.message : '新增失败'); }
  }, [mergedShot?.id]);
  /* 删除镜头（二次确认） */
  const removeLensRow = useCallback(async (l: ShotLens) => {
    setDeletingLens(true);
    try {
      await api.deleteShotLens(l.id);
      resetLensDraft(l.id);
      toast.success(`SH${String(l.lensNo).padStart(2, '0')} 已删除`);
      setDeleteLensTarget(null);
      await loadLenses(mergedShot?.id);
    } catch { toast.error('删除失败'); }
    finally { setDeletingLens(false); }
  }, [resetLensDraft, loadLenses, mergedShot?.id]);

  /* [v105] 记录候选/手动资产 url→kind，供 refKindOf 稳定分组 */
  useEffect(() => {
    if (!manualRefs.length) return;
    setRefKindMap((prev) => {
      const next = { ...prev };
      for (const a of manualRefs) {
        if (a.imageUrl && !next[a.imageUrl]) next[a.imageUrl] = a.kind;
      }
      return next;
    });
  }, [manualRefs]);

  /* [v103] 引用素材序号：跨分组按显示顺序连续编号 1,2,3…。
     [v152] 改用 submitRefImageUrls（含首/尾帧追加在末尾）计算索引，保证首尾帧图也有正确的编号
     （此前 rstSeqOf 用 refKindOf 分组 → 首尾帧 kind='' 不进任何组 → 编号为 0）。 */
  const refSeqOf = useCallback((url: string): number => {
    return submitRefImageUrls.indexOf(url) + 1;
  }, [submitRefImageUrls]);

  /* [v103] 提示词输入框随内容自适应高度（内容多自动变高，不出现滚动条）
     [v146] 依赖 promptDraft（输入框真实内容），不再随轮询 mergedShot 变化触发高度重算
     [v146c] 修复「输入时滚动条跳 / 按空格跳到最上面」：
       ① 不再 `height='auto'` 先塌缩再重设（每次输入都把高度先塌到最小再弹回 → 滚动位置被重置，视觉上狂跳）；
       ② 只在 scrollHeight 确实变化（>1px）时才更新高度，避免每次击键都写 style；
       ③ **关键**：scrollHeight 不含上下 border，直接设成 scrollHeight 会让 clientHeight 恒小 2px →
          textarea 内部永远处于临界溢出 → 光标在末尾时浏览器反复微调内部滚动 → 看起来「滚动条跳/跳顶」。
          补上 border 高度（clientHeight = height - borderTop - borderBottom），让 clientHeight >= scrollHeight。 */
  useEffect(() => {
    const el = promptRef.current;
    if (!el || !paramsOpen) return;
    const prevScrollTop = el.scrollTop;
    const cs = getComputedStyle(el);
    const borderV = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
    const h = `${el.scrollHeight + borderV}px`;
    if (el.style.height !== h) {
      el.style.height = h;
      el.scrollTop = prevScrollTop;
    }
  }, [promptDraft, paramsOpen]);

  /* [v113-问题2] 统计提示词文本里的「镜头N：」分段数（N 为连续自然数 1,2,3…），无镜头段返回 0 */
  const countLensSections = useCallback((text: string): number => {
    let count = 0;
    let idx = 1;
    while (text.includes(`镜头${idx}：`)) {
      count++;
      idx++;
    }
    return count;
  }, []);

  /* [v113-问题2] 服务端回退模板兜底：把镜头列表逐镜拼进【镜头阶段】章节。
     [v146-问题1] 原判据 `countLensSections(expanded) > 0` 会"只要已有镜头段就原样返回"，
     导致镜头数与当前列表不符时无法重建（8 镜照抄）。改为传入期望镜头数，**不符即重建**。 */
  const buildLensTemplateFallback = useCallback((expanded: string, expect?: number): string => {
    if (!lenses.length) return expanded;
    const got = countLensSections(expanded);
    if (got > 0 && (expect === undefined || got === expect)) return expanded;
    const total = Number(lensTotalDuration) > 0 ? lensTotalDuration : lenses.reduce((a, l) => a + (Number(l.durationSec) || 0), 0);
    const lensLines = lenses
      .map((l, i) => {
        const start = lenses.slice(0, i).reduce((a, x) => a + (Number(x.durationSec) || 0), 0);
        const dur = Number(l.durationSec) || 0;
        /* [v140] 旁白已并入 originalDialogue（加 （旁白）前缀），模板直接取对白 */
        const spoken = (l.originalDialogue ?? '').trim();
        return `镜头${i + 1}：\n时间：${start}s - ${start + dur}s\n景别：${l.shotSize ?? ''}\n运镜方式：${l.cameraMovement ?? ''}\n人物位置：${l.cameraPosition ?? ''}\n画面内容与表达：${l.cameraDescription ?? ''}\n台词/旁白：${spoken || '无'}`;
      })
      .join('\n');
    return expanded.replace(/【镜头阶段】[\s\S]*?(?=\n?【风格层】)/, `【镜头阶段】\n本镜头总时长：${total}s\n${lensLines}\n`);
  }, [lenses, lensTotalDuration, countLensSections]);

  /* [v92] 「提示词提取」= 调大模型按固定模板生成（[v112] 不再本地拼，模板见后端 buildTemplatedPrompt：
     【主体与参考定义】@ImageN /【一致性约束】/【镜头阶段】/【风格层】） */
  const [extracting, setExtracting] = useState(false);
  /* [v130] 提示词优化面板：展开时显示项目风格+参考图+优化方向输入 */
  const [optimizeOpen, setOptimizeOpen] = useState(false);
  const [optimizeDirection, setOptimizeDirection] = useState('');
  const [optimizing, setOptimizing] = useState(false);
  const [projectStyle, setProjectStyle] = useState<{ styleName: string; definition: string } | null>(null);

  /* [v133] 帧截取弹窗：通过 Vite 代理加载视频（Canvas 同源不 taint）→ 截取当前帧 */
  const [frameCaptureOpen, setFrameCaptureOpen] = useState(false);
  const [frameCaptureSlot, setFrameCaptureSlot] = useState<'first' | 'last'>('first');
  const [captureVideoSrc, setCaptureVideoSrc] = useState('');
  const openFrameCapture = useCallback((slot: 'first' | 'last') => {
    setFrameCaptureSlot(slot);
    setCaptureVideoSrc('');
    setFrameCaptureOpen(true);
  }, []);
  const frameCaptureVideoRef = useRef<HTMLVideoElement | null>(null);
  /* [v147b] 主预览 video ref：切换历史后 onLoadedData 立即暂停 + 归零到开头 */
  const mainVideoRef = useRef<HTMLVideoElement | null>(null);
  const frameCaptureCanvasRef = useRef<HTMLCanvasElement | null>(null);

  /* [v133] 对象存储 URL → 同源代理路径（避免 Canvas 跨域 taint）
     [v133g] 原硬编码 MinIO 地址（8.134.196.145:9000），生产换存储即失效。
     现改为运行时配置驱动（镜像可跨环境复用）：
       - VITE_STORAGE_ORIGIN：对象存储公网前缀（含 bucket）
       - VITE_STORAGE_PROXY_BASE：同源代理前缀（dev=Vite proxy，prod=Nginx 反代）
     命中前缀才改写，其余（本地 /files、已是同源）原样返回。 */
  const proxyVideoUrl = useCallback((url: string) => {
    if (!url) return url;
    const storageOrigin = runtimeConfig(
      "VITE_STORAGE_ORIGIN",
      "http://8.134.196.145:9000/yingju",
    );
    const proxyBase = runtimeConfig("VITE_STORAGE_PROXY_BASE", "/api/storage-proxy");
    if (storageOrigin && url.startsWith(storageOrigin)) {
      return proxyBase + url.substring(storageOrigin.length);
    }
    return url;
  }, []);

  /* [v133] Canvas 截取视频当前帧 → 返回 data URL */
  const captureVideoFrame = useCallback((): string | null => {
    const video = frameCaptureVideoRef.current;
    const canvas = frameCaptureCanvasRef.current;
    if (!video || !canvas) return null;
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 360;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    try {
      return canvas.toDataURL('image/jpeg', 0.9);
    } catch (e) {
      toast.error('截帧失败：' + (e instanceof Error ? e.message : '未知错误'));
      return null;
    }
  }, []);
  const fillPromptFromShot = useCallback(async () => {
    const s = mergedShot;
    if (!s) return;
    if (extracting) return;
    /* [v236] 「视频复刻」模式走 ASR：把参考视频的原声转成带时间戳的台词。
       为什么这条分支必须独立：复刻场景下用户要的是「原视频说了什么」，台词只存在于参考视频的
       音轨里（画面是深度图/无字幕，分镜 DB 的对白字段也是空的），大模型模板生成不出这段内容。
       非复刻模式保持原有的「LLM 按固定模板扩写」逻辑不变。 */
    if (genMode === 'video_replica') {
      const refUrl = refVideos[0] ?? mergedShot?.refVideoUrl ?? '';
      if (!refUrl) {
        toast.error('请先上传参考视频，再提取台词');
        return;
      }
      setExtracting(true);
      try {
        const r = await api.asrExtract(s.id, refUrl);
        if (r.text && r.text.trim()) {
          setShotsLocal({ ...s, promptVideo: r.text }, s.id);
          /* [v236] 同步到草稿态：提示词框受控于 promptDraft，只改 promptVideo 界面不会跟着变 */
          setPromptDraft(r.text);
          setParamsOpen(true);
          if (r.warning) toast.warning(r.warning);
        } else {
          toast.error('未识别到语音内容，请确认参考视频里有人声');
        }
      } catch (e) {
        handleGenerateError(e, '台词提取失败');
      } finally { setExtracting(false); }
      return;
    }
    /* [v130] 提取前先把所有未保存的镜头草稿落库，确保 LLM 拿到最新的对白/描述等字段。
       此前用户编辑镜头字段后不点保存直接提取 → DB 还是旧值 → LLM 输出不含最新改动。 */
    const dirtyIds = Object.keys(lensDraft);
    if (dirtyIds.length > 0) {
      const dirtyLenses = lenses.filter((l) => lensDraft[l.id]);
      if (dirtyLenses.length > 0) {
        try {
          await Promise.all(dirtyLenses.map((l) => api.updateShotLens(l.id, lensDraft[l.id]!)));
          dirtyLenses.forEach((l) => { const d = { ...lensDraft }; delete d[l.id]; setLensDraft(d); });
          toast.success(`已自动保存 ${dirtyLenses.length} 个镜头的修改`);
        } catch {
          toast.warning('部分镜头修改保存失败，提取可能不含最新改动');
        }
      }
    }
    setExtracting(true);
    try {
      const r = await api.expandShotPrompt(s.id, expandModel ? { model: expandModel } : undefined);
      if (r.ok) {
        /* [v113-问题2] 提取结果镜头完整性校验：分镜有细分镜头时，若 LLM 输出丢了镜头（曾把 4 镜头压成 1 条 6s），
           不覆盖本地/DB，改用服务端回退的完整模板（后端已对同情况回退，这里兜底前端显示）。
           [v146-问题1] ⚠️ 原判据为 `lensCount > 0`（只要输出里有镜头段就放行），
           漏掉"输出镜头数 != 当前镜头列表数"——用户删镜头（8→6）后 LLM 沿用旧提示词的 8 镜会被放行。
           改为与 lenses.length **严格相等**判定，多一个少一个都用本地模板兜底。 */
        const lensCount = countLensSections(r.expandedPrompt);
        const expect = lenses.length;
        if (expect === 0 || lensCount === expect) {
          setShotsLocal({ ...s, promptVideo: r.expandedPrompt }, s.id);
        } else {
          /* [v146] 镜头数不符即静默用当前镜头列表重建（所见即所得：输入框内容直接变，
             不弹任何提示。用户明确否决 toast 式反馈）。 */
          const safe = buildLensTemplateFallback(r.expandedPrompt, expect);
          setShotsLocal({ ...s, promptVideo: safe }, s.id);
        }
        setParamsOpen(true);
        if (r.balance !== undefined) applyBalance(r.balance);
        toast.success(`已按模板提取提示词（${r.providerName ?? ''}）`);
      } else {
        toast.error(r.warning ?? '提示词提取失败');
      }
      onChanged?.();
    } catch (e) {
      handleGenerateError(e, '提取失败');
    } finally { setExtracting(false); }
  }, [mergedShot, extracting, expandModel, setShotsLocal, onChanged, countLensSections, buildLensTemplateFallback, lenses, genMode, refVideos]);

  /* [v90] 缩略图「删除」= 从参考中移除（[v106] 不再隐藏候选块：删除后图回到候选块，可重新添加）
     [v109] 用户口径：hover X = 真正删除 → 下方引用消失 + 上方相册也不显示该图。
       从 refImageUrls 移出 + 记入 hiddenRefUrls（持久化，返回再进来保持隐藏）；
       重新通过「添加X」选择同一资产会重新显示。 */
  const removeRef = useCallback((url: string) => {
    setRefImageUrls((prev) => prev.filter((u) => u !== url));
    setHiddenRefUrls((prev) => (prev.includes(url) ? prev : [...prev, url]));
    toast.success('已从参考中移除');
  }, []);

  /* [v86] 下载当前预览视频（blob 优先，失败退回新窗口） */
  const downloadCurrent = useCallback(async () => {
    if (!previewSrc) return;
    const name = `SB${String(mergedShot?.shotNo ?? 0).padStart(2, '0')}_视频.mp4`;
    try {
      const res = await fetch(previewSrc);
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const el = document.createElement('a');
      el.href = objUrl;
      el.download = name;
      el.click();
      URL.revokeObjectURL(objUrl);
    } catch {
      window.open(previewSrc, '_blank', 'noopener');
    }
  }, [previewSrc, mergedShot?.shotNo]);

  /* 模型加载 */
  useEffect(() => {
    api.availableModels()
      .then((r) => {
        const vids = r.models.filter((m) => m.type === 'video');
        setVideoModelsRaw(vids);
        /* [v141] 保留 videoSubType：此前只留 code/name/simulated，把 videoSubType 丢掉后
           modelsForMode 回退 code 后缀匹配 → Seedance 等无 -t2v/-i2v/-r2v 后缀的模型被误过滤，
           表现为「选了文生视频模式却没有 Seedance」。现在透传后台配置的 videoSubType。 */
        const list = vids.map((m) => ({ code: m.code, name: m.name || m.code, simulated: m.simulated, videoSubType: m.videoSubType }));
        setVideoModels(list);
        /* [v188] 默认视频模型 = **后台模型目录里勾选的默认模型**（isDefault=1）——用户原话
           「在视频制作的时候那个页面，视频模型默认是后台选中的默认模型」。
           此前这里写死「首个 r2v → 首个 i2v → 列表首个」，把后台的默认配置完全忽略
           （同族页面 一键生成 / 资产页 / 视频拆解弹窗 早已按 isDefault 取，就这两处漏了）。
           ⚠️ 只有「默认模型支持当前模式」时才用它：本面板初始模式是**参考生视频**
           （见 genMode 的 useState 初值），若后台默认是纯 t2v 模型，直接套用会让参考图提交失败
           → 不满足时退回原有兜底（首个 r2v → 首个 i2v → 列表首个）。 */
        const catalogDef = pickDefaultModel(vids);
        const defUsable = !!catalogDef
          && modelSupportsMode({ code: catalogDef.code, videoSubType: catalogDef.videoSubType }, 'reference2video');
        /* [v93] 未选参考图前统一以「参考图类模型」为默认；[v129] 优先 r2v（参考生视频，多图），
           其次 i2v（首帧）。真正进入分镜后由下方回落 effect 按 refImageUrls 是否有图再纠正。 */
        const firstR2v = list.find((m) => isR2vCode(m.code));
        const firstI2v = list.find((m) => isI2vCode(m.code));
        /* [v235] 🔴 用户留存值优先：只在「用户上次选过的模型仍然可用」时才用它，
           否则才走后台默认/兜底。这样「改完模型 → 刷新/重进」模型不再变回默认；
           模型被后台下架/换了模式导致不可用时，也不会卡死（自动退回可用模型）。 */
        const saved = readVideoGenParams(projectId);
        const savedUsable = !!saved.model && list.some((m) => m.code === saved.model);
        setModel(savedUsable ? saved.model! : (defUsable ? catalogDef!.code : (firstR2v?.code ?? firstI2v?.code ?? list[0]?.code ?? '')));
        const chats = r.models.filter((m) => m.type === 'chat' || m.type === 'llm' || m.type === 'completion')
          .map((m) => ({ code: m.code, name: m.name || m.code }));
        setChatModels(chats);
        /* [v93] 扩写模型默认跟顶栏全局 LLM 模型一致 */
        const gModel = readGlobalChatModel();
        setExpandModel(gModel && chats.some((c) => c.code === gModel) ? gModel : (chats[0]?.code ?? ''));
      })
      .catch(() => undefined);
  }, []);

  /* [v133] 自动回落限定在当前 genMode 范围内。此前 pickFallbackVideoModel(videoModels, ...)
     可能选到 modelsForMode 之外的模型（如参考生模式无参考图→回落 t2v，t2v 不在 r2v 候选里），
     导致 model 值在外 → Select 空选 + 用户重新选时又被 effect 盖回 → 表现为「闪一下选不上」。 */
  useEffect(() => {
    if (!model || videoModels.length === 0) return;
    if (!mergedShot?.id || refsHydratedFor !== mergedShot.id) return;
    /* 第一步：确保 model 在 modelsForMode 内（当前 genMode 的过滤范围） */
    if (modelsForMode.length > 0 && modelsForMode.some((m) => m.code === model)) return;
    /* model 不在当前模式可选范围内 → 切到该模式第一个可用模型 */
    if (modelsForMode.length > 0) {
      setModel(modelsForMode[0].code);
    } else {
      setModel('');
    }
  }, [model, modelsForMode, videoModels, refImageUrls, refsHydratedFor, mergedShot?.id]);

  /* 初始定位：targetShotId（父组件点「制作」进入）→ 定位集/幕/分镜 */
  useEffect(() => {
    if (targetShotId && shots.some((s) => s.id === targetShotId)) {
      const t = shots.find((s) => s.id === targetShotId)!;
      const ep = episodes.find((e) => (e.scenes ?? []).some((sc) => sc.id === t.sceneId));
      setSelectedEpisodeId(ep?.id ?? episodes[0]?.id ?? null);
      setSelectedSceneId(t.sceneId ?? null);
      setSelectedShotId(t.id);
    } else if (!selectedShotId) {
      const ep = episodes[0];
      const sc = ep?.scenes?.[0];
      const st = sc ? shots.find((s) => s.sceneId === sc.id) : undefined;
      setSelectedEpisodeId(ep?.id ?? null);
      setSelectedSceneId(sc?.id ?? null);
      setSelectedShotId(st?.id ?? null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetShotId, shots, episodes]);

  /* [v84] 切换镜头（含点左侧「分镜导航」切换工作台目标镜头）时重置历史缩略图选中项：
     histIdx 是下标而非 id，跨镜头会指到别的历史记录 */
  useEffect(() => {
    setHistIdx(-1);
    setRejectTarget(null);
  }, [selectedShotId]);

  /* 项目比例联动
     [v235] 有留存比例时**让位**：用户在制作页改过的比例不能被「项目比例」重新盖回默认，
     否则「重新进制作页又变回去」这个 bug 会复发。只有从来没存过（首次使用）才跟随项目。 */
  useEffect(() => {
    if (!projectAspect) return;
    if (readVideoGenParams(projectId).aspectRatio) return;   /* 有留存 → 不覆盖 */
    setAspect(projectAspect);
  }, [projectAspect, projectId]);

  /* [v235] 参数留存：比例/分辨率/生成模式/视频时长/模型 任一变化 → 静默写入 localStorage。
     不弹提示（用户要求），刷新/重进制作页时由上面各 useState 初值还原。
     · model 为空时不写：避免「模型列表尚未加载完」把已留存的模型冲成空串。
     · genMode 固定写入：模式是用户主动选的，必须记住。
     [v262] 键按项目隔离；同时记下 `baseResolution`（留此时的**项目**分辨率），
     供下次读取时判断「项目设置是否已改过、这份留存还作不作数」。 */
  useEffect(() => {
    if (!model) return;
    saveVideoGenParams(projectId, {
      aspectRatio: aspect,
      resolution,
      mode: genMode,
      model,
      /* 视频复刻时长只在复刻模式下有意义，其它模式不记，避免脏值回填 */
      replicaDuration: genMode === 'video_replica' ? replicaDuration : '',
      baseResolution: projectResolution || '720P',
    });
  }, [projectId, aspect, resolution, genMode, model, replicaDuration, projectResolution]);

  /* 历史加载 */
  const reloadVideoHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const r = await api.shotVideoHistory(undefined, projectId);
      const items = r.items ?? [];
      setVideoHistory(items);
      setWorkbenchPreviewOverride((prev) => (prev && items.some((h) => h.videoUrl === prev) ? prev : null));
    } catch { /* 忽略 */ }
    finally { setHistoryLoading(false); }
  }, [projectId]);
  useEffect(() => { void reloadVideoHistory(); }, [reloadVideoHistory]);

  /* [v81] 审核：候选 / 批准 / 拒绝（批准回写分镜主视频；[v114] 拒绝 = 物理删除该条历史 + 视频文件） */
  const reviewHistory = useCallback(async (h: VideoHistoryItem, status: 'candidate' | 'approved' | 'rejected') => {
    setReviewingId(h.id);
    try {
      const updated = await api.reviewShotVideo(h.id, status);
      if (status === 'rejected') {
        /* [v114] 拒绝 = 后端已物理删除记录 + 视频文件；本地镜像同步移除，若被拒版本是主视频则清空预览 */
        setVideoHistory((prev) => prev.filter((x) => x.id !== h.id));
        if (mergedShot?.videoUrl && h.videoUrl && mergedShot.videoUrl === h.videoUrl) {
          setShotsLocal({ ...mergedShot, videoUrl: '', videoStatus: 'pending' } as Shot, h.shotId);
        }
        if (histIdx >= 0) {
          setHistIdx((prev) => {
            const idx = selectedShotHistory.findIndex((x) => x.id === h.id);
            if (idx < 0) return prev;
            const remaining = selectedShotHistory.length - 1;
            return remaining === 0 ? -1 : Math.max(0, Math.min(idx, remaining - 1));
          });
        }
        toast.success('已删除该历史版本（记录与视频文件）');
      } else {
        setVideoHistory((prev) => prev.map((x) => (x.id === h.id ? { ...x, ...updated } : x)));
        if (status === 'approved') {
          /* 批准后其余历史置候选，同步本地镜像 */
          setVideoHistory((prev) => prev.map((x) => (x.shotId === h.shotId && x.id !== h.id ? { ...x, reviewStatus: 'candidate' } : x)));
          /* 回写分镜主视频（本地镜像立即生效） */
          setShotsLocal({ ...mergedShot, videoUrl: h.videoUrl, videoStatus: 'done' } as Shot, h.shotId);
          setHistIdx(selectedShotHistory.findIndex((x) => x.id === h.id));
          toast.success('已批准为该镜头主视频，其余历史转为候选');
        } else if (status === 'candidate') {
          toast.success('已设为候选');
        }
      }
      void reloadVideoHistory();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '审核失败');
    } finally {
      setReviewingId(null);
    }
  }, [mergedShot, selectedShotHistory, setShotsLocal, reloadVideoHistory, histIdx]);

  /* 轮询/进度辅助 */
  const stopPoll = useCallback((shotId: string) => {
    const t = pollTimers.current.get(shotId);
    if (t) { clearInterval(t); pollTimers.current.delete(shotId); }
    pollCtxMap.current.delete(shotId);
  }, []);
  const stopProgress = useCallback((shotId: string) => {
    const t = progressTimers.current.get(shotId);
    if (t) { clearInterval(t); progressTimers.current.delete(shotId); }
  }, []);
  const setShotProgress = useCallback((shotId: string, value: number, localTaskId?: string) => {
    progressRef.current = { ...progressRef.current, [shotId]: value };
    setProgressMap((p) => ({ ...p, [shotId]: value }));
    if (localTaskId) setTasks((ts) => ts.map((t) => (t.id === localTaskId ? { ...t, progress: value } : t)));
  }, []);
  const finishTask = useCallback((shotId: string, localTaskId: string | undefined, status: GenTask['status']) => {
    setTasks((ts) => ts.map((t) => ((localTaskId ? t.id === localTaskId : t.shotId === shotId)
      ? { ...t, status, endedAt: Date.now(), progress: status === 'done' ? 100 : t.progress } : t)));
  }, []);
  const startProgress = useCallback((shotId: string, localTaskId: string) => {
    stopProgress(shotId);
    setShotProgress(shotId, 0, localTaskId);
    /* [v146] 排队模拟进度：固定小步长单调递增（每 400ms +2~3，封顶 30%），
       不再用 Math.random()*8 忽快忽慢地跳——用户反映进度条「跳来跳去」。
       轮询首次拿到真实进度后（isFirstReal）会停掉本定时器，改走真实 pct。 */
    const t = setInterval(() => {
      setShotProgress(shotId, Math.min(30, (progressRef.current[shotId] ?? 0) + 2 + ((Date.now() >> 3) % 2)), localTaskId);
    }, 400);
    progressTimers.current.set(shotId, t);
  }, [stopProgress, setShotProgress]);

  const pollVideoStatus = useCallback((shotId: string, shotNo: number, localTaskId?: string) => {
    if (pollTimers.current.has(shotId)) return;
    pollCtxMap.current.set(shotId, { taskId: '', localTaskId: localTaskId ?? '' });
    let polls = 0; let realStarted = false; let inFlight = false;
    const tick = async () => {
      if (inFlight) return;
      inFlight = true; polls += 1;
      try {
        if (polls > 120) {
          stopPoll(shotId); stopProgress(shotId); finishTask(shotId, localTaskId, 'failed');
          toast.error(`镜头 ${shotNo} 视频生成超时，任务仍在后台执行，可稍后刷新查看`);
          return;
        }
        const r = await api.getShotVideoTask(shotId);
        const isFirstReal = !realStarted;
        if (isFirstReal) { realStarted = true; stopProgress(shotId); }
        const prev = progressRef.current[shotId] ?? 0;
        const real = r.status === 'queued' ? 0 : Math.min(99, Math.max(0, r.progress ?? 0));
        const pct = r.status === 'completed' ? 100 : (isFirstReal ? real : Math.max(prev, real));
        setShotProgress(shotId, pct, localTaskId);
        if (r.status === 'completed') {
          stopPoll(shotId); stopProgress(shotId); finishTask(shotId, localTaskId, 'done');
          mergeShotFromBackend(r.shot, shotId);
          toast.success(`镜头 ${shotNo} 视频生成完成`);
          void reloadVideoHistory(); onChanged?.();
        } else if (r.status === 'failed') {
          stopPoll(shotId); stopProgress(shotId); finishTask(shotId, localTaskId, 'failed');
          mergeShotFromBackend(r.shot, shotId);
          toast.error(`镜头 ${shotNo} 视频生成失败：${r.error ?? '未知错误'}`);
          void reloadVideoHistory(); onChanged?.();
        }
      } catch { /* 忽略 */ }
      finally { inFlight = false; }
    };
    const t = setInterval(tick, 5000);
    pollTimers.current.set(shotId, t);
    void tick();
  }, [stopPoll, stopProgress, finishTask, setShotProgress, reloadVideoHistory, onChanged, setShotsLocal, mergeShotFromBackend]);

  /* 生成中任务恢复轮询 */
  useEffect(() => {
    shots.filter((s) => s.videoStatus === 'generating').forEach((s) => {
      if (!pollTimers.current.has(s.id)) pollVideoStatus(s.id, s.shotNo);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shots.length]);

  /* 卸载清理 */
  useEffect(() => () => {
    pollTimers.current.forEach((t) => clearInterval(t)); pollTimers.current.clear();
    progressTimers.current.forEach((t) => clearInterval(t)); progressTimers.current.clear();
  }, []);

  /* 页面切回前台立即刷新进度 */
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      pollCtxMap.current.forEach((ctx, shotId) => {
        void api.getShotVideoTask(shotId).then((r) => {
          const pct = r.status === 'completed' ? 100 : (r.status === 'queued' ? 0 : Math.min(99, Math.max(0, r.progress ?? 0)));
          setShotProgress(shotId, pct, ctx.localTaskId || undefined);
        }).catch(() => undefined);
      });
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [setShotProgress]);

  /* 视频生成（提交 → 轮询，支持并发上限 3） */
  const handleGenerateVideo = async () => {
    const shot = mergedShot;
    if (!shot) { toast.error('请先在左侧树中选择分镜'); return; }
    if (shot.videoStatus === 'generating') { toast.error('该分镜正在生成中'); return; }
    if (generatingCount >= 3) { toast.error('已有 3 个任务进行中，请等待或稍后再试'); return; }
    /* [v133] 提交门槛按生成模式判断：文生无需图；图生需首帧；参考生需参考图 */
    /* [v151] 首尾帧模式：解除「尚未上线」拦截，改为**首帧 + 尾帧都要有**的硬校验
       （Ark/Seedance 三场景互斥：首尾帧恰好 2 张，不能与参考图混用） */
    if (genMode === 'image2video_firstlast') {
      if (!firstFrameUrl || !lastFrameUrl) {
        toast.error('首尾帧模式需要同时提供首帧图与尾帧图');
        return;
      }
    } else if (genMode === 'image2video_first' && !firstFrameUrl) {
      toast.error(`${GEN_MODES.find((g) => g.value === genMode)?.label ?? genMode}需要首帧图`);
      return;
    }
    if (genMode === 'reference2video' && submitRefImageUrls.length === 0) {
      toast.error('参考生视频需要至少 1 张参考图');
      return;
    }
    /* [v225] 视频复刻：时长必填（按钮已置灰，这里兜底：直接调函数时仍会拦） */
    if (genMode === 'video_replica') {
      const d = Number(replicaDuration);
      if (!replicaDuration.trim() || !Number.isFinite(d) || d <= 0) {
        toast.error('视频复刻需要填写视频时长（秒）');
        return;
      }
    }
    const taskId = `t-${Date.now()}-${shot.id.slice(0, 4)}`;
    const task: GenTask = {
      id: taskId, name: `镜头 ${shot.shotNo} 视频`, shotId: shot.id,
      progress: 0, startedAt: Date.now(), status: 'rendering',
    };
    setTasks((prev) => [task, ...prev].slice(0, 20));
    startProgress(shot.id, taskId);
    setShotsLocal({ ...shot, videoStatus: 'generating' }, shot.id);
    try {
      /* [v113] 提交参数修正：
         1) prompt = 前端提示词框完整内容（原样全量提交，后端不再自行拼接导致漏内容）；
         2) duration = 镜头总秒数（分镜镜头总和 >0 用镜头总和，否则用分镜时长，不再写死 5s）；
         3) 删除遗留死参数 motionLevel（前后端均无消费方）
         [v114] duration 必须传**纯数字秒**（happyhorse 上游只认整数 [3,15]，字符串 "12s" 被忽略 → 回退默认 5s）。
         超过上游上限 15s 时截断到 15（上游超限会拒绝或回退） */
      const lensTotal = Number(lensTotalDuration) > 0 ? Number(lensTotalDuration) : (Number(shot.durationSec) || 5);
      /* [v225] 视频复刻：时长用用户填的值，原样透传（不套 [3,15] 截断 —— 复刻规格由用户给定） */
      const durationSec = genMode === 'video_replica'
        ? Number(replicaDuration)
        : Math.min(Math.max(Math.round(lensTotal), 3), 15);
      /* [v146] 提交用 promptDraft（提示词框当前真实内容）——不再读 mergedShot.promptVideo，
         避免生成中轮询覆盖导致提交的提示词与用户看到的不一致 */
      const promptText = (promptDraft ?? '').trim() || (shot.visualDescription ?? '').trim() || (shot.title ?? '');
      /* [v115-问题2] 刷新时机：请求**发出前**就起一个 0.3s/0.8s/1.5s 三次预刷定时器，
         不等网关返回（真实模型提交耗时数秒，等返回再刷用户会感觉「没有立马出现」）。
         后端 v115 预占位保证「HTTP 请求一到就落库 generating」，三次预刷必有一次命中；
         下方拿到 taskId 后再 await 刷一次兜底。 */
      const preRefreshTimers = [300, 800, 1500].map((ms) =>
        setTimeout(() => { void refreshTasksNow(); }, ms));
      const r = await api.generateShotVideo(shot.id, {
        aspectRatio: aspect, resolution, model,
        prompt: promptText,
        /* [v225] 视频复刻时在 parameters 里带 mode，后端可据此分流（不影响其它模式）
           [v288] 🔴 现在**两种模式都显式带**：
             后端 `isReplicaMode` 新增了「请求没表态就认分镜自己声明的身份」的兜底
             （为了修「在别处再提交一次就丢深度图」），如果前端只在复刻时带 mode，
             那么用户**主动从复刻切到参考生**时请求里就没有 mode → 后端兜底把身份拽回复刻，
             用户改的模式被无视。显式表态才能让「用户的选择」优先于「分镜的历史身份」。 */
        parameters: { duration: durationSec, mode: genMode === 'video_replica' ? 'video_replica' : genMode },
        /* [v133] 文生：不传图；图生：传首帧/尾帧图（独立 state）；参考生：传参考图 */
        /* [v151] 首尾帧：显式传 imageSubMode='firstlast'（后端据此走 Ark first_frame/last_frame 分流），
           图为 [首帧, 尾帧] **恰好 2 张**；首帧模式只传首帧 1 张 */
        /* [v152] 参考生：把首/尾帧图也一并传给后端（frameFirstUrl/frameLastUrl）。
           官方三场景互斥 → 参考生模式下这两张仍以 reference_image 下发，首尾语义靠后端
           在提示词前自动补「首帧为图片N / 尾帧定格为图片M」实现（与官方 demo 同形态）。 */
        ...(genMode === 'text2video' ? {} :
            genMode === 'image2video_firstlast' && firstFrameUrl && lastFrameUrl
              ? { imageUrls: [firstFrameUrl, lastFrameUrl], imageUrl: firstFrameUrl, imageSubMode: 'firstlast' }
              : genMode === 'image2video_first' && firstFrameUrl
                ? { imageUrls: [firstFrameUrl], imageUrl: firstFrameUrl }
                : (genMode === 'reference2video' || genMode === 'video_replica') && submitRefImageUrls.length
                  ? {
                    imageUrls: submitRefImageUrls, imageUrl: submitRefImageUrls[0],
                    /* [v225] 视频复刻没有首/尾帧语义（用户：只去掉首帧图尾帧图）——
                       即使 state 里残留着之前选的图，也**不带** frameFirstUrl/frameLastUrl */
                    ...(genMode === 'reference2video' && (firstFrameUrl || lastFrameUrl)
                      ? { frameFirstUrl: firstFrameUrl || undefined, frameLastUrl: lastFrameUrl || undefined }
                      : {}),
                  }
                  : {}),
      });
      preRefreshTimers.forEach((t) => clearTimeout(t));
      setChannelBusy(false);
      if (r.status === 'submitted' && r.taskId) {
        applyBalance(r.balance);
        mergeShotFromBackend(r.shot, shot.id);
        toast.info(`镜头 ${shot.shotNo} 视频任务已提交，正在生成…`);
        /* [v114-问题3] 提交返回（DB 已落库 generating）后立即强刷，确保任务列表即时出现 */
        await refreshTasksNow();
        pollVideoStatus(shot.id, shot.shotNo, taskId);
        return;
      }
      if (r.success) {
        stopProgress(shot.id); stopPoll(shot.id);
        finishTask(shot.id, taskId, 'done');
        applyBalance(r.balance);
        mergeShotFromBackend(r.shot, shot.id);
        if (r.warning) toast.info(r.warning);
        toast.success(`镜头 ${shot.shotNo} 视频生成完成，消耗 ${r.credits} 积分`);
        void reloadVideoHistory(); onChanged?.();
        void refreshTasksNow();
      } else {
        applyBalance(r.balance);
        mergeShotFromBackend(r.shot, shot.id);
        toast.info('视频生成中，请稍候…');
        pollVideoStatus(shot.id, shot.shotNo, taskId);
      }
    } catch (e) {
      stopProgress(shot.id); stopPoll(shot.id);
      finishTask(shot.id, taskId, 'failed');
      setShotsLocal({ ...shot, videoStatus: 'failed', videoError: e instanceof Error ? e.message : '生成失败' }, shot.id);
      if (handleGenerateError(e, '视频生成失败')) setChannelBusy(true);
    }
  };

  /* 取消/删除视频任务（二次确认后执行） */
  const handleConfirmCancel = async () => {
    const task = confirmTask;
    if (!task || cancelingId) return;
    setConfirmTask(null);
    setCancelingId(task.id);
    stopPoll(task.shotId); stopProgress(task.shotId);
    try {
      const r = await api.cancelShotVideoTask(task.shotId);
      applyBalance(r.balance);
      mergeShotFromBackend(r.shot, task.shotId);
      setTasks((ts) => ts.filter((t) => t.id !== task.id));
      toast.success('已删除任务' + (r.refunded ? `，已退回 ${r.refunded} 积分` : ''));
      void reloadVideoHistory(); onChanged?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '操作失败');
    } finally {
      setCancelingId(null);
    }
  };

  /* [v130] 打开提示词优化面板：拉项目视觉风格 + 展示参考图 */
  const openOptimizePanel = useCallback(async () => {
    if (!mergedShot) return;
    setOptimizeDirection('');
    setOptimizeOpen(true);
    /* 异步拉项目视觉风格（不阻塞面板打开） */
    try {
      const r = await api.getVisualStyleSelection(mergedShot.projectId);
      if (r && r.definition) setProjectStyle({ styleName: r.styleName ?? '', definition: r.definition });
    } catch { /* 忽略：没配置风格也允许优化 */ }
  }, [mergedShot]);

  /* [v130] 执行提示词优化 */
  const handleOptimize = async () => {
    const shot = mergedShot;
    if (!shot) return;
    const dir = optimizeDirection.trim();
    if (!dir) { toast.error('请输入优化方向'); return; }
    setOptimizing(true);
    try {
      const r = await api.optimizeShotPrompt(shot.id, { direction: dir, ...(expandModel ? { model: expandModel } : {}) });
      if (r.ok) {
        setShotsLocal({ ...shot, promptVideo: r.expandedPrompt }, shot.id);
        setPromptDraft(r.expandedPrompt);  /* [v146] 同步输入框 */
        if (r.balance !== undefined) applyBalance(r.balance);
        if (r.warning) toast.info(r.warning);
        else toast.success(`提示词已优化（${r.providerName ?? ''}）`);
        setOptimizeOpen(false);
      } else {
        toast.error(r.warning ?? '优化失败');
      }
      onChanged?.();
    } catch (e) {
      handleGenerateError(e, '优化失败');
    } finally { setOptimizing(false); }
  };

  /* LLM 扩写分镜提示词 */
  const handleExpand = async () => {
    const shot = mergedShot;
    if (!shot) return;
    setExpanding(true);
    try {
      const r = await api.expandShotPrompt(shot.id, expandModel ? { model: expandModel } : undefined);
      if (r.ok) {
        setShotsLocal({ ...shot, promptVideo: r.expandedPrompt }, shot.id);
        setPromptDraft(r.expandedPrompt);  /* [v146] 同步输入框 */
        if (r.balance !== undefined) applyBalance(r.balance);
        if (r.warning) toast.info(r.warning);
        else toast.success(`提示词已扩写（${r.providerName ?? ''}），消耗 ${r.credits} 积分`);
      } else {
        toast.error(r.warning ?? '提示词扩写失败');
      }
      onChanged?.();
    } catch (e) {
      handleGenerateError(e, '扩写失败');
    } finally { setExpanding(false); }
  };

  /* 资产库选图作为参考图（多选，未生成参考图的自动跳过） */
  /* [v133] 将截取的帧保存到独立的首帧/尾帧状态（与 refImageUrls 分离，避免模式切换时互相覆盖）
     [v152] 参考生模式：截帧图同时并入参考图列表（否则它不在 ref_images 里，切走再回来就丢），
     并记入 refKindMap 空 kind（首尾帧不计入场地/人物/道具三组编号）。 */
  const applyCapturedFrame = useCallback((dataUrl: string, slot: 'first' | 'last') => {
    setFrameCaptureOpen(false);
    void applyFrameImage(dataUrl, slot).then((ok) => {
      if (ok) toast.success(`已设置${slot === 'first' ? '首帧' : '尾帧'}图`);
    });
  }, [applyFrameImage]);

  const handlePickRefAsset = (assets: Asset[]) => {
    const urls = assets.map((a) => a.imageUrl ?? '').filter(Boolean);
    const skipped = assets.length - urls.length;
    if (skipped > 0) toast.info(`${skipped} 个资产暂无参考图，已跳过`);
    if (urls.length) {
      const merged = [...new Set([...refImageUrls, ...urls])].slice(0, MAX_REF_IMAGES);
      setRefImageUrls(merged);
      /* [v109] 资产库重新添加 → 解除该 url 的隐藏 */
      setHiddenRefUrls((prev) => prev.filter((u) => !urls.includes(u)));
      /* [v90] 记下手动添加的资产（带 kind）→ 归到对应的参考块里显示，之前加完「没有反应」就是这个原因 */
      setManualRefs((prev) => {
        const out = [...prev];
        for (const a of assets) {
          if (!a.imageUrl) continue;
          if (!out.some((x) => x.imageUrl === a.imageUrl)) {
            out.push({ id: a.id, kind: a.kind, name: a.name, imageUrl: a.imageUrl });
          }
        }
        return out;
      });
      toast.success(`已选择 ${urls.length} 张资产参考图`);
    }
    setRefPickerOpen(false);
  };

  /* [v112] 打开 @ImageN 引用选择弹窗（供双击 @ImageN / 输入 @ 两个入口调用）
     [v222] 同时承载参考视频（@VideoN）：图片或视频任一非空即可打开 */
  const doOpenRefPick = () => {
    if (!refImageUrls.length && !refVideos.length) {
      toast.info('暂无参考图/视频，请先在右侧相册添加参考，或用「上传视频」');
      return;
    }
    /* [v144] 打开弹窗前记录当前光标位置（打开后 textarea 失焦，selectionStart 读不到） */
    const el = promptRef.current;
    if (el && el.selectionStart !== undefined) {
      promptCursorRef.current = {
        start: el.selectionStart,
        end: el.selectionEnd ?? el.selectionStart,
      };
    }
    setRefPickOpen(true);
  };

  /* [v112] 双击触发：只在 @ImageN 文字上双击才弹（其余位置双击不弹） */
  const openRefPickOnDblClick = () => {
    if (!refImageUrls.length) return;
    const el = promptRef.current;
    const cur = promptDraft ?? mergedShot?.promptVideo ?? '';
    if (el && document.activeElement === el && el.selectionStart !== undefined && cur) {
      const pos = el.selectionStart;
      const m = /@Image\d+/g;
      let hit = null;
      while ((hit = m.exec(cur)) !== null) {
        if (pos >= hit.index && pos <= hit.index + hit[0].length) {
          break;
        }
      }
      if (!hit) {
        /* 光标不在 @ImageN 上 → 不弹（用户口径：只有 image 文字上双击才弹） */
        return;
      }
    } else if (cur) {
      return;
    }
    doOpenRefPick();
  };

  /* [v112] 选中某张参考图 → 在提示词光标处插入 @ImageN；
     若光标落在已有 @ImageN 标记内 → 替换该标记（双击重选场景）。
     [v144] 不再依赖 document.activeElement（点弹窗按钮时 textarea 已失焦）：
     优先取实时光标，失焦时取打开弹窗前记录的 promptCursorRef，全空才回退末尾追加
     [v222] kind='video' → 插入 @VideoN（参考视频编号与图片编号各自独立，对应报文里 content 的
           video_url 段序号，与列表角标 V1/V2 一致） */
  const insertRefTag = (url: string, kind: 'image' | 'video' = 'image') => {
    const s = mergedShot;
    if (!s) return;
    const isVideo = kind === 'video';
    /* [v222] 视频序号 = 在 refVideos 里的位置（= 报文里第几段 video_url，= 缩略图角标 V{n}） */
    const no = isVideo ? refVideos.indexOf(url) + 1 : refSeqOf(url);
    if (no <= 0) { toast.error(isVideo ? '无法确定该视频编号' : '无法确定该图编号'); return; }
    const tag = isVideo ? `@Video${no}` : `@Image${no}`;
    /* 命中查找用的正则按类型重建（带 g 的 RegExp 有 lastIndex 状态，不能跨次复用） */
    const tagRe = new RegExp(isVideo ? '@Video\\d+' : '@Image\\d+', 'g');
    const tagTailRe = new RegExp(isVideo ? '@Video\\d+$' : '@Image\\d+$');
    /* [v146] 基准文本用 promptDraft（输入框真实内容，可能包含未保存编辑） */
    const cur = promptDraft ?? s.promptVideo ?? '';
    const el = promptRef.current;
    /* [v144] 光标来源：① 当前真实光标（textarea 仍聚焦）→ ② 打开弹窗时记录的光标 → ③ 末尾 */
    const liveStart = el && document.activeElement === el && el.selectionStart !== undefined ? el.selectionStart : -1;
    const base = liveStart >= 0
      ? { start: liveStart, end: el!.selectionEnd ?? liveStart }
      : (promptCursorRef.current ?? { start: cur.length, end: cur.length });
    const pos = base.start;
    const endPos = base.end;
    if (pos >= 0) {
      /* 查找光标命中的 @Image\d+（或 @Video\d+）标记（命中则替换） */
      const m = tagRe;
      let hit: RegExpExecArray | null = null;
      while ((hit = m.exec(cur)) !== null) {
        if (pos >= hit.index && pos <= hit.index + hit[0].length) break;
      }
      if (hit) {
        const next = cur.slice(0, hit.index) + tag + cur.slice(hit.index + hit[0].length);
        setShotsLocal({ ...s, promptVideo: next }, s.id);
        setPromptDraft(next);  /* [v146] 同步输入框 */
        window.setTimeout(() => {
          const p = hit!.index + tag.length;
          if (el) {
            /* [v146e] focus 加 preventScroll（否则超高 textarea 时浏览器会滚动祖先容器把页面推到底部）；
               先同步修正高度再 setSelectionRange —— 高度正确后光标真实可见，不会再触发乱滚 */
            el.focus({ preventScroll: true });
            const cs = getComputedStyle(el);
            const bv = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
            const nh = `${el.scrollHeight + bv}px`;
            if (el.style.height !== nh) el.style.height = nh;
            el.setSelectionRange(p, p);
          }
          promptCursorRef.current = { start: p, end: p };
        }, 30);
        setRefPickOpen(false);
        toast.success(`已替换为 ${tag}`);
        return;
      }
      /* 未命中 → 在光标处插入 */
      let insertPos = pos;
      let insertEnd = endPos;
      /* [v146d] 输入裸 @ 后选图（光标紧跟 @，且该 @ 不是已有 @ImageN 标记的一部分）：
         吞掉刚输入的 @，避免插入成 @@ImageN —— 用户期望输入 @ 选图 = 直接得到 @ImageN。
         用 while 连吞（连续 @@ 也只留一个标记）；已命中的标记走上方替换分支，不会误伤。 */
      if (insertPos > 0 && cur[insertPos - 1] === '@' && !tagTailRe.test(cur.slice(0, insertPos))) {
        while (insertPos > 0 && cur[insertPos - 1] === '@') insertPos--;
        insertEnd = Math.max(insertEnd, pos);
      }
      const next = cur.slice(0, insertPos) + tag + cur.slice(insertEnd);
      setShotsLocal({ ...s, promptVideo: next }, s.id);
      setPromptDraft(next);  /* [v146] 同步输入框 */
      window.setTimeout(() => {
        const p = insertPos + tag.length;
        if (el) {
          /* [v146e] focus 加 preventScroll（否则超高 textarea 时浏览器会滚动祖先容器把页面推到底部）；
             先同步修正高度再 setSelectionRange —— 高度正确后光标真实可见，不会再触发乱滚 */
          el.focus({ preventScroll: true });
          const cs = getComputedStyle(el);
          const bv = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
          const nh = `${el.scrollHeight + bv}px`;
          if (el.style.height !== nh) el.style.height = nh;
          el.setSelectionRange(p, p);
        }
        promptCursorRef.current = { start: p, end: p };
      }, 30);
    } else {
      /* [v146d] 末尾追加分支同样处理：若末尾是裸 @（极端情况），去掉再拼，避免 @@ImageN */
      const baseText = cur.replace(/@+$/, '');
      const next = baseText + (baseText && !baseText.endsWith(' ') ? ' ' : '') + tag;
      setShotsLocal({ ...s, promptVideo: next }, s.id);
      setPromptDraft(next);  /* [v146] 同步输入框 */
    }
    setRefPickOpen(false);
    toast.success(`已插入 ${tag}`);
  };

  /* ===== [v126] 提示词编辑态：✓保存 / ✕取消编辑 ===== */

  /* [v126c] 点击/聚焦提示词框内容 → 自动进入编辑态（不必先点「编辑」按钮）。
     备份只在「从未进入编辑态」时做一次，避免在编辑过程中被自己覆盖掉备份值。
     [v146] 备份基准用 promptDraft（输入框真实内容） */
  const enterPromptEditOnFocus = useCallback(() => {
    if (promptEditing) return;
    promptBackupRef.current = promptDraft ?? mergedShot?.promptVideo ?? '';
    setPromptEditing(true);
  }, [promptEditing, promptDraft, mergedShot]);

  /* 进入编辑态：备份当前值（供「取消编辑」还原）+ 展开参数区 + 聚焦
     [v146c] 不再手动 `height='auto'` 再重设（塌缩→弹回会重置滚动位置，是「跳顶」元凶之一）；
     auto-height 统一交给上方 effect（只在 scrollHeight 变化时更新 + 恢复 scrollTop） */
  const startPromptEdit = useCallback(() => {
    const s = mergedShot;
    if (!s) return;
    promptBackupRef.current = promptDraft ?? s.promptVideo ?? '';
    setParamsOpen(true);
    setPromptEditing(true);
    window.setTimeout(() => {
      const el = promptRef.current;
      if (!el) return;
      el.focus();
    }, 120);
  }, [mergedShot]);

  /* ✓ 保存：把提示词落库（v126 之前完全不落库 → panel 重挂载即丢，这就是用户报的「生成完提示词不见了」）
     [v146] 保存值取 promptDraft（输入框真实内容），与轮询/进度解耦 */
  const savePromptEdit = useCallback(async () => {
    const s = mergedShot;
    if (!s) { setPromptEditing(false); return; }
    const next = (promptDraft ?? s.promptVideo ?? '').trim();
    try {
      const r = await api.updateShot(s.id, { promptVideo: next } as Partial<Shot>);
      setShotsLocal({ ...s, promptVideo: next }, s.id);
      mergeShotFromBackend(r?.shot, s.id);
      promptBackupRef.current = next;
      /* 必须通知父组件重拉 shots：父组件传下来的 shots 是进入页面时的快照，
         不刷新的话「返回列表再进制作」会拿旧快照渲染 → 已保存的编辑又"看不见"了。
         [v126c] 父组件已改为**静默刷新**（不切 loading），不会卸载本面板 → 不再跳顶。 */
      onChanged?.();
      toast.success('提示词已保存');
      setPromptEditing(false);
      /* 保存后退焦：这样用户再点回框内能重新触发 onFocus 进入编辑态 */
      promptRef.current?.blur();
    } catch {
      /* 保存失败 → 留在编辑态，避免用户以为已存 */
      toast.error('提示词保存失败，请重试');
    }
  }, [mergedShot, promptDraft, mergeShotFromBackend, setShotsLocal, onChanged]);

  /* ✕ 取消编辑：还原进入编辑时的值，不落库
     [v146] 同时还原 promptDraft（输入框绑定值） */
  const cancelPromptEdit = useCallback(() => {
    const s = mergedShot;
    if (!s) { setPromptEditing(false); return; }
    setShotsLocal({ ...s, promptVideo: promptBackupRef.current }, s.id);
    setPromptDraft(promptBackupRef.current ?? '');
    setPromptEditing(false);
    promptRef.current?.blur();
  }, [mergedShot, setShotsLocal]);

  /* 历史任务耗时 */
  const elapsed = (t: GenTask) => {
    const end = t.status === 'rendering' ? Date.now() : (t.endedAt ?? t.startedAt);
    const sec = Math.max(1, Math.round((end - t.startedAt) / 1000));
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  };

  /* 树：点击分镜/场景 */
  const pickShot = (shotId: string) => {
    setSelectedShotId(shotId);
    const s = shots.find((x) => x.id === shotId);
    if (s) {
      const ep = episodes.find((e) => (e.scenes ?? []).some((sc) => sc.id === s.sceneId));
      if (ep) setSelectedEpisodeId(ep.id);
      setSelectedSceneId(s.sceneId ?? null);
    }
  };

  return (
    /* [v84] 顶部信息块固定不动，其下所有块（预览 + 生成参数）放进中栏内部滚动区：
       页面本身不再滚动 → 左侧「分镜导航」高度固定、不随滚动跑掉 */
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {/* [v83] 顶部信息块：只保留「返回分镜管理」+「SB号：标题」（放大为主标题）+ 状态徽标；
          按用户截图去掉「分镜制作 · 项目名」与右侧「比例分辨率 / SC场景 / 历史数」三块 */}
      <div className="shrink-0 space-y-2 rounded-xl border border-border bg-card p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onBack}>
            <ArrowLeft className="h-4 w-4 mr-1.5" />返回分镜管理
          </Button>
          {mergedShot && (
            <Badge variant="outline" className="shrink-0 px-2.5 py-1 font-mono text-base font-semibold">
              SB{String(mergedShot.shotNo).padStart(2, '0')}{mergedShot.title ? `：${mergedShot.title}` : ''}
            </Badge>
          )}
          {mergedShot && (
            <Badge variant="outline" className={cn('shrink-0', statusBadge(mergedShot.videoStatus))}>
              {STATUS_LABEL[mergedShot.videoStatus] ?? mergedShot.videoStatus}
            </Badge>
          )}
          {/* [v115] 去掉状态右侧的进度百分比显示（用户要求：进度只留在任务列表） */}
        </div>
      </div>

      {/* [v84] 以下全部块为滚动区（顶部信息块保持固定） */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto lg:pr-1">
        {/* 预览窗 [v81]：左浮历史缩略图列 + 右上候选/批准/拒绝审核按钮组（对齐资产工作台）
            [v82] 原「SBxx：标题 + 状态 + 历史数」行已上移合并进顶部信息块，此处只留预览本身 */}
        <Card className="bg-gradient-to-b from-card to-muted/40">
          <CardContent className="p-4 space-y-3">
            {/* [v87] 左：视频预览（宽/高缩到约一半）｜右：道具 · 人物 · 场地 三类参考块 */}
            <div className="flex flex-col gap-3 lg:flex-row">
              {/* [v133] 父容器加 min-h 保证右边为空时预览仍可见（此前 absolute 脱离文档流，
                  右边无内容 → 父容器高 0 → 预览跟着消失） */}
              <div className="relative w-full shrink-0 lg:min-h-[420px] lg:w-1/2">
                {/* [v86] 预览框：历史缩略图浮层（左上·透明暗底毛玻璃）+ 主视频 + 右上浮层按钮组（对齐资产工作台） */}
                {/* [v91] lg 下预览框绝对定位铺满左栏：高度=右列（三块）总高 → 底部与「场地参考」框平齐；
                  因脱离文档流，**不会**把行高顶大，三块参考框高度保持原样 */}
                <div className="relative min-h-[200px] rounded-lg overflow-hidden border border-border bg-black lg:absolute lg:inset-0 lg:aspect-auto">
                    {/* 左上浮层：历史生成缩略图（对齐资产工作台「生成记录」小窗；点击切换预览版本） */}
                    <div className="no-scrollbar absolute left-2 top-2 z-10 max-h-[320px] w-24 space-y-1.5 overflow-y-auto rounded-xl bg-zinc-900/70 p-1.5 backdrop-blur">
                      {historyLoading ? (
                        <div className="flex items-center justify-center py-4">
                          <Loader2 className="h-4 w-4 animate-spin text-white/70" />
                        </div>
                      ) : selectedShotHistory.length === 0 ? (
                        <p className="px-1 py-3 text-[10px] leading-relaxed text-white/60 text-center">暂无历史生成</p>
                      ) : (
                        selectedShotHistory.map((h, i) => (
                          <button
                            key={h.id}
                            type="button"
                            onClick={() => {
                              /* [v147b] 点击历史缩略图只切换选中态，不弹任何 toast（用户明确要求无弹窗）。
                                 选中态变化 → 主 video key 变化 → 强制重载 → onLoadedData 暂停回开头 */
                              setHistIdx(i === histIdx ? -1 : i);
                            }}
                            className={cn(
                              'relative block w-full overflow-hidden rounded-md border-2 transition-colors',
                              i === histIdx ? 'border-primary' : 'border-transparent opacity-80 hover:opacity-100'
                            )}
                            aria-label={`查看第 ${i + 1} 条历史`}
                            title={`${h.videoStatus === 'done' ? '已完成' : '失败'} · ${h.modelCode || '—'} · ${h.createdAt ? new Date(h.createdAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''}`}
                          >
                            {h.videoStatus === 'done' && (h.coverUrl || h.videoUrl) ? (
                              /* [v114] 历史缩略图优先显示视频首帧封面（coverUrl），不再显示角色主造型 */
                              h.coverUrl ? (
                                <img src={h.coverUrl} alt="视频首帧" className="aspect-[4/3] w-full object-cover" />
                              ) : (
                                <video src={h.videoUrl} preload="metadata" muted className="aspect-[4/3] w-full object-cover" />
                              )
                            ) : (
                              <div className="aspect-[4/3] w-full flex items-center justify-center bg-zinc-800 text-destructive">
                                <Film className="h-4 w-4" />
                              </div>
                            )}
                            {/* 审核徽标角标 */}
                            <span className="absolute left-0.5 top-0.5">
                              <ReviewBadge status={h.reviewStatus} className="h-4 px-1 text-[9px]" />
                            </span>
                          </button>
                        ))
                      )}
                    </div>

                    {/* 主视频（[v86] 去掉外层弹性容器：现在直接铺满预览框，历史浮层叠在其左上）
                        [v147b] key 含选中历史 id：即使多条历史 URL 相同也强制重载 video 元素；
                        onLoadedData 立即暂停并把时间归零 —— 切换历史后播放器停在「新视频开头并暂停」 */ }
                      {previewSrc ? (
                        <video
                          ref={mainVideoRef}
                          key={`${previewSrc}#${histIdx}#${previewTs}`}
                          src={previewSrc}
                          controls
                          preload="metadata"
                          muted
                          autoPlay={false}
                          onLoadedData={() => { if (mainVideoRef.current) { mainVideoRef.current.pause(); mainVideoRef.current.currentTime = 0; } }}
                          className="w-full h-full object-contain"
                        />
                      ) : mergedShot?.videoStatus === 'generating' ? (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-muted-foreground">
                          <Loader2 className="h-8 w-8 animate-spin text-primary" />
                          <p className="text-xs">视频生成中 {progressMap[mergedShot.id] ?? 0}%</p>
                        </div>
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-muted-foreground">
                          <Video className="h-8 w-8" />
                          <p className="text-xs">暂无分镜视频</p>
                        </div>
                      )}

                      {/* 右上浮层按钮组 [v86]：刷新/全屏 → 下载 → 候选/拒绝 → 批准
                          （对齐资产工作台：去掉「上传」、下载占左位；候选/拒绝/批准 常态显示，不再要求先点历史缩略图） */}
                      <div className="absolute right-2 top-2 z-10 flex flex-col items-end gap-1.5">
                        <div className="flex gap-1.5">
                          <FloatBtn label="刷新预览" title="刷新预览（重新加载视频）" onClick={() => setPreviewTs(Date.now())} disabled={!previewSrc}>
                            <RefreshCw className="h-5 w-5" />
                          </FloatBtn>
                          <FloatBtn label="全屏播放" title="全屏播放" onClick={() => setPreviewOpen(true)} disabled={!previewSrc}>
                            <Maximize2 className="h-5 w-5" />
                          </FloatBtn>
                        </div>
                        <div className="flex w-full justify-start gap-1.5">
                          {/* 视频不支持上传替换 → 只留「下载」，占左位（与上下两行左列对齐） */}
                          <FloatBtn label="下载视频" title="下载当前预览视频" onClick={() => void downloadCurrent()} disabled={!previewSrc}>
                            <Download className="h-5 w-5" />
                          </FloatBtn>
                        </div>
                        <div className="flex flex-col items-end gap-1.5">
                          <div className="flex gap-1.5">
                            <FloatBtn label="候选" title="设为候选（不改变主视频）" className="relative flex-col"
                              onClick={() => reviewTarget && void reviewHistory(reviewTarget, 'candidate')} disabled={!reviewTarget || !!reviewingId}>
                              {reviewingId === reviewTarget?.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Clock3 className="h-4 w-4" />}
                              <FloatLabel text="候选" />
                            </FloatBtn>
                            <FloatBtn label="拒绝" title="拒绝该版本" className="relative flex-col"
                              onClick={() => setRejectTarget(reviewTarget)} disabled={!reviewTarget || !!reviewingId}>
                              <X className="h-4 w-4" />
                              <FloatLabel text="拒绝" />
                            </FloatBtn>
                          </div>
                          <button
                            type="button"
                            onClick={() => reviewTarget && void reviewHistory(reviewTarget, 'approved')}
                            disabled={!reviewTarget || !!reviewingId || reviewTarget.reviewStatus === 'approved'}
                            aria-label="批准为主视频"
                            title="批准为该镜头主视频，其余历史转为候选"
                            className="relative flex h-11 w-24 flex-col items-center justify-center rounded-lg bg-emerald-500 text-white transition-colors hover:bg-emerald-400 disabled:opacity-60"
                          >
                            {reviewingId === reviewTarget?.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                            <FloatLabel text="批准" green />
                          </button>
                        </div>
                      </div>

                      {/* 底部角标：当前第几条历史 / 主视频 */}
                      <span className="absolute bottom-2 left-1/2 z-10 -translate-x-1/2 rounded bg-black/60 px-2 py-1 text-[10px] text-white whitespace-nowrap">
                        {histIdx >= 0
                          ? `历史 ${histIdx + 1}/${selectedShotHistory.length}${selectedShotHistory[histIdx]?.reviewStatus ? ` · ${selectedShotHistory[histIdx].reviewStatus === 'approved' ? '已批准' : selectedShotHistory[histIdx].reviewStatus === 'candidate' ? '候选' : '已拒绝'}` : ''}`
                          : '当前主视频'}
                      </span>
                </div>
              </div>

              {/* [v133] 右侧参考区：始终渲染，非参考生模式禁用交互（opacity-50 + pointer-events-none）
                  [v225] 「视频复刻」= 参考生视频（只去掉首/尾帧）→ 同样放开交互，可选场地/道具/人物/视频参考 */}
              <div className="flex min-w-0 flex-1 flex-col gap-3">
              {REF_KINDS.map((k) => {
                  const disabled = !(genMode === 'reference2video' || genMode === 'video_replica');
                  const seen = new Set<string>();
                  const list = albumRefs
                    .filter((a) => a.kind === k.kind && a.imageUrl)
                    .filter((a) => (seen.has(a.imageUrl) ? false : (seen.add(a.imageUrl), true)))
                    .filter((a) => !hiddenRefUrls.includes(a.imageUrl));
                  const card = (
                    <div key={k.kind} data-testid={`ref-block-${k.kind}`} className={cn(
                      'flex min-h-0 flex-col rounded-xl border border-border bg-card p-3',
                      k.kind === '场地' ? 'min-w-0 flex-1' : 'flex-1',
                      disabled && 'opacity-50 pointer-events-none',
                    )}>
                      <div className="mb-2 flex shrink-0 flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold">{k.label}</span>
                      </div>
                      <div className="no-scrollbar flex min-h-0 flex-1 flex-wrap content-start gap-2 overflow-y-auto">
                        {list.map((a) => {
                          /* [v188] 点击缩略图 = **打开放大图**（不再是「加入/移除」切换）。
                             用户 2026-10-16 原话：「自动匹配的资产点击一下为什么直接删除了，
                             逻辑应该是直接打开放大图」——自动匹配进来的资产已在参考里，
                             旧实现点一下就把它移除，看起来像"点一下图就没了"。
                             现在：点击 = 放大；hover 浮层按「是否已在参考里」只显示一个动作按钮
                             （已在 → ✕ 移除；不在 → ＋ 加入），避免出现点了没反应的按钮。
                             边框色一并承载选中态（紫色 = 已加入参考），不用再点开下方才知道。 */
                          const selected = refImageUrls.includes(a.imageUrl);
                          return (
                          <button
                            key={a.id}
                            type="button"
                            disabled={disabled}
                            onClick={() => zoomImage(a.imageUrl, a.name)}
                            title={`${a.name}（点击放大查看）`}
                            data-testid={`ref-thumb-${a.id}`}
                            className={cn(
                              'group relative h-20 w-20 shrink-0 overflow-hidden rounded-lg border-2 transition-colors',
                              selected ? 'border-primary/70' : 'border-border hover:border-primary/40',
                              disabled && 'disabled:hover:border-border',
                            )}
                          >
                            <img src={a.imageUrl} alt={a.name} className="h-full w-full object-cover" loading="lazy" />
                            <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1 text-[9px] leading-4 text-white">{a.name}</span>
                            {/* hover 浮层：放大 + （已加入参考 → 移除 / 未加入 → 加入），禁用模式下不显示 */}
                            {!disabled && (
                            <span className="absolute right-0.5 top-0.5 hidden items-center gap-0.5 group-hover:flex">
                              <span
                                role="button" tabIndex={-1} title="放大查看"
                                data-testid={`ref-zoom-${a.id}`}
                                onClick={(e) => { e.stopPropagation(); zoomImage(a.imageUrl, a.name); }}
                                className="cursor-pointer rounded bg-black/60 p-0.5 text-white transition-colors hover:bg-black/85"
                              >
                                <Maximize2 className="h-3 w-3" />
                              </span>
                              {selected ? (
                                <span
                                  role="button" tabIndex={-1} title="从参考中移除"
                                  data-testid={`ref-remove-${a.id}`}
                                  onClick={(e) => { e.stopPropagation(); removeRef(a.imageUrl); }}
                                  className="cursor-pointer rounded bg-black/60 p-0.5 text-white transition-colors hover:bg-destructive"
                                >
                                  <X className="h-3 w-3" />
                                </span>
                              ) : (
                                <span
                                  role="button" tabIndex={-1} title="加入参考"
                                  data-testid={`ref-add-one-${a.id}`}
                                  onClick={(e) => { e.stopPropagation(); addRef(a.imageUrl); }}
                                  className="cursor-pointer rounded bg-black/60 p-0.5 text-white transition-colors hover:bg-primary"
                                >
                                  <Plus className="h-3 w-3" />
                                </span>
                              )}
                            </span>
                            )}
                          </button>
                          );
                        })}
                        <button
                          type="button"
                          disabled={disabled}
                          data-testid={`ref-add-${k.kind}`}
                          onClick={() => { setPickKind(k.kind); setRefPickerOpen(true); }}
                          title={k.addLabel}
                          className="flex h-20 w-20 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border-2 border-dashed border-border px-1 text-[11px] leading-tight text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary disabled:hover:border-border disabled:hover:text-muted-foreground"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span className="text-center">{k.addLabel}</span>
                        </button>
                      </div>
                    </div>
                  );
                  /* [v221] 「场地参考」内部左右分半：**左场地 / 右视频参考**（纵向仍保持三块的高度，
                     不再额外加一行）。视频参考 = Seedance 2.0 参考生视频的 reference_video，≤3 段；
                     上传 = 本地 mp4/mov 落存储；获取视频 = 从本项目已生成视频里挑。
                     角标 V1/V2/V3 就是提示词里「视频1/视频2」的序号。 */
                  if (k.kind !== '场地') {
                    return card;
                  }
                  return (
                    <div key={`row-${k.kind}`} data-testid="ref-row-place-video"
                      className="flex min-h-0 shrink-0 flex-col gap-2 lg:flex-row">
                      {card}
                      <div data-testid="ref-block-视频" className={cn(
                        'flex min-h-0 min-w-0 flex-col rounded-xl border border-border bg-card p-3 lg:flex-1',
                        disabled && 'opacity-50 pointer-events-none',
                      )}>
                        <div className="mb-2 flex shrink-0 items-center gap-1.5">
                          <span className="text-sm font-semibold">视频参考</span>
                          {refVideos.length > 0 && (
                            <span className="text-[10px] text-muted-foreground">{refVideos.length}/{MAX_REF_VIDEOS}</span>
                          )}
                          {/* 半栏只有 ~157px 宽：两个入口收进标题行做小图标，下方整块留给缩略图 */}
                          <span className={cn('ml-auto flex items-center gap-1', disabled && 'opacity-50 pointer-events-none')}>
                            <label
                              data-testid="ref-video-upload"
                              title={`上传参考视频（mp4 / mov，单段 ${REF_VIDEO_MIN_SEC}~${REF_VIDEO_MAX_SEC} 秒）`}
                              className={cn(
                                'flex h-6 w-6 cursor-pointer items-center justify-center rounded border border-border text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary',
                                (disabled || videoRefUploading || refVideos.length >= MAX_REF_VIDEOS) && 'pointer-events-none opacity-40',
                              )}
                            >
                              {videoRefUploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                              <input type="file" accept="video/mp4,video/quicktime,.mp4,.mov" className="hidden" onChange={(e) => void handleUploadRefVideo(e)} />
                            </label>
                            <button
                              type="button"
                              disabled={disabled || refVideos.length >= MAX_REF_VIDEOS}
                              data-testid="ref-video-pick"
                              onClick={() => setVideoPickOpen(true)}
                              title="从本项目已生成的视频里选择"
                              className="flex h-6 w-6 items-center justify-center rounded border border-border text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary disabled:opacity-40"
                            >
                              <Film className="h-3.5 w-3.5" />
                            </button>
                          </span>
                        </div>
                        {/* 半栏宽度只有 ~157px（场地块被分掉一半）：改**单行横向滚动**，
                            竖排换行会因行高只有 ~132px 而被裁掉一半（实测截图确认） */}
                        <div className="no-scrollbar flex min-h-0 flex-1 flex-nowrap items-start gap-2 overflow-x-auto overflow-y-hidden">
                          {refVideos.length === 0 && (
                            <span data-testid="ref-video-empty-hint" className="flex h-16 w-full items-center justify-center rounded border border-dashed border-border px-1 text-center text-[10px] leading-tight text-muted-foreground/80">
                              上传或获取视频作为参考
                            </span>
                          )}
                          {refVideos.map((u, i) => (
                            <div key={u} className="group relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border-2 border-primary/70"
                              data-testid={`ref-video-item-${i}`}>
                              <button
                                type="button"
                                disabled={disabled}
                                onClick={() => zoomVideo(u, `视频参考 V${i + 1}`)}
                                title={`V${i + 1}（点击播放）`}
                                className="block h-full w-full"
                              >
                                <video src={u} preload="metadata" muted className="h-full w-full object-cover" />
                              </button>
                              <span className="pointer-events-none absolute bottom-0 right-0.5 rounded bg-black/60 px-1 text-[9px] leading-4 text-white">V{i + 1}</span>
                              {!disabled && (
                                <span
                                  role="button" tabIndex={-1} title="移除该参考视频"
                                  data-testid={`ref-video-remove-${i}`}
                                  onClick={(e) => { e.stopPropagation(); removeRefVideo(u); }}
                                  className="absolute right-0.5 top-0.5 hidden cursor-pointer rounded bg-black/60 p-0.5 text-white transition-colors hover:bg-destructive group-hover:block"
                                >
                                  <X className="h-3 w-3" />
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                        {videoRefError && (
                          <p data-testid="ref-video-error" className="mt-1.5 shrink-0 text-[10px] leading-tight text-destructive">{videoRefError}</p>
                        )}
                      </div>
                    </div>
                  );
                })}

              </div>
            </div>

          </CardContent>
        </Card>

        {/* ===== [v89] 「分镜镜头」面板：当前分镜（SB01）的镜头（SH01/SH02...）=====
            生成/列表都**针对当前分镜**；点镜头只展开该镜头详情，不切换工作台的分镜、也不带动左侧导航
            [v225] 「视频复刻」模式隐藏（复刻不拆镜头，用户点名要求） */}
        {genMode !== 'video_replica' && (
        <Card data-testid="shot-list-panel">
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
            <Clapperboard className="h-4 w-4 shrink-0 text-primary" />
            <span className="text-sm font-semibold">分镜镜头</span>
            <Badge variant="outline" className="shrink-0 font-mono">
              SB{String(mergedShot?.shotNo ?? 0).padStart(2, '0')}{mergedShot?.title ? ` ${mergedShot.title}` : ''}
            </Badge>
            <div className="flex flex-wrap items-center gap-1.5">
              {lenses.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setExpandedLensId(expandedLensId === l.id ? null : l.id)}
                  title={l.title || ''}
                  className={cn('rounded-md border px-2 py-1 text-[11px] leading-none transition-colors',
                    expandedLensId === l.id ? 'border-primary bg-primary/10 font-semibold text-primary' : 'border-border text-muted-foreground')}
                >
                  <span className="font-mono font-bold">SH{String(l.lensNo).padStart(2, '0')}</span>
                  <span className="ml-1">{l.shotSize || '—'}</span>
                </button>
              ))}
              {lensesLoading && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
              {!lensesLoading && !lenses.length && (
                <span className="text-xs text-muted-foreground">该分镜还没有镜头，点右侧「镜头生成」</span>
              )}
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">总时长: <b className="text-foreground">{lensTotalDuration.toFixed(1)}</b> 秒</span>
              <Button size="sm" variant="outline" className="h-8" onClick={() => void addLensRow()} disabled={!mergedShot}>
                <Plus className="h-3.5 w-3.5 mr-1" />加镜头
              </Button>
              <Button
                size="sm" className="h-8" disabled={!mergedShot}
                onClick={() => { setLensGenModel(readGlobalChatModel()); setLensGenOpen(true); }}
              >
                <Sparkles className="h-3.5 w-3.5 mr-1" />镜头生成
              </Button>
              <Button size="sm" variant="outline" className="h-8" onClick={() => setShotPanelOpen((v) => !v)}>
                {shotPanelOpen ? <ChevronUp className="h-3.5 w-3.5 mr-1" /> : <ChevronDown className="h-3.5 w-3.5 mr-1" />}
                {shotPanelOpen ? '收起' : '展开'}
              </Button>
            </div>
          </div>

          {shotPanelOpen && (
            <div className="divide-y divide-border">
              {lenses.map((raw) => {
                const l = rowOfLens(raw);
                const isOpen = expandedLensId === l.id;
                const dirty = !!lensDraft[l.id];
                return (
                  <div key={l.id} data-testid={`lens-row-${l.id}`}>
                    <div className="flex flex-wrap items-center gap-2 px-3 py-2.5">
                      <span className="shrink-0 font-mono text-xs font-bold text-primary">SH{String(l.lensNo).padStart(2, '0')}</span>
                      <span className="min-w-0 flex-1 truncate text-xs" title={l.title}>{l.title || '—'}</span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="text-[11px] text-muted-foreground">景别</span>
                        <Select value={l.shotSize || ''} onValueChange={(v) => patchLensDraft(l.id, { shotSize: v })}>
                          <SelectTrigger className="h-7 w-24 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                          <SelectContent>{SHOT_SIZES.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
                        </Select>
                        <span className="text-[11px] text-muted-foreground">时长</span>
                        <Input
                          type="number" step="0.5" min={0.5} value={l.durationSec ?? ''} className="h-7 w-16 text-xs"
                          onChange={(e) => patchLensDraft(l.id, { durationSec: Number(e.target.value) })}
                        />
                        <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground" title="删除该镜头"
                          onClick={() => setDeleteLensTarget(l)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-7 w-7" title={isOpen ? '收起' : '展开'}
                          onClick={() => setExpandedLensId(isOpen ? null : l.id)}>
                          {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                        </Button>
                      </div>
                    </div>

                    {isOpen && (
                      <div className="space-y-2 px-3 pb-3">
                        {/* [v130] 镜头名称：点击 SH01 展开后可编辑镜头标题（此前只有展示无输入） */}
                        <div className="space-y-1">
                          <Label className="text-[11px] text-muted-foreground">镜头名称</Label>
                          <Input value={l.title ?? ''} className="h-8 text-xs" placeholder="输入镜头名称"
                            onChange={(e) => patchLensDraft(l.id, { title: e.target.value })} />
                        </div>
                        <div className="grid gap-2 md:grid-cols-3">
                          <div className="space-y-1">
                            <Label className="text-[11px] text-muted-foreground">机位角度</Label>
                            {/* [v154] 由 Input 改为 Select：值域与 DirectorDict.ANGLE 一致 */}
                            <Select value={l.cameraPosition || ''} onValueChange={(v) => patchLensDraft(l.id, { cameraPosition: v })}>
                              <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                              <SelectContent>{ANGLES.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[11px] text-muted-foreground">运镜类型</Label>
                            <Select value={l.cameraMovement || ''} onValueChange={(v) => patchLensDraft(l.id, { cameraMovement: v })}>
                              <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                              <SelectContent>{MOVEMENTS.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[11px] text-muted-foreground">镜头情绪</Label>
                            <Input value={l.mood ?? ''} className="h-8 text-xs" onChange={(e) => patchLensDraft(l.id, { mood: e.target.value })} />
                          </div>
                        </div>
                        {/* [v154 导演表] 轴线 / 节拍 / 声音设计 */}
                        <div className="grid gap-2 md:grid-cols-3">
                          <div className="space-y-1">
                            <Label className="text-[11px] text-muted-foreground">轴线</Label>
                            <Select value={l.axis || '-'} onValueChange={(v) => patchLensDraft(l.id, { axis: v })}>
                              <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                              <SelectContent>{AXES.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[11px] text-muted-foreground">节拍</Label>
                            <Select value={l.beat || '推进'} onValueChange={(v) => patchLensDraft(l.id, { beat: v })}>
                              <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                              <SelectContent>{BEATS.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[11px] text-muted-foreground">声音设计</Label>
                            <Select value={l.soundDesign || '环境声'} onValueChange={(v) => patchLensDraft(l.id, { soundDesign: v })}>
                              <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                              <SelectContent>{SOUND_DESIGNS.map((x) => <SelectItem key={x} value={x}>{x}</SelectItem>)}</SelectContent>
                            </Select>
                          </div>
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px] text-muted-foreground">运镜描述</Label>
                          <Textarea rows={2} value={l.cameraDescription ?? ''} onChange={(e) => patchLensDraft(l.id, { cameraDescription: e.target.value })} />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-[11px] text-muted-foreground">人物动作</Label>
                          <Textarea rows={2} value={l.characterAction ?? ''} onChange={(e) => patchLensDraft(l.id, { characterAction: e.target.value })} />
                        </div>
                                                <div className="space-y-1">
                          <Label className="text-[11px] text-muted-foreground">原文对白</Label>
                          <Textarea rows={2} value={l.originalDialogue ?? ''} onChange={(e) => patchLensDraft(l.id, { originalDialogue: e.target.value })} />
                        </div>
                        {dirty && (
                          <div className="flex items-center justify-end gap-2 pt-1">
                            <span className="text-[11px] text-warning">有未保存的修改</span>
                            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => resetLensDraft(l.id)}>重置</Button>
                            <Button size="sm" className="h-7 text-xs" disabled={savingLensId === l.id} onClick={() => void saveLensRow(l)}>
                              {savingLensId === l.id && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />}保存
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              {!lensesLoading && !lenses.length && (
                <p className="px-3 py-4 text-center text-xs text-muted-foreground">
                  该分镜暂无镜头。点右上「镜头生成」按分镜内容拆分镜头，或点「加镜头」手动添加。
                </p>
              )}
            </div>
          )}
        </Card>
        )}

        {/* ===== [v92] 视频生成参数区：按用户截图重排（视频生成 + 提示词提取/编辑 → 比例/分辨率/模型 + 任务提交/收起
             → 「分镜视频提示词」标题栏 + 分组参考缩略图）；截图里的「提示词格式」不要 */}
        <Card data-testid="video-gen-panel">
          <CardContent className="p-4 space-y-3">
            {/* 行1：视频生成（参考生视频 r2v，支持 1~9 张多图参考）+ 提示词提取 + 编辑 */}
            <div className="flex flex-wrap items-center gap-2">
              {/* [v95] 标题改「分镜视频生成」并加摄影机图标 */}
              <span className="flex items-center gap-1.5 rounded-md border border-border bg-muted/60 px-3 py-1.5 text-xs font-semibold">
                <Video className="h-3.5 w-3.5" />分镜视频生成
              </span>
              {/* [v236] 「视频复刻」模式下按钮语义变为「提取参考视频原声台词」（走火山 ASR）：
                  无参考视频时禁用（没有音轨可转）；其余模式仍是 LLM 按固定模板扩写。 */}
              <Button variant="outline" size="sm" className="h-8 text-xs"
                disabled={!mergedShot || extracting
                  || (genMode === 'video_replica' && !refVideos.length && !mergedShot?.refVideoUrl)}
                onClick={() => void fillPromptFromShot()}
                title={genMode === 'video_replica'
                  ? '自动分离参考视频的音频，转成带时间戳的台词（火山 AI MediaKit 语音转字幕）'
                  : '调用大模型按固定模板（主体与参考定义/一致性约束/镜头阶段/风格层）生成视频提示词'}>
                {extracting ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Wand2 className="h-3.5 w-3.5 mr-1" />}
                {extracting ? '提取中…' : '提示词提取'}
              </Button>
              <Button variant="outline" size="sm" className="h-8 text-xs" disabled={!mergedShot}
                data-testid="prompt-edit-btn"
                onClick={startPromptEdit}>
                <Pencil className="h-3.5 w-3.5 mr-1" />编辑
              </Button>
              {/* [v132] 比例/分辨率移到第一行编辑按钮右边 */}
              <Select value={aspect} onValueChange={setAspect}>
                <SelectTrigger className="h-8 w-[120px] gap-1.5 rounded-full border-border bg-card px-3 text-xs">
                  <span className="shrink-0 text-muted-foreground">比例</span>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>{ASPECTS.map((a) => <SelectItem key={a} value={a}>{a}</SelectItem>)}</SelectContent>
              </Select>
              <Select value={resolution} onValueChange={setResolution}>
                <SelectTrigger data-testid="shot-resolution-select" className="h-8 w-[136px] gap-1.5 rounded-full border-border bg-card px-3 text-xs">
                  <span className="shrink-0 text-muted-foreground">分辨率</span>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>{RESOLUTIONS.map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
              </Select>
              {mergedShot?.videoStatus === 'generating' && (
                <Button variant="ghost" size="sm" className="h-8 text-xs text-destructive hover:text-destructive"
                  onClick={() => {
                    const task = tasks.find((t) => t.shotId === mergedShot.id && t.status === 'rendering');
                    if (task) setConfirmTask(task);
                  }}>
                  <Square className="h-3.5 w-3.5 mr-1" />取消生成
                </Button>
              )}
            </div>

            {/* [v132] 行2：生成模式 / 模型 / 任务提交 / 收起 */}
            <div className="flex flex-wrap items-center gap-2">
              {/* [v132] 视频生成模式：切换文生/图生(首帧)/图生(首尾帧)/参考生，不同模式过滤不同模型族
                  [v152] 加 data-testid：面板内还有「LLM 模型」「视频模型」等多个 Select，
                  没有稳定标识时 E2E 无法定位（role=combobox 会命中第一个）。 */}
              {/* [v267] 用户手动改模式 → 记下「这个分镜用户自己选过」，不再被分镜声明值顶回 */}
              <Select value={genMode} onValueChange={(v) => {
                if (mergedShot?.id) modeTouchedRef.current.add(mergedShot.id);
                setGenMode(v as VideoGenMode);
              }}>
                <SelectTrigger data-testid="gen-mode-select"
                  className="h-8 w-[180px] gap-1.5 rounded-full border-border bg-card px-3 text-xs">
                  <span className="shrink-0 text-muted-foreground">生成模式</span>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {GEN_MODES.map((gm) => (
                    <SelectItem key={gm.value} value={gm.value}
                      disabled={!videoModels.some((m) => modelSupportsMode(m, gm.value))}>
                      {gm.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {/* [v225] 视频复刻 → 「视频时长」填在生成模式右边（用户点名的位置）。
                  不填时「任务提交」禁用，见下方 disabled 表达式。
                  placeholder 不写「秒」这类单位字（用户明确否决）。
                  [v226] 样式优化：单位「秒」放输入框最右侧，浅灰底 + 左侧竖线分隔
                  （用户 2026-10-20 点名），聚焦时整组边框/光圈高亮。 */}
              {genMode === 'video_replica' && (
                <div data-testid="replica-duration" className="flex items-center gap-1.5">
                  <span className="text-xs text-muted-foreground">视频时长</span>
                  <div className="flex h-8 items-stretch overflow-hidden rounded-full border border-border bg-card transition-colors focus-within:border-primary/60 focus-within:ring-1 focus-within:ring-ring">
                    <input
                      data-testid="replica-duration-input"
                      value={replicaDuration}
                      onChange={(e) => setReplicaDuration(e.target.value.replace(/[^\d.]/g, ''))}
                      inputMode="decimal"
                      className="w-14 border-0 bg-transparent px-2.5 text-xs outline-none placeholder:text-muted-foreground focus:ring-0"
                    />
                    <span className="flex items-center border-l border-border bg-muted/60 px-2 text-xs text-muted-foreground">秒</span>
                  </div>
                </div>
              )}
              <Select value={model} onValueChange={setModel}>
                <SelectTrigger data-testid="video-model-select" className="h-8 min-w-[240px] max-w-[320px] gap-1.5 rounded-full border-border bg-card px-3 text-xs">
                  <span className="shrink-0 text-muted-foreground">模型</span>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {/* [v132] 按生成模式过滤模型：文生只列 t2v，图生只列 i2v，参考生只列 r2v */}
                  {modelsForMode.length === 0 ? (
                    <div className="px-2 py-4 text-xs text-muted-foreground text-center">
                      {genMode === 'image2video_firstlast' ? '无模型支持首尾帧模式（请在后台为该模型勾选「图生视频-首尾帧」）' : '当前模式下无可用模型'}
                    </div>
                  ) : (
                    modelsForMode.map((m) => (
                      <SelectItem key={m.code} value={m.code}>
                        <span className="flex items-center gap-2">
                          <span>{m.name}{m.simulated ? '（演示）' : ''}</span>
                        </span>
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
              <Button size="sm" className="h-8 rounded-full" onClick={() => void handleGenerateVideo()}
                data-testid="video-submit"
                disabled={!mergedShot || mergedShot.videoStatus === 'generating' || generatingCount >= 3
                  || !model
                  /* [v151] 首尾帧：首帧 + 尾帧都要有才可提交；首帧模式只需首帧 */
                  || (genMode === 'image2video_firstlast' && (!firstFrameUrl || !lastFrameUrl))
                  || (genMode === 'image2video_first' && !firstFrameUrl)
                  || (genMode === 'reference2video' && submitRefImageUrls.length === 0)
                  /* [v225] 视频复刻：时长没填就不让提交（用户明确要求置灰） */
                  || (genMode === 'video_replica' && !replicaDuration.trim())}>
                {mergedShot?.videoStatus === 'generating' ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Play className="h-3.5 w-3.5 mr-1" />}
                {mergedShot?.videoStatus === 'generating' ? '生成中…' : '任务提交'}
                {/* [v258] 视频是大头，且**跟着上面那个分辨率下拉实时变**：
                    480P = 180 / 条、720P = 300 / 条（points_transactions 实测，差 0.6 倍，
                    与 billing_configs.resolution_multipliers 一致）。改下拉数字就变，不用解释。 */}
                {mergedShot?.videoStatus !== 'generating' && (
                  <CostTag
                    credits={videoUnit(resolution)}
                    suffix="/条"
                    hint={`${resolution} 视频 ${videoUnit(resolution)} 积分/条${resolution === '480P' ? '（比 720P 省 40%）' : ''}`}
                  />
                )}
              </Button>
              <Button variant="outline" size="sm" className="h-8 rounded-full" onClick={() => setParamsOpen((v) => !v)}>
                {paramsOpen ? <ChevronUp className="h-3.5 w-3.5 mr-1" /> : <ChevronDown className="h-3.5 w-3.5 mr-1" />}
                {paramsOpen ? '收起' : '展开'}
              </Button>
            </div>

            {currentModelSimulated && (
              <p className="text-[11px] text-amber-600 dark:text-amber-400 flex items-center gap-1">
                <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0" />
                当前模型为演示渠道（未配置 API Key），生成结果为占位视频
              </p>
            )}
            <ChannelBusyBanner show={channelBusy} />

            {paramsOpen && (
              <>
                {/* [v132] 参考生视频：显示场地/角色/道具三类参考
                    [v226] 视频复刻同样显示（复用引用素材块：场地/角色/道具/视频参考缩略图；
                    首/尾帧仍只在「参考生视频」显示，见下方内层条件） */}
                {(genMode === 'reference2video' || genMode === 'video_replica') && (
                <>
                {/* [v97] 引用素材块 */}
                <div className="space-y-2 border-y border-border py-3" data-testid="ref-summary">
                  <div className="flex flex-wrap items-start gap-3">
                  {REF_SUMMARY.map((g) => {
                    const urls = refImageUrls.filter((u) => refKindOf(u) === g.kind);
                    return (
                      <div key={g.kind} className="space-y-1">
                        <p className="text-[11px] text-muted-foreground">{g.label}</p>
                        {/* [v99] 小相册外框：有图=框内缩略图（右下角序号）；无图=框内「暂无场地/暂无角色/暂无道具」 */}
                        <div className="rounded-lg border border-border bg-muted/30 p-1.5 shadow-sm">
                        {urls.length ? (
                          <div className="flex flex-wrap gap-2">
                            {urls.map((u, i) => (
                              <div key={u} className="relative h-16 w-16 shrink-0 overflow-hidden rounded border border-border">
                                {/* [v188] 下方引用素材同样「点击打开放大图」（与候选块口径一致：
                                    自动匹配进来的资产点一下不该有任何删除副作用）。
                                    删除仍统一在候选块的 hover ✕ 操作（[v106] 口径不变）。 */}
                                <button
                                  type="button"
                                  title="点击放大查看"
                                  data-testid={`ref-summary-zoom-${g.kind}-${i}`}
                                  onClick={() => zoomImage(u, `${g.label} ${refSeqOf(u)}`)}
                                  className="block h-full w-full"
                                >
                                  <img src={u} alt={`${g.label} ${i + 1}`} className="h-full w-full object-cover" />
                                </button>
                                {/* [v103] 序号改为跨分组连续编号（从左到右 1,2,3…） */}
                                <span className="pointer-events-none absolute bottom-0.5 right-0.5 rounded bg-black/60 px-1 text-[9px] leading-4 text-white">{refSeqOf(u)}</span>
                                {/* [v106] 下方引用素材只做展示，不再放悬浮 X；删除统一在候选块操作 */}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div
                            data-testid={`ref-empty-${g.kind}`}
                            className="flex h-16 w-16 items-center justify-center rounded border border-dashed border-border bg-card px-1 text-center text-[10px] leading-tight text-muted-foreground/80"
                          >
                            {g.empty}
                          </div>
                        )}
                        </div>
                      </div>
                    );
                  })}
                  {/* [v221] 视频参考组：与场地图/角色图/道具图并列，角标 V1/V2/V3
                      = 提示词里「视频1 / 视频2」的序号（官方按 content 顺序指代）。 */}
                  <div className="space-y-1" data-testid="ref-summary-video">
                    <p className="text-[11px] text-muted-foreground">视频参考</p>
                    <div className="rounded-lg border border-border bg-muted/30 p-1.5 shadow-sm">
                      {refVideos.length ? (
                        <div className="flex flex-wrap gap-2">
                          {refVideos.map((u, i) => (
                            <div key={u} className="relative h-16 w-16 shrink-0 overflow-hidden rounded border border-border">
                              <button
                                type="button"
                                title={`V${i + 1}（点击播放）`}
                                data-testid={`ref-summary-video-${i}`}
                                onClick={() => zoomVideo(u, `视频参考 V${i + 1}`)}
                                className="block h-full w-full"
                              >
                                <video src={u} preload="metadata" muted className="h-full w-full object-cover" />
                              </button>
                              <span className="pointer-events-none absolute bottom-0.5 right-0.5 rounded bg-black/60 px-1 text-[9px] leading-4 text-white">V{i + 1}</span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div
                          data-testid="ref-empty-视频参考"
                          className="flex h-16 w-16 items-center justify-center rounded border border-dashed border-border bg-card px-1 text-center text-[10px] leading-tight text-muted-foreground/80"
                        >
                          暂无视频
                        </div>
                      )}
                    </div>
                  </div>
                  {/* [v225] 首/尾帧取景框只在「参考生视频」显示；「视频复刻」不要首尾帧（用户明确要求） */}
                  {genMode === 'reference2video' && (
                    <>
                  <FrameSlotBox
                    label="首帧图" slot="first" url={firstFrameUrl} seq={firstFrameUrl ? refSeqOf(firstFrameUrl) : 0}
                    uploading={frameUploading === 'first'}
                    onZoom={zoomImage} onCapture={openFrameCapture} onClear={clearFrameImage}
                  />
                  <FrameSlotBox
                    label="尾帧图" slot="last" url={lastFrameUrl} seq={lastFrameUrl ? refSeqOf(lastFrameUrl) : 0}
                    uploading={frameUploading === 'last'}
                    onZoom={zoomImage} onCapture={openFrameCapture} onClear={clearFrameImage}
                  />
                    </>
                  )}
                  </div>
                </div>
                </>
                )}

                {/* [v133] 图生视频（首帧/首尾帧）：显示首帧图 + 可选尾帧图，hover 提示从已批准视频截取 */}
                {(genMode === 'image2video_first' || genMode === 'image2video_firstlast') && (
                  <div className="space-y-2 border-y border-border py-3">
                    <div className="flex flex-wrap items-start gap-3">
                      <FrameSlotBox
                        label="首帧图" slot="first" url={firstFrameUrl}
                        uploading={frameUploading === 'first'}
                        onZoom={zoomImage} onCapture={openFrameCapture} onClear={clearFrameImage}
                      />
                      {genMode === 'image2video_firstlast' && (
                        <FrameSlotBox
                          label="尾帧图" slot="last" url={lastFrameUrl}
                          uploading={frameUploading === 'last'}
                          onZoom={zoomImage} onCapture={openFrameCapture} onClear={clearFrameImage}
                        />
                      )}
                    </div>
                  </div>
                )}

                {/* 「分镜视频提示词」标题栏 */}
                <div data-testid="prompt-divider" className="flex flex-wrap items-center gap-2 pt-3">
                  <span className="text-sm font-semibold">分镜视频提示词</span>
                  <span className="ml-auto text-[11px] text-muted-foreground">
                    参考限值: 图片(最多 {MAX_REF_IMAGES} 张) / 视频(最多 {MAX_REF_VIDEOS} 段) / 时长({DURATIONS[0]}~{DURATIONS[DURATIONS.length - 1]})
                  </span>
                  {/* [v130] LLM 模型选择移入优化面板内 */}
                  {mergedShot && (
                    <Button variant="outline" size="sm" className="h-7 text-xs" disabled={optimizing || optimizeOpen}
                      onClick={() => void openOptimizePanel()}
                      title="打开优化面板：查看项目风格与参考图，输入优化方向后由 LLM 精炼提示词">
                      <Wand2 className="h-3 w-3 mr-1" />
                      提示词优化
                    </Button>
                  )}
                </div>
                {/* [v130] 提示词优化面板：点「提示词优化」按钮展开 → 项目风格 + 参考图 + LLM 模式 + 方向输入 → 开始优化 */}
                {optimizeOpen && mergedShot && (
                  <div className="space-y-3 rounded-lg border border-primary/40 bg-primary/5 p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold flex items-center gap-1.5">
                        <Wand2 className="h-4 w-4 text-primary" />提示词优化
                      </span>
                      <Button variant="ghost" size="icon" className="h-6 w-6"
                        onClick={() => setOptimizeOpen(false)}>
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                    {/* 项目视觉风格 */}
                    <div className="space-y-1">
                      <p className="text-[11px] font-medium text-muted-foreground">项目视觉风格</p>
                      <p className="rounded-md border border-border bg-card px-3 py-2 text-xs leading-relaxed text-foreground/80">
                        {projectStyle?.definition || '未配置视觉风格，写实电影感，自然光影'}
                      </p>
                    </div>
                    {/* 参考图（[v152] 用 submitRefImageUrls：与真正下发上游的 images[] 一致，含首/尾帧） */}
                    <div className="space-y-1">
                      <p className="text-[11px] font-medium text-muted-foreground">
                        参考图（{submitRefImageUrls.length} 张）
                      </p>
                      {submitRefImageUrls.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {submitRefImageUrls.map((u, i) => (
                            <div key={u} className="relative h-14 w-14 shrink-0 overflow-hidden rounded border border-border">
                              <img src={u} alt={`参考图 ${i + 1}`} className="h-full w-full object-cover" />
                              <span className="absolute bottom-0.5 right-0.5 rounded bg-black/60 px-1 text-[9px] leading-4 text-white">{i + 1}</span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">暂无参考图</p>
                      )}
                    </div>
                    {/* 优化方向：多行文本框 + 右侧开始优化按钮 */}
                    <div className="space-y-1.5">
                      <Label className="text-[11px] font-medium text-muted-foreground">优化方向</Label>
                      <div className="flex items-start gap-2">
                        <Textarea
                          rows={3}
                          value={optimizeDirection}
                          onChange={(e) => setOptimizeDirection(e.target.value)}
                          placeholder="描述你想要的优化方向，例如：增强傍晚光线氛围、突出人物愤怒情绪、强化生活气息、减少镜头切换速度等"
                          className="flex-1 text-xs resize-none"
                        />
                        <div className="flex shrink-0 flex-col items-stretch gap-1.5">
                          {/* LLM 模式：放在开始优化按钮的上边 */}
                          {chatModels.length > 0 && (
                            <Select value={expandModel} onValueChange={setExpandModel}>
                              <SelectTrigger className="h-7 w-[120px] text-[11px]"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {chatModels.map((m) => <SelectItem key={m.code} value={m.code}>{m.name}</SelectItem>)}
                              </SelectContent>
                            </Select>
                          )}
                          <Button size="sm" className="h-8 w-[120px] text-xs" disabled={optimizing || !optimizeDirection.trim()}
                            onClick={() => void handleOptimize()}>
                            {optimizing ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Wand2 className="h-3.5 w-3.5 mr-1" />}
                            {optimizing ? '优化中…' : '开始优化'}
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
                {/* [v103] 提示词框随内容自适应高度，不出滚动条（resize-none overflow-hidden）
                    [v112] 双击 @ImageN 文字 → 弹引用选择；输入 @ 也弹（光标在 @ 后）
                    [v126] 编辑态：框右上角浮出透明底 ✓（保存）与 ✕（取消编辑）图标按钮，右内边距让出按钮位
                    [v126c] 直接点/聚焦提示词框也会自动进入编辑态 → ✓/✕ 自动浮出（不必先点「编辑」） */}
                <div className="relative">
                  <Textarea
                    ref={promptRef}
                    rows={3}
                    className={cn(
                      'text-xs font-mono bg-card border-border resize-none overflow-hidden',
                      /* [v146c] pr-9 常驻（右侧永远给 ✓/✕ 按钮留位）：不再编辑态才切 pr-10，
                         否则进入/退出编辑态换行宽度突变 → scrollHeight 变化 → 高度重设 → 滚动条跳 */
                      'pr-9',
                      promptEditing && 'ring-1 ring-primary/60 border-primary/60',
                    )}
                    value={promptDraft}
                    /* [v222] 测试锚点：@ 提及（@ImageN / @VideoN）的 E2E 需要稳定定位这个输入框 */
                    data-testid="prompt-input"
                    onFocus={enterPromptEditOnFocus}
                    onClick={enterPromptEditOnFocus}
                    onDoubleClick={openRefPickOnDblClick}
                    onChange={(e) => {
                      const v = e.target.value;
                      setPromptDraft(v);
                      const s = mergedShot;
                      if (s) setShotsLocal({ ...s, promptVideo: v }, s.id);
                      /* [v146c] 同步修正高度：useEffect 是渲染后异步跑，输入瞬间会有一帧
                         内容超出/不足旧高度 → textarea 内部滚动闪一下。这里在输入后立即
                         用 rAF 在当前帧结束前把高度补到位（+border），消灭那 1 帧的溢出跳动 */
                      const el = promptRef.current;
                      if (el && paramsOpen) {
                        requestAnimationFrame(() => {
                          const cs = getComputedStyle(el);
                          const bv = (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
                          const nh = `${el.scrollHeight + bv}px`;
                          if (el.style.height !== nh) el.style.height = nh;
                        });
                      }
                      /* [v112] 输入 @ → 弹出引用选择（任意位置；@ 数量比之前多 1 才弹，
                         避免复制粘贴整段 @ImageN、撤销、或连续输入 @@ 时误弹） */
                      const prev = promptDraft;
                      const atDelta = v.split('@').length - prev.split('@').length;
                      if (atDelta === 1) {
                        doOpenRefPick();
                      }
                    }}
                    placeholder="输入视频提示词，或点「提示词提取」按固定模板生成；输入 @ 或双击 @ImageN 可插入参考图引用"
                  />
                  {promptEditing && (
                    <div className="absolute right-1.5 top-1.5 flex flex-col gap-1">
                      <button
                        type="button"
                        data-testid="prompt-save-btn"
                        title="保存提示词"
                        aria-label="保存提示词"
                        onClick={() => void savePromptEdit()}
                        className="flex h-6 w-6 items-center justify-center rounded-md bg-transparent text-emerald-600 transition-colors hover:bg-emerald-500/15 dark:text-emerald-400"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        data-testid="prompt-cancel-btn"
                        title="取消编辑（不保存本次修改）"
                        aria-label="取消编辑"
                        onClick={cancelPromptEdit}
                        className="flex h-6 w-6 items-center justify-center rounded-md bg-transparent text-destructive transition-colors hover:bg-destructive/15"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
                {mergedShot?.videoStatus === 'generating' && (
                  <div className="flex items-center gap-3">
                    <Progress value={progressMap[mergedShot.id] ?? 0} className="flex-1 h-2" />
                    <span className="text-xs text-muted-foreground shrink-0">
                      {(progressMap[mergedShot.id] ?? 0) <= 0 ? '排队中…' : `生成中 ${Math.round(progressMap[mergedShot.id] ?? 0)}%`}
                    </span>
                  </div>
                )}

              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ===== 全屏预览弹窗 ===== */}
      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-3xl p-3 bg-background/95 backdrop-blur">
          <DialogHeader className="pb-2">
            <DialogTitle className="text-base text-balance">
              SB{mergedShot ? String(mergedShot.shotNo).padStart(2, '0') : '--'} 预览
              <span className="ml-2 text-xs font-normal text-muted-foreground">{aspect} · {resolution}</span>
            </DialogTitle>
          </DialogHeader>
          <div className="w-full bg-black rounded-lg overflow-hidden" style={{ maxHeight: 'calc(100vh - 10rem)' }}>
            {previewSrc ? (
              <video src={previewSrc} controls autoPlay className="w-full h-full object-contain" />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-muted-foreground text-sm bg-muted">暂无预览内容</div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* ===== [v112] @ImageN 引用选择小弹窗：双击提示词框或输入 @ 触发，按 场地图/角色图/道具图 分组展示 refImageUrls，
           点图把 @ImageN 插入提示词光标处
           [v222] 新增「视频参考」组：点击插入 @VideoN（编号 = 缩略图角标 V{n} = 报文里第几段 video_url） ===== */}
      <Dialog open={refPickOpen} onOpenChange={setRefPickOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-xl">
          <DialogHeader className="pb-1">
            <DialogTitle className="flex items-center gap-1.5 text-base">
              <ImageIcon className="h-4 w-4 text-primary" />插入参考引用
              <span className="ml-1 text-xs font-normal text-muted-foreground">点图片插 @ImageN · 点视频插 @VideoN</span>
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2.5">
            {REF_SUMMARY.map((g) => {
              const urls = refImageUrls.filter((u) => refKindOf(u) === g.kind);
              if (!urls.length) return null;
              return (
                <div key={g.kind} className="space-y-1">
                  <p className="text-[11px] text-muted-foreground">{g.label}</p>
                  <div className="flex flex-wrap gap-2">
                    {urls.map((u) => {
                      const no = refSeqOf(u);
                      return (
                        <button
                          key={u}
                          type="button"
                          onClick={() => insertRefTag(u)}
                          title={`插入 @Image${no}`}
                          className="group relative h-20 w-20 shrink-0 overflow-hidden rounded-lg border border-border transition-colors hover:border-primary/60"
                        >
                          <img src={u} alt={`@Image${no}`} className="h-full w-full object-cover" loading="lazy" />
                          <span className="absolute bottom-0.5 right-0.5 rounded bg-black/60 px-1 text-[9px] leading-4 text-white">@{no}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {refVideos.length > 0 && (
              <div className="space-y-1" data-testid="ref-pick-video-group">
                <p className="text-[11px] text-muted-foreground">视频参考</p>
                <div className="flex flex-wrap gap-2">
                  {refVideos.map((u, i) => {
                    const cover = projectVideoOptions.find((o) => o.url === u)?.cover;
                    return (
                      <button
                        key={u}
                        type="button"
                        data-testid={`ref-pick-video-${i + 1}`}
                        onClick={() => insertRefTag(u, 'video')}
                        title={`插入 @Video${i + 1}`}
                        className="group relative h-20 w-28 shrink-0 overflow-hidden rounded-lg border border-border transition-colors hover:border-primary/60"
                      >
                        {cover ? (
                          <img src={cover} alt={`@Video${i + 1}`} className="h-full w-full object-cover" loading="lazy" />
                        ) : (
                          <video src={u} preload="metadata" muted className="h-full w-full object-cover" />
                        )}
                        <span className="absolute bottom-0.5 right-0.5 rounded bg-black/60 px-1 text-[9px] leading-4 text-white">V{i + 1}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {!refImageUrls.length && !refVideos.length && (
              <p className="py-8 text-center text-sm text-muted-foreground">暂无参考图/视频，请先添加参考或上传视频</p>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* ===== 图生视频参考图：资产库选图弹窗 ===== */}
      <AssetPickerDialog
        open={refPickerOpen}
        onOpenChange={setRefPickerOpen}
        kind={pickKind ?? 'all'}
        multiple
        projectId={projectId}
        sceneId={selectedSceneId ?? undefined}
        shotId={selectedShotId ?? undefined}
        title={`选择参考图（参考生视频，最多 ${MAX_REF_IMAGES} 张，可多选）`}
        selectedUrls={refImageUrls}
        onConfirm={handlePickRefAsset}
      />

      {/* ===== 取消/删除任务二次确认 ===== */}
      <AlertDialog open={!!confirmTask} onOpenChange={(o) => { if (!o) setConfirmTask(null); }}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-balance">
              {confirmTask && shots.find((s) => s.id === confirmTask.shotId)?.videoStatus === 'generating' ? '取消视频生成任务？' : '删除该镜头视频？'}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-pretty">
              {confirmTask && shots.find((s) => s.id === confirmTask.shotId)?.videoStatus === 'generating'
                ? '将停止该镜头的生成并重置为待生成状态，已扣积分将原路退回。'
                : '将清除该镜头的视频与错误状态，重置为待生成，数据行保留可重新生成。'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!cancelingId}>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleConfirmCancel()} disabled={!!cancelingId} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {cancelingId ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : null}
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* [v81] 拒绝视频历史二次确认（[v114] 拒绝 = 物理删除记录 + 视频文件） */}
      <AlertDialog open={!!rejectTarget} onOpenChange={(o) => { if (!o) setRejectTarget(null); }}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-balance">删除该历史版本？</AlertDialogTitle>
            <AlertDialogDescription className="text-pretty">
              {rejectTarget?.reviewStatus === 'approved'
                ? '该版本是当前批准的主视频。删除后将同时清除分镜主视频（恢复待生成），可重新生成或从其余历史中批准其他版本。'
                : '将删除该历史记录及其视频文件（含首帧封面），删除后不可恢复；可重新生成新的视频版本。'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={!!reviewingId}>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => { if (rejectTarget) void reviewHistory(rejectTarget, 'rejected'); setRejectTarget(null); }} disabled={!!reviewingId} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {reviewingId ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : null}
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ===== [v89] 删除镜头二次确认 ===== */}
      <AlertDialog open={!!deleteLensTarget} onOpenChange={(o) => { if (!o) setDeleteLensTarget(null); }}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-balance">删除该镜头？</AlertDialogTitle>
            <AlertDialogDescription className="text-pretty">
              {deleteLensTarget
                ? `SH${String(deleteLensTarget.lensNo).padStart(2, '0')} ${deleteLensTarget.title || ''} 将被删除，其余镜头序号自动前移。`
                : ''}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deletingLens}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={deletingLens}
              onClick={() => { if (deleteLensTarget) void removeLensRow(deleteLensTarget); }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deletingLens ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : null}
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ===== [v90] 参考图/参考视频放大预览 ===== */}
      <Dialog open={!!zoomRef} onOpenChange={(o) => { if (!o) setZoomRef(null); }}>
        <DialogContent className="max-w-[min(94vw,48rem)] p-3">
          <DialogHeader className="pb-2">
            <DialogTitle className="text-sm">{zoomRef?.name || '参考'}</DialogTitle>
          </DialogHeader>
          {zoomRef && (
            <div className="flex max-h-[75vh] items-center justify-center overflow-hidden rounded bg-black/50">
              {zoomRef.videoUrl ? (
                /* [v221] 参考视频：直接播放（key 换 url 时重载，避免沿用上一条的画面） */
                <video key={zoomRef.videoUrl} src={zoomRef.videoUrl} controls autoPlay
                  className="max-h-[75vh] max-w-full" />
              ) : (
                <img src={zoomRef.imageUrl} alt={zoomRef.name} className="max-h-[75vh] max-w-full object-contain" />
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ===== [v222] 获取视频 → 全屏参考视频工作台：左侧选片 · 时间轴拖拽裁剪 · 保存片段
           （替代 v221 的缩略图勾选弹窗：既保留「直接使用整段」，又能裁出 ≤15s 的合规片段） ===== */}
      <VideoTrimWorkbench
        open={videoPickOpen}
        onClose={() => setVideoPickOpen(false)}
        projectId={projectId}
        videos={projectVideoOptions.map((v) => ({
          url: v.url,
          cover: v.cover,
          label: `SB${String(v.shotNo ?? 0).padStart(2, '0')}${v.title ? ` ${v.title}` : ''}`,
          sec: v.sec,
        }))}
        initialUrl={refVideos[0]}
        onPick={(url, sec) => { void addRefVideo(url, sec); }}
      />

      {/* ===== [v89] 镜头生成弹窗：针对当前分镜拆镜头（会替换该分镜现有镜头） ===== */}
      <Dialog open={lensGenOpen} onOpenChange={(o) => { if (!o) setLensGenOpen(false); }}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" />
              镜头生成 · SB{String(mergedShot?.shotNo ?? 0).padStart(2, '0')}{mergedShot?.title ? ` ${mergedShot.title}` : ''}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2.5 flex items-start gap-2">
              <span className="text-destructive shrink-0 leading-5">⚠</span>
              <p className="text-xs text-destructive font-medium leading-5">
                注意：镜头生成会替换该分镜现有的全部分镜镜头。
              </p>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs">镜头数量</Label>
                <Select value={lensGenCount} onValueChange={setLensGenCount}>
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">自动（按分镜时长 ÷ 3 秒）</SelectItem>
                    {[1, 2, 3, 4, 5, 6].map((n) => <SelectItem key={n} value={String(n)}>{n} 个镜头</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">LLM 模型</Label>
                <Select value={lensGenModel} onValueChange={setLensGenModel}>
                  <SelectTrigger className="h-9 text-xs"><SelectValue placeholder={chatModels.length ? '默认模型' : '暂无 chat 模型（将用本地拆分）'} /></SelectTrigger>
                  <SelectContent>
                    {chatModels.map((m) => <SelectItem key={m.code} value={m.code}>{m.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">补充提示词（可选）</Label>
              <Textarea rows={3} value={lensGenPrompt} onChange={(e) => setLensGenPrompt(e.target.value)}
                placeholder="补充说明，如「多给主观镜头」「第一镜必须是大远景建立空间」等" />
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-muted-foreground">
                该分镜时长 {mergedShot?.durationSec ?? 0}s，生成后各镜头时长之和应接近该值
              </span>
              <div className="flex items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => setLensGenOpen(false)} disabled={lensGenerating}>取消</Button>
                <Button size="sm" onClick={() => void runLensGenerate()} disabled={lensGenerating || !mergedShot}>
                  {lensGenerating && <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />}
                  {lensGenerating ? '生成中…' : '开始生成'}
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* ===== [v133] 帧截取弹窗：左=已批准视频列表，右=播放器+截帧 ===== */}
      <Dialog open={frameCaptureOpen} onOpenChange={(o) => { if (!o) setFrameCaptureOpen(false); }}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-4xl p-4">
          <DialogHeader className="pb-2">
            <DialogTitle className="flex items-center gap-2 text-base">
              <Camera className="h-4 w-4 text-primary" />
              截取{frameCaptureSlot === 'first' ? '首帧' : '尾帧'}图
              <span className="text-xs font-normal text-muted-foreground">
                · 选中左侧视频 → 拖动进度条 → 截取当前帧作为参考图
              </span>
            </DialogTitle>
          </DialogHeader>
          {approvedVideos.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-12 text-muted-foreground">
              <Film className="h-12 w-12" />
              <p className="text-sm">暂无已批准的视频历史</p>
              <p className="text-xs">请先生成视频并通过审核，批准后才能截取帧</p>
              {/* [v150] 范围为空时也让用户切换重试（如本分镜无成片，可切「本幕」取同幕其他分镜） */}
              <div className="flex items-center gap-1">
                {([['scene', '本幕'], ['shot', '本分镜'], ['project', '全项目']] as const).map(([v, label]) => (
                  <Button key={v} variant={frameCaptureScope === v ? 'default' : 'outline'} size="sm" className="h-7 text-xs"
                    onClick={() => setFrameCaptureScope(v)}>{label}</Button>
                ))}
              </div>
              <Button variant="outline" size="sm" onClick={() => setFrameCaptureOpen(false)}>关闭</Button>
            </div>
          ) : (
            <div className="flex gap-4 h-[420px] min-h-0">
              {/* 左：已批准视频列表 */}
              <div className="w-48 shrink-0 space-y-2 overflow-y-auto rounded-lg border border-border bg-muted/30 p-3">
                {/* [v150] 候选范围切换：默认「本幕」——同一幕里其他分镜已批准的成片也能取用
                    （原实现只列本分镜，SB05 自己 0 条历史时列表恒空，取不到 SB04 的成片） */}
                <div className="flex items-center gap-1">
                  {([['scene', '本幕'], ['shot', '本分镜'], ['project', '全项目']] as const).map(([v, label]) => (
                    <Button key={v} variant={frameCaptureScope === v ? 'default' : 'outline'} size="sm"
                      className="h-6 flex-1 px-1 text-[10px]"
                      onClick={() => setFrameCaptureScope(v)}>{label}</Button>
                  ))}
                </div>
                <p className="text-[11px] font-medium text-muted-foreground">
                  已批准视频（{approvedVideos.length} 个）
                </p>
                <div className="space-y-1.5">
                  {approvedVideos.map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => {
                        const video = frameCaptureVideoRef.current;
                        if (!video) return;
                        const proxySrc = proxyVideoUrl(h.videoUrl ?? '');  /* [v133] 通过 Vite 代理加载，同源不 taint */
                        if (video.src !== proxySrc) {
                          video.src = proxySrc;
                          video.load();
                          setCaptureVideoSrc(proxySrc);
                        }
                      }}
                      className={cn(
                        'block w-full rounded-md border border-border p-2 text-left transition-colors hover:border-primary/60',
                        /* [v150] 选中态高亮（所见即所得，不弹提示） */
                        captureVideoSrc && captureVideoSrc === proxyVideoUrl(h.videoUrl ?? '') ? 'border-primary bg-primary/5' : '',
                      )}
                    >
                      {h.coverUrl ? (
                        <img src={h.coverUrl} alt="封面" className="mb-1.5 h-20 w-full rounded object-cover" />
                      ) : (
                        <div className="mb-1.5 flex h-20 w-full items-center justify-center rounded bg-zinc-800">
                          <Play className="h-5 w-5 text-white/70" />
                        </div>
                      )}
                      {/* [v150] 标注来源分镜：跨分镜取帧时明确「这条成片属于哪个分镜」 */}
                      <span className="mb-0.5 flex items-center gap-1">
                        <span className="rounded bg-muted px-1 text-[9px] text-muted-foreground">
                          SB{String(shotById.get(h.shotId)?.shotNo ?? 0).padStart(2, '0')}
                        </span>
                        {shotById.get(h.shotId)?.shotNo === prevShotNoInScene && (
                          <span className="rounded bg-primary/10 px-1 text-[9px] text-primary">上一分镜</span>
                        )}
                        {h.shotId === selectedShotId && (
                          <span className="rounded bg-success/10 px-1 text-[9px] text-success">本分镜</span>
                        )}
                      </span>
                      <span className="block truncate text-[10px] text-muted-foreground">
                        {h.modelCode || '—'} · {h.createdAt ? new Date(h.createdAt).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {/* 右：视频播放器 + 截帧按钮 */}
              <div className="flex min-w-0 flex-1 flex-col gap-3">
                <div className="flex-1 overflow-hidden rounded-lg bg-black">
                  <video
                    ref={frameCaptureVideoRef}
                    controls
                    crossOrigin="anonymous"
                    preload="auto"
                    className="h-full w-full object-contain"
                    onLoadedMetadata={() => frameCaptureVideoRef.current?.play().catch(() => undefined)}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-muted-foreground">拖动进度条定位 → 点击「截取当前帧」</span>
                  <Button
                    size="sm"
                    className="gap-1.5"
                    onClick={() => {
                      const dataUrl = captureVideoFrame();
                      if (dataUrl) {
                        applyCapturedFrame(dataUrl, frameCaptureSlot);
                      }
                    }}
                    disabled={!captureVideoSrc}
                  >
                    <Camera className="h-3.5 w-3.5" />
                    截取当前帧
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* [v133] 隐藏 canvas 用于帧截取（不在 DOM 显示） */}
      <canvas ref={frameCaptureCanvasRef} className="hidden" />
    </div>
  );
};
