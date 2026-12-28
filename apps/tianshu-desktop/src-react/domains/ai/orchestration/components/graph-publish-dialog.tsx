// src-react/domains/ai/orchestration/components/graph-publish-dialog.tsx
/**
 * 发布确认对话框（工作流团队共享批 Task 7，设计 §6.6；裁定 P-10 / P-37）：发布闸
 * 列出的内嵌密钥字段，按图分组、每项一个默认不勾的复选框。
 * - 每项：复选框 + 「<种类> 节点「<节点名>」」（种类文案复用编辑器的 kind 标签）+ 规则文案
 *   （按 hit.rule 走 chat:orchestration.team.secretRule.<rule>，没登记的 rule 原样显示
 *   rule 键）+ 等宽的字段路径（键值清单条目带下标）。
 * - 放行：有一项没勾「确认并发布」就禁用，底下出「以下密钥未确认——确认携带或先
 *   移除」；全部勾选才放开。确认 = 全部列出项都携带（通道只收一个布尔，没有「只带
 *   一部分」）。说明句里明说勾选的后果（全员可见并进版本快照）。
 * - 勾选状态跟着开合走：关了再开清零；开着时清单新出现的项默认不勾。
 * - 受控的、没有触发器：关框后还焦点走 uitest 的 use-return-focus（经菜单项打开时
 *   由页面把「⋯」触发器经 returnFocusTo 传进来）。
 */
import { useId, useMemo, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useReturnFocus } from "@/domains/ai/uitest/hooks/use-return-focus";
import type { ReturnFocusTarget } from "@/domains/ai/uitest/hooks/use-return-focus";
import {
  HOVER_CLASS,
  POPOVER_CLASS,
} from "@/domains/ai/uitest/components/ui-classes";
import type { GraphTeamSecretHit } from "../api/graph-team-library.api";
import { nodeKindLabelKey, type NodeKind } from "../lib/graph-editor-model";
import { TEAM_KEYS } from "../lib/graph-team-messages";

export interface GraphPublishDialogProps {
  open: boolean;
  /** 发布闸列出的密钥字段（needSecretConfirm 原样） */
  hits: readonly GraphTeamSecretHit[];
  /** 有一个发布请求在途：确认按钮禁用并转圈 */
  publishing: boolean;
  onOpenChange: (open: boolean) => void;
  /** 「确认并发布」——全部勾选后才会调 */
  onConfirm: () => void;
  /** 关框后焦点还给谁（经菜单项打开的对话框要显式给「⋯」触发器） */
  returnFocusTo?: ReturnFocusTarget;
}

/** 一行密钥：清单项 + 稳定键 */
interface SecretRow {
  key: string;
  hit: GraphTeamSecretHit;
}

/** 同一张图的密钥 */
interface SecretGroup {
  graphId: number;
  graphName: string;
  rows: SecretRow[];
}

/** 对话框内容层用到的全部入参（分组、勾选状态、两个按钮） */
interface PublishView {
  groups: SecretGroup[];
  checked: Set<string>;
  toggle: (key: string) => void;
  /** 没勾的项数（> 0 时确认禁用并出提示） */
  unconfirmed: number;
  publishing: boolean;
  /** 未确认提示那一段的 id（按钮的 aria-describedby 指向它） */
  helperId: string;
  onCancel: () => void;
  onConfirm: () => void;
}

// ---- 纯函数 ----

/** 一项的稳定键：图 + 节点 + 规则 + 字段路径（同节点同规则不同下标是不同项） */
function rowKey(hit: GraphTeamSecretHit): string {
  return [hit.graphId, hit.nodeName, hit.rule, hit.fieldPath].join("\u0000");
}

/** 按图分组，保持首次出现的次序 */
function groupByGraph(hits: readonly GraphTeamSecretHit[]): SecretGroup[] {
  const groups = new Map<number, SecretGroup>();
  for (const hit of hits) {
    const group = groups.get(hit.graphId) ?? {
      graphId: hit.graphId,
      graphName: hit.graphName,
      rows: [],
    };
    group.rows.push({ key: rowKey(hit), hit });
    groups.set(hit.graphId, group);
  }
  return [...groups.values()];
}

