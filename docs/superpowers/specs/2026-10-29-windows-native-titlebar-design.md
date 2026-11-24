# Windows 原生标题栏与 macOS 左侧布局设计

日期：2026-10-29

## 目标

撤销 Windows 自绘窗口按钮，恢复 Electron 原生 `titleBarOverlay`：右上角三个系统预置按钮使用固定白色背景、黑色图标，高度 44px。Windows 左侧布局继续与 macOS 一致，Logo、应用名和版本留在全局侧栏首行，顶栏左侧仅保留操作按钮。

## 范围与约束

- 主窗口和文件独立窗口均恢复原生 Windows 按钮；登录页不再需要单独挂载窗口按钮。
- 移除自绘按钮组件、渲染层窗口 API、窗口控制 IPC/状态事件及对应测试，不保留无用代码。
- 保留 `window:toggleFullScreen`，不改变 macOS 红绿灯和 Linux 行为。
- 不实现主题色同步；用户明确选择固定系统配色。
- 保留 Windows/macOS 共用侧栏 Logo 行及 TopBar 平台间距。

## 方案

1. 原生按钮 + 主题色同步：可跟随主题，但需要额外 IPC 和动态颜色逻辑。未采用。
2. **采用：原生按钮 + 固定系统配色。** 直接恢复 Electron 原生体验，改动集中，无自绘交互和状态同步成本。

## 验证

- 更新窗口框配置测试：Windows 开发和生产均 hidden + 固定 overlay。
- 保留左侧布局测试；删除自绘组件和新增 IPC 测试，恢复窗口服务原有测试范围。
- 运行相关 Vitest、TypeScript 检查及改动文件 lint。
- 实机确认 Windows 主窗、文件窗和登录页都有系统三按钮，左侧布局与 macOS 一致。
