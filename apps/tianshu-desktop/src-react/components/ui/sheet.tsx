import * as React from "react";
import * as SheetPrimitive from "@radix-ui/react-dialog";

import { cn } from "@/lib/utils";

/**
 * 右侧抽屉基件（建在 Radix Dialog 上，用法同 dialog.tsx）：
 * - 层级在模态层 70（Overlay 与 Content 同层，见 dialog.tsx 头注释的 z 层级表）；
 * - 动画的关键帧在 globals.css（本仓没装 tw-animate-css，animate-in 那串类名不生成
 *   CSS），类名 `sheet-panel` / `sheet-overlay` 由这里带上，两边要对得上；
 * - Content 渲染遮罩与面板，不渲染关闭钮——关闭钮由使用方自己出
 *   （SheetClose asChild 包一个带 aria-label 的按钮）；
 * - 内容随开关挂载 / 卸载（关闭动画放完才卸载），放在里面的 state 每次打开都是新的。
 */

const Sheet = SheetPrimitive.Root;
const SheetTrigger = SheetPrimitive.Trigger;
const SheetClose = SheetPrimitive.Close;
const SheetPortal = SheetPrimitive.Portal;

const SheetOverlay = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Overlay
    ref={ref}
    className={cn("sheet-overlay fixed inset-0 z-[70] bg-black/80", className)}
    {...props}
  />
));
SheetOverlay.displayName = SheetPrimitive.Overlay.displayName;

/**
 * 面板与遮罩。描述的关联（aria-describedby）由 Radix 自己挂——渲染了
 * SheetDescription 才挂、不渲染就不挂，这里不传这个属性（传了会把 Radix
 * 挂好的关联抹掉）；使用方显式传的属性经展开的 props 生效。
 */
const SheetContent = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content>
>(({ className, children, ...props }, ref) => (
  <SheetPortal>
    <SheetOverlay />
    <SheetPrimitive.Content
      ref={ref}
      className={cn(
        "sheet-panel fixed inset-y-0 right-0 z-[70] h-full w-[960px] max-w-[calc(100vw-96px)] overflow-y-auto border-l border-border/50 bg-background p-6 shadow-xl outline-none",
        className,
      )}
      {...props}
    >
      {children}
    </SheetPrimitive.Content>
  </SheetPortal>
));
SheetContent.displayName = SheetPrimitive.Content.displayName;

const SheetHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col space-y-1.5 text-center sm:text-left",
      className,
    )}
    {...props}
  />
);
SheetHeader.displayName = "SheetHeader";

const SheetTitle = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Title>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Title
    ref={ref}
    className={cn(
      "text-lg font-semibold leading-none tracking-tight",
      className,
    )}
    {...props}
  />
));
SheetTitle.displayName = SheetPrimitive.Title.displayName;

const SheetDescription = React.forwardRef<
  React.ElementRef<typeof SheetPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Description>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Description
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props}
  />
));
SheetDescription.displayName = SheetPrimitive.Description.displayName;

export {
  Sheet,
  SheetTrigger,
  SheetClose,
  SheetPortal,
  SheetOverlay,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
};
