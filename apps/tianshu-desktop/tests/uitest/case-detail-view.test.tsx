// @vitest-environment jsdom
/**
 * CaseDetailView 跟随新运行与运行历史跳转（DR 批2 Task 9，规格 DR23；裁定
 * R-25；DR 批2 终审修复 B2-I1）：视图层订阅 uitest:runStarted——payload.caseId
 * 匹配当前用例时失效运行历史；只有本页点「重放」发起的那次才跳到该运行的
 * 结果页（/module/ai/uitest/runs/<runId>，压栈，来路带用例 id——DR23 原文
 * 「用例详情页上发起的运行」；定时回归、会话里的重放是后台运行，不带走
 * 页面），右栏运行历史行点击同样跳转；页内不再内嵌运行详情（RunDetail 退役，
 * 行为迁到 RunView——见 run-view.test.tsx），runFinished 订阅删掉（终态刷新
 * 由全局失效负责）；caseId 不匹配忽略；卸载 off。
 * 此前（R21 review Important 1）的做法是 runStarted 时在页内展开该 run
 * 详情；更早的缺口是「打开用例页 → 点重放」全程无展开行。
 * 编辑器一批 Task 7 编辑面集成：元数据/凭据表单 + StepsEditor + 乐观锁
 * （caseUpdate 全量 patch 含 expectedUpdatedAt，冲突 toast 且保持编辑
 * 态）+ 草稿恢复提示条（persisted && draft===null 门控）+ useBlocker
 * 脏守卫 + 删除入口（centralId 非空团队只读行零编辑/删除入口）。
 * 路由壳：createMemoryRouter + RouterProvider（data router——useBlocker
 * 要求 DataRouterContext，MemoryRouter+Routes 不提供）；api mock：
 * UitestApi（含 credentialList）+ CaseStaleConflictError 同 mock 命名
 * 空间单实例（视图 instanceof 判别成立）；ipc 事件桩照 live-frame.test
 * （window.ipcRenderer on/off 数组注册表）；真实 i18n（zh-CN）。
 * PA 批 4b 合并后补充修复（台账 P3-12）：表单模式保存先过一遍 parseSteps
 * ——完整度闸不镜像 schema 的全部规则，手写文件名含 `/` 的 upload 步按闸
 * 是「完整」的，此前能从表单模式落库（落库后详情面转只读、编辑器里没有
 * 修复出口）；两道闸的先后（完整度闸先于 schema 校验）；文件末尾 describe。
 * DR 批1 Task 15（旧详情页过渡）：确认框替换系统弹窗（useConfirm，两条旧
 * confirm 用例改写）、编辑表单加目录与优先级（专用通道 caseSetFolder /
 * caseSetPriority）、接住 ?edit=1（新建用例对话框创建成功后的落点）、返回
 * 类导航改指新用例页 /module/ai/uitest/cases（列表替身渲染当前路径来钉）。
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryRouter,
  RouterProvider,
  useLocation,
} from "react-router-dom";
import { toast, type ToastT } from "sonner";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import "../../src-react/i18n";
import i18n from "i18next";
import type {
  UitestCaseRow,
  UitestCredentialRow,
  UitestFolderRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => {
  // R8 冲突判别类：mock 命名空间单实例——视图与本测试导入同源，instanceof 成立
  class CaseStaleConflictError extends Error {}
  return {
    CaseStaleConflictError,
    UitestApi: {
      caseList: vi.fn(),
      caseCreate: vi.fn(),
      caseUpdate: vi.fn(),
      caseDelete: vi.fn(),
      caseGet: vi.fn(),
      runCase: vi.fn(),
      runList: vi.fn(),
      runGet: vi.fn(),
      readScreenshot: vi.fn(),
      credentialList: vi.fn(),
      recordStart: vi.fn(),
      recordStop: vi.fn(),
      pickStart: vi.fn(),
      pickCancel: vi.fn(),
      // DR 批1 Task 15：编辑表单的目录下拉数据源与保存时的两个专用通道
      caseSetFolder: vi.fn(),
      caseSetPriority: vi.fn(),
      folderList: vi.fn(),
    },
  };
});

import {
  UitestApi,
  CaseStaleConflictError,
  type UitestRunSummary,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import { serializeSteps, type UitestStep } from "@tianshu/core/uitest/schema";
import { parseStepsError } from "../../src-react/domains/ai/uitest/lib/display";
import { deferred } from "./case-table-test-utils";

// localStorage stub（use-case-draft.test 同款）：本仓 vitest jsdom 环境下
// 裸 localStorage 全局为 undefined（Node 26 原生面另打实验警告），而
// useCaseDraft/i18n 语言检测读裸全局——先以内存 stub 供全文件共用
vi.hoisted(() => {
  const memory = new Map<string, string>();
  const stub = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
    clear: () => memory.clear(),
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: stub,
    configurable: true,
    writable: true,
  });
});
import { useUitestStore } from "../../src-react/domains/ai/uitest/store/uitest.store";
import { usePageHeaderStore } from "../../src-react/components/layout/page-header.store";
import CaseDetailView from "../../src-react/domains/ai/uitest/views/CaseDetailView";

// —— ipc 事件桩：数组注册表（live-frame.test 同款） ——
type Handler = (event: unknown, ...args: unknown[]) => void;
const listeners = new Map<string, Handler[]>();
const offSpies: Array<ReturnType<typeof vi.fn>> = [];

vi.stubGlobal("ipcRenderer", {
  on: (channel: string, handler: Handler) => {
    const arr = listeners.get(channel) ?? [];
    arr.push(handler);
    listeners.set(channel, arr);
    const off = vi.fn(() => {
      const cur = listeners.get(channel) ?? [];
      listeners.set(
        channel,
        cur.filter((h) => h !== handler),
      );
    });
    offSpies.push(off);
    return off as () => void;
  },
});

/** 触发主进程事件广播（payload 取 args[0]） */
function emit(channel: string, payload: unknown) {
  for (const handler of [...(listeners.get(channel) ?? [])]) {
    handler({}, payload);
  }
}

/** 此刻有没有标题含这段文字的 toast（本文件的 sonner 是真 toast，没打桩） */
const hasToast = (fragment: string): boolean =>
  toast.getToasts().some((x) => String((x as ToastT).title).includes(fragment));

const CASE_ROW: UitestCaseRow = {
  id: 12,
  userId: 1,
  workspaceId: 7,
  name: "登录冒烟",
  description: null,
  baseUrl: "https://a.test",
  stepsJson: "[]",
  configJson: null,
  tagsJson: null,
  enabled: true,
  storageStateRelPath: null,
  credentialId: null,
  centralId: null,
  createdBySessionId: null,
  createdAt: "2026-11-26T00:00:00.000Z",
  updatedAt: "2026-11-26T00:00:00.000Z",
  lastRunAt: null,
  folderId: null,
  priority: null,
  lastRunId: null,
  lastRunStatus: null,
  version: 1,
};

/** 带排版原文的 stepsJson（CreateCaseDialog 原样透传形状）——与
 *  serializeSteps compact 文本不等但结构等，终审 #2 误清基线钉 */
const PRETTY_STEPS_JSON = JSON.stringify(
  [{ kind: "goto", url: "/login" }],
  null,
  2,
);

/** 凭据下拉两行（Task 7 元数据表单数据源） */
const CREDENTIALS: UitestCredentialRow[] = [
  {
    id: 9,
    name: "生产账号",
    kind: "storageState",
    encrypted: true,
    byteSize: 512,
    updatedAt: "2026-11-26T00:00:00.000Z",
    lastUsedAt: null,
    refCount: 0,
  },
  {
    id: 11,
    name: "测试账号",
    kind: "storageState",
    encrypted: true,
    byteSize: 256,
    updatedAt: "2026-11-26T00:00:00.000Z",
    lastUsedAt: null,
    refCount: 1,
  },
];

/** 目录行夹具（DR 批1 Task 15：编辑表单目录下拉的数据源）——照
 *  UitestFolderRow 给齐字段，调用方只覆盖要用的 */
function folderRow(overrides: Partial<UitestFolderRow>): UitestFolderRow {
  return {
    id: 1,
    userId: 1,
    workspaceId: 7,
    parentId: 0,
    name: "登录",
    createdAt: "2026-12-19T00:00:00.000Z",
    updatedAt: "2026-12-19T00:00:00.000Z",
    ...overrides,
  };
}

const RUN_ROW_BASE = {
  caseId: 12,
  triggerType: "replay" as const,
  passedSteps: 1,
  failedSteps: 0,
  totalSteps: 1,
  durationMs: 120,
  sessionId: null,
  stepsSnapshotJson: "[]",
  error: null,
  startedAt: "2026-11-26T00:00:00.000Z",
  failureCategory: null,
  datasetIndex: null,
  attempt: null,
};

/** 运行中的 run 行（右栏运行历史的首行——行点击跳转用例点它的状态徽标） */
const RUN_ROW_RUNNING = {
  id: 9,
  ...RUN_ROW_BASE,
  status: "running" as const,
  finishedAt: null,
};

/** 页头宿主替身：渲染 usePageHeaderStore 槽位（重放/删除按钮注册在顶栏，
 *  不在 CaseDetailView 自身 DOM——真实由 TopBar PageHeaderHost 渲染） */
function HeaderHost() {
  const slot = usePageHeaderStore((s) => s.slot);
  return (
    <>
      {slot?.leading}
      {slot?.trailing}
    </>
  );
}

/** 列表页替身：渲染当前路径——返回类导航的目标（DR 批1 起新用例页
 *  /module/ai/uitest/cases）靠它钉；模块根 /module/ai/uitest 仍指向同一个替身 */
function ListStub() {
  const { pathname } = useLocation();
  return <div data-testid="uitest-list-stub">{pathname}</div>;
}

/** 运行结果页替身：渲染当前路径与来路 state——运行历史行点击 / runStarted
 *  跳转的落点（DR 批2 Task 9）。内存路由的扁平路由表没有根路由，导航到
 *  未登记的路径会抛异常而不是渲染 404，所以这条必须登记 */
function RunStub() {
  const { pathname, state } = useLocation();
  return (
    <div data-testid="uitest-run-stub">
      {pathname}
      {JSON.stringify(state)}
    </div>
  );
}

/** 本次渲染用的 QueryClient（renderCaseView 每次新建一个并记在这里——用例
 *  要 spyOn invalidateQueries 断言失效的键时拿它） */
let queryClient: QueryClient;

/** 路由壳（data router）：useBlocker 要求 DataRouterContext，须
 *  createMemoryRouter + RouterProvider（MemoryRouter+Routes 不提供）；
 *  列表与运行结果两条路由替身供删除/脏守卫放行、运行历史跳转的落点断言。
 *  path 是初始地址（缺省第 12 号用例的详情页，不带查询参数）；返回值带
 *  router——查当前地址（?edit=1 清参后的 search 与导航动作）、在
 *  router.navigate 上 spy 用 */
function renderCaseView(path = "/module/ai/uitest/case/12") {
  const router = createMemoryRouter(
    [
      {
        path: "/module/ai/uitest/case/:id",
        element: <CaseDetailView />,
      },
      {
        path: "/module/ai/uitest/runs/:runId",
        element: <RunStub />,
      },
      {
        path: "/module/ai/uitest",
        element: <ListStub />,
      },
      {
        path: "/module/ai/uitest/cases",
        element: <ListStub />,
      },
    ],
    { initialEntries: [path] },
  );
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <HeaderHost />
    </QueryClientProvider>,
  );
  return { ...view, router };
}

