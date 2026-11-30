# server lint unsafe-* 类型化批（Batch 15: Unsafe Typing Sweep）设计（2026-12-01）

来源：卫生批 T5 归档工程立项项（roadmap :210）。用户拍板：**src 93 条一次性清零**（test 面 478 条留台账下批顺带）。

## Intent 与 Why

src 面 93 条 unsafe-*（2026-12-01 实测：member-access 38/assignment 35/argument 14/call 4/return 2，26 文件）集中在脚手架惯例面——querydecoder 族（operation-log 12/user 9/session 8——QueryFilter 脚手架基类的动态查询 any 链）+ repository 族（user 8/session 7/operation-log 5）+ prisma.service 16（脚手架 commons）。产品代码的 any 链是类型安全真缺口（test 面 mock 类机械项价值/风险比低留台账）。类型化有行为风险（类型收窄可能暴露真 bug）——**修复对不绕过**是本批纪律。

## Goals

1. **server src 面 unsafe-* 93 条清零**（26 文件）——真类型化优先：Prisma 泛型/输入面类型 → 局部类型标注（unknown+守卫收窄）→ 零 `as any`/`as unknown as X` 双跳强转绕过
2. **行为保真**：server 既有套件全绿零未归因（类型化暴露真 bug 时修对不绕过——发现即报告披露）；typecheck 严格化收益实测（npx tsc --noEmit 零新增错）
3. **测试锚**：querydecoder 族行为锚（QueryFilter 转换面既有测试若在座复跑；若基类改动则补转换面锚）/repository 族既有套件复跑/prisma.service 既有套件复跑

## Non-goals

- test 面 478 条（台账留置——mock 类型化机械量大，下批顺带）
- desktop lint 面/core 面（desktop 无 unsafe-* 工程立项——其 lint 面不同域）
- require-await 102/no-require-imports 19 等其他归档类（各自独立立项）
- eslint 规则升降级（本批只修不调规则）

## Anti-goals

- `as any`/双跳强转绕过（欺骗编译器非类型化——修对不绕）
- 类型收窄引入行为变化（暴露真 bug 须修对并披露，不静默改行为）
- 脚手架 commons 面（prisma.service）破坏模板继承语义（脚手架升级兼容面——改动面注释披露）

## Constraints

- server 11+ 基线套在册——相关模块套件单跑全绿零未归因；typecheck+nest build
- main 直进、git add 只加自己的文件（并行会话同在 main）、TDD（基类改动面）、中文 commit
- 禁用 git worktree/junction 对照（历史事故）
- 三端 typecheck（desktop alias 直引 src 不受影响——server 面 self-contained 核验）

## Approaches（已选）

- 范围：**src 93 一次性**（选定——产品代码价值最高）vs 全量 571（机械量大）vs 热点面（口径不收敛）
- 修复形态：真类型化优先（Prisma 泛型/unknown+守卫）vs 强转绕过（禁）

## 设计决定（my call）

1. QueryFilter 脚手架基类（`src/commons/query/query-decoder.ts` 等）若为多数 querydecoder 的根因面——**基类单点根修优先**（多处受益），基类改动须补转换面行为锚
2. prisma.service（脚手架 commons 16 条）——模板继承语义保持（改动面注释披露；若为 Prisma client 动态面则 unknown+守卫收窄）
3. repository 族——Prisma 查询返回面泛型化（读各 repo 实况定形态，报告披露）
4. 修复分级：真类型化 > unknown+守卫收窄 > 精确类型标注；**零双跳强转**
5. 行为保真：类型化暴露的真 bug 修对并报告披露（不静默）——本批可能产生行为修复 commit（与类型化 commit 分离标注）

## 留给 builder 的

- 各族修复形态细案（读实况定——querydecoder 基类/root 面/repository 面逐族）
- 行为锚的落点（既有套件 vs 补转换面锚——基类改动面必补）
- task 切分（writing-plans 阶段——预估按族 2-3 task：基类+querydecoder 族/repository+prisma.service 族/收尾）

## 验收

- `npx eslint src` unsafe-* 0（93 条清零）；`npx tsc --noEmit` 零新增错
- server 相关模块套件全绿零未归因；暴露的真 bug（若有）修对并披露
- test 面 478 台账注记（roadmap 台账段）
