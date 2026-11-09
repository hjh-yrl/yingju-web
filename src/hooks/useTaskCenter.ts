/* v43(任务4): 全局任务中心数据 Hook —— 聚合 asset / video / script 三类任务，分组与轮询
   v44(任务2): 仅在数据真正变化时 setState（diff），避免轮询引发全量重渲卡顿
   v46(任务1/P0): 改全局单例 store —— 多订阅者共享一次轮询(refCount 去重)、
      15s 基础间隔、429/503 指数退避(15→30→60→120s 封顶)、页面隐藏停止轮询、
      请求串行化(并发=1)，从根因消除 503/429 雪崩 */
import { useCallback, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import type { ApiError } from '@/services/api';
import { api } from '@/services/api';
/* [v169] 拆解重试的来源参数（前端 localStorage 持久化）—— 见 retryReverseTask 注释 */
import { loadReverseRetryParams } from '@/services/videoReverseRetryParams';
import type { Pipeline } from '@/types';

/* [v296] digitalHuman：数字人口播。它和 narration（口播提示词）是两条不同的链路
   （数据源、状态机、点击行为全不同），故**不能复用** narration 类型：
   复用会让卡片点进分镜管理页，而用户要的是「点回数字人弹窗看结果」。 */
export type TaskType = 'asset' | 'video' | 'script' | 'narration' | 'digitalHuman';
export type TaskStatus = 'running' | 'done' | 'failed';

export interface TaskItem {
  id: string;
  type: TaskType;
  title: string;
  status: TaskStatus;
  progress: number;
  thumbnail?: string;
  /* v49(问题2): 任务开始时间（创建时间），用于展示"开始 时间"与"总耗时" */
  startedAt: string;
  updatedAt: string;
  projectId?: string;
  /* [v80n] video 类型任务的关联分镜 id（= listVideoTasks 的 task.id，取消接口按 shotId 调用） */
  shotId?: string;
  /* [V9] 父任务 id：子任务（分镜镜头生成）指向父任务（分镜生成），任务中心折叠展示用 */
  parentId?: string;
  /* [V9] 后端 currentStep 原文（如「镜头生成中」），任务卡可显示更具体的阶段 */
  step?: string;
  /* [V10] 所属一键生成流程 id：同一流程的各阶段任务在前端折叠到一个分组下 */
  pipelineId?: string;
  /* [V10] 所属流程的状态（running/paused/done/failed），用于流程分组头显示与暂停/继续按钮 */
  pipelineStatus?: string;
  /* [V10] 所属流程的当前阶段（storyboard/lens/asset/prompt/video/compose/done） */
  pipelineStage?: string;
  /* [V11-③] 所属流程的阶段内进度，用于暂停时显示「已停在 分镜镜头生成 1/2」 */
  pipelineStageDone?: number;
  pipelineStageTotal?: number;
  /* 失败原因，可点击卡片查看；删除按钮由 TaskCenter 调用 hideTask 移除 */
  error?: string;
  /* [V12] 用户取消（后端 status=suspended）。它在分组上归 done（不再占「进行中」），
     但文案必须显示「已取消」而不是「已完成」——否则用户会以为任务白跑了。 */
  cancelled?: boolean;
  /* [v162] 视频任务定位：集/幕/分镜/镜头数。
     用户反馈（优化点9）「视频的一键生成的任务颗粒度要具体到某个分镜某个镜头，
     然后任务支持点击跳转到具体的分镜制作里面去」——此前卡片只有一个 shotNo，
     跨集跨幕重号时根本对不上是哪一条，也无处可跳。 */
  episodeNo?: number | null;
  sceneNo?: number | null;
  lensCount?: number | null;
  /* [v162] 是否可重试（失败任务且后端有重试接口）：卡片据此显示「重试」按钮。
     asset 走 /assets/generation-tasks/{id}/retry；script 走重新生成入口。 */
  retryable?: boolean;
  /* [v162e-6] 失败张数。批量任务里个别图失败时任务仍是 running，
     卡片要在**不展开子树**的情况下也能知道「有失败项」→ 据此显示父项「重试」按钮。
     （不能靠 children 里数，因为默认收起的卡片也要求能重试。） */
  failedCount?: number;
  /* [v162e-5] 树形展示：批量生成的父项卡片可展开，子项是每张图的明细。
     children 由后端列表接口一次带全（展开零延迟，不再二次请求）；
     乐观插入时前端用提交返回的候选清单先占位（毫秒级出现，不等轮询）。
     注意：**不要**把父项拆成 parentId 关系——asset 任务本来就是"一个批次 = 一个任务"，
     子项属于同一批次内部的明细，与 script 的「分镜生成 → 分镜镜头生成」父子任务语义不同。 */
  children?: TaskChild[];
  /* [v162e-5] 是否树形父项（可展开）。asset 且 total>1 时为 true。 */
  expandable?: boolean;
  /* [v230] 是否「造型反推」任务（后端 asset_generation_tasks.asset_types = 'reverse_look'）。
     用途：标题改「造型反推」、点击不跳资产页（它没有对应的资产任务详情语义），
     以及样式上与资产生成区分开。判据只认后端哨兵，不认标题文案。 */
  isReverseLook?: boolean;
  /* [v184] 子任务条目：由**后端真实子任务行**折叠而成（不是批内明细）。
     与 v162e-5 的 asset `children`（同一批次内部的每张图明细，前端本地生成）语义不同：
     这里的每一项都是一条独立的 `script_tasks` 行（有自己的 id/状态/进度/错误）。
     五阶段工作流的 5 个子任务（脑洞重构/故事大纲/分集规划/单集初稿/剧本精修）就靠它折叠，
     否则 5 张卡平铺在任务中心里，与父卡看起来毫无关系 —— 用户反馈「很错乱」。
     折叠在 useTaskCenter 里完成，后端接口无需改动（parentId 本来就有）。
     ⚠️ 与上面 asset 的 `children` 不是同一个字段名，避免两套语义打架：
        asset → `children`（本地明细，可弹窗重试）
        script 父子任务 → `subTasks`（真实任务行，只读展示 + 进度） */
  subTasks?: TaskItem[];
  /* [v184] 本任务是否被折叠为别人的子任务（= 有 parentId 且父任务在本列表中）。
     被折叠的条目**不单独出现在任务中心列表里**，避免平铺重复。 */
  folded?: boolean;
  /* [v184] 是否为父子任务折叠的父项（可展开/收起 subTasks） */
  hasSubTasks?: boolean;
  /* [v184] 子任务行显示进度用的原始 done 值（progress 是百分比，子任务行要显示 n/N） */
  progressDone?: number;
  /* [v184] 子任务行显示进度用的原始 total 值（同上；>1 才显示 n/N） */
  progressTotal?: number;
  /* [v194] 本轮失败的集号（如 [20]）。后端 script_tasks.failed_episodes 如实透传。
     为什么不用「status==='failed'」当重试按钮的判据：失败分两类口径完全不同 ——
       · 落在按集循环内（某几集解析失败）→ failed_episodes 非空，可以**只补跑这几集**；
       · 落在大纲/分集规划等前置环节 → failed_episodes 为空，前置产物本身不完整，
         「只补跑某几集」没有意义（点了后端会明确拒绝）。
     故按钮只认 failedEpisodes 非空，避免给用户一个点了报错的按钮。 */
  failedEpisodes?: number[];
  /* [v194] 是否为可重试的剧本生成父任务（失败 + 有失败集号 + 非流程子任务 + 非拆解任务）。 */
  canRetryScript?: boolean;
  /* [v162e-5] 项目名（卡片副标题显示「哪个项目」，不必点进去才知道） */
  projectName?: string;
  /* [v162e-5] 乐观插入标记：本地插进去、后端还没回执的条目。
     卡片显示「提交中…」而不是「进行中」，避免用户以为已经开始出图；
     下一次轮询拿到真实数据后该标记自动消失（按 id 覆盖）。 */
  optimistic?: boolean;
  /* [v164] 视频拆解任务标记（后端 script_tasks.model_name = "video-reverse"）。
     为什么不用标题判断：标题是展示文案（"视频拆解"）随时可能改；
     拆解任务的点击行为与普通 script 任务**不同** —— 它要回到「拆解确认弹窗」看数据后导入，
     而普通 script 任务是跳剧本/分镜页。故在数据层就带上确切标记。 */
  isReverseTask?: boolean;
  /** [v164] 拆解任务的原始 id（= script_tasks.id），点击时用它恢复弹窗 */
  reverseTaskId?: string;
  /* [v165-优化点2] 该拆解任务是否**已自动落库**（后端 status=committed）。
     为什么要单独标记：拆解完成后端已把剧本/幕/分镜/镜头/资产自动写进项目，
     此时任务卡再提示「点击查看拆解结果并确认导入」就是误导（没有需要确认的东西了）。
     只影响**文案**，点击行为不变（仍打开弹窗看导入完成态与生成进度入口）。 */
  reverseImported?: boolean;
  /* [v296] 数字人口播任务的原始 id（= digital_human_task.id）。
     用途：点卡片时带 `?dhTask=<id>` 回首页，由 DigitalHumanDialog 按这个 id 恢复结果。
     id 本身是 `dh-<uuid>` 形态（带类型前缀，与其它任务同族），不能直接当接口参数用。 */
  digitalHumanTaskId?: string;
}

/* [v162e-5] 任务树子项（批量生成里的一张图） */
export interface TaskChild {
  id: string;
  kind: string;
  name: string;
  status: string;
  error?: string;
}

/* [V10] 一键流程的阶段中文名（与后端 PipelineService 的 STAGE_* 常量一一对应） */
export const PIPELINE_STAGE_LABEL: Record<string, string> = {
  storyboard: '分镜生成',
  lens: '分镜镜头生成',
  asset: '自动匹配资产',
  prompt: '提示词提取',
  video: '视频生成',
  compose: '组装成片',
  done: '全部完成',
};

/* v49(问题2): 格式化开始时间（YYYY/MM/DD HH:mm:ss，与后端 fmtCn 一致） */
export const formatDateTime = (iso?: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

/* [v146-P0] 时间字符串 → 时间戳（排序唯一口径）。
   背景：后端 Secure.fmtCn 格式为 `yyyy/M/d H:mm:ss`（ZoneId=Asia/Shanghai，**月/日不补零**）。
   此前任务列表直接用**原始字符串**比大小排序：`"2026/9/9 14:53"` > `"2026/10/7 15:36"`
   （第二位 '9' > '1'），9 月旧任务被排到 10 月新任务之前 →
   新提交的视频任务挤不进 slice(0,20)，表现为「提交后不马上出现」，且「任务数量多时更不出现」。
   修复：统一按真实时间戳排序。零填充格式（yyyy/MM/dd）因同长同序，也走此解析，
   故本函数同时兼容 `yyyy/M/d`、`yyyy/MM/dd`、`yyyy-MM-dd HH:mm:ss`、ISO 带 T/Z 四种形态。 */
export const toTime = (s?: string): number => {
  if (!s) return 0;
  /* 已被解析过的时间戳或数字串 */
  if (/^\d{10,}$/.test(s)) return Number(s);
  /* 非零填充 `yyyy/M/d H:mm:ss` → 补零成可被 Date 稳定解析的 ISO（避免 Safari 解析差异） */
  const m = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})[ T](\d{1,2}):(\d{2}):(\d{2})/);
  if (m) {
    const p = (v: string) => v.padStart(2, '0');
    return new Date(`${m[1]}-${p(m[2])}-${p(m[3])}T${p(m[4])}:${m[5]}:${m[6]}`).getTime();
  }
  const t = new Date(s.replace(' ', 'T')).getTime();
  return Number.isNaN(t) ? 0 : t;
};

