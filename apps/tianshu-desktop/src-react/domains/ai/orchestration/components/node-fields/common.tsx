/** 节点公共字段区（并行汇合与出错隔离设计 §7，批次 3）：出错策略与
 * 「等所有上游分支完成」——与节点类型无关的两个选项，由 GraphNodeEditor
 * 的 nodeFieldsOf 在专属字段之后统一追加（start / approve 不显示出错策略） */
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
import { useTranslation } from "react-i18next";
import type { GraphNode } from "../../api/graph.schema";
import type { GraphNodePatch } from "../../lib/graph-editor-model";
import { Field } from "./shared";

type ApplyPatch = (patch: GraphNodePatch) => void;

interface CommonFieldProps {
  node: GraphNode;
  onPatch: ApplyPatch;
}

/** 出错策略的两个选项：终止流程 / 输出默认值继续 */
function OnErrorOptions() {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <SelectItem value="abort">
        {t("chat:orchestration.editor.onErrorAbort")}
      </SelectItem>
      <SelectItem value="defaultValue">
        {t("chat:orchestration.editor.onErrorDefault")}
      </SelectItem>
    </>
  );
}

/** 下拉的返回值 → onError 取值（不认识的值一律按终止流程） */
function toOnError(value: string): GraphNode["onError"] {
  return value === "defaultValue" ? "defaultValue" : "abort";
}

/** 「出错时」下拉（缺省终止流程） */
function OnErrorSelect({ node, onPatch }: CommonFieldProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <Field label={t("chat:orchestration.editor.onError")}>
      <Select
        value={node.onError ?? "abort"}
        onValueChange={(value) => onPatch({ onError: toOnError(value) })}
      >
        <SelectTrigger className="h-8 w-full text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="rounded-lg border border-border/50 shadow-lg">
          <OnErrorOptions />
        </SelectContent>
      </Select>
    </Field>
  );
}

/** 默认值输入框（选了「使用默认值继续」才出现）：空串回写 undefined =
 *  清除，不留 errorOutput: "" */
function ErrorOutputField({ node, onPatch }: CommonFieldProps) {
  const { t } = useTranslation(["chat"]);
  return (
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
  );
}

/** 出错策略区块：「出错时」下拉；选了输出默认值继续，下面出默认值输入框 */
export function ErrorPolicyFields({ node, onPatch }: CommonFieldProps) {
  return (
    <>
      <OnErrorSelect node={node} onPatch={onPatch} />
      {node.onError === "defaultValue" && (
        <ErrorOutputField node={node} onPatch={onPatch} />
      )}
    </>
  );
}

/** 开关本体 + 它的 label（htmlFor 关联——读屏软件与测试都靠它拿到名字）；
 *  开着才留键（waitForAll: true），关掉删键——这个开关不写 `waitForAll: false`（JSON 模式与 AI 面板仍可能写入；引擎、画布、面板都按 `=== true` 判，`false` 与缺省同义） */
function WaitForAllToggle({ node, onPatch }: CommonFieldProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <div className="flex h-8 items-center gap-2">
      <Switch
        id="node-wait-for-all"
        checked={node.waitForAll === true}
        onCheckedChange={(on) => onPatch({ waitForAll: on || undefined })}
      />
      <Label htmlFor="node-wait-for-all" className="text-xs">
        {t("chat:orchestration.editor.waitForAll")}
      </Label>
    </div>
  );
}

/** 「等所有上游分支完成」开关 + 一句说明 */
export function WaitForAllField({ node, onPatch }: CommonFieldProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <div className="col-span-full flex flex-col gap-1">
      <WaitForAllToggle node={node} onPatch={onPatch} />
      <p className="text-xs text-muted-foreground">
        {t("chat:orchestration.editor.waitForAllHint")}
      </p>
    </div>
  );
}
