# specs 目录导读与代号索引

代码注释与 CLAUDE.md 大量引用本目录中的 spec 文档与内部代号。本 README 是唯一的代号解码入口——读注释遇到看不懂的编号时，从这里查。

## 目录约定

- `YYYY-MM-DD-<主题>-design.md` —— 设计文档（含裁定/Ruling 记录，多数有 `§N` 章节）
- `YYYY-MM-DD-<主题>.md` —— 同主题的执行文档（Task 拆分与实施记录）
- `../plans/` —— 执行计划（较早期的批用 plans，后期并入 specs 同名文档）
- 前史说明：本仓库为单根历史（首个 commit `53632244`），git log 无法考古更早的双仓时代；本目录文档是唯一历史来源。

## 注释代号体系

| 形态 | 含义 | 如何定位 |
|---|---|---|
| `R\d+`（如 R62） | 需求/裁定编号 | 见下方「R 编号分段索引」；**注意早期 spec 各自从 R1 编号**，需结合注释上下文主题消歧 |
| `T\d+`（如 T15） | **spec 局部 Task 号**，无全局意义 | 先定位所属 spec（看注释上下文/文件主题），再在该 spec 的执行文档中查 Task 清单 |
| 两字母前缀（HD/GA/TB/RC/FA/UD/WH/PL/AL/CU/LT/AR/EN/PA/DR…） | 批次/专题缩写，可带 `-T\d+` 任务号 | 见「批次前缀 → 主 spec」表 |
| `A\d+ 批`（如 A2 批） | 批次任务号 | 主要属 mobile-desktop-gap（10-25）与 unify-langchain（10-15），二义警示见文末 |
| `spec §N` | 某份 spec 的第 N 节 | 通常注释邻近处已给出 spec 主题/日期；按主题在目录中检索文件名 |
| `Ruling N` / `裁定 N` | 设计过程中的决策记录 | 在对应 spec 的 design 文档中搜 `Ruling` 或 `裁定` |
| `mirror` | **改名前的本项目**（现 Tianshu；桌面端仓旧名） | 注释中 "mirror X" = 旧名时代的同路径文件；"mirror 面/域" = 桌面端被控面（server-face）的对应实现 |
| `四期N线` / `一期`~`三期` | uitest 域的阶段-战线划分 | 见 11-26 起的 uitest 系列 spec |

## 批次前缀 → 主 spec

