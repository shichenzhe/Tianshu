// @vitest-environment jsdom
/**
 * CaseListView 本地行中心库三面回归（uitest 四期二线 T5，spec §6；四期
 * 四线 T4 扩发布携带勾选，spec 2026-11-29 §4）：
 * - 未发布行「发布到团队」按钮恒可见（与所选连接能力无关——无 caseLibrary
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
 * - 发布成功 → 列表刷新后行三件套：团队只读徽标 / 启停与删除入口移除
 *   （R69 repo 拦截的 UI 双层）/ 「从团队同步」+「在团队区打开」按钮；
 *   已发布行离线重放按钮保留
 * - 从团队同步：detached=true → toast「中心已删，已恢复私有可编辑」+
 *   列表刷新恢复可编辑；成功 → 已同步 toast；credentialSkipped=true →
 *   「团队凭据已删除，本地保留副本」toast
 * - 「在团队区打开」→ onOpenInTeam(centralId) 回调（UitestView 切 tab 焦点）
 * mock：UitestApi / WorkspaceApi / ServerApi.listConnections / sonner——
 * 真实 i18n（zh-CN）据文案断言（case-list.test 先例）。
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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../src-react/i18n";
import type {
  UitestCaseRow,
  UitestCredentialRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import type { WorkspaceRecord } from "../../src-react/domains/ai/api/workspace.api";
import type { ConnectionView } from "../../src-react/domains/ai/server/api/server.api";
import ServerApi from "../../src-react/domains/ai/server/api/server.api";
import { toast } from "sonner";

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

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { WorkspaceApi } from "../../src-react/domains/ai/api/workspace.api";
import CaseListView from "../../src-react/domains/ai/uitest/views/CaseListView";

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

function renderList(
  opts: {
    onOpenInTeam?: (centralId: string) => void;
  } = {},
) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <CaseListView onOpenInTeam={opts.onOpenInTeam} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(WorkspaceApi.list)
    .mockReset()
    .mockResolvedValue([{ id: 7, name: "默认空间" } as WorkspaceRecord]);
  vi.mocked(ServerApi.listConnections)
    .mockReset()
    .mockResolvedValue({ activeConnId: "c1", connections: [conn()] });
  vi.mocked(UitestApi.caseList)
    .mockReset()
    .mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", baseUrl: "https://a.test" }),
    ]);
  vi.mocked(UitestApi.runList).mockReset().mockResolvedValue([]);
  vi.mocked(UitestApi.runCase).mockReset();
  vi.mocked(UitestApi.caseUpdate).mockReset();
  vi.mocked(UitestApi.caseDelete).mockReset();
  vi.mocked(UitestApi.casePublishToTeam).mockReset();
  vi.mocked(UitestApi.caseSyncFromTeam).mockReset();
  vi.mocked(UitestApi.credentialList).mockReset().mockResolvedValue([]);
});

afterEach(cleanup);

describe("CaseListView 发布入口与拒发分流（R62/R73 UI 预检双层）", () => {
  it("未发布行发布按钮可见，且与连接能力无关（无 caseLibrary 能力本地私有库照常）", async () => {
    vi.mocked(ServerApi.listConnections).mockResolvedValue({
      activeConnId: "c1",
      connections: [
        conn({ capabilities: ["chat", "team"], state: "connected" }),
      ],
    });
    renderList();
    await screen.findByText("登录冒烟");
    expect(
      screen.getByRole("button", { name: COPY.publishButton }),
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
    fireEvent.click(screen.getByRole("button", { name: COPY.publishButton }));
    // 对话框出现：勾选默认开 + 团队名缺省本地凭据名，通道零调用
    expect(await screen.findByText(COPY.publishDialogTitle)).toBeTruthy();
    const box = await screen.findByRole("checkbox");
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
    fireEvent.click(screen.getByRole("button", { name: COPY.publishButton }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(COPY.publishBlockedLegacy),
    );
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(UitestApi.casePublishToTeam).not.toHaveBeenCalled();
  });

  it("缺 baseUrl 行拒发 → baseUrl 文案 toast，通道零调用", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({ id: 1, name: "登录冒烟", baseUrl: null }),
    ]);
    renderList();
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: COPY.publishButton }));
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
    fireEvent.click(screen.getByRole("button", { name: COPY.publishButton }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(COPY.publishNoConnection),
    );
    expect(UitestApi.casePublishToTeam).not.toHaveBeenCalled();
  });
});

describe("CaseListView 发布成功三件套（徽标 / 编辑删除入口移除 / 同步按钮）", () => {
  it("发布成功 → (caseId, connId) 通道调用 + 刷新后只读徽标与同步/打开按钮，发布与启停/删除入口消失", async () => {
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
    fireEvent.click(screen.getByRole("button", { name: COPY.publishButton }));
    await waitFor(() =>
      expect(UitestApi.casePublishToTeam).toHaveBeenCalledWith(1, "c1"),
    );
    // invalidate → refetch 到已发布行：三件套
    expect(await screen.findByText(COPY.teamReadonlyBadge)).toBeTruthy();
    expect(toast.success).toHaveBeenCalledWith(COPY.publishOk);
    expect(
      screen.queryByRole("button", { name: COPY.publishButton }),
    ).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByRole("button", { name: "删除用例" })).toBeNull();
    expect(screen.getByRole("button", { name: COPY.syncButton })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: COPY.openInTeamButton }),
    ).toBeTruthy();
    // 离线重放保留
    expect(screen.getByRole("button", { name: "运行" })).toBeTruthy();
  });

  it("已发布行初始渲染：只读徽标 + 无启停/删除/发布入口 + 同步与打开按钮在场", async () => {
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
    expect(
      screen.queryByRole("button", { name: COPY.publishButton }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: COPY.syncButton })).toBeTruthy();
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
    fireEvent.click(screen.getByRole("button", { name: COPY.publishButton }));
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
    fireEvent.click(screen.getByRole("button", { name: COPY.publishButton }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(COPY.publishNoConnection),
    );
    expect(screen.queryByText(COPY.publishDialogTitle)).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(UitestApi.casePublishToTeam).not.toHaveBeenCalled();
  });

  it("不勾携带确认 → 维持拒发 toast 且通道零调用（R62）", async () => {
    renderList();
    await screen.findByText("登录冒烟");
    await openDialog();
    fireEvent.click(screen.getByRole("checkbox"));
    expect(screen.getByRole("checkbox").getAttribute("data-state")).toBe(
      "unchecked",
    );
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
    fireEvent.click(screen.getByRole("button", { name: COPY.syncButton }));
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
    fireEvent.click(screen.getByRole("button", { name: COPY.syncButton }));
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
    fireEvent.click(screen.getByRole("button", { name: COPY.syncButton }));
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(COPY.toastDetached),
    );
    // invalidate → refetch：行恢复私有形态（发布按钮回归）
    expect(
      await screen.findByRole("button", { name: COPY.publishButton }),
    ).toBeTruthy();
  });
});

describe("CaseListView 在团队区打开", () => {
  it("已发布行点击 → onOpenInTeam(centralId) 回调", async () => {
    vi.mocked(UitestApi.caseList).mockResolvedValue([
      caseRow({
        id: 1,
        name: "登录冒烟",
        baseUrl: "https://a.test",
        centralId: "cc-9",
      }),
    ]);
    const onOpenInTeam = vi.fn();
    renderList({ onOpenInTeam });
    await screen.findByText(COPY.teamReadonlyBadge);
    fireEvent.click(
      screen.getByRole("button", { name: COPY.openInTeamButton }),
    );
    expect(onOpenInTeam).toHaveBeenCalledWith("cc-9");
  });
});
