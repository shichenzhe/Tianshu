# 台账 P2 清偿批 1（设计）

> 2027-01-01。复杂度台账里两条不需要用户定口径的 P2 欠账：无头端删尾不清压缩态（P2-17）、
> uitest 浏览器缓存半截不降级（P2-4 的前一半）。用户 2027-01-01 回「继续」同意做掉这两条。

## 1. 背景与范围

| 条款 | 内容                                              | 来源           |
| ---- | ------------------------------------------------- | -------------- |
| PD1  | 无头端删尾覆盖压缩点即清压缩态（桌面同构）        | 台账 P2-17     |
| PD2  | 浏览器缓存的伴随文件校验与坏目录自愈（双端同源）  | 台账 P2-4 前半 |

不做：P2-4 的后半（无缓存、网络挂住时每次都要等满下载超时才降级——要引入「下载失败后的冷却」，
冷却多久是产品口径，另议）；P2-14 / P2-15 与各条「待用户定」的 P3；人眼、推送。

## 2. PD1：无头端删尾覆盖压缩点即清压缩态

**现状与根因**（`apps/tianshu-server/src/core/chat-runner.service.ts`）：`regenerate` 删
`id >= targetId`、`editAndResend` 删 `id > target.id`，之后直接 `streamAndPersist`。会话行上的
`summary` / `compactedUpToId` / `compactedKeptFromId` / `compactedKeptToId` 只有压缩提交
（`commitCompaction`）在写；删尾留痕 `recordTruncate` 也不带 `compactTrigger`。删到压缩点之后，
下一轮的模型历史仍按「压缩点之后 ∪ 保留窗口」过滤——压缩点之前的原文全被滤掉，模型手里只剩一份
已被删消息的摘要。

**桌面参照**（`chat.service.ts` 的 `truncateAfterAndStream`）：`clearsCompact = compactedUpToId != null
&& tailIds.includes(compactedUpToId)`；为真时 `updateSummary(sessionId, null, null)`（仓储一次写四列为
空）、`recordTruncate` 的入参加 `compactTrigger: "clear"`、另调 `recordCompact(sessionId, "clear")`
（幂等补一条 `compact_boundary(clear)`，不依赖 truncate 任务读库晚于清态的时序）。

**PD1-1 判定**：被删的行里有压缩点那一条（压缩点在且落在被删区间内）才清。删尾在压缩点之后时摘要、
压缩点、保留窗口都不动。

**PD1-2 清态**：会话行四列一次置空——`summary` / `compactedUpToId` / `compactedKeptFromId` /
`compactedKeptToId`。保留窗口只引用压缩点之前的行，压缩点被删时窗口随之失效，所以要一起清。

**PD1-3 原子性**：删行与清态在同一个 `$transaction` 里（`editAndResend` 已有事务，追加一项；
`regenerate` 改成事务）。删行成功、清态之前崩溃会留下「压缩点指向已删行」——正是本条款要修的状态。
这一点比桌面的「先删行、再清态」更严，桌面不动（另记观察项）。

**PD1-4 留痕**：`recordTruncate` 的入参在清态时带 `compactTrigger: "clear"`，并紧随其后调
`recordCompact(sessionId, "clear")`（两处都是 fire-and-forget，与桌面同形）。

**PD1-5 通知**：不新增事件。`regenerate` / `editAndResend` 的回合收尾本就发 `session.updated`，
控制端届时重拉会话。

## 3. PD2：浏览器缓存的伴随文件校验

**现状与根因**（`apps/tianshu-desktop/electron/domains/ai/uitest/binary-resolver.ts`；服务端逐行同源的
`src/modules/team/uitest-browser-supply.ts`）：cached 判定 = 「`INSTALLATION_COMPLETE` 标记在 + 递归找到
可执行文件」，无标记时的「自愈收编」= 「找到可执行文件」。两处都不看主程序启动要加载的伴随文件。
本机缓存实物（chromium-1255 / 159.0.8154.6，win64）：`chrome.exe` 4 MB、`chrome.dll` 318 MB、
`chrome_elf.dll` 2.8 MB、`icudtl.dat` 10 MB——`chrome.exe` 只是加载器，本体在 `chrome.dll`。标记与
`chrome.exe` 都在而 `chrome.dll` 被杀软隔离或解压半截时，每次都判 cached，每次启动都失败，既不降级
系统 Edge 也不重下；无标记的同类残留还会被收编、补上标记，从此恒 cached。

**PD2-1 伴随文件清单**（缺了主程序起不来、各版本发布包里必然有的；宁少勿多——列错名字会把好目录
判坏）：

