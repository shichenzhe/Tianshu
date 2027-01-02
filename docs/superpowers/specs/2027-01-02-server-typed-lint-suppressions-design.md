# 服务端 typed-lint 豁免清偿（2027-01-02 设计）

> 代号 **LD**（Lint Debt）。来源：[复杂度预算台账](../../architecture/complexity-budget.md) P2-2（= [OM 设计](2026-12-06-om-onboarding-maintainability-design.md) §5 的 H7）。
> 计划：[2027-01-02-server-typed-lint-suppressions.md](../plans/2027-01-02-server-typed-lint-suppressions.md)。

## 1. 目标

`apps/tianshu-server` 的 typed-lint 豁免从「整块、不带理由、会吞掉新违规」变成「逐行、带理由、有守护」：

- 删掉过期的 `any` 声明，让图编排镜像代码用回真实类型——被豁免违规里最大的一块由此真清；
- 测试面的两条 mock 惯用法规则在配置里归位（口径，不是压制）；
- 余下的逐条处理：能等价改写的真修，确属接口 / 镜像形态的改成带理由的单行豁免；
- 守护：禁止整块豁免的文本测试 + lint 对告警零容忍。

一句话：台账写的是 353 条、今天实测 512 条——涨出来的 159 条是后来的批照「先例」又加整块豁免吞进去的。本批要把这个会长大的形态收掉。

## 2. 非目标

- 不改镜像孪生文件的代码行：`db-client.ts` / `doc-extract.ts` / `checkpoint-store.ts`（`graph-db-client` / `graph-doc-extract` / `graph-checkpoint-store` 三对）、`automation-scheduler.ts`、`abort-race.ts` 的形态是漂移纪律的一部分，本批只动它们的注释行；桌面端零改动。**（执行期开口，Ruling 13）**唯一的例外是 `db-client.ts` 两端孪生同步的一处运行时修复（§5.8）：SQLite 驱动改按需加载，为的是服务端镜像能启动——桌面端因此只动这一个文件的同一段代码行。
- ~~不给服务端 `package.json` 加依赖、不动 lock（§4.2）。~~ **执行期订正（§8）**：§4.2 改选 D——服务端声明自己 import 到的包，锁文件只动 `apps/tianshu-server` 一个条目；除此之外不加任何依赖。
- 不引入 ESLint bulk suppressions 或别的棘轮机制（§4.1）。
- 桌面端 lint 的类型感知化、测试面其余规则（`no-unsafe-*` 等）的口径——不动。
- 测试里 jest 非对称匹配器（`expect.any` 等）返回 `any` 这一类：保留为带理由的单行豁免，不为了 lint 改写断言。

## 3. 现状（2027-01-02 读码与测量）

**测量**（`npx eslint "{src,test}/**/*.ts" --format json`，563 个文件）：常规运行 0 问题；加 `--no-inline-config` 把行内豁免全部拿掉后是 **512 条**（错误 325 / 告警 187），分布在 25 个文件。

| 规则 | 条数 |
|---|---|
| `@typescript-eslint/require-await` | 172 |
| `@typescript-eslint/no-unsafe-member-access` | 122 |
| `@typescript-eslint/no-unsafe-call` | 105 |
| `@typescript-eslint/no-unsafe-assignment` | 65 |
| `@typescript-eslint/unbound-method` | 26 |
| 其余十条规则 | 22 |

- **台账数字已过时**：2026-12-06 入册 353 条；`db-client.ts` 173、`checkpoint-store.ts` 29 两个数与入册时逐位一致，说明涨出来的约 159 条来自之后的批——`test/core/tool-gate-hooks.spec.ts` 89、`test/team/uitest-browser-supply.spec.ts` 38、`test/team/uitest-executor.service.spec.ts` 37 等，全是整块豁免。台账的「非新债」不成立。
- **根因一：过期的 `any` 声明。** `src/core/graph/vendor-decls.d.ts` 把 `nodemailer` / `exceljs` / `better-sqlite3` / `pg` / `mysql2` / `oracledb` / `mssql` / `pdf-parse` / `mammoth` 简写声明成 `any`（`better-sqlite3` 还显式写了 `any`）。而这十个模块与 `@types/better-sqlite3` 都是锁文件里的根级条目，开发与 CI（工作区齐全）都装着。声明只会遮住真实类型：`db-client.ts` 的 173 条里 172 条由此而来，`checkpoint-store.ts` 29 条里 22 条、`doc-extract.ts` 18 条全部，五份测试里的 `better-sqlite3` 用法同理（合计 283 条）。
  - **执行期订正**：「Docker builder（全量 `npm ci`）也装着」是错的——builder 只拷四份清单、工作区集不含桌面端，其中八个模块在锁里是 `dev` 且只有桌面端声明，镜像里装不到；`vendor-decls.d.ts` 在那里不是遮住类型，而是 `nest build` 解析得过五处动态 import 的唯一机制。详见 §4.2 的 D 与 §8。桌面端的同名文件一行豁免都没有，因为那边没有这份声明。
  - **探针**（临时清空该文件后跑一遍，随即还原）：`src` 零类型错误，全仓只剩 5 处测试断言要补（`stmt.get()` 的真实返回类型是 `unknown`，`.c` 要断言）；`src/core/graph` 被豁免违规 224 → 12，全量 512 → 229。
