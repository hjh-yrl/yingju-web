/* v43(任务4): 任务中心列表渲染 —— 分组卡片，供常驻侧栏与全屏抽屉复用
   v44(任务2): 卡片进度条+状态色(进行中紫/已完成绿/失败红)、React.memo、>20 条虚拟列表
   v47(任务2): 失败任务点 X 持久删除，点击卡片查看失败详情；running/done 卡片仍 hover 显示 X
   [v80n] 任务中心「取消」：进行中的 video 任务显示取消按钮，二次确认后调 cancelShotVideoTask（退款）
   [v162] 用户 11 项优化点：
     - 优化点11「任务一定要有取消按钮不能删不掉去不掉」→ asset 任务补取消按钮
       （此前只有 video/script 有；asset 只能等它跑完，或点 X 只是前端隐藏、后端照跑）
     - 优化点8「失败的时候支持重试，避免多消耗积分」→ asset 失败卡补「重试」按钮
       （后端只重跑失败项，已成功的不重复扣费）
     - 优化点9「视频任务颗粒度到某个分镜某个镜头 + 点击跳转到分镜制作」→ video 卡可点击跳转 */

import { AlertTriangle, Check, ChevronDown, ChevronRight, Clock3, ExternalLink, Loader2, Pause, RotateCcw, Sparkles, Square, Timer, X, XCircle } from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { cancelAssetTask, cancelNarrationTask, cancelPipeline, cancelScriptTask, cancelVideoTask, elapsedSeconds, fmtElapsed, formatDateTime, hideTask, PIPELINE_STAGE_LABEL, pausePipeline, refreshTasksNow, resumePipeline, retryAssetItem, retryAssetTask, retryNarrationTask, retryReverseTask, retryScriptGenTask, sortDescByStart, type TaskChild, type TaskGroups, type TaskItem, TYPE_LABEL, toTime } from '@/hooks/useTaskCenter';
import { cn } from '@/lib/utils';

const STATUS_TEXT: Record<TaskItem['status'], string> = { running: '进行中', done: '已完成', failed: '失败' };

/**
 * [v58c-问题3] 「总耗时」1s 一跳。
 * TaskCard 被 React.memo 包裹，父级每秒强制重渲会被 memo 拦截（props 未变），
 * 所以耗时展示必须自己订阅 1s 计时：进行中实时累计，已完成/失败按 updatedAt 结算（不再跳动）。
 */
const Elapsed: React.FC<{ startedAt: string; updatedAt?: string; running: boolean }> = ({ startedAt, updatedAt, running }) => {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return <>{fmtElapsed(elapsedSeconds(startedAt, running ? undefined : updatedAt))}</>;
};

/* [v162e-5] 任务树子行：批量生成里的一张图（人物/场地/道具各一条）。
   用户要求「资产生成（0/几）然后树状结构显示生成的子任务」——
   父项一眼看到总进度，展开后能看到具体哪几张图在跑/已完成/失败。
   子项状态用「图标 + 文案」双通道表达（不只靠颜色），保证色盲可读。 */
const CHILD_STATUS: Record<string, { label: string; cls: string }> = {
  done: { label: '已完成', cls: 'text-success' },
  running: { label: '生成中', cls: 'text-primary' },
  pending: { label: '排队中', cls: 'text-muted-foreground' },
  failed: { label: '失败', cls: 'text-destructive' },
  canceled: { label: '已取消', cls: 'text-muted-foreground' },
};

/* [v162e-6] 子行保持**干净**：不加行内按钮。
   用户要求「需要重试的放在一个按钮里面，点开弹窗在弹窗里面重试」——
   一行只有 kind/名称/状态，重试统一收进父卡的「重试」弹窗（见 RetryItemsDialog）。 */
