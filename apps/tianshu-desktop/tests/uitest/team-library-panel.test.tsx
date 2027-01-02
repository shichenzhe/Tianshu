// @vitest-environment jsdom
/**
 * TeamLibraryPanel 团队用例库面板回归（uitest 四期二线 T5，spec §6）：
 * - 五态各渲染：未连接（无 memberAk 连接）/ 无 caseLibrary 能力（零报错
 *   ——teamInfo 与团队列表零调用）/ 未认领 / 已注册（列表行：名/版本/
 *   修改人/软锁徽标）/ 无效身份
 * - 连接选择器（R72）：多条 memberAk 连接可选；恰一条自动选中且选择器隐藏
 * - 详情编辑：保存走 update {id, expectedVersion: 当前 version}；409
 *   （CaseVersionConflictError）→ toast 含 lastModifiedBy+version + 详情
 *   刷新重试（保持编辑态）
 * - 版本历史：回滚调用形状 {caseId, targetVersion, expectedVersion: 当前 version}
 * - 软锁（R63 非排他）：进编辑 lease acquire → 心跳（≤60s）→ 卸载 release
 *   三调用；lease 返回 occupant → 「<显示名> 正在编辑」徽标；列表行
 *   editing 同源徽标
 * - 拉取到本地（R68 UI 入口，终审 I1）：列表行按钮调
 *   UitestApi.casePullFromTeam {centralCaseId, connId, workspaceId}
 *   （workspaceId=workspaces 首个，CaseListView 同款）；created 分流两
 *   成功文案（幂等=刷新不承诺新建），失败走 team.actionFailed；拉取成功后
 *   经 invalidateAfterCaseWrite 失效用例列表 / 运行记录列表 / 版本历史
 *   （DR 批3 Task 15，台账 P3-139——预置缓存后直读 isInvalidated 断言）
 * - 编辑器换装 StepsEditor（第三批 Task 2，spec §2）：内核=StepsEditor
 *   表单⇄JSON 双模式（语义对齐 CaseDetailView——合法文本即时上抛/非法
 *   文本不上抛切回阻断）；保存前置完整度门（firstIncompleteStep 单源）
 *   + patch { stepsJson: serializeSteps(草稿) } 形状不变；软锁/乐观锁/
 *   occupant 外壳零改动（既有例全绿即证）
 * - 表单模式保存过 schema（PA 批 4b 合并后补充修复，台账 P3-12）：完整度
 *   闸不镜像 schema 的全部规则，手写文件名含 `/` 的 upload 步按闸是「完整」
 *   的——保存先过一遍 parseSteps，被拒时 toast 带原因、不发 update、保持
 *   编辑态；改合法后照常落库；两道闸的先后（完整度门先于 schema 校验）
 *   （文件末尾 describe）
 * - 「在团队区打开」焦点（?focus= 透传，DR 批4 Task 11 / 台账 P3-78）：列表到手后
 *   命中就开详情并消费参数；没命中也消费参数并 toast 说明找不到、不开详情；
 *   没命中而列表正在重取（挂载时拿到的是过期缓存）时等重取落地再判
 * - 混版本门控（FG 批，台账 P2-9）：conn() 缺省夹具带 uitestFrames（既有用例因此
 *   不多拦）；连接没上报它时，用例行「运行」与团队区步骤保存两个入口经
 *   useFramesGate 拦下带 frames 的用例 / 草稿（文件末尾 describe）
 * mock：ServerApi.listConnections / TeamApi.teamInfo / CaseLibraryApi /
 * UitestApi.casePullFromTeam / WorkspaceApi.list / sonner——真实 i18n
 * （zh-CN）据文案断言。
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
import { StrictMode } from "react";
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
import { serializeSteps, type UitestStep } from "@tianshu/core/uitest/schema";
import type { ConnectionView } from "../../src-react/domains/ai/server/api/server.api";
import ServerApi from "../../src-react/domains/ai/server/api/server.api";
import TeamApi from "../../src-react/domains/ai/server/api/team.api";
import CaseLibraryApi, {
  type CentralCaseDetail,
  type CentralCaseSummary,
  type CentralCaseVersionRow,
  CaseVersionConflictError,
} from "../../src-react/domains/ai/uitest/api/case-library.api";
import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import UitestRunApi from "../../src-react/domains/ai/uitest/api/uitest-run.api";
import {
  WorkspaceApi,
  type WorkspaceRecord,
} from "../../src-react/domains/ai/api/workspace.api";
import { toast } from "sonner";
import TeamLibraryPanel from "../../src-react/domains/ai/uitest/components/TeamLibraryPanel";
import { parseStepsError } from "../../src-react/domains/ai/uitest/lib/display";
import { deferred } from "./case-table-test-utils";

// Radix Select 交互桩（team-panel.test / create-task-project.test 先例）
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
        create: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        rollback: vi.fn(),
        lease: vi.fn(),
        leaseHeartbeat: vi.fn(),
        leaseRelease: vi.fn(),
      },
    };
  },
);

// 拉取面（终审 I1）：本地编排通道 UitestApi.casePullFromTeam + 拉取目标
// 工作空间 WorkspaceApi.list（CaseListView 同款口径）——各自最小 mock
vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: { casePullFromTeam: vi.fn() },
}));

// 团队运行面（uitest-run.api）：抖动徽标的聚合 flakeSummary 与关注铃铛的
// followList 换成替身（DR 批4 修复波 B-1——不稳定徽标的悬停提示用例要给
// flaky 行）；FG 批（台账 P2-9）加 caseRun——用例行「运行」的混版本门控用例
// 断言它零调用；其余方法保持原样
vi.mock(
  "../../src-react/domains/ai/uitest/api/uitest-run.api",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../src-react/domains/ai/uitest/api/uitest-run.api")
      >();
    return {
      ...actual,
      default: {
        ...actual.default,
        flakeSummary: vi.fn(),
        followList: vi.fn(),
        caseRun: vi.fn(),
      },
    };
  },
);

vi.mock("../../src-react/domains/ai/api/workspace.api", () => ({
  WorkspaceApi: { list: vi.fn() },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

// —— 文案锚（真实 zh-CN 资源；实现侧 i18n key 与此一一对应） ——
const COPY = {
  disconnected: "尚未连接团队主机——请先在「主机」页为连接配置成员身份并连接",
  noCapability: "当前主机未提供中心用例库能力，请升级对端无头端",
  unclaimed: "该主机尚未认领团队——请先在「主机」页团队面板完成认领或加入",
  invalidIdentity: "本机成员身份无效——请在「主机」页团队面板重新加入团队",
  editingBadge: "「王五」正在编辑",
  conflict: "已被 王五 更新为 v3",
  rollbackButton: "回滚到此版本",
  rollbackOk: "已回滚到 v4",
  rollbackDraftDropped: "已回滚，未保存的编辑草稿已丢弃",
  pullButton: "拉取到本地",
  pullOk: "已拉取到本地",
  pullRefreshed: "本地已有该用例，已同步为团队最新版本",
  pullFail: "操作失败：远端拉取失败",
};

function conn(over: Partial<ConnectionView> = {}): ConnectionView {
  return {
    id: "c1",
    name: "团队无头端",
    mode: "direct",
    baseUrl: "http://127.0.0.1:3000",
    state: "connected",
    capabilities: ["chat", "team", "caseLibrary", "uitestFrames"],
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
  return {
    ...centralCase(p),
    stepsJson: '[{"kind":"goto","url":"/login"}]',
  };
}

function versionRow(
  p: Partial<CentralCaseVersionRow> & Pick<CentralCaseVersionRow, "version">,
): CentralCaseVersionRow {
  return {
    name: "登录冒烟",
    baseUrl: "https://a.test",
    modifiedBy: "张三",
    modifiedAt: "2026-11-27T00:00:00.000Z",
    ...p,
  };
}

function renderPanel(
  props: {
    focusCaseId?: string | null;
    onFocusConsumed?: () => void;
  } = {},
) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <TeamLibraryPanel {...props} />
    </QueryClientProvider>,
  );
}

/** Radix Select 选项切换（create-task-project.test 先例） */
async function selectOption(trigger: HTMLElement, optionName: string) {
  fireEvent.pointerDown(trigger, {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
  fireEvent.click(await screen.findByRole("option", { name: optionName }));
}

/** 微任务冲刷（fake timers 段内替代 waitFor） */
async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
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
    .mockResolvedValue({ claimed: true, role: "member" });
  vi.mocked(WorkspaceApi.list)
    .mockReset()
    .mockResolvedValue([{ id: 7, name: "默认空间" } as WorkspaceRecord]);
  vi.mocked(UitestApi.casePullFromTeam)
    .mockReset()
    .mockResolvedValue({ caseId: 9, created: true });
  vi.mocked(UitestRunApi.flakeSummary).mockReset().mockResolvedValue([]);
  vi.mocked(UitestRunApi.followList).mockReset().mockResolvedValue([]);
  vi.mocked(CaseLibraryApi.list)
    .mockReset()
    .mockResolvedValue([centralCase({ id: "cc-1", name: "登录冒烟" })]);
  vi.mocked(CaseLibraryApi.get).mockReset().mockResolvedValue(DEFAULT_DETAIL);
  vi.mocked(CaseLibraryApi.versions)
    .mockReset()
    .mockResolvedValue([
      versionRow({ version: 2, modifiedBy: "李四" }),
      versionRow({ version: 1, modifiedBy: "张三" }),
    ]);
  vi.mocked(CaseLibraryApi.update)
    .mockReset()
    .mockResolvedValue({ version: 4 });
  vi.mocked(CaseLibraryApi.rollback)
    .mockReset()
    .mockResolvedValue({ version: 4 });
  vi.mocked(CaseLibraryApi.lease)
    .mockReset()
    .mockResolvedValue({ occupant: null });
  vi.mocked(CaseLibraryApi.leaseHeartbeat).mockReset().mockResolvedValue();
  vi.mocked(CaseLibraryApi.leaseRelease).mockReset().mockResolvedValue();
  // toast mock 工厂单例跨用例累积调用史——逐用例清（not.toHaveBeenCalled
  // 断言依赖干净史）
  for (const m of [toast.success, toast.error, toast.warning, toast.info]) {
    vi.mocked(m).mockClear();
  }
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("TeamLibraryPanel 五态", () => {
  it("未连接：无 memberAk 连接 → 未连接提示；teamInfo 与团队列表零调用", async () => {
    vi.mocked(ServerApi.listConnections).mockResolvedValue({
      activeConnId: null,
      connections: [conn({ memberAk: undefined })],
    });
    renderPanel();
    expect(await screen.findByText(COPY.disconnected)).toBeTruthy();
    expect(TeamApi.teamInfo).not.toHaveBeenCalled();
    expect(CaseLibraryApi.list).not.toHaveBeenCalled();
  });

  it("无 caseLibrary 能力：连接已连但能力缺失 → 能力提示且零报错（teamInfo/列表零调用）", async () => {
    vi.mocked(ServerApi.listConnections).mockResolvedValue({
      activeConnId: "c1",
      connections: [conn({ capabilities: ["chat", "team"] })],
    });
    renderPanel();
    expect(await screen.findByText(COPY.noCapability)).toBeTruthy();
    expect(TeamApi.teamInfo).not.toHaveBeenCalled();
    expect(CaseLibraryApi.list).not.toHaveBeenCalled();
  });

  it("未认领：teamInfo claimed=false → 未认领提示", async () => {
    vi.mocked(TeamApi.teamInfo).mockResolvedValue({ claimed: false });
    renderPanel();
    expect(await screen.findByText(COPY.unclaimed)).toBeTruthy();
    expect(CaseLibraryApi.list).not.toHaveBeenCalled();
  });

  it("无效身份：teamInfo claimed=true 无 role → 无效身份提示", async () => {
    vi.mocked(TeamApi.teamInfo).mockResolvedValue({ claimed: true });
    renderPanel();
    expect(await screen.findByText(COPY.invalidIdentity)).toBeTruthy();
    expect(CaseLibraryApi.list).not.toHaveBeenCalled();
  });

  it("已注册：teamInfo claimed+role → 列表行渲染（名/版本/最近修改人）", async () => {
    renderPanel();
    expect(await screen.findByText("登录冒烟")).toBeTruthy();
    expect(screen.getByText("v3")).toBeTruthy();
    expect(screen.getByText("修改人 李四")).toBeTruthy();
    expect(CaseLibraryApi.list).toHaveBeenCalledWith("c1");
  });
});

describe("TeamLibraryPanel 连接选择器（R72）", () => {
  it("恰一条 memberAk 连接 → 自动选中并隐藏选择器；teamInfo 以该连接调用", async () => {
    renderPanel();
    await screen.findByText("登录冒烟");
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(TeamApi.teamInfo).toHaveBeenCalledWith("c1");
  });

  it("多条 memberAk 连接 → 选择器可见可选；选中后以所选连接探活", async () => {
    vi.mocked(ServerApi.listConnections).mockResolvedValue({
      activeConnId: null,
      connections: [conn({ id: "c1" }), conn({ id: "c2", name: "二连" })],
    });
    renderPanel();
    const trigger = await screen.findByRole("combobox");
    expect(TeamApi.teamInfo).not.toHaveBeenCalled();
    await selectOption(trigger, "二连");
    await waitFor(() => expect(TeamApi.teamInfo).toHaveBeenCalledWith("c2"));
  });
});

describe("TeamLibraryPanel 详情与编辑", () => {
  it("点击列表行 → 详情渲染（get 以 connId 调用；步骤时间线复用渲染）", async () => {
    renderPanel();
    fireEvent.click(await screen.findByText("登录冒烟"));
    expect(await screen.findByTestId("team-case-detail")).toBeTruthy();
    expect(CaseLibraryApi.get).toHaveBeenCalledWith("cc-1", "c1");
    expect(screen.getByTestId("step-row")).toBeTruthy();
  });

  it("编辑保存 409 → toast 含 lastModifiedBy+version，详情失效刷新且保持编辑态", async () => {
    vi.mocked(CaseLibraryApi.update).mockRejectedValue(
      new CaseVersionConflictError(3, "王五"),
    );
    renderPanel();
    fireEvent.click(await screen.findByText("登录冒烟"));
    await screen.findByTestId("team-case-detail");
    fireEvent.click(screen.getByRole("button", { name: "编辑步骤" }));
    await screen.findByTestId("team-case-editor");
    // 保存走 update {id, expectedVersion: 当前 version}，connId 末位
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(COPY.conflict),
    );
    expect(CaseLibraryApi.update).toHaveBeenCalledWith(
      {
        id: "cc-1",
        expectedVersion: 3,
        patch: { stepsJson: DEFAULT_DETAIL.stepsJson },
      },
      "c1",
    );
    // 刷新重试：详情键失效 refetch（初始 + 冲突后 ≥2 次），编辑态保留
    await waitFor(() =>
      expect(
        vi.mocked(CaseLibraryApi.get).mock.calls.length,
      ).toBeGreaterThanOrEqual(2),
    );
    expect(screen.getByTestId("team-case-editor")).toBeTruthy();
    expect(screen.getByRole("button", { name: "保存" })).toBeTruthy();
  });

  it("软锁三调用：进编辑 lease acquire → 心跳（≤60s）续租 → 卸载 release", async () => {
    renderPanel();
    fireEvent.click(await screen.findByText("登录冒烟"));
    await screen.findByTestId("team-case-detail");
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "编辑步骤" }));
    await flush();
    expect(CaseLibraryApi.lease).toHaveBeenCalledWith("cc-1", "c1");
    act(() => {
      vi.advanceTimersByTime(46_000);
    });
    await flush();
    expect(CaseLibraryApi.leaseHeartbeat).toHaveBeenCalledWith("cc-1", "c1");
    cleanup();
    await flush();
    expect(CaseLibraryApi.leaseRelease).toHaveBeenCalledWith("cc-1", "c1");
  });

  it("软锁 occupant：lease 返回他人占用 → 编辑面「<显示名> 正在编辑」徽标（非排他不阻断）", async () => {
    vi.mocked(CaseLibraryApi.lease).mockResolvedValue({
      occupant: { displayName: "王五", since: "2026-11-28T00:00:00.000Z" },
    });
    renderPanel();
    fireEvent.click(await screen.findByText("登录冒烟"));
    await screen.findByTestId("team-case-detail");
    fireEvent.click(screen.getByRole("button", { name: "编辑步骤" }));
    expect(await screen.findByText(COPY.editingBadge)).toBeTruthy();
    // 非排他：编辑器与保存入口照常在场
    expect(screen.getByRole("button", { name: "保存" })).toBeTruthy();
  });

  it("列表行软锁徽标：editing occupant → 行内「<显示名> 正在编辑」徽标", async () => {
    vi.mocked(CaseLibraryApi.list).mockResolvedValue([
      centralCase({
        id: "cc-1",
        name: "登录冒烟",
        editing: { displayName: "王五", since: "2026-11-28T00:00:00.000Z" },
      }),
    ]);
    renderPanel();
    expect(await screen.findByText(COPY.editingBadge)).toBeTruthy();
  });
});

