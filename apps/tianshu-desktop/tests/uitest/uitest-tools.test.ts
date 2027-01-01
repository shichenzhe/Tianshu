/**
 * uitest-tools 单测（T8，spec §5 八工具）：SSRF 门禁/无会话统一 fail/
 * snapshot 16KB 截断 + aria 表全文缓存/act ref 折算定位链/expect not 反转
 * 回喂/save_case 轨迹白名单汇总、更新模式 heal 判定（EN11 排除基建故
 * 障）、同步验证重放回喂（EN11 失败步 aria/网络摘要段）/storageState
 * 缺失与非法 fail 不回显文件内容
 * （Review Focus 4）。host/repo/screencast/driver（mock page 经真实
 * makePlaywrightDriver 适配）全 mock 注入；storageState 预检用例混真实
 * UitestHost（launch mock）验端到端受控文案。
 * PA 批 1（Task 2）：snapshot ai 模式/5s 超时实参钉、无 ref 快照原样
 * 回喂、无名非交互 ref 折算 fail、按 ref 失败直供引导文案、整页跳转
 * 后主页面带 f 前缀的 ref 照常可操作。PA 批 1（Task 3）：snapshot 定
 * 向与深度参数——locators 非空=定向取子树（唯一命中透传 depth/多命中
 * fail 细化建议/零命中窗尽 fail 受控文案（Task 5 起先进轮询窗）/目标
 * 消失走「读取页面快照失败」/空数组整页），depth 1–20 整数校验，截断
 * 文案指向两参数。PA 批 1（Task 4）：aria 表更新规则——整页快照整体
 * 替换（旧 ref 失效）、locators 空数组按整页同款整体替换、定向快照按
 * ref 增补（既有 ref 仍可用）、定向解析后计数抛错走受控文案（count 进
 * try）。PA 批 1 终审修复：16KB 截断按行边界（被截短的 ref 不进回
 * 喂）、定向快照里重现的既有 ref 被新条目覆盖。PA 批 3（Task 3）：
 * snapshot 带 frame 图例（超 16KB 时仍在截断提示之后）、主 frame 整页
 * 导航后图例「f3=主页面」且除 body 外零定位调用、frames 入参取子 frame
 * 并按定向增补 aria 表、frames 与 locators 同传时 locators 在该 frame
 * 内定向、frame 路径永久性错误走「定向快照失败」受控文案。PA 批 3
 * （Task 4）：act/extract/expect 带 frames 入参——按 ref 操作 iframe 内
 * 元素时步骤带 frames、经 frame 进入后定位；ref 所在 frame 的路径未能
 * 确定时明确拒绝并给出重拍与直供两条出路（不落到主 frame）；ref 与
 * frames 同传即拒；locators + frames 直供；frames 参数面（每层至少一
 * 条 hint、最多 3 层、不接受单条定位链直写）；会话轨迹里的按 ref 步
 * 骤带 frames、保存时随 stepsJson 落库。PA 批 3（Task 5）：定向解析
 * 2 秒轮询窗（伪造计时器驱动）——目标与 frame 路径晚渲染窗内命中即
 * 成功、定位链窗尽沿原文案且期间持续重试、frame 路径窗尽指名「进入
 * frame 失败」、frame 路径永久性错误立即返回不进窗且不附定位链后缀；
 * frames 与 locators 同传而 frame 进得去、定位链窗尽时文案仍是定位链
 * 那条（PA 批 3 终审修复波）；顶层 afterEach 兜底恢复真实计时器（伪造
 * 计时器不外溢到后续用例）。PA 批 4a（Task 7，2026-12-12）：uitest_act
 * 的 drag 目标参数 to / toRef——直供、按 ref 折算（源与目标须在同一
 * frame，跨 frame 明确拒绝）、动作枚举单份 ACT_ACTIONS、轨迹里的 drag
 * 步带 to（键序 locators → to → frames），10 条新用例。PA 批 4a 终审修复波
 * （2026-12-12）：drag 源按 ref、toRef 折算出的目标定位链未命中时失败
 * 后缀改谈目标（主页面与 iframe 内各一组）；跨 frame 拒绝用例的空钉改钉
 * 主页面的 dragTo。PA 批 4b（Task 4，2026-12-14）：uitest_act 的 upload——
 * files 的搭配检查、参数面、哨兵拒绝、轨迹里的 upload 步带 files 与键序、
 * 工具描述；uitest_save_case 的哨兵回填与内容保全（新建拒收、更新回填三
 * 处同源、heal 与带哨兵保全、既有用例解析不了则保存失败），22 条新用例。
 * PA 批 4c（Task 1，2026-12-15）：会话级常驻驱动——uitest_open 打开即建一次
 * 驱动、其后的调用不再往页面挂监听，close 作废与重开换页，3 条新用例。
 * PA 批 4c（Task 5，2026-12-15）：对话框与下载的会话工具面——uitest_act 的
 * dialog 参数面、带 dialog 的步骤进轨迹与键序（files 之后、value 之前）、
 * 回喂的缺省取消提示（带 dialog 处置的不附）、uitest_expect 开放 dialog /
 * download 两个 matcher，7 条新用例；事件表助手 pageWithEvents 提到模块
 * 级，网络摘要三条既有用例的内联事件表改调它（不改断言）。
 * PA 批 4c 终审修复波（2026-12-16）：迟到的对话框——每个常驻驱动配一个回喂
 * 游标，动作返回之后才弹的框在 uitest_act / uitest_expect / uitest_snapshot
 * 的下一次回喂里报一次（每个框只报一次），6 条新用例；给模型读的说明订正
 * （任何动作可带 dialog、事件 matcher 的语义与 glob 方言、timeoutMs，钉
 * 1 条）；重复脚手架（css / clickArgs / 开页装配 / 带 on 面的替身页）收编到
 * 模块级。
 * DR 批1 Task 6（2026-12-19，DR61）：uitest_save_case 的版本来源——更新模式
 * 与 run 的 triggerType 同一个判定（自愈记 heal、其余记 ai），新建记 ai；
 * 钉进既有用例对 repo.updateCase / createCase 的 toHaveBeenCalledWith（第 4
 * 参 / 第 2 参）。
 * DR 批3 Task 3（2026-12-21，DR76 / 裁定 B3-3）：persistUitestOutcomes 落盘
 * 两条规则——结果带 screenshot 就写它（不再限定 kind）、没带而状态是 failed
 * 才用整页图兜底；通过的普通步带补图与 error 步带图是新增的两种，error 步
 * 不带图不兜；上面 save_case 的两条既有用例（验证重放不传开关）是等价性
 * 的回归网。
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
// 与被测模块同一个 default 导出对象（uitest-tools 的 fs）：uitest_har 探目录
// 的 stat 经 spyOn 注入失败（终审修复波 F-10）
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACT_ACTIONS,
  AI_ASSERT_UNAVAILABLE_DETAIL,
  HEAL_UPLOAD_CONTENT_LIMIT,
  isToolError,
  parseSteps,
  serializeSteps,
  toolResultText,
  UPLOAD_CONTENT_OMITTED,
  UPLOAD_MAX_FILES,
  type StepOutcome,
  type UitestAiJudge,
  type UitestDriver,
  type UitestStep,
  type UitestUploadFile,
} from "@tianshu/core";
import { PNG } from "pngjs";
import i18n from "../../src-react/i18n";
import { UitestHost } from "../../electron/domains/ai/uitest/uitest-browser";
import {
  failureCategoryOf,
  makeUitestTools,
  persistUitestOutcomes,
} from "../../electron/domains/ai/uitest/uitest-tools";
import { CREDENTIAL_FIELD } from "../../electron/domains/ai/uitest/uitest-storage-state";
import type {
  ToolContext,
  ToolDefinition,
} from "../../electron/domains/ai/agent/file-tools";
import type UitestRepo from "../../electron/domains/ai/uitest/uitest.repo";
import { buildHealPrompt } from "../../src-react/domains/ai/uitest/lib/heal-prompt";
import { makeFrameWorld } from "../lib/uitest-frame-fake";
import { compressGotoSettle, restoreGotoSettle } from "./goto-settle-compress";

/** security 域密封/解封替身（vault 写侧与验证重放读侧的确定性控制面；
 *  缺省恒等——入什么返什么） */
const secretFieldMock = vi.hoisted(() => ({
  sealSecret: vi.fn(async (_field: string, value: string | null) => value),
  openSecret: vi.fn(async (_field: string, stored: string | null) => stored),
}));
vi.mock("../../electron/domains/security/secret-field", () => secretFieldMock);

// —— @tianshu/core runTestSteps spy（批 4 Task 5 P3-5）：save_case 验证
// 重放 options 捕获（netMocks 键在场性断言）+ 原样透传（runner 全真，无
// 行为面改动）——照 chat-checkpoint.test.ts 先例 ——
const runnerCalls = vi.hoisted(() => ({
  options: [] as Array<Record<string, unknown>>,
}));
/** 一次性替身钩（DR 批2 终审修复 F-M1）：next 非空时下一次 runTestSteps 不
 *  跑真 runner、直接回它的返回值——钉「finishRun 的 durationMs 不含块汇总
 *  行」要 outcomes 带汇总行，真跑 runner 对 fake page 的各步行耗时都是 0 */
const runnerOverride = vi.hoisted(() => ({
  next: null as null | (() => Promise<unknown>),
}));
vi.mock("@tianshu/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tianshu/core")>();
  return {
    ...actual,
    runTestSteps: (
      driver: unknown,
      steps: unknown,
      options: Record<string, unknown>,
    ) => {
      runnerCalls.options.push(options);
      const once = runnerOverride.next;
      if (once !== null) {
        runnerOverride.next = null;
        return once() as ReturnType<typeof actual.runTestSteps>;
      }
      return actual.runTestSteps(
        driver as never,
        steps as never,
        options as never,
      );
    },
  };
});

/** 宽工具面（按名取用后以宽松 args 调 execute） */
type AnyTool = ToolDefinition<Record<string, unknown>>;

/** 会话 ctx（userId/workspaceId 供 save_case 落库） */
const CTX: ToolContext = {
  workspacePath: "/tmp/ws",
  sessionId: 5,
  userId: 3,
  workspaceId: 7,
};
/** 图执行等无会话面 */
const NULL_CTX: ToolContext = { workspacePath: "/tmp/ws", sessionId: null };

const ARIA_SAMPLE = [
  '- button "登录" [ref=e5]',
  '- textbox "用户名" [ref=e6]',
].join("\n");

/** locator mock：count/click 等动作方法 + innerText/inputValue + ariaSnapshot */
function makeLocator(
  o: { count?: number; text?: string; value?: string; snapshot?: string } = {},
) {
  return {
    count: vi.fn(async () => o.count ?? 1),
    click: vi.fn(async () => {}),
    fill: vi.fn(async () => {}),
    selectOption: vi.fn(async () => []),
    press: vi.fn(async () => {}),
    hover: vi.fn(async () => {}),
    dblclick: vi.fn(async () => {}),
    check: vi.fn(async () => {}),
    uncheck: vi.fn(async () => {}),
    dragTo: vi.fn(async () => {}),
    setInputFiles: vi.fn(async () => {}),
    innerText: vi.fn(async () => o.text ?? ""),
    inputValue: vi.fn(async () => o.value ?? ""),
    ariaSnapshot: vi.fn(async () => o.snapshot ?? ""),
  };
}

/** mock page：driver（makePlaywrightDriver）+ snapshot 消费面 */
function makePage(
  o: {
    bodyText?: string;
    ariaSnapshot?: string;
    roleCount?: number;
  } = {},
) {
  const bodyLocator = makeLocator({
    text: o.bodyText,
    count: 1,
    snapshot: o.ariaSnapshot ?? "",
  });
  const roleLocator = makeLocator({
    count: o.roleCount ?? 1,
    text: o.bodyText,
  });
  const cssLocator = makeLocator({ count: 1, text: o.bodyText });
  const page = {
    locator: vi.fn((sel: string) =>
      sel === "body" ? bodyLocator : cssLocator,
    ),
    getByRole: vi.fn(() => roleLocator),
    getByText: vi.fn(() => roleLocator),
    getByLabel: vi.fn(() => roleLocator),
    getByPlaceholder: vi.fn(() => roleLocator),
    getByTestId: vi.fn(() => roleLocator),
    url: vi.fn(() => "https://example.com/page"),
    goto: vi.fn(async () => {}),
    screenshot: vi.fn(async () => Buffer.from("shot-bytes")),
    mouse: { wheel: vi.fn(async () => {}) },
  };
  return Object.assign(page, { bodyLocator, roleLocator, cssLocator });
}

type PageMock = ReturnType<typeof makePage>;

function makeRepoMock() {
  return {
    createCase: vi.fn(async () => ({ id: 41 })),
    updateCase: vi.fn(async () => ({ id: 12 })),
    getCase: vi.fn(async () => ({
      id: 12,
      name: "旧名",
      centralId: null,
      credentialId: null,
      storageStateRelPath: null,
    })),
    lastRunOfCase: vi.fn(async () => null),
    createRun: vi.fn(async () => ({ id: 77 })),
    recordStepResult: vi.fn(async () => {}),
    finishRun: vi.fn(async () => {}),
    saveSessionScreenshot: vi.fn(async () => "uitest/session/5/shot-123.png"),
    saveStepScreenshot: vi.fn(async () => "uitest/runs/77/step-0.png"),
    createCredential: vi.fn(async () => ({ id: 88 })),
    updateCredentialBlob: vi.fn(async () => {}),
    getCredential: vi.fn(async () => ({ sealedBlob: "enc:v1:SEALED" })),
    touchCredentialUsed: vi.fn(async () => {}),
  };
}

type RepoMock = ReturnType<typeof makeRepoMock>;

/** screencast 装配 mock：start 模拟真实行为（先经 newCdp 拿会话），
 * 失败路径由测试侧 mockImplementation 覆写（newCdp 后再抛） */
function makeScreencastMocks() {
  const stop = vi.fn(async () => {});
  const cdp = {
    send: vi.fn(async () => {}),
    on: vi.fn(),
    detach: vi.fn(async () => {}),
  };
  const startScreencastFn = vi.fn(
    async (d: { newCdp: () => Promise<unknown> }) => {
      await d.newCdp();
      return { stop };
    },
  );
  const newCdp = vi.fn(async () => cdp);
  const sendFrame = vi.fn();
  return { startScreencastFn, newCdp, sendFrame, stop, cdp };
}

function makeHarness(
  overrides: {
    page?: PageMock;
    ephemeralPage?: PageMock;
    repo?: RepoMock;
    screencast?: ReturnType<typeof makeScreencastMocks>;
    resolveLocale?: () => Promise<string>;
    /** 批 4（AJ27）：save_case 验证重放的 judge 装配注入（真装配在
     *  installUitestTools 侧注入——本文件持 deps 形态直测接线） */
    makeJudge?: (
      userId: number,
      caseId: number,
      caseRow: { configJson: string | null },
    ) => Promise<UitestAiJudge>;
  } = {},
) {
  const page =
    overrides.page ??
    makePage({ bodyText: "登录成功", ariaSnapshot: ARIA_SAMPLE });
  const ephemeralPage =
    overrides.ephemeralPage ?? makePage({ bodyText: "登录成功" });
  const ephemeralCloses: Array<ReturnType<typeof vi.fn>> = [];
  const hostMock = {
    openSession: vi.fn(
      async (_sessionId: number, _o: { storageStatePath?: string }) => ({
        page,
      }),
    ),
    forSession: vi.fn((_sessionId: number) => ({ page })),
    closeSession: vi.fn(async (_sessionId: number) => {}),
    openEphemeral: vi.fn(async () => {
      const close = vi.fn(async () => {});
      ephemeralCloses.push(close);
      return { page: ephemeralPage, close };
    }),
    // R41 写侧捕获源：缺省空登录态（既有用例语义保持——无凭据写入）
    exportSessionStorageState: vi.fn(async () => null),
  };
  const host = hostMock as unknown as UitestHost;
  const repo = overrides.repo ?? makeRepoMock();
  const tools = makeUitestTools({
    host,
    repo: repo as unknown as typeof UitestRepo,
    shotsRootDir: () => tmpRoot,
    storageStatesDir: () => path.join(tmpRoot, "storage-states"),
    baselinesDir: () => path.join(tmpRoot, "baselines"),
    // 工程版批 3 EN10：uitest_har 列/读批 2 HAR 录制产物（真 tmp 子目录）
    harDir: () => path.join(tmpRoot, "har"),
    ...(overrides.screencast
      ? {
          startScreencastFn: overrides.screencast.startScreencastFn,
          newCdp: overrides.screencast.newCdp,
          sendFrame: overrides.screencast.sendFrame,
        }
      : {}),
    ...(overrides.resolveLocale
      ? { resolveLocale: overrides.resolveLocale }
      : {}),
    ...(overrides.makeJudge ? { makeJudge: overrides.makeJudge } : {}),
  });
  const byName = (name: string) =>
    tools.find((t) => t.name === name) as AnyTool;
  return {
    hostMock,
    host,
    repo,
    page,
    ephemeralPage,
    ephemeralCloses,
    tools,
    byName,
  };
}

/** PA 批 3：带 frame 探测面的替身 page——scope 是经 #outer 进入后的作用域 */
function makeFramePage(snapshot: string) {
  const innerButton = makeLocator({});
  const scope = {
    locator: vi.fn((_selector: string) => makeLocator({ count: 1 })),
    getByRole: vi.fn(() => innerButton),
    getByText: vi.fn(() => innerButton),
    getByLabel: vi.fn(() => innerButton),
    getByPlaceholder: vi.fn(() => innerButton),
    getByTestId: vi.fn(() => innerButton),
  };
  const frameLocator = Object.assign(makeLocator({ count: 1 }), {
    contentFrame: () => scope,
  });
  const world = makeFrameWorld([
    {
      probe: "- generic [ref=f5e1]:",
      attrs: { id: "outer" },
      hits: { "#outer": 1 },
    },
  ]);
  const page = makePage({ bodyText: "x", ariaSnapshot: snapshot });
  page.locator.mockImplementation((selector: string) =>
    selector === "body" ? page.bodyLocator : frameLocator,
  );
  return Object.assign(page, {
    frames: world.page.frames,
    mainFrame: world.page.mainFrame,
    frameLocator,
    scope,
    innerButton,
  });
}

/** 给替身页挂 on 面：handler 登记进表，emit 触发——网络摘要用例、常驻驱动的
 *  监听计数与对话框 / 下载用例共用这一份（on 是 spy，calls 的条数即「往页面
 *  挂了几次监听」） */
function pageWithEvents(page: PageMock = makePage()) {
  const handlers = new Map<string, Array<(arg: unknown) => void>>();
  const on = vi.fn((event: string, handler: (arg: unknown) => void) => {
    const list = handlers.get(event) ?? [];
    list.push(handler);
    handlers.set(event, list);
  });
  Object.assign(page, { on });
  return {
    page,
    on,
    handlers,
    emit: (event: string, arg: unknown) => {
      for (const h of handlers.get(event) ?? []) h(arg);
    },
  };
}
const fakeDialog = (type: string, message: string) => ({
  type: () => type,
  message: () => message,
  accept: async () => {},
  dismiss: async () => {},
});
/** css 直供的定位链（upload / 常驻驱动 / 对话框用例共用；PA 批 4c 终审修复波
 *  提到模块级——此前两份） */
const css = (selector: string) => [{ by: "css" as const, selector }];
/** 不带 dialog 的点击入参（常驻驱动与对话框用例共用；此前两份） */
const clickArgs = { action: "click", locators: css("#go") };
/** 开过页的装配（uitest_act / uitest_expect / uitest_snapshot 要有活跃会话
 *  页）：给 page 即用它做会话页，缺省用 makeHarness 的缺省页 */
async function opened(page?: PageMock) {
  const harness = makeHarness(page ? { page } : {});
  await harness
    .byName("uitest_open")
    .execute(CTX, { url: "https://example.com/" });
  return harness;
}

let tmpRoot: string;

beforeEach(() => {
  tmpRoot = mkdtempSync(path.join(tmpdir(), "uitest-tools-"));
  // 一次性替身钩逐用例清零（台账 P3-136 b）：用例在消费它之前失败时，挂着的
  // 替身会漏给下一条（uitest-ipc.test 的同名钩同款）
  runnerOverride.next = null;
  // 验证重放（uitest_verify / heal…）经真 runner 跑步骤：goto 步之后的稳定窗
  // 不必真等（本文件原先 32 秒里有 30 秒在等它）——见 goto-settle-compress.ts
  compressGotoSettle();
});

