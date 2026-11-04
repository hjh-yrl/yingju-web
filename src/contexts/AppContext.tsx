/* @refresh reset */
/* v45(任务1): 会话加固——debug 日志 + sessionStorage 缓存用户 + 主动续期 + 单飞登出 */
/* 全局应用状态: 后端 API 驱动（Supabase 持久化） */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import type {
  AnomalyRecord,
  BillingRule,
  CallLog,
  CreditTransaction,
  MemberLevel,
  ModelProvider,
  NodeModelConfig,
  PayCreateResult,
  PayStatusResult,
  PointsTotals,
  Project,
  RechargePackage,
  Tenant,
  User,
  WorkflowNodeId,
} from '@/types';
import { api, ApiError, tokenStore, tokenExpiredByStore } from '@/services/api';
import { SessionExpiredModal } from '@/components/common/SessionExpiredModal';
import { NODE_NAME } from '@/services/constants';

export interface CallResult {
  success: boolean;
  credits: number;
  tokens: number;
}

/* 空节点配置模板（登录后按需填充） */
const emptyNodeConfig: Record<WorkflowNodeId, NodeModelConfig> = {
  script: { providerId: '', modelId: '', apiKey: '', timeout: 60, retries: 3 },
  assets: { providerId: '', modelId: '', apiKey: '', timeout: 120, retries: 2 },
  storyboard: { providerId: '', modelId: '', apiKey: '', timeout: 60, retries: 3 },
  image: { providerId: '', modelId: '', apiKey: '', timeout: 180, retries: 2 },
  video: { providerId: '', modelId: '', apiKey: '', timeout: 600, retries: 1 },
  voice: { providerId: '', modelId: '', apiKey: '', timeout: 120, retries: 3 },
  subtitle: { providerId: '', modelId: '', apiKey: '', timeout: 30, retries: 2 },
  export: { providerId: '', modelId: '', apiKey: '', timeout: 900, retries: 1 },
};

