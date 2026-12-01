# tianshu-mobile

天枢移动端：Expo (React Native) 客户端，远控无头端 tianshu-server / 桌面端被控面（server-face）的会话与审批（纯遥控，不做编辑器——2026-10-27 裁定）。

monorepo 三端之一（`apps/tianshu-mobile`）：`@tianshu/protocol` / `@tianshu/core` 经根 npm workspaces 链接（根 `npm install` 维护链接，消费 dist 产物——改共享包源码后先 `npm --prefix packages/tianshu-core run build` 或 server 侧 `npm run sync:core` 重建）。

启动：仓库根 `npm run start -w apps/tianshu-mobile`（iOS/Android 模拟器或 Expo Go）；测试与类型检查同名 `test` / `typecheck`。
