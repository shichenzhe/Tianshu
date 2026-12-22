// @vitest-environment jsdom
/**
 * CredentialPanel 凭据面板回归（三期 Task 5，R35/R36）：
 * - 列表渲染：名/kind/更新时间/lastUsedAt/引用用例数/字节数（不回显内容，
 *   只显字节数）；
 * - 「未加密」徽标（R36）：encrypted=false 显徽标、true 不显；
 * - 重命名落 IPC：行内编辑 → credentialRename(id, 新名) → 列表失效刷新；
 * - 删除被引拦截（R35）：credentialDelete 返回 {ok:false, caseNames} →
 *   toast 提示引用用例名（列表不刷新）；{ok:true} → 列表失效刷新；
 * - 空态文案；卸载清理（无残留订阅，卸载不抛错）。
 * api mock：UitestApi（credentialList/Rename/Delete 按通道分流）；sonner
 * 桩（toast 内容断言走 mock 调用参）；真实 i18n（zh-CN）据文案断言。
 * 原附的「RunDetail error 步渲染映射」一条随组件退役迁走：error 步骤行的
 * 色点 / 文案 / detail 由 step-list-pane.test.tsx 钉（DR 批2 Task 9）。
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
import type { UitestCredentialRow } from "../../src-react/domains/ai/uitest/api/uitest.api";

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: toastMock }));

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: {
    credentialList: vi.fn(),
    credentialRename: vi.fn(),
    credentialDelete: vi.fn(),
  },
}));

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import CredentialPanel from "../../src-react/domains/ai/uitest/components/CredentialPanel";

function credRow(
  p: Partial<UitestCredentialRow> & Pick<UitestCredentialRow, "id" | "name">,
): UitestCredentialRow {
  return {
    kind: "storageState",
    encrypted: true,
    byteSize: 96,
    updatedAt: "2026-11-27T08:00:00.000Z",
    lastUsedAt: null,
    refCount: 0,
    usedBy: [],
    ...p,
  };
}

const CREDENTIALS: UitestCredentialRow[] = [
  credRow({
    id: 11,
    name: "主站登录态",
    encrypted: false,
    byteSize: 128,
    refCount: 2,
    lastUsedAt: "2026-11-27T10:00:00.000Z",
  }),
  credRow({ id: 12, name: "备用登录态", byteSize: 64 }),
];

function renderPanel() {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter>
        <CredentialPanel />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  toastMock.success.mockClear();
  toastMock.error.mockClear();
  vi.mocked(UitestApi.credentialList)
    .mockReset()
    .mockResolvedValue(CREDENTIALS);
  vi.mocked(UitestApi.credentialRename)
    .mockReset()
    .mockResolvedValue(undefined);
  vi.mocked(UitestApi.credentialDelete).mockReset();
});

afterEach(cleanup);

describe("CredentialPanel 列表渲染（R35/R36）", () => {
  it("列表渲染：名 / kind / 字节数 / 引用数（不回显内容）", async () => {
    renderPanel();
    expect(await screen.findByText("主站登录态")).toBeTruthy();
    expect(screen.getByText("备用登录态")).toBeTruthy();
    // kind 与字节数（只显字节数，不回显内容）
    expect(screen.getAllByText("storageState").length).toBe(2);
    expect(screen.getByText("128 字节")).toBeTruthy();
    expect(screen.getByText("64 字节")).toBeTruthy();
    // 引用用例数
    expect(screen.getByText("2 个用例引用")).toBeTruthy();
    expect(screen.getByText("0 个用例引用")).toBeTruthy();
  });

  it("未加密徽标（R36）：encrypted=false 显徽标，true 不显", async () => {
    renderPanel();
    await screen.findByText("主站登录态");
    expect(screen.getByText("未加密")).toBeTruthy();
  });

  it("空态文案", async () => {
    vi.mocked(UitestApi.credentialList).mockResolvedValue([]);
    renderPanel();
    expect(await screen.findByText(/暂无凭据/)).toBeTruthy();
  });

  it("卸载清理：unmount 不抛错（面板无全局订阅）", async () => {
    const { unmount } = render(
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <MemoryRouter>
          <CredentialPanel />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText("主站登录态");
    expect(() => unmount()).not.toThrow();
  });
});

describe("CredentialPanel 重命名（R35）", () => {
  it("行内重命名落 IPC：credentialRename(id, 新名) 后列表刷新", async () => {
    renderPanel();
    await screen.findByText("主站登录态");
    fireEvent.click(screen.getAllByRole("button", { name: "重命名" })[0]);
    // 行内出现编辑输入框（预填当前名）
    const input = await screen.findByDisplayValue("主站登录态");
    fireEvent.change(input, { target: { value: "商城登录态" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.credentialRename)).toHaveBeenCalledWith(
        11,
        "商城登录态",
      ),
    );
    // 重命名成功 → 列表失效重查
    await waitFor(() =>
      expect(vi.mocked(UitestApi.credentialList)).toHaveBeenCalledTimes(2),
    );
    expect(toastMock.success).toHaveBeenCalled();
  });
});

describe("CredentialPanel 删除（R35 引用拦截）", () => {
  it("被引用拦截：{ok:false, caseNames} → toast 提示引用用例名（列表不刷新）", async () => {
    vi.mocked(UitestApi.credentialDelete).mockResolvedValue({
      ok: false,
      caseNames: ["登录冒烟", "下单流"],
    });
    renderPanel();
    await screen.findByText("主站登录态");
    fireEvent.click(screen.getAllByRole("button", { name: "删除" })[0]);
    fireEvent.click(await screen.findByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.credentialDelete)).toHaveBeenCalledWith(11),
    );
    await waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    const message = String(toastMock.error.mock.calls[0][0]);
    expect(message).toContain("登录冒烟");
    expect(message).toContain("下单流");
    // 拦截不删行：列表不失效重查
    expect(vi.mocked(UitestApi.credentialList)).toHaveBeenCalledTimes(1);
  });

  it("删除成功：{ok:true} → 列表失效刷新", async () => {
    vi.mocked(UitestApi.credentialDelete).mockResolvedValue({ ok: true });
    renderPanel();
    await screen.findByText("主站登录态");
    fireEvent.click(screen.getAllByRole("button", { name: "删除" })[0]);
    fireEvent.click(await screen.findByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(vi.mocked(UitestApi.credentialList)).toHaveBeenCalledTimes(2),
    );
    expect(toastMock.success).toHaveBeenCalled();
  });
});
