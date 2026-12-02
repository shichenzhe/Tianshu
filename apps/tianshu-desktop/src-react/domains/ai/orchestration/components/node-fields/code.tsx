/** CodeNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Maximize2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { type CodeNode } from "../../api/graph.schema";
import { CODE_NODE_EXAMPLES } from "../../lib/code-node-examples";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import LargeEditorDialog from "../LargeEditorDialog";
import { Field, StringListInput, TOOLBAR_BUTTON_CLASS } from "./shared";

export function CodeNodeFields({
  node,
  onPatch,
}: {
  node: CodeNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  const [scriptLarge, setScriptLarge] = useState(false);

  function patchTimeoutSec(raw: string) {
    const trimmed = raw.trim();
    if (trimmed === "") {
      onPatch({ timeoutMs: 30_000 });
      return;
    }
    const sec = Number(trimmed);
    if (Number.isFinite(sec) && sec > 0) {
      onPatch({ timeoutMs: Math.round(sec * 1000) });
    }
  }

  return (
    <>
      <Field label={t("chat:orchestration.editor.language")}>
        <Select
          value={node.language}
          onValueChange={(value) =>
            onPatch({
              language:
                value === "nodejs" || value === "python" ? value : "bash",
            })
          }
        >
          <SelectTrigger className="h-8 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            <SelectItem value="bash">Bash</SelectItem>
            <SelectItem value="nodejs">Node.js</SelectItem>
            <SelectItem value="python">Python</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {/* Python 解释器命令名随发行版（Windows 多只有 python，mac/Linux
       * 常为 python3）——节点级可选，缺省 python */}
      {node.language === "python" && (
        <Field
          label={t("chat:orchestration.editor.pythonCommand")}
          hint={t("chat:orchestration.editor.pythonCommandHint")}
        >
          <Select
            value={node.pythonCommand ?? "python"}
            onValueChange={(value) =>
              onPatch({
                pythonCommand: value === "python3" ? "python3" : "python",
              })
            }
          >
            <SelectTrigger className="h-8 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="rounded-lg border border-border/50 shadow-lg">
              <SelectItem value="python">python</SelectItem>
              <SelectItem value="python3">python3</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      )}
      <Field
        label={t("chat:orchestration.editor.timeoutSec")}
        hint={t("chat:orchestration.editor.timeoutHint")}
      >
        <Input
          className="h-8"
          type="number"
          min={1}
          max={86400}
          step={1}
          value={Math.round((node.timeoutMs ?? 30_000) / 1000)}
          onChange={(e) => patchTimeoutSec(e.target.value)}
        />
      </Field>
      {/* 同 llm：分支模式存量兼容，新路由入口见 condition/intent 节点 */}
      <Field label={t("chat:orchestration.editor.outputMode")}>
        <Select
          value={node.outputMode ?? "text"}
          onValueChange={(value) =>
            onPatch({ outputMode: value === "branch" ? "branch" : "text" })
          }
        >
          <SelectTrigger className="h-8 w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            <SelectItem value="text">
              {t("chat:orchestration.editor.outputModeText")}
            </SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {node.outputMode === "branch" && (
        <Field
          label={t("chat:orchestration.editor.branchOptions")}
          hint={t("chat:orchestration.editor.codeBranchHint")}
          className="col-span-full"
        >
          <StringListInput
            values={node.branchOptions ?? []}
            placeholder={t("chat:orchestration.editor.branchPlaceholder")}
            onChange={(next) =>
              onPatch({
                branchOptions: next.length > 0 ? next : undefined,
              })
            }
          />
        </Field>
      )}
      <Field
        label={t("chat:orchestration.editor.script")}
        hint={t("chat:orchestration.editor.scriptHint")}
        className="col-span-full"
      >
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="outline"
            size="sm"
            className={TOOLBAR_BUTTON_CLASS}
            disabled={node.script.trim() !== ""}
            title={
              node.script.trim() !== ""
                ? t("chat:orchestration.editor.insertExampleBlocked")
                : undefined
            }
            onClick={() =>
              onPatch({ script: CODE_NODE_EXAMPLES[node.language] })
            }
          >
            {t("chat:orchestration.editor.insertExample")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className={TOOLBAR_BUTTON_CLASS}
            onClick={() => setScriptLarge(true)}
          >
            <Maximize2 className="h-3.5 w-3.5" />
            {t("chat:orchestration.editor.enlarge")}
          </Button>
        </div>
        <HighlightTextarea
          value={node.script}
          onChange={(next) => onPatch({ script: next })}
          language={node.language}
          height={160}
        />
      </Field>
      <LargeEditorDialog
        open={scriptLarge}
        onOpenChange={setScriptLarge}
        title={t("chat:orchestration.editor.script")}
        value={node.script}
        onChange={(next) => onPatch({ script: next })}
        language={node.language}
      />
      <Field
        label={t("chat:orchestration.editor.retriesLabel")}
        hint={t("chat:orchestration.editor.codeRetriesHint")}
      >
        <Input
          className="h-8"
          type="number"
          min={0}
          max={5}
          step={1}
          value={node.retries ?? 0}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isInteger(value) && value >= 0 && value <= 5) {
              onPatch({ retries: value });
            }
          }}
        />
      </Field>
    </>
  );
}

/** HTTP 节点字段区（参照 Coze HTTP 节点）：方法/URL/请求头/查询参数/
 * Body 类型与内容/超时；url/头值/参数值/body 均支持 {{}} 模板占位符 */
