# 工作流版本历史（完整快照表）— 设计

- 日期：2026-12-24
- 状态：用户已批准（2026-12-24），待写实现计划
- 规模：项目级（三个批次，含一次数据库迁移）
- 来源：「工作流版本历史」三条路里选定的 A 路「完整快照表」
- 依赖：排在「列表页运行抽屉」之后——两者的迁移先后落地，这份是后一步

## 1. 意图

工作流会被四拨人改：手工、AI 编排面板（即改即存）、对话里的助手（`workflow_write` 工具）、导入。改坏了现在没有回头路：编辑器的撤销只在内存里，AI 卡片上的撤销重启应用就没了。运行记录里虽然有当时的图快照，但超过 64KB 会被硬截断，而且只有跑过的状态才有。

这份设计给每个工作流一份版本历史：**看得到每次改了什么，能恢复到任意一版**。做法照 UI 测试用例版本历史的现成样子。

## 2. 现状

- `graphDefinition.version` 只是乐观锁（`electron/domains/ai/orchestration/graph.repo.ts:751-774`）：每保存一次加一，新建时是 1，不保存任何旧内容。
- **写入没有统一入口**，有两处各自写表：
  - 仓库的 `createGraph`（`:689-703`，导入工作流时也调它，`:574-581`）和 `updateGraph`（`:751-774`）。编辑器的保存按钮、AI 面板的应用和撤销（都经 `saveAiApplied` → `GraphApi.update`，`src-react/domains/ai/orchestration/views/GraphEditorView.tsx:822-856`）走这里，通道是 `orchestration:create` / `orchestration:update`。
  - `workflow_write` 工具（`electron/domains/ai/orchestration/create-workflow.ts:412-546`）。它直接用仓库构造时交给它的数据访问对象写表（`graph.repo.ts:197-210`），对话助手和 workflow-creator 技能靠它建图、改图。
- 绑定 AI 会话、启停两个操作不动图内容（`bindAiSession`、`toggleGraph`）。
- 删除是手工级联的事务（`graph.repo.ts:845-850`）；整个库没有外键（`relationMode = "prisma"`）。
- 仓库里没有任何图的对比代码。
- 可照搬的先例：UI 测试用例的版本历史——表 `testCaseVersion`（`prisma/schema.prisma:735-751`）、记录 / 清理 / 列表 / 详情 / 回滚（`electron/domains/ai/uitest/uitest.repo.ts:890-1011`）、对比模块（`packages/tianshu-core/src/uitest/version-diff.ts`，渲染层经 `@tianshu/core/uitest/version-diff` 引用）。
- 服务端有自己的一套图增删改（`apps/tianshu-server/src/modules/graph/`，自己的表结构）。桌面端编辑远程主机上的图走的是它。
- 编辑器从列表查询里取图记录，加载以「编号:版本号」为键（`GraphEditorView.tsx:565-591`）——版本号一变，画布自动重载、撤销栈清空。JSON 模式的文本框不在这个重载里（见 5.5）。

## 3. 目标与非目标

目标：

- 工作流每变一次，留一份完整快照，标明来源。
- 编辑器里能看版本列表、看两版之间改了什么、恢复到某一版。
- 重启应用后历史还在；AI 改图之前的那个版本也在。
- 恢复同样受乐观锁保护：别人正开着这个图，撞的是冲突提示，不是被静默覆盖。

非目标：

- 远程主机上的图这次不做（服务端没有表和接口）。
- 不做跨图的对比、不做版本的备注与打标签。
- 不合并「提交」：一次保存就是一版，不提供把多次保存并成一版的操作。
- 不改运行记录里的快照。
- 运行记录不关联「跑的是哪一版」（运行快照照旧）。

## 4. 考虑过的做法

- **A（采用）：完整快照表。** 照用例版本历史的做法，每变一次存一份完整快照，标来源，每个图留 50 版。
- **B：只补「重启后还能撤销」。** 只留每次 AI 应用前的那一份。半天量级，但手工改坏、导入覆盖救不回来。
- **C：不做。** 靠备份和导出 JSON。

A 路里的几个子选择：

**存快照还是存差量。** 存完整快照（采用）：恢复就是把快照写回去，对比在读取时现算。差量省空间但要回放，坏一段后面全错。

**在哪里记。**

- **两个写入点各调一次同一个函数（采用）。** 新增一个「记一版」的函数；仓库的两处写法和工具的两处写法落库后各调它一次。
- **把工具的写入改成走仓库。** 入口收成一个，但要动工具的校验、归一、冲突提示一整条链，面大。

**对比是读取时算还是存摘要。** 读取时算（采用）：算法以后能改，存量行不用回填；50 条小图毫秒级。存摘要在记录时就得定死格式。

**恢复是「再保存一次」还是「删掉后面的版本」。** 再保存一次（采用）：历史不丢，自然带乐观锁，并且产生一个来源是「恢复」的新版本。删后面的版本会丢历史，也绕开了锁。

