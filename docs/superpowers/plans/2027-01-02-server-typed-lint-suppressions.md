# 服务端 typed-lint 豁免清偿 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `apps/tianshu-server` 的 typed-lint 豁免从「整块、不带理由、会吞掉新违规」变成「逐行、带理由、有守护」——被豁免的违规从 512 条降到 33 条（执行期：Task 6 起为 32——`querySqlite` 那条 `require-await` 豁免随按需加载失效删除）。

**Architecture:** 三个根因各在源头解决——删掉遮住真实类型的过期 `any` 声明（`vendor-decls.d.ts`）；测试面的两条 mock 惯用法规则在 eslint 配置里对 `test/**` 关掉；余下的逐条处理（能等价改写的真修，确属接口 / 镜像形态的改成带理由的单行豁免）。最后一个读源码文本的守护测试禁止整块豁免，lint 对告警零容忍。不引入棘轮机制，不动 lock，不动镜像孪生文件的代码行。（执行期订正：服务端声明自己 import 到的包、锁动一个条目；`db-client` 两端孪生同步一处运行时修复；镜像启动路径的两处存量阻塞随批修掉——见 Global Constraints 与 spec §5.8。）

**Tech Stack:** ESLint 9（`typescript-eslint` recommendedTypeChecked，flat config `eslint.config.mjs`）、Jest 29 + ts-jest、tsc。

**Spec:** docs/superpowers/specs/2027-01-02-server-typed-lint-suppressions-design.md（代号 LD，台账 P2-2）

## Global Constraints

- 代号 **LD**；说明性代码注释首次引入时带主题词（如「LD 批（typed-lint 豁免清偿，台账 P2-2）」）。**豁免指令行本身不带主题词**（执行期订正，Ruling 11）：`-- 理由` 写「为什么这个形态是有意的、动它会破坏什么」的事实即可。
- 豁免指令的统一格式：`// eslint-disable-next-line <规则>[, <规则>] -- <理由>`（或 `/* eslint-disable-next-line … -- 理由 */`），写在被豁免行的上一行、函数文档注释之后。**禁止**文件级 / 块级 / 裸 `eslint-disable`，禁止 `eslint-enable`。
- **不动镜像孪生文件的代码行**：`src/core/graph/db-client.ts`、`doc-extract.ts`、`checkpoint-store.ts`、`src/modules/automation/automation-scheduler.ts`、`src/core/tools/abort-race.ts` 只改注释行；`graph-executor.ts` 只改三个恒等 port 与注释。**（执行期开口，Ruling 13）**唯一的例外在 Task 6：两端 `db-client.ts` 同步把 SQLite 驱动改成按需加载（spec §5.8，为的是服务端镜像能启动）——除这一处外仍不动代码行。
- 桌面端零改动（Task 6 的孪生同步除外）；不给服务端 `package.json` 加依赖、不动 `package-lock.json`、不跑 `npm install`——**唯一的例外是 Task 1 修复轮（Ruling 6）、Task 5（Ruling 7）与 Task 6（Ruling 14：撤掉只为死导入存在的 `@types/express`，同一条命令、同一套核对）**：服务端声明自己 import 到的包（Task 1 修复轮是九个类型依赖进 `devDependencies`——五个驱动、`@types/better-sqlite3`，以及不自带类型的三个驱动的 `@types/pg` / `@types/oracledb` / `@types/mssql`；Task 5 是守护测试点名的两处），锁文件经一次 `npm install --package-lock-only --ignore-scripts --no-audit --no-fund --prefer-offline` 重新生成，改动面必须恰是锁里 `apps/tianshu-server` 一个条目（结构差异用 `C:/Users/38099/AppData/Local/Temp/tianshu-p2debt/ld-scratch-check.cjs lockdiff <旧> <新>` 核对）。不 `npm install` / `npm ci` 真装。
- `test/**` 只关两条规则：`@typescript-eslint/require-await`、`@typescript-eslint/unbound-method`；其余规则的严重级不变。
- 豁免理由写事实（为什么这个形态是有意的、动它会破坏什么），不写「lint 要求」这类空话。
- 新代码遵循 CLAUDE.md：服务端单引号、分号、prettier 单引号 + `trailingComma=all`；文件名 kebab-case；对动过的文件跑 prettier + eslint。
- 在仓库根执行命令；**直接在 `main` 上提交、不切功能分支、`git add` 按路径、不推送**。不要 `git pull` / `git fetch`。`rm -rf` 不可用（要删用 `git rm` 或 `rm -r <绝对路径>`）。查带引号的字符串用 Grep 工具或 `/usr/bin/grep`（裸 `grep` 被 rtk 接管）。本仓的服务端文件可以用 Read（它的 CLAUDE.md 只在首次读时进上下文）。
- 真模型一次都不调；不打印任何密钥；不动用户的真实数据库与 `%LOCALAPPDATA%\Temp\tianshu-uitest-e2e-chromium`。

## Review Focus

1. **豁免指令的 `--` 后面只有空白（理由为空）**：守护测试必须报——不能让「带 `--`」变成走过场。钉在 Task 4 的夹具用例。
2. **指令写了 `-next-line` 但没列规则名**（`// eslint-disable-next-line -- 理由`）：它豁免该行全部规则，等同整行关闭，守护测试必须报。钉在 Task 4。
3. **块注释形态的单行豁免**（`/* eslint-disable-next-line no-base-to-string -- 断言面 */`）：是合规形态，守护测试不能误伤。钉在 Task 4。
4. **守护测试扫错目录**（路径写错 → 零文件 → 空过）：真实目录树那条断言必须同时断言扫到的文件数下限。钉在 Task 4。
5. **恒等 port 改写后不再返回 Promise**（手滑写成同步返回对象）：类型上 `GraphExecutorPorts` 要求 Promise，`tsc` 会拦；行为上由既有的图执行器 spec 覆盖——Task 3 的验证步骤点名跑它们。
6. **类型包在某个环境缺席**（比如有人改了 Docker 构建的安装方式）：`tsc` 应当以 TS7016 / TS2307 大声失败，而不是悄悄回到 `any`。**执行期订正（Task 1 评审的 Critical）**：这个失败模式在本批第一次提交时就真的发生了——Docker builder 的工作区集不含桌面端，服务端靠桌面端依赖提升才解析得到的五个驱动在镜像里装不到，而本机与 CI 的工作区齐全、`tsc` / eslint / jest 全绿。本机验不了 Docker 构建，列人眼；能钉的是两样——Task 1 修复轮用真实的清单与锁复刻 builder 布局做 `npm ci --dry-run`（驱动的在场情况），Task 5 的幽灵依赖守护测试让「服务端 import 了没声明的包」在本机 jest 里就红。
7. **声明了包、没声明它的类型**：`oracledb` / `mssql` / `pg` 不自带类型声明，类型在只有桌面端声明的 `@types/oracledb` / `@types/mssql` / `@types/pg` 里——只按包名查声明的守护看不见这一层，镜像里这三个驱动从显式 `any` 变成隐式 `any`、照样不报（Task 1 修复轮 1 的复审抓出）。钉在 Task 5：解析到的声明所属的包必须也由服务端声明，夹具与真实目录树各一条。
8. **镜像启动路径**（执行期追加）：启动时同步加载的模块静态 import 了不随镜像安装的包（sqlite 驱动），或被打进 bundle、却按自己安装目录找文件的包（`playwright-core`）——本机与 CI 全绿、容器启动即崩（2026-11-25 / 2026-11-29 起的两处存量阻塞，控制者按镜像层级模拟复现）。期望：容器能启动到监听；驱动缺席时只是对应节点报 db 系失败码。钉在 Task 6（驱动缺席三条用例 + 守护第四条规则 + Dockerfile 白名单与守护常量互检）与 Task 7（`playwright-core` 必须留在 `external` 的钉）；真 Docker 列人眼。

---

### Task 1: 类型根因——删过期的 `any` 声明

**Files:**
- Delete: `apps/tianshu-server/src/core/graph/vendor-decls.d.ts`
- Modify（只改注释行）: `apps/tianshu-server/src/core/graph/db-client.ts`、`apps/tianshu-server/src/core/graph/doc-extract.ts`、`apps/tianshu-server/src/core/graph/checkpoint-store.ts`
- Modify: `apps/tianshu-server/test/core/chat-checkpoint.spec.ts`、`chat-resume.spec.ts`、`chat-resume-degrade.spec.ts`、`graph-checkpoint-store.spec.ts`、`apps/tianshu-server/test/modules/session-resume.spec.ts`
- Modify: `packages/tianshu-core/scripts/drift-manifest.json`（`graph-db-client` 条目的 note 一句）

**Interfaces:**
- Consumes: 无（首个任务）。
- Produces: 十个 vendor 模块在服务端的类型程序里是真实类型（后续任务依赖「`src/core/graph` 不再有 `no-unsafe-*` 违规」这一事实）。

- [ ] **Step 1: 记下基线**

Run（仓库根）:

```bash
cd apps/tianshu-server && npx eslint "{src,test}/**/*.ts" --no-inline-config --format json -o "C:/Users/38099/AppData/Local/Temp/tianshu-p2debt/ld-measure.json" && node -e "const r=require('C:/Users/38099/AppData/Local/Temp/tianshu-p2debt/ld-measure.json');console.log(r.reduce((n,f)=>n+f.messages.length,0))"
```

Expected: `512`（控制者 2027-01-02 的测量；不同即为环境差异，先停下报告）。

- [ ] **Step 2: 删声明，看测试红**

```bash
cd /d/workspace/Tianshu && git rm -q apps/tianshu-server/src/core/graph/vendor-decls.d.ts
cd apps/tianshu-server && npx tsc --noEmit -p tsconfig.json
```

Expected: 恰 5 个错误、全是 `TS2339: Property 'c' does not exist on type '{}'`——`test/core/chat-checkpoint.spec.ts`、`test/core/chat-resume.spec.ts`（两处）、`test/core/graph-checkpoint-store.spec.ts`、`test/modules/session-resume.spec.ts`。`src` 零错误（真实类型下 `stmt.get()` 返回 `unknown`，原先的 `!` 帮不上忙）。

- [ ] **Step 3: 修五处断言**

五处都是 `db.prepare('SELECT COUNT(*) AS c …').get(threadId)!.c` 这类写法：把 `!` 换成 `as { c: number }`（先取到行再断言，保持断言语义不变）。不改变量名、不动其它断言。

- [ ] **Step 4: 镜像三件套——撤整块豁免、改写备案注释、留逐行豁免**

- `db-client.ts`：删除文件头四行 `/* eslint-disable … */`；把开头「eslint 并检适配（GA-T4 备案…）」那段注释改成事实——两三行即可：驱动的真实类型来自根安装（lock 全量，Docker builder 也是全量 `npm ci`），LD 批起没有 `vendor-decls` 的 `any` 声明，不需要整文件豁免。在 `async function querySqlite(` 的上一行（它的文档注释之后）加：

  ```ts
  // eslint-disable-next-line @typescript-eslint/require-await -- 与桌面同名文件逐行同构（漂移对 graph-db-client）：调用面 await 形态保持，函数体全同步
  ```

