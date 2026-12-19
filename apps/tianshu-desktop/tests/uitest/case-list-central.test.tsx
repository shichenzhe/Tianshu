// @vitest-environment jsdom
/**
 * CaseListView 本地行中心库三面回归（uitest 四期二线 T5，spec §6；四期
 * 四线 T4 扩发布携带勾选，spec 2026-11-29 §4）。DR 批1 Task 13 起发布、
 * 同步、在团队区打开从行内按钮改成行尾「⋯」菜单项（DR18）——15 条行为的
 * 断言全部保留，只换触发方式：
 * - 未发布行菜单里有「发布到团队」（与所选连接能力无关——无 caseLibrary
 *   能力仅隐团队面，本地私有库照常）
 * - 拒发分流（UI 预检双层，主进程兜底）：登录态文件行（storageStateRelPath）
 *   →「先重录铸凭据」引导 toast（无勾选面）；缺 baseUrl 行 → baseUrl 文案；
 *   登录态行（credentialId）→ 打开携带对话框（不再裸拒发）；无团队连接 →
 *   连接提示
 * - 发布携带对话框（三态面）：「携带登录态到团队 vault」勾选默认开 +
 *   团队名输入缺省本地凭据名；确认调用形状
 *   (caseId, connId, {carryCredential, teamCredentialName})；无连接 →
 *   连接提示不开对话框（评审 M1 连接前置）；不勾确认 → 维持拒发 toast
 *   且通道零调用（R62）
 * - 发布成功 → 列表刷新后：团队只读徽标 / 菜单只剩只读项（启停与删除
 *   入口移除——R69 repo 拦截的 UI 双层）/「从团队同步」+「在团队区打开」；
 *   已发布行离线重放保留
 * - 从团队同步：detached=true → toast「中心已删，已恢复私有可编辑」+
 *   列表刷新恢复可编辑；成功 → 已同步 toast；credentialSkipped=true →
 *   「团队凭据已删除，本地保留副本」toast
 * - 「在团队区打开」→ navigate('/module/ai/uitest/team?focus=<centralId>')
 *   （TeamView 接 ?focus=，Task 10）
 * 表格里每行都有复选框（role=checkbox），携带对话框的勾选框按
 * data-testid="publish-carry-checkbox" 认。菜单开着时页面其余部分被
 * aria-hidden，菜单外元素的 role 查询要放在开菜单之前。
 * mock：UitestApi / WorkspaceApi / ServerApi.listConnections / sonner；
 * useNavigate 部分替身；真实 i18n（zh-CN）据文案断言。
 * Radix 交互桩、openRowMenu 等共用件见 case-table-test-utils。
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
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
import type {
  UitestCaseRow,
  UitestCaseRunStats,
  UitestCredentialRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import type { WorkspaceRecord } from "../../src-react/domains/ai/api/workspace.api";
import type { ConnectionView } from "../../src-react/domains/ai/server/api/server.api";
import ServerApi from "../../src-react/domains/ai/server/api/server.api";
import { toast } from "sonner";
import {
  installRadixStubs,
  openRowMenu,
  removeRadixStubs,
} from "./case-table-test-utils";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: {
    caseList: vi.fn(),
    caseCreate: vi.fn(),
    caseUpdate: vi.fn(),
    caseDelete: vi.fn(),
    caseGet: vi.fn(),
    runCase: vi.fn(),
    runList: vi.fn(),
    runGet: vi.fn(),
    casePublishToTeam: vi.fn(),
    casePullFromTeam: vi.fn(),
    caseSyncFromTeam: vi.fn(),
    credentialList: vi.fn(),
    folderList: vi.fn(),
    folderCreate: vi.fn(),
    folderRename: vi.fn(),
    folderDelete: vi.fn(),
    caseRunStats: vi.fn(),
    caseSetFolder: vi.fn(),
    caseSetPriority: vi.fn(),
    caseSetEnabled: vi.fn(),
    caseDuplicate: vi.fn(),
    runMany: vi.fn(),
    runManyCancel: vi.fn(),
  },
}));

vi.mock("../../src-react/domains/ai/api/workspace.api", () => ({
  WorkspaceApi: { list: vi.fn() },
}));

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

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const navigateMock = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { WorkspaceApi } from "../../src-react/domains/ai/api/workspace.api";
import CaseListView from "../../src-react/domains/ai/uitest/views/CaseListView";

// Radix Dialog / DropdownMenu 交互桩（case-table-test-utils）
beforeAll(installRadixStubs);
afterAll(removeRadixStubs);

// —— 文案锚（真实 zh-CN 资源） ——
const COPY = {
  publishButton: "发布到团队",
  publishOk: "已发布到团队",
  publishBlockedCredential:
    "登录态用例未携带凭据，不能发布到团队——请勾选「携带登录态到团队 vault」",
  publishBlockedLegacy: "旧版登录态文件用例不能发布——请先重录铸凭据再发布",
  publishBlockedBaseUrl: "请先补全入口地址（baseUrl）再发布到团队",
  publishNoConnection: "未连接团队主机，请先在「主机」页连接带成员身份的无头端",
  publishDialogTitle: "发布登录态用例到团队",
  publishCarryLabel: "携带登录态到团队 vault",
  publishConfirm: "发布",
  teamReadonlyBadge: "团队只读",
  openInTeamButton: "在团队区打开",
  syncButton: "从团队同步",
  toastSynced: "已同步团队最新版本",
  toastDetached: "中心已删，已恢复私有可编辑",
  toastCredentialSkipped: "团队凭据已删除，本地保留副本",
};

/** 团队只读行（已发布 / 已拉取）的菜单项（DR18） */
const READONLY_MENU = [
  "打开",
  "运行",
  "从团队同步",
  "在团队区打开",
  "移动到…",
  "优先级…",
];
/** 私有行才有、团队只读行不该出现的菜单项 */
const PRIVATE_ONLY_MENU = [
  "发布到团队",
  "复制一份",
  "停用",
  "启用",
  "删除用例",
];

