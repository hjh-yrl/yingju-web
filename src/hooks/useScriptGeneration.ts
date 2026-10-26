/* v45(任务2)/v46(任务3)/v48(任务1): 剧本生成 Hook —— 实时进度，支持取消
   - v46: 首次创建 script_tasks 行，每批 PATCH 进度，完成/失败更新状态，供任务侧栏追踪
   - v48(任务1): 去掉 5 集一批的分批逻辑——一次调用生成全部计划集数（后端本就支持 totalEpisodes=N
     单次生成），避免多次接口调用叠加失败率与重复扣费
   [v190] 剧本生成弹窗退化为纯设置表单后，本 Hook 的 `progress` 不再渲染到任何地方
     （进度只由 TaskCenter 展示，它自己轮询 listScriptTasks）。
     `pollUntilDone` 仍然是**载荷路径**：它决定何时回调 onComplete（刷新剧本列表）、
     以及成功/失败/取消的收尾语义，不能因为「界面不显示了」就删掉。
     `cancel` / `reset` 已无外部调用点（弹窗里的取消/关闭入口都删了），保留为 Hook API 备用。 */
import { useCallback, useRef, useState } from 'react';
import { api } from '@/services/api';
/* [v191] 剧本任务提交后立刻出现在任务中心（乐观插入 + 强拉），见 useTaskCenter 注释 */
import { insertOptimisticScriptTask, refreshTasksNow } from '@/hooks/useTaskCenter';
import type { Episode } from '@/types';
import { isAbortError } from '@/lib/apiError';
import type { GenProgressState } from '@/components/common/GenerationProgress';

/** 轮询间隔：任务中心热路径本来就在 5s 轮询，这里保持一致，避免两套节奏互相打架 */
const POLL_INTERVAL_MS = 5_000;
/** 轮询上限（毫秒）。五阶段按集循环，50 集实测可达 22-28 分钟，给足 60 分钟再判超时。 */
const POLL_TIMEOUT_MS = 60 * 60 * 1000;

interface PollResult {
  status: string;
  done: number;
  error: string;
}

/**
 * [v184] 轮询五阶段异步任务直到终态。
 *
 * <p>为什么不用「本地计时器猜超时」而是查任务表：任务表的状态是**后端在真实节点上写的**
 * （收尾成功写 done、任何异常写 failed），比前端计时准；而且失败原因也只有后端知道。
 * 这里只在「长时间拿不到任务行」时才用超时兜底（防任务行被清理导致的无限轮询）。
 *
 * <p>🔴 终态判据必须包含 failed：只判 done 会让失败任务永远转圈（用户看到的现象是
 * 「一直生成中」，而不是「失败了可以重试」）。
 */
async function pollUntilDone(
  taskId: string,
  total: number,
  cancelledRef: React.RefObject<boolean>,
  onTick: (phase: string, done: number) => void,
): Promise<PollResult> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  // 首轮稍等再查：任务刚提交，立刻查到的是「排队中」，没有信息量
  await new Promise((res) => setTimeout(res, 1500));
  while (Date.now() < deadline) {
    if (cancelledRef.current) {
      return { status: 'suspended', done: 0, error: '' };
    }
    try {
      const r = await api.listScriptTasks();
      const cur = r.tasks.find((t) => t.id === taskId);
      if (cur) {
        const done = Number(cur.done) || 0;
        const step = (cur.currentStep || '').trim();
        onTick(step || `生成中 ${done}/${total}`, done);
        if (cur.status === 'done') {
          return { status: 'done', done, error: '' };
        }
        if (cur.status === 'failed') {
          return { status: 'failed', done, error: (cur.error || '').trim() };
        }
        if (cur.status === 'suspended') {
          return { status: 'suspended', done, error: '已取消' };
        }
      } else {
        onTick('等待任务开始…', 0);
      }
    } catch {
      /* 单次查询失败（断网/后端重启）不中止轮询：长任务期间抖动是常态，
         真正的失败由任务表的 failed 终态反映，不由「查不到」反映。 */
    }
    await new Promise((res) => setTimeout(res, POLL_INTERVAL_MS));
  }
  return { status: 'failed', done: 0, error: '任务超时未完成，请在任务中心查看最新状态' };
}

