/**
 * useGraphRun（工作流列表第 2 批）：运行抽屉怎么跟住一次运行——跟踪中的运行 id、
 * 运行记录与节点行两个查询、发起 / 中断 / 续跑，以及一条改跟规则。五件事：
 * 1. 打开时跟踪谁由调用方定（initialRunId 取 lib/run-progress 的 trackOnOpen）——
 *    本 hook 不看「最近运行」，只跟给定的那一次；没跟踪（null）时两个查询都不取；
 * 2. 运行结束靠 app 级失效（src-react/lib/query-invalidate-events.ts：本地
 *    graphs-changed、远程 graph.run.updated 都重取 ["automation","run"] 前缀），这里
 *    不另订阅。节点行的键 ["orchestration","runNodes"] 只被本地那次的
 *    ["orchestration"] 前缀失效带到、远程的失效面不含它，所以运行结束后由这里重取
 *    一次——运行中取到的行不完整（只含已完成的节点），结束后要拿它取最终输出；
 *    本图的运行列表 ["orchestration","runs"] 同理，跟踪的运行换了或跑完后由这里
 *    重取（抽屉的「最近运行」段；为什么不放 app 级见 useRunsListRefetch）；
 * 3. 改跟规则：跟踪中的运行在等审批（interrupted）时，本图出现了另一个 runId 的
 *    新运行（通过 / 拒绝之后接着跑的那次）就改跟它；其余情况不换——包括刚点了历史行、
 *    新记录还没到的时候（那时的记录快照仍是旧的挂起运行）。
 * 4. 发起成功后重取一次输入记忆（工作流列表第 3 批）：主进程在发起成功后把这次输入
 *    记成了上次输入；它的键 ["graphRunPresets", graphId] 不在 orchestration 前缀下
 *    （见 use-run-presets 头注释），别的失效带不到它。
 * 5. 从断点续跑（工作流列表第 3 批）：跟踪中的失败运行可续跑，成功后改跟返回的新运行。
 *    改跟会经 useRunsListRefetch（跟踪的运行换了）带动最近运行表重取，所以续跑这边
 *    不用另加失效；被拒时提示映射后的原因，跟踪的不变。
 * 节点事件的订阅见 use-graph-run-events.ts，缓冲与各条判定的纯函数见 lib/run-progress.ts。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type Dispatch,
} from "react";
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { AutomationRunDetail } from "@tianshu/protocol";
import { AutomationApi } from "@/domains/ai/automation/api/automation.api";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { GraphApi, type GraphRunNodeRow } from "../api/orchestration.api";
import type { RunText } from "../lib/graph-run-input";
import {
  applyNodeEvent,
  EMPTY_RUN_PROGRESS,
  isAbortableRun,
  liveStatusOf,
  newestTopLevelRun,
  type NodeRunStatus,
  type RunNodeEvent,
} from "../lib/run-progress";
import {
  isAlreadyRunningError,
  mapResumeError,
  mapRunTestError,
} from "../lib/run-test-error";
import { useGraphRunEvents } from "./use-graph-run-events";
import { runPresetsQueryKey } from "./use-run-presets";

/** useGraphRun 的返回值 */
export interface GraphRunTracker {
  /** 跟踪中的运行 id（null = 没有跟踪任何运行） */
  runId: number | null;
  /** 跟踪中的运行记录（没跟踪，或还在读取时是 undefined） */
  run: AutomationRunDetail | undefined;
  /** 跟踪中的运行记录还在读取 */
  loading: boolean;
  /** 运行记录读取失败的原因（已经 mapIpcError 映射） */
  loadError: string | undefined;
  /** 跟踪中的运行在运行中 */
  running: boolean;
  /** 在途的是不带任务的手工运行（试运行或续跑）：运行按钮禁用，出「中断运行」 */
  abortable: boolean;
  /** 正在发起（runTest 还没回包） */
  starting: boolean;
  /** 中断请求在途 */
  aborting: boolean;
  /** 续跑请求在途 */
  resuming: boolean;
  /** 跟踪中的运行的实时节点状态（事件按 runId 缓冲后取这一组） */
  live: Record<string, NodeRunStatus>;
  /** 跟踪中的运行的节点行（打开之前就完成的节点；结束后取最终输出） */
  nodeRows: GraphRunNodeRow[] | undefined;
  /** 发起库内已存版本的运行（不带草稿）：成功后跟踪返回的 runId；被拒时提示原因，
   *  GRAPH_ALREADY_RUNNING 另取最新一条来跟 */
  start: (
    inputs: Record<string, unknown>,
    workspaceId: number,
  ) => Promise<void>;
  /** 中断在途的手工运行（试运行或续跑） */
  abort: () => Promise<void>;
  /** 从断点续跑跟踪中的失败运行：成功后改为跟踪接着跑的那一次；被拒时提示原因 */
  resume: (runId: number) => Promise<void>;
  /** 改为跟踪某一次运行（最近运行表点行） */
  track: (runId: number) => void;
}