describe("TeamLibraryPanel 编辑器换装 StepsEditor（第三批 Task 2，spec §2）", () => {
  /** 进编辑态共用前置：开详情 → 点「编辑步骤」→ StepsEditor 挂载 */
  async function enterEditMode() {
    renderPanel();
    fireEvent.click(await screen.findByText("登录冒烟"));
    await screen.findByTestId("team-case-detail");
    fireEvent.click(screen.getByRole("button", { name: "编辑步骤" }));
    await screen.findByTestId("steps-editor");
  }

  it("换装渲染：表单模式默认挂卡片列表 + 双模式切换在场；编辑面外壳 testid 保持", async () => {
    await enterEditMode();
    expect(screen.getByTestId("team-case-editor")).toBeTruthy();
    // 结构化卡片承载解析后的步骤（DEFAULT_DETAIL 单 goto 步）
    expect(screen.getAllByTestId("step-card")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "表单模式" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "JSON 模式" })).toBeTruthy();
  });

  // 终审修复波：团队版不传录制相关 props（无编排态）——StepsEditor 死按钮
  // 门控后 CentralCaseEditor 内录制/断言控件整体缺席（不再是可点击 no-op）
  it("CentralCaseEditor 渲染时无录制/断言控件（死按钮门控）", async () => {
    await enterEditMode();
    expect(screen.queryByTestId("record-toggle")).toBeNull();
    expect(screen.queryByRole("button", { name: "录制" })).toBeNull();
    expect(screen.queryByRole("button", { name: "停止录制" })).toBeNull();
    expect(screen.queryByRole("button", { name: "添加断言" })).toBeNull();
  });

  it("表单模式改步骤 → 保存 patch stepsJson=序列化草稿（形状不变）+ 成功退出编辑", async () => {
    await enterEditMode();
    fireEvent.click(screen.getByTestId("step-card-toggle"));
    fireEvent.change(screen.getByLabelText("目标地址"), {
      target: { value: "/home" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(CaseLibraryApi.update).toHaveBeenCalledWith(
        {
          id: "cc-1",
          expectedVersion: 3,
          patch: { stepsJson: '[{"kind":"goto","url":"/home"}]' },
        },
        "c1",
      ),
    );
    expect(toast.success).toHaveBeenCalledWith("团队用例已保存");
    // 保存成功退出编辑：编辑器卸载、只读时间线回归
    await waitFor(() =>
      expect(screen.queryByTestId("team-case-editor")).toBeNull(),
    );
    expect(screen.getByTestId("step-row")).toBeTruthy();
  });

  it("JSON 模式合法编辑 → 保存落新内容（合法文本即时上抛，语义对齐本地面）", async () => {
    await enterEditMode();
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    fireEvent.click(screen.getByRole("button", { name: "编辑 JSON" }));
    const textarea = screen.getByTestId("steps-json") as HTMLTextAreaElement;
    // 进入 JSON 态查看面 pretty 回显当前草稿（缩进 2）
    expect(textarea.value).toBe(
      JSON.stringify([{ kind: "goto", url: "/login" }], null, 2),
    );
    fireEvent.change(textarea, {
      target: { value: '[{"kind":"goto","url":"/json"}]' },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(CaseLibraryApi.update).toHaveBeenCalledWith(
        {
          id: "cc-1",
          expectedVersion: 3,
          patch: { stepsJson: '[{"kind":"goto","url":"/json"}]' },
        },
        "c1",
      ),
    );
  });

  it("JSON 模式非法文本：切回表单 toast 阻断；保存落最近合法值（非法文本不落库）", async () => {
    await enterEditMode();
    fireEvent.click(screen.getByRole("button", { name: "JSON 模式" }));
    fireEvent.click(screen.getByRole("button", { name: "编辑 JSON" }));
    fireEvent.change(screen.getByTestId("steps-json"), {
      target: { value: "[{bad" },
    });
    fireEvent.click(screen.getByRole("button", { name: "表单模式" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "JSON 有误，修正后再切回表单模式",
      ),
    );
    // 仍滞留 JSON 模式（切回被阻断，卡片不回）
    expect(screen.getByTestId("steps-json")).toBeTruthy();
    expect(screen.queryAllByTestId("step-card")).toHaveLength(0);
    // 保存：非法文本不上抛——落库的是最近合法草稿（StepsEditor 终审 #3 语义）
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(CaseLibraryApi.update).toHaveBeenCalledWith(
        {
          id: "cc-1",
          expectedVersion: 3,
          patch: { stepsJson: '[{"kind":"goto","url":"/login"}]' },
        },
        "c1",
      ),
    );
  });

  it("完整度门：不完整步保存 → toast 拦截且不调 update（CaseDetailView 同款闸）", async () => {
    await enterEditMode();
    fireEvent.click(screen.getByTestId("step-card-toggle"));
    fireEvent.change(screen.getByLabelText("目标地址"), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("第 1 步不完整：缺少目标地址"),
    );
    expect(CaseLibraryApi.update).not.toHaveBeenCalled();
    // 编辑态保持（拦截不退出）
    expect(screen.getByTestId("team-case-editor")).toBeTruthy();
  });
});

describe("TeamLibraryPanel 版本历史与回滚", () => {
  it("版本历史列表渲染 + 回滚调用形状（expectedVersion=当前 version，connId 末位）", async () => {
    renderPanel();
    fireEvent.click(await screen.findByText("登录冒烟"));
    await screen.findByTestId("team-case-detail");
    // 版本历史随详情常驻（列表+回滚按钮，无折叠门）；点 v1 行的回滚
    expect(await screen.findByText("v1")).toBeTruthy();
    expect(screen.getByText("v2")).toBeTruthy();
    fireEvent.click(
      within(screen.getByTestId("team-version-row-1")).getByRole("button", {
        name: COPY.rollbackButton,
      }),
    );
    await waitFor(() =>
      expect(CaseLibraryApi.rollback).toHaveBeenCalledWith(
        { caseId: "cc-1", targetVersion: 1, expectedVersion: 3 },
        "c1",
      ),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("已回滚到 v4"),
    );
  });
});

describe("TeamLibraryPanel 连接选择器滞留（P2-7）", () => {
  it("所选连接失格（memberAk 移除）→ 自动切列表第一条；全空 → 置 null 回未连接态", async () => {
    let conns = [conn({ id: "c1" }), conn({ id: "c2", name: "二连" })];
    vi.mocked(ServerApi.listConnections).mockImplementation(async () => ({
      activeConnId: null,
      connections: conns,
    }));
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <TeamLibraryPanel />
      </QueryClientProvider>,
    );
    await selectOption(await screen.findByRole("combobox"), "二连");
    await waitFor(() => expect(TeamApi.teamInfo).toHaveBeenCalledWith("c2"));
    // 开一个详情（openCaseId 置位）——失格自愈须同步复位（P2 终审修 1）：
    // 否则详情区以新 connId 查旧连接的 caseId → 404
    fireEvent.click(await screen.findByText("登录冒烟"));
    await screen.findByTestId("team-case-detail");
    // c2 的成员 AK 被移除 → 候选列表只剩 c1 → 自动切第一条（不滞留 c2）
    conns = [conn({ id: "c1" })];
    await act(async () => {
      await client.refetchQueries({ queryKey: ["server", "connections"] });
    });
    await waitFor(() => expect(TeamApi.teamInfo).toHaveBeenCalledWith("c1"));
    // openCaseId 已随自愈复位：列表回来（新连接域重拉）、详情区关闭
    expect(await screen.findByTestId("team-case-row-cc-1")).toBeTruthy();
    expect(screen.queryByTestId("team-case-detail")).toBeNull();
    // 候选全空 → 置 null → 未连接态
    conns = [];
    await act(async () => {
      await client.refetchQueries({ queryKey: ["server", "connections"] });
    });
    expect(await screen.findByText(COPY.disconnected)).toBeTruthy();
  });
});