- `doc-extract.ts`：删除文件头四行 `/* eslint-disable … */`，备案注释同样改成事实。删完这个文件零违规，不需要逐行豁免。
- `checkpoint-store.ts`：删除文件头 `import` 之前那段「eslint 并检适配（GA-T4 备案先例…）」注释与其下四行文件级 `/* eslint-disable … */`，换成两行事实（驱动的真实类型来自根安装；LD 批起没有 `vendor-decls` 的 `any` 声明）；头注释其余部分不动（这个文件的懒加载与降级逻辑不动）。`chatThreadLastCheckpointAt` 上方那条指令把理由并进去：

  ```ts
  // eslint-disable-next-line @typescript-eslint/require-await -- 签名与桌面同名函数族逐行同构，消费面 await 形态保持；函数体全同步
  ```

  `loadSaverModules` 里 `const Database = require(…)`、`const { SqliteSaver } = require(…)`、`saverModules = { Database, SqliteSaver };` 三行各加一条逐行豁免：前两行

  ```ts
  // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-assignment -- 同步懒加载：缺依赖时由 catch 降级；本文件是漂移清单里的永久分叉，不为类型收窄动代码行
  ```

  第三行

  ```ts
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- 承接上两行的 any 值，按 SaverModules 的结构类型落位
  ```

- `packages/tianshu-core/scripts/drift-manifest.json`：`graph-db-client` 条目 note 里的「九驱动未装走 vendor-decls 懒加载」改成「九驱动未装、懒加载；类型来自根安装（LD 批起无 vendor-decls）」。

- [ ] **Step 5: 测试里因真实类型而失效的整块豁免撤掉**

- `test/core/chat-checkpoint.spec.ts`、`test/core/chat-resume-degrade.spec.ts`：三条 `/* eslint-disable @typescript-eslint/no-unsafe-* */` 全删，连同上方解释它们的注释句（若有）。
- `test/core/chat-resume.spec.ts`、`test/modules/session-resume.spec.ts`、`test/core/graph-checkpoint-store.spec.ts`：三条 `no-unsafe-*` 整块豁免删掉（`graph-checkpoint-store.spec.ts` 的 `require-await` 那一行留给 Task 2），解释它们的注释句同步删。
- `chat-resume.spec.ts` 与 `session-resume.spec.ts` 里 `interruptedAt: expect.any(String),` 各剩一条 `no-unsafe-assignment`（jest 非对称匹配器类型是 `any`），在该行上方加：

  ```ts
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- jest 非对称匹配器的类型是 any
  ```

- `test/core/chat-approval-resume.spec.ts` 本任务不动（它的两条整块豁免要等 Task 4 的真修）。

- [ ] **Step 6: 验证**

```bash
cd /d/workspace/Tianshu/apps/tianshu-server
npx tsc --noEmit -p tsconfig.json                       # exit 0
npx jest test/core/chat-checkpoint.spec.ts test/core/chat-resume.spec.ts test/core/chat-resume-degrade.spec.ts test/core/graph-checkpoint-store.spec.ts test/core/chat-approval-resume.spec.ts test/modules/session-resume.spec.ts
npx eslint "{src,test}/**/*.ts" --format json -o "C:/Users/38099/AppData/Local/Temp/tianshu-p2debt/ld-t1.json" && node -e "const r=require('C:/Users/38099/AppData/Local/Temp/tianshu-p2debt/ld-t1.json');let e=0,w=0;for(const f of r)for(const m of f.messages)m.severity===2?e++:w++;console.log('error',e,'warn',w)"
```

Expected: jest 全过；eslint `error 0 warn 0`（没有任何「未使用的指令」）。再跑 Step 1 的测量：Expected `229`。

- [ ] **Step 7: 对动过的文件跑 prettier + eslint，提交**

```bash
cd /d/workspace/Tianshu/apps/tianshu-server && npx prettier --check src/core/graph/db-client.ts src/core/graph/doc-extract.ts src/core/graph/checkpoint-store.ts test/core/chat-checkpoint.spec.ts test/core/chat-resume.spec.ts test/core/chat-resume-degrade.spec.ts test/core/graph-checkpoint-store.spec.ts test/modules/session-resume.spec.ts
cd /d/workspace/Tianshu && npm run check:drift
git add apps/tianshu-server/src/core/graph/vendor-decls.d.ts apps/tianshu-server/src/core/graph/db-client.ts apps/tianshu-server/src/core/graph/doc-extract.ts apps/tianshu-server/src/core/graph/checkpoint-store.ts apps/tianshu-server/test/core/chat-checkpoint.spec.ts apps/tianshu-server/test/core/chat-resume.spec.ts apps/tianshu-server/test/core/chat-resume-degrade.spec.ts apps/tianshu-server/test/core/graph-checkpoint-store.spec.ts apps/tianshu-server/test/modules/session-resume.spec.ts packages/tianshu-core/scripts/drift-manifest.json
git commit -m "fix(server): 删除过期的 vendor-decls any 声明——图编排镜像代码用回真实类型（LD 批，台账 P2-2）"
```

Expected: `check:drift` 只有既有的 `graph-repository` 一条告警（`graph-db-client` / `graph-doc-extract` 0、`graph-checkpoint-store` 131 不变——归一化剥注释）。

- [ ] **Step 8（修复轮 1——任务评审的 Critical：上面的前提「Docker builder 也装得到这些类型」是错的）**

事实：builder 只拷四份清单（`Dockerfile:11-14`、`Dockerfile.relay:24-27`），根 `.dockerignore:9` 把 `apps/tianshu-desktop` 挡在外；锁里 `mysql2` / `oracledb` / `mssql` / `pdf-parse` / `mammoth` / `@types/better-sqlite3` 都是 `dev` 且只有桌面端声明——镜像里装不到，`vendor-decls.d.ts` 是 `nest build` 解析得过它们类型的唯一机制。修法（Ruling 6）：服务端自己声明。

- `apps/tianshu-server/package.json` 的 `devDependencies` 按字母序加九行（修复轮 1 六行、修复轮 2 三行——`oracledb` / `mssql` / `pg` 不自带类型，类型在只有桌面端声明的 `@types/*` 里，Review Focus 7）：`"@types/better-sqlite3": "^9.6.0"`、`"@types/mssql": "^12.3.0"`、`"@types/oracledb": "^7.0.3"`、`"@types/pg": "^8.23.1"`、`"mammoth": "^1.13.0"`、`"mssql": "^12.7.3"`、`"mysql2": "^3.24.5"`、`"oracledb": "^7.0.1"`、`"pdf-parse": "^2.4.5"`。
- 仓库根跑 Global Constraints 里那一条 `npm install --package-lock-only …`；锁的结构差异恰是 `apps/tianshu-server` 一个条目、九行 `devDependencies`。
- 注释订正成事实：三份镜像文件的头注释与 `db-client.ts:7-8` / `doc-extract.ts:8-9` / `checkpoint-store.ts:46-49`（F-5 备案）、`scripts/build-bundle.mjs:52-56`、两个 Dockerfile 的 COPY 段之后各加一段（builder 的工作区集、服务端 import 到的包必须自己声明）、`drift-manifest.json` 的 note。
- 验证同 Step 6（测量值仍 229），外加镜像构建面的取证：用提交后的真实清单与锁复刻 builder 布局 `npm ci --dry-run --ignore-scripts --json` → `exit=0`、`additions: 1201`、九个模块 `INSTALLED`；完整工作区布局 → `exit=0`、`additions: 2573`。
- 提交两个：`fix(server): 图编排驱动的类型依赖由服务端自己声明——Docker builder 不再依赖 vendor-decls（LD 批 Task 1 修复轮，台账 P2-2）`、`fix(server): 图编排驱动的 @types 由服务端自己声明——镜像构建对 pg/oracledb/mssql 做真实的类型检查（LD 批 Task 1 修复轮 2，台账 P2-2）`。

---

### Task 2: 测试面规则口径 + lint 对告警零容忍

**Files:**
- Modify: `apps/tianshu-server/eslint.config.mjs`、`apps/tianshu-server/package.json`（`lint` 脚本）、`.github/workflows/ci.yml`（服务端 lint 步骤与其上方注释）
- Modify（只改注释行）: `apps/tianshu-server/test/core/tool-gate-hooks.spec.ts`、`test/team/uitest-browser-supply.spec.ts`、`test/team/uitest-executor.service.spec.ts`、`test/automation/uitest-batch.spec.ts`、`test/team/uitest-run.controller.spec.ts`、`test/core/graph-checkpoint-store.spec.ts`、`test/core/chat-hooks.spec.ts`

**Interfaces:**
- Consumes: Task 1 的结果（`graph-checkpoint-store.spec.ts` 的三条 `no-unsafe-*` 整块豁免已撤）。
- Produces: `test/**/*.ts` 下 `require-await` / `unbound-method` 不再报告（Task 3 / 4 不必为这两条规则在测试里留豁免）；`npm run lint` 与 CI 的服务端 lint 在有告警时退出非零。

- [ ] **Step 1: 先撤整块豁免，看红**

六份 spec 里 `require-await` / `unbound-method` 的文件级 `/* eslint-disable … */` 连同上方「照 … 先例文件级熄灭」的说明句一并删除：`tool-gate-hooks.spec.ts`（两行）、`uitest-browser-supply.spec.ts`、`uitest-executor.service.spec.ts`、`uitest-batch.spec.ts`、`uitest-run.controller.spec.ts`、`graph-checkpoint-store.spec.ts`（一行）。`chat-hooks.spec.ts` 那条 `// eslint-disable-next-line @typescript-eslint/no-unused-vars, @typescript-eslint/require-await -- …` 去掉 `, @typescript-eslint/require-await`，理由相应改成只说 `no-unused-vars`。

Run: `cd /d/workspace/Tianshu/apps/tianshu-server && npx eslint "{src,test}/**/*.ts" --format json -o "C:/Users/38099/AppData/Local/Temp/tianshu-p2debt/ld-t2-red.json" && node -e "const r=require('C:/Users/38099/AppData/Local/Temp/tianshu-p2debt/ld-t2-red.json');const c={};for(const f of r)for(const m of f.messages)c[m.ruleId]=(c[m.ruleId]||0)+1;console.log(c)"`

Expected: 恰两类——`@typescript-eslint/require-await` 163、`@typescript-eslint/unbound-method` 26。

- [ ] **Step 2: 配置归位**

`eslint.config.mjs` 在 rules 那一段之后加一段（带注释说明为什么）：

```js
  {
    // LD 批（typed-lint 豁免清偿，台账 P2-2）：测试面两条规则关掉——
    // require-await 针对桩回调（为对齐签名写成 async 而体内无 await）、
    // unbound-method 针对 mock 断言里直接引用端口方法，在测试里只有噪音
    // （typescript-eslint 说明与 eslint-plugin-testing-library 推荐配置
    // 同款处理）。原先六份 spec 各自的文件级豁免由此撤掉。
    files: ['test/**/*.ts'],
    rules: {
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/unbound-method': 'off',
    },
  },
```

- [ ] **Step 3: 告警零容忍**

- `apps/tianshu-server/package.json`：`"lint": "eslint \"{src,apps,libs,test}/**/*.ts\" --fix --max-warnings 0"`。
- `.github/workflows/ci.yml`：服务端 job 的 lint 步骤改成 `run: npx eslint "{src,test}/**/*.ts" --max-warnings 0`；上方注释里的「另 353 条 eslint-disable 压制消息入册 P2-2 另批清偿。」改成一句现状（LD 批清偿：豁免逐行带理由、守护测试 `test/lint-directives.spec.ts`；实测曾涨到 512 条）——其余注释不动。

