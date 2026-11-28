# uitest 四期一线：server 团队成员体系与鉴权底座 设计

- 日期：2026-11-28
- 状态：brainstorm 已收敛（用户裁定：深度共享 / 双库 / 真本地私有 / 五战线依赖序 / 一线方案 A），待审定
- 参照：一~三期 spec（R1–R42 续有效）；relay-admin 多租户 spec 2026-11-03（tenant/AK 同构先例）；HD 单 UI 多主机 spec 2026-10-19
- 前置：三期全部落地含跟进批（main 至 73edc29e）

## 0. 四期总纲（本线为战线 1/5）

**目标全景**：用例库中心化深度共享（多人共同维护）+ server 7x24 执行。**双库裁定**：桌面保留真本地私有库（私有用例永不离开桌面、私有定时任务桌面关机不跑——接受）+ server 中心共享库（发布进中心的用例唯一真相源在 server，发布即搬家：本地副本降为只读缓存，编辑在连接态对中心做——避开分布式双主同步）。**五战线依赖序**：①成员体系与鉴权（本 spec）→ ②中心用例库（发布/拉取/乐观锁/审计）→ ③server 执行（chromium/调度）+ ④团队凭据 vault（并行）→ ⑤共享调度与通知分发。各战线独立 spec 独立周期。

**业界对标**：Katalon 混合形态（创作本地、执行集中、结果集中）；共识四条——用例源在创作端且版本化/执行器无状态/结果在执行侧累积/凭据每端各自持有。

## 1. 目标与非目标

**目标（本线）**：server 长出团队维度——member 表（owner|member 角色）+ 成员 AK 签发/吊销 + 鉴权链升级（连接携带成员身份）+ 首连 owner 引导 + 成员管理面（桌面主机页遥控）+ 成员行为审计。后续战线一切「谁改的/谁可改」的地基。

**非目标**：中心用例库与发布流（战线 2）；执行/凭据/调度（战线 3/4/5）；跨团队多租户（v1 一 server 一团队）；SSO/LDAP/邮箱邀请流（v1 owner 手发 AK 串）；独立管理 web（远期）；mobile 端成员接入（远期）。

**反目标**：既有 TIANSHU_TOKEN 部署级鉴权与桌面直连遥控行为零回归（无 AK 连接照旧工作，团队能力面才要求成员身份）；desktop 本地库行为零变化。

## 2. 数据模型（server 主库，双方言迁移）

- 新表 `TeamMember`：`id`（uuid）/ `displayName` / `role`（`owner | member`）/ `akHash`（访问键哈希，唯一）/ `status`（`active | revoked`）/ `note?` / `createdBy?` / `createdAt` / `lastSeenAt?`
- 新表 `TeamInvite`（R59 邀请码）：`id`（uuid）/ `codeHash`（sha256，明文只在创建响应出现一次）/ `maxUses`（缺省 1）/ `uses` / `expiresAt` / `createdBy` / `createdAt` / `revokedAt?`
- 新表 `MemberActionLog`（照 RaAuditLog 同构）：`id` / `memberId` / `action` / `detail?` / `createdAt`——v1 记管理动作与鉴权失败（后续战线扩业务审计）；action 枚举含 claimOwner/inviteCreate/inviteRevoke/join/revoke/rename/authFail/forbidden
- 照既有双方言惯例落 `prisma/migrations/` 与 `prisma/pg/migrations/`；**不复用既有 User 表**（登录域镜像 ≠ 连接身份域，见 R44）
- v1 无 Team 表（一 server 一团队，R43）

## 3. 鉴权链（分层叠加不替换）