// DR 批4 Task 11（裁定 B4-28 / 台账 P3-78）：地址里的 ?focus= 指向的中心用例
// 不在列表里时，原来参数一直留着、没有任何提示
describe("TeamLibraryPanel 「在团队区打开」焦点（?focus=）", () => {
  it("焦点命中：列表到手后开详情并消费参数，不提示", async () => {
    const consumed = vi.fn();
    renderPanel({ focusCaseId: "cc-1", onFocusConsumed: consumed });
    expect(await screen.findByTestId("team-case-detail")).toBeTruthy();
    expect(consumed).toHaveBeenCalledTimes(1);
    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("焦点未命中（P3-78）：也消费参数并说明找不到，不开详情", async () => {
    const consumed = vi.fn();
    renderPanel({ focusCaseId: "cc-missing", onFocusConsumed: consumed });
    await waitFor(() => expect(consumed).toHaveBeenCalledTimes(1));
    expect(vi.mocked(toast.info).mock.calls[0]?.[0]).toBe(
      "团队用例库里没有找到这个用例（可能已被删除）",
    );
    expect(screen.queryByTestId("team-case-detail")).toBeNull();
  });

  it("焦点未命中而列表正在重取（挂载时拿到的是过期缓存）：等重取落地再判——新列表里有它就开详情，不提示", async () => {
    const consumed = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    // 过期缓存里没有这个用例（刚发布、缓存还是发布前那份）；staleTime 缺省 0
    // → 注册相位一开即重取
    client.setQueryData(["uitest", "centralCases", "c1"], []);
    const refetch = deferred<CentralCaseSummary[]>();
    vi.mocked(CaseLibraryApi.list).mockReturnValue(refetch.promise);
    render(
      <QueryClientProvider client={client}>
        <TeamLibraryPanel focusCaseId="cc-1" onFocusConsumed={consumed} />
      </QueryClientProvider>,
    );
    // 重取在途：缓存里没有它，但不急着说找不到、也不消费
    await waitFor(() => expect(CaseLibraryApi.list).toHaveBeenCalled());
    expect(consumed).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
    await act(async () => {
      refetch.resolve([centralCase({ id: "cc-1", name: "登录冒烟" })]);
    });
    expect(await screen.findByTestId("team-case-detail")).toBeTruthy();
    expect(consumed).toHaveBeenCalledTimes(1);
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("焦点未命中而列表正在重取：重取落地仍没有才提示并消费（重取落地前不提示）", async () => {
    const consumed = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    client.setQueryData(["uitest", "centralCases", "c1"], []);
    const refetch = deferred<CentralCaseSummary[]>();
    vi.mocked(CaseLibraryApi.list).mockReturnValue(refetch.promise);
    render(
      <QueryClientProvider client={client}>
        <TeamLibraryPanel focusCaseId="cc-missing" onFocusConsumed={consumed} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(CaseLibraryApi.list).toHaveBeenCalled());
    expect(consumed).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
    await act(async () => {
      refetch.resolve([centralCase({ id: "cc-1", name: "登录冒烟" })]);
    });
    await waitFor(() => expect(consumed).toHaveBeenCalledTimes(1));
    expect(toast.info).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("team-case-detail")).toBeNull();
  });

  it("严格模式（dev）下挂载期的 effect 双调用：提示与消费各只一次", async () => {
    // 热缓存（应用缺省 staleTime 30 秒内取过的连接 / 团队信息 / 团队列表都
    // 新鲜、挂载时不重取）+ StrictMode：钉住「同一个焦点 id 只处理一次」。改前
    // 这条也是绿的——selectedConnId 在 effect 里才选上，焦点 effect 从不在挂载
    // 期起作用，StrictMode 的双调用实际落不到它上面；ref 守卫是防御性的
    const consumed = vi.fn();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
    });
    client.setQueryData(["server", "connections"], {
      activeConnId: "c1",
      connections: [conn()],
    });
    client.setQueryData(["uitest", "teamInfo", "c1"], {
      claimed: true,
      role: "member",
    });
    client.setQueryData(
      ["uitest", "centralCases", "c1"],
      [centralCase({ id: "cc-1", name: "登录冒烟" })],
    );
    render(
      <StrictMode>
        <QueryClientProvider client={client}>
          <TeamLibraryPanel
            focusCaseId="cc-missing"
            onFocusConsumed={consumed}
          />
        </QueryClientProvider>
      </StrictMode>,
    );
    await waitFor(() => expect(consumed).toHaveBeenCalled());
    await act(async () => {
      await flush();
    });
    expect(CaseLibraryApi.list).not.toHaveBeenCalled();
    expect(toast.info).toHaveBeenCalledTimes(1);
    expect(consumed).toHaveBeenCalledTimes(1);
  });
});

describe("TeamLibraryPanel 回滚与编辑器竞争（P2-7）", () => {
  it("回滚成功时编辑态激活 → 丢弃草稿复位只读时间线 + toast 提示", async () => {
    renderPanel();
    fireEvent.click(await screen.findByText("登录冒烟"));
    await screen.findByTestId("team-case-detail");
    fireEvent.click(screen.getByRole("button", { name: "编辑步骤" }));
    await screen.findByTestId("team-case-editor");
    await screen.findByText("v1");
    fireEvent.click(
      within(screen.getByTestId("team-version-row-1")).getByRole("button", {
        name: COPY.rollbackButton,
      }),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.rollbackOk),
    );
    // 编辑器草稿丢弃：复位只读时间线 + 弃稿提示（防旧草稿以新
    // expectedVersion 提交覆盖回滚）
    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith(COPY.rollbackDraftDropped),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("team-case-editor")).toBeNull(),
    );
    expect(screen.getByTestId("step-row")).toBeTruthy();
  });

  it("回滚成功时未在编辑 → 仅成功 toast，不弹弃稿提示", async () => {
    renderPanel();
    fireEvent.click(await screen.findByText("登录冒烟"));
    await screen.findByTestId("team-case-detail");
    await screen.findByText("v1");
    fireEvent.click(
      within(screen.getByTestId("team-version-row-1")).getByRole("button", {
        name: COPY.rollbackButton,
      }),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.rollbackOk),
    );
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("在途回滚窗口进编辑（闭包过期，P2 终审修 3）→ 回调读当前编辑态仍弃稿", async () => {
    // 可控延迟的回滚 promise：制造「点击回滚（editing=false 闭包定档）→
    // 在途期间点编辑步骤（editing=true 新渲染代）→ 冲刷回调」的过期窗口
    let resolveRollback!: (v: { version: number }) => void;
    vi.mocked(CaseLibraryApi.rollback).mockImplementation(
      () =>
        new Promise<{ version: number }>((res) => {
          resolveRollback = res;
        }),
    );
    renderPanel();
    fireEvent.click(await screen.findByText("登录冒烟"));
    await screen.findByTestId("team-case-detail");
    await screen.findByText("v1");
    fireEvent.click(
      within(screen.getByTestId("team-version-row-1")).getByRole("button", {
        name: COPY.rollbackButton,
      }),
    );
    // 回滚在途：用户点「编辑步骤」起草（editing=true）——旧闭包窗口靶点
    fireEvent.click(screen.getByRole("button", { name: "编辑步骤" }));
    await screen.findByTestId("team-case-editor");
    await act(async () => {
      resolveRollback({ version: 4 });
    });
    // 回调读 ref（当前编辑态）→ 弃稿复位 + 提示；旧闭包 editing=false
    // 不弃稿的草稿会以回滚前 stepsJson 起草、回滚后 expectedVersion 提交
    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith(COPY.rollbackDraftDropped),
    );
    await waitFor(() =>
      expect(screen.queryByTestId("team-case-editor")).toBeNull(),
    );
    expect(screen.getByTestId("step-row")).toBeTruthy();
  });
});

