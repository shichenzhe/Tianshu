# Windows 原生标题栏恢复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Windows 恢复固定配色的原生系统三按钮，同时保留与 macOS 一致的左侧栏布局。

**Architecture:** 继续使用共享 `windowFrameOptions` 统一主窗和文件窗标题栏配置，Windows 改为 hidden + 原生 overlay。移除自绘按钮及其 IPC、挂载点和测试，左侧 TopBar/GlobalSidebar 保持当前实现。

**Tech Stack:** Electron 44、React 19、TypeScript、Vitest、Testing Library。

**Spec:** `docs/superpowers/specs/2026-10-29-windows-native-titlebar-design.md`

## Global Constraints

- Windows 原生 overlay 固定 `{ color: "#ffffff", symbolColor: "#000000", height: 44 }`，不做主题同步。
- Windows/macOS 共用侧栏 Logo 行，TopBar 左侧间距不回退。
- macOS 和 Linux 窗口框行为不变；保留 `window:toggleFullScreen`。
- 不自动提交；不得运行会真实执行 `git reset --hard` 的全量测试套件。

## Review Focus

- 登录页没有自绘组件时必须仍由主窗口原生 overlay 提供系统按钮；由 Task 1 配置测试固定。
- 文件窗必须使用相同原生配置；由 Task 1 文件窗服务断言固定。
- 移除 IPC 后不得残留渲染层调用或无用翻译；由 Task 2 搜索和类型检查固定。
- 左侧布局不得在回退按钮时被一并恢复；由 Task 2 的平台布局测试固定。

---

### Task 1: 恢复 Windows 原生 overlay

**Files:**
- Modify: `electron/commons/window-frame.ts`
- Test: `tests/layout/window-frame.test.ts`
- Test: `tests/ai/file-window/file-window.service.test.ts`

**Interfaces:**
- Produces: `windowFrameOptions("win32", env)` 返回 hidden + 固定原生 overlay。

- [ ] **Step 1: 修改配置测试并验证失败**

将 Windows 开发/生产断言改为 `{ titleBarStyle: "hidden", titleBarOverlay: { color: "#ffffff", symbolColor: "#000000", height: 44 } }`；文件窗断言改为存在同值 overlay。
Run: `npx vitest run tests/layout/window-frame.test.ts tests/ai/file-window/file-window.service.test.ts -t "^(?!.*pickFile)"`
Expected: 当前 Windows 无 overlay，新增断言 FAIL，既有 pickFile 套件被排除。

- [ ] **Step 2: 实现并验证通过**

仅修改 `windowFrameOptions` 的 win32 分支，返回上述固定配置。
Run: `npx vitest run tests/layout/window-frame.test.ts tests/ai/file-window/file-window.service.test.ts -t "^(?!.*pickFile)"`
Expected: 全部 PASS。

### Task 2: 移除自绘按钮及专用 IPC，保留左侧布局

**Files:**
- Delete: `src-react/components/layout/window-controls.tsx`
- Delete: `src-react/components/layout/window-controls.api.ts`
- Delete: `tests/layout/window-controls.test.tsx`
- Delete: `tests/layout/login-window-controls.test.tsx`
- Modify: `electron/commons/window.service.ts`
- Modify: `electron/commons/ipc-channels.ts`
- Modify: `src-react/components/layout/MainLayout.tsx`
- Modify: `src-react/domains/ai/file-window/views/FileWindowView.tsx`
- Modify: `src-react/domains/user/views/LoginView.tsx`
- Modify: `src-react/i18n/locales/zh-CN/common.json`
- Modify: `src-react/i18n/locales/en-US/common.json`
- Modify: `src-react/domains/ai/file-window/components/FileWindowTabBar.tsx`
- Modify: `src-react/domains/ai/chat/components/detail-panel/DetailPanel.tsx`
- Test: `tests/ai/window-service.test.ts`
- Test: `tests/layout/topbar.test.tsx`
- Test: `tests/layout/global-sidebar.test.tsx`

**Interfaces:**
- Consumes: Task 1 的原生 Windows overlay。
- Produces: 仅保留原有 `window:toggleFullScreen`；不再有 `window:getState/minimize/toggleMaximize/close/stateChanged` 或 `WindowControls` 引用。

- [ ] **Step 1: 删除自绘实现及专用测试，恢复窗口服务范围**

删除四个自绘组件/API/测试文件；从 `WindowService`、IPC 白名单和窗口服务测试移除新增控制接口，仅保留原有全屏和快捷键逻辑。移除 MainLayout、FileWindowView、LoginView 的组件挂载和 import，删除四个窗口按钮翻译 key，恢复右侧占位注释为 Windows/Linux 原生 overlay 口径。

- [ ] **Step 2: 验证无残留及布局不回归**

Run: 搜索 `WindowControls|window:getState|window:minimize|window:toggleMaximize|window:stateChanged|windowControlFailed`，生产与测试代码均应无匹配。
Run: `npx vitest run tests/ai/window-service.test.ts tests/layout/window-frame.test.ts tests/layout/topbar.test.tsx tests/layout/global-sidebar.test.tsx tests/layout/main-layout.test.tsx tests/ai/file-window/file-window.service.test.ts -t "^(?!.*pickFile)"`
Run: `npm run typecheck`
Run: 对本次新增/修改且非既有 CRLF 问题的文件执行 targeted ESLint。
Expected: 相关测试通过、类型检查通过、无新增 lint 问题；TopBar/GlobalSidebar 的 Windows-macOS 左侧布局测试保持绿色。

- [ ] **Step 3: 实机检查并记录未覆盖项**

启动 Windows 桌面端，确认主窗、文件窗和登录页右上均为系统三按钮，固定白底黑图标，左侧 Logo 仍在侧栏首行；不逐项验证主题同步（本方案明确不做）。
