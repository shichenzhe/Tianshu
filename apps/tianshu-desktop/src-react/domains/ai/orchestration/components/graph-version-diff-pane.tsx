// src-react/domains/ai/orchestration/components/graph-version-diff-pane.tsx
/**
 * 工作流版本历史的差异面板（工作流版本历史批，设计 §5.4 / §5.5）：「上一版 → 这一版」
 * 的差异（主进程现算好交进来），分三段——图信息 / 节点变化 / 连线变化。
 * GraphVersionsDialog 持有它，只做组装。
 * - 图信息：每个变了图级字段一行「字段：改前 → 改后」，字段名走文案（名称 / 描述 /
 *   END 节点位置）；「输入变量」那一项换成三组——新增 / 删除 / 改动了哪些变量
 *   （describeInputSchemaChange 现算，各只出非空的，行首带「输入变量：」，名字用
 *   summary.listSep 连）。
 * - 节点变化：新增 / 删除各一条（状态徽标 + 节点名），修改的在下面每个变了的字段
 *   一行「字段：改前 → 改后」，字段名原样（设计 §5.4：不做字段名的本地化）。
 * - 连线变化：每条一行「起点 → 终点」加状态——新增 / 删除是徽标；条件变化的出
 *   「条件 旧 → 新」（分支端口的取值，没有的那一头显示「—」）。起点与终点显示节点
 *   的名字（条目的 fromName / toName，core 解析好：终点 END 显示 END、解析不到回退
 *   id——编辑器手建的节点 id 是 node-<n>，按 id 显示读不出来）。
 * - 值一律经 clipDiffValue：单行 JSON、长了留首尾、没有的显示「—」。
 * - 没有变化的段不出；三段都没有变化只出一句「没有变化」。
 * - 没有可对照的上一版（diff 为 null）的说明不在这里——对话框出（它才知道是第几版）。
 */
import type { JSX, ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { GraphVersionDiff } from "../api/orchestration.api";
import {
  clipDiffValue,
  describeInputSchemaChange,
} from "../lib/graph-version-view";

/** 差异条目的类型：从 GraphVersionDiff 上取（类型单份经 orchestration.api 再导出） */
type FieldChange = GraphVersionDiff["graph"][number];
type NodeEntry = GraphVersionDiff["nodes"][number];
type EdgeEntry = GraphVersionDiff["edges"][number];
/** 连线的一头（新增只有 after、删除只有 before） */
type Edge = NonNullable<EdgeEntry["before"]>;

export interface GraphVersionDiffPaneProps {
  /** 上一版 → 这一版的差异（有可对照的上一版才进这里） */
  diff: GraphVersionDiff;
}

const KEYS = "chat:orchestration.versions";

/** 状态徽标的外观（uitest 版本历史的类型徽标同款） */
const BADGE_CLASS = "px-1.5 py-0 text-[10px] font-normal text-muted-foreground";

/** 每段的列表：带框、行间一条分隔线 */
const LIST_CLASS =
  "divide-y divide-border/50 rounded-md border border-border/50";

/** 空值的占位（与 clipDiffValue 的显示值同一个记号） */
const NONE = "—";

/** 一行差异的纯文字（li 的内容） */
interface Row {
  key: string;
  text: string;
}

/** 三段都没有条目 */
const isEmptyDiff = (diff: GraphVersionDiff): boolean =>
  diff.graph.length === 0 && diff.nodes.length === 0 && diff.edges.length === 0;

export function GraphVersionDiffPane({
  diff,
}: GraphVersionDiffPaneProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <div data-testid="versions-diff" className="space-y-4">
      {isEmptyDiff(diff) ? (
        <NoneLine t={t} />
      ) : (
        <>
          <GraphInfoSection changes={diff.graph} t={t} />
          <NodeChangesSection changes={diff.nodes} t={t} />
          <EdgeChangesSection changes={diff.edges} t={t} />
        </>
      )}
    </div>
  );
}

/** 三段都没有变化：一句「没有变化」 */
function NoneLine({ t }: { t: TFunction }): JSX.Element {
  return (
    <p
      data-testid="versions-diff-none"
      className="text-sm text-muted-foreground"
    >
      {t(`${KEYS}.diff.none`)}
    </p>
  );
}

interface SectionProps {
  title: string;
  /** 这一段的条目数；0 时整段不出 */
  count: number;
  children: ReactNode;
}

