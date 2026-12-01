# test 面 unsafe 类型化批 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** server test 面 unsafe-* 466 条真类型化清零（47 文件），断言保真，src 面零回归。

**Architecture:** 按族切三实现 task——helper 单点根修（supertest res.body typed helper + request-logger 就地类型化）→ team+relay-admin 大面套用 → mock 族与散点收尾；每 task 既有套件全绿验证。

**Tech Stack:** 无新依赖；supertest Response 类型 + ResponseInterceptor 包裹形状 `{code, success, data, message}`（src/commons/web/interceptor/response.interceptor.ts:52-56 单源）。

**Spec:** `docs/superpowers/specs/2026-12-01-unsafe-test-typing-design.md`（466 一次性拍板+断言保真纪律+设计决定 5 条）

## Global Constraints

- 真类型化优先（精确类型 → unknown+守卫收窄 → 精确单跳结构断言）；**零 `as any`/双跳强转绕过**
- **断言保真**：expect 数量不减、断言深度不降（diff 对账）；类型化与断言变更不得同 commit；测试真 bug 修对披露
- mock 语义保真：jest.fn 实现体不变，只精确化参数/返回类型
- 本机 jest 基线在册（memory：db-url 6/configuration 两套件/relay-admin env/read-skill/security-gate-install 2 等环境基线）——相关模块套件单跑全绿零未归因；`npx tsc --noEmit` 零新增 + `npx eslint src` unsafe 0 零回归
- main 直进、git add 只加自己的文件（并行会话同在 main）、中文 commit + `Co-Authored-By: Claude Code <noreply@anthropic.com>` 尾注
- 禁用 git worktree/junction 对照（历史事故）

## Review Focus

1. **断言保真对账**：diff 中 `expect(` 总数前后不减、无深度断言降级（toBe → truthy 类）——各 task reviewer grep 对账
2. **零强转绕过**：新增面无 `as any`/`as unknown as`；精确单跳结构断言（`as { memberId: string }` 形态）豁免在册——逐 diff 核
3. **mock 语义保真**：jest.fn 实现体逐行不变（只改参数类型注解）——T3 钉
4. **实况清单驱动**：466 条按 eslint 实测明细逐文件处置，plan 估算行数仅供切分——余量/形态偏差报告披露
5. **helper 收编完整**：T2/T3 消费 helper 后不再出现同类手写 `body.data as {...}` 双份形态漂移——T1 钉 helper 签名

---

### Task 1: helper 根修——supertest typed helper + request-logger 族

**Files:**
- Create: `apps/tianshu-server/test/helpers/api-body.ts`（typed helper——签名 `{code: string; success: boolean; data: T; message: string}` 包裹形状，泛型默认 `unknown`；形态对齐 token.spec 既有 `response.body.data as {...}` 单跳先例）
- Modify: `apps/tianshu-server/test/commons/request-logger.spec.ts`（67 条就地类型化——`JSON.parse` 返回 `unknown` + 形状收窄，单文件不值全局 helper）
- Test: request-logger 套件复跑 + helper 消费面自证（T2 大面套用前形态验证）

**Interfaces:**
- Produces: `asApiBody<T>(res: Response): ApiBody<T>` 类 helper（T2/T3 消费——**精确签名与导出名以本 task 实况定稿为准**，报告披露；supertest Response 类型 import 面读实况）

- [ ] **Step 1: 实况清单**——eslint 全量 test 取 unsafe 明细落报告（文件×规则×行号——466 基线快照入报告供 T3 收尾对账；supertest 断言面变体摸清：`.expect(200, cb)`/`.then()`/agent 复用等非典型形态单独列）
- [ ] **Step 2: helper 定义**（api-body.ts——零强转；`data: unknown` 需字段访问处精确 T 或调用处单跳收窄）
- [ ] **Step 3: request-logger 就地类型化**（unknown+守卫；断言语义逐条不变）
- [ ] **Step 4: 验证**——request-logger 套件绿 + `npx eslint test/commons/request-logger.spec.ts test/helpers/api-body.ts` unsafe 0 + tsc + 本 task 文件清单清零
- [ ] **Step 5: Commit** `refactor: supertest typed helper 与 request-logger 日志断言类型化（test 类型化批 Task 1）`

### Task 2: 大面套用——team + relay-admin supertest 族

**Files:**
- Modify: `apps/tianshu-server/test/team/` 8 文件（team-controller 80/case-library 30/member-guard 18/uitest-run 18/uitest-executor 13/vault 12/follow 7——实况清单驱动）+ `apps/tianshu-server/test/relay-admin/` 族（token 29/aks 25/relay-link 16/users 12/bootstrap 9/ra-test-app 8——实况清单驱动）
- Test: team/relay-admin 相关套件复跑（本机基线归因——relay-admin 族 env 缺失类基线在册）

**Interfaces:**
- Consumes: T1 `asApiBody` helper（精确签名读 T1 报告）
- Produces: supertest 族 typed 断言面（T3 收尾余量 = 466−T1−T2 已清数）

- [ ] **Step 1: 失败验证**——team+relay-admin 文件 eslint unsafe 明细入报告基线
- [ ] **Step 2: 逐文件套 helper 类型化**（零强转零弱化；变体面按 T1 摸底处置；~280 条）
- [ ] **Step 3: 验证**——team/relay-admin 套件单跑绿零未归因 + tsc + 两目录 eslint unsafe 0
- [ ] **Step 4: Commit** `refactor: team 与 relay-admin supertest 断言面类型化（test 类型化批 Task 2）`

### Task 3: 散点收尾——mock 族 + modules/core 余量 + 批门禁

**Files:**
- Modify: `apps/tianshu-server/test/modules/`（backup-registry 17/webhook 13/provider 12/automation-event-bus 4/run-followup 4/run-session 4/session-send 4/backup 3/session 3/workspace 3 等——mock `({where}: any)` 参数面精确化+杂散）+ `apps/tianshu-server/test/core/`（graph-search-pg 9/prisma-service-engine 6/db-url-migrate 3/chat-runner 2 等）+ `test/sdk-export.spec.ts` 6 + `test/relay/relay-client-renew.spec.ts` 3（实况清单驱动——T1/T2 后剩余全部）
- Test: 相关模块套件复跑 + 全量门禁

- [ ] **Step 1: 余量清单**——T1/T2 后剩余 unsafe 明细（实况数）
- [ ] **Step 2: 处置**（mock 参数精确化+杂散类型化——零强转零弱化；暴露测试真 bug 修对披露分离 commit）→ **Step 3: 全量门禁**——`npx eslint test` unsafe 0 复现 + `npx eslint src` unsafe 0 零回归 + tsc + nest build + 相关族套件绿
- [ ] **Step 4: Commit** `refactor: mock 参数面与散点类型化——test unsafe 清零收官（test 类型化批 Task 3）`

### Task 4: 批收尾

- [ ] 全量门禁复核（T3 已跑——复现锚：`npx eslint test` unsafe 0 + `npx eslint src` unsafe 0 + tsc + 三端 typecheck）
- [ ] roadmap 台账注记：test 466（立项口径 478）清偿——重排表 P2 行撤行+卫生批 ⑥ 归档注记闭环
- [ ] Commit `docs: test 类型化批收尾——test 面清零` → final review（opus 整批审计）

## Model plan

- T1-T3 sonnet；T4 sonnet；final review opus