- **根因二：测试面的 mock 惯用法被整块豁免盖住。** `require-await` 在测试里 163 条（桩回调为了对齐签名写成 `async` 而体内无 `await`）、`unbound-method` 26 条（断言直接引用端口方法）——合计 189 条，六份 spec 的文件头各写着「照 … 先例文件级熄灭」。
- **根因三：豁免形态。** 58 行豁免注释里 38 行是文件级 `/* eslint-disable rule */`，只有 9 行带 `--` 理由。文件级豁免让这些文件里的**新**代码天然不被检查——这是 353 → 512 的机制。
- **另一处口子**：`no-unsafe-argument` / `no-unsafe-member-access` / `no-unsafe-assignment` / `no-floating-promises` 在 `eslint.config.mjs` 里是 `warn`，CI 与 `npm run lint` 都不带 `--max-warnings`——新违规只告警、不拦。
- **已经合规的豁免**（保留）：`backup.service.ts` 三处、`prisma.service.ts` 一处等——单行、上方有完整理由（拒绝语义被 `.rejects` 断言族钉死 / 动态 `require` 是编译期不解析的降级语义）。

## 4. 方案取舍

### 4.1 清偿的形态

- **A（选）：真修为主。** 根因一、二各自在源头解决，剩下的逐条处理，最终只剩带理由的单行豁免。
- B：ESLint 原生的 bulk suppressions（`eslint-suppressions.json`，只减不增的棘轮）。适合「存量很大、短期修不完」的场面；本批量下来真修之后只剩三十来行，再引入一个机制不划算，而且它仍然把违规留在那里。
- C：在配置里按文件关规则。与文件级豁免等价，还是整块。
- D：手写一个「被豁免条数不得超过基线」的脚本。多一份要维护的基线，不如 A + 守护测试。

### 4.2 过期的 `any` 声明怎么处理

- **A（首版选；执行期发现它在 Docker builder 里不成立，见 §8）**：删掉 `vendor-decls.d.ts`。本机与 CI 里十个模块的类型都解析得到，代码一行不改——但 builder 的工作区集不含桌面端，见 D。
- B：收窄成最小结构类型。手写一遍别人包里的 API 形状，既遮住真实类型又会漂。
- C：把它们加进服务端 `package.json`（`better-sqlite3` 进 dependencies、其余进 devDependencies）。声明依赖是更「正统」的做法，但要动 lock，且 `better-sqlite3` 进 dependencies 会改变 runner 镜像的安装面——首版据此记为观察项；实际核实后 runner 镜像走的是 bundle 自己的白名单清单，不受服务端 `dependencies` 影响。
- **D（执行期改选）**：服务端 `package.json` 声明自己 import 到的东西——只为类型而装的进 `devDependencies`，静态 import 的进 `dependencies`，锁文件经 `npm install --package-lock-only --ignore-scripts` 重新生成。预演：锁只变 `apps/tianshu-server` 一个条目；builder 的安装集合 1118 → 1198 个包（Task 1 修复轮 2 补三个 `@types/*` 后是 1201）；完整工作区下锁与清单同步。A 单独做会让镜像构建报 TS2307，所以 A 与 D 是一个整体：A 负责拿掉遮住类型的声明，D 负责让每个装得到服务端源码的环境都装得到它的类型。

### 4.3 测试面的两条规则

