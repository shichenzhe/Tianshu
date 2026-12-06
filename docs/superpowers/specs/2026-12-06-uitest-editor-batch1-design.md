# uitest 编辑器第一批（结构化编辑 + 元数据/凭据/乐观锁）设计

- 日期：2026-12-06
- 状态：brainstorm 收敛（依据 2026-12-06 双 agent 审计底稿 + 业界四方案对照），待审定
- 前置：一期 spec §8「编辑入口一期从简——JSON 文本框」欠账到期兑付；本批同时核销审计 P1-2/P1-3（本地保存静默覆盖 AI 自愈 + 元数据/凭据编辑无 UI 入口）与 P2-3/P2-6 部分（断言参数不可见、tags 死功能）
- 业界参照：Playwright codegen（Pick Locator/断言工具栏——第二批）、Chrome DevTools Recorder（录制后步骤级增删改排序）、Katalon manual/script 双视图、Mabl 步骤流卡片——本批取「结构化编辑」层，录制回路与拾取器留第二批 spec

## 1. 背景与目标

审计结论：uitest「人编辑用例」线只有一个 JSON 文本框——六 kind × 全参数手写 JSON、无增删改排序/撤销/复制、无选择器辅助、无草稿与冲突保护（取消即全丢、AI 自愈结果可被旧草稿静默覆盖）、改名/改 baseUrl/标签/绑凭据在 UI 上无入口（IPC 已支持元数据但前端只发 enabled/stepsJson 两 patch）、新建必须一次手写合法 JSON、只读视图看不到断言期望值。

**本批终点**：详情页编辑体验达到低代码平台结构化编辑基线——卡片式步骤编辑器（表单化六 kind）+ 元数据/凭据表单 + 脏守卫/草稿/乐观锁 + 新建放宽。**零新 npm 依赖**（拖拽用原生 HTML5 DnD 手写）。

### 本批非目标（后续批次）

- 录制回路 / Pick Locator / 断言录制工具栏（第二批，另立 spec——headed 浏览器 + addInitScript 注入 + exposeBinding 回传）
- 单步试跑 / 从第 N 步跑 / 失败步重试（第三批）
- 变量参数化 `{{var}}`（第四批）
- 团队区 CentralCaseEditor 替换为同款结构化编辑器（顺带项——StepsEditor 稳定后第二批首项接入，expectedVersion 语义不变）
- 移动端编辑（纯观察侧维持）

### 反目标

- 不改 @tianshu-core schema/runner 语义（编辑器只消费既有 zod schema；空 locators 拒收等校验照旧）
- 不动团队区既有乐观锁/租约/版本历史面
- 不引入 dnd-kit 等新依赖

## 2. 组件结构（src-react/domains/ai/uitest/）

```
components/editor/
  StepsEditor.tsx        编辑器主体：卡片列表 + 工具条（新增/撤销/重做/JSON 模式切换）
  StepEditorCard.tsx     单步卡片：序号 + kind 徽标 + 拖拽手柄 + 表单/折叠 + 复制/删除
  step-forms.tsx         六 kind 表单分派（手写映射，非运行时反射——判别联合手写 switch 更可控）
  LocatorChainEditor.tsx 定位链编辑：hint 列表（by 下拉 + 条件字段）+ 增删 hint + 「多级回退链」说明文案
  useCaseDraft.ts        草稿 hook：dirty 检测 + localStorage 持久化 + 路由 blocker
lib/editor-history.ts    undo/redo 纯函数栈（快照式，上限 50，独立可测）
```

