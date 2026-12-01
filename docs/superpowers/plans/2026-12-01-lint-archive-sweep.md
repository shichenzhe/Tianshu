# server lint 归档类清尾 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** server eslint src+test 195 条归档类清零——lint 基线完全归零，行为保真。

**Architecture:** 按面切两 task——test 面 133（机械+低风险语义）→ src 面 62（含全部 9 条行为敏感面逐条披露）；每 task 既有套件全绿验证。

**Tech Stack:** 无新依赖；eslint --fix 可用于 prettier/部分机械类（fix 后逐 diff 复核）。

**Spec:** `docs/superpowers/specs/2026-12-01-lint-archive-sweep-design.md`（风险三档+五设计决定+Anti-goals）

## Global Constraints

- **prisma.service :37 no-require-imports = 单行 eslint-disable 备案**（GA-T4 commonjs require 豁免同族——条件加载语义批 15 在册；改 import=NEEDS_FIX）
- require-await 删 async 前核调用面：grep 调用点 `.then(` 消费（`await 同步值` 合法/`.then()` 不合法）；test 面 jest 用例返回 Promise 语义删除后用例内显式 await 补齐
- no-floating-promises 缺省 `void` 意图标注；确有等待必要时改 await 并披露
- 零 `as any`/双跳强转；expect 数量不减深度不降（批 15/16 纪律延续）；行为敏感处置逐条披露（语义等价论证）
- commit 分离：机械+低风险一 commit；行为敏感真修对单独 commit 标注
- 本机 jest 基线在册 memory（db-url 6/configuration 两套件/relay-admin env/read-skill/security-gate-install 2）——零未归因；tsc 零新增
- main 直进、git add 只加自己的文件（并行会话同在 main）、中文 commit + `Co-Authored-By: Claude Code <noreply@anthropic.com>` 尾注；禁用 git worktree/junction 对照（历史事故）

## Review Focus

1. **行为敏感 9 条处置清单**：每条处置形态+语义等价论证/豁免备案——T2 钉（spec 已列逐条坐标）
2. **删 async 调用面安全**：`.then()` 消费面核过才动——T1/T2 各自 reviewer 抽查 grep 证据
3. **断言保真对账**：expect 数量前后不减——批 16 口径复用
4. **零强转/零规则绕过**：新增 eslint-disable 仅 prisma.service :37 一处（豁免备案），其余全真修
5. **归零复现**：`npx eslint src test` 零输出——T2 收尾锚

---

### Task 1: test 面 133 条清零

**Files:**
- Modify: eslint 实况清单驱动的 test/ 下 ~30 文件（require-await 94 跨文件/no-require-imports 18/no-unused-vars 12/no-base-to-string 3/no-unnecessary-type-assertion 3/restrict-template-expressions 2/no-unused-expressions 1）
- Test: 改动文件对应套件复跑

**Interfaces:**
- Produces: test 面 eslint 零输出（T2 收尾全量复现）

- [ ] **Step 1: 实况清单**——eslint test 明细（文件×规则×行号 133 条基线）落报告
- [ ] **Step 2: 处置**（三档：机械批量（--fix 可用+逐 diff 复核）/删 async 核调用面/require 改 ESM——test 面无条件加载语义；no-unused-expressions 改 expect 显式）
- [ ] **Step 3: 验证**——`npx eslint test` 零输出 + 相关套件绿零未归因 + tsc + expect 对账
- [ ] **Step 4: Commit** `refactor: test 面 lint 归档类清零——133 条（lint 清尾批 Task 1）`

### Task 2: src 面 62 条清零+全量归零锚

**Files:**
- Modify: eslint 实况清单驱动的 src/ 下文件（prettier 37/require-await 8：display-tools 3+backup.service 4+permission.service 1/base-to-string 5：chat-runner 2+library.module 1+provider.repository 2/unused-vars 4/冗余断言 4/floating-promises 3：operation-log.interceptor 2+relay-admin main 1/require 1：**prisma.service :37 豁免备案**/redundant-type 1）
- Test: 改动 src 文件对应套件复跑

**Interfaces:**
- Consumes: T1 test 面零输出
- Produces: `npx eslint src test` 零输出（全面归零）

- [ ] **Step 1: 实况清单**——eslint src 明细（62 条基线）落报告
- [ ] **Step 2: 处置**（机械批修；9 条行为敏感逐条：prisma.service disable 备案/floating void 标注/base-to-string 收窄论证/删 async 调用面核——真修对单独 commit）
- [ ] **Step 3: 全量归零锚**——`npx eslint src test` 零输出复现 + 相关套件绿零未归因 + tsc + nest build
- [ ] **Step 4: Commit** `refactor: src 面 lint 归档类清零——server eslint 全面归零（lint 清尾批 Task 2）`（+行为敏感修对 commit 如有）

### Task 3: 批收尾

- [ ] 全量门禁复核（eslint 零输出/tsc/build/相关族套件）
- [ ] roadmap 台账注记：归档类清偿（卫生批 ⑥ 注记闭环+重排表如有行撤行）
- [ ] Commit `docs: lint 清尾批收尾——server eslint 全面归零` → final review（opus 整批审计）

## Model plan

- T1-T2 sonnet；T3 sonnet；final review opus
