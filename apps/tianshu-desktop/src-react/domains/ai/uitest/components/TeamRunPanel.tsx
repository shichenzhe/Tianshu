// src-react/domains/ai/uitest/components/TeamRunPanel.tsx
/**
 * 团队「调度」「运行」两区（uitest 四期三线 T5，spec 2026-11-29 §6）：
 * TeamLibraryPanel registered 相位内嵌本组件，父面先做 uitestRun 能力门
 * （连接运行时上报值判定，勿 import CAPABILITIES 常量）——无键整区隐藏
 * 零报错，团队用例面照旧。
 * - 调度区（R89）：列表行（名称/调度文案/下次运行/目标用例数/创建者/启用
 *   态徽标）+ 新建对话框（名称 + SchedulePicker 照桌面 automation 先例
 *   直用——团队面无有效期字段，空有效期 no-op + 中心用例多选）+ owner 侧
 *   立即运行/暂停恢复（toggle）/删除（确认弹层——删除级联 run 记录）
 * - 权限显示门（R89 创建者或 owner）：owner 全量操作；成员侧行归属由被控
 *   端行级 mine 自证（createdByMemberId === 本机 memberId——team/info 只回
 *   role 无 memberId，UI 无法自判创建者），mine 行放行创建者三操作（T5
 *   fix F1），其余 fail-closed 隐藏并显「仅创建者或 owner」徽标（M4：本人
 *   行不显徽标降噪）；越权操作仍由被控端 403+forbidden 审计兜底
 * - 运行区（R95 全员可读）：runList 行（用例名/状态/触发来源/时间/触发者/
 *   步骤统计）+ 按中心用例筛选（缺省全员 run 面）+ 行点击展开 runGet
 *   详情（步骤行 + 截图/diff 内嵌图——runArtifact 流读图拼 data URL，
 *   library readImage 消费先例同款；步骤行点击选中看「网络/DOM」trace
 *   段——工程版批 5 EN13 runTraceRead，与本地运行结果页的查看器同构）
 * - 用例列表行「运行」按钮（caseRun 受理）在父面 CentralCaseRow
 * - 关注铃铛（四期五线 T3，spec 2026-11-30 §3）：调度行 schedule 粒度
 *   铃铛（following/onToggleFollow 父面下传——乐观态与用例行铃铛共用）；
 *   运行区订阅 uitestRun.finished 事件失效 runList（10s 轮询双保险）
 * - 对话框关框后焦点还给打开它的按钮（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90）：
 *   新建调度对话框与调度行的删除确认经 hooks/use-return-focus 接
 *   onCloseAutoFocus（没有 trigger 的受控对话框，Radix 关框时不还焦点）
 * - 外观（DR 批4 Task 11，规格 DR55，裁定 B4-25 / B4-26）：运行状态徽标是
 *   StatusPill（运行中带转圈，与模块其余地方一致）；调度 / 运行两个行列表各套
 *   LIST_FRAME_CLASS 外框（分隔线代替行距），面板与子区块的纵向间距 gap-3
 * - 混版本门控（FG 批，台账 P2-9）：父面下传 framesCapable（连接运行时能力含
 *   uitestFrames）——没上报时「新建调度」与调度行「立即运行」两个入口经
 *   hooks/use-frames-gate 拦下目标用例带 frames 的（列表行不带 stepsJson，逐个
 *   拉详情看原始 JSON；toast 点名、不发请求、对话框不关）；上报了零请求不多拦。
 *   调度启停不拦（到期触发桌面拦不住，由服务端执行器守卫兜）
 */
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Bell,
  BellOff,
  CalendarClock,
  Loader2,
  PlayCircle,
  Plus,
} from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SchedulePicker } from "@/domains/ai/automation/components/SchedulePicker";
import type { ScheduleConfig } from "@/domains/ai/automation/api/schedule.schema";
import { validateSchedule } from "@/domains/ai/automation/lib/schedule-text";
import {
  formatDateTime,
  formatDuration,
} from "@/domains/ai/automation/lib/run-display";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { on } from "@/lib/ipc";
import CaseLibraryApi, {
  type CentralCaseSummary,
} from "../api/case-library.api";
import UitestRunApi, {
  type FollowTargetType,
  type TeamRunRow,
  type TeamScheduleRow,
} from "../api/uitest-run.api";
import { stepStatusKey, upperFirst } from "../lib/display";
import { useFramesGate } from "../hooks/use-frames-gate";
import { useReturnFocus } from "../hooks/use-return-focus";
import { HOVER_CLASS, LIST_FRAME_CLASS, POPOVER_CLASS } from "./ui-classes";
import { StatusPill } from "./status-pill";
import {
  StepTraceBlock,
  traceStepAtRow,
  type TraceLoadState,
} from "./TraceStepSection";

