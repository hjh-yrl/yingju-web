/* v32: 剧本管理页改造——增加「导入剧本」入口（任务6）；移除流水线按钮（任务1）；生成成功后提示自动资产生成（任务4/8） */

import {
  ArrowDown, ArrowLeft, ArrowUp, BookOpen, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Clapperboard,
  Download, FileText, FileUp, Film, Loader2, Maximize2, Plus, RefreshCw, Sparkles, Trash2, Users, Wand2,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
/* [v257] 空状态里的「问 AI 助手」示例问题 */
import { AskAssistantChip } from '@/components/common/AskAssistant';
/* [v258] 按钮内积分消耗标签（口径见 CostTag.tsx 顶部注释） */
import { CREDIT_APPROX, CREDIT_UNIT, CostTag } from '@/components/common/CostTag';
import { VersionHistoryButton } from '@/components/common/VersionHistoryButton';
import { readGlobalChatModel } from '@/components/common/GlobalModelSelect';
import { GenerateScriptDialog } from '@/components/scripts/GenerateScriptDialog';
import { ScriptImportDialog } from '@/components/scripts/ScriptImportDialog';
/* [v280] 剧本标签编辑器（多选 + 自定义追加） */
import { ScriptTagsEditor } from '@/components/scripts/ScriptTagsEditor';
/* [v281] 页头只读标签行 */
import { ScriptTagsRow } from '@/components/scripts/ScriptTagsRow';
/* [B6] 视频拆解弹窗（剧本页入口） */
import { VideoReverseDialog } from '@/components/scripts/VideoReverseDialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useApp } from '@/contexts/AppContext';
import { useScriptGeneration } from '@/hooks/useScriptGeneration';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';
import type { CatalogModel, DayNight, Episode, IndoorOutdoor } from '@/types';

/* [v173-需求1] 去掉 'background'：剧本背景并入「基本信息」，不再单开左侧导航项 */
type InfoTab = 'basic' | 'characters';

type Selection =
  | { kind: 'info'; tab: InfoTab }
  | { kind: 'episode'; episodeId: string }
  | { kind: 'scene'; episodeId: string; sceneId: string };

interface SceneForm {
  title: string;
  /* [v193-需求1] 地点（真地名，如「老街面馆」）。空串 = 后端写 null → 出图候选回落幕标题。 */
  place: string;
  dayNight: DayNight;
  indoorOutdoor: IndoorOutdoor;
  summary: string;
  characters: string[];
  props: string[];
  content: string;
  endState: string;
  shootNotes: string;
}

const emptySceneForm: SceneForm = {
  title: '新幕', place: '', dayNight: 'day', indoorOutdoor: 'indoor',
  summary: '', characters: [], props: [], content: '', endState: '', shootNotes: '',
};

/** 字符串数组编辑（角色/道具多选 + 新增） */
const TagArrayEditor: React.FC<{ label: string; value: string[]; onChange: (v: string[]) => void; editable?: boolean }> = ({ label, value, onChange, editable = true }) => {
  const [input, setInput] = useState('');
  const add = () => {
    const v = input.trim();
    if (!v || value.includes(v)) { setInput(''); return; }
    onChange([...value, v]);
    setInput('');
  };
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <div className="flex flex-wrap gap-1.5 min-h-8 items-center">
        {value.length ? value.map((t) => (
          <Badge key={t} variant="secondary" className="gap-1 py-1 pr-1">
            {t}
            {editable && (
              <button type="button" onClick={() => onChange(value.filter((x) => x !== t))} className="rounded-full hover:bg-muted px-1" aria-label={`移除${t}`}>×</button>
            )}
          </Badge>
        )) : <span className="text-xs text-muted-foreground">暂无{editable ? '，在下方输入并添加' : ''}</span>}
      </div>
      {editable && (
        <div className="flex gap-2">
          <Input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} placeholder="输入后回车或点击添加" className="h-8 text-xs" />
          <Button type="button" variant="outline" size="sm" className="h-8 shrink-0" onClick={add}><Plus className="h-3 w-3 mr-1" />添加</Button>
        </div>
      )}
    </div>
  );
};

