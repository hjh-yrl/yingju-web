/* 映剧AI 核心类型定义 */

export type Role = 'user' | 'admin' | 'tenant_admin';

export interface User {
  id: string;
  username: string;
  password: string;
  tenantId: string;
  tenantName: string;
  role: Role;
  credits: number;
  createdAt: string;
  nickname?: string;
  memberLevel?: string;
  status?: string;
  /* [v292] 个人信息页展示/编辑用；历史账号可能都没有 */
  phone?: string;
  email?: string;
  emailVerified?: boolean;
}

export type TenantStatus = 'enabled' | 'disabled';

export interface Tenant {
  id: string;
  name: string;
  status: TenantStatus;
  quota: number;
  usedQuota: number;
  userCount: number;
  projectCount: number;
  createdAt: string;
  permissions: string[];
  tenantAdminPhone?: string;
  tenantAdminName?: string;
}

export type ProjectType = '短剧' | '漫剧';
export type ProjectStatus = 'draft' | 'producing' | 'completed';

export type WorkflowNodeId =
  | 'script'
  | 'assets'
  | 'storyboard'
  | 'image'
  | 'video'
  | 'voice'
  | 'subtitle'
  | 'export';

export interface WorkflowNode {
  id: WorkflowNodeId;
  name: string;
  modelType: 'llm' | 'image' | 'video' | 'audio' | 'compound';
  icon: string;
}

export interface ScriptScene {
  id: string;
  scene: string;
  location: string;
  characters: string[];
  content: string;
}

export interface ProjectScript {
  title: string;
  logline: string;
  scenes: ScriptScene[];
  /* [v69] 角色描述维护（角色名 → 描述/AI 提示词），由角色信息 tab 编辑保存 */
  characterDescriptions?: Record<string, string>;
  /* [v185] 角色定位（角色名 → 男主角 / 女主角 / 男配 / 女配）。
     由剧本生成第 6 步「角色描绘」按剧本设定自动写入，角色信息 tab 用它渲染标签并给主角置顶。 */
  characterRoles?: Record<string, string>;
  /* [v185] Step0 脑洞重构结论文本（选定走向 + 备选走向 + 主题内核 + 主角欲望/恐惧）。
     与 projects.logline/background 的「用户原话」部分分离存储 —— 前端在项目信息输入框
     下方以只读区展示它，用户编辑框里永远只有自己写的内容。 */
  brainstorm?: string;
  /* [v184] Step1 故事大纲（纯文本），同样只读展示 */
  outline?: string;
}

export type AssetKind = '场地' | '人物' | '道具';

export interface Asset {
  id: string;
  kind: AssetKind;
  name: string;
  /* [v79] 资产英文名（生成提示词名称文字用） */
  nameEn?: string;
  description: string;
  imageUrl: string;
  status: 'pending' | 'done' | 'failed';
  tags?: string[];
  visibility?: 'private' | 'public';
  publicStatus?: 'private' | 'pending' | 'approved' | 'rejected';
  rejectReason?: string;
  projectId?: string;
  userId?: string;
  createdAt?: string;
  /* [v73] 审核状态：draft 草稿（默认）/ approved 已批准 / rejected 已拒绝 */
  reviewStatus?: AssetReviewStatus;
  /* [v76g] 角色年龄变体：父角色资产 id（根角色为 null）/ 年龄代码 / 年龄名称 */
  roleId?: string;
  ageCode?: string;
  ageName?: string;
  /* [v80h] 剧本角色信息描述（script.content.characterDescriptions[资产名]），卡片展示用 */
  scriptDescription?: string;
  /* [B6-需求3] 火山虚拟人像库素材 ID：非空表示该角色图已同步到火山 */
  volcAssetId?: string;
  /* [v210] 参考图配置（持久化）：四大参考图 + 道具九宫格，刷新/重进工作台后回显 */
  refImages?: AssetRefConfig | null;
  /* [v217] 年龄段音色：参考音频 URL（未上传为 null）+ 激活开关 */
  voiceUrl?: string | null;
  voiceEnabled?: boolean;
  /* [v219c] 音色特征描述（如「低厚温润的中年男声」）：有值时拼进视频提示词，提升音色还原度 */
  voiceDesc?: string | null;
}

/* [v210] 资产参考图配置（存 assets.ref_images） */
export interface AssetRefConfig {
  人物?: string[];
  服饰?: string[];
  发型?: string[];
  鞋子?: string[];
  /* 道具/场地：九宫格参考图 + 参考数量 */
  prop?: string[];
  refCount?: number;
}

/* [v73] 资产图片审核状态：[v75] 新增 candidate（候选）—— draft 草稿 / candidate 候选 / approved 定稿 / rejected 淘汰 */
export type AssetReviewStatus = 'draft' | 'candidate' | 'approved' | 'rejected';

/* [v219] 视频制作「添加人物造型」全屏选择器：角色 → 年龄段 → 造型 三级树。
   imageUrl 是后端挑好的**已批准那张图**（没有再回落封面），所以前端不需要再判断审核状态。 */
export interface PersonLook {
  id: string;
  name: string;
  imageUrl: string;
  /* [v227] 该造型自己存的参考图配置（人物/服饰/发型/鞋子）：
     工作台「造型反推」直接拿它把服饰/发型/鞋子填回当前资产，省一次请求 */
  refImages?: AssetRefConfig | null;
}

export interface PersonAge {
  id: string;
  name: string;
  looks: PersonLook[];
}

export interface PersonRole {
  id: string;
  name: string;
  imageUrl: string;
  ages: PersonAge[];
}

/* [v77] 视觉风格：system 系统预设（所有人可见）/ user 用户自建（仅本人可见） */
/* [v280] 风格库分类。顺序即界面 Tab 顺序（全部 → 真人 → 3D → 2D → 自定义）。
   后端只会存这三个值或空串，改动这里必须同步 VisualStyleService.normCategory。 */
export const STYLE_CATEGORIES = ['真人', '3D', '2D'] as const;
export type StyleCategory = (typeof STYLE_CATEGORIES)[number];

export interface VisualStyle {
  id: string;
  scope: 'system' | 'user';
  /* [v280] 风格分类：真人 / 3D / 2D；空串 = 未分类（只出现在「全部」里）。
     后端只允许这三个值，脏值会被归一化成空串。 */
  styleCategory?: StyleCategory | '';
  name: string;
  /* 风格定义：确认风格后拼进资产生成提示词（可为空 = 不强限定画面风格） */
  definition: string;
  imageUrl: string;
  sortNo?: number;
  createdAt?: string;
}

/**
 * [v236c] 系统音色库条目（后台维护，用户端只读）。
 *
 * **一个音色 = 一个名字 + 一段参考音频**。消费端唯一：资产管理 → 角色 → 年龄段 → 音色弹窗里的
 * 「系统音色」列表；选中后前端调 `POST /assets/{id}/voice-preset`，后端把 `audioUrl`
 * 写进该年龄段资产的 `voice_url`，随后作为 Seedance `reference_audio` 交给上游（只给声线，不给台词）。
 *
 * ⚠️ 这里没有 voiceId：那是 TTS 配音（`shots.tts_voice` → MiniMax）那条链的东西，与本功能无关。
 */
