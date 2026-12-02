/** ExcelReadNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Input } from "@/components/ui/input";
import { useTranslation } from "react-i18next";
import { type ExcelReadNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import { Field } from "./shared";

export function ExcelReadNodeFields({
  node,
  onPatch,
}: {
  node: ExcelReadNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.excelPath")}
        hint={t("chat:orchestration.editor.excelReadHint")}
        className="col-span-full"
      >
        <Input
          className="h-8 font-mono text-xs"
          placeholder="data/订单.xlsx"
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
          placeholder={t("chat:orchestration.editor.excelFirstSheet")}
          value={node.sheet}
          onChange={(e) =>
            onPatch({ sheet: e.target.value === "" ? "" : e.target.value })
          }
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.rowsLimitLabel")}
        hint={t("chat:orchestration.editor.excelMaxRowsHint")}
      >
        <Input
          className="h-8"
          type="number"
          min={1}
          max={100000}
          step={100}
          value={node.maxRows ?? 1000}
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

/** Excel 写入节点字段区：文件路径 + sheet 名 + 行数据（JSON 数组） */
