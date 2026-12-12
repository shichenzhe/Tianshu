# 复杂度预算台账（complexity budget ledger）

> AR-T7（spec [2026-12-05-audit-remediation](../superpowers/specs/2026-12-05-audit-remediation-design.md) §7 / Ruling 5）。
> 本台账是「复杂度税」的显式账本：每开一条新战线（新 capability 域/「五线」级批），所有既有战线的边界都要再付一遍组合成本——本表把欠账摆到台面上，避免欠息时再借新债。

## 冻结规则（Ruling 5）

1. **新战线开批前，P0 项必须清零**（P0 = 会在生产/用户面造成真实伤害的欠账）。
2. **P1 挂账续期须显式裁定留痕**：在对应条目追加「续期批次 + 理由」，无痕续期视为违规。
3. 台账随批更新：清偿即划线移除；新增欠账须入册（不许只活在 memory/口头）。

## P0（新战线冻结条件）

| # | 欠账 | 来源 | 清偿路径 |
|---|---|---|---|
| P0-1 | ~~relay 仅首帧 auth（连接期校验后不再验）~~ **主体已清偿（relay 多租户批 Task 5/6，AR 批核实划线）**：kick 即时拆存量（/internal/kick + registry 按 ak 反查断连）+ CRL 45s 周期补偿面（fail-static/fail-close 停机语义为 spec §5.3/§5.4 显式裁定——只拒新、永不拆存量）。登记于 2026-11-02（多租户批之前）——第三条台账假账。残余降级 P2-1 | 2026-11-02 安全审查遗留（多租户批已清偿主体） | ✅（残余见 P2-1） |
| P0-2 | ~~TOFU 无 UI（首次主机指纹信任无用户确认面）~~ **已清偿（2026-11-05 `4e644049`，AR 批核实划线）**：TOFU 确认仪式全链在座（connections.confirmFingerprint 钉扎+confirmedAt+重建 transport 强校验 / console IPC / ServerApi / E2eFingerprintCard pending-confirm 确认卡）。**台账教训**：AR-T7 初始台账（2026-12-05）从 2026-11-05 design-docs 审查报告抄录时未对照现状——该项审查当日即被清偿，登记时已是假账。台账抄录须逐项对照现状（与 T1 假红同理：账面信号可信度） | 2026-11-05 design-docs 审查（当日已清偿） | ✅ |
| P0-3 | ~~openSecret 未收口~~ **已清偿（批1A 凭证收口批，AR 批核实划线）**：原指控「chat.service 四处直读 provider 行未走 openSecret」——现状四读取点（chat-context-assembly/原 assembleContext、chat-aux-completions/原 polishText、chat.service loadFallbackModel、handover-summary）全部经 openProviderSecrets 解密后喂 createChatModel（AUTH_FAILED 风险不存在）。同 P0-2 教训：审查快照「需核实」项后来核实收口，台账抄录未对照现状 | 2026-11-05 design-docs 审查（批1A 已收口） | ✅ |
| P0-4 | ~~打包态快照指纹不匹配「记日志带伤启动」~~ **已清偿（2026-12-05，AR-T2 S3）**：阻断+对话框落地（Ruling 2），schema-mismatch.test 四形态守护 | v0.1.1 事故模式（红队审查攻击 3） | ✅ |

## P1（显式续期管理）

> OM 批（2026-12-06）收官：P1 全部清偿或终态登记（P1-1 lint 清偿、P1-4 迁移收编、P1-5 双端终态；P1-2/P1-3 维持既定清偿路径）。