| 前缀 | 主题 | 主 spec |
|---|---|---|
| HD | 单 UI 多主机架构（host-datasource，含 HD-T 任务号） | 10-19-host-datasource-design |
| HD-A2 / HD-P3 | HD 批的 A/P 系列任务 | 10-20-mobile-align-design |
| GA | graph/automation 域融合批（GA-T3 运行保留、GA-T4 executor 投影、GA-T6/T8 编排遥控） | 10-17-tool-bridge-design、10-27-webhook-console-ui-batch |
| TB | tool bridge（无头端回调桌面工具） | 10-17-tool-bridge(-design) |
| RC | 共享 core 收编重构（RC-T1 协议单份、RC-T3 物理搬入） | 11-04-desktop-apps-migration |
| FA | remote files（远程文件面） | 10-20-remote-files(-design) |
| UD | ui drive（UI 遥控） | 10-17-ui-drive(-design) |
| WH | webhook console | 10-27-webhook-console-ui-batch |
| PL | 个性化库（pers-lib） | 10-18-pers-lib(-design) |
| AL / CU | HD 批内任务前缀 | 10-19-host-datasource-design |
| LT | mobile render align | 10-23-mobile-render-align-design |
| AR | 红队审查整改批（audit-remediation，AR-T1 假红根除/T2 迁移器/T3 drift 消亡令/T4 team key 可见化/T5 chat 拆分/T6 Windows 冒烟/T7 复杂度台账） | 12-05-audit-remediation(-design) |
| EN | uitest 工程版战线（EN1-EN16：configJson/vars/loop-branch/matcher/datasets/retry/netMocks/HAR/网络记录/AI 推导/自愈升级/视觉/trace/批并发/flake 率/失败聚类） | 12-07-uitest-engineering(-design) |
| PA | uitest 感知与动作战线（PA1–PA8：快照修复与定向/iframe 作用域/iframe 感知与编写面/动作补齐/文件上传/对话框与下载断言/会话工具面对齐/录制器对齐） | 12-10-uitest-perception-action(-design)；批 4a 计划 ../plans/12-12-uitest-perception-action-batch4a；批 4b 计划 ../plans/12-14-uitest-perception-action-batch4b；批 4c 计划 ../plans/12-15-uitest-perception-action-batch4c；批 5 计划 ../plans/12-16-uitest-perception-action-batch5；补充修复计划 ../plans/12-16-uitest-recorder-change-select |
| DR | uitest 桌面端界面重做战线（DR1–DR81；批 1 用例库 / 批 2 运行结果 / 批 3 详情与编辑 / 批 4 概览与收尾）。`DR\d+` 是这份 spec 自己的条款号（如 DR22），不是 R 编号。计划级的裁定代号是另一套：批 2 `R-n`、批 3 `B3-n`（如 B3-7）、批 4 `B4-n`（如 B4-17），各自只在那份计划里连续，正文见各计划文件头的「裁定一览」与末尾的「执行期勘误」 | 12-19-uitest-desktop-ui-redesign-design；批 1 计划 ../plans/12-19-uitest-desktop-ui-redesign-batch1；批 2 计划 ../plans/12-20-uitest-desktop-ui-redesign-batch2；批 3 计划 ../plans/12-21-uitest-desktop-ui-redesign-batch3；批 4 计划 ../plans/12-22-uitest-desktop-ui-redesign-batch4 |
| TR / HK | 会话记录 JSONL 化与生命周期 Hook 战线（TR-T1..T10 记录面：core 记录模块/桌面接线/导入导出/服务端同构；HK 批 2 桌面 hook / 批 3 服务端 hook） | 12-19-session-transcript-hooks(-design)；批 1 计划 ../plans/12-19-session-transcript-hooks-batch1；批 2 计划 ../plans/12-20-session-hooks-batch2；批 3 计划 ../plans/12-20-session-hooks-batch3；挂账清偿批计划 ../plans/12-21-session-hooks-parkings；挂账清偿批 2 计划 ../plans/12-21-session-hooks-parkings-batch2；挂账清偿批 3 计划 ../plans/12-21-session-hooks-parkings-batch3 |
| RM | 会话记录保留期 + 个人记忆本地文件（RM-T1..T7：core 归一与按龄清扫 / 桌面门面与设置 / 无头端配置 / 记忆文件真源迁移 / 界面）；裁定编号 RM1–RM38（字母前缀，不与任何 R 号撞号；RM22–RM27 为执行期续编，RM28–RM33 为清偿批，其中 RM33 为清偿批终审修复波续编；RM34–RM38 为清偿批 2，spec §14） | 12-22-transcript-retention-memory-file(-design)；计划 ../plans/12-22-transcript-retention-memory-file、清偿批 ../plans/12-22-transcript-retention-memory-file-parkings 与清偿批 2 ../plans/12-22-transcript-retention-memory-file-parkings-2 |
| CH | 会话压缩加固战线（CH1–CH17；批 1 防坏 / 批 2 质量 / 批 3 溢出恢复）。`CH\d+` 是这份 spec 自己的条款号（如 CH4），不是 R 编号；设计期裁定 `D-1`…`D-10` 在 spec §11；计划级的裁定代号是另一套：批 1 `C1-n`、批 2 `C2-n`、批 3 `C3-n`，各自只在那份计划里连续，正文见各计划文件头与末尾的「执行期勘误」 | 12-30-session-compaction-hardening(-design)；批 1 计划 ../plans/12-30-session-compaction-hardening-batch1；批 2 计划 ../plans/12-30-session-compaction-hardening-batch2；批 3 计划 ../plans/12-30-session-compaction-hardening-batch3 |
| A2/A4/A5/A7/A9/A10 | mobile-desktop-gap 批任务（A2 另见 unify-langchain，二义） | 10-25-mobile-desktop-gap |
| ST / CW / PB | 会话压缩战线清欠批 4（2026-12-31）：一次发送一次终态（ST1–ST11：协议非终态 chunk `round-end`、桌面主进程与渲染层、无头端 twin、移动端）/ 内置模型目录补现役 Claude 窗口（CW1–CW6：15 个条目、覆盖层认 `max_input_tokens`）/ 中途裁剪的真模型探针（PB1–PB5）。`ST\d+`、`CW\d+`、`PB\d+` 是这份 spec 自己的条款号，不是 R 编号；设计期裁定 `ST-R1`…`ST-R5`、`CW-R1`…`CW-R3`、`PB-R1` 在 spec §10；计划级的裁定代号是另一套 `P-n`（`P-1`…`P-9`，只在那份计划里连续），正文见计划文件末尾的「执行期勘误」 | 12-31-chat-single-terminal(-design)；计划 ../plans/12-31-chat-single-terminal |
| ST / CW / RD / SP / PB | 会话压缩战线清欠批 4 补充修复（2027-01-01）：仅自适应思考的 Claude 不传采样参数（SP1–SP5）/ 模型表单的上下文窗口默认留空与输出上限按生效窗口校验（CW1–CW5、F-11、F-14）/ 已读游标没推进不广播（RD1–RD2）/ 过界补推的三处收口（ST1–ST3）/ 探针四条与目录一条（PB1–PB4、CT1）。`SP\d+`、`CW\d+`、`RD\d+`、`ST\d+`、`PB\d+` 是这份 spec 自己的条款号，不是 R 编号——**与上一行清欠批 4 的 CW / ST / PB 编号各自独立、含义不同**（引用时带上「补充修复」）；裁定 `F-1`…`F-14` 在 spec §9，正文与执行期勘误在计划文件末尾 | 01-01-chat-single-terminal-followup(-design)；计划 ../plans/01-01-chat-single-terminal-followup |
| PD | 台账 P2 清偿批 1（2027-01-01）：无头端删尾覆盖压缩点即清压缩态（PD1-1–PD1-5）/ 浏览器缓存的伴随文件校验与坏目录自愈（PD2-1–PD2-5，双端同源）；执行期追加清偿台账 P3-235（`graph-library/pull` 的两处协议守卫与 SDK 产物）。设计期裁定 `D-1`…`D-5` 在 spec §5，执行期记录在 spec §8 与计划末尾的「执行期勘误」 | 01-01-p2-debt-batch1(-design) |
| PC | 合并后清欠小批（2027-01-02）：执行位断言经 chmod 桩的调用记录判（PC1，台账 P3-278）/ 桌面解析入口在途共享（PC2，台账 P3-277）/ `DB_STEP_ROW` 夹具补齐复核两列（PC3，台账 P3-269 ③）/ `graph-library` 段数旧注释订正（PC4，台账 P3-274 的注释一项）。执行期记录在 spec §8 与计划末尾的「执行期勘误」 | 01-02-post-merge-cleanups(-design)；计划 ../plans/01-02-post-merge-cleanups |
| FG | 混版本能力门控（2027-01-02，台账 P2-9）：带 frames 的用例只交给认得 frames 的执行端——能力项 `uitestFrames` 按运行时 core 实况上报（无头端特征探测 + 执行器守卫）/ 桌面发布口 `GET info` 现取门控 / 团队面四入口经 `useFramesGate` 门控（详情读不到时 fail-closed，404 除外）。执行期记录在 spec §8 与计划末尾的「执行期勘误」 | 01-02-uitest-frames-capability-gate(-design)；计划 ../plans/01-02-uitest-frames-capability-gate |
| LD | 服务端 typed-lint 豁免清偿（2027-01-02，台账 P2-2）：512 → 32、余下的全是带理由的单行豁免——豁免指令守护 / 测试面两条规则归位 + lint `--max-warnings 0` / 幽灵依赖守护（四条规则）+ 服务端自己声明 import 到的包与类型；随批修掉镜像启动路径的两处存量阻塞（SQLite 驱动按需加载、`playwright-core` 外置随 runner 安装，spec §5.8）。执行期记录在 spec §5.7–§5.8、§8 与计划末尾的「执行期勘误」 | 01-02-server-typed-lint-suppressions(-design)；计划 ../plans/01-02-server-typed-lint-suppressions |
| LS | LD 清欠小扫（2027-01-02，台账 P3-282…P3-287 与 P2-20 (b)）：过滤器改走 Nest `Logger`（`HttpException` 记 warn、其余经 `inspect` 记 error）、数据库节点「驱动没装 / 连不上」的失败码在批量路径上与单语句对称（`db_connect_failed`，两端孪生）、bundle 末行的 sourcemap 地址改对、豁免守护的行正则去掉行尾锚点、Playwright 三处钉变成断言、镜像启动冒烟命令 `npm run smoke:image`（本机没有 docker 时模拟容器启动路径的前半段）。执行期记录在 spec §6 与计划末尾的「执行期勘误」 | 01-02-ld-sweep(-design)；计划 ../plans/01-02-ld-sweep |

