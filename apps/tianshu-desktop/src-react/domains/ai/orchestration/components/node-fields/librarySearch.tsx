/** LibrarySearchNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Input } from "@/components/ui/input";
import { useTranslation } from "react-i18next";
import { type LibrarySearchNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import { Field } from "./shared";

export function LibrarySearchNodeFields({
  node,
  onPatch,
}: {
  node: LibrarySearchNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.libraryQuery")}
        hint={t("chat:orchestration.editor.libraryQueryHint")}
        className="col-span-full"
      >
        <Input
          className="h-8"
          placeholder="{{input.topic}} 要点"
          value={node.keywords}
          onChange={(e) => onPatch({ keywords: e.target.value })}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.libraryMaxResults")}
        hint={t("chat:orchestration.editor.libraryMaxResultsHint")}
      >
        <Input
          className="h-8"
          type="number"
          min={1}
          max={20}
          step={1}
          value={node.maxResults}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isInteger(value) && value >= 1 && value <= 20) {
              onPatch({ maxResults: value });
            }
          }}
        />
      </Field>
    </>
  );
}

/** JSON 反序列化节点字段区：来源表达式 + 点路径提取 + 数组逐行展开 */
