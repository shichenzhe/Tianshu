// src-react/domains/ai/uitest/components/editor/steps-editor.tsx
/**
 * 步骤编辑主体（编辑器第一批 Task 6，spec R1-R5）：卡片列表 + 拖拽 +
 * 撤销重做 + 表单⇄JSON 双模式。批7 块结构化编辑拆两层：
 * - StepListEditor（嵌套内核，导出）：卡片 CRUD/拖拽/StepForm 分派纯受控
 *   下沉——顶层与块内子列表（loop steps / branch then/else）共用单份；
 *   depth>0 时自渲「+添加步骤」菜单并滤 loop/branch（嵌套深度 ≤2 裁定），
 *   选中卡受控/自持两态（selected prop 传入=受控，子列表缺省局部自持
 *   展开态不上报）；
 * - StepsEditor（顶层壳）：history undo 栈（commit = push + onChange 上抛
 *   最新 steps；undo/redo 恢复态同样经 onChange 上抛）；外部 steps 引用
 *   变化且与当前 present 深不等时表单模式并入历史（录制插入可 undo 回
 *   退）/JSON 模式重置栈——深等守卫：受控用法下 commit → onChange →
 *   父层 setState 回流的等值新引用不清栈（否则每次编辑后 undo 栈即被
 *   清空）；JSON.stringify 等值足够（200 步上限、编辑事件低频，开销可
 *   忽略）；子列表 onChange 回写整步对象经顶层 commit 单源入栈；
 * - 工具条（顶层独占）：+添加步骤（DropdownMenu 八 kind：KIND_ICON 图标
 *   + kind 文案；插入位 = 最近展开卡之后 / 末尾）/录制启停（第二批
 *   Task 5：编辑器不自持录制态——recording/onToggleRecord 由详情页的
 *   hooks/use-case-recorder 编排、经 components/case-detail/steps-tab 注入，
 *   CircleDot/Square 图标 + 文案切换）/「添加
 *   断言」下拉三项（onPickAssert 分派，spec R17）——录制/断言两控件在
 *   对应 props 未传时整体不渲染（终审修复波：团队版 CentralCaseEditor
 *   无编排态，照 locator-chain-editor onPick 先例隐藏优于置灰，不留可
 *   点击 no-op 死按钮）/撤销/重做/表单⇄JSON 切换——JSON 模式两态化
 *   （格式化+高亮批）：进入默认查看态（文本以缩进 2 pretty 呈现，经
 *   tokenizeJson 着色只读 pre），「编辑 JSON」切编辑态 = 现状 Textarea
 *   + parseStepsError 实时校验，「完成编辑」或 blur 且文本合法回查看态
 *   （回看重新 pretty），非法滞留编辑态不硬切；内部编辑不进 history
 *   栈，合法文本即时 onChange 上抛父层（终审 #3：父层保存按钮两态可用，
 *   不上抛则 JSON 态保存落库旧 steps + 假成功），切回表单解析成功才
 *   commit，非法则 toast 阻断；JSON 态撤销/重做按钮 disabled（终审 #4：
 *   history 回退与 jsonText 脱同步会静默逆转）；JSON 态外部 steps 变化
 *   （录制 recordStep 追加等）自行同步 jsonText 显示、不自动切模式
 *   （R22 最终裁定：去 toast，同步文本即达意）——深等守卫复用：
 *   jsonText 派生基准与回流 steps 等值（用户排版）不重置；pretty 仅
 *   作用显示面，保存/patch 的 stepsJson 仍紧凑 serializeSteps（防排版
 *   diff 产生无谓版本行）；
 * - 卡片：折叠摘要（序号 + kind 图标/文案 + stepSummaryText + 不完整
 *   原因尾缀）/点击卡片头展开折叠（selected = 最近展开/插入的卡，兼作
 *   插入锚点；变化经 onSelectedChange 上报——详情页的录制编排
 *   hooks/use-case-recorder 持 selectedRef 供录制步骤插入位 R20，挂载即报
 *   null 清父层重进编辑的陈旧值）/展开态内嵌 StepForm 分派表单（onPick 经其透传定位链行
 *   「选取元素」；depth 透传供块表单子列表定位层级）/上移/下移/复制/
 *   删除；
 * - 原生 DnD：手柄 draggable，dragStart 记 index 到 ref（读取侧不依赖
 *   dataTransfer——jsdom/浏览器兼容；setData 仅为 Firefox 能启动拖拽），
 *   卡体 onDragOver preventDefault 允许落点、onDrop 经 arrayMove 提交
 *   （dragIndexRef 每列表实例自持——跨层拖拽 onDrop 读不到对方 ref，
 *   天然 no-op 不串层）；
 * - 不完整步（stepIncompleteReason 非空）卡片 border-destructive/50——
 *   R3 裁定：红边=块自身面（over/count 恰一、块非空、条件非空），不
 *   递归子步（子步完整度归 firstIncompleteStep 保存闸，避免子列表编辑
 *   中整块恒红）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  Check,
  ChevronDown,
  ChevronUp,
  CircleCheck,
  CircleDot,
  Copy,
  GripVertical,
  Pencil,
  Plus,
  Redo2,
  Square,
  Trash2,
  Undo2,
} from "lucide-react";
import { type UitestStep } from "@tianshu/core/uitest/schema";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { KIND_ICON } from "../step-kind";
import {
  kindLabelKey,
  parseStepsError,
  parseStepsOrError,
  stepSummaryText,
} from "../../lib/display";
import { arrayMove } from "../../lib/array-move";
import { tokenizeJson, type JsonTokenKind } from "../../lib/json-highlight";
import {
  createHistory,
  pushToHistory,
  redoHistory,
  undoHistory,
} from "../../lib/editor-history";
import {
  makeDefaultStep,
  stepIncompleteReason,
  StepForm,
  type PickHintHandler,
} from "./step-forms";
import type { AssertPickKind } from "../../api/uitest.api";

/** 步骤 kind 全集（+添加菜单项序，与 schema 判别联合一致；批7 补
 *  loop/branch 两块 kind——顶层可加块，块内子列表滤除（深度 ≤2 裁定，
 *  StepListEditor 的 addableKinds）） */
