// src-react/domains/ai/uitest/components/editor/steps-editor.tsx
/**
 * 步骤编辑主体（编辑器第一批 Task 6，spec R1-R5）：卡片列表 + 拖拽 +
 * 撤销重做 + 表单⇄JSON 双模式。
 * - 内部自持 editor-history（commit = push + onChange 上抛最新 steps；
 *   undo/redo 恢复态同样经 onChange 上抛）；外部 steps 引用变化且与当前
 *   present 深不等时重置栈（保存后父层刷新/草稿恢复）——深等守卫：受控
 *   用法下 commit → onChange → 父层 setState 回流的等值新引用不清栈
 *   （否则每次编辑后 undo 栈即被清空）；JSON.stringify 等值足够（200 步
 *   上限、编辑事件低频，开销可忽略）；
 * - 工具条：+添加步骤（DropdownMenu 六 kind：KIND_ICON 图标 + kind 文案；
 *   插入位 = 最近展开卡之后 / 末尾）/撤销/重做/表单⇄JSON 切换——JSON
 *   模式 = Textarea + parseStepsError 实时校验，内部编辑不进 history 栈，
 *   合法文本即时 onChange 上抛父层（终审 #3：父层保存按钮两态可用，
 *   不上抛则 JSON 态保存落库旧 steps + 假成功），切回表单解析成功才
 *   commit，非法则 toast 阻断；JSON 态撤销/重做按钮 disabled（终审
 *   #4：history 回退与 jsonText 脱同步会静默逆转）；
 * - 卡片：折叠摘要（序号 + kind 图标/文案 + stepSummaryText + 不完整
 *   原因尾缀）/点击卡片头展开折叠（selected = 最近展开/插入的卡，兼作
 *   插入锚点）/展开态内嵌 StepForm 分派表单/上移/下移/复制/删除；
 * - 原生 DnD：手柄 draggable，dragStart 记 index 到 ref（读取侧不依赖
 *   dataTransfer——jsdom/浏览器兼容；setData 仅为 Firefox 能启动拖拽），
 *   卡体 onDragOver preventDefault 允许落点、onDrop 经 arrayMove 提交；
 * - 不完整步（stepIncompleteReason 非空）卡片 border-destructive/50。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  ChevronDown,
  ChevronUp,
  Copy,
  GripVertical,
  Plus,
  Redo2,
  Trash2,
  Undo2,
} from "lucide-react";
import { serializeSteps, type UitestStep } from "@tianshu/core/uitest/schema";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { KIND_ICON } from "../StepTimeline";
import {
  kindLabelKey,
  parseStepsError,
  parseStepsOrError,
  stepSummaryText,
} from "../../lib/display";
import { arrayMove } from "../../lib/array-move";
import {
  createHistory,
  pushToHistory,
  redoHistory,
  undoHistory,
} from "../../lib/editor-history";
import { makeDefaultStep, stepIncompleteReason, StepForm } from "./step-forms";

/** 步骤 kind 全集（+添加菜单项序，与 schema 判别联合一致） */
const STEP_KINDS: UitestStep["kind"][] = [
  "goto",
  "act",
  "extract",
  "expect",
  "wait",
  "screenshot",
];

export interface StepsEditorProps {
  steps: UitestStep[];
  onChange: (next: UitestStep[]) => void;
}

