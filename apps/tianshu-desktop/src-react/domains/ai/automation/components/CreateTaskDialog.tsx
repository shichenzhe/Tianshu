// src-react/domains/ai/automation/components/CreateTaskDialog.tsx
/**
 * 创建自动化任务 Modal(spec §5):名称/执行体类型(Prompt|编排图,
 * Task 15)/提示词输入卡(TaskPromptInput:@引用/⚡技能/变量插入/
 * 模型选择)或编排图下拉/参数预设/工作空间/SchedulePicker + 事件
 * 触发块(无/应用启动/任务完成→目标任务·图+成功|失败|任意)。
 * 表单状态/脏快照/校验/参数组装由 useTaskForm 承载(与任务详情页
 * 共用);模板复用同表单,初始值优先级 template > 空;任务编辑走
 * 任务详情页。项目预设(子系统 E):可选 project prop——传入时资产
 * 空间锁定为 project.workspaceId(禁选/不渲染候选/跳过 ["workspaces"]
 * 查询),projectId 经表单初值注入保存载荷;未传时各路径行为与 AI
 * 模块原实现完全一致。
 */
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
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
import { AutomationApi, type TemplateRecord } from "../api/automation.api";
import { WorkspaceApi } from "@/domains/ai/api/workspace.api";
import { useGraphs } from "@/domains/ai/orchestration/views/GraphListView";
import { useHostStore } from "@/domains/ai/host-routing/host.store";
import { withClearedCaseIds, type EventTriggerDraft } from "../lib/task-form";
import { useTaskForm } from "../lib/use-task-form";
import { SchedulePicker } from "./SchedulePicker";
import TaskPromptInput from "./TaskPromptInput";
import { UitestTargetFields } from "./UitestTargetFields";

const PARAM_PRESETS = [
  { key: "precise", temperature: 0.2 },
  { key: "balanced", temperature: 0.7 },
  { key: "creative", temperature: 1.0 },
] as const;

/** 事件触发来源单选项(表单草稿 null ⇔ "none") */
type EventSourceChoice = "none" | "appStarted" | "taskFinished";

/** taskFinished 草稿窄化(事件目标区专用) */
type TaskFinishedDraft = Extract<EventTriggerDraft, { source: "taskFinished" }>;

export interface CreateTaskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  template?: TemplateRecord;
  onSaved?: () => void;
  /** 项目预设(项目模块调用方传入):锁定资产空间并把 projectId 写入
   * 保存载荷(workspaceName 供锁定态显示);未传时行为零变化 */
  project?: { id: number; workspaceId: number; workspaceName: string };
  /** 预填(资料库「添加到任务」):open 时注入 name/prompt 初值,
   *  与 template 互斥使用(外部入口不带模板) */
  prefill?: { name: string; prompt: string };
}