- [ ] **Step 4: 验证**

```bash
cd /d/workspace/Tianshu/apps/tianshu-server
npx eslint "{src,test}/**/*.ts" --max-warnings 0; echo "exit=$?"     # exit=0，输出空
npx tsc --noEmit -p tsconfig.json
npx jest test/core/tool-gate-hooks.spec.ts test/team/uitest-browser-supply.spec.ts test/team/uitest-executor.service.spec.ts test/automation/uitest-batch.spec.ts test/team/uitest-run.controller.spec.ts test/core/graph-checkpoint-store.spec.ts test/core/chat-hooks.spec.ts
```

Expected: lint exit 0；jest 全过。再跑 Task 1 Step 1 的测量（输出文件换名 `ld-t2.json`）：Expected `40`。

- [ ] **Step 5: 证明零容忍确实生效（一次性，不进库）**

在 `src/commons/database/prisma.service.ts` 末尾临时加一行 `export const ldProbe = JSON.parse('1');`（`JSON.parse` 返回 `any`，`no-unsafe-assignment` 是 warn 级规则）。Run: `cd /d/workspace/Tianshu/apps/tianshu-server && npx eslint src/commons/database/prisma.service.ts --max-warnings 0; echo "exit=$?"`。Expected: 报一条 `no-unsafe-assignment` 告警、`exit=1`（没有 `--max-warnings 0` 时同样的输出是 `exit=0`）。随后 `git checkout -- src/commons/database/prisma.service.ts` 还原，并 `git status --short` 确认该文件不在改动里。

- [ ] **Step 6: 提交**

```bash
cd /d/workspace/Tianshu/apps/tianshu-server && npx prettier --check eslint.config.mjs package.json test/core/tool-gate-hooks.spec.ts test/team/uitest-browser-supply.spec.ts test/team/uitest-executor.service.spec.ts test/automation/uitest-batch.spec.ts test/team/uitest-run.controller.spec.ts test/core/graph-checkpoint-store.spec.ts test/core/chat-hooks.spec.ts
cd /d/workspace/Tianshu && git add apps/tianshu-server/eslint.config.mjs apps/tianshu-server/package.json .github/workflows/ci.yml apps/tianshu-server/test/core/tool-gate-hooks.spec.ts apps/tianshu-server/test/team/uitest-browser-supply.spec.ts apps/tianshu-server/test/team/uitest-executor.service.spec.ts apps/tianshu-server/test/automation/uitest-batch.spec.ts apps/tianshu-server/test/team/uitest-run.controller.spec.ts apps/tianshu-server/test/core/graph-checkpoint-store.spec.ts apps/tianshu-server/test/core/chat-hooks.spec.ts
git commit -m "chore(server): 测试面 require-await / unbound-method 口径归位 + lint 对告警零容忍（LD 批，台账 P2-2）"
```

---

### Task 3: 生产代码——恒等 port 等价改写 + 逐行带理由豁免

**Files:**
- Modify: `apps/tianshu-server/src/core/graph/graph-executor.ts`（文件头、`ports` 的三个成员、`collectTools`）
- Modify（只改注释行）: `apps/tianshu-server/src/modules/automation/automation-scheduler.ts`、`apps/tianshu-server/src/modules/backup/backup.service.ts`、`apps/tianshu-server/src/commons/database/prisma.service.ts`、`apps/tianshu-server/src/core/tools/abort-race.ts`

**Interfaces:**
- Consumes: Task 2 的配置（测试面规则已归位）。
- Produces: `src/**` 里除 `chat-approval-resume.spec.ts`（测试，Task 4）之外，所有豁免都是逐行带理由的。

- [ ] **Step 1: `graph-executor.ts`——撤整块豁免，看红**

删除文件头四行（`// eslint 备案（GA-T4 先例延续）…` 三行与 `/* eslint-disable @typescript-eslint/require-await */`）。Run: `cd /d/workspace/Tianshu/apps/tianshu-server && npx eslint src/core/graph/graph-executor.ts`。Expected: 4 条 `require-await`（`openProviderSecrets`、`resolveDataSource`、`collectTools`、`requestApproval`）。

- [ ] **Step 2: 三个恒等 port 等价改写**

```ts
openProviderSecrets: (row) => Promise.resolve({ apiKey: row.apiKey ?? undefined, extraHeaders: row.extraHeaders ?? undefined }),
resolveDataSource: () => Promise.resolve(null),
requestApproval: () => Promise.resolve(full),
```

（保持原有的注释与对象字面量排版，prettier 定形；语义与 `async` 形态逐点等价——返回一个兑现的 Promise。）

- [ ] **Step 3: `collectTools` 留逐行豁免**

在 `export async function collectTools(` 的上一行（它的文档注释之后）加：

```ts
// eslint-disable-next-line @typescript-eslint/require-await -- 端口契约要求返回 Promise（GraphExecutorPorts.collectTools）；函数体同步，去掉 async 会改掉导出的返回类型
```

（执行期订正，Ruling 12：首版理由的后半句是「去掉 async 会把同步抛错变成调用方躲不开的异常」——Task 3 的评审核过三个调用方都在 async 函数里直接 `await`，同步抛与 rejection 对它们不可区分；真正的约束是端口契约的返回类型。）

文件头被删的那段「eslint 备案」不必另写替代——三个 port 现在是真 Promise，无需备案。

- [ ] **Step 4: `automation-scheduler.ts`**

删除文件头 `/* lint 并检适配（GA-T5 备案…）*/` 那四行；三处 `await this.launch(…)` 语句的上一行各加：

```ts
// eslint-disable-next-line @typescript-eslint/await-thenable -- launch 是 fire 语义（返回 void）；await 形态与桌面孪生逐行同构
```

- [ ] **Step 5: 已有理由并进指令行（只动注释）**

- `backup.service.ts` 三处 `// eslint-disable-next-line @typescript-eslint/require-await`：行尾各加 `-- async 纯 Promise 包装：删 async 校验面改同步抛，.rejects 断言族与 Nest 过滤器的拒绝语义会变`（上方多行注释保留）。
- `prisma.service.ts`：行尾加 `-- 动态 require：生成物缺席时编译期不解析才能降级`。
- `abort-race.ts`：给那条 `prefer-promise-reject-errors` 指令加理由——读上方注释后如实概括（孪生对 `agent-abort-race` 容差 0，只补理由文本）。

- [ ] **Step 6: 验证**

```bash
cd /d/workspace/Tianshu/apps/tianshu-server
npx tsc --noEmit -p tsconfig.json
npx eslint "{src,test}/**/*.ts" --max-warnings 0; echo "exit=$?"
npx jest test/core/graph-executor.spec.ts test/core/graph-executor-steps.spec.ts test/core/automation-tool-permission.spec.ts test/modules/automation-scheduler.spec.ts test/modules/backup.spec.ts
```

Expected: tsc 0；lint exit 0；jest 全过。测量（`ld-t3.json`）：Expected `37`。

- [ ] **Step 7: 提交**

```bash
cd /d/workspace/Tianshu/apps/tianshu-server && npx prettier --check src/core/graph/graph-executor.ts src/modules/automation/automation-scheduler.ts src/modules/backup/backup.service.ts src/commons/database/prisma.service.ts src/core/tools/abort-race.ts
cd /d/workspace/Tianshu && npm run check:drift
git add apps/tianshu-server/src/core/graph/graph-executor.ts apps/tianshu-server/src/modules/automation/automation-scheduler.ts apps/tianshu-server/src/modules/backup/backup.service.ts apps/tianshu-server/src/commons/database/prisma.service.ts apps/tianshu-server/src/core/tools/abort-race.ts
git commit -m "refactor(server): 图执行器恒等 port 等价改写 + 生产代码的逐行带理由豁免（LD 批，台账 P2-2）"
```

Expected: `check:drift` 各对基线不变。

---

### Task 4: 测试里的真修 + 豁免指令守护测试

**Files:**
- Modify: `apps/tianshu-server/test/core/chat-approval-resume.spec.ts`、`test/core/chat-hooks.spec.ts`、`test/helpers/scripted-chat-model.ts`、`apps/tianshu-server/test/modules/automation-scheduler.spec.ts`（一条指令的理由）
- Create: `apps/tianshu-server/test/helpers/source-files.ts`、`apps/tianshu-server/test/helpers/lint-directives.ts`、`apps/tianshu-server/test/lint-directives.spec.ts`

**Interfaces:**
- Consumes: Task 1–3 之后全仓的豁免形态。
- Produces: `listSourceFiles(roots: string[], skipFiles?: string[]): string[]`（`test/helpers/source-files.ts`：递归列出 `roots` 下的 `.ts` / `.mts` / `.cts`，跳过名为 `generated`、`node_modules`、`dist` 的目录与 `skipFiles` 里的文件，返回排序后的绝对路径——读源码文本的守护测试共用，Task 5 的幽灵依赖守护也从这里拿文件清单）；`findOffendingDirectives(source: string, file: string): DirectiveOffence[]` 与 `scanLintDirectives(roots: string[], skipFiles: string[]): { offences: DirectiveOffence[]; scanned: number }`（`DirectiveOffence = { file: string; line: number; text: string; reason: string }`）；CI 的 jest 步骤此后守住「豁免逐行带理由」。

- [ ] **Step 1: 写守护测试（夹具用例先红）**

`test/lint-directives.spec.ts`（从 `./helpers/lint-directives` 导入两个函数），夹具用例逐条断言 `findOffendingDirectives(fixture, 'f.ts')`：

1. `// eslint-disable-next-line @typescript-eslint/require-await -- 镜像形态` → `[]`
2. `/* eslint-disable-next-line no-base-to-string -- 断言面 */` → `[]`
3. `// eslint-disable-line prefer-const -- 先占位后改写` → `[]`
4. `/* eslint-disable @typescript-eslint/no-unsafe-call */` → 一条，`reason` 含「块级」
5. `// eslint-disable-next-line @typescript-eslint/require-await` → 一条，含「理由」
6. `// eslint-disable-next-line @typescript-eslint/require-await -- ` → 一条，含「理由」（Review Focus 1）
7. `// eslint-disable-next-line  -- 理由` → 一条，含「规则」（Review Focus 2）
8. `// eslint-disable` → 一条
9. `/* eslint-enable @typescript-eslint/no-unsafe-call */` → 一条，含「eslint-enable」
10. 同一行两条指令（一条合规、一条无理由）→ 恰一条，`line` 是那一行
11. 一条指令列两条规则（`a/b, c-d -- 理由`）→ `[]`
12. 文档注释里的文字（` * 豁免写法见 eslint-disable-next-line`）→ `[]`（前面没有 `//` 或 `/*` 紧贴，不算指令）

真实目录树那条（Review Focus 4）：

```ts
it('真实目录树：src 与 test 下没有整块豁免、每条指令都带理由', () => {
  const result = scanLintDirectives([SRC, TEST], SKIP_FILES);
  expect(result.scanned).toBeGreaterThan(500);
  expect(result.offences).toEqual([]);
});
```