/* v49(问题2): 计算总耗时（秒，自然语言友好），startedAt 缺失时返回空 */
export const elapsedSeconds = (startedAt?: string, updatedAt?: string): number | null => {
  if (!startedAt) return null;
  const s = new Date(startedAt).getTime();
  if (Number.isNaN(s)) return null;
  const e = updatedAt ? new Date(updatedAt).getTime() : Date.now();
  if (Number.isNaN(e)) return null;
  return Math.max(0, Math.round((e - s) / 1000));
};

const fmtElapsed = (sec: number | null): string => {
  if (sec == null) return '';
  /* v50(问题5): 紧凑格式（无空格），避免窄侧栏内折行错行 */
  if (sec < 60) return `${sec}秒`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return s === 0 ? `${m}分` : `${m}分${s}秒`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return rm === 0 ? `${h}时` : `${h}时${rm}分`;
};

export { fmtElapsed };

export interface TaskGroups {
  running: TaskItem[];
  /* [v61-修复] doneToday -> done：历史成功任务（昨日等）不再按 isToday 过滤，
     否则只显示今天成功的任务，昨天的成功任务会从列表消失 */
  done: TaskItem[];
  failed: TaskItem[];
}

export const TYPE_LABEL: Record<TaskType, string> = {
  asset: '资产', video: '视频', script: '剧本', narration: '口播', digitalHuman: '数字人',
};

/**
 * [v296] 数字人口播任务的卡片标题。
 * 与 narration 一样，乐观插入与后端列表**共用这一个函数**，避免覆盖瞬间文案跳动。
 */
export const digitalHumanTaskTitle = (): string => '数字人口播';

/**
 * [v296] 数字人任务状态 → 卡片进度百分比。
 * 这条链路后端没有真实百分比，但用户需要「在侧边栏能看到它走到哪一步」，
 * 所以按四个实际阶段给粗粒度刻度（tts → creating → generating → done）。
 * 🔴 刻度只用于**展示**，不要拿它做任何判断（判断一律用 status）。
 */
export const DH_STAGE_PROGRESS: Record<string, number> = {
  pending: 3, tts: 15, creating: 35, generating: 70, done: 100,
};

/** 运行中（需要轮询/显示进行中）的数字人状态集合。终态有 done / failed / cancelled 三种。 */
export const DH_RUNNING = new Set(['pending', 'tts', 'creating', 'generating']);

/**
 * [v239] 口播任务的卡片标题。
 * 🔴 乐观插入与后端列表**必须共用这一个函数**：任务中心下一轮轮询会用真实数据原地覆盖
 * 同 id 条目，标题若两边各写一遍，覆盖瞬间会肉眼可见地跳文案。
 */
export const narrationTaskTitle = (segmentSeconds: number): string =>
  `口播提示词 · ${segmentSeconds || 30} 秒片段`;

/* v47(任务2): 用户手动隐藏的任务 id 集合（X 号点击），持久化到 localStorage，避免刷新/再次轮询时失败任务反复出现 */
const HIDDEN_KEY = 'yingju:task-center:hidden';
let hiddenIds: string[] = [];
/* [v164] 已取消的**拆解任务**在任务中心**不再显示**（用户原话：「取消之后要删掉这个任务」）。
   实现口径：cancelScriptTask 里做本地 removeTaskItem（点了立刻消失），
   同时在拉取列表时**直接跳过** `status=suspended` 的拆解任务 ——
   为什么不能只靠内存 Set：它随页面刷新/重新登录清空，历史 suspended 记录会重新冒出来
   「复活」（实测踩到）。DB 里的真实状态仍保留 suspended（后端要它做状态机终态），只是不展示。
   ⚠️ 只对拆解任务（model_name=video-reverse）生效：分镜/镜头/剧本的「已取消」卡片
   仍按老口径显示，用户能据此知道"跑到哪一步停了"。 */
const HIDDEN_REVERSE_STATUS = 'suspended';
if (typeof localStorage !== 'undefined') {
  try { hiddenIds = JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]'); }
  catch { hiddenIds = []; }
}

/* ===== 全局单例 store（跨组件/跨路由共享，多订阅者只轮询一次）===== */
const BASE_INTERVAL = 15_000;
const ACTIVE_INTERVAL = 5_000;  /* [v46 优化] 有 running 任务时缩短到 5s */
const MAX_BACKOFF = 120_000;

interface StoreState {
  items: TaskItem[];
  loading: boolean;
  inProgress: number;
}

let state: StoreState = { items: [], loading: true, inProgress: 0 };
const listeners = new Set<() => void>();
let subscribers = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let backoff = BASE_INTERVAL;
let visible = typeof document !== 'undefined' ? document.visibilityState !== 'hidden' : true;
let busy = false;
let warnedAt = 0;

const emit = () => {
  state = { ...state };
  listeners.forEach((l) => l());
};

const safe = async <T,>(p: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; status?: number }> => {
  try {
    return { ok: true, value: await p };
  } catch (e) {
    return { ok: false, status: (e as ApiError)?.status };
  }
};

/* v49(问题2): 按任务开始时间倒序（谁后生成谁在前）；无开始时间的按 updatedAt 兜底
   [v146-P0] 原为**字符串**直接比大小，被后端非零填充格式 `yyyy/M/d` 坑死（9月>10月），
   现改为 toTime() 解析成时间戳比较；两者皆空时排最后。 */
export const sortDescByStart = (a: { startedAt?: string; updatedAt?: string },
                                b: { startedAt?: string; updatedAt?: string }): number => {
  const sa = toTime(a.startedAt || a.updatedAt);
  const sb = toTime(b.startedAt || b.updatedAt);
  if (!sa && !sb) return 0;
  if (!sa) return 1;
  if (!sb) return -1;
  return sb - sa;
};

