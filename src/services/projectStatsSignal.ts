/* [v278] 「项目统计变了」的全局信号
   ------------------------------------------------------------------
   用户原话：「右上角的下一步到哪到哪有问题，我导入完剧本之后，上面的下一步还是在剧本确认，
              然后我重新进项目的时候下一步又到分镜制作了，能实时刷新吗」

   根因：步骤条（ProjectStepBar）的完成判据来自 `useApp().projects`，而那份列表**只在
   布局挂载时拉一次**（AppContext.init）。导入剧本/生成剧本/拆解分镜只改了库，
   没人再去拉列表 → 步骤条一直停在上一次的快照，直到重新进项目（=重新挂载）才对。

   🔴 为什么放在 api 的统一出口而不是给每个按钮补一行 refreshProjects()：
     会改变这四个阶段状态的写接口有十几个（导入/生成/改集/删集/建幕/删幕/拆解/生成资产/导出…），
     挨个补必然漏 —— 用户已经踩过一次「补了 A 忘了 B」。收口在 request() 里，
     以后新增任何写接口都自动被覆盖，不用再记得补。

   为什么不干脆「所有非 GET 都通知」：AI 助手的每一轮对话都是一次 POST，
   会让项目列表被无意义地反复拉取。所以只认与这四个阶段统计有关的路径前缀。
*/

/** 会改变「集/幕/分镜/资产/导出」统计的接口路径前缀（与 projectProgress 的四条判据一一对应） */
const PROJECT_STAT_PREFIXES = [
  'script', // 剧本导入 / 生成 / 分集重写 / 生成任务
  'episodes', // 手动建集、改集、删集
  'scenes', // 建幕、改幕、删幕、排序
  'shots', // 建分镜、拆镜头、生成视频
  'assets', // 资产建/改/审核/批量生成
  'asset-generation', // 资产批量出图任务
  'pipelines', // 一键流水线（会一路写到导出）
  'render', // 合成导出
  'video-reverse', // 视频拆解（直接写集/幕/分镜/资产）
];

type Listener = () => void;
const listeners = new Set<Listener>();

/** 通知节流窗口：一次用户操作往往连打几个写接口（导入 → 建集 → 建幕 → 起资产任务），
 *  300ms 内的多次通知合并成一次，避免连着拉三遍项目列表 */
const COALESCE_MS = 300;
let timer: ReturnType<typeof setTimeout> | null = null;

/** 某条写接口是否会影响项目统计（供 api.request 判定，别在别处再写一份） */
export function affectsProjectStats(path: string): boolean {
  const p = path.replace(/^\/+/, '');
  /* 只读型 POST：预览接口按设计**不写库**（剧本导入预览 / 视频拆解预览），
     刷新一次项目列表纯属浪费，直接排除 */
  if (p.endsWith('/preview')) return false;
  return PROJECT_STAT_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`) || p.startsWith(`${prefix}?`));
}

/** 订阅「项目统计已变」；返回取消订阅函数（useEffect 直接 return 它） */
export function onProjectStatsChanged(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** 由 api.request 在写接口成功后调用；合并窗口内的多次调用只触发一次 */
export function notifyProjectStatsChanged(): void {
  if (typeof window === 'undefined') return;
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        /* 单个订阅者抛错不影响其他订阅者 */
      }
    });
  }, COALESCE_MS);
}
