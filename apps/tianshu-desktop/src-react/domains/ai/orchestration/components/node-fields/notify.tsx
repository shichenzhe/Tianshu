/** NotifyNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useTranslation } from "react-i18next";
import { type NotifyNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import { Field } from "./shared";

export function NotifyNodeFields({
  node,
  onPatch,
}: {
  node: NotifyNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.notifyTitle")}
        hint={t("chat:orchestration.editor.notifyHint")}
        className="col-span-full"
      >
        <Input
          className="h-8"
          placeholder="{{date}} 日报已生成"
          value={node.title}
          onChange={(e) => onPatch({ title: e.target.value })}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.notifyBody")}
        className="col-span-full"
      >
        <Textarea
          className="min-h-[64px] rounded-lg border-border/50 text-sm"
          placeholder="详见 {{nodes.report.output}}"
          value={node.body ?? ""}
          onChange={(e) =>
            onPatch({
              body: e.target.value === "" ? undefined : e.target.value,
            })
          }
        />
      </Field>
      <Field label={t("chat:orchestration.editor.webhookProvider")}>
        <Select
          value={node.webhookProvider ?? "none"}
          onValueChange={(value) =>
            onPatch({
              webhookProvider: value as NotifyNode["webhookProvider"],
            })
          }
        >
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            <SelectItem value="none">
              {t("chat:orchestration.editor.webhookNone")}
            </SelectItem>
            <SelectItem value="feishu">飞书</SelectItem>
            <SelectItem value="dingtalk">钉钉</SelectItem>
            <SelectItem value="wecom">企业微信</SelectItem>
            <SelectItem value="custom">
              {t("chat:orchestration.editor.webhookCustom")}
            </SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {(node.webhookProvider ?? "none") !== "none" && (
        <Field
          label={t("chat:orchestration.editor.webhookUrl")}
          hint={t("chat:orchestration.editor.webhookHint")}
          className="col-span-full"
        >
          <Input
            className="h-8 font-mono text-xs"
            placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
            value={node.webhookUrl}
            onChange={(e) => onPatch({ webhookUrl: e.target.value })}
          />
        </Field>
      )}
    </>
  );
}

/** 子工作流节点字段区：选图 + 变量映射（key=子图输入变量名） */
