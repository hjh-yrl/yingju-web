/* [v78] admin 系统风格库管理：上传/生成/编辑/删除系统预设风格封面
   [v280] 按分类细化：全部 / 真人 / 3D / 2D 四个筛选 Tab + 名称搜索，新增/编辑时可指定分类 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, Loader2, Palette, Pencil, Plus, RefreshCw, Search, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { api } from '@/services/api';
import { cn } from '@/lib/utils';
import { STYLE_CATEGORIES, type VisualStyle } from '@/types';

interface StyleForm {
  name: string;
  definition: string;
  imageUrl: string;
  /* [v280] 分类：'' = 未分类（只出现在「全部」里） */
  styleCategory: string;
}

const EMPTY_FORM: StyleForm = { name: '', definition: '', imageUrl: '', styleCategory: '' };

/** 分类筛选值：'全部' 是伪分类，其余直接对应 styleCategory */
type CategoryTab = '全部' | (typeof STYLE_CATEGORIES)[number];
const CATEGORY_TABS: CategoryTab[] = ['全部', ...STYLE_CATEGORIES];

export const StyleLibraryPage: React.FC = () => {
  const [styles, setStyles] = useState<VisualStyle[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [genId, setGenId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<VisualStyle | null>(null);
  const [form, setForm] = useState<StyleForm>(EMPTY_FORM);
  const [deleteTarget, setDeleteTarget] = useState<VisualStyle | null>(null);
  /* [v280] 分类筛选 + 搜索：都在前端做 —— 系统风格是运营维护的少量数据（几十条量级），
     走接口过滤反而要多一次往返，且切换 Tab 时数量会闪一下。 */
  const [catTab, setCatTab] = useState<CategoryTab>('全部');
  const [keyword, setKeyword] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const catCount = useMemo(() => {
    const m: Record<string, number> = { 全部: styles.length };
    for (const c of STYLE_CATEGORIES) m[c] = 0;
    for (const s of styles) {
      const c = s.styleCategory ?? '';
      if (c) m[c] = (m[c] ?? 0) + 1;
    }
    return m;
  }, [styles]);

  const visible = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return styles.filter((s) => {
      if (catTab !== '全部' && (s.styleCategory ?? '') !== catTab) return false;
      if (!kw) return true;
      return s.name.toLowerCase().includes(kw) || (s.definition ?? '').toLowerCase().includes(kw);
    });
  }, [styles, catTab, keyword]);

  const load = useCallback(async () => {
    try {
      const res = await api.adminListVisualStyles();
      setStyles(res.styles ?? []);
    } catch (e) {
      toast.error('加载失败' + '：' + (e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setDialogOpen(true);
  };

  const openEdit = (s: VisualStyle) => {
    setEditing(s);
    setForm({
      name: s.name,
      definition: s.definition ?? '',
      imageUrl: s.imageUrl ?? '',
      styleCategory: s.styleCategory ?? '',
    });
    setDialogOpen(true);
  };

  const save = async () => {
    if (!form.name.trim()) {
      toast.error('请填写风格名称');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await api.adminUpdateVisualStyle(editing.id, {
          name: form.name.trim(),
          definition: form.definition.trim(),
          imageUrl: form.imageUrl,
          sortNo: editing.sortNo,
          styleCategory: form.styleCategory,
        });
        toast.success(`「${form.name.trim()}」更新成功`);
      } else {
        await api.adminCreateVisualStyle({
          name: form.name.trim(),
          definition: form.definition.trim(),
          imageUrl: form.imageUrl,
          styleCategory: form.styleCategory,
        });
        toast.success(`「${form.name.trim()}」已加入系统风格库`);
      }
      setDialogOpen(false);
      await load();
    } catch (e) {
      toast.error('保存失败' + '：' + (e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const generate = async (s: VisualStyle) => {
    setGenId(s.id);
    try {
      const res = await api.adminGenerateStyleImage(s.id);
      if (res.ok) {
        toast.success(`「${s.name}」封面图已更新`);
        await load();
      } else {
        toast.error('生成失败' + '：' + (res.reason ?? '未知错误'));
      }
    } catch (e) {
      toast.error('生成失败' + '：' + (e as Error).message);
    } finally {
      setGenId(null);
    }
  };

  const remove = async () => {
    if (!deleteTarget) return;
    try {
      await api.adminDeleteVisualStyle(deleteTarget.id);
      toast.success(`「${deleteTarget.name}」已移除`);
      setDeleteTarget(null);
      await load();
    } catch (e) {
      toast.error('删除失败' + '：' + (e as Error).message);
    }
  };

  const pickFile = () => fileRef.current?.click();

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      const res = await api.adminUploadImage(f);
      setForm((prev) => ({ ...prev, imageUrl: res.url }));
      toast.success('上传成功' + '：' + '封面图已上传，保存后生效' );
    } catch (e) {
      toast.error('上传失败' + '：' + (e as Error).message);
    }
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <Palette className="h-5 w-5 text-primary" />
          <h2 className="text-lg font-bold">系统风格库</h2>
        </div>
        <p className="text-sm text-muted-foreground hidden md:block">
          管理用户可选「视觉风格」的系统预设：上传或 AI 生成封面图、编辑风格定义（确认风格后拼进资产生成提示词）
        </p>
        <div className="ml-auto">
          <Button onClick={openCreate} data-testid="style-add">
            <Plus className="h-4 w-4 mr-1" /> 新增风格
          </Button>
        </div>
      </div>

      {/* [v280] 分类筛选 + 搜索：与用户端「视觉风格」面板的 Tab 口径一致（全部/真人/3D/2D），
          运营在这里按分类巡检封面，用户在面板里按分类挑风格，两边看到的是同一套分类。 */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-border bg-muted/40 p-1" data-testid="style-cat-tabs">
          {CATEGORY_TABS.map((c) => (
            <button
              key={c}
              type="button"
              data-testid={`style-cat-${c}`}
              onClick={() => setCatTab(c)}
              className={cn(
                'rounded-md px-3 py-1 text-sm transition-colors',
                catTab === c
                  ? 'bg-background font-semibold text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {c} <span className="ml-0.5 text-xs text-muted-foreground">{catCount[c] ?? 0}</span>
            </button>
          ))}
        </div>
        <div className="relative ml-auto w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索风格名称 / 定义"
            className="h-9 pl-8"
            data-testid="style-search"
          />
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin mr-2" /> 加载中…
        </div>
      ) : styles.length === 0 ? (
        <div className="rounded-xl border border-dashed p-16 text-center text-muted-foreground">
          暂无系统风格，点击右上角「新增风格」开始创建
        </div>
      ) : visible.length === 0 ? (
        /* [v280] 区分「一条都没有」和「筛选后没有」：原来只有前者，筛空后界面会变成一片空白，
           用户会以为风格被删了 */
        <div className="rounded-xl border border-dashed p-16 text-center text-muted-foreground" data-testid="style-filter-empty">
          {catTab === '全部' ? '没有匹配的风格' : `「${catTab}」分类下暂无风格`}
          {keyword.trim() ? `（关键词：${keyword.trim()}）` : ''}
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
          {visible.map((s) => (
            <Card key={s.id} className="overflow-hidden" data-testid={`style-card-${s.id}`}>
              <div className="relative aspect-[9/16] bg-muted flex items-center justify-center">
                {s.imageUrl ? (
                  <img src={s.imageUrl} alt={s.name} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex flex-col items-center gap-1 text-muted-foreground">
                    <Palette className="h-8 w-8" />
                    <span className="text-xs">暂无封面</span>
                  </div>
                )}
                <div className="absolute right-2 top-2 flex flex-col gap-1">
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2 text-[11px]"
                    onClick={() => void generate(s)}
                    disabled={genId === s.id}
                    data-testid={`style-gen-${s.id}`}
                  >
                    {genId === s.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                    <span className="ml-1">生成封面</span>
                  </Button>
                </div>
              </div>
              <CardContent className="p-3">
                <div className="flex items-center gap-2">
                  <span className="font-semibold truncate flex-1">{s.name}</span>
                  {/* [v280] 分类角标：一屏看过去就知道哪个还没归类 / 归错了 */}
                  <span
                    className={cn(
                      'shrink-0 rounded px-1.5 py-[1px] text-[10px]',
                      s.styleCategory ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground',
                    )}
                    data-testid={`style-cat-badge-${s.id}`}
                  >
                    {s.styleCategory || '未分类'}
                  </span>
                  <span className="text-[10px] text-muted-foreground shrink-0">#{s.sortNo ?? 0}</span>
                </div>
                <p className="mt-1 text-xs text-muted-foreground line-clamp-2 min-h-[2rem]">
                  {s.definition || '（未填写风格定义）'}
                </p>
                <div className="mt-2 flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1"
                    onClick={() => openEdit(s)}
                    data-testid={`style-edit-${s.id}`}
                  >
                    <Pencil className="h-3.5 w-3.5 mr-1" /> 编辑
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1 text-destructive"
                    onClick={() => setDeleteTarget(s)}
                    data-testid={`style-delete-${s.id}`}
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-1" /> 删除
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent data-testid="style-dialog">
          <DialogHeader>
            <DialogTitle>{editing ? `编辑风格「${editing.name}」` : '新增系统风格'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>风格名称 *</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="如：仿真人 / 2D 动画"
                data-testid="style-name-input"
              />
            </div>
            <div className="space-y-1.5">
              <Label>风格分类</Label>
              {/* [v280] 必选其一或显式选「未分类」：留空会让风格只出现在「全部」里，
                  用户在「3D」Tab 下永远找不到它 */}
              <Select
                value={form.styleCategory || '__none__'}
                onValueChange={(v) => setForm((p) => ({ ...p, styleCategory: v === '__none__' ? '' : v }))}
              >
                <SelectTrigger data-testid="style-category-select">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STYLE_CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                  <SelectItem value="__none__">未分类</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>风格定义</Label>
              <Textarea
                value={form.definition}
                onChange={(e) => setForm((p) => ({ ...p, definition: e.target.value }))}
                placeholder="确认风格后拼进资产生成提示词的画面风格描述"
                rows={3}
                data-testid="style-definition-input"
              />
            </div>
            <div className="space-y-1.5">
              <Label>封面图</Label>
              <div className="flex items-center gap-2">
                <Input
                  value={form.imageUrl}
                  onChange={(e) => setForm((p) => ({ ...p, imageUrl: e.target.value }))}
                  placeholder="图片 URL（可上传或 AI 生成后自动回填）"
                  data-testid="style-image-url-input"
                />
                <Button variant="outline" size="icon" onClick={pickFile} title="上传图片" data-testid="style-upload-btn">
                  <Upload className="h-4 w-4" />
                </Button>
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => setForm((p) => ({ ...p, imageUrl: '' }))}
                  title="清空"
                  disabled={!form.imageUrl}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void onFile(e.target.files?.[0])}
              />
              {form.imageUrl && (
                <img src={form.imageUrl} alt="封面预览" className="mt-2 h-36 rounded-md object-cover" />
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)} disabled={saving}>
              取消
            </Button>
            <Button onClick={() => void save()} disabled={saving} data-testid="style-save">
              {saving && <Loader2 className="h-4 w-4 animate-spin mr-1" />} 保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent data-testid="style-confirm-delete">
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除系统风格？</AlertDialogTitle>
            <AlertDialogDescription>
              「{deleteTarget?.name}」删除后所有用户将不可再选；若已有项目选中该风格，会自动清除其选择。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()} data-testid="style-confirm-delete-ok">
              <ImagePlus className="h-4 w-4 mr-1 hidden" /> 确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
