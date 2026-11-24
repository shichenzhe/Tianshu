# 桌面端更新源切换 GitHub Releases 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 桌面端自动更新源从空配置（禁用态）切换为直接指向 GitHub Releases（`shichenzhe/Tianshu`），网络安全门豁免域同步适配。

**Architecture:** electron-updater 的 github provider 以 `electron-builder.json5` 的 `publish` 为唯一真源，打包时固化进 `resources/app-update.yml`，运行时原生读取；`init-updater.ts` 删掉 generic 覆盖逻辑，开发态跳过更新检查。更新流量三域（API/重定向/资产 CDN）进 `Constants.UPGRADE_HOSTS` 供网络安全门豁免。

**Tech Stack:** Electron 44 / electron-updater 6 / electron-builder / Vitest

**Spec:** `docs/superpowers/specs/2026-11-24-github-release-updater-design.md`

## Global Constraints

- 仓库公开（`github.com/shichenzhe/Tianshu` 匿名 API 200 已验证）是免 token 前提；不引入 GH_TOKEN。
- IPC 事件名不变：`update-not-available` / `update-available` / `update-error` / `update-downloaded`（IPC 通道）与 `check-for-updates` / `install-update`（ipcMain 频道），渲染端零改动。
- 开发态（`!app.isPackaged`）不检查更新，但"检查更新"菜单必须始终有响应（回发 `update-not-available`）。
- CI 侧不动：仍 `--publish never` + softprops attach Release。
- Prettier：双引号、分号、printWidth 80、无尾随逗号。

## Review Focus

1. **仓库转私有** → 检查更新必然失败：预期回发 `update-error`（渲染端有提示）且不崩、不假报"无更新"。网络行为无测试，人工验收时留意 error 路径日志（`Log.error("更新错误：…")`）。
2. **GitHub 匿名 API 限流（60 次/时/IP）** → 同走 error 路径；频繁手动"检查更新"可能触发，属预期降级。
3. **GitHub Release 为 draft** → electron-updater 默认忽略 draft，检查结果为"无更新"；发版时 Release 必须为正式发布态。
4. **dev 态菜单响应**：`tests/electron/init-updater.test.ts` 用例 1 覆盖。
5. **豁免域列表精确性**：`Constants.UPGRADE_HOSTS` 恰为三域不多不少；归一化行为由 `tests/security/domain-policy.test.ts` 覆盖，常量值在 Task 1 Step 6 人工核对。

---