| # | 欠账 | 来源 | 状态 |
|---|---|---|---|
| P1-1 | ~~server lint ~190 errors（subtree 上游债，根仓修会成冲突面）~~ **已清偿（2026-12-06，OM-S3）**：实况复核仅 34 个 prettier 格式错（`--fix` 清零，diff 纯格式无语义改动）——「~190 语义性错误」为过时数字，「subtree 冲突面」在单根历史下不成立（无上游）。CI server job lint 步已恢复（须在 prisma generate 后跑：generated 未入库，缺失时 type-aware 规则假红 1800+，worktree 实证）。残余 353 条 eslint-disable 压制消息降级 P2-2 | ci.yml 注释 | ✅（残余见 P2-2） |
| P1-2 | 桌面端 54 用例 Windows 平台假设（chmod/SIGTERM/路径分隔符） | 2026-11-02 裁定 | 已补 Windows test:packages 冒烟（AR-T6）；全量清偿另批 |
| P1-3 | drift 42 对消亡期限（2027-06-30；13 对已定性 permanent） | AR-T3 | 到期逐对处置：收编除册或升格 permanent |
| P1-4 | ~~ensure* 散点迁移（21 个）未收编单点 runner~~ **已清偿（2026-12-05，AR-T2 S2）**：schema 类十 ensure 收编 v8..v17，注册表+runner+逐步落账（migration-runner.test 四场景守护）；余 ensure*（TianshuData/webhook/face 等运行时服务类）不属迁移面 | AR-T2 spec | ✅ |
| P1-5 | chat.service.ts 拆分：3035→2066 行（AR-T5 五刀 2026-12-05 全落地——chat-context-assembly/chat-aux-completions/chat-approval-resume/chat-stream-orchestrator/chat-toolset 五模块迁出，每刀全量绿逐刀提交，累计 -969） | AR-T5 spec | **终态登记（结构到位，数字目标撤销）**：残余 2066 行为内聚编排门面——IPC 注册面 + 入口编排（send/sendRound/resumeTurn/regenerate/editAndResend/compact）+ 组装解析群（resolveAgentOptions/loadFallbackModel/collectSkills）+ 状态/快照面；进一步拆分为纯 IPC 搬家无实值。原 <800 行目标基于拆前结构估算，撤销。**server 侧同构五刀 OM 批 S4 已落地**（chat-runner.service.ts 2151→964 行，src/core/chat/ 五模块与桌面端同名对照，2026-12-06） |
| P1-6 | ~~prettier 默认尾逗号与 CLAUDE.md「无尾随逗号」矛盾~~ **已裁定清偿（2026-12-05，AR 批）**：改 CLAUDE.md 对齐工具链实况（trailingComma=all 即 prettier 3 默认、无独立 .prettierrc；改配置会引全仓格式大 diff 零收益——lint 债清偿批已按默认配置清完 631 处格式债） | memory 挂账 | ✅ |
| P1-7 | ~~@tianshu/protocol ServerEvent 类型面缺 teamVaultKey 字段~~ **已清偿（2026-12-05，AR 批 `188653c0`）**：server.connected 载荷补 `teamVaultKey?: { source: string; degraded: boolean }`（宽松口径与 desktop wire 一致）；消费侧 as 断言移除（复核保留为运行时防御）；packages 477/477 + desktop console 域 192/192 绿 | AR-T4 | ✅ |

## P2（残余小口，不冻结新战线）

