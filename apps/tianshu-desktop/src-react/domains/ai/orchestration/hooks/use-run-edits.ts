/**
 * 运行输入表单「什么算用户动过」（工作流列表第 3 批）：编辑器的试运行弹窗
 * （GraphTestRunDialog）与列表页的运行抽屉（use-run-input-memory）共用同一条
 * 规则——这是两个入口带出上次输入的行为一致的前提。规则：
 * - 改值计一次「用户动过」。
 * - 换工作空间时从 null 到第一个不算——那是表单的 effect 缺省选的，不是用户
 *   动的；之后的更换才算。
 * - 「载入某次运行的输入」算用户动过，由调用方经 markEdited 记一次（载入是整份
 *   替换、不经两个回调）。
 * - 带出上次输入是整份替换、不计入；关掉再打开、字段清单变了这类整份重置，由
 *   调用方在重置的那一拍经 resetEdits 清零。
 * 两个回调引用稳定（换工作空间的那个只随当前工作空间变）——表单的 effect 以它
 * 为依赖。
 */
import { useCallback, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { GraphRunInputFormProps } from "../components/graph-run-input-form";

type FormValues = GraphRunInputFormProps["values"];
type Setter<T> = Dispatch<SetStateAction<T>>;

/** 两个值的 setter（整份替换也经它们） */
export interface RunFormSetters {
  setValues: Setter<FormValues>;
  setWorkspaceId: Setter<number | null>;
}

/** 编辑次数、给表单的两个回调、记一次与清零 */
export interface RunEdits extends Pick<
  GraphRunInputFormProps,
  "onValuesChange" | "onWorkspaceIdChange"
> {
  /** 用户动过几次（规则见文件头） */
  editCount: number;
  /** 记一次「用户动过」（引用稳定）——载入某次运行的输入时调 */
  markEdited(): void;
  /** 清零（引用稳定）——表单整份重置的那一拍调 */
  resetEdits(): void;
}

/** 改值：整份换掉，记一次「用户动过」。引用稳定（依赖的两个都稳定） */
function useOnValuesChange(
  setValues: Setter<FormValues>,
  markEdited: () => void,
): RunEdits["onValuesChange"] {
  return useCallback(
    (next: FormValues) => {
      setValues(next);
      markEdited();
    },
    [setValues, markEdited],
  );
}

/** 换工作空间：当前不是 null 才算用户动的（从 null 到第一个是表单的缺省选择） */
function useOnWorkspaceIdChange(
  workspaceId: number | null,
  setWorkspaceId: Setter<number | null>,
  markEdited: () => void,
): RunEdits["onWorkspaceIdChange"] {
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

/** 给表单的两个回调 */
function useFormChanges(
  workspaceId: number | null,
  set: RunFormSetters,
  markEdited: () => void,
): Pick<RunEdits, "onValuesChange" | "onWorkspaceIdChange"> {
  const onValuesChange = useOnValuesChange(set.setValues, markEdited);
  const onWorkspaceIdChange = useOnWorkspaceIdChange(
    workspaceId,
    set.setWorkspaceId,
    markEdited,
  );
  return { onValuesChange, onWorkspaceIdChange };
}

/** 编辑次数与给表单的两个回调（规则见文件头） */
export function useRunEdits(
  workspaceId: number | null,
  set: RunFormSetters,
): RunEdits {
  const [editCount, setEditCount] = useState(0);
  const markEdited = useCallback(() => setEditCount((n) => n + 1), []);
  const resetEdits = useCallback(() => setEditCount(0), []);
  const changes = useFormChanges(workspaceId, set, markEdited);
  return { editCount, ...changes, markEdited, resetEdits };
}
