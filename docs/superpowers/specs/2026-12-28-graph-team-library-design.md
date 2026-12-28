# 工作流团队共享（graphLibrary）设计

- 状态：用户已批准方向（2026-12-28 会话内头脑风暴：uitest 模式 / 级联发布 / 单一身份映射 / 显式同步 / 单图条目）。**设计文档待用户批准**。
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
- A2 发布把个人数据带给团队（AI 会话绑定、输入预设、PG 凭据）。
- A3 闭包漏图：发布 A 而 B 缺失，拉取方运行时撞「引用的工作流缺失」。闭包必须闭合，唯一例外是「引用的图本地已不存在」，此时发布中止并带图名。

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
  /// 引用边：[{ refCentralId, refName }]——本条目引用的中心条目 id。
  /// subflow/iterate 的 graphId 是各方本地 id，中心侧只记中心 id 边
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
| `graph-library/publish` | 级联发布。载荷 `{ entries: [{ clientKey, name, description, graphJson, refs: [{ clientKey, refName }] }] }`——条目用 `clientKey`（发布方本地 id 的字符串形式）临时标识；server 建 uuid、按 clientKey→uuid 换算引用边落 `refsJson`、每条记版本 v1；回 `{ items: [{ clientKey, centralId, version }] }`。**引用闭包解析在桌面主进程**（本地能查全量图，职责不放 server）。已存在条目的对齐见 §6.3 |
| `graph-library/sync` | 镜像改动回传：载荷 `{ centralId, baseVersion, name, description, graphJson, refs }`；`baseVersion` 不匹配当前版本即回 `GRAPH_LIB_VERSION_CONFLICT`（带中心当前版本与内容）；匹配则版本递增、记一版版本链 |
| `graph-library/delete` | 删除中心条目（owner 门禁，照 team 鉴权惯例；级联删版本行，service 层手工级联） |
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
4. 闭包内的图若已有中心映射（本地行带 `centralId`），复用其中心条目：本地内容与中心一致（`centralVersion` 对得上）则原样引用；本地改过则先走 sync 推上去再引用，一个闭包一次发布里连续完成。

### 6.2 首发布流（根图未发布过）

1. 闭包内未发布的图打包发 `publish`（clientKey = 本地 id 字符串；refs 用 clientKey 表达）。
2. server 落 CentralGraph + CentralGraphVersion v1，换算引用边落 `refsJson`。
3. 回包 `{ clientKey → centralId }` 映射，桌面落映射列；本地版本历史**不**因发布追加新版本（发布不改变图内容；版本历史记的是内容变化）。
4. 闭包内已映射且未改的子图不进 publish 载荷，只出现在其它条目的 refs 里。

### 6.3 已存在条目的对齐（防重复条目）

本地无映射但中心已有同名条目时：**不自动对齐**——发布中止，报错带中心条目名，让用户改名或放弃（避免把两个不同内容的图误合并成一条）。唯一例外：同内容指纹（sha256(graphJson) 相同）视为同一图，直接复用中心 id 落映射、不新建条目。

### 6.4 拉取落地与引用重写

1. `get` 回包整组条目（根图 + 引用闭包内全部条目，server 按 refsJson 展开）。
2. 拉取方逐图落地：本地无此 centralId 映射 → `createGraph`（新本地行）；已有映射 → `updateGraph`（更新本地行内容）。
3. **引用重写**：落地前按「中心 id → 拉取方本地 id」映射改写 graphJson 里 subflow/iterate 的 `graphId`；改写后过 `validateGraph`，不过不落地（坏包不落地）。
4. 落地后本地版本历史记第 1 版（来源 `import`——既有五值之一，「从外部来的初始版本」语义恰好吻合；拉取更新同样记 `import`）。
5. 映射列落 centralId + 拉取时的中心 version。

### 6.5 拉取更新（中心 → 镜像）

中心版本比镜像记录的 `centralVersion` 新时，列表镜像行出「中心有更新」提示；用户点「拉取更新」，走 §6.4 路径但本地行已存在（`updateGraph` 更新内容、本地 id 不变），引用重写按既有映射（镜像行自己的本地 id 映射已在）。中心回滚也是版本递增，同样以「中心有更新」呈现。

## 7. 桌面端

### 7.1 镜像列（桌面迁移 v23，`graphDefinition` 加两列）

- `centralId TEXT NULL`（uuid 字符串；null = 纯本地）
- `centralVersion INTEGER NULL`（上次同步/拉取时中心的版本号）

DDL 照 v22 先例（`IF NOT EXISTS`、`$executeRawUnsafe`、不调模型面、不走 v1 快照）；SQLite `ALTER TABLE ADD COLUMN` 无 `IF NOT EXISTS`，幂等靠 PRAGMA table_info 判存在性（v22 已有同类处理先例，实现细节留给计划）。

### 7.2 列表与编辑器入口

- 工作流列表：镜像行（有 `centralId`）加「来自中心」小标记，行菜单出「同步到团队」（本地有改）与「拉取更新」（中心有新版本）；纯本地行的行菜单出「发布到团队」。
- 编辑器：镜像行的编辑与本地编辑完全一致（本地改的是镜像），保存照旧记本地版本历史；**中心版本链与本地版本链是两条线，编辑器内不混排**——中心链的浏览走列表行菜单「中心版本历史」打开独立对话框（复用 GraphVersionsDialog 的展示组件形态，另接中心数据源；第一版只读 + 回滚）。
- AI 编排面板不出共享入口（面板只管图内容）。

### 7.3 同步流与冲突

「同步到团队」= 把本地镜像当前内容推回中心（载荷带 `baseVersion = centralVersion`）。冲突（`GRAPH_LIB_VERSION_CONFLICT`）时提示「团队里已有更新的版本」并列出中心当前版本号，用户可选「先拉取更新」（丢本地改动前确认）或「强制覆盖」（以本地为准推一版，二次确认）。强制覆盖 = 带 `force: true` 重发 sync。

## 8. 远程主机与已知限制

- **远程主机**（HD 批 host-routing）：共享入口对远程主机的工作流**不出**——远程工作流是远端本地资产，第一版共享只做本地主机的图（已知限制，将来随远端服务端有 graphLibrary 能力再议）。
- L1 PG 凭据不随发布：database 节点带 `dataSourceId`（引用本地 `dataSourceConfig`），发布原样保留、拉取方运行时报「数据源不存在」自己重配（记复杂度台账，将来「团队 PG 凭据 vault」独立增量）。
- L2 环形引用发布中止（口径与运行器同源）。
- L3 引用重写后的 graphJson 与发布方字节不一致是预期行为（同步推本地当前内容，不依赖字节一致）。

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
- **批 2（桌面发布与拉取）**：桌面迁移 v23（两列）、主进程编排口（闭包解析 + 引用重写 + publish/pull 编排）、列表入口（发布 / 拉取 / 镜像标记）、中心库浏览入口（对接团队页或列表页，位置计划期定）。
- **批 3（同步与版本链）**：同步流与冲突呈现、强制覆盖、拉取更新提示、中心版本链对话框（只读 + 回滚）、文档收尾（手册 / 更新日志 / CLAUDE.md 若涉及）。

每批的门照 2026-12-27 口径（改动面单跑 + typecheck + lint；server 批另跑它的 jest 与 tsc；改 core 另跑它的单测与 build + `sync:core`；改漂移清单文件另跑 `check:drift`）；模型分工照旧（誊写 haiku / 判断与评审 opus / 终审 fable）；每批直接提交在本地 main。
