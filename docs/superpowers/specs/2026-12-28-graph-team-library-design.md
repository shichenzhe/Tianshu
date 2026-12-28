# 工作流团队共享（graphLibrary）设计

- 状态：已批准（2026-12-28 用户对完整设计文档回「继续」）。头脑风暴决策：uitest 模式 / 级联发布 / 单一身份映射 / 显式同步 / 单图条目；builder check 两问由用户裁定（内嵌密钥「检测 + 显式勾选默认不勾」、模型引用「清单法」）。实现计划：`docs/superpowers/plans/2026-12-28-graph-team-library.md`（`docs/superpowers/plans/2026-12-28-graph-team-library.md`，2026-12-28 落盘）。
- 对标：n8n 团队空间 / Dify 团队空间的工作流共享；实现模式对齐本仓 uitest 四期二线「中心用例库」（spec 2026-11-28-uitest-central-case-library-design）——发布 / 拉取 / 同步 / 乐观锁 / 软租约 / 版本历史回滚 / 能力协商，全套先例。
- 路径基准：桌面端路径相对 `apps/tianshu-desktop/`，服务端相对 `apps/tianshu-server/`，共享包相对 `packages/`。

## 1. 意图与为什么

天枢的工作流目前是纯本地资产：`graphDefinition` 只在每台机器的 SQLite 里，团队内分享靠手动导出 JSON 再导入，改了不同步、版本各是各的。uitest 用例在四期已经建成了完整团队设施（中心用例库 + 凭据 vault + 团队鉴权 + 通知关注），而工作流没有享受到任何一件。本设计把**工作流的中心库**补齐：发布即搬家、成员拉取使用、改动显式同步回中心、乐观锁防覆盖、级联处理子工作流引用。

选择 uitest 模式（发布即搬家）而非 n8n 模式（本地真源 + 显式分享）的原因：uitest 先例完整可照搬，且用户已确认团队用法是「共同维护一套标准工作流」。

## 2. 目标 / 非目标 / 反目标

**目标**

- G1 发布：本地工作流（含引用闭包内的子工作流）级联发布上中心库。
- G2 拉取：成员从中心拉取工作流（自动带上引用闭包内的全部依赖）到本地，落地即可运行。
- G3 同步：镜像的改动显式同步回中心，乐观锁冲突显式呈现。
- G4 版本链：中心库每个条目带版本历史（发布 / 同步各记一版），支持回滚。
- G5 能力门控与降级：新 capability `graphLibrary`，连接上报后才出入口；老服务端零感知。
- G6 删除与生命期：中心条目可删（owner），镜像端可见「中心已删」状态。

**非目标**

- N1 实时协同编辑——显式同步 + 乐观锁已覆盖并发安全。
- N2 自动后台同步——冲突没法悄悄合并，不做。
- N3 团队 PG 凭据 vault——第一版 PG 连接配置不随发布，拉取方自填（将来独立增量）。
- N4 片段级模板 / 跨图片段复用——只共享整图。
- N5 移动端入口——通道是通用的，入口本批不做。

**反目标**（做了就是失败）

- A1 悄悄覆盖他人改动（自动合并 / 静默同步）。
- A2 发布把个人数据带给团队（AI 会话绑定、输入预设、PG 凭据，以及 **graphJson 内嵌的密钥——http 节点的密码 / bearer token / header 值、email 节点的 SMTP 密码、database 节点直配的连接密码、notify 节点的 IM webhook 地址——未经用户显式勾选不得入中心库**，处置见 §6.6）。
- A3 闭包漏图：发布 A 而 B 缺失，拉取方运行时撞「引用的工作流缺失」。闭包必须闭合，唯一例外是「引用的图本地已不存在」，此时发布中止并带图名。
- A4 静默用错模型：拉取方本地的 `modelId` 同号不同义——拉取落地必须给「需重绑节点清单」（§6.7），不给清单的落地是失败。

## 3. 约束

- C1 技术栈不动：server 照 CentralTestCase 先例（NestJS + Prisma + `@TeamFace()`），桌面照 caseLibrary 的主进程编排口先例，协议类型进 `@tianshu/protocol`。
- C2 桌面端运行时闭包纪律照旧（改 core 要 `sync:core`、E2E shim 登记等，见根 CLAUDE.md）。
- C3 桌面端镜像字段是存量表加列，走桌面迁移 **v23** 一次做全（参照 v20/v22「一次做全整批」惯例，后续批次不再动表）；不做存量回填（未发版）。server 迁移是 server 自己的 prisma 迁移。
- C4 不改运行器语义：中心库只管「图定义的分发」，执行仍是拉取方本地跑（含 degrade / waitForAll 等既有行为）。
- C5 三个旧分支 `b1-mcp-oauth` / `b3-vector-upgrade` / `feat/windows-custom-titlebar` 别动。

