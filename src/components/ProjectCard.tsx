/* v32 新增: 项目卡片组件（从 v31 流水线页未选项目视图提取，供视频工作台等入口复用）
   视觉语言: 紫色主色 #6366F1（primary token）、卡片 icon + 项目名 + 3 badge + 紫色进入按钮、悬停上浮+紫边框 */
import React from 'react';
import { ArrowRight, Clapperboard } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { Project } from '@/types';

const STATUS_LABEL: Record<string, string> = { draft: '草稿', producing: '制作中', completed: '已完成' };

export interface ProjectCardProps {
  project: Project;
  /** 进入按钮文案（如 进入工作台 / 进入流水线） */
  actionLabel: string;
  /** 卡片整体点击跳转地址（由调用方控制，如 /project/ID/storyboard-management） */
  to: string;
  onClick?: () => void;
  className?: string;
}

/** 紫色渐变项目入口卡片: 悬停上浮 + 紫色边框高亮（v32 视频工作台入口同款视觉） */
export const ProjectCard: React.FC<ProjectCardProps> = ({ project, actionLabel, to, onClick, className }) => {
  const content = (
    <Card className={cn(
      'shadow-card h-full border-border/80 transition-all duration-200',
      'hover:border-primary/50 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-primary/10',
      className,
    )}>
      <CardContent className="p-4 flex flex-col h-full">
        <div className="flex items-center gap-2 mb-2.5">
          <span className="flex items-center justify-center h-8 w-8 rounded-lg bg-primary/10 shrink-0">
            <Clapperboard className="h-4 w-4 text-primary" />
          </span>
          <span className="font-semibold text-sm truncate text-foreground">{project.name}</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="outline" className="shrink-0">{project.type ?? '短剧'}</Badge>
          <Badge variant="outline" className="shrink-0">{STATUS_LABEL[project.status] ?? '草稿'}</Badge>
          <Badge variant="outline" className="shrink-0">{project.totalEpisodes ?? 3} 集</Badge>
        </div>
        <div className="mt-3 pt-3 border-t border-border/60 flex items-center gap-1 text-xs font-medium text-primary">
          {actionLabel} <ArrowRight className="h-3 w-3" />
        </div>
      </CardContent>
    </Card>
  );

  if (onClick) {
    return (
      <button type="button" onClick={() => { window.location.href = to; onClick(); }} className="min-w-0 text-left w-full focus:outline-none">
        {content}
      </button>
    );
  }
  return (
    <a href={to} className="min-w-0 block">
      {content}
    </a>
  );
};
