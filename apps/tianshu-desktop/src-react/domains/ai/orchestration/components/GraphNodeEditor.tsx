// src-react/domains/ai/orchestration/components/GraphNodeEditor.tsx
/**
 * 结构化模式节点卡片（spec §7）：id（保存后锁定，编辑期失焦提交并同步边
 * 引用）/name/modelId 等。2026-12-02 P1-8 拆分批：31 个 *NodeFields 表单
 * 组件按 kind 迁至 node-fields/（共享小部件同目录 shared.tsx），本文件保留
 * 主卡片组件 + nodeFieldsOf 分流入口，并 re-export 全部迁出导出保老链。
 */
import IconTooltip from "@/components/common/icon-tooltip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { GraphJson, type GraphNode } from "../api/graph.schema";
import {
  hasErrorPolicy,
  NODE_ID_PATTERN,
  NodeKind,
  nodeKindLabelKey,
  SWITCHABLE_NODE_KINDS,
  type GraphNodePatch,
} from "../lib/graph-editor-model";
import { ErrorPolicyFields, WaitForAllField } from "./node-fields/common";
import { Field } from "./node-fields/shared";
import { LlmNodeFields } from "./node-fields/llm";
import { CodeNodeFields } from "./node-fields/code";
import { HttpNodeFields } from "./node-fields/http";
import { FileReadNodeFields } from "./node-fields/fileRead";
import { NotifyNodeFields } from "./node-fields/notify";
import { SubflowNodeFields } from "./node-fields/subflow";
import { IterateNodeFields } from "./node-fields/iterate";
import { LibrarySearchNodeFields } from "./node-fields/librarySearch";
import { JsonParseNodeFields } from "./node-fields/jsonParse";
import { JsonStringifyNodeFields } from "./node-fields/jsonStringify";
import { IntentNodeFields } from "./node-fields/intent";
import { ConditionNodeFields } from "./node-fields/condition";
import { FileWriteNodeFields } from "./node-fields/fileWrite";
import { DocExtractNodeFields } from "./node-fields/docExtract";
import { ImageGenNodeFields } from "./node-fields/imageGen";
import { DelayNodeFields } from "./node-fields/delay";
import { ApproveNodeFields } from "./node-fields/approve";
import { StartNodeFields } from "./node-fields/start";
import { VectorizeNodeFields } from "./node-fields/vectorize";
import { VectorSearchNodeFields } from "./node-fields/vectorSearch";
import { HybridSearchNodeFields } from "./node-fields/hybridSearch";
import { RerankNodeFields } from "./node-fields/rerank";
import { DatabaseNodeFields } from "./node-fields/database";
import { ExcelReadNodeFields } from "./node-fields/excelRead";
import { ExcelWriteNodeFields } from "./node-fields/excelWrite";
import { CsvReadNodeFields } from "./node-fields/csvRead";
import { CsvWriteNodeFields } from "./node-fields/csvWrite";
import { VariableNodeFields } from "./node-fields/variable";
import { AggregateNodeFields } from "./node-fields/aggregate";
import { EmailNodeFields } from "./node-fields/email";
import { MergeNodeFields } from "./node-fields/merge";

// re-export 迁出导出面（NodePropertiesPanel/测试等老 import 链零改动）
export { Field, StringListInput, KeyValueInput } from "./node-fields/shared";
export { LlmNodeFields } from "./node-fields/llm";
export { CodeNodeFields } from "./node-fields/code";
export { HttpNodeFields } from "./node-fields/http";
export { FileReadNodeFields } from "./node-fields/fileRead";
export { NotifyNodeFields } from "./node-fields/notify";
export { SubflowNodeFields } from "./node-fields/subflow";
export { IterateNodeFields } from "./node-fields/iterate";
export { LibrarySearchNodeFields } from "./node-fields/librarySearch";
export { JsonParseNodeFields } from "./node-fields/jsonParse";
export { JsonStringifyNodeFields } from "./node-fields/jsonStringify";
export { IntentNodeFields } from "./node-fields/intent";
export { ConditionNodeFields } from "./node-fields/condition";
export { FileWriteNodeFields } from "./node-fields/fileWrite";
export { DocExtractNodeFields } from "./node-fields/docExtract";
export { ImageGenNodeFields } from "./node-fields/imageGen";
export { DelayNodeFields } from "./node-fields/delay";
export { ApproveNodeFields } from "./node-fields/approve";
export { StartNodeFields } from "./node-fields/start";
export { VectorizeNodeFields } from "./node-fields/vectorize";
export { VectorSearchNodeFields } from "./node-fields/vectorSearch";
export { HybridSearchNodeFields } from "./node-fields/hybridSearch";
export { RerankNodeFields } from "./node-fields/rerank";
export { DatabaseNodeFields } from "./node-fields/database";
export { ExcelReadNodeFields } from "./node-fields/excelRead";
export { ExcelWriteNodeFields } from "./node-fields/excelWrite";
export { CsvReadNodeFields } from "./node-fields/csvRead";
export { CsvWriteNodeFields } from "./node-fields/csvWrite";
export { VariableNodeFields } from "./node-fields/variable";
export { AggregateNodeFields } from "./node-fields/aggregate";
export { EmailNodeFields } from "./node-fields/email";
export { MergeNodeFields } from "./node-fields/merge";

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