afterEach(() => {
  // 伪造计时器兜底恢复（PA 批 3 Task 5）：窗尽类用例靠 await pending 结算，
  // 实现回归成永不结算时用例超时、用例内的 finally 跑不到，伪造计时器会
  // 外溢到后面的用例；没装伪造计时器的用例之后调用无害
  vi.useRealTimers();
  // 卸掉伪造计时器之后再关压缩——那一层才会露出来
  restoreGotoSettle();
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("工具面形状：9 工具名与 kind 逐字（spec §5 表 + 批 3 EN10）", () => {
  it("名/kind 照表", () => {
    const { tools } = makeHarness();
    expect(tools.map((t) => [t.name, t.kind])).toEqual([
      ["uitest_open", "read"],
      ["uitest_snapshot", "read"],
      ["uitest_act", "write"],
      ["uitest_extract", "read"],
      ["uitest_expect", "read"],
      ["uitest_screenshot", "read"],
      ["uitest_har", "read"],
      ["uitest_save_case", "write"],
      ["uitest_close", "read"],
    ]);
  });

  // P2-7（2026-12-11）：count 的 expected:0 此前恒失败（定位链未命中被吞成
  // 定位失败），描述曾引导模型绕行；core probeCount 修后两种写法都可用
  it("expect 描述给出两种断元素不存在的写法：count + expected:0 与 visible + not:true", () => {
    const { byName } = makeHarness();
    const desc = byName("uitest_expect").description;
    expect(desc).toContain("count + {expected: 0}");
    expect(desc).toContain("visible + not:true");
    expect(desc).not.toContain("不可达");
  });

  it("PA 批 3：四个工具的 frames 参数——每层至少一条 hint、最多 3 层、不接受单条定位链直写", () => {
    const { byName } = makeHarness();
    const level = [{ by: "css", selector: "#outer" }];
    const minimal: Record<string, Record<string, unknown>> = {
      uitest_snapshot: {},
      uitest_act: { action: "click", locators: level },
      uitest_extract: { description: "x" },
      uitest_expect: { matcher: "visible", args: {} },
    };
    for (const [name, base] of Object.entries(minimal)) {
      const schema = byName(name).parameters as {
        safeParse(input: unknown): { success: boolean };
      };
      expect(schema.safeParse({ ...base, frames: [[]] }).success).toBe(false);
      expect(
        schema.safeParse({ ...base, frames: [level, level, level, level] })
          .success,
      ).toBe(false);
      expect(schema.safeParse({ ...base, frames: level }).success).toBe(false);
      expect(schema.safeParse({ ...base, frames: [level] }).success).toBe(true);
      expect(schema.safeParse({ ...base, frames: [] }).success).toBe(true);
    }
  });

  it("PA 批 4a：uitest_act 的 action 枚举 = ACT_ACTIONS 全集（12 项），其余动作值拒收", () => {
    const { byName } = makeHarness();
    const schema = byName("uitest_act").parameters as {
      safeParse(input: unknown): { success: boolean };
    };
    const locators = [{ by: "css", selector: "#b" }];
    for (const action of ACT_ACTIONS) {
      expect(schema.safeParse({ action, locators }).success, action).toBe(true);
    }
    expect(schema.safeParse({ action: "tripleclick", locators }).success).toBe(
      false,
    );
  });

  it("PA 批 4b：工具描述说明 files 的用法与哨兵的照抄回填", () => {
    const { byName } = makeHarness();
    const act = byName("uitest_act");
    expect(act.description).toContain("upload 须给 files");
    const params = act.parameters as {
      shape: Record<string, { description?: string }>;
    };
    expect(params.shape.files.description).toContain("仅 upload");
    const save = byName("uitest_save_case");
    expect(save.description).toContain("照抄哨兵");
    expect(save.description).toContain("从既有用例回填");
  });

  it("PA 批 4c 终审修复波：给模型读的说明——任何动作可带 dialog 与迟到框的回喂、dialog 的留驻窗与 prompt 空串、事件 matcher 的语义与 glob 方言、timeoutMs", () => {
    const { byName } = makeHarness();
    const act = byName("uitest_act");
    expect(act.description).not.toContain("会弹确认框的点击");
    expect(act.description).toContain("任何动作都可以带");
    expect(act.description).toContain("动作返回之后才弹的框在下一次回喂里说明");
    const actParams = act.parameters as {
      shape: Record<string, { description?: string }>;
    };
    expect(actParams.shape.dialog.description).toContain(
      "本步结束后 10 秒内弹出的框同样按它处理",
    );
    expect(actParams.shape.dialog.description).toContain("输入的是空串");
    const expectTool = byName("uitest_expect");
    expect(expectTool.description).toContain("不区分哪一步触发");
    expect(expectTool.description).toContain("只认 * 与 **，* 不跨 /，没有 ?");
    const expectParams = expectTool.parameters as {
      shape: Record<string, { description?: string }>;
    };
    expect(expectParams.shape.timeoutMs.description).toContain("缺省 30000");
    expect(expectParams.shape.timeoutMs.description).toContain(
      "not: true 的断言要等满才判",
    );
  });
});

describe("会话门禁：sessionId null 统一 fail「uitest 工具仅会话可用」", () => {
  it("九工具逐一 fail 且不触达 host", async () => {
    const { byName, hostMock } = makeHarness();
    const cases: Array<[string, Record<string, unknown>]> = [
      ["uitest_open", { url: "https://example.com/" }],
      ["uitest_snapshot", {}],
      ["uitest_act", { action: "click", ref: "e5" }],
      ["uitest_extract", { description: "正文" }],
      ["uitest_expect", { matcher: "visible", args: {} }],
      ["uitest_screenshot", {}],
      // 批 3 传导收口 P3①：第 9 工具 uitest_har 补进穷举（无会话臂——
      // 照表内形状，参数给最小合法面）
      ["uitest_har", { caseId: 12 }],
      ["uitest_save_case", { name: "用例" }],
      ["uitest_close", {}],
    ];
    for (const [name, args] of cases) {
      const out = await byName(name).execute(NULL_CTX, args);
      expect(isToolError(out), name).toBe(true);
      expect(toolResultText(out)).toContain("uitest 工具仅会话可用");
    }
    expect(hostMock.openSession).not.toHaveBeenCalled();
    expect(hostMock.openEphemeral).not.toHaveBeenCalled();
  });
});

describe("uitest_open", () => {
  it("SSRF 内网拒 + 协议拒 + 无效 URL：assertUrl 门禁先于 host", async () => {
    const { byName, hostMock } = makeHarness();
    const ssrf = await byName("uitest_open").execute(CTX, {
      url: "http://169.254.169.254/x",
    });
    expect(toolResultText(ssrf)).toMatch(/内网|metadata/i);
    const proto = await byName("uitest_open").execute(CTX, {
      url: "file:///etc",
    });
    expect(toolResultText(proto)).toContain("仅支持 http/https");
    const invalid = await byName("uitest_open").execute(CTX, {
      url: "not a url",
    });
    expect(toolResultText(invalid)).toContain("无效 URL");
    expect(hostMock.openSession).not.toHaveBeenCalled();
  });

  it("合法 url → openSession(sessionId, {storageStatePath: undefined})、goto 导航且记 goto 轨迹", async () => {
    const { byName, hostMock, page } = makeHarness();
    const out = await byName("uitest_open").execute(CTX, {
      url: "https://example.com/",
    });
    expect(out).toContain("https://example.com/");
    expect(hostMock.openSession).toHaveBeenCalledWith(5, {
      storageStatePath: undefined,
    });
    // open 即导航（E2E 冒烟曾发现缺此步——snapshot 停在 about:blank）
    expect(page.goto).toHaveBeenCalledWith("https://example.com/");
  });

  it("goto 导航失败 → fail 受控文案（会话保持，重开即替换）", async () => {
    const { byName } = makeHarness({
      page: (() => {
        const p = makePage({ bodyText: "登录成功" });
        p.goto.mockRejectedValueOnce(new Error("net::ERR_CONNECTION_REFUSED"));
        return p;
      })(),
    });
    const out = await byName("uitest_open").execute(CTX, {
      url: "https://example.com/",
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("打开测试页失败");
  });

  it("storageState 文件名拼 storageStatesDir 后透传 host", async () => {
    const { byName, hostMock } = makeHarness();
    await byName("uitest_open").execute(CTX, {
      url: "https://example.com/",
      storageState: "state-a.json",
    });
    expect(hostMock.openSession).toHaveBeenCalledWith(5, {
      storageStatePath: path.join(tmpRoot, "storage-states", "state-a.json"),
    });
  });

  it("storageState 带路径 → fail 防穿越（仅接受文件名）", async () => {
    const { byName, hostMock } = makeHarness();
    const out = await byName("uitest_open").execute(CTX, {
      url: "https://example.com/",
      storageState: "..\\sec.json",
    });
    expect(isToolError(out)).toBe(true);
    expect(hostMock.openSession).not.toHaveBeenCalled();
  });

  it("storageState 缺失/非法 JSON → fail 受控文案且不回显文件内容（真实 UitestHost，Review Focus 4）", async () => {
    const statesDir = path.join(tmpRoot, "storage-states");
    mkdirSync(statesDir, { recursive: true });
    writeFileSync(
      path.join(statesDir, "broken.json"),
      '{"secret": "CANARY-9f2a"',
    );
    const launch = vi.fn();
    const realHost = new UitestHost({ launch });
    const repo = makeRepoMock();
    const tools = makeUitestTools({
      host: realHost,
      repo: repo as unknown as typeof UitestRepo,
      shotsRootDir: () => tmpRoot,
      storageStatesDir: () => statesDir,
      baselinesDir: () => path.join(tmpRoot, "baselines"),
      // 批 3 传导收口 P2-2：harDir 必填依赖补传（本用例不触 har 面，
      // 传 makeHarness 同款 tmp 子目录——deps 契约对齐）
      harDir: () => path.join(tmpRoot, "har"),
    });
    const open = tools.find((t) => t.name === "uitest_open") as AnyTool;

    const missing = await open.execute(CTX, {
      url: "https://example.com/",
      storageState: "absent.json",
    });
    expect(toolResultText(missing)).toMatch(/storageState 文件不可用: ENOENT/);

    const broken = await open.execute(CTX, {
      url: "https://example.com/",
      storageState: "broken.json",
    });
    const msg = toolResultText(broken);
    expect(msg).toContain("storageState 文件不可用");
    expect(msg).not.toContain("CANARY-9f2a");
    expect(launch).not.toHaveBeenCalled();
  });

  it("observe:true → screencast 装配（newCdp 收到会话 page；start 收 sessionId/send）", async () => {
    const sc = makeScreencastMocks();
    const { byName } = makeHarness({ screencast: sc });
    const out = await byName("uitest_open").execute(CTX, {
      url: "https://example.com/",
      observe: true,
    });
    expect(out).toContain("观察流已启动");
    expect(sc.startScreencastFn).toHaveBeenCalledTimes(1);
    const deps = sc.startScreencastFn.mock.calls[0][0];
    expect(deps.sessionId).toBe(5);
    expect(deps.send).toBe(sc.sendFrame);
    // newCdp 闭包绑定会话 page：经 startScreencast 收到的闭包调通返回 mock cdp
    expect(sc.newCdp).toHaveBeenCalledTimes(1);
    expect(sc.newCdp.mock.calls[0][0]).toHaveProperty("locator");
    await expect(deps.newCdp()).resolves.toBe(sc.cdp);
  });

  it("observe:true 但未注入装配 → 跳过观察流不报错", async () => {
    const { byName } = makeHarness();
    const out = await byName("uitest_open").execute(CTX, {
      url: "https://example.com/",
      observe: true,
    });
    expect(out).toContain("跳过");
  });

  it("screencast 启动失败 → open 仍成功、CDP 会话被兜底 detach（T7 交接注记）", async () => {
    const sc = makeScreencastMocks();
    sc.startScreencastFn.mockImplementation(
      async (d: { newCdp: () => Promise<unknown> }) => {
        await d.newCdp();
        throw new Error("startScreencast 失败");
      },
    );
    const { byName } = makeHarness({ screencast: sc });
    const out = await byName("uitest_open").execute(CTX, {
      url: "https://example.com/",
      observe: true,
    });
    expect(toolResultText(out)).toContain("https://example.com/");
    expect(toolResultText(out)).toContain("观察流启动失败");
    expect(sc.cdp.detach).toHaveBeenCalledTimes(1);
  });
});

describe("uitest_snapshot", () => {
  it("小快照原样返回", async () => {
    const { byName } = makeHarness({
      page: makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE }),
    });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await byName("uitest_snapshot").execute(CTX, {});
    expect(out).toBe(ARIA_SAMPLE);
  });

  it("超 16KB 截断回喂；aria 表按全文解析缓存（16KB 外 ref 仍可折算）", async () => {
    const head = '- button "顶部" [ref=e1]';
    const filler = "x".repeat(17 * 1024);
    const deep = '- button "深处按钮" [ref=e99]';
    const bigText = `${head}\n${filler}\n${deep}`;
    const page = makePage({ bodyText: "x", ariaSnapshot: bigText });
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = (await byName("uitest_snapshot").execute(CTX, {})) as string;
    // 按行边界截断（终审修复）：回喂正文是原文的前缀、不超上限，切点处是换行
    const body = out.slice(0, out.indexOf("\n…（快照超 16KB"));
    expect(body.length).toBeLessThanOrEqual(16 * 1024);
    expect(bigText.startsWith(body)).toBe(true);
    expect(bigText[body.length]).toBe("\n");
    expect(out).toContain("截断");
    expect(out).not.toContain(deep);
    // PA 批 1 Task 3：截断文案指向 locators/depth 两个出路并标注总字符数
    expect(out).toContain(`共 ${bigText.length} 字符`);
    expect(out).toContain("depth");
    // 16KB 之外的 ref 仍命中 aria 表 → 折算 role+name 定位链
    await byName("uitest_act").execute(CTX, { action: "click", ref: "e99" });
    expect(page.getByRole).toHaveBeenCalledWith("button", { name: "深处按钮" });
    expect(page.roleLocator.click).toHaveBeenCalledTimes(1);
  });

  it("截断点落在 ref 中间时退到上一行，不把 ref 切成另一个 ref", async () => {
    const head = '- button "顶部" [ref=e1]';
    const tail = '- cell "45-4" [ref=e4300]';
    // 让 16384 处恰好落在末行 `[ref=e4300]` 内：硬切会留下 `- cell "45-4" [ref=e430`
    const filler = "x".repeat(16 * 1024 - 23 - head.length - 2);
    const bigText = `${head}\n${filler}\n${tail}`;
    expect(bigText.slice(16 * 1024 - 23, 16 * 1024)).toBe(
      '- cell "45-4" [ref=e430',
    );
    const page = makePage({ bodyText: "x", ariaSnapshot: bigText });
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = (await byName("uitest_snapshot").execute(CTX, {})) as string;
    const body = out.slice(0, out.indexOf("\n…（快照超 16KB"));
    expect(body).not.toContain("[ref=e430");
    expect(bigText.startsWith(body)).toBe(true);
    expect(bigText[body.length]).toBe("\n");
  });

  it("无活跃会话 → fail 引导 uitest_open", async () => {
    const harness = makeHarness();
    harness.hostMock.forSession.mockReturnValue(null);
    const out = await harness.byName("uitest_snapshot").execute(CTX, {});
    expect(toolResultText(out)).toMatch(/先调用 uitest_open/);
  });

  it("以 ai 模式取快照并带 5 秒超时（D1：默认模式无 ref）", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    await byName("uitest_snapshot").execute(CTX, {});
    expect(page.bodyLocator.ariaSnapshot).toHaveBeenCalledWith({
      mode: "ai",
      timeout: 5000,
    });
  });

  it("快照不含任何 ref → 原样返回，不报错", async () => {
    const text = '- heading "空页"';
    const { byName } = makeHarness({
      page: makePage({ bodyText: "x", ariaSnapshot: text }),
    });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    expect(await byName("uitest_snapshot").execute(CTX, {})).toBe(text);
  });

  it("定向快照：locators 唯一命中 → 取该元素子树，depth 透传", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const rowSnap = '- row [ref=e18]:\n  - cell "订单0" [ref=e19]';
    page.roleLocator.ariaSnapshot.mockResolvedValue(rowSnap);
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await byName("uitest_snapshot").execute(CTX, {
      locators: [{ by: "role", role: "row" }],
      depth: 4,
    });
    expect(out).toBe(rowSnap);
    expect(page.getByRole).toHaveBeenCalledWith("row", undefined);
    expect(page.roleLocator.ariaSnapshot).toHaveBeenCalledWith({
      mode: "ai",
      timeout: 5000,
      depth: 4,
    });
  });

  it("定向快照：命中多个元素 → fail 给出细化建议", async () => {
    const page = makePage({
      bodyText: "x",
      ariaSnapshot: ARIA_SAMPLE,
      roleCount: 3,
    });
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await byName("uitest_snapshot").execute(CTX, {
      locators: [{ by: "role", role: "row" }],
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("命中 3 个元素");
    expect(toolResultText(out)).toContain("nth-child");
    expect(page.roleLocator.ariaSnapshot).not.toHaveBeenCalled();
  });

  it("定向解析轮询窗：窗尽（2 秒）仍未命中 → fail 受控文案，期间持续重试", async () => {
    const page = makePage({
      bodyText: "x",
      ariaSnapshot: ARIA_SAMPLE,
      roleCount: 0,
    });
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const pending = byName("uitest_snapshot").execute(CTX, {
        locators: [{ by: "role", role: "row" }],
      });
      await vi.advanceTimersByTimeAsync(2500);
      const out = await pending;
      expect(toolResultText(out)).toContain(
        "定向快照失败：定位链未命中——请确认元素已渲染，或调整 locators",
      );
      expect(page.roleLocator.count.mock.calls.length).toBeGreaterThanOrEqual(
        10,
      );
      expect(page.roleLocator.ariaSnapshot).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("定向快照：目标在取快照前消失 → fail「读取页面快照失败」", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    page.roleLocator.ariaSnapshot.mockRejectedValue(
      new Error("Selector does not match any element"),
    );
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await byName("uitest_snapshot").execute(CTX, {
      locators: [{ by: "role", role: "row" }],
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("读取页面快照失败");
  });

  it("locators 传空数组 → 按整页处理", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await byName("uitest_snapshot").execute(CTX, { locators: [] });
    expect(out).toBe(ARIA_SAMPLE);
    expect(page.bodyLocator.ariaSnapshot).toHaveBeenCalledTimes(1);
    expect(page.roleLocator.ariaSnapshot).not.toHaveBeenCalled();
  });

  it("aria 表：定向快照只增补，既有 ref 仍可用", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    page.cssLocator.ariaSnapshot.mockResolvedValue('- button "提交" [ref=e9]');
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    await byName("uitest_snapshot").execute(CTX, {});
    await byName("uitest_snapshot").execute(CTX, {
      locators: [{ by: "css", selector: "#form" }],
    });
    await byName("uitest_act").execute(CTX, { action: "click", ref: "e9" });
    expect(page.getByRole).toHaveBeenCalledWith("button", { name: "提交" });
    await byName("uitest_act").execute(CTX, { action: "click", ref: "e5" });
    expect(page.getByRole).toHaveBeenCalledWith("button", { name: "登录" });
  });

  it("aria 表：定向快照里重现的既有 ref 被新条目覆盖", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    page.cssLocator.ariaSnapshot.mockResolvedValue('- button "退出" [ref=e5]');
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    await byName("uitest_snapshot").execute(CTX, {});
    await byName("uitest_snapshot").execute(CTX, {
      locators: [{ by: "css", selector: "#header" }],
    });
    await byName("uitest_act").execute(CTX, { action: "click", ref: "e5" });
    expect(page.getByRole).toHaveBeenCalledWith("button", { name: "退出" });
    expect(page.getByRole).not.toHaveBeenCalledWith("button", { name: "登录" });
  });

  it("aria 表：整页快照整体替换，旧 ref 失效", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    await byName("uitest_snapshot").execute(CTX, {});
    page.bodyLocator.ariaSnapshot.mockResolvedValue('- button "退出" [ref=e1]');
    await byName("uitest_snapshot").execute(CTX, {});
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "e5",
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("e5");
    expect(page.getByRole).not.toHaveBeenCalledWith("button", { name: "登录" });
  });

  it("aria 表：locators 传空数组按整页处理，整体替换", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    await byName("uitest_snapshot").execute(CTX, {});
    page.bodyLocator.ariaSnapshot.mockResolvedValue('- button "退出" [ref=e1]');
    await byName("uitest_snapshot").execute(CTX, { locators: [] });
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "e5",
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("e5");
    expect(page.getByRole).not.toHaveBeenCalledWith("button", { name: "登录" });
  });

  it("定向快照：解析后计数抛错 → 受控文案", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    page.roleLocator.count
      .mockResolvedValueOnce(1)
      .mockRejectedValueOnce(new Error("Execution context was destroyed"));
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await byName("uitest_snapshot").execute(CTX, {
      locators: [{ by: "role", role: "row" }],
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("定向快照失败");
    expect(toolResultText(out)).toContain("Execution context was destroyed");
    expect(page.roleLocator.ariaSnapshot).not.toHaveBeenCalled();
  });

  it("depth 只收 1–20 的整数", () => {
    const { byName } = makeHarness();
    const schema = byName("uitest_snapshot").parameters as {
      safeParse(input: unknown): { success: boolean };
    };
    expect(schema.safeParse({ depth: 0 }).success).toBe(false);
    expect(schema.safeParse({ depth: 21 }).success).toBe(false);
    expect(schema.safeParse({ depth: 2.5 }).success).toBe(false);
    expect(schema.safeParse({ depth: 20 }).success).toBe(true);
  });

  it("PA 批 3：快照含 iframe → 末尾另起一行附 frame 图例；超 16KB 时图例仍在截断提示之后", async () => {
    const text = '- iframe [ref=e3]:\n  - button "框内" [ref=f5e2]';
    const page = makeFramePage(text);
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    expect(await byName("uitest_snapshot").execute(CTX, {})).toBe(
      `${text}\n[frame 图例] f5=#outer`,
    );
    const big = makeFramePage(`${"x".repeat(17 * 1024)}\n${text}`);
    const second = makeHarness({ page: big });
    await second
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    const out = (await second
      .byName("uitest_snapshot")
      .execute(CTX, {})) as string;
    expect(out).toContain("快照超 16KB 已截断");
    expect(out.endsWith("\n[frame 图例] f5=#outer")).toBe(true);
  });

  it("PA 批 3：主 frame 整页导航后（f 前缀）：图例 f3=主页面，除 body 外没有任何定位调用", async () => {
    const page = makePage({
      bodyText: "x",
      ariaSnapshot: '- button "第二页按钮" [ref=f3e4]',
    });
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    expect(await byName("uitest_snapshot").execute(CTX, {})).toBe(
      '- button "第二页按钮" [ref=f3e4]\n[frame 图例] f3=主页面',
    );
    expect(page.locator.mock.calls.map((call) => call[0])).toEqual(["body"]);
  });

  it("PA 批 3：带 frames 取子 frame：在该 frame 内取 body、按定向增补 aria 表，图例给该 frame 的路径", async () => {
    const page = makeFramePage(ARIA_SAMPLE);
    const frameSnap = '- button "框内" [ref=f5e2]';
    page.scope.locator.mockReturnValue(
      makeLocator({ count: 1, snapshot: frameSnap }),
    );
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    await byName("uitest_snapshot").execute(CTX, {});
    const out = await byName("uitest_snapshot").execute(CTX, {
      frames: [[{ by: "css", selector: "#outer" }]],
    });
    expect(out).toBe(`${frameSnap}\n[frame 图例] f5=#outer`);
    expect(page.bodyLocator.ariaSnapshot).toHaveBeenCalledTimes(1);
    await byName("uitest_act").execute(CTX, { action: "click", ref: "e5" });
    expect(page.getByRole).toHaveBeenCalledWith("button", { name: "登录" });
  });

  it("PA 批 3：frames 与 locators 同传 → locators 在该 frame 内定向，图例给该 frame 的路径", async () => {
    const page = makeFramePage(ARIA_SAMPLE);
    const rowSnap = '- row [ref=f5e2]:\n  - cell "框内单元格" [ref=f5e3]';
    const row = makeLocator({ count: 1, snapshot: rowSnap });
    page.scope.locator.mockImplementation((selector: string) =>
      selector === "body" ? makeLocator({ count: 1 }) : row,
    );
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await byName("uitest_snapshot").execute(CTX, {
      locators: [{ by: "css", selector: "#row" }],
      frames: [[{ by: "css", selector: "#outer" }]],
    });
    expect(out).toBe(`${rowSnap}\n[frame 图例] f5=#outer`);
    expect(page.scope.locator).toHaveBeenCalledWith("#row");
    expect(page.frameLocator.ariaSnapshot).not.toHaveBeenCalled();
  });

  it("PA 批 3：frame 路径错误（某层指向非 iframe）→ 定向快照失败并带原因，立即返回不进轮询窗", async () => {
    const page = makeFramePage(ARIA_SAMPLE);
    const broken = makeLocator({});
    broken.count.mockRejectedValue(
      new Error(
        'Selector "#outer" resolved to <div id="outer">…, <iframe> was expected',
      ),
    );
    page.scope.locator.mockReturnValue(broken);
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const out = await byName("uitest_snapshot").execute(CTX, {
        frames: [[{ by: "css", selector: "#outer" }]],
      });
      expect(toolResultText(out)).toContain(
        "定向快照失败：frame 路径第 1 层无法进入",
      );
      expect(toolResultText(out)).not.toContain("进入 frame 失败");
      expect(toolResultText(out)).not.toContain(
        "请确认元素已渲染，或调整 locators",
      );
      expect(page.scope.locator).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("定向解析轮询窗：目标 500ms 后才渲染 → 2 秒窗内命中即成功，不立即判未命中", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const rowSnap = '- row [ref=e18]:\n  - cell "订单0" [ref=e19]';
    page.roleLocator.ariaSnapshot.mockResolvedValue(rowSnap);
    page.roleLocator.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(1);
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const pending = byName("uitest_snapshot").execute(CTX, {
        locators: [{ by: "role", role: "row" }],
      });
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toBe(rowSnap);
      expect(page.roleLocator.count).toHaveBeenCalledTimes(7);
    } finally {
      vi.useRealTimers();
    }
  });

  it("定向解析轮询窗：frame 路径稍后才渲染 → 同样在窗内重试，命中后取该 frame 子树", async () => {
    const page = makeFramePage(ARIA_SAMPLE);
    const frameSnap = '- button "框内" [ref=f5e2]';
    page.scope.locator.mockReturnValue(
      makeLocator({ count: 1, snapshot: frameSnap }),
    );
    page.frameLocator.count
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(0)
      .mockResolvedValueOnce(1);
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const pending = byName("uitest_snapshot").execute(CTX, {
        frames: [[{ by: "css", selector: "#outer" }]],
      });
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toBe(`${frameSnap}\n[frame 图例] f5=#outer`);
    } finally {
      vi.useRealTimers();
    }
  });

  it("定向解析轮询窗：frame 路径窗尽（2 秒）仍未命中 → fail「进入 frame 失败」并指向 frames 路径", async () => {
    const page = makeFramePage(ARIA_SAMPLE);
    page.frameLocator.count.mockResolvedValue(0);
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const pending = byName("uitest_snapshot").execute(CTX, {
        frames: [[{ by: "css", selector: "#outer" }]],
      });
      await vi.advanceTimersByTimeAsync(2500);
      const out = await pending;
      expect(toolResultText(out)).toContain(
        "定向快照失败：进入 frame 失败（定位链未命中）——请确认 iframe 已渲染，或检查 frames 路径",
      );
      expect(page.frameLocator.count.mock.calls.length).toBeGreaterThanOrEqual(
        10,
      );
      expect(page.bodyLocator.ariaSnapshot).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("定向解析轮询窗：frames 与 locators 同传、frame 进得去但定位链窗尽 → 窗尽文案是定位链那条", async () => {
    const page = makeFramePage(ARIA_SAMPLE);
    // #outer 命中 1（frameLocator.count 缺省）——每轮都进得去 frame；
    // 框内 #row 零命中——未命中的是定位链，不是 frame 路径
    page.scope.locator.mockReturnValue(makeLocator({ count: 0 }));
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const pending = byName("uitest_snapshot").execute(CTX, {
        locators: [{ by: "css", selector: "#row" }],
        frames: [[{ by: "css", selector: "#outer" }]],
      });
      await vi.advanceTimersByTimeAsync(2500);
      const out = await pending;
      expect(toolResultText(out)).toContain(
        "定向快照失败：定位链未命中——请确认元素已渲染，或调整 locators",
      );
      // 不是 frame 路径那条（frames 非空不该把窗尽文案一律换成进 frame 失败）
      expect(toolResultText(out)).not.toContain("进入 frame 失败");
      expect(toolResultText(out)).not.toContain("检查 frames 路径");
      expect(page.frameLocator.count.mock.calls.length).toBeGreaterThanOrEqual(
        10,
      );
      expect(page.scope.locator).toHaveBeenCalledWith("#row");
      expect(page.bodyLocator.ariaSnapshot).not.toHaveBeenCalled();
      expect(page.frameLocator.ariaSnapshot).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("uitest_act", () => {
  async function prepared(page: PageMock) {
    const harness = makeHarness({ page });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_snapshot").execute(CTX, {});
    return harness;
  }

  it("ref 所在 frame 的路径未能确定（iframe 行下、探测无果）→ fail 引导重拍或直供，不落到主 frame", async () => {
    const page = makePage({
      bodyText: "x",
      ariaSnapshot: '- iframe [ref=e6]:\n  - button "内层" [ref=f1e3]',
    });
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "f1e3",
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("所在 iframe 的路径未能确定");
    expect(toolResultText(out)).toContain("frames 直供");
    expect(page.getByRole).not.toHaveBeenCalled();
  });

  it("按 ref 操作 iframe 内元素：步骤带 frames，经 #outer 进入后按 role 定位", async () => {
    const page = makeFramePage(
      '- iframe [ref=e3]:\n  - button "框内" [ref=f5e2]',
    );
    const { byName } = await prepared(page);
    expect(
      await byName("uitest_act").execute(CTX, { action: "click", ref: "f5e2" }),
    ).toContain("已执行 click");
    expect(page.scope.getByRole).toHaveBeenCalledWith("button", {
      name: "框内",
    });
    expect(page.innerButton.click).toHaveBeenCalledTimes(1);
    expect(page.getByRole).not.toHaveBeenCalled();
  });

  it("ref 与 frames 同传 → fail，不静默忽略其一（frames: [] 也算传了）", async () => {
    const page = makeFramePage('- button "框内" [ref=f5e2]');
    const { byName } = await prepared(page);
    for (const frames of [[[{ by: "css", selector: "#outer" }]], []]) {
      const out = await byName("uitest_act").execute(CTX, {
        action: "click",
        ref: "f5e2",
        frames,
      });
      expect(isToolError(out)).toBe(true);
      expect(toolResultText(out)).toContain("ref 与 frames 不可同传");
    }
    expect(page.getByRole).not.toHaveBeenCalled();
  });

  it("locators + frames 直供：经 frame 进入后定位", async () => {
    const page = makeFramePage(ARIA_SAMPLE);
    const { byName } = await prepared(page);
    await byName("uitest_act").execute(CTX, {
      action: "click",
      locators: [{ by: "css", selector: "#in-frame" }],
      frames: [[{ by: "css", selector: "#outer" }]],
    });
    expect(page.scope.locator).toHaveBeenCalledWith("#in-frame");
  });

  it("iframe 内的无名容器 ref：折不出定位链时，引导文案提 locators + frames 直供", async () => {
    const page = makeFramePage("- iframe [ref=e3]:\n  - generic [ref=f5e2]");
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "f5e2",
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("无法折算定位链");
    expect(toolResultText(out)).toContain("locators + frames 直供");
    expect(page.getByRole).not.toHaveBeenCalled();
  });

  it("按 ref 操作 iframe 内元素失败：后缀引导提 locators + frames 直供；主页面元素的后缀不变", async () => {
    const page = makeFramePage(
      '- button "主页面" [ref=e5]\n- iframe [ref=e6]:\n  - button "框内" [ref=f5e2]',
    );
    const { byName } = await prepared(page);
    page.innerButton.click.mockRejectedValue(new Error("元素已变化"));
    const inFrame = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "f5e2",
    });
    expect(toolResultText(inFrame)).toContain("动作 click 失败");
    expect(toolResultText(inFrame)).toContain("locators + frames 直供");
    page.getByRole().click.mockRejectedValue(new Error("元素已变化"));
    const main = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "e5",
    });
    expect(toolResultText(main)).toContain("动作 click 失败");
    expect(toolResultText(main)).not.toContain("locators + frames 直供");
  });

  it("主 frame 整页导航后的无名容器 ref（条目 frames: []）：折不出定位链时仍是主页面文案", async () => {
    const page = makePage({
      bodyText: "x",
      ariaSnapshot: "- generic [ref=f3e7]",
    });
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "f3e7",
    });
    expect(toolResultText(out)).toContain(
      "无法折算定位链——请改用 locators 直供（如 css 选择器）",
    );
    expect(toolResultText(out)).not.toContain("frames 直供");
  });

  it("主 frame 整页导航后的主页面元素（条目 frames: []）动作失败：后缀仍是主页面文案", async () => {
    const page = makePage({
      bodyText: "x",
      ariaSnapshot: '- button "主页面" [ref=f3e5]',
    });
    const { byName } = await prepared(page);
    page.getByRole().click.mockRejectedValue(new Error("元素已变化"));
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "f3e5",
    });
    expect(toolResultText(out)).toContain("动作 click 失败");
    expect(toolResultText(out)).toContain("locators 直供（如 css 选择器）");
    expect(toolResultText(out)).not.toContain("frames 直供");
  });

  it("整页跳转后主页面带 f 前缀的 ref 仍可按 ref 操作", async () => {
    const page = makePage({
      bodyText: "x",
      ariaSnapshot: '- button "第二页按钮" [ref=f3e4]',
    });
    const { byName } = await prepared(page);
    await byName("uitest_act").execute(CTX, { action: "click", ref: "f3e4" });
    expect(page.getByRole).toHaveBeenCalledWith("button", {
      name: "第二页按钮",
    });
    expect(page.roleLocator.click).toHaveBeenCalledTimes(1);
  });

  it("无名非交互元素的 ref → fail 引导 locators 直供", async () => {
    const page = makePage({
      bodyText: "x",
      ariaSnapshot: "- generic [ref=e7]",
    });
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "e7",
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("无法折算定位链");
    expect(toolResultText(out)).toContain("locators 直供");
  });

  it("按 ref 的动作失败 → 文案同时给出直供与重拍两条出路", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    page.roleLocator.click.mockRejectedValue(
      new Error("strict mode violation"),
    );
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "e5",
    });
    expect(toolResultText(out)).toContain("strict mode violation");
    expect(toolResultText(out)).toContain("locators 直供");
    expect(toolResultText(out)).toMatch(/重新.*uitest_snapshot/);
  });

  it("ref 折算：aria 表 → ariaToLocatorChain → driver.act 的 step.locators", async () => {
    const page = makePage({ bodyText: "登录成功", ariaSnapshot: ARIA_SAMPLE });
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "e5",
    });
    expect(toolResultText(out)).toContain("click");
    expect(page.getByRole).toHaveBeenCalledWith("button", { name: "登录" });
    expect(page.roleLocator.click).toHaveBeenCalledTimes(1);
  });

  it("fill 带 value：locator.fill 收值", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const { byName } = await prepared(page);
    await byName("uitest_act").execute(CTX, {
      action: "fill",
      ref: "e6",
      value: "alice",
    });
    expect(page.getByRole).toHaveBeenCalledWith("textbox", { name: "用户名" });
    expect(page.roleLocator.fill).toHaveBeenCalledWith("alice");
  });

  it("locators 直供（css）绕过 aria 表", async () => {
    const page = makePage({ bodyText: "x" });
    const { byName } = await prepared(page);
    await byName("uitest_act").execute(CTX, {
      action: "click",
      locators: [{ by: "css", selector: "#go" }],
    });
    expect(page.locator).toHaveBeenCalledWith("#go");
    expect(page.cssLocator.click).toHaveBeenCalledTimes(1);
  });

  it("ref 与 locators 都缺 → fail「需要 ref 或 locators」", async () => {
    const { byName } = await prepared(makePage({ bodyText: "x" }));
    const out = await byName("uitest_act").execute(CTX, { action: "click" });
    expect(toolResultText(out)).toContain("ref 或 locators");
  });

  it("ref 未命中（未 snapshot/已失效）→ fail 引导 snapshot", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "e404",
    });
    expect(toolResultText(out)).toContain("e404");
    expect(toolResultText(out)).toMatch(/uitest_snapshot/);
    expect(page.getByRole).not.toHaveBeenCalled();
  });

  it("定位链未命中（元素消失）→ fail 引导重新 snapshot", async () => {
    const page = makePage({
      bodyText: "x",
      ariaSnapshot: ARIA_SAMPLE,
      roleCount: 0,
    });
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "e5",
      // 短轮询窗（core 2026-12-07 起 act 定位解析纳入 timeout 轮询窗——
      // 元素异步渲染未到按中间态轮询，窗尽才判「定位链未命中」）
      timeoutMs: 100,
    });
    expect(toolResultText(out)).toContain("定位链未命中");
    expect(toolResultText(out)).toMatch(
      /重新.*uitest_snapshot|uitest_snapshot.*重新/,
    );
  });

  it("动作失败不记轨迹（save_case 汇总不含该步）", async () => {
    const page = makePage({
      bodyText: "x",
      ariaSnapshot: ARIA_SAMPLE,
      roleCount: 0,
    });
    const { byName, repo } = await prepared(page);
    // 同上：短轮询窗让窗尽失败快速结算
    await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "e5",
      timeoutMs: 100,
    });
    await byName("uitest_save_case").execute(CTX, { name: "t" });
    const steps = JSON.parse(
      repo.createCase.mock.calls[0][0].stepsJson,
    ) as Array<{
      kind: string;
    }>;
    expect(steps.map((s) => s.kind)).toEqual(["goto"]);
  });

  // 下面五条各钉一个实现点：路径未确定判定的两个析取条件（各一条）、同传检查先于查表、
  // 条目与直供的空数组都不落键、步骤对象里 frames 紧跟 locators。前四条放「uitest_act」，最后一条放「uitest_save_case」。

  it("iframe 行下的元素即使 ref 无前缀、路径未确定 → 同样拒绝，不落到主 frame", async () => {
    const page = makePage({
      bodyText: "x",
      ariaSnapshot: '- iframe [ref=e6]:\n  - button "内层" [ref=e3]',
    });
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "e3",
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("所在 iframe 的路径未能确定");
    expect(page.getByRole).not.toHaveBeenCalled();
  });

  it("带 f 前缀却不在 iframe 行下、路径未确定（顶层元素前缀不一致）→ 拒绝", async () => {
    const page = makePage({
      bodyText: "x",
      ariaSnapshot: '- button "甲" [ref=f3e4]\n- button "乙" [ref=f5e6]',
    });
    const { byName } = await prepared(page);
    for (const ref of ["f3e4", "f5e6"]) {
      const out = await byName("uitest_act").execute(CTX, {
        action: "click",
        ref,
      });
      expect(isToolError(out), ref).toBe(true);
      expect(toolResultText(out), ref).toContain("所在 iframe 的路径未能确定");
    }
    expect(page.getByRole).not.toHaveBeenCalled();
  });

  it("ref 未命中时与 frames 同传 → 仍报「不可同传」（检查先于查表）", async () => {
    const page = makeFramePage(ARIA_SAMPLE);
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "e404",
      frames: [[{ by: "css", selector: "#outer" }]],
    });
    expect(toolResultText(out)).toContain("ref 与 frames 不可同传");
    expect(toolResultText(out)).not.toContain("未命中");
  });

  it("条目 frames: [] 与直供 frames: [] → 步骤都不落 frames 键", async () => {
    const page = makePage({
      bodyText: "x",
      ariaSnapshot: '- button "第二页按钮" [ref=f3e4]',
    });
    const { byName, repo } = await prepared(page);
    await byName("uitest_act").execute(CTX, { action: "click", ref: "f3e4" });
    await byName("uitest_act").execute(CTX, {
      action: "click",
      locators: [{ by: "css", selector: "#go" }],
      frames: [],
    });
    await byName("uitest_save_case").execute(CTX, { name: "t" });
    const steps = JSON.parse(repo.createCase.mock.calls[0][0].stepsJson);
    expect(steps[1]).toEqual({
      kind: "act",
      action: "click",
      locators: [{ by: "role", role: "button", name: "第二页按钮" }],
    });
    expect(steps[2]).toEqual({
      kind: "act",
      action: "click",
      locators: [{ by: "css", selector: "#go" }],
    });
  });

  // PA 批 4a Task 7 追加：drag 的 to / toRef——直供、按 ref、跨 frame 拒绝、
  // 参数面枚举单份、轨迹键序。
  const DRAG_FRAME_SNAPSHOT = [
    '- button "主页面" [ref=e5]',
    "- iframe [ref=e3]:",
    '  - button "条目" [ref=f5e2]',
    '  - button "回收站" [ref=f5e4]',
  ].join("\n");

  it("PA 批 4a：drag 直供 locators + to → 源 dragTo 目标", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "drag",
      locators: [{ by: "role", role: "button" }],
      to: [{ by: "css", selector: "#bin" }],
      timeoutMs: 300,
    });
    expect(toolResultText(out)).toContain("已执行 drag");
    expect(page.roleLocator.dragTo).toHaveBeenCalledWith(page.cssLocator);
  });

  it("PA 批 4a：drag 缺 to 与 toRef → fail 指明二选一；两者同给 → fail", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const { byName } = await prepared(page);
    const missing = await byName("uitest_act").execute(CTX, {
      action: "drag",
      locators: [{ by: "role", role: "button" }],
      timeoutMs: 300,
    });
    expect(isToolError(missing)).toBe(true);
    expect(toolResultText(missing)).toContain(
      "drag 需要 to（目标定位链）或 toRef（目标 ref）之一",
    );
    const both = await byName("uitest_act").execute(CTX, {
      action: "drag",
      locators: [{ by: "role", role: "button" }],
      to: [{ by: "css", selector: "#bin" }],
      toRef: "e5",
    });
    expect(isToolError(both)).toBe(true);
    expect(toolResultText(both)).toContain("drag 的 to 与 toRef 只给一个");
    expect(page.roleLocator.dragTo).not.toHaveBeenCalled();
  });

  it("PA 批 4a：非 drag 动作带 to / toRef → fail（不静默忽略）", async () => {
    const page = makePage({ bodyText: "x", ariaSnapshot: ARIA_SAMPLE });
    const { byName } = await prepared(page);
    const extras = [{ to: [{ by: "css", selector: "#bin" }] }, { toRef: "e5" }];
    for (const extra of extras) {
      const out = await byName("uitest_act").execute(CTX, {
        action: "click",
        locators: [{ by: "role", role: "button" }],
        ...extra,
      });
      expect(isToolError(out)).toBe(true);
      expect(toolResultText(out)).toContain(
        "只有 drag 动作可以使用 to / toRef",
      );
    }
    expect(page.roleLocator.click).not.toHaveBeenCalled();
  });

  it("PA 批 4a：drag 按 ref + toRef（同在 iframe 内）→ 执行、返回带两端 ref", async () => {
    const page = makeFramePage(DRAG_FRAME_SNAPSHOT);
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "drag",
      ref: "f5e2",
      toRef: "f5e4",
      timeoutMs: 300,
    });
    expect(toolResultText(out)).toContain(
      "已执行 drag（ref f5e2 → toRef f5e4）",
    );
    expect(page.innerButton.dragTo).toHaveBeenCalledWith(page.innerButton);
  });

  it("PA 批 4a：drag 源按 ref、目标直供 to → 目标在源所在的 frame 内解析，回喂只指名源 ref", async () => {
    const page = makeFramePage(DRAG_FRAME_SNAPSHOT);
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "drag",
      ref: "f5e2",
      to: [{ by: "role", role: "button", name: "回收站" }],
      timeoutMs: 300,
    });
    expect(toolResultText(out)).toBe("已执行 drag（ref f5e2）");
    expect(page.scope.getByRole).toHaveBeenCalledWith("button", {
      name: "回收站",
    });
    expect(page.innerButton.dragTo).toHaveBeenCalledWith(page.innerButton);
    expect(page.getByRole).not.toHaveBeenCalled();
  });

  it("PA 批 4a：drag 的源与目标不在同一 frame → fail 指明，不执行", async () => {
    const page = makeFramePage(DRAG_FRAME_SNAPSHOT);
    const { byName } = await prepared(page);
    const byRef = await byName("uitest_act").execute(CTX, {
      action: "drag",
      ref: "e5",
      toRef: "f5e4",
      timeoutMs: 300,
    });
    // 源直供在主 frame、toRef 在框内——同样拒绝（源没有 ref 可指名）
    const mixed = await byName("uitest_act").execute(CTX, {
      action: "drag",
      locators: [{ by: "role", role: "button" }],
      toRef: "f5e4",
      timeoutMs: 300,
    });
    // 两次都没有执行：钉主页面的 roleLocator——跨 frame 比较一旦丢掉，源与
    // 目标都落在主页面的 roleLocator 上、调的是它的 dragTo；框内的
    // innerButton 两种结果下都不会被调，钉它是空钉（终审修复波）
    expect(page.roleLocator.dragTo).not.toHaveBeenCalled();
    expect(isToolError(byRef)).toBe(true);
    expect(toolResultText(byRef)).toContain(
      "拖拽的源与目标须在同一 frame（ref「e5」与 ref「f5e4」不在同一 frame）——跨 frame 的拖拽暂不支持；若两者确在同一 frame，改用 to 直供目标定位链",
    );
    expect(isToolError(mixed)).toBe(true);
    expect(toolResultText(mixed)).toContain(
      "拖拽的源与目标须在同一 frame（locators 直供的源与 ref「f5e4」不在同一 frame）——跨 frame 的拖拽暂不支持；若两者确在同一 frame，改用 to 直供目标定位链",
    );
  });

  it("PA 批 4a：直供 locators + frames 与 toRef 所在 frame 一致 → 允许", async () => {
    const page = makeFramePage(DRAG_FRAME_SNAPSHOT);
    const { byName } = await prepared(page);
    // 与上一条 mixed 子场景同一组 locators，只多一个 frames（写法同快照折算
    // 出的路径）——差别只在 frames，结果就从拒绝变成放行
    const out = await byName("uitest_act").execute(CTX, {
      action: "drag",
      locators: [{ by: "role", role: "button" }],
      frames: [[{ by: "css", selector: "#outer" }]],
      toRef: "f5e4",
      timeoutMs: 300,
    });
    expect(toolResultText(out)).toContain("已执行 drag（toRef f5e4）");
    expect(page.innerButton.dragTo).toHaveBeenCalledWith(page.innerButton);
  });

  it("PA 批 4a：toRef 未命中 aria 表 → fail 提示先 snapshot", async () => {
    const page = makeFramePage(DRAG_FRAME_SNAPSHOT);
    const { byName } = await prepared(page);
    const out = await byName("uitest_act").execute(CTX, {
      action: "drag",
      locators: [{ by: "role", role: "button" }],
      toRef: "f9e9",
      timeoutMs: 300,
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("ref「f9e9」未命中");
  });

  it("PA 批 4a 终审修复波：drag 源按 ref、toRef 折算出的目标链未命中 → 后缀改谈目标（重拍后换 toRef，或 to 直供），不再谈源的 ref", async () => {
    // 目标（回收站）折算出的 role 定位链在替身页里未命中、源（条目）照常命中
    // ——驱动等满窗后抛「拖拽目标定位链未命中」；主页面与 iframe 内各一组
    const missTarget = (
      getByRole: ReturnType<typeof vi.fn>,
      hit: () => ReturnType<typeof makeLocator>,
    ) =>
      getByRole.mockImplementation(
        (_role?: string, options?: { name?: string }) =>
          options?.name === "回收站" ? makeLocator({ count: 0 }) : hit(),
      );
    const main = makePage({
      bodyText: "x",
      ariaSnapshot: [
        '- button "条目" [ref=e5]',
        '- button "回收站" [ref=e6]',
      ].join("\n"),
    });
    missTarget(main.getByRole, () => main.roleLocator);
    const framed = makeFramePage(DRAG_FRAME_SNAPSHOT);
    missTarget(framed.scope.getByRole, () => framed.innerButton);
    for (const { page, source, target } of [
      { page: main, source: "e5", target: "e6" },
      { page: framed, source: "f5e2", target: "f5e4" },
    ]) {
      const { byName } = await prepared(page);
      const out = await byName("uitest_act").execute(CTX, {
        action: "drag",
        ref: source,
        toRef: target,
        timeoutMs: 100,
      });
      expect(isToolError(out)).toBe(true);
      expect(isToolError(out) ? out.message : out).toBe(
        "动作 drag 失败: 拖拽目标定位链未命中——拖拽的目标元素没找到（源已定位到）：页面可能已变化，请重新 uitest_snapshot 后换 toRef，或改用 to 直供目标定位链",
      );
    }
    expect(main.roleLocator.dragTo).not.toHaveBeenCalled();
    expect(framed.innerButton.dragTo).not.toHaveBeenCalled();
  });

  it("PA 批 4a：轨迹里的 drag 步带 to，键序 locators → to → frames，保存时随 stepsJson 落库", async () => {
    const harness = makeHarness({
      page: makeFramePage(DRAG_FRAME_SNAPSHOT),
      ephemeralPage: makeFramePage(DRAG_FRAME_SNAPSHOT),
    });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_snapshot").execute(CTX, {});
    // 带短窗：这一步回归时 300ms 内就以可读文案失败（不带则等满缺省 10 秒
    // 定位窗，超出用例 5 秒上限、只报超时）
    await harness.byName("uitest_act").execute(CTX, {
      action: "drag",
      ref: "f5e2",
      toRef: "f5e4",
      timeoutMs: 300,
    });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "框内拖拽",
      baseUrl: "https://example.com",
    });
    expect(isToolError(out)).toBe(false);
    const steps = JSON.parse(
      harness.repo.createCase.mock.calls[0][0].stepsJson,
    ) as UitestStep[];
    expect(steps[1]).toEqual({
      kind: "act",
      action: "drag",
      locators: [{ by: "role", role: "button", name: "条目" }],
      to: [{ by: "role", role: "button", name: "回收站" }],
      frames: [[{ by: "css", selector: "#outer" }]],
      timeoutMs: 300,
    });
    expect(Object.keys(steps[1])).toEqual([
      "kind",
      "action",
      "locators",
      "to",
      "frames",
      "timeoutMs",
    ]);
  });
});

