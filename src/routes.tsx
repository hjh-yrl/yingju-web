/* [v73i] 路由级代码分割：页面按需加载，首屏仅加载当前路由所需代码 */
import { lazy, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';

const LoginPage = lazy(() => import('@/pages/auth/LoginPage').then((m) => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import('@/pages/auth/RegisterPage').then((m) => ({ default: m.RegisterPage })));
const AdminLoginPage = lazy(() => import('@/pages/auth/AdminLoginPage').then((m) => ({ default: m.AdminLoginPage })));
/* [v274] 成片分享页：公开路由，收链接的人不需要账号 */
const SharePage = lazy(() => import('@/pages/SharePage').then((m) => ({ default: m.SharePage })));
const ForgotPasswordPage = lazy(() => import('@/pages/auth/ForgotPasswordPage').then((m) => ({ default: m.ForgotPasswordPage })));
const TenantLoginPage = lazy(() => import('@/pages/auth/TenantLoginPage').then((m) => ({ default: m.TenantLoginPage })));
const DashboardPage = lazy(() => import('@/pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const StudioPage = lazy(() => import('@/pages/StudioPage').then((m) => ({ default: m.StudioPage })));
/* v32: 删除生产流水线页（彻底回滚 v31 流水线入口，路由零残留） */
const ScriptEditPage = lazy(() => import('@/pages/studio/ScriptEditPage').then((m) => ({ default: m.ScriptEditPage })));
const StoryboardManagePage = lazy(() => import('@/pages/studio/StoryboardManagePage').then((m) => ({ default: m.StoryboardManagePage })));
/* [v231] 老「视频工作台」页（/video-studio）已整体删除：制作能力全部内嵌进分镜管理页
   （ShotMakePanel）。任务列表点「视频生成」任务也改跳分镜管理页 + ?shot= 直达。 */
/* v53: 成片合成工作台（类剪映，一键合成） */
const RenderStudioPage = lazy(() => import('@/pages/studio/RenderStudioPage').then((m) => ({ default: m.RenderStudioPage })));
const ModelsPage = lazy(() => import('@/pages/ModelsPage').then((m) => ({ default: m.ModelsPage })));
const CreditsPage = lazy(() => import('@/pages/CreditsPage').then((m) => ({ default: m.CreditsPage })));
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const AssetsPage = lazy(() => import('@/pages/assets/AssetsPage').then((m) => ({ default: m.AssetsPage })));
/* [v300] 我的形象：用户自行上传/管理口播用的「脸」（与后台 /admin/portrait-library 分工不同） */
const PortraitsPage = lazy(() => import('@/pages/PortraitsPage').then((m) => ({ default: m.PortraitsPage })));
/* [v308] 形象换装：传照片 → 换服饰/发型/鞋 → 存进「我的形象」→ 去口播 */
const DressUpPage = lazy(() => import('@/pages/figure/DressUpPage').then((m) => ({ default: m.DressUpPage })));
/* [v308] 后台：形象换装的单品库（服饰/发型/鞋子） */
const LookLibraryPage = lazy(() => import('@/pages/admin/LookLibraryPage').then((m) => ({ default: m.LookLibraryPage })));
const AssetGenerationTasksPage = lazy(() => import('@/pages/assets/AssetGenerationTasksPage').then((m) => ({ default: m.AssetGenerationTasksPage })));
const TenantsPage = lazy(() => import('@/pages/admin/TenantsPage').then((m) => ({ default: m.TenantsPage })));
const ProvidersPage = lazy(() => import('@/pages/admin/ProvidersPage').then((m) => ({ default: m.ProvidersPage })));
const ModelsCatalogPage = lazy(() => import('@/pages/admin/ModelsCatalogPage').then((m) => ({ default: m.ModelsCatalogPage })));
const AssetReviewPage = lazy(() => import('@/pages/admin/AssetReviewPage').then((m) => ({ default: m.AssetReviewPage })));
const BillingPage = lazy(() => import('@/pages/admin/BillingPage').then((m) => ({ default: m.BillingPage })));
const PackagesPage = lazy(() => import('@/pages/admin/PackagesPage').then((m) => ({ default: m.PackagesPage })));
const StatsPage = lazy(() => import('@/pages/admin/StatsPage').then((m) => ({ default: m.StatsPage })));
const SystemPage = lazy(() => import('@/pages/admin/SystemPage').then((m) => ({ default: m.SystemPage })));
const RedemptionCodesPage = lazy(() => import('@/pages/admin/RedemptionCodesPage').then((m) => ({ default: m.RedemptionCodesPage })));
const ThirdPartyLogsPage = lazy(() => import('@/pages/admin/ThirdPartyLogsPage').then((m) => ({ default: m.ThirdPartyLogsPage })));
/* [v78] admin 内容运营：系统风格库 + 任务提示词管理 */
const StyleLibraryPage = lazy(() => import('@/pages/admin/StyleLibraryPage').then((m) => ({ default: m.StyleLibraryPage })));
const PromptTemplatesPage = lazy(() => import('@/pages/admin/PromptTemplatesPage').then((m) => ({ default: m.PromptTemplatesPage })));
/* [v271] skill 库：一节点可挂多条内容方法论（与提示词模板互补） */
const SkillLibraryPage = lazy(() => import('@/pages/admin/SkillLibraryPage').then((m) => ({ default: m.SkillLibraryPage })));
/* [v236b] 系统音色库（后台维护，用户端音色下拉的唯一数据源） */
const VoiceLibraryPage = lazy(() => import('@/pages/admin/VoiceLibraryPage').then((m) => ({ default: m.VoiceLibraryPage })));
/* [v184] 剧本生成五阶段工作流配置页 */
const ScriptWorkflowPage = lazy(() => import('@/pages/admin/ScriptWorkflowPage').then((m) => ({ default: m.default })));
/* [B6-需求3] admin 火山虚拟人像库配置 */
const VolcAssetPage = lazy(() => import('@/pages/admin/VolcAssetPage').then((m) => ({ default: m.VolcAssetPage })));
/* [v294] 火山语音合成配置：数字人口播的前置依赖（v293 只做了拦截提示，没有配置页） */
const VolcTtsPage = lazy(() => import('@/pages/admin/VolcTtsPage').then((m) => ({ default: m.VolcTtsPage })));
/* [v292] 本地人像库：与「火山人像库」方向相反（那个是推上去，这个拉下来） */
const PortraitLibraryPage = lazy(() => import('@/pages/admin/PortraitLibraryPage').then((m) => ({ default: m.PortraitLibraryPage })));
const TenantDashboardPage = lazy(() => import('@/pages/tenant/TenantDashboardPage').then((m) => ({ default: m.TenantDashboardPage })));
const TenantUsersPage = lazy(() => import('@/pages/tenant/TenantUsersPage').then((m) => ({ default: m.TenantUsersPage })));
const TenantCodesPage = lazy(() => import('@/pages/tenant/TenantCodesPage').then((m) => ({ default: m.TenantCodesPage })));
const TenantStatsPage = lazy(() => import('@/pages/tenant/TenantStatsPage').then((m) => ({ default: m.TenantStatsPage })));
const TenantModelsPage = lazy(() => import('@/pages/tenant/TenantModelsPage').then((m) => ({ default: m.TenantModelsPage })));
const TenantAssetReviewPage = lazy(() => import('@/pages/tenant/TenantAssetReviewPage').then((m) => ({ default: m.TenantAssetReviewPage })));

import { Loader2 } from 'lucide-react';
import { AdminLayout } from '@/components/layouts/AdminLayout';
import { TenantLayout } from '@/components/layouts/TenantLayout';
import { UserLayout } from '@/components/layouts/UserLayout';
import { useApp } from '@/contexts/AppContext';

export interface RouteConfig {
  name: string;
  path: string;
  element: ReactNode;
  visible?: boolean;
  public?: boolean;
}

/** 前台守卫: 未登录跳转登录页（会话恢复中显示加载态） */
function RequireUser({ children }: { children: ReactNode }) {
  const { currentUser, loading } = useApp();
  if (loading) return <RouteLoading />;
  if (!currentUser) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

/** 后台守卫: 非管理员跳转管理员登录页 */
function RequireAdmin({ children }: { children: ReactNode }) {
  const { currentUser, loading } = useApp();
  if (loading) return <RouteLoading />;
  if (!currentUser || currentUser.role !== 'admin') return <Navigate to="/admin/login" replace />;
  return <>{children}</>;
}

/** 租户子后台守卫: 非租户管理员跳转租户登录页 */
function RequireTenantAdmin({ children }: { children: ReactNode }) {
  const { currentUser, loading } = useApp();
  if (loading) return <RouteLoading />;
  if (!currentUser || currentUser.role !== 'tenant_admin') return <Navigate to="/tenant/login" replace />;
  return <>{children}</>;
}

/** 会话恢复加载态（[v73i] 同时作为路由懒加载的 Suspense fallback） */
export function RouteLoading() {
  return (
    <div className="flex min-h-screen w-full items-center justify-center">
      <div className="flex flex-col items-center gap-3 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
        <span className="text-sm">正在恢复会话…</span>
      </div>
    </div>
  );
}

export const routes: RouteConfig[] = [
  /* 前台 */
  { name: '登录注册', path: '/login', element: <LoginPage />, public: true },
  { name: '注册', path: '/register', element: <RegisterPage />, public: true },
  { name: '项目列表', path: '/', element: <RequireUser><UserLayout><DashboardPage /></UserLayout></RequireUser> },
  { name: '创作工作流', path: '/project/:id', element: <RequireUser><UserLayout><StudioPage /></UserLayout></RequireUser> },
  { name: '剧本管理', path: '/project/:id/script-edit', element: <RequireUser><UserLayout><ScriptEditPage /></UserLayout></RequireUser>, visible: false },
  { name: '分镜管理', path: '/project/:id/storyboard-management', element: <RequireUser><UserLayout><StoryboardManagePage /></UserLayout></RequireUser>, visible: false },
  /* [v231] 已删除 `{ name: '视频工作台', path: '/video-studio' }` 路由（页面文件也一并删除）：
     老工作台已被分镜管理页内的 ShotMakePanel 取代。旧链接会落到通配路由 → 回首页。 */
  /* v53: 成片合成工作台（合成导出入口） */
  { name: '成片工作台', path: '/project/:id/render-studio', element: <RequireUser><UserLayout><RenderStudioPage /></UserLayout></RequireUser> },
  { name: '模型配置', path: '/models', element: <RequireUser><UserLayout><ModelsPage /></UserLayout></RequireUser>, visible: false },
  { name: '资产库', path: '/assets', element: <RequireUser><UserLayout><AssetsPage /></UserLayout></RequireUser> },
  { name: '资产生成任务', path: '/assets/tasks', element: <RequireUser><UserLayout><AssetGenerationTasksPage /></UserLayout></RequireUser> },
  { name: '积分管理', path: '/credits', element: <RequireUser><UserLayout><CreditsPage /></UserLayout></RequireUser> },
  /* [v300] 我的形象：入口挂在右上角用户弹窗（UserMenu），路由必须与之一致 */
  { name: '我的形象', path: '/portraits', element: <RequireUser><UserLayout><PortraitsPage /></UserLayout></RequireUser> },
  /* [v308] 形象换装：从「我的形象」页点「去换装」进来。visible:false —— 不进左侧导航，
     它是「我的形象」的一个动作而不是一个并列页面（避免导航栏越堆越长）。 */
  { name: '形象换装', path: '/portraits/dress-up', element: <RequireUser><UserLayout><DressUpPage /></UserLayout></RequireUser>, visible: false },
  { name: '个人设置', path: '/settings', element: <RequireUser><UserLayout><SettingsPage /></UserLayout></RequireUser> },

  /* 管理后台 */
  /* [v274] 成片分享：/s/{code}，凭随机码访问。刻意不套 UserLayout —— 对无账号的人也要能看 */
  { name: '成片分享', path: '/s/:code', element: <SharePage />, public: true, visible: false },
  { name: '忘记密码', path: '/forgot-password', element: <ForgotPasswordPage />, public: true, visible: false },
  { name: '租户登录', path: '/tenant/login', element: <TenantLoginPage />, public: true, visible: false },
  { name: '管理员登录', path: '/admin/login', element: <AdminLoginPage />, public: true },
  { name: '租户管理', path: '/admin/tenants', element: <RequireAdmin><AdminLayout><TenantsPage /></AdminLayout></RequireAdmin> },
  { name: '模型供应商', path: '/admin/providers', element: <RequireAdmin><AdminLayout><ProvidersPage /></AdminLayout></RequireAdmin> },
  { name: '模型目录', path: '/admin/models', element: <RequireAdmin><AdminLayout><ModelsCatalogPage /></AdminLayout></RequireAdmin> },
  { name: '资产审核', path: '/admin/asset-review', element: <RequireAdmin><AdminLayout><AssetReviewPage mode="admin" /></AdminLayout></RequireAdmin> },
  { name: '积分计费配置', path: '/admin/billing', element: <RequireAdmin><AdminLayout><BillingPage /></AdminLayout></RequireAdmin> },
  { name: '套餐配置', path: '/admin/packages', element: <RequireAdmin><AdminLayout><PackagesPage /></AdminLayout></RequireAdmin> },
  { name: '数据统计', path: '/admin/stats', element: <RequireAdmin><AdminLayout><StatsPage /></AdminLayout></RequireAdmin> },
  { name: '系统设置', path: '/admin/system', element: <RequireAdmin><AdminLayout><SystemPage /></AdminLayout></RequireAdmin> },
  { name: '兑换码管理', path: '/admin/redemption-codes', element: <RequireAdmin><AdminLayout><RedemptionCodesPage /></AdminLayout></RequireAdmin> },
  { name: '请求日志', path: '/admin/third-party-logs', element: <RequireAdmin><AdminLayout><ThirdPartyLogsPage /></AdminLayout></RequireAdmin> },
  /* [v78] admin 内容运营：系统风格库 + 任务提示词管理 */
  { name: '系统风格库', path: '/admin/style-library', element: <RequireAdmin><AdminLayout><StyleLibraryPage /></AdminLayout></RequireAdmin> },
  { name: '任务提示词管理', path: '/admin/prompt-templates', element: <RequireAdmin><AdminLayout><PromptTemplatesPage /></AdminLayout></RequireAdmin> },
  /* [v271] skill 库：必须紧挨「任务提示词管理」——两者是同一件事的两个维度，
     放远了运营找不到（历史教训：漏加菜单 = 功能存在但用户点不到） */
  { name: 'skill 库', path: '/admin/skills', element: <RequireAdmin><AdminLayout><SkillLibraryPage /></AdminLayout></RequireAdmin> },
  /* [v236b] 音色库：与「系统风格库」并列，都是用户端可选项的运营维护入口 */
  { name: '音色库', path: '/admin/voice-library', element: <RequireAdmin><AdminLayout><VoiceLibraryPage /></AdminLayout></RequireAdmin> },
  /* [v184] 剧本五阶段工作流配置页 */
  { name: '剧本生成流程', path: '/admin/script-workflow', element: <RequireAdmin><AdminLayout><ScriptWorkflowPage /></AdminLayout></RequireAdmin> },
  /* [B6-需求3] 火山虚拟人像库配置 */
  { name: '火山人像库', path: '/admin/volc-asset', element: <RequireAdmin><AdminLayout><VolcAssetPage /></AdminLayout></RequireAdmin> },
  /* [v292] 本地人像库：把火山预置人像拉回来转存，供口播/数字人挑脸。
     与上一项紧邻——两者是同一件事的两端（推上去 / 拉下来），菜单里分开摆容易找不到。 */
  { name: '本地人像库', path: '/admin/portrait-library', element: <RequireAdmin><AdminLayout><PortraitLibraryPage /></AdminLayout></RequireAdmin> },
  /* [v308] 形象换装单品库：紧挨「本地人像库」——两者是同一件事的两端
     （人像库管「脸」，单品库管「身上穿的」），摆远了运营会漏掉其中一个 */
  { name: '换装单品库', path: '/admin/look-library', element: <RequireAdmin><AdminLayout><LookLibraryPage /></AdminLayout></RequireAdmin> },
  /* [v294] 语音合成配置：紧挨人像库 —— 数字人口播需要「一张脸 + 一段声音」，
     两个配置入口摆在一起才不容易漏掉其中一个 */
  { name: '语音合成配置', path: '/admin/volc-tts', element: <RequireAdmin><AdminLayout><VolcTtsPage /></AdminLayout></RequireAdmin> },

  /* 租户子后台 */
  { name: '租户仪表盘', path: '/tenant/dashboard', element: <RequireTenantAdmin><TenantLayout><TenantDashboardPage /></TenantLayout></RequireTenantAdmin> },
  { name: '租户用户管理', path: '/tenant/users', element: <RequireTenantAdmin><TenantLayout><TenantUsersPage /></TenantLayout></RequireTenantAdmin> },
  { name: '租户兑换码管理', path: '/tenant/codes', element: <RequireTenantAdmin><TenantLayout><TenantCodesPage /></TenantLayout></RequireTenantAdmin> },
  { name: '租户数据统计', path: '/tenant/stats', element: <RequireTenantAdmin><TenantLayout><TenantStatsPage /></TenantLayout></RequireTenantAdmin> },
  { name: '租户模型管理', path: '/tenant/models', element: <RequireTenantAdmin><TenantLayout><TenantModelsPage /></TenantLayout></RequireTenantAdmin> },
  { name: '租户资产审核', path: '/tenant/asset-review', element: <RequireTenantAdmin><TenantLayout><TenantAssetReviewPage /></TenantLayout></RequireTenantAdmin> },
];