### Task 1: 网络安全门豁免域适配（数组签名 + UPGRADE_HOSTS）

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/security/domain-policy.ts:93-104`（`buildExemptDomains`）
- Modify: `apps/tianshu-desktop/electron/Constants.ts:5-6`（UPGRADE_URL 旁新增 UPGRADE_HOSTS）
- Modify: `apps/tianshu-desktop/electron/Application.ts:351-354`（调用点）
- Test: `apps/tianshu-desktop/tests/security/domain-policy.test.ts:123-134`

**Interfaces:**
- Consumes: 无
- Produces: `buildExemptDomains(providerBaseUrls: string[], upgradeHosts: string[]): string[]`（第二参数语义从单个升级 URL 改为主机名/URL 列表，元素均可为裸主机名或完整 URL）；`Constants.UPGRADE_HOSTS: string[]`（恰为 `["api.github.com", "github.com", "objects.githubusercontent.com"]`）

- [ ] **Step 1: 改写 `tests/security/domain-policy.test.ts:123-134` 的 `buildExemptDomains` 用例（先红）**

```ts
describe("buildExemptDomains", () => {
  it("provider 域归一化 + loopback + 升级域主机名列表；空列表忽略", () => {
    const out = buildExemptDomains(
      ["https://Api.OpenAI.com/v1", "http://localhost:11434"],
      ["update.example.com", "https://gh-proxy.example.com/prefix"],
    );
    expect(out).toContain("api.openai.com");
    expect(out).toContain(LOOPBACK_DOMAINS[0]);
    expect(out).toContain("update.example.com");
    expect(out).toContain("gh-proxy.example.com");
    expect(buildExemptDomains([], [])).toEqual(LOOPBACK_DOMAINS);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-desktop && npx vitest run tests/security/domain-policy.test.ts`
Expected: FAIL（当前签名第二参收单个 string，数组传参类型不匹配）

- [ ] **Step 3: 实现三处改动**

`domain-policy.ts`（签名数组化，拼接处展开）：

```ts
export function buildExemptDomains(
  providerBaseUrls: string[],
  upgradeHosts: string[],
): string[] {
  const out = new Set<string>(LOOPBACK_DOMAINS);
  for (const raw of [...providerBaseUrls, ...upgradeHosts]) {
    const host = hostFromUrl(raw);
    const norm = host ? normalizeDomain(host) : normalizeDomain(raw);
    if (norm) out.add(norm);
  }
  return [...out];
}
```

`Constants.ts`（UPGRADE_URL 暂保留，Task 2 才删——init-updater 仍引用）：

```ts
// 更新流量域（GitHub Releases：清单 API + 下载重定向 + 资产 CDN），
// 网络安全门豁免域用；仓库转私有则更新不可用
static readonly UPGRADE_HOSTS: string[] = [
  "api.github.com",
  "github.com",
  "objects.githubusercontent.com",
];
```

`Application.ts:351-354` 调用点：`buildExemptDomains(providerDomains, Constants.UPGRADE_HOSTS)`。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd apps/tianshu-desktop && npx vitest run tests/security/domain-policy.test.ts`
Expected: PASS

- [ ] **Step 5: typecheck 确认调用点无残留**

Run: `npm run typecheck`（仓库根）
Expected: PASS（Application.ts 传数组匹配新签名；init-updater 仍用 UPGRADE_URL 合法）

- [ ] **Step 6: 人工核对 `Constants.UPGRADE_HOSTS` 恰为三域（Review Focus 5）**

- [ ] **Step 7: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/security/domain-policy.ts apps/tianshu-desktop/electron/Constants.ts apps/tianshu-desktop/electron/Application.ts apps/tianshu-desktop/tests/security/domain-policy.test.ts
git commit -m "refactor: 网络安全门豁免域改主机名列表，更新域指向 GitHub"
```

### Task 2: init-updater 改造（删 generic 覆盖逻辑，dev 态跳过）

**Files:**
- Modify: `apps/tianshu-desktop/electron/init-updater.ts`（全文重写，91 行 → 约 80 行）
- Modify: `apps/tianshu-desktop/electron/Constants.ts`（删 `UPGRADE_URL`，行 5-6）
- Test: `apps/tianshu-desktop/tests/electron/init-updater.test.ts`（新增）

**Interfaces:**
- Consumes: 打包时固化的 `resources/app-update.yml`（Task 3 的 publish 配置生成）
- Produces: `initUpdater(win: BrowserWindow): void`（签名不变）；模块顶层仍注册 `ipcMain.on("install-update")`。IPC 事件名与载荷逐字不变。

- [ ] **Step 1: 新增 `tests/electron/init-updater.test.ts`（先红）**

```ts
// init-updater 直测：dev 态回发 update-not-available 且不触碰更新器；
// packaged 态读打包元数据（app-update.yml）检查更新并注册事件回发。
// electron / electron-updater 全 mock（无 dev-app-update.yml 调测配置）。
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ isPackaged: false }));
const sends: string[] = [];

vi.mock("electron", () => ({
  BrowserWindow: class {},
  app: {
    get isPackaged() {
      return state.isPackaged;
    },
  },
  ipcMain: { on: vi.fn() },
}));
vi.mock("electron-updater", () => ({
  autoUpdater: {
    checkForUpdates: vi.fn(() => Promise.resolve()),
    on: vi.fn(),
    autoDownload: false,
    logger: null,
  },
}));
vi.mock("../../electron/commons/Log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { ipcMain } from "electron";
import { autoUpdater } from "electron-updater";
import { initUpdater } from "../../electron/init-updater";

const makeWin = () =>
  ({
    webContents: { send: (c: string) => sends.push(c) },
  }) as never;

beforeEach(() => {
  state.isPackaged = false;
  sends.length = 0;
  vi.mocked(autoUpdater.checkForUpdates).mockClear();
  vi.mocked(autoUpdater.on).mockClear();
});

describe("initUpdater", () => {
  it("开发态：回发 update-not-available，不初始化更新器", () => {
    initUpdater(makeWin());
    expect(sends).toEqual(["update-not-available"]);
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled();
    expect(autoUpdater.on).not.toHaveBeenCalled();
  });

  it("打包态：检查更新并注册事件回发", () => {
    state.isPackaged = true;
    initUpdater(makeWin());
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1);
    const events = vi.mocked(autoUpdater.on).mock.calls.map((c) => c[0]);
    expect(events).toEqual(
      expect.arrayContaining([
        "update-not-available",
        "update-available",
        "error",
        "download-progress",
        "update-downloaded",
      ]),
    );
  });

  it("打包态 check-for-updates IPC：再次触发检查", () => {
    state.isPackaged = true;
    initUpdater(makeWin());
    vi.mocked(autoUpdater.checkForUpdates).mockClear();
    const handler = vi
      .mocked(ipcMain.on)
      .mock.calls.find((c) => c[0] === "check-for-updates")?.[1] as () => void;
    handler();
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-desktop && npx vitest run tests/electron/init-updater.test.ts`
Expected: FAIL——当前实现 UPGRADE_URL 为空走 disabled 分支，打包态用例期望 `checkForUpdates` 被调用却未发生（dev 态用例对当前实现即通过，属预期）

- [ ] **Step 3: 重写 `electron/init-updater.ts`**

```ts
import { autoUpdater } from "electron-updater";
import { ipcMain, BrowserWindow, app } from "electron";
import Log from "./commons/Log";

let mainWindow: BrowserWindow | null = null;

export const initUpdater = (win: BrowserWindow) => {
  mainWindow = win;

  // "检查更新"菜单始终有响应：dev 态不检查更新（无 dev-app-update.yml
  // 调测配置；打包态读打包时固化的 app-update.yml——publish 真源在
  // electron-builder.json5，github provider），直接回发"无新版本"
  const checkForUpdates = () => {
    if (!app.isPackaged) {
      mainWindow?.webContents.send("update-not-available");
      return;
    }
    autoUpdater.checkForUpdates().catch((error) => {
      Log.error("检查更新失败：", error?.message || String(error));
    });
  };

  ipcMain.on("check-for-updates", () => {
    checkForUpdates();
  });

  if (!app.isPackaged) {
    Log.info("开发态跳过自动更新初始化");
    return;
  }

  Log.info("初始化更新。。。");
  autoUpdater.logger = Log;
  autoUpdater.autoDownload = true;

  checkForUpdates();

  autoUpdater.on("update-not-available", () => {
    Log.info("无新版本");
    mainWindow?.webContents.send("update-not-available");
  });

  autoUpdater.on("update-available", () => {
    Log.info("检测到新版本");
    mainWindow?.webContents.send("update-available");
  });

  autoUpdater.on("error", (error) => {
    Log.error("更新错误：", JSON.stringify(error));
    mainWindow?.webContents.send("update-error", error.message);
  });

  autoUpdater.on("download-progress", (progress) => {
    Log.info(`下载安装包进度: ${progress.percent}%`);
  });

  autoUpdater.on("update-downloaded", () => {
    Log.info("下载完成，是否立即安装更新？");
    mainWindow?.webContents.send("update-downloaded");
  });
};

export const install = () => {
  autoUpdater.quitAndInstall();
};

ipcMain.on("install-update", () => {
  install();
});
```

- [ ] **Step 4: 删 `Constants.ts` 的 `UPGRADE_URL`（行 5-6，含注释）**

- [ ] **Step 5: 跑测试确认通过**

Run: `cd apps/tianshu-desktop && npx vitest run tests/electron/init-updater.test.ts`
Expected: PASS（三个用例全绿）

- [ ] **Step 6: typecheck**

Run: `npm run typecheck`（仓库根）
Expected: PASS（UPGRADE_URL 删除后无残留引用——Application.ts 已在 Task 1 切走）

- [ ] **Step 7: Commit**

```bash
git add apps/tianshu-desktop/electron/init-updater.ts apps/tianshu-desktop/electron/Constants.ts apps/tianshu-desktop/tests/electron/init-updater.test.ts
git commit -m "refactor: init-updater 改读打包元数据，开发态跳过更新检查"
```

### Task 3: 更新源配置与文档（electron-builder publish + update-server.md）

**Files:**
- Modify: `apps/tianshu-desktop/electron-builder.json5:20-24`（publish 配置）
- Modify: `docs/update-server.md`（全文改写为 GitHub Releases 用法）

**Interfaces:**
- Consumes: Task 2 的 init-updater（读打包元数据）；CI 发版流水线已有 latest*.yml 附 Release
- Produces: 打包产物 `resources/app-update.yml`（provider: github, owner: shichenzhe, repo: Tianshu）

- [ ] **Step 1: `electron-builder.json5` publish 改 github provider**

```json5
  // 自动更新真源：GitHub Releases（electron-updater github provider，
  // 公开仓库免 token；打包时固化进 resources/app-update.yml，运行时
  // 原生读取）。发版流水线 release.yml 已把安装包 + latest*.yml 附到
  // Release。仓库转私有则更新不可用。
  publish: {
    provider: "github",
    owner: "shichenzhe",
    repo: "Tianshu"
  },
```

- [ ] **Step 2: 改写 `docs/update-server.md`**

改写要点（措辞实现者自定，五点必须覆盖）：
1. 启用方式：本仓库 publish 配置已就绪，发版打 `v*` tag 即出包附 Release；
2. 更新流程：客户端启动检查 → 自动下载 → 提示安装；
3. 注意事项：Release 须为正式发布态（draft 被 electron-updater 忽略）、公开仓库前提、匿名 API 限流 60 次/时/IP；
4. generic 自建服务器用法降级为附注（Nginx 示例保留，注明须同时恢复 `setFeedURL` 与 `UPGRADE_URL` 式常量）；
5. 版本号取自 `package.json`，electron-updater 按 tag `v{version}` 匹配 Release。

- [ ] **Step 3: 完整打包验证（核心验收）**

Run: `npm run build`（仓库根；TypeScript 编译 + vite build + electron-builder 打包，maximum 压缩耗时数分钟）
Expected: 构建成功，无 GH_TOKEN 相关报错（`--publish never` 不上传，不应索要 token）

- [ ] **Step 4: 核对打包产物 app-update.yml**

Run: `cat apps/tianshu-desktop/release/0.1.1/win-unpacked/resources/app-update.yml`
Expected: 含 `provider: github`、`owner: shichenzhe`、`repo: Tianshu`、`updaterCacheDirName`（字段以实际生成为准，四项齐全即可）

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron-builder.json5 docs/update-server.md
git commit -m "feat: 更新源切换 GitHub Releases（electron-updater github provider）"
```

### Task 4: 全量验证收尾

**Files:** 无新增改动（纯验证）

- [ ] **Step 1: typecheck + lint**

Run: `npm run typecheck && npm run lint`（仓库根）
Expected: PASS

- [ ] **Step 2: 桌面端单测 + packages 单测**

Run: `npm run test`（仓库根；先桌面端单测再 test:packages）
Expected: PASS。注意：工作树存在既有未提交改动（`GraphRunTraceView.tsx` 及 server 侧测试文件）——若失败先 `git stash` 对照，区分本分支改动失败 vs 既有失败，勿误判勿回滚他人改动。

- [ ] **Step 3: 核对无残留引用**

Run: `rg -n "UPGRADE_URL" apps/tianshu-desktop --glob '!**/release/**'`
Expected: 无输出

- [ ] **Step 4: 复核 `Constants.UPGRADE_HOSTS` 三域（Review Focus 5 收尾）**

---

## Self-Review 记录

- **Spec coverage:** 设计 5 个改动点 + 测试节 → Task 1（改动点 3/4）、Task 2（改动点 2 + 测试节）、Task 3（改动点 1/5）、Task 4（留给实现者的验证）——全覆盖。
- **Step scan:** 每步一个动作；测试代码完整可直接抄写，实现给完整重写块，无 TBD、无勘误注。
- **Type consistency:** `buildExemptDomains(string[], string[])`；`Constants.UPGRADE_HOSTS: string[]`；调用点传参匹配。
- **Review Focus:** 5 条全部落位（1-3 人工验收、4 Task 2 测试、5 Task 1 Step 6 + Task 4 Step 4）。
- **Proportion:** 4 任务，测试与实现代码完整给出，长度与 spec 相当。