/** 新建调度缺省配置（automation task-form DEFAULT_SCHEDULE 同款——daily
 *  09:00 即合法可提交，避免 null 起步的「摘要未完成」死区） */
const DEFAULT_SCHEDULE: ScheduleConfig = {
  mode: "periodic",
  kind: "daily",
  time: "09:00",
};

/** 新建调度对话框（名称 + 中心用例多选 + SchedulePicker）：
 *  name 非空 + 用例 ≥1 + 调度配置合法（validateSchedule）才可提交。提交先过
 *  混版本门控（FG 批，台账 P2-9）：连接没上报 uitestFrames 而所选用例带
 *  frames → toast 点名、不发 scheduleCreate、对话框不关 */
function ScheduleCreateDialog({
  open,
  onOpenChange,
  connId,
  cases,
  framesCapable,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connId: string;
  cases: CentralCaseSummary[];
  /** 连接的运行时能力含 uitestFrames（FG 批混版本门控——父面下传） */
  framesCapable: boolean;
}) {
  const { t } = useTranslation(["uitest", "common"]);
  const queryClient = useQueryClient();
  const onCloseAutoFocus = useReturnFocus(open);
  const framesGate = useFramesGate(connId, framesCapable);
  const [name, setName] = useState("");
  const [schedule, setSchedule] = useState<ScheduleConfig | null>(
    DEFAULT_SCHEDULE,
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // 打开重置（名字/选择清零；调度配置回缺省——上一次草稿不残留）
  useEffect(() => {
    if (open) {
      setName("");
      setSelectedIds([]);
      setSchedule(DEFAULT_SCHEDULE);
    }
  }, [open]);

  const validityOk =
    schedule !== null &&
    validateSchedule(
      schedule,
      { startAt: undefined, endAt: undefined },
      new Date(),
    ) === "ok";
  const canSubmit =
    name.trim().length > 0 && selectedIds.length > 0 && validityOk && !saving;

  function toggleCase(id: string) {
    setSelectedIds((ids) =>
      ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
    );
  }

  /** 所选用例的名字（混版本门控的 toast 点名用；不在列表里的回 id） */
  const nameOf = (id: string) => cases.find((c) => c.id === id)?.name ?? id;

  async function handleCreate() {
    if (!canSubmit || schedule === null) return;
    setSaving(true);
    try {
      // 混版本门控（FG 批）：拦下只 toast、早退——对话框留在原地，用户可以换用例
      if (!(await framesGate.allowsCentralCases(selectedIds, nameOf))) return;
      await UitestRunApi.scheduleCreate(
        {
          name: name.trim(),
          scheduleJson: JSON.stringify(schedule),
          centralCaseIds: selectedIds,
        },
        connId,
      );
      toast.success(t("uitest:team.scheduleCreated"));
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "teamSchedules"],
      });
      onOpenChange(false);
    } catch (e) {
      toast.error(t("uitest:team.actionFailed", { message: mapIpcError(e) }));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="team-schedule-dialog"
        className={`max-w-lg ${POPOVER_CLASS}`}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>{t("uitest:team.scheduleCreateButton")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>{t("uitest:team.scheduleNameLabel")}</Label>
            <Input
              value={name}
              aria-label={t("uitest:team.scheduleNameLabel")}
              placeholder={t("uitest:team.scheduleNamePlaceholder")}
              data-testid="team-schedule-name"
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label>{t("uitest:team.scheduleCasesLabel")}</Label>
            {cases.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("uitest:team.scheduleCasesEmpty")}
              </p>
            ) : (
              <div className="max-h-32 space-y-0.5 overflow-y-auto rounded-lg border border-border/50 p-2">
                {cases.map((c) => (
                  <label
                    key={c.id}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-primary-subtle"
                  >
                    <Checkbox
                      checked={selectedIds.includes(c.id)}
                      aria-label={c.name}
                      onCheckedChange={() => toggleCase(c.id)}
                    />
                    <span className="min-w-0 truncate text-foreground">
                      {c.name}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
          {/* scheduleJson 选择器照桌面 automation 先例直用 SchedulePicker；
              团队面契约无有效期字段（ScheduleCreateDto 无 validity）——
              showValidity={false} 隐藏有效期段（fix M3：不留死 UI 吞输入），
              validity/onValidityChange 为组件必填签名占位 no-op */}
          <SchedulePicker
            value={schedule}
            onChange={setSchedule}
            validity={{}}
            onValidityChange={() => {}}
            showValidity={false}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common:cancel")}
          </Button>
          <Button disabled={!canSubmit} onClick={() => void handleCreate()}>
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              t("uitest:team.scheduleCreateAction")
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 调度行：名称/调度文案/下次运行/目标用例数/创建者 + 启用态徽标；
 *  可管理侧（owner 或 mine 行）三操作（立即运行/暂停恢复/删除——删除带
 *  确认弹层），其余显「仅创建者或 owner」徽标（权限显示门见头注释）。
 *  关注铃铛（四期五线 T3，schedule 粒度）：following/onToggleFollow 由
 *  父面 useFollowBell 下传（乐观态与用例行铃铛共用一套），点击
 *  {targetType:schedule, targetId:taskId 字符串化}。「立即运行」过混版本门控
 *  （FG 批，台账 P2-9）：连接没上报 uitestFrames 而目标用例带 frames → toast
 *  点名、不发 scheduleRunNow */
function ScheduleRow({
  row,
  connId,
  canManage,
  framesCapable,
  following,
  onToggleFollow,
}: {
  row: TeamScheduleRow;
  connId: string;
  canManage: boolean;
  /** 连接的运行时能力含 uitestFrames（FG 批混版本门控——父面下传） */
  framesCapable: boolean;
  following: boolean;
  onToggleFollow: () => void;
}) {
  const { t } = useTranslation(["uitest", "common"]);
  const queryClient = useQueryClient();
  const framesGate = useFramesGate(connId, framesCapable);
  const [busy, setBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  // 确认删除后行已卸载、记下的「删除」按钮还不回焦点（focus() 无效，落回 body）；
  // 取消时还给它
  const onDeleteCloseAutoFocus = useReturnFocus(deleteOpen);

  /** 行内操作的公共外壳。action 回 false = 被入口门控拦下（自己弹过提示）：
   *  不弹成功 toast、不失效、原样回 false */
  async function runAction(
    action: () => Promise<boolean | void>,
    okKey: string,
    invalidateKeys: string[][],
  ): Promise<boolean> {
    setBusy(true);
    try {
      const done = await action();
      if (done === false) return false;
      toast.success(t(okKey));
      for (const key of invalidateKeys) {
        await queryClient.invalidateQueries({ queryKey: key });
      }
      return true;
    } catch (e) {
      toast.error(t("uitest:team.actionFailed", { message: mapIpcError(e) }));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const handleToggle = () =>
    runAction(
      () =>
        UitestRunApi.scheduleToggle(
          { taskId: row.taskId, enabled: !row.enabled },
          connId,
        ),
      row.enabled
        ? "uitest:team.schedulePausedToast"
        : "uitest:team.scheduleResumedToast",
      [["uitest", "teamSchedules"]],
    );

  const handleRunNow = () =>
    runAction(
      async () => {
        if (!(await framesGate.allowsCentralCases(row.centralCaseIds))) {
          return false;
        }
        await UitestRunApi.scheduleRunNow(row.taskId, connId);
      },
      "uitest:team.scheduleRunNowSubmitted",
      [["uitest", "teamRuns"]],
    );

  const handleDelete = () =>
    runAction(
      () => UitestRunApi.scheduleDelete(row.taskId, connId),
      "uitest:team.scheduleDeleted",
      [
        ["uitest", "teamSchedules"],
        ["uitest", "teamRuns"],
      ],
    ).then((ok) => {
      if (ok) setDeleteOpen(false);
    });

  return (
    <div
      data-testid={`team-schedule-row-${row.taskId}`}
      className="px-3 py-2.5 hover:bg-primary-subtle"
    >
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
          {row.name}
        </p>
        {/* 关注铃铛（四期五线 T3，schedule 粒度） */}
        <Button
          variant="ghost"
          size="sm"
          data-testid={`team-schedule-follow-${row.taskId}`}
          className="h-7 w-7 shrink-0 p-0 hover:bg-primary-subtle hover:text-primary"
          aria-label={
            following
              ? t("uitest:team.followingButton")
              : t("uitest:team.followButton")
          }
          onClick={() => onToggleFollow()}
        >
          {following ? (
            <Bell className="h-3.5 w-3.5 text-primary" />
          ) : (
            <BellOff className="h-3.5 w-3.5" />
          )}
        </Button>
        {!row.enabled && (
          <Badge
            data-testid="team-schedule-paused-badge"
            variant="secondary"
            className="shrink-0 px-1.5 py-0"
          >
            {t("uitest:team.schedulePausedBadge")}
          </Badge>
        )}
        {canManage ? (
          <div className="flex shrink-0 gap-1">
            <Button
              variant="outline"
              size="sm"
              className={`h-7 px-2 text-xs ${HOVER_CLASS}`}
              disabled={busy}
              aria-label={t("uitest:team.scheduleRunNowButton")}
              onClick={() => void handleRunNow()}
            >
              {t("uitest:team.scheduleRunNowButton")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className={`h-7 px-2 text-xs ${HOVER_CLASS}`}
              disabled={busy}
              aria-label={t(
                row.enabled
                  ? "uitest:team.schedulePauseButton"
                  : "uitest:team.scheduleResumeButton",
              )}
              onClick={() => void handleToggle()}
            >
              {t(
                row.enabled
                  ? "uitest:team.schedulePauseButton"
                  : "uitest:team.scheduleResumeButton",
              )}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className={`h-7 px-2 text-xs text-muted-foreground ${HOVER_CLASS}`}
              disabled={busy}
              aria-label={t("uitest:team.scheduleDeleteButton")}
              onClick={() => setDeleteOpen(true)}
            >
              {t("uitest:team.scheduleDeleteButton")}
            </Button>
          </div>
        ) : (
          <Badge
            data-testid="team-schedule-owner-badge"
            variant="outline"
            className="shrink-0 border-primary/30 px-1.5 py-0 font-medium text-primary"
          >
            {t("uitest:team.scheduleOwnerOnlyBadge")}
          </Badge>
        )}
      </div>
      <p className="mt-0.5 flex flex-wrap gap-x-1.5 truncate text-xs text-muted-foreground">
        <span>{row.scheduleText}</span>
        <span>
          {t("uitest:team.scheduleNextRun")}：
          {row.nextRunAt !== null ? formatDateTime(row.nextRunAt) : "—"}
        </span>
        <span>
          {t("uitest:team.scheduleTargetCount", {
            count: row.centralCaseIds.length,
          })}
        </span>
        <span>
          {t("uitest:team.scheduleCreatedBy", { name: row.createdBy })}
        </span>
      </p>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent
          className={POPOVER_CLASS}
          onCloseAutoFocus={onDeleteCloseAutoFocus}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("uitest:team.scheduleDeleteTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("uitest:team.scheduleDeleteBody")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={() => void handleDelete()}
            >
              {t("common:confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** run 产物内嵌图（runArtifact 流读图——library readImage 消费先例同款
 *  data URL 形态）：读失败占位文案，读取中骨架框 */
function RunArtifactImage({
  connId,
  relPath,
  alt,
  testId,
}: {
  connId: string;
  relPath: string;
  alt: string;
  testId: string;
}) {
  const { t } = useTranslation(["uitest"]);
  const shotQuery = useQuery({
    queryKey: ["uitest", "teamRunArtifact", connId, relPath],
    queryFn: () => UitestRunApi.runArtifact(relPath, connId),
    retry: false,
  });
  if (shotQuery.isError) {
    return (
      <p className="text-xs text-muted-foreground">
        {t("uitest:team.runArtifactFailed")}
      </p>
    );
  }
  if (shotQuery.data === undefined) {
    return (
      <div className="flex h-16 w-24 items-center justify-center rounded-md border border-border/50 bg-muted/40">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
      </div>
    );
  }
  return (
    <figure className="min-w-0">
      <img
        data-testid={testId}
        src={`data:${shotQuery.data.mime};base64,${shotQuery.data.dataBase64}`}
        alt={alt}
        className="h-16 w-auto rounded-md border border-border/50 object-cover"
      />
      <figcaption className="text-xs text-muted-foreground">{alt}</figcaption>
    </figure>
  );
}

/** run 详情（runGet 聚合展开）：头部（状态/触发来源/步骤统计/耗时/错误
 *  原文）+ 步骤行（标题/状态/耗时 + 截图与 diff 内嵌图；EN13 点击选中
 *  → 选中步下方展「网络/DOM」trace 段——runTraceRead；它用的是
 *  TraceStepSection 本体，与本地运行结果页查看器的「网络 / DOM」标签
 *  （components/run-viewer/network-tab、dom-tab）不是同一份渲染——两边只共用
 *  TraceStepSection 里的 NetworkEntryList 与 traceStepAtRow） */
function TeamRunDetailSection({
  connId,
  runId,
}: {
  connId: string;
  runId: string;
}) {
  const { t } = useTranslation(["uitest"]);
  // 步骤选中态（EN13）：行 id 键（EN3 平铺同 stepIndex 行防双行命中）
  const [selectedStepRowId, setSelectedStepRowId] = useState<string | null>(
    null,
  );
  const detailQuery = useQuery({
    queryKey: ["uitest", "teamRunDetail", connId, runId],
    queryFn: () => UitestRunApi.runGet(runId, connId),
    retry: false,
  });
  // run 终态 trace（EN13）：详情成功拉到后才拉（runId 必已知——未知 id
  // 404 语义已在 runGet 直出，此处理论不触）；旧 run {trace:null} 段隐藏。
  // running 门（fix r1，照本地运行结果页 RunView 的 useRunTrace 同构）：运行中不拉不缓存——
  // runFinished 事件失效详情（下方订阅）→ status 翻终态 → 门放行重拉
  const traceQuery = useQuery({
    queryKey: ["uitest", "teamRunTrace", connId, runId],
    queryFn: () => UitestRunApi.runTraceRead(runId, connId),
    retry: false,
    enabled: detailQuery.isSuccess && detailQuery.data?.status !== "running",
  });
  const trace = traceQuery.data?.trace ?? null;
  const traceState: TraceLoadState = traceQuery.isError
    ? "error"
    : traceQuery.isPending
      ? "pending"
      : trace === null
        ? "absent"
        : "ready";

  if (detailQuery.isError) {
    return (
      <p className="px-3 py-2 text-sm text-destructive">
        {t("uitest:team.runDetailLoadFailed", {
          message: mapIpcError(detailQuery.error),
        })}
      </p>
    );
  }
  if (detailQuery.data === undefined) {
    return (
      <div className="flex justify-center py-3">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
      </div>
    );
  }
  const detail = detailQuery.data;
  const durationMs =
    detail.finishedAt !== null
      ? new Date(detail.finishedAt).getTime() -
        new Date(detail.startedAt).getTime()
      : null;
  return (
    <div
      data-testid="team-run-detail"
      className="space-y-1.5 rounded-lg border border-border/50 bg-muted/20 p-2.5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill status={detail.status} />
        <Badge
          variant="outline"
          className="border-primary/30 px-1.5 py-0 font-medium text-primary"
        >
          {t(`uitest:run.trigger${upperFirst(detail.triggerType)}`)}
        </Badge>
        <span className="text-xs text-muted-foreground">
          {t("uitest:run.stepsSummary", {
            passed: detail.stepPassed,
            total: detail.stepTotal,
          })}
        </span>
        {durationMs !== null && (
          <span className="text-xs text-muted-foreground">
            {formatDuration(durationMs)}
          </span>
        )}
      </div>
      {detail.errorText !== null && (
        <pre className="whitespace-pre-wrap rounded-md bg-destructive/10 p-2 text-xs text-destructive">
          {detail.errorText}
        </pre>
      )}
      <ol className="space-y-1">
        {detail.steps.map((step, pos) => (
          <li
            key={step.id}
            data-testid="team-run-step-row"
            className={`cursor-pointer rounded-lg border px-3 py-2 transition-colors ${
              selectedStepRowId === step.id
                ? "border-primary/40 bg-primary-subtle"
                : "border-border/50 hover:border-primary/20"
            }`}
            onClick={(e) => {
              // 行内嵌交互件（内嵌图放大/DOM 折叠器）不劫持选中
              if (
                (e.target as HTMLElement).closest("button, a, details, img")
              ) {
                return;
              }
              setSelectedStepRowId((id) => (id === step.id ? null : step.id));
            }}
          >
            <p className="flex flex-wrap items-center gap-1.5 text-sm">
              <span className="text-xs text-muted-foreground">
                {step.stepIndex + 1}.
              </span>
              <span className="min-w-0 flex-1 font-medium text-foreground">
                {step.stepTitle}
              </span>
              <span
                className={`shrink-0 text-xs font-medium ${
                  step.status === "failed" || step.status === "error"
                    ? "text-destructive"
                    : step.status === "skipped"
                      ? "text-muted-foreground"
                      : "text-emerald-600 dark:text-emerald-400"
                }`}
              >
                {t(stepStatusKey(step.status))}
              </span>
              {step.durationMs !== null && (
                <span className="shrink-0 text-xs text-muted-foreground">
                  {formatDuration(step.durationMs)}
                </span>
              )}
            </p>
            {/* errorText 对每一步都是 outcome.detail（server 侧映射）——通过步
                挂着「出现对话框并已取消」这类提示时也非空。取色照本地运行结果页
                的步骤清单按状态：failed / error 红字，其余弱化色 */}
            {step.errorText !== null && (
              <p
                className={`mt-0.5 text-xs ${
                  step.status === "failed" || step.status === "error"
                    ? "text-destructive"
                    : "text-muted-foreground"
                }`}
              >
                {step.errorText}
              </p>
            )}
            {(step.screenshotRelPath !== null ||
              step.diffImageRelPath !== null) && (
              <div className="mt-1.5 flex flex-wrap items-start gap-3">
                {step.screenshotRelPath !== null && (
                  <RunArtifactImage
                    connId={connId}
                    relPath={step.screenshotRelPath}
                    alt={t("uitest:team.runShotLabel")}
                    testId="team-run-shot"
                  />
                )}
                {step.diffImageRelPath !== null && (
                  <RunArtifactImage
                    connId={connId}
                    relPath={step.diffImageRelPath}
                    alt={t("uitest:team.runDiffLabel")}
                    testId="team-run-diff"
                  />
                )}
              </div>
            )}
            {selectedStepRowId === step.id && (
              <StepTraceBlock
                state={traceState}
                step={traceStepAtRow(detail.steps, pos, trace)}
              />
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** run 列表行：用例名/状态/触发来源 + 时间/触发者/步骤统计；点击展开详情。
 *  行与展开的详情同在一个格子里（列表外框的分隔线落在两次运行之间，不切在
 *  行和它自己的详情之间）；详情卡随行的 px-3 缩进、上下各留一点空，不贴着
 *  行底、分隔线与外框的侧边 */
function RunRow({
  row,
  connId,
  caseName,
  open,
  onToggle,
}: {
  row: TeamRunRow;
  connId: string;
  /** 中心用例名（已删用例回退显示 id——快照 id 恒在场） */
  caseName: string;
  open: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation(["uitest"]);
  return (
    <div>
      <div
        data-testid={`team-run-row-${row.id}`}
        className="cursor-pointer px-3 py-2.5 hover:bg-primary-subtle"
        onClick={onToggle}
      >
        {/* 徽标渲染的是 div：这里不能是 <p>（React 开发态告警，DR 批4 修复波 B-5） */}
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className="min-w-0 flex-1 truncate font-medium text-foreground">
            {caseName}
          </span>
          <StatusPill status={row.status} />
          <Badge
            variant="outline"
            className="border-primary/30 px-1.5 py-0 font-medium text-primary"
          >
            {t(`uitest:run.trigger${upperFirst(row.triggerType)}`)}
          </Badge>
        </div>
        <p className="mt-0.5 flex flex-wrap gap-x-1.5 truncate text-xs text-muted-foreground">
          <span>{formatDateTime(row.startedAt)}</span>
          <span>
            {t("uitest:team.runTriggeredBy", { name: row.triggeredBy })}
          </span>
          <span>
            {t("uitest:run.stepsSummary", {
              passed: row.stepPassed,
              total: row.stepTotal,
            })}
          </span>
        </p>
      </div>
      {open && (
        <div className="px-3 py-1.5">
          <TeamRunDetailSection connId={connId} runId={row.id} />
        </div>
      )}
    </div>
  );
}

/** 团队「调度」「运行」两区主体（父面已过 uitestRun 能力门 + registered
 *  相位）：调度列表/新建对话框 + 运行列表/筛选/详情展开。关注铃铛（四期
 *  五线 T3，schedule 粒度）经 followingKeys+onToggleFollow 下传（乐观态
 *  在父面 useFollowBell——与用例行铃铛共用一套）；运行区订阅
 *  server:event:<connId> 的 uitestRun.finished 失效 runList（10s 轮询
 *  双保险——事件到达即刷新，轮询兜底） */
export default function TeamRunPanel({
  connId,
  role,
  framesCapable,
  followingKeys,
  onToggleFollow,
}: {
  connId: string;
  /** 本机成员角色（父面 teamInfo 探活结果——registered 相位恒有值） */
  role: "owner" | "member";
  /** 连接的运行时能力含 uitestFrames（FG 批混版本门控，台账 P2-9——父面按
   *  运行时上报值派生；假时新建调度 / 立即运行都先过 hooks/use-frames-gate） */
  framesCapable: boolean;
  /** 关注行键集（父面 followList 行 + 乐观覆盖合并后的判定源） */
  followingKeys: Set<string>;
  /** 关注切换（父面 useFollowBell.toggle——乐观更新+失败回滚在彼处） */
  onToggleFollow: (targetType: FollowTargetType, targetId: string) => void;
}) {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [runsFilter, setRunsFilter] = useState<string | null>(null);
  const [openRunId, setOpenRunId] = useState<string | null>(null);

  const schedulesQuery = useQuery({
    queryKey: ["uitest", "teamSchedules", connId],
    queryFn: () => UitestRunApi.scheduleList(connId),
  });
  const runsQuery = useQuery({
    queryKey: ["uitest", "teamRuns", connId, runsFilter],
    queryFn: () => UitestRunApi.runList(connId, runsFilter ?? undefined),
    // 运行为短生命周期状态（受理 202 → 入队执行 → 终态），10s 轮询收敛
    // 「稍后可见」承诺（fix F2——受理失效 + 到期重拉双路，防滞旧列表）
    refetchInterval: 10_000,
  });
  // run 终态事件刷新（四期五线 T3）：主进程白名单广播 uitestRun.finished
  // → 失效本连接 runList（前缀键——筛选变体一并刷新）；10s 轮询双保险。
  // 展开中 run 详情/trace 键同批失效（EN13 fix r1）：详情翻终态后
  // traceQuery 的 running 门放行重拉真 trace（详情陈旧徽标随之收敛）
  useEffect(() => {
    const off = on(`server:event:${connId}`, (_event, frame) => {
      const type = (frame as { type?: string } | null)?.type;
      if (type === "uitestRun.finished") {
        void queryClient.invalidateQueries({
          queryKey: ["uitest", "teamRuns", connId],
        });
        void queryClient.invalidateQueries({
          queryKey: ["uitest", "teamRunDetail", connId],
        });
        void queryClient.invalidateQueries({
          queryKey: ["uitest", "teamRunTrace", connId],
        });
      }
    });
    return off;
  }, [connId, queryClient]);
  // 中心用例列表（与父面 TeamLibraryPanel 同键同源——缓存共享零重复请求；
  // 新建对话框候选与运行筛选行名解析共用）
  const casesQuery = useQuery({
    queryKey: ["uitest", "centralCases", connId],
    queryFn: () => CaseLibraryApi.list(connId),
  });
  const cases = useMemo(() => casesQuery.data ?? [], [casesQuery.data]);
  const caseNameById = useMemo(
    () => new Map(cases.map((c) => [c.id, c.name])),
    [cases],
  );

  return (
    <section
      data-testid="team-run-section"
      className="flex flex-col gap-3 border-t border-border/50 pt-3"
    >
      {/* —— 调度区（R89）—— */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
            <CalendarClock className="h-4 w-4 text-muted-foreground" />
            {t("uitest:team.scheduleTitle")}
          </h3>
          <Button
            variant="outline"
            size="sm"
            className={`h-7 ${HOVER_CLASS}`}
            onClick={() => setCreateOpen(true)}
          >
            <Plus className="mr-1 h-3.5 w-3.5" />
            {t("uitest:team.scheduleCreateButton")}
          </Button>
        </div>
        {schedulesQuery.isError ? (
          <p className="py-2 text-sm text-destructive">
            {t("uitest:team.scheduleLoadFailed", {
              message: mapIpcError(schedulesQuery.error),
            })}
          </p>
        ) : schedulesQuery.isPending ? (
          <div className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t("common:loading")}
          </div>
        ) : (schedulesQuery.data ?? []).length === 0 ? (
          <p
            data-testid="team-schedules-empty"
            className="py-2 text-center text-sm text-muted-foreground"
          >
            {t("uitest:team.scheduleEmpty")}
          </p>
        ) : (
          <div className={LIST_FRAME_CLASS}>
            {(schedulesQuery.data ?? []).map((row) => (
              <ScheduleRow
                key={row.taskId}
                row={row}
                connId={connId}
                // 权限显示门（R89 + fix F1）：owner 全量或行归属自证 mine
                // （被控端 createdByMemberId === 本机 memberId）——创建者
                // 自管理恢复；其余成员 fail-closed 显徽标（M4：本人行不再
                // 显「仅创建者或 owner」噪声）
                canManage={role === "owner" || row.mine}
                framesCapable={framesCapable}
                following={followingKeys.has(`schedule:${String(row.taskId)}`)}
                onToggleFollow={() =>
                  onToggleFollow("schedule", String(row.taskId))
                }
              />
            ))}
          </div>
        )}
      </div>

      {/* —— 运行区（R95 全员可读）—— */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
            <PlayCircle className="h-4 w-4 text-muted-foreground" />
            {t("uitest:team.runTitle")}
          </h3>
          <Select
            value={runsFilter ?? "all"}
            onValueChange={(v) => setRunsFilter(v === "all" ? null : v)}
          >
            <SelectTrigger
              className="h-8 w-44"
              aria-label={t("uitest:team.runFilterLabel")}
            >
              <SelectValue placeholder={t("uitest:team.runFilterLabel")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">
                {t("uitest:team.runFilterAll")}
              </SelectItem>
              {cases.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {runsQuery.isError ? (
          <p className="py-2 text-sm text-destructive">
            {t("uitest:team.runLoadFailed", {
              message: mapIpcError(runsQuery.error),
            })}
          </p>
        ) : runsQuery.isPending ? (
          <div className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t("common:loading")}
          </div>
        ) : (runsQuery.data ?? []).length === 0 ? (
          <p
            data-testid="team-runs-empty"
            className="py-2 text-center text-sm text-muted-foreground"
          >
            {t("uitest:team.runEmpty")}
          </p>
        ) : (
          <div className={LIST_FRAME_CLASS}>
            {(runsQuery.data ?? []).map((row) => (
              <RunRow
                key={row.id}
                row={row}
                connId={connId}
                caseName={
                  caseNameById.get(row.centralCaseId) ?? row.centralCaseId
                }
                open={openRunId === row.id}
                onToggle={() =>
                  setOpenRunId((id) => (id === row.id ? null : row.id))
                }
              />
            ))}
          </div>
        )}
      </div>

      <ScheduleCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        connId={connId}
        cases={cases}
        framesCapable={framesCapable}
      />
    </section>
  );
}