- **StaticTokenGuard 保留为部署引导层**：TIANSHU_TOKEN 语义不变（本地 dev/无成员初始化场景照旧）；**成员 AK 走独立第二头** `X-Tianshu-Member: tsm-<ak>`——Authorization 专留静态 token（R46 逐字保持；团队面=双凭证同时在场，成员 AK 不放大权限面）
- 新增 `MemberGuard`：读第二头 → 查 akHash 命中 active member → 挂 `request.memberContext { memberId, role, displayName }`；未命中/revoked → 团队能力面 401（非团队面照旧放行——向后兼容）；直连 transport 每请求同发两头（direct-transport.ts 单 Authorization 现状扩一键）
- **首连 owner 引导（R47）**：member 表空**且 TIANSHU_TOKEN 已设**（照 server-face「token 未配置不裸奔」先例——未设 token 的部署不可 claim，防抢注）时，持有效静态 token 的连接可调 `claim-owner`（displayName 参数）——生成 owner AK 并回显一次；此后 claim 永久关闭（表非空即拒）
- lastSeenAt 心动更新（复用三期 touchCredentialUsed raw 语义教训：裸 UPDATE 只写 lastSeenAt，防 updatedAt 连带——照 567a3481 先例）

## 4. 成员管理面（桌面主机页遥控）

- `server:*` 新通道：`teamInfo`（claimed 布尔+自身 role——tab 状态机驱动）/ `teamMemberList`（**member 可读**——roster 只读是协作基本面）/ `teamInviteCreate`（owner-only，note/maxUses/ttlHours 可选 → 邀请码明文**只回显一次**，库存 hash）/ `teamInviteRevoke`（owner-only）/ `teamJoin`（R59：持有效静态 token + 邀请码 + 自取 displayName → 校验限次/限时/未吊销 → 发 member AK 回显一次——**凭据不经人手转发，成员自助加入**）/ `teamMemberRevoke` / `teamMemberRename`——后两与 invite 系 owner-only（非 owner 403 + 审计）；`teamActivity`（R60：全员可读，近期 MemberActionLog 倒序，缺省 20 上限 100）；**owner 自吊销拒绝**（唯一 owner 锁定防线；owner AK 明文丢失的恢复=停服 DB 手术，文档口径）
- 桌面主机页连接详情内「成员」管理 tab（照 GraphPanel/AutomationPanel 遥控先例；capability 判定用连接运行时上报——server 版本升级后上报 `team` 能力）
- AK 本地存储：桌面侧照 provider key 既有存储惯例（不新增加密面）；连接配置增「成员 AK」字段（可选——不填=未注册连接，团队功能入口隐藏）

## 5. 安全

- AK 明文只在签发响应出现一次（DB 只存 hash）；吊销即时生效（guard 查 status）；claim-owner 一次性窗口且要求 TIANSHU_TOKEN 已设
- 审计记：invite/revoke/rename/claim-owner/鉴权失败；**来源标记**——直连记 IP，relay 链路记 `relay` 标记（被控端 inject 视角恒为 127.0.0.1，记 IP 无意义）；日志不含 AK 明文
- **relay 链路成员身份承载（R51 修订）**：req 帧增可选 `memberAk` 字段（`@tianshu/protocol` additive——旧端忽略未知字段无害）+ 两侧 relay-client（server `src/relay/relay-client.ts` 与桌面 `server-face/relay-client.ts`）注入；团队场景天然跨网，relay 不承载成员身份则主线缺半边——v1 即做；relay 信封加密既有面承载 AK 明文字段，不新增通道加密

## 6. 测试策略

- server jest：MemberGuard（命中/revoked/401 分层/非团队面放行）、claim-owner 一次性、invite/revoke owner-only 与审计落行、lastSeenAt 裸更新
- desktop vitest：连接配置 AK 字段、成员管理 tab（owner/member 视角差异）、AK 存储读写
- E2E `test:e2e:server` 扩：AK 握手 / claim-owner 引导 / 非 owner 403 三链路
- 双方言迁移：既有 prisma 漂移/一致性测试惯例跟随

## 7. Approaches（已裁）