const buildItems = async (): Promise<TaskItem[]> => {
  /* 串行拉取，并发=1，避免打爆 isolate */
  const assetRes = await safe(api.listAssetGenerationTasks());
  /* [v58c-问题2] 必须传 status=all：后端默认只返回 generating 的任务，
     导致视频生成结束后任务从列表消失（done/failed 历史看不到） */
  const videoRes = await safe(api.listVideoTasks('all'));
  const scriptRes = await safe(api.listScriptTasks());
  /* [v239] 口播提示词任务（最近 30 条）：用户要求「点击生成提示词之后右侧任务栏立马出现任务」。
     它必须是**后端列表**的一部分，否则前端乐观插入的条目会在下一轮重建时被冲掉。
     排在这里（script 之后）是为了不打乱既有三路的先后，串行口径不变。 */
  const narrationRes = await safe(api.narrationTasks());
  /* [v296] 数字人口播任务（最近 30 条）。
     与 v239 的口播同理：**必须是后端列表的一部分**，否则前端乐观插入的条目
     会在下一轮 buildItems 重建时被冲掉（用户看到任务闪一下就消失）。 */
  const dhRes = await safe(api.digitalHumanTasks(30));
  /* [V10] 一键流程：拉一次用于给 script 任务补 pipelineStatus/pipelineStage，
     并把「流程本身」也作为可操作条目暴露（暂停/继续按钮在 TaskCenter 上） */
  const pipelineRes = await safe(api.listPipelines());
  let rateLimited = false;
  const list: TaskItem[] = [];
  const pipelineById = new Map<string, Pipeline>();
  if (pipelineRes.ok) {
    for (const p of pipelineRes.value.pipelines) {
      pipelineById.set(p.id, p);
    }
  }

  if (assetRes.ok) {
    for (const t of assetRes.value.tasks) {
      const total = Number(t.total) || 0;
      const done = Number(t.done) || 0;
      /* [v230] 造型反推任务：复用 asset_generation_tasks 存储（asset_types='reverse_look' 作哨兵），
         但标题/子项语义完全不同（子项是「服饰/发型/鞋子」三个类目，不是三张资产图）。
         这里必须按哨兵区分标题，否则用户会看到「资产生成（0/3）」而不知道那是反推。
         ⚠️ 不能用 title 文案判断（展示文案随时会改），只能认 assetTypes。 */
      const isReverseLook = (t.assetTypes || '').trim() === 'reverse_look';
      const progress = total > 0 ? Math.round((done / total) * 100) : t.status === 'done' ? 100 : 0;
      /* [v174-需求7] 后端把资产任务拆出了 `enriching`（提示词提取中）中间态：
         它对用户就是「进行中」，必须映射成 running —— 否则会被下面的三元兜底成 done，
         卡片显示「已完成」但图还没开始出（会让人以为任务坏了）。 */
      const status: TaskStatus = t.status === 'running' || t.status === 'enriching'
        ? 'running' : t.status === 'failed' ? 'failed' : 'done';
      /* [v162] 标题带上「项目名之外的进度信息」：失败时也显示 (done/total)，
         便于一眼看出「10 张里失败 3 张」，而不是只有一个「失败」。
         retryable：有失败项即可重试（后端支持只补跑失败项，不重复扣费）。
         🔴 [v162e-6] 修 bug：原先要求 status==='failed'（整任务失败）才给重试按钮，
            但批量场景下个别图失败时任务往往还是 running（别的图在跑）→ 按钮不出现，
            用户只能等整批结束或整批重跑（多花钱）。用户明确要求「批量生成任务的
            一些子任务失败了，要针对子任务进行重试」——入口改为「只要 failed>0」。
         [v162e-5] 树形化：带 children（每张图明细）+ expandable（>1 张才值得展开）。 */
      /* [v162e-7] 过滤后端内部哨兵：后端用 error 列存 `\u0001paid` 标记「已真扣费」，
         成功终态已修（会清空），但历史数据可能残留 U+0001 → 前端渲染成乱码
         （用户实测看到 "sonpaid"）。这里兜底：含控制字符/哨兵的 error 一律视为无错误。 */
      const cleanErr = (s?: string): string | undefined => {
        if (!s) return undefined;
        if (s.startsWith('\u0001') || /paid$/.test(s)) return undefined;
        const t = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
        return t || undefined;
      };
      const children: TaskChild[] = (t.children ?? []).map((c) => ({
        id: c.id, kind: c.kind ?? '', name: c.name ?? '',
        status: c.status ?? 'pending', error: cleanErr(c.error),
      }));
      list.push({
        id: `asset-${t.id}`, type: 'asset',
        /* [v174-需求7] 提示词提取阶段单独显示 —— 让「先建资产 → 再提取提示词 → 再出图」
           这三步在任务列表里对用户可见（也为 0 分进度条给出解释）。
           [v230] 造型反推走独立标题（子项 = 服饰/发型/鞋子 三个类目，不是资产生成）。 */
        title: isReverseLook
          ? `造型反推（${done}/${total}${t.status === 'failed' ? ` · 失败${t.failed}` : ''}）`
          : t.status === 'enriching'
            ? `资产生成 · 提示词提取中（${total} 项）`
            : `资产生成（${done}/${total}${t.status === 'failed' ? ` · 失败${t.failed}` : ''}）`,
        status, progress, startedAt: t.createdAt || t.updatedAt || '', updatedAt: t.updatedAt || t.createdAt,
        projectId: t.projectId, projectName: t.projectName || undefined, error: t.error || undefined,
        retryable: Number(t.failed) > 0,
        failedCount: Number(t.failed) || 0,
        isReverseLook,
        children, expandable: children.length > 1,
        /* [v188] 同族修复（顺手，非本次两个需求之一）：「已取消 ≠ 已完成」。
           后端取消资产任务落 `status='canceled'`，而上面的三元只认 running/failed，
           其余一律兜底成 **done** → 卡片显示绿色「已完成」而进度 0%（实测
           `16fed76a` total=5 done=0 error='用户取消'，「资产生成（0/5）已完成」，用户 2026-10-16 10:22 自己取消的）。
           与 script 任务口径对齐（[V12]）：标记 cancelled → 文案「已取消」，
           分组仍归 done（不再占「进行中」），移除按钮行为不变。 */
        cancelled: t.status === 'canceled' || t.status === 'cancelled',
      });
    }
  } else if (assetRes.status === 429 || assetRes.status === 503) rateLimited = true;

  if (videoRes.ok) {
    for (const t of videoRes.value.tasks) {
      const status: TaskStatus = t.status === 'generating' || t.status === 'pending' ? 'running' : t.status === 'failed' ? 'failed' : 'done';
      /* [v58c-问题2] 开始时间取后端 video_started_at（任务提交时刻）；为空（旧数据）则留空，
         前端据此隐藏「开始时间/总耗时」——绝不再回退 shots.created_at（会显示成几十分钟） */
      /* [v162] 任务颗粒度：标题从「SB03」升级为「E01·SC02·SB03（3 个镜头）」，
         让用户能确定是哪一个分镜；并带 episodeId/sceneId 供点击跳转。
         无集/幕号（旧数据）时退化为原来的「SBnn」形态，不显示占位符。 */
      const loc = (t.episodeNo || t.sceneNo)
        ? `E${String(t.episodeNo ?? 1).padStart(2, '0')}·SC${String(t.sceneNo ?? 1).padStart(2, '0')}·`
        : '';
      const lensPart = Number(t.lensCount) > 0 ? `（${t.lensCount} 个镜头）` : '';
      list.push({
        id: `video-${t.id}`, type: 'video',
        title: `${loc}SB${String(t.shotNo ?? 0).padStart(2, '0')}${lensPart} ${t.title || '视频生成'}`,
        status, progress: Math.round(Number(t.progress) || 0),
        startedAt: t.startedAt || '', updatedAt: t.updatedAt,
        projectId: t.projectId, shotId: t.id,
        error: t.error || undefined,
        episodeNo: t.episodeNo ?? null, sceneNo: t.sceneNo ?? null, lensCount: t.lensCount ?? null,
      });
    }
  } else if (videoRes.status === 429 || videoRes.status === 503) rateLimited = true;

  if (scriptRes.ok) {
    for (const t of scriptRes.value.tasks) {
      /* [v164] 已取消的拆解任务不再进列表（用户原话：「取消之后要删掉这个任务」）。
         判断要**先于** isReverseTask 计算，故这里就地判 model_name。
         ⚠️ 不能只靠内存 Set：刷新/重登后历史 suspended 会复活（实测踩到）→ 直接按状态过滤。 */
      const isReverse = (t.modelName || '').trim() === 'video-reverse';
      if (isReverse && (t.status || '') === HIDDEN_REVERSE_STATUS) {
        continue;
      }
      const total = Number(t.total) || 0;
      const done = Number(t.done) || 0;
      const progress = total > 0 ? Math.round((done / total) * 100) : t.status === 'done' ? 100 : 0;
      const status: TaskStatus = t.status === 'running' ? 'running' : t.status === 'failed' ? 'failed' : 'done';
      /* [V12] 用户取消：后端把 script_tasks.status 落成 suspended（不是 done/failed——
         任务既没成功也没出错）。分组上仍归 done（不能继续占「进行中」），
         但标记 cancelled 让卡片显示「已取消」而不是「已完成」。 */
      const cancelled = (t.status || '') === 'suspended';
      /* [v58c-问题1] 标题用 taskLabel（剧本生成 / 分镜生成…）；旧数据无 label 时按 model_name 兜底推断，
         不再一律写死「剧本生成」 */
      const label = (t.taskLabel || '').trim()
        || (/^分镜/.test((t.modelName || '').trim()) ? t.modelName.trim() : '剧本生成');
      /* [V9] 子任务（「分镜镜头生成」，parentId 指向「分镜生成」）：
         它是分镜生成成功后**自动登记**的后台任务——分镜脚本已 done，但每个分镜的镜头
         还要逐个调 LLM（实测单次 200~600s），过去这段完全没有任务提示，
         用户看到「分镜生成已完成」却发现没镜头，会以为功能坏了。
         现作为独立条目展示（标题已明确为「分镜镜头生成」），并带上 parentId 供 UI 分组。 */
      const parentId = (t.parentId || '').trim() || undefined;
      /* [v164] 视频拆解任务：后端用 model_name="video-reverse" 打标（不按中文标题匹配）。
         它复用 script 类型的显示/取消基础设施，但点击行为是「回到拆解确认弹窗」。 */
      const isReverseTask = (t.modelName || '').trim() === 'video-reverse';
      /* [V10] 归属一键流程：补流程状态/阶段，任务中心按流程折叠并显示暂停/继续 */
      const pipelineId = (t.pipelineId || '').trim() || undefined;
      const pl = pipelineId ? pipelineById.get(pipelineId) : undefined;
      list.push({
        id: `script-${t.id}`, type: 'script', title: label, status, progress,
        startedAt: t.createdAt || t.updatedAt, updatedAt: t.updatedAt,
        projectId: t.projectId ?? undefined, error: t.error || undefined,
        parentId,
        /* [v184] 子任务行要显示「3/10」这种阶段进度，原始 done/total 必须带上（progress 是百分比） */
        progressDone: done,
        progressTotal: total,
        /* 后端 currentStep 如实透传（如「镜头生成中」/「完成」），任务卡可据此显示细节 */
        step: (t.currentStep || '').trim() || undefined,
        pipelineId,
        pipelineStatus: pl?.status,
        pipelineStage: pl?.stage,
        /* [V11-③] 带上阶段进度，暂停时流程头可显示「已停在 分镜镜头生成 1/2」 */
        pipelineStageDone: pl?.stageDone,
        pipelineStageTotal: pl?.stageTotal,
        /* [V12] 用户取消标记（后端 status=suspended）→ 卡片显示「已取消」而非「已完成」 */
        cancelled,
        /* [v164] 拆解任务标记：卡片点击回到「拆解确认弹窗」（而不是跳剧本/分镜页） */
        isReverseTask,
        reverseTaskId: isReverseTask ? t.id : undefined,
        /* [v165-优化点2] 已自动落库 → 卡片文案改「点击查看已导入的内容」类口径，
           不再提示「确认导入」（用户已无需确认，见 TaskItem.reverseImported 注释）。 */
        reverseImported: isReverseTask && (t.status || '') === 'committed',
        /* [v162] 失败脚本/分镜任务可重试：后端无「原任务重试」接口，
           但生成剧本 / 生成分镜都可从界面重新发起，卡片给「重试」=
           跳转/触达对应生成入口（由 TaskCenter 按 type 决定行为）
           [v169] 🔴 例外：**视频拆解**任务有真正的「原任务重试」接口
           （POST /video-reverse/retry/{taskId}，复用同一 taskId 重跑），
           故它失败时 retryable=true，由 retryReverseTask 处理而不是跳转。
           这与普通 script 任务的「重试」语义**不同**，TaskCenter 里按 isReverseTask 分流。 */
        retryable: status === 'failed' && !pipelineId,
        /* [v194] 失败集号 + 可重试标记（剧本生成）。
           入口条件（四个同时成立，少一个都会出现「点了没反应」或「点了报错」）：
             ① 后端有失败集号 → 失败在按集循环内，具备「只补跑这几集」的前提；
             ② status==='failed' → 只有失败态才谈重试（running 的失败集由自动重试覆盖）；
             ③ 非拆解任务 → 拆解走 retryReverseTask（另一套语义），不能混用入口；
             ④ 非子任务 → 重试是**父卡**上的动作，子任务行只读展示（折叠在父卡下）。
           为什么不复用 retryable：retryable 是「是否失败」的通用标记，
           拆解/资产/剧本三类重试的**前置条件各不相同**，混用会让不相干的任务冒出按钮。 */
        failedEpisodes: (t.failedEpisodes ?? []).filter((n) => Number.isFinite(n)),
        canRetryScript: status === 'failed' && !pipelineId && !isReverseTask && !parentId
          && (t.failedEpisodes ?? []).length > 0,
      });
    }
  } else if (scriptRes.status === 429 || scriptRes.status === 503) rateLimited = true;

  /* [v239] 口播提示词任务 → 任务卡。
     id 用 `narration-<taskId>`（与乐观插入同一个 key）→ 下一轮覆盖而不是新增。
     · progress 恒 0：这条链路后端没有百分比，卡片对 narration 类型**不渲染进度行**；
     · step 用后端 currentStep 原文（如「正在生成提示词（doubao… · 参考图 2 张）…」）；
     · projectId 非空 = 已落库，卡片可点击跳到该项目。 */
  if (narrationRes.ok) {
    for (const t of narrationRes.value.tasks) {
      const status: TaskStatus = t.status === 'running' ? 'running' : t.status === 'failed' ? 'failed' : 'done';
      list.push({
        id: `narration-${t.id}`,
        type: 'narration',
        title: narrationTaskTitle(t.segmentSeconds),
        status,
        progress: status === 'done' ? 100 : 0,
        startedAt: t.createdAt || t.updatedAt || '',
        updatedAt: t.updatedAt || t.createdAt,
        projectId: t.projectId || undefined,
        step: (t.currentStep || '').trim() || undefined,
        progressDone: t.fragmentCount || 0,
        progressTotal: 0,
        error: t.error || undefined,
        /* [v239] 用户取消（后端 status=canceled）：归 done 分组，但文案显示「已取消」
           —— 与 [V12] 分镜/资产的口径一致，不能显示成「已完成」。 */
        cancelled: t.status === 'canceled',
      });
    }
  } else if (narrationRes.status === 429 || narrationRes.status === 503) rateLimited = true;

  /* [v296] 数字人口播任务 → 任务卡。
     用户要求：「点口播生成直接关掉弹窗，在右边侧边栏建个任务，等视频生成之后再弹窗打开」。
     所以这条链路的结果**只能靠任务栏承载**，卡片信息必须够用：
       · status 用四个中间态合并成 running（卡片据此显示进行中/转圈）；
       · step 用后端 currentStep 原文（排队中 / 合成语音中 / 创建数字人形象中 / 生成视频中）；
       · progress 按 DH_STAGE_PROGRESS 给粗刻度，让进度条真的会动。
     id 用 `dh-<uuid>`，与乐观插入同一个 key → 下一轮原地覆盖而不是新增两条。 */
  if (dhRes.ok) {
    for (const t of dhRes.value.items) {
      const raw = (t.status || '').trim();
      const status: TaskStatus = DH_RUNNING.has(raw) ? 'running' : raw === 'failed' ? 'failed' : 'done';
      list.push({
        id: `dh-${t.id}`,
        type: 'digitalHuman',
        title: digitalHumanTaskTitle(),
        status,
        progress: DH_STAGE_PROGRESS[raw] ?? (status === 'done' ? 100 : 0),
        /* [v296] updatedAt 由后端 v296 起返回（任务卡的「总耗时」靠它）。
           后端老版本没这个字段时退回 createdAt —— 宁可显示 0s，也不能是空串（排序会乱）。 */
        startedAt: t.createdAt || '',
        updatedAt: t.updatedAt || t.createdAt || '',
        /* step 只在**运行中**传：后端终态的 currentStep 是「已完成 / 已失败」，
           与卡片上的状态文案完全重复，会渲染成「已完成 已完成」（实测看到）。
           第 2 行的状态本身已经说明终态，step 只在「走到哪一步」时才有信息量。 */
        step: status === 'running' ? ((t.currentStep || '').trim() || undefined) : undefined,
        error: t.error || undefined,
        /* 用户取消（后端 status=cancelled）：归 done 分组，但文案要显示「已取消」 */
        cancelled: raw === 'cancelled',
        digitalHumanTaskId: t.id,
      });
    }
  } else if (dhRes.status === 429 || dhRes.status === 503) rateLimited = true;

  /* v49(问题2): 按任务开始时间倒序（谁后生成谁在前）；无开始时间的按 updatedAt 兜底
     [v146-P0] 详见 sortDescByStart：原字符串比较被 `yyyy/M/d` 非零填充格式坑死 */
  list.sort(sortDescByStart);

  if (rateLimited) {
    backoff = Math.min(MAX_BACKOFF, backoff * 2);
    const now = Date.now();
    if (now - warnedAt > 30_000) {
      warnedAt = now;
      toast.error('服务繁忙，任务进度将在稍后自动刷新');
    }
  } else {
    backoff = BASE_INTERVAL;
  }
  /* v47(任务2): 过滤用户已手动删除的任务 id（X 号点击持久隐藏） */
  const visibleList = list.filter((it) => !hiddenIds.includes(it.id));
  /* ===== [v184] 父子任务折叠（五阶段工作流） =====
     背景（用户原话：「为什么这个任务列表很错乱」）：五阶段一次提交会产生
     1 张父卡（剧本生成（五阶段））+ 5 张子卡（剧本·脑洞重构/·故事大纲/·分集规划/·单集初稿/·剧本精修），
     后端 parentId 早就写对了，但任务中心**从来只按 pipelineId 分组、没做 parentId 折叠**，
     于是 6 张卡平铺在一起、标题各不相同，看起来像 6 个互不相关的任务 → 体感「错乱」。
     这里把「父任务在本列表内」的子条目折叠进父项的 subTasks，不再单独占位。

     🔴 踩过的坑（第一版折叠没生效，实测量到「展开 102 个子任务」的箭头）：
        `TaskItem.id` 是**带类型前缀**的（`script-<uuid>` / `asset-<uuid>` / `video-<uuid>`，见各处 push），
        而 `parentId` 直接来自后端、是**裸 uuid**。
        于是 `idSet.has(it.parentId)` 恒为 false → 所有子任务都判成「父任务不在列表」→ 一个都没折叠。
        修法：比较前把 parentId **补齐成带前缀的 id 形态**（`script-` 前缀是等价的，故统一加）。
        判据必须是「归一化后相等」，不能拿字符串直接比。

     边界处理：
       ① 父任务不在本列表（被截断/被隐藏）→ **不折叠**，子任务照常平铺（否则子任务会凭空消失）；
       ② 只折叠一层（子任务自身的 subTasks 不再展开），避免异常数据造成递归；
       ③ 折叠后 `folded=true` 的条目不出现在 running/done/failed 分组里，
          因此「进行中」计数天然不重复计子任务（避免进度条与 inProgress 对不上）。 */
  const normId = (raw: string) => (raw.includes('-') && !raw.startsWith('script-') ? `script-${raw}` : raw);
  const idSet = new Set(visibleList.map((it) => it.id));
  const subMap = new Map<string, TaskItem[]>();
  for (const it of visibleList) {
    const pid = it.parentId;
    if (!pid) continue;
    const parentKey = normId(pid);
    if (!idSet.has(parentKey)) continue;
    const arr = subMap.get(parentKey);
    if (arr) arr.push(it);
    else subMap.set(parentKey, [it]);
  }
  if (subMap.size === 0) return visibleList;
  return visibleList.map((it) => {
    if (subMap.has(it.id)) {
      /* 父项：挂上子任务（按开始时间升序 = 阶段执行顺序，与后端 sort_no 一致） */
      const subs = subMap.get(it.id)!.slice().sort((a, b) => toTime(a.startedAt) - toTime(b.startedAt));
      /* [v188] 父卡状态受子任务约束（用户原话：「子任务没完成的话，外面的分镜生成（单集）
         这个任务就不能算完成」） */
      return withSubConstrainedStatus({ ...it, subTasks: subs, hasSubTasks: true }, subs);
    }
    return it.parentId && idSet.has(normId(it.parentId)) ? { ...it, folded: true } : it;
  });
};

