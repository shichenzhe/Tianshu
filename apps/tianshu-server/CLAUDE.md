# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概述

天枢无头服务端（tianshu-server）——NestJS + Fastify + Prisma + TypeScript，monorepo 三端之一（`apps/tianshu-server`）。脚手架出身 shu-nestjs-starter（commons 分层沿用模板）；`@tianshu/protocol` / `@tianshu/core` 经根 npm workspaces 链接（消费 dist 产物，改共享包源码后 `npm run sync:core` 重建）。

## 开发命令

```bash
# 开发调试（watch 模式）
npm run start:dev

# 构建
npm run build

# 单元测试（Jest，rootDir=test）
npm run test

# Lint
npm run lint

# 镜像启动冒烟（本机没有 docker 时模拟容器启动路径的前半段，见下「镜像启动冒烟」节）
npm run smoke:image                  # 完整跑：先 npm run build 再打 bundle，约 3–4 分钟
npm run smoke:image -- --skip-build  # 用现有 dist/，约 15 秒；--block <包>[,<包>…] 额外拦掉若干包（反向演示）

# Prisma
npm run prisma:generate   # 生成客户端
npm run prisma:reset      # 重建 SQLite + seed 初始 admin
npm run prisma:migrate    # 迁移（开发）
npm run prisma:migrate:pg # 迁移（开发，PG 变体 --schema prisma/pg/schema.prisma）
npm run prisma:deploy     # 迁移（生产）
npm run prisma:studio     # 数据库 GUI

# relay / relay-admin（多租户中继，见下「relay 与 relay-admin」节）
npm run start:relay       # relay 本体独立进程（dist/src/relay/relay-main.js，需先 build）
npm run start:relay-admin # relay-admin 控制平面独立入口（dist/src/relay-admin/main.js）
npm run prisma:generate:ra # relay-admin 独立库 client 生成（--schema prisma/relay-admin/schema.prisma）
```

启动地址：http://localhost:3000，Swagger：/api-docs，管理端点：/actuator/health、/actuator/metrics（JSON 包裹）、/actuator/prometheus（Prometheus 抓取用）

## 代码架构

### 分层

