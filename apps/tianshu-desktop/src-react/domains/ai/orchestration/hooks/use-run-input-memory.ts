/**
 * 抽屉的表单态 + 输入记忆的规则（工作流列表第 3 批，设计 §6）。表单态原是抽屉文件里的
 * useDrawerForm——多了一个「用户动过几次」的计数：带出走整份替换、不计入；载入某次运行
 * 的输入算用户动过。
 * 规则：
 * - 带出上次输入，并跟着它走：打开时带——缓存热就直接当初值，缓存冷等数据到了再带；
 *   之后缓存热但已旧（挂载就 ready、带的是旧的）、后台重取带回新的一份时也跟着带。
 *   用户动过表单（改值、换工作空间、载入了某次运行的输入）或选了预设就不带，不盖掉
 *   用户手里的。
 * - 下拉的选中项只在「选中之后用户没再动表单」时成立；动一下就清空。
 * - 存为预设带上当前表单的上送载荷与选中的工作空间；删除只动预设清单。上次输入
 *   不在这里写——主进程在发起运行成功后写。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type {
  GraphInputValue,
  NormalizedInputField,
} from "../api/graph.schema";
import type {
  RunInputSnapshot,
  RunPreset,
  RunPresetsValue,
} from "../api/orchestration.api";
import {
  fieldsOfGraphJson,
  initialValuesOf,
  runInputsOf,
  type RunText,
} from "../lib/graph-run-input";
import {
  PRESET_LIMIT,
  formValuesOf,
  mapRunPresetError,
  newPresetId,
} from "../lib/run-presets";
import {
  runPresetsQueryKey,
  useRunPresets,
  type RunPresetsStatus,
} from "./use-run-presets";

/** 下拉里「上次输入」那一项的选项值 */
export const LAST_INPUT_KEY = "last";
/** 「存为预设」动作项的选项值——不是一组输入，选它打开命名对话框 */
export const PRESET_SAVE_ACTION = "__save__";
/** 「删除当前预设」动作项的选项值——选它打开确认框 */
export const PRESET_DELETE_ACTION = "__delete__";

/** 开着哪个对话框（null = 都没开） */
export type RunPresetDialog = "save" | "delete" | null;

type FormValues = Record<string, GraphInputValue>;

/** 表单态：就是原 useDrawerForm 的返回形状，GraphRunInputForm 直接吃 */
export interface RunInputFormState {
  fields: NormalizedInputField[];
  values: FormValues;
  onValuesChange(next: FormValues): void;
  workspaceId: number | null;
  onWorkspaceIdChange(id: number): void;
}

/** 输入记忆（抽屉左栏的预设下拉与两个对话框吃这个） */
export interface RunInputMemory {
  /** 可用（本地主机且读到了）；不可用时下拉整个不出 */
  visible: boolean;
  /** 下拉的选中项：预设的 id、LAST_INPUT_KEY，或空串（没选中 / 动过之后清空） */
  activeKey: string;
  hasLastInput: boolean;
  presets: RunPreset[];
  /** 预设已满 PRESET_LIMIT 组 */
  limitReached: boolean;
  /** 开着的对话框 */
  dialog: RunPresetDialog;
  /** 选下拉的一项：预设、上次输入，或两个动作哨兵 */
  pick(key: string): void;
  /** 载入某次运行的输入（工作空间原样，可以是 null）；选中项清空，并算用户动过——
   *  之后不再自动带出上次输入 */
  loadInputs(inputs: Record<string, unknown>, workspaceId: number | null): void;
  /** 把当前表单存为一组预设；回 false = 没存上（原因已提示） */
  savePreset(name: string): Promise<boolean>;
  /** 删掉选中的那个预设；回 false = 没删成（原因已提示） */
  deleteActive(): Promise<boolean>;
  closeDialog(): void;
}

// ---- 表单态 ----

type Setter<T> = Dispatch<SetStateAction<T>>;

/** 记忆规则要用的表单句柄：整份替换的两个 setter、编辑次数、把表单标成动过 */
interface RunInputFormHandle {
  form: RunInputFormState;
  setValues: Setter<FormValues>;
  setWorkspaceId: Setter<number | null>;
  /** 用户动过几次；带出是整份替换、不计入（带出跟着上次输入走，见 useRestoreOnReady） */
  editCount: number;
  /** 记一次「用户动过」（载入某次运行的输入时调——之后不再自动带出） */
  markEdited(): void;
}

/** 用户的两个编辑入口与编辑次数：改值计一次；换工作空间时从 null 到第一个不算——
 *  那是表单的 effect 缺省选的，不是用户动的。两个回调引用稳定（换工作空间的那个只随
 *  当前工作空间变）——表单的 effect 以它为依赖 */