describe("uitest_extract", () => {
  it("无 locators → 整页 body innerText 回喂", async () => {
    const { byName } = makeHarness({
      page: makePage({ bodyText: "页面正文" }),
    });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await byName("uitest_extract").execute(CTX, {
      description: "正文",
    });
    expect(out).toBe("页面正文");
  });

  it("长文本截 8KB（driver 侧截断）", async () => {
    const { byName } = makeHarness({
      page: makePage({ bodyText: "字".repeat(9000) }),
    });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await byName("uitest_extract").execute(CTX, {
      description: "全文",
    });
    expect((out as string).length).toBe(8 * 1024);
  });

  it("定向 locators → 命中元素子树", async () => {
    const page = makePage({ bodyText: "整页" });
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await byName("uitest_extract").execute(CTX, {
      description: "结果区",
      locators: [{ by: "role", role: "status" }],
    });
    expect(page.getByRole).toHaveBeenCalledWith("status", undefined);
    expect(out).toBe("整页");
  });

  it("PA 批 3：frames 直供——在该 frame 内取值", async () => {
    const page = makeFramePage(ARIA_SAMPLE);
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    page.scope.locator.mockReturnValue(
      makeLocator({ count: 1, text: "框内文本" }),
    );
    expect(
      await byName("uitest_extract").execute(CTX, {
        description: "框内",
        locators: [{ by: "css", selector: "#n" }],
        frames: [[{ by: "css", selector: "#outer" }]],
      }),
    ).toBe("框内文本");
    expect(page.scope.locator).toHaveBeenCalledWith("#n");
  });
});

