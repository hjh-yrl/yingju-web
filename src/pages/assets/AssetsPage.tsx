/* v43 变更：资产生成（创建/批量）接入上游429友好提示+渠道繁忙橙色条 */
/* v32: 资产库页——生成资产支持选择图像模型（任务5）+「自动生成」批量按钮与任务轮询（任务8） */

import { AlertCircle, Boxes, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Clock3, Download, FolderInput, Link as LinkIcon, Loader2, MapPin, Maximize2, Plus, RefreshCw, Search, Sparkles, Trash2, Undo2, Upload, User, UserSquare, Wand2, Wrench, X } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { ChannelBusyBanner } from '@/components/common/ChannelBusyBanner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { ReuseAssetsDialog } from '@/components/assets/ReuseAssetsDialog';  /* [v274] 跨项目复用 */
import { insertOptimisticAssetTask, refreshTasksNow } from '@/hooks/useTaskCenter'; // [v162] 自动生成后立刻挂到任务列表 / [v162e-5] 毫秒级乐观插入
import { handleGenerateError } from '@/lib/apiError';
import { cn, getScrollContainer, scrollContainerToElement, scrollContainerToTop } from '@/lib/utils';
import { AssetStudioPanel } from '@/pages/assets/AssetStudioPanel';
import { api } from '@/services/api';
import type { Asset, AssetImage, AssetKind, AssetReference, CatalogModel } from '@/types';

const KINDS: AssetKind[] = ['场地', '人物', '道具'];
const kindIcon: Record<AssetKind, React.ElementType> = { 场地: MapPin, 人物: User, 道具: Wrench };
/* [v72] 左侧导航 / 中间分组标题（三大块：场地资产 / 角色资产 / 道具资产） */
const GROUP_TITLE: Record<AssetKind, string> = { 场地: '场地资产', 人物: '角色资产', 道具: '道具资产' };

/** [v205] 卡片图区「按年龄段分块」用的单块数据（一个年龄段一块） */
type AgeCell = {
  ageId: string;
  /* [v208] 该年龄段资产本体：全屏查看器只取**这个年龄段**的图，不把整个角色的图混在一起 */
  age: Asset;
  /* 该年龄段下各造型的图（一个造型一张，用于块内切换条） */
  shots: string[];
  /* 点这一块时进入制作页的目标资产：优先该年龄的主造型（进去即选中主造型） */
  mainAsset: Asset;
};

/* [v205] 主造型口径与制作页 `AssetStudioPanel.pickMainLook` 保持一致：
   ① 名称/描述就是「主造型」② 已批准且有图 ③ 任意有图 ④ 首个 */
function pickMainLook(list: Asset[]): Asset | null {
  if (!list.length) return null;
  return list.find((l) => (l.name || '').trim() === '主造型' || (l.description || '').trim() === '主造型')
    ?? list.find((l) => l.reviewStatus === 'approved' && l.imageUrl)
    ?? list.find((l) => l.imageUrl)
    ?? list[0]
    ?? null;
}

