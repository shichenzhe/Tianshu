# uitest 四期四线：团队凭据 vault 设计

- 日期：2026-11-29
- 状态：brainstorm 已收敛（用户裁定：方案 A server 持钥；member 可上传；业界对标三处调整吸收）；builder check 两勘误（迁移 12_/CredentialPanel 引用）+ 五问已裁定修订（R82–R85），待审定
- 参照：四期总纲（一线 spec `2026-11-28-uitest-server-team-auth-design.md` §0）；二线 spec `2026-11-28-uitest-central-case-library-design.md`（R61–R73 续有效——本线兑现 R62 挂起）
- 前置：二线全部落地（main 至 0671fcd8）

## 0. 定位与已定形状

战线 4/5：server 长出**团队凭据 vault**——uitest 登录态跨机共享，解禁二线 R62（含 credentialId 用例拒发布）。信任模型已裁 **A. server 持钥**：server 生成团队主密钥，blob 密文落库（库泄露≠凭据泄露）；授权成员经通道取回，**本机主密钥重密封**落本地 vault——三期重放链零改动。③ server 执行落地后 blob 可不再离开 server（执行发生在持钥处），vaultGet 下发面设计成将来可收。

**业界对标吸收（三处）**：版本化+软删（Vault KV v2 同构）；明文只在主进程流转（CI「明文只到执行边界」的桌面等价物）；登录态新鲜度元数据（云端平台运行时重登的等价物——陈旧提示重录）。

## 1. 目标与非目标

**目标**：server 团队主密钥（降级链 env > 落库 degraded）+ TeamCredential/TeamCredentialVersion 两表（迁移 12_）+ 凭据通道（元数据面渲染层直通、blob 面仅主进程编排内消费）+ 发布流解禁（携带登录态勾选）+ 拉取/同步对齐重密封（desktop v6：credentialRecord.teamCredentialId）+ 团队 tab 凭据管理区 + 审计。

**非目标**：通用秘密库（图 PG 凭据等——v1 只 uitest 登录态）；blob 级 ACL（团队级全有或全无，additive 路径留）；动态租约 TTL；mobile 端；③ server 侧执行时消费凭据（本线只交付通道与存储）。

**反目标**：桌面本地 vault 与三期重放链行为零变化（本地凭据照旧本机密封本机消费）；一线/二线通道与鉴权零回归；明文进渲染层/日志/审计行。

## 2. 密钥体系（R74）

- server 启动解析团队主密钥：`TIANSHU_TEAM_KEY`（hex 32B，env 注入——**唯一真保护**）> 自动生成落库（option 类存储，标记 degraded 记 warn——挡「库文件泄露」不挡主机 root；文档注记建议 env 部署）
- 密封：`@tianshu/core` crypto-envelope AES-256-GCM（enc:v1 信封——与桌面同构单份）
- 桌面侧零新钥：成员机器收到明文 blob 后用**既有本机主密钥**（security 域 master-key）重密封——不引入第二套桌面密钥

## 3. 数据模型（server 迁移 12_ 双方言——11_ 已被 C2 monitor 批占用；desktop v6）

- `TeamCredential`：`id`（uuid）/ `name`（团队内唯一，**唯一性含软删行**——软删不释放名字，R84）/ `version`（Int，1 递增）/ `createdByMemberId` / `lastModifiedByMemberId` / `lastModifiedAt` / `lastRefreshedAt`（新鲜度基准=最近一次 blob 更新）/ `deletedAt?`（软删标记）——**不存明文**，当前版 blob 在版本表；唯一性为 service 层事务内查改（双方言手写 raw partial index 不值得，竞态窗口照一线 claim-owner 事务再验同级防线）
- `TeamCredentialVersion`：`id` / `credentialId`（索引）/ `version` / `sealedBlob`（团队钥密封）/ `modifiedByMemberId` / `modifiedAt`——保留上限 **5 版**（追加时截最旧）；回滚=以目标版为新 version 追加（照 CentralTestCaseVersion 同构）
- `CentralTestCase` +`credentialId String?`（团队凭据引用列——当前行属性，**不进版本快照**：回滚不动凭据关联，防回滚出已删凭据悬空引用）；`caseGet` 载荷附带凭据元数据（credentialRef + credentialVersion + lastRefreshedAt——同步链比对用，R83）
- desktop `credentialRecord` +`teamCredentialId String?`（v6 ALTER——本地行与团队凭据稳定关联，照 centralId 同构）；本地 `testCase.credentialId` 语义不变（发布后指向本地凭据行照旧，重放链零改动）

## 4. 通道与权限（capability 新键 `teamVault`，R76）

**渲染层直通（server:vault*，纯元数据不触 blob，R82 修订）**：
- `vaultList`——凭据行元数据+版本列表合一（名称/当前版本/各版元数据/大小/创建者显示名/lastRefreshedAt/软删态；无 blob）
- `vaultRollback`——版本回滚（以目标版为新版追加）
- `vaultRestore`——恢复软删（undelete 语义）
- `vaultDelete`——软删；`vaultRename`——改名

