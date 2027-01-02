// @vitest-environment jsdom
/**
 * TeamRunPanel 团队 tab「调度」「运行」两区回归（uitest 四期三线 T5，
 * spec 2026-11-29 §6，经 TeamLibraryPanel 门控挂载）：
 * - 门控：连接 capability 含 uitestRun（运行时上报值）才渲染两区——无键
 *   隐藏零报错（scheduleList/runList/caseRun 零调用，团队用例面照旧）
 * - 调度区：列表行（名称/下次运行/启用态/创建者/目标用例数）+ 权限分支
 *   （owner → 立即运行/暂停/删除全操作；member → 操作隐藏 + 「仅创建者
 *   或 owner」徽标）；新建对话框（名称+SchedulePicker+中心用例多选）
 *   → scheduleCreate {name, scheduleJson, centralCaseIds} 调用形状；关框后
 *   焦点回到「新建调度」按钮（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90——没有
 *   触发器的对话框经 useReturnFocus 还焦点）
 * - toggle/runNow/delete 调用形状（owner 侧）+ 受理 toast
 * - 运行区：runList 行（用例名/触发来源/状态/步骤统计/触发者）+ 按用例
 *   筛选 + 详情展开（步骤行 + 截图/diff 内嵌图经 runArtifact——src 为
 *   data:<mime>;base64,<payload> 形状）
 * - 用例列表行「运行」按钮：caseRun {centralCaseId} → 受理 toast
 *   「已提交，运行列表稍后可见」
 * - 关注铃铛（四期五线 T3，spec 2026-11-30 §3）：following 态=
 *   followList+列表行合并判定；未关注点击载荷（followToggle {targetType,
 *   targetId}）+ 乐观翻转 / 已关注再点取消 / 失败回滚 toast；调度行铃铛
 *   同款（schedule 粒度）；server:event:<connId> uitestRun.finished →
 *   runList 失效刷新（10s 轮询双保险）
 * mock：UitestRunApi 九方法+follow 两法+flake 聚合 / ServerApi.listConnections /
 * TeamApi.teamInfo / CaseLibraryApi / UitestApi.casePullFromTeam /
 * WorkspaceApi.list / sonner / ipcRenderer 全局桩——真实 i18n（zh-CN）据
 * 文案断言。
 * 抖动徽章 >200 降级（批 7 散点收尾）：201 行零 flakeSummary 调用、
 * 恰 200 行照常发起（上限与 server flake-summary zod max(200) 同源）。
 * 混版本门控（FG 批，台账 P2-9）：conn() 缺省夹具带 uitestFrames（既有用例因此
 * 零详情请求）；连接没上报它时，新建调度 / 调度行「立即运行」两个入口经
 * useFramesGate 拦下带 frames 的用例（文件末尾 describe）。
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
import {
  QueryClient,
  QueryClientProvider,
  type QueryObserverOptions,
} from "@tanstack/react-query";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import "../../src-react/i18n";
import type { ConnectionView } from "../../src-react/domains/ai/server/api/server.api";
import ServerApi from "../../src-react/domains/ai/server/api/server.api";
import TeamApi from "../../src-react/domains/ai/server/api/team.api";
import CaseLibraryApi, {
  type CentralCaseDetail,
  type CentralCaseSummary,
} from "../../src-react/domains/ai/uitest/api/case-library.api";
import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import UitestRunApi, {
  type TeamRunDetail,
  type TeamRunRow,
  type TeamScheduleRow,
} from "../../src-react/domains/ai/uitest/api/uitest-run.api";
import {
  WorkspaceApi,
  type WorkspaceRecord,
} from "../../src-react/domains/ai/api/workspace.api";
import { toast } from "sonner";
import TeamLibraryPanel from "../../src-react/domains/ai/uitest/components/TeamLibraryPanel";

// Radix Select/Checkbox 交互桩（team-library-panel.test 先例）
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
afterAll(() => {
  vi.unstubAllGlobals();
});

vi.mock(
  "../../src-react/domains/ai/server/api/server.api",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../src-react/domains/ai/server/api/server.api")
      >();
    return {
      ...actual,
      default: { ...actual.default, listConnections: vi.fn() },
    };
  },
);

vi.mock("../../src-react/domains/ai/server/api/team.api", () => ({
  default: { teamInfo: vi.fn() },
}));

vi.mock(
  "../../src-react/domains/ai/uitest/api/case-library.api",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../src-react/domains/ai/uitest/api/case-library.api")
      >();
    return {
      ...actual,
      default: {
        ...actual.default,
        list: vi.fn(),
        get: vi.fn(),
        versions: vi.fn(),
        lease: vi.fn(),
        leaseHeartbeat: vi.fn(),
        leaseRelease: vi.fn(),
      },
    };
  },
);

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: { casePullFromTeam: vi.fn() },
}));

vi.mock("../../src-react/domains/ai/uitest/api/uitest-run.api", () => ({
  default: {
    scheduleList: vi.fn(),
    scheduleCreate: vi.fn(),
    scheduleDelete: vi.fn(),
    scheduleToggle: vi.fn(),
    scheduleRunNow: vi.fn(),
    caseRun: vi.fn(),
    runList: vi.fn(),
    runGet: vi.fn(),
    runArtifact: vi.fn(),
    followToggle: vi.fn(),
    followList: vi.fn(),
    flakeSummary: vi.fn(),
  },
}));

vi.mock("../../src-react/domains/ai/api/workspace.api", () => ({
  WorkspaceApi: { list: vi.fn() },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

// —— ipc 事件桩（case-detail-view.test 先例）：TeamRunPanel 订阅
//    server:event:<connId>，emit 驱动 runList 刷新断言 ——
type Handler = (event: unknown, ...args: unknown[]) => void;
const listeners = new Map<string, Handler[]>();
vi.stubGlobal("ipcRenderer", {
  on: (channel: string, handler: Handler) => {
    const arr = listeners.get(channel) ?? [];
    arr.push(handler);
    listeners.set(channel, arr);
    return () => {
      listeners.set(
        channel,
        (listeners.get(channel) ?? []).filter((h) => h !== handler),
      );
    };
  },
});

/** 触发主进程事件广播（payload 取 args[0]） */
function emit(channel: string, payload: unknown) {
  for (const handler of [...(listeners.get(channel) ?? [])]) {
    handler({}, payload);
  }
}