- **A（选）：配置里对 `test/**/*.ts` 关掉 `require-await` 与 `unbound-method`。** 这两条规则针对的是「以为在等其实没等」与「方法脱离实例被调用」，在测试的桩回调与 mock 断言里没有价值。其中 `unbound-method` 一条，typescript-eslint 的规则说明与 `eslint-plugin-testing-library` 的推荐配置都是建议在 Jest 测试里关掉的；`require-await` 一条没有上游建议，关掉是本批的判断——它在测试里只抓得到「为对齐签名写成 `async` 而体内无 `await`」的桩回调（执行期订正：首版把两条都写成「同款处理」，Task 2 的评审指出不准确）。
- B：把 189 处桩回调与断言逐个改写。纯噪音改写，还得对齐签名。
- C：维持整块豁免。就是现状。

### 4.4 守护

- **A（选）：一个读源码文本的 jest 测试**——`src/**` 与 `test/**` 里每一条 `eslint-disable` 都必须是 `eslint-disable-next-line` / `eslint-disable-line` 且带 `-- 理由`；文件级、块级、裸豁免一律红。本仓有读源码文本的守护测试先例（桌面 `tests/uitest/ui-classes.test.ts`）。
- B：装 `@eslint-community/eslint-plugin-eslint-comments`。多一个依赖与 lock 变更，换来同样的检查。
- C：不守护，靠评审。2026-12-06 之后的四批都没拦住。

「豁免过期」由 ESLint 自己报（未使用的指令是告警），配合 lint 对告警零容忍就会红，不需要另写。

### 4.5 幽灵依赖守护（执行期追加）

- **A（选）：一个读源码文本的 jest 守护测试**——`src/**` 里每个 import / 动态 import / require 的包名，必须由 `apps/tianshu-server/package.json` 自己声明；包不自带类型时，类型所在的 `@types/<包>` 也要声明（规则见 §5.7）。本机与 CI 的工作区齐全，`tsc` / eslint / jest 对这一类全是绿的，只有镜像构建会红——本机没有 docker，CI 也没有镜像构建步骤，没有别的自动化拦得住下一次。
- B：装 `eslint-plugin-import` 开 `no-extraneous-dependencies`。多一个依赖，豁免形态与 §5.6 的「逐行带理由」守护是两套。
- C：CI 加一步 `docker build`。最贴近真实，但每次构建数分钟、GB 级拉取。
- D：只记台账。靠人记的这一类，前面几批都没拦住。

## 5. 口径

### 5.1 类型（Task 1）

- 删除 `src/core/graph/vendor-decls.d.ts`。
- `db-client.ts` / `doc-extract.ts` / `checkpoint-store.ts` 头部的「eslint 备案」注释改成事实：类型来自根安装（lock 全量），不再有 `any` 声明；文件级豁免全部删除。
- 测试里五处 `stmt.get(…)!.c` 改成 `as { c: number }` 后取值。
- 因真实类型而失去作用的测试文件级豁免（`chat-checkpoint.spec.ts` / `chat-resume-degrade.spec.ts` 全部；`chat-resume.spec.ts` / `session-resume.spec.ts` / `graph-checkpoint-store.spec.ts` 的三条 `no-unsafe-*`）删除。
- **（执行期追加）服务端声明类型依赖**：`apps/tianshu-server/package.json` 的 `devDependencies` 加 `@types/better-sqlite3`、`mysql2`、`oracledb`、`mssql`、`pdf-parse`、`mammoth`（版本范围逐字取桌面端的），以及**不自带类型的三个驱动的 `@types/pg`、`@types/oracledb`、`@types/mssql`**（Task 1 修复轮 1 的复审抓出：只声明包、不声明它的 `@types`，镜像里这三个驱动只是从显式 `any` 变成隐式 `any`）；锁文件经 `npm install --package-lock-only --ignore-scripts` 重新生成，改动面恰是 `apps/tianshu-server` 一个条目。镜像三件套的头注释、`checkpoint-store.ts` 的 F-5 备案、`build-bundle.mjs` 与两个 Dockerfile 的注释、漂移清单的 note 一并改成事实。

### 5.2 配置与门（Task 2）

- `eslint.config.mjs` 增一段 `{ files: ['test/**/*.ts'], rules: { '@typescript-eslint/require-await': 'off', '@typescript-eslint/unbound-method': 'off' } }`，带理由注释。
- `package.json` 的 `lint` 脚本与 CI 的服务端 lint 步骤加 `--max-warnings 0`；CI 注释里对 P2-2 的记载同步。
- 六份 spec 里 `require-await` / `unbound-method` 的文件级豁免连同「照先例文件级熄灭」的说明一并删除；`chat-hooks.spec.ts` 那条合并指令里去掉已无用的 `require-await`。