/** 携带对话框里的勾选框（表格里每行都有复选框，按 test id 认） */
function carryCheckbox(): HTMLElement {
  return screen.getByTestId("publish-carry-checkbox");
}

function caseRow(
  p: Partial<UitestCaseRow> & Pick<UitestCaseRow, "id" | "name">,
): UitestCaseRow {
  return {
    userId: 1,
    workspaceId: 7,
    description: null,
    baseUrl: null,
    stepsJson: "[]",
    configJson: null,
    tagsJson: null,
    enabled: true,
    storageStateRelPath: null,
    createdBySessionId: null,
    createdAt: "2026-11-26T00:00:00.000Z",
    updatedAt: "2026-11-26T00:00:00.000Z",
    lastRunAt: null,
    folderId: null,
    priority: null,
    lastRunId: null,
    lastRunStatus: null,
    version: 1,
    credentialId: null,
    centralId: null,
    ...p,
  };
}

function conn(over: Partial<ConnectionView> = {}): ConnectionView {
  return {
    id: "c1",
    name: "团队无头端",
    mode: "direct",
    state: "connected",
    capabilities: ["chat", "team", "caseLibrary"],
    memberAk: "ak-1",
    ...over,
  } as ConnectionView;
}

function credRow(
  p: Partial<UitestCredentialRow> & Pick<UitestCredentialRow, "id" | "name">,
): UitestCredentialRow {
  return {
    kind: "storageState",
    encrypted: true,
    byteSize: 16,
    updatedAt: "2026-11-26T00:00:00.000Z",
    lastUsedAt: null,
    refCount: 1,
    ...p,
  };
}

