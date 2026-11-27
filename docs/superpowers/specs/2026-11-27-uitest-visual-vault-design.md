# uitest 三期：视觉回归基线 + 凭据 vault（桌面端补完）设计

- 日期：2026-11-27
- 状态：brainstorm 已收敛（用户裁定：桌面端优先；视觉回归路线 A 显式断言 + vault 路线 A 表+加密引用；并行 worker 不做、导出视余量），待审定
- 参照：一期 spec `2026-11-26-uitest-design.md`（R1–R13）、二期 spec `2026-11-27-uitest-scheduled-regression-design.md`（R14–R23）续有效；安全审查 2026-11-02 三批 C3（secret-field 封装）
- 前置：二期全部落地含跟进批（11 提交在 main，8ff3208…6222c12f）

## 1. 目标与非目标

**目标**：
1. **小件前置**：`uitest:runFinished` 事件闭环 automation observe 完成失效（二期 known boundary #4）+ E2E `.native-node` fail-fast
2. **视觉回归（主角）**：用例可显式声明视觉断言步——重放截图与基线比对（pixelmatch 阈值），diff 超阈即 failed；RunDetail 三图并排（基线/实际/diff）+「设为新基线」
3. **凭据 vault（次角）**：登录态集中加密管理——vault 表（safeStorage 信封）+ 用例 `credentialId` 引用 + 管理面板；一处重录多用例生效的读侧前提就位
4. **导出（可选末任务，视余量裁）**：用例导出 Playwright `.spec.ts`

**非目标**：server 端执行（独立后续 spec）；面板内重录凭据（重录=save_case 新存+改引用+删旧）；vault 导出；跨平台基线（基线绑定本机）；视觉忽略区域（mask）；自动基线漂移吸收；批内并行 worker（继续搁置）。

**反目标**：零 LLM 铁律（R3）不破——视觉比对纯像素计算；既有功能用例（无视觉步）行为零变化；browser_use 零改动（R1 续）。

## 2. 小件前置（R37/R38）

- **`uitest:runFinished {runId, caseId, status}` 事件**（R37）：手动 `replayCase`（无论 observe）与 `executeUitestTask` 每用例完成即推——完成失效需要它，与帧流的 observe 开关解耦；白名单登记照 `uitest:runStarted` 先例；CaseDetailView 订阅（caseId 匹配）失效 `["uitest","run",runId]` 单数键——二期轮 2 的中断路径 ref 失效与 automation observe 自动展开完成面统一收口到此事件
- **E2E fail-fast**（R38）：`redirectNativeSqliteResolution` 在 `.native-node` 副本缺失时由静默跳过改为可读报错（指向 `npm run setup:native-node`）

## 3. 视觉回归

### 3.1 步模型（core，R24/R31）

- `UitestStep` expect 臂 matcher 联合扩 `"screenshot"`：`{ kind: "expect", matcher: "screenshot", args: { maxDiffRatio?: number }, timeoutMs? }`——**maxDiffRatio 为整体 diff 率上限**（0–1，缺省 0.02 即容忍 2% 像素不一致；pixelmatch 自身 per-pixel threshold 固定 0.1 内置，不外露）；locators 不适用（全视口比对）
- 比对在 runner（`@tianshu/core` 单份——server 三期可直接复用）：driver 取视口 png buffer → pngjs 解码 RGBA → 与基线 pixelmatch → diff 像素数/总像素数为 diff 率；**diff 率 > maxDiffRatio 即 failed**
- **视觉失败复用 failed 枚举**（R31）：stepResult.detail 记 `视觉基线不一致：diff 2.3% > 阈 2%`；批通知/聚合零改动
- pixelmatch + pngjs 入 core `dependencies`（纯 JS 零原生，锁 lock）

### 3.2 基线存储与确定性（R25/R26/R28/R29）

- **基线路径**：`uitest/baselines/<caseId>/step-<n>.png`（R25）——存在即有基线；元数据不落库（mtime 即捕获时间），与既有截图落盘先例同构
- **首跑捕获**（R26）：无基线时该步捕获当前截图为基线 + step **passed** + detail 注「已捕获基线」——无人值守首跑的基线来源可见；不做「捕获需人工确认」（否则定时回归首跑全红）
- **确定性**（R28）：`openSession`/`openEphemeral` 的 context 显式钉 `viewport: 1280x720`（现为 Playwright 默认值——显式化防版本漂移）；尺寸与基线不一致直接 failed（detail 注「基线尺寸过期」）——页面布局真变了的最强信号；基线绑定本机（跨机迁移不保证，迁移即重捕获）
- **基线更新**（R29）：①RunDetail 视觉步「设为新基线」按钮（run terminal 且该步有 actual 截图才可点）——复制该截图覆盖基线（**actual 必须是比对用的视口截图，非失败步 fullPage 存证图**，否则与 R28 尺寸检查自锁）；②stepsJson 变更即清空该用例基线目录（步骤结构变则 stepIndex 对位失义；heal 重录天然触发重捕获）——**写路径两条都挂**：save_case 保存与 `uitest:caseUpdate` 步骤编辑器（repo 侧先读旧 stepsJson 比对再清）

