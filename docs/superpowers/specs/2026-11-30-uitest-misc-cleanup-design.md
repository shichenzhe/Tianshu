# 四期杂项收尾批 设计（short design）

- 日期：2026-11-30
- 性质：已裁定欠账核销批——无新设计决策，每项修法来自原 ledger 记账与现场核实
- 范围：四期直接遗留 9 项 + roadmap M-1 顺带 1 项，共 10 项；主进程 i18n 债**不纳入**（远期基建债，非一刀活）
- 并行批护栏：`.superpowers/sdd/` 下见 `2026-11-30-remote-turn-resume` 与 `2026-11-30-calibration-persistence-f2` 两个他线工作区（resumeTurn 远程化 / 校准持久化）——本批文件集与其零交集，git add 只加本批文件

## 逐项修法（现场已核实）

### T1 server 面（3 项）

1. **openapi follow-list 出参 schema 不透明**
   - 现状：`FollowView` 是 interface（team-follow.service.ts:10），Nest Swagger 反射不出形状 → openapi 出参退化为空 schema，sdk 侧类型不透明
   - 修法：`team-follow.service.ts` 的 `FollowView` interface → class（字段 `id`/`targetType`/`targetId`/`createdAt`）；controller 返回类型不变（class 与 interface 结构同型）；重生成 openapi + sdk（`check-openapi-fresh` 门禁回绿）
   - 验证：openapi.json follow-list 200 出参具名形状 + server jest team 面 + 双门禁 exit 0

2. **assertUrl server 侧二次复制收编**
   - 现状：`uitest-executor.service.ts` 内二次复制 assertUrl（原权威在 `@tianshu/core` uitest runner——执行核单份裁定 R 系；桌面另有 `electron/domains/security/assert-url.ts` 单份先例）
   - 修法：core runner 的 assertUrl 导出（若未导出）→ executor 改 import；**web-tools.ts 的 assertUrl 不动**（web 域语义，另一套；是否收编超本批范围，报告即可）
   - 验证：server jest team 面 + packages 单测（runner 导出面）+ desktop typecheck（alias 直引源码）

3. **executor schedule passed 测试补真实调度形状**
   - 现状：schedule passed 用例走直接调用面（computeAudience 短路保语义无实害），真实调度形状（带 automationRunId 入队→runOnce 全链）未覆盖
   - 修法：executor spec 补一例——schedule 触发 runOnce 全链 passed → 断言零 publish（R102 调度 passed 静默的端到端钉）
   - 验证：server jest executor spec 聚焦

### T2 desktop 面（4 项）

4. **四线 parked 双非空 relPath 历史行**（四线终审 parked 原文：三期就地刷新径不铸不清）
   - 修法：desktop 就地刷新凭据的 patch 语句同补 `relPath: null`（与 5df5bf99 铸造面口径对齐）；一行
   - 验证：desktop uitest 聚焦 vitest + 现场核刷新径 patch 语句

5. **useFollowBell 覆盖键 +connId**
   - 现状：TeamLibraryPanel / TeamRunPanel 各有 follow 关注 query（终审：覆盖键未含 connId，连接切换 in-flight 窄窗靠自愈）
   - 修法：queryKey 补 connId；两 Panel 各自现场核（若两份实现则同修，不抽单份——重复定义问题超本批范围记账即可）
   - 验证：desktop uitest 聚焦 vitest（panel 测试）

6. **迁移号注释跟随漏**
   - 现状：`electron/commons/prisma-client.ts:264` 注释「server 侧迁移 13_ 成对」——三线改名 7a_/7b_ 后跟随漏（ledger 误记文件名为 ensure-approval-pending-table.ts，该文件不存在，实际在此）
   - 修法：注释改「server 侧迁移 7a_ 成对」；一行注释

7. **CLAUDE.md 笔误**
   - `CLAUDE.md:234`「Docker Playwright 基座 v1.65-noble」→「v1.65.1-noble」；一行

### T3 mobile 面（1 项）

8. **M-1：refreshRestoredApprovals 显式时序令牌门**（roadmap 台账第 9 条原文）
   - 现状：断线重连拉取的迟到响应可能与新一轮 live 流交错——合流安全靠幂等+toolCallId 去重+服务端真值行的构造性质兜底（行为无缺陷，final review 判真 deferral）
   - 修法：一行——补拉响应加显式时序令牌门（迟到响应丢弃），定义以批 10 T4 现场（`apps/tianshu-mobile` loadHistory/refreshRestoredApprovals）为准
   - 验证：mobile vitest 聚焦（审批/双源合流相关 spec）

### T4 E2E harness（1 项）

9. **E2E chromium 双下载缓存复用**（~300MB/轮，已裁接受但本批一刀）
   - 现状：E2E 每轮设隔离 TIANSHU_DATA_ROOT → server executor 浏览器 downloaded 档（缓存落数据根）每轮全新下载；⑥⑦ 链双下载
   - 修法：e2e harness 首轮解析后以 `UITEST_BROWSER_PATH` env（三线 supply 优先档）传子进程复用——或等效机制（实现者现场读 e2e-smoke.ts 两条链的 spawn env 链定钉法，原则=共享一份下载产物，不动 supply 语义）
   - 验证：`npm run test:e2e:server` 全绿 44/44 且第二轮跑下载耗时显著缩短（日志证据）

## 全局约束

- 每项均为**已裁定行为的核销**——零新设计决策；实现中发现与原裁定冲突 → 停下报告
- server jest 隔离跑 / desktop vitest Windows 基线 ~115 聚焦跑 / mobile vitest
- conventional commit；中文注释；protocol dist 不入 add
- 本批不动：relay-admin、packages 协议、autoumation-runner.ts（他线工作区）

## 反目标

- 主进程 i18n 债（远期）不在本批
- web-tools assertUrl 收编、useFollowBell 重复定义抽单份——超范围，报告记账
- 不动他线工作区文件（remote-turn-resume / calibration-persistence-f2）

## E2E 两条典型路径（终审钉）不受影响声明

本批零行为变更（注释/测试/schema 透明化/一行守卫），⑦ 双路径断言面不动。
