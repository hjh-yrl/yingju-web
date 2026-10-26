/* 管理后台: 模型类型选项配置（下拉集合可增删改） */
import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/services/api';
import { toast } from 'sonner';
import type { ModelTypeOption } from '@/types';

export const TypeOptionsDialog: React.FC<{
  open: boolean;
  onClose: () => void;
  onChanged?: () => void;
}> = ({ open, onClose, onChanged }) => {
  const [options, setOptions] = useState<ModelTypeOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<ModelTypeOption | null>(null);
  const [form, setForm] = useState({ code: '', name: '', sortOrder: '' });
  const [editorOpen, setEditorOpen] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.modelTypeOptions();
      setOptions(r.options ?? []);
    } catch (e) { toast.error(e instanceof Error ? e.message : '加载失败'); }
    setLoading(false);
  }, []);

  useEffect(() => { if (open) void reload(); }, [open, reload]);

  const openCreate = () => { setEditing(null); setForm({ code: '', name: '', sortOrder: String((options[options.length - 1]?.sortOrder ?? options.length) + 1) }); setEditorOpen(true); };
  const openEdit = (o: ModelTypeOption) => { setEditing(o); setForm({ code: o.code, name: o.name, sortOrder: String(o.sortOrder ?? 0) }); setEditorOpen(true); };

  const submit = async () => {
    if (!form.name.trim()) { toast.error('请填写类型名称'); return; }
    setBusy(true);
    try {
      if (editing) {
        await api.updateModelTypeOption(editing.code, { name: form.name.trim(), sortOrder: Number(form.sortOrder) || 0 });
      } else {
        await api.addModelTypeOption({ code: form.code.trim().toLowerCase(), name: form.name.trim(), sortOrder: Number(form.sortOrder) || 0 });
      }
      toast.success(editing ? '类型已更新' : '类型已添加');
      setEditorOpen(false);
      await reload();
      onChanged?.();
    } catch (e) { toast.error(e instanceof Error ? e.message : '保存失败'); }
    setBusy(false);
  };

  const remove = async (o: ModelTypeOption) => {
    setBusy(true);
    try {
      await api.deleteModelTypeOption(o.code);
      toast.success(`类型「${o.name}」已删除`);
      await reload();
      onChanged?.();
    } catch (e) { toast.error(e instanceof Error ? e.message : '删除失败'); }
    setBusy(false);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-2xl">
          <DialogHeader>
            <DialogTitle>模型类型选项</DialogTitle>
            <DialogDescription>配置模型类型下拉集合（拉取模型与模型目录的类型选择均使用此集合；已被模型使用的类型不可删除）</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2 py-1">
            <Button size="sm" variant="secondary" onClick={() => void reload()} disabled={loading} className="gap-1">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />刷新
            </Button>
            <div className="flex-1" />
            <Button size="sm" onClick={openCreate} className="gap-1"><Plus className="h-3.5 w-3.5" />新增类型</Button>
          </div>
          <div className="w-full max-w-full overflow-x-auto bg-card rounded-md border border-border">
            <Table className="[&>div]:max-w-full">
              <TableHeader>
                <TableRow>
                  <TableHead className="whitespace-nowrap">类型代码</TableHead>
                  <TableHead className="whitespace-nowrap">类型名称</TableHead>
                  <TableHead className="whitespace-nowrap">排序</TableHead>
                  <TableHead className="whitespace-nowrap">状态</TableHead>
                  <TableHead className="whitespace-nowrap text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading && <TableRow><TableCell colSpan={5} className="text-center py-8 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin inline mr-2" />加载中…</TableCell></TableRow>}
                {!loading && options.map((o) => (
                  <TableRow key={o.code}>
                    <TableCell className="whitespace-nowrap font-mono text-xs">{o.code}</TableCell>
                    <TableCell className="whitespace-nowrap font-medium">{o.name}</TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">{o.sortOrder}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Badge variant={o.status === 'disabled' ? 'secondary' : 'default'} className="text-[10px]">{o.status === 'disabled' ? '停用' : '启用'}</Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      <span className="flex gap-1 justify-end">
                        <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => openEdit(o)} aria-label="编辑"><Pencil className="h-3.5 w-3.5" /></Button>
                        <Button size="icon" variant="ghost" className="h-7 w-7 text-red-500 hover:text-red-600" onClick={() => void remove(o)} disabled={busy} aria-label="删除"><Trash2 className="h-3.5 w-3.5" /></Button>
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </DialogContent>
      </Dialog>

      {/* 新增/编辑类型 */}
      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? '编辑类型' : '新增类型'}</DialogTitle>
            <DialogDescription>{editing ? '类型代码不可修改' : '类型代码仅限小写字母/数字/连字符，≤20 字符'}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2">
            <div className="grid gap-2">
              <Label>类型代码</Label>
              <Input value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} disabled={!!editing} placeholder="如 rerank" className="font-mono" />
            </div>
            <div className="grid gap-2">
              <Label>类型名称</Label>
              <Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="如 重排序模型" />
            </div>
            <div className="grid gap-2">
              <Label>排序序号</Label>
              <Input type="number" value={form.sortOrder} onChange={(e) => setForm((f) => ({ ...f, sortOrder: e.target.value }))} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditorOpen(false)}>取消</Button>
            <Button onClick={() => void submit()} disabled={busy}>{busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}{editing ? '保存' : '添加'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};