export function useScriptGeneration(onComplete: (eps: Episode[], assetStarted?: boolean) => void) {
  const [progress, setProgress] = useState<GenProgressState | null>(null);
  const cancelledRef = useRef(false);
  const taskIdRef = useRef<string | null>(null);

  const patchTask = useCallback(async (patch: { done?: number; currentStep?: string; status?: string; error?: string }) => {
    if (!taskIdRef.current) return;
    try { await api.updateScriptTask(taskIdRef.current, patch); } catch { /* 静默：进度更新失败不阻断生成 */ }
  }, []);

  const start = useCallback(
    async (projectId: string, total: number, model?: string, continuation?: boolean, autoAsset?: boolean, assetModel?: string) => {
      cancelledRef.current = false;
      let lastEps: Episode[] = [];
      /* v57-BugFix: autoAssetStarted 需在 try 块外可见——原写法 `onComplete(lastEps, !!r.autoAssetStarted)`
         里的 r 是 try 内 const（块级作用域），tsc 报 TS2304，运行时抛 ReferenceError →
         onComplete 不触发（剧本列表不刷新、自动资产提示丢失）。改为外部变量承接。 */
      let autoAssetStarted = false;
      /* v46(任务3): 创建 script_tasks 行 */
      let createdTaskId: string | null = null;
      try {
        /* [v58c-问题1] 第 4 参为任务标题（剧本生成）；第 3 参仍是模型名 */
        const created = await api.createScriptTask(projectId, total, model, '剧本生成');
        createdTaskId = created.task.id;
        taskIdRef.current = created.task.id;
      } catch { taskIdRef.current = null; }
      /* [v191] 用户要求「点击自动生成按钮，任务要直接出现在(右侧)任务列表」。
         任务行已在上面落库，但**没有任何东西通知任务中心** —— 它只能等自己那轮
         15s/5s 定时轮询，用户看到的是「提交完了列表空着，刷新才出现」。
         这里先**同步乐观插入**（0ms 可见），再强拉一次真实数据；
         id 用后端真实 taskId 组 `script-<id>`，因此后续轮询是**同 key 原地覆盖**，不会重复。
         ⚠️ 放在 try 外面：登记任务失败就已经没东西可插，且这样写**不可能把已拿到的 taskId 置空**
         （乐观插入与 taskIdRef 是两个独立的关注点，不该共用同一个 catch）。 */
      if (createdTaskId) {
        insertOptimisticScriptTask({ taskId: createdTaskId, total, projectId });
        /* 立刻强拉一次（绕过 busy、不等当前轮询周期）。不 await —— 乐观条目已经渲染出来了，
           await 只会把「可见」推迟一个 HTTP 往返，而下方还有长耗时调用要跑。 */
        void refreshTasksNow();
      }
      setProgress({ phase: '正在调用 LLM…', done: 0, total, percent: 0, finished: false });
      await patchTask({ done: 0, currentStep: '正在调用 LLM…', status: 'running' });
      if (cancelledRef.current) {
        await patchTask({ status: 'failed', currentStep: '已取消' });
        setProgress((p) => (p ? { ...p, phase: '已取消', finished: true } : p));
        return;
      }
      const step = `正在生成 1-${total} 集`;
      setProgress({ phase: step, done: 0, total, percent: 0, finished: false });
      await patchTask({ done: 0, currentStep: step, status: 'running' });
      try {
        /* v48(任务1): 一次性生成全部计划集数，单次接口调用（不再分批，降低多次接口失败率）
           v52: 透传 autoAsset / assetModel（自动资产生成开关与图像模型）
           [v182][bugfix] 透传 taskId：让**后端**在落库成功那一刻自己把 script_tasks 置 done。
           此前只靠下方 patchTask 收尾，一旦这次 HTTP 往返中断（LLM 实测 130s+，长响应被截断），
           收尾永远不执行 → 任务永久 running、updated_at 冻住（用户实测「剧本生成完了任务没结束」）。
           后端 ScriptGenService 是「有 taskId 才接管状态回写」，故必须传。
           [v184] 五阶段工作流下后端改为**异步受理**：立即返回 running=true + taskId，
            此时 episodes 为空 —— 不能当成「生成完成」收尾，要转入轮询任务中心。
            为什么必须异步：五阶段 = 23+ 次 LLM 调用（Step3/Step4 按集循环），
            10 集约 6 分钟，同步等必然被截断。 */
        const r = await api.generateScriptBatch(projectId, {
          model, continuation: !!continuation, count: total, autoAsset, assetModel,
          taskId: taskIdRef.current ?? undefined,
        });
        if (cancelledRef.current) return;

        if (r.running) {
          /* 异步受理成功：后台在跑，前端转为轮询任务中心。
             轮询判据只用父任务的 status（后端在五阶段收尾/失败时都会写终态），
             不依赖任何本地的超时猜测 —— 否则会误判「跑太久 = 失败」。 */
          const pollTaskId = r.taskId ?? taskIdRef.current;
          setProgress({
            phase: '剧本生成中（可在任务中心看进度）',
            done: 0,
            total,
            percent: 5,
            finished: false,
          });
          if (!pollTaskId) {
            setProgress((p) => (p ? { ...p, phase: '已提交，请在任务中心查看进度', finished: true } : p));
            return;
          }
          taskIdRef.current = pollTaskId;
          const final = await pollUntilDone(pollTaskId, total, cancelledRef, (phase, done) => {
            setProgress({ phase, done, total, percent: Math.min(95, Math.round((done / Math.max(1, total)) * 90) + 5), finished: false });
          });
          if (cancelledRef.current) return;
          if (final.status === 'failed') {
            setProgress((p) => (p ? { ...p, phase: '生成失败', error: final.error || '剧本生成失败', finished: true } : p));
            return;
          }
          /* [v190] 新增 suspended 分支。此前只有 failed 被特判，suspended 会**穿透**到下面的
             「已生成 N/N 集 + onComplete」→ 用户取消后前端反而弹「生成成功：共 N 集」。
             以前这条路径被掩盖了：弹窗里有「取消任务」按钮，走的是前端 cancelledRef（上面那句
             `if (cancelledRef.current) return`）先返回，后端写的 suspended 根本轮不到。
             [v190] 弹窗退化为纯设置表单后，「任务中心」成为**唯一**取消入口
             （TaskCenter 的 cancelScriptTask → 后端把任务置 suspended）→ 这条路径变成主路径，
             必须在这里静默收尾：不报成功、也不报失败（用户自己取消的，不该出现任何提示）。 */
          if (final.status === 'suspended') {
            setProgress((p) => (p ? { ...p, phase: '已取消', finished: true } : p));
            return;
          }
          setProgress({
            phase: `已生成 ${final.done}/${total} 集`,
            done: final.done,
            total,
            percent: 100,
            finished: true,
          });
          /* [v184] 异步路径下集列表由调用方自己重新拉取（此处不持有最新集数据）。
             传一个空数组 + true，让上层按「重新加载剧集」处理，而不是拿旧数据渲染。 */
          onComplete([], true);
          return;
        }

        lastEps = r.episodes;
        autoAssetStarted = !!r.autoAssetStarted;
        setProgress({
          phase: `已生成 ${r.actualEpisodes}/${total} 集`,
          done: r.actualEpisodes,
          total,
          percent: 100,
          finished: true,
        });
        await patchTask({ done: r.actualEpisodes, currentStep: '生成完成', status: 'done' });
      } catch (e) {
        /* [v182][bugfix] 🔴 原实现 `if (isAbortError(e)) return;` 会把**网络中断**也当成
           「用户主动取消」而直接返回 —— 连 failed 都不写，任务就永远卡在 running。
           中断 ≠ 取消：只有 cancelledRef（用户真点了取消）才该静默返回；
           其余异常一律回写 failed，让任务列表如实显示失败原因、用户能重试。 */
        if (cancelledRef.current) return;
        const msg = isAbortError(e) ? '生成请求已中断，请重试' : (e instanceof Error ? e.message : '剧本生成失败');
        await patchTask({ status: 'failed', currentStep: '生成失败', error: msg });
        setProgress((p) => (p ? { ...p, phase: '生成失败', error: msg, finished: true } : p));
        return;
      }
      if (cancelledRef.current) return;
      setProgress({ phase: `生成完成，共 ${lastEps.length} 集`, done: lastEps.length, total, percent: 100, finished: true });
      /* v51(自动资产): 剧本生成成功后的 autoAssetStarted 透传给调用方（可提示自动资产已开始）
         v57-BugFix: 改用外部变量 autoAssetStarted（原 r 越界不可见） */
      onComplete(lastEps, autoAssetStarted);
    },
    [onComplete, patchTask],
  );

  const cancel = useCallback(() => {
    cancelledRef.current = true;
  }, []);

  const reset = useCallback(() => {
    cancelledRef.current = false;
    taskIdRef.current = null;
    setProgress(null);
  }, []);

  return { progress, start, cancel, reset };
}