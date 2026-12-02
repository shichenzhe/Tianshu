/** JsonParseNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useTranslation } from "react-i18next";
import { type JsonParseNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import { Field } from "./shared";

export function JsonParseNodeFields({
  node,
  onPatch,
}: {
  node: JsonParseNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.jsonSource")}
        hint={t("chat:orchestration.editor.jsonParseHint")}
        className="col-span-full"
      >
        <HighlightTextarea
          value={node.source}
          onChange={(next) => onPatch({ source: next })}
          language="prompt"
          height={72}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.jsonPath")}
        hint={t("chat:orchestration.editor.jsonPathHint")}
      >
        <Input
          className="h-8 font-mono text-xs"
          placeholder="data.items[0].name"
          value={node.path ?? ""}
          onChange={(e) =>
            onPatch({
              path: e.target.value === "" ? undefined : e.target.value,
            })
          }
        />
      </Field>
      <Field label={t("chat:orchestration.editor.jsonArrayLines")}>
        <div className="flex h-8 items-center gap-2">
          <Switch
            checked={node.arrayLines}
            onCheckedChange={(on) => onPatch({ arrayLines: on })}
          />
          <span className="text-xs text-muted-foreground">
            {t("chat:orchestration.editor.jsonArrayLinesHint")}
          </span>
        </div>
      </Field>
    </>
  );
}

/** JSON 序列化节点字段区：来源表达式（合法 JSON 规范化/文本转义字面量） */
