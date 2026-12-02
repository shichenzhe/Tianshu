/** RerankNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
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
import { type GraphNode, type RerankNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import { Field, ModelSelect } from "./shared";

export function RerankNodeFields({
  node,
  onPatch,
  graphNodes = [],
}: {
  node: RerankNode;
  onPatch: (patch: GraphNodePatch) => void;
  /** 全图节点表（属性面板传入；来源下拉过滤 hybridSearch 且排除自身） */
  graphNodes?: GraphNode[];
}) {
  const { t } = useTranslation(["chat"]);
  const candidates = graphNodes.filter(
    (item) => item.kind === "hybridSearch" && item.id !== node.id,
  );
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.rerankSourceNode")}
        hint={t("chat:orchestration.editor.rerankHint")}
      >
        <Select
          value={node.sourceNodeId}
          onValueChange={(value) => onPatch({ sourceNodeId: value })}
        >
          <SelectTrigger className="h-8 w-full">
            <SelectValue
              placeholder={t("chat:orchestration.editor.rerankSourceNode")}
            />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            {candidates.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.name ? `${item.id}（${item.name}）` : item.id}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {candidates.length === 0 && (
          <p className="text-xs text-muted-foreground">
            {t("chat:orchestration.editor.rerankNoSource")}
          </p>
        )}
      </Field>
      <Field label={t("chat:orchestration.editor.rerankTopN")}>
        <Input
          className="h-8"
          type="number"
          min={1}
          max={50}
          step={1}
          value={node.topN}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isInteger(value) && value >= 1 && value <= 50) {
              onPatch({ topN: value });
            }
          }}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.rerankModel")}
        className="col-span-full"
      >
        <ModelSelect
          modelId={node.modelId ?? 0}
          onSelect={(modelId) => onPatch({ modelId })}
          filterType="reranker"
        />
        {!node.modelId && (
          <p className="text-xs text-destructive">
            {t("chat:orchestration.editor.rerankModelRequired")}
          </p>
        )}
      </Field>
      <Field
        label={t("chat:orchestration.editor.rerankQuery")}
        className="col-span-full"
      >
        <HighlightTextarea
          value={node.query}
          onChange={(next) => onPatch({ query: next })}
          language="prompt"
          height={72}
        />
      </Field>
    </>
  );
}

/** 数据库节点字段区：引擎下拉（SQLite 显路径 / C/S 四家显连接）+ SQL
 * 高亮框 + 参数化列表；端口随引擎切换默认值 */