export default function GraphNodeEditor({
  node,
  idLocked,
  idTaken,
  onPatch,
  onRename,
  onSwitchKind,
  onRemove,
}: GraphNodeEditorProps) {
  const { t } = useTranslation(["chat"]);
  const [idDraft, setIdDraft] = useState(node.id);
  useEffect(() => {
    setIdDraft(node.id);
  }, [node.id]);
  const idInvalid =
    idDraft !== node.id && (!NODE_ID_PATTERN.test(idDraft) || idTaken(idDraft));

  function commitId() {
    if (!idInvalid && idDraft !== node.id) {
      onRename(idDraft);
    } else {
      setIdDraft(node.id);
    }
  }

  return (
    <div className="rounded-lg border border-border/50 p-3">
      <div className="mb-2 flex items-center gap-2">
        <Badge variant="secondary" className="font-mono">
          {node.id}
        </Badge>
        {/* start 不可切换为其它 kind（图级唯一入口，编辑变量而非转型）；
            清单单源 SWITCHABLE_NODE_KINDS（曾为手抄清单，漂移漏 5 种
            kind——csvRead/csvWrite/variable/aggregate/email，已收敛） */}
        <Select
          value={node.kind}
          disabled={node.kind === "start"}
          onValueChange={(value) =>
            onSwitchKind(
              SWITCHABLE_NODE_KINDS.includes(value as NodeKind)
                ? (value as NodeKind)
                : "llm",
            )
          }
        >
          <SelectTrigger className="h-7 w-24 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            {SWITCHABLE_NODE_KINDS.map((kind) => (
              <SelectItem key={kind} value={kind}>
                {t(nodeKindLabelKey(kind))}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <IconTooltip label={t("chat:orchestration.editor.removeNode")}>
          <Button
            variant="ghost"
            size="icon"
            className="ml-auto h-7 w-7 text-muted-foreground hover:text-destructive"
            aria-label={t("chat:orchestration.editor.removeNode")}
            onClick={onRemove}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </IconTooltip>
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-2">
        <Field
          label={t("chat:orchestration.editor.nodeId")}
          hint={t("chat:orchestration.editor.nodeIdHint")}
        >
          <Input
            className="h-8 font-mono text-xs"
            value={idDraft}
            disabled={idLocked}
            title={
              idLocked ? t("chat:orchestration.editor.nodeIdHint") : undefined
            }
            onChange={(e) => setIdDraft(e.target.value)}
            onBlur={commitId}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitId();
              }
            }}
          />
          {idInvalid && (
            <p className="text-xs text-destructive">
              {t("chat:orchestration.editor.nodeIdInvalid")}
            </p>
          )}
        </Field>
        <Field label={t("chat:orchestration.editor.nodeName")}>
          <Input
            className="h-8"
            value={node.name}
            onChange={(e) => onPatch({ name: e.target.value })}
          />
        </Field>
        {nodeFieldsOf(node, onPatch)}
      </div>
    </div>
  );
}

/** 节点公共字段区：出错策略（除 start / approve）+ 等齐开关（入边 ≥ 2；
 *  已开着的即使入边不足也显示，好让用户能关掉）；start 两样都没有 */
export function commonNodeFields(
  node: GraphNode,
  onPatch: (patch: GraphNodePatch) => void,
  incomingCount: number,
) {
  if (node.kind === "start") return null;
  return (
    <>
      {hasErrorPolicy(node.kind) && (
        <ErrorPolicyFields node={node} onPatch={onPatch} />
      )}
      {(incomingCount >= 2 || node.waitForAll === true) && (
        <WaitForAllField node={node} onPatch={onPatch} />
      )}
    </>
  );
}

