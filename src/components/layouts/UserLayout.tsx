/* v44 变更：①左导航可折叠(方案B，localStorage 默认折叠，hover tooltip)；②右任务栏可收起；③主内容包 ErrorBoundary；④顶栏任务图标 */
/* 用户前台布局: 侧边栏 + 顶栏 + 移动端抽屉 */

/* [v194-UI] 用户四项优化：
   ① 「积分管理」「个人设置」从左侧导航移除 → 已存在右上角用户弹窗（UserMenu）内，不再重复；
   ② 顶部「项目列表」按钮加在「剧本管理」左侧；移除左侧导航的 项目列表 / 视频工作台 / 资产库
      （视频工作台已合并进分镜管理；资产库入口由顶部「资产管理」承担）；
   ③ 左侧导航栏整体移除 → 顶栏 Logo 直接当首页入口，移动端改用顶栏下拉菜单；
   ④ 滚动条归属：原布局是**页面级滚动**（`min-h-screen`）→ 滚动条永远贴在窗口最右侧（任务列表右边）。
      改为**固定视口高度 + 内容区独立滚动**（h-screen + main overflow-y-auto）→ 滚动条落在
      main 右边缘，即「项目列表那一块」的右侧、任务列表左侧，符合用户要求。 */

import {
  ChevronDown,
  Clapperboard,
  Menu,
  PanelRightOpen,
  Plus,
  Sparkles,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
/* [v247] AI 助手悬浮入口（右下角圆形按钮 + 深色对话面板）：只挂在用户前台，
   admin / tenant / 登录页天然没有；避让右侧任务栏的逻辑在组件内部。 */
import { AssistantDock } from '@/components/assistant/AssistantDock';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';
/* [v260] 项目顶部步骤条（顶栏下方的 44px 常驻条） */
import { ProjectStepBar } from '@/components/layouts/ProjectStepBar';
import { GlobalModelSelect } from '@/components/common/GlobalModelSelect';
import { TaskCenterDrawer } from '@/components/common/TaskCenterDrawer';
import { TaskCenterSidebar } from '@/components/common/TaskCenterSidebar';
import { UserMenu } from '@/components/common/UserMenu';
import { VisualStyleButton } from '@/components/common/VisualStylePanel';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useApp } from '@/contexts/AppContext';
import { useTaskCenter } from '@/hooks/useTaskCenter';
import { onProjectStatsChanged, notifyProjectStatsChanged } from '@/services/projectStatsSignal';
import { cn } from '@/lib/utils';

/* v32: 移除「生产流水线」导航项（流水线页已删除） */
/* [v116] 视频工作台已与分镜管理合并：侧边栏入口点击后跳转当前选中项目的分镜管理页（[v181] 原先写死跳第一个项目） */
/* [v194-UI] 原 NAV（项目列表/视频工作台/资产库/积分管理/个人设置）整组下线：
   前两项的入口由顶部承担，后两项已在右上角用户弹窗内。 */

/* [v133i] 顶部快捷导航：选中项目后可直接跳转 剧本管理/资产管理/分镜管理/合成导出 */
/* [v260] 这 4 个导航按钮已整体移到顶栏下方的新「项目步骤条」（ProjectStepBar）：
   顶栏 h-16 里同时塞 Logo + 项目列表 + 4 个导航 + 项目信息框 + 视觉风格 + 模型 + 用户共 9 个元素，
   再想要「带序号和完成态的 stepper」根本放不下。移走之后顶栏更清爽，导航反而更清楚。
   步骤定义/完成判据统一在 lib/projectProgress.ts，这里不再保留第二份。 */

