/** ExcelWriteNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Input } from "@/components/ui/input";
import { useTranslation } from "react-i18next";
import { type ExcelWriteNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import { Field } from "./shared";

export function ExcelWriteNodeFields({
  node,
  onPatch,
}: {
  node: ExcelWriteNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.excelPath")}
        hint={t("chat:orchestration.editor.excelWriteHint")}
        className="col-span-full"
      >
        <Input
          className="h-8 font-mono text-xs"
          placeholder="out/报表-{{date}}.xlsx"
          value={node.path}
          onChange={(e) => onPatch({ path: e.target.value })}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.excelSheet")}
        className="col-span-full"
      >
        <Input
          className="h-8 text-xs"
          value={node.sheet}
          onChange={(e) => onPatch({ sheet: e.target.value })}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.excelRows")}
        className="col-span-full"
      >
        <HighlightTextarea
          value={node.rowsSource}
          onChange={(next) => onPatch({ rowsSource: next })}
          language="prompt"
          height={96}
        />
      </Field>
    </>
  );
}

/** CSV 读取字段区：路径（限工作空间）+ 分隔符 + 行数上限（熔断） */
