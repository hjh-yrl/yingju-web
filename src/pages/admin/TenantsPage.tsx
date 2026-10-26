/* 管理后台: 租户管理 */
import React, { useState } from 'react';
import { Building2, CheckCircle2, Plus, Search, ShieldCheck, Trash2, Users, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Progress } from '@/components/ui/progress';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { useApp } from '@/contexts/AppContext';

const ALL_PERMISSIONS = ['短剧创作', '漫剧创作', '模型配置', '积分管理', '数据导出'];

export const TenantsPage: React.FC = () => {
  const { tenants, addTenant, updateTenant, deleteTenant } = useApp();
  const [keyword, setKeyword] = useState('');
  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', quota: '100000', permissions: ['短剧创作', '漫剧创作'], adminPhone: '', adminName: '' });

  const filtered = tenants.filter((t) => t.name.includes(keyword));

  const openCreate = () => {
    setEditId(null);
    setForm({ name: '', quota: '100000', permissions: ['短剧创作', '漫剧创作'], adminPhone: '', adminName: '' });
    setOpen(true);
  };

  const openEdit = (id: string) => {
    const t = tenants.find((x) => x.id === id);
    if (!t) return;
    setEditId(id);
    setForm({ name: t.name, quota: String(t.quota), permissions: t.permissions, adminPhone: t.tenantAdminPhone ?? '', adminName: t.tenantAdminName ?? '' });
    setOpen(true);
  };

  const handleSubmit = async () => {
    if (!form.name.trim()) return;
    if (editId) {
      await updateTenant(editId, {
        name: form.name.trim(), quota: Number(form.quota), permissions: form.permissions,
        tenantAdminPhone: form.adminPhone.trim() || undefined, tenantAdminName: form.adminName.trim() || undefined,
      });
    } else {
      await addTenant({
        name: form.name.trim(), status: 'enabled', quota: Number(form.quota), permissions: form.permissions,
        tenantAdminPhone: form.adminPhone.trim() || undefined, tenantAdminName: form.adminName.trim() || undefined,
      });
    }
    setOpen(false);
  };

  const togglePermission = (p: string) => {
    setForm((f) => ({
      ...f,
      permissions: f.permissions.includes(p) ? f.permissions.filter((x) => x !== p) : [...f.permissions, p],
    }));
  };

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold text-balance">租户管理</h1>
          <p className="text-sm text-muted-foreground mt-1">
            多租户数据 / 权限 / 配置完全隔离 · 共 {tenants.length} 个租户
          </p>
        </div>
        <Button onClick={openCreate} className="shrink-0"><Plus className="h-4 w-4 mr-2" />创建租户</Button>
      </div>

      {/* 概览 */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { icon: Building2, label: '总租户数', value: tenants.length },
          { icon: Users, label: '总用户数', value: tenants.reduce((s, t) => s + t.userCount, 0) },
          { icon: CheckCircle2, label: '启用中', value: tenants.filter((t) => t.status === 'enabled').length },
          { icon: XCircle, label: '已禁用', value: tenants.filter((t) => t.status === 'disabled').length },
        ].map((s, i) => (
          <Card key={i} className="shadow-card">
            <CardContent className="flex items-center gap-3 p-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-primary/30 text-primary">
                <s.icon className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs text-muted-foreground">{s.label}</div>
                <div className="text-lg font-bold font-mono">{s.value}</div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* 搜索 */}
      <div className="relative max-w-sm">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索租户名称…" className="pl-8" />
      </div>

      {/* 租户列表 */}
      <Card className="shadow-card">
        <CardContent className="p-0">
          <div className="w-full max-w-full overflow-x-auto bg-card">
            <Table className="[&>div]:max-w-full">
              <TableHeader>
                <TableRow>
                  <TableHead className="whitespace-nowrap">租户名称</TableHead>
                  <TableHead className="whitespace-nowrap">状态</TableHead>
                  <TableHead className="whitespace-nowrap">积分配额（已用 / 总量）</TableHead>
                  <TableHead className="whitespace-nowrap">用户数</TableHead>
                  <TableHead className="whitespace-nowrap">项目数</TableHead>
                  <TableHead className="whitespace-nowrap">权限</TableHead>
                  <TableHead className="whitespace-nowrap">创建时间</TableHead>
                  <TableHead className="whitespace-nowrap">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell className="whitespace-nowrap font-medium">{t.name}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Badge variant="outline" className={t.status === 'enabled' ? 'border-success/60 text-success' : 'border-destructive/60 text-destructive'}>
                        {t.status === 'enabled' ? '启用' : '禁用'}
                      </Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap w-56">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 min-w-[80px]">
                          <Progress value={Math.min(100, (t.usedQuota / t.quota) * 100)} className="h-1.5" />
                        </div>
                        <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                          {(t.usedQuota / 1000).toFixed(1)}k/{(t.quota / 1000).toFixed(0)}k
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-xs">{t.userCount}</TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-xs">{t.projectCount}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div className="flex flex-wrap gap-1 max-w-[200px]">
                        {t.permissions.slice(0, 2).map((p) => (
                          <Badge key={p} variant="secondary" className="text-[10px]">{p}</Badge>
                        ))}
                        {t.permissions.length > 2 && <Badge variant="secondary" className="text-[10px]">+{t.permissions.length - 2}</Badge>}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground">{t.createdAt.split(' ')[0]}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => openEdit(t.id)}>编辑</Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 text-xs"
                          onClick={() => updateTenant(t.id, { status: t.status === 'enabled' ? 'disabled' : 'enabled' })}
                        >
                          {t.status === 'enabled' ? '禁用' : '启用'}
                        </Button>
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive" aria-label="删除租户">
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
                            <AlertDialogHeader>
                              <AlertDialogTitle>确认删除租户「{t.name}」？</AlertDialogTitle>
                              <AlertDialogDescription>
                                该租户下所有数据（用户 / 项目 / 积分 / 配置）将被永久删除，不可恢复。
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>取消</AlertDialogCancel>
                              <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => deleteTenant(t.id)}>
                                确认删除
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      {/* 创建/编辑弹窗 */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editId ? '编辑租户' : '创建新租户'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="tenant-name">租户名称</Label>
              <Input id="tenant-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例如：星芒传媒" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="tenant-quota">积分配额</Label>
              <Input id="tenant-quota" type="number" min={1000} value={form.quota} onChange={(e) => setForm({ ...form, quota: e.target.value })} />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="tenant-admin-phone">租户管理员手机号</Label>
                <Input id="tenant-admin-phone" inputMode="numeric" maxLength={11} value={form.adminPhone}
                  onChange={(e) => setForm({ ...form, adminPhone: e.target.value.replace(/\D/g, '') })}
                  placeholder="用于登录租户子后台" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="tenant-admin-name">租户管理员姓名</Label>
                <Input id="tenant-admin-name" value={form.adminName}
                  onChange={(e) => setForm({ ...form, adminName: e.target.value })}
                  placeholder="例如：李明" />
              </div>
              <p className="text-[10px] text-muted-foreground">该租户下所有用户可消耗的积分总额</p>
            </div>
            <div className="space-y-2">
              <Label className="flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5" />权限分配</Label>
              <div className="grid grid-cols-2 gap-2">
                {ALL_PERMISSIONS.map((p) => (
                  <label key={p} className="flex items-center space-x-2 rounded-md border border-border p-2.5 text-xs cursor-pointer hover:bg-muted min-h-11">
                    <Checkbox checked={form.permissions.includes(p)} onCheckedChange={() => togglePermission(p)} />
                    <span>{p}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>取消</Button>
            <Button onClick={handleSubmit} disabled={!form.name.trim()}>{editId ? '保存修改' : '创建租户'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};
