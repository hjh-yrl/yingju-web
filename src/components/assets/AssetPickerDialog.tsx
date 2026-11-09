/* 资产选择器弹窗: 工作流/分镜/视频节点引用资产（我的/公共/全部）
   [v219] kind='人物' 改走「角色 → 年龄段 → 造型」三级树 + 全屏布局：
     原实现走 /assets（不传 roleId 时后端**只返回根资产**，见 v204c），
     所以每个角色只有一张封面可选 —— 用户报「添加人物造型只能选一个」。
     树里每个造型都独立可选，图由后端挑好「已批准的那张」（approved 图 → 回落封面），
     未批准的候选图不会出现在这里。其余 kind 仍走原来的平铺列表。 */
import React, { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, MapPin, Maximize2, Search, User, Wrench } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { api } from '@/services/api';
import type { Asset, AssetKind, PersonAge, PersonLook, PersonRole } from '@/types';

const kindIcon: Record<AssetKind, React.ElementType> = { 场地: MapPin, 人物: User, 道具: Wrench };

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  kind?: AssetKind | 'all';
  multiple?: boolean;
  projectId?: string;
  sceneId?: string;
  shotId?: string;
  title?: string;
  /** [v111] 已选资产（参考图）的 url 集合：打开弹窗时预置为选中态（边框高亮），可取消 */
  selectedUrls?: string[];
  /** [v227] 是否落「引用记录」(asset_references)。默认 true = 生成时引用资产，要记账。
   *  「造型反推」只是把别人的服饰/发型/鞋子配置拷过来，不是拿它当生成参考 →
   *  传 false，否则会给源造型白刷一条引用数（本次实测确认会写库）。 */
  recordReference?: boolean;
  onConfirm: (assets: Asset[]) => void;
}

/** [v219] 树里的一项（造型）→ 下游通用 Asset（ShotMakePanel 只读 id/kind/name/imageUrl） */
interface FlatLook {
  look: PersonLook;
  role: PersonRole;
  age: PersonAge;
}

const PLACEHOLDER_LOOK = /^(主造型|造型\d*|默认造型)$/;

/** 造型标题：造型名是「主造型/造型2」这类占位名时只显示角色名，否则「角色·造型」 */
const lookTitle = (f: FlatLook) =>
  PLACEHOLDER_LOOK.test(f.look.name.trim()) ? f.role.name : `${f.role.name}·${f.look.name}`;

/* [v219] 一张造型卡（全屏树里的主交互单元）。
   注意：必须定义在组件外 —— 定义在 render 内部会每次渲染都换组件类型 → 图片重新挂载闪烁。 */
const LookCard: React.FC<{ f: FlatLook; active: boolean; onToggle: () => void }> = ({ f, active, onToggle }) => (
  <div
    role="button"
    tabIndex={0}
    data-testid={`person-look-${f.look.id}`}
    onClick={onToggle}
    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); } }}
    title={`${f.role.name} · ${f.age.name} · ${f.look.name}`}
    className={`group relative cursor-pointer overflow-hidden rounded-lg border transition-colors ${active ? 'border-primary ring-2 ring-primary' : 'border-border hover:border-primary/60'}`}
  >
    <div className="aspect-[3/4] bg-muted">
      <img src={f.look.imageUrl} alt={f.look.name} className="h-full w-full object-cover" loading="lazy" />
    </div>
    <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1.5 py-0.5 text-[10px] leading-4 text-white">
      {f.look.name}
    </span>
    <a
      href={f.look.imageUrl}
      target="_blank"
      rel="noreferrer"
      title="放大查看"
      onClick={(e) => e.stopPropagation()}
      className="absolute right-1 top-1 hidden cursor-pointer rounded bg-black/60 p-0.5 text-white transition-colors hover:bg-black/85 group-hover:block"
    >
      <Maximize2 className="h-3 w-3" />
    </a>
    {active && (
      <span className="absolute left-1 top-1 rounded-full bg-primary p-0.5 text-primary-foreground">
        <Check className="h-3 w-3" />
      </span>
    )}
  </div>
);