| # | 欠账 | 来源 | 清偿路径 |
|---|---|---|---|
| P2-1 | ~~CRL 刷新成功后不拆存量命中连接~~ **已清偿（2026-12-05，AR 批 `984f2aad`）**：onRevocationsApplied 回调 + registry.kickTenant 接线（成功路径补偿面；fail-static 失败路径语义不动）；单元+集成双用例守护，与既有「fail-close 只拒新不拆存量」互补成边界对 | AR 批核实 P0-1 残余（2026-12-05） | ✅ |
| P2-2 | server 353 条 eslint-disable 压制消息（no-unsafe-member-access 122/no-unsafe-call 105/no-unsafe-assignment 65/require-await 52 等；热点 db-client.ts 173/checkpoint-store.ts 29 及 test/ 下）——已完成批次的主动压制，非新债 | OM-S3（2026-12-06 入册） | 清偿另批（spec 2026-12-06-om §5-H7） |
| P2-3 | uitest 存量缺陷四项（PA spec §0.2）：D2 iframe 内元素不可见不可操作 / D3 对话框被静默取消 / D4 录制勾选框与文件输入产出非法步骤 / D5 iframe 内点链接录出让顶层跳走的 goto。**D2 的重放执行面已随 PA 批 2 清偿（2026-12-11）**——带 `frames` 的步骤在重放与 server 执行上可定位并操作 iframe 内元素；**D2 的感知与编写面已随 PA 批 3 清偿（2026-12-12）**——快照给 iframe 内元素标 frame 路径并附图例、会话工具带 `frames` 入参且按 ref 可进 iframe、编辑器可编（spec §5）。D2 的录制面（录制器 frame 上下文、frame 内拾取）仍在，其余各项按 PA 批次推进 | PA spec 2026-12-10 读码与实测 | PA 批 4–5 清偿其余各面（D3 批 4c、D4/D5 与 D2 录制面批 5） |
| P2-4 | uitest 浏览器缓存半截不降级：`binary-resolver.ts` 的「自愈收编」与 cached 判定只看可执行在不在——标记与 chrome.exe 都在但缺主 DLL 时恒判 cached，launch 报 `spawn UNKNOWN` 而不降级系统 Edge（源码注释原标「风险接受」，2026-12-10 本机应验）；无缓存时慢网下每次要等满下载超时才降级 | PA 批 1 Task 5 前置核查发现 | 清偿另批：收编与 cached 判定加伴随文件校验，坏目录先移除再重下 |
| P2-5 | ~~`extract` / 元素级截图 / 失败步补捕的定位解析没有轮询窗：三处都只解析一次作用域与定位链，frame 路径某层未命中即时抛「定位链未命中」——SPA 动态插入 iframe 后紧接 `extract` 会间歇性红（act / expect / wait(selector) 每轮轮询重新解析，有窗）。`extract` 的单次解析是存量行为（主 frame 同样如此），frames 让它更容易撞上；补捕失败降级为无快照，不掩蔽原失败~~ **PA 批 4a Task 4（2026-12-12）清偿：extract / 元素级截图 10 秒窗、带 frames 的补捕 2 秒窗**（三处改走 `pollResolve` / `resolveWithWindow`；frame 路径永久性错误仍即时上抛；窗长固定、不随步骤 `timeoutMs` 收窄——连带后果见 spec §6、§14 与 P3-2；带 `maskLocators` 的元素级视觉步仍由 mask 前置段即时失败（`locatorRects` 单次解析）——余项见 P3-4） | PA 批 2 终审（2026-12-11 入册） | ✅ |
| P2-6 | ~~`act: scroll` 带 `frames` 仍是页面级滚轮：`frames` 只用于校验定位链，滚动走 `page.mouse.wheel` 不进 frame——滚的是鼠标指针所在的文档（通常是主页面），不保证落在 `frames` 指向的 frame，步骤却 passed。**编辑器一侧已随 PA 批 3 落地（2026-12-11，`071fbb8e`、`213b6083`）**——表单不给 scroll 提供「所在框架」区块、切到 scroll 即清 `frames`、拾取回填对 scroll 步不落 `frames`（spec §5）；执行面未变，经 JSON 模式、会话工具或中心库拉取进来的 scroll + `frames` 步骤照旧~~ **PA 批 4a Task 4（2026-12-12）清偿：带 frames 的 scroll 先 hover 框内目标再滚轮**（不带 frames 的 scroll 行为不变）。编辑器一侧自 PA 批 4a Task 8 起改为 scroll 进 frame——出「所在框架」区块、闸照查、切换动作不清 `frames`，上文批 3 的「不给区块、切到即清、拾取不落」随之撤销（spec §5、§6） | PA 批 2（spec §4 明写为边界；2026-12-11 入册） | ✅ |
| P2-7 | ~~`expect count` 的 `args.expected=0` 在元素不存在时恒失败~~ **已清偿（2026-12-11，`8aa75f87`；用户裁定「修」）**：`probeCount` 不再借用定位壳——定位链全不命中时实际数记 0，`expected=0` 首轮即通过、元素消失后照常通过（轮询保留）；frame 路径层未命中仍按定位失败计。会话工具 `uitest_expect` 的描述同步（原引导用 `visible` + `not` 绕行） | PA 批 2 终审实测（2026-12-11 入册；非 PA 批 2 引入） | ✅ |
| P2-8 | ~~`expect.maskLocators` 不在插值面~~ **已清偿（2026-12-11，`8aa75f87`；用户裁定「修」）**：`interpolateStep` 的 expect 臂新增 `maskField`，各涂色区域与 `locators` / `frames` 同口径插值；引用未定义变量抛 `UitestVarError` | EN12 工程版批 4 起的存量；PA 批 2 终审发现（2026-12-11 入册） | ✅ |
| P2-9 | 混版本下带 `frames` 的用例缺少能力门控（**仍开放**）：旧端或陈旧 core dist 把 `frames` 静默剥离后步骤落到主 frame——带 `not: true` 的断言与只带 `frames` 的 `wait for:"selector"` 假绿（主 frame 有同名元素时 `act` / `expect` / `extract` 与带 `locators` 的 `wait for:"selector"` 步骤本身也是，spec §13 第 2 项）；旧桌面编辑带 `frames` 的用例，回写会剥掉 `frames`，并可能经同步写回中心库。~~证据边界：桌面路径 O 与 server ⑥-b 两条 E2E 的夹具同站（两个 `127.0.0.1` 端口），跨站只有终审一次性探针~~ **夹具这一半已清偿（2026-12-12，`130561db`）**：两条 E2E 夹具的中间层改走 `localhost`（与顶层的 `127.0.0.1` 不同站），跨站结论固化进 E2E——桌面 40/40、server 50/50；证据边界随之收窄为「验证用的是本机 Windows 版 chromium-1255，Linux Docker 基座仍未走到；夹具服务尚未双栈监听（仍只监听 `127.0.0.1`）」（spec §13 第 3 项） | PA 批 2 终审（2026-12-11 入册） | 清偿另立小计划（协议 `CAPABILITIES` 增按运行时 core 自报的能力项，桌面发布与定时批两处门控） |
| P2-10 | PA 批 3 整分支终审及修复波复审延后的七项（已裁定不在终审修复波处理）：(a) frame 图例的层级分隔对无属性 iframe 有歧义——每层标签与层间分隔都用 ` > `，`f3=body > div > iframe` 看着像三层，两层无属性框的标签无从切分；建议每层加方括号，届时可连同给 `uitest_expect` / `uitest_extract` 加 `ref` 入参一并做；(b) `uitest_snapshot` 的标注阶段没有总限时、调用不在受控失败路径内——探测有 5 秒超时，其后的 `frameElement()` / `evaluate` / `count()` 没有；(c) ~~`wait` 摘要把 `networkidle` / `netMock` 印成 `selector`（`lib/display.ts` 的 `waitSummary` 落尾分支，存量失真；`tests/uitest/display.test.ts` 的两条 wait 断言已改钉「不加 frame 前缀」，不再把失真钉成基线）~~ **PA 批 4a Task 6（2026-12-12）清偿**：`waitSummary` 对 `netMock` / `networkidle` 各出本态摘要；(d) 观察：shadow DOM 里的 iframe 路径相对 shadow root、可能折不出（未验证）；(e) `probeKey` 对无前缀 ref 返回空串——只靠调用方（`uitest-frame.ts` 的 `nestedKeysOf`「前缀非空」）保证待解释集合不含空串，改它没有使用者可见的收益；(f) 切到 `url` / `title` 保留完整 `frames`（终审修复波按收窄后的裁定落地）之后的执行核边角——失败步的 aria 补捕（core `runner.ts` 只看 `frames` 非空：补捕目标变成残留路径指向的 frame，路径解析不到就没有快照）与插值（core `interpolate.ts` 对 expect 无差别插值 `frames`：残留路径里的 `${变量}` 未定义时该步 failed）不看形态，而表单与摘要都看不到这段 `frames`——驱动本身忽略它，不影响通过 / 失败的主路径；(g) 完整度闸不查 `frames` × `maskLocators` 的互斥（core `schema.ts`）——带 `maskLocators` 的 `screenshot` 步经「切到定位类 → 加框架层 → 切回 `screenshot`」可落库、重放时才被 `parseSteps` 拒收 | PA 批 3 整分支终审（2026-12-12 入册；(f)(g) 为同日修复波复审所记） | (a)(b) 随 PA 批 4 / 5 动到相应文件时；(c) ✅（PA 批 4a Task 6 清偿）；(d) 遇到实例再评估；(e) 动 `probeKey` 时；(f) 要么接受（表单切换即可产出 `url` / `title` + 完整 `frames` 的步骤），要么把「切过去时完整的也清」改回——动 `switchExpectMatcher` 或执行核的补捕 / 插值时一并裁定；(g) 给完整度闸加互斥检查，或动 `switchExpectMatcher` 时 |