interface AppState {
  /* 状态 */
  loading: boolean;
  currentUser: User | null;
  tenants: Tenant[];
  projects: Project[];
  providers: ModelProvider[];
  nodeConfigs: Record<WorkflowNodeId, NodeModelConfig>;
  billingRules: BillingRule[];
  transactions: CreditTransaction[];
  /* [v134] 累计值由服务端聚合返回，勿对 transactions 求和（只含最近 200 条） */
  pointsTotals: PointsTotals;
  callLogs: CallLog[];
  anomalies: AnomalyRecord[];
  packages: RechargePackage[];
  memberLevels: MemberLevel[];
  myTenant: Tenant | null;
  applyBalance: (balance: number) => void;
  /* [v173-需求5] 重新拉取积分流水与余额（剧集重写等已扣费场景需刷新明细） */
  reloadTransactions: () => Promise<void>;
  /* 认证 */
  login: (username: string, password: string, isAdmin?: boolean) => Promise<boolean>;
  register: (username: string, password: string) => Promise<boolean>;
  registerByPhone: (phone: string, code: string, password: string) => Promise<boolean>;
  loginByPhone: (phone: string, password: string) => Promise<boolean>;
  /* [v292] 邮箱注册 / 统一登录 / 改绑邮箱。
     与上面几个老方法不同：这三个**失败直接抛错**（不吞掉、不弹 toast），
     由页面把错误内联显示在表单里 —— 项目约定不用弹窗式反馈。 */
  registerByEmail: (phone: string, email: string, code: string, password: string) => Promise<void>;
  loginByAccount: (account: string, password: string) => Promise<void>;
  updateEmail: (email: string) => Promise<void>;
  logout: () => void;
  changePassword: (oldPwd: string, newPwd: string) => Promise<boolean>;
  /* 项目 */
  /* [v211] needScript：false = 该项目跳过剧本环节（顶部不出现「剧本管理」） */
  createProject: (name: string, type: Project['type'], totalEpisodes?: number, aspectRatio?: string, videoResolution?: string, needScript?: boolean) => Promise<string>;
  deleteProject: (id: string) => void;
  updateProject: (id: string, patch: Partial<Project>) => void;
  /** [B6-fix3] 刷新项目列表缓存（拆解落库后需同步） */
  refreshProjects: () => Promise<void>;
  /* 配置 */
  updateNodeConfig: (nodeId: WorkflowNodeId, patch: Partial<NodeModelConfig>) => void;
  saveNodeConfig: (nodeId: WorkflowNodeId, patch: Partial<NodeModelConfig>) => Promise<void>;
  updateBillingRule: (nodeId: WorkflowNodeId, patch: Partial<BillingRule>) => void;
  saveBillingRules: () => Promise<void>;
  testProviderConnection: (id: string) => Promise<void>;
  /* 积分 */
  /* [v293] 充值改为真实支付。
     createPay 建单拿到二维码/跳转链接，payStatus 轮询到账；
     两者都**失败直接抛错**，由页面内联显示（项目约定：不用弹窗式反馈）。 */
  createPay: (req: { packageId?: string; money?: number; type?: 'alipay' | 'wxpay' }) => Promise<PayCreateResult>;
  payStatus: (outTradeNo: string) => Promise<PayStatusResult>;
  /** 支付成功后刷新余额 + 流水 + 租户配额（三处都要跟，少一处页面数字就对不上） */
  refreshAfterPay: () => Promise<void>;
  callModel: (nodeId: WorkflowNodeId, opts?: { projectId?: string; simulateFail?: boolean }) => Promise<CallResult>;
  /* 管理后台 */
  addTenant: (t: { name: string; status: string; quota: number; permissions: string[]; tenantAdminPhone?: string; tenantAdminName?: string }) => Promise<void>;
  updateTenant: (id: string, patch: Partial<Tenant>) => Promise<void>;
  deleteTenant: (id: string) => Promise<void>;
  addProvider: (p: Omit<ModelProvider, 'id' | 'latency'> & { apiKey?: string }) => Promise<void>;
  updateProvider: (id: string, patch: Partial<ModelProvider> & { apiKey?: string }) => Promise<void>;
  reloadProviders: () => Promise<void>;
  deleteProvider: (id: string) => Promise<void>;
  testProvider: (id: string) => Promise<void>;
  resolveAnomaly: (id: string) => Promise<void>;
  addPackage: (p: Omit<RechargePackage, 'id' | 'salesCount' | 'createdAt'>) => Promise<void>;
  updatePackage: (id: string, patch: Partial<RechargePackage>) => Promise<void>;
  deletePackage: (id: string) => Promise<void>;
  updateMemberLevel: (id: string, patch: Partial<MemberLevel>) => Promise<void>;
  refreshStats: () => Promise<void>;
}

/* HMR 防护: context 挂 globalThis，热替换新旧模块共享同一实例，
   避免新 Provider 与旧消费者持有不同 context 导致 useApp 抛错 */
const APP_CTX_KEY = '__yingju_app_context__';
const AppContext = ((globalThis as Record<string, unknown>)[APP_CTX_KEY] ??=
  createContext<AppState | null>(null)) as React.Context<AppState | null>;

