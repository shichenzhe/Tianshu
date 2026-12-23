// @vitest-environment jsdom
/**
 * CredentialsView 凭据页（DR 批4 Task 10；路由 /module/ai/uitest/credentials，在模块壳
 * 下；规格 DR53 / DR54，裁定 B4-16 / B4-23 / B4-24）。由 credential-panel.test.tsx 改名
 * 重写（旧面板是卡片 + 行内重命名，自 DR 批4 起是七列表格 + ⋯ 菜单里的对话框）：
 * - 四态：读取中 / 出错且没有数据（「重试」重新取数）/ 空 / 就绪；
 * - 表格七列（DR53）：名称、状态（已加密 / 未加密徽标）、大小、被这些用例使用、
 *   最后使用、更新时间、⋯；顶部一行说明 +「刷新」；kind 不显示；
 * - 被这些用例使用（B4-23）：没有引用 —；一或两个直接列用例名（进详情页的链接）；
 *   超过两个先列前两个、其余折叠成「+N」，点一下展开这一行；
 * - 重命名对话框（B4-24）：预填现名；没改或为空时「保存」禁用；回车即保存；成功
 *   提示 + 列表刷新 + 关框；失败提示原因、对话框留着；关框后焦点回到「⋯」；
 * - 删除走 useConfirm：被引用拦截（提示列出用例名、列表不重查）、删除成功列表
 *   刷新、确认框关框后焦点回到「⋯」（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90）。
 * 装配照 runs-view.test：数据路由器（凭据页 + 用例详情的位置探针）、QueryClient
 * （retry: false）、UitestApi / sonner 替身、真实 i18n（zh-CN）据成品文案断言、
 * Radix 交互桩与还焦点样板见 case-table-test-utils；仓库未装 jest-dom，断言直读 DOM。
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
import { toast } from "sonner";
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
import type { UitestCredentialRow } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { formatDateTime } from "../../src-react/domains/ai/automation/lib/run-display";
import { CASE_PATH } from "../../src-react/domains/ai/uitest/lib/case-detail-route";
import { UITEST_PATH } from "../../src-react/domains/ai/uitest/lib/uitest-paths";
import {
  cancelDialogExpectFocusBack,
  deferred,
  installRadixStubs,
  removeRadixStubs,
} from "./case-table-test-utils";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: {
    credentialList: vi.fn(),
    credentialRename: vi.fn(),
    credentialDelete: vi.fn(),
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import CredentialsView from "../../src-react/domains/ai/uitest/views/CredentialsView";

// Radix Dialog / DropdownMenu 在 jsdom 的交互桩（case-table-test-utils）
beforeAll(installRadixStubs);
afterAll(removeRadixStubs);

// —— 夹具 ——

const UPDATED_AT = "2026-11-27T08:00:00.000Z";
const LAST_USED_AT = "2026-11-27T10:00:00.000Z";

function credRow(
  p: Partial<UitestCredentialRow> & Pick<UitestCredentialRow, "id" | "name">,
): UitestCredentialRow {
  return {
    kind: "storageState",
    encrypted: true,
    byteSize: 96,
    updatedAt: UPDATED_AT,
    lastUsedAt: null,
    usedBy: [],
    ...p,
  };
}

/** 缺省三条：11「主站登录态」未加密、128 字节、用过一次、被两个用例引用；12「备用
 *  登录态」已加密、64 字节、从未使用、无引用；13「共享登录态」已加密、被四个用例引用 */
const CREDENTIALS: UitestCredentialRow[] = [
  credRow({
    id: 11,
    name: "主站登录态",
    encrypted: false,
    byteSize: 128,
    lastUsedAt: LAST_USED_AT,
    usedBy: [
      { caseId: 101, name: "登录冒烟" },
      { caseId: 102, name: "下单流" },
    ],
  }),
  credRow({ id: 12, name: "备用登录态", byteSize: 64 }),
  credRow({
    id: 13,
    name: "共享登录态",
    usedBy: [
      { caseId: 103, name: "对账" },
      { caseId: 104, name: "库存预警" },
      { caseId: 105, name: "导出报表" },
      { caseId: 106, name: "表单校验" },
    ],
  }),
];