- **卡片形态裁定（R1）**：每步一卡片（非表格）——六 kind 字段差异大（goto 仅 url；expect 是 matcher+args+not+locators），表格列对不齐；卡片天然适配判别联合。卡片头：序号/kind 图标（复用 StepTimeline 图标映射）/动作按钮（上移/下移/复制/删除）；卡身体：kind 表单，默认展开当前编辑步、其余折叠只显示摘要（复用 display.ts 摘要单源）
- **拖拽（R2）**：手写原生 HTML5 DnD（draggable 卡片头手柄 + onDragOver 计算插入位 + 落点交换），约 60 行零依赖；键盘/按钮路径保留（上移/下移按钮并存——可及性与拖拽失灵兜底）
- **新增步骤（R3）**：工具条「+ 添加步骤」→ kind 选择下拉（六 kind 带图标与一句话说明）→ 插入该 kind 的**默认模板步**（goto: `{url:"/"}`；act: `{action:"click",locators:[{by:"css",selector:""}]}`——空 selector 属暂不完整态见 §5；expect: `{matcher:"visible",locators:[],args:{}}` 等）到**当前选中步之后**（无选中步则列表尾）；新插入步自动展开聚焦
- **JSON 高级模式（R4）**：工具条切换「表单 / JSON」双视图（Katalon manual/script 惯例）——JSON 面板沿用现有 Textarea+parseSteps 实时校验；两模式共享同一编辑态（切换时互相同步，JSON 解析失败禁止切回表单模式并提示）
- **撤销/重做（R5）**：`lib/editor-history.ts` 不可变快照栈（undo 50 步上限，redo 随新编辑清空）；卡片级与模式切换级操作均入栈
- **草稿与脏守卫（R6）**：`useCaseDraft(caseId)`——编辑态与已保存态 deepEqual 为 clean；dirty 时：① React Router `useBlocker` 拦路由离开弹确认（放弃/留下）；② 变更防抖 800ms 落 `localStorage: uitest-case-draft-<caseId>`（steps + 元数据表单整体）；保存成功或显式「放弃修改」时清除；重进详情页发现草稿且比已保存新 → 顶栏提示条「恢复未保存的草稿？」（恢复/丢弃）
- **断言参数可见（R7）**：display.ts expect 摘要拼入 args 关键值——text 断言显示期望文本（截断 40 字符）、count 显示期望数、value 显示期望值、screenshot 显示 maxDiffRatio 阈值；只读时间线与卡片折叠态同时受益（摘要单源）

## 3. 详情页改造（CaseDetailView.tsx）

- 左栏信息卡从只读文本改**编辑表单**：名称（必填）、baseUrl、描述（Textarea）、标签（逗号分隔输入 → tagsJson 数组）、凭据下拉（本人 credentialRecord 列表 + 「无（匿名）」+ 现绑凭据标记；IPC 扩展见 §4）；保存按钮统管元数据 + steps（一次保存，一次乐观锁校验）
- 编辑态：`StepsEditor` 替换只读时间线；非编辑态保留只读时间线（含运行结果叠加的现有能力不变）
- 保存成功后失效 `["uitest","case",id]` 与列表 query（补审计 P2-1 的本地面：保存广播无力——前端保存点显式 invalidate 列表/详情）
- 删除入口：详情页头部加「删除」（对齐列表页行内删除语义，confirmation dialog 复用现有）——审计 P1-3 附带（详情页无删除入口）

## 4. IPC 与并发（electron/domains/ai/uitest/）

### 4.1 caseUpdate 扩展（uitest-ipc.ts）

- patch 白名单加：`credentialId?: number | null`、`tagsJson?: string`（name/description/baseUrl/stepsJson/enabled 已有）
- repo `updateCase` 同步收 `credentialId: number | null`（null=解绑；值校验：credentialRecord 属本人且未软删，否则拒——防挂悬空引用）
- **本地乐观锁（R8，核销 P1-2 覆盖面）**：caseUpdate 增可选 `expectedUpdatedAt: string`（ISO）——提供时 updateCase 先 `findFirst where {id, userId, updatedAt: new Date(expectedUpdatedAt)}` 校验，未命中 throw `uitest case stale`；渲染层 `uitest.api.ts` 定义 `CaseStaleConflictError`（照 case-library.api.ts:84 先例，消息含「已被其他窗口或 AI 更新」）并 try/catch 识别；详情页保存冲突 → toast + 提示「刷新后重试」（不自动合并）。updatedAt 比对精度：SQLite DateTime 孺 ISO 字符串等值比对，加载行与保存行同源无精度问题（AI save_case 写径走 repo.updateCase 同一 @updatedAt 维护——两写径互斥由本机制保证）
- save_case（AI 工具面）不带 expectedUpdatedAt（AI 语义=最后写入胜，heal 迭代不该被并发校验卡死）——**乐观锁只约束人工编辑写径**（裁定：人工草稿 vs AI 写冲突时，人工侧感知并选择，AI 侧不受限）

