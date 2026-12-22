// src-react/domains/ai/uitest/components/prune-runs-dialog.tsx
/**
 * 清理旧记录对话框（DR 批2 Task 8，规格 DR37）：由运行记录页工具条的按钮受控打开
 * （不做 DialogTrigger 的做法）。天数下拉 30 / 90 / 180（缺省 30）。
 * - 预览经 React Query 取（键 ["uitest","prunePreview",workspaceId,beforeDays]、
 *   enabled: open）：打开或换了天数就 dryRun 一次，显示「将删除 N 条运行记录，释放
 *   约 X」（字节数走 formatBytes）；预览中「正在统计…」、失败显示原因；0 条但有
 *   残留目录（bytes > 0——删用例会留下没有运行记录的目录，DR37 的动机场景）显示
 *   「没有早于 N 天的运行记录；将清理约 X 的残留目录」，0 条且无残留目录才显示
 *   「没有可清理的记录」。预览区 aria-live="polite"，读屏播报这段文字的变化。
 *   键不放在 ["uitest","runs"] 下（终审修复 R-b1，A-M7）：runStarted 每次开跑都失效
 *   那个前缀，批量运行期间开着对话框的话每个用例开跑都要重算一遍预览（候选查询 +
 *   孤儿目录扫描 + 同步字节统计）；现在只有 runFinished 的整体失效与页面清理后的
 *   收尾（RunsView 的 usePruneSettled）盖得到它。
 * - 「删除」（红色）只在预览到手、此刻可信（没在出错态、真删没成功过——成功后的
 *   退出动画期间再点会发第二次真删）且有东西可删时可点：运行候选，或只有残留目录
 *   （主进程对「没有候选、只有孤儿目录」照删目录，界面上要走得到）。真删走
 *   useMutation：成功 toast（删掉的条数与释放的体积；只清了目录的变体不说「已删除
 *   0 条」；0 条且 0 字节复用「这个范围之内没有可清理的记录」）、调 onPruned、
 *   关框；失败 toast 原因、不关框。
 * - 删除进行中整个表单锁住：两个按钮与天数下拉禁用，Esc / 遮罩 / 叉也关不掉——关掉
 *   再重开会新建一份 mutation（isPending 为假、预览可能是旧缓存），「删除」就能再点
 *   一次。锁是一个 ref，mutation 的 onMutate 上锁、onSettled 解锁；Dialog 的
 *   onOpenChange 在锁着时拒绝关闭，真删成功后的关框走的是直接调外层的 onOpenChange。
 * - 表单状态放在内层组件里，随对话框内容一起挂载、一起卸载：每次打开天数都回到
 *   30、预览重新取。失效哪些查询由页面决定（对话框不知道页面有什么），所以只在
 *   真删成功后回调 onPruned。
 * - 关框后焦点还给工具条的入口按钮（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90）：
 *   经 hooks/use-return-focus 接 onCloseAutoFocus（没有 trigger 的受控对话框，
 *   Radix 关框时不还焦点）。
 */
import { useId, useRef, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { formatBytes } from "@/domains/app-settings/model/storage-display";
import { UitestApi, type UitestRunPruneResult } from "../api/uitest.api";
import { useReturnFocus } from "../hooks/use-return-focus";
import { FormField } from "./case-table/selects";
import { HOVER_CLASS, POPOVER_CLASS } from "./ui-classes";

export interface PruneRunsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 当前工作空间——runPrune 的入参 */
  workspaceId: number;
  /** 真删成功之后（页面据此失效查询） */
  onPruned: () => void;
}

/** 天数下拉的三个取值（主进程 runPrune 只收这三个）与缺省值 */
const PRUNE_DAYS: readonly number[] = [30, 90, 180];
const DEFAULT_DAYS = 30;