describe("TeamLibraryPanel 拉取到本地（R68 UI 入口，终审 I1）", () => {
  it("已注册列表行渲染「拉取到本地」按钮", async () => {
    renderPanel();
    expect(
      await screen.findByRole("button", { name: COPY.pullButton }),
    ).toBeTruthy();
  });

  it("点击 → casePullFromTeam 调用形状 {centralCaseId, connId, workspaceId}；created=true → 已拉取 toast", async () => {
    renderPanel();
    fireEvent.click(
      await screen.findByRole("button", { name: COPY.pullButton }),
    );
    await waitFor(() =>
      expect(UitestApi.casePullFromTeam).toHaveBeenCalledWith({
        centralCaseId: "cc-1",
        connId: "c1",
        workspaceId: 7,
      }),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.pullOk),
    );
  });

  it("created=false（本地已有同 centralId 缓存行）→ 同步刷新文案 toast（幂等=刷新，不承诺新建）", async () => {
    vi.mocked(UitestApi.casePullFromTeam).mockResolvedValue({
      caseId: 9,
      created: false,
    });
    renderPanel();
    fireEvent.click(
      await screen.findByRole("button", { name: COPY.pullButton }),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.pullRefreshed),
    );
  });

  it("拉取失败 → team.actionFailed toast 携 mapIpcError 原文", async () => {
    vi.mocked(UitestApi.casePullFromTeam).mockRejectedValue(
      new Error("远端拉取失败"),
    );
    renderPanel();
    fireEvent.click(
      await screen.findByRole("button", { name: COPY.pullButton }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(COPY.pullFail),
    );
  });

  // 台账 P3-139：拉取经 upsertCentralCache 把团队侧的用例名写回本地缓存行，而
  // 运行记录页的行 JOIN 的是用例行的当前值——此前只失效 ["uitest","cases"]，
  // 旧用例名在运行记录页要留到缓存过期（全仓 staleTime 30 秒）
  it("拉取成功后失效用例列表、运行记录列表与版本历史（三处列表都随拉取变）", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    // 预置三个前缀下各一条缓存（键形照取数方）与一条不在任何前缀下的对照。
    // 直读缓存状态的 isInvalidated：它只被 invalidateQueries 置位——staleTime
    // 缺省 0 时数据一落地就是 stale，isStale 钉不住「被失效」
    const runsKey = ["uitest", "runs", "list", 7, "all", null, "all", "", 1];
    const untouchedKey = ["uitest", "untouched"];
    client.setQueryData(["uitest", "cases", 7], []);
    client.setQueryData(runsKey, { rows: [], total: 0, counts: {} });
    client.setQueryData(["uitest", "versions", 9], []);
    client.setQueryData(untouchedKey, []);
    render(
      <QueryClientProvider client={client}>
        <TeamLibraryPanel />
      </QueryClientProvider>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: COPY.pullButton }),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.pullOk),
    );
    for (const [label, key] of [
      ["用例列表", ["uitest", "cases", 7]],
      ["运行记录列表", runsKey],
      ["版本历史", ["uitest", "versions", 9]],
    ] as const) {
      await waitFor(() =>
        expect(client.getQueryState(key)?.isInvalidated, label).toBe(true),
      );
    }
    // 对照：失效按前缀点名，不是把整个 uitest 域一并标脏
    expect(client.getQueryState(untouchedKey)?.isInvalidated).toBe(false);
  });
});