### 3.3 diff 产物与 UI（R27）

- diff 图（pixelmatch diffImage，红色高亮）落 `uitest/runs/<runId>/step-<n>-diff.png`；**testStepResult 新列 `diffImageRelPath String?`**（v4 ALTER ADD）
- RunDetail：视觉步展开三图并排（基线/实际/diff）+ diff 率徽标 + 「设为新基线」；既有 screenshotRead IPC 面扩 diff 路径（同 runId 前缀绑定校验照 C1 先例）
- AI 自愈视角：视觉失败 detail 文案进 heal 判定链（最近 run failed 语义自动覆盖，零改动）

## 4. 凭据 vault

### 4.1 数据模型（v4，R32/R33）

- 新表 `credentialRecord`：`id` / `userId` / `name`（用户命名）/ `kind`（缺省 "storageState"）/ `sealedBlob String`（**经既有 `sealSecret` enc:v1 信封**——master-key/safeStorage 设施复用，懒迁移与明文兜底语义同源）/ `createdAt` / `updatedAt` / `lastUsedAt?`
- `testCase` 新列 `credentialId Int?`；**读侧 credentialId 优先、回落 `storageStateRelPath`**（存量用例零迁移可用）；写侧新存一律 vault，relPath 只读不写（单轨收敛）
- schema 共 38 张；`script/v4/upgrade-table.sql` = 建表 + 两 ALTER（幂等）；`DATABASE_VERSION: 4`；v1 快照注释同步枚举（triggerType 先例）

### 4.2 录制流与重放读侧（R34/R40/R41）

> **一期欠账显式补建（R40）**：一期 spec §6 承诺的「重放加载 storageStateRelPath」从未实现——`replayCase` 与 save_case 同步验证走 `openEphemeral()`，其不收任何登录态参数，全仓无重放读侧。本期补建整条链，vault 的价值全赖于此。

- **重放读侧**（R40）：`openEphemeral` 增可选 `storageStatePath`（与 `openSession` 同款喂 playwright context）；`replayCase` 与 save_case 验证重放按 `credentialId ?? storageStateRelPath` 解析登录态（vault 经 openSecret 解封→临时文件；relPath 直读 `uitest/storage-states/` 相对数据根）；automation 定时批经 replayCase 自动继承
- **写侧捕获源**（R41）：save_case 密封内容=保存时**活会话** `context.storageState()` 导出（会话内 act 登录只有此路可捕获；今天仓库无任何 storageState 导出器）；`uitest_save_case` 扩参 `credentialName?`
- **写侧语义**（R41）：首次保存新铸凭据；**更新模式（用例已有 credentialId）就地刷新被引凭据的 sealedBlob**——共享该凭据的多用例下次重放即生效（「一处重录多用例生效」招牌成立）；会话登录态为空（cookies+origins 全空）跳过铸凭据不设引用（防空记录灌水）

### 4.3 面板（R35/R36）

- 用例库页新增「凭据」tab：列表（名/kind/更新时间/lastUsedAt/引用用例数）/重命名/删除（**有引用拦截**，提示引用用例名）；不回显内容（只显字节数）
- safeStorage 不可用兜底（R36）：sealSecret 现行语义（明文存+业务不阻断）沿用，面板「未加密」徽标标注

## 5. 导出（可选末任务，R39）

- stepsJson → Playwright `.spec.ts` 纯模板生成（零依赖字符串拼接；goto/act/expect/wait 逐 kind 映射 getByRole/getByText 等语义近似）；CaseDetail「导出 spec」复制/存文件
- 模板头注释注明：逃生舱定位，不承诺与天枢执行核行为逐字等价；**不导出凭据**（storageState/vault 均不出），模板留注释位

## 6. 安全

- vault 密文不回显、不导出；导出 spec 不含任何凭据材料
- 基线/diff 图属本机数据根（userId 隔离随库）；diff 路径读取经 screenshotRead 同款 runId 绑定校验
- 视觉比对纯本地像素计算，零网络零 LLM

