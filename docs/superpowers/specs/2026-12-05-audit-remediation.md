# 2026-12-05 红队审查整改批（AR）执行

设计文档：[2026-12-05-audit-remediation-design.md](./2026-12-05-audit-remediation-design.md)。本文件是任务拆分与实施记录（AR-T 局部任务号，无全局意义）。

## AR-T1 假红根除

- [x] T1-1 根 `vitest.config.ts` throw 守卫（指引：npm run test / test:packages）
- [x] T1-2 根 `jest.config.cjs` throw 守卫（指引：npm run test -w apps/tianshu-server）
- [x] T1-3 `.githooks/post-merge`（packages 变更 → 重建共享包 dist，advisory）+ chmod +x
- [x] T1-4 根 `scripts/wire-git-hooks.mjs` + postinstall 尾段挂接
- [x] T1-5 验证：根裸跑 vitest/jest fail-fast；test:packages 不受影响；hook 两分支模拟

## AR-T2 迁移器收敛（实施计划：plans/2026-12-05-ar-t2-migration-runner.md）

- [x] T2-1 S1：migrations/registry.ts（v1..v7 脚本步骤，双形态 scriptBase 探测）+ runner.ts（逐步落账/失败中止/幂等重放）+ Application 接线 + 三场景真库测试（`da1d9c8e`/`4bf0abd3`/`fe93b0f4`）
- [x] T2-2 S2：steps.ts 收编十 ensure 为 v8..v17 + ensureEventStatIndexes 拆分（裁剪留 pruneExpiredEventStats 运行时维护）+ 阶梯拆除 + Constants 7→17 + 七测试文件重指向 + 7→17 升级路径测试 + migration-replay 契约收窄（目录连续性）+ registry↔Constants 联动断言迁入 + e2e-uitest-smoke 换 runner
- [x] T2-3 S3：schema-mismatch.ts 阻断决策（四形态测试）+ Application 打包态分支接线（Ruling 2）
- [x] T2-4 收官核对：桌面全量 590/595 文件绿（残 4 = 本会话 node26 环境敏感 flaky 集：e2e-crypto 低阶点/file-tools 子进程/binary-resolver channel 探测/run-session-view 弹框时序——源码零改动、CI node22 全绿仲裁）+ check:drift 全绿（57 对 告警 0/永久 13/到期 0）+ typecheck 绿 + 台账 P0-4/P1-4 双划线

## AR-T3 drift 消亡令

- [x] T3-1 check-drift.mjs：defaultRetireBy / pair.retireBy / fork:permanent / [EXPIRED] exit 1 / TIANSHU_DRIFT_MANIFEST env
- [x] T3-2 manifest 过账：defaultRetireBy=2027-06-30 + 13 对 permanent（design §3 清单）
- [x] T3-3 ci.yml ci job（ubuntu）补 check:drift 步骤
- [x] T3-4 验证：fixture 三形态（到期/永久/继承）+ 真实 manifest 巡检绿

## AR-T4 team key 降级可见化

- [x] T4-1 server `peekTeamKeyStatus()` 无副作用探测 + 单测（五形态 + 异常 null + 零副作用断言）
- [x] T4-2 挂接 /info + /event SSE 首帧（await 前置于订阅——首帧语义严格更优）+ info/event-stream spec 扩展
- [x] T4-3 desktop 主机页警示条（zh/en i18n + source tooltip）+ 条件渲染测试
- [x] T4-4 验证：server 三 spec 绿 + relay-admin 五套 42 例绿（本地生成客户端后）+ session-resume 单跑绿（全量并发争抢假红实证）；desktop typecheck 绿 + console 域 192 例绿 + banner 测试绿 + 全量 587/592 文件绿（残 4 文件 6-7 例为本机环境敏感 flaky——binary-resolver 探测本机 channel 浏览器/grep 子进程输出吞没/Radix 弹框时序，两轮集合漂移且与 AR 改动面零交集，主树终端复跑 + CI 仲裁）

## AR-T5 chat.service 拆分（独立批执行；刀口序按结构实勘修正，见实施记录）