| 方案 | 裁定 | 理由 |
|---|---|---|
| A. server 主库独立 member/AK（relay-admin 同构） | **选定** | 概念干净（团队≠relay 租户），tenant/AK/审计全套成熟模式照形画瓢 |
| B. 扩展 relay-admin 兼管团队 | 否 | 语义污染：relay 租户=链路接入方，混用后期难拆 |
| C. 无成员体系用 relay AK 近似 | 否 | 无角色/吊销粒度/审计，战线 2 即返工 |

## Rulings（续 R1–R42）

- R43 v1 一 server 一团队，无 Team 表；多租户远期（届时 Team 表 additive 迁移）
- R44 member 独立表不复用 User 登录域（连接身份≠登录身份；User 域零触碰）
- R45 AK 签发明文只回显一次，库存 hash（RaAccessKey 同构）；`tsm-` 前缀；**经独立第二头 `X-Tianshu-Member` 携带**（Authorization 专留静态 token，双凭证并存在场——成员 AK 不放大权限面）
- R46 StaticTokenGuard 保留为引导层，MemberGuard 叠加不替换——无 AK 连接行为零变化（团队能力面才要求成员身份）
- R47 首连 claim-owner 一次性窗口（member 表空**且 TIANSHU_TOKEN 已设**——不裸奔先例，防未认领部署抢注；非空永久关闭）
- R48 管理面=桌面主机页遥控（照 server:* 先例），独立 web 远期；teamInfo 驱动 tab 状态机（claimed/role）
- R49 MemberActionLog 照 RaAuditLog 同构；v1 记管理动作与鉴权失败；来源标记直连 IP / relay 记 `relay`
- R50 lastSeenAt 裸 UPDATE（照三期 touchCredentialUsed 先例，防 updatedAt 连带）
- R51 relay 成员身份=req 帧可选 `memberAk` 字段（protocol additive）+ 两侧 relay-client 注入，信封加密既有面承载——v1 即做（团队跨网是主线场景）
- R52 teamMemberList member 可读（roster 只读协作基本面）；invite/revoke/rename owner-only；invite 仅发 member 角色
- R53 owner 自吊销拒绝（唯一 owner 锁定防线）；owner AK 明文丢失恢复=停服 DB 手术（文档口径，v1 无自助恢复）
- R54 guard 顺序与状态码分层：StaticTokenGuard 先（部署闸门，无效静态 token → 401 现状不变）；MemberGuard 团队面——无头/AK 无效或 revoked → **401**（未鉴权，入审计）；memberContext 在场但 role 不足 → **403**（已鉴权权限不足，入审计）
- R55 revoked 重邀请=旧行**硬删**+新行新 AK（akHash 无冲突、displayName 可复用、id 全新）；MemberActionLog 不删保审计链
- R56 relay 头重建点唯一：被控端 relay-client 在 `fastify.inject` 时把 req 帧 `memberAk` 字段重建为 `X-Tianshu-Member` 头——Nest guard 链对来源无感知；新控制端→旧被控端字段被忽略=未注册连接（无害降级）
- R57 下游契约（战线 2 消费面）：`request.memberContext = { memberId: string; role: "owner" | "member"; displayName: string }`；中心库行挂 `lastModifiedByMemberId`；业务审计 additive 扩 MemberActionLog 的 action 枚举——本线交付该契约，战线 2 只消费不再定义
- R58 AK 桌面落点=连接注册表行新增 `memberAk` 字段，随连接配置持久化（与静态 token 同层同惯例，不另造加密面）；同一 server 的多桌面连接各持各 AK
- R59 邀请码激活制（参照 ProcessOn 邀请共享）：owner 经 teamInviteCreate 产邀请码（hash 存储/限次 maxUses/限时 expiresAt/可吊销，明文只回显一次——丢失即吊销重发）；成员经 teamJoin 自助激活（静态 token+邀请码+自取 displayName→发 member AK）；uses 递增原子（并发 join 不超发）
- R60 团队活动流全员可读：teamActivity 返回近期 MemberActionLog（倒序，缺省 20 上限 100）；多人协作信任基础，AK 明文永不入日志
- 二线素材（ProcessOn 参照遗留）：中心用例库版本历史+回滚、正在编辑提示/软锁（乐观锁兜底）；远期：只读分享链接（回归报告外发）、实时共编（CRDT 不做）

