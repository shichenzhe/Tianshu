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
| P0-1 | ~~relay 仅首帧 auth（连接期校验后不再验）~~ **主体已清偿（relay 多租户批 Task 5/6，AR 批核实划线）**：kick 即时拆存量（/internal/kick + registry 按 ak 反查断连）+ CRL 45s 周期补偿面（fail-static/fail-close 停机语义为 spec §5.3/§5.4 显式裁定——只拒新、永不拆存量）。登记于 2026-11-02（多租户批之前）——第三条台账假账。残余降级 P2-1 | 2026-11-02 安全审查遗留（多租户批已清偿主体） | ✅（残余见 P2-1） |
| P0-2 | ~~TOFU 无 UI（首次主机指纹信任无用户确认面）~~ **已清偿（2026-11-05 `4e644049`，AR 批核实划线）**：TOFU 确认仪式全链在座（connections.confirmFingerprint 钉扎+confirmedAt+重建 transport 强校验 / console IPC / ServerApi / E2eFingerprintCard pending-confirm 确认卡）。**台账教训**：AR-T7 初始台账（2026-12-05）从 2026-11-05 design-docs 审查报告抄录时未对照现状——该项审查当日即被清偿，登记时已是假账。台账抄录须逐项对照现状（与 T1 假红同理：账面信号可信度） | 2026-11-05 design-docs 审查（当日已清偿） | ✅ |
| P0-3 | ~~openSecret 未收口~~ **已清偿（批1A 凭证收口批，AR 批核实划线）**：原指控「chat.service 四处直读 provider 行未走 openSecret」——现状四读取点（chat-context-assembly/原 assembleContext、chat-aux-completions/原 polishText、chat.service loadFallbackModel、handover-summary）全部经 openProviderSecrets 解密后喂 createChatModel（AUTH_FAILED 风险不存在）。同 P0-2 教训：审查快照「需核实」项后来核实收口，台账抄录未对照现状 | 2026-11-05 design-docs 审查（批1A 已收口） | ✅ |
| P0-4 | ~~打包态快照指纹不匹配「记日志带伤启动」~~ **已清偿（2026-12-05，AR-T2 S3）**：阻断+对话框落地（Ruling 2），schema-mismatch.test 四形态守护 | v0.1.1 事故模式（红队审查攻击 3） | ✅ |

## P1（显式续期管理）

> OM 批（2026-12-06）收官：P1 全部清偿或终态登记（P1-1 lint 清偿、P1-4 迁移收编、P1-5 双端终态；P1-2/P1-3 维持既定清偿路径）。