describe("uitest_expect", () => {
  async function opened(bodyText: string) {
    const harness = makeHarness({ page: makePage({ bodyText }) });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    return harness;
  }

  it("text 命中 → 断言通过（不抛错）", async () => {
    const { byName } = await opened("登录成功");
    const out = await byName("uitest_expect").execute(CTX, {
      matcher: "text",
      args: { text: "登录成功" },
      timeoutMs: 200,
    });
    expect(out).toContain("断言通过");
  });

  it("text 未命中 → 断言失败含 diff（小 timeoutMs 快速收敛）", async () => {
    const { byName } = await opened("注册页");
    const out = await byName("uitest_expect").execute(CTX, {
      matcher: "text",
      args: { text: "登录成功" },
      timeoutMs: 150,
    });
    expect(out).toContain("断言失败");
    expect(out).toContain("登录成功");
    expect(out).toContain("注册页");
  });

  it("not:true 反转：正向未命中 → 断言通过", async () => {
    const { byName } = await opened("注册页");
    const out = await byName("uitest_expect").execute(CTX, {
      matcher: "text",
      args: { text: "登录成功" },
      not: true,
      timeoutMs: 150,
    });
    expect(out).toContain("断言通过");
    expect(out).toContain("not");
  });

  it("expect 记入轨迹且保留 not（save_case 汇总可见）", async () => {
    const { byName, repo } = await opened("注册页");
    await byName("uitest_expect").execute(CTX, {
      matcher: "text",
      args: { text: "登录成功" },
      not: true,
      timeoutMs: 150,
    });
    await byName("uitest_save_case").execute(CTX, { name: "t" });
    const steps = JSON.parse(
      repo.createCase.mock.calls[0][0].stepsJson,
    ) as Array<{
      kind: string;
      not?: boolean;
    }>;
    const expectStep = steps.find((s) => s.kind === "expect");
    expect(expectStep?.not).toBe(true);
  });

  it("PA 批 3：frames 直供——在该 frame 内断言", async () => {
    const page = makeFramePage(ARIA_SAMPLE);
    const { byName } = makeHarness({ page });
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    page.innerButton.innerText.mockResolvedValue("框内文本");
    expect(
      await byName("uitest_expect").execute(CTX, {
        matcher: "text",
        args: { text: "框内文本" },
        locators: [{ by: "role", role: "button" }],
        frames: [[{ by: "css", selector: "#outer" }]],
        timeoutMs: 500,
      }),
    ).toContain("断言通过");
    expect(page.scope.getByRole).toHaveBeenCalledWith("button", undefined);
    expect(page.getByRole).not.toHaveBeenCalled();
  });
});

describe("uitest_screenshot", () => {
  it("driver 截图 → repo.saveSessionScreenshot(sessionId, buf, root) → 回喂相对路径", async () => {
    const { byName, repo } = makeHarness();
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await byName("uitest_screenshot").execute(CTX, {
      note: "证据",
    });
    expect(repo.saveSessionScreenshot).toHaveBeenCalledWith(
      5,
      expect.any(Buffer),
      tmpRoot,
    );
    expect(out).toContain("uitest/session/5/shot-123.png");
  });

  it("screenshot 记入轨迹（save_case 汇总含 screenshot 步）", async () => {
    const { byName, repo } = makeHarness();
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    await byName("uitest_screenshot").execute(CTX, { note: "取证" });
    await byName("uitest_save_case").execute(CTX, { name: "t" });
    const steps = JSON.parse(
      repo.createCase.mock.calls[0][0].stepsJson,
    ) as Array<{
      kind: string;
      note?: string;
    }>;
    const shot = steps.find((s) => s.kind === "screenshot");
    expect(shot?.note).toBe("取证");
  });
});

describe("uitest_save_case", () => {
  /** 标准动作序列：open → snapshot（不进）→ act（ref 折算）→ extract（不进）→ expect → screenshot */
  async function runTypicalSession(harness: ReturnType<typeof makeHarness>) {
    const { byName } = harness;
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    await byName("uitest_snapshot").execute(CTX, {});
    await byName("uitest_act").execute(CTX, { action: "click", ref: "e5" });
    await byName("uitest_extract").execute(CTX, { description: "正文" });
    await byName("uitest_expect").execute(CTX, {
      matcher: "text",
      args: { text: "登录成功" },
      timeoutMs: 200,
    });
    await byName("uitest_screenshot").execute(CTX, { note: "登录后" });
  }

  it("轨迹白名单汇总（Review Focus 3）：goto/act/expect/screenshot 进，snapshot/extract 不进；act 带折算定位链", async () => {
    const harness = makeHarness();
    await runTypicalSession(harness);
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "登录冒烟",
      description: "首版",
      baseUrl: "https://example.com",
    });
    expect(isToolError(out)).toBe(false);
    const input = harness.repo.createCase.mock.calls[0][0];
    expect(input).toMatchObject({
      userId: 3,
      workspaceId: 7,
      name: "登录冒烟",
    });
    const steps = JSON.parse(input.stepsJson) as Array<Record<string, unknown>>;
    expect(steps.map((s) => s.kind)).toEqual([
      "goto",
      "act",
      "expect",
      "screenshot",
    ]);
    expect(steps[0]).toEqual({ kind: "goto", url: "https://example.com/" });
    expect(steps[1]).toMatchObject({
      kind: "act",
      action: "click",
      locators: [{ by: "role", role: "button", name: "登录" }],
    });
    expect(steps[2]).toMatchObject({
      kind: "expect",
      matcher: "text",
      args: { text: "登录成功" },
    });
  });

  it("PA 批 3：会话轨迹里的按 ref 步骤带 frames，保存时随 stepsJson 落库", async () => {
    const page = makeFramePage(
      '- iframe [ref=e3]:\n  - button "框内" [ref=f5e2]',
    );
    const harness = makeHarness({
      page,
      ephemeralPage: makeFramePage(ARIA_SAMPLE),
    });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_snapshot").execute(CTX, {});
    await harness
      .byName("uitest_act")
      .execute(CTX, { action: "click", ref: "f5e2" });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "框内点击",
      baseUrl: "https://example.com",
    });
    expect(isToolError(out)).toBe(false);
    const steps = JSON.parse(
      harness.repo.createCase.mock.calls[0][0].stepsJson,
    );
    expect(steps[1]).toEqual({
      kind: "act",
      action: "click",
      locators: [{ by: "role", role: "button", name: "框内" }],
      frames: [[{ by: "css", selector: "#outer" }]],
    });
  });

  it("PA 批 3：步骤对象里 frames 键紧跟 locators", async () => {
    const page = makeFramePage(
      '- iframe [ref=e3]:\n  - button "框内" [ref=f5e2]',
    );
    const harness = makeHarness({
      page,
      ephemeralPage: makeFramePage(ARIA_SAMPLE),
    });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_snapshot").execute(CTX, {});
    await harness
      .byName("uitest_act")
      .execute(CTX, { action: "fill", ref: "f5e2", value: "x" });
    await harness.byName("uitest_expect").execute(CTX, {
      matcher: "visible",
      args: {},
      locators: [{ by: "role", role: "button" }],
      frames: [[{ by: "css", selector: "#outer" }]],
      timeoutMs: 500,
    });
    const out = await harness
      .byName("uitest_save_case")
      .execute(CTX, { name: "t" });
    expect(isToolError(out)).toBe(false);
    const steps = JSON.parse(
      harness.repo.createCase.mock.calls[0][0].stepsJson,
    );
    expect(Object.keys(steps[1])).toEqual([
      "kind",
      "action",
      "locators",
      "frames",
      "value",
    ]);
    expect(Object.keys(steps[2])).toEqual([
      "kind",
      "matcher",
      "args",
      "locators",
      "frames",
      "timeoutMs",
    ]);
  });

  it("验证全绿：回喂文案含通过率；run 时序 createRun→recordStepResult→finishRun；ephemeral 必 close", async () => {
    const harness = makeHarness();
    await runTypicalSession(harness);
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "登录冒烟",
    });
    const text = toolResultText(out);
    expect(text).toContain("41");
    expect(text).toContain("4/4");
    expect(text).toContain("100%");
    expect(text).toContain("passed");
    const { repo, ephemeralCloses } = harness;
    expect(repo.createRun).toHaveBeenCalledWith(
      expect.objectContaining({
        caseId: 41,
        triggerType: "ai",
        sessionId: 5,
        stepsSnapshotJson: expect.any(String),
      }),
    );
    expect(repo.recordStepResult).toHaveBeenCalledTimes(4);
    expect(repo.finishRun).toHaveBeenCalledWith(
      77,
      expect.objectContaining({
        status: "passed",
        passedSteps: 4,
        totalSteps: 4,
      }),
    );
    // DR60：通过的运行没有失败归类——finishRun 只在 `!== undefined` 时落
    // 键，这里传过去的 failureCategory 就是 undefined，等于没落这个键
    // （真库上该列为 null 由 E2E 路径 M 场景 3b 钉）
    const finishArg = repo.finishRun.mock.calls[0]![1] as Record<
      string,
      unknown
    >;
    expect(finishArg.failureCategory).toBeUndefined();
    // screenshot 步产物落 runs 域（occurrence 0——无重复 index 无后缀）
    expect(repo.saveStepScreenshot).toHaveBeenCalledWith(
      77,
      3,
      expect.any(Buffer),
      tmpRoot,
      0,
    );
    expect(ephemeralCloses).toHaveLength(1);
    expect(ephemeralCloses[0]).toHaveBeenCalledTimes(1);
  });

  it("验证重放的 finishRun：durationMs 不含块汇总行（终审修复 F-M1）——子行 10 + 20、汇总 30 → 30（不是 60）", async () => {
    const harness = makeHarness();
    await runTypicalSession(harness);
    // 带块的 outcomes（runner 平铺口径：子行与汇总行的 index 都是父步的）：
    // 两轮 goto 各一行 + 一条「共 2 轮」的 loop 汇总行（durationMs 已覆盖子行）
    runnerOverride.next = async () => ({
      status: "passed",
      outcomes: [
        { index: 0, kind: "goto", status: "passed", durationMs: 10 },
        { index: 0, kind: "goto", status: "passed", durationMs: 20 },
        {
          index: 0,
          kind: "loop",
          status: "passed",
          durationMs: 30,
          detail: "共 2 轮",
        },
      ],
    });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "登录冒烟",
    });
    expect(isToolError(out)).toBe(false);
    // 步骤结果行三行照落（步骤计数的口径不动）；耗时只数子行
    expect(harness.repo.recordStepResult).toHaveBeenCalledTimes(3);
    expect(harness.repo.finishRun).toHaveBeenCalledWith(
      77,
      expect.objectContaining({ status: "passed", durationMs: 30 }),
    );
  });

  it("验证失败：通过率/首失败 detail 回喂；失败步强制截图；run 收口 failed", async () => {
    // 临时页动作即拒（click reject）→ 重放 act 快速失败：不依赖定位链
    // 窗尽路径（core 2026-12-07 起 act 定位解析纳入 timeout 轮询窗，窗尽
    // 才判「定位链未命中」，默认 10s 窗会让本用例跑满窗）；即时拒绝同
    // 避开 expect 轮询与 runner race 的同界竞态（core T4 已文档化的
    // 先到先停边界）
    const ephemeralPage = makePage({ bodyText: "登录成功" });
    ephemeralPage.roleLocator.click.mockRejectedValue(
      new Error("元素不可点击"),
    );
    const harness = makeHarness({ ephemeralPage });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_snapshot").execute(CTX, {});
    await harness
      .byName("uitest_act")
      .execute(CTX, { action: "click", ref: "e5" });
    await harness.byName("uitest_expect").execute(CTX, {
      matcher: "text",
      args: { text: "登录成功" },
      timeoutMs: 200,
    });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "登录冒烟",
    });
    const text = toolResultText(out);
    expect(text).toContain("1/3");
    expect(text).toContain("33%");
    expect(text).toContain("failed");
    expect(text).toContain("步骤 2");
    expect(text).toContain("act");
    expect(text).toContain("元素不可点击");
    expect(harness.repo.finishRun).toHaveBeenCalledWith(
      77,
      expect.objectContaining({
        status: "failed",
        failedSteps: 1,
        totalSteps: 3,
        // DR60：failed 运行没有运行级 error，取第一个失败步的 detail
        // 「元素不可点击」归类——不命中词表任何类目 → unknown
        failureCategory: "unknown",
      }),
    );
    // 失败步（index 1）强制截图落 runs 域（occurrence 0——无重复 index）
    expect(harness.repo.saveStepScreenshot).toHaveBeenCalledWith(
      77,
      1,
      expect.any(Buffer),
      tmpRoot,
      0,
    );
    expect(harness.ephemeralCloses[0]).toHaveBeenCalledTimes(1);
  });

  /** EN11（工程版批 3 Task 4）：失败步 aria 快照回喂——ephemeral page 挂
   *  ariaSnapshot 面即经 makePlaywrightDriver 接线（16KB 截断在 driver
   *  面），runner 失败步补捕 outcome.ariaSnapshot，save_case 回喂成段 */
  it("失败步 ariaSnapshot 在 outcome → 回喂含 aria 段（截断标注）；网络条目空 → 无网络段", async () => {
    const ephemeralPage = makePage({ bodyText: "登录成功" });
    // >16KB：截断标注由 driver 面追加（16384 + 「…（截断）」）
    const bigAria = `- button "提交" [ref=e9]\n${"x".repeat(17000)}`;
    Object.assign(ephemeralPage, {
      ariaSnapshot: vi.fn(async () => bigAria),
      // on 面在场但不 fire 事件 → network() 有面零条目 → 摘要段省略
      on: vi.fn(),
    });
    ephemeralPage.cssLocator.click.mockRejectedValue(new Error("元素不可点击"));
    const harness = makeHarness({ ephemeralPage });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_act").execute(CTX, {
      action: "click",
      locators: [{ by: "css", selector: "#go" }],
    });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "自愈",
    });
    const text = toolResultText(out);
    expect(text).toContain("失败步 aria 快照（自愈上下文）：");
    expect(text).toContain('- button "提交" [ref=e9]');
    expect(text).toContain("…（截断）");
    // 网络记录面在场但零条目 → 无网络摘要段
    expect(text).not.toContain("本次重放网络请求");
  });

  /** EN11（工程版批 3 Task 4，裁定 4）：网络摘要段——EN9 记录面经
   *  makePlaywrightDriver 的 page.on 三事件接线；goto 步内 fire
   *  request/requestfinished 配对补 status */
  it("run failed + 网络条目在 → 回喂含网络摘要段（#N method url → status）", async () => {
    const { page: ephemeralPage, handlers: netHandlers } = pageWithEvents(
      makePage({ bodyText: "登录成功" }),
    );
    const fakeReq = (url: string, method: string) => ({
      url: () => url,
      method: () => method,
      response: async () => ({ status: () => 200 }),
    });
    ephemeralPage.goto.mockImplementation(async () => {
      for (const h of netHandlers.get("request") ?? []) {
        h(fakeReq("https://api.example.com/login", "GET"));
      }
      for (const h of netHandlers.get("requestfinished") ?? []) {
        h(fakeReq("https://api.example.com/login", "GET"));
      }
    });
    ephemeralPage.cssLocator.click.mockRejectedValue(new Error("元素不可点击"));
    const harness = makeHarness({ ephemeralPage });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_act").execute(CTX, {
      action: "click",
      locators: [{ by: "css", selector: "#go" }],
    });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "自愈",
    });
    const text = toolResultText(out);
    expect(text).toContain("本次重放网络请求（1 条）：");
    expect(text).toContain("#0 GET https://api.example.com/login → 200");
    // 无 aria 面（page 无 ariaSnapshot 键）→ 无 aria 段
    expect(text).not.toContain("失败步 aria 快照");
  });

  /** P3-6（批 3 final review 挂账，Task 5 顺手收）：网络摘要超限截断须
   *  标注总数——照 uitest_har「其余 X 条截断」先例，LLM 不把已列 20 条
   *  误判为全集（自愈关联「接口挂了」时漏看第 21+ 条） */
  it("网络条目 >20 → 摘要尾部含「其余 N 条截断」且计数按总数（P3-6）", async () => {
    const { page: ephemeralPage, handlers: netHandlers } = pageWithEvents(
      makePage({ bodyText: "登录成功" }),
    );
    const fakeReq = (url: string, method: string) => ({
      url: () => url,
      method: () => method,
    });
    // 25 条请求（只 fire request 不配对——status 缺席即「未完成」语义）
    ephemeralPage.goto.mockImplementation(async () => {
      for (let i = 0; i < 25; i++) {
        for (const h of netHandlers.get("request") ?? []) {
          h(fakeReq(`https://api.example.com/item-${i}`, "GET"));
        }
      }
    });
    ephemeralPage.cssLocator.click.mockRejectedValue(new Error("元素不可点击"));
    const harness = makeHarness({ ephemeralPage });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_act").execute(CTX, {
      action: "click",
      locators: [{ by: "css", selector: "#go" }],
    });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "自愈",
    });
    const text = toolResultText(out);
    // 计数按总数（非已列条数）+ 尾部截断标注（N=总数-20）+ 末条止于 #19
    expect(text).toContain("本次重放网络请求（25 条）：");
    expect(text).toContain("#19 GET https://api.example.com/item-19 → 未完成");
    expect(text).not.toContain("#20 ");
    expect(text).toContain("（…其余 5 条截断，共 25 条）");
  });

  it("网络条目 ≤20 → 摘要无截断标注（P3-6 边界臂）", async () => {
    const { page: ephemeralPage, handlers: netHandlers } = pageWithEvents(
      makePage({ bodyText: "登录成功" }),
    );
    const fakeReq = (url: string, method: string) => ({
      url: () => url,
      method: () => method,
    });
    ephemeralPage.goto.mockImplementation(async () => {
      for (let i = 0; i < 3; i++) {
        for (const h of netHandlers.get("request") ?? []) {
          h(fakeReq(`https://api.example.com/item-${i}`, "GET"));
        }
      }
    });
    ephemeralPage.cssLocator.click.mockRejectedValue(new Error("元素不可点击"));
    const harness = makeHarness({ ephemeralPage });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_act").execute(CTX, {
      action: "click",
      locators: [{ by: "css", selector: "#go" }],
    });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "自愈",
    });
    const text = toolResultText(out);
    expect(text).toContain("本次重放网络请求（3 条）：");
    expect(text).toContain("#2 GET https://api.example.com/item-2 → 未完成");
    expect(text).not.toContain("条截断");
  });

  it("更新模式 heal 判定（R10）：caseId 且最近 run failed → heal", async () => {
    const repo = makeRepoMock();
    // 替身行补 stepsJson（真实行该列非空）：heal 保存要读既有用例的步骤
    repo.getCase.mockResolvedValue({
      id: 12,
      name: "旧名",
      centralId: null,
      credentialId: null,
      storageStateRelPath: null,
      stepsJson: "[]",
    });
    repo.lastRunOfCase.mockResolvedValue({ id: 9, status: "failed" });
    const harness = makeHarness({ repo });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_act").execute(CTX, {
      action: "click",
      locators: [{ by: "css", selector: "#go" }],
    });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "改名",
      caseId: 12,
    });
    expect(toolResultText(out)).toContain("heal");
    expect(repo.lastRunOfCase).toHaveBeenCalledWith(12);
    // 版本来源（DR 批1 Task 6，DR61）：与 run 的 triggerType 同一个判定——
    // 自愈保存的一版记 heal
    expect(repo.updateCase).toHaveBeenCalledWith(
      12,
      3,
      expect.objectContaining({ name: "改名", stepsJson: expect.any(String) }),
      { versionSource: "heal" },
    );
    expect(repo.createCase).not.toHaveBeenCalled();
    expect(repo.createRun.mock.calls[0][0]).toMatchObject({
      caseId: 12,
      triggerType: "heal",
      sessionId: 5,
    });
    // DR68 / 裁定 8：验证重放的 run 不落数据集序号与尝试序号（两键都不传，
    // 列保持 NULL）。toMatchObject 放过多余键，这里钉键不存在
    expect(repo.createRun.mock.calls[0][0]).not.toHaveProperty("attempt");
    expect(repo.createRun.mock.calls[0][0]).not.toHaveProperty("datasetIndex");
  });

  it("更新模式非 failed 最近 run → ai；新建模式不查 lastRunOfCase", async () => {
    const repo = makeRepoMock();
    repo.lastRunOfCase.mockResolvedValue({ id: 9, status: "passed" });
    const harness = makeHarness({ repo });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_save_case").execute(CTX, {
      name: "改名",
      caseId: 12,
    });
    expect(repo.createRun.mock.calls[0][0].triggerType).toBe("ai");
    // 版本来源（DR 批1 Task 6，DR61）：非自愈的更新记 ai
    expect(repo.updateCase).toHaveBeenCalledWith(
      12,
      3,
      expect.objectContaining({ name: "改名" }),
      { versionSource: "ai" },
    );

    const fresh = makeHarness();
    await fresh
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await fresh.byName("uitest_save_case").execute(CTX, { name: "新" });
    expect(fresh.repo.lastRunOfCase).not.toHaveBeenCalled();
    expect(fresh.repo.createRun.mock.calls[0][0].triggerType).toBe("ai");
    // AI 新建的用例：第 1 版记 ai
    expect(fresh.repo.createCase).toHaveBeenCalledWith(
      expect.objectContaining({ name: "新" }),
      { versionSource: "ai" },
    );
  });

  /** EN11 裁定 2（工程版批 3 Task 4）：failed∧error——error 非空=基建
   *  故障（stopOnFailure=false 先步 failed 后 run error），LLM 改 steps
   *  修不了，不误标 heal；error=null（含 undefined 缺省）仍纯断言失败 */
  it("heal 判定：last status=failed 且 error=null → triggerType=heal（既有回归）", async () => {
    const repo = makeRepoMock();
    // 替身行补 stepsJson（真实行该列非空）：heal 保存要读既有用例的步骤
    repo.getCase.mockResolvedValue({
      id: 12,
      name: "旧名",
      centralId: null,
      credentialId: null,
      storageStateRelPath: null,
      stepsJson: "[]",
    });
    repo.lastRunOfCase.mockResolvedValue({
      id: 9,
      status: "failed",
      error: null,
    });
    const harness = makeHarness({ repo });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "改名",
      caseId: 12,
    });
    expect(repo.createRun.mock.calls[0][0]).toMatchObject({
      caseId: 12,
      triggerType: "heal",
    });
    expect(toolResultText(out)).toContain("triggerType=heal");
  });

  it("heal 判定：last status=failed 且 error 非空 → triggerType=ai（裁定 2）", async () => {
    const repo = makeRepoMock();
    repo.lastRunOfCase.mockResolvedValue({
      id: 9,
      status: "failed",
      error: "运行异常中断: net::ERR_CONNECTION_REFUSED",
    });
    const harness = makeHarness({ repo });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "改名",
      caseId: 12,
    });
    expect(repo.createRun.mock.calls[0][0]).toMatchObject({
      caseId: 12,
      triggerType: "ai",
    });
    expect(toolResultText(out)).toContain("triggerType=ai");
  });

  it("显式 steps：合法照跑；非法 kind → fail 步骤校验", async () => {
    const harness = makeHarness();
    const ok = await harness.byName("uitest_save_case").execute(CTX, {
      name: "手写",
      steps: [{ kind: "goto", url: "https://example.com/" }],
    });
    expect(toolResultText(ok)).toContain("1/1");
    const bad = await harness.byName("uitest_save_case").execute(CTX, {
      name: "手写",
      steps: [{ kind: "nope" }],
    });
    expect(toolResultText(bad)).toContain("步骤校验失败");
    expect(harness.repo.createCase).toHaveBeenCalledTimes(1);
  });

  it("轨迹为空且未传 steps → fail 引导", async () => {
    const harness = makeHarness();
    const out = await harness
      .byName("uitest_save_case")
      .execute(CTX, { name: "空" });
    expect(toolResultText(out)).toMatch(/轨迹为空/);
    expect(harness.repo.createCase).not.toHaveBeenCalled();
  });

  it("落库中断（recordStepResult 拒）→ run 收口 error 防悬挂 running；fail 但 ephemeral 仍 close", async () => {
    const repo = makeRepoMock();
    repo.recordStepResult.mockRejectedValue(new Error("db locked"));
    const harness = makeHarness({ repo });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    const out = await harness
      .byName("uitest_save_case")
      .execute(CTX, { name: "t" });
    expect(toolResultText(out)).toContain("同步验证重放异常");
    expect(toolResultText(out)).toContain("41");
    // createRun 已落行 → catch 侧 best-effort error 收尾（R12 只兜应用重启）
    expect(repo.finishRun).toHaveBeenCalledWith(
      77,
      expect.objectContaining({
        status: "error",
        totalSteps: 1,
        error: expect.stringContaining("落库中断"),
        // DR60：中断收口按中断原因「db locked」归类——不命中词表任何
        // 类目 → unknown
        failureCategory: "unknown",
      }),
    );
    expect(harness.ephemeralCloses[0]).toHaveBeenCalledTimes(1);
  });

  it("createRun 本身失败（run 未落行）→ 不虚构 error 收尾", async () => {
    const repo = makeRepoMock();
    repo.createRun.mockRejectedValue(new Error("createRun 失败"));
    const harness = makeHarness({ repo });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    const out = await harness
      .byName("uitest_save_case")
      .execute(CTX, { name: "t" });
    expect(toolResultText(out)).toContain("同步验证重放异常");
    expect(repo.finishRun).not.toHaveBeenCalled();
    expect(repo.recordStepResult).not.toHaveBeenCalled();
    expect(harness.ephemeralCloses[0]).toHaveBeenCalledTimes(1);
  });

  it("验证重放完成广播 uitest:runFinished（P2 终审修 4）：成功面 finishRun 后同事件同载荷；中断面 error 同推", async () => {
    // 先例 uitest-ipc replayCase（三期 Task 1）：finishRun 落库后、返回前
    // 广播 {runId, caseId, status}——status 与落库同源；与 observe 解耦
    const sc = makeScreencastMocks();
    const harness = makeHarness({ screencast: sc });
    await runTypicalSession(harness);
    await harness.byName("uitest_save_case").execute(CTX, { name: "登录冒烟" });
    expect(sc.sendFrame).toHaveBeenCalledWith("uitest:runFinished", {
      runId: 77,
      caseId: 41,
      status: "passed",
    });
    // 中断面（createRun 已落行后时序中断）：error 收口后同推（通知面
    // 不分成败路径，先例同款）
    const repo = makeRepoMock();
    repo.recordStepResult.mockRejectedValue(new Error("db locked"));
    const sc2 = makeScreencastMocks();
    const harness2 = makeHarness({ repo, screencast: sc2 });
    await harness2
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness2.byName("uitest_save_case").execute(CTX, { name: "t" });
    expect(sc2.sendFrame).toHaveBeenCalledWith("uitest:runFinished", {
      runId: 77,
      caseId: 41,
      status: "error",
    });
  });

  /** EN10 configJson 产生面（工程版批 3 Task 1，裁定 1 路径 A——收 JSON
   *  字符串）：undefined=不动既有/新建不落键；null=清除；字符串经
   *  parseCaseConfig 校验 + serializeCaseConfig 归一落文本 */
  it("configJson 合法 JSON 字符串 → parseCaseConfig 校验落文本（createCase/updateCase spy 收 configJson）", async () => {
    // 新建：合法结构归一落文本（未知键剥离——zod strip 归一证据）
    const harness = makeHarness();
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "带配置",
      configJson: JSON.stringify({
        vars: { user: "u1" },
        stopOnFailure: true,
        unknownKey: "x",
      }),
    });
    expect(isToolError(out)).toBe(false);
    const input = harness.repo.createCase.mock.calls[0][0];
    expect(typeof input.configJson).toBe("string");
    expect(JSON.parse(input.configJson)).toEqual({
      vars: { user: "u1" },
      stopOnFailure: true,
    });
    // 更新：同款入 patch
    const repo = makeRepoMock();
    const harness2 = makeHarness({ repo });
    await harness2
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness2.byName("uitest_save_case").execute(CTX, {
      name: "改名",
      caseId: 12,
      configJson: JSON.stringify({ vars: { user: "u1" } }),
    });
    const patch = repo.updateCase.mock.calls[0][2];
    expect(typeof patch.configJson).toBe("string");
    expect(JSON.parse(patch.configJson)).toEqual({ vars: { user: "u1" } });
  });

  it("configJson 非法 JSON/非法结构 → fail 指名（parseCaseConfig Error message）且不落库", async () => {
    const harness = makeHarness();
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    const badJson = await harness.byName("uitest_save_case").execute(CTX, {
      name: "坏 JSON",
      configJson: "{not-json",
    });
    // P3 双前缀收口（批 3 Task 4）：core parseCaseConfig 的 message 单份
    // 前缀透传（解析/校验各自指名），工具面不再叠「configJson 校验失败: 」
    expect(toolResultText(badJson)).toContain("configJson 解析失败");
    expect(toolResultText(badJson)).toContain("非合法 JSON");
    const badShape = await harness.byName("uitest_save_case").execute(CTX, {
      name: "坏结构",
      configJson: JSON.stringify({ retryCount: 9 }),
    });
    expect(toolResultText(badShape)).toContain("configJson 校验失败");
    expect(toolResultText(badShape)).toContain("retryCount");
    // 双前缀防线：前缀恰一次（旧工具面包装会叠成两次）
    expect(toolResultText(badShape).match(/configJson 校验失败/g)).toHaveLength(
      1,
    );
    expect(harness.repo.createCase).not.toHaveBeenCalled();
  });

  it("更新模式 configJson 缺席 → updateCase patch 无 configJson 键（保留既有）", async () => {
    const repo = makeRepoMock();
    const harness = makeHarness({ repo });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_save_case").execute(CTX, {
      name: "改名",
      caseId: 12,
    });
    expect(repo.updateCase).toHaveBeenCalledTimes(1);
    const patch = repo.updateCase.mock.calls[0][2];
    expect("configJson" in patch).toBe(false);
  });

  it("更新模式 configJson 显式 null → updateCase patch configJson=null（清除）", async () => {
    const repo = makeRepoMock();
    const harness = makeHarness({ repo });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_save_case").execute(CTX, {
      name: "改名",
      caseId: 12,
      configJson: null,
    });
    expect(repo.updateCase).toHaveBeenCalledTimes(1);
    const patch = repo.updateCase.mock.calls[0][2];
    expect(patch.configJson).toBe(null);
  });

  /** fix r1 P2：create 模式显式 null ≡ 缺席（新建无「既有配置」可清，
   *  repo createCase :90 本就 ?? null 归一）——createCase 入参不落键 */
  it("新建模式 configJson 显式 null → createCase 入参无 configJson 键（null-on-create ≡ 不落键）", async () => {
    const harness = makeHarness();
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "空配置",
      configJson: null,
    });
    expect(isToolError(out)).toBe(false);
    expect(harness.repo.createCase).toHaveBeenCalledTimes(1);
    const input = harness.repo.createCase.mock.calls[0][0];
    expect("configJson" in input).toBe(false);
  });

  /** 批 3 fix r1（裁定：验证重放透传 netMocks）：重读行 configJson 的
   *  netMocks 经 runTestSteps 应用面——替身 ephemeral page 无 route 面，
   *  透传即触达 applyNetMocks 受控抛错（「当前驱动不支持网络桩」），
   *  save_case 收口「同步验证重放异常」fail 且用例已保存；不透传则本
   *  用例回喂「状态 passed」（红态锚）。真桩生效行为面由 E2E 路径 J
   *  场景 1 锚（真 chrome fixture 渲染） */
  it("验证重放透传 netMocks（fix r1）：重读行 netMocks 触达驱动应用面（替身无 route → 受控 fail 指名）", async () => {
    const repo = makeRepoMock();
    repo.getCase.mockResolvedValue({
      id: 41,
      name: "带网络桩",
      centralId: null,
      credentialId: null,
      storageStateRelPath: null,
      configJson: JSON.stringify({
        netMocks: [
          {
            urlPattern: "**/api/data",
            respond: { status: 200, body: '{"v":"mocked"}' },
          },
        ],
      }),
    });
    const harness = makeHarness({ repo });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "mock 冒烟",
      steps: [
        { kind: "goto", url: "https://example.com/" },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "body" }],
          args: { text: "登录成功" },
        },
      ],
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("同步验证重放异常");
    expect(toolResultText(out)).toContain("当前驱动不支持网络桩");
    expect(toolResultText(out)).toContain("用例已保存 id 41");
    // runTestSteps 在 createRun 之前——透传抛错时 run 行未落，不虚构收尾
    expect(repo.createRun).not.toHaveBeenCalled();
  });

  /** P3-5（批 3 final review 挂账，Task 5 顺手收）：宿主级 netMocks 空数组
   *  臂直测——重读行 configJson.netMocks=[]（非 undefined）亦不落键（批 3
   *  裁定「null/无/空数组三态不落键零兼容面」的边界臂）。runner 侧自带
   *  .length>0 守卫（runner 级已覆盖，落空数组键也无行为差），宿主透传
   *  形状（options 键在场性）此前无直测——经文件顶 runTestSteps spy 锚。 */
  it("重读行 netMocks=[] → 验证重放 runTestSteps 不收 netMocks 键（三态同构不落键，P3-5）", async () => {
    const repo = makeRepoMock();
    repo.getCase.mockResolvedValue({
      id: 41,
      name: "空网络桩",
      centralId: null,
      credentialId: null,
      storageStateRelPath: null,
      configJson: JSON.stringify({ netMocks: [] }),
    });
    const harness = makeHarness({ repo });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    runnerCalls.options.length = 0;
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "空桩冒烟",
      steps: [{ kind: "goto", url: "https://example.com/" }],
    });
    // 空数组臂不触达应用面：重放照常通过（对照非空臂的受控 fail 先例）
    expect(isToolError(out)).toBe(false);
    expect(runnerCalls.options).toHaveLength(1);
    // 键不落（undefined ≠ 落空数组键）——非 undefined 的空数组与缺席同形
    expect("netMocks" in runnerCalls.options[0]!).toBe(false);
  });
});

