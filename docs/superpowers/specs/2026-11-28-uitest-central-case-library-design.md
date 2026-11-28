# uitest 四期二线：中心用例库（发布/拉取/乐观锁/版本历史）设计

- 日期：2026-11-28
- 状态：brainstorm 已收敛（用户裁定：run 台账走 A 只中心化用例库；含 credentialId 用例拒发布为我方裁定——用户可否决）；builder check 8 问已分拣修订，待审定
- 参照：四期总纲（一线 spec `2026-11-28-uitest-server-team-auth-design.md` §0）；一线 R43–R60 续有效（memberContext/权限矩阵/审计地基已交付）
- 前置：一线全部落地（main 至 64f55d97）

## 0. 定位与已定形状

战线 2/5：server 长出**中心共享用例库**——多人共同维护（深度共享）、发布即搬家、乐观锁、版本历史+回滚、正在编辑软锁。**run 台账不中心化**（裁定 A）：重放仍发生在成员桌面、run 落本地库，团队 run 可见性随战线 3（server 执行）+5（调度通知）兑现——run 生产端保持单一份。桌面本地库为真本地私有库，行为不变（发布后本地副本降只读缓存）。

## 1. 目标与非目标

**目标**：server 建中心用例表+版本历史表（双方言迁移 **10_**——9_ 已被 B4 缓存计量批占用）；发布流（本地→中心）/拉取流（中心→本地只读缓存+同步刷新）/团队 CRUD 通道（乐观锁）/版本历史与回滚/正在编辑软锁；桌面用例库页「团队」tab（五态门控照 TeamPanel 先例）+本地行发布入口与只读缓存标识。

**非目标**：run/testRun/testStepResult 中心化（战线 3）；团队凭据 vault（战线 4——含 credentialId 用例本线拒发布）；基线图/diff 产物中心同步（随执行线）；跨团队可见性（一 server 一团队续）；实时共编 CRDT；分享链接（远期）。

**反目标**：桌面本地库（私有用例/录制流/本地重放）行为零变化；一线鉴权链与既有 server 面零回归；步骤模型不fork（中心库 stepsJson 与桌面 UitestStep 同构单份——schema 仍以 @tianshu/core 为准）。

## 2. 数据模型（server 主库，双方言迁移 10_）

- 新表 `CentralTestCase`：`id`（uuid）/ `name` / `baseUrl`（**必带**——goto 相对址解析基准，缺失则任何端都无法正确重放）/ `description?`（列名与桌面 testCase 对齐，不另造 `note`）/ `stepsJson` / `tagsJson?` / `version`（Int，从 1 递增）/ `createdByMemberId` / `lastModifiedByMemberId` / `lastModifiedAt` / `editingMemberId?` / `editingSince?`（软锁租约，§5）/ `createdAt` / `updatedAt`
- 新表 `CentralTestCaseVersion`：`id` / `caseId`（索引）/ `version` / `stepsJson` / `name` / `baseUrl` / `modifiedByMemberId` / `modifiedAt`——**全量快照**（简单可回滚；快照小不设保留上限，YAGNI）
- desktop `testCase` 新列 `centralId String?`（v5 迁移 ALTER ADD）：非空=已发布/已拉取（本地副本降只读缓存）；发布/拉取/同步后回填或刷新

## 3. 发布流 / 拉取流（R61/R62/R68）

- **发布即搬家（R61）**：本地用例行「发布到团队」→ `casePublish` 通道（全量 name/baseUrl/description/stepsJson/tagsJson 上行——**不含 credentialId/storageStateRelPath**，凭据引用永不出桌面）→ 中心建行（version=1 + 首版快照 + createdBy=发布者）→ 返回 centralId 回填本地行 → 本地行转只读缓存（编辑/删除入口移除，**离线重放仍可用**——重放读本地 stepsJson 照旧）；后续编辑一律在团队区对中心做
- **拉取（R68）**：`casePull` 通道幂等双用途——本地无此 centralId 行则**新建本地只读缓存行**（新 testCase 行挂 centralId，其余成员「拉回本地重放」的主径）；本地已有则**刷新该缓存行**（同步中心最新版）。已发布/已拉取行 UI 提供「从团队同步」按钮（同通道刷新语义）。自动化定时回归引用本地 caseId 的陈旧副本风险记为已知限制——同步后下次调度即跑新版
- **只读强制在 repo 层（R69）**：`UitestRepo.updateCase/deleteCase` 对 `centralId` 非空行直接拒绝（错误分类提示「已发布用例请在团队区编辑」）——AI 面板 `save_case` 更新/自愈模式、录制覆盖等一切绕过 UI 的写径同拦（UI 入口移除只是表象，主进程才是防线）；本地重放/读路径零影响
- **凭据空窗（R62）**：`credentialId` 非空的用例**拒发布**——校验点在**桌面主进程发布通道前置**（server 载荷不含 credentialId，无从校验；提示「登录态用例待团队凭据线（四期四线）」）；登录动作内联在步骤里（fill/submit act 步）的用例不受限可发布
- **撤回（删除中心用例）**：团队区删除（权限 §4）——中心行硬删+版本快照级联删；本端存在同 centralId 缓存行则解除只读（centralId 置 null，恢复私有可编辑）；其他成员端缓存行下次同步时发现中心已删（404→本地解除只读，同样恢复私有可编辑）