/** 没勾的项数 */
function countUnchecked(groups: SecretGroup[], checked: Set<string>): number {
  return groups.reduce(
    (count, group) =>
      count + group.rows.filter((row) => !checked.has(row.key)).length,
    0,
  );
}

// ---- 勾选状态 ----

/** 勾选状态：开合变化即清零（渲染期改 state——照 use-graph-versions 的另选逻辑） */
function useChecked(open: boolean): {
  keys: Set<string>;
  toggle: (key: string) => void;
} {
  const [state, setState] = useState<{ open: boolean; keys: Set<string> }>({
    open,
    keys: new Set(),
  });
  if (state.open !== open) {
    setState({ open, keys: new Set() });
  }
  const toggle = (key: string): void =>
    setState((prev) => ({ ...prev, keys: toggled(prev.keys, key) }));
  return { keys: state.keys, toggle };
}

function toggled(keys: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(keys);
  if (next.has(key)) {
    next.delete(key);
  } else {
    next.add(key);
  }
  return next;
}

// ---- 组件 ----

export default function GraphPublishDialog(
  props: GraphPublishDialogProps,
): JSX.Element {
  const { open, onOpenChange } = props;
  const view = usePublishView(props);
  const returnFocus = useReturnFocus(open, {
    returnFocusTo: () => props.returnFocusTo,
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn("max-w-2xl", POPOVER_CLASS)}
        onCloseAutoFocus={returnFocus}
      >
        <PublishHeader />
        <SecretGroups view={view} />
      </DialogContent>
    </Dialog>
  );
}

/** 内容层的入参：分组 + 勾选状态 + 两个按钮 */
function usePublishView(props: GraphPublishDialogProps): PublishView {
  const { hits, open, publishing, onOpenChange } = props;
  const groups = useMemo(() => groupByGraph(hits), [hits]);
  const { keys: checked, toggle } = useChecked(open);
  return {
    groups,
    checked,
    toggle,
    unconfirmed: countUnchecked(groups, checked),
    publishing,
    helperId: useId(),
    onCancel: () => onOpenChange(false),
    onConfirm: props.onConfirm,
  };
}

/** 标题 + 勾选说明（说明就是对话框的 description，Radix 自动接 aria-describedby） */
function PublishHeader(): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <DialogHeader>
      <DialogTitle>{t(`${TEAM_KEYS}.publish.title`)}</DialogTitle>
      <DialogDescription>{t(`${TEAM_KEYS}.publish.explain`)}</DialogDescription>
    </DialogHeader>
  );
}

/** 清单（按图分节，超高时自己滚）+ 底栏 */
function SecretGroups({ view }: { view: PublishView }): JSX.Element {
  return (
    <>
      <div className="max-h-[50vh] overflow-auto rounded-md border border-border/50">
        {view.groups.map((group) => (
          <SecretGroupSection key={group.graphId} group={group} view={view} />
        ))}
      </div>
      <PublishFooter view={view} />
    </>
  );
}

/** 一节 / 一行用到的勾选状态 */
type RowCheckState = Pick<PublishView, "checked" | "toggle">;

interface SecretGroupProps {
  group: SecretGroup;
  view: RowCheckState;
}

/** 一张图的一节：组头 + 若干行 */
function SecretGroupSection({ group, view }: SecretGroupProps): JSX.Element {
  return (
    <section
      aria-label={group.graphName}
      className="border-b border-border/50 px-3 py-2 last:border-b-0"
    >
      <h3 className="text-sm font-medium text-foreground">{group.graphName}</h3>
      <ul className="mt-1 space-y-1">
        {group.rows.map((row) => (
          <SecretRowItem key={row.key} row={row} view={view} />
        ))}
      </ul>
    </section>
  );
}

interface SecretRowItemProps {
  row: SecretRow;
  view: RowCheckState;
}

