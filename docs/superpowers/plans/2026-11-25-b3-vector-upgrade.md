# B3 桌面向量检索升级 Implementation Plan

> **For agentic workers:** 本 plan 为 worktree 支线批——单一 implementer 串行执行全部 task（TDD、逐 task 提交），完成后主会话派 reviewer 审整支。与 A3 主线并行，文件域正交（**禁改 graph-executor 与 graph 检索节点**，避免与 A3 收编冲突）。

**Goal:** 向量相似度进 SQL（sqlite-vec）、embedding 模型显式绑定、混合检索（BM25+RRF）与可选 rerank 下沉 `library_search` 工具。

**Architecture:** 用户已拍板方案——检索索引走自管 better-sqlite3 原生连接（同库文件、WAL 与 Prisma 写连接共存）：`vectorChunk` 行仍由 Prisma 写（写路径零变化），新增按维度分表的 `vec0` 虚拟表（`vec_chunks_{dim}`，rowid 对齐 vectorChunk 行）由 `vector-index.ts` 模块级原生连接同步维护与检索；`sqlite-vec@0.1.9` npm 平台子包形态（无编译），electron-builder extraResources 挂二进制、`.native-node` 副本同步。

**Tech Stack:** sqlite-vec 0.1.9（better-sqlite3 load()）、Prisma（写面不变）、@tianshu/core retrieval（BM25/RRF 已单份）

**Spec:** `docs/superpowers/plans/2026-11-25-arch-iteration-roadmap.md` B3 条目

## Global Constraints

- **写路径零变化**：upsertChunks/deleteSourceChunks 对 `vectorChunk` 表仍走 Prisma transaction；vec0 影子表同步失败只降级（记日志，检索走旧 JS 路径）不阻断写入
- 检索行为兼容：无 vec0 数据（旧库/同步失败）时降级现 JS 余弦路径——**渐进迁移**，不强制全量重建
- **禁改**：graph-executor.ts（desktop/server）、graph 检索节点（vectorSearch/hybridSearch/rerank 节点）——A3 主线正在收编该文件；rerank 跨面统一记 deferred
- `packages/tianshu-core/src/retrieval.ts` 只增不改（新增 `rerankDocuments` 纯函数 + 相关类型；不改既有 tokenize/rankBm25/rrfFuse/chunkText 签名）；改后重建 dist
- embedding 绑定缺省兼容：未配置时保持现状（"第一个启用的 embedding 模型"+最新块模型推断），配置后显式生效；换模型不静默作废旧块（检索面提示模型不匹配条数，重嵌入口留给 UI 后续）
- 构建链：根 `npm run setup:native` 三件套必须仍然全绿（B3 新增平台二进制不得破坏自愈链）；electron-builder 打包后 load() 路径可达（asarUnpack/extraResources 按实际加载路径选）
- 测试/提交规范同 B1（vitest 改动相关单跑、中文前缀、Co-Authored-By 尾注、dist 不入 add）

## Review Focus

1. **双连接并发写**：Prisma 写事务与原生连接 vec0 同步的锁语义（WAL 确认：打开原生连接后 `PRAGMA journal_mode` 若非 WAL 需 SET——但 SET 会锁库，须在空闲期/容忍失败重试；报告实际库模式）
2. **维度多样性**：多 embedding 模型不同维度共存（vec_chunks_{dim} 多表）、rowid 对齐在 vectorChunk 行删除后不复用（SQLite rowid 复用规则——若用 AUTOINCREMENT 关联或以 vectorChunk.id 显式列为准）
3. **降级路径真实可用**：拔掉 vec0（DROP 表/关扩展）后检索仍出结果（旧路径单测钉住）
4. **loopback 打包路径**：sqlite-vec 的 `getLoadablePath()`（import.meta.resolve）在 electron-builder asar 下的可达性——asarUnpack 命中与否要有实证（打包 dry-run 或路径断言测试）
5. **混合检索融合参数**与 graph hybridSearch 节点行为同源（同一 rrfFuse/k=60，不做第二套参数）

---

### Task 1: 依赖与构建链接入

**Files:** `apps/tianshu-desktop/package.json`（dependencies 加 `sqlite-vec@^0.1.9`——确认 optionalDependencies 平台子包自动随装）；`electron-builder.json5`（asarUnpack/extraResources 挂 sqlite-vec 平台二进制——按 `getLoadablePath()` 实际解析路径配置）；`apps/tianshu-desktop/scripts/setup-native-node.mjs`（.native-node 副本装 sqlite-vec 同版本——verify 段加 load 自检可选）；`apps/tianshu-desktop/tests/`（一个探测测试：dev 环境 `sqliteVec.load(临时db)` 成功——标记 skip 条件：二进制缺失时 skip 不 fail）