/* 友好错误提示 */
const errToast = (e: unknown) => {
  const msg = e instanceof ApiError ? e.message : '服务暂时不可用，请稍后重试';
  toast.error(msg);
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [loading, setLoading] = useState(true);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [providers, setProviders] = useState<ModelProvider[]>([]);
  const [nodeConfigs, setNodeConfigs] = useState<Record<WorkflowNodeId, NodeModelConfig>>(emptyNodeConfig);
  const [billingRules, setBillingRules] = useState<BillingRule[]>([]);
  const [transactions, setTransactions] = useState<CreditTransaction[]>([]);
  /* [v134] 累计充值/消耗/退款：服务端聚合值（transactions 只回最近 200 条，不能求和当累计） */
  const [pointsTotals, setPointsTotals] = useState<PointsTotals>({ recharge: 0, consume: 0, refund: 0 });
  const [callLogs, setCallLogs] = useState<CallLog[]>([]);
  const [anomalies, setAnomalies] = useState<AnomalyRecord[]>([]);
  const [packages, setPackages] = useState<RechargePackage[]>([]);
  const [memberLevels, setMemberLevels] = useState<MemberLevel[]>([]);
  const [myTenant, setMyTenant] = useState<Tenant | null>(null);
  /* v44(任务1): 单飞守卫——并发 401 只触发一次登出，避免重复提示/竞态 */
  const loggingOutRef = useRef(false);

  /* 加载登录用户数据（allSettled: 单个非关键请求失败不影响整体登录态） */
  const loadUserData = useCallback(async (user: User) => {
    loggingOutRef.current = false;
    setCurrentUser(user);
    const [p, pt, nc, cl, provs, myT] = await Promise.allSettled([
      api.projects(),
      api.points(),
      api.nodeConfigs(),
      api.callLogs(),
      api.providers(),
      api.myTenant(),
    ]);
    const val = <T,>(r: PromiseSettledResult<{ [k: string]: T }>) => (r.status === 'fulfilled' ? r.value : null);
    const projects = val<unknown>(p as PromiseSettledResult<{ projects: unknown }>);
    if (projects) setProjects(projects.projects as Project[]);
    const points = val<unknown>(pt as PromiseSettledResult<{ transactions: unknown }>);
    if (points) setTransactions(points.transactions as CreditTransaction[]);
    /* [v134] 累计充值/消耗/退款取服务端聚合值（transactions 明细只有最近 200 条） */
    if (pt.status === 'fulfilled') {
      const v = pt.value as { totalRecharge?: number; totalConsume?: number; totalRefund?: number };
      setPointsTotals({
        recharge: Number(v.totalRecharge ?? 0),
        consume: Number(v.totalConsume ?? 0),
        refund: Number(v.totalRefund ?? 0),
      });
    }
    const nodeC = val<unknown>(nc as PromiseSettledResult<{ configs: unknown }>);
    if (nodeC) setNodeConfigs((prev) => ({ ...prev, ...(nodeC.configs as Record<WorkflowNodeId, NodeModelConfig>) }));
    const logs = val<unknown>(cl as PromiseSettledResult<{ logs: unknown }>);
    if (logs) setCallLogs(logs.logs as CallLog[]);
    const provsVal = val<unknown>(provs as PromiseSettledResult<{ providers: unknown }>);
    if (provsVal) setProviders(provsVal.providers as ModelProvider[]);
    const myTVal = val<unknown>(myT as PromiseSettledResult<{ tenant: unknown }>);
    if (myTVal) setMyTenant(myTVal.tenant as Tenant | null);
    /* 仅当后端明确返回 401 + 业务码 AUTH_EXPIRED（token 真失效）才视为登录失效 */
    const authFailed = [p, pt, nc, cl, provs, myT].some(
      (r) => r.status === 'rejected' && (r.reason as ApiError | undefined)?.status === 401 && tokenExpiredByStore(),
    );
    if (authFailed) {
      /* v46(任务4): 不再自动登出——弹模态让用户选择；取消则保留本地状态 */
      if (!loggingOutRef.current) {
        loggingOutRef.current = true;
        console.info('[auth] session expired → show modal (authFailed in loadUserData)');
        setSessionExpired(true);
      }
      return;
    }
    if (user.role === 'admin') {
      const [ts, brs, pks, mls, ans] = await Promise.allSettled([
        api.adminTenants(), api.adminBilling(), api.packages(), api.memberLevels(), api.adminAnomalies(),
      ]);
      const tsVal = val<unknown>(ts as PromiseSettledResult<{ tenants: unknown }>);
      if (tsVal) setTenants(tsVal.tenants as Tenant[]);
      const brsVal = val<unknown>(brs as PromiseSettledResult<{ rules: unknown }>);
      if (brsVal) setBillingRules(brsVal.rules as BillingRule[]);
      const pksVal = val<unknown>(pks as PromiseSettledResult<{ packages: unknown }>);
      if (pksVal) setPackages(pksVal.packages as RechargePackage[]);
      const mlsVal = val<unknown>(mls as PromiseSettledResult<{ memberLevels: unknown }>);
      if (mlsVal) setMemberLevels(mlsVal.memberLevels as MemberLevel[]);
      const ansVal = val<unknown>(ans as PromiseSettledResult<{ anomalies: unknown }>);
      if (ansVal) setAnomalies(ansVal.anomalies as AnomalyRecord[]);
    }
  }, []);

  /* 初始化：token 存在则恢复会话 */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      /* v45(任务1): sessionStorage 缓存上次用户，刷新瞬间先显示，避免白屏/误判 */
      try {
        const cached = sessionStorage.getItem('yingju_user_cache');
        if (cached && !currentUser) setCurrentUser(JSON.parse(cached) as User);
      } catch { /* 忽略缓存解析失败 */ }
      if (tokenStore.get()) {
        try {
          const me = await api.me();
          if (!cancelled) await loadUserData(me);
        } catch (e) {
          /* 仅真实登录失效（token 已被 request 层清除）才退出；网络/服务抖动保留登录态，下次刷新自动恢复 */
          if (tokenExpiredByStore()) {
            console.info('[auth] session expired → show modal (restoreSession AUTH_EXPIRED)');
            setSessionExpired(true);
          } else {
            console.warn('[auth] 会话恢复失败（非登录失效），保留登录态', e);
            toast.error('网络或服务暂时不可用，已保留登录状态，请稍后重试');
          }
        }
      }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* v45(任务1): 主动续期——每 5 分钟拉一次 /me，刷新会话滑动续期，避开 401 race */
  useEffect(() => {
    if (!currentUser) return;
    const timer = setInterval(() => {
      if (!tokenStore.get()) return;
      void api.me().catch((e) => console.warn('[auth] 主动续期失败（已忽略）', e));
    }, 5 * 60 * 1000);
    return () => clearInterval(timer);
  }, [currentUser]);

  /* v45(任务1): 同步用户缓存，供刷新瞬间回显 */
  useEffect(() => {
    if (currentUser) {
      try { sessionStorage.setItem('yingju_user_cache', JSON.stringify(currentUser)); } catch { /* 忽略 */ }
    }
  }, [currentUser]);

  /* ========== 认证 ========== */
  const login = useCallback(async (username: string, password: string, isAdmin = false) => {
    try {
      const { token, user } = await api.login(username.trim(), password);
      if (isAdmin && user.role !== 'admin') { toast.error('该账号不是管理员'); return false; }
      if (!isAdmin && user.role === 'admin') { toast.error('请使用普通创作者账号登录前台'); return false; }
      tokenStore.set(token);
      await loadUserData(user);
      toast.success(`欢迎回来，${user.nickname || user.username}`);
      return true;
    } catch (e) { errToast(e); return false; }
  }, [loadUserData]);

  const registerByPhone = useCallback(async (phone: string, code: string, password: string) => {
    try {
      const { token, user } = await api.registerByPhone(phone.trim(), code.trim(), password);
      tokenStore.set(token);
      await loadUserData(user);
      toast.success(`注册成功，赠送 1000 积分`);
      return true;
    } catch (e) { errToast(e); return false; }
  }, [loadUserData]);

  const loginByPhone = useCallback(async (phone: string, password: string) => {
    try {
      const { token, user } = await api.loginByPhone(phone.trim(), password);
      tokenStore.set(token);
      await loadUserData(user);
      toast.success(`欢迎回来，${user.nickname}`);
      return true;
    } catch (e) { errToast(e); return false; }
  }, [loadUserData]);

  /* [v292] 邮箱注册：失败**抛错**而不是吞掉，页面拿去做内联提示 */
  const registerByEmail = useCallback(async (phone: string, email: string, code: string, password: string) => {
    const { token, user } = await api.registerByEmail(phone.trim(), email.trim(), code.trim(), password);
    tokenStore.set(token);
    await loadUserData(user);
  }, [loadUserData]);

  /* [v292] 统一登录：一个输入框吃 手机号 / 邮箱 / 用户名，后端按格式判别 */
  const loginByAccount = useCallback(async (account: string, password: string) => {
    const { token, user } = await api.loginByAccount(account.trim(), password);
    tokenStore.set(token);
    await loadUserData(user);
  }, [loadUserData]);

  /* [v292] 改绑邮箱：成功后就地刷新 currentUser，页面不必再拉一次 /me */
  const updateEmail = useCallback(async (email: string) => {
    const user = await api.updateEmail(email.trim());
    setCurrentUser(user);
  }, []);

  const register = useCallback(async (username: string, password: string) => {    try {
      const { token, user } = await api.register(username.trim(), password);
      tokenStore.set(token);
      await loadUserData(user);
      toast.success('注册成功，赠送 1000 创作积分');
      return true;
    } catch (e) { errToast(e); return false; }
  }, [loadUserData]);

  const logout = useCallback(() => {
    console.info('[auth] logout fired by: explicit logout()');
    api.logout().catch(() => undefined);
    tokenStore.clear();
    setCurrentUser(null);
    setProjects([]);
    setTransactions([]);
    setNodeConfigs(emptyNodeConfig);
    setCallLogs([]);
    setMyTenant(null);
    setTenants([]);
    setBillingRules([]);
    setPackages([]);
    setMemberLevels([]);
    setAnomalies([]);
  }, []);

  /* v46(任务4): 会话过期模态控制 */
  const [sessionExpired, setSessionExpired] = useState(false);
  const confirmSessionExpired = useCallback(() => {
    setSessionExpired(false);
    loggingOutRef.current = false;
    logout();
    window.location.href = '/login';
  }, [logout]);
  const dismissSessionExpired = useCallback(() => {
    setSessionExpired(false);
    loggingOutRef.current = false;
  }, []);

  const changePassword = useCallback(async (oldPwd: string, newPwd: string) => {
    try {
      await api.changePassword(oldPwd, newPwd);
      toast.success('密码修改成功');
      return true;
    } catch (e) { errToast(e); return false; }
  }, []);

  /* ========== 项目 ========== */
  const createProject = useCallback(async (name: string, type: Project['type'], totalEpisodes?: number, aspectRatio?: string, videoResolution?: string, needScript?: boolean) => {
    try {
      const { project } = await api.createProject(name, type, totalEpisodes, aspectRatio, videoResolution, needScript);
      setProjects((prev) => [project, ...prev]);
      toast.success(`项目「${name}」创建成功`);
      return project.id;
    } catch (e) {
      errToast(e);
      return '';
    }
  }, []);

  const deleteProject = useCallback(async (id: string) => {
    try {
      await api.deleteProject(id);
      setProjects((prev) => prev.filter((p) => p.id !== id));
      toast.success('项目及关联数据已删除');
    } catch (e) { errToast(e); }
  }, []);

  const updateProject = useCallback((id: string, patch: Partial<Project>) => {
    /* 乐观更新本地，静默回写后端 */
    setProjects((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: new Date().toLocaleString('zh-CN', { hour12: false }) } : p)));
    api.updateProject(id, patch).catch((e) => {
      errToast(e);
      api.projects().then((r) => setProjects(r.projects)).catch(() => undefined);
    });
  }, []);

  /** [B6-fix3] 刷项目列表 —— 视频拆解落库后，新项目尚未出现在 Context 缓存中，
   * 直接 navigate 到 /project/{id} 会导致 StudioPage 找不到项目（显示"不存在或已删除"）。
   * 跳转前必须先拉最新列表。 */
  const refreshProjects = useCallback(async () => {
    try {
      const r = await api.projects();
      if (r) setProjects(r.projects);
    } catch { /* 静默 */ }
  }, []);

  /* ========== 配置 ========== */
  const updateNodeConfig = useCallback((nodeId: WorkflowNodeId, patch: Partial<NodeModelConfig>) => {
    setNodeConfigs((prev) => ({ ...prev, [nodeId]: { ...prev[nodeId], ...patch } }));
  }, []);

  const saveNodeConfig = useCallback(async (nodeId: WorkflowNodeId, patch: Partial<NodeModelConfig>) => {
    setNodeConfigs((prev) => ({ ...prev, [nodeId]: { ...prev[nodeId], ...patch } }));
    try {
      await api.updateNodeConfig(nodeId, { ...nodeConfigs[nodeId], ...patch });
      toast.success(`「${NODE_NAME[nodeId]}」节点模型配置已保存`);
    } catch (e) { errToast(e); }
  }, [nodeConfigs]);

  const updateBillingRule = useCallback((nodeId: WorkflowNodeId, patch: Partial<BillingRule>) => {
    setBillingRules((prev) => prev.map((r) => (r.nodeId === nodeId ? { ...r, ...patch } : r)));
  }, []);

  const saveBillingRules = useCallback(async () => {
    try {
      await Promise.all(billingRules.map((r) => api.updateBillingRule(r.nodeId, r)));
      toast.success('计费规则已全量保存并生效');
    } catch (e) { errToast(e); }
  }, [billingRules]);

  const reloadProviders = useCallback(async () => {
    try {
      const r = await api.adminProviders();
      setProviders(r.providers);
    } catch { /* 静默失败 */ }
  }, []);

  const testProviderConnection = useCallback(async (id: string) => {
    try {
      const r = await api.testProvider(id);
      const p = providers.find((x) => x.id === id);
      toast.success(`「${p?.name}」连通正常 · 延迟 ${r.latency}ms`);
    } catch (e) { errToast(e); }
  }, [providers]);

  /* ========== 积分 ========== */
  const applyBalance = useCallback((balance: number) => {
    setCurrentUser((prev) => (prev ? { ...prev, credits: balance } : prev));
  }, []);

  const reloadTransactions = useCallback(async () => {
    try {
      const r = await api.points();
      setTransactions(r.transactions);
      /* [v134] 累计值以服务端聚合为准（不能对 200 条明细求和） */
      setPointsTotals({
        recharge: Number(r.totalRecharge ?? 0),
        consume: Number(r.totalConsume ?? 0),
        refund: Number(r.totalRefund ?? 0),
      });
      applyBalance(r.balance);
    } catch { /* 静默 */ }
  }, [applyBalance]);

  /* [v293] 建单：device 按 UA 自动判断 —— PC 端让平台返回二维码，移动端返回跳转链。
     注意不要在这里 catch：调用方（支付弹窗）要把后端的真实错误（如「支付通道尚未开通」）
     原样显示在弹窗里。 */
  const createPay = useCallback(async (req: { packageId?: string; money?: number; type?: 'alipay' | 'wxpay' }) => {
    const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
    const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
    return api.payCreate({ ...req, type: req.type ?? 'alipay', device: isMobile ? 'mobile' : 'pc' });
  }, []);

  const payStatus = useCallback(async (outTradeNo: string) => api.payStatus(outTradeNo), []);

  const refreshAfterPay = useCallback(async () => {
    await reloadTransactions();
    try {
      const t = await api.myTenant();
      setMyTenant(t.tenant);
    } catch { /* 租户信息拿不到不影响余额显示 */ }
  }, [reloadTransactions]);

  /* 模型调用：后端扣费 + 日志 + 异常监控 */
  const callModel = useCallback(async (
    nodeId: WorkflowNodeId,
    opts?: { projectId?: string; simulateFail?: boolean }
  ): Promise<CallResult> => {
    if (!currentUser) { toast.error('请先登录'); return { success: false, credits: 0, tokens: 0 }; }
    const config = nodeConfigs[nodeId];
    const provider = providers.find((p) => p.id === config?.providerId);
    try {
      const res = await api.consume({
        nodeId,
        nodeName: NODE_NAME[nodeId],
        providerName: provider?.name ?? '未知供应商',
        modelName: config?.modelId || '-',
        projectId: opts?.projectId,
        simulateFail: opts?.simulateFail,
      });
      /* 静默刷新余额 / 流水 / 日志 */
      reloadTransactions();
      api.callLogs().then((r) => setCallLogs(r.logs)).catch(() => undefined);
      if (!res.success) {
        toast.error(`${NODE_NAME[nodeId]}节点调用失败：${res.error ?? '未知错误'}`);
        return { success: false, credits: 0, tokens: 0 };
      }
      applyBalance(res.balance ?? currentUser.credits);
      return { success: true, credits: res.credits, tokens: res.tokens };
    } catch (e) {
      errToast(e);
      return { success: false, credits: 0, tokens: 0 };
    }
  }, [currentUser, nodeConfigs, providers, applyBalance, reloadTransactions]);

  /* ========== 管理后台 ========== */
  const addTenant = useCallback(async (t: { name: string; status: string; quota: number; permissions: string[]; tenantAdminPhone?: string; tenantAdminName?: string }) => {
    try {
      const { tenant } = await api.addTenant(t);
      setTenants((prev) => [...prev, tenant]);
      toast.success(`租户「${t.name}」创建成功`);
    } catch (e) { errToast(e); }
  }, []);

  const updateTenant = useCallback(async (id: string, patch: Partial<Tenant>) => {
    try {
      const { tenant } = await api.updateTenant(id, patch);
      if (tenant) setTenants((prev) => prev.map((t) => (t.id === id ? tenant : t)));
      if (patch.status) toast.success('租户状态已更新');
      else toast.success('租户信息已更新');
    } catch (e) { errToast(e); }
  }, []);

  const deleteTenant = useCallback(async (id: string) => {
    try {
      await api.deleteTenant(id);
      setTenants((prev) => prev.filter((t) => t.id !== id));
      toast.success('租户及其所有数据已删除');
    } catch (e) { errToast(e); }
  }, []);

  const addProvider = useCallback(async (p: Omit<ModelProvider, 'id' | 'latency'> & { apiKey?: string }) => {
    try {
      const { provider } = await api.addProvider(p);
      setProviders((prev) => [...prev, provider]);
      toast.success(`供应商「${p.name}」已接入`);
    } catch (e) { errToast(e); }
  }, []);

  const updateProvider = useCallback(async (id: string, patch: Partial<ModelProvider> & { apiKey?: string }) => {
    setProviders((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    try {
      const { provider } = await api.updateProvider(id, patch);
      setProviders((prev) => prev.map((p) => (p.id === id ? provider : p)));
    } catch (e) { errToast(e); }
  }, []);

  const deleteProvider = useCallback(async (id: string) => {
    try {
      await api.deleteProvider(id);
      setProviders((prev) => prev.filter((p) => p.id !== id));
      toast.success('供应商已删除');
    } catch (e) { errToast(e); }
  }, []);

  const testProvider = useCallback(async (id: string) => {
    try {
      const r = await api.testProvider(id);
      const p = providers.find((x) => x.id === id);
      toast.success(`「${p?.name}」连通正常 · 延迟 ${r.latency}ms`);
      setProviders((prev) => prev.map((x) => (x.id === id ? { ...x, latency: r.latency } : x)));
    } catch (e) { errToast(e); }
  }, [providers]);

  const resolveAnomaly = useCallback(async (id: string) => {
    try {
      await api.resolveAnomaly(id);
      setAnomalies((prev) => prev.map((a) => (a.id === id ? { ...a, resolved: true } : a)));
      toast.success('异常记录已标记处理');
    } catch (e) { errToast(e); }
  }, []);

  const addPackage = useCallback(async (p: Omit<RechargePackage, 'id' | 'salesCount' | 'createdAt'>) => {
    try {
      const { package: pkg } = await api.addPackage(p);
      setPackages((prev) => [pkg, ...prev]);
      toast.success(`套餐「${p.name}」已创建`);
    } catch (e) { errToast(e); }
  }, []);

  const updatePackage = useCallback(async (id: string, patch: Partial<RechargePackage>) => {
    setPackages((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    try {
      const { package: pkg } = await api.updatePackage(id, patch);
      if (pkg) setPackages((prev) => prev.map((p) => (p.id === id ? pkg : p)));
      if (patch.status) {
        const name = packages.find((p) => p.id === id)?.name;
        if (name) toast.success(`套餐「${name}」已${patch.status === 'enabled' ? '启用' : '停用'}`);
      }
    } catch (e) { errToast(e); }
  }, [packages]);

  const deletePackage = useCallback(async (id: string) => {
    try {
      await api.deletePackage(id);
      setPackages((prev) => prev.filter((p) => p.id !== id));
    } catch (e) { errToast(e); }
  }, []);

  const updateMemberLevel = useCallback(async (id: string, patch: Partial<MemberLevel>) => {
    setMemberLevels((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
    try {
      await api.updateMemberLevel(id, patch);
    } catch (e) {
      errToast(e);
      api.memberLevels().then((r) => setMemberLevels(r.memberLevels)).catch(() => undefined);
    }
  }, []);

  const refreshStats = useCallback(async () => {
    try {
      const { stats } = await api.adminStats();
      setTenants(stats.tenants);
      setProviders(stats.providers);
      setAnomalies(stats.anomalies);
    } catch (e) { errToast(e); }
  }, []);

  const value = useMemo(
    () => ({
      loading, currentUser, tenants, projects, providers, nodeConfigs, billingRules,
      transactions, pointsTotals, callLogs, anomalies, packages, memberLevels, myTenant,
      login, register, registerByPhone, loginByPhone, logout, changePassword,
      registerByEmail, loginByAccount, updateEmail,
      createProject, deleteProject, updateProject, refreshProjects,
      updateNodeConfig, updateBillingRule, saveNodeConfig, saveBillingRules, testProviderConnection,
      createPay, payStatus, refreshAfterPay, callModel, applyBalance, reloadTransactions,
      addTenant, updateTenant, deleteTenant,
      addProvider, updateProvider, deleteProvider, testProvider, reloadProviders, resolveAnomaly,
      addPackage, updatePackage, deletePackage, updateMemberLevel, refreshStats,
    }),
    [
      loading, currentUser, tenants, projects, providers, nodeConfigs, billingRules,
      transactions, pointsTotals, callLogs, anomalies, packages, memberLevels, myTenant,
      login, register, registerByPhone, loginByPhone, logout, changePassword,
      registerByEmail, loginByAccount, updateEmail,
      createProject, deleteProject, updateProject, refreshProjects,
      updateNodeConfig, updateBillingRule, saveNodeConfig, saveBillingRules, testProviderConnection,
      createPay, payStatus, refreshAfterPay, callModel,
      addTenant, updateTenant, deleteTenant,
      addProvider, updateProvider, deleteProvider, testProvider, reloadProviders, resolveAnomaly,
      addPackage, updatePackage, deletePackage, updateMemberLevel, refreshStats, applyBalance,
      reloadTransactions,
    ]
  );

  return (
    <AppContext.Provider value={value}>
      {children}
      <SessionExpiredModal open={sessionExpired} onConfirm={confirmSessionExpired} onCancel={dismissSessionExpired} />
    </AppContext.Provider>
  );
};

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp 必须在 AppProvider 内使用');
  return ctx;
}