**仅主进程编排内消费（触 blob 明文，不经渲染层，R77）**：
- `vaultUpload`（transport 直调）——按名 upsert：软删同名行存在→**隐式恢复+追版**（R84）；活跃同名→新版本追加+lastRefreshedAt 刷新；不存在→新建 v1
- `vaultGet`（transport 直调）——当前版 blob 明文（团队钥解封后）；软删行拒绝（R80）
- 主进程编排 IPC（渲染层发起面，载荷无 blob）：`uitest:vaultUploadFromLocal {localCredentialId, name?, connId}`——从本地 vault 选既有凭据行→主进程解封→上传（blob 来源=本地已有凭据，v1 不做团队 tab 内新录制入口——录制仍在聊天侧，录完落本地 vault 再来上传，两步零新宿主接线）

**发布/拉取/同步编排扩展（二线三通道语义增强，UI 形状不变）**：
- `uitest:casePublishToTeam` +`carryCredential: boolean`（默认 true）：credentialId 用例勾选携带→主进程解封本地 blob→vaultUpload→中心用例挂团队凭据引用；不携带→维持 R62 拒发。**blob 明文只在主进程内存流转**。`storageStateRelPath` 用例（legacy）**永久拒发不变**——提示先在本地重录铸凭据（三期已支持就地铸）再发布（R85）
- `uitest:casePullFromTeam` / `uitest:caseSyncFromTeam` 统一「对齐到中心当前版」语义（R83）：中心用例 get 载荷附凭据元数据（credentialVersion）→本地 `credentialRecord.teamCredentialId` 行版本落后则 vaultGet→主进程重密封就地刷新（照 R41）；未持有则同径新建；**同步遇团队凭据已软删→跳过刷新+保留本地副本+toast 提示**（不清引用不中断——用例仍可本地重放）
- 权限（R75）：上传/恢复/回滚/Get/列表=任意 member（贡献模式）；软删/改名=创建者自己或 owner（照 R65 同构）
- 传输面：direct 部署与静态 token 同级信任（文档注记 TLS 建议）；relay 链路既有信封加密
- 审计 additive 六 action：`vaultUpload/vaultRollback/vaultDelete/vaultRestore/vaultRename/vaultPull`（detail 记 credentialId+version；隐式恢复时补 vaultRestore 行）；凭据名可入日志，**blob 明文永不入日志/审计/错误响应**

## 5. 新鲜度（R78）

- `lastRefreshedAt` 超 **14 天** → 团队 tab 凭据列表「陈旧」徽标+提示重录；重录=聊天侧录制落本地 vault→团队 tab 上传新版本（一处刷新）；拉取/同步过该凭据的成员下次对齐时跟随刷新（R83 对齐语义）

## 6. 桌面 UI（R79）

- 团队 tab 内「凭据」管理区（五态门控沿用所选连接 + `teamVault` 能力键）：列表（名称/版本数/大小/创建者/陈旧徽标/软删态）+ 上传（**从本地 vault 既有凭据行选取**→`uitest:vaultUploadFromLocal`——纯元数据载荷）+ 软删/恢复 + 版本列表与回滚
- 发布对话框（二线发布入口扩展）：credentialId 用例显示「携带登录态到团队 vault」勾选（默认开）；storageStateRelPath 用例显示「先重录铸凭据」引导（不显示勾选，R85）；i18n zh/en
- 拉取/同步流 UI 不变（凭据对齐透明完成；软删遇提醒 toast）；capability 判定用连接运行时上报值

## 7. 测试策略