## 4. 已定决策（2026-12-28 头脑风暴记录）

| 决策点 | 选择 | 放弃的备选与原因 |
| --- | --- | --- |
| 共享模型 | uitest 模式：发布即搬家，中心库真源，本地退为镜像 | n8n 模式（本地真源 + 显式分享）：用户确认团队用法是共同维护一套 |
| 中心条目粒度 | 单图为条目 + 引用关系边 | 整组打包：拉取单个工具图变笨重、改动传播语义含糊（n8n / Dify 先例都是单图） |
| 镜像身份 | 单一身份映射：本地 `graphDefinition` 加「中心条目 id」列，同步按映射对齐 | 双身份 + 引用对齐表：多一张表一类 bug |
| 回传时机 | 显式同步 + 乐观锁冲突显式呈现 | 自动后台同步（反目标 A1） |
| 级联 | 发布时解析 subflow/iterate 的 `graphId` 引用闭包，整组发布；拉取按映射重写引用 | 报缺让拉取方自己拼（体验割裂） |
| 内嵌密钥（builder check ①） | 发布前检测 + 显式勾选「携带密钥」，默认不勾，勾选前出提醒 | 照发（个人 token 流进全组）；拒发（多数真实图发不出去）。uitest `carryCredential` 先例 |
| 模型引用（builder check ②） | 清单法：拉取落地后给「需重绑节点清单」，拉取方自己挑 | provider+模型名映射法（工作量大，记台账后手）；可移植标识（协议加字段，量级更大） |
| refs 边形状（builder check ⑦） | `refsJson` 与 publish/sync 载荷的 refs 带 `nodeId`——同一图多个子图节点引用不同子图时，拉取方的引用重写才有确定性 | 只有 `{refCentralId, refName}`：两个子图节点分引 X、Y 时无从对应（技术必需，非可选） |

## 5. 服务端设计

### 5.1 表（server prisma 新增两个模型，照 CentralTestCase 先例的列形态）

**CentralGraph**：

```prisma
model CentralGraph {
  id                     String   @id @default(uuid())
  name                   String
  description            String?
  graphJson              String   // 发布时的图定义快照（节点 + 连线 + 图级信息）
  tagsJson               String?
  /// 引用边：[{ nodeId, refCentralId, refName }]——nodeId 是本图内引用节点的
  /// 节点 id（subflow/iterate 的 graphId 是各方本地 id，中心侧记中心 id 边 +
  /// 节点身份，拉取方的引用重写按 nodeId 定位，builder check ⑦）
  refsJson               String   @default("[]")
  version                Int      @default(1) // 乐观锁版本号
  createdByMemberId      String
  lastModifiedByMemberId String
  lastModifiedAt         DateTime @default(now())
  createdAt              DateTime @default(now())
  updatedAt              DateTime @updatedAt

  @@index([lastModifiedAt])
}
```

**CentralGraphVersion**（append-only，照 CentralTestCaseVersion）：

```prisma
model CentralGraphVersion {
  id                 String   @id @default(uuid())
  graphId            String // → CentralGraph.id，无外键，级联硬删在 service 层
  version            Int
  name               String
  description        String?
  graphJson          String
  refsJson           String
  modifiedByMemberId String
  modifiedAt         DateTime @default(now())

  @@index([graphId, version])
}
```

与 CentralTestCase 的形态差异：**无软租约列**——工作流的编辑发生在本地（镜像改完再同步），中心侧没有「正在编辑」的状态需要租约保护，租约族通道第一版不做（非目标 N1 的连带；将来若做「在中心查看/编辑」才需要）。无 `credentialId` 列——PG 凭据不随发布（§7 处置表）。

### 5.2 通道族 `graph-library/*`（新 `graph-library.controller.ts`，全 `@TeamFace()`，DTO 内联）

