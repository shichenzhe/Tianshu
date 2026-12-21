// src-react/domains/ai/uitest/components/editor/locator-chain-editor.tsx
/**
 * 定位链编辑器（编辑器第一批 Task 5，spec R1）：LocatorChain 受控编辑。
 * hint 行 = by Select（六 by 枚举，i18n 文案）+ by 条件值输入（role 另附
 * 可选「可访问名」）+ 删行；底部「+ 添加定位」追加空模板行，回退链语义
 * 说明（按序尝试、首个命中、>> 分隔）常驻。
 * 受控无内部状态：任何行编辑即 onChange 新链（不可变）。by 切换整行
 * 替换为新 by 的空模板——保留不可迁移字段会产出非法 hint，字段丢弃是
 * 预期语义。hint 值字段访问器 hintValueOf 单份导出（step-forms 完整度
 * 校验与此处渲染共用）。
 */
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Crosshair, Plus, Trash2 } from "lucide-react";
import type { LocatorChain, LocatorHint } from "@tianshu/core/uitest/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** 六 by 枚举（Select 选项序，与 schema 判别联合一致） */
const BY_VALUES: LocatorHint["by"][] = [
  "role",
  "text",
  "label",
  "placeholder",
  "testId",
  "css",
];

const BY_LABEL_KEY: Record<LocatorHint["by"], string> = {
  role: "uitest:editor.byRole",
  text: "uitest:editor.byText",
  label: "uitest:editor.byLabel",
  placeholder: "uitest:editor.byPlaceholder",
  testId: "uitest:editor.byTestId",
  css: "uitest:editor.byCss",
};

/** by → 值字段 label key（role 另有可选 name，不在本表） */
const VALUE_LABEL_KEY: Record<LocatorHint["by"], string> = {
  role: "uitest:editor.fieldRole",
  text: "uitest:editor.fieldText",
  label: "uitest:editor.fieldLabel",
  placeholder: "uitest:editor.fieldPlaceholder",
  testId: "uitest:editor.fieldTestId",
  css: "uitest:editor.fieldSelector",
};

/** 新 by 的空模板 hint（by 切换整行替换 / 添加行共用分母板） */
export function emptyHintOf(by: LocatorHint["by"]): LocatorHint {
  switch (by) {
    case "role":
      return { by: "role", role: "" };
    case "text":
      return { by: "text", text: "" };
    case "label":
      return { by: "label", label: "" };
    case "placeholder":
      return { by: "placeholder", text: "" };
    case "testId":
      return { by: "testId", id: "" };
    case "css":
      return { by: "css", selector: "" };
  }
}

/** hint 的值字段读取（by 分派）——完整度校验与表单渲染共用单源 */
export function hintValueOf(hint: LocatorHint): string {
  switch (hint.by) {
    case "role":
      return hint.role;
    case "text":
    case "placeholder":
      return hint.text;
    case "label":
      return hint.label;
    case "testId":
      return hint.id;
    case "css":
      return hint.selector;
  }
}

/** hint 值字段的不可变更新（值字段为 hint 必键——空串仍写空串） */
function withHintValue(hint: LocatorHint, value: string): LocatorHint {
  switch (hint.by) {
    case "role":
      return { ...hint, role: value };
    case "text":
    case "placeholder":
      return { ...hint, text: value };
    case "label":
      return { ...hint, label: value };
    case "testId":
      return { ...hint, id: value };
    case "css":
      return { ...hint, selector: value };
  }
}

/** role 可访问名（可选键）：空串=剔除键（产出 hint 不含 undefined 值键） */
function withRoleName(
  hint: Extract<LocatorHint, { by: "role" }>,
  name: string,
): LocatorHint {
  if (name === "") {
    const { name: _omit, ...rest } = hint;
    return rest;
  }
  return { ...hint, name };
}

interface HintRowProps {
  hint: LocatorHint;
  /** 行内控件 id 前缀（Label 关联；多行实例间唯一） */
  idPrefix: string;
  onChange: (next: LocatorHint) => void;
  onRemove: () => void;
  /** 行「选取元素」（第二批 Task 5）：进入拾取模式回填本行（未传不渲染） */
  onPick?: () => void;
}

