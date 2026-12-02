/** VectorSearchNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Input } from "@/components/ui/input";
import { useTranslation } from "react-i18next";
import { type VectorSearchNode } from "../../api/graph.schema";
import {
  timeoutSecToMs,
  type GraphNodePatch,
} from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import { Field, ModelSelect } from "./shared";

export function VectorSearchNodeFields({
  node,
  onPatch,
}: {
  node: VectorSearchNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.vectorCollection")}
        hint={t("chat:orchestration.editor.vectorSearchHint")}
      >
        <Input
          className="h-8 text-xs"
          placeholder={t("chat:orchestration.editor.vectorAllCollections")}
          value={node.collection}
          onChange={(e) => onPatch({ collection: e.target.value })}
        />
      </Field>
      <Field label={t("chat:orchestration.editor.vectorTopK")}>
        <Input
          className="h-8"
          type="number"
          min={1}
          max={20}
          step={1}
          value={node.topK}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isInteger(value) && value >= 1 && value <= 20) {
              onPatch({ topK: value });
            }
          }}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.vectorModel")}
        hint={t("chat:orchestration.editor.vectorModelHint")}
        className="col-span-full"
      >
        <ModelSelect
          modelId={node.modelId}
          onSelect={(modelId) => onPatch({ modelId })}
          filterType="embedding"
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.timeoutSec")}
        hint={t("chat:orchestration.editor.vectorTimeoutHint")}
      >
        <Input
          className="h-8"
          type="number"
          min={1}
          max={600}
          step={1}
          value={Math.round((node.timeoutMs ?? 120_000) / 1000)}
          onChange={(e) =>
            onPatch({ timeoutMs: timeoutSecToMs(e.target.value, 120_000) })
          }
        />
      </Field>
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

/** 混合检索节点字段区：检索模式三态单选（semantic/keyword/hybrid）+
 * 集合（空=全部）+ topK（上限 50，同 schema）+ Embedding 模型
 * （keyword 模式不渲染——免模型门槛即「禁用」语义）+ 检索词 */