/** GraphRunTracker 里跟着运行记录走的一组（useTrackedRun 的返回） */
type TrackedRun = Pick<
  GraphRunTracker,
  "run" | "loading" | "loadError" | "running" | "abortable" | "nodeRows"
>;

/** GraphRunTracker 里发起 / 中断 / 续跑的一组（useRunActions 的返回） */
type RunActions = Pick<
  GraphRunTracker,
  "starting" | "aborting" | "resuming" | "start" | "abort" | "resume"
>;

/** 跟踪一次运行：initialRunId 是打开时跟的那一次（调用方取 lib/run-progress 的
 *  trackOnOpen），没有跟踪任何运行时传 null。三条规则见文件头注释 */
export function useGraphRun(
  graphId: number,
  initialRunId: number | null,
): GraphRunTracker {
  const [runId, handle] = useRunIdHandle(initialRunId);
  const tracked = useTrackedRun(runId);
  useRunsListRefetch(graphId, runId, tracked.run?.status);
  const live = useRunProgress(graphId, runId, handle, tracked.run);
  const actions = useRunActions(graphId, handle);
  return trackerOf(runId, tracked, live, actions, handle.track);
}

/** 把几块拼成对外的一个对象（纯组装）：跟踪的 id、记录一组、实时状态、动作一组 */
function trackerOf(
  runId: number | null,
  tracked: TrackedRun,
  live: Record<string, NodeRunStatus>,
  actions: RunActions,
  track: GraphRunTracker["track"],
): GraphRunTracker {
  return {
    ...tracked,
    ...actions,
    runId,
    live,
    track,
  };
}

// ---- 跟踪中的 runId ----

/** 跟踪中的 runId 的句柄（引用稳定）：track 同步写 ref——渲染之外（事件回调的
 *  改跟规则、取最新一条来跟）读到的也必须是最新值，不能等下一次渲染 */
interface RunIdHandle {
  /** 改为跟踪某一次运行 */
  track: (runId: number) => void;
  /** 当前跟踪的 runId（给渲染之外读） */
  currentRunId: () => number | null;
}

/** 跟踪中的 runId：值给渲染用，句柄给动作与事件回调用 */
function useRunIdHandle(initial: number | null): [number | null, RunIdHandle] {
  const [runId, setRunId] = useState(initial);
  const latest = useRef(initial);
  const handle = useMemo<RunIdHandle>(
    () => ({
      track: (next) => {
        latest.current = next;
        setRunId(next);
      },
      currentRunId: () => latest.current,
    }),
    // setRunId 引用稳定；latest 是 ref
    [],
  );
  return [runId, handle];
}

// ---- 跟踪中的运行：记录与节点行 ----

/** 跟踪中的运行：记录与节点行两个查询，以及跟着记录走的两个标记 */
function useTrackedRun(runId: number | null): TrackedRun {
  const record = useRunRecord(runId);
  const nodeRows = useRunNodeRows(runId, record.run?.status);
  const { run } = record;
  return {
    ...record,
    running: run?.status === "running",
    abortable: isAbortableRun(run),
    nodeRows,
  };
}