interface FormEdits {
  editCount: number;
  /** 记一次「用户动过」（引用稳定） */
  markEdited(): void;
  /** 给 GraphRunInputForm 的两个回调 */
  changes: Pick<RunInputFormState, "onValuesChange" | "onWorkspaceIdChange">;
}

/** 整份替换的两个 setter */
type FormSetters = Pick<RunInputFormHandle, "setValues" | "setWorkspaceId">;

/** 表单初值：缓存里有上次输入（缓存热）就从它起——值与工作空间；没有取缺省与 null */
function formStartOf(
  queryClient: QueryClient,
  graphId: number,
  fields: NormalizedInputField[],
): Pick<RunInputFormState, "values" | "workspaceId"> {
  const stored = queryClient.getQueryData<RunPresetsValue>(
    runPresetsQueryKey(graphId),
  );
  if (!stored?.lastInput) {
    return { values: initialValuesOf(fields), workspaceId: null };
  }
  return {
    values: formValuesOf(fields, stored.lastInput.inputs),
    workspaceId: stored.lastInput.workspaceId,
  };
}

/** 改值：整份换掉，记一次「用户动过」。引用稳定（依赖的两个都稳定） */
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

/** 换工作空间：当前不是 null 才算用户动的（从 null 到第一个是表单的缺省选择） */
function useWorkspaceChange(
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

function useFormEdits(workspaceId: number | null, set: FormSetters): FormEdits {
  const { setValues, setWorkspaceId } = set;
  const [editCount, bump] = useState(0);
  const markEdited = useCallback(() => bump((n) => n + 1), [bump]);
  const onValuesChange = useOnValuesChange(setValues, markEdited);
  const onWorkspaceIdChange = useWorkspaceChange(
    workspaceId,
    setWorkspaceId,
    markEdited,
  );
  return {
    editCount,
    markEdited,
    changes: { onValuesChange, onWorkspaceIdChange },
  };
}

/** 表单态（原 useDrawerForm）+ 编辑次数：字段清单按 graphJson 字符串记忆；初值只算
 *  一次、两个 state 共用这一次读取——缓存里有上次输入就从它起，否则取缺省与 null */
function useRunInputForm(
  graphJson: string,
  graphId: number,
): RunInputFormHandle {
  const queryClient = useQueryClient();
  const fields = useMemo(() => fieldsOfGraphJson(graphJson), [graphJson]);
  const [start] = useState(() => formStartOf(queryClient, graphId, fields));
  const [values, setValues] = useState<FormValues>(start.values);
  const [workspaceId, setWorkspaceId] = useState<number | null>(
    start.workspaceId,
  );
  const { editCount, markEdited, changes } = useFormEdits(workspaceId, {
    setValues,
    setWorkspaceId,
  });
  const form = { fields, values, workspaceId, ...changes };
  return { form, setValues, setWorkspaceId, editCount, markEdited };
}

// ---- 选中项与载入 ----

/** 选中的那一项与选中那一刻的编辑次数：之后用户再动表单，次数对不上就不再选中 */
interface Picked {
  key: string;
  atEdits: number;
}

/** 一份输入快照（上次输入与预设同形） */
type InputSnapshot = Pick<RunInputSnapshot, "inputs" | "workspaceId">;

/** 下拉的选中项与三个把输入换进表单的入口 */
interface Selection {
  /** 选中的 key；没选中、或选中之后用户动过表单，是空串 */
  activeKey: string;
  /** 整份换成快照里的输入与工作空间，并选中 key */
  apply(snapshot: InputSnapshot, key: string): void;
  /** 只改选中项（存好新预设之后选中它——表单里本来就是它的内容） */
  select(key: string): void;
  /** 选中项清空（删掉选中的预设之后） */
  clear(): void;
  /** 载入某次运行的输入（工作空间原样，可以是 null）；选中项清空，并算用户动过——
   *  之后不再自动带出上次输入 */
  loadInputs(inputs: Record<string, unknown>, workspaceId: number | null): void;
}

/** 整份替换表单：值经 formValuesOf 回填（载荷 → 表单态），工作空间原样。不计编辑 */
function replaceForm(
  input: RunInputFormHandle,
  inputs: Record<string, unknown>,
  workspaceId: number | null,
): void {
  input.setValues(formValuesOf(input.form.fields, inputs));
  input.setWorkspaceId(workspaceId);
}

function useSelection(input: RunInputFormHandle): Selection {
  const { editCount } = input;
  const [picked, setPicked] = useState<Picked | null>(null);
  const select = (key: string) => setPicked({ key, atEdits: editCount });
  const clear = () => setPicked(null);
  const apply = (snapshot: InputSnapshot, key: string) => {
    replaceForm(input, snapshot.inputs, snapshot.workspaceId);
    select(key);
  };
  const loadInputs: Selection["loadInputs"] = (inputs, workspaceId) => {
    replaceForm(input, inputs, workspaceId);
    input.markEdited();
    clear();
  };
  const activeKey = picked && picked.atEdits === editCount ? picked.key : "";
  return { activeKey, apply, select, clear, loadInputs };
}

/** 这一拍要不要带出上次输入：数据到了（status ready 且有上次输入）、用户没动过表单
 *  （编辑次数为 0）、表单里不是用户选的预设或载入的别的输入（选中项是空串或「上次
 *  输入」），且上次输入与上一次带出的不是同一份——比的是引用：React Query 默认开结构
 *  共享，重取回来的内容不变时引用不变，同值重取不会再带 */
function shouldRestore(
  status: RunPresetsStatus,
  lastInput: RunInputSnapshot | null,
  editCount: number,
  activeKey: string,
  restored: InputSnapshot | null,
): lastInput is RunInputSnapshot {
  if (status !== "ready" || !lastInput || editCount !== 0) {
    return false;
  }
  const following = activeKey === "" || activeKey === LAST_INPUT_KEY;
  return following && restored !== lastInput;
}

/** 带出上次输入，并跟着它走：打开时带（缓存热就直接当初值，缓存冷等数据到了再带）；
 *  之后缓存热但已旧（挂载就 ready、带的是旧的——抽屉关着的时候在别处跑过一次）、后台
 *  重取带回新的一份时也跟着带，下拉显示的与表单里的始终是同一份。用户动过表单、选了
 *  预设或载入了别的输入就不带（判据见 shouldRestore）。带出不会盖掉用户手里的内容：
 *  编辑次数为 0 且选中的不是预设时，表单里只可能是缺省值或上一次带出的那份 */
function useRestoreOnReady(
  status: RunPresetsStatus,
  lastInput: RunInputSnapshot | null,
  editCount: number,
  activeKey: string,
  apply: Selection["apply"],
): void {
  // 上一次带出的那份快照（null = 还没带过）
  const restored = useRef<InputSnapshot | null>(null);
  useEffect(() => {
    const prev = restored.current;
    if (!shouldRestore(status, lastInput, editCount, activeKey, prev)) {
      return;
    }
    restored.current = lastInput;
    apply(lastInput, LAST_INPUT_KEY);
  }, [status, lastInput, editCount, activeKey, apply]);
}

// ---- 下拉的选项、两个对话框、存与删 ----

type PresetDialogName = Exclude<RunPresetDialog, null>;

/** 记忆的动作部分（usePresetActions 的产出） */
interface PresetActions {
  pick(key: string): void;
  savePreset(name: string): Promise<boolean>;
  deleteActive(): Promise<boolean>;
  dialog: RunPresetDialog;
  closeDialog(): void;
}

/** 存与删的上下文：当前表单、库里的值、保存入口、文案函数、关框 */
interface PresetActionsContext {
  form: RunInputFormState;
  stored: RunPresetsValue;
  savePresets(next: RunPreset[]): Promise<RunPreset[]>;
  t: RunText;
  close(): void;
}

/** 选中项对应的输入快照：「上次输入」或某个预设；都不是（动作哨兵、找不到的键）
 *  是 null */
function snapshotOf(
  key: string,
  stored: RunPresetsValue,
): InputSnapshot | null {
  if (key === LAST_INPUT_KEY) {
    return stored.lastInput;
  }
  return stored.presets.find((p) => p.id === key) ?? null;
}

/** pickInput 的上下文 */
interface PickContext {
  stored: RunPresetsValue;
  selection: Pick<Selection, "activeKey" | "apply">;
  open(name: PresetDialogName): void;
}

/** 选下拉的一项：两个动作哨兵各开一个对话框——删除只在选中的是预设时才开；
 *  「上次输入」与预设把输入载入表单；其余键不动 */
function pickInput(key: string, ctx: PickContext): void {
  const { stored, selection, open } = ctx;
  if (key === PRESET_SAVE_ACTION) {
    open("save");
    return;
  }
  if (key === PRESET_DELETE_ACTION) {
    const isPreset = stored.presets.some((p) => p.id === selection.activeKey);
    if (isPreset) {
      open("delete");
    }
    return;
  }
  const snapshot = snapshotOf(key, stored);
  if (snapshot) {
    selection.apply(snapshot, key);
  }
}

/** 当前表单 → 一组新预设（上送载荷 + 选中的工作空间）；工作空间没选成不了预设 */
function presetOf(form: RunInputFormState, name: string): RunPreset | null {
  const { workspaceId } = form;
  if (workspaceId === null) {
    return null;
  }
  return {
    id: newPresetId(),
    name,
    inputs: runInputsOf(form.fields, form.values),
    workspaceId,
  };
}

/** 保存预设清单并交代结局：存上了提示、关框、做 onSaved（选中项怎么变）；没存上
 *  提示原因、对话框留着。回是否存上了 */
async function persist(
  ctx: PresetActionsContext,
  next: RunPreset[],
  successMessage: string,
  onSaved: () => void,
): Promise<boolean> {
  try {
    await ctx.savePresets(next);
  } catch (e) {
    toast.error(mapRunPresetError(e, ctx.t));
    return false;
  }
  toast.success(successMessage);
  ctx.close();
  onSaved();
  return true;
}

/** 存为预设：工作空间没选不调保存（提示先选）；存上了选中新预设 */
async function savePresetAs(
  ctx: PresetActionsContext,
  name: string,
  select: (key: string) => void,
): Promise<boolean> {
  const preset = presetOf(ctx.form, name);
  if (!preset) {
    toast.error(ctx.t("chat:orchestration.testRun.selectWorkspace"));
    return false;
  }
  const message = ctx.t("chat:orchestration.drawer.presetSaved", { name });
  return persist(ctx, [...ctx.stored.presets, preset], message, () =>
    select(preset.id),
  );
}

/** 删掉选中的预设：只动预设清单（去掉它再存一遍）；删成了选中项清空。选中的不是
 *  预设时什么都不做（确认框本就只在这时才开） */
async function deletePresetOf(
  ctx: PresetActionsContext,
  activeKey: string,
  clear: () => void,
): Promise<boolean> {
  const target = ctx.stored.presets.find((p) => p.id === activeKey);
  if (!target) {
    return false;
  }
  const rest = ctx.stored.presets.filter((p) => p.id !== target.id);
  const message = ctx.t("chat:orchestration.drawer.presetDeleted", {
    name: target.name,
  });
  return persist(ctx, rest, message, clear);
}

/** 记忆的动作部分：两个对话框的开合、选一项、存与删（带出在 useRestoreOnReady，
 *  载入在 useSelection） */
function usePresetActions(
  base: Omit<PresetActionsContext, "close">,
  selection: Selection,
): PresetActions {
  const [dialog, setDialog] = useState<RunPresetDialog>(null);
  const closeDialog = () => setDialog(null);
  const ctx: PresetActionsContext = { ...base, close: closeDialog };
  const pick = (key: string) =>
    pickInput(key, { stored: ctx.stored, selection, open: setDialog });
  const savePreset = (name: string) =>
    savePresetAs(ctx, name, selection.select);
  const deleteActive = () =>
    deletePresetOf(ctx, selection.activeKey, selection.clear);
  return { pick, savePreset, deleteActive, dialog, closeDialog };
}

/** 把库里的值、选中项与动作拼成对外的一个对象（纯组装） */
function memoryOf(
  status: RunPresetsStatus,
  stored: RunPresetsValue,
  selection: Selection,
  actions: PresetActions,
): RunInputMemory {
  return {
    visible: status === "ready",
    hasLastInput: stored.lastInput !== null,
    presets: stored.presets,
    limitReached: stored.presets.length >= PRESET_LIMIT,
    activeKey: selection.activeKey,
    loadInputs: selection.loadInputs,
    ...actions,
  };
}

/** 抽屉左栏的表单态 + 输入记忆：表单只算一次初值，记忆在数据到了之后才可用
 *  （带出的时序见 useRestoreOnReady） */
export function useRunInputMemory(
  graphId: number,
  graphJson: string,
): { form: RunInputFormState; memory: RunInputMemory } {
  const input = useRunInputForm(graphJson, graphId);
  const { status, presets: stored, savePresets } = useRunPresets(graphId);
  const { t } = useTranslation(["chat"]);
  const selection = useSelection(input);
  const { activeKey, apply } = selection;
  const { form, editCount } = input;
  useRestoreOnReady(status, stored.lastInput, editCount, activeKey, apply);
  const actions = usePresetActions({ form, stored, savePresets, t }, selection);
  const memory = memoryOf(status, stored, selection, actions);
  return { form, memory };
}
