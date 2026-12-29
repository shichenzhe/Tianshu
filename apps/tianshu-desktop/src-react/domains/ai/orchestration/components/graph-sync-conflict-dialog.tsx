// src-react/domains/ai/orchestration/components/graph-sync-conflict-dialog.tsx
/**
 * 同步冲突对话框（工作流团队共享批 Task 8，设计 §7.3；裁定 P-50）：「同步到团队」撞
 * GRAPH_LIB_VERSION_CONFLICT 时由 hooks/use-graph-team-sync 打开。
 * - 内容：标题「团队里已有更新的版本」+ 一句「中心当前 vN，由 X 修改」（三个步骤都在）。
 * - 选路（第一步）：「先拉取更新」（次级）、「强制覆盖」（破坏性红字）、「取消」。
 * - 二次确认（框内的第二步，同一个对话框——不叠第二个框）：
 *   - 拉取更新：「将用团队里的版本替换本地内容，本地未同步的改动会丢失。」→「取消」
 *     「确认拉取更新」；
 *   - 强制覆盖：「将以本地内容覆盖团队里的 vN，X 的改动会被覆盖。」→「取消」「确认强制
 *     覆盖」（红字）。
 *   两个确认按钮各自的请求由数据面发（页面接 onPullUpdate / onForce），提示走 toast。
 * - 任一步「取消」、右上角关闭、Esc、点遮罩都关框；关了再开回到选路。切到二次确认那一步时
 *  焦点落在确认句上（tabIndex=-1）——上一步聚焦的按钮已卸载，不接住焦点会掉到 body、Tab
 *  会跑到模态后面；确认按钮经 aria-describedby 关联确认句。
 * - 还焦点：受控的、没有触发器——关框后走 uitest 的 use-return-focus，目标由数据面
 *   经 conflict.returnFocusTo 显式给（经菜单项打开时是那一行的「⋯」触发器）。
 * - 在途（强制覆盖的请求没回）：按钮全部禁用，确认按钮转圈 + aria-busy。
 */
import {
  useEffect,
  useId,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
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
  useReturnFocus,
  type ReturnFocusTarget,
} from "@/domains/ai/uitest/hooks/use-return-focus";
import {
  HOVER_CLASS,
  POPOVER_CLASS,
} from "@/domains/ai/uitest/components/ui-classes";
import type { GraphSyncConflict } from "../hooks/use-graph-team-sync";
import { TEAM_KEYS } from "../lib/graph-team-messages";

export interface GraphSyncConflictDialogProps {
  open: boolean;
  /** 冲突的那次请求（中心当前版本与修改人）；关框后焦点还给它的「⋯」触发器 */
  conflict: GraphSyncConflict | null;
  /** 强制覆盖的请求在途：按钮全部禁用，确认按钮转圈 */
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  /** 「确认强制覆盖」（force 重发同步） */
  onForce: () => void;
  /** 「确认拉取更新」（走拉取更新） */
  onPullUpdate: () => void;
}

/** 三个步骤：选路 → 拉取更新的二次确认 / 强制覆盖的二次确认 */
type ConfirmStep = "pull" | "force";

type Step = "choose" | ConfirmStep;

/** 冲突的那两个数（没开框时占位：不渲染内容，取什么都不会显示）。
 *  写成类型别名而不是 interface：要整个交给 t() 做插值参数（i18next 的 TOptions 带索引签名） */
type ConflictFacts = {
  version: number;
  name: string;
};

const factsOf = (conflict: GraphSyncConflict | null): ConflictFacts => ({
  version: conflict?.version ?? 0,
  name: conflict?.lastModifiedBy ?? "",
});

export default function GraphSyncConflictDialog(
  props: GraphSyncConflictDialogProps,
): JSX.Element {
  return (
    <ConflictShell {...shellOf(props)}>
      <ConflictHeader facts={factsOf(props.conflict)} />
      <StepFooter {...stepFooterOf(props)} />
    </ConflictShell>
  );
}

/** 对话框壳的入参：开合 + 关框后焦点还给谁 + 内容 */
interface ConflictShellProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocusTo: ReturnFocusTarget | undefined;
  children: ReactNode;
}

