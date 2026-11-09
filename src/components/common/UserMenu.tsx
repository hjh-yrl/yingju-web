/* 顶栏个人信息卡片：头像+昵称+等级+积分入口，点击展开下拉面板 */
import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Coins,
  Crown,
  FolderKanban,
  Gift,
  LayoutDashboard,
  LogOut,
  Moon,
  Settings,
  ShieldCheck,
  Sun,
  UserSquare,
  Wallet,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useApp } from '@/contexts/AppContext';
import { useTheme } from '@/contexts/ThemeContext';
import { cn } from '@/lib/utils';

const MEMBER_LABEL: Record<string, string> = {
  L1: '普通会员', L2: '白银会员', L3: '黄金会员', L4: '铂金会员', L5: '钻石会员',
};

const avatarColor = (name: string) => {
  const colors = ['bg-primary', 'bg-accent', 'bg-chart-2', 'bg-chart-3', 'bg-chart-4'];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = name.charCodeAt(i) + ((h << 5) - h);
  return colors[Math.abs(h) % colors.length];
};

export const UserMenu: React.FC = () => {
  const { currentUser, pointsTotals, logout } = useApp();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const isDark = theme === 'dark';

  if (!currentUser) {
    return (
      <Link to="/login">
        <Button variant="outline" size="sm" className="shrink-0">
          登录 / 注册
        </Button>
      </Link>
    );
  }

  const name = currentUser.nickname || currentUser.username;
  const memberLabel = MEMBER_LABEL[currentUser.memberLevel ?? 'L1'] ?? '普通会员';
  const isTenantAdmin = currentUser.role === 'tenant_admin';
  /* [v134] 累计值取服务端聚合（明细只回最近 200 条，求和会失真） */
  const recharge = pointsTotals.recharge;
  const consume = pointsTotals.consume;

  const handleLogout = () => {
    logout();
    navigate(isTenantAdmin ? '/tenant/login' : '/login');
  };

  /* [v194-UI] 用户优化点①：原左侧导航的「积分管理」「个人设置」移入本弹窗。
     顺带把与上方「统计」区重复的两项（充值/兑换码核销）收敛掉，避免同一条目出现两次：
       · 积分管理 → /credits（充值/流水/兑换码核销都在该页内）
       · 个人设置 → /settings
     保留「我的项目」作为回首页入口。 */
  const entries = isTenantAdmin
    ? [
        { icon: LayoutDashboard, label: '租户仪表盘', to: '/tenant/dashboard' },
        { icon: Wallet, label: '用户管理', to: '/tenant/users' },
        { icon: Gift, label: '兑换码管理', to: '/tenant/codes' },
      ]
    : [
        /* [v300] 我的形象：用户自己上传口播用的脸。放第一项 —— 侧边栏已整体下线，
           用户弹窗是唯一入口，埋在「积分/设置」后面等于没有。 */
        { icon: UserSquare, label: '我的形象', to: '/portraits' },
        { icon: Coins, label: '积分管理', to: '/credits' },
        { icon: Settings, label: '个人设置', to: '/settings' },
        { icon: FolderKanban, label: '我的项目', to: '/' },
      ];

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-2 rounded-full border border-border bg-card px-2 py-1 pr-3 transition-shadow hover:shadow-md"
        >
          <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold text-primary-foreground', avatarColor(name))}>
            {name.slice(0, 1).toUpperCase()}
          </span>
          <span className="hidden sm:flex flex-col items-start leading-tight min-w-0">
            <span className="flex items-center gap-1 text-sm font-semibold truncate max-w-[8rem]">
              {name}
              {isTenantAdmin ? (
                <ShieldCheck className="h-3.5 w-3.5 text-primary shrink-0" />
              ) : (
                <Crown className="h-3 w-3 text-accent shrink-0" />
              )}
            </span>
            <span className="text-[10px] text-muted-foreground truncate max-w-[8rem]">
              {isTenantAdmin ? (currentUser.tenantName || '租户管理员') : memberLabel}
            </span>
          </span>
          <span className="flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-mono text-primary shrink-0">
            <Coins className="h-3 w-3" />
            {currentUser.credits.toLocaleString()}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-0">
        {/* 头部 */}
        <div className="flex items-center gap-3 p-4">
          <span className={cn('flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-lg font-bold text-primary-foreground', avatarColor(name))}>
            {name.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-bold truncate">
              {name}
              {isTenantAdmin ? (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium text-primary shrink-0">
                  <ShieldCheck className="h-2.5 w-2.5" />租户管理员
                </span>
              ) : (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-accent/15 px-1.5 py-0.5 text-[10px] font-medium text-accent shrink-0">
                  <Crown className="h-2.5 w-2.5" />{memberLabel}
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground truncate">
              {isTenantAdmin ? (currentUser.tenantName || '租户管理员') : `@${currentUser.username}`}
            </p>
          </div>
        </div>
        <Separator />
        {/* 统计 */}
        <div className="grid grid-cols-3 divide-x divide-border">
          <div className="px-2 py-3 text-center">
            <p className="text-sm font-bold text-primary">{currentUser.credits.toLocaleString()}</p>
            <p className="text-[10px] text-muted-foreground">可用积分</p>
          </div>
          <div className="px-2 py-3 text-center">
            <p className="text-sm font-bold">{recharge.toLocaleString()}</p>
            <p className="text-[10px] text-muted-foreground">累计充值</p>
          </div>
          <div className="px-2 py-3 text-center">
            <p className="text-sm font-bold">{consume.toLocaleString()}</p>
            <p className="text-[10px] text-muted-foreground">累计消耗</p>
          </div>
        </div>
        <Separator />
        {/* 快捷入口 */}
        <div className="p-2">
          {entries.map((e) => (
            <Link
              key={e.label}
              to={e.to}
              className="flex items-center gap-3 rounded-md px-3 py-2 text-sm text-foreground transition-colors hover:bg-muted"
            >
              <e.icon className="h-4 w-4 text-muted-foreground shrink-0" />
              <span>{e.label}</span>
            </Link>
          ))}
          <button
            type="button"
            onClick={toggleTheme}
            className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm text-foreground transition-colors hover:bg-muted"
          >
            {isDark ? <Sun className="h-4 w-4 text-muted-foreground shrink-0" /> : <Moon className="h-4 w-4 text-muted-foreground shrink-0" />}
            <span>{isDark ? '切换到亮色模式' : '切换到暗色模式'}</span>
          </button>
        </div>
        <Separator />
        <div className="p-2">
          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm text-destructive transition-colors hover:bg-destructive/10"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            <span>退出登录</span>
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
};