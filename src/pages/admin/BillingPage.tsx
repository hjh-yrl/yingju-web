/* 管理后台: 积分计费配置（Token 扣费倍率 / 积分换算 / 异常监控） */
import React, { useState } from 'react';
import { AlertTriangle, Calculator, CheckCircle2, Coins, Percent, Save, ShieldAlert, Tags } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApp } from '@/contexts/AppContext';
import { toast } from 'sonner';
import { ASPECT_RATIOS, VIDEO_RESOLUTIONS } from '@/services/constants';
import { api } from '@/services/api';
import type { ModelTypeOption } from '@/types';

/* 按模型类型批量设置计费倍率（type_multipliers）+ 同步模型目录 price_rate */
const TypeMultipliersCard: React.FC = () => {
  const [multipliers, setMultipliers] = useState<Record<string, number>>({});
  const [typeOptions, setTypeOptions] = useState<ModelTypeOption[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState<string>('');

  const reload = React.useCallback(async () => {
    setLoading(true);
    try {
      const [b, m] = await Promise.all([api.adminBilling(), api.adminModels()]);
      setMultipliers(b.typeMultipliers ?? {});
      setTypeOptions(b.typeOptions ?? []);
      const c: Record<string, number> = {};
      for (const mo of m.models) c[mo.type] = (c[mo.type] ?? 0) + 1;
      setCounts(c);
    } catch (e) { toast.error(e instanceof Error ? e.message : '加载失败'); }
    setLoading(false);
  }, []);

  React.useEffect(() => { void reload(); }, [reload]);

  const save = async () => {
    setSaving(true);
    try {
      await api.saveTypeMultipliers(multipliers);
      toast.success('模型类型倍率已保存');
    } catch (e) { toast.error(e instanceof Error ? e.message : '保存失败'); }
    setSaving(false);
  };

  const applyRate = async (type: string) => {
    const rate = Number(multipliers[type]);
    if (!Number.isFinite(rate) || rate <= 0) { toast.error('请先填写有效的正数倍率'); return; }
    setApplying(type);
    try {
      const r = await api.applyTypeRate(type, rate);
      toast.success(`已将 ${r.count} 个「${typeOptions.find((t) => t.code === type)?.name ?? type}」模型的计价倍率设为 ×${rate}`);
    } catch (e) { toast.error(e instanceof Error ? e.message : '应用失败'); }
    setApplying('');
  };

  if (loading) {
    return <Card className="shadow-card"><CardContent className="py-10 text-center text-muted-foreground text-sm">加载中…</CardContent></Card>;
  }

  return (
    <Card className="shadow-card">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2"><Tags className="h-4 w-4 text-primary" />按模型类型设置倍率</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-xs text-muted-foreground">
          为各模型类型设置默认计费倍率（计费时模型类型倍率优先于节点倍率）；「应用到模型目录」会将该倍率同步写入同类型全部模型的计价倍率（price_rate）。
        </p>
        <div className="w-full max-w-full overflow-x-auto bg-card rounded-md border border-border">
          <Table className="[&>div]:max-w-full">
            <TableHeader>
              <TableRow>
                <TableHead className="whitespace-nowrap">模型类型</TableHead>
                <TableHead className="whitespace-nowrap">类型代码</TableHead>
                <TableHead className="whitespace-nowrap">模型数</TableHead>
                <TableHead className="whitespace-nowrap">类型倍率</TableHead>
                <TableHead className="whitespace-nowrap text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {typeOptions.map((t) => (
                <TableRow key={t.code}>
                  <TableCell className="whitespace-nowrap font-medium">{t.name}</TableCell>
                  <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">{t.code}</TableCell>
                  <TableCell className="whitespace-nowrap">{counts[t.code] ?? 0}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    <Input
                      type="number"
                      step="0.1"
                      min="0.1"
                      value={multipliers[t.code] ?? 1}
                      onChange={(e) => setMultipliers((m) => ({ ...m, [t.code]: Number(e.target.value) }))}
                      className="w-20 h-8 font-mono text-xs"
                    />
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right">
                    <Button size="sm" variant="secondary" className="h-8 text-xs" disabled={applying === t.code || !(counts[t.code] ?? 0)} onClick={() => void applyRate(t.code)}>
                      {applying === t.code ? '应用中…' : '应用到模型目录'}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!typeOptions.length && (
                <TableRow><TableCell colSpan={5} className="text-center py-8 text-muted-foreground">暂无类型选项</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </div>
        <div className="flex justify-end">
          <Button onClick={() => void save()} disabled={saving}><Save className="h-4 w-4 mr-2" />{saving ? '保存中…' : '保存类型倍率'}</Button>
        </div>
      </CardContent>
    </Card>
  );
};

export const BillingPage: React.FC = () => {
  const { billingRules, updateBillingRule, anomalies, resolveAnomaly, saveBillingRules } = useApp();
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    await saveBillingRules();
    setSaving(false);
  };

  const unresolved = anomalies.filter((a) => !a.resolved).length;

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold text-balance">积分计费配置</h1>
          <p className="text-sm text-muted-foreground mt-1">
            配置各模型 / 节点的 Token 扣费倍率与积分换算 · 积分 = Tokens × 倍率 × 换算比例
          </p>
        </div>
        <Button onClick={handleSave} className="shrink-0" disabled={saving}>
          <Save className="h-4 w-4 mr-2" />{saving ? '保存中…' : '保存全部规则'}
        </Button>
      </div>

      {/* 换算公式示例 */}
      <Card className="shadow-card">
        <CardContent className="p-4">
          <div className="flex flex-col md:flex-row md:items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-primary/30 text-primary">
              <Calculator className="h-5 w-5" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium">计费公式</div>
              <p className="text-xs text-muted-foreground mt-0.5 font-mono break-words">
                消耗积分 = Tokens × 扣费倍率 × 积分换算比例（示例：100,000 tokens × 2.0 × 0.001 = 200 积分）
              </p>
            </div>
            <Badge variant="outline" className="border-accent/60 text-accent shrink-0">
              <Coins className="h-3 w-3 mr-1" />1 元 = 50 积分
            </Badge>
          </div>
        </CardContent>
      </Card>

      <Tabs defaultValue="rules">
        <TabsList>
          <TabsTrigger value="rules"><Percent className="h-3.5 w-3.5 mr-1" />倍率与阈值</TabsTrigger>
          <TabsTrigger value="types"><Tags className="h-3.5 w-3.5 mr-1" />模型类型倍率</TabsTrigger>
          <TabsTrigger value="anomaly">
            <ShieldAlert className="h-3.5 w-3.5 mr-1" />异常扣费监控
            {unresolved > 0 && <Badge className="ml-1.5 h-4 px-1 text-[10px] bg-warning text-warning-foreground">{unresolved} 待处理</Badge>}
          </TabsTrigger>
        </TabsList>

        {/* 按模型类型批量设置倍率: type_multipliers + 同步模型目录 price_rate */}
        <TabsContent value="types" className="mt-4">
          <TypeMultipliersCard />
        </TabsContent>

        <TabsContent value="rules">
          <Card className="shadow-card">
            <CardContent className="p-0">
              <div className="w-full max-w-full overflow-x-auto bg-card">
                <Table className="[&>div]:max-w-full">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="whitespace-nowrap">工作流节点</TableHead>
                      <TableHead className="whitespace-nowrap">Token 扣费倍率</TableHead>
                      <TableHead className="whitespace-nowrap">积分换算比例</TableHead>
                      <TableHead className="whitespace-nowrap">异常告警阈值（积分）</TableHead>
                      <TableHead className="whitespace-nowrap">画幅比例倍率</TableHead>
                      <TableHead className="whitespace-nowrap">清晰度倍率</TableHead>
                      <TableHead className="whitespace-nowrap">单次示例扣费</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {billingRules.map((r) => (
                      <TableRow key={r.nodeId}>
                        <TableCell className="whitespace-nowrap font-medium">{r.nodeName}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Input
                            type="number"
                            step="0.1"
                            min="0.1"
                            value={r.tokenMultiplier}
                            onChange={(e) => updateBillingRule(r.nodeId, { tokenMultiplier: Number(e.target.value) })}
                            className="w-24 h-8 font-mono text-xs"
                          />
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Input
                            type="number"
                            step="0.0001"
                            min="0.0001"
                            value={r.tokenToCredit}
                            onChange={(e) => updateBillingRule(r.nodeId, { tokenToCredit: Number(e.target.value) })}
                            className="w-28 h-8 font-mono text-xs"
                          />
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Input
                            type="number"
                            min="100"
                            value={r.alertThreshold}
                            onChange={(e) => updateBillingRule(r.nodeId, { alertThreshold: Number(e.target.value) })}
                            className="w-28 h-8 font-mono text-xs"
                          />
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <div className="flex flex-col gap-1">
                            {ASPECT_RATIOS.map((a) => (
                              <label key={a.value} className="flex items-center gap-1.5 text-xs">
                                <span className="w-12 text-muted-foreground font-mono">{a.value}</span>
                                <Input
                                  type="number"
                                  step="0.1"
                                  min="0.1"
                                  value={r.aspectMultipliers?.[a.value] ?? 1}
                                  onChange={(e) => updateBillingRule(r.nodeId, {
                                    aspectMultipliers: { ...(r.aspectMultipliers ?? {}), [a.value]: Number(e.target.value) },
                                  })}
                                  className="w-16 h-7 font-mono text-xs"
                                />
                              </label>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <div className="flex flex-col gap-1">
                            {VIDEO_RESOLUTIONS.map((v) => (
                              <label key={v.value} className="flex items-center gap-1.5 text-xs">
                                <span className="w-14 text-muted-foreground font-mono">{v.value}</span>
                                <Input
                                  type="number"
                                  step="0.1"
                                  min="0.1"
                                  value={r.resolutionMultipliers?.[v.value] ?? 1}
                                  onChange={(e) => updateBillingRule(r.nodeId, {
                                    resolutionMultipliers: { ...(r.resolutionMultipliers ?? {}), [v.value]: Number(e.target.value) },
                                  })}
                                  className="w-16 h-7 font-mono text-xs"
                                />
                              </label>
                            ))}
                          </div>
                        </TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">
                          {Math.round(100000 * r.tokenMultiplier * r.tokenToCredit).toLocaleString()} 积分 / 10 万 tokens
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
          <p className="text-xs text-muted-foreground mt-2 flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0" />
            单次调用消耗超过告警阈值将记录异常并通知管理员，可在「异常扣费监控」中处理
          </p>
        </TabsContent>

        <TabsContent value="anomaly">
          <Card className="shadow-card">
            <CardHeader>
              <CardTitle className="text-sm flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-warning" /> 异常扣费监控记录
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="w-full max-w-full overflow-x-auto bg-card">
                <Table className="[&>div]:max-w-full">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="whitespace-nowrap">时间</TableHead>
                      <TableHead className="whitespace-nowrap">租户</TableHead>
                      <TableHead className="whitespace-nowrap">用户</TableHead>
                      <TableHead className="whitespace-nowrap">节点 / 模型</TableHead>
                      <TableHead className="whitespace-nowrap">扣费积分</TableHead>
                      <TableHead className="whitespace-nowrap">异常原因</TableHead>
                      <TableHead className="whitespace-nowrap">状态</TableHead>
                      <TableHead className="whitespace-nowrap">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {anomalies.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={8} className="text-center text-sm text-muted-foreground py-10">
                          暂无异常记录
                        </TableCell>
                      </TableRow>
                    )}
                    {anomalies.map((a) => (
                      <TableRow key={a.id}>
                        <TableCell className="whitespace-nowrap font-mono text-xs">{a.time}</TableCell>
                        <TableCell className="whitespace-nowrap text-xs">{a.tenantName}</TableCell>
                        <TableCell className="whitespace-nowrap text-xs font-mono">{a.username}</TableCell>
                        <TableCell className="whitespace-nowrap text-xs">
                          {a.nodeName}
                          <div className="text-muted-foreground font-mono text-[10px]">{a.modelName}</div>
                        </TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs font-semibold text-warning">{a.credits.toLocaleString()}</TableCell>
                        <TableCell className="whitespace-nowrap text-xs text-muted-foreground max-w-[260px] truncate" title={a.reason}>{a.reason}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Badge variant="outline" className={a.resolved ? 'border-success/60 text-success' : 'border-warning/60 text-warning'}>
                            {a.resolved ? '已处理' : '待处理'}
                          </Badge>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {!a.resolved && (
                            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => resolveAnomaly(a.id)}>
                              <CheckCircle2 className="h-3 w-3 mr-1" />标记处理
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
};