## 4. 通道与权限（server:* 新 capability `caseLibrary` 下，member 身份必需）

- capability 判定用**新增 `caseLibrary` 键**（R70，@tianshu/protocol additive + server 三上报点自动生效）——不搭一线 `team` 便车：一线部署的 server 有 `team` 无用例通道，误判则五态门放行后全 404
- `casePublish`（member 可）→ `{ centralId, version: 1 }`
- `casePull`（member 可）→ 中心 case 全量（含当前 version）——本地建行/刷新语义在桌面侧
- `caseList / caseGet`（member 可读，含 version/lastModifiedBy 显示名/软锁态）
- `caseCreate / caseUpdate`（member 可写；**乐观锁**：update 带 `expectedVersion`，不匹配→409 含当前 version 与 lastModifiedBy 显示名——编辑面提示刷新重试）；软锁占用提示（§5）不阻断写入
- `caseDelete`：member 可删**自己创建的**（createdByMemberId==self）；owner 可删任何（R65）
- `versionList / versionRollback`（member 可；回滚=以目标版快照为新 version 落当前——历史只增不改；**rollback 同样带 expectedVersion**（R71），与 update 同一 409 语义，防回滚静默碾压并发写）
- 审计（R57 additive）：MemberActionLog 扩 action 枚举 `casePublish/casePull/caseCreate/caseUpdate/caseDelete/caseRollback`（detail 记 caseId+version）

## 5. 正在编辑软锁（R63，非排他）

- `caseEditLease`（进入编辑即租）/`caseEditHeartbeat`（续租）/`caseEditRelease`（退出释放）三通道；租约=`editingMemberId+editingSince`，TTL 90s（心跳续期，过期自动失效）
- **仅提示不排他**：他人打开同用例编辑面显示「<显示名> 正在编辑」（获取 lease 时返回当前占用者）；乐观锁仍是唯一一致性防线——软锁丢了也不会写坏
- 桌面进入团队用例编辑面自动租/离开自动释放（卸载释放+TTL 兜底）

## 6. 桌面 UI（R64/R72）

- 用例库页「团队」tab：**内嵌连接选择器**（R72）——uitest 页无连接概念（TeamPanel 之所以有，是它住在主机页选中连接的详情里），故团队 tab 自带连接下拉：列连接注册表中已配置 memberAk 的连接，恰一条时自动选中并隐藏选择器；五态门控（未连接/无 caseLibrary 能力/未认领/已注册/无效身份）绑定**所选连接**的运行时 capability 与 teamInfo
- 列表（name/版本/最近修改人/软锁态徽标）+详情+步骤编辑器（**复用既有用例编辑组件**对中心 CRUD）+版本历史（列表/对比入口留给后续/回滚按钮）
- 本地用例列表行：新增「发布到团队」按钮（R62 拒发提示 toast）；已发布/已拉取行只读缓存徽标 + 「在团队区打开」跳转 + 「从团队同步」按钮（R68 刷新语义）
- i18n zh/en 全 t()；capability 判定用连接运行时值

## 7. 测试策略