type ShellProps = Pick<
  ConflictShellProps,
  "open" | "onOpenChange" | "returnFocusTo"
>;

const shellOf = (props: GraphSyncConflictDialogProps): ShellProps => ({
  open: props.open,
  onOpenChange: props.onOpenChange,
  returnFocusTo: props.conflict?.returnFocusTo,
});

/** 对话框壳：开合受控、关框后还焦点（目标显式给） */
function ConflictShell(props: ConflictShellProps): JSX.Element {
  const returnFocus = useReturnFocus(props.open, {
    returnFocusTo: () => props.returnFocusTo,
  });
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className={POPOVER_CLASS} onCloseAutoFocus={returnFocus}>
        {props.children}
      </DialogContent>
    </Dialog>
  );
}

/** 标题 + 冲突那一句（这一句就是对话框的 description，Radix 自动接 aria-describedby） */
function ConflictHeader({ facts }: { facts: ConflictFacts }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <DialogHeader>
      <DialogTitle>{t(`${TEAM_KEYS}.sync.conflictTitle`)}</DialogTitle>
      <DialogDescription>
        {t(`${TEAM_KEYS}.sync.conflictLine`, facts)}
      </DialogDescription>
    </DialogHeader>
  );
}

/** 两个步骤共有的：在途禁用 +「取消」 */
interface FooterActions {
  busy: boolean;
  onCancel: () => void;
}

/** 底栏的入参：步骤要知道的全部（开合定步骤起点、冲突的两个数、两个确认回调） */
interface StepFooterProps extends FooterActions {
  open: boolean;
  facts: ConflictFacts;
  onForce: () => void;
  onPullUpdate: () => void;
}

const stepFooterOf = (
  props: GraphSyncConflictDialogProps,
): StepFooterProps => ({
  open: props.open,
  facts: factsOf(props.conflict),
  busy: props.busy,
  onCancel: () => props.onOpenChange(false),
  onForce: props.onForce,
  onPullUpdate: props.onPullUpdate,
});

interface StepState {
  open: boolean;
  step: Step;
}

/** 步骤状态：再开时回到选路（关了再开从头来——照 graph-publish-dialog 的勾选状态）。
 *  关框那一拍不清步骤：退场动画期间内容还会显示一瞬，清了页脚会闪成选路的三个按钮
 *  （Task 8 a11y ④）——只在 open 变真时重置 */
function useStep(open: boolean): [Step, (step: Step) => void] {
  const [state, setState] = useState<StepState>({ open, step: "choose" });
  if (state.open !== open) {
    setState(open ? { open, step: "choose" } : { ...state, open });
  }
  const setStep = (step: Step): void => setState((prev) => ({ ...prev, step }));
  return [state.step, setStep];
}

/** 当前步骤的底栏：选路三个按钮；二次确认一句说明 + 两个按钮 */
function StepFooter(props: StepFooterProps): JSX.Element {
  const [step, setStep] = useStep(props.open);
  const footer: FooterActions = { busy: props.busy, onCancel: props.onCancel };
  if (step === "choose") {
    return (
      <ChooseFooter
        {...footer}
        onPull={() => setStep("pull")}
        onForce={() => setStep("force")}
      />
    );
  }
  const confirm = {
    step,
    facts: props.facts,
    onConfirm: step === "force" ? props.onForce : props.onPullUpdate,
  };
  return <ConfirmStep {...footer} {...confirm} />;
}

/** 「取消」（两个步骤都有）：次级按钮（悬停效果走规范那一串） */
function CancelButton({
  busy,
  onCancel,
}: Pick<FooterActions, "busy" | "onCancel">): JSX.Element {
  const { t } = useTranslation(["common"]);
  return (
    <Button
      type="button"
      variant="outline"
      className={HOVER_CLASS}
      disabled={busy}
      onClick={onCancel}
    >
      {t("common:cancel")}
    </Button>
  );
}

interface ActionButtonProps {
  label: string;
  variant: "default" | "secondary" | "destructive";
  busy: boolean;
  onClick: () => void;
}

