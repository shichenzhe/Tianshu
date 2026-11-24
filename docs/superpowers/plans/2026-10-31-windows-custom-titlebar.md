# Windows 独立自绘标题栏 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Windows 在应用最上方使用一条跟随背景色的 32px 自绘标题栏，保留下方现有布局。

**Architecture:** `windowFrameOptions` 将 Windows 切为 hidden 且无 overlay；主进程恢复发送者窗口控制 IPC。根组件统一挂载标题栏，Windows 根壳采用纵向 flex，登录、主布局和文件布局使用父容器高度。

**Tech Stack:** Electron 44、React 19、TypeScript、Tailwind CSS 4、Lucide React、Vitest、Testing Library。

**Spec:** `docs/superpowers/specs/2026-10-31-windows-custom-titlebar-design.md`

## Global Constraints

- 标题栏高 32px、背景透明，颜色仅用语义主题变量；macOS/Linux 不改变。
- 所有窗口 IPC 以 `BrowserWindow.fromWebContents(event.sender)` 定位窗口，关闭只调用 `win.close()`。
- Windows 侧栏 Logo 行和下方 TopBar 布局保持不变。
- 不自动提交；不运行会真实执行 `git reset --hard` 的全量测试。

## Review Focus

- 登录页、主路由和文件路由必须且只出现一条标题栏；Task 3 路由测试固定。
- 标题栏不得造成额外 32px 溢出或遮挡现有 TopBar；Task 3 高度测试固定。
- 文件窗关闭必须保留脏数据确认；Task 1 的 `win.close()` 测试固定。
- 原生最大化/还原必须同步图标；Task 1 事件测试和 Task 2 订阅测试固定。
- 非 Windows 不得出现自绘栏或改变窗口框；Task 1/2/3 平台测试固定。

---

### Task 1: Windows 窗口框与窗口控制 IPC

**Files:**
- Modify: `electron/commons/window-frame.ts`
- Modify: `electron/commons/window.service.ts`
- Modify: `electron/commons/ipc-channels.ts`
- Test: `tests/layout/window-frame.test.ts`
- Test: `tests/ai/window-service.test.ts`

**Interfaces:**
- Produces: `WindowControlState { maximized: boolean }`；`window:getState/minimize/toggleMaximize/close` invoke；`window:stateChanged` event。
- Produces: Windows `windowFrameOptions` 为 `{ titleBarStyle: "hidden" }`。

- [ ] **Step 1: 写失败测试**

将 Windows frame 断言改为 hidden 且无 overlay。窗口服务测试新增：控制通道注册、发送者窗口 minimize/close/toggle、getState 返回状态、首次查询仅绑定一次 maximize/unmaximize 事件并同步 `{ maximized }`、无窗口安全返回、close 仅调用 `win.close()`。

- [ ] **Step 2: 验证失败**

Run: `npx vitest run tests/layout/window-frame.test.ts tests/ai/window-service.test.ts`
Expected: Windows 当前 default 与新通道缺失导致 FAIL。

- [ ] **Step 3: 实现配置与 IPC**

Windows 返回 hidden；在 `WindowService` 恢复上述 handler 与 `WeakSet<BrowserWindow>` 状态监听，在 invoke/event 白名单登记对应通道。

- [ ] **Step 4: 验证通过**

Run: `npx vitest run tests/layout/window-frame.test.ts tests/ai/window-service.test.ts`
Expected: 全部 PASS。

### Task 2: 独立自绘标题栏组件

**Files:**
- Create: `src-react/components/layout/windows-titlebar.api.ts`
- Create: `src-react/components/layout/windows-titlebar.tsx`
- Modify: `src-react/i18n/locales/zh-CN/common.json`
- Modify: `src-react/i18n/locales/en-US/common.json`
- Test: `tests/layout/windows-titlebar.test.tsx`

**Interfaces:**
- Consumes: Task 1 的 IPC 和 `WindowControlState`。
- Produces: 默认导出 `WindowsTitleBar()`，仅 win32 渲染；`WindowApi.getState/minimize/toggleMaximize/close()`。

