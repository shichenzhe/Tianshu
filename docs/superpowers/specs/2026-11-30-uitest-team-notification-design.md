# uitest 四期五线：通知分发与关注 设计

- 日期：2026-11-30
- 状态：brainstorm 已收敛（用户裁定：关注制通知）；builder check 四问已裁定修订（R107–R110），待审定
- 参照：四期总纲（一线 spec §0）；二线/四线/三线 rulings 续有效（R61–R100）
- 前置：①②③④ 全部落地（main 至 7b5b219c）——本线为四期收官；迁移号 **16_**（15_uitest_run 后空号已核，实现时仍现场复核）

## 0. 定位与已定形状

战线 5/5：run 终态让该知道的人知道。③ 吸收了「共享调度」本体（server 调度/批/run 台账），本线只剩通知面。**通知模型（用户裁定）= 关注制**：受众 = 关注者（新增，显式 opt-in）∪ 隐式基础面（caseRun 触发者本人、调度创建者）。技术路径唯一：run 终态 → EventBus publish 新 ServerEvent → 既有 SSE 流 → 桌面主进程过滤 → Electron 系统通知（徽标不做，R107）。

## 1. 目标与非目标

**目标**：TeamFollow 表（迁移下一空版——现场核对）；`followToggle`/`followList` 通道；`uitestRun.finished` 事件（protocol additive，载荷含 server 侧算好的 audienceMemberIds）；`teamInfo` 出参 +memberId；桌面主进程事件过滤+系统通知+运行区徽标；用例/调度列表行「关注」铃铛（i18n）。

**非目标**：离线补投/未读水位（SSE 只达在线；错过的运行区可查）；email/webhook 外发（server webhook 域独立存在，远期接）；全员广播（关注制取代）；mobile 推送；passed 全量通知（打扰平衡见 R102）。

**反目标**：既有 SSE/事件流/chunk 通道零回归；③ 九通道与调度/run 面零行为变化；未关注且非相关的成员零打扰。

## 2. 数据模型（server 迁移——现场核对下一空版）

- 新表 `TeamFollow`：`id`（uuid）/ `memberId` / `targetType`（`case | schedule`）/ `targetId`（centralCaseId 或 automationTask.id 字符串化）/ `createdAt`；唯一 `(memberId, targetType, targetId)`——本轮可直接建 DB 层唯一索引（无软删/共享名语义，与凭据名不同）
- `teamInfo` 出参 additive：`memberId`（member 身份在场时——AK 有效连接的自识别）
- 关注存 server（团队共享语义：同 memberAk 任何桌面同关注集——非 localStorage）

## 3. 事件与受众

- **事件**：`uitestRun.finished`（@tianshu/protocol ServerEvent 类型 additive——照 `graph.run.updated` 无头专属先例；旧桌面接收器白名单丢弃未知类型零危害）——run 终态（passed/failed/error）时 executor finishRun 后 publish（**仅真实执行路径**：runOnce 成功/捕获两挂点；`failStaleRunning` 重启扫行**不发布**——重启中断是运维事件非测试信号，且扫行无受众数据，R108）。载荷：`{ runId, centralCaseId, caseName, status, stepTotal, stepPassed, stepFailed, triggerType, triggeredByMemberId, scheduleTaskId?, audienceMemberIds: string[] }`
- **受众计算（server 侧，R103）**：`audienceMemberIds = 去重(触发者 ∪ 调度创建者(if schedule) ∪ case 关注者 ∪ schedule 关注者)`——**跳过空 id**（legacy 任务 createdByMemberId 为空串不并入）；按 R102 打扰规则筛发布：
  - **caseRun（manual）**：触发者收全部终态；关注者仅 failed/error
  - **schedule 触发**：创建者与关注者仅 failed/error（passed 静默）
  - 「只收失败」的成员从 audience 排除（事件级不区分 reason——同一事件，受众已按规则筛过）；筛后空 audience → 不 publish
- 发布失败不阻塞 run 落账（publish 是 fire-and-forget，EventBus 既有同步即发即弃语义）

## 4. 通道与权限

- `followToggle {targetType, targetId}`（任意 member；幂等切换——再点取消；targetId 不存在不炸，静默落关注或校验拒绝按最小面定）；`followList → 我关注行[]`——两通道 @TeamFace()，capability 沿 `uitestRun`（通知是执行面伴生，不新开键）
- 审计 additive：`followToggle`（detail 记 targetType+targetId+动作）——轻量可查
- 桌面侧无新直通注册需求（follow 两通道走 server: 直通注册——照既有先例 `server:followToggle/followList`）

## 5. 桌面消费（R105）