const TaskChildRow: React.FC<{ child: TaskChild }> = ({ child }) => {
  const st = CHILD_STATUS[child.status] || { label: child.status || '排队中', cls: 'text-muted-foreground' };
  const running = child.status === 'running';
  return (
    <div className="flex items-center gap-1.5 rounded px-1.5 py-1 text-[10px]">
      {/* 树形连接线：竖线 + 拐角，视觉上明确「这是父项的子项」 */}
      <span className="shrink-0 text-muted-foreground/50" aria-hidden="true">└</span>
      <span className="shrink-0 rounded border border-border px-1 text-[9px] leading-4 text-muted-foreground">{child.kind}</span>
      <span className="min-w-0 flex-1 truncate text-foreground" title={child.error || child.name}>{child.name}</span>
      {running ? <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-primary" aria-hidden="true" /> : null}
      <span
        className={cn('shrink-0 whitespace-nowrap', st.cls)}
        title={child.error || undefined}
      >
        {child.error && child.status === 'failed' ? '失败' : st.label}
      </span>
    </div>
  );
};

/* [v184] 五阶段子任务行：一条**真实子任务**（有 id/进度/阶段文案/错误）。
   与 TaskChildRow 的差别：那条是 asset 批内明细（只有 kind/name/status），
   这条要显示「1/1」「3/10」这种阶段进度 —— 五阶段的用户关心的是「跑到第几集了」。 */
const SubTaskRow: React.FC<{ item: TaskItem }> = ({ item }) => {
  const running = item.status === 'running';
  const badge = item.cancelled ? '已取消' : item.status === 'done' ? '已完成' : item.status === 'failed' ? '失败' : '进行中';
  const cls = item.cancelled ? 'text-muted-foreground'
    : item.status === 'done' ? 'text-success'
      : item.status === 'failed' ? 'text-destructive' : 'text-primary';
  /* 阶段进度：perEpisode=1 的阶段是 1/1（无信息量，不显示）；按集循环的显示 n/N */
  const showProg = (item.progressTotal ?? 0) > 1;
  return (
    <div className="flex items-center gap-1.5 rounded px-1.5 py-1 text-[10px]">
      <span className="shrink-0 text-muted-foreground/50" aria-hidden="true">└</span>
      <span className="min-w-0 flex-1 truncate text-foreground" title={item.error || item.title}>{item.title}</span>
      {/* 阶段细节文案（后端 currentStep 原文，如「精修第 3/10 集」） */}
      {item.step ? (
        <span className="min-w-0 shrink truncate text-muted-foreground" title={item.step}>{item.step}</span>
      ) : null}
      {showProg ? (
        <span className="shrink-0 tabular-nums text-muted-foreground">{item.progressDone ?? 0}/{item.progressTotal}</span>
      ) : null}
      {running ? <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-primary" aria-hidden="true" /> : null}
      <span className={cn('shrink-0 whitespace-nowrap', cls)} title={item.error || undefined}>{badge}</span>
    </div>
  );
};

/* [v162e-6] 失败子项重试弹窗：用户要求「需要重试的放在一个按钮里面，点开一个页面或者弹窗，
   在弹窗里面重试，不然这样挤在一起了」。
   这里逐条列出失败项（kind + 名称 + 失败原因），可单条重试，也可「全部重试」。
   语义：只补跑失败的那几张，已成功的不重复生成、不重复扣费。 */
const RetryItemsDialog: React.FC<{
  open: boolean;
  onOpenChange: (v: boolean) => void;
  task: TaskItem;
  onRetryOne: (itemId: string) => Promise<void>;
  onRetryAll: () => Promise<void>;
  onReload: () => void;
}> = ({ open, onOpenChange, task, onRetryOne, onRetryAll, onReload }) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busyAll, setBusyAll] = useState(false);
  const failed = (task.children ?? []).filter((c) => c.status === 'failed');
  const total = task.children?.length ?? 0;
  const doneCnt = (task.children ?? []).filter((c) => c.status === 'done').length;

  const one = async (id: string) => {
    if (busyId || busyAll) return;
    setBusyId(id);
    try { await onRetryOne(id); onReload(); } finally { setBusyId(null); }
  };
  const all = async () => {
    if (busyId || busyAll) return;
    setBusyAll(true);
    try { await onRetryAll(); onReload(); onOpenChange(false); } finally { setBusyAll(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
        <DialogHeader>
          <DialogTitle>重试失败的子任务</DialogTitle>
          <DialogDescription>
            共 {total} 张，已完成 {doneCnt} 张，失败 {failed.length} 张。
            {/* [v162e-7] 🔴 JSX 不解析 markdown：原写法 `**已成功的不重复生成、不重复扣费**`
                会把两个星号原样渲染出来（截图实测）。改用 <strong> 加粗。 */}
            重试只补跑失败的那些，<strong className="font-medium text-foreground">已成功的不重复生成、不重复扣费</strong>。
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-72 space-y-1 overflow-y-auto">
          {failed.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">当前没有失败的子任务</p>
          ) : failed.map((c) => (
            <div key={c.id} className="flex items-center gap-2 rounded-md border border-border bg-card px-2 py-1.5">
              <span className="shrink-0 rounded border border-border px-1 text-[10px] leading-4 text-muted-foreground">{c.kind}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs text-foreground">{c.name}</div>
                {c.error ? <div className="truncate text-[10px] text-destructive" title={c.error}>{c.error}</div> : null}
              </div>
              <Button
                size="sm" variant="outline" className="h-6 shrink-0 px-2 text-[11px]"
                disabled={busyId === c.id || busyAll}
                onClick={() => void one(c.id)}
              >
                <RotateCcw className={cn('mr-1 h-3 w-3', busyId === c.id && 'animate-spin')} />
                {busyId === c.id ? '重试中' : '重试'}
              </Button>
            </div>
          ))}
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}>关闭</Button>
          <Button size="sm" disabled={failed.length === 0 || busyAll || !!busyId} onClick={() => void all()}>
            {busyAll ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="mr-1 h-3.5 w-3.5" />}
            全部重试（{failed.length}）
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

const TaskCard = React.memo(({ task }: { task: TaskItem }) => {
  const navigate = useNavigate();
  /* [v162e-5] 树形展开态：默认**展开**进行中的批量任务（用户最关心的就是"现在在跑哪几张"），
     已完成的默认收起（避免历史任务把列表撑得很长）。用户手动点过之后以手动状态为准。 */
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const treeExpanded = expanded ?? (task.status === 'running');
  const hasChildren = !!task.expandable && !!task.children && task.children.length > 0;
  /* [v184] 五阶段子任务折叠：subTasks 是**真实子任务行**（与上面 asset 的批内明细不同）。 */
  const hasSubTasks = !!task.hasSubTasks && !!task.subTasks && task.subTasks.length > 0;
  /* [v188] 有子任务的任务**默认展开**（用户 2026-10-16 原话：「分镜生成的时候，里面的子任务自动展开」）。
     此前沿用 asset 批内明细的规则（只有 running 才默认展开），于是「父行 done、子任务 failed」
     这种最需要被看见的情况恰好是收起的 → 用户只看到「已完成」，看不到下面断掉的那一步。
     配合 useTaskCenter 的父卡状态派生（子任务没跑完 → 父卡不算完成），展开后一眼就能对上。
     用户手动点过之后以手动状态为准（expanded 不为 null）。 */
  const subExpanded = expanded ?? (hasSubTasks || task.status === 'running');
  /* [V10] 一键流程未结束时，阶段卡不允许「移除」——移除是持久化隐藏（localStorage），
     误点会让该阶段在流程跑完前一直看不到，与「任务列表要能反映每步进度」冲突。 */
  /* [V12] cancelled 也是终结态：取消后阶段卡要立刻可「移除」，否则会一直占着位置 */
  const pipelineLive = !!task.pipelineId
    && task.pipelineStatus !== 'done' && task.pipelineStatus !== 'failed' && task.pipelineStatus !== 'cancelled';
  const canRemove = !pipelineLive && (task.status === 'failed' || task.status === 'done');
  const [open, setOpen] = useState(false);
  /* [v80n] 取消视频任务确认弹窗 + 请求中态 */
  const [cancelOpen, setCancelOpen] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [retrying, setRetrying] = useState(false);
  /* [v162e-6] 失败子项重试弹窗（用户要求「重试的放在一个按钮里面，点开弹窗在弹窗里面重试」） */
  const [retryOpen, setRetryOpen] = useState(false);
  const isVideoRunning = task.type === 'video' && task.status === 'running' && !!task.shotId;
  /* [v239] 口播任务（提示词生成）：后端整条链路没有百分比进度，
     卡片第 3 行不显示进度，改为显示 step。 */
  const isNarration = task.type === 'narration';
  /* [v162] 资产任务也能取消（优化点11）：进行中 + 非一键流程子阶段（流程取消由分组头负责） */
  const isAssetRunning = task.type === 'asset' && task.status === 'running' && !task.pipelineId;
  /* [v239] 口播任务同样要能取消（用户：「口播的任务也要有取消和重试按钮，跟以前的任务一样」）。
     走「就地二次确认」这套（不是弹窗），与分镜/资产完全一致。 */
  const isNarrationRunning = isNarration && task.status === 'running';
  /* [v162] 失败任务可重试（优化点8）：资产走专用接口（只补跑失败项）；
     脚本/分镜并没有「原任务重试」接口，但可从界面上重新发起，故只对资产给按钮。
     🔴 [v162e-6] 入口条件放宽：原为 status==='failed'（整任务失败）才显示，但批量场景下
        个别图失败时任务仍是 running（别的图在跑）→ 按钮不出现。改为「有失败项即可」。 */
  const canRetry = task.type === 'asset' && !!task.retryable
    && (task.status === 'failed' || (task.status === 'running' && Number(task.failedCount ?? 0) > 0));
  /* [v169] 视频拆解失败 → 「重试」按钮（复用同一条任务重跑，**不需要重新粘贴链接**）。
     用户原话：「还有就是视频拆解失败的时候，右侧的任务希望有个按钮可以重试」。
     判据必须同时要 isReverseTask（普通 script 任务没有「原任务重试」接口，
     误显示会让用户点了没反应）与 retryable（= status==='failed' 且非流程子任务）。
     ⚠️ 与资产重试的交互差异：资产点「重试」开弹窗（要选具体哪几张图）；
     拆解是**整任务重跑**，没有可选项 → 就地直连，不弹窗（用户硬性偏好：不要弹窗）。 */
  const canRetryReverse = !!task.isReverseTask && !!task.retryable
    && task.status === 'failed' && !!task.reverseTaskId;
  const [reverseRetryError, setReverseRetryError] = useState('');
  const handleRetryReverse = async () => {
    if (retrying) return;
    setRetrying(true);
    setReverseRetryError('');
    try {
      await retryReverseTask(task);
    } catch (e) {
      /* 不弹 toast（用户硬性要求「不要有这些傻逼弹窗」）→ 错误就地显示在卡片下方。
         典型失败：来源参数已不在本机 / 上传文件已过期 → 用户需要看到**怎么办**。 */
      setReverseRetryError(e instanceof Error ? e.message : '重试失败，请稍后再试');
    } finally {
      setRetrying(false);
    }
  };
  /* [v239] 口播失败 → 「重试」（第1行最右的动作槽位，与拆解/资产/剧本重试完全一致）。
     用户原话：「口播的任务也要有取消和重试按钮，跟以前的任务一样」。
     交互与拆解重试同口径：**就地直连、不弹窗**，复用同一行 + 同一份素材
     （source_url / ref_images 都在任务行里，不用重新上传、不用回传任何参数）。 */
  const canRetryNarration = isNarration && task.status === 'failed';
  const [narrationRetryError, setNarrationRetryError] = useState('');
  const handleRetryNarration = async () => {
    if (retrying) return;
    setRetrying(true);
    setNarrationRetryError('');
    try {
      await retryNarrationTask(task);
    } catch (e) {
      /* 不弹 toast（用户硬性要求）→ 错误就地显示在卡片下方 */
      setNarrationRetryError(e instanceof Error ? e.message : '重试失败，请稍后再试');
    } finally {
      setRetrying(false);
    }
  };
  /* [v194] 剧本生成失败 → 「重试」按钮（第1行最右，与拆解重试/资产重试同一槽位）。
     用户报障（2026-10-16 17:59:57）：「剧本生成失败了，能不能加个重试啊」——
     该单 20 集跑到 Step4 第 20 集时上游输出被截断，一集解析失败导致整单 failed，
     旧实现下用户只能把 20 集全部重跑（已成功的 19 集白花钱）。
     判据用 canRetryScript（后端 failedEpisodes 非空才为 true）：
     失败在大纲/分集规划等前置环节时不给按钮 —— 那种情况「只补跑某几集」没有意义，
     给了按钮用户点了只会拿到后端的一句拒绝。
     ⚠️ 交互与拆解重试一致：**就地直连、不弹窗、不跳页**（用户硬性偏好），
     复用原 taskId，卡片由红色就地翻成进行中。 */
  const [scriptRetryError, setScriptRetryError] = useState('');
  const handleRetryScript = async () => {
    if (retrying) return;
    setRetrying(true);
    setScriptRetryError('');
    try {
      await retryScriptGenTask(task);
    } catch (e) {
      /* 不弹 toast（用户硬性要求）→ 错误就地显示，附「怎么办」。
         典型失败：缺大纲快照（需整单重跑）/ 积分不足 / 该项目已有任务在跑。 */
      setScriptRetryError(e instanceof Error ? e.message : '重试失败，请稍后再试');
    } finally {
      setRetrying(false);
    }
  };
  /* [v162] 视频任务可点击跳转到该分镜的制作页（优化点9）。
     [v231] 落点从 `/video-studio`（老视频工作台，已淘汰、整页删除）改成
     `/project/{id}/storyboard-management?shot={shotId}` —— 分镜管理页收到 shot 参数会
     自动选中该分镜并打开页内嵌的制作工作台（ShotMakePanel）。
     仅在能拿到 projectId + shotId 时开启，避免点了没反应。 */
  const canJumpVideo = task.type === 'video' && !!task.projectId && !!task.shotId;
  /* [v162d] 资产任务点击 → 跳到资产库并**自动带上本项目筛选**（用户优化点3）。
     用户反馈「资产库的任务点击应该是跳到资产页，而不是完成任务后跳转到这个资产页，
     而是直接跳转到资产页面里面点击就直接跳到那个制作页去」——
     即：点资产任务 → 资产库（带 projectId 筛到本项目）→ 在库里点某个资产 → 进资产制作面板。
     跳转链路与「资产管理」入口保持一致（StudioPage / UserLayout 都是 ?projectId=）。
     ⚠️ 一键流程里的资产子任务（pipelineId 非空）**不做跳转**：那一步是流程自动匹配资产，
     点开资产库对该流程毫无帮助，且分组头已承载流程操作，避免用户在流程块里误跳走。 */
  const canJumpAsset = task.type === 'asset' && !!task.projectId && !task.pipelineId;
  /* [v162d] 用户追问「所有的任务支持点击跳转到具体的制作页面里面去，这个做了吗」——
     核查发现**缺口在 script 类型**：TaskType 只有 asset/video/script 三种，前两种已能跳，
     script（剧本生成 / 分镜生成 / 分镜镜头生成）**点击完全没反应**（只能等 failed 时弹错误详情）。
     补齐跳转目标（按任务 label 分流到「制作」链路的第一站）：
       · 分镜镜头生成（parentId 非空）→ 分镜管理页（镜头就在那里看）`/project/{id}/storyboard-management`
       · 分镜生成 / 剧本生成           → 剧本编辑页（生成结果的落点）    `/project/{id}/script-edit`
     与另两种保持一致：**一键流程子任务（pipelineId 非空）不跳**（分组头已承载流程操作，
     误跳走会让用户脱离流程上下文）；有 error 时仍优先弹错误详情。 */
  const canJumpScript = task.type === 'script' && !!task.projectId && !task.pipelineId;
  const scriptJumpTo = (pid: string) => (task.parentId
    ? `/project/${pid}/storyboard-management`
    : `/project/${pid}/script-edit`);
  /* [v164] 视频拆解任务：点击**回到「拆解确认弹窗」**（用户原话：「点击任务可以看到拆解完的数据，
     确认之后可以导入」）。它的产物还不是剧本/分镜（落在内存预览态，未落库），
     所以不能跳剧本编辑页 —— 必须把弹窗重新打开并复原那次拆解的结果。
     实现走 URL 参数（`?reverseTask=<id>`），由各挂载页监听后打开弹窗并按 taskId 拉取结果：
     这样"从任务列表点进来"和"从弹窗提交"走同一套恢复逻辑，不必在全局 store 里塞临时状态。 */
  const isReverseJump = !!task.isReverseTask && !!task.reverseTaskId;
  /* [v239] 口播任务**落库后**才可点击（跳该项目的分镜页）；还在生成提示词时没有 projectId，
     点了也无处可去 —— 与 canJumpVideo 同一判据口径（有 projectId 才给入口）。 */
  const canJumpNarration = isNarration && !!task.projectId;
  /* [v296] 数字人口播任务：点击回首页并重新打开数字人弹窗，定位到这条任务看结果。
     走 URL 参数 `?dhTask=<id>`（与拆解的 reverseTask 同一套思路）——
     弹窗挂在 DashboardPage，任务栏挂在 UserLayout，两者没有共同父级能传 state；
     用 query 既能跨层传递，又能让「刷新后仍可恢复」自然成立。
     🔴 这里永远可跳（不要求 projectId）：数字人任务本来就不属于任何项目。 */
  const isDigitalHumanJump = task.type === 'digitalHuman' && !!task.digitalHumanTaskId;
  const canJump = canJumpVideo || canJumpAsset || canJumpScript || isReverseJump
    || canJumpNarration || isDigitalHumanJump;

  /* [V12] 进行中的「分镜生成 / 分镜镜头生成」也要能取消（用户 2026-10-10 要求：
     「任务在进行中的也要有个取消按钮，不止要已完成的可以取消」）。
     按用户偏好**不弹窗**：按钮就地变「确认取消」，再点一次才执行；4 秒无操作自动还原。
     排除 video 类型（它有自己的取消入口 + 退款语义）与一键流程卡片（分组头已有取消）。 */
  const [confirmCancelTask, setConfirmCancelTask] = useState(false);
  const isScriptRunning = task.type === 'script' && task.status === 'running' && !task.pipelineId;
  /* [v162] 资产任务同样走「就地二次确认」取消（不弹窗），与分镜/镜头任务保持一致的交互 */
  const isCancelableInline = isScriptRunning || isAssetRunning || isNarrationRunning;
  useEffect(() => {
    if (!confirmCancelTask) return;
    const t = setTimeout(() => setConfirmCancelTask(false), 4000);
    return () => clearTimeout(t);
  }, [confirmCancelTask]);

  const handleCancelTask = async () => {
    if (canceling) return;
    setCanceling(true);
    try {
      /* [v162] 按类型分发：资产走 cancelAssetTask（后端标记 canceled），
         分镜/镜头走 cancelScriptTask（后端协作式取消）
         [v239] 口播走 cancelNarrationTask（后端落 canceled，不退款） */
      if (task.type === 'asset') {
        await cancelAssetTask(task);
      } else if (task.type === 'narration') {
        await cancelNarrationTask(task);
      } else {
        await cancelScriptTask(task);
      }
      setConfirmCancelTask(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '取消失败');
    } finally {
      setCanceling(false);
    }
  };

  /* [v162e-6] 失败子项重试（弹窗内的单条 / 全部）。
     与任务级重试的区别：任务还在 running（别的图在跑）时也能用，不必等整批结束。 */
  const handleRetryItem = async (itemId: string) => {
    try {
      await retryAssetItem(task, itemId);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '重试失败');
      throw e;
    }
  };
  const handleRetryAllFailed = async () => {
    try {
      await retryAssetTask(task);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '重试失败');
      throw e;
    }
  };

  /* [V11-③ P0 修复] 流程已暂停时，该流程下的子任务必须**立刻表现为停住**。
     背景（用户反馈「我让暂停了还一直在跑」）：
       后端暂停是「边界检查」语义——`awaitResume` 在分镜边界返回 false 后直接 return，
       子任务（script_tasks）**故意留在 running**（恢复后继续推进，不重跑）。
       但任务卡只看 task.status，于是暂停后仍显示「进行中」、进度条在动、
       而且 Elapsed 计时器还在每秒累加 —— 体感就是「暂停了还在跑」。
     修复：只要所属流程 pipelineStatus=paused，就覆盖展示为「已暂停」并**冻结计时器**。 */
  const pausedByPipeline = task.pipelineStatus === 'paused' && task.status === 'running';
  /** 是否真的在跑（用于状态文案 / 进度条 / 计时器三处，必须同源，否则会出现「显示已暂停但计时器还在走」） */
  const live = task.status === 'running' && !pausedByPipeline;

  const handleCancel = async () => {
    if (!task.shotId || canceling) return;
    setCanceling(true);
    try {
      const r = await cancelVideoTask(task.shotId);
      setCancelOpen(false);
      toast.success('已取消该视频生成任务' + (r.refunded ? `，已退回 ${r.refunded} 积分` : ''));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '取消失败');
    } finally {
      setCanceling(false);
    }
  };

  return (
    <div className="group relative">
      <div
        /* [v296] 卡片可被定位：类型挂在 data-task-type 上，
           便于「只找数字人任务」这类查询不用去猜标题文案（文案随时会改）。 */
        data-testid={`task-card-${task.id}`}
        data-task-type={task.type}
        className={cn(
          /* v50(问题5): 三行堆叠（标题 / 开始时间+状态 / 进度+总耗时），全字段 whitespace-nowrap 防折行
             [v162e-7] 用户要求「状态单独挪到第二行跟开始时间一起，不要相差很大」→
             状态+操作按钮从第1行并入第2行（左侧开始时间、右侧状态+操作），
             行数保持 3 行不变，故高度仍用 h-[76px]。 */
          'flex h-[76px] cursor-pointer flex-col justify-center gap-1 overflow-hidden rounded-md border bg-card px-2.5 py-2 transition-colors',
          'hover:border-primary/50',
          task.status === 'failed' ? 'border-destructive/40' : 'border-border',
        )}
        onClick={() => {
          /* [v162] 视频任务：点击跳到该分镜的制作页（优化点9）。
             [v162d] 资产任务：点击跳到资产库并自动筛选本项目（优化点3）。
             [v162d] 剧本/分镜任务：点击跳到剧本编辑页或分镜管理页（用户追问「所有任务」补齐）。
             有错误时仍优先弹错误详情（避免「想看为什么失败却跳走了」）。 */
          if (canJump && !task.error) {
            if (isReverseJump) {
              /* [v164] 回到拆解确认弹窗（带 taskId 让弹窗拉取那次的拆解结果）。
                 落点优先用任务自带的 projectId（项目内页），没有就回项目列表页
                 —— 两处都挂了 VideoReverseDialog，能接住这个参数。 */
              const qs = `reverseTask=${encodeURIComponent(task.reverseTaskId!)}`;
              /* [v296] 🔴 落点必须是 `/` 不是 `/dashboard`：路由表里项目列表页的 path 就是 `/`
                 （见 routes.tsx），`/dashboard` 会命中 `path="*"` → `Navigate to="/" replace`，
                 **query 被整条丢掉** → 弹窗永远打不开，点了像没反应。 */
              navigate(task.projectId ? `/project/${task.projectId}/script-edit?${qs}` : `/?${qs}`);
            } else if (canJumpVideo) {
              /* [v231] 进新界面：分镜管理页 + ?shot= 直达（页内嵌制作工作台），不再去 /video-studio */
              navigate(`/project/${encodeURIComponent(task.projectId!)}/storyboard-management?shot=${encodeURIComponent(task.shotId!)}`);
            } else if (canJumpAsset) {
              navigate(`/assets?projectId=${encodeURIComponent(task.projectId!)}`);
            } else if (canJumpNarration) {
              /* [v239] 口播已落库 → 进该项目的分镜管理页（生成的分镜就在那里看） */
              navigate(`/project/${encodeURIComponent(task.projectId!)}/storyboard-management`);
            } else if (isDigitalHumanJump) {
              /* [v296] 数字人口播 → 回首页并用 ?dhTask= 打开数字人弹窗，展示这条任务的结果/进度。
                 不弹错误详情分支之外的窗口：用户点的就是「看这条」，
                 跳走再让他自己找入口是多余的一步。
                 ⚠️ 路径写 `/`：项目列表页的 route 是 `/`，写 `/dashboard` 会走 path="*" 
                 的兜底重定向并把 query 丢掉（实测踩到，弹窗不会开）。 */
              navigate(`/?dhTask=${encodeURIComponent(task.digitalHumanTaskId!)}`);
            } else {
              navigate(scriptJumpTo(task.projectId!));
            }
            return;
          }
          if (task.error) setOpen(true);
        }}
        title={task.error ? '点击查看错误详情'
          : isReverseJump
            ? (task.reverseImported
              /* [v165-优化点2] 已自动落库 → 不再说「确认导入」（用户已无需确认） */
              ? '点击查看已导入的内容'
              : '点击查看拆解结果并确认导入')
          : canJumpVideo ? '点击定位到该分镜的制作页'
            : canJumpAsset ? '点击进入资产库查看该项目资产'
              : canJumpNarration ? '点击进入该项目的分镜管理页'
                : isDigitalHumanJump ? '点击查看这条数字人口播'
                  : canJumpScript ? '点击进入对应的制作页面' : undefined}
      >
        {/* [v162e-7] 第1行：**标题独占**，最右放「取消」按钮。
            [v162e-8] 用户反馈「取消任务那个按钮…放在第一行最右边，放第二行生成的时候前面那个
            『进行中』挡住时间了」——running 态第2行右侧要同时容纳「状态图 + 进行中 + 取消 + 取消中…」，
            宽度不够就把左侧的「开始时间」挤没了。故把**行内二次确认取消**（script/asset running）
            从第2行移到这里。第2行只保留「状态」，时间不再被挤。
            ⚠️ 右上角 `pr-5` 是给**绝对定位的 hover 按钮**（移除/取消视频）预留的；
            那两者与行内取消互斥（移除需 done/failed、视频取消需 video），故按需加 padding，
            否则行内「取消」会离右边缘多空 20px。 */}
        <div className={cn('flex items-center gap-2', (canRemove || isVideoRunning) && 'pr-5')}>
          {/* [v162e-5] 树形展开箭头（仅批量任务 total>1 时出现）：点击就地展开/收起子任务，
              不触发卡片的「跳转到资产库」行为（stopPropagation）。 */}
          {hasChildren || hasSubTasks ? (
            <button
              type="button"
              aria-label={(hasChildren ? treeExpanded : subExpanded) ? '收起子任务' : '展开子任务'}
              aria-expanded={hasChildren ? treeExpanded : subExpanded}
              title={(hasChildren ? treeExpanded : subExpanded) ? '收起子任务' : `展开 ${hasChildren ? task.children!.length : task.subTasks!.length} 个子任务`}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
              onClick={(e) => { e.stopPropagation(); setExpanded(!(hasChildren ? treeExpanded : subExpanded)); }}
            >
              {(hasChildren ? treeExpanded : subExpanded) ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            </button>
          ) : null}
          {/* [V9] 子任务（分镜镜头生成）标记：挂在父任务（分镜生成）之后，说明它还没真完成 */}
          {task.parentId ? <span className="shrink-0 text-[10px] text-muted-foreground" title="分镜生成完成后的后续步骤">↳</span> : null}
          <p className="min-w-0 flex-1 truncate text-xs font-medium text-foreground" title={task.title}>{task.title}</p>
          {/* [v162] 视频任务可跳转：给一个明确的「可点击」提示（否则用户不知道卡片能点） */}
          {canJump && !task.error ? (
            <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="可跳转到该分镜" />
          ) : null}
          {/* [v162e-8] 进行中的分镜/镜头/资产任务：就地二次确认取消（不弹窗）。
              点一下变「确认取消」，再点一次才真取消；4 秒无操作自动还原。
              位置：第1行最右（与状态分离，避免第2行拥挤把时间挤掉）。 */}
          {isCancelableInline ? (
            confirmCancelTask ? (
              <button
                type="button"
                disabled={canceling}
                aria-label="确认取消任务"
                title="确认取消该任务（不可恢复）"
                className="flex h-4 shrink-0 items-center justify-center rounded bg-destructive px-1.5 text-[10px] font-medium text-destructive-foreground hover:bg-destructive/90 disabled:opacity-60"
                onClick={(e) => { e.stopPropagation(); void handleCancelTask(); }}
              >
                {canceling ? '取消中…' : '确认取消'}
              </button>
            ) : (
              <button
                type="button"
                aria-label="取消任务"
                title="取消该生成任务"
                className="flex h-4 shrink-0 items-center justify-center gap-0.5 whitespace-nowrap rounded px-1 text-[10px] font-medium text-destructive hover:bg-destructive/10"
                onClick={(e) => { e.stopPropagation(); setConfirmCancelTask(true); }}
              >
                <Square className="h-2.5 w-2.5" />取消
              </button>
            )
          ) : null}
          {/* [v169] 拆解失败 → 「重试」放在**第1行最右**（与 running 态的「取消」同一个槽位）。
              用户反馈（实测截图）：「时间那里跟失败、重试挤在一起了，要调整一下布局」——
              先前放在第2行右侧，而第2行左边已经有「日期 · 拆解失败」，右边再塞「失败 + 重试」
              在窄侧栏里必然互相挤。语义上 running→取消、failed→重试 是**同一槽位的互斥状态**，
              故与「取消」对齐同放第1行（第1行左边是 truncate 的标题，不会被挤坏）。
              交互：就地直连后端复用同 taskId 重跑，不弹窗、不用重新粘贴链接。 */}
          {canRetryReverse ? (
            <button
              type="button"
              disabled={retrying}
              aria-label="重新拆解"
              title="用原来的来源重新拆解（不用再粘贴链接）"
              className="flex h-4 shrink-0 items-center justify-center gap-0.5 whitespace-nowrap rounded px-1 text-[10px] font-medium text-primary hover:bg-primary/10 disabled:opacity-60"
              onClick={(e) => { e.stopPropagation(); void handleRetryReverse(); }}
            >
              <RotateCcw className={cn('h-2.5 w-2.5', retrying && 'animate-spin')} />
              重试
            </button>
          ) : null}
          {/* [v171] 资产失败 → 「重试」**统一放到第1行最右**（与拆解重试、running 态的「取消」同一槽位）。
              用户要求（2026-10-14）：「所有类型的任务的重试按钮，都要放到一行的右边」。
              原先进在**第2行**状态右侧，与「失败」文案挤在一起；而拆解重试早已在第1行（v169，成因相同：
              第2行左边有「时间 · 失败」、右边再塞状态+重试，窄侧栏必然互挤）。
              现在两类任务的重试位置完全一致：**第1行最右 = 动作槽位**，第2行右侧只剩状态。
              语义：running→取消、failed→重试 是该槽位的互斥状态（与 v169 拆解重试同一设计）。
              交互差异保留：资产点「重试」**开弹窗**（要选具体哪几张图）；拆解是整任务重跑、就地直连。
              ⚠️ 资产 running 且已有失败项时（v162e-6 放宽的入口），本行会同时出现「取消 + 重试」
              —— 语义合理（既可继续跑、也可先补跑失败项），标题是 flex-1 truncate 不会被挤坏。 */}
          {canRetry ? (
            <button
              type="button"
              disabled={retrying}
              aria-label="重试失败项"
              title={`重试失败的 ${task.failedCount ?? ''} 张（已成功的不会重复生成，不重复扣分）`}
              className="flex h-4 shrink-0 items-center justify-center gap-0.5 whitespace-nowrap rounded px-1 text-[10px] font-medium text-primary hover:bg-primary/10 disabled:opacity-60"
              onClick={(e) => { e.stopPropagation(); setRetryOpen(true); }}
            >
              <RotateCcw className={cn('h-2.5 w-2.5', retrying && 'animate-spin')} />
              重试{task.failedCount ? ` ${task.failedCount}` : ''}
            </button>
          ) : null}
          {/* [v194] 剧本生成失败 → 「重试」也放**第1行最右**（同一动作槽位，v171 的统一口径）。
              文案带「N 集」让用户点之前就知道只补跑几集、不重跑全剧（这正是他最关心的钱）。
              判据 canRetryScript 由 useTaskCenter 派生：失败在大纲/分集规划等前置环节时为 false
              —— 那种情况后端会拒绝「只补跑单集」，这里干脆不给按钮。 */}
          {task.canRetryScript ? (
            <button
              type="button"
              disabled={retrying}
              aria-label="重试失败的剧集"
              title={`只补跑失败的 ${task.failedEpisodes?.length ?? 0} 集（已成功的集不会重复生成，不重复扣分）`}
              className="flex h-4 shrink-0 items-center justify-center gap-0.5 whitespace-nowrap rounded px-1 text-[10px] font-medium text-primary hover:bg-primary/10 disabled:opacity-60"
              onClick={(e) => { e.stopPropagation(); void handleRetryScript(); }}
            >
              <RotateCcw className={cn('h-2.5 w-2.5', retrying && 'animate-spin')} />
              重试{task.failedEpisodes?.length ? ` ${task.failedEpisodes.length} 集` : ''}
            </button>
          ) : null}
          {/* [v239] 口播失败 → 「重试」（同一动作槽位；running 时这个槽位是「取消」，互斥） */}
          {canRetryNarration ? (
            <button
              type="button"
              disabled={retrying}
              aria-label="重试口播提示词生成"
              data-testid="task-retry-narration"
              title="用同一份素材重新生成（不用重新上传）"
              className="flex h-4 shrink-0 items-center justify-center gap-0.5 whitespace-nowrap rounded px-1 text-[10px] font-medium text-primary hover:bg-primary/10 disabled:opacity-60"
              onClick={(e) => { e.stopPropagation(); void handleRetryNarration(); }}
            >
              <RotateCcw className={cn('h-2.5 w-2.5', retrying && 'animate-spin')} />
              重试
            </button>
          ) : null}
        </div>
        {/* [v162e-7] 第2行：**左边「开始时间」，右边「状态」**。
            用户要求「不影响主卡的老布局，就把这个状态单独挪到第二行跟开始时间一起，
            不要在像这样相差很大」→ 状态从第1行挪下来与开始时间同行，用 justify-between
            两端对齐：左固定「时间」，右固定状态，中间自然留白。
            [v162e-8] 「取消」按钮已上移到**第1行最右**（用户：「取消任务那个按钮…放在第一行
            最右边，放第二行生成的时候前面那个「进行中」挡住时间了」）。
            [v171] 「重试」按钮也一并上移到**第1行最右**（用户：「所有类型的任务的重试按钮，
            都要放到一行的右边」）→ 本行右侧**只剩状态**，时间不再被挤掉。
            ⚠️ 本行**无条件渲染**（不能挂在 task.startedAt 下）：状态是核心信息，
            没有 startedAt 的任务也必须能看到，否则会「状态凭空消失」（原来状态在第1行是无条件的）。 */}
        <div className="flex min-w-0 items-center justify-between gap-2 text-[10px] text-muted-foreground">
            <div className="flex min-w-0 items-center gap-1">
              {task.startedAt ? <Clock3 className="h-2.5 w-2.5 shrink-0" /> : null}
              {/* [V9] 子任务额外显示后端阶段（如「镜头生成中」）
                  [v162e-7] 用户要求去掉「开始」二字，只留时间（时钟图标已能表达含义） */}
              {task.startedAt ? <span className="whitespace-nowrap">{formatDateTime(task.startedAt)}</span> : null}
              {/* [V11-③] 暂停时进度文案不再显示「镜头生成中」这种进行时措辞，避免自相矛盾
                  [v169] step 与右侧状态**完全重复**时不显示（用户反馈「挤在一起了」）：
                  拆解失败时左边是「日期 · 拆解失败」、右边是「失败」，两处说同一件事。
                  判据：step 恰为「拆解失败」时省略（其它 step 如「下载视频」照常显示）。 */}
              {/* [v239] 口播任务的 step 不放这一行：这一行左边被日期占住，
                  窄侧栏里 step 只剩 26px（实测 clientW=26 / scrollW=57，文案被裁成「· 生」）。
                  它改到第 3 行左侧（那格本来因「无进度」空着），见下方。 */}
              {task.step && !isNarration && !pausedByPipeline && task.step !== '拆解失败'
                ? <span className="ml-1 truncate text-muted-foreground/80">· {task.step}</span> : null}
            </div>
            <span className="flex shrink-0 items-center gap-2">
              {/* 状态图标 + 文案 */}
              <span className="flex shrink-0 items-center gap-1">
                {task.status === 'done'
                  ? <Check className="h-3 w-3 shrink-0 text-success" />
                  : task.status === 'failed' ? <XCircle className="h-3 w-3 shrink-0 text-destructive" />
                    : pausedByPipeline ? <Pause className="h-3 w-3 shrink-0 text-muted-foreground" /> : null}
                <span className={cn('whitespace-nowrap text-[11px] font-medium',
                  pausedByPipeline ? 'text-muted-foreground'
                    : task.cancelled ? 'text-muted-foreground'
                      : task.status === 'running' ? 'text-primary'
                        : task.status === 'failed' ? 'text-destructive' : 'text-success')}>
                  {/* [V12] 用户取消：后端 status=suspended → 显示「已取消」（不是「已完成」） */}
                  {pausedByPipeline ? '已暂停' : task.cancelled ? '已取消' : STATUS_TEXT[task.status]}
                </span>
                {/* [v162e-5] 乐观条目（本地已插、后端未回执）显示「提交中…」*/}
                {task.optimistic ? <span className="whitespace-nowrap text-[10px] text-muted-foreground">提交中…</span> : null}
              </span>
              {/* [v171] 「重试」按钮已上移到**第1行最右**（用户：「所有类型的任务的重试按钮，
                  都要放到一行的右边」）—— 与拆解重试、running 态的「取消」共用同一动作槽位。
                  本行右侧保持「只剩状态」，不再出现按钮。 */}
            </span>
        </div>
        {/* 第3行：进度（左）+ 总耗时（右），两端对齐且均不折行
            [v239] 口播任务不渲染左侧进度：后端没有百分比，
            硬显示一个恒 0% 的进度条会让人以为卡住了。 */}
        {task.startedAt ? (
          <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
            <div className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
              {isNarration ? (
                /* [v239] 口播没有百分比进度 → 这一格让给 step（如「生成中…」/「完成 · 3 段」） */
                task.step ? <span className="truncate" title={task.step}>{task.step}</span> : null
              ) : (
                <>
                  进度 {task.progress}%
                  {live ? <Progress value={task.progress} className="h-1 w-10 shrink-0" /> : null}
                </>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1 whitespace-nowrap">
              <Timer className="h-2.5 w-2.5 shrink-0" />
              {/* [V11-③] live=false（已暂停）时传 updatedAt → Elapsed 停在该时刻，计时器冻结 */}
              总耗时 <Elapsed startedAt={task.startedAt} updatedAt={task.updatedAt} running={live} />
            </div>
          </div>
        ) : null}
      </div>
      {/* [v169] 拆解重试失败的就地提示（如「来源信息已不在本机」「上传文件已过期」）。
          渲染在卡片**外面**：卡片是 h-[76px] overflow-hidden，塞进去会被裁掉。
          ⚠️ 不弹 toast/弹窗（用户硬性要求）—— 失败原因连同「怎么办」直接写在卡片下方。 */}
      {reverseRetryError ? (
        <p className="mt-1 rounded border border-destructive/30 bg-destructive/5 px-1.5 py-1 text-[10px] leading-snug text-destructive">
          {reverseRetryError}
        </p>
      ) : null}
      {/* [v194] 剧本重试失败的就地提示（同 reverseRetryError 口径：不弹 toast，
          原因连「怎么办」直接写在卡片下方，渲染在卡片外避免被 h-[76px] overflow-hidden 裁掉）。
          典型失败：缺大纲快照（需整单重跑）/ 积分不足 / 该项目已有任务在跑。 */}
      {scriptRetryError ? (
        <p className="mt-1 rounded border border-destructive/30 bg-destructive/5 px-1.5 py-1 text-[10px] leading-snug text-destructive">
          {scriptRetryError}
        </p>
      ) : null}
      {/* [v239] 口播重试失败的就地提示（同口径：不弹 toast，原因直接写卡片下方） */}
      {narrationRetryError ? (
        <p className="mt-1 rounded border border-destructive/30 bg-destructive/5 px-1.5 py-1 text-[10px] leading-snug text-destructive">
          {narrationRetryError}
        </p>
      ) : null}
      {/* [v162e-5] 任务树子项：渲染在卡片**外面**——卡片本身是 h-[76px] overflow-hidden，
          塞进去会被裁掉。展开后每个子项一行，带树形连接线。
          子项不单独发请求（children 由列表接口一次带全），展开零延迟。 */}
      {hasChildren && treeExpanded ? (
        <div className="mt-1 space-y-0.5 rounded-md border border-border/60 bg-muted/30 px-1 py-1">
          {task.children!.map((c) => <TaskChildRow key={c.id} child={c} />)}
        </div>
      ) : null}
      {/* [v184] 五阶段子任务行：父卡「剧本生成（五阶段）」展开后逐条列出 5 个阶段。
          与上面 asset 子项的区别：这里是**真实子任务行**（TaskItem），
          所以能看到各自的进度（1/1、3/10）与阶段文案，而不是只有状态。
          渲染在卡片外面（卡片 h-[76px] overflow-hidden 会裁掉）。 */}
      {hasSubTasks && subExpanded ? (
        <div className="mt-1 space-y-0.5 rounded-md border border-border/60 bg-muted/30 px-1 py-1">
          {task.subTasks!.map((c) => <SubTaskRow key={c.id} item={c} />)}
        </div>
      ) : null}
      {/* [v162e-6] 失败子项重试弹窗：父卡「重试」按钮打开，单条/全部重试都在弹窗内完成 */}
      <RetryItemsDialog
        open={retryOpen}
        onOpenChange={setRetryOpen}
        task={task}
        onRetryOne={handleRetryItem}
        onRetryAll={handleRetryAllFailed}
        onReload={() => void refreshTasksNow()}
      />
      {canRemove ? (
        <button
          type="button"
          aria-label="移除任务"
          title="移除（不再显示）"
          className="absolute right-1.5 top-1.5 hidden h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-destructive/10 hover:text-destructive group-hover:flex"
          onClick={(e) => { e.stopPropagation(); hideTask(task.id); }}
        >
          <X className="h-3 w-3" />
        </button>
      ) : null}
      {/* [v80n] 进行中的视频任务：显示「取消」按钮（点击卡片不触发） */}
      {isVideoRunning && (
        <button
          type="button"
          aria-label="取消视频任务"
          title="取消该视频生成任务（已扣积分将退回）"
          className="absolute right-1.5 top-1.5 hidden h-5 w-5 items-center justify-center rounded text-destructive hover:bg-destructive/10 group-hover:flex"
          onClick={(e) => { e.stopPropagation(); setCancelOpen(true); }}
        >
          <Square className="h-3 w-3" />
        </button>
      )}
      {open ? (
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-destructive" /> 失败详情
              </DialogTitle>
              <DialogDescription>
                {TYPE_LABEL[task.type]} · {task.title}
              </DialogDescription>
            </DialogHeader>
            <div className="max-h-72 overflow-auto rounded-md border border-destructive/30 bg-destructive/5 p-3">
              <p className="break-all whitespace-pre-wrap text-xs leading-relaxed text-destructive">
                {task.error || '（无错误信息）'}
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => { hideTask(task.id); setOpen(false); }}>移除该记录</Button>
              <Button size="sm" onClick={() => setOpen(false)}>关闭</Button>
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
      {/* [v80n] 取消视频任务二次确认 */}
      <AlertDialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-balance">取消视频生成任务？</AlertDialogTitle>
            <AlertDialogDescription className="text-pretty">
              将停止「{task.title}」的生成并重置分镜为待生成状态，已扣积分将原路退回。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={canceling}>暂不取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleCancel()} disabled={canceling} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {canceling ? '取消中…' : '确认取消'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
});

/* [V10] 一键流程分组：把同一 pipelineId 的各阶段任务折叠到一个可暂停/继续的块里。
   用户要求「每一步的任务右边的任务列表都要显示」——阶段任务本身照常列出，
   这里额外给它们一个流程头（含流程图 id、当前阶段、暂停/继续按钮）。 */
const PipelineGroup: React.FC<{ pipelineId: string; tasks: TaskItem[] }> = ({ pipelineId, tasks }) => {
  const first = tasks[0];
  const status = first?.pipelineStatus ?? 'running';
  const stage = first?.pipelineStage ?? '';
  const [busy, setBusy] = useState(false);
  /* [V12] 取消需二次确认：按用户偏好不弹窗，按钮就地变成「确认取消」，再点一次才执行。
     任何其他操作或 4 秒无操作都会自动还原，避免误触后长时间停在危险态。 */
  const [confirmCancel, setConfirmCancel] = useState(false);
  const running = status === 'running';
  const paused = status === 'paused';
  const cancelled = status === 'cancelled';
  /* 取消是终结态，不再提供任何操作按钮 */
  const cancellable = !cancelled && status !== 'done' && status !== 'failed';
  useEffect(() => {
    if (!confirmCancel) return;
    const t = setTimeout(() => setConfirmCancel(false), 4000);
    return () => clearTimeout(t);
  }, [confirmCancel]);

  /* 阶段按后端固定链路排序（storyboard→lens→asset→prompt→video），
     时间戳并列时也不会乱序；任务标题带「一键·」前缀，去掉后再匹配。 */
  const stageIndexOf = (t: TaskItem) => {
    const label = t.title.replace(/^一键·/, '');
    const idx = Object.values(PIPELINE_STAGE_LABEL).indexOf(label);
    return idx < 0 ? 99 : idx;
  };
  const sorted = [...tasks].sort((a, b) => stageIndexOf(a) - stageIndexOf(b));

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); }
    catch (e) { toast.error(e instanceof Error ? e.message : '操作失败'); }
    finally { setBusy(false); }
  };

  return (
    <div className="rounded-md border border-primary/30 bg-primary/5 p-1.5">
      <div className="mb-1.5 flex items-center gap-1.5 px-1">
        <Sparkles className="h-3 w-3 shrink-0 text-primary" />
        <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-primary">
          一键生成 · {PIPELINE_STAGE_LABEL[stage] ?? stage}
        </span>
        <span className={cn('shrink-0 whitespace-nowrap text-[10px] font-medium',
          running ? 'text-primary' : paused ? 'text-accent-foreground' : cancelled ? 'text-muted-foreground' : status === 'failed' ? 'text-destructive' : 'text-success')}>
          {running ? '进行中' : paused ? '已暂停' : cancelled ? '已取消' : status === 'failed' ? '失败' : '已完成'}
        </span>
        {running ? (
          <Button size="sm" variant="outline" className="h-5 shrink-0 px-1.5 text-[10px]"
            disabled={busy} onClick={() => void act(() => pausePipeline(pipelineId))}>暂停</Button>
        ) : paused ? (
          <Button size="sm" variant="outline" className="h-5 shrink-0 px-1.5 text-[10px]"
            disabled={busy} onClick={() => void act(() => resumePipeline(pipelineId))}>继续</Button>
        ) : null}
        {cancellable ? (
          confirmCancel ? (
            <Button size="sm" variant="destructive" className="h-5 shrink-0 px-1.5 text-[10px]"
              disabled={busy}
              onClick={() => void act(async () => { await cancelPipeline(pipelineId); setConfirmCancel(false); })}>
              确认取消
            </Button>
          ) : (
            <Button size="sm" variant="ghost" className="h-5 shrink-0 px-1.5 text-[10px] text-muted-foreground hover:text-destructive"
              disabled={busy} onClick={() => setConfirmCancel(true)}>取消</Button>
          )
        ) : null}
      </div>
      {/* [V11-③] 暂停时给出「停在哪」的确切位置，让用户确认流程真的停住了
          （后端是边界暂停：进行中的那一个分镜会跑完才停，所以文案要讲清这一点） */}
      {paused ? (
        <p className="mb-1.5 px-1 text-[10px] leading-relaxed text-muted-foreground">
          已停在「{PIPELINE_STAGE_LABEL[stage] ?? stage}
          {first?.pipelineStageTotal ? ` ${first.pipelineStageDone ?? 0}/${first.pipelineStageTotal}` : ''}」。
          进行中的单个分镜会跑完才停，点「继续」从断点接着跑。
        </p>
      ) : null}
      {/* [V12] 取消提示：讲清「不可恢复」「退什么钱」，避免用户误以为能撤销 */}
      {confirmCancel ? (
        <p className="mb-1.5 px-1 text-[10px] leading-relaxed text-destructive">
          取消后不可恢复。未出片的视频会退回积分，已生成的分镜/镜头与已出片成片保留。
        </p>
      ) : null}
      <div className="space-y-1.5">
        {sorted.map((t) => <TaskCard key={t.id} task={t} />)}
      </div>
    </div>
  );
};

export const TaskCenter: React.FC<{ groups: TaskGroups; loading?: boolean }> = ({ groups, loading }) => {
  /* [v76l] 用户要求：成功/失败**不再分组**展示，全部混在一个列表里，按开始时间**倒序**（最新的在最上面）。
     [v136] 只显示最近 20 条（历史任务累积数百条后新任务虽排第一但被 VirtualList 吞掉）。
     [v146-P0] 关键修复：排序此前用**原始字符串**比大小，而后端 fmtCn 格式为 `yyyy/M/d H:mm:ss`（月/日不零填充），
     导致 "2026/9/9" 被判为大于 "2026/10/7" → 9 月旧任务占据前 20 名，
     **新提交的视频任务被 slice(0,20) 直接丢弃**——这正是「提交后不马上出现」
     以及「任务越多越不出现（旧任务越多，新任务越挤不进来）」的同一根因。
     现统一走 sortDescByStart（解析真实时间戳）；且不再硬编码截断，
     由外层滚动容器承载，避免"任务多时看不到"。 */
  const LIMIT = 200;
  const items = useMemo(
    () => [...groups.running, ...groups.done, ...groups.failed].sort(sortDescByStart).slice(0, LIMIT),
    [groups],
  );
  /* [v184] 父子任务折叠（五阶段）：已折叠进父卡的子任务**不再单独占位**。
     折叠本身在 useTaskCenter 里做（它能看到「父任务是否也在本列表」这一信息，
     TaskCenter 只有分组后的数据，判断不了）—— 这里只负责过滤掉标记项。
     用 id 去重而不是新造一个 groups，是为了让 TaskItem.groups 之外的所有既有逻辑不变。 */
  const foldedIds = useMemo(
    () => new Set(items.filter((it) => it.folded).map((it) => it.id)),
    [items],
  );
  const topItems = useMemo(() => items.filter((it) => !it.folded), [items, foldedIds]);
  /* [V10] 拆成「属于一键流程的」与「独立任务」两部分：前者按 pipelineId 归组，
     后者保持原有平铺（避免影响既有任务展示）。 */
  const { pipelineGroups, looseItems } = useMemo(() => {
    const grouped = new Map<string, TaskItem[]>();
    const loose: TaskItem[] = [];
    for (const it of topItems) {
      if (it.pipelineId) {
        const arr = grouped.get(it.pipelineId);
        if (arr) arr.push(it);
        else grouped.set(it.pipelineId, [it]);
      } else {
        loose.push(it);
      }
    }
    return { pipelineGroups: [...grouped.entries()], looseItems: loose };
  }, [topItems]);
  /* [V15] 修「一键生成任务永远置顶」：
     此前渲染是**写死的两段**（先 pipelineGroups 全部、再 looseItems 全部），
     于是无论普通任务多新，都被压在一键生成块的下方 —— 用户体感「新任务没出现/排在下面」。
     现改为把「流程块」与「独立任务」合成**一个列表统一按开始时间倒序**混排；
     流程块参与排序的时间取它内部**最新**一条任务的时间（流程推进时新阶段会把它自然顶上去）。 */
  const entries = useMemo(() => {
    const pl = pipelineGroups.map(([pid, list]) => ({
      kind: 'pipeline' as const,
      pid,
      list,
      ts: list.reduce((m, t) => Math.max(m, toTime(t.startedAt || t.updatedAt)), 0),
    }));
    const ls = looseItems.map((t) => ({
      kind: 'task' as const,
      item: t,
      ts: toTime(t.startedAt || t.updatedAt),
    }));
    return [...pl, ...ls].sort((a, b) => b.ts - a.ts);
  }, [pipelineGroups, looseItems]);
  if (loading && items.length === 0) {
    return <p className="py-8 text-center text-xs text-muted-foreground">加载中…</p>;
  }
  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 py-8 text-center">
        <Sparkles className="h-6 w-6 text-muted-foreground" />
        <p className="text-xs text-muted-foreground">暂无任务</p>
        <p className="text-[11px] leading-relaxed text-muted-foreground/80">
          生成剧本 / 分镜 / 视频 / 配音后<br />进度会显示在这里
        </p>
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      {/* [V10] 属于一键流程的任务按流程分组（带暂停/继续），其余任务照常平铺。
          用户要求「每一步的任务右边的任务列表都要显示」——阶段任务全部保留，
          只是被折叠进对应的流程块里，一眼能看出「同一次一键生成跑到哪一步了」。
          [v146-P0] 上限放宽到 200：外层是固定高度滚动容器（100vh-4rem），
          任务再多也只在容器内滚动、不会撑高页面，因此无需靠截断控制高度。
          [V15] 流程块与独立任务**混排在一处**按时间倒序（不再是「一键生成全在前、普通任务全在后」）。 */}
      {entries.map((e) => (
        e.kind === 'pipeline'
          ? <PipelineGroup key={e.pid} pipelineId={e.pid} tasks={e.list} />
          : <TaskCard key={e.item.id} task={e.item} />
      ))}
    </div>
  );
};