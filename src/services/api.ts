/* v43 变更：ApiError 携带 code/retryAfter；request 透传；新增 listScriptTasks */
/* 映剧AI 后端 API 服务层：统一 token 管理 + 请求封装 + 错误处理 */
import type {
  AiSkill,            // [v271] skill 库
  SkillDetail,        // [v271]
  SkillSaveBody,      // [v271]
  SkillValidateResult, // [v271]
  AnomalyRecord,
  Asset,
  AssetImage,
  AssetKind,
  AssetReference,
  BillingRule,
  CallLog,
  CatalogModel,
  ChannelStatistics,
  CreditTransaction,
  Episode,
  DurationEstimate,   // [v273] 分镜生成前的时长估算
  MemberLevel,
  ModelChannel,
  ModelProvider,
  ModelTypeOption,
  NarrationTaskDto,   // [v237] 口播视频生成任务
  NarrationTaskBriefDto,   // [v239] 右侧任务栏的口播任务列表项
  NarrationClassifyDto,   // [v240] 参考图分类任务（弹窗内轮询）
  NodeModelConfig,
  PayConfigDto,       // [v293] 后台支付服务配置
  PayConfigSaveReq,   // [v293]
  PayPublicConfig,    // [v299] 充值页公开配置（最低金额/汇率）
  PayCreateResult,    // [v293] 下单返回：payType + payInfo
  PayStatusResult,    // [v293] 轮询订单状态
  PendingAsset,
  PersonRole,
  Pipeline,
  Project,
  PromptTemplate,
  RechargePackage,
  RedeemRecord,
  RedemptionCode,
  RenderOutputItem,
  Scene,
  Shot,
  ShotLens,
  WorkflowStage,
  Tenant,
  TenantUser,
  /* [v274] 团队成员与权限 */
  TeamMemberDto,
  TeamMembersResp,
  TeamRole,
  ProjectAccess,
  /* [v274] 剧本 / 分镜版本历史 */
  VersionDto,
  VersionDetail,
  VersionsResp,
  /* [v274] 系列剧 + 资产跨项目复用 */
  AssetReuseResp,
  ProjectSeries,
  ReusableAsset,
  ReusableAssetsResp,
  SeriesDto,
  SeriesResp,
  ShareLinkDto,
  SharedPage,
  /* [v275] 剧本导入预览 / 确认 */
  ScriptCommitReq,
  ScriptPreviewResp,
  ThirdPartyLog,
  TimelineClip,
  User,
  VideoHistoryItem,
  VideoReverseTaskResp,
  VisualStyle,
  VoicePreset,          // [v236b] 系统音色库
  VoicePresetSaveBody,  // [v236b]
  WorkflowNodeId,
  PortraitItem,         // [v292] 本地人像库
  PortraitImportResp,   // [v292]
  MyVoice,              // [v301] 我的音色
  MyVoiceListResp,      // [v301]
  DigitalHumanTask,      // [v293] 数字人口播任务
  DigitalHumanTaskResp,  // [v293]
  DigitalHumanVoiceResp, // [v293]
  FigurePhoto,          // [v308] 形象换装-照片校验
  LookItem,             // [v308] 形象换装-单品库
  FigureOutfit,         // [v308] 形象换装-换装记录
  FigureOutfitList,     // [v308]
  LookItemModel,        // [v308]
} from '@/types';
/* [v278] 「项目统计变了」信号：步骤条的完成态来自 useApp().projects，而那份列表只在布局挂载时拉一次。
   写接口成功后在这里统一广播一次 → 步骤条自动跟上（导入剧本后「下一步」立刻从剧本确认变成分镜制作）。 */
import { affectsProjectStats, notifyProjectStatsChanged } from '@/services/projectStatsSignal';

/* 本地联调（Java 后端 8080）用 VITE_API_BASE 覆盖；默认保持线上 /functions/v1/yingju-api 前缀 */
const ENV_SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '';
const BASE = (import.meta.env.VITE_API_BASE as string | undefined)
  ?? (ENV_SUPABASE_URL ? `${ENV_SUPABASE_URL}/functions/v1/yingju-api` : 'http://localhost:8080');
/* [v247] AI 助手的 SSE 端点不能用 request()（它 await res.json()，会把流读成一坨），
   需要自己 fetch + ReadableStream 读；这里只把 base 暴露出去，避免第二处重复推导。 */
export const API_BASE = BASE;
const TOKEN_KEY = 'yingju_token';

export class ApiError extends Error {
  code?: string;
  retryAfter?: number;
  constructor(public status: number, message: string, code?: string, retryAfter?: number) {
    super(message);
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export const tokenStore = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

/* 检测当前请求链路中是否发生"真实登录失效"（后端 401 + AUTH_EXPIRED 业务码，
   request() 内已同步清除了 token）。用于 AppContext 判定是否登出当前用户 */
export const tokenExpiredByStore = () => tokenStore.get() == null;

interface RequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  signal?: AbortSignal;
  /** [v274] 公开接口：即使本地有 token 也不带（分享页对任何身份都一样，带错 token 反而会被 401 拦） */
  anonymous?: boolean;
}

/* v44(任务1): 请求被取消（AbortController）的标记错误，调用方应静默忽略 */
export const isAbortError = (e: unknown): boolean => e instanceof ApiError && e.code === 'ABORTED';

async function request<T>(path: string, init?: RequestOptions): Promise<T> {
  const token = tokenStore.get();
  /* multipart 上传（FormData）不设 Content-Type，交由浏览器自动带 boundary */
  const isForm = init?.body instanceof FormData;
  const headers: Record<string, string> = isForm ? {} : { 'Content-Type': 'application/json' };
  if (token && !init?.anonymous) headers.Authorization = `Bearer ${token}`;
  let res: Response;
  try {
    const { body, ...rest } = init ?? {};
    res = await fetch(`${BASE}/${path}`, {
      ...rest,
      headers: { ...headers, ...(init?.headers as Record<string, string>) },
      body: isForm ? (body as FormData) : body !== undefined ? JSON.stringify(body) : undefined,
      signal: init?.signal,
    });
  } catch (e) {
    /* v44(任务1): 切页面/组件卸载导致的取消，静默处理，不弹网络错误 */
    if (init?.signal?.aborted || (e instanceof DOMException && e.name === 'AbortError')) {
      throw new ApiError(0, '请求已取消', 'ABORTED');
    }
    throw new ApiError(0, '网络异常：无法连接服务器，请检查网络后重试');
  }
  let data: Record<string, unknown> = {};
  try { data = await res.json(); } catch { /* 空响应 */ }
  if (!res.ok) {
    /* 关键: 仅当后端明确返回业务码 AUTH_EXPIRED（token 真失效）才清除登录态。
       裸 401/403/500/503 等一律保留 token，用户刷新或重试即可恢复，避免误登出 */
    if (res.status === 401 && data.code === 'AUTH_EXPIRED') tokenStore.clear();
    throw new ApiError(res.status, (data.error as string) || `请求失败（${res.status}）`, data.code as string | undefined, typeof data.retryAfter === 'number' ? data.retryAfter : undefined);
  }
  /* [v278] 写接口成功 → 广播「项目统计可能变了」。
     只在**成功**后广播：失败时库没变，没必要让步骤条跟着拉一次列表。 */
  if ((init?.method ?? 'GET').toUpperCase() !== 'GET' && affectsProjectStats(path)) {
    notifyProjectStatsChanged();
  }
  return data as T;
}

/* ========== 认证 ========== */
export const api = {
  sendSmsCode: (phone: string, scene?: 'register' | 'reset') =>
    request<{ ok: boolean; phone: string; devCode?: string; expiresIn: number }>('auth/send-sms-code', { method: 'POST', body: { phone, scene } }),
  registerByPhone: (phone: string, code: string, password: string) =>
    request<{ token: string; user: User }>('auth/register-by-phone', { method: 'POST', body: { phone, code, password } }),
  resetPasswordByPhone: (phone: string, code: string, newPassword: string) =>
    request<{ ok: boolean }>('auth/reset-password-by-phone', { method: 'POST', body: { phone, code, newPassword } }),
  /* [v292] 找回密码改走邮箱（注册已不发短信，短信通道只剩这一个用途） */
  resetPasswordByEmail: (email: string, code: string, newPassword: string) =>
    request<{ ok: boolean }>('auth/reset-password-by-email', { method: 'POST', body: { email, code, newPassword } }),
  loginByPhone: (phone: string, password: string) =>
    request<{ token: string; user: User }>('auth/login-by-phone', { method: 'POST', body: { phone, password } }),
  register: (username: string, password: string, nickname?: string) =>
    request<{ token: string; user: User }>('auth/register', { method: 'POST', body: { username, password, nickname } }),

  login: (username: string, password: string) =>
    request<{ token: string; user: User }>('auth/login', { method: 'POST', body: { username, password } }),

  logout: () => request<{ ok: boolean }>('auth/logout', { method: 'POST' }),

  changePassword: (oldPassword: string, newPassword: string) =>
    request<{ ok: boolean }>('auth/change-password', { method: 'POST', body: { oldPassword, newPassword } }),

  /* [v292] 邮箱验证码 / 邮箱注册 / 统一登录（手机号或邮箱均可）/ 个人中心改绑邮箱 */
  sendEmailCode: (email: string, scene?: 'register' | 'reset' | 'bind') =>
    request<{ ok: boolean; target: string; devCode?: string; expiresIn: number }>('auth/send-email-code', {
      method: 'POST', body: { email, scene },
    }),
  registerByEmail: (phone: string, email: string, code: string, password: string) =>
    request<{ token: string; user: User }>('auth/register-by-email', {
      method: 'POST', body: { phone, email, code, password },
    }),
  loginByAccount: (account: string, password: string) =>
    request<{ token: string; user: User }>('auth/login-by-account', { method: 'POST', body: { account, password } }),
  updateEmail: (email: string) =>
    request<User>('auth/update-email', { method: 'POST', body: { email } }),

  me: () => request<User>('me'),

  /* ========== [v274] 团队成员与权限 ========== */
  /* 团队挂在租户上：加入团队 = 可访问该团队下全部项目，角色决定能做什么。
     权限判据在服务端 TeamAccessService，前端这里只负责展示。 */
  teamMembers: () => request<TeamMembersResp>('team/members'),
  inviteTeamMember: (account: string, role: TeamRole) =>
    request<TeamMemberDto>('team/members', { method: 'POST', body: { account, role } }),
  updateTeamMemberRole: (memberId: string, role: TeamRole) =>
    request<{ ok: boolean }>(`team/members/${memberId}/role`, { method: 'PUT', body: { role } }),
  removeTeamMember: (memberId: string) =>
    request<{ ok: boolean }>(`team/members/${memberId}`, { method: 'DELETE' }),
  /** 我对某个项目的权限等级 —— 进页面拉一次，用来隐藏只读成员点不了的按钮 */
  projectAccess: (projectId: string) => request<ProjectAccess>(`projects/${projectId}/access`),
  myTenant: () => request<{ tenant: Tenant | null }>('my-tenant'),

  /* ========== [v274] 剧本 / 分镜 版本历史 ==========
     快照存真实正文（剧本=episodes+scenes，分镜=shots+lenses），
     回滚前服务端会自动存一条可逆点，所以「回滚」本身也能再回滚回去。 */
  versions: (projectId: string, kind: 'script' | 'storyboard') =>
    request<VersionsResp>(`projects/${projectId}/versions?kind=${kind}`),
  createVersion: (projectId: string, kind: 'script' | 'storyboard') =>
    request<VersionDto>(`projects/${projectId}/versions?kind=${kind}`, { method: 'POST' }),
  versionDetail: (versionId: string) => request<VersionDetail>(`versions/${versionId}`),
  rollbackVersion: (versionId: string) =>
    request<VersionDto>(`versions/${versionId}/rollback`, { method: 'POST' }),
  deleteVersion: (versionId: string) =>
    request<{ ok: boolean }>(`versions/${versionId}`, { method: 'DELETE' }),

  /* ========== [v274] 成片分享 ==========
     控制台侧（需登录）生成/查看/关闭；公开侧 /s/{code} 凭随机码访问，不需要 token。 */
  projectShare: (projectId: string) => request<{ share: ShareLinkDto | null }>(`projects/${projectId}/share`),
  createProjectShare: (projectId: string, outputId?: string, expireDays = 7) =>
    request<ShareLinkDto>(`projects/${projectId}/share`, { method: 'POST', body: { outputId, expireDays } }),
  disableShare: (code: string) => request<{ ok: boolean }>(`shares/${code}`, { method: 'DELETE' }),
  /* 公开页：即使本地存着 token 也不带（分享页对任何身份都一样） */
  sharedPage: (code: string) => request<SharedPage>(`s/${code}`, { anonymous: true }),

  /* ========== [v274] 系列剧 + 资产跨项目复用 ==========
     系列只是分组（不参与权限）；复用是「拷行 + 共用图片 URL」，删文件由服务端判断还有没有人用。 */
  series: () => request<SeriesResp>('series'),
  createSeries: (name: string, description = '') =>
    request<SeriesDto>('series', { method: 'POST', body: { name, description } }),
  updateSeries: (id: string, name: string, description = '') =>
    request<SeriesDto>(`series/${id}`, { method: 'PUT', body: { name, description } }),
  deleteSeries: (id: string) => request<{ ok: boolean }>(`series/${id}`, { method: 'DELETE' }),
  projectSeries: (projectId: string) => request<ProjectSeries>(`projects/${projectId}/series`),
  setProjectSeries: (projectId: string, seriesId: string | null) =>
    request<ProjectSeries>(`projects/${projectId}/series`, { method: 'PUT', body: { seriesId } }),
  /** 同系列的其它项目 id —— 复用对话框用来把「上一季」排到最前并默认选中 */
  seriesSiblings: (projectId: string) => request<{ ids: string[] }>(`projects/${projectId}/series-siblings`),
  reuseCandidates: (sourceProjectId: string) =>
    request<ReusableAssetsResp>(`assets/reuse-candidates?source_project_id=${sourceProjectId}`),
  reuseAssets: (targetProjectId: string, sourceProjectId: string, assetIds: string[]) =>
    request<AssetReuseResp>('assets/reuse', {
      method: 'POST',
      body: { targetProjectId, sourceProjectId, assetIds },
    }),

  providers: () => request<{ providers: ModelProvider[] }>('providers'),

  /* ========== 项目 ========== */
  /* [v274] 支持搜索/筛选/排序：参数全部可选，不传等价于原来的「按创建时间倒序」。
     过滤放在服务端做（`background` 等长文本也在可搜范围内，且将来「成员可见项目」
     的可见性判定必须和过滤在同一处，否则前端会拿到不该看的行）。 */
  projects: (params?: {
    keyword?: string;
    status?: string;
    type?: string;
    sort?: 'createdAt' | 'updatedAt' | 'name';
    order?: 'asc' | 'desc';
  }) => {
    const qs = new URLSearchParams();
    if (params?.keyword) qs.set('keyword', params.keyword);
    if (params?.status) qs.set('status', params.status);
    if (params?.type) qs.set('type', params.type);
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.order) qs.set('order', params.order);
    const q = qs.toString();
    return request<{ projects: Project[] }>(`projects${q ? `?${q}` : ''}`);
  },

