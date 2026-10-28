/* [v271] 后台 skill 库：一个节点可挂多条「内容方法论」。
 *
 * 与「任务提示词管理」的分工（两个页面，一套底层）：
 *   · 任务提示词：**一节点一条**，管「这个节点怎么写」（结构、占位符）。
 *   · skill 库：**一节点可挂多条**，管「按什么口径写」（词库、轴线、反应镜、语速、自检）。
 *
 * 🔴 交互约定（用户明确要求）：**不弹 toast**。所有反馈用界面状态本身表达 ——
 *    开关点了就地变色、校验错误显示在表单顶部、保存成功后行数据直接刷新。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle, Check, History, Loader2, Plus, Trash2, Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Separator } from '@/components/ui/separator';
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { api } from '@/services/api';
import { PROMPT_NODE_OPTIONS, type AiSkill, type SkillDetail, type SkillValidateResult } from '@/types';

const NODE_LABEL: Record<string, string> = Object.fromEntries(
  PROMPT_NODE_OPTIONS.map((o) => [o.value, o.label]),
);

/** 空表单（新建用）。enabled 默认 0：先看清校验结果，再手动开。 */
const EMPTY_FORM = {
  id: '' as string | undefined,
  code: '',
  name: '',
  description: '',
  node: 'storyboard',
  version: 'v1.0',
  priority: 100,
  scope: 'global',
  body: '',
  note: '',
};

type FormState = typeof EMPTY_FORM;

