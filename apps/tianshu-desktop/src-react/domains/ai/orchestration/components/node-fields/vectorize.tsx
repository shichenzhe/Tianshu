/** VectorizeNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Input } from "@/components/ui/input";
import { useTranslation } from "react-i18next";
import { type VectorizeNode } from "../../api/graph.schema";
import {
  timeoutSecToMs,
  type GraphNodePatch,
} from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import { Field, ModelSelect } from "./shared";

export function VectorizeNodeFields({
  node,
  onPatch,
}: {
  node: VectorizeNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field label={t("chat:orchestration.editor.vectorCollection")}>
        <Input
          className="h-8 text-xs"
          placeholder="knowledge"
          value={node.collection}
          onChange={(e) => onPatch({ collection: e.target.value })}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.vectorSourceName")}
        hint={t("chat:orchestration.editor.vectorHint")}
      >
        <Input
          className="h-8 text-xs"
          placeholder="{{input.file}} 或手册-A"
          value={node.sourceName}
          onChange={(e) => onPatch({ sourceName: e.target.value })}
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
        label={t("chat:orchestration.editor.vectorText")}
        hint={t("chat:orchestration.editor.vectorTextHint")}
        className="col-span-full"
      >
        <HighlightTextarea
          value={node.text}
          onChange={(next) => onPatch({ text: next })}
          language="prompt"
          height={72}
        />
      </Field>
      <Field label={t("chat:orchestration.editor.vectorChunkSize")}>
        <Input
          className="h-8"
          type="number"
          min={100}
          max={4000}
          step={50}
          value={node.chunkSize}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isInteger(value) && value >= 100 && value <= 4000) {
              onPatch({ chunkSize: value });
            }
          }}
        />
      </Field>
      <Field label={t("chat:orchestration.editor.vectorChunkOverlap")}>
        <Input
          className="h-8"
          type="number"
          min={0}
          max={500}
          step={10}
          value={node.chunkOverlap}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isInteger(value) && value >= 0 && value <= 500) {
              onPatch({ chunkOverlap: value });
            }
          }}
        />
      </Field>
    </>
  );
}

/** 语义检索节点字段区：集合（空=全部）+ 检索词 + 模型 + 超时 + topK */