## 5. 怎么做

### 5.1 表与迁移

新表 `graphDefinitionVersion`（`prisma/schema.prisma`，照 `testCaseVersion` 的写法）：

| 列 | 类型 | 说明 |
|---|---|---|
| `id` | `Int` 自增主键 | |
| `userId` | `Int?` | 与 `graphDefinition.userId` 同型同值 |
| `graphId` | `Int` | |
| `version` | `Int` | 每个图内从 1 连续递增，**不是**乐观锁的那个版本号 |
| `source` | `String` | `human` / `ai` / `tool` / `import` / `rollback` / `baseline` |
| `name`、`description` | `String`、`String?` | 当时的名称与描述 |
| `graphJson` | `String` | 当时的完整图 |
| `createdAt` | `DateTime` | |

唯一索引 `(graphId, version)`；索引 `(userId, graphId)`。

迁移单独一步（`electron/infrastructure/migrations/steps.ts` 加函数、`registry.ts` 登记、`electron/Constants.ts:60` 的版本号加一、两个契约测试、根 `CLAUDE.md` 的版本说明）。排在本轮其它迁移之后——「列表页运行抽屉」落地后是 v22。只用裸 SQL：

- 建表与两个索引（`IF NOT EXISTS`，索引名照 Prisma 的默认名，`db-sql-consistency` 测试会核对）。
- **基线回填**：给每个已有的图插入第 1 版，来源 `baseline`，内容取图当前这一行，时间取图的更新时间。升级后已有的图也有一个可以回去的起点。

生成客户端：`cd apps/tianshu-desktop && npx prisma generate`（产物在仓库里）。

### 5.2 记录

新文件 `electron/domains/ai/orchestration/graph-versions.ts`：

```ts
export type GraphVersionSource =
  | "human" | "ai" | "tool" | "import" | "rollback" | "baseline";
export const GRAPH_VERSION_KEEP = 50;
/** 给图记一版：读图当前这一行，与该图最新一版比较，名称/描述/graphJson
 *  有任一处不同才记；这个图还没有版本（新建）则必记第 1 版。随后清理超额的旧版 */
export async function recordGraphVersion(
  graphId: number,
  userId: number,
  source: GraphVersionSource,
): Promise<void>;
```

- 版本号取该图现有的最大值加一；唯一索引是并发下的最后一道防线。
- **记版本失败不挡保存**：出错只告警（与用例版本历史同一个口径）。中间漏一版不影响后面的编号与对比——每个存下来的版本都与它的前一版不同。
- 每个图只留最近 50 版。

调用点与各自的来源（两个写入点，共六处）：

| 写入点 | 来源 |
|---|---|
| `createGraph`（编辑器新建） | `human` |
| `createGraph`（导入工作流那一处调用） | `import` |
| `updateGraph`（保存按钮） | `human` |
| `updateGraph`（AI 面板的应用与撤销） | `ai` |
| `workflow_write` 工具的新建与修改 | `tool` |
| 恢复（5.3） | `rollback` |

来源怎么传到仓库：

- `GraphCreateParams` / `GraphUpdateParams` 加一个可选的 `saveSource?: "ai"`，不填就是手工。只有 AI 面板填它——`persistAiApplied` 那一次调用里带上。它只是一个标签，渲染层填什么都只影响显示。
- 导入是仓库内部调用，直接传参数。
- 工具：`makeWorkflowWriteTool` 的依赖加一个可选的 `onSaved?: (info: { id: number; userId: number }) => Promise<void>`，新建和修改各落库成功后调一次；仓库构造工具时把 `recordGraphVersion(id, userId, "tool")` 交给它。

单个文件的导入不走「导入」那一行：主进程校验后把内容交回界面，打开新图页，由用户点保存（`graph.repo.ts:624-630`、`src-react/domains/ai/orchestration/views/GraphListView.tsx:252-262`）。所以它的第 1 版记为手工保存，只有批量包导入才记为导入。

### 5.3 读取与恢复

同一个文件里的三个函数，通道也登记在这个文件里：一个登记函数，仓库构造时调一次，把 `updateGraph` 作为参数交进去（恢复要复用它的乐观锁）。三个通道都经 `handleUser`，从令牌取用户、校验图归本人：

| 通道 | 入参 | 返回 |
|---|---|---|
| `orchestration:graphVersions` | `graphId` | 版本列表，新的在前。每项：`id`、`version`、`source`、`name`、`description`、`createdAt`、节点数、与前一版的差异摘要（第 1 版没有摘要） |
| `orchestration:graphVersionGet` | `graphId`、`versionId` | 这一版的完整图与它相对前一版的完整差异 |
| `orchestration:graphVersionRollback` | `graphId`、`versionId`、`expectedVersion` | 更新后的图记录 |

