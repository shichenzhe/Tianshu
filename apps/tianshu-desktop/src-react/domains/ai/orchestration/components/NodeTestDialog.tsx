// src-react/domains/ai/orchestration/components/NodeTestDialog.tsx
/** 测试节点弹窗（自 GraphEditorView.tsx 抽出）：占位符表单 + 工作空间
 *  下拉 → GraphApi.testNode 单跑，结果内联展示，不落运行记录 */
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Copy, Loader2, Play } from "lucide-react";

import IconTooltip from "@/components/common/icon-tooltip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { WorkspaceApi } from "@/domains/ai/api/workspace.api";
import { useCopyText } from "@/domains/ai/chat/hooks/use-copy-text";
import { type GraphNode } from "../api/graph.schema";
import { GraphApi, type TestNodeOutcome } from "../api/orchestration.api";
import { isWindowsHost, toClipboardText } from "../lib/clipboard-text";
import FallbackNotice from "./trace-fallback-notice";
import TruncatedNotice from "./trace-truncated-notice";

/** 从节点任意字符串字段提取占位符（{{input.x}} / {{nodes.y.output}}），
 * 返回去重变量名列表（input.x 原样、nodes.y.output 原样作表单标签） */
function collectNodePlaceholders(node: GraphNode): string[] {
  const seen = new Set<string>();
  const text = JSON.stringify(node);
  const re = /\{\{(input\.[A-Za-z0-9_]+|nodes\.[a-z0-9-]+\.output)\}\}/g;
  for (const matched of text.matchAll(re)) {
    seen.add(matched[1]);
  }
  return [...seen];
}

/** 右上角的复制按钮：复制时按宿主平台换行（Windows 用 CRLF） */
function CopyButton({ text }: { text: string }) {
  const { t } = useTranslation(["chat", "common"]);
  const { copyText } = useCopyText();
  const windows = isWindowsHost(navigator.userAgent);
  const copy = () => void copyText(toClipboardText(text, windows));
  return (
    <IconTooltip label={t("common:copy")}>
      <Button
        variant="ghost"
        size="icon"
        className="h-6 w-6 shrink-0 hover:bg-primary-subtle hover:text-primary"
        aria-label={t("common:copy")}
        onClick={copy}
      >
        <Copy className="h-3.5 w-3.5" />
      </Button>
    </IconTooltip>
  );
}

/** 失败详情块：标题 + 右上角复制 + 原文。执行核已按上限留过首尾（图运行
 *  4096 字符、单节点测试的 stderr 64KB），这里只归一换行、不再截断；label
 *  换标题与 aria-label（缺省「错误详情」，死信块传「失败项死信」复用同一份
 *  版式） */
function FailureDetail({ text, label }: { text: string; label?: string }) {
  const { t } = useTranslation(["chat", "common"]);
  const shown = text.replace(/\r\n?/g, "\n");
  const heading = label ?? t("chat:orchestration.trace.errorDetail");
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">{heading}</p>
        <CopyButton text={shown} />
      </div>
      <pre
        aria-label={heading}
        className="max-h-64 overflow-auto whitespace-pre-wrap break-all font-mono text-xs text-destructive/90"
      >
        {shown}
      </pre>
    </div>
  );
}

/** 失败结果：错误码一行、一句话一行；带详情再出详情块 */
function FailureResult({
  code,
  message,
  detail,
}: {
  code: string;
  message: string;
  detail?: string;
}) {
  return (
    <>
      <p className="font-mono text-xs break-all text-destructive">{code}</p>
      <p className="text-xs max-h-24 overflow-y-auto break-all text-destructive">
        {message}
      </p>
      {detail && <FailureDetail text={detail} />}
    </>
  );
}

/** 单节点测试的降级提示：节点失败后按出错策略用了默认值——标题用它自己的
 *  说法，其余与轨迹视图共用同一个块 */
function TestFallbackNotice({
  fallback,
}: {
  fallback: { code: string; message: string };
}) {
  return (
    <FallbackNotice
      fallback={fallback}
      titleKey="chat:orchestration.editor.testNodeFallback"
    />
  );
}

/** 单节点测试弹窗（Coze 式）：占位符表单（input.* / nodes.*.output 值由
 * 用户填）+ workspace 下拉 → GraphApi.testNode 轻量单跑；输出、错误、降级
 * 与截断提示内联展示（不落运行记录） */
