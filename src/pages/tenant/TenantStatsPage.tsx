/* 租户数据统计 */
import React, { useEffect, useState } from 'react';
import { Activity, Coins, Wallet } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/services/api';

export const TenantStatsPage: React.FC = () => {
  const [data, setData] = useState<{ callCount: number; consumption: number; rechargeAmount: number } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.tenantStatistics().then(setData).catch(() => {}).finally(() => setLoading(false));
  }, []);

  const cards = [
    { label: '调用次数', value: data?.callCount ?? 0, icon: Activity, unit: '次' },
    { label: '积分消耗', value: data?.consumption ?? 0, icon: Coins, unit: '积分' },
    { label: '充值额', value: data?.rechargeAmount ?? 0, icon: Wallet, unit: '元' },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">数据统计</h1>
        <p className="text-sm text-muted-foreground">本租户调用、消耗与充值数据</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {cards.map((c) => (
          <Card key={c.label}>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">{c.label}</CardTitle>
            </CardHeader>
            <CardContent>
              {loading ? (
                <Skeleton className="h-8 w-28 bg-muted" />
              ) : (
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-primary/10 text-primary shrink-0">
                    <c.icon className="h-5 w-5" />
                  </div>
                  <div>
                    <span className="text-2xl font-bold">{c.value.toLocaleString()}</span>
                    <span className="ml-1 text-sm text-muted-foreground">{c.unit}</span>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
};