const STEP_KINDS: UitestStep["kind"][] = [
  "goto",
  "act",
  "extract",
  "expect",
  "wait",
  "screenshot",
  "loop",
  "branch",
];

/** 「添加断言」下拉三项（值面 = pickStart 断言 kind，spec R17） */
const ASSERT_KINDS: AssertPickKind[] = [
  "assertVisible",
  "assertText",
  "assertValue",
];

/** JSON 查看态着色走主题语义 token（照 orchestration HighlightTextarea
 *  先例——明暗/四色主题切换均跟随，禁硬编码色） */
const JSON_KIND_CLASS: Record<JsonTokenKind, string> = {
  key: "text-primary",
  string: "text-muted-foreground",
  number: "font-medium text-primary-active",
  boolean: "font-medium text-primary/80",
  null: "italic text-muted-foreground/70",
  punct: "",
};

/** JSON 模式显示面格式化（缩进 2）——仅作用显示：保存/patch 的 stepsJson
 *  序列化口径不变（仍紧凑 serializeSteps，防排版 diff 产生无谓版本行） */
function prettyPrintSteps(steps: UitestStep[]): string {
  return JSON.stringify(steps, null, 2);
}

/** 嵌套列表内核导出面（批7 块结构化编辑）：loop steps / branch then/else
 *  子列表经 step-forms 的 LoopForm/BranchForm 消费（两文件循环 import——
 *  双方均为函数声明组件，绑定仅渲染期解引，ESM live binding 安全） */
