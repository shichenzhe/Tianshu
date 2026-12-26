// src-react/domains/ai/orchestration/components/graph-run-input-form.tsx
/**
 * 试运行输入表单（工作流列表第 2 批，自 GraphTestRunDialog 原样抽出）：编辑器的
 * 试运行弹窗与列表页的运行抽屉共用。受控——表单值与选中的工作空间由调用方持有，
 * 改动经回调回传；判满、缺省值、载荷构造在 lib/graph-run-input（纯函数）。渲染两块：
 * 变量块（没声明变量时只有一句说明）与工作空间块（共享 ["workspaces"] 缓存，
 * 没选时缺省选第一个——带进来的工作空间已不在清单里时同样）。标签与控件经 id / htmlFor
 * 关联——控件有可访问名。
 */
import { useEffect, useId, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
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
import {
  WorkspaceApi,
  type WorkspaceRecord,
} from "@/domains/ai/api/workspace.api";
import type {
  GraphInputValue,
  NormalizedInputField,
} from "../api/graph.schema";
import { parseJsonContainer } from "../lib/graph-run-input";

export interface GraphRunInputFormProps {
  fields: NormalizedInputField[];
  /** 表单态：json 字段的值必须是 JSON 文本（传容器会渲染成 [object Object]） */
  values: Record<string, GraphInputValue>;
  onValuesChange: (next: Record<string, GraphInputValue>) => void;
  workspaceId: number | null;
  onWorkspaceIdChange: (id: number) => void;
}

/** 表单值那两个属性（字段行按这个形状收） */
type ValuesProps = Pick<GraphRunInputFormProps, "values" | "onValuesChange">;

/** 一类字段控件的入参：id 挂在控件上供 Label 的 htmlFor 关联 */
interface FieldInputProps {
  id: string;
  value: GraphInputValue;
  onChange: (next: GraphInputValue) => void;
}

/** 下拉的一列选项（枚举值与工作空间共用） */
interface SelectOption {
  value: string;
  label: string;
}

/** 下拉触发器：占位文案由调用方给 */
function OptionsTrigger({
  id,
  placeholder,
}: {
  id: string;
  placeholder: string;
}) {
  return (
    <SelectTrigger id={id} className="h-8 w-full">
      <SelectValue placeholder={placeholder} />
    </SelectTrigger>
  );
}

/** 下拉展开层：一列选项 */
function OptionsContent({ items }: { items: SelectOption[] }) {
  return (
    <SelectContent className="rounded-lg border border-border/50 shadow-lg">
      {items.map((item) => (
        <SelectItem key={item.value} value={item.value}>
          {item.label}
        </SelectItem>
      ))}
    </SelectContent>
  );
}

/** json：多行文本域编辑紧凑 JSON 文本；非法文本出一句提示 */
function JsonFieldInput({ id, value, onChange }: FieldInputProps) {
  const { t } = useTranslation(["chat"]);
  const text = String(value);
  return (
    <div className="flex flex-col gap-1">
      <Textarea
        id={id}
        className="min-h-20 font-mono text-xs"
        placeholder='{"key": "value"}'
        value={text}
        onChange={(e) => onChange(e.target.value)}
      />
      {text.trim() !== "" && parseJsonContainer(text) === null && (
        <span className="text-xs text-destructive">
          {t("chat:orchestration.testRun.invalidJson")}
        </span>
      )}
    </div>
  );
}

type EnumFieldInputProps = FieldInputProps & { enumValues?: string[] };

/** 枚举值 → 选项（显示与取值是同一个字符串） */
function enumOptions(enumValues?: string[]): SelectOption[] {
  return (enumValues ?? []).map((option) => ({
    value: option,
    label: option,
  }));
}

/** enum：下拉选枚举值 */
function EnumFieldInput({
  id,
  value,
  onChange,
  enumValues,
}: EnumFieldInputProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <Select value={String(value)} onValueChange={onChange}>
      <OptionsTrigger
        id={id}
        placeholder={t("chat:orchestration.testRun.selectValue")}
      />
      <OptionsContent items={enumOptions(enumValues)} />
    </Select>
  );
}

function BooleanFieldInput({ id, value, onChange }: FieldInputProps) {
  const { t } = useTranslation(["chat", "common"]);
  return (
    <div className="flex items-center gap-2 py-1">
      <Switch id={id} checked={value === true} onCheckedChange={onChange} />
      <span className="text-xs text-muted-foreground">
        {value === true ? t("common:enabled") : t("common:disabled")}
      </span>
    </div>
  );
}

type BasicFieldInputProps = FieldInputProps & {
  type: NormalizedInputField["type"];
};

/** number 用数字框（空串保持空串，不转成 NaN）、date 用日期控件、其余单行文本 */
function BasicFieldInput({ id, value, onChange, type }: BasicFieldInputProps) {
  const toValue = (text: string): GraphInputValue =>
    type === "number" ? (text === "" ? "" : Number(text)) : text;
  return (
    <Input
      id={id}
      className="h-8"
      type={type === "number" ? "number" : type === "date" ? "date" : "text"}
      value={String(value)}
      onChange={(e) => onChange(toValue(e.target.value))}
    />
  );
}