// —— 文案锚（真实 zh-CN 资源；实现侧 i18n key 与此一一对应） ——
const COPY = {
  scheduleTitle: "调度",
  scheduleCreateButton: "新建调度",
  scheduleEmpty: "暂无调度——点「新建调度」为中心用例配置团队定时回归",
  scheduleNextRun: "下次运行",
  scheduleCreatedBy: "创建者 张三",
  scheduleTargetCount: "目标 1 个用例",
  schedulePausedBadge: "已暂停",
  scheduleOwnerOnlyBadge: "仅创建者或 owner 可操作",
  scheduleNameLabel: "调度名称",
  scheduleCasesLabel: "目标用例",
  scheduleCreateAction: "创建",
  scheduleCreated: "已创建调度",
  schedulePausedToast: "调度已暂停",
  scheduleDeleted: "已删除调度",
  scheduleRunNowSubmitted: "已触发，运行列表稍后可见",
  scheduleDeleteTitle: "删除调度",
  runTitle: "运行",
  runEmpty: "暂无运行记录——立即运行或等待调度触发",
  runFilterAll: "全部用例",
  runTriggeredBy: "触发者 张三",
  caseRunButton: "运行",
  caseRunSubmitted: "已提交，运行列表稍后可见",
  followButton: "关注",
  followingButton: "已关注",
  followOk: "已关注，运行终态将通知本机",
  unfollowOk: "已取消关注",
  // 插值定值：mock 拒绝消息「请求失败」→ mapIpcError 原文内插
  followFailed: "关注操作失败：请求失败",
};

function conn(over: Partial<ConnectionView> = {}): ConnectionView {
  return {
    id: "c1",
    name: "团队无头端",
    mode: "direct",
    baseUrl: "http://127.0.0.1:3000",
    state: "connected",
    capabilities: ["chat", "team", "caseLibrary", "uitestRun", "uitestFrames"],
    memberAk: "ak-1",
    ...over,
  } as ConnectionView;
}

function centralCase(
  p: Partial<CentralCaseSummary> & Pick<CentralCaseSummary, "id" | "name">,
): CentralCaseSummary {
  return {
    baseUrl: "https://a.test",
    description: null,
    tagsJson: null,
    version: 3,
    createdBy: "张三",
    lastModifiedBy: "李四",
    lastModifiedAt: "2026-11-28T00:00:00.000Z",
    editing: null,
    ...p,
  };
}

function centralDetail(
  p: Partial<CentralCaseDetail> & Pick<CentralCaseDetail, "id" | "name">,
): CentralCaseDetail {
  return { ...centralCase(p), stepsJson: '[{"kind":"goto","url":"/login"}]' };
}

function scheduleRow(p: Partial<TeamScheduleRow> = {}): TeamScheduleRow {
  return {
    taskId: 5,
    name: "夜间回归",
    scheduleJson: JSON.stringify({
      mode: "periodic",
      kind: "daily",
      time: "09:00",
    }),
    scheduleText: "每天 09:00",
    centralCaseIds: ["cc-1"],
    enabled: true,
    status: "active",
    statusNote: null,
    lastRunAt: null,
    nextRunAt: "2026-11-30T01:00:00.000Z",
    createdBy: "张三",
    mine: true,
    ...p,
  };
}

function runRow(p: Partial<TeamRunRow> = {}): TeamRunRow {
  return {
    id: "run-1",
    centralCaseId: "cc-1",
    triggerType: "manual",
    status: "passed",
    stepTotal: 2,
    stepPassed: 2,
    stepFailed: 0,
    triggeredBy: "张三",
    automationRunId: null,
    startedAt: "2026-11-29T01:00:00.000Z",
    finishedAt: "2026-11-29T01:00:03.000Z",
    errorText: null,
    ...p,
  };
}

function runDetail(p: Partial<TeamRunDetail> = {}): TeamRunDetail {
  return {
    ...runRow(p),
    stepsSnapshotJson: '[{"kind":"goto","url":"/login"}]',
    steps: [
      {
        id: "s1",
        runId: "run-1",
        stepIndex: 0,
        stepTitle: "打开登录页",
        status: "passed",
        errorClass: null,
        errorText: null,
        screenshotRelPath: "uitest/runs/run-1/step-0.png",
        diffImageRelPath: null,
        durationMs: 1200,
      },
      {
        id: "s2",
        runId: "run-1",
        stepIndex: 1,
        stepTitle: "断言标题",
        status: "failed",
        errorClass: "assertion",
        errorText: "标题不匹配",
        screenshotRelPath: "uitest/runs/run-1/step-1.png",
        diffImageRelPath: "uitest/runs/run-1/step-1-diff.png",
        durationMs: 300,
      },
    ],
    ...p,
  };
}

