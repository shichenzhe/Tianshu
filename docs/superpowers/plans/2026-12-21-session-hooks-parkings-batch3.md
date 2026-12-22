# 会话记录 / Hook 战线挂账清偿批 3 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 清偿三项挂账：`npm run test:e2e:uitest` 回到 Node 26 可跑并真跑一遍（运行时闭包内五处参数属性改显式字段 + 仓内守卫测试）；`member-guard.spec.ts` 的十处固定等待换成按库态轮询（终验满负载抖动）；新任务页首条消息被 UserPromptSubmit hook 拦截时把草稿回填到会话输入框（spec §11 验收「草稿回填」在这个入口补齐）。

**Architecture:** 三个任务互不相交。Task 1 只做「把不可擦除语法从冒烟脚本的运行时闭包里清出去」并把约束钉成常规单测——五处构造参数属性改显式字段 + 构造函数赋值（行为零变化），冒烟脚本自重启只带 `--experimental-strip-types`。Task 2 只动服务端测试：`support/wait-for.ts` 增一个异步断言轮询助手，套件里「睡 100ms 再数库行」换成「轮询到库态为止」，断言对象与期望值逐处不变。Task 3 是一条跨页的草稿回填通道：新任务页派发时若本地主机的 `chat:send` 以 `HOOK_PROMPT_BLOCKED` 拒绝，把原文按会话 id 登记进一个小 zustand store，该会话的 `ChatInput` 挂载或运行期订阅到即消费。不新增依赖、不新增 IPC 通道、不新增记录 schema 字段、不新增文案 key。

**Tech Stack:** TypeScript（Node 内建 only）、Vitest（packages 与桌面）、Jest（服务端）、zustand（渲染层既有）、TypeScript 编译器 API（守卫测试；`typescript` 是根 devDependency，仓内先例 `tests/uitest/spec-export.test.ts`）。

**Spec:** `docs/superpowers/specs/2026-12-19-session-transcript-hooks-design.md`（§5.10 界面面「提示被拦」、§5.12 已知近似、§11 验收）；挂账出处 `docs/architecture/complexity-budget.md` 的 P3-170 (12)、P3-171 (9)(17)、P3-172 (16) c。

## Global Constraints

- 不新增依赖；core 子路径模块只用 Node 内建，源码内 import 一律相对路径，禁用 `enum` 与构造参数属性（Task 1 正是把 `@tianshu/core` 里唯一落在 E2E 运行时闭包内的构造参数属性清掉）。
- 不新增记录 schema 字段、不升 schema 版本、不新增 IPC 通道、不新增文案 key（拦截提示沿用既有 `chat:errors.HOOK_PROMPT_BLOCKED`）。
- 不弱化既有断言：Task 2 逐处保留原 `expect` 的断言对象与期望值，只把「等」的方式从固定 sleep 换成轮询；Task 1 的五处改动是行为零变化的重写，既有单测不改。
- `e2e-uitest-smoke.ts` 的运行时闭包内不得引入不可擦除语法（参数属性 / `enum` / 带运行时代码的 `namespace` / `import x = require()`）——`tests/ai/uitest/e2e-uitest-graph.test.ts` 守卫。
- `option-store.ts` 在 uitest E2E 冒烟的 plain-node 模块图内——不得给它加任何值导入。
- 用户可见文案走 `t()`，zh-CN 与 en-US 同批补；禁止硬编码主题色。
- 验证看真实退出码：命令经 `rtk proxy`、输出重定向到 `/tmp/tr-parkings/p3/` 下的日志文件、单独 `echo "exit=$?"`；禁用 `cmd | tail` 判成败。
- worktree 软链态禁 `npx` / `npm exec` / `npm install`（工具一律 `node <path>/.bin/<tool>`）；git 一律 `/usr/bin/git`；不用裸 `git stash`；不推送。
- 提交只 `git add` 本任务列出的文件；一次性探针文件用完即删、不得进提交。

---

### Task 1: E2E 冒烟回到 Node 26 可跑——守卫测试 + 五处参数属性 + 自重启旗标

**Files:**
- Create: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-graph.test.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/automation/automation.repo.ts`（构造函数，约 270–273 行）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/recorder/recorder-host.ts`（构造函数，约 310 行）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-browser.ts`（`UitestHost` 构造函数，约 62–78 行）
- Modify: `apps/tianshu-desktop/electron/domains/console/connections.ts`（`StaleRelayCredentialTransport` 构造函数，约 409–413 行）
- Modify: `packages/tianshu-core/src/uitest/interpolate.ts`（`UitestVarError`，14–20 行）
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（头注释 292–300、319–320 行；自重启段 411–425 行；注释 733、749 行）
- Modify（仅当漂移巡检告警时）: `packages/tianshu-core/scripts/drift-manifest.json`（`automation-repository` 条目的 `baselineLines`）

**Interfaces:**
- Produces（约束，不是新接口）：冒烟脚本运行时闭包零不可擦除语法；`UitestVarError.variable` 仍是公开只读实例属性（类型 `string`），消费方零改动。

#### 背景（为什么是这五处）

`npm run test:e2e:uitest` 用 node 原生 type stripping 直跑桌面源码与 core 源码拷贝件。node 的 strip-types 不支持构造参数属性，脚本此前靠 `--experimental-transform-types` 兜住——该 flag 在 Node 26 已移除（`node: bad option`），而 CI 与本机缺省都是 Node 26，脚本因此只能在 Node 22–25 上跑（台账 P3-170 (12)）。2026-12-21 实测：把运行时闭包圈出来（桌面闭包 83 个文件 ∪ core 拷贝件闭包 33 个文件），在 `erasableSyntaxOnly` 下恰好只有五处 TS1294，全部是构造参数属性。服务端 twin `apps/tianshu-server/src/modules/automation/automation.repository.ts` 的构造函数是 Nest DI 参数属性，必须保留、不动。

#### Step 1: 写守卫测试

新建 `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-graph.test.ts`，全文如下：

```ts
/**
 * uitest E2E 冒烟的运行时模块图守卫（挂账清偿批 3，2026-12-21；台账
 * P3-170 (12)、P3-171 (9)）。`npm run test:e2e:uitest` 以 node 原生
 * type stripping（strip-types）直跑桌面 electron 域源码与 @tianshu/core
 * 源码拷贝件，三条约束此前只靠一次性脚本与真跑把守，这里钉进常规单测集：
 * 1. 闭包不含 WATCH 清单（node-only / LLM / Electron 依赖重的桌面文件——
 *    被引到即 plain-node 加载必炸；TR / HK 两批的接线点集中于此）；
 * 2. 运行时闭包里的 `@tianshu/core/<子路径>` 导入都已登记冒烟脚本的
 *    `coreSubpaths`（未登记 → node 按 bare 包名解析不到 .ts）；
 * 3. 运行时加载的源码零不可擦除语法（参数属性 / enum 等，TS1294）——
 *    strip-types 遇之即拒载；`--experimental-transform-types` 在 Node 26
 *    已移除，没有第二条路。范围 = 桌面闭包（stub 掉的不展开、被改写拷贝
 *    的源文件照常展开）∪ `copyCoreFile` 拷贝的 core 源文件及其相对导入闭包。
 * 导入说明符用正则抽取：`import { type X }` 这类全类型具名导入按运行时
 * 导入多算——守卫宁严勿漏。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const DESKTOP_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);
const MIRROR_ROOT = path.resolve(DESKTOP_ROOT, "..", "..");
const CORE_SRC = path.resolve(MIRROR_ROOT, "packages", "tianshu-core", "src");
const ENTRY = "tests/ai/uitest/e2e-uitest-smoke.ts";

/** 不得进入冒烟运行时闭包的桌面文件（相对 apps/tianshu-desktop）——
 *  node-only / LLM / Electron 依赖重，被引到即 plain-node 加载必炸；
 *  TR/HK 两批的接线点集中于此，加接线时须绕开或 stub */
const WATCH = [
  "electron/domains/ai/agent/tool-gate.ts",
  "electron/domains/ai/agent/tool-hooks.ts",
  "electron/domains/ai/agent/abort-race.ts",
  "electron/domains/ai/hooks/hook-service.ts",
  "electron/domains/ai/hooks/hook-ipc.ts",
  "electron/domains/ai/agent/member-loop.ts",
  "electron/domains/ai/chat/chat-toolset.ts",
  "electron/domains/ai/chat/chat-context-assembly.ts",
  "electron/domains/ai/chat/session.repo.ts",
  "electron/domains/ai/chat/assistant-text.ts",
  "electron/domains/ai/hooks/hook-config-loader.ts",
];

/** 冒烟脚本 redirects 表里的「拷贝件」条目：hooksDir 内文件名 → 被改写
 *  拷贝的桌面源文件（相对 apps/tianshu-desktop）。拷贝件的原文随闭包一并
 *  过 TS1294——新增此类条目须在此登记，否则守卫红 */
const COPIED_DESKTOP: Record<string, string> = {
  "registry-copy.ts": "electron/infrastructure/migrations/registry.ts",
};

/** 守卫范围的锚点：2026-12-21 清掉参数属性的五个文件（当时挡住 Node 26
 *  strip-types 直跑的全部所在）——闭包遍历一旦失效，先在这五个上红 */
const PINNED = [
  "apps/tianshu-desktop/electron/domains/ai/automation/automation.repo.ts",
  "apps/tianshu-desktop/electron/domains/ai/uitest/recorder/recorder-host.ts",
  "apps/tianshu-desktop/electron/domains/ai/uitest/uitest-browser.ts",
  "apps/tianshu-desktop/electron/domains/console/connections.ts",
  "packages/tianshu-core/src/uitest/interpolate.ts",
];

/** TS1294：This syntax is not allowed when 'erasableSyntaxOnly' is enabled */
const ERASABLE_ONLY_DIAGNOSTIC = 1294;
const STRIP_FLAG_LINE =
  '["--experimental-strip-types", ...process.argv.slice(1)]';

const STATIC_IMPORT =
  /(?:^|[;\s])import\s+(type\s+)?[^;]*?\s+from\s+["']([^"']+)["']/gm;