- 列表的差异摘要在读取时算：主进程用共享包的对比模块（5.4），逐条与前一版比。
- 恢复：读出这一版 → 走 `updateGraph`（带乐观锁 `expectedVersion`、来源 `rollback`）→ 产生一个新版本 → 返回新记录。**不删后面的版本。** 快照按现在的规则过校验，过不了就报校验错误（老快照里有现在已不支持的节点时）。
- 三个通道名登记进通道白名单（`electron/commons/ipc-channels.ts`）。渲染层 `GraphApi` 加对应的三个方法。
- 删除图：`deleteGraph` 的事务里加一句删这个图的全部版本行（没有外键，得手工删）。

### 5.4 对比

共享包新文件 `packages/tianshu-core/src/graph-version-diff.ts`（渲染层经 `@tianshu/core/graph-version-diff` 引用）：

```ts
export interface FieldChange {
  field: string;          // 字段名，原样（prompt、modelId、position…）
  before: unknown;
  after: unknown;
}
export type NodeDiffEntry =
  | { op: "added"; after: GraphNode }
  | { op: "removed"; before: GraphNode }
  | { op: "changed"; id: string; name: string; fields: FieldChange[] };
export type EdgeDiffEntry = {
  op: "added" | "removed" | "changed";
  from: string;
  to: string;
  before?: GraphEdge;
  after?: GraphEdge;
};
export interface GraphVersionDiff {
  graph: FieldChange[];   // 图级的顶层字段：name / description / inputSchema / endPosition
  nodes: NodeDiffEntry[];
  edges: EdgeDiffEntry[];
}
/** prev 为空（第 1 版）返回 null */
export function diffGraphVersions(
  prev: GraphJson | null,
  next: GraphJson,
): GraphVersionDiff | null;
export function summarizeGraphVersionDiff(diff: GraphVersionDiff): {
  nodesAdded: number;
  nodesRemoved: number;
  nodesChanged: number;
  edgesAdded: number;
  edgesRemoved: number;
  edgesChanged: number;
  graphChanged: boolean;
};
```

- 节点以 `id` 认；改了 `id` 算「删一个、加一个」。
- 节点内部按顶层字段比（值的 JSON 规范形逐字节比），列出变了哪些字段。字段名原样给出，不做字段名的本地化。
- 连线以起点、终点加分支端口三者认。
- 图信息那一列比的是图级的顶层字段：名称、描述、输入变量、END 节点的位置（`endPosition`，只拖了一下 END 节点也会记成一版，得有地方显示）。
- 两份图都先过 `normalizeGraph` 再比，免得只是序列化细节不同被算成改动。
- 不用 `enum`，不用构造参数属性。

### 5.5 编辑器界面

- 入口：工具栏「运行记录」旁边加「历史版本」按钮（`GraphEditorView.tsx:1362-1371` 那一颗的旁边）。新图未保存时禁用；远程主机下不显示这个按钮。
- 新组件 `components/GraphVersionsDialog.tsx`，入参 `{ graphId, open, onOpenChange, canRestore }`。左右两栏：
  - 左：版本列表。每行是版本号、时间、来源徽标（手工保存 / AI 编排 / 对话中的助手 / 导入 / 恢复 / 初始版本）、差异摘要一行（「加 2 个节点、改 1 个节点、删 1 条连线」）。
  - 右：选中的那一版相对前一版的差异，分三段——图信息（名称、描述、输入变量）、节点（新增 / 删除 / 修改；修改的列出字段与改前改后的值）、连线（谁到谁，新增 / 删除 / 条件变化）。
- 「恢复到此版本」：
  - 最新一版禁用（它就是当前内容）。
  - 编辑器有未保存的修改时禁用，并在按钮旁说明「先保存或放弃当前修改」——恢复会让画布重载，不能悄悄盖掉没保存的东西。编辑器把「有没有未保存的修改」作为 `canRestore` 传进来。
  - 点了先过确认框。确认后调恢复通道，成功则让图列表与版本列表失效；画布由「编号:版本号」这个键带着重载（`GraphEditorView.tsx:568-591`）。
  - **JSON 模式下文本框也要跟着换。** 现在那个重载只重置画布模型、名称、描述和基线，不动 JSON 文本框（它只在切到 JSON 模式、保存成功、用户键入这三处被改写）。照现状，在 JSON 模式下恢复之后文本框还停在旧内容，而基线已经是新内容——保存钮亮着，一点就把旧内容写回去。所以重载时如果当前是 JSON 模式，文本框内容与重载后的图不同就换成重载后的图；相同则不动（自己刚保存完触发的那次重载不改排版）。
  - 撞上版本冲突（`VERSION_CONFLICT`）：提示「工作流在别处被修改，已重新加载，请重试」——沿用现有的冲突处理与文案（`chat:orchestration.editor.versionConflict`）。
- 文案键放 `chat.json` 的 `orchestration.versions.*` 下，中英同时加。

## 6. 我的裁定

