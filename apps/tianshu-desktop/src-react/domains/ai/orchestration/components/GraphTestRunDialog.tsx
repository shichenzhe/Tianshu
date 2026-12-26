// src-react/domains/ai/orchestration/components/GraphTestRunDialog.tsx
/** 试运行弹窗(spec §5 手动触发)：inputSchema 变量表单 + workspace
 * 下拉(共享 ["workspaces"] 缓存)→ GraphApi.runTest 发起即返回（不等运行
 * 结束——回包在运行行创建之后）；编辑器传当前草稿 draftJson（试改后的
 * 图）；错误映射 GRAPH_ALREADY_RUNNING/WORKSPACE_NOT_FOUND/兜底 failed。
 * typed 输入（切片 D）：fields（parseInputSchema 归一）按类型分流控件——
 * number 用 type=number、enum 用 Select、boolean 用 Switch、date 用日期
 * 控件（均项目既有组件零新依赖），default 预填；required 缺值禁跑（入口
 * 侧 runTest 归一双保险）。legacy variables（纯名称）按 string 字段兜底。
 * json（2026-11-05）：多行文本域编辑紧凑 JSON 文本，required 判满须可
 * parse 为容器（标量/非法禁跑），提交 parse 为容器原生值上送。
 * 表单共用（工作流列表第 2 批）：变量表单与工作空间下拉抽成受控的
 * GraphRunInputForm，判满 / 缺省值 / 载荷构造与错误分流分别在
 * lib/graph-run-input、lib/run-test-error——列表页的运行抽屉共用同一份；
 * 弹窗自身只留状态与提交。
 * 输入记忆（工作流列表第 3 批）：打开时带出上次输入——缓存热就直接当初值，
 * 缓存冷等数据到了再带，用户已经动过表单就不带；远程主机或读取失败时没有
 * 上次输入，照旧从缺省值起。上次输入由主进程在发起运行成功后记，这里发起
 * 成功后重取它。 */