| 通道 | 语义 |
| --- | --- |
| `graph-library/list` | 中心条目列表（不含 graphJson；带 name / description / version / 修改人 / 引用边摘要） |
| `graph-library/get` | 条目详情（含 graphJson） |
| `graph-library/publish` | 级联发布。载荷 `{ entries: [{ clientKey, name, description, graphJson, refs: [{ nodeId, clientKey, refName }] }] }`——条目用 `clientKey`（发布方本地 id 的字符串形式）临时标识；server 建 uuid、按 clientKey→uuid 换算引用边落 `refsJson`、每条记版本 v1；回 `{ items: [{ clientKey, centralId, version }] }`。**引用闭包解析与密钥检测都在桌面主进程**（本地能查全量图，职责不放 server）；内嵌密钥未经用户勾选时编排口不放行（§6.6），server 不重复检测。已存在条目的对齐见 §6.3 |
| `graph-library/sync` | 镜像改动回传：载荷 `{ centralId, baseVersion, name, description, graphJson, refs }`（refs 形状同 publish）；`baseVersion` 不匹配当前版本即回 `GRAPH_LIB_VERSION_CONFLICT`（带中心当前版本与内容）；匹配则版本递增、记一版版本链 |
| `graph-library/delete` | 删除中心条目。权限照本仓团队惯例（`central-case.service.ts` 先例）：**创建者可删自己的、owner 可删任意**；被引用（refsJson 有入边）即拒删 `GRAPH_LIB_IN_USE`（带引用方条目名，对齐本地 `GRAPH_IN_USE` 先例），级联删版本行在 service 层 |
| `graph-library/versions` | 中心版本链列表 |
| `graph-library/versionGet` | 中心版本快照详情 |
| `graph-library/rollback` | 中心条目回滚到某版（乐观锁；以目标版快照为新 version 追加，uitest 先例） |

8 个端点。无 publish 直通——发布必经桌面主进程编排口（级联解析在主进程），与 caseLibrary 的 publish 同款口径。

### 5.3 capability `graphLibrary`

照 caseLibrary 先例：连接运行时上报能力，桌面在能力缺失时全部入口不出现（列表无「发布」、无中心库浏览、无镜像标记）；协议常量进 `@tianshu/protocol` 的 capability 集。老服务端零感知。

## 6. 级联闭包解析与引用重写（核心机制）

### 6.1 闭包解析（桌面主进程，发布前）

1. 从根图解析后的 nodes 收集 `kind === "subflow" || kind === "iterate"` 的 `graphId`（本地 id），BFS 到闭包闭合。
2. 闭包内的图在本地缺失时**发布中止**，报错带缺失图名（反目标 A3）。
3. 环形引用（A→B→A）：本地运行器本来就运行期拦截循环引用，发布侧闭包解析遇到环**同样中止**，提示与运行器口径同源。
4. 闭包内的图若已有中心映射（本地行带 `centralId`），复用其中心条目：`lastSyncedLocalVersion === 本地 version` 即「本地自上次对齐后没改过」（判定见 §7.1），中心也没动（`centralVersion` 对得上）则原样引用；本地改过则先走 sync 推上去再引用，一个闭包一次发布里连续完成。

### 6.2 首发布流（根图未发布过）

1. 闭包内未发布的图打包发 `publish`（clientKey = 本地 id 字符串；refs 用 clientKey 表达）。
2. server 落 CentralGraph + CentralGraphVersion v1，换算引用边落 `refsJson`。
3. 回包 `{ clientKey → centralId }` 映射，桌面落映射列；本地版本历史**不**因发布追加新版本（发布不改变图内容；版本历史记的是内容变化）。
4. 闭包内已映射且未改的子图不进 publish 载荷，只出现在其它条目的 refs 里。

### 6.3 已存在条目的对齐（防重复条目）

本地无映射但中心已有同名条目时：**不自动对齐**——发布中止，报错带中心条目名，让用户改名或放弃（避免把两个不同内容的图误合并成一条）。唯一例外：同内容指纹（sha256(graphJson) 相同）视为同一图，直接复用中心 id 落映射、不新建条目。

### 6.4 拉取落地与引用重写

1. `get` 回包单条目，桌面按 refsJson 的 `refCentralId` 循环取依赖闭包（server 不做整组展开——每条目引用关系自足，展开顺序由桌面控制，缺一条即中止并带中心条目名）。
2. 拉取方逐图落地：本地无此 centralId 映射 → `createGraph`（新本地行）；已有映射 → `updateGraph`（更新本地行内容）。
3. **引用重写**：落地前按 refs 边的 `nodeId` 定位节点、把该节点的 `graphId` 改写为「refCentralId → 拉取方本地 id」映射值；改写后过 `validateGraph`，不过不落地（坏包不落地）。
4. 落地后本地版本历史记第 1 版（来源 `import`——既有五值之一，「从外部来的初始版本」语义恰好吻合；拉取更新同样记 `import`）。
5. 映射列落 centralId + 拉取时的中心 version + `lastSyncedLocalVersion`（对齐基线，§7.1）。

### 6.5 拉取更新（中心 → 镜像）

