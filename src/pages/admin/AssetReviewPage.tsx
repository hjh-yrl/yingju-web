/* 管理后台: 公共资产审核（通过/驳回填原因） */
import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock3, Inbox, RefreshCw, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { api } from '@/services/api';
import { toast } from 'sonner';
import type { PendingAsset } from '@/types';

/* 平台超级后台 / 租户子后台 通用审核列表（mode 区分接口） */
export const AssetReviewPage: React.FC<{ mode: 'admin' | 'tenant' }> = ({ mode }) => {
  const [pending, setPending] = useState<PendingAsset[]>([]);
  const [approved, setApproved] = useState<PendingAsset[]>([]);
  const [rejected, setRejected] = useState<PendingAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const fetcher = mode === 'admin' ? api.adminPendingAssets : api.tenantPendingAssets;
      const { assets } = await fetcher();
      setPending(assets);
      /* 审核历史（复用 all/public 接口扩展，这里仅展示 pending 列表 + 状态缓存） */
      setApproved((prev) => prev);
      setRejected((prev) => prev);
    } catch (e) { toast.error(e instanceof Error ? e.message : '加载失败'); }
    setLoading(false);
  }, [mode]);

  useEffect(() => { load(); }, [load]);

  const handleApprove = async (a: PendingAsset) => {
    try {
      await (mode === 'admin' ? api.approveAsset(a.id) : api.tenantApproveAsset(a.id));
      setPending((prev) => prev.filter((x) => x.id !== a.id));
      setApproved((prev) => [{ ...a, publicStatus: 'approved' }, ...prev]);
      toast.success(`「${a.name}」审核通过，已进入公共资产库`);
    } catch (e) { toast.error(e instanceof Error ? e.message : '操作失败'); }
  };

  const handleReject = async () => {
    if (!rejectId) return;
    if (!reason.trim()) { toast.error('请填写驳回原因'); return; }
    const a = pending.find((x) => x.id === rejectId);
    try {
      await (mode === 'admin' ? api.rejectAsset(rejectId, reason.trim()) : api.tenantRejectAsset(rejectId, reason.trim()));
      setPending((prev) => prev.filter((x) => x.id !== rejectId));
      if (a) setRejected((prev) => [{ ...a, publicStatus: 'rejected', rejectReason: reason.trim() }, ...prev]);
      toast.success('已驳回');
      setRejectId(null);
      setReason('');
    } catch (e) { toast.error(e instanceof Error ? e.message : '操作失败'); }
  };

  const table = (list: PendingAsset[], kind: 'pending' | 'approved' | 'rejected') => (
    <Card className="shadow-card">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          {kind === 'pending' ? <Clock3 className="h-4 w-4 text-chart-5" /> : kind === 'approved' ? <CheckCircle2 className="h-4 w-4 text-success" /> : <XCircle className="h-4 w-4 text-destructive" />}
          {kind === 'pending' ? `待审核（${list.length}）` : kind === 'approved' ? `本次已通过（${list.length}）` : `本次已驳回（${list.length}）`}
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="w-full max-w-full overflow-x-auto bg-card">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="text-left p-3 font-medium whitespace-nowrap">缩略图</th>
                <th className="text-left p-3 font-medium whitespace-nowrap">名称</th>
                <th className="text-left p-3 font-medium whitespace-nowrap">类型</th>
                <th className="text-left p-3 font-medium whitespace-nowrap">提交人</th>
                <th className="text-left p-3 font-medium whitespace-nowrap">来源项目</th>
                <th className="text-left p-3 font-medium whitespace-nowrap">申请时间</th>
                <th className="text-right p-3 font-medium whitespace-nowrap">操作</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={7} className="text-center text-muted-foreground py-10">加载中…</td></tr>
              ) : !list.length ? (
                <tr><td colSpan={7} className="text-center text-muted-foreground py-10">
                  {kind === 'pending' ? '暂无待审核资产' : kind === 'approved' ? '本次会话暂无通过记录' : '本次会话暂无驳回记录'}
                </td></tr>
              ) : list.map((a) => (
                <tr key={a.id} className="border-b last:border-0 hover:bg-muted/40">
                  <td className="p-3">
                    {a.imageUrl ? (
                      <img src={a.imageUrl} alt={a.name} className="w-12 h-12 rounded object-cover border" />
                    ) : (
                      <div className="w-12 h-12 rounded bg-muted border flex items-center justify-center text-[10px] text-muted-foreground">无图</div>
                    )}
                  </td>
                  <td className="p-3 font-medium whitespace-nowrap max-w-[180px] truncate" title={a.name}>{a.name}</td>
                  <td className="p-3 whitespace-nowrap"><Badge variant="outline" className="text-[10px]">{a.kind}</Badge></td>
                  <td className="p-3 whitespace-nowrap">{a.submitter}</td>
                  <td className="p-3 whitespace-nowrap text-muted-foreground">{a.projectName}</td>
                  <td className="p-3 whitespace-nowrap text-muted-foreground text-xs">{a.createdAt ?? '—'}</td>
                  <td className="p-3 whitespace-nowrap text-right">
                    {kind === 'pending' ? (
                      <span className="flex gap-1 justify-end">
                        <Button size="sm" className="h-7 px-3 text-xs" onClick={() => handleApprove(a)}>通过</Button>
                        <Button size="sm" variant="outline" className="h-7 px-3 text-xs" onClick={() => { setRejectId(a.id); setReason(''); }}>驳回</Button>
                      </span>
                    ) : (
                      <Badge variant={kind === 'approved' ? 'default' : 'secondary'} className="text-[10px]">
                        {kind === 'approved' ? '已通过' : a.rejectReason ? `驳回：${a.rejectReason}` : '已驳回'}
                      </Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold text-balance">资产审核</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {mode === 'admin' ? '审核用户申请公开的资产，通过后进入公共资产库' : '审核本租户用户申请公开的资产（仅本租户范围）'}
          </p>
        </div>
        <Button variant="outline" className="shrink-0" onClick={load}><RefreshCw className="h-4 w-4 mr-2" />刷新</Button>
      </div>

      {!loading && !pending.length && (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center justify-center py-10 gap-2">
            <Inbox className="h-8 w-8 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">暂无待审核的公开申请</p>
          </CardContent>
        </Card>
      )}

      <Tabs defaultValue="pending">
        <TabsList className="grid w-full grid-cols-3">
          <TabsTrigger value="pending" className="whitespace-nowrap">待审核（{pending.length}）</TabsTrigger>
          <TabsTrigger value="approved" className="whitespace-nowrap">已通过（{approved.length}）</TabsTrigger>
          <TabsTrigger value="rejected" className="whitespace-nowrap">已驳回（{rejected.length}）</TabsTrigger>
        </TabsList>
        <TabsContent value="pending" className="mt-4">{table(pending, 'pending')}</TabsContent>
        <TabsContent value="approved" className="mt-4">{table(approved, 'approved')}</TabsContent>
        <TabsContent value="rejected" className="mt-4">{table(rejected, 'rejected')}</TabsContent>
      </Tabs>

      <Dialog open={!!rejectId} onOpenChange={(v) => { if (!v) { setRejectId(null); setReason(''); } }}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-md">
          <DialogHeader><DialogTitle>驳回公开申请</DialogTitle></DialogHeader>
          <div className="space-y-2">
            <Label>驳回原因（用户端可见）</Label>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例如：图片涉及版权风险，请替换后重新申请" />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setRejectId(null); setReason(''); }}>取消</Button>
            <Button variant="destructive" onClick={handleReject}>确认驳回</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