export const UserLayout: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const { projects, refreshProjects } = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  /* [v133j] Logo 图片地址：从 localStorage 读取，后台可配置（yingju_site_logo） */
  const [logoUrl] = useState(() => localStorage.getItem('yingju_site_logo') ?? '');
  /* v43(任务4): 全局任务中心数据 + 全屏抽屉状态 */
  const tc = useTaskCenter();
  const [drawerOpen, setDrawerOpen] = useState(false);
  /* v44(任务3): 任务栏折叠状态，偏好持久化 localStorage */
  const [taskCollapsed, setTaskCollapsed] = useState(() => localStorage.getItem('yingju_task_collapsed') === '1');
  const toggleTask = () => setTaskCollapsed((v) => { localStorage.setItem('yingju_task_collapsed', v ? '0' : '1'); return !v; });

  /* [v133i] 从 URL 自动提取当前项目 ID：
     /project/:id/xxx → :id；/assets?projectId=xxx → xxx
     [v133l] 无 URL 匹配时回退到 localStorage 记住的项目，再回退到 projects[0] */
  const selectedProjectId = useMemo(() => {
    const m = location.pathname.match(/\/project\/([^/]+)/);
    if (m) return m[1];
    const sp = new URLSearchParams(location.search);
    const pid = sp.get('projectId');
    if (pid) return pid;
    /* 回退到 localStorage 记住的项目（需该项目仍在列表中） */
    const persisted = localStorage.getItem('yingju_selected_project');
    if (persisted && projects.some((p) => p.id === persisted)) return persisted;
    /* 有项目则默认选第一个 */
    if (projects.length > 0) return projects[0].id;
    return null;
  }, [location.pathname, location.search, projects]);
  const selectedProject = useMemo(() => projects.find((p) => p.id === selectedProjectId) ?? null, [projects, selectedProjectId]);

  /* [v133i] 顶部项目选择器：切换项目后默认跳转到剧本管理页
     [v133l] 同时持久化到 localStorage，退出/刷新都不会丢失 */
  const handleProjectChange = (pid: string) => {
    localStorage.setItem('yingju_selected_project', pid);
    /* [v211] 「不需剧本」的项目没有剧本环节 → 切过去直接落到分镜管理，别停在已隐藏的剧本页 */
    const target = projects.find((p) => p.id === pid);
    navigate(`/project/${pid}/${target && target.needScript === false ? 'storyboard-management' : 'script-edit'}`);
  };

  /* [v211] 顶部导航：项目选择「不需剧本」时**不出现「剧本管理」**这一步 */
  /* [v260] projectNav 已随顶部 4 个导航按钮一起移除（改由 ProjectStepBar 内部按 needScript 过滤） */

  /* [v260] 是否在「项目内页」：/project/:id/**，或带 ?projectId= 的资产库。
     只有项目内页才显示步骤条；项目列表页不显示（那时高度口径仍是 4rem）。 */
  const inProjectPage = useMemo(() => {
    if (/\/project\/[^/]+/.test(location.pathname)) return true;
    return location.pathname.includes('/assets') && new URLSearchParams(location.search).has('projectId');
  }, [location.pathname, location.search]);

  const showStepBar = inProjectPage && Boolean(selectedProject);

  /* [v278] 步骤条实时化 —— 用户原话：「导入完剧本之后，上面的下一步还是在剧本确认，
     然后我重新进项目的时候下一步又到分镜制作了，能实时刷新吗」。
     🔴 根因：步骤条的完成态来自 useApp().projects，那份列表只在布局挂载时拉一次；
        导入/生成/拆解只改库，没人重拉列表 → 一直显示旧快照，直到重新进项目（重新挂载）才对。
     修法：api.request 在**会改统计的写接口**成功后广播一次信号，这里收到就重拉项目列表。
     判据不在这里另写一份：仍走 lib/projectProgress 的 deriveStages，只把数据刷新变实时。 */
  useEffect(
    () => onProjectStatsChanged(() => { void refreshProjects(); }),
    [refreshProjects],
  );

  /* [v278] 后台任务完成也要跟上：出图 / 生成视频 / 一键流水线 / 导出都是**后端**在跑，
     浏览器中途不写任何接口，如果只靠上面那条「写接口广播」，任务跑完了步骤条还是不动。
     task center 在 running→done 时已经会派发 `yingju:task-change`（分镜/资产/剧本页都在用它刷新），
     这里复用同一个事件，走同一套合并窗口，不新增轮询。 */
  useEffect(() => {
    const onTaskChanged = () => notifyProjectStatsChanged();
    window.addEventListener('yingju:task-change', onTaskChanged);
    return () => window.removeEventListener('yingju:task-change', onTaskChanged);
  }, []);

  /* [v285] 🔴 撤回 v284「进入系统就预取 52MB 深度模型」。
     用户实测云端：「进系统好卡，任务列表一直在加载，点击项目之后很久才反应」。

     🔴 根因（v284 我判断错的地方）：模型和 API 走的是**同一台 ECS、同一个 nginx、同一份出网带宽**。
        进系统就拉 52MB，等于把服务器出网全部占满 —— 而首页会同时打 5 个轮询接口
        （generation-tasks / video-tasks / script-tasks / tasks / pipelines），
        点项目又要打一批；它们全部排在 52MB 后面，于是「任务列表一直加载」「点项目很久才反应」。
        v284 我只算了「客户端这 52MB 值不值」，漏了「服务端出网被自己占满」——
        服务端带宽是**所有在线用户共享**的，比客户端更脆弱。
     🔴 结论：**只要模型还由本站下发，就绝不能在任何「用户正在正常使用页面」的时机预取。**
        想恢复「进系统就下」，唯一前提是先把模型搬到 OSS/CDN（另一条带宽链路），否则必然复发。
        见 lib/depthCapture.ts 的 MODEL_URL 注释。 */

  /* [v244] 修 bug（用户报：「项目列表点『继续创作』进去 → 再点上方『项目列表』，
     选中的项目无缘无故变了」）。
     🔴 根因：`selectedProjectId` 的口径是「URL → localStorage → 列表第一个」，
     但**进入项目的入口只改 URL，从不写 localStorage** —— DashboardPage 的「继续创作」是
     `navigate('/project/X')`，StudioPage 里那些卡片全是 `<Link>`。
     于是回到 `/`（URL 里已经没有项目了）时读到的是**上一次**留下的旧项目，看起来就"自己变了"。
     修法放在唯一收口处：只要 URL 表明人在某个项目内，就把它记下来。
     比给每个跳转点补一行 setItem 可靠 —— 以后新增入口不用再记得补这一步。
     （`/assets?projectId=X` 也一并收：资产管理页同样是项目内页面。） */
  useEffect(() => {
    const m = location.pathname.match(/\/project\/([^/]+)/);
    const pid = m ? decodeURIComponent(m[1]) : new URLSearchParams(location.search).get('projectId');
    if (!pid) return;
    if (localStorage.getItem('yingju_selected_project') !== pid) {
      localStorage.setItem('yingju_selected_project', pid);
    }
  }, [location.pathname, location.search]);

  return (
    /* [v194-UI 任务4] 原为 `min-h-screen`（页面级滚动，滚动条贴窗口最右）→
       改为 `h-screen overflow-hidden`（视口锁死，仅内容区滚动）。
       [v260] `--app-header-h`：顶栏(+步骤条)的总高度，**唯一口径**。
         各内容页统一写 `calc(100vh - var(--app-header-h, 4rem))`，不再各自写死 4rem ——
         否则加了 44px 步骤条后，四个项目内页和右侧任务栏会集体溢出 44px（滚动条错位）。 */
    <div
      className="flex h-screen w-full flex-col overflow-hidden"
      style={{ ['--app-header-h' as string]: showStepBar ? '6.75rem' : '4rem' } as React.CSSProperties}
    >
      {/* 顶栏（[v194-UI] 原桌面侧边栏整体移除，Logo 移到顶栏最左并作为首页入口） */}
      <header className="z-40 flex items-center gap-2 border-b border-border bg-background/80 backdrop-blur px-4 md:px-6 h-16 shrink-0">
        {/* [v194-UI 任务3] 移动端：原左侧抽屉导航已移除，改为顶栏下拉菜单（项目列表 + 项目切换） */}
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon" className="md:hidden shrink-0" aria-label="打开菜单">
              <Menu className="h-5 w-5" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-64 p-2">
            <Button
              variant={location.pathname === '/' ? 'secondary' : 'ghost'}
              size="sm"
              className="w-full justify-start text-sm h-9 mb-1"
              onClick={() => navigate('/')}
            >
              <Clapperboard className="h-4 w-4 mr-2" /> 项目列表
            </Button>
            <div className="px-2 pb-1 pt-2 text-[11px] font-medium text-muted-foreground">切换项目</div>
            <div className="max-h-64 overflow-y-auto overscroll-contain">
              {projects.length === 0 && (
                <p className="text-xs text-muted-foreground px-2 py-3 text-center">暂无项目</p>
              )}
              {projects.map((p) => (
                <Button
                  key={p.id}
                  variant={p.id === selectedProjectId ? 'secondary' : 'ghost'}
                  size="sm"
                  className="w-full justify-start text-xs h-8"
                  onClick={() => handleProjectChange(p.id)}
                >
                  <span className="truncate">{p.name}</span>
                </Button>
              ))}
            </div>
          </PopoverContent>
        </Popover>
        <Link to="/" className="flex items-center gap-2 shrink-0" title="返回项目列表">
          {/* [v133j] Logo 区：管理员可通过 localStorage.yingju_site_logo 配置图片 */}
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-primary text-primary-foreground overflow-hidden shrink-0 md:h-7 md:w-7">
            {logoUrl ? (
              <img src={logoUrl} alt="Logo" className="h-full w-full object-cover" />
            ) : (
              <Sparkles className="h-4 w-4 md:h-3.5 md:w-3.5" />
            )}
          </div>
          <span className="hidden text-sm font-bold tracking-wide gradient-text lg:inline">映剧AI</span>
        </Link>
        {/* [v194-UI 任务2] 「项目列表」按钮置于「剧本管理」左侧；原左侧导航的同名入口已移除 */}
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            'h-8 text-xs px-2.5 shrink-0 hidden md:inline-flex border transition-all duration-200',
            location.pathname === '/'
              ? 'bg-primary text-primary-foreground border-primary hover:bg-primary/90 hover:text-primary-foreground'
              : 'border-transparent text-muted-foreground hover:border-primary/30 hover:bg-primary/5 hover:text-foreground',
          )}
          onClick={() => navigate('/')}
        >
          <Clapperboard className="h-3.5 w-3.5 mr-1" />
          项目列表
        </Button>
        {/* [v260] 顶部 4 个导航按钮（剧本/资产/分镜/合成）已移到下方 ProjectStepBar，
            这里只留「项目列表」——它是回到列表页的入口，列表页上还要靠它高亮当前位置。 */}
        {/* [v133i] 项目信息框紧跟在导航按钮右边 */}
        <div className="flex items-center gap-1.5 rounded-lg border border-border bg-muted/30 px-2.5 py-1 shrink-0 hidden md:flex">
          <span className={cn('text-sm truncate max-w-[140px]', selectedProject ? 'font-bold' : 'text-muted-foreground font-normal')} data-testid="current-project-name">
            {selectedProject?.name ?? '未选中项目'}
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="h-6 w-6 text-muted-foreground hover:text-foreground"
            title="新建项目"
            onClick={() => navigate('/?create=1')}
          >
            <Plus className="h-3.5 w-3.5" />
          </Button>
          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-6 w-6 text-muted-foreground hover:text-foreground"
                title="切换项目"
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-48 p-1" align="end">
              {projects.length === 0 && (
                <p className="text-xs text-muted-foreground px-2 py-3 text-center">暂无项目</p>
              )}
              {projects.map((p) => (
                <Button
                  key={p.id}
                  variant={p.id === selectedProjectId ? 'secondary' : 'ghost'}
                  size="sm"
                  className="w-full justify-start text-xs h-8"
                  onClick={() => handleProjectChange(p.id)}
                >
                  <span className="truncate">{p.name}</span>
                </Button>
              ))}
            </PopoverContent>
          </Popover>
        </div>
        <div className="flex-1 min-w-0" />
        <div className="flex items-center gap-2 shrink-0">
          {/* v44(任务3): 任务栏收起后提供展开入口（仅 xl 屏） */}
          {taskCollapsed && (
            <Button variant="ghost" size="icon" className="hidden xl:inline-flex shrink-0" onClick={toggleTask} aria-label="展开任务栏">
              <PanelRightOpen className="h-5 w-5" />
            </Button>
          )}
          {/* [v77] 这个位置原是「任务中心」图标，现改为「视觉风格」面板入口（用户要求：
             点击后不再弹任务列表）；任务中心仍可从工作台右侧任务栏的「展开」按钮进入。
             [v180] 默认作用于当前 URL 选中的项目（在项目页打开时直接命中该项目，无需用户手动切换） */}
          <VisualStyleButton defaultProjectId={selectedProjectId} />
          {/* v74: 全局 LLM 模型选择器（用户胶囊左侧） */}
          <GlobalModelSelect />
          <UserMenu />
        </div>
      </header>

      {/* [v260] 项目内页专用步骤条：左返回 / 中 4 步 stepper（带完成态）/ 右「下一步」。
          只在项目内页出现，高度 44px 已算进 --app-header-h。 */}
      {showStepBar && selectedProject && <ProjectStepBar project={selectedProject} />}

      {/* [v194-UI 任务4] `min-h-0 flex-1` + main 自身 `overflow-y-auto`：
          内容区独立滚动 → 滚动条落在 main 右边缘（任务列表左侧），不再贴窗口最右侧。 */}
      <div className="flex min-h-0 flex-1">
        <main className="min-w-0 flex-1 overflow-y-auto overscroll-contain">
          <ErrorBoundary>{children ?? <Outlet />}</ErrorBoundary>
        </main>
        {/* v43(任务4): Studio 右侧常驻任务侧栏（v44: 可收起） */}
        {!taskCollapsed && (
          <TaskCenterSidebar groups={tc.groups} inProgress={tc.inProgress} loading={tc.loading} onRefresh={() => void tc.refresh()} onExpand={() => setDrawerOpen(true)} onCollapse={toggleTask} />
        )}
      </div>

      {/* v43(任务4): 全屏任务中心抽屉 */}
      <TaskCenterDrawer open={drawerOpen} onOpenChange={setDrawerOpen} groups={tc.groups} loading={tc.loading} />

      {/* [v247] AI 助手悬浮入口：taskCollapsed 让按钮在 xl 屏避让右侧 288px 任务栏；
          selectedProjectId 作为工具默认上下文（用户说「这个项目」时不必让模型猜 ID）
          [v254] 再带 projectName：状态行显示「你正在「项目名」·「当前页」」，模型也能直接知道是哪个项目 */}
      <AssistantDock
        taskCollapsed={taskCollapsed}
        projectId={selectedProjectId}
        projectName={selectedProject?.name ?? null}
      />
    </div>
  );
};
