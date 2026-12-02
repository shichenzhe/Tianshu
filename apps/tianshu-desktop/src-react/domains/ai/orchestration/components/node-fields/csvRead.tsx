/** CsvReadNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useTranslation } from "react-i18next";
import { type CsvReadNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import { Field } from "./shared";

export function CsvReadNodeFields({
  node,
  onPatch,
}: {
  node: CsvReadNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.csvPath")}
        hint={t("chat:orchestration.editor.csvReadHint")}
        className="col-span-full"
      >
        <Input
          className="h-8 font-mono text-xs"
          placeholder="data/订单.csv"
          value={node.path}
          onChange={(e) => onPatch({ path: e.target.value })}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.csvDelimiter")}
        hint={t("chat:orchestration.editor.csvDelimiterHint")}
      >
        <Select
          value={node.delimiter}
          onValueChange={(value) =>
            onPatch({
              delimiter:
                value === "semicolon" || value === "tab" ? value : "comma",
            })
          }
        >
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            <SelectItem value="comma">
              {t("chat:orchestration.editor.csvDelimiterComma")}
            </SelectItem>
            <SelectItem value="semicolon">
              {t("chat:orchestration.editor.csvDelimiterSemicolon")}
            </SelectItem>
            <SelectItem value="tab">
              {t("chat:orchestration.editor.csvDelimiterTab")}
            </SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field
        label={t("chat:orchestration.editor.csvMaxRows")}
        hint={t("chat:orchestration.editor.csvMaxRowsHint")}
      >
        <Input
          className="h-8"
          type="number"
          min={1}
          max={100000}
          step={100}
          value={node.maxRows}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isInteger(value) && value >= 1 && value <= 100000) {
              onPatch({ maxRows: value });
            }
          }}
        />
      </Field>
    </>
  );
}

/** CSV 写入字段区：路径 + 行数据（JSON 数组，{{}} 占位，excelWrite 同款） */