## 7. 测试策略

- core：视觉比对单测（合成 png：同图 passed/异图 failed+diff 率/尺寸不一致 failed/无基线捕获）；schema matcher 扩展解析
- repo/迁移：v4 建表+两列、漂移回归测试扩、credentialRecord CRUD、credentialId??relPath 回落
- ipc/前端：vault 面板测、save_case vault 落库、RunDetail 三图与设新基线、runFinished 事件与失效
- E2E：视觉路径——首跑捕获基线 → 改被测页 → 重放 failed + diff 产物断言 → 设新基线 → 重放绿；vault 路径——录制存 vault → 用例引用重放登录态生效
- 验证基线照 [[desktop-vitest-windows-baseline]]（相关测试单跑为准）

## 8. Approaches（已裁）

| 件 | 方案 | 裁定 | 理由 |
|---|---|---|---|
| 视觉回归 | A. expect matcher "screenshot" 显式断言 | **选定** | 与 Playwright toHaveScreenshot 同构，精确免误报；save_case/AI 生成可插 |
| | B. 全步骤自动比对 | 否 | 动态内容误报泛滥、基线管理爆炸 |
| | C. 独立视觉用例类型 | 否 | 两套用例模型，DRY 差 |
| vault | A. 表 + sealSecret 信封 + credentialId 引用 | **选定** | 真加密真集中；安全域设施现成复用 |
| | B. 集中目录明文 | 否 | 不加密不集中，半成品 |
| | C. OS 凭据管理器逐条 | 否 | storageState JSON 超条目大小限制 |

## Rulings（续 R1–R23）

- R24 视觉断言=expect matcher `"screenshot"`（显式声明）；args `maxDiffRatio?`（整体 diff 率上限 0–1，缺省 0.02；pixelmatch per-pixel threshold 0.1 内置不外露）；不做全步骤自动比对与忽略区域
- R25 基线存文件 `uitest/baselines/<caseId>/step-<n>.png`，存在即基线，元数据不落库
- R26 首跑无基线：捕获即基线 + 步 passed + detail 注「已捕获基线」（无人值守首跑可见性，不做人工确认门）
- R27 diff 图落 `uitest/runs/<runId>/step-<n>-diff.png`；testStepResult 新列 `diffImageRelPath`（v4）
- R28 截图确定性：context 显式 viewport 1280x720；尺寸不一致直接 failed；基线绑定本机，跨机迁移即重捕获
- R29 基线更新=RunDetail「设为新基线」（terminal+有 actual 视口图）+ stepsJson 变更即清基线目录（save_case 与 caseUpdate 两写径都挂，repo 先读旧值比对）；无自动漂移吸收
- R30 pixelmatch + pngjs 入 core dependencies（纯 JS 零原生）；比对逻辑在 core runner（server 三期复用）
- R31 视觉失败复用 failed 枚举与既有通知/聚合/heal 链，零新状态
- R32 新表 credentialRecord，sealedBlob 经既有 sealSecret enc:v1 信封（master-key/safeStorage/明文兜底语义同源复用）
- R33 testCase +credentialId（读侧 ?? storageStateRelPath 回落；写侧单轨 vault，relPath 只读）
- R34 save_case 扩 credentialName，缺省自动命名「<用例名>-<月日>」；不落 relPath
- R35 vault 面板（用例库页 tab）：管理（列表/重命名/删除带引用拦截/lastUsedAt）；不回显内容、不面板内重录、不导出
- R36 safeStorage 不可用沿用明文兜底 + 面板「未加密」徽标
- R37 `uitest:runFinished {runId, caseId, status}`：手动与定时批每用例完成即推（与 observe 解耦）；CaseDetailView 订阅失效 run 单数键
- R38 E2E `.native-node` 缺失 fail-fast（可读报错指向 `npm run setup:native-node`）
- R39 导出 spec=纯模板逃生舱（不承诺行为逐字等价、不导出凭据）；可选任务视余量裁
- R40 重放读侧补建（一期欠账显式入范围）：openEphemeral 增 storageState 入参；replayCase/save_case 验证重放按 credentialId ?? relPath 解析登录态；automation 批自动继承
- R41 vault 写侧：捕获源=活会话 context.storageState() 导出；首次新铸、更新模式就地刷新被引凭据（共享凭据一处重录多用例生效）；空登录态跳过不铸
- R42 `uitest_expect` 工具**不支持** screenshot matcher（会话内无基线语义；会话内存证走既有 screenshot 步）；视觉步经 save_case 显式 steps 与 UI 步骤编辑器进入；save_case 工具描述补视觉断言一句
