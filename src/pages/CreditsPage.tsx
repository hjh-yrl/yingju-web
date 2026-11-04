/* 积分管理页: 余额 / 充值 / 消耗明细 / 账单报表 */
import React, { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Coins, CreditCard, Minus, Plus, Receipt, RotateCcw, TrendingDown, TrendingUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { useApp } from '@/contexts/AppContext';
import { PayDialog } from '@/components/pay/PayDialog';
import { api } from '@/services/api';
import type { PayPublicConfig } from '@/types';
import { cn } from '@/lib/utils';

/* [v293] 充值改为真实支付。
   原来这里是「积分档位 → 直接调 POST /points/recharge」——不付钱就到账，属于白送。
   现在只提供金额档位（元），积分由后端按后台配置的汇率折算，付完才到账。
   不再硬编码「多少积分 / 多少钱」：那套数字与数据库里的套餐差 4~5 倍，写死只会自相矛盾。 */
const MONEY_PRESETS = [
  { price: 19, tag: '' },
  { price: 89, tag: '热销' },
  { price: 329, tag: '超值' },
  { price: 1499, tag: '工作室' },
];

export const CreditsPage: React.FC = () => {
  const { currentUser, transactions, pointsTotals, packages, myTenant } = useApp();
  const [customAmount, setCustomAmount] = useState('');
  /* 套餐/金额选择弹窗 */
  const [amountOpen, setAmountOpen] = useState(false);
  /* 支付弹窗：payload 为 null 时不打开；选套餐传 packageId，自定义传 money */
  const [payPayload, setPayPayload] = useState<{ packageId?: string; money?: number } | null>(null);
  const [payOpen, setPayOpen] = useState(false);

  /* [v299] 最低支付金额/汇率由后端下发。
     原来这里写死 min={1} + if (n >= 1)：后台把 min_amount 改成 0.1 也没用，
     用户输 0.1 点「去支付」条件不成立，静默什么都不发生（看起来像按钮坏了）。 */
  const [payCfg, setPayCfg] = useState<PayPublicConfig | null>(null);
  useEffect(() => {
    let alive = true;
    api.payConfigPublic()
      .then((c) => { if (alive) setPayCfg(c); })
      .catch(() => { /* 拉不到就退回保守默认值 1 元，不阻塞页面 */ });
    return () => { alive = false; };
  }, []);
  const minAmount = payCfg?.minAmount ?? 1;

  const openPay = (p: { packageId?: string; money?: number }) => {
    setPayPayload(p);
    setPayOpen(true);
  };

  const tenant = myTenant;

  /* 近 14 天消耗趋势 */
  const trend = useMemo(() => {
    const days: { day: string; 消耗: number }[] = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000);
      const label = `${d.getMonth() + 1}/${d.getDate()}`;
      const consume = transactions
        .filter((t) => t.type === 'consume' && t.time.includes(`${d.getMonth() + 1}/${d.getDate()}`))
        .reduce((s, t) => s + t.credits, 0);
      days.push({ day: label, 消耗: Math.round(consume) });
    }
    return days;
  }, [transactions]);

  /* 节点消耗分布 */
  const nodeStats = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of transactions) {
      if (t.type !== 'consume') continue;
      map.set(t.nodeName, (map.get(t.nodeName) ?? 0) + t.credits);
    }
    return Array.from(map.entries())
      .map(([name, value]) => ({ name, value: Math.round(value) }))
      .sort((a, b) => b.value - a.value);
  }, [transactions]);

  /* [v134] 累计口径改用服务端聚合值：transactions 只含最近 200 条，
     直接对列表求和会把「累计充值」算成 0（实测充值 20 万仍显示 0）。
     退款已独立为 refund 类型，不再混入累计充值。 */
  const totalConsume = pointsTotals.consume;
  const totalRecharge = pointsTotals.recharge;
  const totalRefund = pointsTotals.refund;
  /* 未登记类型（如后台 adjust）单独判符号，避免静默错标 */
  const txMeta = (t: { type: string; modelName?: string }): { label: string; cls: string; sign: '+' | '-' } => {
    const known = TYPE_META[t.type];
    if (known) return known;
    /* [v134] 后台「调整」后端把正负号存在 model_name（'+' / '-'），credits 是绝对值 */
    if (t.type === 'adjust') {
      return { label: '调整', cls: 'text-foreground', sign: t.modelName === '-' ? '-' : '+' };
    }
    return { label: t.type, cls: 'text-foreground', sign: '-' };
  };
  const quotaPercent = tenant ? Math.min(100, Math.round((tenant.usedQuota / tenant.quota) * 100)) : 0;

  const statusCls: Record<string, string> = {
    success: 'border-success/60 text-success',
    anomaly: 'border-warning/60 text-warning',
    failed: 'border-destructive/60 text-destructive',
  };

  /* [v134] 流水类型展示口径：充值/退款/赠送为入账（绿色 +），消耗为出账 */
  const TYPE_META: Record<string, { label: string; cls: string; sign: '+' | '-' }> = {
    recharge: { label: '充值', cls: 'text-success', sign: '+' },
    refund: { label: '退款', cls: 'text-success', sign: '+' },
    gift: { label: '赠送', cls: 'text-success', sign: '+' },
    consume: { label: '消耗', cls: 'text-foreground', sign: '-' },
  };

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-balance">积分管理</h1>
        <p className="text-sm text-muted-foreground mt-1">余额、充值、消耗明细与账单报表</p>
      </div>

      {/* 余额卡片 */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="shadow-card md:col-span-1">
          <CardContent className="p-6">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Coins className="h-4 w-4 text-accent" /> 当前积分余额
            </div>
            <div className="mt-3 text-4xl font-bold font-mono text-accent">
              {currentUser ? currentUser.credits.toLocaleString() : '--'}
            </div>
            <div className="mt-4">
              <Dialog open={amountOpen} onOpenChange={setAmountOpen}>
                <DialogTrigger asChild>
                  <Button className="w-full"><Plus className="h-4 w-4 mr-2" />积分充值</Button>
                </DialogTrigger>
                <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
                  <DialogHeader>
                    <DialogTitle>积分充值</DialogTitle>
                    <DialogDescription>选择充值套餐，充值后即时到账</DialogDescription>
                  </DialogHeader>
                  {/* [v299] 汇率/最低金额显示在弹窗顶部：原来只在后台能看到，
                      用户点「充值 ¥1499」时完全不知道会到账多少积分。数据来自 /pay/config。 */}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs">
                    <span className="text-muted-foreground">
                      当前汇率 <span className="font-semibold text-foreground">1 元 = {payCfg?.creditRate ?? '--'} 积分</span>
                    </span>
                    <span className="text-muted-foreground">最低支付 <span className="font-semibold text-foreground">{minAmount} 元</span></span>
                    {payCfg && !payCfg.enabled && (
                      <span className="text-destructive">支付通道未开通，暂时无法付款</span>
                    )}
                  </div>
                  <div className="space-y-2">
                    {/* 后端配置的官方套餐 */}
                    {packages.filter((p) => p.status === 'enabled').map((p) => (
                      <div key={p.id} className="flex items-center justify-between rounded-md border border-border p-3">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold">
                            {p.name}
                            {p.isLimited && <Badge variant="outline" className="border-accent/60 text-accent ml-1.5">限时</Badge>}
                          </div>
                          <div className="text-xs text-muted-foreground mt-0.5">
                            {(p.credits + p.bonusCredits).toLocaleString()} 积分{p.bonusCredits > 0 && `（含赠送 ${p.bonusCredits.toLocaleString()}）`}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-sm font-bold font-mono">¥{(p.price * p.discount).toFixed(2)}</span>
                          <Button
                            size="sm"
                            onClick={() => { setAmountOpen(false); openPay({ packageId: p.id }); }}
                          >
                            购买
                          </Button>
                        </div>
                      </div>
                    ))}
                    {/* 金额档位：只标价格，积分由后端按汇率折算（避免前端编造兑换比） */}
                    {MONEY_PRESETS.map((p) => (
                      <div key={p.price} className="flex items-center justify-between rounded-md border border-border p-3">
                        <div>
                          <div className="text-sm font-semibold font-mono">¥{p.price}</div>
                          <div className="text-xs text-muted-foreground">付款后按当前汇率到账积分</div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {p.tag && <Badge variant="outline" className="border-accent/60 text-accent">{p.tag}</Badge>}
                          <Button size="sm" onClick={() => { setAmountOpen(false); openPay({ money: p.price }); }}>
                            充值
                          </Button>
                        </div>
                      </div>
                    ))}
                    <div className="flex gap-2 pt-2">
                      <Input
                        type="number"
                        /* [v299] 下限跟后端配置走，支持 0.1 元这类小额测试单 */
                        min={minAmount}
                        step="0.01"
                        placeholder={`最低 ${minAmount} 元`}
                        value={customAmount}
                        onChange={(e) => setCustomAmount(e.target.value)}
                      />
                      <Button
                        variant="outline"
                        /* 金额不达标时按钮直接置灰，而不是点了没反应 */
                        disabled={!customAmount || Number(customAmount) < minAmount}
                        onClick={() => {
                          const n = Number(customAmount);
                          if (n >= minAmount) {
                            setAmountOpen(false);
                            openPay({ money: n });
                            setCustomAmount('');
                          }
                        }}
                      >
                        去支付
                      </Button>
                    </div>
                    {customAmount && Number(customAmount) < minAmount && (
                      <p className="text-[11px] text-destructive">最低支付 {minAmount} 元</p>
                    )}
                  </div>
                </DialogContent>
              </Dialog>
              <PayDialog open={payOpen} onOpenChange={setPayOpen} payload={payPayload} />
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-card">
          <CardContent className="p-6 space-y-3">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Receipt className="h-4 w-4 text-primary" /> 累计统计
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-1.5 text-muted-foreground"><TrendingDown className="h-3.5 w-3.5" />累计消耗</span>
                <span className="font-mono font-semibold">{Math.round(totalConsume).toLocaleString()}</span>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-1.5 text-muted-foreground"><TrendingUp className="h-3.5 w-3.5" />累计充值</span>
                <span className="font-mono font-semibold">{totalRecharge.toLocaleString()}</span>
              </div>
              {/* [v134] 退款单独计价，不再计入「累计充值」 */}
              <div className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-1.5 text-muted-foreground"><RotateCcw className="h-3.5 w-3.5" />累计退款</span>
                <span className="font-mono font-semibold text-success">{totalRefund.toLocaleString()}</span>
              </div>
              <div className="flex items-center justify-between text-sm">
                {/* [v134] 笔数拿不到全量（明细上限 200 条），明确标注范围，避免被当成累计 */}
                <span className="text-muted-foreground">消耗笔数<span className="ml-1 text-[10px]">最近 {transactions.length} 条内</span></span>
                <span className="font-mono font-semibold">{transactions.filter((t) => t.type === 'consume').length} 笔</span>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-card">
          <CardContent className="p-6 space-y-3">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <CreditCard className="h-4 w-4 text-primary" /> 租户配额（{tenant?.name ?? '-'}）
            </div>
            <div className="flex items-baseline justify-between">
              <span className="text-2xl font-bold font-mono">{quotaPercent}%</span>
              <span className="text-xs text-muted-foreground font-mono">
                {tenant ? `${tenant.usedQuota.toLocaleString()} / ${tenant.quota.toLocaleString()}` : '-'}
              </span>
            </div>
            <Progress value={quotaPercent} />
            <p className="text-[10px] text-muted-foreground leading-relaxed">
              配额用尽时租户下所有用户将无法调用模型，可联系管理员调整
            </p>
          </CardContent>
        </Card>
      </div>

      <Tabs defaultValue="detail">
        <TabsList>
          <TabsTrigger value="detail"><Minus className="h-3.5 w-3.5 mr-1" />消耗明细</TabsTrigger>
          <TabsTrigger value="report"><Receipt className="h-3.5 w-3.5 mr-1" />账单报表</TabsTrigger>
        </TabsList>

        <TabsContent value="detail">
          <Card className="shadow-card">
            <CardContent className="p-0">
              <div className="w-full max-w-full overflow-x-auto bg-card">
                <Table className="[&>div]:max-w-full">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="whitespace-nowrap">时间</TableHead>
                      <TableHead className="whitespace-nowrap">类型</TableHead>
                      <TableHead className="whitespace-nowrap">节点</TableHead>
                      <TableHead className="whitespace-nowrap">模型</TableHead>
                      <TableHead className="whitespace-nowrap">Tokens</TableHead>
                      <TableHead className="whitespace-nowrap">积分变动</TableHead>
                      <TableHead className="whitespace-nowrap">剩余余额</TableHead>
                      <TableHead className="whitespace-nowrap">状态</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {transactions.map((t) => (
                      <TableRow key={t.id}>
                        <TableCell className="whitespace-nowrap font-mono text-xs">{t.time}</TableCell>
                        <TableCell className="whitespace-nowrap text-xs">
                          {/* [v134] 三态渲染：充值 / 退款 / 消耗 */}
                          <span className={cn('font-medium', txMeta(t).cls)}>{txMeta(t).label}</span>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-xs">{t.nodeName}</TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">{t.modelName}</TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs">{t.tokens.toLocaleString()}</TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs font-semibold">
                          {/* [v134] 符号按 type 判定，退款是 +（此前非 recharge 一律渲染成 -） */}
                          {txMeta(t).sign === '+'
                            ? <span className="text-success">+{t.credits.toLocaleString()}</span>
                            : <span>-{t.credits.toLocaleString()}</span>}
                        </TableCell>
                        <TableCell className="whitespace-nowrap font-mono text-xs">{t.balanceAfter.toLocaleString()}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Badge variant="outline" className={statusCls[t.status]}>{{ success: '成功', anomaly: '异常', failed: '失败' }[t.status]}</Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="report" className="space-y-4">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Card className="shadow-card">
              <CardHeader><CardTitle className="text-sm">近 14 天积分消耗趋势</CardTitle></CardHeader>
              <CardContent>
                <div className="w-full min-w-0 overflow-hidden h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={trend} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                      <XAxis dataKey="day" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                      <YAxis tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                      <Tooltip
                        contentStyle={{
                          background: 'hsl(var(--card))',
                          border: '1px solid hsl(var(--border))',
                          borderRadius: 8,
                          fontSize: 12,
                        }}
                      />
                      <Bar dataKey="消耗" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            <Card className="shadow-card">
              <CardHeader><CardTitle className="text-sm">各节点积分消耗分布</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                {nodeStats.map((n) => (
                  <div key={n.name} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span>{n.name}</span>
                      <span className="font-mono text-muted-foreground">{n.value.toLocaleString()}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${(n.value / nodeStats[0].value) * 100}%` }} />
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
};