// DR 批4 修复波 B-1（终审 B 座 Important 1）：徽标本体换成 StatusPill 后悬停提示
// 整条失效——StatusPill 不转发 rest props 与 ref，IconTooltip（TooltipTrigger
// asChild）合并到子元素上的处理器、data-state 与 ref 全被丢掉。这几条钉住修法：
// 事件与 ref 落到徽标的 DOM 上，悬停与键盘聚焦都出提示，两句文案按 retryCount 分流。
describe("TeamLibraryPanel 不稳定徽标的悬停提示（DR 批4 Task 11 / B4-26；修复波 B-1）", () => {
  const TOOLTIP = "近 10 次运行中 3 次失败——通过/失败交替，属不稳定用例";
  const RETRY_HINT = "该用例未配置失败重试，建议在用例配置中开启重试";
  /** 抖动聚合行（近窗 10 次 3 次失败；retryCount 决定提不提重试建议） */
  const flakeRow = (retryCount: number) => ({
    centralCaseId: "cc-1",
    flaky: true,
    failedCount: 3,
    passedCount: 7,
    total: 10,
    flakeRate: 0.3,
    retryCount,
  });

  // 徽标聚合的能力门随 uitestRun：缺省夹具的连接不带它，这里换成带的。带上
  // 之后 TeamRunPanel 也跟着挂载（订阅 server:event 走 window.ipcRenderer.on）
  // ——给个空桩，取数照旧走各 API 的替身 / 原样失败
  beforeEach(() => {
    vi.stubGlobal("ipcRenderer", {
      on: () => () => undefined,
      invoke: () => Promise.reject(new Error("ipc 未接")),
    });
    vi.mocked(ServerApi.listConnections).mockResolvedValue({
      activeConnId: "c1",
      connections: [
        conn({ capabilities: ["chat", "team", "caseLibrary", "uitestRun"] }),
      ],
    });
  });
  afterEach(() => {
    vi.stubGlobal("ipcRenderer", undefined);
  });

  it("flaky=true 的行出「不稳定」徽标；pointerMove 后提示文字出现——触发器的 data-state 与 ref 落在徽标的 DOM 上", async () => {
    vi.mocked(UitestRunApi.flakeSummary).mockResolvedValue([flakeRow(1)]);
    renderPanel();
    expect(await screen.findByText("登录冒烟")).toBeTruthy();
    const pill = await screen.findByText("不稳定");
    // Radix asChild 的合并落到了 DOM：触发器带 data-state、可键盘聚焦
    expect(pill.getAttribute("data-state")).toBe("closed");
    expect(pill.getAttribute("tabindex")).toBe("0");
    expect(UitestRunApi.flakeSummary).toHaveBeenCalledWith(["cc-1"], "c1");
    vi.useFakeTimers();
    fireEvent.pointerMove(pill, { pointerType: "mouse" });
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });
    expect(pill.getAttribute("data-state")).toBe("delayed-open");
    // 整句精确匹配 = 只有近窗那句：retryCount 非 0 不追加重试建议
    expect(screen.getByText(TOOLTIP)).toBeTruthy();
  });

  it("retryCount 为 0：提示追加「建议开启重试」；键盘聚焦徽标也出提示（tabIndex=0）", async () => {
    vi.mocked(UitestRunApi.flakeSummary).mockResolvedValue([flakeRow(0)]);
    renderPanel();
    expect(await screen.findByText("登录冒烟")).toBeTruthy();
    const pill = await screen.findByText("不稳定");
    expect(pill.getAttribute("data-state")).toBe("closed");
    // 真实聚焦（jsdom 只对带 tabindex 的元素派发 focus / focusin——这里也钉住了
    // tabIndex=0；fireEvent.focus 只派发 focus，React 的 onFocus 听不到）
    act(() => {
      pill.focus();
    });
    expect(document.activeElement).toBe(pill);
    // 提示是一个文本节点：近窗那句 + 空格 + 重试建议（整句精确匹配）
    expect(await screen.findByText(`${TOOLTIP} ${RETRY_HINT}`)).toBeTruthy();
    expect(pill.getAttribute("data-state")).toBe("instant-open");
  });

  it("flaky=false：零渲染（稳定失败 / 全通过不打扰）", async () => {
    vi.mocked(UitestRunApi.flakeSummary).mockResolvedValue([
      { ...flakeRow(1), flaky: false },
    ]);
    renderPanel();
    expect(await screen.findByText("登录冒烟")).toBeTruthy();
    await waitFor(() => expect(UitestRunApi.flakeSummary).toHaveBeenCalled());
    expect(screen.queryByText("不稳定")).toBeNull();
  });
});