| # | 欠账 | 来源 | 状态 |
|---|---|---|---|
| P1-1 | ~~server lint ~190 errors（subtree 上游债，根仓修会成冲突面）~~ **已清偿（2026-12-06，OM-S3）**：实况复核仅 34 个 prettier 格式错（`--fix` 清零，diff 纯格式无语义改动）——「~190 语义性错误」为过时数字，「subtree 冲突面」在单根历史下不成立（无上游）。CI server job lint 步已恢复（须在 prisma generate 后跑：generated 未入库，缺失时 type-aware 规则假红 1800+，worktree 实证）。残余 353 条 eslint-disable 压制消息降级 P2-2 | ci.yml 注释 | ✅（残余见 P2-2） |
| P1-2 | 桌面端 54 用例 Windows 平台假设（chmod/SIGTERM/路径分隔符） | 2026-11-02 裁定 | 已补 Windows test:packages 冒烟（AR-T6）；全量清偿另批 |
| P1-3 | drift 42 对消亡期限（2027-06-30；13 对已定性 permanent） | AR-T3 | 到期逐对处置：收编除册或升格 permanent |
| P1-4 | ~~ensure* 散点迁移（21 个）未收编单点 runner~~ **已清偿（2026-12-05，AR-T2 S2）**：schema 类十 ensure 收编 v8..v17，注册表+runner+逐步落账（migration-runner.test 四场景守护）；余 ensure*（TianshuData/webhook/face 等运行时服务类）不属迁移面 | AR-T2 spec | ✅ |
| P1-5 | chat.service.ts 拆分：3035→2066 行（AR-T5 五刀 2026-12-05 全落地——chat-context-assembly/chat-aux-completions/chat-approval-resume/chat-stream-orchestrator/chat-toolset 五模块迁出，每刀全量绿逐刀提交，累计 -969） | AR-T5 spec | **终态登记（结构到位，数字目标撤销）**：残余 2066 行为内聚编排门面——IPC 注册面 + 入口编排（send/sendRound/resumeTurn/regenerate/editAndResend/compact）+ 组装解析群（resolveAgentOptions/loadFallbackModel/collectSkills）+ 状态/快照面；进一步拆分为纯 IPC 搬家无实值。原 <800 行目标基于拆前结构估算，撤销。**server 侧同构五刀 OM 批 S4 已落地**（chat-runner.service.ts 2151→964 行，src/core/chat/ 五模块与桌面端同名对照，2026-12-06） |
| P1-6 | ~~prettier 默认尾逗号与 CLAUDE.md「无尾随逗号」矛盾~~ **已裁定清偿（2026-12-05，AR 批）**：改 CLAUDE.md 对齐工具链实况（trailingComma=all 即 prettier 3 默认、无独立 .prettierrc；改配置会引全仓格式大 diff 零收益——lint 债清偿批已按默认配置清完 631 处格式债） | memory 挂账 | ✅ |
| P1-7 | ~~@tianshu/protocol ServerEvent 类型面缺 teamVaultKey 字段~~ **已清偿（2026-12-05，AR 批 `188653c0`）**：server.connected 载荷补 `teamVaultKey?: { source: string; degraded: boolean }`（宽松口径与 desktop wire 一致）；消费侧 as 断言移除（复核保留为运行时防御）；packages 477/477 + desktop console 域 192/192 绿 | AR-T4 | ✅ |

## P2（残余小口，不冻结新战线）