/* ===== [v188] 父任务完成态受子任务约束 =====
   用户原话（2026-10-16）：「分镜生成的时候，里面的子任务自动展开，并且子任务没完成的话，
   外面的分镜生成（单集）这个任务就不能算完成」。
   背景：分镜生成成功后会自动登记一条子任务「分镜镜头生成」（parentId 指向它），
   但父行自己早已落成 done —— 实测 `438c163d 分镜生成（单集） done 5/5` +
   子 `3fe92302 分镜镜头生成 failed 0/5（服务重启导致任务中断，请重新发起）`，
   任务中心却显示绿色「已完成」→ 用户以为整条链路跑通了，点进去发现镜头一张都没有。
   口径：**父卡代表整条链路**，只要还有子任务没跑完，父卡就不能显示完成态：
     · 有子任务 running → 父卡 running，进度改用该子任务（避免「进度 100% + 进行中」自相矛盾）
     · 否则有 failed   → 父卡 failed，并把子任务的失败原因带上（点卡片就能看到为什么失败）
     · 子任务全 done    → 保持 done
     · 子任务全被取消    → 父卡标记 cancelled（沿用 [V12]「已取消 ≠ 已完成」口径）
   ⚠️ 三条边界（改动前请先看）：
     ① 只在**父行自身为 done 且未被用户取消**时才改。父行 running/failed 本就是真实态，
        覆盖它会把「自己没跑完」与「后续步骤没跑完」混为一谈；
        父行 cancelled（后端 suspended）必须继续显示「已取消」，否则
        「用户主动取消 → 子任务随之 interrupted」会被误报成「失败」。
     ② 只在子任务**确实被折叠进本卡**时才改（本函数只在该分支调用）→ 子任务被截断/被隐藏时
        父卡状态不动，不会出现「看不到子任务却显示失败」的悬空状态。
     ③ 不改后端：父行 done 是后端事实（那一步确实做完了），
        「整条链路是否完成」属展示层聚合 → 在 buildItems 折叠处派生，零 DDL、零接口改动。 */