// PA 批 4b 终审修复波（终审 I-1）：自己解析不了的中心用例转只读。旧端
// 桌面打开含它不认识的步骤（本批的 upload 等）的中心用例时，草稿来源
// parseSteps 失败——此前被 parseStepsOrEmpty 吞成空草稿：编辑器显示零步、
// 不报错，完整度门对空数组放行，点保存把步骤写回 "[]"（版本 +1）。
describe("TeamLibraryPanel 解析不了的中心用例转只读（PA 批 4b 终审修复波）", () => {
  /** 旧端 schema 不认识的步骤（未知 action）：parseSteps 显式拒收 */
  const WARP_STEPS_JSON =
    '[{"kind":"act","action":"warp","locators":[{"by":"css","selector":"#go"}]}]';
  /** 转只读的说明与保存被拒的 toast 共用一句：原因 + 已转为只读 */
  const READ_ONLY_NOTE = `步骤校验失败：${parseStepsError(WARP_STEPS_JSON)}——已转为只读`;
  /** 解析不了的中心用例详情——centralDetail 的缺省 stepsJson 排在展开之后、
   *  盖过入参，须在外层覆盖 */
  const warpedDetail = () => ({
    ...centralDetail({ id: "cc-1", name: "登录冒烟" }),
    stepsJson: WARP_STEPS_JSON,
  });

  it("没有「编辑步骤」入口（JSON 模式入口随之不出）、标题下的说明带原因；update 没被调", async () => {
    vi.mocked(CaseLibraryApi.get).mockResolvedValue(warpedDetail());
    renderPanel();
    fireEvent.click(await screen.findByText("登录冒烟"));
    await screen.findByTestId("team-case-detail");
    expect(screen.queryByRole("button", { name: "编辑步骤" })).toBeNull();
    expect(screen.queryByTestId("team-case-editor")).toBeNull();
    expect(screen.queryByRole("button", { name: "JSON 模式" })).toBeNull();
    // 原因取真实 parseSteps 的报错（不在测试里重写 zod 文案）
    expect(screen.getByTestId("steps-readonly-note").textContent).toBe(
      READ_ONLY_NOTE,
    );
    // 解析失败时不画步骤清单（DR 批4 Task 11 裁定 24）：清单的位置只剩只读说明
    // 那一句（下一条用例钉）；这里再看 update 没被调
    expect(CaseLibraryApi.update).not.toHaveBeenCalled();
  });

  // 控制器对 Task 11 的改 2：解析失败时不画步骤清单——有步骤却解析不了的用例
  // 不该显示「用例暂无步骤」的空态；说明只有面板自己那一句
  it("解析不了时不画步骤清单：没有 step-list-empty、没有 step-row，说明只有只读说明那一句", async () => {
    vi.mocked(CaseLibraryApi.get).mockResolvedValue(warpedDetail());
    renderPanel();
    fireEvent.click(await screen.findByText("登录冒烟"));
    await screen.findByTestId("steps-readonly-note");
    expect(screen.queryByTestId("step-list-empty")).toBeNull();
    expect(screen.queryByText("用例暂无步骤")).toBeNull();
    expect(screen.queryAllByTestId("step-row")).toHaveLength(0);
  });

  it("编辑中详情刷新成解析不了的步骤（保存撞 409 冲突刷新）→ 再点保存被拒：toast 带原因，不再发 update", async () => {
    // 对方先一步保存了含新动作的步骤：本机的旧草稿若照常写回会覆盖它
    vi.mocked(CaseLibraryApi.get)
      .mockResolvedValueOnce(DEFAULT_DETAIL)
      .mockResolvedValue(warpedDetail());
    vi.mocked(CaseLibraryApi.update).mockRejectedValueOnce(
      new CaseVersionConflictError(3, "王五"),
    );
    renderPanel();
    fireEvent.click(await screen.findByText("登录冒烟"));
    await screen.findByTestId("team-case-detail");
    fireEvent.click(screen.getByRole("button", { name: "编辑步骤" }));
    await screen.findByTestId("team-case-editor");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(COPY.conflict),
    );
    // 冲突刷新后的详情解析不了：说明行出现，编辑态与草稿保留（冲突语义不变）
    await screen.findByTestId("steps-readonly-note");
    expect(screen.getByTestId("team-case-editor")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(READ_ONLY_NOTE),
    );
    // 只发了撞 409 的那一次
    expect(CaseLibraryApi.update).toHaveBeenCalledTimes(1);
  });
});