/** Radix Select 选项切换（编辑面凭据下拉；step-forms.test 先例） */
async function selectOption(trigger: HTMLElement, optionName: string) {
  fireEvent.pointerDown(trigger, {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
  fireEvent.click(await screen.findByRole("option", { name: optionName }));
}

/** 进编辑态（录制入口均挂 StepsEditor 工具条——仅编辑态渲染）；
 *  rowOverride 先于渲染重设 caseGet 行（相对地址/凭据/步骤等场景）。
 *  PA 批 4a Task 8 提到模块级：录制接线与 drag 目标定位链两个 describe 共用 */
async function enterEdit(rowOverride?: Partial<UitestCaseRow>) {
  if (rowOverride !== undefined) {
    vi.mocked(UitestApi.caseGet)
      .mockReset()
      .mockResolvedValue({ ...CASE_ROW, ...rowOverride });
  }
  renderCaseView();
  await screen.findByText("登录冒烟");
  fireEvent.click(screen.getByRole("button", { name: "编辑步骤" }));
  await screen.findByTestId("steps-editor");
}

// Radix Select 在 jsdom 的最小桩（plan-item-dialog.test 先例）
beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.releasePointerCapture = () => {};
});

beforeEach(() => {
  listeners.clear();
  offSpies.length = 0;
  // 草稿 localStorage 残留跨用例隔离（useCaseDraft 落盘 key 按 caseId）
  localStorage.clear();
  toast.dismiss();
  useUitestStore.getState().reset();
  vi.mocked(UitestApi.caseGet).mockReset().mockResolvedValue(CASE_ROW);
  vi.mocked(UitestApi.runList)
    .mockReset()
    .mockResolvedValue([
      RUN_ROW_RUNNING,
      {
        id: 1,
        ...RUN_ROW_BASE,
        status: "failed" as const,
        finishedAt: "2026-11-26T00:00:01.000Z",
      },
    ]);
  // 页内不再拉运行详情（DR 批2 Task 9）：runGet 只留桩，用例断言它没被调用
  vi.mocked(UitestApi.runGet).mockReset().mockResolvedValue(null);
  vi.mocked(UitestApi.caseUpdate).mockReset();
  vi.mocked(UitestApi.runCase).mockReset();
  vi.mocked(UitestApi.caseDelete).mockReset().mockResolvedValue(1);
  vi.mocked(UitestApi.credentialList)
    .mockReset()
    .mockResolvedValue(CREDENTIALS);
  vi.mocked(UitestApi.recordStart).mockReset();
  // recordStop 返回 Promise（stopOwnedRecording 链 .catch——裸 undefined
  // 会同步抛中断点击处理）
  vi.mocked(UitestApi.recordStop).mockReset().mockResolvedValue(undefined);
  vi.mocked(UitestApi.pickStart).mockReset();
  // pickCancel 同 recordStop 先例：handleCancelPick 链 .catch——裸 undefined
  // 会同步抛 unhandled TypeError（vitest 对 unhandled error exit 1，CI Test
  // 红的构成之一，2026-12-07 annotations 取证定案）
  vi.mocked(UitestApi.pickCancel).mockReset().mockResolvedValue(undefined);
  // DR 批1 Task 15：目录列表缺省为空；两个专用通道缺省成功（改一行）
  vi.mocked(UitestApi.folderList).mockReset().mockResolvedValue([]);
  vi.mocked(UitestApi.caseSetFolder)
    .mockReset()
    .mockResolvedValue({ updated: 1, skipped: 0 });
  vi.mocked(UitestApi.caseSetPriority)
    .mockReset()
    .mockResolvedValue({ updated: 1, skipped: 0 });
});

afterEach(cleanup);

/** DR 批2 Task 9（规格 DR23、DR79；裁定 R-25；终审修复 B2-I1）：旧详情页的
 *  右栏不再内嵌运行详情——运行历史行点击跳到运行结果页
 *  （/module/ai/uitest/runs/<runId>，压栈，来路 state 带用例 id——那次运行
 *  已被清理时结果页靠它给「打开用例」）；runStarted 只跟本页点「重放」发起的
 *  那一次（DR23 原文「用例详情页上发起的运行」），别处发起的（定时回归、
 *  会话里的重放）只失效运行历史、不离开页面。页内没有运行详情键了：
 *  runFinished 订阅删掉，终态刷新由全局失效负责（页面行为在 run-view.test
 *  .tsx 的「运行结束」用例里）；caseId 不匹配忽略；卸载 off。导航断言走真实
 *  内存路由：router.navigate 上 spy 钉次数与实参，router.state 钉落点与压栈 */
describe("CaseDetailView 运行历史跳转与跟随新运行（DR 批2 Task 9，R-25）", () => {
  it("初始：页内不拉运行详情（runGet 未调用），视图订阅 runStarted", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    expect(vi.mocked(UitestApi.runGet)).not.toHaveBeenCalled();
    expect(listeners.get("uitest:runStarted")).toHaveLength(1);
  });

  it("运行历史行点击 → 进这次运行的结果页（压栈，来路带用例 id）；页内不展开运行详情", async () => {
    const { router } = renderCaseView();
    await screen.findByText("登录冒烟");
    const navigateSpy = vi.spyOn(router, "navigate");
    // 右栏第一行是 id 9 的运行（runList 夹具首行，运行中；比用例名晚一拍
    // 渲染）——点它的状态徽标
    fireEvent.click(await screen.findByText("运行中"));
    expect(navigateSpy).toHaveBeenCalledTimes(1);
    expect(navigateSpy.mock.calls[0][0]).toBe("/module/ai/uitest/runs/9");
    // 第二参带 state（react-router 内部还会往里加 fromRouteId，比不了整参）；
    // 精确的来路 state 与「压栈」由 router.state 钉
    expect(navigateSpy.mock.calls[0][1]).toMatchObject({
      state: { caseId: 12 },
    });
    await screen.findByTestId("uitest-run-stub");
    expect(router.state.location.pathname).toBe("/module/ai/uitest/runs/9");
    expect(router.state.location.state).toEqual({ caseId: 12 });
    expect(router.state.historyAction).toBe("PUSH");
    // 页内没有运行详情：不拉 runGet
    expect(vi.mocked(UitestApi.runGet)).not.toHaveBeenCalled();
  });

  it("没点过「重放」时来一条本用例的 runStarted（定时回归 / 会话里的重放）→ 只失效运行历史，不跳转（DR23 原文；B2-I1）", async () => {
    const { router } = renderCaseView();
    await screen.findByText("登录冒烟");
    const navigateSpy = vi.spyOn(router, "navigate");
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    await act(async () => {
      await Promise.resolve();
    });
    // 后台运行不带走页面：用户正在读用例或编辑步骤，页面自己不能走
    expect(navigateSpy).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/module/ai/uitest/case/12");
    expect(screen.queryByTestId("uitest-run-stub")).toBeNull();
    // 运行历史键照旧失效（右栏那一行照常出现：此刻 run 行已落库 running）
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "runs", 12],
    });
  });

  it("caseId 不匹配的 runStarted 忽略（不跳转）", async () => {
    const { router } = renderCaseView();
    await screen.findByText("登录冒烟");
    const navigateSpy = vi.spyOn(router, "navigate");
    act(() => emit("uitest:runStarted", { runId: 5, caseId: 999 }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(navigateSpy).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/module/ai/uitest/case/12");
    // 运行历史也不失效（挂载时取过 1 次，不因他用例的开跑再取）
    expect(vi.mocked(UitestApi.runList)).toHaveBeenCalledTimes(1);
  });

  it("点「重放」→ 开跑即被带到这次运行的结果页（压栈，来路带用例 id；B2-I1）", async () => {
    // runCase 的 invoke 要等整次运行结束才返回，而主进程在 createRun 之后立刻
    // 推 runStarted——所以 runStarted 一定先于 handleReplay 的收尾到达；这里让
    // runCase 悬着，模拟这个时序
    const pending = deferred<UitestRunSummary>();
    vi.mocked(UitestApi.runCase).mockReturnValue(pending.promise);
    const { router } = renderCaseView();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "重放" }));
    // 详情页上的重放带实时画面（DR23：不传 observe:false）
    await waitFor(() =>
      expect(vi.mocked(UitestApi.runCase)).toHaveBeenCalledWith(12),
    );
    // 开跑：主进程推 runStarted → 页面跟到这次运行
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    await screen.findByTestId("uitest-run-stub");
    expect(router.state.location.pathname).toBe("/module/ai/uitest/runs/9");
    expect(router.state.location.state).toEqual({ caseId: 12 });
    // 压栈：结果页的「返回」回到用例页
    expect(router.state.historyAction).toBe("PUSH");
    // 跟随时运行历史键照旧失效（回到本页时列表是新的）
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "runs", 12],
    });
    // 不在页内展开运行详情（R-25）：不拉 runGet
    expect(vi.mocked(UitestApi.runGet)).not.toHaveBeenCalled();
    // 运行结束（页面已离开，收尾照做、不再有提示）
    await act(async () => {
      pending.resolve({
        id: 9,
        status: "passed",
        passedSteps: 1,
        failedSteps: 0,
        totalSteps: 1,
        error: null,
      });
      await pending.promise;
    });
    expect(hasToast("重放完成")).toBe(false);
  });

  it("重放完成不再弹「重放完成」：等「重放」按钮恢复可用（收尾全做完）再断言", async () => {
    vi.mocked(UitestApi.runCase).mockResolvedValue({
      id: 9,
      status: "passed",
      passedSteps: 1,
      failedSteps: 0,
      totalSteps: 1,
      error: null,
    });
    renderCaseView();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    await screen.findByText("登录冒烟");
    const replay = screen.getByRole("button", { name: "重放" });
    fireEvent.click(replay);
    expect(replay.hasAttribute("disabled")).toBe(true);
    // 重放完成：runCase 落定 → 刷新用例行 → finally 里按钮恢复可用。等到按钮
    // 恢复再断言没有「重放完成」——收尾（含可能出现在 try 段末尾的 toast）
    // 都在它之前做完，不靠时序运气
    await waitFor(() => expect(replay.hasAttribute("disabled")).toBe(false));
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "case", 12],
    });
    expect(hasToast("重放完成")).toBe(false);
  });

  it("重放发起失败（runCase 拒绝）→ toast 报错、运行历史失效、不跳转；之后的 runStarted 也不带走页面", async () => {
    vi.mocked(UitestApi.runCase).mockRejectedValue(new Error("已有运行在跑"));
    const { router } = renderCaseView();
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const navigateSpy = vi.spyOn(router, "navigate");
    await screen.findByText("登录冒烟");
    const replay = screen.getByRole("button", { name: "重放" });
    fireEvent.click(replay);
    await waitFor(() => expect(hasToast("操作失败：已有运行在跑")).toBe(true));
    // 失败路径后端也已收口 error run 落库：运行历史一并刷新
    await waitFor(() =>
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["uitest", "runs", 12],
      }),
    );
    await waitFor(() => expect(replay.hasAttribute("disabled")).toBe(false));
    expect(navigateSpy).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/module/ai/uitest/case/12");
    // 发起没成：「要跟这次运行」的意愿已随 finally 复位——之后别处发起的运行
    // （定时回归、会话里的重放）不带走页面
    act(() => emit("uitest:runStarted", { runId: 9, caseId: 12 }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(navigateSpy).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/module/ai/uitest/case/12");
  });

  it("卸载 off：runStarted 监听器移除；页面不再订阅 runFinished（R-25）", async () => {
    const { unmount } = renderCaseView();
    await screen.findByText("登录冒烟");
    expect(listeners.get("uitest:runStarted")).toHaveLength(1);
    // 页内没有运行详情了：终态刷新靠全局失效，这里不订阅 runFinished
    expect(listeners.get("uitest:runFinished")).toBeUndefined();
    unmount();
    expect((listeners.get("uitest:runStarted") ?? []).length).toBe(0);
    // 四订阅各一个 off（runStarted + 第二批 Task 5 三录制事件订阅——
    // recordStep/recordStatus/pickResult），且全部已调用
    expect(offSpies).toHaveLength(4);
    for (const spy of offSpies) {
      expect(spy).toHaveBeenCalled();
    }
  });
});