export function PruneRunsDialog({
  open,
  onOpenChange,
  workspaceId,
  onPruned,
}: PruneRunsDialogProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  // 真删进行中的锁：锁着时 Esc / 遮罩 / 叉关不掉框
  const deleting = useRef(false);
  const onCloseAutoFocus = useReturnFocus(open);
  const handleOpenChange = (next: boolean) => {
    if (!next && deleting.current) return;
    onOpenChange(next);
  };
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className={POPOVER_CLASS}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>{t("uitest:prune.title")}</DialogTitle>
          {/* 后果写清楚：删了什么、能不能撤销 */}
          <DialogDescription>{t("uitest:prune.description")}</DialogDescription>
        </DialogHeader>
        {/* 关着就不挂载：每次打开天数都回到 30 */}
        <PruneForm
          open={open}
          workspaceId={workspaceId}
          deleting={deleting}
          onPruned={onPruned}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

/** 预览（dryRun）：打开或换了天数就重取——键里是工作空间与天数；关着不取 */
function usePrunePreview(
  open: boolean,
  workspaceId: number,
  beforeDays: number,
) {
  return useQuery({
    queryKey: ["uitest", "prunePreview", workspaceId, beforeDays],
    queryFn: () =>
      UitestApi.runPrune({ workspaceId, beforeDays, dryRun: true }),
    enabled: open,
  });
}

/** 释放的体积（formatBytes）：有候选与只有残留目录两种文案共用 */
function freedSize(result: UitestRunPruneResult): string {
  return formatBytes(result.bytes);
}

/** 预览 / 完成文案的插值：条数 + 释放的体积（formatBytes） */
function pruneAmount(result: UitestRunPruneResult): {
  count: number;
  size: string;
} {
  return { count: result.count, size: freedSize(result) };
}

/** 真删成功的提示三分支：有候选报条数与体积；没有候选、只清了残留目录的不说
 *  「已删除 0 条运行记录」；0 条且 0 字节（预览之后残留目录已被别处清掉）复用
 *  预览的「这个范围之内没有可清理的记录」——不说「已清理约 0 B 的残留目录」
 *  （DR 批4 Task 16，台账 P3-140） */
function pruneDoneText(t: TFunction, result: UitestRunPruneResult): string {
  if (result.count > 0) return t("uitest:prune.done", pruneAmount(result));
  if (result.bytes > 0) {
    return t("uitest:prune.doneOrphans", { size: freedSize(result) });
  }
  return t("uitest:prune.previewNothing");
}

/** 真删：进行中上锁；成功 toast、onPruned、关框；失败 toast 原因、不关框 */
function usePrune(
  deleting: { current: boolean },
  workspaceId: number,
  beforeDays: number,
  onPruned: () => void,
  onDone: () => void,
) {
  const { t } = useTranslation(["uitest"]);
  return useMutation({
    onMutate: () => {
      deleting.current = true;
    },
    mutationFn: () =>
      UitestApi.runPrune({ workspaceId, beforeDays, dryRun: false }),
    onSuccess: (result) => {
      toast.success(pruneDoneText(t, result));
      onPruned();
      onDone();
    },
    onError: (error) => {
      toast.error(t("uitest:prune.failed", { message: mapIpcError(error) }));
    },
    onSettled: () => {
      deleting.current = false;
    },
  });
}

function PruneForm({
  open,
  workspaceId,
  deleting,
  onPruned,
  onDone,
}: {
  open: boolean;
  workspaceId: number;
  /** 外层的锁：真删进行中为 true */
  deleting: { current: boolean };
  onPruned: () => void;
  /** 关闭对话框（取消，或真删成功后） */
  onDone: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest", "common"]);
  const daysId = useId();
  const [beforeDays, setBeforeDays] = useState<number>(DEFAULT_DAYS);
  const preview = usePrunePreview(open, workspaceId, beforeDays);
  const prune = usePrune(deleting, workspaceId, beforeDays, onPruned, onDone);
  // 「删除」可点：预览到手且此刻可信（出错态里 React Query 同键失败保留上次的
  // data；真删成功后的退出动画期间再点会发第二次真删），且有东西可删——运行候选，
  // 或只有残留目录（主进程对「没有候选、只有孤儿目录」照删目录）
  const canDelete =
    preview.data !== undefined &&
    !preview.isError &&
    !prune.isSuccess &&
    (preview.data.count > 0 || preview.data.bytes > 0);
  return (
    <div className="space-y-4">
      <FormField id={daysId} label={t("uitest:prune.daysLabel")}>
        <DaysSelect
          id={daysId}
          value={beforeDays}
          disabled={prune.isPending}
          onChange={setBeforeDays}
        />
      </FormField>
      <div
        data-testid="prune-preview"
        aria-live="polite"
        className="rounded-md bg-primary-subtle/40 px-3 py-2 text-sm"
      >
        <PrunePreviewText preview={preview} beforeDays={beforeDays} />
      </div>
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          disabled={prune.isPending}
          className={HOVER_CLASS}
          onClick={onDone}
        >
          {t("common:cancel")}
        </Button>
        <Button
          type="button"
          variant="destructive"
          data-testid="prune-confirm"
          disabled={!canDelete || prune.isPending}
          onClick={() => prune.mutate()}
        >
          {prune.isPending && (
            <Loader2 className="animate-spin" aria-hidden="true" />
          )}
          {prune.isPending ? t("uitest:prune.deleting") : t("common:delete")}
        </Button>
      </DialogFooter>
    </div>
  );
}

/** 天数下拉（Radix Select：value 是字符串，翻回数字）；触发器上显示的文字显式给 */
function DaysSelect({
  id,
  value,
  disabled,
  onChange,
}: {
  /** 透传给触发器，供 <Label htmlFor={id}> 关联 */
  id: string;
  value: number;
  disabled: boolean;
  onChange: (days: number) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <Select
      value={String(value)}
      onValueChange={(next) => onChange(Number(next))}
      disabled={disabled}
    >
      <SelectTrigger id={id} data-testid="prune-days" className="h-7 w-36">
        <SelectValue>
          {t("uitest:prune.daysOption", { days: value })}
        </SelectValue>
      </SelectTrigger>
      <SelectContent className={POPOVER_CLASS}>
        {PRUNE_DAYS.map((days) => (
          <SelectItem key={days} value={String(days)}>
            {t("uitest:prune.daysOption", { days })}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** 预览文案的五态：统计中 / 失败（原因）/ 条数与体积 / 只有残留目录（天数与
 *  体积）/ 没有可清理的（0 条且无残留目录） */
function PrunePreviewText({
  preview,
  beforeDays,
}: {
  preview: ReturnType<typeof usePrunePreview>;
  /** 当前选的天数：只有残留目录的文案里要报「早于 N 天」 */
  beforeDays: number;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  if (preview.isPending) return <>{t("uitest:prune.loading")}</>;
  if (preview.isError) {
    return (
      <span className="text-destructive">
        {t("uitest:prune.previewFailed", {
          message: mapIpcError(preview.error),
        })}
      </span>
    );
  }
  if (preview.data.count > 0) {
    return <>{t("uitest:prune.preview", pruneAmount(preview.data))}</>;
  }
  if (preview.data.bytes > 0) {
    return (
      <>
        {t("uitest:prune.previewOrphans", {
          days: beforeDays,
          size: freedSize(preview.data),
        })}
      </>
    );
  }
  return <>{t("uitest:prune.previewNothing")}</>;
}
