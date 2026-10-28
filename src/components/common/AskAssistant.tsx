/* [v257] 空状态里的「问 AI 助手」入口
   ------------------------------------------------------------------
   痛点：新用户第一次进来面对空列表，不知道点哪个；而系统里明明有个
   能代操作的 AI 助手（右下角悬浮球），新用户根本不会想到去点它。

   做法：空状态里放 1~2 个**可点的示例问题**，点一下 → 助手面板展开 +
   问题已经在跑了。把「我该点哪里」换成「我要做什么」。

   🔴 用 window CustomEvent 而不是 React context：
      AssistantDock 只挂在 UserLayout 尾部，而空状态组件分散在各页，
      走事件不需要给整棵树加 Provider，也不用把助手内部 state 暴露出去。
   🔴 不用 toast / 弹窗：点完就是面板展开 + 问题在跑，所见即所得。 */

import { Sparkles } from 'lucide-react';
import React from 'react';
import { cn } from '@/lib/utils';

export const ASSISTANT_ASK_EVENT = 'yingju:assistant-ask';

/** 把一句话丢给 AI 助手（面板会自动展开并发送） */
export function askAssistant(text: string) {
  if (!text.trim()) return;
  window.dispatchEvent(new CustomEvent(ASSISTANT_ASK_EVENT, { detail: { text } }));
}

interface AskAssistantChipProps {
  /** 真正发给助手的提问（要自带上下文，比如项目名/集数，模型看不到当前页面之外的东西） */
  text: string;
  /** 界面上显示的短文案，默认与 text 相同 */
  label?: string;
  className?: string;
}

/** 低调的虚线小胶囊：不像按钮，像一句「可以点的话」 */
export const AskAssistantChip: React.FC<AskAssistantChipProps> = ({ text, label, className }) => (
  <button
    type="button"
    onClick={() => askAssistant(text)}
    title={`让 AI 助手处理：${text}`}
    className={cn(
      'inline-flex max-w-full items-center gap-1.5 rounded-full border border-dashed border-border px-3 py-1.5',
      'text-xs text-muted-foreground transition-colors hover:border-primary/60 hover:text-primary',
      className,
    )}
  >
    <Sparkles className="h-3 w-3 shrink-0" />
    <span className="truncate">{label ?? text}</span>
  </button>
);