const withSubConstrainedStatus = (parent: TaskItem, subs: TaskItem[]): TaskItem => {
  if (parent.status !== 'done' || parent.cancelled) return parent;
  const unfinished = subs.filter((s) => !s.cancelled && s.status !== 'done');
  if (unfinished.length === 0) {
    /* 子任务全部收束（done 或 cancelled）：全被取消时父卡也显示「已取消」，与子行口径一致 */
    return subs.length > 0 && subs.every((s) => s.cancelled) ? { ...parent, cancelled: true } : parent;
  }
  /* ⚠️ step 一律清空：父卡自己的 step 是「完成」（那一步真的做完了），
     与派生出来的「进行中/失败」并排就是自相矛盾；改成子任务标题又会在窄侧栏里
     被截断成「· …」（实测截图），而子任务行就在卡片正下方、本来就带着阶段与 n/N。
     故这里主动隐藏 step，只保留状态 + 进度两个不冲突的信息。 */
  const running = unfinished.find((s) => s.status === 'running');
  if (running) {
    return {
      ...parent,
      status: 'running' as const,
      progress: running.progress,
      progressDone: running.progressDone,
      progressTotal: running.progressTotal,
      step: undefined,
    };
  }
  const failed = unfinished.find((s) => s.status === 'failed') ?? unfinished[0];
  return {
    ...parent,
    status: 'failed' as const,
    progress: failed.progress,
    error: failed.error || parent.error,
    step: undefined,
  };
};

const tick = async () => {
  if (busy || !visible) return;
  busy = true;
  try {
    const prevItems = state.items;
    const items = await buildItems();
    const inProgress = items.filter((i) => i.status === 'running').length;
    state = { items, loading: false, inProgress };
    listeners.forEach((l) => l());
    /* [v46 优化] 任务完成提醒 + 页面自动刷新信号：
       running -> done/failed 的瞬时变化，toast 通知 + 派发 yingju:task-change 事件，
       各页面（分镜/资产/剧本）监听事件并刷新自身数据 */
    const changed = items.filter((it) => {
      const p = prevItems.find((x) => x.id === it.id);
      return p && p.status === 'running' && (it.status === 'done' || it.status === 'failed');
    });
    for (const c of changed) {
      /* [v296] 🔴 数字人口播**不弹 toast**：
         这条链路的完成反馈是「弹窗自动重新打开 + 播放器直接给到」，任务栏卡片也会同步变绿。
         再弹一个 toast 就是同一件事通知三遍，而且用户硬性要求不要 toast 式反馈
         （原话：「不要有这些傻逼弹窗」）。事件照常派发，不影响的页面刷新逻辑。 */
      if (c.type !== 'digitalHuman') {
        if (c.status === 'done') {
          toast.success(`「${c.title}」已完成`, { id: c.id });
        } else {
          toast.error(`「${c.title}」执行失败`, { id: c.id });
        }
      }
      try {
        window.dispatchEvent(new CustomEvent('yingju:task-change', {
          detail: { id: c.id, type: c.type, status: c.status, title: c.title, projectId: c.projectId },
        }));
      } catch { /* 事件派发失败忽略 */ }
    }
    /* [v46 优化] 有 running 任务时缩短轮询间隔到 5s（默认 15s），
     * 让 LLM 跑完后 15s 内的状态变化能更快反映到任务列表（典型场景：剧本/分镜/视频生成后状态切换） */
    if (inProgress > 0) {
      backoff = ACTIVE_INTERVAL;
    } else if (backoff === ACTIVE_INTERVAL) {
      backoff = BASE_INTERVAL;
    }
    /* [v62-问题2] 手动刷新完成反馈：
       - 保证 loading 图标至少转 MIN_REFRESH_MS，避免一闪而过；
       - 数据有变化弹「已刷新」，无变化弹「已是最新」 */
    if (manualRefresh) {
      manualRefresh = false;
      const wait = Math.max(0, MIN_REFRESH_MS - (Date.now() - refreshStart));
      const n = changedCount(prevItems, items);
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      if (n > 0) {
        toast.success(`已刷新，${n} 项任务状态有更新`, { id: 'yingju:refresh' });
      } else {
        toast('已是最新', { id: 'yingju:refresh' });
      }
    }
  } catch {
    /* 忽略，保留下次 */
    if (manualRefresh) {
      manualRefresh = false;
      toast.error('刷新失败，请稍后重试', { id: 'yingju:refresh' });
    }
  } finally {
    busy = false;
    /* v49(问题3): 刷新期间若用户又点了刷新，busy 释放后立即再拉一次 */
    if (refreshQueued) {
      refreshQueued = false;
      state = { ...state, loading: true };
      listeners.forEach((l) => l());
      void tick();
      return;
    }
    schedule();
  }
};

const schedule = () => {
  if (timer) clearTimeout(timer);
  if (subscribers === 0 || !visible) return;
  timer = setTimeout(() => { void tick(); }, backoff);
};

const start = () => {
  subscribers += 1;
  if (subscribers === 1) {
    void tick(); /* 立即拉一次 */
  }
};

const stop = () => {
  subscribers = Math.max(0, subscribers - 1);
  if (subscribers === 0 && timer) {
    clearTimeout(timer);
    timer = null;
  }
};

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    const nowVisible = document.visibilityState !== 'hidden';
    if (nowVisible === visible) return;
    visible = nowVisible;
    if (nowVisible) {
      backoff = BASE_INTERVAL;
      void tick();
    } else if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  });
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  start();
  return () => {
    listeners.delete(listener);
    stop();
  };
};

const getSnapshot = () => state;

/* v49(问题3): 手动刷新——立即进入 loading（图标旋转），busy 时排队重试而非静默丢弃
   v62(问题2): 刷新反馈优化——
   1) loading 至少保持 MIN_REFRESH_MS，避免本地接口太快导致图标一闪而过、用户"感觉没刷新"；
   2) 刷新完成后按数据是否变化弹 toast：有变化「已刷新」，无变化「已是最新」 */
let refreshQueued = false;
let manualRefresh = false;
let refreshStart = 0;
const MIN_REFRESH_MS = 600;

const changedCount = (prev: TaskItem[], next: TaskItem[]) => {
  let n = 0;
  const key = (i: TaskItem) => `${i.id}:${i.status}:${i.progress}:${i.error ?? ''}`;
  const prevKeys = new Set(prev.map(key));
  for (const it of next) {
    if (!prevKeys.has(key(it))) n++;
    prevKeys.delete(key(it));
  }
  return n;
};

export const refreshTasks = () => {
  backoff = BASE_INTERVAL;
  if (busy) {
    refreshQueued = true;
    return;
  }
  manualRefresh = true;
  refreshStart = Date.now();
  state = { ...state, loading: true };
  listeners.forEach((l) => l());
  void tick();
};

