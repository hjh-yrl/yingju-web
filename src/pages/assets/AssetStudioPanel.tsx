/* [v73d→v73m] 资产制作工作台（按用户参考图布局）
   顶部固定信息栏（角色 + 年龄切换/添加）｜
   预览区：左侧「生成记录」竖向小窗（点击切换主图）+ 大图（按原始尺寸/比例）+ 右上浮层按钮组
   （刷新=重新加载图、全屏、上传=替换主图、下载、候选=设为封面、拒绝=直接删除该图、批准）
   ｜右栏：提示词提取/编辑（保存/取消，失焦自动保存）+ 模型 + 任务提交 + 画面比例
   ｜下方「主造型参考生图」区：四大参考图块 + 资产组合。 */
import {
  AlertCircle, ArrowLeft, Box, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock3,
  Download, Image as ImageIcon, Layers, Loader2, MapPin, Maximize2, Pause, Play, Plus, RefreshCw, Shirt, Sparkles, Trash2, Upload, User, Volume2, Wand2, X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
/* [v224] 人物参考图「从本项目选造型」复用视频制作页同一套选择器（角色→年龄段→造型 三级树） */
import { AssetPickerDialog } from '@/components/assets/AssetPickerDialog';
/* [v258] 按钮内积分消耗标签（口径见 CostTag.tsx 顶部注释） */
import { CREDIT_UNIT, CostTag } from '@/components/common/CostTag';
import { FloatBtn, FloatLabel } from '@/components/common/FloatBtn';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { insertOptimisticAssetTask, refreshTasksNow } from '@/hooks/useTaskCenter';
/* [v236c] 系统音色库：年龄段音色的「选系统音色」数据源（后台维护的名字 + 参考音频） */
import { useVoicePresets } from '@/hooks/useVoicePresets';
import { handleGenerateError } from '@/lib/apiError';
import { cn } from '@/lib/utils';
import { api } from '@/services/api';
import type { Asset, AssetImage, CatalogModel } from '@/types';

const RATIOS = ['9:16', '16:9', '4:3', '3:4', '1:1'];
const REF_BLOCKS = ['人物', '服饰', '发型', '鞋子'] as const;
type RefBlock = typeof REF_BLOCKS[number];
const PRESET_AGES = ['少年', '青年', '中年', '老年'];
/* [v76f] 「+ 年龄」弹窗步骤1 的年龄段预设（名称+代码），对齐截图：婴儿(01)…高龄(80) */
const AGE_PRESETS: { name: string; code: string }[] = [
  { name: '婴儿', code: '01' }, { name: '幼儿', code: '02' }, { name: '儿童', code: '04' },
  { name: '少年', code: '10' }, { name: '青年', code: '15' }, { name: '成年', code: '25' },
  { name: '中年', code: '45' }, { name: '老年', code: '65' }, { name: '高龄', code: '80' },
];
/* [v76g] 年龄变体改为后端子资产（role_id 关联父角色），不再用前端本地条目。详见 currentAsset / ageAssets。 */

/* [v75] 道具/场地资产（非人物）走「参考生图 + 参考数量 + 九宫格」的固定提示词流程 */
const isRefGridKind = (kind: string) => kind === '道具' || kind === '场地';
/* 九宫格右侧固定提示词：道具图 / 场地图文案按类型区分（左上角两行文字：中文名 + 英文名） */
const REF_GRID_PROMPT = (kind: string, name: string) =>
  kind === '场地'
    ? `根据 参考图 的内容，按照 项目设定 风格 重新生成一张场地图。
严禁出现任何人物、人形、肢体、影子、镜中反射人像；禁止低质渲染、水印、破损缺失、AI畸变或伪影。
请在生成图像左上角放置两行文字：第一行中文场地名称："${name}"，第二行英文场地名称；中文字号较大，英文字号为中文约80%，两行文字清晰可读。`
    : `根据 参考图 的内容，按照 项目设定 风格 重新生成一张道具图。
严禁出现任何人物、人形、肢体、影子、镜中反射人像；禁止低质渲染、水印、破损缺失、AI畸变或伪影。
请在生成图像左上角放置两行文字：第一行中文道具名称："${name}"，第二行英文道具名称；中文字号较大，英文字号为中文约80%，两行文字清晰可读。`;

/* [v224] 「不许携带道具 / 物品」勾选后附加的约束句（拼进提交的提示词，不改用户输入框内容） */
const NO_PROPS_CLAUSE = '画面中不要出现任何道具、手持物品或背景杂物，人物空手。';
/* 已含同类约束就不重复拼（用户自己写过也能识别） */
const hasNoPropsClause = (t: string) =>
  /不要出现.{0,12}(道具|手持物品|物品)|不(许|要)?携带.{0,4}道具|不出现道具|空手/.test(t || '');

/* [v76d] 参考图槽位悬停操作按钮（场地/角色/道具选择、上传、删除），对齐用户截图的深色浮层样式 */
const SlotAction: React.FC<{ icon: React.ComponentType<{ className?: string }>; label: string; onClick: () => void }> = ({ icon: Icon, label, onClick }) => (
  <button
    type="button"
    onClick={(e) => { e.stopPropagation(); onClick(); }}
    className="flex flex-col items-center justify-center gap-0.5 rounded-md px-0.5 py-1 text-white/90 transition-colors hover:bg-white/15"
  >
    <Icon className="h-4 w-4" />
    <span className="text-[9px] leading-none">{label}</span>
  </button>
);

/** 审核状态徽标（草稿 / 候选 / 已批准 / 已拒绝） [v75] 新增候选 */
const ReviewBadge: React.FC<{ status?: string; className?: string }> = ({ status, className }) => {
  if (status === 'approved') {
    return <Badge className={cn('gap-1 text-[10px]', className)}><CheckCircle2 className="h-3 w-3" />已批准</Badge>;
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

/* [v86] 浮层按钮 FloatBtn / FloatLabel 已抽到 @/components/common/FloatBtn（与分镜视频工作台共用） */

export const AssetStudioPanel: React.FC<{
  asset: Asset;
  assets: Asset[];
  onBack: () => void;
  onChanged: () => void;
}> = ({ asset, assets, onBack, onChanged }) => {
  /* 生成记录（多图） */
  const [images, setImages] = useState<AssetImage[]>([]);
  const [idx, setIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  /* 提示词：提取 / 编辑（[v73m] 编辑模式出现保存/取消，失焦自动保存） */
  const [promptText, setPromptText] = useState(asset.description || '');
  const [savedPrompt, setSavedPrompt] = useState(asset.description || '');
  /* [v146] 项目当前视觉风格定义（definition），加载后拼进提示词框，让用户看到真正提交的完整提示词 */
  const [projectStyleDef, setProjectStyleDef] = useState('');
  const [editing, setEditing] = useState(false);
  const [savingPrompt, setSavingPrompt] = useState(false);
  const [extracting, setExtracting] = useState(false);
  /* 模型与参数 [v73o]：图像模型不再提供「默认模型」选项，加载后默认选中列表第一个 */
  const [model, setModel] = useState('');
  const [ratio, setRatio] = useState('9:16');
  /* [v74] 图片分辨率：默认 1K，可选 2K / 4K（与 aspectRatio 组合决定生成尺寸） */
  const [resolution, setResolution] = useState('1K');
  const [models, setModels] = useState<CatalogModel[]>([]);
  /* [v223] 删除独立的下方模型状态 refModel：它与 model 各存一份，且下方提交按钮里
     `setModel(refModel)` 是异步的 → 本次 generate() 闭包读到的仍是旧 model，
     于是「在下方换了模型再提交」根本不生效。现在两处下拉共用 model，永远一致。 */
  /* [v223] 参考图点击放大（{url,label}），null = 关闭 */
  const [zoomRef, setZoomRef] = useState<{ url: string; label: string } | null>(null);
  /* [v224] 「从本项目选角色造型」弹窗（人物参考图） */
  const [personPickOpen, setPersonPickOpen] = useState(false);
  /* [v227] 「造型反推」弹窗：选一个本项目造型
     [v228] 语义升级 —— 不是搬参考图，而是让图像模型看图反推出 服饰/发型/鞋子 三张透明底单品图 */
  const [reverseLookOpen, setReverseLookOpen] = useState(false);
  /* [v228] 反推提交中（只是一个 HTTP 往返，毫秒级）：禁用按钮防连点重复建任务。
     [v230] 语义已变 —— 提交后**立刻返回**，出图进度由右侧任务列表承载，按钮不再等 3~5 分钟。 */
  const [reversing, setReversing] = useState(false);
  /* [v230] 本次提交的反推任务（taskId + 目标资产 id）：
     任务跑完时（yingju:task-change）据此把三条子任务的成品图并进下方参考图块。
     assetId 必须一起记 —— 否则用户在等待期间切了资产，结果会被并到别的造型身上。 */
  const reverseTaskRef = useRef<{ taskId: string; assetId: string } | null>(null);
  /* [v232] 「造型反推」的来源选择弹窗：用户可以不从资产库挑造型，直接上传一张图反推。
     两个入口共用一个弹窗：上传区（默认） + 「从资产库选造型」按钮（转到原 AssetPickerDialog）。 */
  const [reverseSrcOpen, setReverseSrcOpen] = useState(false);
  const [reverseFile, setReverseFile] = useState<File | null>(null);
  /* 本地预览用的 objectURL（File 一换就 revoke，别让 blob 泄漏） */
  const [reversePreview, setReversePreview] = useState('');
  const reverseFileRef = useRef<HTMLInputElement | null>(null);
  /* [v76g] 根角色资产 id（父角色；子资产 roleId 指向它；根资产自身 roleId 为空） */
  const rootId = asset.roleId || asset.id;
  /* [v224] 「从本项目选造型」的项目 id：子资产自己的 projectId 可能为空，沿 roleId 链回落到根角色
     （与 withStyle 取项目风格同一口径） */
  const pickProjectId = useMemo(
    () => (asset.projectId || assets.find((a) => a.id === (asset.roleId || asset.id))?.projectId || '').trim(),
    [asset.projectId, asset.roleId, assets],
  );
  /* [v76g] 根角色资产对象（用于「主角色」年龄 tab 切回；从资产列表取，取不到则退化当前 asset） */
  const rootAsset = useMemo(() => assets.find((a) => a.id === rootId) ?? asset, [assets, rootId, asset]);
  /* [v76g] 当前正在编辑的资产：根角色（默认）或某个年龄子资产；切换年龄 = 切换本对象 */
  const [currentAsset, setCurrentAsset] = useState<Asset>(asset);
  /* [v76g] 该角色的年龄子资产列表（role_id = rootId，排除根） */
  const [ageAssets, setAgeAssets] = useState<Asset[]>([]);
  /* [v215] 年龄段是否还在加载：避免刚进页面（还没拉到）就闪一下「请先创建年龄段」 */
  const [ageLoading, setAgeLoading] = useState(true);
  /* [v76f] 「+ 年龄」两步弹窗：步骤 / 选中的年龄预设 / 描述信息（确认后创建年龄子资产） */
  const [ageDialogOpen, setAgeDialogOpen] = useState(false);
  const [ageStep, setAgeStep] = useState<1 | 2>(1);
  const [agePick, setAgePick] = useState<{ name: string; code: string } | null>(null);
  const [ageDesc, setAgeDesc] = useState('');
  /* [v217] 年龄段音色设置弹窗：voiceAge = 正在设置的年龄段资产（null = 关闭） */
  const [voiceAge, setVoiceAge] = useState<Asset | null>(null);
  const [voiceUploading, setVoiceUploading] = useState(false);
  const [voicePlaying, setVoicePlaying] = useState(false);
  /* [v236c] 系统音色库（后台维护的名字 + 参考音频）：选系统音色 or 上传自己的，两条路并存 */
  const { presets: voicePresets } = useVoicePresets();
  const [voicePresetApplying, setVoicePresetApplying] = useState(false);
  /* [v236c] 「选择系统音色」弹窗：列表 + 搜索 + 逐条试听（音色多了以后下拉选不住） */
  const [presetPickOpen, setPresetPickOpen] = useState(false);
  const [presetSearch, setPresetSearch] = useState('');
  const [presetPlayingId, setPresetPlayingId] = useState<string | null>(null);
  const presetAudioRef = useRef<HTMLAudioElement | null>(null);
  /* [v236c] 行内错误（本项目约定不弹 toast，失败就近显示在弹窗里） */
  const [voiceError, setVoiceError] = useState('');
  /* [v236c] 当前音色是否来自系统音色库：按「音频地址精确相等」反查。
     用派生值而不是 state——音色库比弹窗晚加载时也能自动对上，不用再加一个同步 effect。 */
  const currentPresetId = useMemo(
    () => voicePresets.find((p) => !!p.audioUrl && p.audioUrl === voiceAge?.voiceUrl)?.id ?? '',
    [voicePresets, voiceAge?.voiceUrl],
  );
  /* [v236c] 搜索：按音色名模糊匹配（大小写不敏感），空关键字返回全部 */
  const filteredVoicePresets = useMemo(() => {
    const k = presetSearch.trim().toLowerCase();
    return k ? voicePresets.filter((p) => (p.name ?? '').toLowerCase().includes(k)) : voicePresets;
  }, [voicePresets, presetSearch]);
  /* [v219c] 音色特征描述草稿（失焦/回车保存） */
  const [voiceDescDraft, setVoiceDescDraft] = useState('');
  const voiceAudioRef = useRef<HTMLAudioElement | null>(null);
  const voiceInputRef = useRef<HTMLInputElement | null>(null);
  /* [v76i] 删除造型进行中 / 待确认删除的造型（系统内 Dialog 确认，替代 window.confirm） */
  const [deletingLook, setDeletingLook] = useState(false);
  /* [v76k] 待确认删除的目标：年龄（连带删其下所有造型）/ 造型 */
  const [deleteTarget, setDeleteTarget] = useState<{ type: 'age' | 'look'; asset: Asset } | null>(null);
  /* [v76i] 当前年龄下的造型子资产（role_id = 当前年龄 id）——角色→年龄→造型 三级的最底层 */
  const [lookAssets, setLookAssets] = useState<Asset[]>([]);
  /* [v76i] 「添加造型」弹窗（对齐截图：造型描述* + 角色 · 年龄段） */
  const [lookDialogOpen, setLookDialogOpen] = useState(false);
  const [lookDesc, setLookDesc] = useState('');
  /* 四大参考图 + 资产组合 + 开关 */
  const [refs, setRefs] = useState<Record<RefBlock, string[]>>({ 人物: [], 服饰: [], 发型: [], 鞋子: [] });
  /* [v209] 新增造型时，把该年龄「主造型已批准的那张图」默认带到「人物参考图」：
     切换资产会触发下面的重置 effect 把参考图清空，所以用 ref 传值，让 effect 清空后立刻补上 */
  const seedPersonRef = useRef<string | null>(null);
  /* [v210] 参考图落库：本次 refs 变化来自「加载」（不是用户操作）时跳过一次回写，避免刚进页面就用空值覆盖库里的数据 */
  const skipRefPersistRef = useRef(true);
  /* [v210] 本地已保存的参考图缓存（asset.id → 配置）：切走再切回来时资产对象还是旧快照，
     不回填就会又变空，所以以这份缓存为准（刷新页面后才走接口返回值） */
  const refCacheRef = useRef<Record<string, ReturnType<typeof parseRefConfig>>>({});
  const [comboIds, setComboIds] = useState<string[]>([]);
  const [noProps, setNoProps] = useState(true);
  /* [v75] 道具资产：参考数量（1-9，默认 3），九宫格上传位数量由它决定 */
  const [refCount, setRefCount] = useState(3);
  /* [v75] 道具资产：统一参考图列表（不分人物/服饰/发型/鞋子四类） */
  const [propRefs, setPropRefs] = useState<string[]>([]);
  /* [v76] 道具/场地资产：可编辑的参考生图提示词（初值由 REF_GRID_PROMPT 填充） */
  const [refPrompt, setRefPrompt] = useState('');
  const [refCollapsed, setRefCollapsed] = useState(false);
  /* [v74] 资产组合模块自身可独立收起/展开（与主造型参考生图区整体开关互不干扰） */
  const [comboCollapsed, setComboCollapsed] = useState(false);
  /* [v74] 资产组合「+ 选择资产」改为图片弹窗（网格多选） */
  const [comboPickerOpen, setComboPickerOpen] = useState(false);
  /* [v76d] 参考图槽位资产选择弹窗：悬停格子 → 场地/角色/道具选择 → 从已有资产主图选 1 张填入该槽位 */
  const [slotPicker, setSlotPicker] = useState<{ slot: number; kind: '场地' | '人物' | '道具' } | null>(null);
  const [slotPickerSel, setSlotPickerSel] = useState<string | null>(null);
  const [slotSearch, setSlotSearch] = useState('');
  const [slotTag, setSlotTag] = useState<string | null>(null);
  const [uploadingRef, setUploadingRef] = useState<RefBlock | null>(null);
  /* 进行中状态 */
  const [generating, setGenerating] = useState(false);
  /* [v227] 资产组合「任务提交」进行中（拼接是纯本地计算，秒回，这里只为防连点） */
  const [composing, setComposing] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [deletingImage, setDeletingImage] = useState(false);
  /* [v73l] 预览刷新：破缓存时间戳 + 原始尺寸 */
  const [previewTs, setPreviewTs] = useState<number | undefined>(undefined);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);

  const loadImages = useCallback(async () => {
    setLoading(true);
    try {
      /* [v76s] 「年龄」自身通常没有图（图挂在它的「造型」上）→ 年龄视图取「资产树内全部图片」，
         这样进工作台（年龄已默认选中）时**不用再点一次**，左侧「生成记录」就有数据。 */
      const isAgeView = !!currentAsset.roleId && currentAsset.roleId === rootId;
      const r = isAgeView ? await api.listImagesTree(currentAsset.id) : await api.listAssetImages(currentAsset.id);
      setImages(r.images ?? []);
    } catch {
      setImages([]);
    }
    setLoading(false);
  }, [currentAsset.id, currentAsset.roleId, rootId]);

  /* [v76g] 拉取该角色的年龄子资产（role_id = rootId，排除根自身） */
  const fetchSubAssets = useCallback(async () => {
    setAgeLoading(true);
    try {
      const r = await api.listAssets('my', '人物', undefined, rootId);
      setAgeAssets((r.assets ?? []).filter((a) => a.id !== rootId));
    } catch {
      setAgeAssets([]);
    }
    setAgeLoading(false);
  }, [rootId]);

  useEffect(() => {
    void fetchSubAssets();
  }, [fetchSubAssets]);

  /* [v76i] 造型判定：roleId 指向「年龄子资产」（≠ rootId）即为造型 */
  const isLookAsset = (a: Asset) => !!a.roleId && a.roleId !== rootId;
  /* [v76i] 当前所处年龄：造型 → 其父年龄 id；年龄 → 自身 id；根角色 → null */
  const currentAgeId = isLookAsset(currentAsset)
    ? (currentAsset.roleId as string)
    : currentAsset.id !== rootId
      ? currentAsset.id
      : null;
  /* [v76i] 当前年龄对象（取 ageCode/ageName 用） */
  const currentAgeAsset = useMemo(
    () => ageAssets.find((a) => a.id === currentAgeId) ?? null,
    [ageAssets, currentAgeId]
  );
  /* [v76i] 生成前置条件：角色必须选中某个「造型」才能生成（造型已隐含年龄）；
     道具/场地资产无年龄/造型概念，不受此限制 */
  /* [v76t] 用户明确要求：「任务提交」不再做前置条件限制、不要置灰（建年龄时会自带一个主造型，
     生成统一写到当前年龄的「主造型」上，见 generate()）。此处仅保留生成中的禁用态。 */
  /* [v76i] 造型展示名（用描述，截断），供 chip title 与删除确认弹窗使用 */
  const lookLabel = (a: Asset | null) => {
    const t = (a?.name || a?.description || '造型').trim();
    return t.length > 12 ? `${t.slice(0, 12)}…` : t;
  };
  /* [v206] 该角色**已经有的年龄段**（按 ageCode 判）：新增年龄弹窗里对应项置灰不可选，防止重复新建 */
  const existingAgeCodes = useMemo(
    () => new Set(ageAssets.map((a) => (a.ageCode || '').trim()).filter(Boolean)),
    [ageAssets],
  );
  /* [v215] 角色资产还没建任何年龄段 → 只显示引导页（+ 年龄 ＋ 一句提示），
     提示词 / 参考图 / 预览 / 生成区都不渲染；建好年龄（会自动带一个主造型）后才进制作界面。
     场地 / 道具没有年龄段概念，不受此限制。 */
  const needAgeFirst = !isRefGridKind(currentAsset.kind) && !ageLoading && ageAssets.length === 0;

  /* [v76m] 当前年龄的「主造型」候选：已批准优先 → 首个有图 → 首个造型
     [v203] 口径统一到 pickMainLook（名称/描述为「主造型」的优先）——与造型行最左、
     进工作台自动选中的是同一个造型，避免三处各自算一套主造型。 */
  const ageMainLook = useMemo(() => pickMainLook(lookAssets), [lookAssets]);

  /* [v202] 造型 chip 的展示顺序：**主造型固定最左，新建的造型依次排在后面**。
     后端 listAssets 按 created_at DESC 返回（新建的在最前），原来直接把返回序渲染，
     导致新建造型插在最左边、主造型被挤到右侧。这里改为前端显式排序：
     ① 名称/描述为「主造型」的排第一（老数据没有该名字时回落到该年龄的主造型 ageMainLook）；
     ② 其余造型按创建时间**升序**（老的在前、后建的往后排）。 */
  const orderedLooks = useMemo(() => {
    /* [v203] 主造型口径统一走 pickMainLook（见 ageMainLook），不在这里另算一套 */
    const mainId = ageMainLook?.id ?? null;
    /* 后端返回序是 created_at DESC（新→旧），所以「逆索引」等价于创建时间升序（旧→新）。
       当 createdAt 缺失时回落到它，避免空字符串被当成最早 → 新建造型反而窜到最左。 */
    const idx = new Map(lookAssets.map((a, i) => [a.id, i]));
    return [...lookAssets].sort((a, b) => {
      const ra = a.id === mainId ? 0 : 1;
      const rb = b.id === mainId ? 0 : 1;
      if (ra !== rb) return ra - rb;
      const ta = (a.createdAt || '').trim();
      const tb = (b.createdAt || '').trim();
      if (ta && tb && ta !== tb) return ta < tb ? -1 : 1;
      return (idx.get(b.id) ?? 0) - (idx.get(a.id) ?? 0);
    });
  }, [lookAssets, ageMainLook]);

  /* [v76i] 拉取当前年龄下的造型子资产 */
  useEffect(() => {
    if (!currentAgeId) {
      setLookAssets([]);
      return;
    }
    let alive = true;
    api.listAssets('my', '人物', undefined, currentAgeId)
      .then((r) => { if (alive) setLookAssets(r.assets ?? []); })
      .catch(() => { if (alive) setLookAssets([]); });
    return () => { alive = false; };
  }, [currentAgeId]);

  /* [v76i] 默认选中年龄：打开时若当前是根角色且已有年龄，自动选中并切换
     [v76t] 优先级：**上次选中的年龄（localStorage 记住）** → 中年 → 第一个。
     多年龄段时再次点「制作」进来会回到上次那个年龄段。
     [v203] 进入工作台时**直接自动选中该年龄的「主造型」**（不再停在年龄视图）：
     停在年龄视图时 loadImages 走 listImagesTree(整棵资产树) → 左侧「生成记录」把该年龄下
     所有造型的图混在一起，用户反馈"历史生成记录乱"。选中主造型后只拉它自己的图。 */
  useEffect(() => {
    if (currentAsset.id !== rootId || ageAssets.length === 0) return;
    let stored: string | null = null;
    try { stored = localStorage.getItem(`yingju:studio-age:${rootId}`); } catch { /* ignore */ }
    const preferred = (stored ? ageAssets.find((a) => a.id === stored) : undefined)
      ?? ageAssets.find((a) => a.ageName === '中年')
      ?? ageAssets[0];
    /* 造型列表还没拉过（currentAgeId 尚未指向该年龄）→ 这里直接取一次，避免多等一轮 effect */
    let alive = true;
    void (async () => {
      let main: Asset | null = null;
      try {
        const r = await api.listAssets('my', '人物', undefined, preferred.id);
        main = pickMainLook(r.assets ?? []);
      } catch { /* 拉不到造型就退回年龄视图（老行为） */ }
      if (!alive) return;
      setCurrentAsset(main ?? preferred);
    })();
    return () => { alive = false; };
  }, [ageAssets, currentAsset.id, rootId]);

  /* [v76t] 记住当前选中的年龄（按角色存），供下次进入时默认选中 */
  useEffect(() => {
    if (!currentAgeId) return;
    try { localStorage.setItem(`yingju:studio-age:${rootId}`, currentAgeId); } catch { /* ignore */ }
  }, [currentAgeId, rootId]);

  /* [v216] 提示词的「正文」取哪个描述：
     造型自己写过实质描述 → 用它；造型只写了「主造型 / 造型」这类占位名（或空）→
     回落到所属**年龄段的描述**。
     背景：建年龄时会自动补一个 name=description='主造型' 的子资产，原来提示词直接取它，
     于是提示词变成「主造型，画面风格：…」——用户填的年龄描述完全没进提示词。 */
  const promptBaseDescription = (a: Asset): string => {
    const desc = (a.description || '').trim();
    const name = (a.name || '').trim();
    const placeholder = !desc || desc === name || desc === '主造型' || desc === '造型';
    if (!placeholder) return desc;
    const parent = a.roleId ? ageAssets.find((x) => x.id === a.roleId) : null;
    const parentDesc = (parent?.description || '').trim();
    return parentDesc || desc || name;
  };

  /* [v76g] 切换当前资产（根角色 / 年龄子资产 / 造型子资产）时：重置提示词/参考图/组合等 UI 并重新加载图片
     [v146] promptText/savedPrompt 用 withStyle 拼上项目风格 → 提示词框显示「真正提交的完整提示词」
     [v216] 正文改走 promptBaseDescription（造型占位名时用年龄描述），不再直接读 currentAsset.description */
  useEffect(() => {
    setPromptText(withStyle(promptBaseDescription(currentAsset)));
    setSavedPrompt(withStyle(promptBaseDescription(currentAsset)));
    setEditing(false);
    setIdx(0);
    /* [v210] 参考图从资产自身回显（原先只在前端 state，刷新/退出再进来全空） */
    const saved = refCacheRef.current[currentAsset.id] ?? parseRefConfig(currentAsset.refImages);
    const baseRefs: Record<RefBlock, string[]> = {
      人物: saved.人物 ?? [], 服饰: saved.服饰 ?? [], 发型: saved.发型 ?? [], 鞋子: saved.鞋子 ?? [],
    };
    /* [v209] 新增造型后：人物参考图默认带入「该年龄主造型已批准的那张图」（仅角色资产） */
    const seedPerson = seedPersonRef.current;
    if (seedPerson) {
      seedPersonRef.current = null;
      if (currentAsset.kind === '人物') baseRefs.人物 = [seedPerson];
    }
    setRefs(baseRefs);
    setComboIds([]);
    setRefCount(saved.refCount ?? 3);
    setPropRefs(saved.prop ?? []);
    /* 本次 refs 变化来自「加载」→ 不回写 */
    skipRefPersistRef.current = true;
    /* [v76w] 道具/场地的参考生图提示词始终回落到九宫格模板（模板里含"禁止出现人物/左上角两行文字"
       等必带指令，若改用资产描述会把这些指令弄丢）；用户当次编辑只在本次会话内生效。 */
    setRefPrompt(isRefGridKind(currentAsset.kind) ? REF_GRID_PROMPT(currentAsset.kind, currentAsset.name) : '');
    setPreviewTs(undefined);
    setNaturalSize(null);
    void loadImages();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentAsset.id, loadImages, projectStyleDef]);

  /* [v210] 参考图改动 → 落库（400ms 防抖）：
     修「刷新页面 / 退出工作台再进来，人物参考图就没了」——参考图原先只存在前端 state。
     加载引起的那次变化由 skipRefPersistRef 一次性跳过，不会用空值覆盖库里已有配置。 */
  useEffect(() => {
    if (skipRefPersistRef.current) {
      skipRefPersistRef.current = false;
      return;
    }
    const payload = { ...refs, prop: propRefs, refCount };
    const t = setTimeout(() => {
      refCacheRef.current[currentAsset.id] = payload;
      void api.updateAsset(currentAsset.id, { refImages: payload }).catch(() => { /* 静默：下次改动再存 */ });
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refs, propRefs, refCount, currentAsset.id]);

  useEffect(() => {
    api.availableModels('image').then((r) => {
      const list = r.models ?? [];
      setModels(list);
      /* [v73o] 默认选中第一个可用图像模型（去掉「默认模型」选项后兜底）
         [v163-问题3] 修复「资产点击制作里面的模型没有使用后台选择的默认模型」：
         原实现无条件取 list[0]，把后台在模型目录里标记的 isDefault 忽略了 ——
         用户后台把 A 设为默认，进工作台却选中 B（列表第一个）。
         现改为「目录默认(isDefault) > 第一个」，与 AssetsPage.tsx / StoryboardManagePage.tsx 同口径。
         ⚠️ 仍保留 prev 优先：用户本次会话已手动切过模型时不覆盖他的选择。 */
      if (list.length > 0) {
        const preferred = (list.find((m) => m.isDefault) ?? list[0]).code;
        setModel((prev) => (prev ? prev : preferred));
      }
    }).catch(() => setModels([]));
  }, []);

  /* [v146] 拉取项目当前视觉风格（definition）——前端展示提示词时拼进框里，用户能看到真正提交的完整提示词。
     子资产（年龄/造型）projectId 为空时沿 roleId 链向上找根资产的项目（与后端 withVisualStyle 同口径）。 */
  useEffect(() => {
    let alive = true;
    const root = assets.find((x) => x.id === (asset.roleId || asset.id));
    const pid = (asset.projectId || root?.projectId || '').trim();
    if (!pid) { setProjectStyleDef(''); return; }
    api.getVisualStyleSelection(pid)
      .then((r) => { if (alive) setProjectStyleDef(r?.definition || ''); })
      .catch(() => { if (alive) setProjectStyleDef(''); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset.id, asset.projectId, asset.roleId, assets]);

  /* [v146] 把项目风格拼进提示词（已含「画面风格：」则原样返回，防双拼） */
  const withStyle = useCallback((text: string): string => {
    if (!projectStyleDef || !text) return text || '';
    if (text.includes('画面风格：') || text.includes('画面风格:')) return text;
    return `${text.trim()}，画面风格：${projectStyleDef}`;
  }, [projectStyleDef]);

  /* 切换图片重置尺寸信息 */
  useEffect(() => {
    setNaturalSize(null);
  }, [idx, images]);

  /* 资产组合：已选资产 */
  const comboAssets = useMemo(
    () => comboIds.map((id) => assets.find((a) => a.id === id)).filter((a): a is Asset => !!a && a.id !== currentAsset.id),
    [comboIds, assets, currentAsset.id]
  );

  /* 全部参考图（[v75] 道具/场地资产：统一 propRefs 列表；其他：四大块 + 资产组合） */
  const allRefs = useMemo(() => {
    if (isRefGridKind(currentAsset.kind)) {
      return propRefs.filter((u) => !!u);
    }
    const list = REF_BLOCKS.flatMap((k) => refs[k]);
    for (const a of comboAssets) {
      if (a.imageUrl) list.push(a.imageUrl);
    }
    return list.filter((u) => !!u);
  }, [refs, comboAssets, propRefs, currentAsset.kind]);

  const cur = images[idx];
  /* [v73k] 生成记录为空时回退显示资产当前主图（存量资产没有历史记录） */
  /* [v76m] 当前年龄的「主造型」= 该年龄下已批准（或首个有图）的造型。
     选中「年龄」时图片其实挂在它的造型上、年龄自身没有图 → 预览用它兜底，避免"点进去没有图片"。 */
  const previewUrl = cur?.imageUrl
    || currentAsset.imageUrl
    || (!isLookAsset(currentAsset) ? (ageMainLook?.imageUrl || '') : '')
    || '';
  /* [v76g] 当前资产年龄名称（根角色为默认空；子资产带年龄名） */
  /* [v76i] 当前年龄名 / 年龄代码：造型子资产创建时自带 ageName/ageCode（从父年龄带过来），根角色为空 */
  const curAgeName = currentAsset.ageName || currentAgeAsset?.ageName || '';
  const curAgeCode = currentAsset.ageCode || currentAgeAsset?.ageCode || '';
  const previewSrc = previewTs ? `${previewUrl}${previewUrl.includes('?') ? '&' : '?'}_t=${previewTs}` : previewUrl;

  /* 生成新图（提示词 + 年龄段 + 参考图一起提交）
     [v80l] 来源分流：右栏「任务提交」→ 用右栏提示词框（promptText）；
     下方「参考生图 任务提交」→ 用下方参考生图提示词框（refPrompt）。
     道具/场地不再被参考生图模板覆盖用户填写的内容——填在哪就用哪个。 */
  const generate = async (source: 'prompt' | 'ref' = 'prompt') => {
    setGenerating(true);
    try {
      /* [v75] 道具/场地资产：下方参考生图按钮用 refPrompt；右栏按钮用 promptText */
      /* [v76t] 角色：用户提示词原样提交，不再自动拼「年龄：中年。」前缀——
         用户手填内容就是完整提示词（含「年龄：50岁左右」等），系统不得擅自修改/叠加。
         [v80l] 两个输入框严格对应两个提交按钮，互不覆盖。
         [v224] 唯一例外是「不许携带道具 / 物品」：用户明确要求勾选后自动加一句约束。
         只拼在**提交值**上、不动用户输入框文本（切换资产重载不会把原文冲掉），
         且用户已自带同类约束时不重复。 */
      let desc = isRefGridKind(currentAsset.kind)
        ? (source === 'ref' ? refPrompt : promptText)
        : promptText;
      if (noProps && !isRefGridKind(currentAsset.kind) && !hasNoPropsClause(desc)) {
        desc = `${desc.trim()}${desc.trim() ? '，' : ''}${NO_PROPS_CLAUSE}`;
      }
      /* [v76t] 生成统一写到「造型」上：造型视图写自己；年龄视图写该年龄的主造型（图片统一挂造型）；
         根角色（无年龄）才写自己 */
      const genTargetId = isLookAsset(currentAsset) ? currentAsset.id : (ageMainLook?.id ?? currentAsset.id);
      const req = api.regenerateAsset(genTargetId, {
        /* [v73o] 去掉「默认模型」选项后，model 为空则透传 undefined（走系统默认） */
        model: model || undefined,
        description: desc,
        aspectRatio: ratio,
        /* [v74] 图片分辨率：1K/2K/4K（后端与 aspectRatio 组合决定生成尺寸） */
        resolution: resolution || undefined,
        imageUrls: allRefs.length ? allRefs : undefined,
      });
      /* [v76t] 后端在**提交时**就落了 running 任务 → 这里不等生成完成，先立刻刷一次任务列表，
         让右侧「一点提交就出现」；生成结束后再刷一次拿终态。 */
      setTimeout(() => { void refreshTasksNow(); }, 250);
      const r = await req;
      if (r.simulated) toast.warning(r.warning || '演示渠道已返回占位图');
      else toast.success(allRefs.length ? `已生成新图（含 ${allRefs.length} 张参考图，草稿待审）` : '已生成新图（草稿待审）');
      await loadImages();
      setIdx(0);
      onChanged();
      /* 生成完成 → 再刷一次，把该任务的终态（done/failed）同步到右侧 */
      await refreshTasksNow();
    } catch (e) {
      handleGenerateError(e, '生成失败');
    }
    setGenerating(false);
  };

  /* 提示词提取（AI 扩写，成功后自动保存到资产描述）
     [v80] 提取用「chat 模型」：取顶栏全局选择（localStorage yingju_global_chat_model，右上角切 deepseek 即生效）；
     不再误传下方「图像模型」下拉的 code（那是生成图片用的，后端按它找不到 chat 模型会回退默认 glm）。 */
  const extractPrompt = async () => {
    setExtracting(true);
    try {
      let chatCode = '';
      try { chatCode = localStorage.getItem('yingju_global_chat_model') || ''; } catch { /* 忽略 */ }
      const r = await api.expandAssetDescription(currentAsset.id, chatCode || undefined);
      /* [v146] 提取结果也拼上项目风格 → 提示词框显示完整提示词（后端不再在请求时自动加） */
      const full = withStyle(r.expandedPrompt);
      setPromptText(full);
      setSavedPrompt(full);
      setEditing(false);
      try {
        await api.updateAsset(currentAsset.id, { description: full });
      } catch { /* 保存失败不影响展示 */ }
      toast.success(`已提取提示词，消耗 ${r.credits} 积分`);
      onChanged();
    } catch (e) {
      handleGenerateError(e, '提示词提取失败');
    }
    setExtracting(false);
  };

  /* [v73m] 保存提示词（更新资产描述） */
  const savePrompt = useCallback(async () => {
    if (promptText === savedPrompt) {
      setEditing(false);
      return;
    }
    setSavingPrompt(true);
    try {
      await api.updateAsset(currentAsset.id, { description: promptText });
      setSavedPrompt(promptText);
      setEditing(false);
      toast.success('提示词已保存');
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '保存失败');
    }
    setSavingPrompt(false);
  }, [promptText, savedPrompt, currentAsset.id, onChanged]);

  const cancelEdit = () => {
    setPromptText(savedPrompt);
    setEditing(false);
  };

  /* 上传某类参考图 */
  const uploadRef = async (block: RefBlock, file: File) => {
    setUploadingRef(block);
    try {
      const r = await api.uploadAssetRefImage(currentAsset.id, file);
      setRefs((prev) => ({ ...prev, [block]: [...prev[block], r.url] }));
      toast.success(`${block}参考图已添加`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '参考图上传失败');
    }
    setUploadingRef(null);
  };

  /* [v75] 道具资产：上传参考图到九宫格指定槽位（slot 0-8，同一槽可重复上传覆盖） */
  const uploadPropRef = async (slot: number, file: File) => {
    setUploadingRef(slot as unknown as RefBlock);
    try {
      const r = await api.uploadAssetRefImage(currentAsset.id, file);
      setPropRefs((prev) => {
        const next = [...prev];
        while (next.length <= slot) next.push('');
        next[slot] = r.url;
        return next;
      });
      toast.success(`参考图 ${slot + 1} 已添加`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '参考图上传失败');
    }
    setUploadingRef(null);
  };

  /* [v76d] 槽位资产选择弹窗：候选=同 kind 我的资产（排除当前资产），支持名称搜索 + 名称快捷标签 */
  const slotKindLabel = slotPicker ? (slotPicker.kind === '人物' ? '角色' : slotPicker.kind) : '';
  const slotCandidates = useMemo(
    () => (slotPicker ? assets.filter((a) => a.kind === slotPicker.kind && a.id !== currentAsset.id) : []),
    [slotPicker, assets, currentAsset.id]
  );
  const slotFiltered = useMemo(
    () => slotCandidates.filter((a) => (!slotSearch.trim() || a.name.includes(slotSearch.trim())) && (!slotTag || a.name === slotTag)),
    [slotCandidates, slotSearch, slotTag]
  );
  const slotTagNames = useMemo(() => Array.from(new Set(slotCandidates.map((a) => a.name))), [slotCandidates]);

  const openSlotPicker = (slot: number, kind: '场地' | '人物' | '道具') => {
    setSlotPicker({ slot, kind });
    setSlotPickerSel(null);
    setSlotSearch('');
    setSlotTag(null);
  };
  const clearSlot = (slot: number) => setPropRefs((prev) => { const next = [...prev]; next[slot] = ''; return next; });
  const applySlotPick = () => {
    if (!slotPicker || !slotPickerSel) return;
    const picked = assets.find((a) => a.id === slotPickerSel);
    if (!picked?.imageUrl) {
      toast.error('该资产暂无主图，无法作为参考图');
      return;
    }
    setPropRefs((prev) => {
      const next = [...prev];
      while (next.length <= slotPicker.slot) next.push('');
      next[slotPicker.slot] = picked.imageUrl;
      return next;
    });
    toast.success(`已选「${picked.name}」作为参考图 ${slotPicker.slot + 1}`);
    setSlotPicker(null);
  };

  /* [v73m] 「拒绝」= 直接删除该图片记录；若是封面则回退到其余最新一张 */
  const rejectAndDelete = async () => {
    if (!cur) return;
    setDeletingImage(true);
    try {
      /* [v76s] 生成记录可能来自子级「造型」→ 用图片自己的 assetId 操作 */
      const r = await api.deleteAssetImage(cur.assetId || currentAsset.id, cur.id);
      const left = r.images ?? [];
      setImages(left);
      setIdx(0);
      toast.success('已拒绝并删除该图');
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除失败');
    }
    setDeletingImage(false);
  };

  /* [v73m][v75] 「候选」= 把该图设为候选封面（candidate，中间态：可继续批准或换其他候选） */
  const setAsCandidate = async () => {
    if (!cur) return;
    setReviewing(true);
    try {
      /* [v76s] 同上：图片可能属于子级造型 */
      await api.setAssetImageCover(cur.assetId || currentAsset.id, cur.id);
      /* [v75] 候选后刷新图片列表，让该图徽标变「候选」 */
      await loadImages();
      toast.success('已设为候选（当前主图）');
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '操作失败');
    }
    setReviewing(false);
  };

  /* [v73m] 全屏预览（浏览器全屏显示当前图） */
  const fullscreenPreview = () => {
    const el = document.getElementById('studio-preview-stage');
    if (el) {
      if (document.fullscreenElement) document.exitFullscreen();
      else el.requestFullscreen?.();
    }
  };

  /* [v230] 把反推任务的成品图并进参考图块（任务跑完时调用）。
     为什么不在提交后就合并：三类是**后台并行**跑的，各自完成时间不同，
     只有拿到任务明细才知道哪几类成功了（失败项已在后端退款，卡片上有原因）。
     ⚠️ 不弹任何提示：任务卡自己会显示进度与失败原因，弹 toast 属于多余反馈。 */
  const mergeReverseResult = useCallback(async (taskId: string, assetId: string) => {
    try {
      const r = await api.getAssetsBatchTask(taskId);
      const got: Record<'服饰' | '发型' | '鞋子', string[]> = { 服饰: [], 发型: [], 鞋子: [] };
      for (const it of r.task?.assets ?? []) {
        if (it.status === 'done' && it.imageUrl && it.kind in got) {
          got[it.kind as '服饰' | '发型' | '鞋子'].push(it.imageUrl);
        }
      }
      if (got.服饰.length + got.发型.length + got.鞋子.length === 0) return;
      /* 用户已切到别的资产 → 不并本地 state（库里已经写好了，切回来会读到） */
      if (assetId !== currentAsset.id) return;
      setRefs((prev) => {
        const merge = (old: string[], add: string[]) => {
          const next = [...old];
          for (const u of add) if (!next.includes(u)) next.push(u);
          return next;
        };
        return {
          人物: prev.人物,
          服饰: merge(prev.服饰, got.服饰),
          发型: merge(prev.发型, got.发型),
          鞋子: merge(prev.鞋子, got.鞋子),
        };
      });
    } catch { /* 读明细失败不影响库里已写的参考图：切资产再回来会重新读库 */ }
  }, [currentAsset.id]);

  /* [v230] 监听任务中心：本次提交的反推任务跑完 → 把成品图并进参考图块。
     为什么必须做这一步：后端是并行写库的，前端 refs 状态不知道这三张新图；
     不并进来，用户下一次改参考图（删一张）时那 400ms 防抖回写会用「旧集合」把新图冲掉。 */
  useEffect(() => {
    const onTaskChange = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; type: string; status: string }>).detail;
      if (!d || d.type !== 'asset') return;
      if (d.status !== 'done' && d.status !== 'failed') return;
      const sub = reverseTaskRef.current;
      if (!sub || d.id !== `asset-${sub.taskId}`) return;
      reverseTaskRef.current = null;
      void mergeReverseResult(sub.taskId, sub.assetId);
    };
    window.addEventListener('yingju:task-change', onTaskChange);
    return () => window.removeEventListener('yingju:task-change', onTaskChange);
  }, [mergeReverseResult]);

  /* [v230] 造型反推（**异步任务 + 三类并行**）：
     把选中的造型图交给图像模型，反推出 服饰 / 发型 / 鞋子 三张透明底单品图，写回本资产参考图。
     用户 2026-10-21 的两条要求决定了现在的形态：
       ① 「反推没有加到右侧的任务列表中，且要求有子任务」→ 复用资产生成任务基础设施
          （asset_generation_tasks/_items，asset_types='reverse_look'），任务卡可展开看到
          服饰/发型/鞋子三条明细的进度，失败项能单独重试；
       ② 「服饰、发型、鞋子一起推，不要一张张来推」→ 后端把三条明细一次性提交到生图池并行跑，
          总耗时 ≈ 最慢那一类（原串行实测 3~5 分钟）。
     ⚠️ 只处理这三类、**不碰「人物」**：人物参考图应保持当前资产自己的主造型，搬过来会直接换脸。 */
  /* [v232] 反推任务回执的统一收尾：「资产库选造型」与「上传图片」两条入口共用。
     必须共用 —— 任务卡标题、乐观插入、taskId 记账三处任何一个各写一遍，早晚走岔
     （标题与轮询口径不一致会闪一下再变，taskId 记错则成品图并不进参考图块）。 */
  const applyReverseTask = (r: Awaited<ReturnType<typeof api.reverseLook>>): boolean => {
    if (!r.ok) {
      toast.error(r.message || '造型反推提交失败');
      return false;
    }
    /* 毫秒级插进右侧任务列表（不等轮询）：用户点了就要立刻在任务栏看到它 */
    insertOptimisticAssetTask({
      taskId: r.taskId,
      total: r.total,
      projectId: currentAsset.projectId ?? undefined,
      children: r.children ?? [],
      title: `造型反推（0/${r.total}）`,
      isReverseLook: true,
    });
    reverseTaskRef.current = { taskId: r.taskId, assetId: currentAsset.id };
    void refreshTasksNow();
    return true;
  };

  const runReverseLook = async (picked: Asset[]) => {
    const look = picked[0];
    if (!look) return;
    setReversing(true);
    try {
      applyReverseTask(await api.reverseLook(currentAsset.id, {
        sourceLookId: look.id,
        model: model || undefined,
      }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '造型反推提交失败');
    }
    setReversing(false);
  };

  /* [v232] 上传一张图直接反推（用户要求：「这里也可以上传图片啊」）。
     两步：先 POST /assets/{id}/reference-image 拿存储地址（校验归属/格式/10MB），
     再拿这个 URL 建反推任务 —— 后端 `reverseLook` 的 sourceImageUrl 分支；
     明细 desc_hint 存这个 URL，`reverseRefsFor` 见 http 前缀就原样用，不查资产表。 */
  const runReverseLookUpload = async () => {
    if (!reverseFile) {
      toast.error('请先选择一张造型图');
      return;
    }
    setReversing(true);
    try {
      const up = await api.uploadAssetRefImage(currentAsset.id, reverseFile);
      const ok = applyReverseTask(await api.reverseLook(currentAsset.id, {
        sourceImageUrl: up.url,
        model: model || undefined,
      }));
      if (ok) {
        setReverseSrcOpen(false);
        setReverseFile(null);
        setReversePreview('');
        if (reverseFileRef.current) reverseFileRef.current.value = '';
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '上传反推失败');
    }
    setReversing(false);
  };

  /* 选/换/移除一张本地图：objectURL 只在预览期有效，换图时立刻 revoke 掉旧的 */
  const pickReverseFile = (f: File | null) => {
    if (reversePreview) URL.revokeObjectURL(reversePreview);
    /* [v232] 清空时必须顺手清掉 input.value：否则「移除」后再选**同一张**图，
       浏览器认为 value 没变 → 不触发 change → 预览再也出不来（用户视角＝点了没反应）。 */
    if (!f && reverseFileRef.current) reverseFileRef.current.value = '';
    setReverseFile(f);
    setReversePreview(f ? URL.createObjectURL(f) : '');
  };

  /* [v227] 资产组合「任务提交」：把选中的资产图拼成一张网格图，落成当前资产的一条生成记录。
     与「参考生图」的区别：不调模型、不扣积分、秒回 —— 只是把图贴在一起。
     拼完立刻把预览切到这张新图（setIdx(0)），用户马上看到结果，不用再点一次。 */
  const composeSelected = async () => {
    const withImg = comboAssets.filter((a) => !!a.imageUrl);
    if (withImg.length < 2) {
      toast.error('请至少选 2 个有图的资产再提交');
      return;
    }
    setComposing(true);
    try {
      await api.composeAssetImages(currentAsset.id, {
        assetIds: withImg.map((a) => a.id),
        imageUrls: withImg.map((a) => a.imageUrl),
      });
      await loadImages();
      setIdx(0);
      setPreviewTs(Date.now());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '拼接失败');
    }
    setComposing(false);
  };

  /* [v76f] 「+ 年龄」两步弹窗：打开时重置到步骤1 */
  const openAgeDialog = () => {
    setAgeStep(1);
    setAgePick(null);
    setAgeDesc('');
    setAgeDialogOpen(true);
  };
  /* [v76g] 确定添加年龄段：创建年龄子资产（role_id = 根角色），刷新列表并切换到该子资产 */
  const confirmAddAge = async () => {
    if (!agePick) return;
    /* [v206] 双保险：该年龄段已经存在就不再新建（弹窗里已置灰，这里兜住并发/脏状态） */
    if (existingAgeCodes.has(agePick.code)) {
      toast.warning('该年龄段已存在，不能重复添加');
      return;
    }
    setGenerating(true);
    try {
      const r = await api.createAsset({
        kind: '人物',
        name: asset.name,
        description: ageDesc.trim() || undefined,
        visibility: 'private',
        roleId: rootId,
        ageCode: agePick.code,
        ageName: agePick.name,
      });
      const created = r.asset;
      /* [v76t] 每个年龄默认自带一个「主造型」子资产（图片统一挂在造型上，年龄自身不存图）；
         失败不阻断年龄创建。
         [v215] 顺序调整：**先建主造型，再刷年龄段**，并把当前资产回落到根角色 ——
         交给「进工作台自动选中该年龄主造型」的 effect 接管。
         原顺序是「先刷年龄 → 再建主造型 → setCurrentAsset(年龄)」，造型列表 effect 会
         抢在建造型之前跑完，导致刚建完年龄造型行是空的、要手动刷新才出来。 */
      try {
        await api.createAsset({
          kind: '人物',
          name: '主造型',
          /* [v216] 把用户填的**年龄描述**写进主造型，提示词才有内容
             （原来写死 '主造型' → 提示词开头就是「主造型，画面风格：…」） */
          description: ageDesc.trim() || '主造型',
          visibility: 'private',
          roleId: created.id,
          ageCode: agePick.code,
          ageName: agePick.name,
        });
      } catch { /* 主造型创建失败不影响年龄创建 */ }
      /* [v215] 直接切到新年龄的「主造型」。
         ⚠️ 不能 setCurrentAsset(rootAsset) 交给「进工作台自动选中」的 effect：
         那条逻辑优先回到 localStorage 里记住的**上次年龄**，刚建的新年龄反而选不中
         （实测：建档→建第二个年龄→提示词还停在第一个年龄的描述）。 */
      let target: Asset = created;
      try {
        const lr = await api.listAssets('my', '人物', undefined, created.id);
        target = pickMainLook(lr.assets ?? []) ?? created;
      } catch { /* 拉不到就用年龄本身 */ }
      setCurrentAsset(target);
      await fetchSubAssets();
      setAgeDialogOpen(false);
      toast.success(`已创建年龄「${agePick.name}(${agePick.code})」并切换`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '创建年龄失败');
    }
    setGenerating(false);
  };

  /* ===== [v217] 年龄段音色：弹窗 / 上传 / 播放试听 / 删除 / 激活开关 =====
     音色存在年龄段资产自身（assets.voice_url / voice_enabled），换设备、刷新都还在。 */

  /* 音色展示名：后端存的是 uuid 文件名，直接显示是一长串乱码 → 用「{年龄}音色.{后缀}」 */
  const voiceDisplayName = (url: string, ageName?: string) => {
    const raw = (url || '').split('?')[0].split('/').pop() || '';
    const ext = raw.includes('.') ? raw.split('.').pop() : 'mp3';
    return `${ageName || '年龄'}音色.${ext}`;
  };

  /* 上传/删除/切开关后统一回写三处状态：年龄 chips、当前资产、弹窗本身 */
  const applyVoiceAsset = (updated: Asset) => {
    setAgeAssets((prev) => prev.map((x) => (x.id === updated.id ? { ...x, ...updated } : x)));
    setCurrentAsset((prev) => (prev.id === updated.id ? { ...prev, ...updated } : prev));
    setVoiceAge((prev) => (prev && prev.id === updated.id ? { ...prev, ...updated } : prev));
  };

  const openVoiceDialog = (a: Asset) => {
    voiceAudioRef.current?.pause();
    setVoicePlaying(false);
    setVoiceError('');
    setVoiceAge(a);
    /* [v219c] 描述草稿跟着弹窗走：打开就回显已存的值 */
    setVoiceDescDraft(a.voiceDesc ?? '');
  };

  /** [v236c] 选择弹窗里的逐条试听：同一时刻只播一条，再点同一条即停 */
  const stopPresetAudio = () => {
    presetAudioRef.current?.pause();
    presetAudioRef.current = null;
    setPresetPlayingId(null);
  };

  /**
   * [v236c] 选系统音色：把后台维护的那段参考音频套到当前年龄段资产上。
   *
   * 不复制文件，后端直接把音色库里的 audio_url 写成 assets.voice_url ——
   * 之后 ShotGenService.resolveVoiceRefs 会在该年龄段的造型图进入分镜时，
   * 把它作为 Seedance reference_audio 交给上游。
   */
  const applyVoicePreset = async (presetId: string) => {
    if (!voiceAge || !presetId) return;
    voiceAudioRef.current?.pause();
    setVoicePlaying(false);
    stopPresetAudio();
    setVoicePresetApplying(true);
    setVoiceError('');
    try {
      const updated = await api.applyAssetVoicePreset(voiceAge.id, presetId);
      applyVoiceAsset(updated);
      /* 选完就关：不做二次确认，答案已经写在弹窗顶部的「已设置：xxx（系统音色）」上 */
      setPresetPickOpen(false);
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : '套用系统音色失败');
    } finally {
      setVoicePresetApplying(false);
    }
  };

  const togglePresetPlay = (id: string, url: string) => {
    if (!url) return;
    if (presetPlayingId === id) {
      stopPresetAudio();
      return;
    }
    presetAudioRef.current?.pause();
    const a = new Audio(url);
    presetAudioRef.current = a;
    a.onended = () => setPresetPlayingId(null);
    a.onerror = () => { setPresetPlayingId(null); setVoiceError('该音色的音频无法播放'); };
    setPresetPlayingId(id);
    void a.play().catch(() => { setPresetPlayingId(null); setVoiceError('该音色的音频无法播放'); });
  };

  const closeVoiceDialog = () => {
    voiceAudioRef.current?.pause();
    setVoicePlaying(false);
    /* [v236c] 选择弹窗若还开着（含它里面的试听音频）一并收掉 */
    stopPresetAudio();
    setPresetPickOpen(false);
    setVoiceAge(null);
  };

  const pickVoiceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f || !voiceAge) return;
    if (!/\.(mp3|wav|m4a|aac|ogg)$/i.test(f.name)) {
      setVoiceError('仅支持 mp3 / wav / m4a / aac / ogg 格式');
      return;
    }
    setVoiceUploading(true);
    setVoiceError('');
    try {
      /* 时长校验（≥2 秒）与超 5 秒截断都在后端做，前端只管传 */
      const updated = await api.uploadAssetVoice(voiceAge.id, f);
      applyVoiceAsset(updated);
      /* [v236c] 不弹提示：弹窗顶部的状态文案会当场变成「已设置：…」，反馈靠界面本身表达 */
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : '音色上传失败');
    }
    setVoiceUploading(false);
  };

  const removeVoice = async () => {
    if (!voiceAge) return;
    voiceAudioRef.current?.pause();
    setVoicePlaying(false);
    setVoiceError('');
    try {
      const updated = await api.clearAssetVoice(voiceAge.id);
      /* ⚠️ 后端 Jackson 配了 non_null → voice_url 为 null 时**该字段不返回**，
         直接 {...prev, ...updated} 会把旧 URL 留着、弹窗仍显示「已上传」。必须显式置 null。 */
      applyVoiceAsset({ ...updated, voiceUrl: null });
    } catch (err) {
      setVoiceError(err instanceof Error ? err.message : '删除失败');
    }
  };

  const toggleVoicePlaying = () => {
    const el = voiceAudioRef.current;
    if (!el || !voiceAge?.voiceUrl) return;
    if (voicePlaying) {
      el.pause();
      setVoicePlaying(false);
      return;
    }
    el.src = voiceAge.voiceUrl;
    el.currentTime = 0;
    void el.play().then(() => setVoicePlaying(true)).catch(() => setVoiceError('音频播放失败'));
  };

  const toggleVoiceEnabled = async (next: boolean) => {
    if (!voiceAge) return;
    const cur = voiceAge;
    applyVoiceAsset({ ...cur, voiceEnabled: next });
    try {
      const updated = await api.updateAsset(cur.id, { voiceEnabled: next });
      applyVoiceAsset(updated);
    } catch {
      applyVoiceAsset({ ...cur, voiceEnabled: !next });
      setVoiceError('保存失败，请重试');
    }
  };

  /* [v219c] 音色特征描述：失焦/回车即存（用户不接受弹窗提示 → 静默保存，失败就回滚成服务端的值）。
     官方指南指出「补细描述」是提升音色还原度最有效的手段，有值时后端会拼进视频提示词：
     「参考<音频1>低厚温润中年男声的音色，为<图片2>中的「狐耳少女」配音；」 */
  const saveVoiceDesc = async () => {
    const cur = voiceAge;
    if (!cur) return;
    const next = voiceDescDraft.trim();
    if (next === (cur.voiceDesc ?? '')) return;
    try {
      const updated = await api.updateAsset(cur.id, { voiceDesc: next });
      /* ⚠️ 后端 non_null：清空时 voiceDesc 不返回 → 显式补 null，否则弹窗还显示旧描述 */
      applyVoiceAsset({ ...updated, voiceDesc: next || null });
      setVoiceDescDraft(next);
    } catch {
      setVoiceDescDraft(cur.voiceDesc ?? '');
    }
  };

  /* [v74] 顶部「主造型参考生图」按钮：展开/收起主造型区并定位到四大参考图块 */
  const toggleMainRefs = () => {
    setRefCollapsed((v) => {
      const next = !v;
      if (!next) {
        /* 展开后 DOM 才存在，setTimeout 保证渲染完成再滚动 */
        setTimeout(() => {
          document.getElementById('studio-refs')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 60);
      }
      return next;
    });
  };

  /* [v74] 顶部「资产组合」按钮：展开/收起资产组合板块并定位。
     [v74fix] 去掉 setRefCollapsed(false)：原先点「资产组合」会把主造型参考生图也强制展开，
     导致两个按钮同时高亮、两个板块一起展开。改为两个板块独立展开/收起，互不影响。 */
  const toggleCombo = () => {
    setComboCollapsed((v) => {
      const next = !v;
      if (!next) {
        /* 展开后 DOM 才存在，setTimeout 保证渲染完成再滚动 */
        setTimeout(() => {
          document.getElementById('studio-combo')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }, 60);
      }
      return next;
    });
  };

  /* 批准 [v75]：该图 approved+主造型，其余图后端自动置为候选（刷新整列表同步状态）
     拒绝走右上浮层「拒绝」按钮（rejectAndDelete 直接删除） */
  const review = async () => {
    const target = images[idx];
    if (!target) return;
    setReviewing(true);
    try {
      /* [v76s] 生成记录可能来自子级「造型」→ 用图片自己的 assetId 审核（否则「图片不存在」） */
      await api.reviewAssetImage(target.assetId || currentAsset.id, target.id, 'approved');
      /* [v75] 批准后其余图变候选，刷新整个列表保证状态同步 */
      await loadImages();
      toast.success('已批准为主造型，其余图转为候选');
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '审核失败');
    }
    setReviewing(false);
  };

  /* [v76i] 添加造型：在当前年龄下新建造型子资产（role_id = 当前年龄 id，ageCode/ageName 从父年龄带过来），创建后切到该造型 */
  const confirmAddLook = async () => {
    const desc = lookDesc.trim();
    if (!desc || !currentAgeId) return;
    setGenerating(true);
    try {
      const r = await api.createAsset({
        kind: '人物',
        name: desc,
        description: desc,
        visibility: 'private',
        roleId: currentAgeId,
        ageCode: currentAgeAsset?.ageCode,
        ageName: currentAgeAsset?.ageName,
      });
      /* [v209] 新造型默认继承「主造型已批准的那张图」作为人物参考图：
         已批准的主造型 → 该年龄下任一已批准造型 → 主造型封面 → 任一有图造型 */
      const approvedMain = (ageMainLook && ageMainLook.reviewStatus === 'approved' && ageMainLook.imageUrl ? ageMainLook : null)
        ?? lookAssets.find((l) => l.reviewStatus === 'approved' && l.imageUrl)
        ?? null;
      seedPersonRef.current = approvedMain?.imageUrl
        || ageMainLook?.imageUrl
        || lookAssets.find((l) => l.imageUrl)?.imageUrl
        || null;
      setLookAssets((prev) => [...prev, r.asset]);
      setCurrentAsset(r.asset);
      setLookDialogOpen(false);
      setLookDesc('');
      toast.success('已添加造型并切换');
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '添加造型失败');
    }
    setGenerating(false);
  };

  /* [v76m] 年龄 chip hover「选择」：切到该年龄的「主造型」子资产（已批准优先 → 首个有图 → 首个造型），
     没有造型时退回该年龄自身。这样点「选择」后就能看到该年龄的主造型图片。 */
  const selectAgeMainLook = async (age: Asset) => {
    try {
      const r = await api.listAssets('my', '人物', undefined, age.id);
      const ls = r.assets ?? [];
      const main = ls.find((l) => l.reviewStatus === 'approved' && l.imageUrl)
        ?? ls.find((l) => l.imageUrl)
        ?? ls[0];
      setCurrentAsset(main ?? age);
    } catch {
      setCurrentAsset(age);
    }
  };

  /* [v76k] 删除确认（年龄 / 造型 共用）：删年龄会连带删该年龄下所有造型（后端级联）；
     若删的正是当前视图（该年龄或其造型），回退到根角色 */
  const confirmDelete = async () => {
    const t = deleteTarget;
    if (!t) return;
    setDeletingLook(true);
    try {
      await api.deleteAsset(t.asset.id);
      if (t.type === 'age') {
        setAgeAssets((prev) => prev.filter((x) => x.id !== t.asset.id));
        if (currentAgeId === t.asset.id) setCurrentAsset(rootAsset);
        toast.success('已删除该年龄及其造型');
      } else {
        setLookAssets((prev) => prev.filter((x) => x.id !== t.asset.id));
        if (currentAsset.id === t.asset.id) setCurrentAsset(currentAgeAsset ?? rootAsset);
        toast.success('已删除该造型');
      }
      setDeleteTarget(null);
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除失败');
    }
    setDeletingLook(false);
  };

  const busy = generating || reviewing || deletingImage;

  return (
    <div className="no-scrollbar flex min-w-0 flex-1 flex-col gap-3 lg:max-h-full lg:self-start lg:overflow-y-auto lg:pr-1">
      {/* [v73n] 工作台根容器可滚动（lg:overflow-y-auto）：原为 lg:overflow-hidden 固定高度裁剪，
         下方「提示词区 + 主造型参考生图区」均为 shrink-0 固定高度，会把 flex-1 的预览区挤成 0 高度，
         表现为「图片预览不见了」。加 lg:pr-1 避免滚动条贴边。
         [v74fix] lg:self-start + lg:max-h-full 替代 lg:h-full：lg:h-full 会把容器强制拉伸到父级
         整列高度（父级 lg:h-[calc(100vh-4rem)]），当主造型/资产组合都收起时内容变矮，
         容器仍撑满全高 → 下方漏出一大块空白。改为「内容多高就多高、超高才滚动」后
         收起时空白消失，展开时超出才出现滚动条。 */}
      {/* ===== 顶部固定信息栏：角色 + 年龄 + 板块快捷入口 + 图片分辨率（同一行） ===== */}
      <div className="shrink-0 space-y-2 rounded-xl border border-border bg-card p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={onBack}>
            <ArrowLeft className="h-4 w-4 mr-1.5" />返回资产库
          </Button>
          <Badge variant="secondary" className="shrink-0">{currentAsset.kind}</Badge>
          {/* [v76q] 标题始终是「角色资产」的名字（老周），不再跟随子资产变成「主造型」；
             [v76s] 也不在标题旁追加「中年」等次级文字（用户明确不要） */}
          <h2 className="min-w-0 truncate text-base font-semibold">{rootAsset.name}</h2>
          <ReviewBadge status={rootAsset.reviewStatus} />
          {/* [v74] 板块快捷按钮 + 图片分辨率 同一行（主造型/资产组合点击展开收起并定位）
              [v215] 还没年龄段时这两个板块根本不存在 → 不显示入口，只留图片分辨率 */}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {!needAgeFirst && (
              <>
                <Button
                  type="button" size="sm"
                  variant={refCollapsed ? 'outline' : 'default'}
                  className="h-8"
                  onClick={toggleMainRefs}
                >
                  {/* [v75] 道具/场地显示「参考生图」，人物显示「主造型参考生图」 */}
                  {isRefGridKind(currentAsset.kind) ? '参考生图' : '主造型参考生图'}
                  {refCollapsed ? <ChevronDown className="h-3.5 w-3.5 ml-1" /> : <ChevronUp className="h-3.5 w-3.5 ml-1" />}
                </Button>
                <Button
                  type="button" size="sm"
                  variant={comboCollapsed ? 'outline' : 'default'}
                  className="h-8"
                  onClick={toggleCombo}
                >
                  资产组合
                  {comboCollapsed ? <ChevronDown className="h-3.5 w-3.5 ml-1" /> : <ChevronUp className="h-3.5 w-3.5 ml-1" />}
                </Button>
              </>
            )}
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">图片分辨率</span>
              <Select value={resolution} onValueChange={setResolution}>
                <SelectTrigger className="h-8 w-24 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {['1K', '2K', '4K'].map((r) => (
                    <SelectItem key={r} value={r}>{r}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
        {/* [v76c] 仅角色资产显示年龄栏；场地/道具资产无年龄概念，隐藏该栏
            [v76i] 年龄 = 后端子资产（role_id=根），造型 = 年龄下的后端子资产（role_id=年龄），两级都是独立 Asset。
            年龄段行：左=年龄 chips +「年龄」按钮；右=当前年龄的造型（缩略图=该造型已批准的图）+「添加造型」。
            生成前置：必须选中某个「造型」（canGenerate = 当前资产是造型） */}
        {!isRefGridKind(currentAsset.kind) && (
          <div className="flex flex-wrap items-center gap-1.5" data-testid="studio-age-row">
            {/* [v76g] 年龄子资产 chip：点切换为「另一个角色资产」（年龄变体）；[v76i] 高亮跟随 currentAgeId
                [v76k] 悬停出「删除」（与造型一致）：删除年龄会连带删除该年龄下所有造型 */}
            {ageAssets.map((a) => (
              <div
                key={a.id}
                data-testid={`studio-age-${a.id}`}
                className={cn(
                  'group/age relative flex h-14 w-16 items-center justify-center overflow-hidden rounded-lg border bg-card transition-colors',
                  currentAgeId === a.id
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border text-foreground hover:border-primary/50',
                )}
              >
                <button
                  type="button"
                  onClick={() => setCurrentAsset(a)}
                  title={a.description || undefined}
                  className="flex h-full w-full flex-col items-center justify-center gap-0.5 text-xs"
                >
                  <User className="h-3.5 w-3.5" />
                  <span>{a.ageName || '年龄'}</span>
                </button>
                {/* [v76m] 悬停出「选择」（切到该年龄的「主造型」资产）+「删除」（连带删该年龄所有造型）
                    [v201] 容器 pointer-events-none + 按钮 pointer-events-auto：
                    原浮层盖满 chip 会拦截点击，导致「点年龄 chip 主体没反应」；
                    改后点 chip 主体即切换到该年龄，仅按钮本身可点。
                    [v217] 按设计稿改成「左大块 ✓选择 + 右竖排 音色/删除」三动作 */}
                <div className="pointer-events-none absolute inset-0 z-20 hidden overflow-hidden rounded-md group-hover/age:flex">
                  <button
                    type="button"
                    data-testid="studio-select-age"
                    onClick={(e) => { e.stopPropagation(); void selectAgeMainLook(a); }}
                    title="选择：切到该年龄的主造型资产"
                    className="pointer-events-auto flex flex-1 flex-col items-center justify-center gap-0.5 bg-neutral-700/95 text-[9px] leading-none text-white transition-colors hover:bg-neutral-600"
                  >
                    <Check className="h-3.5 w-3.5" />
                    选择
                  </button>
                  <div className="flex w-[22px] shrink-0 flex-col divide-y divide-black/25 bg-neutral-300/95">
                    <button
                      type="button"
                      data-testid="studio-age-voice"
                      onClick={(e) => { e.stopPropagation(); openVoiceDialog(a); }}
                      title="音色设置"
                      className="pointer-events-auto flex flex-1 flex-col items-center justify-center gap-0.5 text-[8px] leading-none text-neutral-900 transition-colors hover:bg-neutral-200"
                    >
                      <Volume2 className="h-3 w-3" />
                      音色
                    </button>
                    <button
                      type="button"
                      data-testid="studio-delete-age"
                      onClick={(e) => { e.stopPropagation(); setDeleteTarget({ type: 'age', asset: a }); }}
                      title="删除年龄（连同该年龄下所有造型）"
                      className="pointer-events-auto flex flex-1 flex-col items-center justify-center gap-0.5 text-[8px] leading-none text-neutral-900 transition-colors hover:bg-neutral-200"
                    >
                      <Trash2 className="h-3 w-3 text-destructive" />
                      删除
                    </button>
                  </div>
                </div>
              </div>
            ))}
            <button
              type="button"
              onClick={openAgeDialog}
              data-testid="studio-add-age"
              className="flex h-14 w-16 flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-border text-xs text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>年龄</span>
            </button>

            {/* [v76i] 造型组：当前年龄下的造型（缩略图=该造型已批准的图）；最右「添加造型」（需先有年龄）
                [v202] 顺序走 orderedLooks：主造型固定最左，其余按创建时间升序（新建的排后面）
                [v215] 还没有年龄段 → 没有造型可言，整组连同「添加造型」都不显示 */}
            {!needAgeFirst && (
            <div className="ml-auto flex items-center gap-1.5" data-testid="studio-look-row">
              {orderedLooks.map((lk) => (
                <div
                  key={lk.id}
                  data-testid={`studio-look-${lk.id}`}
                  onClick={() => setCurrentAsset(lk)}
                  title={lk.description || lk.name || '造型'}
                  className={cn(
                    'group/look relative flex h-14 w-20 cursor-pointer items-center justify-center overflow-hidden rounded-lg border bg-card transition-colors',
                    /* [v201] 高亮口径：选中该造型 → 高亮；当前在「年龄视图」（未选造型）时，
                       回落到该年龄的主造型（ageMainLook）——否则进工作台默认选中年龄，
                       所有造型 chip 全都不亮，用户看不出"现在用的是哪个造型"。 */
                    (currentAsset.id === lk.id || (!isLookAsset(currentAsset) && ageMainLook?.id === lk.id))
                      ? 'border-primary bg-primary/10'
                      : 'border-border hover:border-primary/50',
                  )}
                >
                  {lk.imageUrl ? (
                    <img src={lk.imageUrl} alt={lk.name || '造型'} className="absolute inset-0 h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center pb-4 text-muted-foreground">
                      <ImageIcon className="h-3.5 w-3.5" />
                    </div>
                  )}
                  {/* [v201] 底部黑底色条名称说明：每个造型（含「主造型」）都有文字说明，
                      对齐设计稿（图1）。用造型自己的名字，不再是写死的「主造型」。
                      悬停时淡出，避免与浮层按钮重叠。 */}
                  <span className="absolute inset-x-0 bottom-0 z-10 truncate bg-black/60 px-0.5 text-center text-[9px] leading-4 text-white transition-opacity group-hover/look:opacity-0">
                    {lookLabel(lk)}
                  </span>
                  {/* [v201] 悬停浮层：并排「✓ 选择」+「🗑 删除」（中分，对齐设计稿图2）。
                      容器 pointer-events-none 不拦截点击（否则会挡住 chip，
                      导致造型切不了），仅两个按钮 pointer-events-auto 可点。
                      按钮为「图标在上、文字在下」的竖排，与设计稿一致。 */}
                  <div className="pointer-events-none absolute inset-0 z-20 hidden items-center justify-center gap-1 bg-black/55 group-hover/look:flex">
                    <button
                      type="button"
                      data-testid="studio-select-look"
                      onClick={(e) => { e.stopPropagation(); setCurrentAsset(lk); }}
                      title="选择该造型"
                      className="pointer-events-auto flex h-10 w-8 flex-col items-center justify-center gap-0.5 rounded border border-dashed border-white/85 text-[9px] leading-none text-white transition-colors hover:bg-white/20"
                    >
                      <Check className="h-3 w-3" />选择
                    </button>
                    <button
                      type="button"
                      data-testid="studio-delete-look"
                      onClick={(e) => { e.stopPropagation(); setDeleteTarget({ type: 'look', asset: lk }); }}
                      title="删除造型"
                      className="pointer-events-auto flex h-10 w-8 flex-col items-center justify-center gap-0.5 rounded bg-neutral-300/95 text-[9px] leading-none text-neutral-900 transition-colors hover:bg-neutral-200"
                    >
                      <Trash2 className="h-3 w-3 text-destructive" />删除
                    </button>
                  </div>
                </div>
              ))}
              <button
                type="button"
                onClick={() => { setLookDesc(''); setLookDialogOpen(true); }}
                disabled={!currentAgeId}
                title={currentAgeId ? '在当前年龄段下添加造型' : '请先选择或添加年龄'}
                data-testid="studio-add-look"
                className="flex h-14 w-20 flex-col items-center justify-center gap-0.5 rounded-lg border border-dashed border-border text-xs text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-border disabled:hover:text-muted-foreground"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>添加造型</span>
              </button>
            </div>
            )}
          </div>
        )}
      </div>

      {/* [v215] 角色还没有任何年龄段 → 只显示这一句引导，下面的预览/提示词/参考图/资产组合全部不渲染。
          建好年龄（自动带一个主造型）后 needAgeFirst 变 false，才真正进入制作界面。
          [v257] 文案从命令句（「请先创建年龄段」）改成讲清为什么 —— 新用户不知道「年龄段」是什么，
          也不知道它和造型、参考图的关系，光被命令一句只会更懵。 */}
      {needAgeFirst ? (
        <div className="shrink-0 space-y-1 border-t border-border pt-4" data-testid="studio-need-age">
          <p className="text-sm font-medium text-foreground">先建一个年龄段</p>
          <p className="text-xs text-muted-foreground text-pretty leading-relaxed">
            参考图、提示词、出图都挂在「年龄段 → 造型」下面：比如「青年」是年龄段，「西装 / 居家服」是它的造型。
            建好年龄段会自动带一个主造型，接着就能出图了。
          </p>
        </div>
      ) : (
      <>
      {/* ===== 预览区 + 右侧提示词参数区：左右两栏（桌面 lg） / 上下堆叠（移动） ===== */}
      {/* [v73n] 包裹容器 lg:flex-row：让预览与提示词并排，避免预览 flex-1 占满整列、
         把提示词区挤到下方并压窄换行。min-h-0 让行内子项可正确收缩/滚动。
         [v74fix] 去掉 flex-1：纵向 flex 父级下 flex-1 会把本容器拉伸撑满外层 h-full 的
         剩余高度，当主造型/资产组合都收起时底部内容变矮，中间就漏出大块空白。
         改为自然高度后，内容紧凑排布，空白消失。 */}
      <div className="flex min-h-0 shrink-0 flex-col gap-3 lg:flex-row">
      {/* ===== 预览区：左浮生成记录小窗 + 大图 + 右上浮层按钮组 ===== */}
      {/* [v73n] min-h-[320px] 兜底：长内容滚动时预览区不再被压成 0 高度，始终可见
          [v74] lg:h-[360px] 固定高度：下方板块展开/收起时预览框高度保持不变；不宜过高以免挡住下方主造型参考生图
          [v75] 道具/场地资产：预览区曾压缩为 lg:h-[280px]（min-h 同步降到 260px），
               把下方「参考生图」九宫格区上移，避免参考区被挤压到视口外/被预览遮挡（人物资产保持 360px）
          [v76b] shrink-0 修复遮挡根因：根容器 lg:max-h-full 是定高 flex 列，子项默认 flex-shrink:1，
               内容超高（如参考数量=9）时预览行先被压缩，内部固定高的预览框溢出盖住下方参考生图区
               （实测 1366×728 下拉按钮 y=304 落在预览框 194-474 内）。加 shrink-0 禁止压缩，超出改走根容器滚动
          [v76c] 场地/道具与角色高度统一为 360px（遮挡已靠 shrink-0 解决，无需再压高度） */}
      <div id="studio-preview-stage" data-testid="studio-preview" className={cn(
        'group relative flex flex-1 items-center justify-center overflow-hidden rounded-xl border border-border bg-black p-2',
        'min-h-[320px] lg:h-[360px]'
      )}>
        {/* [v73m] 左浮：生成记录小窗（点击切换主图） */}
        <div className="no-scrollbar absolute left-2 top-2 z-10 max-h-[92%] w-24 space-y-1.5 overflow-y-auto rounded-xl bg-zinc-900/70 p-1.5 backdrop-blur">
          {loading ? (
            <div className="flex items-center justify-center py-3">
              <Loader2 className="h-4 w-4 animate-spin text-white/70" />
            </div>
          ) : images.length === 0 ? (
            <p className="px-1 py-2 text-[10px] leading-relaxed text-white/60">
              暂无生成记录
            </p>
          ) : (
            images.map((img, i) => (
              <button
                key={img.id}
                type="button"
                onClick={() => setIdx(i)}
                className={cn(
                  'relative block w-full overflow-hidden rounded-lg border-2 transition-colors',
                  i === idx ? 'border-primary' : 'border-transparent opacity-80 hover:opacity-100'
                )}
                aria-label={`查看第 ${i + 1} 张`}
              >
                <img src={img.imageUrl} alt="" className="aspect-4/3 w-full object-cover" />
                <span className="absolute left-0.5 top-0.5"><ReviewBadge status={img.reviewStatus} className="h-4 px-1 text-[9px]" /></span>
              </button>
            ))
          )}
        </div>

        {/* 大图：按图片自身尺寸/比例展示（不拉伸、不留黑边），仅在超出可用高度时等比缩放 */}
        {loading ? (
          <Loader2 className="h-6 w-6 animate-spin text-white/70" />
        ) : previewUrl ? (
          <img
            key={previewSrc}
            src={previewSrc}
            alt={currentAsset.name}
            onLoad={(e) => {
              const el = e.currentTarget;
              if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                setNaturalSize({ w: el.naturalWidth, h: el.naturalHeight });
              }
            }}
            className="max-h-full max-w-full rounded object-contain"
          />
        ) : (
          <p className="text-sm text-white/60">暂无图片</p>
        )}

        {/* [v73k/v73m] 角标：当前主图 / 第 i 张 + 原始尺寸 */}
        <span className="absolute bottom-2 left-1/2 z-10 -translate-x-1/2 rounded bg-black/60 px-2 py-1 text-[10px] text-white">
          {cur ? `第 ${idx + 1}/${images.length} 张` : '当前主图（暂无生成记录）'}
          {naturalSize ? ` · ${naturalSize.w}×${naturalSize.h}` : ''}
        </span>

        {/* [v73m] 右上浮层按钮组：刷新/全屏 → 上传/下载 → 候选/拒绝/批准（参考截图样式） */}
        <div className="absolute right-2 top-2 z-10 flex flex-col items-end gap-1.5">
          <div className="flex gap-1.5">
            <FloatBtn label={`刷新 ${currentAsset.name}`} title="刷新图片（重新加载）" onClick={() => setPreviewTs(Date.now())}>
              <RefreshCw className="h-5 w-5" />
            </FloatBtn>
            <FloatBtn label={`全屏 ${currentAsset.name}`} title="全屏预览" onClick={fullscreenPreview}>
              <Maximize2 className="h-5 w-5" />
            </FloatBtn>
          </div>
          <div className="flex gap-1.5">
            <FloatBtn label={`上传 ${currentAsset.name}`} title="上传图片替换主图" onClick={() => document.getElementById('studio-upload')?.click()} disabled={uploadingRef === null && false}>
              <Upload className="h-5 w-5" />
            </FloatBtn>
            <FloatBtn label={`下载 ${currentAsset.name}`} title="下载图片" onClick={() => downloadCurrent(previewUrl, asset.name)}>
              <Download className="h-5 w-5" />
            </FloatBtn>
          </div>
          {cur && (
            <div className="flex flex-col items-end gap-1.5">
              <div className="flex gap-1.5">
                {/* 候选：设为封面 */}
                <button
                  type="button"
                  onClick={() => void setAsCandidate()}
                  disabled={busy}
                  aria-label={`候选 ${currentAsset.name}`}
                  className="relative flex h-11 w-11 flex-col items-center justify-center rounded-lg bg-zinc-800/90 text-white transition-colors hover:bg-zinc-700 disabled:opacity-60"
                >
                  <Clock3 className="h-4 w-4" />
                  <FloatLabel text="候选" />
                </button>
                {/* 拒绝：直接删除该图 */}
                <button
                  type="button"
                  onClick={() => void rejectAndDelete()}
                  disabled={busy || !cur}
                  aria-label={`拒绝 ${currentAsset.name}`}
                  className="relative flex h-11 w-11 flex-col items-center justify-center rounded-lg bg-zinc-800/90 text-white transition-colors hover:bg-zinc-700 disabled:opacity-60"
                >
                  {deletingImage ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                  <FloatLabel text="拒绝" />
                </button>
              </div>
              {/* 批准：定稿为主造型，其余图转候选 [v75] */}
              <button
                type="button"
                onClick={() => void review()}
                disabled={busy || cur.reviewStatus === 'approved'}
                aria-label={`批准 ${currentAsset.name}`}
                className="relative flex h-11 w-24 flex-col items-center justify-center rounded-lg bg-emerald-500 text-white transition-colors hover:bg-emerald-400 disabled:opacity-60"
              >
                {reviewing ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                <FloatLabel text="批准" green />
              </button>
            </div>
          )}
        </div>
        {/* 工作台上传入口（右上浮层「上传」用） */}
        <input
          id="studio-upload"
          type="file"
          accept=".jpg,.jpeg,.png,.webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) {
              api.uploadAssetImage(currentAsset.id, f).then((updated) => {
                toast.success('图片已上传（草稿状态）');
                void loadImages();
                onChanged();
                setPreviewTs(Date.now());
                setIdx(0);
                void updated;
              }).catch((err) => toast.error(err instanceof Error ? err.message : '上传失败'));
            }
            e.target.value = '';
          }}
        />
      </div>

      {/* ===== 右侧：提示词 + 模型 + 任务提交 + 比例 ===== */}
      {/* [v74] lg:h-[360px] 与预览区等高，展开/收起时右侧栏高度稳定
          [v75] 道具/场地资产：与预览区同步压缩为 lg:h-[280px]（人物保持 360px） */}
      <aside className={cn(
        'w-full shrink-0 space-y-3 rounded-xl border border-border bg-card p-3 lg:w-80 lg:overflow-y-auto',
        'lg:h-[360px]'
      )}>
        <div className="flex items-center gap-2">
          <Button
            type="button" size="sm" variant={extracting ? "default" : "outline"}
            onClick={() => void extractPrompt()} disabled={extracting}
          >
            {extracting ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 mr-1.5" />}
            提示词提取
          </Button>
          <Button
            type="button" size="sm" variant={editing ? 'default' : 'outline'}
            onClick={() => { if (!editing) { setSavedPrompt(promptText); setEditing(true); } }}
          >
            编辑
          </Button>
          <span className="text-[10px] text-muted-foreground">
            {editing ? '编辑中' : cur ? `第 ${idx + 1}/${images.length} 张` : '当前主图'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Select value={model} onValueChange={setModel}>
            <SelectTrigger className="h-8 min-w-0 flex-1 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {/* [v73o] 图像模型去掉「默认模型」，默认选中列表第一个 */}
              {models.map((m) => (
                <SelectItem key={m.code} value={m.code}>
                  <span className="flex items-center gap-1.5">
                    <span className="truncate">{m.name}</span>
                    {m.simulated && <Badge variant="outline" className="h-4 px-1 text-[10px] border-warning/50 text-warning shrink-0">演示</Badge>}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {/* [v76t] 不再做前置条件限制、不置灰（用户要求）
             [v80l] 右栏提交 → 用右栏提示词框（promptText） */}
          <Button
            type="button" size="sm" className="shrink-0"
            onClick={() => void generate('prompt')}
            disabled={generating}
            data-testid="studio-submit"
          >
            {generating ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5 mr-1.5" />}
            任务提交
            {/* [v258] 出图固定 200/张（points_transactions 828 笔全是 200，不受比例/分辨率影响） */}
            {!generating && <CostTag credits={CREDIT_UNIT.asset} suffix="/张" />}
          </Button>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            {/* [v76u] 提示词标签统一为「提示词」：不再拼接「（年龄：中年）」（用户明确不要加这些文字） */}
            <Label className="text-xs">提示词</Label>
            {/* [v73m] 编辑模式出现保存 / 取消 */}
            {editing && (
              <div className="flex gap-1.5">
                <Button type="button" size="sm" className="h-7 px-2.5 text-xs" onClick={() => void savePrompt()} disabled={savingPrompt}>
                  {savingPrompt ? <Loader2 className="h-3 w-3 mr-1 animate-spin" /> : <CheckCircle2 className="h-3 w-3 mr-1" />}
                  保存
                </Button>
                <Button type="button" size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={cancelEdit}>
                  取消
                </Button>
              </div>
            )}
          </div>
          <Textarea
            rows={8}
            /* [v76u] 提示词框**点击即进入编辑态**（不再需要先点「编辑」按钮）
               [v76w] 用户最终定稿：**不做自动保存** —— 失焦不保存、不退出编辑态，
               改了之后点右侧「保存」才写库，「取消」则还原。 */
            className={cn('text-xs', editing ? 'border-primary/50 bg-background' : 'cursor-text')}
            value={promptText}
            data-testid="studio-prompt-input"
            onFocus={() => { if (!editing) { setSavedPrompt(promptText); setEditing(true); } }}
            onChange={(e) => setPromptText(e.target.value)}
            placeholder={''}
          />
          {/* [v76e] 场地/道具不显示「提交时将…」提示；[v76u] 角色资产也不再显示年龄相关文字；
             [v76w] 编辑态不再显示「点击提示框以外会自动保存」这类小字 */}
          {(() => {
            const hint = editing
              ? ''
              : (!isRefGridKind(currentAsset.kind) && allRefs.length > 0)
                ? `提交时将带 ${allRefs.length} 张参考图`
                : '';
            /* [v224] 「不许携带道具」勾选 → 把会附加的约束句亮出来（所见即所得，不是隐形拼接） */
            const noPropsOn = noProps && !isRefGridKind(currentAsset.kind);
            if (!hint && !noPropsOn) return null;
            return (
              <div className="space-y-0.5">
                {hint ? <p className="text-[10px] text-muted-foreground">{hint}</p> : null}
                {noPropsOn && (
                  <p className="text-[10px] text-muted-foreground" data-testid="no-props-hint">
                    提交时附加：{NO_PROPS_CLAUSE}
                  </p>
                )}
              </div>
            );
          })()}
        </div>

        <div className="space-y-1.5">
          <Label className="text-xs">画面比例</Label>
          <div className="flex flex-wrap gap-1.5">
            {RATIOS.map((r) => (
              <Button
                key={r} type="button" size="sm" variant={ratio === r ? 'default' : 'outline'}
                className="h-7 px-2 text-xs" onClick={() => setRatio(r)}
              >
                {r}
              </Button>
            ))}
          </div>
        </div>
      </aside>
      </div>{/* [v73n] 结束 预览区+提示词 左右两栏包裹 */}

      {/* ===== 主造型参考生图区（[v75] 道具/场地资产 → 参考生图 + 参考数量 + 九宫格） ===== */}
      <div className="shrink-0 rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
          <span className="text-sm font-semibold">{isRefGridKind(currentAsset.kind) ? '参考生图' : '主造型参考生图'}</span>
          {isRefGridKind(currentAsset.kind) ? (
            /* [v75] 道具/场地资产：参考数量下拉 1-9（替代「不许携带道具」） */
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">参考数量</span>
              <Select value={String(refCount)} onValueChange={(v) => setRefCount(Number(v))}>
                <SelectTrigger className="h-8 w-20 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Array.from({ length: 9 }, (_, i) => i + 1).map((n) => (
                    <SelectItem key={n} value={String(n)}>{n}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
              <Checkbox checked={noProps} onCheckedChange={(v) => setNoProps(v === true)} />
              不许携带道具 / 物品
            </label>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {isRefGridKind(currentAsset.kind) ? (
              /* [v223] 只有道具/场地才在下方保留「模型 + 任务提交」：它们的下方提示词（refPrompt）与右栏
                 是两个不同入口，语义不同。角色/造型下方提示词与右栏是同一个（都走右栏 promptText），
                 再放一套按钮只会让用户误以为「两个提交不一样」，且两套模型下拉容易选错 —— 已合并到右栏。 */
              <>
                <Select value={model} onValueChange={setModel}>
                  <SelectTrigger className="h-8 w-40 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {/* [v73o] 图像模型去掉「默认模型」，默认选中列表第一个 */}
                    {models.map((m) => (
                      <SelectItem key={m.code} value={m.code}>{m.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button" size="sm"
                  onClick={() => void generate('ref')}
                  disabled={generating}
                  data-testid="studio-ref-submit"
                >
                  <Wand2 className="h-3.5 w-3.5 mr-1.5" />任务提交
                  {/* [v258] 道具/场地按「参考数量」出 N 张 → 总价 = N × 200，可精确算 */}
                  {!generating && (
                    <CostTag
                      credits={refCount * CREDIT_UNIT.asset}
                      suffix={`/${refCount}张`}
                      hint={`参考数量 ${refCount} 张 × 200 积分/张 = ${refCount * CREDIT_UNIT.asset} 积分`}
                    />
                  )}
                </Button>
              </>
            ) : (
              <span data-testid="ref-submit-hint" className="text-[11px] text-muted-foreground">
                参考图 + 提示词都随上方「任务提交」一起提交
              </span>
            )}
            {/* [v227] 造型反推：仅人物资产，位置按用户要求放在「收起」左边。
                [v228] 改成「真生成」：选一个造型 → 模型看图反推出 服饰/发型/鞋子 三张透明底单品图。
                [v230] 改为**异步任务**：点击后毫秒级提交，三类**并行**出图，进度与子任务在右侧任务列表；
                       按钮只在提交那一瞬间显示「提交中…」，不再等 3~5 分钟。
                title 里写明消耗，避免用户以为免费。 */}
            {currentAsset.kind === '人物' && (
              <Button
                type="button" size="sm" variant="outline"
                className="h-8"
                onClick={() => setReverseSrcOpen(true)}
                disabled={generating || reversing}
                title="上传一张图或从资产库选造型，让模型反推出它的服饰/发型/鞋子（每类扣一次出图积分）；进度见右侧任务列表"
                aria-label="造型反推"
                data-testid="studio-reverse-look"
              >
                {reversing
                  ? <><Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />提交中…</>
                  : <><Shirt className="h-3.5 w-3.5 mr-1.5" />造型反推</>}
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" onClick={() => setRefCollapsed((v) => !v)}>
              {refCollapsed ? <ChevronUp className="h-3.5 w-3.5 mr-1" /> : <ChevronDown className="h-3.5 w-3.5 mr-1" />}
              {refCollapsed ? '展开' : '收起'}
            </Button>
          </div>
        </div>

        {!refCollapsed && (
          <div className="space-y-3 p-3">
            {isRefGridKind(currentAsset.kind) ? (
              /* ===== [v75] 道具/场地资产九宫格：参考数量 N → N 个待上传位（椭圆圆角），右侧固定提示词 ===== */
              <div className="flex flex-col gap-4 lg:flex-row">
                {/* [v76c] 左侧：九宫格上传区
                   列数随数量：1→1列 / 2→2列 / 3→3列 / 4→2列(2x2) / ≥5→3列（常态与角色一致）
                   参考数量<5 时放大白框、均匀铺满左侧区域（grid 容器放宽上限）；≥5 回到 3 列固定上限
                   每个格子下方常态显示「参考图 N」文字标签 */}
                <div
                  id="studio-refs"
                  className={cn(
                    'grid w-full content-start gap-3 lg:shrink-0',
                    refCount === 1 ? 'grid-cols-1' : refCount === 2 ? 'grid-cols-2' : refCount === 3 ? 'grid-cols-3' : refCount === 4 ? 'grid-cols-2' : 'grid-cols-3',
                    /* [v76c] 固定最大高度≈9 图高度（约 320px），单图不再被放成 560 巨框 */
                    'max-w-[320px] max-h-[340px]'
                  )}
                >
                  {Array.from({ length: refCount }, (_, i) => {
                    const url = propRefs[i];
                    const busy = uploadingRef === (i as unknown as RefBlock);
                    return (
                      <div key={i} className="group relative">
                        {url ? (
                          <div className="relative aspect-square overflow-hidden rounded-xl border border-border bg-card shadow-sm">
                            <img src={url} alt={`参考图 ${i + 1}`} className="h-full w-full object-cover" />
                            {/* [v76c] 名称居中显示 */}
                            <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                              <span className="rounded-md bg-black/55 px-2 py-1 text-[11px] font-medium leading-none text-white">参考图 {i + 1}</span>
                            </span>
                          </div>
                        ) : (
                          <div className="flex aspect-square w-full items-center justify-center rounded-xl border border-border bg-card text-muted-foreground/70 shadow-sm">
                            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <span className="text-[12px] font-medium">参考图 {i + 1}</span>}
                          </div>
                        )}
                        {/* [v76d] 悬停操作浮层：场地/角色/道具选择（从已有资产主图选）+ 上传 + 删除（对齐用户截图） */}
                        <div className="absolute inset-0 z-20 hidden grid-cols-2 content-center gap-1 rounded-xl bg-zinc-900/85 p-1.5 backdrop-blur group-hover:grid">
                          <SlotAction icon={MapPin} label="场地选择" onClick={() => openSlotPicker(i, '场地')} />
                          <SlotAction icon={Upload} label="上传" onClick={() => document.getElementById(`prop-ref-upload-${i}`)?.click()} />
                          <SlotAction icon={User} label="角色选择" onClick={() => openSlotPicker(i, '人物')} />
                          {url && <SlotAction icon={Trash2} label="删除" onClick={() => clearSlot(i)} />}
                          <SlotAction icon={Box} label="道具选择" onClick={() => openSlotPicker(i, '道具')} />
                        </div>
                        <input
                          id={`prop-ref-upload-${i}`}
                          type="file"
                          accept=".jpg,.jpeg,.png,.webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void uploadPropRef(i, f);
                            e.target.value = '';
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
                {/* [v76d] 右侧：可编辑提示词（flex-1 撑满到最右边，仅留板块 p-3 边距；高度随九宫格行数撑满） */}
                <div className="flex min-w-0 flex-1 flex-col">
                  <Textarea
                    rows={9}
                    className="min-h-0 flex-1 resize-none text-xs leading-relaxed"
                    value={refPrompt}
                    data-testid="studio-ref-prompt-input"
                    onChange={(e) => setRefPrompt(e.target.value)}
                    /* [v76w] 按用户最终口径：不做失焦自动保存（v76u 加过的 onBlur 已移除） */
                    placeholder="参考生图提示词，可自由编辑后提交"
                  />
                </div>
              </div>
            ) : (
              /* ===== 四大参考图块（人物 / 服饰 / 发型 / 鞋子） ===== */
              <div id="studio-refs" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {/* [v223] 说明「参考图序号 = 提交顺序」：多张参考图若不在提示词里点名，模型只能猜哪张是发型/鞋子 */}
                <p className="col-span-full -mb-1 text-[11px] leading-relaxed text-muted-foreground" data-testid="ref-order-hint">
                  参考图按 <span className="text-foreground">人物 → 服饰 → 发型 → 鞋子 → 资产组合</span> 的顺序编号（图角数字）提交；
                  多部位一起上传时，请在提示词里点名，例如「第 2 张是发型参考，第 3 张是鞋子参考」。
                </p>
                {REF_BLOCKS.map((block) => {
                  /* [v223] 序号 = 该图在「全部参考图」里的位置，与提交顺序一致
                     （人物 → 服饰 → 发型 → 鞋子 → 资产组合，见 allRefs）。
                     有了序号，用户才能在提示词里写「第 2 张是发型参考」这类指代。 */
                  const before = REF_BLOCKS.slice(0, REF_BLOCKS.indexOf(block)).reduce((n, k) => n + refs[k].length, 0);
                  return (
                  <div key={block} data-testid={`studio-ref-block-${block}`} className="space-y-2 rounded-lg border border-border p-2">
                    <div className="flex items-center justify-between gap-1">
                      <p className="text-xs font-medium">{block}参考图</p>
                      <div className="flex items-center gap-1">
                        {refs[block].length > 0 && (
                          <span className="text-[10px] text-muted-foreground">{refs[block].length}</span>
                        )}
                        {/* [v224] 人物参考图可「从本项目选造型」：与视频制作页同一套三级树选择器
                            （角色 → 年龄段 → 造型，取已批准图）。道具/场地走九宫格，不给这个入口。 */}
                        {block === '人物' && (
                          <button
                            type="button"
                            data-testid="ref-pick-person"
                            title="从本项目选择角色造型"
                            aria-label="从本项目选择角色造型"
                            onClick={() => setPersonPickOpen(true)}
                            className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            <User className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {refs[block].map((u, i) => {
                        const no = before + i + 1;
                        return (
                        <span key={u} className="relative h-16 w-16 overflow-hidden rounded border border-border bg-muted/40">
                          {/* [v223] 点击缩略图 → 放大查看（原实现只有 48px 缩略图、且 object-cover 会裁掉画面） */}
                          <button
                            type="button"
                            onClick={() => setZoomRef({ url: u, label: `${block}参考图 ${no}` })}
                            className="block h-full w-full cursor-zoom-in"
                            data-testid={`studio-ref-zoom-${block}-${i}`}
                            title={`放大查看 ${block}参考图 ${no}`}
                            aria-label={`放大查看${block}参考图${no}`}
                          >
                            {/* [v223] object-contain：整张图完整可见（原来 object-cover 显示不全） */}
                            <img src={u} alt="" data-testid={`studio-ref-img-${block}`} className="h-full w-full object-contain" />
                          </button>
                          {/* [v223] 序号角标：= 提交给模型时的参考图序号 */}
                          <span
                            data-testid={`studio-ref-no-${block}-${i}`}
                            className="pointer-events-none absolute bottom-0 left-0 rounded-tr bg-black/70 px-1 text-[9px] leading-4 text-white"
                          >
                            {no}
                          </span>
                          <button
                            type="button"
                            className="absolute right-0 top-0 rounded-bl bg-black/70 p-0.5 text-white"
                            onClick={() => setRefs((prev) => ({ ...prev, [block]: prev[block].filter((x) => x !== u) }))}
                            aria-label={`移除${block}参考图`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                        );
                      })}
                      <button
                        type="button"
                        className="flex h-16 w-16 items-center justify-center rounded border border-dashed border-border text-muted-foreground transition-colors hover:bg-muted"
                        onClick={() => document.getElementById(`ref-upload-${block}`)?.click()}
                        disabled={uploadingRef === block}
                        aria-label={`上传${block}参考图`}
                      >
                        {uploadingRef === block ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                      </button>
                      <input
                        id={`ref-upload-${block}`}
                        type="file"
                        accept=".jpg,.jpeg,.png,.webp"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) void uploadRef(block, f);
                          e.target.value = '';
                        }}
                      />
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ===== 资产组合（独立板块：与主造型参考生图同款风格，选择已有资产作为生成参考，可多选） ===== */}
      <div id="studio-combo" className="shrink-0 rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
          <span className="text-sm font-semibold">资产组合</span>
          <span className="text-[10px] text-muted-foreground">选择资产作为生成参考（可多选）</span>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {!comboCollapsed && (
              <>
                <Button
                  type="button" size="sm" variant="outline"
                  className="h-8"
                  onClick={() => setComboPickerOpen(true)}
                  aria-label="打开资产选择"
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />选择资产
                </Button>
                {/* [v227] 资产组合「任务提交」：把已选资产的图拼成一张新图并写入生成记录。
                    纯拼接，不调模型不扣积分；少于 2 个有图的资产时禁用（拼 1 张等于原图，没意义）。 */}
                <Button
                  type="button" size="sm"
                  className="h-8"
                  onClick={() => void composeSelected()}
                  disabled={composing || comboAssets.filter((a) => !!a.imageUrl).length < 2}
                  title="把已选资产图片拼接成一张新图，写入生成记录"
                  aria-label="资产组合任务提交"
                  data-testid="studio-combo-submit"
                >
                  {composing
                    ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />
                    : <Layers className="h-3.5 w-3.5 mr-1" />}
                  任务提交
                </Button>
              </>
            )}
            <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => setComboCollapsed((v) => !v)}>
              {comboCollapsed ? <ChevronUp className="h-3.5 w-3.5 mr-1" /> : <ChevronDown className="h-3.5 w-3.5 mr-1" />}
              {comboCollapsed ? '展开' : '收起'}
            </Button>
          </div>
        </div>

        {!comboCollapsed && (
          <div className="space-y-2 p-3">
            {comboAssets.length === 0 ? (
              <p className="text-[10px] text-muted-foreground">暂未选择资产</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {comboAssets.map((a) => (
                  <div key={a.id} className="group relative flex items-center gap-2 rounded border border-border p-1 pr-2 hover:bg-muted/40">
                    {a.imageUrl ? (
                      <img src={a.imageUrl} alt="" className="h-8 w-8 rounded object-cover" />
                    ) : (
                      <span className="flex h-8 w-8 items-center justify-center rounded bg-muted text-[10px] text-muted-foreground">无图</span>
                    )}
                    <span className="max-w-24 truncate text-xs">{a.name}</span>
                    <Badge variant="outline" className="text-[10px]">{a.kind}</Badge>
                    <button
                      type="button" onClick={() => setComboIds((prev) => prev.filter((x) => x !== a.id))}
                      className="text-muted-foreground hover:text-destructive" aria-label={`移除 ${a.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      </>
      )}

      {/* [v74] 资产选择弹窗：图片网格多选（排除当前资产与已选资产） */}
      <Dialog open={comboPickerOpen} onOpenChange={setComboPickerOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>选择资产作为参考</DialogTitle>
            <DialogDescription>点击图片可多选，已选资产用于本次生成参考。</DialogDescription>
          </DialogHeader>
          {assets.filter((a) => a.id !== currentAsset.id).length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">暂无其他可选资产</p>
          ) : (
            <div className="grid max-h-[50vh] grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3 md:grid-cols-4">
              {assets.filter((a) => a.id !== currentAsset.id).map((a) => {
                const picked = comboIds.includes(a.id);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => setComboIds((prev) => (picked ? prev.filter((x) => x !== a.id) : [...prev, a.id]))}
                    className={cn(
                      'group relative overflow-hidden rounded-lg border-2 transition-colors',
                      picked ? 'border-primary' : 'border-border hover:border-primary/50'
                    )}
                    aria-pressed={picked}
                    aria-label={`${picked ? '取消选择' : '选择'}资产 ${a.name}`}
                  >
                    {a.imageUrl ? (
                      <img src={a.imageUrl} alt={a.name} className="aspect-4/3 w-full object-cover" />
                    ) : (
                      <span className="flex aspect-4/3 w-full items-center justify-center bg-muted text-[10px] text-muted-foreground">无图</span>
                    )}
                    <span className="absolute left-1 top-1 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-white">{a.kind}</span>
                    {picked && (
                      <span className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      </span>
                    )}
                    <span className="absolute bottom-0 left-0 right-0 truncate bg-gradient-to-t from-black/70 to-transparent px-1.5 pb-1 pt-3 text-left text-[11px] text-white">
                      {a.name}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setComboPickerOpen(false)}>取消</Button>
            <Button onClick={() => setComboPickerOpen(false)}>确定（已选 {comboIds.length} 项）</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* [v76d] 参考图槽位资产选择弹窗：从已有 场地/角色/道具 资产中选 1 张主图填入该槽位（对齐用户截图） */}
      <Dialog open={!!slotPicker} onOpenChange={(o) => { if (!o) setSlotPicker(null); }}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <div className="flex flex-wrap items-center gap-2">
              <DialogTitle className="text-sm font-semibold">
                为「{currentAsset.name}」选择 1 个合适{slotKindLabel}（已有主机位图）。
              </DialogTitle>
              <div className="ml-auto flex items-center gap-2">
                <input
                  value={slotSearch}
                  onChange={(e) => setSlotSearch(e.target.value)}
                  placeholder={`搜索${slotKindLabel}名称`}
                  className="h-8 w-40 rounded-md border border-border bg-background px-2 text-xs outline-none focus:ring-1 focus:ring-ring"
                />
                <span className="text-xs text-muted-foreground">已选 {slotPickerSel ? 1 : 0}/1</span>
                <Button type="button" variant="outline" size="sm" onClick={() => setSlotPicker(null)}>取消</Button>
                <Button type="button" size="sm" disabled={!slotPickerSel} onClick={applySlotPick}>确定</Button>
              </div>
            </div>
            <DialogDescription>选择后该资产主图将填入参考图 {(slotPicker?.slot ?? 0) + 1}，可随时悬停该格更换。</DialogDescription>
          </DialogHeader>
          {/* 快捷标签：候选资产名去重（点击筛选，再点取消） */}
          {slotTagNames.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {slotTagNames.map((n) => (
                <button
                  key={n} type="button"
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-[11px] transition-colors',
                    slotTag === n ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:border-primary/50'
                  )}
                  onClick={() => setSlotTag(slotTag === n ? null : n)}
                >
                  {n}
                </button>
              ))}
            </div>
          )}
          {slotFiltered.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">暂无可选{slotKindLabel}</p>
          ) : (
            <div className="grid max-h-[55vh] grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4 md:grid-cols-6">
              {slotFiltered.map((a) => {
                const picked = slotPickerSel === a.id;
                return (
                  <button
                    key={a.id} type="button"
                    onClick={() => setSlotPickerSel(picked ? null : a.id)}
                    className={cn(
                      'overflow-hidden rounded-lg border-2 bg-card text-left transition-colors',
                      picked ? 'border-primary' : 'border-transparent hover:border-primary/50'
                    )}
                    aria-pressed={picked}
                    aria-label={`${picked ? '取消选择' : '选择'}${slotKindLabel} ${a.name}`}
                  >
                    {a.imageUrl ? (
                      <img src={a.imageUrl} alt={a.name} className="aspect-square w-full object-cover" />
                    ) : (
                      <span className="flex aspect-square w-full items-center justify-center bg-muted">
                        <ImageIcon className="h-5 w-5 text-muted-foreground/50" />
                      </span>
                    )}
                    <span className="block truncate px-1 py-1 text-center text-[11px]">{a.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* [v217] 年龄段音色设置：上传 / 播放测试 / 删除 / 激活开关（音色挂在年龄段资产上） */}
      <Dialog open={!!voiceAge} onOpenChange={(o) => { if (!o) closeVoiceDialog(); }}>
        <DialogContent className="max-w-md" data-testid="voice-dialog">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">
              {voiceAge?.ageName || '年龄'}音色设置
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground" data-testid="voice-status">
              {/* [v236c] 来自系统音色库时显示音色名（而不是从 URL 里猜出来的「青年音色.mp3」那种通用名） */}
              {voiceAge?.voiceUrl
                ? (currentPresetId
                  ? `已设置：${voicePresets.find((p) => p.id === currentPresetId)?.name ?? '系统音色'}（系统音色）`
                  : `已设置：${voiceDisplayName(voiceAge.voiceUrl, voiceAge.ageName)}`)
                : '尚未设置音色'}
            </p>
            {/* [v236c] 系统音色：点开是一个「列表 + 搜索 + 逐条试听」的弹窗（音色多了下拉选不住） */}
            {voicePresets.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs text-muted-foreground">系统音色</p>
                <Button
                  type="button" variant="outline"
                  className="w-full justify-between font-normal"
                  data-testid="voice-preset-open"
                  disabled={voicePresetApplying}
                  onClick={() => { setPresetSearch(''); setPresetPickOpen(true); }}
                >
                  <span className={currentPresetId ? '' : 'text-muted-foreground'}>
                    {voicePresets.find((p) => p.id === currentPresetId)?.name || '从系统音色库选择'}
                  </span>
                  {voicePresetApplying
                    ? <Loader2 className="h-4 w-4 animate-spin opacity-60" />
                    : <ChevronDown className="h-4 w-4 opacity-60" />}
                </Button>
                {!currentPresetId && voiceAge?.voiceUrl && (
                  <p className="text-[11px] text-muted-foreground">当前用的是自己上传的音频</p>
                )}
              </div>
            )}
            <div className="flex items-center gap-2">
              <div className="h-px flex-1 bg-border" />
              <span className="text-[11px] text-muted-foreground">
                {voicePresets.length > 0 ? '或上传自己的音色' : '上传音色'}
              </span>
              <div className="h-px flex-1 bg-border" />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button" variant="outline" size="sm"
                data-testid="voice-upload"
                disabled={voiceUploading}
                onClick={() => voiceInputRef.current?.click()}
              >
                {voiceUploading
                  ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  : <Upload className="mr-1.5 h-4 w-4" />}
                上传音色
              </Button>
              <Button
                type="button" variant="outline" size="sm"
                data-testid="voice-play"
                disabled={!voiceAge?.voiceUrl}
                onClick={toggleVoicePlaying}
              >
                {voicePlaying
                  ? <Pause className="mr-1.5 h-4 w-4" />
                  : <Play className="mr-1.5 h-4 w-4" />}
                播放测试
              </Button>
              <Button
                type="button" variant="outline" size="sm"
                data-testid="voice-delete"
                disabled={!voiceAge?.voiceUrl}
                className="text-destructive hover:text-destructive"
                onClick={() => void removeVoice()}
              >
                <Trash2 className="mr-1.5 h-4 w-4" />
                删除音色
              </Button>
            </div>
            {/* [v236c] 行内错误：本弹窗所有失败都写这里，不弹 toast */}
            {voiceError && (
              <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive" data-testid="voice-error">
                {voiceError}
              </p>
            )}
            {/* [v219c] 音色特征描述：可选，有值才拼进视频提示词（官方：补描述提升音色还原度） */}
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">音色描述（可选，会写进视频提示词）</p>
              <Input
                data-testid="voice-desc"
                value={voiceDescDraft}
                disabled={!voiceAge?.voiceUrl}
                maxLength={60}
                placeholder="如：低厚温润、带细碎颗粒感的中年男声"
                onChange={(e) => setVoiceDescDraft(e.target.value)}
                onBlur={() => void saveVoiceDesc()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
                }}
              />
            </div>
            <div className="flex items-center gap-3 rounded-lg bg-muted/60 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">音色激活</p>
                {/* [v218] 文案改为事实：音色已真正接入 Seedance 视频生成（reference_audio + 提示词指代） */}
                <p className="text-xs text-muted-foreground">激活后，用该年龄段造型生成视频时会参考这段音色配音</p>
              </div>
              <Switch
                data-testid="voice-enabled"
                checked={voiceAge?.voiceEnabled !== false}
                disabled={!voiceAge?.voiceUrl}
                onCheckedChange={(v) => void toggleVoiceEnabled(v)}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              基于视频模型要求，请上传至少 2 秒的音频作为音色参考；超过 5 秒将自动截取前 5 秒。
            </p>
          </div>
          <input
            ref={voiceInputRef}
            type="file"
            accept=".mp3,.wav,.m4a,.aac,.ogg"
            className="hidden"
            data-testid="voice-file-input"
            onChange={(e) => void pickVoiceFile(e)}
          />
          <audio ref={voiceAudioRef} className="hidden" onEnded={() => setVoicePlaying(false)} />
        </DialogContent>
      </Dialog>

      {/* [v236c] 「选择系统音色」弹窗：搜索 + 列表 + 逐条试听。
          点一行就直接套用该音色（不做二次确认），套完自动关闭并回到音色设置弹窗。
          ⚠️ 它从音色弹窗里打开，属于「弹窗套弹窗」：Radix 会把新弹窗叠在上层，
          但关闭时必须显式停掉试听音频，否则会留一条在后台响。 */}
      <Dialog
        open={presetPickOpen}
        onOpenChange={(o) => { if (!o) { stopPresetAudio(); setPresetPickOpen(false); } }}
      >
        <DialogContent className="max-w-md" data-testid="voice-preset-picker">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">选择系统音色</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <Input
              data-testid="voice-preset-search"
              value={presetSearch}
              placeholder="搜索音色名"
              onChange={(e) => setPresetSearch(e.target.value)}
            />
            {filteredVoicePresets.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground" data-testid="voice-preset-empty">
                {voicePresets.length === 0 ? '后台还没有配置系统音色' : `没有匹配「${presetSearch.trim()}」的音色`}
              </p>
            ) : (
              <div className="max-h-[320px] space-y-1 overflow-y-auto pr-1" data-testid="voice-preset-list">
                {filteredVoicePresets.map((p) => (
                  <div
                    key={p.id}
                    data-testid={`voice-preset-row-${p.id}`}
                    className={cn(
                      'flex items-center gap-2 rounded-md border px-2.5 py-2 transition-colors',
                      p.id === currentPresetId ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/60',
                    )}
                  >
                    <button
                      type="button"
                      data-testid={`voice-preset-pick-${p.id}`}
                      disabled={voicePresetApplying}
                      onClick={() => void applyVoicePreset(p.id)}
                      className="min-w-0 flex-1 text-left"
                      title={p.description ? `${p.name}｜${p.description}` : p.name}
                    >
                      <span className="block truncate text-sm">{p.name}</span>
                      {/* [v236c-2] 音色描述：后台维护的一句话，帮用户挑音色（纯展示，不进提示词） */}
                      {p.description && (
                        <span
                          className="block truncate text-[11px] text-muted-foreground"
                          data-testid={`voice-preset-desc-${p.id}`}
                        >
                          {p.description}
                        </span>
                      )}
                    </button>
                    {p.id === currentPresetId && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                    <Button
                      type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0"
                      data-testid={`voice-preset-play-${p.id}`}
                      title={presetPlayingId === p.id ? '停止试听' : '试听'}
                      disabled={!p.audioUrl}
                      onClick={() => togglePresetPlay(p.id, p.audioUrl)}
                    >
                      {presetPlayingId === p.id
                        ? <Pause className="h-3.5 w-3.5" />
                        : <Play className="h-3.5 w-3.5" />}
                    </Button>
                  </div>
                ))}
              </div>
            )}
            {voicePresetApplying && (
              <p className="text-xs text-muted-foreground">
                <Loader2 className="mr-1 inline h-3.5 w-3.5 animate-spin" />正在套用…
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { stopPresetAudio(); setPresetPickOpen(false); }}>取消</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* [v76f] 「+ 年龄」两步弹窗：步骤1 选年龄段（带代码）→ 步骤2 填描述信息 */}
      <Dialog open={ageDialogOpen} onOpenChange={(o) => { if (!o) setAgeDialogOpen(false); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-sm font-semibold">添加年龄分类</DialogTitle>
          </DialogHeader>
          {/* 步骤条：1 —— 2（步骤1高亮圆点 / 完成后打勾 / 步骤2高亮） */}
          <div className="flex items-center gap-2 py-1">
            {ageStep === 1 ? (
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/15 text-sm font-semibold text-primary">1</span>
            ) : (
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground"><Check className="h-4 w-4" /></span>
            )}
            <span className={cn('h-px flex-1', ageStep === 2 ? 'bg-primary/60' : 'bg-border')} />
            <span className={cn(
              'flex h-8 w-8 items-center justify-center rounded-full border text-sm font-semibold',
              ageStep === 2 ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground',
            )}
            >2</span>
          </div>
          {ageStep === 1 ? (
            <>
              <div className="space-y-1.5">
                <p className="text-xs font-medium">年龄段 <span className="text-destructive">*</span></p>
                <p className="text-xs text-muted-foreground">角色：{asset.name}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  {AGE_PRESETS.map((p) => {
                    /* [v206] 已经有过的年龄段置灰、不可点（不会再新建一份） */
                    const taken = existingAgeCodes.has(p.code);
                    return (
                      <button
                        key={p.code} type="button"
                        disabled={taken}
                        data-testid={`age-preset-${p.code}`}
                        data-taken={taken ? '1' : '0'}
                        title={taken ? '该年龄段已存在' : undefined}
                        onClick={() => { if (!taken) setAgePick(p); }}
                        className={cn(
                          'rounded-full border px-4 py-1.5 text-xs transition-colors',
                          taken
                            ? 'cursor-not-allowed border-border bg-muted text-muted-foreground/50'
                            : agePick?.code === p.code
                              ? 'border-primary bg-primary/10 text-primary'
                              : 'border-border text-foreground hover:border-primary/50',
                        )}
                      >
                        {p.name}({p.code})
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="flex justify-end pt-1">
                <Button type="button" size="sm" disabled={!agePick} onClick={() => setAgeStep(2)}>下一步</Button>
              </div>
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <p className="text-xs font-medium">描述信息 <span className="text-destructive">*</span></p>
                <Textarea
                  rows={4}
                  value={ageDesc}
                  onChange={(e) => setAgeDesc(e.target.value)}
                  placeholder="填写该年龄段的角色外观描述"
                />
              </div>
              <div className="flex justify-between pt-1">
                <Button type="button" variant="outline" size="sm" onClick={() => setAgeStep(1)}>上一步</Button>
                <Button type="button" size="sm" onClick={confirmAddAge} disabled={!agePick || generating}>确定添加</Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* [v76i] 「添加造型」弹窗（对齐截图：① + 造型描述* + 角色 · 年龄段 + 确定添加） */}
      <Dialog open={lookDialogOpen} onOpenChange={(o) => { if (!o) setLookDialogOpen(false); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-sm font-semibold">添加造型</DialogTitle>
          </DialogHeader>
          <div className="flex items-center gap-2 py-1">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/15 text-sm font-semibold text-primary">1</span>
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-medium">造型描述 <span className="text-destructive">*</span></p>
            <p className="text-xs text-muted-foreground">
              角色：{rootAsset.name} · 年龄段：{curAgeName}{curAgeCode ? `(${curAgeCode})` : ''}
            </p>
            <Textarea
              rows={5}
              value={lookDesc}
              onChange={(e) => setLookDesc(e.target.value)}
              placeholder="填写该年龄段的造型描述"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setLookDialogOpen(false)}>取消</Button>
            <Button type="button" data-testid="studio-confirm-add-look" onClick={() => void confirmAddLook()} disabled={!lookDesc.trim() || generating}>
              {generating ? '添加中…' : '确定添加'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* [v76k] 删除确认弹窗（年龄 / 造型 共用，系统内 Dialog，替换 window.confirm） */}
      <Dialog open={!!deleteTarget} onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-sm font-semibold">
              {deleteTarget?.type === 'age' ? '确认删除年龄' : '确认删除造型'}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {deleteTarget?.type === 'age'
                ? `确定删除年龄「${deleteTarget?.asset.ageName || deleteTarget?.asset.name || '年龄'}」吗？该年龄下的所有造型也会一并删除，删除后不可恢复。`
                : `确定删除造型「${lookLabel(deleteTarget?.asset ?? null)}」吗？删除后不可恢复。`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleteTarget(null)}>取消</Button>
            <Button type="button" variant="destructive" data-testid="studio-confirm-delete" disabled={deletingLook} onClick={() => void confirmDelete()}>
              {deletingLook ? '删除中…' : '确定删除'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* [v223] 参考图点击放大：大图按原始比例完整显示（object-contain，不裁切、不拉伸） */}
      <Dialog open={!!zoomRef} onOpenChange={(o) => { if (!o) setZoomRef(null); }}>
        <DialogContent className="max-w-[min(94vw,56rem)] p-3" data-testid="studio-ref-zoom-dialog">
          <DialogHeader className="pb-2">
            <DialogTitle className="text-sm">{zoomRef?.label || '参考图'}</DialogTitle>
          </DialogHeader>
          {zoomRef && (
            <div className="flex max-h-[80vh] items-center justify-center overflow-hidden rounded bg-black/60">
              <img src={zoomRef.url} alt={zoomRef.label} className="max-h-[80vh] max-w-full object-contain" />
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* [v224] 人物参考图「从本项目选造型」：与视频制作页同一套 AssetPickerDialog（角色→年龄段→造型 三级树，
           已批准图优先）。多选，已选的显示为选中态，确认后追加进 refs.人物（按 URL 去重）。 */}
      <AssetPickerDialog
        open={personPickOpen}
        onOpenChange={setPersonPickOpen}
        kind="人物"
        multiple
        projectId={pickProjectId}
        title="选择角色造型（作为人物参考图）"
        selectedUrls={refs['人物']}
        onConfirm={(picked) => {
          const urls = picked.map((a) => a.imageUrl).filter((u): u is string => !!u);
          if (urls.length) {
            setRefs((prev) => {
              const next = [...prev['人物']];
              let added = 0;
              for (const u of urls) {
                if (!next.includes(u)) { next.push(u); added++; }
              }
              /* 不动已有项，只是把新选的加到尾部（尾部序号 = 后面才提交的参考图序号） */
              return added ? { ...prev, 人物: next } : prev;
            });
          }
          setPersonPickOpen(false);
        }}
      />

      {/* [v227] 造型反推：单选一个造型（角色→年龄段→造型 三级树，与视频制作同一套）。
           [v228] 确认后调模型**看图反推**出服饰/发型/鞋子三张透明底单品图，填入下方参考图块。
           [v230] 提交是毫秒级的（异步任务 + 三类并行），弹窗立刻关、进度去右侧任务列表看；
                  「提交中…」只覆盖那一个 HTTP 往返。 */}
      <AssetPickerDialog
        open={reverseLookOpen}
        onOpenChange={setReverseLookOpen}
        kind="人物"
        multiple={false}
        projectId={pickProjectId}
        title="选择要反推的造型"
        /* [v227] 反推不是「引用资产做生成参考」，别给源造型写引用记录（否则白刷引用数） */
        recordReference={false}
        onConfirm={(picked) => {
          setReverseLookOpen(false);
          void runReverseLook(picked);
        }}
      />

      {/* [v232] 造型反推 · 来源选择：**上传一张图**（默认，用户要求「这里也可以上传图片」）
          或「从资产库选造型」（转原三级树选择器）。
          为什么不是两个并排按钮：一个功能两个入口按钮会让「反推」这件事看起来是两件事；
          弹窗里二选一，用户点一次就知道还有另一种来源。 */}
      <Dialog
        open={reverseSrcOpen}
        onOpenChange={(o) => {
          setReverseSrcOpen(o);
          if (!o) pickReverseFile(null);
        }}
      >
        <DialogContent className="max-w-md" data-testid="reverse-src-dialog">
          <DialogHeader>
            <DialogTitle className="text-sm">造型反推</DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              上传一张造型图（或从资产库挑一个造型），模型照着它反推出服饰 / 发型 / 鞋子三张透明底单品图，
              写回本资产参考图。每类扣一次出图积分，三类并行，进度见右侧任务列表。
            </DialogDescription>
          </DialogHeader>

          <input
            ref={reverseFileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            data-testid="reverse-file-input"
            onChange={(e) => pickReverseFile(e.target.files?.[0] ?? null)}
          />

          {reversePreview ? (
            <div className="flex items-center gap-3">
              <img
                src={reversePreview}
                alt="待反推的造型图"
                className="h-28 w-24 shrink-0 rounded-md border border-border object-cover"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs text-foreground">{reverseFile?.name || '已选择图片'}</p>
                <div className="mt-2 flex gap-2">
                  <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => reverseFileRef.current?.click()}>
                    换一张
                  </Button>
                  <Button type="button" size="sm" variant="ghost" className="h-7 text-xs text-muted-foreground" onClick={() => pickReverseFile(null)}>
                    移除
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            <button
              type="button"
              data-testid="reverse-upload-drop"
              onClick={() => reverseFileRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                pickReverseFile(e.dataTransfer.files?.[0] ?? null);
              }}
              className="flex h-36 w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
            >
              <Upload className="h-5 w-5" />
              <span className="text-xs">点击或拖拽上传造型图（jpg / png / webp，≤10MB）</span>
            </button>
          )}

          <div className="flex items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 px-2 text-xs"
              onClick={() => {
                setReverseSrcOpen(false);
                pickReverseFile(null);
                setReverseLookOpen(true);
              }}
            >
              <User className="mr-1.5 h-3.5 w-3.5" />
              从资产库选造型
            </Button>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => setReverseSrcOpen(false)}>
                取消
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-8"
                disabled={!reverseFile || reversing}
                onClick={() => void runReverseLookUpload()}
                data-testid="reverse-upload-submit"
              >
                {reversing
                  ? <><Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />提交中…</>
                  : '开始反推'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

    </div>
  );
};

/** [v73m] 下载当前预览图（blob 优先，跨域退回新窗口） */
/* [v203] 主造型统一口径（造型行最左／进工作台默认选中／年龄视图预览兜底／生成写入口 共用一份）：
   ① 名称或描述就是「主造型」的（建年龄时自动创建的那个槽位，最左那格）→ 优先
   ② 已批准且有图 → ③ 任意有图 → ④ 首个造型 → ⑤ 没有任何造型则返回 null */
/** [v210] assets.ref_images → 参考图配置（后端返回 object；容错历史字符串）；缺省字段交给调用方兜底 */
function parseRefConfig(raw: unknown): { 人物?: string[]; 服饰?: string[]; 发型?: string[]; 鞋子?: string[]; prop?: string[]; refCount?: number } {
  if (!raw) return {};
  let v: unknown = raw;
  if (typeof raw === 'string') {
    try { v = JSON.parse(raw); } catch { return {}; }
  }
  if (!v || typeof v !== 'object') return {};
  const o = v as Record<string, unknown>;
  const arr = (k: string): string[] | undefined =>
    Array.isArray(o[k]) ? (o[k] as unknown[]).filter((x): x is string => typeof x === 'string') : undefined;
  const out: { 人物?: string[]; 服饰?: string[]; 发型?: string[]; 鞋子?: string[]; prop?: string[]; refCount?: number } = {};
  for (const b of ['人物', '服饰', '发型', '鞋子'] as const) {
    const a = arr(b);
    if (a) out[b] = a;
  }
  const p = arr('prop');
  if (p) out.prop = p;
  if (typeof o.refCount === 'number') out.refCount = o.refCount;
  return out;
}

function pickMainLook(list: Asset[]): Asset | null {
  if (!list.length) return null;
  return list.find((l) => (l.name || '').trim() === '主造型' || (l.description || '').trim() === '主造型')
    ?? list.find((l) => l.reviewStatus === 'approved' && l.imageUrl)
    ?? list.find((l) => l.imageUrl)
    ?? list[0]
    ?? null;
}

async function downloadCurrent(url: string, name: string) {
  if (!url) return;
  try {
    const res = await fetch(url);
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const el = document.createElement('a');
    el.href = objUrl;
    el.download = `${name || 'asset'}.png`;
    el.click();
    URL.revokeObjectURL(objUrl);
  } catch {
    window.open(url, '_blank', 'noopener');
  }
}
