// src-react/domains/ai/uitest/components/case-detail/version-diff-pane.tsx
/**
 * 版本历史的差异面板（DR 批3 Task 12；规格 DR47、DR63，裁定 B3-20）：「上一版 →
 * 这一版」的差异，由 versions-tab 经 core 的 diffCaseVersions 现算后交进来。
 * - 标题行：「上一版（第 N 版）→ 这一版（第 M 版）」。没有可对照的上一版（diff 为
 *   null）时只有「这一版」加一句说明——第 1 版「这是第一个版本」，其余「更早的版本
 *   已清理，无法对照」。
 * - 「信息变化」：每个变了的元信息字段一行「旧 → 新」（标签按 parseCaseTags 解析出
 *   的数组、逗号连接；空值显示「—」），变了的配置键各一行显示两边的 JSON 值；都
 *   没变出「没有变化」。值从 prev / next 两份内容取（core 的差异只给字段名与键名）。
 * - 「步骤变化」：一条对照条目一行，左格是上一版、右格是这一版——新增只有右格
 *   （绿底）、删除只有左格（红底）、修改两格都在（黄底）、没变的灰；每格是序号、
 *   类型图标与徽标、一句话描述（stepSentence），下面「查看 JSON」展开这一步的 JSON
 *   （循环 / 分支的子步不展开——core 整步算一个单位，块内差异看 JSON）。有一版的
 *   步骤解析不了时不出条目、出一句说明（stepsUnparsable）。core 的差异只查「是不是
 *   对象数组」——旧快照里缺字段的步（{"kind":"branch"}、{"kind":"expect","matcher":
 *   "text"}）照样成为条目：格子先按步骤清单同一个 parseSteps 判这一步过不过
 *   schema，过不了的描述换成一句说明（unrecognizedStep）、图标问号，「查看 JSON」
 *   照出（路由层没有错误边界，喂给 stepSentence 一抛整窗白屏；DR 批3 终审修复波
 *   V-01）。
 * 颜色沿用先例：新增 emerald、删除 destructive（与通过 / 失败同色系）、修改 amber
 * （与「不稳定」徽标同色系）。回滚按钮不在这里——versions-tab 持有。
 */
import { useState, type JSX } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { ArrowRight, CircleHelp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { parseSteps, type UitestStep } from "@tianshu/core/uitest/schema";
import type {
  CaseVersionContent,
  CaseVersionDiff,
  StepDiffEntry,
  StepDiffOp,
} from "@tianshu/core/uitest/version-diff";
import { stepKindLabelKey } from "../../lib/display";
import {
  configKeyValue,
  metaFieldLabelKey,
  metaFieldValue,
} from "../../lib/version-diff-view";
import { stepSentence, type SentenceT } from "../../lib/step-sentence";
import { KIND_ICON } from "../step-kind";

export interface VersionDiffPaneProps {
  /** 上一版 → 这一版的差异；null = 没有可对照的上一版（第 1 版，或上一版已被裁剪） */
  diff: CaseVersionDiff | null;
  prevVersion: number | null;
  thisVersion: number;
  /** 上一版与这一版的内容：「信息变化」里「旧 / 新」的取值源；diff 为 null 时 prev 为 null */
  prev: CaseVersionContent | null;
  next: CaseVersionContent;
}

const KEYS = "uitest:detail.versions";

/** 类型徽标的外观（与 StepList 同款） */
const BADGE_CLASS = "px-1.5 py-0 text-[10px] font-medium text-muted-foreground";

/** 条目的底色：新增绿在右格、删除红在左格、修改黄两格 */
const TONE: Record<StepDiffOp, { before?: string; after?: string }> = {
  same: {},
  added: { after: "bg-emerald-500/10" },
  removed: { before: "bg-destructive/10" },
  changed: { before: "bg-amber-500/10", after: "bg-amber-500/10" },
};

export function VersionDiffPane({
  diff,
  prevVersion,
  thisVersion,
  prev,
  next,
}: VersionDiffPaneProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div data-testid="versions-diff" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
        {prevVersion !== null && (
          <>
            <h3 data-testid="versions-prev-heading">
              {t(`${KEYS}.prevHeading`, { version: prevVersion })}
            </h3>
            <ArrowRight
              className="size-4 text-muted-foreground"
              aria-hidden="true"
            />
          </>
        )}
        <h3 data-testid="versions-this-heading">
          {t(`${KEYS}.thisHeading`, { version: thisVersion })}
        </h3>
      </div>
      {diff === null || prev === null ? (
        <p
          data-testid="versions-notice"
          className="text-sm text-muted-foreground"
        >
          {t(thisVersion === 1 ? `${KEYS}.first` : `${KEYS}.prevPruned`)}
        </p>
      ) : (
        <>
          <MetaChanges diff={diff} prev={prev} next={next} />
          <StepChanges diff={diff} />
        </>
      )}
    </div>
  );
}

