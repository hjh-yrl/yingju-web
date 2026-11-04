/* [v292] 本地虚拟人像库：把火山方舟「预置人像库」的标准人脸特写搬进自有库。

   与 /admin/volc-asset（火山人像库配置）的区别：
     - /admin/volc-asset 是「把角色资产**推**去火山」，为了绕开 Seedance 的真人脸限制；
     - 本页是「把火山的预置人像**拉**回来」，为了给口播/数字人挑一张可用的脸。

   ⚠️ 预置库无法批量枚举（实测 ListAssets 按账号隔离，传平台 GroupId 返回 0 条），
      所以导入只能从方舟体验中心复制 asset ID 粘贴进来。

   交互：不使用 toast/弹窗，所有反馈（导入进度、逐条结果、错误）直接写在页面上。 */
import {
  CheckCircle2,
  CircleAlert,
  Copy,
  Download,
  ImageOff,
  Loader2,
  Pencil,
  Power,
  Trash2,
  UserSquare,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/services/api';
import type { PortraitImportResp, PortraitItem } from '@/types';

/** 体验中心的预置人像库入口（文档明确：需先同意协议才能浏览） */
const ARK_EXPERIENCE_URL =
  'https://ark.volcengine.com/region:cn-beijing/experience/gen_video?model=doubao-seedance-2-0-260128';

type Feedback = { kind: 'ok' | 'warn' | 'error'; text: string } | null;

/** 解析 tags（后端存的是 JSON 数组字符串），失败返回空数组 */
function parseTags(raw: string): string[] {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

/** 尺寸是否满足 s2v 要求（宽高 300~6000px） */
function sizeOk(w: number | null, h: number | null): boolean {
  if (!w || !h) return true; // 读不出尺寸时不误报
  return w >= 300 && h >= 300 && w <= 6000 && h <= 6000;
}

export const PortraitLibraryPage: React.FC = () => {
  const [items, setItems] = useState<PortraitItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showDisabled, setShowDisabled] = useState(false);

  /* 导入区 */
  const [assetIds, setAssetIds] = useState('');
  const [importTags, setImportTags] = useState('');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<PortraitImportResp | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  /* 行内编辑 */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editTags, setEditTags] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.listPortraits(showDisabled);
      setItems(r.items);
    } catch (e) {
      setImportError(e instanceof Error ? e.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, [showDisabled]);

  useEffect(() => {
    void load();
  }, [load]);

  /* 统计：总数 / 已下架 / 尺寸异常 */
  const stats = useMemo(() => {
    const bad = items.filter((it) => !sizeOk(it.width, it.height)).length;
    return {
      total: items.length,
      disabled: items.filter((it) => !it.enabled).length,
      badSize: bad,
    };
  }, [items]);

  const handleImport = async () => {
    const raw = assetIds.trim();
    if (!raw) {
      setImportError('请先粘贴至少一个火山素材 ID');
      return;
    }
    setImporting(true);
    setImportError(null);
    setImportResult(null);
    try {
      const r = await api.importPortraits({ assetIds: raw, tags: importTags.trim() || undefined });
      setImportResult(r);
      // 全部成功才清空输入；有失败则保留，便于用户核对哪几个 ID 有问题
      if (r.failed === 0) {
        setAssetIds('');
        setImportTags('');
      }
      await load();
    } catch (e) {
      setImportError(e instanceof Error ? e.message : '导入失败');
    } finally {
      setImporting(false);
    }
  };

  const startEdit = (it: PortraitItem) => {
    setEditingId(it.id);
    setEditName(it.name);
    setEditTags(parseTags(it.tags).join(','));
  };

  const saveEdit = async (id: string) => {
    setSavingId(id);
    setRowError((m) => ({ ...m, [id]: '' }));
    try {
      await api.updatePortrait(id, { name: editName.trim(), tags: editTags.trim() });
      setEditingId(null);
      // 就地更新，避免整页重载导致滚动位置跳动
      setItems((prev) =>
        prev.map((it) =>
          it.id === id
            ? { ...it, name: editName.trim(), tags: JSON.stringify(editTags.split(/[,，、\s]+/).filter(Boolean)) }
            : it
        )
      );
    } catch (e) {
      setRowError((m) => ({ ...m, [id]: e instanceof Error ? e.message : '保存失败' }));
    } finally {
      setSavingId(null);
    }
  };

  const toggleEnabled = async (it: PortraitItem) => {
    setRowError((m) => ({ ...m, [it.id]: '' }));
    try {
      await api.setPortraitEnabled(it.id, !it.enabled);
      setItems((prev) => prev.map((x) => (x.id === it.id ? { ...x, enabled: !x.enabled } : x)));
    } catch (e) {
      setRowError((m) => ({ ...m, [it.id]: e instanceof Error ? e.message : '操作失败' }));
    }
  };

  const doDelete = async (id: string) => {
    setRowError((m) => ({ ...m, [id]: '' }));
    try {
      await api.deletePortrait(id);
      setItems((prev) => prev.filter((x) => x.id !== id));
      setConfirmDeleteId(null);
    } catch (e) {
      setRowError((m) => ({ ...m, [id]: e instanceof Error ? e.message : '删除失败' }));
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">本地人像库</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          把火山方舟「预置人像库」的标准人脸特写搬进本地，供口播 / 数字人挑选使用。
          导入时会立刻把图转存到自己的对象存储——火山给出的链接约 11.5 小时后过期。
        </p>
      </div>

      {/* ============ 导入区 ============ */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Download className="h-4 w-4" />
            从火山预置人像库导入
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="bg-muted/50 text-muted-foreground space-y-1 rounded-md p-3 text-xs leading-relaxed">
            <div>
              预置人像库<b>无法通过接口批量列出</b>（火山按账号隔离素材），需手动复制素材 ID：
            </div>
            <div>
              打开{' '}
              <a
                className="text-primary underline underline-offset-2"
                href={ARK_EXPERIENCE_URL}
                target="_blank"
                rel="noreferrer"
              >
                方舟体验中心
              </a>{' '}
              → 输入框下方「虚拟人像库」页签 → 点人像看详情 → 复制以{' '}
              <code className="bg-background rounded px-1">asset-</code> 开头的素材 ID。
            </div>
            <div>首次使用需先同意相关协议，否则浏览不到人像。</div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="asset-ids" className="text-xs">
                素材 ID（每行一个，也支持逗号/空格分隔、或直接粘贴 asset:// 完整 URI）
              </Label>
              <Textarea
                id="asset-ids"
                value={assetIds}
                onChange={(e) => setAssetIds(e.target.value)}
                placeholder={'asset-20260401123823-6d4x2\nasset-20260224200602-qn7wr'}
                rows={4}
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="import-tags" className="text-xs">
                默认标签（可选，逗号分隔，用于后续筛选）
              </Label>
              <Input
                id="import-tags"
                value={importTags}
                onChange={(e) => setImportTags(e.target.value)}
                placeholder="female,young,写实"
              />
              <p className="text-muted-foreground text-xs">
                同一批导入共用一个标签。导完可逐个改。
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Button onClick={handleImport} disabled={importing}>
              {importing ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Download className="mr-1.5 h-4 w-4" />}
              {importing ? '导入中…' : '开始导入'}
            </Button>
            {importError && (
              <span className="text-destructive flex items-center gap-1 text-sm">
                <CircleAlert className="h-4 w-4" />
                {importError}
              </span>
            )}
          </div>

          {/* 导入结果：逐条展示，一条失败不影响其余 */}
          {importResult && (
            <div className="space-y-2 rounded-md border p-3">
              <div className="flex items-center gap-3 text-sm">
                <span className="font-medium">导入完成</span>
                <Badge variant="secondary">共 {importResult.total}</Badge>
                <Badge className="bg-emerald-600/10 text-emerald-700 dark:text-emerald-400">
                  成功 {importResult.success}
                </Badge>
                {importResult.failed > 0 && (
                  <Badge variant="destructive">失败 {importResult.failed}</Badge>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-auto h-7 px-2"
                  onClick={() => setImportResult(null)}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
              <div className="max-h-52 space-y-1 overflow-y-auto">
                {importResult.items.map((it) => (
                  <div key={it.assetId} className="flex items-start gap-2 text-xs">
                    {it.ok ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    ) : (
                      <CircleAlert className="text-destructive mt-0.5 h-3.5 w-3.5 shrink-0" />
                    )}
                    <code className="shrink-0 font-mono">{it.assetId}</code>
                    {!it.ok && <span className="text-destructive break-all">{it.error}</span>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ============ 列表 ============ */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center gap-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <UserSquare className="h-4 w-4" />
              形象库
            </CardTitle>
            <Badge variant="secondary">共 {stats.total}</Badge>
            {stats.disabled > 0 && <Badge variant="outline">已下架 {stats.disabled}</Badge>}
            {stats.badSize > 0 && (
              <Badge variant="outline" className="border-amber-500/50 text-amber-600">
                尺寸异常 {stats.badSize}
              </Badge>
            )}
            <div className="ml-auto flex items-center gap-2">
              <Label htmlFor="show-disabled" className="text-muted-foreground text-xs">
                显示已下架
              </Label>
              <Switch id="show-disabled" checked={showDisabled} onCheckedChange={setShowDisabled} />
              <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading}>
                {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '刷新'}
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading && items.length === 0 ? (
            <div className="text-muted-foreground flex items-center gap-2 py-10 text-sm">
              <Loader2 className="h-4 w-4 animate-spin" />
              加载中…
            </div>
          ) : items.length === 0 ? (
            <div className="text-muted-foreground flex flex-col items-center gap-2 py-12 text-sm">
              <ImageOff className="h-8 w-8 opacity-40" />
              还没有形象。在上面粘贴火山素材 ID 导入第一批。
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
              {items.map((it) => {
                const tags = parseTags(it.tags);
                const editing = editingId === it.id;
                const err = rowError[it.id];
                const okSize = sizeOk(it.width, it.height);
                return (
                  <div
                    key={it.id}
                    className={`group relative flex flex-col overflow-hidden rounded-lg border ${it.enabled ? '' : 'opacity-55'}`}
                  >
                    {/* 图：竖版人像照，用 3:4 容器保持比例统一 */}
                    <div className="bg-muted relative aspect-[3/4] overflow-hidden">
                      <img
                        src={it.imageUrl}
                        alt={it.name || it.volcAssetId || '人像'}
                        className="h-full w-full object-cover"
                        loading="lazy"
                      />
                      {!it.enabled && (
                        <div className="absolute inset-0 flex items-center justify-center bg-black/45 text-xs font-medium text-white">
                          已下架
                        </div>
                      )}
                      {!okSize && (
                        <div className="absolute top-1.5 left-1.5 rounded bg-amber-500/90 px-1.5 py-0.5 text-[10px] text-white">
                          尺寸异常
                        </div>
                      )}
                    </div>

                    {/* [v292] flex+gap 而非 space-y：space-y 靠 margin-top 实现，会顶掉下方分隔线的 mt-auto，
                        导致同排卡片「有标签的」和「没标签的」底边不齐 */}
                    <div className="flex flex-1 flex-col gap-1.5 p-2">
                      {editing ? (
                        <div className="space-y-1.5">
                          <Input
                            value={editName}
                            onChange={(e) => setEditName(e.target.value)}
                            placeholder="形象名，如「知性女主」"
                            className="h-7 text-xs"
                          />
                          <Input
                            value={editTags}
                            onChange={(e) => setEditTags(e.target.value)}
                            placeholder="female,young"
                            className="h-7 text-xs"
                          />
                          <div className="flex gap-1">
                            <Button
                              size="sm"
                              className="h-6 flex-1 px-1 text-xs"
                              onClick={() => void saveEdit(it.id)}
                              disabled={savingId === it.id}
                            >
                              {savingId === it.id ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                '保存'
                              )}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-6 px-1.5 text-xs"
                              onClick={() => setEditingId(null)}
                            >
                              取消
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-1">
                            <span className="truncate text-xs font-medium" title={it.name || '(未命名)'}>
                              {it.name || <span className="text-muted-foreground">未命名</span>}
                            </span>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="ml-auto h-5 w-5 shrink-0 opacity-0 group-hover:opacity-100"
                              onClick={() => startEdit(it)}
                              title="编辑"
                            >
                              <Pencil className="h-3 w-3" />
                            </Button>
                          </div>

                          {tags.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {tags.slice(0, 3).map((t) => (
                                <span
                                  key={t}
                                  className="bg-muted text-muted-foreground rounded px-1 py-0.5 text-[10px]"
                                >
                                  {t}
                                </span>
                              ))}
                              {tags.length > 3 && (
                                <span className="text-muted-foreground text-[10px]">
                                  +{tags.length - 3}
                                </span>
                              )}
                            </div>
                          )}

                          <div className="text-muted-foreground flex items-center gap-1.5 text-[10px]">
                            <span>
                              {it.width && it.height ? `${it.width}×${it.height}` : '尺寸未知'}
                            </span>
                            {it.isPublic && <span className="text-primary">公共</span>}
                          </div>

                          {/* mt-auto：把「分隔线 + 操作行」压到卡片底部，同排卡片底边对齐 */}
                          <Separator className="mt-auto" />

                          <div className="flex items-center gap-0.5">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-5 w-5"
                              onClick={() => void toggleEnabled(it)}
                              title={it.enabled ? '下架' : '上架'}
                            >
                              <Power
                                className={`h-3 w-3 ${it.enabled ? 'text-emerald-600' : 'text-muted-foreground'}`}
                              />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-5 w-5"
                              title="复制火山素材 ID"
                              onClick={() => {
                                if (it.volcAssetId) void navigator.clipboard.writeText(it.volcAssetId);
                              }}
                            >
                              <Copy className="h-3 w-3" />
                            </Button>
                            {confirmDeleteId === it.id ? (
                              <div className="ml-auto flex items-center gap-0.5">
                                <Button
                                  variant="destructive"
                                  size="sm"
                                  className="h-5 px-1.5 text-[10px]"
                                  onClick={() => void doDelete(it.id)}
                                >
                                  确认删
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-5 px-1 text-[10px]"
                                  onClick={() => setConfirmDeleteId(null)}
                                >
                                  取消
                                </Button>
                              </div>
                            ) : (
                              <Button
                                variant="ghost"
                                size="icon"
                                className="text-muted-foreground hover:text-destructive ml-auto h-5 w-5"
                                onClick={() => setConfirmDeleteId(it.id)}
                                title="删除"
                              >
                                <Trash2 className="h-3 w-3" />
                              </Button>
                            )}
                          </div>
                        </>
                      )}

                      {err && <div className="text-destructive text-[10px] break-all">{err}</div>}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