/** 编辑器一批 Task 7 编辑面集成：元数据/凭据表单 + StepsEditor 挂载 +
 *  乐观锁（R8）+ 草稿恢复（R6）+ useBlocker 脏守卫 + 删除入口（R69
 *  centralId 非空团队只读行零编辑/删除入口）。fireEvent 驱动（user-event
 *  未入依赖）；Radix Select 交互照 step-forms.test 先例。 */
describe("CaseDetailView 编辑面集成（编辑器一批 Task 7）", () => {
  it("编辑信息：改名称与凭据 → caseUpdate 全量 patch 含 expectedUpdatedAt；保存后退出编辑态", async () => {
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue({
      ...CASE_ROW,
      name: "登录冒烟2",
      credentialId: 9,
    });
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
    fireEvent.change(screen.getByLabelText(/编辑.*名称/), {
      target: { value: "登录冒烟2" },
    });
    await selectOption(screen.getByLabelText(/编辑.*凭据/), "生产账号");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    // 全量 patch：元数据（baseUrl/description 恒发，终审 #1）+ 凭据 +
    // tagsJson + 乐观锁 expectedUpdatedAt；steps 未动 → stepsJson 键不发
    // （终审 #2：repo 文本不等判清基线，深等不触发）
    expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledWith(
      12,
      expect.objectContaining({
        name: "登录冒烟2",
        credentialId: 9,
        tagsJson: "[]",
        expectedUpdatedAt: "2026-11-26T00:00:00.000Z",
      }),
    );
    expect(
      "stepsJson" in vi.mocked(UitestApi.caseUpdate).mock.calls[0][1],
    ).toBe(false);
    // 保存成功退出编辑态（表单消失）+ 草稿残留已清
    await waitFor(() =>
      expect(screen.queryByLabelText(/编辑.*名称/)).toBeNull(),
    );
    expect(localStorage.getItem("uitest-case-draft-12")).toBeNull();
  });

  it("保存前置完整度闸：含不完整步 → toast 拦截且不调 caseUpdate", async () => {
    // goto url 空：schema 合法（z.string()）但 stepIncompleteReason 判不完整
    vi.mocked(UitestApi.caseGet)
      .mockReset()
      .mockResolvedValue({
        ...CASE_ROW,
        stepsJson: '[{"kind":"goto","url":""}]',
      });
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(
        toast.getToasts().some((t) => {
          const title = (t as ToastT).title;
          return typeof title === "string" && title.includes("不完整");
        }),
      ).toBe(true),
    );
    expect(vi.mocked(UitestApi.caseUpdate)).not.toHaveBeenCalled();
    // 编辑态保持（拦截不退出）
    expect(screen.getByLabelText(/编辑.*名称/)).toBeTruthy();
  });

  it("保存冲突（CaseStaleConflictError）→ toast staleConflict 且保持编辑态（不 cancelEdit）", async () => {
    vi.mocked(UitestApi.caseUpdate).mockRejectedValue(
      new CaseStaleConflictError("已被更新"),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
    fireEvent.change(screen.getByLabelText(/编辑.*名称/), {
      target: { value: "改名" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(
        toast.getToasts().some((t) => {
          const title = (t as ToastT).title;
          return typeof title === "string" && title.includes("已被其他窗口");
        }),
      ).toBe(true),
    );
    // 编辑态保持：表单仍在且保留用户输入（由用户决定去留）
    expect(
      (screen.getByLabelText(/编辑.*名称/) as HTMLInputElement).value,
    ).toBe("改名");
    // invalidateCase 拉新行（初始 1 次 + 冲突失效 1 次）
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseGet)).toHaveBeenCalledTimes(2),
    );
  });

  it("草稿恢复提示：localStorage 有残留草稿 → 提示条出现；点恢复进编辑态显示草稿名、横幅消失", async () => {
    localStorage.setItem(
      "uitest-case-draft-12",
      JSON.stringify({
        name: "草稿名",
        baseUrl: "https://a.test",
        description: "",
        tags: "",
        credentialId: null,
        steps: [{ kind: "goto", url: "/login" }],
      }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    expect(screen.getByText("检测到未保存的草稿")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "恢复草稿" }));
    expect(
      (screen.getByLabelText(/编辑.*名称/) as HTMLInputElement).value,
    ).toBe("草稿名");
    // 恢复后 draft !== null → 横幅按门控消失（persisted 仍 true 不滞留）
    expect(screen.queryByText("检测到未保存的草稿")).toBeNull();
  });

  // DR 批1 Task 15：脏守卫与删除的系统确认框换成 useConfirm（alertdialog）
  it("脏编辑路由拦截：确认框点「取消」留在编辑态；点「离开」放行回列表", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
    fireEvent.change(screen.getByLabelText(/编辑.*名称/), {
      target: { value: "改名" },
    });
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByLabelText(/编辑.*名称/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    fireEvent.click(await screen.findByRole("button", { name: "离开" }));
    await waitFor(() =>
      expect(screen.getByTestId("uitest-list-stub")).toBeTruthy(),
    );
  });

  /** DR 批1 Task 15：确认框是异步的，脏守卫的 effect 在拦截期间可能因依赖
   *  变化重跑——现实的触发是 t 随切换语言换新（普通重渲染不换 blocker
   *  对象，实测不触发）。同一次拦截只问一次：再问会把前一个按「取消」结掉
   *  （等于替用户选了留下），之后点「离开」也不再放行 */
  it("脏守卫确认框开着时切换语言：不重复弹框，点「离开」照常放行", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
    fireEvent.change(screen.getByLabelText(/编辑.*名称/), {
      target: { value: "改名" },
    });
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    await screen.findByRole("alertdialog");
    try {
      await act(async () => {
        await i18n.changeLanguage("en-US");
      });
      await act(async () => {
        await Promise.resolve();
      });
      // 还是原来那个确认框（没被重新问一次换成英文的）
      expect(screen.getByRole("alertdialog").textContent).toContain("离开");
      fireEvent.click(screen.getByRole("button", { name: "离开" }));
      await waitFor(() =>
        expect(screen.getByTestId("uitest-list-stub")).toBeTruthy(),
      );
    } finally {
      await act(async () => {
        await i18n.changeLanguage("zh-CN");
      });
    }
  });

  it("删除入口：确认框写明用例名；点「确定」→ caseDelete + toast + 回列表", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "删除用例" }));
    expect((await screen.findByRole("alertdialog")).textContent).toContain(
      "登录冒烟",
    );
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseDelete)).toHaveBeenCalledWith(12),
    );
    await waitFor(() =>
      expect(screen.getByTestId("uitest-list-stub")).toBeTruthy(),
    );
  });

  it("centralId 非空（团队只读行）：编辑/删除入口均不渲染（R69）", async () => {
    vi.mocked(UitestApi.caseGet)
      .mockReset()
      .mockResolvedValue({ ...CASE_ROW, centralId: "c-1" });
    renderCaseView();
    await screen.findByText("登录冒烟");
    expect(screen.queryByRole("button", { name: "编辑信息" })).toBeNull();
    expect(screen.queryByRole("button", { name: "编辑步骤" })).toBeNull();
    expect(screen.queryByRole("button", { name: "删除用例" })).toBeNull();
  });

  /** 终审 #1：baseUrl/description 条件展开 =「不传键不更新」≠「清空」——
   *  清空字段保存须落空串（IPC caseUpdate 收 string，DB 列空串可存） */
  it('编辑清空 baseUrl/描述 → 保存 → caseUpdate 收 baseUrl:""/description:""（键存在空串）', async () => {
    vi.mocked(UitestApi.caseGet)
      .mockReset()
      .mockResolvedValue({
        ...CASE_ROW,
        description: "旧描述",
        baseUrl: "https://a.test",
      });
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue({
      ...CASE_ROW,
      baseUrl: "",
      description: "",
    });
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
    fireEvent.change(screen.getByLabelText(/编辑.*入口地址/), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByLabelText(/编辑.*描述/), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    // 键存在且为空串（undefined = 条件展开漏发；恒发才可清空）
    const patch = vi.mocked(UitestApi.caseUpdate).mock.calls[0][1];
    expect(patch.baseUrl).toBe("");
    expect(patch.description).toBe("");
    expect("baseUrl" in patch).toBe(true);
    expect("description" in patch).toBe(true);
    // 保存成功退出编辑态
    await waitFor(() =>
      expect(screen.queryByLabelText(/编辑.*名称/)).toBeNull(),
    );
  });

  /** 终审 #2：恒发 compact serializeSteps 与库内带排版原文文本不等 →
   *  repo 误清视觉基线；仅 steps 深不等才发 stepsJson 键 */
  it("仅改 name（steps 结构不动，库内带排版原文）→ patch 不含 stepsJson 键（防误清基线）", async () => {
    vi.mocked(UitestApi.caseGet)
      .mockReset()
      .mockResolvedValue({ ...CASE_ROW, stepsJson: PRETTY_STEPS_JSON });
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue({
      ...CASE_ROW,
      name: "改名",
    });
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
    fireEvent.change(screen.getByLabelText(/编辑.*名称/), {
      target: { value: "改名" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    // 库内 stepsJson 为带排版原文（compact 序列化文本不等）但结构未动
    // → 键不发送：repo 文本不等判清基线不被触发
    expect(
      "stepsJson" in vi.mocked(UitestApi.caseUpdate).mock.calls[0][1],
    ).toBe(false);
  });

  /** 终审 #2 正向面：steps 深变（删步）→ stepsJson 键仍发（清基线语义保持） */
  it("steps 深变（删步）→ patch 含 stepsJson 键（结构变则清基线仍生效）", async () => {
    vi.mocked(UitestApi.caseGet)
      .mockReset()
      .mockResolvedValue({ ...CASE_ROW, stepsJson: PRETTY_STEPS_JSON });
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(CASE_ROW);
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "编辑步骤" }));
    fireEvent.click(screen.getAllByRole("button", { name: "删除此步" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledWith(
      12,
      expect.objectContaining({ stepsJson: "[]" }),
    );
  });
});

/** DR 批1 Task 15（旧详情页过渡，详情页整体重建在批 3）：编辑表单加目录与
 *  优先级——保存时与进入编辑态那一刻的初值比较，变了才各调一次专用通道
 *  （caseSetFolder / caseSetPriority，不带 expectedUpdatedAt，DR58 本地字段）；
 *  接住 ?edit=1（新建用例对话框创建成功后的落点）；返回类导航改指新用例页
 *  /module/ai/uitest/cases；删除的在途防重（useConfirm 一确认就关框，旧
 *  window.confirm 留驻到 finally 的那道保护要留个等价的）。 */
describe("CaseDetailView 旧详情页过渡（DR 批1 Task 15）", () => {
  it("编辑信息里改目录和优先级 → 保存成功后各调一次专用通道（不带 expectedUpdatedAt）", async () => {
    vi.mocked(UitestApi.folderList).mockResolvedValue([
      folderRow({ id: 1, name: "登录" }),
    ]);
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
    await selectOption(screen.getByLabelText(/编辑.*目录/), "登录");
    await selectOption(screen.getByLabelText(/编辑.*优先级/), "P1");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(UitestApi.caseSetFolder).toHaveBeenCalledWith({
        workspaceId: 7,
        caseIds: [12],
        folderId: 1,
      }),
    );
    expect(UitestApi.caseSetPriority).toHaveBeenCalledWith({
      workspaceId: 7,
      caseIds: [12],
      priority: 1,
    });
  });

  it("目录和优先级没改 → 不调专用通道", async () => {
    vi.mocked(UitestApi.caseGet)
      .mockReset()
      .mockResolvedValue({ ...CASE_ROW, folderId: 1, priority: 1 });
    vi.mocked(UitestApi.folderList).mockResolvedValue([
      folderRow({ id: 1, name: "登录" }),
    ]);
    renderCaseView();
    await screen.findByText("登录冒烟");
    // 目录列表仅编辑态拉取（非编辑态不取）
    expect(UitestApi.folderList).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
    // 两个下拉按用例当前的目录与优先级初始化（不是占位，也不是「未分组 / 未设置」）
    await waitFor(() =>
      expect(screen.getByLabelText(/编辑.*目录/).textContent).toBe("登录"),
    );
    expect(screen.getByLabelText(/编辑.*优先级/).textContent).toBe("P1");
    await waitFor(() => expect(UitestApi.folderList).toHaveBeenCalledWith(7));
    // 只改名称：目录与优先级没动 → 保存不发专用通道
    fireEvent.change(screen.getByLabelText(/编辑.*名称/), {
      target: { value: "改名" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    // 等整条保存链走完（caseUpdate → applyMetaEdit → 退出编辑态）再断言：
    // 专用通道在 caseUpdate 之后才可能被调，caseUpdate 一被调就断言的话这两条
    // 反向断言只是碰巧落在它前面（终审修复：此前靠 mock 的微任务时序）
    await waitFor(() =>
      expect(screen.queryByLabelText(/编辑.*名称/)).toBeNull(),
    );
    expect(UitestApi.caseUpdate).toHaveBeenCalledTimes(1);
    expect(UitestApi.caseSetFolder).not.toHaveBeenCalled();
    expect(UitestApi.caseSetPriority).not.toHaveBeenCalled();
  });

  it("选「未分组」/「未设置」后下拉跟着变（不被回落成旧值）；保存时专用通道各收到 null", async () => {
    vi.mocked(UitestApi.caseGet)
      .mockReset()
      .mockResolvedValue({ ...CASE_ROW, folderId: 1, priority: 1 });
    vi.mocked(UitestApi.folderList).mockResolvedValue([
      folderRow({ id: 1, name: "登录" }),
    ]);
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
    await waitFor(() =>
      expect(screen.getByLabelText(/编辑.*目录/).textContent).toBe("登录"),
    );
    // 两个下拉的高度与邻居的凭据下拉一致（h-8）
    expect(screen.getByLabelText(/编辑.*目录/).className).toContain("h-8");
    expect(screen.getByLabelText(/编辑.*优先级/).className).toContain("h-8");
    await selectOption(screen.getByLabelText(/编辑.*目录/), "未分组");
    await selectOption(screen.getByLabelText(/编辑.*优先级/), "未设置");
    // 所见即所存：触发器显示「未分组」「未设置」，不是用例原来的目录 / P1
    await waitFor(() =>
      expect(screen.getByLabelText(/编辑.*目录/).textContent).toBe("未分组"),
    );
    expect(screen.getByLabelText(/编辑.*优先级/).textContent).toBe("未设置");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(UitestApi.caseSetFolder).toHaveBeenCalledWith({
        workspaceId: 7,
        caseIds: [12],
        folderId: null,
      }),
    );
    expect(UitestApi.caseSetPriority).toHaveBeenCalledWith({
      workspaceId: 7,
      caseIds: [12],
      priority: null,
    });
  });

  // DR 批1 终审修复（必修项 e）：目录 / 优先级不在草稿里，只改它们离开也要拦
  it("只改目录 → 点「返回」弹确认（目录 / 优先级那一句）：取消留在编辑态、下拉仍是改后的；离开放行", async () => {
    vi.mocked(UitestApi.folderList).mockResolvedValue([
      folderRow({ id: 1, name: "登录" }),
    ]);
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
    await selectOption(screen.getByLabelText(/编辑.*目录/), "登录");
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("有未保存的修改");
    expect(dialog.textContent).toContain("离开将丢失未保存的目录 / 优先级修改");
    expect(dialog.textContent).not.toContain("保留草稿");
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByLabelText(/编辑.*目录/).textContent).toBe("登录");
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "离开",
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("uitest-list-stub")).toBeTruthy(),
    );
  });

  it("草稿与目录同时脏 → 合并文案：草稿保留、目录 / 优先级修改丢失", async () => {
    vi.mocked(UitestApi.folderList).mockResolvedValue([
      folderRow({ id: 1, name: "登录" }),
    ]);
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
    fireEvent.change(screen.getByLabelText(/编辑.*名称/), {
      target: { value: "改名" },
    });
    await selectOption(screen.getByLabelText(/编辑.*目录/), "登录");
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain(
      "草稿会保留，但未保存的目录 / 优先级修改会丢失",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("点「取消」退出编辑态后离开不弹：metaEdit 还带着改过的值，但脏守卫以编辑态为前提", async () => {
    vi.mocked(UitestApi.folderList).mockResolvedValue([
      folderRow({ id: 1, name: "登录" }),
    ]);
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
    await selectOption(screen.getByLabelText(/编辑.*目录/), "登录");
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() =>
      expect(screen.queryByLabelText(/编辑.*名称/)).toBeNull(),
    );
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    await waitFor(() =>
      expect(screen.getByTestId("uitest-list-stub")).toBeTruthy(),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("保存成功后离开不弹", async () => {
    vi.mocked(UitestApi.folderList).mockResolvedValue([
      folderRow({ id: 1, name: "登录" }),
    ]);
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
    await selectOption(screen.getByLabelText(/编辑.*目录/), "登录");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(screen.queryByLabelText(/编辑.*名称/)).toBeNull(),
    );
    await waitFor(() =>
      expect(UitestApi.caseSetFolder).toHaveBeenCalledTimes(1),
    );
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    await waitFor(() =>
      expect(screen.getByTestId("uitest-list-stub")).toBeTruthy(),
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("删除成功后失效用例列表（不带 workspaceId 的前缀键）与运行列表（删用例级联删运行行，R-b3）；不复用 invalidateCase——详情键不重拉成 404", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    fireEvent.click(screen.getByRole("button", { name: "删除用例" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "确定",
      }),
    );
    await waitFor(() =>
      expect(screen.getByTestId("uitest-list-stub")).toBeTruthy(),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "runs", "list"],
    });
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: ["uitest", "case", 12],
    });
    invalidateSpy.mockRestore();
  });

  it("只改优先级 → 只调 caseSetPriority，不调 caseSetFolder", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
    await selectOption(screen.getByLabelText(/编辑.*优先级/), "P2");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(UitestApi.caseSetPriority).toHaveBeenCalledWith({
        workspaceId: 7,
        caseIds: [12],
        priority: 2,
      }),
    );
    expect(UitestApi.caseSetFolder).not.toHaveBeenCalled();
  });

  it("目录改了但专用通道失败：提示原因，不回滚已成功的 caseUpdate，缓存照旧失效", async () => {
    vi.mocked(UitestApi.folderList).mockResolvedValue([
      folderRow({ id: 1, name: "登录" }),
    ]);
    vi.mocked(UitestApi.caseSetFolder).mockRejectedValue(
      new Error("目录不存在"),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "编辑信息" }));
    await selectOption(screen.getByLabelText(/编辑.*目录/), "登录");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(
        toast.getToasts().some((t) => (t as ToastT).title === "目录不存在"),
      ).toBe(true),
    );
    expect(UitestApi.caseUpdate).toHaveBeenCalledTimes(1);
    // 详情键照旧失效（初始 1 次 + 失效 1 次）
    await waitFor(() => expect(UitestApi.caseGet).toHaveBeenCalledTimes(2));
    // 保存本身成功：照旧退出编辑态
    await waitFor(() =>
      expect(screen.queryByLabelText(/编辑.*名称/)).toBeNull(),
    );
  });

  it("带 ?edit=1 进入页面：加载完直接是编辑态", async () => {
    renderCaseView("/module/ai/uitest/case/12?edit=1");
    expect(await screen.findByLabelText(/编辑.*名称/)).toBeTruthy();
  });

  it("?edit=1 进入后参数清掉（replace）：退出编辑态不会再被拉回编辑态", async () => {
    const { router } = renderCaseView("/module/ai/uitest/case/12?edit=1");
    await screen.findByLabelText(/编辑.*名称/);
    // 清参是 replace（初始是 POP；push 会留一条带 ?edit=1 的历史）
    await waitFor(() => expect(router.state.location.search).toBe(""));
    expect(router.state.historyAction).toBe("REPLACE");
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() =>
      expect(screen.queryByLabelText(/编辑.*名称/)).toBeNull(),
    );
    // 参数没清的话，draft 归空后 effect 会再进一次编辑态
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByLabelText(/编辑.*名称/)).toBeNull();
  });

  it("已发布行带 ?edit=1 进入：不进编辑态（已发布行没有编辑入口，R69），参数照清", async () => {
    vi.mocked(UitestApi.caseGet)
      .mockReset()
      .mockResolvedValue({ ...CASE_ROW, centralId: "c-1" });
    const { router } = renderCaseView("/module/ai/uitest/case/12?edit=1");
    await screen.findByText("登录冒烟");
    await waitFor(() => expect(router.state.location.search).toBe(""));
    expect(screen.queryByLabelText(/编辑.*名称/)).toBeNull();
    expect(screen.queryByTestId("steps-editor")).toBeNull();
  });

  it("本地有未保存的草稿时带 ?edit=1 进入：不强行进入编辑态，草稿提示条照出，参数照清", async () => {
    localStorage.setItem(
      "uitest-case-draft-12",
      JSON.stringify({
        name: "草稿名",
        baseUrl: "https://a.test",
        description: "",
        tags: "",
        credentialId: null,
        steps: [{ kind: "goto", url: "/login" }],
      }),
    );
    const { router } = renderCaseView("/module/ai/uitest/case/12?edit=1");
    await screen.findByText("登录冒烟");
    expect(screen.getByText("检测到未保存的草稿")).toBeTruthy();
    expect(screen.queryByLabelText(/编辑.*名称/)).toBeNull();
    await waitFor(() => expect(router.state.location.search).toBe(""));
    // 丢弃草稿回到非编辑态后，也不会被参数拉进编辑态（参数已清）
    fireEvent.click(screen.getByRole("button", { name: "丢弃" }));
    await waitFor(() =>
      expect(screen.queryByText("检测到未保存的草稿")).toBeNull(),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByLabelText(/编辑.*名称/)).toBeNull();
  });

  it("恢复草稿进编辑态：目录与优先级下拉同样按用例当前值初始化", async () => {
    vi.mocked(UitestApi.caseGet)
      .mockReset()
      .mockResolvedValue({ ...CASE_ROW, folderId: 1, priority: 3 });
    vi.mocked(UitestApi.folderList).mockResolvedValue([
      folderRow({ id: 1, name: "登录" }),
    ]);
    localStorage.setItem(
      "uitest-case-draft-12",
      JSON.stringify({
        name: "草稿名",
        baseUrl: "https://a.test",
        description: "",
        tags: "",
        credentialId: null,
        steps: [{ kind: "goto", url: "/login" }],
      }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "恢复草稿" }));
    await screen.findByTestId("steps-editor");
    await waitFor(() =>
      expect(screen.getByLabelText(/编辑.*目录/).textContent).toBe("登录"),
    );
    expect(screen.getByLabelText(/编辑.*优先级/).textContent).toBe("P3");
  });

  it("删除在途：「删除用例」入口禁用，不会再发第二个 caseDelete；删完回列表", async () => {
    let finishDelete!: (deleted: number) => void;
    vi.mocked(UitestApi.caseDelete).mockReturnValue(
      new Promise<number>((resolve) => {
        finishDelete = resolve;
      }),
    );
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "删除用例" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "确定" }));
    // 确认后框立刻关；caseDelete 在途期间入口禁用，点了也不发第二个
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(UitestApi.caseDelete).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "删除用例" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true),
    );
    const deleteButton = screen.getByRole("button", { name: "删除用例" });
    fireEvent.click(deleteButton);
    expect(UitestApi.caseDelete).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await act(async () => {
      finishDelete(1);
    });
    await waitFor(() =>
      expect(screen.getByTestId("uitest-list-stub")).toBeTruthy(),
    );
  });

  it("删除：确认框点「取消」不调 caseDelete", async () => {
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "删除用例" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(UitestApi.caseDelete).not.toHaveBeenCalled();
    expect(screen.getByText("登录冒烟")).toBeTruthy();
  });

  it("返回、删除成功、查无此用例：三处导航都落到新用例页 /module/ai/uitest/cases", async () => {
    const expectListPath = async () => {
      await screen.findByTestId("uitest-list-stub");
      expect(screen.getByTestId("uitest-list-stub").textContent).toBe(
        "/module/ai/uitest/cases",
      );
    };
    // 顶栏返回（非编辑态，不触发脏守卫）
    const viewed = renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    await expectListPath();
    viewed.unmount();

    // 删除成功（提示「用例已删除」——旧用例断言过的，改写后的用例体不带）
    const deleted = renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "删除用例" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "确定" }));
    await expectListPath();
    await waitFor(() =>
      expect(
        toast.getToasts().some((t) => (t as ToastT).title === "用例已删除"),
      ).toBe(true),
    );
    deleted.unmount();

    // 查无此用例（toast 后 replace 回列表）
    vi.mocked(UitestApi.caseGet).mockReset().mockResolvedValue(null);
    renderCaseView();
    await expectListPath();
  });
});

