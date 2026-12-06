# @tianshu/core

三端共享核心逻辑包（peer 依赖 @langchain/*、playwright-core、zod、date-fns、@tianshu/protocol）。

## 内容面

- **chat 纯函数**：blocks 序列化、历史截断/工具输出瘦身、参数合并、错误分类、时间/场景上下文、chunk 归一、`runChatStream` 工具循环
- **图引擎四层**（自上而下单向依赖）：`graph-schema.ts`（zod schema 层）→ `graph-executor/node-support.ts`（跨节点共享设施）→ `graph-executor/executor.ts`（编排+31 种 kind 注册表）→ `node-handlers/`（每 kind 一文件）
- **uitest 执行核**：`uitest/`（schema/runner/aria/playwright-driver/visual 视觉基线比对）
- **专家市场数据**：`expert-market/`（12+ 分片纯数据，聚合出口 `MARKET_EXPERTS`；无 COS 运行时链路，静态 TS 分片是有意为之）
- **e2e-crypto**：relay 链路端到端加密（握手/信封，与 server/mobile 共用单份）

## 子路径导出

- `@tianshu/core/expert-market`、`@tianshu/core/graph-executor`（dist/ 目录经典解析）

## 消费方式（与 protocol 同纪律）

| 消费方 | 方式 | 改动后 |
|---|---|---|
| desktop | alias 直引 `packages/*/src` 源码 | 即时生效 |
| server / mobile | workspace 链接消费 **dist** | 须重建：`npm --prefix packages/tianshu-core run build`（server 侧等价 `npm run sync:core`）；**合并含 packages 变更的分支后主树同样要刷 dist** |

## mobile 不变量

**禁裸导入主 barrel**（`@tianshu/core` 根入口）：5 个 Node-only 模块在 RN 打包必炸——mobile 必须深路径导入（如 `@tianshu/core/blocks`），`core-import-guard` 守卫已在位。