function renderPanel() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <TeamLibraryPanel />
    </QueryClientProvider>,
  );
}

/** Radix Select 选项切换（team-library-panel.test 先例） */
async function selectOption(trigger: HTMLElement, optionName: string) {
  fireEvent.pointerDown(trigger, {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
  fireEvent.click(await screen.findByRole("option", { name: optionName }));
}

const DEFAULT_DETAIL = centralDetail({ id: "cc-1", name: "登录冒烟" });

beforeEach(() => {
  vi.mocked(ServerApi.listConnections)
    .mockReset()
    .mockResolvedValue({
      activeConnId: null,
      connections: [conn()],
    });
  vi.mocked(TeamApi.teamInfo)
    .mockReset()
    .mockResolvedValue({ claimed: true, role: "owner" });
  vi.mocked(WorkspaceApi.list)
    .mockReset()
    .mockResolvedValue([{ id: 7, name: "默认空间" } as WorkspaceRecord]);
  vi.mocked(UitestApi.casePullFromTeam)
    .mockReset()
    .mockResolvedValue({ caseId: 9, created: true });
  vi.mocked(CaseLibraryApi.list)
    .mockReset()
    .mockResolvedValue([centralCase({ id: "cc-1", name: "登录冒烟" })]);
  vi.mocked(CaseLibraryApi.get).mockReset().mockResolvedValue(DEFAULT_DETAIL);
  vi.mocked(CaseLibraryApi.lease)
    .mockReset()
    .mockResolvedValue({ occupant: null });
  vi.mocked(CaseLibraryApi.leaseHeartbeat).mockReset().mockResolvedValue();
  vi.mocked(CaseLibraryApi.leaseRelease).mockReset().mockResolvedValue();
  vi.mocked(UitestRunApi.scheduleList)
    .mockReset()
    .mockResolvedValue([scheduleRow()]);
  vi.mocked(UitestRunApi.scheduleCreate)
    .mockReset()
    .mockResolvedValue({ taskId: 6 });
  vi.mocked(UitestRunApi.scheduleDelete).mockReset().mockResolvedValue();
  vi.mocked(UitestRunApi.scheduleToggle).mockReset().mockResolvedValue();
  vi.mocked(UitestRunApi.scheduleRunNow)
    .mockReset()
    .mockResolvedValue({ accepted: true });
  vi.mocked(UitestRunApi.caseRun)
    .mockReset()
    .mockResolvedValue({ accepted: true });
  vi.mocked(UitestRunApi.runList).mockReset().mockResolvedValue([runRow()]);
  vi.mocked(UitestRunApi.runGet).mockReset().mockResolvedValue(runDetail());
  vi.mocked(UitestRunApi.runArtifact)
    .mockReset()
    .mockResolvedValue({ mime: "image/png", dataBase64: "abc123" });
  vi.mocked(UitestRunApi.followToggle)
    .mockReset()
    .mockResolvedValue({ following: true });
  vi.mocked(UitestRunApi.followList).mockReset().mockResolvedValue([]);
  vi.mocked(UitestRunApi.flakeSummary).mockReset().mockResolvedValue([]);
  listeners.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("TeamRunPanel 门控（uitestRun 能力键）", () => {
  it("无 uitestRun 键：两区隐藏零报错（scheduleList/runList/caseRun 零调用，用例区照旧无运行按钮）", async () => {
    vi.mocked(ServerApi.listConnections).mockResolvedValue({
      activeConnId: "c1",
      connections: [conn({ capabilities: ["chat", "team", "caseLibrary"] })],
    });
    renderPanel();
    // 团队用例面照旧（registered 相位列表行在）
    expect(await screen.findByText("登录冒烟")).toBeTruthy();
    expect(screen.queryByTestId("team-run-section")).toBeNull();
    expect(UitestRunApi.scheduleList).not.toHaveBeenCalled();
    expect(UitestRunApi.runList).not.toHaveBeenCalled();
    // 用例行无「运行」按钮（caseRun 门同源）
    expect(
      screen.queryByRole("button", { name: COPY.caseRunButton }),
    ).toBeNull();
    expect(UitestRunApi.caseRun).not.toHaveBeenCalled();
  });

  it("有 uitestRun 键：两区渲染（调度列表+运行列表以 connId 拉取）", async () => {
    renderPanel();
    expect(await screen.findByTestId("team-run-section")).toBeTruthy();
    expect(screen.getByText(COPY.scheduleTitle)).toBeTruthy();
    // 「运行」区题与用例行运行按钮同名——多匹配即两区齐备
    expect(screen.getAllByText(COPY.runTitle).length).toBeGreaterThanOrEqual(1);
    expect(UitestRunApi.scheduleList).toHaveBeenCalledWith("c1");
    expect(UitestRunApi.runList).toHaveBeenCalledWith("c1", undefined);
  });
});

describe("TeamRunPanel 调度区", () => {
  it("列表行渲染：名称/调度文案/下次运行/创建者/目标用例数/启用态（owner 全操作按钮在场）", async () => {
    renderPanel();
    const row = await screen.findByTestId("team-schedule-row-5");
    expect(row).toBeTruthy();
    expect(row.textContent).toContain("夜间回归");
    expect(row.textContent).toContain("每天 09:00");
    expect(row.textContent).toContain(COPY.scheduleNextRun);
    expect(row.textContent).toContain(COPY.scheduleCreatedBy);
    expect(row.textContent).toContain(COPY.scheduleTargetCount);
    // 启用态行无「已暂停」徽标；owner 侧三操作齐备
    expect(screen.queryByText(COPY.schedulePausedBadge)).toBeNull();
    expect(screen.getByRole("button", { name: "立即运行" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "暂停" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "删除" })).toBeTruthy();
  });

  it("暂停行：启用态徽标「已暂停」+ 恢复按钮", async () => {
    vi.mocked(UitestRunApi.scheduleList).mockResolvedValue([
      scheduleRow({ enabled: false }),
    ]);
    renderPanel();
    expect(await screen.findByText(COPY.schedulePausedBadge)).toBeTruthy();
    expect(screen.getByRole("button", { name: "恢复" })).toBeTruthy();
  });

  it("member 权限分支：他人行（mine=false）三操作隐藏 + 「仅创建者或 owner」徽标", async () => {
    vi.mocked(TeamApi.teamInfo).mockResolvedValue({
      claimed: true,
      role: "member",
    });
    vi.mocked(UitestRunApi.scheduleList).mockResolvedValue([
      scheduleRow({ mine: false }),
    ]);
    renderPanel();
    const row = await screen.findByTestId("team-schedule-row-5");
    const badge = await screen.findByTestId("team-schedule-owner-badge");
    expect(badge.textContent).toBe(COPY.scheduleOwnerOnlyBadge);
    // 三操作按钮全隐藏（member 无管理面——R89 显示门）
    expect(screen.queryByRole("button", { name: "立即运行" })).toBeNull();
    expect(screen.queryByRole("button", { name: "暂停" })).toBeNull();
    expect(screen.queryByRole("button", { name: "删除" })).toBeNull();
    expect(row).toBeTruthy();
  });

  it("创建者分支（T5 fix F1）：member + mine=true 行三操作可见 + 调用形状（本人行不显 owner-only 徽标——M4 降噪）", async () => {
    vi.mocked(TeamApi.teamInfo).mockResolvedValue({
      claimed: true,
      role: "member",
    });
    renderPanel();
    expect(await screen.findByTestId("team-schedule-row-5")).toBeTruthy();
    // 三操作全在场（mine 放行创建者自管理）
    expect(screen.getByRole("button", { name: "立即运行" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "暂停" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "删除" })).toBeTruthy();
    // 本人行不显「仅创建者或 owner」徽标
    expect(screen.queryByTestId("team-schedule-owner-badge")).toBeNull();
    // 调用形状照 owner 分支（toggle 携 taskId+enabled 取反）
    fireEvent.click(screen.getByRole("button", { name: "暂停" }));
    await waitFor(() =>
      expect(UitestRunApi.scheduleToggle).toHaveBeenCalledWith(
        { taskId: 5, enabled: false },
        "c1",
      ),
    );
  });

  it("新建对话框：名称+目标用例多选 → scheduleCreate {name, scheduleJson, centralCaseIds} 调用形状 + 成功 toast", async () => {
    renderPanel();
    fireEvent.click(
      await screen.findByRole("button", { name: COPY.scheduleCreateButton }),
    );
    const dialog = await screen.findByTestId("team-schedule-dialog");
    // fix M3：有效期段隐藏（团队契约无 validity 字段——死 UI 不现身吞输入）
    expect(screen.queryByText("有效期")).toBeNull();
    // 名称输入 + 用例多选（未选用例时创建禁用）
    fireEvent.change(screen.getByLabelText(COPY.scheduleNameLabel), {
      target: { value: "夜间回归" },
    });
    const createBtn = screen.getByRole("button", {
      name: COPY.scheduleCreateAction,
    });
    expect((createBtn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "登录冒烟" }));
    expect((createBtn as HTMLButtonElement).disabled).toBe(false);
    expect(dialog).toBeTruthy();
    fireEvent.click(createBtn);
    await waitFor(() =>
      expect(UitestRunApi.scheduleCreate).toHaveBeenCalledTimes(1),
    );
    const [input, connId] = vi.mocked(UitestRunApi.scheduleCreate).mock
      .calls[0];
    expect(connId).toBe("c1");
    expect(input).toMatchObject({
      name: "夜间回归",
      centralCaseIds: ["cc-1"],
    });
    expect(typeof (input as { scheduleJson: string }).scheduleJson).toBe(
      "string",
    );
    expect(
      JSON.parse((input as { scheduleJson: string }).scheduleJson),
    ).toMatchObject({ kind: "daily" });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.scheduleCreated),
    );
    // 列表失效刷新：scheduleList 至少两次（初始 + 创建后）
    await waitFor(() =>
      expect(
        vi.mocked(UitestRunApi.scheduleList).mock.calls.length,
      ).toBeGreaterThanOrEqual(2),
    );
  });

  it("「新建调度」对话框点「取消」关框后焦点回到「新建调度」按钮（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90：没有触发器的对话框经 useReturnFocus 记打开那一拍聚焦的元素）；没有创建", async () => {
    renderPanel();
    const createButton = await screen.findByRole("button", {
      name: COPY.scheduleCreateButton,
    });
    act(() => {
      createButton.focus();
    });
    fireEvent.click(createButton);
    const dialog = await screen.findByTestId("team-schedule-dialog");
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() =>
      expect(screen.queryByTestId("team-schedule-dialog")).toBeNull(),
    );
    // 关框后回到「新建调度」（Radix 在 setTimeout(0) 里派发关闭事件，等一拍）
    await waitFor(() => expect(document.activeElement).toBe(createButton));
    expect(UitestRunApi.scheduleCreate).not.toHaveBeenCalled();
  });

  it("owner toggle 调用形状：暂停 → scheduleToggle {taskId, enabled:false}", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "暂停" }));
    await waitFor(() =>
      expect(UitestRunApi.scheduleToggle).toHaveBeenCalledWith(
        { taskId: 5, enabled: false },
        "c1",
      ),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.schedulePausedToast),
    );
  });

  it("owner 立即运行：scheduleRunNow taskId 受理 + toast", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "立即运行" }));
    await waitFor(() =>
      expect(UitestRunApi.scheduleRunNow).toHaveBeenCalledWith(5, "c1"),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.scheduleRunNowSubmitted),
    );
  });

  it("owner 删除：确认弹层 → scheduleDelete {taskId}", async () => {
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "删除" }));
    // 确认弹层（AlertDialog）出现后点确认
    expect(
      await screen.findByText("将删除该调度及其运行记录（历史台账保留）。"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(UitestRunApi.scheduleDelete).toHaveBeenCalledWith(5, "c1"),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.scheduleDeleted),
    );
  });

  it("空调度列表 → 空态文案", async () => {
    vi.mocked(UitestRunApi.scheduleList).mockResolvedValue([]);
    renderPanel();
    expect(await screen.findByText(COPY.scheduleEmpty)).toBeTruthy();
  });
});

