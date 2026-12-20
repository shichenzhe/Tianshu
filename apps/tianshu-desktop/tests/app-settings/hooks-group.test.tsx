// @vitest-environment jsdom
/**
 * 设置 → Hook 页组件测试（HK 批，spec §5.10）：待审阅项与解析错误渲染、批准带
 * 工作空间 id 并重载、远程主机态只提示本地可用。API 整模块 mock；i18n 以 key
 * 代文案（带插值时附参数，供断言）。
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const hostKind = vi.hoisted(() => ({ value: "local" }));
vi.mock("@/domains/ai/host-routing/host.store", () => ({
  useHostStore: (
    selector: (state: { activeHost: { kind: string } }) => unknown,
  ) => selector({ activeHost: { kind: hostKind.value } }),
}));
const hooksApi = vi.hoisted(() => ({
  list: vi.fn(),
  approve: vi.fn(async () => undefined),
  reject: vi.fn(async () => undefined),
  recentRuns: vi.fn(async () => []),
  openConfig: vi.fn(async () => "/p"),
}));
vi.mock("@/domains/ai/hooks/api/hooks.api", () => ({ HooksApi: hooksApi }));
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
    hostKind.value = "local";
    hooksApi.list.mockResolvedValue(view);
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

  it("远程主机态只显示本地可用提示，不发请求", () => {
    hostKind.value = "remote";
    render(<HooksGroup />);
    expect(screen.getByText("settings:hooks.localOnly")).toBeTruthy();
    expect(hooksApi.list).not.toHaveBeenCalled();
  });
});
