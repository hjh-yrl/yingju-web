/* 超级管理后台布局 */
import React, { useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  AudioLines,
  Blocks,
  Building2,
  ChartColumn,
  Cog,
  Cpu,
  Images,
  LogOut,
  Menu,
  Mic,
  ShieldCheck,
  Coins,
  Package,
  Ticket,
  ScrollText,
  Palette,
  FileCode2,
  Shirt,
  UserSquare,
  UserRound,
  Workflow,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Separator } from '@/components/ui/separator';
import { useApp } from '@/contexts/AppContext';
import { cn } from '@/lib/utils';

const NAV = [
  { to: '/admin/tenants', label: '租户管理', icon: Building2 },
  { to: '/admin/providers', label: '模型供应商', icon: Cpu },
  { to: '/admin/models', label: '模型目录', icon: Cog },
  { to: '/admin/asset-review', label: '资产审核', icon: Images },
  { to: '/admin/billing', label: '积分计费配置', icon: Coins },
  { to: '/admin/packages', label: '套餐配置', icon: Package },
  { to: '/admin/redemption-codes', label: '兑换码管理', icon: Ticket },
  { to: '/admin/third-party-logs', label: '请求日志', icon: ScrollText },
  /* [v78] 内容运营：系统风格库 + 任务提示词管理 */
  { to: '/admin/style-library', label: '系统风格库', icon: Palette },
  { to: '/admin/prompt-templates', label: '任务提示词管理', icon: FileCode2 },
  /* [v271] skill 库：一节点可挂多条内容方法论。必须紧挨「任务提示词管理」——
     两者是同一件事的两个维度，菜单里漏掉就是「功能存在但没人点得到」。 */
  { to: '/admin/skills', label: 'skill 库', icon: Blocks },
  /* [v236b] 系统音色库：用户端三处音色下拉的数据源（后台维护入口，必须和「系统风格库」并列） */
  { to: '/admin/voice-library', label: '音色库', icon: Mic },
  /* [v184] 剧本五阶段工作流（阶段顺序/开关/模型 + 各步提示词入口） */
  { to: '/admin/script-workflow', label: '剧本生成流程', icon: Workflow },
  /* [B6-需求3] 火山虚拟人像库配置 */
  { to: '/admin/volc-asset', label: '火山人像库', icon: UserSquare },
  /* [v292] 本地人像库：把火山预置人像拉回来转存成本地图。
     必须紧挨「火山人像库」——两者是同一件事的两端（推上去 / 拉下来），
     分开摆会让人以为重复而找不到。 */
  { to: '/admin/portrait-library', label: '本地人像库', icon: UserRound },
  /* [v308] 换装单品库：管「身上穿的」（服饰/发型/鞋子），与上面的「脸」配套。
     🔴 必须紧邻本地人像库 —— 换装 = 一张脸 + 一套行头，两个入口摆远了运营会漏掉一个；
     漏加这条菜单就是「功能存在但点不到」（v231/v293 都栽过）。 */
  { to: '/admin/look-library', label: '换装单品库', icon: Shirt },
  /* [v294] 语音合成配置：数字人口播 = 一张脸 + 一段声音，两个配置入口必须相邻。
     🔴 漏加菜单 = 功能存在但用户点不到（v293 就是只写了「请到后台配置」却无页面） */
  { to: '/admin/volc-tts', label: '语音合成配置', icon: AudioLines },
  { to: '/admin/stats', label: '数据统计', icon: ChartColumn },
  { to: '/admin/system', label: '系统设置', icon: ShieldCheck },
];

export const AdminLayout: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const [open, setOpen] = useState(false);
  const { logout } = useApp();
  const location = useLocation();
  const navigate = useNavigate();

  const handleLogout = () => {
    logout();
    navigate('/admin/login');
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
    <Link to="/admin/tenants" className="flex items-center gap-2.5 px-5 py-5 shrink-0">
      <div className="flex h-9 w-9 items-center justify-center rounded-md bg-primary text-primary-foreground">
        <ShieldCheck className="h-5 w-5" />
      </div>
      <div className="min-w-0">
        <div className="text-base font-bold tracking-wide gradient-text">映剧AI 控制台</div>
        <div className="text-[10px] text-muted-foreground truncate">超级管理后台</div>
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
            <LogOut className="h-4 w-4 mr-2" /> 退出管理后台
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
            <span className="text-sm font-semibold truncate">多租户数据 · 权限 · 配置完全隔离</span>
          </div>
          <Button variant="ghost" size="icon" onClick={handleLogout} className="shrink-0 md:hidden" aria-label="退出">
            <LogOut className="h-4 w-4" />
          </Button>
        </header>

        <main className="flex-1 min-w-0">
          {children ?? <Outlet />}
        </main>
      </div>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="bg-sidebar w-72 p-0">
          <SheetTitle className="sr-only">管理后台菜单</SheetTitle>
          <Brand />
          <Separator />
          <NavList onNavigate={() => setOpen(false)} />
          <div className="mt-auto p-4">
            <Button variant="outline" className="w-full" onClick={handleLogout}>
              <LogOut className="h-4 w-4 mr-2" /> 退出管理后台
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
};