describe("TeamRunPanel 运行区", () => {
  it("runList 行渲染：用例名/触发来源/状态/步骤统计/触发者；详情展开（步骤行 + 截图/diff src 形状）", async () => {
    renderPanel();
    const row = await screen.findByTestId("team-run-row-run-1");
    expect(row.textContent).toContain("登录冒烟");
    expect(row.textContent).toContain("手动");
    expect(row.textContent).toContain("2/2 步通过");
    expect(row.textContent).toContain(COPY.runTriggeredBy);
    // 详情展开：runGet 调用形状 + 步骤行 + 内嵌图 src=data:<mime>;base64,<payload>
    fireEvent.click(row);
    await waitFor(() =>
      expect(UitestRunApi.runGet).toHaveBeenCalledWith("run-1", "c1"),
    );
    expect(await screen.findByTestId("team-run-detail")).toBeTruthy();
    const stepRows = await screen.findAllByTestId("team-run-step-row");
    expect(stepRows.length).toBe(2);
    expect(stepRows[0].textContent).toContain("打开登录页");
    expect(stepRows[1].textContent).toContain("标题不匹配");
    // 截图两步各有内嵌图（同查询键缓存共享——src 形状 data:<mime>;base64,<payload>）
    await waitFor(() =>
      expect(UitestRunApi.runArtifact).toHaveBeenCalledWith(
        "uitest/runs/run-1/step-0.png",
        "c1",
      ),
    );
    const shots = await screen.findAllByTestId("team-run-shot");
    expect(shots.length).toBe(2);
    expect(shots[0].getAttribute("src")).toBe("data:image/png;base64,abc123");
    const diff = await screen.findByTestId("team-run-diff");
    expect(diff.getAttribute("src")).toBe("data:image/png;base64,abc123");
  });

  // PA 批 4c 终审修复波（2026-12-16）：server 把每一步的 outcome.detail 都映射
  // 进 errorText——通过步挂着「出现对话框并已取消」的提示时它也非空。步骤行的
  // 取色照本地运行结果页的步骤清单按状态：failed / error 红字，其余（通过步的
  // 提示）弱化色
  it("步骤行 errorText 的取色按状态：通过步的提示是弱化色，failed / error 才是红字", async () => {
    const DIALOG_NOTE =
      "出现对话框并已取消（未指定 dialog）：confirm「确定删除？」";
    vi.mocked(UitestRunApi.runGet).mockResolvedValue(
      runDetail({
        steps: [
          {
            id: "s1",
            runId: "run-1",
            stepIndex: 0,
            stepTitle: "点击删除",
            status: "passed",
            errorClass: null,
            errorText: DIALOG_NOTE,
            screenshotRelPath: null,
            diffImageRelPath: null,
            durationMs: 100,
          },
          {
            id: "s2",
            runId: "run-1",
            stepIndex: 1,
            stepTitle: "断言标题",
            status: "failed",
            errorClass: "assertion",
            errorText: "标题不匹配",
            screenshotRelPath: null,
            diffImageRelPath: null,
            durationMs: 300,
          },
          {
            id: "s3",
            runId: "run-1",
            stepIndex: 2,
            stepTitle: "等待加载",
            status: "error",
            errorClass: "infrastructure",
            errorText: "浏览器启动失败",
            screenshotRelPath: null,
            diffImageRelPath: null,
            durationMs: 5,
          },
        ],
      }),
    );
    renderPanel();
    fireEvent.click(await screen.findByTestId("team-run-row-run-1"));
    const rows = await screen.findAllByTestId("team-run-step-row");
    /** 该行里 errorText 那一段的颜色类（只留 text- 颜色类，去掉字号 text-xs） */
    const colorOf = (row: HTMLElement, text: string): string =>
      within(row)
        .getByText(text)
        .className.split(/\s+/)
        .filter((cls) => cls.startsWith("text-") && cls !== "text-xs")
        .join(" ");
    // 通过步的提示：弱化色、不是红字
    expect(colorOf(rows[0]!, DIALOG_NOTE)).toBe("text-muted-foreground");
    expect(colorOf(rows[1]!, "标题不匹配")).toBe("text-destructive");
    expect(colorOf(rows[2]!, "浏览器启动失败")).toBe("text-destructive");
  });

  it("按用例筛选：选择用例 → runList 以 centralCaseId 重拉", async () => {
    renderPanel();
    await screen.findByTestId("team-run-row-run-1");
    await selectOption(
      screen.getByRole("combobox", { name: "按用例筛选" }),
      "登录冒烟",
    );
    await waitFor(() =>
      expect(UitestRunApi.runList).toHaveBeenCalledWith("c1", "cc-1"),
    );
  });

  it("空运行列表 → 空态文案", async () => {
    vi.mocked(UitestRunApi.runList).mockResolvedValue([]);
    renderPanel();
    expect(await screen.findByText(COPY.runEmpty)).toBeTruthy();
  });

  it("运行列表 10s 轮询（fix F2）：refetchInterval 配置钉测（受理后收敛断言在 caseRun 例）", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <TeamLibraryPanel />
      </QueryClientProvider>,
    );
    await screen.findByTestId("team-run-row-run-1");
    // 轮询配置钉测：teamRuns 查询（无筛选变体）refetchInterval === 10s——
    // 运行受理 202 → 入队执行 → 终态全异步，无轮询则「稍后可见」滞旧列表
    const query = queryClient.getQueryCache().find({
      queryKey: ["uitest", "teamRuns", "c1", null],
    });
    expect(query).toBeTruthy();
    // query.options 静态面为窄基 QueryOptions（cache find 泛型缺省）——
    // refetchInterval 在 QueryObserverOptions 上，断言前收窄（类型面，
    // 运行时 ?. 语义保留）
    const pollOptions = query?.options as QueryObserverOptions | undefined;
    expect(pollOptions?.refetchInterval).toBe(10_000);
  });
});