/** 一段：小标题 + 一个带框的列表；没有条目整段不出 */
function Section({ title, count, children }: SectionProps): JSX.Element | null {
  if (count === 0) {
    return null;
  }
  return (
    <section className="space-y-1">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <ul className={LIST_CLASS}>{children}</ul>
    </section>
  );
}

/** 一行差异文字 */
function TextRow({ row }: { row: Row }): JSX.Element {
  return <ItemRow>{row.text}</ItemRow>;
}

/** 列表里的一条（下面可以有嵌套的行） */
function ItemRow({ children }: { children: ReactNode }): JSX.Element {
  return <li className="break-words px-2 py-1 text-xs">{children}</li>;
}

// ---- 图信息 ----

/** 图级四个字段的文案键：名称 / 描述 / END 节点位置（core 比的图级字段固定是这四个；
 *  「输入变量」不在这张表里——它换成三组，见 inputSchemaRows） */
const GRAPH_FIELD_KEYS: Record<string, string | undefined> = {
  name: `${KEYS}.field.name`,
  description: `${KEYS}.field.description`,
  endPosition: `${KEYS}.field.endPosition`,
};

interface ChangesProps<T> {
  changes: T[];
  t: TFunction;
}

/** 「图信息」那一段 */
function GraphInfoSection({
  changes,
  t,
}: ChangesProps<FieldChange>): JSX.Element {
  const rows = changes.flatMap((change) => graphInfoRows(t, change));
  return (
    <Section title={t(`${KEYS}.diff.graphTitle`)} count={rows.length}>
      {rows.map((row) => (
        <TextRow key={row.key} row={row} />
      ))}
    </Section>
  );
}

/** 一个图级字段的行：其余字段一行「字段：改前 → 改后」，「输入变量」换成三组 */
function graphInfoRows(t: TFunction, change: FieldChange): Row[] {
  if (change.field === "inputSchema") {
    return inputSchemaRows(t, change);
  }
  return [
    {
      key: change.field,
      text: changeRow(t, graphFieldLabel(t, change.field), change),
    },
  ];
}

/** 图级字段的名字：三个已知的走文案，其余原样 */
function graphFieldLabel(t: TFunction, field: string): string {
  const key = GRAPH_FIELD_KEYS[field];
  return key === undefined ? field : t(key);
}

/** 「输入变量」的变化：新增 / 删除 / 改动各一行（空的不出），行首带「输入变量：」——
 *  不带的话「新增 topic、limit」读起来像加了两个节点；名字用 listSep 连 */
function inputSchemaRows(t: TFunction, change: FieldChange): Row[] {
  const groups = describeInputSchemaChange(change.before, change.after);
  const parts: readonly (readonly [string, string[]])[] = [
    ["inputsAdded", groups.added],
    ["inputsRemoved", groups.removed],
    ["inputsChanged", groups.changed],
  ];
  const sep = t(`${KEYS}.summary.listSep`);
  const label = t(`${KEYS}.field.inputSchema`);
  return parts.flatMap(([key, names]) =>
    names.length === 0
      ? []
      : [
          {
            key,
            text: t(`${KEYS}.diff.${key}`, { label, names: names.join(sep) }),
          },
        ],
  );
}

/** 「字段：改前 → 改后」；值经 clipDiffValue */
function changeRow(t: TFunction, field: string, change: FieldChange): string {
  return t(`${KEYS}.changeRow`, {
    field,
    before: clipDiffValue(change.before),
    after: clipDiffValue(change.after),
  });
}

// ---- 节点变化 ----

/** 「节点变化」那一段 */
function NodeChangesSection({
  changes,
  t,
}: ChangesProps<NodeEntry>): JSX.Element {
  return (
    <Section title={t(`${KEYS}.diff.nodesTitle`)} count={changes.length}>
      {changes.map((entry) => (
        <NodeEntryRow key={nodeEntryKey(entry)} entry={entry} t={t} />
      ))}
    </Section>
  );
}

/** 节点条目的 React key：按操作与节点 id——同一个 id 在一份差异里只出一条 */
function nodeEntryKey(entry: NodeEntry): string {
  if (entry.op === "changed") {
    return `node:changed:${entry.id}`;
  }
  const node = entry.op === "added" ? entry.after : entry.before;
  return `node:${entry.op}:${node.id}`;
}

interface EntryProps<T> {
  entry: T;
  t: TFunction;
}

