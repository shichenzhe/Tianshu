# 合并后清欠小批（2027-01-02）设计

> 代号 **PC**（Post-merge Cleanups）。来源：台账 P2 清偿批 1（2027-01-01）收尾时入册的延后项里，不需要用户定口径、可以随手清掉的四件；外加台账 P3-269 的第 ③ 项（远端 uitest AI 判定批 2 / 3 / 4 合入之后仍然成立）。
> 计划：[2027-01-02-post-merge-cleanups.md](../plans/2027-01-02-post-merge-cleanups.md)。台账：[complexity-budget.md](../../architecture/complexity-budget.md)。

## 1. 目标

| 代号 | 台账 | 一句话 |
|---|---|---|
| PC1 | P3-278 | 两份孪生测试里 7 条执行位用例在 Windows 上常红——改成每个平台都能当门用 |
| PC2 | P3-277 | 桌面解析入口 `resolveBinaryForHost` 在途共享——录制器与测试宿主冷缓存并发首启只下载一份 |
| PC3 | P3-269 ③ | `tests/uitest/uitest-ipc.test.ts` 的 `DB_STEP_ROW` 夹具补齐复核结论两列（与库表同形的 13 列） |
| PC4 | P3-274（注释两项） | `graph-library/*` 的「八端点 / 八段」旧注释订正为九 |

四件都不改用户可见的行为，只有 PC2 改一处桌面主进程的生产代码。

## 2. 非目标

- 下载链的生产代码不动：`binary-resolver.ts` ↔ `uitest-browser-supply.ts` 孪生零改动，漂移基线（66）不变。
- P3-274 的其余各项（`readdir(...).catch(() => [])` 吞全部错误码、伴随文件只查在场不查完整性、标记写入非原子、`absentAtInstall` 永久豁免、PG 变体上的数组事务没实测）是既有口径，不在本批。
- P3-270（桌面删行与清态不在一个事务）、P3-272（pull 的响应装饰器）、P3-273（伴随文件校验的 spec 层残留）、P3-275 / P3-276（待用户定）与 P2-4 后半、P3-271 不在本批。

## 3. PC1 执行位断言经 chmod 桩的调用记录判

### 3.1 现状

`ensureExecutableBits` 对路径含 `MacOS` 目录段的文件、以及文件名命中 `EXECUTABLE_NAMES` 的文件调 `chmod(full, 0o755)`。两份孪生测试都用 `statSync(p).mode & 0o777` 断言等于 `0o755`。Windows 上 Node 的 `chmod` 只能翻只读位，`stat` 回的权限位恒为 `0o666`（或 `0o444`），于是：

- 桌面 `tests/uitest/binary-resolver.test.ts` 4 条用例红（「无标记+mac 布局可执行齐全 → 自愈顺带补执行位（含 helpers）」「无标记+mac CFT 真名主二进制 → 自愈收编命中（真名路径造例）」「mac 布局：主二进制与 Frameworks helpers 均补 0o755，非可执行不误伤」「linux 布局：顶层 chrome（EXECUTABLE_NAMES 命中）补 0o755」）；
- 服务端 `test/team/uitest-browser-supply.spec.ts` 3 条用例红（真名路径造例 / mac 布局 / linux 布局）。

另有两条断言在 Windows 上**空转**：「win32 权限位无语义：整体跳过 chmod」里的 `modeOf(chrome.exe) & 0o111 === 0`，以及「Info.plist 等资源文件保持无执行位」——Windows 上任何文件都满足，chmod 有没有被调根本没测到。

### 3.2 取舍

- **A（选）：经桩的调用记录断言 `chmod` 被调。** Windows 上断言 `chmod(路径, 0o755)` 被调过该路径；其余平台仍断权限位本体。用例的其余断言（零下载 / 补标记 / `source`）在每个平台照跑。两份测试文件本来就有 chmod 的桩——桌面是 `vi.mock("node:fs/promises")` 工厂里的闸（`chmodGate`，ESM 具名导入 `vi.spyOn` 拦不到），服务端是 `jest.spyOn(fsPromises, 'chmod')`——加一份调用记录即可，生产代码零改动。
- **B（不选）：`it.skipIf(process.platform === "win32")` 整条跳过。** 写法最短，但 Windows 开发机上连「自愈收编零下载 + 补标记」也一起不测了；而 Windows 正是本机与多数团队成员的开发平台。
- 「跳过 chmod」与「Info.plist 不误伤」两条断言改成对调用记录断言（调用记录为空 / 目标不含 Info.plist）——每个平台上都是真断言。

### 3.3 口径

- 助手两份文件同名 `expectExecBitRestored`：桌面版读 `chmodGate.calls`（模块级闸里的记录，`beforeEach` 清）；服务端版第一参是文件级 `beforeEach` 建的透传 spy（`afterEach` 还原）。
- 调用记录在每个平台都记（零成本），只在 Windows 分支上读；失败时留在记录里便于诊断。
- 被断言的路径与 `ensureExecutableBits` 里 `path.join(current, entry.name)` 拼出来的是同一台机器上的同一种拼法，按字符串全等比。
- 服务端「chmod 抛错」用例原有的局部 `chmodSpy`（`mockRejectedValue`）改名 `chmodFailSpy`，避免与文件级登记变量遮蔽；它在自己用例里 `mockRestore`，下一条用例的 `beforeEach` 会重建透传 spy。