describe("用例列表行「运行」按钮（caseRun）", () => {
  it("点击 → caseRun {centralCaseId} 受理 + toast「已提交，运行列表稍后可见」+ 运行列表失效刷新", async () => {
    renderPanel();
    const runBtn = await screen.findByRole("button", {
      name: COPY.caseRunButton,
    });
    fireEvent.click(runBtn);
    await waitFor(() =>
      expect(UitestRunApi.caseRun).toHaveBeenCalledWith("cc-1", "c1"),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.caseRunSubmitted),
    );
    // 受理后收敛（fix F2 同源）：caseRun 成功失效 teamRuns 前缀键 → runList 重拉
    await waitFor(() =>
      expect(
        vi.mocked(UitestRunApi.runList).mock.calls.length,
      ).toBeGreaterThanOrEqual(2),
    );
  });
});

describe("关注铃铛（follow 面，四期五线 T3）", () => {
  it("未关注点击：乐观翻转（aria 关注→已关注）+ followToggle {targetType:case, targetId} 载荷 + 成功 toast", async () => {
    // followList 序列：首次 []（未关注初态）→ toggle 成功失效重拉回带行
    // （服务端真相收敛——覆盖清后仍已关注）
    vi.mocked(UitestRunApi.followList)
      .mockResolvedValueOnce([])
      .mockResolvedValue([
        {
          targetType: "case",
          targetId: "cc-1",
          createdAt: "2026-11-30T00:00:00.000Z",
        },
      ]);
    renderPanel();
    // followList 缺省未关注态（BellOff + aria「关注」；铃铛以 testid 定位
    // ——用例/调度两行铃铛同 aria 名，role 查询歧义）
    const bell = await screen.findByTestId("team-case-follow-cc-1");
    expect(bell.getAttribute("aria-label")).toBe(COPY.followButton);
    fireEvent.click(bell);
    await waitFor(() =>
      expect(UitestRunApi.followToggle).toHaveBeenCalledWith(
        { targetType: "case", targetId: "cc-1" },
        "c1",
      ),
    );
    // 乐观态：未等服务端回包 aria 已翻转（翻转到「已关注」即成功路径）
    await waitFor(() =>
      expect(bell.getAttribute("aria-label")).toBe(COPY.followingButton),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.followOk),
    );
    // 成功后失效 followList（服务端真相收敛）
    await waitFor(() =>
      expect(
        vi.mocked(UitestRunApi.followList).mock.calls.length,
      ).toBeGreaterThanOrEqual(2),
    );
    // 失效重拉后真相态稳定已关注（行集已含该用例）
    await waitFor(() =>
      expect(bell.getAttribute("aria-label")).toBe(COPY.followingButton),
    );
  });

  it("已关注再点取消：followList 行合并判定初态（已关注）→ 点击 followToggle + 翻回未关注 + toast", async () => {
    vi.mocked(UitestRunApi.followList)
      .mockResolvedValueOnce([
        {
          targetType: "case",
          targetId: "cc-1",
          createdAt: "2026-11-30T00:00:00.000Z",
        },
      ])
      .mockResolvedValue([]);
    vi.mocked(UitestRunApi.followToggle)
      .mockReset()
      .mockResolvedValue({ following: false });
    renderPanel();
    // following 态= followList 与列表行合并判定：行在场即已关注
    const bell = await screen.findByTestId("team-case-follow-cc-1");
    await waitFor(() =>
      expect(bell.getAttribute("aria-label")).toBe(COPY.followingButton),
    );
    fireEvent.click(bell);
    await waitFor(() =>
      expect(UitestRunApi.followToggle).toHaveBeenCalledWith(
        { targetType: "case", targetId: "cc-1" },
        "c1",
      ),
    );
    await waitFor(() =>
      expect(bell.getAttribute("aria-label")).toBe(COPY.followButton),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.unfollowOk),
    );
  });

  it("失败回滚：followToggle reject → 铃铛回未关注态 + 错误 toast + followList 不失效", async () => {
    vi.mocked(UitestRunApi.followToggle)
      .mockReset()
      .mockRejectedValue(new Error("请求失败"));
    renderPanel();
    const bell = await screen.findByTestId("team-case-follow-cc-1");
    fireEvent.click(bell);
    // 乐观翻转先现，失败后回滚到未关注态
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(COPY.followFailed),
    );
    await waitFor(() =>
      expect(bell.getAttribute("aria-label")).toBe(COPY.followButton),
    );
    // 回滚路径不失效 followList（失败即服务端态未变，列表无需重拉）
    expect(vi.mocked(UitestRunApi.followList).mock.calls.length).toBe(1);
  });

  it("调度行铃铛：followList schedule 粒度行合并判定 + 点击 {targetType:schedule, targetId} 载荷", async () => {
    vi.mocked(UitestRunApi.followList)
      .mockResolvedValueOnce([
        {
          targetType: "schedule",
          targetId: "5",
          createdAt: "2026-11-30T00:00:00.000Z",
        },
      ])
      .mockResolvedValue([]);
    renderPanel();
    // 调度行已关注初态（合并判定不逐行拉取）；用例行未关注（行集不相交）
    const caseBell = await screen.findByTestId("team-case-follow-cc-1");
    const scheduleBell = await screen.findByTestId("team-schedule-follow-5");
    await waitFor(() =>
      expect(scheduleBell.getAttribute("aria-label")).toBe(
        COPY.followingButton,
      ),
    );
    expect(caseBell.getAttribute("aria-label")).toBe(COPY.followButton);
    fireEvent.click(scheduleBell);
    await waitFor(() =>
      expect(UitestRunApi.followToggle).toHaveBeenCalledWith(
        { targetType: "schedule", targetId: "5" },
        "c1",
      ),
    );
    await waitFor(() =>
      expect(scheduleBell.getAttribute("aria-label")).toBe(COPY.followButton),
    );
  });

  it("server:event:<connId> uitestRun.finished → runList 失效刷新（10s 轮询双保险）", async () => {
    renderPanel();
    await screen.findByTestId("team-run-row-run-1");
    const callsBefore = vi.mocked(UitestRunApi.runList).mock.calls.length;
    emit("server:event:c1", {
      type: "uitestRun.finished",
      payload: { runId: "run-x" },
    });
    await waitFor(() =>
      expect(vi.mocked(UitestRunApi.runList).mock.calls.length).toBeGreaterThan(
        callsBefore,
      ),
    );
  });
});

