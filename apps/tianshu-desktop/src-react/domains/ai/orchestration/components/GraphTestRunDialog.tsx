// src-react/domains/ai/orchestration/components/GraphTestRunDialog.tsx
/** 试运行弹窗(spec §5 手动触发)：inputSchema 变量表单 + workspace
 * 下拉(共享 ["workspaces"] 缓存)→ GraphApi.runTest 触发即返回；编辑器传
 * 当前草稿 draftJson（试改后的图），列表页传库内已存 graphJson；错误映射
 * GRAPH_ALREADY_RUNNING/WORKSPACE_NOT_FOUND/兜底 failed。
 * typed 输入（切片 D）：fields（parseInputSchema 归一）按类型分流控件——
 * number 用 type=number、enum 用 Select、boolean 用 Switch、date 用日期
 * 控件（均项目既有组件零新依赖），default 预填；required 缺值禁跑（入口
 * 侧 runTest 归一双保险）。legacy variables（纯名称）按 string 字段兜底。
 * json（2026-11-05）：多行文本域编辑紧凑 JSON 文本，required 判满须可
 * parse 为容器（标量/非法禁跑），提交 parse 为容器原生值上送。
 * onStarted（触发成功即切历史）：runTest 成功后随关弹窗回调——列表页
 * 据此直接弹运行历史（running 徽标 + 收尾事件自动刷新，供结果查看）；
 * 编辑器调用点不传，行为不变。
 * 表单共用（工作流列表第 2 批）：变量表单与工作空间下拉抽成受控的
 * GraphRunInputForm，判满 / 缺省值 / 载荷构造与错误分流分别在
 * lib/graph-run-input、lib/run-test-error——列表页的运行抽屉共用同一份；
 * 弹窗自身只留状态与提交。 */
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { GraphApi } from "../api/orchestration.api";
import type {
  GraphInputValue,
  NormalizedInputField,
} from "../api/graph.schema";
import {
  initialValuesOf,
  inputsComplete,
  resolvedFieldsOf,
  runInputsOf,
} from "../lib/graph-run-input";
import { mapRunTestError } from "../lib/run-test-error";
import { GraphRunInputForm } from "./graph-run-input-form";

/** 弹窗的表单态（变量值 + 选中的工作空间）：打开时、打开期间字段清单变了，
 *  都回到缺省（default 预填 + 工作空间清空，再由表单缺省选第一个）。重置放在
 *  渲染期间做（React「按上一个 prop 调整状态」的写法），不放进 effect：表单
 *  那头「没选就选第一个」是 passive effect，重置若也是 effect，两者一旦落到
 *  同一轮 commit，子组件的先跑、刚选上的工作空间随即被重置盖回 null 且不再
 *  触发。此前没出事只是因为 Radix Portal 晚一轮才挂内容——这里不依赖它：
 *  渲染期间重置总是先于表单的 effect 落定，与表单何时挂载、缓存冷热无关 */
function useRunFormState(open: boolean, resolved: NormalizedInputField[]) {
  const [values, setValues] = useState<Record<string, GraphInputValue>>(() =>
    initialValuesOf(resolved),
  );
  const [workspaceId, setWorkspaceId] = useState<number | null>(null);
  const [seen, setSeen] = useState({ open, resolved });
  if (seen.open !== open || seen.resolved !== resolved) {
    setSeen({ open, resolved });
    if (open) {
      setValues(initialValuesOf(resolved));
      setWorkspaceId(null);
    }
  }
  return { values, setValues, workspaceId, setWorkspaceId };
}

export default function GraphTestRunDialog({
  graphId,
  draftJson,
  variables,
  fields,
  open,
  onOpenChange,
  onStarted,
}: {
  graphId: number;
  draftJson: string;
  /** legacy 纯名称清单（按 string 字段兜底；fields 缺席时生效） */
  variables?: string[];
  /** typed 字段清单（parseInputSchema 归一产物；与 variables 二选一） */
  fields?: NormalizedInputField[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 触发成功回调（列表页切运行历史弹窗用；缺席不影响既有行为） */
  onStarted?: () => void;
}) {
  const { t } = useTranslation(["chat"]);
  const queryClient = useQueryClient();
  const resolved = useMemo(
    () => resolvedFieldsOf(fields, variables),
    [fields, variables],
  );
  const { values, setValues, workspaceId, setWorkspaceId } = useRunFormState(
    open,
    resolved,
  );
  const [running, setRunning] = useState(false);

  const allFilled = inputsComplete(resolved, values, workspaceId);

  async function handleRun() {
    if (!allFilled || workspaceId === null) {
      return;
    }
    const inputs = runInputsOf(resolved, values);
    setRunning(true);
    try {
      await GraphApi.runTest(graphId, inputs, workspaceId, draftJson);
      toast.success(t("chat:orchestration.testRun.started"));
      onOpenChange(false);
      onStarted?.();
      await queryClient.invalidateQueries({ queryKey: ["orchestration"] });
    } catch (e) {
      toast.error(mapRunTestError(e, t));
    } finally {
      setRunning(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border border-border/50 rounded-lg shadow-lg">
        <DialogHeader>
          <DialogTitle>{t("chat:orchestration.testRun.title")}</DialogTitle>
        </DialogHeader>
        <GraphRunInputForm
          fields={resolved}
          values={values}
          onValuesChange={setValues}
          workspaceId={workspaceId}
          onWorkspaceIdChange={setWorkspaceId}
        />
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
            {t("chat:orchestration.testRun.button")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
