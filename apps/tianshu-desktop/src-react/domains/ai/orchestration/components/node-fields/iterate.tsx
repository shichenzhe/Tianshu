/** IterateNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ChevronDown, ChevronRight, Maximize2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { type IterateNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import LargeEditorDialog from "../LargeEditorDialog";
import {
  CONDITION_NEED_VALUE,
  CONDITION_OPERATORS,
  type ConditionOperatorKind,
  Field,
  SubflowGraphSelect,
  TOOLBAR_BUTTON_CLASS,
  condOpKey,
} from "./shared";

export function IterateNodeFields({
  node,
  onPatch,
}: {
  node: IterateNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  const patchCondition = (
    next: Partial<NonNullable<IterateNode["breakCondition"]>>,
  ) => {
    onPatch({
      breakCondition: {
        ...(node.breakCondition ?? { source: "", operator: "eq" }),
        ...next,
      },
    });
  };
  const breakCond = node.breakCondition ?? {
    source: "",
    operator: "eq" as ConditionOperatorKind,
  };
  const [sourceLarge, setSourceLarge] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const loopMode = node.loopMode ?? "array";
  return (
    <>
      <p className="col-span-full mt-1 text-xs font-medium text-muted-foreground">
        {t("chat:orchestration.editor.iterateSectionLoop")}
      </p>
      <Field
        label={t("chat:orchestration.editor.iterateMode")}
        hint={t("chat:orchestration.editor.iterateModeHint")}
        className="col-span-full"
      >
        <Select
          value={loopMode}
          onValueChange={(value) =>
            onPatch({
              loopMode:
                value === "count" || value === "while" ? value : "array",
            })
          }
        >
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            <SelectItem value="array">
              {t("chat:orchestration.editor.iterateModeArray")}
            </SelectItem>
            <SelectItem value="count">
              {t("chat:orchestration.editor.iterateModeCount")}
            </SelectItem>
            <SelectItem value="while">
              {t("chat:orchestration.editor.iterateModeWhile")}
            </SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {loopMode === "count" ? (
        <Field
          label={t("chat:orchestration.editor.iterateCount")}
          hint={t("chat:orchestration.editor.iterateCountHint")}
          className="col-span-full"
        >
          <Input
            className="h-8"
            placeholder="{{input.times}}"
            value={node.countSource ?? ""}
            onChange={(e) => onPatch({ countSource: e.target.value })}
          />
        </Field>
      ) : loopMode === "while" ? (
        <Field
          label={t("chat:orchestration.editor.iterateBreak")}
          hint={t("chat:orchestration.editor.iterateBreakHint")}
          className="col-span-full"
        >
          <div className="flex items-center gap-1.5">
            <Input
              className="h-8 min-w-0 flex-1 font-mono text-xs"
              placeholder="{{nodes.loop.output}}"
              aria-label={t("chat:orchestration.editor.iterateBreakSource")}
              value={breakCond.source}
              onChange={(e) => patchCondition({ source: e.target.value })}
            />
            <Select
              value={breakCond.operator}
              onValueChange={(value) =>
                patchCondition({
                  operator: (CONDITION_OPERATORS as string[]).includes(value)
                    ? (value as ConditionOperatorKind)
                    : "eq",
                })
              }
            >
              <SelectTrigger className="h-8 w-[7.5rem] shrink-0 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="rounded-lg border border-border/50 shadow-lg">
                {CONDITION_OPERATORS.map((op) => (
                  <SelectItem key={op} value={op} className="text-xs">
                    {t(condOpKey(op))}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {CONDITION_NEED_VALUE.has(breakCond.operator) && (
              <Input
                className="h-8 w-28 shrink-0 font-mono text-xs"
                aria-label={t("chat:orchestration.editor.iterateBreakValue")}
                value={breakCond.value ?? ""}
                onChange={(e) => patchCondition({ value: e.target.value })}
              />
            )}
          </div>
        </Field>
      ) : (
        <Field
          label={t("chat:orchestration.editor.iterateItems")}
          hint={t("chat:orchestration.editor.iterateItemsHint")}
          className="col-span-full"
        >
          <div className="flex justify-end">
            <Button
              variant="outline"
              size="sm"
              className={TOOLBAR_BUTTON_CLASS}
              onClick={() => setSourceLarge(true)}
            >
              <Maximize2 className="h-3.5 w-3.5" />
              {t("chat:orchestration.editor.enlarge")}
            </Button>
          </div>
          <HighlightTextarea
            value={node.itemsSource}
            onChange={(next) => onPatch({ itemsSource: next })}
            language="prompt"
            height={72}
          />
        </Field>
      )}

      <p className="col-span-full mt-1 text-xs font-medium text-muted-foreground">
        {t("chat:orchestration.editor.iterateSectionSubflow")}
      </p>
      <Field
        label={t("chat:orchestration.editor.subflowGraph")}
        className="col-span-full"
      >
        <SubflowGraphSelect
          graphId={node.graphId}
          onSelect={(graphId) => onPatch({ graphId })}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.iterateVariable")}
        hint={t("chat:orchestration.editor.iterateVariableHint")}
      >
        <Input
          className="h-8 font-mono text-xs"
          placeholder="item"
          value={node.itemVariable}
          onChange={(e) => onPatch({ itemVariable: e.target.value })}
        />
      </Field>

      <p className="col-span-full mt-1 text-xs font-medium text-muted-foreground">
        {t("chat:orchestration.editor.iterateSectionCarry")}
      </p>
      <Field
        label={t("chat:orchestration.editor.iterateCarryVariable")}
        hint={t("chat:orchestration.editor.iterateCarryVariableHint")}
      >
        <Input
          className="h-8 font-mono text-xs"
          placeholder="lastOutput"
          value={node.carryVariable ?? ""}
          onChange={(e) => onPatch({ carryVariable: e.target.value })}
        />
      </Field>
      <Field label={t("chat:orchestration.editor.iterateCarryInitial")}>
        <Input
          className="h-8"
          value={node.carryInitial ?? ""}
          onChange={(e) => onPatch({ carryInitial: e.target.value })}
        />
      </Field>

      <div className="col-span-full">
        <button
          type="button"
          aria-expanded={advancedOpen}
          className="flex w-full items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          onClick={() => setAdvancedOpen((open) => !open)}
        >
          {advancedOpen ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          {t("chat:orchestration.editor.iterateSectionAdvanced")}
        </button>
        {advancedOpen && (
          <div className="mt-2 grid grid-cols-1 gap-x-3 gap-y-2 @[400px]:grid-cols-2">
            <Field
              label={t("chat:orchestration.editor.iterateMaxItems")}
              hint={t("chat:orchestration.editor.iterateMaxItemsHint")}
            >
              <Input
                className="h-8"
                type="number"
                min={1}
                max={1000}
                step={1}
                value={node.maxItems}
                onChange={(e) => {
                  const value = Number(e.target.value);
                  if (Number.isInteger(value) && value >= 1 && value <= 1000) {
                    onPatch({ maxItems: value });
                  }
                }}
              />
            </Field>
            <Field
              label={t("chat:orchestration.editor.iterateConcurrency")}
              hint={t("chat:orchestration.editor.iterateConcurrencyHint")}
            >
              <Input
                className="h-8"
                type="number"
                min={1}
                max={5}
                step={1}
                value={node.concurrency ?? 1}
                onChange={(e) => {
                  const value = Number(e.target.value);
                  if (Number.isInteger(value) && value >= 1 && value <= 5) {
                    onPatch({ concurrency: value });
                  }
                }}
              />
            </Field>
            <Field label={t("chat:orchestration.editor.iterateOnError")}>
              <Select
                value={node.onItemError ?? "abort"}
                onValueChange={(value) =>
                  onPatch({
                    onItemError: value === "continue" ? "continue" : "abort",
                  })
                }
              >
                <SelectTrigger className="h-8 w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-lg border border-border/50 shadow-lg">
                  <SelectItem value="abort">
                    {t("chat:orchestration.editor.iterateOnErrorAbort")}
                  </SelectItem>
                  <SelectItem value="continue">
                    {t("chat:orchestration.editor.iterateOnErrorContinue")}
                  </SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </div>
        )}
      </div>

      <div className="col-span-full rounded-lg bg-muted/40 p-2">
        <p className="text-xs font-medium text-muted-foreground">
          {t("chat:orchestration.editor.iterateOutputTitle")}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {t("chat:orchestration.editor.iterateOutputHint")}
        </p>
      </div>

      <LargeEditorDialog
        open={sourceLarge}
        onOpenChange={setSourceLarge}
        title={t("chat:orchestration.editor.iterateItems")}
        value={node.itemsSource}
        onChange={(next) => onPatch({ itemsSource: next })}
        language="prompt"
      />
    </>
  );
}

/** 资料库检索节点字段区：关键词（空格分词 AND）+ 命中段数上限 */