### 5.3 生产代码（Task 3）

- `graph-executor.ts`：三个恒等 port 等价改写——`openProviderSecrets: async (row) => ({ … })` → `(row) => Promise.resolve({ … })`、`resolveDataSource: async () => null` → `() => Promise.resolve(null)`、`requestApproval: async () => full` → `() => Promise.resolve(full)`；文件级豁免删除。
- 豁免指令的统一格式：`// eslint-disable-next-line <规则>[, <规则>] -- <理由>`，写在被豁免行的上一行（函数的文档注释之后）。指令行本身不带批次主题词（执行期订正，Ruling 11）——主题词落在说明性注释里。

### 5.4 保留为带理由的单行豁免

每条都是「形态是有意的、改它要动镜像孪生或对外签名」，理由写进指令行：

| 位置 | 规则 | 理由 |
|---|---|---|
| ~~`db-client.ts` `querySqlite`~~ | ~~`require-await`~~ | （执行期撤销：§5.8 的按需加载让函数体有了 `await`，这条豁免失效删除——余下 32 条） |
| `checkpoint-store.ts` `chatThreadLastCheckpointAt` | `require-await` | 同上（签名与桌面同名函数族同构） |
| `checkpoint-store.ts` `loadSaverModules` 里三行 | `no-require-imports`、`no-unsafe-assignment` | 同步懒加载——缺依赖时降级；该文件是漂移清单里的永久分叉，不为类型收窄动代码行 |
| `graph-executor.ts` `collectTools` | `require-await` | 端口契约 `GraphExecutorPorts.collectTools` 要求返回 Promise；函数体同步（执行期订正：首版写的是「去掉 `async` 会把同步抛错变成调用方躲不开的异常」，Task 3 的评审核过调用方都在 `async` 函数里直接 `await`、两种形态不可区分，那句不成立） |
| `automation-scheduler.ts` 三处 `await this.launch(…)` | `await-thenable` | `launch` 是 fire 语义（返回 `void`），`await` 形态与桌面孪生逐行同构 |
| `abort-race.ts` | `prefer-promise-reject-errors` | 孪生对容差 0，只补理由文本 |
| `backup.service.ts` ×3、`prisma.service.ts` ×1 | `require-await` / `no-require-imports` | 理由已在上方注释里，并进指令行 |
| 测试：`no-base-to-string` ×5、`prefer-const` ×3、`no-misused-promises` ×2、`prefer-promise-reject-errors` ×1、`only-throw-error` ×1、`no-unused-vars` ×1 | — | 断言面 / 刻意构造，理由已有或补上 |
| 测试：`expect.any(...)` 等 jest 非对称匹配器进对象字面量 ×3 | `no-unsafe-assignment` | 匹配器类型是 `any` |

### 5.5 测试里的真修（Task 4）

- `chat-approval-resume.spec.ts`：`continuationChunks.find(…) as any` 改成按 `chunk.type` 的类型收窄，`JSON.parse(…)` 进断言数组时 `as unknown`；两条文件级豁免删除。

### 5.6 守护测试（Task 4）

`test/lint-directives.spec.ts`：扫 `src/**` 与 `test/**/*.ts`（不含 `generated`），每条 `eslint-disable` 必须（a）是 `-next-line` 或 `-line` 形态，（b）至少列一条规则名，（c）`--` 之后有非空理由；`eslint-enable` 与任何块级形态都不允许。扫描逻辑是纯函数，用夹具字符串钉行为；对真实目录树的那条断言保证现状合规。

### 5.7 幽灵依赖守护测试（执行期追加，Task 5）

`test/declared-imports.spec.ts`：扫 `src/**/*.ts`（不含 `generated`），取 `from '…'`（import / export … from）、`import('…')`、`require('…')`、裸 `import '…'` 四类出现处的说明符；相对路径、`src/` 前缀（tsconfig 的 `baseUrl` 别名）、Node 内建模块是内部的，其余按包名（`@scope/name` 或首段）查服务端 `package.json` 的四类依赖键。三条规则，一处出现只记最先命中的一条：