### 4.2 caseCreate 扩展

- 入参加 `description?: string`、`tagsJson?: string`；`stepsJson` 改**可选**（缺省 `"[]"`——空壳用例合法，建后进编辑器补步骤；parseSteps 空数组合法性实现时验证，若 schema 有 min(1) 则同步放开为 min(0)——MAX_STEPS=200 上限不变）

## 5. 表单完整度与校验

- 表单受控产出步骤对象，字段级校验前置：必填空值（goto.url 空、act.locators 空/首 hint 关键字段空、expect.text 无 args.text 等）→ 该卡片标红边 + 顶部「第 N 步不完整」提示，**保存禁用**（zod parseSteps 仍作最终防线，双层校验）
- 「默认模板步」允许短暂不完整（新增即刻可见可编辑），仅保存闸拦截
- JSON 模式解析失败沿用现有红字 + 保存禁用

## 6. 测试策略

- `lib/editor-history.ts`：纯函数单测（入栈/撤销/重做/上限/redo 清空）
- `StepsEditor`/`StepEditorCard`/`LocatorChainEditor` 组件测试（vitest + testing-library，照 case-detail-view.test.tsx 先例）：六 kind 表单渲染与产出、增删移/复制、模式切换互相同步、不完整步骤保存禁用——**拖拽落点计算抽纯函数单测**（dragover 坐标→插入位索引），组件层只测按钮路径（jsdom 无 dataTransfer，DnD 事件序列不可模拟）
- `useCaseDraft`：dirty 判定、localStorage 读写/清除、blocker 触发（mock router）
- display.ts：expect 摘要含 args 关键值（快照断言）
- uitest-ipc.test：caseUpdate 新字段透传、expectedUpdatedAt 冲突路径（命中/未命中）、credentialId 值校验（本人/软删/悬空拒）
- uitest-repo.test：updateCase 乐观锁条件更新、credentialId patch 落库
- i18n：zh/en uitest.json 新键逐键对齐（现有 213 键纪律）

## 7. Rulings

- R1 卡片式编辑器（判别联合字段差异决定，非表格）
- R2 原生 HTML5 DnD 手写，零新依赖；按钮路径并存
- R3 新增=插入默认模板步，允许暂不完整，保存闸拦截
- R4 表单/JSON 双模式共享编辑态（AI 产物整段粘贴路径保留）
- R5 撤销/重做=不可变快照栈，上限 50
- R6 草稿=localStorage 按用例 id + useBlocker 脏守卫；恢复需显式确认
- R7 expect 摘要显示 args 关键值（display.ts 单源）
- R8 本地乐观锁=expectedUpdatedAt 条件更新，仅人工写径携带；AI save_case 不受限（最后写入胜）
- R9 凭据绑定=详情页下拉（本人未软删凭据），IPC 值校验防悬空；create 不带凭据
- R10 新建弹窗：stepsJson 可选（空壳合法）+ description/tags 输入

## 8. Approaches（已裁）

| 方案 | 裁定 | 理由 |
|---|---|---|
| A. 继续打磨 JSON 编辑器（补 snippet/补全） | 否 | 治标；六 kind 判别联合表单化才是量变到质变 |
| B. dnd-kit 引库做拖拽 | 否（本批） | 渲染层新依赖谨慎；原生 DnD 60 行够用，体验不足再升级 |
| C. 团队区编辑器同批替换 | 否，顺带项 | 本批聚焦本地（P1 修复绑定）；StepsEditor 稳定后接第二批 |
| D. zod schema 运行时反射自动生成表单 | 否 | 判别联合反射复杂度高于手写映射；手写 switch 六臂可控可测 |
| E. 自动保存（无保存按钮） | 否（本批） | 与乐观锁/团队区显式保存语义冲突；草稿已兜底防丢，自动保存留体验批评估 |

## 9. 待裁定（实现前需用户确认）

- 无阻塞项。R8 的「AI 写径不受乐观锁约束」与 R2 的「原生 DnD」如有异议请在审阅时提出。
