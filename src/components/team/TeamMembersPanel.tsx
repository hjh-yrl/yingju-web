/* [v274] 团队成员与权限面板：邀请成员、改角色、移除成员
 *
 * 交互原则（对齐项目风格）：点了立即生效、列表自己刷新，不弹成功提示；
 * 只有失败才报错。删除成员不可逆 → 走确认弹窗。
 */
import { Crown, Loader2, ShieldCheck, Trash2, UserPlus, Users } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useApp } from '@/contexts/AppContext';
import { api } from '@/services/api';
import type { TeamMemberDto, TeamMembersResp, TeamRole } from '@/types';

const ROLE_LABEL: Record<TeamRole, string> = {
  owner: '所有者',
  writer: '编剧',
  reviewer: '审片',
  viewer: '只读',
};

/** 角色一句话说明——太长没人看，放在下拉里当副标题也不行，这里只在列表里当 title 提示 */
const ROLE_HINT: Record<TeamRole, string> = {
  owner: '可管理成员、删除项目',
  writer: '可改剧本/分镜/资产，可触发生成',
  reviewer: '可看全部内容 + 审核，不能改文字、不能触发生成',
  viewer: '只能看和导出，不能做任何修改',
};

export function TeamMembersPanel() {
  const { currentUser } = useApp();
  const [data, setData] = useState<TeamMembersResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [account, setAccount] = useState('');
  const [inviteRole, setInviteRole] = useState<TeamRole>('writer');
  const [inviting, setInviting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api.teamMembers());
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '团队成员加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleInvite = async () => {
    const acc = account.trim();
    if (!acc) return;
    setInviting(true);
    try {
      await api.inviteTeamMember(acc, inviteRole);
      setAccount('');
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '邀请失败');
    } finally {
      setInviting(false);
    }
  };

  const handleRoleChange = async (m: TeamMemberDto, role: TeamRole) => {
    setBusyId(m.id);
    try {
      await api.updateTeamMemberRole(m.id, role);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '角色修改失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (m: TeamMemberDto) => {
    setBusyId(m.id);
    try {
      await api.removeTeamMember(m.id);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '移除失败');
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground justify-center">
        <Loader2 className="h-4 w-4 animate-spin" /> 正在加载团队成员
      </div>
    );
  }

  const members = data?.members ?? [];
  const canManage = data?.canManage ?? false;
  const myRole = data?.myRole ?? 'viewer';

  return (
    <div className="space-y-4">
      <Card className="shadow-card">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Users className="h-4 w-4 text-primary" />
            团队成员
            <span className="text-xs font-normal text-muted-foreground">
              共 {members.length} 人 · 我的角色：{ROLE_LABEL[myRole]}
            </span>
          </CardTitle>
          <p className="text-xs text-muted-foreground leading-relaxed">
            加入团队即可访问团队下的<b>全部项目</b>。角色决定能做什么：编剧可改内容并触发生成，
            审片可审核但不能改，只读只能查看和导出。
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          {canManage && (
            <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border bg-muted/30 p-3">
              <div className="flex-1 min-w-[200px]">
                <Label htmlFor="team-invite-account" className="text-xs text-muted-foreground">
                  手机号或用户名（对方需已注册）
                </Label>
                <Input
                  id="team-invite-account"
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleInvite();
                  }}
                  placeholder="例如 13800001111 或 u_8874_ftsw"
                  className="mt-1 h-9"
                />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">角色</Label>
                <Select value={inviteRole} onValueChange={(v) => setInviteRole(v as TeamRole)}>
                  <SelectTrigger className="mt-1 h-9 w-[120px]" aria-label="邀请角色">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="writer">编剧</SelectItem>
                    <SelectItem value="reviewer">审片</SelectItem>
                    <SelectItem value="viewer">只读</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button onClick={handleInvite} disabled={inviting || !account.trim()} className="h-9">
                {inviting ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <UserPlus className="h-3.5 w-3.5 mr-1" />}
                邀请
              </Button>
            </div>
          )}

          {members.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              团队里还没有其他人。邀请同事后，他们会自动看到团队下的全部项目。
            </p>
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {members.map((m) => {
                const isMe = m.userId === currentUser?.id;
                return (
                  <div key={m.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">{m.nickname || m.username}</span>
                        {isMe && <Badge variant="outline" className="shrink-0 text-[10px] px-1.5 py-0">我</Badge>}
                        {m.role === 'owner' && <Crown className="h-3.5 w-3.5 shrink-0 text-amber-500" />}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-muted-foreground">
                        {m.username}
                        {m.phone ? ` · ${m.phone}` : ''}
                        {m.joinedAt ? ` · ${m.joinedAt} 加入` : ''}
                      </div>
                    </div>

                    {/* 所有者角色不允许在这里改（改了就没人能管团队）；其余按权限可改 */}
                    {canManage && m.role !== 'owner' ? (
                      <div className="flex items-center gap-1.5">
                        <Select
                          value={m.role}
                          onValueChange={(v) => handleRoleChange(m, v as TeamRole)}
                          disabled={busyId === m.id}
                        >
                          <SelectTrigger className="h-8 w-[100px] text-xs" aria-label={`${m.nickname} 的角色`} title={ROLE_HINT[m.role]}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="writer">编剧</SelectItem>
                            <SelectItem value="reviewer">审片</SelectItem>
                            <SelectItem value="viewer">只读</SelectItem>
                          </SelectContent>
                        </Select>
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-destructive"
                              aria-label={`移除 ${m.nickname}`}
                              disabled={busyId === m.id}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent className="max-w-[calc(100%-2rem)] md:max-w-md">
                            <AlertDialogHeader>
                              <AlertDialogTitle>移除团队成员？</AlertDialogTitle>
                              <AlertDialogDescription>
                                移除后 {m.nickname || m.username} 将立即无法访问团队下的所有项目（其自己创建的项目不受影响）。
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>取消</AlertDialogCancel>
                              <AlertDialogAction
                                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                                onClick={() => handleRemove(m)}
                              >
                                移除
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </div>
                    ) : (
                      <Badge variant="outline" className="shrink-0" title={ROLE_HINT[m.role]}>
                        <ShieldCheck className="h-3 w-3 mr-1" />
                        {ROLE_LABEL[m.role]}
                      </Badge>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
