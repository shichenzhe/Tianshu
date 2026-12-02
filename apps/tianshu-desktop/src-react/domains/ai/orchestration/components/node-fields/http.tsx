/** HttpNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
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
import { Maximize2, Paperclip } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { type HttpNode } from "../../api/graph.schema";
import { GraphApi } from "../../api/orchestration.api";
import {
  suggestHttpBodyType,
  timeoutSecToMs,
  type GraphNodePatch,
} from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import LargeEditorDialog from "../LargeEditorDialog";
import { Field, KeyValueInput, TOOLBAR_BUTTON_CLASS } from "./shared";

export function HttpNodeFields({
  node,
  onPatch,
}: {
  node: HttpNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  const [bodyLarge, setBodyLarge] = useState(false);

  /** binary 请求体文件选择：系统对话框选文件 → 后端固化拷贝到应用数据
   * 目录并返回拷贝路径（源文件后续变动不影响执行）；取消不动；手输
   * 路径仍为引用模式（执行时读原路径） */
  async function handlePickFile() {
    try {
      const picked = await GraphApi.pickBinaryFile();
      if (picked) {
        onPatch({ body: picked });
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (message.includes("HTTP_BINARY_TOO_LARGE")) {
        toast.error(t("chat:orchestration.editor.pickFileTooLarge"));
      } else {
        toast.error(t("chat:orchestration.editor.pickFileFailed", { message }));
      }
    }
  }

  const bodyHint =
    node.bodyType === "form"
      ? t("chat:orchestration.editor.httpFormHint")
      : node.bodyType === "binary"
        ? t("chat:orchestration.editor.httpBinaryHint")
        : t("chat:orchestration.editor.httpBodyHint");

  return (
    <>
      <Field label={t("chat:orchestration.editor.httpMethod")}>
        <Select
          value={node.method}
          onValueChange={(value) => {
            const method = value as HttpNode["method"];
            // 带体方法 + Body 类型仍为「无」→ 联动切 json，请求体输入区
            // 随方法出现（否则选了 POST 也找不到填 body 的地方）
            const bodyType = suggestHttpBodyType(method, node.bodyType);
            onPatch({
              method,
              ...(bodyType !== node.bodyType ? { bodyType } : {}),
            });
          }}
        >
          <SelectTrigger className="h-8 w-full font-mono text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            {(["GET", "POST", "PUT", "PATCH", "DELETE"] as const).map(
              (method) => (
                <SelectItem
                  key={method}
                  value={method}
                  className="font-mono text-xs"
                >
                  {method}
                </SelectItem>
              ),
            )}
          </SelectContent>
        </Select>
      </Field>
      <Field
        label={t("chat:orchestration.editor.httpUrl")}
        hint={t("chat:orchestration.editor.httpUrlHint")}
        className="col-span-full"
      >
        <Input
          className="h-8 font-mono text-xs"
          placeholder="https://api.example.com/users/{{input.id}}"
          value={node.url}
          onChange={(e) => onPatch({ url: e.target.value })}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.httpAuth")}
        hint={t("chat:orchestration.editor.httpAuthHint")}
      >
        <Select
          value={node.auth.type}
          onValueChange={(value) =>
            onPatch({
              auth:
                value === "basic"
                  ? { type: "basic", user: "", password: "" }
                  : value === "bearer"
                    ? { type: "bearer", token: "" }
                    : value === "header"
                      ? { type: "header", name: "", value: "" }
                      : value === "acs3"
                        ? {
                            type: "acs3",
                            accessKeyId: "",
                            accessKeySecret: "",
                            headerPrefix: "x-acs-",
                            algorithm: "ACS3-HMAC-SHA256",
                          }
                        : { type: "none" },
            })
          }
        >
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            <SelectItem value="none">
              {t("chat:orchestration.editor.authNone")}
            </SelectItem>
            <SelectItem value="basic">
              {t("chat:orchestration.editor.authBasic")}
            </SelectItem>
            <SelectItem value="bearer">
              {t("chat:orchestration.editor.authBearer")}
            </SelectItem>
            <SelectItem value="header">
              {t("chat:orchestration.editor.authHeader")}
            </SelectItem>
            <SelectItem value="acs3">
              {t("chat:orchestration.editor.authAcs3")}
            </SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field
        label={t("chat:orchestration.editor.httpRetries")}
        hint={t("chat:orchestration.editor.httpRetriesHint")}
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
      {node.auth.type === "basic" && (
        <Field
          label={t("chat:orchestration.editor.authUser")}
          className="col-span-full"
        >
          <div className="flex items-center gap-1">
            <Input
              className="h-8 font-mono text-xs"
              placeholder="user"
              value={node.auth.user}
              onChange={(e) => {
                // 回调闭包不保持 JSX 条件的判别窄化，须重窄化后构造
                if (node.auth.type === "basic") {
                  onPatch({ auth: { ...node.auth, user: e.target.value } });
                }
              }}
            />
            <Input
              className="h-8 font-mono text-xs"
              placeholder="password"
              type="password"
              value={node.auth.password}
              onChange={(e) => {
                if (node.auth.type === "basic") {
                  onPatch({ auth: { ...node.auth, password: e.target.value } });
                }
              }}
            />
          </div>
        </Field>
      )}
      {node.auth.type === "bearer" && (
        <Field
          label={t("chat:orchestration.editor.authToken")}
          className="col-span-full"
        >
          <Input
            className="h-8 font-mono text-xs"
            placeholder="{{input.apiKey}}"
            value={node.auth.token}
            onChange={(e) => {
              if (node.auth.type === "bearer") {
                onPatch({ auth: { ...node.auth, token: e.target.value } });
              }
            }}
          />
        </Field>
      )}
      {node.auth.type === "acs3" && (
        <>
          <Field label={t("chat:orchestration.editor.acs3KeyId")}>
            <Input
              className="h-8 font-mono text-xs"
              placeholder="LTAI{{input.suffix}}"
              value={node.auth.accessKeyId}
              onChange={(e) => {
                if (node.auth.type === "acs3") {
                  onPatch({
                    auth: { ...node.auth, accessKeyId: e.target.value },
                  });
                }
              }}
            />
          </Field>
          <Field label={t("chat:orchestration.editor.acs3Secret")}>
            <Input
              className="h-8 font-mono text-xs"
              placeholder="{{input.secret}}"
              type="password"
              value={node.auth.accessKeySecret}
              onChange={(e) => {
                if (node.auth.type === "acs3") {
                  onPatch({
                    auth: { ...node.auth, accessKeySecret: e.target.value },
                  });
                }
              }}
            />
          </Field>
          <Field
            label={t("chat:orchestration.editor.acs3HeaderPrefix")}
            hint={t("chat:orchestration.editor.acs3Hint")}
            className="col-span-full"
          >
            <Input
              className="h-8 font-mono text-xs"
              placeholder="x-acs-"
              value={node.auth.headerPrefix}
              onChange={(e) => {
                if (node.auth.type === "acs3") {
                  onPatch({
                    auth: { ...node.auth, headerPrefix: e.target.value },
                  });
                }
              }}
            />
          </Field>
          <Field
            label={t("chat:orchestration.editor.acs3Algorithm")}
            className="col-span-full"
          >
            <Input
              className="h-8 font-mono text-xs"
              placeholder="ACS3-HMAC-SHA256"
              value={node.auth.algorithm}
              onChange={(e) => {
                if (node.auth.type === "acs3") {
                  onPatch({
                    auth: { ...node.auth, algorithm: e.target.value },
                  });
                }
              }}
            />
          </Field>
        </>
      )}
      {node.auth.type === "header" && (
        <Field
          label={t("chat:orchestration.editor.authHeaderKv")}
          className="col-span-full"
        >
          <div className="flex items-center gap-1">
            <Input
              className="h-8 flex-1 font-mono text-xs"
              placeholder="X-Api-Key"
              value={node.auth.name}
              onChange={(e) => {
                if (node.auth.type === "header") {
                  onPatch({ auth: { ...node.auth, name: e.target.value } });
                }
              }}
            />
            <Input
              className="h-8 flex-1 font-mono text-xs"
              placeholder="{{input.key}}"
              value={node.auth.value}
              onChange={(e) => {
                if (node.auth.type === "header") {
                  onPatch({ auth: { ...node.auth, value: e.target.value } });
                }
              }}
            />
          </div>
        </Field>
      )}
      <Field
        label={t("chat:orchestration.editor.timeoutSec")}
        hint={t("chat:orchestration.editor.httpTimeoutHint")}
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
      <Field label={t("chat:orchestration.editor.httpBodyType")}>
        <Select
          value={node.bodyType}
          onValueChange={(value) =>
            onPatch({
              bodyType: value as HttpNode["bodyType"],
            })
          }
        >
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            <SelectItem value="none">
              {t("chat:orchestration.editor.bodyNone")}
            </SelectItem>
            <SelectItem value="json">JSON</SelectItem>
            <SelectItem value="text">
              {t("chat:orchestration.editor.bodyText")}
            </SelectItem>
            <SelectItem value="form">
              {t("chat:orchestration.editor.bodyForm")}
            </SelectItem>
            <SelectItem value="binary">
              {t("chat:orchestration.editor.bodyBinary")}
            </SelectItem>
          </SelectContent>
        </Select>
      </Field>
      <Field
        label={t("chat:orchestration.editor.httpHeaders")}
        className="col-span-full"
      >
        <KeyValueInput
          entries={node.headers}
          onChange={(next) => onPatch({ headers: next })}
          keyPlaceholder="Authorization"
          valuePlaceholder="Bearer {{input.token}}"
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.httpQuery")}
        className="col-span-full"
      >
        <KeyValueInput
          entries={node.query}
          onChange={(next) => onPatch({ query: next })}
          keyPlaceholder="page"
          valuePlaceholder="{{input.page}}"
        />
      </Field>
      {node.bodyType === "binary" ? (
        <Field
          label={t("chat:orchestration.editor.httpBody")}
          hint={bodyHint}
          className="col-span-full"
        >
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              className="h-8 shrink-0 gap-1 px-2 hover:border-primary/30 hover:bg-primary-subtle hover:text-primary"
              onClick={() => void handlePickFile()}
            >
              <Paperclip className="h-3.5 w-3.5" />
              {t("chat:orchestration.editor.pickFile")}
            </Button>
            <Input
              className="h-8 flex-1 font-mono text-xs"
              placeholder={t("chat:orchestration.editor.httpBinaryPlaceholder")}
              value={node.body ?? ""}
              onChange={(e) =>
                onPatch({
                  body: e.target.value === "" ? undefined : e.target.value,
                })
              }
            />
          </div>
        </Field>
      ) : node.bodyType !== "none" ? (
        <Field
          label={t("chat:orchestration.editor.httpBody")}
          hint={bodyHint}
          className="col-span-full"
        >
          <div className="flex justify-end">
            <Button
              variant="outline"
              size="sm"
              className={TOOLBAR_BUTTON_CLASS}
              onClick={() => setBodyLarge(true)}
            >
              <Maximize2 className="h-3.5 w-3.5" />
              {t("chat:orchestration.editor.enlarge")}
            </Button>
          </div>
          <HighlightTextarea
            value={node.body ?? ""}
            onChange={(next) =>
              onPatch({ body: next === "" ? undefined : next })
            }
            language="prompt"
            height={96}
          />
        </Field>
      ) : null}
      {node.bodyType !== "none" && node.bodyType !== "binary" && (
        <LargeEditorDialog
          open={bodyLarge}
          onOpenChange={setBodyLarge}
          title={t("chat:orchestration.editor.httpBody")}
          value={node.body ?? ""}
          onChange={(next) => onPatch({ body: next === "" ? undefined : next })}
          language="prompt"
        />
      )}
    </>
  );
}

/** 子工作流选择下拉：全部已保存工作流（排除当前编辑图自身防直接
 * 自引用；间接循环由执行期 subflowStack 拦截） */