/** 运行记录（runId 为 null 时不取）；读取失败不重试，原因经 mapIpcError 映射。
 *  跑完后的刷新不在这里——靠 app 级失效重取同一个键 */
function useRunRecord(
  runId: number | null,
): Pick<GraphRunTracker, "run" | "loading" | "loadError"> {
  const query = useQuery({
    queryKey: ["automation", "run", runId],
    queryFn: () => AutomationApi.runById(runId!),
    enabled: runId !== null,
    retry: false,
  });
  return {
    run: query.data,
    loading: runId !== null && query.isPending,
    loadError: query.error ? mapIpcError(query.error) : undefined,
  };
}

/** 节点行（runId 为 null 时不取）：打开之前就完成的节点 */
function useRunNodeRows(
  runId: number | null,
  status: string | undefined,
): GraphRunNodeRow[] | undefined {
  const query = useQuery({
    queryKey: ["orchestration", "runNodes", runId],
    queryFn: () => GraphApi.runNodes(runId!),
    enabled: runId !== null,
  });
  useNodesRefetch(runId, status);
  return query.data;
}

/** 节点行重取：同一次运行的状态从运行中变成别的之后，失效它的节点行一次（头注释 2） */
function useNodesRefetch(
  runId: number | null,
  status: string | undefined,
): void {
  const queryClient = useQueryClient();
  const seen = useRef({ runId, status });
  useEffect(() => {
    const before = seen.current;
    seen.current = { runId, status };
    if (finishedSince(before, runId, status)) {
      void queryClient.invalidateQueries({
        queryKey: ["orchestration", "runNodes", runId],
      });
    }
  }, [runId, status, queryClient]);
}

/** 上次看到的是这次运行还在运行中，这次已经拿到了别的状态（跑完了） */
function finishedSince(
  before: { runId: number | null; status: string | undefined },
  runId: number | null,
  status: string | undefined,
): boolean {
  return (
    before.runId === runId &&
    before.status === "running" &&
    status !== undefined &&
    status !== "running"
  );
}

/** 最近运行表该重取了：跟踪的运行换了（发起 / 改跟），或同一次运行从运行中跑完了；
 *  没跟踪任何运行不算 */
function runsListStaleSince(
  before: { runId: number | null; status: string | undefined },
  runId: number | null,
  status: string | undefined,
): boolean {
  return (
    runId !== null &&
    (before.runId !== runId || finishedSince(before, runId, status))
  );
}

/** 最近运行表重取（抽屉的「最近运行」段）：跟踪的运行换了或跑完了，失效本图的运行
 *  列表一次。放在这里而不是加进 app 级失效（query-invalidate-events）：那条对每个
 *  节点事件都触发——远程的 graph.run.updated 逐节点发，加进去运行列表就变成逐节点
 *  重取；而远程的 app 级失效只带 ["automation","run"] 前缀，抽屉开着时这段看不到
 *  新发起的运行、也看不到它跑完。本地 graphs-changed 已失效整个 ["orchestration"]
 *  前缀，这里会多重取（发起、结束各一次），无害 */
function useRunsListRefetch(
  graphId: number,
  runId: number | null,
  status: string | undefined,
): void {
  const queryClient = useQueryClient();
  const seen = useRef({ runId, status });
  useEffect(() => {
    const before = seen.current;
    seen.current = { runId, status };
    if (runsListStaleSince(before, runId, status)) {
      void queryClient.invalidateQueries({
        queryKey: ["orchestration", "runs", graphId],
      });
    }
  }, [graphId, runId, status, queryClient]);
}

// ---- 实时节点状态 ----

/** 事件缓冲：按 runId 分组（首节点的推送常早于拿到 runId），live 取跟踪中的那一次 */
function useRunProgress(
  graphId: number,
  runId: number | null,
  handle: RunIdHandle,
  run: AutomationRunDetail | undefined,
): Record<string, NodeRunStatus> {
  const [progress, dispatch] = useReducer(applyNodeEvent, EMPTY_RUN_PROGRESS);
  const onNode = useNodeReceiver(dispatch, handle, run);
  useGraphRunEvents(graphId, onNode);
  // liveStatusOf 对 null / 未知 runId 每次返回新的空对象：按 progress 与 runId 记忆，
  // 下游把它放进依赖数组不会每次渲染都重建
  return useMemo(() => liveStatusOf(progress, runId), [progress, runId]);
}