/* [v73o] 提交任务后立即强制刷新（不等当前轮询/不排队）：
   与 refreshTasks 的差异——绕过 busy 检查，直接清空进行中的轮询并立刻重拉；
   返回 Promise 供调用方 await（生成完成后马上让右侧任务列表出现新任务）。
   注意：若此刻 tick 正在跑，会等它结束后再拉一次，保证拿到最新数据。
   [v239] 新增 silent：为 true 时**不弹**「已刷新/已是最新」的 toast，也不做最小转圈时长。
     为什么需要：提交口播任务后要立刻同步真实状态，但用户硬性否决一切反馈弹窗
     （「提交成功还弹个已刷新」纯属噪音）。默认 false = 既有调用点行为完全不变。 */
let forceRefreshPending = false;
export const refreshTasksNow = (silent = false): Promise<void> => {
  backoff = BASE_INTERVAL;
  return new Promise<void>((resolve) => {
    const doRefresh = (): void => {
      manualRefresh = !silent;
      refreshStart = Date.now();
      state = { ...state, loading: true };
      listeners.forEach((l) => l());
      tick().then(() => resolve());
    };
    if (busy) {
      /* 正在轮询：标记排一次，让 finally 里的 refreshQueued 分支再拉，并等它完成 */
      forceRefreshPending = true;
      const waitForDone = () => {
        if (!busy) {
          forceRefreshPending = false;
          doRefresh();
        } else {
          setTimeout(waitForDone, 50);
        }
      };
      waitForDone();
    } else {
      doRefresh();
    }
  });
};

/* [v162e-5] 乐观插入：批量资产生成提交成功后**立刻**把任务树插进列表（毫秒级出现）。

背景（用户反馈）：
  「点击开始自动生成的时候弹窗立刻关闭，然后任务列表要立刻加上，要毫秒级响应」
  —— 弹窗立即关闭是 v162 定的交互（进度交给任务列表承载）；问题在于任务**没有立刻出现**：
  原先只调 refreshTasksNow()，而那要等一个完整的 HTTP 往返（列表接口 + 项目名 + 子项查询），
  且若此刻 tick 正在跑还要排队等它结束 → 实测几百毫秒到数秒，用户以为没提交成功。

做法：
  ① 本地**同步**插入一条 optimistic 条目（含提交时已知的候选清单 → 树的第一层子项立刻可展开）；
     用后端返回的真实 taskId 组 id（`asset-<taskId>`），所以下一轮轮询回来时是**同一个 key**，
     直接原地覆盖，不会出现「插一条又冒一条」的重复。
  ② 立刻 render（listeners 通知），用户零等待看到「资产生成（0/6）」+ 可展开的子项。
  ③ 再异步 refreshTasksNow() 拉真实数据（拿到每张图的真实状态）——失败也不影响已插入的条目。

乐观 id 与后端口径一致（asset-<taskId>），是"同一个 key 原地升级"而不是新增，这是不重复的关键。
*/
export const insertOptimisticAssetTask = (opts: {
  taskId: string;
  total: number;
  projectId?: string;
  projectName?: string;
  createdAt?: string;
  children: { kind: string; name: string }[];
  /* [v230] 自定义标题 + 反推标记：造型反推复用本函数（同一条任务基础设施），
     但标题要是「造型反推（0/3）」而不是「资产生成（0/3）」。
     ⚠️ 标题必须与后端轮询回来的口径**逐字一致**（见 buildItems 里 isReverseLook 分支），
        否则「乐观插入 → 真实数据」这一跳会肉眼可见地跳文案。 */
  title?: string;
  isReverseLook?: boolean;
}): void => {
  const id = `asset-${opts.taskId}`;
  if (state.items.some((it) => it.id === id)) return;   /* 已存在（轮询抢先）则不重复插 */
  const startedAt = opts.createdAt || new Date().toISOString();
  const item: TaskItem = {
    id,
    type: 'asset',
    title: opts.title || `资产生成（0/${opts.total}）`,
    status: 'running',
    progress: 0,
    startedAt,
    updatedAt: startedAt,
    projectId: opts.projectId,
    projectName: opts.projectName,
    optimistic: true,
    isReverseLook: opts.isReverseLook,
    expandable: opts.children.length > 1,
    children: opts.children.map((c, i) => ({
      /* 乐观子项 id：后端明细 id 未知，先用序号占位；轮询覆盖后换成真实 id。
         因为整条父项会被覆盖，子项 id 只用于 React key，占位无副作用。 */
      id: `optimistic-${opts.taskId}-${i}`,
      kind: c.kind, name: c.name, status: 'pending',
    })),
  };
  /* 插到最前面（用户刚提交的必然最新），并同步 inProgress */
  state = { items: [item, ...state.items], loading: false, inProgress: state.inProgress + 1 };
  listeners.forEach((l) => l());
};

/* [v191] 乐观插入：**剧本生成**任务提交成功后立刻出现在任务中心（毫秒级）。

背景（用户反馈）：
  「生成剧本点击自动生成按钮，任务没有立刻出现在右边的任务列表，要刷新才出现，
   要求直接出现在任务列表」。
  根因：`useScriptGeneration.start()` 里 `await api.createScriptTask(...)` 已经把任务行落库了，
  但**没有任何代码去踢任务中心** —— 只能等它自己那轮 15s（有 running 时 5s）的定时轮询，
  于是用户看到「提交完了列表里什么都没有」，必须手动刷新。与 v162e-5 资产那条完全同族。

做法（与 insertOptimisticAssetTask 一致，用户当时明确要求「要毫秒级响应」）：
  ① 本地**同步**插一条（0ms 可见），id 用后端真实 taskId 组 `script-<taskId>` ——
     与 listScriptTasks 的 push 口径一致，所以下一轮轮询回来是**同一个 key 原地覆盖**，
     不会「插一条又冒一条」。
  ② 立刻 render（listeners 通知）。
  ③ 调用方再 `void refreshTasksNow()` 拉真实数据（标题/进度/五阶段子任务）。

⚠️ 字段要与 listScriptTasks 的产出对齐，否则覆盖瞬间会出现文案跳变：
   · 标题：前端建行时传的就是 `剧本生成`，且后端 `submitAsync` 对**已存在**的 taskId 只做 patch
     （`isNew=false`，不重写 taskLabel）→ 真实标题恒为「剧本生成」，此处一致。
   · step：`createScriptTask` 建行写的就是 `LLM 生成中`（后续受理/上报会很快覆盖它）→ 默认用它，
     让「乐观条目 → 真实数据」这一跳的文案不抖动。
   · progress：后端按 `round(done/total*100)`，新建行 done=0 → 0。 */
export const insertOptimisticScriptTask = (opts: {
  taskId: string;
  total: number;
  projectId?: string;
  title?: string;
  step?: string;
  createdAt?: string;
}): void => {
  const id = `script-${opts.taskId}`;
  if (state.items.some((it) => it.id === id)) return;   /* 已存在（轮询抢先）则不重复插 */
  const startedAt = opts.createdAt || new Date().toISOString();
  const total = Math.max(0, opts.total);
  const item: TaskItem = {
    id,
    type: 'script',
    title: opts.title || '剧本生成',
    status: 'running',
    progress: 0,
    startedAt,
    updatedAt: startedAt,
    projectId: opts.projectId,
    step: opts.step || 'LLM 生成中',
    /* 卡片/子任务行显示进度用的原始值（progress 是百分比，这里给 n/N 的口径） */
    progressDone: 0,
    progressTotal: total,
    /* 本地已插、还没从列表接口回过执 → 卡片短暂显示「提交中…」，下一轮轮询按 id 覆盖后自动消失 */
    optimistic: true,
  };
  state = { items: [item, ...state.items], loading: false, inProgress: state.inProgress + 1 };
  listeners.forEach((l) => l());
};

/* [v239] 乐观插入：**口播提示词**任务提交成功后立刻出现在任务中心（毫秒级）。
 *
 * 用户原话：「点击生成提示词之后，右侧任务栏立马出现任务」。
 * 与 v162e-5（资产）/ v191（剧本）同族：只调 refreshTasksNow 要等一个完整 HTTP 往返，
 * 且此刻若 tick 正在跑还要排队 → 用户看到「点了没反应」，就以为没提交上。
 *
 * 做法：
 *   ① 本地**同步**插一条（0ms 可见），id 用后端真实 taskId 组 `narration-<id>`
 *      —— 与 buildItems 里 narration 分支的 push 口径一致，下一轮轮询原地覆盖；
 *   ② 立刻 render；
 *   ③ 调用方再 `void refreshTasksNow(true)` 静默拉真实数据（不弹 toast）。
 *
 * ⚠️ step 默认写「准备中…」，与后端 submit() 落库时写的 currentStep **逐字一致**，
 *    这样「乐观条目 → 真实数据」这一跳不会闪文案。 */
export const insertOptimisticNarrationTask = (opts: {
  taskId: string;
  segmentSeconds: number;
  startedAt?: string;
}): void => {
  const id = `narration-${opts.taskId}`;
  if (state.items.some((it) => it.id === id)) return;   /* 已存在（轮询抢先）则不重复插 */
  const startedAt = opts.startedAt || new Date().toISOString();
  const item: TaskItem = {
    id,
    type: 'narration',
    title: narrationTaskTitle(opts.segmentSeconds),
    status: 'running',
    progress: 0,
    startedAt,
    updatedAt: startedAt,
    step: '准备中…',
    optimistic: true,
  };
  state = { items: [item, ...state.items], loading: false, inProgress: state.inProgress + 1 };
  listeners.forEach((l) => l());
};