## 4. PC2 桌面解析入口在途共享

### 4.1 现状

`resolveBinaryForHost`（`uitest-ipc.ts`）每次调用都跑一遍 `resolveChromiumBinary`。两个宿主各有自己的并发去重——`UitestHost` 的 `launchPromise`、`RecorderHost.start()` 的 `startPromise`（`204a1d67` 起）——但互不相识，却共用同一个 `resolveBinaryForHost`（录制宿主那一处的装配断言钉着同一引用；测试宿主在该测试文件里被整体 mock，它的装配没有断言钉住）与同一个安装目录。冷缓存（首装，或台账 P2 清偿批 1 之后的「判坏重下」）时录制器与测试宿主同时首启，会各调一次解析、各下载一份，解压、移除判坏目录与归位 rename 交错。

### 4.2 做法

模块级在途登记 `inflightResolution`：有在途的直接返回同一个 promise；没有就发起并登记，落定（成功或抛错）即清。**不缓存落定结果**——缓存好不好由 `binary-resolver` 每次现判，判坏之后的自愈要在下一次解析里生效。留痕（`logBinaryResolution`）跟着那一次解析走，不跟着调用方走。

### 4.3 取舍

- **不放进 `binary-resolver.ts`**：那里是与无头端逐行同改的孪生共享段，改了要同改无头端并动漂移基线；无头端 `runOnce` 经 `browserLock` 串行、进程内不并发，没有这个竞态（这是执行器里的外部不变量，不是解析器自己的结构保证——边界记在台账 P3-279）。
- **在途登记不跨落定保留**：若缓存落定结果，同进程内缓存被判坏之后，下一次启动仍会拿到旧的解析结果。
- `resolveBinaryForHost` 从 `async` 函数改成返回在途 promise 的普通函数——调用方都是 `await`，或把它透传给 `resolveBinary` 装配位（装配断言钉的是同一个导出引用），无行为差异。

### 4.4 行为变化

录制器与测试宿主并发首启时，后到者等先到者的那一次解析。那一次解析若抛错，两个调用方同样收到拒绝，登记随之清掉。抛错的来路不是下载链（它内部 catch 后降级系统浏览器），而是解析之前的前置步骤——`readChromiumRevision()`（`playwright-core` 的 `browsers.json` 解析不了即抛）与 `uitestBrowserDir()`。

## 5. PC3 / PC4

- **PC3**：`DB_STEP_ROW` 加 `reviewStatus: "agrees"`、`reviewText: "页面与基线一致"`（放在 `diffImageRelPath` 之后、`startedAt` 之前，与 `schema.prisma` 里 `testStepResult` 的列序一致），注释点明 13 列齐。既有断言 `expect(result.steps).toEqual([DB_STEP_ROW])` 随之钉住「跑完的运行详情带回复核两列」。
- **PC4**：`apps/tianshu-desktop/tests/ai/console/protocol-package.test.ts`（能力清单处的注释）与 `packages/tianshu-protocol/src/server-event.ts` 四处（`CAPABILITIES` 的文档注释与行内注释、`ENDPOINTS.graphLibrary` 的段注释、载荷类型的文档注释）里的「八端点 / 八段」改「九」，带半句来路（2026-12-30 移动端接入批加 pull）。`server-event.ts` 里另一处「九端点面未列 toggle」说的是别的端点族，不动。

## 6. 代价与风险

- **PC1**：POSIX 分支的断言一字未改（仍是权限位本体）；本机是 Windows，只能验证 Windows 分支，POSIX 分支由 CI 覆盖。服务端多一个文件级透传 spy——对不改 chmod 的用例无影响。
- **PC2**：多一个模块级可变状态（与同文件的 `hostSingleton` 同形）。
- **PC3 / PC4**：纯测试与注释。

## 7. 验证

- 两份孪生测试在 Windows 上全绿（改前桌面 4 条、服务端 3 条红）；`tests/uitest/uitest-ipc.test.ts` 全绿（新增 3 条）。
- `npm run typecheck`、`npm run lint`、`npm run check:drift`（`uitest-browser-supply` 基线仍是 66）。
- 真浏览器冒烟 `npm run test:e2e:uitest`（PC2 动了桌面解析入口）。

## 8. 执行期记录

### 8.1 与设计的偏离