- **src/commons/** - 通用层（与业务无关，新项目直接复用）
  - `auth/` - JWT+Basic 双认证：strategy / guard / decorator（`@Public` `@JwtAuth` `@Roles` `@AccessContext`）/ JwtAuthService
  - `codec/` - JSON 序列化编解码（JsonDateTime 装饰器等）
  - `config/` - config.yml 加载（configuration.ts）与各段配置实体
  - `database/` - PrismaModule/PrismaService
  - `log/` - Winston 按日轮转日志工厂
  - `web/` - ResponseInterceptor（统一包装）、HttpExceptionFilter（`@Catch()` 兜底：`HttpException` 含业务异常记 `warn`、其余经 `inspect` 记 `error`——堆栈 / `[cause]` / 可枚举属性都在；响应约定不变——401 之外一律 HTTP 200 + 业务码，`ErrorCodeFactory.get`）、请求日志/JSON 序列化拦截器、management/（health + metrics）
  - `query/` - QueryFilter/QueryResult 通用列表查询
  - `entity/` - StandardEntity（审计字段）、OperateContext/Operator
  - `exception/` - BusinessException + ErrorCode 枚举与工厂
  - `util/` - 通用工具（date.util、password-encrypt）
- **src/modules/** - 业务模块（参考 user 模块结构）：
  `xxx.controller.ts` + `xxx.service.ts` + `xxx.repository.ts` + `entity/`（库表实体 + querydecoder + queryfilter）+ `dto/`
- **src/config/config.yml** - 全部运行配置

### 请求流

Fastify → JwtAuthGuard/RolesGuard → 拦截器前置（RequestLogger 等）→ ValidationPipe → Controller → Service（抛 BusinessException）→ 拦截器后置（ResponseInterceptor 包装 `{code, message, data}`）→ HttpExceptionFilter 兜底

（即 Nest 实际执行序：middleware → guards → interceptors(前) → pipes → controller → interceptors(后) → filters）

### 路由约定

- 全部 POST 风格业务接口（create/query/getById/update/delete）
- 需登录：`@UseGuards(JwtAuthGuard)`；限角色：`@Roles(UserType.admin)` + RolesGuard
- 免登录接口：`@Public()`
- 获取当前操作者：`@AccessContext() operateContext: OperateContext`

### 数据库

- Prisma ORM，默认 SQLite（`prisma/local.db`），PostgreSQL 变体 `prisma/pg/schema.prisma`（派生脚本 `prisma/derive-pg.mjs` 产物）
- 不使用外键（`relationMode = "prisma"`），关联在 service 层维护
- 主要表：`user`、`operation_log`、`option`
- 枚举 `UserType`：`admin` / `user`

## relay 与 relay-admin（多租户中继）

完整部署与协议文档见 `README-relay.md`（单租户 static token / 多租户 jwt 双场景，spec 2026-11-03）。

- **relay 本体** `src/relay/`：纯 `node:http` + `ws` 转发面，不依赖 Nest——`npm run start:relay`（跑 dist，需先 build）。双鉴权模式互斥：`--token`（static 单租户，现状）/ `--auth-pubkey`（jwt 多租户，Ed25519 验签 + 三租户闸门 4005/4006/4007 + CRL 拉取）；`relay-client.ts` 是被控端接入件（AK 三要素 env `TIANSHU_RELAY_ADMIN_URL/AK_ID/AK_SECRET`，续期单源 `@tianshu/core` relay-credential）
- **relay-admin 控制平面** `src/relay-admin/`：运营方服务（公共中继 SaaS），Nest 独立入口 `dist/src/relay-admin/main.js`（`npm run start:relay-admin`，缺省端口 8412/`RA_PORT`）——租户用户/AK 管理（明文仅一次、库内 sha256）、access JWT 签发（Ed25519）、吊销 CRL 名单 + kick 即时联动、在线视图；复用脚手架 commons（全局 JWT 守卫/统一包装/异常过滤；token/revocations 两协议端点走路由级 RelayProtocolFilter 直出真状态码）
- **独立库**：`prisma/relay-admin/schema.prisma`（ra_user/ra_access_key/ra_audit_log/ra_admin_user），与业务库物理隔离。env `RA_DATABASE_URL`（**生产必须绝对路径**——相对缺省锚 schema 目录，dist 运行会漂移）；dev 首建 `prisma:generate:ra` → `RA_DATABASE_URL=file:./data/relay-admin.db npm run prisma:push:ra`（**push 无 env 直接报错**，prisma CLI 不读 service 层缺省）→ 同 env `prisma:seed:ra`（单管理员 admin，一次性口令打控制台）
- **密钥/联动 env**：`RA_INTERNAL_SECRET`（与 relay `--internal-secret` 同一秘密——kick/stats/CRL 控制信道；与 Ed25519 密钥分域）、`RA_RELAY_BASE_URL`（kick/stats 联动目标；缺失/不可达 **warn-degrade**——禁用照常、CRL 不受影响）、`RA_DATA_DIR`（Ed25519 私钥落点 `<dir>/keys/relay-access.pem` 0600；公钥自私钥派生，**勿读伴随落盘公钥文件**——换私钥后陈旧陷阱）、`JWT_SECRET`（管理员登录，脚手架 .env 同款）
- **RA 路由不入主 OpenAPI**（独立入口）：改 relay-admin 控制器不会触发 `check-openapi-fresh` 门禁——守护靠 `test/relay-admin/` jest 套件；relay 独立镜像 `Dockerfile.relay`（零业务代码，最终层仅 5 个 relay js + ws + 协议常量包）

## 生命周期 Hook（HK 批 3，spec 2026-12-19 §5.11 / §5.13）

- 门面本体是 `@tianshu/core/hooks` 的宿主无关类 `HookHost`；本仓
  `src/core/hooks/hook.service.ts` 的 `HookService extends HookHost` 只做
  依赖注入（`hook-deps.ts` 生产依赖装配；令牌 `HOOKS_DATA_ROOT` /
  `HOOKS_DEPS`——后者测试经 `overrideProvider` 注入假执行器，生产为 null）。`HooksModule` 导入
  `TranscriptModule` 与 `EventBusModule`；`ChatCoreModule` 与 `TeamModule`
  各导入一次（全进程单例）
- **不挂 Nest 销毁钩子**：`PrismaService.onModuleDestroy` 断库且 Nest 按
  模块注册逆序调用——`SessionEnd` 结算走 `shutdownAndExit` 第三参
  （`app.close()` 之前，见 `main.ts`）；`app.close()` 带 3 秒兜底时限——有
  SSE 客户端在线时到时强收连接再退（裁定 R115）
- 事件集 10/12：无头端没有成员派发，`SubagentStart` / `SubagentStop` 不
  触发；没有自动压缩策略，`PreCompact` 在显式 `session/compact`（`trigger`
  为 `manual`）与首步溢出恢复用的压缩轮（`trigger` 为 `auto`，2026-12-31
  会话压缩加固批 3）触发
- **Stop 续跑的流式形态**（2026-12-31 会话压缩战线清欠批 4，设计
  `docs/superpowers/specs/2026-12-31-chat-single-terminal-design.md`
  §5 ST9，与桌面 `chat.service.ts` 同形 twin）：Stop 评估要求续跑的非末轮
  不下发自己的 `finish`，回合包装层在下一轮起跑前推非终态 chunk
  `{ type: "round-end"; reason: "continuation" }`；一次发送恰好一个终态
  （`finish` / `error`）、总在所有 `round-end` 之后——过界后被停止补推
  `finish`，过界后抛错逃逸由 `closeCrossedSend` 补推带 `quiet` 的终态
  `error` 再上抛，扣下 finish 之后编排器异常逃逸由同形的
  `closeHeldTurn` 兜底（2027-01-01 补充修复；两端 `crossings` 同批改为
  `WeakSet<AbortController>`；调用方自己必发终态的入口两处都不补推：`run` 的第二参
  `{ failureTerminal: "caller" }`，按 `AbortController` 登记在
  `callerTerminals`——审批恢复入口 `resumeRestoredApproval` 失败时自己发
  `APPROVAL_RESUME_FAILED`）；`chat-runner.service.ts` 的 `turnEmitter` /
  `finishHeld` / `emitHeldFinish` / `crossings` / `emitRoundEnd` /
  `closeCrossedSend` / `closeHeldTurn` 与桌面同名同义、经 `options.onChunk` 发。SSE 与 relay
  原样透传，自研客户端对认不出的 chunk 类型应忽略
- 多成员部署须知：批准引用工作空间内文件的命令 = 信任该工作空间全部写者
  （成员经会话 `write` 工具对工作空间内路径免审）——建议只批准引用工作
  空间外的命令（spec §5.11，裁定 R118）
- 审阅端点在 `modules/team/hooks.controller.ts`（四端点全 `@TeamFace('owner')`，
  DTO 内联）；门面错误码 `HOOK_NOT_FOUND` / `HOOK_WORKSPACE_UNBOUND` 翻译
  为 `NotFoundException`，经 `TeamStatusFilter` 直出 404、信封 `message`
  恰为错误码
- 裸装配 `TeamModule` 的测试图须有全局 `ConfigModule`（`TranscriptModule`
  的工厂注入 `ConfigService`）——`createTeamTestApp` 已带
- 无头端无总开关；无人值守链路（automation / 编排图 / UI 测试）不注入
  hooks；http hook 直连（无网络门）
- 改 `packages/tianshu-core/src/hooks/` 后须 `npm run sync:core`（jest 经
  `@tianshu/core/dist/hooks` 读 dist）

## 模型装配与会话事件（2027-01-01 会话压缩战线清欠批 4 补充修复）

- **仅自适应思考的 Claude 不传采样参数**（设计
  `docs/superpowers/specs/2027-01-01-chat-single-terminal-followup-design.md`
  §2）：`@langchain/anthropic` 1.5.12 对 id 以下列前缀开头的模型——
  `claude-opus-4-7` / `claude-opus-4-8` / `claude-opus-5` / `claude-sonnet-5` / `claude-fable-5` / `claude-mythos-5` / `claude-mythos-preview`
  ——带了 `temperature` ≠ 1 / `topP` ≠ 1 / `topK` 就在客户端抛错（请求没发出去）。
  `src/core/provider/model-factory.ts` 的 anthropic 分支先过共享包的
  `splitAnthropicSampling`（`packages/tianshu-core/src/anthropic-sampling.ts`；判定与
  适配器同为裸 `startsWith`，表外模型不猜），丢了参数经 `noteAnthropicSamplingDrop`
  提示一次（每个模型 id 每进程一次、有提示口才登记）；提示口在 `ChatCoreModule` 的
  `AnthropicSamplingDropInstaller`（`OnModuleInit`，与 `SecurityGateInstaller` 同款）里
  注册，接 Nest `Logger`。**模型工厂不引入日志器**——它与桌面工厂是 `check:drift`
  的 twin 对（`langchain-model-factory`，基线 24、容差 2），两端逐行同形
- **已读游标推进了才广播**：`SessionService.markSessionRead` 只在请求的 `messageId`
  大于库里的 `lastReadMessageId`（空按 0）时才发 `session.updated`，响应体不变——
  移动端每次重拉都上报已读，此前无条件广播形成「上报 → 广播 → 重拉」的环

## Lint 豁免纪律（LD 批，2027-01-02，台账 P2-2）

- typed-lint 的豁免只许**单行、带理由**：`// eslint-disable-next-line <规则> -- <理由>`
  （或 `/* eslint-disable-next-line … -- 理由 */`），写在被豁免行的上一行。**禁止**
  文件级 / 块级 / 裸 `eslint-disable` 与 `eslint-enable`——`test/lint-directives.spec.ts`
  读源码文本守护。理由写事实（这个形态为什么是有意的、动它会破坏什么）。
- `npm run lint` 与 CI 带 `--max-warnings 0`：任何告警（含过期失效的豁免指令）都会红。
  豁免不再需要时随手删，「未使用的指令」自己会红。
- 测试面只在 `eslint.config.mjs` 里关了两条规则（`@typescript-eslint/require-await`、
  `@typescript-eslint/unbound-method`——桩回调为对齐签名写成 `async` 而体内无 `await`、
  断言直接引用端口方法，这两条在测试里只有噪音）；其余规则照常，测试里要豁免同样走
  单行带理由。
- 不要为了让类型检查过去而写 `declare module 'x'` 的 `any` 声明（LD 批删掉了
  `src/core/graph/vendor-decls.d.ts`——它把九个可选模块（邮件 / 表格 / 数据库 / 文档
  解析）简写成 `any`，吞掉 283 条违规）：
  缺类型就声明对应的包 / `@types/*`（见下一节）。

## 服务端 import 到的包（与它的 `@types`）必须自己声明（LD 批）

- `apps/tianshu-server/package.json` 必须声明服务端源码 import 到的每个包；包不自带
  类型时（`pg` / `oracledb` / `mssql` / `better-sqlite3` 等），类型所在的 `@types/<包>`
  也要声明。本机与 CI 的工作区齐全、全都绿，只有镜像构建会红：Docker builder 只拷根
  `package.json` 与锁、`packages/*` 两份清单和 `apps/tianshu-server/package.json`（根
  `.dockerignore` 排除桌面端），靠桌面端依赖提升才装得到的包在镜像里装不到。
- `test/declared-imports.spec.ts` 守护四条规则（提取与判定在
  `test/helpers/import-specifiers.ts`；声明来源经服务端 tsconfig 的编译选项解析——
  `test/helpers/declaration-providers.ts`）：
  1. 值写法的 import（`import … from` / `import()` / `require()` / 裸 `import`）必须声明包本身；
  2. `import type` 声明包或 `@types/<包>` 即可；
  3. 解析到的声明所属的包也要声明；
  4. `scripts/build-bundle.mjs` 的 `external` 里、不在 runner 白名单（`Dockerfile` 给
     bundle 写的 `dependencies` 键）的包，`src/**` 下只许 `import type` 或动态加载——
     静态 import 一个镜像里不装的包会让服务端启动即崩（2026-11-25 起的 SQLite 驱动
     就是这样，2027-01-02 才修）。
- **进 bundle 必坏的包才进 `external`**：原生二进制（`better-sqlite3` / `bcrypt`）、
  Prisma 链、按自己安装目录找文件的包（`playwright-core`——它的 `package.ts` 按
  `__dirname/..` 找 `package.json`，打进 bundle 后镜像启动即崩）。要随 runner 安装的
  同时加进 `Dockerfile` 的 bundle 白名单（守护常量 `RUNNER_SHIPPED` 与 Dockerfile 文本
  互检；`MUST_BE_EXTERNAL` 钉住必须外置的条目）。
- **本机没有 docker、CI 没有镜像构建步骤**：动了镜像布局（`Dockerfile` /
  `scripts/build-bundle.mjs` / 启动路径上的 import）之后，先跑 `npm run smoke:image`
  （下一节），再在有 docker 的机器上 `docker build` 并启动容器到 `/actuator/health`
  通过（台账 P2-20 (a)）。

## 镜像启动冒烟 `npm run smoke:image`（LS 批，2027-01-02，台账 P2-20 (b)）

- **它替代什么**：LD 批的两处镜像启动阻塞（SQLite 驱动静态加载、`playwright-core` 被
  打进 bundle）本机与 CI 全绿、只有真镜像会红，各存活一到五周。这条命令在没有
  docker 的开发机上把容器启动路径的**前半段**走一遍——`scripts/smoke-image.mjs`：
  `npm run build` → `node scripts/build-bundle.mjs` 打出与镜像同款的真 bundle → 按
  Dockerfile runner 段的层级摆进系统临时目录（`app/` = `/app`：bundle、`prisma/`、
  `generated/prisma-pg`，cwd 也是它；`config/` = `/config`）→ 预载
  `scripts/smoke-image-hook.cjs` 起 bundle：只放行 bundle 白名单（Dockerfile 的
  `dep('…')`）在根锁里的依赖闭包——等价于 runner 段 `npm ci --omit=dev` 的安装集合，
  其余外部包的解析一律 `MODULE_NOT_FOUND`。
- **成功判据**：子进程输出里有 `[安全拒绝启动]`（`src/commons/web/listen-host.ts` 的
  监听安全闸；子进程不给令牌）——到达这里意味着启动路径上的模块闭包解析得通。
  退出码 0 = 走到安全闸、1 = 失败（打印输出的末 40 行）、2 = 用法错。
- **子进程环境是镜像的、不是 shell 的**：整族 `TIANSHU_*` 与整族 `NODE_*` 都剥掉
  （shell 里的 `TIANSHU_DB_URL` / `TIANSHU_LOG_DIR` / `TIANSHU_TEAM_KEY` 会带偏模拟或把
  秘密漏进子进程；`NODE_OPTIONS` / `NODE_DEBUG` / `NODE_TLS_REJECT_UNAUTHORIZED` 同理会
  改变子进程的启动），再设 `NODE_ENV=production`（runner 段的 `ENV`；服务端启动路径按它
  分支）、`NODE_PATH`（服务端 `node_modules` 在前、根 `node_modules` 在后）、
  `TIANSHU_DATA_ROOT`（布局里的 `data/`）。父环境设了 `NODE_V8_COVERAGE` 时另给子进程
  一个空串——Node 的 `child_process` 会把这个变量从父环境回灌给子进程，自有键挡得住。
  继承了 `TIANSHU_*` / `NODE_*` 时成功输出里多一行列出被剥掉的变量名（只有名字）。
- **便宜的校验先行**：白名单根、根锁闭包、`--block` 的名字对放行表都排在几分钟的
  `npm run build` 之前，坏 Dockerfile / 锁 / 拼错几秒就红。
- **`--block <包>[,<包>…]`**：额外拦掉放行表里的包，演示守护真的在守——
  `npm run smoke:image -- --skip-build --block playwright-core` 应当退出 1，输出尾部是
  `Cannot find module 'playwright-core'`（LD 批修掉之前的启动崩溃）。名字会去空白；不在
  放行表里的名字（拼错、或不在白名单的依赖闭包里）是用法错、退出 2——拼错的 `--block`
  不许静默变成「什么都没拦」。
- **它会临时改 `dist/`**：tsc 产物 `dist/src/main.js` 与 map 先读进内存，bundle 摆进
  布局后立刻写回——两个文件各自还原，写回失败会点名文件并以非零退出（此时
  `dist/src/main.js` 留着 bundle，跑 `npm run build` 即恢复）；跑完 `dist/` 仍是
  `npm run build` 的产物。被强行打断（Ctrl+C）时 `finally` 不保证执行：同样重跑
  `npm run build`；临时目录 `%TEMP%\tianshu-smoke-image-*` 可手动删（脚本自己删不掉时
  只打一行告警、不改冒烟结局）。`--skip-build` 要求 `dist/` 是 `npm run build` 的产物。
  `prisma/` 的拷贝不带 `local.db*` 与 `.env`（开发库与密钥不该进临时目录）。
- **没覆盖到的**：DB 初始化之后（`ensureDatabase` 在监听之后才跑；无令牌成功路径按
  `config.yml` 落 SQLite 引擎，不 require `generated/prisma-pg`）、runner 段 `npm ci` 与
  `prisma generate` 的产物（这里用的是本机 `node_modules` 与生成物；`.prisma/client` 在
  钩子里是有意豁免的——镜像里由 `prisma generate` 现生成、不是锁条目）、容器里的浏览器
  执行——真 `docker build` 仍要在有 docker 的机器上做（台账 P2-20 (a)）。另一条边界：
  原生 `import()` 的裸说明符不认 `NODE_PATH`，布局里没有 `app/node_modules`——监听安全闸
  之前若有这种 import，模拟里一律失败（漏向假红）。POSIX 下的 `npm run build` 分支没在
  实物上跑过（2027-01-02 时）。
- **Playwright 三处钉是断言不是注释**：`test/declared-imports.spec.ts` 末尾的
  describe 断言 Dockerfile 基座 tag 的版本 = 根锁 `playwright-core` 的版本、
  Dockerfile `UITEST_BROWSER_PATH` 的 chromium revision = 已装
  `playwright-core/browsers.json` 的 revision（后者经 `playwright-core/package.json`
  取同目录——`browsers.json` 不在包的 `exports` 里）。两条正则行首锚定（`^FROM …` /
  `^ENV UITEST_BROWSER_PATH…`），注释里提到同样字样不会抢在真正的指令前面。升 Playwright
  时 `FROM` 的 tag 与 `UITEST_BROWSER_PATH` 一起改；Dockerfile 里两个写法变了就同步改守护
  的两条正则。

## 开发规范

- 文件名 `kebab-case`；变量/函数 camelCase；类 PascalCase
- Prettier：单引号、tabWidth=2、printWidth=80、分号、trailingComma=all
- 业务错误一律抛 `BusinessException` + `ErrorCode`（见 commons/exception），不要裸抛 HttpException
- 列表查询继承 QueryFilter，配 querydecoder 转换为 Prisma where
- 新表实体继承 StandardEntity（含审计字段 creator/updator/时间戳）

## 脚手架专有

> 模板遗产节（2026-12-02 注）：以下为 scripts/init.mjs 的模板占位符机制说明；本仓占位符已于建仓时消费（name/author 定型）。monorepo 根 `npm run init` 仅作用于桌面端（委托 `-w apps/tianshu-desktop`），本节仅供模板溯源。

本仓库是脚手架模板，源码中内置 3 个占位符，由 `npm run init` 交互式替换（幂等，可重复运行，记录写入 `shu-init.json`，已 gitignore）：

- `tianshu-server` - 应用名（package.json `name`、config.yml `app.name`、Swagger 标题、prometheus tag）
- `shichenzhe` - 作者（package.json、LICENSE）
- `` - 仓库地址（留空则移除 repository 字段）

JWT 签名密钥不入库（spec §13 项 6）：`npm run init` 生成随机值写入 `.env`
（`JWT_SECRET=...`，已 gitignore）；手工方式 `openssl rand -hex 32`。未配置时
启动打安全告警并以进程级随机秘密垫底（JWT 登录跨重启不可用；天枢远控面走
`TIANSHU_TOKEN` 不受影响）。
