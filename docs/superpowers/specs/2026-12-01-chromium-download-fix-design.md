# 浏览器下载档双维度修复批（Batch 17: Chromium Download Fix）设计（2026-12-01）

来源：杂项收尾批（2026-12-01）新发现台账项。用户拍板：**修复+E2E 证据钉两 task**（A）。

## 摸底实证（2026-12-01，全部命令可复现）

- **browsers.json（playwright-core v1.65.1，workspace 锁定版）**：chromium 条目 `{revision: "1255", browserVersion: "159.0.8154.6", title: "Chrome for Testing"}`——chromium 主包已是 CFT 构建
- **官方 CLI dry-run**（`node node_modules/playwright-core/cli.js install --dry-run chromium`）：
  - Download url：`https://cdn.playwright.dev/builds/cft/159.0.8154.6/win64/chrome-win64.zip`（**单 URL 无 fallback 行**）
  - Install location：`ms-playwright/chromium-1255`（安装布局仍 chromium-{revision}/——官方 CLI 把 zip 顶层归位到此名）
- **HEAD 探测**：官方 cft 路径 → **307 → `storage.googleapis.com/chrome-for-testing-public/159.0.8154.6/win64/chrome-win64.zip`**（fetch 默认 redirect follow 即可）；dbazure 镜像（prss.microsoft.com + dbazure 前缀）cft 路径 → **400**（该镜像不镜像 cft——旧 builds/ 路径专属，winldd 仍在用）
- **病灶双端同构**：desktop `electron/domains/ai/uitest/binary-resolver.ts`（:24 CDN_BASE / :48 :55-56 / :69 / :100-104 chromiumDownloadUrl）↔ server `src/modules/team/uitest-browser-supply.ts`（:37-38 / :70 :77-78 / :91 / :122-127）——server 头注自证「desktop 直摘逐行同源」
- **杂项批 Task 4 欠账**：e2e-smoke.ts UITEST_BROWSER_PATH 中继链已就位（7fce4603），「happy path 证据钉待上游修复后首跑」

## Intent 与 Why

双病灶使 downloaded 档恒不可达（URL 404 + 产位错位双杀）——dev/E2E 恒降级 Edge（有 warn 无产物无标记）。修复恢复 `cached→downloaded→Edge` 降级链的 downloaded 档真实可用，E2E 首跑钉 happy path 证据（杂项批欠账闭环）。

## 病灶与修法（双端同构同修）

1. **URL 模板**：`${CDN_BASE}/${revision}/chromium-${platform}.zip`（dbazure 旧 builds 路径+revision——对 CFT 构建 404）→ `https://cdn.playwright.dev/builds/cft/${browserVersion}/${cftPlatform}/chrome-${cftPlatform}.zip`（照抄官方 dry-run；307 follow 走 fetch 默认）
2. **归位**：CFT zip 顶层为 `chrome-{cftPlatform}/`，解压到 installDir 后须 rename → `chromium-{revision}/`（官方 Install location 布局对齐——`findExecutable`/`installationComplete`/`INSTALLATION_COMPLETE` 标记语义零改动）

## Goals

1. **双端下载链真修复**：URL cft/browserVersion + zip 归位；downloaded 档产出可执行+INSTALLATION_COMPLETE，二次 resolve 命中 cached
2. **单测锚**：URL 断言改 CFT 形态（win64 实证值）+归位断言（rename 语义）+降级链四档语义不变（env/cached/downloaded/channel）
3. **E2E 首跑证据钉**：e2e-uitest-smoke 真下载 happy path 绿（downloaded 档产物+标记实证入运行日志）

## Non-goals

- Docker 基座（env UITEST_BROWSER_PATH 命中不走下载链——不受影响）
- 大陆可达性优化（官方单 URL 现状照抄；下载失败降级 Edge 既有语义保持——spec 记录权衡即可）
- headless shell / ffmpeg / winldd 等其他包（本批只 chromium 主包）
- browsers.json 读取机制重构（dirname 拼取 exports-map 规避既有惯例保持）

## Anti-goals

- 动 findExecutable/installationComplete/标记语义（修复面收敛在 URL+归位+browsersJson 扩形）
- 为 E2E 绿而弱化断言/跳过降级链验证

## 设计决定（my call）

1. **browsersJson 注入面扩形** `{revision, browserVersion}`（双端调用方 desktop readChromiumRevision / server readRevision 注入链同步扩；browserVersion 必传非可选——v1.65.1 锁定在册，读取失败走既有 catch 降级 Edge）
2. **平台名映射 cftPlatform**：win32→`win64`（dry-run 实证）；darwin/linux 按 playwright-core hostPlatform 实况核对（coreBundle hostPlatform 段——实现时核对入报告；预期 mac-arm64/mac-x64、linux64 的 CFT 官方命名，勿凭预期落码）
3. **归位实现**：解压（既有 unzipImpl）后 rename `chrome-{cftPlatform}` → `chromium-{revision}`（node fs rename——失败走既有 catch 降级，不引入新错误面）
4. **drift manifest 登记** desktop binary-resolver.ts ↔ server uitest-browser-supply.ts 对子（mirror 面改动惯例——批 14 checkpoint-store 先例；本批前不在册，登记+基线固化）
5. **E2E 证据钉复用杂项批机制**（e2e-smoke UITEST_BROWSER_PATH 中继链零改动原则——T2 读实况接线，只加首跑证据采集不加机制）

## 留给 builder 的

- cftPlatform 映射的 mac/linux 实况核对（设计决定 2）
- 归位 rename 的边界（zip 顶层目录名从何得知——解压前读 zip 条目 or 固定拼 `chrome-${cftPlatform}`——读实况定，报告披露）
- 双端单测锚的具体改点分布（既有测试文件读实况）
- E2E 证据钉的日志采集形态

## 验收

- 双端单测绿（URL/归位/降级链锚——既有套件改锚不降强度）
- E2E e2e-uitest-smoke 首跑绿（真下载 happy path——产物+标记实证）
- drift check 0 ALERT（新对子基线固化）
- 双端 typecheck + 相关 lint 零新增