/* [v296] 乐观插入：**数字人口播**提交成功后立刻出现在任务栏（毫秒级）。
 *
 * 为什么必须有：这条链路的交互是「点生成 → 弹窗立刻关闭 → 进度交给右侧任务栏」。
 * 弹窗关掉之后，用户唯一的反馈来源就是任务栏 —— 哪怕晚 300ms 出现，
 * 体感也是「点了什么都没发生，弹窗还自己关了」。所以先本地同步插，再静默拉真数据。
 *
 * 口径与 insertOptimisticNarrationTask 完全一致：id 用 `dh-<taskId>`，
 * 与 buildItems 的 dh 分支同一个 key → 下一轮轮询原地覆盖，不会出现两条。
 * ⚠️ step 文案与后端 submit() 落库时的 currentStep（「排队中」）逐字一致，避免覆盖瞬间跳文案。
 */
export const insertOptimisticDigitalHumanTask = (opts: {
  taskId: string;
  startedAt?: string;
}): void => {
  const id = `dh-${opts.taskId}`;
  if (state.items.some((it) => it.id === id)) return;   /* 已存在（轮询抢先）则不重复插 */
  const startedAt = opts.startedAt || new Date().toISOString();
  const item: TaskItem = {
    id,
    type: 'digitalHuman',
    title: digitalHumanTaskTitle(),
    status: 'running',
    progress: DH_STAGE_PROGRESS.pending,
    startedAt,
    updatedAt: startedAt,
    step: '排队中',
    digitalHumanTaskId: opts.taskId,
    optimistic: true,
  };
  state = { items: [item, ...state.items], loading: false, inProgress: state.inProgress + 1 };
  listeners.forEach((l) => l());
};

/* [v164] 任务条的「插入 / 更新 / 移除」通用入口。
   为什么需要：视频拆解任务改由前端预生成 id 并乐观插入，之后还要随轮询更新进度、
   取消/失败时移除。若把这三件事分散在各个组件里自己拼 state，很容易与轮询回来的
   真实数据打架（同 id 出现两条）。统一收敛成本函数，按 id 覆盖式 upsert，
   语义与 insertOptimisticAssetTask 一致（"同一个 key 原地升级"而不是新增）。 */
export const upsertTaskItem = (item: TaskItem): void => {
  const idx = state.items.findIndex((it) => it.id === item.id);
  if (idx >= 0) {
    const next = state.items.slice();
    next[idx] = item;
    /* inProgress 按 upsert 前后的 running 差量修正，避免"插进去又移除"把计数算错 */
    const wasRunning = state.items[idx].status === 'running';
    const isRunning = item.status === 'running';
    state = {
      ...state,
      items: next,
      inProgress: Math.max(0, state.inProgress + (isRunning ? 1 : 0) - (wasRunning ? 1 : 0)),
    };
  } else {
    state = {
      items: [item, ...state.items],
      loading: false,
      inProgress: state.inProgress + (item.status === 'running' ? 1 : 0),
    };
  }
  listeners.forEach((l) => l());
};

export const removeTaskItem = (id: string): void => {
  const hit = state.items.find((it) => it.id === id);
  if (!hit) return;
  state = {
    ...state,
    items: state.items.filter((it) => it.id !== id),
    inProgress: Math.max(0, state.inProgress - (hit.status === 'running' ? 1 : 0)),
  };
  listeners.forEach((l) => l());
};

/* v47(任务2): 用户点击 X 删除任务——立即从 store 隐藏并持久化，避免下次轮询/刷新再次出现
   注：仅前端隐藏，不真实删除后端数据；如需永久删除数据库记录请走对应资源的 DELETE 接口 */
export const hideTask = (id: string) => {
  if (!hiddenIds.includes(id)) hiddenIds.push(id);
  try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(hiddenIds)); }
  catch { /* localStorage 写入失败忽略 */ }
  void tick(); /* 立即重拉一次以反映隐藏 */
};

/* [v80n] 取消进行中的视频生成任务（任务中心「取消」按钮）：
 *   1) 调后端 shots/{id}/video-task/cancel（退款 + 重置分镜状态）
 *   2) 成功后将任务从 store 中移除（等价 hideTask，但不落 localStorage —— 取消是真实删除而非隐藏）
 *   3) 立即强制刷新一次任务列表（沿用 refreshTasksNow 的轮询绕过逻辑）
 */
export const cancelVideoTask = async (shotId: string): Promise<{ refunded: number }> => {
  const r = await api.cancelShotVideoTask(shotId);
  const id = `video-${shotId}`;
  state = { ...state, items: state.items.filter((it) => it.id !== id), inProgress: Math.max(0, state.inProgress - 1) };
  listeners.forEach((l) => l());
  void refreshTasksNow();
  return { refunded: r.refunded ?? 0 };
};

/* [V10] 一键流程暂停 / 继续：
   暂停是「阶段/分镜边界」生效（不会打断进行中的大模型调用），因此暂停后
   当前这一步仍可能再跑完，属预期；继续则从断点接着跑，已生成的分镜/已提交的视频不重复执行。 */
export const pausePipeline = async (pipelineId: string): Promise<void> => {
  await api.pausePipeline(pipelineId);
  await refreshTasksNow();
};

export const resumePipeline = async (pipelineId: string): Promise<void> => {
  await api.resumePipeline(pipelineId);
  await refreshTasksNow();
};

/* [v239] 取消进行中的**口播**任务（任务卡第 1 行「取消」）。
 *   与资产/分镜同一套交互：就地二次确认（不弹窗）→ 调后端 → 立刻把卡片翻成终态。
 *   语义：**真取消**（DB 落 canceled，不是前端隐藏），**不退款**（本功能不计费）。
 *   ⚠️ 后台那次 LLM 调用撤不回来，但后端 finish/fail 带 running 条件 → 卡片不会被翻回「已完成」。 */
export const cancelNarrationTask = async (task: TaskItem): Promise<void> => {
  const rawId = task.id.startsWith('narration-') ? task.id.slice('narration-'.length) : task.id;
  await api.narrationCancel(rawId);
  state = {
    ...state,
    items: state.items.map((it) =>
      it.id === task.id
        ? { ...it, status: 'done' as const, cancelled: true, step: '用户取消', updatedAt: new Date().toISOString() }
        : it,
    ),
    inProgress: Math.max(0, state.inProgress - 1),
  };
  listeners.forEach((l) => l());
  void refreshTasksNow(true);
};

/* [v239] 重试失败的**口播**任务（任务卡第 1 行「重试」）。
 *   与拆解重试同一口径：就地直连、复用同一行、**不用重新上传素材**（素材在任务行里）。
 *   乐观翻蓝让用户点了立刻看到反馈，真实状态随后由轮询覆盖。 */
export const retryNarrationTask = async (task: TaskItem): Promise<void> => {
  const rawId = task.id.startsWith('narration-') ? task.id.slice('narration-'.length) : task.id;
  await api.narrationRetry(rawId);
  state = {
    ...state,
    items: state.items.map((it) =>
      it.id === task.id
        ? { ...it, status: 'running' as const, cancelled: false, error: undefined, step: '准备中…', updatedAt: new Date().toISOString() }
        : it,
    ),
    inProgress: state.inProgress + (task.status === 'running' ? 0 : 1),
  };
  listeners.forEach((l) => l());
  void refreshTasksNow(true);
};

/* [v162] 取消进行中的「资产生成」任务（任务中心「取消」按钮）。
 *   背景（用户反馈 优化点11）：「任务一定要有取消按钮，不能删不掉去不掉」。
 *   此前只有视频任务有取消；资产生成任务只能在资产页等它跑完或者把弹窗关掉（后端仍在跑）。
 *   后端语义：把任务与其未跑的 item 标记 canceled，不再推进（已生成成功的图保留）。
 *   与视频取消的共同点：都是**真取消**（不是前端 hideTask 的假隐藏）。 */
export const cancelAssetTask = async (task: TaskItem): Promise<void> => {
  const rawId = task.id.startsWith('asset-') ? task.id.slice('asset-'.length) : task.id;
  await api.cancelAssetGenerationTask(rawId);
  /* 立刻翻成终结态，不等轮询（用户点了就要马上看到停住） */
  state = {
    ...state,
    items: state.items.map((it) =>
      it.id === task.id ? { ...it, status: 'done' as const, step: '用户取消', updatedAt: new Date().toISOString() } : it,
    ),
    inProgress: Math.max(0, state.inProgress - 1),
  };
  listeners.forEach((l) => l());
  void refreshTasksNow();
};

/* [v162] 重试失败的「资产生成」任务（任务中心「重试」按钮）。
 *   只把失败项重置为 pending 重跑，**已成功的图不重复生成、不重复扣费**
 *   （用户反馈 优化点8：「任务列表某个失败的时候支持重试，避免多消耗积分」）。
 *   返回 Promise 供卡片显示 loading。 */
export const retryAssetTask = async (task: TaskItem): Promise<void> => {
  const rawId = task.id.startsWith('asset-') ? task.id.slice('asset-'.length) : task.id;
  await api.retryAssetGenerationTask(rawId);
  /* 立刻翻回进行中，让用户看到「重试生效了」 */
  state = {
    ...state,
    items: state.items.map((it) =>
      it.id === task.id ? { ...it, status: 'running' as const, progress: 0, error: undefined, updatedAt: new Date().toISOString() } : it,
    ),
  };
  listeners.forEach((l) => l());
  void refreshTasksNow();
};

