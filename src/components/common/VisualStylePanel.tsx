/* [v77] 视觉风格模块（顶栏入口）
   - 面板：标题「视觉风格」+ 分类 Tab（全部 / 真人 / 3D / 2D / 自定义）+ 搜索 + 风格卡片网格（选中高亮）
   - 用户栏：暂无时显示提示 + 虚线「+」卡片 → 打开「添加视觉风格」3 步向导
     （① 风格名称* → ② 风格定义 → ③ 风格图片（可选））
   - 风格选择**按项目各存一份**（「个人资产库」= 未挂项目的那份）；
     确认后资产生成时由后端把该风格的「风格定义」追加进提示词。
   配色跟随全站设计系统（浅色 + 主色 #6366F1），不照搬参考图的深色棕橙。

   [v280] 分类细化：原来是「系统 / 用户」两栏，用户想看「3D 的风格」只能一格格翻。
   现在合并成一个列表（scope=all 一次取回），按「真人 / 3D / 2D」分类筛，
   「自定义」= 我自己建的风格（不论分类）。删除权限仍只看 scope === 'user'。 */

import { Check, Loader2, Palette, Plus, Search, Trash2, X } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/services/api';
import type { Project, VisualStyle } from '@/types';
import { STYLE_CATEGORIES } from '@/types';
import { cn } from '@/lib/utils';

/** 个人资产库（未挂项目）在项目选择器里的哨兵值 */
const PERSONAL = '__personal__';

/** [v280] 面板分类 Tab：全部 / 真人 / 3D / 2D / 自定义（自定义 = 我自建的，不看分类） */
type StyleTab = 'all' | '真人' | '3D' | '2D' | 'user';
const STYLE_TABS: { key: StyleTab; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: '真人', label: '真人' },
  { key: '3D', label: '3D' },
  { key: '2D', label: '2D' },
  { key: 'user', label: '自定义' },
];

/** 某个风格是否落在当前 Tab 里 */
function matchesTab(s: VisualStyle, tab: StyleTab): boolean {
  if (tab === 'all') return true;
  if (tab === 'user') return s.scope === 'user';
  return (s.styleCategory ?? '') === tab;
}

/** 风格卡片：图 + 左上角名称 + 选中勾选；用户风格可删 */
const StyleCard: React.FC<{ style: VisualStyle; selected: boolean; onPick: () => void; onDelete?: () => void }> = ({
  style,
  selected,
  onPick,
  onDelete,
}) => (
  <div className="group relative">
    <button
      type="button"
      data-testid={`style-card-${style.id}`}
      onClick={onPick}
      title={style.definition || '（未填写风格定义）'}
      className={cn(
        /* [v180] 与后台系统风格库封面比例对齐：竖版更接近后台展示形态 */
        'relative block aspect-[9/16] w-full overflow-hidden rounded-lg border-2 transition-all',
        selected ? 'border-primary shadow-card' : 'border-transparent hover:border-primary/40',
      )}
    >
      {style.imageUrl ? (
        <img src={style.imageUrl} alt={style.name} className="h-full w-full object-cover" />
      ) : (
        <span className="flex h-full w-full items-center justify-center bg-gradient-to-br from-primary/15 via-muted to-primary/5">
          <Palette className="h-5 w-5 text-primary/50" />
        </span>
      )}
      <span className="absolute left-1 top-1 max-w-[calc(100%-0.5rem)] truncate rounded bg-black/55 px-1.5 py-[2px] text-[11px] font-medium leading-tight text-white">
        {style.name}
      </span>
      {selected ? (
        <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Check className="h-2.5 w-2.5" />
        </span>
      ) : null}
    </button>
    {onDelete ? (
      <button
        type="button"
        aria-label={`删除风格 ${style.name}`}
        title="删除该风格"
        onClick={onDelete}
        className="absolute bottom-1 right-1 hidden h-5 w-5 items-center justify-center rounded bg-black/55 text-white hover:bg-destructive group-hover:flex"
      >
        <Trash2 className="h-3 w-3" />
      </button>
    ) : null}
  </div>
);