/** 日/夜 与 内/外 单选组 */
const RadioPills: React.FC<{ options: { value: string; label: string }[]; value: string; onChange: (v: string) => void }> = ({ options, value, onChange }) => (
  <div className="flex gap-1.5">
    {options.map((o) => (
      <button
        key={o.value}
        type="button"
        onClick={() => onChange(o.value)}
        className={cn('rounded-md border px-3 py-1.5 text-xs font-medium transition-colors min-h-9', value === o.value ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:bg-muted')}
      >
        {o.label}
      </button>
    ))}
  </div>
);

export const ScriptEditPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  /* [v187] 加 refreshProjects：角色描述改为后端异步生成后，前端按轮询结果刷新项目 */
  const { projects, updateProject, callModel, currentUser, applyBalance, reloadTransactions, refreshProjects } = useApp();
  const project = projects.find((p) => p.id === id);
  /* v46(fix): 权限校验改为派生布尔，在 JSX 内条件渲染，避免早返回导致 hooks 数量不一致 */

  const [episodes, setEpisodes] = useState<Episode[]>([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selection, setSelection] = useState<Selection>({ kind: 'info', tab: 'basic' });
  const [fullscreen, setFullscreen] = useState(false);
  const [rewriting, setRewriting] = useState(false);
  const [saving, setSaving] = useState(false);

  const [sceneForm, setSceneForm] = useState<SceneForm>(emptySceneForm);
  const [sceneDirty, setSceneDirty] = useState(false);
  const [episodeForm, setEpisodeForm] = useState({ title: '', logline: '', coreConflict: '', positioning: '' });
  const [episodeDirty, setEpisodeDirty] = useState(false);

  /* 加载集-幕树（空数据/旧项目兼容: 无集时停留在剧本信息页，不崩溃） */
  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const r = await api.projectEpisodes(id);
      const list = Array.isArray(r?.episodes) ? r.episodes : [];
      setEpisodes(list);
      setExpanded(new Set(list.map((e) => e?.id).filter(Boolean) as string[]));
      if (list.length && list[0]?.id) setSelection({ kind: 'episode', episodeId: list[0].id });
      else setSelection({ kind: 'info', tab: 'basic' });
    } catch {
      /* 接口异常时降级为空树，仍可浏览剧本信息 Tab */
      setEpisodes([]);
      setSelection({ kind: 'info', tab: 'basic' });
      toast.error('剧本结构加载失败，请稍后刷新重试');
    }
    setLoading(false);
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  /* 选中项变化 → 重置对应表单 */
  useEffect(() => {
    if (selection.kind === 'episode') {
      const ep = episodes.find((e) => e?.id === selection.episodeId);
      setEpisodeForm({ title: ep?.title ?? '', logline: ep?.logline ?? '', coreConflict: ep?.coreConflict ?? '', positioning: ep?.positioning ?? '' });
      setEpisodeDirty(false);
    }
    if (selection.kind === 'scene') {
      const ep = episodes.find((e) => e?.id === selection.episodeId);
      const sc = (ep?.scenes ?? []).find((s) => s?.id === selection.sceneId);
      setSceneForm({
        title: sc?.title ?? '',
        place: sc?.place ?? '',
        dayNight: sc?.dayNight === 'night' ? 'night' : 'day',
        indoorOutdoor: sc?.indoorOutdoor === 'outdoor' ? 'outdoor' : 'indoor',
        summary: sc?.summary ?? '',
        characters: Array.isArray(sc?.characters) ? sc!.characters : [],
        props: Array.isArray(sc?.props) ? sc!.props : [],
        content: sc?.content ?? '', endState: sc?.endState ?? '', shootNotes: sc?.shootNotes ?? '',
      });
      setSceneDirty(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection]);

  /* ---- 集操作 ---- */
  const addEpisode = async () => {
    try {
      const r = await api.createEpisode(id!, {});
      setEpisodes((prev) => [...prev, { ...r.episode, scenes: [] }]);
      setSelection({ kind: 'episode', episodeId: r.episode.id });
      setExpanded((prev) => new Set(prev).add(r.episode.id));
      toast.success(`已创建 ${r.episode.title}`);
    } catch { toast.error('新建集失败'); }
  };

  const removeEpisode = async (epId: string) => {
    try {
      await api.deleteEpisode(epId);
      setEpisodes((prev) => prev.filter((e) => e.id !== epId));
      setSelection({ kind: 'info', tab: 'basic' });
      toast.success('集及其幕已删除');
    } catch { toast.error('删除失败'); }
  };

  const moveEpisode = async (epId: string, dir: -1 | 1) => {
    const idx = episodes.findIndex((e) => e.id === epId);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= episodes.length) return;
    const next = [...episodes];
    [next[idx], next[target]] = [next[target], next[idx]];
    setEpisodes(next.map((e, i) => ({ ...e, episodeNo: i + 1 })));
    try {
      await api.updateEpisode(epId, { reorderList: next.map((e) => e.id) });
    } catch { toast.error('重排序失败'); void load(); }
  };

  const saveEpisode = useCallback(async (form?: typeof episodeForm) => {
    if (selection.kind !== 'episode') return;
    const payload = form ?? episodeForm;
    setSaving(true);
    try {
      await api.updateEpisode(selection.episodeId, payload);
      setEpisodes((prev) => prev.map((e) => (e?.id === selection.episodeId ? { ...e, ...payload } : e)));
    } catch { toast.error('保存失败，请重试'); }
    setSaving(false);
  }, [selection, episodeForm]);

  /* ---- 幕操作 ---- */
  const addScene = async (epId: string) => {
    try {
      const r = await api.createScene({ episodeId: epId });
      setEpisodes((prev) => prev.map((e) => (e?.id === epId ? { ...e, scenes: [...(Array.isArray(e.scenes) ? e.scenes : []), r.scene] } : e)));
      setSelection({ kind: 'scene', episodeId: epId, sceneId: r.scene.id });
      toast.success(`已创建 ${r.scene.title}`);
    } catch { toast.error('新建幕失败'); }
  };

  const removeScene = async (sceneId: string) => {
    try {
      await api.deleteScene(sceneId);
      setEpisodes((prev) => prev.map((e) => ({ ...e, scenes: (Array.isArray(e?.scenes) ? e.scenes! : []).filter((s) => s?.id !== sceneId) })));
      setSelection({ kind: 'info', tab: 'basic' });
      toast.success('幕已删除');
    } catch (e) {
      /* v37(任务1): 删除失败时用后端真实数据刷新，避免本地 state 与 DB 不一致 */
      toast.error(e instanceof Error ? e.message : '删除失败，请重试');
      void load();
    }
  };

  const moveScene = async (epId: string, sceneId: string, dir: -1 | 1) => {
    const ep = episodes.find((e) => e.id === epId);
    const list = Array.isArray(ep?.scenes) ? ep.scenes! : [];
    const idx = list.findIndex((s) => s.id === sceneId);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= list.length) return;
    const next = [...list];
    [next[idx], next[target]] = [next[target], next[idx]];
    /* v37(任务1): 乐观更新本地顺序，失败时用后端返回的真实顺序覆盖，避免串行请求中途失败触发 load() 报"剧本结构加载失败" */
    setEpisodes((prev) => prev.map((e) => (e?.id === epId ? { ...e, scenes: next.map((s, i) => ({ ...s, sceneNo: i + 1 })) } : e)));
    try {
      const r = await api.reorderScenes(epId, next.map((s) => s.id));
      setEpisodes((prev) => prev.map((e) => (e?.id === epId ? { ...e, scenes: r.scenes } : e)));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '重排序失败');
      void load();
    }
  };

  const saveScene = useCallback(async (form?: SceneForm) => {
    if (selection.kind !== 'scene') return;
    const payload = form ?? sceneForm;
    setSaving(true);
    try {
      await api.updateScene(selection.sceneId, payload);
      setEpisodes((prev) => prev.map((e) => (e?.id === selection.episodeId
        ? { ...e, scenes: (Array.isArray(e.scenes) ? e.scenes! : []).map((s) => (s?.id === selection.sceneId ? { ...s, ...payload } : s)) }
        : e)));
    } catch { toast.error('保存失败，请重试'); }
    setSaving(false);
  }, [selection, sceneForm]);

  /* ---- 剧集重写（AI 重新生成本集） ---- */
  const [generating, setGenerating] = useState(false);
  const [genInfo, setGenInfo] = useState<{ total: number; actual: number } | null>(null);
  /* v32: 剧本导入弹窗 */
  const [importOpen, setImportOpen] = useState(false);
  /* [v274] 导出 Word 进行中（防连点重复下载） */
  const [exporting, setExporting] = useState(false);
  /* [B6] 视频拆解弹窗开关（剧本页入口，落库到当前项目） */
  const [reverseOpen, setReverseOpen] = useState(false);
  /* [v164] 从任务中心点「视频拆解」卡片跳回来时带的 taskId（恢复那次拆解的结果） */
  const [reverseTaskId, setReverseTaskId] = useState('');
  const [searchParams, setSearchParams] = useSearchParams();
  /* [v164] 任务卡点击 → `/project/{id}/script-edit?reverseTask=<id>`：
     打开拆解弹窗并恢复结果（用户要求「点击任务可以看到拆解完的数据，确认之后可以导入」）。
     处理完清掉参数，避免用户手动关窗后又被弹出来。 */
  useEffect(() => {
    const rid = searchParams.get('reverseTask') || '';
    if (!rid) return;
    setReverseTaskId(rid);
    setReverseOpen(true);
    setSearchParams((prev) => { prev.delete('reverseTask'); return prev; }, { replace: true });
  }, [searchParams, setSearchParams]);
  /* v37(任务3): 剧本生成配置弹框（集数/续写/模型） */
  const [genDialogOpen, setGenDialogOpen] = useState(false);
  /* [v173-需求2] 剧本全览弹窗 */
  const [overviewOpen, setOverviewOpen] = useState(false);
  /* v68(问题1): 设定集数可编辑 */
  const [editingEpisodes, setEditingEpisodes] = useState(false);
  const [episodesDraft, setEpisodesDraft] = useState(3);

  /* [v69] 角色信息维护：chat 模型下拉 + 逐角色描述草稿 + AI 生成状态 */
  const [chatModels, setChatModels] = useState<CatalogModel[]>([]);
  /* [v135] 默认跟随顶栏全局 LLM 模型 */
  const [charModel, setCharModel] = useState(() => readGlobalChatModel() || 'default');
  const [charDrafts, setCharDrafts] = useState<Record<string, string>>({});
  const [expandingChar, setExpandingChar] = useState<string | null>(null);
  /* [v71] 一键生成所有角色描述：批量生成进度（null=未批量中）
     [v187] 进度改由**后端任务行**驱动（done=已收口角色数），不再由前端循环自己数 */
  const [expandAllState, setExpandAllState] = useState<{ done: number; total: number } | null>(null);
  /* [v187] 后端已落库的角色描述（轮询增量合并）。
     为什么不直接用 project.script：AppContext 的 projects 是全局列表，
     轮询里重取整表太重；这里是「只多不少」的增量覆盖，渲染时优先级高于 project.script。 */
  const [liveDescs, setLiveDescs] = useState<Record<string, string>>({});

  /* [v69] 加载可用的 chat 模型（角色描述 AI 生成用） */
  useEffect(() => {
    api.availableModels('chat').then((r) => setChatModels(r.models)).catch(() => setChatModels([]));
  }, []);

  /* v68(问题1): 保存设定集数（更新项目 totalEpisodes）
     [v181] 不再限死最高 99 集，仅保底 ≥1 */
  const saveEpisodes = () => {
    if (!project) return;
    const v = Math.max(1, Number(episodesDraft) || 1);
    void updateProject(project.id, { totalEpisodes: v });
    setEditingEpisodes(false);
  };

  /* [v69] 合并保存角色描述到 script.characterDescriptions（保留 title/logline/scenes） */
  const saveCharacterDescriptions = useCallback(async (descs: Record<string, string>) => {
    if (!project) return;
    const merged = { ...(project.script?.characterDescriptions ?? {}) };
    for (const [k, v] of Object.entries(descs)) merged[k] = v;
    setSaving(true);
    try {
      await api.updateProject(project.id, {
        script: {
          title: project.script?.title ?? project.name,
          logline: project.script?.logline ?? '',
          scenes: project.script?.scenes ?? [],
          characterDescriptions: merged,
        },
      });
      /* [v187] 同一份口径喂给 liveDescs：它优先级高于 project.script，
         不更新的话「刚保存的内容」会被旧的 project.script 盖回空值（假象：保存没生效） */
      setLiveDescs(merged);
      toast.success('角色描述已保存');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '保存失败');
    }
    setSaving(false);
  }, [project]);

  /* [v69] AI 通读剧本生成单个角色描述（可选 chat 模型）
     [v187] 后端已**即时落库**（scripts.content.characterDescriptions），不再需要用户点保存 */
  const handleExpandCharacter = async (character: string) => {
    if (!project) return;
    setExpandingChar(character);
    try {
      const r = await api.expandCharacterDescription(project.id, {
        character,
        model: charModel !== 'default' ? charModel : undefined,
      });
      setCharDrafts((prev) => ({ ...prev, [character]: r.description }));
      setLiveDescs((prev) => ({ ...prev, [character]: r.description }));
      if (r.simulated) toast.info(r.warning || '演示渠道已返回占位描述');
      else toast.success(`已生成「${character}」的描述，消耗 ${r.credits} 积分`);
      /* 后端已落库 → 刷新全局项目列表，保证离开本页后（资产页等）读到的也是最新描述 */
      void refreshProjects();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '角色描述生成失败');
    }
    setExpandingChar(null);
  };

  /* [v187] 一键生成所有角色描述（**后端异步任务 + 并行 + 逐条落库**）。
     重写原因（用户实测的三个问题）：
       ① 老实现是前端 `for` 串行 await，后端完全不知情 → 任务列表里看不到任何东西；
       ② 30 个角色串行要 8.5 分钟（每个 9~43s），用户只能干等一个转圈按钮；
       ③ 老实现只在**整批跑完后**才调一次 PUT 提交描述 → 中途刷新/关页，已扣费的全部消失
          （真机：30 个角色 × 2 积分 = 60 积分打水漂，scripts.content 里一个字都没有）。
     新链路：提交后立刻拿到父任务 id（任务中心自动显示「角色描绘」父卡 + N 个角色子卡），
     后端 4 路并行、每个角色一完成就落库；这里只负责轮询进度 + 增量刷新已落库的描述。
     轮询只作「显示」用途 —— 中断轮询（切页/关页）不会影响生成结果，也不会丢数据。 */
  const handleExpandAll = async () => {
    if (!project || allCharacters.length === 0) return;
    const total = allCharacters.length;
    setExpandAllState({ done: 0, total });
    try {
      const r = await api.expandAllCharacterDescriptions(project.id, {
        model: charModel !== 'default' ? charModel : undefined,
      });
      const taskId = r.taskId;
      const deadline = Date.now() + 60 * 60 * 1000;
      let lastStatus = 'running';
      /* 首次延迟 2s：任务刚提交立刻查还是「排队中」，没有信息量 */
      await new Promise((res) => setTimeout(res, 2000));
      while (Date.now() < deadline) {
        const list = await api.listScriptTasks().catch(() => null);
        const cur = list?.tasks.find((t) => t.id === taskId);
        if (cur) {
          lastStatus = cur.status;
          setExpandAllState({ done: Math.min(Number(cur.done) || 0, total), total });
        }
        /* 拉单项目（比刷新整个项目列表轻），把已落库的描述增量合并进来 → 卡片逐个出现 */
        const fresh = await api.project(project.id).catch(() => null);
        const descs = fresh?.project?.script?.characterDescriptions;
        if (descs) setLiveDescs((prev) => ({ ...prev, ...descs }));
        if (lastStatus === 'done' || lastStatus === 'failed' || lastStatus === 'suspended') break;
        await new Promise((res) => setTimeout(res, 3000));
      }
      /* 收尾再拉一次全局项目列表：离开本页后各处读到的都是最新描述 */
      await refreshProjects();
      if (lastStatus === 'failed') toast.warning('部分角色生成失败，可在任务列表中查看原因');
      else if (lastStatus === 'done') toast.success(`已为 ${total} 个角色生成描述`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '角色描述生成失败');
    }
    setExpandAllState(null);
  };

  /* v45(任务2): 批量生成完成回调——刷新集-幕树 */
  /* v51(自动资产): 追加 assetStarted 参数，生成成功后提示自动资产生成状态 */
  const handleScriptComplete = useCallback(async (eps: Episode[], assetStarted?: boolean) => {
    if (!project) return;
    setGenInfo({ total: eps.length, actual: eps.length });
    const ep = await api.projectEpisodes(project.id);
    setEpisodes(ep.episodes);
    setExpanded(new Set(ep.episodes.map((e) => e?.id).filter(Boolean) as string[]));
    toast.success(assetStarted ? `生成成功：共 ${eps.length} 集，已自动开始生成资产` : `生成成功：共 ${eps.length} 集`, { duration: 6000 });
  }, [project]);

  /* v45(任务2)/v48(任务1): 剧本生成 Hook（v48 改为单次全量生成，不再 5 集一批） */
  const scriptGen = useScriptGeneration(handleScriptComplete);

  const handleGenerate = async (opts: { totalEpisodes: number; model?: string; continuation: boolean; autoAsset?: boolean; assetModel?: string }) => {
    if (!project) return;
    /* [v190] 用户要求：点「生成剧本」后**立即关闭弹窗**，进度只在右侧任务栏看。
       ⚠️ 必须在 await 之前关 —— scriptGen.start() 内部会一直轮询到任务终态
       （五阶段实测 6~28 分钟），等它 resolve 再关等于弹窗一直挂在那儿不动，
       正是用户抱怨的「还有个弹窗显示后台运行」。
       弹窗关掉后进度/取消/失败原因都在 TaskCenter 的 script 任务卡上（那里已有就地二次确认的取消）。 */
    setGenDialogOpen(false);
    setGenerating(true);
    try {
      await scriptGen.start(project.id, opts.totalEpisodes, opts.model, opts.continuation, opts.autoAsset, opts.assetModel);
    } catch (e) { toast.error(e instanceof Error ? e.message : '剧本生成失败'); }
    setGenerating(false);
  };

  /* v32: 导入成功回调（刷新集-幕树） */
  const handleImported = (eps: Episode[]) => {
    if (Array.isArray(eps) && eps.length) {
      setEpisodes(eps);
      setExpanded(new Set(eps.map((e) => e?.id).filter(Boolean) as string[]));
      setSelection({ kind: 'episode', episodeId: eps[0]!.id });
    } else {
      void load();
    }
  };

  const rewriteEpisode = async () => {
    if (selection.kind !== 'episode' && selection.kind !== 'scene') return;
    const ep = episodes.find((e) => e?.id === selection.episodeId);
    if (!ep) return;
    setRewriting(true);
    try {
      /* [v173-需求5] 改调真实重写端点（此前 callModel('script') 只扣费、后端无重写逻辑）。
         后端创作依据 = 项目「一句话概括 + 项目背景」，不含项目名称。 */
      const r = await api.rewriteEpisode(id!, ep.id);
      if (r.simulated) {
        toast.info(r.warning || '当前模型为演示渠道，未真实重写，本次不扣费');
        return;
      }
      applyBalance(r.balance ?? 0);
      void reloadTransactions();
      toast.success(`第${ep.episodeNo}集已重写完成（${r.sceneCount} 幕，消耗 ${r.credits} 积分）`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '剧集重写失败');
    } finally {
      setRewriting(false);
    }
  };

  /* 幕表单防抖自动落库（800ms） */
  useEffect(() => {
    if (selection.kind !== 'scene' || !sceneDirty) return;
    const t = setTimeout(() => { void saveScene(); setSceneDirty(false); }, 800);
    return () => clearTimeout(t);
  }, [sceneForm, sceneDirty, selection, saveScene]);

  const patchSceneForm = (patch: Partial<SceneForm>) => {
    setSceneForm((prev) => ({ ...prev, ...patch }));
    setSceneDirty(true);
  };

  /* 集表单防抖自动落库（800ms） */
  useEffect(() => {
    if (selection.kind !== 'episode' || !episodeDirty) return;
    const t = setTimeout(() => { void saveEpisode(); setEpisodeDirty(false); }, 800);
    return () => clearTimeout(t);
  }, [episodeForm, episodeDirty, selection, saveEpisode]);

  const patchEpisodeForm = (patch: Partial<typeof episodeForm>) => {
    setEpisodeForm((prev) => ({ ...prev, ...patch }));
    setEpisodeDirty(true);
  };

  /* 选中标题 */
  const header = useMemo(() => {
    if (selection.kind === 'info') return { main: '剧本信息', sub: '基本信息 / 角色信息' };
    const ep = episodes.find((e) => e.id === selection.episodeId);
    if (selection.kind === 'episode') return { main: `第${ep?.episodeNo ?? '?'}集 ${ep?.title || '未命名'}`, sub: '集元数据编辑' };
    const sc = ep?.scenes?.find((s) => s.id === selection.sceneId);
    return { main: `${ep?.episodeNo ?? '?'}-${sc?.sceneNo ?? '?'} ${sc?.title ?? ''}`, sub: '幕元数据编辑' };
  }, [selection, episodes]);

  /* 全项目角色汇总 */
  const allCharacters = useMemo(
    () => Array.from(new Set(episodes.flatMap((e) => ((e?.scenes ?? []) as { characters?: string[] }[]).flatMap((s) => (Array.isArray(s?.characters) ? s.characters : []))))),
    [episodes]
  );

  /* [v185] 角色定位（男主角/女主角…）+ 主角置顶。
     排序判据：男主角 → 女主角 → 男配/女配 → 未标注，同档内保持剧本出现顺序（稳定排序）。
     为什么要把主角排前面：主角的资产图会反复复用，用户最常回来改的就是这两条；
     混在一堆配角里每次都要翻。数据源是剧本生成第 6 步「角色描绘」的产物，也可手工维护。 */
  const characterRoles = project?.script?.characterRoles;
  const orderedCharacters = useMemo(() => {
    const rank = (c: string) => {
      const r = characterRoles?.[c] ?? '';
      if (r === '男主角') return 0;
      if (r === '女主角') return 1;
      if (r === '男配' || r === '女配') return 2;
      return 3;
    };
    return allCharacters
      .map((c, i) => ({ c, i }))
      .sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
      .map((x) => x.c);
  }, [allCharacters, characterRoles]);

  /* v46(fix): 权限校验——在所有 hooks 之后、派生 script 之前条件返回，
     保证 hooks 数量恒定（修复 "Rendered more hooks than during the previous render"） */
  if (!project || (!!currentUser && project.ownerId !== currentUser.id)) {
    return (
      <div className="p-6">
        <Card><CardContent className="py-16 text-center text-sm text-muted-foreground">
          {project ? '仅项目所有者可访问剧本管理页。' : '项目不存在或无权访问。'}
          <Link to="/" className="text-primary hover:underline ml-1">返回项目列表</Link>
        </CardContent></Card>
      </div>
    );
  }

  const script = project.script;

  return (
    /* [v175-复2] 高度对齐右侧「任务列表」：任务栏用的是 sticky top-16 + h-[calc(100vh-var(--app-header-h,4rem))]，
       直接按视口算高、不依赖父级。本页同样按视口锁高 + overflow-hidden，
       这样左右两列卡片都铺满视口内高度，且不会把整页撑高产生滚动条。
       （此前用 min-h-full / flex-1 都不行：UserLayout 外层是 min-h-screen，
        没有固定高度 → flex-1 会随内容无限增长，实测页面被撑到 2325px。） */
    <div className="flex h-[calc(100vh-var(--app-header-h,4rem))] min-h-0 flex-col overflow-hidden">
      {/* 顶栏 */}
      {/* [v281] 包一层容器：顶栏按钮行 + 只读标签行。
          🔴 不能把标签塞进上面那个 flex-row 里 —— md 断点下它会和「导入剧本」「生成剧本」挤在同一行，
          1200~1440px 实测按钮会被压成只剩图标（v274 刚踩过）。标签单独占一行最安全。 */}
      <div className="border-b border-border">
      <div className="flex flex-col md:flex-row md:items-center gap-3 px-4 md:px-6 py-4">
        <Link to={`/project/${project.id}`} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground shrink-0">
          <ArrowLeft className="h-4 w-4" /> 工作流
        </Link>
        {/* [v274] 加了「导出 Word」后工具栏挤爆了：右侧按钮区 shrink-0 不让位，标题区
            flex-1 min-w-0 就会被压到接近 0（实测「剧本管理 · 测试项目」竖排成三行）。
            两道护栏：标题区给 min-w 兜底；h1 去掉 text-balance ——
            它对应 CSS text-wrap:balance，会覆盖 truncate 的 white-space:nowrap，
            正是「本该省略号却硬换行」的原因。 */}
        <div className="flex-1 min-w-[150px] flex items-center gap-2">
          <Clapperboard className="h-4 w-4 text-primary shrink-0" />
          <h1 className="text-lg font-bold truncate" title={`剧本管理 · ${project.name}`}>剧本管理 · {project.name}</h1>
        </div>
        {/* [v274] `[&>*]:shrink-0`：按钮区整体是 shrink-0，但内部按钮仍会被 flex 压缩 ——
            实测 1500px 宽时末尾「编辑」被压成只剩一个图标。 */}
        <div className="flex items-center gap-2 shrink-0 flex-wrap [&>*]:shrink-0">
          {/* v68(问题1): 设定集数可编辑；[v181] 不再限死 99 集 */}
          {editingEpisodes ? (
            <div className="flex items-center gap-1.5">
              <Input
                type="number"
                min={1}
                className="h-7 w-20 text-xs"
                value={episodesDraft}
                onChange={(e) => setEpisodesDraft(Number(e.target.value) || 1)}
              />
              <Button size="sm" variant="default" className="h-7 px-2 text-xs" onClick={saveEpisodes}>保存</Button>
              <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setEditingEpisodes(false)}>取消</Button>
            </div>
          ) : (
            <Badge variant="outline" className="cursor-pointer select-none hover:border-primary/60" onClick={() => { setEpisodesDraft(project.totalEpisodes ?? episodes.length); setEditingEpisodes(true); }} title="点击修改设定集数">
              共 {episodes.length} 集 / 设定 {project.totalEpisodes ?? 3} 集 ✎
            </Badge>
          )}
          {genInfo && <span className="text-xs text-muted-foreground">上次生成 {genInfo.actual}/{genInfo.total} 集</span>}
          {/* [v173-需求2] 「剧本全览」按钮：放在「生成剧本」左侧，一屏纵览全部集-幕-正文 */}
          <Button variant="outline" size="sm" onClick={() => setOverviewOpen(true)} disabled={generating}>
            <BookOpen className="h-3.5 w-3.5 mr-1" /> 剧本全览
          </Button>
          {/* v37(任务3): 点「生成剧本」弹出配置框（集数/续写/模型），关闭=取消不调接口 */}
          <Button variant="outline" size="sm" onClick={() => setGenDialogOpen(true)} disabled={generating}>
            {generating ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Wand2 className="h-3.5 w-3.5 mr-1" />}
            生成剧本
            {/* [v258] 按 token 实扣 → 只能给「约」，且是每集口径（集数在弹窗里选） */}
            <CostTag credits={CREDIT_APPROX.scriptPerEpisode} approx suffix="/集" />
          </Button>
          {/* v32: 导入剧本（紫色实心按钮，弹导入弹窗） */}
          <Button size="sm" onClick={() => setImportOpen(true)} disabled={generating}>
            <FileUp className="h-3.5 w-3.5 mr-1" /> 导入剧本
          </Button>
          {/* [v274] 剧本版本历史：下拉里存档/回滚。回滚成功后重拉集-幕树，
              让左侧目录和正文一起变成回滚后的内容（不重拉会出现「正文回来了、目录还是新的」）。 */}
          <VersionHistoryButton projectId={project.id} kind="script" onRestored={() => void load()} />
          {/* [v274] 导出剧本 Word —— 与「导入剧本」成对：导出的文件能被导入原样吃回去，
              所以用户「导出→改→再导入」是闭环。下载由浏览器接管，成功不弹任何提示。 */}
          <Button
            variant="outline"
            size="sm"
            disabled={generating || exporting}
            onClick={async () => {
              setExporting(true);
              try {
                await api.exportScriptDocx(project.id);
              } catch (e) {
                toast.error(e instanceof Error ? e.message : '导出失败');
              } finally {
                setExporting(false);
              }
            }}
          >
            {exporting ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Download className="h-3.5 w-3.5 mr-1" />}
            导出 Word
          </Button>
          {/* [B6] 视频拆解入口②：与「生成剧本」「导入剧本」并列，落库到当前项目 */}
          <Button variant="outline" size="sm" onClick={() => setReverseOpen(true)} disabled={generating}>
            <Film className="h-3.5 w-3.5 mr-1" /> 导入视频
          </Button>
          <Button variant="outline" size="sm" onClick={rewriteEpisode} disabled={rewriting || selection.kind === 'info'}>
            {rewriting ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 mr-1" />}
            剧集重写
          </Button>
          <Button variant="outline" size="sm" onClick={() => setFullscreen(true)} disabled={selection.kind === 'info'}>
            <Maximize2 className="h-3.5 w-3.5 mr-1" /> 编辑
          </Button>
        </div>
      </div>
      {/* [v281] 剧本标签（只读）：单独一行贴着标题行下沿。
          空标签不渲染；超过 8 个折叠成「+N」，鼠标悬停可看全量（title）。 */}
      <ScriptTagsRow tags={project.tags} className="px-4 md:px-6 pb-2.5 -mt-1.5" />
      </div>

      {/* [v175-复2] 两列区：p-3 与右侧任务栏容器的 p-3 对齐，保证卡片底边与任务列表卡片底边齐平 */}
      <div className="flex flex-1 min-h-0 min-w-0 gap-3 p-3">
        {/* [v175-需求1·复] 剧本信息 + 剧本（集-幕树）合并为一列：剧本信息导航置顶、剧本树在下方。
            [v175-回退] 之前是裸 aside + border-r + max-h，撑出横向滚动条；现在改成「圆角卡片 + 满高」
            与右侧 Card 风格统一，父容器加 min-w-0 + gap 防止溢出。 */}
        <aside className="w-60 md:w-72 shrink-0 rounded-xl border border-border bg-card shadow-card flex flex-col min-h-0 overflow-hidden">
          {/* 剧本信息导航（[v175] 原来独占一栏，现在压到剧本列顶部） */}
          <div className="px-2 pt-2 pb-1">
            <div className="text-xs font-semibold text-muted-foreground px-2 py-1.5 flex items-center gap-1.5">
              <BookOpen className="h-3.5 w-3.5 text-primary" /> 剧本信息
            </div>
            <div className="space-y-1">
              {([
                /* [v173-需求1] 移除「剧本背景」导航项（已并入基本信息页） */
                { tab: 'basic' as InfoTab, label: '基本信息', icon: FileText },
                { tab: 'characters' as InfoTab, label: '角色信息', icon: Users },
              ]).map((t) => (
                <button
                  key={t.tab}
                  onClick={() => setSelection({ kind: 'info', tab: t.tab })}
                  className={cn('w-full flex items-center gap-2 rounded-md px-2.5 py-2 text-sm min-h-10 transition-colors text-left',
                    selection.kind === 'info' && selection.tab === t.tab ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}
                >
                  <t.icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{t.label}</span>
                </button>
              ))}
            </div>
          </div>
          {/* 分隔：剧本信息 vs 剧本树 */}
          <div className="mx-3 my-1 border-t border-border" />
          {/* 剧本（集-幕树）—— 唯一可滚动区域，整张卡片在视口里铺满高度 */}
          <div className="flex items-center justify-between px-3 py-2.5 sticky top-0 bg-card z-10 border-b border-border">
            <div className="text-xs font-semibold text-muted-foreground flex items-center gap-1.5">
              <FileText className="h-3.5 w-3.5 text-primary" /> 剧本（{episodes.length} 集）
            </div>
            {/* [v175-需求·新] + 号旁新增「展开全部 / 收缩全部」：一键把集-幕树全部铺开或全部收起 */}
            <div className="flex items-center gap-0.5 shrink-0">
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => setExpanded(new Set(episodes.filter((e) => e?.id).map((e) => e.id)))}
                disabled={!episodes.length}
                aria-label="展开全部剧本"
                title="展开全部剧本"
              >
                <ChevronsUpDown className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => setExpanded(new Set())}
                disabled={!expanded.size}
                aria-label="收缩全部剧本"
                title="收缩全部剧本"
              >
                <ChevronsDownUp className="h-4 w-4" />
              </Button>
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={addEpisode} aria-label="新增集" title="新增集">
                <Plus className="h-4 w-4" />
              </Button>
            </div>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1">
            {loading ? (
              <div className="py-12 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
            ) : !episodes.length ? (
              /* [v257] 空状态改决策卡：原来只有一句「暂无集，创建第一集开始剧本创作」+ 新建集按钮，
                 等于默认「你自己写」；而多数新用户想要的是 AI 直接生成。
                 现在两条路都摆出来并标明代价 —— AI 生成消耗积分、手动新建不消耗积分。 */
              <div className="p-3 space-y-2">
                <p className="text-xs text-muted-foreground">还没有内容，从哪开始？</p>
                <button
                  type="button"
                  data-testid="script-empty-ai"
                  disabled={generating}
                  onClick={() => setGenDialogOpen(true)}
                  className="w-full rounded-lg border border-primary/40 bg-primary/5 p-3 text-left transition-colors hover:border-primary disabled:opacity-50"
                >
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-primary">
                    <Wand2 className="h-3.5 w-3.5" /> AI 生成剧本
                  </span>
                  <span className="mt-1 block text-[11px] leading-snug text-muted-foreground">
                    {/* [v258] 卡片里空间够，直接写清楚口径，不用小胶囊 */}
                    按集拆成幕和正文 · 约 {CREDIT_APPROX.scriptPerEpisode} 积分/集
                  </span>
                </button>
                <button
                  type="button"
                  data-testid="script-empty-manual"
                  onClick={addEpisode}
                  className="w-full rounded-lg border border-border p-3 text-left transition-colors hover:border-primary/60"
                >
                  <span className="flex items-center gap-1.5 text-sm font-semibold">
                    <Plus className="h-3.5 w-3.5" /> 手动新建一集
                  </span>
                  <span className="mt-1 block text-[11px] leading-snug text-muted-foreground">
                    自己写 · 不消耗积分
                  </span>
                </button>
                <div className="pt-1">
                  <AskAssistantChip
                    className="w-full justify-start"
                    label="「帮我想个开头」"
                    text="我这个短剧项目还没有剧本内容。帮我出个开场：题材、主角设定，以及前 3 幕的大致走向。"
                  />
                </div>
              </div>
            ) : (
              episodes.map((ep, idx) => {
                if (!ep?.id) return null;
                const isOpen = expanded.has(ep.id);
                const isEpSelected = selection.kind === 'episode' && selection.episodeId === ep.id;
                const sceneCount = Array.isArray(ep.scenes) ? ep.scenes.length : 0;
                return (
                  <div key={ep.id}>
                    <div className={cn('group flex items-center gap-1 rounded-md min-h-10', isEpSelected && 'bg-muted')}>
                      <button
                        className="flex-1 min-w-0 flex items-center gap-1.5 px-2 py-2 text-left"
                        onClick={() => {
                          setSelection({ kind: 'episode', episodeId: ep.id });
                          setExpanded((p) => {
                            const n = new Set(p);
                            if (n.has(ep.id)) n.delete(ep.id); else n.add(ep.id);
                            return n;
                          });
                        }}
                      >
                        {isOpen ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                        <span className={cn('text-sm truncate', isEpSelected && 'font-semibold text-primary')}>第{ep.episodeNo}集 {ep.title || '未命名'}</span>
                        <span className="text-[10px] text-muted-foreground shrink-0">{sceneCount}幕</span>
                      </button>
                      <div className="flex items-center md:opacity-0 group-hover:opacity-100 transition-opacity pr-1 shrink-0">
                        <button className="p-1 hover:bg-muted rounded" onClick={() => moveEpisode(ep.id, -1)} aria-label="上移集"><ArrowUp className="h-3 w-3" /></button>
                        <button className="p-1 hover:bg-muted rounded" onClick={() => moveEpisode(ep.id, 1)} aria-label="下移集"><ArrowDown className="h-3 w-3" /></button>
                        <button className="p-1 hover:bg-muted rounded" onClick={() => addScene(ep.id)} aria-label="新增幕"><Plus className="h-3 w-3" /></button>
                        <button className="p-1 hover:bg-muted rounded hover:text-destructive" onClick={() => removeEpisode(ep.id)} aria-label="删除集"><Trash2 className="h-3 w-3" /></button>
                      </div>
                    </div>
                    {isOpen && (
                      <div className="ml-4 border-l border-border pl-1.5 space-y-0.5">
                        {(ep.scenes ?? []).map((sc) => {
                          const isScSelected = selection.kind === 'scene' && selection.sceneId === sc.id;
                          return (
                            <div key={sc.id} className={cn('group flex items-center gap-1 rounded-md', isScSelected && 'bg-muted')}>
                              <button
                                className="flex-1 min-w-0 flex items-center gap-1.5 px-2 py-1.5 text-left"
                                onClick={() => setSelection({ kind: 'scene', episodeId: ep.id, sceneId: sc.id })}
                              >
                                <span className={cn('text-xs truncate', isScSelected ? 'font-medium text-primary' : 'text-muted-foreground')}>
                                  {ep.episodeNo}-{sc.sceneNo} {sc.title}
                                </span>
                                <span className="text-[10px] text-muted-foreground/70 shrink-0">
                                  {sc.dayNight === 'day' ? '日' : '夜'}{sc.indoorOutdoor === 'indoor' ? '内' : '外'}
                                </span>
                              </button>
                              <div className="flex items-center md:opacity-0 group-hover:opacity-100 transition-opacity pr-1 shrink-0">
                                <button className="p-1 hover:bg-muted rounded" onClick={() => moveScene(ep.id, sc.id, -1)} aria-label="上移幕"><ArrowUp className="h-3 w-3" /></button>
                                <button className="p-1 hover:bg-muted rounded" onClick={() => moveScene(ep.id, sc.id, 1)} aria-label="下移幕"><ArrowDown className="h-3 w-3" /></button>
                                <button className="p-1 hover:bg-muted rounded hover:text-destructive" onClick={() => removeScene(sc.id)} aria-label="删除幕"><Trash2 className="h-3 w-3" /></button>
                              </div>
                            </div>
                          );
                        })}
                        <button className="w-full text-left px-2 py-1.5 text-xs text-muted-foreground hover:text-primary flex items-center gap-1" onClick={() => addScene(ep.id)}>
                          <Plus className="h-3 w-3" /> 新增幕
                        </button>
                      </div>
                    )}
                  </div>
                );
              }))}
          </div>
        </aside>

        {/* 右侧表单区 —— [v175-复] 也包成圆角卡，与左侧对称；flex 列 + 内部滚动。
            之前的 max-h-[calc(100dvh-6rem)] + 嵌套 p 容易溢出。 */}
        <main className="flex-1 min-w-0 min-h-0 rounded-xl border border-border bg-card shadow-card flex flex-col overflow-hidden">
          <div className="flex items-center gap-2 flex-wrap px-4 md:px-6 pt-4 pb-3 border-b border-border shrink-0">
            <h2 className="text-base font-bold text-balance">{header.main}</h2>
            <span className="text-xs text-muted-foreground">{header.sub}</span>
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto p-4 md:p-6">

          {selection.kind === 'info' && (
            <Tabs value={selection.tab} onValueChange={(t) => setSelection({ kind: 'info', tab: t as InfoTab })}>
              <TabsList className="mb-4 lg:hidden">
                <TabsTrigger value="basic">基本信息</TabsTrigger>
                <TabsTrigger value="characters">角色信息</TabsTrigger>
              </TabsList>
              <TabsContent value="basic">
                <Card className="shadow-card"><CardContent className="p-4 space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="space-y-2"><Label>项目名称</Label><Input value={project.name} onChange={(e) => updateProject(project.id, { name: e.target.value })} /></div>
                    <div className="space-y-2"><Label>项目类型</Label><Input value={project.type} onChange={(e) => updateProject(project.id, { type: e.target.value as typeof project.type })} /></div>
                  </div>
                  {/* [v280] 剧本标签：多选 + 自由追加自定义文字，无硬性上限（建议 3~7）。
                      数据来自后端 projects.tags —— 「AI 生成剧本」和「导入剧本识别」都会写进来，
                      在这里改就是直接落库（走 updateProject 的静默回写）。 */}
                  <div className="space-y-2">
                    <Label>剧本标签</Label>
                    <ScriptTagsEditor
                      value={project.tags ?? []}
                      onChange={(next) => updateProject(project.id, { tags: next })}
                    />
                  </div>
                  <div className="space-y-2">
                    {/* [v162] 点10：一句话概括改为写项目级 projects.logline（原先寄生在 script.logline 上，
                        与「剧本背景 / 世界观」共用同一字段互相覆盖）。生成剧本时后端直接读该列作为【项目设定】输入。
                        [v185] 🔴 输入框改为绑 **loglineOriginal**（用户原话列，AI 永不写入）——
                        原先绑 logline 时，AI 把重构结论回写进这一列，用户每生成一次就看到输入框被
                        追加一大段 AI 内容（实测从 30 字滚到 1051 字）。AI 走向现在展示在下方只读区。 */}
                    <Label>一句话梗概（Logline）</Label>
                    <Textarea
                      rows={2}
                      value={project.loglineOriginal ?? ''}
                      onChange={(e) => updateProject(project.id, { loglineOriginal: e.target.value })}
                      placeholder="用一句话说清故事核心，例如：被逐出家门的私生女三年后带着满级医术归来复仇。"
                    />
                  </div>
                  {/* [v173-需求1] 剧本背景并入「基本信息」页，位置紧跟在「一句话概括」下方，
                      不再占用左侧独立导航项。字段仍为项目级 projects.background。
                      [v185] 同上，输入框绑 backgroundOriginal（用户原话列）。 */}
                  <div className="space-y-2">
                    <Label>剧情背景 / 世界观</Label>
                    <Textarea
                      rows={8}
                      value={project.backgroundOriginal ?? ''}
                      onChange={(e) => updateProject(project.id, { backgroundOriginal: e.target.value })}
                      placeholder="故事发生的时代背景、世界观设定、核心规则……"
                    />
                  </div>
                  {/* [v185] AI 走向只读区（原话置顶、AI 结果附在下面）。
                      数据源 script.content.brainstorm —— Step0 的产物，每轮生成**整体替换**（不累积）。
                      为什么只读：AI 内容若混进用户可编辑框，用户改一次就被当原话沉淀，
                      下一轮生成即滚雪球（这是除「追加拼接」之外的第二条滚雪球路径）。 */}
                  {!!project.script?.brainstorm && (
                    <div className="space-y-2 rounded-lg border border-border bg-muted/40 p-3">
                      <div className="flex items-center gap-2">
                        <Sparkles className="h-3.5 w-3.5 text-primary" />
                        <Label className="text-xs text-muted-foreground">AI 重构结论（只读，每次生成会整体替换）</Label>
                      </div>
                      <div className="max-h-56 overflow-y-auto text-xs leading-relaxed whitespace-pre-wrap text-foreground/80">
                        {project.script.brainstorm}
                      </div>
                    </div>
                  )}
                </CardContent></Card>
              </TabsContent>
              <TabsContent value="characters">
                <Card className="shadow-card"><CardContent className="p-4 space-y-4">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="space-y-1">
                      <Label>角色描述（人物小传 / 资产 AI 提示词）</Label>
                      <p className="text-xs text-muted-foreground">为每个角色维护描述，自动生成资产时会优先使用这里的描述作为 AI 提示词；可用 AI 通读剧本生成。</p>
                    </div>
                    {/* [v69] 角色描述生成模型下拉（chat 模型） */}
                    <div className="flex items-center gap-2">
                      <Label className="shrink-0 text-xs text-muted-foreground">LLM 模型</Label>
                      <Select value={charModel} onValueChange={setCharModel}>
                        <SelectTrigger className="w-44 h-8 text-xs"><SelectValue /></SelectTrigger>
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
                      {/* [v71] 一键生成所有角色描述并保存 */}
                      <Button
                        type="button" size="sm" variant="default" className="h-8 px-3 text-xs shrink-0"
                        onClick={() => void handleExpandAll()}
                        disabled={expandAllState !== null || expandingChar !== null || allCharacters.length === 0}
                      >
                        {expandAllState !== null ? (
                          <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5 mr-1.5" />
                        )}
                        {expandAllState !== null
                          ? `生成中 ${expandAllState.done}/${expandAllState.total}`
                          : (
                            <>
                              一键生成全部角色描述
                              {/* [v258] 2 积分/角色（points_transactions 137 笔全是 2，固定价）
                                  → 总价 = 当前角色数 × 2，可精确显示，不用「约」。
                                  0 个角色时按钮本来就是 disabled，不显示标签免得出现「0」。 */}
                              {allCharacters.length > 0 && (
                                <CostTag credits={allCharacters.length * CREDIT_UNIT.characterDesc} />
                              )}
                            </>
                          )}
                      </Button>
                    </div>
                  </div>

                  {allCharacters.length === 0 ? (
                    <p className="text-xs text-muted-foreground py-4 text-center">暂无角色，请先在各幕编辑区的「角色」字段中添加角色。</p>
                  ) : (
                    <div className="space-y-3">
                      {orderedCharacters.map((c) => {
                        /* [v187] 已落库值 = 实时增量（liveDescs，优先级高）→ project.script（全局快照） */
                        const saved = liveDescs[c] ?? project.script?.characterDescriptions?.[c] ?? '';
                        const draft = charDrafts[c] ?? saved;
                        const busy = expandingChar === c;
                        /* [v185] 角色定位标签：男主角/女主角高亮（紫），配角弱化 ——
                           只用「存在就显示」的展示态，不加弹窗、不加额外文案。 */
                        const role = characterRoles?.[c] ?? '';
                        const isLead = role === '男主角' || role === '女主角';
                        return (
                          <div key={c} className="rounded-md border border-border p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <Badge variant="secondary" className="shrink-0">{c}</Badge>
                                {!!role && (
                                  <Badge
                                    variant="outline"
                                    className={isLead
                                      ? 'shrink-0 border-primary/50 bg-primary/10 text-primary'
                                      : 'shrink-0 text-muted-foreground'}
                                  >
                                    {role}
                                  </Badge>
                                )}
                                {saved ? (
                                  <span className="text-[10px] text-muted-foreground">已维护描述</span>
                                ) : (
                                  <span className="text-[10px] text-muted-foreground">未维护，将使用默认模板</span>
                                )}
                              </div>
                              <Button
                                type="button" size="sm" variant="outline" className="h-6 px-2 text-xs shrink-0"
                                onClick={() => void handleExpandCharacter(c)}
                                disabled={busy || expandingChar !== null}
                              >
                                {busy ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <Wand2 className="h-3 w-3 mr-1" />}
                                AI 生成描述
                              </Button>
                            </div>
                            <Textarea
                              rows={3}
                              value={draft}
                              onChange={(e) => setCharDrafts((prev) => ({ ...prev, [c]: e.target.value }))}
                              placeholder={`输入「${c}」的人物小传 / 立绘提示词，例如：${c}，${project.name}主角，……`}
                              className="text-xs"
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* [v69] 角色描述保存按钮：将草稿合并写入 script.characterDescriptions */}
                  {Object.keys(charDrafts).length > 0 && (
                    <div className="flex justify-end pt-1">
                      <Button type="button" size="sm" onClick={() => void saveCharacterDescriptions(charDrafts)} disabled={saving}>
                        {saving ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 mr-1.5" />}
                        保存全部角色描述
                      </Button>
                    </div>
                  )}
                </CardContent></Card>
              </TabsContent>
            </Tabs>
          )}

          {selection.kind === 'episode' && (
            <Card className="shadow-card"><CardContent className="p-4 space-y-4">
              <div className="space-y-2"><Label>集标题</Label><Input value={episodeForm.title} onChange={(e) => patchEpisodeForm({ title: e.target.value })} /></div>
              <div className="space-y-2"><Label>剧集定位</Label><Input value={episodeForm.positioning} onChange={(e) => patchEpisodeForm({ positioning: e.target.value })} placeholder="例如：甜宠 + 逆袭 + 反转打脸" /></div>
              <div className="space-y-2"><Label>剧集简介</Label><Textarea rows={3} value={episodeForm.logline} onChange={(e) => patchEpisodeForm({ logline: e.target.value })} /></div>
              <div className="space-y-2"><Label>核心冲突</Label><Textarea rows={2} value={episodeForm.coreConflict} onChange={(e) => patchEpisodeForm({ coreConflict: e.target.value })} /></div>
              <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                <RefreshCw className="h-3 w-3" /> 修改实时保存到数据库
              </p>
            </CardContent></Card>
          )}

          {selection.kind === 'scene' && (
            <Card className="shadow-card"><CardContent className="p-4 space-y-4">
              <div className="space-y-2"><Label>幕标题</Label><Input value={sceneForm.title} onChange={(e) => patchSceneForm({ title: e.target.value })} /></div>
              {/* [v193-需求1] 地点：剧本生成时由大模型逐幕判定写入；留空则该幕出图回落幕标题。
                  与「日/夜」「内/外」并列放在同一行，三者是同一层的场记信息。 */}
              <div className="space-y-2"><Label>地点</Label><Input value={sceneForm.place} onChange={(e) => patchSceneForm({ place: e.target.value })} placeholder="例如：老街面馆（留空则按幕标题出图）" /></div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2"><Label>日 / 夜</Label><RadioPills options={[{ value: 'day', label: '日' }, { value: 'night', label: '夜' }]} value={sceneForm.dayNight} onChange={(v) => patchSceneForm({ dayNight: v as DayNight })} /></div>
                <div className="space-y-2"><Label>内 / 外</Label><RadioPills options={[{ value: 'indoor', label: '内' }, { value: 'outdoor', label: '外' }]} value={sceneForm.indoorOutdoor} onChange={(v) => patchSceneForm({ indoorOutdoor: v as IndoorOutdoor })} /></div>
              </div>
              <div className="space-y-2"><Label>简介</Label><Textarea rows={2} value={sceneForm.summary} onChange={(e) => patchSceneForm({ summary: e.target.value })} /></div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <TagArrayEditor label="角色（多选 + 新增）" value={sceneForm.characters} onChange={(v) => patchSceneForm({ characters: v })} />
                <TagArrayEditor label="道具（多选 + 新增）" value={sceneForm.props} onChange={(v) => patchSceneForm({ props: v })} />
              </div>
              <div className="space-y-2"><Label>内容（场景 / 动作 / 对白 / 旁白 / 字幕）</Label><Textarea rows={8} className="font-mono text-xs leading-relaxed" value={sceneForm.content} onChange={(e) => patchSceneForm({ content: e.target.value })} placeholder="【场景】……&#10;【动作】……&#10;角色：「对白」&#10;【旁白】……" /></div>
              <div className="space-y-2"><Label>结束状态</Label><Input value={sceneForm.endState} onChange={(e) => patchSceneForm({ endState: e.target.value })} /></div>
              <div className="space-y-2"><Label>拍摄说明</Label><Textarea rows={2} value={sceneForm.shootNotes} onChange={(e) => patchSceneForm({ shootNotes: e.target.value })} /></div>
              <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                <RefreshCw className="h-3 w-3" /> 修改实时保存到数据库
              </p>
            </CardContent></Card>
          )}
          </div>
        </main>
      </div>

      {/* 全屏编辑弹窗 */}
      {/* v32: 剧本导入弹窗 */}
      <ScriptImportDialog open={importOpen} onOpenChange={setImportOpen} projectId={project.id} onImported={handleImported} />
      {/* [B6] 视频拆解弹窗：落库到当前项目，完成后重新拉取集-幕树 */}
      <VideoReverseDialog
        open={reverseOpen}
        onOpenChange={setReverseOpen}
        projectId={project.id}
        projectName={project.name}
        resumeTaskId={reverseTaskId || undefined}
        onCommitted={() => void load()}
      />
      {/* v37(任务3): 剧本生成配置弹框
          [v190] 弹窗已退化为纯设置表单：提交瞬间由 handleGenerate 关闭，进度去右侧任务栏看。
          🔴 关闭时**不再**调 scriptGen.reset()：scriptGen 内部持有正在跑的任务
          （cancelledRef / taskIdRef），而 reset() 会把 taskIdRef 清空 —— 一旦生成走的是
          同步路径（r.running=false）且请求还在飞，收尾的 patchTask 会因为 taskId 为 null
          变成空操作，任务永久停在 running（用户侧表现「剧本生成完了任务没结束」）。
          现在 start() 自己会在入口重置这两个 ref，关闭弹窗不需要也不应该有任何副作用。 */}
      <GenerateScriptDialog
        open={genDialogOpen}
        onOpenChange={setGenDialogOpen}
        defaultEpisodes={project.totalEpisodes ?? 3}
        hasExistingScript={episodes.length > 0}
        onConfirm={handleGenerate}
        loading={generating}
      />

      <Dialog open={fullscreen} onOpenChange={setFullscreen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-4xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{header.main} · 全屏编辑</DialogTitle>
          </DialogHeader>
          {selection.kind === 'scene' && (
            <Textarea
              rows={20}
              className="font-mono text-xs leading-relaxed"
              value={sceneForm.content}
              onChange={(e) => patchSceneForm({ content: e.target.value })}
              placeholder="在此集中编写完整幕内容……"
            />
          )}
          {selection.kind === 'episode' && (
            <div className="space-y-3">
              <div className="space-y-2"><Label>剧集简介</Label><Textarea rows={6} value={episodeForm.logline} onChange={(e) => patchEpisodeForm({ logline: e.target.value })} /></div>
              <div className="space-y-2"><Label>核心冲突</Label><Textarea rows={4} value={episodeForm.coreConflict} onChange={(e) => patchEpisodeForm({ coreConflict: e.target.value })} /></div>
            </div>
          )}
          {selection.kind === 'info' && <p className="text-sm text-muted-foreground">请先在左侧选择集或幕</p>}
        </DialogContent>
      </Dialog>

      {/* [v173-需求2] 剧本全览：只读，一次看完全部集 → 幕 → 正文/角色/道具/日夜内外。
          数据直接取已加载的 episodes（含 scenes），不额外发请求；空剧本给出明确提示。 */}
      <Dialog open={overviewOpen} onOpenChange={setOverviewOpen}>
        {/* [v174-需求11] 关闭按钮悬浮（用户反馈：往下滑之后要滑回顶部才能关闭）。
            根因：原先内容整块由 DialogContent 承担 overflow-y-auto，而 Radix 自带的右上角
            关闭 X 是 `absolute` 定位于 DialogContent —— 它在滚动内容里，滚动时会跟着一起走。
            现改为「DialogContent 自己不滚（overflow-hidden），只让内容区滚」，
            关闭按钮留在 DialogContent 上，任何滚动位置都悬浮可见。
            ⚠️ grid-rows 第二行必须写 minmax(0,1fr)：下界 0 才允许内容行收缩，
            否则长内容会把行撑高、弹窗突破 90dvh。 */}
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-4xl max-h-[90dvh] overflow-hidden grid-rows-[auto_minmax(0,1fr)]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-primary" /> 剧本全览
              <span className="text-sm font-normal text-muted-foreground">
                {episodes.length} 集 / {episodes.reduce((n, e) => n + (Array.isArray(e.scenes) ? e.scenes.length : 0), 0)} 幕
              </span>
            </DialogTitle>
          </DialogHeader>
          {episodes.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">暂无剧本内容，请先生成或导入剧本。</p>
          ) : (
            /* [v174-需求11] 滚动职责下移到内容区（父级 DialogContent 已改为不滚动），
               这样右上角关闭 X 不会随内容滚走 */
            <div className="min-h-0 space-y-6 overflow-y-auto pr-1">
              {episodes.map((ep) => (
                <section key={ep.id} className="space-y-2">
                  <h3 className="text-sm font-bold text-foreground border-b border-border pb-1.5">
                    第{ep.episodeNo}集 {ep.title || '未命名'}
                  </h3>
                  {ep.logline && <p className="text-xs text-muted-foreground whitespace-pre-wrap">{ep.logline}</p>}
                  {ep.coreConflict && <p className="text-xs text-muted-foreground whitespace-pre-wrap">核心冲突：{ep.coreConflict}</p>}
                  <div className="space-y-3 pt-1">
                    {(ep.scenes ?? []).map((sc) => (
                      <div key={sc.id} className="rounded-md border border-border bg-card/40 p-3 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge variant="secondary" className="shrink-0">{ep.episodeNo}-{sc.sceneNo}</Badge>
                          <span className="text-sm font-semibold">{sc.title || '未命名幕'}</span>
                          <span className="text-[10px] text-muted-foreground">
                            {sc.dayNight === 'night' ? '夜' : '日'} / {sc.indoorOutdoor === 'outdoor' ? '外' : '内'}
                          </span>
                        </div>
                        {Array.isArray(sc.characters) && sc.characters.length > 0 && (
                          <p className="text-[11px] text-muted-foreground">角色：{sc.characters.join('、')}</p>
                        )}
                        {Array.isArray(sc.props) && sc.props.length > 0 && (
                          <p className="text-[11px] text-muted-foreground">道具：{sc.props.join('、')}</p>
                        )}
                        {sc.content
                          ? <p className="text-xs leading-relaxed whitespace-pre-wrap">{sc.content}</p>
                          : <p className="text-xs text-muted-foreground">（本幕暂无正文）</p>}
                      </div>
                    ))}
                    {(ep.scenes ?? []).length === 0 && (
                      <p className="text-xs text-muted-foreground">（本集暂无幕）</p>
                    )}
                  </div>
                </section>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};