describe("locale 注入（locale 功能批：resolveLocale deps 现读现传）", () => {
  it("resolveLocale 注入 → uitest_open openSession 收 locale", async () => {
    const resolveLocale = vi.fn(async () => "zh-CN");
    const { byName, hostMock } = makeHarness({ resolveLocale });

    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });

    expect(resolveLocale).toHaveBeenCalledTimes(1);
    expect(hostMock.openSession).toHaveBeenCalledWith(5, {
      storageStatePath: undefined,
      locale: "zh-CN",
    });
  });

  it("resolveLocale 注入 → save_case 验证重放 openEphemeral 收 locale", async () => {
    const resolveLocale = vi.fn(async () => "ja-JP");
    const harness = makeHarness({ resolveLocale });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_snapshot").execute(CTX, {});
    await harness.byName("uitest_act").execute(CTX, {
      action: "click",
      ref: "e5",
    });

    await harness.byName("uitest_save_case").execute(CTX, { name: "登录冒烟" });

    expect(harness.hostMock.openEphemeral).toHaveBeenCalledWith({
      locale: "ja-JP",
    });
  });

  it("resolveLocale 缺省 → openSession 不带 locale 键（既有行为保持）", async () => {
    const { byName, hostMock } = makeHarness();

    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });

    const opts = hostMock.openSession.mock.calls[0][1] as Record<
      string,
      unknown
    >;
    expect(opts).toEqual({ storageStatePath: undefined });
    expect("locale" in opts).toBe(false);
  });

  it("resolveLocale 抛错 → 降级不带 locale 不阻断开浏览器（读库失败面收口）", async () => {
    const resolveLocale = vi.fn(async () => {
      throw new Error("locale source unavailable");
    });
    const { byName, hostMock, page } = makeHarness({ resolveLocale });

    const out = await byName("uitest_open").execute(CTX, {
      url: "https://example.com/",
    });

    expect(isToolError(out)).toBe(false);
    const opts = hostMock.openSession.mock.calls[0][1] as Record<
      string,
      unknown
    >;
    expect("locale" in opts).toBe(false);
    expect(page.goto).toHaveBeenCalledWith("https://example.com/");
  });
});

/** 批 4（EN12 裁定 8）：save_case 验证重放 openEphemeral 消费重读行的
 * configJson.viewport——与 replayCase（uitest-ipc :684）同构；不透传则
 * viewport 配置用例保存冒烟恒 1280×720 跑、replayCase 却按配置视口跑 →
 * 基线尺寸必然 size_mismatch（EN6 消费缺口收口）。 */
describe("save_case 验证重放 viewport 透传（批 4 裁定 8）", () => {
  it("重读行 configJson.viewport=375×667 → openEphemeral 收 viewport 键", async () => {
    const repo = makeRepoMock();
    repo.getCase.mockResolvedValue({
      id: 41,
      name: "移动视口",
      centralId: null,
      credentialId: null,
      storageStateRelPath: null,
      configJson: JSON.stringify({
        viewport: { width: 375, height: 667 },
      }),
    });
    const harness = makeHarness({ repo });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });

    await harness.byName("uitest_save_case").execute(CTX, {
      name: "视口冒烟",
      steps: [{ kind: "goto", url: "https://example.com/" }],
    });

    expect(harness.hostMock.openEphemeral).toHaveBeenCalledWith({
      viewport: { width: 375, height: 667 },
    });
  });

  it("重读行无 configJson → openEphemeral 无 viewport 键（缺省视口在 host 层）", async () => {
    const harness = makeHarness();
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });

    await harness.byName("uitest_save_case").execute(CTX, {
      name: "无配置",
      steps: [{ kind: "goto", url: "https://example.com/" }],
    });

    const opts = harness.hostMock.openEphemeral.mock.calls[0][0] as Record<
      string,
      unknown
    >;
    expect("viewport" in opts).toBe(false);
  });
});

describe("uitest_close", () => {
  it("closeSession + 文案回喂", async () => {
    const { byName, hostMock } = makeHarness();
    await byName("uitest_open").execute(CTX, { url: "https://example.com/" });
    const out = await byName("uitest_close").execute(CTX, {});
    expect(hostMock.closeSession).toHaveBeenCalledWith(5);
    expect(out).toContain("已关闭");
  });

  it("观察流随 close 收口（handle.stop）", async () => {
    const sc = makeScreencastMocks();
    const { byName } = makeHarness({ screencast: sc });
    await byName("uitest_open").execute(CTX, {
      url: "https://example.com/",
      observe: true,
    });
    expect(sc.stop).not.toHaveBeenCalled();
    await byName("uitest_close").execute(CTX, {});
    expect(sc.stop).toHaveBeenCalledTimes(1);
  });
});

/** 三期 T4 vault 写侧（R34/R40/R41）+ 验证重放读侧（R40）：save_case 导出
 *  活会话登录态——空态跳过不铸；首存新铸（缺省名 <用例名>-<月日>）；更新
 *  模式已有 credentialId 就地刷新 id 不变；用例行落 credentialId 即清
 *  relPath 残留（终审 I1：vault 引用就位后 relPath 无读用途——清空=迁移
 *  完成，R85 拒发引导「重录铸凭据再发布」可达）；验证重放按保存后用例
 *  行同 replayCase 语义解析登录态。 */
describe("uitest_save_case vault 写侧（三期 T4，R34/R40/R41）", () => {
  const STATE = JSON.stringify({
    cookies: [{ name: "sid", value: "abc" }],
    origins: [],
  });

  it("空登录态（export null）→ 跳过铸凭据，用例行不落 credentialId/relPath", async () => {
    const { byName, repo, hostMock } = makeHarness();
    hostMock.exportSessionStorageState.mockResolvedValue(null);

    const out = await byName("uitest_save_case").execute(CTX, {
      name: "匿名用例",
      steps: [{ kind: "goto", url: "https://example.com/" }],
    });

    expect(isToolError(out)).toBe(false);
    expect(repo.createCredential).not.toHaveBeenCalled();
    expect(repo.updateCredentialBlob).not.toHaveBeenCalled();
    const input = repo.createCase.mock.calls[0][0];
    expect(input.credentialId).toBeUndefined();
    expect("storageStateRelPath" in input).toBe(false);
  });

  it("首存新铸：export→sealSecret→createCredential（缺省名 <用例名>-<月日>）→createCase 带 credentialId 且 relPath 空（终审 I1 迁移完成语义）", async () => {
    const { byName, repo, hostMock } = makeHarness();
    hostMock.exportSessionStorageState.mockResolvedValue(STATE);
    secretFieldMock.sealSecret.mockResolvedValueOnce("enc:v1:SEALED");
    repo.createCredential.mockResolvedValueOnce({ id: 88 });
    // 验证重放读侧按保存后用例行解封同一密封 blob（replayCase 同语义）
    secretFieldMock.openSecret.mockResolvedValueOnce(STATE);

    const out = await byName("uitest_save_case").execute(CTX, {
      name: "登录冒烟",
      steps: [{ kind: "goto", url: "https://example.com/" }],
    });

    expect(isToolError(out)).toBe(false);
    // 写侧 seal 走单点 CREDENTIAL_FIELD（AAD 附加数据——评审 Important 1
    // 相等性钉：与读侧 open 同源常量，漂移即解封 null→静默匿名）
    expect(secretFieldMock.sealSecret).toHaveBeenCalledWith(
      CREDENTIAL_FIELD,
      STATE,
    );
    expect(repo.createCredential).toHaveBeenCalledTimes(1);
    const [userId, credName, sealed] = repo.createCredential.mock.calls[0];
    expect(userId).toBe(3);
    expect(credName).toMatch(/^登录冒烟-\d{4}$/);
    expect(sealed).toBe("enc:v1:SEALED");
    expect(repo.createCase.mock.calls[0][0]).toMatchObject({
      credentialId: 88,
      // 铸凭据落位即显式清 relPath（行级恒 null，清空语义=迁移完成）
      storageStateRelPath: null,
    });
  });

  it("credentialName 参数覆写缺省自动名", async () => {
    const { byName, repo, hostMock } = makeHarness();
    hostMock.exportSessionStorageState.mockResolvedValue(STATE);
    repo.createCredential.mockResolvedValueOnce({ id: 88 });
    secretFieldMock.openSecret.mockResolvedValueOnce(STATE);

    await byName("uitest_save_case").execute(CTX, {
      name: "登录冒烟",
      credentialName: "共享登录",
      steps: [{ kind: "goto", url: "https://example.com/" }],
    });

    expect(repo.createCredential.mock.calls[0][1]).toBe("共享登录");
  });

  it("更新模式团队拉取只读用例（centralId 非空）→ R69 守卫前置到 vault 写之前：不刷新/不新铸凭据、不 updateCase（本机登录态不得覆写团队派生凭据）", async () => {
    const repo = makeRepoMock();
    repo.getCase.mockResolvedValue({
      id: 12,
      name: "旧名",
      centralId: "central-abc",
      // 团队拉取常态：挂团队派生凭据——旧写序（凭据写先于 updateCase
      // 拦截）会把本机会话登录态就地覆写进派生凭据行，且对齐账本只比
      // version 永不重拉，陈旧登录态长期驻留（P1 写序修复钉）
      credentialId: 88,
      storageStateRelPath: null,
    });
    const { byName, hostMock } = makeHarness({ repo });
    // 有登录态才触发 vault 写面——拦截必须先于该面
    hostMock.exportSessionStorageState.mockResolvedValue(STATE);
    secretFieldMock.sealSecret.mockResolvedValueOnce("enc:v1:NEW");

    const out = await byName("uitest_save_case").execute(CTX, {
      name: "更新",
      caseId: 12,
      steps: [{ kind: "goto", url: "https://example.com/" }],
    });

    // fail 文案与 updateCase 的 R69 口径一致
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("已发布用例请在团队区编辑");
    // 拦截先于一切写副作用：派生凭据 blob 不被本机登录态覆盖、不产孤儿凭据
    expect(repo.updateCredentialBlob).not.toHaveBeenCalled();
    expect(repo.createCredential).not.toHaveBeenCalled();
    expect(repo.updateCase).not.toHaveBeenCalled();
  });

  it("更新模式用例已有 credentialId → 就地刷新 blob id 不变，不新铸（R41 一处重录多用例生效）且 patch 清 relPath 残留（杂项收尾批核销 5df5bf99 边界说明预留项）", async () => {
    const repo = makeRepoMock();
    repo.getCase.mockResolvedValue({
      id: 12,
      name: "旧名",
      credentialId: 88,
      // legacy 双非空行：vault 引用与 relPath 残留并存——就地刷新落位后
      // 残留应被清空（发布前置不再被残留 relPath 永久拒发）
      storageStateRelPath: "uitest/storage-states/legacy.json",
    });
    const { byName, hostMock } = makeHarness({ repo });
    hostMock.exportSessionStorageState.mockResolvedValue(STATE);
    secretFieldMock.sealSecret.mockResolvedValueOnce("enc:v1:NEW");

    const out = await byName("uitest_save_case").execute(CTX, {
      name: "更新",
      caseId: 12,
      steps: [{ kind: "goto", url: "https://example.com/" }],
    });

    expect(isToolError(out)).toBe(false);
    expect(repo.updateCredentialBlob).toHaveBeenCalledWith(3, 88, "enc:v1:NEW");
    expect(repo.createCredential).not.toHaveBeenCalled();
    // updateCase patch 不带 credentialId（引用不变无需回写）
    expect(repo.updateCase.mock.calls[0][2].credentialId).toBeUndefined();
    // 就地刷新同款清 legacy relPath 残留（与新铸落点同口径——vault 引用
    // 就位后 relPath 无读用途，清空=迁移完成）
    expect(repo.updateCase.mock.calls[0][2].storageStateRelPath).toBeNull();
  });

  it("更新模式用例无 credentialId → 新铸回写 credentialId 并清 relPath 残留（终审 I1：legacy 用例重录后 R85 引导可达）", async () => {
    const repo = makeRepoMock();
    repo.getCase.mockResolvedValue({
      id: 12,
      name: "旧名",
      credentialId: null,
      storageStateRelPath: "uitest/storage-states/legacy.json",
    });
    const { byName, hostMock } = makeHarness({ repo });
    hostMock.exportSessionStorageState.mockResolvedValue(STATE);
    secretFieldMock.sealSecret.mockResolvedValueOnce("enc:v1:SEALED");
    repo.createCredential.mockResolvedValueOnce({ id: 90 });
    secretFieldMock.openSecret.mockResolvedValueOnce(STATE);

    await byName("uitest_save_case").execute(CTX, {
      name: "更新",
      caseId: 12,
      steps: [{ kind: "goto", url: "https://example.com/" }],
    });

    expect(repo.createCredential).toHaveBeenCalledTimes(1);
    // 版本来源（DR 批1 Task 6，DR61）：没有 failed 的最近 run → 记 ai
    expect(repo.updateCase).toHaveBeenCalledWith(
      12,
      3,
      expect.objectContaining({
        credentialId: 90,
        // 存量 relPath 随新铸一并清空（vault 引用就位后无读用途——读侧
        // credentialId 优先，R33 回落仅在 credentialId 空时生效；清空=
        // 迁移完成，发布前置不再被残留 relPath 永久拒发）
        storageStateRelPath: null,
      }),
      { versionSource: "ai" },
    );
  });

  it("更新模式会话空登录态 → vault 不动、既有绑定保留", async () => {
    const repo = makeRepoMock();
    repo.getCase.mockResolvedValue({
      id: 12,
      name: "旧名",
      credentialId: 88,
      storageStateRelPath: null,
    });
    const { byName, hostMock } = makeHarness({ repo });
    hostMock.exportSessionStorageState.mockResolvedValue(null);

    const out = await byName("uitest_save_case").execute(CTX, {
      name: "更新",
      caseId: 12,
      steps: [{ kind: "goto", url: "https://example.com/" }],
    });

    expect(isToolError(out)).toBe(false);
    expect(repo.createCredential).not.toHaveBeenCalled();
    expect(repo.updateCredentialBlob).not.toHaveBeenCalled();
    expect(repo.updateCase.mock.calls[0][2].credentialId).toBeUndefined();
    // 空登录态不铸凭据 → 不清 relPath（清空只挂铸凭据落位，既有绑定保留）
    expect("storageStateRelPath" in repo.updateCase.mock.calls[0][2]).toBe(
      false,
    );
  });

  it("验证重放读侧（R40）：按保存后用例行解析登录态，临时文件内容=解封明文，finally 删 + touch", async () => {
    const { byName, repo, hostMock, ephemeralPage, ephemeralCloses } =
      makeHarness();
    hostMock.exportSessionStorageState.mockResolvedValue(STATE);
    secretFieldMock.sealSecret.mockResolvedValueOnce("enc:v1:SEALED");
    repo.createCredential.mockResolvedValueOnce({ id: 88 });
    // 保存后用例行（createCase 落 credentialId 88，getCase 回读）
    repo.getCase.mockResolvedValue({
      id: 41,
      name: "登录冒烟",
      credentialId: 88,
      storageStateRelPath: null,
    });
    secretFieldMock.openSecret.mockResolvedValueOnce(STATE);
    let pathAtEphemeral: string | undefined;
    let contentAtEphemeral: string | null = null;
    hostMock.openEphemeral.mockImplementation(
      async (o: { storageStatePath?: string } = {}) => {
        pathAtEphemeral = o?.storageStatePath;
        contentAtEphemeral =
          o?.storageStatePath && existsSync(o.storageStatePath)
            ? readFileSync(o.storageStatePath, "utf8")
            : null;
        const close = vi.fn(async () => {});
        ephemeralCloses.push(close);
        return { page: ephemeralPage, close };
      },
    );

    const out = await byName("uitest_save_case").execute(CTX, {
      name: "登录冒烟",
      steps: [{ kind: "goto", url: "https://example.com/" }],
    });

    expect(isToolError(out)).toBe(false);
    expect(pathAtEphemeral).toBeDefined();
    expect(
      pathAtEphemeral.startsWith(path.join(tmpRoot, "uitest", "tmp")),
    ).toBe(true);
    expect(contentAtEphemeral).toBe(STATE);
    expect(existsSync(pathAtEphemeral)).toBe(false);
    expect(repo.touchCredentialUsed).toHaveBeenCalledWith(3, 88);
    expect(ephemeralCloses[0]).toHaveBeenCalledTimes(1);
  });

  it("vault 写入失败 → 同「保存用例失败」收口（用例不带着半截凭据状态出去）", async () => {
    const repo = makeRepoMock();
    repo.createCredential.mockRejectedValue(new Error("db locked"));
    const { byName, hostMock } = makeHarness({ repo });
    hostMock.exportSessionStorageState.mockResolvedValue(STATE);

    const out = await byName("uitest_save_case").execute(CTX, {
      name: "登录冒烟",
      steps: [{ kind: "goto", url: "https://example.com/" }],
    });

    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("保存用例失败");
    expect(repo.createCase).not.toHaveBeenCalled();
  });
});

