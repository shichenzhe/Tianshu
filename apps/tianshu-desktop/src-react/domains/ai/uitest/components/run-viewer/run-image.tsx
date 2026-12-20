// src-react/domains/ai/uitest/components/run-viewer/run-image.tsx
/**
 * 读图（DR 批2 Task 5；旧详情页的 ShotPreview 原样搬来改名——失败截图 /
 * 基线 / 差异图共用）：readScreenshot（经 screenshotRead IPC，runs 域与
 * baselines 基线域同一个口）返回 png base64，拼 data URL；读取中转圈占位、
 * 失败给占位文案、成功给缩略图按钮（data-testid=testId），点击弹出放大
 * Dialog。查询键 ["uitest","screenshot",runId,relPath]——「设为新基线」成功
 * 后失效的就是它（screenshot-tab）。
 */
import { useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { UitestApi } from "../../api/uitest.api";

export interface RunImageProps {
  runId: number;
  /** 相对数据根的路径（runs 域截图 / baselines 域基线 / diff 图） */
  relPath: string;
  /** 缩略图 alt 与放大 Dialog 标题 */
  label: string;
  /** 缩略图按钮的 data-testid */
  testId: string;
}

/** 放大看图：Dialog 里整图铺满宽度、限高 70vh */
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
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl border border-border/50 rounded-lg shadow-lg">
        <DialogTitle className="text-sm font-medium">{label}</DialogTitle>
        <img
          src={src}
          alt={label}
          className="max-h-[70vh] w-full rounded-md object-contain"
        />
      </DialogContent>
    </Dialog>
  );
}

export function RunImage({
  runId,
  relPath,
  label,
  testId,
}: RunImageProps): JSX.Element | null {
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
      <div className="mt-1 flex h-16 w-24 items-center justify-center rounded-md border border-border/50 bg-muted/40">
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
        className="mt-1 block cursor-pointer overflow-hidden rounded-md border border-border/50 transition-colors hover:border-primary/30"
        onClick={() => setOpen(true)}
      >
        <img src={src} alt={label} className="h-16 w-auto object-cover" />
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
