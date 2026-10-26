/* v44(任务2): 轻量虚拟列表——固定行高，仅渲染可视窗口，支持 50+ 任务流畅滚动 */
import React, { useState } from 'react';

interface VirtualListProps<T> {
  items: T[];
  rowHeight: number;
  /** 预估可视高度（用于计算渲染窗口）；fill=true 时不再限制容器自身高度 */
  maxHeight: number;
  /** [v59n] true=填满父容器（由父级统一滚动，避免双重滚动条） */
  fill?: boolean;
  getKey: (item: T) => string;
  renderRow: (item: T, index: number) => React.ReactNode;
}

export function VirtualList<T>({ items, rowHeight, maxHeight, fill = false, getKey, renderRow }: VirtualListProps<T>) {
  const [scrollTop, setScrollTop] = useState(0);
  const overscan = 3;
  const visibleCount = Math.ceil(maxHeight / rowHeight) + overscan;
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - 1);
  const end = Math.min(items.length, start + visibleCount);
  const totalHeight = items.length * rowHeight;
  return (
    <div
      className="overflow-y-auto"
      style={fill ? { height: '100%' } : { maxHeight }}
      onScroll={(e) => setScrollTop((e.target as HTMLDivElement).scrollTop)}
    >
      <div style={{ height: totalHeight, position: 'relative' }}>
        {items.slice(start, end).map((item, i) => (
          <div
            key={getKey(item)}
            style={{ position: 'absolute', top: (start + i) * rowHeight, height: rowHeight, left: 0, right: 0 }}
          >
            {renderRow(item, start + i)}
          </div>
        ))}
      </div>
    </div>
  );
}