- [ ] **Step 1: 写失败的组件测试**

覆盖：左侧 Logo/应用名，右侧三按钮；容器 `h-8`、透明背景、整行 drag、按钮 no-drag；点击调用对应 IPC；初始化/事件/点击返回值同步最大化图标；卸载取消监听；失败 toast；非 Windows 返回空且不初始化 IPC。

- [ ] **Step 2: 验证失败**

Run: `npx vitest run tests/layout/windows-titlebar.test.tsx`
Expected: 组件不存在而 FAIL。

- [ ] **Step 3: 实现组件与翻译**

使用 Lucide Minus/Square/Copy/X；按钮高约 32px、宽约 46px，普通悬停 `hover:bg-primary-subtle hover:text-primary`，关闭使用语义危险色。新增 minimize/maximize/restore/controlFailed 中英文 key，应用名与关闭复用现有 key。

- [ ] **Step 4: 验证通过**

Run: `npx vitest run tests/layout/windows-titlebar.test.tsx`
Expected: 全部 PASS。

### Task 3: 根布局统一接入与高度适配

**Files:**
- Create: `src-react/components/layout/app-shell.tsx`
- Modify: `src-react/main.tsx`
- Modify: `src-react/components/layout/MainLayout.tsx`
- Modify: `src-react/domains/user/views/LoginView.tsx`
- Modify: `src-react/domains/ai/file-window/views/FileWindowView.tsx`
- Test: `tests/layout/app-shell.test.tsx`

**Interfaces:**
- Consumes: Task 2 的 `WindowsTitleBar`。
- Produces: `AppShell({ children }: { children: ReactNode })`；Windows 为 `h-screen flex flex-col` + `min-h-0 flex-1` 内容区，非 Windows 直接返回 children。

- [ ] **Step 1: 写失败的根壳测试**

断言 Windows 标题栏只有一个且位于路由内容之前，根壳/内容高度类正确；非 Windows 无标题栏、无额外壳。另以 MainLayout/LoginView/FileWindowView 测试或结构断言固定 Windows 使用父容器高度、非 Windows 保持视口高度。

- [ ] **Step 2: 验证失败**

Run: `npx vitest run tests/layout/app-shell.test.tsx tests/layout/main-layout.test.tsx`
Expected: AppShell 不存在且 Windows 仍使用视口高度，FAIL。

- [ ] **Step 3: 实现根壳和高度适配**

在 `main.tsx` 用 AppShell 包裹 RouterProvider（Toaster 留在外层）。Windows 下 MainLayout 的 `.app-container` 使用 `height:100%`、`.main-content` 使用 `calc(100% - 44px)`；LoginView/FileWindowView 使用 `h-full`，非 Windows 保持当前值。

- [ ] **Step 4: 验证通过**

Run: `npx vitest run tests/layout/app-shell.test.tsx tests/layout/main-layout.test.tsx tests/layout/topbar.test.tsx tests/layout/global-sidebar.test.tsx tests/layout/windows-titlebar.test.tsx`
Expected: 全部 PASS。

### Task 4: 回归与实机验收

- [ ] **Step 1: 静态与相关测试**

Run: `npx vitest run tests/ai/window-service.test.ts tests/layout/window-frame.test.ts tests/layout/windows-titlebar.test.tsx tests/layout/app-shell.test.tsx tests/layout/topbar.test.tsx tests/layout/global-sidebar.test.tsx tests/layout/main-layout.test.tsx tests/ai/file-window/file-window.service.test.ts tests/ai/file-window/file-window-tab-bar.test.tsx -t "^(?!.*pickFile)"`
Run: `npm run typecheck`
Run: 新增/修改文件 targeted ESLint。
Expected: 无新增失败；既有 pickFile 套件继续排除并报告。

- [ ] **Step 2: Windows 实机检查**

确认整条标题栏独立在上方且底色随浅色、深色和壁纸背景变化；验证拖拽、最小化、最大化/还原、关闭、文件窗与登录页；确认下方布局无 32px 溢出。未实际执行的项目在结果中明确列出。