1. **值写法的 import 必须声明包本身**（镜像里要装得到包）；**`import type` 声明包或 `@types/<包名>` 即可**（TypeScript 对非相对模块名先找 `@types`）。
2. **解析得到的声明所属的包也必须声明**：对每个外部说明符用服务端 tsconfig 的编译选项经 TypeScript API 解析，声明来自别的包（`oracledb` 的在 `@types/oracledb`、`qs` 的在 `@types/qs`）时，那个包要在声明集里——只按包名查声明的守护看不见这一层。
3. 本机都解析不到的说明符算违规。
4. **（执行期追加，Ruling 15）不随镜像安装的包不许静态值 import**：`scripts/build-bundle.mjs` 的 `external` 数组里、不在 runner 白名单（Dockerfile 给 bundle 写的 `dependencies` 键）的包，`src/**` 下只许 `import type` 或 `import()` / `require()`——静态值 import（含裸 `import 'x'`）即违规。带子路径的 external（`class-transformer/storage`）只禁那一个子路径。

注释里的字不算（认字符串地剥注释）。真实目录树那条同时断言「见到的声明来源包」里含各驱动的 `@types/*`（防规则 2 在真实目录树上空转）。首次落地时真实目录树上有五处不合规——`better-sqlite3` 两处值写法的（静态 import 与 require，进 `dependencies`）、`express` 一处（值写法的 import 改成 `import type`，`@types/express` 进 `devDependencies`）、`qs` 两处（`@types/qs` 进 `devDependencies`），由守护测试点名后处理。**（执行期后续）**Task 6 删掉了 `express` 那一处死导入并撤掉 `@types/express`（Ruling 14）；`better-sqlite3` 的静态 import 按 §5.8 改成按需加载——它留在 `dependencies`，由第四条规则钉住。

### 5.8 镜像启动路径（执行期追加，Task 6 / Task 7）

执行期发现服务端 Docker 镜像的启动路径上有两处彼此独立的模块解析阻塞——本机与 CI 全绿，只有真镜像会红（本机没有 docker，CI 没有镜像构建步骤）。取证方式是把真 bundle 放进按镜像层级复刻的目录（`<根>/app/dist/src/main.js`、`<根>/config/config.yml`），再用预载钩子只放行 runner 白名单在锁里的依赖闭包——等价于容器里 `npm ci --omit=dev` 只装白名单闭包。

- **阻塞一（2026-11-25 起）**：`db-client.ts` 顶层静态 import `better-sqlite3`，而它经 `main → app.module → chat-core.module → graph-executor → db-client` 在启动时同步加载；runner 的白名单 `{prisma, @prisma/client, pg, bcrypt}` 不含它。模拟结果：`Cannot find module 'better-sqlite3'`，停在 `db-client.js` 的模块初始化，Nest 启动日志之前。
- **阻塞二（2026-11-29 起）**：`uitest-executor.service.ts` 在启动路径上静态 import `playwright-core`，而它被打进了 bundle——`playwright-core` 按自己的安装目录找文件（`package.ts` 的 `path.join(__dirname, "..", "package.json")`），`__dirname` 坍缩成 `dist/src` 后落到镜像里不存在的 `/app/dist/package.json`。模拟结果（放行 sqlite 驱动之后）：`Cannot find module '…/app/dist/package.json'`，调用栈 `main → app.module → team.module → uitest-executor.service → playwright-core/index → coreBundle → cli/program → package.ts`，全是顶层初始化。

口径：

- **SQLite 驱动按需加载（Task 6，Ruling 13）**：两端 `db-client.ts` 同步改成与同文件其余四家驱动同款的动态 import——`import Database` 改 `import type Database`；`openSqlite` 变 async，在原有的 `try` 里 `await import('better-sqlite3')` 后再 `new`；两处调用点（`querySqlite` / `runBatch`）加 `await`。驱动缺席时的结局从「进程启动即崩」变成该节点报 `db_connect_failed`（`打开 SQLite 失败: Cannot find module …`）——与文件头早就写的「镜像里没装的驱动报 db 系失败码」一致。动态 import 拿到的模块形态随加载器而异（Node 与 esbuild 给带 `default` 的命名空间；桌面端测试环境 vite-node 对只有 `default` 的 CJS 模块直接给导出值），取构造器时两种都认。`querySqlite` 上那条 `require-await` 豁免因函数体有了 `await` 而失效，删除。`better-sqlite3` 留在服务端 `dependencies`（非镜像的 `--omit=dev` 部署里 sqlite 节点可用；镜像走 bundle 白名单）。备选「把 `better-sqlite3` 加进 runner 白名单」不取：镜像里 sqlite 节点本就不可用（runner 走 PG），白名单加它只会多一个装了没人用的原生包。
- **`playwright-core` 外置并随 runner 安装（Task 7，Ruling 16）**：`build-bundle.mjs` 的 `external` 加 `playwright-core` 与 `playwright-core/*`；Dockerfile 给 bundle 写的白名单加 `playwright-core`（版本经 `dep()` 取 builder 的解析值，与 runner 基座 tag 同出根锁）。注意只有 `dep()` 这一路自动跟随根锁：基座 tag（`FROM`）与 `UITEST_BROWSER_PATH` 的 chromium revision 是 Dockerfile 里的字面量，升版本时要一起改（现三者一致——工作区 `playwright-core` 1.65.1 / tag 1.65.1 / revision 1255；靠注释提醒、没有断言，记台账）。模拟结果（探针 bundle）：启动路径一路走到监听安全闸，全程被拦的只有 Nest 与 ws 的可选探测（内部自兜）。备选「往 `/app/dist/` 拷一份 package.json」只骗过一处读取，不取。
- **守护**：§5.7 的第四条规则钉住阻塞一这一类；`playwright-core` 必须留在 `external`、runner 白名单与守护常量一致，由同一条真实目录树用例钉住阻塞二的回退。两处修复的真验证（`docker build` + 容器启动到健康检查通过）本机做不了——人眼第一项。