**Steps:** 装依赖 → 探测测试绿（dev）→ electron-builder 配置（`npx electron-builder --dir` dry-run 验证 unpack 路径，若耗时过长记 deferred 由主线复验）→ Commit `feat: 引入 sqlite-vec 依赖与打包链挂载（B3 批 Task 1）`

### Task 2: vector-index 原生连接与 vec0 影子表

**Files:** Create `apps/tianshu-desktop/electron/domains/ai/orchestration/vector-index.ts`（模块级单例：`getVectorIndex(dbPath)` 打开原生连接 + `sqliteVec.load` + `PRAGMA journal_mode` 核查 + vec0 表 ensure（按维度建 `vec_chunks_{dim} float[{dim}]`）+ `syncChunks(rows)`（DELETE rowid 集合 + INSERT Float32Array）+ `knnSearch(vector, dim, topK, model?) → rowid[]` + `dropAll()` 测试钩子）；WAL/降级/rowid 语义按 Review Focus 1/2 处理并在报告中实证

**Steps:** TDD（临时库：ensure/sync/knn 往返；维度多表；rowid 对齐——用显式 id 列或 rowid 严格映射，断言删除后不串行）→ Commit `feat: vec0 影子索引原生连接层（B3 批 Task 2）`

### Task 3: vector-store 检索切换 + 同步挂钩

**Files:** `vector-store.ts`（upsertChunks/deleteSourceChunks 成功后 fire-and-forget `syncChunks`（失败降级日志）；searchChunks 先探 vec0（模型维度已知且影子表存在）→ knn rowid → `findMany({id:{in}})` 回读（保序按距离）——降级旧 JS 路径；`countCollection` 不变）

**Steps:** TDD（有影子表走 SQL 路径断言不 findMany 全量；无影子表降级旧路径；同步失败不阻断 upsert）→ 既有 `tests/ai/library-search-tool.test.ts`/`graph-vector.test.ts` 兼容确认（graph 测试经 libraryVectorize 间接触发同步，断言不破）→ Commit `feat: 向量检索切 vec0 KNN，JS 余弦降级为兜底（B3 批 Task 3）`

### Task 4: embedding 显式绑定

**Files:** `packages/tianshu-core/src/library-vectorize.ts`（`resolveEmbeddingModel(db, {configured, fallback})`——配置位优先，现状"第一个启用"为 fallback；配置读取注入式）；桌面配置存储：按现有 option 表 per-user 惯例（读 `apps/tianshu-desktop` option 域现状定 key 形态，报告记录）；`library-search-tool.ts` 读侧同样先配置后推断；换模型时检索面输出附 `（另有 N 条旧模型块未纳入）` 提示行

**Steps:** TDD（配置优先/fallback/提示行三态）→ Commit `feat: library embedding 模型显式绑定与旧块提示（B3 批 Task 4）`

### Task 5: 混合检索 + 可选 rerank 下沉 library_search

**Files:** `packages/tianshu-core/src/retrieval.ts`（新增 `rerankDocuments({baseUrl, apiKey, model, query, documents, topN}, fetchImpl?)` 纯函数——HTTP 形态对齐 graph rerank 节点现行实现；不改既有导出）；`library-search-tool.ts`（检索升混合：向量 KNN 候选 ×5 + `rankBm25` 文件名/片段两路 → `rrfFuse` → topK；配置了 type=reranker 模型时对 topK 前候选调 `rerankDocuments` 重排，失败静默跳过；输出格式不变）

**Steps:** TDD（混合融合命中排序与纯向量不同的一例；rerank 生效/失败跳过两例；rerankDocuments 纯函数 fetchImpl 注入直测）→ Commit `feat: library_search 混合检索与可选 rerank（B3 批 Task 5）`

### Task 6: 支线收尾

**Steps:** typecheck/lint；vitest 改动相关单跑（vector/library/graph-vector 等 + 基线处置）；基准：造 2 万级假 chunk 断言检索 < 50ms（dev 机阈值宽松化记录实测值）；`npm run setup:native` 全绿；roadmap B3 行勾选 → Commit `docs: B3 向量检索升级收尾——roadmap 勾选（B3 批 Task 6）`
