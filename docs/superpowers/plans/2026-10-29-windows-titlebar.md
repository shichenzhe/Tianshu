# Windows 顶栏与自绘窗口按钮 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Windows 主窗口与文件窗口使用对齐 macOS 的顶栏内容布局，并以透明、随主题变化的自绘按钮替代原生窗口按钮。

**Architecture:** 主进程 `WindowService` 按 IPC 发送者操作对应窗口并同步最大化状态；渲染层共享 `WindowControls` 组件负责按钮与状态。Windows 窗口框配置收敛为隐藏原生标题栏，主布局和文件布局挂载同一组件，既有右侧占位与关闭确认流程保持不变。

**Tech Stack:** Electron 44、React 19、TypeScript、Zustand/既有 IPC 封装、Lucide React、Tailwind CSS 4、Vitest、Testing Library。

**Spec:** `docs/superpowers/specs/2026-10-28-windows-titlebar-design.md`

## Global Constraints

- 仅改变 Windows；macOS 红绿灯和 Linux 原生 overlay 行为不变。
- 文件名使用 kebab-case；用户可见文本同时加入 `zh-CN`、`en-US` 的 `common` 命名空间。
- 按钮默认透明，颜色只使用主题变量，不写死背景色或蓝色类名。
- 所有窗口 IPC 以 `BrowserWindow.fromWebContents(event.sender)` 定位窗口；文件窗关闭必须继续走 `win.close()` 的既有确认握手。
- 遵循现有 Prettier 风格；不自动创建 git 提交，除非用户另行要求。

## Review Focus

- 发起 IPC 的窗口不是主窗口时，仍应操作发起者所在窗口；由 Task 1 的多窗口测试固定。
- 文件窗存在未保存内容时，点击关闭不得绕过确认；由 Task 1 的 `win.close()` 断言与 Task 3 的既有文件窗测试共同固定。
- 详情面板贴顶或最大化时不得遮住窗口按钮；由 Task 2 的层级/no-drag 断言和 Task 5 实机检查覆盖。
- 最大化状态由拖拽双击或系统行为改变时，图标仍应同步；由 Task 1 的事件测试和 Task 2 的订阅测试固定。
- 非 Windows 平台不得出现自绘按钮或丢失原有窗口按钮；由 Task 2 的平台测试与 Task 3 的窗口框配置测试固定。

---

### Task 1: 窗口控制 IPC 与状态同步

**Files:**
- Modify: `electron/commons/window.service.ts`
- Modify: `electron/commons/ipc-channels.ts`
- Test: `tests/ai/window-service.test.ts`

**Interfaces:**
- Produces: `interface WindowControlState { maximized: boolean }`。
- Produces invoke 通道：`window:getState(): WindowControlState`、`window:minimize(): void`、`window:toggleMaximize(): WindowControlState`、`window:close(): void`。
- Produces event 通道：`window:stateChanged`，载荷为 `WindowControlState`。

- [ ] **Step 1: 写失败的 IPC 测试**

在 `tests/ai/window-service.test.ts` 增加窗口桩（`minimize`、`maximize`、`unmaximize`、`isMaximized`、`close`、`on`、`webContents.send`）及测试：四个 invoke 通道和事件均注册；每个 handler 操作 `fromWebContents` 返回的窗口；`toggleMaximize` 按当前状态切换并返回最新状态；`close` 只调用 `win.close()`；无对应窗口时安全返回；首次 `getState` 后，原生 `maximize`/`unmaximize` 事件向同一窗口发送 `window:stateChanged`，重复查询不重复绑定监听。

- [ ] **Step 2: 验证测试失败**

Run: `npx vitest run tests/ai/window-service.test.ts`
Expected: 因新通道未注册而 FAIL。

- [ ] **Step 3: 实现窗口控制与状态事件**

在 `WindowService` 注册上述 handler；用 `WeakSet<BrowserWindow>` 记录已绑定状态事件的窗口，`getState` 时完成绑定。最大化切换和状态事件均返回/发送 `{ maximized }`。在 `IPC_INVOKE_ALLOWLIST` 与 `IPC_EVENT_ALLOWLIST` 加入对应通道，保留现有全屏与全局快捷键逻辑。

