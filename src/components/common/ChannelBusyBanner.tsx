/* v43(任务2): 生成弹窗/参数区顶部"当前渠道繁忙"橙色提示条 */
import React from 'react';
import { AlertTriangle } from 'lucide-react';

export const ChannelBusyBanner: React.FC<{ show: boolean }> = ({ show }) => {
  if (!show) return null;
  return (
    <div className="flex items-center gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
      <span className="text-pretty">当前渠道繁忙，请稍候</span>
    </div>
  );
};