export const AssetPickerDialog: React.FC<Props> = ({
  /* [v227] 去掉 title 的默认值：原先默认 '选择资产' 会让 personMode 的回落文案失效
     （永远走不到 ||）。现在两类模式各自回落自己的默认文案，见 DialogTitle 处。 */
  open, onOpenChange, kind = 'all', multiple = false, projectId, sceneId, shotId, title, selectedUrls = [], recordReference = true, onConfirm,
}) => {
  const [scope, setScope] = useState<'my' | 'public' | 'all'>('my');
  const [assets, setAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [selected, setSelected] = useState<Asset[]>([]);
  /* [v219] 人物造型三级树（只有 kind='人物' 才加载） */
  const personMode = kind === '人物';
  const [roles, setRoles] = useState<PersonRole[]>([]);
  const [activeRoleId, setActiveRoleId] = useState('');
  const [personError, setPersonError] = useState('');
  /* [v219] 人物树范围：默认「本项目」（+ 未归属，与资产列表同口径）；切「全部」= 我名下所有人物，
     跨项目复用角色（如本项目的剧想借用另一个项目的角色造型） */
  const [personScopeAll, setPersonScopeAll] = useState(false);

  /* 扁平化：角色 → 年龄段 → 造型，供搜索/预选/构造 Asset 用 */
  const flat = useMemo<FlatLook[]>(() => {
    const out: FlatLook[] = [];
    for (const role of roles) for (const age of role.ages) for (const look of age.looks) out.push({ look, role, age });
    return out;
  }, [roles]);

  const toAsset = (f: FlatLook): Asset => ({
    id: f.look.id,
    kind: '人物',
    name: lookTitle(f),
    description: '',
    imageUrl: f.look.imageUrl,
    status: 'done',
    roleId: f.age.id,
    ageName: f.age.name,
    /* [v227] 带上造型自己的参考图配置：工作台「造型反推」选中一个造型后
       直接把它的服饰/发型/鞋子填回当前资产的参考图块，不用再多发一次请求 */
    refImages: f.look.refImages ?? null,
  });

  useEffect(() => {
    if (!open) return;
    setKeyword('');
    if (!personMode) {
      void load(scope).then((rows) => {
        /* [v111] 已选参考图 url 预置为选中态（按 url 匹配，资产列表加载完成后） */
        if (selectedUrls.length && rows.length) {
          const matched = rows.filter((a) => a.imageUrl && selectedUrls.includes(a.imageUrl));
          if (matched.length) {
            setSelected((prev) => {
              const ids = new Set(prev.map((x) => x.id));
              return [...prev, ...matched.filter((a) => !ids.has(a.id))];
            });
          }
        }
      });
      return;
    }
    /* [v219] 人物：一次拉三级树，打开时默认选中第一个有造型的角色 */
    let alive = true;
    setPersonError('');
    setLoading(true);
    api.personTree(personScopeAll ? undefined : projectId)
      .then((r) => {
        if (!alive) return;
        setRoles(r.roles);
        setActiveRoleId((prev) => (prev && r.roles.some((x) => x.id === prev) ? prev : (r.roles[0]?.id ?? '')));
        if (selectedUrls.length) {
          const matched: Asset[] = [];
          for (const role of r.roles) {
            for (const age of role.ages) {
              for (const look of age.looks) {
                if (selectedUrls.includes(look.imageUrl)) matched.push(toAsset({ look, role, age }));
              }
            }
          }
          if (matched.length) {
            setSelected((prev) => {
              const ids = new Set(prev.map((x) => x.id));
              return [...prev, ...matched.filter((a) => !ids.has(a.id))];
            });
          }
        }
      })
      .catch((e) => { if (alive) setPersonError(e instanceof Error ? e.message : '加载人物造型失败'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, scope, kind, personScopeAll]);

  const load = async (s: 'my' | 'public' | 'all') => {
    setLoading(true);
    try {
      const r = await api.listAssets(s, kind === 'all' ? undefined : kind, projectId);
      setAssets(r.assets);
      return r.assets;
    } catch (e) { toast.error(e instanceof Error ? e.message : '加载资产失败'); return []; }
    finally { setLoading(false); }
  };

  const filtered = assets.filter((a) => !keyword.trim() || a.name.includes(keyword.trim()) || a.description?.includes(keyword.trim()));

  const toggle = (a: Asset) => {
    if (multiple) {
      setSelected((prev) => (prev.some((x) => x.id === a.id) ? prev.filter((x) => x.id !== a.id) : [...prev, a]));
    } else {
      setSelected([a]);
    }
  };

  /* [v219] 造型点击：选中态按造型 id 判定（同一个造型只会有一项） */
  const toggleLook = (f: FlatLook) => {
    const a = toAsset(f);
    if (multiple) {
      setSelected((prev) => (prev.some((x) => x.id === a.id) ? prev.filter((x) => x.id !== a.id) : [...prev, a]));
    } else {
      setSelected([a]);
    }
  };

  const confirm = async () => {
    if (!selected.length) return;
    /* 引用记录落库（失败不阻塞选择）；[v227] 造型反推这类「只拷配置」的调用传 recordReference=false 跳过 */
    if (recordReference) {
      for (const a of selected) {
        try { await api.referenceAsset({ assetId: a.id, projectId, sceneId, shotId }); } catch { /* 忽略引用记录失败 */ }
      }
    }
    onConfirm(selected);
    onOpenChange(false);
  };

  const kw = keyword.trim();
  /* 搜索时：跨角色/年龄段平铺命中项；不搜索时：左侧角色 + 右侧当前角色的年龄段与造型 */
  const searchHits = kw
    ? flat.filter((f) => f.role.name.includes(kw) || f.look.name.includes(kw) || f.age.name.includes(kw))
    : [];
  const activeRole = roles.find((r) => r.id === activeRoleId) ?? roles[0];
  const lookCountOf = (r: PersonRole) => r.ages.reduce((n, a) => n + a.looks.length, 0);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={
          personMode
            /* [v219] 全屏：覆盖 dialog 默认的 fixed 居中 / max-w-lg / p-6 / grid（tailwind-merge 后者胜） */
            ? 'left-0 top-0 w-screen h-[100dvh] max-w-none max-h-[100dvh] translate-x-0 translate-y-0 rounded-none border-0 p-0 gap-0 flex flex-col overflow-hidden'
            : 'max-w-[calc(100%-2rem)] md:max-w-3xl max-h-[90dvh] overflow-y-auto'
        }
      >
        <DialogHeader className={personMode ? 'shrink-0 border-b border-border px-4 py-3 text-left' : undefined}>
          <DialogTitle className={personMode ? 'flex items-center gap-2 text-base' : undefined}>
            {/* [v227] personMode 原先把标题写死成「选择人物造型」，调用方传的 title 被吞掉 ——
                「从本项目选造型当人物参考图」和「造型反推」两个动作会弹出同一个标题，用户分不清自己
                点进来是要干什么。改成：传了 title 就用调用方的，没传才回落到默认文案。 */}
            {personMode ? (title || '选择人物造型') : (title || '选择资产')}
            {personMode && (
              <span className="text-xs font-normal text-muted-foreground">
                共 {roles.length} 个角色 / {flat.length} 个造型
              </span>
            )}
          </DialogTitle>
          {personMode && (
            <div className="mt-2 flex items-center gap-2">
              <div className="relative w-full max-w-md">
                <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input className="pl-8" placeholder="搜索角色 / 年龄段 / 造型" value={keyword} onChange={(e) => setKeyword(e.target.value)} data-testid="person-tree-search" />
              </div>
              {/* [v219] 范围切换：本项目（+未归属） / 我名下全部人物
                  [v297] 🔴 「本项目」只有在**传了 projectId** 时才成立：
                  调用方（数字人口播弹窗挂在首页）没有项目上下文，此时后端拿到 null 就是返回全部人物，
                  但按钮还高亮着「本项目」＝在骗用户（他以为只看本项目，其实看的是全部）。
                  故没有 projectId 时直接不渲染「本项目」，也就只剩「全部人物」可选。 */}
              <div className="flex shrink-0 overflow-hidden rounded-md border border-border text-xs">
                {projectId && (
                  <button
                    type="button"
                    data-testid="person-scope-project"
                    onClick={() => setPersonScopeAll(false)}
                    className={`px-2.5 py-1.5 transition-colors ${personScopeAll ? 'text-muted-foreground hover:bg-accent' : 'bg-primary text-primary-foreground'}`}
                  >
                    本项目
                  </button>
                )}
                <button
                  type="button"
                  data-testid="person-scope-all"
                  onClick={() => setPersonScopeAll(true)}
                  className={`px-2.5 py-1.5 transition-colors ${personScopeAll || !projectId ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent'}`}
                >
                  全部人物
                </button>
              </div>
            </div>
          )}
        </DialogHeader>

        {personMode ? (
          <div className="flex min-h-0 flex-1">
            {/* 左侧：角色列表 */}
            {!kw && (
              <div className="w-52 shrink-0 overflow-y-auto border-r border-border bg-muted/20 p-2 space-y-1" data-testid="person-tree-roles">
                {roles.map((r) => {
                  const active = r.id === activeRole?.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      data-testid={`person-role-${r.id}`}
                      onClick={() => setActiveRoleId(r.id)}
                      className={`flex w-full items-center gap-2 rounded-md border px-2 py-1.5 text-left transition-colors ${active ? 'border-primary bg-primary/10' : 'border-transparent hover:bg-accent'}`}
                    >
                      <span className="h-9 w-9 shrink-0 overflow-hidden rounded bg-muted">
                        {r.imageUrl ? <img src={r.imageUrl} alt={r.name} className="h-full w-full object-cover" loading="lazy" /> : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={`block truncate text-xs ${active ? 'font-semibold text-primary' : ''}`}>{r.name}</span>
                        <span className="block text-[10px] text-muted-foreground">{r.ages.length} 个年龄段 · {lookCountOf(r)} 个造型</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* 右侧：当前角色的年龄段 → 造型（搜索时换成跨角色命中项） */}
            <div className="min-h-0 flex-1 overflow-y-auto p-3" data-testid="person-tree-looks">
              {loading ? (
                <div className="flex items-center justify-center py-16 text-muted-foreground"><Loader2 className="mr-2 h-5 w-5 animate-spin" />加载中…</div>
              ) : personError ? (
                <div className="py-16 text-center text-sm text-destructive">{personError}</div>
              ) : !roles.length ? (
                <div className="py-16 text-center text-sm text-muted-foreground">暂无人物资产，可先到「资产库」创建并添加年龄段与造型</div>
              ) : kw ? (
                searchHits.length ? (
                  <div className="grid gap-2 grid-cols-[repeat(auto-fill,minmax(112px,1fr))]">
                    {searchHits.map((f) => (
                      <LookCard key={f.look.id} f={f} active={selected.some((x) => x.id === f.look.id)} onToggle={() => toggleLook(f)} />
                    ))}
                  </div>
                ) : (
                  <div className="py-16 text-center text-sm text-muted-foreground">没有匹配的造型</div>
                )
              ) : activeRole ? (
                <div className="space-y-5">
                  <div className="flex items-baseline gap-2">
                    <h3 className="text-sm font-semibold">{activeRole.name}</h3>
                    <span className="text-xs text-muted-foreground">{activeRole.ages.length} 个年龄段</span>
                  </div>
                  {activeRole.ages.map((age) => (
                    <section key={age.id} data-testid={`person-age-${age.id}`} className="space-y-2">
                      <div className="flex items-center gap-2 border-b border-border pb-1">
                        <Badge variant="secondary" className="text-[10px]">{age.name}</Badge>
                        <span className="text-[11px] text-muted-foreground">{age.looks.length} 个造型</span>
                      </div>
                      <div className="grid gap-2 grid-cols-[repeat(auto-fill,minmax(112px,1fr))]">
                        {age.looks.map((look) => {
                          const f: FlatLook = { look, role: activeRole, age };
                          return (
                            <LookCard key={look.id} f={f} active={selected.some((x) => x.id === look.id)} onToggle={() => toggleLook(f)} />
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center">
              <Tabs value={scope} onValueChange={(v) => setScope(v as 'my' | 'public' | 'all')}>
                <TabsList className="grid w-full grid-cols-3">
                  <TabsTrigger value="my">我的资产</TabsTrigger>
                  <TabsTrigger value="public">公共资产</TabsTrigger>
                  <TabsTrigger value="all">全部</TabsTrigger>
                </TabsList>
              </Tabs>
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input className="pl-8" placeholder="搜索名称/描述" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
              </div>
            </div>
            <div className="min-h-40 max-h-[50dvh] overflow-y-auto rounded-md border border-border bg-card">
              {loading ? (
                <div className="flex items-center justify-center py-16 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin mr-2" />加载中…</div>
              ) : !filtered.length ? (
                <div className="py-16 text-center text-sm text-muted-foreground">
                  暂无资产{scope === 'my' ? '，可先到「资产库」创建并选择归属项目' : ''}
                </div>
              ) : (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-3">
                  {filtered.map((a) => {
                    const Icon = kindIcon[a.kind] ?? Wrench;
                    const active = selected.some((x) => x.id === a.id);
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => toggle(a)}
                        className={`group text-left rounded-md border overflow-hidden transition-colors ${active ? 'border-primary ring-1 ring-primary' : 'border-border hover:border-primary/50'}`}
                      >
                        <div className="aspect-square bg-muted overflow-hidden">
                          {a.imageUrl ? (
                            <img src={a.imageUrl} alt={a.name} className="w-full h-full object-cover" loading="lazy" />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-muted-foreground"><Icon className="h-8 w-8" /></div>
                          )}
                        </div>
                        <div className="p-2 space-y-1">
                          <p className="text-xs font-medium truncate">{a.name}</p>
                          <div className="flex items-center gap-1 flex-wrap">
                            <Badge variant="secondary" className="text-[10px] px-1.5">{a.kind}</Badge>
                            {/* [v127] 未归属（未绑定项目）资产也允许被引用，标出来让用户知道它不属于任何项目 */}
                            {!a.projectId && (
                              <Badge variant="outline" className="text-[10px] px-1.5 border-warning/60 text-warning" title="该资产未归属任何项目（全局素材）">未归属</Badge>
                            )}
                            {a.visibility === 'public' && <Badge className="text-[10px] px-1.5">已公开</Badge>}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        <DialogFooter className={personMode
          ? 'shrink-0 flex-row items-center justify-end gap-2 border-t border-border px-4 py-2.5 sm:space-x-0'
          : 'flex-col md:flex-row gap-2'}>
          <span className="flex-1 text-xs text-muted-foreground">
            {selected.length
              ? (() => {
                  /* [v111] 区分「已添加参考的高亮项」与「本次新选」 */
                  const newly = selected.filter((x) => !(x.imageUrl && selectedUrls.includes(x.imageUrl))).length;
                  return newly > 0 ? `已选 ${selected.length} 项（新增 ${newly}）` : `已选 ${selected.length} 项（均为当前参考）`;
                })()
              : '未选择'}
          </span>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={confirm} disabled={!selected.length}>确定引用</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
