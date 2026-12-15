// uitest 批 Task 4：core Playwright driver 单测——page/locator 全结构化
// mock（vi.fn 注入，不起真浏览器）：resolveLocator 六 hint 构造映射（role
// 带/不带 name）与链回退顺序、全不命中抛「定位链未命中」；act 动作枚举映射
// （scroll 像素量与缺省 400/非数值兜底）与定位解析轮询窗（元素窗内延迟
// 出现照常执行/窗尽抛恰「定位链未命中」/timeoutMs 短窗早抛与缺省
// ACT_LOCATOR_TIMEOUT_MS——h6 2026-12-07 goto 后 AJAX 加载竞态）；expect 十 matcher 正向匹配与轮询
// 重试（首查即中不轮询/延迟命中/超时 diff 实际 vs 预期、缺 args 键快速
// 抛错、无 locators 走 body；EN4 五属性态探测与 url re: 正则——非法
// 表达式前置预编译快速抛错）；screenshot fullPage Buffer；extract 定向
// innerText 与 inputValue 回退、8KB 截断、无 locators 整页 body；wait 三态
// （selector 轮询至命中/超时抛错、url 轮询、timeout 直睡）；wait EN4 两态
// （networkidle 转发 waitForLoadState——替身未实现显式抛错、netMock 走
// 网络记录面轮询——替身无记录面快速抛错指名）；EN9 网络记录面（on 事件
// registry 挂接——request/finished 异步配对补 status 与 durationMs、
// requestfailed 留 status 缺席、环形缓冲 500 上限挤出首条、network()
// 快照副本、wait netMock 窗内到达放行/times=2 单次不放行/超时文案含
// pattern 与需命中次数）；EN7 applyNetMocks 应用面（route registry 替身
// 回放——respond 注册 pattern 经 globToRegExp 且 fulfill 带 status/body、
// method 不匹配 fallback 放行、times 命中 N 次后超次 fallback、method×times
// 组合不匹配不消耗额度、delayMs
// 延迟后 fulfill 耗时 ≥delayMs、abort 四值映射同名直映/timeout→timedout/
// notfound→fulfill 404、bodyBase64 解码 Buffer 直传且 fulfill 无 encoding
// 键、headers 原样透传不合并、替身无 route 面抛错指名）。
// fake timers 控轮询节拍（advanceTimersByTimeAsync 驱动 sleep 与 Date.now）；
// 末条编译期见证：真实 playwright Page/Locator 结构可赋值最小面（临时
// tsconfig 严格自查时生效——运行时仅空对象占位断言）。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FrameLocator, Locator, Page } from "playwright-core";

import { interpolateStep } from "./interpolate";
import { DIALOG_LINGER_MS } from "./page-events";

import {
  ACT_LOCATOR_TIMEOUT_MS,
  CAPTURE_LOCATOR_TIMEOUT_MS,
  EXTRACT_TEXT_MAX_CHARS,
} from "./playwright-driver";
import {
  makePlaywrightDriver,
  resolveLocator,
  resolveScope,
} from "./playwright-driver";
import type {
  PlaywrightLocatorLike,
  PlaywrightPageLike,
  PlaywrightScopeLike,
  UitestRouteLike,
} from "./playwright-driver";
import type { UitestDriver } from "./runner";
import type { UitestNetMock } from "./schema";
import type { FramePath } from "./schema";
import type { UitestUploadFile } from "./upload";

/** driver.expect 形参步类型（UitestDriver 接口面提取，测试 helper 共用） */
type DriverExpectStep = Parameters<UitestDriver["expect"]>[0];

/** driver.wait 形参步类型（UitestDriver 接口面提取，测试 helper 共用） */
type DriverWaitStep = Parameters<UitestDriver["wait"]>[0];

/** driver.act 形参步类型（UitestDriver 接口面提取，测试 helper 共用） */
type DriverActStep = Parameters<UitestDriver["act"]>[0];

/** 全方法 vi.fn 的 locator mock（缺省 count=1 命中；行为按用例覆写） */
function makeMockLocator() {
  return {
    count: vi.fn(async () => 1),
    click: vi.fn(async () => {}),
    fill: vi.fn(async () => {}),
    // playwright 1.6x selectOption 返回已选值数组（Pick 类型面同源）
    selectOption: vi.fn(async () => [] as string[]),
    press: vi.fn(async () => {}),
    hover: vi.fn(async () => {}),
    // PA 批 4a：act 新动作与拖拽的消费面（dblclick/check/uncheck 无参、dragTo 收目标）
    dblclick: vi.fn(async () => {}),
    check: vi.fn(async () => {}),
    uncheck: vi.fn(async () => {}),
    dragTo: vi.fn(async () => {}),
    // PA 批 4b 上传的消费面
    setInputFiles: vi.fn(async () => {}),
    innerText: vi.fn(async () => ""),
    inputValue: vi.fn(async () => ""),
    // EN4 属性态探测面（缺省：无属性、三布尔可用态——按用例覆写）
    getAttribute: vi.fn(async (_name: string) => null),
    isEnabled: vi.fn(async () => true),
    isEditable: vi.fn(async () => true),
    isChecked: vi.fn(async () => true),
  };
}

/**
 * 结构化 mock page：六定位构造各返回独立 locator mock，locator("body")
 * 单列（extract/expect 无 locators 的整页回退面）；url/goto/screenshot/
 * mouse.wheel 可按用例覆写。page 字段经 makePlaywrightDriver /
 * resolveLocator 形参处做结构类型检查（mock 满足 PlaywrightPageLike）。
 */
function makeMockPage() {
  const loc = {
    role: makeMockLocator(),
    text: makeMockLocator(),
    label: makeMockLocator(),
    placeholder: makeMockLocator(),
    testId: makeMockLocator(),
    css: makeMockLocator(),
    body: makeMockLocator(),
  };
  const page = {
    getByRole: vi.fn(() => loc.role),
    getByText: vi.fn(() => loc.text),
    getByLabel: vi.fn(() => loc.label),
    getByPlaceholder: vi.fn(() => loc.placeholder),
    getByTestId: vi.fn(() => loc.testId),
    locator: vi.fn((selector: string) =>
      selector === "body" ? loc.body : loc.css,
    ),
    url: vi.fn((): string => "https://example.com/"),
    title: vi.fn(async (): Promise<string> => ""),
    goto: vi.fn(async (_url: string, _options?: { timeout?: number }) => null),
    screenshot: vi.fn(async () => Buffer.from("fake-png")),
    mouse: { wheel: vi.fn(async () => {}) },
  };
  return { page, loc };
}

describe("resolveLocator", () => {
  it("六 hint 各自映射到对应构造 API（role 带/不带 name）", async () => {
    const { page, loc } = makeMockPage();
    await expect(
      resolveLocator(page, [{ by: "role", role: "button", name: "提交" }]),
    ).resolves.toBe(loc.role);
    expect(page.getByRole).toHaveBeenCalledWith("button", { name: "提交" });
    await expect(
      resolveLocator(page, [{ by: "role", role: "textbox" }]),
    ).resolves.toBe(loc.role);
    expect(page.getByRole).toHaveBeenCalledWith("textbox", undefined);
    await expect(
      resolveLocator(page, [{ by: "text", text: "欢迎" }]),
    ).resolves.toBe(loc.text);
    expect(page.getByText).toHaveBeenCalledWith("欢迎");
    await expect(
      resolveLocator(page, [{ by: "label", label: "用户名" }]),
    ).resolves.toBe(loc.label);
    expect(page.getByLabel).toHaveBeenCalledWith("用户名");
    await expect(
      resolveLocator(page, [{ by: "placeholder", text: "搜索关键词" }]),
    ).resolves.toBe(loc.placeholder);
    expect(page.getByPlaceholder).toHaveBeenCalledWith("搜索关键词");
    await expect(
      resolveLocator(page, [{ by: "testId", id: "submit-btn" }]),
    ).resolves.toBe(loc.testId);
    expect(page.getByTestId).toHaveBeenCalledWith("submit-btn");
    await expect(
      resolveLocator(page, [{ by: "css", selector: ".panel .title" }]),
    ).resolves.toBe(loc.css);
    expect(page.locator).toHaveBeenCalledWith(".panel .title");
  });

  it("链回退：按序探 count，首个 >0 者胜出且不触达后续 hint", async () => {
    const { page, loc } = makeMockPage();
    loc.role.count.mockResolvedValue(0);
    const chain = [
      { by: "role" as const, role: "button", name: "提交" },
      { by: "testId" as const, id: "btn" },
      { by: "css" as const, selector: ".x" },
    ];
    await expect(resolveLocator(page, chain)).resolves.toBe(loc.testId);
    expect(page.locator).not.toHaveBeenCalled();
    expect(loc.css.count).not.toHaveBeenCalled();
  });

  it("链回退顺序：两 hint 均命中时链首胜出", async () => {
    const { page, loc } = makeMockPage();
    await expect(
      resolveLocator(page, [
        { by: "text", text: "欢迎" },
        { by: "css", selector: ".x" },
      ]),
    ).resolves.toBe(loc.text);
    expect(page.locator).not.toHaveBeenCalled();
  });

  it("全不命中 → 抛「定位链未命中」", async () => {
    const { page, loc } = makeMockPage();
    loc.text.count.mockResolvedValue(0);
    loc.css.count.mockResolvedValue(0);
    await expect(
      resolveLocator(page, [
        { by: "text", text: "不存在" },
        { by: "css", selector: ".none" },
      ]),
    ).rejects.toThrow("定位链未命中");
  });
});

