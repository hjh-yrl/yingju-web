/* v43(任务4): Studio 右侧常驻任务侧栏（窄栏：标题+刷新+展开+收起+任务列表）
   v44(任务3): 新增收起按钮，仅 xl 屏显示（笔记本隐藏，给中间内容更多空间） */

import { ListTodo, Maximize2, PanelRightClose, RefreshCw } from 'lucide-react';
import React from 'react';
import { TaskCenter } from '@/components/common/TaskCenter';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { TaskGroups } from '@/hooks/useTaskCenter';
import { cn } from '@/lib/utils';

export const TaskCenterSidebar: React.FC<{
  groups: TaskGroups;
  inProgress: number;
  loading: boolean;
  onRefresh: () => void;
  onExpand: () => void;
  onCollapse: () => void;
}> = ({ groups, inProgress, loading, onRefresh, onExpand, onCollapse }) => {
  return (
    /* [v59n] 固定高度 + 内部滚动：任务再多也不会把页面撑高（高度 = 视口 - 顶栏 4rem），并 sticky 常驻
       [v72] 悬浮卡片化：外层留白占位，内层圆角 + 阴影，滚动页面时浮在原位、任务列表内部独立滚动 */
    /* [v194-UI] 任务4 配套：布局已从「页面级滚动」改为「视口锁死 + main 独立滚动」，
       顶栏不再 sticky（它就是 flex 首行，恒定在顶）。此处去掉 `sticky top-16 self-start`
       （sticky 已无滚动容器可粘），高度仍为「视口 - 顶栏 4rem」。 */
    <aside className="hidden h-[calc(100vh-var(--app-header-h,4rem))] w-72 shrink-0 p-3 xl:flex">
      <div className="flex h-full min-h-0 w-full flex-col overflow-hidden rounded-xl border border-sidebar-border bg-sidebar shadow-card">
        <div className="flex shrink-0 items-center gap-2 border-b border-sidebar-border px-4 py-3">
          <ListTodo className="h-4 w-4 shrink-0 text-primary" />
          <span className="min-w-0 flex-1 text-sm font-semibold text-sidebar-foreground">任务列表</span>
          <Badge variant="secondary" className="shrink-0">{inProgress}</Badge>
          <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" onClick={onRefresh} aria-label="刷新任务">
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          </Button>
          <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" onClick={onExpand} aria-label="展开任务中心">
            <Maximize2 className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="icon" className="h-7 w-7 shrink-0" onClick={onCollapse} aria-label="收起任务栏">
            <PanelRightClose className="h-3.5 w-3.5" />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3">
          <TaskCenter groups={groups} loading={loading} />
        </div>
      </div>
    </aside>
  );
};