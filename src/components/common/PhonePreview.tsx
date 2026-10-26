/* 竖屏实时预览窗口 — 电影取景框风格，按画幅比例自适应缩放 */
import React from 'react';
import { Clapperboard, Film } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ASPECT_CLASS } from '@/services/constants';
import type { AspectRatio, VideoResolution } from '@/types';

interface PhonePreviewProps {
  title?: string;
  shotLabel?: string;
  className?: string;
  children?: React.ReactNode;
  imageUrl?: string;
  phase?: string;
  /** 画幅比例，默认 9:16 */
  aspect?: AspectRatio;
  /** 输出分辨率标签，默认 720P */
  resolution?: VideoResolution;
}

/** 预览框最大宽度：竖画幅 270px，横画幅 480px，方形 320px */
const PREVIEW_MAX_W: Record<AspectRatio, string> = {
  '9:16': 'w-[min(270px,72vw)]',
  '3:4': 'w-[min(300px,80vw)]',
  '1:1': 'w-[min(320px,85vw)]',
  '4:3': 'w-[min(420px,90vw)]',
  '16:9': 'w-[min(480px,92vw)]',
};

export const PhonePreview: React.FC<PhonePreviewProps> = ({
  title,
  shotLabel,
  className,
  children,
  imageUrl,
  phase,
  aspect = '9:16',
  resolution = '720P',
}) => {
  const aspectClass = ASPECT_CLASS[aspect] ?? 'aspect-[9/16]';
  return (
    <div className={cn('flex flex-col items-center gap-3', className)}>
      {/* 设备外框 */}
      <div className={cn('viewfinder-corners relative rounded-[1.75rem] border-2 border-border bg-card shadow-card p-2', PREVIEW_MAX_W[aspect])}>
        {/* 屏幕区域：按画幅比例自适应 */}
        <div className={cn('relative w-full overflow-hidden rounded-[1.35rem] bg-background film-grid', aspectClass)}>
          {imageUrl ? (
            <div className="duotone-frame absolute inset-0">
              <img src={imageUrl} alt={title ?? '预览画面'} className="h-full w-full object-cover" />
            </div>
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-muted-foreground">
              <Clapperboard className="h-10 w-10 opacity-40" />
              <p className="px-8 text-center text-xs leading-relaxed">
                {phase ?? '等待创作内容'}
              </p>
            </div>
          )}
          {children}
          {/* 顶部状态条 */}
          <div className="absolute top-0 inset-x-0 flex items-center justify-between px-3 py-2 text-[10px] font-mono text-foreground/70 bg-gradient-to-b from-background/80 to-transparent">
            <span>REC ●</span>
            <span>{aspect}</span>
          </div>
          {/* 底部信息条 */}
          {(title || shotLabel) && (
            <div className="absolute bottom-0 inset-x-0 px-3 py-2 bg-gradient-to-t from-background/90 to-transparent">
              {shotLabel && <div className="text-[10px] font-mono text-primary">{shotLabel}</div>}
              {title && <div className="text-xs font-semibold truncate">{title}</div>}
            </div>
          )}
        </div>
        {/* 听筒装饰 */}
        <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 h-1.5 w-16 rounded-full bg-border" />
      </div>
      <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground font-mono">
        <Film className="h-3 w-3" />
        <span>实时预览 · {aspect} · {resolution}</span>
      </div>
    </div>
  );
};