describe("TeamLibraryPanel 抖动徽章 >200 降级（批 7 散点收尾）", () => {
  /** 批量中心行集（cc-1..cc-n）：flakeSummary 查询以行数分界——201 零
   *  调用、200 照常（200 上限与 server flake-summary zod max(200) 同源；
   *  本文件即 uitestRun 能力全开基建，registered 相位 + runCapable 恒真） */
  function bulkCentralCases(n: number): CentralCaseSummary[] {
    return Array.from({ length: n }, (_, i) =>
      centralCase({ id: `cc-${i + 1}`, name: `批量用例${i + 1}` }),
    );
  }

  it("201 行 → flakeSummary 零调用（大列表徽章整体缺席——跳过查询比静默 catch 诚实）", async () => {
    vi.mocked(CaseLibraryApi.list)
      .mockReset()
      .mockResolvedValue(bulkCentralCases(201));
    renderPanel();
    expect(await screen.findByText("批量用例1")).toBeTruthy();
    expect(UitestRunApi.flakeSummary).not.toHaveBeenCalled();
  });

  it("恰 200 行 → 照常发起聚合（边界含端点 200）", async () => {
    vi.mocked(CaseLibraryApi.list)
      .mockReset()
      .mockResolvedValue(bulkCentralCases(200));
    renderPanel();
    expect(await screen.findByText("批量用例1")).toBeTruthy();
    await waitFor(() =>
      expect(UitestRunApi.flakeSummary).toHaveBeenCalledTimes(1),
    );
  });
});

