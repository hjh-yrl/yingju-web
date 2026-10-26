/* [B6-需求3] 管理后台：火山虚拟人像库配置（火山官方 Ark / AK-SK 鉴权）
   流程：填 AK/SK + 项目名（默认 default）+ 素材组 GroupId（在火山控制台自行创建）→ 保存
   说明：素材组不由本系统创建，只往用户指定的组里插入素材。
   同步范围：仅「人物」类角色资产；生成图片后自动上传火山并回写 volc_asset_id。
   交互：不使用 toast/弹窗，状态直接写在卡片上（保存结果 / 校验错误 / 同步计数）。 */
import { CheckCircle2, CircleAlert, CloudUpload, Database, Loader2, PlugZap, RefreshCw, Save, Send, UploadCloud, Users } from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { api } from '@/services/api';

type Feedback = { kind: 'ok' | 'warn' | 'error'; text: string } | null;

export const VolcAssetPage: React.FC = () => {
  const [accessKey, setAccessKey] = useState('');
  const [secretKey, setSecretKey] = useState('');
  const [projectName, setProjectName] = useState('default');
  const [assetGroupId, setAssetGroupId] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [hasAccessKey, setHasAccessKey] = useState(false);
  const [hasSecretKey, setHasSecretKey] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [syncingPending, setSyncingPending] = useState(false);
  /* [v175-需求5] 单资产重推：assetId 输入 + 上次结果展示 */
  const [resyncAssetId, setResyncAssetId] = useState('');
  const [resyncing, setResyncing] = useState(false);
  const [resyncResult, setResyncResult] = useState<{ kind: 'ok' | 'warn' | 'error'; text: string } | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [stats, setStats] = useState<{ total: number; synced: number; pending: number } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { config } = await api.adminVolcAssetConfig();
      setProjectName(config.projectName || 'default');
      setAssetGroupId(config.assetGroupId ?? '');
      setEnabled(config.enabled);
      setHasAccessKey(config.hasAccessKey);
      setHasSecretKey(config.hasSecretKey);
      setUpdatedAt(config.updatedAt ?? null);
      setAccessKey(''); /* 脱敏值不回填输入框 */
      setSecretKey('');
    } catch (e) {
      setFeedback({ kind: 'error', text: e instanceof Error ? e.message : '读取配置失败' });
    } finally {
      setLoading(false);
    }
    try {
      setStats(await api.volcAssetStats());
    } catch {
      setStats(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /* 凭据自检：用 AK/SK 真实调一次火山 ListAssetGroups，能通即签名有效 */
  const handleVerify = async () => {
    if (!hasAccessKey && !accessKey.trim()) {
      setFeedback({ kind: 'error', text: '请先填写 AccessKeyId' });
      return;
    }
    if (!hasSecretKey && !secretKey.trim()) {
      setFeedback({ kind: 'error', text: '请先填写 SecretAccessKey' });
      return;
    }
    setVerifying(true);
    setFeedback(null);
    try {
      const res = await api.discoverVolcProject({
        accessKey: accessKey.trim() || undefined,
        secretKey: secretKey.trim() || undefined,
        projectName: projectName.trim() || undefined,
      });
      setProjectName(res.projectName);
      if (res.groupId) setAssetGroupId(res.groupId);
      setFeedback({ kind: 'ok', text: res.message || 'AK/SK 验证通过' });
    } catch (e) {
      setFeedback({ kind: 'error', text: e instanceof Error ? e.message : '凭据验证失败' });
    } finally {
      setVerifying(false);
    }
  };

  /* 批量补齐存量：把「待同步」的角色资产全部排队上传（异步，完成后刷新统计） */
  const handleSyncPending = async () => {
    setSyncingPending(true);
    setFeedback(null);
    try {
      const res = await api.syncVolcPending();
      setFeedback({ kind: res.queued > 0 ? 'ok' : 'warn', text: res.message });
      /* 排队后数字不会立刻变，延迟刷新一次让用户看到进展 */
      if (res.queued > 0) setTimeout(() => void load(), 15000);
    } catch (e) {
      setFeedback({ kind: 'error', text: e instanceof Error ? e.message : '批量同步失败' });
    } finally {
      setSyncingPending(false);
    }
  };

  /* [v175-需求5] 单资产重推：输入资产 ID 调 /admin/volc-asset-config/resync/{id}。
     资产 ID 在资产管理/审核页表格里能看到（UUID 格式）。 */
  const handleResyncAsset = async () => {
    const id = resyncAssetId.trim();
    if (!id) {
      setResyncResult({ kind: 'error', text: '请填写资产 ID' });
      return;
    }
    setResyncing(true);
    setResyncResult(null);
    try {
      const res = await api.resyncVolcAsset(id);
      setResyncResult({ kind: 'ok', text: res.message });
      /* 异步执行：15s 后刷一次统计看是否成功回写 volc_asset_id */
      setTimeout(() => void load(), 15000);
    } catch (e) {
      setResyncResult({ kind: 'error', text: e instanceof Error ? e.message : '重推失败' });
    } finally {
      setResyncing(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasAccessKey && !accessKey.trim()) {
      setFeedback({ kind: 'error', text: '请填写火山 AccessKeyId' });
      return;
    }
    if (!hasSecretKey && !secretKey.trim()) {
      setFeedback({ kind: 'error', text: '请填写火山 SecretAccessKey' });
      return;
    }
    if (!projectName.trim()) {
      setFeedback({ kind: 'error', text: '请填写项目名（默认 default）' });
      return;
    }
    if (!assetGroupId.trim()) {
      setFeedback({ kind: 'error', text: '请填写素材组 GroupId（需先在火山控制台创建）' });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      const res = await api.saveAdminVolcAssetConfig({
        accessKey: accessKey.trim() || undefined, /* 留空 = 不修改 */
        secretKey: secretKey.trim() || undefined,
        projectName: projectName.trim(),
        assetGroupId: assetGroupId.trim(),
        enabled,
      });
      setFeedback({ kind: res.ready ? 'ok' : 'warn', text: res.message || '已保存' });
      setAccessKey('');
      setSecretKey('');
      await load();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : '保存失败' });
    } finally {
      setSaving(false);
    }
  };

  const feedbackClass =
    feedback?.kind === 'ok'
      ? 'text-success'
      : feedback?.kind === 'warn'
        ? 'text-amber-600'
        : 'text-destructive';
  const FeedbackIcon = feedback?.kind === 'ok' ? CheckCircle2 : CircleAlert;
  const configured = (hasAccessKey || !!accessKey.trim()) && (hasSecretKey || !!secretKey.trim()) && !!assetGroupId.trim();

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-balance">火山人像库</h1>
        <p className="text-sm text-muted-foreground mt-1">
          角色资产自动同步到火山私域虚拟人像素材库（官方 Ark，AK/SK 鉴权），生成图片后上传并回写素材 ID
        </p>
      </div>

      {/* 同步概览 */}
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" /> 同步概览
            <Button variant="ghost" size="sm" className="ml-auto" onClick={() => void load()} disabled={loading}>
              {loading ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-1.5" />}
              刷新
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground">角色资产总数</div>
            <div className="font-mono text-lg">{stats ? stats.total : '—'}</div>
          </div>
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground">已同步到火山</div>
            <div className="font-mono text-lg text-success">{stats ? stats.synced : '—'}</div>
          </div>
          <div className="space-y-1">
            <div className="text-xs text-muted-foreground">待同步</div>
            <div className="font-mono text-lg">{stats ? stats.pending : '—'}</div>
          </div>
        </CardContent>
        {/* 存量补齐：功能上线前的老资产只有重新生成才会同步，这里提供一次批量排队入口 */}
        <CardContent className="pt-0">
          <div className="flex items-center justify-between gap-4 border-t pt-3">
            <p className="text-xs text-muted-foreground">
              已存在的角色资产不会自动补传，可在此批量排队上传（异步执行，约 1 分钟/个）。
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0"
              onClick={() => void handleSyncPending()}
              disabled={syncingPending || loading || !stats || stats.pending === 0}
            >
              {syncingPending ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <UploadCloud className="h-4 w-4 mr-1.5" />}
              {syncingPending ? '排队中…' : '批量同步待同步项'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* [v175-需求5] 单资产重推：批量补齐只能整批跑，遇到「仅某一条失败/某一条主图已换」
         没法定点修。这里提供按资产 ID 重推的入口，doSync 内部会先删旧素材再建新的。 */}
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Send className="h-4 w-4 text-primary" /> 单资产重推
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            资产 ID 形如 <code className="px-1.5 py-0.5 rounded bg-muted font-mono text-[11px]">c8f3…b21d</code>，可在「资产管理」/「资产审核」表格里复制。
            已同步过的会先删旧素材 volc_asset_id 再传新图；首次同步的则直接上传。
          </p>
          <div className="flex flex-col md:flex-row md:items-end gap-2">
            <div className="flex-1 min-w-0 space-y-1.5">
              <Label htmlFor="volc-resync-id">资产 ID</Label>
              <Input
                id="volc-resync-id"
                value={resyncAssetId}
                onChange={(e) => setResyncAssetId(e.target.value)}
                placeholder="例如 c8f3b2a0-…-b21d"
                className="font-mono text-xs"
                disabled={resyncing}
              />
            </div>
            <Button
              type="button"
              onClick={() => void handleResyncAsset()}
              disabled={resyncing || !resyncAssetId.trim()}
              className="shrink-0"
            >
              {resyncing ? <Loader2 className="h-4 w-4 mr-1.5 animate-spin" /> : <Send className="h-4 w-4 mr-1.5" />}
              {resyncing ? '排队中…' : '推送到火山'}
            </Button>
          </div>
          {resyncResult && (
            <div className={`flex items-start gap-2 text-sm ${resyncResult.kind === 'ok' ? 'text-success' : resyncResult.kind === 'warn' ? 'text-amber-600' : 'text-destructive'}`}>
              {resyncResult.kind === 'ok' ? <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" /> : <CircleAlert className="h-4 w-4 mt-0.5 shrink-0" />}
              <span>{resyncResult.text}</span>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 配置表单 */}
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Database className="h-4 w-4 text-primary" /> 人像库配置
            {updatedAt && <span className="text-xs font-normal text-muted-foreground">更新于 {updatedAt}</span>}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="volc-ak">AccessKeyId</Label>
                <Input
                  id="volc-ak"
                  type="password"
                  autoComplete="new-password"
                  value={accessKey}
                  onChange={(e) => setAccessKey(e.target.value)}
                  placeholder={hasAccessKey ? '已配置（留空不修改）' : 'AKLT… 开头的火山 Access Key'}
                />
                <p className="text-xs text-muted-foreground">
                  火山控制台 → 访问控制 → API 访问密钥。已保存的值不回显，留空保存即沿用原值。
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="volc-sk">SecretAccessKey</Label>
                <Input
                  id="volc-sk"
                  type="password"
                  autoComplete="new-password"
                  value={secretKey}
                  onChange={(e) => setSecretKey(e.target.value)}
                  placeholder={hasSecretKey ? '已配置（留空不修改）' : '与 AccessKeyId 配套的密钥'}
                />
                <p className="text-xs text-muted-foreground">
                  与 AccessKeyId 成对使用，用于 V4 签名。创建密钥时只展示一次，请完整复制。
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="volc-project">项目名 ProjectName</Label>
                <Input
                  id="volc-project"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="default"
                />
                <p className="text-xs text-muted-foreground">
                  默认 default。素材组与其素材必须使用同一个项目名。
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="volc-group">素材组 GroupId *</Label>
                <Input
                  id="volc-group"
                  value={assetGroupId}
                  onChange={(e) => setAssetGroupId(e.target.value)}
                  placeholder="group-xxxxxxxxxxxxxxxx-xxxxx"
                />
                <p className="text-xs text-muted-foreground">
                  在火山控制台创建素材组后把 Id 填进来，本系统只往该组插入素材，不会自动建组。
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Switch checked={enabled} onCheckedChange={setEnabled} id="volc-enabled" />
              <Label htmlFor="volc-enabled" className="cursor-pointer">启用自动同步</Label>
            </div>

            <Separator />

            <div className="flex items-center justify-between gap-4">
              <div className="text-xs text-muted-foreground">
                {configured
                  ? '凭据与素材组已填写，保存后角色资产生成图片将自动同步'
                  : '需填齐 AK + SK + 素材组 GroupId 后才开始同步'}
              </div>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" onClick={handleVerify} disabled={verifying || saving}>
                  {verifying ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <PlugZap className="h-4 w-4 mr-2" />}
                  {verifying ? '验证中…' : '验证 AK/SK'}
                </Button>
                <Button type="submit" disabled={saving || loading}>
                  {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                  {saving ? '保存中…' : '保存配置'}
                </Button>
              </div>
            </div>

            {/* 内联反馈（不使用 toast） */}
            {feedback && (
              <div className={`flex items-start gap-2 text-sm ${feedbackClass}`}>
                <FeedbackIcon className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{feedback.text}</span>
              </div>
            )}
          </form>
        </CardContent>
      </Card>

      {/* 流程说明 */}
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <CloudUpload className="h-4 w-4 text-primary" /> 同步流程
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex items-start gap-3">
            <Badge variant="outline" className="mt-0.5 shrink-0">1</Badge>
            <span>在火山控制台创建 AIGC 素材组，把 GroupId 填到上方配置（本系统不建组）</span>
          </div>
          <div className="flex items-start gap-3">
            <Badge variant="outline" className="mt-0.5 shrink-0">2</Badge>
            <span>角色资产生成图片后，取公网可访问 URL（MinIO publicBase 重写）</span>
          </div>
          <div className="flex items-start gap-3">
            <Badge variant="outline" className="mt-0.5 shrink-0">3</Badge>
            <span>调用火山 CreateAsset 上传到指定素材组，返回 asset-… 素材 ID</span>
          </div>
          <div className="flex items-start gap-3">
            <Badge variant="outline" className="mt-0.5 shrink-0">4</Badge>
            <span>轮询 GetAsset 直到 Status = Active，回写 assets.volc_asset_id</span>
          </div>
          <div className="flex items-start gap-3">
            <Badge variant="outline" className="mt-0.5 shrink-0">5</Badge>
            <span>删除资产（含角色下年龄/造型子资产）时同步删除火山侧素材</span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