- server jest：模型迁移/发布流（首版快照）/拉取通道载荷全量/乐观锁 409（并发双写恰一胜；rollback 竞态同测 R71）/权限矩阵（member 改删自己/owner 全量/member 不可删他人）/软锁租续释与 TTL 过期/审计落行（含 casePull）/capability 含 `caseLibrary`
- desktop vitest：团队 tab 五态（绑定所选连接）/连接选择器（多连接可选、单连接自动选中）/发布入口与 R62 拒发（**主进程前置**——含 AI `save_case` 更新/自愈绕 UI 写径被 R69 repo 层拦截）/只读缓存行（编辑删除入口移除+离线重放可用）/R69 repo 层拒绝 update/delete centralId 行/编辑器复用对中心 CRUD/软锁占用提示/centralId 回填与 R68 同步刷新（含中心已删 404→解除只读）
- E2E `test:e2e:server` 扩：发布→第二成员拉取→并发编辑 409→版本回滚→软锁提示 全链（复用一线三链路 harness 的成员装配）
- 双方言迁移/漂移测试照既有惯例

## 8. Approaches（已裁）

| 件 | 方案 | 裁定 | 理由 |
|---|---|---|---|
| run 台账 | A. 二线只中心化用例库 | **选定（用户）** | run 跟执行走，生产端单一份；团队 run 面随战线 3+5 兑现 |
| | B. 连 run 台账中心化 | 否 | 三表上报链+战线 3 后双生产端过渡复杂度 |
| 凭据空窗 | 含 credentialId 拒发布 | **选定（我方，可否决）** | 剥除产出必失败的团队用例更伤；内联登录步骤用例不受限；校验点在桌面主进程（载荷无凭据字段，server 无从校验） |
| 拉取流 | 纳入本线（casePull 幂等：新建缓存行/刷新） | **选定** | 标题即承诺「拉取」；没有拉取，第二成员看得见编辑不了也跑不了，共享故事缺半边 |
| | 推迟到战线 3 | 否 | server 执行前团队重放本就靠各自桌面——拉取是当下主径 |
| 编辑面位置 | a. 用例库页「团队」tab 复用既有编辑器 | **选定** | 用例工作流所在；组件复用最大化 |
| | b. 主机页遥控面板旁挂 | 否 | 面板遥控面窄，编辑器复用差 |
| 团队 tab 连接绑定 | 内嵌连接选择器（单连接自动选中） | **选定** | uitest 页无连接概念；TeamPanel 先例的连接来源（主机页选中态）在此不存在 |
| capability 键 | 新增 `caseLibrary` 键 | **选定** | 一线 server 有 `team` 无用例通道——搭便车则门放行后全 404 |
| 只读强制点 | repo 层（主进程）拒绝写 | **选定** | UI 入口移除拦不住 AI save_case/自愈等绕行写径 |

## Rulings（续 R43–R60）

- R61 发布即搬家：本地副本降只读缓存（编辑删除入口移除、离线重放可用）；desktop testCase 新列 `centralId` 标记；后续编辑一律对中心
- R62 含 credentialId 用例拒发布（桌面主进程发布通道前置校验+提示待四期四线；发布载荷永不含 credentialId/storageStateRelPath）；登录动作内联步骤的用例可发布
- R63 软锁非排他：lease/heartbeat/release 三通道，TTL 90s 心跳续期，仅提示不阻断；乐观锁为唯一一致性防线
- R64 团队区=用例库页「团队」tab（五态门控照 TeamPanel 先例）；步骤编辑器复用既有组件对中心 CRUD
- R65 删除权限：member 删自己创建的，owner 删任何；回滚/update member 通用（作者无关）
- R66 版本历史=全量快照（CentralTestCaseVersion），回滚=以目标版为新 version 追加；不设保留上限
- R67 中心删除=硬删+版本级联；本端缓存行解除只读恢复私有可编辑；他端缓存行同步时 404→同解除
- R68 拉取流纳入本线：casePull 幂等双用途（本地无行→新建只读缓存行；有行→刷新同步）；缓存行「从团队同步」按钮同径
- R69 只读强制在 repo 层：UitestRepo.updateCase/deleteCase 对 centralId 非空行拒绝（AI save_case/自愈等绕 UI 写径同拦）；UI 入口移除仅为体验层
- R70 capability 新增 `caseLibrary` 键（不搭 `team` 便车——一线 server 有 team 无用例通道）
- R71 versionRollback 同带 expectedVersion（与 update 同 409 语义）
- R72 团队 tab 内嵌连接选择器（列已配 memberAk 的连接；恰一条自动选中并隐藏选择器）；五态绑定所选连接
- R73 中心表必带 baseUrl、描述列名对齐 desktop `description`（不另造 note）——任何端可正确重放的前提