export default function NodeTestDialog({
  node,
  open,
  onOpenChange,
}: {
  node: GraphNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation(["chat", "common"]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [workspaceId, setWorkspaceId] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<TestNodeOutcome | null>(null);
  const { data: workspaces = [] } = useQuery({
    queryKey: ["workspaces"],
    queryFn: () => WorkspaceApi.list(),
  });
  const placeholders = useMemo(() => collectNodePlaceholders(node), [node]);

  useEffect(() => {
    if (open) {
      setValues({});
      setResult(null);
    }
  }, [open]);
  useEffect(() => {
    if (workspaceId === null && workspaces.length > 0) {
      setWorkspaceId(workspaces[0].id);
    }
  }, [workspaces, workspaceId]);

  const allFilled =
    workspaceId !== null &&
    placeholders.every((key) => (values[key] ?? "").trim() !== "");

  async function handleRun() {
    if (!allFilled || workspaceId === null) {
      return;
    }
    const inputs: Record<string, string> = {};
    const nodes: Record<string, { output: string }> = {};
    for (const [key, value] of Object.entries(values)) {
      const inputMatch = /^input\.(.+)$/.exec(key);
      const nodeMatch = /^nodes\.([a-z0-9-]+)\.output$/.exec(key);
      if (inputMatch) {
        inputs[inputMatch[1]] = value.trim();
      } else if (nodeMatch) {
        nodes[nodeMatch[1]] = { output: value };
      }
    }
    setRunning(true);
    setResult(null);
    try {
      const outcome = await GraphApi.testNode(node, inputs, nodes, workspaceId);
      setResult(outcome);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      setResult({ ok: false, code: "UNKNOWN", message });
    } finally {
      setRunning(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl rounded-lg border border-border/50 shadow-lg">
        <DialogHeader>
          <DialogTitle>
            {t("chat:orchestration.editor.testNodeTitle", {
              name: node.name || node.id,
            })}
          </DialogTitle>
        </DialogHeader>
        <div className="flex max-h-[60vh] flex-col gap-3 overflow-y-auto">
          {placeholders.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("chat:orchestration.editor.testNodeNoVars")}
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              <p className="text-sm font-medium">
                {t("chat:orchestration.editor.testNodeVars")}
              </p>
              {placeholders.map((key) => (
                <div key={key} className="flex flex-col gap-1">
                  <Label className="font-mono text-xs">{key}</Label>
                  <Input
                    className="h-8 font-mono text-xs"
                    value={values[key] ?? ""}
                    onChange={(e) =>
                      setValues((current) => ({
                        ...current,
                        [key]: e.target.value,
                      }))
                    }
                  />
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-col gap-1">
            <Label className="text-xs">
              {t("chat:orchestration.testRun.workspace")}
            </Label>
            <Select
              value={workspaceId === null ? "" : String(workspaceId)}
              onValueChange={(value) => setWorkspaceId(Number(value))}
            >
              <SelectTrigger className="h-8 w-full">
                <SelectValue
                  placeholder={t("chat:orchestration.testRun.selectWorkspace")}
                />
              </SelectTrigger>
              <SelectContent className="rounded-lg border border-border/50 shadow-lg">
                {workspaces.map((ws) => (
                  <SelectItem key={ws.id} value={String(ws.id)}>
                    {ws.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {result && (
            <div className="flex flex-col gap-1 rounded-lg border border-border/50 p-2">
              <p className="text-xs font-medium text-muted-foreground">
                {result.ok
                  ? t("chat:orchestration.editor.testNodeOutput")
                  : t("chat:orchestration.editor.testNodeError")}
              </p>
              {result.ok ? (
                <>
                  {result.fallback && (
                    <TestFallbackNotice fallback={result.fallback} />
                  )}
                  {result.truncated && <TruncatedNotice />}
                  <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap break-all font-mono text-xs text-foreground">
                    {result.output}
                  </pre>
                  {result.errorOutput && (
                    <FailureDetail
                      text={result.errorOutput}
                      label={t("chat:orchestration.trace.deadLetter")}
                    />
                  )}
                </>
              ) : (
                <FailureResult
                  code={result.code}
                  message={result.message}
                  detail={result.detail}
                />
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button
            size="sm"
            className="h-7 px-3"
            disabled={!allFilled || running}
            onClick={() => void handleRun()}
          >
            {running ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Play className="h-4 w-4" />
            )}
            {t("chat:orchestration.editor.testNodeRun")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
