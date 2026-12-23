# 编排编辑器 AI 编排面板 —— 设计文档

日期：2026-11-17
状态：已定稿（两轮 builder 复审意见已并入），待用户批准
范围：`apps/tianshu-desktop`（渲染进程为主，`ChatPane` 一处共享组件加可选 prop）

## 意图与为什么

流程编排编辑器（`/module/ai/graphs/:id`）目前纯手工搭节点。用户希望在编辑器内直接对 AI 描述需求（如「每天抓取天气并发邮件」），AI 生成/修改整张图，用户确认后落到画布。参考先例是文件窗文档页右侧的 AI 对话框（`FileChatPanel` 内嵌通用 `ChatPane` + 首条上下文注入）。

## 目标

- 图编辑器右栏新增「AI 编排」标签页，内嵌复用 `ChatPane`（消息流 + 输入框 + 流式 + 模型/权限胶囊）。
- AI 直接改图：新建输出全量图 JSON、局部修改输出结构化变更单；**校验链通过后自动落画布**（对齐 n8n AI Builder / Cursor 的画布介质主流模式），卡片转为「已执行回执」（列改动 + 撤销入口）。
- 每个已保存图（graphId）绑定一个持久会话，重开编辑器对话历史仍在。

## 非目标

- 不做真 agentic 工具循环改图——业界（Coze/Dify）的 agentic 为多步推理带观察场景设计；单趟变更单 + 消息级回执已覆盖编辑辅助的核心收益（可见、可监督），架构打通留作远期。
- 不做跨主机（server-face 遥控编辑器）——编排编辑器本身即桌面本地能力（n8n Cloud/Coze 式远程编辑不在本期）；server 侧未来有图编辑 UI 时本设计平移。
- 不做文件窗式「面板级图片 drop 区」——ChatPane 自带 ChatInput 附件体系（粘贴/拖入图片走多模态）随复用自然可用，不另造面板层 drop。

## 反目标

- AI 输出**未经完整校验链**直接写画布（校验不过绝不自动应用，问题必须可见）。
- ~~新建（未保存）图可用 AI 面板（无 graphId 无法绑定会话，避免落地后绑定丢失）。~~
  **2026-11-18 修订（用户裁定）**：新建图**可用** AI 编排——会话照常创建但**不绑定**（用户明确「可以不存历史会话」）；保存成功后视图层把期间会话补绑到新图，历史随图走。


## 约束

- 复用 `ChatPane`（`src-react/domains/ai/chat/components/ChatPane.tsx`），不 fork。
- 图校验用现成 zod schema：`packages/tianshu-core/src/graph-schema.ts`（渲染层经 `domains/ai/orchestration/api/graph.schema.ts` re-export）。
- 画布状态在渲染进程 React state（`GraphEditorView` 的 `graph` + `commitGraph`，自带撤销/重做），AI 面板必须以 props 回调形式经 `GraphEditorView` 落图。
- 全部用户可见文案走 i18n（zh-CN/en-US，命名空间沿用 `chat`，key 挂 `orchestration.editor.ai*`）。
- 图↔AI 会话绑定走 schema：`graphDefinition` 加可空列 `aiSessionId`（1:1，资源侧拥有，业界文档型产品同款——Notion 页面线程/GitHub PR↔review）。DB 现处 v1（发布前全量建表脚本），按仓库规则直接改 v1 快照（开发态指纹守卫自动 drop 重放重建，发布后则需 script/vN）。

## 方案（已选定）

业界对标（2026）：n8n AI Builder / Zapier Copilot 走「对话 → 全量图 → 应用」（n8n 的 workflow JSON 是唯一共享模型且自动保存，无草稿态）；Coze/Dify 走「agentic 工具循环逐步改图」（chain-of-thought 可见、需人工监督，规划模式 ~15% 失败）；Copilot/v0 确立「AI 改动渲染为可审阅 diff/变更清单后确认应用」的审阅模式。

| 方案 | 取舍 | 结论 |
|---|---|---|
| A. 全量图 JSON 往返 | 复用现成 schema/序列化，实现最短；每次全量注入/回传 token 粗暴、应用是黑盒 | 仅保留为「新建/大改」输出形态 |
| B. 纯增量 patch | 省 token；无审阅环节、新建场景不适用 | 否 |
| C. chat 工具调用改图（真 agentic） | 主进程 tool loop 够不到渲染进程草稿，需新 IPC 链路或草稿上搬主进程；多轮往返延迟高 | 否（架构成本不划算，留作远期） |
| **D. 全量建图 + 变更单改图（混合）** | 新建输出全量 JSON（n8n 模式），修改输出结构化变更单并渲染为可审阅变更清单（Copilot/v0 模式）；单趟 LLM 调用、全渲染层、不动聊天引擎 | **选定** |

会话归属：绑定 graphId 的持久会话（用户已选）。面板布局：右栏「节点属性 / AI 编排」标签页（用户已选）。

