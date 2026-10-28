/* [v260] 项目顶部步骤条（对齐用户给的参考图）
   ------------------------------------------------------------------
   用户原话：「点击项目卡片之后，有这样的顶部的进度条显示，然后左上角有个返回按钮就返回到项目列表」

   形态：顶栏下方一条 44px 的常驻条 —— 左边返回、中间 4 步 stepper、右边「下一步」。
   只有**项目内页**才出现（项目列表页不显示），此时 UserLayout 会把
   `--app-header-h` 调成 4rem+2.75rem，各页面的 `calc(100vh - var(--app-header-h))` 自动跟着变。

   🔴 为什么单独一条而不是塞进顶栏：顶栏 h-16 里已经挤了 Logo / 项目列表 / 4 个导航 /
      项目信息框 / 视觉风格 / 模型 / 用户菜单共 9 个元素，再塞 stepper 必然换行或被压缩。
      反而把顶栏那 4 个导航按钮**移到这里**，顶栏更清爽，导航也比原来更清楚（有完成态、有序号）。
   🔴 判据不在这里写第二份：全部走 lib/projectProgress 的同一条 deriveStages。 */

import { ArrowLeft, ArrowRight, Check, ChevronRight } from 'lucide-react';
import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { activeStageKey, deriveStages } from '@/lib/projectProgress';
import { cn } from '@/lib/utils';
import type { Project } from '@/types';

export const ProjectStepBar: React.FC<{ project: Project }> = ({ project }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const stages = deriveStages(project);
  const activeKey = activeStageKey(location.pathname, location.search);
  const next = stages.find((s) => !s.done) ?? null;
  const doneCount = stages.filter((s) => s.done).length;

  return (
    <div
      className="flex h-11 shrink-0 items-center gap-2 border-b border-border bg-background/85 px-3 backdrop-blur md:gap-3 md:px-6"
      data-testid="project-step-bar"
    >
      {/* 左上角返回：用户明确要求的入口 */}
      <Link
        to="/"
        className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        data-testid="step-bar-back"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">返回项目列表</span>
      </Link>

      <div className="h-4 w-px shrink-0 bg-border" />

      {/* 步骤：完成的打勾、当前页高亮、其余灰色；点任意一步直接跳（不锁死，保住原来的自由跳转） */}
      <ol className="no-scrollbar flex min-w-0 items-center gap-0.5 overflow-x-auto md:gap-1">
        {stages.map((stage, i) => {
          const isActive = stage.key === activeKey;
          return (
            <li key={stage.key} className="flex shrink-0 items-center gap-0.5 md:gap-1">
              <button
                type="button"
                onClick={() => navigate(stage.to(project.id))}
                title={stage.desc}
                data-testid={`step-${stage.key}`}
                data-done={stage.done ? '1' : '0'}
                data-active={isActive ? '1' : '0'}
                className={cn(
                  'flex items-center gap-1.5 rounded-full px-1.5 py-1 text-xs transition-colors md:px-2',
                  isActive
                    ? 'bg-primary/10 font-medium text-primary'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
              >
                <span
                  className={cn(
                    'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border text-[10px] font-mono leading-none',
                    stage.done
                      ? 'border-success/60 bg-success/15 text-success'
                      : isActive
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border text-muted-foreground',
                  )}
                >
                  {stage.done ? <Check className="h-2.5 w-2.5" /> : i + 1}
                </span>
                <span className="whitespace-nowrap">{stage.label}</span>
              </button>
              {i < stages.length - 1 && <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground/40" />}
            </li>
          );
        })}
      </ol>

      <div className="min-w-0 flex-1" />

      <span className="hidden shrink-0 font-mono text-[11px] text-muted-foreground lg:inline">
        {doneCount}/{stages.length}
      </span>

      {/* 下一步：第一个未完成的阶段；全完成时变成「去导出」 */}
      <Button
        size="sm"
        variant={next ? 'default' : 'secondary'}
        className="h-7 shrink-0 gap-1 rounded-full px-2.5 text-xs"
        onClick={() => navigate(next ? next.to(project.id) : `/project/${project.id}/render-studio`)}
        data-testid="step-bar-next"
        title={next ? `下一步：${next.label} —— ${next.desc}` : '全部完成，去合成导出'}
      >
        {next ? (
          <>
            <span className="hidden sm:inline">下一步：</span>
            {next.label}
            <ArrowRight className="h-3 w-3" />
          </>
        ) : (
          <>
            去导出
            <ArrowRight className="h-3 w-3" />
          </>
        )}
      </Button>
    </div>
  );
};
