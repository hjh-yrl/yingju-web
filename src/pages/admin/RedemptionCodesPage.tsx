/* 管理后台: 兑换码管理（批量生成 / 列表 / 作废 / 核销记录） */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Ban, Copy, Gift, Loader2, Plus, Search, Ticket } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useApp } from '@/contexts/AppContext';
import { api } from '@/services/api';
import { toast } from 'sonner';
import type { RedemptionCode } from '@/types';

const STATUS_LABEL: Record<number, string> = { 0: '未使用', 1: '已使用', 2: '已作废' };
const STATUS_BADGE: Record<number, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  0: 'default', 1: 'secondary', 2: 'destructive',
};

const fmtDate = (s: string | null) => (s ? s.slice(0, 16).replace('T', ' ') : '-');

export const RedemptionCodesPage: React.FC = () => {
  const { tenants, currentUser } = useApp();
  const [codes, setCodes] = useState<RedemptionCode[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('all');
  const [filterTenant, setFilterTenant] = useState('all');
  const [genOpen, setGenOpen] = useState(false);
  const [voidOpen, setVoidOpen] = useState(false);
  const [genForm, setGenForm] = useState({ count: '10', credits: '500', tenantId: 'all', expireDays: '365', remark: '' });
  const [generating, setGenerating] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [history, setHistory] = useState<RedemptionCode[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const isPlatformAdmin = currentUser?.role === 'admin';

  const loadCodes = useCallback(async () => {
    setLoading(true);
    try {
      const tid = isPlatformAdmin ? filterTenant : undefined;
      const r = await api.adminRedemptionCodes(tid === 'all' ? undefined : tid);
      setCodes(r.codes);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '加载失败');
    }
    setLoading(false);
  }, [filterTenant, isPlatformAdmin]);

  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const r = await api.adminRedeemHistory();
      setHistory(r.records);
    } catch { /* ignore */ }
    setLoadingHistory(false);
  }, []);

  useEffect(() => { void loadCodes(); }, [loadCodes]);

  const filtered = useMemo(() => {
    return codes.filter((c) => {
      if (filterStatus !== 'all' && c.status !== Number(filterStatus)) return false;
      if (search && !c.code.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
  }, [codes, filterStatus, search]);

  const allSelected = filtered.length > 0 && filtered.every((c) => selected.has(c.id) || c.status !== 0);
  const toggleAll = () => {
    const unused = filtered.filter((c) => c.status === 0);
    if (unused.every((c) => selected.has(c.id))) {
      setSelected((s) => {
        const n = new Set(s);
        for (const c of unused) n.delete(c.id);
        return n;
      });
    } else {
      setSelected((s) => {
        const n = new Set(s);
        for (const c of unused) n.add(c.id);
        return n;
      });
    }
  };
  const toggleOne = (id: string) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const selectedUnused = useMemo(() => filtered.filter((c) => c.status === 0 && selected.has(c.id)), [filtered, selected]);

  const handleGenerate = async () => {
    const count = Number(genForm.count);
    const credits = Number(genForm.credits);
    if (!Number.isFinite(count) || count < 1) { toast.error('生成数量必须为正数'); return; }
    if (!Number.isFinite(credits) || credits <= 0) { toast.error('面值必须为正数'); return; }
    setGenerating(true);
    try {
      const r = await api.adminGenerateCodes({
        count, credits,
        tenantId: genForm.tenantId === 'all' ? null : genForm.tenantId,
        expireDays: Number(genForm.expireDays) || 365,
        remark: genForm.remark || undefined,
      });
      toast.success(`成功生成 ${r.count} 个兑换码`);
      setGenOpen(false);
      await loadCodes();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '生成失败');
    }
    setGenerating(false);
  };

  const handleVoid = async () => {
    if (!selectedUnused.length) return;
    setVoiding(true);
    try {
      const r = await api.adminVoidCodes(selectedUnused.map((c) => c.id));
      toast.success(`已作废 ${r.affected} 个兑换码`);
      setVoidOpen(false);
      setSelected(new Set());
      await loadCodes();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '作废失败');
    }
    setVoiding(false);
  };

  const copyCode = (code: string) => {
    navigator.clipboard.writeText(code).then(() => toast.success('已复制兑换码'));
  };

  const tenantName = (tid: string | null) => {
    if (!tid) return '平台通用';
    return tenants.find((t) => t.id === tid)?.name ?? tid.slice(0, 8);
  };

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold text-balance">兑换码管理</h1>
          <p className="text-sm text-muted-foreground mt-1">批量生成、作废兑换码，查看核销记录</p>
        </div>
        <Button className="shrink-0" onClick={() => setGenOpen(true)}>
          <Plus className="h-4 w-4 mr-2" />批量生成
        </Button>
      </div>

      <Tabs defaultValue="codes" onValueChange={(v) => { if (v === 'history') void loadHistory(); }}>
        <TabsList>
          <TabsTrigger value="codes"><Ticket className="h-3.5 w-3.5 mr-1" />兑换码列表</TabsTrigger>
          <TabsTrigger value="history"><Gift className="h-3.5 w-3.5 mr-1" />核销记录</TabsTrigger>
        </TabsList>

        <TabsContent value="codes" className="mt-4 space-y-4">
          <Card className="shadow-card">
            <CardHeader className="pb-3">
              <div className="flex flex-col md:flex-row md:items-center gap-3">
                <CardTitle className="text-base flex-1 min-w-0">兑换码列表</CardTitle>
                <div className="flex flex-wrap gap-2">
                  <div className="relative">
                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                    <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜索兑换码" className="pl-8 w-44" />
                  </div>
                  <Select value={filterStatus} onValueChange={setFilterStatus}>
                    <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">全部状态</SelectItem>
                      <SelectItem value="0">未使用</SelectItem>
                      <SelectItem value="1">已使用</SelectItem>
                      <SelectItem value="2">已作废</SelectItem>
                    </SelectContent>
                  </Select>
                  {isPlatformAdmin && (
                    <Select value={filterTenant} onValueChange={setFilterTenant}>
                      <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">全部租户</SelectItem>
                        {tenants.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {selectedUnused.length > 0 && (
                <div className="mb-3 flex items-center gap-3 rounded-md border border-primary/30 bg-primary/5 px-3 py-2">
                  <span className="text-sm text-foreground">已选 {selectedUnused.length} 个未使用兑换码</span>
                  <Button size="sm" variant="destructive" className="ml-auto shrink-0" onClick={() => setVoidOpen(true)}>
                    <Ban className="h-3.5 w-3.5 mr-1" />作废选中
                  </Button>
                </div>
              )}
              {loading ? (
                <div className="flex items-center justify-center py-12 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin mr-2" />加载中…</div>
              ) : filtered.length === 0 ? (
                <div className="py-12 text-center text-sm text-muted-foreground">暂无兑换码，点击右上角「批量生成」创建</div>
              ) : (
                <div className="w-full max-w-full overflow-x-auto bg-card">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-muted-foreground">
                        <th className="whitespace-nowrap px-3 py-2 font-medium w-10">
                          <Checkbox checked={allSelected} onCheckedChange={toggleAll} aria-label="全选" />
                        </th>
                        <th className="whitespace-nowrap px-3 py-2 font-medium">兑换码</th>
                        <th className="whitespace-nowrap px-3 py-2 font-medium">面值</th>
                        <th className="whitespace-nowrap px-3 py-2 font-medium">归属租户</th>
                        <th className="whitespace-nowrap px-3 py-2 font-medium">状态</th>
                        <th className="whitespace-nowrap px-3 py-2 font-medium">核销时间</th>
                        <th className="whitespace-nowrap px-3 py-2 font-medium">到期时间</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((c) => (
                        <tr key={c.id} className="border-b border-border/50 last:border-0">
                          <td className="whitespace-nowrap px-3 py-2">
                            {c.status === 0 ? (
                              <Checkbox checked={selected.has(c.id)} onCheckedChange={() => toggleOne(c.id)} aria-label="选择" />
                            ) : null}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2">
                            <button type="button" className="flex items-center gap-1.5 font-mono hover:text-primary" onClick={() => copyCode(c.code)}>
                              {c.code}
                              <Copy className="h-3 w-3 text-muted-foreground" />
                            </button>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-accent font-medium">{c.credits}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{tenantName(c.tenant_id)}</td>
                          <td className="whitespace-nowrap px-3 py-2"><Badge variant={STATUS_BADGE[c.status]}>{STATUS_LABEL[c.status]}</Badge></td>
                          <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{fmtDate(c.used_at)}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{fmtDate(c.expire_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="history" className="mt-4">
          <Card className="shadow-card">
            <CardHeader><CardTitle className="text-base">核销记录</CardTitle></CardHeader>
            <CardContent>
              {loadingHistory ? (
                <div className="flex items-center justify-center py-12 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin mr-2" />加载中…</div>
              ) : history.length === 0 ? (
                <div className="py-12 text-center text-sm text-muted-foreground">暂无核销记录</div>
              ) : (
                <div className="w-full max-w-full overflow-x-auto bg-card">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-muted-foreground">
                        <th className="whitespace-nowrap px-3 py-2 font-medium">兑换码</th>
                        <th className="whitespace-nowrap px-3 py-2 font-medium">面值</th>
                        <th className="whitespace-nowrap px-3 py-2 font-medium">核销用户</th>
                        <th className="whitespace-nowrap px-3 py-2 font-medium">核销时间</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((c) => (
                        <tr key={c.id} className="border-b border-border/50 last:border-0">
                          <td className="whitespace-nowrap px-3 py-2 font-mono">{c.code}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-accent font-medium">{c.credits}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{c.used_by?.slice(0, 8) ?? '-'}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{fmtDate(c.used_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* 批量生成弹窗 */}
      <Dialog open={genOpen} onOpenChange={setGenOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
          <DialogHeader>
            <DialogTitle>批量生成兑换码</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>生成数量</Label>
                <Input type="number" value={genForm.count} onChange={(e) => setGenForm((f) => ({ ...f, count: e.target.value }))} min={1} max={200} />
              </div>
              <div className="space-y-2">
                <Label>面值（积分）</Label>
                <Input type="number" value={genForm.credits} onChange={(e) => setGenForm((f) => ({ ...f, credits: e.target.value }))} min={1} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>有效天数</Label>
                <Input type="number" value={genForm.expireDays} onChange={(e) => setGenForm((f) => ({ ...f, expireDays: e.target.value }))} min={1} />
              </div>
              {isPlatformAdmin && (
                <div className="space-y-2">
                  <Label>归属租户</Label>
                  <Select value={genForm.tenantId} onValueChange={(v) => setGenForm((f) => ({ ...f, tenantId: v }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">平台通用</SelectItem>
                      {tenants.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
            <div className="space-y-2">
              <Label>备注</Label>
              <Input value={genForm.remark} onChange={(e) => setGenForm((f) => ({ ...f, remark: e.target.value }))} placeholder="可选" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setGenOpen(false)}>取消</Button>
            <Button onClick={handleGenerate} disabled={generating}>
              {generating ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Plus className="h-4 w-4 mr-2" />}
              {generating ? '生成中…' : '生成'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 作废确认 */}
      <AlertDialog open={voidOpen} onOpenChange={setVoidOpen}>
        <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>确认作废选中的兑换码？</AlertDialogTitle>
            <AlertDialogDescription>将作废 {selectedUnused.length} 个未使用的兑换码，作废后无法再被核销，此操作不可撤销。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={handleVoid} disabled={voiding} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {voiding ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : null}确认作废
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};