/** 节点事件的回调（引用稳定——订阅只建一次）：事件进缓冲；改跟规则（头注释 3）
 *  ——跟踪中的运行在等审批时，来了另一个 runId 的事件就改跟它 */
function useNodeReceiver(
  dispatch: Dispatch<RunNodeEvent>,
  handle: RunIdHandle,
  run: AutomationRunDetail | undefined,
): (event: RunNodeEvent) => void {
  const { track, currentRunId } = handle;
  const runRef = useLatest(run);
  return useCallback(
    (event: RunNodeEvent) => {
      dispatch(event);
      if (shouldRetrack(runRef.current, event.runId, currentRunId())) {
        track(event.runId);
      }
    },
    [currentRunId, dispatch, track],
  );
}

/** 改跟规则：跟踪中的运行在等审批（interrupted），且这条事件属于另一次运行。记录
 *  快照必须就是当前跟踪的那一次：刚点了历史行、新记录还没到时快照仍是旧的挂起
 *  运行，这时不改跟，否则会冲掉用户的选择 */
function shouldRetrack(
  run: AutomationRunDetail | undefined,
  eventRunId: number,
  currentRunId: number | null,
): boolean {
  return (
    run?.status === "interrupted" &&
    run.id === currentRunId &&
    eventRunId !== currentRunId
  );
}

/** 最新值的只读快照：每个渲染之后同步一次，给渲染之外（事件回调）读 */
function useLatest<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  });
  return ref;
}

// ---- 发起 / 中断 / 续跑 ----

/** 发起试运行的上下文：图、文案函数、跟踪中的 runId 的句柄、查询缓存（发起成功后
 *  重取输入记忆） */
interface LaunchContext {
  graphId: number;
  t: RunText;
  handle: RunIdHandle;
  queryClient: QueryClient;
}

/** 发起 / 中断 / 续跑一组 */
function useRunActions(graphId: number, handle: RunIdHandle): RunActions {
  const start = useRunStart(graphId, handle);
  const abort = useRunAbort(graphId);
  const resume = useRunResume(handle);
  return { ...start, ...abort, ...resume };
}

/** 发起库内已存版本的运行：在途时再调直接返回（防连点） */
function useRunStart(
  graphId: number,
  handle: RunIdHandle,
): Pick<GraphRunTracker, "starting" | "start"> {
  const { t } = useTranslation(["chat"]);
  const queryClient = useQueryClient();
  const inFlight = useInFlight();
  const { wrap } = inFlight;
  const start = useCallback<GraphRunTracker["start"]>(
    (inputs, workspaceId) =>
      wrap(() =>
        launchRun({ graphId, t, handle, queryClient }, inputs, workspaceId),
      ),
    [graphId, handle, t, queryClient, wrap],
  );
  return { starting: inFlight.value, start };
}

/** 中断在途的手工运行（试运行或续跑）：在途时再调直接返回 */
function useRunAbort(
  graphId: number,
): Pick<GraphRunTracker, "aborting" | "abort"> {
  const { t } = useTranslation(["chat"]);
  const inFlight = useInFlight();
  const { wrap } = inFlight;
  const abort = useCallback<GraphRunTracker["abort"]>(
    () => wrap(() => cancelTestRun(graphId, t)),
    [graphId, t, wrap],
  );
  return { aborting: inFlight.value, abort };
}

/** 中断：发出即提示；被拒（没有在途的运行等）提示映射后的原因 */
async function cancelTestRun(graphId: number, t: RunText): Promise<void> {
  try {
    await GraphApi.cancelTestRun(graphId);
    toast.success(t("chat:orchestration.testRun.cancelSent"));
  } catch (e) {
    toast.error(mapIpcError(e));
  }
}