import {
  useCallback,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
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
import { GraphApi, type RunInputSnapshot } from "../api/orchestration.api";
import type { NormalizedInputField } from "../api/graph.schema";
import { runPresetsQueryKey, useRunPresets } from "../hooks/use-run-presets";
import {
  inputsComplete,
  resolvedFieldsOf,
  runInputsOf,
} from "../lib/graph-run-input";
import { formValuesOf } from "../lib/run-presets";
import { mapRunTestError } from "../lib/run-test-error";
import {
  GraphRunInputForm,
  type GraphRunInputFormProps,
} from "./graph-run-input-form";

type FormValues = GraphRunInputFormProps["values"];
type Setter<T> = Dispatch<SetStateAction<T>>;

/** 弹窗的表单态：GraphRunInputForm 除 fields 之外的四个属性 */
type RunFormState = Omit<GraphRunInputFormProps, "fields">;

/** 一份输入给表单的起点：值与工作空间 */
type FormStart = Pick<RunFormState, "values" | "workspaceId">;

/** 上一拍看到的三个入参：打开与否、字段清单、上次输入——变没变决定这一拍
 *  要不要重置 */
type Seen = {
  open: boolean;
  resolved: NormalizedInputField[];
  lastInput: RunInputSnapshot | null | undefined;
};

/** 两个值的 state 与整份替换的入口 */
interface FormValuesState extends FormStart {
  setValues: Setter<FormValues>;
  setWorkspaceId: Setter<number | null>;
  /** 整份换上另一个起点（只在渲染期间同步调，引用不必稳定） */
  reset(next: FormStart): void;
}

/** 表单从一份输入起：值经 formValuesOf 回填（载荷 → 表单态），工作空间原样；
 *  没有输入（null / undefined）就是缺省值 + 工作空间 null。初值与重置都走它 */
function formStartOf(
  resolved: NormalizedInputField[],
  lastInput: RunInputSnapshot | null | undefined,
): FormStart {
  return {
    values: formValuesOf(resolved, lastInput?.inputs),
    workspaceId: lastInput?.workspaceId ?? null,
  };
}

/** 这一拍要不要重置：打开与否、字段清单变了照旧重置；只有上次输入变了（缓存
 *  冷、数据晚到，或开着的时候别处跑过一次）时，用户没动过表单才重置——动过
 *  就不盖掉用户手里的 */
function shouldResetForm(seen: Seen, now: Seen, edited: boolean): boolean {
  if (seen.open !== now.open || seen.resolved !== now.resolved) {
    return true;
  }
  return seen.lastInput !== now.lastInput && !edited;
}

/** 两个值的 state：初值只算一次、缓存里有上次输入就从它起 */
function useFormValues(
  resolved: NormalizedInputField[],
  lastInput: RunInputSnapshot | null | undefined,
): FormValuesState {
  const [start] = useState<FormStart>(() => formStartOf(resolved, lastInput));
  const [values, setValues] = useState<FormValues>(start.values);
  const [workspaceId, setWorkspaceId] = useState<number | null>(
    start.workspaceId,
  );
  const reset = (next: FormStart) => {
    setValues(next.values);
    setWorkspaceId(next.workspaceId);
  };
  return { values, workspaceId, setValues, setWorkspaceId, reset };
}

/** 「用户动过」与渲染期间的重置（为什么不放进 effect 见 useRunFormState）：
 *  该重置的这一拍记下三个入参、清掉「动过」，打开着就整份换上这一拍的上次
 *  输入（没有就是缺省）。回「记一次用户动过」（引用稳定） */
function useSeenReset(now: Seen, reset: (next: FormStart) => void): () => void {
  const [seen, setSeen] = useState<Seen>(now);
  const [edited, setEdited] = useState(false);
  if (shouldResetForm(seen, now, edited)) {
    setSeen(now);
    setEdited(false);
    if (now.open) {
      reset(formStartOf(now.resolved, now.lastInput));
    }
  }
  return useCallback(() => setEdited(true), []);
}

/** 改值：整份换掉，记一次「用户动过」。引用稳定 */
function useOnValuesChange(
  setValues: Setter<FormValues>,
  markEdited: () => void,
): (next: FormValues) => void {
  return useCallback(
    (next: FormValues) => {
      setValues(next);
      markEdited();
    },
    [setValues, markEdited],
  );
}

/** 换工作空间：当前不是 null 才算用户动的（从 null 到第一个是表单的缺省选择）。
 *  引用稳定——表单的 effect 以它为依赖 */
function useOnWorkspaceIdChange(
  workspaceId: number | null,
  setWorkspaceId: Setter<number | null>,
  markEdited: () => void,
): (id: number) => void {
  return useCallback(
    (id: number) => {
      if (workspaceId !== null) {
        markEdited();
      }
      setWorkspaceId(id);
    },
    [workspaceId, setWorkspaceId, markEdited],
  );
}

/** 给表单的两个回调（引用稳定） */
function useFormChanges(
  form: FormValuesState,
  markEdited: () => void,
): Pick<RunFormState, "onValuesChange" | "onWorkspaceIdChange"> {
  const onValuesChange = useOnValuesChange(form.setValues, markEdited);
  const onWorkspaceIdChange = useOnWorkspaceIdChange(
    form.workspaceId,
    form.setWorkspaceId,
    markEdited,
  );
  return { onValuesChange, onWorkspaceIdChange };
}

/** 弹窗的表单态（变量值 + 选中的工作空间）：打开时、打开期间字段清单变了，
 *  都回到起点——起点是上次输入（值回填、工作空间原样），没有上次输入是缺省
 *  （default 预填 + 工作空间清空，再由表单缺省选第一个）；只有上次输入变了时，
 *  用户没动过表单才跟着换（缓存冷、数据晚到）。重置放在渲染期间做（React「按
 *  上一个 prop 调整状态」的写法），不放进 effect：表单那头「没选就选第一个」是
 *  passive effect，重置若也是 effect，两者一旦落到同一轮 commit，子组件的先跑、
 *  刚选上的工作空间随即被重置盖回 null 且不再触发。此前没出事只是因为 Radix
 *  Portal 晚一轮才挂内容——这里不依赖它：渲染期间重置总是先于表单的 effect
 *  落定，与表单何时挂载、缓存冷热无关 */
function useRunFormState(
  open: boolean,
  resolved: NormalizedInputField[],
  lastInput: RunInputSnapshot | null | undefined,
): RunFormState {
  const form = useFormValues(resolved, lastInput);
  const markEdited = useSeenReset({ open, resolved, lastInput }, form.reset);
  const changes = useFormChanges(form, markEdited);
  return { values: form.values, workspaceId: form.workspaceId, ...changes };
}

export default function GraphTestRunDialog({
  graphId,
  draftJson,
  variables,
  fields,
  open,
  onOpenChange,
}: {
  graphId: number;
  draftJson: string;
  /** legacy 纯名称清单（按 string 字段兜底；fields 缺席时生效） */
  variables?: string[];
  /** typed 字段清单（parseInputSchema 归一产物；与 variables 二选一） */
  fields?: NormalizedInputField[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation(["chat"]);
  const queryClient = useQueryClient();
  const resolved = useMemo(
    () => resolvedFieldsOf(fields, variables),
    [fields, variables],
  );
  const { presets } = useRunPresets(graphId);
  const form = useRunFormState(open, resolved, presets.lastInput);
  const { values, workspaceId } = form;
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
      await queryClient.invalidateQueries({ queryKey: ["orchestration"] });
      void queryClient.invalidateQueries({
        queryKey: runPresetsQueryKey(graphId),
      });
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
        <GraphRunInputForm fields={resolved} {...form} />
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