const STATIC_EXPORT =
  /(?:^|[;\s])export\s+(type\s+)?(\{[^}]*\}|\*(?:\s+as\s+\w+)?|\w+)\s+from\s+["']([^"']+)["']/gm;
const DYNAMIC_IMPORT = /import\(\s*["']([^"']+)["']\s*\)/gm;
const SIDE_EFFECT_IMPORT = /(?:^|[;\s])import\s+["']([^"']+)["']/gm;

interface ImportSpec {
  typeOnly: boolean;
  spec: string;
}

interface WalkResult {
  /** 闭包内文件的绝对路径（入口在内） */
  files: string[];
  /** 闭包里出现的 `@tianshu/core/<子路径>` 运行时导入 → 导入方（相对仓根） */
  subpaths: Map<string, string[]>;
}

const repoRel = (file: string): string => path.relative(MIRROR_ROOT, file);
const desktopRel = (file: string): string =>
  path.relative(DESKTOP_ROOT, file);

function specsOf(text: string): ImportSpec[] {
  const out: ImportSpec[] = [];
  for (const m of text.matchAll(STATIC_IMPORT)) {
    out.push({ typeOnly: m[1] === "type ", spec: m[2] });
  }
  for (const m of text.matchAll(STATIC_EXPORT)) {
    out.push({ typeOnly: m[1] === "type ", spec: m[3] });
  }
  for (const m of text.matchAll(DYNAMIC_IMPORT)) {
    out.push({ typeOnly: false, spec: m[1] });
  }
  for (const m of text.matchAll(SIDE_EFFECT_IMPORT)) {
    out.push({ typeOnly: false, spec: m[1] });
  }
  return out;
}

/** 相对说明符 → 文件（无扩展名 / .ts / .tsx / 目录 index 四候选） */
function resolveRelative(fromFile: string, spec: string): string | null {
  const base = path.resolve(path.dirname(fromFile), spec);
  const hit = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
  ].find(
    (candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile(),
  );
  return hit ?? null;
}

/** 从 entry 出发沿相对导入广度优先遍历；isBlocked 命中的文件不进闭包
 *  （冒烟脚本把它们重定向到内联 stub，运行时不加载原文） */
function walk(
  entry: string,
  isBlocked: (file: string) => boolean,
): WalkResult {
  const seen = new Set<string>();
  const queue: string[] = [entry];
  const subpaths = new Map<string, string[]>();
  while (queue.length > 0) {
    const file = queue.shift();
    if (file === undefined || seen.has(file)) {
      continue;
    }
    seen.add(file);
    for (const { typeOnly, spec } of specsOf(fs.readFileSync(file, "utf8"))) {
      if (typeOnly) {
        continue;
      }
      if (!spec.startsWith(".")) {
        if (spec.startsWith("@tianshu/core/")) {
          subpaths.set(spec, [
            ...(subpaths.get(spec) ?? []),
            repoRel(file),
          ]);
        }
        continue;
      }
      const hit = resolveRelative(file, spec);
      if (!hit || seen.has(hit) || isBlocked(hit)) {
        continue;
      }
      queue.push(hit);
    }
  }
  return { files: [...seen], subpaths };
}

/** erasableSyntaxOnly 下的 TS1294 逐文件清点。noResolve：只查给出的根
 *  文件、不沿 import 展开——闭包由 walk 给定，别把 stub 掉的模块的类型图
 *  拉进来（那些文件里的参数属性与运行时无关） */
function nonErasable(files: string[]): string[] {
  const program = ts.createProgram(files, {
    erasableSyntaxOnly: true,
    noEmit: true,
    noResolve: true,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    skipLibCheck: true,
    types: [],
    incremental: false,
  });
  return ts
    .getPreEmitDiagnostics(program)
    .filter((diagnostic) => diagnostic.code === ERASABLE_ONLY_DIAGNOSTIC)
    .map((diagnostic) => {
      const file = diagnostic.file
        ? repoRel(diagnostic.file.fileName)
        : "(无文件)";
      const line =
        diagnostic.file && diagnostic.start !== undefined
          ? diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)
              .line + 1
          : 0;
      return `${file}:${line}`;
    });
}