// PA 批 4b 终审修复波（终审 I-1）：自己解析不了的步骤转只读（本地行一般
// 不会解析失败——团队区 CentralCaseEditor 同款守卫的纵深防御）。此前草稿
// 来源 parseStepsOrEmpty 把解析失败吞成空草稿：编辑器显示零步、不报错。
describe("CaseDetailView 解析不了的步骤转只读（PA 批 4b 终审修复波）", () => {
  /** 旧端 schema 不认识的步骤（未知 action）：parseSteps 显式拒收 */
  const WARP_STEPS_JSON =
    '[{"kind":"act","action":"warp","locators":[{"by":"css","selector":"#go"}]}]';
  /** 转只读的说明与保存被拒的 toast 共用一句：原因 + 已转为只读 */
  const READ_ONLY_NOTE = `步骤校验失败：${parseStepsError(WARP_STEPS_JSON)}——已转为只读`;

  it("没有「编辑步骤」与「编辑信息」入口（JSON 模式入口随之不出）、标题下的说明带原因", async () => {
    vi.mocked(UitestApi.caseGet)
      .mockReset()
      .mockResolvedValue({ ...CASE_ROW, stepsJson: WARP_STEPS_JSON });
    renderCaseView();
    await screen.findByText("登录冒烟");
    expect(screen.queryByRole("button", { name: "编辑步骤" })).toBeNull();
    expect(screen.queryByRole("button", { name: "编辑信息" })).toBeNull();
    expect(screen.queryByTestId("steps-editor")).toBeNull();
    expect(screen.queryByRole("button", { name: "JSON 模式" })).toBeNull();
    // 原因取真实 parseSteps 的报错（不在测试里重写 zod 文案）
    expect(screen.getByTestId("steps-readonly-note").textContent).toBe(
      READ_ONLY_NOTE,
    );
    // 只读的是步骤编辑面：启停开关、重放与删除入口照常
    expect(screen.getByRole("button", { name: "重放" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "删除用例" })).toBeTruthy();
  });

  it("stepsJson 不是字符串（异常的行）→ 同按解析失败处理", async () => {
    vi.mocked(UitestApi.caseGet)
      .mockReset()
      .mockResolvedValue({
        ...CASE_ROW,
        stepsJson: undefined as unknown as string,
      });
    renderCaseView();
    await screen.findByText("登录冒烟");
    expect(screen.queryByRole("button", { name: "编辑步骤" })).toBeNull();
    expect(screen.queryByRole("button", { name: "编辑信息" })).toBeNull();
    const note = screen.getByTestId("steps-readonly-note").textContent ?? "";
    expect(note).toContain("步骤校验失败：");
    expect(note).toContain("已转为只读");
  });

  it("带 ?edit=1 进入（DR 批1 Task 15）：入口条件与两个编辑按钮同一道，同样不开编辑面", async () => {
    vi.mocked(UitestApi.caseGet)
      .mockReset()
      .mockResolvedValue({ ...CASE_ROW, stepsJson: WARP_STEPS_JSON });
    renderCaseView("/module/ai/uitest/case/12?edit=1");
    await screen.findByText("登录冒烟");
    expect(screen.queryByLabelText(/编辑.*名称/)).toBeNull();
    expect(screen.queryByTestId("steps-editor")).toBeNull();
    expect(screen.getByTestId("steps-readonly-note")).toBeTruthy();
  });

  it("编辑器自身的保存入口：编辑面挂载后点保存 → 直接拒绝（toast 带原因），caseUpdate 没被调", async () => {
    // 两个编辑入口都已收走，还能让编辑面挂载的是恢复残留草稿——保存闸
    // 不看草稿从哪来，只看草稿基准（当前用例的 stepsJson）解析不了
    localStorage.setItem(
      "uitest-case-draft-12",
      JSON.stringify({
        name: "草稿名",
        baseUrl: "https://a.test",
        description: "",
        tags: "",
        credentialId: null,
        steps: [{ kind: "goto", url: "/login" }],
      }),
    );
    vi.mocked(UitestApi.caseGet)
      .mockReset()
      .mockResolvedValue({ ...CASE_ROW, stepsJson: WARP_STEPS_JSON });
    renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "恢复草稿" }));
    await screen.findByTestId("steps-editor");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(
        toast.getToasts().some((t) => (t as ToastT).title === READ_ONLY_NOTE),
      ).toBe(true),
    );
    expect(UitestApi.caseUpdate).not.toHaveBeenCalled();
    // 编辑态保持（拦截不退出）
    expect(screen.getByTestId("steps-editor")).toBeTruthy();
  });
});