## 变更单契约（方案 D 核心新增）

### 操作 schema（`graph-ai-context.ts` 内 zod）

```ts
graphChangeSetSchema = {
  ops: Array<
    | { op: "addNode"; node: GraphNode }              // position 可缺省（自动布局）
    | { op: "updateNode"; id: string; patch: object } // 宽松补丁，同 NodePropertiesPanel patchNode 语义
    | { op: "removeNode"; id: string }                // 牵连边由应用器级联删除
    | { op: "renameNode"; from: string; to: string }  // 应用器同步边引用（编辑器已有 renameNode 纯函数可复用）
    | { op: "addEdge"; edge: GraphEdge }
    | { op: "removeEdge"; from: string; to: string; conditionValue?: string }
  >
}
```

### AI 回复两种形态（`extractGraphEdit` 统一解析）

- **全量形态**：```json 代码块内容过 `graphJsonSchema` → 整体替换（保留存活节点坐标，见 5b）。
- **变更单形态**：```json 代码块内容过 `graphChangeSetSchema` → 渲染变更清单卡片。
- 解析优先级：先尝试变更单，再尝试全量图；都不过返回 null。

### 变更清单卡片（GraphAiPanel 内，AI 回复下方）

- **消息级归属（复审裁定）**：每条解析成功的 assistant 消息各自绑定自己的提取结果，卡片渲染在该消息下方；状态按消息 id 标记（待校验 → 已应用 / 校验失败）。不存在全局「最新一条」状态。
- 渲染实现：消息列表渲染需要消息级插槽——`ChatPane` 再加一个可选 prop `renderMessageExtra?: (message: MessageRecord) => ReactNode`（ChatMessages 透传到对应消息项下方；默认不传零变化）。卡片从消息文本 `extractGraphEdit` 提取（useMemo），数据源就是该消息本身 + 当前 `graph`。
- **自动应用 + 回执模式（已改定，业界对标后修订；用户已选）**：AI 回复解析成功 → 立即跑校验链 → **通过则自动落画布**（`onApplyGraphOps` / `onApplyFullGraph`（GraphEditorView 提供）→ 坐标合并（5b）→ `commitGraph` 进撤销栈），卡片转为**已执行回执**：列出改动条目 + 撤销按钮（undo 一步）+ toast 成功；**不通过则不落图**，卡片红色列出候选问题 + 提示「可追问 AI 修正」，无应用按钮（无可应用之物）。
- 卡片内容：把 ops 渲染为人类可读条目列表（i18n）：「新增节点 `send-email`（email）」「修改 `fetch-weather` 的 url」「连接 `a → b`」「删除节点 `old-node`（级联删除 N 条边）」；条目图标按操作类型区分（Plus/Pencil/Trash/Link/Unlink）。全量形态卡片显示「整体替换（N 节点 / M 边）」。
- **候选问题渲染在卡片内（复审裁定）**：校验链失败的候选图从未进 `graph` state，编辑器现有校验清单（committed state 派生）物理上显示不了它——候选的 `normalizeGraph`/`validateGraph` 问题列表渲染在卡片内部（红色条目）。不用 toast 报数、不自动展开编辑器清单（toast 保留为次要提示）。
- 面板头部不设全局「应用」按钮（复审裁定，统一为消息级卡片）。

### 指令文本要点（`buildGraphAiInstruction`，i18n）

- 告知 AI 两种输出形态的选择标准：**新建图或改动超过半数节点 → 全量图 JSON；局部修改 → 变更单**（ops 数组）。
- 变更单只含改动；`removeNode` 不需列级联边；id 必须 kebab-case 唯一；未修改节点必须原样保留 position（全量形态）。
- **模型目录约束（复审裁定）**：llm/intent/vectorize/imageGen 等节点的 `modelId` 必须来自注入的模型目录（id + 显示名），不得臆造；无法确定时置 `0` 占位（编辑器模板预填同款语义），用户在画布上手动换绑。
- 不要求改图时正常问答，不输出代码块。

## 具体设计

### 1. 右栏标签页（GraphEditorView）

- 右侧面板头部（现 `:1229-1233` 标题行）改为：左侧两个 tab「属性」（Settings2 图标）/「AI 编排」（Sparkles/Wand2 图标），右侧保留最大化/最小化/收起。
- `panelState: collapsed | float | full` 状态机不动。收起态右缘把手从 1 个变 2 个（上下排列：属性 / AI），点击各自展开并选中对应 tab。
- 内容区按 activeTab 渲染 `NodePropertiesPanel`（现状）或新 `GraphAiPanel`。
- 仅 `mode === "canvas"` 时存在（现状一致）；JSON 模式不出面板。
- `isNew`（未保存新图）：AI tab 禁用（点击 toast「保存后可用」，i18n）。
- activeTab 为组件内 state（不持久化，我的裁定）。

### 2. GraphAiPanel（新组件）