/** 一行密钥：复选框 + 节点名 + 规则文案 + 等宽的字段路径 */
function SecretRowItem({ row, view }: SecretRowItemProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  const { hit } = row;
  const ruleLabel = ruleLabelOf(t, hit.rule);
  const nodeRef = nodeRefOf(t, hit);
  return (
    <li className="flex items-start gap-2 text-sm">
      <SecretCheckbox
        label={`${nodeRef} ${ruleLabel}`}
        checked={view.checked.has(row.key)}
        onToggle={() => view.toggle(row.key)}
      />
      <SecretRowText
        nodeRef={nodeRef}
        ruleLabel={ruleLabel}
        path={hit.fieldPath}
      />
    </li>
  );
}

/** 规则文案：按 rule 走文案键，没登记的 rule 原样显示键（裁定 P-37） */
function ruleLabelOf(t: TFunction, rule: string): string {
  return t(`${TEAM_KEYS}.secretRule.${rule}`, { defaultValue: rule });
}

/** 节点的指称：「<种类> 节点「<节点名>」」（设计 §6.6 的例子「http 节点「调用 XX」」）；
 *  种类文案复用编辑器的 chat:orchestration.editor.kind<Kind>（nodeKindLabelKey） */
function nodeRefOf(t: TFunction, hit: GraphTeamSecretHit): string {
  return t(`${TEAM_KEYS}.publish.nodeRef`, {
    kind: t(nodeKindLabelKey(hit.nodeKind as NodeKind)),
    node: hit.nodeName,
  });
}

interface SecretCheckboxProps {
  /** 可访问名 = 节点指称 + 规则文案 */
  label: string;
  checked: boolean;
  onToggle: () => void;
}

function SecretCheckbox({
  label,
  checked,
  onToggle,
}: SecretCheckboxProps): JSX.Element {
  return (
    <Checkbox
      className="mt-0.5"
      checked={checked}
      onCheckedChange={onToggle}
      aria-label={label}
    />
  );
}

interface SecretRowTextProps {
  nodeRef: string;
  ruleLabel: string;
  path: string;
}

/** 节点指称 + 规则文案 + 等宽的字段路径 */
function SecretRowText({
  nodeRef,
  ruleLabel,
  path,
}: SecretRowTextProps): JSX.Element {
  return (
    <>
      <span className="font-medium text-foreground">{nodeRef}</span>
      <span className="text-muted-foreground">{ruleLabel}</span>
      <code className="break-all font-mono text-xs text-muted-foreground">
        {path}
      </code>
    </>
  );
}

/** 底栏：未确认提示（有一项没勾才出）+ 取消 / 确认并发布 */
function PublishFooter({ view }: { view: PublishView }): JSX.Element {
  const { t } = useTranslation(["chat", "common"]);
  const blocked = view.unconfirmed > 0;
  return (
    <>
      {blocked && <UnconfirmedNotice id={view.helperId} />}
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          className={HOVER_CLASS}
          onClick={view.onCancel}
        >
          {t("common:cancel")}
        </Button>
        <ConfirmPublishButton view={view} blocked={blocked} />
      </DialogFooter>
    </>
  );
}

function UnconfirmedNotice({ id }: { id: string }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <p id={id} className="text-sm text-destructive">
      {t(`${TEAM_KEYS}.publish.unconfirmed`)}
    </p>
  );
}

interface ConfirmPublishButtonProps {
  view: PublishView;
  blocked: boolean;
}

/** 「确认并发布」：未全勾或在途时禁用；禁用原因（未确认那段）经 aria-describedby 关联 */
function ConfirmPublishButton({
  view,
  blocked,
}: ConfirmPublishButtonProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <Button
      type="button"
      disabled={blocked || view.publishing}
      aria-busy={view.publishing || undefined}
      aria-describedby={blocked ? view.helperId : undefined}
      onClick={view.onConfirm}
    >
      {view.publishing && (
        <Loader2 className="animate-spin" aria-hidden="true" />
      )}
      {t(`${TEAM_KEYS}.publish.confirm`)}
    </Button>
  );
}
