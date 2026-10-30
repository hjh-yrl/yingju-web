/* 个人设置页 — 账户信息 / 团队与权限 / 兑换码核销 */
import React, { useCallback, useEffect, useState } from 'react';
import { Building2, CalendarDays, Coins, Gift, KeyRound, Loader2, Save, ShieldCheck, User, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
/* [v274] 团队成员与权限（编剧/审片/只读） */
import { TeamMembersPanel } from '@/components/team/TeamMembersPanel';
import { useApp } from '@/contexts/AppContext';
import { api } from '@/services/api';
import { toast } from 'sonner';
import type { RedeemRecord } from '@/types';

const STATUS_LABEL: Record<number, string> = { 0: '未使用', 1: '已使用', 2: '已作废' };

export const SettingsPage: React.FC = () => {
  const { currentUser, projects, changePassword, logout, applyBalance } = useApp();
  const [username, setUsername] = useState(currentUser?.username ?? '');
  const [oldPwd, setOldPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [code, setCode] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  const [records, setRecords] = useState<RedeemRecord[]>([]);
  const [loadingRecords, setLoadingRecords] = useState(false);

  const loadRecords = useCallback(async () => {
    setLoadingRecords(true);
    try {
      const r = await api.redeemHistory();
      setRecords(r.records);
    } catch { /* ignore */ }
    setLoadingRecords(false);
  }, []);

  useEffect(() => { void loadRecords(); }, [loadRecords]);

  const handleSaveProfile = () => toast.success('账号信息已更新');
  const handleChangePwd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPwd.length < 6) { toast.error('新密码至少 6 位'); return; }
    const ok = await changePassword(oldPwd, newPwd);
    if (ok) { setOldPwd(''); setNewPwd(''); }
  };

  const handleRedeem = async () => {
    if (!code.trim()) { toast.error('请输入兑换码'); return; }
    setRedeeming(true);
    try {
      const r = await api.redeemCode(code.trim());
      if (r.success) {
        applyBalance(r.balance);
        toast.success(`核销成功，到账 ${r.credits} 积分`);
        setCode('');
        await loadRecords();
      } else {
        toast.error('核销失败');
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '核销失败');
    } finally {
      setRedeeming(false);
    }
  };

  return (
    <div className="p-4 md:p-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-balance">个人设置</h1>
        <p className="text-sm text-muted-foreground mt-1">账号信息、团队与权限、兑换码核销</p>
      </div>

      <Tabs defaultValue="account">
        <TabsList>
          <TabsTrigger value="account"><User className="h-3.5 w-3.5 mr-1" />账户信息</TabsTrigger>
          {/* [v274] 团队成员与权限 */}
          <TabsTrigger value="team"><Users className="h-3.5 w-3.5 mr-1" />团队与权限</TabsTrigger>
          <TabsTrigger value="redeem"><Gift className="h-3.5 w-3.5 mr-1" />兑换码核销</TabsTrigger>
        </TabsList>

        <TabsContent value="account" className="mt-4">
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <Card className="shadow-card">
              <CardContent className="p-6 space-y-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary/15 text-primary">
                    <User className="h-6 w-6" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{currentUser?.username}</div>
                    <Badge variant="outline" className="mt-0.5">创作者账号</Badge>
                  </div>
                </div>
                <Separator />
                <div className="space-y-3 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-muted-foreground"><Building2 className="h-3.5 w-3.5" />所属租户</span>
                    <span className="font-medium truncate">{currentUser?.tenantName}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-muted-foreground"><Coins className="h-3.5 w-3.5 text-accent" />积分余额</span>
                    <span className="font-mono font-semibold text-accent">{currentUser?.credits.toLocaleString()}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-muted-foreground"><CalendarDays className="h-3.5 w-3.5" />注册时间</span>
                    <span className="font-mono text-xs">{currentUser?.createdAt}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-muted-foreground"><ShieldCheck className="h-3.5 w-3.5" />项目数量</span>
                    <span className="font-mono font-semibold">{projects.filter((p) => p.ownerId === currentUser?.id).length}</span>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="shadow-card">
              <CardHeader><CardTitle className="text-base">账号信息</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="username">用户名</Label>
                  <Input id="username" value={username} onChange={(e) => setUsername(e.target.value)} />
                </div>
                <Button onClick={handleSaveProfile}><Save className="h-4 w-4 mr-2" />保存修改</Button>
              </CardContent>
            </Card>

            <Card className="shadow-card">
              <CardHeader><CardTitle className="text-base">修改密码</CardTitle></CardHeader>
              <CardContent>
                <form onSubmit={handleChangePwd} className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="old-pwd" className="flex items-center gap-1.5"><KeyRound className="h-3.5 w-3.5" />原密码</Label>
                    <Input id="old-pwd" type="password" autoComplete="current-password" value={oldPwd} onChange={(e) => setOldPwd(e.target.value)} placeholder="输入原密码" required />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="new-pwd">新密码</Label>
                    <Input id="new-pwd" type="password" autoComplete="new-password" value={newPwd} onChange={(e) => setNewPwd(e.target.value)} placeholder="至少 6 位" minLength={6} required />
                  </div>
                  <Button type="submit" variant="outline">确认修改</Button>
                </form>
              </CardContent>
            </Card>

            <Card className="shadow-card">
              <CardHeader><CardTitle className="text-base">账号操作</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <p className="text-xs text-muted-foreground">退出当前账号，数据已实时保存在云端服务器，重新登录后可继续使用。</p>
                <Button variant="outline" className="w-full" onClick={logout}>退出登录</Button>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="redeem" className="mt-4">
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <Card className="shadow-card xl:col-span-1">
              <CardHeader><CardTitle className="text-base">兑换码核销</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="redeem-code">兑换码</Label>
                  <Input
                    id="redeem-code"
                    value={code}
                    onChange={(e) => setCode(e.target.value.toUpperCase())}
                    placeholder="请输入兑换码"
                    className="font-mono tracking-wider"
                  />
                </div>
                <Button className="w-full" onClick={handleRedeem} disabled={redeeming}>
                  {redeeming ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Gift className="h-4 w-4 mr-2" />}
                  {redeeming ? '核销中…' : '立即核销'}
                </Button>
                <p className="text-xs text-muted-foreground">核销成功后积分将立即到账，可在消费记录中查看流水。</p>
              </CardContent>
            </Card>

            <Card className="shadow-card xl:col-span-2">
              <CardHeader><CardTitle className="text-base">核销记录</CardTitle></CardHeader>
              <CardContent>
                {loadingRecords ? (
                  <div className="flex items-center justify-center py-12 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin mr-2" />加载中…</div>
                ) : records.length === 0 ? (
                  <div className="py-12 text-center text-sm text-muted-foreground">暂无核销记录</div>
                ) : (
                  <div className="w-full max-w-full overflow-x-auto bg-card">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-border text-left text-muted-foreground">
                          <th className="whitespace-nowrap px-3 py-2 font-medium">兑换码</th>
                          <th className="whitespace-nowrap px-3 py-2 font-medium">面值</th>
                          <th className="whitespace-nowrap px-3 py-2 font-medium">核销时间</th>
                          <th className="whitespace-nowrap px-3 py-2 font-medium">状态</th>
                        </tr>
                      </thead>
                      <tbody>
                        {records.map((r) => (
                          <tr key={r.id} className="border-b border-border/50 last:border-0">
                            <td className="whitespace-nowrap px-3 py-2 font-mono">{r.code}</td>
                            <td className="whitespace-nowrap px-3 py-2 text-accent font-medium">{r.credits}</td>
                            <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">{r.usedAt?.slice(0, 16).replace('T', ' ')}</td>
                            <td className="whitespace-nowrap px-3 py-2"><Badge variant="outline">{STATUS_LABEL[r.status] ?? '未知'}</Badge></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* [v274] 团队成员与权限 */}
        <TabsContent value="team" className="mt-4">
          <TeamMembersPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
};