/** 当前列表的行（caseList 桩的返回值）对应的运行统计：都没有跑完过的运行 */
function statsFor(cases: UitestCaseRow[]): UitestCaseRunStats {
  return {
    stats: cases.map((row) => ({
      caseId: row.id,
      statuses: [],
      lastDurationMs: null,
      flaky: false,
    })),
    runningCaseIds: [],
  };
}

function renderList() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <CaseListView />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const DEFAULT_CASES: UitestCaseRow[] = [
  caseRow({ id: 1, name: "登录冒烟", baseUrl: "https://a.test" }),
];

beforeEach(() => {
  vi.mocked(WorkspaceApi.list)
    .mockReset()
    .mockResolvedValue([{ id: 7, name: "默认空间" } as WorkspaceRecord]);
  vi.mocked(ServerApi.listConnections)
    .mockReset()
    .mockResolvedValue({ activeConnId: "c1", connections: [conn()] });
  vi.mocked(UitestApi.caseList).mockReset().mockResolvedValue(DEFAULT_CASES);
  vi.mocked(UitestApi.caseRunStats)
    .mockReset()
    .mockResolvedValue(statsFor(DEFAULT_CASES));
  vi.mocked(UitestApi.folderList).mockReset().mockResolvedValue([]);
  vi.mocked(UitestApi.runCase).mockReset();
  vi.mocked(UitestApi.caseUpdate).mockReset();
  vi.mocked(UitestApi.caseDelete).mockReset();
  vi.mocked(UitestApi.casePublishToTeam).mockReset();
  vi.mocked(UitestApi.caseSyncFromTeam).mockReset();
  vi.mocked(UitestApi.credentialList).mockReset().mockResolvedValue([]);
  navigateMock.mockReset();
});

afterEach(cleanup);

describe("CaseListView 发布入口与拒发分流（R62/R73 UI 预检双层）", () => {
  it("未发布行菜单里有发布项，且与连接能力无关（无 caseLibrary 能力本地私有库照常）", async () => {
    vi.mocked(ServerApi.listConnections).mockResolvedValue({
      activeConnId: "c1",
      connections: [
        conn({ capabilities: ["chat", "team"], state: "connected" }),
      ],
    });
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    expect(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    ).toBeTruthy();
  });

  it("登录态行（credentialId 非空）点发布 → 打开携带对话框（勾选默认开，团队名缺省本地凭据名）", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        credentialId: 5,
      }),
    ]);
    vi.mocked(UitestApi.credentialList).mockResolvedValue([
      credRow({ id: 5, name: "本地凭据A" }),
    ]);
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    );
    // 对话框出现：勾选默认开 + 团队名缺省本地凭据名，通道零调用
    expect(await screen.findByText(COPY.publishDialogTitle)).toBeTruthy();
    const box = await waitFor(() => carryCheckbox());
    expect(box.getAttribute("data-state")).toBe("checked");
    expect(
      (await screen.findByDisplayValue("本地凭据A")) as HTMLInputElement,
    ).toBeTruthy();
    expect(UitestApi.casePublishToTeam).not.toHaveBeenCalled();
  });

  it("登录态文件行（storageStateRelPath 非空）→「先重录铸凭据」引导 toast（无勾选面）", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        storageStateRelPath: "uitest/state.json",
      }),
    ]);
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(COPY.publishBlockedLegacy),
    );
    expect(screen.queryByText(COPY.publishDialogTitle)).toBeNull();
    expect(screen.queryByTestId("publish-carry-checkbox")).toBeNull();
    expect(UitestApi.casePublishToTeam).not.toHaveBeenCalled();
  });

  it("缺 baseUrl 行拒发 → baseUrl 文案 toast，通道零调用", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", baseUrl: null }),
    ]);
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(COPY.publishBlockedBaseUrl),
    );
    expect(UitestApi.casePublishToTeam).not.toHaveBeenCalled();
  });

  it("无已连接的团队连接 → 连接提示 toast，通道零调用", async () => {
    vi.mocked(ServerApi.listConnections).mockResolvedValue({
      activeConnId: null,
      connections: [],
    });
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", baseUrl: "https://a.test" }),
    ]);
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(COPY.publishNoConnection),
    );
    expect(UitestApi.casePublishToTeam).not.toHaveBeenCalled();
  });
});