`SRC` / `TEST` 用 `path.resolve(__dirname, '..', '..', 'src')` / `'..'`（jest 的 `rootDir` 是 `test`，别依赖 `cwd`）；`SKIP_FILES` 是守护测试自己与助手模块的绝对路径（夹具里有非法样例字符串）；扫描跳过名为 `generated`、`node_modules`、`dist` 的目录，只看 `.ts` / `.mts` / `.cts`。

Run: `cd /d/workspace/Tianshu/apps/tianshu-server && npx jest test/lint-directives.spec.ts`

Expected: FAIL——`Cannot find module './helpers/lint-directives'`。

- [ ] **Step 2: 实现助手**

`test/helpers/source-files.ts`：`listSourceFiles`——纯函数，`readdirSync(dir, { withFileTypes: true })` 递归、同步读取（守护测试不需要异步），目录不存在时抛带路径的错误（Review Focus 4：路径写错要大声失败，不能静默返回空）。

`test/helpers/lint-directives.ts`：纯函数，逐行扫描（`scanLintDirectives` 的文件清单来自 `listSourceFiles`）。每行里找 `//` 或 `/*`（后可跟空白）紧贴 `eslint-disable` 的出现处；块注释取到 `*/` 为止，行注释取到行尾。`eslint-disable` 之后必须是 `-next-line` 或 `-line`，否则报「块级 / 文件级豁免」；余下部分以 `--` 一分为二：前半按逗号拆规则名，至少一条且每条匹配 `^[A-Za-z@][\w@/-]*$`，否则报「没有规则名」；后半去空白后非空，否则报「没有理由」。行内任何 `eslint-enable` 都报。多个函数各不超过 20 行。

Run: 同 Step 1。Expected: 夹具用例全过；真实目录树那条此时**应当也过**（Task 1–3 已把整块豁免清完——若它报了 `chat-approval-resume.spec.ts`，是 Step 3 还没做，先做 Step 3 再回来）。

- [ ] **Step 3: `chat-approval-resume.spec.ts` 真修**

删除文件头两条 `/* eslint-disable … */`。Run: `npx eslint test/core/chat-approval-resume.spec.ts --max-warnings 0`。Expected: 4 条 `no-unsafe-assignment` / `no-unsafe-member-access`。改写：`JSON.parse(messages[0].blocks)` → `JSON.parse(messages[0].blocks) as unknown`（进 `toEqual` 的数组字面量）；`continuationChunks.find(…) as any` → 用 `chunk.type === 'error'` 做类型收窄（类型谓词或 `Extract<ChatStreamChunk, { type: 'error' }>`，读 `ChatStreamChunk` 的定义后选能用的一种），去掉 `as any`。Run: 同上 → exit 0；`npx jest test/core/chat-approval-resume.spec.ts` 全过。

- [ ] **Step 4: 补齐缺理由的指令**

- `chat-hooks.spec.ts` 三条 `// eslint-disable-next-line prefer-const`：读代码后各补一条如实的 `-- 理由`。
- `test/helpers/scripted-chat-model.ts` 的 `only-throw-error` 指令：行尾加 `-- 原样抛出以保留 statusCode 等载荷（错误路径用例断言形状）`。
- `test/modules/automation-scheduler.spec.ts` 那条 `no-unsafe-assignment` 指令：行尾加 `-- jest 非对称匹配器的类型是 any`（理由现在只在上方注释里）。

- [ ] **Step 5: 验证**

```bash
cd /d/workspace/Tianshu/apps/tianshu-server
npx tsc --noEmit -p tsconfig.json
npx eslint "{src,test}/**/*.ts" --max-warnings 0; echo "exit=$?"
npx jest test/lint-directives.spec.ts test/core/chat-approval-resume.spec.ts test/core/chat-hooks.spec.ts
```

Expected: 全过。测量（`ld-t4.json`）：Expected `33`。

- [ ] **Step 6: 提交**

```bash
cd /d/workspace/Tianshu/apps/tianshu-server && npx prettier --check test/lint-directives.spec.ts test/helpers/lint-directives.ts test/helpers/source-files.ts test/core/chat-approval-resume.spec.ts test/core/chat-hooks.spec.ts test/helpers/scripted-chat-model.ts test/modules/automation-scheduler.spec.ts
cd /d/workspace/Tianshu && git add apps/tianshu-server/test/lint-directives.spec.ts apps/tianshu-server/test/helpers/lint-directives.ts apps/tianshu-server/test/helpers/source-files.ts apps/tianshu-server/test/core/chat-approval-resume.spec.ts apps/tianshu-server/test/core/chat-hooks.spec.ts apps/tianshu-server/test/helpers/scripted-chat-model.ts apps/tianshu-server/test/modules/automation-scheduler.spec.ts
git commit -m "test(server): 审批续流 spec 去 any + 豁免指令守护测试（LD 批，台账 P2-2）"
```

---

### Task 5: 幽灵依赖守护测试——服务端 import 到的包（与它的类型）必须由服务端自己声明

**Files:**
- Create: `apps/tianshu-server/test/helpers/import-specifiers.ts`、`apps/tianshu-server/test/helpers/declaration-providers.ts`、`apps/tianshu-server/test/declared-imports.spec.ts`
- Modify: `apps/tianshu-server/package.json`（`dependencies` 加 `better-sqlite3`、`devDependencies` 加 `@types/express` 与 `@types/qs`）、`package-lock.json`（Global Constraints 里那一条命令重新生成）
- Modify: `apps/tianshu-server/src/modules/operationlog/operation-log.controller.ts:2`（`import { Response }` → `import type { Response }`——一行；`Response` 只作类型用，tsc 本来就擦除这条 import，零运行时变化）
- Modify（只改注释）: `apps/tianshu-server/scripts/build-bundle.mjs`（Task 1 修复轮写的那段里 `better-sqlite3` 的说法）

**Interfaces:**
- Consumes: Task 4 的 `listSourceFiles(roots, skipFiles)`。
- Produces:
  - `test/helpers/import-specifiers.ts`——`stripComments(source: string): string`、`extractImportSpecifiers(source: string): ImportSite[]`（`ImportSite = { specifier: string; typeOnly: boolean; index: number }`，`index` 是剥过注释的文本里的下标）、`packageNameOf(specifier: string): string`、`isInternalSpecifier(specifier: string): boolean`、`judgeSpecifier(specifier: string, typeOnly: boolean, declared: ReadonlySet<string>, provider: string | null): ImportVerdict | null`（`ImportVerdict = { packageName: string; reason: 'unresolved' | 'undeclared' | 'provider-undeclared' }`）、`findUndeclaredImports(source: string, declared: ReadonlySet<string>): string[]`、`scanUndeclaredImports(roots: string[], declared: ReadonlySet<string>, resolve: (specifier: string) => string | null, skipFiles?: string[]): { offences: UndeclaredImport[]; providers: string[]; scanned: number }`（`UndeclaredImport = { file: string; line: number; specifier: string; packageName: string; reason: ImportVerdict['reason'] }`；`providers` 是真实目录树里解析到的声明来源包的去重排序列表）。
  - `test/helpers/declaration-providers.ts`——`loadCompilerOptions(tsconfigPath: string): ts.CompilerOptions`、`declarationProviderOf(specifier: string, containingFile: string, options: ts.CompilerOptions): string | null`（经 `ts.resolveModuleName(specifier, containingFile, options, ts.sys)` 解析——第四个参数必须给，`baseUrl` 解析路径要用它的 `directoryExists`；解析不到回 `null`；解析到了回声明所属的包：`resolvedModule.packageId.name`，没有 `packageId`（tsconfig `paths` 映射的那类）回被解析的包名本身）。
  - CI 的 jest 步骤此后守住「服务端源码不靠幽灵依赖」。

- [ ] **Step 1: 写守护测试（夹具用例先红）**

`test/declared-imports.spec.ts`（从 `./helpers/import-specifiers` 与 `./helpers/declaration-providers` 导入）。`DECLARED = new Set(['@nestjs/common', '@scope/pkg', '@types/typed-only'])`，夹具用例逐条断言 `findUndeclaredImports(fixture, DECLARED)`：

1. `import { Injectable } from '@nestjs/common';` → `[]`
2. `import { x } from 'not-declared';` → `['not-declared']`
3. `import { x } from '@scope/pkg/sub';` → `[]`（子路径按包名归并）
4. `import { x } from '@scope/other/sub';` → `['@scope/other']`
5. `import { readFileSync } from 'node:fs';\nimport path from 'path';` → `[]`（Node 内建）
6. `import { x } from './local';\nimport { y } from '../up';` → `[]`
7. `import { OperateContext } from 'src/commons/entity/operate-context.entity';` → `[]`（tsconfig 的 `baseUrl` 别名）
8. `const m = await import('lazy-pkg');\nconst n = require('cjs-pkg');` → `['lazy-pkg', 'cjs-pkg']`
9. `import type { Shape } from 'types-only-pkg';` → `['types-only-pkg']`（类型 import 也要解析得到）
10. `import type { Response } from 'typed-only';` → `[]`（`import type` 只需要类型在：`@types/typed-only` 已声明——TypeScript 对非相对模块名先找 `@types/<名>`）
11. `import { Response } from 'typed-only';` → `['typed-only']`（值写法的 import 必须声明包本身——镜像里要装得到包；与第 10 条只差 `type` 一个词）
12. `import 'side-effect-pkg';\nexport * from 'reexport-pkg';` → 两条
13. `// import { x } from 'in-a-comment';\n/* from 'block-comment' */` → `[]`
14. `const url = 'http://x/y'; import { z } from 'after-url';` → `['after-url']`（字符串里的 `//` 不算注释）
15. `const tpl = \`it's "d"\`; import { w } from 'after-template';` → `['after-template']`
16. 同一文件两次 import 同一个未声明的包 → 去重后一条

「声明了包、没声明它的类型」（Review Focus 7）用 `judgeSpecifier` 钉（第四个参数 `typeOnly` 一律 `true`）：

17. `judgeSpecifier('typed-pkg', true, new Set(['typed-pkg']), '@types/typed-pkg')` → `{ packageName: 'typed-pkg', reason: 'provider-undeclared' }`
18. `judgeSpecifier('typed-pkg', true, new Set(['typed-pkg', '@types/typed-pkg']), '@types/typed-pkg')` → `null`
19. `judgeSpecifier('gone-pkg', true, new Set(['gone-pkg']), null)` → `reason: 'unresolved'`
20. `judgeSpecifier('typed-pkg', true, new Set(['typed-pkg']), 'typed-pkg')` → `null`

真实目录树那条：

```ts
it('真实目录树：src 下 import 到的包与它的类型都由服务端 package.json 声明', () => {
  const options = loadCompilerOptions(TSCONFIG);
  const resolve = memoizeBySpecifier((spec) => declarationProviderOf(spec, PROBE_FILE, options));
  const result = scanUndeclaredImports([SRC], declaredOfServerPackage(), resolve);
  expect(result.scanned).toBeGreaterThan(300);
  expect(result.offences.map((o) => `${relative(SRC, o.file)} ← ${o.specifier} (${o.reason})`)).toEqual([]);
  expect(result.providers).toEqual(
    expect.arrayContaining(['@types/pg', '@types/oracledb', '@types/mssql', '@types/better-sqlite3', '@types/express', '@types/qs', 'mysql2']),
  );
});
```

