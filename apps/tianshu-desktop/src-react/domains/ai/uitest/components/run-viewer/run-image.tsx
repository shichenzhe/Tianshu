// src-react/domains/ai/uitest/components/run-viewer/run-image.tsx
/**
 * 读图（DR 批2 Task 5；旧详情页的 ShotPreview 原样搬来改名——失败截图 /
 * 基线 / 差异图共用）：readScreenshot（经 screenshotRead IPC，runs 域与
 * baselines 基线域同一个口）返回 png base64，拼 data URL；读取中转圈占位、
 * 失败给占位文案、成功给图片按钮（data-testid=testId），点击弹出放大 Dialog。
 * 两种显示形态（size，img 上带 data-size 标记）：
 * - thumb（缺省）：64px 高的缩略图——时间线 / 旧详情页的步骤行里用，调用处
 *   不变；
 * - full：占满容器宽度、等比不裁切、高度自适应——运行结果页右栏查看器用
 *   （规格 DR31「当前步的截图放大显示，可点开全屏」）；放大框随之开到视口
 *   的 90%（图等比缩放不溢出）。
 * 查询键 ["uitest","screenshot",runId,relPath]——「设为新基线」成功后失效的
 * 就是它（screenshot-tab）；两种形态共用同一个键。
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { UitestApi } from "../../api/uitest.api";

/** 图的显示形态：thumb 缩略图 / full 放大显示 */
export type RunImageSize = "thumb" | "full";

export interface RunImageProps {
  runId: number;
  /** 相对数据根的路径（runs 域截图 / baselines 域基线 / diff 图） */
  relPath: string;
  /** 图的 alt / 并排时的标签 / 放大 Dialog 标题 */
  label: string;
  /** 图片按钮的 data-testid */
  testId: string;
  /** 显示形态；缺省 thumb（旧详情页不变） */
  size?: RunImageSize;
}

/** 放大看图：full 开到视口的 90%（图在剩余空间里等比缩放、不溢出）；
 *  thumb 沿用三期的小框（宽至多 3xl、图高至多 70vh） */
function ImageZoomDialog({
  open,
  onOpenChange,
  src,
  label,
  large,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  src: string;
  label: string;
  large: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          "border border-border/50 rounded-lg shadow-lg",
          large
            ? "flex h-[90vh] w-[90vw] max-w-[90vw] flex-col gap-2 overflow-hidden p-4"
            : "max-w-3xl",
        )}
      >
        <DialogTitle className="text-sm font-medium">{label}</DialogTitle>
        {large ? (
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <img
              src={src}
              alt={label}
              className="max-h-full max-w-full rounded-md object-contain"
            />
          </div>
        ) : (
          <img
            src={src}
            alt={label}
            className="max-h-[70vh] w-full rounded-md object-contain"
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

export function RunImage({
  runId,
  relPath,
  label,
  testId,
  size = "thumb",
}: RunImageProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const [open, setOpen] = useState(false);
  const shotQuery = useQuery({
    queryKey: ["uitest", "screenshot", runId, relPath],
    queryFn: () => UitestApi.readScreenshot(runId, relPath),
    retry: false,
  });
  const full = size === "full";
  if (shotQuery.isError) {
    return (
      <p className="mt-1 text-xs text-muted-foreground">
        {t("uitest:run.screenshotFailed")}
      </p>
    );
  }
  if (!shotQuery.data) {
    return (
      <div
        className={cn(
          "mt-1 flex items-center justify-center rounded-md border border-border/50 bg-muted/40",
          full ? "h-32 w-full" : "h-16 w-24",
        )}
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
      </div>
    );
  }
  const src = `data:image/png;base64,${shotQuery.data}`;
  return (
    <>
      <button
        type="button"
        data-testid={testId}
        className={cn(
          "mt-1 block cursor-pointer overflow-hidden rounded-md border border-border/50 transition-colors hover:border-primary/30",
          full && "w-full",
        )}
        onClick={() => setOpen(true)}
      >
        {/* full：占满宽度、等比不裁切；thumb：64px 高的缩略图 */}
        <img
          src={src}
          alt={label}
          data-size={size}
          className={full ? "h-auto w-full" : "h-16 w-auto object-cover"}
        />
      </button>
      <ImageZoomDialog
        open={open}
        onOpenChange={setOpen}
        src={src}
        label={label}
        large={full}
      />
    </>
  );
}
