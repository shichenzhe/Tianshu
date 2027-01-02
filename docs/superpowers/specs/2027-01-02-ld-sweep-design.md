# LD 清欠小扫（2027-01-02 设计）

> 代号 **LS**（LD Sweep）。来源：[复杂度预算台账](../../architecture/complexity-budget.md) P3-282…P3-287 与 P2-20 的 (b)——[LD 批](2027-01-02-server-typed-lint-suppressions-design.md)评审延后的小项。用户 2027-01-02：「推送。小修修不了的，先记录待办清单一起推送。」
> 计划：[2027-01-02-ld-sweep.md](../plans/2027-01-02-ld-sweep.md)。

## 1. 要什么

LD 批延后的小项里，本机修得掉、也验得了的那部分一次扫掉；修不掉的（本机验证不了，或动起来已经不是「小修」）原样留在台账并写明为什么没修。P2-20 的 (b)——把镜像启动面的本机模拟收成仓内命令——按用户此前「你能做的先帮我做到」的口径一并做：这台机器没有 docker、CI 没有镜像构建步骤，它是唯一能提前发现「镜像起不来」的手段。

## 2. 范围

| 台账 | 做什么 | 不做什么 |
|---|---|---|
| P3-282 | `http-exception.filter.ts` 的生产 `console.log` 改走 Nest `Logger`：`HttpException`（含业务异常）记 `warn`，其余记 `error` 并带堆栈 | 响应体与状态码不动 |
| P3-283 | 「驱动没装」统一报 `db_connect_failed`；顺带让数据库节点的批量路径与单语句路径同样带上数据库失败码（两端 `db-client.ts` 孪生同改，§4） | 其余错误的归类不动 |
| P3-284 | bundle 末行的 sourcemap 地址改对——已装的 esbuild 0.25.12 **没有** `sourceMappingURL` 选项（台账原写「一行修」不成立），改成改名后改写 bundle 末行 | 不开 `--enable-source-maps`（另议） |
| P3-285 | 豁免守护的行正则去掉 `$`（U+2028 / U+2029 / 裸回车结尾的指令不再漏报）；头注把「比 ESLint 严」的清单列全、「整段并回」说准；夹具 18 的标题订正、补两条夹具 | 判定口径不变 |
| P3-286 | Playwright 版本三处一致从「注释提醒」变成断言：Dockerfile 的基座 tag 与 chromium revision、根锁里 `playwright-core` 的版本、已装 `playwright-core/browsers.json` 的 chromium revision | 不升 Playwright 版本 |
| P3-287 | ① `build-bundle.mjs` 过一遍 prettier；④ 桌面 `graph-typed-inputs.test.ts` 的夹具工作空间换成本机真实绝对路径（Windows 上不再恒红） | ② 测试函数长度、③ ④ 的删行撞拆库告警——不动 |
| P2-20 (b) | `apps/tianshu-server/scripts/smoke-image.mjs` + `npm run smoke:image`：打真 bundle → 按镜像层级落位 → 预载钩子只放行 runner 白名单在根锁里的依赖闭包 → 启动，断言停在监听安全闸 | (a) 真 Docker 仍待人眼；不进 CI、不进测试套件（先做成开发机上的命令） |

## 3. 非目标

- P3 里等用户裁定的 15 条、条件触发型的条目；P1-2（带平台假设的 54 个用例）；P2-4 后半、P2-14 / P2-15。
- 镜像里 DB 初始化之后的部分：依赖 runner 段 `npm ci` 与 `prisma generate` 的产物，模拟布局装不出来。

## 4. 口径（我的判断；用户不在场）

