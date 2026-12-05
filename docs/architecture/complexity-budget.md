# 复杂度预算台账（complexity budget ledger）

> AR-T7（spec [2026-12-05-audit-remediation](../superpowers/specs/2026-12-05-audit-remediation-design.md) §7 / Ruling 5）。
> 本台账是「复杂度税」的显式账本：每开一条新战线（新 capability 域/「五线」级批），所有既有战线的边界都要再付一遍组合成本——本表把欠账摆到台面上，避免欠息时再借新债。

## 冻结规则（Ruling 5）

1. **新战线开批前，P0 项必须清零**（P0 = 会在生产/用户面造成真实伤害的欠账）。
2. **P1 挂账续期须显式裁定留痕**：在对应条目追加「续期批次 + 理由」，无痕续期视为违规。
3. 台账随批更新：清偿即划线移除；新增欠账须入册（不许只活在 memory/口头）。

## P0（新战线冻结条件）

| # | 欠账 | 来源 | 清偿路径 |
|---|---|---|---|
| P0-1 | relay 仅首帧 auth（连接期校验后不再验） | 2026-11-02 安全审查遗留 | relay 侧每帧/定期验签或 CRL 短周期复查 |
| P0-2 | TOFU 无 UI（首次主机指纹信任无用户确认面） | 2026-11-05 design-docs 审查 | 主机页连接时指纹确认对话框 |
| P0-3 | openSecret 未收口 | 2026-11-05 design-docs 审查 | 逐使用点审计替换 |
| P0-4 | ~~打包态快照指纹不匹配「记日志带伤启动」~~ **已清偿（2026-12-05，AR-T2 S3）**：阻断+对话框落地（Ruling 2），schema-mismatch.test 四形态守护 | v0.1.1 事故模式（红队审查攻击 3） | ✅ |

## P1（显式续期管理）

| # | 欠账 | 来源 | 状态 |
|---|---|---|---|
| P1-1 | server lint ~190 errors（subtree 上游债，根仓修会成冲突面） | ci.yml 注释 | 上游清偿后恢复 CI lint 步 |
| P1-2 | 桌面端 54 用例 Windows 平台假设（chmod/SIGTERM/路径分隔符） | 2026-11-02 裁定 | 已补 Windows test:packages 冒烟（AR-T6）；全量清偿另批 |
| P1-3 | drift 42 对消亡期限（2027-06-30；13 对已定性 permanent） | AR-T3 | 到期逐对处置：收编除册或升格 permanent |
| P1-4 | ~~ensure* 散点迁移（21 个）未收编单点 runner~~ **已清偿（2026-12-05，AR-T2 S2）**：schema 类十 ensure 收编 v8..v17，注册表+runner+逐步落账（migration-runner.test 四场景守护）；余 ensure*（TianshuData/webhook/face 等运行时服务类）不属迁移面 | AR-T2 spec | ✅ |
| P1-5 | chat.service.ts 拆分：3035→2230 行（AR-T5 四刀 2026-12-05 落地——assembleContext/chat-aux-completions/chat-approval-resume/chat-stream-orchestrator 四模块迁出，每刀全量绿逐刀提交）；原 <800 目标未达 | AR-T5 spec | **续期登记（AR-T5 收官）**：残余 2230 行为 IPC 注册面/会话 CRUD/collectToolDefinitions/入口编排等装配与门面职责，chat-session-ipc 刀另批 |
| P1-6 | prettier 默认尾逗号与 CLAUDE.md「无尾随逗号」矛盾 | memory 挂账 | 待裁定：改 .prettierrc 或改 CLAUDE.md（仓内实况=trailingComma 默认 all） |
| P1-7 | @tianshu/protocol ServerEvent 类型面缺 teamVaultKey 字段（AR-T4 wire 已上线，类型同步滞后——消费侧 as ServerEvent 透传 + 形状复核补偿） | AR-T4 | 下次动 protocol 包的批次同步（server-event.ts server.connected payload + InfoPayload） |

## 维护纪律

- 新批 spec 的「风险与回退」或 Ruling 中如涉及新增欠账，必须同步在本表登记。
- 每季（3/6/9/12 月首周）复核一次：P0 是否仍然 P0、P1 是否无痕续期。
