/** LlmNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Loader2, Maximize2, Sparkles } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { type LlmNode } from "../../api/graph.schema";
import { GraphApi } from "../../api/orchestration.api";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import LargeEditorDialog from "../LargeEditorDialog";
import {
  Field,
  ModelSelect,
  PromptPolishDialog,
  StringListInput,
  TOOLBAR_BUTTON_CLASS,
} from "./shared";

export function LlmNodeFields({
  node,
  onPatch,
}: {
  node: LlmNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  const toolsEnabled = node.tools !== false;
  const whitelist = Array.isArray(node.tools) ? node.tools : [];
  // 工具白名单候选（与图运行注入面同源；查询未就绪/失败 → null，白名单
  // 区回落自由文本 StringListInput——离线与通道异常零功能损失）
  const { data: candidates } = useQuery({
    queryKey: ["orchestration", "toolCandidates"],
    queryFn: () => GraphApi.toolCandidates(),
  });
  /** 展示序：白名单既有项在前（含候选外存量名——保存过的配置不丢），
   * 其后候选中未勾选项 */
  const rows: Array<{ name: string; description: string }> = candidates
    ? [
        ...whitelist.map((name) => ({
          name,
          description:
            candidates.find((c) => c.name === name)?.description ?? "",
        })),
        ...candidates
          .filter((c) => !whitelist.includes(c.name))
          .map((c) => ({ name: c.name, description: c.description })),
      ]
    : [];
  const [promptLarge, setPromptLarge] = useState(false);
  const [polishOpen, setPolishOpen] = useState(false);
  const [polishedText, setPolishedText] = useState("");
  const [polishing, setPolishing] = useState(false);

  /** AI 润色：用当前节点所选模型改写，预览对照后采用（{{}} 占位由后端
   * 指令约束保留）；未选模型/空提示词就地提示 */
  async function handlePolish() {
    if (node.modelId <= 0) {
      toast.info(t("chat:orchestration.editor.polishNoModel"));
      return;
    }
    if (node.prompt.trim() === "") {
      toast.info(t("chat:orchestration.editor.polishEmpty"));
      return;
    }
    setPolishing(true);
    try {
      const text = await GraphApi.polishPrompt(node.modelId, node.prompt);
      setPolishedText(text);
      setPolishOpen(true);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      toast.error(t("chat:orchestration.editor.polishFailed", { message }));
    } finally {
      setPolishing(false);
    }
  }

  function patchTemperature(raw: string) {
    const trimmed = raw.trim();
    if (trimmed === "") {
      onPatch({ temperature: undefined });
      return;
    }
    const value = Number(trimmed);
    if (!Number.isNaN(value)) {
      onPatch({ temperature: value });
    }
  }

  function patchMaxSteps(raw: string) {
    const trimmed = raw.trim();
    if (trimmed === "") {
      onPatch({ maxSteps: undefined });
      return;
    }
    const value = Number(trimmed);
    if (Number.isInteger(value)) {
      onPatch({ maxSteps: value });
    }
  }

  /** 输出 token 预算（GLM 等 thinking 模型的思考计入预算——SDK 缺省
   * ChatAnthropic 4096 易被吃满致正文空串；空串清除回落 SDK 缺省） */
  function patchMaxTokens(raw: string) {
    const trimmed = raw.trim();
    if (trimmed === "") {
      onPatch({ maxTokens: undefined });
      return;
    }
    const value = Number(trimmed);
    if (Number.isInteger(value) && value >= 1) {
      onPatch({ maxTokens: value });
    }
  }

  return (
    <>
      <Field label={t("chat:orchestration.editor.model")}>
        <ModelSelect
          modelId={node.modelId}
          onSelect={(modelId) => onPatch({ modelId })}
        />
      </Field>
      {/* 输出模式：分支模式为存量图兼容（新路由入口见 condition/intent
          节点），仅暴露文本；branch 值的存量节点仍正常执行与编辑 */}
      <Field label={t("chat:orchestration.editor.outputMode")}>
        <Select
          value={node.outputMode}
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
      <Field
        label={t("chat:orchestration.editor.prompt")}
        hint={t("chat:orchestration.editor.promptHint")}
        className="col-span-full"
      >
        <div className="flex justify-end gap-1">
          <Button
            variant="outline"
            size="sm"
            className={TOOLBAR_BUTTON_CLASS}
            disabled={polishing}
            onClick={() => void handlePolish()}
          >
            {polishing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            {t("chat:orchestration.editor.polishButton")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className={TOOLBAR_BUTTON_CLASS}
            onClick={() => setPromptLarge(true)}
          >
            <Maximize2 className="h-3.5 w-3.5" />
            {t("chat:orchestration.editor.enlarge")}
          </Button>
        </div>
        <HighlightTextarea
          value={node.prompt}
          onChange={(next) => onPatch({ prompt: next })}
          language="prompt"
          height={72}
        />
      </Field>
      <LargeEditorDialog
        open={promptLarge}
        onOpenChange={setPromptLarge}
        title={t("chat:orchestration.editor.prompt")}
        value={node.prompt}
        onChange={(next) => onPatch({ prompt: next })}
        language="prompt"
      />
      <PromptPolishDialog
        open={polishOpen}
        onOpenChange={setPolishOpen}
        original={node.prompt}
        polished={polishedText}
        onApply={(text) => onPatch({ prompt: text })}
      />
      <Field
        label={t("chat:orchestration.editor.systemPrompt")}
        className="col-span-full"
      >
        <Textarea
          className="min-h-[72px] rounded-lg border-border/50 text-sm"
          value={node.systemPrompt ?? ""}
          onChange={(e) =>
            onPatch({
              systemPrompt: e.target.value === "" ? undefined : e.target.value,
            })
          }
        />
      </Field>
      <Field label={t("chat:orchestration.editor.temperature")}>
        <Input
          className="h-8"
          type="number"
          min={0}
          max={2}
          step={0.1}
          value={node.temperature ?? ""}
          onChange={(e) => patchTemperature(e.target.value)}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.maxTokens")}
        hint={t("chat:orchestration.editor.maxTokensHint")}
      >
        <Input
          className="h-8"
          type="number"
          min={1}
          step={1}
          value={node.maxTokens ?? ""}
          onChange={(e) => patchMaxTokens(e.target.value)}
        />
      </Field>
      <div className="flex flex-col gap-1">
        <Label className="text-xs">
          {t("chat:orchestration.editor.tools")}
        </Label>
        <div className="flex h-8 items-center gap-2">
          <Switch
            checked={toolsEnabled}
            onCheckedChange={(on) => onPatch({ tools: on ? true : false })}
          />
          <span className="text-xs text-muted-foreground">
            {t("chat:orchestration.editor.toolsHint")}
          </span>
        </div>
      </div>
      {toolsEnabled && (
        <Field
          label={t("chat:orchestration.editor.whitelist")}
          hint={t("chat:orchestration.editor.whitelistHint")}
          className="col-span-full"
        >
          {candidates && rows.length > 0 ? (
            <div className="flex max-h-44 flex-col gap-1 overflow-y-auto rounded-md border border-border/50 p-2">
              {rows.map((row) => (
                <div
                  key={row.name}
                  className="flex items-start gap-2 rounded px-1 py-0.5 hover:bg-primary-subtle"
                >
                  <Checkbox
                    className="mt-0.5"
                    aria-label={row.name}
                    checked={whitelist.includes(row.name)}
                    onCheckedChange={(checked) => {
                      const next = checked
                        ? [...whitelist, row.name]
                        : whitelist.filter((n) => n !== row.name);
                      onPatch({ tools: next.length > 0 ? next : true });
                    }}
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="font-mono text-xs text-foreground">
                      {row.name}
                    </span>
                    {row.description !== "" && (
                      <span className="truncate text-xs text-muted-foreground">
                        {row.description}
                      </span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <StringListInput
              values={whitelist}
              placeholder={t("chat:orchestration.editor.whitelistPlaceholder")}
              onChange={(next) =>
                onPatch({ tools: next.length > 0 ? next : true })
              }
            />
          )}
        </Field>
      )}
      {toolsEnabled && (
        <Field label={t("chat:orchestration.editor.maxSteps")}>
          <Input
            className="h-8"
            type="number"
            min={1}
            max={50}
            step={1}
            value={node.maxSteps ?? ""}
            onChange={(e) => patchMaxSteps(e.target.value)}
          />
        </Field>
      )}
      {node.outputMode === "branch" && (
        <Field
          label={t("chat:orchestration.editor.branchOptions")}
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
      {/* 异常处理（对照 Coze）：超时/重试/异常处理方式 */}
      <Field
        label={t("chat:orchestration.editor.llmTimeoutSec")}
        hint={t("chat:orchestration.editor.llmTimeoutHint")}
      >
        <Input
          className="h-8"
          type="number"
          min={1}
          max={3600}
          step={1}
          value={Math.round((node.timeoutMs ?? 180_000) / 1000)}
          onChange={(e) => {
            const trimmed = e.target.value.trim();
            if (trimmed === "") {
              onPatch({ timeoutMs: 180_000 });
              return;
            }
            const sec = Number(trimmed);
            if (Number.isFinite(sec) && sec > 0) {
              onPatch({ timeoutMs: Math.round(sec * 1000) });
            }
          }}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.llmRetries")}
        hint={t("chat:orchestration.editor.llmRetriesHint")}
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
      <Field label={t("chat:orchestration.editor.onError")}>
        <Select
          value={node.onError ?? "abort"}
          onValueChange={(value) =>
            onPatch({
              onError: value === "defaultValue" ? "defaultValue" : "abort",
            })
          }
        >
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            <SelectItem value="abort">
              {t("chat:orchestration.editor.onErrorAbort")}
            </SelectItem>
            <SelectItem value="defaultValue">
              {t("chat:orchestration.editor.onErrorDefault")}
            </SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {node.onError === "defaultValue" && (
        <Field
          label={t("chat:orchestration.editor.errorOutput")}
          hint={t("chat:orchestration.editor.errorOutputHint")}
          className="col-span-full"
        >
          <Textarea
            className="min-h-[72px] rounded-lg border-border/50 text-sm"
            value={node.errorOutput ?? ""}
            onChange={(e) =>
              onPatch({
                errorOutput: e.target.value === "" ? undefined : e.target.value,
              })
            }
          />
        </Field>
      )}
    </>
  );
}

/** 代码节点字段区：语言/脚本/超时（秒呈现，存毫秒；上限 24h 可调；
 * Task 3 起属性面板复用） */