## R 编号分段索引

2026-11-26 起 uitest 系列批将 R 号跨批连续使用（R24→R110）；更早的 spec 各自从 R1 编号。

| 段 | 主 spec（省略 `2026-` 前缀与 `.md`） |
|---|---|
| R1-R8 | 09-05-ai-p3-input-permissions(-design)（另被 11-26-uitest 引用） |
| R9-R16 | 11-26-uitest(-design)（R11-R16 另见 10-13-changes-tab） |
| R14-R23 | 10-14-browser-use(-design) 与 11-27-uitest-scheduled-regression(-design) 重叠段 |
| R17-R18 | 11-27-uitest-scheduled-regression(-design) |
| R24-R41 | 11-27-uitest-visual-vault(-design)（三期：视觉基线 + 凭据 vault） |
| R42-R58 | 11-28-uitest-server-team-auth(-design)（四期一线：团队鉴权） |
| R59 | 11-28-uitest-server-team-auth(-design) |
| R60-R73 | 11-28-uitest-central-case-library(-design)（四期二线：中心用例库） |
| R74 | 11-29-uitest-server-execution-design（四期三线：server 执行） |
| R75-R84 | 11-29-uitest-team-credential-vault(-design)（四期四线：团队凭据 vault） |
| R85-R100 | 11-29-uitest-server-execution(-design)（部分见 11-30-uitest-team-notification） |
| R101-R110 | 11-30-uitest-team-notification(-design)（四期五线：通知关注） |
| R1-R242 | 12-19-session-transcript-hooks(-design)（HK 战线**自成编号**，不与 uitest 连续：批 2 R1–R72 = §5.12，批 3 R73–R122、挂账清偿批 R123–R135、挂账清偿批 2 R136–R162、挂账清偿批 3 R163–R178、挂账清偿批 4 R179–R215 与挂账清偿批 5 R216–R242 = §5.13 的「执行期裁定」表——与上面 uitest 的 R24–R110 段撞号，见下「已知二义性警示」） |