/** 「添加视觉风格」3 步向导 */
const VisualStyleWizard: React.FC<{ open: boolean; onOpenChange: (v: boolean) => void; projectId: string; onCreated: () => void }> = ({
  open,
  onOpenChange,
  projectId,
  onCreated,
}) => {
  const [step, setStep] = useState(1);
  const [name, setName] = useState('');
  const [definition, setDefinition] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  /* [v280] 自建风格也能归类：用户做的本来就是 3D 风格时，直接归到 3D 才不会在「3D」里找不到 */
  const [category, setCategory] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setStep(1);
      setName('');
      setDefinition('');
      setImageUrl('');
      setCategory('');
    }
  }, [open]);

  const upload = async (f: File) => {
    setUploading(true);
    try {
      const r = await api.uploadRefImage(projectId === PERSONAL ? '' : projectId, f);
      setImageUrl(r.url);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '图片上传失败');
    }
    setUploading(false);
  };

  const submit = async () => {
    setSaving(true);
    try {
      await api.createVisualStyle({ name: name.trim(), definition: definition.trim(), imageUrl, styleCategory: category });
      toast.success(`已添加风格「${name.trim()}」`);
      onCreated();
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '添加失败');
    }
    setSaving(false);
  };

  const steps = ['风格名称', '风格定义', '风格图片'];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md" data-testid="style-wizard">
        <DialogHeader>
          <DialogTitle>添加视觉风格</DialogTitle>
          <DialogDescription className="sr-only">三步：填写名称、定义与图片</DialogDescription>
        </DialogHeader>

        {/* 步骤条：1 → 2 → 3 */}
        <div className="flex items-center gap-2 py-1">
          {[1, 2, 3].map((n, i) => (
            <React.Fragment key={n}>
              {i > 0 ? <span className={cn('h-px flex-1', step > n - 1 ? 'bg-primary' : 'bg-border')} /> : null}
              <span
                className={cn(
                  'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-medium',
                  step > n ? 'border-primary bg-primary text-primary-foreground' : step === n ? 'border-primary text-primary' : 'border-border text-muted-foreground',
                )}
              >
                {step > n ? <Check className="h-3 w-3" /> : n}
              </span>
            </React.Fragment>
          ))}
        </div>

        {step === 1 ? (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-foreground">风格名称 *</p>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="输入风格名称" maxLength={40} data-testid="style-name-input" />
            </div>
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-foreground">风格分类</p>
              <Select value={category || '__none__'} onValueChange={(v) => setCategory(v === '__none__' ? '' : v)}>
                <SelectTrigger className="h-8" data-testid="style-category-select">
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
          </div>
        ) : null}

        {step === 2 ? (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-foreground">风格定义</p>
            <Textarea
              rows={5}
              value={definition}
              onChange={(e) => setDefinition(e.target.value)}
              placeholder="可为空；不填表示不强限定画面风格，便于自由发挥"
              data-testid="style-definition-input"
            />
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-2">
            <p className="text-xs font-medium text-foreground">风格图片（可选）</p>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload(f);
                e.target.value = '';
              }}
            />
            <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
              {uploading ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
              选择图片
            </Button>
            <p className="text-xs text-muted-foreground" data-testid="style-image-state">
              {imageUrl ? '已选择图片' : '未选择图片'}
            </p>
            {imageUrl ? <img src={imageUrl} alt="风格图片" className="h-24 w-20 rounded-md border object-cover" /> : null}
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-2 pt-1">
          {step > 1 ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setStep((s) => s - 1)}>
              上一步
            </Button>
          ) : (
            <span />
          )}
          {step < 3 ? (
            <Button
              type="button"
              size="sm"
              disabled={step === 1 && !name.trim()}
              onClick={() => setStep((s) => s + 1)}
              data-testid="style-next"
            >
              下一步
            </Button>
          ) : (
            <Button type="button" size="sm" disabled={saving || !name.trim()} onClick={() => void submit()} data-testid="style-submit">
              {saving ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : null}
              确定添加
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

/** 顶栏入口：图标按钮 + 视觉风格面板 */
/* 默认作用于哪个项目：null 表示个人资产库，string 表示项目 ID。
   由 UserLayout 注入当前 URL 选中的项目，让用户打开面板时直接看到「作用于当前项目」而非默认值个人库 */
export const VisualStyleButton: React.FC<{ defaultProjectId?: string | null }> = ({ defaultProjectId }) => {
  const [open, setOpen] = useState(false);
  /* [v280] 分类 Tab：'user' = 我自建的（自定义），其余直接对应后端 styleCategory */
  const [tab, setTab] = useState<StyleTab>('all');
  const [keyword, setKeyword] = useState('');
  const [styles, setStyles] = useState<VisualStyle[]>([]);
  const [loading, setLoading] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  /* [v180] 默认项目 ID：null/空 = 个人资产库；prop defaultProjectId 优先（来自当前 URL 选中项目） */
  const [projectId, setProjectId] = useState<string>(defaultProjectId || PERSONAL);
  const [selected, setSelected] = useState<{ styleId: string; styleName: string }>({ styleId: '', styleName: '' });
  const [wizardOpen, setWizardOpen] = useState(false);

  /* [v180] 面板从关闭重新打开时，若外部 defaultProjectId 变了则同步过来：
     - 用户切到新项目后打开面板 → 自动切到新项目
     - 用户已在面板里手动选了别的项目 → 不重置（effect 依赖也带上 projectId，避免无限循环） */
  useEffect(() => {
    if (!open) return;
    const target = defaultProjectId || PERSONAL;
    setProjectId((prev) => (prev === target ? prev : target));
  }, [open, defaultProjectId]);

  /* [v280] 一次取回「系统 + 我的自建」，分类与搜索全在前端做：
     数据量是几十条，切 Tab 不该再打一次接口（会闪、还会让「全部」的数量和分类数量对不上） */
  const loadStyles = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.listVisualStyles('all');
      setStyles(r.styles ?? []);
    } catch {
      setStyles([]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadStyles();
  }, [open, loadStyles]);

  /* 面板关闭 → 清掉搜索词与分类，下次打开是干净的全量列表 */
  useEffect(() => {
    if (!open) {
      setKeyword('');
      setTab('all');
    }
  }, [open]);

  /* 切项目 → 重新读该项目选中的风格 */
  useEffect(() => {
    if (!open) return;
    api
      .getVisualStyleSelection(projectId === PERSONAL ? undefined : projectId)
      .then((r) => setSelected({ styleId: r.styleId || '', styleName: r.styleName || '' }))
      .catch(() => setSelected({ styleId: '', styleName: '' }));
  }, [open, projectId]);

  useEffect(() => {
    if (!open) return;
    api.projects().then((r) => setProjects(r.projects ?? [])).catch(() => setProjects([]));
  }, [open]);

  const pick = async (s: VisualStyle) => {
    const next = selected.styleId === s.id ? '' : s.id;
    try {
      const r = await api.setVisualStyleSelection({ projectId: projectId === PERSONAL ? undefined : projectId, styleId: next });
      setSelected({ styleId: r.styleId || '', styleName: r.styleName || '' });
      toast.success(next ? `已应用风格「${s.name}」` : '已取消视觉风格');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '设置风格失败');
    }
  };

  const removeStyle = async (s: VisualStyle) => {
    try {
      await api.deleteVisualStyle(s.id);
      toast.success('已删除风格');
      if (selected.styleId === s.id) setSelected({ styleId: '', styleName: '' });
      void loadStyles();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '删除失败');
    }
  };

  const projectName = projectId === PERSONAL ? '个人资产库' : (projects.find((p) => p.id === projectId)?.name ?? '项目');

  /* [v280] 当前 Tab + 搜索后的可见风格（前端过滤，切 Tab 零延迟） */
  const visibleStyles = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return styles.filter((s) => matchesTab(s, tab) && (!kw || s.name.toLowerCase().includes(kw)));
  }, [styles, tab, keyword]);

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" className="shrink-0" aria-label="视觉风格" title="视觉风格">
            <Palette className="h-5 w-5" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[min(520px,calc(100vw-2rem))] p-0" data-testid="style-panel">
          {/* 标题 + 关闭（[v280] 原「系统/用户」两栏改成下方的分类 Tab） */}
          <div className="flex items-center gap-2 border-b border-border px-4 py-3">
            <Palette className="h-4 w-4 shrink-0 text-primary" />
            <span className="min-w-0 flex-1 text-sm font-semibold">视觉风格</span>
            <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0" onClick={() => setOpen(false)} aria-label="关闭">
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>

          {/* 作用项目 + 当前风格 */}
          <div className="flex items-center gap-2 px-4 pt-3">
            <span className="shrink-0 text-xs text-muted-foreground">作用于</span>
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger className="h-7 w-[190px] text-xs" aria-label="选择作用项目">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={PERSONAL}>个人资产库</SelectItem>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="min-w-0 flex-1 truncate text-right text-[11px] text-muted-foreground">
              {selected.styleName ? `当前：${selected.styleName}` : '未选风格'}
            </span>
          </div>

          {/* [v280] 分类 Tab + 搜索 */}
          <div className="flex items-center gap-2 px-4 pt-2.5">
            <div className="flex items-center gap-0.5 rounded-lg border border-border bg-muted/40 p-0.5" data-testid="style-tabs">
              {STYLE_TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  data-testid={`style-tab-${t.key}`}
                  onClick={() => setTab(t.key)}
                  className={cn(
                    'rounded-md px-2 py-1 text-xs transition-colors',
                    tab === t.key
                      ? 'bg-background font-semibold text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="relative ml-auto w-32 shrink-0">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
              <input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索"
                data-testid="style-search"
                className="h-7 w-full rounded-md border border-border bg-background pl-7 pr-2 text-xs outline-none placeholder:text-muted-foreground focus:border-primary"
              />
            </div>
          </div>

          {/* 卡片网格 */}
          {/* [v180] 卡片网格：4 列 + 9:16；max-h 60vh 放下 2-3 行完整卡片，避免出现滚动条 */}
          <div className="max-h-[60vh] overflow-y-auto p-4">
            {loading && styles.length === 0 ? <p className="py-6 text-center text-xs text-muted-foreground">加载中…</p> : null}
            {!loading && visibleStyles.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground" data-testid="style-empty">
                {keyword.trim()
                  ? `没有匹配「${keyword.trim()}」的风格`
                  : tab === 'user'
                    ? '还没有自己创建的风格，点下面的「+」新建'
                    : '这个分类下暂无风格'}
              </p>
            ) : null}
            {/* [v180] 4 列与新建项目弹窗列数对齐；列数取 4 而非 3 是因为新比例比原 4:3 高约一半，
                3 列会让卡片过高、弹窗高度失衡 */}
            <div className="grid grid-cols-4 gap-2">
              {visibleStyles.map((s) => (
                <StyleCard
                  key={s.id}
                  style={s}
                  selected={selected.styleId === s.id}
                  onPick={() => void pick(s)}
                  /* [v280] 删除权限只认归属，不认当前 Tab —— 原先靠 tab==='user' 判断，
                     现在「全部」里也会显示自建风格，用 Tab 判断会让自建风格在「全部」下删不掉 */
                  onDelete={s.scope === 'user' ? () => void removeStyle(s) : undefined}
                />
              ))}
              {/* 「+」任何分类下都给：用户可能正是因为「3D 里没有我想要的」才想自己建一个 */}
              <button
                type="button"
                data-testid="style-add-card"
                onClick={() => setWizardOpen(true)}
                title="新建我的风格"
                className="flex aspect-[9/16] w-full flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-primary/50 text-primary transition-colors hover:bg-primary/5"
              >
                <Plus className="h-5 w-5" />
              </button>
            </div>
          </div>

          <p className="border-t border-border px-4 py-2 text-[11px] text-muted-foreground">
            选中的风格会按「{projectName}」记录；之后生成该项目的资产会自动带上该风格提示词。
          </p>
        </PopoverContent>
      </Popover>

      <VisualStyleWizard open={wizardOpen} onOpenChange={setWizardOpen} projectId={projectId} onCreated={() => void loadStyles()} />
    </>
  );
};
