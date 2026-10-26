/* 租户兑换码管理 */
import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Copy, History, Plus, Ticket } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/services/api';
import type { RedeemRecord, RedemptionCode } from '@/types';

const STATUS_LABEL: Record<number, string> = { 0: '未使用', 1: '已核销', 2: '已作废' };
const STATUS_VARIANT: Record<number, 'default' | 'secondary' | 'destructive'> = { 0: 'default', 1: 'secondary', 2: 'destructive' };

export const TenantCodesPage: React.FC = () => {
  const [codes, setCodes] = useState<RedemptionCode[]>([]);
  const [history, setHistory] = useState<RedeemRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [genOpen, setGenOpen] = useState(false);

  const load = () => {
    setLoading(true);
    Promise.all([api.tenantCodes(), api.tenantCodeHistory()])
      .then(([c, h]) => { setCodes(c.codes); setHistory(h.records); })
      .catch(() => {})
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const toggle = (id: string) => setSelected((s) => s.includes(id) ? s.filter((x) => x !== id) : [...s, id]);
  const allSelected = codes.filter((c) => c.status === 0).length > 0 && codes.filter((c) => c.status === 0).every((c) => selected.includes(c.id));

  const voidSelected = async () => {
    if (!selected.length) { toast.error('请选择兑换码'); return; }
    try {
      await api.tenantVoidCodes(selected);
      toast.success('已作废');
      setSelected([]);
      load();
    } catch (e) {
      toast.error((e as Error).message || '作废失败');
    }
  };

  const copyAll = () => {
    navigator.clipboard.writeText(codes.map((c) => c.code).join('\n'));
    toast.success('已复制全部兑换码');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">兑换码管理</h1>
          <p className="text-sm text-muted-foreground">本租户兑换码生成、作废与核销记录</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={copyAll} disabled={!codes.length}>
            <Copy className="h-4 w-4 mr-2" />复制全部
          </Button>
          <GenerateDialog open={genOpen} onOpenChange={setGenOpen} onCreated={load} />
        </div>
      </div>

      <Tabs defaultValue="codes">
        <TabsList>
          <TabsTrigger value="codes">兑换码列表</TabsTrigger>
          <TabsTrigger value="history">核销记录</TabsTrigger>
        </TabsList>

        <TabsContent value="codes">
          <Card>
            <CardHeader>
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Ticket className="h-4 w-4 text-primary" />兑换码（{codes.length}）
                </CardTitle>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => setSelected(allSelected ? [] : codes.filter((c) => c.status === 0).map((c) => c.id))}>
                    {allSelected ? '取消全选' : '全选未使用'}
                  </Button>
                  <Button variant="destructive" size="sm" onClick={voidSelected} disabled={!selected.length}>
                    作废选中（{selected.length}）
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="w-full max-w-full overflow-x-auto bg-card">
                <Table className="[&>div]:max-w-full">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="whitespace-nowrap w-10">选</TableHead>
                      <TableHead className="whitespace-nowrap">兑换码</TableHead>
                      <TableHead className="whitespace-nowrap">面值</TableHead>
                      <TableHead className="whitespace-nowrap">状态</TableHead>
                      <TableHead className="whitespace-nowrap">有效期</TableHead>
                      <TableHead className="whitespace-nowrap">备注</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loading ? (
                      <TableRow><TableCell colSpan={6} className="text-center py-8 text-muted-foreground">加载中…</TableCell></TableRow>
                    ) : codes.length === 0 ? (
                      <TableRow><TableCell colSpan={6} className="text-center py-8 text-muted-foreground">暂无兑换码</TableCell></TableRow>
                    ) : codes.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell className="whitespace-nowrap">
                          <input type="checkbox" checked={selected.includes(c.id)} onChange={() => toggle(c.id)} disabled={c.status !== 0} className="h-4 w-4" />
                        </TableCell>
                        <TableCell className="whitespace-nowrap font-mono">{c.code}</TableCell>
                        <TableCell className="whitespace-nowrap">{c.credits}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Badge variant={STATUS_VARIANT[c.status]}>{STATUS_LABEL[c.status]}</Badge>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {c.expire_at ? new Date(c.expire_at).toLocaleDateString() : '-'}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">{c.remark || '-'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="history">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <History className="h-4 w-4 text-primary" />核销记录（{history.length}）
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <div className="w-full max-w-full overflow-x-auto bg-card">
                <Table className="[&>div]:max-w-full">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="whitespace-nowrap">兑换码</TableHead>
                      <TableHead className="whitespace-nowrap">面值</TableHead>
                      <TableHead className="whitespace-nowrap">核销时间</TableHead>
                      <TableHead className="whitespace-nowrap">备注</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {history.length === 0 ? (
                      <TableRow><TableCell colSpan={4} className="text-center py-8 text-muted-foreground">暂无核销记录</TableCell></TableRow>
                    ) : history.map((r) => (
                      <TableRow key={r.id}>
                        <TableCell className="whitespace-nowrap font-mono">{r.code}</TableCell>
                        <TableCell className="whitespace-nowrap">{r.credits}</TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {r.usedAt ? new Date(r.usedAt).toLocaleString() : '-'}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">{r.remark || '-'}</TableCell>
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

/* 生成兑换码 */
const GenerateDialog: React.FC<{ open: boolean; onOpenChange: (v: boolean) => void; onCreated: () => void }> = ({ open, onOpenChange, onCreated }) => {
  const [credits, setCredits] = useState('100');
  const [count, setCount] = useState('10');
  const [expireDays, setExpireDays] = useState('365');
  const [remark, setRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    const c = Number(credits);
    if (!Number.isFinite(c) || c <= 0) { toast.error('面值必须为正数'); return; }
    setSubmitting(true);
    try {
      await api.tenantGenerateCodes({ credits: c, count: Number(count) || 10, expireDays: Number(expireDays) || 365, remark });
      toast.success('兑换码生成成功');
      onOpenChange(false);
      onCreated();
    } catch (e) {
      toast.error((e as Error).message || '生成失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button><Plus className="h-4 w-4 mr-2" />生成兑换码</Button>
      </DialogTrigger>
      <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-md">
        <DialogHeader><DialogTitle>生成兑换码</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>面值（积分）</Label>
            <Input inputMode="numeric" value={credits} onChange={(e) => setCredits(e.target.value.replace(/\D/g, ''))} />
          </div>
          <div className="space-y-2">
            <Label>数量</Label>
            <Input inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value.replace(/\D/g, ''))} />
          </div>
          <div className="space-y-2">
            <Label>有效期（天）</Label>
            <Input inputMode="numeric" value={expireDays} onChange={(e) => setExpireDays(e.target.value.replace(/\D/g, ''))} />
          </div>
          <div className="space-y-2">
            <Label>备注</Label>
            <Input value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="可选" />
          </div>
          <Button className="w-full" onClick={submit} disabled={submitting}>
            {submitting ? '生成中…' : '确认生成'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};