- [ ] **Step 4: 验证测试通过**

Run: `npx vitest run tests/ai/window-service.test.ts`
Expected: 全部 PASS。

### Task 2: 共享自绘窗口按钮

**Files:**
- Create: `src-react/components/layout/window-controls.api.ts`
- Create: `src-react/components/layout/window-controls.tsx`
- Modify: `src-react/i18n/locales/zh-CN/common.json`
- Modify: `src-react/i18n/locales/en-US/common.json`
- Test: `tests/layout/window-controls.test.tsx`

**Interfaces:**
- Consumes: Task 1 的四个 invoke 通道、`window:stateChanged` 事件和 `WindowControlState`。
- Produces: 默认导出 `WindowControls(): ReactElement | null`，仅 `window.platform === "win32"` 时渲染。
- Produces: `WindowApi.getState()/minimize()/toggleMaximize()/close()` 封装，返回类型与 Task 1 一致。

- [ ] **Step 1: 写失败的组件测试**

Mock `@/lib/ipc` 与平台，覆盖：Windows 显示最小化、最大化/还原、关闭按钮，非 Windows 返回空；挂载读取初始状态并订阅状态事件；点击调用对应 API，toggle 返回值立即更新图标名称；卸载取消监听；API 失败显示错误 toast。断言容器具有 `fixed right-0 top-0 z-[80]`、`h-11` 和 `no-drag`，三个按钮宽 `w-[46px]`、默认 `bg-transparent`，普通/关闭悬停只使用语义主题类。

- [ ] **Step 2: 验证测试失败**

Run: `npx vitest run tests/layout/window-controls.test.tsx`
Expected: 因组件和 API 文件不存在而 FAIL。

- [ ] **Step 3: 实现 API、组件与翻译**

用 Lucide `Minus`、`Square`、`Copy`、`X` 绘制按钮；容器固定在右上，高三 44px、总宽约 138px，所有交互区域 `no-drag`。普通按钮使用 `text-foreground hover:bg-primary-subtle hover:text-primary`，关闭按钮使用 `hover:bg-destructive hover:text-destructive-foreground`。新增 `windowMinimize`、`windowMaximize`、`windowRestore`、`windowControlFailed` 等中英文 key，关闭复用现有 `common:close`。

- [ ] **Step 4: 验证测试通过**

Run: `npx vitest run tests/layout/window-controls.test.tsx`
Expected: 全部 PASS。

### Task 3: 主窗与文件窗接入自绘按钮

**Files:**
- Create: `electron/commons/window-frame.ts`
- Modify: `electron/main.ts:85-118`
- Modify: `electron/domains/ai/file-window/file-window.service.ts:303-337`
- Modify: `src-react/components/layout/MainLayout.tsx`
- Modify: `src-react/components/layout/TopBar.tsx`
- Modify: `src-react/domains/ai/file-window/views/FileWindowView.tsx`
- Modify: `src-react/domains/ai/file-window/components/FileWindowTabBar.tsx`
- Modify: `src-react/domains/ai/chat/components/detail-panel/DetailPanel.tsx`
- Test: `tests/layout/window-frame.test.ts`
- Test: `tests/ai/file-window/file-window.service.test.ts`

**Interfaces:**
- Consumes: Task 2 的 `WindowControls`。
- Produces: `windowFrameOptions(platform: NodeJS.Platform, nodeEnv?: string): Pick<BrowserWindowConstructorOptions, "titleBarStyle" | "trafficLightPosition" | "titleBarOverlay">`，主窗与文件窗共用。

- [ ] **Step 1: 写失败的窗口框配置测试**

覆盖：`darwin` 始终 hidden 且保留 `{ x: 13, y: 16 }`、无 overlay；`win32` 开发和生产均 hidden、无 overlay；Linux 保持开发 default、生产 hidden + 既有 overlay。更新文件窗服务测试，断言 Windows 建窗不再携带原生 overlay。

