/* 租户子后台布局 */
import React, { useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Boxes, ChartColumn, LogOut, Menu, ShieldCheck, Ticket, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Separator } from '@/components/ui/separator';
import { UserMenu } from '@/components/common/UserMenu';
import { useApp } from '@/contexts/AppContext';
import { cn } from '@/lib/utils';

const NAV = [
  { to: '/tenant/dashboard', label: '仪表盘', icon: ChartColumn },
  { to: '/tenant/users', label: '用户管理', icon: Users },
  { to: '/tenant/models', label: '模型管理', icon: Boxes },
  { to: '/tenant/asset-review', label: '资产审核', icon: ShieldCheck },
  { to: '/tenant/codes', label: '兑换码管理', icon: Ticket },
  { to: '/tenant/stats', label: '数据统计', icon: ShieldCheck },
];

export const TenantLayout: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const [open, setOpen] = useState(false);
  const { logout, currentUser } = useApp();
  const location = useLocation();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate('/tenant/login');
  };

  const NavList = ({ onNavigate }: { onNavigate?: () => void }) => (
    <nav className="flex flex-col gap-1 px-3">
      {NAV.map((item) => {
        const active = location.pathname.startsWith(item.to);
        return (
          <Link
            key={item.to}
            to={item.to}
            onClick={onNavigate}
            className={cn(
              'flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-medium transition-colors min-h-12',
              active
                ? 'bg-sidebar-accent text-sidebar-accent-foreground border-l-2 border-primary'
                : 'text-sidebar-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground'
            )}
          >
            <item.icon className="h-4 w-4 shrink-0" />
            <span className="truncate">{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );

  const Brand = () => (
    <Link to="/tenant/dashboard" className="flex items-center gap-2.5 px-5 py-5 shrink-0">
      <div className="flex h-9 w-9 items-center justify-center rounded-md bg-primary text-primary-foreground">
        <ShieldCheck className="h-5 w-5" />
      </div>
      <div className="min-w-0">
        <div className="text-base font-bold tracking-wide gradient-text">映剧AI · 租户管理</div>
        <div className="text-[10px] text-muted-foreground truncate">租户管理控制台</div>
      </div>
    </Link>
  );

  return (
    <div className="flex min-h-screen w-full">
      <aside className="hidden md:flex flex-col w-64 shrink-0 border-r border-sidebar-border bg-sidebar min-h-screen">
        <Brand />
        <Separator />
        <NavList />
        <div className="mt-auto p-4">
          <Button variant="outline" className="w-full" onClick={handleLogout}>
            <LogOut className="h-4 w-4 mr-2" /> 退出控制台
          </Button>
        </div>
      </aside>

      <div className="flex-1 min-w-0 overflow-x-hidden flex flex-col">
        <header className="sticky top-0 z-40 flex items-center gap-3 border-b border-border bg-background/80 backdrop-blur px-4 md:px-6 h-16 shrink-0">
          <Button
            variant="ghost"
            size="icon"
            className="md:hidden shrink-0"
            onClick={() => setOpen(true)}
            aria-label="打开菜单"
          >
            <Menu className="h-5 w-5" />
          </Button>
          <div className="flex-1 min-w-0 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary shrink-0 hidden md:block" />
            <span className="text-sm font-semibold truncate">
              {currentUser?.tenantName ?? '租户'} · 租户管理控制台
            </span>
          </div>
          <UserMenu />
        </header>

        <main className="flex-1 min-w-0 p-4 md:p-6">
          {children ?? <Outlet />}
        </main>
      </div>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="bg-sidebar w-72 p-0">
          <SheetTitle className="sr-only">租户管理菜单</SheetTitle>
          <Brand />
          <Separator />
          <NavList onNavigate={() => setOpen(false)} />
          <div className="mt-auto p-4">
            <Button variant="outline" className="w-full" onClick={handleLogout}>
              <LogOut className="h-4 w-4 mr-2" /> 退出控制台
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
};