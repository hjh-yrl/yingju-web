/* 管理后台: 系统设置
   [v120] 新增「对象存储」配置卡片：local / MinIO 切换 + MinIO 参数配置，
   secretKey 脱敏回显（"******"），留空保存 = 不修改；保存后后端即时切换存储引擎
   [v162e-4] 新增「并发配置」卡片：生图每轮并行张数 / 上游密钥并发数 / 最小请求间隔，
   保存即热生效（后端 SysConfigService 写库后立即 reload 推送 KeyGate + 线程池），无需重启。
   交互遵循项目约定：不弹 toast，用「当前生效值」与按钮文案变化表达反馈。 */
import { Box, CreditCard, Database, Globe, HardDrive, Image as ImageIcon, KeyRound, Loader2, Mail, Save, Server, ShieldCheck, Upload, UploadCloud, Zap } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/services/api';

export const SystemPage: React.FC = () => {
  const [oldPwd, setOldPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [settings, setSettings] = useState({
    autoRetry: true,
    anomalyNotify: true,
    weeklyReport: false,
    newTenantAudit: true,
  });

  /* ---------- [v120] 对象存储配置 ---------- */
  const [storage, setStorage] = useState<{
    type: 'local' | 'minio';
    endpoint: string;
    accessKey: string;
    secretKey: string;
    bucket: string;
    publicBase: string;
    enabled: boolean;
    hasSecretKey: boolean;
    hasAccessKey: boolean;
  }>({ type: 'local', endpoint: '', accessKey: '', secretKey: '', bucket: 'yingju', publicBase: '', enabled: true, hasSecretKey: false, hasAccessKey: false });
  const [storageLoading, setStorageLoading] = useState(false);
  const [storageSaving, setStorageSaving] = useState(false);
  /* [v133j] 站点 Logo 配置 */
  const [siteLogo, setSiteLogo] = useState(() => localStorage.getItem('yingju_site_logo') ?? '');
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [storageMigrating, setStorageMigrating] = useState(false);
  const [currentType, setCurrentType] = useState<'local' | 'minio'>('local');

  /* ---------- [v162e-4] 系统并发配置 ----------
     这些值原先是 Java 常量（生图每轮 3 张、同 key 并发 1 = 硬串行），
     现在落库 sys_configs，后台改完点保存即热生效（不用重启后端）。 */
  type SysCfgItem = { key: string; value: string; defaultValue: string; group: string; valueType: string; name: string; remark: string; modified: boolean; updatedAt: string | null; updatedBy: string | null };
  const [cfgItems, setCfgItems] = useState<SysCfgItem[]>([]);
  const [cfgDraft, setCfgDraft] = useState<Record<string, string>>({});
  const [cfgGroups, setCfgGroups] = useState<string[]>([]);
  const [cfgEffective, setCfgEffective] = useState<{ keyConcurrency: number; keyMinGapMs: number }>({ keyConcurrency: 10, keyMinGapMs: 0 });
  const [cfgLoading, setCfgLoading] = useState(false);
  const [cfgSaving, setCfgSaving] = useState(false);

  const loadSysConfigs = useCallback(async () => {
    setCfgLoading(true);
    try {
      const res = await api.adminSysConfigs();
      setCfgItems(res.items ?? []);
      setCfgGroups(res.groups ?? []);
      setCfgDraft(Object.fromEntries((res.items ?? []).map((i) => [i.key, i.value])));
      setCfgEffective({ keyConcurrency: res.keyConcurrency, keyMinGapMs: res.keyMinGapMs });
    } catch {
      /* 读取失败保持空列表，不弹窗（项目约定：不用 toast 做操作反馈） */
    } finally {
      setCfgLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSysConfigs();
  }, [loadSysConfigs]);

  const handleSaveSysConfigs = async (e: React.FormEvent) => {
    e.preventDefault();
    setCfgSaving(true);
    try {
      const res = await api.saveAdminSysConfigs(cfgDraft);
      /* 保存后回读，用「最新生效值」表达成功，不弹提示 */
      setCfgEffective({ keyConcurrency: res.keyConcurrency, keyMinGapMs: res.keyMinGapMs });
      await loadSysConfigs();
    } catch {
      await loadSysConfigs();
    } finally {
      setCfgSaving(false);
    }
  };

  /* 加载当前存储配置（GET admin/storage-config） */
  const loadStorageConfig = useCallback(async () => {
    setStorageLoading(true);
    try {
      const { config } = await api.adminStorageConfig();
      setStorage({
        type: (config.type === 'minio' ? 'minio' : 'local'),
        endpoint: config.endpoint ?? '',
        accessKey: config.accessKey ?? '',
        secretKey: '', /* 脱敏值不回填输入框 */
        bucket: config.bucket || 'yingju',
        publicBase: config.publicBase ?? '',
        enabled: config.enabled,
        hasSecretKey: config.hasSecretKey,
        hasAccessKey: config.hasAccessKey,
      });
      setCurrentType(config.type === 'minio' ? 'minio' : 'local');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '读取存储配置失败');
    } finally {
      setStorageLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStorageConfig();
  }, [loadStorageConfig]);

  const handleSaveStorage = async (e: React.FormEvent) => {
    e.preventDefault();
    /* 切到 MinIO 时必填 endpoint / public-base（后端同样校验，前端提前提示） */
    if (storage.type === 'minio') {
      if (!storage.endpoint.trim()) {
        toast.error('MinIO 模式必须填写 endpoint');
        return;
      }
      if (!storage.publicBase.trim()) {
        toast.error('MinIO 模式必须填写 public-base（公网访问前缀）');
        return;
      }
    }
    setStorageSaving(true);
    try {
      const res = await api.saveAdminStorageConfig({
        type: storage.type,
        endpoint: storage.endpoint.trim() || undefined,
        accessKey: storage.accessKey.trim() || undefined,
        /* secretKey 留空 = 不修改（首次配置时需填写） */
        secretKey: storage.secretKey.trim() || undefined,
        bucket: storage.bucket.trim() || 'yingju',
        publicBase: storage.publicBase.trim() || undefined,
        enabled: storage.enabled,
      });
      setCurrentType(res.currentType === 'minio' ? 'minio' : 'local');
      toast.success(res.message || '存储配置已保存');
      setStorage((s) => ({ ...s, secretKey: '' }));
      /* 保存后重新拉取一次（刷新 hasSecretKey / 实际生效配置） */
      await loadStorageConfig();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '保存存储配置失败');
    } finally {
      setStorageSaving(false);
    }
  };

  /* ---------- [v292] 邮件服务配置 ----------
     注册验证码改为走邮箱，邮局参数（SMTP 账号/授权码）存 sys_mail_config，后台改完即时生效。
     三条约定与对象存储一致：授权码回显 ******、留空保存=不修改、保存后立即生效。 */
  type MailCfg = {
    provider: 'log' | 'smtp';
    host: string;
    port: number;
    username: string;
    password: string;
    fromName: string;
    sslEnabled: boolean;
    enabled: boolean;
    realChannel: boolean;
    updatedAt: string;
  };
  const [mail, setMail] = useState<MailCfg>({
    provider: 'log', host: '', port: 465, username: '', password: '',
    fromName: '映剧AI', sslEnabled: true, enabled: true, realChannel: false, updatedAt: '',
  });
  const [mailLoading, setMailLoading] = useState(false);
  const [mailSaving, setMailSaving] = useState(false);
  const [mailTesting, setMailTesting] = useState(false);
  const [mailMsg, setMailMsg] = useState('');
  const [mailErr, setMailErr] = useState('');

  const loadMailConfig = useCallback(async () => {
    setMailLoading(true);
    try {
      const { config } = await api.adminMailConfig();
      setMail({
        provider: config.provider === 'smtp' ? 'smtp' : 'log',
        host: config.host ?? '',
        port: config.port ?? 465,
        username: config.username ?? '',
        password: '', /* 脱敏值不回填输入框 */
        fromName: config.fromName || '映剧AI',
        sslEnabled: config.sslEnabled !== false,
        enabled: config.enabled !== false,
        realChannel: !!config.realChannel,
        updatedAt: config.updatedAt ?? '',
      });
    } catch (e) {
      setMailErr(e instanceof Error ? e.message : '读取邮件配置失败');
    } finally {
      setMailLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMailConfig();
  }, [loadMailConfig]);

  const handleSaveMail = async (e: React.FormEvent) => {
    e.preventDefault();
    setMailMsg('');
    setMailErr('');
    setMailSaving(true);
    try {
      const res = await api.saveAdminMailConfig({
        provider: mail.provider,
        host: mail.host.trim() || undefined,
        port: mail.port || undefined,
        username: mail.username.trim() || undefined,
        /* 留空 = 不修改已存的授权码 */
        password: mail.password.trim() || undefined,
        fromName: mail.fromName.trim() || undefined,
        sslEnabled: mail.sslEnabled,
        enabled: mail.enabled,
      });
      await loadMailConfig();
      setMailMsg(res.message || '已保存');
    } catch (err) {
      setMailErr(err instanceof Error ? err.message : '保存邮件配置失败');
    } finally {
      setMailSaving(false);
    }
  };

  /* 发一封自检邮件：服务器/端口/加密方式/授权码四项有一个错，这里立刻会报出来 */
  const handleTestMail = async () => {
    setMailMsg('');
    setMailErr('');
    setMailTesting(true);
    try {
      await api.testAdminMailConfig(mail.username.trim() || undefined);
      setMailMsg(`测试邮件已发往 ${mail.username.trim() || '发件邮箱'}，请去收件箱（含垃圾箱）确认`);
    } catch (err) {
      setMailErr(err instanceof Error ? err.message : '测试邮件发送失败');
    } finally {
      setMailTesting(false);
    }
  };

  /* ---------- [v293] 支付服务配置 ----------
     [v296] 两条通道并存：
       epay    = 易支付 V2，SHA256withRSA，商户私钥签名、平台公钥验签
       epay_v1 = 易支付 V1，MD5(排序串+商户密钥)，只要 pid + 商户密钥，不涉及公私钥
     三条约定与邮件/存储一致：密钥回显 ******、留空保存=不修改、保存后立即生效。
     ⚠️ 密钥只在这里填，不要贴到聊天/工单/截图里 —— 泄露等于别人能伪造回调。 */
  type PayProvider = 'off' | 'epay' | 'epay_v1';
  type PayCfg = {
    provider: PayProvider;
    enabled: boolean;
    gateway: string;
    pid: string;
    merchantKey: string;
    privateKey: string;
    platformPublicKey: string;
    notifyBase: string;
    frontBase: string;
    creditRate: number;
    minAmount: number;
    ready: boolean;
    notifyUrl: string;
    returnUrl: string;
    updatedAt: string;
  };
  const [pay, setPay] = useState<PayCfg>({
    provider: 'off', enabled: false, gateway: 'https://pay.powcloud.cn', pid: '',
    merchantKey: '', privateKey: '', platformPublicKey: '', notifyBase: '', frontBase: '',
    creditRate: 50, minAmount: 1, ready: false, notifyUrl: '', returnUrl: '', updatedAt: '',
  });
  const [payLoading, setPayLoading] = useState(false);
  const [paySaving, setPaySaving] = useState(false);
  const [payTesting, setPayTesting] = useState(false);
  const [payMsg, setPayMsg] = useState('');
  const [payErr, setPayErr] = useState('');
  const [payRaw, setPayRaw] = useState('');

  const loadPayConfig = useCallback(async () => {
    setPayLoading(true);
    try {
      const { config } = await api.payConfig();
      setPay({
        provider: config.provider === 'epay' ? 'epay'
          : config.provider === 'epay_v1' ? 'epay_v1' : 'off',
        enabled: !!config.enabled,
        gateway: config.gateway ?? '',
        pid: config.pid ?? '',
        merchantKey: '',           /* [v296] 脱敏值不回填 */
        privateKey: '',            /* 脱敏值不回填输入框 */
        platformPublicKey: '',     /* 同上；要换就在框里填新的 */
        notifyBase: config.notifyBase ?? '',
        frontBase: config.frontBase ?? '',
        creditRate: Number(config.creditRate ?? 50),
        minAmount: Number(config.minAmount ?? 1),
        ready: !!config.ready,
        notifyUrl: config.notifyUrl ?? '',
        returnUrl: config.returnUrl ?? '',
        updatedAt: config.updatedAt ?? '',
      });
    } catch (e) {
      setPayErr(e instanceof Error ? e.message : '读取支付配置失败');
    } finally {
      setPayLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPayConfig();
  }, [loadPayConfig]);

  const handleSavePay = async (e: React.FormEvent) => {
    e.preventDefault();
    setPayMsg('');
    setPayErr('');
    setPaySaving(true);
    try {
      const res = await api.savePayConfig({
        provider: pay.provider,
        enabled: pay.enabled,
        gateway: pay.gateway.trim(),
        pid: pay.pid.trim(),
        /* 留空 = 不修改已存的密钥 */
        merchantKey: pay.merchantKey.trim() || undefined,
        privateKey: pay.privateKey.trim() || undefined,
        platformPublicKey: pay.platformPublicKey.trim() || undefined,
        notifyBase: pay.notifyBase.trim(),
        frontBase: pay.frontBase.trim(),
        creditRate: pay.creditRate,
        minAmount: pay.minAmount,
      });
      await loadPayConfig();
      setPayMsg(res.msg || '已保存');
    } catch (err) {
      setPayErr(err instanceof Error ? err.message : '保存支付配置失败');
    } finally {
      setPaySaving(false);
    }
  };

  /* 测试连接：调平台 /api/merchant/info，零成本验证 pid+私钥是否配对 */
  const handleTestPay = async () => {
    setPayMsg('');
    setPayErr('');
    setPayRaw('');
    setPayTesting(true);
    try {
      const res = await api.testPayConfig();
      if (res.ok) {
        setPayMsg(res.msg);
        setPayRaw(res.raw);
      } else {
        setPayErr(res.msg);
        setPayRaw(res.raw || '');
      }
    } catch (err) {
      setPayErr(err instanceof Error ? err.message : '测试连接失败');
    } finally {
      setPayTesting(false);
    }
  };

  /* [v120c] 一键迁移：把存量本地对象（本地 MinIO / localhost 文件）上传到目标公网 MinIO 并替换 DB URL */
  const handleMigrateStorage = async () => {
    if (!storage.endpoint.trim() || !storage.publicBase.trim() || !storage.accessKey.trim() || !storage.secretKey.trim()) {
      toast.error('迁移前请先在表单填写目标 MinIO 的 endpoint / access-key / secret-key / public-base');
      return;
    }
    if (!window.confirm('将把当前所有存量图片/视频（本地存储或本地 MinIO）上传到目标 MinIO 并替换数据库 URL。\n\n迁移完成后需再点「保存并切换」正式切换存储。确定继续？')) {
      return;
    }
    setStorageMigrating(true);
    try {
      const res = await api.migrateStorage({
        endpoint: storage.endpoint.trim(),
        accessKey: storage.accessKey.trim(),
        secretKey: storage.secretKey.trim(),
        bucket: storage.bucket.trim() || 'yingju',
        publicBase: storage.publicBase.trim(),
      });
      toast.success(res.message || `迁移完成：成功 ${res.migrated}，失败 ${res.failed}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '迁移失败');
    } finally {
      setStorageMigrating(false);
    }
  };

  const handleSavePwd = (e: React.FormEvent) => {    e.preventDefault();
    if (newPwd.length < 6) {
      toast.error('新密码至少 6 位');
      return;
    }
    toast.success('管理员密码已修改');
    setOldPwd('');
    setNewPwd('');
  };

  const handleSaveSettings = () => toast.success('系统参数已保存');

  const toggle = (key: keyof typeof settings) => setSettings((s) => ({ ...s, [key]: !s[key] }));

  const SWITCH_ITEMS: { key: keyof typeof settings; title: string; desc: string }[] = [
    { key: 'autoRetry', title: '模型调用全局自动重试', desc: '所有节点调用失败后按节点配置的重试次数自动重新发起' },
    { key: 'anomalyNotify', title: '异常扣费实时通知', desc: '触发异常扣费阈值时通过站内信与邮件通知管理员' },
    { key: 'weeklyReport', title: '每周运营报告', desc: '每周一上午 9 点生成上周平台运营报告并发送至管理员邮箱' },
    { key: 'newTenantAudit', title: '新租户创建需审核', desc: '开启后新创建的租户需管理员二次审核方可启用' },
  ];

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-balance">系统设置</h1>
        <p className="text-sm text-muted-foreground mt-1">管理员密码、对象存储与平台级系统参数</p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* 修改管理员密码 */}
        <Card className="shadow-card">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-primary" /> 修改管理员密码
            </CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSavePwd} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="sys-old-pwd">原密码</Label>
                <Input id="sys-old-pwd" type="password" autoComplete="current-password" value={oldPwd} onChange={(e) => setOldPwd(e.target.value)} placeholder="输入原密码" required />
              </div>
              <div className="space-y-2">
                <Label htmlFor="sys-new-pwd">新密码</Label>
                <Input id="sys-new-pwd" type="password" autoComplete="new-password" value={newPwd} onChange={(e) => setNewPwd(e.target.value)} placeholder="至少 6 位" minLength={6} required />
              </div>
              <Button type="submit">确认修改</Button>
            </form>
          </CardContent>
        </Card>

        {/* 平台参数 */}
        <Card className="shadow-card">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Server className="h-4 w-4 text-primary" /> 平台参数
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            {SWITCH_ITEMS.map((item, i) => (
              <div key={item.key}>
                {i > 0 && <Separator className="my-3" />}
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{item.title}</div>
                    <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">{item.desc}</p>
                  </div>
                  <Switch checked={settings[item.key]} onCheckedChange={() => toggle(item.key)} />
                </div>
              </div>
            ))}
            <div className="pt-4">
              <Button onClick={handleSaveSettings}><Save className="h-4 w-4 mr-2" />保存参数</Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* [v133j] 站点信息：Logo 配置（URL 填写 + 本地上传） */}
      <Card className="shadow-card max-w-lg">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <ImageIcon className="h-4 w-4 text-primary" /> 站点 Logo
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="site-logo-url">Logo 图片 URL</Label>
            <div className="flex gap-2">
              <Input
                id="site-logo-url"
                className="flex-1"
                placeholder="https://example.com/logo.png"
                value={siteLogo}
                onChange={(e) => setSiteLogo(e.target.value)}
              />
              {/* [v133k] 上传本地图片 */}
              <Button
                type="button"
                variant="outline"
                disabled={uploadingLogo}
                onClick={() => fileInputRef.current?.click()}
              >
                {uploadingLogo ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Upload className="h-4 w-4 mr-2" />}
                {uploadingLogo ? '上传中…' : '上传图片'}
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/svg+xml,image/webp"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setUploadingLogo(true);
                  try {
                    const { url } = await api.adminUploadImage(file);
                    setSiteLogo(url);
                    toast.success('Logo 上传成功');
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : '上传失败');
                  } finally {
                    setUploadingLogo(false);
                    /* 重置 input 以便再次选择同一文件 */
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }
                }}
              />
            </div>
            <p className="text-xs text-muted-foreground">填入图片直链地址，或点击「上传图片」从本地上传。留空则使用默认图标。</p>
          </div>
          {siteLogo && (
            <div className="flex items-center gap-3 p-3 rounded-lg border bg-muted/30">
              <div className="flex h-10 w-10 items-center justify-center rounded bg-primary overflow-hidden shrink-0">
                <img src={siteLogo} alt="预览" className="h-full w-full object-cover" onError={(e) => (e.currentTarget.style.display = 'none')} />
              </div>
              <span className="text-xs text-muted-foreground truncate">{siteLogo}</span>
            </div>
          )}
          <Button
            onClick={() => {
              if (siteLogo) {
                localStorage.setItem('yingju_site_logo', siteLogo);
              } else {
                localStorage.removeItem('yingju_site_logo');
              }
              toast.success('Logo 已保存，刷新各页面后生效');
            }}
          >
            <Save className="h-4 w-4 mr-2" />保存
          </Button>
        </CardContent>
      </Card>

      {/* [v162e-4] 并发配置（生图并行张数 / 上游密钥并发数，保存即热生效、无需重启） */}
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Zap className="h-4 w-4 text-primary" /> 并发配置
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveSysConfigs} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
              <div className="space-y-1">
                <div className="text-xs text-muted-foreground">生图每轮并行张数</div>
                <div className="font-mono text-lg">{cfgDraft['asset.image.batchSize'] ?? '—'}</div>
              </div>
              <div className="space-y-1">
                <div className="text-xs text-muted-foreground">单密钥当前并发</div>
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className={cfgEffective.keyConcurrency > 1 ? 'border-success/60 text-success' : 'border-destructive/60 text-destructive'}>
                    {cfgEffective.keyConcurrency} 路
                  </Badge>
                  <span className="text-xs text-muted-foreground">{cfgEffective.keyConcurrency <= 1 ? '（=1 会串行出图）' : '并行出网'}</span>
                </div>
              </div>
              <div className="space-y-1">
                <div className="text-xs text-muted-foreground">同密钥最小间隔</div>
                <div className="font-mono">{cfgEffective.keyMinGapMs} ms {cfgEffective.keyMinGapMs === 0 && <span className="text-xs text-muted-foreground">（不限速）</span>}</div>
              </div>
            </div>

            <Separator />

            {cfgLoading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> 读取中…</div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {cfgGroups.map((g) => (
                  <React.Fragment key={g}>
                    {cfgItems.filter((i) => i.group === g).map((i) => (
                      <div key={i.key} className="space-y-2">
                        <Label htmlFor={`cfg-${i.key}`} className="flex items-center gap-2">
                          {i.name}
                          {i.modified && <Badge variant="outline" className="border-primary/60 text-primary text-[10px] px-1.5 py-0">已调整</Badge>}
                        </Label>
                        <Input
                          id={`cfg-${i.key}`}
                          type={i.valueType === 'int' || i.valueType === 'long' ? 'number' : 'text'}
                          className="font-mono"
                          value={cfgDraft[i.key] ?? ''}
                          onChange={(e) => setCfgDraft((d) => ({ ...d, [i.key]: e.target.value }))}
                        />
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          {i.remark}
                          {i.value !== i.defaultValue && <span className="ml-1">（默认 {i.defaultValue}）</span>}
                        </p>
                      </div>
                    ))}
                  </React.Fragment>
                ))}
              </div>
            )}

            <div className="flex items-center gap-2">
              <Button type="submit" disabled={cfgSaving || cfgLoading}>
                {cfgSaving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                {cfgSaving ? '保存中…' : '保存并立即生效'}
              </Button>
              <span className="text-xs text-muted-foreground">保存后无需重启后端，正在跑的生成任务下一轮即按新值执行</span>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* [v120] 对象存储配置（MinIO 可配置化） */}
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-primary" /> 对象存储
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveStorage} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
              <div className="space-y-1">
                <div className="text-xs text-muted-foreground flex items-center gap-1.5"><Globe className="h-3.5 w-3.5" />当前生效存储</div>
                <div className="flex items-center gap-2">
                  <Badge variant={currentType === 'minio' ? 'default' : 'outline'} className={currentType === 'minio' ? 'border-primary/60 text-primary' : 'border-success/60 text-success'}>
                    {currentType === 'minio' ? 'MinIO 对象存储' : '本地存储'}
                  </Badge>
                  <span className="text-xs text-muted-foreground">{storageLoading ? '读取中…' : '保存后即时切换'}</span>
                </div>
              </div>
              <div className="space-y-1">
                <div className="text-xs text-muted-foreground flex items-center gap-1.5"><Database className="h-3.5 w-3.5" />参考图上传位置</div>
                <div className="font-mono">{currentType === 'minio' ? 'MinIO bucket' : '本地磁盘'}</div>
              </div>
              <div className="space-y-1">
                <div className="text-xs text-muted-foreground flex items-center gap-1.5"><Box className="h-3.5 w-3.5" />模型 API 图片传参</div>
                <div className="font-mono">{currentType === 'minio' ? '公网 URL（无需 base64）' : 'base64 字节流'}</div>
              </div>
            </div>

            <Separator />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="storage-type">存储类型</Label>
                <Select
                  value={storage.type}
                  onValueChange={(v) => setStorage((s) => ({ ...s, type: v === 'minio' ? 'minio' : 'local' }))}
                >
                  <SelectTrigger id="storage-type" className="w-full">
                    <SelectValue placeholder="选择存储类型" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="local">本地存储</SelectItem>
                    <SelectItem value="minio">MinIO 对象存储</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">本地存储无需额外配置；MinIO 需填写下方参数</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="storage-bucket">Bucket</Label>
                <Input id="storage-bucket" value={storage.bucket} onChange={(e) => setStorage((s) => ({ ...s, bucket: e.target.value }))} placeholder="yingju" />
                <p className="text-xs text-muted-foreground">对象存储桶名，默认 yingju</p>
              </div>
            </div>

            {storage.type === 'minio' && (
              <>
                <Separator />
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="storage-endpoint">Endpoint</Label>
                    <Input id="storage-endpoint" value={storage.endpoint} onChange={(e) => setStorage((s) => ({ ...s, endpoint: e.target.value }))} placeholder="http://localhost:9000" />
                    <p className="text-xs text-muted-foreground">MinIO 服务地址（含端口），如 http://localhost:9000</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="storage-public-base">Public Base（公网访问前缀）</Label>
                    <Input id="storage-public-base" value={storage.publicBase} onChange={(e) => setStorage((s) => ({ ...s, publicBase: e.target.value }))} placeholder="http://localhost:9000/yingju" />
                    <p className="text-xs text-muted-foreground">模型 API 下载参考图用的公网前缀，如 http://服务器IP:9000/yingju</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="storage-access-key">Access Key</Label>
                    <Input id="storage-access-key" value={storage.accessKey} onChange={(e) => setStorage((s) => ({ ...s, accessKey: e.target.value }))} placeholder={storage.hasAccessKey ? '已配置（留空不修改）' : 'minioadmin'} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="storage-secret-key">Secret Key</Label>
                    <Input id="storage-secret-key" type="password" value={storage.secretKey} onChange={(e) => setStorage((s) => ({ ...s, secretKey: e.target.value }))} placeholder={storage.hasSecretKey ? '已配置（留空不修改）' : 'minioadmin'} autoComplete="new-password" />
                    <p className="text-xs text-muted-foreground">已保存过的密钥不回显，留空保存即沿用原值</p>
                  </div>
                </div>
              </>
            )}

            <div className="flex items-center justify-between gap-4 pt-1">
              <div className="flex items-center gap-2 text-sm">
                <Switch checked={storage.enabled} onCheckedChange={(v) => setStorage((s) => ({ ...s, enabled: v }))} id="storage-enabled" />
                <Label htmlFor="storage-enabled" className="cursor-pointer">启用当前存储配置</Label>
              </div>
              <div className="flex items-center gap-2">
                {/* [v120c] 一键迁移存量对象到目标 MinIO */}
                <Button type="button" variant="outline" disabled={storageMigrating || storageLoading}
                        onClick={handleMigrateStorage} title="把当前本地/本地 MinIO 的存量对象上传到表单填写的目标 MinIO 并替换数据库 URL">
                  {storageMigrating ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <UploadCloud className="h-4 w-4 mr-2" />}
                  {storageMigrating ? '迁移中…' : '一键迁移到目标 MinIO'}
                </Button>
                <Button type="submit" disabled={storageSaving || storageLoading}>
                  {storageSaving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                  {storageSaving ? '保存中…' : '保存并切换'}
                </Button>
              </div>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* [v292] 邮件服务：注册验证码走邮箱，参数后台可改、保存即热生效 */}
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Mail className="h-4 w-4 text-primary" /> 邮件服务
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveMail} className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">当前状态</span>
              {mail.realChannel ? (
                <Badge variant="outline" className="border-success/60 text-success">真实发信</Badge>
              ) : (
                <Badge variant="outline">只写日志 · 验证码不会真的发出</Badge>
              )}
              {mail.updatedAt && <span className="ml-auto text-muted-foreground">上次更新 {mail.updatedAt}</span>}
            </div>

            <div className="space-y-2 max-w-xs">
              <Label htmlFor="mail-provider">发送方式</Label>
              <Select
                value={mail.provider}
                onValueChange={(v) => { setMail((m) => ({ ...m, provider: v as 'log' | 'smtp' })); setMailMsg(''); setMailErr(''); }}
              >
                <SelectTrigger id="mail-provider"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="smtp">SMTP 真实发信</SelectItem>
                  <SelectItem value="log">只写日志（本地自测）</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {mail.provider === 'smtp' && (
              <>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-2 md:col-span-2">
                    <Label htmlFor="mail-host">SMTP 服务器</Label>
                    <Input id="mail-host" value={mail.host} placeholder="smtp.qq.com"
                           onChange={(e) => setMail((m) => ({ ...m, host: e.target.value }))} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="mail-port">端口</Label>
                    <Input id="mail-port" inputMode="numeric" value={mail.port}
                           onChange={(e) => setMail((m) => ({ ...m, port: Number(e.target.value.replace(/\D/g, '')) || 0 }))} />
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="mail-username">SMTP 账号（发件邮箱）</Label>
                    <Input id="mail-username" value={mail.username} placeholder="your@qq.com"
                           onChange={(e) => setMail((m) => ({ ...m, username: e.target.value }))} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="mail-password">授权码</Label>
                    <Input id="mail-password" type="password" value={mail.password}
                           placeholder={mail.realChannel ? '已配置（留空不修改）' : 'QQ/163 是 16 位授权码，不是登录密码'}
                           autoComplete="new-password"
                           onChange={(e) => setMail((m) => ({ ...m, password: e.target.value }))} />
                  </div>
                </div>
                <div className="space-y-2 max-w-xs">
                  <Label htmlFor="mail-from-name">发件人名称</Label>
                  <Input id="mail-from-name" value={mail.fromName}
                         onChange={(e) => setMail((m) => ({ ...m, fromName: e.target.value }))} />
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  QQ / 163 邮箱：先在网页版「设置 → 账户」开启 POP3/SMTP 服务，会得到一串 16 位授权码，填到上面这一栏。
                  授权码只显示一次，且不是登录密码。
                </p>
              </>
            )}

            <div className="flex flex-wrap items-center gap-6">
              <div className="flex items-center gap-2 text-sm">
                <Switch checked={mail.sslEnabled} id="mail-ssl"
                        onCheckedChange={(v) => setMail((m) => ({ ...m, sslEnabled: v }))} />
                <Label htmlFor="mail-ssl" className="cursor-pointer">SSL 加密（465 端口开，587 端口关）</Label>
              </div>
              <div className="flex items-center gap-2 text-sm">
                <Switch checked={mail.enabled} id="mail-enabled"
                        onCheckedChange={(v) => setMail((m) => ({ ...m, enabled: v }))} />
                <Label htmlFor="mail-enabled" className="cursor-pointer">启用邮件服务</Label>
              </div>
            </div>

            {/* 内联反馈，不弹 toast */}
            {mailErr && <p data-testid="mail-error" className="text-xs text-destructive leading-relaxed">{mailErr}</p>}
            {!mailErr && mailMsg && <p data-testid="mail-msg" className="text-xs text-muted-foreground leading-relaxed">{mailMsg}</p>}

            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" onClick={() => void handleTestMail()}
                      disabled={mailTesting || mailSaving || mail.provider !== 'smtp' || !mail.realChannel}>
                {mailTesting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Mail className="h-4 w-4 mr-2" />}
                {mailTesting ? '发送中…' : '发送测试邮件'}
              </Button>
              <Button type="submit" disabled={mailSaving || mailLoading}>
                {mailSaving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                {mailSaving ? '保存中…' : '保存邮件配置'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* [v293] 支付服务：易支付 V2（SHA256withRSA），密钥后台可改、保存即热生效 */}
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <CreditCard className="h-4 w-4 text-primary" /> 支付服务
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSavePay} className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted-foreground">当前状态</span>
              {pay.ready ? (
                <Badge variant="outline" className="border-success/60 text-success">可收款</Badge>
              ) : (
                <Badge variant="outline">未开通 · 充值页会提示「暂未开通」</Badge>
              )}
              {pay.updatedAt && <span className="ml-auto text-muted-foreground">上次更新 {pay.updatedAt}</span>}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="pay-provider">支付通道</Label>
                <Select
                  value={pay.provider}
                  onValueChange={(v) => { setPay((p) => ({ ...p, provider: v as PayProvider })); setPayMsg(''); setPayErr(''); }}
                >
                  <SelectTrigger id="pay-provider"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="epay">易支付 V2（RSA 私钥）</SelectItem>
                    <SelectItem value="epay_v1">易支付 V1（MD5 商户密钥）</SelectItem>
                    <SelectItem value="off">关闭支付</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="pay-gateway">网关地址</Label>
                <Input id="pay-gateway" placeholder="https://pay.powcloud.cn"
                       value={pay.gateway}
                       onChange={(e) => setPay((p) => ({ ...p, gateway: e.target.value }))} />
              </div>
            </div>

            {/* [v296] V1/V2 都需要 pid、汇率、回调地址，只有密钥类字段不同 */}
            {pay.provider !== 'off' && (
              <>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="pay-pid">商户 ID（pid）</Label>
                    {/* [v295] 原来 placeholder 写死 1000（文档示例值），会诱导用户照抄 → 平台按该商户
                        的公钥验签必然失败，报「商户公钥错误」。改为引导填自己后台的商户号。 */}
                    <Input id="pay-pid" placeholder="商户后台 → 个人资料 → API 信息 里的商户 ID（不是文档示例的 1000）"
                           value={pay.pid}
                           onChange={(e) => setPay((p) => ({ ...p, pid: e.target.value }))} />
                    <p className="text-[11px] text-muted-foreground">1000 是官方文档里的示例商户号，填它会一直报「签名校验失败」。</p>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="pay-rate">兑换汇率（1 元 = 多少积分）</Label>
                    <Input id="pay-rate" type="number" min={1}
                           value={pay.creditRate}
                           onChange={(e) => setPay((p) => ({ ...p, creditRate: Number(e.target.value) || 0 }))} />
                  </div>
                  {/* [v299] 以前 min_amount 只能改库，管理员没法调 → 想用 0.1 元试真实支付做不到 */}
                  <div className="space-y-2">
                    <Label htmlFor="pay-min-amount">最低支付金额（元）</Label>
                    <Input id="pay-min-amount" type="number" min={0.01} step="0.01"
                           value={pay.minAmount}
                           onChange={(e) => setPay((p) => ({ ...p, minAmount: Number(e.target.value) || 0 }))} />
                    <p className="text-[11px] text-muted-foreground">充值页下限跟这里走；试真实支付可设 0.01。</p>
                  </div>
                </div>

                {/* [v296] V1 只要一串商户密钥（MD5 加盐），不涉及公私钥 */}
                {pay.provider === 'epay_v1' && (
                  <div className="space-y-2">
                    <Label htmlFor="pay-merchant-key">商户密钥</Label>
                    <Input id="pay-merchant-key"
                           placeholder="商户后台 → 个人资料 → API 信息 里的「商户密钥」，一串字符；留空 = 不修改"
                           value={pay.merchantKey}
                           onChange={(e) => setPay((p) => ({ ...p, merchantKey: e.target.value }))}
                           className="font-mono text-xs" />
                    <p className="text-[11px] text-muted-foreground leading-relaxed">
                      V1 用 MD5(参数串 + 商户密钥) 签名，不需要 RSA 私钥；区分大小写，别带空格和换行。
                    </p>
                  </div>
                )}

                {/* V2 才要 RSA 私钥 + 平台公钥 */}
                {pay.provider === 'epay' && (
                  <>
                    <div className="space-y-2">
                      <Label htmlFor="pay-private-key">商户私钥</Label>
                      <Textarea id="pay-private-key" rows={4}
                                placeholder="商户后台 → 个人资料 → API 信息 → 生成商户 RSA 密钥对，复制这里；留空 = 不修改"
                                value={pay.privateKey}
                                onChange={(e) => setPay((p) => ({ ...p, privateKey: e.target.value }))}
                                className="font-mono text-xs" />
                      <p className="text-[11px] text-muted-foreground leading-relaxed">
                        用于给请求签名。PKCS#8（BEGIN PRIVATE KEY）与 PKCS#1（BEGIN RSA PRIVATE KEY）都支持，后端自动识别；也可以只贴 Base64 正文。
                      </p>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="pay-public-key">平台公钥（可选）</Label>
                      <Textarea id="pay-public-key" rows={3}
                                placeholder="填了就会对平台返回/回调验签；留空则回调只当通知、以主动查单结果为准"
                                value={pay.platformPublicKey}
                                onChange={(e) => setPay((p) => ({ ...p, platformPublicKey: e.target.value }))}
                                className="font-mono text-xs" />
                    </div>
                  </>
                )}

                <Separator />

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="pay-notify-base">后端公网地址（拼回调）</Label>
                    <Input id="pay-notify-base" placeholder="https://api.example.com 或 http://8.134.196.145:8080"
                           value={pay.notifyBase}
                           onChange={(e) => setPay((p) => ({ ...p, notifyBase: e.target.value }))} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="pay-front-base">前端地址（支付完跳回）</Label>
                    <Input id="pay-front-base" placeholder="https://app.example.com"
                           value={pay.frontBase}
                           onChange={(e) => setPay((p) => ({ ...p, frontBase: e.target.value }))} />
                  </div>
                </div>

                {/* 这两个地址要原样填到支付平台后台，所以直接展示、方便复制 */}
                {pay.notifyUrl && (
                  <div className="rounded-md border border-border bg-muted/40 p-3 space-y-1 text-xs">
                    <div className="text-muted-foreground">回调地址（填到支付平台后台）</div>
                    <div className="font-mono break-all">{pay.notifyUrl}</div>
                    {pay.returnUrl && (
                      <>
                        <div className="text-muted-foreground pt-1">支付完成跳回</div>
                        <div className="font-mono break-all">{pay.returnUrl}</div>
                      </>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <Switch id="pay-enabled" checked={pay.enabled}
                          onCheckedChange={(v) => setPay((p) => ({ ...p, enabled: v }))} />
                  <Label htmlFor="pay-enabled" className="cursor-pointer">启用支付</Label>
                </div>
              </>
            )}

            {/* 内联反馈，不弹 toast */}
            {payErr && <p className="text-xs text-destructive leading-relaxed break-words">{payErr}</p>}
            {!payErr && payMsg && <p className="text-xs text-muted-foreground leading-relaxed break-words">{payMsg}</p>}
            {payRaw && (
              <details className="text-xs">
                <summary className="cursor-pointer text-muted-foreground">平台原始返回</summary>
                <pre className="mt-1 max-h-40 overflow-auto rounded-md border border-border bg-muted/40 p-2 font-mono text-[11px] whitespace-pre-wrap break-all">{payRaw}</pre>
              </details>
            )}

            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" onClick={() => void handleTestPay()}
                      disabled={payTesting || paySaving || !pay.ready}>
                {payTesting ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <ShieldCheck className="h-4 w-4 mr-2" />}
                {payTesting ? '测试中…' : '测试连接'}
              </Button>
              <Button type="submit" disabled={paySaving || payLoading}>
                {paySaving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                {paySaving ? '保存中…' : '保存支付配置'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* 环境信息 */}
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Database className="h-4 w-4 text-primary" /> 环境信息
          </CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground flex items-center gap-1.5"><Globe className="h-3.5 w-3.5" />平台版本</div>
            <div className="font-mono">映剧AI v1.0.0</div>
          </div>
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5" />多租户隔离</div>
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="border-success/60 text-success">已启用</Badge>
              <span className="text-xs text-muted-foreground">行级隔离</span>
            </div>
          </div>
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground flex items-center gap-1.5"><Database className="h-3.5 w-3.5" />存储引擎</div>
            <div className="font-mono">{currentType === 'minio' ? 'MinIO Object Storage' : 'Supabase Postgres / 本地'}</div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