export const SkillLibraryPage: React.FC = () => {
  const [items, setItems] = useState<AiSkill[]>([]);
  const [loading, setLoading] = useState(true);
  const [nodeFilter, setNodeFilter] = useState('');

  /* 编辑弹窗 */
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [versions, setVersions] = useState<SkillDetail['versions']>([]);

  /* 导入弹窗 */
  const [importOpen, setImportOpen] = useState(false);
  const [importNode, setImportNode] = useState('storyboard');
  const [importText, setImportText] = useState('');
  const [importName, setImportName] = useState('');
  const [importing, setImporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.adminListSkills(nodeFilter || undefined);
      setItems(r.items ?? []);
    } finally {
      setLoading(false);
    }
  }, [nodeFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  /* 开关：点了就地生效 + 就地变色，不弹任何提示。
     🔴 **不传 body**（不是传空串）：后端约定 body 省略 = 不改正文。
     传空串会把整篇 skill 静默清空 —— 点一下开关丢掉全部内容那种 bug。
     失败时把行状态改回原样（界面必须反映真实状态）。 */
  const toggle = async (s: AiSkill, next: boolean) => {
    setItems((prev) => prev.map((it) => (it.id === s.id ? { ...it, enabled: next ? 1 : 0 } : it)));
    try {
      await api.adminUpdateSkill(s.id, {
        code: s.code, name: s.name, description: s.description, node: s.node,
        version: s.version, enabled: next ? 1 : 0, scope: s.scope,
        priority: s.priority, note: '开关',
      });
      await load();
    } catch {
      setItems((prev) => prev.map((it) => (it.id === s.id ? { ...it, enabled: s.enabled } : it)));
    }
  };

  const openNew = () => {
    setForm(EMPTY_FORM);
    setErrors([]);
    setWarnings([]);
    setVersions([]);
    setFormOpen(true);
  };

  const openEdit = async (s: AiSkill) => {
    setErrors([]);
    setWarnings([]);
    const d = await api.adminSkillDetail(s.id);
    setForm({
      id: d.skill.id,
      code: d.skill.code,
      name: d.skill.name,
      description: d.skill.description ?? '',
      node: d.skill.node,
      version: d.skill.version,
      priority: d.skill.priority ?? 100,
      scope: d.skill.scope,
      body: d.body ?? '',
      note: '',
    });
    setVersions(d.versions ?? []);
    setFormOpen(true);
  };

  /** 保存：先本地跑一次校验，有 error 就停在弹窗里显示，不发请求 */
  const save = async () => {
    setSaving(true);
    setErrors([]);
    setWarnings([]);
    try {
      const v: SkillValidateResult = await api.adminValidateSkill({
        id: form.id, node: form.node, body: form.body,
      });
      setWarnings(v.warnings ?? []);
      if (!v.ok) {
        setErrors(v.errors ?? ['校验未通过']);
        return;
      }
      const payload = {
        code: form.code, name: form.name, description: form.description,
        node: form.node, version: form.version,
        scope: form.scope, priority: form.priority, body: form.body,
        note: form.note || (form.id ? '编辑' : '新建'),
      };
      if (form.id) {
        /* enabled 省略 = 后端保留原值（开关在列表里单独控制，编辑正文不该顺手改开关） */
        await api.adminUpdateSkill(form.id, payload);
      } else {
        /* 新建默认停用：先让用户看清校验结果，再手动开 */
        await api.adminCreateSkill({ ...payload, enabled: 0 });
      }
      setFormOpen(false);
      await load();
    } catch (e) {
      setErrors([e instanceof Error ? e.message : String(e)]);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (s: AiSkill) => {
    await api.adminDeleteSkill(s.id);
    await load();
  };

  const rollback = async (versionId: string) => {
    if (!form.id) return;
    await api.adminRollbackSkill(form.id, versionId);
    /* 回滚后重新拉详情：正文和版本号都变了，不能沿用弹窗里的旧值 */
    const fresh = await api.adminSkillDetail(form.id);
    setForm((f) => ({ ...f, body: fresh.body ?? '', version: fresh.skill.version }));
    setVersions(fresh.versions ?? []);
  };

  /* ---------------- 导入 ---------------- */

  const pickFile = async (f: File | null) => {
    if (!f) return;
    setImportName(f.name);
    setImportText(await f.text());
  };

  const doImport = async () => {
    setImporting(true);
    setErrors([]);
    try {
      const s = await api.adminImportSkill({
        filename: importName, content: importText, node: importNode,
      });
      setImportOpen(false);
      setImportText('');
      setImportName('');
      await load();
      /* 导入完直接打开编辑弹窗，让用户马上看到解析出的 name/字数/校验结果，
         而不是「导入成功但不知道导进来什么」。 */
      await openEdit(s);
    } catch (e) {
      setErrors([e instanceof Error ? e.message : String(e)]);
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="p-4 md:p-6 space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-lg font-medium">skill 库</h1>
          <p className="text-xs text-muted-foreground mt-1">
            一个节点可挂多条内容方法论（词库/轴线/反应镜/语速）。与「任务提示词管理」互补：
            那边管怎么写，这边管按什么口径写。
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Select value={nodeFilter || 'all'} onValueChange={(v) => setNodeFilter(v === 'all' ? '' : v)}>
            <SelectTrigger className="w-40 h-9">
              <SelectValue placeholder="全部节点" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部节点</SelectItem>
              {PROMPT_NODE_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={() => { setErrors([]); setImportOpen(true); }}>
            <Upload className="h-4 w-4 mr-2" />导入 .md
          </Button>
          <Button onClick={openNew}><Plus className="h-4 w-4 mr-2" />新建</Button>
        </div>
      </div>

      <Card>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-6 text-sm text-muted-foreground flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />加载中
            </div>
          ) : items.length === 0 ? (
            <div className="p-6 text-sm text-muted-foreground">
              还没有 skill。点「导入 .md」把 SKILL.md 抬进来，或手动新建。
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    <th className="text-left font-normal px-3 py-2 whitespace-nowrap">名称</th>
                    <th className="text-left font-normal px-3 py-2 whitespace-nowrap">节点</th>
                    <th className="text-left font-normal px-3 py-2 whitespace-nowrap">版本</th>
                    <th className="text-right font-normal px-3 py-2 whitespace-nowrap">字数</th>
                    <th className="text-left font-normal px-3 py-2 whitespace-nowrap">范围</th>
                    <th className="text-left font-normal px-3 py-2 whitespace-nowrap">启用</th>
                    <th className="text-right font-normal px-3 py-2 whitespace-nowrap">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((s) => (
                    <tr key={s.id} className="border-t border-border/60 hover:bg-muted/20">
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          className="text-left hover:underline"
                          onClick={() => void openEdit(s)}
                        >
                          <div className="font-medium">{s.name}</div>
                          <div className="text-xs text-muted-foreground">{s.code}</div>
                        </button>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">{NODE_LABEL[s.node] ?? s.node}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{s.version}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                        {s.charCount ?? 0}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <Badge variant={s.scope === 'tenant' ? 'secondary' : 'outline'} className="font-normal">
                          {s.scope === 'tenant' ? '本租户' : '全局'}
                        </Badge>
                      </td>
                      <td className="px-3 py-2">
                        <Switch
                          checked={s.enabled === 1}
                          onCheckedChange={(v) => void toggle(s, v)}
                        />
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <Button variant="ghost" size="sm" onClick={() => void openEdit(s)}>
                          <History className="h-3.5 w-3.5 mr-1" />编辑
                        </Button>
                        <Button
                          variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          aria-label="删除 skill"
                          onClick={() => void remove(s)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ---------------- 编辑弹窗 ---------------- */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{form.id ? '编辑 skill' : '新建 skill'}</DialogTitle>
          </DialogHeader>

          {errors.length > 0 && (
            <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive space-y-1">
              {errors.map((e, i) => (
                <div key={i} className="flex gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" /><span>{e}</span>
                </div>
              ))}
            </div>
          )}
          {warnings.length > 0 && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm text-amber-700 space-y-1">
              {warnings.map((w, i) => <div key={i}>{w}</div>)}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>code（唯一标识，建后不可改）</Label>
              <Input
                value={form.code}
                disabled={Boolean(form.id)}
                placeholder="clipshot-manju"
                onChange={(e) => setForm({ ...form, code: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>名称</Label>
              <Input
                value={form.name}
                placeholder="ClipShot-MANJU 漫剧分镜"
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>绑定节点</Label>
              <Select value={form.node} onValueChange={(v) => setForm({ ...form, node: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PROMPT_NODE_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>版本</Label>
              <Input
                value={form.version}
                placeholder="v1.3"
                onChange={(e) => setForm({ ...form, version: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label>生效范围</Label>
              <Select value={form.scope} onValueChange={(v) => setForm({ ...form, scope: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="global">全局（所有租户）</SelectItem>
                  <SelectItem value="tenant">本租户私有</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>优先级（小的先注入）</Label>
              <Input
                type="number"
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: Number(e.target.value) || 100 })}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>描述（给模型看的一行，来自 frontmatter）</Label>
            <Input
              value={form.description}
              placeholder="竖屏漫剧分镜设计与成片逆向拆解技能"
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label>正文（SKILL.md 原文，含 frontmatter）</Label>
              <span className="text-xs text-muted-foreground tabular-nums">
                {form.body.length} 字符
              </span>
            </div>
            <Textarea
              className="min-h-[280px] font-mono text-xs leading-relaxed"
              value={form.body}
              placeholder={'---\nname: xxx\ndescription: ...\n---\n\n# 标题\n...'}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
            />
            <p className="text-xs text-muted-foreground">
              注入给模型时会自动剥掉 frontmatter（那是给系统做索引的，塞给模型浪费 token）。
            </p>
          </div>

          <div className="space-y-1.5">
            <Label>本次改动备注（写进版本历史，回滚时看得懂）</Label>
            <Input
              value={form.note}
              placeholder="例如：补上转场枚举 / 修景别词库"
              onChange={(e) => setForm({ ...form, note: e.target.value })}
            />
          </div>

          {form.id && versions.length > 0 && (
            <div className="space-y-2">
              <Separator />
              <Label>版本历史</Label>
              <div className="max-h-40 overflow-y-auto rounded-md border border-border/60">
                {versions.map((v) => (
                  <div key={v.id} className="flex items-center justify-between px-3 py-1.5 text-xs border-b border-border/40 last:border-0">
                    <span className="tabular-nums">{v.version}</span>
                    <span className="text-muted-foreground flex-1 px-3 truncate">{v.note}</span>
                    <span className="text-muted-foreground tabular-nums">{v.createdAt}</span>
                    <Button variant="ghost" size="sm" className="h-7 ml-2" onClick={() => void rollback(v.id)}>
                      回滚
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setFormOpen(false)}>取消</Button>
            <Button onClick={() => void save()} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Check className="h-4 w-4 mr-2" />}
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ---------------- 导入弹窗 ---------------- */}
      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>导入 SKILL.md</DialogTitle>
          </DialogHeader>

          {errors.length > 0 && (
            <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
              {errors.map((e, i) => <div key={i}>{e}</div>)}
            </div>
          )}

          <div className="space-y-1.5">
            <Label>绑定节点（必选，不从文件里猜）</Label>
            <Select value={importNode} onValueChange={setImportNode}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {PROMPT_NODE_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              标准 SKILL.md 里没有「绑定到哪个节点」这个概念，猜错就是静默不生效，所以必须手选。
            </p>
          </div>

          <div className="space-y-1.5">
            <Label>文件</Label>
            <input
              ref={fileRef}
              type="file"
              accept=".md,.markdown,.txt"
              className="hidden"
              onChange={(e) => void pickFile(e.target.files?.[0] ?? null)}
            />
            <div className="flex items-center gap-2">
              <Button variant="outline" onClick={() => fileRef.current?.click()}>
                <Upload className="h-4 w-4 mr-2" />选择文件
              </Button>
              <span className="text-sm text-muted-foreground truncate">
                {importName || '未选择'}
              </span>
            </div>
          </div>

          {importText && (
            <div className="space-y-1.5">
              <Label>内容预览（{importText.length} 字符）</Label>
              <pre className="max-h-48 overflow-auto rounded-md border border-border/60 bg-muted/30 p-2 text-xs whitespace-pre-wrap">
                {importText.slice(0, 1200)}
                {importText.length > 1200 ? '\n…' : ''}
              </pre>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setImportOpen(false)}>取消</Button>
            <Button onClick={() => void doImport()} disabled={importing || !importText}>
              {importing ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Check className="h-4 w-4 mr-2" />}
              导入
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default SkillLibraryPage;