- server jest：密钥降级链（env 命中/生成落库+degraded）；版本化（追加/截断 5 版/回滚以目标版为新版）；软删（列表隐藏可恢复/Get 拒软删行）；按名 upsert（活跃追版/**软删同名隐式恢复+追版**）；权限矩阵（member 上传回滚/软删他人→403/owner 全量）；审计六 action（含隐式恢复补 vaultRestore 行）；capability 含 `teamVault`；blob 永不出现明文于日志（打码钉测）
- desktop vitest：发布携带流（勾选→vaultUpload 调用形状+中心引用挂接/不勾维持拒发/**relPath 用例永久拒发+引导文案**）；拉取/同步对齐（未持有→新建/版本落后→就地刷新/已最新→零 remote 调用/软删→跳过保留+提示）；上传编排（本地选取→载荷无 blob）；主进程隔离（blob 不进渲染层返回值——断言 invoke 返回值无 blob 字段）；v6 迁移；凭据管理区渲染（陈旧徽标/软删态/版本回滚）
- E2E `test:e2e:server` 扩：成员 A 发布携带凭据用例→成员 B 拉取→B 侧本地凭据行存在且 teamCredentialId 关联→A 上传新版本→B 同步→B 本地 blob 刷新；软删→B 再同步→本地保留+提示（不落半成品不中断）
- 双方言迁移/漂移照既有惯例

## 8. Approaches（已裁）

| 件 | 方案 | 裁定 | 理由 |
|---|---|---|---|
| 信任模型 | A. server 持钥 | **选定（用户）** | ③ server 执行可直接解不返工；成员共享零摩擦；代价=server 主机被攻破团队登录态全泄（env 钥+密文落盘缓释） |
| | B. 零知识（钥经 owner 带外分发） | 否 | 密钥运维负担+③ 解不了 blob，执行回流桌面与五战线冲突 |
| 上传权限 | member 可贡献 | **选定（用户确认）** | 多账号角色测试天然动作；删除/改名照 R65（self 或 owner） |
| | owner-only | 否 | 成员换密码要 owner 代录，协作摩擦大 |
| blob 分发面 | 仅主进程编排内消费（R77） | **选定（业界吸收）** | 明文只到执行边界的桌面等价物；渲染层永不见 blob |
| | 渲染层经 server: 直通通道 | 否 | 明文进 renderer，无谓扩大暴露面 |
| 版本化 | 全量版本+软删（上限 5） | **选定（业界吸收）** | 一处重录多处生效配上录坏可回滚——团队共享放大单手误 |
| | 就地覆盖 | 否 | 误录即全员重放失败无解 |
| 上传 blob 来源 | 本地 vault 选行上传 | **选定（builder check 后裁）** | 零新宿主接线；录制仍在聊天侧（两步）——团队 tab 内新录制入口 YAGNI |
| | 团队 tab 内起新录制会话 | 否（v1） | 浏览器 host 会话生命周期接线重一个量级 |
| 同名软删交互 | 隐式恢复+追版 | **选定（builder check 后裁）** | 名字即身份；成员少一次显式恢复操作；审计补 vaultRestore |
| | 报占用逼显式恢复 / 新建行 | 否 | 多一步摩擦 / 名字漂移 |
| 同步语义 | 对齐到中心当前版（软删跳过保留本地） | **选定（builder check 后裁）** | 拉取/同步统一幂等；同步链尽量前进不因凭据软删中断 |

## Rulings（续 R61–R73）

- R74 团队主密钥降级链：`TIANSHU_TEAM_KEY` env（唯一真保护）> 自动生成落库+degraded 标记；密封用 @tianshu/core enc:v1 信封（与桌面同构单份）；成员桌面零新钥（重密封用本机既有 master-key）
- R75 vault 权限：上传/恢复/回滚/Get/列表=任意 member；软删/改名=创建者或 owner（R65 同构）；blob 级 ACL 不做（团队级全有或全无，additive 留）
- R76 capability 新增 `teamVault` 键（不搭 caseLibrary 便车——二线 server 有 caseLibrary 无 vault，同 R70 版本偏差防护理）
- R77 blob 明文只在主进程内存流转：vaultUpload/vaultGet 不注册为渲染层 ipc 通道，仅发布/拉取/同步/上传编排内 transport 直调；渲染层只见元数据直通面（R82）
- R78 新鲜度：lastRefreshedAt 超 14 天团队 tab 陈旧徽标+重录提示；重录=新版本（对齐链让拉取过的成员跟随刷新）
- R79 发布勾选「携带登录态到团队 vault」默认开；不勾维持 R62 拒发；凭据引用是 CentralTestCase 当前行属性不进版本快照
- R80 TeamCredential 软删+版本上限 5（追加截最旧）；回滚=以目标版为新版追加；软删行 vaultGet 拒绝；拉取已删凭据用例报明确错误不落半成品
- R81 凭据名可入日志，blob 明文永不入日志/审计/错误响应（照 AK 打码先例钉测）
- R82 通道面划分（builder check 修订）：渲染层直通=纯元数据五通道（vaultList 含版本列表/vaultRollback/vaultRestore=undelete/vaultDelete/vaultRename）；主进程编排内=触 blob 二通道（vaultUpload/vaultGet）+编排 IPC uitest:vaultUploadFromLocal；vaultRollback 与 vaultRestore 分立（版本回滚 vs 恢复软删）
- R83 拉取/同步统一「对齐到中心当前版」：caseGet 载荷附凭据元数据（credentialVersion/lastRefreshedAt），本地版本落后才 vaultGet 就地刷新（照 R41）；同步遇软删→跳过刷新+保留本地副本+toast（不清引用不中断）
- R84 name 团队内唯一**含软删行**（软删不释放名字）；上传撞软删同名=隐式恢复+追版（审计补 vaultRestore）；唯一性 service 层事务内查改（竞态窗口照一线 claim-owner 同级防线接受）
- R85 storageStateRelPath（legacy）用例永久拒发不变——发布面显示「先重录铸凭据」引导（三期就地铸已支持）；本线不加 relPath→凭据铸造旁路
