/** EmailNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useTranslation } from "react-i18next";
import { type EmailNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import { Field } from "./shared";

export function EmailNodeFields({
  node,
  onPatch,
}: {
  node: EmailNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.emailHost")}
        className="col-span-full"
      >
        <Input
          className="h-8 font-mono text-xs"
          placeholder="smtp.example.com"
          value={node.host}
          onChange={(e) => onPatch({ host: e.target.value })}
        />
      </Field>
      <Field label={t("chat:orchestration.editor.emailPort")}>
        <Input
          className="h-8"
          type="number"
          min={1}
          max={65535}
          value={node.port}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isInteger(value) && value >= 1 && value <= 65535) {
              onPatch({ port: value });
            }
          }}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.emailSecure")}
        hint={t("chat:orchestration.editor.emailSecureHint")}
      >
        <div className="flex h-8 items-center gap-2">
          <Switch
            checked={node.secure}
            onCheckedChange={(on) => onPatch({ secure: on })}
          />
          <span className="text-xs text-muted-foreground">
            {node.secure ? "SSL (465)" : "STARTTLS (587)"}
          </span>
        </div>
      </Field>
      <Field label={t("chat:orchestration.editor.emailUsername")}>
        <Input
          className="h-8"
          value={node.username}
          onChange={(e) => onPatch({ username: e.target.value })}
        />
      </Field>
      <Field label={t("chat:orchestration.editor.emailPassword")}>
        <Input
          className="h-8"
          type="password"
          placeholder="{{input.smtpPass}}"
          value={node.password}
          onChange={(e) => onPatch({ password: e.target.value })}
        />
      </Field>
      <Field label={t("chat:orchestration.editor.emailFrom")}>
        <Input
          className="h-8"
          placeholder="bot@example.com"
          value={node.from}
          onChange={(e) => onPatch({ from: e.target.value })}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.emailTo")}
        hint={t("chat:orchestration.editor.emailToHint")}
        className="col-span-full"
      >
        <Input
          className="h-8"
          placeholder="a@x.com, {{input.cc}}"
          value={node.to}
          onChange={(e) => onPatch({ to: e.target.value })}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.emailSubject")}
        className="col-span-full"
      >
        <Input
          className="h-8"
          placeholder="日报 {{date}}"
          value={node.subject}
          onChange={(e) => onPatch({ subject: e.target.value })}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.emailBody")}
        hint={t("chat:orchestration.editor.emailBodyHint")}
        className="col-span-full"
      >
        <HighlightTextarea
          value={node.body}
          onChange={(next) => onPatch({ body: next })}
          language="prompt"
          height={96}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.retriesLabel")}
        hint={t("chat:orchestration.editor.emailRetriesHint")}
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

/** 聚合节点字段区：模板（多上游 {{nodes.*.output}} 拼合） */