| # | 欠账 | 来源 | 清偿路径 |
|---|---|---|---|
| P2-1 | ~~CRL 刷新成功后不拆存量命中连接~~ **已清偿（2026-12-05，AR 批 `984f2aad`）**：onRevocationsApplied 回调 + registry.kickTenant 接线（成功路径补偿面；fail-static 失败路径语义不动）；单元+集成双用例守护，与既有「fail-close 只拒新不拆存量」互补成边界对 | AR 批核实 P0-1 残余（2026-12-05） | ✅ |
| P2-2 | server 353 条 eslint-disable 压制消息（no-unsafe-member-access 122/no-unsafe-call 105/no-unsafe-assignment 65/require-await 52 等；热点 db-client.ts 173/checkpoint-store.ts 29 及 test/ 下）——已完成批次的主动压制，非新债 | OM-S3（2026-12-06 入册） | 清偿另批（spec 2026-12-06-om §5-H7） |
| P2-3 | uitest 存量缺陷四项（PA spec §0.2）：D2 iframe 内元素不可见不可操作 / D3 对话框被静默取消 / D4 录制勾选框与文件输入产出非法步骤 / D5 iframe 内点链接录出让顶层跳走的 goto。**D2 的重放执行面已随 PA 批 2 清偿（2026-12-11）**——带 `frames` 的步骤在重放与 server 执行上可定位并操作 iframe 内元素；D2 的感知与编写面（快照 ref、会话工具、编辑器）仍在，其余各项按 PA 批次推进 | PA spec 2026-12-10 读码与实测 | PA 批 3–5 清偿其余各面（D2 感知与编写面批 3、D3 批 4、D4/D5 批 5） |
| P2-4 | uitest 浏览器缓存半截不降级：`binary-resolver.ts` 的「自愈收编」与 cached 判定只看可执行在不在——标记与 chrome.exe 都在但缺主 DLL 时恒判 cached，launch 报 `spawn UNKNOWN` 而不降级系统 Edge（源码注释原标「风险接受」，2026-12-10 本机应验）；无缓存时慢网下每次要等满下载超时才降级 | PA 批 1 Task 5 前置核查发现 | 清偿另批：收编与 cached 判定加伴随文件校验，坏目录先移除再重下 |
| P2-5 | `extract` / 元素级截图 / 失败步补捕的定位解析没有轮询窗：三处都只解析一次作用域与定位链，frame 路径某层未命中即时抛「定位链未命中」——SPA 动态插入 iframe 后紧接 `extract` 会间歇性红（act / expect / wait(selector) 每轮轮询重新解析，有窗）。`extract` 的单次解析是存量行为（主 frame 同样如此），frames 让它更容易撞上；补捕失败降级为无快照，不掩蔽原失败 | PA 批 2 终审（2026-12-11 入册） | 清偿另批：批 3/4 三处复用 act 的轮询窗（`pollUntil` + `resolveInScope`） |
| P2-6 | `act: scroll` 带 `frames` 仍是页面级滚轮：`frames` 只用于校验定位链，滚动走 `page.mouse.wheel` 不进 frame——滚的是鼠标指针所在的文档（通常是主页面），不保证落在 `frames` 指向的 frame，步骤却 passed | PA 批 2（spec §4 明写为边界；2026-12-11 入册） | 清偿另批：批 3 编辑器给 act 加「所在框架」区块时不给 scroll 提供，或批 4 实现 frame 内滚动 |
| P2-7 | **存量，提请用户裁定**——`expect count` 的 `args.expected=0` 在元素不存在时恒失败：`probeCount` 经 `withLocator` → `resolveLocator`，链上各 hint 的 `count()` 全为 0 即报「定位失败：定位链未命中」，到不了数量比较（终审实测 `{passed:false, "定位失败：定位链未命中"}`）。「断言元素已不存在」现只能用 `not` + `visible` | PA 批 2 终审实测（2026-12-11 入册；非本批引入） | 提请用户裁定：`probeCount` 改为直接比较 `locator.count()`（不经「`count()>0` 才胜出」的 `resolveLocator`）——单独一个小修，与批 3 无依赖 |
| P2-8 | **存量，提请用户裁定**——`expect.maskLocators` 不在插值面：`interpolateStep` 的 expect 臂只插 `args` / `locators` / `frames`，mask hint 里的 `${var}` 原样到驱动——引用未定义变量不报 UitestVarError，运行时按字面量定位，通常以「mask 定位失败: 定位链未命中」收场，错误文案不指名变量。是否有意未核实 | EN12 工程版批 4 起的存量；PA 批 2 终审发现（2026-12-11 入册） | 提请用户裁定：纳入插值面（与 `locators` / `frames` 同口径），或明文裁定不插 |
| P2-9 | 混版本下带 `frames` 的用例缺少能力门控：旧端或陈旧 core dist 把 `frames` 静默剥离后步骤落到主 frame——带 `not: true` 的断言与只带 `frames` 的 `wait for:"selector"` 假绿（主 frame 有同名元素时 `expect` / `extract` 也是，spec §13 第 2 项）；旧桌面编辑带 `frames` 的用例，回写会剥掉 `frames`，并可能经同步写回中心库。证据边界：桌面路径 O 与 server ⑥-b 两条 E2E 的夹具同站（两个 `127.0.0.1` 端口），跨站只有终审一次性探针 | PA 批 2 终审（2026-12-11 入册） | 清偿另批：批 3 评估发布 / 同步前的版本门控，并把两条 E2E 夹具的中间层换成 `localhost`（夹具服务同时监听 `127.0.0.1` 与 `::1`），把跨站结论固化进 E2E |

## 维护纪律

- 新批 spec 的「风险与回退」或 Ruling 中如涉及新增欠账，必须同步在本表登记。
- 每季（3/6/9/12 月首周）复核一次：P0 是否仍然 P0、P1 是否无痕续期。
