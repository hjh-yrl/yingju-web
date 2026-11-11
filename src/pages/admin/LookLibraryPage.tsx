/* [v308] 后台-换装单品库：维护用户能挑的「服饰 / 发型 / 鞋子」。

   两条入库路径，运营按素材情况选：
     · **上传单品图**（推荐）：手里已有干净的商品图/发型图，直接传 —— 可控性最好；
     · **从照片抠**：给一张「穿好这套的人物照」，让模型抠成透明底单品 —— **这步会真实计费**，
       所以界面上先写清楚，且抠完不自动入库（避免把废图塞进库里）。

   交互约定（用户硬性偏好）：不用 toast / 弹窗，所有提示直接写在页面上。 */
import { Check, CircleAlert, ImagePlus, Loader2, Plus, RefreshCw, Scissors, Trash2 } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/services/api';
import type { LookItem } from '@/types';

const CATEGORIES = ['服饰', '发型', '鞋子'] as const;
type Category = (typeof CATEGORIES)[number];
const STYLE_SUGGEST = ['写实', '二次元', '商务', '休闲'];
const ACCEPT = 'image/jpeg,image/png,image/webp';
const MAX_UPLOAD_MB = 10;

export const LookLibraryPage: React.FC = () => {
  const [items, setItems] = useState<LookItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Category | '全部'>('全部');

  /* 上传表单 */
  const [category, setCategory] = useState<Category>('服饰');
  const [name, setName] = useState('');
  const [styleTag, setStyleTag] = useState('写实');
  const [gender, setGender] = useState<'all' | 'male' | 'female'>('all');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formOk, setFormOk] = useState<string | null>(null);

  /* 从照片抠 */
  const [refFile, setRefFile] = useState<File | null>(null);
  const [refUrl, setRefUrl] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [extractedUrl, setExtractedUrl] = useState('');
  const [extractError, setExtractError] = useState<string | null>(null);
  const [extractCost, setExtractCost] = useState<number | null>(null);

  const fileRef = useRef<HTMLInputElement | null>(null);
  const refRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.adminListLookItems();
      setItems(r.items ?? []);
      setListError(null);
    } catch (e) {
      setListError(e instanceof Error ? e.message : '加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const shown = useMemo(
    () => (filter === '全部' ? items : items.filter((i) => i.category === filter)),
    [items, filter],
  );

  const counts = useMemo(() => {
    const m: Record<string, number> = { 服饰: 0, 发型: 0, 鞋子: 0 };
    for (const it of items) m[it.category] = (m[it.category] ?? 0) + 1;
    return m;
  }, [items]);

  const onUpload = async () => {
    setFormError(null);
    setFormOk(null);
    if (!file) {
      setFormError('请先选择一张单品图');
      return;
    }
    setBusy(true);
    try {
      await api.adminUploadLookItem(file, {
        category,
        name: name.trim() || undefined,
        styleTag: styleTag.trim() || undefined,
        gender,
      });
      setFormOk(`已入库：${name.trim() || category}（${category}）`);
      setFile(null);
      setPreview('');
      setName('');
      if (fileRef.current) fileRef.current.value = '';
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : '上传失败');
    } finally {
      setBusy(false);
    }
  };

  /** 第一步：把参考照传上去拿地址（会顺带做一次人脸校验，能提前发现「这张照片抠不出东西」） */
  const onPickRef = async (f: File | null) => {
    if (!f) return;
    setExtractError(null);
    setExtractedUrl('');
    setExtractCost(null);
    if (f.size > MAX_UPLOAD_MB * 1024 * 1024) {
      setExtractError(`照片超过 ${MAX_UPLOAD_MB}MB`);
      return;
    }
    setExtracting(true);
    try {
      const r = await api.uploadFigurePhoto(f);
      setRefUrl(r.imageUrl);
      if (!r.ok) {
        setExtractError(
          r.checked ? `这张照片不适合抠图：${r.reason}` : `照片校验暂不可用：${r.reason}`,
        );
      }
    } catch (e) {
      setExtractError(e instanceof Error ? e.message : '上传失败');
    } finally {
      setExtracting(false);
    }
  };

  /** 第二步：抠图（**付费**）。抠完只回地址，不自动入库 */
  const onExtract = async () => {
    if (!refUrl) return;
    setExtracting(true);
    setExtractError(null);
    try {
      const r = await api.adminExtractLookItem({ refImageUrl: refUrl, category });
      setExtractedUrl(r.imageUrl);
      setExtractCost(r.creditCost ?? null);
    } catch (e) {
      setExtractError(e instanceof Error ? e.message : '抠图失败');
    } finally {
      setExtracting(false);
    }
  };

  const onCreateFromExtract = async () => {
    if (!extractedUrl) return;
    setBusy(true);
    setFormError(null);
    try {
      await api.adminCreateLookItem({
        category,
        name: name.trim() || `${category}（抠图）`,
        imageUrl: extractedUrl,
        styleTag: styleTag.trim() || undefined,
      });
      setExtractedUrl('');
      setRefFile(null);
      setRefUrl('');
      setName('');
      setFormOk(`已从照片抠出入库（${category}）`);
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : '入库失败');
    } finally {
      setBusy(false);
    }
  };

  const toggleEnabled = async (it: LookItem) => {
    try {
      await api.adminSetLookItemEnabled(it.id, !it.enabled);
      await load();
    } catch (e) {
      setListError(e instanceof Error ? e.message : '操作失败');
    }
  };

  const remove = async (it: LookItem) => {
    try {
      const r = await api.adminDeleteLookItem(it.id);
      /* 被换装记录引用过的只下架 —— 必须告诉运营「它还在，只是下架了」，
         否则运营会以为删掉了，回头在列表里又看到会当成 bug */
      setListError(
        r.deleted
          ? null
          : `「${it.name}」已被换装记录引用，未删除，已改为下架（历史记录仍能显示用了哪件）`,
      );
      await load();
    } catch (e) {
      setListError(e instanceof Error ? e.message : '删除失败');
    }
  };

  const rename = async (it: LookItem, next: string) => {
    const v = next.trim();
    if (v === it.name) return;
    try {
      await api.adminUpdateLookItem(it.id, { name: v });
      await load();
    } catch (e) {
      setListError(e instanceof Error ? e.message : '改名失败');
    }
  };

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-medium text-base">换装单品库</h1>
          <p className="mt-1 text-muted-foreground text-xs">
            用户在「形象换装」里能挑的服饰 / 发型 / 鞋子。单品图必须是
            <span className="font-medium">透明底</span>
            —— 白底会被模型当成画面里的一个白框贴到人身上。
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`mr-1.5 h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          刷新
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        {/* ================= 入库 ================= */}
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">上传单品图（推荐）</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <input
                ref={fileRef}
                type="file"
                accept={ACCEPT}
                className="hidden"
                data-testid="look-upload-input"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setFile(f);
                  setPreview(f ? URL.createObjectURL(f) : '');
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed py-8 text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
              >
                {preview ? (
                  <img src={preview} alt="待上传" className="max-h-40 object-contain" />
                ) : (
                  <>
                    <ImagePlus className="h-6 w-6" />
                    <span className="text-xs">点这里选一张单品图</span>
                  </>
                )}
              </button>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-[11px]">类目</Label>
                  <div className="mt-1 flex gap-1">
                    {CATEGORIES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        data-testid={`look-cat-${c}`}
                        onClick={() => setCategory(c)}
                        className={`rounded-md border px-2 py-1 text-[11px] ${
                          category === c ? 'border-primary text-primary' : 'text-muted-foreground'
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <Label className="text-[11px]">适用性别</Label>
                  <div className="mt-1 flex gap-1">
                    {(['all', 'female', 'male'] as const).map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setGender(g)}
                        className={`rounded-md border px-2 py-1 text-[11px] ${
                          gender === g ? 'border-primary text-primary' : 'text-muted-foreground'
                        }`}
                      >
                        {g === 'all' ? '通用' : g === 'female' ? '女' : '男'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <Label className="text-[11px]">名称</Label>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={`${category}名称，如「白色衬衫」`}
                  className="mt-1 h-8 text-xs"
                  data-testid="look-name"
                />
              </div>

              <div>
                <Label className="text-[11px]">风格分组</Label>
                <Input
                  value={styleTag}
                  onChange={(e) => setStyleTag(e.target.value)}
                  placeholder="写实 / 二次元 / 商务 / 休闲"
                  className="mt-1 h-8 text-xs"
                  list="look-style-options"
                />
                <datalist id="look-style-options">
                  {STYLE_SUGGEST.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  同一分组才能混搭；跨分组（如写实 + 二次元）会拼出贴纸感
                </p>
              </div>

              <Button
                size="sm"
                onClick={() => void onUpload()}
                disabled={busy || !file}
                data-testid="look-upload-submit"
              >
                {busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Plus className="mr-1.5 h-4 w-4" />}
                入库
              </Button>
              {formError && <p className="text-xs text-destructive">{formError}</p>}
              {formOk && (
                <p className="flex items-center gap-1.5 text-xs text-emerald-600">
                  <Check className="h-3.5 w-3.5" />
                  {formOk}
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-1.5 text-sm">
                <Scissors className="h-4 w-4" />
                从照片抠单品
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="flex items-start gap-1.5 rounded-md bg-amber-50 p-2 text-[11px] text-amber-700">
                <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                这一步会真实调用图像模型，按一张图计费。抠出来不满意可以重抠，但每次都会扣。
              </p>
              <input
                ref={refRef}
                type="file"
                accept={ACCEPT}
                className="hidden"
                onChange={(e) => {
                  setRefFile(e.target.files?.[0] ?? null);
                  void onPickRef(e.target.files?.[0] ?? null);
                  e.target.value = '';
                }}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => refRef.current?.click()}
                  disabled={extracting}
                >
                  <ImagePlus className="mr-1.5 h-4 w-4" />
                  {refUrl ? '换一张参考照' : '选一张人物照'}
                </Button>
                <Button
                  size="sm"
                  onClick={() => void onExtract()}
                  disabled={!refUrl || extracting}
                  data-testid="look-extract"
                >
                  {extracting ? (
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  ) : (
                    <Scissors className="mr-1.5 h-4 w-4" />
                  )}
                  抠出「{category}」
                </Button>
              </div>
              {refFile && (
                <p className="text-[11px] text-muted-foreground">参考照：{refFile.name}</p>
              )}
              {extractError && <p className="text-xs text-destructive">{extractError}</p>}
              {extractCost !== null && (
                <p className="text-[11px] text-muted-foreground">本次抠图消耗 {extractCost} 积分</p>
              )}
              {extractedUrl && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <div className="h-20 w-20 rounded-md border bg-[repeating-conic-gradient(#0001_0_25%,transparent_0_50%)] bg-[length:12px_12px]">
                      <img src={extractedUrl} alt="抠图结果" className="h-full w-full object-contain" />
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      透明底区域应该是格子 —— 如果是白底，说明抠失败，别入库
                    </p>
                  </div>
                  <Button size="sm" onClick={() => void onCreateFromExtract()} disabled={busy}>
                    <Plus className="mr-1.5 h-4 w-4" />
                    登记入库
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* ================= 列表 ================= */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>已有的单品（{items.length}）</span>
              <div className="flex gap-1">
                {(['全部', ...CATEGORIES] as const).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setFilter(c)}
                    className={`rounded-md border px-2 py-1 text-[11px] ${
                      filter === c ? 'border-primary text-primary' : 'text-muted-foreground'
                    }`}
                  >
                    {c}
                    {c !== '全部' ? ` ${counts[c] ?? 0}` : ''}
                  </button>
                ))}
              </div>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {listError && (
              <p className="mb-2 text-xs text-destructive" data-testid="look-list-error">
                {listError}
              </p>
            )}
            {loading && (
              <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                加载中
              </p>
            )}
            {!loading && shown.length === 0 && (
              <p className="text-muted-foreground text-xs">还没有单品，先在左边入库几件</p>
            )}
            <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-3">
              {shown.map((it) => (
                <div
                  key={it.id}
                  data-testid={`look-row-${it.id}`}
                  data-enabled={it.enabled ? '1' : '0'}
                  className="space-y-1 rounded-md border p-2"
                >
                  <div className="aspect-square overflow-hidden rounded bg-[repeating-conic-gradient(#0001_0_25%,transparent_0_50%)] bg-[length:12px_12px]">
                    <img src={it.imageUrl} alt={it.name} className="h-full w-full object-contain" />
                  </div>
                  <div className="flex items-center gap-1">
                    <Badge variant="secondary" className="px-1 py-0 text-[10px]">
                      {it.category}
                    </Badge>
                    {it.styleTag && (
                      <Badge variant="outline" className="px-1 py-0 text-[10px]">
                        {it.styleTag}
                      </Badge>
                    )}
                    {!it.enabled && (
                      <Badge variant="outline" className="px-1 py-0 text-[10px] text-muted-foreground">
                        已下架
                      </Badge>
                    )}
                  </div>
                  <Input
                    defaultValue={it.name}
                    className="h-7 text-[11px]"
                    onBlur={(e) => void rename(it, e.target.value)}
                    data-testid={`look-rename-${it.id}`}
                  />
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => void toggleEnabled(it)}
                      className="text-[11px] text-muted-foreground underline"
                      data-testid={`look-toggle-${it.id}`}
                    >
                      {it.enabled ? '下架' : '上架'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void remove(it)}
                      className="text-[11px] text-destructive underline"
                      data-testid={`look-delete-${it.id}`}
                    >
                      <Trash2 className="mr-0.5 inline h-3 w-3" />
                      删除
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default LookLibraryPage;
