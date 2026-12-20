// @vitest-environment jsdom
/**
 * 设置 → Hook 页组件测试（HK 批，spec §5.10）：待审阅项与解析错误渲染、批准带
 * 工作空间 id 并重载、远程主机态三态：缺能力 / 有能力同面 / 成员 403。API 整
 * 模块 mock；i18n 以 key 代文案（带插值时附参数，供断言）。修复轮 1 追加：过
 * 期响应守卫 / 首载前开关不渲染 / 批准在途禁用（审阅 Mi-2 / Mi-3 / Mi-4）与
 * 审阅条目主次（R66）。
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hostState = vi.hoisted(() => ({ kind: "local", hooksCap: true }));
vi.mock("@/domains/ai/host-routing/host.store", () => ({
  useHostStore: (
    selector: (state: {
      activeHost: { kind: string };
      caps: { hooks: boolean };
    }) => unknown,
  ) =>
    selector({
      activeHost: { kind: hostState.kind },
      caps: { hooks: hostState.hooksCap },
    }),
}));
const hooksApi = vi.hoisted(() => ({
  list: vi.fn(),
  approve: vi.fn(async () => undefined),
  reject: vi.fn(async () => undefined),
  recentRuns: vi.fn(async () => []),
  openConfig: vi.fn(async () => "/p"),
  isHooksForbidden: (e: unknown) =>
    (e as { code?: unknown } | null)?.code === "4030",
}));
vi.mock("@/domains/ai/hooks/api/hooks.api", () => ({
  HooksApi: hooksApi,
  isHooksForbidden: hooksApi.isHooksForbidden,
}));
const workspaceApi = vi.hoisted(() => ({
  list: vi.fn(async () => [
    {
      id: 3,
      name: "项目甲",
      directoryPath: "/w",
      createdAt: "",
      updatedAt: "",
    },
  ]),
}));
vi.mock("@/domains/ai/api/workspace.api", () => ({ default: workspaceApi }));
const settingsApi = vi.hoisted(() => ({ set: vi.fn(async () => undefined) }));
vi.mock("@/domains/app-settings/api/settings.api", () => ({
  SettingsApi: settingsApi,
}));
const toastMock = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));
vi.mock("@/i18n", () => ({ default: { t: (key: string) => key } }));
vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, options?: Record<string, unknown>) =>
        options ? `${key}:${JSON.stringify(options)}` : key,
    }),
  };
});

import HooksGroup from "@/domains/ai/hooks/components/HooksGroup";
import type {
  HookListItem,
  HooksListView,
} from "@/domains/ai/hooks/api/hooks.api";

const pending: HookListItem = {
  fingerprint: "fp1",
  event: "Stop",
  matcher: null,
  type: "command",
  target: "/w/notify.sh",
  rawTarget: "notify.sh",
  headers: null,
  description: null,
  scope: "user",
  configPath: "/u/settings.json",
  cwd: "/w",
  async: false,
  timeoutSec: 60,
  approval: "pending",
  previous: null,
};
const pendingHttp: HookListItem = {
  ...pending,
  fingerprint: "fp2",
  event: "PostToolUse",
  type: "http",
  target: "https://example.internal/hook",
  rawTarget: "https://example.internal/hook",
  headers: { Authorization: "Bearer ${HOOK_TOKEN}" },
};
const view: HooksListView = {
  enabled: true,
  files: [
    {
      scope: "user",
      path: "/u/settings.json",
      state: "error",
      hooks: [],
      errors: [{ path: "hooks.Stop", code: "unknownEvent", detail: "Nope" }],
      warnings: [],
    },
  ],
  hooks: [pending, pendingHttp],
  pendingCount: 2,
};

describe("HooksGroup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // 清掉上一例排队的一次性拒绝（mockRejectedValueOnce 不随 clearAllMocks
    // 出队——会泄漏进下一例的前几次调用）
    hooksApi.list.mockReset();
    hostState.kind = "local";
    hostState.hooksCap = true;
    hooksApi.list.mockResolvedValue(view);
  });

  // vitest 未开 globals，RTL 自动清理不生效，显式清理（settings-dialog 同款；
  // 多用例叠挂会把前一例的开关 / 列表带进本例的 query 断言）
  afterEach(() => {
    cleanup();
  });

  it("渲染待审阅项与解析错误；批准带工作空间 id 并重载", async () => {
    render(<HooksGroup />);
    // 两个待审阅 fixture → 多元素，findAllByText（getBy/findBy 遇多匹配抛错）
    expect(
      (await screen.findAllByText("settings:hooks.status.pending")).length,
    ).toBe(2);
    expect(
      screen.getByText(/settings:hooks\.errors\.unknownEvent/),
    ).toBeTruthy();
    // http hook 的请求头逐行可见（裁定 R31）
    expect(
      screen.getByText("Authorization: Bearer ${HOOK_TOKEN}"),
    ).toBeTruthy();
    fireEvent.click(screen.getAllByText("settings:hooks.approve")[0]);
    await waitFor(() =>
      expect(hooksApi.approve).toHaveBeenCalledWith("fp1", 3),
    );
    // 未选工作空间一次 + 选中后一次 + 批准后重载一次
    expect(hooksApi.list).toHaveBeenCalledTimes(3);
  });

  it("远程主机缺 hooks 能力（旧端）：提示不支持，不发请求", () => {
    hostState.kind = "remote";
    hostState.hooksCap = false;
    render(<HooksGroup />);
    expect(screen.getByText("settings:hooks.remoteUnsupported")).toBeTruthy();
    expect(hooksApi.list).not.toHaveBeenCalled();
  });

  it("远程主机：同一列表与审阅面——无总开关、无「打开配置」入口；批准带工作空间 id", async () => {
    hostState.kind = "remote";
    render(<HooksGroup />);
    expect(
      (await screen.findAllByText("settings:hooks.status.pending")).length,
    ).toBe(2);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByText("settings:hooks.openUser")).toBeNull();
    expect(screen.queryByText("settings:hooks.openWorkspace")).toBeNull();
    expect(screen.queryByText("settings:hooks.openWorkspaceLocal")).toBeNull();
    expect(hooksApi.openConfig).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByText("settings:hooks.approve")[0]);
    await waitFor(() =>
      expect(hooksApi.approve).toHaveBeenCalledWith("fp1", 3),
    );
  });

  it("远程主机成员账号（403）：整页提示仅 owner 可审阅，不弹错误 toast", async () => {
    hostState.kind = "remote";
    // 真服务端每次都 403——首载与选中工作空间后的重载都落在 owner-only 提示
    // 上；用 once 队列时第二次加载会成功、组件翻回列表页，钉不住终态
    hooksApi.list.mockRejectedValue(
      Object.assign(new Error("Forbidden resource"), { code: "4030" }),
    );
    render(<HooksGroup />);
    expect(
      await screen.findByText("settings:hooks.remoteOwnerOnly"),
    ).toBeTruthy();
    // 终态：工作空间清单回来后的第二次加载仍是 403（提示在、列表不在）
    await waitFor(() => expect(hooksApi.list).toHaveBeenCalledTimes(2));
    expect(screen.getByText("settings:hooks.remoteOwnerOnly")).toBeTruthy();
    expect(screen.queryByText("settings:hooks.status.pending")).toBeNull();
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("远程主机其它失败：错误 toast（mapIpcError 文案）", async () => {
    hostState.kind = "remote";
    hooksApi.list.mockRejectedValueOnce(new Error("HOOK_NOT_FOUND"));
    render(<HooksGroup />);
    await waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    expect(screen.queryByText("settings:hooks.remoteOwnerOnly")).toBeNull();
  });

  it("挂载后旧口径响应晚到不覆盖新口径列表（Mi-2 竞态守卫）", async () => {
    const deferred: Array<(v: HooksListView) => void> = [];
    hooksApi.list.mockImplementation(
      () => new Promise<HooksListView>((resolve) => deferred.push(resolve)),
    );
    render(<HooksGroup />);
    // 挂载 list(null) 在途；工作空间清单回来选 3 → list(3) 在途
    await waitFor(() => expect(hooksApi.list).toHaveBeenCalledTimes(2));
    expect(hooksApi.list).toHaveBeenNthCalledWith(1, null);
    expect(hooksApi.list).toHaveBeenNthCalledWith(2, 3);
    // 新请求（工作空间 3 口径）先回
    await act(async () => {
      deferred[1]({
        enabled: true,
        files: [],
        hooks: [{ ...pending, target: "/w3/hook.sh", approval: "approved" }],
        pendingCount: 0,
      });
    });
    expect(await screen.findByText("/w3/hook.sh")).toBeTruthy();
    // 旧请求（用户级口径）后到——不得覆盖
    await act(async () => {
      deferred[0]({
        enabled: true,
        files: [],
        hooks: [{ ...pending, target: "/user/hook.sh", approval: "approved" }],
        pendingCount: 0,
      });
    });
    expect(screen.queryByText("/user/hook.sh")).toBeNull();
    expect(screen.getByText("/w3/hook.sh")).toBeTruthy();
  });

  it("首次 hooks:list 返回前总开关不在文档里（Mi-3 首载门）", async () => {
    hooksApi.list.mockImplementation(
      () => new Promise<HooksListView>(() => {}),
    );
    render(<HooksGroup />);
    await waitFor(() => expect(hooksApi.list).toHaveBeenCalled());
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("批准在途时该行批准 / 拒绝按钮均禁用（Mi-4 双击防重）", async () => {
    let resolveApprove: () => void = () => {};
    hooksApi.approve.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveApprove = resolve;
        }),
    );
    render(<HooksGroup />);
    await screen.findAllByText("settings:hooks.status.pending");
    const approveBtn = screen.getAllByText(
      "settings:hooks.approve",
    )[0] as HTMLButtonElement;
    const rejectBtn = screen.getAllByText(
      "settings:hooks.reject",
    )[0] as HTMLButtonElement;
    fireEvent.click(approveBtn);
    await waitFor(() => expect(approveBtn.disabled).toBe(true));
    expect(rejectBtn.disabled).toBe(true);
    // 落定后重载完成，按钮恢复（mock 静态视图仍 pending）
    await act(async () => {
      resolveApprove();
    });
    await waitFor(() => expect(approveBtn.disabled).toBe(false));
    expect(hooksApi.approve).toHaveBeenCalledTimes(1);
  });

  it("审阅条目以 target 为主行（等宽）、description 其上次要显示（R66）", async () => {
    hooksApi.list.mockResolvedValue({
      ...view,
      hooks: [
        {
          ...pending,
          fingerprint: "fp3",
          description: "描述甲",
          target: "/w/desc.sh",
          rawTarget: "desc.sh",
        },
      ],
    });
    render(<HooksGroup />);
    const main = await screen.findByText("/w/desc.sh");
    expect(main.className).toContain("font-mono");
    const desc = screen.getByText("描述甲");
    expect(desc.className).toContain("text-muted-foreground");
  });
});