// —— 路由壳 ——

/** 用例详情页的替身：链接导航的落点靠它钉 */
function ProbeCase() {
  const { pathname } = useLocation();
  return <div data-testid="probe-case">{pathname}</div>;
}

const ROUTES = [
  { path: `${UITEST_PATH}/credentials`, element: <CredentialsView /> },
  { path: `${CASE_PATH}/:id`, element: <ProbeCase /> },
];

/** 挂页面：凭据页包在 QueryClient 与数据路由器里 */
function renderCredentials() {
  const router = createMemoryRouter(ROUTES, {
    initialEntries: [`${UITEST_PATH}/credentials`],
  });
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(UitestApi.credentialList)
    .mockReset()
    .mockResolvedValue(CREDENTIALS);
  vi.mocked(UitestApi.credentialRename)
    .mockReset()
    .mockResolvedValue(undefined);
  vi.mocked(UitestApi.credentialDelete).mockReset();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});

afterEach(cleanup);

// —— 查询助手 ——

/** 打开一行的「⋯」菜单：pointerDown 展开再补一个 click（同 case-table-test-utils 的
 *  openRowMenu，只是触发器的 testid 不同）；菜单就位与否由调用方 await */
function openCredentialMenu(id: number): void {
  const trigger = screen.getByTestId(`credential-menu-${id}`);
  fireEvent.pointerDown(trigger, { button: 0 });
  fireEvent.click(trigger);
}

/** ⋯ → 重命名：打开对话框，回预填着现名的输入框 */
async function openRename(
  id: number,
  currentName: string,
): Promise<HTMLInputElement> {
  openCredentialMenu(id);
  fireEvent.click(await screen.findByRole("menuitem", { name: "重命名" }));
  return (await screen.findByDisplayValue(currentName)) as HTMLInputElement;
}

/** 重命名对话框里的「保存」 */
function saveButton(): HTMLButtonElement {
  return within(screen.getByRole("dialog")).getByRole("button", {
    name: "保存",
  }) as HTMLButtonElement;
}

/** 某一行里各格的文字，按列序（DR53） */
function cellTexts(id: number): Array<string | null> {
  return within(screen.getByTestId(`credential-row-${id}`))
    .getAllByRole("cell")
    .map((cell) => cell.textContent);
}

describe("CredentialsView 四态", () => {
  it("读取中：credentials-loading 在、行不在；数据到了行在、加载态不在", async () => {
    const pending = deferred<UitestCredentialRow[]>();
    vi.mocked(UitestApi.credentialList).mockReturnValue(pending.promise);
    renderCredentials();
    expect(screen.getByTestId("credentials-loading")).toBeTruthy();
    expect(screen.queryByTestId("credential-row-11")).toBeNull();
    await act(async () => {
      pending.resolve(CREDENTIALS);
    });
    expect(await screen.findByTestId("credential-row-11")).toBeTruthy();
    expect(screen.queryByTestId("credentials-loading")).toBeNull();
  });

  it("出错且没有数据：「凭据加载失败」与原因，「重试」重新取数", async () => {
    vi.mocked(UitestApi.credentialList).mockRejectedValueOnce(
      new Error("库锁"),
    );
    renderCredentials();
    const error = await screen.findByTestId("credentials-error");
    expect(error.textContent).toContain("凭据加载失败");
    expect(error.textContent).toContain("库锁");
    expect(screen.queryByTestId("credential-row-11")).toBeNull();
    fireEvent.click(screen.getByTestId("credentials-retry"));
    expect(await screen.findByTestId("credentials")).toBeTruthy();
    expect(screen.queryByTestId("credentials-error")).toBeNull();
    expect(UitestApi.credentialList).toHaveBeenCalledTimes(2);
  });

  it("空态：credentials-empty「暂无凭据…」；表不在", async () => {
    vi.mocked(UitestApi.credentialList).mockResolvedValue([]);
    renderCredentials();
    const empty = await screen.findByTestId("credentials-empty");
    expect(empty.textContent).toContain("暂无凭据");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByTestId("credentials")).toBeNull();
  });

  it("卸载清理：unmount 不抛", async () => {
    const { unmount } = renderCredentials();
    await screen.findByTestId("credential-row-11");
    expect(() => unmount()).not.toThrow();
  });
});

