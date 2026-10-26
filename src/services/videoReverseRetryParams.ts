/* [v169] 视频拆解「重试」的来源参数持久化。
 *
 * 背景（用户原话）：
 *   「还有就是视频拆解失败的时候，右侧的任务希望有个按钮可以重试」
 *   「如果拆解失败了，还是可以点击重试这个任务，而不是重新去粘贴链接。因为一旦失败，
 *    那我这个链接我可能就丢了或者找不到了，我肯定不希望重新去粘贴链接。」
 *
 * 🔴 为什么必须存在**前端**（这是本功能唯一的工程难点）：
 *   重试要重跑拆解，就必须重新拿到「原始来源」（抖音链接 / 上传 token）。但后端三处都靠不住：
 *     ① `script_tasks` 表**没有**来源列（id/user_id/project_id/.../error/时间戳，无 link/upload）；
 *     ② `tasks`（ConcurrentHashMap）是**内存态**，进程重启即丢；
 *     ③ `uploads`（上传文件）也是内存 Map，且 `purgeStaleUploads` 会清理超 2 小时的条目；
 *        更狠的是 `runPreview` 结束会 `cleanupNativeSource` 把转存的源视频删掉。
 *   → 后端无法自证「这条任务当初是从哪来的」。而前端在**用户提交那一刻**是知道的，
 *     存下来即可让「链接丢了也能重试」成立（参数压根不依赖用户再输入一次）。
 *
 * ⚠️ 落库参数（项目名/比例/集数/风格/终点/模型/分辨率）一并存：
 *   拆解跑完会**自动落库**（v165 优化点2），重试也应该沿用同一口径，
 *   否则失败重试后建出来的项目会跟第一次承诺的不一样。
 *
 * ⚠️ 只保留最近 N 条：这是「任务级」参数，一条拆解一个 entry；
 *   不做无限增长（localStorage 有配额，且历史失败任务用户也不会回头重试）。
 */

/** 重试所需的最小参数集（与后端 `Dtos.VideoReverseReq` 的对应字段同名） */
export interface ReverseRetryParams {
  /** 来源类型：链接 / 上传文件 */
  source: 'link' | 'upload';
  /** source=link 时的抖音分享链接 */
  link?: string;
  /** source=upload 时的 uploadToken（⚠️ 后端内存态，重启/超 2 小时会失效） */
  uploadToken?: string;
  /* ---- 落库参数（发起时用户确认过的口径，重试沿用） ---- */
  projectId?: string;
  projectName?: string;
  projectType?: string;
  aspectRatio?: string;
  totalEpisodes?: number;
  styleId?: string;
  autoLastStage?: string;
  autoVideoModel?: string;
  autoResolution?: string;
}

const KEY = 'yingju:video-reverse:retry-params';
/** 保留条数：给最近 20 条失败的拆解留重试余地，老的自然淘汰 */
const MAX = 20;

type Store = Record<string, ReverseRetryParams>;

const readStore = (): Store => {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Store) : {};
  } catch {
    return {};
  }
};

const writeStore = (s: Store): void => {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 写失败忽略（隐私模式/配额满） */ }
};

/** 提交拆解时登记来源参数（按 taskId 索引，同一任务重复提交以最后一次为准） */
export const saveReverseRetryParams = (taskId: string, params: ReverseRetryParams): void => {
  if (!taskId) return;
  const s = readStore();
  delete s[taskId];                                   /* 先删后写 → 保证插入顺序 = 最新在前 */
  s[taskId] = params;
  /* 超量淘汰最早登记的（对象 key 保持插入顺序） */
  const keys = Object.keys(s);
  if (keys.length > MAX) {
    for (const k of keys.slice(0, keys.length - MAX)) delete s[k];
  }
  writeStore(s);
};

/** 取某任务的来源参数；没有则返回 null（前端据此提示「请重新发起拆解」而不是发一个必败的请求） */
export const loadReverseRetryParams = (taskId: string): ReverseRetryParams | null => {
  if (!taskId) return null;
  const p = readStore()[taskId];
  return p && (p.source === 'link' || p.source === 'upload') ? p : null;
};

/** 任务终结（成功落库）后清掉——避免 localStorage 长期堆积已用不上的链接 */
export const clearReverseRetryParams = (taskId: string): void => {
  if (!taskId) return;
  const s = readStore();
  if (!(taskId in s)) return;
  delete s[taskId];
  writeStore(s);
};

/** [测试/E2E] 全量清空，仅供验证脚本调用 */
export const __clearAllReverseRetryParams = (): void => {
  try { localStorage.removeItem(KEY); } catch { /* 忽略 */ }
};
