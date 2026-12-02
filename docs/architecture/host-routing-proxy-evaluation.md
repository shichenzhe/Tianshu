# 主机路由「主进程代理」方案评估

> 2026-12-02 认知成本治理 P2 批产出。HD 批（spec 2026-10-19 host-datasource）当时只在「api 模块内路由 vs context 注入」两个备选间决策，**主进程统一代理方案从未入集**——本文补上该论证，供后续迭代决策。现状代码见 `src-react/domains/ai/host-routing/`（原 data-source，已改名）。

## 现状（api 内路由方案）

- 97 处 `routeInvoke` 调用（13 个文件），覆盖约 90 个可路由 API 方法
- `remote-catalog.ts` 1036 行：56 个适配函数 + 约 13 个手写形状转换器（8 个业务域的杂物抽屉）
- 新增一个可路由方法 = **7 处文件改动**（ENDPOINTS 常量 → NestJS 装饰器 → ipc.ts handler 注册 → 白名单 → server.api.ts 封装 → 形状转换器 → routeInvoke 接线），其中 2/3/4 三处字符串只能运行期发现漂移
- 9 个 UI 组件直接 import 路由层内部件（透明性承诺的实质破口）
- `routeInvoke` 的 `local: { ch: string; args: unknown[] }` 全类型擦除 + `as never` 强转

## 备选方案：主进程统一代理

渲染层始终 `invoke("chat:send", params, connId?)`（原本地通道名 + 可选末参 connId）；主进程 `ipcMain.handle` 包装层按 connId 在场与否分流——缺席走本地原 handler，在场经既有 `remoteHandler(registry, wirePath)` 工厂透传远端；形状转换全部收敛在主进程单侧。

### 收益

| 维度 | 现状 | 代理方案 |
|---|---|---|
| routeInvoke 调用点 | 97 处 | **0 处**（api 模块回归纯 invoke） |
| 形状转换位置 | 渲染层 remote-catalog（与 UI 同 bundle） | 主进程单侧（remote-catalog 随迁） |
| 新增方法改动面 | 7 处 | 4 处（ENDPOINTS/装饰器/handler 注册/白名单——转换器在主进程实现一次） |
| UI 透明性 | 9 处破口 | 真零主机知识（lint 规则可机器约束） |
| 类型安全 | `as never` 擦除 | 通道名恢复类型化（白名单已可推导类型） |

### 成本与风险

1. **invoke 签名变化**：所有被路由通道的 handler 需接受可选末参 connId——约 30 个本地 handler 签名微调（机械但面广）。
2. **事件流不同构**：chunk 流（`routeSubscribe`）走 webContents.send / SSE 双源，**代理方案不覆盖订阅向**——routeSubscribe 双通道仍需保留，收益只兑现在 invoke 向（97 处中约 80 处）。
3. **connId 生命周期**：渲染层持有 connId 的获取入口仍是 host.store——主机感知并未真正归零，只是从「每个 api 方法」降为「每次 invoke 调用点传参」。若改为主进程持有 activeConn 全局态，则本地/远程切换时在途请求语义需定义（现状 kickQueries 时序不变量已经很脆弱）。
4. **server-face 被控面不受影响**（本方案只动控制端）。
5. **迁移期双轨**：97 处逐域迁移期间 routeInvoke 与代理并存——建议按域切（library → automation → orchestration …），每域一个 PR。

### 结论建议

**值得做，但不紧迫**。该方案消灭的是「新增方法的同步税」与「UI 破口」，不改变 wire 协议与既有行为；而 P0/P1 已落地的守护（ENDPOINTS 反向对照、catalog-route 基线测试）已把漂移风险压到可测。建议：

- 短期（已落地）：维持现状 + 依赖 sdk-contract 反向对照封漂移方向；
- 触发条件：下次大域路由化（新增 ≥20 个方法的批）时，先做本方案的**单域试点**（建议 library 域——18 端点、形状转换最规整），以试点实测成本校准再全量推广；
- 若试点证明 handler 签名微调面失控（>50 个），放弃该方案，转为强化现状（eslint-plugin-boundaries 禁 UI import 路由层 + routeInvoke 类型化）。

## 关联

- 术语：[glossary §四](glossary.md)（host-routing 改名沿革）
- 现状审计依据：2026-12-02 认知成本审计报告（多主机路由分区）
- 既有透传工厂：`electron/domains/server/ipc.ts` 的 `remoteHandler`
