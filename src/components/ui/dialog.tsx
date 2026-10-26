import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"
import { X } from "lucide-react"

import { cn } from "@/lib/utils"

const Dialog = DialogPrimitive.Root

const DialogTrigger = DialogPrimitive.Trigger

const DialogPortal = DialogPrimitive.Portal

const DialogClose = DialogPrimitive.Close

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "fixed inset-0 z-50 bg-black/80  data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className
    )}
    {...props}
  />
))
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    /** [v231] 全屏弹窗（p-0 自带顶栏）在自己的顶栏里放了关闭按钮时传 true，
     *  否则内置的右上角 X 会和自带的那个**叠成两个**（用户报：获取参考视频弹窗右上角两个重叠的 ×）。
     *  判据：`className` 里出现 `p-0` + `w-screen`，且组件自己渲染了关闭按钮 → 就该传 true。 */
    hideClose?: boolean
  }
>(({ className, children, hideClose = false, ...props }, ref) => (
  <DialogPortal>
    <DialogOverlay />
    <DialogPrimitive.Content
      ref={ref}
      className={cn(
        /* [v172b-优化点1] 🔴 补 `grid-cols-[minmax(0,1fr)]`：原先只有 `grid` 没定义列宽，
           单列 grid 的列宽按 **max-content** 计算 → 只要弹窗里有「不换行的长文本」
           （典型：`truncate` = `white-space:nowrap`，如链接历史里的抖音长链 3922px），
           整个 grid 列就被顶到该宽度（实测列宽 3944px、弹窗 scrollWidth 3992 / clientWidth 894
           → 横向滚动条 3098px），且连带标题、其他区块全被拉宽。
           `minmax(0,1fr)` 把列宽改为「填满可用宽度、且允许收缩到内容以下」，
           子元素自身的 `truncate`/`overflow` 才有机会生效。这是**全局兜底**，
           任何「长文本把弹窗撑出横向滚动条」的问题都在这里根治。 */
        /* [v183-布局] 🔴 补 `max-h-[calc(100dvh-2rem)] overflow-y-auto`：原先**没有任何高度上限**，
           内容多高弹窗就撑多高 → 提示词管理弹窗新增「占位符说明清单」后，lens_generate 节点
           在 1280×768 笔记本屏上实测弹窗高 998px（视口仅 768px），
           **底部「保存」按钮被挤出屏幕、用户根本点不到**（E2E 实测 saveTop=858 > vh=768）。
           现超高时弹窗内部滚动，标题与底部按钮都留在视口内。
           注：用 dvh（动态视口高度）而非 vh，避免移动端地址栏收起时底部被裁；各调用点自带
           `max-h-*`/`overflow-*` 仍可覆盖本默认值（tailwind-merge 后写的胜出）。 */
        "fixed left-[50%] top-[50%] z-50 grid grid-cols-[minmax(0,1fr)] w-full max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto translate-x-[-50%] translate-y-[-50%] gap-4 border bg-background p-6 shadow-lg duration-200 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[state=closed]:slide-out-to-left-1/2 data-[state=closed]:slide-out-to-top-[48%] data-[state=open]:slide-in-from-left-1/2 data-[state=open]:slide-in-from-top-[48%] sm:rounded-lg",
        className
      )}
      {...props}
    >
      {children}
      {/* [v231] hideClose=true 时完全不渲染内置关闭按钮（全屏弹窗自己在顶栏放了一个） */}
      {hideClose ? null : (
        <DialogPrimitive.Close className="absolute right-4 top-4 rounded-sm opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground">
          <X className="h-4 w-4" />
          <span className="sr-only">Close</span>
        </DialogPrimitive.Close>
      )}
    </DialogPrimitive.Content>
  </DialogPortal>
))
DialogContent.displayName = DialogPrimitive.Content.displayName

const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col space-y-1.5 text-center sm:text-left",
      className
    )}
    {...props}
  />
)
DialogHeader.displayName = "DialogHeader"

const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2",
      className
    )}
    {...props}
  />
)
DialogFooter.displayName = "DialogFooter"

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn(
      "text-lg font-semibold leading-none tracking-tight",
      className
    )}
    {...props}
  />
))
DialogTitle.displayName = DialogPrimitive.Title.displayName

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
))
DialogDescription.displayName = DialogPrimitive.Description.displayName

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
}