1. **每个图留 50 版**，不是用例的 100 版——图的一版比用例大，50 次改动足够回溯。
2. **内容没变就不记**：和这个图最新一版逐字节相同则跳过。
3. **记版本失败不挡保存**，只告警——用例版本历史的先例。
4. **恢复是再保存一次，不删后面的版本。**
5. **只挪了节点位置也算一版**，差异里如实显示字段「位置」，不单独过滤——过滤规则一旦猜错就是静默丢历史。
6. **有未保存的修改时不能恢复**（禁用并说明），不弹「要不要放弃」的三选一。
7. **远程主机这次不做。** 要服务端建表、补基线、加三个端点，再把渲染层的远程路由接上；桌面本机先做完整。
8. **【小更正】迁移单独一步。** 我之前说「迁移可以和列表页运行抽屉合成一版」；两者是先后落地的，各走一步更稳——开发机上已经跑过前一步的库，不会把后来补进同一步的东西再跑一遍。

## 7. 批次

| 批次 | 内容 | 量级 |
|---|---|---|
| 1 数据面 | 表与迁移（含基线回填）、记录与四个调用点、三个通道、删除级联 | 一天 |
| 2 对比 | 共享包的对比模块 | 半天 |
| 3 界面 | 入口按钮、版本对话框（列表 / 差异 / 恢复） | 一天 |

## 8. 验证（先写失败的测试）

数据面：

1. 迁移：新库建出表与索引；从上一版升级后有表，并且每个已有的图各有一条来源 `baseline` 的第 1 版（时间取图的更新时间）；重跑幂等。契约测试里的字面量跟着更新。
2. `recordGraphVersion`：新建的图记第 1 版；名称、描述、图三样里任一样变了才记；一样没变不记；超过 50 版删最旧的；记版本时出错，保存照常成功且有告警。
3. 各调用点的来源：保存按钮是 `human`，AI 面板带 `saveSource` 是 `ai`，导入是 `import`，`workflow_write` 的新建与修改各是 `tool`。
4. 列表新的在前、带摘要、第 1 版没有摘要；详情带完整差异；三个通道都校验归属——别人的图一律拒绝。
5. 恢复：图内容变回那一版，多一条来源 `rollback` 的新版本，旧版本都还在；`expectedVersion` 过期时报 `VERSION_CONFLICT`；快照过不了校验时报校验错误。

对比模块：

6. 加节点、删节点、改节点（一个字段、多个字段）、改 `id`（= 删 + 加）。
7. 加连线、删连线、条件变化。
8. 图信息三样各自的变化；两版只差序列化细节（键顺序、空白）时没有差异。
9. 第 1 版返回 `null`；摘要的计数与差异条目数一致。

界面：

10. 列表渲染版本号、时间、来源徽标、摘要；选中一版出差异三段。
11. 最新一版的恢复按钮禁用；`canRestore` 为假时禁用并出说明；新图未保存时入口按钮禁用。
12. 恢复走确认框，确认后调用恢复通道（带当前版本号），取消不调；成功后图与版本的查询失效。
13. **在 JSON 模式下恢复**：文本框换成恢复后的内容，保存钮回到禁用；对照——JSON 模式下自己保存成功后，文本框的排版不被重载改动。
14. `VERSION_CONFLICT` 出冲突提示。

收尾：`npm run typecheck`、`npm run lint`、`npm run test:packages`、桌面全量对照基线；更新日志加一条。**`npm run check:drift` 预期会报 `graph-repository` 这一对**——`graph.repo.ts` 是这对双份文件的桌面半边，容差只有 2 行，这次是有意的桌面单侧增量（服务端没有版本历史）。按既定流程处理：`npm run check:drift -- --rebase` 重置基线，逐行复核增量确实只是版本历史的接线，并在清单这一对的备注里追加一句。

## 9. 影响面

- 数据库版本号加一；打包态的升级走迁移，不动其它数据。
- 每个图最多多 50 行，每行是图的一份完整快照。
- 六处写入各多一次读两次写（读当前行、读最新版、插入、清理），失败不影响保存。
- 通道白名单多三项；契约测试里的字面量跟着改。
- `graph.repo.ts` 会长十几行（两处写入点调记录、工具接线、删除级联、通道登记的入口），超过漂移巡检的容差——处理办法见 §8 收尾。逻辑与三个通道的实现都放在新文件 `graph-versions.ts` 里，不往 `graph.repo.ts` 里堆；通道登记由仓库构造时调一次新文件里的登记函数，把 `updateGraph` 作为参数交进去（恢复要复用它的乐观锁）。
- 编辑器的重载多了一个动作：JSON 模式下同步文本框。它修掉的其实是存量问题——任何外部改动（比如对话助手改了这个图）在 JSON 模式下原本都会留下一个「看着能保存、一保存就写回旧内容」的状态。
- `GraphCreateParams` / `GraphUpdateParams` 多一个可选字段，老调用方不用改。
- `workflow_write` 工具多一个可选依赖，只有桌面仓库会传。
- 三个新通道；删除图的级联多一张表。
- 表在本地库里，随备份走；不随团队同步。

