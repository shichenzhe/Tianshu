// @vitest-environment jsdom
/**
 * 存储分组「记录文件保留期」行（RM 批，spec 2026-12-22 §4.4）：
 * - 渲染：标题 / 说明 / 开关 / 天数输入框回显，且经 getTranscriptRetention 拉取
 * - 回显：后端 enabled:false → 开关为关、天数输入框禁用
 * - 开关：单字段 patch + 乐观回显 + toast；写失败回滚 + error toast
 * - 天数：逐位输入的中间值不发请求；回车 / 失焦提交；非法值与未变值不发请求
 * - 未装载：通道回空（旧桩）时开关与天数输入框禁用、按缺省档展示，面板其余部分照常
 * 骨架照 tests/ai/app-settings-retention.test.tsx（invoke 按通道分发 fixture、
 * sonner 桩、t 返回 key、Radix jsdom 三桩）。
 */
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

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

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    // key 直返（本文件无插值消费点）
    useTranslation: () => ({ t: (key: string) => key }),
  };
});

import StorageGroup from "../../src-react/domains/app-settings/components/StorageGroup";

const TITLE = "settings:storage.transcriptsRetention";
const DAYS = "settings:storage.transcriptsRetentionDays";

/** invoke 按通道分发（存储面板初始拉取 + 两个保留期通道） */
function stubInvoke(overrides: Record<string, unknown> = {}) {
  const channels: Record<string, unknown> = {
    "settings:storageInfo": {
      userDataPath: "/data/root",
      cacheBytes: 1024,
      diskTotal: 4096,
      diskFree: 2048,
    },
    "settings:getAll": [],
    "settings:getDataRoot": {
      current: "/data/root",
      defaultRoot: "/data/root",
      isCustom: false,
    },
    "settings:getRunRetention": {
      enabled: true,
      traceDays: 3,
      successDays: 7,
      successKeep: 200,
      failureDays: 30,
      failureKeep: 500,
    },
    "settings:setRunRetention": undefined,
    "settings:getTranscriptRetention": { enabled: true, days: 30 },
    "settings:setTranscriptRetention": undefined,
    ...overrides,
  };
  invokeMock.mockImplementation((channel: string) =>
    Promise.resolve(
      // 函数值惰性求值：拒绝场景在消费时才建 rejected promise
      typeof channels[channel] === "function"
        ? (channels[channel] as () => unknown)()
        : channels[channel],
    ),
  );
}

const saveCalls = () =>
  invokeMock.mock.calls.filter(
    (args) => args[0] === "settings:setTranscriptRetention",
  );

const retentionSwitch = () => screen.findByRole("switch", { name: TITLE });
const daysInput = () => screen.getByLabelText(DAYS) as HTMLInputElement;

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

beforeEach(() => {
  vi.clearAllMocks();
  stubInvoke();
});

afterEach(cleanup);