- **过滤器记日志的级别**：现状是每个被接住的异常都 `console.log` 一行（业务异常也不例外）。改后保留「都留痕」，只是分级——`HttpException`（`BusinessException` 是它的子类，属预期流）记 `warn`，其余是没预料到的，记 `error` 并带堆栈（执行期订正：`error` 行是整个异常经 `inspect` 输出——堆栈、`[cause]` 链、可枚举属性都在，见 §6.1）。日志器用 Nest 的 `Logger`（`new Logger(HttpExceptionFilter.name)`，仓内 `chat-runner.service.ts` 等先例）而不注入 `LoggerFactory`：relay-admin 的模块图同样注册了这个过滤器，不保证有那个 provider。
- **「驱动没装」的判定**：错误的 `code` 是 `MODULE_NOT_FOUND` / `ERR_MODULE_NOT_FOUND`，或 message 以 `Cannot find module` 起头。归到 `db_connect_failed` 的理由：它发生在建立连接之前——是这个节点在这台机器上连不上，不是语句有问题；与 SQLite 引擎按需加载缺席时的结局（LD 批）一致。（执行期订正，见 §6.1：括号里「esbuild 的 `__require` 助手抛的错不带 code」这个前提在生产不成立——esbuild 保持 `import()` 原生，服务端 bundle 里缺包的形状是 `ERR_MODULE_NOT_FOUND` + `Cannot find package …`，命中 code 支；消息支覆盖的是另一种降级形态，两支都要有测试。）
- **批量路径的包装**：`runBatch` 对 C-S 引擎直接 `return batchClientServer(params)`，而各引擎的 `import()` 与 `connect()` 都在各自的 `try` 之外——单语句路径由 `queryClientServer` 外层的 `try` 统一包装，批量路径上驱动缺席 / 连不上抛的是**原始错误**，落到共享包数据库节点处理器的通用归因（不是 `node:db` 系的码）。本批在 `runBatch` 给这一句包上 `wrapDbError`：两条路径的结局码从此对称。行为变化：批量路径上连不上 / 驱动缺席，从通用归因变成 `db_connect_failed`。
- **sourcemap 地址**：`build-bundle.mjs` 在两次改名之后把 bundle 末行的 `//# sourceMappingURL=main.bundle.tmp.js.map` 改写成 `//# sourceMappingURL=main.js.map`（只动末行，整读整写一次，约 67MB）。末行不是这个形态就报错停下——说明 esbuild 的行为变了。
- **版本断言**：一条守护用例，读 Dockerfile 的 `FROM mcr.microsoft.com/playwright:v<版本>-noble` 与 `UITEST_BROWSER_PATH=/ms-playwright/chromium-<revision>/…`、根锁 `node_modules/playwright-core` 的版本、`playwright-core/browsers.json` 里 chromium 的 revision；断言「tag 的版本 = 根锁的版本」且「Dockerfile 的 revision = browsers.json 的 revision」。
- **镜像冒烟命令**（`npm run smoke:image`）：
  - 做法：`npm run build` → `node scripts/build-bundle.mjs`（先把 tsc 的 `dist/src/main.js` 与 map 备份，bundle 挪走后还原，`finally` 兜底）→ bundle 落到临时目录的 `app/dist/src/main.js`，`config/config.yml`（拷自仓库的 `apps/tianshu-server/src/config/config.yml`）落到 `config/`，`prisma/` 与 `generated/prisma-pg`（后者是 gitignore 的生成物，本机缺时先跑 `npm run prisma:generate:pg`）落到 `app/` 下，子进程的 cwd 是布局里的 `app/`（镜像的 `WORKDIR`）→ 白名单根从 Dockerfile 的 `dep('…')` 取、闭包按根锁算 → 子进程带 `NODE_PATH`（服务端 `node_modules` 在前、根 `node_modules` 在后——根里那份 Prisma 7 的 `.prisma/client` 会被错认）、`TIANSHU_DATA_ROOT` 指临时目录、**不带 `TIANSHU_TOKEN`**（带了就会越过安全闸去连库；执行期扩为按前缀剥整族 `TIANSHU_*` / `NODE_*` 并强制 `NODE_ENV=production`，见 §6.1）→ 预载钩子把不在闭包里的外部包的解析一律变成 `MODULE_NOT_FOUND`。
  - 成功判据：子进程输出里有 `[安全拒绝启动]`（监听安全闸的有意拒绝）——到达这里意味着模块闭包在启动路径上解析得通。没到（崩溃或超时）即失败，打印输出的尾部。
  - `--skip-build` 跳过 `npm run build`；`--block <包>[,<包>…]` 额外拦掉若干包——用来演示「守护真的在守」（拦 `playwright-core` 应当复现 LD 批修掉之前的启动崩溃）。
  - 不写单元测试：它是开发工具、不进 CI；脚本自带上面的反向演示。闭包计算与 Dockerfile 解析各是一个二十行以内的函数。

## 5. 验证

