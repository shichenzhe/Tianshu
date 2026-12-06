# @tianshu/protocol

三端共享协议包：**纯类型 + 常量，零运行时依赖**。

- chunk/blocks/send 契约、中继帧（relay frames）、事件与能力常量（CAPABILITIES）
- 入口 `src/index.ts` 星导 19 个 contract 模块：`server-event`（942 行最大）、`chat-contract`、`project-contract`、`graph-contract`、`skill-contract`、`backup-contract`、`expert-contract`、`relay-frames`、`library-contract` 等

## 消费方式（三端各不同）

| 消费方 | 方式 | 改动后 |
|---|---|---|
| desktop | vite/主进程/vitest/tsconfig **alias 直引 `packages/*/src` 源码** | 即时生效 |
| server / mobile | workspace 链接消费 **dist** 产物 | 须重建：`npm --prefix packages/tianshu-protocol run build`（core 的 build 链式先建本包） |

改契约时注意三端影响面：desktop 的 `server:*` 通道封装、server 的 controller DTO、mobile 的 transport wire 都以本包类型为准。**server 加端点/新协议事件后必须重跑 sdk:export、主进程 `server:event` 转发白名单同步补**（remote 场景易漏）。