describe("StorageGroup 记录文件保留期行", () => {
  it("渲染：标题 / 说明 / 开关 / 天数输入框回显 30，且经 getTranscriptRetention 拉取", async () => {
    render(<StorageGroup />);
    const toggle = await retentionSwitch();
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(
      screen.getByText("settings:storage.transcriptsRetentionDesc"),
    ).toBeTruthy();
    expect(daysInput().value).toBe("30");
    expect(invokeMock).toHaveBeenCalledWith("settings:getTranscriptRetention");
  });

  it("回显：后端 enabled:false → 开关为关、天数输入框禁用", async () => {
    stubInvoke({
      "settings:getTranscriptRetention": { enabled: false, days: 45 },
    });
    render(<StorageGroup />);
    const toggle = await retentionSwitch();
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(daysInput().disabled).toBe(true);
    expect(daysInput().value).toBe("45");
  });

  it("开关：点关 → setTranscriptRetention({enabled:false}) 单字段 patch + 成功 toast", async () => {
    render(<StorageGroup />);
    fireEvent.click(await retentionSwitch());
    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    expect(saveCalls()[0][1]).toEqual({ enabled: false });
    expect(toastMock.success).toHaveBeenCalledWith(
      "settings:storage.transcriptsRetentionSaved",
    );
    // 乐观回显 + 天数输入框随开关禁用
    expect((await retentionSwitch()).getAttribute("aria-checked")).toBe(
      "false",
    );
    expect(daysInput().disabled).toBe(true);
  });

  it("开关：写失败 → 回滚为开 + error toast", async () => {
    stubInvoke({
      "settings:setTranscriptRetention": () =>
        Promise.reject(new Error("TRANSCRIPT_RETENTION_INVALID")),
    });
    render(<StorageGroup />);
    fireEvent.click(await retentionSwitch());
    await waitFor(() => expect(toastMock.error).toHaveBeenCalledTimes(1));
    expect(toastMock.error).toHaveBeenCalledWith("settings:error.saveFailed");
    expect((await retentionSwitch()).getAttribute("aria-checked")).toBe("true");
  });

  it("天数：逐位输入的中间值不发请求；回车提交一次最终值（恰 1 条请求 + 1 次 toast）", async () => {
    render(<StorageGroup />);
    await retentionSwitch();
    const input = daysInput();
    fireEvent.change(input, { target: { value: "1" } });
    fireEvent.change(input, { target: { value: "18" } });
    fireEvent.change(input, { target: { value: "180" } });
    expect(saveCalls()).toHaveLength(0);
    // 先聚焦再回车：jsdom 对未聚焦元素的 blur() 是空操作——聚焦态下回车若
    // 再程序化离焦，会以提交前的旧闭包二次发请求（终审 Important 1 回归钉）
    input.focus();
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    expect(saveCalls()[0][1]).toEqual({ days: 180 });
    await waitFor(() => expect(toastMock.success).toHaveBeenCalledTimes(1));
    expect(input.value).toBe("180");
  });

  it("天数：回车提交后再失焦也不发第二个请求（state 已更新、等值守卫生成立）", async () => {
    render(<StorageGroup />);
    await retentionSwitch();
    const input = daysInput();
    fireEvent.change(input, { target: { value: "7" } });
    input.focus();
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    // 回车只提交不离焦；此后真实的失焦再进 commitRetentionDays 时已拿到
    // 新 state（days 与已存值相等），不发第二次请求
    fireEvent.blur(input);
    expect(saveCalls()).toHaveLength(1);
    expect(toastMock.success).toHaveBeenCalledTimes(1);
  });

  it("天数：失焦提交", async () => {
    render(<StorageGroup />);
    await retentionSwitch();
    const input = daysInput();
    fireEvent.change(input, { target: { value: "7" } });
    fireEvent.blur(input);
    await waitFor(() => expect(saveCalls()).toHaveLength(1));
    expect(saveCalls()[0][1]).toEqual({ days: 7 });
  });

  it("天数：非法值（0 / 3651 / 空）回退为已存值且不发请求；与已存值相同也不发", async () => {
    render(<StorageGroup />);
    await retentionSwitch();
    const input = daysInput();
    for (const bad of ["0", "3651", "", "30"]) {
      fireEvent.change(input, { target: { value: bad } });
      fireEvent.blur(input);
    }
    expect(saveCalls()).toHaveLength(0);
    expect(input.value).toBe("30");
  });

  it("未装载：通道回空（旧桩）时开关与天数输入框禁用并按缺省档展示，面板其余部分照常", async () => {
    stubInvoke({ "settings:getTranscriptRetention": undefined });
    render(<StorageGroup />);
    expect(
      await screen.findByText("settings:storage.cacheDirectory"),
    ).toBeTruthy();
    const toggle = (await retentionSwitch()) as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(daysInput().disabled).toBe(true);
    expect(daysInput().value).toBe("30");
  });
});
