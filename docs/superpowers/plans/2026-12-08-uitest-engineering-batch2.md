# uitest 工程版批 2（网络执行面+HAR+网络记录）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 落地 spec §4 网络执行面（EN7 netMocks 拦截 / EN8 HAR 录制回放 / EN9 网络记录面 + wait netMock）——schema 面批 1 已全就绪，本批纯执行面。

**Architecture:** core 纯函数（glob→RegExp / HAR→netMocks / 网络环形缓冲）落 `@tianshu/core` 单份；`makePlaywrightDriver` 内接线（route 注册桩、page.on 挂缓冲、wait 轮询）；桌面 replayCase 与 server executor 经 `RunTestStepsOptions.netMocks` 同源消费；宿主装配层管 recordHar（context 选项）。

**Tech Stack:** TypeScript / zod（已就绪零新增）/ playwright-core（route/recordHar/page.on）/ vitest（core+桌面）/ jest（server）/ Playwright 真浏览器 E2E

**Spec:** docs/superpowers/specs/2026-12-07-uitest-engineering-design.md（§4 EN7-EN9、§12 测试策略、§11 回退面）

## Global Constraints

- **严格向后兼容**（spec §11）：configJson=null 或 netMocks/harReplay 缺省时，全部行为与批 1 收口态（merge commit `15959f1a`，HEAD）逐字节等值；老用例零迁移
- **core 执行核单份**：glob 匹配/HAR 转换/环形缓冲/wait 轮询全在 `packages/tianshu-core/src/uitest/`，桌面与 server 零复制逻辑，仅装配与透传
- **批 1 遗留**：wait `for:"netMock"` 现抛「批 2 落地」（playwright-driver.ts:581-584）——本批替换为真执行；`netMockSchema`「双缺」拒收臂无测试锚——Task 1 顺带补
- **验证纪律**：一切验证命令 rtk proxy 或原生命令取真实退出码（rtk 直跑吞退出码，批 1 多次实证）；碰 core src 后须 `npm --prefix packages/tianshu-core run build` 再跑 server jest（server 消费 dist）
- **E2E 轨道**：`npm run test:e2e:uitest` 硬需 node 22/24（node 26 移除 transform-types 旗标）——PATH 前置 `~/.nvm/versions/node/v22.23.1/bin`；worktree `.native-node` 需 node-22 副本（worktree 自建时跑 `npm run setup:native-node` 或软链主树后核 ABI）
- **范围边界**：不碰 save_case 参数面（批 3 硬依赖，memory 在案）；不做 netMocks urlPattern 的 vars 插值（spec EN2 插值面清单未列）；openSession（聊天浏览器会话）不接网络面——spec 消费面仅 replayCase/openEphemeral 与 server executor
- **桌面代码规范**：i18n 双份（本批无用户可见文案——错误信息为开发者面走中文明文，照批 1 runner 错误先例）；禁硬编码主题色（本批无 UI）
- **执行环境**：新 worktree 隔离执行；worktree 内 git 用 `/usr/bin/git` 绝对路径

## 批 1 收口现状（plan 侦察记录，Task 0 复核）

- `netMockSchema`（schema.ts:333-351）respond xor abort refine 已落；`UitestCaseConfig.netMocks`（:360/:374）已落；wait 五值枚举含 netMock（:216）带 urlPattern/times（:220 附近）——**schema 零改动（Task 1 仅补测试）**
- `RunTestStepsOptions`（runner.ts:89 附近）现有 baseUrl/assertUrl/onStep/onDispose/visual/vars/stopOnFailure——本批加 netMocks
- `UitestDriver`（runner.ts:53）八方法——本批加可选 `applyNetMocks?` / `network?`
- `makePlaywrightDriver(page)`（playwright-driver.ts:588）单参适配；`PlaywrightPageLike`（:59）——本批加可选 `route?` / `on?`
- waitStep netMock case 抛错占位（:581-584）；networkidle 转发先例（:569-579，替身缺失快速 failed 指名）
- pollUntil 轮询设施已有（driver 内，act 定位窗消费）
- 桌面 openEphemeral（uitest-browser.ts:162-196）opts 五面 storageStatePath/locale/viewport/timezone——本批加 recordHarPath；newContext 装配点 :173
- 桌面 replayCase cfg 消费点（uitest-ipc.ts:598 parse / :633-643 openEphemeral 装配 / :683 stopOnFailure / :763 datasets）——netMocks 未透传
- server defaultLaunch（uitest-executor.service.ts:132-168）chromium.launch + newContext(storageState/viewport)——recordHar 落点；`BrowserLaunchOptions` 类型待扩；runTestSteps 调用 :403-415（netMocks 未透传）
- server `ExecuteRequest`（:76 附近）批 1 已扩 varsOverride——本批加 harReplayPath
- E2E `startPageServer(handler: (url) => string)`（e2e-uitest-smoke.ts:700）返回真 http server，四调用先例 :1263/:1430/:1583/:2263

## 批内设计裁定（Task 0 已复核：8 条全成立，复核结论见 task-0-report.md；其中裁定 1 的映射键值、裁定 8 的 async response() 已回写进对应任务代码段）

> **Task 0 行号对表**（.superpowers/sdd/2026-12-08-uitest-engineering-batch2/task-0-report.md 修正项 3，review 已核证可采信）：本节及各任务锚点按报告对表——RunTestStepsOptions **:111-134**（七键）、ExecuteRequest **:87-93**（5 字段）、defaultLaunch **:139-168**、makePlaywrightDriver **:589**、netMock 占位 **:578-581**、UitestDriver 实为 **7 方法**、openEphemeral **:158-187**（opts **4 键**）、replayCase 函数 opts **3 键**（:585-587）、IPC 位置参数 **:932-973**（varsOverride 第 5 参）。