export function CreateTaskDialog({
  open,
  onOpenChange,
  template,
  onSaved,
  project,
  prefill,
}: CreateTaskDialogProps) {
  const { t } = useTranslation(["chat"]);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: workspaces = [] } = useQuery({
    queryKey: ["workspaces"],
    queryFn: () => WorkspaceApi.list(),
    // 项目预设:空间已锁定,无需拉取候选列表
    enabled: open && !project,
  });
  // 编排图候选(执行体下拉 + 事件目标图下拉共用,react-query 缓存去重)
  const { data: graphs = [], isLoading: graphsLoading } = useGraphs();

  const [saving, setSaving] = useState(false);
  const switchCountRef = useRef(0);
  // 远端主机门控（uitest 二期 T1 concern 2）：server 无 uitest 执行——
  // 远端态 uitest 选项禁选并提示，防创建被 prompt 臂静默兜转
  const isRemote = useHostStore((s) => s.activeHost.kind === "remote");

  const form = useTaskForm({
    template,
    // 源变化信号兼 SchedulePicker remount key:打开来源(模板/新建)
    // 或开合态变化时必变,关闭即重置,保证同一来源取消后重开也会
    // remount 回填已存配置
    resetKey: open
      ? prefill
        ? "prefill"
        : template
          ? `tpl-${template.slug}`
          : "new"
      : "closed",
    workspaces,
    project: project && { id: project.id, workspaceId: project.workspaceId },
  });
  const { values, patch } = form;

  /** 表单重置(来源切换/重开)时归零模式切换埋点计数 */
  useEffect(() => {
    switchCountRef.current = 0;
  }, [form.pickerKey]);

  /** 资料库「添加到任务」预填：reset 重置后注入（effect 晚于 render 内
   *  reset，保证不被覆盖；仅 open 首帧执行一次，patch 为稳定 setter） */
  useEffect(() => {
    if (open && prefill) {
      patch({ name: prefill.name, prompt: prefill.prompt });
    }
  }, [open, form.pickerKey, prefill]);

  // 事件触发派生态:来源单选与 taskFinished 草稿(目标区渲染依据)
  const eventSource: EventSourceChoice = values.eventTrigger
    ? values.eventTrigger.source
    : "none";
  const finished: TaskFinishedDraft | null =
    values.eventTrigger?.source === "taskFinished" ? values.eventTrigger : null;
  // 目标任务下拉仅在需要时拉取(新建态本任务未落库,无自引用问题)
  const { data: targetTasks = [] } = useQuery({
    queryKey: ["automation", "tasks"],
    queryFn: () => AutomationApi.list(),
    enabled: open && finished?.targetType === "task",
  });

  /** 来源单选:无→null;应用启动/任务完成→对应草稿(taskFinished 重置目标) */
  function selectEventSource(next: EventSourceChoice) {
    patch({
      eventTrigger:
        next === "none"
          ? null
          : next === "appStarted"
            ? { source: "appStarted" }
            : { source: "taskFinished", targetType: "task", on: "success" },
    });
  }

  /** taskFinished 草稿局部更新(来源选择/on/目标选择共用) */
  function patchFinished(p: Partial<TaskFinishedDraft>) {
    if (!finished) {
      return;
    }
    patch({ eventTrigger: { ...finished, ...p } });
  }

  const canSubmit = form.canSubmit && !saving;

  async function handleSubmit() {
    if (!canSubmit || !values.schedule) {
      return;
    }
    setSaving(true);
    try {
      const params = form.buildParams();
      await AutomationApi.create(params);
      void AutomationApi.stat({
        mode: values.schedule.mode,
        kind:
          values.schedule.mode === "periodic"
            ? values.schedule.kind
            : "interval",
        hasEndAt: Boolean(values.validity.endAt),
        tabSwitchCount: switchCountRef.current,
      });
      toast.success(t("chat:automation.toast.created"));
      await queryClient.invalidateQueries({
        queryKey: ["automation", "tasks"],
      });
      onSaved?.();
      onOpenChange(false);
    } catch (e) {
      toast.error(
        t("chat:automation.toast.loadFailed", {
          message: e instanceof Error ? e.message : String(e),
        }),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto border border-border/50 rounded-lg shadow-lg">
        <DialogHeader>
          <DialogTitle>{t("chat:automation.create.titleCreate")}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>{t("chat:automation.create.name")}</Label>
            <Input
              value={values.name}
              placeholder={t("chat:automation.create.namePlaceholder")}
              onChange={(e) => patch({ name: e.target.value })}
            />
          </div>

          {/* 执行体类型(Task 15 + uitest 二期 T5):Prompt | 编排图 | UI 测试,
              分段钮(照 Tab pill 先例);远端主机 uitest 禁选 + 提示 */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Label className="w-20 shrink-0">
                {t("chat:automation.create.targetKind")}
              </Label>
              <div className="inline-flex items-center rounded-lg border border-border/50 bg-primary-subtle/30 p-0.5">
                {(["prompt", "graph", "uitest"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    disabled={k === "uitest" && isRemote}
                    className={`flex items-center rounded-md px-3 py-1 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                      values.targetKind === k
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-primary"
                    }`}
                    onClick={() => patch({ targetKind: k })}
                  >
                    {t(
                      k === "prompt"
                        ? "chat:automation.create.targetPrompt"
                        : k === "graph"
                          ? "chat:automation.create.targetGraph"
                          : "chat:automation.create.targetUitest",
                    )}
                  </button>
                ))}
              </div>
            </div>
            {isRemote && (
              <p className="pl-[5.5rem] text-xs text-muted-foreground">
                {t("chat:automation.create.uitestRemoteHint")}
              </p>
            )}
          </div>

          {values.targetKind === "prompt" ? (
            <>
              <div className="space-y-1.5">
                <TaskPromptInput
                  value={values.prompt}
                  onChange={(prompt) => patch({ prompt })}
                  workspaceId={values.workspaceId}
                  modelId={values.modelId ?? undefined}
                  onModelChange={(modelId) => patch({ modelId })}
                  onOpenMcp={() =>
                    navigate("/module/ai/experts?tab=connectors")
                  }
                  placeholder={t("chat:automation.create.promptPlaceholder")}
                />
              </div>

              <div className="flex items-center gap-2">
                <Label className="w-20 shrink-0">
                  {t("chat:automation.create.param")}
                </Label>
                <div className="flex gap-1">
                  {PARAM_PRESETS.map((p) => (
                    <Button
                      key={p.key}
                      type="button"
                      size="sm"
                      variant={
                        values.temperature === p.temperature
                          ? "default"
                          : "outline"
                      }
                      className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
                      onClick={() => patch({ temperature: p.temperature })}
                    >
                      {t(
                        `chat:automation.create.param${p.key[0].toUpperCase()}${p.key.slice(1)}`,
                      )}
                    </Button>
                  ))}
                </div>
              </div>
            </>
          ) : values.targetKind === "uitest" ? (
            // uitest 目标区(uitest 二期 spec §5):用例多选+failFast/observe;
            // 提示词/参数预设区该 kind 隐藏(R16 零 LLM——后端自动存描述串+
            // 哨兵 modelId 0)
            <UitestTargetFields
              workspaceId={values.workspaceId}
              value={values.uitestTarget}
              onChange={(uitestTarget) => patch({ uitestTarget })}
            />
          ) : (
            <div className="space-y-1.5">
              <Label>{t("chat:automation.create.graphSelect")}</Label>
              {graphs.length === 0 && !graphsLoading ? (
                <div className="flex items-center gap-2 rounded-lg border border-dashed border-border/50 px-3 py-2 text-sm text-muted-foreground">
                  <span>{t("chat:automation.create.graphEmpty")}</span>
                  <Button
                    variant="link"
                    size="sm"
                    className="h-7 px-2"
                    onClick={() => navigate("/module/ai/graphs")}
                  >
                    {t("chat:automation.create.goCreateGraph")}
                  </Button>
                </div>
              ) : (
                <Select
                  value={values.graphId ? String(values.graphId) : ""}
                  onValueChange={(v) => patch({ graphId: Number(v) })}
                  disabled={graphsLoading}
                >
                  <SelectTrigger
                    aria-label={t("chat:automation.create.graphSelect")}
                  >
                    <SelectValue
                      placeholder={t("chat:automation.create.graphPlaceholder")}
                    />
                  </SelectTrigger>
                  <SelectContent className="border border-border/50 rounded-lg shadow-lg">
                    {graphs.map((g) => (
                      <SelectItem key={g.id} value={String(g.id)}>
                        {g.name} ·{" "}
                        {t("chat:orchestration.nodeCount", {
                          count: g.nodeCount,
                        })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          )}
          {/* 弹框不暴露权限选择:落库恒为受限权限(default,写类运行时被拒),
              完全访问须保存后进任务详情页开启;uitest kind 零 LLM 零工具,
              accessMode 无意义(spec §6)——警告一并隐藏 */}
          {values.targetKind !== "uitest" && (
            <p className="text-xs text-destructive">
              {t("chat:automation.create.fullAccessWarn")}
            </p>
          )}

          <div className="space-y-1.5">
            <Label>{t("chat:automation.create.workspace")}</Label>
            <Select
              value={
                values.workspaceId ? String(values.workspaceId) : undefined
              }
              // 空间切换即清空 uitest 用例草稿（Review Important 1：caseIds
              // 不跨空间携带，残留不可见且会静默跨空间执行）
              onValueChange={(v) =>
                patch({
                  workspaceId: Number(v),
                  uitestTarget: withClearedCaseIds(values.uitestTarget),
                })
              }
              disabled={Boolean(project)}
            >
              <SelectTrigger aria-label={t("chat:automation.create.workspace")}>
                {/* 项目锁定:候选列表不渲染,选中项文本无处注入
                    (Radix 仅空值显 placeholder),以 children 直显
                    项目空间名;未锁定时 children 为 undefined,
                    仍由选中 SelectItemText 注入,行为不变 */}
                <SelectValue
                  placeholder={t("chat:automation.create.workspacePlaceholder")}
                >
                  {project?.workspaceName}
                </SelectValue>
              </SelectTrigger>
              {!project && (
                <SelectContent className="border border-border/50 rounded-lg shadow-lg">
                  {workspaces.map((w) => (
                    <SelectItem key={w.id} value={String(w.id)}>
                      {w.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              )}
            </Select>
          </div>

          <div className="flex items-center gap-2">
            <Label className="w-20 shrink-0">
              {t("chat:automation.create.missedPolicy")}
            </Label>
            <div className="flex gap-1">
              {(["skip", "catchUpOnce"] as const).map((p) => (
                <Button
                  key={p}
                  type="button"
                  size="sm"
                  variant={values.missedPolicy === p ? "default" : "outline"}
                  className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
                  onClick={() => patch({ missedPolicy: p })}
                >
                  {t(
                    p === "skip"
                      ? "chat:automation.create.missedSkip"
                      : "chat:automation.create.missedCatchUp",
                  )}
                </Button>
              ))}
            </div>
            {/* 补跑上限(批3A):catchUpOnce 时生效,1-10 clamp(防补跑风暴) */}
            {values.missedPolicy === "catchUpOnce" && (
              <div className="flex items-center gap-1 ml-2">
                <Label className="text-xs text-muted-foreground shrink-0">
                  {t("chat:automation.create.missedCatchUpLimit")}
                </Label>
                <Input
                  type="number"
                  min={1}
                  max={10}
                  value={values.catchUpLimit}
                  onChange={(e) =>
                    patch({
                      catchUpLimit: Math.min(
                        10,
                        Math.max(1, Number(e.target.value) || 1),
                      ),
                    })
                  }
                  className="w-16 h-7"
                />
              </div>
            )}
          </div>

          <SchedulePicker
            key={form.pickerKey}
            value={values.schedule}
            onChange={(schedule) => patch({ schedule })}
            validity={values.validity}
            onValidityChange={(validity) => patch({ validity })}
            onModeSwitch={() => {
              switchCountRef.current += 1;
            }}
          />

          {/* 事件触发块(Task 15):与定时可并存,来源「无」= 不配置 */}
          <div className="rounded-lg border border-border/50 p-3 space-y-3">
            <div>
              <Label>{t("chat:automation.create.eventTitle")}</Label>
              <p className="text-xs text-muted-foreground">
                {t("chat:automation.create.eventHint")}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Label className="w-20 shrink-0">
                {t("chat:automation.create.eventSource")}
              </Label>
              <div className="flex gap-1">
                {(["none", "appStarted", "taskFinished"] as const).map((s) => (
                  <Button
                    key={s}
                    type="button"
                    size="sm"
                    className="h-7 px-2.5"
                    variant={eventSource === s ? "default" : "outline"}
                    onClick={() => selectEventSource(s)}
                  >
                    {t(
                      `chat:automation.create.source${s[0].toUpperCase()}${s.slice(1)}`,
                    )}
                  </Button>
                ))}
              </div>
            </div>
            {finished && (
              <>
                <div className="flex items-center gap-2">
                  <Label className="w-20 shrink-0">
                    {t("chat:automation.create.eventTargetType")}
                  </Label>
                  <div className="flex gap-1">
                    {(["task", "graph"] as const).map((tt) => (
                      <Button
                        key={tt}
                        type="button"
                        size="sm"
                        className="h-7 px-2.5"
                        variant={
                          finished.targetType === tt ? "default" : "outline"
                        }
                        // 切换目标类型同步清空 targetId:任务/图 id 不共域,
                        // 旧域残留会被误配(Select 不显示但 validate 放行)
                        onClick={() =>
                          patchFinished({ targetType: tt, targetId: undefined })
                        }
                      >
                        {t(
                          tt === "task"
                            ? "chat:automation.create.targetTypeTask"
                            : "chat:automation.create.targetTypeGraph",
                        )}
                      </Button>
                    ))}
                  </div>
                  <Select
                    value={
                      finished.targetId ? String(finished.targetId) : undefined
                    }
                    onValueChange={(v) =>
                      patchFinished({ targetId: Number(v) })
                    }
                  >
                    <SelectTrigger className="w-44">
                      <SelectValue
                        placeholder={t(
                          finished.targetType === "task"
                            ? "chat:automation.create.targetTaskPlaceholder"
                            : "chat:automation.create.targetGraphPlaceholder",
                        )}
                      />
                    </SelectTrigger>
                    <SelectContent className="border border-border/50 rounded-lg shadow-lg">
                      {/* graph 任务的完成事件以图为目标(targetType=graph),
                          任务下拉只列 prompt 任务 */}
                      {finished.targetType === "task"
                        ? targetTasks
                            .filter((tk) => tk.targetKind !== "graph")
                            .map((tk) => (
                              <SelectItem key={tk.id} value={String(tk.id)}>
                                {tk.name}
                              </SelectItem>
                            ))
                        : graphs.map((g) => (
                            <SelectItem key={g.id} value={String(g.id)}>
                              {g.name}
                            </SelectItem>
                          ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-2">
                  <Label className="w-20 shrink-0">
                    {t("chat:automation.create.eventOn")}
                  </Label>
                  <div className="flex gap-1">
                    {(["success", "failed", "any"] as const).map((on) => (
                      <Button
                        key={on}
                        type="button"
                        size="sm"
                        className="h-7 px-2.5"
                        variant={finished.on === on ? "default" : "outline"}
                        onClick={() => patchFinished({ on })}
                      >
                        {t(
                          `chat:automation.create.on${on[0].toUpperCase()}${on.slice(1)}`,
                        )}
                      </Button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>

          {form.validation !== "ok" && (
            <p className="text-sm text-destructive">
              {t(
                `chat:automation.schedule.err${form.validation[0].toUpperCase()}${form.validation.slice(1)}`,
              )}
            </p>
          )}
          {form.error !== "ok" && (
            <p className="text-sm text-destructive">
              {t(
                `chat:automation.create.err${form.error[0].toUpperCase()}${form.error.slice(1)}`,
              )}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common:cancel")}
          </Button>
          <Button disabled={!canSubmit} onClick={handleSubmit}>
            {t("common:confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
