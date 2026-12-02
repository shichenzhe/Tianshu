/** AggregateNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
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
import { AggregateOp, type AggregateNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import { Field } from "./shared";

export function AggregateNodeFields({
  node,
  onPatch,
}: {
  node: AggregateNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  const NEED_FIELD: Record<string, "required" | "optional"> = {
    sum: "required",
    avg: "required",
    min: "required",
    max: "required",
    groupByCount: "required",
    distinctCount: "optional",
  };

  function patchOp(index: number, next: Partial<AggregateOp>) {
    onPatch({
      ops: node.ops.map((op, i) =>
        i === index ? ({ ...op, ...next } as AggregateOp) : op,
      ),
    });
  }

  return (
    <>
      <Field
        label={t("chat:orchestration.editor.aggSource")}
        hint={t("chat:orchestration.editor.aggSourceHint")}
        className="col-span-full"
      >
        <HighlightTextarea
          value={node.source}
          onChange={(next) => onPatch({ source: next })}
          language="prompt"
          height={72}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.aggOps")}
        hint={t("chat:orchestration.editor.aggOpsHint")}
        className="col-span-full"
      >
        <div className="flex flex-col gap-1.5">
          {node.ops.map((op, index) => (
            <div key={index} className="flex items-center gap-1">
              <Select
                value={op.type}
                onValueChange={(value) =>
                  patchOp(index, { type: value as AggregateOp["type"] })
                }
              >
                <SelectTrigger className="h-7 w-[8.5rem] shrink-0 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-lg border border-border/50 shadow-lg">
                  {[
                    "count",
                    "sum",
                    "avg",
                    "min",
                    "max",
                    "distinctCount",
                    "groupByCount",
                  ].map((type) => (
                    <SelectItem key={type} value={type} className="text-xs">
                      {t(`chat:orchestration.editor.aggOp.${type}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {NEED_FIELD[op.type] && (
                <Input
                  className="h-7 min-w-0 flex-1 font-mono text-xs"
                  placeholder={
                    NEED_FIELD[op.type] === "required"
                      ? t("chat:orchestration.editor.aggField")
                      : t("chat:orchestration.editor.aggFieldOptional")
                  }
                  value={"field" in op ? (op.field ?? "") : ""}
                  onChange={(e) =>
                    patchOp(index, { field: e.target.value || undefined })
                  }
                />
              )}
              <button
                type="button"
                aria-label={t("chat:orchestration.editor.kvRemove")}
                className="shrink-0 text-muted-foreground hover:text-destructive"
                onClick={() =>
                  onPatch({ ops: node.ops.filter((_, i) => i !== index) })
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
            onClick={() => onPatch({ ops: [...node.ops, { type: "count" }] })}
          >
            {t("chat:orchestration.editor.aggOpAdd")}
          </Button>
        </div>
      </Field>
    </>
  );
}

/** 邮件字段区：SMTP 连接（host/port/SSL/账号）+ 发件内容（from/to/
 * subject/body，{{}} 占位） */