每个任务各自的可执行验证写在计划里；收尾在终树上跑：服务端 lint（`--max-warnings 0`）/ tsc / 动过的 spec 与两个守护 spec、`npm run check:drift`（`graph-db-client` 两端 0 差异）、桌面端动过的测试与 `npm run typecheck`、`npm run smoke:image` 正反两向。

## 6. 执行期记录（2027-01-02～03）

执行方式：SDD——三个任务各一个实现者 + 一次任务评审，整批终审（最强模型）+ 一次修复波 + 一次范围化复审。提交：Task 1 `8724b38c` / `4db94690` / `5bb179c8`，Task 2 `0a2ac2f6`，Task 3 `cad977c4` / `085ff175`，修复波 `fd0360d2` / `7445d8e4` / `187df7f9`。

### 6.1 与设计的偏离和计划订正

- **「驱动没装」的形状（§4 第二条的前提错了——整批终审抓出，控制者复跑探针实证）**：设计以为 esbuild 把 `import()` 降成 `__require` 助手、缺包时抛不带 code 的 `Cannot find module`。实际 esbuild 0.25.12 在 `format: cjs` / `target: node20` 下保持 `import()` 原生，服务端 bundle 里缺包的形状是 `code: ERR_MODULE_NOT_FOUND` + `Cannot find package '…' imported from …`——只命中 `DRIVER_MISSING` 的 code 支。生产代码本来就对（两支都在），最初的夹具同时带 code 与文案、两支都命中，删掉任一支测试都还是绿的；修的是测试——两端各有三种形状的用例（生产形状 / 只有 `Cannot find module` 文案不带 code / 两者都带），断言加到 `name === 'DbError'`（共享包的数据库节点按类名分流）。桌面 rolldown 产物是两种形状之一、没在实物上核过，两支都留着。§4 那条按此订正。
- **过滤器的 `error` 行**：计划样例是 `message` + `stack` 两个参数——比改动前的 `console.log(异常)` 少了 `[cause]`、可枚举属性（`code` 等）与 `AggregateError.errors`（`TypeError: fetch failed` 的根因在 cause 里）。改为单参数 `this.logger.error(inspect(exception))`（Nest `Logger.error` 会把第二个字符串参数按「像不像堆栈」分流成 stack / context，非 Error 的 inspect 文本会被当成 context）。级别与响应不变。顺带记一条事实：过滤器对非 `HttpException` 回的是 HTTP 200 + 业务码（脚手架「统一返回格式」的既有约定，401 例外）——本批没动。
- **冒烟命令的子进程环境**（§4 只写了「不带 `TIANSHU_TOKEN`」）：改成对齐镜像而不是开发机 shell——按前缀剥掉整族 `TIANSHU_*` 与整族 `NODE_*`，再只设脚本自己的 `NODE_ENV=production`（runner 段的 `ENV`；服务端启动路径按它分支，最初的演示实际是在 development 下跑的）、`NODE_PATH`、`TIANSHU_DATA_ROOT` 与两个钩子变量。父环境设了 `NODE_V8_COVERAGE` 时另给子进程一个空串（Node 的 `child_process` 会把它回灌给子进程，自有键挡得住）。
- **冒烟命令的布局**：仓库里的配置在 `src/config/config.yml`（计划原写 `config/`）；`generated/prisma-pg` 是 gitignore 的生成物，在场才拷、缺了打一行、**不代跑** `prisma:generate:pg`（实证：无令牌成功路径不经过它）；`prisma/` 的拷贝不带 `local.db*` 与 `.env`；「挪 bundle」实现为「拷进布局 + 立刻把备份写回」（仓库与系统临时目录不同盘时 rename 是 `EXDEV`）。
- **`--block` 与校验次序**：名字去空白；不在放行表里的名字是用法错（退出 2）——终审实测 `--block "foo, playwright-core"` 是假 PASS。便宜的校验（白名单根、根锁闭包、`--block` 的名字）排在构建之前，坏 Dockerfile / 锁 / 拼错几秒就红。`dist/` 的两个文件各自还原，写回失败点名文件并以非零退出；临时层级删不掉只告警、不改冒烟结局。
- **Playwright 三处钉**：`playwright-core/browsers.json` 不在包的 `exports` 里，`createRequire(...).resolve('playwright-core/browsers.json')` 抛 `ERR_PACKAGE_PATH_NOT_EXPORTED`——改为解析 `playwright-core/package.json` 再取同目录；它由两个 workspace 各自声明、被提升装在根 `node_modules`（计划注释写「不是服务端声明的依赖」不准）。两条 Dockerfile 正则行首锚定。
- **模拟的两条边界（写进了脚本文件头）**：原生 `import()` 的裸说明符不认 `NODE_PATH`、布局里没有 `app/node_modules`——监听安全闸之前若有这种 import，模拟里一律失败（漏向假红；今天闸之前没有）；钩子里 `.prisma/…` 是有意豁免（镜像里由 `prisma generate` 现生成、不是锁条目）。

