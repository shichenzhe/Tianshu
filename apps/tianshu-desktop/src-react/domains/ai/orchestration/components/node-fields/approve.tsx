/** ApproveNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Textarea } from "@/components/ui/textarea";
import { useTranslation } from "react-i18next";
import { type ApproveNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import { Field } from "./shared";

export function ApproveNodeFields({
  node,
  onPatch,
}: {
  node: ApproveNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <Field
      label={t("chat:orchestration.editor.approveSummary")}
      hint={t("chat:orchestration.editor.approveSummaryHint")}
    >
      <Textarea
        className="min-h-16"
        value={node.summary}
        onChange={(e) => onPatch({ summary: e.target.value })}
      />
    </Field>
  );
}

/** 开始节点字段区：变量列表 + 变量类型编辑（切片 D——名称+类型+可选
 * 配置；回写 inputSchema 由编辑器层 patchNode 分流收口，节点与图同一
 * 提交同步）；字段初始值从 inputSchema 键兜底（JSON 手改/AI 生成的图
 * node.variables 为空时保持一致回显） */
