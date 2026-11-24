# Windows 独立自绘标题栏设计

日期：2026-10-31

## 目标

保留 Windows 独立原生标题栏的位置和视觉结构，但整条标题栏改由 React 自绘，使其直接透出应用当前背景色和皮肤。左侧为应用图标与“天枢”，右侧为最小化、最大化/还原、关闭按钮；下方现有 TopBar、侧栏及页面布局不变。

## 方案选择

1. 各路由分别挂载标题栏：容易产生登录页漏挂、重复挂载和高度不一致，不采用。
2. **采用：应用根节点统一挂载。** `main.tsx` 在 Windows 下以纵向 flex 壳包裹路由内容，所有窗口和路由共享一条标题栏；macOS/Linux 不增加该壳层级或标题栏。

## 实现约定

- Windows `titleBarStyle` 改为 `hidden`，不使用 `titleBarOverlay`；菜单继续在 Windows 开发和生产环境隐藏。macOS/Linux 窗口框配置不变。
- 标题栏高 32px，位于正常文档流最上方，不叠加到现有 TopBar 内。左侧显示应用图标和“天枢”，右侧三个按钮使用 Windows 风格顺序与约 46px 宽度。
- 标题栏和按钮默认背景透明，直接透出 `body` 当前背景色、明暗主题和皮肤；文字/图标使用 `text-foreground`，悬停和关闭危险态使用语义主题变量，不写死颜色。
- 标题栏空白区域为 `drag`，按钮及交互区域为 `no-drag`。双击等原生最大化路径与按钮图标状态保持同步。
- 恢复按 `BrowserWindow.fromWebContents(event.sender)` 定位窗口的最小化、最大化/还原、关闭和状态查询 IPC；关闭调用 `win.close()`，保留文件窗未保存内容确认握手。
- Windows 根壳为 `h-screen flex flex-col`，路由内容区为 `min-h-0 flex-1`。MainLayout、LoginView、FileWindowView 的根高度在 Windows 使用 `h-full`/`100%`，非 Windows 继续使用 `h-screen`/`100vh`，避免标题栏额外造成 32px 溢出。
- macOS 不渲染自绘标题栏，也不改变现有红绿灯、Logo 行和顶栏间距。

## 验证

- 窗口框配置测试：Windows hidden 且无 overlay，macOS/Linux 不回归。
- 标题栏组件测试：三按钮、IPC 调用、最大化状态、透明背景、drag/no-drag、非 Windows 不渲染。
- 根布局测试：登录/主路由/文件路由仅出现一条标题栏，Windows 内容高度不溢出，非 Windows 高度不变。
- 相关 Vitest、TypeScript 和针对性 ESLint。
- Windows 实机检查浅色、深色和壁纸皮肤，以及窗口拖拽、最小化、最大化/还原、关闭和文件窗关闭确认。