中心版本比镜像记录的 `centralVersion` 新时，列表镜像行出「中心有更新」提示；用户点「拉取更新」，走 §6.4 路径但本地行已存在（`updateGraph` 更新内容、本地 id 不变），引用重写按既有映射（镜像行自己的本地 id 映射已在）。中心回滚也是版本递增，同样以「中心有更新」呈现。

### 6.6 内嵌密钥（builder check ①，用户裁定：检测 + 显式勾选默认不勾 + 提醒）

1. **检测**（桌面编排口，发布前逐图扫描 graphJson）：http 节点 auth 的 basic 密码 / bearer token / header 值 / acs3 的 accessKeySecret，email 节点的 SMTP `password`，database 节点直配的 `host/username/password`（非 `dataSourceId` 路径），notify 节点的 `webhookUrl`——检测规则按 graph-schema 的字段清单实现（计划期落成清单常量，判「非空即视为敏感」；字段级白名单不做）。
2. **呈现**：发布确认对话框列出检测到的密钥字段（按图分组：「图 A：http 节点「调用 XX」含 bearer token」），缺省全不勾；勾选说明文案明说「勾选后该项随工作流进入团队库，全员可见并进版本快照」。
3. **放行**：存在未勾选的检测项时不放行发布（提示「以下密钥未确认——确认携带或先移除」）；全部勾选或图里没有检测项才进入 publish。
4. server 不重复检测（密钥经确认后就是合法载荷内容）。清欠批刚升级的内置技能指纹机制与本节无关（那是分发，这是共享）。

### 6.7 模型引用重绑清单（builder check ②，用户裁定：清单法）

拉取落地完成后，编排口扫描落地图的 `modelId` / `providerId`（llm / intent / imageGen / vectorize / vectorSearch / hybridSearch / rerank 节点）与 http 节点的本机绝对路径等本机引用，对照本地 model / provider / dataSourceConfig 表，产出**重绑清单**：每项带图名、节点名、引用的 id、本地是否命中（命中 ≠ 语义正确——同号可能是别的模型，清单里「命中」只提示「同 id 存在，请核对是否同一模型」）。清单以对话框一次性呈现（「这些节点需要核对 / 重绑」），不阻塞运行——用户可以带着清单直接跑，错了按 A4 由清单免责。provider + 模型名的自动映射法记复杂度台账后手（P3-xxx，计划期入册）。

## 7. 桌面端

### 7.1 镜像列（桌面迁移 v23，`graphDefinition` 加三列）

- `centralId TEXT NULL`（uuid 字符串；null = 纯本地）
- `centralVersion INTEGER NULL`（上次同步/拉取时中心的版本号）
- `lastSyncedLocalVersion INTEGER NULL`（上次对齐时本地的乐观锁 version——「本地有改」的判定基线：`lastSyncedLocalVersion != 本地 version` 即本地在上次对齐后改过，builder check ③ 的裁定：只有前两列判不出本地动没动）

DDL 照 v22 先例（`IF NOT EXISTS`、`$executeRawUnsafe`、不调模型面、不走 v1 快照）；SQLite `ALTER TABLE ADD COLUMN` 无 `IF NOT EXISTS`，幂等靠 PRAGMA table_info 判存在性（v22 已有同类处理先例，实现细节留给计划）。另建防并发双拉的唯一索引：`(userId, centralId)`（照 testCase 中心缓存防重唯一索引先例，`testFolder_…_key` 命名口径）。

「本地有改 / 中心有更新」的状态判定全由三列 + 本地 version 推出：

| 状态 | 判定 |
| --- | --- |
| 纯本地 | `centralId IS NULL` |
| 与中心一致 | `centralVersion == 中心当前版本 && lastSyncedLocalVersion == 本地 version` |
| 本地有改（出「同步到团队」） | `lastSyncedLocalVersion != 本地 version` |
| 中心有更新（出「拉取更新」） | `centralVersion < 中心当前版本` |
| 中心已删 | sync / 拉取更新遇 404（§7.4） |

### 7.2 列表与编辑器入口

- 工作流列表：镜像行（有 `centralId`）加「来自中心」小标记，行菜单按上表状态出「同步到团队」（本地有改）与「拉取更新」（中心有更新）；纯本地行的行菜单出「发布到团队」。
- 编辑器：镜像行的编辑与本地编辑完全一致（本地改的是镜像），保存照旧记本地版本历史；**中心版本链与本地版本链是两条线，编辑器内不混排**——中心链的浏览走列表行菜单「中心版本历史」打开独立对话框（复用 GraphVersionsDialog 的展示组件形态，另接中心数据源；第一版只读 + 回滚）。
- AI 编排面板不出共享入口（面板只管图内容）。