## 6. 代价与风险

- **类型变真，零运行时变化**（类型只在编译期）。**（执行期订正）**类型依赖由服务端自己声明之后，装得到服务端源码的环境都装得到它的类型：Docker builder 的安装集合从 1118 涨到 1201 个包（九个驱动 / 类型包与传递依赖——只在 builder 层；runner 镜像的安装集合另因 §5.8 的 Task 7 多一个 `playwright-core`），镜像里的 `nest build` 第一次对着真实的驱动类型做检查；锁文件多 `apps/tianshu-server` 一个条目。`better-sqlite3` 进服务端 `dependencies` 后，任何按服务端 `dependencies` 做生产安装的环境会多装它——镜像 runner 不受影响（它装的是 bundle 自己的白名单清单）。**本机验不了 Docker 构建**，列入人眼；能代替的是用真实的清单与锁复刻 builder 布局跑 `npm ci --dry-run`，看驱动的在场情况。
- **测试面两条规则关掉**：测试里新写的「`async` 无 `await`」与未绑定方法引用不再被报——这两条在测试里本来只产生噪音。
- **告警零容忍**：此后服务端任何 warn 级规则的新违规都会让 CI 与 `npm run lint` 红（含过期的豁免指令）。规则严重级本身不变。
- **镜像三件套的类型检查变严**：以前是 `any`，谁改坏了类型也不会被 tsc 或 typed-lint 发现；现在会。这是收益，也可能让下一次改动多修几处类型。
- **仍留着约三十行单行豁免**：比今天的 58 行少，并且每一行都点明了为什么。再往下减只能动镜像形态，不值。
- **（执行期追加）镜像可启动性**：§5.8 的两处阻塞都是存量缺陷，本批的两处修复各带着一次运行时变化——桌面端的 sqlite 驱动从进程启动时加载变为首次执行 sqlite 节点时加载（随包带驱动，只是加载时机）；runner 镜像多装 `playwright-core`（纯 JS、无依赖、无安装脚本），bundle 小约 18MB。真 Docker 未验，列入人眼。

## 7. 验证

- 测量：`--no-inline-config` 下被豁免的违规数 512 → 32（Task 1 后 229、Task 2 后 40、Task 3 后 37、Task 4 后 33、Task 6 后 32——余下的恰是带理由的单行豁免所覆盖的那些行；Task 6 减掉的那条是 `querySqlite` 的 `require-await`，随按需加载失效）；常规 lint 0 问题 0 告警，`--max-warnings 0` 退出码 0。
- `npx tsc --noEmit -p tsconfig.json` 退出码 0。
- jest：动过的 spec、`test/core/graph-*.spec.ts`、两个守护 spec（豁免指令、幽灵依赖）全过。
- `npm run check:drift`：三对基线不变——归一化剥注释，本批对这三对只动注释行（`graph-db-client` 例外：两端同步改了同一段代码行，仍是 0 差异）。
- `npm run test:e2e:server`：50/50（图执行端口等价改写后的回归）。
- 镜像构建面（执行期追加）：用终树的四份清单与锁复刻 builder 布局，`npm ci --dry-run --ignore-scripts --json`——退出码 0（锁与清单同步）、`additions` 1201、`mysql2` / `oracledb` / `mssql` / `pdf-parse` / `mammoth` / `@types/better-sqlite3` / `@types/pg` / `@types/oracledb` / `@types/mssql` 九个在将安装集合里；完整工作区布局下同样退出码 0。本机 npm 11.19.1 与镜像同主版本的 npm 10.8.2 各验一遍。
- Docker 构建：人眼。
- 镜像启动面（执行期追加）：`test/core/db-client-lazy-driver.spec.ts` 钉「驱动缺席时模块仍可加载 / 该节点报 `db_connect_failed` / 驱动在场时单语句与批量两条路径照常」；幽灵依赖守护的真实目录树用例在改动前恰红一处（`core/graph/db-client.ts ← better-sqlite3`）、改动后零；`docker build` 与容器启动：人眼——本机的替代取证是按镜像层级 + 白名单闭包的模拟（§5.8、§8）。

