/* v43 变更：第三方请求日志中 429 上游限流状态码/徽标用橙色特殊标记 */
/* 管理后台: 第三方请求日志（筛选 / 列表 / 详情弹窗，参数脱敏展示） */
import React, { useCallback, useEffect, useState } from 'react';
import { Copy, Eye, Loader2, RefreshCw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { api } from '@/services/api';
import { toast } from 'sonner';
import type { ThirdPartyLog } from '@/types';

const STATUS_BADGE: Record<string, 'default' | 'secondary' | 'destructive'> = {
  success: 'default', failed: 'destructive', error: 'secondary',
};
const STATUS_LABEL: Record<string, string> = { success: '成功', failed: '失败', error: '异常' };

/* [修复] 后端 responseBody 可能是 JsonNode 或原始字符串（LONGTEXT）：
   字符串先尝试 JSON.parse，成功则美化缩进；失败原样展示（不再因无法 parse 而空） */
const fmtJson = (v: unknown) => {
  if (typeof v === 'string') {
    try { return JSON.stringify(JSON.parse(v), null, 2); } catch { return v; }
  }
  try { return JSON.stringify(v ?? null, null, 2); } catch { return String(v ?? ''); }
};

export const ThirdPartyLogsPage: React.FC = () => {
  const [logs, setLogs] = useState<ThirdPartyLog[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [provider, setProvider] = useState('all');
  const [modelKw, setModelKw] = useState('');
  const [status, setStatus] = useState('all');
  const [since, setSince] = useState('24h');
  const [detail, setDetail] = useState<ThirdPartyLog | null>(null);

  const sinceIso = () => {
    if (since === 'all') return undefined;
    const hours = since === '1h' ? 1 : since === '7d' ? 24 * 7 : 24;
    return new Date(Date.now() - hours * 3600 * 1000).toISOString();
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.thirdPartyLogs({
        provider: provider === 'all' ? undefined : provider,
        model: modelKw.trim() || undefined,
        status: status === 'all' ? undefined : status,
        since: sinceIso(),
        page,
        pageSize,
      });
      setLogs(r.logs);
      setTotal(r.total);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '加载失败');
    }
    setLoading(false);
  }, [provider, modelKw, status, since, page]);

  useEffect(() => { void load(); }, [load]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const copyText = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast.success('已复制'); } catch { toast.error('复制失败'); }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl md:text-2xl font-bold text-balance">第三方请求日志</h1>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> 刷新
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">筛选条件</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">供应商</Label>
              <ProviderSelect value={provider} onChange={(v) => { setProvider(v); setPage(1); }} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">模型关键字</Label>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input value={modelKw} onChange={(e) => setModelKw(e.target.value)} placeholder="模型编码 / 上游名" className="pl-8" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">状态</Label>
              <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部</SelectItem>
                  <SelectItem value="success">成功</SelectItem>
                  <SelectItem value="failed">失败</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">时间范围</Label>
              <Select value={since} onValueChange={(v) => { setSince(v); setPage(1); }}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1h">最近 1 小时</SelectItem>
                  <SelectItem value="24h">最近 24 小时</SelectItem>
                  <SelectItem value="7d">最近 7 天</SelectItem>
                  <SelectItem value="all">全部时间</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex justify-end mt-3">
            <Button size="sm" onClick={() => { setPage(1); void load(); }}>查询</Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <div className="w-full max-w-full overflow-x-auto bg-card">
            <Table className="[&>div]:max-w-full">
              <TableHeader>
                <TableRow>
                  <TableHead className="whitespace-nowrap">时间</TableHead>
                  <TableHead className="whitespace-nowrap">节点</TableHead>
                  <TableHead className="whitespace-nowrap">供应商</TableHead>
                  <TableHead className="whitespace-nowrap">模型（上游）</TableHead>
                  <TableHead className="whitespace-nowrap">状态码</TableHead>
                  <TableHead className="whitespace-nowrap">状态</TableHead>
                  <TableHead className="whitespace-nowrap">耗时</TableHead>
                  <TableHead className="whitespace-nowrap">Endpoint</TableHead>
                  <TableHead className="whitespace-nowrap text-right">详情</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow><TableCell colSpan={9} className="text-center py-10 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin mx-auto" /></TableCell></TableRow>
                ) : logs.length === 0 ? (
                  <TableRow><TableCell colSpan={9} className="text-center py-10 text-muted-foreground">暂无日志记录</TableCell></TableRow>
                ) : logs.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{l.time}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {l.nodeName}
                      {/* [V8] 多模态调用（视频拆解视觉理解等）标注输入帧数，便于与纯文本调用区分 */}
                      {l.imageFrames ? (
                        <Badge variant="secondary" className="ml-2 align-middle font-normal">{l.imageFrames} 帧图</Badge>
                      ) : null}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{l.providerName}</TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-xs">
                      {l.modelCode}{l.upstreamModel ? <span className="text-muted-foreground"> → {l.upstreamModel}</span> : null}
                    </TableCell>
                    <TableCell className={`whitespace-nowrap font-mono text-xs ${l.statusCode === 429 ? 'text-warning font-semibold' : ''}`}>{l.statusCode ?? '-'}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {/* v43(任务2): 429 上游限流用橙色特殊标记 */}
                      {l.statusCode === 429 ? (
                        <Badge className="border-warning/50 bg-warning/15 text-warning hover:bg-warning/15">上游限流</Badge>
                      ) : (
                        <Badge variant={STATUS_BADGE[l.status] ?? 'secondary'}>{STATUS_LABEL[l.status] ?? l.status}</Badge>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{l.durationMs}ms</TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground max-w-[260px] truncate">{l.endpoint}</TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      <Button variant="ghost" size="sm" onClick={() => setDetail(l)}>
                        <Eye className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <div className="flex items-center justify-between">
        <span className="text-sm text-muted-foreground">共 {total} 条</span>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>上一页</Button>
          <span className="text-sm text-muted-foreground self-center">{page} / {totalPages}</span>
          <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>下一页</Button>
        </div>
      </div>

      <Dialog open={!!detail} onOpenChange={(o) => !o && setDetail(null)}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-2xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>请求详情</DialogTitle>
          </DialogHeader>
          {detail && (
            <div className="space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <InfoItem label="时间" value={detail.time} />
                <InfoItem label="节点" value={detail.nodeName} />
                <InfoItem label="供应商" value={detail.providerName} />
                <InfoItem label="方法" value={detail.method} />
                <InfoItem label="模型编码" value={detail.modelCode} mono />
                <InfoItem label="上游模型" value={detail.upstreamModel || '-'} mono />
                <InfoItem label="状态码" value={String(detail.statusCode ?? '-')} />
                <InfoItem label="耗时" value={`${detail.durationMs}ms`} />
                {/* [V8] 多模态调用显示输入图片帧数；纯文本调用不显示 */}
                {detail.imageFrames ? <InfoItem label="输入图片" value={`${detail.imageFrames} 帧`} /> : null}
                {detail.taskId ? <InfoItem label="任务ID" value={detail.taskId} mono /> : null}
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-1">Endpoint</p>
                <div className="flex items-start gap-2">
                  <code className="flex-1 min-w-0 break-all bg-muted rounded px-2 py-1.5 text-xs">{detail.endpoint}</code>
                  <Button variant="ghost" size="sm" onClick={() => void copyText(detail.endpoint)}><Copy className="h-4 w-4" /></Button>
                </div>
              </div>
              <CodeBlock title="请求参数（已脱敏）" value={fmtJson(detail.requestParams)} onCopy={() => void copyText(fmtJson(detail.requestParams))} />
              <CodeBlock title="响应体" value={fmtJson(detail.responseBody)} onCopy={() => void copyText(fmtJson(detail.responseBody))} />
              {detail.error ? (
                <div>
                  <p className="text-xs text-muted-foreground mb-1">错误信息</p>
                  <div className="flex items-start gap-2">
                    <code className="flex-1 min-w-0 break-all bg-destructive/10 text-destructive rounded px-2 py-1.5 text-xs">{detail.error}</code>
                    <Button variant="ghost" size="sm" onClick={() => void copyText(detail.error)}><Copy className="h-4 w-4" /></Button>
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

const InfoItem: React.FC<{ label: string; value: string; mono?: boolean }> = ({ label, value, mono }) => (
  <div className="min-w-0">
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className={`text-sm truncate ${mono ? 'font-mono' : ''}`}>{value}</p>
  </div>
);

const CodeBlock: React.FC<{ title: string; value: string; onCopy: () => void }> = ({ title, value, onCopy }) => (
  <div>
    <div className="flex items-center justify-between mb-1">
      <p className="text-xs text-muted-foreground">{title}</p>
      <Button variant="ghost" size="sm" onClick={onCopy}><Copy className="h-3.5 w-3.5" /></Button>
    </div>
    <pre className="bg-muted rounded px-3 py-2 text-xs overflow-x-auto max-h-72 whitespace-pre-wrap break-all">{value}</pre>
  </div>
);

/* 供应商下拉（从后端拉取，用于筛选） */
const ProviderSelect: React.FC<{ value: string; onChange: (v: string) => void }> = ({ value, onChange }) => {
  const [list, setList] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    api.adminProviders().then((r) => setList((r.providers ?? []).map((p) => ({ id: p.id, name: p.name }))))
      .catch(() => setList([]));
  }, []);
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger><SelectValue placeholder="全部供应商" /></SelectTrigger>
      <SelectContent>
        <SelectItem value="all">全部供应商</SelectItem>
        {list.map((p) => <SelectItem key={p.id} value={p.name}>{p.name}</SelectItem>)}
      </SelectContent>
    </Select>
  );
};