- [x] T5-1 首刀：assembleContext → chat-context-assembly.ts（deps 显式注入，`66603dcf`）
- [x] T5-2 第二刀：标题/润色/handover → chat-aux-completions.ts（`f30567a5`）
- [x] T5-3 第三刀：审批恢复面 → chat-approval-resume.ts（回调倒置，`acdf27b9`）
- [x] T5-4 第四刀（收官）：streamAndPersist → chat-stream-orchestrator.ts（`460a935d`）——3035→2230 行（四刀 -805）；原 <800 目标未达：残余为 IPC 注册面/会话 CRUD/collectToolDefinitions/send·sendRound·resumeTurn 入口编排等装配与门面职责，后续 session-ipc 刀另批（台账 P1-5 续期登记）

## AR-T6 Windows 冒烟

- [x] T6-1 ci.yml windows 矩阵补 `npm run test:packages`（CI 首跑观察——本机 macOS 无法预验证 Windows，推送后首个 CI run 需目视确认）

## AR-T7 复杂度预算台账

- [x] T7-1 `docs/architecture/complexity-budget.md`（P0/P1 台账 + 冻结规则 Ruling 5）
- [x] T7-2 CLAUDE.md 新人入口加一行链接

## 实施记录

- **P0 台账核实批（2026-12-05 续篇六，T5 收官后）**：drift 终验绿（57 对 告警 0/永久 13/到期 0）后逐项核实 P0 余项，发现初始台账（T7）三条假账——均为「登记时未对照现状」（与 T1 假红同理）：P0-2 TOFU UI 实为审查当日已清偿（`4e644049` 2026-11-05）；P0-3 openSecret 实为批1A 已收口（chat 域四读取点全走 openProviderSecrets）；P0-1 主体已由 relay 多租户批清偿（kick 即时拆存量 + CRL 45s 补偿面；登记于批前）。三项划线；P0-1 残余（CRL 刷新成功后不拆存量——kick 丢失双故障窗口）降级 P2-1 登记。**P0 清零达成（Ruling 5 冻结条件闭环）**；P0-1 残余拆存量涉 spec §5.3「一次性裁决」设计立场变更，留显式裁定批，不顺手夹带。
- T5 第四刀（2026-12-05 续篇五收官，`460a935d`）：streamAndPersist（~322 行，四刀中最深耦合——13+2 项 this 依赖）迁 chat-stream-orchestrator.ts（442 行）；chat.service 2521→2230（四刀累计 3035→2230，-805）。**类型收口实录**：deps.agentRunner 用 protocol 宽接口 AgentRunner 丢 ChatStreamOptions 泛型上下文（loadImage/loadSkill 参数 implicit any、result.blocks 退化为 unknown[]）——改 `ReturnType<typeof createLangChainAgentRunner>` 具体返回型恢复；loadFallbackPlan.calibrationModel 用 TokenModelRef 结构类型（{providerType, modelName}）。**<800 目标未达的构成**：残余 2230 行 = IPC 注册面（send/stop/status/usage/polish/approve 等 ~25 通道）+ 会话 CRUD/列表 + collectToolDefinitions（~130 行工具集收口）+ send/sendRound/resumeTurn 入口编排 + 薄委托群——均属「装配与领域门面」职责，进一步拆分即原 spec 的 chat-session-ipc 刀，另批执行。验证：typecheck/eslint 绿 + 流式面七套件 161/161（cache-control 校准链/checkpoint 续跑/approval/secret-decrypt）+ 桌面全量 6317/6324（失败清单与二/三刀逐条一致，全落已知环境敏感集，chat 域零失败——四刀全量基线逐刀一致）。
- T5 第三刀（2026-12-05 续篇四，`acdf27b9`）：审批恢复面（restorePendingApprovals/resumeRestoredApproval/respondApprovalRemember + restoredApprovalItemOf/lastUserMessageId）迁 chat-approval-resume.ts（232 行）；chat.service 2603→2521。**回调倒置**：续跑依赖服务核心流方法（send/resumeTurn/findResumableTurn/emit）经 ResumeDeps 注入下行，模块不反向依赖服务（构造器 onRestoredDecision → 服务薄委托 → 模块，箭头单向）；meta 内联类型收编协调器 ApprovalPendingMeta；静态方法 restoredApprovalItemOf 拆除改模块函数（三消费点）。验证：typecheck/eslint 绿 + 审批面五套件 250/250（chat-resume 决议链/approval 协调器/face 通道）+ 桌面全量 6317/6324（失败清单与第二刀逐条一致，全落已知环境敏感集，chat 域零失败）。
- T5 第二刀（2026-12-05 续篇三，`f30567a5`）：辅助补全面（titleModelText/generateTitleIfFirstExchange/polishText/handoverSummary + STYLE_PROMPTS）迁 chat-aux-completions.ts（249 行）；chat.service 2717→2603。**测试覆写契约保真是本刀要点**：titleModelText 是测试实例覆写点（`svc.titleModelText = fn` 后直调私有 generateTitleIfFirstExchange）——服务保留公开方法委托默认实现，generateChatTitle 经 `deps.titleModel → this.titleModelText` 调用期分发，覆写后生效（runGuard 群实证）。polish 公开包装（server-face 桥）与 handoverModelText 构造注入点原位不动。验证：typecheck/eslint 绿 + 相关五套件 255/255 + 桌面全量 6317/6324（残 7 全落已知环境敏感四文件集，与首刀全量同总数同池漂移，chat 域零失败）。
- T5 首刀（2026-12-05 续篇二，`66603dcf`）：assembleContext（~270 行）整体迁 chat-context-assembly.ts——ChatAssemblyDeps 十二成员显式注入面（getSession/getEffectiveModelId/getRunFollowupContext?/resolveAgentOptions/resolveWorkflowCreatorEnabled/collectEnabledSkills/collectSkills/getProjectPromptContext/runtimeFilter?/effectiveContextWindow/memberChatModel/respondApproval），薄委托保留四调用点签名；三纯函数（buildModeSystem/isolateProjectTools）+ 两常量随迁；chat.service 2960→2717 行（累计 3035→2717）。**可选链语义保真实录**：首版包装无条件调用 getRunFollowupContext，被 chat-checkpoint/chat-cache-control 等套件当场抓出（测试窄 stub sessions 不带该成员——原 `?.` 可选调用容忍缺席），改条件透传（方法在场才给箭头）。验证：typecheck 绿 + chat 域七套件 163/163 绿 + 桌面全量 6317/6324（残 7 全落已知 node26 环境敏感四文件集：binary-resolver×2/file-tools×3 具名 + e2e-crypto/run-session-view 并发偶发 2，定向复跑四文件 46/51 收口确认，与本刀零交集）+ 两文件 eslint 清零。
- T2（2026-12-05 续篇，计划 plans/2026-12-05-ar-t2-migration-runner.md）：S1 注册表（v1..v7 脚本步骤，双形态 scriptBase 探测——打包态 `dist-electron/script` / 源码态 `infrastructure/script`，计划勘误：原「Application 同款 __dirname 锚」对源码态不成立）+ runner（逐步落账/失败中止/幂等重放；spec §2 事务语义勘误同步补记）+ Application 接线（VersionRepository.update 死代码移除）；S2 十 ensure 收编 v8..v17（事件裁剪拆 `pruneExpiredEventStats` 运行时维护；v16 cleanup 在 runner 测试以同 id stub 替身——其语义由专属测试分守）+ Constants 17 + 阶梯拆除（迁移失败从「记日志继续」改为中止启动——Ruling 2 方向对 v8..v16 同样生效，属设计内变更）+ 十个测试文件重指向/契约迁移（registry↔Constants 联动自 migration-replay 迁入；7→17 升级路径真库实证含 oauthToken 落列抽查）；S3 schema-mismatch 阻断决策四形态测试 + Application 打包态 dialog 接线。全量 590/595（残 4=本机 node26 环境 flaky，CI node22 仲裁）。
- T5 待续注（本续篇结构实勘）：审批恢复面残余多为薄委托（前两刀已迁肉）——真正肥肉是流式核心（send/sendRound/streamAndPersist/assembleContext ≈1500 行）；下批刀口按实况重排：assembleContext（~275 行，纯度高）→ 标题/润色/handover（~250 行）→ 审批恢复面（~250 行，需回调倒置）→ streamAndPersist（~330 行，最难）。spec §5 原刀口名按此修正。