## 10. 留给实现者

- 对话框的具体布局、差异里长值的显示上限（建议留首尾，照失败详情截断的做法）。
- 编辑器里「有没有未保存的修改」取现成的哪个判定，怎么传给对话框。
- 连线的分支端口用哪个字段。
- 共享包的新文件如果被无头端 E2E 的模块图引到，要在 `e2e-uitest-smoke.ts` 的 `coreSubpaths` 里登记——先查有没有被引到。
- 恢复成功后除了让查询失效，要不要顺手关对话框。

## 11. 执行期补充（2026-12-27）

本设计已按计划 `docs/superpowers/plans/2026-12-27-graph-version-history.md` 落地（没有按 §7 的三个批次切——计划拆成九个任务依次做完：迁移 → 对比 → 记录 → 通道 → 渲染层三件 → 编辑器 → 文档；按 2026-12-27 的约定直接提交在本地 `main` 上，不切功能分支）。实现与上面设计的出入记在这里，分四段：计划期定下的十三条裁定（设计原话 → 实况 → 为什么）、执行期由控制器定下的事实、已知限制、三个通道的最终形态与迁移和验证口径。上文被订正的句子以这一节为准。路径省略前缀：`DE/` = `apps/tianshu-desktop/electron/domains/ai/orchestration/`，`DR/` = `apps/tianshu-desktop/src-react/domains/ai/orchestration/`，`CORE/` = `packages/tianshu-core/src/`。

### 计划期裁定（十三条）

1. **`diffGraphVersions` 的入参是一版的内容。** 设计 §5.4：入参是两个 `GraphJson`。实况：`{ name, description, graph }`（`CORE/graph-version-diff.ts` 的 `GraphVersionContent`）。为什么：出参里有名称与描述的变化，只给图比不出来。
2. **详情通道不回整份图。** 设计 §5.3：`orchestration:graphVersionGet` 回这一版的完整图与差异。实况：只回元信息与差异；恢复时在主进程按版本 id 取快照。为什么：界面只画差异，差异条目已带改前改后的值，整份图没有消费者。
3. **连线的条件变化多一步配对。** 设计 §5.4：连线以起点、终点、分支端口三者认，差异里要出「条件变化」。实况：三者一对一配对之后，没配上的里同一对起终点上一条被删、一条被加的配成一条 `changed`（带改前改后的连线），配不上的仍是删除 / 新增。为什么：按端口认之后，同一对端点的条件变化只会显成一删一加。
4. **快照过不了校验抛 `GRAPH_VERSION_INVALID:<错误码>`。** 设计 §5.3：报校验错误。实况：与 `GRAPH_IN_USE:` 同款的前缀码，错误码逗号连接；界面只出一句说明，不逐条列原因。为什么：恢复的是历史快照，逐条修不了。
5. **对话框多一个入参 `expectedVersion`。** 设计 §5.5：入参四个（`graphId`、`open`、`onOpenChange`、`canRestore`）。实况：五个，多 `expectedVersion`（编辑器传 `record.version`）。为什么：恢复通道要带乐观锁版本号；用入参不用缓存，列表刷新时它跟着新。
6. **恢复成功后不关对话框，选中回到最新一版。** 设计 §10 把「要不要顺手关对话框」留给实现者。实况：不关。为什么：刚恢复完最想看的正是「上一版 → 恢复后的版本」（uitest 用例版本历史 DR 批 3 裁定 B3-20 同款）。
7. **`GraphApi.update` 的远程分支不把 `saveSource` 带给服务端。** 设计 §5.2：渲染层经 `saveSource` 传来源。实况：远程分支改成逐字段组请求体，与改动前逐字段相同。为什么：`saveSource` 只是给本机主进程记版本用的标签，无头端没有这个字段。
8. **解析不了的快照：摘要与差异都是 `null`。** 设计没写这种情形（库里不该发生）。实况：那一版的列表摘要与详情差异都是 `null`，界面按「无法对照」说明。为什么：不把它当空图，免得显成「全部节点被删」。
9. **存量超长函数只加接线的那几行，不拆。** 实况：`GraphRepository` 的构造函数与 `registerHandlers`、`importWorkflow`、`deleteGraph`、`makeWorkflowWriteTool` 的 `execute`、`GraphEditorView` 本体都只加接线行；本批实质改动的两个函数拆到 20 行内——`updateGraph`（乐观锁落库与读回抽成私有的 `writeGraphUpdate`）、编辑器的装载 effect（「库内记录 → 装载态」抽成 `loadedStateOf`，「JSON 文本框换不换」抽成 `reloadedJsonText`）；工具落库后的「记一版 + 广播」收成私有助手 `afterGraphWritten`（`DE/create-workflow.ts`），替换原来两处 `deps.notify?.()`——先等记一版、再广播，次序不能反（广播会让界面来取版本列表，那一版还没记上就取不到）。为什么：本批是加功能，不顺手重构存量超长函数，也不往已超 20 行上限的函数里再加行。
10. **新图未保存时入口按钮禁用，不是不出。** 设计 §5.5：新图未保存时禁用；远程主机下不显示。实况：照做——禁用与旁边的「运行历史」同一处理，只有远程主机下整颗不出。为什么：位置稳定、与邻钮一致；远程主机下三个通道都拒绝，出一颗只会报错的按钮没有意义。
11. **连线按节点 id 显示。** 设计 §5.5：连线变化写「谁到谁」。实况：`collect → report`，终点显示 `END`。为什么：差异条目只带 id；节点 id 是用户自己起的 kebab-case 名字，读得出来。
12. **对比模块进主 barrel，消费者都走子路径。** 实况：`CORE/index.ts` 对 `./graph-version-diff` 加一行 `export *` 重导出（与 `uitest/version-diff` 一致）；桌面主进程与渲染层都从 `@tianshu/core/graph-version-diff` 值导入。为什么：与共享包其余模块同一写法；barrel 那一行目前没有消费者，留着只为一致。
13. **不为存量图回填基线。** 设计 §5.1 让迁移给每个已有的图插入第 1 版（来源 `baseline`、内容取图当前这一行、时间取图的更新时间）。实况：迁移 v22 只建表与两个索引；升级前已有的图在下一次保存时才记第 1 版（内容是那次保存之后的），来源值集是 `human` / `ai` / `tool` / `import` / `rollback`。为什么：用户 2026-12-27 裁定——未对外发版，不做存量数据的迁移与回填。**上文这些地方不再成立**：§5.1 迁移两条里的「基线回填」一条；§5.1 表里与 §5.2 类型里的来源值 `baseline`；§5.5 左栏来源徽标里的「初始版本」（只有五种）；§7 批次 1 内容里的「含基线回填」；§8 验证 1 的后半句（升级后每个已有的图各有一条来源 `baseline` 的第 1 版）；§6 裁定 7 里远程主机要做的「补基线」同理不需要。

