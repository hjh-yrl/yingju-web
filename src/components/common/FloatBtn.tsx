/* [v86] 工作台预览区浮层按钮（资产工作台 + 分镜视频工作台共用）：
   - FloatBtn：方形浮层按钮（h-11 w-11 深色半透明底 + 图标），tone='green' 走 emerald
   - FloatLabel：按钮底部竖排小字（候选 / 拒绝 / 批准）
   原定义在 pages/assets/AssetStudioPanel.tsx，抽到公共组件避免两份实现漂移。 */
import React from 'react';
import { cn } from '@/lib/utils';

export const FloatBtn: React.FC<{
  label: string;
  title?: string;
  onClick?: () => void;
  disabled?: boolean;
  danger?: boolean;
  tone?: 'default' | 'green';
  className?: string;
  children: React.ReactNode;
}> = ({ label, title, onClick, disabled, danger, tone, className, children }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    aria-label={label}
    title={title}
    className={cn(
      'flex h-11 w-11 items-center justify-center rounded-lg text-white transition-colors',
      tone === 'green'
        ? 'bg-emerald-500 hover:bg-emerald-400'
        : danger
          ? 'bg-zinc-800/90 text-zinc-200 hover:bg-zinc-700'
          : 'bg-zinc-800/90 hover:bg-zinc-700',
      disabled && 'cursor-wait opacity-60',
      className,
    )}
  >
    {children}
  </button>
);

/** 竖排文字标签（候选 / 拒绝 / 批准 下的文字） */
export const FloatLabel: React.FC<{ text: string; green?: boolean }> = ({ text, green }) => (
  <span
    className={cn(
      'pointer-events-none absolute bottom-0.5 left-0 right-0 text-center text-[10px] font-medium',
      green ? 'text-emerald-50' : 'text-zinc-200',
    )}
  >
    {text}
  </span>
);