export interface StepListEditorProps {
  steps: UitestStep[];
  onChange: (next: UitestStep[]) => void;
  /** 列表嵌套深度：0=顶层（添加菜单归顶层工具条）；>0=块内子列表
   *  （自渲「+添加步骤」菜单并滤 loop/branch——嵌套深度 ≤2 裁定） */
  depth: number;
  /** 受控选中卡（顶层接线 StepsEditor selected/插入锚点/上报）；缺省
   *  （undefined）=子列表内部自持局部展开态（不上报父层） */
  selected?: number | null;
  onSelectedChange?: (next: number | null) => void;
  /** 定位链行「选取元素」上提（仅顶层接线——编排态 depth>0 不下发） */
  onPick?: PickHintHandler;
}

/** 卡片列表内核（纯受控：读 props.steps、变更全经 onChange 上抛）——
 *  CRUD/拖拽/StepForm 分派单份，顶层实例与块内子列表实例共用 */
export function StepListEditor({
  steps,
  onChange,
  depth,
  selected,
  onSelectedChange,
  onPick,
}: StepListEditorProps) {
  const { t } = useTranslation(["uitest"]);
  // 选中两态：selected prop 传入（含 null）=受控（顶层），否则局部自持
  const [innerSelected, setInnerSelected] = useState<number | null>(null);
  const controlled = selected !== undefined;
  const currentSelected = controlled ? selected : innerSelected;
  const applySelected = useCallback(
    (next: number | null) => {
      if (!controlled) setInnerSelected(next);
      onSelectedChange?.(next);
    },
    [controlled, onSelectedChange],
  );

  function addStep(kind: UitestStep["kind"]) {
    const at =
      currentSelected !== null
        ? Math.min(currentSelected + 1, steps.length)
        : steps.length;
    onChange([
      ...steps.slice(0, at),
      makeDefaultStep(kind),
      ...steps.slice(at),
    ]);
    applySelected(at);
  }

  function updateAt(index: number, next: UitestStep) {
    onChange(steps.map((step, i) => (i === index ? next : step)));
  }

  function removeAt(index: number) {
    onChange(steps.filter((_step, i) => i !== index));
    // 展开锚点随删除校正：删的是本卡收起，其后卡锚点前移（本列表局部）
    if (currentSelected === null || currentSelected < index)
      applySelected(currentSelected);
    else if (currentSelected === index) applySelected(null);
    else applySelected(currentSelected - 1);
  }

  function duplicateAt(index: number) {
    const step = steps[index];
    onChange([
      ...steps.slice(0, index + 1),
      { ...step },
      ...steps.slice(index + 1),
    ]);
  }

  function moveStep(from: number, to: number) {
    onChange(arrayMove(steps, from, to));
  }

  // 卡片拖拽（原生 DnD）：dragStart 记 index（ref 单源，不读 dataTransfer；
  // 每列表实例自持——跨层拖拽对方 onDrop 读不到本 ref，天然 no-op 不串层）
  const dragIndexRef = useRef<number | null>(null);
  function onDrop(target: number) {
    const from = dragIndexRef.current;
    dragIndexRef.current = null;
    if (from === null || from === target) return;
    onChange(arrayMove(steps, from, target));
  }

  // 块内子列表可加 kind：滤 loop/branch（嵌套深度 ≤2 裁定）
  const addableKinds =
    depth > 0
      ? STEP_KINDS.filter((kind) => kind !== "loop" && kind !== "branch")
      : STEP_KINDS;

  return (
    <div
      data-testid={depth > 0 ? "step-sublist" : undefined}
      className={
        depth > 0 ? "space-y-2 border-l-2 border-border/50 pl-3" : "space-y-2"
      }
    >
      {depth > 0 && (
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
            {addableKinds.map((kind) => {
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
      )}
      {steps.length === 0 &&
        (depth > 0 ? (
          <p className="py-2 text-center text-xs text-muted-foreground">
            {t("uitest:editor.subListEmpty")}
          </p>
        ) : (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {t("uitest:timeline.empty")}
          </p>
        ))}
      {steps.map((step, index) => {
        const reason = stepIncompleteReason(step);
        const expanded = currentSelected === index;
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
                onClick={() => applySelected(expanded ? null : index)}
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
                  disabled={index === steps.length - 1}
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
                  depth={depth}
                  onChange={(next) => updateAt(index, next)}
                  {...(onPick !== undefined ? { onPick } : {})}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export interface StepsEditorProps {
  steps: UitestStep[];
  onChange: (next: UitestStep[]) => void;
  /** 录制中态（第二批 Task 5）：编辑器不自持——编排方（详情页的
   *  hooks/use-case-recorder）由 uitest:recordStatus 事件驱动后注入（false 缺省） */
  recording?: boolean;
  /** 录制启停按钮回调（录制 → recordStart；停止录制 → recordStop） */
  onToggleRecord?: () => void;
  /** 「添加断言」下拉分派（三定向断言拾取） */
  onPickAssert?: (kind: AssertPickKind) => void;
  /** 选中卡上报（插入位依据 R20：selected 非 null 录制步骤插 selected+1
   *  否则尾——父层存 ref；挂载即报 null 清重进编辑的陈旧值） */
  onSelectedChange?: (index: number | null) => void;
  /** 定位链行「选取元素」上提（hintIndex；经展开卡 StepForm 透传） */
  onPick?: PickHintHandler;
  /** 外部插入锚点推进（fix #1：录制 recordStep 插入后父层 selectedRef
   *  推进到新卡——视觉选中同步跟随 applySelected 同路回报，保持拾取
   *  目标与展开卡一致；nonce 区分同 index 的先后两次推进） */
  externalSelect?: { index: number; nonce: number } | null;
}

export default function StepsEditor({
  steps,
  onChange,
  recording = false,
  onToggleRecord,
  onPickAssert,
  onSelectedChange,
  onPick,
  externalSelect,
}: StepsEditorProps) {
  const { t } = useTranslation(["uitest"]);
  const [history, setHistory] = useState(() => createHistory(steps));
  // 最近展开/插入的卡（插入锚点；null = 全折叠，插入落末尾）
  const [selected, setSelected] = useState<number | null>(null);
  const [mode, setMode] = useState<"form" | "json">("form");
  const [jsonText, setJsonText] = useState("");
  // JSON 模式两态（格式化+高亮批）：false = 查看态（pretty + 着色只读
  // pre，进入 JSON 模式默认），true = 编辑态（现状 Textarea 纯文本）
  const [jsonEditing, setJsonEditing] = useState(false);
  // jsonText 派生基准（R22 JSON 同步深等守卫）：最近一次序列化进文本域
  // 或用户合法编辑解析出的 steps；用户非法中间态文本置 null（外部权威
  // 变化到达时以新 steps 重写显示）
  const jsonReflectedRef = useRef<UitestStep[] | null>(null);
  // 外部 steps 引用变化（录制 recordStep 插入/拾取回填——编辑器存活期
  // 唯一的深不等外部源；保存与草稿恢复均先卸载编辑器）分模式并入/重置
  // ——深等守卫：与当前 present 等值的新引用（受控回流）原样保留不清
  // 栈。表单模式并入历史（第三批 spec §3-6：外部权威变化视同一次 commit
  // ——undo 可回到变化前、redo 被新变化清空，标准编辑器语义；原实现重
  // 置栈致录制每步都清空 undo）；JSON 模式维持重置（R4「JSON 编辑不进
  // 栈」——合法编辑与录制追加同经外部面到达，无法区分，且 JSON 态
  // undo/redo 按钮 disabled，切回表单时 switchToForm 的 commit 重建栈）
  useEffect(() => {
    setHistory((h) => {
      if (JSON.stringify(steps) === JSON.stringify(h.present)) {
        return h;
      }
      return mode === "form" ? pushToHistory(h, steps) : createHistory(steps);
    });
  }, [steps, mode]);

  // R22 最终裁定：JSON 模式下外部 steps 变化（录制 recordStep 追加）自行
  // 同步 jsonText 显示、不自动切模式（显示面 pretty；编辑子态不打扰——用
  // 户仍处编辑态时仅重写文本，照旧覆写语义）。深等守卫：与
  // jsonReflectedRef 等值的新引用（用户合法编辑经 onChange 回流）不动文本
  // （排版不抖）。deps 无 jsonText——用户输入不触发本 effect，非法中间态
  // 文本不被自身重置
  useEffect(() => {
    if (mode !== "json") return;
    if (JSON.stringify(steps) === JSON.stringify(jsonReflectedRef.current)) {
      return;
    }
    jsonReflectedRef.current = steps;
    setJsonText(prettyPrintSteps(steps));
  }, [steps, mode]);

  // 选中卡上报（R20 插入位）：挂载归零（父层重进编辑时 selectedRef 的
  // 陈旧值清账——编辑器卸载重挂后内部 selected 恒 null）。仅挂载执行
  // 一次（deps 空：onSelectedChange 为父层内联箭头时逐渲染新引用，入
  // deps 会在每次渲染后误报 null 抹掉已上报的选中态；后续变化经
  // applySelected 即时上报）
  useEffect(() => {
    onSelectedChange?.(null);
  }, []);

  const applySelected = useCallback(
    (next: number | null) => {
      setSelected(next);
      onSelectedChange?.(next);
    },
    [onSelectedChange],
  );

  // 外部锚点推进（fix #1）：录制插入后父层推进 selectedRef——视觉选中
  // 同步跟随，否则拾取目标 ref 与展开卡脱节（用户在展开卡点「选取」会
  // 回填到错位步骤）。deps 无 applySelected：onSelectedChange 为父层内联
  // 箭头逐渲染新引用，且重放幂等（同值 setSelected React 自即敛）
  useEffect(() => {
    if (externalSelect === null || externalSelect === undefined) return;
    applySelected(externalSelect.index);
  }, [externalSelect]);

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
  // 查看态着色分段（jsonText 变化才重算；查看态文本恒合法，tokenizer 对
  // 任何输入不抛——防御面留给异常态渲染）
  const jsonTokens = useMemo(() => tokenizeJson(jsonText), [jsonText]);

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
    jsonReflectedRef.current = history.present;
    // 显示面 pretty（缩进 2）；进入 JSON 模式默认查看态
    setJsonText(prettyPrintSteps(history.present));
    setJsonEditing(false);
    setMode("json");
  }

  /** 「完成编辑」/blur 且文本合法 → 回查看态：文本重新 pretty（查看态
   *  契约）；非法滞留编辑态不硬切（错误文案实时可见，不额外 toast） */
  function finishJsonEditing() {
    const parsed = parseStepsOrError(jsonText);
    if (parsed.steps === null) return;
    // jsonReflectedRef 已随合法编辑同步（textarea onChange 路径），重新
    // pretty 只改排版不改内容——深等守卫不受扰
    setJsonText(prettyPrintSteps(parsed.steps));
    setJsonEditing(false);
  }

  /** 顶层工具条「+添加步骤」（内核 StepListEditor 深度 0 不自渲菜单——
   *  顶层菜单独占此入口，含 loop/branch 八 kind；插入位读顶层 selected） */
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
    applySelected(at);
  }

  const present = history.present;
  return (
    <div data-testid="steps-editor" className="space-y-2">
      {/* 工具条：+添加 / 录制启停 / 添加断言 / 撤销 / 重做 / 表单⇄JSON 切换 */}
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
        {/* 录制启停（第二批 Task 5，spec R15）：态由父层注入——点击仅上抛；
            未传 onToggleRecord 整体不渲染（终审修复波：团队版
            CentralCaseEditor 无编排态，照 locator-chain-editor onPick
            「未传不渲染」先例隐藏优于置灰；recording 态只在有回调时
            可达，联动天然自洽） */}
        {onToggleRecord !== undefined && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="record-toggle"
            className={`hover:bg-primary-subtle hover:text-primary hover:border-primary/30 ${
              recording ? "border-destructive/40 text-destructive" : ""
            }`}
            onClick={onToggleRecord}
          >
            {recording ? (
              <Square className="h-3.5 w-3.5" />
            ) : (
              <CircleDot className="h-3.5 w-3.5" />
            )}
            {recording
              ? t("uitest:recorder.stopRecording")
              : t("uitest:recorder.record")}
          </Button>
        )}
        {/* 添加断言（spec R17：断言工具栏在渲染层编辑器侧，三定向拾取）；
            未传 onPickAssert 整组不渲染（终审修复波：三项断言入口同隐） */}
        {onPickAssert !== undefined && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
              >
                <CircleCheck className="h-3.5 w-3.5" />
                {t("uitest:recorder.assertMenu")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {ASSERT_KINDS.map((kind) => (
                <DropdownMenuItem
                  key={kind}
                  onSelect={() => onPickAssert(kind)}
                >
                  {t(`uitest:recorder.${kind}`)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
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
          {jsonEditing ? (
            <Textarea
              data-testid="steps-json"
              value={jsonText}
              className="min-h-64 font-mono text-xs"
              onBlur={() => {
                // blur 且当前文本合法 → 回查看态；非法滞留编辑态（不硬切）
                if (parseStepsError(jsonText) === null) finishJsonEditing();
              }}
              onChange={(event) => {
                const text = event.target.value;
                setJsonText(text);
                // 派生基准随合法文本更新（R22 同步深等守卫的回流面）；
                // 非法中间态置 null——外部权威变化到达时重写显示
                const parsed = parseStepsOrError(text);
                jsonReflectedRef.current = parsed.steps;
                // 终审 #3：合法文本即时上抛父层——父层保存按钮两态可用，
                // 不上抛则 JSON 态直接保存落库旧 steps + 假成功；不入
                // history 栈（R4「JSON 编辑不进栈」保持），等值回流由外部
                // 重置深等守卫消化；非法文本不上抛（父层保持最近合法值）
                if (parsed.steps !== null) onChange(parsed.steps);
              }}
            />
          ) : (
            <pre
              data-testid="json-highlight-view"
              className="min-h-64 whitespace-pre-wrap break-all rounded-md border border-input bg-transparent px-3 py-2 font-mono text-xs leading-5"
            >
              {jsonTokens.map((token, index) => (
                <span key={index} className={JSON_KIND_CLASS[token.kind]}>
                  {token.text}
                </span>
              ))}
            </pre>
          )}
          <div>
            {jsonEditing ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={jsonError !== null}
                onClick={finishJsonEditing}
                className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
              >
                <Check className="h-3.5 w-3.5" />
                {t("uitest:editor.doneEditing")}
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setJsonEditing(true)}
                className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
              >
                <Pencil className="h-3.5 w-3.5" />
                {t("uitest:editor.editJson")}
              </Button>
            )}
          </div>
          {jsonError !== null && (
            <p data-testid="json-error" className="text-sm text-destructive">
              {t("uitest:editor.stepsInvalid", { message: jsonError })}
            </p>
          )}
        </div>
      ) : (
        // 表单模式：卡片列表内核（批7 下沉——CRUD/拖拽/StepForm 分派单份；
        // 受控选中（顶层 selected 状态外持，模式切换不丢）；子列表 onChange
        // 回写整步经此 commit 单源入 undo 栈；等值回流由深等守卫消化）
        <StepListEditor
          steps={present}
          onChange={commit}
          depth={0}
          selected={selected}
          onSelectedChange={applySelected}
          {...(onPick !== undefined ? { onPick } : {})}
        />
      )}
    </div>
  );
}