| 平台   | 相对可执行文件                                   | 伴随文件                                                     |
| ------ | ------------------------------------------------ | ------------------------------------------------------------ |
| win32  | 同目录                                           | `chrome.dll`、`chrome_elf.dll`、`icudtl.dat`                |
| linux  | 同目录                                           | `icudtl.dat`、`snapshot_blob.bin`、`v8_context_snapshot.bin` |
| darwin | 上两级目录（`.app/Contents`）下的 `Frameworks/` | 至少一个 `*.framework` 条目                                  |

win32 三项在本机缓存实物上核过；linux 与 darwin 取自发布包布局，这台机器上没有实物可核——由 PD2-3 兜底。

**PD2-2 标记内容**：`INSTALLATION_COMPLETE` 从空文件改为一段 JSON：`{"absentAtInstall": string[]}`——
装好那一刻就缺的伴随文件名。旧版的空标记（以及读不出 JSON 的）按 `absentAtInstall: []` 读，即
「装好时齐全，清单里的都要有」。

**PD2-3 判定流程**（`resolveChromiumBinary` 开头）：

| 标记 | 可执行 | 伴随文件                        | 结果                                   |
| ---- | ------ | ------------------------------- | -------------------------------------- |
| 无   | 无     | —                               | 下载                                   |
| 无   | 有     | 齐全                            | 自愈收编：补执行位、写标记 `[]`、cached |
| 无   | 有     | 缺                              | 坏目录：先移除，再下载                 |
| 有   | 有     | 缺的都在 `absentAtInstall` 里   | cached                                 |
| 有   | 有     | 缺的有清单外                    | 坏目录：先移除，再下载                 |
| 有   | 无     | —                               | 下载（现状：归位时清场）               |

下载解压归位后：补执行位 → 记下此刻仍缺的伴随文件 → 写标记（`absentAtInstall` = 这些名字）→
`downloaded`。**新解压出来的目录本来就没有的伴随文件不算坏**：如果某个平台 / 版本的实物与 PD2-1 的清单
不符，第一次会多下一次，之后按标记照常 cached——清单写错的代价被限定为一次重下，而不是每次重下。
反过来，装好之后才丢的伴随文件（标记里没记）照旧判坏、重下。

**PD2-4 双端同源**：`binary-resolver.ts` 与 `uitest-browser-supply.ts` 的共享段逐行同改（漂移巡检里
`uitest-browser-supply` 这一对的登记写明「标记 / cached 判定必须双端同改」）；`BinaryResolution` /
`BrowserResolution` 类型名分叉不动。

**PD2-5 不做**：启动失败后的自愈（校验过了、启动仍失败时不作废缓存）；下载失败后的冷却（见 §1）。

## 4. 测试策略

| 条款 | 测试                                                                                                                                                                              |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PD1  | 无头端 `test/core/session-transcript.spec.ts`（真库 + 脚本模型）：`regenerate` 与 `editAndResend` 各一条——先压出压缩态，再删到压缩点：会话行四列为空、`truncate` 带 `compactTrigger: "clear"`、落 `compact_boundary(clear)`；一条反向用例——删尾在压缩点之后，摘要与压缩点原样、`truncate` 不带 `compactTrigger`、不新增边界 |
| PD2  | 两端各一组（桌面 vitest / 无头端 jest，形状互为移植）：有标记缺伴随文件 → 重下；无标记缺伴随文件 → 不收编、重下、不写标记；伴随文件齐全 → 照旧 cached / 收编；下载前坏目录已移除（下载失败也不留）；新解压就缺的伴随文件记进标记、第二次不再下载；装好后才丢的 → 判坏重下；mac 缺 `Frameworks` → 不判 cached。既有用例的夹具按平台补齐伴随文件 |

## 5. 设计期裁定

| 编号 | 裁定                                                                                     | 理由                                                                       | 错了的代价                                       |
| ---- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------ |
| D-1  | PD1 删行与清态同一个事务，比桌面严                                                        | 中间崩溃留下的正是要修的状态；`editAndResend` 已在事务里，追加一项即可     | 替身测试的 prisma 桩要补 `$transaction`           |
| D-2  | 伴随文件清单只列三个平台各自的启动必需项，linux / darwin 不在本机可核的范围由标记兜底    | 无法离线核对实物；把不可核的假设的代价限成一次重下                         | 清单漏项：某种半截形态仍被判 cached（与现状持平） |
| D-3  | 标记带内容而不是另起一个清单文件                                                         | 标记本来就在「装好」那一刻写；读不出内容按旧语义兼容，存量安装零迁移       | 解析失败的标记被当成齐全——与现状持平             |
| D-4  | 判坏的目录在下载前移除                                                                   | 半截目录留着没有任何用处；留在原地还会让「下载失败后的状态」说不清         | Windows 上文件被占用时移除失败 → 本次降级 Edge    |
| D-5  | P2-4 后半（下载失败后的冷却）不在这批                                                    | 冷却时长是产品口径                                                         | 慢网下无缓存的会话每次仍要等满下载超时（现状）   |

