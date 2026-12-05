# 2026-12-05 红队审查整改批（AR）执行

设计文档：[2026-12-05-audit-remediation-design.md](./2026-12-05-audit-remediation-design.md)。本文件是任务拆分与实施记录（AR-T 局部任务号，无全局意义）。

## AR-T1 假红根除

- [x] T1-1 根 `vitest.config.ts` throw 守卫（指引：npm run test / test:packages）
- [x] T1-2 根 `jest.config.cjs` throw 守卫（指引：npm run test -w apps/tianshu-server）
- [x] T1-3 `.githooks/post-merge`（packages 变更 → 重建共享包 dist，advisory）+ chmod +x
- [x] T1-4 根 `scripts/wire-git-hooks.mjs` + postinstall 尾段挂接
- [x] T1-5 验证：根裸跑 vitest/jest fail-fast；test:packages 不受影响；hook 两分支模拟

## AR-T2 迁移器收敛（spec-only，独立批实施）

- [ ] T2-1 独立批：migrations 注册表 + runner（S1，行为等价 + 全套单测）
- [ ] T2-2 独立批：ensure* 逐个收编（S2，每步单测逐个提交）
- [ ] T2-3 独立批：打包态阻断对话框（S3，Ruling 2）

## AR-T3 drift 消亡令

- [x] T3-1 check-drift.mjs：defaultRetireBy / pair.retireBy / fork:permanent / [EXPIRED] exit 1 / TIANSHU_DRIFT_MANIFEST env
- [x] T3-2 manifest 过账：defaultRetireBy=2027-06-30 + 13 对 permanent（design §3 清单）
- [x] T3-3 ci.yml ci job（ubuntu）补 check:drift 步骤
- [x] T3-4 验证：fixture 三形态（到期/永久/继承）+ 真实 manifest 巡检绿

## AR-T4 team key 降级可见化

- [ ] T4-1 server `getTeamKeyStatus()` 无副作用探测 + 单测（env/stored/unconfigured 三形态）
- [ ] T4-2 挂接 capabilities/注册上报载荷 + 契约测试
- [ ] T4-3 desktop 主机页警示条（zh/en i18n）+ 条件渲染测试
- [ ] T4-4 验证：server jest + desktop vitest 绿

## AR-T5 chat.service 拆分（spec-only，独立批执行）

- [ ] T5-1 独立批：chat-session-ipc 刀
- [ ] T5-2 独立批：chat-stream-orchestrator 刀
- [ ] T5-3 独立批：chat-usage 刀（目标 chat.service.ts <800 行）

## AR-T6 Windows 冒烟

- [x] T6-1 ci.yml windows 矩阵补 `npm run test:packages`（CI 首跑观察——本机 macOS 无法预验证 Windows，推送后首个 CI run 需目视确认）

## AR-T7 复杂度预算台账

- [ ] T7-1 `docs/architecture/complexity-budget.md`（P0/P1 台账 + 冻结规则 Ruling 5）
- [ ] T7-2 CLAUDE.md 新人入口加一行链接

## 实施记录

- T1（2026-12-05）：四件落地。验证：根裸跑 vitest/jest 均 Startup/config Error 带指引文案；`test:packages` 39 文件 477 用例全绿（显式 config 旁路）；wire-git-hooks 登记 core.hooksPath=.githooks；post-merge 无差异分支静默、有 packages 变更分支实际重建 protocol→core dist（worktree 内产物落盘确认）。根 eslint 新文件零问题。附：.githooks 被用户级 gitignore `.*` 规则命中，仓级 .gitignore 反白名单压回。
- T3+T6（2026-12-05）：策略层+manifest 过账+CI 两步。附带修复：归一化器只认单行 export-from 再导出——mobile-blocks 对 2026-12-02 收敛批的 prettier 多行折行（`@tianshu/core/dist/blocks` 深路径）漏剥致假 ALERT（main 现状 check:drift 本就红）；补多行试探缓冲（闭合带 from 整段丢弃、闭合无 from 本地导出回放不误吞）。fixture 五形态（到期/永久/无据永久/继承/坏日期）全对；真实巡检 57 对 告警 0/错误 0/永久 13/到期 0；三 WARN（chat-blocks 66→51、mobile-blocks 2→0、personalization-config-parse 45→35）人工复核为收敛批+归一化修复所致，--rebase 过账。