describe("CaseListView 发布成功三件套（徽标 / 编辑删除入口移除 / 同步与打开）", () => {
  it("发布成功 → (caseId, connId) 通道调用 + 刷新后只读徽标；菜单只剩只读项，发布与启停/删除入口消失（DR18）", async () => {
    let published = false;
    vi.mocked(UitestApi.caseList).mockImplementation(async () => [
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        centralId: published ? "cc-9" : null,
      }),
    ]);
    vi.mocked(UitestApi.casePublishToTeam).mockImplementation(async () => {
      published = true;
      return { centralId: "cc-9", version: 1 };
    });
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    );
    await waitFor(() =>
      expect(UitestApi.casePublishToTeam).toHaveBeenCalledWith(1, "c1"),
    );
    // invalidate → refetch 到已发布行：只读徽标
    expect(await screen.findByText(COPY.teamReadonlyBadge)).toBeTruthy();
    expect(toast.success).toHaveBeenCalledWith(COPY.publishOk);
    // 表格里不再有启停开关；离线重放保留（菜单外元素的查询放在开菜单之前）
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByRole("button", { name: "运行" })).toBeTruthy();

    openRowMenu(1);
    for (const name of READONLY_MENU) {
      expect(await screen.findByRole("menuitem", { name })).toBeTruthy();
    }
    for (const name of PRIVATE_ONLY_MENU) {
      expect(screen.queryByRole("menuitem", { name })).toBeNull();
    }
  });

  it("已发布行初始渲染：只读徽标；菜单只有只读项，无启停/删除/发布入口", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        centralId: "cc-9",
      }),
    ]);
    renderList();
    expect(await screen.findByText(COPY.teamReadonlyBadge)).toBeTruthy();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button", { name: "删除用例" })).toBeNull();
    openRowMenu(1);
    for (const name of READONLY_MENU) {
      expect(await screen.findByRole("menuitem", { name })).toBeTruthy();
    }
    for (const name of PRIVATE_ONLY_MENU) {
      expect(screen.queryByRole("menuitem", { name })).toBeNull();
    }
  });
});

describe("CaseListView 发布携带勾选（四期四线 T4，spec 2026-11-29 §4）", () => {
  beforeEach(() => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        credentialId: 5,
      }),
    ]);
    vi.mocked(UitestApi.credentialList).mockResolvedValue([
      credRow({ id: 5, name: "本地凭据A" }),
    ]);
  });

  /** 打开携带对话框的公共步（勾选默认开 + 缺省名断言见拒发分流 describe） */
  async function openDialog() {
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    );
    await screen.findByText(COPY.publishDialogTitle);
  }

  it("默认勾选确认 → 调用形状 (caseId, connId, {carryCredential:true, teamCredentialName:缺省名})", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    await openDialog();
    // 缺省名异步回填（credentialList 到手）后再确认
    await screen.findByDisplayValue("本地凭据A");
    fireEvent.click(screen.getByRole("button", { name: COPY.publishConfirm }));
    await waitFor(() =>
      expect(UitestApi.casePublishToTeam).toHaveBeenCalledWith(1, "c1", {
        carryCredential: true,
        teamCredentialName: "本地凭据A",
      }),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.publishOk),
    );
  });

  it("改团队名后确认 → teamCredentialName 携带输入值", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    await openDialog();
    const input = await screen.findByDisplayValue("本地凭据A");
    fireEvent.change(input, { target: { value: "团队凭据X" } });
    fireEvent.click(screen.getByRole("button", { name: COPY.publishConfirm }));
    await waitFor(() =>
      expect(UitestApi.casePublishToTeam).toHaveBeenCalledWith(1, "c1", {
        carryCredential: true,
        teamCredentialName: "团队凭据X",
      }),
    );
  });

  it("无团队连接 → 连接提示且不开携带对话框（评审 M1 连接前置）", async () => {
    vi.mocked(ServerApi.listConnections).mockResolvedValue({
      activeConnId: null,
      connections: [],
    });
    renderList();
    await screen.findByText("登录冒烟");
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(COPY.publishNoConnection),
    );
    expect(screen.queryByText(COPY.publishDialogTitle)).toBeNull();
    expect(screen.queryByTestId("publish-carry-checkbox")).toBeNull();
    expect(UitestApi.casePublishToTeam).not.toHaveBeenCalled();
  });

  it("不勾携带确认 → 维持拒发 toast 且通道零调用（R62）", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    await openDialog();
    const box = await waitFor(carryCheckbox);
    fireEvent.click(box);
    expect(carryCheckbox().getAttribute("data-state")).toBe("unchecked");
    fireEvent.click(screen.getByRole("button", { name: COPY.publishConfirm }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(COPY.publishBlockedCredential),
    );
    expect(UitestApi.casePublishToTeam).not.toHaveBeenCalled();
  });
});