- **主进程**：既有 `server:event:<connId>` 合并通道流里过滤 `uitestRun.finished`（**主进程接收器白名单加该类型**——desktop ipc.ts 既有显式类型列表；relay 链路事件帧无类型白名单直达无需另做）→ 自身 memberId ∈ audienceMemberIds → Electron Notification（标题=用例名，正文=状态+步骤统计+触发方式——`triggerType` 显示级区分 manual/schedule，不为文案加 creatorMemberId 字段 R110；照 automation-runner Notification 先例含异常吞掉）；同连接 runId 去重；memberId 来源=主进程以连接配置 memberAk 自行 `GET team/info` 缓存（teamInfo +memberId 出参，R104——主进程现无 teamInfo 缓存，按 connId 建）
- **UI**：团队用例列表行 + 调度列表行「关注/已关注」铃铛按钮（toggle 即时乐观更新+失败回滚 toast）；运行区收到事件刷新 runList（对齐既有 10s 轮询——双保险）；**徽标不做**（R107——系统通知已弹+运行区轮询已刷，徽标重置语义面收益不配）
- i18n 全 t()；主题变量合规

## 6. 测试策略

- server jest：TeamFollow CRUD 与唯一约束（同成员同目标一关注，重复 toggle 幂等）；受众计算（四源并集去重/打扰规则——manual 触发者全终态 vs 关注者仅败/调度 passed 静默）；事件载荷形状与 publish 时机（finishRun 后）；followToggle/List 通道与审计；teamInfo 出 memberId；capability 不变断言（无新键）
- desktop vitest：主进程事件过滤（在 audience→Notification 调用形状；不在→零调用；runId 去重）；铃铛按钮（未关注→点击 toggle 载荷/已关注→再点取消/乐观回滚）；teamInfo memberId 缓存消费
- E2E `test:e2e:server` 扩 ⑦ 链**两条典型路径**（R109）：①调度关注+调度触发 failed——audience 含创建者∪调度关注者；②用例关注+manual caseRun failed——audience 含触发者∪用例关注者；断言 SSE 帧捕获 `uitestRun.finished` 载荷与 audienceMemberIds 组成；桌面 Notification 真弹不进 E2E（主进程单测钉）
- 双方言迁移照惯例

## 7. Approaches（已裁）

| 件 | 方案 | 裁定 | 理由 |
|---|---|---|---|
| 受众模型 | 关注制（显式 opt-in）+ 隐式基础面（触发者/创建者） | **选定（用户）** | 精确打扰；想跟的人自己跟 |
| | 固定规则（仅触发者/创建者） | 否（作为基础面保留） | 其他人无从订阅 |
| | 全员广播 | 否 | 定时批持续骚扰 |
| 打扰规则 | manual 全终态 / schedule+关注者仅 failed·error | **选定** | 自己点的等结果；定时批全绿安静 |
| | 全部终态都发 | 否 | 每小时批=每小时通知 |
| 离线补投 | 不做（未读水位） | **选定** | 通知是时效信息；运行区可查兜底 |
| 受众判定位置 | server 算好 audience 随载荷下发 | **选定** | 桌面无 AK→memberId 反解面（teamInfo +memberId 仅自识别） |
| | 桌面自行判定 | 否 | 需下发全量关注表+创建者表——泄漏面与带宽都差 |

## Rulings（续 R86–R100）

- R101 关注制受众：TeamFollow（memberId+targetType+targetId 唯一）；受众=触发者∪创建者∪两粒度关注者去重
- R102 打扰规则：caseRun 触发者收全部终态；调度创建者/关注者仅 failed/error（passed 静默）
- R103 受众 server 侧计算随载荷下发（audienceMemberIds）；发布 fire-and-forget 不阻塞 run 落账
- R104 teamInfo 出参 additive +memberId（桌面自识别）；TeamFollow 建 DB 层唯一索引（无软删语义）
- R105 桌面消费：主进程过滤+系统通知+runId 去重+运行区刷新；铃铛乐观更新；capability 沿 uitestRun 不新开
- R106 followToggle 幂等切换+轻审计；targetId 校验按最小面（不存在不炸）
- R107 团队 tab 徽标不做（系统通知+运行区轮询已覆盖可见性；徽标重置语义面收益不配）
- R108 failStaleRunning 重启扫行不发布事件（重启中断=运维事件非测试信号，且扫行无受众数据）；发布仅挂 runOnce 真实执行路径（成功/捕获两挂点）
- R109 E2E ⑦ 钉两条典型路径（调度关注+调度触发 failed / 用例关注+manual caseRun failed）分别行使两族受众组成
- R110 通知文案以 triggerType 显示级区分（manual/schedule）——不加 creatorMemberId 载荷字段（调度触发时触发者即创建者，语义无信息增量）
- 实现注记（builder check 已核）：迁移号 16_；桌面主进程接收器白名单（ipc.ts 显式类型列表）加 uitestRun.finished；relay 事件帧无类型白名单直达；主进程 memberId 缓存按 connId 自取 teamInfo；受众计算跳过 legacy 空 createdByMemberId