### 执行期的事实（控制器裁定）

1. **非唯一索引名照 v20 的先例，不照 Prisma 对无 `map:` 索引的缺省名。** 索引 (userId, graphId) 叫 `graphDefinitionVersion_userId_graphId_index`（v20 的 `testCaseVersion` 同款，schema 里没有 `map:`）；Prisma 对没有 `map:` 的 `@@index` 的缺省名以 `_idx` 结尾。所以 §5.1 的「索引名照 Prisma 的默认名」只对唯一索引 `graphDefinitionVersion_graphId_version_key` 成立。迁移从不跑 `prisma migrate`，名字不进生成客户端；代价是 schema 与库里的索引名是潜在漂移（存量，v20 已如此），`steps.ts` 里「prisma 默认约定 … / _index」那句头注释措辞不准（延后项）。
2. **列表行的摘要说「改了图信息」，不点名图级的字段。** §5.5 的例句是「加 2 个节点、改 1 个节点、删 1 条连线」，计划期的例句点名到「改了名称、输入变量」。实况（`DR/lib/graph-version-view.ts` 的 `describeVersionSummary`）：句子是「新增 N 个节点」「修改 N 个节点」「删除 N 个节点」「新增 N 条连线」「删除 N 条连线」「N 条连线条件变化」「改了图信息」里非零的几段，用逗号连，一段都没有出「没有变化」。为什么：core 的 `GraphVersionSummary` 对图级只带一个布尔 `graphChanged`，产不出字段清单；§5.3 对列表摘要只要求「差异摘要」，字段级明细由右栏的差异面板承担；给摘要加字段清单要回头动对比模块与通道的接口。
3. **`inputSchema` 只按规范形比。** 缺 `required` 与 `required: true` 会报成一处变化；差异面板的输入变量三组（`describeInputSchemaChange`）同样不做显示上的归一。为什么：`required` 在 schema 里是 `optional()`、没有缺省，编辑器写显式布尔，AI 编排 / 导入 / JSON 模式可能省略；§6 裁定 5 的原则是如实显示不过滤——归一猜错就是不显示真实变化，不归一最坏是多一行看得懂的变化。
4. **JSON 模式的文本框同步对每次重载都成立，不只恢复。** §5.5 只说了恢复。实况：编辑器的装载 effect（`DR/views/GraphEditorView.tsx`）在图记录的「编号:版本号」键变化时重载——恢复、撞上版本冲突（保存被拒后失效并重取）、别处改了这个图都走这一条——当前是 JSON 模式就调 `reloadedJsonText(healed, jsonRaw)`：文本框的内容（按解析后的内容比、不看排版）与重载后的图不同才换，相同不动；文本框解析不了时 `canonicalJson` 原样返回、自然算不同，会被换成重载后的图。这顺带堵了一个存量漏洞：以前 JSON 模式下外部改动到来后文本框还是旧的，而基线已是新内容——保存钮亮着，切回画布就把旧图提交回去。返回的文本是 `serializeGraph(loaded)`（两空格缩进，与文本框平时写入的形态一致）；`reloadedJsonText` 用渲染层现成的 `canonicalJson`（串进串出），不引 core 的 `canonicalJsonValue`（两者签名不同）——两处「规范形」实现并存是存量，非本批新增。
5. **对话框的几处行为**（`DR/components/GraphVersionsDialog.tsx` 与差异面板 `graph-version-diff-pane.tsx`）：
   - 「恢复到此版本」的两个禁用原因同时成立（选中的是最新一版 + 编辑器有未保存的修改）时，旁边显示的是「这就是当前内容」——恢复最新一版本就是空操作，这个原因更根本；两条都不成立才可点。选中那一版的内容不在手（取数没到位 / 读取失败 / 已不在）时整个恢复栏不出。
   - 差异面板里没有条目的段不出，三段都没有才出一句「没有变化」。
   - 恢复途中按钮不用原生 `disabled`、只挂 `aria-disabled` 与 `aria-busy`（连点不再开确认框；原生禁用会让确认框关框后焦点还不回去）。这两个属性**只在恢复途中挂**，不在途时不出：原生禁用的按钮上再挂一个值为假的 `aria-disabled` 是自相矛盾的标记，照 Core-AAM 显式属性优先，辅助技术会把一颗点不动的按钮播报成可用（评审订正）。
   - 列表的取数中 / 读取失败（带重试）/ 空态出在左栏，右栏留白——布局稳定；右栏的详情读取失败只在手里没有数据时才进出错态，有数据之后的后台重取失败不打断显示。
   - 「字段名原样显示」只管节点字段；图级三样（名称 / 描述 / END 节点位置）走 `field.*` 的文案键（§5.4 把两件事分开写：图级是四个中文名，节点是「字段名原样给出」）。
   - 差异里长值的显示上限（§10 留给实现者）：`clipDiffValue` 缺省 80 个字符，留首尾各半、中间一个省略号（照失败详情 `clipDetail` 的切法）；没有 JSON 形态的值显示「—」。
