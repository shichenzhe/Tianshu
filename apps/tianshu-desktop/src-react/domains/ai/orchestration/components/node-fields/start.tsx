/** StartNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useTranslation } from "react-i18next";
import {
  GraphJson,
  type GraphInputField,
  type StartNode,
} from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import { Field, StringListInput } from "./shared";

export function StartNodeFields({
  node,
  inputSchemaKeys,
  inputSchema = {},
  onPatch,
}: {
  node: StartNode;
  inputSchemaKeys: string[];
  /** 图级 inputSchema 原始形态（类型编辑回写口经 onPatch({inputSchema})） */
  inputSchema?: GraphJson["inputSchema"];
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  const values = node.variables.length > 0 ? node.variables : inputSchemaKeys;
  const entryOf = (key: string): GraphInputField =>
    typeof inputSchema[key] === "object" && inputSchema[key] !== null
      ? (inputSchema[key] as GraphInputField)
      : { type: "string" };
  const patchField = (key: string, next: GraphInputField) =>
    onPatch({ inputSchema: { ...inputSchema, [key]: next } });
  /** default 文本按类型转换（不可转换/空 → 省略，交给保存期校验引导）；
   *  json 文本须 parse 为容器（标量/非法省略——与入口归一互斥语义一致） */
  const defaultOf = (text: string, field: GraphInputField) => {
    const trimmed = text.trim();
    if (trimmed === "") {
      return undefined;
    }
    if (field.type === "number") {
      const num = Number(trimmed);
      return Number.isFinite(num) ? num : undefined;
    }
    if (field.type === "boolean") {
      return trimmed === "true" || trimmed === "false"
        ? trimmed === "true"
        : undefined;
    }
    if (field.type === "enum") {
      return (field.enumValues ?? []).includes(trimmed) ? trimmed : undefined;
    }
    if (field.type === "json") {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        return parsed !== null && typeof parsed === "object"
          ? (parsed as Record<string, unknown> | unknown[])
          : undefined;
      } catch {
        return undefined;
      }
    }
    return trimmed;
  };
  /** default 回显文本（json 容器紧凑 stringify——String() 会得
   *  [object Object]） */
  const defaultTextOf = (field: GraphInputField): string =>
    field.default !== null && typeof field.default === "object"
      ? JSON.stringify(field.default)
      : String(field.default ?? "");
  return (
    <>
      <Field
        label={t("chat:orchestration.editor.variablesLabel")}
        hint={t("chat:orchestration.editor.variablesHint")}
        className="col-span-full"
      >
        <StringListInput
          values={values}
          placeholder={t("chat:orchestration.editor.variablePlaceholder")}
          onChange={(variables) => onPatch({ variables })}
        />
      </Field>
      {values.length > 0 && (
        <Field
          label={t("chat:orchestration.editor.varTypeLabel")}
          hint={t("chat:orchestration.editor.varTypeHint")}
          className="col-span-full"
        >
          <div className="flex flex-col gap-2">
            {values.map((key) => {
              const field = entryOf(key);
              return (
                <div
                  key={key}
                  className="grid grid-cols-[1fr_auto] items-end gap-2 rounded-md border border-border/50 p-2"
                >
                  <div className="grid gap-1.5">
                    <span className="truncate font-mono text-xs text-foreground">
                      {key}
                    </span>
                    <Select
                      value={field.type}
                      onValueChange={(type) =>
                        patchField(key, {
                          type: type as GraphInputField["type"],
                          required: field.required,
                        })
                      }
                    >
                      <SelectTrigger className="h-7 w-full text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="rounded-lg border border-border/50 shadow-lg">
                        {(
                          [
                            "string",
                            "number",
                            "boolean",
                            "enum",
                            "date",
                            "json",
                          ] as const
                        ).map((type) => (
                          <SelectItem key={type} value={type}>
                            {t(`chat:orchestration.editor.varType.${type}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {field.type === "enum" && (
                      <Input
                        className="h-7 text-xs"
                        // 同一字段里并排多个控件：显式名字让各框各念各的（Field 的
                        // aria-labelledby 会盖掉占位符），键复用占位符的那把
                        aria-label={t(
                          "chat:orchestration.editor.varEnumValues",
                        )}
                        placeholder={t(
                          "chat:orchestration.editor.varEnumValues",
                        )}
                        value={(field.enumValues ?? []).join(",")}
                        onChange={(e) =>
                          patchField(key, {
                            ...field,
                            enumValues: e.target.value
                              .split(/[,，]/)
                              .map((v) => v.trim())
                              .filter((v) => v !== ""),
                          })
                        }
                      />
                    )}
                    <Input
                      className="h-7 text-xs"
                      aria-label={t("chat:orchestration.editor.varDefault")}
                      placeholder={t("chat:orchestration.editor.varDefault")}
                      value={defaultTextOf(field)}
                      onChange={(e) => {
                        const next = defaultOf(e.target.value, field);
                        patchField(key, {
                          ...field,
                          ...(next !== undefined ? { default: next } : {}),
                        });
                      }}
                    />
                  </div>
                  <label className="flex cursor-pointer items-center gap-1 pb-1 text-xs text-muted-foreground">
                    <Checkbox
                      checked={field.required ?? true}
                      onCheckedChange={(required) =>
                        patchField(key, {
                          ...field,
                          required: required === true,
                        })
                      }
                    />
                    {t("chat:orchestration.editor.varRequired")}
                  </label>
                </div>
              );
            })}
          </div>
        </Field>
      )}
    </>
  );
}

/** 向量化入库节点字段区：集合/条目名 + 文本（占位符）+ Embedding 模型 +
 * 超时（秒呈现）+ 分块参数（模型下拉复用，用户须选 Embedding 类模型） */