export interface VoicePreset {
  id: string;
  /** 音色中文名 */
  name: string;
  /** 音色参考音频 URL —— 这条记录的实质内容 */
  audioUrl: string;
  /**
   * 音色描述（一句话，如「低厚温润的中年男声」）。**只用于展示**（后台列表 + 资产选音色弹窗），
   * 不写进视频提示词 —— 写进提示词的是 `assets.voice_desc`。
   */
  description?: string;
  sortNo?: number;
  status?: 'enabled' | 'disabled';
}

export type VoicePresetSaveBody = Omit<VoicePreset, 'id'>;

/* [v78] 任务提示词模板：admin 后台维护，生成链路按模板渲染（node 节点维度） */
export interface PromptTemplate {
  id: string;
  /* 任务节点: asset_character=角色资产 / asset_location=场地资产 / asset_prop=道具资产 / image=资产生图(兼容) / video=视频生成 / script=剧本生成 / storyboard=分镜生成 / prompt_expand=提示词扩写 / voice=配音
     [v184] 新增剧本五阶段节点: script_brainstorm / script_outline / script_beat_sheet / script_draft / script_polish */
  node: string;
  /* [v79] 用途: generate=生成拼接 / expand=提取输出格式 */
  purpose?: string;
  name: string;
  /* 模板内容（{kind}{name}{enName}{content}{style} 占位符） */
  template: string;
  enabled: number;
  sortNo?: number;
  createdAt?: string;
  updatedAt?: string;
}

/* [v271] skill 库：一个节点可挂多条「内容方法论」，与任务提示词模板（一节点一条）互补。
   模板管「怎么写」（结构/占位符），skill 管「按什么口径写」（词库/轴线/语速/自检）。
   列表接口不返回 body（几十条正文会有几百 KB），编辑时用 adminSkillDetail 取。 */