`SRC` 用 `path.resolve(__dirname, '..', 'src')`，`TSCONFIG` 是 `path.resolve(__dirname, '..', 'tsconfig.json')`，`PROBE_FILE` 是 `SRC` 下一个不存在的 `.ts` 路径（解析用的 containingFile，不需要在场）；`declaredOfServerPackage()` 用 `readFileSync` + `JSON.parse` 读 `apps/tianshu-server/package.json`（测试里不写 `require`——`no-require-imports` 会报），取 `dependencies` / `devDependencies` / `optionalDependencies` / `peerDependencies` 键的并集；`memoizeBySpecifier` 是 spec 里一个按说明符记结果的小 `Map`（同一说明符只解析一次）；`providers` 那条断言防止「类型来源包」规则在真实目录树上空转（七个里少任何一个都说明解析没走到 `@types`）。

Run: `cd /d/workspace/Tianshu/apps/tianshu-server && npx jest test/declared-imports.spec.ts`

Expected: FAIL——`Cannot find module './helpers/import-specifiers'`。

- [ ] **Step 2: 实现助手**

`test/helpers/import-specifiers.ts`：纯函数。`stripComments` 认字符串（单引号 / 双引号 / 模板字面量，含 `${ … }` 嵌套与反斜杠转义）——只在代码态里把 `// …` 到行尾、`/* … */` 换成等长空白（保住行号与下标）；`extractImportSpecifiers` 在剥过注释的文本上取四类出现处——`from '…'`（import / export … from；以 `import type` 开头的记 `typeOnly: true`）、`import('…')`、`require('…')`、裸 `import '…'`；`packageNameOf` 取 `@scope/name` 或首段；`isInternalSpecifier` 判相对路径、`src/` 前缀、`node:module` 的 `isBuiltin`；`judgeSpecifier` 依次判三条——`provider` 为 `null` 报 `unresolved`；声明要求不满足报 `undeclared`（值写法的 import 要包名在声明集里，`typeOnly` 的包名或 `@types/<包名>` 在即可）；`provider` 不是包名本身且不在声明集里报 `provider-undeclared`——一处出现只记最先命中的那一条；`findUndeclaredImports` 是不带解析器的入口（`provider` 按包名本身算，供夹具用）；`scanUndeclaredImports` 的文件清单来自 `listSourceFiles`，带文件与行号，并收集 `providers`。多个函数各不超过 20 行。

`test/helpers/declaration-providers.ts`：`loadCompilerOptions` 用 `ts.readConfigFile` + `ts.parseJsonConfigFileContent`（配置文件读不到或带 `errors` 时抛带路径的错误）；`declarationProviderOf` 见 Interfaces。

Run: 同 Step 1。Expected: 20 条夹具用例过；**真实目录树那条红，恰 5 处**——

- `src/core/graph/db-client.ts ← better-sqlite3 (undeclared)`（静态 import）
- `src/core/graph/checkpoint-store.ts ← better-sqlite3 (undeclared)`（`require`；同文件的 `import type` 那条不算）
- `src/modules/operationlog/operation-log.controller.ts ← express (undeclared)`
- `src/main.ts ← qs (provider-undeclared)`、`src/relay-admin/main.ts ← qs (provider-undeclared)`

数量、文件或包名对不上就停下报告。

- [ ] **Step 3: 声明这五处**

- `apps/tianshu-server/package.json`：`dependencies` 加 `"better-sqlite3": "^12.6.2"`（`adm-zip` 之后——静态 import，是运行时依赖；镜像 runner 仍不装它：runner 装的是 bundle 自己的白名单清单，而 `build-bundle.mjs` 的 `external` 数组里列着它——正是为了保持运行时惰性 require）；`devDependencies` 加 `"@types/express": "^5.0.6"`（`@types/compression` 之后）与 `"@types/qs": "^6.15.1"`（`@types/pg` 之后）——`express` 与 `qs` 都不自带类型。
- `src/modules/operationlog/operation-log.controller.ts:2`：`import { Response } from 'express';` → `import type { Response } from 'express';`。
- 仓库根跑 Global Constraints 里那一条命令；锁的结构差异恰是 `apps/tianshu-server` 一个条目、三行。
- `build-bundle.mjs` 那段注释里 `better-sqlite3` 的说法跟着改（已声明、运行时仍不随镜像）。

Run: `npx jest test/declared-imports.spec.ts`。Expected: 全过（含 `providers` 那条——`@types/express` / `@types/qs` 此时已声明）。

- [ ] **Step 4: 验证**

```bash
cd /d/workspace/Tianshu/apps/tianshu-server
npx tsc --noEmit -p tsconfig.json
npx eslint "{src,test}/**/*.ts" --max-warnings 0; echo "exit=$?"
npx jest test/declared-imports.spec.ts test/lint-directives.spec.ts
```

Expected: tsc 0；lint exit 0；jest 全过。测量（`ld-t5.json`）：Expected 仍是 `33`。镜像构建面取证同 Task 1 Step 8（builder 布局干跑 `additions: 1201`——这三个包 builder 本来就装得到）。

- [ ] **Step 5: 提交**

```bash
cd /d/workspace/Tianshu/apps/tianshu-server && npx prettier --check test/declared-imports.spec.ts test/helpers/import-specifiers.ts test/helpers/declaration-providers.ts package.json src/modules/operationlog/operation-log.controller.ts scripts/build-bundle.mjs
cd /d/workspace/Tianshu && git add apps/tianshu-server/test/declared-imports.spec.ts apps/tianshu-server/test/helpers/import-specifiers.ts apps/tianshu-server/test/helpers/declaration-providers.ts apps/tianshu-server/package.json package-lock.json apps/tianshu-server/src/modules/operationlog/operation-log.controller.ts apps/tianshu-server/scripts/build-bundle.mjs
git commit -m "test(server): 幽灵依赖守护测试——服务端 import 到的包与它的类型必须自己声明（LD 批，台账 P2-2）"
```

### Task 6: SQLite 驱动按需加载 + 守护第四条规则——镜像里不随行的 external 不得静态 import

**背景（执行期发现，spec §5.8，Ruling 13 / 14 / 15）**：服务端 `db-client.ts` 顶层静态 `import Database from 'better-sqlite3'`，且经 `main → app.module → chat-core.module → graph-executor → db-client` 在启动时同步加载；镜像 runner 只装 bundle 白名单 `{prisma, @prisma/client, pg, bcrypt}` 的闭包、没有它——容器启动即 `Cannot find module 'better-sqlite3'`（2026-11-25 起；控制者用真 bundle 按镜像层级模拟复现）。修法：与同文件其余四家驱动同款，动态 import 按需加载；**两端孪生同步改**（漂移对 `graph-db-client` 基线 0 不变）。再给幽灵依赖守护加第四条规则钉住这一类；顺手删掉一处只为死导入存在的依赖。

**Files:**
- Create: `apps/tianshu-server/test/core/db-client-lazy-driver.spec.ts`
- Modify: `apps/tianshu-server/src/core/graph/db-client.ts`（代码行 + 文件头注释）
- Modify: `apps/tianshu-desktop/electron/domains/ai/orchestration/db-client.ts`（与上面逐行相同的代码改动，引号用双引号；**本批桌面端唯一动代码行的文件**）
- Modify: `apps/tianshu-server/test/helpers/import-specifiers.ts`、`apps/tianshu-server/test/declared-imports.spec.ts`（守护第四条规则；`providers` 断言去掉 `@types/express`）
- Modify: `apps/tianshu-server/src/modules/operationlog/operation-log.controller.ts:2`（删死导入）
- Modify: `apps/tianshu-server/package.json`（`devDependencies` 去掉 `@types/express`）、`package-lock.json`（Global Constraints 那条命令重新生成）
- Modify（只改注释）: `apps/tianshu-server/src/core/graph/checkpoint-store.ts:37-38`、`apps/tianshu-server/scripts/build-bundle.mjs:52-62`

**Interfaces:**
- Consumes: Task 5 的 `extractImportSpecifiers`、`ImportSite`、`packageNameOf`、`isInternalSpecifier`；Task 4 的 `listSourceFiles`；本文件内已有的 `stripComments`、`externalSites`、`lineOf`。
- Produces:
  - `ImportSite` 增一个字段 `dynamic: boolean`——`import('…')` / `require('…')` 为 `true`；`import … from` / `export … from` / 裸 `import '…'` 为 `false`。既有字段与既有导出的行为不变。
  - `findStaticImportsOf(source: string, packages: ReadonlySet<string>): string[]`——静态值 import（非 `typeOnly`、非 `dynamic`）里说明符被 `packages` 覆盖的那些（`packages.has(specifier) || packages.has(packageNameOf(specifier))`），返回说明符（去重、按出现次序）。
  - `scanStaticImportsOf(roots: string[], packages: ReadonlySet<string>, skipFiles?: string[]): StaticImportOffence[]`——`StaticImportOffence = { file: string; line: number; specifier: string }`；文件清单来自 `listSourceFiles`。
  - `db-client.ts` 对外导出不变（`runDatabaseQuery` 签名与成功路径的行为不变；`openSqlite` / `sqliteTarget` / `sqliteDriver` 是模块私有函数）。

- [ ] **Step 1: 写 `test/core/db-client-lazy-driver.spec.ts`（先红）**

```ts
// SQLite 驱动按需加载（LD 批，台账 P2-2；spec 2027-01-02-server-typed-lint-suppressions
// §5.8）：镜像 runner 只装 bundle 白名单、没有 better-sqlite3——本模块的加载不得
// 依赖它，驱动缺席时 sqlite 引擎节点报 db 系失败码而不是进程启动即崩。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  DbQueryParams,
  runDatabaseQuery,
} from 'src/core/graph/db-client';

/** 驱动未安装时 Node 的 require 抛的错 */
const DRIVER_MISSING = Object.assign(
  new Error("Cannot find module 'better-sqlite3'"),
  { code: 'MODULE_NOT_FOUND' },
);

function sqliteParams(
  dir: string,
  sql: string,
  params: DbQueryParams['params'] = [],
  batchRows: string[][] | null = null,
): DbQueryParams {
  return {
    engine: 'sqlite',
    sqlitePath: 'probe.db',
    host: '',
    port: 0,
    database: '',
    username: '',
    password: '',
    sql,
    params,
    maxRows: 10,
    batchRows,
    ctx: { workspacePath: dir } as never,
  };
}

describe('db-client：SQLite 驱动按需加载', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'db-client-lazy-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('驱动缺席时模块仍可加载（镜像 runner 不装 sqlite 驱动）', async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock('better-sqlite3', () => {
        throw DRIVER_MISSING;
      });
      await expect(import('src/core/graph/db-client')).resolves.toBeDefined();
    });
  });

  it('驱动缺席时 sqlite 引擎报 db_connect_failed，而不是加载期崩溃', async () => {
    await jest.isolateModulesAsync(async () => {
      jest.doMock('better-sqlite3', () => {
        throw DRIVER_MISSING;
      });
      const mod = await import('src/core/graph/db-client');
      await expect(
        mod.runDatabaseQuery(sqliteParams(dir, 'SELECT 1')),
      ).rejects.toMatchObject({
        name: 'DbError',
        code: 'db_connect_failed',
        message: expect.stringContaining('打开 SQLite 失败'),
      });
    });
  });

  it('驱动在场：单语句与批量两条路径照常', async () => {
    expect(
      await runDatabaseQuery(
        sqliteParams(dir, 'CREATE TABLE t (id INTEGER)'),
      ),
    ).toEqual({ rowCount: 0 });
    expect(
      await runDatabaseQuery(
        sqliteParams(dir, 'INSERT INTO t (id) VALUES (?)', [7]),
      ),
    ).toEqual({ rowCount: 1 });
    expect(
      await runDatabaseQuery(
        sqliteParams(dir, 'INSERT INTO t (id) VALUES (?)', [], [
          ['1'],
          ['2'],
          ['3'],
        ]),
      ),
    ).toEqual({ rowCount: 3 });
    expect(
      await runDatabaseQuery(
        sqliteParams(dir, 'SELECT id FROM t ORDER BY id'),
      ),
    ).toEqual({ rows: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 7 }] });
  });
});
```

