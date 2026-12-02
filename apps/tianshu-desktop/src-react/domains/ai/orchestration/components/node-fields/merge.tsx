/** MergeNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { useTranslation } from "react-i18next";
import { type MergeNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import { Field } from "./shared";

export function MergeNodeFields({
  node,
  onPatch,
}: {
  node: MergeNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.mergeTemplate")}
        hint={t("chat:orchestration.editor.mergeHint")}
        className="col-span-full"
      >
        <HighlightTextarea
          value={node.template}
          onChange={(next) => onPatch({ template: next })}
          language="prompt"
          height={96}
        />
      </Field>
    </>
  );
}
