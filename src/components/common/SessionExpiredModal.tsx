/* v46(任务4): 会话过期模态 —— 真实 AUTH_EXPIRED 时弹出，用户选择
   - 取消：保留本地状态（currentUser 不清空），仅关闭弹窗
   - 确认：清除 token + 跳转登录
   503/429 业务错误不会触发本模态（仅真实登录失效才弹） */
import React from 'react';
import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

interface Props {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const SessionExpiredModal: React.FC<Props> = ({ open, onConfirm, onCancel }) => {
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onCancel(); }}>
      <DialogContent className="max-w-[calc(100%-2rem)] md:max-w-md" onPointerDownOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-destructive" /> 会话已过期
          </DialogTitle>
          <DialogDescription>登录状态已失效，请重新登录以继续使用。选择「取消」可保留当前页面状态稍后处理。</DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={onCancel}>取消</Button>
          <Button onClick={onConfirm}>重新登录</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};