- **PC4 的清单不全（计划缺陷，执行期扩范围）**：§5 列的是桌面 `protocol-package.test.ts` 一处与协议包 `server-event.ts` 四处。执行期发现服务端还有四处同类旧数——`apps/tianshu-server/src/modules/team/team.module.ts` 的模块头注释、`test/graph-library/protocol-contract.spec.ts` 两处、`test/sdk-contract.spec.ts` 一处——同一个缺陷类，并入本批一并订正（评审补修 `f5597b5d`）。再搜一遍剩下的 `test/graph-library/graph-library.controller.spec.ts` 三处（文件头「Task 3：graph-library 八端点 HTTP e2e」等）是按当时批次范围写的描述——pull 另有带日期的 describe 与 `ENDPOINT_FACES` 表项——起初保留；整批终审后改判为一并订正，见 §8.4。
- **PC4 的「来路半句」**：计划给 `server-event.ts` 三处的字面替换串漏了 §5 要求的来路半句，任务评审点到后补上（`f5597b5d`）。
- **PC1 的 spy 类型**：计划里的 `ReturnType<typeof jest.spyOn<typeof fsPromises, 'chmod'>>` 在服务端的 TypeScript 5.9.3 + @types/jest 29.5.14 下不成立（`TS2344`：实例化表达式落在重载里约束为 `never` 的那一支），按计划预留的回落改成别名 `type ChmodSpy = jest.SpyInstance<Promise<void>, [PathLike, Mode]>`。
- **PC2 的用例 1 多一行底值**：「在途共享」用例在 `mockImplementationOnce` 之前设了一份持久的 `mockResolvedValue`——在途共享若被破坏，多出来的那次解析在 `-t` 过滤跑里没有既存实现可落、拿到 `undefined`，红会落在 `await Promise.all` 的 `TypeError` 上而不是次数断言上；有了底值，红恰落在 `expect(callsWhileInflight).toBe(1)`。

### 8.2 取证方式

- **PC1 的断言有没有牙**：实现者做了测试侧变异核验——把两份助手 Windows 分支里的 `0o755` 临时改成 `0o700`，桌面恰 4 条、服务端恰 3 条红（`expected false to be true`），还原后回到全绿。
- **PC2 的失败面**（任务评审 Minor 1）：「在途共享」用例原先在 `release(...)` 之前断言调用次数——回归时 `release` 永不被调，模块级在途登记挂着那个 pending promise，后面两条用例跟着以 `Test timed out in 5000ms` 红。补修把次数断言挪到落定之后，并用变异（登记照旧、首次调用多发一次解析）对照：改前 3 败、后两条超时；改后只有本条红在 `expect(callsWhileInflight).toBe(1)`、另两条绿（36ms）。
- **PC3**：`DB_STEP_ROW` 现为 13 列，与 `prisma/schema.prisma` 的 `testStepResult` 列序一致；既有断言 `expect(result.steps).toEqual([DB_STEP_ROW])` 随之钉住「跑完的运行详情带回复核两列」。

### 8.3 门（终树；提交号见计划末尾「执行期勘误」）

- Windows 开发机：桌面 `tests/uitest/binary-resolver.test.ts` 43 条全绿（改前 4 条红）；服务端 `test/team/uitest-browser-supply.spec.ts` 27 条全绿（改前 3 条红）；`tests/uitest/uitest-ipc.test.ts` 218 条全绿（+3）。
- 根 typecheck / lint、服务端 tsc 退出码 0；`check:drift` 只剩既有的 `graph-repository` 告警（`uitest-browser-supply` 66 / 基线 66）；真浏览器冒烟 82 / 82 断言组通过。
- **没验到的**：POSIX 分支（Linux CI / macOS）本机跑不到——断言文字未变，新增的对调用记录的断言在 POSIX 上与既有权限位断言同向；录制器与测试宿主真并发首启没有真机手测（冒烟是串行路径）。

### 8.4 整批终审的订正

- **§4.1 的病因原先写错**：初稿写「`RecorderHost` 没有去重」——不对，`RecorderHost.start()` 自 `204a1d67`（2026-12-06）起就有 `startPromise` 重入备忘录；缺的是跨宿主的去重。这句话来自台账 P3-277 入册时的表述，设计时没有对着代码核，被抄进了计划、生产注释与测试注释；终审点到后四处一并订正（修复波提交见计划末尾）。生产文件只动注释，行为不变。
- **协议注释里「载荷类型由 server controller 与桌面编排口共同消费」对第九段不成立**：pull 段由无头端控制器与移动端消费（桌面走自己的 `orchestration:graphLibraryPull`）——已补半句。
- **`graph-library.controller.spec.ts` 的三处「八端点」改判为一并订正**：其中一处是 `ENDPOINT_FACES` 表自己的注释（表里已有 pull，是在描述当前代码），另两处与已订正的同类文件头是同一把尺子。
- **边界入册（台账 P3-279）**：无头端的「不并发」靠执行器 `browserLock` 这个外部不变量；桌面「唯一漏斗」没有守卫；`expectExecBitRestored` 的调用记录分支只在 Windows 分支上跑、CI（桌面 macOS / Ubuntu、服务端 Ubuntu）只跑权限位分支；对调用记录的另两条断言（Info.plist 不被 chmod、win32 布局零次 chmod）不分平台；两个操作系统进程共用安装目录的竞态不在册。
