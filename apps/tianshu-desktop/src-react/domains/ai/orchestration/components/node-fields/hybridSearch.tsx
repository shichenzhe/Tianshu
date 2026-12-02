/** HybridSearchNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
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
import { type HybridSearchNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import { Field, ModelSelect } from "./shared";

export function HybridSearchNodeFields({
  node,
  onPatch,
}: {
  node: HybridSearchNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.hybridSearchMode")}
        hint={t("chat:orchestration.editor.hybridSearchHint")}
      >
        <Select
          value={node.mode}
          onValueChange={(value) =>
            onPatch({ mode: value as HybridSearchNode["mode"] })
          }
        >
          <SelectTrigger className="h-8 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            <SelectItem value="semantic">
              {t("chat:orchestration.editor.hybridModeSemantic")}
            </SelectItem>
            <SelectItem value="keyword">
              {t("chat:orchestration.editor.hybridModeKeyword")}
            </SelectItem>
            <SelectItem value="hybrid">
              {t("chat:orchestration.editor.hybridModeHybrid")}
            </SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field label={t("chat:orchestration.editor.vectorCollection")}>
        <Input
          className="h-8 text-xs"
          placeholder={t("chat:orchestration.editor.vectorAllCollections")}
          value={node.collection ?? ""}
          onChange={(e) => onPatch({ collection: e.target.value })}
        />
      </Field>
      <Field label={t("chat:orchestration.editor.vectorTopK")}>
        <Input
          className="h-8"
          type="number"
          min={1}
          max={50}
          step={1}
          value={node.topK}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isInteger(value) && value >= 1 && value <= 50) {
              onPatch({ topK: value });
            }
          }}
        />
      </Field>
      {node.mode !== "keyword" && (
        <Field
          label={t("chat:orchestration.editor.vectorModel")}
          hint={t("chat:orchestration.editor.vectorModelHint")}
          className="col-span-full"
        >
          <ModelSelect
            modelId={node.modelId ?? 0}
            onSelect={(modelId) => onPatch({ modelId })}
            filterType="embedding"
          />
        </Field>
      )}
      <Field
        label={t("chat:orchestration.editor.vectorQuery")}
        className="col-span-full"
      >
        <HighlightTextarea
          value={node.searchQuery}
          onChange={(next) => onPatch({ searchQuery: next })}
          language="prompt"
          height={72}
        />
      </Field>
    </>
  );
}

/** 重排节点字段区：来源检索节点下拉（列图中其它 hybridSearch 节点——
 * 执行序由图边保证，故提示须经连线接至本节点上游）+ topN + reranker
 * 模型（filterType 过滤；schema 必填——未选渲染内联警告而非禁用）+
 * 查询词（{{}} 模板，同检索词先例） */