describe("CaseListView 从团队同步（R67/R68）", () => {
  beforeEach(() => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        centralId: "cc-9",
      }),
    ]);
  });

  it("同步成功 → 通道 (caseId, connId) 调用 + 已同步 toast", async () => {
    vi.mocked(UitestApi.caseSyncFromTeam).mockResolvedValue({
      synced: true,
      detached: false,
    });
    renderList();
    await screen.findByText(COPY.teamReadonlyBadge);
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.syncButton }),
    );
    await waitFor(() =>
      expect(UitestApi.caseSyncFromTeam).toHaveBeenCalledWith(1, "c1"),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.toastSynced),
    );
  });

  it("credentialSkipped=true（团队凭据已删）→「团队凭据已删除，本地保留副本」toast", async () => {
    vi.mocked(UitestApi.caseSyncFromTeam).mockResolvedValue({
      synced: true,
      detached: false,
      credentialSkipped: true,
    });
    renderList();
    await screen.findByText(COPY.teamReadonlyBadge);
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.syncButton }),
    );
    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith(COPY.toastCredentialSkipped),
    );
  });

  it("detached=true（中心已删）→ 恢复私有 toast + 列表刷新回可编辑行", async () => {
    let detached = false;
    vi.mocked(UitestApi.caseList).mockImplementation(async () => [
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        centralId: detached ? null : "cc-9",
      }),
    ]);
    vi.mocked(UitestApi.caseSyncFromTeam).mockImplementation(async () => {
      detached = true;
      return { synced: false, detached: true };
    });
    renderList();
    await screen.findByText(COPY.teamReadonlyBadge);
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.syncButton }),
    );
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(COPY.toastDetached),
    );
    // invalidate → refetch：行恢复私有形态（菜单里发布项回归）
    await waitFor(() =>
      expect(screen.queryByText(COPY.teamReadonlyBadge)).toBeNull(),
    );
    openRowMenu(1);
    expect(
      await screen.findByRole("menuitem", { name: COPY.publishButton }),
    ).toBeTruthy();
  });
});

describe("CaseListView 在团队区打开", () => {
  it("「在团队区打开」→ navigate('/module/ai/uitest/team?focus=cc-9')", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        centralId: "cc-9",
      }),
    ]);
    renderList();
    await screen.findByText(COPY.teamReadonlyBadge);
    openRowMenu(1);
    fireEvent.click(
      await screen.findByRole("menuitem", { name: COPY.openInTeamButton }),
    );
    expect(navigateMock).toHaveBeenCalledWith(
      "/module/ai/uitest/team?focus=cc-9",
    );
  });
});
