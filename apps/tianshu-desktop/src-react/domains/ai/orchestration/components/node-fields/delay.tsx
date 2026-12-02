/** DelayNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Input } from "@/components/ui/input";
import { useTranslation } from "react-i18next";
import { type DelayNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import { Field } from "./shared";

export function DelayNodeFields({
  node,
  onPatch,
}: {
  node: DelayNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.delaySeconds")}
        hint={t("chat:orchestration.editor.delayHint")}
      >
        <Input
          className="h-8"
          type="number"
          min={1}
          max={600}
          step={1}
          value={node.seconds}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isInteger(value) && value >= 1 && value <= 600) {
              onPatch({ seconds: value });
            }
          }}
        />
      </Field>
    </>
  );
}

/** 审批挂起节点字段区（A1 批 Task 4）：挂起说明模板（{{}} 占位符，
 * 运行时渲染进 interrupt payload 供审批卡展示；true/false 决议分支由
 * 节点语义固定，无需配置） */
