// @vitest-environment jsdom
/**
 * TeamVaultPanel 团队凭据管理区回归（uitest 四期四线 T4，spec 2026-11-29
 * §4）：面板载体为 TeamLibraryPanel（registered 相位内嵌「凭据」区）——
 * - 门控：所选连接运行时 capability 含 teamVault 才渲染凭据区（无键隐藏
 *   零报错——VaultApi 零调用，团队用例面照旧；团队 tab 五态缺失同样隐藏）
 * - 列表行：名/当前版本 v N/版本数（=版号，versions 为保留上限 5 截断
 *   链——评审 I1）/大小/创建者/最近修改人/陈旧徽标
 *   （stale 服务端 14 天判定）/软删行灰显+「恢复」（restore 调用形状
 *   connId 末位）+ 无改名/删除/回滚入口（T1 评审携带③）
 * - 上传对话框三件：本地凭据下拉（credentialList——切行重置缺省名）/
 *   团队名缺省本地凭据名/同名已存在提示「将更新既有团队凭据（v N→N+1）」
 *   （Review Focus 3 名字即身份追版语义）；确认走
 *   UitestApi.vaultUploadFromLocal {localCredentialId, name, connId}
 * - 版本历史：行点开列表（版本/修改人/时间/大小）+ 回滚调用形状
 *   ({id, targetVersion}, connId)，当前版无回滚入口（评审 M2）；改名/软删
 *   调用形状
 * mock：ServerApi.listConnections / TeamApi.teamInfo / CaseLibraryApi.list /
 * VaultApi / UitestApi（pull/credentials/vaultUpload）/ WorkspaceApi.list /
 * sonner——真实 i18n（zh-CN）据文案断言（team-library-panel.test 先例）。
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
  type CentralCaseSummary,
} from "../../src-react/domains/ai/uitest/api/case-library.api";
import VaultApi, {
  type VaultSummary,
} from "../../src-react/domains/ai/uitest/api/vault.api";
import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import {
  WorkspaceApi,
  type WorkspaceRecord,
} from "../../src-react/domains/ai/api/workspace.api";
import { toast } from "sonner";
import TeamLibraryPanel from "../../src-react/domains/ai/uitest/components/TeamLibraryPanel";

// Radix Select/Dialog 交互桩（team-library-panel.test 先例）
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
      default: { ...actual.default, list: vi.fn() },
    };
  },
);

vi.mock("../../src-react/domains/ai/uitest/api/vault.api", () => ({
  default: {
    list: vi.fn(),
    rollback: vi.fn(),
    restore: vi.fn(),
    delete: vi.fn(),
    rename: vi.fn(),
  },
}));

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: {
    casePullFromTeam: vi.fn(),
    credentialList: vi.fn(),
    vaultUploadFromLocal: vi.fn(),
  },
}));

vi.mock("../../src-react/domains/ai/api/workspace.api", () => ({
  WorkspaceApi: { list: vi.fn() },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

// —— 文案锚（真实 zh-CN 资源；实现侧 i18n key 与此一一对应） ——
const COPY = {
  vaultTitle: "团队凭据",
  vaultUploadButton: "上传凭据",
  uploadTitle: "上传凭据到团队",
  uploadNameLabel: "团队凭据名",
  uploadConfirm: "上传",
  nameHint: "将更新既有团队凭据（v3→v4）",
  uploadOk: "已上传到团队凭据（v1）",
  staleBadge: "已陈旧",
  deletedBadge: "已删除",
  restoreButton: "恢复",
  restoreOk: "凭据已恢复",
  // 版本数=当前版号（3），非 versions.length（2）——评审 I1 截断链语义
  versionCount: "3 个版本",
  createdBy: "创建者 张三",
  modifiedBy: "修改人 李四",
  size: "128 字节",
  rollbackButton: "回滚到此版本",
  renameButton: "重命名",
  renameTitle: "重命名团队凭据",
  renameOk: "团队凭据已重命名",
  deleteButton: "删除",
  deleteTitle: "删除团队凭据",
  deleteOk: "团队凭据已删除",
  noCapability: "当前主机未提供中心用例库能力，请升级对端无头端",
};

function conn(over: Partial<ConnectionView> = {}): ConnectionView {
  return {
    id: "c1",
    name: "团队无头端",
    mode: "direct",
    baseUrl: "http://127.0.0.1:3000",
    state: "connected",
    capabilities: ["chat", "team", "caseLibrary", "teamVault"],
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
    version: 1,
    createdBy: "张三",
    lastModifiedBy: "张三",
    lastModifiedAt: "2026-11-28T00:00:00.000Z",
    editing: null,
    ...p,
  };
}

function vaultRow(
  p: Partial<VaultSummary> & Pick<VaultSummary, "id" | "name">,
): VaultSummary {
  return {
    version: 3,
    createdBy: "张三",
    lastModifiedBy: "李四",
    lastModifiedAt: "2026-11-28T00:00:00.000Z",
    lastRefreshedAt: "2026-11-28T00:00:00.000Z",
    deletedAt: null,
    stale: false,
    byteSize: 128,
    versions: [
      {
        version: 2,
        modifiedBy: "李四",
        modifiedAt: "2026-11-27T00:00:00.000Z",
        byteSize: 120,
      },
      {
        version: 1,
        modifiedBy: "张三",
        modifiedAt: "2026-11-26T00:00:00.000Z",
        byteSize: 100,
      },
    ],
    ...p,
  };
}

function localCredential(id: number, name: string) {
  return {
    id,
    name,
    kind: "storageState",
    encrypted: true,
    byteSize: 16,
    updatedAt: "2026-11-27T00:00:00.000Z",
    lastUsedAt: null,
    refCount: 0,
    usedBy: [],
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

const DEFAULT_VAULT_ROW = vaultRow({ id: "va-1", name: "登录凭据" });

beforeEach(() => {
  vi.mocked(ServerApi.listConnections)
    .mockReset()
    .mockResolvedValue({
      activeConnId: "c1",
      connections: [conn()],
    });
  vi.mocked(TeamApi.teamInfo)
    .mockReset()
    .mockResolvedValue({ claimed: true, role: "member" });
  vi.mocked(WorkspaceApi.list)
    .mockReset()
    .mockResolvedValue([{ id: 7, name: "默认空间" } as WorkspaceRecord]);
  vi.mocked(UitestApi.casePullFromTeam).mockReset().mockResolvedValue({
    caseId: 9,
    created: true,
  });
  vi.mocked(UitestApi.credentialList)
    .mockReset()
    .mockResolvedValue([localCredential(5, "本地凭据A")]);
  vi.mocked(UitestApi.vaultUploadFromLocal)
    .mockReset()
    .mockResolvedValue({ id: "va-9", version: 1, restored: false });
  vi.mocked(CaseLibraryApi.list)
    .mockReset()
    .mockResolvedValue([centralCase({ id: "cc-1", name: "登录冒烟" })]);
  vi.mocked(VaultApi.list).mockReset().mockResolvedValue([DEFAULT_VAULT_ROW]);
  vi.mocked(VaultApi.rollback).mockReset().mockResolvedValue({ version: 4 });
  vi.mocked(VaultApi.restore).mockReset().mockResolvedValue();
  vi.mocked(VaultApi.delete).mockReset().mockResolvedValue();
  vi.mocked(VaultApi.rename).mockReset().mockResolvedValue();
});

afterEach(() => {
  cleanup();
});

describe("TeamVaultPanel 门控（teamVault 能力键）", () => {
  it("无 teamVault 能力 → 凭据区隐藏零报错（VaultApi 零调用，团队用例面照旧）", async () => {
    vi.mocked(ServerApi.listConnections).mockResolvedValue({
      activeConnId: "c1",
      connections: [conn({ capabilities: ["chat", "team", "caseLibrary"] })],
    });
    renderPanel();
    expect(await screen.findByText("登录冒烟")).toBeTruthy();
    expect(screen.queryByText(COPY.vaultTitle)).toBeNull();
    expect(VaultApi.list).not.toHaveBeenCalled();
  });

  it("teamVault 能力 → 凭据区渲染（VaultApi.list 以所选 connId 调用）", async () => {
    renderPanel();
    expect(await screen.findByText(COPY.vaultTitle)).toBeTruthy();
    expect(VaultApi.list).toHaveBeenCalledWith("c1");
    // 团队用例面照旧
    expect(await screen.findByText("登录冒烟")).toBeTruthy();
  });

  it("无 caseLibrary 能力（团队 tab 五态拦截）→ 凭据区同样隐藏", async () => {
    vi.mocked(ServerApi.listConnections).mockResolvedValue({
      activeConnId: "c1",
      connections: [conn({ capabilities: ["chat", "team", "teamVault"] })],
    });
    renderPanel();
    expect(await screen.findByText(COPY.noCapability)).toBeTruthy();
    expect(screen.queryByText(COPY.vaultTitle)).toBeNull();
    expect(VaultApi.list).not.toHaveBeenCalled();
  });
});

describe("TeamVaultPanel 列表行", () => {
  it("行渲染：名/当前版本/版本数/大小/创建者/最近修改人/陈旧徽标", async () => {
    vi.mocked(VaultApi.list).mockResolvedValue([
      vaultRow({ id: "va-1", name: "登录凭据", stale: true }),
    ]);
    renderPanel();
    expect(await screen.findByText("登录凭据")).toBeTruthy();
    expect(screen.getByText("v3")).toBeTruthy();
    expect(screen.getByText(COPY.versionCount)).toBeTruthy();
    expect(screen.getByText(COPY.size)).toBeTruthy();
    expect(screen.getByText(COPY.createdBy)).toBeTruthy();
    expect(screen.getByText(COPY.modifiedBy)).toBeTruthy();
    expect(screen.getByTestId("team-vault-stale-badge")).toBeTruthy();
  });

  it("软删行灰显+「恢复」按钮（restore connId 末位）+ 无改名/删除入口", async () => {
    vi.mocked(VaultApi.list).mockResolvedValue([
      DEFAULT_VAULT_ROW,
      vaultRow({
        id: "vd-1",
        name: "旧凭据",
        deletedAt: "2026-11-28T00:00:00.000Z",
        stale: true,
      }),
    ]);
    renderPanel();
    const row = await screen.findByTestId("team-vault-row-vd-1");
    // 灰显
    expect(row.className).toContain("opacity-60");
    expect(screen.getByText(COPY.deletedBadge)).toBeTruthy();
    // 恢复按钮 + 调用形状
    fireEvent.click(
      within(row).getByRole("button", { name: COPY.restoreButton }),
    );
    await waitFor(() =>
      expect(VaultApi.restore).toHaveBeenCalledWith("vd-1", "c1"),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.restoreOk),
    );
    // 软删行无改名/删除入口（恢复为唯一出口）
    expect(
      within(row).queryByRole("button", { name: COPY.renameButton }),
    ).toBeNull();
    expect(
      within(row).queryByRole("button", { name: COPY.deleteButton }),
    ).toBeNull();
  });
});

describe("TeamVaultPanel 上传对话框（Review Focus 3）", () => {
  it("本地凭据下拉缺省名：打开即缺省选中首个本地凭据，团队名缺省本地名", async () => {
    vi.mocked(UitestApi.credentialList).mockResolvedValue([
      localCredential(5, "本地凭据A"),
      localCredential(6, "本地凭据B"),
    ]);
    renderPanel();
    fireEvent.click(
      await screen.findByRole("button", { name: COPY.vaultUploadButton }),
    );
    expect(await screen.findByText(COPY.uploadTitle)).toBeTruthy();
    expect(screen.getByDisplayValue("本地凭据A")).toBeTruthy();
    // 下拉切行 → 团队名跟随重置为该行缺省名
    await selectOption(
      screen.getByRole("combobox", { name: "本地凭据" }),
      "本地凭据B",
    );
    await waitFor(() =>
      expect(screen.getByDisplayValue("本地凭据B")).toBeTruthy(),
    );
  });

  it("同名已存在 → 「将更新既有团队凭据（v N→N+1）」提示；确认调用形状 {localCredentialId, name, connId}", async () => {
    renderPanel();
    fireEvent.click(
      await screen.findByRole("button", { name: COPY.vaultUploadButton }),
    );
    await screen.findByText(COPY.uploadTitle);
    // 缺省名不撞名 → 无提示
    expect(screen.queryByText(COPY.nameHint)).toBeNull();
    // 改为既有团队凭据名 → 同名提示（v3→v4）
    fireEvent.change(screen.getByDisplayValue("本地凭据A"), {
      target: { value: "登录凭据" },
    });
    expect(await screen.findByText(COPY.nameHint)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: COPY.uploadConfirm }));
    await waitFor(() =>
      expect(UitestApi.vaultUploadFromLocal).toHaveBeenCalledWith({
        localCredentialId: 5,
        name: "登录凭据",
        connId: "c1",
      }),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.uploadOk),
    );
  });
});

describe("TeamVaultPanel 版本历史与回滚", () => {
  it("活跃行点开版本历史（版本/修改人/大小）+ 回滚调用形状 ({id, targetVersion}, connId)；当前版无回滚入口（评审 M2）", async () => {
    // 服务端版本链保留上限 5 的截断链：7 版只留 v7..v3（当前版 v7 在列）
    vi.mocked(VaultApi.list).mockResolvedValue([
      vaultRow({
        id: "va-1",
        name: "登录凭据",
        version: 7,
        lastModifiedAt: "2026-11-28T00:00:00.000Z",
        versions: [
          {
            version: 7,
            modifiedBy: "李四",
            modifiedAt: "2026-11-28T00:00:00.000Z",
            byteSize: 128,
          },
          {
            version: 6,
            modifiedBy: "李四",
            modifiedAt: "2026-11-27T00:00:00.000Z",
            byteSize: 120,
          },
          {
            version: 5,
            modifiedBy: "张三",
            modifiedAt: "2026-11-26T00:00:00.000Z",
            byteSize: 110,
          },
          {
            version: 4,
            modifiedBy: "张三",
            modifiedAt: "2026-11-25T00:00:00.000Z",
            byteSize: 105,
          },
          {
            version: 3,
            modifiedBy: "张三",
            modifiedAt: "2026-11-24T00:00:00.000Z",
            byteSize: 100,
          },
        ],
      }),
    ]);
    vi.mocked(VaultApi.rollback).mockResolvedValue({ version: 8 });
    renderPanel();
    const row = await screen.findByTestId("team-vault-row-va-1");
    // 评审 I1：版本数=版号 7（截断链 length=5 会少计为「5 个版本」）
    expect(screen.getByText("7 个版本")).toBeTruthy();
    fireEvent.click(row);
    const history = await screen.findByTestId("team-vault-history-va-1");
    expect(within(history).getByText("v7")).toBeTruthy();
    expect(within(history).getByText("v3")).toBeTruthy();
    expect(
      within(screen.getByTestId("team-vault-version-row-7")).getByText(
        "修改人 李四",
      ),
    ).toBeTruthy();
    expect(within(history).getByText("100 字节")).toBeTruthy();
    // 当前版 v7 行无回滚按钮（评审 M2——回滚到当前版无意义）
    expect(
      within(screen.getByTestId("team-vault-version-row-7")).queryByRole(
        "button",
        { name: COPY.rollbackButton },
      ),
    ).toBeNull();
    fireEvent.click(
      within(screen.getByTestId("team-vault-version-row-3")).getByRole(
        "button",
        { name: COPY.rollbackButton },
      ),
    );
    await waitFor(() =>
      expect(VaultApi.rollback).toHaveBeenCalledWith(
        { id: "va-1", targetVersion: 3 },
        "c1",
      ),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("已回滚到 v8"),
    );
  });

  it("软删行不设回滚入口（点行不开版本历史）", async () => {
    vi.mocked(VaultApi.list).mockResolvedValue([
      vaultRow({
        id: "vd-1",
        name: "旧凭据",
        deletedAt: "2026-11-28T00:00:00.000Z",
      }),
    ]);
    renderPanel();
    const row = await screen.findByTestId("team-vault-row-vd-1");
    fireEvent.click(row);
    expect(screen.queryByTestId("team-vault-history-vd-1")).toBeNull();
    expect(
      screen.queryByRole("button", { name: COPY.rollbackButton }),
    ).toBeNull();
  });
});

describe("TeamVaultPanel 改名与软删", () => {
  it("改名：弹层预填当前名，保存调用形状 ({id, name}, connId)", async () => {
    renderPanel();
    const row = await screen.findByTestId("team-vault-row-va-1");
    fireEvent.click(
      within(row).getByRole("button", { name: COPY.renameButton }),
    );
    await screen.findByText(COPY.renameTitle);
    const input = screen.getByDisplayValue("登录凭据");
    fireEvent.change(input, { target: { value: "新凭据名" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(VaultApi.rename).toHaveBeenCalledWith(
        { id: "va-1", name: "新凭据名" },
        "c1",
      ),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.renameOk),
    );
  });

  it("软删：确认弹层 → delete 调用形状 (id, connId)", async () => {
    renderPanel();
    const row = await screen.findByTestId("team-vault-row-va-1");
    fireEvent.click(
      within(row).getByRole("button", { name: COPY.deleteButton }),
    );
    await screen.findByText(COPY.deleteTitle);
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(VaultApi.delete).toHaveBeenCalledWith("va-1", "c1"),
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(COPY.deleteOk),
    );
  });
});
