# uitest 第三批：多标签捕获 + 团队区结构化编辑 + 同型小修 设计（short design）

- 日期：2026-12-06
- 性质：挂账清偿 + 预留项落地批——主线两项来自第二批 spec 非目标预留（多标签捕获/团队区换装），小修组来自前四批 ledger 挂账
- 前置：第二批录制回路已合并（659bfc0e 系）；P2 清账批已合并（6dc203f7 系）

## 逐项修法（现场已核实）

### 1. 多标签页捕获（recorder context 级装配）

现状：`exposeBinding`/`addInitScript` 挂单 page（recorder-host.ts:199-202）——`target=_blank`/`window.open` 新标签不注入脚本，事件静默丢失；`page.on("close")`（:197）关首标签即整体 stop（多标签语义下误停）。
修法：
- **装配挪 context**：`context.exposeBinding`/`context.addInitScript`（Playwright API 同名，作用于 context 全部 page 含未来新开——装配硬契约「binding 先于 initScript」不变）；注入脚本零改动（每标签各自求值，录制指示条/拾取高亮天然每标签一份）
- **事件带 page 维度（host 侧 enrich，脚本不改）**：exposeBinding 回调 `source` 参数取 page → host 维护 `WeakMap<page, number>` 会话内 page 序号（首 page=0，context 新 page 递增）；RecorderEvent 入 fold 前补 `page` 键
- **fold 规则 per-page 分桶**：input 合并改「同 page 同 chain 连续」、navigate 去抖改「同 page 同 URL/间隔」——纯函数签名与规则相应扩展；步骤产出顺序仍为事件时间序（分桶只影响合并/去抖判定）
- **关窗语义重裁**：`page.on("close")` 不再触发 stop；改 `browser.on("disconnected")` + `context.on("close")` 双信号（身份守卫防主动清理双结算——session 判空同现状）——用户关全部标签（headed 下浏览器窗口随之退出）才 stop，关单个标签不停录
- **拾取目标页**：`context.pages()` 末位（最新标签）——想拾取哪个标签，最后切到/打开它再发起；pages() 空（browser 活但无标签）→ startPick throw「无活动标签页」；cancelPick 无活页静默（同现状吞错）
- **产物语义（关键取舍，显式裁定）**：goto/act 步骤**不带 page 字段**——重放核零改动（单 page 线性近似：多标签操作序列线性化重放，编辑器可见可改）；精确 page 切换语义（runner 建模 page 句柄）记账远期。捕获完整性（不再静默丢）优先于重放精确性
- `PlaywrightBrowserLike` 消费面扩 `on("disconnected")`（uitest-browser.ts 类型 + mock 测试面同步）；startUrl 的 goto 仍走首 page
测试：recorder-host（context 级装配断言/新 page 事件 enrich 序号/关首标签不停、disconnected 才 stop/拾取末位页与空页 throw）+ recorder-fold per-page 规则例（跨 page 同 chain input 不合并、跨 page 同 URL navigate 不去抖、时序交错产出顺序）

### 2. 团队区 CentralCaseEditor 换装 StepsEditor

现状：`CentralCaseEditor`（TeamLibraryPanel.tsx:356-435）= Textarea + parseStepsError 裸 JSON 编辑；软锁（lease/heartbeat/release）+ 乐观锁（expectedVersion）+ occupant 徽标外壳完好。
修法：
- **内核换 StepsEditor（表单模式）+ 保留 JSON 模式切换**：双模式对齐 CaseDetailView 语义（JSON 合法才可切回/保存；两模式共享同一 steps 草稿源）
- CaseDetailView 的双模式编排（draft steps↔jsonText 同步）抽公共 hook 双端复用（避免复制——现 useCaseDraft 若耦合本地用例面，抽轻量「steps 双模式草稿」内核）
- 外壳（软锁/乐观锁/toast/occupant）零改动；保存仍 patch `{ stepsJson }`（形状不变，server 侧零感知）
- StepsEditor 的录制相关 props（onToggleRecord/onPickAssert）团队版不传（可选 props 本就支持）
测试：换装后软锁生命周期不破/双模式切换校验/保存 patch 形状/版本冲突路径照旧

### 3. 同型小修组（六小项）

- **deleteWorkspace 批清**（session.repo.ts:470-477 循环旁）：每会话 `uitestHost().closeSession(s.id)` 吞错记 warn（P2-3 同款第三处收口点）
- **P2-4 廉价缓解**（uitest-ipc.ts:1089 attachCentral）：失败 catch → Log.warn 带 published.id + throw 文案改「发布成功但本地关联失败（centralId=X 已在团队库）——重试发布将产生重复，请以该 centralId 拉取对齐或联系管理员清理」；协议级补偿（publish clientRequestId 幂等键，涉中心库协议）记账远期
- **pickCancel UI**：拾取进行中渲染层给「取消拾取」入口（编辑器拾取提示区按钮）调 `uitest:pickCancel`——现状无任何取消通道，用户只能去浏览器里点一下页面触发 pick
- **__emitForTest 预置门**（capture-script.ts:380）：测试钩子以页面哨兵门控（测试环境预置 `window.__TIANSHU_UITEST_TEST__` 才暴露 dispatchForTest/__emitForTest；生产页面不暴露）
- **recordStep/recordStatus 载荷带 caseId**：recordStart 载荷增可选 caseId（CaseDetailView 编辑面录制时传本例 id），RecorderHost 会话记住并随广播附带；渲染层消费 recordStep 按 caseId 过滤（多详情页同开防串写）；空白拾取会话无 caseId 不过滤（现状行为）
- **undo 栈跨录制销账核实**：steps-editor 头注释称「外部 steps 引用变化且与栈顶不等时并入历史」——实现时验证（录制步骤插入走同一 onChange 通道即已闭环），补一条回归测试后销账

## 反目标（记账远期）

- P2-8 次级竞态组（删凭据/删用例 TOCTOU、vault 读版本窗、并发首跑双写基线、raceTimeout 僵尸轮询）——原裁定维持
- P2-4 协议级补偿（publish 幂等键）——中心库协议变更不成比例
- 重放核 page 切换语义（多标签精确重放）——runner 需建模 page 句柄
- granted-paths 冷导入成本——import 结构手术，风险大于收益
- 多标签拾取「焦点标签」精确跟踪——现末位 page 近似够用

## 测试与验证

- 每项聚焦测试（上列）；全量 tests/uitest + tests/ai 相关面 + typecheck + lint + i18n（新键预期仅「取消拾取」一枚，zh/en 同步）
- E2E `test:e2e:uitest` 录制链回归（多标签行为不扩 E2E 链——mock 面覆盖，真浏览器多标签 E2E 成本高收益低）
- server 侧零改动（P2-4 缓解是主进程文案+日志）