/* [v194] 重试失败的**剧本生成**任务（任务中心父卡第1行最右的「重试」）。
 *
 *   用户报障（2026-10-16 17:59:57）：「剧本生成失败了，能不能加个重试啊」。
 *   该单 20 集跑到 Step4 第 20 集时，上游输出被思维链占满预算截断 → JSON 缺闭合括号
 *   → 解析失败 → 整单 failed。旧实现下用户只能把 20 集**全部重跑**，
 *   已成功的 19 集白花一次钱。
 *
 *   语义（后端已实现，前端只管调）：**只补跑失败的那几集** —— 已成功集的 scenes 原样保留，
 *   不重跑、不重复扣费；失败集若已有幕则只重跑精修，没有幕则连初稿一起补。
 *   复用**同一个 taskId**（卡片原地由红转蓝继续跑），不新建任务行。
 *
 *   🔴 乐观更新的作用域要**连子任务一起翻**：五阶段的 5 个子任务行上一轮被落成 failed
 *   （卡片展开后满是红行），只翻父卡会让用户看到「父卡在跑、子行还全红」的自相矛盾画面。
 *   后端也会把子行拉回 running，这里只是让界面立刻自洽（不等下一个轮询周期）。
 *
 *   ⚠️ 不弹窗、不跳页（用户硬性偏好：点了就地生效，不要弹窗）。失败时错误就地显示在卡片上。 */
export const retryScriptGenTask = async (task: TaskItem): Promise<void> => {
  const rawId = task.id.startsWith('script-') ? task.id.slice('script-'.length) : task.id;
  await api.retryScriptTask(rawId);
  const now = new Date().toISOString();
  state = {
    ...state,
    items: state.items.map((it) => {
      if (it.id !== task.id) return it;
      return {
        ...it,
        status: 'running' as const,
        progress: 0,
        error: undefined,
        step: `重试中 · 待补 ${it.failedEpisodes?.length ?? 0} 集`,
        updatedAt: now,
        failedEpisodes: [],
        canRetryScript: false,
        /* 子任务行同步翻蓝（后端本轮会把 failed 子行拉回 running） */
        subTasks: (it.subTasks ?? []).map((st) =>
          st.status === 'failed'
            ? { ...st, status: 'running' as const, progress: 0, error: undefined, step: '重试中' }
            : st),
      };
    }),
    inProgress: state.inProgress + 1,
  };
  listeners.forEach((l) => l());
  void refreshTasksNow();
};

/* [v169] 重试失败的「视频拆解」任务（任务中心「重试」按钮）。
 *
 *   用户原话：「还有就是视频拆解失败的时候，右侧的任务希望有个按钮可以重试」
 *   「如果拆解失败了，还是可以点击重试这个任务，而不是重新去粘贴链接。因为一旦失败，
 *    那我这个链接我可能就丢了或者找不到了，我肯定不希望重新去粘贴链接。」
 *
 *   🔴 与其它重试的关键差异：**来源参数（链接 / 上传 token）必须由前端回传**。
 *   后端 script_tasks 表没有来源列、tasks/uploads 都是内存态（重启即丢，源视频跑完还会被清理）
 *   → 后端拿不到「这条任务当初是从哪来的」。前端在提交那一刻存了（见
 *   services/videoReverseRetryParams），这里取出来回传，才能做到「不重新粘贴链接」。
 *
 *   ⚠️ 参数不在（没存过 / 已清）时**直接抛错**，不发那个注定失败的请求，
 *   并给出可操作指引（请重新发起拆解）—— 用户偏好：不要让人对着按钮反复点。
 *
 *   语义：复用**同一个 taskId**（卡片原地由红转蓝继续跑），不新建任务记录。 */
export const retryReverseTask = async (task: TaskItem): Promise<void> => {
  const rawId = task.reverseTaskId
    || (task.id.startsWith('script-') ? task.id.slice('script-'.length) : task.id);
  const params = loadReverseRetryParams(rawId);
  if (!params) {
    throw new Error('该拆解任务的来源信息已不在本机（可能换了浏览器或清理过缓存），请重新发起拆解');
  }
  await api.videoReverseRetry(rawId, params);
  /* 立刻翻回进行中：用户点了要马上看到「重试生效了」，不等轮询（用户偏好「所见即所得」）。
     失败原因一并清掉，否则卡片会同时显示「进行中」和上次的红色错误文案。 */
  state = {
    ...state,
    items: state.items.map((it) =>
      it.id === task.id
        ? { ...it, status: 'running' as const, progress: 0, error: undefined, step: '已重新提交，排队中', updatedAt: new Date().toISOString() }
        : it,
    ),
    inProgress: state.inProgress + (task.status === 'running' ? 0 : 1),
  };
  listeners.forEach((l) => l());
  void refreshTasksNow();
};

/* [v162e-6] 重试**单个**失败子项（任务树里每张图右侧的「重试」）。
 *   用户原话「批量生成任务的一些子任务失败了，然后我要针对这个任务的子任务进行重试」。
 *   与 retryAssetTask 的区别：任务级要求整任务 failed；子项级在任务 running 时也能用
 *   （别的图还在跑，就这一张失败），不必等整批结束。
 *   语义一致：只补跑这一张，已成功的不重复生成、不重复扣费。
 *   乐观更新：立刻把该子项翻成「排队中」，让用户看到点了有反应（不等轮询）。 */
export const retryAssetItem = async (task: TaskItem, itemId: string): Promise<void> => {
  const rawId = task.id.startsWith('asset-') ? task.id.slice('asset-'.length) : task.id;
  await api.retryAssetGenerationItem(rawId, itemId);
  state = {
    ...state,
    items: state.items.map((it) => {
      if (it.id !== task.id) return it;
      const children = (it.children ?? []).map((c) =>
        c.id === itemId ? { ...c, status: 'pending', error: undefined } : c);
      /* 任务若已终结（整批 failed/done），子项重试后会被后端翻回 running → 本地同步翻转，
         否则分组标题会一直显示「失败」直到下次轮询。 */
      const status = it.status === 'failed' ? ('running' as const) : it.status;
      return { ...it, status, children, updatedAt: new Date().toISOString() };
    }),
  };
  listeners.forEach((l) => l());
  void refreshTasksNow();
};

/* [V12] 取消一键流程：终止不可恢复。后端会把「已提交但未出片」的视频预扣费退回。
   与暂停的区别：暂停可继续、保留全部成果；取消是终结，已出片的成片与已生成的分镜镜头都保留。
   ⚠️ 不要在此处「先把任务从 store 里删掉」：子任务（script_tasks）带 pipelineId，
   后端只把它们标成「已取消」而非删除，refresh 后仍会回来 → 会闪一下「没了又出现」。
   直接 await 刷新，分组头会就地从「进行中」翻成「已取消」，与 pause/resume 行为一致。 */
export const cancelPipeline = async (pipelineId: string): Promise<void> => {
  await api.cancelPipeline(pipelineId);
  await refreshTasksNow();
};

/* [V12] 取消「进行中的」分镜/镜头类任务（任务卡片上的取消按钮）。
   与「一键流程取消」的区别：这是**单个** script_task，不带 pipelineId，
   它的线程由 /shots/generate（同步）或 lensExecutor（异步池）持有。
   后端是协作式取消：落取消意图后线程在边界自行退出，最多再跑完当前这一个分镜。
   前端不弹窗，卡片上就地二次确认（见 TaskCenter 的 confirmCancel）。
   ⚠️ 入参是任务中心卡片对象而不是裸 id：卡片 id 形如 `script-<scriptTaskId>`，
   取消接口要的是**后端 script_tasks.id**，回填状态也要按卡片 id 匹配（否则乐观更新打空）。 */
export const cancelScriptTask = async (task: TaskItem): Promise<{ stopped: boolean; refunded: number }> => {
  const rawId = task.id.startsWith('script-') ? task.id.slice('script-'.length) : task.id;
  const r = await api.cancelScriptTask(rawId);
  /* [v164] 拆解任务取消后**直接移除卡片**（用户要求「取消了就删掉」）。
     为什么不复用下面的「翻成已取消」：普通 script 任务的结果（分镜/镜头）已部分落地，
     留一张「已取消」卡片能解释"跑到哪一步停了"；而拆解任务取消等于用户主动放弃这一单
     （弹窗已关闭、什么都不导入），留卡片纯属噪音，且点它也没数据可看。 */
  if (task.isReverseTask) {
    /* [v164] 本地立即移除 + 后端条件更新为 suspended。
       suspended 的拆解任务在拉列表时被跳过（见 HIDDEN_REVERSE_STATUS），
       所以下一轮 refresh 不会把它拉回来 —— 跨会话刷新也一样，真正做到「取消了就删掉」。 */
    removeTaskItem(task.id);
    void refreshTasksNow();
    return { stopped: r.stopped, refunded: r.refunded ?? 0 };
  }
  /* 立刻把本卡片翻成「已取消」，不等轮询回来 —— 用户点了就要马上看到停住。
     下一轮 refresh 会以后端 status=suspended 为准（两边一致，不会闪回）。 */
  state = {
    ...state,
    items: state.items.map((it) =>
      it.id === task.id
        ? { ...it, status: 'done' as const, step: '用户取消', updatedAt: new Date().toISOString() }
        : it,
    ),
    inProgress: Math.max(0, state.inProgress - 1),
  };
  listeners.forEach((l) => l());
  void refreshTasksNow();
  return { stopped: r.stopped, refunded: r.refunded ?? 0 };
};

export function useTaskCenter() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const items = snapshot.items;
  const groups: TaskGroups = {
    running: items.filter((i) => i.status === 'running'),
    /* [v61-修复] 去掉 isToday 过滤：展示全部历史成功任务（今日/昨日/更早） */
    done: items.filter((i) => i.status === 'done'),
    failed: items.filter((i) => i.status === 'failed'),
  };

  const refresh = useCallback(() => refreshTasks(), []);

  return { items, groups, inProgress: groups.running.length, loading: snapshot.loading, refresh };
}