1. **abort:'notfound' 映射**：Playwright abort errorCode 枚举无 `'notfound'`（Task 0 核实）——映射为 `route.fulfill({ status: 404, body: "", contentType: "text/plain" })`（HTTP 语义贴合测试意图）；`connectionrefused`/`connectionreset` → `route.abort(同名)`；`timeout` → `route.abort("timedout")`（Playwright 实枚举值）
2. **假绿防线（run 级）**：`opts.netMocks` 非空 ∧ `driver.applyNetMocks === undefined` → runTestSteps 抛错（宿主收 run status=error）——mock 未生效会让断言假绿，拒绝执行照 visual「宿主未提供设施」error 语义（非步级 failed）
3. **wait netMock 替身降级（步级）**：`driver.network === undefined` → wait 步 failed「当前驱动不支持 netMock 等待（需网络记录面）」——照 networkidle 先例（wait 是步级语义）
4. **glob 语义**：无通配符=完整 url 精确全等；`*`=非 `/` 任意；`**`=任意含 `/`；其余正则元字符转义；匹配目标=完整 url（含 scheme/host）
5. **HAR 回放触发面**：core `harToNetMocks(harJson)` 纯函数；桌面 replayCase 加可选入参 `harReplayPath`（读文件→转临时 mocks→并入 RunTestStepsOptions.netMocks）；server `ExecuteRequest` 同位可选字段——两端同构（照 varsOverride 批 1 先例），临时注入不写回用例（spec EN8）
6. **HAR 录制落点**：桌面 `<dataRoot>/uitest/har/<caseId>/<ts>.har`（appDataHome 拼装）；server `<TIANSHU_DATA_ROOT>/uitest/har/<centralCaseId>/<ts>.har`；recordHar 由 context.close() 落盘（Playwright 语义）——close 已有收口链无需额外 flush
7. **网络缓冲挂接**：`makePlaywrightDriver` 内 `page.on` 存在则挂环形缓冲（500 条，spec EN9）——桌面/server 均经 makePlaywrightDriver 装配，宿主零改动即得记录面；`driver.network()` 返回快照副本
8. **requestfinished 配对**：缓冲条目加内部 `done` 标记，finished 事件按 url 倒序配对第一条未完成条目补 status/durationMs；requestfailed 留 status undefined——spec NetworkEntry.status? 可选语义

---

### Task 0: 契约核查（零代码改动）

**Files:**
- Create: `.superpowers/sdd/2026-12-08-uitest-engineering-batch2/task-0-report.md`（SDD workspace 内）

- [ ] **Step 1: playwright-core API 面核实**（读 node_modules playwright-core 类型定义）

1. `Page.route(pattern, handler)` handler 参数形状：`fulfill(options)` 的 `status/headers/contentType/body/encoding` 选项面；`abort(errorCode?)` 枚举实值（核实 `connectionrefused`/`connectionreset`/`timedout` 存在性）；`fallback()` 存在性
2. `BrowserContextOptions['recordHar']` 形状（`{ path, mode? }`）
3. `Page.on` 事件签名——`"request" | "requestfinished" | "requestfailed"` 三事件 handler 参数方法面（url()/method()/response()/failure()）

Expected: 裁定 1 的 abort 映射逐值确认；route/fulfill/recordHar 选项面记录进报告（Task 2/3/5/6 代码以此为据）

- [ ] **Step 2: 两端装配与路径面核实**

1. server 数据根解析 util（`TIANSHU_DATA_ROOT` env 读取点——grep server src paths/data-root）——har 目录拼装落点定案
2. 桌面 `appDataHome()`（paths.ts）与 uitest 子树先例（baselines/runs 目录拼装方式）——har 目录照抄同款
3. 桌面 replayCase IPC 通道入参类型定义处（`uitest-ipc.ts` handler 注册形状）——harReplayPath 加位的确切位置
4. 确认 replayCase 重放链唯一走 openEphemeral（openSession 不在重放路径——裁定 7 的 openSession 不接复核）

- [ ] **Step 3: E2E 服务面核实**

1. `startPageServer` handler 全形状（:700-730 左右）：返回值语义（纯 body？content-type 固定 text/html？）——netMock E2E 场景需页面内 `fetch('/api/...')` 拿 JSON，核实 handler 是否可回 JSON/自定义 content-type；不足则 Task 7 扩 handler 形状（保持既有四调用零变化）
2. 批 1 六场景的用例构造/断言模式速记（Task 7 照抄形状）

- [ ] **Step 4: 核查报告落盘**（含全部行号锚点与裁定确认/修正项），orchestrator 据此向后续任务传导

---

### Task 1: core 纯函数——globToRegExp + harToNetMocks（含 neither 补用例）

**Files:**
- Create: `packages/tianshu-core/src/uitest/netmock.ts`
- Test: `packages/tianshu-core/src/uitest/netmock.test.ts`
- Modify: `packages/tianshu-core/src/uitest/schema.test.ts`（补 neither 用例）
- Modify: `packages/tianshu-core/src/index.ts`（barrel 导出）

**Interfaces:**
- Consumes: `UitestNetMock` 类型（schema.ts:333 附近已落）
- Produces: `globToRegExp(pattern: string): RegExp`、`HAR_TO_MOCKS_BODY_MAX = 1024*1024`、`harToNetMocks(harJson: string): { mocks: UitestNetMock[]; skipped: number }`、`NetworkEntry`（若 Task 2 改放本文件则此处落，否则 Task 2 落 runner.ts）——Task 2/3/5/6 消费

- [ ] **Step 1: 写失败测试**（netmock.test.ts）