describe("uitest E2E 冒烟的运行时模块图", () => {
  const script = fs.readFileSync(path.join(DESKTOP_ROOT, ENTRY), "utf8");
  const stubbed = new Set(
    [...script.matchAll(/desktopFileUrl\(\s*"([^"]+)"/g)].map((m) =>
      path.normalize(m[1]),
    ),
  );
  const copiedSources = new Set(
    Object.values(COPIED_DESKTOP).map((rel) => path.normalize(rel)),
  );
  const registered = new Set(
    [
      ...script.matchAll(/"(@tianshu\/core\/[^"]+)":\s*hookFileUrl/g),
    ].map((m) => m[1]),
  );
  const coreRoots = [
    ...script.matchAll(
      /copyCoreFile\(\s*(?:path\.join\(\s*((?:"[^"]*"\s*,?\s*)+)\)|"([^"]+)")/g,
    ),
  ].map((m) =>
    path.join(
      CORE_SRC,
      m[1]
        ? [...m[1].matchAll(/"([^"]*)"/g)].map((p) => p[1]).join("/")
        : m[2],
    ),
  );
  const desktop = walk(path.join(DESKTOP_ROOT, ENTRY), (file) => {
    const rel = desktopRel(file);
    return stubbed.has(rel) && !copiedSources.has(rel);
  });
  const coreFiles = new Set<string>();
  for (const root of coreRoots) {
    for (const file of walk(root, () => false).files) {
      coreFiles.add(file);
    }
  }

  it("自重启只带 --experimental-strip-types（Node 26 已移除 --experimental-transform-types）", () => {
    // 断言写成布尔 / 计数而非 toContain / toMatch：失败时不把九千行脚本整段打进日志
    const flagLines = script
      .split("\n")
      .filter((line) => line.includes(STRIP_FLAG_LINE));
    expect(flagLines).toHaveLength(1);
    // 代码位（后跟逗号 = spawnSync 实参数组里的旗标）不得再出现 transform-types
    expect(script.match(/experimental-transform-types"\s*,/g) ?? []).toEqual([]);
  });

  it("闭包遍历有效：曾经挡住 Node 26 的五个文件都在守卫范围内（遍历失效即红，守卫不空转）", () => {
    const guarded = new Set([...desktop.files, ...coreFiles].map(repoRel));
    expect(
      [...guarded].filter((rel) => PINNED.includes(rel)).sort(),
    ).toEqual([...PINNED].sort());
  });

  it("闭包不含 WATCH 清单（node-only / Electron 依赖重的桌面文件）", () => {
    const reached = desktop.files.filter((file) =>
      WATCH.includes(desktopRel(file)),
    );
    expect(reached.map(repoRel)).toEqual([]);
  });

  it("运行时闭包里的 @tianshu/core/* 导入都已登记冒烟脚本的 coreSubpaths", () => {
    const unregistered = [...desktop.subpaths.keys()].filter(
      (spec) => !registered.has(spec),
    );
    expect(unregistered).toEqual([]);
  });

  it("redirects 指向的 .ts 拷贝件都在已知范围（core 拷贝件 ∪ COPIED_DESKTOP）", () => {
    const coreNames = new Set(coreRoots.map((root) => path.basename(root)));
    const hookTsNames = [
      ...script.matchAll(/hookFileUrl\(\s*"([^"]+\.ts)"\s*\)/g),
    ].map((m) => m[1]);
    const unknown = hookTsNames.filter(
      (name) => !coreNames.has(name) && !(name in COPIED_DESKTOP),
    );
    expect(unknown).toEqual([]);
  });

  it("运行时加载的源码零不可擦除语法（参数属性 / enum——node strip-types 遇之即拒载）", () => {
    const offenders = nonErasable([...desktop.files, ...coreFiles]);
    expect(offenders).toEqual([]);
  }, 60_000);
});
```

#### Step 2: 跑守卫测试，确认先红

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/uitest/e2e-uitest-graph.test.ts > /tmp/tr-parkings/p3/t1-guard-red.log 2>&1; echo "exit=$?"
```

预期 `exit=1`，两条红（其余四条绿）：
- 「自重启只带 --experimental-strip-types」——脚本里还是 `--experimental-transform-types`；
- 「运行时加载的源码零不可擦除语法」——`offenders` 恰为五行：`…/automation/automation.repo.ts:272`、`…/recorder/recorder-host.ts:310`、`…/uitest/uitest-browser.ts:70`、`…/console/connections.ts:409`、`packages/tianshu-core/src/uitest/interpolate.ts:15`。

不是这两条红（比如闭包遍历那条红、或 offenders 多出别的文件）→ 停手上报，不要改测试去迁就。

#### Step 3: 五处参数属性改显式字段 + 构造函数赋值

逐处「原文 → 新文」精确替换（注释不动；类内字段与构造函数之间留一个空行）。

(1) `apps/tianshu-desktop/electron/domains/ai/automation/automation.repo.ts`：

```ts
  constructor(private disabledTools: () => string[] = () => []) {
    this.registerHandlers();
```

→

```ts
  private readonly disabledTools: () => string[];

  constructor(disabledTools: () => string[] = () => []) {
    this.disabledTools = disabledTools;
    this.registerHandlers();
```

（类字段文档注释「工具禁用清单闭包（SP6 裁定 2）…」原样留在字段上方。）

(2) `apps/tianshu-desktop/electron/domains/ai/uitest/recorder/recorder-host.ts`：

```ts
  constructor(private readonly deps: RecorderHostDeps) {}
```

→

```ts
  private readonly deps: RecorderHostDeps;

  constructor(deps: RecorderHostDeps) {
    this.deps = deps;
  }
```

(3) `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-browser.ts`——内联类型写两遍不行，抽成接口。先在 `interface SessionRecord {…}` 之后、`export class UitestHost` 之前插入：

```ts
interface UitestHostDeps {
  launch: (opts: {
    executablePath?: string;
    channel?: string;
  }) => Promise<PlaywrightBrowserLike>;
  resolveBinary?: () => Promise<BinaryResolution>;
}
```

再把构造函数

```ts
  constructor(
    private readonly deps: {
      launch: (opts: {
        executablePath?: string;
        channel?: string;
      }) => Promise<PlaywrightBrowserLike>;
      resolveBinary?: () => Promise<BinaryResolution>;
    },
  ) {}
```

→

```ts
  private readonly deps: UitestHostDeps;

  constructor(deps: UitestHostDeps) {
    this.deps = deps;
  }
```

(4) `apps/tianshu-desktop/electron/domains/console/connections.ts`（赋值必须在 `this.setState("closed")` 之前——参数属性的语义就是 `super()` 之后、构造函数体之前赋值）：

```ts
  constructor(private readonly failureMessage: string) {
    super();
    this.setState("closed");
  }
```

→

```ts
  private readonly failureMessage: string;

  constructor(failureMessage: string) {
    super();
    this.failureMessage = failureMessage;
    this.setState("closed");
  }
```

(5) `packages/tianshu-core/src/uitest/interpolate.ts`：

```ts
export class UitestVarError extends Error {
  constructor(public readonly variable: string) {
    super(`引用了未定义变量「${variable}」`);
    this.name = "UitestVarError";
  }
}
```

→

```ts
export class UitestVarError extends Error {
  readonly variable: string;

  constructor(variable: string) {
    super(`引用了未定义变量「${variable}」`);
    this.variable = variable;
    this.name = "UitestVarError";
  }
}
```

四个类都确认一下没有「字段初始化器里读 `this.deps` / `this.disabledTools`」的写法（字段初始化器先于构造函数体执行，参数属性改显式赋值后这类读取会拿到 undefined）——2026-12-21 控制器只读核查四处均无；你动手前用 `/usr/bin/grep -n "this\.\(deps\|disabledTools\|failureMessage\)" <文件>` 再看一眼。

#### Step 4: 冒烟脚本——自重启段与五处注释

`apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`，逐处「原文 → 新文」精确替换。

(1) 自重启段：

```ts
// —— 自重启：strip-types 不支持参数属性（UitestHost），需 transform-types ——
// （2026-12-21 实测：--experimental-transform-types 在 Node 26 已移除——
//  node: bad option；且 Node 26 缺省的 strip-types 仍不支持参数属性。本
//  脚本只能在带该 flag 的 Node（22–25）上跑）

if (
  !process.execArgv.some((arg) => arg.includes("experimental-transform-types"))
) {
  const rerun = spawnSync(
    process.execPath,
    ["--experimental-transform-types", ...process.argv.slice(1)],
    { stdio: "inherit", env: process.env },
  );
  process.exit(rerun.status ?? 1);
}
```

→

```ts
// —— 自重启：缺省未开 type stripping 的老 Node 带 --experimental-strip-types
// 重启自身一次（22.6 起接受该 flag；保 package.json 脚本行为纯
// `node <file>`）。process.features.typescript === "strip" 即已在 strip 模式
// （缺省开启 type stripping 的 Node 版本），免重启；execArgv 兜底防循环
// （22.10 之前的版本没有 features.typescript）。只用 strip 能力——运行时
// 闭包内零不可擦除语法（tests/ai/uitest/e2e-uitest-graph.test.ts 守卫）；
// --experimental-transform-types 在 Node 26 已移除，不再使用 ——

const inStripMode =
  (process.features as { typescript?: string | boolean }).typescript ===
  "strip";
const stripFlagGiven = process.execArgv.some((arg) =>
  arg.includes("experimental-strip-types"),
);
if (!inStripMode && !stripFlagGiven) {
  const rerun = spawnSync(
    process.execPath,
    ["--experimental-strip-types", ...process.argv.slice(1)],
    { stdio: "inherit", env: process.env },
  );
  process.exit(rerun.status ?? 1);
}
```

（守卫测试钉的是 `["--experimental-strip-types", ...process.argv.slice(1)]` 这一行必须独占一行、逐字一致。）

(2) 头注释「为何需要模块钩子…」段：

```
 * 为何需要模块钩子与 transform-types 自重启：本脚本直接 import 桌面
 * electron 域源码（uitest-tools/uitest-browser/assert-url/file-tools）与
 * @tianshu/core src——桌面域文件使用无扩展名相对导入（vitest/alias 语义），
 * node 原生解析不吃；UitestHost 的 constructor(private readonly deps) 参数
 * 属性超出 strip-types 能力；core 包 package.json 为 "type":"commonjs"，
 * 其 .ts 原地会被 node 按 CJS 解析。自举三件（启动时写入 os.tmpdir 临时
 * 目录——自带 package.json "type":"module" 治 scope，且 node 拒绝对
 * node_modules 下 .ts 做 strip——后 module.register；配置内联不走
 * init(data)——hooks 线程 init 与首次 resolve 有竞态）：
```

→

```
 * 为何需要模块钩子：本脚本直接 import 桌面 electron 域源码
 * （uitest-tools/uitest-browser/assert-url/file-tools）与 @tianshu/core
 * src——桌面域文件使用无扩展名相对导入（vitest/alias 语义），node 原生
 * 解析不吃；core 包 package.json 为 "type":"commonjs"，其 .ts 原地会被
 * node 按 CJS 解析。自举三件（启动时写入 os.tmpdir 临时目录——自带
 * package.json "type":"module" 治 scope，且 node 拒绝对 node_modules 下
 * .ts 做 strip——后 module.register；配置内联不走 init(data)——hooks 线程
 * init 与首次 resolve 有竞态）：
```

(3) 头注释两行：

```
 * transform-types 缺失时 spawnSync 自身一次重启（保 package.json 脚本行
 * 为纯 `node <file>`）；需 Node ≥ 22.7（transform-types 引入版本）。
```

→

```
 * 只用 strip 能力（node 原生 type stripping）：运行时闭包内不得有参数
 * 属性 / enum 等不可擦除语法——闭包内已清零，
 * tests/ai/uitest/e2e-uitest-graph.test.ts 守卫（2026-12-21 挂账清偿批 3；
 * 此前靠 --experimental-transform-types 兜参数属性，该 flag 在 Node 26
 * 已移除，脚本只能在 Node 22–25 上跑）。缺省未开 type stripping 的老
 * Node 带 --experimental-strip-types spawnSync 自身一次重启（保
 * package.json 脚本行为纯 `node <file>`）。
```

(4) better-sqlite3 ESM 壳的注释一行：

```
  // node 26 起才修复，但 26 已无 transform-types 旗标跑不了本脚本）——壳
```

→

```
  // node 26 起才修复，壳链不依赖它——各 Node 版本走同一条路）——壳
```

(5) 迁移注册表拷贝件的注释一行：

```
  // script 目录，但 __dirname 在 ESM .ts（transform-types 直跑）下不可靠
```

→

```
  // script 目录，但 __dirname 在 ESM .ts（node 原生直跑）下不可靠
```

#### Step 5: 守卫测试转绿 + 受影响单测 + 类型检查

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/uitest/e2e-uitest-graph.test.ts > /tmp/tr-parkings/p3/t1-guard-green.log 2>&1; echo "guard exit=$?"
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/uitest tests/ai/automation-repo.test.ts tests/ai/automation-uitest-repo.test.ts tests/ai/console/connections.test.ts > /tmp/tr-parkings/p3/t1-targeted.log 2>&1; echo "targeted exit=$?"
cd "$W" && rtk proxy node node_modules/.bin/vitest run --config vitest.packages.config.ts packages/tianshu-core/src/uitest > /tmp/tr-parkings/p3/t1-core.log 2>&1; echo "core exit=$?"
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/tsc --noEmit > /tmp/tr-parkings/p3/t1-tsc.log 2>&1; echo "tsc exit=$?"
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/tsc -p tsconfig.e2e.json --noEmit > /tmp/tr-parkings/p3/t1-tsc-e2e.log 2>&1; echo "tsc-e2e exit=$?"
```

预期全部 `exit=0`。`tsc -p tsconfig.e2e.json` 覆盖冒烟脚本自身（`process.features` 的类型断言写法须过）。

#### Step 6: 漂移巡检

`automation.repo.ts` 与服务端 twin 是漂移清单的一对（`automation-repository`，基线 874、容差 2）。

```bash
cd "$W" && rtk proxy node packages/tianshu-core/scripts/check-drift.mjs > /tmp/tr-parkings/p3/t1-drift.log 2>&1; echo "drift exit=$?"
```

- `exit=0` 且日志里 `automation-repository` 是 `[OK]` 或 `[WARN]` → 不动清单，继续。
- `exit=1` 且唯一 `[ALERT]` 是 `automation-repository` → 重置基线并复核：`rtk proxy node packages/tianshu-core/scripts/check-drift.mjs --rebase`，然后 `/usr/bin/git -C "$W" diff packages/tianshu-core/scripts/drift-manifest.json` ——差异必须只有 `automation-repository` 的 `baselineLines` 一个数字（增量应是 2 左右：多一个字段声明、多一行赋值）；再多出任何别的条目变化 → 停手上报。
- 其它 `[ALERT]` / `[ERROR]` → 停手上报。

#### Step 7: 在 Node 26 真跑冒烟

```bash
cd "$W/apps/tianshu-desktop" && node --version && rtk proxy node tests/ai/uitest/e2e-uitest-smoke.ts > /tmp/tr-parkings/p3/t1-e2e-uitest.log 2>&1; echo "e2e exit=$?"
```

先确认 `node --version` 是 `v26.x`（本机缺省 26.7.0）。浏览器二进制走 `os.tmpdir()/tianshu-uitest-e2e-chromium` 的既有缓存（chromium-1255），不需要下载。脚本要跑几分钟——放后台跑、等它结束再读日志；读全部 `PASS` / `SKIP` 计数与末尾汇总行，连同 `e2e exit=` 一起写进报告。

- `exit=0` 且没有整段 SKIP → 通过。
- `exit=0` 但 chromium 整段 SKIP → 不算验证通过，原样上报。
- `exit≠0` → 先判断失败项是否落在本任务改过的文件 / 模块上：是 → 修到绿；否（Node 26 的其它行为差异、与本次改动无关的既有断言）→ 停手上报，附失败项原文与前后 30 行日志，不要自行扩大修复范围。

#### Step 8: 提交

```bash
cd "$W" && /usr/bin/git -C "$W" status --porcelain
```

未跟踪文件应为空（计划文件由控制器先行提交；一次性探针 / 临时产物不得留在树里）。

```bash
cd "$W" && /usr/bin/git -C "$W" add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-graph.test.ts apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts apps/tianshu-desktop/electron/domains/ai/automation/automation.repo.ts apps/tianshu-desktop/electron/domains/ai/uitest/recorder/recorder-host.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-browser.ts apps/tianshu-desktop/electron/domains/console/connections.ts packages/tianshu-core/src/uitest/interpolate.ts
```

（Step 6 动了漂移清单的话，把 `packages/tianshu-core/scripts/drift-manifest.json` 也加进去。）

```bash
cd "$W" && /usr/bin/git -C "$W" commit -m "fix(uitest): E2E 冒烟回到 Node 26 可跑——闭包内五处参数属性改显式字段、自重启只带 strip-types、新增运行时模块图守卫测试（挂账清偿批 3）"
```

---

### Task 2: member-guard 固定等待换按库态轮询

**Files:**
- Modify: `apps/tianshu-server/test/support/wait-for.ts`（新增导出 `waitForAsync`）
- Create: `apps/tianshu-server/test/support/wait-for.spec.ts`
- Modify: `apps/tianshu-server/test/team/member-guard.spec.ts`（约 107–303 行的十处固定 sleep）

**Interfaces:**
- Produces: `waitForAsync(assertion: () => void | Promise<void>, timeoutMs = 10_000): Promise<void>`，从 `test/support/wait-for.ts` 导出；既有 `waitFor(assertion: () => void, timeoutMs = 10_000)` 不动。

#### 背景

`member-guard.spec.ts` 有十处 `await new Promise((resolve) => setTimeout(resolve, 100));` 之后立即数审计行 / 查最新审计行 / 查 `lastSeenAt`——而守卫的审计落库是 fire-and-forget（`teamMemberService.logAction(...)` 不 await）。满负载（jest 多 worker 并行）下 100ms 内行未必落库即红，挂账清偿批 2 终验的满负载复跑命中过一次（台账 P3-172 (16) c，裁定 R162）。同文件另两处 sleep（约 427 行的 50ms、`readLogsUntil` 助手里的 100ms）本身就在轮询循环里，不动。

#### Step 1: 写 `waitForAsync` 的单测，确认先红

新建 `apps/tianshu-server/test/support/wait-for.spec.ts`（服务端风格：单引号、无分号）：

```ts
import { waitFor, waitForAsync } from './wait-for';

describe('support/wait-for', () => {
  it('waitForAsync：异步断言在第 N 次轮询通过后返回', async () => {
    let ready = false;
    setTimeout(() => {
      ready = true;
    }, 60);
    await waitForAsync(async () => {
      expect(ready).toBe(true);
    });
  });

  it('waitForAsync：到点仍未通过 → 抛最后一次断言错误', async () => {
    await expect(
      waitForAsync(
        async () => {
          expect(1).toBe(2);
        },
        40,
      ),
    ).rejects.toThrow('toBe');
  });

  it('waitForAsync 接得住异步断言的拒绝——同步 waitFor 传异步断言会假通过（反例钉住两者不能混用）', async () => {
    await expect(
      waitForAsync(
        async () => {
          throw new Error('异步拒绝');
        },
        20,
      ),
    ).rejects.toThrow('异步拒绝');
    let resolved = false;
    await waitFor(async () => {
      throw new Error('异步拒绝');
    });
    resolved = true;
    expect(resolved).toBe(true);
  });
});
```

```bash
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/support/wait-for.spec.ts > /tmp/tr-parkings/p3/t2-helper-red.log 2>&1; echo "exit=$?"
```

预期 `exit=1`：`waitForAsync` 未导出（ts-jest 编译错 `has no exported member`）。

#### Step 2: 实现 `waitForAsync`

`apps/tianshu-server/test/support/wait-for.ts` 文件末尾追加：

```ts

/** 异步断言轮询：断言返回 Promise（库态——fire-and-forget 落库之后才查
 *  得到的行等）。同步版 waitFor 的 try/catch 接不住异步回调的拒绝——异步
 *  断言传给它会假通过，故另立；同步检查亦可收（await 同步返回值无副作用）。
 *  默认上限同 waitFor（10s）——用例显式超时须大于它 */
export async function waitForAsync(
  assertion: () => void | Promise<void>,
  timeoutMs = 10_000,
): Promise<void> {
  const startedAt = Date.now();
  for (;;) {
    try {
      await assertion();
      return;
    } catch (e) {
      if (Date.now() - startedAt > timeoutMs) {
        throw e;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}
```

```bash
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/support/wait-for.spec.ts > /tmp/tr-parkings/p3/t2-helper-green.log 2>&1; echo "exit=$?"
```

预期 `exit=0`（3 条绿）。

#### Step 3: 确定性复现（一次性探针，用完即删）

```bash
cd "$W/apps/tianshu-server" && /bin/cp test/team/member-guard.spec.ts test/team/member-guard.probe.spec.ts
```

在探针的 `beforeAll` 里、`svc = app.get(TeamMemberService);` 之后插入下面这段，把审计写入人为拖慢 300ms：

```ts
    // 探针：审计写入人为拖慢 300ms（确定性复现「固定 sleep 抢在落库前数行」）
    const logAction = svc.logAction.bind(svc);
    jest
      .spyOn(svc, 'logAction')
      .mockImplementation(async (...args: Parameters<typeof logAction>) => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return logAction(...args);
      });
```

```bash
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/team/member-guard.probe.spec.ts > /tmp/tr-parkings/p3/t2-probe-before.log 2>&1; echo "exit=$?"
```

预期 `exit=1`：改前的固定 sleep 在九个数审计行 / 查最新审计行的用例上红（`lastSeenAt` 那条不经 `logAction`，不受拖慢影响，应仍绿）。把红的用例标题记进报告。

#### Step 4: 套件里十处固定 sleep 换轮询

`apps/tianshu-server/test/team/member-guard.spec.ts`：

(1) 导入：

```ts
import { createTestDb, type TestDb } from '../support/test-db';
```

→

```ts
import { createTestDb, type TestDb } from '../support/test-db';
import { waitForAsync } from '../support/wait-for';
```

(2) `describe` 内、`joinMember` 定义之后插入两个助手：

```ts
  /** 等审计行数增到 before+1（审计写入 fire-and-forget——按库态轮询；固定
   *  sleep 在满负载下会抢在落库前数行，R162） */
  const waitForAuditCount = async (before: number): Promise<void> => {
    await waitForAsync(async () => {
      expect(await db.prisma.memberActionLog.count()).toBe(before + 1);
    });
  };

  /** 等最新一条审计行落库且 action 命中（同上按库态轮询） */
  const latestAuditLog = async (action: string) => {
    let log: Awaited<
      ReturnType<TestDb['prisma']['memberActionLog']['findFirst']>
    > | null = null;
    await waitForAsync(async () => {
      log = await db.prisma.memberActionLog.findFirst({
        orderBy: { createdAt: 'desc' },
      });
      expect(log?.action).toBe(action);
    });
    return log!;
  };
```

(3) 十处逐形态替换。**形态 A**（先数行、再查最新行——共六处：`团队面无第二头`、`AK 无效`、`member 角色打 owner 路由`、`直连腿（无 via 头）`、`relay 腿`、`via 头白名单外值`）：

```ts
    // I1 起审计 fire-and-forget（fail-open）——让出事件循环后行应已落库
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await db.prisma.memberActionLog.count()).toBe(before + 1);
    const log = await db.prisma.memberActionLog.findFirst({
      orderBy: { createdAt: 'desc' },
    });
    expect(log!.action).toBe('authFail');
```

→

```ts
    // I1 起审计 fire-and-forget（fail-open）——按库态轮询等行落库
    await waitForAuditCount(before);
    const log = await latestAuditLog('authFail');
```

（六处里 `action` 的期望值各自照抄原文：这六处都是 `'authFail'`，只有 `member 角色打 owner 路由` 是 `'forbidden'`。后面紧跟的 `expect(log!.memberId)` / `expect(log!.detail)` 等断言原样保留。）

**形态 B**（只睡、只数行——一处：`吊销后下一请求即拒`）：

```ts
    // I1 起审计 fire-and-forget（fail-open）——让出事件循环后行应已落库
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await db.prisma.memberActionLog.count()).toBe(before + 1);
```

→

```ts
    // I1 起审计 fire-and-forget（fail-open）——按库态轮询等行落库
    await waitForAuditCount(before);
```

**形态 C**（只睡、只查最新行——两处：`forbidden 直连腿`、`forbidden relay 腿`）：

```ts
    await new Promise((resolve) => setTimeout(resolve, 100));
    const log = await db.prisma.memberActionLog.findFirst({
      orderBy: { createdAt: 'desc' },
    });
    expect(log!.action).toBe('forbidden');
```

→

```ts
    const log = await latestAuditLog('forbidden');
```

**形态 D**（`lastSeenAt`——一处：`touchLastSeen fire-and-forget`）：

```ts
    // fire-and-forget：让出事件循环后心动行应已落库
    await new Promise((resolve) => setTimeout(resolve, 100));
    const row = await db.prisma.teamMember.findUnique({
      where: { id: issued.memberId },
    });
    expect(row!.lastSeenAt).toBeTruthy();
```

→

```ts
    // fire-and-forget：按库态轮询等心动行落值
    await waitForAsync(async () => {
      const row = await db.prisma.teamMember.findUnique({
        where: { id: issued.memberId },
      });
      expect(row!.lastSeenAt).toBeTruthy();
    });
```

`via 头白名单外值` / `直连腿（无 via 头）` 两处 sleep 前没有注释行（原文是 `await request(...).expect(401);` 后直接 `await new Promise…`），替换时只动 sleep + count 两行、`const log = await db.prisma.memberActionLog.findFirst({…}); expect(log!.action).toBe('authFail');` 四行换成 `const log = await latestAuditLog('authFail');` 一行。换完用 `/usr/bin/grep -n "setTimeout(resolve, 100)\|setTimeout(resolve, 50)" test/team/member-guard.spec.ts` 确认只剩约 427 行与 `readLogsUntil` 助手里的两处。

#### Step 5: 探针复跑转绿 + 删探针 + 套件隔离复跑

```bash
cd "$W/apps/tianshu-server" && /bin/cp test/team/member-guard.spec.ts test/team/member-guard.probe.spec.ts
```

（再在探针的 `beforeAll` 里插入 Step 3 那段拖慢。）

```bash
cd "$W/apps/tianshu-server" && rtk proxy node ../../node_modules/.bin/jest test/team/member-guard.probe.spec.ts > /tmp/tr-parkings/p3/t2-probe-after.log 2>&1; echo "probe-after exit=$?"
cd "$W/apps/tianshu-server" && /bin/rm test/team/member-guard.probe.spec.ts && /usr/bin/git -C "$W" status --porcelain
```

预期：探针 `exit=0`（审计写入被拖慢 300ms 仍全绿）；删探针后 `git status` 里没有 `member-guard.probe.spec.ts`。

```bash
cd "$W/apps/tianshu-server" && for i in 1 2 3; do rtk proxy node ../../node_modules/.bin/jest test/team/member-guard.spec.ts > /tmp/tr-parkings/p3/t2-member-guard-$i.log 2>&1; echo "round $i exit=$?"; done
```

预期三轮 `exit=0`，每轮 22 条用例全绿（改前后用例标题一个不增不减——只换等待方式，不增删用例）。满负载复跑（整套 jest 并行）由控制器的验证矩阵做，不用你跑。

#### Step 6: 提交

```bash
cd "$W" && /usr/bin/git -C "$W" add apps/tianshu-server/test/support/wait-for.ts apps/tianshu-server/test/support/wait-for.spec.ts apps/tianshu-server/test/team/member-guard.spec.ts
cd "$W" && /usr/bin/git -C "$W" commit -m "test(server): member-guard 固定 sleep 换按库态轮询——support/wait-for 增 waitForAsync（挂账清偿批 3）"
```

---

### Task 3: 新任务页首条消息被 Hook 拦截时草稿回填

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/chat/store/blocked-draft.store.ts`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/chat/lib/error-message.ts`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/new-task/lib/dispatch.ts`
- Modify: `apps/tianshu-desktop/src-react/domains/ai/chat/components/ChatInput.tsx`
- Test: `apps/tianshu-desktop/tests/ai/new-task-dispatch.test.ts`、`apps/tianshu-desktop/tests/ai/error-message.test.ts`、`apps/tianshu-desktop/tests/ai/chat-input-blocked-draft.test.tsx`（新建）

**Interfaces:**
- Produces: `useBlockedDraftStore`（`drafts: Record<number, string>`、`setBlockedDraft(sessionId: number, text: string): void`、`consumeBlockedDraft(sessionId: number): string | null`）；`isHookPromptBlocked(e: unknown): boolean`；`unwrapIpcError(e: unknown): string`。

#### 背景

spec §5.10：提示被 UserPromptSubmit hook 拦截时「输入回填草稿框。例外：新建任务页的入口在发送前已创建会话，输入不回填」。主聊天视图的回填靠 `ChatInput` 自己的发送失败分支（`sendCall.catch` 里 `setContent(raw)`）——新任务页不是输入框发的：`dispatch.ts` 建会话 → 直接调 `ChatApi.send` → 清草稿 → 跳会话视图，拦截到达时只 toast 带理由，原文已丢（台账 P3-171 (17)）。本地主机下 `chat.service.ts` 以 `HOOK_PROMPT_BLOCKED: <理由>` 拒绝 `chat:send`、消息不落库——这是唯一「确定没落库」的早期失败，所以只对它回填（其它早期失败消息可能已落库，回填即重复）。拦截可能早于也可能晚于跳转落点的 `ChatInput` 挂载（hook 评估最长 60 秒），所以要一条按会话 id 隔离、两种先后都能消费的通道。远程主机的 send 不因拦截拒绝（202 即受理，拦截只经流内 chunk 到达，裁定 R80），不在本任务范围。

#### Step 1: dispatch 与错误映射的单测，确认先红

(1) `apps/tianshu-desktop/tests/ai/new-task-dispatch.test.ts`：在 `import { useNewTaskStore } from "@/domains/ai/new-task/store/new-task-store";` 之后加一行

```ts
import { useBlockedDraftStore } from "@/domains/ai/chat/store/blocked-draft-store";
```

在用例 `send 早期失败：不阻塞导航，toast 提示（session 已建立、用户消息已落库）` 之后插入两个用例：

```ts
  it("send 被 UserPromptSubmit hook 拦截：toast 带理由，原文登记为新会话的待回填草稿（消费即清）", async () => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "session:create") {
        return Promise.resolve(SESSION);
      }
      if (channel === "chat:send") {
        // Electron invoke 拒绝壳（preload 的 invoke 直通不剥）+ 前缀码
        return Promise.reject(
          new Error(
            "Error invoking remote method 'chat:send': Error: HOOK_PROMPT_BLOCKED: 提示须写明验收标准",
          ),
        );
      }
      return Promise.resolve(null);
    });
    await dispatchNewTask({ navigate, queryClient });
    await vi.waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    expect(toastMock.error).toHaveBeenCalledWith(
      "mapped:chat:errors.HOOK_PROMPT_BLOCKED",
    );
    expect(navigate).toHaveBeenCalledWith("/module/ai?session=9", {
      replace: true,
    });
    expect(useBlockedDraftStore.getState().consumeBlockedDraft(9)).toBe(
      "帮我写周报",
    );
    expect(useBlockedDraftStore.getState().consumeBlockedDraft(9)).toBeNull();
  });

  it("send 其它早期失败：不登记待回填草稿（消息可能已落库，回填即重复）", async () => {
    invokeMock.mockImplementation((channel: string) => {
      if (channel === "session:create") {
        return Promise.resolve(SESSION);
      }
      if (channel === "chat:send") {
        return Promise.reject(new Error("network"));
      }
      return Promise.resolve(null);
    });
    await dispatchNewTask({ navigate, queryClient });
    await vi.waitFor(() => expect(toastMock.error).toHaveBeenCalled());
    expect(useBlockedDraftStore.getState().drafts).toEqual({});
  });
```

同一个 `describe("dispatchNewTask")` 的 `beforeEach` 里，在 `useNewTaskStore.getState().resetDraft();` 之后加一行，防用例间串表：

```ts
    useBlockedDraftStore.setState({ drafts: {} });
```

(2) `apps/tianshu-desktop/tests/ai/error-message.test.ts`：导入行

```ts
import { mapIpcError } from "../../src-react/domains/ai/chat/lib/error-message";
```

→

```ts
import {
  isHookPromptBlocked,
  mapIpcError,
} from "../../src-react/domains/ai/chat/lib/error-message";
```

文件末尾追加：

```ts
describe("isHookPromptBlocked", () => {
  it("前缀码（带理由）与 invoke 拒绝壳都认；形近消息与其它错误不认", () => {
    expect(
      isHookPromptBlocked(new Error("HOOK_PROMPT_BLOCKED: 提示须写明验收标准")),
    ).toBe(true);
    expect(
      isHookPromptBlocked(
        new Error(
          "Error invoking remote method 'chat:send': Error: HOOK_PROMPT_BLOCKED: x",
        ),
      ),
    ).toBe(true);
    expect(isHookPromptBlocked(new Error("HOOK_PROMPT_BLOCKED"))).toBe(true);
    expect(isHookPromptBlocked(new Error("HOOK_PROMPT_BLOCKED_X"))).toBe(false);
    expect(isHookPromptBlocked(new Error("network"))).toBe(false);
    expect(isHookPromptBlocked("plain string")).toBe(false);
  });
});
```

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/new-task-dispatch.test.ts tests/ai/error-message.test.ts > /tmp/tr-parkings/p3/t3-dispatch-red.log 2>&1; echo "exit=$?"
```

预期 `exit=1`：两个文件都因模块 / 导出不存在而红（`blocked-draft-store` 找不到、`isHookPromptBlocked` 未导出）。

#### Step 2: store + 错误映射 + dispatch 接线

(1) 新建 `apps/tianshu-desktop/src-react/domains/ai/chat/store/blocked-draft.store.ts`：

```ts
/**
 * 被拦截草稿回填桥（挂账清偿批 3，2026-12-21；台账 P3-171 (17)、spec §5.10
 * 「提示被拦」的输入回填）：新任务页（落地页）发出的首条消息被
 * UserPromptSubmit hook 拦截时，页面已建会话并跳到会话视图，输入框不是
 * 发送方——主聊天视图「ChatInput 自己的发送失败分支回填」够不着。
 * dispatch 把原文按会话 id 登记在这里，该会话的 ChatInput 挂载或运行期
 * 订阅到即消费（读后即清——切走再切回不重复回填；用户已切到别的会话
 * 则留在表里，回到该会话时才回填，不串会话）。
 * 只回填文本：图片 / 文件 / 技能附件不回填（已知局限）。
 */
import { create } from "zustand";

interface BlockedDraftState {
  /** 会话 id → 待回填原文；消费即删键 */
  drafts: Record<number, string>;
  /** 登记待回填草稿（同会话重复登记以后到者为准） */
  setBlockedDraft: (sessionId: number, text: string) => void;
  /** 取走并清除该会话的待回填草稿；无则 null（二次消费得 null） */
  consumeBlockedDraft: (sessionId: number) => string | null;
}

export const useBlockedDraftStore = create<BlockedDraftState>((set, get) => ({
  drafts: {},
  setBlockedDraft: (sessionId, text) =>
    set((state) => ({
      drafts: { ...state.drafts, [sessionId]: text },
    })),
  consumeBlockedDraft: (sessionId) => {
    const { drafts } = get();
    const text = drafts[sessionId];
    if (text === undefined) {
      return null;
    }
    const next = { ...drafts };
    delete next[sessionId];
    set({ drafts: next });
    return text;
  },
}));
```

(2) `apps/tianshu-desktop/src-react/domains/ai/chat/lib/error-message.ts`：`mapIpcError` 开头两行

```ts
export function mapIpcError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const message = raw.replace(INVOKE_WRAPPER_RE, "");
```

→

```ts
/** Electron invoke 拒绝 → 去壳后的原消息（mapIpcError 与 isHookPromptBlocked
 *  同一口径） */
export function unwrapIpcError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  return raw.replace(INVOKE_WRAPPER_RE, "");
}

export function mapIpcError(e: unknown): string {
  const message = unwrapIpcError(e);
```

文件末尾追加：

```ts

/** 本地主机的 send 是否因 UserPromptSubmit hook 拦截而拒绝：前缀码
 *  `HOOK_PROMPT_BLOCKED`，detail = 拦截理由。此时用户消息未落库——调用方
 *  据此回填草稿；其它早期失败不在此列（消息可能已落库，回填即重复）。
 *  远程主机的 send 不因拦截拒绝（202 即受理，拦截只经流内 chunk 到达，
 *  裁定 R80），走不到这里 */
export function isHookPromptBlocked(e: unknown): boolean {
  const message = unwrapIpcError(e);
  return (
    message === "HOOK_PROMPT_BLOCKED" ||
    message.startsWith(`HOOK_PROMPT_BLOCKED${PREFIX_SEPARATOR}`)
  );
}
```

(3) `apps/tianshu-desktop/src-react/domains/ai/new-task/lib/dispatch.ts`：

导入

```ts
import { mapIpcError } from "../../chat/lib/error-message";
```

→

```ts
import {
  isHookPromptBlocked,
  mapIpcError,
} from "../../chat/lib/error-message";
import { useBlockedDraftStore } from "../../chat/store/blocked-draft-store";
```

发送段

```ts
  ChatApi.send({
    sessionId: created.id,
    content: buildInjectedContent(content, textFiles),
    images,
  }).catch((e) => {
    toast.error(mapDispatchError(e));
  });
```

→

```ts
  ChatApi.send({
    sessionId: created.id,
    content: buildInjectedContent(content, textFiles),
    images,
  }).catch((e) => {
    toast.error(mapDispatchError(e));
    // 首条消息被 UserPromptSubmit hook 拦截（本地主机：send 以
    // HOOK_PROMPT_BLOCKED 拒绝、消息未落库）：原文回填到新会话的输入框
    // （blocked-draft.store——跳转落点的 ChatInput 消费）。只回填文本，
    // 附件不回填；远程主机的拦截只经流内 chunk 到达、send 不拒绝（R80），
    // 不在此列
    if (isHookPromptBlocked(e)) {
      useBlockedDraftStore.getState().setBlockedDraft(created.id, content);
    }
  });
```

文件头注释里的这一句

```
 * send 例外——session 已建立仅早期失败 toast，仍导航
```

→

```
 * send 例外——session 已建立仅早期失败 toast，仍导航（被 Hook 拦截时
 * 原文回填新会话的输入框——blocked-draft.store）
```

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/new-task-dispatch.test.ts tests/ai/error-message.test.ts > /tmp/tr-parkings/p3/t3-dispatch-green.log 2>&1; echo "exit=$?"
```

预期 `exit=0`。

#### Step 3: 组件级单测，确认先红

新建 `apps/tianshu-desktop/tests/ai/chat-input-blocked-draft.test.tsx`（替身块与 `tests/ai/chat-input-file-window-props.test.tsx` 同款）：

```tsx
// @vitest-environment jsdom
/**
 * ChatInput 被拦截草稿回填（挂账清偿批 3；台账 P3-171 (17)）：
 * - 拦截先于挂载（跳转落点的输入框挂载时草稿已在表里）→ 挂载即回填并清表
 * - 拦截晚于挂载（hook 评估可至 60s）→ 运行期登记即回填
 * - 按会话 id 隔离：登记给别的会话的草稿不落本输入框、留在表里
 * - 输入框已有内容 → 换行追加不覆盖
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// localStorage stub：keybindings store 模块加载即读取，Node 环境原生全局
// 会打 ExperimentalWarning，先行替换为内存 stub 消除噪音
vi.hoisted(() => {
  const memory = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    value: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => memory.set(key, value),
      removeItem: (key: string) => memory.delete(key),
      clear: () => memory.clear(),
    },
    configurable: true,
    writable: true,
  });
});

vi.mock("@/i18n", () => ({
  default: { t: (key: string) => key },
}));
vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key }),
  };
});

vi.mock("sonner", () => ({ toast: { warning: vi.fn(), error: vi.fn() } }));

vi.mock("../../src-react/domains/ai/api/assistant.api", () => ({
  default: { list: () => Promise.resolve([]) },
}));
vi.mock("../../src-react/domains/ai/skills/api/skill.api", () => ({
  default: {
    list: () => Promise.resolve([]),
    readSkill: () => Promise.resolve({ content: "" }),
    setEnabled: () => Promise.resolve(undefined),
  },
}));

// 重依赖子组件 stub（与本链路无关；chat-input-file-window-props 同款）
vi.mock("../../src-react/domains/ai/chat/components/PlusMenu", () => ({
  default: () => null,
}));
vi.mock("../../src-react/domains/ai/chat/components/ModelPicker", () => ({
  default: () => null,
}));
vi.mock(
  "../../src-react/domains/ai/chat/components/context-usage-button",
  () => ({
    default: () => null,
  }),
);
vi.mock("../../src-react/domains/ai/chat/components/PermissionCapsule", () => ({
  default: () => null,
}));

import ChatInput from "../../src-react/domains/ai/chat/components/ChatInput";
import { useBlockedDraftStore } from "../../src-react/domains/ai/chat/store/blocked-draft-store";

/** 渲染真实 ChatInput（会话 id 缺省 1） */
function renderInput(
  props: Partial<ComponentProps<typeof ChatInput>> = {},
): HTMLTextAreaElement {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <ChatInput
        hasModel
        sending={false}
        sessionId={1}
        accessMode="default"
        currentMode="agent"
        workspaceId={null}
        onOpenMcp={() => undefined}
        onRunCommand={() => undefined}
        onSend={() => Promise.resolve()}
        onStop={() => undefined}
        {...props}
      />
    </QueryClientProvider>,
  );
  return screen.getByRole("textbox") as HTMLTextAreaElement;
}

beforeEach(() => {
  useBlockedDraftStore.setState({ drafts: {} });
});
afterEach(cleanup);

describe("ChatInput 被拦截草稿回填", () => {
  it("拦截先于挂载：草稿已在表里 → 挂载即回填并清表", async () => {
    useBlockedDraftStore.getState().setBlockedDraft(1, "被拦截的原文");
    const textarea = renderInput();
    await waitFor(() => expect(textarea.value).toBe("被拦截的原文"));
    expect(useBlockedDraftStore.getState().drafts).toEqual({});
  });

  it("拦截晚于挂载：运行期登记即回填", async () => {
    const textarea = renderInput();
    expect(textarea.value).toBe("");
    act(() => {
      useBlockedDraftStore.getState().setBlockedDraft(1, "晚到的原文");
    });
    await waitFor(() => expect(textarea.value).toBe("晚到的原文"));
    expect(useBlockedDraftStore.getState().drafts).toEqual({});
  });

  it("按会话隔离：登记给别的会话的草稿不落本输入框、留在表里", () => {
    const textarea = renderInput();
    act(() => {
      useBlockedDraftStore.getState().setBlockedDraft(2, "别的会话的原文");
    });
    expect(textarea.value).toBe("");
    expect(useBlockedDraftStore.getState().drafts).toEqual({
      2: "别的会话的原文",
    });
  });

  it("输入框已有内容：换行追加不覆盖", async () => {
    const textarea = renderInput();
    fireEvent.change(textarea, { target: { value: "已经输入的" } });
    act(() => {
      useBlockedDraftStore.getState().setBlockedDraft(1, "补回的原文");
    });
    await waitFor(() =>
      expect(textarea.value).toBe("已经输入的\n补回的原文"),
    );
  });
});
```

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/chat-input-blocked-draft.test.tsx > /tmp/tr-parkings/p3/t3-component-red.log 2>&1; echo "exit=$?"
```

预期 `exit=1`：三条红（挂载即回填 / 运行期登记即回填 / 换行追加——`ChatInput` 还不消费草稿，输入框保持空），「按会话隔离」一条绿。

#### Step 4: ChatInput 消费

`apps/tianshu-desktop/src-react/domains/ai/chat/components/ChatInput.tsx`：

(1) 导入——在 `import { useDebouncedValue } from "../hooks/use-debounced-value";` 之后加一行：

```ts
import { useBlockedDraftStore } from "../store/blocked-draft.store";
```

(2) effect——紧接 `}, [planPrompt]);` 这一行之后插入：

```ts

  // 被拦截草稿回填（blocked-draft.store）：订阅本会话的待回填草稿——挂载
  // 时已在表里（拦截先于跳转落点挂载）或运行期才登记（拦截晚于挂载，
  // hook 评估可至 60s）都经同一 effect 消费；以 consume 的返回值为准
  // （StrictMode 双跑 effect 的第二次得 null，不重复追加）；输入框已有
  // 内容则换行追加
  const blockedDraft = useBlockedDraftStore((s) => s.drafts[sessionId]);
  useEffect(() => {
    if (blockedDraft === undefined) {
      return;
    }
    const draft = useBlockedDraftStore
      .getState()
      .consumeBlockedDraft(sessionId);
    if (draft === null) {
      return;
    }
    setContent((prev) => (prev.trim() ? `${prev}\n${draft}` : draft));
    textareaRef.current?.focus();
  }, [blockedDraft, sessionId]);
```

```bash
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/vitest run tests/ai/chat-input-blocked-draft.test.tsx tests/ai/chat-input-file-window-props.test.tsx tests/ai/chat-input-file-token.test.tsx tests/ai/chat-input-paste.test.tsx tests/ai/chat-input-expert-chips.test.tsx tests/ai/new-task-dispatch.test.ts tests/ai/new-task-dispatch-route.test.ts tests/ai/error-message.test.ts > /tmp/tr-parkings/p3/t3-component-green.log 2>&1; echo "exit=$?"
```

预期 `exit=0`。

#### Step 5: lint / 格式 / 类型

```bash
cd "$W" && rtk proxy node node_modules/.bin/eslint apps/tianshu-desktop/src-react/domains/ai/chat/store/blocked-draft.store.ts apps/tianshu-desktop/src-react/domains/ai/chat/lib/error-message.ts apps/tianshu-desktop/src-react/domains/ai/new-task/lib/dispatch.ts apps/tianshu-desktop/src-react/domains/ai/chat/components/ChatInput.tsx apps/tianshu-desktop/tests/ai/new-task-dispatch.test.ts apps/tianshu-desktop/tests/ai/error-message.test.ts apps/tianshu-desktop/tests/ai/chat-input-blocked-draft.test.tsx > /tmp/tr-parkings/p3/t3-eslint.log 2>&1; echo "eslint exit=$?"
cd "$W" && rtk proxy node node_modules/.bin/prettier --check apps/tianshu-desktop/src-react/domains/ai/chat/store/blocked-draft.store.ts apps/tianshu-desktop/src-react/domains/ai/chat/lib/error-message.ts apps/tianshu-desktop/src-react/domains/ai/new-task/lib/dispatch.ts apps/tianshu-desktop/src-react/domains/ai/chat/components/ChatInput.tsx apps/tianshu-desktop/tests/ai/new-task-dispatch.test.ts apps/tianshu-desktop/tests/ai/error-message.test.ts apps/tianshu-desktop/tests/ai/chat-input-blocked-draft.test.tsx > /tmp/tr-parkings/p3/t3-prettier.log 2>&1; echo "prettier exit=$?"
cd "$W/apps/tianshu-desktop" && rtk proxy node ../../node_modules/.bin/tsc --noEmit > /tmp/tr-parkings/p3/t3-tsc.log 2>&1; echo "tsc exit=$?"
```

预期全部 `exit=0`。

#### Step 6: 提交

```bash
cd "$W" && /usr/bin/git -C "$W" add apps/tianshu-desktop/src-react/domains/ai/chat/store/blocked-draft.store.ts apps/tianshu-desktop/src-react/domains/ai/chat/lib/error-message.ts apps/tianshu-desktop/src-react/domains/ai/new-task/lib/dispatch.ts apps/tianshu-desktop/src-react/domains/ai/chat/components/ChatInput.tsx apps/tianshu-desktop/tests/ai/new-task-dispatch.test.ts apps/tianshu-desktop/tests/ai/error-message.test.ts apps/tianshu-desktop/tests/ai/chat-input-blocked-draft.test.tsx
cd "$W" && /usr/bin/git -C "$W" commit -m "feat(chat): 新任务页首条消息被 Hook 拦截时草稿回填到会话输入框（挂账清偿批 3）"
```

---

## 不在本批（控制器裁定，执行记录里逐条对应）

- **远程主机下拦截草稿回填**：维持裁定 R80 的既定范围（拦截只经流内 chunk 到达、send 不拒绝），spec §5.12 已列为已知行为。
- **回填附件**（图片 / 文件 / 技能引用）：只回填文本，附件不回填——新任务页的引用是结构化对象，不进输入框文本；记入台账 P3-171 (17) 的清偿说明。
- **服务端四处本地异步轮询助手**（`automation-scheduler.spec` 的 `waitForDb`、`graph-api.spec` / `webhook.spec` 的 `waitFor`、`automation-save-enabled.spec` 的 `waitForDb`）收敛到 `waitForAsync`：不在本战线，台账登记。
- **`tsconfig.e2e.json` 全图开 `erasableSyntaxOnly`**：静态类型图里还有 34 处 / 18 文件，多数在冒烟时被 stub 掉的模块里（`chat.service.ts` 七处等），与运行时无关；守卫只圈运行时闭包。
- **CI 接入 `test:e2e:uitest`**：CI 的 node 26 现在跑得动，但需要浏览器二进制（无网即 SKIP），是否进 CI 归人。
- **`member-guard` 之外的固定 sleep**：只修本批命中的这一处，其余套件遇到实例再评估。
- **P3-172 (16) a**（已自动决议的审批请求）已核实为非问题，只在收官文档登记，不改码。
- **P3-171 (5)(7)(3-移动端)(19) 与各重构项**、spec §10 八项：维持挂账 / 属新需求。

## 执行记录（2026-12-21）

分支 `chore/session-hooks-parkings-3`（worktree `.claude/worktrees/session-jsonl-hooks`），基线 main `8aabd72a`。三个任务各派一名全新实现者（sonnet，串行，R168），三任务做完后做一次整分支审阅（opus）→ 修复轮 1（十条 Minor 采纳五条 + 两处格式归一）→ 范围化复审 → 终验矩阵首跑暴露服务端 lint 红 → 修复轮 2（测试侧）→ 范围化复审 → 终态树矩阵复跑。上文各任务里的逐字代码是「处方」，凡与本节冲突以本节与 spec §5.13 为准；裁定的权威副本在 spec §5.13「执行期裁定」表（R163–R178）。

### 提交

| 环节 | 提交 |
|---|---|
| 本计划 | `70ed7519` |
| Task 1（`test:e2e:uitest` 回到 Node 26） | `caf63c5d` |
| Task 2（`member-guard` 固定等待换轮询） | `f2501db6` |
| Task 3（新任务页拦截草稿回填） | `e9b99dd0` |
| 审阅修复轮 1（Minor 1 / 2 / 3 / 7 / 8 + 两处格式归一） | ``c084714a`` |
| 修复轮 2——终验 lint 红（测试侧） | ``8691c8fa`` |
| 收官文档 | 本提交 |

### 各项落点

| 项 | 落点 | 证据 |
|---|---|---|
| 运行时闭包内五处构造参数属性 | `automation.repo.ts`（`disabledTools`）、`recorder-host.ts`（`deps`）、`uitest-browser.ts`（抽 `interface UitestHostDeps`）、`connections.ts`（`failureMessage`，赋值先于 `setState("closed")`）、core 的 `uitest/interpolate.ts`（`UitestVarError.variable`） | 既有单测零改动：桌面定向 41 文件 / 1262 条、core uitest 12 文件 / 424 条全绿；`tsc` 与 `tsc -p tsconfig.e2e.json` 均 0 |
| 守卫 | 新建 `tests/ai/uitest/e2e-uitest-graph.test.ts`（六条断言，进常规单测集） | 改前实测恰两条红（旗标行计数 0；不可擦除语法五行带 `file:line`，与计划逐一吻合），改后 6 / 6；TS 程序约 0.56 秒 |
| 自重启 | `e2e-uitest-smoke.ts`：`process.features.typescript === "strip"` 免重启、execArgv 防循环、只带 `--experimental-strip-types` | 守卫第 1 / 2 条钉住旗标行恰一行且代码位无 transform-types；任何 Node 版本至多重启一次 |
| 路径 S 的 macOS 缺口（计划外，R170） | 冒烟脚本 `recSSelect`：darwin 下键入选项文案首字走前导查找；夹具选项文案加拉丁首字前缀 | 一次性探针实测（见「计划与实际的订正」）；Node 26.7.0 实跑 61 条全过 |
| `member-guard` 十处固定等待 | `test/support/wait-for.ts` 增 `waitForAsync`；套件内助手 `waitForAuditCount(before)` 与 `latestAuditLog(before, action)`（行数闸 + 动作闸） | `wait-for.spec.ts` 四条；改前探针（审计落库拖慢 300ms）7 红 + 2 条假绿，改后同探针 22 / 22；三轮隔离复跑 22 / 22 |
| 新任务页拦截草稿回填 | 新建 `chat/store/blocked-draft.store.ts`；`chat/lib/error-message.ts` 的 `isHookPromptBlocked`；`new-task/lib/dispatch.ts` 登记；`chat/components/ChatInput.tsx` 消费 | `tests/ai/chat-input-blocked-draft.test.tsx`（5 条，含 StrictMode 双跑恰一次与焦点断言）、`new-task-dispatch.test.ts`（+3 条，含「草稿带文件引用时登记的是原文、不含注入块」）、`error-message.test.ts` |

守卫的六条断言：自重启旗标行恰一行且代码位无 transform-types；`PINNED` 五文件在守卫范围（防「遍历失效悄悄缩成空集」）；闭包不含 `WATCH` 清单（11 个 node-only 文件）；`@tianshu/core/*` 运行时导入都已登记 `coreSubpaths`；`hookFileUrl("*.ts")` 都已知；闭包文件 ∪ core 拷贝件闭包在 `erasableSyntaxOnly + noResolve` 下零 TS1294。运行时闭包实测 = 桌面 83 文件 ∪ core 拷贝件 33 文件 = 116 根文件。

### 验证矩阵

脚本 `/tmp/tr-parkings/p3/matrix-b3.sh p3`（= 批 3 终验矩阵 + 服务端 E2E 冒烟 + uitest E2E 冒烟 + 其后重导出 openapi；全部经 `rtk proxy`、输出重定向、看真实退出码；server 步骤顺序 build → bundle → `export-openapi` → jest）。

**终态树 `8691c8fa`**：14:51:02–15:00:24，首跑全零

| 步骤 | 实测 |
|---|---|
| 共享包重建（protocol + core） | 均 exit 0 |
| packages vitest 全量 | exit 0（60 文件 / 1059 条） |
| 桌面 vitest 全量 | exit 0（639 文件 / 7430 条） |
| 桌面 typecheck（三段） | exit 0 |
| 根 lint / 服务端 lint | 均 exit 0 |
| `npm run check:drift` | exit 0（59 对——告警 0 / 错误 0） |
| 服务端 `nest build` / bundle / `export-openapi` | 均 exit 0 |
| 服务端 jest 全量 | exit 0（160 套件 / 1739 条） |
| E2E 模块图静态核查 | exit 0（闭包 79 文件；`@tianshu/core/hooks` 与 `session-transcript` 不在图内） |
| 桌面 E2E `test:e2e:server` | exit 0（64 / 64） |
| **uitest E2E `test:e2e:uitest`（本批起 Node 26 可跑）** | exit 0（Node v26.7.0；61 条 PASS、0 FAIL、0 SKIP，约 4 分 36 秒） |
| E2E 后重导出 openapi | exit 0 |
| 终验后工作树 | 干净（`tracked-changes-after=0`） |

**首跑（树 `c084714a`，14:34:36–14:46:24，与只读的范围化复审并行）两步 exit 1，其余全零**：

- 服务端 lint（type-aware）：本批两个服务端测试文件过不了——`wait-for.spec.ts` 四条 error（三条 async 无 await 的断言回调、一条刻意混用的 `no-misused-promises`），`member-guard.spec.ts` 被 `--fix` 去掉 17 处多余的 `!`。Task 2 的简报与修复轮 1 的总检查都只跑了 prettier 与桌面 eslint、没跑服务端 eslint（控制器疏漏）→ 修复轮 2（R178）。
- 桌面 vitest：`tests/ai/console/relay-transport.test.ts`「request 超时拒绝」报 `relay 启动超时，输出:`——该用例起的真 relay 子进程 8 秒内零输出（639 文件里 638 过、7430 条里 7429 过）。该文件与其被测源不在本批改动面；矩阵结束后单文件隔离重跑 5 / 5。终态树全量复跑该文件通过——负载抖动性质（起真 relay 子进程的 8 秒启动窗在全量并行下被饿死），台账 P3-172 (16) g) 入册观察，不改码。

终态树矩阵首跑服务端 jest 全绿（未命中下面两条已登记的抖动）。

**服务端整套满负载复跑**（并行 8 worker 一轮跑完再跑下一轮）：修复轮前的树（`e9b99dd0`）8 轮（14:00:42–14:05:36，160 套件 / 1739 条）——`member-guard` 八轮零命中（批 2 同口径 8 轮命中 1 次），目标抖动消除；另有两条既有套件各红一轮（见「残留」第 4 条，R175）。终态树（`8691c8fa`）再跑 8 轮（15:00:57–15:05:31）——八轮全零、`member-guard` 零命中，已登记的两条抖动未命中（低概率，不构成反证）。

**未复验的两项**：其它平台（Windows / Linux）的方向键分支在分流改动后没有对应环境复跑（分支代码零变化）；缺省未开 type stripping 的老 Node 上的自重启兼容分支未实跑（本机 `.native-node` 是 Node 26 的 ABI，R165）。

### 计划与实际的订正

- **路径 S（Task 1 Step 7，计划外）**：首跑止于路径 S「下拉框的 select 步未上浮」。一次性探针实测本机 Chrome for Testing chromium-1255：闭合 `<select>` 聚焦后 ArrowDown 不改选、不派发 input / change（headed / headless 皆然，再按 Enter 也不改）；键入选项文案首个拉丁字母走 Blink 前导查找会改选并派发受信事件；中文文案不行。判为既有平台缺口、并入本批修（R170）；uitest spec 裁定 134「不加平台分支」被实证取代（R171）。
- **守卫测试两条断言**：计划的 `toContain` / `toMatch` 改成计数形——失败时不把九千行脚本整段打进日志（计划提交前自查改掉）。
- **`wait-for.spec.ts`（Task 2 Step 1）**：计划第三条「同步 `waitFor` 传异步断言」的反例留下一个被丢弃的拒绝，Node 缺省 `--unhandled-rejections=throw` 下击穿 jest worker——实现者上报 NEEDS_CONTEXT，裁定改四条（R172）。换后的第 4 条又被整分支审阅指出是空转测试（回调是同步的，对 `waitFor` 的任何实现都绿）——修复轮 1 改成把闸门的 Promise 返回给 `waitFor`。终验 lint 再改一处形态：前三条的断言回调由 async 无 await 改成「返回 Promise 的非 async 箭头函数」（`require-await`），第 4 条的刻意混用加一行 `no-misused-promises` 豁免（R178）。
- **探针预期（Task 2 Step 3）**：计划预期九红，实得 7 红 + 2 条假绿（`直连腿` 与 `via 白名单外`：上一用例迟到的 authFail 行凑成 `before + 1`、action 恰同为 authFail）。裁定接受（R173）。
- **计划外加一处等待**：`直插 revoked 状态行同拒` 是整套件唯一一条不等自己审计行的用例，补 `waitForAuditCount(before)`（R174）；修复轮 1 再给 `latestAuditLog` 加行数闸（先等行数增到 `before + 1`、再核对 action），两条形态 C 用例补取 `before`。
- **计划处方带来的冗余非空断言**：`latestAuditLog` 末尾 `return log!` 使返回类型非空，计划在调用点写的 `log!.xxx` 是多余的——服务端 lint 的 fixer 去掉 17 处（修复轮 2 接受）。
- **固定等待处数**：计划先写「十一处」，实测十二处 = 十处「睡后即断言」+ 两处在轮询循环内（节流用例的 50ms 与 `readLogsUntil` 的 100ms，不动）。
- **Task 3 简报两处笔误**：store 文件名三处误写成连字符（同目录惯例是点风格 `blocked-draft.store.ts`）；dispatch 测试的 `beforeEach` 缺 `toastMock.error.mockReset()`（不补则 `waitFor(toHaveBeenCalled)` 被历史调用短路）——实现者做了最小修正。
- **漂移基线**：`automation-repository` 对 874 → 876，恰用尽容差 2；计划只在告警时 rebase，修复轮 1 主动 `--rebase` 重置并补 note（清单 diff 只此一处）。

### 审阅

- **整分支审阅**（opus，`70ed7519..e9b99dd0`，17 文件）：Spec 合规，**Approved——0 Critical / 0 Important / 10 Minor**。
- **修复轮 1**（→ ``c084714a``）：Minor 1 `wait-for.spec.ts` 第 4 条改成把闸门的 Promise 返回给 `waitFor`（原写法对任何实现都绿）；Minor 2 `latestAuditLog` 加行数闸（先等行数增到 `before + 1` 再核对 action）、两条形态 C 用例补取 `before`；Minor 3 `automation-repository` 漂移基线 `--rebase` 到 876 并补 note（清单 diff 只此一处）；Minor 7 Task 3 测试补 StrictMode 用例、焦点断言、带文件引用的原文断言；Minor 8 `recSSelect` 注释去重；守卫测试与 `wait-for.spec.ts` 两处 prettier 归一。未采纳、记台账的五条：Minor 4（守卫路径分隔符未归一——仓里已裁定不做 Windows 测试适配）、Minor 5（`resolveRelative` 不认 `.js` 后缀，今天无断链）、Minor 6（`WATCH` 是黑名单、`COPIED_DESKTOP` 键不查是否仍被引用）、Minor 9（回填的晚到与滞留两个 UX 边角）、Minor 10（`waitFor` 的 `() => void` 类型口子）。
- **范围化复审 1**（sonnet）：七条全部 ADDRESSED（第 4 条回调真返回闸门 Promise、三种退化实现都会红；`latestAuditLog` 两道闸、8 处调用全带 `before`；清单只此一处变化；StrictMode / 焦点 / 带引用三条用例均有判别力；两个文件 prettier 全绿），修复 diff 无新问题。
- **修复轮 2**（终验 lint 红，→ ``8691c8fa``）：终态 lint 修复（见上）——`wait-for.spec.ts` 前三条的断言回调改成「返回 Promise 的非 async 箭头函数」，第 4 条的刻意混用加一行带说明的 `no-misused-promises` 豁免；`member-guard.spec.ts` 17 处多余的 `!` 由 lint `--fix` 去掉
- **范围化复审 2**（sonnet）：三条全部 ADDRESSED（前三条用例在转调同步 `waitFor` / 只调一次断言 / 到点不重抛三类错误实现下仍红；豁免只压住那一行、说明与 `wait-for.ts` 实况相符；17 处逐处核对、零运行时差异），修复 diff 无新问题

### 残留

1. **未复验**：其它平台的方向键分支、老 Node 的自重启兼容分支（见上）。上一批留下的两点未变——`quitAndInstall` 未在打包态实跑；`test:e2e:server` 的首用浏览器下载在慢网络下必红（台账 P3-170 (14) 余下两点）。上一批「`npm run test:e2e:uitest` 未实跑」这条自本批解除。
2. **CI 未接入 `test:e2e:uitest`**：node 26 已跑得动，但需要浏览器二进制（无网即 SKIP），是否进 CI 归人（台账 P3-170 (12)）。
3. **守卫的三处已知盲区**（台账 P3-170 (12)）与**草稿回填的四处已知局限**（台账 P3-171 (17)：只回填文本、远程不回填、晚到的拦截会抢焦点、没人取走的草稿留到应用退出）。
4. **服务端套件仍有两条既有负载抖动（未修，R175）**与 `waitFor` 的类型口子、四处本地异步轮询助手（台账 P3-172 (16) d) e) f)）；桌面 `tests/ai/console/relay-transport.test.ts` 起真 relay 子进程的 8 秒启动窗在全量并行负载下饿死过一次（台账 P3-172 (16) g)）——满负载终验命中时隔离重跑，别当回归查。
5. **仍挂账**（复杂度台账）：零 hook 配置下每回合的毫秒级开销（P3-171 (15)(23)、P3-172 (10)）、`tool-gate.ts` 硬线去重、`chat-runner.service.ts` 外迁、桌面 `session-transcript.ts` 拆分、长寿命进程的门面会话态、twin 收编（P3-172 (9)，2027-06-30 前）；功能缺口与 spec §10 的后续项属新需求。