/** 新增 / 删除的节点各一条：状态徽标 + 节点名；修改的交给 ChangedNodeRow */
function NodeEntryRow({ entry, t }: EntryProps<NodeEntry>): JSX.Element {
  if (entry.op === "changed") {
    return <ChangedNodeRow entry={entry} t={t} />;
  }
  const node = entry.op === "added" ? entry.after : entry.before;
  return (
    <ItemRow>
      <EntryLine badge={t(`${KEYS}.diff.${entry.op}`)} name={node.name} />
    </ItemRow>
  );
}

type ChangedNode = Extract<NodeEntry, { op: "changed" }>;

/** 修改的节点：状态徽标 + 节点名，下面每个变了的字段一行（字段名原样） */
function ChangedNodeRow({ entry, t }: EntryProps<ChangedNode>): JSX.Element {
  return (
    <ItemRow>
      <EntryLine badge={t(`${KEYS}.diff.changed`)} name={entry.name} />
      <ul className="mt-0.5 space-y-0.5 pl-10">
        {entry.fields.map((change) => (
          <li key={change.field} className="break-words text-muted-foreground">
            {changeRow(t, change.field, change)}
          </li>
        ))}
      </ul>
    </ItemRow>
  );
}

interface EntryLineProps {
  /** 状态徽标的文字；null = 没有徽标 */
  badge: string | null;
  name: string;
  /** 名字后面的一句说明（没有就不出） */
  detail?: string;
}

/** 一条的第一行：状态徽标 + 名字，后面可跟一句说明；宽度不够时后面的折到下一行 */
function EntryLine({ badge, name, detail }: EntryLineProps): JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      {badge !== null && (
        <Badge variant="outline" className={BADGE_CLASS}>
          {badge}
        </Badge>
      )}
      <span className="min-w-0 break-words text-foreground">{name}</span>
      {detail !== undefined && (
        <span className="text-muted-foreground">{detail}</span>
      )}
    </div>
  );
}

// ---- 连线变化 ----

/** 「连线变化」那一段 */
function EdgeChangesSection({
  changes,
  t,
}: ChangesProps<EdgeEntry>): JSX.Element {
  return (
    <Section title={t(`${KEYS}.diff.edgesTitle`)} count={changes.length}>
      {changes.map((entry, index) => (
        <EdgeEntryRow key={edgeEntryKey(entry, index)} entry={entry} t={t} />
      ))}
    </Section>
  );
}

/** 连线条目的 React key：同一对起终点可以有多条（分支端口不同），带上次序 */
function edgeEntryKey(entry: EdgeEntry, index: number): string {
  return `edge:${entry.op}:${entry.from}>${entry.to}:${index}`;
}

/** 一条连线的文字 */
interface EdgeText {
  /** 起点 → 终点 */
  line: string;
  /** 新增 / 删除的徽标；条件变化没有徽标（它的状态就是那句说明） */
  badge: string | null;
  /** 条件变化：「条件 旧 → 新」 */
  detail?: string;
}

function EdgeEntryRow({ entry, t }: EntryProps<EdgeEntry>): JSX.Element {
  const text = edgeText(t, entry);
  return (
    <ItemRow>
      <EntryLine badge={text.badge} name={text.line} detail={text.detail} />
    </ItemRow>
  );
}

/** 连线的分支端口取值（条件边才有）；没有的显示「—」 */
const branchValue = (edge: Edge | undefined): string =>
  edge?.condition?.value ?? NONE;

/** 连线一头显示的名字：core 解析好放在 fromName / toName（终点 END 显示 END、名字为空
 *  或解析不到回退 id）。早先的差异数据没有这两个字段——空缺时也回退成 id */
const endpointName = (name: string | undefined, id: string): string =>
  name || id;

/** 连线条目的文字：新增 / 删除是「起点 → 终点」加徽标；条件变化的另出一句 */
function edgeText(t: TFunction, entry: EdgeEntry): EdgeText {
  const line = t(`${KEYS}.edgeLine`, {
    from: endpointName(entry.fromName, entry.from),
    to: endpointName(entry.toName, entry.to),
  });
  if (entry.op === "changed") {
    const detail = t(`${KEYS}.diff.edgeChanged`, {
      before: branchValue(entry.before),
      after: branchValue(entry.after),
    });
    return { line, badge: null, detail };
  }
  const badgeKey = entry.op === "added" ? "edgeAdded" : "edgeRemoved";
  return { line, badge: t(`${KEYS}.diff.${badgeKey}`) };
}
