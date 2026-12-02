/** SubflowNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Switch } from "@/components/ui/switch";
import { useTranslation } from "react-i18next";
import { type SubflowNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import { Field, KeyValueInput, SubflowGraphSelect } from "./shared";

export function SubflowNodeFields({
  node,
  onPatch,
}: {
  node: SubflowNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.subflowGraph")}
        hint={t("chat:orchestration.editor.subflowHint")}
        className="col-span-full"
      >
        <SubflowGraphSelect
          graphId={node.graphId}
          onSelect={(graphId) => onPatch({ graphId })}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.subflowInputs")}
        hint={t("chat:orchestration.editor.subflowInputsHint")}
        className="col-span-full"
      >
        <KeyValueInput
          entries={node.inputs}
          onChange={(next) => onPatch({ inputs: next })}
          keyPlaceholder="topic"
          valuePlaceholder="{{input.topic}}"
        />
      </Field>
      <Field label={t("chat:orchestration.editor.subflowAsync")}>
        <div className="flex h-8 items-center gap-2">
          <Switch
            checked={node.async}
            onCheckedChange={(on) => onPatch({ async: on })}
          />
          <span className="text-xs text-muted-foreground">
            {t("chat:orchestration.editor.subflowAsyncHint")}
          </span>
        </div>
      </Field>
    </>
  );
}

/** 条件算子组（条件分支/循环终止条件共用）：文案 key condOp.<op>，
 * isEmpty/notEmpty 无需比较值 */
