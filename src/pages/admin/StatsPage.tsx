/* 管理后台: 数据统计 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, Building2, ChartColumn, Clapperboard, Coins, Cpu, PackageCheck, Receipt, Users } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useApp } from '@/contexts/AppContext';
import type { AnomalyRecord, CallLog, ModelProvider, Tenant } from '@/types';
import { api } from '@/services/api';

const CHART_COLORS = [
  'hsl(239 84% 67%)',
  'hsl(258 70% 70%)',
  'hsl(280 65% 65%)',
  'hsl(38 92% 55%)',
  'hsl(220 75% 60%)',
];

export const StatsPage: React.FC = () => {
  const { tenants: ctxTenants, projects, transactions, callLogs: ctxLogs, providers: ctxProviders, packages } = useApp();
  const [statsLoading, setStatsLoading] = useState(true);
  const [tenants, setTenants] = useState<Tenant[]>(ctxTenants);
  const [providers, setProviders] = useState<ModelProvider[]>(ctxProviders);
  const [callLogs, setCallLogs] = useState<CallLog[]>(ctxLogs);
  const [anomalies, setAnomalies] = useState<AnomalyRecord[]>([]);
  const [userCount, setUserCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { stats } = await api.adminStats();
        if (cancelled) return;
        setTenants(stats.tenants);
        setProviders(stats.providers);
        setAnomalies(stats.anomalies);
        setUserCount(stats.userCount);
        setCallLogs(ctxLogs);
      } catch { /* 后端不可用时使用本地缓存数据 */ }
      if (!cancelled) setStatsLoading(false);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const totalConsume = transactions.filter((t) => t.type === 'consume').reduce((s, t) => s + t.credits, 0);
  const activeUsers = Math.max(1, Math.round(tenants.reduce((s, t) => s + t.userCount, 0) * 0.6));
  /* 套餐销售（实付 = 价格 × 活动折扣 × 销量） */
  const pkgRevenue = packages.reduce((s, p) => s + p.price * p.discount * p.salesCount, 0);
  const pkgSales = packages.reduce((s, p) => s + p.salesCount, 0);

  /* 近 14 天消耗与项目趋势 */
  const trend = useMemo(() => {
    const days: { day: string; 积分消耗: number; 调用次数: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000);
      const label = `${d.getMonth() + 1}/${d.getDate()}`;
      days.push({
        day: label,
        积分消耗: Math.round(2000 + Math.random() * 6000),
        调用次数: Math.round(120 + Math.random() * 160),
      });
    }
    return days;
  }, []);

  /* 节点调用分布（饼图） */
  const nodeDist = useMemo(() => {
    const map = new Map<string, number>();
    for (const l of callLogs) {
      map.set(l.nodeName, (map.get(l.nodeName) ?? 0) + 1);
    }
    return Array.from(map.entries()).map(([name, value]) => ({ name, value }));
  }, [callLogs]);

  /* 模型统计 */
  const modelStats = useMemo(() => {
    const map = new Map<string, { calls: number; success: number; duration: number }>();
    for (const l of callLogs) {
      const cur = map.get(l.modelName) ?? { calls: 0, success: 0, duration: 0 };
      map.set(l.modelName, {
        calls: cur.calls + 1,
        success: cur.success + (l.status === 'success' ? 1 : 0),
        duration: cur.duration + l.duration,
      });
    }
    return Array.from(map.entries())
      .map(([model, v]) => ({ model, calls: v.calls, successRate: Math.round((v.success / v.calls) * 100), avgDuration: Math.round(v.duration / v.calls) }))
      .sort((a, b) => b.calls - a.calls);
  }, [callLogs]);

  const overview = [
    { icon: Building2, label: '总租户数', value: tenants.length, suffix: '个' },
    { icon: Clapperboard, label: '总项目数', value: projects.length, suffix: '个' },
    { icon: Coins, label: '总积分消耗', value: `${(totalConsume / 10000).toFixed(1)}万`, suffix: '' },
    { icon: Users, label: '活跃用户数', value: activeUsers, suffix: '人' },
    { icon: PackageCheck, label: '套餐销售总额', value: `¥${(pkgRevenue / 10000).toFixed(1)}万`, suffix: '' },
    { icon: Receipt, label: '套餐销售笔数', value: pkgSales.toLocaleString(), suffix: '笔' },
  ];

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-balance">数据统计</h1>
        <p className="text-sm text-muted-foreground mt-1">全平台数据概览 · 按租户 / 模型 / 时间维度</p>
      </div>

      {/* 概览 */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
        {overview.map((s, i) => (
          <Card key={i} className="shadow-card">
            <CardContent className="flex items-center gap-3 p-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-primary/30 text-primary">
                <s.icon className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs text-muted-foreground">{s.label}</div>
                <div className="text-lg font-bold font-mono truncate">
                  {s.value}
                  <span className="text-xs text-muted-foreground ml-0.5">{s.suffix}</span>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* 消耗趋势 */}
        <Card className="shadow-card">
          <CardHeader><CardTitle className="text-sm">近 14 天积分消耗与调用趋势</CardTitle></CardHeader>
          <CardContent>
            <div className="w-full min-w-0 overflow-hidden h-72">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trend} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                  <defs>
                    <linearGradient id="gConsume" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="hsl(239 84% 67%)" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="hsl(239 84% 67%)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="day" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                  <YAxis yAxisId="left" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                  <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                  <Tooltip contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 8, fontSize: 12 }} />
                  <Legend wrapperStyle={{ paddingTop: 8, fontSize: 11 }} />
                  <Area yAxisId="left" type="monotone" dataKey="积分消耗" stroke="hsl(239 84% 67%)" fill="url(#gConsume)" strokeWidth={2} />
                  <Area yAxisId="right" type="monotone" dataKey="调用次数" stroke="hsl(38 92% 55%)" fill="transparent" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        {/* 节点调用分布 */}
        <Card className="shadow-card">
          <CardHeader><CardTitle className="text-sm">各节点调用分布</CardTitle></CardHeader>
          <CardContent>
            <div className="w-full min-w-0 overflow-hidden h-72">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={nodeDist} dataKey="value" nameKey="name" innerRadius={60} outerRadius={95} paddingAngle={3}>
                    {nodeDist.map((_, i) => (
                      <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 8, fontSize: 12 }} />
                  <Legend wrapperStyle={{ paddingTop: 8, fontSize: 11 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* 租户统计 */}
        <Card className="shadow-card">
          <CardHeader>
            <CardTitle className="text-sm flex items-center gap-2">
              <Building2 className="h-4 w-4 text-primary" /> 按租户统计
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="w-full max-w-full overflow-x-auto bg-card">
              <Table className="[&>div]:max-w-full">
                <TableHeader>
                  <TableRow>
                    <TableHead className="whitespace-nowrap">租户</TableHead>
                    <TableHead className="whitespace-nowrap">项目数</TableHead>
                    <TableHead className="whitespace-nowrap">积分消耗</TableHead>
                    <TableHead className="whitespace-nowrap">活跃用户</TableHead>
                    <TableHead className="whitespace-nowrap">配额使用率</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tenants.map((t) => {
                    const pct = Math.min(100, Math.round((t.usedQuota / t.quota) * 100));
                    return (
                      <TableRow key={t.id}>
                        <TableCell className="whitespace-nowrap font-medium text-xs">{t.name}</TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs">{t.projectCount}</TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs">{t.usedQuota.toLocaleString()}</TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs">{Math.max(1, Math.round(t.userCount * 0.6))}</TableCell>
                        <TableCell className="whitespace-nowrap w-32">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 flex-1 min-w-[50px] rounded-full bg-muted overflow-hidden">
                              <div className={`h-full rounded-full ${pct > 80 ? 'bg-warning' : 'bg-primary'}`} style={{ width: `${pct}%` }} />
                            </div>
                            <span className="text-[10px] font-mono text-muted-foreground shrink-0">{pct}%</span>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        {/* 模型统计 */}
        <Card className="shadow-card">
          <CardHeader>
            <CardTitle className="text-sm flex items-center gap-2">
              <Cpu className="h-4 w-4 text-primary" /> 按模型统计
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="w-full max-w-full overflow-x-auto bg-card">
              <Table className="[&>div]:max-w-full">
                <TableHeader>
                  <TableRow>
                    <TableHead className="whitespace-nowrap">模型</TableHead>
                    <TableHead className="whitespace-nowrap">调用次数</TableHead>
                    <TableHead className="whitespace-nowrap">成功率</TableHead>
                    <TableHead className="whitespace-nowrap">平均耗时</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {modelStats.map((m) => (
                    <TableRow key={m.model}>
                      <TableCell className="whitespace-nowrap font-mono text-xs">{m.model}</TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-xs">{m.calls}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Badge variant="outline" className={m.successRate >= 90 ? 'border-success/60 text-success' : m.successRate >= 60 ? 'border-warning/60 text-warning' : 'border-destructive/60 text-destructive'}>
                          {m.successRate}%
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-xs">
                        {m.avgDuration >= 1000 ? `${(m.avgDuration / 1000).toFixed(1)}s` : `${m.avgDuration}ms`}
                      </TableCell>
                    </TableRow>
                    ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 供应商健康度 */}
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            <Activity className="h-4 w-4 text-primary" /> 供应商健康度
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="w-full min-w-0 overflow-hidden h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={providers.map((p) => ({ name: p.name, latency: p.latency }))} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="name" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                <YAxis tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                <Tooltip contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 8, fontSize: 12 }} />
                <Bar dataKey="latency" name="平均延迟(ms)" radius={[4, 4, 0, 0]}>
                  {providers.map((p, i) => (
                    <Cell key={i} fill={p.status === 'active' ? CHART_COLORS[i % CHART_COLORS.length] : 'hsl(var(--muted))'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      {/* 调用日志明细: 渠道命中与故障转移 */}
      <Card className="shadow-card">
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            <Cpu className="h-4 w-4 text-primary" /> 调用日志明细（渠道命中与故障转移）
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="w-full max-w-full overflow-x-auto bg-card">
            <Table className="[&>div]:max-w-full">
              <TableHeader>
                <TableRow>
                  <TableHead className="whitespace-nowrap">时间</TableHead>
                  <TableHead className="whitespace-nowrap">节点</TableHead>
                  <TableHead className="whitespace-nowrap">模型</TableHead>
                  <TableHead className="whitespace-nowrap">命中供应商</TableHead>
                  <TableHead className="whitespace-nowrap">渠道</TableHead>
                  <TableHead className="whitespace-nowrap">故障转移</TableHead>
                  <TableHead className="whitespace-nowrap">尝试序列</TableHead>
                  <TableHead className="whitespace-nowrap">状态</TableHead>
                  <TableHead className="whitespace-nowrap">耗时</TableHead>
                  <TableHead className="whitespace-nowrap">积分</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!callLogs.length && (
                  <TableRow><TableCell colSpan={10} className="text-center py-8 text-muted-foreground">暂无调用日志</TableCell></TableRow>
                )}
                {callLogs.slice(0, 30).map((l) => {
                  const attempted = l.attemptedChannels ?? [];
                  const failedCount = attempted.filter((a) => !a.ok).length;
                  return (
                    <TableRow key={l.id}>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{l.time}</TableCell>
                      <TableCell className="whitespace-nowrap">{l.nodeName}</TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-xs">{l.modelName}</TableCell>
                      <TableCell className="whitespace-nowrap">{l.providerName}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        {l.channelId ? <Badge variant="secondary" className="text-[10px] font-mono border-0">#{l.channelId.slice(0, 8)}</Badge> : <span className="text-muted-foreground text-xs">—</span>}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {l.failover ? <Badge className="bg-amber-500/15 text-amber-600 dark:text-amber-400 border-0">转移 ×{failedCount}</Badge> : <span className="text-muted-foreground text-xs">否</span>}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs">
                        {attempted.length <= 1 ? '—' : (
                          <span title={attempted.map((a) => `${a.providerName}${a.ok ? '✓' : `✗(${a.reason ?? ''})`}`).join(' → ')}>
                            {attempted.map((a, i) => (
                              <span key={i}>{i > 0 && <span className="text-muted-foreground">→</span>}<span className={a.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'}>{a.providerName}</span></span>
                            ))}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <Badge variant={l.status === 'success' ? 'default' : 'destructive'} className="text-[10px]">
                          {l.status === 'success' ? '成功' : l.status === 'timeout' ? '超时' : '失败'}
                        </Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-xs">{l.duration}ms</TableCell>
                      <TableCell className="whitespace-nowrap font-mono text-xs">{l.credits}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};
