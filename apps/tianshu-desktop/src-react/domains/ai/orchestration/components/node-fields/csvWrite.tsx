/** CsvWriteNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Input } from "@/components/ui/input";
import { useTranslation } from "react-i18next";
import { type CsvWriteNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import { Field } from "./shared";

export function CsvWriteNodeFields({
  node,
  onPatch,
}: {
  node: CsvWriteNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.csvPath")}
        hint={t("chat:orchestration.editor.csvWriteHint")}
        className="col-span-full"
      >
        <Input
          className="h-8 font-mono text-xs"
          placeholder="out/报表-{{date}}.csv"
          value={node.path}
          onChange={(e) => onPatch({ path: e.target.value })}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.csvRows")}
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

/** 变量节点字段区：多变量赋值行（变量名 + 来源 + 顺序操作链），操作行
 * = 类型下拉 + 参数输入（replace/slice/default/append 带参） */