- T1（2026-12-05）：四件落地。验证：根裸跑 vitest/jest 均 Startup/config Error 带指引文案；`test:packages` 39 文件 477 用例全绿（显式 config 旁路）；wire-git-hooks 登记 core.hooksPath=.githooks；post-merge 无差异分支静默、有 packages 变更分支实际重建 protocol→core dist（worktree 内产物落盘确认）。根 eslint 新文件零问题。附：.githooks 被用户级 gitignore `.*` 规则命中，仓级 .gitignore 反白名单压回。
- T3+T6（2026-12-05）：策略层+manifest 过账+CI 两步。附带修复：归一化器只认单行 export-from 再导出——mobile-blocks 对 2026-12-02 收敛批的 prettier 多行折行（`@tianshu/core/dist/blocks` 深路径）漏剥致假 ALERT（main 现状 check:drift 本就红）；补多行试探缓冲（闭合带 from 整段丢弃、闭合无 from 本地导出回放不误吞）。fixture 五形态（到期/永久/无据永久/继承/坏日期）全对；真实巡检 57 对 告警 0/错误 0/永久 13/到期 0；三 WARN（chat-blocks 66→51、mobile-blocks 2→0、personalization-config-parse 45→35）人工复核为收敛批+归一化修复所致，--rebase 过账。
- T4（2026-12-05）：server 三点（vault-key peek 五形态 / /info / /event 首帧——await 前置于订阅修掉既有「事件抢跑首帧」理论竞态）+ desktop 五点（wire 契约小模块/连接注册表捕获与透传/relay 合成帧/api 类型/警示条组件）+ i18n 双语 + 三份测试。协议包 ServerEvent 类型滞后一个字段→台账 P1-7（消费侧形状复核补偿，direct 帧解析同款先例）。**终态验证：server 全量 149 suite / 1555 例全绿（退出码 0 日志实证）；desktop 全量 587/592 文件绿。**
  - **环境取证（主树行动项）**：worktree 跑 server jest 暴露**主树两处陈旧**——① 主树 `packages/tianshu-core/dist` 落后源码（缺 run-session-context 整模块，即 AR-T1 post-merge 钩子所防陷阱的现存实例）；② 主树 server `@prisma/client` 生成物落后 schema（automationRun.workspaceId 列缺失——CI 每次 prisma:generate 故绿，本地陈旧）。worktree 侧以「server node_modules 真目录 + @tianshu 指回 worktree 包 + 本地 prisma generate（须用 server 本地 prisma 6 CLI——根 npx 给 desktop 的 prisma 7，对 v6 schema 报 P1012）+ relay-admin 客户端本地生成」隔离解决；**主树需 `npm --prefix packages/tianshu-core run build` + `npm run prisma:generate -w apps/tianshu-server` 刷新**（由用户在主树执行）。
  - **worktree 桌面全量双 React 身份坑**：根 node_modules 整体软链主树时组件/react-dom 两路径身份 → useState null 大面积红（~176 文件；scoped 目录跑同批 jsdom 测试却绿，勿被误导）——desktop node_modules 改真目录 + react/react-dom/@testing-library 叶级软链钉主树 realpath 归一后全绿。另 prisma generate 会自动抬 server package.json 的 @prisma/client 声明区间（^6.9→^6.19.3）——越界改动已回退，不随本批夹带。
  - 假绿教训实录：`cmd | tail` 管道使后台任务退出码恒 0（曾误报「server 全量绿」）；两套全量并发跑产生争抢假红（session-resume 单跑即绿）——全量验证一律 `> log 2>&1` 直写 + 显式回显退出码 + 串行跑。