## 已知二义性警示

- **A2**：unify-langchain 批（10-15）与 mobile-desktop-gap 批（10-25）都用 A2；executor.ts 等核心文件的 "A2 批" 多指前者（agent 循环改造）。
- **P0/P1**：至少四个来源——ai-module 阶段（09-03/09-04）、wechat-ui-p0 的任务号（P0-T1..T12）、host-datasource 的任务号（P1-T1..T5）、design-docs-improvements（P0-1/P1-3）。必须靠注释上下文主题判断。
- **T 编号**：每份 spec 自己的 Task 1..N；"T15" 在不同 spec 中指不同任务，**永远不要脱离 spec 单独检索 T 号**。
- **早期 R 号重叠**：R11-R23 段 changes-tab / browser-use / scheduled-regression 三家撞号。
- **R 号（Hook 战线）**：`12-19-session-transcript-hooks(-design)` 自成 R1–R242，与 uitest 系列的 R24–R110 段大面积撞号。hook / 会话记录相关代码注释里的 R 号以该 spec 为准（批 2 R1–R72 查 §5.12，批 3 R73–R122、挂账清偿批 R123–R135、挂账清偿批 2 R136–R162、挂账清偿批 3 R163–R178、挂账清偿批 4 R179–R215 与挂账清偿批 5 R216–R242 查 §5.13 的「执行期裁定」表）；注释首次引入时带主题词（如「R115（统一收口兜底时限）」）便于反查。

## 维护约定

新批次 spec 落地时：若是新前缀，在「批次前缀 → 主 spec」表加一行；若延续 R 连续编号，在「R 编号分段索引」扩展段落。代号在代码注释中首次引入时，应给出主题词（如 "R62（team vault 凭据发布）"），便于本表反查。