## 8. 图集（ProcessOn 式图解口径——时序/状态机/依赖）

### 8.1 鉴权链时序（直连 + relay 双泳道）

```mermaid
sequenceDiagram
  participant D as 桌面（连接注册表：token+memberAk）
  participant T as Direct/Relay Transport
  participant R as relay（仅 relay 泳道）
  participant S as server relay-client（仅 relay 泳道·R56 重建点）
  participant G1 as StaticTokenGuard
  participant G2 as MemberGuard
  participant C as 团队面 Controller
  D->>T: 调用 server:* 团队通道
  rect rgb(235,245,255)
    Note over T,S: relay 泳道：AK 经帧字段
    T->>R: req 帧 {method,path,body,memberAk}
    R->>S: 信封解密后 inject（headers 重建 X-Tianshu-Member）
  end
  T->>G1: Authorization: Bearer <静态token>（两泳道同形）
  G1->>G1: 无效 → 401（部署闸门，现状不变）
  G1->>G2: 通过（R54：StaticTokenGuard 先）
  G2->>G2: 无 X-Tianshu-Member / AK 无效或 revoked → 401（入审计）
  G2->>C: request.memberContext {memberId,role,displayName}（R57 契约）
  C->>C: owner-only 面 role 不足 → 403（入审计）
```

### 8.2 成员生命周期状态机

```mermaid
stateDiagram-v2
  [*] --> 未认领 : 部署启动（TIANSHU_TOKEN 已设）
  未认领 --> owner : claim-owner（一次性窗口，R47）
  owner --> member : invite（R52：仅 member 角色）
  member --> revoked : revoke（owner-only）
  owner --> owner_locked : 自吊销尝试 → 拒绝（R53）
  revoked --> member : 重邀请=硬删旧行+新行新 AK（R55）
  owner --> owner_lost : AK 明文丢失 → 停服 DB 手术（R53 文档口径）
  owner --> invite码 : teamInviteCreate（hash 存储/限次限时，R59）
  invite码 --> member : teamJoin 自助激活（原子扣减 uses）
```

### 8.3 桌面成员 tab 状态转移（五态全表）

```mermaid
stateDiagram-v2
  [*] --> 未连接
  未连接 --> 无能力 : 连接成功（capability 无 team）
  未连接 --> 未认领 : 连接成功（有 team 能力·teamInfo.claimed=false）
  未连接 --> 已注册 : 连接成功（claimed 且本连接 AK 有效）
  无能力 --> 未连接 : 断开
  未认领 --> 已注册 : claim-owner 成功（本端变 owner）/ 填 AK 重连
  已注册 --> 未连接 : 断开
  已注册 --> 无效身份 : AK 吊销（401 → 提示+隐藏团队面）
  无效身份 --> 已注册 : 换有效 AK 重连
  note right of 已注册 : role=owner → 管理 tab 全量<br/>role=member → roster 只读（R52）
  note right of 无能力 : 旧版 server——字段/入口全隐，零回归
```

### 8.4 五战线依赖（本期=①）

```mermaid
graph TD
  A[① 成员体系与鉴权底座·本 spec] -->|memberContext 契约 R57| B[② 中心用例库<br/>发布/拉取/乐观锁/审计]
  A -->|member 身份+AK| C[③ server 执行<br/>chromium/调度]
  A -->|成员角色| D[④ 团队凭据 vault]
  B --> E[⑤ 共享调度与通知分发]
  C --> E
  D --> E
```