  createProject: (name: string, type: Project['type'], totalEpisodes?: number, aspectRatio?: string, videoResolution?: string, needScript?: boolean) =>
    request<{ project: Project }>('projects', { method: 'POST', body: { name, type, totalEpisodes, aspectRatio, videoResolution, needScript } }),

  project: (id: string) => request<{ project: Project }>(`projects/${id}`),

  updateProject: (id: string, patch: Partial<Project>) =>
    request<{ project: Project }>(`projects/${id}`, { method: 'PUT', body: patch }),

  deleteProject: (id: string) => request<{ ok: boolean }>(`projects/${id}`, { method: 'DELETE' }),

  /* ========== 集 / 幕 / 分镜（四级层级） ========== */
  projectEpisodes: (projectId: string, opts?: { signal?: AbortSignal }) =>
    request<{ episodes: Episode[] }>(`projects/${projectId}/episodes`, opts),

  createEpisode: (projectId: string, body?: Partial<Pick<Episode, 'title' | 'logline' | 'coreConflict' | 'positioning'>>) =>
    request<{ episode: Episode }>(`projects/${projectId}/episodes`, { method: 'POST', body }),

  updateEpisode: (epId: string, patch: Partial<Pick<Episode, 'episodeNo' | 'title' | 'logline' | 'coreConflict' | 'positioning'>> & { reorderList?: string[] }) =>
    request<{ episode?: Episode; episodes?: Episode[] }>(`episodes/${epId}`, { method: 'PUT', body: patch }),

  deleteEpisode: (epId: string) =>
    request<{ ok: boolean }>(`episodes/${epId}`, { method: 'DELETE' }),

  createScene: (body: Partial<Scene> & { episodeId: string }) =>
    request<{ scene: Scene }>('scenes', { method: 'POST', body }),

  updateScene: (sceneId: string, patch: Partial<Scene>) =>
    request<{ scene: Scene }>(`scenes/${sceneId}`, { method: 'PUT', body: patch }),

  deleteScene: (sceneId: string) =>
    request<{ ok: boolean }>(`scenes/${sceneId}`, { method: 'DELETE' }),

  projectShots: (projectId: string, opts?: { signal?: AbortSignal }) =>
    request<{ shots: Shot[] }>(`shots?project_id=${projectId}`, opts),

  createShot: (body: Partial<Shot> & { projectId: string; sceneId?: string }) =>
    request<{ shot: Shot }>('shots', { method: 'POST', body }),
  /* v41(任务3): 分镜生成弹窗参数化
     [v139] 时长三层：targetDuration=剧集总时长；shotAvg/shotMax=每个分镜；lensAvg/lensMax=每个镜头 */
  generateShots: (projectId: string, opts?: {
    episodeId?: string;
    targetDuration?: number;
    dialogueSpeed?: number;
    shotAvgDuration?: number;
    shotMaxDuration?: number;
    lensAvgDuration?: number;
    lensMaxDuration?: number;
    shotCountLimit?: number;
    customShotCount?: number;
    model?: string;
    prompt?: string;
    taskId?: string;
  }) =>
    request<{ success: boolean; credits: number; tokens: number; balance: number; count: number; episodeId?: string; simulated?: boolean; warning?: string; shots: Shot[] }>('shots/generate', { method: 'POST', body: { projectId, ...opts } }),

  /* [v273] 分镜生成前的时长估算：纯算术，不调模型、不扣积分。
     打开生成弹窗时调一次，把「这集剧本到底多长」摊开给用户看 ——
     此前只能等成片做出来才发现「设了 60 秒、实际 4 分钟」。
     语速和分镜目标时长会改变结果（分镜数影响动作留白），所以一起传。 */
  estimateShotsDuration: (projectId: string, opts?: {
    episodeId?: string;
    dialogueSpeed?: number;
    shotAvgDuration?: number;
    targetDuration?: number;
  }) => {
    const q = new URLSearchParams({ project_id: projectId });
    if (opts?.episodeId) q.set('episode_id', opts.episodeId);
    if (opts?.dialogueSpeed) q.set('dialogue_speed', String(opts.dialogueSpeed));
    if (opts?.shotAvgDuration) q.set('shot_avg', String(opts.shotAvgDuration));
    if (opts?.targetDuration) q.set('target_duration', String(opts.targetDuration));
    return request<DurationEstimate>(`shots/duration-estimate?${q.toString()}`);
  },

  updateShot: (shotId: string, patch: Partial<Shot>) =>
    request<{ shot: Shot }>(`shots/${shotId}`, { method: 'PUT', body: patch }),

  deleteShot: (shotId: string) =>
    request<{ ok: boolean }>(`shots/${shotId}`, { method: 'DELETE' }),

