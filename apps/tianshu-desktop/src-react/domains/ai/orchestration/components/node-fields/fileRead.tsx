/** FileReadNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Input } from "@/components/ui/input";
import { useTranslation } from "react-i18next";
import { type FileReadNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import { Field } from "./shared";

export function FileReadNodeFields({
  node,
  onPatch,
}: {
  node: FileReadNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.fileReadPath")}
        hint={t("chat:orchestration.editor.fileReadHint")}
        className="col-span-full"
      >
        <Input
          className="h-8 font-mono text-xs"
          placeholder="docs/report.md"
          value={node.path}
          onChange={(e) => onPatch({ path: e.target.value })}
        />
      </Field>
    </>
  );
}

/** 通知节点字段区：标题/正文（支持 {{}} 占位符），发系统桌面通知 */