## 6. 风险与回退

- PD1：只影响「删到压缩点」的删尾；压缩态的读取方（历史装配、转录投影）不用改——它们看到的只是
  「这个会话没有压缩态」。
- PD2：清单写错最多多下一次（PD2-3）；移除坏目录失败本次降级系统 Edge。回退 = 还原这两个文件。
- 真浏览器冒烟（`npm run test:e2e:uitest`）用的就是本机那份真实缓存：改完后它必须照常命中 cached。

## 7. 台账

P2-17 清偿关账；P2-4 划掉前一半、后半留在原条目；PD1-3 的桌面侧（删行与清态不在一个事务）记一条
P3 观察项。

## 8. 执行期记录（2027-01-01）

计划 `docs/superpowers/plans/2027-01-01-p2-debt-batch1.md` 三个任务（Task 3 为执行期追加）都已实现、
过任务评审与整批终审（fable，按领域拆两份，各回一份 With fixes、无 Critical；一次修复波 + 范围化复审），
提交在本地 `main`（未推送）。逐条的执行期勘误在计划末尾，这里只记影响设计与台账的几条：

- **PD1-4 的取证点**：`compactTrigger` 是 `recordTruncate` 的入参、不在落盘的 `truncate` 记录行上——
  测试在门面入参上断言（桌面 `chat-truncate-transcript.test.ts` 同法）。§4 测试策略里「`truncate` 带
  `compactTrigger: "clear"`」读作入参。
- **PD1-3 的实现**：`editAndResend` 既有事务追加一项、`regenerate` 由裸 `deleteMany` 改成事务；两处走
  `regenerate` 的相邻 spec 用真库，替身不需要补（D-1 担心的代价没有发生）。§4 的测试策略与计划的 Review
  Focus 第 1 条都没给出「同一事务」的回归钉——终审补上：真库上用 SQLite 触发器让清态失败，断言两个入口
  都拒绝且尾部行、四列原样（整批终审的修复波）。
- **执行期追加（台账 P3-235 提前清偿）**：实现者补跑 `test/sdk-contract.spec.ts` 时抓到一条基线红——`a7fe4084`
  给 `graph-library/pull` 补齐桌面字面表、重生成 `openapi.json` 与 `sdk/api-types.d.ts`，两条守卫转绿。无头端
  `pretest` 的产物新鲜度预检不受影响（按设计是纯 mtime 比较，任何一次构建之后都会要求先 `sdk:generate`）。
  它不属于本设计的条款，裁定与代价在 SDD 台账的「Ruling（P3-235 提前）」，收尾后以计划末尾的执行期勘误为准。
- **PD2-3 之外的一处加固**（Task 2 评审 Minor 3）：伴随文件的 `stat` 与 darwin `Frameworks/` 的 `readdir`
  只把 `ENOENT` / `ENOTDIR` 当缺，其它错误码上抛、本次降级 channel——否则一次瞬时的 EPERM / EBUSY 会把
  好目录判坏、整个删掉再重下。标记的读取与可执行文件的查找口径不变。
- **PD2 的测试覆盖**（Task 2 评审 Minor 1–2、终审 B）：补了「移除坏目录失败 → 本次降级且目录仍在、零下载」
  （Review Focus 第 5 条）、「非空标记 + 清单外缺失 → 判坏重下」、旧版空标记命中 cached 时不被改写、标记
  坏形状、linux / darwin 的两段式，两端各一份；桌面在 `downloaded` 时补日志、两端降级文案补上新来路。
- **§5「错了的代价」栏的两处订正**（终审）：D-4「判坏的目录在下载前移除」在杀软持续隔离伴随文件且判定
  不变时，会变成每次运行都删目录重下（改动前是零下载但每次启动即失败）——重下没有上限，冷却 / 上限要同时
  盖住「无缓存」与「判坏之后重下」两种来路，记进台账 P2-4 后半与 P3-273 (c)；D-2 的「最多多下一次」
  默认下载能成——离线时这一次会降级 channel 且没有浏览器（P3-273 (b)，人眼探针见计划末尾）。spec 遇到
  杀软这类外部施害者，代价要按时序（隔离落在写标记之前还是之后）展开写。
- **§7 台账的落点**：P2-17 关账、P2-4 划掉前半（后半留在原条目并扩写来路）、P3-270（桌面删行与清态不在
  一个事务）；评审延后的 Minor、spec 层残留与终审点出的既有行为进 P3-271…P3-278。