  generateScript: (projectId: string, opts?: { theme?: string; genre?: string; totalEpisodes?: number; model?: string; continuation?: boolean; autoAsset?: boolean; assetModel?: string }) =>
    request<{ success: boolean; credits: number; tokens: number; balance: number; totalEpisodes: number; actualEpisodes: number; episodes: Episode[]; autoAssetStarted?: boolean; autoAssetWarning?: string }>('script/generate', { method: 'POST', body: { projectId, ...opts } }),
  /* v45(任务2): 批量生成单批（分批续写，便于前端实时进度）
     v52: 支持 autoAsset（是否自动生成资产）+ assetModel（自动资产生成的图像模型）
     [v182][bugfix] 新增 taskId 透传：后端 ScriptGenService.generate() 是「有 taskId 才接管
       script_tasks 状态回写」。此前前端只调 PATCH 收尾，一旦生成请求中断（长响应被截断/
       tab 失焦），收尾永远不执行 → 任务卡死 running、updated_at 冻住（用户实测「剧本生成
       完了任务没结束」）。带上 taskId 后，后端在写库成功那一刻自己把状态改 done，
       不再依赖前端这次 HTTP 往返是否活着。 */
  generateScriptBatch: (projectId: string, opts: { model?: string; continuation: boolean; count: number; autoAsset?: boolean; assetModel?: string; taskId?: string }) =>
    request<{ success: boolean; totalEpisodes: number; actualEpisodes: number; episodes: Episode[]; autoAssetStarted?: boolean; autoAssetWarning?: string; running?: boolean; taskId?: string }>('script/generate', { method: 'POST', body: { projectId, model: opts.model, continuation: opts.continuation, totalEpisodes: opts.count, autoAsset: opts.autoAsset, assetModel: opts.assetModel, taskId: opts.taskId } }),
  /* v37(任务1): 批量重排幕顺序（替代前端串行 N 次 updateScene） */
  reorderScenes: (episodeId: string, sceneIds: string[]) =>
    request<{ scenes: Scene[] }>('scenes/reorder', { method: 'POST', body: { episodeId, sceneIds } }),
  /* [v173-需求5] 剧集重写：真实 LLM 重写指定集并落库。
     此前前端调 callModel('script') 只走了通用扣费端点，后端无重写逻辑 → 只扣钱、内容不变。 */
  rewriteEpisode: (projectId: string, episodeId: string, opts?: { model?: string }) =>
    request<{ success: boolean; credits: number; balance: number; episodeId: string; episodeNo: number; sceneCount: number; simulated: boolean; warning?: string }>('script/episodes/rewrite', { method: 'POST', body: { projectId, episodeId, model: opts?.model } }),
  /* v32: 剧本导入（multipart 上传 .docx/.md/.txt，后端解析入库）
     [v255] autoAssets 可选：只有显式传 true/false 才带 auto_assets 字段。
     不传时后端 defaultValue=true —— 剧本页行为与历史完全一致（零回归）。
     助手侧按用户在确认卡上的勾选显式传值，避免「勾不勾都生图」。 */
  importScript: (projectId: string, file: File, autoAssets?: boolean) => {
    const fd = new FormData();
    fd.append('project_id', projectId);
    if (typeof autoAssets === 'boolean') fd.append('auto_assets', String(autoAssets));
    fd.append('file', file);
    return request<{ success: boolean; totalEpisodes: number; totalScenes: number; episodes: Episode[]; autoAssetStarted?: boolean; autoAssetWarning?: string; errors?: { line: number; reason: string }[] }>('script/import', { method: 'POST', body: fd, headers: {} });
  },
  /* [v275] 两段式导入：preview 只识别不落库（可能调大模型，10~60s），commit 才写库。
     preview 把完整结构放在 body 里返回，commit 时原样交回 —— 后端不存会话，
     服务重启/多实例都不影响，也方便以后支持「预览里手改两行再导入」。 */
  importScriptPreview: (projectId: string, file: File) => {
    const fd = new FormData();
    fd.append('project_id', projectId);
    fd.append('file', file);
    return request<ScriptPreviewResp>('script/import/preview', { method: 'POST', body: fd, headers: {} });
  },
  /** [v279] 粘贴文字导入的识别预览：与文件导入走同一条识别链，只是原文从请求体来 */
  importScriptPreviewText: (projectId: string, text: string) =>
    request<ScriptPreviewResp>('script/import/preview-text', { method: 'POST', body: { projectId, text } }),
  importScriptCommit: (req: ScriptCommitReq) =>
    request<{ success: boolean; totalEpisodes: number; totalScenes: number; episodes: Episode[]; autoAssetStarted?: boolean; autoAssetWarning?: string; errors?: { line: number; reason: string }[] }>('script/import/commit', { method: 'POST', body: req }),
  /* [B6] 视频拆解（外链/上传 → 预览 → 确认落库） */
  videoReverseUpload: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{ ok: boolean; uploadToken: string; fileName: string; sizeBytes: number; message?: string }>('video-reverse/upload', { method: 'POST', body: fd, headers: {} });
  },
  /* [v164] preview 补 taskId：**由前端预生成**并随请求提交。
     为什么要前端定 id：拆解任务现在落 script_tasks 并出现在右侧任务中心，前端要能在
     HTTP 返回前就本地乐观插入一条任务卡（用户要求「毫秒级出现」）；id 由后端生成的话
     前端无法预知 key，只能等轮询回来才显示。
     [v164] 响应补 projectId：任务卡点击要跳到「剧本编辑页」，此处是唯一能拿到目标项目的时机。 */
  /* [v165-优化点2] preview 补落库参数（styleId / projectType / aspectRatio / totalEpisodes /
     autoLastStage / autoVideoModel / autoResolution）：
     用户原话「视频拆解完成之后，不需要再弹那个视频拆解的框再让用户确认」——
     发起时填的这些内容就是最终口径，后端拆解跑完**自动落库**，不再回调 commit 要求二次确认。
     （commit 接口保留，作为自动落库失败时的降级重试入口。） */
  videoReversePreview: (payload: { source: 'link' | 'upload'; link?: string; uploadToken?: string; projectId?: string; projectName?: string; taskId?: string; projectType?: string; aspectRatio?: string; totalEpisodes?: number; styleId?: string; autoLastStage?: string; autoVideoModel?: string; autoResolution?: string }) =>
    request<{ ok: boolean; taskId: string; message?: string; projectId?: string }>('video-reverse/preview', { method: 'POST', body: payload }),
  videoReverseTask: (taskId: string) =>
    request<VideoReverseTaskResp>(`video-reverse/task/${encodeURIComponent(taskId)}`),
  /* [v169] 拆解失败重试：**复用同一条任务**（taskId 不变）重新拆解。
     用户原话「还有就是视频拆解失败的时候，右侧的任务希望有个按钮可以重试」，
     关键诉求是**不用重新粘贴链接**（链接丢了就找不回来）。
     来源参数必须由前端回传：script_tasks 表没有来源列，后端内存态（tasks/uploads）
     进程重启即丢 → 只有前端 localStorage 持久化的那份可用（见 videoReverseRetryParams）。 */
  videoReverseRetry: (taskId: string, payload: { source: 'link' | 'upload'; link?: string; uploadToken?: string; projectId?: string; projectName?: string; projectType?: string; aspectRatio?: string; totalEpisodes?: number; styleId?: string; autoLastStage?: string; autoVideoModel?: string; autoResolution?: string }) =>
    request<{ ok: boolean; taskId: string; message?: string; projectId?: string }>(`video-reverse/retry/${encodeURIComponent(taskId)}`, { method: 'POST', body: payload }),
  /* [v162] commit 补 projectType/aspectRatio/totalEpisodes：
     用户优化点1/12「导入视频下面填写项目的时候，要有新建项目的那些信息」（题材 + 画面比例 + 集数）。
     [v163-需求4] 再补 autoLastStage/autoVideoModel/autoResolution：
     落库后自动起一键生成流水线，只跑到 autoLastStage 为止（起点由后端固定为 asset）。 */
  videoReverseCommit: (payload: { taskId: string; projectId?: string; projectName?: string; projectType?: string; aspectRatio?: string; totalEpisodes?: number; autoLastStage?: string; autoVideoModel?: string; autoResolution?: string }) =>
    request<{ ok: boolean; projectId: string; episodes: number; scenes: number; shots: number; assets: number; message?: string; episodeId?: string | null; pipelineId?: string | null }>('video-reverse/commit', { method: 'POST', body: payload }),

  /* ==================== [v237] 口播视频生成 ====================
     与视频拆解的区别：这条链路**没有项目上下文**（用户先出提示词、之后才填项目名），
     所以上传/裁剪/时间轴都不能走带 project_id 的老接口（会 400「缺少 project_id」），
     后端另给了一组只校验登录态的 /narration/* 平行端点。 */
  /* [v242] refKinds 的 age：人物专用年龄段（后端据此建「年龄段」节点） */
  narrationPrompt: (payload: { sourceKind: 'upload' | 'link'; sourceUrl: string; refImages: string[]; segmentSeconds: 15 | 30; refKinds?: { index: number; kind: string; name: string; age?: string }[] }) =>
    request<{ taskId: string }>('narration/prompt', { method: 'POST', body: payload }),
  /* 轮询任务：done 时带 resultPrompt（含「片段1：」…）+ fragmentCount */
  narrationTask: (taskId: string) =>
    request<NarrationTaskDto>(`narration/task/${encodeURIComponent(taskId)}`),
  /* [v239] 右侧任务栏列表（最近 30 条，轻量：不含 resultPrompt 全文）。
     用户要求「点击生成提示词之后，右侧任务栏立马出现任务」——
     光靠前端乐观插入不行：任务中心每轮轮询重建整份列表，本地条目会被冲掉。 */
  narrationTasks: () =>
    request<{ tasks: NarrationTaskBriefDto[] }>('narration/tasks'),
  /* [v239] 取消 / 重试（任务卡上的两个按钮）。取消不退款（本功能不计费）；
     重试复用同一行 + 同一份素材，前端不用回传任何来源参数。 */
  narrationCancel: (taskId: string) =>
    request<{ stopped: boolean }>(`narration/task/${encodeURIComponent(taskId)}/cancel`, { method: 'POST', body: {} }),
  narrationRetry: (taskId: string) =>
    request<{ taskId: string }>(`narration/task/${encodeURIComponent(taskId)}/retry`, { method: 'POST', body: {} }),
  /* 下一步：按「片段N」落成 项目 + 1 集 + 1 幕 + N 分镜。
     needScript 显式传 false（用户要求默认「不需要剧本」）—— 与新建项目弹窗的默认值相反，
     不靠后端 null 兜底，避免两边口径漂移。 */
  narrationCommit: (payload: { taskId: string; projectName: string; totalEpisodes: number; styleId: string; aspectRatio: string; videoResolution: string; needScript: boolean }) =>
    request<{ projectId: string; shotCount: number; fragmentCount: number }>('narration/commit', { method: 'POST', body: payload }),
  /* [v240] 参考图分类（弹窗内「下一步」触发，不关窗）：先把图交模型分类，用户确认后才生成提示词 */
  narrationClassify: (payload: { refImages: string[]; thumbImages: string[] }) =>
    request<{ taskId: string }>('narration/classify', { method: 'POST', body: payload }),
  narrationClassifyTask: (taskId: string) =>
    request<NarrationClassifyDto>(`narration/classify/${encodeURIComponent(taskId)}`),
  /* [v266] 跳舞复刻落库：建「项目 + 1 集 + 1 幕 + 1 分镜」。
     上传/解析/分类全部复用上面的 narration*，**只有落库这一步单开**（要挂参考视频 + 写复刻模式）。
     幂等：同一段参考视频 2 分钟内重复提交返回同一项目，idempotent=true。 */
  /* [v269] depthVideoUrl = 深度动捕产物（实际下发给模型的那一份）；不传/空串时后端回落 referenceVideoUrl。
     referenceVideoUrl 仍是原始视频：UI 回放、2 分钟幂等键、以及「保留音乐」的音轨来源都靠它。 */
  danceCommit: (payload: { characterImageUrl: string; characterName: string; characterAge: string; referenceVideoUrl: string; durationSec: number; projectName: string; aspectRatio: string; videoResolution: string; replicaMode: 'standard' | 'enhance'; keepAudio: boolean; depthVideoUrl?: string }) =>
    request<{ projectId: string; shotId: string; idempotent: boolean }>('dance/commit', { method: 'POST', body: payload }),
  /* [v240] 上传返回原图 + 缩略图（分类用缩略图省 token，生成提示词仍用原图） */
  narrationUploadImage: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{ url: string; thumbUrl: string }>('narration/upload-image', { method: 'POST', body: fd, headers: {} });
  },
  narrationUploadVideo: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{ url: string }>('narration/upload-video', { method: 'POST', body: fd, headers: {} });
  },
  /* [v245] 分享链接解析：后端 解析→下载→转存 后返回可播放 URL。
     耗时不可控（冷启动解析抖音页 ≈40s），调用方必须给「解析中」态并禁止重复提交。

     [v290] async=true 时后端只做 resolve+download（约 1 秒）就返回，转存丢到后台：
       - previewUrls：抖音 CDN 直链，前端用 fetchDouyinPreview 取成 blob 立刻能播
       - url 为空串，靠 storeTaskId 轮询 narrationResolveStore 换正式地址
     原因：云端主站出网带宽只有 ~1Mbps（实测 10.79MB 传 MinIO 要 76~92 秒），
     同步转存等于让用户干等一分半；异步之后用户 1~3 秒就能看到画面。 */
  narrationResolveLink: (url: string, opts?: { async?: boolean }) =>
    request<{
      url: string;
      title: string;
      author: string;
      durationMs: number;
      previewUrls?: string[];
      storeTaskId?: string;
      storeStatus?: 'storing' | 'done' | 'failed';
    }>(`narration/resolve-link${opts?.async ? '?async=true' : ''}`, {
      method: 'POST', body: { url },
    }),
  /** [v290] 查后台转存进度；status='unknown' 表示任务已过期或后端重启过 → 调用方应让用户重新解析 */
  narrationResolveStore: (taskId: string) =>
    request<{ status: 'storing' | 'done' | 'failed' | 'unknown'; url: string; error: string }>(
      `narration/resolve-link/store/${taskId}`,
    ),
  narrationTimeline: (url: string, count = 12) =>
    request<{ duration: number; count: number; spriteUrl: string }>('narration/video-timeline', {
      method: 'POST', body: { url, count },
    }),
  narrationTrim: (url: string, start: number, end: number) =>
    request<{ url: string; duration: number }>('narration/trim-video', {
      method: 'POST', body: { url, start, end },
    }),
  /* v32: 下载剧本导入模板（.docx 二进制） */
  downloadScriptTemplate: async (): Promise<void> => {
    const token = tokenStore.get();
    const res = await fetch(`${BASE}/script/template`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) throw new ApiError(res.status, '模板下载失败，请稍后重试');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '映剧AI剧本导入模板.docx';
    a.click();
    URL.revokeObjectURL(url);
  },
  /* [v274] 导出剧本为 Word。文件名优先用后端 Content-Disposition 里的 filename*（含项目名），
     拿不到再退回本地兜底名 —— 浏览器对非 ASCII 文件名的处理各家不一，别硬拼。 */
  exportScriptDocx: async (projectId: string, episodeIds?: string[]): Promise<void> => {
    const token = tokenStore.get();
    const qs = episodeIds && episodeIds.length ? `?episodeIds=${encodeURIComponent(episodeIds.join(','))}` : '';
    const res = await fetch(`${BASE}/projects/${projectId}/script/export${qs}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, '剧本导出失败，请稍后重试');
    const cd = res.headers.get('Content-Disposition') || '';
    const m = /filename\*=UTF-8''([^;]+)/i.exec(cd);
    let name = '剧本.docx';
    if (m?.[1]) {
      try { name = decodeURIComponent(m[1]); } catch { /* 保持兜底名 */ }
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  },
  listAssets: (scope: 'my' | 'public' | 'all', kind?: AssetKind, projectId?: string, roleId?: string) =>
    request<{ assets: Asset[] }>(`assets?scope=${scope}${kind ? `&kind=${encodeURIComponent(kind)}` : ''}${projectId ? `&project_id=${encodeURIComponent(projectId)}` : ''}${roleId ? `&role_id=${encodeURIComponent(roleId)}` : ''}`),
  /* [v153b] 项目内「资产图 url → 名称/类型」轻量索引：视频制作面板回显参考图时精确分组用 */
  refAssetIndex: (projectId?: string) =>
    request<{ items: { url: string; assetId: string; name: string; kind: string }[] }>(
      `assets/ref-index${projectId ? `?project_id=${encodeURIComponent(projectId)}` : ''}`),
  /* [v219] 人物造型三级树（角色 → 年龄段 → 造型，每个造型只带已批准的那张图）：
     视频制作「添加人物造型」全屏选择器用，替代原来只能选根角色封面一张的平铺列表 */
  personTree: (projectId?: string) =>
    request<{ roles: PersonRole[] }>(
      `assets/person-tree${projectId ? `?project_id=${encodeURIComponent(projectId)}` : ''}`),
  createAsset: (a: { kind: AssetKind; name: string; description?: string; imageUrl?: string; tags?: string[]; visibility: 'private' | 'public'; projectId?: string; model?: string; roleId?: string; ageCode?: string; ageName?: string }) =>
    request<{ asset: Asset } & { generated?: boolean; simulated?: boolean; warning?: string }>('assets', { method: 'POST', body: a }),
  /* [v73] 资产图片历史（一个资产多张生成图） */
  listAssetImages: (assetId: string) =>
    request<{ images: AssetImage[] }>(`assets/${assetId}/images`),
  /* [v76r] 角色树内「已批准」的图片（= 各年龄段主造型）：卡片「全屏查看」用 */
  listApprovedImagesTree: (assetId: string) =>
    request<{ images: AssetImage[] }>(`assets/${assetId}/approved-images`),
  /* [v76s] 资产树内全部图片（含子级年龄/造型）：工作台左侧「生成记录」用 */
  listImagesTree: (assetId: string) =>
    request<{ images: AssetImage[] }>(`assets/${assetId}/images-tree`),
  /* [v227] 资产组合「任务提交」：把选中资产图拼成一张新图，落成该资产的一条图片历史。
     纯拼接（不调模型、不扣积分）。 */
  composeAssetImages: (assetId: string, body: { assetIds?: string[]; imageUrls?: string[] }) =>
    request<{ ok: boolean; image: AssetImage; count: number; message: string }>(
      `assets/${assetId}/compose`, { method: 'POST', body }),

  /* [v228] 造型反推：把选中的造型图喂给图像模型，反推出 服饰/发型/鞋子 三张**透明底单品图**并写回
     本资产的参考图配置。三类并行，约 25~45s；每个类目扣一次单张出图积分（失败类目后端已退款）。
     categories 不传 = 三类全做；model 不传 = 用后台默认图像模型。 */
  /* [v230] 造型反推改为**异步任务**：接口毫秒级返回 taskId + 子任务清单（服饰/发型/鞋子），
     三类在后台**并行**出图，进度与结果看任务中心（listAssetGenerationTasks 的 children）。
     返回结构由原来的「同步 items 结果」改为「任务回执」——两套并存必然走岔，故整体替换。 */
  /* [v232] 源二选一：`sourceLookId`=资产库里的造型；`sourceImageUrl`=用户刚上传的一张图
     （前端先 uploadAssetRefImage 拿到 URL）。两个都给时后端以上传图为准。 */
  reverseLook: (assetId: string, body: { sourceLookId?: string; sourceImageUrl?: string; model?: string; categories?: string[] }) =>
    request<{
      ok: boolean;
      message: string;
      taskId: string;
      total: number;
      costPerImage: number;
      balance: number;
      children: { kind: string; name: string }[];
    }>(`assets/${assetId}/reverse-look`, { method: 'POST', body }),

  /* ---------------- [v77] 视觉风格 ---------------- */
  /** 列表：scope=system 系统预设 | user 我的风格 | all 系统+我的（[v280] 面板分类 Tab 用这一档，
      一次请求拿到全量才能让「全部」的数量与各分类数量对得上，避免两次请求之间状态不一致） */
  listVisualStyles: (scope: 'system' | 'user' | 'all') =>
    request<{ styles: VisualStyle[] }>(`visual-styles?scope=${scope}`),
  /** 新建我的风格（name 必填，definition/imageUrl/styleCategory 可选） */
  createVisualStyle: (body: { name: string; definition?: string; imageUrl?: string; styleCategory?: string }) =>
    request<VisualStyle>('visual-styles', { method: 'POST', body }),
  deleteVisualStyle: (id: string) =>
    request<{ ok: boolean; affected: number }>(`visual-styles/${id}`, { method: 'DELETE' }),
  /** 某项目（不传 = 个人资产库）当前选中的风格 */
  getVisualStyleSelection: (projectId?: string) =>
    request<{ projectId: string; styleId: string; styleName: string; definition: string }>(
      `visual-styles/selection${projectId ? `?project_id=${encodeURIComponent(projectId)}` : ''}`,
    ),
  /** 设置某项目选中的风格（styleId 传空 = 取消） */
  setVisualStyleSelection: (body: { projectId?: string; styleId: string }) =>
    request<{ projectId: string; styleId: string; styleName: string; definition: string }>('visual-styles/selection', {
      method: 'PUT',
      body,
    }),
  /* ---------------- [v78] admin 系统风格库 + 任务提示词模板 ---------------- */
  /** 系统风格列表（scope=system 全部） */
  adminListVisualStyles: () => request<{ styles: VisualStyle[] }>('admin/visual-styles'),
  /** 新建系统风格 */
  adminCreateVisualStyle: (body: { name: string; definition?: string; imageUrl?: string; sortNo?: number; styleCategory?: string }) =>
    request<VisualStyle>('admin/visual-styles', { method: 'POST', body }),
  /** 更新系统风格 */
  adminUpdateVisualStyle: (id: string, body: { name: string; definition?: string; imageUrl?: string; sortNo?: number; styleCategory?: string }) =>
    request<VisualStyle>(`admin/visual-styles/${id}`, { method: 'PUT', body }),
  /** 删除系统风格 */
  adminDeleteVisualStyle: (id: string) =>
    request<{ ok: boolean; affected: number }>(`admin/visual-styles/${id}`, { method: 'DELETE' }),
  /** AI 生成系统风格封面图（model_code 可选），成功回填 image_url */
  adminGenerateStyleImage: (id: string, modelCode?: string) =>
    request<{ ok: boolean; imageUrl: string; reason?: string }>(`admin/visual-styles/${id}/generate-image`, {
      method: 'POST',
      body: { model_code: modelCode },
    }),
  /** admin 上传图片（无项目归属校验，风格封面等用） */
  adminUploadImage: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{ url: string }>('admin/upload-image', { method: 'POST', body: fd });
  },
  /* ===== [v236c] 系统音色库 =====
     一个音色 = 名字 + 参考音频。用户端只读 presets()（只回启用且有音频的）；
     admin 侧是全量增删改。唯一的消费端是资产管理里「年龄段 → 音色」弹窗，
     选中后调 applyAssetVoicePreset 把音频挂到该年龄段资产上。 */
  voicePresets: () => request<{ items: VoicePreset[] }>('voices/presets'),
  /** 把系统音色的音频套到某个年龄段资产上（后端写 assets.voice_url 并启用） */
  applyAssetVoicePreset: (assetId: string, presetId: string) =>
    request<Asset>(`assets/${assetId}/voice-preset`, { method: 'POST', body: { presetId } }),
  adminListVoicePresets: () => request<{ items: VoicePreset[] }>('admin/voice-presets'),
  adminCreateVoicePreset: (body: VoicePresetSaveBody) =>
    request<VoicePreset>('admin/voice-presets', { method: 'POST', body }),
  adminUpdateVoicePreset: (id: string, body: VoicePresetSaveBody) =>
    request<VoicePreset>(`admin/voice-presets/${id}`, { method: 'PUT', body }),
  adminDeleteVoicePreset: (id: string) =>
    request<{ ok: boolean; affected: number }>(`admin/voice-presets/${id}`, { method: 'DELETE' }),
  /** admin 上传音色参考音频（mp3/wav/m4a/aac/ogg，≤20MB，≥2 秒，超 5 秒自动截断） */
  adminUploadAudio: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{ url: string }>('admin/upload-audio', { method: 'POST', body: fd });
  },
  /** 提示词模板列表（node 可选过滤） */
  adminListPromptTemplates: (node?: string, purpose?: string) =>
    request<{ items: PromptTemplate[] }>(`admin/prompt-templates${node ? `?node=${encodeURIComponent(node)}` : ''}${purpose ? `${node ? '&' : '?'}purpose=${encodeURIComponent(purpose)}` : ''}`),
  /** 新建提示词模板 */
  adminCreatePromptTemplate: (body: { node: string; purpose?: string; name: string; template: string; enabled?: number; sortNo?: number }) =>
    request<PromptTemplate>('admin/prompt-templates', { method: 'POST', body }),
  /** 更新提示词模板 */
  adminUpdatePromptTemplate: (id: string, body: { node: string; purpose?: string; name: string; template: string; enabled?: number; sortNo?: number }) =>
    request<PromptTemplate>(`admin/prompt-templates/${id}`, { method: 'PUT', body }),
  /** 删除提示词模板 */
  adminDeletePromptTemplate: (id: string) =>
    request<{ ok: boolean; affected: number }>(`admin/prompt-templates/${id}`, { method: 'DELETE' }),
  /* ---------------- [v271] skill 库 ---------------- */
  /* 与提示词模板的分工：模板=一节点一条（管结构），skill=一节点可挂多条（管口径）。
     列表不返回 body（几十条正文几百 KB），编辑时用 adminSkillDetail 取。 */
  adminListSkills: (node?: string) =>
    request<{ items: AiSkill[] }>(`admin/skills${node ? `?node=${encodeURIComponent(node)}` : ''}`),
  adminSkillDetail: (id: string) =>
    request<SkillDetail>(`admin/skills/${id}`),
  adminCreateSkill: (body: SkillSaveBody) =>
    request<AiSkill>('admin/skills', { method: 'POST', body }),
  adminUpdateSkill: (id: string, body: SkillSaveBody) =>
    request<AiSkill>(`admin/skills/${id}`, { method: 'PUT', body }),
  adminDeleteSkill: (id: string) =>
    request<{ ok: boolean; affected: number }>(`admin/skills/${id}`, { method: 'DELETE' }),
  /* 导入 .md：前端读文件文本后 POST，不走 multipart（Windows 下中文文件名容易乱码） */
  adminImportSkill: (body: { filename: string; content: string; node: string }) =>
    request<AiSkill>('admin/skills/import', { method: 'POST', body }),
  /* 保存前校验：errors 阻塞保存，warnings 只提示 */
  adminValidateSkill: (body: { id?: string; node: string; body: string }) =>
    request<SkillValidateResult>('admin/skills/validate', { method: 'POST', body }),
  adminRollbackSkill: (id: string, versionId: string) =>
    request<AiSkill>(`admin/skills/${id}/rollback/${versionId}`, { method: 'POST' }),
  /* 项目级绑定：PUT 是全量覆盖，传空数组 = 清空回到全局默认 */
  projectSkills: (projectId: string) =>
    request<{ skillIds: string[] }>(`projects/${projectId}/skills`),
  bindProjectSkills: (projectId: string, skillIds: string[]) =>
    request<{ skillIds: string[] }>(`projects/${projectId}/skills`, { method: 'PUT', body: { skillIds } }),
  /* ---------------- [v184] 剧本生成五阶段工作流 ---------------- */
  /* 阶段清单（含停用项）。提示词正文不在这里返回 —— 按 promptNode 去 adminListPromptTemplates 取，
     保证同一份提示词只有一处真相（避免内联后两处对不上）。 */
  adminListWorkflowStages: () =>
    request<{ stages: WorkflowStage[] }>('admin/script-workflow/stages'),
  /* 更新某阶段：只传要改的字段（null/undefined 的字段后端保持原值） */
  adminUpdateWorkflowStage: (id: string, body: { stageName?: string; stageDesc?: string; sortNo?: number; enabled?: number; modelCode?: string; perEpisode?: number }) =>
    request<WorkflowStage>(`admin/script-workflow/stages/${id}`, { method: 'PUT', body }),
  /* [v73] 对某张资产图片批准/拒绝（批准会同时设为资产封面） */
  reviewAssetImage: (assetId: string, imageId: string, status: 'approved' | 'rejected') =>
    request<AssetImage>(`assets/${assetId}/images/${imageId}/review`, { method: 'POST', body: { status } }),
  /* [v162] 资产「一键审核」：一次批准/拒绝多个资产的草稿图。
     items 传 [{assetId, imageId?}]，imageId 省略时后端自动挑该资产当前应审的那张图
     （优先已定稿 → 候选 → 草稿），适合「资产一键生成完，批量过一遍」的场景。 */
  reviewAssetsBatch: (items: { assetId: string; imageId?: string }[], status: 'approved' | 'rejected') =>
    request<{ ok: boolean; total: number; done: number; skipped: number; failed: string[] }>('assets/review-batch', { method: 'POST', body: { items, status } }),
  /* [v73b] 上传图片替换资产主图（新增一条 upload 历史，资产回落草稿）
     注意：后端返回的是裸 AssetDto（不是 {asset} 包装），别按包装解包 */
  uploadAssetImage: (assetId: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<Asset>(`assets/${assetId}/image`, { method: 'POST', body: fd });
  },
  /* [v217] 年龄段音色：上传参考音频（后端校验 ≥2 秒、超 5 秒自动截断）/ 删除音色
     返回裸 AssetDto（与 uploadAssetImage 一致，别按 {asset} 解包） */
  uploadAssetVoice: (assetId: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<Asset>(`assets/${assetId}/voice`, { method: 'POST', body: fd });
  },
  clearAssetVoice: (assetId: string) =>
    request<Asset>(`assets/${assetId}/voice`, { method: 'DELETE' }),
  /* [v73m] 把某张图设为资产封面（「候选」按钮） */
  setAssetImageCover: (assetId: string, imageId: string) =>
    request<Asset>(`assets/${assetId}/images/${imageId}/set-cover`, { method: 'POST' }),
  /* [v73m] 删除某张图片记录（「拒绝」= 直接删除），返回剩余图片列表 */
  deleteAssetImage: (assetId: string, imageId: string) =>
    request<{ images: AssetImage[] }>(`assets/${assetId}/images/${imageId}`, { method: 'DELETE' }),
  /* [v127] 后端 PUT/PATCH /assets/{id} 返回的是裸 AssetDto（不是 {asset} 包装），
     调用方按裸 Asset 接收；别照 applyPublicAsset/cancelPublicAsset 的注释那样再解包一次。
     补丁里 projectId 传空串 = 取消归属（落 NULL → 全局我的素材）。 */
  updateAsset: (id: string, patch: Partial<Asset>) =>
    request<Asset>(`assets/${id}`, { method: 'PUT', body: patch }),
  /* [资产库增强] 单资产重生成（弹窗选模型/比例/可编辑描述）
     [v73d] 支持 imageUrls 参考图（人物 / 服饰 / 发型 / 鞋子等）
     [v74] 支持 resolution 图片分辨率（1K/2K/4K，默认 1K） */
  regenerateAsset: (id: string, opts?: { model?: string; description?: string; aspectRatio?: string; imageUrls?: string[]; resolution?: string }) =>
    request<{ asset: Asset; simulated?: boolean; warning?: string }>(`assets/${id}/regenerate`, { method: 'POST', body: { ...opts } }),
  /* [v73d] 上传参考图（不改主图，只返回地址，供生图时作为参考） */
  uploadAssetRefImage: (assetId: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{ url: string }>(`assets/${assetId}/reference-image`, { method: 'POST', body: fd });
  },
  /* [v68] 资产描述（AI 提示词）LLM 扩写 */
  expandAssetDescription: (id: string, model?: string) =>
    request<{ ok: boolean; expandedPrompt: string; credits: number; tokens: number; balance: number; providerName: string; simulated?: boolean; warning?: string }>(`assets/${id}/expand-description`, { method: 'POST', body: { model } }),
  /* [v69] AI 通读剧本生成角色描述（可选 chat 模型）
     [v187] 口径变更：后端生成成功后**立即落库**到 script.content.characterDescriptions，
     前端不再需要「生成完还要手动点保存」；返回结构不变。 */
  expandCharacterDescription: (projectId: string, req: { character: string; model?: string }) =>
    request<{ ok: boolean; character: string; description: string; credits: number; tokens: number; balance: number; providerName: string; simulated?: boolean; warning?: string }>(
      `script/characters/expand?project_id=${encodeURIComponent(projectId)}`,
      { method: 'POST', body: req }),
  /* [v187] 一键生成全部角色描述（异步任务：返回父任务 id，任务中心折叠出 N 个角色子任务）
     - 后端并行执行（并发 4）、每个角色一完成就落库 → 中途刷新不会丢
     - 前端按返回的 taskId 轮询父任务进度，并实时刷新项目以显示已落库的描述 */
  expandAllCharacterDescriptions: (projectId: string, req: { model?: string }) =>
    request<{ ok: boolean; taskId: string; total: number; modelName: string; message?: string | null }>(
      `script/characters/expand-all?project_id=${encodeURIComponent(projectId)}`,
      { method: 'POST', body: req }),
  deleteAsset: (id: string) => request<{ ok: boolean }>(`assets/${id}`, { method: 'DELETE' }),
  /* [v73o] 后端 apply-public/cancel-public 直接返回 AssetDto（非 {asset: Asset} 包装体），前端按裸 Asset 接收 */
  applyPublicAsset: (id: string) => request<Asset>(`assets/${id}/apply-public`, { method: 'POST' }),
  cancelPublicAsset: (id: string) => request<Asset>(`assets/${id}/cancel-public`, { method: 'POST' }),
  /* 当前用户可用模型（管理员配置下发，只读） */
  availableModels: (modelType?: string, providerId?: string) => {
    const params = new URLSearchParams();
    if (modelType) params.set('model_type', modelType);
    if (providerId) params.set('provider_id', providerId);
    const qs = params.toString();
    return request<{ models: CatalogModel[] }>(`models/available${qs ? `?${qs}` : ''}`);
  },
  /* v32: 资产批量自动生成（character/location/prop 三类，异步任务+轮询）
     [v162e-5] 返回加 createdAt/children：前端拿到后**立刻乐观插入任务树**（毫秒级出现），
     不必等下一次轮询（原先要等一个 HTTP 往返，体感几秒） */
  generateAssetsBatch: (projectId: string, opts?: { assetTypes?: string; model?: string; candidates?: { kind: string; name: string; desc: string }[] }) =>
    request<{
      success: boolean; taskId: string; total: number; warning?: string;
      createdAt?: string; children?: { kind: string; name: string }[];
    }>('assets/generate-batch', { method: 'POST', body: { projectId, ...opts } }),
  /* [v118] 资产抽取：从剧本提取 人物/场地/道具 只建记录（不生成图片、不扣积分、同步返回） */
  extractAssetsBatch: (projectId: string, candidates: { kind: string; name: string; desc: string }[]) =>
    request<{ success: boolean; count: number; skipped: number; created: string[]; duplicates: string[] }>('assets/extract-batch', { method: 'POST', body: { projectId, candidates } }),
  getAssetsBatchTask: (taskId: string) =>
    request<{ task: { id: string; status: string; total: number; done: number; failed: number; assets: { id: string; kind: string; name: string; status: string; imageUrl: string; error: string }[]; error: string; credits: number; balance: number } }>(`assets/generation-task/${taskId}`),
  /* v38(任务2): 项目可生成资产候选清单 + 资产生成任务列表 */
  getAssetCandidates: (projectId: string, types?: string) =>
    request<{ candidates: { kind: string; name: string; desc: string; existing: boolean }[] }>(`assets/auto-candidates?project_id=${encodeURIComponent(projectId)}${types ? `&types=${encodeURIComponent(types)}` : ''}`),
  listAssetGenerationTasks: (projectId?: string) =>
    request<{ tasks: { id: string; projectId: string; status: string; total: number; done: number; failed: number; credits: number; modelCode: string; modelName: string; assetTypes: string; error: string; createdAt: string; updatedAt: string;
      /* [v162e-5] 树形展开：projectName 显示「哪个项目」；children 是每张图明细（一次带全，展开零延迟） */
      projectName?: string; children?: { id: string; kind: string; name: string; status: string; error: string }[] }[] }>(`assets/generation-tasks${projectId ? `?project_id=${encodeURIComponent(projectId)}` : ''}`),
  /* [v162] 重试失败的资产生成任务：只把失败项重置为 pending 重跑，
     已成功的图不重复生成、不重复扣费（用户反馈「失败后只能整批重来，白花积分」） */
  retryAssetGenerationTask: (taskId: string) =>
    request<{ ok: boolean; task: { id: string; status: string; done: number; failed: number; total: number } }>(`assets/generation-tasks/${encodeURIComponent(taskId)}/retry`, { method: 'POST' }),
  /* [v162e-6] 重试**单个**失败子项（任务树里每张图右侧的「重试」）。
     用户原话「批量生成任务的一些子任务失败了，然后我要针对这个任务的子任务进行重试」——
     任务级重试只在整任务 failed 时才有入口，别的图还在跑时用不了；子项级随时可用。
     语义同任务级：只补跑这一张，已成功的不重复扣费。 */
  retryAssetGenerationItem: (taskId: string, itemId: string) =>
    request<{ ok: boolean; task: { id: string; status: string; done: number; failed: number; total: number } }>(
      `assets/generation-tasks/${encodeURIComponent(taskId)}/items/${encodeURIComponent(itemId)}/retry`, { method: 'POST' }),
  /* v40(任务2): 全局任务侧边栏——视频生成任务列表；status=all 返回全部历史（含 done/failed）
     [v58c] 加 startedAt：视频任务真实开始时间（video_started_at），旧数据为空串
     [v162] 加 episodeId/episodeNo/sceneId/sceneNo/lensCount：任务颗粒度细化到
            「E01·SC02·SB03（3 个镜头）」，并支持点击跳转到该分镜的制作页 */
  listVideoTasks: (status?: string) =>
    request<{ tasks: { id: string; projectId: string; shotNo: number; title: string; status: string; progress: number; model: string; updatedAt: string; videoUrl?: string; error?: string; createdAt?: string; startedAt?: string; episodeId?: string | null; episodeNo?: number | null; sceneId?: string | null; sceneNo?: number | null; lensCount?: number | null }[] }>(
      `video-tasks${status ? `?status=${encodeURIComponent(status)}` : ''}`, { method: 'GET' }),
  /* v43(任务4): 近期剧本生成调用日志，供全局任务侧边栏聚合 script 类型
     [v58c] 加 taskLabel：任务标题（剧本生成/分镜生成），不再用 modelName 充当标题
     [V9] 加 parentId：子任务（分镜镜头生成）指向父任务（分镜生成），任务中心据此折叠展示 */
  listScriptTasks: () =>
    request<{ tasks: { id: string; status: string; modelName: string; taskLabel?: string; parentId?: string | null; pipelineId?: string | null; projectId: string | null; total: number; done: number; currentStep: string; error: string; updatedAt: string; createdAt: string; failedEpisodes?: number[] | null }[] }>('script-tasks', { method: 'GET' }),
  /* v46(任务3): 剧本生成任务创建/更新进度（[v58c] 新增 taskLabel 区分 剧本生成/分镜生成）
     [V9] 新增 parentId：把任务登记为某父任务的子任务（分镜生成 → 其镜头生成）
     [V10] 新增 pipelineId：把任务归入某个一键生成流程 */
  createScriptTask: (projectId: string, total: number, modelName?: string, taskLabel?: string, parentId?: string, pipelineId?: string) =>
    request<{ task: { id: string } }>('script-tasks', { method: 'POST', body: { projectId, total, modelName: modelName ?? '', taskLabel: taskLabel ?? '剧本生成', parentId: parentId ?? null, pipelineId: pipelineId ?? null } }),

  /* ========== [V10] 一键生成流程（分镜 → 镜头 → 资产 → 提示词 → 视频） ==========
     后端后台异步执行（关页面也继续），支持暂停 / 恢复；各阶段在任务中心按流程折叠展示 */
  createPipeline: (body: {
    projectId: string;
    episodeId?: string;
    targetDuration?: number;
    dialogueSpeed?: number;
    shotAvgDuration?: number;
    shotMaxDuration?: number;
    lensAvgDuration?: number;
    lensMaxDuration?: number;
    shotCountLimit?: number;
    customShotCount?: number;
    model?: string;
    prompt?: string;
    videoModel?: string;
    resolution?: string;
    /** [V12-问题1] 起点阶段：从该阶段开始跑，之前的阶段全部跳过
     *  （storyboard/lens/asset/prompt/video/compose；省略=从分镜生成开始）
     *  [V13] 新增 compose=从「组装成片」开始（该集视频已生成好，只重新拼一次成片） */
    startStage?: string;
    /** [V11] 终点阶段：跑到该阶段结束就收尾（storyboard/lens/asset/prompt/video/compose；省略=全跑） */
    lastStage?: string;
    /** [V11-②] 视频跑完后是否自动组装成片（lastStage=compose 时后端必然组装） */
    renderCompose?: boolean;
    /** [V11-②] 组装成片是否混入配音音轨（默认 false=不混入） */
    renderWithVoice?: boolean;
  }) => request<Pipeline>('pipelines', { method: 'POST', body }),
  listPipelines: (projectId?: string) =>
    request<{ pipelines: Pipeline[] }>(`pipelines${projectId ? `?project_id=${encodeURIComponent(projectId)}` : ''}`, { method: 'GET' }),
  /* [V12-问题1] 一键流程起点可用性：返回该集已有的 分镜数/有镜头的分镜数/有提示词的分镜数，
     前端据此禁用「起点」下拉里前置条件不满足的选项（如没分镜就不能从「自动匹配资产」开始）。
     [V13] 增加 videoCount（已有成片素材的分镜数）→ 决定能否选「从组装成片开始」。 */
  pipelineReadiness: (projectId: string, episodeId?: string) =>
    request<{ shotCount: number; lensCount: number; promptCount: number; videoCount: number; episodeId: string }>(
      `pipelines/readiness?project_id=${encodeURIComponent(projectId)}${episodeId ? `&episode_id=${encodeURIComponent(episodeId)}` : ''}`,
      { method: 'GET' }),
  getPipeline: (id: string) => request<Pipeline>(`pipelines/${encodeURIComponent(id)}`, { method: 'GET' }),
  pausePipeline: (id: string) => request<Pipeline>(`pipelines/${encodeURIComponent(id)}/pause`, { method: 'POST', body: {} }),
  resumePipeline: (id: string) => request<Pipeline>(`pipelines/${encodeURIComponent(id)}/resume`, { method: 'POST', body: {} }),
  /* [V12] 取消一键流程（终止不可恢复 + 退回未出片视频的预扣费） */
  cancelPipeline: (id: string) => request<Pipeline>(`pipelines/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: {} }),
  updateScriptTask: (taskId: string, patch: { done?: number; currentStep?: string; status?: string; error?: string }) =>
    request<{ ok: boolean }>(`script-tasks/${taskId}`, { method: 'PATCH', body: patch }),
  /* v39: 取消进行中的资产生成任务（pending 明细不再执行） */
  cancelAssetGenerationTask: (taskId: string) =>
    request<{ ok: boolean; task: { id: string; status: string; done: number; failed: number; total: number } }>(`assets/generation-tasks/${taskId}/cancel`, { method: 'POST', body: {} }),
  assetReferences: (id: string) =>
    request<{ count: number; references: AssetReference[] }>(`assets/${id}/references`),
  referenceAsset: (r: { assetId: string; projectId?: string; sceneId?: string; shotId?: string }) =>
    request<{ ok: boolean; duplicated: boolean }>('assets/reference', { method: 'POST', body: r }),
  /* v58: 图生视频「自动匹配资产」——后端按分镜内容（@引用 / 文本命中 / 类型权重）从资产库挑参考图 */
  suggestShotAssets: (shotId: string, limit?: number) =>
    request<{ assets: { id: string; kind: string; name: string; imageUrl: string; reason: string }[]; total: number }>(
      `shots/${encodeURIComponent(shotId)}/suggest-assets${limit ? `?limit=${limit}` : ''}`),
  /* [v151] imageSubMode：图生视频子模式 —— 'firstlast' = 首尾帧（后端据此把图按 first_frame/last_frame 下发，并强制 ratio=adaptive）；
     缺省 = 首帧 / 参考生视频 */
  generateShotVideo: (shotId: string, params: { aspectRatio?: string; resolution?: string; model?: string; prompt?: string; parameters?: Record<string, unknown>; imageUrl?: string; imageUrls?: string[]; imageSubMode?: string; frameFirstUrl?: string; frameLastUrl?: string }) =>
    /* v46-BugFix: 后端 ShotVideoGenReq 为顶层扁平字段（aspectRatio/resolution/model/parameters/imageUrl/imageUrls），
       之前误包 { params } 导致 model 恒为 null → 后端必抛"请选择视频模型"，改为扁平提交
       [v152] frameFirstUrl/frameLastUrl = 参考生模式下首帧/尾帧取景框选中的图（后端据此合并进参考图并标注提示词） */
    request<{ success: boolean; status?: string; taskId?: string; credits: number; balance: number; warning?: string; shot: Shot }>(`shots/${shotId}/generate-video`, { method: 'POST', body: { ...params } }),
  /* v41(任务4): 图生视频参考图上传（→ Storage 永久 URL） */
  uploadRefImage: (projectId: string, file: File) => {
    const form = new FormData();
    form.append('project_id', projectId);
    form.append('file', file);
    return request<{ url: string }>('upload-image', { method: 'POST', body: form });
  },
  /* [v221] 参考视频上传（mp4/mov ≤60MB，→ Storage 永久 URL）。
     官方 Seedance 2.0 只认 mp4/mov，单段 [2,15]s、最多 3 段、总时长 ≤15s。 */
  uploadRefVideo: (projectId: string, file: File) => {
    const form = new FormData();
    form.append('project_id', projectId);
    form.append('file', file);
    return request<{ url: string }>('upload-video', { method: 'POST', body: form });
  },
  /* [v222] 参考视频工作台：时间轴（总时长 + 抽帧雪碧图）与片段裁剪（服务端 ffmpeg） */
  videoTimeline: (projectId: string, url: string, count = 12) =>
    request<{ duration: number; count: number; spriteUrl: string }>('video-timeline', {
      method: 'POST', body: { project_id: projectId, url, count },
    }),
  videoTrim: (projectId: string, url: string, start: number, end: number) =>
    request<{ url: string; duration: number }>('video-trim', {
      method: 'POST', body: { project_id: projectId, url, start, end },
    }),
  getShotVideoTask: (shotId: string) =>
    request<{ shot: Shot; error?: string; status?: string; progress?: number; url?: string }>(`shots/${shotId}/video-task`, { method: 'GET' }),
  /* v30: 取消/删除视频生成任务（取消进行中任务退款、清除已完成/失败视频重置 pending） */
  cancelShotVideoTask: (shotId: string) =>
    request<{ shot: Shot; refunded: number; balance: number }>(`shots/${shotId}/video-task/cancel`, { method: 'POST' }),
  /* v27: 8api 异步视频任务状态查询（前端轮询用，5s 一次，上限 60 次） */
  queryVideoStatus: (taskId: string) =>
    request<{ taskId: string; status: 'queued' | 'processing' | 'completed' | 'failed'; progress: number; url?: string; error?: string; completedAt?: number }>(`videos/${encodeURIComponent(taskId)}`, { method: 'GET' }),
  /* [V12] 取消进行中的「分镜生成 / 分镜镜头生成」任务（协作式取消：落取消意图，线程在边界自行退出） */
  cancelScriptTask: (taskId: string) =>
    request<{ ok: boolean; status: string; currentStep: string; stopped: boolean; refunded: number }>(`script-tasks/${encodeURIComponent(taskId)}/cancel`, { method: 'POST' }),
  /* [v194] 重试失败的剧本生成任务：**只补跑失败的那几集**，已成功的集不重跑、不重复扣费。
     复用原 taskId（卡片由 failed 翻回 running 继续轮询），不新建任务、不弹窗。
     返回 mode 说明补跑口径：full = 该集连初稿一起重写；polish = 只重跑精修。 */
  retryScriptTask: (taskId: string) =>
    request<{ ok: boolean; taskId: string; episodes: number[]; mode: 'full' | 'polish'; estCost: number; balance: number }>(
      `script-tasks/${encodeURIComponent(taskId)}/retry`, { method: 'POST' }),
  /* v40(任务3): generateShotFirstFrame（剧照首帧）已删除，视频仅文生视频 */
  regenerateShot: (shotId: string) =>
    request<{ success: boolean; credits: number; tokens: number; balance?: number; error?: string; warning?: string; shot?: Shot }>(`shots/${shotId}/regenerate`, { method: 'POST' }),
  /* [v65-问题1] LLM 提示词扩写：把分镜信息扩写成专业视频提示词，结果写回 promptVideo */
  expandShotPrompt: (shotId: string, params?: { model?: string }) =>
    request<{ ok: boolean; expandedPrompt: string; credits: number; tokens: number; balance: number; providerName?: string; simulated?: boolean; warning?: string }>(`shots/${shotId}/expand-prompt`, { method: 'POST', body: params ?? {} }),
  /* [v130] 提示词优化：基于当前提示词 + 项目风格 + 参考图 + 优化方向，LLM 精炼 */
  optimizeShotPrompt: (shotId: string, params: { direction: string; model?: string }) =>
    request<{ ok: boolean; expandedPrompt: string; credits: number; tokens: number; balance: number; providerName?: string; simulated?: boolean; warning?: string }>(`shots/${shotId}/optimize-prompt`, { method: 'POST', body: params }),
  /* [v236] 视频复刻：参考视频原声 → 带时间戳台词（火山 AI MediaKit ASR）。
     后端会先 ffmpeg 分离音频再提交，返回的 text 已拼成「0.2-1.6s：台词」多行文本，直接写进提示词框。 */
  asrExtract: (shotId: string, videoUrl: string) =>
    request<{ ok: boolean; text: string; segments: { start: number; end: number; text: string }[]; durationSec: number; taskId: string; audioUrl?: string; warning?: string }>('shots/asr-extract', { method: 'POST', body: { shotId, videoUrl } }),
  /* [v66-问题2] 镜头视频历史：按分镜查 / 按项目查（工作台合并预览区汇总用） */
  shotVideoHistory: (shotId?: string, projectId?: string) =>
    request<{ items: VideoHistoryItem[] }>(shotId
      ? `shots/${encodeURIComponent(shotId)}/video-history`
      : `shots/video-history?project_id=${encodeURIComponent(projectId ?? '')}`, { method: 'GET' }),
  /* [v81] 审核某条镜头视频历史：status = candidate | approved | rejected（批准回写分镜主视频） */
  reviewShotVideo: (historyId: string, status: 'candidate' | 'approved' | 'rejected') =>
    request<VideoHistoryItem>(`shots/video-history/${encodeURIComponent(historyId)}/review`, { method: 'POST', body: { status } }),

  /* ========== [v89] 分镜镜头（一个分镜拆多个镜头 SH01/SH02...） ========== */
  /** 某个分镜的镜头列表 */
  listShotLenses: (shotId: string) =>
    request<{ items: ShotLens[] }>(`shots/${encodeURIComponent(shotId)}/lenses`),
  /** 镜头生成：针对该分镜生成镜头列表（替换现有镜头） */
  generateShotLenses: (shotId: string, body?: { model?: string; count?: number; prompt?: string }) =>
    request<{ items: ShotLens[] }>(`shots/${encodeURIComponent(shotId)}/lenses/generate`, { method: 'POST', body: body ?? {} }),
  /** 手动新增一个镜头 */
  createShotLens: (shotId: string) =>
    request<ShotLens>(`shots/${encodeURIComponent(shotId)}/lenses`, { method: 'POST' }),
  /** 编辑镜头（只改传入字段） */
  updateShotLens: (lensId: string, patch: Partial<ShotLens>) =>
    request<ShotLens>(`shot-lenses/${encodeURIComponent(lensId)}`, { method: 'PATCH', body: patch }),
  /** 删除镜头 */
  deleteShotLens: (lensId: string) =>
    request<{ ok: boolean }>(`shot-lenses/${encodeURIComponent(lensId)}`, { method: 'DELETE' }),

  /* ========== 积分 ========== */
  /* [v134] 响应新增服务端聚合的 total* 字段（明细只取最近 200 条，不能拿来求和当累计） */
  points: () =>
    request<{
      balance: number;
      transactions: CreditTransaction[];
      totalRecharge?: number;
      totalConsume?: number;
      totalRefund?: number;
    }>('points'),

  /* [v293] `recharge(credits)` 已删除 —— 那个接口是「传多少积分就白加多少」，
     普通用户传 {"credits":999999} 就能免费拿到积分。现在充值统一走 payCreate 真实付款。 */

  /* ========== [v293] 真实支付（易支付 epay V2） ========== */
  payCreate: (p: { packageId?: string; money?: number; type?: 'alipay' | 'wxpay'; device?: 'pc' | 'mobile' }) =>
    request<PayCreateResult>('pay/create', { method: 'POST', body: p }),

  payStatus: (outTradeNo: string) =>
    request<PayStatusResult>(`pay/status?outTradeNo=${encodeURIComponent(outTradeNo)}`),

  /* ========== [v293] 后台：支付服务配置 ========== */
  payConfig: () => request<{ config: PayConfigDto }>('admin/pay-config'),

  /** [v299] 充值页公开配置（不含密钥）：是否可收款 + 最低/最高金额 + 汇率。
      前端不再把「最低 1 元」写死，否则后台改了 min_amount 也不生效。 */
  payConfigPublic: () => request<PayPublicConfig>('pay/config'),

  savePayConfig: (p: PayConfigSaveReq) =>
    request<{ ok: boolean; msg: string; ready: boolean }>('admin/pay-config', { method: 'PUT', body: p }),

  /** 测试连接：调平台 /api/merchant/info，零成本验证 pid + 私钥是否配对 */
  testPayConfig: () =>
    request<{ ok: boolean; msg: string; raw: string }>('admin/pay-config/test', { method: 'POST' }),

  redeemCode: (code: string) =>
    request<{ success: boolean; credits: number; balance: number }>('credits/redeem', { method: 'POST', body: { code } }),

  redeemHistory: () =>
    request<{ records: RedeemRecord[] }>('credits/redeem-history'),

  consume: (p: {
    nodeId: WorkflowNodeId; nodeName: string; providerName: string; modelName: string;
    projectId?: string; simulateFail?: boolean;
  }) =>
    request<{ success: boolean; credits: number; tokens: number; balance?: number; error?: string }>('points/consume', {
      method: 'POST', body: p,
    }),

  /* ========== 套餐 / 会员等级 ========== */
  packages: () => request<{ packages: RechargePackage[] }>('packages'),

  /* [v293] `orderPackage` 已删除：原 POST /packages/order 直接写 status=paid 并加积分、不收钱。
     买套餐改走 payCreate({ packageId })。 */

  memberLevels: () => request<{ memberLevels: MemberLevel[] }>('member-levels'),

  /* ========== 节点配置 / 调用日志 ========== */
  nodeConfigs: () => request<{ configs: Record<string, NodeModelConfig> }>('node-configs'),

  updateNodeConfig: (nodeId: WorkflowNodeId, patch: Partial<NodeModelConfig>) =>
    request<{ ok: boolean }>(`node-configs/${nodeId}`, { method: 'PUT', body: patch }),

  callLogs: () => request<{ logs: CallLog[] }>('call-logs'),

  /* ========== 管理后台 ========== */
  adminTenants: () => request<{ tenants: Tenant[] }>('admin/tenants'),
  addTenant: (t: { name: string; status: string; quota: number; permissions: string[]; tenantAdminPhone?: string; tenantAdminName?: string }) =>
    request<{ tenant: Tenant }>('admin/tenants', { method: 'POST', body: t }),
  updateTenant: (id: string, patch: Partial<Tenant>) =>
    request<{ tenant: Tenant }>(`admin/tenants/${id}`, { method: 'PUT', body: patch }),
  deleteTenant: (id: string) => request<{ ok: boolean }>(`admin/tenants/${id}`, { method: 'DELETE' }),

  adminRedemptionCodes: (tenantId?: string) =>
    request<{ codes: RedemptionCode[]; total: number }>(`admin/redemption-codes${tenantId ? `?tenantId=${tenantId}` : ''}`),
  adminGenerateCodes: (body: { count: number; credits: number; tenantId?: string | null; expireDays?: number; remark?: string }) =>
    request<{ codes: RedemptionCode[]; count: number }>('admin/redemption-codes', { method: 'POST', body }),
  adminVoidCodes: (ids: string[]) =>
    request<{ ok: boolean; affected: number }>('admin/redemption-codes/void', { method: 'POST', body: { ids } }),
  adminRedeemHistory: () =>
    request<{ records: RedemptionCode[] }>('admin/redemption-codes/history'),

  /* [v120] 对象存储配置（MinIO 后台可配置，保存后即时切换 local/minio）
     GET 返回 secretKey 已脱敏（"******"），hasSecretKey 标识是否已保存过 */
  adminStorageConfig: () =>
    request<{ config: { type: string; endpoint: string; accessKey: string; secretKey: string; bucket: string; publicBase: string; enabled: boolean; hasSecretKey: boolean; hasAccessKey: boolean } }>('admin/storage-config'),
  /* secretKey 留空 = 不修改（沿用已存值） */
  saveAdminStorageConfig: (body: { type: 'local' | 'minio'; endpoint?: string; accessKey?: string; secretKey?: string; bucket?: string; publicBase?: string; enabled?: boolean }) =>
    request<{ ok: boolean; currentType: string; message: string }>('admin/storage-config', { method: 'PUT', body }),
  /* [v120c] 一键迁移存量本地对象（本地 MinIO / localhost 文件）到目标公网 MinIO 并替换 DB URL */
  migrateStorage: (body: { endpoint: string; accessKey: string; secretKey: string; bucket?: string; publicBase: string }) =>
    request<{ ok: boolean; scanned: number; migrated: number; failed: number; replacedRows: number; message: string }>('admin/storage-migrate', { method: 'POST', body }),

  /* [v292] 邮件服务配置（注册验证码走邮箱）：password 回传恒为 ******，保存时留空=不修改 */
  adminMailConfig: () =>
    request<{ config: { provider: 'log' | 'smtp'; host: string; port: number; username: string; password: string; fromName: string; sslEnabled: boolean; enabled: boolean; realChannel: boolean; updatedAt: string } }>('admin/mail-config'),
  saveAdminMailConfig: (body: { provider: 'log' | 'smtp'; host?: string; port?: number; username?: string; password?: string; fromName?: string; sslEnabled?: boolean; enabled?: boolean }) =>
    request<{ ok: boolean; message: string; realChannel: boolean }>('admin/mail-config', { method: 'PUT', body }),
  /* 发一封自检邮件：唯一能验证服务器/端口/加密方式/授权码四项真对得上的手段 */
  testAdminMailConfig: (to?: string) =>
    request<{ ok: boolean }>('admin/mail-config/test', { method: 'POST', body: { to } }),

  /* [v162e-4] 系统并发配置（生图每轮并行张数 / 上游密钥并发数），保存后热生效、无需重启
     起因：这些值原本硬编码在 Java 常量里（生图 3 张/轮、同 key 并发 1 = 硬串行），改一次要发版 */
  adminSysConfigs: () =>
    request<{
      groups: string[];
      items: {
        key: string; value: string; defaultValue: string; group: string; valueType: string;
        name: string; remark: string; modified: boolean; updatedAt: string | null; updatedBy: string | null;
      }[];
      keyConcurrency: number;
      keyMinGapMs: number;
    }>('admin/sys-configs'),
  saveAdminSysConfigs: (values: Record<string, string>) =>
    request<{ ok: boolean; imageBatchSize: number; imageTaskConcurrency: number; keyConcurrency: number; keyMinGapMs: number; message: string }>(
      'admin/sys-configs', { method: 'PUT', body: { values } }),

  /* [B6-需求3] 火山虚拟人像库配置（火山官方 Ark / AK-SK）
     GET 返回 AK/SK 已脱敏（"******"），hasAccessKey/hasSecretKey 标识是否已保存过；
     assetGroupId 需由用户在火山控制台创建后填入（后端不会自动建组） */
  adminVolcAssetConfig: () =>
    request<{ config: { accessKey: string; secretKey: string; assetGroupId: string; projectName: string; enabled: boolean; hasAccessKey: boolean; hasSecretKey: boolean; updatedAt: string | null } }>('admin/volc-asset-config'),
  saveAdminVolcAssetConfig: (body: { accessKey?: string; secretKey?: string; projectName?: string; assetGroupId?: string; enabled?: boolean }) =>
    request<{ ok: boolean; ready: boolean; message: string }>('admin/volc-asset-config', { method: 'PUT', body }),
  discoverVolcProject: (body: { accessKey?: string; secretKey?: string; projectName?: string }) =>
    request<{ ok: boolean; projectName: string; groupId: string; message: string }>('admin/volc-asset-config/discover-project', { method: 'POST', body }),
  volcAssetStats: () =>
    request<{ total: number; synced: number; pending: number }>('admin/volc-asset-config/stats'),
  syncVolcPending: () =>
    request<{ queued: number; skippedNoImage: number; truncated: boolean; message: string }>('admin/volc-asset-config/sync-pending', { method: 'POST' }),
  /* [v175-需求5] 单资产重推到火山：返回资产基础信息 + 上传排队说明 */
  resyncVolcAsset: (assetId: string) =>
    request<{ assetId: string; name: string; kind: string; prevVolcId: string | null; message: string }>(`admin/volc-asset-config/resync/${encodeURIComponent(assetId)}`, { method: 'POST' }),

  /* [v294] 火山语音合成配置（数字人口播的前置依赖）。
     ⚠️ 与上面的火山人像库是**两套完全不同的凭据**：
        人像库 = AccessKeyId + SecretAccessKey（V4 签名，管素材）；
        语音 = AppID + AccessToken（v1）或 ApiKey（v3），管把台词读出来。
     ⚠️ appId 明文返回（只是应用编号），accessToken / apiKey 只回 hasXxx 布尔，真值不出库。 */
  adminVolcTtsConfig: () =>
    request<{ config: { appId: string; cluster: string; defaultVoice: string; enabled: boolean; hasAppId: boolean; hasAccessToken: boolean; hasApiKey: boolean; apiKeyResourceId: string; updatedAt: string | null } }>('admin/volc-tts-config'),
  saveAdminVolcTtsConfig: (body: { appId?: string; accessToken?: string; apiKey?: string; cluster?: string; defaultVoice?: string; enabled?: boolean; apiKeyResourceId?: string }) =>
    request<{ ok: boolean; ready: boolean; message: string }>('admin/volc-tts-config', { method: 'PUT', body }),
  testAdminVolcTts: (body: { text?: string; voiceType?: string }) =>
    request<{ ok: boolean; audioUrl: string | null; message: string }>('admin/volc-tts-config/test', { method: 'POST', body }),

  /* [v292] 本地虚拟人像库：把火山「预置人像库」的素材拉下来转存成本地图。
     ⚠️ 与上面的 adminVolcAssetConfig 方向相反：那个是「把角色资产推去火山」，
        这个是「把火山的预置人像拉进来」。
     ⚠️ 预置库无法批量枚举（ListAssets 按账号隔离），只能从方舟体验中心复制 asset ID 粘贴。 */
  listPortraits: (includeDisabled?: boolean) =>
    request<{ items: PortraitItem[] }>(`portraits${includeDisabled ? '?include_disabled=true' : ''}`),
  importPortraits: (body: { assetIds: string; tags?: string }) =>
    request<PortraitImportResp>('portraits/import', { method: 'POST', body }),
  /* [v300] 上传自己的形象图（普通用户拿不到火山 asset ID，只能传图）。
     落库是私有形象：只有本人能改名/下架/删除。 */
  uploadPortrait: (file: File, name?: string) => {
    const form = new FormData();
    form.append('file', file);
    if (name && name.trim()) form.append('name', name.trim());
    return request<PortraitItem>('portraits/upload', { method: 'POST', body: form });
  },
  updatePortrait: (id: string, body: { name?: string; tags?: string }) =>
    request<PortraitItem>(`portraits/${encodeURIComponent(id)}`, { method: 'PUT', body }),
  setPortraitEnabled: (id: string, enabled: boolean) =>
    request<{ ok: boolean }>(`portraits/${encodeURIComponent(id)}/enabled`, { method: 'PATCH', body: { enabled } }),
  deletePortrait: (id: string) =>
    request<{ ok: boolean }>(`portraits/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /* [v303] 形象绑定音色：传空串即解绑。绑完下次选这个形象会自动带出音色 */
  bindPortraitVoice: (id: string, voiceType: string) =>
    request<PortraitItem>(`portraits/${encodeURIComponent(id)}/voice`, {
      method: 'PUT',
      body: { voiceType },
    }),

  /* ---------------- [v308] 形象换装 ----------------
     链路：传照片 → 校验（人脸/正脸/清晰/构图）→ 挑单品 → 换装出图 → 存进「我的形象」→ 去口播。
     🔴 换装是**付费**的（一张图一份积分），dressUpFigure 失败后端会自动退款。 */

  /** 上传照片并立即校验。即使 ok=false，返回的 imageUrl 也已存好，换一张重传即可 */
  uploadFigurePhoto: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<FigurePhoto>('figures/photos', { method: 'POST', body: form });
  },
  /** 可选单品。category 不传则三类全返回；style 建议传（混搭风格会拼出贴纸感） */
  listLookItems: (category?: string, style?: string) => {
    const q = new URLSearchParams();
    if (category) q.set('category', category);
    if (style) q.set('style', style);
    const qs = q.toString();
    return request<{ items: LookItem[] }>(`look-items${qs ? `?${qs}` : ''}`);
  },
  /** 执行换装（付费，同步等待出图，正常 20~60s） */
  dressUpFigure: (body: {
    baseImageUrl: string;
    outfitId?: string | null;
    hairId?: string | null;
    shoesId?: string | null;
    modelCode?: string | null;
  }) => request<FigureOutfit>('figures/dress-up', { method: 'POST', body }),
  /** 我的换装记录（新在前），附带当前单张价格 */
  listFigureOutfits: (limit?: number) =>
    request<FigureOutfitList>(`figures/outfits${limit ? `?limit=${limit}` : ''}`),
  /** 把成品存进「我的形象」。幂等：重复调用返回同一条，不会堆出多份 */
  saveFigureOutfit: (id: string, name?: string) =>
    request<PortraitItem>(`figures/outfits/${encodeURIComponent(id)}/save`, {
      method: 'POST',
      body: { name: name ?? null },
    }),

  /** [v309] 用户自己上传一件单品（免费；落成自己的单品，只有本人挑得到） */
  uploadLookItem: (
    file: File,
    meta: { category: string; name?: string; styleTag?: string; gender?: string },
  ) => {
    const form = new FormData();
    form.append('file', file);
    form.append('category', meta.category);
    if (meta.name) form.append('name', meta.name);
    if (meta.styleTag) form.append('styleTag', meta.styleTag);
    if (meta.gender) form.append('gender', meta.gender);
    return request<LookItem>('look-items', { method: 'POST', body: form });
  },
  /** [v309] 删除自己上传的单品；被换装记录引用过的只下架不删（deleted=false） */
  deleteLookItem: (id: string) =>
    request<{ deleted: boolean; disabled: boolean }>(`look-items/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  /* 后台：单品库维护 */
  adminListLookItems: (category?: string) =>
    request<{ items: LookItem[] }>(
      `admin/look-items${category ? `?category=${encodeURIComponent(category)}` : ''}`,
    ),
  adminUploadLookItem: (
    file: File,
    meta: { category: string; name?: string; styleTag?: string; gender?: string },
  ) => {
    const form = new FormData();
    form.append('file', file);
    form.append('category', meta.category);
    if (meta.name) form.append('name', meta.name);
    if (meta.styleTag) form.append('styleTag', meta.styleTag);
    if (meta.gender) form.append('gender', meta.gender);
    return request<LookItem>('admin/look-items/upload', { method: 'POST', body: form });
  },
  /** 从人物照里抠出某类单品（**付费**，一张图一份积分）*/
  adminExtractLookItem: (body: { refImageUrl: string; category: string; modelCode?: string }) =>
    request<{ imageUrl: string; simulated: boolean; creditCost: number }>(
      'admin/look-items/extract',
      { method: 'POST', body },
    ),
  adminCreateLookItem: (body: {
    category: string;
    name?: string;
    imageUrl: string;
    styleTag?: string;
    gender?: string;
    tags?: string;
  }) => request<LookItem>('admin/look-items', { method: 'POST', body }),
  adminUpdateLookItem: (
    id: string,
    body: { name?: string; styleTag?: string; gender?: string; sortNo?: number; tags?: string },
  ) => request<LookItem>(`admin/look-items/${encodeURIComponent(id)}`, { method: 'PUT', body }),
  adminSetLookItemEnabled: (id: string, enabled: boolean) =>
    request<LookItem>(`admin/look-items/${encodeURIComponent(id)}/enabled`, {
      method: 'PATCH',
      body: { enabled },
    }),
  /** 删除。被换装记录引用过的只下架不删（deleted=false） */
  adminDeleteLookItem: (id: string) =>
    request<{ deleted: boolean; disabled: boolean }>(
      `admin/look-items/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),
  adminLookItemModels: () => request<LookItemModel[]>('admin/look-items/models'),

  /* [v293] 数字人口播：一句台词 → TTS 合成音频 → 火山「单图音频驱动」出说话视频。
     🔴 台词不是「提示词」：火山 s2v 没有文本字段，说什么话完全由音频决定，
        所以后端必须先把 dialogue 过一遍 TTS。这里看到的一个口头「台词框」，
        底层是「TTS + 形象创建 + 视频生成」三段调用。 */
  digitalHumanVoices: () => request<DigitalHumanVoiceResp>('digital-human/voices'),
  /* [v301] 我的音色：三条来源
     · from-pool  从系统池添加（复制一份到自己名下，改名不影响别人）—— 零成本
     · bind       绑定控制台里已复刻好的音色 ID（S_xxx）—— 零成本、立即可用
     · clone      上传录音真调火山训练 —— **按音色计费**，异步训练，要轮询 status */
  myVoices: (includeDisabled?: boolean) =>
    request<MyVoiceListResp>(`my-voices${includeDisabled ? '?include_disabled=true' : ''}`),
  addVoiceFromPool: (poolId: string) =>
    request<MyVoice>('my-voices/from-pool', { method: 'POST', body: { poolId } }),
  bindVoice: (body: { name?: string; voiceType: string; resourceId?: string }) =>
    request<MyVoice>('my-voices/bind', { method: 'POST', body }),
  /* [v301] speakerId 是控制台分配的音色「槽位 ID」（S_xxxx）。
     🔴 V3 复刻接口必须显式传：买的是槽位，每个槽位固定 15 次训练，
        自己编的 ID 在 V3 下会因为「槽位不存在」直接失败。 */
  /* [v301] 不再传槽位 ID：槽位是平台资源，由后端自动从池子里分配一个空闲音色位。
     让普通用户去控制台找「声音ID」是不成立的（那是开发者字段）。 */
  cloneVoice: (file: File, text: string, name?: string) => {
    const form = new FormData();
    form.append('file', file);
    form.append('text', text);
    if (name && name.trim()) form.append('name', name.trim());
    return request<MyVoice>('my-voices/clone', { method: 'POST', body: form });
  },
  refreshVoiceStatus: (id: string) =>
    request<MyVoice>(`my-voices/${encodeURIComponent(id)}/status`, { method: 'POST' }),
  previewVoice: (id: string, text?: string) =>
    request<{ ok: boolean; audioUrl: string | null; reason: string | null }>(
      `my-voices/${encodeURIComponent(id)}/preview`, { method: 'POST', body: { text: text ?? '' } }),
  renameVoice: (id: string, name: string) =>
    request<MyVoice>(`my-voices/${encodeURIComponent(id)}`, { method: 'PUT', body: { name } }),
  setVoiceEnabled: (id: string, enabled: boolean) =>
    request<{ ok: boolean }>(`my-voices/${encodeURIComponent(id)}/enabled`, { method: 'PATCH', body: { enabled } }),
  deleteVoice: (id: string) =>
    request<{ ok: boolean }>(`my-voices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /* 只合成音频（试听）：不跑视频，所以不扣视频的钱 */
  digitalHumanTts: (body: { dialogue: string; voiceType?: string }) =>
    request<{ ok: boolean; audioUrl: string | null; reason: string | null }>('digital-human/tts', { method: 'POST', body }),
  digitalHumanGenerate: (body: { imageUrl: string; dialogue: string; voiceType?: string; prompt?: string; resolution?: string; portraitId?: string }) =>
    request<DigitalHumanTaskResp>('digital-human/generate', { method: 'POST', body }),
  digitalHumanTask: (id: string) =>
    request<DigitalHumanTask>(`digital-human/task/${encodeURIComponent(id)}`),
  digitalHumanTasks: (limit?: number) =>
    request<{ items: DigitalHumanTask[] }>(`digital-human/tasks${limit ? `?limit=${limit}` : ''}`),
  digitalHumanCancel: (id: string) =>
    request<{ ok: boolean }>(`digital-human/task/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: {} }),

  adminProviders: () => request<{ providers: ModelProvider[] }>('admin/providers'),
  addProvider: (p: { name: string; type: string; apiUrl: string; models: string[]; status: string; apiKey?: string; authType?: string; protocol?: string; customHeaders?: Record<string, string>; remark?: string }) =>
    request<{ provider: ModelProvider }>('admin/providers', { method: 'POST', body: p }),
  updateProvider: (id: string, patch: Partial<ModelProvider> & { apiKey?: string }) =>
    request<{ provider: ModelProvider }>(`admin/providers/${id}`, { method: 'PUT', body: patch }),
  deleteProvider: (id: string) => request<{ ok: boolean }>(`admin/providers/${id}`, { method: 'DELETE' }),
  testProvider: (id: string) => request<{ ok: boolean; latency: number; modelCount: number }>(`admin/providers/${id}/test`, { method: 'POST' }),
  fetchProviderModels: (id: string) =>
    request<{ ok: boolean; count: number; empty?: boolean; message?: string; models: { code: string; name: string; type: string; existing: boolean }[]; typeOptions: ModelTypeOption[] }>(`admin/providers/${id}/fetch-models`, { method: 'POST', body: {} }),
  batchSaveModels: (id: string, models: { code: string; name?: string; type?: string }[]) =>
    request<{ ok: boolean; saved: number; updated: number; total: number }>(`admin/providers/${id}/batch-save-models`, { method: 'POST', body: { models } }),

  /* 模型类型选项（后台可配置的下拉集合） */
  modelTypeOptions: () => request<{ options: ModelTypeOption[] }>('admin/model-type-options'),
  addModelTypeOption: (body: { code: string; name: string; icon?: string; sortOrder?: number; status?: string }) =>
    request<{ ok: boolean }>('admin/model-type-options', { method: 'POST', body }),
  updateModelTypeOption: (id: string, patch: Partial<ModelTypeOption>) =>
    request<{ ok: boolean }>(`admin/model-type-options/${id}`, { method: 'PUT', body: patch }),
  deleteModelTypeOption: (id: string) =>
    request<{ ok: boolean }>(`admin/model-type-options/${id}`, { method: 'DELETE' }),

  /* 模型目录（供应商下模型条目管理） */
  adminModels: () => request<{ models: CatalogModel[]; typeOptions: ModelTypeOption[] }>('admin/models'),
  saveModel: (body: { providerId: string; code: string; name?: string; type?: string; upstreamModel?: string; isDefault?: boolean; status?: string; priceRate?: number; videoSubType?: string | null; maxDuration?: number | null }) =>
    request<{ ok: boolean }>('admin/models', { method: 'POST', body }),
  updateModel: (id: string, patch: Partial<CatalogModel>) =>
    request<{ ok: boolean }>(`admin/models/${id}`, { method: 'PUT', body: patch }),
  setModelStatus: (id: string, status: 'enabled' | 'disabled') =>
    request<{ ok: boolean }>(`admin/models/${id}/status`, { method: 'PUT', body: { status } }),
  deleteModel: (id: string) => request<{ ok: boolean }>(`admin/models/${id}`, { method: 'DELETE' }),

  /* 模型渠道（多渠道 + 优先级 + 故障转移） */
  modelChannels: (modelId: string) =>
    request<{ model: { id: string; name: string; type: string }; channels: ModelChannel[] }>(`admin/models/${modelId}/channels`),
  addModelChannel: (modelId: string, body: { providerId: string; weight?: number; timeout?: number | null; retries?: number | null; remark?: string; enabled?: boolean }) =>
    request<{ ok: boolean }>(`admin/models/${modelId}/channels`, { method: 'POST', body }),
  updateModelChannel: (id: string, patch: Partial<Pick<ModelChannel, 'providerId' | 'weight' | 'timeout' | 'retries' | 'remark' | 'enabled'>>) =>
    request<{ ok: boolean }>(`admin/channels/${id}`, { method: 'PUT', body: patch }),
  moveModelChannel: (id: string, direction: 'up' | 'down') =>
    request<{ ok: boolean }>(`admin/channels/${id}/priority`, { method: 'PUT', body: { direction } }),
  setModelChannelStatus: (id: string, enabled: boolean) =>
    request<{ ok: boolean }>(`admin/channels/${id}/status`, { method: 'PUT', body: { enabled } }),
  batchModelChannelStatus: (ids: string[], enabled: boolean) =>
    request<{ ok: boolean; count: number }>(`admin/channels/batch/status`, { method: 'PUT', body: { ids, enabled } }),
  channelStatistics: (id: string) =>
    request<{ statistics: ChannelStatistics }>(`admin/channels/${id}/statistics`),
  deleteModelChannel: (id: string) => request<{ ok: boolean }>(`admin/channels/${id}`, { method: 'DELETE' }),

  /* 资产审核（平台超级后台） */
  adminPendingAssets: () => request<{ assets: PendingAsset[] }>('admin/assets/pending'),
  approveAsset: (id: string) => request<{ ok: boolean }>(`admin/assets/${id}/approve`, { method: 'POST' }),
  rejectAsset: (id: string, reason: string) =>
    request<{ ok: boolean }>(`admin/assets/${id}/reject`, { method: 'POST', body: { reason } }),

  adminBilling: () => request<{ rules: BillingRule[]; typeMultipliers?: Record<string, number>; typeOptions?: ModelTypeOption[] }>('admin/billing'),
  updateBillingRule: (nodeId: string, patch: Partial<BillingRule>) =>
    request<{ ok: boolean }>(`admin/billing/${nodeId}`, { method: 'PUT', body: patch }),
  saveTypeMultipliers: (typeMultipliers: Record<string, number>) =>
    request<{ ok: boolean; typeMultipliers: Record<string, number> }>(`admin/billing/type-multipliers`, { method: 'PUT', body: { typeMultipliers } }),
  applyTypeRate: (type: string, priceRate: number) =>
    request<{ ok: boolean; count: number }>(`admin/billing/apply-type-rate`, { method: 'POST', body: { type, priceRate } }),

  adminPackages: () => request<{ packages: RechargePackage[] }>('packages'),
  addPackage: (p: Omit<RechargePackage, 'id' | 'salesCount' | 'createdAt'>) =>
    request<{ package: RechargePackage }>('admin/packages', { method: 'POST', body: p }),
  updatePackage: (id: string, patch: Partial<RechargePackage>) =>
    request<{ package: RechargePackage }>(`admin/packages/${id}`, { method: 'PUT', body: patch }),
  deletePackage: (id: string) => request<{ ok: boolean }>(`admin/packages/${id}`, { method: 'DELETE' }),

  updateMemberLevel: (id: string, patch: Partial<MemberLevel>) =>
    request<{ ok: boolean }>(`admin/member-levels/${id}`, { method: 'PUT', body: patch }),

  adminAnomalies: () => request<{ anomalies: AnomalyRecord[] }>('admin/anomalies'),
  resolveAnomaly: (id: string) => request<{ ok: boolean }>(`admin/anomalies/${id}/resolve`, { method: 'POST' }),

  /* 第三方请求日志 */
  thirdPartyLogs: (params: { provider?: string; model?: string; status?: string; since?: string; page?: number; pageSize?: number }) => {
    const qs = new URLSearchParams();
    if (params.provider) qs.set('provider', params.provider);
    if (params.model) qs.set('model', params.model);
    if (params.status) qs.set('status', params.status);
    if (params.since) qs.set('since', params.since);
    qs.set('page', String(params.page ?? 1));
    qs.set('pageSize', String(params.pageSize ?? 20));
    return request<{ logs: ThirdPartyLog[]; total: number; page: number; pageSize: number }>(`admin/third-party-logs?${qs.toString()}`, { method: 'GET' });
  },
  thirdPartyLogDetail: (id: string) => request<{ log: ThirdPartyLog }>(`admin/third-party-logs/${id}`),

  adminStats: () => request<{
    stats: {
      tenantCount: number; userCount: number; projectCount: number; totalConsume: number;
      pkgRevenue: number; pkgSales: number;
      tenants: Tenant[]; providers: ModelProvider[];
      nodeDist: { name: string; value: number }[];
      modelStats: { model: string; calls: number; successRate: number; avgDuration: number }[];
      anomalies: AnomalyRecord[];
    };
  }>('admin/stats'),

  /* ========== 租户子后台 ========== */
  tenantDashboard: () => request<{ userCount: number; projectCount: number; totalConsumption: number; trend: { date: string; credits: number }[] }>('tenant/dashboard'),
  tenantStatistics: () => request<{ callCount: number; consumption: number; rechargeAmount: number }>('tenant/statistics'),

  tenantUsers: () => request<{ users: TenantUser[] }>('tenant/users'),
  tenantAddUser: (body: { phone: string; nickname: string; initialCredits: number; password: string }) =>
    request<{ user: TenantUser }>('tenant/users', { method: 'POST', body }),
  tenantSetUserStatus: (id: string, status: string) =>
    request<{ ok: boolean; status: string }>(`tenant/users/${id}/status`, { method: 'PUT', body: { status } }),
  tenantAdjustCredits: (id: string, amount: number, remark: string) =>
    request<{ ok: boolean; balance: number }>(`tenant/users/${id}/adjust-credits`, { method: 'POST', body: { amount, remark } }),
  tenantUserDetail: (id: string) => request<{ user: TenantUser }>(`tenant/users/${id}`),
  tenantUserProjects: (id: string) => request<{ projects: { id: string; name: string; type: string; status: string; created_at: string }[] }>(`tenant/users/${id}/projects`),
  tenantUserConsumption: (id: string) => request<{ transactions: CreditTransaction[] }>(`tenant/users/${id}/consumption`),

  tenantCodes: () => request<{ codes: RedemptionCode[]; total: number }>('tenant/redemption-codes'),

  /* 租户子后台: 模型池 */
  tenantAvailableModels: () => request<{ models: CatalogModel[] }>('tenant/models/available'),
  tenantModels: () => request<{ models: CatalogModel[] }>('tenant/models'),
  tenantSetModels: (modelIds: string[]) =>
    request<{ ok: boolean; count: number }>('tenant/models', { method: 'POST', body: { modelIds } }),

  /* 租户子后台: 资产审核 */
  tenantPendingAssets: () => request<{ assets: PendingAsset[] }>('tenant/assets/pending'),
  tenantApproveAsset: (id: string) => request<{ ok: boolean }>(`tenant/assets/${id}/approve`, { method: 'POST' }),
  tenantRejectAsset: (id: string, reason: string) =>
    request<{ ok: boolean }>(`tenant/assets/${id}/reject`, { method: 'POST', body: { reason } }),
  tenantGenerateCodes: (body: { credits: number; count: number; expireDays: number; remark?: string }) =>
    request<{ codes: RedemptionCode[]; count: number }>('tenant/redemption-codes', { method: 'POST', body }),
  tenantVoidCodes: (ids: string[]) =>
    request<{ ok: boolean; affected: number }>('tenant/redemption-codes/void', { method: 'POST', body: { ids } }),
  tenantCodeHistory: () => request<{ records: RedeemRecord[] }>('tenant/redemption-codes/history'),

  /* ========== 成片合成导出（M2-① 本地 FFmpeg 渲染管线） ========== */
  renderSubmit: (projectId: string, episodeNo?: number, withVoice?: boolean, burnSubtitle?: boolean) => {
    const params = new URLSearchParams();
    if (episodeNo != null) params.set('episodeNo', String(episodeNo));
    if (withVoice != null) params.set('withVoice', String(withVoice));
    if (burnSubtitle != null) params.set('burnSubtitle', String(burnSubtitle));
    const qs = params.toString();
    return request<{ ok: boolean; message: string; taskId?: string | null; progress?: number; outputId?: string | null }>(
      `projects/${projectId}/render${qs ? `?${qs}` : ''}`,
      { method: 'POST', body: {} }
    );
  },
  renderStatus: (projectId: string) =>
    request<{ progress: number; exportUrl?: string | null; failed?: boolean }>(`projects/${projectId}/render-status`),

  /* ---------- v59 剪辑工作台：时间线 + 成片记录 ---------- */
  /** 片段：in/out = 源视频裁剪区间（秒），muted = 该片段配音静音 */
  projectTimeline: (projectId: string, episodeNo?: number) =>
    request<{ episodeNo: number; clips: TimelineClip[]; withVoice: boolean; burnSubtitle: boolean; saved: boolean }>(
      `projects/${projectId}/timeline${episodeNo != null ? `?episodeNo=${episodeNo}` : ''}`),
  saveProjectTimeline: (projectId: string, body: { episodeNo?: number; clips: TimelineClip[]; withVoice?: boolean; burnSubtitle?: boolean }) =>
    request<{ episodeNo: number; clips: TimelineClip[]; withVoice: boolean; burnSubtitle: boolean; saved: boolean }>(
      `projects/${projectId}/timeline`, { method: 'PUT', body }),
  renderOutputs: (projectId: string, episodeNo?: number) =>
    request<{ outputs: RenderOutputItem[] }>(
      `projects/${projectId}/render-outputs${episodeNo != null ? `?episodeNo=${episodeNo}` : ''}`),
  deleteRenderOutput: (projectId: string, outputId: string) =>
    request<{ ok: boolean }>(`projects/${projectId}/render-outputs/${outputId}`, { method: 'DELETE' }),

  /* ========== TTS 配音（v54） ========== */
  /* v56: 支持 speed（语速倍率 0.5~2）/ emotion（情感），后端转 MiniMax voice_setting + tts_speed 落库 */
  voiceGenerate: (projectId: string, shotIds?: string[], model?: string, voice?: string, speed?: number, emotion?: string) =>
    request<{
      items: { shotId: string; ok: boolean; simulated: boolean; voiceUrl: string | null; ttsVoice: string | null; error?: string | null; voiceId?: string | null }[];
      total: number;
      success: number;
      failed: number;
      simulated: boolean;
    }>(`shots/voice-generate`, {
      method: 'POST',
      body: { projectId, shotIds, model, voice, speed, emotion },
    }),
  voiceStatus: (projectId: string) =>
    request<{
      items: { shotId: string; dialogue: string | null; voiceStatus: string | null; voiceUrl: string | null; ttsVoice: string | null; simulated: boolean; voiceId?: string | null; speed?: number | null; emotion?: string | null }[];
      total: number;
      done: number;
    }>(`shots/voice-status?project_id=${projectId}`),
};