/** 「信息变化」的一行：字段（或配置键）与两边的显示值 */
interface MetaRow {
  key: string;
  label: string;
  before: string;
  after: string;
}

function metaRows(
  t: TFunction,
  diff: CaseVersionDiff,
  prev: CaseVersionContent,
  next: CaseVersionContent,
): MetaRow[] {
  return [
    ...diff.meta.map((field) => ({
      key: field,
      label: t(metaFieldLabelKey(field)),
      before: metaFieldValue(field, prev),
      after: metaFieldValue(field, next),
    })),
    ...diff.configKeys.map((key) => ({
      key: `config.${key}`,
      label: `${t(`${KEYS}.field.config`)} ${key}`,
      before: configKeyValue(prev.configJson, key),
      after: configKeyValue(next.configJson, key),
    })),
  ];
}

function MetaChanges({
  diff,
  prev,
  next,
}: {
  diff: CaseVersionDiff;
  prev: CaseVersionContent;
  next: CaseVersionContent;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const rows = metaRows(t, diff, prev, next);
  return (
    <section>
      <h4 className="text-xs font-medium text-muted-foreground">
        {t(`${KEYS}.metaTitle`)}
      </h4>
      {rows.length === 0 ? (
        <p
          data-testid="versions-meta"
          className="mt-1 text-xs text-muted-foreground"
        >
          {t(`${KEYS}.summary.none`)}
        </p>
      ) : (
        <ul
          data-testid="versions-meta"
          className="mt-1 divide-y divide-border/50 rounded-md border border-border/50"
        >
          {rows.map((row) => (
            <li
              key={row.key}
              data-testid="version-meta-row"
              data-field={row.key}
              className="break-words px-2 py-1 text-xs"
            >
              {t(`${KEYS}.changeRow`, {
                field: row.label,
                before: row.before,
                after: row.after,
              })}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function StepChanges({ diff }: { diff: CaseVersionDiff }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  let body: JSX.Element;
  if (diff.stepsUnparsable) {
    body = (
      <p
        data-testid="versions-notice"
        className="mt-1 text-xs text-muted-foreground"
      >
        {t(`${KEYS}.stepsUnparsable`)}
      </p>
    );
  } else if (diff.steps.length === 0) {
    body = (
      <p
        data-testid="versions-steps"
        className="mt-1 text-xs text-muted-foreground"
      >
        {t(`${KEYS}.summary.none`)}
      </p>
    );
  } else {
    body = (
      <ul data-testid="versions-steps" className="mt-1 space-y-1">
        {diff.steps.map((entry) => (
          <StepEntry key={entryKey(entry)} entry={entry} />
        ))}
      </ul>
    );
  }
  return (
    <section>
      <h4 className="text-xs font-medium text-muted-foreground">
        {t(`${KEYS}.stepsTitle`)}
      </h4>
      {body}
    </section>
  );
}

/** 条目的 React key：操作 + 两侧序号，而不是显示次序——换到另一版后同位的
 *  多半是另一步，按次序复用会让上一条的「查看 JSON」展开状态串到它身上
 *  （终审修复波 V-09）。两侧序号各自在条目间唯一，拼起来不会撞 */
const entryKey = (entry: StepDiffEntry): string =>
  `${entry.op}:${entry.beforeIndex ?? "-"}:${entry.afterIndex ?? "-"}`;

/** 这一步过不过 schema（与步骤清单用的同一个 parseSteps）：core 的差异只查「是不是
 *  对象数组」，旧快照里缺字段的步照样成为条目；过不了的格子不喂 stepSentence
 *  （它假定入参合法，喂了会抛） */
function passesSchema(step: UitestStep): boolean {
  try {
    parseSteps(JSON.stringify([step]));
    return true;
  } catch {
    return false;
  }
}

/** 一条对照条目：左格上一版、右格这一版；没有的那一侧留空格对齐 */
function StepEntry({ entry }: { entry: StepDiffEntry }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const tone = TONE[entry.op];
  return (
    <li
      data-testid="version-step-entry"
      data-op={entry.op}
      className="grid grid-cols-2 gap-1"
    >
      {entry.before !== undefined ? (
        <StepCell
          side="before"
          index={entry.beforeIndex ?? 0}
          step={entry.before}
          tone={tone.before}
          t={t}
        />
      ) : (
        <span aria-hidden="true" />
      )}
      {entry.after !== undefined ? (
        <StepCell
          side="after"
          index={entry.afterIndex ?? 0}
          step={entry.after}
          tone={tone.after}
          t={t}
        />
      ) : (
        <span aria-hidden="true" />
      )}
    </li>
  );
}

/** 一格里的一步：类型图标、序号、类型徽标、一句话描述；「查看 JSON」展开 JSON。
 *  过不了 schema 的步（旧快照）描述换成一句说明，其余照出 */
function StepCell({
  side,
  index,
  step,
  tone,
  t,
}: {
  side: "before" | "after";
  /** 这一版里的顶层序号，从 0 起 */
  index: number;
  step: UitestStep;
  tone: string | undefined;
  t: TFunction;
}): JSX.Element {
  const [showJson, setShowJson] = useState(false);
  // 过不了 schema 的步与对不上已知 kind 的步都用问号。只认自有键——kind 是
  // "toString" 之类原型上的名字时 KIND_ICON[...] 会取到原型上的函数
  const recognized = passesSchema(step);
  const Icon =
    recognized && Object.hasOwn(KIND_ICON, step.kind)
      ? KIND_ICON[step.kind]
      : CircleHelp;
  const kindKey = stepKindLabelKey(step.kind);
  const say: SentenceT = t;
  return (
    <div
      data-testid="version-step-cell"
      data-side={side}
      className={cn("min-w-0 rounded-md px-2 py-1.5", tone)}
    >
      <div className="flex items-start gap-2">
        <Icon
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          aria-hidden="true"
        />
        <span
          data-testid="version-step-number"
          className="w-5 shrink-0 text-right text-xs text-muted-foreground tabular-nums"
        >
          {index + 1}
        </span>
        {kindKey !== null && (
          <Badge
            data-testid="version-step-kind"
            variant="outline"
            className={BADGE_CLASS}
          >
            {t(kindKey)}
          </Badge>
        )}
        <span
          data-testid="version-step-desc"
          className="min-w-0 flex-1 break-words text-sm text-foreground"
        >
          {recognized ? stepSentence(say, step) : t(`${KEYS}.unrecognizedStep`)}
        </span>
      </div>
      <button
        type="button"
        aria-expanded={showJson}
        className="mt-0.5 ml-7 text-xs text-primary hover:underline"
        onClick={() => setShowJson((value) => !value)}
      >
        {t(`${KEYS}.showJson`)}
      </button>
      {showJson && (
        <pre
          data-testid="version-step-json"
          className="mt-1 ml-7 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border/50 bg-muted/30 p-2 font-mono text-xs"
        >
          {JSON.stringify(step, null, 2)}
        </pre>
      )}
    </div>
  );
}