Run: `cd /d/workspace/Tianshu/apps/tianshu-server && npx jest test/core/db-client-lazy-driver.spec.ts`

Expected: FAIL——前两条在模块加载处失败（`Cannot find module 'better-sqlite3'`：顶层静态 import 在 `jest.doMock` 的工厂里就触发），第三条过。控制者已把这个文件的内容对着未改代码预跑过，RED 原因即此。

- [ ] **Step 2: 守护第四条规则（夹具先绿、真实目录树先红）**

`test/helpers/import-specifiers.ts`：

- `ImportSite` 加 `dynamic: boolean`（注释：动态 `import('…')` / `require('…')` 为 true）；`siteOf` 多收一个 `dynamic` 参数；`extractImportSpecifiers` 里 `FROM_CLAUSE` 与 `BARE_IMPORT` 两条传 `false`、`CALL_LIKE` 传 `true`。头注释补一句第四条规则。
- 新增（纯函数，各不超过 20 行）：

```ts
/** 一处静态值 import：文件、行号、说明符 */
export interface StaticImportOffence {
  file: string;
  line: number;
  specifier: string;
}

function staticValueSites(source: string): ImportSite[] {
  return externalSites(source).filter(
    (site) => !site.typeOnly && !site.dynamic,
  );
}

/** 说明符被 packages 覆盖：整条说明符在集合里，或它的包名在集合里（带子路径的
 * external 只禁那一个子路径，包本身的其它入口不受影响） */
function coveredBy(packages: ReadonlySet<string>, specifier: string): boolean {
  return packages.has(specifier) || packages.has(packageNameOf(specifier));
}

/** 不带解析器的入口（供夹具）：静态值 import 里被 packages 覆盖的说明符（去重、
 * 按出现次序） */
export function findStaticImportsOf(
  source: string,
  packages: ReadonlySet<string>,
): string[] {
  return [
    ...new Set(
      staticValueSites(source)
        .filter((site) => coveredBy(packages, site.specifier))
        .map((site) => site.specifier),
    ),
  ];
}

/** 扫描 roots 下的源码文件：静态值 import 了 packages 里任一个包的出现处 */
export function scanStaticImportsOf(
  roots: string[],
  packages: ReadonlySet<string>,
  skipFiles: string[] = [],
): StaticImportOffence[] {
  return listSourceFiles(roots, skipFiles).flatMap((file) => {
    const source = readFileSync(file, 'utf8');
    return staticValueSites(source)
      .filter((site) => coveredBy(packages, site.specifier))
      .map((site) => ({
        file,
        line: lineOf(source, site.index),
        specifier: site.specifier,
      }));
  });
}
```

`test/declared-imports.spec.ts`：

- 头注释补一句：第四条规则——不随镜像安装的 external 包只许类型 import 或动态加载。
- 从 `./helpers/import-specifiers` 追加导入 `extractImportSpecifiers`、`findStaticImportsOf`、`scanStaticImportsOf`、`stripComments` 与类型 `StaticImportOffence`。
- 模块级常量与两个读文件的助手（都放在 `memoizeBySpecifier` 之后）：

```ts
/** runner 镜像随 bundle 安装的 external——Dockerfile 给 bundle 写的 dependencies 键；
 * 清单改了这里要跟着改（下面有与 Dockerfile 文本的互检） */
const RUNNER_SHIPPED = ['@prisma/client', 'bcrypt', 'pg', 'prisma'];
const BUNDLE_SCRIPT = path.resolve(__dirname, '..', 'scripts', 'build-bundle.mjs');
const DOCKERFILE = path.resolve(__dirname, '..', 'Dockerfile');

/** build-bundle.mjs 的 external 数组里的字面量（带 * 的模式与以 . / # 开头的不是
 * 包名，剔除；带子路径的如 class-transformer/storage 原样保留） */
function bundleExternals(): string[] {
  const text = stripComments(readFileSync(BUNDLE_SCRIPT, 'utf8'));
  const start = text.indexOf('external: [');
  const body = text.slice(start, text.indexOf(']', start));
  return [...body.matchAll(/"([^"]+)"/g)]
    .map((match) => match[1])
    .filter((name) => !name.includes('*') && !/^[.#]/.test(name));
}

/** Dockerfile 给 bundle 写的 dependencies 键（那段 node -e 脚本里的 dep('…') 调用） */
function runnerShippedFromDockerfile(): string[] {
  return [...readFileSync(DOCKERFILE, 'utf8').matchAll(/dep\('([^']+)'\)/g)]
    .map((match) => match[1])
    .sort();
}

/** 真实目录树的不合规出现处：相对 src 的路径:行号 ← 说明符 */
function describeOffences(offences: readonly StaticImportOffence[]): string[] {
  return offences.map(
    (o) => `${path.relative(SRC, o.file)}:${o.line} ← ${o.specifier}`,
  );
}
```

- 夹具用例（新 describe「不随镜像安装的包禁静态值 import（findStaticImportsOf）」，`OPTIONAL = new Set(['opt-driver', 'vendor/sub'])`，逐条断言 `findStaticImportsOf(fixture, OPTIONAL)`）：

  1. `import Database from 'opt-driver';` → `['opt-driver']`
  2. `import Database from 'opt-driver/sub';` → `['opt-driver/sub']`（子路径 import 按包名算）
  3. `import type Database from 'opt-driver';\nexport type { X } from 'opt-driver';` → `[]`
  4. `const m = await import('opt-driver');\nconst n = require('opt-driver');` → `[]`
  5. `import 'opt-driver';` → `['opt-driver']`（副作用导入是静态的）
  6. `import { x } from 'vendor/sub';\nimport { y } from 'vendor';` → `['vendor/sub']`（带子路径的 external 只禁那一个子路径）
  7. `import { Injectable } from '@nestjs/common';\nimport { z } from './local';` → `[]`

- `extractImportSpecifiers` 的一条夹具（钉 `dynamic` / `typeOnly` / `index` 三个字段；`DECLARED` 那组用例之外单独一条）：

```ts
  it('四处出现的形态字段：typeOnly 与 dynamic 各就各位，index 指向起始引号', () => {
    const source = [
      "import type { A } from 'typed-pkg';",
      "export { b } from 're-pkg';",
      "const m = await import('dyn-pkg');",
      "import 'side-pkg';",
    ].join('\n');
    const sites = extractImportSpecifiers(source);
    expect(
      sites.map((site) => [site.specifier, site.typeOnly, site.dynamic]),
    ).toEqual([
      ['typed-pkg', true, false],
      ['re-pkg', false, false],
      ['dyn-pkg', false, true],
      ['side-pkg', false, false],
    ]);
    for (const site of sites) {
      expect(source.slice(site.index, site.index + site.specifier.length + 2)).toBe(
        `'${site.specifier}'`,
      );
    }
  });
```

- 真实目录树（追加到既有的 describe「幽灵依赖守护：真实目录树」）：

```ts
  it('真实目录树：不随镜像安装的 external 包在 src 下只许类型 import 或动态加载', () => {
    // 白名单常量与 Dockerfile 里 bundle 清单的依赖键一致（清单改了常量要跟着改）
    expect(runnerShippedFromDockerfile()).toEqual([...RUNNER_SHIPPED].sort());
    const externals = bundleExternals();
    expect(externals).toEqual(
      expect.arrayContaining([
        '@prisma/client',
        'bcrypt',
        'class-transformer/storage',
        'pg',
        'prisma',
      ]),
    );
    const optional = externals.filter((name) => !RUNNER_SHIPPED.includes(name));
    expect(optional).toEqual(
      expect.arrayContaining(['better-sqlite3', 'exceljs', 'mysql2', 'oracledb', 'mssql']),
    );
    expect(
      describeOffences(scanStaticImportsOf([SRC], new Set(optional))),
    ).toEqual([]);
  });
```

Run: `cd /d/workspace/Tianshu/apps/tianshu-server && npx jest test/declared-imports.spec.ts`

Expected: 夹具全过；真实目录树那条红，`Received` 恰是 `['core/graph/db-client.ts:28 ← better-sqlite3']`（路径分隔符随平台——Windows 上是反斜杠）；既有用例照旧全过。数量、文件或说明符对不上就停下报告。

- [ ] **Step 3: 两端孪生改按需加载**

服务端 `apps/tianshu-server/src/core/graph/db-client.ts`（桌面孪生 `apps/tianshu-desktop/electron/domains/ai/orchestration/db-client.ts` 做**逐行相同**的改动，只是引号用双引号、没有第 f 条）：

- a. `import Database from 'better-sqlite3';` → `import type Database from 'better-sqlite3';`
- b. `openSqlite` 拆成三个私有函数（路径校验仍在 `try` 之外——越界 / 缺工作空间的 `DbError` 照旧原样抛出、不被包成 `db_connect_failed`；每个函数不超过 20 行），放在原 `openSqlite` 的位置：

```ts
/** SQLite 文件落点：限工作空间内文件（复用执行器授权边界语义） */
function sqliteTarget(params: DbQueryParams): string {
  const ws = params.ctx.workspacePath;
  if (!ws) {
    throw new DbError(
      'db_workspace_missing',
      'SQLite 须在绑定了目录的工作空间下执行',
    );
  }
  const resolved = path.resolve(ws, params.sqlitePath);
  const inside = resolved === ws || resolved.startsWith(`${ws}${path.sep}`);
  if (!inside) {
    throw new DbError(
      'db_outside_workspace',
      `SQLite 文件路径越界: ${params.sqlitePath}`,
    );
  }
  return resolved;
}

/** 懒加载拿到的模块形态随加载器而异：Node 与 esbuild 给带 default 的命名空间，
 * 桌面端测试环境（vite-node）对只有 default 的 CJS 模块直接给导出值——两种都认 */
function sqliteDriver(mod: unknown): typeof Database {
  const candidate = (mod as { default?: unknown }).default ?? mod;
  return candidate as typeof Database;
}

/** 按需打开：驱动只在真正执行 sqlite 节点时才加载——镜像 runner 不装它，
 * 启动路径不碰驱动；缺席时在下列出 db_connect_failed */
async function openSqlite(params: DbQueryParams): Promise<Database.Database> {
  const resolved = sqliteTarget(params);
  try {
    const Sqlite = sqliteDriver(await import('better-sqlite3'));
    return new Sqlite(resolved);
  } catch (e) {
    throw new DbError(
      'db_connect_failed',
      `打开 SQLite 失败: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}