/** 单条 hint 编辑行：by 下拉 + 条件值输入（role 加可选名）+ 选取 + 删行 */
function HintRow({ hint, idPrefix, onChange, onRemove, onPick }: HintRowProps) {
  const { t } = useTranslation(["uitest"]);
  const valueId = `${idPrefix}-value`;
  return (
    <div
      data-testid="locator-hint-row"
      className="flex items-end gap-2 rounded-lg border border-border/50 px-3 py-2"
    >
      <Select
        value={hint.by}
        onValueChange={(by) => onChange(emptyHintOf(by as LocatorHint["by"]))}
      >
        <SelectTrigger data-testid="locator-by" className="w-32 shrink-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {BY_VALUES.map((by) => (
            <SelectItem key={by} value={by}>
              {t(BY_LABEL_KEY[by])}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="min-w-0 flex-1 space-y-1">
        <Label htmlFor={valueId}>{t(VALUE_LABEL_KEY[hint.by])}</Label>
        <Input
          id={valueId}
          value={hintValueOf(hint)}
          onChange={(event) =>
            onChange(withHintValue(hint, event.target.value))
          }
        />
      </div>
      {hint.by === "role" && (
        <div className="min-w-0 flex-1 space-y-1">
          <Label htmlFor={`${idPrefix}-name`}>
            {t("uitest:editor.fieldName")}
          </Label>
          <Input
            id={`${idPrefix}-name`}
            value={hint.name ?? ""}
            onChange={(event) =>
              onChange(withRoleName(hint, event.target.value))
            }
          />
        </div>
      )}
      {onPick !== undefined && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="shrink-0 hover:bg-primary-subtle hover:text-primary"
          aria-label={t("uitest:recorder.pickElement")}
          title={t("uitest:recorder.pickElement")}
          data-testid="locator-pick"
          onClick={onPick}
        >
          <Crosshair className="h-4 w-4" />
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="shrink-0 hover:bg-primary-subtle hover:text-primary"
        aria-label={t("uitest:editor.removeLocator")}
        onClick={onRemove}
      >
        <Trash2 className="h-4 w-4" />
      </Button>
    </div>
  );
}

export interface LocatorChainEditorProps {
  chain: LocatorChain;
  onChange: (next: LocatorChain) => void;
  /** 行「选取元素」上提（hintIndex；第二批 Task 5——详情页的录制编排
   *  hooks/use-case-recorder 持拾取会话与回填目标，经页面 / 步骤标签页传下来；
   *  未传不渲染按钮） */
  onPick?: (hintIndex: number) => void;
}

/** 定位链受控编辑器（空链态仅「添加定位」+ 回退链说明，不静默空白） */
export function LocatorChainEditor({
  chain,
  onChange,
  onPick,
}: LocatorChainEditorProps) {
  const { t } = useTranslation(["uitest"]);
  const uid = useId();
  const updateAt = (index: number, next: LocatorHint) => {
    onChange(chain.map((hint, i) => (i === index ? next : hint)));
  };
  const removeAt = (index: number) => {
    onChange(chain.filter((_hint, i) => i !== index));
  };
  return (
    <div data-testid="locator-chain-editor" className="space-y-2">
      {chain.map((hint, index) => (
        <HintRow
          key={`${uid}-${index}`}
          hint={hint}
          idPrefix={`${uid}-${index}`}
          onChange={(next) => updateAt(index, next)}
          onRemove={() => removeAt(index)}
          {...(onPick !== undefined ? { onPick: () => onPick(index) } : {})}
        />
      ))}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
          onClick={() => onChange([...chain, emptyHintOf("css")])}
        >
          <Plus className="h-3.5 w-3.5" />
          {t("uitest:editor.addLocator")}
        </Button>
        <p className="text-xs text-muted-foreground">
          {t("uitest:editor.fallbackTip")}
        </p>
      </div>
    </div>
  );
}