export const AssetsPage: React.FC = () => {
  const [scope, setScope] = useState<'my' | 'public'>('my');
  const [kind, setKind] = useState<AssetKind>('场地');
  const [assets, setAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);

  /* [v72] 左侧资产导航：三大分类展开状态 + 点击定位后的短暂高亮 */
  /* [v72d] 展开状态持久化到 localStorage（与导航/任务栏折叠偏好一致，刷新后保持） */
  const [openGroups, setOpenGroups] = useState<Record<AssetKind, boolean>>(() => {
    try {
      const raw = localStorage.getItem('yingju_asset_groups');
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Record<AssetKind, boolean>>;
        return { 场地: parsed.场地 ?? true, 人物: parsed.人物 ?? true, 道具: parsed.道具 ?? true };
      }
    } catch { /* 忽略解析异常，回退默认全展开 */ }
    return { 场地: true, 人物: true, 道具: true };
  });
  /* [v178-优化2] 资产导航搜索：按资产名称模糊匹配，仅显示有命中的分组 + 命中的资产项，
     搜索期间强制组展开（不影响 openGroups 的持久化状态，清空搜索后恢复） */
  const [assetNavSearch, setAssetNavSearch] = useState('');
  /* [v162d] highlightId（滚动定位短暂高亮）已随 scrollToAsset 删除，见上方说明 */
  /* [v162] 「一键审核」请求中态（批量批准当前筛选下的草稿资产） */
  const [batchReviewing, setBatchReviewing] = useState(false);
  /* [v72] 中间内容滚动容器（点击导航项时滚动到对应卡片/分组） */
  const contentRef = useRef<HTMLDivElement | null>(null);

  /* 创建弹窗 */
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  /* [v127] form 增加 projectId：新增/上传资产时显式选择归属项目。
     默认取当前页面项目筛选（projectFilter 在本组件稍后声明，故此处只给空值，
     由打开弹窗处 setForm 时补上），空串 = 不归属（全局我的素材，所有项目都能选到）。 */
  const [form, setForm] = useState<{ kind: AssetKind; name: string; description: string; tags: string; visibility: 'private' | 'public'; projectId: string }>({
    kind: '场地', name: '', description: '', tags: '', visibility: 'private', projectId: '',
  });

  /* v32: 图像模型下拉（任务5）——生成资产时选择模型，未配置 key 的渠道标注"演示" */
  /* [v73o] 去掉「默认模型」选项，加载后默认选中列表第一个 */
  /* [v162e-6] 🔴 修 bug：原先裸取 list[0]，而后端 /models/available 未按 is_default 排序，
     列表首项是 doubao-seedream-5-0-flash（用户明确要求「测试图片生成用默认的图片生成模型，
     不要用 seedream」）。改为**优先 is_default=1**，没有才退第一个 —— 与后端
     AssetGenService 的模型选取顺序（参数 > image 默认 > 首个可用）保持一致。 */
  const [assetModel, setAssetModel] = useState('');
  const [imageModels, setImageModels] = useState<CatalogModel[]>([]);
  useEffect(() => {
    api.availableModels('image').then((r) => {
      const list = r.models ?? [];
      setImageModels(list);
      if (list.length > 0) {
        const preferred = (list.find((m) => m.isDefault) ?? list[0]).code;
        setAssetModel((prev) => (prev ? prev : preferred));
        setRegenModel((prev) => (prev ? prev : preferred));
        setAutoModel((prev) => (prev ? prev : preferred));
      }
    }).catch(() => setImageModels([]));
  }, []);

  /* v32: 项目批量自动生成（任务8）——选择项目 + 轮询任务进度 */
  const [autoOpen, setAutoOpen] = useState(false);
  const [autoStarting, setAutoStarting] = useState(false);
  /* v43(任务2): 上游渠道繁忙标记 */
  const [channelBusy, setChannelBusy] = useState(false);
  const [autoTaskId, setAutoTaskId] = useState<string | null>(null);
  const [autoTask, setAutoTask] = useState<{ status: string; total: number; done: number; failed: number; assets: { id: string; kind: string; name: string; status: string; imageUrl: string; error: string }[]; error: string } | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /* 项目列表（自动生成需选择项目） */
  const [projects, setProjects] = useState<{ id: string; name: string; sceneCount: number }[]>([]);
  const [autoProjectId, setAutoProjectId] = useState('');
  /* [v162-2] 上一轮加载候选时的项目 id。用于区分「候选真的为空」与「刚切项目、还在加载」，
     避免把加载中的空列表误渲染成「暂无可生成的资产」。 */
  const [candidatesFor, setCandidatesFor] = useState('');
  /* [v162-2] 空候选文案分因用：当前所选项目的幕数（0 = 还没生成剧本） */
  const autoProjectSceneCount = projects.find((p) => p.id === autoProjectId)?.sceneCount ?? 0;
  /* [v170] 默认项目选择口径（「自动生成」与「资产抽取」共用，两处必须一致）。
     优先级（高→低）：
       ① URL 带的 projectId（用户从项目列表「资产管理」入口进来，意图最明确）；
       ② 第一个有剧本（幕数 > 0）的项目；
       ③ 列表首项。
     ⚠️ **绝不**用「列表首项」当首选：/projects 是 created_at DESC，首项 = 最新创建的项目，
     而新建项目往往还没生成剧本（0 幕）→ 候选必然为空。用户 2026-10-14 报的
     「资产点击自动抽取的时候，没有选中当前的项目，而是默认第一个」就是这个成因
     （「资产抽取」按钮原先写死 projects[0]，连 URL 传进来的当前项目都丢掉了）。 */
  const pickDefaultProjectId = (list: { id: string; sceneCount: number }[]) => {
    const fromUrl = list.find((p) => p.id === urlProjectId);
    return (fromUrl ?? list.find((p) => p.sceneCount > 0) ?? list[0]!).id;
  };
  /* [v73o] 图像模型去掉「默认模型」选项，加载后默认选中列表第一个 */
  const [autoModel, setAutoModel] = useState('');
  /* [v118] 资产抽取弹窗（选项目 + 勾选候选，只建记录不生成图片） */
  const [extractOpen, setExtractOpen] = useState(false);
  const [extractProjectId, setExtractProjectId] = useState('');
  const [extractStarting, setExtractStarting] = useState(false);
  /* [v274] 跨项目复用对话框 */
  const [reuseOpen, setReuseOpen] = useState(false);
  /* v68: 资产按项目筛选 */
  const [searchParams] = useSearchParams();
  const [projectFilter, setProjectFilter] = useState(searchParams.get('projectId') ?? '');
  /* [v162-2] URL 里的项目 id。用户从「项目列表 → 操作 → 资产管理」进来时带着它（`/assets?projectId=X`），
     「自动生成」弹窗必须优先沿用它 —— 见下方 autoOpen effect。 */
  const urlProjectId = searchParams.get('projectId') ?? '';
  /* [v162d] 同步 URL 参数 → 筛选状态。原先只在挂载时用 useState 初始化器读一次，
     导致「已在资产库页面时，再从别处带 ?projectId=xxx 进来」筛选不更新（改用 SPA 路由跳转时
     组件不重新挂载）。用户优化点1 就是这条：从项目列表 → 资产管理，进去后没有自动筛选项目。 */
  useEffect(() => {
    const pid = searchParams.get('projectId') ?? '';
    setProjectFilter((prev) => (prev === pid ? prev : pid));
  }, [searchParams]);
  /* v38(任务2): 资产候选勾选 */
  const [candidates, setCandidates] = useState<{ kind: string; name: string; desc: string; existing: boolean }[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [candLoading, setCandLoading] = useState(false);
  /* [v174] 用户需求10：「自动生成资产」弹框加「仅未存在」筛选开关 ——
     开启后列表只显示项目里还没有的资产（existing=false）并自动全部勾选，
     避免对已存在的资产重复出图（重复扣 200 积分/张）。关闭则恢复显示全部并全选。 */
  const [onlyMissing, setOnlyMissing] = useState(false);
  /* [v174] 供「加载候选」的 effect 读取开关最新值（该 effect 刻意不依赖开关，避免切开关时重复拉接口） */
  const onlyMissingRef = useRef(onlyMissing);
  onlyMissingRef.current = onlyMissing;
  const visibleCandidates = useMemo(
    () => (onlyMissing ? candidates.filter((c) => !c.existing) : candidates),
    [candidates, onlyMissing],
  );
  const toggleOnlyMissing = () => {
    const next = !onlyMissing;
    setOnlyMissing(next);
    const list = next ? candidates.filter((c) => !c.existing) : candidates;
    setSelected(new Set(list.map((c) => c.name)));
  };
  useEffect(() => {
    if (!autoOpen) return;
    api.projects().then((r) => {
      const list = (r.projects ?? []).map((p) => ({
        id: p.id,
        name: p.name,
        sceneCount: p.sceneCount ?? 0,
      }));
      setProjects(list);
      /* [v162-2] 用户优化点1（「导入的视频我把资产全部删除了，为什么自动生成的时候里面没东西可以选，
         测试项目这个项目」）：候选为空有两个独立成因，此处修的是「默认选错项目」。
         原先固定选中 list[0]（= 最新创建的项目），而新建项目常常还没有剧本（0 幕）→ 候选必然为空。
         实测：用户点的「测试项目」本身有 4 个候选，只是被默认选中了 10-12 才建、0 幕的「测试项目2222」。
         选中优先级（高→低）：
           ① URL 带的 projectId（用户从项目列表「资产管理」入口进来，意图最明确）；
           ② 第一个有剧本（幕数>0）的项目；
           ③ 列表首项。
         ⚠️ 已经选过项目时不覆盖，否则用户手动切换会被打回。 */
      if (list.length && !autoProjectId) {
        setAutoProjectId(pickDefaultProjectId(list));
      }
    }).catch(() => setProjects([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen]);

  /* v68: 页面挂载即加载项目列表（资产筛选下拉用，复用同一数据源） */
  useEffect(() => {
    api.projects().then((r) => {
      const list = (r.projects ?? []).map((p) => ({
        id: p.id,
        name: p.name,
        sceneCount: p.sceneCount ?? 0,
      }));
      setProjects((prev) => (prev.length ? prev : list));
    }).catch(() => { /* 静默 */ });
  }, []);

  /* v38(任务2): 选择项目后加载可生成资产候选并默认全选 */
  useEffect(() => {
    if (!autoOpen || !autoProjectId) return;
    setCandLoading(true);
    api.getAssetCandidates(autoProjectId).then((r) => {
      setCandidates(r.candidates);
      /* [v174] 默认勾选跟随「仅未存在」开关（effect 不依赖开关，故用 ref 读最新值） */
      const list = onlyMissingRef.current ? r.candidates.filter((c) => !c.existing) : r.candidates;
      setSelected(new Set(list.map((c) => c.name)));
    }).catch(() => { setCandidates([]); setSelected(new Set()); })
      .finally(() => { setCandLoading(false); setCandidatesFor(autoProjectId); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen, autoProjectId]);

  /* [v118] 资产抽取弹窗：选择项目后加载候选并默认全选（与自动生成同源，仅不生成图片） */
  useEffect(() => {
    if (!extractOpen || !extractProjectId) return;
    setCandLoading(true);
    api.getAssetCandidates(extractProjectId).then((r) => {
      setCandidates(r.candidates);
      setSelected(new Set(r.candidates.map((c) => c.name)));
    }).catch(() => { setCandidates([]); setSelected(new Set()); })
      .finally(() => { setCandLoading(false); setCandidatesFor(extractProjectId); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extractOpen, extractProjectId]);

  /* [v118] 开始抽取：只建记录，不生成图片 */
  const startExtract = async () => {
    if (!extractProjectId) { toast.error('请选择项目'); return; }
    if (selected.size === 0) { toast.error('请至少勾选一个资产'); return; }
    setExtractStarting(true);
    try {
      const picked = candidates.filter((c) => selected.has(c.name)).map((c) => ({ kind: c.kind, name: c.name, desc: c.desc }));
      const r = await api.extractAssetsBatch(extractProjectId, picked);
      if (r.count > 0) toast.success(`已抽取 ${r.count} 个资产到资产库${r.skipped ? `，跳过已存在 ${r.skipped} 个` : ''}`);
      else if (r.skipped > 0) toast.info('勾选资产均已存在，无需抽取');
      if (r.duplicates.length) toast.warning(`已存在跳过：${r.duplicates.join('、')}`);
      setExtractOpen(false);
      void load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '抽取失败');
    }
    setExtractStarting(false);
  };

  /* 轮询批量生成任务 */
  const stopPoll = useCallback(() => {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
  }, []);
  useEffect(() => {
    if (!autoTaskId) return;
    const poll = async () => {
      try {
        const r = await api.getAssetsBatchTask(autoTaskId);
        setAutoTask(r.task);
        if (r.task.status === 'done' || r.task.status === 'failed') {
          stopPoll();
          void load();
          if (r.task.status === 'done') toast.success(`自动生成资产完成：成功 ${r.task.done}/${r.task.total}${r.task.failed ? `，失败 ${r.task.failed}` : ''}`);
          else toast.error(`自动生成资产失败：${r.task.error || '请稍后重试'}`);
        }
      } catch { /* 轮询失败静默，下一轮重试 */ }
    };
    void poll();
    pollRef.current = setInterval(() => { void poll(); }, 4000);
    return stopPoll;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoTaskId]);
  useEffect(() => stopPoll, [stopPoll]);

  const startAutoGenerate = async () => {
    if (!autoProjectId) { toast.error('请选择项目'); return; }
    if (selected.size === 0) { toast.error('请至少勾选一个资产'); return; }
    setAutoStarting(true);
    try {
      const picked = candidates.filter((c) => selected.has(c.name)).map((c) => ({ kind: c.kind, name: c.name, desc: c.desc }));
      /* [v73o] 去掉「默认模型」选项；autoModel 为空则透传 undefined（走系统默认） */
      const r = await api.generateAssetsBatch(autoProjectId, { model: autoModel || undefined, candidates: picked });
      setChannelBusy(false);
      toast.success(`已开始自动生成资产（共 ${r.total} 项）`);
      if (r.warning) toast.warning(r.warning);
      /* [v162] 用户优化点6/13/14：「自动生成资产执行之后关闭，到任务列表里面 /
         点击之后自动挂到任务列表中，不要挂在前端页面」。
         后端已把任务落库（generation_pipeline / asset_generation_tasks），右侧任务中心
         每 5s 轮询会自动出现；这里额外**立刻**触发一次刷新，让任务即时出现在列表里
         （不等轮询周期，避免用户以为没提交成功）；
         同时关闭弹窗 —— 进度不再由弹窗内部的轮询区承载，改由全局任务中心承载。
         ⚠️ 仍保留 setAutoTaskId（stopPoll 在 onOpenChange 里会清），
         这样即使用户马上重开弹窗，也能看到上一次的任务进度。 */
      setAutoTaskId(r.taskId);
      setAutoTask({ status: 'running', total: r.total, done: 0, failed: 0, assets: [], error: '' });
      setAutoOpen(false);
      /* [v162e-5] 用户要求「任务列表要立刻加上，要毫秒级响应」：
         先**同步乐观插入**（0ms 出现，含可展开的子项），再异步拉真实数据兜底。
         顺序不能反 —— 先 await refreshTasksNow() 要等一个 HTTP 往返，用户会有明显空窗。 */
      insertOptimisticAssetTask({
        taskId: r.taskId,
        total: r.total,
        projectId: autoProjectId,
        projectName: projects.find((p) => p.id === autoProjectId)?.name,
        createdAt: r.createdAt,
        /* 后端回传本次生成的候选清单；为空时用本地勾选结果兜底（保证树第一层一定有内容） */
        children: (r.children?.length ? r.children : picked.map((c) => ({ kind: c.kind, name: c.name }))),
      });
      void refreshTasksNow();
    } catch (e) {
      /* v43(任务2): 上游 429 走友好提示 + 渠道繁忙标记 */
      if (handleGenerateError(e, '自动生成启动失败', () => void startAutoGenerate())) setChannelBusy(true);
    }
    setAutoStarting(false);
  };

  /* 引用详情弹窗 */
  const [refOpen, setRefOpen] = useState(false);
  const [refLoading, setRefLoading] = useState(false);
  const [refs, setRefs] = useState<{ asset: Asset; list: AssetReference[] } | null>(null);

  /* [资产库增强] 图片预览放大 + 单资产重生成弹窗 */
  const [previewAsset, setPreviewAsset] = useState<Asset | null>(null);
  /* [v73] 全屏查看器：该资产的全部图片 + 当前索引 + 审核中标记 */
  const [previewImages, setPreviewImages] = useState<AssetImage[]>([]);
  const [previewIdx, setPreviewIdx] = useState(0);
  const [imgLoading, setImgLoading] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  /* [v73] 制作工作台：从卡片「制作」进入（中间区域切换为工作台视图） */
  const [studioAsset, setStudioAsset] = useState<Asset | null>(null);
  /* [v73b] 卡片图片左下角「上传」：正在上传的资产 id */
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  /* [v73l] 卡片图片左上角「刷新」：重新加载图片（破缓存重试），**不重新生成** */
  const [refreshKey, setRefreshKey] = useState<Record<string, number>>({});
  /* [v204] 卡片图区多图切换：每个资产「可切换的图」+ 当前展示的序号。
     人物 → 该角色树内每个「造型」最新一张图（一个造型一张，避免同造型一堆图刷满切换条）；
     道具/场地 → 该资产自己的全部生成图（过滤已拒绝）——
     这两类没有造型层级，一个资产的多张历史图就是可切换项。
     数据懒加载（卡片进视口才拉），失败静默回落为封面图，不影响列表。 */
  const [cardShots, setCardShots] = useState<Record<string, AssetImage[]>>({});
  const [cardShotIdx, setCardShotIdx] = useState<Record<string, number>>({});
  /* [v205] 角色有多个年龄段时：图区按年龄段分成 N 块（最多 9 块），每块显示该年龄段的主造型图，
     块内若该年龄段有多个造型仍带切换条。单年龄 / 无年龄 → 仍用上面的 cardShots 单图逻辑。 */
  const [cardAgeCells, setCardAgeCells] = useState<Record<string, AgeCell[]>>({});
  const [cellShotIdx, setCellShotIdx] = useState<Record<string, number>>({});
  const cardShotsLoadingRef = useRef<Set<string>>(new Set());
  /* [v73m-修复3] 导航跳转中的锁：点击导航分类/资产后 1.5s 内 scroll-spy 不覆盖高亮，
     保证「点道具资产」即使滚不到顶也保持道具高亮（内容短、滚到底也贴不到顶的场景） */
  const navJumpRef = useRef(false);

  /** 进入制作工作台 */
  const openStudio = (a: Asset) => setStudioAsset(a);
  const [regenTarget, setRegenTarget] = useState<Asset | null>(null);
  /* [v73o] 图像模型去掉「默认模型」选项，加载后默认选中列表第一个 */
  const [regenModel, setRegenModel] = useState('');
  /* v68: 重生成可编辑描述 + 比例 + AI 生成提示词 */
  const [regenDesc, setRegenDesc] = useState('');
  const [regenRatio, setRegenRatio] = useState('9:16');
  const [expanding, setExpanding] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  /* v69: AI 生成提示词独立可选 chat 模型（与图像模型 regenModel 区分）
     [v80] descModel 默认读顶栏全局选择（localStorage yingju_global_chat_model），
     右上角切 deepseek 后「AI 生成提示词」即用 deepseek，而非默认 glm。 */
  const [chatModels, setChatModels] = useState<CatalogModel[]>([]);
  const [descModel, setDescModel] = useState<string>(() => {
    try { return localStorage.getItem('yingju_global_chat_model') || 'default'; } catch { return 'default'; }
  });
  const changeDescModel = (v: string) => {
    setDescModel(v);
    try { if (v !== 'default') localStorage.setItem('yingju_global_chat_model', v); } catch { /* 忽略 */ }
  };
  useEffect(() => {
    api.availableModels('chat').then((r) => setChatModels(r.models)).catch(() => setChatModels([]));
  }, []);

  const handleRegenerate = async () => {
    if (!regenTarget) return;
    setRegenerating(true);
    try {
      /* [v73o] 去掉「默认模型」选项；regenModel 为空则透传 undefined（走系统默认） */
      const r = await api.regenerateAsset(regenTarget.id, {
        model: regenModel || undefined,
        description: regenDesc.trim() || undefined,
        aspectRatio: regenRatio,
      });
      setAssets((prev) => prev.map((x) => (x.id === regenTarget.id ? r.asset : x)));
      if (r.simulated) toast.warning(`「${r.asset.name}」已重生成（${r.warning || '演示占位图'}）`);
      else toast.success(`资产「${r.asset.name}」图片已重新生成`);
      setRegenTarget(null);
    } catch (e) {
      handleGenerateError(e, '重生成失败');
    }
    setRegenerating(false);
  };

  /* v68: AI 生成资产提示词（调 /assets/{id}/expand-description） */
  /* v69: 使用独立的 chat 模型下拉 descModel（不再复用图像模型 regenModel） */
  const handleExpandDesc = async () => {
    if (!regenTarget) return;
    setExpanding(true);
    try {
      const r = await api.expandAssetDescription(regenTarget.id, descModel !== 'default' ? descModel : undefined);
      setRegenDesc(r.expandedPrompt);
      if (r.simulated) toast.info(r.warning || '演示渠道已使用原描述');
      else toast.success(`已生成提示词，消耗 ${r.credits} 积分`);
    } catch (e) {
      handleGenerateError(e, '提示词生成失败');
    }
    setExpanding(false);
  };

  /* [v72] 一次拉取全部三类资产（后端 kind 可选，不传即全部），由前端按三大分类分组展示 */
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.listAssets(scope, undefined, projectFilter || undefined);
      setAssets(r.assets);
      /* [v204] 列表重载 → 卡片的切图缓存作废（图片可能已被审核/替换/删除） */
      cardShotsLoadingRef.current.clear();
      setCardShots({});
      setCardShotIdx({});
      setCardAgeCells({});
      setCellShotIdx({});
    } catch (e) { toast.error(e instanceof Error ? e.message : '加载资产失败'); }
    setLoading(false);
  }, [scope, projectFilter]);

  useEffect(() => { void load(); }, [load]);

  /* [v73] 制作工作台内生成/审核后：刷新资产列表并同步工作台的资产快照（封面/审核状态可能变化） */
  const refreshAfterStudio = useCallback(async () => {
    try {
      const r = await api.listAssets(scope, undefined, projectFilter || undefined);
      setAssets(r.assets);
      setStudioAsset((prev) => (prev ? (r.assets.find((x) => x.id === prev.id) ?? prev) : prev));
      /* [v204] 工作台里生成/审核过图 → 卡片切图列表同样作废重取 */
      cardShotsLoadingRef.current.clear();
      setCardShots({});
      setCardShotIdx({});
      setCardAgeCells({});
      setCellShotIdx({});
    } catch { /* 静默 */ }
  }, [scope, projectFilter]);

  /* [v73j] 审核状态筛选：全部 / 草稿（待审核）/ 已批准 / 已拒绝 —— 让用户能快速筛出待审核资产 */
  const [reviewFilter, setReviewFilter] = useState<'' | 'draft' | 'approved' | 'rejected'>('');
  /* [v76h] 年龄变体子资产（roleId 非空）不作为独立资产显示：资产库/左侧导航只展示根角色，
     年龄变体仅在工作台内以年龄 chips 形式切换（避免同一角色在列表里出现多条） */
  const rootAssets = useMemo(() => assets.filter((a) => !a.roleId), [assets]);
  const visibleAssets = useMemo(
    () => (reviewFilter === '' ? rootAssets : rootAssets.filter((a) => (a.reviewStatus ?? 'draft') === reviewFilter)),
    [rootAssets, reviewFilter]
  );
  /* 各审核状态数量（下拉里带数量提示） */
  const reviewCounts = useMemo(() => ({
    draft: rootAssets.filter((a) => (a.reviewStatus ?? 'draft') === 'draft').length,
    approved: rootAssets.filter((a) => a.reviewStatus === 'approved').length,
    rejected: rootAssets.filter((a) => a.reviewStatus === 'rejected').length,
  }), [rootAssets]);

  /* [v72] 按三大分类分组（场地 / 角色 / 道具），供左侧导航与中间分组区共用（跟随审核状态筛选） */
  const groups = useMemo(
    () => KINDS.map((k) => ({ kind: k, items: visibleAssets.filter((a) => a.kind === k) })),
    [visibleAssets]
  );
  /* [v178-优化2] 资产导航用分组：搜索词非空时只保留有命中的项；空字符串 → 原 groups。
     同时返回「effective open」：搜索期间强制展开；清空搜索后回到 openGroups 持久化值 */
  const navGroups = useMemo(() => {
    const q = assetNavSearch.trim().toLowerCase();
    if (!q) return groups.map((g) => ({ ...g, effectiveOpen: openGroups[g.kind] }));
    return groups
      .map((g) => ({ kind: g.kind, items: g.items.filter((a) => (a.name ?? '').toLowerCase().includes(q)) }))
      .filter((g) => g.items.length > 0)
      .map((g) => ({ ...g, effectiveOpen: true }));
  }, [groups, assetNavSearch, openGroups]);

  /* [v162] 一键审核：把**当前筛选条件下**的草稿资产一次性批准（用户优化点4：
     「资产一键生成的时候审核状态一键审核」）。
     - 范围 = visibleAssets 里 reviewStatus 为 draft 的项（尊重类型/项目/状态筛选，
       用户筛了「角色资产 + 草稿」就只审这些，不会越权审别的）；
     - 后端按资产挑「应审的那张图」（优先已定稿→候选→草稿），批完把该图设为封面并向上传播；
     - 不弹窗、不用 toast 式反馈：按钮就地变「审核中…」，完成后列表刷新即所见即所得。 */
  const draftTargets = useMemo(
    () => visibleAssets.filter((a) => (a.reviewStatus ?? 'draft') === 'draft'),
    [visibleAssets]
  );

  const handleBatchApprove = async () => {
    if (batchReviewing || draftTargets.length === 0) return;
    setBatchReviewing(true);
    try {
      const r = await api.reviewAssetsBatch(draftTargets.map((a) => ({ assetId: a.id })), 'approved');
      await load();
      if (r.failed?.length) {
        toast.error(`已批准 ${r.done} 个，${r.failed.length} 个未成功`);
      } else if (r.skipped > 0) {
        toast.success(`已批准 ${r.done} 个（${r.skipped} 个无可审核图片，已跳过）`);
      } else {
        toast.success(`已批准 ${r.done} 个资产`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '一键审核失败');
    } finally {
      setBatchReviewing(false);
    }
  };

  /* [v72] 展开/折叠左侧某个分类（[v72d] 同步持久化） */
  const toggleGroup = (k: AssetKind) => setOpenGroups((prev) => {
    const next = { ...prev, [k]: !prev[k] };
    try { localStorage.setItem('yingju_asset_groups', JSON.stringify(next)); } catch { /* 忽略写入失败 */ }
    return next;
  });

  /* [v72d] 切换「我的/公共」或项目筛选后回到顶部（lg 滚内容区；小屏滚外层容器，两者都重置）
     [v194-UI] 小屏原用 window.scrollTo —— 布局改为 main 独立滚动后该调用失效（winScrollY 恒 0）
     → 统一走 scrollContainerToTop()（自动识别当前滚动容器）。 */
  useEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
    scrollContainerToTop();
  }, [scope, projectFilter]);

  /* [v72] 点击分类标题 → 中间内容区滚动到该分类分组（同时记为当前分类，供生成弹窗默认值/导航高亮）
     [v73m-修复4] 大屏/小屏分流定位：
     1) scrollIntoView 滚到页面层不生效（实测 top=531）；
     2) offsetTop 相对 offsetParent 不可靠；smooth 滚动会被后续重渲染中断 → 用 rAF 计算 rect；
     3) **lg 及以上**：内容区是滚动容器（overflow-y-auto）→ 滚容器 scrollTo；
        **lg 以下**：外层滚动容器承担滚动（内容区不滚）→ 滚 window.scrollTo（分组距页面顶部偏移）；
     4) navJumpRef 锁 1.5s：滚动期间 scroll-spy 不覆盖高亮（仅大屏需要，小屏整页滚动天然不冲突）。 */
  const scrollToGroup = useCallback((k: AssetKind) => {
    const scroller = contentRef.current;
    const el = document.getElementById(`asset-group-${k}`);
    if (!scroller || !el) return;
    const isDesktop = window.matchMedia('(min-width: 1024px)').matches;
    setKind(k);
    if (isDesktop) {
      navJumpRef.current = true;
      window.setTimeout(() => { navJumpRef.current = false; }, 1500);
    }
    const doScroll = () => {
      if (isDesktop) {
        const sTop = scroller.scrollTop;
        const sRect = scroller.getBoundingClientRect();
        const eRect = el.getBoundingClientRect();
        const target = sTop + (eRect.top - sRect.top) - 12;
        scroller.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
      } else {
        /* 小屏：外层容器滚动（[v194-UI] 原为整页滚动 + window.scrollTo，
           布局改为 main 独立滚动后失效 → 改用滚动容器，并按顶栏 64px 留出偏移） */
        scrollContainerToElement(el, 76);
      }
    };
    requestAnimationFrame(doScroll);
  }, []);

  /* [v162d] 原「点击资产 → 滚动定位到对应卡片并短暂高亮」(scrollToAsset) 已删除：
     用户优化点3 要求「点击就直接跳到那个制作页去」，左侧导航与卡片图片的点击
     都改为 openStudio(a) 直接进制作工作台，滚动定位的中间态不再需要。
     随之失去唯一写入方的 highlightId 状态也一并移除（卡片/导航高亮环不再使用）。 */

  /* [v72c] 滚动联动：内容区滚动时自动把左侧导航高亮切到当前所在分类。
     用 scroll-spy 口径（取最后一个「顶部已越过内容区顶部阈值」的分组），
     比 IntersectionObserver 窄带更稳 —— 滚到底部时能正确落在最后一个分组。
     [v73m-修复3] 兜底逻辑：当「最后分组高度不足以滚到 top<=baseline」（内容短、滚到底
     也贴不到顶）时，若内容区已滚到底（scrollTop >= maxScrollTop - 2），
     直接高亮**最后一个有内容的分组** —— 否则点「道具资产」导航永远高亮不到它。 */
  useEffect(() => {
    const scroller = contentRef.current;
    if (!scroller || !assets.length) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      /* [v72e] 判定基线：lg 时内容区自身滚动（顶边固定在顶栏下）；
         小屏时外层容器滚动、内容区会滚出视口上方 → 基线取视口顶部下方（顶栏 h-16=64 + 偏移），
         否则 rect.top 会是很小的负数导致所有分组都判定不命中、联动失败
         [v194-UI] 小屏的滚动容器现在是 UserLayout 的 main（不再是 window），
         但内容区 rect.top 相对视口的几何关系与原先完全一致 → 基线公式无需改动。 */
      const baseline = Math.max(scroller.getBoundingClientRect().top, 64) + 24;
      let current: AssetKind | null = null;
      for (const k of KINDS) {
        const el = document.getElementById(`asset-group-${k}`);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= baseline) current = k;
      }
      let next = current;
      /* 兜底：滚动到顶（内容区显示页头、无分组越过阈值）时归为第一个分类 */
      if (next == null) next = KINDS[0] ?? '场地';
      /* [v73m-修复3] 滚到底但仍无命中（最后一个分组内容短、贴不到顶）→ 高亮最后一个有内容的分组。
         [v73m-修复5] 仅当容器真正可滚动（maxScroll>0）时才兜底 —— 小屏时内容区容器自身
         不滚动（整页滚动），maxScroll=0 会使 scrollTop>=maxScroll-2 恒成立，把高亮错误
         钉在最后一个分组（滚回顶部也回不到第一类）。 */
      if (current == null) {
        const maxScroll = scroller.scrollHeight - scroller.clientHeight;
        if (maxScroll > 0 && scroller.scrollTop >= maxScroll - 2) {
          const lastNonEmpty = [...KINDS].reverse().find((k) => {
            const el = document.getElementById(`asset-group-${k}`);
            return el && el.querySelector('[id^="asset-card-"]');
          });
          if (lastNonEmpty) next = lastNonEmpty;
        }
      }
      /* [v73m-修复3] 导航跳转锁生效期间不覆盖高亮（点导航后滚动中保持用户选择） */
      if (navJumpRef.current) return;
      setKind((prev) => (prev === next ? prev : next));
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    /* lg 及以上：内容区自身滚动；lg 以下：外层滚动容器滚动 —— 两个来源都监听
       [v194-UI] 原第二个来源是 window；布局改为 main 独立滚动后 window 不再派发滚动事件，
       改监听 getScrollContainer()（拿不到时回退 window，兼容旧布局）。 */
    const outer = getScrollContainer();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    outer.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      outer.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [assets]);

  /* [自动刷新] 资产生成任务 done/failed → 自动刷新资产列表（含后台执行/自动生成完成） */
  useEffect(() => {
    const onTaskChange = (e: Event) => {
      const d = (e as CustomEvent<{ type: string; status: string; title?: string; projectId?: string }>).detail;
      if (!d || d.type !== 'asset') return;
      if (d.status === 'done' || d.status === 'failed') void load();
    };
    window.addEventListener('yingju:task-change', onTaskChange);
    return () => window.removeEventListener('yingju:task-change', onTaskChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);

  const handleCreate = async () => {
    if (!form.name.trim()) { toast.error('请输入资产名称'); return; }
    setCreating(true);
    try {
      const tags = form.tags.split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean);
      /* v32: 传 model 时后端真实调图像模型生成图片；演示渠道返回占位图并提示 */
      const r = await api.createAsset({
        kind: form.kind, name: form.name.trim(), description: form.description.trim(),
        /* [v73o] 去掉「默认模型」选项；assetModel 为空则透传 undefined（走系统默认） */
        tags, visibility: form.visibility, model: assetModel || undefined,
        /* [v127] 归属项目：不选则为 undefined → 落 NULL（未归属），视频制作页仍可选用 */
        projectId: form.projectId || undefined,
      });
      setAssets((prev) => [r.asset, ...prev]);
      if (r.generated) {
        if (r.simulated) toast.warning(`「${r.asset.name}」已生成（演示渠道占位图，未真实调用 API）`);
        else toast.success(`资产「${r.asset.name}」AI 生成完成`);
      } else {
        toast.success(`资产「${r.asset.name}」${form.visibility === 'public' ? '已提交审核，审核通过后将展示在公共资产库' : '已创建'}`);
      }
      setOpen(false);
      setForm({ kind: kind, name: '', description: '', tags: '', visibility: 'private', projectId: projectFilter });
    } catch (e) {
      /* v43(任务2): 上游 429 走友好提示 */
      handleGenerateError(e, '创建失败');
    }
    setCreating(false);
  };

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/\. (jpg|jpeg|png|webp)$/i.test(`.${file.name.split('.').pop()}`) && !/\.(jpg|jpeg|png|webp)$/i.test(file.name)) {
      toast.error('仅支持 jpg/png/webp 格式'); return;
    }
    if (file.size > 10 * 1024 * 1024) { toast.error('文件大小超过 10MB 限制'); return; }
    const reader = new FileReader();
    reader.onload = () => {
      /* [v127] 上传弹窗同样预置归属项目 = 当前项目筛选 */
      setForm((f) => ({ ...f, name: f.name || file.name.replace(/\.\w+$/, ''), projectId: projectFilter }));
      setUploadPreview(String(reader.result ?? ''));
      /* [v212] 留住 File 本体：创建后走上传接口落存储（不要把 base64 data URL 塞进 image_url） */
      setUploadFile(file);
      setUploadOpen(true);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  /* 上传弹窗 */
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadPreview, setUploadPreview] = useState('');
  /* [v212] 被选中的文件本体（上传落存储用；预览仍用 data URL，只用于显示） */
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  const confirmUpload = async () => {
    setUploading(true);
    try {
      const tags = form.tags.split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean);
      /* [v212] 先建记录（不带图），再走上传接口把文件落到存储：
         原先直接把 FileReader 的 base64 data URL 写进 image_url（几 MB 的串落库，且违反「base64 不落库」）。
         接口失败时资产仍已创建，提示用户稍后补图即可。 */
      const { asset } = await api.createAsset({
        kind: form.kind, name: form.name.trim() || '上传资产', description: form.description.trim(),
        tags, visibility: form.visibility,
        /* [v127] 归属项目：不选则为 undefined → 落 NULL（未归属），视频制作页仍可选用 */
        projectId: form.projectId || undefined,
      });
      let saved = asset;
      if (uploadFile) {
        try {
          saved = await api.uploadAssetImage(asset.id, uploadFile);
        } catch {
          toast.error('图片上传失败：资产已创建，可稍后在制作页补图');
        }
      }
      setAssets((prev) => [saved, ...prev]);
      toast.success(`资产「${saved.name}」上传成功`);
      setUploadOpen(false);
      setForm({ kind, name: '', description: '', tags: '', visibility: 'private', projectId: projectFilter });
      setUploadPreview('');
      setUploadFile(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : '上传失败'); }
    setUploading(false);
  };

  /* ===== [v212] 新增资产（手工建记录，**不调生成模型、不扣积分**）=====
     [v213] 按用户要求去掉「封面图」——建完图到「制作」页再传，这一步多此一举。 */
  const [manualOpen, setManualOpen] = useState(false);
  const [manualForm, setManualForm] = useState<{
    kind: AssetKind; name: string; description: string; tags: string;
    visibility: 'private' | 'public'; projectId: string;
  }>({ kind: '道具', name: '', description: '', tags: '', visibility: 'private', projectId: '' });
  const [manualSaving, setManualSaving] = useState(false);

  const openManualAdd = () => {
    setManualForm({ kind, name: '', description: '', tags: '', visibility: 'private', projectId: projectFilter });
    setManualOpen(true);
  };

  const submitManualAdd = async () => {
    const name = manualForm.name.trim();
    if (!name) { toast.error('请输入资产名称'); return; }
    setManualSaving(true);
    try {
      const tags = manualForm.tags.split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean);
      /* 不传 model → 后端只落记录，不生成图、不扣积分；也不带图 */
      const { asset } = await api.createAsset({
        kind: manualForm.kind,
        name,
        description: manualForm.description.trim(),
        tags,
        visibility: manualForm.visibility,
        projectId: manualForm.projectId || undefined,
      });
      setAssets((prev) => [asset, ...prev]);
      toast.success(`资产「${asset.name}」已创建`);
      setManualOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '创建失败');
    }
    setManualSaving(false);
  };

  const handleApplyPublic = async (a: Asset) => {
    try {
      /* [v73o] 后端直接返回 AssetDto，不要按 {asset} 解构 */
      const asset = await api.applyPublicAsset(a.id);
      setAssets((prev) => prev.map((x) => (x.id === a.id ? asset : x)));
      toast.success(`「${a.name}」已提交审核，审核通过后将展示在公共资产库`);
    } catch (e) { toast.error(e instanceof Error ? e.message : '操作失败'); }
  };

  const handleCancelPublic = async (a: Asset) => {
    try {
      /* [v73o] 后端直接返回 AssetDto，不要按 {asset} 解构 */
      const asset = await api.cancelPublicAsset(a.id);
      setAssets((prev) => prev.map((x) => (x.id === a.id ? asset : x)));
      toast.success(`「${a.name}」已撤销公开，转回私有`);
    } catch (e) { toast.error(e instanceof Error ? e.message : '操作失败'); }
  };

  const handleDelete = async (a: Asset) => {
    try {
      await api.deleteAsset(a.id);
      setAssets((prev) => prev.filter((x) => x.id !== a.id));
      toast.success(`资产「${a.name}」已删除`);
    } catch (e) { toast.error(e instanceof Error ? e.message : '删除失败'); }
  };

  /* [v127] 「归属项目」：给已有资产指定/更换归属项目（重点用于修历史遗留的未归属资产，
     这类资产原先在分镜制作里按项目筛选时选不出来）。空值 = 取消归属 → 全局我的素材。 */
  const [assignTarget, setAssignTarget] = useState<Asset | null>(null);
  const [assignProjectId, setAssignProjectId] = useState('');
  const [assigning, setAssigning] = useState(false);
  const openAssign = (a: Asset) => { setAssignTarget(a); setAssignProjectId(a.projectId ?? ''); };
  const confirmAssign = async () => {
    if (!assignTarget) return;
    setAssigning(true);
    try {
      const updated = await api.updateAsset(assignTarget.id, { projectId: assignProjectId } as Partial<Asset>);
      setAssets((prev) => prev.map((x) => (x.id === assignTarget.id
        ? { ...x, projectId: updated?.projectId ?? (assignProjectId || undefined) }
        : x)));
      toast.success(assignProjectId ? '已归属到所选项目' : '已取消归属（转为全局素材，所有项目可用）');
      setAssignTarget(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : '归属失败'); }
    setAssigning(false);
  };

  /* [v73l] 左上角「刷新」：重新加载该图片（给 src 追加时间戳强制重新请求），不是重新生成
     [v204] 支持传当前显示图的 url（卡片切到第 2 张时刷新的是那张，不是封面） */
  const refreshImage = (a: Asset, url?: string) => {
    if (!url && !a.imageUrl) return;
    setRefreshKey((prev) => ({ ...prev, [a.id]: Date.now() }));
    toast.success('已刷新图片');
  };

  /* 图片 src 破缓存（仅在该资产点过刷新后生效） */
  const cacheBust = useCallback((url: string, key?: number) => {
    if (!url || !key) return url;
    return `${url}${url.includes('?') ? '&' : '?'}_t=${key}`;
  }, []);

  /* [v73b] 卡片图片左下角「上传」：上传图片替换该资产主图（新增 upload 历史，资产回落草稿）
     [v207] 多块模式上传对象是「某个年龄段的造型资产」而不是根角色 → 第三个参数传入根角色，
     上传后按**根角色**重新拉分块数据（否则图换了卡片不刷新） */
  const handleCardUpload = async (a: Asset, file: File, rootForReload?: Asset) => {
    setUploadingId(a.id);
    try {
      /* [v73b] 后端返回裸 AssetDto，直接用它替换列表里的该资产 */
      const updated = await api.uploadAssetImage(a.id, file);
      setAssets((prev) => prev.map((x) => (x.id === a.id ? updated : x)));
      /* [v204] 该资产换了图 → 只作废它自己的切图缓存，重新拉一次
         [v207] 多块模式：缓存与重拉都按根角色 */
      const root = rootForReload ?? a;
      cardShotsLoadingRef.current.delete(root.id);
      setCardShots((prev) => { const n = { ...prev }; delete n[root.id]; return n; });
      setCardShotIdx((prev) => ({ ...prev, [root.id]: 0 }));
      setCardAgeCells((prev) => { const n = { ...prev }; delete n[root.id]; return n; });
      setCellShotIdx((prev) => {
        const n: Record<string, number> = {};
        for (const [k, v] of Object.entries(prev)) if (!k.startsWith(`${root.id}:`)) n[k] = v;
        return n;
      });
      void loadCardShots(root);
      toast.success('图片已上传（草稿状态，可在全屏查看里批准采用）');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '上传失败');
    }
    setUploadingId(null);
  };

  /* [v73b] 卡片图片右下角「下载」：下载当前显示的那张图（[v204] 切换过图片时下的是当前这张） */
  const downloadAssetImage = async (a: Asset, url?: string) => {
    const target = url || a.imageUrl;
    if (!target) return;
    try {
      const res = await fetch(target);
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      const el = document.createElement('a');
      el.href = blobUrl;
      el.download = `${a.name || 'asset'}.png`;
      el.click();
      URL.revokeObjectURL(blobUrl);
      toast.success('已开始下载');
    } catch {
      /* 跨域取 blob 失败时退回新窗口打开 */
      window.open(target, '_blank', 'noopener');
    }
  };

  /* ===== [v73] 全屏查看器：该资产全部生成图 + 逐张批准/拒绝 ===== */

  /** [v76r][v80e] 查看器取图口径：
   *  角色资产 → 优先只取该角色树内「已批准」的图（= 各年龄段主造型）；
   *  **若一张已批准都没有，则退回取树内图片但过滤掉 rejected（已拒绝）** —— 保留 draft/candidate
   *  供「批准」入口使用，但不再把用户已明确拒绝的照片显示出来；道具/场地资产仍看自己的全部记录。 */
  const fetchViewerImages = async (a: Asset): Promise<AssetImage[]> => {
    if (a.kind !== '人物') {
      return (await api.listAssetImages(a.id)).images ?? [];
    }
    const approved = (await api.listApprovedImagesTree(a.id)).images ?? [];
    if (approved.length > 0) return approved;
    /* [v80e] 回退分支排除 rejected：用户已拒绝的照片不应再出现在查看器里 */
    const all = (await api.listImagesTree(a.id)).images ?? [];
    return all.filter((img) => img.reviewStatus !== 'rejected');
  };

  /** [v204] 卡片图区「可切换的图」口径（与全屏查看器分开，避免把同造型的一堆图刷满切换条）：
   *  **只有人物**走切换条 → 角色树内每个造型只取一张，过滤 rejected，
   *  并把「已批准」的排到最前（= 各年龄段主造型优先展示）；
   *  [v204d] 场地/道具**不加切换条**（用户明确要求还原），直接返回空数组，连请求都不发。
   *  [v233] 🔴 每个造型取哪一张：**已批准优先**（没有批准才取最新未拒绝那张）。
   *  改之前取的是「最新一张」→ 刘亦菲今天 11:25 的「组合」候选图（两个角色拼在一张）
   *  盖掉了昨天 16:31 批准的肖像图，卡片上显示的就是那张未批准的拼图
   *  （用户原话：「资产卡片显示的是未批准的图片，已经批准的图片才能显示」）。 */
  const fetchCardShots = async (a: Asset, approvedByAsset: Map<string, string>): Promise<AssetImage[]> => {
    if (a.kind !== '人物') return [];
    const cover = (a.imageUrl || '').split('?')[0];
    const norm = (u: string) => (u || '').split('?')[0];
    /** [v204] 封面排第一：卡片默认显示 a.imageUrl，切换条第 1 条必须就是它，
     *  否则「第 1 条高亮」与「画面上的图」不是同一张（后面切回去会对不上）
     *  [v233] 但**封面本身没被批准时不许往前挪** —— 否则等于又把未批准的图顶回第一张。 */
    const putCoverFirst = (list: AssetImage[]) => {
      if (!cover) return list;
      const i = list.findIndex((x) => norm(x.imageUrl) === cover);
      if (i <= 0) return list;
      const hasApproved = list.some((x) => x.reviewStatus === 'approved');
      if (hasApproved && list[i].reviewStatus !== 'approved') return list;
      list.unshift(...list.splice(i, 1));
      return list;
    };
    const all = (await api.listImagesTree(a.id)).images ?? [];
    /* 每个造型的「最新一张未拒绝图」：后端 DESC → 第一次见到的就是最新 */
    const latestByAsset = new Map<string, AssetImage>();
    for (const img of all) {
      if (img.reviewStatus === 'rejected') continue;
      const key = img.assetId || a.id;
      if (!latestByAsset.has(key)) latestByAsset.set(key, img);
    }
    /* 先把「有批准图」的造型各出一条，再补「没有批准图」的造型（保持新→旧） */
    const out: AssetImage[] = [];
    const used = new Set<string>();
    for (const [assetId, url] of approvedByAsset) {
      if (!url) continue;
      const key = assetId || a.id;
      if (used.has(key)) continue;
      used.add(key);
      const hit = all.find((x) => norm(x.imageUrl) === norm(url) && (x.assetId || a.id) === key);
      out.push(hit ?? { id: `approved:${key}`, assetId, imageUrl: url, reviewStatus: 'approved' });
    }
    for (const [key, img] of latestByAsset) {
      if (used.has(key)) continue;
      used.add(key);
      out.push(img);
    }
    /* 稳定排序：已批准（主造型）在前，其余保持「新→旧」；最后再把封面提到第一位 */
    out.sort((x, y) => (x.reviewStatus === 'approved' ? 0 : 1) - (y.reviewStatus === 'approved' ? 0 : 1));
    return putCoverFirst(out);
  };

  /** [v204] 懒加载某个卡片的可切换图（同一资产只拉一次；失败静默回落封面图）
      [v205] 先看年龄段：**>1 个 → 走「按年龄段分块」模式**（每块一个年龄段，块内可切造型）；
      单年龄 / 没分年龄 → 仍走「每造型一张」的单图 + 切换条逻辑。
      [v233] 开头先一次性拿「整棵树里每个造型最新那张已批准图」，两种模式共用 ——
      否则分块模式只能拿到造型封面（可能就是未批准的草稿/拼图）。 */
  const loadCardShots = useCallback(async (a: Asset) => {
    /* [v204d] 场地/道具没有切换条 → 不拉数据 */
    if (a.kind !== '人物') return;
    if (cardShotsLoadingRef.current.has(a.id)) return;
    cardShotsLoadingRef.current.add(a.id);
    try {
      const approvedByAsset = new Map<string, string>();
      for (const img of (await api.listApprovedImagesTree(a.id)).images ?? []) {
        /* DESC → 每个造型第一次见到的就是最新那张批准图 */
        if (img.imageUrl && img.assetId && !approvedByAsset.has(img.assetId)) {
          approvedByAsset.set(img.assetId, img.imageUrl);
        }
      }
      const ages = ((await api.listAssets('my', '人物', undefined, a.id)).assets ?? []).filter((x) => x.id !== a.id);
      if (ages.length > 1) {
        /* 最多 9 个年龄段（超出只取前 9 个） */
        const cells = await Promise.all(ages.slice(0, 9).map(async (age): Promise<AgeCell> => {
          const looks = ((await api.listAssets('my', '人物', undefined, age.id)).assets ?? []).filter((l) => l.id !== age.id);
          const main = pickMainLook(looks);
          /* [v233] 造型有批准图就用它，没有才回落造型封面（顺序不动，避免改变块的默认展示） */
          const urls = Array.from(new Set(looks.map((l) => approvedByAsset.get(l.id) || l.imageUrl).filter((u): u is string => !!u)));
          return { ageId: age.id, age, shots: urls, mainAsset: main ?? age };
        }));
        setCardAgeCells((prev) => ({ ...prev, [a.id]: cells }));
        return;
      }
      const list = await fetchCardShots(a, approvedByAsset);
      setCardShots((prev) => ({ ...prev, [a.id]: list }));
    } catch { /* 静默：切图列表拿不到就只显示封面 */ }
  }, []);

  /* [v204] 卡片进入视口（提前 200px）才拉可切换图：47 个资产不会一次性打 47 个请求 */
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const byId = new Map(visibleAssets.map((a) => [a.id, a]));
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const id = (en.target as HTMLElement).dataset.shotAnchor || '';
        const a = byId.get(id);
        if (a) void loadCardShots(a);
        io.unobserve(en.target);
      }
    }, { rootMargin: '200px' });
    document.querySelectorAll<HTMLElement>('[data-shot-anchor]').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [visibleAssets, loadCardShots]);

  /** 打开全屏查看器并加载该资产的图片历史（新 -> 旧，默认停在第 1 张） */
  const openImageViewer = async (a: Asset, focusUrl?: string) => {
    setPreviewAsset(a);
    setPreviewImages([]);
    setPreviewIdx(0);
    setImgLoading(true);
    try {
      const list = await fetchViewerImages(a);
      /* [v204] 卡片上切换过图片后点「全屏」必须停在那张，不能总回到第一张：
         ① 目标图在查看器列表里 → 直接把索引指过去；
         ② 不在（例如卡片显示的是未批准的造型图，查看器口径只收 approved）→ 用卡片口径
            把它补到列表最前，保证打开就是用户刚看的那张。 */
      let finalList = list;
      let idx = 0;
      if (focusUrl) {
        const norm = (u: string) => (u || '').split('?')[0];
        const hit = list.findIndex((img) => norm(img.imageUrl) === norm(focusUrl));
        if (hit >= 0) {
          idx = hit;
        } else {
          const fromCard = (cardShots[a.id] ?? []).find((s) => norm(s.imageUrl) === norm(focusUrl));
          if (fromCard) finalList = [fromCard, ...list.filter((x) => x.id !== fromCard.id)];
          else {
            /* [v207][v208] 分块模式（或按年龄段全屏）的图只有 url、没走 cardShots：
               目标图不在查看器列表里（多为未批准）→ 合成一条放最前，保证打开就是用户看的那张；
               归属用「该图所在块的主造型」或当前资产，批准/拒绝时不会串到别的年龄段 */
            const cells = cardAgeCells[a.id] ?? [];
            const holder = cells.find((c) => c.shots.some((u) => norm(u) === norm(focusUrl)));
            finalList = [
              { id: `cell:${focusUrl}`, assetId: holder?.mainAsset.id ?? a.id, imageUrl: focusUrl, reviewStatus: 'approved' },
              ...finalList,
            ];
          }
        }
      }
      setPreviewImages(finalList);
      setPreviewIdx(idx);
    } catch { setPreviewImages([]); }
    setImgLoading(false);
  };

  /** 批准/拒绝当前查看的图片（[v75] 批准 -> 该图主造型+approved，其余图后端置候选，刷新整列表） */
  const reviewCurrentImage = async (status: 'approved' | 'rejected') => {
    const cur = previewImages[previewIdx];
    if (!previewAsset || !cur) return;
    setReviewing(true);
    try {
      /* [v76r] 卡片查看器里可能是子级（年龄/造型）的图 → 必须用图片自己的 assetId 去审核 */
      const ownerId = cur.assetId || previewAsset.id;
      await api.reviewAssetImage(ownerId, cur.id, status);
      /* [v75] 刷新图片列表，让批准后其余图变候选的状态同步到弹窗（[v76r] 用同一取图口径） */
      setPreviewImages(await fetchViewerImages(previewAsset));
      if (status === 'approved') toast.success('已批准为主造型，其余图转为候选');
      else toast.warning('已拒绝该图片');
      void load();
    } catch (e) { toast.error(e instanceof Error ? e.message : '审核失败'); }
    setReviewing(false);
  };

  const showRefs = async (a: Asset) => {
    setRefs({ asset: a, list: [] });
    setRefOpen(true);
    setRefLoading(true);
    try {
      const r = await api.assetReferences(a.id);
      setRefs({ asset: a, list: r.references });
    } catch (e) { toast.error(e instanceof Error ? e.message : '加载引用失败'); }
    setRefLoading(false);
  };

  return (
    <>
    <div className="flex flex-col gap-4 p-4 md:p-6 lg:h-[calc(100vh-var(--app-header-h,4rem))] lg:flex-row lg:overflow-hidden">
      {/* [v73m] 左侧资产导航始终显示（工作台模式也保持原样） */}
      <aside data-testid="asset-nav" className="hidden w-56 shrink-0 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-card lg:flex">
        <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2.5">
          <Boxes className="h-4 w-4 shrink-0 text-primary" />
          {/* [v72b] 导航字号放大：标题/分组/条目统一 14px（原 12px/11px 偏小） */}
          <span className="text-sm font-semibold">资产导航</span>
          <Badge variant="secondary" className="ml-auto h-5 shrink-0 px-1.5 text-xs">{visibleAssets.length}</Badge>
        </div>
        {/* [v178-优化2] 资产导航搜索框：按资产名称模糊匹配，仅显示有命中的分组 + 命中的资产项，
            搜索期间强制组展开（清空后恢复 openGroups 持久化状态） */}
        <div className="shrink-0 border-b border-border p-2">
          <div className="relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground" />
            <Input
              value={assetNavSearch}
              onChange={(e) => setAssetNavSearch(e.target.value)}
              placeholder="搜索资产"
              className="h-7 pl-7 pr-7 text-xs"
              aria-label="搜索资产"
              data-testid="asset-nav-search"
            />
            {assetNavSearch && (
              <button
                type="button"
                onClick={() => setAssetNavSearch('')}
                aria-label="清空搜索"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
        {/* [v73j] 待审核提示：有草稿资产时提示并可一键筛出 */}
        {reviewCounts.draft > 0 && reviewFilter !== 'draft' && (
          <button
            type="button"
            onClick={() => setReviewFilter('draft')}
            className="flex w-full shrink-0 items-center gap-1.5 border-b border-border px-3 py-1.5 text-left text-[11px] text-warning transition-colors hover:bg-muted"
          >
            <Clock3 className="h-3 w-3 shrink-0" />
            待审核 {reviewCounts.draft} 个
          </button>
        )}
        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain p-2">
          {/* [v178-优化2] 搜索期间：无匹配组（不在可见列表内）自动隐藏；
              搜索时强制 effectiveOpen=true（不让 openGroups 的折叠偏好阻挡命中项） */}
          {navGroups.length === 0 && assetNavSearch.trim() && (
            <p className="px-2 py-4 text-center text-xs text-muted-foreground">无匹配资产</p>
          )}
          {navGroups.map((g) => {
            const k = g.kind;
            const Icon = kindIcon[k];
            const expanded = g.effectiveOpen;
            return (
              <div key={k}>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => scrollToGroup(k)}
                    className={cn(
                      'flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-2 text-left text-sm font-medium transition-colors hover:bg-muted',
                      kind === k && 'bg-muted text-foreground'
                    )}
                  >
                    <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{GROUP_TITLE[k]}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{g.items.length}</span>
                  </button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 shrink-0"
                    onClick={() => toggleGroup(k)}
                    aria-label={`${expanded ? '折叠' : '展开'}${GROUP_TITLE[k]}`}
                    /* [v178-优化2] 搜索期间禁用手动折叠：避免与「自动展开命中项」语义冲突 */
                    disabled={!!assetNavSearch.trim()}
                  >
                    {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  </Button>
                </div>
                {expanded && (
                  g.items.length === 0 ? (
                    <p className="py-1.5 pl-9 text-xs text-muted-foreground">暂无资产</p>
                  ) : (
                    <div className="space-y-0.5">
                      {g.items.map((a) => (
                        <button
                          key={a.id}
                          type="button"
                          /* [v73n] 工作台模式下点击左侧资产项直接切换该角色的工作台：
                             原 scrollToAsset 仅滚动中间卡片区，工作台内该区已被 hidden，故点击无反应
                           [v162d] 用户优化点3：非工作台模式下也直接**进入制作工作台**
                             （与卡片图片点击口径统一），不再只做滚动定位——用户要求
                             「点击就直接跳到那个制作页去」。 */
                          onClick={() => openStudio(a)}
                          className={cn(
                            /* [v73o] focus-visible:ring-offset-0：点击后蓝色 focus 环不向外扩展，
                               避免第一个资产项在 aside overflow-hidden 里左边被裁掉 */
                            'flex w-full items-center gap-2 rounded px-2 py-1.5 pl-8 text-left text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-offset-0',
                            studioAsset?.id === a.id && 'bg-primary/10 text-primary'
                          )}
                        >
                          {/* [v72d] 资产项前补分组小图标（对齐参考截图的导航样式） */}
                          <Icon className="h-3.5 w-3.5 shrink-0 opacity-70" />
                          <span className="truncate">{a.name}</span>
                        </button>
                      ))}
                    </div>
                  )
                )}
              </div>
            );
          })}
        </div>
      </aside>

      {/* [v73] 制作工作台：从卡片「制作」进入（[v73m] 左侧资产导航保持原样，仅中间区域切换） */}
      {/* [v73n] key={studioAsset.id}：切换角色时重挂载工作台，重置内部状态（idx/参考图/年龄段等），避免串台 */}
      {studioAsset && (
        <AssetStudioPanel
          key={studioAsset.id}
          asset={studioAsset}
          assets={rootAssets}
          onBack={() => setStudioAsset(null)}
          onChanged={() => void refreshAfterStudio()}
        />
      )}

      {/* [v72] 中：资产内容区（自身滚动，从上往下预览三大分类） */}
      <div ref={contentRef} className={cn('min-w-0 flex-1 space-y-6 lg:pr-1', studioAsset ? 'hidden' : 'lg:overflow-y-auto')}>
      {/* 页头 */}
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        {/* [v274] 🔴 这里必须给最小宽度：标题区是 flex-1（basis 0），按钮区 basis = max-content，
            两边 shrink 都是 1 但「basis 之和 < 容器」时根本不触发收缩 —— 结果按钮拿走全部宽度，
            描述只剩 ~20px（实测每行 1 个字）。加 min-w 让按钮不得不换行。 */}
        <div className="flex-1 min-w-0 md:min-w-[280px]">
          <h1 className="text-2xl font-bold text-balance">资产库</h1>
          <p className="text-sm text-muted-foreground mt-1">
            集中管理场地 / 人物 / 道具资产，个人资产可申请公开供全平台引用
          </p>
        </div>
        {/* [v274] 加了「跨项目复用」后这里到 6 个按钮：原来的 shrink-0 会死守最大宽度，
            把左边描述压成一条竖排细条（实测 1080px 下「集中管理场地 / 人物 / 道具资产…」每行只剩 3 字）。
            现在允许收缩 + 换行，窄屏时按钮排到第二行，描述保持可读。 */}
        <div className="flex flex-wrap items-center gap-2 md:justify-end md:min-w-0">
          <Button variant="outline" onClick={() => document.getElementById('asset-upload-input')?.click()}>
            <Upload className="h-4 w-4 mr-2" /> 上传
          </Button>
          <input id="asset-upload-input" type="file" accept=".jpg,.jpeg,.png,.webp" className="hidden" onChange={handleUpload} />
          {/* v32: 批量自动生成（选项目 → character/location/prop 三类资产） */}
          <Button variant="outline" onClick={() => { setAutoTaskId(null); setAutoTask(null); setAutoOpen(true); }}>
            <Wand2 className="h-4 w-4 mr-2" /> 自动生成
          </Button>
          {/* [v118] 资产抽取：从剧本提取资产只建记录，不生成图片
              [v170] 默认项目改用 pickDefaultProjectId（原先写死 projects[0] = 最新创建的项目，
              常无剧本 → 候选为空；且丢掉了 URL 里的当前项目）。projects 为空时回落 autoProjectId /
              当前筛选，最后才留空交给用户手选。 */}
          <Button variant="outline" onClick={() => {
            setExtractProjectId(
              projects.length ? pickDefaultProjectId(projects) : (autoProjectId || projectFilter),
            );
            setExtractOpen(true);
          }}>
            <Boxes className="h-4 w-4 mr-2" /> 资产抽取
          </Button>
          {/* [v274] 跨项目复用：系列剧第二季直接搬上一季的角色造型（含年龄段/造型/参考图） */}
          <Button variant="outline" data-testid="asset-reuse-open" onClick={() => setReuseOpen(true)}>
            <FolderInput className="h-4 w-4 mr-2" /> 跨项目复用
          </Button>
          {/* [v212] 新增资产（手工建记录，不调模型）：放在「生成资产」左边 */}
          <Button variant="outline" data-testid="asset-add-manual" onClick={openManualAdd}>
            <Plus className="h-4 w-4 mr-2" /> 新增资产
          </Button>
          <Button onClick={() => { setForm((f) => ({ ...f, kind, projectId: projectFilter })); setOpen(true); }}>
            <Sparkles className="h-4 w-4 mr-2" /> 生成资产
          </Button>
        </div>
      </div>

      {/* 我的/公共 主 Tab + 项目筛选（[v72] 类型 Tab 已由左侧资产导航取代） */}
      <div className="flex flex-col md:flex-row gap-3 md:items-center justify-between">
        <Tabs value={scope} onValueChange={(v) => setScope(v as 'my' | 'public')}>
          <TabsList className="grid w-full grid-cols-2 md:w-auto">
            <TabsTrigger value="my">我的资产</TabsTrigger>
            <TabsTrigger value="public">公共资产库</TabsTrigger>
          </TabsList>
        </Tabs>
        {/* v68: 项目筛选 + [v73j] 审核状态筛选 */}
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
          <Select value={projectFilter} onValueChange={setProjectFilter}>
            <SelectTrigger className="w-full sm:w-48 h-9 text-xs"><SelectValue placeholder="全部项目" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="">全部项目</SelectItem>
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={reviewFilter === '' ? 'all' : reviewFilter}
            onValueChange={(v) => setReviewFilter(v === 'all' ? '' : (v as 'draft' | 'approved' | 'rejected'))}
          >
            <SelectTrigger className="w-full sm:w-44 h-9 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部状态</SelectItem>
              <SelectItem value="draft">草稿 · 待审核（{reviewCounts.draft}）</SelectItem>
              <SelectItem value="approved">已批准（{reviewCounts.approved}）</SelectItem>
              <SelectItem value="rejected">已拒绝（{reviewCounts.rejected}）</SelectItem>
            </SelectContent>
          </Select>
          {/* [v162] 一键审核（用户优化点4）：批量批准当前筛选下的草稿资产。
              仅在有草稿时出现，避免常态占位；就地显示「审核中…」，不弹窗。 */}
          {draftTargets.length > 0 ? (
            <Button
              size="sm"
              variant="outline"
              className="w-full sm:w-auto h-9 text-xs"
              disabled={batchReviewing}
              onClick={() => void handleBatchApprove()}
              title={`批准当前筛选下的 ${draftTargets.length} 个草稿资产（每项取当前应审的图设为封面）`}
            >
              {batchReviewing ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />}
              {batchReviewing ? '审核中…' : `一键审核（${draftTargets.length}）`}
            </Button>
          ) : null}
        </div>
      </div>

      {/* [v72e] 小屏分类快捷条：lg 以下左侧导航隐藏，用横向 chips 保证分类仍可点击跳转 */}
      <div data-testid="asset-category-chips" className="flex items-center gap-2 overflow-x-auto pb-1 lg:hidden">
        {groups.map(({ kind: k, items }) => {
          const ChipIcon = kindIcon[k];
          return (
            <button
              key={k}
              type="button"
              onClick={() => scrollToGroup(k)}
              className={cn(
                'flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors',
                kind === k
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border text-muted-foreground hover:bg-muted'
              )}
            >
              <ChipIcon className="h-3.5 w-3.5 shrink-0" />
              {GROUP_TITLE[k]}
              <span className="text-xs opacity-70">{items.length}</span>
            </button>
          );
        })}
      </div>

      {/* 卡片网格 */}
      {loading ? (
        <div className="flex items-center justify-center py-24 text-muted-foreground">
          <Loader2 className="h-6 w-6 animate-spin mr-2" />加载中…
        </div>
      ) : !visibleAssets.length ? (
        <Card><CardContent className="py-16 text-center text-sm text-muted-foreground">
          {assets.length > 0
            ? `当前筛选条件下没有资产（你共有 ${assets.length} 个）${reviewFilter ? '，可切回「全部状态」查看' : ''}`
            : scope === 'my' ? '还没有资产，点击右上角「生成资产」或「上传」开始' : '公共资产库暂无资产，可在「我的资产」中申请公开'}
        </CardContent></Card>
      ) : (
        /* [v72] 三大分类分组（场地资产 / 角色资产 / 道具资产），每组带锚点 id 供左侧导航定位 */
        <div className="space-y-8">
          {groups.map(({ kind: k, items }) => {
            const GroupIcon = kindIcon[k];
            return (
              <section key={k} id={`asset-group-${k}`} className="space-y-3 scroll-mt-2">
                <div className="flex items-center gap-2">
                  <GroupIcon className="h-4 w-4 shrink-0 text-primary" />
                  <h2 className="text-sm font-semibold">{GROUP_TITLE[k]}</h2>
                  <Badge variant="secondary" className="h-5 shrink-0 px-1.5 text-[10px]">{items.length}</Badge>
                  {/* [v118] 分类级「新增」按钮：椭圆方块，左右各一个 + 号，中间「新增」文字；点击打开生成弹窗并预置类型 */}
                  <button
                    type="button"
                    data-testid={`add-asset-${k}`}
                    onClick={() => { setForm((f) => ({ ...f, kind: k, projectId: projectFilter })); setOpen(true); }}
                    title={`新增${GROUP_TITLE[k]}`}
                    className="ml-1 flex shrink-0 items-center gap-0.5 rounded-full border border-primary/40 bg-primary/5 px-1.5 py-0.5 text-primary transition-colors hover:border-primary hover:bg-primary/10"
                  >
                    <Plus className="h-3 w-3" />
                    <span className="text-xs font-medium leading-none">新增</span>
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
                {items.length === 0 ? (
                  <p className="text-xs text-muted-foreground">暂无{GROUP_TITLE[k]}</p>
                ) : (
                  <div className="grid grid-cols-1 gap-4 pl-1 sm:grid-cols-2 xl:grid-cols-3">
                    {/* [v73o] pl-1 给卡片 ring-2 ring-primary 左侧留足空间，避免第一个卡片高亮环贴边被裁 */}
                    {items.map((a) => {
            const Icon = kindIcon[a.kind] ?? Wrench;
            /* [v204] 卡片图区：多张图可切换 + 图片完整显示（不再被 4:3 容器裁掉上下）
               - shots：人物=每个造型最新一张（批准优先）；道具/场地=该资产全部历史图
               - displayUrl：当前展示的图，没有切换数据时回落资产封面 a.imageUrl */
            const shots = cardShots[a.id] ?? [];
            const shotIdx = Math.min(cardShotIdx[a.id] ?? 0, Math.max(shots.length - 1, 0));
            const curShot = shots[shotIdx];
            const displayUrl = curShot?.imageUrl || a.imageUrl;
            /* [v205] 多年龄段 → 图区分块：2 个=2 列、3 个=3 列、4 个=2 列（2×2）、5-9 个=3 列；
               每块 = 该年龄段（显示的图 = 该年龄主造型，块内多造型可切） */
            const cells = cardAgeCells[a.id] ?? [];
            const multiAge = cells.length > 1;
            const cols = cells.length === 2 ? 2 : cells.length === 4 ? 2 : Math.min(cells.length, 3);
            /* [v207] 多块模式的「操作目标块」= 鼠标当前停留的那一块（没进过任何块则第 1 块），
               四角按钮对它的「当前显示图 / 主造型资产」生效 */
            return (
              <Card key={a.id} id={`asset-card-${a.id}`} className="flex h-full flex-col overflow-hidden scroll-mt-20 transition-shadow">
                <div data-shot-anchor={a.id} className={cn('bg-muted overflow-hidden group relative', multiAge ? 'p-1.5' : 'aspect-[4/3]')}>
                  {multiAge ? (
                    <>
                    <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                      {cells.map((c, ci) => {
                        const key = `${a.id}:${ci}`;
                        const si = Math.min(cellShotIdx[key] ?? 0, Math.max(c.shots.length - 1, 0));
                        const url = c.shots[si] || '';
                        return (
                          <div
                            key={c.ageId}
                            data-testid={`asset-age-cell-${a.id}-${ci}`}
                            className="group/cell relative aspect-square overflow-hidden rounded-md border border-border/60 bg-background/60"
                          >
                            <button
                              type="button"
                              className="block h-full w-full cursor-pointer"
                              onClick={() => openStudio(c.mainAsset)}
                              aria-label={`制作 ${a.name}`}
                              title={`进入「${a.name}」制作页`}
                            >
                              {url ? (
                                <img src={cacheBust(url, refreshKey[a.id])} alt={a.name} className="h-full w-full object-contain" loading="lazy" />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center text-muted-foreground/60">
                                  <Icon className="h-6 w-6" />
                                </div>
                              )}
                            </button>
                            {/* [v207] 用户要求：多年龄段分块后，鼠标滑到**哪一块**，那一块自己出现四角操作
                                （2×2 大热区 + 中文标签，和单图卡片一致的手感）。
                                作用对象 = 本块的当前显示图 / 该年龄段主造型资产，不会串到别的年龄段。
                                未 hover 时整层 pointer-events-none，不挡住「点图进制作页」。
                                z-20 但低于块内切换条（z-30），切换条仍可点。 */}
                            <div
                              data-testid={`asset-age-cell-acts-${a.id}-${ci}`}
                              className="pointer-events-none absolute inset-0 z-20 grid grid-cols-2 grid-rows-2 gap-1 p-1 opacity-0 transition-opacity group-hover/cell:pointer-events-auto group-hover/cell:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100"
                            >
                              <button
                                type="button"
                                data-testid={`asset-age-cell-refresh-${a.id}-${ci}`}
                                onClick={() => refreshImage(a, url)}
                                disabled={!url}
                                aria-label={`刷新 ${a.name}`}
                                title="刷新图片（重新加载）"
                                className="flex flex-col items-center justify-center gap-0.5 rounded-md bg-black/60 text-white transition-colors hover:bg-black/80 disabled:opacity-40"
                              >
                                <RefreshCw className="h-3.5 w-3.5" />
                                <span className="text-[9px] leading-none">刷新</span>
                              </button>
                              <button
                                type="button"
                                data-testid={`asset-age-cell-fullscreen-${a.id}-${ci}`}
                                onClick={() => void openImageViewer(c.age, url)}
                                aria-label={`全屏查看 ${a.name} 该年龄段的图片`}
                                title="全屏查看本年龄段图片"
                                className="flex flex-col items-center justify-center gap-0.5 rounded-md bg-black/60 text-white transition-colors hover:bg-black/80"
                              >
                                <Maximize2 className="h-3.5 w-3.5" />
                                <span className="text-[9px] leading-none">全屏</span>
                              </button>
                              <button
                                type="button"
                                data-testid={`asset-age-cell-upload-${a.id}-${ci}`}
                                onClick={() => document.getElementById(`asset-upload-${c.mainAsset.id}`)?.click()}
                                disabled={uploadingId === c.mainAsset.id}
                                aria-label={`上传 ${a.name}`}
                                title="上传图片替换该年龄段主造型图"
                                className="flex flex-col items-center justify-center gap-0.5 rounded-md bg-black/60 text-white transition-colors hover:bg-black/80 disabled:cursor-wait disabled:opacity-40"
                              >
                                {uploadingId === c.mainAsset.id
                                  ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  : <Upload className="h-3.5 w-3.5" />}
                                <span className="text-[9px] leading-none">上传</span>
                              </button>
                              <button
                                type="button"
                                data-testid={`asset-age-cell-download-${a.id}-${ci}`}
                                onClick={() => void downloadAssetImage(a, url)}
                                disabled={!url}
                                aria-label={`下载 ${a.name}`}
                                title="下载图片"
                                className="flex flex-col items-center justify-center gap-0.5 rounded-md bg-black/60 text-white transition-colors hover:bg-black/80 disabled:opacity-40"
                              >
                                <Download className="h-3.5 w-3.5" />
                                <span className="text-[9px] leading-none">下载</span>
                              </button>
                            </div>
                            {/* 块内切换条：该年龄段有多个造型时可按造型切换（只切换本块的图）
                                z-30 盖在四角操作层之上，hover 时仍能点 */}
                            {c.shots.length > 1 && (
                              <div
                                data-testid={`asset-age-cell-bar-${a.id}-${ci}`}
                                className="absolute inset-x-0 bottom-1 z-30 flex items-center gap-1 px-1.5"
                              >
                                {c.shots.map((u, i) => (
                                  <button
                                    key={u}
                                    type="button"
                                    data-testid={`asset-age-cell-shot-${a.id}-${ci}-${i}`}
                                    aria-label={`第 ${i + 1} 张`}
                                    title={`第 ${i + 1} / ${c.shots.length} 张`}
                                    onClick={(e) => { e.stopPropagation(); setCellShotIdx((prev) => ({ ...prev, [key]: i })); }}
                                    className={cn(
                                      'h-1 min-w-0 flex-1 rounded-full shadow-[0_1px_3px_rgba(0,0,0,0.35)] transition-colors',
                                      i === si ? 'bg-primary' : 'bg-primary/30 hover:bg-primary/60',
                                    )}
                                  />
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {/* [v207] 每块一个隐藏上传 input（上传替换该年龄段主造型的图） */}
                    {cells.map((c) => (
                      <input
                        key={`up-${c.ageId}`}
                        id={`asset-upload-${c.mainAsset.id}`}
                        type="file"
                        accept=".jpg,.jpeg,.png,.webp"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleCardUpload(c.mainAsset, f, a);
                          e.target.value = '';
                        }}
                      />
                    ))}
                    </>
                  ) : displayUrl ? (
                    <>
                      {/* [v162d] 用户优化点3：「资产页面里面点击就直接跳到那个制作页去」。
                          原先点图片只是打开全屏看图（要进制作页必须再点卡片下方的「制作」按钮），
                          多点一步。现改为**点图片 = 进制作工作台**；「全屏查看全部图片」仍保留在
                          右上角悬浮按钮上（hover 显示），功能不丢。 */}
                      <button
                        type="button"
                        className="block h-full w-full cursor-pointer"
                        onClick={() => openStudio(a)}
                        aria-label={`制作 ${a.name}`}
                        title={`进入「${a.name}」制作页`}
                      >
                        {/* [v73l] 刷新后 src 带时间戳 -> 强制重新请求图片
                            [v204] object-cover → object-contain：9:16 竖图不再被裁掉上下（人物看得全） */}
                        <img src={cacheBust(displayUrl, refreshKey[a.id])} alt={a.name} className="h-full w-full object-contain" loading="lazy" />
                      </button>
                      {/* [v73l] 鼠标滑入：四角操作（可点区域占卡片 1/3，图标适中）—— 左上刷新 / 右上全屏 / 左下上传 / 右下下载 */}
                      <div className="pointer-events-none absolute inset-0 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        {/* 左上：刷新（重新加载该图片，不重新生成） */}
                        <button
                          type="button"
                          onClick={() => refreshImage(a, displayUrl)}
                          aria-label={`刷新 ${a.name}`}
                          title="刷新图片（重新加载）"
                          className="pointer-events-auto absolute left-1 top-1 flex h-1/3 w-1/3 items-center justify-center rounded-lg text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] transition-colors hover:bg-black/35"
                        >
                          <RefreshCw className="h-8 w-8" />
                        </button>
                        {/* 右上：全屏（查看该资产全部图片）
                            [v204] 传当前显示的图 → 打开就停在用户切换后的那张 */}
                        <button
                          type="button"
                          onClick={() => void openImageViewer(a, displayUrl)}
                          aria-label={`全屏 ${a.name}`}
                          title="全屏查看全部图片"
                          className="pointer-events-auto absolute right-1 top-1 flex h-1/3 w-1/3 items-center justify-center rounded-lg text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] transition-colors hover:bg-black/35"
                        >
                          <Maximize2 className="h-8 w-8" />
                        </button>
                        {/* 左下：上传（替换主图） */}
                        <button
                          type="button"
                          onClick={() => document.getElementById(`asset-upload-${a.id}`)?.click()}
                          disabled={uploadingId === a.id}
                          aria-label={`上传 ${a.name}`}
                          title="上传图片替换主图"
                          className="pointer-events-auto absolute bottom-1 left-1 flex h-1/3 w-1/3 items-center justify-center rounded-lg text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] transition-colors hover:bg-black/35 disabled:cursor-wait"
                        >
                          {uploadingId === a.id
                            ? <Loader2 className="h-8 w-8 animate-spin" />
                            : <Upload className="h-8 w-8" />}
                        </button>
                        {/* 右下：下载 */}
                        <button
                          type="button"
                          onClick={() => void downloadAssetImage(a, displayUrl)}
                          aria-label={`下载 ${a.name}`}
                          title="下载图片"
                          className="pointer-events-auto absolute bottom-1 right-1 flex h-1/3 w-1/3 items-center justify-center rounded-lg text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] transition-colors hover:bg-black/35"
                        >
                          <Download className="h-8 w-8" />
                        </button>
                      </div>
                      {/* [v204] 切换条：多张可切换的图（**仅人物** —— 一个角色多个造型/年龄段）。
                          位置抬高到距底部 12px；每条 `flex-1` 按条数**平分**可用宽度
                          （左右 px-4 内边距保证总宽不超过卡片），当前那条只靠颜色区分、不加长度。
                          点击只切图，不进入制作页（stopPropagation，否则会穿透到整图那个「进制作页」按钮）。
                          z-20 保证盖在 hover 四角浮层之上可点。
                          [v204d] 场地/道具不加切换条（只有一张主图，历史图走全屏查看器），已还原。 */}
                      {a.kind === '人物' && shots.length > 1 && (
                        <div
                          data-testid={`asset-shot-bar-${a.id}`}
                          className="absolute inset-x-0 bottom-3 z-20 flex items-center gap-1.5 px-4"
                        >
                          {shots.map((s, i) => (
                            <button
                              key={s.id}
                              type="button"
                              data-testid={`asset-shot-${a.id}-${i}`}
                              aria-label={`查看第 ${i + 1} 张`}
                              title={`第 ${i + 1} / ${shots.length} 张`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setCardShotIdx((prev) => ({ ...prev, [a.id]: i }));
                              }}
                              className={cn(
                                'h-1.5 min-w-0 flex-1 rounded-full shadow-[0_1px_3px_rgba(0,0,0,0.35)] transition-colors',
                                i === shotIdx ? 'bg-primary' : 'bg-primary/35 hover:bg-primary/60',
                              )}
                            />
                          ))}
                        </div>
                      )}
                      <input
                        id={`asset-upload-${a.id}`}
                        type="file"
                        accept=".jpg,.jpeg,.png,.webp"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void handleCardUpload(a, f);
                          e.target.value = '';
                        }}
                      />
                    </>
                  ) : (
                    /* [v80] 无主图：灰色「暂无图片」占位（拒绝/删除全部图片后主图为空时显示，不再残留旧图） */
                    <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-muted-foreground/70">
                      <Icon className="h-9 w-9" />
                      <span className="text-xs">暂无图片</span>
                    </div>
                  )}
                </div>
                <CardContent className="p-3 space-y-2 flex-1 flex flex-col">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium truncate flex-1 min-w-0">{a.name}</p>
                    <Badge variant="secondary" className="shrink-0 text-[10px]">{a.kind}</Badge>
                  </div>
                  {/* [v80h] 卡片描述 = 剧本角色信息描述（scriptDescription）优先，其次资产提示词 description */}
                  <p className="text-xs text-muted-foreground line-clamp-2 flex-1">{a.scriptDescription || a.description || '暂无描述'}</p>
                  <div className="flex flex-wrap items-center gap-1">
                    {a.tags?.slice(0, 3).map((t) => (
                      <Badge key={t} variant="outline" className="text-[10px] px-1.5">{t}</Badge>
                    ))}
                    {/* [v73] 图片审核状态：草稿（默认）/ 已批准 / 已拒绝 */}
                    {a.reviewStatus === 'approved' ? (
                      <Badge className="text-[10px] px-1.5 gap-1"><CheckCircle2 className="h-3 w-3" />已批准</Badge>
                    ) : a.reviewStatus === 'rejected' ? (
                      <Badge variant="outline" className="text-[10px] px-1.5 gap-1 border-destructive/60 text-destructive">
                        <AlertCircle className="h-3 w-3" />已拒绝
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-[10px] px-1.5 gap-1 text-muted-foreground">
                        <Clock3 className="h-3 w-3" />草稿
                      </Badge>
                    )}
                    {/* [B6-需求3] 火山人像库同步标识：已同步的素材显示 volcAssetId，便于确认是否入库 */}
                    {a.volcAssetId && (
                      <Badge
                        variant="outline"
                        title={`火山素材 ID：${a.volcAssetId}`}
                        className="text-[10px] px-1.5 gap-1 border-primary/50 text-primary"
                      >
                        <UserSquare className="h-3 w-3" />已同步火山
                      </Badge>
                    )}
                    {/* 审核状态: 审核中 / 已公开 / 已驳回（附原因） / 私有 */}
                    {a.publicStatus === 'pending' && (
                      <Badge variant="outline" className="text-[10px] px-1.5 gap-1 border-chart-5/60 text-chart-5">
                        <Clock3 className="h-3 w-3" />审核中
                      </Badge>
                    )}
                    {a.visibility === 'public' && a.publicStatus === 'approved' && (
                      <Badge className="text-[10px] px-1.5 gap-1"><CheckCircle2 className="h-3 w-3" />已公开</Badge>
                    )}
                    {a.publicStatus === 'rejected' && (
                      <Badge variant="outline" className="text-[10px] px-1.5 gap-1 border-destructive/60 text-destructive">
                        <AlertCircle className="h-3 w-3" />已驳回
                      </Badge>
                    )}
                    {a.publicStatus !== 'pending' && a.publicStatus !== 'approved' && a.publicStatus !== 'rejected' && scope === 'my' && a.visibility !== 'public' && (
                      <Badge variant="outline" className="text-[10px] px-1.5 text-muted-foreground">私有</Badge>
                    )}
                    {/* [v127] 归属项目标识：让「这个资产属于哪个项目」一眼可见。
                        未归属（project_id 为空）用警示色标出——这类资产不绑定项目，任何项目的分镜制作都能选到。 */}
                    {scope === 'my' && (a.projectId ? (
                      <Badge
                        variant="outline"
                        className="max-w-[9rem] truncate text-[10px] px-1.5 text-muted-foreground"
                        title={`归属项目：${projects.find((p) => p.id === a.projectId)?.name ?? a.projectId}`}
                      >
                        {projects.find((p) => p.id === a.projectId)?.name ?? '已归属项目'}
                      </Badge>
                    ) : (
                      <Badge
                        variant="outline"
                        className="text-[10px] px-1.5 gap-1 border-warning/60 text-warning"
                        title="未归属项目：不绑定项目，任何项目的分镜制作都能选到；点下方「归属」可指定项目"
                      >
                        <AlertCircle className="h-3 w-3" />未归属
                      </Badge>
                    ))}
                  </div>
                  {a.publicStatus === 'rejected' && a.rejectReason && (
                    <p className="text-[10px] text-destructive line-clamp-2" title={a.rejectReason}>驳回原因：{a.rejectReason}</p>
                  )}
                  <p className="text-[10px] text-muted-foreground">{a.createdAt ? `创建于 ${a.createdAt}` : ''}</p>
                  <div className="flex gap-0.5 pt-1 mt-auto">
                    {scope === 'my' && a.publicStatus !== 'pending' && a.visibility !== 'public' && a.publicStatus !== 'approved' && (
                      <Button variant="ghost" size="sm" className="h-7 text-xs px-1.5" onClick={() => handleApplyPublic(a)}>
                        <LinkIcon className="h-3 w-3 mr-1" />{a.publicStatus === 'rejected' ? '重新申请' : '申请公开'}
                      </Button>
                    )}
                    {scope === 'my' && (a.publicStatus === 'pending' || a.publicStatus === 'approved') && (
                      <Button variant="ghost" size="sm" className="h-7 text-xs px-1.5" onClick={() => handleCancelPublic(a)}>
                        <Undo2 className="h-3 w-3 mr-1" />{a.publicStatus === 'pending' ? '撤销申请' : '取消公开'}
                      </Button>
                    )}
                    {scope === 'my' && (
                      <>
                        {/* [v73b] 制作：进入该资产的制作工作台（重生成已改为图片左上角「刷新」） */}
                        <Button variant="ghost" size="sm" className="h-7 text-xs px-1.5 text-primary hover:text-primary" onClick={() => openStudio(a)}>
                          <Wand2 className="h-3 w-3 mr-1" />制作
                        </Button>
                        <Button variant="ghost" size="sm" className="h-7 text-xs px-1.5" onClick={() => showRefs(a)}>
                          <LinkIcon className="h-3 w-3 mr-1" />引用
                        </Button>
                        {/* [v127] 归属：指定/更换该资产所属项目（未归属的资产生效后即可在对应项目下筛选到） */}
                        <Button
                          variant="ghost"
                          size="sm"
                          className={`h-7 text-xs px-1.5 ${a.projectId ? '' : 'text-warning hover:text-warning'}`}
                          data-testid={`assign-asset-${a.id}`}
                          onClick={() => openAssign(a)}
                        >
                          <FolderInput className="h-3 w-3 mr-1" />归属
                        </Button>
                        <Button variant="ghost" size="sm" className="h-7 text-xs px-1.5 text-destructive hover:text-destructive" onClick={() => void handleDelete(a)}>
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
      </div>
    </div>

      {/* 生成资产弹窗 */}
      {/* [v212] 新增资产弹窗：手工建记录（不调生成模型、不扣积分），封面图可选 */}
      <Dialog open={manualOpen} onOpenChange={setManualOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
          <DialogHeader>
            <DialogTitle>新增资产</DialogTitle>
            <DialogDescription>手工创建一条资产记录，不调用生成模型、不消耗积分。</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>资产类型</Label>
              <div className="flex gap-2">
                {KINDS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    data-testid={`manual-kind-${k}`}
                    onClick={() => setManualForm((f) => ({ ...f, kind: k }))}
                    className={cn(
                      'rounded-full border px-4 py-1.5 text-sm font-medium transition-colors',
                      manualForm.kind === k
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-muted-foreground hover:border-primary/60 hover:text-foreground',
                    )}
                  >
                    {k}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="manual-name">资产名称 <span className="text-destructive">*</span></Label>
              <Input
                id="manual-name"
                value={manualForm.name}
                onChange={(e) => setManualForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="例如：雨夜霓虹街头"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="manual-project">归属项目</Label>
              <Select
                value={manualForm.projectId || '__none__'}
                onValueChange={(v) => setManualForm((f) => ({ ...f, projectId: v === '__none__' ? '' : v }))}
              >
                <SelectTrigger id="manual-project"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">不归属项目（全局素材，所有项目可用）</SelectItem>
                  {projects.map((pj) => (
                    <SelectItem key={pj.id} value={pj.id}>{pj.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="manual-desc">描述 / 提示词</Label>
              <Textarea
                id="manual-desc"
                rows={3}
                value={manualForm.description}
                onChange={(e) => setManualForm((f) => ({ ...f, description: e.target.value }))}
                placeholder="描述资产外观、风格、氛围"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="manual-tags">标签（逗号分隔）</Label>
              <Input
                id="manual-tags"
                value={manualForm.tags}
                onChange={(e) => setManualForm((f) => ({ ...f, tags: e.target.value }))}
                placeholder="例如：夜景, 都市, 霓虹"
              />
            </div>
            <div className="space-y-2">
              <Label>可见性</Label>
              <RadioGroup
                value={manualForm.visibility}
                onValueChange={(v) => setManualForm((f) => ({ ...f, visibility: v as 'private' | 'public' }))}
                className="flex gap-6"
              >
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="private" id="manual-vis-private" />
                  <Label htmlFor="manual-vis-private" className="font-normal">私有（仅自己可用）</Label>
                </div>
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="public" id="manual-vis-public" />
                  <Label htmlFor="manual-vis-public" className="font-normal">公共（公开到资产库）</Label>
                </div>
              </RadioGroup>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setManualOpen(false)}>取消</Button>
            <Button data-testid="manual-submit" onClick={() => void submitManualAdd()} disabled={manualSaving || !manualForm.name.trim()}>
              {manualSaving ? '创建中…' : '创建资产'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
          <DialogHeader>
            <DialogTitle>生成资产</DialogTitle>
            <DialogDescription>选择图像模型，按描述生成资产参考图并入库</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>资产类型</Label>
              <Select value={form.kind} onValueChange={(v) => setForm((f) => ({ ...f, kind: v as AssetKind }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {KINDS.map((k) => <SelectItem key={k} value={k}>{GROUP_TITLE[k]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {/* [v127] 归属项目：此前生成/上传资产都不传 project_id → 落 NULL → 视频制作页按项目筛选时
                选不出来自己刚建的资产。现在显式选择归属；不选则为「未归属」（全局我的素材，任何项目可用）。 */}
            <div className="space-y-2">
              <Label htmlFor="asset-project">归属项目</Label>
              <Select
                value={form.projectId || '__none__'}
                onValueChange={(v) => setForm((f) => ({ ...f, projectId: v === '__none__' ? '' : v }))}
              >
                <SelectTrigger id="asset-project"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">不归属项目（全局素材，所有项目可用）</SelectItem>
                  {projects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {form.projectId ? '已归属该项目；在其它项目下不显示' : '未归属：不绑定项目，任何项目的分镜制作都能选到'}
              </p>
            </div>
            {/* v32: 图像模型下拉（与剧本生成模型下拉 UI 复用；演示渠道标注"演示"） */}
            <div className="space-y-2">
              <Label>生成模型</Label>
              <Select value={assetModel} onValueChange={setAssetModel}>
                <SelectTrigger className="text-primary"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {/* [v73o] 图像模型去掉「默认模型」，默认选中列表第一个 */}
                  {imageModels.map((m) => (
                    <SelectItem key={m.code} value={m.code}>
                      <span className="flex items-center gap-1.5">
                        <span className={cn('truncate', m.code === assetModel && 'text-primary')}>{m.name}</span>
                        {m.simulated && <Badge variant="outline" className="h-4 px-1 text-[10px] border-warning/50 text-warning shrink-0">演示</Badge>}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">默认选中列表第一个模型；标注「演示」的模型将生成占位图</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="asset-name">资产名称</Label>
              <Input id="asset-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="例如：雨夜霓虹街头" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="asset-desc">描述 / 提示词</Label>
              <Textarea id="asset-desc" rows={3} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder="描述资产外观、风格、氛围，用于生成参考图" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="asset-tags">标签（逗号分隔）</Label>
              <Input id="asset-tags" value={form.tags} onChange={(e) => setForm((f) => ({ ...f, tags: e.target.value }))} placeholder="例如：夜景, 都市, 霓虹" />
            </div>
            <div className="space-y-2">
              <Label>可见性</Label>
              <RadioGroup value={form.visibility} onValueChange={(v) => setForm((f) => ({ ...f, visibility: v as 'private' | 'public' }))} className="flex gap-6">
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="private" id="vis-private" />
                  <Label htmlFor="vis-private" className="font-normal">私有（仅自己可用）</Label>
                </div>
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="public" id="vis-public" />
                  <Label htmlFor="vis-public" className="font-normal">公共（公开到资产库）</Label>
                </div>
              </RadioGroup>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>取消</Button>
            <Button onClick={handleCreate} disabled={creating}>
              {creating && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              <Sparkles className="h-4 w-4 mr-2" />生成并入库
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* [v73] 全屏查看器：浏览该资产全部生成图（左右切换/缩略图）+ 逐张批准/拒绝 */}
      <Dialog open={!!previewAsset} onOpenChange={(v) => { if (!v) { setPreviewAsset(null); setPreviewImages([]); } }}>
        <DialogContent className="max-w-[min(94vw,64rem)] p-0 overflow-hidden border-border">
          <button
            type="button"
            onClick={() => { setPreviewAsset(null); setPreviewImages([]); }}
            className="absolute right-3 top-3 z-10 rounded-full bg-black/60 p-2 text-white hover:bg-black/80 transition-colors"
            aria-label="关闭预览"
          >
            <X className="h-5 w-5" />
          </button>
          {imgLoading ? (
            <div className="py-24 flex items-center justify-center text-muted-foreground">
              <Loader2 className="h-6 w-6 animate-spin mr-2" />加载图片…
            </div>
          ) : previewImages.length === 0 ? (
            <div className="p-10 text-center text-sm text-muted-foreground">
              {previewAsset?.imageUrl ? '该资产暂无图片历史（历史图为使用本功能后新生成的记录）' : '该资产暂无图片'}
            </div>
          ) : (
            <div className="flex flex-col md:flex-row">
              {/* 大图 + 左右切换 + 当前图状态 */}
              <div className="relative flex-1 min-w-0 bg-black flex items-center justify-center">
                <img
                  src={previewImages[previewIdx]?.imageUrl}
                  alt={previewAsset?.name}
                  className="max-h-[70dvh] w-full object-contain"
                />
                {previewImages.length > 1 && (
                  <>
                    <Button
                      type="button" size="icon" variant="secondary"
                      className="absolute left-3 top-1/2 -translate-y-1/2 h-9 w-9"
                      onClick={() => setPreviewIdx((i) => (i - 1 + previewImages.length) % previewImages.length)}
                      aria-label="上一张"
                    >
                      <ChevronLeft className="h-5 w-5" />
                    </Button>
                    <Button
                      type="button" size="icon" variant="secondary"
                      className="absolute right-3 top-1/2 -translate-y-1/2 h-9 w-9"
                      onClick={() => setPreviewIdx((i) => (i + 1) % previewImages.length)}
                      aria-label="下一张"
                    >
                      <ChevronRight className="h-5 w-5" />
                    </Button>
                  </>
                )}
                <div className="absolute left-3 top-3">
                  {previewImages[previewIdx]?.reviewStatus === 'approved' ? (
                    <Badge className="gap-1"><CheckCircle2 className="h-3 w-3" />已批准</Badge>
                  ) : previewImages[previewIdx]?.reviewStatus === 'rejected' ? (
                    <Badge variant="outline" className="gap-1 border-destructive/60 text-destructive bg-background/80">
                      <AlertCircle className="h-3 w-3" />已拒绝
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="gap-1 bg-background/80 text-muted-foreground">
                      <Clock3 className="h-3 w-3" />草稿
                    </Badge>
                  )}
                </div>
              </div>

              {/* 右侧：资产信息 + 图片计数 + 缩略图 + 批准/拒绝 */}
              <div className="p-4 md:w-72 bg-card flex flex-col gap-3 shrink-0">
                <Badge variant="secondary" className="self-start text-[10px]">{previewAsset?.kind}</Badge>
                <p className="font-semibold text-base">{previewAsset?.name}</p>
                {/* [v80h] 查看器描述 = 用户生成该图片时的提示词（当前图片的 prompt）；
                    取不到再用资产 description，最后兜底「暂无描述」 */}
                <p className="text-xs text-muted-foreground leading-relaxed break-words">
                  {previewImages[previewIdx]?.prompt || previewAsset?.description || '暂无描述'}
                </p>
                <p className="text-[10px] text-muted-foreground">
                  共 {previewImages.length} 张 · 第 {previewIdx + 1} 张
                  {previewImages[previewIdx]?.source ? ` · ${previewImages[previewIdx]?.source === 'regenerate' ? '重生成' : previewImages[previewIdx]?.source === 'upload' ? '上传' : '生成'}` : ''}
                </p>
                <p className="text-[10px] text-muted-foreground">{previewImages[previewIdx]?.createdAt || ''}</p>
                {previewImages.length > 1 && (
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    {previewImages.map((img, i) => (
                      <button
                        key={img.id}
                        type="button"
                        onClick={() => setPreviewIdx(i)}
                        className={cn(
                          'h-14 w-14 shrink-0 overflow-hidden rounded border-2 transition-colors',
                          i === previewIdx ? 'border-primary' : 'border-transparent opacity-70 hover:opacity-100'
                        )}
                        aria-label={`查看第 ${i + 1} 张`}
                      >
                        <img src={img.imageUrl} alt="" className="h-full w-full object-cover" />
                      </button>
                    ))}
                  </div>
                )}
                {/* [v73] 批准 = 采用该图（同时设为资产封面）；拒绝 = 弃用该图 */}
                <div className="mt-auto space-y-2 pt-2">
                  <div className="flex gap-2">
                    <Button
                      type="button" size="sm" className="flex-1"
                      disabled={reviewing || previewImages[previewIdx]?.reviewStatus === 'approved'}
                      onClick={() => void reviewCurrentImage('approved')}
                    >
                      {reviewing ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />}
                      批准
                    </Button>
                    <Button
                      type="button" size="sm" variant="outline" className="flex-1 text-destructive hover:text-destructive"
                      disabled={reviewing || previewImages[previewIdx]?.reviewStatus === 'rejected'}
                      onClick={() => void reviewCurrentImage('rejected')}
                    >
                      <AlertCircle className="h-3.5 w-3.5 mr-1.5" />拒绝
                    </Button>
                  </div>
                  <p className="text-[10px] text-muted-foreground">批准后该图成为资产封面；批准/拒绝结果会记录在图片状态上。</p>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* [资产库增强] 单资产重生成弹窗（v68：可选比例 + 可编辑描述 + AI 生成提示词） */}
      <Dialog open={!!regenTarget} onOpenChange={(v) => { if (!v && !regenerating) { setRegenTarget(null); setRegenDesc(''); } }}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>重新生成 · {regenTarget?.name}</DialogTitle>
            <DialogDescription>修改提示词或比例后重新调用图像模型生成新图，覆盖当前图片</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {regenTarget?.imageUrl && (
              <div className="duotone-frame aspect-[4/3] w-full max-h-64 overflow-hidden rounded-md bg-muted">
                <img src={regenTarget.imageUrl} alt={regenTarget.name} className="w-full h-full object-contain bg-black/40" />
              </div>
            )}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="regen-desc">生成提示词（该资产的视觉描述）</Label>
                <div className="flex items-center gap-1.5">
                  {/* v69: AI 生成提示词可选 chat 模型（与下方图像模型区分）[v80] 切换同步全局选择 */}
                  <Select value={descModel} onValueChange={changeDescModel}>
                    <SelectTrigger className="h-6 w-32 text-[11px] px-2"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="default">默认模型</SelectItem>
                      {chatModels.map((m) => (
                        <SelectItem key={m.code} value={m.code}>
                          <span className="flex items-center gap-1.5">
                            <span className="truncate">{m.name}</span>
                            {m.simulated && <Badge variant="outline" className="h-4 px-1 text-[10px] border-warning/50 text-warning shrink-0">演示</Badge>}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => void handleExpandDesc()} disabled={expanding || regenerating}>
                    {expanding ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <Sparkles className="h-3 w-3 mr-1" />}
                    AI 生成提示词
                  </Button>
                </div>
              </div>
              <Textarea id="regen-desc" rows={4} value={regenDesc}
                onChange={(e) => setRegenDesc(e.target.value)}
                placeholder="描述资产外观、风格、氛围，用于生成参考图" className="text-xs" />
            </div>
            <div className="space-y-2">
              <Label>生成比例</Label>
              <div className="flex flex-wrap gap-2">
                {['9:16', '16:9', '4:3', '3:4', '1:1'].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRegenRatio(r)}
                    className={cn(
                      'rounded-full border px-4 py-1.5 text-sm font-medium transition-colors',
                      regenRatio === r
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-background text-muted-foreground hover:border-primary/60 hover:text-foreground'
                    )}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              <Label>生成模型</Label>
              <Select value={regenModel} onValueChange={setRegenModel}>
                <SelectTrigger className="text-primary"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {/* [v73o] 图像模型去掉「默认模型」，默认选中列表第一个 */}
                  {imageModels.map((m) => (
                    <SelectItem key={m.code} value={m.code}>
                      <span className="flex items-center gap-1.5">
                        <span className={cn('truncate', m.code === regenModel && 'text-primary')}>{m.name}</span>
                        {m.simulated && <Badge variant="outline" className="h-4 px-1 text-[10px] border-warning/50 text-warning shrink-0">演示</Badge>}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">默认选中列表第一个模型；标注「演示」的模型将生成占位图（不真实调用 API）</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRegenTarget(null)} disabled={regenerating}>取消</Button>
            <Button onClick={() => void handleRegenerate()} disabled={regenerating}>
              {regenerating ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-2" />}
              {regenerating ? '生成中…' : '确认重新生成'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* v32: 批量自动生成弹窗（选项目 + 选模型 + 任务进度轮询） */}
      <Dialog open={autoOpen} onOpenChange={(v) => { setAutoOpen(v); if (!v) { stopPoll(); setAutoTaskId(null); setAutoTask(null); setOnlyMissing(false); } }}>
        {/* [v133h] 弹窗加宽到 3xl 解决候选列表内容溢出产生横向滚动条 */}
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-3xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>自动生成资产</DialogTitle>
            <DialogDescription>基于项目剧本，自动批量生成 人物 / 场地 / 道具 三类资产参考图</DialogDescription>
          </DialogHeader>
          {/* v43(任务2): 上游渠道繁忙橙色提示条 */}
          <ChannelBusyBanner show={channelBusy} />
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>选择项目</Label>
              <Select value={autoProjectId} onValueChange={setAutoProjectId}>
                <SelectTrigger><SelectValue placeholder="请选择项目" /></SelectTrigger>
                <SelectContent>
                  {projects.length ? projects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  )) : <SelectItem value="none" disabled>暂无项目</SelectItem>}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">将从该项目剧本的集-幕中提取角色/场景/道具描述</p>
            </div>
            <div className="space-y-2">
              <Label>图像模型</Label>
              <Select value={autoModel} onValueChange={setAutoModel}>
                <SelectTrigger className="text-primary"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {/* [v73o] 图像模型去掉「默认模型」，默认选中列表第一个 */}
                  {imageModels.map((m) => (
                    <SelectItem key={m.code} value={m.code}>
                      <span className="flex items-center gap-1.5">
                        <span className="truncate">{m.name}</span>
                        {m.simulated && <Badge variant="outline" className="h-4 px-1 text-[10px] border-warning/50 text-warning shrink-0">演示</Badge>}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {/* v38(任务2): 资产候选勾选列表 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>可生成资产（{visibleCandidates.length}{onlyMissing ? ` / ${candidates.length}` : ''}）</Label>
                <div className="flex gap-2">
                  {/* [v174] 需求10：仅显示项目里还没有的资产并自动全选 */}
                  <Button size="sm" variant={onlyMissing ? 'default' : 'ghost'} className="h-6 px-2 text-xs" onClick={toggleOnlyMissing} disabled={!candidates.length}>仅未存在</Button>
                  <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setSelected(new Set(visibleCandidates.map((c) => c.name)))} disabled={!visibleCandidates.length}>全选</Button>
                  <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setSelected(new Set())} disabled={!candidates.length}>清空</Button>
                </div>
              </div>
              {candLoading || candidatesFor !== autoProjectId ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground py-4 justify-center"><Loader2 className="h-4 w-4 animate-spin" />加载资产清单…</div>
              ) : candidates.length === 0 ? (
                /* [v162-2] 空列表文案分因：没剧本 / 剧本里没提取到，别让用户对着「0」干猜 */
                <p className="text-xs text-muted-foreground py-4 text-center leading-relaxed">
                  {autoProjectSceneCount === 0
                    ? '该项目还没有生成剧本（0 幕），请先生成剧本，或在上方切换到其他项目'
                    : '该项目剧本里没有可提取的资产：请检查「幕」里的人物与道具是否已填写'}
                </p>
              ) : visibleCandidates.length === 0 ? (
                /* [v174] 开启「仅未存在」后候选全部已存在 → 给出明确成因，不要留一个空白列表 */
                <p className="text-xs text-muted-foreground py-4 text-center leading-relaxed">
                  该项目的 {candidates.length} 个候选资产都已存在，关闭「仅未存在」可查看全部
                </p>
              ) : (
                /* v68: 候选列表加 min-w-0 防横向滚动条 + 展示 c.desc（AI 提示词） */
                <div className="max-h-52 overflow-y-auto overflow-x-hidden space-y-1 rounded-md border border-border bg-card p-2 min-w-0">
                  {visibleCandidates.map((c) => (
                    <label key={`${c.kind}-${c.name}`} className="flex items-start gap-2 rounded px-1.5 py-1.5 hover:bg-muted/50 cursor-pointer min-h-12">
                      <Checkbox className="mt-0.5 shrink-0" checked={selected.has(c.name)} onCheckedChange={(v) => setSelected((s) => { const n = new Set(s); if (v) n.add(c.name); else n.delete(c.name); return n; })} />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5">
                          <Badge variant="outline" className="shrink-0 h-5 text-[10px]">{c.kind}</Badge>
                          <span className="text-xs font-medium truncate">{c.name}</span>
                          {c.existing && <Badge variant="secondary" className="shrink-0 h-5 text-[10px]">已存在</Badge>}
                        </div>
                        {c.desc && <p className="text-[11px] text-muted-foreground leading-snug line-clamp-2 break-all">{c.desc}</p>}
                      </div>
                    </label>
                  ))}
                </div>
              )}
            </div>
            {/* 任务进度 */}
            {autoTask && (
              <div className="space-y-2 rounded-lg border border-border bg-card p-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium flex items-center gap-1.5">
                    {autoTask.status === 'running' && <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />}
                    {autoTask.status === 'done' && <CheckCircle2 className="h-3.5 w-3.5 text-success" />}
                    {autoTask.status === 'failed' && <AlertCircle className="h-3.5 w-3.5 text-destructive" />}
                    {autoTask.status === 'running' ? '生成中…' : autoTask.status === 'done' ? '已完成' : '失败'}
                  </span>
                  <span className="text-muted-foreground">{autoTask.done}/{autoTask.total}{autoTask.failed ? ` · 失败 ${autoTask.failed}` : ''}</span>
                </div>
                <Progress value={autoTask.total ? Math.round(((autoTask.done + autoTask.failed) / autoTask.total) * 100) : 0} className="h-2" />
                {Array.isArray(autoTask.assets) && autoTask.assets.length > 0 && (
                  <div className="space-y-1 max-h-32 overflow-y-auto">
                    {autoTask.assets.map((a) => (
                      <div key={a.id} className="flex items-center gap-2 text-xs">
                        <Badge variant="outline" className="shrink-0 h-5">{a.kind}</Badge>
                        <span className="truncate flex-1 min-w-0">{a.name}</span>
                        {a.status === 'done' ? <CheckCircle2 className="h-3.5 w-3.5 text-success shrink-0" />
                          : a.status === 'failed'
                            ? <span className="shrink-0 flex items-center" title={a.error}><AlertCircle className="h-3.5 w-3.5 text-destructive" /></span>
                          : <Clock3 className="h-3.5 w-3.5 text-muted-foreground shrink-0" />}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAutoOpen(false)}>关闭</Button>
            <Button onClick={startAutoGenerate} disabled={autoStarting || !autoProjectId || selected.size === 0 || autoTask?.status === 'running'}>
              {autoStarting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Wand2 className="h-4 w-4 mr-2" />}
              {autoTask?.status === 'running' ? '生成中…' : '开始自动生成'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* [v118] 资产抽取弹窗：选项目 + 勾选候选，只建记录不生成图片（与自动生成同候选源，无模型/积分） */}
      <Dialog open={extractOpen} onOpenChange={(v) => { setExtractOpen(v); if (!v) { setExtractStarting(false); } }}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-2xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>资产抽取</DialogTitle>
            <DialogDescription>从项目剧本提取 人物 / 场地 / 道具 资产记录到资产库，只建记录不生成图片（后续可在卡片上单独生成）</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>选择项目</Label>
              <Select value={extractProjectId} onValueChange={setExtractProjectId}>
                <SelectTrigger><SelectValue placeholder="请选择项目" /></SelectTrigger>
                <SelectContent>
                  {projects.length ? projects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  )) : <SelectItem value="none" disabled>暂无项目</SelectItem>}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">将从该项目剧本的集-幕中提取角色/场景/道具描述，已存在的同名同类型资产自动跳过</p>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>可抽取资产（{candidates.length}）</Label>
                <div className="flex gap-2">
                  <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setSelected(new Set(candidates.map((c) => c.name)))} disabled={!candidates.length}>全选</Button>
                  <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => setSelected(new Set())} disabled={!candidates.length}>清空</Button>
                </div>
              </div>
              {candLoading ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground py-4 justify-center"><Loader2 className="h-4 w-4 animate-spin" />加载资产清单…</div>
              ) : candidates.length === 0 ? (
                <p className="text-xs text-muted-foreground py-4 text-center">该项目暂无可抽取的资产（请先完成剧本生成）</p>
              ) : (
                <div className="max-h-52 overflow-y-auto overflow-x-hidden space-y-1 rounded-md border border-border bg-card p-2 min-w-0">
                  {candidates.map((c) => (
                    <label key={`${c.kind}-${c.name}`} className="flex items-start gap-2 rounded px-1.5 py-1.5 hover:bg-muted/50 cursor-pointer min-h-12">
                      <Checkbox className="mt-0.5 shrink-0" checked={selected.has(c.name)} onCheckedChange={(v) => setSelected((s) => { const n = new Set(s); if (v) n.add(c.name); else n.delete(c.name); return n; })} />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5">
                          <Badge variant="outline" className="shrink-0 h-5 text-[10px]">{c.kind}</Badge>
                          <span className="text-xs font-medium truncate">{c.name}</span>
                          {c.existing && <Badge variant="secondary" className="shrink-0 h-5 text-[10px]">已存在</Badge>}
                        </div>
                        {c.desc && <p className="text-[11px] text-muted-foreground leading-snug line-clamp-2 break-all">{c.desc}</p>}
                      </div>
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setExtractOpen(false)}>关闭</Button>
            <Button onClick={() => void startExtract()} disabled={extractStarting || !extractProjectId || selected.size === 0}>
              {extractStarting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Boxes className="h-4 w-4 mr-2" />}
              {extractStarting ? '抽取中…' : '开始抽取'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 上传弹窗 */}
      <Dialog open={uploadOpen} onOpenChange={setUploadOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
          <DialogHeader>
            <DialogTitle>上传资产</DialogTitle>
            <DialogDescription>确认资产信息与可见性后入库</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="aspect-[4/3] rounded-md border border-border overflow-hidden bg-muted max-w-[240px] mx-auto">
              {uploadPreview && <img src={uploadPreview} alt="预览" className="w-full h-full object-contain" />}
            </div>
            <div className="space-y-2">
              <Label>资产类型</Label>
              <Select value={form.kind} onValueChange={(v) => setForm((f) => ({ ...f, kind: v as AssetKind }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {KINDS.map((k) => <SelectItem key={k} value={k}>{GROUP_TITLE[k]}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="upload-name">资产名称</Label>
              <Input id="upload-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="upload-desc">描述</Label>
              <Textarea id="upload-desc" rows={2} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} />
            </div>
            {/* [v127] 归属项目（上传资产同样显式选择，避免落 NULL 后在分镜制作里选不出来） */}
            <div className="space-y-2">
              <Label htmlFor="upload-project">归属项目</Label>
              <Select
                value={form.projectId || '__none__'}
                onValueChange={(v) => setForm((f) => ({ ...f, projectId: v === '__none__' ? '' : v }))}
              >
                <SelectTrigger id="upload-project"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">不归属项目（全局素材，所有项目可用）</SelectItem>
                  {projects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {form.projectId ? '已归属该项目；在其它项目下不显示' : '未归属：不绑定项目，任何项目的分镜制作都能选到'}
              </p>
            </div>
            <div className="space-y-2">
              <Label>可见性</Label>
              <RadioGroup value={form.visibility} onValueChange={(v) => setForm((f) => ({ ...f, visibility: v as 'private' | 'public' }))} className="flex gap-6">
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="private" id="up-vis-private" />
                  <Label htmlFor="up-vis-private" className="font-normal">私有</Label>
                </div>
                <div className="flex items-center space-x-2">
                  <RadioGroupItem value="public" id="up-vis-public" />
                  <Label htmlFor="up-vis-public" className="font-normal">公共</Label>
                </div>
              </RadioGroup>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setUploadOpen(false)}>取消</Button>
            <Button onClick={confirmUpload} disabled={uploading}>
              {uploading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}确认上传
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* [v127] 归属项目弹窗：给已有资产指定/更换归属项目
          （重点修历史遗留的未归属资产 —— 它们原先在分镜制作的资产选择器里按项目筛选时选不出来） */}
      <Dialog open={!!assignTarget} onOpenChange={(v) => { if (!v && !assigning) setAssignTarget(null); }}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-md">
          <DialogHeader>
            <DialogTitle>归属项目 · {assignTarget?.name}</DialogTitle>
            <DialogDescription>
              指定后该资产会出现在所选项目的分镜制作资产选择器里；选「不归属项目」则任何项目都能选到。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="assign-project">归属项目</Label>
            <Select value={assignProjectId || '__none__'} onValueChange={(v) => setAssignProjectId(v === '__none__' ? '' : v)}>
              <SelectTrigger id="assign-project"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">不归属项目（全局素材，所有项目可用）</SelectItem>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAssignTarget(null)} disabled={assigning}>取消</Button>
            <Button data-testid="assign-confirm" onClick={() => void confirmAssign()} disabled={assigning}>
              {assigning && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 引用详情弹窗 */}
      <Dialog open={refOpen} onOpenChange={setRefOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-md">
          <DialogHeader>
            <DialogTitle>资产引用情况</DialogTitle>
          </DialogHeader>
          {refLoading ? (
            <div className="flex items-center justify-center py-10 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin mr-2" />加载中…</div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <div className="w-16 h-16 rounded-md overflow-hidden bg-muted shrink-0">
                  {refs?.asset.imageUrl && <img src={refs.asset.imageUrl} alt={refs.asset.name} className="w-full h-full object-cover" />}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">{refs?.asset.name}</p>
                  <p className="text-xs text-muted-foreground">被 {refs?.list.length ?? 0} 个项目引用</p>
                </div>
              </div>
              {!refs?.list.length ? (
                <p className="py-6 text-center text-sm text-muted-foreground">暂无项目引用此资产</p>
              ) : (
                <div className="rounded-md border border-border divide-y divide-border max-h-64 overflow-y-auto">
                  {refs.list.map((r) => (
                    <div key={r.id} className="flex items-center justify-between gap-2 px-3 py-2">
                      <div className="min-w-0">
                        <p className="text-sm truncate">{r.projectName}</p>
                        <p className="text-xs text-muted-foreground">{r.createdAt}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* [v274] 跨项目复用（系列剧共享角色造型）：成功后重拉资产列表，不弹提示 */}
      <ReuseAssetsDialog
        open={reuseOpen}
        onOpenChange={setReuseOpen}
        defaultTargetProjectId={projectFilter}
        projects={projects}
        onReused={() => void load()}
      />
    </>
  );
};