/** 台账裁定（T2 评审 Ruling，T4 落实）+ P2-1 修：save_case 同步验证
 *  注入捕获模式 visual ctx——loadBaseline 读真基线目录：update 模式基线
 *  在（stepsJson 未变，repo R29 不清）走比对（heal 不再静默 bless 漂移），
 *  不在走捕获 + 真基线目录 write-through（repo.updateCase 已清基线=
 *  重录重捕获语义顺）；create 模式恒 null + 内存 stash 待保存完成后
 *  flush（detail「已捕获基线」保真）；saveDiff no-op。 */
describe("uitest_save_case 捕获模式视觉 ctx（台账裁定注入）", () => {
  /** 双视觉步：第二个 screenshot 步截图瞬间检查 step-1.png 是否已在盘上
   *  ——write-through（已有）与 stash（未有）的唯一可观测分野 */
  const VISUAL_STEPS = [
    { kind: "goto", url: "https://example.com/" },
    { kind: "expect", matcher: "screenshot", args: {} },
    { kind: "expect", matcher: "screenshot", args: {} },
  ];

  function watchBaselineDuringReplay(
    ephemeralPage: ReturnType<typeof makePage>,
    caseDir: string,
  ) {
    let calls = 0;
    let fileDuringReplay: boolean | null = null;
    ephemeralPage.screenshot.mockImplementation(async () => {
      calls += 1;
      if (calls === 2) {
        // 批 4（EN12）：基线文件名带 viewport 归属——重读行无 configJson
        // → CONTEXT_VIEWPORT 1280×720
        fileDuringReplay = existsSync(
          path.join(caseDir, "step-1@1280x720.png"),
        );
      }
      return Buffer.from("viewport-png");
    });
    return {
      get during() {
        return fileDuringReplay;
      },
    };
  }

  it("create 模式：replay 期间不落盘（stash），保存完成 flush 到真目录（批 4：落新名 step-<n>@1280x720.png）", async () => {
    const { byName, ephemeralPage } = makeHarness();
    const caseDir = path.join(tmpRoot, "baselines", "41");
    const watch = watchBaselineDuringReplay(ephemeralPage, caseDir);

    const out = await byName("uitest_save_case").execute(CTX, {
      name: "视觉冒烟",
      steps: VISUAL_STEPS,
    });

    expect(isToolError(out)).toBe(false);
    expect(toolResultText(out)).toContain("3/3");
    expect(watch.during).toBe(false);
    // flush 后两步基线全落盘（新名）；旧名不落（写侧一律新名）
    expect(existsSync(path.join(caseDir, "step-1@1280x720.png"))).toBe(true);
    expect(existsSync(path.join(caseDir, "step-2@1280x720.png"))).toBe(true);
    expect(existsSync(path.join(caseDir, "step-1.png"))).toBe(false);
  });

  it("update 模式：真基线目录 write-through（重录重捕获语义顺；批 4 落新名）", async () => {
    const repo = makeRepoMock();
    const { byName, ephemeralPage } = makeHarness({ repo });
    const caseDir = path.join(tmpRoot, "baselines", "12");
    const watch = watchBaselineDuringReplay(ephemeralPage, caseDir);

    const out = await byName("uitest_save_case").execute(CTX, {
      name: "视觉更新",
      caseId: 12,
      steps: VISUAL_STEPS,
    });

    expect(isToolError(out)).toBe(false);
    expect(toolResultText(out)).toContain("3/3");
    expect(watch.during).toBe(true);
    expect(existsSync(path.join(caseDir, "step-1@1280x720.png"))).toBe(true);
    expect(existsSync(path.join(caseDir, "step-2@1280x720.png"))).toBe(true);
  });

  /** 批 4（EN12 裁定 9）：makeCaptureVisual 装配在 caseCfg 解析之后——
   *  重读行 configJson.viewport 供第四参，基线文件名带该视口归属 */
  it("update 模式重读行 configJson.viewport=375×667 → 基线落 step-<n>@375x667.png（装配知 caseCfg）", async () => {
    const repo = makeRepoMock();
    repo.getCase.mockResolvedValue({
      id: 12,
      name: "移动视口更新",
      centralId: null,
      credentialId: null,
      storageStateRelPath: null,
      configJson: JSON.stringify({
        viewport: { width: 375, height: 667 },
      }),
    });
    const { byName } = makeHarness({ repo });
    const caseDir = path.join(tmpRoot, "baselines", "12");

    const out = await byName("uitest_save_case").execute(CTX, {
      name: "视觉更新",
      caseId: 12,
      steps: VISUAL_STEPS,
    });

    expect(isToolError(out)).toBe(false);
    expect(toolResultText(out)).toContain("3/3");
    expect(existsSync(path.join(caseDir, "step-1@375x667.png"))).toBe(true);
    expect(existsSync(path.join(caseDir, "step-2@375x667.png"))).toBe(true);
    expect(existsSync(path.join(caseDir, "step-1@1280x720.png"))).toBe(false);
  });

  /** 黑底合成 png + 左上角 bw×bh 白色实心块（alpha 恒 255）：P2-1 比对
   *  模式用例的基线/实际图（实色块避 pixelmatch AA 判定——与
   *  uitest-ipc.test canvasPng 同口径，测试件各自内联不进 src 源） */
  function solidPng(w: number, h: number, bw = 0, bh = 0): Buffer {
    const png = new PNG({ width: w, height: h });
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        const white = x < bw && y < bh;
        png.data[p] = white ? 255 : 0;
        png.data[p + 1] = white ? 255 : 0;
        png.data[p + 2] = white ? 255 : 0;
        png.data[p + 3] = 255;
      }
    }
    return PNG.sync.write(png);
  }

  it("update 模式基线在盘（stepsJson 未变，repo R29 不清）→ 视觉步走比对而非捕获，基线不被 heal 覆写（P2-1；批 4 起旧名基线经读侧回退命中——老基线零迁移）", async () => {
    const repo = makeRepoMock();
    const { byName, ephemeralPage } = makeHarness({ repo });
    const caseDir = path.join(tmpRoot, "baselines", "12");
    mkdirSync(caseDir, { recursive: true });
    // 预置真基线（纯黑 4×4，**旧名**——模拟批 4 前捕获的老基线，loadBaseline
    // 新名 miss → 旧名回退命中）；视口截图返回同尺寸全白 → diff 100% 超阈，
    // 比对失败是可观测的比对语义信号
    const baselinePng = solidPng(4, 4);
    writeFileSync(path.join(caseDir, "step-1.png"), baselinePng);
    ephemeralPage.screenshot.mockImplementation(async () =>
      solidPng(4, 4, 4, 4),
    );

    const out = await byName("uitest_save_case").execute(CTX, {
      name: "视觉更新",
      caseId: 12,
      steps: VISUAL_STEPS,
    });

    expect(isToolError(out)).toBe(false);
    // 比对语义：首失败 detail 为「视觉基线不一致」，而非捕获语义「已捕获基线」
    expect(toolResultText(out)).toContain("视觉基线不一致");
    expect(toolResultText(out)).not.toContain("已捕获基线");
    // heal 未 bless：预置基线逐字节未变（当前 UI 截图没有铸成新基线）；
    // 后续步随失败 skipped，step-2 也不捕获（新旧名均不落）
    expect(readFileSync(path.join(caseDir, "step-1.png"))).toEqual(baselinePng);
    expect(existsSync(path.join(caseDir, "step-2.png"))).toBe(false);
    expect(existsSync(path.join(caseDir, "step-2@1280x720.png"))).toBe(false);
  });

  it("无 screenshot 步 → 不建基线目录（visual ctx 无副作用）", async () => {
    const { byName } = makeHarness();

    const out = await byName("uitest_save_case").execute(CTX, {
      name: "无视觉",
      steps: [{ kind: "goto", url: "https://example.com/" }],
    });

    expect(isToolError(out)).toBe(false);
    expect(existsSync(path.join(tmpRoot, "baselines"))).toBe(false);
  });

  it("视觉步捕获 detail 保真（已捕获基线）——runner 首跑捕获语义贯通", async () => {
    const { byName, repo } = makeHarness();
    await byName("uitest_save_case").execute(CTX, {
      name: "视觉冒烟",
      steps: VISUAL_STEPS,
    });
    // 捕获分支步 passed（无 diff 无 fail），run 收口 passed
    expect(repo.finishRun).toHaveBeenCalledWith(
      77,
      expect.objectContaining({ status: "passed" }),
    );
  });
});

/** R42 工具面钉：uitest_expect 不支持 screenshot matcher（会话内无基线
 *  语义）；save_case 描述补视觉断言与凭据捕获说明。 */
describe("R42 工具面钉（会话内无基线语义）", () => {
  it("uitest_expect matcher 枚举显式不含 screenshot", () => {
    const { byName } = makeHarness();
    const ok = byName("uitest_expect").parameters.safeParse({
      matcher: "text",
      args: { text: "x" },
    });
    expect(ok.success).toBe(true);
    const bad = byName("uitest_expect").parameters.safeParse({
      matcher: "screenshot",
      args: {},
    });
    expect(bad.success).toBe(false);
  });

  it("save_case 描述注明视觉断言语义与凭据捕获（credentialName）", () => {
    const { byName } = makeHarness();
    const desc = byName("uitest_save_case").description;
    expect(desc).toContain("screenshot");
    expect(desc).toContain("基线");
    expect(desc).toContain("credentialName");
  });
});

/** 批 4（AJ29，spec 2026-12-31-uitest-llm-judgment）：uitest_expect 拒收
 *  matcher=ai——会话内即时断言无 judge 端口（模型装配在重放宿主）。
 *  两层拒收：zod 枚举天然不含 ai（schema 层）；execute 顶部 guard 显式
 *  文案（直调 execute 的防御纵深——照 eventFaceMissing 快速指名先例）。
 */
describe("uitest_expect 拒收 matcher=ai（批 4，AJ29）", () => {
  it("批4：uitest_expect 拒收 matcher=ai（AJ29 显式文案指引）", async () => {
    const harness = await opened();
    const result = await harness.byName("uitest_expect").execute(CTX, {
      matcher: "ai",
      args: { prompt: "页面显示登录成功" },
    });
    expect(isToolError(result)).toBe(true);
    expect(toolResultText(result)).toContain("仅支持在用例步骤中");
    expect(toolResultText(result)).toContain("确定性 matcher");
  });

  it("批4：uitest_expect 工具 schema 枚举不含 ai（zod 层天然拒收）", () => {
    const { byName } = makeHarness();
    const tool = byName("uitest_expect");
    const bad = tool.parameters.safeParse({ matcher: "ai", args: {} });
    expect(bad.success).toBe(false);
    // 正向对照：确定性 matcher 照常过 schema（枚举其余成员不受影响）
    const ok = tool.parameters.safeParse({
      matcher: "text",
      args: { text: "x" },
    });
    expect(ok.success).toBe(true);
  });
});

/** 工程版批 1 Task 11：save_case 验证重放消费 configJson（更新模式保留的
 *  用例级配置）——vars/stopOnFailure 与 replayCase executeOnce 同模式
 *  （datasets/retry 不展开：验证重放是保存后行为预演的单 run 面）。 */
describe("save_case 验证重放消费 configJson（工程版批 1 Task 11）", () => {
  it("configJson vars → 验证 run goto 收插值实参", async () => {
    const repo = makeRepoMock();
    repo.getCase.mockResolvedValue({
      id: 12,
      name: "旧名",
      centralId: null,
      credentialId: null,
      storageStateRelPath: null,
      configJson: JSON.stringify({ vars: { env: "staging" } }),
    });
    const harness = makeHarness({ repo });

    await harness.byName("uitest_open").execute(CTX, {
      url: "https://example.com/",
    });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "环境用例",
      caseId: 12,
      steps: [{ kind: "goto", url: "https://example.com/${env}" }],
    });

    expect(isToolError(out)).toBe(false);
    expect(harness.ephemeralPage.goto.mock.calls[0][0]).toBe(
      "https://example.com/staging",
    );
    expect(repo.finishRun).toHaveBeenCalledWith(
      77,
      expect.objectContaining({ status: "passed", passedSteps: 1 }),
    );
  });

  it("configJson stopOnFailure:false → 验证 run 续跑收集（后续步照执行）", async () => {
    const repo = makeRepoMock();
    repo.getCase.mockResolvedValue({
      id: 12,
      name: "旧名",
      centralId: null,
      credentialId: null,
      storageStateRelPath: null,
      configJson: JSON.stringify({ stopOnFailure: false }),
    });
    const harness = makeHarness({ repo });

    await harness.byName("uitest_open").execute(CTX, {
      url: "https://example.com/",
    });
    await harness.byName("uitest_save_case").execute(CTX, {
      name: "续跑用例",
      caseId: 12,
      steps: [
        { kind: "goto", url: "https://example.com/${missing}" },
        { kind: "goto", url: "https://example.com/ok" },
      ],
    });

    // 第一步插值失败（缺变量）+ stopOnFailure:false → 第二步照跑通过
    expect(repo.finishRun).toHaveBeenCalledWith(
      77,
      expect.objectContaining({ status: "failed", passedSteps: 1 }),
    );
  });

  it("无 configJson → 验证 run 行为不变（失败即停，passedSteps 0）", async () => {
    const repo = makeRepoMock();
    const harness = makeHarness({ repo });

    await harness.byName("uitest_open").execute(CTX, {
      url: "https://example.com/",
    });
    await harness.byName("uitest_save_case").execute(CTX, {
      name: "缺省用例",
      caseId: 12,
      steps: [
        { kind: "goto", url: "https://example.com/${missing}" },
        { kind: "goto", url: "https://example.com/ok" },
      ],
    });

    expect(repo.finishRun).toHaveBeenCalledWith(
      77,
      expect.objectContaining({ status: "failed", passedSteps: 0 }),
    );
  });
});

/** 批 4（AJ27）：save_case 验证重放装配 AI 断言 judge——deps.makeJudge
 *  注入面（真装配经 installUitestTools 注入 makeUitestJudge，本文件经
 *  overrides 直测接线与缺席缺省；显式 steps 的 expect matcher=ai 走真
 *  runner 的 ai 分支）。 */
describe("save_case 验证重放装配 AI 断言 judge（批 4，AJ27）", () => {
  /** 含 ai 步的显式步骤（matcher=ai 只进用例 steps——会话内工具拒收，
   *  显式 steps 经 core parseSteps 照常收） */
  const AI_STEPS = [
    { kind: "goto", url: "/" },
    { kind: "expect", matcher: "ai", args: { prompt: "页面显示登录成功" } },
  ];

  it("批4：deps.makeJudge 在场 → 验证重放以 (userId, caseId, 保存后用例行) 装 judge，ai 步经其判定（AJ27 同语义）", async () => {
    const judge = vi.fn(
      async (): Promise<{ verdict: "pass"; reason: string }> => ({
        verdict: "pass",
        reason: "页面符合预期",
      }),
    );
    const makeJudge = vi.fn(async () => judge);
    const harness = makeHarness({ makeJudge });
    await harness.byName("uitest_open").execute(CTX, {
      url: "https://example.com/",
    });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "ai 断言用例",
      baseUrl: "https://example.com",
      steps: AI_STEPS,
    });
    expect(isToolError(out)).toBe(false);
    // 装配面：makeJudge 以 (userId, 保存后用例 id, 保存后用例行) 调用——
    // 行经 repo.getCase 重读（mock 行 configJson 缺席归一 null）
    expect(makeJudge).toHaveBeenCalledWith(CTX.userId, 41, {
      configJson: null,
    });
    // runTestSteps opts 带 judge（runnerCalls 顶层 spy 锚——验证重放是
    // 本用例最后一次 runTestSteps 调用）
    const opts = runnerCalls.options.at(-1)!;
    expect(opts.judge).toBe(judge);
    // ai 步判定走注入 judge（真 runner 的 ai 分支）：prompt 透传
    expect(judge).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: "页面显示登录成功" }),
    );
    // 两步全过（goto + ai）——judge 回 pass
    expect(harness.repo.finishRun).toHaveBeenCalledWith(
      77,
      expect.objectContaining({ status: "passed", passedSteps: 2 }),
    );
  });

  it("批4：deps.makeJudge 缺席 → judge undefined（ai 步按 A2 文案 fail——宿主未支持口径）", async () => {
    const harness = makeHarness();
    await harness.byName("uitest_open").execute(CTX, {
      url: "https://example.com/",
    });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "ai 断言用例",
      baseUrl: "https://example.com",
      steps: AI_STEPS,
    });
    // 保存成功、验证重放 failed 回喂（A2 是步级 fail 不走工具 fail 收口）
    expect(isToolError(out)).toBe(false);
    const opts = runnerCalls.options.at(-1)!;
    expect(opts.judge).toBeUndefined();
    expect(harness.repo.recordStepResult).toHaveBeenCalledWith(
      77,
      expect.objectContaining({
        stepIndex: 1,
        status: "failed",
        detail: AI_ASSERT_UNAVAILABLE_DETAIL,
      }),
    );
    expect(harness.repo.finishRun).toHaveBeenCalledWith(
      77,
      expect.objectContaining({ status: "failed", passedSteps: 1 }),
    );
  });
});

/** 工程版批 3 EN10 情报侧：uitest_har 读批 2 HAR 录制产物（<harDir>/
 *  <caseId>/<ts>.har）——缺 fileName 列清单、给 fileName 回喂请求摘要
 *  （≤20 条截断计数），供会话 LLM 提炼 netMocks 草案。真 tmp 目录造
 *  .har 文件（JSON 字符串直写），不 mock fs。 */
describe("uitest_har（工程版批 3 EN10：HAR 录制情报回喂）", () => {
  function writeHar(caseId: number, fileName: string, entries: unknown[]) {
    const dir = path.join(tmpRoot, "har", String(caseId));
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, fileName),
      JSON.stringify({ log: { entries } }),
    );
  }

  it("uitest_har 缺 fileName → 列目录清单（名/大小 KB）", async () => {
    // 乱序写入验证排序；非 .har 后缀不入清单
    writeHar(12, "1700000000002.har", []);
    writeHar(12, "1700000000000.har", []);
    writeHar(12, "notes.txt", []);
    writeHar(12, "1700000000001.har", []);
    const { byName } = makeHarness();
    const out = await byName("uitest_har").execute(CTX, { caseId: 12 });
    expect(isToolError(out)).toBe(false);
    const text = toolResultText(out);
    expect(text).toContain("HAR 录制清单（用例 12）：");
    const harLines = text.split("\n").filter((l) => l.includes(".har"));
    expect(harLines).toHaveLength(3);
    expect(harLines[0]).toContain("1700000000000.har");
    expect(harLines[2]).toContain("1700000000002.har");
    expect(harLines[0]).toMatch(/（\d+KB）$/);
    expect(text).not.toContain("notes.txt");
  });

  it("uitest_har 给 fileName → entries 摘要回喂（≤20 全量、超限截断计数）", async () => {
    const entry = (i: number) => ({
      request: { method: "GET", url: `https://api.example.com/items/${i}` },
      response: {
        status: 200,
        content: { mimeType: "application/json", size: 2048 },
      },
    });
    writeHar(12, "small.har", [entry(1), entry(2)]);
    writeHar(
      12,
      "big.har",
      Array.from({ length: 25 }, (_, i) => entry(i)),
    );
    const { byName } = makeHarness();

    const small = toolResultText(
      await byName("uitest_har").execute(CTX, {
        caseId: 12,
        fileName: "small.har",
      }),
    );
    expect(small).toContain("HAR 请求摘要（small.har，2 条）：");
    expect(small).toContain(
      "#0 GET https://api.example.com/items/1 → 200 (application/json, 2KB)",
    );
    expect(small).toContain("#1 GET https://api.example.com/items/2 → 200");
    expect(small).not.toContain("截断");

    const big = toolResultText(
      await byName("uitest_har").execute(CTX, {
        caseId: 12,
        fileName: "big.har",
      }),
    );
    expect(big).toContain("HAR 请求摘要（big.har，25 条）：");
    expect(big).toContain("#19 GET https://api.example.com/items/19 → 200");
    expect(big).not.toContain("#20 ");
    expect(big).toContain("其余 5 条截断，共 25 条");
  });

  it("目录/文件不存在 → fail 指名", async () => {
    const { byName } = makeHarness();
    const noDir = await byName("uitest_har").execute(CTX, { caseId: 999 });
    expect(isToolError(noDir)).toBe(true);
    expect(toolResultText(noDir)).toContain("该用例无 HAR 录制目录");

    // 目录在但文件缺 → fail 指名文件；目录在但无 .har → fail 引导录制
    mkdirSync(path.join(tmpRoot, "har", "12"), { recursive: true });
    const noFile = await byName("uitest_har").execute(CTX, {
      caseId: 12,
      fileName: "absent.har",
    });
    expect(isToolError(noFile)).toBe(true);
    expect(toolResultText(noFile)).toContain("HAR 文件不存在: absent.har");
    const empty = await byName("uitest_har").execute(CTX, { caseId: 12 });
    expect(isToolError(empty)).toBe(true);
    expect(toolResultText(empty)).toContain("该用例无 HAR 录制文件");
  });

  it("fileName 带路径 → fail 防穿越（仅允许文件名，P2-1）", async () => {
    const { byName } = makeHarness();
    // 双分隔符两形态：`../`（Unix/Windows 均）与 `..\\`（Windows 逃逸——
    // Linux 上 basename 恒等原串，须 `/`/`\` 任一出现即拒，storageState
    // 先例同款）
    for (const fileName of ["../outside.har", "..\\sec.har"]) {
      const out = await byName("uitest_har").execute(CTX, {
        caseId: 12,
        fileName,
      });
      expect(isToolError(out), fileName).toBe(true);
      expect(toolResultText(out)).toContain(
        "fileName 仅允许该用例 HAR 目录下的 .har 文件名",
      );
    }
  });

  // DR 批3 Task 5：穿越守卫改用 har-files 的 isHarFileName（规则单份——与
  // runCase 的 harName 同一条）。带路径的照旧拒；另外不以 .har 结尾的与含
  // NUL 的也拒（清单里只有 .har，读别的后缀本就没有出处；NUL 传给 fs 会被
  // 截断）；文案不变
  // 终审修复波 F-09：文案点明「.har 文件名」——守卫换成 isHarFileName 后多拒
  // 的「非 .har」「含 NUL」两类，旧文案「不含路径分隔符」会把会话 LLM 引向
  // 改路径而不是改后缀
  it("fileName 不是 .har 或含 NUL → 同一句 fail（守卫单份 isHarFileName）", async () => {
    const { byName } = makeHarness();
    for (const fileName of ["notes.txt", "x", "a\0.har"]) {
      const out = await byName("uitest_har").execute(CTX, {
        caseId: 12,
        fileName,
      });
      expect(isToolError(out), JSON.stringify(fileName)).toBe(true);
      expect(toolResultText(out)).toContain(
        "fileName 仅允许该用例 HAR 目录下的 .har 文件名",
      );
    }
  });

  // DR 批 3 终审修复波 F-10：探目录的 stat 只有 ENOENT 才按「目录不在」，
  // 别的读错误（EACCES 等）原样上抛——此前任何失败都落「无 HAR 录制目录」，
  // 权限错会被会话 LLM 读成没有录制（与 har-files 的 listHarFiles 同口径）
  it("探目录遇到 EACCES → 上抛（只有 ENOENT 才按目录不在）", async () => {
    const { byName } = makeHarness();
    const statSpy = vi.spyOn(fs, "stat").mockRejectedValueOnce(
      Object.assign(new Error("EACCES: permission denied, stat"), {
        code: "EACCES",
      }),
    );
    try {
      await expect(
        byName("uitest_har").execute(CTX, { caseId: 12 }),
      ).rejects.toThrow("EACCES");
    } finally {
      statSpy.mockRestore();
    }
  });

  it("fileName 指向非 JSON 文件 → fail 指名（非法 JSON）", async () => {
    const dir = path.join(tmpRoot, "har", "12");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "broken.har"), "not-json-at-all{{{");
    const { byName } = makeHarness();
    const out = await byName("uitest_har").execute(CTX, {
      caseId: 12,
      fileName: "broken.har",
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain(
      "HAR 解析失败（非法 JSON）: broken.har",
    );
  });

  /** final review P2-1 归属校验：caseId 经 getCase(userId) 预检——同数据
   *  根多账号下不经归属面可枚举他账号录制摘要；无归属（getCase null）
   *  fail 指名且先于任何 fs 操作（红态锚：旧代码落「该用例无 HAR 录制
   *  目录」且不触 getCase） */
  it("caseId 无归属（getCase null）→ fail 指名且 getCase 收到 userId（final review P2-1）", async () => {
    const repo = makeRepoMock();
    repo.getCase.mockResolvedValue(null);
    const harness = makeHarness({ repo });
    const out = await harness
      .byName("uitest_har")
      .execute(CTX, { caseId: 444 });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain("用例不存在或无权访问: 444");
    // 归属面以会话 userId 隔离（CTX.userId=3）
    expect(repo.getCase).toHaveBeenCalledWith(444, 3);
  });
});