describe("CredentialsView 表格（DR53）", () => {
  it("顶部说明、表头六列、操作列的可访问名", async () => {
    renderCredentials();
    await screen.findByTestId("credential-row-11");
    expect(screen.getByTestId("credentials").textContent).toContain(
      "凭据在对话里录制登录态时自动归集",
    );
    expect(
      screen.getAllByRole("columnheader").map((th) => th.textContent),
    ).toEqual([
      "名称",
      "状态",
      "大小",
      "被这些用例使用",
      "最后使用",
      "更新时间",
      "操作",
    ]);
    // 操作列表头是读屏文字，说的是这一列是什么（DR 批4 Task 14 / 台账 P3-70）；
    // 触发器的可访问名仍是它自己的——「更多操作」
    expect(
      screen.getByTestId("credential-menu-11").getAttribute("aria-label"),
    ).toBe("更多操作");
    expect(screen.getByRole("table")).toBeTruthy();
  });

  it("行：名称、状态、大小、两个时间；kind 不显示", async () => {
    renderCredentials();
    await screen.findByTestId("credential-row-11");
    const row11 = screen.getByTestId("credential-row-11").textContent ?? "";
    expect(row11).toContain("主站登录态");
    expect(row11).toContain("未加密");
    expect(row11).toContain("128 字节");
    expect(row11).toContain(formatDateTime(LAST_USED_AT));
    expect(row11).toContain(formatDateTime(UPDATED_AT));
    expect(row11).not.toContain("已加密");
    expect(row11).not.toContain("storageState");
    const row12 = cellTexts(12).join("|");
    expect(row12).toContain("已加密");
    expect(row12).toContain("64 字节");
    // 最后使用一格是「—」（从未用于重放）；更新时间照常
    expect(cellTexts(12)[4]).toBe("—");
    expect(cellTexts(12)[5]).toBe(formatDateTime(UPDATED_AT));
    expect(row12).not.toContain("未加密");
  });

  it("被这些用例使用：没有引用显示「—」", async () => {
    renderCredentials();
    await screen.findByTestId("credential-row-11");
    expect(cellTexts(12)[3]).toBe("—");
  });

  it("被这些用例使用：一或两个直接列名字、名字是进详情页的链接；点一下跳详情页", async () => {
    renderCredentials();
    await screen.findByTestId("credential-row-11");
    const row = screen.getByTestId("credential-row-11");
    const links = within(row).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("data-testid"))).toEqual([
      "credential-use-101",
      "credential-use-102",
    ]);
    expect(links.map((link) => link.textContent)).toEqual([
      "登录冒烟",
      "下单流",
    ]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/module/ai/uitest/case/101",
      "/module/ai/uitest/case/102",
    ]);
    // 用例名的 title 是全名
    expect(links[0]!.getAttribute("title")).toBe("登录冒烟");
    expect(within(row).queryByTestId("credential-use-more-11")).toBeNull();
    fireEvent.click(links[0]!);
    expect((await screen.findByTestId("probe-case")).textContent).toBe(
      "/module/ai/uitest/case/101",
    );
  });

  it("超过两个折叠成「+N」，点开展开（B4-23）", async () => {
    renderCredentials();
    await screen.findByTestId("credential-row-11");
    const row = screen.getByTestId("credential-row-13");
    const linkNames = () =>
      within(row)
        .getAllByRole("link")
        .map((link) => link.textContent);
    expect(linkNames()).toEqual(["对账", "库存预警"]);
    const more = within(row).getByTestId("credential-use-more-13");
    expect(more.textContent).toBe("+2");
    fireEvent.click(more);
    expect(linkNames()).toEqual(["对账", "库存预警", "导出报表", "表单校验"]);
    expect(within(row).queryByTestId("credential-use-more-13")).toBeNull();
    // 展开是行内状态：别的行不受影响（13 号四个链接时，11 号照旧两个）
    expect(
      within(screen.getByTestId("credential-row-11")).getAllByRole("link"),
    ).toHaveLength(2);
  });

  it("「+N」的可访问名里原样带着可见的「+2」（WCAG 2.5.3：语音控制用户照屏幕念「+2」要点得中；修复波尾声 T2）、再说还剩几个；展开后焦点落到新露出的第一个用例链接（按钮自己卸载，键盘用户不掉到 body）", async () => {
    renderCredentials();
    await screen.findByTestId("credential-row-11");
    const more = screen.getByRole("button", { name: "+2：再显示 2 个用例" });
    // 可见文字与名字的前缀逐字相同（名字不是把「+2」整个换掉）
    const visible = more.textContent ?? "";
    expect(visible).toBe("+2");
    expect(more.getAttribute("aria-label")?.startsWith(visible)).toBe(true);
    more.focus();
    expect(document.activeElement).toBe(more);
    // 回车在原生按钮上就是一次 click
    fireEvent.click(more);
    expect(screen.queryByTestId("credential-use-more-13")).toBeNull();
    expect(
      within(screen.getByTestId("credential-row-13")).getAllByRole("link"),
    ).toHaveLength(4);
    expect(document.activeElement).toBe(
      screen.getByTestId("credential-use-105"),
    );
  });
});