// PA 批 4b 合并后补充修复（台账 P3-12）：团队区编辑器的表单模式保存同样先
// 过一遍 parseSteps。手写文件名含 `/` 的 upload 步按完整度闸是「完整」的
// （文件名非空、内容非空），此前能落库；落库后中心用例详情即转只读（上一组
// describe 的守卫）。JSON 模式早有同款错误面（editor.stepsInvalid）。
describe("TeamLibraryPanel 表单模式保存过 schema（PA 批 4b 合并后补充修复）", () => {
  const CONTENT = "id,name\n1,x";
  /** 合法的 upload 步（中心用例的基准步骤） */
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
  /** 带给定步骤的中心用例详情——centralDetail 的缺省 stepsJson 排在展开之后、
   *  盖过入参，须在外层覆盖 */
  const detailWithSteps = (steps: UitestStep[]) => ({
    ...centralDetail({ id: "cc-1", name: "登录冒烟" }),
    stepsJson: JSON.stringify(steps),
  });

  /** 开详情、进编辑态（StepsEditor 挂载，卡片全折叠） */
  async function openEditorWith(steps: UitestStep[]) {
    vi.mocked(CaseLibraryApi.get).mockResolvedValue(detailWithSteps(steps));
    renderPanel();
    fireEvent.click(await screen.findByText("登录冒烟"));
    await screen.findByTestId("team-case-detail");
    fireEvent.click(screen.getByRole("button", { name: "编辑步骤" }));
    await screen.findByTestId("steps-editor");
  }

  /** 进只有一步 upload 的编辑态，经表单把文件名改成 name */
  async function renameUploadFile(name: string) {
    await openEditorWith([UPLOAD_STEP]);
    fireEvent.click(screen.getByTestId("step-card-toggle"));
    fireEvent.change(screen.getByLabelText("文件名"), {
      target: { value: name },
    });
  }

  it("完整但过不了 schema 的 upload 步（文件名含 /）→ 保存被拒：toast 带原因、update 没被调、仍在编辑态", async () => {
    await renameUploadFile("docs/a.csv");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(INVALID_NOTE));
    expect(CaseLibraryApi.update).not.toHaveBeenCalled();
    // 编辑态保持、草稿不丢，保存按钮没停在 saving 态
    expect(screen.getByTestId("team-case-editor")).toBeTruthy();
    expect((screen.getByLabelText("文件名") as HTMLInputElement).value).toBe(
      "docs/a.csv",
    );
    expect(
      (screen.getByRole("button", { name: "保存" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("把文件名改成合法的再保存 → 照常发出更新（闸没有多拦）", async () => {
    await renameUploadFile("docs/a.csv");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(INVALID_NOTE));
    expect(CaseLibraryApi.update).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("文件名"), {
      target: { value: "b.csv" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(CaseLibraryApi.update).toHaveBeenCalledWith(
        {
          id: "cc-1",
          expectedVersion: 3,
          patch: {
            stepsJson: serializeSteps([
              { ...UPLOAD_STEP, files: [{ name: "b.csv", content: CONTENT }] },
            ]),
          },
        },
        "c1",
      ),
    );
  });

  it("闸的先后：第 1 步不完整、第 2 步的 upload 文件名含 / → 只出完整度那条 toast（schema 校验排在完整度门之后）", async () => {
    // 夹具不能直接带非法步骤（来源解析不了会转只读）——第 2 步经表单改出非法文件名
    await openEditorWith([{ kind: "goto", url: "" }, UPLOAD_STEP]);
    fireEvent.click(screen.getAllByTestId("step-card-toggle")[1]);
    fireEvent.change(screen.getByLabelText("文件名"), {
      target: { value: "docs/a.csv" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("第 1 步不完整：缺少目标地址"),
    );
    // 只出了完整度这一条——schema 那条（顺序反过来会先报第 2 步的文件名）没出；
    // update 也没被调
    expect(vi.mocked(toast.error).mock.calls).toEqual([
      ["第 1 步不完整：缺少目标地址"],
    ]);
    expect(CaseLibraryApi.update).not.toHaveBeenCalled();
  });
});

// FG 批（混版本能力门控，台账 P2-9；设计 docs/superpowers/specs/
// 2027-01-02-uitest-frames-capability-gate-design.md §5.5）：连接没上报
// uitestFrames 时，带 frames 的用例不交给它跑或存——旧服务端 / 陈旧 core dist
// 会把 frames 静默剥掉、步骤落到主 frame，可能假绿。用例行「运行」与团队区步骤
// 保存两个入口经 useFramesGate 拦下（toast 点名，不发请求）；连接上报了就不多拦
describe("TeamLibraryPanel 混版本门控（FG 批，台账 P2-9）", () => {
  /** 带 frames 的 act 步（与服务端启动自检的探针步同形，spec §5.3） */
  const FRAMES_STEP: UitestStep = {
    kind: "act",
    action: "click",
    locators: [{ by: "css", selector: "#go" }],
    frames: [[{ by: "css", selector: "iframe" }]],
  };
  const UNSUPPORTED = "不支持 frame 定位";
  /** 步骤是 FRAMES_STEP 的中心用例详情——centralDetail 的缺省 stepsJson 排在
   *  展开之后、盖过入参，须在外层覆盖 */
  const framesDetail = () => ({
    ...centralDetail({ id: "cc-1", name: "登录冒烟" }),
    stepsJson: JSON.stringify([FRAMES_STEP]),
  });
  /** 连接上报给定能力（缺省夹具带 uitestFrames、不带 uitestRun） */
  function mountWithCapabilities(capabilities: string[]) {
    vi.mocked(ServerApi.listConnections).mockResolvedValue({
      activeConnId: "c1",
      connections: [conn({ capabilities })],
    });
  }
  /** toast.error 收到的文案（第一条） */
  const errorMessage = () => String(vi.mocked(toast.error).mock.calls[0]?.[0]);
  /** 开详情（步骤带 frames）、进编辑态（StepsEditor 挂载，照「表单模式改步骤
   *  → 保存」用例的路径） */
  async function enterEditorOnFramesCase() {
    vi.mocked(CaseLibraryApi.get).mockResolvedValue(framesDetail());
    renderPanel();
    fireEvent.click(await screen.findByText("登录冒烟"));
    await screen.findByTestId("team-case-detail");
    fireEvent.click(screen.getByRole("button", { name: "编辑步骤" }));
    await screen.findByTestId("team-case-editor");
  }

  beforeEach(() => {
    vi.mocked(UitestRunApi.caseRun)
      .mockReset()
      .mockResolvedValue({ accepted: true });
  });
  afterEach(() => {
    vi.stubGlobal("ipcRenderer", undefined);
  });

  it("用例行『运行』：用例带 frames → caseRun 零调用 + toast.error 含用例名", async () => {
    // 带上 uitestRun 行内才出「运行」按钮；TeamRunPanel 随之挂载（订阅
    // server:event 走 window.ipcRenderer.on）——给个空桩，两区的取数原样失败
    // （不在本例断言面）
    vi.stubGlobal("ipcRenderer", {
      on: () => () => undefined,
      invoke: () => Promise.reject(new Error("ipc 未接")),
    });
    mountWithCapabilities(["chat", "team", "caseLibrary", "uitestRun"]);
    vi.mocked(CaseLibraryApi.get).mockResolvedValue(framesDetail());
    renderPanel();
    fireEvent.click(await screen.findByRole("button", { name: "运行" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining(UNSUPPORTED),
      ),
    );
    expect(errorMessage()).toContain("登录冒烟");
    // 判据取详情的原始 stepsJson（列表行不带它）：按 (id, connId) 拉了一次
    expect(CaseLibraryApi.get).toHaveBeenCalledWith("cc-1", "c1");
    expect(UitestRunApi.caseRun).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("团队区编辑保存：草稿带 frames → update 未被调 + toast.error 含『请先升级服务端（或重建其 @tianshu/core）再保存』、仍在编辑态", async () => {
    mountWithCapabilities(["chat", "team", "caseLibrary"]);
    await enterEditorOnFramesCase();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining(
          "请先升级服务端（或重建其 @tianshu/core）再保存",
        ),
      ),
    );
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(CaseLibraryApi.update).not.toHaveBeenCalled();
    // 编辑态保持、保存键没停在 saving 态（拦截是早退，不是失败收场）
    expect(screen.getByTestId("team-case-editor")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "保存" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("连接上报了 uitestFrames：草稿带 frames 照常发出 update（不多拦）", async () => {
    // 缺省夹具带 uitestFrames
    await enterEditorOnFramesCase();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(CaseLibraryApi.update).toHaveBeenCalledWith(
        {
          id: "cc-1",
          expectedVersion: 3,
          patch: { stepsJson: serializeSteps([FRAMES_STEP]) },
        },
        "c1",
      ),
    );
    expect(toast.error).not.toHaveBeenCalled();
  });
});
