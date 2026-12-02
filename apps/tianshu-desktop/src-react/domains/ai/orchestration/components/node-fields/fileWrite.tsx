/** FileWriteNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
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
import { type FileWriteNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import { Field } from "./shared";

export function FileWriteNodeFields({
  node,
  onPatch,
}: {
  node: FileWriteNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.fileWritePath")}
        hint={t("chat:orchestration.editor.fileWriteHint")}
        className="col-span-full"
      >
        <Input
          className="h-8 font-mono text-xs"
          placeholder="docs/日报-{{date}}.md"
          value={node.path}
          onChange={(e) => onPatch({ path: e.target.value })}
        />
      </Field>
      <Field label={t("chat:orchestration.editor.fileWriteMode")}>
        <Select
          value={node.mode}
          onValueChange={(value) =>
            onPatch({ mode: value === "overwrite" ? "overwrite" : "append" })
          }
        >
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            <SelectItem value="append">
              {t("chat:orchestration.editor.fileWriteAppend")}
            </SelectItem>
            <SelectItem value="overwrite">
              {t("chat:orchestration.editor.fileWriteOverwrite")}
            </SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field
        label={t("chat:orchestration.editor.fileWriteContent")}
        className="col-span-full"
      >
        <HighlightTextarea
          value={node.content}
          onChange={(next) => onPatch({ content: next })}
          language="prompt"
          height={96}
        />
      </Field>
    </>
  );
}

/** 文档提取节点字段区：路径 + 截断上限 */