describe("CredentialsView 重命名（B4-24）", () => {
  it("⋯ → 重命名：对话框预填现名；保存落 IPC 后列表刷新、对话框关", async () => {
    renderCredentials();
    await screen.findByTestId("credential-row-11");
    openCredentialMenu(11);
    const item = await screen.findByRole("menuitem", { name: "重命名" });
    // 菜单项的 testid 带凭据 id（点下去菜单就卸载了，先验再点）
    expect(item.getAttribute("data-testid")).toBe("credential-rename-11");
    fireEvent.click(item);
    const input = await screen.findByDisplayValue("主站登录态");
    expect(screen.getByRole("dialog").textContent).toContain("凭据名称");
    fireEvent.change(input, { target: { value: "商城登录态" } });
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(UitestApi.credentialRename).toHaveBeenCalledWith(11, "商城登录态"),
    );
    // 重命名成功 → 列表失效重查
    await waitFor(() =>
      expect(UitestApi.credentialList).toHaveBeenCalledTimes(2),
    );
    expect(toast.success).toHaveBeenCalledWith("凭据已重命名");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("名字没改或为空时「保存」禁用；改成别的名字后可用", async () => {
    renderCredentials();
    await screen.findByTestId("credential-row-11");
    const input = await openRename(11, "主站登录态");
    expect(saveButton().disabled).toBe(true);
    fireEvent.change(input, { target: { value: "   " } });
    expect(saveButton().disabled).toBe(true);
    fireEvent.change(input, { target: { value: "主站登录态 " } });
    expect(saveButton().disabled).toBe(true);
    fireEvent.change(input, { target: { value: "商城登录态" } });
    expect(saveButton().disabled).toBe(false);
    expect(UitestApi.credentialRename).not.toHaveBeenCalled();
  });

  it("回车即保存", async () => {
    renderCredentials();
    await screen.findByTestId("credential-row-11");
    const input = await openRename(11, "主站登录态");
    fireEvent.change(input, { target: { value: "商城登录态" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(UitestApi.credentialRename).toHaveBeenCalledWith(11, "商城登录态"),
    );
  });

  it("保存失败：提示原因、对话框留着", async () => {
    vi.mocked(UitestApi.credentialRename).mockRejectedValue(
      new Error("名字重复"),
    );
    renderCredentials();
    await screen.findByTestId("credential-row-11");
    const input = await openRename(11, "主站登录态");
    fireEvent.change(input, { target: { value: "商城登录态" } });
    fireEvent.click(saveButton());
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(String(vi.mocked(toast.error).mock.calls[0]?.[0])).toContain(
      "操作失败：名字重复",
    );
    expect(screen.getByDisplayValue("商城登录态")).toBeTruthy();
    expect(screen.getByRole("dialog")).toBeTruthy();
    // 失败不关框、不失效列表
    expect(UitestApi.credentialList).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("关框后焦点回到这一行的「⋯」（经菜单打开的对话框把触发器传回去——菜单项选中那一刻聚焦的是即将卸载的菜单项）", async () => {
    renderCredentials();
    await screen.findByTestId("credential-row-11");
    // 菜单开着时 Radix 给菜单外的一切加 aria-hidden——先拿到触发器再开菜单
    const trigger = screen.getByTestId("credential-menu-11");
    openCredentialMenu(11);
    fireEvent.click(await screen.findByRole("menuitem", { name: "重命名" }));
    await cancelDialogExpectFocusBack(trigger);
    expect(UitestApi.credentialRename).not.toHaveBeenCalled();
  });
});

describe("CredentialsView 删除（DR53：照现状拦下）", () => {
  it("被引用拦截：提示是谁在用，列表不刷新", async () => {
    vi.mocked(UitestApi.credentialDelete).mockResolvedValue({
      ok: false,
      caseNames: ["登录冒烟", "下单流"],
    });
    renderCredentials();
    await screen.findByTestId("credential-row-11");
    openCredentialMenu(13);
    // 菜单两项：重命名、删除（各自的 testid 带凭据 id）
    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["重命名", "删除"]);
    expect(within(menu).getByTestId("credential-rename-13")).toBeTruthy();
    fireEvent.click(within(menu).getByTestId("credential-delete-13"));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("删除凭据");
    expect(dialog.textContent).toContain("共享登录态");
    fireEvent.click(within(dialog).getByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(UitestApi.credentialDelete).toHaveBeenCalledWith(13),
    );
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    const message = String(vi.mocked(toast.error).mock.calls[0]?.[0]);
    expect(message).toContain("登录冒烟");
    expect(message).toContain("下单流");
    // 拦截不删行：列表不失效重查
    await act(async () => {});
    expect(UitestApi.credentialList).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("删除成功：列表刷新", async () => {
    vi.mocked(UitestApi.credentialDelete).mockResolvedValue({ ok: true });
    renderCredentials();
    await screen.findByTestId("credential-row-11");
    openCredentialMenu(13);
    fireEvent.click(await screen.findByRole("menuitem", { name: "删除" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(UitestApi.credentialDelete).toHaveBeenCalledWith(13),
    );
    await waitFor(() =>
      expect(UitestApi.credentialList).toHaveBeenCalledTimes(2),
    );
    expect(toast.success).toHaveBeenCalledWith("凭据已删除");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("确认框关框后焦点回到这一行的「⋯」；没有调删除", async () => {
    renderCredentials();
    await screen.findByTestId("credential-row-11");
    const trigger = screen.getByTestId("credential-menu-11");
    openCredentialMenu(11);
    fireEvent.click(await screen.findByRole("menuitem", { name: "删除" }));
    await cancelDialogExpectFocusBack(trigger, "alertdialog");
    expect(UitestApi.credentialDelete).not.toHaveBeenCalled();
  });
});