### 6.2 取证

- 每个任务先红后绿（TDD 证据在各任务报告）。修复波的每一条也有红证据：临时去掉 `DRIVER_MISSING` 的 code 支 → 生产形状两条红、消息支两条绿，去掉消息支 → 反之（两端各做一遍，恢复后孪生源码零改动）；Dockerfile 的 chromium revision 临时改错 → 真实 Dockerfile 那条红；过滤器在改之前 cause / 可枚举属性 / 非 Error 四条红；两条正则临时去锚 → 夹具红；旧冒烟脚本对 `--block " foo, playwright-core "` 假 PASS。
- 终审（最强模型）在终树上自己跑了一遍门，并做了几项探针：按真实选项跑 esbuild 看 `import()` 的产物形态、从 CJS 文件原生 `import()` 一个缺失的包、机械比对 `external` 前后各 41 条、按 TypeScript AST 数每个改动文件的函数长度、`--block "foo, playwright-core"` 的假 PASS。修复波修的是测试与文档，生产代码在这几处本来就对。

### 6.3 门（终树 `187df7f9`，控制者重跑）

- 服务端：`npx eslint "{src,test}/**/*.ts" --max-warnings 0` 退出 0；`npx tsc --noEmit -p tsconfig.json` 0；jest 七个套件 94/94（两个守护、过滤器 spec、三个 `db-client` spec、真实装配主 App 的 `session-resume`）。
- 桌面：`graph-db-driver-missing` / `graph-typed-inputs` / `demo-app-graphs` 三个文件 27/27；`npm run typecheck` 0。
- 根：`npm run check:drift`——60 对、告警 1（既有的 `graph-repository`）/ 错误 0，`graph-db-client diff 0（基线 0）`。
- 本批动过的十四个文件 prettier 检查干净。
- 冒烟命令：`--skip-build` PASS（0）；`--block playwright-core` 退出 1、尾部 `Cannot find module 'playwright-core'`；`--block foo` 退出 2；未知参数退出 2；继承了 `NODE_OPTIONS` / `NODE_DEBUG` / `TIANSHU_DB_URL` / `TIANSHU_TOKEN` 时照样 PASS、被剥变量那一行只列名字；完整跑（含 `npm run build`）PASS（0）。每次之后 `dist/src/main.js` 是 7366 字节的 tsc 产物、系统临时目录无残留布局。
- 没跑的（按 2026-12-27 口径，每批只跑改动面的门）：全量 vitest / jest 对照、服务端真浏览器 E2E、mobile typecheck。

### 6.4 行为变化

- **工作流的数据库节点（两端）**：批量路径上驱动缺席 / 连不上，失败码从通用归因变成 `node:db db_connect_failed`，与单语句路径对称；单语句路径上驱动缺席从 `db_query_failed` 变成 `db_connect_failed`。仓内没有按这两个码分流的生产消费者，`retryAsync` 不看错误类。
- **无头服务端日志**：被全局异常过滤器接住的异常改经 Nest `Logger` 输出——`HttpException`（含业务异常）是 `warn`、其余是带堆栈 / `[cause]` / 可枚举属性的 `error`，带 `[HttpExceptionFilter]` 上下文、走 stderr（此前是每个异常一行 `console.log`、走 stdout）。响应体与状态码不变。
- **开发机**：`npm run smoke:image` 会临时把 `dist/src/main.js` 换成 bundle 再写回；`build-bundle.mjs` 的产物末行指向 `main.js.map`。

### 6.5 留在台账的

- P2-20 (a)（真 docker）仍开着；P3-285（守护边界——本批清掉反方向那一处，其余条件触发）、P3-287（②③）仍开放；P3-288…P3-291 是本批延后的观察项；人眼清单在计划末尾。
