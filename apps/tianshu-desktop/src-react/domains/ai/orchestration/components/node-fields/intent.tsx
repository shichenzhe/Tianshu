/** IntentNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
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
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { type IntentNode } from "../../api/graph.schema";
import {
  timeoutSecToMs,
  type GraphNodePatch,
} from "../../lib/graph-editor-model";
import { Field, ModelSelect } from "./shared";

export function IntentNodeFields({
  node,
  onPatch,
}: {
  node: IntentNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);

  function patchIntent(
    index: number,
    part: Partial<IntentNode["intents"][number]>,
  ) {
    onPatch({
      intents: node.intents.map((intent, i) =>
        i === index ? { ...intent, ...part } : intent,
      ),
    });
  }

  return (
    <>
      <Field label={t("chat:orchestration.editor.model")}>
        <ModelSelect
          modelId={node.modelId}
          onSelect={(modelId) => onPatch({ modelId })}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.intentQuery")}
        hint={t("chat:orchestration.editor.intentQueryHint")}
        className="col-span-full"
      >
        <Input
          className="h-8"
          placeholder="{{input.query}}"
          value={node.querySource}
          onChange={(e) => onPatch({ querySource: e.target.value })}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.intentList")}
        hint={t("chat:orchestration.editor.intentListHint")}
        className="col-span-full"
      >
        <div className="flex flex-col gap-1.5">
          {node.intents.map((intent, index) => (
            <div key={index} className="flex items-center gap-1">
              {/* 同一字段里并排多个控件：显式名字让各框各念各的（Field 的
                  aria-labelledby 会盖掉占位符），键复用占位符的那把 */}
              <Input
                className="h-7 w-36 shrink-0 font-mono text-xs"
                aria-label={t("chat:orchestration.editor.intentName")}
                placeholder={t("chat:orchestration.editor.intentName")}
                value={intent.name}
                onChange={(e) => patchIntent(index, { name: e.target.value })}
              />
              <Input
                className="h-7 min-w-0 flex-1 text-xs"
                aria-label={t("chat:orchestration.editor.intentDesc")}
                placeholder={t("chat:orchestration.editor.intentDesc")}
                value={intent.description}
                onChange={(e) =>
                  patchIntent(index, { description: e.target.value })
                }
              />
              <button
                type="button"
                aria-label={t("chat:orchestration.editor.kvRemove")}
                className="shrink-0 text-muted-foreground hover:text-destructive"
                onClick={() =>
                  onPatch({
                    intents: node.intents.filter((_, i) => i !== index),
                  })
                }
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            className="h-7 w-fit gap-1 px-2 text-xs hover:border-primary/30 hover:bg-primary-subtle hover:text-primary"
            onClick={() =>
              onPatch({
                intents: [...node.intents, { name: "", description: "" }],
              })
            }
          >
            {t("chat:orchestration.editor.intentAdd")}
          </Button>
        </div>
      </Field>
      <Field
        label={t("chat:orchestration.editor.intentFallback")}
        hint={t("chat:orchestration.editor.intentFallbackHint")}
        className="col-span-full"
      >
        <Select
          value={node.fallback ?? "__none__"}
          onValueChange={(value) =>
            onPatch({ fallback: value === "__none__" ? undefined : value })
          }
        >
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            <SelectItem value="__none__">
              {t("chat:orchestration.editor.intentFallbackNone")}
            </SelectItem>
            {node.intents
              .filter((intent) => intent.name.trim() !== "")
              .map((intent) => (
                <SelectItem key={intent.name} value={intent.name}>
                  {intent.name}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </Field>
      <Field
        label={t("chat:orchestration.editor.timeoutSec")}
        hint={t("chat:orchestration.editor.intentTimeoutHint")}
      >
        <Input
          className="h-8"
          type="number"
          min={1}
          max={86400}
          step={1}
          value={Math.round((node.timeoutMs ?? 60_000) / 1000)}
          onChange={(e) =>
            onPatch({ timeoutMs: timeoutSecToMs(e.target.value, 60_000) })
          }
        />
      </Field>
    </>
  );
}

/** 条件分支节点字段区（Coze Choice 式）：分支列表（名称 + 条件行
 * 「来源/运算符/值」AND 组合）+ 兜底分支名。分支名即画布输出通道 */
