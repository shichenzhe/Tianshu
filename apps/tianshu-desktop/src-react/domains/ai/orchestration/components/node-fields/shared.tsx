/** 节点编辑器共享小部件——自 GraphNodeEditor.tsx 拆出（P1-8 拆分批 2026-12-02）：
 * StringListInput/KeyValueInput/Field 原导出维持；ModelSelect/PromptPolishDialog/
 * SubflowGraphSelect/ComfyProviderSelect/condOpKey 原私有，跨文件消费故提导出 */
import ModelApi from "@/domains/ai/api/model.api";
import { type ConditionBranch } from "../../api/graph.schema";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldLabelProvider } from "@/components/ui/field-label";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { modelDisplayName, ModelType } from "@/domains/ai/api/model.api";
import { ProviderApi } from "@/domains/ai/api/provider.api";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import {
  HttpKV,
  type GraphNode,
  type ImageGenNode,
} from "../../api/graph.schema";
import { GraphApi } from "../../api/orchestration.api";
import { NodeKind, type GraphNodePatch } from "../../lib/graph-editor-model";

export function StringListInput({
  values,
  placeholder,
  allowDuplicates = false,
  onChange,
}: StringListInputProps) {
  const [draft, setDraft] = useState("");

  function commit() {
    const added = draft
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item !== "");
    const next = [...values];
    for (const item of added) {
      if (allowDuplicates || !next.includes(item)) {
        next.push(item);
      }
    }
    setDraft("");
    if (next.length !== values.length) {
      onChange(next);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {values.map((value) => (
        <span
          key={value}
          className="inline-flex items-center gap-1 rounded-md bg-primary-subtle px-1.5 py-0.5 text-xs text-primary"
        >
          {value}
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => onChange(values.filter((item) => item !== value))}
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      <Input
        className="h-7 w-40"
        placeholder={placeholder}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            commit();
          }
        }}
      />
    </div>
  );
}

/** 键值对行编辑（HTTP 头/查询参数）：两列输入 + 行删除 + 追加行；
 * key 空行提交时由调用方/校验拦截 */

