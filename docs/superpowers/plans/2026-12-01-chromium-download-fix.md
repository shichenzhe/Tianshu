# 浏览器下载档双维度修复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 双端 chromium 下载链双病灶修复（cft/browserVersion URL + zip 归位），E2E 首跑钉 happy path 证据。

**Architecture:** 双端同构同修一次 task（desktop binary-resolver.ts 主锚单测 + server uitest-browser-supply.ts mirror + drift 对子登记），E2E 证据钉独立 task（复用杂项批 UITEST_BROWSER_PATH 中继链零改动）。

**Tech Stack:** 无新依赖；node fs rename 归位；fetch 默认 redirect follow（307→googleapis）。

**Spec:** `docs/superpowers/specs/2026-12-01-chromium-download-fix-design.md`（摸底实证三链+五设计决定）

## Global Constraints

- URL 照抄官方 dry-run 实证形态：`https://cdn.playwright.dev/builds/cft/{browserVersion}/{cftPlatform}/chrome-{cftPlatform}.zip`——**勿自创路径**
- cftPlatform 映射：win32→`win64`（实证）；mac/linux 按 playwright-core hostPlatform 实况核对后落码（勿凭预期）
- browsersJson 注入面扩形 `{revision, browserVersion}`——browserVersion 必传非可选，读取失败走既有 catch 降级
- 归位：解压后 rename `chrome-{cftPlatform}` → `chromium-{revision}`；findExecutable/installationComplete/INSTALLATION_COMPLETE 标记语义**零改动**
- 降级链四档语义不变（env/cached/downloaded/channel）；单测改锚不降强度
- main 直进、git add 只加自己的文件（并行会话同在 main）、中文 commit + `Co-Authored-By: Claude Code <noreply@anthropic.com>` 尾注
- 禁用 git worktree/junction 对照（历史事故）；双端 typecheck；desktop vitest 本机基线在册（~115——验收以改动相关测试单跑为准）

## Review Focus

1. **downloaded 档行为闭环**：下载→解压→归位→可执行命中→标记落盘→二次 resolve 命中 cached——T1 单测锚+T2 E2E 实证双钉
2. **cftPlatform mac/linux 实况核对**：实现者报告核对证据（coreBundle hostPlatform 段引文），勿预期落码——T1 钉
3. **降级链四档语义保真**：任一环失败仍降级 Edge（catch 面不收窄）；env 档零影响——T1 钉
4. **双端同构一致性**：drift check 0 ALERT（新对子登记+基线固化）——T1 钉
5. **E2E 证据真实性**：产物+INSTALLATION_COMPLETE 实证（非跳过/伪造/仅日志打印）——T2 钉

---

### Task 1: 双端修复+单测改锚+drift 登记

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/binary-resolver.ts`（:24 CDN_BASE / :48 :55-56 :69 :100-104——URL 模板 cft/browserVersion + cftPlatform 映射 + browsersJson 扩形 + 解压后归位 rename）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（readChromiumRevision 调用链扩传 browserVersion）
- Modify: `apps/tianshu-server/src/modules/team/uitest-browser-supply.ts`（同构同修——与 desktop 逐行对齐）
- Modify: `apps/tianshu-server/src/modules/team/uitest-executor.service.ts`（readRevision 注入链扩传 browserVersion）
- Test: `apps/tianshu-desktop/tests/uitest/binary-resolver.test.ts`（:27 CDN 断言 / :279-294 zipName 四平台锚 / layout 用例——URL 改 CFT 形态+归位断言新增；desktop 是唯一直测锚——server 零直测属直摘先例，mirror 一致性归 drift）
- Modify: `packages/tianshu-core/scripts/drift-manifest.json`（登记 binary-resolver.ts ↔ uitest-browser-supply.ts 对子——读 manifest 实况定编辑形态；`npm run check:drift` 固化基线）

**Interfaces:**
- Produces: 修复后的 resolveChromiumBinary（deps.browsersJson: `{revision: string; browserVersion: string}`）——T2 E2E 消费其下载产物

- [ ] **Step 1: cftPlatform 实况核对**——playwright-core hostPlatform 段（coreBundle.js 或 registry 源码）引文入报告：win64（已证）/mac/linux 三平台 CFT 命名
- [ ] **Step 2: desktop 修复**（URL+映射+扩形+归位 rename——归位失败走既有 catch；标记语义零改动）
- [ ] **Step 3: 单测改锚**（URL 断言 CFT 形态+zipName 锚+归位断言——downloaded 档闭环用例：解压产 chrome-{platform}/ 顶层→归位→命中+标记→二次 resolve cached）
- [ ] **Step 4: server 同构同修**（逐行对齐 desktop）+ drift 对子登记固化
- [ ] **Step 5: 验证**——desktop `binary-resolver.test.ts` 单跑绿 + server `uitest-executor.service.spec.ts` 绿（mock 行为不变）+ 双端 typecheck + `npm run check:drift` 0 ALERT
- [ ] **Step 6: Commit** `fix: chromium 下载链 cft URL 与归位双修——双端同构（浏览器下载档批 Task 1）`

### Task 2: E2E 首跑证据钉

**Files:**
- Test: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（读实况——CHROMIUM_CACHE_DIR :129 / junction :911 / installDir 接线 :1402 既有机制零改动原则；仅加证据采集：downloaded 档产物+INSTALLATION_COMPLETE 断言，如已有等价断言则复跑取证）

**Interfaces:**
- Consumes: T1 修复后的下载链（真下载 ~200MB 一次，后续 cached）

- [ ] **Step 1: 实况读**——e2e-smoke 既有断言面（chromium 解析链路是否已有产物断言；杂项批 7fce4603 的复用机制接点）
- [ ] **Step 2: 证据钉**（跑 `npm run test:e2e:uitest`——downloaded 档 happy path；产物+标记实证；若无断言面则补最小断言）
- [ ] **Step 3: Commit**（如有改动）`test: e2e chromium 首跑证据钉——downloaded 档 happy path（浏览器下载档批 Task 2）`

## Model plan

- T1 sonnet；T2 sonnet；final review opus