```ts
import { describe, expect, it } from "vitest";
import { globToRegExp, harToNetMocks } from "./netmock";

describe("globToRegExp（批内裁定 4）", () => {
  it("无通配符 = 完整 url 精确全等", () => {
    const re = globToRegExp("https://api.x.com/users");
    expect(re.test("https://api.x.com/users")).toBe(true);
    expect(re.test("https://api.x.com/users/1")).toBe(false);
    expect(re.test("https://api.x.com/users?a=1")).toBe(false);
  });
  it("* = 非 / 任意（单段）", () => {
    const re = globToRegExp("https://api.x.com/*/detail");
    expect(re.test("https://api.x.com/users/detail")).toBe(true);
    expect(re.test("https://api.x.com/a/b/detail")).toBe(false);
  });
  it("** = 任意含 /", () => {
    const re = globToRegExp("**/api/users");
    expect(re.test("https://h.com/api/users")).toBe(true);
    expect(re.test("https://h.com/v2/api/users")).toBe(true);
    expect(re.test("https://h.com/api/users/1")).toBe(false);
  });
  it("正则元字符转义（${...}. 等）", () => {
    const re = globToRegExp("https://x.com/p$(id).json");
    expect(re.test("https://x.com/p$(id).json")).toBe(true);
    expect(re.test("https://x.com/pX(id).json")).toBe(false);
  });
});

describe("harToNetMocks（裁定 5）", () => {
  const entry = (over: Record<string, unknown> = {}) =>
    JSON.stringify({
      log: {
        entries: [
          {
            request: { method: "GET", url: "https://api.x.com/a" },
            response: {
              status: 200,
              headers: [{ name: "content-type", value: "application/json" }],
              content: { text: '{"v":1}', size: 7 },
              ...((over as { response?: unknown }).response ?? {}),
            },
            ...over,
          },
        ],
      },
    });
  it("常规条目转精确 mock（method/status/headers/body）", () => {
    const r = harToNetMocks(entry());
    expect(r.skipped).toBe(0);
    expect(r.mocks).toHaveLength(1);
    expect(r.mocks[0]).toMatchObject({
      urlPattern: "https://api.x.com/a",
      method: "GET",
      respond: { status: 200, body: '{"v":1}' },
    });
  });
  it("base64 content 解码为 bodyBase64", () => {
    const r = harToNetMocks(
      JSON.stringify({
        log: {
          entries: [
            {
              request: { method: "GET", url: "https://api.x.com/b" },
              response: {
                status: 200,
                headers: [],
                content: {
                  text: Buffer.from("hi").toString("base64"),
                  encoding: "base64",
                },
              },
            },
          ],
        },
      }),
    );
    expect(r.mocks[0]?.respond?.bodyBase64).toBe(true);
    expect(r.mocks[0]?.respond?.body).toBe(Buffer.from("hi").toString("base64"));
  });
  it("body > 1MB 跳过计数（EN8 留标注）", () => {
    const big = "x".repeat(1024 * 1024 + 1);
    const r = harToNetMocks(
      JSON.stringify({
        log: {
          entries: [
            {
              request: { method: "GET", url: "https://api.x.com/big" },
              response: { status: 200, headers: [], content: { text: big } },
            },
            {
              request: { method: "GET", url: "https://api.x.com/ok" },
              response: { status: 200, headers: [], content: { text: "ok" } },
            },
          ],
        },
      }),
    );
    expect(r.skipped).toBe(1);
    expect(r.mocks).toHaveLength(1);
    expect(r.mocks[0]?.urlPattern).toBe("https://api.x.com/ok");
  });
  it("无响应条目（status 缺失）跳过", () => {
    const r = harToNetMocks(
      JSON.stringify({
        log: {
          entries: [
            { request: { method: "GET", url: "https://api.x.com/nr" }, response: {} },
          ],
        },
      }),
    );
    expect(r.skipped).toBe(1);
    expect(r.mocks).toHaveLength(0);
  });
  it("非法 JSON 抛可读错误", () => {
    expect(() => harToNetMocks("not-json")).toThrow();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**——`cd packages/tianshu-core && npx vitest run src/uitest/netmock.test.ts`（经根 `rtk proxy`）→ FAIL「Cannot find module './netmock'」

- [ ] **Step 3: 最小实现**（netmock.ts）

```ts
/**
 * EN7/EN8 网络桩纯函数面（批 2）：glob→RegExp 与 HAR→netMocks 转换。
 * 零依赖自实现（spec §4）；glob 语义见 globToRegExp 头注释（批内裁定 4）。
 */
import type { UitestNetMock } from "./schema";

/** body 上限（EN8：超 1MB 条目跳过） */
export const HAR_TO_MOCKS_BODY_MAX = 1024 * 1024;