/** kind → 专属字段区 + 公共字段区（编辑器卡壳与属性面板两处共用分流）；
 *  inputSchemaKeys 供 start 字段初始值兜底（JSON 手改/AI 生成的图
 *  node.variables 为空时从 inputSchema 键回显）；graphNodes 供 rerank
 *  来源检索节点下拉（属性面板持有全图传入，卡壳缺省空表仅显引导）；
 *  incomingCount 是该节点的入边数（等齐开关按它显示） */
export function nodeFieldsOf(
  node: GraphNode,
  onPatch: (patch: GraphNodePatch) => void,
  inputSchemaKeys: string[] = [],
  graphNodes: GraphNode[] = [],
  inputSchema?: GraphJson["inputSchema"],
  incomingCount: number = 0,
) {
  return (
    <>
      {kindFieldsOf(node, onPatch, inputSchemaKeys, graphNodes, inputSchema)}
      {commonNodeFields(node, onPatch, incomingCount)}
    </>
  );
}

function kindFieldsOf(
  node: GraphNode,
  onPatch: (patch: GraphNodePatch) => void,
  inputSchemaKeys: string[] = [],
  graphNodes: GraphNode[] = [],
  inputSchema?: GraphJson["inputSchema"],
) {
  switch (node.kind) {
    case "llm":
      return <LlmNodeFields node={node} onPatch={onPatch} />;
    case "http":
      return <HttpNodeFields node={node} onPatch={onPatch} />;
    case "fileRead":
      return <FileReadNodeFields node={node} onPatch={onPatch} />;
    case "notify":
      return <NotifyNodeFields node={node} onPatch={onPatch} />;
    case "subflow":
      return <SubflowNodeFields node={node} onPatch={onPatch} />;
    case "iterate":
      return <IterateNodeFields node={node} onPatch={onPatch} />;
    case "librarySearch":
      return <LibrarySearchNodeFields node={node} onPatch={onPatch} />;
    case "jsonParse":
      return <JsonParseNodeFields node={node} onPatch={onPatch} />;
    case "jsonStringify":
      return <JsonStringifyNodeFields node={node} onPatch={onPatch} />;
    case "condition":
      return <ConditionNodeFields node={node} onPatch={onPatch} />;
    case "intent":
      return <IntentNodeFields node={node} onPatch={onPatch} />;
    case "fileWrite":
      return <FileWriteNodeFields node={node} onPatch={onPatch} />;
    case "docExtract":
      return <DocExtractNodeFields node={node} onPatch={onPatch} />;
    case "imageGen":
      return <ImageGenNodeFields node={node} onPatch={onPatch} />;
    case "delay":
      return <DelayNodeFields node={node} onPatch={onPatch} />;
    case "approve":
      return <ApproveNodeFields node={node} onPatch={onPatch} />;
    case "vectorize":
      return <VectorizeNodeFields node={node} onPatch={onPatch} />;
    case "vectorSearch":
      return <VectorSearchNodeFields node={node} onPatch={onPatch} />;
    case "hybridSearch":
      return <HybridSearchNodeFields node={node} onPatch={onPatch} />;
    case "rerank":
      return (
        <RerankNodeFields
          node={node}
          onPatch={onPatch}
          graphNodes={graphNodes}
        />
      );
    case "database":
      return <DatabaseNodeFields node={node} onPatch={onPatch} />;
    case "excelRead":
      return <ExcelReadNodeFields node={node} onPatch={onPatch} />;
    case "excelWrite":
      return <ExcelWriteNodeFields node={node} onPatch={onPatch} />;
    case "csvRead":
      return <CsvReadNodeFields node={node} onPatch={onPatch} />;
    case "csvWrite":
      return <CsvWriteNodeFields node={node} onPatch={onPatch} />;
    case "variable":
      return <VariableNodeFields node={node} onPatch={onPatch} />;
    case "aggregate":
      return <AggregateNodeFields node={node} onPatch={onPatch} />;
    case "email":
      return <EmailNodeFields node={node} onPatch={onPatch} />;
    case "merge":
      return <MergeNodeFields node={node} onPatch={onPatch} />;
    case "start":
      return (
        <StartNodeFields
          node={node}
          inputSchemaKeys={inputSchemaKeys}
          inputSchema={inputSchema}
          onPatch={onPatch}
        />
      );
    default:
      return <CodeNodeFields node={node} onPatch={onPatch} />;
  }
}

/** llm 节点字段区（node 已窄化；Task 3 起属性面板复用） */