## P3（观察与工具链缺口，不冻结新战线）

> PA 批 4a（2026-12-12）起设此级：不影响通过 / 失败主路径的行为观察与工具链缺口记在这里，免得只活在口头；是否处理逐项裁定。

| # | 欠账 / 观察 | 来源 | 清偿路径 |
|---|---|---|---|
| P3-1 | `act: scroll` 不带 `frames` 时 `locators` 只做校验、不决定滚轮落点（滚轮落在指针原先所在的文档）；带 `frames` 时已改为 hover 目标再滚轮——两套语义不一致，是否统一待定（统一成主 frame 也 hover 会改变存量行为）。另一观察：hover 自带 scrollIntoView——目标初始不在 frame 视口内时会先滚动该 frame 与必要的祖先（含主页面），滚轮的实际位移因此大于 `value`；E2E 夹具把目标放在 frame 顶部，未覆盖这个形态（后续可加一个「iframe 初始在视口外」的场景） | PA 批 4a 计划层裁定（2026-12-12 入册；不带 `frames` 的行为是存量，非 PA 批 4a 引入）；hover 副作用由 PA 批 4a 终审补记，2026-12-12 | 待定：统一须连同「不带 `frames` 的 scroll 行为不变」的兼容口径一并裁定；hover 副作用是否处理待定（可先加「iframe 初始在视口外」的 E2E 场景取证） |
| P3-2 | 带显式 `timeoutMs` 的 act 步在真跑里定位未命中时，驱动的窗尽拒绝与 runner 的同界定时器（`runner.ts` 的 act 分支走 `limit`、无宽限；expect 有 `EXPECT_GRACE_MS = 1_000`）同刻到期，runner 先到——detail 是「步骤超时（Nms）」而不是「定位链未命中」。**存量（main 上就有，非 PA 批 4a 引入）**；PA 批 4a 之后同样落在带 `locators` 的视觉断言步（元素级截图的窗长固定 10 秒，步骤 `timeoutMs` 更短时同理）；extract 步 schema 里没有 `timeoutMs` 字段——不受同界定时器影响，但预算余量短于 10 秒窗且未命中时，仍由 runner 的预算定时器先结算，detail 是「步骤超时（预算耗尽，剩余 Nms）」；4a 之前 extract 即时失败、撞不上这条路；wait 步同形未核实。race 不取消驱动调用。可选修法：给 act 的 race 加 expect 同款宽限——代价是会改既有六动作在「显式 `timeoutMs` + 定位未命中」下的失败 detail，**待用户定夺** | PA 批 4a Task 3（2026-12-12 入册；E2E「拖拽目标缺失」场景因此不带 `timeoutMs`，见 spec §15 路径 P ③） | 待用户定夺；E2E 侧以「不带 `timeoutMs` + 断言等满缺省定位窗」绕开 |
| P3-3 | 桌面 typecheck 门不含 `tests/uitest/*.ts`：`tsconfig.json` 只含 `src-react` 与 `electron`，`tsconfig.witness.json` 在 uitest 下只圈 `tests/uitest/**/*.tsx`，`tsconfig.e2e.json` 只圈两个 E2E 入口——`.ts` 单测里的类型错误对 `npm run typecheck` 不可见（PA 批 4a 的 display 用例里 2 条 TS2345 就是带着「typecheck 0」过的一轮审阅）。门本身的缺口是**存量（main 上就有，非 PA 批 4a 引入）**。既有类型诊断的量级（控制器用一次性 tsconfig 对三个 `.ts` 单测单独 `--noEmit`，2026-12-12，分支头）：`spec-export.test.ts` **61 条**（全是 TS2345——`code: string \| null` 直传 `expectLine`）、`uitest-tools.test.ts` **89 条**（TS18048 11、TS2322 8、TS2339 4、TS2345 15、TS2352 1、TS2353 6、TS2493 31、TS2532 13）、`display.test.ts` **0 条**。`uitest-tools.test.ts` 的 89 条里有 **2 条在「轨迹里的 drag 步带 to…」用例的 `harness.repo.createCase.mock.calls[0][0].stepsJson` 那一行**——PA 批 4a Task 7 新增的读法，与文件既有读法同类；本批没有单独处理（单独清要给这一行另起读法，与其余同类诊断不一致），随本条一并清偿 | PA 批 4a Task 6（2026-12-12 入册；条数为控制器同日核实） | 把 witness 的 include 扩到 `tests/uitest/**/*.ts`——**扩之前要先清掉既有的类型诊断**（量级见本条；以 `mock.calls[N][M]` 下标读法为主——外层下标报 TS2493 31 条、内层报 `possibly undefined`（TS2532）13 条）；清偿另批 |
| P3-4 | 带 `maskLocators` 的元素级视觉步，元素链解析仍是单次（mask 前置段先行、即时失败）——P2-5 清偿的余项；修法是把 `locatorRects` 的元素链解析纳入窗——`boundingBox` 对「存在但不可见」是 null 框即抛错，窗内重试的语义待定。另：mask 前置段的失败 detail 一律以「mask 定位失败: 」开头——元素链自己没命中（本条的形态）时也这样说，处理本条时一并分清（PA 批 4a 终审修复波复审的观察） | PA 批 4a 终审，2026-12-12 | 待定：窗内重试的语义裁定后另批把元素链解析纳入窗 |
| P3-5 | frame 路径永久性错误的判定把 `body.count()` 的一切异常都归为永久（瞬态异常如 detached / 导航中的实际形态未在真浏览器复现，本条按代码路径登记）——PA 批 2 的三层守卫；PA 批 4a 的三处补窗沿用（窗内不重试、立即上抛）。是否把瞬态异常纳入轮询待定 | PA 批 4a 终审，2026-12-12 | 待定：瞬态异常是否纳入轮询，须与「路径配置错即时失败、不被 not 反转成假绿」的守卫语义一并裁定 |
| P3-6 | 卡片尾缀 `reasonLocatorValue` 的文案带 `{{index}}`，三处渲染（`steps-editor.tsx`、`CaseDetailView.tsx`、`TeamLibraryPanel.tsx`）都不插值——提示不带行号；PA 批 4a 的 drag 步有源、目标两条定位链之后，也分不清缺的是哪一条。存量现象 | PA 批 4a 终审，2026-12-12 | 待定：三处渲染补 `{{index}}`（hint 序号）插值时，一并让 drag 目标链的值空能被指名 |
| P3-7 | `uitest_act` 的 `execute` 闭包现 54 行（`uitest-tools.ts`；规范是新函数不超过 20 行）——闭包超长是存量，PA 批 4a 的 drag 段（参数搭配检查、目标解析）落在里面，终审修复波因 prettier 折行又多 5 行；失败后缀的判定已在模块级的具名函数里。动到时把「参数检查 → 源解析 → 目标解析 → 步骤组装 → 执行与回喂」提成模块级函数 | PA 批 4a 终审修复波复审（2026-12-13 入册；闭包超长非 PA 批 4a 引入） | 动到 `uitest_act` 时 |

## 维护纪律

- 新批 spec 的「风险与回退」或 Ruling 中如涉及新增欠账，必须同步在本表登记。
- 每季（3/6/9/12 月首周）复核一次：P0 是否仍然 P0、P1 是否无痕续期。