## 8. 执行期记录

执行方式：SDD——七个任务各由一个实现者完成并过一次任务评审（Task 1 两轮修复、Task 3 一轮，其余一次过审），全部完成后整批终审一次（With fixes）、修复波一次（`f1ceed7a`）、范围化复审一次（七条全部落实，没有新的 Critical / Important）。裁定 20 条连同每个任务的派单与评审结论记在 SDD 台账里（仓外归档 `Temp/tianshu-p2debt/ld-sdd/`，不入库）；改了口径的几条在对应小节留了行注（§2、§3、§4.2、§4.3、§5.4、§5.7、§5.8）。

### 8.1 与设计的偏离

| 设计 | 执行期 | 起因 |
|---|---|---|
| §2：不给服务端 `package.json` 加依赖、不动锁 | 服务端声明自己 import 到的包与类型（§4.2 D、§5.7）；锁文件只多 `apps/tianshu-server` 一个条目（11 行依赖） | Task 1 评审：Docker builder 的工作区集不含桌面端，`vendor-decls.d.ts` 在那里不是遮住类型，而是 `nest build` 解析得过五处动态 import 的唯一机制 |
| §2：不改镜像孪生文件的代码行、桌面端零改动 | 两端 `db-client.ts` 同步把 SQLite 驱动改成按需加载（§5.8）；桌面端只动这一个文件的同一段 | Task 5 评审核到镜像启动路径上的阻塞一 |
| §4.4：一份守护 | 两份——豁免指令守护（§5.6）与幽灵依赖守护（§4.5、§5.7，四条规则） | 同第一条：本机的 tsc / eslint / jest 对「镜像里装不到的包」全是绿的 |
| §5.4：33 条豁免 | 32 条——`querySqlite` 的 `require-await` 随按需加载失效删除 | Task 6 |
| — | §5.8 整节：镜像启动路径上的两处存量阻塞 | Task 5 评审与镜像层级模拟；计划因此追加 Task 6、Task 7 |

### 8.2 取证方式

- **测量**：`npx eslint "{src,test}/**/*.ts" --format json --no-inline-config` 数被行内豁免压住的违规——512（基线）→ 229（Task 1）→ 40（Task 2）→ 37（Task 3）→ 33（Task 4）→ 32（Task 6 起）。终审独立复核：14 个文件 29 行指令、被豁免 32 条、残留 0、未使用 0。
- **镜像构建面**：用终树的四份清单与锁复刻 builder 布局，`npm ci --dry-run --ignore-scripts --json`——退出码 0、`additions` 1201（基线 1118）、九个驱动 / 类型包在将安装集合里；本机的 npm 11 与镜像同主版本的 npm 10 各验一遍。
- **镜像启动面**（本机没有 docker）：`npm run build` + `node scripts/build-bundle.mjs` 打出真 bundle，放进按镜像层级复刻的目录，预载钩子只放行 runner 白名单在锁里的依赖闭包（145 个条目），其余外部包的解析一律 `MODULE_NOT_FOUND`。
  - 改动前：exit 1，`Cannot find module 'better-sqlite3'`，停在 Nest 启动日志之前（阻塞一）。
  - 只修阻塞一：exit 1，`Cannot find module '<根>/app/dist/package.json'`，调用栈全是顶层初始化（阻塞二）。
  - 终树的真 bundle（67.6MB，基线 86.0MB）：不给令牌——Nest 各模块初始化全过、全部路由映射完，停在监听安全闸的「安全拒绝启动」（有意的拒绝）；给足长度令牌——过安全闸、进 `listen → ensureDatabase`，停在起 `prisma db execute` 那一步，原因是模拟布局里没有 runner 段 `npm ci` 装出来的 `node_modules/prisma`（模拟布局的局限，与 bundle 无关）。全程被拦的只有 Nest 与 ws 的可选探测（内部自兜）。
  - **没有覆盖到的**：DB 初始化之后的部分、真 Docker 构建与容器启动、容器里的浏览器执行（`chromium.launch` 那段代码在阻塞二修掉之后才第一次能在镜像里执行到）。列人眼（计划末尾）。