- [ ] **Step 2: 验证测试失败**

Run: `npx vitest run tests/layout/window-frame.test.ts tests/ai/file-window/file-window.service.test.ts`
Expected: 新 helper 不存在且 Windows 仍配置 overlay，FAIL。

- [ ] **Step 3: 收敛窗口框配置并挂载组件**

实现 helper 并替换主窗/文件窗重复配置。`MainLayout` 与 `FileWindowView` 各渲染一份 `WindowControls`。TopBar、文件 tab 条、详情面板继续为 Windows 预留右侧 146px，但不再称其为原生 overlay 占位；非 Windows 的平台分支保持原样。

- [ ] **Step 4: 验证接入回归**

Run: `npx vitest run tests/layout/window-frame.test.ts tests/ai/file-window/file-window.service.test.ts tests/layout/main-layout.test.tsx tests/layout/window-controls.test.tsx`
Expected: 全部 PASS。

### Task 4: Windows 顶栏内容对齐 macOS

**Files:**
- Modify: `src-react/components/layout/TopBar.tsx`
- Modify: `src-react/components/layout/GlobalSidebar.tsx`
- Test: `tests/layout/topbar.test.tsx`
- Test: `tests/layout/global-sidebar.test.tsx`

**Interfaces:**
- Consumes: Task 3 已接入的 Windows 自绘按钮及右侧占位。
- Produces: Windows 与 macOS 均在 `GlobalSidebar` 首行展示 Logo、应用名、版本；TopBar 不再重复展示。

- [ ] **Step 1: 写失败的平台布局测试**

TopBar 测试注入 `win32`，断言没有 Logo/应用名/版本，左侧操作容器使用 `pl-2` 而非 macOS 的 `pl-20`，`leftSlot` 仍在侧栏宽度区域内。GlobalSidebar 测试分别注入 `win32`、`darwin`、`linux`，断言前两者有 Logo 行且内容相同，Linux 不新增 Logo 行；macOS 既有 TopBar 测试继续通过。

- [ ] **Step 2: 验证测试失败**

Run: `npx vitest run tests/layout/topbar.test.tsx tests/layout/global-sidebar.test.tsx`
Expected: Windows 仍显示 TopBar Logo 且侧栏无 Logo 行，FAIL。

- [ ] **Step 3: 调整平台布局分支**

TopBar 仅在非 macOS、非 Windows 时显示原 Logo 块；macOS 保留 `pl-20`，Windows 使用 `pl-2`。GlobalSidebar 的 Logo 行条件改为 macOS 或 Windows，保持 `h-9`、`px-3`、分隔线和现有间距，避免新增第二套布局。

- [ ] **Step 4: 验证布局回归**

Run: `npx vitest run tests/layout/topbar.test.tsx tests/layout/global-sidebar.test.tsx tests/layout/main-layout.test.tsx`
Expected: 全部 PASS。

### Task 5: 全量验证与 Windows 实机验收

**Files:**
- Verify only；按失败结果回到所属 Task 修复。

- [ ] **Step 1: 运行相关测试与静态检查**

Run: `npx vitest run tests/ai/window-service.test.ts tests/layout/window-controls.test.tsx tests/layout/window-frame.test.ts tests/layout/topbar.test.tsx tests/layout/global-sidebar.test.tsx tests/layout/main-layout.test.tsx tests/ai/file-window/file-window.service.test.ts`
Run: `npm run typecheck`
Run: `npm run lint`
Expected: 命令均以 exit code 0 完成；若有既有失败，明确区分并报告，不声称通过。

- [ ] **Step 2: 启动 Windows 桌面端做真实验收**

Run: `npm run dev`
逐项检查主窗与文件窗的最小化、最大化/还原、关闭、拖拽、双击最大化状态同步；展开/最大化右侧详情面板后按钮仍可点击；切换明暗模式、四种 hue 与壁纸皮肤，确认按钮背景透明、图标对比清晰；文件窗脏 tab 点击关闭仍弹出确认。
Expected: 所有项目符合设计；未能执行的实机项目在最终结果中明确列出。