```

- c. 两处调用点 `const db = openSqlite(params);` → `const db = await openSqlite(params);`（`runBatch` 与 `querySqlite` 各一处）。
- d. 删除 `querySqlite` 上方那行 `// eslint-disable-next-line @typescript-eslint/require-await -- …`（函数体有了 `await`，指令失效；`--max-warnings 0` 下未使用的指令会红）。它上面的文档注释不动。

Run（服务端）:

```bash
cd /d/workspace/Tianshu/apps/tianshu-server
npx jest test/core/db-client-lazy-driver.spec.ts test/declared-imports.spec.ts
```

Expected: 全过（真实目录树那条现为 `[]`）。

Run（桌面端——孪生文件在 vitest 下经 alias 吃 node-ABI 副本、替身经 `vi.mock`）:

```bash
cd /d/workspace/Tianshu/apps/tianshu-desktop
npx vitest run tests/ai/graph-typed-inputs.test.ts tests/ai/graph-db-page.test.ts tests/ai/graph-nodes-extra.test.ts tests/ai/graph-input-schema.test.ts tests/ai/workflow-feedback.test.ts
cd /d/workspace/Tianshu && npm run typecheck
cd /d/workspace/Tianshu/apps/tianshu-desktop && npx prettier --check electron/domains/ai/orchestration/db-client.ts
cd /d/workspace/Tianshu && npm run check:drift
```

Expected: vitest 全过；typecheck 0；prettier 干净；check:drift 末行仍是「60 对（告警 1 / 错误 0 …）」且 `graph-db-client` 的差异行数是 0（两端同步改）。

- [ ] **Step 4: 删死导入、撤 `@types/express`（Ruling 14）**

- `apps/tianshu-server/src/modules/operationlog/operation-log.controller.ts`：删除第 2 行 `import type { Response } from 'express';`（文件内 `Response` 仅此一处，是死导入）。
- `apps/tianshu-server/package.json`：`devDependencies` 删掉 `"@types/express": "^5.0.6",` 一行。
- 仓库根跑 Global Constraints 里那一条命令；用 `node C:/Users/38099/AppData/Local/Temp/tianshu-p2debt/ld-scratch-check.cjs lockdiff <旧锁> <新锁>` 核对：结构差异恰是 `apps/tianshu-server` 一个条目、少两行（`@types/express` 与它的 resolved）。
- `apps/tianshu-server/test/declared-imports.spec.ts`：`providers` 断言里去掉 `'@types/express'`（剩六个）。

Run: `cd /d/workspace/Tianshu/apps/tianshu-server && npx jest test/declared-imports.spec.ts`

Expected: 全过。

- [ ] **Step 5: 注释改成事实**

- `apps/tianshu-server/src/core/graph/db-client.ts` 文件头：
  - 第 1–8 行（typed-lint 那段）改成：

```ts
// typed-lint 现状（LD 批，台账 P2-2）：驱动的类型由服务端 package.json 自己声明
// ——自带类型的 mysql2 声明包本身；不自带类型的 pg/oracledb/mssql/better-sqlite3
// 连同 @types/pg / @types/oracledb / @types/mssql / @types/better-sqlite3 一起声明。
// pg 是运行时依赖，mysql2/oracledb/mssql 只作类型依赖在 devDependencies，
// better-sqlite3 是服务端 dependencies（非镜像的 --omit=dev 部署里 sqlite 节点可用；
// 镜像 runner 装的是 bundle 白名单、不含它——所以本文件对它只做类型 import 与
// 按需动态 import，启动路径不碰驱动）。LD 批起没有 vendor-decls 的 any 声明，
// 本文件不需要整文件豁免。
```

  - 其后那段文档注释里的「零逻辑改动：better-sqlite3（静态）与 pg/mysql2/oracledb/mssql（懒加载）——pg 随 runner 安装（在 bundle package.json 白名单里）；mysql2/oracledb/mssql 只为类型声明、运行时不随镜像（见文件头）；镜像里没装的驱动（sqlite 引擎节点与未随镜像的 C-S 驱动节点）报 db 系失败码（驱动按需安装后即通）；」改成「与桌面孪生逐行同构（漂移对 graph-db-client）：五个驱动全部懒加载——pg 随 runner 安装（在 bundle package.json 白名单里）；mysql2/oracledb/mssql/better-sqlite3 不随镜像（见文件头）；镜像里没装的驱动（sqlite 引擎节点与未随镜像的 C-S 驱动节点）报 db 系失败码（驱动按需安装后即通）；」。首句「自 mirror … 直摘（GA-T4）」与末句「NodeContext 类型自 ./graph-executor 引（type-only，环安全）」不动。
- `apps/tianshu-server/src/core/graph/checkpoint-store.ts:37-38`：「better-sqlite3 经 @langchain/langgraph-checkpoint-sqlite\n// 传递而来、类型 @types/better-sqlite3 由服务端 devDependencies 自己声明；LD 批起」改成「better-sqlite3 与它的类型 @types/better-sqlite3 由服务端 package.json\n// 自己声明；LD 批起」。
- `apps/tianshu-server/scripts/build-bundle.mjs`：那段注释里「better-sqlite3 同样已由服务端 package.json 声明（db-client.ts 静态 import，进 dependencies；类型 @types/better-sqlite3），运行时仍不随镜像：留在 external，runner 装的 bundle 白名单清单里没有它。」改成「better-sqlite3 同样已由服务端 package.json 声明（进 dependencies；类型 @types/better-sqlite3），但运行时不随镜像：留在 external，runner 装的 bundle 白名单清单里没有它——所以 db-client.ts 对它只做类型 import 与按需动态 import；静态 import 它会让服务端启动即崩，幽灵依赖守护（test/declared-imports.spec.ts 第四条规则）钉住这一类。」

- [ ] **Step 6: 验证**

```bash
cd /d/workspace/Tianshu/apps/tianshu-server
npx tsc --noEmit -p tsconfig.json
npx eslint "{src,test}/**/*.ts" --max-warnings 0; echo "exit=$?"
npx jest test/core/db-client-lazy-driver.spec.ts test/declared-imports.spec.ts test/lint-directives.spec.ts test/core/workflow-tools.spec.ts test/core/db-client-postgres.spec.ts test/core/graph-checkpoint-store.spec.ts test/core/chat-checkpoint.spec.ts
```

Expected: tsc 0；lint exit 0；jest 全过。测量（`--no-inline-config`，同 Task 1 Step 8 的做法，输出存 `C:/Users/38099/AppData/Local/Temp/tianshu-p2debt/ld-t6.json`）：**32**（`querySqlite` 那条 `require-await` 豁免删掉了）。

镜像启动面取证（产物都在 git 忽略的 `dist/` 里）：

```bash
cd /d/workspace/Tianshu && npm run build -w apps/tianshu-server
cd apps/tianshu-server
TIANSHU_DATA_ROOT="$(cygpath -m "$(mktemp -d)")" node -r C:/Users/38099/AppData/Local/Temp/tianshu-p2debt/ld-block-better-sqlite3.cjs -e "require('./dist/src/app.module.js'); console.log('app.module loaded without better-sqlite3')"; echo "exit=$?"
node scripts/build-bundle.mjs
node C:/Users/38099/AppData/Local/Temp/tianshu-p2debt/ld-bundle-scan.cjs dist/src/main.js 'require("better-sqlite3")'
cd /d/workspace/Tianshu && npm run build -w apps/tianshu-server
```

Expected: 第一条 `exit=0` 并打印 `app.module loaded without better-sqlite3`（改动前同一命令 exit 1——`db-client.js:43` 的顶层 require）；bundle 扫描共 3 处 `require("better-sqlite3")`，没有一处是 `__importDefault…(require("better-sqlite3"))` 的顶层形态，`db-client` 那一处的前文以 `.then(() => __importStar3(require(` 开头；最后一条把 `dist/` 恢复成 tsc 产物（后面的 E2E 用它）。镜像构建面的取证（builder 布局干跑）由控制者在终树上统一做，本任务不跑。

- [ ] **Step 7: 提交**

```bash
cd /d/workspace/Tianshu/apps/tianshu-server && npx prettier --check test/core/db-client-lazy-driver.spec.ts test/declared-imports.spec.ts test/helpers/import-specifiers.ts package.json src/core/graph/db-client.ts src/core/graph/checkpoint-store.ts src/modules/operationlog/operation-log.controller.ts scripts/build-bundle.mjs
cd /d/workspace/Tianshu && git status --short
git add apps/tianshu-server/test/core/db-client-lazy-driver.spec.ts apps/tianshu-server/test/declared-imports.spec.ts apps/tianshu-server/test/helpers/import-specifiers.ts apps/tianshu-server/src/core/graph/db-client.ts apps/tianshu-server/src/core/graph/checkpoint-store.ts apps/tianshu-desktop/electron/domains/ai/orchestration/db-client.ts apps/tianshu-server/src/modules/operationlog/operation-log.controller.ts apps/tianshu-server/package.json package-lock.json apps/tianshu-server/scripts/build-bundle.mjs
git commit -m "fix(server,desktop): SQLite 驱动改按需加载——镜像里不随行的 external 不得静态 import（LD 批，台账 P2-2）"
```

---

### Task 7: `playwright-core` 外置并随 runner 安装——镜像启动阻塞二

**背景（执行期发现，spec §5.8，Ruling 16）**：`uitest-executor.service.ts:64` 在启动路径上静态 import `playwright-core`，而它被打进了 bundle——`playwright-core` 的 `package.ts` 按 `path.join(__dirname, "..", "package.json")` 找自己的 `package.json`，`__dirname` 坍缩成 `dist/src` 后落到镜像里不存在的 `/app/dist/package.json`（Dockerfile 只往 `/bundle/dist/src/` 拷 `main.js` 与 map）。容器启动即 `MODULE_NOT_FOUND`（2026-11-29 起；控制者按镜像层级模拟复现，把 `playwright-core` 外置的探针 bundle 一路走到监听安全闸）。修法：加进 `build-bundle.mjs` 的 `external`，并加进 Dockerfile 给 bundle 写的白名单——这正是 `build-bundle.mjs` 自己写明的口径（「进 bundle 必坏」才外置）。

**Files:**
- Modify: `apps/tianshu-server/scripts/build-bundle.mjs`（`external` 数组加两项 + 那段注释；**这是脚本的真实改动，不是只改注释**）
- Modify: `apps/tianshu-server/Dockerfile`（bundle 清单那段 `node -e` 脚本加一个键 + 上方注释；**同样不是只改注释**）
- Modify: `apps/tianshu-server/test/declared-imports.spec.ts`（白名单常量加一项 + 外置钉）

**Interfaces:**
- Consumes: Task 6 的 `RUNNER_SHIPPED`、`bundleExternals()`、`runnerShippedFromDockerfile()`。
- Produces: 无新的导出；镜像 runner 的安装集合多 `playwright-core`（bundle 自己的锁在 builder 段由 `npm install --package-lock-only` 重新生成，不入库）。

- [ ] **Step 1: 写钉（先红）**

`apps/tianshu-server/test/declared-imports.spec.ts`：

- `RUNNER_SHIPPED` 改成 `['@prisma/client', 'bcrypt', 'pg', 'playwright-core', 'prisma']`。
- 紧随其后加常量与说明：