6. **`recordGraphVersion` 在保存路径里等待、永不抛。** 两个写入点落库后都等它兑现才回包 / 广播（`updateGraph` = 归属校验 → `writeGraphUpdate` → 记一版 → 回包；`workflow_write` 经 `onSaved` → `afterGraphWritten`）。为什么：连着两次保存（AI 面板连续应用）靠它排成先后，否则两次读到同一个最大值、撞唯一索引丢一版。记版本出错只 `Log.warn`，保存照常成功；失败的这一次在编号上留下一个缺口，后面的编号与对比不受影响——每个存下来的版本都与它的前一版不同。缺口之后那一版（以及解析不出的那一版）在列表里摘要格是「—」、右栏是一句「有一版的内容解析不了，无法对照」（第 1 版是「这是第一个版本，没有可对照的上一版」），不报错、不显示错误的差异。
7. **恢复的失败路径与查询键**（`DR/hooks/use-graph-versions.ts`）。恢复失败后选中不动（用户多半想看同一版再试一次）；冲突与「版本已不在」两种会让 `orchestration` 前缀下的查询失效（界面要重新加载最新版本），快照校验不通过与其余错误不动界面。两个查询键都挂在 `orchestration` 前缀下（列表：`versions` 加图 id；详情：`version` 加图 id 加版本行 id）：对话框开着时别处改了这个图（比如对话里的助手），列表自动多出一版、选中的那一版不变，恢复带的 `expectedVersion` 是最新的。恢复成功后按「清选中 → 等失效」的次序，刷新过程中选中会经过「原来选的那一版 → 上一版的最新行 → 新行」，多两次详情调用（本地 IPC，可忽略）。
8. **列表通道的查询带 `userId`。** 取版本行的条件是 `{ graphId, userId }`——归属已先验过，带上更稳。
9. **`GraphApi.create` 的远程分支不改。** 裁定 7 只点了 `update`；`create` 的远程分支仍整份转发 `params`。今天没有调用方在新建时带 `saveSource`；将来有人带，服务端会多收到一个被忽略的键（延后项）。
10. **删图的唯一入口与版本行的来源。** 主进程里删图只有 `deleteGraph` 一处，没有旁路——不会留下已删图的孤儿版本行（事务里手工级联一句 `tx.graphDefinitionVersion.deleteMany`）。版本行都来自过了 `validateGraph` 的图（`createGraph` / `updateGraph` / `workflow_write` / 批量导入 / 恢复），所以通道解析快照只看 `nodes` / `edges` 是不是数组，不防数组里的非对象条目。

**已知限制**（延后项由控制器记在复杂度台账；这里只列改变用户所见或契约的那几条）：