describe("makePlaywrightDriver", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("goto：url 与钳后 timeout 透传 page.goto", async () => {
    const { page } = makeMockPage();
    const driver = makePlaywrightDriver(page);
    await driver.goto("https://example.com/", 8_000);
    expect(page.goto).toHaveBeenCalledWith("https://example.com/", {
      timeout: 8_000,
    });
  });

  it("act click/hover：locator 方法无参调用", async () => {
    const { page, loc } = makeMockPage();
    const driver = makePlaywrightDriver(page);
    await driver.act({
      kind: "act",
      action: "click",
      locators: [{ by: "testId", id: "btn" }],
    });
    expect(loc.testId.click).toHaveBeenCalledWith();
    await driver.act({
      kind: "act",
      action: "hover",
      locators: [{ by: "testId", id: "btn" }],
    });
    expect(loc.testId.hover).toHaveBeenCalledWith();
  });

  it("act fill：value 直传，缺 value 按空串", async () => {
    const { page, loc } = makeMockPage();
    const driver = makePlaywrightDriver(page);
    await driver.act({
      kind: "act",
      action: "fill",
      locators: [{ by: "testId", id: "q" }],
      value: "天枢",
    });
    expect(loc.testId.fill).toHaveBeenCalledWith("天枢");
    await driver.act({
      kind: "act",
      action: "fill",
      locators: [{ by: "testId", id: "q" }],
    });
    expect(loc.testId.fill).toHaveBeenCalledWith("");
  });

  it("act select/press：value 分别作选项与键名", async () => {
    const { page, loc } = makeMockPage();
    const driver = makePlaywrightDriver(page);
    await driver.act({
      kind: "act",
      action: "select",
      locators: [{ by: "testId", id: "sel" }],
      value: "a1",
    });
    expect(loc.testId.selectOption).toHaveBeenCalledWith("a1");
    await driver.act({
      kind: "act",
      action: "press",
      locators: [{ by: "testId", id: "q" }],
      value: "Enter",
    });
    expect(loc.testId.press).toHaveBeenCalledWith("Enter");
  });

  it("act scroll：像素量数值化，缺省 400，非数值兜底 400", async () => {
    const { page } = makeMockPage();
    const driver = makePlaywrightDriver(page);
    await driver.act({
      kind: "act",
      action: "scroll",
      locators: [{ by: "css", selector: "body" }],
      value: "300",
    });
    expect(page.mouse.wheel).toHaveBeenCalledWith(0, 300);
    await driver.act({
      kind: "act",
      action: "scroll",
      locators: [{ by: "css", selector: "body" }],
    });
    expect(page.mouse.wheel).toHaveBeenCalledWith(0, 400);
    await driver.act({
      kind: "act",
      action: "scroll",
      locators: [{ by: "css", selector: "body" }],
      value: "abc",
    });
    expect(page.mouse.wheel).toHaveBeenLastCalledWith(0, 400);
  });

  it("act scroll 不带 frames：不 hover，直接滚轮（与此前逐字一致）", async () => {
    const { page, loc } = makeMockPage();
    await makePlaywrightDriver(page).act({
      kind: "act",
      action: "scroll",
      locators: [{ by: "css", selector: "#list" }],
    });
    expect(loc.css.hover).not.toHaveBeenCalled();
    expect(page.mouse.wheel).toHaveBeenCalledWith(0, 400);
  });

  it("act 定位轮询窗：元素窗内延迟出现——前几轮 count=0 后出现，click 照常执行", async () => {
    const { page, loc } = makeMockPage();
    loc.testId.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValue(1);
    const driver = makePlaywrightDriver(page);
    const running = driver.act({
      kind: "act",
      action: "click",
      locators: [{ by: "testId", id: "btn" }],
      timeoutMs: 500,
    });
    await vi.advanceTimersByTimeAsync(250);
    await running;
    expect(loc.testId.click).toHaveBeenCalledTimes(1);
    expect(loc.testId.count.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it("act 定位轮询窗：scroll 分支同经轮询窗——延迟出现后滚动执行", async () => {
    const { page, loc } = makeMockPage();
    loc.css.count.mockResolvedValueOnce(0).mockResolvedValue(1);
    const driver = makePlaywrightDriver(page);
    const running = driver.act({
      kind: "act",
      action: "scroll",
      locators: [{ by: "css", selector: ".list" }],
      timeoutMs: 500,
    });
    await vi.advanceTimersByTimeAsync(150);
    await running;
    expect(page.mouse.wheel).toHaveBeenCalledWith(0, 400);
    expect(loc.css.count.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("act 定位轮询窗：窗尽未命中 → 抛恰「定位链未命中」，timeoutMs 短窗早抛", async () => {
    const { page, loc } = makeMockPage();
    loc.testId.count.mockResolvedValue(0);
    const driver = makePlaywrightDriver(page);
    const running = driver.act({
      kind: "act",
      action: "click",
      locators: [{ by: "testId", id: "btn" }],
      timeoutMs: 300,
    });
    // 断言先挂再走表——拒绝发生在 advance 窗口内，迟挂会成未处理拒绝；
    // 正则锚定全文——文案与 resolveLocator 直抛逐字一致（错误分类依赖）
    const rejection = expect(running).rejects.toThrow(/^定位链未命中$/);
    await vi.advanceTimersByTimeAsync(400);
    await rejection;
    expect(loc.testId.click).not.toHaveBeenCalled();
  });

  it("act 定位轮询窗：缺省取 ACT_LOCATOR_TIMEOUT_MS——窗内持续轮询，窗尽抛错", async () => {
    const { page, loc } = makeMockPage();
    loc.testId.count.mockResolvedValue(0);
    const driver = makePlaywrightDriver(page);
    const running = driver.act({
      kind: "act",
      action: "click",
      locators: [{ by: "testId", id: "btn" }],
    });
    const rejection = expect(running).rejects.toThrow("定位链未命中");
    // 缺省窗内（10s）不早抛——持续以 100ms 节拍探测（即时判定只剩 1 次）
    await vi.advanceTimersByTimeAsync(ACT_LOCATOR_TIMEOUT_MS - 1_000);
    expect(loc.testId.count.mock.calls.length).toBeGreaterThan(50);
    // 窗尽后结算拒绝
    await vi.advanceTimersByTimeAsync(1_100);
    await rejection;
  });

  it('act 新动作：dblclick / check / uncheck 无参调用；rightclick 走 click({ button: "right" })', async () => {
    const { page, loc } = makeMockPage();
    const driver = makePlaywrightDriver(page);
    const step = (action: DriverActStep["action"]): DriverActStep => ({
      kind: "act",
      action,
      locators: [{ by: "testId", id: "b" }],
    });
    await driver.act(step("dblclick"));
    expect(loc.testId.dblclick).toHaveBeenCalledWith();
    await driver.act(step("rightclick"));
    expect(loc.testId.click).toHaveBeenLastCalledWith({ button: "right" });
    await driver.act(step("check"));
    expect(loc.testId.check).toHaveBeenCalledWith();
    await driver.act(step("uncheck"));
    expect(loc.testId.uncheck).toHaveBeenCalledWith();
  });

  it("act drag：源 dragTo 目标——两者各按自己的定位链解析", async () => {
    const { page, loc } = makeMockPage();
    await makePlaywrightDriver(page).act({
      kind: "act",
      action: "drag",
      locators: [{ by: "testId", id: "item" }],
      to: [{ by: "css", selector: "#bin" }],
    });
    expect(loc.testId.dragTo).toHaveBeenCalledTimes(1);
    expect(loc.testId.dragTo).toHaveBeenCalledWith(loc.css);
  });

  it("act drag：目标窗内延迟出现——与源同窗轮询，出现后执行", async () => {
    const { page, loc } = makeMockPage();
    loc.css.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValue(1);
    const running = makePlaywrightDriver(page).act({
      kind: "act",
      action: "drag",
      locators: [{ by: "testId", id: "item" }],
      to: [{ by: "css", selector: "#bin" }],
      timeoutMs: 500,
    });
    await vi.advanceTimersByTimeAsync(250);
    await running;
    expect(loc.testId.dragTo).toHaveBeenCalledWith(loc.css);
    expect(loc.css.count.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it("act drag：窗尽时源命中而目标未命中 → 抛恰「拖拽目标定位链未命中」，不调 dragTo", async () => {
    const { page, loc } = makeMockPage();
    loc.css.count.mockResolvedValue(0);
    const running = makePlaywrightDriver(page).act({
      kind: "act",
      action: "drag",
      locators: [{ by: "testId", id: "item" }],
      to: [{ by: "css", selector: "#bin" }],
      timeoutMs: 300,
    });
    const rejection = expect(running).rejects.toThrow(/^拖拽目标定位链未命中$/);
    await vi.advanceTimersByTimeAsync(400);
    await rejection;
    expect(loc.testId.dragTo).not.toHaveBeenCalled();
  });

  it("act drag：窗尽时源也未命中 → 抛恰「定位链未命中」（与单目标动作同文案）", async () => {
    const { page, loc } = makeMockPage();
    loc.testId.count.mockResolvedValue(0);
    const running = makePlaywrightDriver(page).act({
      kind: "act",
      action: "drag",
      locators: [{ by: "testId", id: "item" }],
      to: [{ by: "css", selector: "#bin" }],
      timeoutMs: 300,
    });
    const rejection = expect(running).rejects.toThrow(/^定位链未命中$/);
    await vi.advanceTimersByTimeAsync(400);
    await rejection;
  });

  it("act drag：源窗内晚出现而目标始终未出现 → 同一窗内轮询，窗尽文案是「拖拽目标定位链未命中」", async () => {
    const { page, loc } = makeMockPage();
    loc.testId.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValue(1);
    loc.css.count.mockResolvedValue(0);
    const running = makePlaywrightDriver(page).act({
      kind: "act",
      action: "drag",
      locators: [{ by: "testId", id: "item" }],
      to: [{ by: "css", selector: "#bin" }],
      timeoutMs: 300,
    });
    // 同一个 300ms 窗：源第 3 轮才出现，窗在 t=300 结束即拒绝——源、目标
    // 各开一窗要到 t=500，走完 400ms 还挂着
    const rejection = expect(running).rejects.toThrow(/^拖拽目标定位链未命中$/);
    await vi.advanceTimersByTimeAsync(400);
    await rejection;
    expect(loc.testId.count.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it("expect text：首查即中不进轮询，diff 为空", async () => {
    const { page, loc } = makeMockPage();
    loc.text.innerText.mockResolvedValue("欢迎使用天枢");
    const driver = makePlaywrightDriver(page);
    const r = await driver.expect({
      kind: "expect",
      matcher: "text",
      locators: [{ by: "text", text: "欢迎" }],
      args: { text: "欢迎" },
      timeoutMs: 500,
    });
    expect(r).toEqual({ passed: true, diff: "" });
    expect(loc.text.innerText).toHaveBeenCalledTimes(1);
  });

  it("expect text：延迟命中——轮询至第三次通过", async () => {
    const { page, loc } = makeMockPage();
    loc.text.innerText
      .mockResolvedValueOnce("再见")
      .mockResolvedValueOnce("加载中")
      .mockResolvedValue("欢迎使用天枢");
    const driver = makePlaywrightDriver(page);
    const running = driver.expect({
      kind: "expect",
      matcher: "text",
      locators: [{ by: "text", text: "欢迎" }],
      args: { text: "欢迎" },
      timeoutMs: 500,
    });
    await vi.advanceTimersByTimeAsync(300);
    const r = await running;
    expect(r.passed).toBe(true);
    expect(loc.text.innerText).toHaveBeenCalledTimes(3);
  });

  it("expect text：超时未中——diff 给实际 vs 预期", async () => {
    const { page, loc } = makeMockPage();
    loc.text.innerText.mockResolvedValue("再见");
    const driver = makePlaywrightDriver(page);
    const running = driver.expect({
      kind: "expect",
      matcher: "text",
      locators: [{ by: "text", text: "欢迎" }],
      args: { text: "欢迎" },
      timeoutMs: 500,
    });
    await vi.advanceTimersByTimeAsync(600);
    const r = await running;
    expect(r.passed).toBe(false);
    expect(r.diff).toContain("欢迎");
    expect(r.diff).toContain("再见");
  });

  it("expect visible：count>0 通过；count=0 diff 带实际匹配数", async () => {
    const { page, loc } = makeMockPage();
    const driver = makePlaywrightDriver(page);
    const hit = await driver.expect({
      kind: "expect",
      matcher: "visible",
      locators: [{ by: "testId", id: "btn" }],
      args: {},
      timeoutMs: 200,
    });
    expect(hit.passed).toBe(true);
    loc.testId.count.mockResolvedValue(0);
    const running = driver.expect({
      kind: "expect",
      matcher: "visible",
      locators: [{ by: "testId", id: "btn" }],
      args: {},
      timeoutMs: 200,
    });
    await vi.advanceTimersByTimeAsync(300);
    const miss = await running;
    expect(miss.passed).toBe(false);
    expect(miss.diff).toContain("可见");
    expect(miss.diff).toContain("未命中");
  });

  it("expect url：page.url() 包含判断，不触达 locator", async () => {
    const { page, loc } = makeMockPage();
    page.url.mockReturnValue("https://example.com/dashboard");
    const driver = makePlaywrightDriver(page);
    const hit = await driver.expect({
      kind: "expect",
      matcher: "url",
      args: { contains: "/dashboard" },
      timeoutMs: 200,
    });
    expect(hit.passed).toBe(true);
    const running = driver.expect({
      kind: "expect",
      matcher: "url",
      args: { contains: "/settings" },
      timeoutMs: 200,
    });
    await vi.advanceTimersByTimeAsync(300);
    const miss = await running;
    expect(miss.passed).toBe(false);
    expect(miss.diff).toContain("/settings");
    expect(miss.diff).toContain("dashboard");
    expect(loc.text.count).not.toHaveBeenCalled();
  });

  it("expect value：inputValue 相等/不等 diff", async () => {
    const { page, loc } = makeMockPage();
    loc.testId.inputValue.mockResolvedValue("天枢");
    const driver = makePlaywrightDriver(page);
    const hit = await driver.expect({
      kind: "expect",
      matcher: "value",
      locators: [{ by: "testId", id: "q" }],
      args: { value: "天枢" },
      timeoutMs: 200,
    });
    expect(hit.passed).toBe(true);
    const running = driver.expect({
      kind: "expect",
      matcher: "value",
      locators: [{ by: "testId", id: "q" }],
      args: { value: "北斗" },
      timeoutMs: 200,
    });
    await vi.advanceTimersByTimeAsync(300);
    const miss = await running;
    expect(miss.passed).toBe(false);
    expect(miss.diff).toContain("天枢");
    expect(miss.diff).toContain("北斗");
  });

  it("expect count：匹配数等值/不等 diff", async () => {
    const { page, loc } = makeMockPage();
    loc.testId.count.mockResolvedValue(2);
    const driver = makePlaywrightDriver(page);
    const hit = await driver.expect({
      kind: "expect",
      matcher: "count",
      locators: [{ by: "testId", id: "item" }],
      args: { expected: 2 },
      timeoutMs: 200,
    });
    expect(hit.passed).toBe(true);
    const running = driver.expect({
      kind: "expect",
      matcher: "count",
      locators: [{ by: "testId", id: "item" }],
      args: { expected: 3 },
      timeoutMs: 200,
    });
    await vi.advanceTimersByTimeAsync(300);
    const miss = await running;
    expect(miss.passed).toBe(false);
    expect(miss.diff).toContain("3");
    expect(miss.diff).toContain("2");
  });

  // P2-7 存量修复（2026-12-11）：count 断言此前套 withLocator，定位链全不
  // 命中被吞成「定位失败：定位链未命中」，expected=0 永远过不了。
  it("expect count：元素不存在时 expected=0 首轮即通过（实际数 0，不进轮询）", async () => {
    const { page, loc } = makeMockPage();
    loc.testId.count.mockResolvedValue(0);
    const driver = makePlaywrightDriver(page);
    const running = driver.expect({
      kind: "expect",
      matcher: "count",
      locators: [{ by: "testId", id: "gone" }],
      args: { expected: 0 },
      timeoutMs: 200,
    });
    await vi.advanceTimersByTimeAsync(300);
    const result = await running;
    expect(result.passed).toBe(true);
    expect(loc.testId.count).toHaveBeenCalledTimes(1);
  });

  it("expect count：元素不存在而 expected≠0 → 未通过，diff 报实际 0 个（不是「定位失败」）", async () => {
    const { page, loc } = makeMockPage();
    loc.testId.count.mockResolvedValue(0);
    const driver = makePlaywrightDriver(page);
    const running = driver.expect({
      kind: "expect",
      matcher: "count",
      locators: [{ by: "testId", id: "gone" }],
      args: { expected: 1 },
      timeoutMs: 200,
    });
    await vi.advanceTimersByTimeAsync(300);
    const result = await running;
    expect(result.passed).toBe(false);
    expect(result.diff).toBe("期望匹配 1 个，实际 0 个");
  });

  // 修 P2-7 的连带守卫：Number("") 是 0——expected 为空白串时若照常比较，
  // 元素不存在反而通过（修前恒失败），数据驱动用例的空单元格会假绿
  it.each(["", "   "])(
    "expect count：expected 为空白串 %j → 快速抛错不进轮询",
    async (expected) => {
      const { page, loc } = makeMockPage();
      loc.testId.count.mockResolvedValue(0);
      const driver = makePlaywrightDriver(page);
      await expect(
        driver.expect({
          kind: "expect",
          matcher: "count",
          locators: [{ by: "testId", id: "gone" }],
          args: { expected },
          timeoutMs: 200,
        }),
      ).rejects.toThrow(
        "断言参数非法：matcher count 的 args.expected 不能为空",
      );
      expect(loc.testId.count).not.toHaveBeenCalled();
    },
  );

  it("expect count：expected 由变量插值成空串（数据集空单元格）→ 同样被拒", async () => {
    const { page } = makeMockPage();
    const driver = makePlaywrightDriver(page);
    const step = interpolateStep(
      {
        kind: "expect",
        matcher: "count",
        locators: [{ by: "css", selector: "#item" }],
        args: { expected: "${n}" },
      },
      { n: "" },
    );
    expect(step).toMatchObject({ args: { expected: "" } });
    await expect(driver.expect(step as DriverExpectStep)).rejects.toThrow(
      "args.expected 不能为空",
    );
  });

  it("expect count：元素在轮询窗内消失 → expected=0 在消失后通过", async () => {
    const { page, loc } = makeMockPage();
    loc.testId.count
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(1)
      .mockResolvedValue(0);
    const driver = makePlaywrightDriver(page);
    const running = driver.expect({
      kind: "expect",
      matcher: "count",
      locators: [{ by: "testId", id: "item" }],
      args: { expected: 0 },
      timeoutMs: 5000,
    });
    await vi.advanceTimersByTimeAsync(1000);
    const result = await running;
    expect(result.passed).toBe(true);
    expect(loc.testId.count).toHaveBeenCalledTimes(3);
  });

  it("expect count：定位链自身出错（非法选择器）→ 未通过「定位失败」，不被当成 0 个", async () => {
    const { page, loc } = makeMockPage();
    loc.css.count.mockRejectedValue(new Error("Invalid selector"));
    const driver = makePlaywrightDriver(page);
    const running = driver.expect({
      kind: "expect",
      matcher: "count",
      locators: [{ by: "css", selector: "[bad" }],
      args: { expected: 0 },
      timeoutMs: 200,
    });
    await vi.advanceTimersByTimeAsync(300);
    const result = await running;
    expect(result.passed).toBe(false);
    expect(result.diff).toBe("定位失败：Invalid selector");
  });

  it("expect 缺必需 args 键 → 快速抛错（结构错误不进轮询）", async () => {
    const { page, loc } = makeMockPage();
    const driver = makePlaywrightDriver(page);
    await expect(
      driver.expect({
        kind: "expect",
        matcher: "text",
        locators: [{ by: "text", text: "欢迎" }],
        args: {},
        timeoutMs: 500,
      }),
    ).rejects.toThrow("args.text");
    expect(loc.text.innerText).not.toHaveBeenCalled();
  });

  it("expect 无 locators：按整页 body 回退", async () => {
    const { page, loc } = makeMockPage();
    loc.body.innerText.mockResolvedValue("欢迎光临");
    const driver = makePlaywrightDriver(page);
    const r = await driver.expect({
      kind: "expect",
      matcher: "text",
      args: { text: "欢迎" },
      timeoutMs: 200,
    });
    expect(r.passed).toBe(true);
    expect(page.locator).toHaveBeenCalledWith("body");
  });

  it("screenshot：fullPage:true，返回 Buffer", async () => {
    const { page } = makeMockPage();
    const driver = makePlaywrightDriver(page);
    const buf = await driver.screenshot("首页");
    expect(page.screenshot).toHaveBeenCalledWith({ fullPage: true });
    expect(buf).toEqual(Buffer.from("fake-png"));
  });

  it("extract：locators 定向 innerText", async () => {
    const { page, loc } = makeMockPage();
    loc.testId.innerText.mockResolvedValue("面板文本");
    const driver = makePlaywrightDriver(page);
    const value = await driver.extract({
      kind: "extract",
      name: "panel",
      schemaHint: "string",
      locators: [{ by: "testId", id: "panel" }],
    });
    expect(value).toBe("面板文本");
  });

  it("extract：innerText 空白回退 inputValue（input 类元素）", async () => {
    const { page, loc } = makeMockPage();
    loc.testId.innerText.mockResolvedValue("   ");
    loc.testId.inputValue.mockResolvedValue("输入框文本");
    const driver = makePlaywrightDriver(page);
    const value = await driver.extract({
      kind: "extract",
      name: "q",
      schemaHint: "string",
      locators: [{ by: "testId", id: "q" }],
    });
    expect(value).toBe("输入框文本");
  });

  it("extract：无 locators 整页 body，超 8KB 截断", async () => {
    const { page, loc } = makeMockPage();
    loc.body.innerText.mockResolvedValue(
      "x".repeat(EXTRACT_TEXT_MAX_CHARS + 800),
    );
    const driver = makePlaywrightDriver(page);
    const value = await driver.extract({
      kind: "extract",
      name: "page",
      schemaHint: "string",
    });
    expect(value).toBe("x".repeat(EXTRACT_TEXT_MAX_CHARS));
    expect(page.locator).toHaveBeenCalledWith("body");
  });

  it("extract 定位链未命中：与 act 同语义等待——缺省 10 秒窗内持续轮询，窗尽才抛「定位链未命中」", async () => {
    const { page, loc } = makeMockPage();
    loc.css.count.mockResolvedValue(0);
    const running = makePlaywrightDriver(page).extract({
      kind: "extract",
      name: "t",
      schemaHint: "string",
      locators: [{ by: "css", selector: "#none" }],
    });
    const rejection = expect(running).rejects.toThrow(/^定位链未命中$/);
    await vi.advanceTimersByTimeAsync(ACT_LOCATOR_TIMEOUT_MS - 1_000);
    expect(loc.css.count.mock.calls.length).toBeGreaterThan(50);
    await vi.advanceTimersByTimeAsync(1_100);
    await rejection;
  });

  it("wait timeout：直睡 ms 后完成", async () => {
    const { page } = makeMockPage();
    const driver = makePlaywrightDriver(page);
    let done = false;
    const running = driver
      .wait({ kind: "wait", for: "timeout", ms: 200 })
      .then(() => {
        done = true;
      });
    await vi.advanceTimersByTimeAsync(199);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    await running;
  });

  it("wait selector：首轮命中即过；轮询后命中亦过", async () => {
    const { page, loc } = makeMockPage();
    const driver = makePlaywrightDriver(page);
    await driver.wait({
      kind: "wait",
      for: "selector",
      locators: [{ by: "testId", id: "btn" }],
      timeoutMs: 500,
    });
    expect(loc.testId.count).toHaveBeenCalled();
    loc.testId.count.mockResolvedValueOnce(0).mockResolvedValue(1);
    const running = driver.wait({
      kind: "wait",
      for: "selector",
      locators: [{ by: "testId", id: "btn" }],
      timeoutMs: 500,
    });
    await vi.advanceTimersByTimeAsync(250);
    await running;
    expect(loc.testId.count.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("wait selector：超时未见 → 抛错", async () => {
    const { page, loc } = makeMockPage();
    loc.testId.count.mockResolvedValue(0);
    const driver = makePlaywrightDriver(page);
    const running = driver.wait({
      kind: "wait",
      for: "selector",
      locators: [{ by: "testId", id: "btn" }],
      timeoutMs: 300,
    });
    // 断言先挂再走表——拒绝发生在 advance 窗口内，迟挂会成未处理拒绝
    const rejection = expect(running).rejects.toThrow("等待元素");
    await vi.advanceTimersByTimeAsync(400);
    await rejection;
  });

  it("wait url：首轮/延迟命中均过，超时抛错带实际 url", async () => {
    const { page } = makeMockPage();
    page.url.mockReturnValue("https://example.com/dashboard");
    const driver = makePlaywrightDriver(page);
    await driver.wait({
      kind: "wait",
      for: "url",
      url: "/dashboard",
      timeoutMs: 500,
    });
    page.url
      .mockReturnValueOnce("https://example.com/")
      .mockReturnValue("https://example.com/dashboard");
    const delayed = driver.wait({
      kind: "wait",
      for: "url",
      url: "/dashboard",
      timeoutMs: 500,
    });
    await vi.advanceTimersByTimeAsync(150);
    await delayed;
    page.url.mockReturnValue("https://example.com/");
    const timeoutRun = driver.wait({
      kind: "wait",
      for: "url",
      url: "/dashboard",
      timeoutMs: 300,
    });
    // 断言先挂再走表——拒绝发生在 advance 窗口内，迟挂会成未处理拒绝
    const timeoutRejection = expect(timeoutRun).rejects.toThrow("dashboard");
    await vi.advanceTimersByTimeAsync(400);
    await timeoutRejection;
  });

  it("wait url：缺 url 字段 → 抛错", async () => {
    const { page } = makeMockPage();
    const driver = makePlaywrightDriver(page);
    await expect(
      driver.wait({ kind: "wait", for: "url", timeoutMs: 100 }),
    ).rejects.toThrow("url");
  });

  it("类型见证：真实 playwright Page/Locator 可赋值最小面（编译期断言）", () => {
    // {} 双断言为真实 Page/Locator 再赋给最小面——临时 tsconfig 严格自查
    // 时验证 PlaywrightPageLike 与 playwright-core 类型兼容；运行时仅做
    // 空对象占位断言（不依赖真浏览器）
    const pageLike: PlaywrightPageLike = {} as unknown as Page;
    const locatorLike: PlaywrightLocatorLike = {} as unknown as Locator;
    expect(pageLike.url).toBeUndefined();
    expect(locatorLike.count).toBeUndefined();
  });
});

/** EN4 探测用：全 locator 槽位覆写同名方法（链路无关——resolveLocator
 *  命中任一槽位均取到覆写行为） */
function mockPageWithLocator(
  overrides: Partial<
    Pick<
      PlaywrightLocatorLike,
      "getAttribute" | "isEnabled" | "isEditable" | "isChecked"
    >
  >,
) {
  const { page, loc } = makeMockPage();
  for (const locator of Object.values(loc)) {
    Object.assign(locator, overrides);
  }
  return page;
}

/** EN4 探测用：page.title 覆写（title matcher 消费面） */
function mockPageWithTitle(title: string) {
  const { page } = makeMockPage();
  page.title.mockResolvedValue(title);
  return page;
}

/** PA2：outer.locator(<非 body 选择器>) 命中的「iframe」其 contentFrame()
 *  指向 inner.page——内层 mock page 结构上就是作用域（六定位方法面）。
 *  返回 contentFrame 的 mock 供断言调用次数 */
function mountFrame(
  outer: ReturnType<typeof makeMockPage>,
  inner: ReturnType<typeof makeMockPage>,
) {
  const contentFrame = vi.fn(() => inner.page);
  Object.assign(outer.loc.css, { contentFrame });
  return contentFrame;
}

/** EN4 探测用：page.url 覆写（url re: 消费面） */
function mockPageWithUrl(url: string) {
  const { page } = makeMockPage();
  page.url.mockReturnValue(url);
  return page;
}

/** 组装最小 expect 步（无 locators——按 body 回退） */
function mkExpect(
  matcher: DriverExpectStep["matcher"],
  args: DriverExpectStep["args"],
) {
  return { kind: "expect" as const, matcher, args };
}

/** 单发 expect：缺省补小 timeoutMs（负路径轮询快速走完不拖真实时间），
 * 走表后 advance 驱动 fake timers 落定（首查即中的用例不受影响） */
async function expectStepOnce(
  page: PlaywrightPageLike,
  step: DriverExpectStep,
) {
  const running = makePlaywrightDriver(page).expect({
    ...step,
    timeoutMs: step.timeoutMs ?? 200,
  });
  await vi.advanceTimersByTimeAsync(300);
  return running;
}

/** 落定记时（expectStepRejectsBeforePolling 用）：running 一落定（resolve 与
 *  reject 同记——只问何时、不问结局）就把自 startedAt 起经过的毫秒数记进
 *  clock；settled 随 running 落定即落定，不因它的拒绝而拒绝 */
function settlementClock(
  startedAt: number,
  running: Promise<unknown>,
): { clock: { afterMs: number }; settled: Promise<void> } {
  const clock = { afterMs: -1 };
  const mark = (): void => {
    clock.afterMs = Date.now() - startedAt;
  };
  return { clock, settled: running.then(mark, mark) };
}

/** 进轮询前就拒绝的 expect 步（PA 批 4c）：断言先挂、再走表——拒绝在
 *  expectStep 的预检段（expectPrecheck）即时发生，照 expectStepOnce 那样
 *  走完表才挂断言会成未处理拒绝（同组「url re: 非法表达式」用例的写法）。
 *  Task 2 的三个事件 matcher 用例与裁定 18 的空白串用例共用。走表是给误入
 *  轮询的实现收尾的：它要烧完窗才落定，红在「应拒绝却落定」而不是挂死；
 *  即时拒绝不等表——落定时假时钟走过的毫秒数必须是 0，即「不进轮询」 */
async function expectStepRejectsBeforePolling(
  page: PlaywrightPageLike,
  step: DriverExpectStep,
  message: string,
): Promise<void> {
  const startedAt = Date.now();
  const running = makePlaywrightDriver(page).expect({
    ...step,
    timeoutMs: 200,
  });
  const { clock, settled } = settlementClock(startedAt, running);
  const rejection = expect(running).rejects.toThrow(message);
  // 文案不符时 rejection 在走表期间就拒绝——先挂空处理器（未处理拒绝会让
  // 整轮 vitest 另报错误），走完表仍原样 await 它把断言失败抛给用例
  void rejection.catch(() => undefined);
  await vi.advanceTimersByTimeAsync(300);
  await settled;
  await rejection;
  expect(clock.afterMs).toBe(0);
}

// PA 批 4b Task 2 追加：act upload——文件按 { name, mimeType, buffer } 交给 setInputFiles，
// 文本按 utf8、base64 在消费端解码；空内容文件在触达页面前快速失败。
// 本组不涉及轮询窗——不挂 fake timers，直接 await。
describe("act upload（PA 批 4b）", () => {
  const csv = { name: "a.csv", mimeType: "text/csv", content: "x,y\n" };
  const png = {
    name: "p.png",
    content: Buffer.from([137, 80, 78, 71]).toString("base64"),
    contentBase64: true as const,
  };
  const uploadStepOf = (
    files: UitestUploadFile[],
    extra: Record<string, unknown> = {},
  ): DriverActStep =>
    ({
      kind: "act",
      action: "upload",
      locators: [{ by: "testId", id: "files" }],
      files,
      ...extra,
    }) as DriverActStep;

  it("文本与 base64 各一个文件 → setInputFiles 收到两个 payload，base64 的 buffer 逐字节还原", async () => {
    const { page, loc } = makeMockPage();
    await makePlaywrightDriver(page).act(uploadStepOf([csv, png]));
    expect(loc.testId.setInputFiles).toHaveBeenCalledTimes(1);
    expect(loc.testId.setInputFiles).toHaveBeenCalledWith([
      {
        name: "a.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("x,y\n", "utf8"),
      },
      { name: "p.png", buffer: Buffer.from([137, 80, 78, 71]) },
    ]);
  });

  it("不给 mimeType 的文件不带 mimeType 键", async () => {
    const { page, loc } = makeMockPage();
    await makePlaywrightDriver(page).act(
      uploadStepOf([{ name: "b.txt", content: "hi" }]),
    );
    expect(loc.testId.setInputFiles).toHaveBeenCalledWith([
      { name: "b.txt", buffer: Buffer.from("hi") },
    ]);
    // toHaveBeenCalledWith 视「值为 undefined 的键」与「没有该键」相等——
    // 「不带 mimeType 键」须另按调用实参严格比对（mock.calls 三层：
    // 调用 → 实参 → 文件列表）
    expect(loc.testId.setInputFiles.mock.calls).toStrictEqual([
      [[{ name: "b.txt", buffer: Buffer.from("hi") }]],
    ]);
  });

  it("带 frames：在 frame 作用域内解析并上传", async () => {
    // 装配照「act drag 带 frames」——level 与 frame 作用域 describe 的同名
    // 常量同值（那边是 describe 块内常量，这里取不到）
    const level: FramePath = [[{ by: "css", selector: "#outer" }]];
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    await makePlaywrightDriver(top.page).act(
      uploadStepOf([csv], { frames: level }),
    );
    expect(inner.loc.testId.setInputFiles).toHaveBeenCalledTimes(1);
    expect(top.loc.testId.setInputFiles).not.toHaveBeenCalled();
  });

  it("files 缺省或空数组 → 抛「upload 步没有文件」，不调 setInputFiles", async () => {
    const { page, loc } = makeMockPage();
    const driver = makePlaywrightDriver(page);
    await expect(driver.act(uploadStepOf([]))).rejects.toThrow(
      "upload 步没有文件",
    );
    // files 缺省：连键都没有（未经 schema 的步骤直达驱动时的形态）
    const noFiles: DriverActStep = {
      kind: "act",
      action: "upload",
      locators: [{ by: "testId", id: "files" }],
    };
    await expect(driver.act(noFiles)).rejects.toThrow("upload 步没有文件");
    expect(loc.testId.setInputFiles).not.toHaveBeenCalled();
  });

  it("某个文件内容为空 → 抛错指名第几个文件与文件名，不调 setInputFiles", async () => {
    const { page, loc } = makeMockPage();
    // 空内容排在第二个——序号与文件名都得指名对，且不因第一个文件合法而放行
    const running = makePlaywrightDriver(page).act(
      uploadStepOf([csv, { name: "c.txt", content: "" }]),
    );
    await expect(running).rejects.toThrow(
      "upload 的第 2 个上传文件「c.txt」内容为空——录制来的上传步须先在编辑器里补上内容",
    );
    expect(loc.testId.setInputFiles).not.toHaveBeenCalled();
  });
});

describe("matcher 扩充探测（EN4）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("attr 按属性名取值比对", async () => {
    const page = mockPageWithLocator({ getAttribute: async () => "x-1" });
    const r = await expectStepOnce(page, {
      kind: "expect",
      matcher: "attr",
      locators: [{ by: "testId", id: "a" }],
      args: { name: "data-id", value: "x-1" },
    });
    expect(r.passed).toBe(true);
  });

  it("attr 缺 value 时只验存在性", async () => {
    const page = mockPageWithLocator({ getAttribute: async () => null });
    const r = await expectStepOnce(page, {
      kind: "expect",
      matcher: "attr",
      locators: [{ by: "css", selector: "#a" }],
      args: { name: "data-x" },
    });
    expect(r.passed).toBe(false);
  });

  it("enabled/editable/checked 布尔探测", async () => {
    const page = mockPageWithLocator({
      isEnabled: async () => true,
      isEditable: async () => false,
      isChecked: async () => true,
    });
    expect((await expectStepOnce(page, mkExpect("enabled", {}))).passed).toBe(
      true,
    );
    expect((await expectStepOnce(page, mkExpect("editable", {}))).passed).toBe(
      false,
    );
    expect((await expectStepOnce(page, mkExpect("checked", {}))).passed).toBe(
      true,
    );
  });

  it("title 探测 page.title 含期望", async () => {
    const page = mockPageWithTitle("控制台 - 天枢");
    expect(
      (
        await expectStepOnce(page, {
          kind: "expect",
          matcher: "title",
          args: { text: "天枢" },
        })
      ).passed,
    ).toBe(true);
  });

  it("url re: 前缀正则", async () => {
    const page = mockPageWithUrl("https://x.app/module/ai/graphs/42");
    const r = await expectStepOnce(page, {
      kind: "expect",
      matcher: "url",
      args: { contains: "re:graphs/\\d+" },
    });
    expect(r.passed).toBe(true);
  });

  it("url re: 非法表达式 → 前置预编译快速抛错（不进轮询）", async () => {
    const page = mockPageWithUrl("https://example.com/");
    // 断言先挂再走表——拒绝即时发生，迟挂会成未处理拒绝
    const rejection = expect(
      makePlaywrightDriver(page).expect({
        kind: "expect",
        matcher: "url",
        args: { contains: "re:([unclosed" },
        timeoutMs: 200,
      }),
    ).rejects.toThrow(/非法/);
    await rejection;
    expect(page.url).not.toHaveBeenCalled();
  });

  // PA 批 4c Task 2 追加：expect 的两个事件 matcher——缺必需参数、替身缺记录面
  // 都在进轮询前快速抛错（记录面接线前的契约形态：一律按缺面抛）
  it("matcher dialog 缺 args.text → 快速抛『断言缺少参数：matcher dialog 需要 args.text』", async () => {
    const { page } = makeMockPage();
    await expectStepRejectsBeforePolling(
      page,
      mkExpect("dialog", {}),
      "断言缺少参数：matcher dialog 需要 args.text",
    );
  });

  it("matcher dialog：替身 page 没有对话框记录面 → 快速抛『当前驱动不支持 dialog 断言（需对话框记录面）』，不进轮询", async () => {
    const { page } = makeMockPage();
    await expectStepRejectsBeforePolling(
      page,
      mkExpect("dialog", { text: "x" }),
      "当前驱动不支持 dialog 断言（需对话框记录面）",
    );
  });

  it("matcher download：替身 page 没有下载记录面 → 快速抛『当前驱动不支持 download 断言（需下载记录面）』，不进轮询", async () => {
    const { page } = makeMockPage();
    await expectStepRejectsBeforePolling(
      page,
      mkExpect("download", {}),
      "当前驱动不支持 download 断言（需下载记录面）",
    );
  });
});

/** EN4 wait 扩展用：无 waitForLoadState 的基础 mock page（可选方法替身
 * 不实现是合法态——真身 Playwright Page 有，缺省即走不支持路径） */
function mockPageBasic() {
  return makeMockPage().page;
}

/** EN4 wait 扩展用：mock page 加 waitForLoadState（networkidle 消费面） */
function mockPageWithWaitForLoadState(
  impl: (state: "networkidle", opts?: { timeout?: number }) => Promise<void>,
) {
  const page: PlaywrightPageLike = mockPageBasic();
  page.waitForLoadState = vi.fn(impl);
  return page;
}

/** 单发 wait：直调即落定（新两态不轮询——networkidle 直转发，两拒绝态
 * 构造即抛，无需 fake timers 走表；同步挂断言无未处理拒绝窗口） */
function waitStepOnce(page: PlaywrightPageLike, step: DriverWaitStep) {
  return makePlaywrightDriver(page).wait(step);
}

describe("wait 扩展（EN4）", () => {
  it("networkidle 转发 waitForLoadState", async () => {
    // opts 注解随接口可选形（driver 恒传 timeout，断言 toEqual 见证）
    const calls: Array<[string, { timeout?: number }]> = [];
    const page = mockPageWithWaitForLoadState(async (state, opts) => {
      calls.push([state, opts!]);
    });
    await waitStepOnce(page, {
      kind: "wait",
      for: "networkidle",
      timeoutMs: 5000,
    });
    expect(calls).toEqual([["networkidle", { timeout: 5000 }]]);
  });
  it("驱动不支持 networkidle → 明确抛错", async () => {
    const page = mockPageBasic(); // 无 waitForLoadState
    await expect(
      waitStepOnce(page, { kind: "wait", for: "networkidle" }),
    ).rejects.toThrow(/不支持 networkidle/);
  });
  it("netMock 态：替身无网络记录面 → 快速抛错指名（批 2 真执行后降级路径）", async () => {
    const page = mockPageBasic(); // 无 on —— network 键不落
    await expect(
      waitStepOnce(page, {
        kind: "wait",
        for: "netMock",
        urlPattern: "https://x/**",
      }),
    ).rejects.toThrow(/不支持 netMock 等待（需网络记录面）/);
  });
});

/** EN9 网络记录面用：request 事件载（url()/method() 同步面） */
function fakeRequest(url: string, method: string) {
  return { url: () => url, method: () => method };
}

/** EN9 网络记录面用：requestfinished 事件载（response() async 配对面） */
function fakeFinished(url: string, status: number) {
  return {
    url: () => url,
    response: async () => ({ status: () => status }),
  };
}

/** 给替身 page 挂 on 面（事件登记进表，emit 派发——模拟真 page.on）：
 *  EN9 的 pageWithNetworkEvents 与 PA 批 4c 的 pageWithPageEvents 共用的
 *  事件表脚手架，只有底座页与返回形状不同 */
function attachEventTable(page: Pick<PlaywrightPageLike, "on">) {
  const listeners = new Map<string, ((arg: unknown) => void)[]>();
  page.on = (event: string, handler: (arg: unknown) => void) => {
    const list = listeners.get(event) ?? [];
    list.push(handler);
    listeners.set(event, list);
  };
  return {
    emit(event: string, arg: unknown) {
      for (const h of listeners.get(event) ?? []) h(arg);
    },
  };
}

/** EN9 网络记录面用：mock page 加 on（事件 registry 分发，模拟真 page.on） */
function pageWithNetworkEvents() {
  const page: PlaywrightPageLike = mockPageBasic();
  const { emit } = attachEventTable(page);
  return { page, emit };
}

describe("网络记录面（EN9）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("page.on 挂接后 request/finished 配对补 status 与 durationMs", async () => {
    const ctx = pageWithNetworkEvents();
    const driver = makePlaywrightDriver(ctx.page);
    ctx.emit("request", fakeRequest("https://a.com/x", "GET"));
    // finished handler 内 await response()（async 配对）——emit 后须
    // await flush microtask 再断言
    ctx.emit("requestfinished", fakeFinished("https://a.com/x", 200));
    await Promise.resolve();
    await Promise.resolve();
    const snap = driver.network!();
    expect(snap).toHaveLength(1);
    expect(snap[0]).toMatchObject({
      url: "https://a.com/x",
      method: "GET",
      status: 200,
    });
    expect(snap[0]!.durationMs).toBeGreaterThanOrEqual(0);
    // network() 每次调用返回快照副本——活缓冲引用不外泄
    expect(driver.network!()).not.toBe(snap);
  });

  it("requestfailed 条目 status 缺席（spec status? 语义）", () => {
    const ctx = pageWithNetworkEvents();
    const driver = makePlaywrightDriver(ctx.page);
    ctx.emit("request", fakeRequest("https://a.com/y", "POST"));
    ctx.emit("requestfailed", { url: () => "https://a.com/y" });
    const snap = driver.network!();
    expect(snap).toHaveLength(1);
    expect(snap[0]).toMatchObject({ url: "https://a.com/y", method: "POST" });
    expect(snap[0]!.status).toBeUndefined();
    expect(snap[0]!.durationMs).toBeUndefined();
  });

  it("环形缓冲 500 上限（501 条时首条被挤出的）", () => {
    const ctx = pageWithNetworkEvents();
    const driver = makePlaywrightDriver(ctx.page);
    for (let i = 1; i <= 501; i++) {
      ctx.emit("request", fakeRequest(`https://a.com/n/${i}`, "GET"));
    }
    const snap = driver.network!();
    expect(snap).toHaveLength(500);
    expect(snap[0]!.url).toBe("https://a.com/n/2");
    expect(snap[499]!.url).toBe("https://a.com/n/501");
  });

  it("wait netMock：响应到达达 times 缺省 1 通过", async () => {
    const ctx = pageWithNetworkEvents();
    const driver = makePlaywrightDriver(ctx.page);
    // 等待途中（150ms）响应才到达——验证轮询窗内捞起，非首查即中
    setTimeout(() => {
      ctx.emit("request", fakeRequest("https://a.com/api/x", "GET"));
      ctx.emit("requestfinished", fakeFinished("https://a.com/api/x", 200));
    }, 150);
    const running = driver.wait({
      kind: "wait",
      for: "netMock",
      urlPattern: "https://a.com/api/x",
      timeoutMs: 500,
    });
    await vi.advanceTimersByTimeAsync(600);
    await running; // resolve 即通过（不抛）
  });

  it("wait netMock：超时 failed 指名（timeoutMs 兜底）", async () => {
    const ctx = pageWithNetworkEvents();
    const driver = makePlaywrightDriver(ctx.page);
    // 无事件 → 窗尽抛超时，文案含 pattern 与需命中次数
    const rejection = expect(
      driver.wait({
        kind: "wait",
        for: "netMock",
        urlPattern: "https://a.com/api/x",
        timeoutMs: 200,
      }),
    ).rejects.toThrow(
      "等待网络响应超时（200ms，pattern=https://a.com/api/x，需命中 1 次）",
    );
    await vi.advanceTimersByTimeAsync(300);
    await rejection;
  });

  it("wait netMock：driver 无 network 面 → 快速 failed 指名（裁定 3）", async () => {
    const page = mockPageBasic(); // 无 on —— network 键不落（undefined）
    const driver = makePlaywrightDriver(page);
    expect(driver.network).toBeUndefined();
    await expect(
      driver.wait({
        kind: "wait",
        for: "netMock",
        urlPattern: "https://x/**",
      }),
    ).rejects.toThrow("当前驱动不支持 netMock 等待（需网络记录面）");
  });

  it("wait netMock times=2：单次到达不放行", async () => {
    const ctx = pageWithNetworkEvents();
    const driver = makePlaywrightDriver(ctx.page);
    ctx.emit("request", fakeRequest("https://a.com/api/x", "GET"));
    ctx.emit("requestfinished", fakeFinished("https://a.com/api/x", 200));
    await Promise.resolve();
    await Promise.resolve(); // 配对补 status 落定后再起等待
    const rejection = expect(
      driver.wait({
        kind: "wait",
        for: "netMock",
        urlPattern: "https://a.com/api/x",
        times: 2,
        timeoutMs: 200,
      }),
    ).rejects.toThrow("需命中 2 次");
    await vi.advanceTimersByTimeAsync(300);
    await rejection;
  });
});

/** EN7 applyNetMocks 用：route registry 替身 page——记录注册的 pattern 与
 * handler，测试侧直调 handler 回放请求（不依赖真 page.route 的 URL 分发） */
function pageWithRoute() {
  const routes: {
    pattern: RegExp | string;
    handler: (route: UitestRouteLike) => Promise<void>;
  }[] = [];
  const page: PlaywrightPageLike = mockPageBasic();
  (page as { route?: unknown }).route = async (
    pattern: RegExp | string,
    handler: (route: UitestRouteLike) => Promise<void>,
  ) => {
    routes.push({ pattern, handler });
  };
  return { page, routes };
}

/** EN7 applyNetMocks 用：RouteLike 替身——单请求回放（method/url 可参给），
 * 记录 fulfill/abort/fallback 调用形状（结构参照 UitestRouteLike） */
function routeStub(method = "GET", url = "https://a.com/api/x") {
  type FulfillOpts = Parameters<UitestRouteLike["fulfill"]>[0];
  const calls: { fulfill?: FulfillOpts; abort?: string; fallback?: true }[] =
    [];
  const route: UitestRouteLike = {
    request: () => ({ method: () => method, url: () => url }),
    fulfill: async (options) => {
      calls.push({ fulfill: options });
    },
    abort: async (errorCode) => {
      calls.push({ abort: errorCode });
    },
    fallback: async () => {
      calls.push({ fallback: true });
    },
  };
  return { route, calls };
}

/** 单发 applyNetMocks：注册即落替身 route registry（真分发由 handler 直调回放） */
function applyMocksOnce(page: PlaywrightPageLike, mocks: UitestNetMock[]) {
  return makePlaywrightDriver(page).applyNetMocks!(mocks);
}

describe("applyNetMocks（EN7）", () => {
  it("respond：注册 route 且 fulfill 带 status/body", async () => {
    const { page, routes } = pageWithRoute();
    await applyMocksOnce(page, [
      { urlPattern: "**/api/x", respond: { status: 200, body: "hi" } },
    ]);
    expect(routes).toHaveLength(1);
    // pattern 经 globToRegExp——RegExp 形态且 ** 跨路径段锚定全匹配
    expect(routes[0]!.pattern).toBeInstanceOf(RegExp);
    expect((routes[0]!.pattern as RegExp).test("https://a.com/api/x")).toBe(
      true,
    );
    const stub = routeStub("GET", "https://a.com/api/x");
    await routes[0]!.handler(stub.route);
    expect(stub.calls).toEqual([{ fulfill: { status: 200, body: "hi" } }]);
  });

  it("method 不匹配 fallback 放行", async () => {
    const { page, routes } = pageWithRoute();
    await applyMocksOnce(page, [
      {
        urlPattern: "**/api/x",
        method: "POST",
        respond: { status: 200, body: "" },
      },
    ]);
    const stub = routeStub("GET", "https://a.com/api/x");
    await routes[0]!.handler(stub.route);
    expect(stub.calls).toEqual([{ fallback: true }]);
  });

  it("times 命中 N 次后失效（超次 fallback）", async () => {
    const { page, routes } = pageWithRoute();
    await applyMocksOnce(page, [
      { urlPattern: "**/api/x", respond: { status: 200, body: "" }, times: 2 },
    ]);
    const first = routeStub();
    const second = routeStub();
    const third = routeStub();
    await routes[0]!.handler(first.route);
    await routes[0]!.handler(second.route);
    await routes[0]!.handler(third.route);
    expect(first.calls).toEqual([{ fulfill: { status: 200, body: "" } }]);
    expect(second.calls).toEqual([{ fulfill: { status: 200, body: "" } }]);
    expect(third.calls).toEqual([{ fallback: true }]);
  });

  it("method×times 组合：method 不匹配不消耗 times 额度（检查序锚，变异证伪）", async () => {
    const { page, routes } = pageWithRoute();
    await applyMocksOnce(page, [
      {
        urlPattern: "**/api/x",
        method: "POST",
        times: 1,
        respond: { status: 200, body: "ok" },
      },
    ]);
    // 回放序：GET（不匹配）→ POST（首次命中）→ POST（超 times 次）
    const mismatch = routeStub("GET", "https://a.com/api/x");
    await routes[0]!.handler(mismatch.route);
    const hit = routeStub("POST", "https://a.com/api/x");
    await routes[0]!.handler(hit.route);
    const over = routeStub("POST", "https://a.com/api/x");
    await routes[0]!.handler(over.route);
    // GET 不匹配 → fallback 且额度未消耗；POST 首次 → fulfill；POST 超次 → fallback
    expect(mismatch.calls).toEqual([{ fallback: true }]);
    expect(hit.calls).toEqual([{ fulfill: { status: 200, body: "ok" } }]);
    expect(over.calls).toEqual([{ fallback: true }]);
    // 时序汇总：fulfill 恰 1 次、fallback 恰 2 次，顺序 fallback→fulfill→fallback
    const sequence = [mismatch, hit, over].flatMap((s) =>
      s.calls.map((c) => (c.fulfill !== undefined ? "fulfill" : "fallback")),
    );
    expect(sequence).toEqual(["fallback", "fulfill", "fallback"]);
  });

  it("delayMs 延迟后 fulfill（耗时断言 ≥delayMs）", async () => {
    const { page, routes } = pageWithRoute();
    await applyMocksOnce(page, [
      {
        urlPattern: "**/api/x",
        respond: { status: 200, body: "", delayMs: 50 },
      },
    ]);
    const stub = routeStub();
    const startedAt = Date.now();
    await routes[0]!.handler(stub.route);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(50);
    expect(stub.calls).toEqual([{ fulfill: { status: 200, body: "" } }]);
  });

  it("abort 四值映射（裁定 1）：connectionrefused/connectionreset→abort 同名；timeout→abort('timedout')；notfound→fulfill 404", async () => {
    const { page, routes } = pageWithRoute();
    await applyMocksOnce(page, [
      { urlPattern: "**/a", abort: "connectionrefused" },
      { urlPattern: "**/b", abort: "connectionreset" },
      { urlPattern: "**/c", abort: "timeout" },
      { urlPattern: "**/d", abort: "notfound" },
    ]);
    expect(routes).toHaveLength(4);
    const refused = routeStub("GET", "https://a.com/a");
    await routes[0]!.handler(refused.route);
    expect(refused.calls).toEqual([{ abort: "connectionrefused" }]);
    const reset = routeStub("GET", "https://a.com/b");
    await routes[1]!.handler(reset.route);
    expect(reset.calls).toEqual([{ abort: "connectionreset" }]);
    const timedOut = routeStub("GET", "https://a.com/c");
    await routes[2]!.handler(timedOut.route);
    expect(timedOut.calls).toEqual([{ abort: "timedout" }]);
    const notFound = routeStub("GET", "https://a.com/d");
    await routes[3]!.handler(notFound.route);
    expect(notFound.calls).toEqual([
      { fulfill: { status: 404, body: "", contentType: "text/plain" } },
    ]);
  });

  it("bodyBase64=true → fulfill body 为 Buffer 且内容等于解码值（fulfill 无 encoding 键——Task 0 修正）", async () => {
    const { page, routes } = pageWithRoute();
    // PNG 魔数八字节——非 UTF-8 文本，逼真走 Buffer 通道
    const expected = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    await applyMocksOnce(page, [
      {
        urlPattern: "**/api/x",
        respond: {
          status: 200,
          body: expected.toString("base64"),
          bodyBase64: true,
        },
      },
    ]);
    const stub = routeStub();
    await routes[0]!.handler(stub.route);
    const opts = stub.calls[0]!.fulfill!;
    // fulfill 选项无 encoding 键（playwright-core 1.65.1 实测——仅 body 通道）
    expect(Object.hasOwn(opts, "encoding")).toBe(false);
    expect(Buffer.isBuffer(opts.body)).toBe(true);
    expect((opts.body as Buffer).equals(expected)).toBe(true);
  });

  it("headers 透传 fulfill（含 content-type 时原样透传，不做合并）", async () => {
    const { page, routes } = pageWithRoute();
    const headers = { "content-type": "application/json", "x-custom": "1" };
    await applyMocksOnce(page, [
      { urlPattern: "**/api/x", respond: { status: 200, headers } },
    ]);
    const stub = routeStub();
    await routes[0]!.handler(stub.route);
    expect(stub.calls).toEqual([{ fulfill: { status: 200, headers } }]);
  });

  it("page 无 route 面 → applyNetMocks 抛错指名（真身缺能力）", async () => {
    const page = mockPageBasic(); // 无 route——方法恒在，调用即指名
    const driver = makePlaywrightDriver(page);
    await expect(
      driver.applyNetMocks!([
        { urlPattern: "**/api/x", respond: { status: 200, body: "" } },
      ]),
    ).rejects.toThrow("当前驱动不支持网络桩（需真实 Playwright 页面）");
  });
});

// EN11（工程版批 3 Task 3）：ariaSnapshot 接线面——替身 page 有 ariaSnapshot
// 则 driver 落键（真身 options.timeout 缺省 0=无超时，接线显式 5000ms——
// 失败步补捕不得挂死；超 16KB 截断加标注尾，与会话 snapshot 工具先例一
// 致）；替身 page 无此面则 driver 不落键（undefined = 无捕获面，runner
// 失败步跳过——零行为变化）。无轮询无定时器，真定时器直跑。
describe("ariaSnapshot 接线（EN11）", () => {
  it("makePlaywrightDriver 接线真身 page.ariaSnapshot（截 16KB 超长输入）", async () => {
    const calls: Array<{ timeout?: number } | undefined> = [];
    const page: PlaywrightPageLike = mockPageBasic();
    page.ariaSnapshot = async (options?: { timeout?: number }) => {
      calls.push(options);
      return "a".repeat(16_384 + 10);
    };
    const driver = makePlaywrightDriver(page);
    // 超长 → 截 16384 + 截断标注尾；透传显式 timeout（真身缺省 0 无超时）
    const truncated = await driver.ariaSnapshot!();
    expect(calls).toEqual([{ timeout: 5000 }]);
    expect(truncated.length).toBe(16_384 + "\n…（截断）".length);
    expect(truncated.endsWith("\n…（截断）")).toBe(true);
    expect(truncated.startsWith("a".repeat(100))).toBe(true);
    // 不超长 → 原样返回不截
    page.ariaSnapshot = async () => "short";
    expect(await driver.ariaSnapshot!()).toBe("short");
    // 替身 page 无 ariaSnapshot 面 → driver 不落键（runner 判 undefined 跳过）
    const bare = makePlaywrightDriver(mockPageBasic());
    expect(bare.ariaSnapshot).toBeUndefined();
  });
});

// EN12（工程版批 4 Task 2）：元素级截图与 mask 定位框两 driver 面——
// locatorScreenshot（resolveLocator 命中后 locator.screenshot 无参调用；
// 替身 locator 无此面指名 throw——可选成员缺省合法态）/ locatorRects
// （逐链 boundingBox 页面坐标按序返回；null 框=不可见或未挂载指名
// throw，无 boundingBox 面同指名——涂色语义不容含糊）。两方法恒在
// （照 applyNetMocks「能力缺失内层快速抛错」先例），无轮询无定时器，
// 真定时器直跑（同 ariaSnapshot describe 口径）。
describe("locatorScreenshot/locatorRects 接线（EN12 批 4）", () => {
  it("locatorScreenshot：resolveLocator 命中后 locator.screenshot() 无参调用返回 Buffer", async () => {
    const { page, loc } = makeMockPage();
    const shot = vi.fn(async () => Buffer.from("el-png"));
    Object.assign(loc.testId, { screenshot: shot });
    const driver = makePlaywrightDriver(page);
    const buf = await driver.locatorScreenshot!([{ by: "testId", id: "card" }]);
    expect(buf).toEqual(Buffer.from("el-png"));
    expect(shot).toHaveBeenCalledWith(); // 无参调用（options 缺省）
  });

  it("locatorScreenshot：locator 无 screenshot 面 → throw 指名", async () => {
    const { page } = makeMockPage(); // locator 替身不带 screenshot（缺省合法）
    const driver = makePlaywrightDriver(page);
    await expect(
      driver.locatorScreenshot!([{ by: "testId", id: "card" }]),
    ).rejects.toThrow(/元素级截图/);
  });

  it("locatorRects：逐链 boundingBox 页面坐标按序返回", async () => {
    const { page, loc } = makeMockPage();
    const boxA = { x: 10, y: 20, width: 100, height: 50 };
    const boxB = { x: 0, y: 5, width: 1280, height: 720 };
    Object.assign(loc.testId, { boundingBox: vi.fn(async () => boxA) });
    Object.assign(loc.css, { boundingBox: vi.fn(async () => boxB) });
    const driver = makePlaywrightDriver(page);
    const rects = await driver.locatorRects!([
      [{ by: "testId", id: "card" }],
      [{ by: "css", selector: ".wide" }],
    ]);
    expect(rects).toEqual([boxA, boxB]);
  });

  it("locatorRects：boundingBox null（不可见/未挂载）→ throw 指名", async () => {
    const { page, loc } = makeMockPage();
    Object.assign(loc.testId, { boundingBox: vi.fn(async () => null) });
    const driver = makePlaywrightDriver(page);
    await expect(
      driver.locatorRects!([[{ by: "testId", id: "ghost" }]]),
    ).rejects.toThrow(/不可见或未挂载/);
  });

  it("locatorRects：locator 无 boundingBox 面 → throw 指名（能力缺失）", async () => {
    const { page } = makeMockPage(); // locator 替身不带 boundingBox（缺省合法）
    const driver = makePlaywrightDriver(page);
    await expect(
      driver.locatorRects!([[{ by: "testId", id: "card" }]]),
    ).rejects.toThrow(/不支持定位框/);
  });
});

// PA2 批 2：frame 作用域——resolveScope 逐层 contentFrame()；三类永久性
// 错误（驱动不支持/层命中不唯一/层不是 iframe）立即上抛、不进轮询，层未
// 命中是普通的「定位链未命中」；四个执行面、元素级截图、失败步补捕都在
// 作用域内解析；无 frames 时调用形状与此前逐字一致。fake timers 控轮询。
describe("frame 作用域（PA2 批 2）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const level: FramePath = [[{ by: "css", selector: "#outer" }]];

  it("resolveScope：frames 缺省/空数组 → 返回 page 本身，零定位调用", async () => {
    const { page } = makeMockPage();
    await expect(resolveScope(page)).resolves.toBe(page);
    await expect(resolveScope(page, [])).resolves.toBe(page);
    expect(page.locator).not.toHaveBeenCalled();
  });

  it("resolveScope：两层嵌套——逐层 resolveLocator + contentFrame，返回最内层；每层首查一次 body", async () => {
    const top = makeMockPage();
    const mid = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, mid);
    mountFrame(mid, inner);
    const scope = await resolveScope(top.page, [
      [{ by: "css", selector: "#outer" }],
      [{ by: "css", selector: "#nested" }],
    ]);
    expect(scope).toBe(inner.page);
    expect(top.page.locator).toHaveBeenCalledWith("#outer");
    expect(mid.page.locator).toHaveBeenCalledWith("#nested");
    expect(mid.loc.body.count).toHaveBeenCalledTimes(1);
    expect(inner.loc.body.count).toHaveBeenCalledTimes(1);
  });

  it("resolveScope：某层未命中 → 抛「定位链未命中」（iframe 尚未渲染的轮询中间态）", async () => {
    const top = makeMockPage();
    mountFrame(top, makeMockPage());
    top.loc.css.count.mockResolvedValue(0);
    await expect(resolveScope(top.page, level)).rejects.toThrow(
      /^定位链未命中$/,
    );
  });

  it("resolveScope：替身 locator 缺 contentFrame → 抛「当前驱动不支持 frame 定位」", async () => {
    const { page } = makeMockPage();
    await expect(resolveScope(page, level)).rejects.toThrow(
      "当前驱动不支持 frame 定位（需真实 Playwright 页面）",
    );
  });

  it("resolveScope：某层命中 2 个 → 抛指名层号与个数，不进 contentFrame", async () => {
    const top = makeMockPage();
    const contentFrame = mountFrame(top, makeMockPage());
    top.loc.css.count.mockResolvedValue(2);
    await expect(resolveScope(top.page, level)).rejects.toThrow(
      "frame 路径第 1 层命中 2 个元素（strict mode violation：须唯一）——请细化该层定位链（如 css :nth-of-type）",
    );
    expect(contentFrame).not.toHaveBeenCalled();
  });

  it("resolveScope：层元素不是 iframe（进入后首查抛错）→ 抛「无法进入」并带原因", async () => {
    const top = makeMockPage();
    const mid = makeMockPage();
    mountFrame(top, mid);
    mid.loc.body.count.mockRejectedValue(
      new Error(
        'Selector "#main" resolved to <div id="main">主页面</div>, <iframe> was expected',
      ),
    );
    await expect(resolveScope(top.page, level)).rejects.toThrow(
      "frame 路径第 1 层无法进入（须指向 iframe 元素）——",
    );
  });

  it("act 带 frames：在内层 scope 解析并执行，外层 locator 不被触达", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    const driver = makePlaywrightDriver(top.page);
    await driver.act({
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#btn" }],
      frames: level,
    });
    expect(inner.loc.css.click).toHaveBeenCalledTimes(1);
    expect(top.loc.css.click).not.toHaveBeenCalled();
  });

  it("act 带 frames：iframe 窗内延迟出现——前几轮未命中后出现，照常在内层执行", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    top.loc.css.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValue(1);
    const driver = makePlaywrightDriver(top.page);
    const running = driver.act({
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#btn" }],
      frames: level,
      timeoutMs: 500,
    });
    await vi.advanceTimersByTimeAsync(250);
    await running;
    expect(inner.loc.css.click).toHaveBeenCalledTimes(1);
  });

  it("act 带 frames：路径不唯一 → 首轮即拒绝，不消耗轮询窗", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    top.loc.css.count.mockResolvedValue(2);
    const driver = makePlaywrightDriver(top.page);
    const running = driver.act({
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#btn" }],
      frames: level,
    });
    const rejection = expect(running).rejects.toThrow(
      "frame 路径第 1 层命中 2 个元素",
    );
    await vi.advanceTimersByTimeAsync(0);
    await rejection;
    // 缺省窗 10s——若被轮询吞掉，这里会推进出上百次 count
    await vi.advanceTimersByTimeAsync(10_000);
    expect(top.loc.css.count).toHaveBeenCalledTimes(2);
    expect(inner.loc.css.click).not.toHaveBeenCalled();
  });

  it("act 带 frames：层元素不是 iframe → 立即拒绝「无法进入」", async () => {
    const top = makeMockPage();
    const mid = makeMockPage();
    mountFrame(top, mid);
    mid.loc.body.count.mockRejectedValue(new Error("<iframe> was expected"));
    const driver = makePlaywrightDriver(top.page);
    const rejection = expect(
      driver.act({
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "#btn" }],
        frames: level,
      }),
    ).rejects.toThrow("frame 路径第 1 层无法进入");
    await vi.advanceTimersByTimeAsync(0);
    await rejection;
  });

  it("act drag 带 frames：源与目标都在该 frame 内解析（目标与源同 frame）", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    await makePlaywrightDriver(top.page).act({
      kind: "act",
      action: "drag",
      locators: [{ by: "testId", id: "item" }],
      to: [{ by: "css", selector: "#bin" }],
      frames: level,
    });
    expect(inner.loc.testId.dragTo).toHaveBeenCalledWith(inner.loc.css);
    expect(top.loc.testId.dragTo).not.toHaveBeenCalled();
  });

  it("act drag 带 frames：frame 窗内晚出现——每轮重新解析作用域，出现后执行", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    top.loc.css.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValue(1);
    const running = makePlaywrightDriver(top.page).act({
      kind: "act",
      action: "drag",
      locators: [{ by: "testId", id: "item" }],
      to: [{ by: "css", selector: "#bin" }],
      frames: level,
      timeoutMs: 500,
    });
    await vi.advanceTimersByTimeAsync(250);
    await running;
    expect(inner.loc.testId.dragTo).toHaveBeenCalledWith(inner.loc.css);
  });

  it("act drag 带 frames：路径不唯一 → 首轮即拒绝，不消耗轮询窗", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    top.loc.css.count.mockResolvedValue(2);
    const running = makePlaywrightDriver(top.page).act({
      kind: "act",
      action: "drag",
      locators: [{ by: "testId", id: "item" }],
      to: [{ by: "css", selector: "#bin" }],
      frames: level,
    });
    const rejection = expect(running).rejects.toThrow(
      "frame 路径第 1 层命中 2 个元素",
    );
    // 缺省窗 10s——若被轮询吞掉，窗尽才拒绝，且这里会推进出上百次 count
    await vi.advanceTimersByTimeAsync(10_000);
    await rejection;
    expect(top.loc.css.count).toHaveBeenCalledTimes(2);
    expect(inner.loc.testId.dragTo).not.toHaveBeenCalled();
  });

  it("expect text 带 frames：读内层 locator；url 带 frames 不触达 frame 解析", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    const contentFrame = mountFrame(top, inner);
    inner.loc.css.innerText.mockResolvedValue("框内文本");
    const driver = makePlaywrightDriver(top.page);
    await expect(
      driver.expect({
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "#t" }],
        args: { text: "框内" },
        frames: level,
      }),
    ).resolves.toEqual({ passed: true, diff: "" });
    expect(top.loc.css.innerText).not.toHaveBeenCalled();
    await expect(
      driver.expect({
        kind: "expect",
        matcher: "url",
        args: { contains: "example" },
        frames: level,
      }),
    ).resolves.toMatchObject({ passed: true });
    expect(contentFrame).toHaveBeenCalledTimes(1);
  });

  it("expect count 带 frames：frame 路径层未命中 → 仍按「定位失败」计，不记成框内 0 个", async () => {
    const top = makeMockPage();
    mountFrame(top, makeMockPage());
    top.loc.css.count.mockResolvedValue(0);
    const driver = makePlaywrightDriver(top.page);
    const running = driver.expect({
      kind: "expect",
      matcher: "count",
      locators: [{ by: "css", selector: "#gone" }],
      frames: level,
      args: { expected: 0 },
      timeoutMs: 200,
    });
    await vi.advanceTimersByTimeAsync(300);
    const result = await running;
    expect(result.passed).toBe(false);
    expect(result.diff).toBe("定位失败：定位链未命中");
  });

  it("expect count 带 frames：frame 命中、框内定位链未命中、expected=0 → 通过（框内 0 个）", async () => {
    const top = makeMockPage();
    const mid = makeMockPage();
    mountFrame(top, mid);
    mid.loc.css.count.mockResolvedValue(0);
    const driver = makePlaywrightDriver(top.page);
    const running = driver.expect({
      kind: "expect",
      matcher: "count",
      locators: [{ by: "css", selector: "#gone" }],
      frames: level,
      args: { expected: 0 },
      timeoutMs: 200,
    });
    await vi.advanceTimersByTimeAsync(300);
    const result = await running;
    expect(result).toEqual({ passed: true, diff: "" });
    expect(mid.loc.css.count).toHaveBeenCalledTimes(1);
  });

  it("expect 带 frames：路径永久性错误 → driver.expect 拒绝（不返回未通过，not 反转无从发生）", async () => {
    const top = makeMockPage();
    mountFrame(top, makeMockPage());
    top.loc.css.count.mockResolvedValue(2);
    const driver = makePlaywrightDriver(top.page);
    const rejection = expect(
      driver.expect({
        kind: "expect",
        matcher: "visible",
        locators: [{ by: "css", selector: "#x" }],
        frames: level,
        args: {},
        not: true,
      }),
    ).rejects.toThrow("frame 路径第 1 层命中 2 个元素");
    await vi.advanceTimersByTimeAsync(0);
    await rejection;
  });

  it("expect text 带 frames：路径永久性错误 → driver.expect 拒绝（withLocator 路径）", async () => {
    const top = makeMockPage();
    mountFrame(top, makeMockPage());
    top.loc.css.count.mockResolvedValue(2);
    const driver = makePlaywrightDriver(top.page);
    const rejection = expect(
      driver.expect({
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "#t" }],
        frames: level,
        args: { text: "x" },
        not: true,
      }),
    ).rejects.toThrow("frame 路径第 1 层命中 2 个元素");
    await vi.advanceTimersByTimeAsync(0);
    await rejection;
  });

  it("expect 八个定向 matcher 带 frames + not:true：路径不唯一 → driver.expect 逐个拒绝、首轮即拒（不消耗轮询窗）", async () => {
    // frame 错误「不吞」的责任分散 6 处（pollUntil / actStep / withLocator /
    // probeVisible / probeCount / waitForSelector），其中 withLocator、
    // probeVisible、probeCount 是把异常转成 passed:false 的壳——漏一处，not
    // 断言在窗尽后被 runner 反转成通过（假绿）。url/title 不触达 locator
    // （忽略 frames）、screenshot 走 runner 视觉分支，都不在本表；其余八个
    // 逐 matcher 钉
    const cases: Array<{
      matcher: DriverExpectStep["matcher"];
      args: DriverExpectStep["args"];
    }> = [
      { matcher: "text", args: { text: "x" } },
      { matcher: "visible", args: {} },
      { matcher: "value", args: { value: "x" } },
      { matcher: "count", args: { expected: 1 } },
      { matcher: "attr", args: { name: "data-x" } },
      { matcher: "enabled", args: {} },
      { matcher: "editable", args: {} },
      { matcher: "checked", args: {} },
    ];
    for (const { matcher, args } of cases) {
      const top = makeMockPage();
      mountFrame(top, makeMockPage());
      top.loc.css.count.mockResolvedValue(2);
      const driver = makePlaywrightDriver(top.page);
      // 断言先挂再走表——拒绝即时发生，迟挂会成未处理拒绝
      const rejection = expect(
        driver.expect({
          kind: "expect",
          matcher,
          locators: [{ by: "css", selector: "#x" }],
          frames: level,
          args,
          not: true,
        }),
        `matcher=${matcher}`,
      ).rejects.toThrow("frame 路径第 1 层命中 2 个元素");
      await vi.advanceTimersByTimeAsync(0);
      await rejection;
      // resolveLocator 探一次 + 判唯一探一次；若被轮询吞掉，缺省 30s 窗
      // 会推进出上百次 count
      expect(top.loc.css.count, `matcher=${matcher}`).toHaveBeenCalledTimes(2);
    }
  });

  it("extract 带 frames：取内层 innerText", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    inner.loc.css.innerText.mockResolvedValue("框内文本");
    const driver = makePlaywrightDriver(top.page);
    await expect(
      driver.extract({
        kind: "extract",
        name: "t",
        schemaHint: "string",
        locators: [{ by: "css", selector: "#t" }],
        frames: level,
      }),
    ).resolves.toBe("框内文本");
    expect(top.loc.css.innerText).not.toHaveBeenCalled();
  });

  it("wait selector 带 frames：内层延迟出现照常通过；路径永久性错误立即拒绝", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    inner.loc.css.count.mockResolvedValueOnce(0).mockResolvedValue(1);
    const driver = makePlaywrightDriver(top.page);
    const running = driver.wait({
      kind: "wait",
      for: "selector",
      locators: [{ by: "css", selector: "#x" }],
      frames: level,
      timeoutMs: 500,
    });
    await vi.advanceTimersByTimeAsync(250);
    await running;
    expect(inner.loc.css.count.mock.calls.length).toBeGreaterThanOrEqual(2);
    top.loc.css.count.mockResolvedValue(2);
    const rejection = expect(
      driver.wait({
        kind: "wait",
        for: "selector",
        locators: [{ by: "css", selector: "#x" }],
        frames: level,
        timeoutMs: 500,
      }),
    ).rejects.toThrow("frame 路径第 1 层命中 2 个元素");
    await vi.advanceTimersByTimeAsync(0);
    await rejection;
  });

  it("locatorScreenshot(chain, frames)：对内层元素截图", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    const el = Buffer.from("fake-el-png");
    Object.assign(inner.loc.css, { screenshot: vi.fn(async () => el) });
    const driver = makePlaywrightDriver(top.page);
    await expect(
      driver.locatorScreenshot!([{ by: "css", selector: "#btn" }], level),
    ).resolves.toBe(el);
  });

  it("ariaSnapshot()：无 frames 时调用形状不变——page.ariaSnapshot({ timeout: 5000 })", async () => {
    const page: PlaywrightPageLike = mockPageBasic();
    page.ariaSnapshot = vi.fn(async () => "short");
    const driver = makePlaywrightDriver(page);
    expect(await driver.ariaSnapshot!()).toBe("short");
    expect(page.ariaSnapshot).toHaveBeenCalledWith({ timeout: 5000 });
  });

  it("ariaSnapshot({ frames })：进入该 frame 取 body 快照，page.ariaSnapshot 不被调", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    const page: PlaywrightPageLike = top.page;
    page.ariaSnapshot = vi.fn(async () => "主页面快照");
    const bodyAria = vi.fn(async () => '- button "框内按钮"');
    Object.assign(inner.loc.body, { ariaSnapshot: bodyAria });
    const driver = makePlaywrightDriver(page);
    expect(await driver.ariaSnapshot!({ frames: level })).toBe(
      '- button "框内按钮"',
    );
    expect(bodyAria).toHaveBeenCalledWith({ timeout: 5000 });
    expect(page.ariaSnapshot).not.toHaveBeenCalled();
  });

  it("ariaSnapshot({ frames })：frame 窗内始终未出现 → 2 秒补捕窗尽才拒绝「定位链未命中」（窗内持续轮询）", async () => {
    const top = makeMockPage();
    mountFrame(top, makeMockPage());
    // 替身页须挂 ariaSnapshot 面——驱动只在 page 有该面时才接线（EN11）
    const page: PlaywrightPageLike = top.page;
    page.ariaSnapshot = vi.fn(async () => "主页面快照");
    top.loc.css.count.mockResolvedValue(0);
    const running = makePlaywrightDriver(page).ariaSnapshot!({
      frames: level,
    });
    const rejection = expect(running).rejects.toThrow(/^定位链未命中$/);
    await vi.advanceTimersByTimeAsync(CAPTURE_LOCATOR_TIMEOUT_MS - 500);
    expect(top.loc.css.count.mock.calls.length).toBeGreaterThan(5);
    await vi.advanceTimersByTimeAsync(600);
    await rejection;
    expect(page.ariaSnapshot).not.toHaveBeenCalled();
  });

  it("extract 带 frames：frame 窗内晚出现——前几轮未命中后出现，照常取内层文本", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    inner.loc.css.innerText.mockResolvedValue("框内文本");
    top.loc.css.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValue(1);
    const running = makePlaywrightDriver(top.page).extract({
      kind: "extract",
      name: "t",
      schemaHint: "string",
      locators: [{ by: "css", selector: "#t" }],
      frames: level,
    });
    await vi.advanceTimersByTimeAsync(250);
    await expect(running).resolves.toBe("框内文本");
    expect(top.loc.css.count.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it("extract 带 frames：缺省 10 秒窗内持续轮询、窗尽才抛「定位链未命中」", async () => {
    const top = makeMockPage();
    mountFrame(top, makeMockPage());
    top.loc.css.count.mockResolvedValue(0);
    const running = makePlaywrightDriver(top.page).extract({
      kind: "extract",
      name: "t",
      schemaHint: "string",
      locators: [{ by: "css", selector: "#t" }],
      frames: level,
    });
    const rejection = expect(running).rejects.toThrow(/^定位链未命中$/);
    await vi.advanceTimersByTimeAsync(ACT_LOCATOR_TIMEOUT_MS - 1_000);
    expect(top.loc.css.count.mock.calls.length).toBeGreaterThan(50);
    await vi.advanceTimersByTimeAsync(1_100);
    await rejection;
  });

  it("extract 带 frames：路径永久性错误（某层命中 2 个）→ 首轮即拒绝，不消耗轮询窗", async () => {
    const top = makeMockPage();
    mountFrame(top, makeMockPage());
    top.loc.css.count.mockResolvedValue(2);
    const running = makePlaywrightDriver(top.page).extract({
      kind: "extract",
      name: "t",
      schemaHint: "string",
      locators: [{ by: "css", selector: "#t" }],
      frames: level,
    });
    await expect(running).rejects.toThrow("frame 路径第 1 层命中 2 个元素");
    expect(top.loc.css.count.mock.calls.length).toBeLessThan(5);
  });

  it("locatorScreenshot(chain, frames)：frame 窗内晚出现后照常截图；始终不出现则窗尽拒绝", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    const el = Buffer.from("fake-el-png");
    Object.assign(inner.loc.css, { screenshot: vi.fn(async () => el) });
    const driver = makePlaywrightDriver(top.page);
    top.loc.css.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValue(1);
    const chain = [{ by: "css" as const, selector: "#btn" }];
    const running = driver.locatorScreenshot!(chain, level);
    await vi.advanceTimersByTimeAsync(250);
    await expect(running).resolves.toBe(el);
    top.loc.css.count.mockResolvedValue(0);
    const rejection = expect(
      driver.locatorScreenshot!(chain, level),
    ).rejects.toThrow(/^定位链未命中$/);
    await vi.advanceTimersByTimeAsync(ACT_LOCATOR_TIMEOUT_MS + 200);
    await rejection;
  });

  it("ariaSnapshot({ frames })：frame 窗内晚出现——补捕到框内快照", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    // 替身页须挂 ariaSnapshot 面——驱动只在 page 有该面时才接线（EN11）
    const page: PlaywrightPageLike = top.page;
    page.ariaSnapshot = vi.fn(async () => "主页面快照");
    const bodyAria = vi.fn(async () => '- button "框内按钮"');
    Object.assign(inner.loc.body, { ariaSnapshot: bodyAria });
    top.loc.css.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValue(1);
    const running = makePlaywrightDriver(page).ariaSnapshot!({
      frames: level,
    });
    await vi.advanceTimersByTimeAsync(250);
    await expect(running).resolves.toBe('- button "框内按钮"');
    expect(bodyAria).toHaveBeenCalledWith({ timeout: 5000 });
  });

  it("act scroll 带 frames：先 hover 框内目标再滚轮（滚轮落在该 frame 内指针处）", async () => {
    const top = makeMockPage();
    const inner = makeMockPage();
    mountFrame(top, inner);
    await makePlaywrightDriver(top.page).act({
      kind: "act",
      action: "scroll",
      locators: [{ by: "css", selector: "#list" }],
      frames: level,
      value: "300",
    });
    expect(inner.loc.css.hover).toHaveBeenCalledTimes(1);
    // 先 hover 后滚轮：调换先后时滚轮落在主文档上——钉住调用顺序
    expect(inner.loc.css.hover.mock.invocationCallOrder[0]).toBeLessThan(
      top.page.mouse.wheel.mock.invocationCallOrder[0] ?? Number.NaN,
    );
    expect(top.page.mouse.wheel).toHaveBeenCalledWith(0, 300);
    expect(top.loc.css.hover).not.toHaveBeenCalled();
  });

  it("类型见证：真实 FrameLocator 可赋值 PlaywrightScopeLike（编译期断言）", () => {
    // 与「真实 Page/Locator 可赋值最小面」同口径——临时 tsconfig 严格自查
    // 时生效；运行时仅空对象占位断言。产品代码里的同一赋值（resolveScope
    // 内 locator.contentFrame() → scope）由 core build 的 tsc 把关
    const scopeLike: PlaywrightScopeLike = {} as unknown as FrameLocator;
    expect(scopeLike.locator).toBeUndefined();
  });
});

