/* v43(任务4): 全屏任务中心抽屉（顶栏图标 / 侧栏「展开」触发） */
import React from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { TaskCenter } from '@/components/common/TaskCenter';
import type { TaskGroups } from '@/hooks/useTaskCenter';

export const TaskCenterDrawer: React.FC<{
  open: boolean;
  onOpenChange: (v: boolean) => void;
  groups: TaskGroups;
  loading: boolean;
}> = ({ open, onOpenChange, groups, loading }) => {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col bg-sidebar p-0 sm:max-w-md">
        <SheetHeader className="border-b border-sidebar-border px-4 py-3 text-left">
          <SheetTitle>任务中心</SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <TaskCenter groups={groups} loading={loading} />
        </div>
      </SheetContent>
    </Sheet>
  );
};