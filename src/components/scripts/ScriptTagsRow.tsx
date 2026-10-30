/* [v281] 剧本标签「只读」展示行（页头用）
   ------------------------------------------------------------------
   与 ScriptTagsEditor（剧本信息里那个可增删的编辑器）的区别：
   · 这里**只显示**，不可点、不可改 —— 页头是导航区，任何可点元素都会被误当成按钮；
   · 标签为空时**整行不渲染**（不显示「暂无标签」这种占位噪声）；
   · 超过 max 个折叠成「+N」，并把完整列表放进 title ——
     标签本身没有个数上限（用户明确要求），但页头高度不能跟着标签数量无限长。
   编辑入口只有一处：剧本信息 → 基本信息。
*/

import React from 'react';
import { cn } from '@/lib/utils';

export interface ScriptTagsRowProps {
  tags?: string[] | null;
  className?: string;
  /** 页头最多展示几个，超出折叠成「+N」 */
  max?: number;
}

export const ScriptTagsRow: React.FC<ScriptTagsRowProps> = ({ tags, className, max = 8 }) => {
  const list = (tags ?? []).filter((t) => !!t && t.trim());
  if (!list.length) return null;
  const shown = list.slice(0, max);
  const rest = list.length - shown.length;

  return (
    <div
      className={cn('flex flex-wrap items-center gap-1.5', className)}
      data-testid="script-tags-row"
      title={list.join('、')}
    >
      {shown.map((t) => (
        <span
          key={t}
          className="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] leading-5 text-primary"
          data-testid={`script-tag-chip-${t}`}
        >
          {t}
        </span>
      ))}
      {rest > 0 && (
        <span className="text-[11px] text-muted-foreground" data-testid="script-tag-more">
          +{rest}
        </span>
      )}
    </div>
  );
};