### 7.3 同步流与冲突

「同步到团队」= 把本地镜像当前内容推回中心（载荷带 `baseVersion = centralVersion`）。冲突（`GRAPH_LIB_VERSION_CONFLICT`）时提示「团队里已有更新的版本」并列出中心当前版本号，用户可选「先拉取更新」（丢本地改动前确认）或「强制覆盖」（以本地为准推一版，二次确认）。强制覆盖 = 带 `force: true` 重发 sync。同步成功后 `centralVersion` 与 `lastSyncedLocalVersion` 一起刷新到对齐点。

### 7.4 中心已删（builder check ⑤，照 uitest 先例）

镜像行的 sync / 拉取更新遇 404（中心条目已删）时：**detach 转回纯本地**——清掉三列镜像字段，本地图行原样保留（uitest `detachCentral` 先例），列表标记消失；之后它可以作为纯本地工作流**重新发布**（走 §6.2 首发布流）。一起拉下来的子图镜像各自独立处理（谁的 sync 撞 404 谁 detach，不级联）。发现时机不做主动轮询——列表不因中心条目被删而实时变化，用户操作该行时才知道（与远程列表的能力降级同口径）。

## 8. 远程主机与已知限制

- **远程主机**（HD 批 host-routing）：共享入口对远程主机的工作流**不出**——远程工作流是远端本地资产，第一版共享只做本地主机的图（已知限制，将来随远端服务端有 graphLibrary 能力再议）。
- L1 PG 凭据不随发布：database 节点带 `dataSourceId`（引用本地 `dataSourceConfig`），发布原样保留、拉取方运行时报「数据源不存在」自己重配（记复杂度台账，将来「团队 PG 凭据 vault」独立增量）。
- L2 环形引用发布中止（口径与运行器同源）。
- L3 引用重写后的 graphJson 与发布方字节不一致是预期行为（同步推本地当前内容，不依赖字节一致）。
- L4 模型引用重绑用清单法（§6.7）：拉取方同号模型可能是别的模型，清单只提示核对；provider+模型名自动映射法记台账后手。
- L5 http 节点的本机绝对路径（binary 请求体等）跨机器无意义，重绑清单一并提示、不做自动改写。
- L6 「中心已删」不主动发现（§7.4——用户操作该行时才知道）。

## 9. 与 uitest 先例的对照表

| 维度 | uitest 中心用例库 | 工作流团队共享 |
| --- | --- | --- |
| 通道族 | case-library/*（10 端点） | graph-library/*（8 端点） |
| 表 | CentralTestCase / CentralTestCaseVersion | CentralGraph / CentralGraphVersion（+refsJson 引用边） |
| 权限 | `@TeamFace()` 全成员可入 | 同 |
| capability | caseLibrary | graphLibrary |
| 凭据 | credentialId 引用 + 拉取重密封 | PG 凭据不随发（L1） |
| 乐观锁 | version | version + 镜像侧 centralVersion |
| 软租约 | 有（lease 族） | 无（编辑在本地，第一版不做中心编辑） |
| publish 直通 | 无直通（必经主进程编排口） | 同（级联解析在主进程） |
| 版本历史 | 中心链 | 中心链与本地 50 版两条线不混排 |

## 10. 批次划分建议（writing-plans 时细化）

- **批 1（server 基建）**：server prisma 迁移（两表）+ `graph-library.controller.ts` + service + capability `graphLibrary` + jest 测试；`@tianshu/protocol` 的通道与载荷类型；桌面主进程对 server:* 通道的直通登记。
- **批 2（桌面发布与拉取）**：桌面迁移 v23（三列 + 唯一索引）、主进程编排口（闭包解析 + 密钥检测与勾选对话框 + 引用重写 + publish/pull 编排 + 重绑清单）、列表入口（发布 / 拉取 / 镜像标记）、中心库浏览入口（对接团队页或列表页，位置计划期定）。
- **批 3（同步与版本链）**：同步流与冲突呈现、强制覆盖、拉取更新提示、中心已删的 detach、中心版本链对话框（只读 + 回滚）、文档收尾（手册 / 更新日志 / 复杂度台账后手入册）。

每批的门照 2026-12-27 口径（改动面单跑 + typecheck + lint；server 批另跑它的 jest 与 tsc；改 core 另跑它的单测与 build + `sync:core`；改漂移清单文件另跑 `check:drift`）；模型分工照旧（誊写 haiku / 判断与评审 opus / 终审 fable）；每批直接提交在本地 main。
