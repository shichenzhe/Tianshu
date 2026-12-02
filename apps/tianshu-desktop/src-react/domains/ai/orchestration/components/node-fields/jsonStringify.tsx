/** JsonStringifyNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { useTranslation } from "react-i18next";
import { type JsonStringifyNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import { Field } from "./shared";

export function JsonStringifyNodeFields({
  node,
  onPatch,
}: {
  node: JsonStringifyNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.jsonSource")}
        hint={t("chat:orchestration.editor.jsonStringifyHint")}
        className="col-span-full"
      >
        <HighlightTextarea
          value={node.source}
          onChange={(next) => onPatch({ source: next })}
          language="prompt"
          height={72}
        />
      </Field>
    </>
  );
}

/** 意图识别节点字段区（Coze Intent 式）：模型 + 识别内容 + 意图清单
 * （名称=分支输出通道，描述辅助模型分类）+ 兜底意图（从清单选） */
