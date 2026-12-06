# uitest 审计 P2 清账批 设计（short design）

- 日期：2026-12-06
- 性质：已裁定欠账核销批（2026-12-06 双 agent 审计的 P2 挂账）——修法来自审计记账与现场核实，无新设计决策
- 范围：P2-1/2/3/5/6/7 六项；P2-4 与 P2-8 记账延后（反目标节）

## 逐项修法（现场已核实）

### 1. P2-1 视觉基线被 heal 旁路覆写（`uitest-tools.ts makeCaptureVisual:154`）

现状：update 模式 `loadBaseline: async () => null` 恒走首跑捕获分支 + saveBaseline write-through——heal 重存**相同** stepsJson（repo 层 R29 不清基线）也会把当前 UI 截图铸成新基线，真实漂移被静默 bless。
修法：update 模式的 `loadBaseline` 改读真基线目录文件（`readFileSync` existsSync 守卫，读到返回 Buffer——runner 走**比对**语义；文件不存在返回 null 走捕获）。自洽性：stepsJson 变更 → repo clearBaselines 已清 → 读不到 → 重捕获（R29 语义保真）；stepsJson 未变 → 基线在 → 比对（漂移不再被 bless）。create 模式不变（恒 null）。
测试：uitest-tools.test 增例——update 模式 save_case 且 stepsJson 未变（repo.updateCase mock 不清基线）→ 视觉步走比对（loadBaseline 被调且命中文件 → diff detail 而非「已捕获基线」）。

### 2. P2-2 upsertCentralCache 并发竞态双行（`uitest.repo.ts:613-637`）

现状：findFirst-then-create 无唯一约束无 P2002 防线——同 centralId 并发拉取双行，一行永久陈旧列表重复（对照：upsertCredentialFromTeam 有完整防线 + `@@unique`）。
修法：① prisma schema testCase 增 `@@index([userId, centralId])` 改 `@@unique([userId, centralId])`（SQLite 唯一索引 NULL 多行合法——私有行 centralId=null 不受影响）；② 新迁移 v18 step（`CREATE UNIQUE INDEX IF NOT EXISTS`，照 registry 形态 + db-sql-consistency.test 同步）；③ upsertCentralCache create 分支 P2002 → 重查 findFirst → 命中转就地刷新（照 upsertCredentialFromTeam 同构）。
测试：repo 增并发双 create 例（第二个 create mock 抛 P2002 → 断言重查刷新不双行）。

### 3. P2-3 聊天会话删除不回收 uitest context（`session.repo.ts:201-203`）

现状：`host.closeSession` 全仓唯一调用点是 uitest_close 工具——删会话后 BrowserContext/Map 项滞留至应用退出（每条数十 MB）。
修法：session 删除编排处（chat 域 session.repo 的删除方法，审批挂起清理旁）调 `uitestHost().closeSession(sessionId)`（吞错——回收是 best-effort，删除主流程不被浏览器回收失败阻断）。import 方向 chat → ai/uitest 为跨子域引用（domains/ai 内已有先例可循；若现场出现循环依赖，改 Application 层订阅 session 删除事件——实现时二选一，倾向 repo 直调）。
测试：session 删除 → closeSession 被调（mock host）。

### 4. P2-5 跨域缓存失效缺口（`query-invalidate-events.ts:27-48`）

现状：注册表不含 uitest——automation 批/AI 重放完成后 30s staleTime 内列表徽标陈旧；主进程已广播 `uitest:runFinished` 但 app 级无人消费。
修法：注册表增挂既有事件（零新广播面）：`on("uitest:runFinished", (p) => { void client.invalidateQueries({ queryKey: ["uitest"] }); })`——前缀失效覆盖列表/lastRun/runs 子 key（payload 不区分 caseId，全前缀标脏成本可忽略）。
测试：main.tsx 装配级或注册函数单测（挂 on 后派发事件断言 invalidate 被调）。

### 5. P2-6 server 执行器中断收口 stepTotal 口径（`uitest-executor.service.ts:407-425`）

现状：中断路径 `finishRun({ stepTotal: 0 })` 与已落库 N 行步骤矛盾（桌面同路径用 steps.length）。
修法：一行——`stepTotal: 0` 改 `stepTotal: steps.length`（steps 在作用域内；persistOutcomes 中途失败时已落行数 ≤ steps.length，口径与桌面一致）。
测试：executor spec 断言中断收口 stepTotal 非零。

### 6. P2-7 前端杂项组（四小项）

- **团队连接选择器滞留**（TeamLibraryPanel.tsx:759-763）：`selectedConnId` 在成员 AK 被移除后不再自动切换（仅 null 时自动选中）→ 连接列表变化 effect 加「当前选中不在列表 → 自动切第一条」。
- **团队编辑器与版本历史竞争**（:712-731）：回滚刷新 detail 但编辑器草稿保留，随后保存以新 expectedVersion 提交旧草稿可覆盖回滚 → 回滚成功时若编辑态激活则丢弃草稿（setEditing(false) 等价复位）+ toast 提示。
- **UitestTriggerType 缺 "schedule"**（uitest.api.ts:23）：联合补 `"schedule"`（类型一行；display.ts 的 triggerTypeKey 已按 upperFirst 泛化，locale 键已在）。
- **空列表态无刷新按钮**（CaseListView.tsx:611-633）：cases.length===0 提前 return 分支改为仍渲染工具栏（含刷新）——最小改：空态区块内加「刷新」按钮调 refetch。

## 反目标（记账延后）

- P2-4 casePublishToTeam 三段补偿（vault 上传/publish/attachCentral 无补偿）——低频网络抖动窗口 + 补偿事务复杂度不成比例，记账第三批与多标签等一起评估
- P2-8 次级竞态组（删凭据/删用例 TOCTOU、vault 读版本窗、并发首跑双写基线、raceTimeout 僵尸轮询）——低频窗口且后果有限，记账远期

## 测试与验证

- 每项聚焦测试（上列）；全量 tests/uitest + server jest team 面（P2-6）+ typecheck + lint + i18n（本批零新键预期）
- check:drift（schema 变更涉双份）
