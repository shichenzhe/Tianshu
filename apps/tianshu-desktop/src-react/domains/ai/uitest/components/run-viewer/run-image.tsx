// src-react/domains/ai/uitest/components/run-viewer/run-image.tsx
/**
 * 读图（DR 批2 Task 5；旧详情页的 ShotPreview 原样搬来改名——失败截图 /
 * 基线 / 差异图共用）：readScreenshot（经 screenshotRead IPC，runs 域与
 * baselines 基线域同一个口）返回 png base64，拼 data URL；读取中转圈占位、
 * 失败给占位文案、成功给图片按钮（data-testid=testId），点击弹出放大 Dialog。
 * 只有一种显示形态：占满容器宽度、等比不裁切、高度自适应——运行结果页右栏
 * 查看器用（规格 DR31「当前步的截图放大显示，可点开全屏」）；放大框开到视口
 * 的 90%（图等比缩放不溢出）。旧详情页步骤行里的缩略图形态随旧页退场（DR
 * 批2 终审修复 V-M2），不再保留 size 开关——免得新调用方漏传就静默得到缩略图。
 * 查询键 ["uitest","screenshot",runId,relPath]——「设为新基线」成功后失效的
 * 就是它（screenshot-tab）。
 * 放大框关框后焦点还给图片按钮（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90）：经
 * hooks/use-return-focus 接 onCloseAutoFocus（没有 trigger 的受控对话框，Radix
 * 关框时不还焦点）。
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { UitestApi } from "../../api/uitest.api";
import { useReturnFocus } from "../../hooks/use-return-focus";
import { POPOVER_CLASS } from "../runs-classes";

export interface RunImageProps {
  runId: number;
  /** 相对数据根的路径（runs 域截图 / baselines 域基线 / diff 图） */
  relPath: string;
  /** 图的 alt / 并排时的标签 / 放大 Dialog 标题 */
  label: string;
  /** 图片按钮的 data-testid */
  testId: string;
}

/** 放大看图：开到视口的 90%（图在剩余空间里等比缩放、不溢出） */
function ImageZoomDialog({
  open,
  onOpenChange,
  src,
  label,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  src: string;
  label: string;
}): JSX.Element {
  const onCloseAutoFocus = useReturnFocus(open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={`flex h-[90vh] w-[90vw] max-w-[90vw] flex-col gap-2 overflow-hidden ${POPOVER_CLASS} p-4`}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogTitle className="text-sm font-medium">{label}</DialogTitle>
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <img
            src={src}
            alt={label}
            className="max-h-full max-w-full rounded-md object-contain"
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function RunImage({
  runId,
  relPath,
  label,
  testId,
}: RunImageProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const [open, setOpen] = useState(false);
  const shotQuery = useQuery({
    queryKey: ["uitest", "screenshot", runId, relPath],
    queryFn: () => UitestApi.readScreenshot(runId, relPath),
    retry: false,
  });
  if (shotQuery.isError) {
    return (
      <p className="mt-1 text-xs text-muted-foreground">
        {t("uitest:run.screenshotFailed")}
      </p>
    );
  }
  if (!shotQuery.data) {
    return (
      <div className="mt-1 flex h-32 w-full items-center justify-center rounded-md border border-border/50 bg-muted/40">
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
        className="mt-1 block w-full cursor-pointer overflow-hidden rounded-md border border-border/50 transition-colors hover:border-primary/30"
        onClick={() => setOpen(true)}
      >
        {/* 占满宽度、等比不裁切 */}
        <img src={src} alt={label} className="h-auto w-full" />
      </button>
      <ImageZoomDialog
        open={open}
        onOpenChange={setOpen}
        src={src}
        label={label}
      />
    </>
  );
}