- 快照的 `nodes` / `edges` 数组里若有非对象条目（今天的写入路径产生不了），算摘要 / 差异时 `normalizeGraph` 会抛 TypeError、那一次列表 / 详情调用报错——「解析不出 → `null`」的契约对这种行不完整。
- `inputSchema` 的变化三组全空时（如 `null` → `{}`），core 按规范形算它变了，差异面板的图信息段却一行都不出，而摘要说「改了图信息」。
- 编号缺口（中间漏记一版）之后那一版的右栏说明，与「有一版解析不出」是同一句「有一版的内容解析不了，无法对照」——都按「差异为 `null` 且不是第 1 版」出，说的不是实际原因（上一版没记上）。
- 恢复撞冲突沿用保存冲突那一句（末尾是「请确认后再次保存」），恢复失败后的动作其实是「再恢复一次」——§5.5 明写沿用现有文案，要专用句得加表键。
- `deleteGraph` 的事务若在记版本的「读图行 → 写版本行」之间提交，会留一条已删图的孤儿版本行（没有外键的窄竞态，无害、占一点空间）。
- 英文文案的数与大小写：「1 nodes added」数不一致，摘要句里的「Changed: Graph info」在句中大写（计划规定带 `{{n}}` 的键不走复数形式）；`clipDiffValue` 按 UTF-16 码元截断，边界落在代理对中间会出一个替换字符（emoji / CJK 扩展 B 的提示词能碰到）。

### 三个通道的最终形态、错误码、迁移与验证口径

| 通道 | 入参 | 返回 |
|---|---|---|
| `orchestration:graphVersions` | `graphId` | 最新在前的列表，每项 `{ id, version, source, name, description, createdAt, nodeCount, summary }`（`createdAt` 是 ISO 串，`nodeCount` 取自快照、解析不出是 0）；`summary` 是六个计数加 `graphChanged` 布尔，第 1 版、上一版不是紧邻的前一版、或任一版解析不出时为 `null` |
| `orchestration:graphVersionGet` | `graphId`、`versionId`（版本行的 id） | `{ …同样的元信息, diff }`，`diff` 为 `null` 的三种情况同上；这一版不在本人名下回 `null`；从不回整份图 |
| `orchestration:graphVersionRollback` | `graphId`、`versionId`、`expectedVersion` | 更新后的图记录（`GraphRecord`） |

- 三个通道都经 `handleUser` 从令牌取用户；数字入参必须是正整数，否则在碰库之前抛错；图不在本人名下（或已删）一律按不存在拒绝（`graph <id> not found`，不泄露存在性）。渲染层 `GraphApi` 的三个方法都是远程态拒绝（`rejectOnRemote`，特性名「版本历史」）；通道名登记进了 invoke 白名单（`electron/commons/ipc-channels.ts`），有守卫测试。
- 通道的处理器与登记函数都在 `DE/graph-versions.ts`（`registerGraphVersionHandlers({ updateGraph })`，仓库构造函数调一次、把私有的 `updateGraph` 交进去）；记录（`recordGraphVersion`、`saveSourceOf`、`GRAPH_VERSION_KEEP = 50`）与对比的调用也在这个文件，仓库只留接线。
- 错误码：恢复的目标版本不在本人名下抛 `GRAPH_VERSION_NOT_FOUND`；快照按现在的规则过不了 `validateGraph`（含解析不出的快照）抛 `GRAPH_VERSION_INVALID:<错误码，逗号连接>`——这两种都不碰图；`expectedVersion` 过期由 `updateGraph` 原样抛 `VERSION_CONFLICT`。渲染层 `mapRestoreError` 对前缀码只认 `GRAPH_VERSION_INVALID:` 的前缀，清单不进文案。
- 迁移：`registry.ts` 里版本 22、id `graph-version-history`、`up: steps.ensureGraphVersionHistory`；`Constants.DATABASE_VERSION = 22`。只用不带绑定参数的裸 SQL（`$executeRawUnsafe`）、建表与两个索引都 `IF NOT EXISTS`、不调模型面；**只建表，不回填**（裁定 13）。表是桌面端本地数据，随备份走、不随团队同步。
- 验证口径（2026-12-27 的约定，替代 §8 末尾的收尾清单）：只跑改动面的门——改动到的测试文件、仓库根的 `npm run typecheck` 与 `npm run lint`、共享包的单测与 `npm --prefix packages/tianshu-core run build`、`npm run check:drift`；**不再跑**桌面全量 vitest 对照与真浏览器 E2E（本批不改它们守的那一面）。`graph.repo.ts` 是漂移清单里 `graph-repository` 这一对的桌面半边，本批是有意的桌面单侧增量（服务端没有版本历史）——基线 948→969 过账、逐行复核无逻辑漂移。§10 留给实现者的最后一项已由守卫确认：新模块没进 uitest E2E 的模块图（`tests/ai/uitest/e2e-uitest-graph.test.ts`），`coreSubpaths` 不用登记。