// EN3 平铺落表（Task 6 终审 Minor 3）：loop/branch 子步 outcome 与父步同
// index——persistUitestOutcomes 按「同 index 第几次出现」给 saveStepScreenshot
// 传 occurrence（k=0 省略后缀），是 loop 多轮截图防同名覆盖的唯一机制。
// repo 侧文件名后缀另由 uitest-repo.test.ts 锚定；此处锚计数接线。
describe("persistUitestOutcomes occurrence 计数（EN3 平铺落表）", () => {
  it("同 index 两次 screenshot 产物 → 依次 k=0/k=1，异 index 重置 k=0", async () => {
    const repo = makeRepoMock();
    const driver: UitestDriver = {
      goto: async () => {},
      act: async () => {},
      extract: async () => "",
      expect: async () => ({ passed: true, diff: "" }),
      wait: async () => {},
      screenshot: async () => Buffer.alloc(0),
      viewportScreenshot: async () => Buffer.alloc(0),
    };
    // 模拟 loop 两轮 screenshot 子步（index 均 0）+ 后续主步（index 1）
    await persistUitestOutcomes(
      repo,
      77,
      [
        {
          index: 0,
          kind: "screenshot",
          status: "passed",
          durationMs: 1,
          screenshot: Buffer.from("round-1"),
        },
        {
          index: 0,
          kind: "screenshot",
          status: "passed",
          durationMs: 1,
          screenshot: Buffer.from("round-2"),
        },
        {
          index: 1,
          kind: "screenshot",
          status: "passed",
          durationMs: 1,
          screenshot: Buffer.from("next"),
        },
      ],
      driver,
      "/tmp/shots",
    );
    expect(repo.saveStepScreenshot).toHaveBeenCalledTimes(3);
    expect(repo.saveStepScreenshot).toHaveBeenNthCalledWith(
      1,
      77,
      0,
      Buffer.from("round-1"),
      "/tmp/shots",
      0,
    );
    expect(repo.saveStepScreenshot).toHaveBeenNthCalledWith(
      2,
      77,
      0,
      Buffer.from("round-2"),
      "/tmp/shots",
      1,
    );
    expect(repo.saveStepScreenshot).toHaveBeenNthCalledWith(
      3,
      77,
      1,
      Buffer.from("next"),
      "/tmp/shots",
      0,
    );
    // 平铺行本身照常逐条落库（无 (runId, stepIndex) 唯一约束）
    expect(repo.recordStepResult).toHaveBeenCalledTimes(3);
  });
});

// DR 批3 Task 3（DR76 / 裁定 B3-3）：落盘规则两条——结果带 screenshot 就写
// 它（不再限定 kind：每步截图打开时通过的普通步也带图）；没带而状态是
// failed 才用整轮跑完后的整页图兜底（error 不兜——防基线污染的既有意图）。
// 对现有输入逐条等价：上面 save_case 的两条既有用例（通过步不落图、失败步
// 兜底落图）与 occurrence 计数用例是回归网；这里钉新增的两种与 error 步的
// 两种。
describe("persistUitestOutcomes 落盘两条规则（DR 批3 Task 3，DR76）", () => {
  /** 最小驱动：整页截图面记调用（兜底分支的唯一驱动触点） */
  function makeShotDriver() {
    const screenshot = vi.fn(async () => Buffer.from("fullpage"));
    const driver: UitestDriver = {
      goto: async () => {},
      act: async () => {},
      extract: async () => "",
      expect: async () => ({ passed: true, diff: "" }),
      wait: async () => {},
      screenshot,
      viewportScreenshot: async () => Buffer.alloc(0),
    };
    return { driver, screenshot };
  }

  it("通过的普通步带补图（DR76 第一条）→ 写这张图；driver.screenshot 没被调", async () => {
    const repo = makeRepoMock();
    const { driver, screenshot } = makeShotDriver();
    const png = Buffer.from("step-shot");

    await persistUitestOutcomes(
      repo,
      77,
      [
        {
          index: 0,
          kind: "goto",
          status: "passed",
          durationMs: 1,
          screenshot: png,
        },
      ],
      driver,
      "/tmp/shots",
    );

    expect(repo.saveStepScreenshot).toHaveBeenCalledTimes(1);
    expect(repo.saveStepScreenshot).toHaveBeenCalledWith(
      77,
      0,
      png,
      "/tmp/shots",
      0,
    );
    expect(screenshot).not.toHaveBeenCalled();
    // 步骤结果行照落，带 screenshotPath
    expect(repo.recordStepResult).toHaveBeenCalledWith(
      77,
      expect.objectContaining({
        stepIndex: 0,
        status: "passed",
        screenshotPath: "uitest/runs/77/step-0.png",
      }),
    );
  });

  it("error 步带图 → 图被存（带图就写，不分状态）", async () => {
    const repo = makeRepoMock();
    const { driver, screenshot } = makeShotDriver();
    const png = Buffer.from("error-shot");

    await persistUitestOutcomes(
      repo,
      77,
      [
        {
          index: 1,
          kind: "goto",
          status: "error",
          durationMs: 1,
          screenshot: png,
        },
      ],
      driver,
      "/tmp/shots",
    );

    expect(repo.saveStepScreenshot).toHaveBeenCalledWith(
      77,
      1,
      png,
      "/tmp/shots",
      0,
    );
    expect(screenshot).not.toHaveBeenCalled();
  });

  it("error 步不带图 → 不存图，driver.screenshot 也没被调（兜底只给 failed）", async () => {
    const repo = makeRepoMock();
    const { driver, screenshot } = makeShotDriver();

    await persistUitestOutcomes(
      repo,
      77,
      [{ index: 1, kind: "goto", status: "error", durationMs: 1 }],
      driver,
      "/tmp/shots",
    );

    expect(repo.saveStepScreenshot).not.toHaveBeenCalled();
    expect(screenshot).not.toHaveBeenCalled();
    // 步骤结果行照落，不带 screenshotPath 键
    expect(repo.recordStepResult).toHaveBeenCalledWith(
      77,
      expect.not.objectContaining({ screenshotPath: expect.anything() }),
    );
  });
});

// DR 批1 Task 2（DR60）：replayCase 与 save_case 两处 finishRun 调用方共用
// 的失败归类——运行级错误文本优先，没有取第一个失败或异常步的结果文本，
// 交 core 词表（classifyUitestFailure）；通过的运行 → undefined（repo 不落
// 键）；两处都没有文本归 unknown。测试串取 core 词表里确定命中的原文。
describe("failureCategoryOf（DR60）", () => {
  const failed = {
    index: 1,
    kind: "expect",
    status: "failed",
    durationMs: 10,
    detail: "断言失败：期望 5 实际 3",
  } as StepOutcome;

  it("通过的运行 → undefined", () => {
    expect(failureCategoryOf("passed", undefined, [failed])).toBeUndefined();
  });

  it("有运行级错误文本时以它为准", () => {
    expect(
      failureCategoryOf(
        "error",
        "Timeout 30000ms exceeded waiting for locator",
        [],
      ),
    ).toBe("timeout");
  });

  it("没有运行级错误时取第一个失败或异常步的 detail", () => {
    expect(
      failureCategoryOf("failed", undefined, [
        { ...failed, index: 0, status: "passed" },
        failed,
      ]),
    ).toBe("assertion");
  });

  it("两处都没有 → unknown", () => {
    expect(failureCategoryOf("failed", undefined, [])).toBe("unknown");
  });
});

// PA 批 4b Task 4：uitest_act 的 upload——files 的搭配检查、参数面、哨兵拒绝、轨迹。
describe("PA 批 4b：uitest_act 的 upload", () => {
  const files = [
    { name: "a.csv", mimeType: "text/csv", content: "x,y\n" },
    {
      name: "p.png",
      content: Buffer.from([137, 80, 78, 71]).toString("base64"),
      contentBase64: true,
    },
  ];
  /** files 经驱动解码后交给 setInputFiles 的 payload */
  const payloads = [
    {
      name: "a.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("x,y\n", "utf8"),
    },
    { name: "p.png", buffer: Buffer.from([137, 80, 78, 71]) },
  ];

  it("upload 直供 locators + files → setInputFiles 收到解码后的 payload", async () => {
    const harness = await opened();
    const out = await harness
      .byName("uitest_act")
      .execute(CTX, { action: "upload", locators: css("#files"), files });
    expect(toolResultText(out)).toBe("已执行 upload");
    expect(harness.page.cssLocator.setInputFiles).toHaveBeenCalledWith(
      payloads,
    );
  });

  it("upload 按 ref + files → 落在 role 定位上，回喂带 ref", async () => {
    const harness = await opened();
    await harness.byName("uitest_snapshot").execute(CTX, {});
    const out = await harness
      .byName("uitest_act")
      .execute(CTX, { action: "upload", ref: "e5", files });
    expect(toolResultText(out)).toBe("已执行 upload（ref e5）");
    expect(harness.page.getByRole).toHaveBeenCalledWith("button", {
      name: "登录",
    });
    expect(harness.page.roleLocator.setInputFiles).toHaveBeenCalledTimes(1);
    expect(harness.page.cssLocator.setInputFiles).not.toHaveBeenCalled();
  });

  it("upload 不带 files → fail『upload 需要 files…』；click 带 files → fail『只有 upload 动作可以使用 files』；都没执行", async () => {
    const harness = await opened();
    const act = harness.byName("uitest_act");
    const missing = await act.execute(CTX, {
      action: "upload",
      locators: css("#files"),
    });
    expect(isToolError(missing)).toBe(true);
    // 文件个数由 UPLOAD_MAX_FILES 插值（终审修复波：与 FILES_PARAM_DESCRIPTION 同源）
    expect(toolResultText(missing)).toContain(
      `upload 需要 files（1–${UPLOAD_MAX_FILES} 个文件，内容内联给出）`,
    );
    const extra = await act.execute(CTX, {
      action: "click",
      locators: css("#files"),
      files,
    });
    expect(isToolError(extra)).toBe(true);
    expect(toolResultText(extra)).toContain("只有 upload 动作可以使用 files");
    expect(harness.page.cssLocator.setInputFiles).not.toHaveBeenCalled();
    expect(harness.page.cssLocator.click).not.toHaveBeenCalled();
  });

  it("files 的参数面：11 个 / 单文件超 128,000 / 非法 base64 / name 含斜杠 → `parameters.safeParse` 不通过；合法的通过", () => {
    const { byName } = makeHarness();
    const schema = byName("uitest_act").parameters as {
      safeParse(input: unknown): { success: boolean };
    };
    const base = { action: "upload", locators: css("#files") };
    expect(schema.safeParse({ ...base, files }).success).toBe(true);
    const rejected: Array<[string, unknown]> = [
      [
        "11 个",
        Array.from({ length: 11 }, (_, i) => ({
          name: `f${i}.txt`,
          content: "x",
        })),
      ],
      ["单文件超 128,000", [{ name: "big.txt", content: "x".repeat(128_001) }]],
      [
        "非法 base64",
        [{ name: "p.png", content: "not base64!", contentBase64: true }],
      ],
      ["name 含斜杠", [{ name: "dir/a.csv", content: "x,y\n" }]],
    ];
    for (const [label, bad] of rejected) {
      expect(schema.safeParse({ ...base, files: bad }).success, label).toBe(
        false,
      );
    }
  });

  it("files 含省略哨兵 → fail 指名第几个文件；未执行、不进轨迹", async () => {
    const harness = await opened();
    await harness
      .byName("uitest_act")
      .execute(CTX, { action: "click", locators: css("#go") });
    // 哨兵放在第 2 个文件位——文案里的序号须跟着文件位走
    const out = await harness.byName("uitest_act").execute(CTX, {
      action: "upload",
      locators: css("#files"),
      files: [
        { name: "a.csv", content: "x,y\n" },
        { name: "b.csv", content: UPLOAD_CONTENT_OMITTED },
      ],
    });
    expect(isToolError(out)).toBe(true);
    expect(toolResultText(out)).toContain(
      `上传内容不能是修复 prompt 的省略哨兵 ${UPLOAD_CONTENT_OMITTED}（第 2 个文件）——真实内容没有交到你手上，这一步没有执行：复现时跳过它；保存时把哨兵原样写进 steps 的同一步、同一文件位，uitest_save_case 会从既有用例回填`,
    );
    expect(harness.page.cssLocator.setInputFiles).not.toHaveBeenCalled();
    await harness.byName("uitest_save_case").execute(CTX, { name: "t" });
    const saved = JSON.parse(
      harness.repo.createCase.mock.calls[0][0].stepsJson,
    ) as UitestStep[];
    // 轨迹里只有 goto 与那次合法的 click——带哨兵的 upload 没进轨迹
    expect(
      saved.map((step) => (step.kind === "act" ? step.action : step.kind)),
    ).toEqual(["goto", "click"]);
  });

  it("轨迹里的 upload 步带 files", async () => {
    const harness = await opened();
    // value / timeoutMs 与 upload 无关，带上只为钉键序（files 须排在两者之前）
    await harness.byName("uitest_act").execute(CTX, {
      action: "upload",
      locators: css("#files"),
      files,
      value: "x",
      timeoutMs: 300,
    });
    await harness.byName("uitest_save_case").execute(CTX, { name: "t" });
    const steps = JSON.parse(
      harness.repo.createCase.mock.calls[0][0].stepsJson,
    ) as UitestStep[];
    expect(steps[steps.length - 1]).toEqual({
      kind: "act",
      action: "upload",
      locators: css("#files"),
      files,
      value: "x",
      timeoutMs: 300,
    });
    // 键序照步骤 schema 的登记序——与 parseSteps 产物同序，轨迹直接序列化
    // 与回读再序列化的文本才一致
    expect(Object.keys(steps[steps.length - 1])).toEqual([
      "kind",
      "action",
      "locators",
      "files",
      "value",
      "timeoutMs",
    ]);
  });

  it("upload 带 frames + files → 轨迹里的步骤键序是 locators → frames → files", async () => {
    const snapshot = '- iframe [ref=e3]:\n  - button "框内" [ref=f5e2]';
    const page = makeFramePage(snapshot);
    const harness = makeHarness({
      page,
      ephemeralPage: makeFramePage(snapshot),
    });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_snapshot").execute(CTX, {});
    const out = await harness
      .byName("uitest_act")
      .execute(CTX, { action: "upload", ref: "f5e2", files });
    expect(toolResultText(out)).toBe("已执行 upload（ref f5e2）");
    expect(page.innerButton.setInputFiles).toHaveBeenCalledWith(payloads);
    await harness.byName("uitest_save_case").execute(CTX, { name: "t" });
    const steps = JSON.parse(
      harness.repo.createCase.mock.calls[0][0].stepsJson,
    ) as UitestStep[];
    expect(steps[steps.length - 1]).toEqual({
      kind: "act",
      action: "upload",
      locators: [{ by: "role", role: "button", name: "框内" }],
      frames: [[{ by: "css", selector: "#outer" }]],
      files,
    });
    // 键序照步骤 schema 的登记序（frames 在 files 之前）
    expect(Object.keys(steps[steps.length - 1])).toEqual([
      "kind",
      "action",
      "locators",
      "frames",
      "files",
    ]);
  });
});

// PA 批 4b Task 4：uitest_save_case 的哨兵回填与内容保全。
describe("PA 批 4b：uitest_save_case 的哨兵回填", () => {
  /** 超过省略阈值的文本内容——修复 prompt 里会被换成哨兵 */
  const LONG = "L".repeat(HEAL_UPLOAD_CONTENT_LIMIT + 1);
  const file = (content: string, name = "a.csv"): UitestUploadFile => ({
    name,
    content,
  });
  const LONG_FILE = file(LONG);
  const SENTINEL = file(UPLOAD_CONTENT_OMITTED);
  const upload = (...files: UitestUploadFile[]): UitestStep => ({
    kind: "act",
    action: "upload",
    locators: [{ by: "css", selector: "#files" }],
    files,
  });
  const goto: UitestStep = { kind: "goto", url: "https://example.com/" };
  /** 合法 JSON 但不是步骤数组——parseSteps 拒收 */
  const BROKEN_STEPS_JSON = '{"nope":1}';
  /** 既有用例的步骤解析不了时，保存失败回喂的首尾——中间是原因（PA 批 4b
   *  终审修复波：此前只有一句「无法解析」，是哪一步哪个字段无从排查） */
  const UNPARSEABLE_HEAD = "错误: 保存用例失败: 既有用例的步骤无法解析（";
  const UNPARSEABLE_TAIL = "），无法回填或核对上传内容——请在用例编辑器里操作";
  /** 回喂里的原因（首尾之间的部分）——首尾不符或原因为空就让用例红 */
  function unparseableCause(text: string): string {
    expect(text.startsWith(UNPARSEABLE_HEAD), text).toBe(true);
    expect(text.endsWith(UNPARSEABLE_TAIL), text).toBe(true);
    const cause = text.slice(
      UNPARSEABLE_HEAD.length,
      text.length - UNPARSEABLE_TAIL.length,
    );
    expect(cause.length, text).toBeGreaterThan(0);
    return cause;
  }
  /** 真实 parseSteps 对该串的报错原因（与工具面回喂比对——文案不在测试里重写） */
  function parseStepsMessageOf(json: string): string {
    try {
      parseSteps(json);
    } catch (cause) {
      return cause instanceof Error ? cause.message : String(cause);
    }
    throw new Error("预期 parseSteps 抛错");
  }
  /** 既有用例行（stepsJson 原样落进行里；给 undefined 则不覆写，照
   *  makeRepoMock 的缺省行——行里不带 stepsJson）；heal=true 时最近一次
   *  run 是 failed */
  function harnessWithStepsJson(stepsJson: string | undefined, heal = false) {
    const repo = makeRepoMock();
    if (stepsJson !== undefined) {
      repo.getCase.mockResolvedValue({
        id: 12,
        name: "旧名",
        centralId: null,
        credentialId: null,
        storageStateRelPath: null,
        stepsJson,
      });
    }
    if (heal) repo.lastRunOfCase.mockResolvedValue({ id: 9, status: "failed" });
    return makeHarness({ repo });
  }
  /** 既有用例的步骤照常序列化落进行里 */
  function harnessWith(existing: UitestStep[], heal = false) {
    return harnessWithStepsJson(serializeSteps(existing), heal);
  }
  /** 装配照「更新模式 heal 判定（R10）」那条：先开页再保存 */
  async function openThenSave(
    harness: ReturnType<typeof makeHarness>,
    args: Record<string, unknown>,
  ) {
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    return harness.byName("uitest_save_case").execute(CTX, args);
  }

  it("新建模式 + 显式 steps 带哨兵 → fail 指名位置；createCase 未调", async () => {
    const harness = makeHarness();
    const out = await openThenSave(harness, {
      name: "新",
      steps: [goto, upload(SENTINEL)],
    });
    expect(isToolError(out), toolResultText(out)).toBe(true);
    expect(toolResultText(out)).toContain(
      `新建用例的上传内容不能是修复 prompt 的省略哨兵 ${UPLOAD_CONTENT_OMITTED}（第 2 步的第 1 个文件）`,
    );
    expect(harness.repo.createCase).not.toHaveBeenCalled();
  });

  it("更新模式：哨兵按步序号 + 文件序号从既有用例回填；落库、run 快照与验证重放用的都是原内容", async () => {
    const harness = harnessWith([goto, upload(LONG_FILE)]);
    const out = await openThenSave(harness, {
      name: "改名",
      steps: [goto, upload(SENTINEL)],
      caseId: 12,
    });
    expect(isToolError(out), toolResultText(out)).toBe(false);
    const restored = serializeSteps([goto, upload(LONG_FILE)]);
    expect(harness.repo.updateCase.mock.calls[0][2].stepsJson).toBe(restored);
    expect(harness.repo.createRun.mock.calls[0][0].stepsSnapshotJson).toBe(
      restored,
    );
    expect(harness.ephemeralPage.cssLocator.setInputFiles).toHaveBeenCalledWith(
      [{ name: "a.csv", buffer: Buffer.from(LONG, "utf8") }],
    );
  });

  it("更新模式：同位步不是 upload → fail『保存用例失败: 上传内容回填失败：…』；用例与验证重放都没写", async () => {
    const harness = harnessWith([goto, upload(LONG_FILE)]);
    const out = await openThenSave(harness, {
      name: "改名",
      steps: [upload(SENTINEL)],
      caseId: 12,
    });
    expect(isToolError(out), toolResultText(out)).toBe(true);
    expect(toolResultText(out)).toContain(
      "保存用例失败: 上传内容回填失败：第 1 步的第 1 个上传文件对不上既有用例（既有用例的同一位置不是 upload 步）",
    );
    expect(harness.repo.updateCase).not.toHaveBeenCalled();
    expect(harness.repo.createRun).not.toHaveBeenCalled();
    expect(harness.hostMock.openEphemeral).not.toHaveBeenCalled();
  });

  it("更新模式带哨兵：既有用例的步骤解析不了 → fail 同一句（带原因）", async () => {
    const harness = harnessWithStepsJson(BROKEN_STEPS_JSON);
    const out = await openThenSave(harness, {
      name: "改名",
      steps: [goto, upload(SENTINEL)],
      caseId: 12,
    });
    expect(isToolError(out), toolResultText(out)).toBe(true);
    // 带原因：与真实 parseSteps 对该串的报错一致
    expect(unparseableCause(toolResultText(out))).toBe(
      parseStepsMessageOf(BROKEN_STEPS_JSON),
    );
    // 不是回填失败那句——既有用例解析不了时，「对不上既有用例」是误导
    expect(toolResultText(out)).not.toContain("对不上既有用例");
    expect(harness.repo.updateCase).not.toHaveBeenCalled();
  });

  it("heal 触发：既有长内容被改写 → fail『保存用例失败: 上传内容保全校验失败：…』；updateCase 没调", async () => {
    const harness = harnessWith([goto, upload(LONG_FILE)], true);
    const out = await openThenSave(harness, {
      name: "自愈",
      steps: [goto, upload(file("编造的内容"))],
      caseId: 12,
    });
    expect(isToolError(out), toolResultText(out)).toBe(true);
    expect(toolResultText(out)).toContain(
      "保存用例失败: 上传内容保全校验失败：",
    );
    expect(harness.repo.updateCase).not.toHaveBeenCalled();
  });

  it("heal 触发：轨迹里没有既有用例的上传步 → fail 保全校验", async () => {
    const harness = harnessWith([goto, upload(LONG_FILE)], true);
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_act").execute(CTX, {
      action: "click",
      locators: [{ by: "css", selector: "#go" }],
    });
    const out = await harness.byName("uitest_save_case").execute(CTX, {
      name: "自愈",
      caseId: 12,
    });
    expect(isToolError(out), toolResultText(out)).toBe(true);
    expect(toolResultText(out)).toContain(
      "保存用例失败: 上传内容保全校验失败：",
    );
    expect(harness.repo.updateCase).not.toHaveBeenCalled();
    expect(harness.repo.createRun).not.toHaveBeenCalled();
  });

  // 既有用例读不出步骤的两种输入——stepsJson 是解析不了的串，或行里不带
  // stepsJson（真实行该列非空，拿不到可解析的步骤同样是异常）：同一句首尾、
  // 各带各的原因
  it.each([
    ["解析不了的串", BROKEN_STEPS_JSON, parseStepsMessageOf(BROKEN_STEPS_JSON)],
    ["行不带 stepsJson", undefined, "stepsJson 不是字符串，而是 undefined"],
  ] as const)(
    "heal 触发：既有用例的步骤解析不了（%s）→ fail『保存用例失败: 既有用例的步骤无法解析（原因）…』带原因；updateCase 没调",
    async (_label, stepsJson, expectedCause) => {
      // 既有用例读不出步骤时保全没有依据——不能当成「既有用例没有步骤」放行
      const harness = harnessWithStepsJson(stepsJson, true);
      const out = await openThenSave(harness, {
        name: "自愈",
        steps: [goto, upload(file("编造的内容"))],
        caseId: 12,
      });
      expect(isToolError(out), toolResultText(out)).toBe(true);
      expect(unparseableCause(toolResultText(out))).toBe(expectedCause);
      expect(harness.repo.updateCase).not.toHaveBeenCalled();
      expect(harness.repo.createRun).not.toHaveBeenCalled();
    },
  );

  it("heal 触发：哨兵回填后保全通过", async () => {
    const harness = harnessWith([goto, upload(LONG_FILE)], true);
    const out = await openThenSave(harness, {
      name: "自愈",
      steps: [goto, upload(SENTINEL)],
      caseId: 12,
    });
    expect(isToolError(out), toolResultText(out)).toBe(false);
    expect(harness.repo.createRun.mock.calls[0][0].triggerType).toBe("heal");
  });

  it("非 heal 的更新：既有长内容被换掉 → 不拦", async () => {
    const harness = harnessWith([goto, upload(LONG_FILE)]);
    const replaced = [goto, upload(file("换过的内容"))];
    const out = await openThenSave(harness, {
      name: "改名",
      steps: replaced,
      caseId: 12,
    });
    expect(isToolError(out), toolResultText(out)).toBe(false);
    expect(harness.repo.updateCase.mock.calls[0][2].stepsJson).toBe(
      serializeSteps(replaced),
    );
  });

  it("非 heal 的更新 + 哨兵 → 照样回填", async () => {
    const harness = harnessWith([goto, upload(LONG_FILE)]);
    const out = await openThenSave(harness, {
      name: "改名",
      steps: [goto, upload(SENTINEL)],
      caseId: 12,
    });
    expect(isToolError(out), toolResultText(out)).toBe(false);
    expect(harness.repo.createRun.mock.calls[0][0].triggerType).toBe("ai");
    expect(harness.repo.updateCase.mock.calls[0][2].stepsJson).toBe(
      serializeSteps([goto, upload(LONG_FILE)]),
    );
  });

  it("非 heal 的更新：带哨兵且回填后另一处长内容被改写 → fail 保全校验", async () => {
    // 保全只看步骤里有没有哨兵、不看触发类型：有哨兵就说明这份步骤抄自省略
    // 过的修复 prompt、模型手里没有长内容，两处长内容都须原样保留
    const other = file("M".repeat(HEAL_UPLOAD_CONTENT_LIMIT + 1), "b.csv");
    const harness = harnessWith([goto, upload(LONG_FILE), upload(other)]);
    const out = await openThenSave(harness, {
      name: "改名",
      steps: [goto, upload(SENTINEL), upload(file("编造的内容", "b.csv"))],
      caseId: 12,
    });
    expect(isToolError(out), toolResultText(out)).toBe(true);
    expect(toolResultText(out)).toContain(
      "保存用例失败: 上传内容保全校验失败：",
    );
    expect(harness.repo.updateCase).not.toHaveBeenCalled();
  });

  it("非 heal 的更新、不带哨兵：既有用例解析不了 → 不受影响，照常保存", async () => {
    // 守护：既有用例只在需要它的时候解析（heal 触发或步骤带哨兵）
    const harness = harnessWithStepsJson(BROKEN_STEPS_JSON);
    const steps = [goto, upload(file("换过的内容"))];
    const out = await openThenSave(harness, {
      name: "改名",
      steps,
      caseId: 12,
    });
    expect(isToolError(out), toolResultText(out)).toBe(false);
    expect(harness.repo.updateCase.mock.calls[0][2].stepsJson).toBe(
      serializeSteps(steps),
    );
  });

  it("更新模式：既有用例是超过 200 字符的 base64 文件——不带 contentBase64 的哨兵回填后，落库、run 快照与验证重放用的都是原文件", async () => {
    // 既有用例是 base64 文件、修复 prompt 里的哨兵不带 contentBase64（照抄
    // 回来的哨兵先过得了 parseSteps），回填后 content 与 contentBase64 都还原
    const png: UitestUploadFile = {
      name: "p.png",
      mimeType: "image/png",
      content: Buffer.alloc(160).toString("base64"),
      contentBase64: true,
    };
    const harness = harnessWith([goto, upload(png)]);
    const out = await openThenSave(harness, {
      name: "改名",
      steps: [
        goto,
        upload({
          name: "p.png",
          mimeType: "image/png",
          content: UPLOAD_CONTENT_OMITTED,
        }),
      ],
      caseId: 12,
    });
    expect(isToolError(out), toolResultText(out)).toBe(false);
    const restored = serializeSteps([goto, upload(png)]);
    expect(harness.repo.updateCase.mock.calls[0][2].stepsJson).toBe(restored);
    expect(harness.repo.createRun.mock.calls[0][0].stepsSnapshotJson).toBe(
      restored,
    );
    expect(harness.ephemeralPage.cssLocator.setInputFiles).toHaveBeenCalledWith(
      [{ name: "p.png", mimeType: "image/png", buffer: Buffer.alloc(160) }],
    );
  });

  // PA 批 4b 终审修复波（终审建议 4）：跨任务接缝——真实的 buildHealPrompt
  // （Task 6）产物里被省略的哨兵，交给真实的 uitest_save_case（Task 4）更新
  // 模式回填，落库的 stepsJson 与原用例逐字相等。两侧都是真实实现；prompt
  // 用真实 i18n 模板组装，模型照抄的是其中独占一行的步骤 JSON
  it("跨任务接缝：buildHealPrompt 的产物（哨兵）交给 uitest_save_case 更新模式 → 落库 stepsJson 与原用例逐字相等", async () => {
    const png: UitestUploadFile = {
      name: "p.png",
      mimeType: "image/png",
      content: Buffer.alloc(160).toString("base64"),
      contentBase64: true,
    };
    // 两份长内容（文本 + base64）各在一个上传步，外加一个短内容：回填错位
    //（换成别的文件的内容）或漏回填都看得出
    const existing = [
      goto,
      upload(LONG_FILE),
      upload(png),
      upload(file("hi", "c.txt")),
    ];
    const harness = harnessWith(existing, true);
    const prompt = buildHealPrompt(
      i18n.t.bind(i18n) as unknown as Parameters<typeof buildHealPrompt>[0],
      {
        caseRow: {
          name: "旧名",
          id: 12,
          baseUrl: "https://example.com/",
        } as never,
        run: {
          stepsSnapshotJson: serializeSteps(existing),
          error: null,
        } as never,
        steps: [
          {
            stepIndex: 1,
            status: "failed",
            stepKind: "act",
            action: "upload",
            detail: "元素未找到",
            screenshotPath: null,
          },
        ] as never,
      },
    );
    // prompt 里两处文件位置是哨兵（键值形态计数——回填说明本身也提到哨兵
    // 串，全文计数不是 2），长内容的原文不出现
    expect(
      prompt.split(`"content":"${UPLOAD_CONTENT_OMITTED}"`).length - 1,
    ).toBe(2);
    expect(prompt).not.toContain(LONG);
    expect(prompt).not.toContain(png.content);
    // 模型照抄步骤 JSON（真实模板里它独占一行、以 [{ 开头）作为显式 steps 保存
    const stepsLine = prompt.split("\n").find((line) => line.startsWith("[{"));
    expect(stepsLine, prompt).toBeDefined();
    const out = await openThenSave(harness, {
      name: "自愈",
      steps: JSON.parse(stepsLine ?? "null"),
      caseId: 12,
    });
    expect(isToolError(out), toolResultText(out)).toBe(false);
    // 落库与 run 快照的 stepsJson / stepsSnapshotJson 与原用例逐字相等
    //（断言形状照「更新模式 heal 判定」那条：替身 mock.calls 的类型没有参数
    // 元组，直取 calls[0][n] 会给这份 .ts 单测平添既有同款诊断）
    expect(harness.repo.updateCase).toHaveBeenCalledWith(
      12,
      3,
      expect.objectContaining({ stepsJson: serializeSteps(existing) }),
      { versionSource: "heal" },
    );
    expect(harness.repo.createRun).toHaveBeenCalledWith(
      expect.objectContaining({ stepsSnapshotJson: serializeSteps(existing) }),
    );
  });
});

