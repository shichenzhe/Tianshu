# tianshu-mobile

天枢移动端：Expo (React Native) 客户端，远控无头端 tianshu-server / 桌面端被控面（face）的会话与审批（纯遥控，不做编辑器——2026-10-27 裁定）。

monorepo 三端之一（`apps/tianshu-mobile`）：`@tianshu/protocol` / `@tianshu/core` 经根 npm workspaces 链接（根 `npm install` 维护链接，消费 dist 产物——改共享包源码后先 `npm --prefix packages/tianshu-core run build` 或 server 侧 `npm run sync:core` 重建）。

## 目录导览（src/）

| 层 | 一句话 |
|---|---|
| `app/` | expo-router 路由即 screens（`(tabs)/` 会话主列表、`session/[id]` 会话页、`projects/` 项目工作台等） |
| `logic/` | 纯函数逻辑层（几乎每文件配 .test.ts）——markdown 渲染、expert-team、remote-stream 等 |
| `store/` | zustand 状态（sessions/stream/connections/providers 等 15 个 store） |
| `transport/` | direct/relay 双模传输 + e2e-crypto + SSE 解析（`smoke.md` 是唯一导览） |
| `components/` `lib/` `theme/` `i18n/` | 通用组件 / 工具 / 主题（nativewind v4 受控明暗切换）/ 双语 |

注意：

- `metro.config.js` 有 monorepo 定制（workspace 解析），改构建先读它
- **新增根级页面带 PageHeader 必须同步根 `_layout.tsx` 注册 `headerShown:false`**（双标题防线，已犯两次）
- **禁裸导入 `@tianshu/core` 主 barrel**（5 个 Node-only 模块 RN 打包必炸）——深路径导入，`core-import-guard` 守卫
- nativewind 必须在 mobile 本地树（根 install 会毁）——坏了跑 `restore-local-nativewind.sh`

## 命令

启动：仓库根 `npm run start -w apps/tianshu-mobile`（iOS/Android 模拟器或 Expo Go）；测试与类型检查同名 `test` / `typecheck`。
