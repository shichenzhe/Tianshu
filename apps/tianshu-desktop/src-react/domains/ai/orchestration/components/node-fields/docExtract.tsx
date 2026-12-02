/** DocExtractNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Input } from "@/components/ui/input";
import { useTranslation } from "react-i18next";
import { type DocExtractNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import { Field } from "./shared";

export function DocExtractNodeFields({
  node,
  onPatch,
}: {
  node: DocExtractNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.docExtractPath")}
        hint={t("chat:orchestration.editor.docExtractHint")}
        className="col-span-full"
      >
        <Input
          className="h-8 font-mono text-xs"
          placeholder="docs/report.pdf"
          value={node.path}
          onChange={(e) => onPatch({ path: e.target.value })}
        />
      </Field>
      <Field label={t("chat:orchestration.editor.docExtractMaxChars")}>
        <Input
          className="h-8"
          type="number"
          min={1000}
          max={512000}
          step={1000}
          value={node.maxChars}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isInteger(value) && value >= 1000 && value <= 512000) {
              onPatch({ maxChars: value });
            }
          }}
        />
      </Field>
    </>
  );
}

/** ComfyUI 服务商选择（过滤 type=comfyui；空集引导去设置页添加）。
 * props 收 ImageGenNode 宽类型（编辑期 providerId 尚未选定，optional
 * 字段直读） */