// PA 批 4c Task 1 追加：会话级常驻驱动——同一会话页只装配一次驱动（此前每次
// 工具调用都新建一个，每次往页面上挂 3 个不再摘除的网络监听）；close 与重开作废。
describe("会话级常驻驱动（PA 批 4c）", () => {
  it("uitest_open 打开即建一次驱动；其后的调用不再往页面挂监听", async () => {
    const { page, on } = pageWithEvents();
    const harness = makeHarness({ page });
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    const afterOpen = on.mock.calls.length;
    expect(afterOpen).toBeGreaterThan(0);
    for (let i = 0; i < 3; i += 1) {
      await harness.byName("uitest_act").execute(CTX, clickArgs);
    }
    await harness.byName("uitest_expect").execute(CTX, {
      matcher: "text",
      args: { text: "登录成功" },
      timeoutMs: 200,
    });
    await harness
      .byName("uitest_extract")
      .execute(CTX, { description: "整页" });
    await harness.byName("uitest_screenshot").execute(CTX, {});
    await harness.byName("uitest_snapshot").execute(CTX, {});
    expect(on.mock.calls.length).toBe(afterOpen);
  });

  it("close 作废：关掉之后即使宿主仍报有会话页，下一次调用重建驱动", async () => {
    const { page, on } = pageWithEvents();
    const harness = makeHarness({ page });
    // 宿主替身的 closeSession 是空操作、forSession 照旧报有会话页——缓存若不
    // 随 close 作废，下一次调用会继续复用旧页面上的驱动（不再挂监听）
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    const before = on.mock.calls.length;
    await harness.byName("uitest_close").execute(CTX, {});
    await harness.byName("uitest_act").execute(CTX, clickArgs);
    expect(on.mock.calls.length).toBeGreaterThan(before);
  });

  it("重开换页 → 驱动跟着换，不复用旧页面上的那一个", async () => {
    const first = pageWithEvents();
    const second = pageWithEvents();
    const harness = makeHarness({ page: first.page });
    let current = first.page;
    harness.hostMock.forSession.mockImplementation(() => ({ page: current }));
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    await harness.byName("uitest_act").execute(CTX, clickArgs);
    harness.hostMock.openSession.mockResolvedValueOnce({ page: second.page });
    current = second.page;
    await harness
      .byName("uitest_open")
      .execute(CTX, { url: "https://example.com/" });
    // 重开即换驱动、且早于导航：第二次打开返回时新页面上已经挂了监听
    expect(second.on.mock.calls.length).toBeGreaterThan(0);
    await harness.byName("uitest_act").execute(CTX, clickArgs);
    expect(first.page.cssLocator.click).toHaveBeenCalledTimes(1);
    expect(second.page.cssLocator.click).toHaveBeenCalledTimes(1);
  });
});

// PA 批 4c Task 5 追加：对话框与下载的会话工具面——uitest_act 的 dialog 参数
// 与回喂提示、uitest_expect 开放 dialog / download 两个事件 matcher。缓冲按会话
// 累积（前面的动作留下的记录留在缓冲里），每条用例用自己的替身页与装配。
describe("对话框与下载的会话工具面（PA 批 4c）", () => {
  /** 点击即弹确认框的装配：事件面在场，click 时 emit 一个 confirm */
  async function openedWithClickConfirm() {
    const events = pageWithEvents();
    const harness = await opened(events.page);
    harness.page.cssLocator.click.mockImplementation(async () => {
      events.emit("dialog", fakeDialog("confirm", "确定删除？"));
    });
    return harness;
  }

  /** save_case 落库的步骤（取 createCase 首次调用的实参）——repo 替身的
   *  createCase 无参，mock.calls 的元组类型是空元组，直接下标过不了类型
   *  检查，经 unknown 收窄成实参行 */
  function savedSteps(repo: RepoMock): UitestStep[] {
    const call = repo.createCase.mock.calls.at(0) as unknown as
      [{ stepsJson: string }] | undefined;
    if (call === undefined) throw new Error("uitest_save_case 未落库");
    return JSON.parse(call[0].stepsJson) as UitestStep[];
  }

  it("uitest_act 参数面收 dialog: accept / dismiss，拒收其它值", () => {
    const { byName } = makeHarness();
    const schema = byName("uitest_act").parameters as {
      safeParse(input: unknown): { success: boolean };
    };
    for (const dialog of ["accept", "dismiss"]) {
      expect(schema.safeParse({ ...clickArgs, dialog }).success, dialog).toBe(
        true,
      );
    }
    expect(schema.safeParse({ ...clickArgs, dialog: "ignore" }).success).toBe(
      false,
    );
  });

  it("带 dialog 的 act 步进轨迹并原样落库（键序在 files 之后、value 之前）", async () => {
    const harness = await opened();
    await harness.byName("uitest_act").execute(CTX, {
      ...clickArgs,
      dialog: "accept",
    });
    // upload 步带全 files / dialog / value / timeoutMs——value / timeoutMs 与
    // upload 无关，带上只为钉键序（dialog 须夹在 files 与 value 之间）
    await harness.byName("uitest_act").execute(CTX, {
      action: "upload",
      locators: css("#files"),
      files: [{ name: "a.csv", content: "x,y\n" }],
      dialog: "dismiss",
      value: "x",
      timeoutMs: 300,
    });
    await harness.byName("uitest_save_case").execute(CTX, { name: "t" });
    const steps = savedSteps(harness.repo);
    expect(JSON.stringify(steps[1])).toBe(
      '{"kind":"act","action":"click","locators":[{"by":"css","selector":"#go"}],"dialog":"accept"}',
    );
    // 键序照步骤 schema 的登记序——与 parseSteps 产物同序，轨迹直接序列化
    // 与回读再序列化的文本才一致
    expect(Object.keys(steps[2] ?? {})).toEqual([
      "kind",
      "action",
      "locators",
      "files",
      "dialog",
      "value",
      "timeoutMs",
    ]);
  });

  it("uitest_expect 参数面开放 dialog / download，仍不收未知 matcher", () => {
    const { byName } = makeHarness();
    const schema = byName("uitest_expect").parameters as {
      safeParse(input: unknown): { success: boolean };
    };
    expect(
      schema.safeParse({ matcher: "dialog", args: { text: "确定删除？" } })
        .success,
    ).toBe(true);
    expect(schema.safeParse({ matcher: "download", args: {} }).success).toBe(
      true,
    );
    for (const matcher of ["screenshot", "popup"]) {
      expect(schema.safeParse({ matcher, args: {} }).success, matcher).toBe(
        false,
      );
    }
  });

  it("matcher=dialog：出现过的对话框 → 断言通过；没出现 → 断言失败带 diff", async () => {
    const events = pageWithEvents();
    // 框在导航期间弹出——驱动在导航之前就建好，加载期间弹的框进得来缓冲
    events.page.goto.mockImplementation(async () => {
      events.emit("dialog", fakeDialog("confirm", "确定删除？"));
    });
    const { byName } = await opened(events.page);
    expect(
      await byName("uitest_expect").execute(CTX, {
        matcher: "dialog",
        args: { text: "确定删除" },
      }),
    ).toContain("断言通过");
    const miss = await byName("uitest_expect").execute(CTX, {
      matcher: "dialog",
      args: { text: "保存" },
      timeoutMs: 300,
    });
    expect(miss).toContain("断言失败");
    expect(miss).toContain("本次运行内出现 1 个对话框：confirm「确定删除？」");
  });

  it("matcher=download：没有下载 → 断言失败；出现后任意 / 按 name 各自判定", async () => {
    const events = pageWithEvents();
    const { byName, page } = await opened(events.page);
    const expectTool = byName("uitest_expect");
    expect(
      await expectTool.execute(CTX, {
        matcher: "download",
        args: {},
        timeoutMs: 300,
      }),
    ).toContain("断言失败");
    page.cssLocator.click.mockImplementation(async () => {
      events.emit("download", {
        url: () => "blob:http://a/r",
        suggestedFilename: () => "report.csv",
      });
    });
    await byName("uitest_act").execute(CTX, clickArgs);
    expect(
      await expectTool.execute(CTX, { matcher: "download", args: {} }),
    ).toContain("断言通过");
    // name 是建议文件名的 glob（与 netMock 同方言）：* 之外都是字面量——夹具
    // 文件名 report.csv 没有连字符，带 - 的模式（如 report-*.csv）匹配不了它
    expect(
      await expectTool.execute(CTX, {
        matcher: "download",
        args: { name: "report*.csv" },
      }),
    ).toContain("断言通过");
    expect(
      await expectTool.execute(CTX, {
        matcher: "download",
        args: { name: "*.pdf" },
        timeoutMs: 300,
      }),
    ).toContain("断言失败");
  });

  it("act 回喂：本步有对话框被缺省取消 → 附说明与出路", async () => {
    const harness = await openedWithClickConfirm();
    const out = await harness.byName("uitest_act").execute(CTX, clickArgs);
    expect(toolResultText(out)).toBe(
      "已执行 click——出现对话框并已取消（未指定 dialog）：confirm「确定删除？」；要接受或显式取消它，带 dialog 参数重做这一步",
    );
  });

  it("act 回喂：带 dialog 处置的不附说明", async () => {
    const harness = await openedWithClickConfirm();
    const out = await harness
      .byName("uitest_act")
      .execute(CTX, { ...clickArgs, dialog: "accept" });
    expect(toolResultText(out)).toBe("已执行 click");
    // 框确实进过缓冲（步骤策略处置的——decidedBy: step），不附说明不是漏记
    expect(
      await harness.byName("uitest_expect").execute(CTX, {
        matcher: "dialog",
        args: { text: "确定删除" },
      }),
    ).toContain("断言通过");
  });
});

// PA 批 4c 终审修复波（2026-12-16）：会话侧「动作返回之后才弹的框」的回喂——
// 每个常驻驱动配一个回喂游标（已回喂到的对话框序号），uitest_act / uitest_expect
// / uitest_snapshot 三处把游标之后被缺省取消的框结清（措辞「上一步之后」），
// 每个框只报一次；页面加载期间弹的框由游标初值 0 覆盖、在下一次回喂里报一次。
describe("迟到的对话框：动作返回之后才弹的框在下一次回喂里报一次（PA 批 4c 终审修复波）", () => {
  /** 迟到提示全文（type / message 是缓冲里那个框的） */
  const lateNote = (type: string, message: string) =>
    `——上一步之后出现对话框并已取消（未指定 dialog）：${type}「${message}」；要接受或显式取消它，带 dialog 参数重做触发它的那一步`;
  /** act 本步的提示全文（文案与 PA 批 4c Task 5 起逐字一致） */
  const STEP_NOTE =
    "——出现对话框并已取消（未指定 dialog）：confirm「确定删除？」；要接受或显式取消它，带 dialog 参数重做这一步";

  it("动作返回之后才到的对话框：下一次回喂里报一次（再拍不带）", async () => {
    const events = pageWithEvents(makePage({ ariaSnapshot: ARIA_SAMPLE }));
    const harness = await opened(events.page);
    // 点击本身不弹框——回喂逐字不变
    expect(
      toolResultText(
        await harness.byName("uitest_act").execute(CTX, clickArgs),
      ),
    ).toBe("已执行 click");
    // 动作返回之后页面才弹框（接口预检后才弹的确认框、定时器）——被缺省取消、
    // 记进缓冲；下一次回喂（这里拍快照）把它报出来，另起一行
    events.emit("dialog", fakeDialog("confirm", "迟到的确认"));
    const first = toolResultText(
      await harness.byName("uitest_snapshot").execute(CTX, {}),
    );
    expect(first).toBe(`${ARIA_SAMPLE}\n${lateNote("confirm", "迟到的确认")}`);
    // 每个框只报一次
    expect(
      toolResultText(await harness.byName("uitest_snapshot").execute(CTX, {})),
    ).toBe(ARIA_SAMPLE);
  });

  it("act 的回喂：先报上一步之后到的框，再报本步的", async () => {
    const events = pageWithEvents();
    const harness = await opened(events.page);
    harness.page.cssLocator.click.mockImplementation(async () => {});
    await harness.byName("uitest_act").execute(CTX, clickArgs);
    // 两次点击之间弹的框（被缺省取消）与第二次点击自己同步弹的框各一个
    events.emit("dialog", fakeDialog("confirm", "迟到的确认"));
    harness.page.cssLocator.click.mockImplementation(async () => {
      events.emit("dialog", fakeDialog("confirm", "确定删除？"));
    });
    const out = toolResultText(
      await harness.byName("uitest_act").execute(CTX, clickArgs),
    );
    expect(out).toBe(
      `已执行 click${lateNote("confirm", "迟到的确认")}${STEP_NOTE}`,
    );
  });

  it("act 失败的回喂也带上一步之后到的框；本步期间被缺省取消的框留给下一次", async () => {
    const events = pageWithEvents();
    const harness = await opened(events.page);
    harness.page.cssLocator.click.mockImplementation(async () => {});
    await harness.byName("uitest_act").execute(CTX, clickArgs);
    events.emit("dialog", fakeDialog("confirm", "迟到的确认"));
    // 这一步自己：点击期间弹一个框（被缺省取消）后动作失败
    harness.page.cssLocator.click.mockImplementation(async () => {
      events.emit("dialog", fakeDialog("alert", "本步的"));
      throw new Error("元素不可点击");
    });
    const result = await harness.byName("uitest_act").execute(CTX, clickArgs);
    const out = toolResultText(result);
    expect(isToolError(result), out).toBe(true);
    // 失败文案（错误臂由 toolResultText 补「错误:」前缀）在前、迟到提示在后
    expect(out).toBe(
      `错误: 动作 click 失败: 元素不可点击——页面可能已变化，请重新 uitest_snapshot${lateNote("confirm", "迟到的确认")}`,
    );
    // 本步期间的那个框在失败回喂里不提——下一次回喂以「上一步之后」报出
    expect(
      toolResultText(await harness.byName("uitest_snapshot").execute(CTX, {})),
    ).toContain(lateNote("alert", "本步的"));
  });

  it("页面加载即弹的框：第一次回喂里报一次（第二次不带）", async () => {
    const events = pageWithEvents();
    // 驱动在导航之前就建好——加载期间弹的框进得来缓冲
    events.page.goto.mockImplementation(async () => {
      events.emit("dialog", fakeDialog("alert", "欢迎"));
    });
    const { byName } = await opened(events.page);
    const first = toolResultText(
      await byName("uitest_snapshot").execute(CTX, {}),
    );
    expect(first).toContain(lateNote("alert", "欢迎"));
    expect(
      toolResultText(await byName("uitest_snapshot").execute(CTX, {})),
    ).not.toContain("上一步之后");
  });

  it("uitest_expect 通过与失败两条回喂都带迟到提示", async () => {
    const events = pageWithEvents(makePage({ bodyText: "登录成功" }));
    const harness = await opened(events.page);
    const expectTool = harness.byName("uitest_expect");
    events.emit("dialog", fakeDialog("confirm", "迟到的确认"));
    expect(
      toolResultText(
        await expectTool.execute(CTX, {
          matcher: "text",
          args: { text: "登录成功" },
        }),
      ),
    ).toBe(`断言通过${lateNote("confirm", "迟到的确认")}`);
    events.emit("dialog", fakeDialog("alert", "又迟到的"));
    const miss = toolResultText(
      await expectTool.execute(CTX, {
        matcher: "text",
        args: { text: "不存在" },
        timeoutMs: 300,
      }),
    );
    expect(miss).toMatch(
      new RegExp(`^断言失败：.+${lateNote("alert", "又迟到的")}$`),
    );
  });

  it("断言执行失败那条回喂不取用迟到提示——留给下一次回喂", async () => {
    const events = pageWithEvents();
    const harness = await opened(events.page);
    events.emit("dialog", fakeDialog("confirm", "迟到的确认"));
    // 驱动 expect 抛错的受控失败（dialog 的 args.text 空白串在预检快速抛错）
    const result = await harness
      .byName("uitest_expect")
      .execute(CTX, { matcher: "dialog", args: { text: "  " } });
    const out = toolResultText(result);
    expect(isToolError(result), out).toBe(true);
    expect(out).toContain("断言执行失败");
    expect(out).not.toContain("上一步之后");
    expect(
      toolResultText(await harness.byName("uitest_snapshot").execute(CTX, {})),
    ).toContain(lateNote("confirm", "迟到的确认"));
  });
});