- **守护自己的盲区**：终审指出豁免指令守护漏两种 ESLint 认的块级形态之后，修复者把 7 种违规指令逐个插进真实目录树 568 个文件的 115,941 个位置——旧助手漏 49,689 处，修后 0 处；复审对着 ESLint 9.39.4 的源码核了新实现的指令语义，并用 `ts.preProcessFile` 给幽灵依赖守护的文本提取做了一次交叉核对（379 个文件、集合差 0）。

### 8.3 终审订正

- **Important 1（已修）**：豁免指令守护漏两种 ESLint 认的块级形态——关键字不在块注释首行、块注释里的裸 `eslint-disable-next-line`。`findOffendingDirectives` 改成逐行网 + 带状态的块注释态，`eslint-enable` 只在指令形态下报，头注改成准确的范围。实测 ESLint 9.39.4 **不认**带 ` * ` 前缀的块注释指令——守护照报，比 ESLint 严（方向安全）。
- **§5.8 两处理由订正**：否决「把 `better-sqlite3` 加进 runner 白名单」的理由是镜像里 sqlite 节点本就不可用、白名单加它只会多一个装了没人用的原生包（原写的「原生模块要在 runner 层现取预编译包」不成立——`bcrypt` 本来就是这样装的）；`playwright-core` 的「版本一致性」只对 `dep()` 那一路成立，基座 tag 与 chromium revision 是字面量、靠人同步。
- **其余**（均随修复波订正）：`eslint.config.mjs` 的注释只把 `unbound-method` 归到上游（§4.3）；`MUST_BE_EXTERNAL` 补全并拆成独立用例，`bundleExternals()` 分出不过滤的全集；`siteOf` 的 `index` 按它的文档取起始引号的位置；`jest.dontMock` 挪进 `afterEach`（Jest 的 `isolateModulesAsync` 不隔离 `doMock` 登记）；`chat-approval-resume.spec.ts` 补「块恰有 type / text 两键」，紧跟终态 chunk 的库行断言包进等待（删行是 fire-and-forget，既有竞态）。
- **复审的余项**（不承重，记台账 P3-285 / P3-287）：豁免指令行以 U+2028 / U+2029 / 裸回车结尾时守护不报而 ESLint 认；头注两处措辞；两处测试函数长度的计数口径；`chat-approval-resume` ④ 的删行撞拆库出一行告警日志。

### 8.4 门（终树 `f1ceed7a`）

- 服务端 lint `--max-warnings 0`：退出码 0；`--no-inline-config` 测量 32 条 / 14 个文件。
- 服务端 `tsc --noEmit`：0。
- 服务端 jest：两个守护 spec、动过的 spec 与相邻的 graph / chat / 调度器 / 执行器共 24 个套件——限 4 个 worker 一遍 24/24 套件、364/364 用例。（不限并行度、又与评审子代理同时跑的那一遍有 15 条超时类失败；七个套件单独重跑全过。）
- `npm run check:drift`：60 对（告警 1 / 错误 0），`graph-db-client` 两端 0 差异——两端同步改的代码行没有打破孪生；告警是既有的 `graph-repository`。
- `npm run test:e2e:server`：50/50 断言组通过，退出码 0（模型依赖面按脚本既有口径跳过——没有配模型端点）。
- 桌面端（Task 6 之后跑的，其后没再动桌面端文件）：`db-client` 孪生改动波及的五份测试 71 条里 70 条过，唯一的失败是 `graph-typed-inputs` 的 1 条本机 Windows 基线（夹具 `ws = "/ws"` 落到当前盘符根）——把夹具换成本机真实路径后该文件 7/7；`npm run typecheck` 0。

### 8.5 留给后面的

- 真 Docker 的构建与启动、CI（Linux / macOS）上的服务端 job——人眼清单在计划末尾；「CI 没有镜像冒烟」记台账 P2-20。
- 评审延后、终审与复审分诊后仍开放的 Minor 与两个守护的已知边界记台账 P3-282 起。