export default function StepsEditor({ steps, onChange }: StepsEditorProps) {
  const { t } = useTranslation(["uitest"]);
  const [history, setHistory] = useState(() => createHistory(steps));
  // 最近展开/插入的卡（插入锚点；null = 全折叠，插入落末尾）
  const [selected, setSelected] = useState<number | null>(null);
  const [mode, setMode] = useState<"form" | "json">("form");
  const [jsonText, setJsonText] = useState("");
  // 外部 steps 引用变化（保存后父层刷新/草稿恢复）重置栈——深等守卫：
  // 与当前 present 等值的新引用（受控回流）原样保留不清栈。比较经
  // setHistory 函数式更新读最新态（deps 仅 [steps]——含 present 会在
  // 内部 commit 后重触发，非受控用法会被误重置）
  useEffect(() => {
    setHistory((h) =>
      JSON.stringify(steps) === JSON.stringify(h.present)
        ? h
        : createHistory(steps),
    );
  }, [steps]);

  const commit = useCallback(
    (next: UitestStep[]) => {
      setHistory((h) => pushToHistory(h, next));
      onChange(next);
    },
    [onChange],
  );

  const undo = useCallback(() => {
    const next = undoHistory(history);
    if (next === history) return;
    setHistory(next);
    onChange(next.present);
  }, [history, onChange]);

  const redo = useCallback(() => {
    const next = redoHistory(history);
    if (next === history) return;
    setHistory(next);
    onChange(next.present);
  }, [history, onChange]);

  const jsonError = mode === "json" ? parseStepsError(jsonText) : null;

  function switchToForm() {
    if (parseStepsError(jsonText) !== null) {
      toast.error(t("uitest:editor.jsonBlocked"));
      return;
    }
    const parsed = parseStepsOrError(jsonText);
    if (parsed.steps !== null) commit(parsed.steps);
    setMode("form");
  }

  function switchToJson() {
    setJsonText(serializeSteps(history.present));
    setMode("json");
  }

  function addStep(kind: UitestStep["kind"]) {
    const at =
      selected !== null
        ? Math.min(selected + 1, history.present.length)
        : history.present.length;
    commit([
      ...history.present.slice(0, at),
      makeDefaultStep(kind),
      ...history.present.slice(at),
    ]);
    setSelected(at);
  }

  function updateAt(index: number, next: UitestStep) {
    commit(history.present.map((step, i) => (i === index ? next : step)));
  }

  function removeAt(index: number) {
    commit(history.present.filter((_step, i) => i !== index));
    // 展开锚点随删除校正：删的是本卡收起，其后卡锚点前移
    setSelected((cur) => {
      if (cur === null || cur < index) return cur;
      if (cur === index) return null;
      return cur - 1;
    });
  }

  function duplicateAt(index: number) {
    const step = history.present[index];
    commit([
      ...history.present.slice(0, index + 1),
      { ...step },
      ...history.present.slice(index + 1),
    ]);
  }

  function moveStep(from: number, to: number) {
    commit(arrayMove(history.present, from, to));
  }

  // 卡片拖拽（原生 DnD）：dragStart 记 index（ref 单源，不读 dataTransfer）
  const dragIndexRef = useRef<number | null>(null);
  function onDrop(target: number) {
    const from = dragIndexRef.current;
    dragIndexRef.current = null;
    if (from === null || from === target) return;
    commit(arrayMove(history.present, from, target));
  }

  const present = history.present;
  return (
    <div data-testid="steps-editor" className="space-y-2">
      {/* 工具条：+添加 / 撤销 / 重做 / 表单⇄JSON 切换 */}
      <div className="flex flex-wrap items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
            >
              <Plus className="h-3.5 w-3.5" />
              {t("uitest:editor.addStep")}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {STEP_KINDS.map((kind) => {
              const Icon = KIND_ICON[kind];
              return (
                <DropdownMenuItem key={kind} onSelect={() => addStep(kind)}>
                  <Icon className="h-4 w-4" />
                  {t(kindLabelKey(kind))}
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={mode === "json" || history.past.length === 0}
          onClick={undo}
        >
          <Undo2 className="h-3.5 w-3.5" />
          {t("uitest:editor.undo")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={mode === "json" || history.future.length === 0}
          onClick={redo}
        >
          <Redo2 className="h-3.5 w-3.5" />
          {t("uitest:editor.redo")}
        </Button>
        <div className="ml-auto flex items-center gap-1 rounded-lg border border-border/50 p-0.5">
          <Button
            type="button"
            variant={mode === "form" ? "secondary" : "ghost"}
            size="sm"
            className="h-7"
            disabled={mode === "form"}
            onClick={switchToForm}
          >
            {t("uitest:editor.formMode")}
          </Button>
          <Button
            type="button"
            variant={mode === "json" ? "secondary" : "ghost"}
            size="sm"
            className="h-7"
            disabled={mode === "json"}
            onClick={switchToJson}
          >
            {t("uitest:editor.jsonMode")}
          </Button>
        </div>
      </div>

      {mode === "json" ? (
        <div className="space-y-2">
          <Textarea
            data-testid="steps-json"
            value={jsonText}
            className="min-h-64 font-mono text-xs"
            onChange={(event) => {
              const text = event.target.value;
              setJsonText(text);
              // 终审 #3：合法文本即时上抛父层——父层保存按钮两态可用，
              // 不上抛则 JSON 态直接保存落库旧 steps + 假成功；不入
              // history 栈（R4「JSON 编辑不进栈」保持），等值回流由外部
              // 重置深等守卫消化；非法文本不上抛（父层保持最近合法值）
              const parsed = parseStepsOrError(text);
              if (parsed.steps !== null) onChange(parsed.steps);
            }}
          />
          {jsonError !== null && (
            <p data-testid="json-error" className="text-sm text-destructive">
              {t("uitest:editor.stepsInvalid", { message: jsonError })}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {present.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              {t("uitest:timeline.empty")}
            </p>
          )}
          {present.map((step, index) => {
            const reason = stepIncompleteReason(step);
            const expanded = selected === index;
            const Icon = KIND_ICON[step.kind];
            return (
              <div
                key={index}
                data-testid="step-card"
                onDragOver={(event) => event.preventDefault()}
                onDrop={() => onDrop(index)}
                className={`rounded-lg border px-3 py-2 ${
                  reason !== null ? "border-destructive/50" : "border-border/50"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span
                    draggable
                    aria-label={t("uitest:editor.dragHandle")}
                    title={t("uitest:editor.dragHandle")}
                    className="shrink-0 cursor-grab text-muted-foreground active:cursor-grabbing"
                    onDragStart={(event) => {
                      dragIndexRef.current = index;
                      // Firefox 需 setData 才能启动拖拽；读取侧不依赖（ref 单源）
                      event.dataTransfer.setData("text/plain", String(index));
                    }}
                    onDragEnd={() => {
                      dragIndexRef.current = null;
                    }}
                  >
                    <GripVertical className="h-4 w-4" />
                  </span>
                  <button
                    type="button"
                    data-testid="step-card-toggle"
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    onClick={() => setSelected(expanded ? null : index)}
                  >
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {index + 1}.
                    </span>
                    <span className="flex shrink-0 items-center gap-1 text-sm font-medium text-foreground">
                      <Icon className="h-3.5 w-3.5" />
                      {t(kindLabelKey(step.kind))}
                    </span>
                    <span className="min-w-0 break-all font-mono text-xs text-muted-foreground">
                      {stepSummaryText(step)}
                    </span>
                    {reason !== null && !expanded && (
                      <span className="shrink-0 text-xs text-destructive">
                        {t(`uitest:editor.${reason}`)}
                      </span>
                    )}
                    {expanded ? (
                      <ChevronUp className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    )}
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 hover:bg-primary-subtle hover:text-primary"
                      aria-label={t("uitest:editor.moveUp")}
                      disabled={index === 0}
                      onClick={() => moveStep(index, index - 1)}
                    >
                      <ChevronUp className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 hover:bg-primary-subtle hover:text-primary"
                      aria-label={t("uitest:editor.moveDown")}
                      disabled={index === present.length - 1}
                      onClick={() => moveStep(index, index + 1)}
                    >
                      <ChevronDown className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 hover:bg-primary-subtle hover:text-primary"
                      aria-label={t("uitest:editor.duplicate")}
                      onClick={() => duplicateAt(index)}
                    >
                      <Copy className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 hover:bg-primary-subtle hover:text-primary"
                      aria-label={t("uitest:editor.deleteStep")}
                      onClick={() => removeAt(index)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                {expanded && (
                  <div className="mt-3 space-y-3 border-t border-border/50 pt-3">
                    <StepForm
                      step={step}
                      onChange={(next) => updateAt(index, next)}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