```ts
/** 进 bundle 必坏的包：运行时按自己的安装目录找文件（package.json / browsers.json /
 * bin），打进 bundle 后 __dirname 坍缩成 dist/src、全落空——容器启动即崩
 * （2026-11-29 起的阻塞二，2027-01-02 LD 批按镜像层级模拟复现） */
const MUST_BE_EXTERNAL = ['better-sqlite3', 'playwright-core', 'playwright-core/*'];
```

- `bundleExternals()` 拆成两层（**执行期订正，Ruling 19**：首版让新用例对 `bundleExternals()` 断言——而它按设计剔除带 `*` 的模式，`MUST_BE_EXTERNAL` 里的 `'playwright-core/*'` 永远对不上）：新增 `bundleExternalLiterals()` 取 `external` 数组里的字面量全集，`bundleExternals()` 改为对它做过滤（Task 6 的语义、调用方与断言不动）。字面量正则从 `/"([^"]+)"/g` 改成认两种引号的 `/["']([^"']+)["']/g`（注释补一句原因）：`scripts/build-bundle.mjs` 现在是双引号、且从没被 prettier 格式化过（服务端 prettier 是单引号），谁跑一次 `prettier --write` 就会让守护抓空——认两种引号后格式与守护解耦。
- 在同一个 describe（「幽灵依赖守护：真实目录树」）里另起一条独立用例（**执行期订正，Ruling 18**：首版写的是把这一行塞进 Task 6 那条用例——jest 在同一个 `it` 的第一个失败断言处中止，那样单次运行只报一个失败，两处钉各红一次的证据就得跑两遍）：

```ts
  it('真实目录树：按安装目录找文件的包必须留在 external（进 bundle 必坏）', () => {
    expect(bundleExternalLiterals()).toEqual(
      expect.arrayContaining(MUST_BE_EXTERNAL),
    );
  });
```

Run: `cd /d/workspace/Tianshu/apps/tianshu-server && npx jest test/declared-imports.spec.ts`

Expected: FAIL 恰两条用例——白名单互检（Dockerfile 里只有四项）与这条新用例（`external` 数组里没有 `playwright-core`）。

- [ ] **Step 2: 外置 + 随 runner 安装**

- `apps/tianshu-server/scripts/build-bundle.mjs` 的 `external` 数组里，在 `// —— Nest/Fastify 生态可选伴生探测` 那一组之前插入：

```js
    // —— 按安装目录找文件的包：uitest 执行器在启动路径上静态 import
    //    playwright-core，而它的 package.ts 按 __dirname/.. 找 package.json——
    //    打进 bundle 后 __dirname 坍缩为 dist/src，镜像里落到不存在的
    //    /app/dist/package.json，容器启动即崩（2026-11-29 起；2027-01-02 LD 批
    //    按镜像层级模拟复现）。随 runner 安装（Dockerfile 的 bundle 白名单），
    //    版本经 dep() 取 builder 的解析值、与 runner 基座 tag 同出根锁——
    "playwright-core",
    "playwright-core/*",
```

- `apps/tianshu-server/Dockerfile`：bundle 清单那段 `node -e` 脚本里 `bcrypt:dep('bcrypt')` 之后加 `,'playwright-core':dep('playwright-core')`；它上方那段注释里的白名单清单（「prisma（…）+ @prisma/client（…）+ pg（检索库动态 import）+ bcrypt（原生 .node 不可包）」）补一句「+ playwright-core（按安装目录找文件，打进 bundle 后镜像启动即崩——2027-01-02 LD 批）」。

Run:

```bash
cd /d/workspace/Tianshu/apps/tianshu-server && npx jest test/declared-imports.spec.ts
```

Expected: 全过（白名单互检现为五项；`playwright-core` 既在 `external` 又随 runner 安装，所以不算「不随镜像安装」、静态 import 合规——第四条规则仍是 `[]`）。

- [ ] **Step 3: 验证（bundle 产物与安装集合）**

```bash
cd /d/workspace/Tianshu && npm run build -w apps/tianshu-server
cd apps/tianshu-server && node scripts/build-bundle.mjs
node C:/Users/38099/AppData/Local/Temp/tianshu-p2debt/ld-bundle-scan.cjs dist/src/main.js 'require("playwright-core")'
node C:/Users/38099/AppData/Local/Temp/tianshu-p2debt/ld-bundle-scan.cjs dist/src/main.js 'packages/playwright-core/src/package.ts'
node C:/Users/38099/AppData/Local/Temp/tianshu-p2debt/ld-image-closure.cjs /d/workspace/Tianshu C:/Users/38099/AppData/Local/Temp/tianshu-p2debt/ld-image-allow-t7.json playwright-core
cd /d/workspace/Tianshu && npm run build -w apps/tianshu-server
cd apps/tianshu-server && npx eslint "{src,test}/**/*.ts" --max-warnings 0; echo "exit=$?"
npx tsc --noEmit -p tsconfig.json; echo "exit=$?"
```

Expected: bundle 体积报告比改动前（86.0MB）小约 18MB；`require("playwright-core")` 恰 1 处、在 `uitest-executor.service` 的模块初始化里（外置后保持静态 require，运行时从 `/app/node_modules` 解析）；`packages/playwright-core/src/package.ts` 在 bundle 里 0 处；runner 白名单闭包 `closure size 145`、`extra playwright-core in closure: true`；eslint exit 0；tsc 0。

- [ ] **Step 4: 提交**

```bash
cd /d/workspace/Tianshu/apps/tianshu-server && npx prettier --check test/declared-imports.spec.ts
cd /d/workspace/Tianshu && git status --short
git add apps/tianshu-server/scripts/build-bundle.mjs apps/tianshu-server/Dockerfile apps/tianshu-server/test/declared-imports.spec.ts
git commit -m "build(server): playwright-core 外置并随 runner 安装——镜像启动不再找 /app/dist/package.json（LD 批，台账 P2-2）"
```

---

## 执行方式

- 七个任务顺序做（Task 5 / 6 / 7 是执行期追加的，见 Review Focus 6 / 8 与 ledger 的 Ruling 7 / 13 / 16）：一个实现者一个任务，每个任务过一次任务评审（规格符合 + 质量），全部完成后整批终审（最强模型）、至多一次修复波、范围化复审。
- 实现者与评审用 opus（sonnet 在本机 403）；终审用 fable。
- 收尾文档（台账 P2-2 关账、`docs/update-log.md`、`apps/tianshu-server/CLAUDE.md` 的 lint 豁免纪律与「服务端 import 到的包必须自己声明」两节、spec 代号索引、本 spec 的 §8、本计划末尾的执行期勘误与人眼清单）由控制者以一次文档提交收尾。
- 门（终树）：服务端 `eslint --max-warnings 0`、`tsc --noEmit`、动过的 spec 与两个守护 spec、`npm run check:drift`、`npm run test:e2e:server`、镜像构建面取证（用终树的清单与锁复刻 builder 布局 `npm ci --dry-run`——驱动的在场情况与 `additions`）；桌面端因 Task 6 的孪生同步跑五份相关测试与 `npm run typecheck`；镜像启动面由控制者按镜像层级模拟取证（spec §5.8）。

## 执行期勘误（2027-01-02）

计划本身的错处与执行期的订正（裁定号见 SDD 台账；spec 的行注与 §8 是口径的定稿）：

- **Global Constraints 里「不给服务端 `package.json` 加依赖、不动 lock」解除**（Ruling 6 / 8 / 10）：Task 1 评审指出 Docker builder 的工作区集不含桌面端——服务端自己声明 import 到的包与类型，锁文件经 `npm install --package-lock-only --ignore-scripts` 重新生成、只动 `apps/tianshu-server` 一个条目（本批唯一允许的安装类命令）。
- **Task 1 少一步**：三个不自带类型的驱动（`pg` / `oracledb` / `mssql`）要连同 `@types/*` 一起声明，镜像里的 `nest build` 才真的在检查驱动类型（修复轮 2）。
- **Task 3**：豁免指令行不带批次主题词（Ruling 11）；`collectTools` 的理由写成事实（Ruling 12）。
- **Task 4 的简报笔误**：`SRC` / `TEST` 的目录层数；`:153` 的 `any` 来自 `expect.stringContaining`（简报的归因不对；实现者按实际改正，评审核实）。
- **Task 5 的 Important**（`build-bundle.mjs` 的新注释对 better-sqlite3 说了不成立的话）与评审核到的启动链 → 追加 Task 6、Task 7（Ruling 13 / 16）；死导入与 `@types/express` 删除（Ruling 14）；守护加第四条规则（Ruling 15）。
- **Task 6**：锁只少 1 行（`@types/express` 仍是四个 `@types/*` 的传递依赖；简报写「少两行」是预判错误）；`jest.dontMock('better-sqlite3')` 是简报的测试设计漏掉的（Jest 的 `isolateModulesAsync` 不隔离 `doMock` 登记，实现者读 jest-runtime 源码核过），修复波挪进 `afterEach`；`siteOf` 的 `index` 差一位（Ruling 17）；`expect.stringContaining(…) as string`（`no-unsafe-assignment` 在零告警下红，按仓内先例处理、不加豁免）。
- **Task 7**：两条钉放进同一个 `it` 只会报一个失败（Ruling 18）；`bundleExternals()` 按设计滤掉通配条目，`MUST_BE_EXTERNAL` 却含 `playwright-core/*`（Ruling 19）。教训：给守护加钉之前，先对着「钉所在的数据集合」走一遍夹具。
- **终审修复波里实现者与清单不符的三处**（复审判均成立）：`@nestjs/testing` 不导出 `waitFor`，用仓内 `test/support/wait-for.ts` 的 `waitForAsync`；ESLint 9.39.4 实测不认带 ` * ` 前缀的块注释指令，守护照报并标「比 ESLint 严」；`prisma` 不进 `MUST_BE_EXTERNAL`（CLI、bundler 触不到，不符合该常量的语义）。
- **Goal 行的 33**：Task 6 起是 32。
- **终树门的并行度**：24 个套件不限并行、又与评审子代理同时跑时有 15 条超时类失败；限 4 个 worker 重跑全过。本机跑这一组带 `--maxWorkers=4`。

## 人眼清单

1. **真 `docker build` + 启动容器到健康检查（`/actuator/health`）通过**——本机没有 docker，镜像启动路径的取证只是按镜像层级 + 白名单闭包的模拟（spec §8.2）。两处存量阻塞（2026-11-25 起的 SQLite 驱动静态加载、2026-11-29 起的 `playwright-core` 进 bundle）修掉后的真实验证只有这一条路；按模拟，这两处阻塞存续期间镜像应当一直起不来——先确认这一点，再验证现在起得来。
2. **容器里跑一次 uitest 用例**——`chromium.launch` 那段代码在阻塞二修掉之后才第一次能在镜像里执行到；看浏览器能不能从 `/ms-playwright` 起来、`playwright-core` 能不能从 `/app/node_modules` 解析。
3. **桌面端跑一次 SQLite 引擎的 database 节点**——驱动从进程启动时加载变成首次执行时加载（随包带驱动，只是时机）；预期无感，看该节点照常出结果。
4. **CI（Linux / macOS）上的服务端 job**：lint（`--max-warnings 0`）、jest（两个守护 spec 在非 Windows 上的路径与换行处理）、`check:drift`。
5. **relay 镜像**（`Dockerfile.relay`）：本批只加了一段注释；它的 builder 层与主镜像同样按四份清单 `npm ci`、运行层只拷 relay bundle——确认构建照常。