type FieldLabelProps = { id: string; field: NormalizedInputField };

/** 字段标签：名称 + 必填星号 + 括号里的说明 */
function FieldLabel({ id, field }: FieldLabelProps) {
  return (
    <Label htmlFor={id} className="text-xs">
      {field.key}
      {field.required ? " *" : ""}
      {field.description ? `（${field.description}）` : ""}
    </Label>
  );
}

type FieldControlProps = FieldInputProps & { field: NormalizedInputField };

/** 按字段类型出控件 */
function FieldControl({ id, field, value, onChange }: FieldControlProps) {
  const input = { id, value, onChange };
  switch (field.type) {
    case "json":
      return <JsonFieldInput {...input} />;
    case "enum":
      return <EnumFieldInput {...input} enumValues={field.enumValues} />;
    case "boolean":
      return <BooleanFieldInput {...input} />;
    default:
      return <BasicFieldInput {...input} type={field.type} />;
  }
}

type RunInputFieldProps = ValuesProps & { field: NormalizedInputField };

/** 一个字段：标签与控件经 id 关联；改值合并进现有值回传 */
function RunInputField({ field, values, onValuesChange }: RunInputFieldProps) {
  const id = useId();
  const onChange = (next: GraphInputValue) =>
    onValuesChange({ ...values, [field.key]: next });
  return (
    <div className="flex flex-col gap-1">
      <FieldLabel id={id} field={field} />
      <FieldControl
        id={id}
        field={field}
        value={values[field.key] ?? ""}
        onChange={onChange}
      />
    </div>
  );
}

type VariablesBlockProps = Pick<
  GraphRunInputFormProps,
  "fields" | "values" | "onValuesChange"
>;

/** 每个字段一行 */
function FieldRows({ fields, values, onValuesChange }: VariablesBlockProps) {
  const valuesProps = { values, onValuesChange };
  return fields.map((field) => (
    <RunInputField key={field.key} field={field} {...valuesProps} />
  ));
}

/** 变量块：没声明变量时只有一句说明；否则小标题 + 每个字段一行 */
function VariablesBlock(props: VariablesBlockProps) {
  const { t } = useTranslation(["chat"]);
  if (props.fields.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("chat:orchestration.testRun.noVariables")}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm font-medium">
        {t("chat:orchestration.testRun.variables")}
      </p>
      <FieldRows {...props} />
    </div>
  );
}

type WorkspaceBlockProps = Pick<
  GraphRunInputFormProps,
  "workspaceId" | "onWorkspaceIdChange"
>;

/** 工作空间清单（共享 ["workspaces"] 缓存）；没选时缺省选第一个（选中的不在清单里
 *  同没选一样） */
function useWorkspaceOptions(
  workspaceId: number | null,
  onSelect: (id: number) => void,
) {
  const { data: workspaces = [] } = useQuery({
    queryKey: ["workspaces"],
    queryFn: () => WorkspaceApi.list(),
  });
  useEffect(() => {
    // 选中的不在清单里同没选一样：被删了 / 没权限了（上次输入与预设里存的是当时的 id）
    const missing = !workspaces.some((ws) => ws.id === workspaceId);
    if (missing && workspaces.length > 0) {
      onSelect(workspaces[0].id);
    }
  }, [workspaces, workspaceId, onSelect]);
  return workspaces;
}

type WorkspaceSelectProps = WorkspaceBlockProps & {
  id: string;
  workspaces: WorkspaceRecord[];
};

function WorkspaceSelect(props: WorkspaceSelectProps) {
  const { t } = useTranslation(["chat"]);
  const items = props.workspaces.map((ws) => ({
    value: String(ws.id),
    label: ws.name,
  }));
  return (
    <Select
      value={props.workspaceId === null ? "" : String(props.workspaceId)}
      onValueChange={(value) => props.onWorkspaceIdChange(Number(value))}
    >
      <OptionsTrigger
        id={props.id}
        placeholder={t("chat:orchestration.testRun.selectWorkspace")}
      />
      <OptionsContent items={items} />
    </Select>
  );
}

/** 工作空间块：标签 + 下拉 */
function WorkspaceBlock(props: WorkspaceBlockProps) {
  const { t } = useTranslation(["chat"]);
  const id = useId();
  const workspaces = useWorkspaceOptions(
    props.workspaceId,
    props.onWorkspaceIdChange,
  );
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className="text-xs">
        {t("chat:orchestration.testRun.workspace")}
      </Label>
      <WorkspaceSelect {...props} id={id} workspaces={workspaces} />
    </div>
  );
}

/** 变量块 + 工作空间块（两块平级，弹窗里的间距由外层的 grid 给） */
export function GraphRunInputForm(props: GraphRunInputFormProps): JSX.Element {
  const variables = {
    fields: props.fields,
    values: props.values,
    onValuesChange: props.onValuesChange,
  };
  const workspace = {
    workspaceId: props.workspaceId,
    onWorkspaceIdChange: props.onWorkspaceIdChange,
  };
  return (
    <>
      <VariablesBlock {...variables} />
      <WorkspaceBlock {...workspace} />
    </>
  );
}