export function globToRegExp(pattern: string): RegExp {
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === "*") {
      if (pattern[i + 1] === "*") {
        re += "[\\s\\S]*";
        i++;
      } else {
        re += "[^/]*";
      }
    } else {
      re += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${re}$`);
}

interface HarEntry {
  request?: { method?: string; url?: string };
  response?: {
    status?: number;
    headers?: { name?: string; value?: string }[];
    content?: { text?: string; encoding?: string };
  };
}

export function harToNetMocks(harJson: string): {
  mocks: UitestNetMock[];
  skipped: number;
} {
  let parsed: { log?: { entries?: HarEntry[] } };
  try {
    parsed = JSON.parse(harJson) as { log?: { entries?: HarEntry[] } };
  } catch {
    throw new Error("HAR 解析失败：输入不是合法 JSON");
  }
  const entries = parsed.log?.entries ?? [];
  const mocks: UitestNetMock[] = [];
  let skipped = 0;
  for (const e of entries) {
    const url = e.request?.url;
    const status = e.response?.status;
    if (url === undefined || status === undefined) {
      skipped++;
      continue;
    }
    const text = e.response?.content?.text;
    const bodyLen = text?.length ?? 0;
    if (bodyLen > HAR_TO_MOCKS_BODY_MAX) {
      skipped++;
      continue;
    }
    const headers: Record<string, string> = {};
    for (const h of e.response?.headers ?? []) {
      if (h.name !== undefined && h.value !== undefined) headers[h.name] = h.value;
    }
    const isB64 = e.response?.content?.encoding === "base64";
    mocks.push({
      urlPattern: url,
      ...(e.request?.method !== undefined && e.request.method !== ""
        ? { method: e.request.method as UitestNetMock["method"] }
        : {}),
      respond: {
        status,
        headers,
        ...(text !== undefined ? { body: text } : { body: "" }),
        ...(isB64 ? { bodyBase64: true } : {}),
      },
    });
  }
  return { mocks, skipped };
}
```

实现注意：method 值须在 netMockSchema 七值枚举内（HAR 里 method 恒大写标准方法，`as` 收窄照 storageState 先例；schema 校验在消费端兜底）；headers 里 content-type 若存在则保留在 headers（fulfill 时 headers 与 contentType 并存以 headers 为准，Task 3 消费时裁定传递形状）。

- [ ] **Step 4: 补 schema.test.ts neither 用例**（批 1 挂账：netMockSchema「双缺」拒收无测试锚）

```ts
it("netMock respond/abort 双缺拒收（批 1 挂账补锚）", () => {
  const r = netMockSchema.safeParse({ urlPattern: "https://x.com/a" });
  expect(r.success).toBe(false);
});
```

（netMockSchema 若未从 schema.ts 导出则经既有导出面引用——批 1 Task 1 已导出 `UitestCaseConfig` 同款路径；Task 1 implementer 按实况取。）

- [ ] **Step 5: barrel 导出 + 全量验证**

```bash
npm --prefix packages/tianshu-core run build
rtk proxy npm run test:packages   # 539+新增 全绿
```

- [ ] **Step 6: Commit**

```bash
/usr/bin/git add packages/tianshu-core/src/uitest/netmock.ts packages/tianshu-core/src/uitest/netmock.test.ts packages/tianshu-core/src/uitest/schema.test.ts packages/tianshu-core/src/index.ts
/usr/bin/git commit -m "feat(core): EN7/EN8 网络桩纯函数——globToRegExp 零依赖转换 + harToNetMocks（1MB 跳过留计数）+ netMock 双缺补锚"
```

---

### Task 2: core 网络记录面——NetworkEntry + 环形缓冲 + wait netMock 真执行

**Files:**
- Modify: `packages/tianshu-core/src/uitest/runner.ts`（NetworkEntry 类型 + UitestDriver 加 network?）
- Modify: `packages/tianshu-core/src/uitest/playwright-driver.ts`（PlaywrightPageLike 加 on?；attachNetworkRecording；makePlaywrightDriver 挂缓冲；waitStep netMock case 真执行）
- Test: `packages/tianshu-core/src/uitest/playwright-driver.test.ts`

**Interfaces:**
- Consumes: Task 1 `globToRegExp`；批 1 pollUntil 设施；waitStep 现有三 case 结构（:560-584）
- Produces: `NetworkEntry { ts; url; method; status?; resourceType?; durationMs? }`（spec EN9 原文）、`NETWORK_BUFFER_MAX = 500`、`UitestDriver.network?: () => NetworkEntry[]`、`PlaywrightPageLike.on?: (event: string, handler: (arg: unknown) => void) => void`——Task 3/4/7 消费

- [ ] **Step 1: runner.ts 类型与接口**（NetworkEntry 落 runner.ts 与 UitestDriver 同文件——driver 消费方）

```ts
/** EN9 网络记录条目（spec §4 原文形状）：status 缺省缺席 = 请求失败
 *  （requestfailed）；环形缓冲由 driver 装配层维护，network() 返回快照 */
export interface NetworkEntry {
  ts: number;
  url: string;
  method: string;
  status?: number;
  resourceType?: string;
  durationMs?: number;
}

export const NETWORK_BUFFER_MAX = 500;
```

UitestDriver 加：

```ts
  /** EN9 网络记录读取面：缺省 undefined = 驱动无记录面（wait netMock
   *  步 failed 指名——照 networkidle 替身先例） */
  network?: () => NetworkEntry[];
```

- [ ] **Step 2: 写失败测试**（playwright-driver.test.ts 追加——照既有结构化 mock 同位注入形状）

```ts
describe("网络记录面（EN9）", () => {
  function pageWithNetworkEvents() {
    // 事件registry：模拟真 page.on 分发
    const listeners = new Map<string, ((arg: unknown) => void)[]>();
    const entriesRef: { buf: NetworkEntry[] } = { buf: [] };
    const page = makeBaseMockPage(); // 既有 mock 工厂（test 内实况取名）
    (page as { on?: unknown }).on = (
      event: string,
      handler: (arg: unknown) => void,
    ) => {
      const list = listeners.get(event) ?? [];
      list.push(handler);
      listeners.set(event, list);
    };
    return {
      page,
      emit(event: string, arg: unknown) {
        for (const h of listeners.get(event) ?? []) h(arg);
      },
      driver: null as unknown as UitestDriver,
      entriesRef,
    };
  }

  it("page.on 挂接后 request/finished 配对补 status 与 durationMs", async () => {
    const ctx = pageWithNetworkEvents();
    ctx.driver = makePlaywrightDriver(ctx.page as never);
    const buf = ctx.driver.network!();
    ctx.emit("request", fakeRequest("https://a.com/x", "GET")); // {url(),method()}
    // finished handler 内 await response()（async 配对）——emit 后须
    // await flush microtask（如 await Promise.resolve() 两次）再断言
    ctx.emit("requestfinished", fakeFinished("https://a.com/x", 200));
    const snap = ctx.driver.network!();
    expect(snap).toHaveLength(1);
    expect(snap[0]).toMatchObject({ url: "https://a.com/x", method: "GET", status: 200 });
    expect(snap[0]!.durationMs).toBeGreaterThanOrEqual(0);
    expect(snap).not.toBe(buf); // network() 返回快照副本
  });

  it("requestfailed 条目 status 缺席（spec status? 语义）", () => {
    // emit request → requestfailed → network() 条目无 status
  });

  it("环形缓冲 500 上限（501 条时首条被挤出的）", () => {
    // emit 501 条 request → network() 长度 500 且首条为第 2 条
  });

  it("wait netMock：响应到达达 times 缺省 1 通过", async () => {
    // driver 含 network 面；wait({for:"netMock", urlPattern:"**/api/x", timeoutMs:500})
    // 先异步 emit 一条 finished → wait resolve
  });

  it("wait netMock：超时 failed 指名（timeoutMs 兜底）", async () => {
    // 无事件 → rejects /await 超时文案含 timeoutMs
  });

  it("wait netMock：driver 无 network 面 → 快速 failed 指名（裁定 3）", async () => {
    // 无 on 的替身 page → wait netMock 抛「当前驱动不支持 netMock 等待」
  });

  it("wait netMock times=2：单次到达不放行", async () => {
    // times:2 → emit 一条 → 仍在等待（用短 timeoutMs 后失败佐证或 poll 断言）
  });
});
```

（urlPattern 匹配走 Task 1 globToRegExp；测试中 urlPattern 用精确 url 即可分离关注点，glob 组合归 Task 1 已盖。）

- [ ] **Step 3: 跑测试确认失败**→ FAIL「driver.network is not a function」等

- [ ] **Step 4: 实现**（playwright-driver.ts）

1. `PlaywrightPageLike` 加 `on?: (event: string, handler: (arg: unknown) => void) => void`（真 page.on 事件面收窄——handler arg 真型各异，消费侧 as 结构断言照 storageState 先例）
2. 模块内 `attachNetworkRecording(page): NetworkEntry[]`（裁定 8）：

```ts
function attachNetworkRecording(page: PlaywrightPageLike): NetworkEntry[] {
  if (page.on === undefined) return [];
  const buf: NetworkEntry[] = [];
  const push = (e: NetworkEntry): void => {
    if (buf.length >= NETWORK_BUFFER_MAX) buf.shift();
    buf.push(e);
  };
  page.on("request", (arg) => {
    const r = arg as { url(): string; method(): string };
    push({ ts: Date.now(), url: r.url(), method: r.method() });
  });
  page.on("requestfinished", (arg) => {
    // request.response() 是 async（Task 0 实测 :22793）——handler 内
    // await 后补 status；fulfill(含 404) 走 finished 可配对，abort 走
    // requestfailed 留 status undefined（Playwright :1165-1170 语义）
    const r = arg as {
      url(): string;
      response(): Promise<{ status(): number } | null>;
    };
    void (async () => {
      const res = await r.response();
      if (res === null) return;
      for (let i = buf.length - 1; i >= 0; i--) {
        const e = buf[i]!;
        if (
          e.url === r.url() &&
          e.status === undefined &&
          e.durationMs === undefined
        ) {
          e.status = res.status();
          e.durationMs = Date.now() - e.ts;
          return;
        }
      }
    })();
  });
  page.on("requestfailed", (_arg) => {
    /* status 缺席即失败语义——条目已在 request 时入队，无需补 */
  });
  return buf;
}
```

（requestfailed handler 参数 _arg 未消费——eslint no-unused-vars 用 `_` 前缀先例；若 lint 红则整个 handler 注册保留但体内注释化或用 arg 断言 failure()。Task 2 implementer 按 lint 实况处理。）

3. `makePlaywrightDriver` 内挂缓冲并暴露：

```ts
const networkBuf = attachNetworkRecording(page);
// driver 对象内（page.on 存在=真记录面挂接成功；替身无 on → network
// 不落键 = undefined——裁定 3 的降级由 UitestDriver 可选面自然承载）：
...(page.on !== undefined ? { network: (): NetworkEntry[] => [...networkBuf] } : {}),
```

4. waitStep netMock case 真执行——waitStep 签名加第三可选参 `network?: () => NetworkEntry[]`，makePlaywrightDriver 传 networkBuf 存在时的读取闭包：

```ts
case "netMock": {
  if (network === undefined) {
    throw new Error("当前驱动不支持 netMock 等待（需网络记录面）");
  }
  const need = step.times ?? 1;
  const re = globToRegExp(step.urlPattern);
  const met = await pollUntil(timeoutMs, async () => {
    const arrived = network().filter(
      (e) => e.status !== undefined && re.test(e.url),
    ).length;
    return arrived >= need;
  });
  if (!met) {
    throw new Error(`等待网络响应超时（${timeoutMs}ms，pattern=${step.urlPattern}，需命中 ${need} 次）`);
  }
  return;
}
```

- [ ] **Step 5: 全量验证**——`npm --prefix packages/tianshu-core run build` + `rtk proxy npm run test:packages` 全绿（批 1 的 539 + Task 1 新增 + 本任务新增）

- [ ] **Step 6: Commit**

```bash
/usr/bin/git add packages/tianshu-core/src/uitest/runner.ts packages/tianshu-core/src/uitest/playwright-driver.ts packages/tianshu-core/src/uitest/playwright-driver.test.ts
/usr/bin/git commit -m "feat(core): EN9 网络记录面——page.on 环形缓冲 500 + network() 快照 + wait netMock 轮询真执行（替身降级指名）"
```

---

### Task 3: core netMock 应用面——applyNetMocks + route 注册

**Files:**
- Modify: `packages/tianshu-core/src/uitest/runner.ts`（UitestDriver 加 applyNetMocks?）
- Modify: `packages/tianshu-core/src/uitest/playwright-driver.ts`（PlaywrightPageLike 加 route?；makePlaywrightDriver applyNetMocks 真身）
- Test: `packages/tianshu-core/src/uitest/playwright-driver.test.ts`

**Interfaces:**
- Consumes: Task 1 globToRegExp；`UitestNetMock`（schema）
- Produces: `UitestDriver.applyNetMocks?(mocks: UitestNetMock[]): Promise<void>`、`PlaywrightPageLike.route?` 与 `RouteLike` 面——Task 4/5/6 消费

- [ ] **Step 1: runner.ts UitestDriver 加可选方法**（注释写明假绿防线由 runner 入口把关——Task 4）

- [ ] **Step 2: 写失败测试**（替身 route registry——记录注册的 pattern 与 handler，可回放模拟请求）

```ts
describe("applyNetMocks（EN7）", () => {
  function pageWithRoute() {
    const routes: { re: RegExp; handler: (r: RouteLikeStub) => Promise<void> }[] = [];
    const page = makeBaseMockPage();
    (page as { route?: unknown }).route = async (
      pattern: RegExp | string,
      handler: (r: RouteLikeStub) => Promise<void>,
    ) => {
      routes.push({ re: pattern as RegExp, handler });
    };
    return { page, routes };
  }
  // RouteLikeStub：{ request(): {method(): string; url(): string}; fulfill(opts): Promise<void>; abort(code?): Promise<void>; fallback(): Promise<void> }
  // 测试侧记录 fulfill/abort 调用形状

  it("respond：注册 route 且 fulfill 带 status/body", async () => {
    // applyNetMocks([{urlPattern:"**/api/x", respond:{status:200, body:"hi"}}])
    // → routes 长度 1；handler 回放 GET 请求 → fulfill({status:200, body:"hi"})
  });
  it("method 不匹配 fallback 放行", async () => {});
  it("times 命中 N 次后失效（超次 fallback）", async () => {});
  it("delayMs 延迟后 fulfill（耗时断言 ≥delayMs）", async () => {});
  it("abort 四值映射（裁定 1）：connectionrefused/connectionreset→abort 同名；timeout→abort('timedout')；notfound→fulfill 404", async () => {});
  it("bodyBase64=true → fulfill body 为 Buffer 且内容等于解码值（fulfill 无 encoding 键——Task 0 修正）", async () => {});
  it("headers 透传 fulfill", async () => {});
  it("page 无 route 面 → applyNetMocks 抛错指名（真身缺能力）", async () => {});
});
```

- [ ] **Step 3: 跑测试确认失败**

- [ ] **Step 4: 实现**——PlaywrightPageLike 加：

```ts
route?: (
  pattern: RegExp | string,
  handler: (route: UitestRouteLike) => Promise<void>,
) => Promise<void>;
```

`UitestRouteLike`（core 定义，真 page route handler 参数结构子集；**Task 0 实测：playwright-core 1.65.1 的 fulfill 选项无 `encoding` 键，响应体仅 `body: string | Buffer` 一条通道——bodyBase64 在消费端解码为 Buffer 直传**）：

```ts
export interface UitestRouteLike {
  request(): { method(): string; url(): string };
  fulfill(options: {
    status?: number;
    headers?: Record<string, string>;
    contentType?: string;
    body?: string | Buffer;
  }): Promise<void>;
  abort(errorCode?: string): Promise<void>;
  fallback(): Promise<void>;
}
```

makePlaywrightDriver 真身（Task 0 核实的 fulfill/abort 选项面为准）：

```ts
applyNetMocks: async (mocks) => {
  if (page.route === undefined) {
    throw new Error("当前驱动不支持网络桩（需真实 Playwright 页面）");
  }
  for (const m of mocks) {
    const re = globToRegExp(m.urlPattern);
    let hits = 0;
    await page.route(re, async (route) => {
      const req = route.request();
      if (m.method !== undefined && req.method() !== m.method) {
        await route.fallback();
        return;
      }
      if (m.times !== undefined && hits >= m.times) {
        await route.fallback();
        return;
      }
      hits++;
      if (m.abort !== undefined) {
        if (m.abort === "notfound") {
          await route.fulfill({ status: 404, body: "", contentType: "text/plain" });
        } else {
          // connectionrefused/connectionreset 同名直映；timeout→timedout
          const code =
            m.abort === "timeout" ? "timedout" : m.abort;
          await route.abort(code);
        }
        return;
      }
      const respond = m.respond!;
      if (respond.delayMs !== undefined && respond.delayMs > 0) {
        await new Promise((r) => setTimeout(r, respond.delayMs));
      }
      await route.fulfill({
        status: respond.status,
        ...(respond.headers !== undefined ? { headers: respond.headers } : {}),
        ...(respond.body !== undefined
          ? {
              // fulfill 无 encoding 键（Task 0 实测 1.65.1）——base64 在此
              // 解码为 Buffer 直传；string 原样
              body: respond.bodyBase64
                ? Buffer.from(respond.body, "base64")
                : respond.body,
            }
          : {}),
      });
    });
  }
},
```

- [ ] **Step 5: 全量验证**（build + test:packages 全绿）

- [ ] **Step 6: Commit**

```bash
/usr/bin/git add packages/tianshu-core/src/uitest/runner.ts packages/tianshu-core/src/uitest/playwright-driver.ts packages/tianshu-core/src/uitest/playwright-driver.test.ts
/usr/bin/git commit -m "feat(core): EN7 netMocks 应用面——route 注册/method 过滤/times 失效/delayMs/abort 四值映射/respond fulfill"
```

---

### Task 4: runner netMocks 位 + 假绿防线

**Files:**
- Modify: `packages/tianshu-core/src/uitest/runner.ts`（RunTestStepsOptions 加 netMocks；入口消费）
- Test: `packages/tianshu-core/src/uitest/runner.test.ts`

**Interfaces:**
- Consumes: Task 3 `applyNetMocks?`
- Produces: `RunTestStepsOptions.netMocks?: UitestNetMock[]`——Task 5/6/7 消费

- [ ] **Step 1: 写失败测试**（runner.test.ts 追加——照批 1 vars 用例的 runTestSteps 直调形状）

```ts
it("netMocks 非空 + driver 有 applyNetMocks：入口调用且注册生效（mock respond 被驱动收到）", async () => {
  // fakeDriver 带 applyNetMocks spy + goto/expect 替身 → runTestSteps(driver, steps, {netMocks:[...]})
  // 断言 spy 收到同一数组引用；run passed
});
it("netMocks 非空 + driver 无 applyNetMocks → rejects 指名（裁定 2 假绿防线）", async () => {
  // 无 applyNetMocks 的 fakeDriver → await expect(runTestSteps(...)).rejects.toThrow(/网络桩/)
});
it("netMocks 缺省/空数组 → 行为零变化（不调 applyNetMocks、run passed）", async () => {
  // applyNetMocks spy 断言未调用；老用例路径回归
});
```

- [ ] **Step 2: 确认失败 → Step 3: 实现**

RunTestStepsOptions 加（照 vars/stopOnFailure 注释风格）：

```ts
  /**
   * EN7 用例级网络桩规则（宿主自 configJson.netMocks 解出；可并 HAR
   * 回放临时条目——EN8）。入口统一注册：规则存在但驱动无应用面时
   * run error（mock 未生效=断言假绿，拒绝执行——visual 设施缺位同款
   * error 语义；非步级 failed 不进 heal 链）
   */
  netMocks?: UitestNetMock[];
```

runTestSteps 入口（driver 消费前置，vars 池创建之前）：

```ts
  if (opts.netMocks !== undefined && opts.netMocks.length > 0) {
    if (driver.applyNetMocks === undefined) {
      throw new Error(
        "宿主未提供网络桩设施（netMocks 规则未生效将致断言假绿，拒绝执行）",
      );
    }
    await driver.applyNetMocks(opts.netMocks);
  }
```

（抛错形态=宿主 catch 转 run error——server :369 中断收口链与桌面 replayCase 既有 try 面均已有 catch；Task 4 单测 rejects 断言即宿主视角。）

- [ ] **Step 4: 全量验证**（build + test:packages 全绿）

- [ ] **Step 5: Commit**

```bash
/usr/bin/git add packages/tianshu-core/src/uitest/runner.ts packages/tianshu-core/src/uitest/runner.test.ts
/usr/bin/git commit -m "feat(core): RunTestStepsOptions.netMocks 入口消费——驱动无应用面 run error 防假绿"
```

---

### Task 5: 桌面接线——replayCase netMocks/harReplay/harReplayPath + openEphemeral recordHar

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-browser.ts`（openEphemeral opts 加 recordHarPath）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（replayCase cfg 消费 + 入参 harReplayPath）
- Test: `apps/tianshu-desktop/tests/uitest/`（宿主层既有轨道——uitest-tools.test.ts / uitest-ipc 相关测试文件，Task 0 定确切文件）

**Interfaces:**
- Consumes: Task 1 harToNetMocks / Task 4 netMocks 位；批 1 openEphemeral opts 4 键先例（:158-187）
- Produces: paths.ts 新增 `uitestHarDir()` 具名函数；openEphemeral `recordHarPath?: string`；replayCase 入参 `harReplayPath?: string`——Task 7 E2E 消费

**Task 0 锚点修正（implementer 照此，勿按 plan 原行号）**：replayCase 函数签名 opts 3 键（triggerType/observe/varsOverride :585-587，**harReplayPath 加 :587 后**）；IPC 通道 `handleUser("uitest:runCase")` :932-973 是**位置参数风格**（varsOverride 第 5 参 :939、严格校验 :951-967、转发 :968-971）——**harReplayPath 加第 6 位置参数 + `typeof !== "string"` 拒收校验**（非必传，undefined 放行）；openEphemeral newContext 装配 :173-178；close 链吞错（closeRecord :249-253 allSettled + :731 二次 catch）。

- [ ] **Step 1: paths.ts 新增 uitestHarDir() 具名函数**（照 uitestRunsDir :95-97 同款；唯一出口纪律 :39-42——勿散拼，uitest.repo.ts:773 是历史反例勿循）

```ts
/** uitest HAR 录制目录（工程版批 2 EN8）：uitest/har/<caseId>/<ts>.har */
export function uitestHarDir(): string {
  return path.join(uitestDir(), "har");
}
```

- [ ] **Step 2: openEphemeral 扩 recordHarPath**（uitest-browser.ts——头注释追记工程版批 2 EN8）

opts 加 `recordHarPath?: string`；newContext 装配（:173-178）加：

```ts
      ...(o.recordHarPath !== undefined
        ? { recordHar: { path: o.recordHarPath } }
        : {}),
```

（Playwright 语义：context close 时写 HAR 文件——closeRecord 既有收口链已覆盖；写盘目录须存在，replayCase 侧 mkdirp。）

- [ ] **Step 2: replayCase 接线**（uitest-ipc.ts——批 1 cfg 消费点 :598-763 同区）

1. 入参类型加可选 `harReplayPath?: string`：导出函数 opts :587 后加键（照 varsOverride 先例）+ IPC 通道第 6 位置参数与 typeof 校验（见上方 Task 0 锚点修正）
2. openEphemeral 装配（:636-643）加 recordHarPath：

```ts
        // EN8 HAR 录制：configJson.harReplay 开 → uitestHarDir()/<caseId>/<ts>.har
        //（context close 落盘；目录写前 mkdirp）
        ...(cfg?.harReplay ? { recordHarPath: harPath } : {}),
```

harPath 计算（openEphemeral 调用前）：

```ts
      const harPath = cfg?.harReplay
        ? path.join(uitestHarDir(), String(row.id), `${Date.now()}.har`)
        : undefined;
      if (harPath !== undefined) {
        await fs.mkdir(path.dirname(harPath), { recursive: true });
      }
```

3. runTestSteps opts（:675-685 stopOnFailure 同区）加 netMocks 合并：

```ts
          // EN7/EN8：用例级桩规则 + HAR 回放临时条目（不写回用例——
          // harReplayPath 读文件转 mocks 并入，批内裁定 5）
          ...((cfg?.netMocks !== undefined && cfg.netMocks.length > 0) ||
          harMocks.length > 0
            ? { netMocks: [...(cfg?.netMocks ?? []), ...harMocks] }
            : {}),
```

harMocks 计算（parseCaseConfig 之后）：

```ts
      // EN8 HAR 回放：可选入参 harReplayPath → harToNetMocks 临时注入
      let harMocks: UitestNetMock[] = [];
      if (harReplayPath !== undefined) {
        const harJson = await fs.readFile(harReplayPath, "utf8");
        const converted = harToNetMocks(harJson);
        // skipped>0 留痕（不静默）——落 run 前日志，照批 1 既有 logger 面
        harMocks = converted.mocks;
      }
```

4. **HAR 落盘可观测（Task 0 CONCERN ① 裁定：补 warn）**——close 链全程吞错（allSettled+二次 catch），录制失败静默会误导批 3 推导；ephemeral.close() 的 finally 之后（或紧随其后同步位置）对 harPath 做存在性检查：

```ts
      // EN8 落盘可观测：close 链吞错（closeRecord allSettled），HAR 未落
      // 盘（磁盘满等）静默会误导后续 AI 推导——此处仅告警不改动 run 结论
      if (harPath !== undefined && !(await fs.access(harPath).then(() => true, () => false))) {
        logger.warn(`HAR 录制文件未落盘（录制可能失败）: ${harPath}`);
      }
```

（harPath 声明须在 try 外以 `let` 提升作用域供 finally 可见；logger 取该文件既有日志面。）

- [ ] **Step 3: 写测试锚**（宿主层——照批 1 Task 11 replayCase 单测形状；Task 0 定确切测试文件与既有 mock 形状）

```ts
it("cfg.netMocks 透传 runTestSteps opts（openEphemeral/runTestSteps 替身 spy）", async () => {});
it("cfg.harReplay → openEphemeral 收 recordHarPath 且目录创建", async () => {});
it("harReplayPath → harToNetMocks 并入 netMocks 且不写回用例 configJson", async () => {});
it("无 config/无 harReplayPath → 逐行为零变化（openEphemeral 无 recordHar 键、opts 无 netMocks 键）", async () => {});
```

- [ ] **Step 4: 全量验证**

```bash
npm --prefix packages/tianshu-core run build
npm run typecheck -w apps/tianshu-desktop
rtk proxy npx vitest run tests/uitest   # 目录级（worktree .native-node 注意 ABI——node 22 PATH）
# 全量桌面兜底：rtk proxy npx vitest run（node 22）
```

- [ ] **Step 5: Commit**

```bash
/usr/bin/git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-browser.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts apps/tianshu-desktop/tests/uitest/
/usr/bin/git commit -m "feat(uitest): 桌面 EN7/EN8 接线——replayCase netMocks/HAR 录制/回放临时注入 + openEphemeral recordHarPath"
```

---

### Task 6: server 同构——executor netMocks/harReplay 消费 + recordHar 装配

**Files:**
- Modify: `apps/tianshu-server/src/modules/team/uitest-executor.service.ts`
- Modify: `apps/tianshu-server/src/modules/team/dto/`（ExecuteRequest 所在 DTO 文件——Task 0 定路径）
- Test: `apps/tianshu-server/test/team/uitest-executor.service.spec.ts`

**Interfaces:**
- Consumes: Task 1 harToNetMocks / Task 4 netMocks 位；批 1 varsOverride 透传先例（:409-414）
- Produces: `ExecuteRequest.harReplayPath?: string`——中心调度/直调通道对称桌面

**Task 0 锚点修正**：`ExecuteRequest` 实际 :87-93（5 字段，centralCaseId :88、varsOverride :92——**harReplayPath 加 :92 后**）；`BrowserLaunchOptions` 类型在 **uitest-browser-supply.ts:30-34**（现 executablePath/channel/storageState 三键）；defaultLaunch :139-168（**recordHar 装配位 = :149-160 的 newContext 选项对象**）；数据根 = 构造器注入 `this.dataRoot`（:250，**勿新增解析点**）；har 目录照 runs 先例 `path.join(this.dataRoot,'uitest','har',centralCaseId,…)`（基线先例 :185-192、runs 先例 :705-706）。

- [ ] **Step 1: defaultLaunch 扩 recordHarPath**（uitest-browser-supply.ts BrowserLaunchOptions 类型 + executor.service.ts defaultLaunch :139-168）

`BrowserLaunchOptions` 类型加 `recordHarPath?: string`；defaultLaunch 的 newContext 装配加：

```ts
    ...(opts.recordHarPath !== undefined
      ? { recordHar: { path: opts.recordHarPath } }
      : {}),
```

- [ ] **Step 2: runOnceLocked 消费**（cfg 解析点与 runTestSteps 调用 :397-415 同区）

1. cfg.netMocks + req.harReplayPath → netMocks 合并（照桌面 Task 5 同构——合并形状逐字对齐：`[...(cfg?.netMocks ?? []), ...harMocks]`，非空才落键）
2. cfg.harReplay → launch opts recordHarPath：路径 `path.join(this.dataRoot, "uitest", "har", req.centralCaseId, `${Date.now()}.har`)`（mkdir recursive 写前创建——runs 先例 :705-706 同款）
3. harReplayPath → harToNetMocks（skipped 留 server logger warn——server 日志面照该文件既有 logger 用法）

- [ ] **Step 3: 写 jest 锚**（launch seam 替身链照批 1 既有 spec 形状——launch 收 opts 断言 recordHarPath；driver 替身带 applyNetMocks spy）

```ts
it("cfg.netMocks 透传 runTestSteps（applyNetMocks spy 收到合并数组）", async () => {});
it("cfg.harReplay → launch 收 recordHarPath（har 目录形如 uitest/har/<id>/<ts>.har）", async () => {});
it("req.harReplayPath → HAR 转临时 mocks 并入（launch seam 读临时文件夹具）", async () => {});
it("netMocks 非空 + 替身无 applyNetMocks → run error 指名（假绿防线 server 侧同构）", async () => {});
it("无 config → launch 无 recordHar 键、opts 无 netMocks 键（零变化）", async () => {});
```

- [ ] **Step 4: 全量验证**

```bash
npm --prefix packages/tianshu-core run build
cd apps/tianshu-server && rtk proxy npx jest test/team   # 245+新增 全绿
rtk proxy npm run lint   # server 两段 lint 各 0 problem（rtk proxy 取真码）
```

- [ ] **Step 5: Commit**

```bash
/usr/bin/git add apps/tianshu-server/src/modules/team/
/usr/bin/git commit -m "feat(uitest): server EN7/EN8 同构——executor netMocks/HAR 录制/回放临时注入 + recordHar 装配"
```

---

### Task 7: E2E 真浏览器冒烟扩展 + 全量收口

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`

**Interfaces:**
- Consumes: Task 1-6 全链（core dist 重建 + 桌面 typecheck 绿为前提）
- Produces: 冒烟批新增三场景全绿 + 既有 15 场景零回归

- [ ] **Step 1: 三场景用例**（照批 1 六场景构造形状：全链走 createCase+configJson+replayCase、直核走 newContext+makePlaywrightDriver+runTestSteps；**startPageServer 零扩展定案**（Task 0 §3.1：mock 请求不达 server、穿透场景 Response.json() 不校验 content-type）——若评审要求严格 JSON 头才做 `string | {body, contentType?}` 联合最小扩展（review 实测：四调用 string 返回仍类型相容零改动，扩展成本低于报告原估））

1. **netMocks respond 拦截命中**：本地页 script `fetch('/api/data')` 渲染响应 → 用例带 netMocks `[{urlPattern: "**/api/data", respond: {status: 200, body: '{"v":"mocked"}', headers: {"content-type": "application/json"}}}]` → 断言页面展示 `mocked`（拦截生效）；对照组（无 mock）展示真实服务响应——同 server 两连跑
2. **wait netMock + times**：页面 setTimeout 800ms 后 fetch → wait `{for: "netMock", urlPattern: "**/api/slow", timeoutMs: 5000}` 通过；反例 timeoutMs:200 → wait 步 failed（run failed 收口断言）
3. **HAR 录制落盘**：cfg `harReplay: true` → run 后 `<dataRoot>/uitest/har/<caseId>/` 下 .har 文件存在且 JSON 解析 entries ≥ 1（页面至少一次导航请求）；再以该文件走 replayCase `harReplayPath` → run passed（回放链真贯通）

- [ ] **Step 2: 全量验证**

```bash
npm --prefix packages/tianshu-core run build
rtk proxy npm run test:packages
npm run typecheck -w apps/tianshu-desktop
PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH" npm run test:e2e:uitest
```

Expected: 全绿（E2E 真浏览器轨道 node 22；以原生命令复核退出码）

- [ ] **Step 3: Commit**

```bash
/usr/bin/git add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
/usr/bin/git commit -m "test(uitest): 批2 E2E 冒烟三场景——netMocks 拦截命中/wait netMock 双向/HAR 录制回放贯通"
```

---

## Self-Review 记录

- **Spec 覆盖**：EN7（Task 1/3/4/5/6/7）、EN8（Task 1/5/6/7）、EN9（Task 2/7）全数有任务；批 1 挂账（netMock neither 用例）Task 1 顺带；EN10-EN16 归批 3-6 不越界；批 3 硬依赖 save_case 参数面不在本批（memory 挂账在案）
- **类型一致性**：`globToRegExp`/`harToNetMocks`/`NetworkEntry`/`UitestRouteLike` 各任务产出与消费签名一致；`RunTestStepsOptions.netMocks` Task 4 定义、Task 5/6 消费同名同形（合并形状逐字对齐裁定）；`PlaywrightPageLike.route?/on?` Task 2/3 各自扩展互不重叠
- **已知边界留痕**：netMocks urlPattern 不做 vars 插值（Global Constraints 明示）；openSession 不接网络面（消费面仅重放链）；requestfailed 条目无 failure 详情字段（NetworkEntry spec 形状未含——批 5 trace 需要时再扩）；HAR 回放 skipped 仅日志留痕不进 UI（批 3 推导通道的人审面再消费）
