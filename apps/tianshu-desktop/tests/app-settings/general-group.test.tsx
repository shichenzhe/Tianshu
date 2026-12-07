// @vitest-environment jsdom
/**
 * GeneralGroup「UI 测试浏览器语言」行测试（locale 功能批）：真 i18n
 * （@/i18n 实例——settings namespace zh-CN fallback 词条实际渲染）+
 * mock @/lib/ipc invoke 按通道分发 fixture；Radix DropdownMenu jsdom 三桩
 * （ResizeObserver/scrollIntoView/hasPointerCapture——skill-sub-menu.test
 * 先例）：
 * - 渲染：行标签 + 描述（基线/断言过期警示）+ 缺省触发器「自动跟随系统」
 * - 回显：option 行 en-US → English；库内非法值 → 显示 auto（UI 侧同款
 *   降级，与主进程 resolveUitestLocale 口径一致）
 * - 交互：开下拉四项齐（auto/简体中文/English/日本語），选日本語 →
 *   settings:set("uitest.locale", "ja-JP") + 触发器乐观更新
 * - i18n zh/en 的 settings.general 叶子 key 集对齐（防死键）
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

// localStorage 内存 stub（settings-dialog.test 同款；jsdom 缺省 origin 下
// localStorage 不可用——常规组字体档位/i18n 检测都读写它）：vi.hoisted
// 先于 import 执行，@/i18n 初始化即看到 stub（无 tianshu-locale → zh-CN）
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

// 真 i18n：组件 useTranslation 消费 @/i18n 全局实例（fallback zh-CN）
import "@/i18n";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ipc", () => ({
  invoke: invokeMock,
  send: vi.fn(),
  on: vi.fn(() => () => {}),
  once: vi.fn(),
  removeAllListeners: vi.fn(),
}));
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

import GeneralGroup from "../../src-react/domains/app-settings/components/GeneralGroup";
import zhSettings from "../../src-react/i18n/locales/zh-CN/settings.json";
import enSettings from "../../src-react/i18n/locales/en-US/settings.json";

/** getAll/set 按通道分发（settings:set 捕获后返 undefined） */
function stubOptions(rows: Array<{ name: string; value: string }>) {
  invokeMock.mockImplementation(
    async (channel: string, ..._rest: unknown[]) => {
      if (channel === "settings:getAll") return rows;
      if (channel === "settings:set") return undefined;
      throw new Error(`unexpected invoke channel: ${channel}`);
    },
  );
}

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
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("GeneralGroup UI 测试浏览器语言（locale 功能批）", () => {
  it("缺省无行：行标签 + 描述警示 + 触发器「自动跟随系统」（真 i18n 词条）", async () => {
    stubOptions([]);

    render(<GeneralGroup />);

    expect(await screen.findByText("UI 测试浏览器语言")).toBeTruthy();
    expect(
      screen.getByText(/切换后已有视觉基线与文本断言可能过期/),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /自动跟随系统/ })).toBeTruthy();
  });

  it("回显具体值：option 行 en-US → 触发器 English", async () => {
    stubOptions([{ name: "uitest.locale", value: "en-US" }]);

    render(<GeneralGroup />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /English/ })).toBeTruthy();
    });
  });

  it("库内非法值 → 显示 auto（UI 侧同款降级，不展示垃圾值）", async () => {
    stubOptions([{ name: "uitest.locale", value: "garbage!!" }]);

    render(<GeneralGroup />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /自动跟随系统/ })).toBeTruthy();
    });
  });

  it("下拉四项齐（auto/简体中文/English/日本語）；选日本語 → settings:set 落库 + 触发器即时更新", async () => {
    stubOptions([]);

    render(<GeneralGroup />);
    await screen.findByText("UI 测试浏览器语言");
    const trigger = screen.getByRole("button", { name: /自动跟随系统/ });
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(trigger);

    await waitFor(() => {
      expect(screen.getByRole("menuitem", { name: /自动跟随系统/ }));
      expect(screen.getByRole("menuitem", { name: /简体中文/ }));
      expect(screen.getByRole("menuitem", { name: /English/ }));
      expect(screen.getByRole("menuitem", { name: /日本語/ }));
    });

    fireEvent.click(screen.getByRole("menuitem", { name: /日本語/ }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        "settings:set",
        "uitest.locale",
        "ja-JP",
      );
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /日本語/ })).toBeTruthy();
    });
  });
});

/** 深拍平叶子 key 路径（数组视为叶子） */
function flatKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? flatKeys(v as Record<string, unknown>, `${prefix}${k}.`)
      : [`${prefix}${k}`],
  );
}

describe("settings.general i18n 双语对齐（locale 功能批新键守卫）", () => {
  it("zh 与 en general 叶子 key 集一致", () => {
    expect(
      new Set(flatKeys(enSettings.general as Record<string, unknown>)),
    ).toEqual(new Set(flatKeys(zhSettings.general as Record<string, unknown>)));
  });
});