/** 录制接线（第二批 Task 5，spec R17/R19/R20/R21/R22）：CaseDetailView
 *  编排——录制按钮态由 recordStatus 三态驱动；recordStep 经 insertStep 插
 *  入（selected 非 null 插 selected+1 否则尾，R20）；pickResult locator
 *  替换选中步骤指定 hint 行（chain splice 展开）；assert 三分支渲染层组
 *  装 expect 步草案 append；无录制会话的拾取先开空白会话（R19）；录制启
 *  动参数 startUrl 仅绝对 http(s) 才传（相对地址 about:blank 起步）、
 *  credentialId 非 null 才传键（主进程硬拒 null）；JSON 模式录制步骤同
 *  steps prop 变化由 StepsEditor 同步 jsonText（不自动切模式）。PA 批 3
 *  Task 8：pickResult 载荷带 frames 才落步骤——locator 回填与断言三分
 *  支同口径（不带不动、[] 删键、非空写入且是替换不是合并），目标步骤的
 *  表单不出框架区块时不写也不删（expect 的 url / title 等；拾取进行中把
 *  expect 切到这类 matcher 同理。act 的 scroll 自 PA 批 4a 起进 frame——
 *  出区块，照常写入）；删键与否留空数组、以及不出区块的形态上 frames
 *  有无，在 DOM 上都分不出，经 JSON 模式读回步骤数据钉住 */