`src-react/domains/ai/orchestration/components/GraphAiPanel.tsx`，结构仿 `FileChatPanel` 但精简：

- props：`graphId: number`、`graphName: string`、`graphDescription: string`、`graphJson: string`（当前 canonicalJson）、`onApplyGraphOps: (ops: GraphOp[]) => void`、`onApplyFullGraph: (json: GraphJson) => void`、`onUndo: () => void`（回执卡片撤销按钮用，接编辑器现有撤销；均由 GraphEditorView 提供，内部走 `commitGraph`/现有 undo）。
- 头部工具行：新建会话（清绑定再发即新建）、收起。无全局应用按钮（见变更清单卡片节）。
- **模型目录查询（复审裁定）**：面板挂 `useQuery` 拉模型配置列表（现有 model-config API），拼进指令与快照——AI 只用目录内 `modelId` 或 `0` 占位。
- 无拖宽（右栏宽度沿用面板骨架 440px）、无图片 drop。
- 会话记录拉取、占位会话（哨兵 id=-1）、`sessionResolver`/`onSessionResolved` 链路照抄 FileChatPanel 模式（`useQuery` key `["sessions","graph-ai",id]`）。
- `onOpenSettings`：聚焦主窗跳 providers/experts 路由——文件窗用 `fileWindow:openRoute`；图编辑器在主窗内，直接 `navigate()`（GraphEditorView 已有 useNavigate）或复用同路由即可（我的裁定：直接 react-router navigate）。
- 快捷指令 2 条（i18n）：「解释当前图」「给出优化建议」——纯问答，不改图。

### 3. 会话绑定与创建（use-graph-ai-session.ts）

`src-react/domains/ai/orchestration/hooks/use-graph-ai-session.ts`：

- **绑定存储（已改定，业界对标后修订）**：`graphDefinition.aiSessionId` 可空列（1:1，资源侧拥有）。编辑器 `GraphApi.getById` 记录自带该字段，面板零额外查询。改动面：`schema.prisma` 加列 + v1 建表脚本同步 + GraphApi update 路径不得清空该列（update 载荷为 name/description/graphJson 局部时保持原值）。
- **绑定回写通道**：首条发送会话惰建成功后需回写 `aiSessionId`——新增专用 IPC（如 `graph:bindAiSession { id, aiSessionId | null }`，repo 局部 update，不动 graphJson），「新建会话」按钮即调它置 null。通道签名留给 builder。
- 会话创建：`invoke("session:create", { workspaceId, title: 图名 })`；workspaceId 取 `WorkspaceApi.list()` 首个（无则 list 自动补建「默认工作空间」，照抄 use-file-session 保底逻辑）。
- `ensureSession()` 防重入 ref；`prepareFirstSend()` 返回 `{ session, contentPrefix }`（首条前缀含指令，见 §4）。
- 会话已删善后：照抄 `isSessionGoneError` 模式（回写 `aiSessionId=null` + 提示，再发即新建）。
- 空会话回收：文件窗有 sessionCreatedHere 判空回收；本期从简——不做回收，挂账（低风险，空会话无消息不占可见资源）。**（我的裁定，可否决）**

### 4. 上下文注入（graph-ai-context.ts，纯函数 + 单测）

`src-react/domains/ai/orchestration/lib/graph-ai-context.ts`：