// PA 批 4c Task 4 追加：对话框与下载的驱动接线——act 的对话框策略（含留驻窗）、
// expect 的两个事件 matcher 读缓冲轮询、缺 on 面时读取面缺席。整组 fake
// timers（act 的定位轮询窗、expect 的轮询节拍与留驻窗的墙钟都走表）。
describe("对话框与下载（PA 批 4c）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function fakeDialog(type = "confirm", message = "消息") {
    return {
      type: () => type,
      message: () => message,
      accept: vi.fn(async () => {}),
      dismiss: vi.fn(async () => {}),
    };
  }

  function fakeDownload(name: string) {
    return {
      url: () => `blob:http://a/${name}`,
      suggestedFilename: () => name,
    };
  }

  /** makeMockPage 加 on（事件登记进表，emit 触发——脚手架与
   *  pageWithNetworkEvents 共用 attachEventTable；page 先注解成
   *  PlaywrightPageLike 才挂得上可选的 on） */
  function pageWithPageEvents() {
    const { page: base, loc } = makeMockPage();
    const page: PlaywrightPageLike = base;
    const { emit } = attachEventTable(page);
    return { page, loc, emit };
  }

  const click = (extra: Record<string, unknown> = {}): DriverActStep =>
    ({
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#del" }],
      ...extra,
    }) as DriverActStep;

  /** 跑一个 act 步：定位轮询窗走表驱动 */
  async function actOnce(driver: UitestDriver, step: DriverActStep) {
    const running = driver.act(step);
    await vi.advanceTimersByTimeAsync(500);
    await running;
  }

  /** 点击会弹出 dialog 的替身页上的驱动（事件在 click 执行期间同步到达） */
  function driverWhoseClickOpens(dialog: ReturnType<typeof fakeDialog>) {
    const ctx = pageWithPageEvents();
    ctx.loc.css.click.mockImplementation(async () =>
      ctx.emit("dialog", dialog),
    );
    return makePlaywrightDriver(ctx.page);
  }

  /** 起一个 expect 步并跟踪落定：settled.done 在它落定时置位——钉「事件
   *  到达前仍在轮询」与「不匹配时烧满窗才落定」 */
  function startExpect(driver: UitestDriver, step: DriverExpectStep) {
    const settled = { done: false };
    const running = driver.expect(step).then((result) => {
      settled.done = true;
      return result;
    });
    // driver.expect 一旦拒绝（将来的回归），走表期间会多出一段未处理拒绝
    // ——先挂空处理器（照 expectStepRejectsBeforePolling）；用例末尾照常
    // await running，拒绝仍会抛给断言
    void running.catch(() => undefined);
    return { settled, running };
  }

  it('act 带 dialog: accept——执行期间出现的 confirm 被接受，记录 decidedBy: "step"', async () => {
    const dialog = fakeDialog("confirm", "确定删除？");
    const driver = driverWhoseClickOpens(dialog);
    await actOnce(driver, click({ dialog: "accept" }));
    expect(driver.dialogs!()[0]).toMatchObject({
      type: "confirm",
      action: "accept",
      decidedBy: "step",
    });
    expect(dialog.accept).toHaveBeenCalledTimes(1);
    expect(dialog.dismiss).not.toHaveBeenCalled();
  });

  it('act 不带 dialog → 缺省取消，记录 decidedBy: "default"', async () => {
    const dialog = fakeDialog("confirm", "确定删除？");
    const driver = driverWhoseClickOpens(dialog);
    await actOnce(driver, click());
    expect(driver.dialogs!()[0]).toMatchObject({
      type: "confirm",
      action: "dismiss",
      decidedBy: "default",
    });
    expect(dialog.dismiss).toHaveBeenCalledTimes(1);
    expect(dialog.accept).not.toHaveBeenCalled();
  });

  it("prompt 被接受时输入空串", async () => {
    const dialog = fakeDialog("prompt", "请输入姓名");
    const driver = driverWhoseClickOpens(dialog);
    await actOnce(driver, click({ dialog: "accept" }));
    // 页面拿到 ""（dismiss 才是 null）——不带参数的 accept() 不算
    expect(dialog.accept).toHaveBeenCalledWith("");
    expect(dialog.dismiss).not.toHaveBeenCalled();
  });

  it("留驻窗：步末之后 DIALOG_LINGER_MS 内仍按策略处置，窗过后按缺省取消", async () => {
    const ctx = pageWithPageEvents();
    const driver = makePlaywrightDriver(ctx.page);
    await actOnce(driver, click({ dialog: "accept" }));
    // 点击本身没弹框——步已结束，之后才异步弹出的框由留驻窗接住
    const inWindow = fakeDialog("confirm", "接口回来才弹");
    ctx.emit("dialog", inWindow);
    expect(inWindow.accept).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(DIALOG_LINGER_MS);
    const afterWindow = fakeDialog("confirm", "窗过了");
    ctx.emit("dialog", afterWindow);
    expect(afterWindow.dismiss).toHaveBeenCalledTimes(1);
    const entries = driver.dialogs!();
    expect(entries[entries.length - 1]).toMatchObject({
      decidedBy: "default",
    });
  });

  it("下一个 act 步不带 dialog、或 goto 开始 → 旧策略立即作废", async () => {
    const ctx = pageWithPageEvents();
    const driver = makePlaywrightDriver(ctx.page);
    await actOnce(driver, click({ dialog: "accept" }));
    // 下一个 act 步不带 dialog：步骤一开始旧策略即清，步末也不进留驻窗
    await actOnce(driver, click());
    const afterNextAct = fakeDialog("confirm", "下一个 act 之后弹");
    ctx.emit("dialog", afterNextAct);
    expect(afterNextAct.dismiss).toHaveBeenCalledTimes(1);
    expect(afterNextAct.accept).not.toHaveBeenCalled();
    // goto 一开始：留驻窗内的策略在导航开始时即作废——导航期间弹的框已按
    // 缺省取消（不是「goto 结束时已作废」：disarm() 挪到导航之后会在这里红）
    await actOnce(driver, click({ dialog: "accept" }));
    const duringGoto = fakeDialog("confirm", "导航期间弹");
    Object.assign(ctx.page, {
      goto: vi.fn(async () => {
        ctx.emit("dialog", duringGoto);
      }),
    });
    await driver.goto("https://example.com/", 1_000);
    expect(duringGoto.dismiss).toHaveBeenCalledTimes(1);
    expect(duringGoto.accept).not.toHaveBeenCalled();
  });

  it("expect dialog：缓冲里已有匹配 → 立即通过；轮询中途出现 → 通过", async () => {
    const ctx = pageWithPageEvents();
    const driver = makePlaywrightDriver(ctx.page);
    ctx.emit("dialog", fakeDialog("confirm", "确定删除？"));
    // 立即通过：不走表直接落定（fake timers 下若进了轮询休眠会挂到用例超时）
    await expect(
      driver.expect(mkExpect("dialog", { text: "删除" })),
    ).resolves.toEqual({ passed: true, diff: "" });
    // 轮询中途出现：150ms 后才弹的框——此前一直在轮询，窗内被捞起
    setTimeout(() => {
      ctx.emit("dialog", fakeDialog("alert", "保存成功"));
    }, 150);
    const { settled, running } = startExpect(driver, {
      ...mkExpect("dialog", { text: "保存" }),
      timeoutMs: 500,
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(settled.done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await expect(running).resolves.toEqual({ passed: true, diff: "" });
  });

  it("expect dialog：窗尽没有 → passed: false，diff 列出已出现的对话框", async () => {
    const ctx = pageWithPageEvents();
    const driver = makePlaywrightDriver(ctx.page);
    ctx.emit("dialog", fakeDialog("alert", "保存成功"));
    ctx.emit("dialog", fakeDialog("confirm", "确定删除？"));
    // 不匹配不是快速失败——烧满窗才落定
    const { settled, running } = startExpect(driver, {
      ...mkExpect("dialog", { text: "确定退出？" }),
      timeoutMs: 200,
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(settled.done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await expect(running).resolves.toEqual({
      passed: false,
      diff: "期望出现消息包含「确定退出？」的对话框，本次运行内出现 2 个对话框：alert「保存成功」、confirm「确定删除？」",
    });
  });

  it("expect download：args.name 的 glob 命中 / 不命中", async () => {
    const ctx = pageWithPageEvents();
    const driver = makePlaywrightDriver(ctx.page);
    ctx.emit("download", fakeDownload("report-2026.csv"));
    // 命中：不走表直接落定
    await expect(
      driver.expect(mkExpect("download", { name: "report-*.csv" })),
    ).resolves.toEqual({ passed: true, diff: "" });
    // 不命中：烧满窗 → passed: false，diff 列出已出现的下载
    const { settled, running } = startExpect(driver, {
      ...mkExpect("download", { name: "*.pdf" }),
      timeoutMs: 200,
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(settled.done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await expect(running).resolves.toEqual({
      passed: false,
      diff: "期望出现文件名匹配「*.pdf」的下载，本次运行内出现 1 个下载：report-2026.csv",
    });
  });

  it("替身 page 没有 on 面 → dialogs / downloads 两个读取面缺席", () => {
    const { page } = makeMockPage(); // 无 on —— 两个读取面不落（照 network 先例）
    const driver = makePlaywrightDriver(page);
    expect(driver.dialogs).toBeUndefined();
    expect(driver.downloads).toBeUndefined();
  });

  // 裁定 18：空串让「消息包含」恒真（数据驱动的空单元格经插值正是这种形态）
  it("matcher dialog 的 args.text 是空白串 → 进轮询前快速抛『断言参数非法：matcher dialog 的 args.text 不能为空』", async () => {
    const ctx = pageWithPageEvents();
    // 证的不是「缺面」而是「空白串不被当成命中」：记录面在场（page 有 on），
    // 缓冲里也会有对话框——助手内部才建驱动（挂监听），所以对话框排成 0ms
    // 定时器、走表时弹出；没有这条预检时它会在下一轮轮询被空串命中，步骤
    // 以通过落定而不是拒绝
    setTimeout(() => {
      ctx.emit("dialog", fakeDialog("confirm", "确定删除？"));
    }, 0);
    await expectStepRejectsBeforePolling(
      ctx.page,
      mkExpect("dialog", { text: "" }),
      "断言参数非法：matcher dialog 的 args.text 不能为空",
    );
  });
});