export function KeyValueInput({
  entries,
  onChange,
  keyPlaceholder,
  valuePlaceholder,
}: {
  entries: HttpKV[];
  onChange: (next: HttpKV[]) => void;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
}) {
  const { t } = useTranslation(["chat"]);
  function patch(index: number, part: Partial<HttpKV>) {
    onChange(
      entries.map((entry, i) => (i === index ? { ...entry, ...part } : entry)),
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      {entries.map((entry, index) => (
        <div key={index} className="flex items-center gap-1">
          <Input
            className="h-7 flex-1 font-mono text-xs"
            placeholder={keyPlaceholder}
            value={entry.key}
            onChange={(e) => patch(index, { key: e.target.value })}
          />
          <span className="shrink-0 font-mono text-xs text-muted-foreground">
            :
          </span>
          <Input
            className="h-7 flex-1 font-mono text-xs"
            placeholder={valuePlaceholder}
            value={entry.value}
            onChange={(e) => patch(index, { value: e.target.value })}
          />
          <button
            type="button"
            aria-label={t("chat:orchestration.editor.kvRemove")}
            className="shrink-0 text-muted-foreground hover:text-destructive"
            onClick={() => onChange(entries.filter((_, i) => i !== index))}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
      <Button
        variant="outline"
        size="sm"
        className="h-7 w-fit gap-1 px-2 text-xs hover:border-primary/30 hover:bg-primary-subtle hover:text-primary"
        onClick={() => onChange([...entries, { key: "", value: "" }])}
      >
        {t("chat:orchestration.editor.kvAdd")}
      </Button>
    </div>
  );
}

/** 提示词/脚本工具行按钮共用样式 */
export const TOOLBAR_BUTTON_CLASS =
  "h-6 gap-1 px-2 text-xs hover:border-primary/30 hover:bg-primary-subtle hover:text-primary";

/** 提示词 AI 润色预览：原文/润色文左右对照，采用即回填（取消不动草稿） */

export function PromptPolishDialog({
  open,
  onOpenChange,
  original,
  polished,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  original: string;
  polished: string;
  onApply: (text: string) => void;
}) {
  const { t } = useTranslation(["chat", "common"]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl rounded-lg border border-border/50 shadow-lg">
        <DialogHeader>
          <DialogTitle>
            {t("chat:orchestration.editor.polishTitle")}
          </DialogTitle>
        </DialogHeader>
        <div className="grid max-h-[55vh] grid-cols-2 gap-3 overflow-y-auto">
          <div className="flex flex-col gap-1">
            <p className="text-xs font-medium text-muted-foreground">
              {t("chat:orchestration.editor.polishOriginal")}
            </p>
            <pre className="flex-1 whitespace-pre-wrap break-all rounded-lg bg-muted/40 p-2 font-mono text-xs text-foreground">
              {original}
            </pre>
          </div>
          <div className="flex flex-col gap-1">
            <p className="text-xs font-medium text-primary">
              {t("chat:orchestration.editor.polishPolished")}
            </p>
            <pre className="flex-1 whitespace-pre-wrap break-all rounded-lg bg-primary-subtle/40 p-2 font-mono text-xs text-foreground ring-1 ring-primary/30">
              {polished}
            </pre>
          </div>
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            {t("common:cancel")}
          </Button>
          <Button
            size="sm"
            onClick={() => {
              onApply(polished);
              onOpenChange(false);
            }}
          >
            {t("chat:orchestration.editor.polishApply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 模型下拉：providers + models/all 数据源与 TaskModelPicker 同源；
 *  filterType 按模型类型过滤（默认 llm，向量节点须选 embedding） */

export function ModelSelect({
  modelId,
  onSelect,
  filterType = "llm",
}: {
  modelId: number;
  onSelect: (modelId: number) => void;
  filterType?: ModelType;
}) {
  const { t } = useTranslation(["chat"]);
  const { data: providers = [] } = useQuery({
    queryKey: ["providers"],
    queryFn: () => ProviderApi.list(),
  });
  const { data: models = [] } = useQuery({
    queryKey: ["models", "all"],
    queryFn: () => ModelApi.listAll(),
  });
  const enabled = models.filter(
    (model) => model.enabled && (model.type ?? "llm") === filterType,
  );
  const groups = providers
    .map((provider) => ({
      provider,
      models: enabled.filter((model) => model.providerId === provider.id),
    }))
    .filter((group) => group.models.length > 0);
  const current = enabled.find((model) => model.id === modelId);

  return (
    <div className="flex flex-col gap-1">
      <Select
        // 无选中传 ""（Radix 无匹配项 → 显示 placeholder），不可传
        // undefined——那会切成非受控：切节点后回读内部 state，显示残留
        // 的上个节点选择（看着选中了、实际 modelId 未赋值）
        value={current ? String(modelId) : ""}
        onValueChange={(value) => onSelect(Number(value))}
      >
        <SelectTrigger className="h-8 w-full">
          <SelectValue
            placeholder={t("chat:orchestration.editor.selectModel")}
          />
        </SelectTrigger>
        <SelectContent className="rounded-lg border border-border/50 shadow-lg">
          {groups.map((group) => (
            <SelectGroup key={group.provider.id}>
              <SelectLabel>{group.provider.name}</SelectLabel>
              {group.models.map((model) => (
                <SelectItem key={model.id} value={String(model.id)}>
                  {modelDisplayName(model)}
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
      {groups.length === 0 && (
        <p className="text-xs text-muted-foreground">
          {t("chat:input.modelRequired")}
        </p>
      )}
    </div>
  );
}

/** 卡片内字段布局：标签 + 控件 + 可选提示（className 控栅格跨度）。
 * Task 3 起属性面板复用（GraphNodeEditor 卡壳退役进 T4）。标签带 id，经
 * FieldLabelProvider 交给字段里的控件引用（aria-labelledby，见 ui/field-label） */

export function Field({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  const labelId = useId();
  return (
    <div
      className={
        className ? `flex flex-col gap-1 ${className}` : "flex flex-col gap-1"
      }
    >
      <Label id={labelId} className="text-xs">
        {label}
      </Label>
      <FieldLabelProvider id={labelId}>{children}</FieldLabelProvider>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export interface GraphNodeEditorProps {
  node: GraphNode;
  /** 已保存过的节点 id 锁定（重命名牵连边引用与历史可读性） */
  idLocked: boolean;
  idTaken: (id: string) => boolean;
  onPatch: (patch: GraphNodePatch) => void;
  onRename: (nextId: string) => void;
  /** 节点类型切换（llm⇄code⇄http，专属字段按目标类型重建） */
  onSwitchKind: (kind: NodeKind) => void;
  onRemove: () => void;
}

export function SubflowGraphSelect({
  graphId,
  onSelect,
}: {
  graphId: number;
  onSelect: (graphId: number) => void;
}) {
  const { t } = useTranslation(["chat"]);
  const params = useParams<{ id: string }>();
  const currentId = params.id && params.id !== "new" ? Number(params.id) : 0;
  const { data: graphs = [] } = useQuery({
    queryKey: ["orchestration", "graphs"],
    queryFn: () => GraphApi.list(),
  });
  const candidates = graphs.filter((graph) => graph.id !== currentId);
  return (
    <div className="flex flex-col gap-1">
      <Select
        value={graphId > 0 ? String(graphId) : ""}
        onValueChange={(value) => onSelect(Number(value))}
      >
        <SelectTrigger className="h-8 w-full text-xs">
          <SelectValue
            placeholder={t("chat:orchestration.editor.subflowPlaceholder")}
          />
        </SelectTrigger>
        <SelectContent className="rounded-lg border border-border/50 shadow-lg">
          {candidates.map((graph) => (
            <SelectItem key={graph.id} value={String(graph.id)}>
              #{graph.id} {graph.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {candidates.length === 0 && (
        <p className="text-xs text-muted-foreground">
          {t("chat:orchestration.editor.subflowNoCandidates")}
        </p>
      )}
    </div>
  );
}

/** 文件读取节点字段区：路径（限工作空间内） */

export type ConditionOperatorKind =
  ConditionBranch["conditions"][number]["operator"];
export const CONDITION_OPERATORS: ConditionOperatorKind[] = [
  "eq",
  "neq",
  "contains",
  "notContains",
  "isEmpty",
  "notEmpty",
  "gt",
  "gte",
  "lt",
  "lte",
  "regex",
];
export const CONDITION_NEED_VALUE = new Set<ConditionOperatorKind>([
  "eq",
  "neq",
  "contains",
  "notContains",
  "gt",
  "gte",
  "lt",
  "lte",
  "regex",
]);

export const condOpKey = (op: ConditionOperatorKind) =>
  `chat:orchestration.editor.condOp.${op}`;

/** 循环节点字段区（Coze 式分区）：循环设置（类型 + 列表/次数/终止条件）→
 * 子工作流 → 中间变量（承接变量）→ 高级设置（默认折叠）→ 输出说明 */

export function ComfyProviderSelect({
  node,
  onPatch,
}: {
  node: ImageGenNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  const { data: providers = [] } = useQuery({
    queryKey: ["providers"],
    queryFn: () => ProviderApi.list(),
  });
  const comfy = providers.filter((p) => p.type === "comfyui" && p.enabled);
  const current = comfy.find((p) => p.id === node.providerId);
  return (
    <Field
      label={t("chat:orchestration.editor.comfyProvider")}
      className="col-span-full"
    >
      <div className="flex flex-col gap-1">
        <Select
          value={current ? String(node.providerId) : ""}
          onValueChange={(value) => onPatch({ providerId: Number(value) })}
        >
          <SelectTrigger className="h-8 w-full">
            <SelectValue
              placeholder={t("chat:orchestration.editor.comfyProvider")}
            />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            {comfy.map((p) => (
              <SelectItem key={p.id} value={String(p.id)}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {comfy.length === 0 && (
          <p className="text-xs text-muted-foreground">
            {t("chat:orchestration.editor.comfyNoProvider")}
          </p>
        )}
      </div>
    </Field>
  );
}

/** 图像生成节点字段区：协议切换（openai 兼容/ComfyUI）+ 尺寸 + 提示词
 * （openai 形模型下拉复用 llm 的 ModelSelect；comfyui 形为服务商 +
 * workflow JSON + 随机种子）。分支判定读 protocol 而非 isComfyUIImageGen
 * ——后者要求 providerId/workflowJson 已配齐，刚切协议时 providerId 未
 * 选，守卫 false 会把 comfyui 形打回 openai 分支（永远选不了服务商） */

export interface StringListInputProps {
  values: string[];
  placeholder: string;
  /** 与占位符按序一一对应的列表（如 dbParams）须允许重复值 */
  allowDuplicates?: boolean;
  onChange: (next: string[]) => void;
}