describe("CaseDetailView 录制接线（第二批 Task 5）", () => {
  const GOTO_A: UitestStep = { kind: "goto", url: "/a" };
  const GOTO_B: UitestStep = { kind: "goto", url: "/b" };
  const ACT_TWO_LOCATORS: UitestStep = {
    kind: "act",
    action: "click",
    locators: [
      { by: "css", selector: ".one" },
      { by: "css", selector: ".two" },
    ],
  };
  const PICK_CHAIN = [{ by: "css", selector: ".picked" }];

  /** 进编辑态并点「录制」——本视图持有会话所有权（#4 事件消费守卫的
   *  正向路径：三录制事件仅所有权方消费） */
  async function startRecording(rowOverride?: Partial<UitestCaseRow>) {
    await enterEdit(rowOverride);
    fireEvent.click(screen.getByRole("button", { name: "录制" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1),
    );
  }

  it("录制启动参数：绝对 baseUrl + 绑定凭据 → recordStart({startUrl, credentialId, caseId 本例})（第三批 spec §3-5）", async () => {
    await enterEdit({ credentialId: 9 });
    fireEvent.click(screen.getByRole("button", { name: "录制" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1),
    );
    expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledWith({
      startUrl: "https://a.test",
      credentialId: 9,
      caseId: 12,
    });
  });

  it("录制启动参数：相对 baseUrl 不传 startUrl（about:blank 起步）；无凭据不传键；caseId 恒带", async () => {
    await enterEdit({ baseUrl: "/relative", credentialId: null });
    fireEvent.click(screen.getByRole("button", { name: "录制" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1),
    );
    expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledWith({
      caseId: 12,
    });
    const input = vi.mocked(UitestApi.recordStart).mock.calls[0][0];
    expect("startUrl" in input).toBe(false);
    expect("credentialId" in input).toBe(false);
  });

  it("recordStart 拒绝（凭据解封失败等）→ toast 录制启动失败", async () => {
    vi.mocked(UitestApi.recordStart).mockRejectedValue(new Error("凭据不可用"));
    await enterEdit();
    fireEvent.click(screen.getByRole("button", { name: "录制" }));
    await waitFor(() =>
      expect(
        toast.getToasts().some((x) => {
          const title = (x as ToastT).title;
          return typeof title === "string" && title.includes("录制启动失败");
        }),
      ).toBe(true),
    );
  });

  it("recordStatus 三态：started → 「停止录制」；stopped → 复位「录制」", async () => {
    await startRecording();
    act(() => emit("uitest:recordStatus", { status: "started" }));
    expect(
      await screen.findByRole("button", { name: "停止录制" }),
    ).toBeTruthy();
    act(() => emit("uitest:recordStatus", { status: "stopped" }));
    expect(await screen.findByRole("button", { name: "录制" })).toBeTruthy();
  });

  it("recordStatus failed → toast 录制已中止（含原因）+ 按钮态复位", async () => {
    await startRecording();
    act(() => emit("uitest:recordStatus", { status: "started" }));
    await screen.findByRole("button", { name: "停止录制" });
    act(() =>
      emit("uitest:recordStatus", { status: "failed", error: "浏览器退出" }),
    );
    await waitFor(() =>
      expect(
        toast.getToasts().some((x) => {
          const title = (x as ToastT).title;
          return typeof title === "string" && title.includes("录制已中止");
        }),
      ).toBe(true),
    );
    expect(await screen.findByRole("button", { name: "录制" })).toBeTruthy();
  });

  it("录制中点「停止录制」→ recordStop IPC", async () => {
    await startRecording();
    act(() => emit("uitest:recordStatus", { status: "started" }));
    fireEvent.click(await screen.findByRole("button", { name: "停止录制" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStop)).toHaveBeenCalledTimes(1),
    );
  });

  it("recordStep 事件 → 步骤插入选中卡之后（selected 场景，R20）", async () => {
    await startRecording({ stepsJson: JSON.stringify([GOTO_A, GOTO_B]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    act(() =>
      emit("uitest:recordStep", { step: { kind: "goto", url: "/rec" } }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(3),
    );
    const cards = screen.getAllByTestId("step-card");
    expect(cards[0].textContent).toContain("/a");
    expect(cards[1].textContent).toContain("/rec");
    expect(cards[2].textContent).toContain("/b");
  });

  it("recordStep 事件 → 无选中卡追加尾部（尾场景，R20）", async () => {
    await startRecording({ stepsJson: JSON.stringify([GOTO_A, GOTO_B]) });
    act(() =>
      emit("uitest:recordStep", { step: { kind: "goto", url: "/rec" } }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(3),
    );
    const cards = screen.getAllByTestId("step-card");
    expect(cards[2].textContent).toContain("/rec");
  });

  // —— recordStep/recordStatus 载荷 caseId 过滤（第三批 spec §3-5：多详情
  //    页同开防串写——caseId 非空且≠本例忽略；缺席=空白拾取会话现状行为）

  it("recordStep 载荷 caseId≠本例 → 忽略（步骤不插入）；recordStatus 同滤（按钮态不翻转）", async () => {
    await startRecording({ stepsJson: JSON.stringify([GOTO_A]) });
    act(() =>
      emit("uitest:recordStep", {
        step: { kind: "goto", url: "/other-case" },
        caseId: 999,
      }),
    );
    expect(screen.getAllByTestId("step-card")).toHaveLength(1);
    // 异例 status 不驱动本视图按钮态（started 也不翻转「停止录制」）
    act(() => emit("uitest:recordStatus", { status: "started", caseId: 999 }));
    expect(screen.getByRole("button", { name: "录制" })).toBeTruthy();
    // 异例 stopped 同样不释放（会话不属本例）
    act(() => emit("uitest:recordStatus", { status: "stopped", caseId: 999 }));
    expect(screen.getByRole("button", { name: "录制" })).toBeTruthy();
  });

  it("recordStep 载荷 caseId=本例 → 照常插入（过滤只拦异例）", async () => {
    await startRecording({ stepsJson: JSON.stringify([GOTO_A]) });
    act(() =>
      emit("uitest:recordStep", {
        step: { kind: "goto", url: "/rec" },
        caseId: 12,
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(2),
    );
    const cards = screen.getAllByTestId("step-card");
    expect(cards[1].textContent).toContain("/rec");
  });

  it("JSON 模式下 recordStep → draft.steps 更新 + 查看态显示同步（不自动切模式，R22）", async () => {
    await startRecording({ stepsJson: JSON.stringify([GOTO_A]) });
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    act(() =>
      emit("uitest:recordStep", { step: { kind: "goto", url: "/rec" } }),
    );
    // 查看态（进入 JSON 模式默认）pretty 回显追加后的步骤
    await waitFor(() =>
      expect(screen.getByTestId("json-highlight-view").textContent).toBe(
        JSON.stringify([GOTO_A, { kind: "goto", url: "/rec" }], null, 2),
      ),
    );
    expect(screen.queryAllByTestId("step-card")).toHaveLength(0);
  });

  it("拾取回填：点定位行「选取元素」→ 先开空白会话再 pickStart(locator)（R19）；pickResult 替换指定 hint（chain splice 展开）", async () => {
    await enterEdit({ stepsJson: JSON.stringify([ACT_TWO_LOCATORS]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[1]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    // 无会话自动开空白会话：recordStart({}) 先于 pickStart
    expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledWith({});
    const startOrder = vi.mocked(UitestApi.recordStart).mock
      .invocationCallOrder[0];
    const pickOrder = vi.mocked(UitestApi.pickStart).mock
      .invocationCallOrder[0];
    expect(startOrder).toBeLessThan(pickOrder);
    // 回填：hint 1（.two）被拾取 chain 替换（splice 展开），.one 保留
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "locator",
          chain: [
            { by: "role", role: "button", name: "提交" },
            { by: "css", selector: ".fallback" },
          ],
        },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("locator-hint-row")).toHaveLength(3),
    );
    expect((screen.getByLabelText("角色名") as HTMLInputElement).value).toBe(
      "button",
    );
    expect(
      (screen.getByLabelText("可访问名（可选）") as HTMLInputElement).value,
    ).toBe("提交");
    const cssInputs = screen.getAllByLabelText(
      "CSS 选择器",
    ) as HTMLInputElement[];
    expect(cssInputs.map((input) => input.value)).toEqual([
      ".one",
      ".fallback",
    ]);
  });

  it("拾取回填无选中卡（拾取中折叠）→ toast 先展开要编辑的步骤", async () => {
    await enterEdit({ stepsJson: JSON.stringify([ACT_TWO_LOCATORS]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledTimes(1),
    );
    // 拾取进行中折叠卡（selected → null）后回填
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    act(() =>
      emit("uitest:pickResult", {
        result: { kind: "locator", chain: [{ by: "css", selector: ".x" }] },
      }),
    );
    await waitFor(() =>
      expect(
        toast.getToasts().some((x) => {
          const title = (x as ToastT).title;
          return (
            typeof title === "string" && title.includes("先展开要编辑的步骤")
          );
        }),
      ).toBe(true),
    );
    // 步骤不被改写（折叠摘要仍显原定位链）
    expect(screen.getAllByTestId("step-card")[0].textContent).toContain(
      "click css:.one >> css:.two",
    );
  });

  it("pickResult 断言三分支 → 渲染层组装 expect 步草案 append（尾部）", async () => {
    await startRecording({ stepsJson: JSON.stringify([GOTO_A]) });
    act(() =>
      emit("uitest:pickResult", {
        result: { kind: "assertVisible", chain: PICK_CHAIN },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(2),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: { kind: "assertText", chain: PICK_CHAIN, text: "你好" },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(3),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: { kind: "assertValue", chain: PICK_CHAIN, value: "v1" },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(4),
    );
    const cards = screen.getAllByTestId("step-card");
    expect(cards[1].textContent).toContain("visible css:.picked");
    expect(cards[2].textContent).toContain('text css:.picked "你好"');
    expect(cards[3].textContent).toContain("value css:.picked value=v1");
  });

  it("pickResult 带 frames：locator 回填一并写入步骤——「所在框架」区块出现并带该路径", async () => {
    await enterEdit({ stepsJson: JSON.stringify([ACT_TWO_LOCATORS]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "locator",
          chain: PICK_CHAIN,
          frames: [[{ by: "css", selector: "#outer" }]],
        },
      }),
    );
    await waitFor(() =>
      expect(
        (
          screen
            .getByTestId("frame-path-editor")
            .querySelector("input") as HTMLInputElement
        ).value,
      ).toBe("#outer"),
    );
  });

  it("pickResult 断言分支带 frames → 组装的 expect 步带 frames（卡片摘要带 frame: 前缀）", async () => {
    const frames = [[{ by: "css", selector: "#outer" }]];
    await startRecording({ stepsJson: JSON.stringify([GOTO_A]) });
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "assertVisible",
          chain: PICK_CHAIN,
          frames,
        },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(2),
    );
    expect(screen.getAllByTestId("step-card")[1].textContent).toContain(
      "frame: #outer visible css:.picked",
    );
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "assertText",
          chain: PICK_CHAIN,
          text: "你好",
          frames,
        },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(3),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "assertValue",
          chain: PICK_CHAIN,
          value: "v1",
          frames,
        },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(4),
    );
    expect(screen.getAllByTestId("step-card")[2].textContent).toContain(
      'frame: #outer text css:.picked "你好"',
    );
    expect(screen.getAllByTestId("step-card")[3].textContent).toContain(
      "frame: #outer value css:.picked value=v1",
    );
  });

  it("pickResult 不带 frames → 不动步骤既有 frames；带 frames: [] → 删掉 frames 键（框架层清空）", async () => {
    const inFrame = {
      ...ACT_TWO_LOCATORS,
      frames: [[{ by: "css", selector: "#outer" }]],
    };
    await enterEdit({ stepsJson: JSON.stringify([inFrame]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "locator",
          chain: [{ by: "css", selector: ".replaced" }],
        },
      }),
    );
    await waitFor(() =>
      expect(
        (screen.getAllByLabelText("CSS 选择器")[0] as HTMLInputElement).value,
      ).toBe(".replaced"),
    );
    // frames 没被动：框架层还在，值不变（区块对 act 步骤常显，不能拿它在不在场当证据）
    expect(screen.getAllByTestId("frame-level")).toHaveLength(1);
    expect(
      (
        screen
          .getByTestId("frame-path-editor")
          .querySelector("input") as HTMLInputElement
      ).value,
    ).toBe("#outer");
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "locator",
          chain: [{ by: "css", selector: ".again" }],
          frames: [],
        },
      }),
    );
    await waitFor(() =>
      expect(
        (screen.getAllByLabelText("CSS 选择器")[0] as HTMLInputElement).value,
      ).toBe(".again"),
    );
    // frames: [] → 删键：框架层清空（区块仍在，只剩「添加框架层」）
    expect(screen.queryByTestId("frame-level")).toBeNull();
  });

  it("pickResult 带 frames: [] → 回填删掉的是 frames 键本身、断言组装步不落键（JSON 模式读回步骤数据）", async () => {
    const inFrame = {
      ...ACT_TWO_LOCATORS,
      frames: [[{ by: "css", selector: "#outer" }]],
    };
    await enterEdit({ stepsJson: JSON.stringify([inFrame]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: { kind: "locator", chain: PICK_CHAIN, frames: [] },
      }),
    );
    await waitFor(() =>
      expect(
        (screen.getAllByLabelText("CSS 选择器")[0] as HTMLInputElement).value,
      ).toBe(".picked"),
    );
    const trigger = screen.getByRole("button", { name: "添加断言" });
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("menuitem", { name: "断言文本" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("assertText"),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "assertText",
          chain: PICK_CHAIN,
          text: "你好",
          frames: [],
        },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(2),
    );
    // 留 frames: [] 同样不出框架层——上一条只读得出「层清空」。这里读回
    // 步骤数据：act 步的 frames 键被删掉（不是留空数组），组装的 expect
    // 步不落 frames 键——stepsJson 与 JSON 视图都不出现 frames（先锚定
    // 视图里确实是回填后的步骤数据，否定断言才可信）
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const jsonText =
      screen.getByTestId("json-highlight-view").textContent ?? "";
    expect(jsonText).toContain('"selector": ".picked"');
    expect(jsonText).not.toContain("frames");
  });

  it("scroll 步上拾取带 frames 的结果 → 照常写入（PA 批 4a：scroll 进 frame，表单出区块）", async () => {
    const scroll: UitestStep = {
      kind: "act",
      action: "scroll",
      locators: [{ by: "css", selector: "#target" }],
      frames: [[{ by: "css", selector: "#outer" }]],
    };
    await enterEdit({ stepsJson: JSON.stringify([scroll]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "locator",
          chain: PICK_CHAIN,
          frames: [[{ by: "css", selector: "#inner" }]],
        },
      }),
    );
    await waitFor(() =>
      expect(
        (screen.getAllByLabelText("CSS 选择器")[0] as HTMLInputElement).value,
      ).toBe(".picked"),
    );
    // DOM 序：步骤定位链在前、框架层在后——框架层的值换成载荷的 #inner
    // （节点在 waitFor 内现抓：回填触发的重渲染若换节点，外抓的引用会
    // 一直读到旧值而误超时）
    await waitFor(() =>
      expect(
        (screen.getAllByLabelText("CSS 选择器")[1] as HTMLInputElement).value,
      ).toBe("#inner"),
    );
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const jsonText =
      screen.getByTestId("json-highlight-view").textContent ?? "";
    expect(jsonText).toContain("#inner");
    expect(jsonText).not.toContain("#outer");
  });

  it("pickResult 非空 frames 回填到已有 frames 的步骤 → 替换不是合并（JSON 模式读回只有新路径）", async () => {
    const inFrame = {
      ...ACT_TWO_LOCATORS,
      frames: [[{ by: "css", selector: "#outer" }]],
    };
    await enterEdit({ stepsJson: JSON.stringify([inFrame]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "locator",
          chain: PICK_CHAIN,
          frames: [[{ by: "css", selector: "#inner" }]],
        },
      }),
    );
    await waitFor(() =>
      expect(
        (screen.getAllByLabelText("CSS 选择器")[0] as HTMLInputElement).value,
      ).toBe(".picked"),
    );
    // 读回整步：定位行 0 被拾取链替换（行 1 的 .two 保留），frames 恰是新路径
    // 一层（合并会读回 #outer、#inner 两层）
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const jsonText =
      screen.getByTestId("json-highlight-view").textContent ?? "";
    expect(JSON.parse(jsonText)).toEqual([
      {
        ...inFrame,
        locators: [...PICK_CHAIN, { by: "css", selector: ".two" }],
        frames: [[{ by: "css", selector: "#inner" }]],
      },
    ]);
  });

  it("拾取进行中把 expect 切到 url（表单不出框架区块）、结果才到 → frames 不写也不删（JSON 模式读回）", async () => {
    const text: UitestStep = {
      kind: "expect",
      matcher: "text",
      locators: [{ by: "css", selector: "#n" }],
      args: { text: "1" },
    };
    await enterEdit({ stepsJson: JSON.stringify([text]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    // 拾取在途：切到不出框架区块的 url，拾取结果随后才到
    await selectOption(screen.getByLabelText("断言类型"), "url");
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "locator",
          chain: PICK_CHAIN,
          frames: [[{ by: "css", selector: "#outer" }]],
        },
      }),
    );
    // 切回定位类：定位链已被替换（回填确实发生），框架层没有出现
    await selectOption(screen.getByLabelText("断言类型"), "text");
    await waitFor(() =>
      expect(
        (screen.getAllByLabelText("CSS 选择器")[0] as HTMLInputElement).value,
      ).toBe(".picked"),
    );
    expect(screen.queryByTestId("frame-level")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const jsonText =
      screen.getByTestId("json-highlight-view").textContent ?? "";
    expect(JSON.parse(jsonText)).toEqual([{ ...text, locators: PICK_CHAIN }]);
  });

  it("「添加断言」下拉 → 无会话自动开空白会话 + pickStart(kind)", async () => {
    await enterEdit();
    const trigger = screen.getByRole("button", { name: "添加断言" });
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("menuitem", { name: "断言文本" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("assertText"),
    );
    expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledWith({});
  });

  it("拾取进行中提示条：「取消拾取」→ pickCancel IPC 被调 + 提示本地消失；pickResult 到达同样收起（第三批 spec §3-3）", async () => {
    await enterEdit({ stepsJson: JSON.stringify([ACT_TWO_LOCATORS]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledTimes(1),
    );
    // 拾取提示条出现（取消入口同区）
    expect(await screen.findByTestId("pick-hint")).toBeTruthy();
    expect(screen.getByTestId("pick-hint").textContent).toContain("选取元素");
    fireEvent.click(screen.getByRole("button", { name: "取消拾取" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickCancel)).toHaveBeenCalledTimes(1),
    );
    // 消失链路是本地复位（cancelPick 主进程无事件回流）
    await waitFor(() => expect(screen.queryByTestId("pick-hint")).toBeNull());

    // 再发起拾取 → pickResult 到达同样收起
    fireEvent.click(screen.getAllByTestId("locator-pick")[0]);
    await waitFor(() =>
      expect(screen.queryByTestId("pick-hint")).not.toBeNull(),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: { kind: "locator", chain: [{ by: "css", selector: ".x" }] },
      }),
    );
    await waitFor(() => expect(screen.queryByTestId("pick-hint")).toBeNull());
  });

  it("选中卡下连发 recordStep：锚点随插推进，依次落 selected+1 链不逆序（fix #1）", async () => {
    await startRecording({ stepsJson: JSON.stringify([GOTO_A, GOTO_B]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    act(() => {
      emit("uitest:recordStep", { step: { kind: "goto", url: "/s1" } });
      emit("uitest:recordStep", { step: { kind: "goto", url: "/s2" } });
    });
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(4),
    );
    const cards = screen.getAllByTestId("step-card");
    expect(cards[0].textContent).toContain("/a");
    expect(cards[1].textContent).toContain("/s1");
    expect(cards[2].textContent).toContain("/s2");
    expect(cards[3].textContent).toContain("/b");
    // 视觉选中随最后插入步推进（照编辑器 addStep 的 applySelected 模式
    // ——拾取目标 ref 与展开卡不脱节）
    const forms = screen.getAllByTestId("step-form-goto");
    expect(forms).toHaveLength(1);
    expect(cards[2].contains(forms[0])).toBe(true);
  });

  it("背靠背 recordStep 同步双发：两步都在（fix #2 函数式更新丢步回归）", async () => {
    await startRecording({ stepsJson: JSON.stringify([GOTO_A, GOTO_B]) });
    act(() => {
      emit("uitest:recordStep", { step: { kind: "goto", url: "/s1" } });
      emit("uitest:recordStep", { step: { kind: "goto", url: "/s2" } });
    });
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(4),
    );
    const texts = screen
      .getAllByTestId("step-card")
      .map((card) => card.textContent);
    expect(texts[2]).toContain("/s1");
    expect(texts[3]).toContain("/s2");
  });

  it("录制插入跨 undo 栈（第三批 spec §3-6 销账核实）：undo 可回到插入前态、redo 可恢复（外部变化并入历史不重置）", async () => {
    await startRecording({ stepsJson: JSON.stringify([GOTO_A, GOTO_B]) });
    // 先做一次手工编辑垫栈（undo 语义跨录制不整体失效的观察点）
    fireEvent.click(screen.getAllByRole("button", { name: "复制此步" })[0]);
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(3),
    );
    act(() =>
      emit("uitest:recordStep", { step: { kind: "goto", url: "/rec" } }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(4),
    );
    // undo ×1：撤掉录制插入步（回到插入前 3 步态）
    const undoButton = screen.getByRole("button", {
      name: "撤销",
    }) as HTMLButtonElement;
    expect(undoButton.disabled).toBe(false);
    fireEvent.click(undoButton);
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(3),
    );
    // redo：恢复录制插入步（锚点 null → 插入落末位）
    const redoButton = screen.getByRole("button", {
      name: "重做",
    }) as HTMLButtonElement;
    expect(redoButton.disabled).toBe(false);
    fireEvent.click(redoButton);
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(4),
    );
    expect(screen.getAllByTestId("step-card")[3].textContent).toContain("/rec");
    // undo 仍可继续回退手工编辑（栈未因录制插入清空）
    fireEvent.click(undoButton);
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(3),
    );
    fireEvent.click(undoButton);
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(2),
    );
  });

  it("录制中取消编辑 → 自动 recordStop（fix #3：退出编辑即放弃本条落点）", async () => {
    await startRecording();
    act(() => emit("uitest:recordStatus", { status: "started" }));
    await screen.findByRole("button", { name: "停止录制" });
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStop)).toHaveBeenCalledTimes(1),
    );
    // 退出编辑态（StepsEditor 卸载、停止面随编辑器消失）
    await waitFor(() =>
      expect(screen.queryByTestId("steps-editor")).toBeNull(),
    );
  });

  it("录制中保存成功 → 自动 recordStop（fix #3）", async () => {
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(CASE_ROW);
    await startRecording();
    act(() => emit("uitest:recordStatus", { status: "started" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStop)).toHaveBeenCalledTimes(1),
    );
  });

  it("他视图启动的录制事件不被本视图消费（fix #4 所有权守卫）", async () => {
    await enterEdit({ stepsJson: JSON.stringify([GOTO_A]) });
    // 未持有会话所有权：started/recordStep/pickResult 全部忽略
    act(() => {
      emit("uitest:recordStatus", { status: "started" });
      emit("uitest:recordStep", { step: { kind: "goto", url: "/foreign" } });
      emit("uitest:pickResult", {
        result: { kind: "assertVisible", chain: PICK_CHAIN },
      });
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole("button", { name: "停止录制" })).toBeNull();
    expect(screen.getAllByTestId("step-card")).toHaveLength(1);
    // 本视图启动后恢复消费
    fireEvent.click(screen.getByRole("button", { name: "录制" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1),
    );
    act(() =>
      emit("uitest:recordStep", { step: { kind: "goto", url: "/own" } }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(2),
    );
  });

  it("重开覆盖时序：会话存活再点录制 → 中间态 stopped 不释放所有权，started 消费 + 后续 recordStep 不丢（fix round 2）", async () => {
    await enterEdit({ stepsJson: JSON.stringify([GOTO_A]) });
    // 模拟 host 重开语义（vi.fn 无重开面是测试盲区根因）：会话存活时主
    // 进程 recordStart 先 recorderHost().stop() 善后旧会话——stopped 广
    // 播有意不抑制（uitest-ipc.ts 注释），随后 started 再 resolve。事件
    // 在 recordStart 在途窗口内依序派发
    vi.mocked(UitestApi.recordStart).mockImplementation(async () => {
      emit("uitest:recordStatus", { status: "stopped" });
      emit("uitest:recordStatus", { status: "started" });
    });
    fireEvent.click(screen.getByRole("button", { name: "录制" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1),
    );
    // recording 态最终 true：中间态 stopped 若释放所有权，紧随的 started
    // 被守卫忽略——按钮不翻转、本会话 recordStep/pickResult 全静默丢弃
    // （每次重试重演同环）
    expect(
      await screen.findByRole("button", { name: "停止录制" }),
    ).toBeTruthy();
    // 所有权存活：后续 recordStep 仍被消费
    act(() =>
      emit("uitest:recordStep", { step: { kind: "goto", url: "/rec" } }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(2),
    );
  });

  it("停录冲刷：点停止 → flush 的 recordStep 先于 stopped 到达仍被消费（final #1）", async () => {
    await startRecording({ stepsJson: JSON.stringify([GOTO_A]) });
    act(() => emit("uitest:recordStatus", { status: "started" }));
    await screen.findByRole("button", { name: "停止录制" });
    fireEvent.click(screen.getByRole("button", { name: "停止录制" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStop)).toHaveBeenCalledTimes(1),
    );
    // 「输完最后字段→点停止录制」收尾流：host.stop() 冲刷缓发合并段
    // fill（末值）经 recordStep 广播回来——所有权延迟到 stopped 释放，
    // 该步不被守卫丢弃
    act(() =>
      emit("uitest:recordStep", {
        step: {
          kind: "act",
          action: "fill",
          locators: [{ by: "css", selector: ".name" }],
          value: "末值",
        },
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByTestId("step-card")).toHaveLength(2),
    );
    // stopped 终结：所有权随 stopped 释放，其后 recordStep 不再消费
    act(() => emit("uitest:recordStatus", { status: "stopped" }));
    await act(async () => {
      await Promise.resolve();
    });
    act(() =>
      emit("uitest:recordStep", { step: { kind: "goto", url: "/late" } }),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getAllByTestId("step-card")).toHaveLength(2);
  });

  it("录制中卸载（路由离开）→ 自动 recordStop（final #2：不留孤儿 headed 会话）", async () => {
    const { unmount } = renderCaseView();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "编辑步骤" }));
    await screen.findByTestId("steps-editor");
    fireEvent.click(screen.getByRole("button", { name: "录制" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStart)).toHaveBeenCalledTimes(1),
    );
    act(() => emit("uitest:recordStatus", { status: "started" }));
    // draft 干净可直接导航离开（useBlocker 只拦 dirty）——卸载即停录
    // （冲刷无处落地=放弃，语义正确）
    unmount();
    await waitFor(() =>
      expect(vi.mocked(UitestApi.recordStop)).toHaveBeenCalledTimes(1),
    );
  });

  it("卸载 off：三录制事件监听器移除", async () => {
    const { unmount } = renderCaseView();
    await screen.findByText("登录冒烟");
    expect(listeners.get("uitest:recordStep")).toHaveLength(1);
    expect(listeners.get("uitest:recordStatus")).toHaveLength(1);
    expect(listeners.get("uitest:pickResult")).toHaveLength(1);
    unmount();
    expect((listeners.get("uitest:recordStep") ?? []).length).toBe(0);
    expect((listeners.get("uitest:recordStatus") ?? []).length).toBe(0);
    expect((listeners.get("uitest:pickResult") ?? []).length).toBe(0);
  });
});

// PA 批 4a Task 8 追加：drag 的目标定位链拾取回填 step.to；拾取进行中切离
// drag、删掉被拾取的目标行。
describe("drag 目标定位链的拾取回填（PA 批 4a）", () => {
  const emptyTargetDrag = (): UitestStep => ({
    kind: "act",
    action: "drag",
    locators: [{ by: "css", selector: "#item" }],
    to: [{ by: "css", selector: "" }],
  });

  it("drag 的目标行「选取元素」→ 回填 step.to（源 locators 不动；载荷的 frames 不落到步骤上）", async () => {
    await enterEdit({ stepsJson: JSON.stringify([emptyTargetDrag()]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    // DOM 序：源定位行的选取按钮在前，目标行的在后
    fireEvent.click(screen.getAllByTestId("locator-pick")[1]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    act(() =>
      emit("uitest:pickResult", {
        result: {
          kind: "locator",
          chain: [{ by: "css", selector: ".bin" }],
          frames: [[{ by: "css", selector: "#elsewhere" }]],
        },
      }),
    );
    await waitFor(() =>
      expect(
        (screen.getAllByLabelText("CSS 选择器")[1] as HTMLInputElement).value,
      ).toBe(".bin"),
    );
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const jsonText =
      screen.getByTestId("json-highlight-view").textContent ?? "";
    expect(jsonText).toContain('"selector": "#item"');
    expect(jsonText).toContain('"selector": ".bin"');
    expect(jsonText).not.toContain("#elsewhere");
  });

  it("拾取进行中把 drag 切成 click（目标行随之消失）、结果才到 → 步骤不被改写", async () => {
    await enterEdit({ stepsJson: JSON.stringify([emptyTargetDrag()]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[1]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    await selectOption(screen.getByLabelText("动作"), "click");
    act(() =>
      emit("uitest:pickResult", {
        result: { kind: "locator", chain: [{ by: "css", selector: ".x" }] },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const jsonText =
      screen.getByTestId("json-highlight-view").textContent ?? "";
    expect(jsonText).toContain('"action": "click"');
    expect(jsonText).toContain('"selector": "#item"');
    expect(jsonText).not.toContain(".x");
  });

  it("拾取进行中删掉被拾取的目标行（to 成空链）、结果才到 → 行号越界，步骤不被改写", async () => {
    await enterEdit({ stepsJson: JSON.stringify([emptyTargetDrag()]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.click(screen.getAllByTestId("locator-pick")[1]);
    await waitFor(() =>
      expect(vi.mocked(UitestApi.pickStart)).toHaveBeenCalledWith("locator"),
    );
    // 删掉目标链唯一的一行（DOM 序：源定位行的移除按钮在前，目标行的在后）
    fireEvent.click(screen.getAllByRole("button", { name: "移除" })[1]);
    // 场景锚：只剩源定位链那一行、值仍是 #item——目标行确实删掉了（to 成
    // 空链）；若误删了源行，剩下的是空值的目标行
    expect(
      (screen.getByLabelText("CSS 选择器") as HTMLInputElement).value,
    ).toBe("#item");
    act(() =>
      emit("uitest:pickResult", {
        result: { kind: "locator", chain: [{ by: "css", selector: ".x" }] },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    const jsonText =
      screen.getByTestId("json-highlight-view").textContent ?? "";
    // 读回整步：仍是 to 为空链的 drag 步——源定位链与 to 都没被拾取链改写
    expect(JSON.parse(jsonText)).toEqual([
      {
        kind: "act",
        action: "drag",
        locators: [{ by: "css", selector: "#item" }],
        to: [],
      },
    ]);
  });
});

// PA 批 4b 合并后补充修复（台账 P3-12）：表单模式保存先过一遍 parseSteps。
// 完整度闸不镜像 schema 的全部规则——手写文件名含 `/` 的 upload 步按闸是
// 「完整」的（文件名非空、内容非空），此前能从表单模式落库；落库后详情面
// 即转只读（上方「解析不了的步骤转只读」一组的 stepsError 守卫），编辑器
// 里没有修复出口。JSON 模式早有同款错误面（editor.stepsInvalid）。
describe("CaseDetailView 表单模式保存过 schema（PA 批 4b 合并后补充修复）", () => {
  const CONTENT = "id,name\n1,x";
  /** 合法的 upload 步（用例的基准步骤） */
  const UPLOAD_STEP: UitestStep = {
    kind: "act",
    action: "upload",
    locators: [{ by: "css", selector: "#file" }],
    files: [{ name: "a.csv", content: CONTENT }],
  };
  /** 文件名含 `/`——过得了完整度闸、过不了 schema */
  const SLASH_NAME_STEP: UitestStep = {
    ...UPLOAD_STEP,
    files: [{ name: "docs/a.csv", content: CONTENT }],
  };
  /** 保存被拒的 toast：原因取真实 parseSteps 的报错（不在测试里重写 zod 文案） */
  const INVALID_NOTE = `步骤校验失败：${parseStepsError(
    serializeSteps([SLASH_NAME_STEP]),
  )}`;

  /** 进编辑态、展开 upload 步，经表单把文件名改成 name */
  async function renameUploadFile(name: string) {
    await enterEdit({ stepsJson: JSON.stringify([UPLOAD_STEP]) });
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[0]);
    fireEvent.change(screen.getByLabelText("文件名"), {
      target: { value: name },
    });
  }

  /** 保存被拒的三点观察：toast 带原因、更新接口没被调、仍在编辑态（保存
   *  按钮没停在 saving 态） */
  async function expectSaveRejected() {
    await waitFor(() =>
      expect(
        toast.getToasts().some((t) => (t as ToastT).title === INVALID_NOTE),
      ).toBe(true),
    );
    expect(UitestApi.caseUpdate).not.toHaveBeenCalled();
    expect(screen.getByTestId("steps-editor")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "保存" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  }

  /** toast 标题里带「步骤校验失败：」前缀的——schema 校验那条（来源守卫的
   *  只读说明同前缀，本组场景的来源都解析得了，不会出） */
  const schemaToasts = () =>
    toast.getToasts().filter((t) => {
      const title = (t as ToastT).title;
      return typeof title === "string" && title.includes("步骤校验失败：");
    });

  it("完整但过不了 schema 的 upload 步（文件名含 /）→ 保存被拒：toast 带原因、caseUpdate 没被调、仍在编辑态", async () => {
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(CASE_ROW);
    await renameUploadFile("docs/a.csv");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await expectSaveRejected();
    // 草稿不丢：文件名仍是用户填的值，就地可改
    expect((screen.getByLabelText("文件名") as HTMLInputElement).value).toBe(
      "docs/a.csv",
    );
  });

  it("把文件名改成合法的再保存 → 照常发出更新（闸没有多拦）：patch 的 stepsJson 是改后的步骤", async () => {
    vi.mocked(UitestApi.caseUpdate).mockResolvedValue(CASE_ROW);
    await renameUploadFile("docs/a.csv");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await expectSaveRejected();
    fireEvent.change(screen.getByLabelText("文件名"), {
      target: { value: "b.csv" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledTimes(1),
    );
    expect(vi.mocked(UitestApi.caseUpdate)).toHaveBeenCalledWith(
      12,
      expect.objectContaining({
        stepsJson: serializeSteps([
          { ...UPLOAD_STEP, files: [{ name: "b.csv", content: CONTENT }] },
        ]),
      }),
    );
  });

  it("闸的先后：第 1 步不完整、第 2 步的 upload 文件名含 / → 只出完整度那条 toast（schema 校验排在完整度闸之后）", async () => {
    await enterEdit({
      stepsJson: JSON.stringify([{ kind: "goto", url: "" }, UPLOAD_STEP]),
    });
    // 夹具不能直接带非法步骤（来源解析不了会转只读）——第 2 步经表单改出非法文件名
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[1]);
    fireEvent.change(screen.getByLabelText("文件名"), {
      target: { value: "docs/a.csv" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(
        toast
          .getToasts()
          .some((t) => (t as ToastT).title === "第 1 步不完整：缺少目标地址"),
      ).toBe(true),
    );
    // schema 那条没出（顺序反过来会先报第 2 步的文件名）；更新接口没被调
    expect(schemaToasts()).toHaveLength(0);
    expect(UitestApi.caseUpdate).not.toHaveBeenCalled();
  });
});
