/** ImageGenNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useTranslation } from "react-i18next";
import { type ImageGenNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import { ComfyProviderSelect, Field, ModelSelect } from "./shared";

export function ImageGenNodeFields({
  node,
  onPatch,
}: {
  node: ImageGenNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  const comfy = node.protocol === "comfyui";
  return (
    <>
      <Field label={t("chat:orchestration.editor.imageProtocol")}>
        <Select
          value={comfy ? "comfyui" : "openai"}
          onValueChange={(value) =>
            onPatch(
              value === "comfyui"
                ? {
                    protocol: "comfyui",
                    modelId: undefined,
                    providerId: undefined,
                    workflowJson: "",
                  }
                : {
                    protocol: "openai",
                    modelId: 0,
                    providerId: undefined,
                    workflowJson: undefined,
                  },
            )
          }
        >
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            <SelectItem value="openai">
              {t("chat:orchestration.editor.imageProtocolOpenai")}
            </SelectItem>
            <SelectItem value="comfyui">ComfyUI</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {comfy ? (
        <>
          <ComfyProviderSelect node={node} onPatch={onPatch} />
          <Field
            label={t("chat:orchestration.editor.comfyWorkflow")}
            hint={t("chat:orchestration.editor.comfyWorkflowHint")}
            className="col-span-full"
          >
            <HighlightTextarea
              value={node.workflowJson ?? ""}
              onChange={(next) => onPatch({ workflowJson: next })}
              language="prompt"
              height={200}
            />
          </Field>
          <Field label={t("chat:orchestration.editor.comfyRandomSeed")}>
            <Switch
              checked={node.randomizeSeed}
              onCheckedChange={(v) => onPatch({ randomizeSeed: v })}
            />
          </Field>
        </>
      ) : (
        <Field label={t("chat:orchestration.editor.model")}>
          <ModelSelect
            modelId={node.modelId ?? 0}
            onSelect={(modelId) => onPatch({ modelId })}
          />
        </Field>
      )}
      <Field label={t("chat:orchestration.editor.imageSize")}>
        <Select
          value={node.size}
          onValueChange={(value) => onPatch({ size: value })}
        >
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            {["1024x1024", "1024x1792", "1792x1024", "512x512"].map((size) => (
              <SelectItem key={size} value={size} className="font-mono text-xs">
                {size}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field
        label={t("chat:orchestration.editor.imagePrompt")}
        hint={t("chat:orchestration.editor.imagePromptHint")}
        className="col-span-full"
      >
        <HighlightTextarea
          value={node.prompt}
          onChange={(next) => onPatch({ prompt: next })}
          language="prompt"
          height={72}
        />
      </Field>
    </>
  );
}

/** 延时节点字段区：秒数 */
