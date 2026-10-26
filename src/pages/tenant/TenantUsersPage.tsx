/* 租户用户管理 */
import React, { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Coins, Eye, Film, Plus, UserPlus, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { api } from '@/services/api';
import type { TenantUser } from '@/types';

export const TenantUsersPage: React.FC = () => {
  const [users, setUsers] = useState<TenantUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [detailUser, setDetailUser] = useState<TenantUser | null>(null);

  const load = () => {
    setLoading(true);
    api.tenantUsers().then((r) => setUsers(r.users)).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const toggleStatus = async (u: TenantUser) => {
    const next = u.status === 'active' ? 'disabled' : 'active';
    try {
      await api.tenantSetUserStatus(u.id, next);
      toast.success(next === 'active' ? '已启用' : '已禁用');
      load();
    } catch (e) {
      toast.error((e as Error).message || '操作失败');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">用户管理</h1>
          <p className="text-sm text-muted-foreground">管理本租户用户、积分与状态</p>
        </div>
        <AddUserDialog open={addOpen} onOpenChange={setAddOpen} onCreated={load} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Users className="h-4 w-4 text-primary" />用户列表（{users.length}）
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="w-full max-w-full overflow-x-auto bg-card">
            <Table className="[&>div]:max-w-full">
              <TableHeader>
                <TableRow>
                  <TableHead className="whitespace-nowrap">用户名</TableHead>
                  <TableHead className="whitespace-nowrap">昵称</TableHead>
                  <TableHead className="whitespace-nowrap">手机号</TableHead>
                  <TableHead className="whitespace-nowrap">积分余额</TableHead>
                  <TableHead className="whitespace-nowrap">状态</TableHead>
                  <TableHead className="whitespace-nowrap">注册时间</TableHead>
                  <TableHead className="whitespace-nowrap text-right">操作</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow><TableCell colSpan={7} className="text-center py-8 text-muted-foreground">加载中…</TableCell></TableRow>
                ) : users.length === 0 ? (
                  <TableRow><TableCell colSpan={7} className="text-center py-8 text-muted-foreground">暂无用户</TableCell></TableRow>
                ) : users.map((u) => (
                  <TableRow key={u.id}>
                    <TableCell className="whitespace-nowrap font-medium">{u.username}</TableCell>
                    <TableCell className="whitespace-nowrap">{u.nickname || '-'}</TableCell>
                    <TableCell className="whitespace-nowrap">{u.phone || '-'}</TableCell>
                    <TableCell className="whitespace-nowrap font-mono">{Number(u.credits).toLocaleString()}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Badge variant={u.status === 'active' ? 'default' : 'secondary'}>
                        {u.status === 'active' ? '启用' : '禁用'}
                      </Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {u.created_at ? new Date(u.created_at).toLocaleDateString() : '-'}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      <div className="flex items-center justify-end gap-1">
                        <AdjustCreditsDialog user={u} onDone={load} />
                        <Button variant="ghost" size="sm" onClick={() => setDetailUser(u)}>
                          <Eye className="h-4 w-4" />
                        </Button>
                        <Button variant="outline" size="sm" onClick={() => toggleStatus(u)}>
                          {u.status === 'active' ? '禁用' : '启用'}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <UserDetailDialog user={detailUser} onClose={() => setDetailUser(null)} />
    </div>
  );
};

/* 添加用户 */
const AddUserDialog: React.FC<{ open: boolean; onOpenChange: (v: boolean) => void; onCreated: () => void }> = ({ open, onOpenChange, onCreated }) => {
  const [phone, setPhone] = useState('');
  const [nickname, setNickname] = useState('');
  const [credits, setCredits] = useState('0');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    if (!/^1[3-9]\d{9}$/.test(phone)) { toast.error('手机号格式不正确'); return; }
    if (password.length < 6) { toast.error('初始密码至少 6 位'); return; }
    setSubmitting(true);
    try {
      await api.tenantAddUser({ phone, nickname, initialCredits: Number(credits) || 0, password });
      toast.success('用户添加成功');
      onOpenChange(false);
      setPhone(''); setNickname(''); setCredits('0'); setPassword('');
      onCreated();
    } catch (e) {
      toast.error((e as Error).message || '添加失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button><UserPlus className="h-4 w-4 mr-2" />添加用户</Button>
      </DialogTrigger>
      <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-md">
        <DialogHeader><DialogTitle>添加用户</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>手机号</Label>
            <Input inputMode="numeric" maxLength={11} value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))} placeholder="请输入手机号" />
          </div>
          <div className="space-y-2">
            <Label>昵称</Label>
            <Input value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="可选" />
          </div>
          <div className="space-y-2">
            <Label>初始积分</Label>
            <Input inputMode="numeric" value={credits} onChange={(e) => setCredits(e.target.value.replace(/\D/g, ''))} placeholder="0" />
          </div>
          <div className="space-y-2">
            <Label>初始密码</Label>
            <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="至少 6 位" />
          </div>
          <Button className="w-full" onClick={submit} disabled={submitting}>
            {submitting ? '添加中…' : '确认添加'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

/* 调整积分 */
const AdjustCreditsDialog: React.FC<{ user: TenantUser; onDone: () => void }> = ({ user, onDone }) => {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [remark, setRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    const n = Number(amount);
    if (!Number.isFinite(n) || n === 0) { toast.error('请输入非零的积分数'); return; }
    setSubmitting(true);
    try {
      const res = await api.tenantAdjustCredits(user.id, Math.round(n), remark);
      toast.success(`调整成功，当前余额 ${res.balance}`);
      setOpen(false);
      setAmount(''); setRemark('');
      onDone();
    } catch (e) {
      toast.error((e as Error).message || '调整失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm"><Coins className="h-4 w-4" /></Button>
      </DialogTrigger>
      <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-md">
        <DialogHeader><DialogTitle>调整积分 - {user.nickname || user.username}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>调整积分数（正数增加，负数减少）</Label>
            <Input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="如 100 或 -50" />
          </div>
          <div className="space-y-2">
            <Label>备注</Label>
            <Input value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="可选" />
          </div>
          <Button className="w-full" onClick={submit} disabled={submitting}>
            {submitting ? '调整中…' : '确认调整'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

/* 用户详情 */
const UserDetailDialog: React.FC<{ user: TenantUser | null; onClose: () => void }> = ({ user, onClose }) => {
  const [projects, setProjects] = useState<{ id: string; name: string; type: string; status: string; created_at: string }[]>([]);
  const [loadingP, setLoadingP] = useState(false);

  useEffect(() => {
    if (!user) return;
    setLoadingP(true);
    api.tenantUserProjects(user.id).then((r) => setProjects(r.projects)).catch(() => {}).finally(() => setLoadingP(false));
  }, [user]);

  if (!user) return null;

  return (
    <Dialog open={!!user} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-lg">
        <DialogHeader><DialogTitle>用户详情</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div><span className="text-muted-foreground">用户名：</span>{user.username}</div>
            <div><span className="text-muted-foreground">昵称：</span>{user.nickname || '-'}</div>
            <div><span className="text-muted-foreground">手机号：</span>{user.phone || '-'}</div>
            <div><span className="text-muted-foreground">积分：</span>{Number(user.credits).toLocaleString()}</div>
            <div><span className="text-muted-foreground">状态：</span>{user.status === 'active' ? '启用' : '禁用'}</div>
            <div><span className="text-muted-foreground">注册：</span>{user.created_at ? new Date(user.created_at).toLocaleDateString() : '-'}</div>
          </div>
          <div>
            <div className="mb-2 flex items-center gap-2 text-sm font-medium">
              <Film className="h-4 w-4 text-primary" />用户项目（{projects.length}）
            </div>
            {loadingP ? (
              <p className="text-sm text-muted-foreground">加载中…</p>
            ) : projects.length === 0 ? (
              <p className="text-sm text-muted-foreground">暂无项目</p>
            ) : (
              <div className="w-full max-w-full overflow-x-auto rounded-md border border-border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="whitespace-nowrap">项目名</TableHead>
                      <TableHead className="whitespace-nowrap">类型</TableHead>
                      <TableHead className="whitespace-nowrap">状态</TableHead>
                      <TableHead className="whitespace-nowrap">创建时间</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {projects.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className="whitespace-nowrap font-medium">{p.name}</TableCell>
                        <TableCell className="whitespace-nowrap">{p.type}</TableCell>
                        <TableCell className="whitespace-nowrap">{p.status}</TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">{new Date(p.created_at).toLocaleDateString()}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};