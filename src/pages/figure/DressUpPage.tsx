/* [v308] 形象换装：传照片 → 校验 → 挑服饰/发型/鞋子 → 出图 → 存进「我的形象」→ 去口播。

   几个刻意的设计取舍：
   1. **校验失败分两种说法**：`checked=false` 是「校验暂时不可用」（别怪照片），
      `ok=false` 才是「这张照片不能用」。混成一句话会让用户反复重拍一张本来没问题的照片。
   2. **半身照直接隐藏「鞋子」**：整张照片里没有脚，换了也看不见，
      留着这一栏只会让用户以为功能坏了。
   3. **不合规不弹窗**：所有提示写在页面上（用户明确讨厌 toast/弹窗）。
   4. **生成按钮旁常显价格**：换装是付费的，点完才发现扣多少会挨骂。
   5. **[v310] 横条 + 预设库两级**：单品到 30 件后一条横排要么拖很远、要么名字全成省略号，
      所以横条只平铺前 8 件兜底「随手点」，要看全量/按风格挑就开「预设库」面板。 */
import {
  Check,
  CircleAlert,
  ImagePlus,
  LayoutGrid,
  Loader2,
  Plus,
  Save,
  Shirt,
  Sparkles,
  Upload,
  Video,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import FigureBoard from '@/components/figure/FigureBoard';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { api } from '@/services/api';
import type { FigureOutfit, FigurePhoto, LookItem } from '@/types';

const MAX_UPLOAD_MB = 10;
const ACCEPT = 'image/jpeg,image/png,image/webp';
const CATEGORIES = ['服饰', '发型', '鞋子'] as const;
type Category = (typeof CATEGORIES)[number];

/* [v310] 预设库的风格筛选。'全部' 是本地概念，不会写库；另两个必须与 style_tag 实际取值一致
   （库里只有 现代 / 古风 两种，不要在界面上编出「职场」「礼服」这类筛不出来的选项）。 */
const LIB_STYLES = ['全部', '现代', '古风'] as const;
type LibStyle = (typeof LIB_STYLES)[number];

/** 横条最多平铺几件，超出的进预设库 —— 再多就要横向拖很远，名字还挤成省略号 */
const STRIP_MAX = 8;

/** 人脸框从 0~1000 归一化坐标转百分比（后端与前端只认这一种刻度，不各写一份） */
function boxStyle(box: number[]): React.CSSProperties | null {
  if (!box || box.length < 4) return null;
  const [x, y, w, h] = box;
  if (w <= 0 || h <= 0) return null;
  return {
    left: `${x / 10}%`,
    top: `${y / 10}%`,
    width: `${w / 10}%`,
    height: `${h / 10}%`,
  };
}

export const DressUpPage: React.FC = () => {
  const navigate = useNavigate();

  const [photo, setPhoto] = useState<FigurePhoto | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [localPreview, setLocalPreview] = useState<string>('');

  const [items, setItems] = useState<LookItem[]>([]);
  const [itemsError, setItemsError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Record<Category, string | null>>({
    服饰: null,
    发型: null,
    鞋子: null,
  });

  const [creditCost, setCreditCost] = useState<number>(0);
  const [history, setHistory] = useState<FigureOutfit[]>([]);

  const [agreed, setAgreed] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [result, setResult] = useState<FigureOutfit | null>(null);

  const [saving, setSaving] = useState(false);
  const [savedName, setSavedName] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);

  /* [v309] 自己加单品：内联展开面板而不是弹窗 —— 用户明确不要浮层式反馈，
     上传完列表当场多一张并自动选中，看得见才算数。 */
  const [adding, setAdding] = useState<Category | null>(null);
  const [addFile, setAddFile] = useState<File | null>(null);
  const [addName, setAddName] = useState('');
  const [addSaving, setAddSaving] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  /* [v310] 预设库：单品涨到 30 件后，横向条拖很远也看不清名字 ——
     给一个可浏览的面板（按风格筛、大图铺开）。仍然内联展开，不弹浮层。 */
  const [libOpen, setLibOpen] = useState<Category | null>(null);
  const [libStyle, setLibStyle] = useState<LibStyle>('全部');

  const fileRef = useRef<HTMLInputElement | null>(null);
  const addFileRef = useRef<HTMLInputElement | null>(null);

  /* 半身照没有脚，鞋子这一栏没有意义 —— 隐藏而不是禁用，禁用会让用户一直找为什么点不动 */
  const shoesVisible = photo?.ok ? photo.framing === 'FULL' : true;

  const loadItems = useCallback(async () => {
    try {
      const r = await api.listLookItems();
      setItems(r.items ?? []);
      setItemsError(null);
    } catch (e) {
      setItemsError(e instanceof Error ? e.message : '单品加载失败');
    }
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const r = await api.listFigureOutfits(20);
      setHistory(r.items ?? []);
      setCreditCost(r.creditCost ?? 0);
    } catch {
      /* 历史与价格拿不到不阻塞主流程 */
    }
  }, []);

  useEffect(() => {
    void loadItems();
    void loadHistory();
  }, [loadItems, loadHistory]);

  const onPickFile = async (f: File | null) => {
    if (!f) return;
    setUploadError(null);
    setResult(null);
    setGenError(null);
    setSaveError(null);
    if (f.size > MAX_UPLOAD_MB * 1024 * 1024) {
      setUploadError(`照片超过 ${MAX_UPLOAD_MB}MB，请压缩后再上传`);
      return;
    }
    setLocalPreview(URL.createObjectURL(f));
    setUploading(true);
    try {
      const r = await api.uploadFigurePhoto(f);
      setPhoto(r);
      /* 换了照片，之前选的鞋可能就不适用了，清掉避免把「上张照片的选择」带过去 */
      if (r.framing !== 'FULL') {
        setPicked((p) => ({ ...p, 鞋子: null }));
      }
    } catch (e) {
      setPhoto(null);
      setUploadError(e instanceof Error ? e.message : '上传失败，请重试');
    } finally {
      setUploading(false);
    }
  };

  const byCategory = useMemo(() => {
    const m: Record<string, LookItem[]> = { 服饰: [], 发型: [], 鞋子: [] };
    for (const it of items) {
      if (!it.enabled) continue;
      (m[it.category] ??= []).push(it);
    }
    return m;
  }, [items]);

  const pickCount =
    (picked.服饰 ? 1 : 0) + (picked.发型 ? 1 : 0) + (picked.鞋子 && shoesVisible ? 1 : 0);

  const canGenerate =
    !!photo?.ok && pickCount > 0 && agreed && !generating;

  const onGenerate = async () => {
    if (!photo || !canGenerate) return;
    setGenerating(true);
    setGenError(null);
    setResult(null);
    setSaveError(null);
    try {
      const r = await api.dressUpFigure({
        baseImageUrl: photo.imageUrl,
        outfitId: picked.服饰,
        hairId: picked.发型,
        shoesId: shoesVisible ? picked.鞋子 : null,
      });
      setResult(r);
      void loadHistory();
    } catch (e) {
      setGenError(e instanceof Error ? e.message : '换装失败，请重试');
    } finally {
      setGenerating(false);
    }
  };

  const onSave = async () => {
    if (!result) return;
    setSaving(true);
    setSaveError(null);
    try {
      const p = await api.saveFigureOutfit(result.id, savedName.trim() || undefined);
      setResult({ ...result, portraitId: p.id });
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : '保存失败，请重试');
    } finally {
      setSaving(false);
    }
  };

  /* ---------------- [v309] 自己加单品 / 删自己的单品 ---------------- */

  const closeAdd = () => {
    setAdding(null);
    setAddFile(null);
    setAddName('');
    setAddError(null);
  };

  const onAddItem = async (cat: Category) => {
    if (!addFile) return;
    setAddSaving(true);
    setAddError(null);
    try {
      const it = await api.uploadLookItem(addFile, {
        category: cat,
        name: addName.trim() || undefined,
      });
      await loadItems();
      /* 传完直接选中：用户加这件就是为了穿它，不该让他再点一次 */
      setPicked((p) => ({ ...p, [cat]: it.id }));
      closeAdd();
    } catch (e) {
      setAddError(e instanceof Error ? e.message : '上传失败，请重试');
    } finally {
      setAddSaving(false);
    }
  };

  const onDeleteItem = async (it: LookItem) => {
    setItemsError(null);
    try {
      await api.deleteLookItem(it.id);
      /* 删掉的正好是已选中的 → 一并清掉，否则「已选 1 件」里挂着一个不存在的 id，
         点开始换装会报「单品不存在」，看着像功能坏了 */
      setPicked((p) => (p[it.category as Category] === it.id
        ? { ...p, [it.category as Category]: null }
        : p));
      await loadItems();
    } catch (e) {
      /* 删除按钮在折叠面板外，错误只能挂在卡片顶部那行，别塞进面板里（面板可能没展开） */
      setItemsError(e instanceof Error ? e.message : '删除失败，请重试');
    }
  };

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-medium text-base">形象换装</h1>
          <p className="mt-1 text-muted-foreground text-xs">
            传一张自己的照片，换上喜欢的服饰、发型和鞋，存进「我的形象」就能直接去口播
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => navigate('/portraits')}
          data-testid="figure-back-portraits"
        >
          我的形象
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
        {/* ================= 左：照片 ================= */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">1. 上传照片</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <input
              ref={fileRef}
              type="file"
              accept={ACCEPT}
              className="hidden"
              data-testid="figure-upload-input"
              onChange={(e) => {
                void onPickFile(e.target.files?.[0] ?? null);
                e.target.value = '';
              }}
            />

            {!photo && !uploading && (
              <button
                type="button"
                data-testid="figure-upload-drop"
                onClick={() => fileRef.current?.click()}
                className="flex w-full flex-col items-center justify-center gap-2 rounded-md border border-dashed py-12 text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
              >
                <ImagePlus className="h-6 w-6" />
                <span className="text-xs">点这里选一张照片</span>
                <span className="text-[11px]">正脸、清晰，全身照还能换鞋</span>
              </button>
            )}

            {(photo || uploading) && (
              <div className="relative overflow-hidden rounded-md border bg-muted/30">
                <img
                  src={photo?.imageUrl || localPreview}
                  alt="已上传照片"
                  className="block w-full"
                  data-testid="figure-photo-img"
                />
                {/* 人脸框：按百分比定位，任何尺寸都不会错位 */}
                {photo?.checked && photo.ok && boxStyle(photo.box) && (
                  <div
                    data-testid="figure-face-box"
                    className="pointer-events-none absolute rounded-[3px] border-2 border-primary border-dashed"
                    style={boxStyle(photo.box) ?? undefined}
                  >
                    <span className="absolute -top-5 left-0 rounded bg-primary px-1.5 py-0.5 text-[11px] text-primary-foreground">
                      人脸已锁定
                    </span>
                  </div>
                )}
                {uploading && (
                  <div className="absolute inset-0 flex items-center justify-center bg-background/70">
                    <Loader2 className="h-5 w-5 animate-spin text-primary" />
                  </div>
                )}
              </div>
            )}

            {photo && !uploading && (
              <div className="space-y-1.5" data-testid="figure-check">
                {photo.checked && photo.ok && (
                  <>
                    <p className="flex items-center gap-1.5 text-xs">
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      照片可以用，换装时不会改动五官
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      构图：
                      {photo.framing === 'FULL'
                        ? '全身，可以换鞋'
                        : '半身，只能换服饰和发型'}
                    </p>
                  </>
                )}
                {/* 校验没跑成功 ≠ 照片有问题，必须分开说 */}
                {!photo.checked && (
                  <p className="flex items-start gap-1.5 text-xs text-amber-600">
                    <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {photo.reason || '照片校验暂时不可用，请稍后重试'}
                  </p>
                )}
                {photo.checked && !photo.ok && (
                  <p className="flex items-start gap-1.5 text-xs text-destructive">
                    <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {photo.reason || '这张照片不能用于换装'}
                  </p>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-1"
                  onClick={() => fileRef.current?.click()}
                  data-testid="figure-reupload"
                >
                  换一张
                </Button>
              </div>
            )}

            {uploadError && (
              <p className="text-xs text-destructive" data-testid="figure-upload-error">
                {uploadError}
              </p>
            )}
          </CardContent>
        </Card>

        {/* ================= 右：选择 + 出图 ================= */}
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center justify-between text-sm">
                <span>2. 挑要换的</span>
                <span className="font-normal text-muted-foreground text-xs" data-testid="figure-pick-count">
                  已选 {pickCount} 件
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {itemsError && <p className="text-xs text-destructive">{itemsError}</p>}
              {!itemsError && items.length === 0 && (
                <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
                  <Shirt className="h-3.5 w-3.5" />
                  单品库还是空的，请让管理员先在后台上架（后台 → 形象换装单品库）
                </p>
              )}

              {CATEGORIES.filter((c) => c !== '鞋子' || shoesVisible).map((cat) => {
                const all = byCategory[cat] ?? [];
                /* 横条只平铺前 STRIP_MAX 件；已选中的那件即使排在后面也要露出来，
                   否则「已选 1 件」却看不见选的是哪件 */
                const strip =
                  all.length <= STRIP_MAX
                    ? all
                    : [...all.slice(0, STRIP_MAX), ...all.slice(STRIP_MAX).filter((x) => x.id === picked[cat])];
                const libList =
                  libStyle === '全部' ? all : all.filter((it) => (it.styleTag || '') === libStyle);
                return (
                  <div key={cat} className="space-y-2">
                    <div className="flex items-center gap-2">
                      <Label className="text-xs">{cat}</Label>
                      {picked[cat] && (
                        <button
                          type="button"
                          className="text-[11px] text-muted-foreground underline"
                          onClick={() => setPicked((p) => ({ ...p, [cat]: null }))}
                        >
                          取消选择
                        </button>
                      )}
                      <div className="ml-auto flex items-center gap-3">
                        {/* [v310] 预设库：点开是可浏览、可按风格筛的面板 */}
                        <button
                          type="button"
                          data-testid={`look-lib-${cat}`}
                          className={`flex items-center gap-0.5 text-[11px] transition-colors ${
                            libOpen === cat
                              ? 'text-primary'
                              : 'text-muted-foreground hover:text-foreground'
                          }`}
                          onClick={() => {
                            if (libOpen === cat) {
                              setLibOpen(null);
                              return;
                            }
                            /* 两个面板同时展开会把下面的按钮顶出屏幕，开一个就收另一个 */
                            closeAdd();
                            setLibOpen(cat);
                            setLibStyle('全部');
                          }}
                        >
                          <LayoutGrid className="h-3 w-3" />
                          预设库 {all.length}
                        </button>
                        {/* [v309] 自己加一件：内联展开，不弹浮层 */}
                        <button
                          type="button"
                          data-testid={`look-add-${cat}`}
                          className="flex items-center gap-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                          onClick={() => {
                            if (adding === cat) {
                              closeAdd();
                            } else {
                              setLibOpen(null);
                              setAdding(cat);
                              setAddFile(null);
                              setAddName('');
                              setAddError(null);
                            }
                          }}
                        >
                          <Plus className="h-3 w-3" />
                          添加
                        </button>
                      </div>
                    </div>
                    {all.length === 0 ? (
                      <p className="text-[11px] text-muted-foreground">暂无{cat}，可跳过</p>
                    ) : (
                      <div className="flex gap-2 overflow-x-auto pb-1">
                        {strip.map((it) => {
                          const on = picked[cat] === it.id;
                          return (
                            /* 外层用 div 而不是 button：删除按钮要贴在卡片角上，
                               button 里再嵌 button 是非法结构（浏览器会拆开，React 会报嵌套告警） */
                            <div key={it.id} className="relative w-20 shrink-0">
                              <button
                                type="button"
                                data-testid={`look-item-${cat}-${it.id}`}
                                data-selected={on ? '1' : '0'}
                                onClick={() =>
                                  setPicked((p) => ({ ...p, [cat]: on ? null : it.id }))
                                }
                                className={`w-full overflow-hidden rounded-md border text-left transition-colors ${
                                  on ? 'border-primary ring-1 ring-primary' : 'hover:border-primary/50'
                                }`}
                              >
                                <div className="aspect-square bg-[repeating-conic-gradient(#0001_0_25%,transparent_0_50%)] bg-[length:12px_12px]">
                                  <img
                                    src={it.imageUrl}
                                    alt={it.name}
                                    className="h-full w-full object-contain"
                                  />
                                </div>
                                <div className="truncate px-1 py-0.5 text-[11px]">{it.name}</div>
                              </button>
                              {/* 只有自己上传的能删；运营预置是公共资产，后端也会拦 */}
                              {!it.platform && (
                                <button
                                  type="button"
                                  title="删除这件"
                                  data-testid={`look-item-del-${it.id}`}
                                  onClick={() => void onDeleteItem(it)}
                                  className="absolute top-0.5 right-0.5 grid h-4 w-4 place-items-center rounded-full bg-background/90 text-muted-foreground shadow-sm ring-1 ring-border transition-colors hover:text-destructive"
                                >
                                  <X className="h-2.5 w-2.5" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                        {/* 尾巴上这一格是「还有更多」的唯一提示，点它落到预设库 */}
                        {all.length > STRIP_MAX && (
                          <button
                            type="button"
                            data-testid={`look-more-${cat}`}
                            onClick={() => {
                              setLibOpen(cat);
                              setLibStyle('全部');
                            }}
                            className="grid w-20 shrink-0 place-items-center rounded-md border border-dashed text-[11px] text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
                          >
                            <span className="text-center leading-tight">
                              全部
                              <br />
                              {all.length} 件
                            </span>
                          </button>
                        )}
                      </div>
                    )}

                    {/* ===== [v310] 预设库面板 ===== */}
                    {libOpen === cat && (
                      <div
                        className="space-y-2 rounded-md border bg-muted/20 p-2"
                        data-testid={`look-lib-panel-${cat}`}
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          {LIB_STYLES.map((s) => (
                            <button
                              key={s}
                              type="button"
                              data-testid={`look-lib-style-${cat}-${s}`}
                              data-active={libStyle === s ? '1' : '0'}
                              onClick={() => setLibStyle(s)}
                              className={`rounded-full border px-2 py-0.5 text-[11px] transition-colors ${
                                libStyle === s
                                  ? 'border-primary bg-primary text-primary-foreground'
                                  : 'text-muted-foreground hover:border-primary/50 hover:text-foreground'
                              }`}
                            >
                              {s}
                            </button>
                          ))}
                          <span className="ml-auto text-[11px] text-muted-foreground">
                            {libList.length} 件
                          </span>
                          <button
                            type="button"
                            data-testid={`look-lib-close-${cat}`}
                            className="text-[11px] text-muted-foreground underline"
                            onClick={() => setLibOpen(null)}
                          >
                            收起
                          </button>
                        </div>

                        {libList.length === 0 ? (
                          <p className="py-3 text-center text-[11px] text-muted-foreground">
                            这个风格下还没有{cat}，换个风格看看
                          </p>
                        ) : (
                          <div className="grid max-h-[268px] grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-4 md:grid-cols-6">
                            {libList.map((it) => {
                              const on = picked[cat] === it.id;
                              return (
                                <div key={it.id} className="relative">
                                  <button
                                    type="button"
                                    /* 与横条不同前缀：同一件可能同时出现在两处，
                                       重名会让按 testid 定位的用例命中两个元素 */
                                    data-testid={`look-lib-item-${cat}-${it.id}`}
                                    data-selected={on ? '1' : '0'}
                                    onClick={() =>
                                      setPicked((p) => ({ ...p, [cat]: on ? null : it.id }))
                                    }
                                    className={`w-full overflow-hidden rounded-md border bg-background text-left transition-colors ${
                                      on
                                        ? 'border-primary ring-1 ring-primary'
                                        : 'hover:border-primary/50'
                                    }`}
                                  >
                                    <div className="aspect-square bg-[repeating-conic-gradient(#0001_0_25%,transparent_0_50%)] bg-[length:12px_12px]">
                                      <img
                                        src={it.imageUrl}
                                        alt={it.name}
                                        className="h-full w-full object-contain"
                                      />
                                    </div>
                                    <div className="truncate px-1 py-0.5 text-[11px]" title={it.name}>
                                      {it.name}
                                    </div>
                                  </button>
                                  {on && (
                                    <span className="pointer-events-none absolute top-0.5 left-0.5 grid h-4 w-4 place-items-center rounded-full bg-primary text-primary-foreground">
                                      <Check className="h-2.5 w-2.5" />
                                    </span>
                                  )}
                                  {/* 横条只铺前 8 件，自己传的第 9 件就在横条里够不着 —— 库内也要能删 */}
                                  {!it.platform && (
                                    <button
                                      type="button"
                                      title="删除这件"
                                      data-testid={`look-lib-del-${it.id}`}
                                      onClick={() => void onDeleteItem(it)}
                                      className="absolute top-0.5 right-0.5 grid h-4 w-4 place-items-center rounded-full bg-background/90 text-muted-foreground shadow-sm ring-1 ring-border transition-colors hover:text-destructive"
                                    >
                                      <X className="h-2.5 w-2.5" />
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {adding === cat && (
                      <div
                        className="space-y-2 rounded-md border border-dashed p-2"
                        data-testid={`look-add-panel-${cat}`}
                      >
                        <input
                          ref={addFileRef}
                          type="file"
                          accept={ACCEPT}
                          className="hidden"
                          data-testid="look-add-input"
                          onChange={(e) => {
                            setAddFile(e.target.files?.[0] ?? null);
                            setAddError(null);
                            e.target.value = '';
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => addFileRef.current?.click()}
                          className="flex w-full items-center justify-center gap-1.5 rounded border border-dashed py-2.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
                          data-testid="look-add-pick"
                        >
                          {addFile ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                              <span className="max-w-[180px] truncate">{addFile.name}</span>
                            </>
                          ) : (
                            <>
                              <Upload className="h-3.5 w-3.5" />
                              选一张{cat}图
                            </>
                          )}
                        </button>
                        <div className="flex items-center gap-2">
                          <Input
                            value={addName}
                            onChange={(e) => setAddName(e.target.value)}
                            placeholder={`${cat}叫法（可留空）`}
                            className="h-7 flex-1 text-xs"
                            data-testid="look-add-name"
                          />
                          <Button
                            size="sm"
                            className="h-7"
                            disabled={!addFile || addSaving}
                            onClick={() => void onAddItem(cat)}
                            data-testid="look-add-save"
                          >
                            {addSaving ? (
                              <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Plus className="mr-1 h-3.5 w-3.5" />
                            )}
                            加入
                          </Button>
                          <button
                            type="button"
                            className="text-[11px] text-muted-foreground underline"
                            onClick={closeAdd}
                          >
                            取消
                          </button>
                        </div>
                        {addError && (
                          <p className="text-xs text-destructive" data-testid="look-add-error">
                            {addError}
                          </p>
                        )}
                        <p className="text-[11px] leading-relaxed text-muted-foreground">
                          上传不花积分。图片最好是单品平铺图（白底或透明底、只有这一件），
                          带场景背景的照片换上去会像贴上去的。
                        </p>
                      </div>
                    )}
                  </div>
                );
              })}

              <Separator />

              <div className="flex items-start gap-2">
                <Checkbox
                  id="figure-agree"
                  data-testid="figure-agree"
                  checked={agreed}
                  onCheckedChange={(v) => setAgreed(v === true)}
                />
                <Label htmlFor="figure-agree" className="font-normal text-[11px] leading-relaxed">
                  我确认照片是我本人，或已获得该肖像的使用授权
                </Label>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <Button
                  onClick={() => void onGenerate()}
                  disabled={!canGenerate}
                  data-testid="figure-generate"
                >
                  {generating ? (
                    <>
                      <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      正在换装，约 30 秒
                    </>
                  ) : (
                    <>
                      <Sparkles className="mr-1.5 h-4 w-4" />
                      开始换装
                    </>
                  )}
                </Button>
                {creditCost > 0 && (
                  <span className="text-muted-foreground text-xs">
                    本次消耗 {creditCost} 积分
                  </span>
                )}
                {!agreed && (
                  <span className="text-[11px] text-muted-foreground">
                    需先勾选肖像授权
                  </span>
                )}
              </div>

              {genError && (
                <p className="text-xs text-destructive" data-testid="figure-gen-error">
                  {genError}
                </p>
              )}
            </CardContent>
          </Card>

          {/* ================= 结果 ================= */}
          {result && result.resultUrl && (
            <Card data-testid="figure-result">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">3. 结果</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <p className="mb-1 text-[11px] text-muted-foreground">原照片</p>
                    <img
                      src={result.baseImageUrl}
                      alt="原照片"
                      className="w-full rounded-md border"
                    />
                  </div>
                  <div>
                    <p className="mb-1 text-[11px] text-muted-foreground">
                      换装效果（可拖动转一圈）
                    </p>
                    <FigureBoard src={result.resultUrl} className="rounded-md border" />
                  </div>
                </div>

                {result.portraitId ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="secondary" className="text-[11px]">
                      <Check className="mr-1 h-3 w-3" />
                      已存进「我的形象」
                    </Badge>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        /* 🔴 目标必须是 `/`：项目列表页挂在 `/`，写 `/dashboard` 会命中通配兜底
                           把 query 整条丢掉 —— 点了不报错也不弹窗（v296 踩过一次） */
                        navigate(`/?dhPortrait=${result.portraitId}`)
                      }
                      data-testid="figure-to-narration"
                    >
                      <Video className="mr-1.5 h-4 w-4" />
                      去口播
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-[160px] flex-1">
                      <Label className="text-[11px]">形象名（可留空）</Label>
                      <Input
                        value={savedName}
                        onChange={(e) => setSavedName(e.target.value)}
                        placeholder="不给名字就按时间自动起"
                        className="h-8 text-xs"
                        data-testid="figure-save-name"
                      />
                    </div>
                    <Button
                      size="sm"
                      onClick={() => void onSave()}
                      disabled={saving}
                      data-testid="figure-save"
                    >
                      {saving ? (
                        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      ) : (
                        <Save className="mr-1.5 h-4 w-4" />
                      )}
                      保存到我的形象
                    </Button>
                  </div>
                )}
                {saveError && (
                  <p className="text-xs text-destructive" data-testid="figure-save-error">
                    {saveError}
                  </p>
                )}
                <p className="text-[11px] text-muted-foreground">
                  不满意可以直接改上面的选择再点一次「开始换装」，每次生成都会单独计费
                </p>
              </CardContent>
            </Card>
          )}

          {/* 历史：让用户看得出「之前换过的还在」，不用重新上传 */}
          {history.length > 0 && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">最近的换装</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {history
                    .filter((h) => h.resultUrl)
                    .slice(0, 20)
                    .map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        className="w-16 shrink-0 overflow-hidden rounded-md border hover:border-primary/60"
                        onClick={() => {
                          setResult(h);
                          setSavedName('');
                          setSaveError(null);
                        }}
                        data-testid={`figure-history-${h.id}`}
                      >
                        <img src={h.resultUrl ?? ''} alt="历史换装" className="aspect-square object-cover" />
                      </button>
                    ))}
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
};

export default DressUpPage;