// FG 批（混版本能力门控，台账 P2-9；设计 docs/superpowers/specs/
// 2027-01-02-uitest-frames-capability-gate-design.md §5.5）：连接没上报
// uitestFrames 时，带 frames 的用例不交给它跑——旧服务端 / 陈旧 core dist 会把
// frames 静默剥掉、步骤落到主 frame，可能假绿。新建调度 / 调度行「立即运行」
// 两个入口经 useFramesGate 拦下（toast 点名，不发请求）；详情读不到按「无法
// 确认」同样拦下（fail-closed，整批终审 I-1）；连接上报了就不多拦
describe("混版本门控（FG 批，台账 P2-9）——连接没上报 uitestFrames", () => {
  /** 带 frames 的 act 步（与服务端启动自检的探针步同形，spec §5.3） */
  const FRAMES_STEPS_JSON = JSON.stringify([
    {
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#go" }],
      frames: [[{ by: "css", selector: "iframe" }]],
    },
  ]);
  /** 两条拦截文案各自的识别片段（互不包含） */
  const UNSUPPORTED = "不支持 frame 定位";
  const UNVERIFIED = "无法确认";
  /** toast.error 收到的文案（第一条） */
  const errorMessage = () => String(vi.mocked(toast.error).mock.calls[0]?.[0]);
  /** 带给定步骤的中心用例详情——centralDetail 的缺省 stepsJson 排在展开之后、
   *  盖过入参，须在外层覆盖 */
  const detailWithSteps = (name: string, stepsJson: string) => ({
    ...centralDetail({ id: "cc-1", name }),
    stepsJson,
  });
  /** 连接上报了 uitestRun 但没上报 uitestFrames（缺省夹具带后者） */
  function mountWithoutFramesCapability() {
    vi.mocked(ServerApi.listConnections).mockResolvedValue({
      activeConnId: null,
      connections: [
        conn({ capabilities: ["chat", "team", "caseLibrary", "uitestRun"] }),
      ],
    });
  }
  /** 照既有「新建对话框」用例的操作：填名字、勾选用例、点「创建」；回创建键
   *  （拦截后断言它没停在 saving 态） */
  async function submitCreateDialog(caseName: string) {
    fireEvent.click(
      await screen.findByRole("button", { name: COPY.scheduleCreateButton }),
    );
    await screen.findByTestId("team-schedule-dialog");
    fireEvent.change(screen.getByLabelText(COPY.scheduleNameLabel), {
      target: { value: "夜间回归" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: caseName }));
    const createBtn = screen.getByRole("button", {
      name: COPY.scheduleCreateAction,
    }) as HTMLButtonElement;
    fireEvent.click(createBtn);
    return createBtn;
  }

  beforeEach(() => {
    // toast mock 工厂单例跨用例累积调用史——本组断言「无成功 toast」，逐用例清
    for (const m of [toast.success, toast.error, toast.warning, toast.info]) {
      vi.mocked(m).mockClear();
    }
  });

  it("新建调度：所选用例带 frames → scheduleCreate 零调用 + toast.error 含用例名；对话框不关", async () => {
    mountWithoutFramesCapability();
    vi.mocked(CaseLibraryApi.list).mockResolvedValue([
      centralCase({ id: "cc-1", name: "内嵌页登录" }),
    ]);
    vi.mocked(CaseLibraryApi.get).mockResolvedValue(
      detailWithSteps("内嵌页登录", FRAMES_STEPS_JSON),
    );
    renderPanel();
    const createBtn = await submitCreateDialog("内嵌页登录");
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining(UNSUPPORTED),
      ),
    );
    expect(errorMessage()).toContain("内嵌页登录");
    // 判据取详情的原始 stepsJson（列表行不带它）：按 (id, connId) 拉了一次
    expect(CaseLibraryApi.get).toHaveBeenCalledWith("cc-1", "c1");
    expect(UitestRunApi.scheduleCreate).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    // 对话框没关、创建键回到可点（拦截是早退，不是失败收场）
    expect(screen.getByTestId("team-schedule-dialog")).toBeTruthy();
    await waitFor(() => expect(createBtn.disabled).toBe(false));
    expect(createBtn.textContent).toContain(COPY.scheduleCreateAction);
  });

  it("新建调度：连接上报了 uitestFrames → 照常创建，CaseLibraryApi.get 零调用", async () => {
    renderPanel();
    await submitCreateDialog("登录冒烟");
    await waitFor(() =>
      expect(UitestRunApi.scheduleCreate).toHaveBeenCalledTimes(1),
    );
    // 只在缺能力时才查：有能力不多发一次详情请求
    expect(CaseLibraryApi.get).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("立即运行：调度目标用例带 frames → scheduleRunNow 零调用、无成功 toast、toast.error 含用例名", async () => {
    mountWithoutFramesCapability();
    vi.mocked(CaseLibraryApi.get).mockResolvedValue(
      detailWithSteps("登录冒烟", FRAMES_STEPS_JSON),
    );
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "立即运行" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining(UNSUPPORTED),
      ),
    );
    expect(errorMessage()).toContain("登录冒烟");
    expect(UitestRunApi.scheduleRunNow).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("立即运行：目标用例不带 frames → 照常受理 + 成功 toast（不多拦）", async () => {
    mountWithoutFramesCapability();
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "立即运行" }));
    await waitFor(() =>
      expect(UitestRunApi.scheduleRunNow).toHaveBeenCalledWith(5, "c1"),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.scheduleRunNowSubmitted),
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  // 整批终审 I-1：详情读不到不保证真请求也失败——真请求成功即假绿，所以
  // 渲染层门控 fail-closed（404 以外一律按无法确认拦下），与发布口同向
  it("立即运行：详情读不到（非 404）→ 按「无法确认」同样拦下：scheduleRunNow 零调用、无成功 toast、toast.error 含「无法确认」，键回到可点", async () => {
    mountWithoutFramesCapability();
    vi.mocked(CaseLibraryApi.get).mockRejectedValue(
      new Error("direct request 超时 TIMEOUT"),
    );
    renderPanel();
    const runBtn = (await screen.findByRole("button", {
      name: "立即运行",
    })) as HTMLButtonElement;
    fireEvent.click(runBtn);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining(UNVERIFIED),
      ),
    );
    // 弹的是「无法确认」那条、不是「确定不支持」那条
    expect(errorMessage()).not.toContain(UNSUPPORTED);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(UitestRunApi.scheduleRunNow).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    // busy 态释放：拦截是早退，键回到可点
    await waitFor(() => expect(runBtn.disabled).toBe(false));
  });
});