- `buildGraphAiInstruction(modelCatalog)`：固定指令文本（i18n），首条发送时拼入前缀。要点见上「指令文本要点」节（两种输出形态、变更单规则、模型目录约束、纯问答不输出代码块）。
- `buildGraphContextPrefix(graphName, description, graphJson, modelCatalog, selectedNodeIds?)`：每次发送注入的「当前图快照」段（图名/描述/**模型目录**（id+显示名）/选中节点 id/完整 canonicalJson）。
  - 超限降级：`graphJson` 超 ~60k 字符时改注入结构摘要（节点 id+kind+name 表 + 边表）+ 注明「完整 JSON 超出注入上限」（我的裁定值与口径，可调）。
- 发送拼装：首条 = 指令 + 快照 + 用户输入；后续 = 快照 + 用户输入。即**每次发送都带最新快照**（AI 视图不陈旧；token 成本挂账，后续可换增量/摘要 diff）。
- `ChatPane` 加可选 prop：`buildSendPrefix?: () => string`——`handleSend` 发送前调取并 prepend（哨兵会话首条与常设会话两条发送路径都要拼；与 `sessionResolver` 的 `contentPrefix` 共存时，resolver 前缀在前、buildSendPrefix 在后）。默认不传零行为变化。
  - 哨兵首条：`finalContent = resolverPrefix + sendPrefix + input`。
- 选中节点注入：`selectedId` 经 GraphEditorView 传入面板，快照里附「当前选中节点」。

### 5. 应用 AI 修改（核心闭环）

- `extractGraphEdit(text): { kind: "full"; json: GraphJson } | { kind: "ops"; changeSet: GraphChangeSet } | null`：解析 AI 回复（优先级与两种形态见上「变更单契约」）。纯函数 + 单测（全量通过/变更单通过/混合文本中定位代码块/两种都不合法返回 null）。
- `applyGraphOps(graph, ops): GraphJson`：纯函数应用器（复用编辑器既有 `renameNode` 级边引用同步、`connectEdge`、`removeNode` 级联删边语义；`updateNode` 宽松补丁同 `patchNode`；新节点无坐标留给 `layoutOf`）。单测覆盖级联删边、rename 同步引用、patch 宽松语义。
- 卡片自动应用流程见上「变更清单卡片」节：消息级卡片解析 → 校验链 → 通过自动 `onApplyGraphOps` / `onApplyFullGraph` → 坐标合并（5b）→ `commitGraph`。
- **应用前完整校验链**：`applyGraphOps` 或全量替换产出候选图后，跑 `normalizeGraph`（自愈缺失 start 节点/死边）+ `validateGraph`（语义校验：唯一 start、边端点存在等）——失败则拒绝应用，候选问题列表渲染在卡片内（红色条目）+ 按钮禁用 + 次要 toast；通过才 `commitGraph` 落画布。

### 5b. 坐标保留（builder check 裁定）

AI 回传的 JSON 中 `position` 为可选字段，模型不一定回显。应用时按节点 id 合并：**存活节点保留画布原坐标**，AI 新增/未带坐标的节点交给现有 `layoutOf`/`autoLayout` 自动摆位。指令文本同步写明「未修改的节点必须原样保留其 position 字段」。用户手工整理的布局不因应用而打乱。

### 5c. 面板挂载与流式中断（builder check 裁定）

`useChatSend` 卸载即断流式监听（Stop 按钮失效）。因此右栏两 tab **切换与收起都只隐藏（CSS `hidden`）不卸载**，`GraphAiPanel` 与 `NodePropertiesPanel` 常驻挂载、按 activeTab/panelState 显隐——生成中切 tab/收起面板不打断流。

### 5d. 绑定生命周期（已改定）

`aiSessionId` 随图行存在：删图即绑定消亡（会话本身保留，同普通历史会话语义）——原「option 孤儿」挂账随之消解。会话被删时面板回写 `aiSessionId=null`（原清 option 行语义平移）。
- 应用成功后下条发送自然带新快照（§4），无需 reinject 按钮。文件窗的 reinject 按钮不搬。
- JSON 模式下用户也能粘贴 AI 输出（现有 canonicalJson 通道），不另做。

### 6. GraphEditorView 侧改动

- 右栏头部改 tabs；新增 `GraphAiPanel` 渲染分支；提供 `onApplyGraphOps` / `onApplyFullGraph`（已核验 `commitGraph` 签名 `(updater: (current: GraphJson) => GraphJson)` 且整体替换用法在 :630 已有先例）。
- 全量应用落图时先按 5b 做存活节点坐标合并 + `endPosition` 保留，再 `commitGraph`；**不**把 AI 原始 JSON 裸提交（zod 默认值以校验后对象为准）。
- 面板骨架（float/full 定位、圆角边框阴影）两 tab 共用；两 tab 常驻挂载、CSS `hidden` 显隐（5c）。

### 7. i18n

`src-react/i18n/locales/{zh-CN,en-US}/chat.json` 新增 `orchestration.editor.ai*`：tab 名、面板标题、收起/展开、新建会话、应用修改、应用成功、无可应用修改、未保存不可用、指令文本、快照前缀模板、快捷指令×2、超限降级提示。注意禁止顶层 key 与嵌套 key 重名。

## 留给 builder 的事项

- ChatPane 扩展点两个可选 prop：`buildSendPrefix?: () => string`（每条发送前调取并 prepend）与 `renderMessageExtra?: (message: MessageRecord) => ReactNode`（消息级卡片插槽，ChatMessages 透传）。均默认不传零行为变化。
- `graph:bindAiSession` IPC 通道签名与 repo 局部 update 实现（不触碰 graphJson）。
- `GraphAiPanel` 是否需要处理 `getById` 加载/错误态——照抄 FileChatPanel 两态（loading / 错误重试），不要落占位误导。
- 快捷指令最终文案（保持「解释 / 建议」两个不改图的纯问答）。
- 应用后选中节点被 AI 删除的 `selectedId` 清理边界。
- 单测：graph-ai-context 纯函数——`buildGraphAiInstruction` 拼装、`buildGraphContextPrefix` 快照/60k 降级、`extractGraphEdit` 全量/变更单/非法三态、`applyGraphOps`（级联删边、rename 同步边引用、patch 宽松语义、坐标合并）。

## 挂账（已知未尽事项）

- 大图全量注入 token 成本高 → 后续可换结构摘要 + 按需追问，或方案 B 增量 patch。
- 空会话回收未做。
- AI 面板在远程主机（server-face）场景不可用，本期不做能力探测。
- 真 agentic 工具循环改图（方案 C）留作远期。

## 修订（2026-12-23）：改动不生效修复——应用即保存、ask 模式、失败自动重做

用户报告：在面板里让 AI 改工作流，模型一直「说要改 XX，JSON 配置是 XX」，改动却从不生效、也不落库。核查（脚本化假模型驱动真实聊天链路 + 代码路径）定位到四层原因，逐条修订；上文「变更清单卡片」节、§2 props、§3 会话创建里与此冲突的表述以本节为准。

| 现象 | 根因 | 修订 |
|---|---|---|
| 模型去调 `workflow_write`，工具块落成「已中断」或挂起审批 | 面板会话是普通 agent 会话。基础 system 每轮注入「需要创建或管理工作流时立即 read_skill…工作流定义应经 workflow_write 落库」，技能目录也写「再用 workflow_write 落库」，而面板指令要的是「回复里给 ```json 代码块」——两条互相矛盾的路同时摆在模型面前。工具这条路本身也走不通：首轮工作流组未挂载（未知工具 → 已中断），次轮起是写类工具（挂起审批，10 分钟无人决议自动拒），批准后还缺 version / id | 面板会话改用 **ask 模式**（零工具、零技能、不注入挂载引导）：`ensureSession` 建完即 `session:setMode ask`，占位会话与首条占位记录同为 ask；绑定在案的旧会话（本修订前建的 agent 会话）在面板打开、加载到记录时切一次。指令明令不调用任何工具，说明改动由程序直接应用并保存 |
| 回复里有 JSON，却没有卡片也没有提示 | `extractGraphEdit` 只认小写 ```json 围栏——```JSON、没有围栏的块级裸 JSON、围栏内 JSON 后面跟解释、输出被截断，四种都静默返回 null | 宽松候选扫描（围栏标记不分大小写、行首块级裸 JSON、取第一个配平的 JSON 值）。被截断的**不猜、不应用**，但诊断出原因并显示 |
| 应用了也只是画布草稿，还要手动保存 | 原设计如此 | **应用即保存**：校验链通过 → 落画布 → 立即 `orchestration:update`（带 version）→ 回执说明「已应用并已保存到工作流」。新建图没有库行，照旧只落画布（回执说明保存后才写入）；保存失败回执带原因、不出成功 toast；撤销同理（画布回退并保存） |
| 模型一次给错就停在那里，只能人工追问 | 没有失败反馈 | **自动重做一次**：没应用成时回执卡片说明原因，并带一句只进重做那一轮的提示让模型重新生成。每回合至多自动一次，仍不行就在卡片上说明并留手动入口 |

重做的走法：`chat:regenerate` 新增可选第 3 参（请求级上下文），主进程 `ChatService.regenerate(…, requestSystem?)` 经既有的 `appendRequestContext` 把它追加到末条 user 消息尾部的回喂副本——不落库、界面不显示、后续轮不残留。渲染层 `useGraphAiRetry` 负责乐观截断、流式态与调用。带上的内容是「每轮请求级上下文 + 提示」的全文（面板用 `buildSystemContext()` 拼指令与最新图快照，再接重做提示）。

裁定：

- **R1 自动重做的边界**：只在模型明确是在改图时自动重做——输出被截断；JSON 是变更单的写法（顶层带 `ops`）或整图定义（带 `nodes` / `edges`）但不合规；没过校验；应用报错。回复里的 JSON 只是举例（纯问答）时不自动重做，卡片只给手动入口——否则会把一次问答变成没人要求的改动。
- **R2 只重做最后一条回复**：重新生成会删掉目标及其后全部消息，所以只有会话最后一条回复可以重做（手动也一样）。回合键 = 该轮 user 消息的 id——重做后回复的 id 会变，回合键不变，「每回合至多一次」按它计数。
- **R3 不发起的情形**：AI 正在回复；当前是远程主机（被控端通道没有提示参数，见上文非目标「不做跨主机」）。发起前先记账；通道报错时这一回合照记为重做过——卡片随缓存重取重新挂载后不会再自动发起。
- **R4 不强改输出上限**：截断的根因之一是输出预算（聊天链路没配 maxTokens 时走 SDK 缺省）。请求级强改 maxTokens 有供应商直接 400 的风险，改为「检测得到 + 指令与重做提示里要求只给必要的改动」。
- **R5 时机**：重做由回执卡片在应用判定结束后触发；流式消息（尚未落库）不出卡片，所以不会在模型还在输出时打断它。
- **R6 解析与诊断同源**：`extractGraphEdit` 与 `diagnoseGraphEditFailure` 共用同一份候选扫描，能解析到的和能诊断出原因的两边口径一致。
- **R7 重跑必须带回每轮请求级上下文**：面板每轮注入的编排指令与图快照是请求级上下文，只存在于那一轮的回喂副本、**不落库**；而「重新生成」「编辑重发」是从库里的消息重建上下文的。所以这两条路原样重跑的话，模型那一轮里既没有规则也没有图——面板里手点「重新生成」或改写提问重发，本来就得不到变更单（存量缺口，这次一并修）。`chat:regenerate` / `chat:editAndResend` 各加一个可选参数，`ChatPane` 把 `buildSystemContext()` 再带一次；没传 `buildSystemContext` 的调用方通道参数逐字不变。

实现落点（均在 `apps/tianshu-desktop`）：

- `src-react/domains/ai/orchestration/lib/graph-ai-context.ts`：候选扫描、`diagnoseGraphEditFailure`、`buildRetryHint`
- `src-react/domains/ai/orchestration/lib/graph-ai-apply.ts`（新）：应用判定 `attemptGraphEdit` 与 `retryPlanOf`——纯逻辑、不依赖 React，组件只负责渲染
- `src-react/domains/ai/orchestration/lib/graph-ai-retry.ts`（新）：`locateRetryTarget` 回合定位
- `src-react/domains/ai/orchestration/hooks/use-graph-ai-retry.ts`（新）：重做编排
- `src-react/domains/ai/chat/lib/message-cache.ts`（新）：消息分页缓存的读写助手。缓存是「首页 = 最新一页、往后是更早的页」，直接摊平各页不是时间顺序——`ChatPane` 的重新生成截断与编辑定位改用它
- `electron/domains/ai/chat/chat.service.ts`：`regenerate` 与 `editAndResend` 透传请求级上下文（`chat:regenerate` 第 3 参、`chat:editAndResend` 第 4 参）；`ChatPane` 的重新生成与编辑重发带上 `buildSystemContext()`

本节新增的挂账：

- 输出预算没有治理（R4）——思考型模型配小 maxTokens 时仍可能截断，只是现在看得见、会重做一次。
- 「ask 模式」是面板打开时的默认值而不是硬约束：用户在面板输入区的「+」菜单里（或在主聊天侧边栏里打开这个会话）把模式切成 agent / plan，本次打开期间会被尊重——否则刚做的选择会被立刻无声撤销。下次打开面板时再切回 ask；切不过去就按现状模式用。ask 模式下面板里的 AI 没有工具可用（读文件、查资料都做不了），需要工具的场景得由用户自己切模式。

### 评审修订（同日）：「应用即保存」的安全网

第一轮整分支评审指出，「校验通过就应用并落库」这条路上还有几处会动到用户没打算改的数据，或者对用户陈述不实。逐条修订如下，编号接上文。

| # | 裁定 | 起因 |
|---|---|---|
| R8 | **只有用户要求改图时才给改动。** 指令明令：解释、检查、提建议只用文字，不给变更单或完整图定义——它们会被直接应用并保存。已有图上优先用变更单；完整图定义等于替换整张工作流 | 问答里举例用的合规变更单会被直接应用并写库 |
| R9 | **整图替换的确认门。** 已有图上，替换后当前图不足一半的节点还在 → 不自动应用，出确认卡片（写明当前几个节点、保留几个），点了才应用并保存。新建图直接替换（只有画布，撤销栈够用）。门按回复到达时的画布判一次，之后画布怎么变都不放宽 | 问答里举例用的「最简工作流」会把整张图换掉 |
| R10 | **只读快捷指令的回合不出卡片。** 提问原文与面板内置的「解释当前图」「优化建议」一字不差（首尾空白不算）时，回复一律不应用；用户改写过的照常 | 这两个回合本来就不该有改动 |
| R11 | **处理记忆记在卡片之外。** 每条回复的处理进度（发起过应用 / 判定结果 / 撤销结果 / 重做说明 / 试过重做 / 提示过）记在查询缓存，按回复存取；「这一回合重做过」按回合键另记一份。面板重挂载后同一条回复不再应用第二次、撤销过的改动不会自己回来、同一回合不再自动重做、toast 不重复弹 | 面板在画布 ↔ JSON 模式切换、离开编辑器又回来时会卸载重挂，实例状态清零；重挂落在「本轮新生成」的窗里会把新增 / 删除类变更单再应用一次 |
| R12 | **「本轮会话起点」记在编辑器视图层。** 面板自己不记——它会重挂载 | 同上 |
| R13 | **保存撞上版本冲突时说的是实情。** 编辑器提示并等最新版本重载到位，才返回「未保存：冲突」；回执不说「已应用到画布」，没有撤销入口（画布上已经不是这次改动了），留「让 AI 以最新的图为基准重做」且不自动发起。撤销撞冲突同理 | 原先回执说「画布已改，保存失败：VERSION_CONFLICT」，而画布其实已被重载 |
| R14 | **保存结果按原因分。** 未保存分五种：新建图没有库行、缺名称、撤销时应用前的图过不了保存前校验（画布上有没配置完的节点）、保存出错（带原始原因）、冲突。卡片按原因出文案 | 原先只有「带消息 / 不带消息」两种，缺名称被说成「工作流还没保存过」 |
| R15 | **画布上本来就有的问题不算在改动头上。** 候选图没过校验时，按错误码加参数与当前图的校验结果比对；全是存量问题就不让模型重做，卡片说明与这次改动无关 | 让模型重做修不了用户草稿里的问题，只会白白再跑一轮 |
| R16 | **举例用的 JSON 摆中性架势。** 回复里的 JSON 既不像变更单也不像整图（没有改图意图）时，卡片是中性说明加手动入口，不出红色失败、不弹失败 toast、不自动重做 | 一次问答被摆成「失败」 |
| R17 | **失败 toast。** 改动最终没能应用时弹一次（面板可能收起着）。自动重做在途、举例用的 JSON、冲突（编辑器侧已提示）、重做没发出去（发起处已弹错误）都不弹；开发态 StrictMode 下 effect 双跑不重复 | 面板收起时卡片看不见，改动没生效也没有任何提示 |
| R18 | **重做的说明只说真话。** 「这一回合确实重做过」（面板按回合记账）与「为这条回复试过重做」是两件事：重做在途时不说「已重做过一次，仍未成功」；重做没发出去（通道报错）只留手动入口；被拒（AI 正在回复）的说明优先于「已重做过」 | 原先把发起前就置位的「试过」当成「已重做过」，并把通道报错也说成「已重做过」 |
| R19 | **不归本次打开处理的回复没有失败态。** 早于本轮会话起点、且处理记忆里没有记录的回复：不应用、不为它重做、不提示 | 原先一条被截断的历史回复若恰好是会话最后一条，面板一打开就会自动发起重做 |
| R20 | **远程主机下不出卡片，也不迁移会话模式。** 改动落到的是本机画布，而模型与提示在被控端 | 面板在远程主机下仍会往本机画布应用 |
| R21 | **建会话时切 ask 模式失败不挡路。** 会话已建，再抛会留下建了没绑的孤儿会话，首条消息也发不出去；改为尽力而为，面板加载到会话记录后再切 | 评审发现 |
| R22 | **编辑重发的乐观截断与后端同口径。** 目标所在的页截尾改写，比它新的页清空（与重新生成共用同一条助手） | 原先逐页套用页内截法，翻过页后更新的那几页仍留在列表里 |

实现落点（补充，均在 `apps/tianshu-desktop`）：

- `src-react/domains/ai/orchestration/lib/graph-ai-receipts.ts`（新）：处理记忆的读写（键 `["graph-ai-reply", messageId]`）与回合重做记账
- `src-react/domains/ai/orchestration/lib/graph-ai-apply.ts`：`fullReplaceNeedsConfirm` / `fullReplaceKept`、存量问题判定、冲突的重做计划
- `src-react/domains/ai/orchestration/lib/graph-ai-retry.ts`：`turnPromptOf` / `isReadOnlyTurn`
- `src-react/domains/ai/orchestration/lib/graph-ai-context.ts`：`extractTextOfMessage` 自卡片组件移入（回合定位也要用）
- `src-react/domains/ai/orchestration/components/GraphAiPanel.tsx`：`GraphEditCardSlot`（按缓存键订阅处理记忆）、只读回合与远程主机的门控
- `src-react/domains/ai/orchestration/views/GraphEditorView.tsx`：AI 落库、冲突重载、撤销、`sessionStartRef`

本节追加的挂账：

- 处理记忆在内存里（查询缓存，条目不设回收期——面板在 JSON 模式下整体卸载，按缺省的闲置 5 分钟回收的话，切回画布后回复仍算「本轮新生成」，会被再应用一次）：应用重启或登出 / 换号后旧回复不再显示回执与撤销入口。离开编辑器再回来时，已经处理过的回复仍显示回执与撤销入口（卡片按处理记忆判定它归本次打开处理，保存过的改动还能撤销）；没处理过、又早于本轮会话起点的回复不应用、不显示卡片。
- 存量：切到 JSON 模式时面板整体卸载并断流，期间回复的流式过程看不到；切回画布后回复按「本轮新生成」正常出卡片（起点在视图层）。面板常驻属于另一件事，这里没做。
- 工作流没有版本历史：AI 改动即保存，回退只能靠卡片上的撤销（画布在应用之后没被再改时可用）。
- 只读快捷指令的回合按提问原文匹配：切换界面语言后，旧回合的原文与当前语言的指令对不上，按「问答里的合规变更单会被应用」处理。
- 输出里带 `ops` 的写法但不合规（明确在改图）会自动重做；只是不像变更单的 JSON 不自动重做——**2026-12-24 结案，维持不自动重做**：那是在回答问题（例如举例说明节点怎么配置），自动重做只会白跑一轮，还可能把没人要的变更单应用并保存到工作流；卡片是中性说明加手动入口，要改动由用户自己发起。

### 终审修复波（2026-12-24）：独立复审的两个 Critical、三个 Important

第二位评审沿着状态流转逐行推演，指出两处会让改动在用户没要求的情况下再次落库、或让回执卡片陈述不实。逐条修订如下（读代码得出的结论，每条先补失败测试复现再修）。

| # | 裁定 | 起因 |
|---|---|---|
| R23 | **撤销先把画布回退，再落库。** 应用前的图可解析时先提交到画布，再走保存。新建图、缺名称、保存出错时库没动，回执如实说「画布已回退、没保存」并给出原因（新增两条文案：工作流还没保存过；没有名称）。应用前的图解析不了时仍只回退画布 | 终审 C1：撤销原先只写库，靠「保存后重载」间接回退画布；保存没发生或失败时画布停在 AI 改动上，回执却说「已撤销」 |
| R24 | **处理记忆的键不带 graphId。** 回复按消息 id、回合按 user 消息 id 存（两者本就全局唯一）。新建图首次保存后 graphId 从 0 换成新 id，编辑器视图实例不重挂、回复仍算本轮新生成——键跟着换的话记忆断档，面板重挂载会把同一条回复再应用、再保存一次（整图替换会抹掉之后的手工改动）。卡片另以「已发起过、或已有应用结果」作单次守卫 | 终审 C2 |
| R25 | **「这一回合重做过」在发起时就记到面板之外**，不等整轮结束；hook 挂载时从缓存恢复 | 终审 I1：`chat:regenerate` 整轮结束才返回（常十几秒），期间面板在 JSON 模式下卸载重挂，同一回合会被第二次自动重做 |
| R26 | **撤销结果与重做说明拿到即写处理记忆**，不只落在卡片实例上 | 终审 I2 / M1：保存并重载、重做整轮期间卡片可能已被卸载——重挂载后卡片会说「已应用并已保存」而工作流已撤销，或只剩按钮没有文字 |
| R27 | **冲突后核对最新版本确实取回来了。** 重取失败时（失效查询不抛错）版本没变、画布不重载，按「保存出错」返回（原因写明最新版本没能取回），不说「画布已是最新版本」，撤销入口保留 | 终审 I3 |
| R28 | **确认门判过「要确认」就记进处理记忆**，卡片重挂载不按当时的画布重判（R9 的落地补全） | 终审 M3：等待确认期间画布被改到节点变少，重挂载后整图替换会直接自动应用 |
| R29 | **重做发不出去时先说通用提示。** 冲突那条「以最新的图为基准重做」是配着重做按钮的；回复已不能重做（按钮收起）后换成通用的追问提示 | 终审 M4 |
| R30 | **「已为面板切过模式」记在编辑器视图层**（与 R12 同理）：面板在画布 ⇄ JSON 切换中卸载重挂后，仍尊重用户自己切走的模式 | 终审 M6：迁移记录原先在面板里，重挂载后会把用户的选择悄悄切回 ask |
| R31 | **英文确认文案改写**：没保存的画布改动会被覆盖 | 终审 M2：原句读起来像「连没保存的改动一起存了」 |

实现落点（补充）：

- `lib/graph-ai-receipts.ts`：键改为 `["graph-ai-reply", messageId]` 与 `["graph-ai-retried"]`；记忆新增 `confirmRequired`；新增 `readRetriedTurns`
- `hooks/use-graph-ai-retry.ts`：放行后、发起前写回合记账；`retriedTurns` 初值取缓存
- `components/GraphEditCard.tsx`：`useUndo` / `askRetry` 直接写记忆；`useConfirmGate` 读写 `confirmRequired`；`retryLineKey` 先判「发不出去」；撤销侧两条新文案
- `components/GraphAiPanel.tsx`：新增 `askMigratedRef`（由编辑器视图持有）；回合记账改由 hook 负责
- `views/GraphEditorView.tsx`：`handleAiUndo` 先 `commitAiGraph` 再保存；`saveAiConflict` 核对版本；`askMigratedRef`
- i18n：`undoUnsavedHint`、`undoUnnamedHint`、`conflictReloadFailed`，英文 `confirmBody` 改写

评审提出但未采纳的部分：

- 「本波新增的 `session:setMode` 在远程主机下也是裸调用」不成立——它经 `useAskSessionMode(localHost ? sessionRecord : null, …)` 门控，远程主机下不会调用（有测试钉住）。

本节追加的挂账：

- 存量：远程主机下面板建会话（`session:create`）与 AI 会话绑定（`bindAiSession`）仍走本机通道（终审 M9）。
- 存量：i18n 键 `orchestration.editor.ai.opsError` 在本修复之前就没人引用（终审 M11），没动。
- `renderMessageExtra` 每次面板重渲染对每条回复各读一次消息缓存（长会话下是 O(n²)）：按调用时现读是为了不漏掉新到的回复，量级可忽略，没动（终审 M11）。