/** 从断点续跑：在途时再调直接返回（防连点） */
function useRunResume(
  handle: RunIdHandle,
): Pick<GraphRunTracker, "resuming" | "resume"> {
  const { t } = useTranslation(["chat"]);
  const inFlight = useInFlight();
  const { wrap } = inFlight;
  const resume = useCallback<GraphRunTracker["resume"]>(
    (runId) => wrap(() => resumeRun({ t, handle }, runId)),
    [handle, t, wrap],
  );
  return { resuming: inFlight.value, resume };
}

/** 续跑：成功后跟踪返回的新运行；被拒时提示映射后的原因，跟踪的不变 */
async function resumeRun(
  ctx: Pick<LaunchContext, "t" | "handle">,
  runId: number,
): Promise<void> {
  try {
    const { runId: next } = await GraphApi.resumeRun(runId);
    ctx.handle.track(next);
    toast.success(ctx.t("chat:orchestration.drawer.resumeSent"));
  } catch (e) {
    toast.error(mapResumeError(e, ctx.t));
  }
}

/** 发起库内已存版本的运行（runTest 不带草稿——带上草稿时远程态会先把草稿存回远端，
 *  抽屉手里的是打开那一刻抓下的副本，远端的图此后被改过就会被旧副本覆盖）：成功后
 *  跟踪返回的 runId 并重取输入记忆（afterLaunch）；被拒时走 reportLaunchFailure */
async function launchRun(
  ctx: LaunchContext,
  inputs: Record<string, unknown>,
  workspaceId: number,
): Promise<void> {
  try {
    const { runId } = await GraphApi.runTest(ctx.graphId, inputs, workspaceId);
    afterLaunch(ctx, runId);
  } catch (e) {
    await reportLaunchFailure(e, ctx);
  }
}

/** 发起成功之后的两步：跟踪这次运行；重取输入记忆（工作流列表第 3 批）——主进程在
 *  发起成功后把这次输入记成了上次输入，抽屉再打开时带出的就是它。键不在 orchestration
 *  前缀下，别的失效带不到它 */
function afterLaunch(ctx: LaunchContext, runId: number): void {
  ctx.handle.track(runId);
  void ctx.queryClient.invalidateQueries({
    queryKey: runPresetsQueryKey(ctx.graphId),
  });
}

/** 发起被拒：提示原因；是在途互斥就另取最新一条来跟 */
async function reportLaunchFailure(
  e: unknown,
  ctx: LaunchContext,
): Promise<void> {
  toast.error(mapRunTestError(e, ctx.t));
  if (!isAlreadyRunningError(e)) {
    return;
  }
  try {
    await trackNewestRun(ctx);
  } catch {
    // 提示已经弹了：取不到最新一条就保持现状
  }
}

/** 取最新一条非子运行来跟：有、且不是当前跟踪的才换 */
async function trackNewestRun(ctx: LaunchContext): Promise<void> {
  const newest = newestTopLevelRun(await GraphApi.runs(ctx.graphId, 1));
  if (newest && newest.id !== ctx.handle.currentRunId()) {
    ctx.handle.track(newest.id);
  }
}

/** 在途标记（发起 / 中断 / 续跑共用） */
interface InFlight {
  /** 在途中（给渲染用：禁按钮、出转圈） */
  value: boolean;
  /** 把 task 包进在途标记：已在途就直接返回（不发第二个请求）；task 不论
   *  成败结束都落回不在途 */
  wrap: (task: () => Promise<void>) => Promise<void>;
}

/** 在途标记：ref 同步可读——同一轮渲染里连点两次也挡得住；value 给渲染用 */
function useInFlight(): InFlight {
  const [value, setValue] = useState(false);
  const inFlight = useRef(false);
  const wrap = useCallback(async (task: () => Promise<void>) => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setValue(true);
    try {
      await task();
    } finally {
      inFlight.current = false;
      setValue(false);
    }
  }, []);
  return useMemo(() => ({ value, wrap }), [value, wrap]);
}