export interface AiSkill {
  id: string;
  /* 唯一标识，如 clipshot-manju */
  code: string;
  name: string;
  /* 给模型看的一行描述（来自 md 的 frontmatter） */
  description?: string;
  /* 绑定节点，取值同 PROMPT_NODE_OPTIONS */
  node: string;
  version: string;
  /* builtin=内置 / upload=上传 */
  source: string;
  /* 1=启用 0=停用；停用时该节点回退到只用提示词模板 */
  enabled: number;
  /* global=全局 / tenant=租户私有 */
  scope: string;
  tenantId?: string;
  /* 同节点多 skill 的拼接顺序，小的在前 */
  priority?: number;
  /* 正文字数（后端存好，用于 token 预算校验） */
  charCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface SkillVersion {
  id: string;
  version: string;
  name: string;
  note?: string;
  createdAt?: string;
}

export interface SkillDetail {
  skill: AiSkill;
  body: string;
  versions: SkillVersion[];
  boundProjectIds: string[];
}

/* 保存前校验结果：errors 阻塞保存，warnings 只提示 */
export interface SkillValidateResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export interface SkillSaveBody {
  code: string;
  name: string;
  description?: string;
  node: string;
  version?: string;
  /* 省略（undefined）= 本次不涉及，后端保留原值；传 0/1 才改 */
  enabled?: number;
  scope?: string;
  priority?: number;
  /* 🔴 省略 = 不改正文（翻开关这类操作必须省略）；传空串 = 主动清空。
     两者混淆会在翻开关时把整篇 skill 静默删掉。 */
  body?: string;
  note?: string;
}

/* [v184] 剧本生成五阶段工作流的一个阶段（后台「剧本生成流程」页用）。
   能力边界：stageCode 由后端代码分派落库逻辑，**不支持后台新增阶段**；
   能改的是 stageName / sortNo / enabled / modelCode / perEpisode，
   提示词正文不在本对象里 —— 按 promptNode 去任务提示词接口取（同一份提示词只有一处真相）。 */
export interface WorkflowStage {
  id: string;
  /* brainstorm / outline / beat_sheet / draft / polish —— 决定产物写哪张表，不可改 */
  stageCode: string;
  /* 后台显示的步骤名（可改） */
  stageName: string;
  /* 对应提示词节点（可改，但要与占位符契约一致，一般不动） */
  promptNode: string;
  stageDesc?: string;
  sortNo: number;
  /* 1=启用 0=跳过（全部为 0 时整个五阶段自动回退旧的单次调用生成） */
  enabled: number;
  /* 该步指定模型 code；空=跟随 script 节点默认模型 */
  modelCode?: string;
  /* 1=按集循环调用（Step3/Step4）；0=整项目一次 */
  perEpisode: number;
}

/* [v79] 任务节点选项（admin 提示词模板管理用）：资产生图按资产类型拆三类 */
/* [v174-需求9] 新增「任务级提示词」节点 —— 原先这些提示词硬编码在 Java 里、后台改不到，
   现全部可在「任务提示词管理」页编辑。每个 node 一条 generate 模板；
   占位符形如 {script} / {count}，各节点可用占位符见模板正文里出现的那几个。 */
export const PROMPT_NODE_OPTIONS: { value: string; label: string }[] = [
  { value: 'asset_character', label: '角色资产' },
  { value: 'asset_location', label: '场地资产' },
  { value: 'asset_prop', label: '道具资产' },
  /* [v174] 已删除旧「资产生图(旧)」节点（image）—— 三类资产节点是唯一入口，不再做二级回退 */
  { value: 'asset_extract', label: '资产提示词提取' },
  { value: 'script_generate', label: '剧本生成' },
  /* [v184] 剧本五阶段工作流（《爆款短剧 AI 编剧五阶段工作流》接入）——
     五个阶段各自一个提示词节点，后台可分别改正文；顺序/开关/模型在「剧本生成流程」页配置。 */
  { value: 'script_brainstorm', label: 'Step0 脑洞重构' },
  { value: 'script_outline', label: 'Step1 故事大纲' },
  { value: 'script_beat_sheet', label: 'Step2 分集规划' },
  { value: 'script_draft', label: 'Step3 单集初稿' },
  { value: 'script_polish', label: 'Step4 剧本精修' },
  /* [v185] 第 6 步「角色描绘」——提示词节点编号沿用 prompt_templates 既有的 0 起序列
     （Step0…Step4），故这里是 Step5；它在工作流里的顺序是第 6 个（sort_no=6）。 */
  { value: 'script_cast_profile', label: 'Step5 角色描绘' },
  { value: 'script_character', label: '角色小传' },
  { value: 'script_rewrite', label: '剧集重写' },
  { value: 'storyboard', label: '分镜生成' },
  { value: 'lens_generate', label: '分镜镜头生成' },
  { value: 'prompt_expand', label: '提示词提取骨架' },
  { value: 'prompt_optimize', label: '提示词优化' },
  { value: 'style_layer', label: '画面风格层' },
  { value: 'video_reverse', label: '视频拆解理解' },
  /* [v237] 口播视频生成：两档分段各一条独立模板（用户要求「15 秒 / 30 秒要在后台配模板」）。
     为什么两档不合并成一条：`renderCustom` 取的是「该节点首个启用模板」，
     同一节点无法区分档位 —— 合并等于把 15s 与 30s 的差异写死在 Java 里，后台改不了。 */
  { value: 'narration_prompt_15', label: '口播提示词·15 秒' },
  { value: 'narration_prompt_30', label: '口播提示词·30 秒' },
  /* [v240] 参考图分类（前置阶段）。⚠️ 这条模板的输出是**给代码解析的 JSON 契约**，
     不是给模型自由发挥的文案：改它等于改接口，字段名/枚举写错会让识别结果整体作废。
     不配也能跑（代码里有内置契约兜底）。 */
  { value: 'narration_classify', label: '口播参考图分类' },
  /* [v268] 跳舞复刻：标准 / 增强两档各一条独立模板。同一节点无法区分档位
     （`applyOrDefault` 取的是「该节点首个启用模板」，有模板就整体替换内置文案），
     合并 = 后台改「标准」会把「增强」一起改掉，两档就没区别了。 */
  { value: 'replica_prompt_standard', label: '跳舞复刻提示词·标准模式' },
  { value: 'replica_prompt_enhance', label: '跳舞复刻提示词·增强模式' },
  { value: 'video', label: '视频生成' },
  { value: 'script', label: '剧本生成(旧)' },
  { value: 'voice', label: '配音' },
];

/* [v79] 模板用途选项 */
export const PROMPT_PURPOSE_OPTIONS: { value: string; label: string }[] = [
  { value: 'generate', label: '生成拼接' },
  { value: 'expand', label: '提取输出格式' },
];

/* [v73] 资产图片历史（一个资产可有多张生成图，逐张可审核） */
export interface AssetImage {
  id: string;
  assetId: string;
  imageUrl: string;
  reviewStatus: AssetReviewStatus;
  modelCode?: string;
  prompt?: string;
  source?: 'generate' | 'regenerate' | 'upload';
  createdAt?: string;
}

/* 资产引用记录（反向追溯） */
export interface AssetReference {
  id: string;
  projectId: string;
  projectName: string;
  shotId?: string;
  sceneId?: string;
  createdAt: string;
}

/* 视频生成参数 */
export interface ShotGenerationParams {
  aspectRatio?: string;
  resolution?: string;
  model?: string;
  parameters?: Record<string, unknown>;
  /** v41(任务4): 生成模式 text2video / image2video（图生视频）
   *  [v129] 新增 reference2video（参考生视频，r2v 多图参考）；image2video 保留给首帧图生（i2v）
   *  [v267] 新增 video_replica（视频复刻）。跳舞复刻建的分镜由后端直接写
   *  `generation_params={"mode":"video_replica"}`，前端要能读到并据此把制作页默认到复刻模式。 */
  mode?: 'text2video' | 'image2video' | 'reference2video' | 'video_replica';
}

export interface Storyboard {
  id: string;
  shot: number;
  scene: string;
  description: string;
  dialogue: string;
  duration: string;
  imageUrl?: string;
  videoStatus?: 'pending' | 'done' | 'failed';
  voiceStatus?: 'pending' | 'done' | 'failed';
  /** v54: 配音音频 URL */
  voiceUrl?: string;
}

export interface SubtitleItem {
  id: string;
  index: number;
  text: string;
  start: string;
  end: string;
}

export type AspectRatio = '9:16' | '16:9' | '4:3' | '3:4' | '1:1';
export type VideoResolution = '720P' | '480P';
export type DayNight = 'day' | 'night';
export type IndoorOutdoor = 'indoor' | 'outdoor';
export type ShotStatus = 'pending' | 'rendering' | 'done' | 'failed';

/* 集（episode） */
export interface Episode {
  id: string;
  projectId: string;
  episodeNo: number;
  title: string;
  logline: string;
  coreConflict: string;
  positioning: string;
  createdAt?: string;
  updatedAt?: string;
  scenes?: SceneMeta[];
}

/* 幕（scene）概要（树形列表用） */
export interface SceneMeta {
  id: string;
  episodeId: string;
  sceneNo: number;
  title: string;
  /** [v193-需求1] 场景地点（真地名，如「医院走廊」）。老项目/反向拆解为 null|''，
   *  展示与出图一律走 `place || title` 回落，不要直接渲染 place。 */
  place?: string | null;
  dayNight: DayNight;
  indoorOutdoor: IndoorOutdoor;
  summary: string;
  characters: string[];
  props: string[];
  content?: string;
  endState: string;
  shootNotes: string;
  shotCount?: number;
  shotDoneCount?: number;
}

/* 幕（scene）完整 */
export interface Scene extends SceneMeta {
  createdAt?: string;
  updatedAt?: string;
}

/* 分镜（shot） */
export interface Shot {
  id: string;
  projectId: string;
  sceneId: string | null;
  sceneNo: string;
  shotNo: number;
  shotSize: string;
  cameraMovement: string;
  /* [v271] skill 库带来的 5 个维度（ClipShot-MANJU 表格列）。
     没装 skill 或模型没给时是空串 —— 空串代表「未生成」，不要当默认值渲染。 */
  composition?: string;
  lightingTone?: string;
  comicEffect?: string;
  transition?: string;
  remark?: string;
  promptImage: string;
  promptVideo: string;
  dialogue: string;
  narration: string;
  subtitleText: string;
  ttsVoice: string;
  ttsSpeed: number;
  durationSec: number;
  status: ShotStatus;
  assetMap: Record<string, unknown>;
  refFrameAssetId?: string | null;
  imageUrl: string;
  videoStatus: 'pending' | 'rendering' | 'generating' | 'done' | 'success' | 'failed';
  voiceStatus: 'pending' | 'done' | 'failed';
  videoUrl: string;
  /** v54: 配音音频 URL（voiceUrl 非空时可试听） */
  voiceUrl?: string;
  /** v56: 配音情感（配音节点选择，仅记录展示） */
  voiceEmotion?: string;
  /** v27: 8api 异步任务进度(0-100)与失败原因 */
  videoProgress?: number;
  videoError?: string;
  /** v27: 8api 异步任务ID */
  videoTaskId?: string;
  title?: string;
  visualDescription?: string;
  motionDescription?: string;
  cameraMovementDescription?: string;
  characterAction?: string;
  originalDialogue?: string;
  refImages?: string[];
  refVideoUrl?: string;
  /** [v221] 参考视频（≤3 段，Seedance 2.0 参考生视频）；refVideoUrl 是旧单值字段，后端会回落兼容 */
  refVideoUrls?: string[];
  linkedAssets?: string[];
  generationParams?: ShotGenerationParams;
  firstFrameUrl?: string;
  /** [v151] 图生视频-首尾帧：尾帧图 URL（与 firstFrameUrl 成对，Ark 侧 role=last_frame） */
  lastFrameUrl?: string;
  /** v41(任务1/2): 角色状态（分镜详情角色表） */
  startCharacterState?: string;
  endCharacterState?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** [v66-问题2] 镜头视频生成历史（shot_video_history 表） */
export interface VideoHistoryItem {
  id: string;
  shotId: string;
  projectId: string;
  userId?: string;
  videoUrl: string;
  /** [v114] 视频首帧封面图 URL（历史列表缩略图优先用它，不再显示角色主造型） */
  coverUrl?: string;
  videoStatus: 'done' | 'failed';
  modelCode?: string;
  aspectRatio?: string;
  resolution?: string;
  durationSec?: number;
  prompt?: string;
  error?: string;
  createdAt?: string;
  /** [v81] 审核状态：candidate / approved / rejected（'' 表示未审核，对齐资产生成记录审核流） */
  reviewStatus?: string;
}

/** [v89] 分镜镜头：一个分镜（SB01）下的镜头（SH01/SH02...），字段对齐「镜头生成」面板 */
export interface ShotLens {
  id: string;
  shotId: string;
  projectId: string;
  lensNo: number;
  title: string;
  shotSize: string;
  /** [v154] 机位角度枚举（平视/俯拍/仰拍/过肩/主观POV/侧拍），不再是自由文本 */
  cameraPosition: string;
  cameraMovement: string;
  mood: string;
  cameraDescription: string;
  characterAction: string;
  originalDialogue: string;
  durationSec: number;
  /** [v154 导演表] 轴线 LR/RL/-（正反打锁轴） */
  axis?: string;
  /** [v154 导演表] 情绪节拍 铺垫/推进/冲突/爆发/回落 */
  beat?: string;
  /** [v154 导演表] 声音设计 环境声/音效为主/静场/无 */
  soundDesign?: string;
}

export interface Project {
  id: string;
  name: string;
  /* [v162] 项目基础信息：一句话概括 + 项目背景（原先寄生在 script.logline 上，互相覆盖） */
  logline?: string;
  background?: string;
  /* [v185] 用户**原始**输入（AI 永不写入）。项目信息面板的输入框绑这一对字段，
     AI 走向在下方只读区（读 script.brainstorm）—— 两者分离，用户原话不会被生成结果污染。
     老数据（V18 迁移前）后端会回落返回合并值，前端无需特判。 */
  loglineOriginal?: string;
  backgroundOriginal?: string;
  /* [v280] 剧本标签：多选、可自定义，由「AI 生成剧本」和「导入剧本识别」写入，用户可增删。
     建议 3~7 个（太多会让 AI 判方向更飘），但没有硬性上限。
     ⚠️ 与后端 projects.tags（json 数组）一一对应；老项目可能为 undefined。 */
  tags?: string[];
  type: ProjectType;
  status: ProjectStatus;
  currentNode: WorkflowNodeId;
  aspectRatio: AspectRatio;
  videoResolution: VideoResolution;
  /* [v211] 是否需要剧本：false → 顶部导航不出现「剧本管理」（跳过剧本，分镜里手动搭拍摄脚本）。
     老项目该字段可能为 undefined，按「需要」处理。 */
  needScript?: boolean;
  totalEpisodes?: number;
  tenantId: string;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
  script?: ProjectScript;
  assets: Asset[];
  storyboards: Storyboard[];
  subtitles: SubtitleItem[];
  exportProgress: number;
  exportUrl?: string;
  /* [v162-2] 已生成幕数（后端 scenes 计数）。「自动生成资产」弹窗据此默认选中
     **有剧本**的项目 —— 原先固定选列表第一个（= 最新创建的），新建项目常常 0 幕 →
     候选列表为空，用户误以为自动生成坏了。 */
  sceneCount?: number;
  /* [v181][bugfix] 分镜总数（后端统计）。卡片「当前进度」按与详情页一致的
     4 节点（剧本/资产/分镜/合成导出）判定，其中「分镜」节点靠它判定；
     其余三节点用 sceneCount / assets / exportProgress（列表接口已有）。
     不再读失修的 currentNode。 */
  shotCount?: number;
}

export type ModelType = 'llm' | 'image' | 'video' | 'audio' | 'chat' | 'completion' | 'tts' | 'asr' | 'embedding' | 'vision' | 'reasoning' | '3d';

/* 模型类型选项（后台可配置的下拉集合） */
export interface ModelTypeOption {
  code: string;
  name: string;
  icon?: string;
  sortOrder?: number;
  status?: 'enabled' | 'disabled';
}

export type ProviderAuthType = 'bearer' | 'api-key' | 'custom';
export type ProviderProtocol = 'openai' | 'native' | 'dashscope-video' | 'ark-video';

export interface ModelProvider {
  id: string;
  name: string;
  type: ModelType;
  apiUrl: string;
  models: string[];
  status: 'active' | 'inactive';
  latency: number;
  authType?: ProviderAuthType;
  protocol?: ProviderProtocol;
  customHeaders?: Record<string, string>;
  remark?: string;
  testStatus?: 'untested' | 'passed' | 'failed';
  hasKey?: boolean;
}

/* 模型目录条目（管理员配置，用户只读选择） */
export interface CatalogModel {
  id: string;
  providerId: string;
  providerName?: string;
  code: string;
  name: string;
  type: ModelType;
  upstreamModel?: string;
  isDefault: boolean;
  status: 'enabled' | 'disabled';
  priceRate: number;
  channels?: { total: number; enabled: number };
  /** 演示渠道（无 API Key），生成结果为占位内容 */
  simulated?: boolean;
  /** [v133] 视频子类型：text2video | image2video | reference2video，非视频为 null */
  videoSubType?: string | null;
  /** [v145] 视频最大时长上限（秒）：仅 video 类型有值，null=按模型族回退（2.5→30，其余→15） */
  maxDuration?: number | null;
}

export interface ThirdPartyLog {
  id: string;
  time: string;
  nodeName: string;
  providerName: string;
  modelCode: string;
  upstreamModel: string;
  endpoint: string;
  method: string;
  requestParams: Record<string, unknown>;
  statusCode: number | null;
  status: 'success' | 'failed' | 'error';
  responseBody: unknown;
  error: string;
  taskId: string;
  durationMs: number;
  /* [V8] 多模态调用的输入图片帧数（视频拆解视觉理解等）；普通文本调用为 null */
  imageFrames?: number | null;
}

/* 模型渠道（多供应商/多 key，按优先级故障转移） */
export interface ModelChannel {
  id: string;
  modelCatalogId: string;
  providerId: string;
  providerName: string;
  providerType: string;
  apiKeyTail: string;
  priority: number;
  weight: number;
  enabled: boolean;
  lastStatus: 'ok' | 'fail' | 'unknown';
  lastError: string;
  timeout: number | null;
  retries: number | null;
  remark: string;
  stats: { success: number; fail: number };
}

/* 渠道 24h 统计 */
export interface ChannelStatistics {
  success: number;
  fail: number;
  total: number;
  successRate: number;
}

/* 待审核资产（含提交人/来源项目） */
export interface PendingAsset {
  id: string;
  kind: AssetKind;
  name: string;
  description: string;
  imageUrl: string;
  visibility: 'private' | 'public';
  publicStatus: 'private' | 'pending' | 'approved' | 'rejected';
  rejectReason?: string;
  submitter: string;
  projectName: string;
  createdAt?: string;
}

export interface NodeModelConfig {
  providerId: string;
  modelId: string;
  apiKey: string;
  timeout: number;
  retries: number;
}

export interface CreditTransaction {
  id: string;
  time: string;
  projectId: string;
  nodeName: string;
  modelName: string;
  tokens: number;
  credits: number;
  balanceAfter: number;
  type: 'recharge' | 'consume' | 'refund';
  status: 'success' | 'failed' | 'anomaly';
}

/** [v134] 积分累计（服务端聚合）。
 *  /points 的 transactions 只返回最近 200 条，对列表求和会把「累计充值」算成 0，
 *  累计口径必须以这三个服务端聚合值为准。 */
export interface PointsTotals {
  recharge: number;
  consume: number;
  refund: number;
}

export interface CallLog {
  id: string;
  time: string;
  nodeId: WorkflowNodeId;
  nodeName: string;
  providerName: string;
  modelName: string;
  status: 'success' | 'failed' | 'timeout' | 'retrying';
  duration: number;
  tokens: number;
  credits: number;
  error?: string;
  retryCount: number;
  channelId: string | null;
  failover: boolean;
  attemptedChannels: { channelId: string; providerName: string; ok: boolean; reason?: string }[];
}

export interface BillingRule {
  nodeId: WorkflowNodeId;
  nodeName: string;
  tokenMultiplier: number;
  tokenToCredit: number;
  alertThreshold: number;
  aspectMultipliers?: Record<string, number>;
  resolutionMultipliers?: Record<string, number>;
  typeMultipliers?: Record<string, number>;
}

export interface AnomalyRecord {
  id: string;
  time: string;
  tenantName: string;
  username: string;
  nodeName: string;
  modelName: string;
  credits: number;
  reason: string;
  resolved: boolean;
}

/* 租户子后台 */

export interface TenantUser {
  id: string;
  username: string;
  nickname: string | null;
  phone: string | null;
  credits: number;
  status: string;
  role: string;
  created_at: string;
}

export interface TenantDashboard {
  userCount: number;
  projectCount: number;
  totalConsumption: number;
  trend: { date: string; credits: number }[];
}

export interface TenantStatistics {
  callCount: number;
  consumption: number;
  rechargeAmount: number;
}

/* 套餐配置 */

export interface RechargePackage {
  id: string;
  name: string;
  price: number;
  credits: number;
  bonusCredits: number;
  isLimited: boolean;
  discount: number;
  status: 'enabled' | 'disabled';
  salesCount: number;
  createdAt: string;
}

export interface MemberLevel {
  id: string;
  level: 'L1' | 'L2' | 'L3' | 'L4' | 'L5';
  name: string;
  discount: number;
  benefits: string;
  status: 'enabled' | 'disabled';
}

export interface RedeemRecord {
  id: string;
  code: string;
  credits: number;
  status: number;
  usedAt: string;
  expireAt: string;
  remark?: string | null;
}

export interface RedemptionCode {
  id: string;
  code: string;
  tenant_id: string | null;
  credits: number;
  status: number;
  expire_at: string;
  used_by: string | null;
  used_at: string | null;
  created_by: string | null;
  remark: string | null;
  created_at: string;
}

/* ---------------- v59 成片剪辑工作台 ---------------- */

/** 时间线片段：in/out = 片段在源视频中的裁剪区间（秒）；muted = 该片段配音静音 */
export interface TimelineClip {
  shotId: string;
  in: number;
  out: number;
  muted?: boolean;
}

/** 成片记录（每次「组装成片」一条，可多版本对比/下载/删除） */
export interface RenderOutputItem {
  id: string;
  episodeNo: number;
  url?: string | null;
  durationMs?: number | null;
  clipCount?: number | null;
  withVoice?: boolean;
  /** rendering / done / failed */
  status: string;
  progress?: number | null;
  error?: string | null;
  createdAt?: string | null;
}

/* ================= [B6] 视频拆解（外链/上传 → 可编辑初稿） ================= */
/** 拆解出的分镜草稿 */
export interface ReversedShot {
  shotNo: number;
  sceneNo: string;
  startSec?: number;
  durationSec?: number;
  title?: string;
  shotSize?: string;
  cameraAngle?: string;
  cameraMovement?: string;
  visualDescription?: string;
  motionDescription?: string;
  characterAction?: string;
  promptImage?: string;
  promptVideo?: string;
  dialogue?: string;
  narration?: string;
}

/** 拆解出的资产草稿 */
export interface ReversedAsset {
  kind: string;
  name: string;
  description?: string;
  promptImage?: string;
}

/** [v162] 拆解出的单个镜头草稿（分镜下的二级结构）
 *  用户优化点3：「导入视频 15s 分镜分成三个了，应该要放在分镜镜头里面」
 *  → 15s 内 = 1 个分镜 + N 个镜头；超过 15s 由大模型判断分镜/镜头数。 */
export interface ReversedLens {
  lensNo: number;
  startSec?: number;
  durationSec?: number;
  title?: string;
  shotSize?: string;
  cameraAngle?: string;
  cameraMovement?: string;
  description?: string;
  characterAction?: string;
  dialogue?: string;
}

/** [v162] 拆解出的「分镜组」草稿（= 落库后的 1 条 shots + N 条 shot_lenses） */
export interface ReversedShotGroup {
  shotNo: number;
  sceneNo: string;
  startSec?: number;
  durationSec?: number;
  title?: string;
  shotSize?: string;
  cameraAngle?: string;
  cameraMovement?: string;
  visualDescription?: string;
  motionDescription?: string;
  characterAction?: string;
  promptImage?: string;
  promptVideo?: string;
  dialogue?: string;
  narration?: string;
  /** 该分镜下包含的镜头（落库为 shot_lenses） */
  lenses?: ReversedLens[];
}

/** 拆解结果（预览态） */
export interface VideoReverseResult {
  videoType?: string;
  hasDialogue?: boolean;
  hasNarration?: boolean;
  summary?: string;
  visualStyle?: string;
  title?: string;
  logline?: string;
  coverUrl?: string;
  /** [v172-优化点4] 源视频地址：优先 MinIO 永久对象 URL（可播放、不再删除），
   *  无转存对象时回落到抖音分享链接 */
  sourceVideoUrl?: string;
  durationMs?: number;
  episodes?: Episode[];
  shots?: ReversedShot[];
  /** [v162] 二级结构：分镜 → 镜头（预览按这个渲染，落库也按它写） */
  groups?: ReversedShotGroup[];
  assets?: ReversedAsset[];
}

/** 拆解任务轮询响应 */
export interface VideoReverseTaskResp {
  taskId: string;
  /** pending / running / done / failed / committed */
  status: string;
  stage?: string;
  progress?: number;
  error?: string;
  projectId?: string;
  result?: VideoReverseResult;
}

/** [v237] 口播视频生成任务轮询响应（与项目无关：任务跑在项目创建之前） */
export interface NarrationTaskDto {
  id: string;
  /** running / done / failed */
  status: string;
  /** 当前步骤文案（内联展示，不弹 toast） */
  currentStep: string;
  /** 分段档位 15 / 30 */
  segmentSeconds: number;
  /** 参考图 URL，按上传顺序（图片1…图片9） */
  refImages: string[];
  sourceKind: string;
  sourceUrl: string;
  /** done 时有值：含「片段1：」「片段2：」标识的全文 */
  resultPrompt: string;
  /** 解析出的片段数 = 将创建的分镜数 */
  fragmentCount: number;
  error: string;
}

/** [v239] 右侧任务栏的口播任务列表项（不带 resultPrompt 全文，列表接口轻量）
 *  为什么需要：任务中心每轮轮询都重建整份列表 → 只插本地条目会被下一轮冲掉，
 *  所以口播任务必须像 asset/script/video 一样有真实的后端列表来源。 */
export interface NarrationTaskBriefDto {
  id: string;
  /** running / done / failed */
  status: string;
  currentStep: string;
  segmentSeconds: number;
  fragmentCount: number;
  /** 已落库生成的项目 id（空 = 还没点「下一步」建项目） */
  projectId: string;
  error: string;
  createdAt: string;
  updatedAt: string;
}

/** [v240] 单张图的分类结果（后端已归一化：长度恒等于图片数，kind 必在枚举内） */
export interface NarrationClassifyItem {
  index: number;
  /** character / scene / prop / costume / hairstyle / shoes / unknown */
  kind: string;
  name: string;
  /** 0~1，<0.6 前端标「待确认」 */
  confidence: number;
  evidence: string;
  /** [v242] 人物专用年龄段（婴儿/幼儿/儿童/少年/青年/成年/中年/老年/高龄）；
   *  落库时要建「年龄段」节点，没它人物资产就是一行扁平记录 */
  age?: string;
}

/** [v240] 分类任务轮询响应（弹窗内用，不关窗） */
export interface NarrationClassifyDto {
  id: string;
  /** running / done / failed */
  status: string;
  currentStep: string;
  /** done 时有值 */
  items: NarrationClassifyItem[];
  error: string;
}

/** [V10] 一键生成流程（分镜 → 分镜镜头 → 自动匹配资产 → 提示词提取 → 视频生成）
 *  后端后台异步执行（关页面也继续），可按阶段暂停/恢复；各阶段在任务中心折叠展示 */
export interface Pipeline {
  id: string;
  projectId: string;
  episodeId: string;
  /** running / paused / done / failed / canceled */
  status: string;
  /** storyboard / lens / asset / prompt / video / compose / done */
  stage: string;
  /** [V12-问题1] 起点阶段：本次流程从哪一步开始跑（storyboard/lens/asset/prompt/video） */
  startStage: string;
  /** [V11] 终点阶段：跑到该阶段结束即收尾为 done（storyboard/lens/asset/prompt/video/compose） */
  lastStage: string;
  /** [V11-②] 视频全部出片后是否自动组装成片 */
  renderCompose: boolean;
  /** [V11-②] 组装成片是否混入配音（一键流程默认 false） */
  renderWithVoice: boolean;
  stageDone: number;
  stageTotal: number;
  /** 视频模型 code（默认 doubao-seedance-2-0-mini-260615） */
  videoModel: string;
  /** 视频分辨率（默认 480P） */
  resolution: string;
  /** 本流程已生成的分镜数 */
  shotCount: number;
  error: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * [v273] 分镜生成前的时长估算（后端纯算术返回，不扣费）。
 * 用来在点生成之前就暴露「剧本内容量」和「剧集设定时长」的偏差 ——
 * 实测一集 66 句对白按 1.25x 语速读完要 240 秒，而剧集时长可能只设了 60 秒。
 */
export interface DurationEstimate {
  /** 实际参与估算的剧集 id（前端没传时后端取第一集） */
  episodeId: string | null;
  /** 对白/旁白句数（纯动作行不计） */
  dialogueLines: number;
  /** 会被读出来的有效字数（后端已剔除「角色：」前缀与（旁白）标记） */
  dialogueChars: number;
  /** 按「每分镜承载 shotAvg 秒台词、每幕保底 1 个」算出的分镜数 */
  shotCount: number;
  /** 纯读台词所需秒数 */
  speechSeconds: number;
  /** 台词 + 动作留白 = 估算成片时长 */
  estimatedSeconds: number;
  minSeconds: number;
  maxSeconds: number;
  /** 实际采用的语速（字/秒） */
  charsPerSecond: number;
  /** 前端传入的剧集设定时长；没传则 null */
  targetDuration: number | null;
  /** estimatedSeconds / targetDuration - 1；没传 target 则 null */
  deviationRatio: number | null;
}

/* ================= [v274] 团队成员与权限 ================= */

/** owner=团队所有者 / writer=编剧 / reviewer=审片 / viewer=只读 */
export type TeamRole = 'owner' | 'writer' | 'reviewer' | 'viewer';

export interface TeamMemberDto {
  id: string;
  userId: string;
  username: string;
  nickname: string;
  /** 已脱敏（如 158****8874），后端不返回完整号码 */
  phone: string;
  role: TeamRole;
  status: string;
  joinedAt: string;
}

export interface TeamMembersResp {
  members: TeamMemberDto[];
  /** 我在团队里的角色 */
  myRole: TeamRole;
  /** 我能否邀请/改角色/移除 */
  canManage: boolean;
}

/** 项目权限等级（GET /projects/{id}/access） */
export interface ProjectAccess {
  perm: 'NONE' | 'VIEW' | 'REVIEW' | 'EDIT' | 'MANAGE';
  canView: boolean;
  canReview: boolean;
  canEdit: boolean;
  canManage: boolean;
}

/* ================= [v274] 剧本 / 分镜 版本历史 ================= */

export type VersionKind = 'script' | 'storyboard';

/** source：manual=手动存档 / generate=生成前 / rewrite=重写前 / import=导入前 / rollback=回滚前自动存 */
export type VersionSource = 'manual' | 'generate' | 'rewrite' | 'import' | 'rollback' | string;

export interface VersionDto {
  id: string;
  kind: VersionKind;
  versionNo: number;
  itemCount: number;
  /** 如「3 集 12 幕 64 条对白」「18 个分镜」 */
  summary: string;
  source: VersionSource;
  createdAt: string;
}

export interface VersionsResp {
  versions: VersionDto[];
}

/** 详情接口才带 snapshot（列表刻意不返回，避免几 MB JSON 全推前端） */
export interface VersionDetail extends VersionDto {
  snapshot: string;
}

/* ================= [v274] 系列剧 + 资产跨项目复用 ================= */

export interface SeriesDto {
  id: string;
  name: string;
  description: string;
  /** 我对该系列下项目的可见数量（后端只统计我有权限的项目） */
  projectCount: number;
  createdAt: string;
}

export interface SeriesResp {
  series: SeriesDto[];
}

export interface ProjectSeries {
  projectId: string;
  seriesId: string | null;
  seriesName: string | null;
}

/** 可复用的源资产（只列根资产，子资产跟着一起拷） */
export interface ReusableAsset {
  id: string;
  /** 后端存中文：人物 / 场地 / 道具 */
  kind: AssetKind;
  name: string;
  imageUrl: string;
  description: string;
  /** 年龄段 / 造型子资产数量 */
  childCount: number;
  /** 子树里的图片数量 */
  imageCount: number;
  reviewStatus: string;
  sourceProjectName: string;
}

export interface ReusableAssetsResp {
  sourceProjectId: string;
  sourceProjectName: string;
  assets: ReusableAsset[];
}

export interface AssetReuseResp {
  created: number;
  skipped: number;
  rootCount: number;
  skippedNames: string[];
}

/* ================= [v274] 成片分享 ================= */

/** 控制台侧的分享设置（没有分享过时接口返回 share: null） */
export interface ShareLinkDto {
  id: string;
  projectId: string;
  outputId: string | null;
  title: string;
  enabled: boolean;
  expired: boolean;
  viewCount: number;
  createdAt: string;
  expiresAt: string;
  /** 相对路径 /s/{code}，前端拼上站点域名就是可发的链接 */
  url: string;
}

/** 公开分享页里的成片 */
export interface SharedOutput {
  id: string;
  episodeNo: number;
  /** 可直接播放的地址 */
  url: string;
  /** 后端代理下载（带附件头，跨域也能存盘） */
  downloadUrl: string;
  durationMs: number;
  clipCount: number;
  createdAt: string;
}

export interface SharedPage {
  code: string;
  title: string;
  projectName: string;
  ownerName: string;
  createdAt: string;
  expiresAt: string;
  outputs: SharedOutput[];
}

/* ---------------- [v275] 剧本导入：大模型理解 + 预览确认 ---------------- */

/** 一条对白（旁白不进这里，与后端口径一致：旁白只进 content） */
export interface ScriptDialogueDto {
  speaker: string;
  line: string;
}

/** 一幕。dn/io（日/夜、内/外）由后端按 content 重新推断，故不在契约里 */
export interface ScriptSceneDto {
  title: string;
  content: string;
  chars: string[];
  props: string[];
  dialogues: ScriptDialogueDto[];
}

export interface ScriptEpDto {
  episodeNo: number;
  title: string;
  scenes: ScriptSceneDto[];
}

/** 整篇结构：预览拿到、确认时原样交回 */
export interface ScriptBodyDto {
  episodes: ScriptEpDto[];
  /* [v280] 识别出的剧本标签（3~7 个为宜）。随 body 一起交回 commit，
     所以预览里改过的标签能直接落库 —— 不依赖服务端会话。老缓存/正则识别可能是 undefined。 */
  tags?: string[];
}

/** engine='regex' 行首规则命中；engine='ai' 用的是大模型理解 */
export interface ScriptPreviewResp {
  engine: 'regex' | 'ai';
  aiNote: string;
  totalEpisodes: number;
  totalScenes: number;
  totalDialogues: number;
  totalChars: number;
  totalProps: number;
  unclassified: number;
  totalLines: number;
  errors: { line: number; reason: string }[];
  warnings: string[];
  /** 智能识别的真实 token 用量（走规则识别时恒为 0） */
  aiTokens: number;
  /** 本次实际扣的积分（AI 没被采用时后端已全额退回，这里为 0） */
  aiCredits: number;
  /** 本次操作后的真实余额（由后端回读，前端不再自己算） */
  balance: number;
  body: ScriptBodyDto;
}

export interface ScriptCommitReq {
  projectId: string;
  sourceName: string;
  engine: 'regex' | 'ai';
  body: ScriptBodyDto;
  /** 不传 = 后端默认 true（与剧本页历史行为一致） */
  autoAssets?: boolean;
}

/* ================= [v293] 真实支付（易支付 epay V2） ================= */

/** POST /pay/create 的返回：payType 决定前端怎么展示 */
export interface PayCreateResult {
  outTradeNo: string;
  /** qrcode=渲染二维码 / jump=直接跳转 / html=不推荐 */
  payType: 'qrcode' | 'jump' | 'html' | string;
  /** 二维码内容或跳转地址，含义由 payType 决定 */
  payInfo: string;
  amount: number;
  /** 到账积分（含赠送） */
  credits: number;
  expireAt: string;
}

/** GET /pay/status：pending / paid / closed / refunded */
export interface PayStatusResult {
  status: 'pending' | 'paid' | 'closed' | 'refunded' | string;
  credits: number;
  balance: number;
}

/** 后台支付服务配置（privateKey / platformPublicKey 回传均为掩码 ******） */
export interface PayConfigDto {
  /** [v296] off / epay（V2 RSA）/ epay_v1（V1 MD5） */
  provider: string;
  enabled: boolean;
  gateway: string;
  pid: string;
  /** [v296] V1 用的商户密钥（MD5 加盐），脱敏回显 */
  merchantKey: string;
  privateKey: string;
  platformPublicKey: string;
  notifyBase: string;
  frontBase: string;
  creditRate: number;
  minAmount: number;
  /** 按通道判定：V2 要 pid+私钥，V1 要 pid+商户密钥，另加总开关 */
  ready: boolean;
  /** 后端算好的回调地址，供管理员复制到平台后台核对 */
  notifyUrl: string;
  returnUrl: string;
  updatedAt: string;
}

/** [v299] 充值页公开配置：最低金额/汇率由后端下发，前端不写死 */
export interface PayPublicConfig {
  /** 配置齐备且总开关打开才为 true */
  enabled: boolean;
  minAmount: number;
  creditRate: number;
  maxAmount: number;
}

export interface PayConfigSaveReq {
  provider: string;
  enabled: boolean;
  gateway: string;
  pid: string;
  /** [v296] 留空或传 ****** = 不修改 */
  merchantKey?: string;
  /** 留空或传 ****** = 不修改 */
  privateKey?: string;
  platformPublicKey?: string;
  notifyBase: string;
  frontBase: string;
  creditRate: number;
  minAmount: number;
}

/* ================= [v292] 本地虚拟人像库 ================= */

/**
 * 人像库单项。
 *
 * ⚠️ `imageUrl` 是**已转存到本地对象存储**的地址，不是火山签名 URL。
 * 火山 GetAsset 返回的 URL 约 11.5 小时过期，所以后端导入时会立刻下载转存。
 */
export interface PortraitItem {
  id: string;
  name: string;
  /** volc_preset=火山预置人像库 / volc_private=自己火山素材组 / upload=本地上传 */
  source: 'volc_preset' | 'volc_private' | 'upload' | string;
  volcAssetId: string | null;
  imageUrl: string;
  width: number | null;
  height: number | null;
  /** JSON 数组字符串，如 '["female","young"]' */
  tags: string;
  enabled: boolean;
  sortNo: number;
  /** true=平台公共（所有人可见）；false=私有 */
  isPublic: boolean;
  createdAt: string;
  /** [v303] 我给这个形象绑定的音色；null/缺省=没绑，或绑的音色已经不可用。
      选形象时用它自动带出音色。 */
  voiceType?: string | null;
}

/** 导入结果逐条报告：一条失败不影响其余，便于用户看清哪几个 ID 失效了 */
export interface PortraitImportItem {
  assetId: string;
  ok: boolean;
  name: string | null;
  imageUrl: string | null;
  error: string | null;
}

export interface PortraitImportResp {
  total: number;
  success: number;
  failed: number;
  items: PortraitImportItem[];
}

/* ================= [v293] 数字人口播 ================= */

/**
 * 数字人任务状态。
 *
 * 🔴 注意：`dialogue` 是「数字人说什么」的唯一来源 —— 火山 s2v 接口没有文本字段，
 * 服务端拿到台词先合成音频，再用音频驱动口型。`prompt` 只控制动作表情。
 */
export type DigitalHumanStatus =
  | 'pending'
  | 'tts'
  | 'creating'
  | 'generating'
  | 'done'
  | 'failed'
  | 'cancelled';

export interface DigitalHumanTask {
  id: string;
  status: DigitalHumanStatus;
  currentStep: string;
  imageUrl: string;
  dialogue: string;
  audioUrl: string | null;
  videoUrl: string | null;
  error: string | null;
  creditsCost: number;
  creditsRefunded: number;
  createdAt: string;
  /** [v296] 任务栏卡片算「总耗时」用（= updatedAt - createdAt），后端 v296 起返回 */
  updatedAt: string;
}

export interface DigitalHumanTaskResp {
  task: DigitalHumanTask;
  /** true=命中 5 分钟幂等窗口，没有重复扣费 */
  reused: boolean;
}

/** 音色选项：voiceType 是火山官方 voice_type */
export interface DigitalHumanVoice {
  voiceType: string;
  label: string;
  /** [v301] 音色改成用户级可维护后加的：来源与状态 */
  id?: string;
  demoAudioUrl?: string | null;
  /** builtin/added/bound/cloned */
  source?: string;
  /** ready/training/failed —— 非 ready 的不能选来合成 */
  status?: string;
}

export interface DigitalHumanVoiceResp {
  voices: DigitalHumanVoice[];
  /** false=后端没配火山语音合成，此时应直接告知用户而不是让他点 */
  ttsReady: boolean;
  ttsHint: string | null;
}

/* ================= [v301] 我的音色 ================= */

/**
 * 我的音色。
 *
 * ⚠️ `voiceType` 与 `resourceId` 是一条对：系统音色配 seed-tts-2.0，
 * 复刻音色必须配 seed-icl-2.0，配错不是「音质差」而是直接报错。
 */
export interface MyVoice {
  id: string;
  name: string;
  voiceType: string;
  resourceId: string;
  /** builtin=系统池播种 / added=从池添加 / bound=绑定已有 ID / cloned=本站复刻 */
  source: string;
  sourceLabel: string;
  /** ready / training / failed / recycled（recycled=音色位被回收腾给别人了，需重新复刻） */
  status: string;
  statusLabel: string;
  failReason: string | null;
  demoAudioUrl: string | null;
  sampleAudioUrl: string | null;
  sampleText: string | null;
  enabled: boolean;
  sortNo: number;
  createdAt: string;
}

export interface MyVoiceListResp {
  items: MyVoice[];
  /** 系统池里「我还没有的」，用于一键添加 */
  pool: MyVoice[];
  cloneReady: boolean;
  cloneNotReady: string | null;
  ttsReady: boolean;
  ttsNotReady: string | null;
  /** [v301] 平台还剩几个可分配的音色位。
      [v302] 界面不再展示，也不再拿它拦提交 —— 满了后端会自动回收最久未用的 */
  slotFree?: number;
}

/* ================= [v308] 形象换装 ================= */

/**
 * 照片校验结果。
 *
 * 🔴 `checked` 与 `ok` 是两个不同的判断，界面必须分开说：
 * - `checked=false` → **没校验成功**（上游不可用/解析失败），提示「稍后重试」，不要怪照片；
 * - `checked=true, ok=false` → 校验跑了，**照片确实不能用**，直接展示 `reason` 让用户重拍。
 * 混成一个布尔值就会出现「网络抖了一下却提示你照片里没有人」。
 */
export interface FigurePhoto {
  imageUrl: string;
  width: number | null;
  height: number | null;
  checked: boolean;
  ok: boolean;
  faceCount: number;
  frontFace: boolean;
  sharp: boolean;
  /** FULL=能看到脚（可换鞋）；HALF=只有上半身；NONE=没有人 */
  framing: 'FULL' | 'HALF' | 'NONE' | string;
  gender: string;
  /** 人脸框，0~1000 归一化 [x, y, w, h]；按百分比定位，别按像素 */
  box: number[];
  reason: string;
}

/** 预置单品：服饰 / 发型 / 鞋子 */
export interface LookItem {
  id: string;
  category: '服饰' | '发型' | '鞋子' | string;
  name: string;
  /** 透明底单品图（本地存储地址） */
  imageUrl: string;
  /** 风格分组；混搭不同分组会拼出「贴纸感」 */
  styleTag: string;
  gender: 'all' | 'male' | 'female' | string;
  tags: string;
  enabled: boolean;
  sortNo: number;
  /** true=运营预置（所有人可见，用户不可删改） */
  platform: boolean;
}

/** 一次换装记录 */
export interface FigureOutfit {
  id: string;
  status: 'pending' | 'running' | 'done' | 'failed' | string;
  baseImageUrl: string;
  resultUrl: string | null;
  /** 已保存进「我的形象」后的 portrait_library.id；null=还没保存 */
  portraitId: string | null;
  outfitId: string | null;
  hairId: string | null;
  shoesId: string | null;
  modelCode: string;
  errorReason: string;
  creditsCost: number;
  createdAt: string;
}

export interface FigureOutfitList {
  items: FigureOutfit[];
  /** 当前单张图价格，按钮旁显示「消耗 N 积分」 */
  creditCost: number;
}

/** 后台「从照片抠单品」可选模型 */
export interface LookItemModel {
  modelCode: string;
  modelName: string;
  isDefault: boolean;
}