/** 一个动作按钮：外观随 variant（在途禁用） */
function ActionButton(props: ActionButtonProps): JSX.Element {
  return (
    <Button
      type="button"
      variant={props.variant}
      disabled={props.busy}
      onClick={props.onClick}
    >
      {props.label}
    </Button>
  );
}

type ChooseFooterProps = FooterActions & {
  onPull: () => void;
  onForce: () => void;
};

/** 选路的三个按钮：「取消」「先拉取更新」（次级）「强制覆盖」（破坏性红字） */
function ChooseFooter({
  busy,
  onCancel,
  onPull,
  onForce,
}: ChooseFooterProps): JSX.Element {
  return (
    <DialogFooter>
      <CancelButton busy={busy} onCancel={onCancel} />
      <PullFirstButton busy={busy} onClick={onPull} />
      <ForceButton busy={busy} onClick={onForce} />
    </DialogFooter>
  );
}

type ChoiceButtonProps = Pick<ActionButtonProps, "busy" | "onClick">;

/** 「先拉取更新」（次级） */
function PullFirstButton(props: ChoiceButtonProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <ActionButton
      {...props}
      variant="secondary"
      label={t(`${TEAM_KEYS}.sync.pullFirst`)}
    />
  );
}

/** 「强制覆盖」（破坏性红字） */
function ForceButton(props: ChoiceButtonProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <ActionButton
      {...props}
      variant="destructive"
      label={t(`${TEAM_KEYS}.sync.force`)}
    />
  );
}

interface ConfirmStepProps extends FooterActions {
  step: ConfirmStep;
  facts: ConflictFacts;
  onConfirm: () => void;
}

/** 二次确认的那一句：拉取更新说丢本地改动；强制覆盖说覆盖谁的那一版 */
function confirmText(
  t: TFunction,
  step: ConfirmStep,
  facts: ConflictFacts,
): string {
  return step === "force"
    ? t(`${TEAM_KEYS}.sync.forceConfirm`, facts)
    : t(`${TEAM_KEYS}.sync.pullConfirm`);
}

/** 二次确认：一句说明（可聚焦——切到这一步时焦点落在它上面）+「取消」「确认…」（经
 *  aria-describedby 关联说明） */
function ConfirmStep(props: ConfirmStepProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  const { step, facts, busy, onCancel, onConfirm } = props;
  const sentenceRef = useRef<HTMLParagraphElement>(null);
  const sentenceId = useId();
  // 切到这一步时焦点落在确认句上：上一步聚焦的按钮已卸载，不接住会掉到 body（Task 8 a11y ①）
  useEffect(() => {
    sentenceRef.current?.focus();
  }, [step]);
  return (
    <>
      <p
        id={sentenceId}
        ref={sentenceRef}
        tabIndex={-1}
        className="rounded-sm text-sm text-foreground focus:outline-none"
      >
        {confirmText(t, step, facts)}
      </p>
      <DialogFooter>
        <CancelButton busy={busy} onCancel={onCancel} />
        <ConfirmButton
          busy={busy}
          force={step === "force"}
          describedBy={sentenceId}
          onConfirm={onConfirm}
        />
      </DialogFooter>
    </>
  );
}

interface ConfirmButtonProps {
  busy: boolean;
  force: boolean;
  /** 确认句的 id（aria-describedby 指向它——按钮的名字之外还能读到这一步会做什么） */
  describedBy: string;
  onConfirm: () => void;
}

/** 「确认拉取更新」/「确认强制覆盖」（红字）；在途时禁用并转圈。data-graph-conflict-confirm：
 *  强制路径的密钥确认框关框后焦点还给它（页面按它现查——GraphListView） */
function ConfirmButton(props: ConfirmButtonProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  const { busy, force, describedBy, onConfirm } = props;
  const label = force
    ? t(`${TEAM_KEYS}.sync.forceConfirmButton`)
    : t(`${TEAM_KEYS}.pullUpdate.confirmButton`);
  return (
    <Button
      type="button"
      variant={force ? "destructive" : "default"}
      disabled={busy}
      aria-busy={busy || undefined}
      aria-describedby={describedBy}
      data-graph-conflict-confirm=""
      onClick={onConfirm}
    >
      {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
      {label}
    </Button>
  );
}
