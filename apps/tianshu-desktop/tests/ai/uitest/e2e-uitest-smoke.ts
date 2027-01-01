/**
 * uitest 域 E2E 冒烟（2026-11-26 uitest spec Task 14；二期 T6 增路径 D；
 * 三期 T7 增路径 E/F；录制第二批 Task 6 增路径 G；工程版批 1 Task 13
 * 增路径 H；工程版批 2 Task 7 增路径 I；工程版批 3 Task 6 增路径 J；
 * 工程版批 4 Task 6 增路径 K；工程版批 5 Task 5 增路径 L；工程版批 6
 * Task 7 增路径 M；PA 批 2 Task 5 增路径 O；PA 批 3 Task 9 把路径 C 的
 * iframe 段翻成「按 ref」、路径 O 加「按 ref」场景并把嵌套夹具换跨站；
 * PA 批 4a Task 3 增路径 P；PA 批 5 Task 4 增路径 Q / R；PA 批 5 补充修复
 * 增路径 S；DR 批1 Task 4 修复轮 1 增路径 T；DR 批2 Task 3 增路径 U；
 * DR 批3 Task 6 增路径 V；DR 批4 Task 5 增路径 W；AI 判定批 4 收口
 * Task 4 增路径 X / Y）：
 * 真浏览器端到端验证——单进程跑完二十五条路径，退出码即结果：
 * - 路径 A 全绿重放：本地测试页（点击计数/输入框/select/800ms 迟到按钮）
 *   上经 runTestSteps + makePlaywrightDriver 真跑九步，断言全 passed 且
 *   screenshot Buffer 带 PNG 魔数（顺带核实 page.screenshot 默认 PNG——
 *   运行结果页截图（run-viewer 的 RunImage）数据 URL 前缀 image/png 的依据）；
 * - 路径 B 失败取证：expect text 断错误值 → 断言 status failed、失败步
 *   detail 含 diff 文案、driver.screenshot() 取证截图落临时文件可写
 *   （persistUitestOutcomes 失败步截图同款机制，run 结束随 workDir 删除
 *   不留产物）；
 * - 路径 C 工具直调：makeUitestTools 接真 UitestHost（launch/resolveBinary
 *   真接线）+ 内存 stub repo，uitest_open → snapshot（含按钮 aria 文本与
 *   ref）→ 按 ref 点击（计数：1）→ 无名容器 ref 被拒 → 定向快照（depth /
 *   locators / 多命中被拒）→ 定向下钻后整页旧 ref 仍可用 → depth:1 截断
 *   （截掉下拉选项行、不截掉按钮）→ 整页导航后按 ref 点击仍成功、导航前
 *   的旧 ref 失效、导航后快照带「主页面」图例 → act → expect visible →
 *   screenshot（断言 repo 收到 saveSessionScreenshot）→ close → iframe
 *   按 ref（PA 批 3 翻转批 1 的「守护」：同源子页 iframe 页——框内元素挂
 *   在 iframe 行之下、快照末尾带 frame 图例，按 ref 点击落在框内生效、带
 *   frames 的取值进框，同一份快照里主页面元素的 ref 照常可用）；
 *   uitest_save_case 显式 steps 断言同步验证重放回喂含「通过」；
 * - 路径 D 定时回归批执行（uitest 二期 T6）：临时数据根（TIANSHU_DATA_ROOT
 *   环境变量）+ 真 prisma SQLite（VersionRepository/SqlFileExecutor 真实
 *   v1→v3 迁移链）+ 真 UitestRepo/replayCase/executeTask——两条用例（一绿
 *   一红）经 createTask 真建面落 automationTask（targetKind=uitest，R16：
 *   prompt 落「UI 测试回归：<名>」、modelId=0）后 executeUitestTask 真跑批：
 *   断言 automationRun.uitestResultJson 聚合两 items（绿 passed 3/3 步 +
 *   红 failed）、批 status failed、setUitestNotify 注入 mock 被调（title=
 *   任务名 + 通过率/首失败文案）、两条 testRun triggerType 均为 schedule
 *   （通知经 runner 注入面，mock 不真弹）；
 * - 路径 E 视觉基线链（三期 Task 7）：可变被测页（server 闭包换 HTML
 *   两版——改标题文案+色块颜色）+ 真 replayCase 三连跑——首跑 expect
 *   matcher:screenshot 无基线走捕获语义（passed + baselines/<caseId>/
 *   step-1@1280x720.png 落盘（批 4 起写侧一律 viewport 归属新名）+
 *   detail「已捕获基线」）→ 换页面版本二重放 failed
 *   （diff 图落 runs/<runId>/step-1-diff.png + testStepResult.
 *   diffImageRelPath 入库 + detail「视觉基线不一致」）→ uitest:setBaseline
 *   经真 IPC handler（electron stub 把 handleUser 注册面记录进 handlers
 *   map，generateUserToken 真签发 token 走 verifyUserId 解 userId）覆盖
 *   基线后三跑 passed（基线文件字节=run2 视口 actual）；
 * - 路径 F 凭据 vault 链（三期 Task 7）：sealSecret（真 master-key 链
 *   ——stub safeStorage 不可用降级 hex 明文落 option 表，enc:v1 信封
 *   真实 AES-GCM）直插 credentialRecord + 用例 credentialId → 真
 *   replayCase 开临时 context 灌 storageState cookie（被测页带 cookie
 *   分支：有「e2e_auth=1」渲染「登录态：已登录」，否则游客）——文本
 *   断言「已登录」passed 即登录态生效 + credentialRecord.lastUsedAt
 *   非空（touchCredentialUsed）+ uitest/tmp 临时明文文件随重放收口
 *   清空（凭据内容不驻盘）；
 * - 路径 G 录制回路（录制第二批 Task 6，spec R15/R16/R20/R21）：直接
 *   new RecorderHost（host 面驱动不走 IPC——主进程侧先例同路径 C/D）
 *   → start(startUrl) 拉起独立 headed chromium → Playwright 真事件驱动
 *   （page.click/page.fill 的 CDP 输入 isTrusted=true，注入脚本信任门
 *   放行）→ 断言 onStep 收到 click+fill 步骤（chain 非空 + role 语义
 *   链居首——R16 优先级真浏览器锚）→ startPick("locator")+pick 态真
 *   click → 断言 onPickResult（原样链，pick click 不漏入步骤流）→
 *   stop 冲刷未终结 fill 合并段 → 产物经 parseSteps(JSON.stringify(...))
 *   往返闭环校验（deepStrictEqual 零改写）；无显示环境（CI 容器
 *   headed 启动失败，消息含 headless/display/Xvfb 类）记 SKIP 跳过
 *   本链不红（exit 0）——本机有显示应真跑；
 * - 路径 H 批 1 工程版六场景（工程版批 1 Task 13 收口门，spec
 *   2026-12-07 EN1-EN6）：真 Chromium 验证批 1 全链（schema→执行核→
 *   宿主）——①vars+extract 数据流（configJson vars 静态层 + extract
 *   页面文本注入运行时池 → fill ${token} 消费 + expect ${expected} 插
 *   值，经真 replayCase）；②loop count=3（三次子步 outcome 平铺
 *   index=父步 + 「共 3 轮」摘要 outcome）；③branch eq（vars 驱动命中
 *   then——计数 2 为判别性证据，else 单击得 1）；④matcher attr/enabled
 *   （真页面 data-kind/href 属性断言 + 禁用态 not 反转）；⑤datasets 两
 *   行（每行独立 run 落库、聚合摘要取首个）；⑥retryCount=1 瞬态失败页
 *   （server 按 /h6 请求计数换版：首载缺 #ready 首跑 failed、次载就绪
 *   重试 passed——留痕断言按裁定断两行 testRun 状态序列 failed→passed，
 *   禁断摘要 error 前缀：failed→passed 终态无 error 字段，前缀仅
 *   failed→error 终态存在）。②③④直跑 runTestSteps（路径 A 同形状），
 *   ①⑤⑥走真 replayCase（configJson 落库→宿主参数化→执行核→真浏览器
 *   →testRun 落库全链）；
 * - 路径 I 批 2 网络面三场景（工程版批 2 Task 7 收口门，spec 2026-12-08
 *   EN7-EN9）：真 Chromium 验证网络执行面——①netMocks respond 拦截命中
 *   （configJson netMocks 经真 replayCase：glob 规则拦 /api/data 并
 *   fulfill '{"v":"mocked"}' 页面渲染「api:mocked」；对照组无 mock 用例同
 *   server 穿透渲染真实响应——两连跑判别拦截真生效）；②wait netMock
 *   +times（直核 runTestSteps：页面 800ms 后双 fetch /api/slow，times=2
 *   按记录面 status 已配对条目计次 wait 5000ms 通过 + DOM「slow:2」；
 *   反例 timeoutMs=200 wait 步 failed、run failed 收口——注意 wait 步的
 *   times（记录面计次）与 UitestNetMock.times（桩命中 N 次卸载）是两个
 *   不同 times，本场景只用前者）；③HAR 录制落盘+回放贯通（configJson
 *   harReplay=true → uitest/har/<caseId>/<ts>.har 落盘且 entries 含
 *   /api/data → 服务端翻转响应后以该文件走 replayCase harReplayPath
 *   重放 passed——渲染出自 HAR 桩、真穿透即红）。①③走真 replayCase，
 *   ②直跑 runTestSteps（路径 A 同形状）。
 * - 路径 J 批 3 save_case configJson 全链（工程版批 3 Task 6 收口门，
 *   EN10/EN11 贯通）：真 UitestHost 工具直调（路径 C 先例）+ 内存仓 repo
 *   变体（裁定 10：createCase/updateCase 落内存 Map、getCase 回带保存行
 *   含 configJson——save_case 验证重放读的是保存后重读的行非 args，既有
 *   makeRepoStub 的 getCase null 语义被路径 C 依赖不动）——三场景：
 *   ①configJson 产生→落库→重读消费闭环（netMocks 桩草案 + vars 同行
 *   落库；验证重放从重读行解出 vars 插值 ${apiLabel} 且 netMocks 经
 *   fix r1 透传注册——页面渲染 fixture 数据 2/2 步 passed，双重判别：
 *   getCase 回 null 即 UitestVarError 红、桩未透传则真实响应 api:real-j
 *   渲染即红）；②对照：不带 configJson 同页重放（真实响应穿透在场 +
 *   行 configJson 归一 null——场景 1 桩规则泄漏进本腿即红）；③自愈
 *   回喂段（EN11）：必败 expect → 回喂含「失败步 aria 快照（自愈上下
 *   文）：」+「本次重放网络请求」段标题（真 chrome ariaSnapshot/网络记
 *   录面真走到）+ finishRun(failed) 收口。
 * - 路径 K 批 4 视觉增强三场景（工程版批 4 Task 6 收口门，spec
 *   2026-12-08 EN12 元素级/mask/多 viewport）：真 Chromium 验证视觉
 *   执行面三特性端到端——①元素级：save_case（真 UitestHost + 内存仓，
 *   路径 J 同形）步骤带 expect screenshot+locators → 验证重放（首跑）
 *   捕获元素图基线（recordStepResult detail「已捕获基线」+ 盘上
 *   step-1@1280x720.png 且 PNG 尺寸=元素框 300×150——与视口判别）→
 *   update 模式二跑比对元素图 vs 元素图 passed；②mask：动态被测页
 *   （server 按请求计数交替甲/乙两版，#clock 480×360≈视口 18.8% 像素
 *   蓝/红大跨度）——对照组无 mask 两连跑（首跑捕获、二跑 failed「视觉
 *   基线不一致」）→ updateCase 加 maskLocators 重录（stepsJson 变更
 *   repo 清基线 → 重捕获涂色图，基线 #clock 矩形中心像素纯黑实证「基线
 *   即涂色图」）→ 二跑 passed（动态区域涂黑 diff 归零）；③多 viewport：
 *   configJson viewport=375×667 双腿——save_case 腿（裁定 8：验证
 *   重放消费重读行 viewport，捕获落 step-1@375x667.png 且 PNG 尺寸
 *   375×667）+ replayCase 腿（裁定 6：捕获落新名 → 删新名以旧名副本
 *   替换 → 重放 loadBaseline 命中旧名走比对 passed——detail 无「已
 *   捕获基线」+ 新名不回写双向钉死回退命中非 miss 重捕获）。①③
 *   save_case 腿走内存仓工具直调，②③replayCase 腿走真 DB（路径 E
 *   同形）。
 * - 路径 L 批 5 trace 轻量版四场景（工程版批 5 Task 5 收口门，spec
 *   2026-12-09 EN13）：真 replayCase 双跑收口 trace.json 全链——
 *   ①绿 run 两步（goto+expect）盘上 trace.json：version:1 + runId/
 *   caseId 回填 + steps 两行 startedAt 在场且串行单调（步 2 记点 ≥
 *   步 1 区间右端）+ passed 步无 ariaSnapshot 键；②网络归属：800ms
 *   迟到 fetch 强制 expect 步轮询跨请求时刻——文档请求恰归 goto 步
 *   区间、/api/lx 恰归 expect 步区间（互不窜位 + 每步全条目区间自洽
 *   + status=200 配对补写 + 顶层 network 全量快照 ts 升序 +
 *   networkBuffered=快照条数）；③失败 run 三步：失败 expect 步
 *   ariaSnapshot 在场（真浏览器 ariaSnapshot 面含页面 h1 文案）且
 *   ≤TRACE_ARIA_MAX 8192 + detail 带期望文本 + 后续 act 步 skipped
 *   （durationMs:0 无 startedAt 键、归属 network 空数组）；④
 *   traceRead 通道三态：真 IPC handler（handleUser token 校验链全触
 *   达）命中=盘上对象 deep equal / 他人 userId 归属拒绝（档在场仍
 *   {trace:null}）/ 手工删档宽容 {trace:null}。全场景走真 DB
 *   replayCase（路径 E 同形），④经 stub handlers map 真 IPC 直调。
 * - 路径 M 批 6 批并发与抖动聚合三场景（工程版批 6 Task 7 收口门，spec
 *   2026-12-09 EN14/EN15/EN16）：真 DB + 真 replay 批执行（路径 D 同形
 *   取证面）——①option 缺席缺省并发 2：三用例（慢通过 1500ms/快失败
 *   700ms/中通过 800ms）批跑，断言 uitestResultJson 三项恒按 caseIds
 *   输入序（稳定排序——M2 先完成仍居次位，以 run 行 finishedAt 钉死
 *   完成序 ≠ 输入序）+ M1/M2 run 行 startedAt/finishedAt 区间重叠
 *   （D-h：区间重叠比 in-flight 计数贴现款）+ M2 聚合项 failureHint=
 *   assertion + 通知疑因段「1 条疑因断言失败」；②option 写 1 串行对照
 *   重跑：三 run 行区间两两不交 + 起跑序 === 输入序；③caseRunStats 通道
 *   （DR 批1 Task 7 收口门，spec 2026-12-19 DR28/DR72——取代批 6 的
 *   flakeSummary；真 IPC handler，路径 L traceRead 同形）：请求计数换版页
 *   造 flaky 用例（failed→passed 两 run）返回近窗新到旧
 *   ["passed","failed"] + 最近一次耗时 + flaky:true（在跑的一条不占窗位）、
 *   零 run 用例返回零值行（statuses 空数组、耗时 null）、直插十二条终态
 *   的用例只留最新十条（裁窗在真库上成立）、本人在跑的一条进
 *   runningCaseIds 而他人在跑的那条与他人的用例都不在结果集（两条语句
 *   的归属过滤）——真 SQLite 上验证 LEFT JOIN 之上的窗口函数（零 run
 *   用例占一行）与整数出参是 number（deepStrictEqual 不认 bigint）；断言
 *   后清掉直写的运行行与用例，不给后面的场景留数据；
 *   ③b 启动清扫与最近结果重算（DR 批1 Task 2 收口门，
 *   spec 2026-12-19 DR59/DR60）：真库上执行清扫/收口/重算的裸 SQL——
 *   停在 running 的运行被标 error+unknown、用例三个「最近」字段重算到它
 *   （lastRunAt 退到开始时间）→ 逆序收口两条运行，最近结果仍取 id 更大
 *   的 → 重算只看已收口的运行（在跑的 id 更大也不占位）→ 运行删净后
 *   recomputeLastRun 清空三字段 → 全新用例首跑（lastRunId 为空分支）
 *   lastRunAt 等于 finishedAt、updatedAt 不刷新；④最近结果列与运行新列
 *   （DR 批1 Task 7）：第三次重放 /flip 页确定通过——用例 lastRunId /
 *   lastRunStatus 跟到本次运行、updatedAt 不动（DR59）、通过的运行三个
 *   新列为 null / null / 1（failureCategory / datasetIndex / attempt，
 *   DR60）、首跑失败行带失败归类、近窗跟到本次（新到旧
 *   ["passed","passed","failed"]）。
 * - 路径 N 批 7 块编辑产物重放两场景（工程版批 7 Task 7 收口门，spec
 *   2026-12-09 人工编辑 UI 批）：块编辑产物→保存→真浏览器重放端到端——
 *   编辑产物按 UI 保存同款 serializeSteps 序列化，经真 IPC
 *   uitest:caseUpdate 写径落库（handleUser token 校验链全触达 + R8 乐观锁
 *   expectedUpdatedAt，CaseDetailView handleSaveEdit 同款 patch 形）→
 *   回读行形状保真（serializeSteps 文本等值 + parseSteps 往返 deep
 *   equal）→ 真 replayCase。①loop over 变量（as 缺省）：子步 fill
 *   ${item}+click 三轮——终态「计数：3」+#name 末轮残值 gamma（插值断链
 *   即红）+ run 计数含块子步（passedSteps=平铺 10 项 vs totalSteps=顶层
 *   4 步）+ 摘要行 stepKind=loop「共 3 轮」；②branch op=eq 条件插值
 *   （${mode}==edit）：then/else 各一 fill 子步（值判别）→ 命中 then 臂
 *   （#name=branch-then）+ 摘要行 stepKind=branch「命中 then 分支」+
 *   else 子步零执行（act 行恰 1）。块编辑纯 UI 面行为（N3 深度拦截/N4
 *   递归保存闸——E2E 宿主无渲染层驱动面）由 Task 1 vitest 等价覆盖
 *   （steps-editor.test.tsx 子列表菜单滤循环/分支 + step-forms.test.tsx
 *   firstIncompleteStep 块递归），裁定见 task-7-report。
 * - 路径 O frame 执行面五场景 + 「按 ref」场景（PA 批 2 Task 5 收口门，spec
 *   2026-12-10 §4/§15；PA 批 3 Task 9 加「按 ref」并把夹具换跨站）：跨源
 *   嵌套两层 iframe（两个随机端口服务即两个 origin；中间层走 localhost——
 *   与顶层的 127.0.0.1 跨站，PA 批 2 时两个 origin 都是 127.0.0.1、仅跨源
 *   同站。顶层页与中间页各放一组与最里层同 id 的诱饵元素，
 *   最里层才是真目标——frames 被忽略或剥离时点击落到诱饵，读回框内与
 *   诱饵计数即分辨）上直跑 runTestSteps + makePlaywrightDriver（路径 A
 *   同形状）——①正链：带 frames 的点击/填写/断言/等待/取值全 passed（框
 *   内计数 1、两层诱饵均未被点、extract 取到框内段落）+ 一层 frame 内点
 *   击生效；②判别力：同一动作去掉 frames 后点击落到顶层诱饵、断言
 *   failed（frames 被剥离时，这种正向步骤是假红不是假绿；否定断言等面
 *   上的假绿见 spec §13 第 2 项）；③路径错误立即失败：某层命中多个
 *   iframe、指向非 iframe（带 not: true 仍 failed、未被反转），8 秒时间
 *   闸只对「不唯一」一态有判别力（「非 iframe」一态自带 timeoutMs: 300，
 *   靠状态与文案判别）；④失败步补捕：带 frames 的失败步补捕框内 aria
 *   快照（含「只在最里层」，不含主页面与诱饵文案），无 frames 照旧补捕
 *   主页面；⑤元素级截图与插值：带 frames 的 screenshot 断言对框内元素
 *   取图并捕获基线（PNG 魔数 + 尺寸=框内元素框、非诱饵定框 600×120——
 *   三层同 id，尺寸是「截到框内」的判别），frames 第 1 层定位链里的
 *   ${变量} 插值后仍定位到框内（只钉第 1 层；各层同一条插值链路，单测
 *   interpolate.test 覆盖）。
 * - 路径 O「按 ref」场景（PA 批 3 Task 9，真 UitestHost 工具直调——路径 C
 *   同形）：跨站嵌套两层 iframe 上快照带 frame 图例（id 折 #id、仅 title
 *   折属性选择器、无属性按兄弟序折路径；条目编号严格升序，各前缀映射到
 *   各自的路径）；按 ref 的点击与随后直供带 frames 的断言 / 取值落在框内，
 *   顶层与中间层诱饵未被点；父文档插入无关节点后旧 ref 照常可用，同层再插
 *   一个 iframe 使路径不唯一时按 ref 被明确拒绝、重拍后恢复；带 frames 的
 *   定向快照；保存后步骤带 frames 且验证重放全过；四层嵌套按 ref 被明确
 *   拒绝并给出两条出路（顶层同名诱饵未被点）。
 * - 路径 P（PA 批 4a Task 3 / Task 5 / Task 7、PA 批 4b Task 9、PA 批 4c Task 8
 *   收口门，spec 2026-12-10 §15）：PA 批 4a 动作面十场景 + PA 批 4b 上传面
 *   三场景 + PA 批 4c 对话框与下载五场景，共十八个。前九个场景与 ⑪⑫ 跑在
 *   同一份自起夹具服务（单 origin、frame 同源——跨站 frame 的执行面已由
 *   路径 O 覆盖；上传夹具 `/upload*` 三页）与独立 context 里，直跑
 *   runTestSteps + makePlaywrightDriver（路径 A 同形状；⑧ 不经 runner，直接
 *   调驱动的 locatorScreenshot）——①拖拽 / 双击 / 右键：三个标记
 *   只有对应事件才会出现（普通 click 拿不到）；②勾选幂等：
 *   check / uncheck 各连做两次仍落在目标态（映射成 click 会翻回去）；③拖拽
 *   目标缺失：源在、目标不在时等满缺省定位窗才拒绝，窗尽文案指名「拖拽
 *   目标定位链未命中」；④框内拖拽：源与目标在同一个 frame 内解析，顶层
 *   同 id 的诱饵原样未动；⑤frame 内滚动（一层）/ ⑥（两层）（台账 P2-6）：
 *   先取证「指针停在主页面上时滚轮滚的是主页面」，带 frames 的 scroll 步
 *   则滚在外层框（300）/ 内层框（250），主页面与外层框不动；⑦晚到的
 *   frame：取值 / ⑧元素级截图 / ⑨失败步补捕（台账 P2-5）：页面脚本
 *   1500ms 后才插入的 iframe 上，带 frames 的取值与元素级截图在定位轮询
 *   窗内等到它并取到值 / 截到 PNG，带 frames 的失败步补捕在 2 秒补捕窗
 *   内等到框内快照（PA 批 4a Task 4 之前这三处是单次解析、立即失败）；
 *   ⑩按 ref 拖拽（PA 批 4a Task 7）不在独立 context 里直跑步骤，而借路径
 *   C 的真 UitestHost 工具直调装配（调用点在路径 C 作用域里 runPathORef
 *   之后）验证会话工具的 toRef：/dnd 上框内两个 ref 之间的拖拽落在框内、
 *   顶层同名诱饵未动；源在顶层、目标在框内时被明确拒绝（文案说明跨 frame
 *   的拖拽暂不支持）；保存后的拖拽步带 to（toRef 折算成 role 定位）与
 *   frames；⑪上传：隐藏的文件输入照常可传：文本与 base64 各一个（文件名、
 *   字节数、类型、字节和、文本逐项读回）；带 frames 的上传落在框内，主文档
 *   的输入没被碰；⑫上传被拒：不带 multiple 的输入收到两个文件 / 定位到的
 *   不是文件输入 / 内容为空：整步 failed，detail 指名原因，页面上没有文件
 *   被传入；⑬按 ref 上传（PA 批 4b Task 9，装配与调用点同 ⑩）：按 ref 上传
 *   落在快照指名的文件输入上；省略哨兵内容被拒且未执行；保存的步骤带完整
 *   files。⑭–⑱ 是 PA 批 4c 的对话框与下载五场景：真 Chromium 上对话框真的
 *   弹出、下载真的发起，并经常驻监听处置——⑭ 对话框 / ⑮ 对话框缺省取消 /
 *   ⑯ 下载断言 / ⑰ beforeunload 不挡跳转四个直跑场景（runTestSteps +
 *   makePlaywrightDriver，路径 A 同形状）各自在路径 P 的 context 里新开页面
 *   （直跑场景共用一页、每次新建驱动：旧驱动的 dialog 监听会抢先处置新场景
 *   的框——同页多份常驻监听先登记的生效）：⑭ 按步的 dialog 处置同步弹出的
 *   confirm / prompt / alert（prompt 接受得空串）后流程继续、框内弹出的确认框
 *   经顶层监听同样处置、点击后 600ms 才弹的确认框在留驻窗内被接受、三个
 *   expect dialog 在运行期缓冲里命中、带策略处置的步不挂提示；⑮ 不带 dialog
 *   的点击按缺省取消（通过步 detail 逐字挂提示），显式 dismiss 的不挂；⑯
 *   blob 下载的建议文件名进缓冲——任意 / glob 命中 / not 反转（600ms 窗内
 *   判过），未命中的在 timeoutMs 内失败并列出本次运行内的下载；⑰ 常驻监听
 *   对 beforeunload 一律接受，站内跳转照常落到下一页，第二个 goto 步离开
 *   注册了 beforeunload 的页面同样照常落到目标页；⑱ 会话工具（借路径 C 的
 *   真 UitestHost 工具直调装配，调用点同 ⑩⑬）：uitest_act 的回喂附缺省取消的
 *   说明（dialog: accept 时不附、回喂过的框不重复附）、uitest_expect 直断两个
 *   matcher、动作返回之后才弹的框在下一次回喂里报一次（PA 批 4c 终审修复波，
 *   2026-12-16）、常驻驱动的监听不随调用累积、重开后缓冲不跨会话。
 * - 路径 Q 录制回路 · frame 上下文（PA 批 5 Task 4 收口门，spec 2026-12-10
 *   §10）：录制装配同路径 G（直接 new RecorderHost + headed 真事件驱动），
 *   在 /rec 夹具（同源 iframe /rec-inner、运行时挂上跨源 iframe、主文档
 *   按钮）上验证帧上下文——①同源框内点击录成带 frames 的 act click（frames
 *   恰是 iframe 元素的定位链、链尾是框内按钮）；②框内点同源链接录成带
 *   frames 的 act click、全程不产 goto（修 D5）；③主文档点击不带 frames
 *   键；④跨源 iframe（第二个端口的 /rec-x——不同端口即不同源）里点击同样
 *   带 frames（路径在父文档里求，跨源可行）；⑤全 frame 拾取：先往录制页
 *   挂一个 src 指向「只接受连接、永不应答」服务的 iframe（初始导航永不
 *   提交的 frame——url 为空串；PA 批 5 终审修复），startPick 在 3 秒内返回
 *   （修复前它会被这个 frame 挂住不返回），主 frame、同源子 frame 与
 *   跨源子 frame 的 overlay 同入拾取态，同源子 frame 里拾取的结果带路径、
 *   定位链尾是被点元素、三个 frame 的 overlay 同退，拾取后再点主文档照常
 *   录成 click、拾取结果不增；⑥stop 收口五步全 act、statuses 末项 stopped、
 *   parseSteps 往返零改写；
 * - 路径 R 录制回路 · 新动作折叠（PA 批 5 Task 4 收口门）：/rec-actions
 *   夹具上九个动作各录成对应的一步——勾选框 check / uncheck、单选框点两
 *   次、单击（经扣留窗放行）、双击（两条 click 被回溯，只派发一条
 *   dblclick）、右键 rightclick（之后按 Esc 关掉可能弹出的原生菜单）、
 *   HTML5 拖放 drag（源 #src、目标 #dst）、
 *   文件上传 upload（经 CDP DOM.setFileInputFiles 选两个夹具文件——
 *   Playwright 的 setInputFiles 派发的是不可信事件，过不了注入脚本的
 *   信任门；files 只留文件名占位）——动作序列与定位链尾逐项深等（整列
 *   没有 fill / select：勾选框不再录成 fill + select）；其后主 frame 同源
 *   链接两步（PA 批 5 终审修复钉注入脚本的主 frame 守卫）：点 #lnk 恰录
 *   一步 goto、到回指页后双击 #lnk2 仍恰一步 goto（两声 click 与 dblclick
 *   都不上抛）——总步数钉死为 11；parseSteps 往返零改写；
 * - 路径 S 录制回路 · 录表单 → 回放（PA 批 5 补充修复，清偿台账 P2-13）：
 *   /rec-form 夹具（文本框、下拉框、多行文本、中性按钮）上 headed 真事件录
 *   制六步——点文本框 → 输入 → 点别处（失焦的 change 不上抛，不多录 act
 *   select）、下拉框键盘改选（selectOption 派发的事件不可信；Windows 聚焦后
 *   按方向键、macOS 键入选项文案首字走前导查找——两平台都派发受信的 input +
 *   change，input 不上抛，恰录一步 act select）、点多行文本 → 输入 → 按 Tab 失焦
 *   （没有后续点击，末步 fill 由 stop 冲刷）；六步的动作、定位链尾、带值步逐
 *   一深等、步数恰为六，再把六步原样回放到不带注入脚本的新页面——全部
 *   passed、表单值一致；夹具的文本控件带 label——同类无名控件的回放缺陷
 *   另记台账 P2-15；
 * - 路径 T 目录与本地字段（DR 批1 Task 4 评审修复轮 1——真引擎行为的仓内
 *   回归钉）：真 prisma + 真 SQLite（路径 D 的临时数据根，迁移链含 v20
 *   testFolder）上经已注册的通道 handler（registerUitestIpc → stub
 *   handlers map → generateUserToken 真签发，路径 M caseRunStats 直调同
 *   形）走目录与本地字段七通道中的六个——①目录与改名撞名：根下建目录 →
 *   建子目录 → 同层重名报「同一目录下已有同名目录」（唯一索引真触发 +
 *   P2002 转译）→ 改名：给子目录建一个同级后改成同级的名字被拒（同一条
 *   文案）、改回原名不算重名、改成新名字成功（DR 批4 Task 5 补，台账
 *   P3-65）→ 第 4 层下再建被拒「目录层级不能超过 4 层」→ 列表恰是五个合法
 *   目录；②本地字段：用例的 updatedAt 事先钉成旧时间，caseSetPriority /
 *   caseSetFolder / 移到未分组（folderId=null 走绑定）之后都不变（裸
 *   UPDATE 不翻新），他空间的用例 id 计入 skipped 且未被改；③删目录：
 *   目录下用例移未分组（updatedAt 不动）、子目录上移一级；子目录与被删
 *   目录同名照删（事务内先删目录行再上移）；叔目录同名——删被拒、报带
 *   名字的可读错误，子目录没上移、用例的 folderId 没动；④新建与复制
 *   （DR 批1 Task 5）：caseCreate 带目录与优先级（priority=0 即 P0）读回
 *   folderId / priority / version=1，目录在本人另一工作空间被拒且不建行；
 *   caseDuplicate 照抄六个内容字段（名称换新）/ 凭据两列 / 目录 / 优先级、
 *   centralId 为 null，folderId=null 的副本落到未分组，只带登录态文件路径
 *   的老用例、团队只读行作源各一步（副本原样带上该路径 / centralId 为
 *   null），他人的用例 id 报 not found，他人的 / 他空间的目录被拒——被拒的
 *   都不建行；⑤版本记录（DR 批1 Task 6）：caseCreate 后版本表恰一行 v1 /
 *   human，caseUpdate 改名后 version=2、多一行 v2（快照是新名），同名再存
 *   与 caseSetEnabled 只改启停都不产生版本，upsertCentralCache 同入参调两次
 *   恰一行 v1 / team、换步骤内容后多一行 v2，直接插满 30 行版本行后再改名
 *   → version=31、最旧的 v1 被裁掉、剩 2..31 恰 30 行（CASE_VERSION_KEEP，
 *   2026-12-28 用户裁定从 100 降），caseDelete 后版本
 *   行一并没了。单测的 prisma 是桩，证不了这些（版本写入失败按规格只记
 *   日志，形状错了在桩上是静默的）；留下的数据没有后续路径可影响（路径 U
 *   在自己的工作空间里取数）；
 * - 路径 U 运行记录查询与清理旧记录（DR 批2 Task 3 收口门，spec
 *   2026-12-19 DR35–DR37 / DR66 / DR81）：真 prisma + 真 SQLite + 真目录
 *   上经已注册的通道 handler 走 uitest:runListAll / uitest:runPrune
 *   （与路径 T 共用一个调用器）——单测的 prisma 是桩，SQL 选行、Date 绑定、
 *   LIKE 转义、目录删除、分批事务这些真引擎行为钉在这里。夹具落在同一个
 *   用户新建的工作空间里（路径 D 的空间有前面各路径留下的运行，「恰四
 *   条」的全集断言无从判别）：甲乙两个用例名前缀只差最后一个字符、丙是他
 *   人同空间、丁是本人他空间，六条运行的时间显式给。①查询：无筛选恰四
 *   条、按 id 倒序（自增 id 即创建序——夹具故意让 id 序与开始时间序相反，
 *   b1 是 100 天前却排第一）、分状态计数各 1，行上恰是运行列加用例名与
 *   目录（没有步骤快照与会话 id），日期列在出参里是 Date 实例（DR66，断言
 *   钉住）、读回插入的时刻；筛选逐项只看 id 集合；a2 的开始时刻钉在 X 上
 *   ——from=X 含端点、to=X 不含端点（ISO 字符串与 Date 实例两种入参）；带
 *   status 筛选时 counts 与无筛选时相同；分页三页；他人用例回空页、他空间
 *   的运行只在他空间的查询里出现；三条坏入参文案逐字。②搜索转义：`%`、
 *   `_`、反斜杠三个 LIKE 特殊字符按字面。判别点是「反斜杠 + 乙」：不转义
 *   反斜杠时它吃掉自己、模式变成搜「乙」，会带出 b1；单独一个反斜杠转不
 *   转义都空、不抛（这一条没有判别力）。③清理预览：期望字节数现算（a1 目
 *   录 + runs 目录下全部孤儿目录），预览零写入，180 天不算 100 天前的 b1 而
 *   孤儿仍计入，两条坏入参文案逐字。④清理真删：候选的行与目录、孤儿目录
 *   都没了，非候选的原样，最近结果重算（甲指向 a2、乙清空、丙丁不动），再
 *   预览全 0；他人的运行目录（给 c1 造一个带文件的）不被当孤儿删——孤儿
 *   判定不带归属，但 c1 的运行行还在，目录就不是孤儿。
 *   ⑤分批：新用例直插 501 条 40 天前的运行，预览恰多 501、真删后全部
 *   没了——分批的事务（500 + 1）在真库上清得掉；另两条不删的也钉在这
 *   里——运行中的（40 天前开始、没有结束时间）与近期结束的（40 天前开
 *   始、10 天前结束）都不在候选里，真删后还在。留下的数据没有后续路径
 *   可影响（路径 V 排在它之后，读面都按自己的 id 取）；
 * - 路径 V 详情页通道与每步截图（DR 批3 Task 6 收口门，spec 2026-12-19
 *   DR45 / DR61–DR67 / DR74–DR76）：真 prisma + 真 SQLite + 真目录 + 真
 *   Chromium 上走前五个任务的通道（与路径 T / U 共用一个调用器）——单测的
 *   prisma 是桩、浏览器是替身，落盘、PNG 字节、版本行与乐观锁在真引擎上
 *   的行为钉在这里。①每步截图开：两步用例（goto 夹具页 + expect 文本）
 *   经 uitest:caseUpdate 把 configJson 写成 {"stepScreenshots":true} 后真
 *   replayCase → uitest:runGet（即 getRunWithSteps，与仓储直读 deep
 *   equal）两个通过步的 screenshotPath 是 uitest/runs/<runId>/step-<n>.png，
 *   盘上文件在场、头四字节是 PNG 魔数，运行目录恰三件（两张图 +
 *   trace.json）；②对照：同一用例把 configJson 清成 null 后重放 → 通过步
 *   的 screenshotPath 是 null、运行目录只剩 trace.json；③caseUpdate 的
 *   configJson：写 {"retryCount":1,"stepScreenshots":true} 原样落库、
 *   testCaseVersion 多一版 human（那一版的变化摘要是 configKeys）；写
 *   {"retryCount":9} 被拒（core 的校验文案）、行不变；写 null 清配置、再
 *   多一版；④版本三通道：改名、加步各存一次后 caseVersions 倒序、两行的
 *   摘要分别是 meta:["name"] 与 stepsAdded:1、行上没有 stepsJson；
 *   caseVersionGet 回整行（带 stepsJson / configJson），版本不在回 null；
 *   caseRollback 回到第 1 版的六个内容字段、version 加一、新版本行
 *   source=rollback，enabled / folderId / priority 不动；过期的
 *   expectedUpdatedAt 报 UITEST_CASE_STALE 且行不变；改名不清视觉基线，
 *   加步与回滚（步骤变了）清；换一个 userId 调三个通道——caseVersions /
 *   caseRollback 抛「用例不存在或无权访问」、caseVersionGet 回 null；
 *   ⑤HAR：harReplay 用例经 uitest:runCase 跑一次 → harList 恰一个文件
 *   （size 是盘上字节数、recordedAt 是 Date 实例）→ 服务端翻转响应后带
 *   harName 回放 passed（「api:record」出自 HAR 桩——真穿透渲染 flipped
 *   即红）；"../x.har" 与不存在的文件名各被拒、文案逐字，testRun 行数
 *   不变（存在性检查在建立 run 行之前）；归属先于文件系统——他人的用例
 *   id 带这份 harName 调 uitest:runCase、他人的 uitest:harList 都报「用例
 *   不存在或无权访问」，不是「HAR 文件不存在」；⑥运行中的逐步结果（DR
 *   批3 Task 4，DR30 / DR33）：三步用例（goto + 两步慢断言，每步截图开）
 *   经 uitest:runCase 发起后不 await、轮询 uitest:runGet——运行中抓到的
 *   快照 run.status 是 running、steps 是内存表的行（id 从 1 起连续、没有
 *   截图与 diff）、每条步骤结果推进一行；收口后同一 run 的 steps 就是
 *   testStepResult 的库行（id 是自增 id、每步截图的 screenshotPath 非空）；
 *   广播次序 runStarted → stepFinished × 步数 → runFinished；结束清表。
 * - 路径 W 概览与凭据 usedBy、手动批量运行（DR 批4 Task 5 收口门，spec
 *   2026-12-19 DR23 / DR49–DR54 / DR81；台账 P3-65）：真 prisma + 真
 *   SQLite（批量段另加真 Chromium）上经已注册的通道 handler 走概览通道、
 *   凭据列表 / 删除与批量运行两通道，在自己的工作空间里取数——①概览近
 *   7 天：五用例（A 时过时不过 / B 今天连败两次 / C 停用 / D、E 从未运行）
 *   的 health 逐字段（「需要关注」B failing → A flaky → D、E neverRun，
 *   停用的 C 不在其中）、活动面 runs 4 / prevRuns 3（C 的三条在上一周期
 *   ——活动面不看启停）/ byTrigger / passRate 0.25 / 今天那格 / 失败原因
 *   同数按值序、时间窗三个 Date、running 那条不进任何数字；他人调同一个
 *   空间全空；days: 14 与 workspaceId: 1.5 被拒、文案逐字；②近 30 天：
 *   daily 30 格、runs 8 / prevRuns 0 / passRate 0.125 / prevPassRate null，
 *   health 与近 7 天逐字段相同；③凭据：X 被 A、B 引用（usedBy 按用例 id
 *   升序、共两个）、Y 没人引用、Z 只被路径 D 空间的用例引用、他人的不
 *   在清单里，删 X 被拦下（caseNames 恰 A、B）且不删行、删 Y 真删；③之后
 *   「运行被清理光」：两个新用例各带旧运行、最近结果钉到运行上，经通道清理
 *   30 天前——删光的那条在概览里按 neverRun 列出（三个「最近」字段全空，与
 *   从未运行不可区分），只删掉一部分的不在「需要关注」里；④手动
 *   批量：两个慢用例经 uitest:runMany 真跑，假窗口抓 batchProgress——第 1
 *   例跑着时停止（{ cancelled: true }、结果 [passed, skipped]、进度三条、
 *   库里 F 一条 G 零条）、在途再发起被拒「已有批量运行在进行中」、不停
 *   跑完（进度恰五条、done 带 cancelled: false、再停回 { cancelled: false }）。
 * - 路径 X AI 断言全链（AI 判定批 4 收口门，spec 2026-12-31
 *   uitest-llm-judgment §5.4，AJ22-AJ30）：真 DB + 真 Chromium 上钉
 *   aiAssert 全链——TIANSHU_E2E_AI_JUDGE_RESPONSE env 注入缝（T2 的
 *   e2eJudgeResponse：合法 JSON 直回假 judge、优先于总闸不经模型）下
 *   三腿：save_case 显式 steps 建用例（goto 测试页 + expect ai「页面标题
 *   包含 e2e」）+ 同步验证重放（真 UitestHost + 真 repo +
 *   deps.makeJudge 注入——installUitestTools 同款闭包）假 judge pass
 *   全过（2/2）；uitest:runCase 通道重放全链 passed——ai 步行 detail
 *   「[AI 断言] 页面符合预期」（runGet 步行与 testStepResult 库行同面）
 *   + 快照里的 ai 步带 prompt（步骤清单「AI 断言」徽标的数据源）；总闸
 *   关（option 缺席=关）+ 无 env → 恒 fail 指引 judge：ai 步 failed 固定
 *   文案、run failed（AJ27 advisory——不拦截整次重放）。次数闸支线
 *   （31 步 ai 用例第 31 步 fail 指明上限）按计划授权取舍由 core 单测
 *   钉（runner.test.ts「次数闸」）——E2E 只钉主链。
 * - 路径 Y 视觉复核链（AI 判定批 4 补路径，spec §5.2，AJ9-AJ17）：真
 *   DB + 真 Chromium 上钉复核全链——用例开 ai.review.enabled
 *   （caseUpdate 写 configJson）+ 总闸开（option 行真写）+ 视觉步首跑
 *   捕获基线（路径 E 同款链）→ 换页面版本二跑制造 diff（failed +
 *   diffImageRelPath 入库）→ TIANSHU_E2E_AI_REVIEW_RESPONSE env 注入缝
 *   （本批补在 uitest-review.ts 的 e2eReviewResponse——模型解析之前、
 *   双闸之后，env 只替模型调用不替闸判定；E2E 临时数据根无模型行，
 *   无缝则模型解析必 unavailable 跳过）→ 假复核 agrees「真实回归」落列
 *   （runGet 步行与库行同面）+ 假窗口捕获 uitest:reviewUpdated 广播
 *   {runId, caseId}（runCase 收口后复核异步派发——waitUntil 等到）；
 *   advisory 不翻 pass/fail：复核后 run 行仍 failed、步仍 failed。
 *
 * 运行：npm run test:e2e:uitest（node 原生 types，文件名无 .test. 段不进
 * vitest 常规集）。与 server e2e-smoke（tests/ai/console/e2e-smoke.ts）的
 * 结构与断言风格对齐（createE2eReporter 复用）。
 *
 * 为何需要模块钩子：本脚本直接 import 桌面 electron 域源码
 * （uitest-tools/uitest-browser/assert-url/file-tools）与 @tianshu/core
 * src——桌面域文件使用无扩展名相对导入（vitest/alias 语义），node 原生
 * 解析不吃；core 包 package.json 为 "type":"commonjs"，其 .ts 原地会被
 * node 按 CJS 解析。自举三件（启动时写入 os.tmpdir 临时目录——自带
 * package.json "type":"module" 治 scope，且 node 拒绝对 node_modules 下
 * .ts 做 strip——后 module.register；配置内联不走 init(data)——hooks 线程
 * init 与首次 resolve 有竞态）：
 * - resolve 钩子：无扩展名相对说明符 → .ts/.tsx/index 补齐；
 * - @tianshu/core → core src 拷贝件 shim 重导出（uitest 六模块（三期
 *   增 visual.ts——pixelmatch/pngjs 说明符改写绝对 URL）+ 路径 D
 *   链所需纯函数模块：permission-pattern/crypto-envelope/blocks/
 *   automation-rollup/monitor-events；子路径说明符 graph-schema/
 *   graph-inputs/schedule-schema/automation-stats 单独映射拷贝件——绕开
 *   index.ts 全量图，不拖 langchain 图执行面）；
 * - 路径 D 链的 prompt/graph 分支重依赖与本路径无关（uitest 分支零触达，
 *   R3 零 LLM）——chat.service/langchain-model-factory/tool-registry/
 *   skill-loader/graph-executor/recommend-expert-tool（拖 core expert-market
 *   数据分片）/src-react automation.api（拖渲染层 ipc/store 链）/sqlite-
 *   stmt-cache（裸 require，Electron GC 补丁）经 resolve 钩子按解析结果
 *   URL 重定向到 stub；
 * - electron → stub（路径 D 起 app/ipcMain/BrowserWindow/Notification/
 *   safeStorage 全齐：prisma-client 数据根装配、uitest-ipc 广播面、
 *   runner 缺省通知闭包——注入 mock 后不真弹；路径 E 起 ipcMain.handle
 *   把 handleUser 注册面记录进 handlers map（__ipcHandlers 导出）——
 *   registerUitestIpc 后经真 IPC handler 调 uitest:setBaseline）。
 * 只用 strip 能力（node 原生 type stripping）：运行时闭包内不得有参数
 * 属性 / enum 等不可擦除语法——闭包内已清零，
 * tests/ai/uitest/e2e-uitest-graph.test.ts 守卫（2026-12-21 挂账清偿批 3；
 * 此前靠 --experimental-transform-types 兜参数属性，该 flag 在 Node 26
 * 已移除，脚本只能在 Node 22–25 上跑）。缺省未开 type stripping 的老
 * Node 带 --experimental-strip-types spawnSync 自身一次重启（保
 * package.json 脚本行为纯 `node <file>`）。
 *
 * chromium 二进制：真 resolveChromiumBinary 接线（browsers.json 经
 * createRequire resolve playwright-core/package.json 拼 browsers.json 取
 * revision+browserVersion 双参（CFT URL 构造两段都在 browsers.json）→
 * CDN 真下载解压 → INSTALLATION_COMPLETE 标记后 cached）。
 * 安装目录固定 os.tmpdir()/tianshu-uitest-e2e-chromium——重跑命中 cached
 * 且不污染数据根；路径 D 的 replayCase 浏览器定位（uitestBrowserDir 数据
 * 树）经 junction 复用同一缓存目录，免二次下载。source 三态（downloaded/
 * cached/channel）皆 PASS，输出注明实际 source。无浏览器环境（下载失败
 * 且系统无 Edge，如 CI 无网）→ 打印 SKIP 退出 0，不阻塞常规测试。
 *
 * 浏览器直连：本冒烟的四个浏览器启动位（含产品闭包 uitest-ipc.ts 的那个）
 * 全在本进程，入口处 import tests/lib/browser-direct-proxy.mjs 给
 * chromium.launch 追加 --proxy-server=direct://——被测页只在 127.0.0.1，
 * 不随系统代理解析（系统代理是取不回来的 PAC 时，Chromium 首个请求要等
 * PAC 取回超时 30 秒，恰等于步骤预算，各路径首步必红）。
 */
import { spawnSync } from "node:child_process";
import { deepStrictEqual } from "node:assert";
import fs, {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { createRequire, register } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createE2eReporter } from "../console/e2e-helpers.ts";

import type {
  Browser,
  BrowserContext,
  BrowserType,
  Frame,
  FrameLocator,
  Page,
} from "playwright-core";
import type { UitestStep, UitestTrace, UitestUploadFile } from "@tianshu/core";
import type {
  ToolContext,
  ToolDefinition,
} from "../../../electron/domains/ai/agent/file-tools.ts";
import type UitestRepo from "../../../electron/domains/ai/uitest/uitest.repo.ts";
import type { UitestHost } from "../../../electron/domains/ai/uitest/uitest-browser.ts";
import type { BinaryResolution } from "../../../electron/domains/ai/uitest/binary-resolver.ts";
import type {
  PickResult,
  RecorderHost,
  RecorderHostDeps,
  RecorderLaunchOpts,
  RecorderStatus,
} from "../../../electron/domains/ai/uitest/recorder/recorder-host.ts";

/** core 命名空间类型（动态 import 经 tsconfig paths 解析到 src） */
type CoreModule = typeof import("@tianshu/core");

// —— 路径常量（脚本自定位：desktop 包内 tests/ai/uitest） ——

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = path.resolve(SCRIPT_DIR, "..", "..", "..");
/** @tianshu/core src 根（钩子 shim 指向；alias 单源同 tsconfig paths） */
const CORE_SRC = path.resolve(
  DESKTOP_ROOT,
  "..",
  "..",
  "packages",
  "tianshu-core",
  "src",
);
/** chromium 安装缓存（固定复用——重跑命中 cached，不污染数据根） */
const CHROMIUM_CACHE_DIR = path.join(
  os.tmpdir(),
  "tianshu-uitest-e2e-chromium",
);
/** node-ABI better-sqlite3 副本（vitest alias 同款语义；postinstall 装配） */
const NATIVE_SQLITE_DIR = path.join(
  DESKTOP_ROOT,
  ".native-node",
  "node_modules",
  "better-sqlite3",
);

const reporter = createE2eReporter("uitest-e2e");
const { log, pass } = reporter;

/** 断言失败即抛——函数声明形态保 never 控制流分析（reporter 解构件不保） */
function fail(label: string, detail: string): never {
  return reporter.fail(label, detail);
}

/** 浏览器直连垫片（tests/lib/browser-direct-proxy.mjs）的生效信号：标记就在
 *  这个 chromium.launch 上才算打上了——前提被打破（依赖树里出现第二份
 *  playwright-core、加载形态变了）时红在这里，而不是等到被测页首步 30 秒
 *  超时（与本机 PAC 不可达的症状一样，在无代理的机器上那时根本不红） */
function assertBrowserDirectProxy(chromium: { launch: unknown }): void {
  const patched =
    (chromium.launch as { __browserDirectProxy?: unknown })
      .__browserDirectProxy === true;
  if (!patched) {
    fail(
      "浏览器直连垫片",
      "tests/lib/browser-direct-proxy.mjs 没有打上补丁——chromium.launch 上没有生效标记",
    );
  }
}

// —— 自重启：缺省未开 type stripping 的老 Node 带 --experimental-strip-types
// 重启自身一次（22.6 起接受该 flag；保 package.json 脚本行为纯
// `node <file>`）。process.features.typescript === "strip" 即已在 strip 模式
// （缺省开启 type stripping 的 Node 版本），免重启；execArgv 兜底防循环
// （22.10 之前的版本没有 features.typescript）。只用 strip 能力——运行时
// 闭包内零不可擦除语法（tests/ai/uitest/e2e-uitest-graph.test.ts 守卫）；
// --experimental-transform-types 在 Node 26 已移除，不再使用 ——

const inStripMode =
  (process.features as { typescript?: string | boolean }).typescript ===
  "strip";
const stripFlagGiven = process.execArgv.some((arg) =>
  arg.includes("experimental-strip-types"),
);
if (!inStripMode && !stripFlagGiven) {
  const rerun = spawnSync(
    process.execPath,
    ["--experimental-strip-types", ...process.argv.slice(1)],
    { stdio: "inherit", env: process.env },
  );
  process.exit(rerun.status ?? 1);
}

// —— 模块钩子自举（见头注释三件） ——

/**
 * 写 resolve 钩子 + electron stub + core shim 并注册钩子。hooksDir 在
 * os.tmpdir 下、自带 package.json "type":"module"（三重约束折中）：
 * - core src 不能原地加载——packages/tianshu-core 的 package.json 是
 *   "type":"commonjs"，.ts 会被 node 按 CJS 解析（ESM export 语法即炸）；
 * - 不能拷进 desktop 的 node_modules——node 对 node_modules 下 .ts 一律
 *   拒绝 strip/transform（ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING）；
 * - tmpdir 上溯链解析不到 bare 依赖——拷贝时改写说明符："zod" 与
 *   "@langchain/core/messages" → 脚本侧 import.meta.resolve 的绝对 URL
 *   （本包语义解析），内部相对导入 "./schema" → 显式 "./schema.ts"
 *   （其余由钩子补齐兜底）。
 */
function writeAndRegisterModuleHooks(hooksDir: string): void {
  // 拷贝件 scope 自治：不依赖 tmpdir 沿线是否恰有 package.json
  writeFileSync(path.join(hooksDir, "package.json"), '{"type":"module"}\n');
  const zodUrl = JSON.stringify(String(import.meta.resolve("zod")));
  const langchainMessagesUrl = JSON.stringify(
    String(import.meta.resolve("@langchain/core/messages")),
  );
  const dateFnsUrl = JSON.stringify(String(import.meta.resolve("date-fns")));
  const pixelmatchUrl = JSON.stringify(
    String(import.meta.resolve("pixelmatch")),
  );
  const pngjsUrl = JSON.stringify(String(import.meta.resolve("pngjs")));
  const protocolUrl = JSON.stringify(
    String(import.meta.resolve("@tianshu/protocol")),
  );
  const copyCoreFile = (
    rel: string,
    rewrites: Array<[string, string]>,
  ): void => {
    let text = readFileSync(path.join(CORE_SRC, rel), "utf8");
    for (const [from, to] of rewrites) text = text.split(from).join(to);
    writeFileSync(path.join(hooksDir, path.basename(rel)), text);
  };
  copyCoreFile(path.join("uitest", "schema.ts"), [
    ['from "zod"', `from ${zodUrl}`],
  ]);
  copyCoreFile(path.join("uitest", "runner.ts"), [
    ['from "./schema"', 'from "./schema.ts"'],
    ['from "./visual"', 'from "./visual.ts"'],
  ]);
  // EN2 插值纯函数（工程版批 1）：runner 相对导入 "./interpolate"——拷贝件
  // 同目录落地即被钩子补 .ts 命中（其 ./schema 是 import type，transform
  // 擦除无需改写）
  copyCoreFile(path.join("uitest", "interpolate.ts"), []);
  // EN7/EN8 网络桩纯函数（工程版批 2）：playwright-driver 拷贝件值导入
  // "./netmock"（globToRegExp）、uitest-ipc 自 @tianshu/core 取
  // harToNetMocks——同目录拷贝+shim 导出双面补齐（其唯一 import 是
  // import type，transform 擦除无需改写）
  copyCoreFile(path.join("uitest", "netmock.ts"), []);
  copyCoreFile(path.join("uitest", "aria.ts"), []);
  copyCoreFile(path.join("uitest", "playwright-driver.ts"), [
    ['from "./schema"', 'from "./schema.ts"'],
  ]);
  copyCoreFile(path.join("uitest", "visual.ts"), [
    ['from "pixelmatch"', `from ${pixelmatchUrl}`],
    ['from "pngjs"', `from ${pngjsUrl}`],
  ]);
  copyCoreFile("tool-result.ts", []);
  // —— 路径 D 链所需 core 纯函数模块（bare import 命中 shim）——
  copyCoreFile("permission-pattern.ts", []);
  copyCoreFile("crypto-envelope.ts", []);
  copyCoreFile("blocks.ts", [
    ['from "@langchain/core/messages"', `from ${langchainMessagesUrl}`],
  ]);
  // blocks→LangChain 转换（2026-12-02 自 blocks.ts 拆出）：chat/blocks.ts
  // re-export 面（automation-runner 链拖入）——type-only 协议导入 strip 擦除
  copyCoreFile("blocks-to-messages.ts", [
    ['from "@langchain/core/messages"', `from ${langchainMessagesUrl}`],
  ]);
  copyCoreFile("automation-rollup.ts", []);
  copyCoreFile("monitor-events.ts", []);
  copyCoreFile("error-classify.ts", []);
  // 会话压缩加固批 3（CH14）：error-classify 拷贝件值导入 ./context-overflow
  // （溢出文案模式表，零依赖）——缺拷贝件时 core shim 链接期即
  // ERR_MODULE_NOT_FOUND，一条场景都跑不到。拷贝件对协议包的导入是
  // type-only（strip 擦除），所以零 rewrites；哪天改成值导入，要像下方
  // e2e-crypto.ts 那条一样加 protocolUrl 改写（先例写法见上方
  // blocks-to-messages.ts 那条的注释）
  copyCoreFile("context-overflow.ts", []);
  // EN15/EN16 批 6 纯函数（flake 聚合 + 失败分类词表）：uitest.repo 的
  // FLAKE_WINDOW 与 flakeSummaryOf（caseRunStats 的窗口大小与 flaky 判定）
  // 与 uitest-batch 的 classifyUitestFailure 均经 "@tianshu/core" bare
  // import 拖入——两模块零依赖零 rewrites，同目录拷贝即被钩子补 .ts 命中
  copyCoreFile(path.join("uitest", "flake-summary.ts"), []);
  copyCoreFile(path.join("uitest", "failure-classify.ts"), []);
  // PA 批 4b 上传契约两模块：schema.ts 拷贝件值导入 "./upload"（files 的
  // zod schema），uitest-tools 自 @tianshu/core 取哨兵常量与省略/回填/保全
  // 三组纯函数——缺拷贝件时首次动态 import 即 ERR_MODULE_NOT_FOUND，一条
  // 场景都跑不到（upload.ts 的 bare "zod" 改绝对 URL；upload-omit.ts 只
  // 相对导入 ./upload 与 ./schema 的类型，钩子补 .ts 即命中）
  copyCoreFile(path.join("uitest", "upload.ts"), [
    ['from "zod"', `from ${zodUrl}`],
  ]);
  copyCoreFile(path.join("uitest", "upload-omit.ts"), []);
  // PA 批 4c Task 3 页面事件记录模块：globToRegExp 值导入 "./netmock"（钩子
  // 补 .ts 命中同目录拷贝件），其余（playwright-driver / schema）是
  // import type，transform 擦除无需改写
  copyCoreFile(path.join("uitest", "page-events.ts"), []);
  // DR 批 3 Task 2 版本差异纯函数：唯一 import 是 ./schema 的类型（transform
  // 擦除无需改写）——主进程自 Task 5 起按子路径值导入（uitest:caseVersions
  // 出每行的变化摘要）；拷贝件、shim 导出、coreSubpaths 三处一并登记
  copyCoreFile(path.join("uitest", "version-diff.ts"), []);
  copyCoreFile("schedule.ts", [
    ['from "date-fns"', `from ${dateFnsUrl}`],
    ['from "./schedule-schema"', 'from "./schedule-schema.ts"'],
  ]);
  // —— 校准/模型目录家族（校准持久化批起 automation-runner/calibration-
  // store 采样点把 token-count/model-catalog 家族拖入 bare import 面；
  // token-count 的 js-tiktoken 为动态懒加载，路径 D 零 LLM 不触发）——
  copyCoreFile("token-estimate.ts", []);
  copyCoreFile("param-merge.ts", []);
  copyCoreFile("model-catalog.ts", [
    ['from "./param-merge"', 'from "./param-merge.ts"'],
  ]);
  copyCoreFile("token-count.ts", [
    ['from "./token-estimate"', 'from "./token-estimate.ts"'],
  ]);
  copyCoreFile("tool-output-trim.ts", [
    ['from "./blocks"', 'from "./blocks.ts"'],
    ['from "./token-count"', 'from "./token-count.ts"'],
  ]);
  copyCoreFile("history-truncate.ts", [
    ['from "./blocks"', 'from "./blocks.ts"'],
    ['from "./token-count"', 'from "./token-count.ts"'],
    ['from "./tool-output-trim"', 'from "./tool-output-trim.ts"'],
    ['from "./token-estimate"', 'from "./token-estimate.ts"'],
  ]);
  // —— relay E2E 加密家族（uitest-ipc → server/connections → relay-
  // transport/relay-ak 拖入；E2E wire 常量自协议包 re-export，拷贝件的
  // bare 协议说明符经绝对 URL 改写保链）——
  copyCoreFile("relay-credential.ts", []);
  copyCoreFile("e2e-crypto.ts", [
    ['from "@tianshu/protocol"', `from ${protocolUrl}`],
  ]);
  // —— 迁移注册表链（registry-copy → migrations/steps.ts）：v21 的降级标记回填
  // 自 @tianshu/core 主入口取 isDegradedTraceEntry——定义在零依赖的叶子模块
  // trace-degraded.ts（node-support 拖着 langgraph 与执行核，拷不进 shim；
  // 工作流列表第 3 批把它抽了出来）。拷贝件唯一的 import 是 ./node-support
  // 的类型，strip 擦除无需改写；拷贝件与 shim 导出一并登记（守卫第 5 条
  // 钉「主入口具名导入都由 shim 提供」）——
  copyCoreFile(path.join("graph-executor", "trace-degraded.ts"), []);
  // —— 路径 D 链所需 core 子路径模块（"@tianshu/core/<sub>" 单独映射）——
  copyCoreFile("graph-schema.ts", [['from "zod"', `from ${zodUrl}`]]);
  copyCoreFile("graph-inputs.ts", [
    ['from "./graph-schema"', 'from "./graph-schema.ts"'],
  ]);
  // 工作流团队共享纯函数（2026-12-30 移动端接入批上收子路径）：闭包解析 /
  // 密钥扫描 / 引用重写 / 重绑扫描 / 五态判定——主进程编排口按子路径值导入
  // 拖入（graph-team-library-ipc 在 E2E 模块图里）；唯一值导入是
  // ./graph-schema，补 .ts 即命中上方拷贝件
  copyCoreFile("graph-team-library.ts", [
    ['from "./graph-schema"', 'from "./graph-schema.ts"'],
  ]);
  copyCoreFile("schedule-schema.ts", [['from "zod"', `from ${zodUrl}`]]);
  copyCoreFile("automation-stats.ts", []);
  const hookFileUrl = (name: string): string =>
    pathToFileURL(path.join(hooksDir, name)).href;
  const desktopFileUrl = (rel: string): string =>
    pathToFileURL(path.join(DESKTOP_ROOT, rel)).href;
  const electronStubUrl = hookFileUrl("electron-stub.mjs");
  const coreShimUrl = hookFileUrl("core-shim.mjs");
  const jwtAdapterUrl = hookFileUrl("jwt-adapter.mjs");
  writeFileSync(
    path.join(hooksDir, "core-shim.mjs"),
    [
      "// e2e-uitest-smoke 生成：@tianshu/core 最小面（uitest 六模块 + EN2",
      "// 插值纯函数 + 批2 网络桩纯函数 + 路径 D 链纯函数 + 校准/模型目录",
      "// + relay E2E 加密家族 + 批6 flake/失败分类 + PA 批 4b 上传契约两",
      "// 模块拷贝件 + PA 批 4c 页面事件记录模块拷贝件 + DR 批 3 版本差异",
      "// 模块拷贝件 + 迁移链的降级判定叶子 trace-degraded）——绕开",
      "// src/index.ts 全量图（不拖",
      "// langchain 图执行面，不依赖 dist 时序）",
      'export * from "./schema.ts";',
      'export * from "./runner.ts";',
      'export * from "./aria.ts";',
      'export * from "./playwright-driver.ts";',
      'export * from "./visual.ts";',
      'export * from "./interpolate.ts";',
      'export * from "./netmock.ts";',
      'export * from "./tool-result.ts";',
      'export * from "./permission-pattern.ts";',
      'export * from "./crypto-envelope.ts";',
      'export * from "./blocks.ts";',
      'export * from "./blocks-to-messages.ts";',
      'export * from "./automation-rollup.ts";',
      'export * from "./monitor-events.ts";',
      'export * from "./error-classify.ts";',
      'export * from "./flake-summary.ts";',
      'export * from "./failure-classify.ts";',
      'export * from "./upload.ts";',
      'export * from "./upload-omit.ts";',
      'export * from "./page-events.ts";',
      'export * from "./version-diff.ts";',
      'export * from "./schedule.ts";',
      'export * from "./token-estimate.ts";',
      'export * from "./param-merge.ts";',
      'export * from "./model-catalog.ts";',
      'export * from "./token-count.ts";',
      'export * from "./tool-output-trim.ts";',
      'export * from "./history-truncate.ts";',
      'export * from "./relay-credential.ts";',
      'export * from "./e2e-crypto.ts";',
      'export * from "./trace-degraded.ts";',
      "",
    ].join("\n"),
  );
  writeFileSync(
    path.join(hooksDir, "electron-stub.mjs"),
    [
      "// e2e-uitest-smoke 生成：electron npm 包 ESM 下导出字符串（二进制",
      "// 路径），named import 在链接期即炸——按冒烟路径实际触达面给 stub：",
      "// shell（file-tools）/app（paths/prisma 数据根装配，userData 指向",
      "// TIANSHU_E2E_USER_DATA 隔离目录）/ipcMain（ipc-user 注册面，仅声明",
      "// 不触达）/BrowserWindow（uitest-ipc/change-bus 广播面，无窗静默）/",
      "// dialog（uitest-ipc save 规格通道 import 面，取消形态兜底）/",
      "// Notification（runner 缺省通知闭包，路径 D 注入 mock 不真弹）/",
      "// safeStorage（master-key）；类型位值导入（IpcMainInvokeEvent 等）",
      "// node strip-types 不擦除非 import type 命名——给空类占位",
      'import os from "node:os";',
      "const noop = async () => {};",
      "export const shell = { openExternal: noop, openPath: noop, trashItem: noop };",
      "export const app = {",
      "  isPackaged: false,",
      "  getPath: () => process.env.TIANSHU_E2E_USER_DATA ?? os.tmpdir(),",
      "  getAppPath: () => process.cwd(),",
      // 批 1 起 replayCase/recordStart 开 context 前经 currentUitestLocale
      // 读 app.getLocale()（option 行 auto 缺省回落系统）——stub 给固定值
      '  getLocale: () => "zh-CN",',
      "  on: noop,",
      "};",
      "export const ipcMain = (() => {",
      "  // 路径 E 起：handleUser 注册面记录进 map——registerUitestIpc 后",
      "  // 经真 IPC handler 直调（token 校验层完整触达）",
      "  const handlers = new Map();",
      "  return {",
      "    handle: (channel, handler) => {",
      "      handlers.set(channel, handler);",
      "    },",
      "    on: noop,",
      "    __handlers: handlers,",
      "  };",
      "})();",
      "export const BrowserWindow = { getAllWindows: () => [] };",
      "export const dialog = {",
      "  // 路径 D 起 uitest-ipc 图拉入（save 规格通道 import 面）；冒烟路径",
      "  // 不触发真弹窗，stub 取消形态兜底",
      "  showSaveDialog: async () => ({ canceled: true }),",
      "  showOpenDialog: async () => ({ canceled: true }),",
      "};",
      "export class Notification {",
      "  constructor(options) {",
      "    this.options = options ?? {};",
      "  }",
      "  show() {}",
      "}",
      "export const safeStorage = { isEncryptionAvailable: () => false };",
      "export const IpcMainInvokeEvent = class {};",
      "export const WebContents = class {};",
      "export const Session = class {};",
      "export default { shell };",
      "",
    ].join("\n"),
  );
  // 路径 D 链 stub：prompt/graph 分支重依赖与 uitest 分支无关（R3 零
  // LLM，uitest 分支零触达）——重定向后 import 面齐全、执行面永不触达
  writeFileSync(
    path.join(hooksDir, "chat-stub.mjs"),
    "export async function runChatStream() {\n" +
      '  throw new Error("E2E stub: prompt 分支不应触达");\n}\n',
  );
  writeFileSync(
    path.join(hooksDir, "model-factory-stub.mjs"),
    "export function createChatModel() {\n" +
      '  throw new Error("E2E stub: 模型工厂不应触达");\n}\n',
  );
  writeFileSync(
    path.join(hooksDir, "tool-registry-stub.mjs"),
    [
      "export const registry = { getDefinitions: () => [] };",
      "export function filterDisabledTools(defs) {",
      "  return defs;",
      "}",
      "export function registerTools() {}",
      "export function unregisterTools() {}",
      "",
    ].join("\n"),
  );
  writeFileSync(
    path.join(hooksDir, "skill-loader-stub.mjs"),
    "export async function loadSkills() {\n  return [];\n}\n",
  );
  writeFileSync(
    path.join(hooksDir, "graph-executor-stub.mjs"),
    "export async function executeGraphRun() {\n" +
      '  throw new Error("E2E stub: graph 分支不应触达");\n}\n',
  );
  writeFileSync(
    path.join(hooksDir, "automation-api-stub.mjs"),
    'export const AUTOMATION_CHANGED_EVENT = "automation:tasks-changed";\n',
  );
  writeFileSync(
    path.join(hooksDir, "expert-tool-stub.mjs"),
    "export const EXPERT_RECOMMEND_TOOL_NAMES = new Set();\n",
  );
  writeFileSync(
    path.join(hooksDir, "sqlite-stmt-cache-stub.mjs"),
    "// prisma-client 副作用补丁（Electron GC 竞态修复）与本 E2E 无关——空壳\n",
  );
  // jsonwebtoken（CJS）plain-node ESM 命名导出探测失效（import * 命名空间
  // 无 sign/verify）——适配器转 createRequire require 后具名重导出。真实
  // 主进程由 rolldown 打包消化，本适配仅 E2E 环境所需（路径 E 起经
  // ipc-user 真签发/校验 token）
  writeFileSync(
    path.join(hooksDir, "jwt-adapter.mjs"),
    [
      "// e2e-uitest-smoke 生成：jsonwebtoken CJS→ESM 具名导出适配",
      'import { createRequire } from "node:module";',
      `const require = createRequire(${JSON.stringify(path.join(DESKTOP_ROOT, "package.json"))});`,
      'const jwt = require("jsonwebtoken");',
      "export const sign = jwt.sign;",
      "export const verify = jwt.verify;",
      "export const decode = jwt.decode;",
      "export default jwt;",
      "",
    ].join("\n"),
  );
  // better-sqlite3 ESM 壳（录制第二批 Task 6 补）：resolve 钩子短路到 CJS
  // 文件 URL 的 ESM interop 在 node ≤ 24 破损（default 恒空对象、namespace
  // 出现字面 module.exports 键——@prisma/adapter-better-sqlite3 静态
  // import Database 即拿空壳，connect 报「Database is not a constructor」；
  // node 26 起才修复，壳链不依赖它——各 Node 版本走同一条路）——壳
  // 改经 createRequire 锚定 .native-node 副本内走 CJS 加载链（与
  // Module._resolveFilename 补丁同缓存实例），default 即 Database 构造器
  writeFileSync(
    path.join(hooksDir, "better-sqlite3-shim.mjs"),
    [
      "// e2e-uitest-smoke 生成：better-sqlite3 ESM 壳（CJS 经 require 链取）",
      'import { createRequire } from "node:module";',
      `const require = createRequire(${JSON.stringify(path.join(NATIVE_SQLITE_DIR, "package.json"))});`,
      'const mod = require("better-sqlite3");',
      "export default mod;",
      "export const SqliteError = mod.SqliteError;",
      "",
    ].join("\n"),
  );
  // AR-T2 迁移注册表拷贝件（路径 D 前置）：registry.ts 以 __dirname 锚定
  // script 目录，但 __dirname 在 ESM .ts（node 原生直跑）下不可靠
  // ——实测被注入成链上前一个 CJS 模块的目录（prisma generated），两候选
  // 全落空即抛「script 目录不可达」；拷贝件把 __dirname 字面量钉死为真实
  // migrations 目录，两个相对导入改绝对 URL（拷贝件居 hooksDir，相对解析
  // 会逃逸）。仅 .ts 直跑形态消费——vitest（vite 供 __dirname）与打包态
  // （rolldown bundle 内锚成立）不走此拷贝
  {
    const migrationsDir = path.join(
      DESKTOP_ROOT,
      "electron/infrastructure/migrations",
    );
    const registryText = readFileSync(
      path.join(migrationsDir, "registry.ts"),
      "utf8",
    )
      .split('from "./steps"')
      .join(
        `from ${JSON.stringify(pathToFileURL(path.join(migrationsDir, "steps.ts")).href)}`,
      )
      .split('from "../../commons/sql-file-executor"')
      .join(
        `from ${JSON.stringify(pathToFileURL(path.join(DESKTOP_ROOT, "electron/commons/sql-file-executor.ts")).href)}`,
      )
      .split("__dirname")
      .join(JSON.stringify(migrationsDir));
    writeFileSync(path.join(hooksDir, "registry-copy.ts"), registryText);
  }
  const redirects = {
    [desktopFileUrl("electron/domains/ai/chat/chat.service.ts")]:
      hookFileUrl("chat-stub.mjs"),
    [desktopFileUrl(
      "electron/domains/ai/orchestration/langchain-model-factory.ts",
    )]: hookFileUrl("model-factory-stub.mjs"),
    [desktopFileUrl("electron/domains/ai/agent/tool-registry.ts")]: hookFileUrl(
      "tool-registry-stub.mjs",
    ),
    [desktopFileUrl("electron/domains/ai/agent/skill-loader.ts")]: hookFileUrl(
      "skill-loader-stub.mjs",
    ),
    [desktopFileUrl("electron/domains/ai/orchestration/graph-executor.ts")]:
      hookFileUrl("graph-executor-stub.mjs"),
    [desktopFileUrl("src-react/domains/ai/automation/api/automation.api.ts")]:
      hookFileUrl("automation-api-stub.mjs"),
    [desktopFileUrl("electron/domains/ai/agent/recommend-expert-tool.ts")]:
      hookFileUrl("expert-tool-stub.mjs"),
    [desktopFileUrl("electron/commons/sqlite-stmt-cache.ts")]: hookFileUrl(
      "sqlite-stmt-cache-stub.mjs",
    ),
    [desktopFileUrl("electron/infrastructure/migrations/registry.ts")]:
      hookFileUrl("registry-copy.ts"),
  };
  const coreSubpaths = {
    "@tianshu/core/graph-schema": hookFileUrl("graph-schema.ts"),
    // 工作流团队共享纯函数子路径（2026-12-30 移动端接入批——主进程编排口
    // 按子路径值导入拖入 E2E 模块图）
    "@tianshu/core/graph-team-library": hookFileUrl("graph-team-library.ts"),
    "@tianshu/core/graph-inputs": hookFileUrl("graph-inputs.ts"),
    "@tianshu/core/schedule-schema": hookFileUrl("schedule-schema.ts"),
    "@tianshu/core/automation-stats": hookFileUrl("automation-stats.ts"),
    // PA 批 4b Task 7 的 upload-pick（uitest-ipc 拉入）经子路径取
    // UPLOAD_FILE_MAX_BYTES——tsconfig 的 "@tianshu/core/*" 模式同款
    "@tianshu/core/uitest/upload": hookFileUrl("upload.ts"),
    // DR 批 3 Task 2：主进程自 Task 5 起按子路径值导入版本差异纯函数
    // （uitest:caseVersions 出每行的变化摘要）——同一 "@tianshu/core/*" 模式
    "@tianshu/core/uitest/version-diff": hookFileUrl("version-diff.ts"),
  };
  writeFileSync(
    path.join(hooksDir, "hooks.mjs"),
    [
      "// e2e-uitest-smoke 生成：module.register resolve 钩子（配置内联，",
      "// 不走 init(data)——hooks 线程 init 与首次 resolve 有竞态）",
      `const ELECTRON_STUB_URL = ${JSON.stringify(electronStubUrl)};`,
      `const CORE_SHIM_URL = ${JSON.stringify(coreShimUrl)};`,
      `const JWT_ADAPTER_URL = ${JSON.stringify(jwtAdapterUrl)};`,
      `const BSQLITE_SHIM_URL = ${JSON.stringify(hookFileUrl("better-sqlite3-shim.mjs"))};`,
      `const CORE_SUBPATHS = ${JSON.stringify(coreSubpaths)};`,
      `const REDIRECTS = ${JSON.stringify(redirects)};`,
      "const RELATIVE = /^\\.\\.?\\//;",
      "const HAS_EXT = /\\.(m?js|cjs|tsx?|json)$/;",
      'const SUFFIXES = [".ts", ".tsx", "/index.ts", "/index.tsx"];',
      "async function resolveTarget(specifier, context, next) {",
      "  if (!RELATIVE.test(specifier) || HAS_EXT.test(specifier)) {",
      "    return await next(specifier, context);",
      "  }",
      "  let lastErr;",
      "  for (const suffix of SUFFIXES) {",
      "    try {",
      "      return await next(specifier + suffix, context);",
      "    } catch (err) {",
      "      lastErr = err;",
      "    }",
      "  }",
      "  throw lastErr;",
      "}",
      "export async function resolve(specifier, context, next) {",
      '  if (specifier === "electron") {',
      "    return { url: ELECTRON_STUB_URL, shortCircuit: true };",
      "  }",
      '  if (specifier === "better-sqlite3") {',
      "    // ESM 消费面（adapter 静态 import 等）走生成壳：直跳 CJS 文件",
      "    // URL 的 interop 在 node ≤ 24 破损（见壳文件头注释）",
      "    return { url: BSQLITE_SHIM_URL, shortCircuit: true };",
      "  }",
      '  if (specifier === "@tianshu/core") {',
      "    return { url: CORE_SHIM_URL, shortCircuit: true };",
      "  }",
      '  if (specifier === "jsonwebtoken") {',
      "    return { url: JWT_ADAPTER_URL, shortCircuit: true };",
      "  }",
      "  const sub = CORE_SUBPATHS[specifier];",
      "  if (sub) {",
      "    return { url: sub, shortCircuit: true };",
      "  }",
      "  const resolved = await resolveTarget(specifier, context, next);",
      '  const target = REDIRECTS[resolved.url.split("?")[0]];',
      "  if (target) {",
      "    return { url: target, shortCircuit: true };",
      "  }",
      "  return resolved;",
      "}",
      "",
    ].join("\n"),
  );
  register(pathToFileURL(path.join(hooksDir, "hooks.mjs")).href, {
    parentURL: import.meta.url,
  });
}

async function ensureHooksInstalled(hooksDir: string): Promise<void> {
  writeAndRegisterModuleHooks(hooksDir);
  // register 异步装配——让一轮宏任务落地后再放行动态 import
  await new Promise<void>((resolveTick) => setImmediate(resolveTick));
}

/**
 * better-sqlite3 CJS 解析改道（路径 D 真 prisma 链，双 ABI 常备语义同
 * vitest.config alias）：根 node_modules 常驻 Electron ABI（NODE_MODULE
 * VERSION 149），plain node（ABI 137）dlopen 即炸——落到 .native-node 的
 * node-ABI 副本。Module._resolveFilename 补丁同时覆盖 CJS require 链
 * （@prisma/adapter-better-sqlite3）与 ESM→CJS 解析（checkpoint-store），
 * module.register resolve 钩子管不到 CJS require。副本缺失时 fail-fast
 * 抛可读错误（三期 Task 1 前为静默跳过——跳过后 prisma 链 dlopen 炸出
 * 难懂的 NODE_MODULE_VERSION mismatch，报错不实）：postinstall 未跑的
 * 场景先走 setup:native-node 修复再重试。
 */
function redirectNativeSqliteResolution(): void {
  if (!existsSync(NATIVE_SQLITE_DIR)) {
    throw new Error(
      "better-sqlite3 node-ABI 副本缺失（apps/tianshu-desktop/.native-node）：" +
        "本 E2E 以 plain node 直跑主进程源码（ABI 137），根 node_modules 的 " +
        "Electron ABI 副本不可加载。请先执行 `npm run setup:native-node` " +
        "装配副本后重试（随根 postinstall 自动跑，缺失即装配失败需排查）",
    );
  }
  const nodeRequire = createRequire(import.meta.url);
  const Module = nodeRequire("node:module") as unknown as {
    _resolveFilename: (
      this: unknown,
      request: string,
      ...rest: unknown[]
    ) => string;
  };
  const originalResolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) {
    return originalResolve.call(
      this,
      request === "better-sqlite3" ? NATIVE_SQLITE_DIR : request,
      ...rest,
    );
  };
}

// —— 本地测试页（127.0.0.1 随机端口；三路径共用） ——

const TEST_PAGE_HTML = [
  '<!doctype html><html><head><meta charset="utf-8">',
  "<title>uitest e2e 冒烟测试页</title></head><body>",
  '<main id="page1">',
  "  <h1>uitest 冒烟测试页</h1>",
  '  <button id="inc">点我加一</button>',
  '  <span id="count">计数：0</span>',
  '  <input id="name" placeholder="姓名" />',
  '  <select id="fruit">',
  '    <option value="apple">苹果</option>',
  '    <option value="banana">香蕉</option>',
  "  </select>",
  '  <a id="next" href="#page2">前往第二页</a>',
  "</main>",
  '<main id="page2" hidden>',
  "  <h1>第二页</h1>",
  '  <p id="page2-text">第二页内容</p>',
  '  <a id="back" href="#page1">返回</a>',
  "</main>",
  "<script>",
  "  var n = 0;",
  "  document.getElementById('inc').addEventListener('click', function () {",
  "    n += 1;",
  "    document.getElementById('count').textContent = '计数：' + n;",
  "  });",
  "  setTimeout(function () {",
  "    var b = document.createElement('button');",
  "    b.id = 'later';",
  "    b.textContent = '迟到按钮';",
  "    document.getElementById('page1').appendChild(b);",
  "  }, 800);",
  "  window.addEventListener('hashchange', function () {",
  "    var p2 = window.location.hash === '#page2';",
  "    document.getElementById('page1').hidden = p2;",
  "    document.getElementById('page2').hidden = !p2;",
  "  });",
  "</script>",
  "</body></html>",
].join("\n");

/** PA 批 3 路径 C 的 iframe 按 ref 页（PA 批 1 时是 srcdoc 守护页，批 3
 *  Task 9 翻转）：同源子页 iframe——ai 快照把框内元素挂在 iframe 行之下、
 *  末尾带 frame 图例，按 ref 操作落在框内生效 */
const IFRAME_PAGE_HTML = [
  '<!doctype html><html><head><meta charset="utf-8">',
  "<title>uitest e2e iframe 按 ref 页</title></head><body>",
  "<main>",
  '  <button id="inc">主页面按钮</button>',
  '  <span id="count">计数：0</span>',
  '  <iframe style="width:200px;height:80px;border:0" src="/frame-child"></iframe>',
  "</main>",
  "<script>",
  "  var n = 0;",
  "  document.getElementById('inc').addEventListener('click', function () {",
  "    n += 1;",
  "    document.getElementById('count').textContent = '计数：' + n;",
  "  });",
  "</script>",
  "</body></html>",
].join("\n");

/** PA 批 3 路径 C 的同源子页（/frame-child）：点击改写父文档的 #count——
 *  与父页同源才够得着 parent.document，读回主页面即知点击落在框内 */
const FRAME_CHILD_HTML =
  '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
  "<button id=\"fin\" onclick=\"parent.document.getElementById('count').textContent='计数：框内已点'\">框内按钮</button>" +
  "</body></html>";

/** PA 批 2 路径 O 夹具：诱饵元素组——顶层页与中间页共用，与最里层同 id、
 *  文案不同；点击只把本页 #n 改成「诱饵被点」。#only-frame 是 600×120
 *  定框（最里层保持自然尺寸）——frames 被忽略时元素级截图截到诱饵，尺寸
 *  对不上即红 */
const FRAME_DECOY_BODY = [
  "<button id=\"inner-btn\" onclick=\"document.getElementById('n').textContent='诱饵被点'\">诱饵按钮</button>",
  '<span id="n">诱饵计数</span>',
  '<input id="inner-input">',
  '<p id="only-frame" style="width:600px;height:120px">诱饵段落</p>',
].join("");

/** PA 批 2 路径 O 夹具：最里层页——点击把 #n 改成「1」 */
const FRAME_INNER_HTML =
  '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
  "<button id=\"inner-btn\" onclick=\"document.getElementById('n').textContent='1'\">内层按钮</button>" +
  '<span id="n">0</span><input id="inner-input"><p id="only-frame">只在最里层</p>' +
  "</body></html>";

const htmlPage = (body: string): string =>
  '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
  body +
  "</body></html>";

/** PA 批 3 路径 O「按 ref」夹具：普通框页——点击把本框的 #c 加一（读回各框
 *  的计数即知点击落在哪个框、点了几次）；/ref 页嵌两份（仅 title 的 iframe
 *  与无属性的 iframe） */
const FRAME_PLAIN_HTML = htmlPage(
  "<button id=\"p\" onclick=\"document.getElementById('c').textContent=String(Number(document.getElementById('c').textContent)+1)\">普通框按钮</button>" +
    '<span id="c">0</span>',
);

/** PA 批 3 路径 O「按 ref」夹具：四层嵌套的最里层——「最深按钮」所在 frame
 *  超出 frame 路径 3 层上限（FRAME_PATH_MAX_DEPTH） */
const FRAME_DEEPEST_HTML = htmlPage('<button id="deepest">最深按钮</button>');

/** PA 批 3 路径 O「按 ref」夹具：/deep1 顶层文档里的同名诱饵——与最里层
 *  同名的「最深按钮」，点击改写 #deepest-marker。按 ref 被拒之后读回标记
 *  未变，即直接证明没有落到主 frame 去点同名元素 */
const FRAME_DEEPEST_DECOY =
  '<span id="deepest-marker">未点</span>' +
  "<button onclick=\"document.getElementById('deepest-marker').textContent='诱饵被点'\">最深按钮</button>";

interface TestPageServer {
  port: number;
  close(): Promise<void>;
}

/** 页面 server 工厂：HTML 经 getter 供给（入参 = 请求路径——favicon 等
 *  杂路径可分辨）——闭包换值即「被测页变更」（路径 E 视觉基线的换版
 *  二重放、路径 H 瞬态失败页按请求计数换版靠此实现；A/B/C/D/F/G 固定
 *  页传常量忽略 url） */
function startPageServer(
  getHtml: (url: string) => string,
): Promise<TestPageServer> {
  return listenLocal(
    http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(getHtml(req.url ?? "/"));
    }),
  );
}

/** 只接受连接、永不应答的本机服务（路径 Q 的「挂着不应答的 iframe」——src
 *  指向它的 iframe 初始导航永不提交）；关闭时先掐掉挂着的连接再 close
 *  （在途请求不会自己结束，server.close 等不到） */
async function startHangingServer(): Promise<TestPageServer> {
  const server = http.createServer(() => {
    /* 永不应答 */
  });
  const listening = await listenLocal(server);
  return {
    port: listening.port,
    close: async () => {
      server.closeAllConnections();
      await listening.close();
    },
  };
}

/** http 服务监听本机随机端口（夹具服务的公共骨架）：端口与关闭函数交回
 *  调用方 */
function listenLocal(server: http.Server): Promise<TestPageServer> {
  return new Promise<TestPageServer>((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("测试页 server 端口解析失败"));
        return;
      }
      resolve({
        port: address.port,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

// —— 小工具 ——

/** PNG 魔数（\x89PNG）——rider 2 的核实点：page.screenshot 默认 PNG */
function isPng(buf: Buffer): boolean {
  return (
    buf.length >= 4 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  );
}

/** 回喂文本的最后一行（frame 图例非空时图例另起一行即末行） */
const lastLine = (text: string): string =>
  text.slice(text.lastIndexOf("\n") + 1);

/** frame 图例的各条目原文（`fN=<路径标签>`，PA 批 3 Task 3）——保持图例
 *  原序；末行不是图例时空数组 */
function legendEntries(feed: string): string[] {
  const line = lastLine(feed);
  if (!line.startsWith("[frame 图例] ")) return [];
  return line.slice("[frame 图例] ".length).split("; ");
}

/** frame 图例的各条路径标签——去掉 `f数字=` 前缀、保持图例原序（要排序由
 *  调用方做）；末行不是图例时空数组 */
function legendPaths(feed: string): string[] {
  return legendEntries(feed).map((entry) => entry.replace(/^f\d+=/, ""));
}

/** frame 图例的「前缀 → 路径标签」映射（PA 批 3 终审修复波），保持图例原序
 *  ——ref 的 frame 前缀与图例编号的对应靠它断言（图例把某条路径记在另一个
 *  编号下时，只比路径集合的断言照样绿）；末行不是图例时空映射 */
function legendMap(feed: string): Map<string, string> {
  return new Map(
    legendEntries(feed).map((entry) => {
      const eq = entry.indexOf("=");
      return [entry.slice(0, eq), entry.slice(eq + 1)];
    }),
  );
}

/** 图例条目的编号是否严格升序（锚点条目若有排最前——本文件的图例场景都
 *  没有锚点条目） */
function legendAscending(feed: string): boolean {
  const numbers = legendEntries(feed).map((entry) =>
    Number(/^f(\d+)=/.exec(entry)?.[1]),
  );
  return numbers.every((n, i) => i === 0 || n > numbers[i - 1]);
}

/** ref 的 frame 前缀：`f5e12` → `f5`；无前缀的 ref（主 frame 首个文档，
 *  如 `e5`）→ undefined */
const refPrefix = (ref: string): string | undefined =>
  /^(f\d+)e\d+$/.exec(ref)?.[1];

/** 路径 A 九步全绿重放 */
async function runPathA(
  browser: Browser,
  pageUrl: string,
  core: CoreModule,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    const driver = core.makePlaywrightDriver(page);
    const steps: UitestStep[] = [
      { kind: "goto", url: pageUrl },
      {
        kind: "wait",
        for: "selector",
        locators: [{ by: "css", selector: "#later" }],
      },
      {
        kind: "act",
        action: "fill",
        locators: [{ by: "css", selector: "#name" }],
        value: "天枢",
      },
      {
        kind: "act",
        action: "select",
        locators: [{ by: "css", selector: "#fruit" }],
        value: "banana",
      },
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "#inc" }],
      },
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "#inc" }],
      },
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "#count" }],
        args: { text: "计数：2" },
      },
      {
        kind: "expect",
        matcher: "visible",
        locators: [{ by: "css", selector: "#later" }],
        args: {},
      },
      { kind: "screenshot", note: "路径A 全页" },
    ];
    const result = await core.runTestSteps(driver, steps, { assertUrl });
    if (result.status !== "passed") {
      fail(
        "路径A 全绿重放",
        `status=${result.status}（error=${result.error ?? "-"}）：${JSON.stringify(result.outcomes.map((o) => [o.index, o.status, o.detail]))}`,
      );
    }
    const notPassed = result.outcomes.filter((o) => o.status !== "passed");
    if (notPassed.length > 0) {
      fail(
        "路径A 全绿重放",
        `非 passed 步：${JSON.stringify(notPassed.map((o) => [o.index, o.status, o.detail]))}`,
      );
    }
    const shotOutcome = result.outcomes.find((o) => o.kind === "screenshot");
    const shot = shotOutcome?.screenshot;
    if (!shot || !isPng(shot)) {
      fail(
        "路径A 截图 PNG 魔数",
        shot
          ? `Buffer 头 ${shot.subarray(0, 4).toString("hex")} 非 PNG`
          : "screenshot 步未产出 Buffer",
      );
    }
    pass(
      "路径A 全绿重放",
      `${steps.length} 步全 passed；screenshot ${shot.length}B PNG 魔数 ✓（page.screenshot 默认 PNG——运行结果页截图的数据 URL 前缀应为 image/png）`,
    );
  } finally {
    await context.close().catch(() => {});
  }
}

/** 路径 B 失败取证：错误断言值 → failed + diff + 取证截图落临时文件 */
async function runPathB(
  browser: Browser,
  pageUrl: string,
  core: CoreModule,
  assertUrl: (url: string) => string | null,
  workDir: string,
): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    const driver = core.makePlaywrightDriver(page);
    const steps: UitestStep[] = [
      { kind: "goto", url: pageUrl },
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "#count" }],
        args: { text: "绝不存在的文案" },
        timeoutMs: 800,
      },
    ];
    const result = await core.runTestSteps(driver, steps, { assertUrl });
    if (result.status !== "failed") {
      fail(
        "路径B 失败取证",
        `期望 status=failed 实为 ${result.status}：${JSON.stringify(result.outcomes.map((o) => [o.index, o.status]))}`,
      );
    }
    const failedStep = result.outcomes.find((o) => o.status === "failed");
    // runner race 限时对 expect 步加 EXPECT_GRACE_MS 宽限（终审 I1）：
    // driver pollUntil deadline（=timeoutMs）先到，末轮探测跨 deadline
    // 携 diff 结算，早于 runner 宽限定时器——失败步 detail 即含 driver
    // 产出的「期望文本包含」diff 文案，不再被「步骤超时」抢断
    if (!failedStep?.detail || !failedStep.detail.includes("期望文本包含")) {
      fail(
        "路径B 失败 detail",
        `失败步 detail 未含期望 diff 文案（疑被超时抢断）：${failedStep?.detail ?? "（无 detail）"}`,
      );
    }
    // driver 直调同款 expect：失败侧真实产出 diff（期望文本包含…实际…）
    const probe = await driver.expect({
      kind: "expect",
      matcher: "text",
      locators: [{ by: "css", selector: "#count" }],
      args: { text: "绝不存在的文案" },
      timeoutMs: 500,
    });
    if (probe.passed || !probe.diff.includes("期望文本包含")) {
      fail(
        "路径B 失败 diff",
        `直调 expect 未产出 diff：passed=${probe.passed} diff=「${probe.diff}」`,
      );
    }
    // 取证截图（persistUitestOutcomes 失败步截图同款机制）落临时文件
    const evidence = await driver.screenshot();
    if (evidence.length === 0 || !isPng(evidence)) {
      fail(
        "路径B 取证截图",
        evidence.length === 0
          ? "取证截图为空 Buffer"
          : `取证截图头 ${evidence.subarray(0, 4).toString("hex")} 非 PNG`,
      );
    }
    const evidencePath = path.join(workDir, "uitest-failure-evidence.png");
    writeFileSync(evidencePath, evidence);
    if (!existsSync(evidencePath)) {
      fail("路径B 取证截图落盘", `${evidencePath} 未写出`);
    }
    pass(
      "路径B 失败取证",
      `status=failed；失败步 detail「${failedStep.detail.slice(0, 40)}」+ driver diff「${probe.diff.slice(0, 50)}」；取证截图 ${evidence.length}B PNG 已落临时文件（run 结束随 workDir 删除）`,
    );
  } finally {
    await context.close().catch(() => {});
  }
}

// —— 路径 C：工具直调（真 host + 内存 stub repo） ——

interface RepoStubCalls {
  createCase: Array<Record<string, unknown>>;
  createRun: Array<Record<string, unknown>>;
  recordStepResult: Array<Record<string, unknown>>;
  finishRun: Array<Record<string, unknown>>;
  saveStepScreenshot: Array<Record<string, unknown>>;
  saveSessionScreenshot: Array<Record<string, unknown>>;
}

function makeRepoStub(calls: RepoStubCalls): typeof UitestRepo {
  // 尾部双重断言（as unknown as，私有静态 writeShot 无法对象字面量直
  // 满足）断开上下文类型推断——参数须显式注解；照抄单一事实源
  // UitestRepo 静态签名（Parameters<> 提取，签名演进自动跟随）
  return {
    createCase: async (input: Parameters<typeof UitestRepo.createCase>[0]) => {
      calls.createCase.push({ ...input });
      return { id: 3 };
    },
    updateCase: async () => ({ id: 3 }),
    getCase: async () => null,
    deleteCase: async () => 0,
    listCases: async () => [],
    lastRunOfCase: async () => null,
    getRunWithSteps: async () => null,
    markOrphanRunsError: async () => 0,
    createRun: async (input: Parameters<typeof UitestRepo.createRun>[0]) => {
      calls.createRun.push({ ...input });
      return { id: 1 };
    },
    recordStepResult: async (
      runId: Parameters<typeof UitestRepo.recordStepResult>[0],
      o: Parameters<typeof UitestRepo.recordStepResult>[1],
    ) => {
      calls.recordStepResult.push({ runId, ...o });
    },
    finishRun: async (
      runId: Parameters<typeof UitestRepo.finishRun>[0],
      o: Parameters<typeof UitestRepo.finishRun>[1],
    ) => {
      calls.finishRun.push({ runId, ...o });
    },
    saveStepScreenshot: async (
      runId: Parameters<typeof UitestRepo.saveStepScreenshot>[0],
      stepIndex: Parameters<typeof UitestRepo.saveStepScreenshot>[1],
      data: Parameters<typeof UitestRepo.saveStepScreenshot>[2],
    ) => {
      calls.saveStepScreenshot.push({ runId, stepIndex, bytes: data.length });
      return `uitest/runs/${runId}/step-${stepIndex}.png`;
    },
    saveSessionScreenshot: async (
      sessionId: Parameters<typeof UitestRepo.saveSessionScreenshot>[0],
      data: Parameters<typeof UitestRepo.saveSessionScreenshot>[1],
    ) => {
      calls.saveSessionScreenshot.push({ sessionId, bytes: data.length });
      return `uitest/session/${sessionId}/shot-e2e.png`;
    },
  } as unknown as typeof UitestRepo;
}

/** 工具直调执行器：按名取工具，结构化错误臂统一转断言失败 */
function makeToolRunner(
  tools: ToolDefinition<never>[],
  ctx: ToolContext,
): (name: string, args: Record<string, unknown>) => Promise<string> {
  return async (name, args) => {
    const tool = tools.find((t) => t.name === name);
    if (!tool) fail(`工具 ${name}`, "makeUitestTools 未注册该工具");
    const result = await (
      tool as unknown as ToolDefinition<Record<string, unknown>>
    ).execute(ctx, args);
    if (typeof result !== "string") {
      fail(`工具 ${name}`, `结构化错误：${result.message}`);
    }
    return result;
  };
}

// —— 路径 D：定时回归批执行（automation 二期接入，真 DB + 真 replay） ——

/** E2E 用户 id（user/workspace/testCase/automationTask 归属一致） */
const PATH_D_UID = 7;

/** 路径 T 的他空间用例所属 workspaceId：与本路径的空间不同即可（testCase
 *  对 workspace 无外键，库里不必有这个空间的行） */
const PATH_T_OTHER_WORKSPACE_ID = 900001;
/** 路径 T 他人归属腿的 userId：只插用例 / 目录行，不签它的 token（testCase /
 *  testFolder 对 user 无外键，库里不必有这个用户的行）——与 PATH_D_UID 不同即可 */
const PATH_T_OTHER_UID = 900002;
/** 任务名（通知 title 断言用） */
const PATH_D_TASK_NAME = "e2e 定时回归批";

/** main() finally 收口柄：路径 D 引入的 prisma 连接与 uitest 宿主单例 */
let prismaRef: { $disconnect(): Promise<void> } | null = null;
let uitestHostRef: { dispose(): Promise<void> } | null = null;

/** uitestResultJson 聚合项形状（uitest-batch UitestResultItem 运行时面） */
interface PathDResultItem {
  caseId: number;
  caseName: string;
  runId?: number;
  status: string;
  passedSteps?: number;
  totalSteps?: number;
}

/**
 * 路径 D 主体：真迁移链建库 → 种子 user/workspace → 两用例（一绿一红）
 * → createTask 真建面（targetKind=uitest）→ executeTask(schedule) 真跑
 * → 断言聚合/批状态/通知/triggerType。返回 workspaceId 供路径 E/F 用例
 * 归属复用（同库同用户，E2E 单进程共享种子面）。
 */
async function runPathD(
  pageUrl: string,
  chromiumExecutablePath: string | null,
): Promise<{ workspaceId: number }> {
  const { setUitestNotify, executeTask } =
    await import("../../../electron/domains/ai/automation/automation-runner.ts");
  const prisma = (await import("../../../electron/commons/prisma-client.ts"))
    .default;
  const { Constants } = await import("../../../electron/Constants.ts");
  const { runMigrations } =
    await import("../../../electron/infrastructure/migrations/runner.ts");
  const { default: UitestRepo } =
    await import("../../../electron/domains/ai/uitest/uitest.repo.ts");
  const { default: AutomationRepository } =
    await import("../../../electron/domains/ai/automation/automation.repo.ts");
  const { uitestHost } =
    await import("../../../electron/domains/ai/uitest/uitest-ipc.ts");
  prismaRef = prisma;
  uitestHostRef = uitestHost();

  // 真实迁移链（AR-T2 起 = Application.initDatabase 同一 runner 单点：
  // v1..v17 含 ensure 收编步骤；快照指纹仅防旧库漂移，临时单次库不复跑
  // ——跳过指纹记录）
  const { default: VersionRepository } =
    await import("../../../electron/infrastructure/version/version.repo.ts");
  const before = await VersionRepository.getCurrent();
  const result = await runMigrations(Constants.DATABASE_VERSION);
  log(
    `路径D 数据根迁移 v${before}→v${result.to} 完成（${result.applied.length} 步）`,
  );

  // 种子归属（user/workspace；任务与用例归属校验依赖）。user 显式 id=
  // PATH_D_UID（autoincrement 主键允许显式插入）——路径 E 起真 IPC 面
  // verifyUserId 回查 user 表，幻影 userId 会拒（不显式对齐即炸）
  await prisma.user.create({
    data: { id: PATH_D_UID, username: "uitest-e2e", password: "-" },
  });
  const workspace = await prisma.workspace.create({
    data: { name: "uitest-e2e 空间", userId: PATH_D_UID },
  });

  // chromium 缓存复用：replayCase 的 binary-resolver 在数据树 uitest/browser
  // 定位——junction 指向路径 A 已解析的缓存目录免二次下载（channel 态无
  // 缓存目录跳过；清理时 rmSync 不穿越 junction，缓存目录无恙）
  if (chromiumExecutablePath) {
    const browserDir = path.join(
      process.env.TIANSHU_DATA_ROOT ?? "",
      "dev",
      "uitest",
      "browser",
    );
    fs.mkdirSync(path.dirname(browserDir), { recursive: true });
    try {
      fs.symlinkSync(CHROMIUM_CACHE_DIR, browserDir, "junction");
    } catch {
      // 已存在/平台不支持：resolver 自行走下载→Edge 降级链
    }
  }

  // 两用例：绿（点击计数断言 3 步）+ 红（断错误值 2 步）
  const green = await UitestRepo.createCase({
    userId: PATH_D_UID,
    workspaceId: workspace.id,
    name: "e2e 回归-全绿",
    stepsJson: JSON.stringify([
      { kind: "goto", url: pageUrl },
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "#inc" }],
      },
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "#count" }],
        args: { text: "计数：1" },
      },
    ] satisfies UitestStep[]),
  });
  const red = await UitestRepo.createCase({
    userId: PATH_D_UID,
    workspaceId: workspace.id,
    name: "e2e 回归-失败",
    stepsJson: JSON.stringify([
      { kind: "goto", url: pageUrl },
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "#count" }],
        args: { text: "绝不存在的文案" },
        timeoutMs: 800,
      },
    ] satisfies UitestStep[]),
  });

  // 建任务（真 createTask 建面；R16：uitest 臂 prompt 由 repo 落
  // 「UI 测试回归：<名>」描述串、modelId=0 哨兵；prototype 直构避开构造
  // 器 IPC 注册副作用）
  const repo = Object.create(AutomationRepository.prototype) as InstanceType<
    typeof AutomationRepository
  >;
  const taskRecord = await repo.createTask(
    {
      name: PATH_D_TASK_NAME,
      prompt: "",
      workspaceId: workspace.id,
      modelId: 0,
      targetKind: "uitest",
      uitestTargetJson: JSON.stringify({
        caseIds: [green.id, red.id],
        failFast: false,
        observe: false,
      }),
      schedule: { mode: "periodic", kind: "daily", time: "09:00" },
      scheduleText: "每天 09:00",
      missedPolicy: "skip",
    },
    PATH_D_UID,
  );
  if (taskRecord.prompt !== `UI 测试回归：${PATH_D_TASK_NAME}`) {
    fail("路径D 建任务面", `prompt 非 R16 描述串：${taskRecord.prompt}`);
  }
  const taskRow = await prisma.automationTask.findUnique({
    where: { id: taskRecord.id },
  });
  if (!taskRow) {
    fail("路径D 任务行", "createTask 后 automationTask 查无此行");
  }

  // 通知注入面（runner 注入 mock，不真弹）
  const notifyCalls: Array<[string, string]> = [];
  setUitestNotify((title, body) => {
    notifyCalls.push([title, body]);
  });

  const outcome = await executeTask(taskRow, {
    triggerType: "schedule",
    attempt: 1,
    abort: new AbortController().signal,
  });

  // 断言 1：批 outcome 与 run 行聚合（状态/通过率）
  if (outcome !== "failed") {
    fail("路径D 批 outcome", `期望 failed（含红用例）实为 ${outcome}`);
  }
  const runRow = await prisma.automationRun.findFirst({
    where: { taskId: taskRow.id },
    orderBy: { id: "desc" },
  });
  if (!runRow || runRow.status !== "failed") {
    fail(
      "路径D automationRun",
      `status 期望 failed 实为 ${runRow?.status ?? "无行"}`,
    );
  }
  if (runRow.triggerType !== "schedule") {
    fail("路径D automationRun 触发面", `triggerType=${runRow.triggerType}`);
  }
  const items = JSON.parse(
    runRow.uitestResultJson ?? "[]",
  ) as PathDResultItem[];
  if (items.length !== 2) {
    fail(
      "路径D 聚合 items",
      `期望 2 项实为 ${items.length}：${runRow.uitestResultJson?.slice(0, 200)}`,
    );
  }
  const [greenItem, redItem] = items;
  if (
    greenItem.caseId !== green.id ||
    greenItem.status !== "passed" ||
    typeof greenItem.runId !== "number" ||
    greenItem.passedSteps !== greenItem.totalSteps ||
    (greenItem.totalSteps ?? 0) !== 3
  ) {
    fail(
      "路径D 绿用例聚合项",
      `期望 passed 3/3+runId 实为 ${JSON.stringify(greenItem)}`,
    );
  }
  if (
    redItem.caseId !== red.id ||
    redItem.status !== "failed" ||
    typeof redItem.runId !== "number"
  ) {
    fail(
      "路径D 红用例聚合项",
      `期望 failed+runId 实为 ${JSON.stringify(redItem)}`,
    );
  }

  // 断言 2：通知注入 mock 被调（title=任务名；通过率+首失败文案）
  if (notifyCalls.length !== 1) {
    fail("路径D 通知", `注入 mock 期望 1 次实为 ${notifyCalls.length} 次`);
  }
  const [notifyTitle, notifyBody] = notifyCalls[0];
  if (
    notifyTitle !== PATH_D_TASK_NAME ||
    !notifyBody.includes("通过 1/2") ||
    !notifyBody.includes(`首失败：${red.name}`)
  ) {
    fail("路径D 通知文案", `title=「${notifyTitle}」 body=「${notifyBody}」`);
  }

  // 断言 3：两条 testRun triggerType 均为 schedule（R22）
  const testRuns = await prisma.testRun.findMany({
    where: { caseId: { in: [green.id, red.id] } },
    orderBy: { id: "asc" },
  });
  if (testRuns.length !== 2) {
    fail(
      "路径D testRun 行数",
      `期望 2 行实为 ${testRuns.length}（caseIds ${green.id}/${red.id}）`,
    );
  }
  for (const run of testRuns) {
    const expected = run.caseId === green.id ? "passed" : "failed";
    if (run.triggerType !== "schedule" || run.status !== expected) {
      fail(
        "路径D testRun",
        `caseId=${run.caseId} triggerType=${run.triggerType} status=${run.status}（期望 schedule/${expected}）`,
      );
    }
  }
  pass(
    "路径D 定时回归批执行",
    `两用例批真跑：items=[${greenItem.caseName} ${greenItem.passedSteps}/${greenItem.totalSteps} passed, ${redItem.caseName} failed]，run failed，通知「${notifyTitle}｜${notifyBody}」，testRun schedule ×2`,
  );
  return { workspaceId: workspace.id };
}

// —— 路径 E：视觉基线链（三期 Task 7，R24–R31 真 replay 接线） ——

/** 视觉被测页两版 HTML（改标题文案 + 色块颜色——diff 率远超缺省阈 2%） */
function visualPageHtml(version: 1 | 2): string {
  const title = version === 1 ? "视觉基线第一版" : "视觉基线第二版";
  const block = version === 1 ? "#3fa34d" : "#c0392b";
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    "<title>uitest e2e 视觉基线测试页</title><style>",
    "body{margin:0;background:#ffffff;font-family:sans-serif}",
    "#banner{height:120px;background:#2c5fa8;display:flex;" +
      "align-items:center;padding-left:24px}",
    "#banner h1{color:#ffffff;font-size:28px;margin:0}",
    `#block{width:320px;height:160px;background:${block};margin:24px}`,
    "</style></head><body>",
    `<div id="banner"><h1 id="title">${title}</h1></div>`,
    '<div id="block"></div>',
    "</body></html>",
  ].join("\n");
}

/**
 * 路径 E 主体：可变被测页（server 闭包换 HTML 两版）+ 真 replayCase
 * 三连跑（真 DB/真宿主/真视觉 ctx 文件 IO）——首跑无基线走捕获语义
 * （passed + 基线落盘 + detail「已捕获基线」）→ 换页面版本二重放
 * failed（diff 图落盘 + diffImageRelPath 入库 + detail「视觉基线不一致」）
 * → uitest:setBaseline 经真 IPC handler 覆盖基线 → 三跑 passed。
 */
async function runPathE(workspaceId: number): Promise<void> {
  const { replayCase, registerUitestIpc } =
    await import("../../../electron/domains/ai/uitest/uitest-ipc.ts");
  const { default: prisma } =
    await import("../../../electron/commons/prisma-client.ts");
  const { default: UitestRepo } =
    await import("../../../electron/domains/ai/uitest/uitest.repo.ts");
  const { generateUserToken } =
    await import("../../../electron/commons/ipc-user.ts");
  const { uitestBaselinesDir, uitestRunsDir } =
    await import("../../../electron/commons/paths.ts");

  let currentHtml = visualPageHtml(1);
  const visualServer = await startPageServer(() => currentHtml);
  const visualUrl = `http://127.0.0.1:${visualServer.port}/`;
  try {
    const steps: UitestStep[] = [
      { kind: "goto", url: visualUrl },
      { kind: "expect", matcher: "screenshot", args: {} },
    ];
    const caseRow = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 视觉基线链",
      stepsJson: JSON.stringify(steps),
    });
    // 批 4（EN12 多 viewport）：基线写侧一律落 viewport 归属新名（无
    // configJson → CONTEXT_VIEWPORT 1280×720）；setBaseline 覆盖同规则
    const baselinePath = path.join(
      uitestBaselinesDir(),
      String(caseRow.id),
      "step-1@1280x720.png",
    );

    // 一跑：无基线 → 捕获语义（passed + 基线落盘 + detail「已捕获基线」）
    const run1 = await replayCase(PATH_D_UID, caseRow.id);
    if (run1.status !== "passed" || run1.passedSteps !== 2) {
      fail(
        "路径E 首跑捕获",
        `期望 passed 2/2 实为 ${run1.status} ${run1.passedSteps}/${run1.totalSteps}（error=${run1.error ?? "-"}）`,
      );
    }
    if (!isPng(readFileSync(baselinePath))) {
      fail("路径E 基线落盘", `${baselinePath} 非 PNG 或不存在`);
    }
    const step1 = await prisma.testStepResult.findFirst({
      where: { runId: run1.id, stepIndex: 1 },
    });
    if (
      step1?.status !== "passed" ||
      !step1.detail?.includes("已捕获基线") ||
      step1.diffImageRelPath !== null
    ) {
      fail(
        "路径E 首跑步结果",
        `status=${step1?.status} detail=「${step1?.detail ?? "-"}」 diff=${step1?.diffImageRelPath ?? "-"}`,
      );
    }

    // 二跑：换页面版本二 → failed + diff 图落盘 + diffImageRelPath 入库
    currentHtml = visualPageHtml(2);
    const run2 = await replayCase(PATH_D_UID, caseRow.id);
    if (run2.status !== "failed") {
      fail(
        "路径E 换版重放",
        `期望 failed 实为 ${run2.status}（error=${run2.error ?? "-"}）`,
      );
    }
    const step2 = await prisma.testStepResult.findFirst({
      where: { runId: run2.id, stepIndex: 1 },
    });
    const diffRel = step2?.diffImageRelPath ?? null;
    if (
      step2?.status !== "failed" ||
      !step2.detail?.includes("视觉基线不一致") ||
      diffRel !== `uitest/runs/${run2.id}/step-1-diff.png` ||
      step2.screenshotPath === null
    ) {
      fail(
        "路径E 换版步结果",
        `status=${step2?.status} detail=「${step2?.detail ?? "-"}」 diff=${diffRel} shot=${step2?.screenshotPath ?? "-"}`,
      );
    }
    if (
      !isPng(
        readFileSync(
          path.join(uitestRunsDir(), String(run2.id), "step-1-diff.png"),
        ),
      )
    ) {
      fail("路径E diff 图落盘", `${diffRel} 非 PNG 或不存在`);
    }

    // setBaseline：真 IPC handler（registerUitestIpc 经 handleUser 注册进
    // stub 的 handlers map；generateUserToken 真签发，verifyUserId 解
    // userId + 回查 user 表——token 校验层完整触达）
    registerUitestIpc();
    // stub 取用走裸说明符（与全部桌面源码同一 resolve 链）：node ≥ 22 的
    // module.register 存在 loader realm 分叉——钩子短路加载的模块与直连
    // file URL import 的同路径文件是两个实例（实测 __handlers 互不可见），
    // 直连取 stub 拿到的是空 map
    const electronStub = (await import("electron")) as unknown as {
      ipcMain: { __handlers: Map<string, (...args: unknown[]) => unknown> };
    };
    const setBaseline =
      electronStub.ipcMain.__handlers.get("uitest:setBaseline");
    if (!setBaseline) {
      fail("路径E setBaseline", "registerUitestIpc 后通道未注册进 stub");
    }
    const token = generateUserToken({
      id: PATH_D_UID,
      username: "uitest-e2e",
    });
    const setResult = (await setBaseline(null, run2.id, 1, token)) as {
      ok: boolean;
      error?: string;
    };
    if (setResult.ok !== true) {
      fail("路径E setBaseline", `ok=false error=${setResult.error ?? "-"}`);
    }
    // 基线覆盖保真：新基线字节 = run2 视口 actual（persist 归档件）
    const newBaseline = readFileSync(baselinePath);
    const run2Actual = readFileSync(
      path.join(uitestRunsDir(), String(run2.id), "step-1.png"),
    );
    if (!newBaseline.equals(run2Actual)) {
      fail("路径E 基线覆盖", "setBaseline 后基线字节 ≠ run2 视口 actual");
    }

    // 三跑：基线已更新为版二 → passed
    const run3 = await replayCase(PATH_D_UID, caseRow.id);
    if (run3.status !== "passed") {
      fail(
        "路径E 设基线后重放",
        `期望 passed 实为 ${run3.status}（error=${run3.error ?? "-"}）`,
      );
    }
    pass(
      "路径E 视觉基线链",
      `三连跑（case ${caseRow.id}）：首跑捕获基线（detail「已捕获基线」+ baselines step-1@1280x720.png 落盘）→ 换版二 failed（「${(step2.detail ?? "").slice(0, 34)}」+ diff 图 ${diffRel} 入库）→ setBaseline 经 IPC handler 覆盖基线（字节=run2 actual）→ 三跑 passed`,
    );
  } finally {
    await visualServer.close().catch(() => {});
  }
}

// —— 路径 F：凭据 vault 链（三期 Task 7，R32–R40 真 replay 读侧） ——

/** vault 被测页：cookie 分支——storageState 灌「e2e_auth=1」渲染已登录 */
const VAULT_PAGE_HTML = [
  '<!doctype html><html><head><meta charset="utf-8">',
  "<title>uitest e2e vault 登录态测试页</title></head><body>",
  '<main><p id="auth-state">登录态：游客</p></main>',
  "<script>",
  "  if (document.cookie.indexOf('e2e_auth=1') !== -1) {",
  "    document.getElementById('auth-state').textContent = '登录态：已登录';",
  "  }",
  "</script>",
  "</body></html>",
].join("\n");

/**
 * 路径 F 主体：sealSecret（真 master-key 链）直插 credentialRecord +
 * 用例 credentialId → 真 replayCase 开临时 context 灌 storageState
 * cookie——被测页 cookie 分支渲染「登录态：已登录」，文本断言 passed
 * 即登录态生效；断言 lastUsedAt 非空（touchCredentialUsed）+ uitest/tmp
 * 临时明文文件随重放收口清空。
 */
async function runPathF(workspaceId: number): Promise<void> {
  const { replayCase } =
    await import("../../../electron/domains/ai/uitest/uitest-ipc.ts");
  const { default: prisma } =
    await import("../../../electron/commons/prisma-client.ts");
  const { default: UitestRepo } =
    await import("../../../electron/domains/ai/uitest/uitest.repo.ts");
  const { sealSecret } =
    await import("../../../electron/domains/security/secret-field.ts");
  const { CREDENTIAL_FIELD } =
    await import("../../../electron/domains/ai/uitest/uitest-storage-state.ts");
  const { isEncryptedField } = await import("@tianshu/core");
  const { appDataHome } = await import("../../../electron/commons/paths.ts");

  const vaultServer = await startPageServer(() => VAULT_PAGE_HTML);
  const vaultUrl = `http://127.0.0.1:${vaultServer.port}/`;
  try {
    // 真实 master-key 链铸凭据：sealSecret enc:v1 信封（stub safeStorage
    // 不可用 → 主密钥 hex 明文落 option 表降级形态，信封仍真 AES-GCM）
    const storageState = JSON.stringify({
      cookies: [
        {
          name: "e2e_auth",
          value: "1",
          domain: "127.0.0.1",
          path: "/",
          expires: -1,
          httpOnly: false,
          secure: false,
          sameSite: "Lax",
        },
      ],
      origins: [],
    });
    const sealed = await sealSecret(CREDENTIAL_FIELD, storageState);
    if (sealed === null || !isEncryptedField(sealed)) {
      fail(
        "路径F 铸凭据",
        `sealSecret 产物非 enc:v1 信封：${sealed === null ? "null" : sealed.slice(0, 12)}`,
      );
    }
    const cred = await UitestRepo.createCredential(
      PATH_D_UID,
      "e2e vault 凭据",
      sealed,
    );
    const steps: UitestStep[] = [
      { kind: "goto", url: vaultUrl },
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "#auth-state" }],
        args: { text: "登录态：已登录" },
      },
    ];
    const caseRow = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e vault 登录态链",
      stepsJson: JSON.stringify(steps),
      credentialId: cred.id,
    });

    const run = await replayCase(PATH_D_UID, caseRow.id);
    if (run.status !== "passed" || run.passedSteps !== 2) {
      fail(
        "路径F 登录态重放",
        `期望 passed 2/2 实为 ${run.status} ${run.passedSteps}/${run.totalSteps}（error=${run.error ?? "-"}）——storageState 未生效或凭据解封失败`,
      );
    }
    const runRow = await prisma.testRun.findUnique({ where: { id: run.id } });
    if (runRow?.triggerType !== "replay" || runRow.status !== "passed") {
      fail(
        "路径F testRun",
        `triggerType=${runRow?.triggerType} status=${runRow?.status}`,
      );
    }
    const credRow = await prisma.credentialRecord.findUnique({
      where: { id: cred.id },
    });
    if (credRow?.lastUsedAt == null) {
      fail(
        "路径F touchCredentialUsed",
        `lastUsedAt=${credRow?.lastUsedAt ?? "null"}（重放命中应非空）`,
      );
    }
    // 临时明文文件随重放收口清空（凭据内容不驻盘长存）
    const tmpDir = path.join(appDataHome(), "uitest", "tmp");
    const leftovers = existsSync(tmpDir) ? readdirSync(tmpDir) : [];
    if (leftovers.length > 0) {
      fail("路径F 临时文件清扫", `uitest/tmp 残留 ${leftovers.length} 项`);
    }
    pass(
      "路径F 凭据 vault 链",
      `sealSecret enc:v1 信封（真 master-key）铸 credentialRecord ${cred.id} → 用例 credentialId 引用 → replayCase 灌 storageState cookie 文本断言「登录态：已登录」passed（登录态生效）+ lastUsedAt 非空 + uitest/tmp 已清空`,
    );
  } finally {
    await vaultServer.close().catch(() => {});
  }
}

// —— 路径 H：批 1 工程版六场景（工程版批 1 Task 13，EN1-EN6 收口门） ——

/** 批 1 被测页（常量版）：token 供 extract、mirror/user 回显输入、inc
 *  计数器（loop/branch 的判别性证据）、link 带 data-kind 自定义属性、
 *  locked 禁用输入（matcher attr/enabled 真页面锚） */
const BATCH1_PAGE_HTML = [
  '<!doctype html><html><head><meta charset="utf-8">',
  "<title>uitest e2e 批1工程版测试页</title></head><body>",
  "<main>",
  "  <h1>批1 工程版测试页</h1>",
  '  <span id="token">TK-9F42</span>',
  '  <input id="mirror" placeholder="回显" />',
  '  <input id="user" placeholder="用户" />',
  '  <button id="inc">加一</button>',
  '  <span id="count">计数：0</span>',
  '  <a id="link" href="#detail" data-kind="primary">详情</a>',
  '  <input id="locked" disabled placeholder="锁定" />',
  "</main>",
  "<script>",
  "  var n = 0;",
  "  document.getElementById('inc').addEventListener('click', function () {",
  "    n += 1;",
  "    document.getElementById('count').textContent = '计数：' + n;",
  "  });",
  "</script>",
  "</body></html>",
].join("\n");

/** 场景 6 瞬态失败页：ready=false 缺 #ready（wait selector 超时 → 首跑
 *  failed）且文案「未就绪」；ready=true 就绪态（重试跑 passed）。server
 *  按 /h6 请求计数换版——两 attempt 各一次 goto 即首败次成 */
function h6PageHtml(ready: boolean): string {
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    "<title>uitest e2e 批1瞬态失败页</title></head><body>",
    "<main>",
    ...(ready ? ['  <span id="ready">OK</span>'] : []),
    `  <p id="state">${ready ? "就绪" : "未就绪"}</p>`,
    "</main>",
    "</body></html>",
  ].join("\n");
}

/**
 * 路径 H 主体：批 1 工程版六场景真 Chromium 收口——场景 1/5/6 走真
 * replayCase（configJson 落库→宿主参数化（vars 合并/datasets 展开/retry
 * 循环）→执行核→真浏览器→testRun 落库全链），场景 2/3/4 直跑
 * runTestSteps（路径 A 同形状，outcome 平铺/块摘要可直接断言）。六场景
 * 各一条 pass；任一断言不成立即红。
 */
async function runPathH(
  browser: Browser,
  workspaceId: number,
  core: CoreModule,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const { replayCase } =
    await import("../../../electron/domains/ai/uitest/uitest-ipc.ts");
  const { default: prisma } =
    await import("../../../electron/commons/prisma-client.ts");
  const { default: UitestRepo } =
    await import("../../../electron/domains/ai/uitest/uitest.repo.ts");

  // 场景 6 的瞬态换版：按 /h6 请求计数（query 剥离；favicon 等杂路径走
  // 常量页分支不计入）——首载失败页、其后就绪页
  let h6Loads = 0;
  const batch1Server = await startPageServer((url) => {
    if (url.split("?")[0] === "/h6") {
      h6Loads += 1;
      return h6PageHtml(h6Loads > 1);
    }
    return BATCH1_PAGE_HTML;
  });
  const batch1Url = `http://127.0.0.1:${batch1Server.port}/`;
  const h6Url = `http://127.0.0.1:${batch1Server.port}/h6`;
  try {
    // —— 场景 1：vars+extract 数据流（真 replayCase + configJson vars）——
    // extract 取 #token 页面文本注入运行时池 → fill ${token} 消费 →
    // expect ${expected}（configJson vars 静态层插值）——mirror 初值空，
    // 4/4 passed 即数据流真贯通（插值断链任一步都会 failed）
    const case1 = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批1-vars数据流",
      stepsJson: JSON.stringify([
        { kind: "goto", url: batch1Url },
        {
          kind: "extract",
          name: "token",
          schemaHint: "string",
          locators: [{ by: "css", selector: "#token" }],
        },
        {
          kind: "act",
          action: "fill",
          locators: [{ by: "css", selector: "#mirror" }],
          value: "${token}",
        },
        {
          kind: "expect",
          matcher: "value",
          locators: [{ by: "css", selector: "#mirror" }],
          args: { value: "${expected}" },
        },
      ] satisfies UitestStep[]),
      configJson: JSON.stringify({ vars: { expected: "TK-9F42" } }),
    });
    const run1 = await replayCase(PATH_D_UID, case1.id);
    if (
      run1.status !== "passed" ||
      run1.passedSteps !== 4 ||
      run1.totalSteps !== 4 ||
      run1.error !== null
    ) {
      fail(
        "路径H vars 数据流",
        `期望 passed 4/4 无 error 实为 ${run1.status} ${run1.passedSteps}/${run1.totalSteps}（error=${run1.error ?? "-"}）`,
      );
    }
    pass(
      "路径H 场景1 vars+extract 数据流",
      "extract #token「TK-9F42」入运行时池 → fill ${token} 消费 → expect ${expected}（configJson vars）插值断言，真 replayCase 4/4 passed",
    );

    // —— 场景 2/3/4：直跑 runTestSteps（路径 A 同形状） ——
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      const driver = core.makePlaywrightDriver(page);

      // 场景 2：loop count=3——三次子步 outcome 平铺（index=父步 1）+
      // 「共 3 轮」摘要 outcome；终态文本「计数：3」即三轮真执行
      const steps2: UitestStep[] = [
        { kind: "goto", url: batch1Url },
        {
          kind: "loop",
          count: 3,
          as: "i",
          steps: [
            {
              kind: "act",
              action: "click",
              locators: [{ by: "css", selector: "#inc" }],
            },
          ],
        },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#count" }],
          args: { text: "计数：3" },
        },
      ];
      const result2 = await core.runTestSteps(driver, steps2, { assertUrl });
      if (result2.status !== "passed") {
        fail(
          "路径H loop",
          `期望 passed 实为 ${result2.status}：${JSON.stringify(result2.outcomes.map((o) => [o.index, o.kind, o.status, o.detail]))}`,
        );
      }
      const loopClicks = result2.outcomes.filter(
        (o) => o.kind === "act" && o.action === "click",
      );
      if (
        loopClicks.length !== 3 ||
        !loopClicks.every((o) => o.status === "passed" && o.index === 1)
      ) {
        fail(
          "路径H loop 平铺",
          `期望 3 子步全 passed 且 index=父步 1 实为：${JSON.stringify(loopClicks.map((o) => [o.index, o.status]))}`,
        );
      }
      const loopSummary = result2.outcomes.find((o) => o.kind === "loop");
      if (
        loopSummary?.status !== "passed" ||
        loopSummary.index !== 1 ||
        loopSummary.detail !== "共 3 轮"
      ) {
        fail(
          "路径H loop 摘要",
          `期望 index=1 passed「共 3 轮」实为 ${JSON.stringify(loopSummary ?? null)}`,
        );
      }
      pass(
        "路径H 场景2 loop count=3",
        `三轮子步 outcome 平铺（3×click index=1）+ 块摘要「${loopSummary?.detail}」；终态「计数：3」passed（outcomes 共 ${result2.outcomes.length} 项）`,
      );

      // 场景 3：branch eq——vars 驱动命中 then（then 两击 vs else 单击，
      // 「计数：2」为判别性证据：命中 else 会得 计数：1 而 failed）
      const steps3: UitestStep[] = [
        { kind: "goto", url: batch1Url },
        {
          kind: "branch",
          condition: { left: "${env}", op: "eq", right: "prod" },
          then: [
            {
              kind: "act",
              action: "click",
              locators: [{ by: "css", selector: "#inc" }],
            },
            {
              kind: "act",
              action: "click",
              locators: [{ by: "css", selector: "#inc" }],
            },
          ],
          else: [
            {
              kind: "act",
              action: "click",
              locators: [{ by: "css", selector: "#inc" }],
            },
          ],
        },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#count" }],
          args: { text: "计数：2" },
        },
      ];
      const result3 = await core.runTestSteps(driver, steps3, {
        assertUrl,
        vars: { env: "prod" },
      });
      if (result3.status !== "passed") {
        fail(
          "路径H branch",
          `期望 passed 实为 ${result3.status}：${JSON.stringify(result3.outcomes.map((o) => [o.index, o.kind, o.status, o.detail]))}`,
        );
      }
      const branchSummary = result3.outcomes.find((o) => o.kind === "branch");
      if (
        branchSummary?.status !== "passed" ||
        branchSummary.detail !== "命中 then 分支"
      ) {
        fail(
          "路径H branch 摘要",
          `期望 passed「命中 then 分支」实为 ${JSON.stringify(branchSummary ?? null)}`,
        );
      }
      const branchClicks = result3.outcomes.filter((o) => o.kind === "act");
      if (
        branchClicks.length !== 2 ||
        !branchClicks.every((o) => o.status === "passed" && o.index === 1)
      ) {
        fail(
          "路径H branch 子步",
          `期望 then 2 子步平铺 index=1 实为：${JSON.stringify(branchClicks.map((o) => [o.index, o.status]))}`,
        );
      }
      pass(
        "路径H 场景3 branch eq",
        `vars{env:prod} 驱动条件 \${env}==prod → 命中 then 分支（摘要「${branchSummary?.detail}」，2×click index=1 平铺）；终态「计数：2」passed`,
      );

      // 场景 4：matcher attr/enabled——真页面属性（href/data-kind）与
      // 禁用态（enabled not 反转断 disabled input）
      const steps4: UitestStep[] = [
        { kind: "goto", url: batch1Url },
        {
          kind: "expect",
          matcher: "attr",
          locators: [{ by: "css", selector: "#link" }],
          args: { name: "data-kind", value: "primary" },
        },
        {
          kind: "expect",
          matcher: "attr",
          locators: [{ by: "css", selector: "#link" }],
          args: { name: "href", value: "#detail" },
        },
        {
          kind: "expect",
          matcher: "enabled",
          locators: [{ by: "css", selector: "#inc" }],
          args: {},
        },
        {
          kind: "expect",
          matcher: "enabled",
          locators: [{ by: "css", selector: "#locked" }],
          args: {},
          not: true,
        },
      ];
      const result4 = await core.runTestSteps(driver, steps4, { assertUrl });
      const notPassed4 = result4.outcomes.filter((o) => o.status !== "passed");
      if (result4.status !== "passed" || notPassed4.length > 0) {
        fail(
          "路径H matcher attr/enabled",
          `非全 passed：${JSON.stringify(notPassed4.map((o) => [o.index, o.status, o.detail]))}`,
        );
      }
      pass(
        "路径H 场景4 matcher attr/enabled",
        "attr data-kind=primary + href=#detail 真属性断言、enabled #inc 正向、enabled #locked not 反转（禁用态）全 passed",
      );
    } finally {
      await context.close().catch(() => {});
    }

    // —— 场景 5：datasets 两行（每行独立 run 落库，聚合摘要取首个）——
    const case5 = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批1-datasets两行",
      stepsJson: JSON.stringify([
        { kind: "goto", url: batch1Url },
        {
          kind: "act",
          action: "fill",
          locators: [{ by: "css", selector: "#user" }],
          value: "${user}",
        },
        {
          kind: "expect",
          matcher: "value",
          locators: [{ by: "css", selector: "#user" }],
          args: { value: "${user}" },
        },
      ] satisfies UitestStep[]),
      configJson: JSON.stringify({
        datasets: [{ user: "alice" }, { user: "bob" }],
      }),
    });
    const run5 = await replayCase(PATH_D_UID, case5.id);
    if (run5.status !== "passed" || run5.error !== null) {
      fail(
        "路径H datasets 聚合",
        `期望聚合 passed 实为 ${run5.status}（error=${run5.error ?? "-"}）`,
      );
    }
    const runs5 = await prisma.testRun.findMany({
      where: { caseId: case5.id },
      orderBy: { id: "asc" },
    });
    if (runs5.length !== 2 || runs5.some((r) => r.status !== "passed")) {
      fail(
        "路径H datasets run 落库",
        `期望 2 行全 passed 实为：${JSON.stringify(runs5.map((r) => [r.id, r.status]))}`,
      );
    }
    if (run5.id !== runs5[0].id) {
      fail(
        "路径H datasets 摘要选优",
        `全过摘要应取首个 run（${runs5[0].id}）实为 ${run5.id}`,
      );
    }
    pass(
      "路径H 场景5 datasets 两行",
      `dataset alice/bob 各一 run 落库（${runs5.map((r) => `${r.id}:${r.status}`).join("、")}），聚合 status=passed 摘要取首个（id=${run5.id}）`,
    );

    // —— 场景 6：retryCount=1 瞬态失败页 —— 重试留痕断言裁定（Task 13）：
    // 断 run 行数/状态序列（failed→passed 两行 testRun）；禁断摘要 error
    // 字段前缀——failed→passed 终态无 error 字段（前缀仅 failed→error 终
    // 态存在），error===null 是该终态语义可断
    const case6 = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批1-retry瞬态",
      stepsJson: JSON.stringify([
        { kind: "goto", url: h6Url },
        {
          kind: "wait",
          for: "selector",
          locators: [{ by: "css", selector: "#ready" }],
          timeoutMs: 800,
        },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#state" }],
          args: { text: "就绪" },
        },
      ] satisfies UitestStep[]),
      configJson: JSON.stringify({ retryCount: 1 }),
    });
    const run6 = await replayCase(PATH_D_UID, case6.id);
    if (run6.status !== "passed" || run6.error !== null) {
      fail(
        "路径H retry 摘要",
        `期望重试成功 passed 无 error 实为 ${run6.status}（error=${run6.error ?? "-"}）`,
      );
    }
    const runs6 = await prisma.testRun.findMany({
      where: { caseId: case6.id },
      orderBy: { id: "asc" },
    });
    if (
      runs6.length !== 2 ||
      runs6[0].status !== "failed" ||
      runs6[1].status !== "passed"
    ) {
      fail(
        "路径H retry 留痕",
        `期望两行 testRun 状态序列 failed→passed 实为：${JSON.stringify(runs6.map((r) => [r.id, r.status]))}`,
      );
    }
    if (run6.id !== runs6[1].id) {
      fail(
        "路径H retry 摘要选优",
        `重试成功摘要应取次跑 run（${runs6[1].id}）实为 ${run6.id}`,
      );
    }
    if (h6Loads !== 2) {
      fail(
        "路径H retry 瞬态页",
        `/h6 请求期望恰 2 次（首败次成）实为 ${h6Loads}`,
      );
    }
    pass(
      "路径H 场景6 retryCount=1 瞬态失败页",
      `首跑 wait #ready 超时 failed → 重试就绪页 passed（两行 testRun ${runs6.map((r) => `${r.id}:${r.status}`).join("→")}），摘要=重试成功 run（id=${run6.id}），瞬态页恰换版一次`,
    );
  } finally {
    await batch1Server.close().catch(() => {});
  }
}

// —— 路径 I：批 2 网络面三场景（工程版批 2 Task 7，EN7-EN9 收口门） ——

/** 批 2 网络被测页：#api-state 随 /api/data 响应渲染——r.json() 不校验
 *  content-type（fetch 语义），穿透场景服务端以 text/html 头回 JSON 体
 *  仍可解析（startPageServer 零扩展定案）；800ms 后两次 fetch /api/slow
 *  并各自落地计数（wait netMock 的迟到目标——times 计次需 status 已配
 *  对条目） */
const NET_PAGE_HTML = [
  '<!doctype html><html><head><meta charset="utf-8">',
  "<title>uitest e2e 批2网络面测试页</title></head><body>",
  "<main>",
  "  <h1>批2 网络面测试页</h1>",
  '  <span id="api-state">api:pending</span>',
  '  <span id="slow-state">slow:0</span>',
  "</main>",
  "<script>",
  "  fetch('/api/data').then(function (r) { return r.json(); }).then(function (j) {",
  "    document.getElementById('api-state').textContent = 'api:' + j.v;",
  "  });",
  "  var slowHits = 0;",
  "  setTimeout(function () {",
  "    var land = function () {",
  "      slowHits += 1;",
  "      document.getElementById('slow-state').textContent = 'slow:' + slowHits;",
  "    };",
  "    fetch('/api/slow').then(function (r) { return r.json(); }).then(land);",
  "    fetch('/api/slow').then(function (r) { return r.json(); }).then(land);",
  "  }, 800);",
  "</script>",
  "</body></html>",
].join("\n");

/**
 * 路径 I 主体：批 2 网络执行面三场景真 Chromium 收口——场景 1/3 走真
 * replayCase（configJson netMocks/harReplay 落库→宿主注入→执行核 route
 * 注册→真浏览器拦截→testRun 落库全链），场景 2 直跑 runTestSteps（路径
 * A 同形状，wait netMock 的记录面轮询语义就近断言）。三场景各一条 pass；
 * 任一断言不成立即红。
 */
async function runPathI(
  browser: Browser,
  workspaceId: number,
  core: CoreModule,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const { replayCase } =
    await import("../../../electron/domains/ai/uitest/uitest-ipc.ts");
  const { default: UitestRepo } =
    await import("../../../electron/domains/ai/uitest/uitest.repo.ts");
  const { uitestHarDir } = await import("../../../electron/commons/paths.ts");

  // /api/data 响应体可变（场景 3 回放腿翻转判别：录制期 real-record →
  // 翻转 real-flipped——回放腿页面仍须渲染录制期值才证明出自 HAR 桩）
  let apiDataBody = JSON.stringify({ v: "real-record" });
  const netServer = await startPageServer((url) => {
    const p = url.split("?")[0];
    if (p === "/api/data") return apiDataBody;
    if (p === "/api/slow") return '{"ok":true}';
    return NET_PAGE_HTML;
  });
  const netUrl = `http://127.0.0.1:${netServer.port}/`;
  try {
    // —— 场景 1：netMocks respond 拦截命中（真 replayCase + configJson）——
    // mock 用例：**/api/data fulfill '{"v":"mocked"}'——拦截生效则页面
    // 渲染「api:mocked」；若 route 未注册/未命中则穿透渲染 real-record
    // （expect 即红），判别性由 expect 文本本身承载
    const mockSteps = [
      { kind: "goto", url: netUrl },
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "#api-state" }],
        args: { text: "api:mocked" },
      },
    ] satisfies UitestStep[];
    const mockCase = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批2-netMocks拦截",
      stepsJson: JSON.stringify(mockSteps),
      configJson: JSON.stringify({
        netMocks: [
          {
            urlPattern: "**/api/data",
            respond: {
              status: 200,
              body: '{"v":"mocked"}',
              headers: { "content-type": "application/json" },
            },
          },
        ],
      }),
    });
    const mockRun = await replayCase(PATH_D_UID, mockCase.id);
    if (mockRun.status !== "passed" || mockRun.error !== null) {
      fail(
        "路径I netMocks 拦截",
        `mock 用例期望 passed 实为 ${mockRun.status}（error=${mockRun.error ?? "-"}）——route 未生效时穿透渲染 real-record，expect 应 failed`,
      );
    }
    // 对照组：无 mock 用例同 server 两连跑——真实服务响应直渲染
    // （若 mock 规则泄漏进本用例会渲染 mocked 致 expect 红）
    const controlCase = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批2-netMocks对照组",
      stepsJson: JSON.stringify([
        { kind: "goto", url: netUrl },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#api-state" }],
          args: { text: "api:real-record" },
        },
      ] satisfies UitestStep[]),
    });
    const controlRun = await replayCase(PATH_D_UID, controlCase.id);
    if (controlRun.status !== "passed" || controlRun.error !== null) {
      fail(
        "路径I netMocks 对照组",
        `无 mock 用例期望 passed（真实响应穿透）实为 ${controlRun.status}（error=${controlRun.error ?? "-"}）`,
      );
    }
    pass(
      "路径I 场景1 netMocks respond 拦截命中",
      "mock 用例真 replayCase passed 2/2（页面渲染「api:mocked」——**/api/data fulfill 拦截生效）；对照组无 mock 同 server passed（「api:real-record」真实穿透）",
    );

    // —— 场景 2：wait netMock + times（直核 runTestSteps，两腿各开独立
    // context——网络记录缓冲挂 driver 装配层、每 driver 独立 buf，同页
    // 新装配得空缓冲不残留前腿条目；独立 context 是隔离页级状态的更稳
    // 选择）——
    // 正例：800ms 迟到双 fetch，times=2（status 已配对条目计次 ≥2）+
    // timeoutMs 5000 宽限通过 + DOM「slow:2」双落地锚
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      try {
        const driver = core.makePlaywrightDriver(page);
        const result = await core.runTestSteps(
          driver,
          [
            { kind: "goto", url: netUrl },
            {
              kind: "wait",
              for: "netMock",
              urlPattern: "**/api/slow",
              times: 2,
              timeoutMs: 5_000,
            },
            {
              kind: "expect",
              matcher: "text",
              locators: [{ by: "css", selector: "#slow-state" }],
              args: { text: "slow:2" },
            },
          ],
          { assertUrl },
        );
        if (result.status !== "passed") {
          fail(
            "路径I wait netMock 正例",
            `期望 passed 实为 ${result.status}：${JSON.stringify(result.outcomes.map((o) => [o.index, o.kind, o.status, o.detail]))}`,
          );
        }
      } finally {
        await context.close().catch(() => {});
      }
    }
    // 反例：timeoutMs=200 < 迟到 800ms → wait 步 failed（detail 含 pattern
    // 与需命中次数）+ run failed 收口（runTestSteps 返回面）
    let negativeDetail = "";
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      try {
        const driver = core.makePlaywrightDriver(page);
        const result = await core.runTestSteps(
          driver,
          [
            { kind: "goto", url: netUrl },
            {
              kind: "wait",
              for: "netMock",
              urlPattern: "**/api/slow",
              times: 2,
              timeoutMs: 200,
            },
          ],
          { assertUrl },
        );
        if (result.status !== "failed") {
          fail(
            "路径I wait netMock 反例",
            `期望 run failed 实为 ${result.status}：${JSON.stringify(result.outcomes.map((o) => [o.index, o.kind, o.status]))}`,
          );
        }
        const waitOutcome = result.outcomes.find((o) => o.kind === "wait");
        negativeDetail = waitOutcome?.detail ?? "";
        // detail 双形态皆合法：wait 步无 expect 同款 EXPECT_GRACE 宽限，
        // runner race 定时器与 driver pollUntil deadline 同界竞速——runner
        // 先到得「步骤超时（200ms）」、driver 先到得「等待网络响应超时
        // （200ms，pattern=…，需命中 2 次）」；共同锚=超时语义+200ms 界，
        // 另以 durationMs 有界钉未挂到缺省 30s
        if (
          waitOutcome?.status !== "failed" ||
          !negativeDetail.includes("超时") ||
          !negativeDetail.includes("200ms") ||
          (waitOutcome.durationMs ?? 0) > 1_000
        ) {
          fail(
            "路径I wait netMock 反例步",
            `wait 步期望 failed 且超时 detail 实为：${JSON.stringify(waitOutcome ?? null)}`,
          );
        }
      } finally {
        await context.close().catch(() => {});
      }
    }
    pass(
      "路径I 场景2 wait netMock+times",
      `800ms 迟到双 fetch：times=2/timeoutMs=5000 wait passed（记录面 status 配对计次）+ DOM「slow:2」；反例 timeoutMs=200 wait 步 failed（detail「${negativeDetail.slice(0, 48)}」）run failed 收口`,
    );

    // —— 场景 3：HAR 录制落盘 + 回放贯通（真 replayCase 两腿）——
    // 录制腿：configJson harReplay=true → context close 落
    // uitest/har/<caseId>/<ts>.har（entries 含文档导航+/api/data）
    const recordCase = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批2-HAR录制",
      stepsJson: JSON.stringify([
        { kind: "goto", url: netUrl },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#api-state" }],
          args: { text: "api:real-record" },
        },
      ] satisfies UitestStep[]),
      configJson: JSON.stringify({ harReplay: true }),
    });
    const recordRun = await replayCase(PATH_D_UID, recordCase.id);
    if (recordRun.status !== "passed" || recordRun.error !== null) {
      fail(
        "路径I HAR 录制腿",
        `期望 passed 实为 ${recordRun.status}（error=${recordRun.error ?? "-"}）`,
      );
    }
    const harCaseDir = path.join(uitestHarDir(), String(recordCase.id));
    const harFiles = existsSync(harCaseDir)
      ? readdirSync(harCaseDir).filter((f) => f.endsWith(".har"))
      : [];
    const [harFile] = harFiles;
    if (harFiles.length !== 1 || harFile === undefined) {
      fail(
        "路径I HAR 落盘",
        `期望恰 1 个 .har 实为 ${harFiles.length}：${harCaseDir}`,
      );
    }
    const harPath = path.join(harCaseDir, harFile);
    const har = JSON.parse(readFileSync(harPath, "utf8")) as {
      log?: {
        entries?: Array<{ request?: { url?: string } }>;
      };
    };
    const harEntries = har.log?.entries ?? [];
    if (harEntries.length < 2) {
      fail(
        "路径I HAR 条目",
        `entries 期望 ≥2（文档导航+/api/data）实为 ${harEntries.length}`,
      );
    }
    if (!harEntries.some((e) => (e.request?.url ?? "").includes("/api/data"))) {
      fail("路径I HAR 条目", "无 /api/data 条目（页面 fetch 未入录制）");
    }
    // 回放腿：翻转服务端响应（real-flipped）→ 以录制文件走
    // replayCase harReplayPath 重放——页面须仍渲染「api:real-record」
    // （出自 HAR 桩；真穿透会得 real-flipped 即红），回放链真贯通
    apiDataBody = JSON.stringify({ v: "real-flipped" });
    const harReplayRow = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批2-HAR回放",
      stepsJson: JSON.stringify([
        { kind: "goto", url: netUrl },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#api-state" }],
          args: { text: "api:real-record" },
        },
      ] satisfies UitestStep[]),
    });
    const harRun = await replayCase(PATH_D_UID, harReplayRow.id, {
      harReplayPath: harPath,
    });
    if (harRun.status !== "passed" || harRun.error !== null) {
      fail(
        "路径I HAR 回放",
        `期望 passed 实为 ${harRun.status}（error=${harRun.error ?? "-"}）——服务端已翻转 real-flipped，HAR 桩未拦截即 failed`,
      );
    }
    pass(
      "路径I 场景3 HAR 录制落盘+回放贯通",
      `cfg.harReplay=true 录制 uitest/har/${recordCase.id}/<ts>.har（${harEntries.length} entries 含 /api/data）→ 服务端翻转 real-flipped 后以该文件走 replayCase harReplayPath 重放 passed（「api:real-record」出自 HAR 桩——真穿透即红）`,
    );
  } finally {
    await netServer.close().catch(() => {});
  }
}

// —— 路径 J：批 3 save_case configJson 全链（工程版批 3 Task 6 收口门） ——

/** 批 3 路径 J 被测页：#api-state 随 /japi/data 响应渲染（save_case 验证
 *  重放 openEphemeral 独立 context 真穿透渲染 real-j）；r.json() 不校验
 *  content-type（fetch 语义），startPageServer 零扩展定案沿用（路径 I 同款） */
const J_PAGE_HTML = [
  '<!doctype html><html><head><meta charset="utf-8">',
  "<title>uitest e2e 批3 configJson 测试页</title></head><body>",
  "<main>",
  "  <h1>批3 configJson 测试页</h1>",
  '  <span id="api-state">api:pending</span>',
  "</main>",
  "<script>",
  "  fetch('/japi/data').then(function (r) { return r.json(); }).then(function (j) {",
  "    document.getElementById('api-state').textContent = 'api:' + j.v;",
  "  });",
  "</script>",
  "</body></html>",
].join("\n");

/** 内存仓行形状（TestCaseRow 的 save_case 消费面裁剪：configJson 重读 +
 *  登录态两源 null——resolveStorageState 两源皆无走匿名重放） */
interface RepoStoreRow {
  id: number;
  userId: number;
  workspaceId: number;
  name: string;
  description: string | null;
  baseUrl: string | null;
  stepsJson: string;
  configJson: string | null;
  credentialId: number | null;
  centralId: string | null;
  storageStateRelPath: string | null;
}

/** 路径 J 内存仓 repo stub 变体（批 3 裁定 10）：createCase/updateCase
 *  落内存 Map、getCase 回带保存行（含 configJson）——save_case 验证重放
 *  读的是保存后重读的行（repo.getCase → parseCaseConfig）而非 args；既有
 *  makeRepoStub 的 getCase null 语义被路径 C 依赖，不动它另造本变体。
 *  run 面照 makeRepoStub 形状记录进 calls；凭据面兜底 noop（被测页无
 *  cookie/localStorage——exportSessionStorageState 空态 null 不触铸） */
function makeRepoStoreStub(calls: RepoStubCalls): {
  repo: typeof UitestRepo;
  rows: Map<number, RepoStoreRow>;
} {
  const rows = new Map<number, RepoStoreRow>();
  let nextId = 51;
  const repo = {
    createCase: async (input: {
      userId: number;
      workspaceId: number;
      name: string;
      description?: string;
      baseUrl?: string;
      stepsJson: string;
      configJson?: string;
    }) => {
      const id = nextId++;
      rows.set(id, {
        id,
        userId: input.userId,
        workspaceId: input.workspaceId,
        name: input.name,
        description: input.description ?? null,
        baseUrl: input.baseUrl ?? null,
        stepsJson: input.stepsJson,
        configJson: input.configJson ?? null,
        credentialId: null,
        centralId: null,
        storageStateRelPath: null,
      });
      return { id };
    },
    updateCase: async (
      caseId: number,
      _userId: number,
      patch: Record<string, unknown>,
    ) => {
      const row = rows.get(caseId);
      if (row) Object.assign(row, patch);
      return { id: caseId };
    },
    getCase: async (caseId: number, _userId: number) =>
      rows.get(caseId) ?? null,
    deleteCase: async () => 0,
    listCases: async () => [],
    lastRunOfCase: async () => null,
    getRunWithSteps: async () => null,
    markOrphanRunsError: async () => 0,
    createRun: async (input: Record<string, unknown>) => {
      calls.createRun.push({ ...input });
      return { id: 1 };
    },
    recordStepResult: async (runId: number, o: Record<string, unknown>) => {
      calls.recordStepResult.push({ runId, ...o });
    },
    finishRun: async (runId: number, o: Record<string, unknown>) => {
      calls.finishRun.push({ runId, ...o });
    },
    saveStepScreenshot: async (
      runId: number,
      stepIndex: number,
      data: Buffer,
    ) => {
      calls.saveStepScreenshot.push({ runId, stepIndex, bytes: data.length });
      return `uitest/runs/${runId}/step-${stepIndex}.png`;
    },
    saveSessionScreenshot: async (sessionId: number, data: Buffer) => {
      calls.saveSessionScreenshot.push({ sessionId, bytes: data.length });
      return `uitest/session/${sessionId}/shot-e2e.png`;
    },
    createCredential: async () => ({ id: 88 }),
    updateCredentialBlob: async () => {},
    getCredential: async () => null,
    touchCredentialUsed: async () => {},
  } as unknown as typeof UitestRepo;
  return { repo, rows };
}

/**
 * 路径 J 主体：批 3 save_case configJson 全链真 Chromium 收口（EN10 产生
 * →落库→重读消费 + EN11 自愈回喂）——复用路径 C 的真 UitestHost（launch/
 * resolveBinary 已接线），repo 换内存仓变体（裁定 10）。三场景各一条 pass；
 * 任一断言不成立即红。
 *
 * 场景 1 断言双判别（批 3 fix r1 后语义）：验证重放从重读行 configJson
 * 解出 vars 插值 ${apiLabel}（getCase 回 null 即 UitestVarError 步 failed
 * 即红——重读消费真贯通）+ netMocks 经保存→重读→runTestSteps 注册全链
 * 生效（页面渲染 fixture 数据；桩未透传/未注册则真实响应 api:real-j 渲染、
 * expect 即红）。netMocks 落库锚直接断内存仓归一行。
 */
async function runPathJ(host: UitestHost, workDir: string): Promise<void> {
  const { makeUitestTools } =
    await import("../../../electron/domains/ai/uitest/uitest-tools.ts");
  const jServer = await startPageServer((url) => {
    const p = url.split("?")[0];
    if (p === "/japi/data") return JSON.stringify({ v: "real-j" });
    return J_PAGE_HTML;
  });
  const jUrl = `http://127.0.0.1:${jServer.port}/`;
  const calls: RepoStubCalls = {
    createCase: [],
    createRun: [],
    recordStepResult: [],
    finishRun: [],
    saveStepScreenshot: [],
    saveSessionScreenshot: [],
  };
  const { repo, rows } = makeRepoStoreStub(calls);
  const tools = makeUitestTools({
    host,
    repo,
    shotsRootDir: () => workDir,
    storageStatesDir: () => workDir,
    baselinesDir: () => workDir,
    harDir: () => workDir,
  });
  const ctx: ToolContext = {
    workspacePath: workDir,
    sessionId: 11,
    userId: 1,
    workspaceId: 1,
  };
  const runTool = makeToolRunner(tools as ToolDefinition<never>[], ctx);
  try {
    await runTool("uitest_open", { url: jUrl });

    // —— 场景 1：configJson 产生→落库→重读消费闭环（桩真生效）——
    // netMocks 桩草案（EN10 产生物）+ vars 同行：验证重放从重读行解出
    // vars 插值 ${apiLabel}（插值结果=「api:fixture-j」）且 netMocks 经
    // fix r1 透传注册——页面渲染 fixture 数据 expect 才 passed。两向判
    // 别：重读不发生（getCase null）→ UitestVarError 步 failed；桩未透
    // 传/未注册 → 真实响应 api:real-j 渲染 expect 同样 failed
    const saveMsg = await runTool("uitest_save_case", {
      name: "e2e 批3-configJson闭环",
      steps: [
        { kind: "goto", url: jUrl },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#api-state" }],
          args: { text: "${apiLabel}" },
        },
      ],
      configJson: JSON.stringify({
        netMocks: [
          {
            urlPattern: "**/japi/data",
            respond: {
              status: 200,
              body: JSON.stringify({ v: "fixture-j" }),
              headers: { "content-type": "application/json" },
            },
          },
        ],
        vars: { apiLabel: "api:fixture-j" },
      }),
    });
    if (
      !saveMsg.includes("用例已保存") ||
      !saveMsg.includes("2/2 步通过") ||
      !saveMsg.includes("状态 passed")
    ) {
      fail(
        "路径J configJson 闭环",
        `回喂缺保存/2/2 通过/passed 文案：${saveMsg.slice(0, 300)}`,
      );
    }
    const savedRow = [...rows.values()].find(
      (r) => r.name === "e2e 批3-configJson闭环",
    );
    if (!savedRow) fail("路径J configJson 落库", "内存仓无保存行");
    const savedCfg = JSON.parse(savedRow.configJson ?? "null") as {
      netMocks?: Array<{ urlPattern?: string; respond?: { body?: string } }>;
      vars?: Record<string, string>;
    };
    if (
      savedCfg.netMocks?.[0]?.urlPattern !== "**/japi/data" ||
      !(savedCfg.netMocks?.[0]?.respond?.body ?? "").includes("fixture-j") ||
      savedCfg.vars?.apiLabel !== "api:fixture-j"
    ) {
      fail(
        "路径J configJson 落库",
        `归一行缺 netMocks/vars：${savedRow.configJson}`,
      );
    }
    pass(
      "路径J 场景1 configJson 产生→落库→重读消费闭环",
      "save_case configJson（netMocks 桩草案+vars）→ 内存仓归一行 netMocks[0].urlPattern=**/japi/data+vars.apiLabel 落库；验证重放从重读行解出 vars 插值 ${apiLabel}=api:fixture-j 且 netMocks 经保存→重读→runTestSteps 注册全链生效——页面渲染 fixture 数据 2/2 步 passed（桩未透传则真实响应 api:real-j 渲染即红；getCase 回 null 即 UitestVarError 红——双重判别）",
    );

    // —— 场景 2：对照（不带 configJson → 真实响应穿透渲染；泄漏判别）——
    const controlMsg = await runTool("uitest_save_case", {
      name: "e2e 批3-configJson对照",
      steps: [
        { kind: "goto", url: jUrl },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#api-state" }],
          args: { text: "api:real-j" },
        },
      ],
    });
    if (
      !controlMsg.includes("2/2 步通过") ||
      !controlMsg.includes("状态 passed")
    ) {
      fail(
        "路径J 对照组",
        `无 config 用例期望真实响应 2/2 passed：${controlMsg.slice(0, 300)}`,
      );
    }
    const controlRow = [...rows.values()].find(
      (r) => r.name === "e2e 批3-configJson对照",
    );
    if (!controlRow || controlRow.configJson !== null) {
      fail(
        "路径J 对照落库",
        `configJson 期望归一 null 实为 ${JSON.stringify(controlRow?.configJson ?? "行缺失")}`,
      );
    }
    pass(
      "路径J 场景2 对照：不带 configJson 真实穿透",
      "无 config 用例验证重放 2/2 步 passed（#api-state=api:real-j 真实响应文案在场——场景 1 桩规则若泄漏进本腿即红）；行 configJson 归一 null（缺省不落键）",
    );

    // —— 场景 3：自愈回喂段（EN11 贯通——失败步 aria/网络摘要真 chrome 链）——
    const failMsg = await runTool("uitest_save_case", {
      name: "e2e 批3-自愈回喂",
      steps: [
        { kind: "goto", url: jUrl },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#api-state" }],
          args: { text: "api:never-exists" },
        },
      ],
    });
    if (!failMsg.includes("状态 failed")) {
      fail("路径J 自愈回喂", `必败步期望 run failed：${failMsg.slice(0, 300)}`);
    }
    const ariaIdx = failMsg.indexOf("失败步 aria 快照（自愈上下文）：");
    if (ariaIdx < 0) {
      fail(
        "路径J 失败步 aria 快照段",
        `回喂缺段标题：${failMsg.slice(0, 400)}`,
      );
    }
    const ariaBlock = failMsg.slice(ariaIdx);
    if (!ariaBlock.includes("api:")) {
      fail(
        "路径J 失败步 aria 内容",
        `快照缺 #api-state 文本锚（api:）：${ariaBlock.slice(0, 200)}`,
      );
    }
    if (!failMsg.includes("本次重放网络请求（")) {
      fail(
        "路径J 网络请求段",
        `回喂缺「本次重放网络请求」段标题：${failMsg.slice(0, 400)}`,
      );
    }
    if (!failMsg.includes("/japi/data")) {
      fail(
        "路径J 网络请求条目",
        `网络摘要缺 /japi/data 条目：${failMsg.slice(0, 400)}`,
      );
    }
    const failFinish = calls.finishRun.at(-1);
    if (failFinish?.status !== "failed") {
      fail(
        "路径J 失败收口",
        `finishRun 期望 failed：${JSON.stringify(failFinish)}`,
      );
    }
    pass(
      "路径J 场景3 自愈回喂段（EN11 贯通）",
      "必败 expect → 回喂含「失败步 aria 快照（自愈上下文）：」段（真 chrome ariaSnapshot，#api-state 的 api: 文本锚在场）+「本次重放网络请求」段（/japi/data 条目在场）+ finishRun(status=failed) 收口",
    );

    await runTool("uitest_close", {});
  } finally {
    await jServer.close().catch(() => {});
  }
}

// —— 路径 K：批 4 视觉增强三场景（工程版批 4 Task 6，EN12 收口门） ——

/** 路径 K 元素级被测页：静态布局——#box 固定 300×150 纯色块（元素级
 *  截图的确定性目标：尺寸即元素图基线的尺寸锚，与视口 1280×720 判别） */
const K_ELEMENT_PAGE_HTML = [
  '<!doctype html><html><head><meta charset="utf-8">',
  "<title>uitest e2e 批4元素级测试页</title><style>",
  "body{margin:0;background:#ffffff;font-family:sans-serif}",
  "#box{width:300px;height:150px;background:#1f6f8b}",
  "#footer{padding:24px;color:#333333}",
  "</style></head><body>",
  '<div id="box"></div>',
  '<p id="footer">批4 元素级静态页</p>',
  "</body></html>",
].join("\n");

/** 路径 K mask 被测页两版（server 按请求计数交替——路径 E 换版/路径 H
 *  h6 计数同款确定性形态）：#clock 480×360≈视口 18.8% 像素，两版底色
 *  蓝/红大跨度（per-pixel 差远超 pixelmatch 0.1 阈）+文案甲/乙——无 mask
 *  两跑必 diff 超阈；页面总高 410px 无滚动条，#clock 外全静态 */
function kMaskPageHtml(versionA: boolean): string {
  const bg = versionA ? "#2c5fa8" : "#c0392b";
  const label = versionA ? "动态块甲" : "动态块乙";
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    "<title>uitest e2e 批4 mask 测试页</title><style>",
    "body{margin:0;background:#ffffff;font-family:sans-serif}",
    "#clock{width:480px;height:360px;display:flex;align-items:center;",
    "justify-content:center;color:#ffffff;font-size:44px;font-weight:bold}",
    "#foot{padding:16px;color:#333333}",
    "</style></head><body>",
    `<div id="clock" style="background:${bg}">${label}</div>`,
    '<p id="foot">批4 mask 静态脚注</p>',
    "</body></html>",
  ].join("\n");
}

/** 路径 K 多 viewport 被测页：静态（375×667 视口渲染稳定，内容不满屏
 *  无滚动条） */
const K_VP_PAGE_HTML = [
  '<!doctype html><html><head><meta charset="utf-8">',
  "<title>uitest e2e 批4多viewport测试页</title><style>",
  "body{margin:0;background:#ffffff;font-family:sans-serif}",
  "#banner{height:120px;background:#2c5fa8;display:flex;",
  "align-items:center;padding-left:20px}",
  "#banner h1{color:#ffffff;font-size:22px;margin:0}",
  "#body{padding:20px;color:#333333}",
  "</style></head><body>",
  '<div id="banner"><h1>批4 多viewport页</h1></div>',
  '<div id="body">静态内容</div>',
  "</body></html>",
].join("\n");

/**
 * 路径 K 主体：批 4 视觉增强三场景真 Chromium 收口（元素级/mask/多
 * viewport）——场景 1 与场景 3 的 save_case 腿走内存仓工具直调（路径 J
 * 同形：真 UitestHost + makeRepoStoreStub，baselinesDir 指向专用临时目
 * 录可控盘面），场景 2/3 的 replayCase 腿走真 DB（路径 E 同形：
 * UitestRepo 落库 → replayCase → testStepResult 断言）。三场景各一条
 * pass；任一断言不成立即红。
 */
async function runPathK(
  host: UitestHost,
  workspaceId: number,
  workDir: string,
  core: CoreModule,
): Promise<void> {
  const { replayCase } =
    await import("../../../electron/domains/ai/uitest/uitest-ipc.ts");
  const { default: prisma } =
    await import("../../../electron/commons/prisma-client.ts");
  const { default: UitestRepo } =
    await import("../../../electron/domains/ai/uitest/uitest.repo.ts");
  const { makeUitestTools } =
    await import("../../../electron/domains/ai/uitest/uitest-tools.ts");
  const { uitestBaselinesDir } =
    await import("../../../electron/commons/paths.ts");

  // mask 被测页按请求计数交替两版（run1 甲→run2 乙→run3 甲→run4 乙）
  let maskLoads = 0;
  const kServer = await startPageServer((url) => {
    const p = url.split("?")[0];
    if (p === "/mask") {
      maskLoads += 1;
      return kMaskPageHtml(maskLoads % 2 === 1);
    }
    if (p === "/vp") return K_VP_PAGE_HTML;
    return K_ELEMENT_PAGE_HTML;
  });
  const elUrl = `http://127.0.0.1:${kServer.port}/`;
  const maskUrl = `http://127.0.0.1:${kServer.port}/mask`;
  const vpUrl = `http://127.0.0.1:${kServer.port}/vp`;
  try {
    // 内存仓工具直调装配（路径 J 同形；baselinesDir 专用子目录可控盘面）
    const kBaselines = path.join(workDir, "k-baselines");
    const calls: RepoStubCalls = {
      createCase: [],
      createRun: [],
      recordStepResult: [],
      finishRun: [],
      saveStepScreenshot: [],
      saveSessionScreenshot: [],
    };
    const { repo, rows } = makeRepoStoreStub(calls);
    const tools = makeUitestTools({
      host,
      repo,
      shotsRootDir: () => workDir,
      storageStatesDir: () => workDir,
      baselinesDir: () => kBaselines,
      harDir: () => workDir,
    });
    const kCtx: ToolContext = {
      workspacePath: workDir,
      sessionId: 31,
      userId: 1,
      workspaceId: 1,
    };
    const runTool = makeToolRunner(tools as ToolDefinition<never>[], kCtx);

    // —— 场景 1：元素级基线（save_case + 验证重放捕获元素图）——
    // 首跑（create 模式验证重放）：expect screenshot + locators →
    // driver.locatorScreenshot 元素图 → 捕获基线（stash → flush 落盘）
    const elementSteps: UitestStep[] = [
      { kind: "goto", url: elUrl },
      {
        kind: "expect",
        matcher: "screenshot",
        locators: [{ by: "css", selector: "#box" }],
        args: {},
      },
    ];
    const elMsg = await runTool("uitest_save_case", {
      name: "e2e 批4-元素级基线",
      steps: elementSteps,
    });
    if (!elMsg.includes("2/2 步通过") || !elMsg.includes("状态 passed")) {
      fail(
        "路径K 元素级首跑",
        `捕获跑回喂缺 2/2 通过/passed：${elMsg.slice(0, 300)}`,
      );
    }
    const elRow = [...rows.values()].find(
      (r) => r.name === "e2e 批4-元素级基线",
    );
    if (!elRow) fail("路径K 元素级行", "内存仓无保存行");
    const elBaseline = path.join(
      kBaselines,
      String(elRow.id),
      "step-1@1280x720.png",
    );
    if (!existsSync(elBaseline) || !isPng(readFileSync(elBaseline))) {
      fail(
        "路径K 元素级基线落盘",
        `${elBaseline} 不存在或非 PNG（元素级捕获亦落 viewport 归属新名）`,
      );
    }
    // 元素图判别：基线 PNG 尺寸=元素框 300×150（视口图则 1280×720 即红）
    const elSize = core.readPngSize(readFileSync(elBaseline));
    if (elSize.width !== 300 || elSize.height !== 150) {
      fail(
        "路径K 元素级基线尺寸",
        `期望元素框 300×150 实为 ${elSize.width}×${elSize.height}（疑为视口图——locatorScreenshot 未生效）`,
      );
    }
    // 首跑捕获语义：视觉步 recordStepResult detail「已捕获基线」
    const elCapture = calls.recordStepResult.find((r) => r.stepIndex === 1);
    if (
      elCapture?.status !== "passed" ||
      !String(elCapture.detail ?? "").includes("已捕获基线")
    ) {
      fail(
        "路径K 元素级捕获 detail",
        `视觉步期望 passed「已捕获基线」实为：${JSON.stringify(elCapture ?? null)}`,
      );
    }
    // 二跑（update 模式同 steps）：loadBaseline 读盘命中 → 元素图 vs
    // 元素图比对 passed（不重捕获）
    const elMsg2 = await runTool("uitest_save_case", {
      name: "e2e 批4-元素级基线",
      caseId: elRow.id,
      steps: elementSteps,
    });
    if (!elMsg2.includes("2/2 步通过") || !elMsg2.includes("状态 passed")) {
      fail(
        "路径K 元素级二跑",
        `比对跑回喂缺 2/2 通过/passed：${elMsg2.slice(0, 300)}`,
      );
    }
    const elCompare = calls.recordStepResult
      .filter((r) => r.stepIndex === 1)
      .at(-1);
    if (
      elCompare?.status !== "passed" ||
      String(elCompare.detail ?? "").includes("已捕获基线") ||
      String(elCompare.detail ?? "").includes("视觉基线不一致")
    ) {
      fail(
        "路径K 元素级二跑步",
        `期望比对 passed（无捕获/diff 文案）实为：${JSON.stringify(elCompare ?? null)}`,
      );
    }
    pass(
      "路径K 场景1 元素级基线",
      `save_case 验证重放捕获元素图：基线 ${elBaseline.replace(workDir, "…")} 落 viewport 新名且 PNG ${elSize.width}×${elSize.height}=元素框（非视口图），detail「已捕获基线」；update 模式二跑元素图 vs 元素图比对 passed`,
    );

    // —— 场景 2：mask 涂色（真 DB 四连跑：对照组 diff → 重录涂色 → 归零）——
    // 对照组：无 mask 两 run——server 交替甲/乙两版（run1 甲捕获 → run2 乙
    // #clock 蓝底→红底 ~18.8% 像素 diff 超阈 failed——页面动态性确定性锚）
    const maskCase = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批4-mask涂色",
      stepsJson: JSON.stringify([
        { kind: "goto", url: maskUrl },
        { kind: "expect", matcher: "screenshot", args: {} },
      ] satisfies UitestStep[]),
    });
    const maskRun1 = await replayCase(PATH_D_UID, maskCase.id);
    if (maskRun1.status !== "passed") {
      fail(
        "路径K mask 对照首跑",
        `期望捕获 passed 实为 ${maskRun1.status}（error=${maskRun1.error ?? "-"}）`,
      );
    }
    const maskStep1 = await prisma.testStepResult.findFirst({
      where: { runId: maskRun1.id, stepIndex: 1 },
    });
    if (
      maskStep1?.status !== "passed" ||
      !maskStep1.detail?.includes("已捕获基线")
    ) {
      fail(
        "路径K mask 对照首跑",
        `视觉步期望捕获语义实为：${JSON.stringify(maskStep1 ?? null)}`,
      );
    }
    const maskRun2 = await replayCase(PATH_D_UID, maskCase.id);
    if (maskRun2.status !== "failed") {
      fail(
        "路径K mask 对照二跑",
        `无 mask 动态页二跑期望 failed（diff 超阈）实为 ${maskRun2.status}（error=${maskRun2.error ?? "-"}）——页面动态性未成立`,
      );
    }
    const maskStep2 = await prisma.testStepResult.findFirst({
      where: { runId: maskRun2.id, stepIndex: 1 },
    });
    if (
      maskStep2?.status !== "failed" ||
      !maskStep2.detail?.includes("视觉基线不一致") ||
      maskStep2.diffImageRelPath !==
        `uitest/runs/${maskRun2.id}/step-1-diff.png`
    ) {
      fail(
        "路径K mask 对照二跑步",
        `期望 failed「视觉基线不一致」+ diff 图入库实为：${JSON.stringify(maskStep2 ?? null)}`,
      );
    }
    // 重录：加 maskLocators（双层链数组形态）——updateCase stepsJson 变更
    // → repo 清基线 → 重放重捕获（基线即涂色图）
    const maskedStepsJson = JSON.stringify([
      { kind: "goto", url: maskUrl },
      {
        kind: "expect",
        matcher: "screenshot",
        maskLocators: [[{ by: "css", selector: "#clock" }]],
        args: {},
      },
    ] satisfies UitestStep[]);
    await UitestRepo.updateCase(maskCase.id, PATH_D_UID, {
      stepsJson: maskedStepsJson,
    });
    const maskBaselineDir = path.join(
      uitestBaselinesDir(),
      String(maskCase.id),
    );
    if (
      existsSync(maskBaselineDir) &&
      readdirSync(maskBaselineDir).length > 0
    ) {
      fail(
        "路径K mask 重录清基线",
        `stepsJson 变更后基线目录应已清空：${maskBaselineDir}`,
      );
    }
    const maskRun3 = await replayCase(PATH_D_UID, maskCase.id);
    if (maskRun3.status !== "passed") {
      fail(
        "路径K mask 重录首跑",
        `期望重捕获 passed 实为 ${maskRun3.status}（error=${maskRun3.error ?? "-"}）`,
      );
    }
    const maskStep3 = await prisma.testStepResult.findFirst({
      where: { runId: maskRun3.id, stepIndex: 1 },
    });
    if (
      maskStep3?.status !== "passed" ||
      !maskStep3.detail?.includes("已捕获基线")
    ) {
      fail(
        "路径K mask 重录首跑",
        `重录期望捕获语义实为：${JSON.stringify(maskStep3 ?? null)}`,
      );
    }
    const maskBaseline = path.join(maskBaselineDir, "step-1@1280x720.png");
    if (!existsSync(maskBaseline) || !isPng(readFileSync(maskBaseline))) {
      fail("路径K mask 基线落盘", `${maskBaseline} 不存在或非 PNG`);
    }
    // 「基线即涂色图」实证：#clock 矩形（0,0,480,360）中心像素纯黑
    // ——涂色失效时为蓝/红底或白字，必非 (0,0,0)
    const { PNG } = await import("pngjs");
    const maskedPng = PNG.sync.read(readFileSync(maskBaseline));
    const centerIdx = (maskedPng.width * 180 + 240) << 2;
    if (
      maskedPng.data[centerIdx] !== 0 ||
      maskedPng.data[centerIdx + 1] !== 0 ||
      maskedPng.data[centerIdx + 2] !== 0
    ) {
      fail(
        "路径K mask 基线涂色",
        `#clock 中心像素 rgb=(${maskedPng.data[centerIdx]},${maskedPng.data[centerIdx + 1]},${maskedPng.data[centerIdx + 2]}) 非纯黑——基线非涂色图`,
      );
    }
    // 二跑：server 交替回乙版（红底），#clock 区域两侧均涂黑 → diff 归零
    // passed（判别性由对照组锚：无 mask 时同换版必 failed）
    const maskRun4 = await replayCase(PATH_D_UID, maskCase.id);
    if (maskRun4.status !== "passed") {
      fail(
        "路径K mask 二跑",
        `加 mask 后二跑期望 passed（动态区域涂黑 diff 归零）实为 ${maskRun4.status}（error=${maskRun4.error ?? "-"}）`,
      );
    }
    const maskStep4 = await prisma.testStepResult.findFirst({
      where: { runId: maskRun4.id, stepIndex: 1 },
    });
    if (
      maskStep4?.status !== "passed" ||
      (maskStep4.detail ?? "").includes("已捕获基线") ||
      (maskStep4.detail ?? "").includes("视觉基线不一致")
    ) {
      fail(
        "路径K mask 二跑步",
        `期望比对 passed（无捕获/diff 文案）实为：${JSON.stringify(maskStep4 ?? null)}`,
      );
    }
    if (maskLoads !== 4) {
      fail(
        "路径K mask 换版计数",
        `/mask 请求期望恰 4 次（四连跑各一）实为 ${maskLoads}`,
      );
    }
    pass(
      "路径K 场景2 mask 涂色",
      `对照组无 mask：首跑（甲版）捕获→二跑（乙版）failed「${(maskStep2.detail ?? "").slice(0, 30)}」+diff 图入库（页面动态性确定性锚）；加 maskLocators [[#clock]] 重录（repo 清基线）→ 重捕获基线 #clock 中心像素纯黑（基线即涂色图）→ 二跑（乙版）passed（动态区域涂黑归零），/mask 恰 4 载`,
    );

    // —— 场景 3：多 viewport 基线名 + 旧名回退 ——
    // 腿 A（save_case 裁定 8）：验证重放消费重读行 viewport——捕获名与
    // 实拍尺寸双锚（任一 wiring 断即红：不透传 viewport 则名落
    // @1280x720、图 1280×720）
    const vpSaveMsg = await runTool("uitest_save_case", {
      name: "e2e 批4-saveCase视口",
      steps: [
        { kind: "goto", url: vpUrl },
        { kind: "expect", matcher: "screenshot", args: {} },
      ] satisfies UitestStep[],
      configJson: JSON.stringify({ viewport: { width: 375, height: 667 } }),
    });
    if (
      !vpSaveMsg.includes("2/2 步通过") ||
      !vpSaveMsg.includes("状态 passed")
    ) {
      fail(
        "路径K saveCase 视口跑",
        `回喂缺 2/2 通过/passed：${vpSaveMsg.slice(0, 300)}`,
      );
    }
    const vpRow = [...rows.values()].find(
      (r) => r.name === "e2e 批4-saveCase视口",
    );
    if (!vpRow) fail("路径K saveCase 视口行", "内存仓无保存行");
    const vpSaveBaseline = path.join(
      kBaselines,
      String(vpRow.id),
      "step-1@375x667.png",
    );
    if (!existsSync(vpSaveBaseline) || !isPng(readFileSync(vpSaveBaseline))) {
      fail(
        "路径K saveCase 视口捕获名",
        `期望 step-1@375x667.png 落盘：${vpSaveBaseline}`,
      );
    }
    const vpSaveSize = core.readPngSize(readFileSync(vpSaveBaseline));
    if (vpSaveSize.width !== 375 || vpSaveSize.height !== 667) {
      fail(
        "路径K saveCase 视口实拍",
        `基线 PNG ${vpSaveSize.width}×${vpSaveSize.height} ≠ 配置视口 375×667（openEphemeral 未消费重读行 viewport）`,
      );
    }
    // 腿 B（replayCase 裁定 6 + 读侧回退）：捕获落新名 → 删新名留旧名
    // 副本 → 重放命中旧名走比对（passed + 无重捕获 + 新名不回写三向钉）
    const vpCase = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批4-多viewport回退",
      stepsJson: JSON.stringify([
        { kind: "goto", url: vpUrl },
        { kind: "expect", matcher: "screenshot", args: {} },
      ] satisfies UitestStep[]),
      configJson: JSON.stringify({ viewport: { width: 375, height: 667 } }),
    });
    const vpRun1 = await replayCase(PATH_D_UID, vpCase.id);
    if (vpRun1.status !== "passed") {
      fail(
        "路径K 多viewport捕获",
        `期望 passed 实为 ${vpRun1.status}（error=${vpRun1.error ?? "-"}）`,
      );
    }
    const vpBaselineDir = path.join(uitestBaselinesDir(), String(vpCase.id));
    const vpNewName = path.join(vpBaselineDir, "step-1@375x667.png");
    if (!existsSync(vpNewName) || !isPng(readFileSync(vpNewName))) {
      fail(
        "路径K 多viewport捕获名",
        `期望 step-1@375x667.png 落盘：${vpNewName}`,
      );
    }
    const vpSize = core.readPngSize(readFileSync(vpNewName));
    if (vpSize.width !== 375 || vpSize.height !== 667) {
      fail(
        "路径K 多viewport实拍",
        `基线 PNG ${vpSize.width}×${vpSize.height} ≠ 配置视口 375×667`,
      );
    }
    // 回退腿：删新名、旧名副本（同字节）替换 → loadBaseline 新名 miss →
    // 旧名命中走比对；miss 双名则重捕获（detail「已捕获基线」+ 新名回写）
    // ——两向均可判别，此处按实际语义精确断言命中旧名
    const vpBytes = readFileSync(vpNewName);
    rmSync(vpNewName);
    writeFileSync(path.join(vpBaselineDir, "step-1.png"), vpBytes);
    const vpRun2 = await replayCase(PATH_D_UID, vpCase.id);
    if (vpRun2.status !== "passed") {
      fail(
        "路径K 旧名回退重放",
        `期望比对 passed 实为 ${vpRun2.status}（error=${vpRun2.error ?? "-"}）`,
      );
    }
    const vpStep2 = await prisma.testStepResult.findFirst({
      where: { runId: vpRun2.id, stepIndex: 1 },
    });
    if (
      vpStep2?.status !== "passed" ||
      (vpStep2.detail ?? "").includes("已捕获基线")
    ) {
      fail(
        "路径K 旧名回退命中",
        `期望旧名命中走比对（无捕获语义）实为：${JSON.stringify(vpStep2 ?? null)}`,
      );
    }
    if (existsSync(vpNewName)) {
      fail(
        "路径K 旧名回退回写",
        `${vpNewName} 被回写——回退命中不应触发 saveBaseline（miss 重捕获才会）`,
      );
    }
    pass(
      "路径K 场景3 多viewport基线名与旧名回退",
      "save_case 腿（裁定 8）：验证重放消费重读行 viewport，捕获落 step-1@375x667.png 且实拍 375×667；replayCase 腿（裁定 6）：捕获落新名 step-1@375x667.png（实拍同尺寸）→ 删新名留旧名副本 → 重放 loadBaseline 命中旧名走比对 passed（detail 无「已捕获基线」+ 新名不回写——非 miss 重捕获）",
    );
  } finally {
    await kServer.close().catch(() => {});
  }
}

// —— 路径 L：批 5 trace 轻量版（工程版批 5 Task 5，EN13 收口门） ——

/** 批 5 路径 L 被测页：800ms 后 fetch /api/lx（网络归属锚——请求 ts 落
 *  expect 步轮询区间内、goto 步早已收口）；#count/#inc 供失败步 aria 与
 *  skipped 锚（fetch 对 content-type 不校验，startPageServer 零扩展定案
 *  沿用——路径 I/J 同款） */
const L_PAGE_HTML = [
  '<!doctype html><html><head><meta charset="utf-8">',
  "<title>uitest e2e 批5 trace 测试页</title></head><body>",
  "<main>",
  "  <h1>批5 trace 测试页</h1>",
  '  <span id="net-state">lx:pending</span>',
  '  <span id="count">计数：0</span>',
  '  <button id="inc">点我加一</button>',
  "</main>",
  "<script>",
  "  setTimeout(function () {",
  "    fetch('/api/lx').then(function (r) { return r.json(); }).then(function (j) {",
  "      document.getElementById('net-state').textContent = 'lx:' + j.v;",
  "    });",
  "  }, 800);",
  "</script>",
  "</body></html>",
].join("\n");

/** 路径 L 场景 4 他人归属腿专用 userId（显式 id 插入——路径 D PATH_D_UID
 *  先例；verifyUserId 回查 user 表须行在场） */
const PATH_L_OTHER_UID = 8;

/**
 * 路径 L 主体：真 replayCase 双跑（绿 run + 失败 run）落 trace.json——
 * 结构/startedAt 单调、网络区间归属、失败步真浏览器 aria + skipped 形
 * 状、traceRead 通道三态四断言组收口（断言钉死精确值，禁泛断）。
 */
async function runPathL(workspaceId: number): Promise<void> {
  const { replayCase, registerUitestIpc } =
    await import("../../../electron/domains/ai/uitest/uitest-ipc.ts");
  const { default: prisma } =
    await import("../../../electron/commons/prisma-client.ts");
  const { default: UitestRepo } =
    await import("../../../electron/domains/ai/uitest/uitest.repo.ts");
  const { generateUserToken } =
    await import("../../../electron/commons/ipc-user.ts");
  const { uitestRunsDir } = await import("../../../electron/commons/paths.ts");

  const traceServer = await startPageServer((url) => {
    if (url.split("?")[0] === "/api/lx") return '{"v":"ok"}';
    return L_PAGE_HTML;
  });
  const traceUrl = `http://127.0.0.1:${traceServer.port}/`;
  try {
    // —— 场景 1+2：绿 run 两步（goto+expect）→ trace.json 结构 + 归属 ——
    // 800ms 迟到 fetch 强制 expect 步轮询跨过请求时刻：文档请求 ts 必落
    // goto 步区间（goto ~100ms 内收口）、/api/lx 请求 ts 必落 expect 步
    // 区间（expect 轮询至 ~800ms 文本翻转才收口）——归属可钉死精确断言
    const greenCase = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批5-trace两步",
      stepsJson: JSON.stringify([
        { kind: "goto", url: traceUrl },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#net-state" }],
          args: { text: "lx:ok" },
        },
      ] satisfies UitestStep[]),
    });
    const greenRun = await replayCase(PATH_D_UID, greenCase.id);
    if (greenRun.status !== "passed" || greenRun.passedSteps !== 2) {
      fail(
        "路径L 绿run",
        `期望 passed 2/2 实为 ${greenRun.status} ${greenRun.passedSteps}/${greenRun.totalSteps}（error=${greenRun.error ?? "-"}）`,
      );
    }
    const tracePath = path.join(
      uitestRunsDir(),
      String(greenRun.id),
      "trace.json",
    );
    if (!existsSync(tracePath)) {
      fail(
        "路径L trace落盘",
        `${tracePath} 不存在（replayCase run 终态未写 trace）`,
      );
    }
    const trace = JSON.parse(readFileSync(tracePath, "utf8")) as UitestTrace;

    // 场景 1：结构 + startedAt（探索核对后钉死：两步、可选键缺席不落键）
    const [gotoStep, expectStep] = trace.steps;
    if (
      trace.version !== 1 ||
      trace.runId !== greenRun.id ||
      trace.caseId !== greenCase.id ||
      typeof trace.finishedAt !== "number"
    ) {
      fail(
        "路径L trace顶层结构",
        `version=${trace.version} runId=${trace.runId}（期望 ${greenRun.id}）caseId=${trace.caseId}（期望 ${greenCase.id}）finishedAt=${typeof trace.finishedAt}`,
      );
    }
    if (
      trace.steps.length !== 2 ||
      gotoStep === undefined ||
      expectStep === undefined
    ) {
      fail(
        "路径L trace步数",
        `期望 2 步实为 ${trace.steps.length}：${JSON.stringify(trace.steps.map((s) => [s.index, s.kind, s.status]))}`,
      );
    }
    if (
      gotoStep.index !== 0 ||
      gotoStep.kind !== "goto" ||
      gotoStep.status !== "passed" ||
      typeof gotoStep.startedAt !== "number" ||
      Object.hasOwn(gotoStep, "action") ||
      Object.hasOwn(gotoStep, "ariaSnapshot")
    ) {
      fail(
        "路径L goto步形状",
        `期望 index=0/kind=goto/passed/startedAt 数字/无 action 无 ariaSnapshot 实为：${JSON.stringify(gotoStep)}`,
      );
    }
    if (
      expectStep.index !== 1 ||
      expectStep.kind !== "expect" ||
      expectStep.status !== "passed" ||
      typeof expectStep.startedAt !== "number" ||
      Object.hasOwn(expectStep, "ariaSnapshot")
    ) {
      fail(
        "路径L expect步形状",
        `期望 index=1/kind=expect/passed/startedAt 数字/无 ariaSnapshot 实为：${JSON.stringify(expectStep)}`,
      );
    }
    // 串行单调（强于单调不降：步 2 记点不早于步 1 区间右端——runStep 串行
    // 记点保证区间不重叠）
    if (!(expectStep.startedAt >= gotoStep.startedAt + gotoStep.durationMs)) {
      fail(
        "路径L startedAt单调",
        `步2记点 ${expectStep.startedAt} < 步1区间右端 ${gotoStep.startedAt + gotoStep.durationMs}`,
      );
    }
    pass(
      "路径L 场景1 trace结构与startedAt",
      `绿 run ${greenRun.id}（case ${greenCase.id}）盘上 trace.json：version=1、runId/caseId 回填、steps 恰 2 行（goto/expect 均 passed、startedAt 在场、passed 步无 ariaSnapshot 键）、步2记点 ${expectStep.startedAt} ≥ 步1区间右端 ${gotoStep.startedAt + gotoStep.durationMs}（串行单调）`,
    );

    // 场景 2：网络归属（文档请求归 goto 步、迟到 fetch 归 expect 步）
    const docEntries = gotoStep.network.filter((e) => e.url === traceUrl);
    const lxEntries = expectStep.network.filter((e) =>
      e.url.includes("/api/lx"),
    );
    if (docEntries.length !== 1 || lxEntries.length !== 1) {
      fail(
        "路径L 网络归属",
        `文档请求 ${docEntries.length} 条（期望恰 1）、/api/lx ${lxEntries.length} 条（期望恰 1）——goto 步 network=${JSON.stringify(gotoStep.network)} expect 步 network=${JSON.stringify(expectStep.network)}`,
      );
    }
    if (
      gotoStep.network.some((e) => e.url.includes("/api/lx")) ||
      expectStep.network.some((e) => e.url === traceUrl)
    ) {
      fail("路径L 网络窜位", "文档/fetch 条目跨步窜位（检查归属区间）");
    }
    // 每步全条目区间自洽（含 favicon 等杂项也须落在所属步 [start, end) 内
    // ——含首不含尾，归属无跨步泄漏）
    for (const [step, label] of [
      [gotoStep, "goto"],
      [expectStep, "expect"],
    ] as const) {
      for (const e of step.network) {
        // startedAt 可选（skipped/中断步不落键）：上层守卫已断在场，此处
        // typeof 判空只为类型收窄（fail 返回 never，其后自然窄化）——
        // undefined 路径原比较式亦走 fail，行为等价
        const stepStart = step.startedAt;
        if (typeof stepStart !== "number") {
          fail(
            "路径L 区间自洽",
            `${label} 步 startedAt 缺失：${JSON.stringify(step)}`,
          );
        }
        if (!(e.ts >= stepStart && e.ts < stepStart + step.durationMs)) {
          fail(
            "路径L 区间自洽",
            `${label} 步条目 ts=${e.ts} 出区间 [${stepStart}, ${stepStart + step.durationMs})：${JSON.stringify(e)}`,
          );
        }
      }
    }
    if (
      lxEntries[0].method !== "GET" ||
      lxEntries[0].status !== 200 ||
      docEntries[0].status !== 200
    ) {
      fail(
        "路径L 网络配对",
        `lx 条目 method=${lxEntries[0].method} status=${lxEntries[0].status}；文档条目 status=${docEntries[0].status}（requestfinished 配对应补 200）`,
      );
    }
    const topDoc = trace.network.filter((e) => e.url === traceUrl);
    const topLx = trace.network.filter((e) => e.url.includes("/api/lx"));
    for (let i = 1; i < trace.network.length; i++) {
      if (trace.network[i].ts < trace.network[i - 1].ts) {
        fail("路径L 顶层排序", `network[${i}].ts 降序于前条（稳定排序锚失效）`);
      }
    }
    if (
      topDoc.length !== 1 ||
      topLx.length !== 1 ||
      trace.networkBuffered !== trace.network.length ||
      trace.networkBuffered < 2
    ) {
      fail(
        "路径L 顶层快照",
        `doc=${topDoc.length} lx=${topLx.length} networkBuffered=${trace.networkBuffered} 快照条数=${trace.network.length}`,
      );
    }
    pass(
      "路径L 场景2 网络归属",
      `文档请求恰归 goto 步区间、/api/lx 恰归 expect 步区间（互不窜位 + 两步全条目 ts 落各自 [start,end)）；lx 条目 GET 200、文档 200（requestfinished 配对补写）；顶层 network 全量快照 ${trace.network.length} 条 ts 升序、networkBuffered=${trace.networkBuffered}=快照条数`,
    );

    // —— 场景 3：失败 run 三步 → 失败步 aria + skipped 形状 ——
    const failCase = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批5-trace失败步",
      stepsJson: JSON.stringify([
        { kind: "goto", url: traceUrl },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#count" }],
          args: { text: "绝不存在的文案" },
          timeoutMs: 800,
        },
        {
          kind: "act",
          action: "click",
          locators: [{ by: "css", selector: "#inc" }],
        },
      ] satisfies UitestStep[]),
    });
    const failRun = await replayCase(PATH_D_UID, failCase.id);
    if (failRun.status !== "failed" || failRun.passedSteps !== 1) {
      fail(
        "路径L 失败run",
        `期望 failed（1 步过）实为 ${failRun.status} ${failRun.passedSteps}/${failRun.totalSteps}（error=${failRun.error ?? "-"}）`,
      );
    }
    const failTracePath = path.join(
      uitestRunsDir(),
      String(failRun.id),
      "trace.json",
    );
    if (!existsSync(failTracePath)) {
      fail(
        "路径L 失败run trace落盘",
        `${failTracePath} 不存在（失败 run 终态照写 trace）`,
      );
    }
    const failTrace = JSON.parse(
      readFileSync(failTracePath, "utf8"),
    ) as UitestTrace;
    const [fGoto, fExpect, fAct] = failTrace.steps;
    if (
      failTrace.steps.length !== 3 ||
      fGoto === undefined ||
      fExpect === undefined ||
      fAct === undefined
    ) {
      fail(
        "路径L 失败run步数",
        `期望 3 步（含 skipped）实为 ${failTrace.steps.length}：${JSON.stringify(failTrace.steps.map((s) => [s.index, s.kind, s.status]))}`,
      );
    }
    if (fGoto.status !== "passed" || typeof fGoto.startedAt !== "number") {
      fail(
        "路径L 失败run首步",
        `期望 goto passed 带 startedAt 实为：${JSON.stringify(fGoto)}`,
      );
    }
    if (
      fExpect.status !== "failed" ||
      typeof fExpect.startedAt !== "number" ||
      typeof fExpect.ariaSnapshot !== "string" ||
      fExpect.ariaSnapshot.length > 8192 ||
      !fExpect.ariaSnapshot.includes("批5 trace 测试页") ||
      !(fExpect.detail ?? "").includes("绝不存在的文案")
    ) {
      fail(
        "路径L 失败步aria",
        `期望 failed/startedAt/ariaSnapshot（string ≤8192 含页面 h1 文案）/detail 带期望文本实为：status=${fExpect.status} startedAt=${typeof fExpect.startedAt} aria=${typeof fExpect.ariaSnapshot}(${fExpect.ariaSnapshot?.length ?? "-"}B) detail=「${fExpect.detail ?? "-"}」ariaHead=「${fExpect.ariaSnapshot?.slice(0, 120) ?? "-"}」`,
      );
    }
    if (
      fAct.status !== "skipped" ||
      fAct.action !== "click" ||
      fAct.durationMs !== 0 ||
      Object.hasOwn(fAct, "startedAt")
    ) {
      fail(
        "路径L skipped步形状",
        `期望 skipped/action=click/durationMs=0/无 startedAt 键实为：${JSON.stringify(fAct)}`,
      );
    }
    deepStrictEqual(fAct.network, [], "skipped 步归属 network 应为空数组");
    pass(
      "路径L 场景3 失败步aria与skipped",
      `失败 run ${failRun.id} 三步：goto passed 带 startedAt；expect failed 带 startedAt + ariaSnapshot 在场（真浏览器 ariaSnapshot 面，${fExpect.ariaSnapshot.length}B ≤8192 含「批5 trace 测试页」）+ detail 带期望文本「绝不存在的文案」；后续 act 步 skipped（durationMs=0 无 startedAt 键、归属 network=[]）`,
    );

    // —— 场景 4：traceRead 通道三态（真 IPC handler + 真 token 校验链）——
    registerUitestIpc(); // 路径 E 已注册——stub handle 幂等覆盖，重取批 5 新通道
    // stub 取用走裸说明符（与桌面源码同一 resolve 链，loader realm 同源）
    // ——路径 E setBaseline 同款注释
    const electronStub = (await import("electron")) as unknown as {
      ipcMain: { __handlers: Map<string, (...args: unknown[]) => unknown> };
    };
    const traceRead = electronStub.ipcMain.__handlers.get("uitest:traceRead");
    if (!traceRead) {
      fail("路径L traceRead注册", "registerUitestIpc 后通道未注册进 stub");
    }
    const ownerToken = generateUserToken({
      id: PATH_D_UID,
      username: "uitest-e2e",
    });
    // 态 1 命中：通道返回=盘上对象（deep equal 非重算/非裁剪）
    const hit = (await traceRead(null, greenRun.id, ownerToken)) as {
      trace: UitestTrace | null;
    };
    if (hit.trace === null) {
      fail("路径L traceRead命中", "归属 run 且档在场却返回 { trace: null }");
    }
    deepStrictEqual(hit.trace, trace, "通道返回应与盘上档 deep equal");
    // 态 2 他人归属拒绝：盘上档在场仍 { trace: null }（拒绝来自归属校验
    // 非文件缺失——existsSync 前置钉死）
    await prisma.user.create({
      data: {
        id: PATH_L_OTHER_UID,
        username: "uitest-e2e-other",
        password: "-",
      },
    });
    const otherToken = generateUserToken({
      id: PATH_L_OTHER_UID,
      username: "uitest-e2e-other",
    });
    if (!existsSync(tracePath)) {
      fail("路径L traceRead拒绝前置", "断言前 trace.json 应在场");
    }
    const denied = await traceRead(null, greenRun.id, otherToken);
    deepStrictEqual(denied, { trace: null }, "他人 userId 应被归属拒绝");
    // 态 3 删档宽容：手工删 trace.json（批 5 前旧 run 同形）→ { trace: null }
    rmSync(tracePath);
    const gone = await traceRead(null, greenRun.id, ownerToken);
    deepStrictEqual(gone, { trace: null }, "无档旧 run 应宽容 null 非报错");
    pass(
      "路径L 场景4 traceRead通道三态",
      "真 IPC handler（handleUser token 校验链全触达）：命中=盘上对象 deep equal；他人 userId（显式插入 user 8）归属拒绝——档在场仍 {trace:null}；手工删档 → {trace:null}（旧 run 宽容）",
    );
  } finally {
    await traceServer.close().catch(() => {});
  }
}

// —— 路径 M：批 6 批并发与抖动聚合（工程版批 6 Task 7，EN14/EN15 收口门） ——

/** 路径 M 被测页工厂：delay ms 后 #state「m:pending」→「m:ready」（expect
 *  text 轮询至翻转才收口——慢/中/快三档用例的墙钟差源）；delay=null 为
 *  首载失败版（永不翻转，/flip 请求计数换版用，路径 H 瞬态失败页同款） */
function mPageHtml(delay: number | null): string {
  const lines = [
    '<!doctype html><html><head><meta charset="utf-8">',
    "<title>uitest e2e 批6 并发测试页</title></head><body>",
    "<main>",
    "  <h1>批6 并发测试页</h1>",
    '  <span id="state">m:pending</span>',
    "</main>",
  ];
  if (delay !== null) {
    lines.push(
      "<script>",
      "  setTimeout(function () {",
      "    document.getElementById('state').textContent = 'm:ready';",
      `  }, ${delay});`,
      "</script>",
    );
  }
  lines.push("</body></html>");
  return lines.join("\n");
}

/** 路径 M 聚合项形状（uitest-batch UitestResultItem 运行时面，含批 6
 *  failureHint 键） */
interface PathMResultItem {
  caseId: number;
  caseName: string;
  runId?: number;
  status: string;
  passedSteps?: number;
  totalSteps?: number;
  durationMs?: number;
  failureHint?: string;
}

/** 区间重叠判定（D-h：run 行 startedAt/finishedAt 区间比 in-flight 计数
 *  更贴现款取证面）——开区间交（严格小于：串行背靠背同毫秒端点相触不算
 *  重叠；本函数 only 用于并发正向断言，方向保守） */
function intervalsOverlap(
  a: { startedAt: Date; finishedAt: Date },
  b: { startedAt: Date; finishedAt: Date },
): boolean {
  return a.startedAt < b.finishedAt && b.startedAt < a.finishedAt;
}

/**
 * 路径 M 主体：真 DB + 真 replay 批执行（路径 D 同形取证面）四场景——
 * ①option 缺席缺省并发 2：稳定排序（完成序 ≠ 输入序钉死判别力）+ run
 * 区间重叠 + failureHint/通知疑因段；②option=1 串行对照：区间两两不交
 * + 起跑序 === 输入序；③caseRunStats 通道（DR 批1 Task 7 取代批 6 的
 * flakeSummary；真 IPC handler，路径 L traceRead 同形）：抖动用例近窗 /
 * 零值行 / 裁窗（十二条留最新十条）/ 运行中用例的归属 / 无权剔除；③b 启动
 * 清扫与最近结果重算（DR 批1 Task 2，
 * DR59/DR60——单测只钉语句形状，这里在真库上执行 markOrphanRunsError /
 * finishRun / recomputeLastRun 的裸 SQL）；④最近结果列与运行新列（DR
 * 批1 Task 7，DR59/DR60）。
 */
async function runPathM(workspaceId: number): Promise<void> {
  const { executeTask, setUitestNotify } =
    await import("../../../electron/domains/ai/automation/automation-runner.ts");
  const { default: prisma } =
    await import("../../../electron/commons/prisma-client.ts");
  const { default: UitestRepo } =
    await import("../../../electron/domains/ai/uitest/uitest.repo.ts");
  const { default: AutomationRepository } =
    await import("../../../electron/domains/ai/automation/automation.repo.ts");
  const { replayCase, registerUitestIpc } =
    await import("../../../electron/domains/ai/uitest/uitest-ipc.ts");
  const { generateUserToken } =
    await import("../../../electron/commons/ipc-user.ts");

  // 被测页 server：/t<delay> 三档墙钟 + /flip 请求计数换版（favicon 等
  // 杂路径走缺省 500ms 分支不计数）
  let flipLoads = 0;
  const mServer = await startPageServer((url) => {
    const p = url.split("?")[0];
    const t = /^\/t(\d+)$/.exec(p);
    if (t) return mPageHtml(Number(t[1]));
    if (p === "/flip") {
      flipLoads += 1;
      return mPageHtml(flipLoads > 1 ? 150 : null);
    }
    return mPageHtml(500);
  });
  const mUrl = `http://127.0.0.1:${mServer.port}`;
  try {
    // 三用例：慢通过（1500ms 翻转）/ 快失败（200ms 翻转 + 断错误文案
    // 700ms 短窗——元素在场仅文本不符，diff 走「期望文本包含」分支）/
    // 中通过（800ms 翻转）——墙钟差即并发取证锚
    const slowCase = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批6-慢通过",
      stepsJson: JSON.stringify([
        { kind: "goto", url: `${mUrl}/t1500` },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#state" }],
          args: { text: "m:ready" },
        },
      ] satisfies UitestStep[]),
    });
    const failCase = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批6-快失败",
      stepsJson: JSON.stringify([
        { kind: "goto", url: `${mUrl}/t200` },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#state" }],
          args: { text: "绝不存在的文案" },
          timeoutMs: 600,
        },
      ] satisfies UitestStep[]),
    });
    const midCase = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批6-中通过",
      stepsJson: JSON.stringify([
        { kind: "goto", url: `${mUrl}/t800` },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#state" }],
          args: { text: "m:ready" },
        },
      ] satisfies UitestStep[]),
    });
    const caseIds = [slowCase.id, failCase.id, midCase.id];

    // 建任务 helper（路径 D 同形：prototype 直构避开构造器 IPC 注册副作用）
    const repo = Object.create(AutomationRepository.prototype) as InstanceType<
      typeof AutomationRepository
    >;
    const makeTask = async (name: string) => {
      const record = await repo.createTask(
        {
          name,
          prompt: "",
          workspaceId,
          modelId: 0,
          targetKind: "uitest",
          uitestTargetJson: JSON.stringify({
            caseIds,
            failFast: false,
            observe: false,
          }),
          schedule: { mode: "periodic", kind: "daily", time: "09:00" },
          scheduleText: "每天 09:00",
          missedPolicy: "skip",
        },
        PATH_D_UID,
      );
      const row = await prisma.automationTask.findUnique({
        where: { id: record.id },
      });
      if (!row) {
        fail(
          "路径M 任务行",
          `createTask 后 automationTask 查无此行（${name}）`,
        );
      }
      return row;
    };

    // —— 场景 1：option 缺席 → 缺省并发 2（EN14 clamp 上限内）——
    const notify1: Array<[string, string]> = [];
    setUitestNotify((title, body) => {
      notify1.push([title, body]);
    });
    const task1 = await makeTask("e2e 批6并发批");
    const outcome1 = await executeTask(task1, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    if (outcome1 !== "failed") {
      fail("路径M 场景1 批 outcome", `含红用例期望 failed 实为 ${outcome1}`);
    }
    const runRow1 = await prisma.automationRun.findFirst({
      where: { taskId: task1.id },
      orderBy: { id: "desc" },
    });
    if (!runRow1 || runRow1.status !== "failed" || !runRow1.uitestResultJson) {
      fail(
        "路径M 场景1 automationRun",
        `期望 failed 带聚合实为 ${runRow1?.status ?? "无行"}`,
      );
    }
    const items1 = JSON.parse(runRow1.uitestResultJson) as PathMResultItem[];
    // 稳定排序（裁定 1）：输出恒按 caseIds 输入序
    if (
      items1.length !== 3 ||
      items1.map((i) => i.caseId).join(",") !== caseIds.join(",")
    ) {
      fail(
        "路径M 场景1 稳定排序",
        `期望三项按输入序 ${caseIds.join(",")} 实为 ${items1
          .map((i) => `${i.caseId}:${i.status}`)
          .join(",")}`,
      );
    }
    const [itemSlow, itemFail, itemMid] = items1;
    if (
      itemSlow.status !== "passed" ||
      itemMid.status !== "passed" ||
      itemSlow.passedSteps !== itemSlow.totalSteps ||
      itemMid.passedSteps !== itemMid.totalSteps
    ) {
      fail(
        "路径M 场景1 通过项",
        `慢/中两用例应 passed 全步实为 ${JSON.stringify([itemSlow, itemMid])}`,
      );
    }
    if (
      itemFail.status !== "failed" ||
      itemFail.failureHint !== "assertion" ||
      typeof itemFail.runId !== "number"
    ) {
      fail(
        "路径M 场景1 失败项 failureHint",
        `期望 failed+runId+failureHint=assertion（文本不符 diff 走断言类）实为 ${JSON.stringify(itemFail)}`,
      );
    }
    // run 行取证：三 run 行（本批前用例零 run）；完成序 ≠ 输入序（快失败
    // 先于慢通过收口——稳定排序断言的判别力来源）+ 慢/快区间重叠（并发）
    const runs1 = await prisma.testRun.findMany({
      where: { caseId: { in: caseIds } },
      orderBy: { id: "asc" },
    });
    if (runs1.length !== 3) {
      fail(
        "路径M 场景1 run 行数",
        `期望 3 行实为 ${runs1.length}（caseIds ${caseIds.join("/")}）`,
      );
    }
    const runOf1 = (caseId: number) => runs1.find((r) => r.caseId === caseId);
    const slowRun = runOf1(slowCase.id);
    const failRun = runOf1(failCase.id);
    if (
      !slowRun?.startedAt ||
      !slowRun.finishedAt ||
      !failRun?.startedAt ||
      !failRun.finishedAt
    ) {
      fail(
        "路径M 场景1 run 行区间",
        `startedAt/finishedAt 缺失：slow=${JSON.stringify(slowRun?.startedAt)}/${JSON.stringify(slowRun?.finishedAt)} fail=${JSON.stringify(failRun?.startedAt)}/${JSON.stringify(failRun?.finishedAt)}`,
      );
    }
    if (!(failRun.finishedAt < slowRun.finishedAt)) {
      fail(
        "路径M 场景1 完成序",
        `快失败（${failRun.finishedAt.toISOString()}）应先于慢通过（${slowRun.finishedAt.toISOString()}）收口——完成序与输入序未分叉，稳定排序断言失去判别力`,
      );
    }
    // intervalsOverlap 形参收 { startedAt; finishedAt } 窄面：上方守卫的
    // 属性级收窄不随整对象传递（run 行 finishedAt 列可空），传字面量
    // 子对象携带收窄——函数仅读这两字段，取值同源行为等价
    if (
      !intervalsOverlap(
        { startedAt: slowRun.startedAt, finishedAt: slowRun.finishedAt },
        { startedAt: failRun.startedAt, finishedAt: failRun.finishedAt },
      )
    ) {
      fail(
        "路径M 场景1 并发重叠",
        `缺省并发 2 下慢/快两 run 区间应重叠：slow=[${slowRun.startedAt.toISOString()}, ${slowRun.finishedAt.toISOString()}] fail=[${failRun.startedAt.toISOString()}, ${failRun.finishedAt.toISOString()}]`,
      );
    }
    // 通知（EN16）：通过率 + 疑因按类计数段
    if (notify1.length !== 1) {
      fail("路径M 场景1 通知", `注入 mock 期望 1 次实为 ${notify1.length} 次`);
    }
    const [notifyTitle1, notifyBody1] = notify1[0];
    if (
      notifyTitle1 !== "e2e 批6并发批" ||
      !notifyBody1.includes("通过 2/3") ||
      !notifyBody1.includes("首失败：e2e 批6-快失败") ||
      !notifyBody1.includes("1 条疑因断言失败")
    ) {
      fail(
        "路径M 场景1 通知文案",
        `title=「${notifyTitle1}」 body=「${notifyBody1}」`,
      );
    }
    pass(
      "路径M 场景1 并发生效与稳定排序",
      `缺省并发 2 批跑：items 恒按输入序 [${itemSlow.caseName} passed, ${itemFail.caseName} failed(failureHint=assertion), ${itemMid.caseName} passed]，快失败先收口（完成序 ≠ 输入序）；慢/快 run 区间重叠 ${Math.max(
        0,
        Math.min(slowRun.finishedAt.getTime(), failRun.finishedAt.getTime()) -
          Math.max(slowRun.startedAt.getTime(), failRun.startedAt.getTime()),
      )}ms；批墙钟 ${runRow1.durationMs}ms；通知「${notifyBody1}」`,
    );

    // —— 场景 2：option 写 1 → 串行对照（同三用例重跑）——
    await prisma.option.create({
      data: {
        type: "app",
        name: "uitestBatchConcurrency",
        value: "1",
        userId: null,
      },
    });
    const maxRunIdBefore2 = Math.max(...runs1.map((r) => r.id));
    const notify2: Array<[string, string]> = [];
    setUitestNotify((title, body) => {
      notify2.push([title, body]);
    });
    const task2 = await makeTask("e2e 批6串行批");
    const outcome2 = await executeTask(task2, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    if (outcome2 !== "failed") {
      fail("路径M 场景2 批 outcome", `含红用例期望 failed 实为 ${outcome2}`);
    }
    const runRow2 = await prisma.automationRun.findFirst({
      where: { taskId: task2.id },
      orderBy: { id: "desc" },
    });
    const items2 = JSON.parse(
      runRow2?.uitestResultJson ?? "[]",
    ) as PathMResultItem[];
    if (items2.map((i) => i.caseId).join(",") !== caseIds.join(",")) {
      fail(
        "路径M 场景2 稳定排序",
        `串行批输出仍应按输入序实为 ${items2.map((i) => `${i.caseId}:${i.status}`).join(",")}`,
      );
    }
    const runs2 = await prisma.testRun.findMany({
      where: { caseId: { in: caseIds }, id: { gt: maxRunIdBefore2 } },
      orderBy: { id: "asc" },
    });
    if (
      runs2.length !== 3 ||
      runs2.some((r) => !r.startedAt || !r.finishedAt)
    ) {
      fail(
        "路径M 场景2 run 行",
        `期望本轮 3 行且区间齐全实为 ${runs2.length} 行：${runs2
          .map((r) => `${r.caseId}/${r.startedAt}/${r.finishedAt}`)
          .join(" ")}`,
      );
    }
    // 串行两证：起跑序 === 输入序（单 worker cursor 顺序）+ 区间两两不交
    const serial = [...runs2].sort(
      (a, b) => a.startedAt.getTime() - b.startedAt.getTime(),
    );
    if (serial.map((r) => r.caseId).join(",") !== caseIds.join(",")) {
      fail(
        "路径M 场景2 起跑序",
        `串行起跑序应等于输入序 ${caseIds.join(",")} 实为 ${serial
          .map((r) => r.caseId)
          .join(",")}`,
      );
    }
    for (let i = 1; i < serial.length; i++) {
      // finishedAt 非空断言：上方 run 行守卫走 .some() 回调，TS 无法把
      // 回调内判空传导到元素类型（守卫已保证全行 finishedAt 在场）
      if (serial[i].startedAt < serial[i - 1].finishedAt!) {
        fail(
          "路径M 场景2 串行不交",
          `run ${serial[i].caseId} 起跑（${serial[i].startedAt.toISOString()}）早于前例收口（${serial[i - 1].finishedAt!.toISOString()}）——串行下区间不应重叠`,
        );
      }
    }
    // 串行批墙钟 ≈ 三例时长和（并发 2 批墙钟应显著更短——对照取证）
    if (notify2.length !== 1 || !notify2[0][1].includes("1 条疑因断言失败")) {
      fail("路径M 场景2 通知", `疑因段应在场：${JSON.stringify(notify2)}`);
    }
    pass(
      "路径M 场景2 串行对照",
      `option=1 重跑：起跑序 === 输入序、三 run 区间两两不交（背靠背）；批墙钟 ${runRow2?.durationMs}ms（对照场景 1 并发批 ${runRow1.durationMs}ms）；通知疑因段在场`,
    );

    // —— 场景 3：caseRunStats 通道（DR 批1 Task 7，DR28/DR72——取代批 6
    // 的 flakeSummary；真 IPC handler，路径 L traceRead 同形）——
    // 抖动源：/flip 请求计数换版页——首跑失败版（永 pending）failed、
    // 次跑就绪版 150ms 翻转 passed → 近窗终态混合
    const flakyCase = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批6-抖动用例",
      stepsJson: JSON.stringify([
        { kind: "goto", url: `${mUrl}/flip` },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#state" }],
          args: { text: "m:ready" },
          timeoutMs: 2000,
        },
      ] satisfies UitestStep[]),
    });
    const flakyRun1 = await replayCase(PATH_D_UID, flakyCase.id);
    if (flakyRun1.status !== "failed") {
      fail(
        "路径M 场景3 抖动源首跑",
        `首载失败版期望 failed 实为 ${flakyRun1.status}（error=${flakyRun1.error ?? "-"}）`,
      );
    }
    const flakyRun2 = await replayCase(PATH_D_UID, flakyCase.id);
    if (flakyRun2.status !== "passed") {
      fail(
        "路径M 场景3 抖动源次跑",
        `次载就绪版期望 passed 实为 ${flakyRun2.status}（error=${flakyRun2.error ?? "-"}）`,
      );
    }
    // 零 run 用例 + 他人归属用例（user 8 由路径 L 显式插入——SQL 按
    // userId + workspaceId 过滤即剔除，不泄露存在性）
    const zeroCase = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批6-零run用例",
      stepsJson: JSON.stringify([
        { kind: "goto", url: `${mUrl}/t100` },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#state" }],
          args: { text: "m:ready" },
        },
      ] satisfies UitestStep[]),
    });
    const otherCase = await UitestRepo.createCase({
      userId: PATH_L_OTHER_UID,
      workspaceId,
      name: "e2e 批6-他人用例",
      stepsJson: JSON.stringify([
        { kind: "goto", url: `${mUrl}/t100` },
      ] satisfies UitestStep[]),
    });
    // 运行中的运行：直写 testRun 行（不走 replayCase——这里要的就是「在跑」
    // 的状态，不是真跑）。本人一条 + 他人一条：运行中语句按 userId +
    // workspaceId 过滤，只有本人的进 runningCaseIds
    const liveOwnRun = await prisma.testRun.create({
      data: {
        caseId: flakyCase.id,
        triggerType: "replay",
        stepsSnapshotJson: "[]",
        status: "running",
      },
      select: { id: true },
    });
    const liveOtherRun = await prisma.testRun.create({
      data: {
        caseId: otherCase.id,
        triggerType: "replay",
        stepsSnapshotJson: "[]",
        status: "running",
      },
      select: { id: true },
    });
    // 裁窗：十二条终态运行（id 递增），窗口只留最新十条、新到旧。被裁掉的
    // 最旧两条与窗口内的组合不同、窗口内相邻状态交替——裁错端、裁错条数、
    // 排错序各自对不上
    const windowCase = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批1-十二条运行",
      stepsJson: JSON.stringify([
        { kind: "goto", url: `${mUrl}/t100` },
      ] satisfies UitestStep[]),
    });
    const windowStatuses = [
      "error",
      "failed",
      "passed",
      "failed",
      "error",
      "passed",
      "failed",
      "passed",
      "passed",
      "failed",
      "error",
      "passed",
    ] as const;
    for (const [i, status] of windowStatuses.entries()) {
      await prisma.testRun.create({
        data: {
          caseId: windowCase.id,
          triggerType: "replay",
          stepsSnapshotJson: "[]",
          status,
          durationMs: (i + 1) * 10,
        },
        select: { id: true },
      });
    }
    registerUitestIpc(); // 幂等覆盖重取（路径 E/L 先例）
    const electronStub = (await import("electron")) as unknown as {
      ipcMain: { __handlers: Map<string, (...args: unknown[]) => unknown> };
    };
    const caseRunStatsHandler = electronStub.ipcMain.__handlers.get(
      "uitest:caseRunStats",
    );
    if (!caseRunStatsHandler) {
      fail("路径M 场景3 通道注册", "registerUitestIpc 后通道未注册进 stub");
    }
    const ownerToken = generateUserToken({
      id: PATH_D_UID,
      username: "uitest-e2e",
    });
    // 入参是 workspaceId（纯查询的入参形态，uitest:caseList 同款）。下面的
    // deepStrictEqual 不认 bigint——真库上出参的整数必须是 number。
    // 调用与断言整段包在 try/finally 里：上面直写的两条 running 运行无论
    // 成败都要清掉
    let flakyLastDurationMs: number | null = null;
    try {
      const stats = (await caseRunStatsHandler(
        null,
        workspaceId,
        ownerToken,
      )) as {
        stats: Array<{
          caseId: number;
          statuses: string[];
          lastDurationMs: number | null;
          flaky: boolean;
        }>;
        runningCaseIds: number[];
      };
      const byId = new Map(stats.stats.map((s) => [s.caseId, s]));
      // 最近一次耗时对 testRun 行比——replayCase 的返回摘要没有耗时字段
      const flakyRun2Row = await prisma.testRun.findUnique({
        where: { id: flakyRun2.id },
      });
      if (!flakyRun2Row) {
        fail("路径M 场景3 抖动源次跑行", `run ${flakyRun2.id} 读不回`);
      }
      flakyLastDurationMs = flakyRun2Row.durationMs;
      // 在跑的那条不占窗位：抖动用例的近窗仍只有两条终态
      deepStrictEqual(
        byId.get(flakyCase.id),
        {
          caseId: flakyCase.id,
          statuses: ["passed", "failed"],
          lastDurationMs: flakyRun2Row.durationMs,
          flaky: true,
        },
        "抖动用例近窗统计",
      );
      deepStrictEqual(
        byId.get(zeroCase.id),
        {
          caseId: zeroCase.id,
          statuses: [],
          lastDurationMs: null,
          flaky: false,
        },
        "零 run 用例零值行",
      );
      // 裁窗：十二条只留最新十条（第 3..12 条）、新到旧；最近一次是第 12 条
      deepStrictEqual(
        byId.get(windowCase.id),
        {
          caseId: windowCase.id,
          statuses: [...windowStatuses].slice(2).reverse(),
          lastDurationMs: windowStatuses.length * 10,
          flaky: true,
        },
        "十二条终态只留最新十条、新到旧",
      );
      if (byId.has(otherCase.id)) {
        fail("路径M 场景3 剔除语义", "他人归属用例不得出现在结果集");
      }
      // 运行中的用例：恰是本人在跑的那一个——他人在跑的那条不出现（归属
      // 过滤），number 而非 bigint（deepStrictEqual 不认）
      deepStrictEqual(
        stats.runningCaseIds,
        [flakyCase.id],
        "运行中的用例：恰是本人在跑的那一个",
      );
    } finally {
      // 清掉本场景直写的运行行。两条 running 若留下：场景 3b 的全局清扫会把
      // 它们标成 error，并以最大的 id 占进窗口——打断场景 4 的近窗断言
      await prisma.testRun.deleteMany({
        where: { id: { in: [liveOwnRun.id, liveOtherRun.id] } },
      });
      // 十二条的用例整个删掉（级联清运行与版本行）——不给后面的场景留数据
      await UitestRepo.deleteCase(windowCase.id, PATH_D_UID);
    }
    deepStrictEqual(
      await prisma.testRun.count({
        where: { id: { in: [liveOwnRun.id, liveOtherRun.id] } },
      }),
      0,
      "场景 3 直写的两条 running 运行应已清掉",
    );
    deepStrictEqual(
      await prisma.testCase.count({ where: { id: windowCase.id } }),
      0,
      "场景 3 的十二条运行用例应已删掉",
    );
    pass(
      "路径M 场景3 caseRunStats通道",
      `真 IPC handler（token 校验链全触达）：抖动用例（failed→passed 两 run）返回近窗新到旧 ["passed","failed"] + 最近一次耗时 ${flakyLastDurationMs}ms + flaky:true，在跑的一条不占窗位；零 run 用例零值行 {statuses:[], lastDurationMs:null, flaky:false}；十二条终态只留最新十条、新到旧（最近一次耗时 ${windowStatuses.length * 10}ms）；运行中的用例恰是本人在跑的那一个，他人（user ${PATH_L_OTHER_UID}）在跑的那条与他人在场的用例都不在结果集`,
    );

    // —— 场景 3b：启动清扫与最近结果重算（DR 批1 Task 2 收口门，DR59/
    // DR60）——单测只钉裸 SQL 的语句形状，这里在真 prisma + 真 SQLite 上
    // 执行 markOrphanRunsError / finishRun / recomputeLastRun 的三条语句。
    // 清扫是全局的（status=running 的都会被标）——库里若还有别的遗留
    // 运行，返回值会更大，故只断言 ≥ 1 ——
    const sweepCase = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批1-启动清扫",
      stepsJson: JSON.stringify([
        { kind: "goto", url: `${mUrl}/t100` },
      ] satisfies UitestStep[]),
    });
    const sweepCaseRow = () =>
      prisma.testCase.findUnique({ where: { id: sweepCase.id } });
    const newSweepRun = () =>
      UitestRepo.createRun({
        caseId: sweepCase.id,
        triggerType: "replay",
        stepsSnapshotJson: sweepCase.stepsJson,
      });
    /** 用例三个「最近」字段的取证面（失败信息与清空断言共用） */
    const lastRunFields = (row: {
      lastRunId: number | null;
      lastRunStatus: string | null;
      lastRunAt: Date | null;
    }) => ({
      lastRunId: row.lastRunId,
      lastRunStatus: row.lastRunStatus,
      lastRunAt: row.lastRunAt?.getTime() ?? null,
    });
    // a. 清扫：一条停在 running 的运行 → 标 error + unknown；用例三个
    //    「最近」字段重算到它（遗留运行没有 finishedAt，lastRunAt 退到
    //    开始时间）
    const orphanRun = await newSweepRun();
    const swept = await UitestRepo.markOrphanRunsError();
    if (swept < 1) {
      fail("路径M 场景3b 清扫行数", `清扫期望 ≥ 1 条实为 ${swept}`);
    }
    const orphanRow = await prisma.testRun.findUnique({
      where: { id: orphanRun.id },
    });
    if (
      !orphanRow ||
      orphanRow.status !== "error" ||
      orphanRow.failureCategory !== "unknown" ||
      orphanRow.error !== "应用中断"
    ) {
      fail(
        "路径M 场景3b 清扫终态",
        `遗留运行期望 status=error / failureCategory=unknown / error=应用中断，实为 ${JSON.stringify(
          orphanRow && {
            status: orphanRow.status,
            failureCategory: orphanRow.failureCategory,
            error: orphanRow.error,
          },
        )}`,
      );
    }
    const sweptRow = await sweepCaseRow();
    if (
      !sweptRow ||
      sweptRow.lastRunId !== orphanRun.id ||
      sweptRow.lastRunStatus !== "error" ||
      sweptRow.lastRunAt === null
    ) {
      fail(
        "路径M 场景3b 清扫后最近结果",
        `用例期望 lastRunId=${orphanRun.id} / lastRunStatus=error / lastRunAt 非空，实为 ${JSON.stringify(
          sweptRow && lastRunFields(sweptRow),
        )}`,
      );
    }
    deepStrictEqual(
      sweptRow.lastRunAt.getTime(),
      orphanRow.startedAt.getTime(),
      "清扫重算的 lastRunAt 应退到遗留运行的开始时间",
    );
    // b. 创建顺序（DR59「只在新运行 id 更大时写」）：r1 先建；先收口 r2
    //    （failed）再收口 r1（passed）——后收口的旧运行不得覆盖更新的结果
    const r1 = await newSweepRun();
    const r2 = await newSweepRun();
    await UitestRepo.finishRun(r2.id, {
      status: "failed",
      passedSteps: 0,
      failedSteps: 1,
      totalSteps: 1,
      durationMs: 10,
      error: "e2e 批1 断言失败",
      failureCategory: "assertion",
    });
    await UitestRepo.finishRun(r1.id, {
      status: "passed",
      passedSteps: 1,
      failedSteps: 0,
      totalSteps: 1,
      durationMs: 10,
    });
    const orderedRow = await sweepCaseRow();
    if (
      !orderedRow ||
      orderedRow.lastRunId !== r2.id ||
      orderedRow.lastRunStatus !== "failed"
    ) {
      fail(
        "路径M 场景3b 创建顺序",
        `逆序收口（r2 failed 先、r1=${r1.id} passed 后）后期望 lastRunId=${r2.id} / lastRunStatus=failed，实为 ${JSON.stringify(
          orderedRow && lastRunFields(orderedRow),
        )}`,
      );
    }
    // 终态列随 finishRun 落库（DR60）：失败运行带归类、通过的运行不带
    const r1Row = await prisma.testRun.findUnique({ where: { id: r1.id } });
    const r2Row = await prisma.testRun.findUnique({ where: { id: r2.id } });
    deepStrictEqual(
      {
        r1: r1Row && {
          status: r1Row.status,
          failureCategory: r1Row.failureCategory,
        },
        r2: r2Row && {
          status: r2Row.status,
          failureCategory: r2Row.failureCategory,
        },
      },
      {
        r1: { status: "passed", failureCategory: null },
        r2: { status: "failed", failureCategory: "assertion" },
      },
      "终态列应随 finishRun 落库（失败带归类、通过不带）",
    );
    // finishRun 写入的 lastRunAt 就是这条运行的 finishedAt（同一时刻；
    // Date 绑定参数经 adapter 落库后读回毫秒值相等）
    if (!r2Row || orderedRow.lastRunAt === null) {
      fail(
        "路径M 场景3b 收口时刻",
        `r2 行或用例 lastRunAt 读不回：${JSON.stringify({
          finishedAt: r2Row?.finishedAt ?? null,
          lastRunAt: orderedRow.lastRunAt,
        })}`,
      );
    }
    deepStrictEqual(
      orderedRow.lastRunAt.getTime(),
      r2Row.finishedAt?.getTime() ?? null,
      "finishRun 写入的 lastRunAt 应等于该运行的 finishedAt",
    );
    // b2. 在跑的不占位（评审修复轮 1 发现 2）：再造一条 id 更大、停在
    //     running 的 r3 → 重算只看已收口的运行，最近结果仍是 r2；r3 收口时
    //     writeLastRun 的守卫（lastRunId < runId）照放行，最近结果跟到 r3。
    //     若重算让 r3 占了位：lastRunStatus 会是 running，且 r3 收口时
    //     lastRunId 已等于自己、守卫不写——用例卡在 running
    const r3 = await newSweepRun();
    await UitestRepo.recomputeLastRun([sweepCase.id]);
    const liveRow = await sweepCaseRow();
    if (
      !liveRow ||
      liveRow.lastRunId !== r2.id ||
      liveRow.lastRunStatus !== "failed"
    ) {
      fail(
        "路径M 场景3b 在跑不占位",
        `有 id 更大的 running 运行（r3=${r3.id}）时重算，期望最近结果仍是已收口的 r2=${r2.id}（failed），实为 ${JSON.stringify(
          liveRow && lastRunFields(liveRow),
        )}`,
      );
    }
    await UitestRepo.finishRun(r3.id, {
      status: "passed",
      passedSteps: 1,
      failedSteps: 0,
      totalSteps: 1,
      durationMs: 10,
    });
    const liveDoneRow = await sweepCaseRow();
    if (
      !liveDoneRow ||
      liveDoneRow.lastRunId !== r3.id ||
      liveDoneRow.lastRunStatus !== "passed"
    ) {
      fail(
        "路径M 场景3b 在跑收口",
        `r3=${r3.id} 收口后期望最近结果跟到 r3（passed），实为 ${JSON.stringify(
          liveDoneRow && lastRunFields(liveDoneRow),
        )}`,
      );
    }
    // c. 重算清空：运行行删净后重算 → 三个「最近」字段都是 null（最近
    //    运行不指向已删掉的运行；r3 已收口，这里删净后不留 running 行）
    await prisma.testRun.deleteMany({ where: { caseId: sweepCase.id } });
    await UitestRepo.recomputeLastRun([sweepCase.id]);
    const clearedRow = await sweepCaseRow();
    if (!clearedRow) {
      fail("路径M 场景3b 重算清空", `用例 ${sweepCase.id} 重算后读不回`);
    }
    deepStrictEqual(
      lastRunFields(clearedRow),
      { lastRunId: null, lastRunStatus: null, lastRunAt: null },
      "运行删净后重算应清空三个「最近」字段",
    );
    // d. 全新用例首跑（评审修复轮 1 发现 4）：lastRunId 为空时写入
    //    （lastRunId IS NULL 分支——新用例首跑的常规路径）；lastRunAt 等于
    //    该运行的 finishedAt；跑完不刷新 updatedAt（DR59 的用户可见行为）。
    //    先把 updatedAt 改成一个明显不同的旧时间——避免「同一毫秒内刷新
    //    了也相等」的空真
    const freshCase = await UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批1-首跑",
      stepsJson: JSON.stringify([
        { kind: "goto", url: `${mUrl}/t100` },
      ] satisfies UitestStep[]),
    });
    const pinnedUpdatedAt = new Date("2020-01-01T00:00:00.000Z");
    await prisma.testCase.update({
      where: { id: freshCase.id },
      data: { updatedAt: pinnedUpdatedAt },
    });
    const pinnedRow = await prisma.testCase.findUnique({
      where: { id: freshCase.id },
    });
    if (!pinnedRow) {
      fail("路径M 场景3b 首跑", `用例 ${freshCase.id} 钉旧时间后读不回`);
    }
    const pinnedUpdatedAtMs = pinnedRow.updatedAt.getTime();
    deepStrictEqual(
      pinnedUpdatedAtMs,
      pinnedUpdatedAt.getTime(),
      "旧时间应已写进用例的 updatedAt（否则「不变」断言空真）",
    );
    const freshRun = await UitestRepo.createRun({
      caseId: freshCase.id,
      triggerType: "replay",
      stepsSnapshotJson: freshCase.stepsJson,
    });
    await UitestRepo.finishRun(freshRun.id, {
      status: "passed",
      passedSteps: 1,
      failedSteps: 0,
      totalSteps: 1,
      durationMs: 10,
    });
    const freshRow = await prisma.testCase.findUnique({
      where: { id: freshCase.id },
    });
    const freshRunRow = await prisma.testRun.findUnique({
      where: { id: freshRun.id },
    });
    if (
      !freshRow ||
      !freshRunRow ||
      freshRow.lastRunId !== freshRun.id ||
      freshRow.lastRunStatus !== "passed" ||
      freshRow.lastRunAt === null ||
      freshRunRow.finishedAt === null
    ) {
      fail(
        "路径M 场景3b 首跑最近结果",
        `全新用例首跑后期望 lastRunId=${freshRun.id} / lastRunStatus=passed / lastRunAt 非空，实为 ${JSON.stringify(
          freshRow && lastRunFields(freshRow),
        )}；运行行 finishedAt=${freshRunRow?.finishedAt?.toISOString() ?? null}`,
      );
    }
    deepStrictEqual(
      freshRow.lastRunAt.getTime(),
      freshRunRow.finishedAt.getTime(),
      "首跑写入的 lastRunAt 应等于该运行的 finishedAt",
    );
    deepStrictEqual(
      freshRow.updatedAt.getTime(),
      pinnedUpdatedAtMs,
      "跑完不应刷新用例的 updatedAt（DR59）",
    );
    pass(
      "路径M 场景3b 启动清扫（DR59/DR60）",
      `真 SQLite 上执行清扫/收口/重算的裸 SQL：清扫 ${swept} 条——停在 running 的运行标 error/unknown（error=应用中断），用例最近结果取它且 lastRunAt 退到开始时间；逆序收口（r2 failed 先、r1 passed 后）最近结果仍是 id 更大的 r2，lastRunAt 等于 r2 的 finishedAt；有 id 更大的 running 运行时重算，最近结果仍是已收口的 r2，该运行收口后跟到它；运行删净后 recomputeLastRun 把三个「最近」字段清空；全新用例首跑走 lastRunId 为空的分支写入，lastRunAt 等于 finishedAt，updatedAt 仍是事先钉住的旧时间`,
    );

    // —— 场景 4（DR 批1 Task 7）：最近结果列与运行新列在真库上的行为 ——
    // /flip 页首载是失败版、之后每次都是就绪版，所以第三次重放确定通过。
    // 场景 3 的抖动用例此时是 failed → passed，再跑一次 passed：用例的
    // 「最近结果」跟到本次运行，而 updatedAt 不动（DR59——列表「最近编辑」
    // 序不被跑完的用例打乱）
    const before = await prisma.testCase.findUnique({
      where: { id: flakyCase.id },
    });
    const scene4 = await replayCase(PATH_D_UID, flakyCase.id);
    const after = await prisma.testCase.findUnique({
      where: { id: flakyCase.id },
    });
    if (!before || !after) {
      fail("路径M 场景4 用例行", `用例 ${flakyCase.id} 重放前后读不回`);
    }
    if (scene4.status !== "passed") {
      fail(
        "路径M 场景4 第三次重放",
        `期望 passed 实为 ${scene4.status}（error=${scene4.error ?? "-"}）`,
      );
    }
    if (after.lastRunId !== scene4.id) {
      fail(
        "路径M 场景4 lastRunId",
        `应为本次运行 ${scene4.id}，实为 ${after.lastRunId}`,
      );
    }
    if (after.lastRunStatus !== "passed") {
      fail(
        "路径M 场景4 lastRunStatus",
        `应为 passed，实为 ${after.lastRunStatus}`,
      );
    }
    if (after.updatedAt.getTime() !== before.updatedAt.getTime()) {
      fail(
        "路径M 场景4 updatedAt",
        `跑完一个用例不应刷新 updatedAt（DR59）：前 ${before.updatedAt.toISOString()} 后 ${after.updatedAt.toISOString()}`,
      );
    }
    // 通过的运行：失败归类与数据集序号为空、尝试序号为 1（DR60）
    const scene4Run = await prisma.testRun.findUnique({
      where: { id: scene4.id },
    });
    if (!scene4Run) {
      fail("路径M 场景4 运行行", `run ${scene4.id} 读不回`);
    }
    deepStrictEqual(
      {
        failureCategory: scene4Run.failureCategory,
        datasetIndex: scene4Run.datasetIndex,
        attempt: scene4Run.attempt,
      },
      { failureCategory: null, datasetIndex: null, attempt: 1 },
      "通过的运行：归类与数据集序号为空、尝试序号为 1",
    );
    const firstFlakyRun = await prisma.testRun.findUnique({
      where: { id: flakyRun1.id },
    });
    if (!firstFlakyRun) {
      fail("路径M 场景4 首跑行", `run ${flakyRun1.id} 读不回`);
    }
    if (firstFlakyRun.failureCategory === null) {
      fail("路径M 场景4 失败归类", "失败的运行应带失败归类");
    }
    // 近窗跟到本次：新到旧 [本次 passed, 次跑 passed, 首跑 failed]，最近
    // 一次耗时也是本次运行的
    const statsAfter = await UitestRepo.caseRunStats(PATH_D_UID, workspaceId);
    const flakyAfter = statsAfter.stats.find((s) => s.caseId === flakyCase.id);
    if (!flakyAfter) {
      fail(
        "路径M 场景4 近窗",
        `用例 ${flakyCase.id} 不在 caseRunStats 的结果里（实有 ${statsAfter.stats.length} 行：caseId ${statsAfter.stats.map((s) => s.caseId).join(",")}）`,
      );
    }
    deepStrictEqual(
      {
        statuses: flakyAfter.statuses,
        lastDurationMs: flakyAfter.lastDurationMs,
      },
      {
        statuses: ["passed", "passed", "failed"],
        lastDurationMs: scene4Run.durationMs,
      },
      "近窗新到旧、最近一次耗时跟到本次运行",
    );
    pass(
      "路径M 场景4 最近结果列",
      `第三次重放 ${scene4.id}：lastRunId/lastRunStatus 跟到本次、updatedAt 未动、failureCategory=${scene4Run.failureCategory}、首跑归类=${firstFlakyRun.failureCategory}`,
    );
  } finally {
    await mServer.close().catch(() => {});
  }
}

// —— 路径 N：批 7 块编辑产物重放两场景（工程版批 7 Task 7 收口门） ——

/**
 * 路径 N 主体：块编辑产物→保存→真浏览器重放端到端（Task 1 块编辑 UI
 * 落库链路的等价取证——「编辑态添加」以 saveCase 直写带块 stepsJson 等
 * 价，controller 裁定）。编辑产物（UI 保存同款 serializeSteps 序列化）
 * 经真 IPC uitest:caseUpdate 写径落库（handleUser token 校验链全触达 +
 * R8 乐观锁——CaseDetailView handleSaveEdit 同款 patch 形，路径 M
 * caseRunStats 直调先例）→ 回读行形状保真 → 真 replayCase 真浏览器重放。
 * 基座用例均为单 goto 种子步（AI 生成/录制产物同形）+ configJson vars
 * 携变量源，「编辑」= 整组 steps 换块结构（UI 块编辑等价产物）。
 */
async function runPathN(
  workspaceId: number,
  pageUrl: string,
  core: CoreModule,
): Promise<void> {
  const { replayCase, registerUitestIpc } =
    await import("../../../electron/domains/ai/uitest/uitest-ipc.ts");
  const { default: prisma } =
    await import("../../../electron/commons/prisma-client.ts");
  const { default: UitestRepo } =
    await import("../../../electron/domains/ai/uitest/uitest.repo.ts");
  const { generateUserToken } =
    await import("../../../electron/commons/ipc-user.ts");

  registerUitestIpc(); // 幂等覆盖重取（路径 E/L/M 先例）
  const electronStub = (await import("electron")) as unknown as {
    ipcMain: { __handlers: Map<string, (...args: unknown[]) => unknown> };
  };
  const caseUpdateHandler =
    electronStub.ipcMain.__handlers.get("uitest:caseUpdate");
  if (!caseUpdateHandler) {
    fail(
      "路径N 通道注册",
      "registerUitestIpc 后 uitest:caseUpdate 未注册进 stub",
    );
  }
  const ownerToken = generateUserToken({
    id: PATH_D_UID,
    username: "uitest-e2e",
  });

  /** 块编辑产物保存腿（两场景共用）：真 IPC 写径落库（UI handleSaveEdit
   * 同款 patch：stepsJson=serializeSteps(draft)+expectedUpdatedAt）→ 回读
   * 行断言编辑产物形状保真（文本等值 + parseSteps 往返 deep equal） */
  const saveBlockEdit = async (
    base: { id: number; updatedAt: Date },
    draft: UitestStep[],
  ): Promise<void> => {
    await caseUpdateHandler(
      null,
      base.id,
      {
        stepsJson: core.serializeSteps(draft),
        expectedUpdatedAt: base.updatedAt.toISOString(),
      },
      ownerToken,
    );
    const row = await prisma.testCase.findUnique({ where: { id: base.id } });
    if (!row) {
      fail("路径N 保存回读", `case ${base.id} 保存后回读无行`);
    }
    if (row.stepsJson !== core.serializeSteps(draft)) {
      fail(
        "路径N 编辑产物保真",
        `落库 stepsJson 与 serializeSteps 产物不等：${row.stepsJson.slice(0, 200)}`,
      );
    }
    deepStrictEqual(
      core.parseSteps(row.stepsJson),
      draft,
      "路径N parseSteps 往返（编辑产物形状保真）",
    );
  };

  // —— 场景 1（N1）：loop 块 over 变量 + ${item} 插值 ——
  const case1 = await UitestRepo.createCase({
    userId: PATH_D_UID,
    workspaceId,
    name: "e2e 批7-loop块编辑重放",
    stepsJson: JSON.stringify([
      { kind: "goto", url: pageUrl },
    ] satisfies UitestStep[]),
    configJson: JSON.stringify({
      vars: { items: ["alpha", "beta", "gamma"] },
    }),
  });
  // 编辑产物（UI 块编辑等价形状）：loop over + as 缺省（runner 注入缺省
  // 变量名 item），子步 fill ${item}+click——三轮后 #count=计数：3、
  // #name 残值=末轮元素 gamma（插值断链两 expect 皆红）
  const draft1: UitestStep[] = [
    { kind: "goto", url: pageUrl },
    {
      kind: "loop",
      over: "items",
      steps: [
        {
          kind: "act",
          action: "fill",
          locators: [{ by: "css", selector: "#name" }],
          value: "${item}",
        },
        {
          kind: "act",
          action: "click",
          locators: [{ by: "css", selector: "#inc" }],
        },
      ],
    },
    {
      kind: "expect",
      matcher: "text",
      locators: [{ by: "css", selector: "#count" }],
      args: { text: "计数：3" },
    },
    {
      kind: "expect",
      matcher: "value",
      locators: [{ by: "css", selector: "#name" }],
      args: { value: "gamma" },
    },
  ];
  await saveBlockEdit(case1, draft1);
  const run1 = await replayCase(PATH_D_UID, case1.id);
  if (run1.status !== "passed" || run1.error !== null) {
    fail(
      "路径N loop 重放终态",
      `期望 passed 无 error 实为 ${run1.status}（error=${run1.error ?? "-"}）`,
    );
  }
  // 步骤计数含块子步：totalSteps=顶层 4 步；passedSteps=平铺 outcomes
  // 10 项（goto 1 + 子步 3×2 + 块摘要 1 + expect 2）——子步未执行/未
  // 计数即红
  if (
    run1.totalSteps !== 4 ||
    run1.passedSteps !== 10 ||
    run1.failedSteps !== 0
  ) {
    fail(
      "路径N loop 计数",
      `期望 10/4 全过（含块子步）实为 ${run1.passedSteps}/${run1.totalSteps}（failed=${run1.failedSteps}）`,
    );
  }
  const rows1 = await prisma.testStepResult.findMany({
    where: { runId: run1.id },
    orderBy: { id: "asc" },
  });
  if (rows1.length !== 10) {
    fail(
      "路径N loop 步行数",
      `期望 10 行（平铺含块子步+摘要）实为 ${rows1.length}：${JSON.stringify(rows1.map((r) => [r.stepIndex, r.stepKind, r.status]))}`,
    );
  }
  const loopSummary1 = rows1.find((r) => r.stepKind === "loop");
  if (
    !loopSummary1 ||
    loopSummary1.stepIndex !== 1 ||
    loopSummary1.status !== "passed" ||
    loopSummary1.detail !== "共 3 轮"
  ) {
    fail(
      "路径N loop 摘要行",
      `期望 stepIndex=1 passed「共 3 轮」实为 ${JSON.stringify(loopSummary1 ?? null)}`,
    );
  }
  const childFills1 = rows1.filter(
    (r) => r.stepKind === "act" && r.action === "fill",
  );
  const childClicks1 = rows1.filter(
    (r) => r.stepKind === "act" && r.action === "click",
  );
  if (
    childFills1.length !== 3 ||
    childClicks1.length !== 3 ||
    ![...childFills1, ...childClicks1].every(
      (r) => r.stepIndex === 1 && r.status === "passed",
    )
  ) {
    fail(
      "路径N loop 子步行",
      `期望 fill×3+click×3 全 passed 且 stepIndex=1（块内平铺）实为：${JSON.stringify(
        [...childFills1, ...childClicks1].map((r) => [
          r.stepIndex,
          r.action,
          r.status,
        ]),
      )}`,
    );
  }
  pass(
    "路径N 场景1 loop块编辑+重放",
    `编辑产物 serializeSteps 经真 IPC caseUpdate 落库回读保真 → 真 replayCase：over=items（as 缺省）三轮子步 fill \${item}+click 平铺（${childFills1.length}×fill+${childClicks1.length}×click 全 passed stepIndex=1）+ 摘要行「${loopSummary1?.detail}」；终态「计数：3」+#name 残值 gamma（\${item} 插值实证）；run 计数 ${run1.passedSteps}/${run1.totalSteps}（passedSteps 含块子步）`,
  );

  // —— 场景 2（N2）：branch 块 op=eq 条件插值 → 命中臂 ——
  const case2 = await UitestRepo.createCase({
    userId: PATH_D_UID,
    workspaceId,
    name: "e2e 批7-branch块编辑重放",
    stepsJson: JSON.stringify([
      { kind: "goto", url: pageUrl },
    ] satisfies UitestStep[]),
    configJson: JSON.stringify({ vars: { mode: "edit" } }),
  });
  // 编辑产物：condition left=${mode}（插值）eq edit → 命中 then；两臂各
  // 一 fill 子步（值判别——命中错臂/插值断链终态 expect 皆红）
  const draft2: UitestStep[] = [
    { kind: "goto", url: pageUrl },
    {
      kind: "branch",
      condition: { left: "${mode}", op: "eq", right: "edit" },
      then: [
        {
          kind: "act",
          action: "fill",
          locators: [{ by: "css", selector: "#name" }],
          value: "branch-then",
        },
      ],
      else: [
        {
          kind: "act",
          action: "fill",
          locators: [{ by: "css", selector: "#name" }],
          value: "branch-else",
        },
      ],
    },
    {
      kind: "expect",
      matcher: "value",
      locators: [{ by: "css", selector: "#name" }],
      args: { value: "branch-then" },
    },
  ];
  await saveBlockEdit(case2, draft2);
  const run2 = await replayCase(PATH_D_UID, case2.id);
  if (run2.status !== "passed" || run2.error !== null) {
    fail(
      "路径N branch 重放终态",
      `期望 passed 无 error 实为 ${run2.status}（error=${run2.error ?? "-"}）`,
    );
  }
  // 计数：goto 1 + then 子步 1 + 块摘要 1 + expect 1 = 平铺 4，顶层 3 步
  if (
    run2.totalSteps !== 3 ||
    run2.passedSteps !== 4 ||
    run2.failedSteps !== 0
  ) {
    fail(
      "路径N branch 计数",
      `期望 4/3（goto+then 子步+摘要+expect）实为 ${run2.passedSteps}/${run2.totalSteps}（failed=${run2.failedSteps}）`,
    );
  }
  const rows2 = await prisma.testStepResult.findMany({
    where: { runId: run2.id },
    orderBy: { id: "asc" },
  });
  if (rows2.length !== 4) {
    fail(
      "路径N branch 步行数",
      `期望 4 行实为 ${rows2.length}：${JSON.stringify(rows2.map((r) => [r.stepIndex, r.stepKind, r.status]))}`,
    );
  }
  const branchSummary2 = rows2.find((r) => r.stepKind === "branch");
  if (
    !branchSummary2 ||
    branchSummary2.stepIndex !== 1 ||
    branchSummary2.status !== "passed" ||
    branchSummary2.detail !== "命中 then 分支"
  ) {
    fail(
      "路径N branch 摘要行",
      `期望 stepIndex=1 passed「命中 then 分支」实为 ${JSON.stringify(branchSummary2 ?? null)}`,
    );
  }
  const armFills2 = rows2.filter(
    (r) => r.stepKind === "act" && r.action === "fill",
  );
  if (
    armFills2.length !== 1 ||
    armFills2[0].stepIndex !== 1 ||
    armFills2[0].status !== "passed"
  ) {
    fail(
      "路径N branch 命中臂",
      `期望恰 1 条 then 子步行（else 零执行）实为：${JSON.stringify(armFills2.map((r) => [r.stepIndex, r.status]))}`,
    );
  }
  pass(
    "路径N 场景2 branch块编辑+重放",
    `condition \${mode}==edit（configJson vars 插值）→ 命中 then 臂：#name=branch-then（else 臂值判别）、act 子步行恰 1（else 零执行）、摘要行 stepKind=branch「${branchSummary2?.detail}」；run 计数 ${run2.passedSteps}/${run2.totalSteps}`,
  );
}

// —— 路径 O：PA 批 2 frame 执行面五场景（跨源嵌套两层 iframe） ——

/** PA 批 2 路径 O 的跨源嵌套夹具（两个随机端口，监听都是 127.0.0.1；PA 批 3
 *  Task 9 起中间层走 localhost——与顶层 127.0.0.1 跨站，#nested 再回到
 *  127.0.0.1）：originA 的 /top 嵌 <iframe id="outer"> →
 *  originB 的 /outer 嵌 <iframe id="nested"> → originA 的 /inner（真正的
 *  目标元素）；顶层与中间层各放一组同 id 诱饵。/two 放两个同类 iframe（路径
 *  不唯一场景）。PA 批 3 路径 O「按 ref」另加三组页：/plain（普通框按钮 +
 *  计数 #c）、/ref（顶层嵌 #outer 与两个 /plain——仅 title 的与无属性的
 *  iframe）、/deep1…/deep4 → /deepest（四层嵌套，超出 frame 路径 3 层上限；
 *  /deep1 顶层文档另放一个同名的「最深按钮」诱饵） */
async function startFrameServers(): Promise<{
  originA: string;
  close(): Promise<void>;
}> {
  let portA = 0;
  const serverB = await startPageServer((url) => {
    if (url.split("?")[0] !== "/outer") return htmlPage(FRAME_DECOY_BODY);
    return htmlPage(
      FRAME_DECOY_BODY +
        `<iframe id="nested" src="http://127.0.0.1:${portA}/inner"></iframe>` +
        '<button id="outer-btn" onclick="this.textContent=\'外层已点\'">外层按钮</button>',
    );
  });
  // 中间层走 localhost：与顶层（127.0.0.1）站点不同（跨站）——进 frame、取
  // iframe 元素属性、逐 frame 探测都在跨站 iframe 上走；是否进程外未验证
  // （launch 没覆盖 Playwright 缺省参数，E2E 不断言 frame 是否真被放进进程外
  // iframe）
  const originB = `http://localhost:${serverB.port}`;
  const serverA = await startPageServer((url) => {
    const route = url.split("?")[0];
    if (route === "/inner") return FRAME_INNER_HTML;
    if (route === "/plain") return FRAME_PLAIN_HTML;
    if (route === "/deepest") return FRAME_DEEPEST_HTML;
    const deep = /^\/deep([1-4])$/.exec(route);
    if (deep) {
      // 逐层嵌到 /deepest：l4 的下一层即最里层；顶层文档另放同名诱饵
      // （FRAME_DEEPEST_DECOY）
      const next = deep[1] === "4" ? "deepest" : `deep${Number(deep[1]) + 1}`;
      const decoy = deep[1] === "1" ? FRAME_DEEPEST_DECOY : "";
      return htmlPage(
        `${decoy}<iframe id="l${deep[1]}" src="/${next}"></iframe>`,
      );
    }
    const outer = `<iframe id="outer" src="${originB}/outer"></iframe>`;
    const body = FRAME_DECOY_BODY + '<div id="not-frame">主页面区块</div>';
    if (route === "/top") return htmlPage(body + outer);
    if (route === "/two") {
      return htmlPage(
        body +
          `<iframe class="k" src="${originB}/outer?n=1"></iframe>` +
          `<iframe class="k" src="${originB}/outer?n=2"></iframe>`,
      );
    }
    if (route === "/ref") {
      // 顶层诱饵 + #outer（跨站嵌 #nested）+ 仅 title 的框 + 无属性的框
      return htmlPage(
        FRAME_DECOY_BODY +
          outer +
          '<iframe title="标题框" src="/plain"></iframe>' +
          '<div><iframe src="/plain"></iframe></div>',
      );
    }
    return htmlPage(FRAME_DECOY_BODY);
  });
  portA = serverA.port;
  return {
    originA: `http://127.0.0.1:${portA}`,
    close: async () => {
      await serverB.close().catch(() => {});
      await serverA.close().catch(() => {});
    },
  };
}

const css = (selector: string) => ({ by: "css" as const, selector });
const frameLevel = (selector: string) => [css(selector)];

/** 最里层作用域里的元素（E2E 自读，不经 runner） */
const innerLocator = (page: Page, selector: string) =>
  page
    .locator("#outer")
    .contentFrame()
    .locator("#nested")
    .contentFrame()
    .locator(selector);

const frameText = async (
  locator: ReturnType<typeof innerLocator>,
): Promise<string> => (await locator.innerText()).trim();

/** 场景一：正链——两层与一层 frame 内的点击、填写、断言、等待、取值全
 *  passed；读回框内计数与诱饵计数（不带 frames 的对照在场景二） */
async function runPathOChain(
  page: Page,
  core: CoreModule,
  originA: string,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const frames2 = [frameLevel("#outer"), frameLevel("#nested")];
  const steps: UitestStep[] = [
    { kind: "goto", url: `${originA}/top` },
    {
      kind: "act",
      action: "click",
      locators: [css("#inner-btn")],
      frames: frames2,
    },
    {
      kind: "expect",
      matcher: "text",
      locators: [css("#n")],
      args: { text: "1" },
      frames: frames2,
    },
    {
      kind: "act",
      action: "fill",
      locators: [css("#inner-input")],
      value: "框内输入",
      frames: frames2,
    },
    {
      kind: "expect",
      matcher: "value",
      locators: [css("#inner-input")],
      args: { value: "框内输入" },
      frames: frames2,
    },
    {
      kind: "wait",
      for: "selector",
      locators: [css("#only-frame")],
      frames: frames2,
    },
    {
      kind: "extract",
      name: "框内段落",
      schemaHint: "string",
      locators: [css("#only-frame")],
      frames: frames2,
    },
    {
      kind: "act",
      action: "click",
      locators: [css("#outer-btn")],
      frames: [frameLevel("#outer")],
    },
  ];
  const driver = core.makePlaywrightDriver(page);
  const result = await core.runTestSteps(driver, steps, { assertUrl });
  const summary = JSON.stringify(
    result.outcomes.map((o) => [o.index, o.status, o.detail]),
  );
  if (
    result.status !== "passed" ||
    result.outcomes.some((o) => o.status !== "passed")
  ) {
    fail(
      "路径O frame 执行面",
      `期望全 passed，实为 status=${result.status}：${summary}`,
    );
  }
  const checks: Array<[string, boolean]> = [
    ["框内计数为 1", (await frameText(innerLocator(page, "#n"))) === "1"],
    [
      "框内输入值",
      (await innerLocator(page, "#inner-input").inputValue()) === "框内输入",
    ],
    [
      "取到框内段落",
      String(result.outcomes[6]?.extractValue ?? "").includes("只在最里层"),
    ],
    ["顶层诱饵未被点", (await frameText(page.locator("#n"))) === "诱饵计数"],
    [
      "中间层诱饵未被点",
      (await frameText(page.locator("#outer").contentFrame().locator("#n"))) ===
        "诱饵计数",
    ],
    [
      "外层按钮已点",
      (await frameText(
        page.locator("#outer").contentFrame().locator("#outer-btn"),
      )) === "外层已点",
    ],
  ];
  const failed = checks.filter(([, ok]) => !ok).map(([name]) => name);
  if (failed.length > 0)
    fail("路径O frame 执行面", `读回不符：${failed.join("、")}`);
  pass(
    "路径O frame 执行面",
    "跨源嵌套两层 iframe（中间层走 localhost——跨站）：带 frames 的点击/填写/断言/等待/取值全 passed，框内计数 1、两层诱饵均未被点；extract 取到框内段落",
  );
}

/** 场景二（判别力）：同一动作不带 frames → 点击落到顶层诱饵、随后的断言
 *  失败（旧端或陈旧 dist 剥掉 frames 后，这种正向动作/断言的形态是假红，
 *  不是假绿——只对本场景的正向步骤成立，否定断言等面上的假绿见 spec
 *  §13 第 2 项）；必败断言带 timeoutMs: 300——必败，不必等缺省 30 秒轮询窗 */
async function runPathOBare(
  page: Page,
  core: CoreModule,
  originA: string,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const bare = await core.runTestSteps(
    core.makePlaywrightDriver(page),
    [
      { kind: "goto", url: `${originA}/top` },
      { kind: "act", action: "click", locators: [css("#inner-btn")] },
      {
        kind: "expect",
        matcher: "text",
        locators: [css("#n")],
        args: { text: "1" },
        timeoutMs: 300,
      },
    ],
    { assertUrl },
  );
  const detail = bare.outcomes[2]?.detail ?? "";
  const innerUntouched = (await frameText(innerLocator(page, "#n"))) === "0";
  if (
    bare.status !== "failed" ||
    !detail.includes("诱饵被点") ||
    !innerUntouched
  ) {
    fail(
      "路径O 不带 frames 落到诱饵",
      `期望 status=failed 且 detail 含「诱饵被点」、框内未动，实为 status=${bare.status} detail=${detail} 框内未动=${innerUntouched}`,
    );
  }
  pass(
    "路径O 不带 frames 落到诱饵",
    "同一动作去掉 frames 后点击落到顶层诱饵、断言失败——frames 被剥离时这种正向步骤不会假绿",
  );
}

/** 场景三：路径错误立即失败——不唯一、指向非 iframe（同时带 not: true）。
 *  下方 8 秒闸只对「不唯一」一态有判别力：它的错误若被轮询吞掉，要等满
 *  act 的 10 秒缺省窗才返回。「非 iframe」一态自带 timeoutMs: 300，被吞
 *  也在约 0.3 秒内返回，时间闸拦不住——它靠状态与文案判别（被吞则
 *  passed:false 经 not 反转成 passed，detail 也不含「无法进入」） */
async function runPathOPathErrors(
  page: Page,
  core: CoreModule,
  originA: string,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const driver = core.makePlaywrightDriver(page);
  const startedAt = Date.now();
  const ambiguous = await core.runTestSteps(
    driver,
    [
      { kind: "goto", url: `${originA}/two` },
      {
        kind: "act",
        action: "click",
        locators: [css("#outer-btn")],
        frames: [frameLevel("iframe.k")],
      },
    ],
    { assertUrl },
  );
  const notFrame = await core.runTestSteps(
    driver,
    [
      { kind: "goto", url: `${originA}/top` },
      {
        kind: "expect",
        matcher: "visible",
        locators: [css("#inner-btn")],
        frames: [frameLevel("#not-frame")],
        args: {},
        not: true,
        timeoutMs: 300,
      },
    ],
    { assertUrl },
  );
  const elapsed = Date.now() - startedAt;
  const ambiguousDetail = ambiguous.outcomes[1]?.detail ?? "";
  const notFrameDetail = notFrame.outcomes[1]?.detail ?? "";
  if (
    ambiguous.outcomes[1]?.status !== "failed" ||
    !ambiguousDetail.includes("frame 路径第 1 层命中 2 个元素")
  ) {
    fail(
      "路径O 路径错误立即失败",
      `不唯一：期望 failed 且 detail 含层号与个数，实为 ${JSON.stringify(ambiguous.outcomes[1])}`,
    );
  }
  if (
    notFrame.outcomes[1]?.status !== "failed" ||
    !notFrameDetail.includes("frame 路径第 1 层无法进入") ||
    !notFrameDetail.includes("<iframe> was expected")
  ) {
    fail(
      "路径O 路径错误立即失败",
      `非 iframe：期望 failed 且 detail 含「无法进入」与 Playwright 原因，实为 ${JSON.stringify(notFrame.outcomes[1])}`,
    );
  }
  // 两次 goto 各带 500ms 稳定窗；8 秒闸只对「不唯一」一态有判别力——它的
  // 错误若被轮询吞掉，至少多出 act 的 10 秒缺省窗（「非 iframe」一态自带
  // timeoutMs: 300，被吞也快，拦不住——由上面的状态与文案断言把关）
  if (elapsed >= 8_000) {
    fail(
      "路径O 路径错误立即失败",
      `期望立即失败，实为耗时 ${elapsed}ms（疑似被轮询吞到窗尽）`,
    );
  }
  pass(
    "路径O 路径错误立即失败",
    `不唯一与非 iframe 两态均 failed、detail 带各自的路径错误文案（共耗时 ${elapsed}ms，在 8 秒闸内——该闸只对「不唯一」一态有判别力）；非 iframe 一态带 not: true 仍 failed，未被反转成通过`,
  );
}

/** 场景四：失败步补捕——框内失败的步骤补捕到框内快照（不含主页面与诱饵
 *  文案）；主 frame 失败的步骤照旧补捕主页面 */
async function runPathORecapture(
  page: Page,
  core: CoreModule,
  originA: string,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const driver = core.makePlaywrightDriver(page);
  const frames2 = [frameLevel("#outer"), frameLevel("#nested")];
  const inFrame = await core.runTestSteps(
    driver,
    [
      { kind: "goto", url: `${originA}/top` },
      {
        kind: "expect",
        matcher: "text",
        locators: [css("#n")],
        args: { text: "绝不存在的文案" },
        frames: frames2,
        timeoutMs: 300,
      },
    ],
    { assertUrl },
  );
  const inMain = await core.runTestSteps(
    driver,
    [
      { kind: "goto", url: `${originA}/top` },
      {
        kind: "expect",
        matcher: "text",
        locators: [css("#not-frame")],
        args: { text: "绝不存在的文案" },
        timeoutMs: 300,
      },
    ],
    { assertUrl },
  );
  const ariaIn = inFrame.outcomes[1]?.ariaSnapshot ?? "";
  const ariaMain = inMain.outcomes[1]?.ariaSnapshot ?? "";
  const inFrameOk =
    inFrame.outcomes[1]?.status === "failed" &&
    ariaIn.includes("只在最里层") &&
    !ariaIn.includes("主页面区块") &&
    !ariaIn.includes("诱饵");
  const inMainOk =
    ariaMain.includes("主页面区块") && !ariaMain.includes("只在最里层");
  if (!inFrameOk || !inMainOk) {
    fail(
      "路径O 失败步补捕",
      `框内快照：${JSON.stringify(ariaIn.slice(0, 200))}；主页面快照：${JSON.stringify(ariaMain.slice(0, 200))}`,
    );
  }
  pass(
    "路径O 失败步补捕",
    "带 frames 的失败步补捕到框内快照（含「只在最里层」，不含主页面与诱饵）；无 frames 的失败步照旧补捕主页面",
  );
}

/** 场景五：元素级截图与插值——带 frames 的 screenshot 断言对框内元素取图
 *  并捕获为基线；frames 第 1 层定位链里的 ${变量} 被插值后仍定位到框内
 *  （E2E 只钉第 1 层——各层走同一条插值链路，单测 interpolate.test 覆
 *  盖）。尺寸判别：passed/「已捕获基线」/PNG 魔数对诱饵图同样成立（三层
 *  同 id），「截到的是框内元素」靠基线尺寸=框内 #only-frame 元素框（各允
 *  许 1px）且不是诱饵定框 600×120 来分辨 */
async function runPathOScreenshotAndVars(
  page: Page,
  core: CoreModule,
  originA: string,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const saved: Buffer[] = [];
  const visual = {
    loadBaseline: async () => null,
    saveBaseline: async (_stepIndex: number, png: Buffer) => {
      saved.push(png);
    },
    saveDiff: async () => {},
  };
  const shot = await core.runTestSteps(
    core.makePlaywrightDriver(page),
    [
      { kind: "goto", url: `${originA}/top` },
      {
        kind: "expect",
        matcher: "screenshot",
        locators: [css("#only-frame")],
        frames: [frameLevel("#outer"), frameLevel("#nested")],
        args: {},
      },
      {
        kind: "act",
        action: "click",
        locators: [css("#inner-btn")],
        frames: [frameLevel("${frameSel}"), frameLevel("#nested")],
      },
    ],
    { assertUrl, visual, vars: { frameSel: "#outer" } },
  );
  const first = saved[0];
  if (
    shot.status !== "passed" ||
    shot.outcomes[1]?.detail !== "已捕获基线" ||
    saved.length !== 1 ||
    first === undefined ||
    first.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
  ) {
    fail(
      "路径O 元素级截图与插值",
      `期望 passed、捕获 1 张 PNG 基线，实为 ${JSON.stringify(shot.outcomes.map((o) => [o.index, o.status, o.detail]))} saved=${saved.length}`,
    );
  }
  // 尺寸判别（IHDR 经 core.readPngSize 读——路径 K 同款）：三层同 id 的
  // #only-frame，上方几关对诱饵图同样成立；诱饵是 600×120 定框、框内是
  // 自然尺寸，基线尺寸须等于框内元素框（各允许 1px）且不是 600×120
  const baseline = core.readPngSize(first);
  const innerBox = await innerLocator(page, "#only-frame").boundingBox();
  const innerSize =
    innerBox === null
      ? "无（boundingBox null）"
      : `${innerBox.width}×${innerBox.height}`;
  if (
    innerBox === null ||
    Math.abs(baseline.width - innerBox.width) > 1 ||
    Math.abs(baseline.height - innerBox.height) > 1 ||
    (baseline.width === 600 && baseline.height === 120)
  ) {
    fail(
      "路径O 元素级截图与插值",
      `期望基线尺寸=框内 #only-frame 元素框（宽高各允许 1px 误差）且不是诱饵定框 600×120，实为基线 ${baseline.width}×${baseline.height}、元素框 ${innerSize}`,
    );
  }
  const innerCount = await frameText(innerLocator(page, "#n"));
  if (innerCount !== "1") {
    fail(
      "路径O 元素级截图与插值",
      `期望插值后点击落在框内（框内 #n=1），实为「${innerCount}」`,
    );
  }
  pass(
    "路径O 元素级截图与插值",
    `带 frames 的 screenshot 断言对框内元素取图并捕获基线（PNG ${baseline.width}×${baseline.height}=框内 #only-frame 元素框，非诱饵定框 600×120）；frames 中的 \${frameSel} 插值后点击落在框内`,
  );
}

/** 路径 O：frame 执行面（spec §4/§15）——两个随机端口服务即两个 origin
 *  （中间层走 localhost：跨源、跨站） */
async function runPathO(
  browser: Browser,
  core: CoreModule,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const servers = await startFrameServers();
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await runPathOChain(page, core, servers.originA, assertUrl);
    await runPathOBare(page, core, servers.originA, assertUrl);
    await runPathOPathErrors(page, core, servers.originA, assertUrl);
    await runPathORecapture(page, core, servers.originA, assertUrl);
    await runPathOScreenshotAndVars(page, core, servers.originA, assertUrl);
  } finally {
    await context.close().catch(() => {});
    await servers.close();
  }
}

/** 当前会话页（路径 O「按 ref」与路径 P「按 ref 拖拽」「按 ref 上传」共用
 *  ——PA 批 4b 的上传场景也在用）：uitest_open
 *  重开会话后要现取——旧会话的 page 句柄随旧会话关闭而失效。sessionId 声明
 *  类型 number | null（ToolContext）——null 即无会话页，与 forSession 返回
 *  null 同落失败行（label 取调用场景的断言锚） */
function sessionPageOf(
  ctx: ToolContext,
  host: UitestHost,
  label: string,
): Page {
  const session =
    ctx.sessionId === null ? null : host.forSession(ctx.sessionId);
  if (!session) fail(label, "会话页不存在");
  return session.page as unknown as Page;
}

/** 路径 O「按 ref」的依赖（PA 批 3 Task 9）：借用路径 C 作用域的工具直调
 *  装配——同一份 tools / ctx / stub repo（轨迹与 aria 表挂在 ctx.sessionId 上） */
interface PathORefDeps {
  ctx: ToolContext;
  runTool: (name: string, args: Record<string, unknown>) => Promise<string>;
  actTool: ToolDefinition<Record<string, unknown>>;
  host: UitestHost;
  calls: RepoStubCalls;
}

/** 路径 O「按 ref」场景的断言锚 */
const PATH_O_REF_LABEL = "路径O 按 ref 操作";

/** 快照里「普通框按钮」的 ref（文档序）——容忍按钮名与 ref 之间的其它属性：
 *  被点过的按钮行带焦点标注（`- button "普通框按钮" [active] [ref=…]`），
 *  名后紧跟 `[ref=` 的写法会漏掉点过的那一个、让「第 2 个匹配」错位 */
const PLAIN_BUTTON_REF_RE = /- button "普通框按钮"[^\n]*\[ref=([^\]]+)\]/g;

/**
 * 路径 O「按 ref」场景（PA 批 3 Task 9，spec §15）：真 UitestHost 工具直调
 * （路径 C 同形）在跨站嵌套两层 iframe 上验证会话工具的 frame 感知与按 ref
 * 操作。夹具 /ref 页：顶层诱饵 + #outer（跨站嵌 #nested → 内层按钮）+ 仅
 * title 的 /plain 框 + 无属性的 /plain 框；/deep1 顶层文档另有同名的「最深
 * 按钮」诱饵。函数自己起夹具 server，finally 里关会话（轨迹与 aria 表随
 * close 清空——不影响其后的场景）与 server。
 * 判别要点：三层各有一个同 id 的 #n / 同名按钮，操作落在哪一层靠读回各
 * 层的值分辨；两个 /plain 框同文案，落在哪一个框靠各框自己的计数分辨；
 * 图例是否把每条路径记在对的编号下，靠「ref 的前缀 → 图例路径」逐条比对。
 */
async function runPathORef(deps: PathORefDeps): Promise<void> {
  const { ctx, runTool, actTool, host, calls } = deps;
  /** 场景内断言：不成立即红，detail 带实际值 */
  const check = (what: string, ok: boolean, actual: unknown): void => {
    if (!ok) {
      fail(PATH_O_REF_LABEL, `期望${what}，实为：${JSON.stringify(actual)}`);
    }
  };
  /** 数组断言（deepStrictEqual：长度与逐项都须相等）。失败信息带上期望值
   *  与 deepStrictEqual 给出的差异——只有实为值时看不出差在哪个条目 */
  const checkList = (
    what: string,
    actual: unknown[],
    expected: unknown[],
  ): void => {
    try {
      deepStrictEqual(actual, expected);
    } catch (error) {
      fail(
        PATH_O_REF_LABEL,
        `期望${what}（${JSON.stringify(expected)}），实为：${JSON.stringify(actual)}` +
          (error instanceof Error ? `；${error.message}` : ""),
      );
    }
  };
  /** 当前会话页（取法见 sessionPageOf——重开会话后要重新取） */
  const sessionPage = (): Page => sessionPageOf(ctx, host, PATH_O_REF_LABEL);
  /** ref 的 frame 前缀在图例里对应的路径标签（ref 无前缀、或前缀不在图例里
   *  → undefined） */
  const pathOfRef = (feed: string, ref: string): string | undefined => {
    const prefix = refPrefix(ref);
    return prefix === undefined ? undefined : legendMap(feed).get(prefix);
  };
  const servers = await startFrameServers();
  /** 最里层的两层路径（#outer → #nested）——act/expect/extract/快照共用 */
  const frames2 = [frameLevel("#outer"), frameLevel("#nested")];
  try {
    // 1. 打开 /ref、整页快照
    await runTool("uitest_open", { url: `${servers.originA}/ref` });
    const snap = await runTool("uitest_snapshot", {});
    // 2. 图例：有 id 折 #id（两层各一条）、仅 title 折属性选择器、无属性按
    //    兄弟序折路径（同标签兄弟唯一时只写标签：body > div > iframe）；首个
    //    文档的主页面元素无前缀、不进图例。条目编号严格升序，且各前缀映射
    //    到各自的路径（只比路径集合分不出「记错编号」）
    checkList("图例四条（排序后）", legendPaths(snap).sort(), [
      "#outer",
      "#outer > #nested",
      "body > div > iframe",
      'iframe[title="标题框"]',
    ]);
    check("首拍图例条目编号严格升序", legendAscending(snap), [
      ...legendMap(snap).keys(),
    ]);
    const innerRef = /- button "内层按钮" \[ref=([^\]]+)\]/.exec(snap)?.[1];
    if (!innerRef) {
      fail(
        PATH_O_REF_LABEL,
        `未从快照解析出「内层按钮」的 ref：${snap.slice(0, 300)}`,
      );
    }
    // 首拍里文档序两个「普通框按钮」：第一个在仅 title 的 iframe 里，第二个
    // 在无属性 iframe 里（第 6 步按同一顺序取用）
    const plainRefs = [...snap.matchAll(PLAIN_BUTTON_REF_RE)].map(
      (match) => match[1],
    );
    check("整页快照里恰两个「普通框按钮」", plainRefs.length === 2, plainRefs);
    // 上一行的长度守卫不成立即 fail（抛出）——前两个必在
    check(
      "「内层按钮」ref 的前缀映射到 #outer > #nested",
      pathOfRef(snap, innerRef) === "#outer > #nested",
      { ref: innerRef, legend: lastLine(snap) },
    );
    check(
      '标题框按钮的前缀映射到 iframe[title="标题框"]',
      pathOfRef(snap, plainRefs[0]) === 'iframe[title="标题框"]',
      { ref: plainRefs[0], legend: lastLine(snap) },
    );
    check(
      "无属性框按钮的前缀映射到 body > div > iframe",
      pathOfRef(snap, plainRefs[1]) === "body > div > iframe",
      { ref: plainRefs[1], legend: lastLine(snap) },
    );
    // 3. 按 ref 点「内层按钮」：aria 表条目带探测出的两层路径，动作落在
    //    框内；随后的断言带 frames 读框内 #n（落到任何一层诱饵都不含「1」）
    await runTool("uitest_act", { action: "click", ref: innerRef });
    const expectMsg = await runTool("uitest_expect", {
      matcher: "text",
      args: { text: "1" },
      locators: [css("#n")],
      frames: frames2,
    });
    check(
      "按 ref 点击后带 frames 的断言返回「断言通过」",
      expectMsg === "断言通过",
      expectMsg,
    );
    // 4. 取值三次：框内 #n=1；顶层诱饵（不带 frames）与中间层诱饵（带一层
    //    frames）仍是「诱饵计数」——点击没落到任何一层诱饵上
    const innerCount = await runTool("uitest_extract", {
      description: "框内计数",
      locators: [css("#n")],
      frames: frames2,
    });
    check("框内 #n 为「1」", innerCount === "1", innerCount);
    const topCount = await runTool("uitest_extract", {
      description: "顶层诱饵计数",
      locators: [css("#n")],
    });
    check("顶层诱饵 #n 仍为「诱饵计数」", topCount === "诱饵计数", topCount);
    const midCount = await runTool("uitest_extract", {
      description: "中间层诱饵计数",
      locators: [css("#n")],
      frames: [frameLevel("#outer")],
    });
    check("中间层诱饵 #n 仍为「诱饵计数」", midCount === "诱饵计数", midCount);
    // 5. 带 frames 的定向快照：只取该 frame 的子树（诱饵文案不在），锚点
    //    条目给出该 frame 的路径
    const scoped = await runTool("uitest_snapshot", { frames: frames2 });
    check(
      "带 frames 的定向快照含「内层按钮」",
      scoped.includes("内层按钮"),
      scoped.slice(0, 300),
    );
    check(
      "带 frames 的定向快照不含「诱饵按钮」",
      !scoped.includes("诱饵按钮"),
      scoped.slice(0, 300),
    );
    check(
      "定向快照末行是单条「#outer > #nested」图例",
      /^\[frame 图例\] f\d+=#outer > #nested$/.test(lastLine(scoped)),
      lastLine(scoped),
    );
    // 6. 父文档结构变化下的路径健壮性与唯一性守卫——取无属性 iframe 那条
    //    路径。改动经 page.evaluate 直接做在顶层文档上（不经工具，不重拍）；
    //    两个「普通框按钮」的 ref 取自第 2 步的首拍（长度守卫在那里）
    const plainFrameRef = plainRefs[1];
    // 必是无属性框里的那个（文档序第二个）
    const page = sessionPage();
    // 6a. 父文档插入无关节点（body 开头一个段落，不在 iframe 的路径上）：不
    //     重拍，旧 ref 照常可用——路径折算不含路径之外的节点
    await page.evaluate(() => {
      document.body.insertAdjacentHTML("afterbegin", "<p>插入的段落</p>");
    });
    await runTool("uitest_act", { action: "click", ref: plainFrameRef });
    const plainCountAfterInsert = await runTool("uitest_extract", {
      description: "无属性框计数",
      locators: [css("#c")],
      frames: [[css("body > div > iframe")]],
    });
    check(
      "插入段落后按旧 ref 点击，无属性框内 #c 为「1」",
      plainCountAfterInsert === "1",
      plainCountAfterInsert,
    );
    // 6b. 同层再插一个 iframe：旧路径不再唯一——不重拍、按同一个旧 ref 操作
    //     被明确拒绝（驱动判「命中 2 个元素」，不落到任何一个 frame）。插入
    //     在 page.evaluate 里建元素并等它的 load 事件——紧随其后的重拍里新框
    //     的内容必已就绪，不靠时序
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const host = document.querySelector("div");
          if (host === null) {
            reject(new Error("/ref 页里找不到包着无属性 iframe 的 div"));
            return;
          }
          const frame = document.createElement("iframe");
          frame.src = "/plain";
          // load 可能在 about:blank 的初始文档上先来一次——以框内文档里真有
          // 按钮为准。只判 null：框内元素属于 iframe 自己的 realm，对本窗口的
          // Element 做 instanceof 恒为 false
          const onLoad = (): void => {
            if (frame.contentDocument?.querySelector("#p") == null) {
              return;
            }
            frame.removeEventListener("load", onLoad);
            resolve();
          };
          frame.addEventListener("load", onLoad);
          host.append(frame);
        }),
    );
    const ambiguous = await actTool.execute(ctx, {
      action: "click",
      ref: plainFrameRef,
    });
    check(
      "路径不唯一时按 ref 被拒、message 含「命中 2 个元素」",
      typeof ambiguous !== "string" &&
        ambiguous.message.includes("命中 2 个元素"),
      ambiguous,
    );
    // 6c. 重拍：两个同标签 iframe 的路径折成 nth-of-type(1) / (2)，各自唯一；
    //     文档序第二个「普通框按钮」仍是原来那个框（新插入的排在它之后），
    //     按新 ref 恢复可操作。前缀 → 路径的映射逐条比对：旧 ref 的前缀
    //     （frame 没重载，前缀不变）对到 nth-of-type(1)，新插入框的按钮对到
    //     nth-of-type(2)；图例五条已蕴含第三个「普通框按钮」——恰三个
    const resnap = await runTool("uitest_snapshot", {});
    checkList("重拍后图例五条（排序后）", legendPaths(resnap).sort(), [
      "#outer",
      "#outer > #nested",
      "body > div > iframe:nth-of-type(1)",
      "body > div > iframe:nth-of-type(2)",
      'iframe[title="标题框"]',
    ]);
    check("重拍图例条目编号严格升序", legendAscending(resnap), [
      ...legendMap(resnap).keys(),
    ]);
    check(
      "旧 ref 的前缀映射到 body > div > iframe:nth-of-type(1)",
      pathOfRef(resnap, plainFrameRef) === "body > div > iframe:nth-of-type(1)",
      { ref: plainFrameRef, legend: lastLine(resnap) },
    );
    const resnapRefs = [...resnap.matchAll(PLAIN_BUTTON_REF_RE)].map(
      (match) => match[1],
    );
    check(
      "重拍快照里恰三个「普通框按钮」",
      resnapRefs.length === 3,
      resnapRefs,
    );
    // 上一行的长度守卫不成立即 fail（抛出）——前三个必在
    check(
      "新插入框按钮的前缀映射到 body > div > iframe:nth-of-type(2)",
      pathOfRef(resnap, resnapRefs[2]) === "body > div > iframe:nth-of-type(2)",
      { ref: resnapRefs[2], legend: lastLine(resnap) },
    );
    await runTool("uitest_act", { action: "click", ref: resnapRefs[1] });
    const plainCountAfterResnap = await runTool("uitest_extract", {
      description: "无属性框计数",
      locators: [css("#c")],
      frames: [[css("body > div > iframe:nth-of-type(1)")]],
    });
    check(
      "重拍后点击，原无属性框内 #c 为「2」（被拒的那次没有点到它）",
      plainCountAfterResnap === "2",
      plainCountAfterResnap,
    );
    const newFrameCount = await runTool("uitest_extract", {
      description: "新插入框计数",
      locators: [css("#c")],
      frames: [[css("body > div > iframe:nth-of-type(2)")]],
    });
    check(
      "新插入的框内 #c 仍为「0」（被拒的那次也没有落到它）",
      newFrameCount === "0",
      newFrameCount,
    );
    // 7. 仅 title 的 iframe：路径是属性选择器——按 ref 点第一个「普通框按钮」
    await runTool("uitest_act", { action: "click", ref: resnapRefs[0] });
    const titleCount = await runTool("uitest_extract", {
      description: "标题框计数",
      locators: [css("#c")],
      frames: [[css('iframe[title="标题框"]')]],
    });
    check(
      "按 ref 点击后，仅 title 的框内 #c 为「1」",
      titleCount === "1",
      titleCount,
    );
    // 8. 保存（steps 省略 = 会话轨迹：goto + 按 ref 的 act + 带 frames 的
    //    expect）：验证重放在新开的 /ref 页（没有插入节点）上重放，新旧两种
    //    写法的路径（body > div > iframe 与 …:nth-of-type(1)）各自唯一
    const saveMsg = await runTool("uitest_save_case", {
      name: "嵌套框内按 ref",
    });
    check(
      "保存回喂含「步通过」与「状态 passed」",
      saveMsg.includes("步通过") && saveMsg.includes("状态 passed"),
      saveMsg,
    );
    const saved = calls.createCase.at(-1);
    if (!saved || typeof saved.stepsJson !== "string") {
      fail(
        PATH_O_REF_LABEL,
        `stub repo 未收到带 stepsJson 的 createCase：${JSON.stringify(saved ?? null)}`,
      );
    }
    const savedSteps = JSON.parse(saved.stepsJson) as UitestStep[];
    const firstAct = savedSteps[1];
    if (firstAct?.kind !== "act") {
      fail(
        PATH_O_REF_LABEL,
        `保存后第 2 步期望是 act，实为：${JSON.stringify(savedSteps)}`,
      );
    }
    checkList(
      "保存后第一个 act 步的 locators 是 role button「内层按钮」",
      firstAct.locators,
      [{ by: "role", role: "button", name: "内层按钮" }],
    );
    checkList(
      "保存后第一个 act 步的 frames 是两层 #outer / #nested",
      firstAct.frames ?? [],
      frames2,
    );
    const savedExpect = savedSteps[2];
    if (savedExpect?.kind !== "expect") {
      fail(
        PATH_O_REF_LABEL,
        `保存后第 3 步期望是 expect，实为：${JSON.stringify(savedSteps)}`,
      );
    }
    checkList(
      "保存后 expect 步的 frames 与 act 步相同",
      savedExpect.frames ?? [],
      frames2,
    );
    // 9. 四层嵌套：最深一层超出 frame 路径 3 层上限——图例只到第 3 层，
    //    「最深按钮」的前缀不在图例里（折不出路径的前缀不进图例）；按它的
    //    ref 操作被明确拒绝并给出两条出路（重拍 / 直供），不落到主 frame 去
    //    找——/deep1 顶层文档放了一个同名的「最深按钮」诱饵，被拒之后诱饵
    //    标记未变才是直接证据
    await runTool("uitest_open", { url: `${servers.originA}/deep1` });
    const deepSnap = await runTool("uitest_snapshot", {});
    // 框内那个「最深按钮」带 frame 前缀；顶层诱饵同名、无前缀
    const deepestRef = /- button "最深按钮"[^\n]*\[ref=(f\d+e\d+)\]/.exec(
      deepSnap,
    )?.[1];
    if (!deepestRef) {
      fail(
        PATH_O_REF_LABEL,
        `未从快照解析出框内「最深按钮」的 ref（带 f 前缀）：${deepSnap.slice(0, 300)}`,
      );
    }
    check(
      "四层嵌套：「最深按钮」的前缀不在图例里",
      pathOfRef(deepSnap, deepestRef) === undefined,
      { ref: deepestRef, legend: lastLine(deepSnap) },
    );
    checkList("四层嵌套的图例三条（按编号升序）", legendPaths(deepSnap), [
      "#l1",
      "#l1 > #l2",
      "#l1 > #l2 > #l3",
    ]);
    check("四层嵌套图例条目编号严格升序", legendAscending(deepSnap), [
      ...legendMap(deepSnap).keys(),
    ]);
    const tooDeep = await actTool.execute(ctx, {
      action: "click",
      ref: deepestRef,
    });
    // 会话页重开过（uitest_open 换到了 /deep1）——重新取句柄再读诱饵标记
    const decoyMarker = (
      await sessionPage().locator("#deepest-marker").innerText()
    ).trim();
    check(
      "四层嵌套被拒后顶层同名诱饵未被点（标记未变）",
      decoyMarker === "未点",
      decoyMarker,
    );
    check(
      "四层嵌套按 ref 被拒、message 含「所在 iframe 的路径未能确定」",
      typeof tooDeep !== "string" &&
        tooDeep.message.includes("所在 iframe 的路径未能确定"),
      tooDeep,
    );
    check(
      "拒绝文案给出两条出路（重拍 / 直供）",
      typeof tooDeep !== "string" &&
        tooDeep.message.includes(
          "——请重新 uitest_snapshot，或改用 locators + frames 直供",
        ),
      tooDeep,
    );
    pass(
      PATH_O_REF_LABEL,
      `跨站嵌套两层 iframe（中间层走 localhost）：快照带 frame 图例（${legendPaths(snap).join("；")}），条目编号严格升序、各前缀映射到各自的路径；按 ref 的点击与随后直供带 frames 的断言 / 取值落在框内（框内 #n=「${innerCount}」），顶层与中间层诱饵未被点（仍为「诱饵计数」）；父文档插入无关节点后旧 ref「${plainFrameRef}」照常可用（#c=「${plainCountAfterInsert}」），同层再插一个 iframe 使路径不唯一时按 ref 被明确拒绝、重拍后恢复（#c=「${plainCountAfterResnap}」）；仅 title 的 iframe 折出属性选择器（标题框 #c=「${titleCount}」），无属性的 iframe 按兄弟序折路径（同标签兄弟唯一时只写标签，多出一个同标签兄弟后为 nth-of-type(1) / (2)）；带 frames 的定向快照；保存后步骤带 frames 且验证重放全过（「${saveMsg.split("\n")[1] ?? ""}」）；四层嵌套按 ref 被明确拒绝并给出两条出路（顶层同名诱饵未被点）`,
    );
  } finally {
    await runTool("uitest_close", {}).catch(() => {});
    await servers.close();
  }
}

// —— 路径 P：PA 批 4a 动作面 ——

type StepRun = Awaited<ReturnType<CoreModule["runTestSteps"]>>;

/** 路径 P 的通用断言：整跑与每一步都得 passed，否则带未通过步的 detail 红
 *  （只印 [index, status, detail] 三元组——照 runPathOChain，失败步补捕的
 *  aria 快照不进红行） */
function expectStepsPassed(run: StepRun, label: string, what: string): void {
  const bad = run.outcomes
    .filter((outcome) => outcome.status !== "passed")
    .map((outcome) => [outcome.index, outcome.status, outcome.detail]);
  if (run.status !== "passed" || bad.length > 0) {
    fail(
      label,
      `期望${what}，实为 status=${run.status}；未通过的步：${JSON.stringify(bad)}`,
    );
  }
}

/** 路径 P 的场景内断言：不成立即红，detail 带实际值 */
function expectPathP(
  label: string,
  what: string,
  ok: boolean,
  actual: unknown,
): void {
  if (!ok) {
    fail(label, `期望${what}，实为：${JSON.stringify(actual)}`);
  }
}

/** 路径 P 场景的入参——场景函数一律只收这一个对象（路径 O 的 PathORefDeps
 *  同款收法）；context 供对话框 / 下载 / beforeunload 场景新开页面（见
 *  openOwnPage） */
interface PathPScene {
  page: Page;
  context: BrowserContext;
  core: CoreModule;
  originA: string;
  assertUrl: (url: string) => string | null;
}

/** 路径 P 场景跑一组步骤（路径 A 同形状的直跑）：makePlaywrightDriver +
 *  runTestSteps + assertUrl 只在这一处接线 */
async function runPathPSteps(
  scene: PathPScene,
  steps: UitestStep[],
): Promise<StepRun> {
  return scene.core.runTestSteps(
    scene.core.makePlaywrightDriver(scene.page),
    steps,
    { assertUrl: scene.assertUrl },
  );
}

/** 对话框 / 下载 / beforeunload 四个直跑场景各自新开页面（PA 批 4c；
 *  beforeunload 场景的「第二个 goto 离开」另起一页）：
 *  直跑场景共用一个页面、每次 runPathPSteps 新建驱动——旧驱动的 dialog
 *  监听还挂在页面上，同一个框上两份常驻监听先登记的处置生效（计划期实测：
 *  旧监听按缺省取消、新驱动的 accept 被拒），新场景的对话框会被它抢先处置。
 *  新页面随场景的 context 关闭一并回收 */
async function openOwnPage(scene: PathPScene): Promise<PathPScene> {
  const page = await scene.context.newPage();
  return { ...scene, page };
}

/** 拖拽组（三处同形）：可拖拽的「条目」按钮 + 「回收站」按钮 + 标记 #log。
 *  dragstart 先把标记写成「dragging」——源一被拖就留痕，drop 再写成 mark
 *  （框内拖拽据此判源的作用域：顶层诱饵的标记也必须是原样）。两端都用
 *  button——快照里带 ref、能折成 role 定位 */
const dndGroup = (mark: string): string =>
  '<button id="item" draggable="true" style="width:120px;height:40px">条目</button>' +
  '<button id="bin" style="width:160px;height:40px">回收站</button>' +
  '<span id="log">未拖</span>' +
  "<script>const item=document.getElementById('item');const bin=document.getElementById('bin');" +
  "item.addEventListener('dragstart',e=>{e.dataTransfer.setData('text/plain','item');" +
  "document.getElementById('log').textContent='dragging';});" +
  "bin.addEventListener('dragover',e=>{e.preventDefault();});" +
  "bin.addEventListener('drop',e=>{e.preventDefault();document.getElementById('log').textContent='" +
  mark +
  "';});</script>";

const ACTION_PAGE = htmlPage(
  '<div id="head" style="height:100px;background:#eee">页头</div>' +
    dndGroup("dropped") +
    '<button id="dbl" style="width:120px;height:40px">双击我</button>' +
    '<button id="rc" oncontextmenu="this.textContent=\'右键已点\';return false" style="width:120px;height:40px">右键我</button>' +
    '<label><input type="checkbox" id="cb"> 勾选</label>' +
    '<iframe id="outer" style="width:300px;height:300px" src="/scroller"></iframe>' +
    '<div style="height:2400px"></div>' +
    "<script>document.getElementById('dbl').addEventListener('dblclick',()=>{document.getElementById('dbl').textContent='双击已触发';});</script>",
);
/** 框内滚动夹具：/scroller 顶部是 #top-anchor（hover 它不产生滚动——滚轮
 *  的位移全部落在这个 frame 上）、其下嵌 #nested → /scroller2、底部是
 *  #anchor；/scroller2 顶部是 #anchor */
const SCROLLER_PAGE = htmlPage(
  '<div id="top-anchor" style="height:20px">顶部锚点</div>' +
    '<div style="height:80px"></div>' +
    '<iframe id="nested" style="width:200px;height:150px" src="/scroller2"></iframe>' +
    '<div style="height:3000px"></div>' +
    '<div id="anchor" style="height:20px">锚点</div>',
);
const SCROLLER_INNER_PAGE = htmlPage(
  '<div id="anchor" style="height:20px">锚点</div><div style="height:3000px"></div>',
);
const DND_PAGE = htmlPage(
  dndGroup("dropped:top") +
    '<iframe id="outer" style="width:600px;height:300px" src="/dnd-inner"></iframe>',
);
const DND_INNER_PAGE = htmlPage(dndGroup("dropped:inner"));
/** 晚到的 frame：页面脚本跑起来 1500ms 后才插入 #late——goto 的 500ms 稳定
 *  窗盖不住它，紧随其后解析定位的步骤必然先撞上「frame 还没出现」 */
const LATE_PAGE = htmlPage(
  '<div id="host"></div>' +
    "<script>setTimeout(()=>{const f=document.createElement('iframe');f.id='late';f.src='/late-inner';document.getElementById('host').appendChild(f);},1500);</script>",
);
const LATE_INNER_PAGE = htmlPage('<div id="late-text">晚到的框内文本</div>');
/** 上传夹具的页面脚本（主文档与框内同一份）：每个文件输入的 input / change
 *  事件各写一行 `<输入 id>|<文件名>|<字节数>|<类型>|<字节和>|<文本>`（多个
 *  文件以 ; 相连；文本只对 text/* 类型读出、换行记作 ⏎；字节和 = 各字节之
 *  和——二进制内容靠它判真伪） */
const UPLOAD_REPORT_SCRIPT =
  "document.querySelectorAll('input[type=file]').forEach((inp)=>{const report=async(e)=>{" +
  "const parts=[];for(const f of inp.files){let sum=0;for(const b of new Uint8Array(await f.arrayBuffer()))sum+=b;" +
  "const text=f.type.startsWith('text/')?(await f.text()).replace(/\\n/g,'⏎'):'';" +
  "parts.push([inp.id,f.name,f.size,f.type,sum,text].join('|'));}" +
  "document.getElementById('report').textContent+=parts.join(';')+'\\n';};" +
  "inp.addEventListener('input',report);inp.addEventListener('change',report);});";
/** /upload：#files 藏起来（自定义上传按钮的常见形态——原生输入
 *  display:none）；#single 不带 multiple；#notinput 不是文件输入；#outer →
 *  /upload-inner 里另有一个 #files */
const UPLOAD_PAGE = htmlPage(
  '<input type="file" id="files" multiple style="display:none">' +
    '<input type="file" id="single">' +
    '<div id="notinput">我不是文件输入</div>' +
    '<iframe id="outer" style="width:400px;height:200px" src="/upload-inner"></iframe>' +
    '<pre id="report"></pre>' +
    `<script>${UPLOAD_REPORT_SCRIPT}</script>`,
);
const UPLOAD_INNER_PAGE = htmlPage(
  '<input type="file" id="files" multiple style="display:none"><pre id="report"></pre>' +
    `<script>${UPLOAD_REPORT_SCRIPT}</script>`,
);
/** /upload-ref：文档里唯一的 button 角色就是文件输入（快照行
 *  `button "Choose File"`） */
const UPLOAD_REF_PAGE = htmlPage(
  '<input type="file" id="doc"><pre id="report"></pre>' +
    `<script>${UPLOAD_REPORT_SCRIPT}</script>`,
);
/** PA 批 4c 对话框与下载夹具的页面脚本：log 把结果行追加进 #log；downloadBlob
 *  经 blob + download 属性发起下载（内联处理器里的 URL 是 document.URL，
 *  必须写 window.URL——计划期探针踩过） */
const EVENTS_SCRIPT =
  "function log(s){document.getElementById('log').textContent+=s+String.fromCharCode(10);}" +
  "function downloadBlob(name){var b=new Blob(['a,b'+String.fromCharCode(10)],{type:'text/csv'});" +
  "var a=document.createElement('a');a.href=window.URL.createObjectURL(b);a.download=name;" +
  "document.body.appendChild(a);a.click();}";
/** /events：五个对话框按钮（同步的 confirm / prompt / alert、点击后 600ms
 *  才弹的 confirm）、两个 blob 下载按钮与 #outer → /events-inner（框内另有一个
 *  确认框按钮与自己的 #log） */
const EVENTS_PAGE = htmlPage(
  '<pre id="log"></pre>' +
    "<button id=\"del\" onclick=\"log(confirm('确定删除？')?'confirm:accepted':'confirm:cancelled')\">删除</button>" +
    "<button id=\"ask\" onclick=\"var v=prompt('请输入名称','默认值');log('prompt:'+(v===null?'null':JSON.stringify(v)))\">询问</button>" +
    "<button id=\"info\" onclick=\"alert('只是提示');log('alert:closed')\">提示</button>" +
    "<button id=\"late-del\" onclick=\"setTimeout(function(){log(confirm('迟到的确认')?'late:accepted':'late:cancelled')},600)\">迟到删除</button>" +
    '<button id="export" onclick="downloadBlob(\'report.csv\')">导出</button>' +
    '<button id="export-xlsx" onclick="downloadBlob(\'明细.xlsx\')">导出表格</button>' +
    '<iframe id="outer" style="width:400px;height:200px" src="/events-inner"></iframe>' +
    `<script>${EVENTS_SCRIPT}</script>`,
);
const EVENTS_INNER_PAGE = htmlPage(
  '<pre id="log"></pre>' +
    "<button id=\"frame-del\" onclick=\"log(confirm('框内确认')?'frame:accepted':'frame:cancelled')\">框内删除</button>" +
    `<script>${EVENTS_SCRIPT}</script>`,
);
/** 注册了 beforeunload 处理器的页面：#next 是站内链接 */
const BEFOREUNLOAD_PAGE = htmlPage(
  '<a id="next" href="/bu-next">去下一页</a>' +
    "<script>window.onbeforeunload=function(){return '有未保存的内容';};</script>",
);
const ARRIVED_PAGE = htmlPage('<span id="arrived">下一页</span>');

/** 路径 Q 夹具：主页面（一个同源 iframe、一个跨源 iframe、主文档按钮）、框内页、框内链接的下一页 */
const REC_PAGE = htmlPage(
  '<iframe id="rec-frame" src="/rec-inner" style="width:400px;height:120px"></iframe>' +
    '<iframe id="rec-xframe" style="width:400px;height:120px"></iframe>' +
    '<button id="main-btn">主按钮</button>',
);
const REC_INNER_PAGE = htmlPage(
  '<button id="inner-btn">框内按钮</button> <a id="inner-link" href="/rec-inner-next">框内链接</a>',
);
const REC_NEXT_PAGE = htmlPage('<span id="arrived">到了</span>');
/** 路径 Q 的跨源框页：挂在第二个端口的服务上 */
const REC_CROSS_PAGE = htmlPage('<button id="x-btn">跨源按钮</button>');
/** 路径 R 夹具：九种被录动作各一个控件；#dst 必须 preventDefault dragover 才接得住 HTML5 拖放；
 *  #lnk 是主 frame 同源链接（PA 批 5 终审修复钉双击守卫——点它去回指页 /rec-next） */
const REC_ACTION_PAGE = htmlPage(
  '<input id="cb" type="checkbox" /><input id="r1" type="radio" name="g" /><input id="r2" type="radio" name="g" />' +
    '<button id="main-btn">主按钮</button>' +
    '<div id="dbl" style="width:120px;height:30px;border:1px solid #0a0">双击目标</div>' +
    '<div id="rc" style="width:120px;height:30px;border:1px solid #00a">右键目标</div>' +
    '<div id="src" draggable="true" style="width:80px;height:30px;border:1px solid #c00">拖我</div>' +
    '<div id="dst" style="width:120px;height:40px;border:1px solid #999">放这里</div>' +
    '<input id="files" type="file" multiple />' +
    '<a id="lnk" href="/rec-next">去回指页</a>' +
    "<script>document.getElementById('dst').addEventListener('dragover',function(e){e.preventDefault();});</script>",
);
/** 路径 R 的回指页：#lnk2 双击回 /rec-actions（链接上的双击不上抛 dblclick） */
const REC_LINK_BACK_PAGE = htmlPage(
  '<a id="lnk2" href="/rec-actions">回去</a><span id="back">回指页</span>',
);
/** #rec-frame iframe 的 frame 路径——路径 Q 的同源框内步骤与拾取结果都带它 */
const REC_FRAME_PATH = [[css("#rec-frame")]];
/** 路径 R 期望的九步动作（与 REC_ACTION_PAGE 的控件一一对应） */
const REC_R_ACTIONS = [
  "check",
  "uncheck",
  "check",
  "check",
  "click",
  "dblclick",
  "rightclick",
  "drag",
  "upload",
];
/** 路径 R 期望的九步定位链尾（脚本的 computeChain 对带唯一 id 的元素，链尾
 *  恒是 css #id） */
const REC_R_TAILS = [
  "#cb",
  "#cb",
  "#r1",
  "#r2",
  "#main-btn",
  "#dbl",
  "#rc",
  "#src",
  "#files",
].map(css);
/** 路径 R 期望的上传占位：只留文件名，content 空串 */
const REC_R_UPLOAD_FILES = [
  { name: "rec-a.txt", content: "" },
  { name: "rec-b.csv", content: "" },
];
/** 路径 R 九步之后的主 frame 同源链接两步：各恰录一步 goto（路径相对 originA） */
const REC_R_LINK_PATHS = ["/rec-next", "/rec-actions"];
/** 两次链接操作之间的最小间隔：fold 规则 6 的导航去抖窗是 500ms（同 page
 *  间隔内的异 URL navigate 会被丢掉），人手翻页到再点链接不会这么快——
 *  E2E 补足这个间隔 */
const REC_LINK_GAP_MS = 800;
/** 链接双击之后、stop 之前的静默等待：dblclick 的 binding 载荷比两声
 *  navigate 晚几毫秒到宿主（真浏览器实测 1–10ms），早于它 stop 会把它关在
 *  闸外——收口前留出的余量 */
const REC_LINK_SETTLE_MS = 200;
/** 路径 S 夹具（PA 批 5 补充修复）：一张最简表单——文本框、下拉框、多行文本，
 *  外加一个中性按钮（把焦点从输入框挪走，让失焦的 change 真的发生）。两个文本
 *  控件带 label：页面上有两个以上同类无名控件时，链首的裸 role 提示会命中多个，
 *  驱动取第一个命中的提示而不查唯一，回放报 strict mode violation——存量缺陷，
 *  见复杂度台账 P2-15，不在本路径的覆盖内 */
const REC_FORM_PAGE = htmlPage(
  '<label for="name">姓名</label><input id="name" /><select id="color">' +
    '<option value="a">a 红</option><option value="b">b 蓝</option><option value="c">c 绿</option>' +
    "</select>" +
    '<label for="note">备注</label><textarea id="note"></textarea><button id="inc">加一</button>',
);
/** 路径 S 期望的六步动作（与三个驱动的先后一一对应） */
const REC_S_ACTIONS = ["click", "fill", "click", "select", "click", "fill"];
/** 路径 S 期望的六步定位链尾 */
const REC_S_TAILS = ["#name", "#name", "#inc", "#color", "#note", "#note"].map(
  css,
);
/** 路径 S 期望的三个带值步的 value（select 步是选中项的 value、不是选项文案） */
const REC_S_VALUES = ["天枢录制", "b", "备注"];
/** 路径 S 回放后表单三个控件的值（与录制时一致） */
const REC_S_FORM_VALUES = { name: "天枢录制", color: "b", note: "备注" };
/** Tab 失焦之后、stop 之前的静默等待：守卫缺失时 Tab 失焦多出的 act select 要经
 *  binding 回环才到宿主，早于它 stop 会把它关在闸外——收口断言前留出的余量 */
const REC_S_TAB_SETTLE_MS = 300;
/** 路径 Q 的 startPick 限时：页面上挂着不应答的 iframe 时，修复前 startPick
 *  会被未提交文档的 frame 挂住不返回；跳过这种 frame 后应在毫秒级返回（上限
 *  不取更紧的值，免得吃机器负载）——超时即红，不陪它挂 */
const REC_PICK_BUDGET_MS = 3_000;

/** 路径 P / Q / R / S 夹具路由表（请求路径 → 页面；query 不参与匹配） */
const ACTION_PAGES: Record<string, string> = {
  "/actions": ACTION_PAGE,
  "/scroller": SCROLLER_PAGE,
  "/scroller2": SCROLLER_INNER_PAGE,
  "/dnd": DND_PAGE,
  "/dnd-inner": DND_INNER_PAGE,
  "/late": LATE_PAGE,
  "/late-inner": LATE_INNER_PAGE,
  "/upload": UPLOAD_PAGE,
  "/upload-inner": UPLOAD_INNER_PAGE,
  "/upload-ref": UPLOAD_REF_PAGE,
  "/events": EVENTS_PAGE,
  "/events-inner": EVENTS_INNER_PAGE,
  "/bu": BEFOREUNLOAD_PAGE,
  "/bu-next": ARRIVED_PAGE,
  "/rec": REC_PAGE,
  "/rec-inner": REC_INNER_PAGE,
  "/rec-inner-next": REC_NEXT_PAGE,
  "/rec-actions": REC_ACTION_PAGE,
  "/rec-next": REC_LINK_BACK_PAGE,
  "/rec-form": REC_FORM_PAGE,
};

/** 路径 P 夹具服务（单 origin，frame 同源；跨站 frame 的执行面已由路径 O
 *  覆盖）；路径 Q / R / S 的录制夹具挂在同一张路由表上，各自自起一份 */
async function startActionServers(): Promise<{
  originA: string;
  close(): Promise<void>;
}> {
  const server = await startPageServer(
    (url) => ACTION_PAGES[url.split("?")[0]] ?? htmlPage("x"),
  );
  return {
    originA: `http://127.0.0.1:${server.port}`,
    close: () => server.close(),
  };
}

/** 「拖拽/双击/右键」goto 之后的六步——整表放进构建函数会超 20 行，故提成
 *  常量；goto 取 originA，由 actionSteps 拼 */
const ACTION_BODY_STEPS: UitestStep[] = [
  {
    kind: "act",
    action: "drag",
    locators: [css("#item")],
    to: [css("#bin")],
  },
  { kind: "act", action: "dblclick", locators: [css("#dbl")] },
  { kind: "act", action: "rightclick", locators: [css("#rc")] },
  {
    kind: "expect",
    matcher: "text",
    locators: [css("#log")],
    args: { text: "dropped" },
  },
  {
    kind: "expect",
    matcher: "text",
    locators: [css("#dbl")],
    args: { text: "双击已触发" },
  },
  {
    kind: "expect",
    matcher: "text",
    locators: [css("#rc")],
    args: { text: "右键已点" },
  },
];

const actionSteps = (originA: string): UitestStep[] => [
  { kind: "goto", url: `${originA}/actions` },
  ...ACTION_BODY_STEPS,
];

async function runPathPActions(scene: PathPScene): Promise<void> {
  const label = "路径P 拖拽/双击/右键";
  const run = await runPathPSteps(scene, actionSteps(scene.originA));
  expectStepsPassed(run, label, "七步全 passed");
  pass(
    label,
    "HTML5 拖放、双击、右键三个标记只有对应事件才会出现（普通 click 拿不到）",
  );
}

const checkSteps = (originA: string): UitestStep[] => [
  { kind: "goto", url: `${originA}/actions` },
  { kind: "act", action: "check", locators: [css("#cb")] },
  { kind: "act", action: "check", locators: [css("#cb")] },
  { kind: "expect", matcher: "checked", locators: [css("#cb")], args: {} },
  { kind: "act", action: "uncheck", locators: [css("#cb")] },
  { kind: "act", action: "uncheck", locators: [css("#cb")] },
  {
    kind: "expect",
    matcher: "checked",
    locators: [css("#cb")],
    args: {},
    not: true,
  },
];

/** 勾选 / 取消勾选幂等：两次 check、两次 uncheck 之后状态仍是预期值 */
async function runPathPCheck(scene: PathPScene): Promise<void> {
  const label = "路径P 勾选幂等";
  const run = await runPathPSteps(scene, checkSteps(scene.originA));
  expectStepsPassed(run, label, "七步全 passed");
  pass(
    label,
    "check / uncheck 各连做两次仍落在目标态（映射成 click 会翻回去）",
  );
}

// —— 路径 P 上传面（PA 批 4b Task 9）：⑪ 上传、⑫ 上传被拒 ——

/** 上传断言用的期望行：与夹具页面脚本的写法逐项对应 */
const byteSum = (bytes: Buffer): number =>
  bytes.reduce((sum, byte) => sum + byte, 0);
const uploadReportLine = (
  id: string,
  name: string,
  type: string,
  text: string,
): string =>
  `${id}|${name}|${Buffer.byteLength(text)}|${type}|${byteSum(Buffer.from(text))}|${text.replace(/\n/g, "⏎")}`;
const UPLOAD_CSV = "x,y\n1,2\n";
const UPLOAD_PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** ⑪ 上传的六步正文（goto 由 uploadSteps 拼，合成七步）：隐藏输入收文本 +
 *  base64 → 断言读回；带 frames 的上传落在框内 → 断言框内读回；主文档
 *  未被碰 */
const UPLOAD_BODY_STEPS = (pngB64: string): UitestStep[] => [
  {
    kind: "act",
    action: "upload",
    locators: [css("#files")],
    files: [
      { name: "a.csv", mimeType: "text/csv", content: UPLOAD_CSV },
      { name: "p.png", content: pngB64, contentBase64: true },
    ],
  },
  {
    kind: "expect",
    matcher: "text",
    locators: [css("#report")],
    args: {
      text: uploadReportLine("files", "a.csv", "text/csv", UPLOAD_CSV),
    },
  },
  {
    kind: "expect",
    matcher: "text",
    locators: [css("#report")],
    args: {
      text: `files|p.png|${UPLOAD_PNG.length}|image/png|${byteSum(UPLOAD_PNG)}|`,
    },
  },
  {
    kind: "act",
    action: "upload",
    locators: [css("#files")],
    frames: [frameLevel("#outer")],
    files: [{ name: "f1.txt", mimeType: "text/plain", content: "frame one" }],
  },
  {
    kind: "expect",
    matcher: "text",
    locators: [css("#report")],
    frames: [frameLevel("#outer")],
    args: {
      text: uploadReportLine("files", "f1.txt", "text/plain", "frame one"),
    },
  },
  {
    kind: "expect",
    matcher: "text",
    locators: [css("#report")],
    args: { text: "f1.txt" },
    not: true,
  },
];
const uploadSteps = (originA: string): UitestStep[] => [
  { kind: "goto", url: `${originA}/upload` },
  ...UPLOAD_BODY_STEPS(UPLOAD_PNG.toString("base64")),
];

async function runPathPUpload(scene: PathPScene): Promise<void> {
  const label = "路径P 上传";
  const run = await runPathPSteps(scene, uploadSteps(scene.originA));
  expectStepsPassed(run, label, "七步全 passed");
  pass(
    label,
    "隐藏的文件输入照常可传：文本与 base64 各一个（文件名、字节数、类型、字节和、文本逐项读回）；带 frames 的上传落在框内，主文档的输入没被碰",
  );
}

/** ⑫ 上传被拒的通用核对：整跑 failed、第 2 步 failed 且 detail 含期望文案、
 *  页面上没有文件被传入 */
async function expectUploadRejected(
  scene: PathPScene,
  label: string,
  step: UitestStep,
  detail: string,
): Promise<void> {
  const run = await runPathPSteps(scene, [
    { kind: "goto", url: `${scene.originA}/upload` },
    step,
  ]);
  const failed = run.outcomes[1];
  const report = await scene.page.locator("#report").innerText();
  if (
    run.status !== "failed" ||
    failed?.status !== "failed" ||
    !(failed.detail ?? "").includes(detail) ||
    report !== ""
  ) {
    fail(
      label,
      `期望第 2 步 failed、detail 含「${detail}」、页面无文件传入，实为 ${JSON.stringify([run.status, failed?.status, failed?.detail ?? null, report])}`,
    );
  }
}

/** ⑫ 被拒的三种上传与期望的 detail 片段：不带 multiple 的输入收到两个文件、
 *  定位到的不是文件输入（两者由 Playwright 拒绝，文件没进页面）；文件内容
 *  为空（驱动的快速失败——录制占位没补，触达页面前就抛） */
const UPLOAD_REJECTED: Array<[UitestStep, string]> = [
  [
    {
      kind: "act",
      action: "upload",
      locators: [css("#single")],
      files: [
        { name: "a.txt", content: "A" },
        { name: "b.txt", content: "B" },
      ],
    },
    "Non-multiple file input",
  ],
  [
    {
      kind: "act",
      action: "upload",
      locators: [css("#notinput")],
      files: [{ name: "a.txt", content: "A" }],
    },
    "Node is not an HTMLInputElement",
  ],
  [
    {
      kind: "act",
      action: "upload",
      locators: [css("#files")],
      files: [{ name: "empty.txt", content: "" }],
    },
    "内容为空",
  ],
];

async function runPathPUploadRejected(scene: PathPScene): Promise<void> {
  const label = "路径P 上传被拒";
  for (const [step, detail] of UPLOAD_REJECTED) {
    await expectUploadRejected(scene, label, step, detail);
  }
  pass(
    label,
    "不带 multiple 的输入收到两个文件 / 定位到的不是文件输入 / 内容为空：整步 failed，detail 指名原因，页面上没有文件被传入",
  );
}

const dragMissSteps = (originA: string): UitestStep[] => [
  { kind: "goto", url: `${originA}/actions` },
  {
    kind: "act",
    action: "drag",
    locators: [css("#item")],
    to: [css("#nope")],
  },
];

/** 「拖拽目标缺失」的拒绝断言：整跑与拖拽步都 failed，detail 指名是拖拽
 *  目标没找到（actual 带整跑 status——它同样参与判断） */
function expectDragMissRejection(label: string, run: StepRun): void {
  const outcome = run.outcomes[1];
  expectPathP(
    label,
    "整跑 failed、拖拽步 failed",
    run.status === "failed" && outcome?.status === "failed",
    { status: run.status, outcome: outcome ?? null },
  );
  expectPathP(
    label,
    "detail 指名是拖拽目标未命中",
    (outcome?.detail ?? "").startsWith("拖拽目标定位链未命中"),
    outcome?.detail,
  );
}

/** 「拖拽目标缺失」的耗时断言：等满缺省定位窗才拒绝 */
function expectDragMissElapsed(label: string, startedAt: number): void {
  const elapsed = Date.now() - startedAt;
  expectPathP(
    label,
    "等满缺省 10 秒定位窗才拒绝（不是立刻失败，也不是拖到 runner 的 30 秒限时）",
    elapsed >= 9_000 && elapsed < 30_000,
    elapsed,
  );
}

/** 源在、目标不在：等满缺省定位窗才拒绝，窗尽文案指名是拖拽目标没找到。
 *  步骤不带 timeoutMs——带显式 timeoutMs 时驱动的窗尽拒绝与 runner 的同界
 *  限时同刻到期，文案被「步骤超时」抢先（存量行为，见复杂度预算台账） */
async function runPathPDragMiss(scene: PathPScene): Promise<void> {
  const label = "路径P 拖拽目标缺失";
  const startedAt = Date.now();
  const run = await runPathPSteps(scene, dragMissSteps(scene.originA));
  expectDragMissRejection(label, run);
  expectDragMissElapsed(label, startedAt);
  pass(
    label,
    "源在、目标不在：等满缺省 10 秒定位窗才拒绝，窗尽文案指名「拖拽目标定位链未命中」",
  );
}

const frameDragSteps = (originA: string): UitestStep[] => [
  { kind: "goto", url: `${originA}/dnd` },
  {
    kind: "act",
    action: "drag",
    locators: [css("#item")],
    to: [css("#bin")],
    frames: [frameLevel("#outer")],
  },
  {
    kind: "expect",
    matcher: "text",
    locators: [css("#log")],
    frames: [frameLevel("#outer")],
    args: { text: "dropped:inner" },
  },
];

async function runPathPFrameDrag(scene: PathPScene): Promise<void> {
  const label = "路径P 框内拖拽";
  const run = await runPathPSteps(scene, frameDragSteps(scene.originA));
  expectStepsPassed(run, label, "三步全 passed");
  const topLog = await scene.page.locator("#log").innerText();
  expectPathP(label, "顶层同 id 的诱饵没被拖", topLog === "未拖", topLog);
  pass(
    label,
    "源与目标在同一个 frame 内解析（#outer → /dnd-inner）；顶层同 id 的 #item / #bin / #log 原样未动",
  );
}

/** 限时轮询等异步条件成立——mouse.wheel 返回的瞬间读 scrollY 可能还是旧值
 *  （实测约一帧后才更新），位置类断言一律先等条件 */
async function waitUntil(
  cond: () => Promise<boolean>,
  timeoutMs: number,
  label: string,
  what: string,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await cond()) return;
    if (Date.now() > deadline) {
      fail(label, `${what}（${timeoutMs}ms 内未达成）`);
    }
    await new Promise((tick) => setTimeout(tick, 25));
  }
}

const mainScrollY = (page: Page): Promise<number> =>
  page.evaluate(() => window.scrollY);
/** contentFrame() 给的是 FrameLocator（没有 evaluate）——经该 frame 里的
 *  元素求值 */
const frameScrollY = (frame: FrameLocator): Promise<number> =>
  frame.locator("body").evaluate(() => window.scrollY);

/** 滚动夹具的两层框：#outer → /scroller、其内 #nested → /scroller2（取值
 *  函数——每次调用现取 FrameLocator） */
const outerFrame = (page: Page): FrameLocator =>
  page.locator("#outer").contentFrame();
const nestedFrame = (page: Page): FrameLocator =>
  outerFrame(page).locator("#nested").contentFrame();

/** 场景自己导航到 /actions 并等两层滚动夹具就位（内层框要等外层框的文档
 *  加载后才插入） */
async function openScrollFixture(scene: PathPScene): Promise<void> {
  await scene.page.goto(`${scene.originA}/actions`);
  await waitUntil(
    async () =>
      (await outerFrame(scene.page).locator("#top-anchor").count()) === 1 &&
      (await nestedFrame(scene.page).locator("#anchor").count()) === 1,
    3000,
    "路径P frame 内滚动",
    "两层 frame 加载完成",
  );
}

/** 对照组取证：不 hover 时 page.mouse.wheel 滚的是指针所在的文档——指针
 *  位置跨导航保留，显式移到主页面上再滚轮，滚的是主页面 */
async function expectWheelScrollsMainPage(
  scene: PathPScene,
  label: string,
): Promise<void> {
  await scene.page.goto(`${scene.originA}/actions`);
  // 指针位置跨导航保留——显式移到主页面的 #head 上
  await scene.page.mouse.move(640, 10);
  await scene.page.mouse.wheel(0, 300);
  await waitUntil(
    async () => (await mainScrollY(scene.page)) >= 300,
    2000,
    label,
    "指针在主页面上时滚轮滚主页面（对照组）",
  );
}

/** 框内落点断言（一层 / 两层共用）：先等 frameOf 给的框 scrollY 到位
 *  （mouse.wheel 返回的瞬间读数可能晚一帧），再钉位移恰为步骤的 value——
 *  驱动丢了 value、回落缺省 400 时下界断言照常成立，这一条才红。what 是
 *  「滚轮落在…框内」的断言锚文案 */
async function expectFrameScrolled(
  scene: PathPScene,
  frameOf: (page: Page) => FrameLocator,
  value: number,
  label: string,
  what: string,
): Promise<void> {
  const read = () => frameScrollY(frameOf(scene.page));
  await waitUntil(async () => (await read()) >= value, 2000, label, what);
  expectPathP(
    label,
    `滚轮位移恰为 ${value}（步骤的 value）`,
    (await read()) === value,
    await read(),
  );
}

/** 主页面没被滚：scrollY 与滚前读数相同 */
async function expectMainStill(
  scene: PathPScene,
  label: string,
  mainBefore: number,
): Promise<void> {
  expectPathP(
    label,
    "主页面没被滚",
    (await mainScrollY(scene.page)) === mainBefore,
    await mainScrollY(scene.page),
  );
}

/** 外层框与主页面没被滚：外层框 scrollY 为 0、主页面与滚前读数相同 */
async function expectOuterAndMainStill(
  scene: PathPScene,
  label: string,
  mainBefore: number,
): Promise<void> {
  expectPathP(
    label,
    "外层框与主页面没被滚",
    (await frameScrollY(outerFrame(scene.page))) === 0 &&
      (await mainScrollY(scene.page)) === mainBefore,
    [await frameScrollY(outerFrame(scene.page)), await mainScrollY(scene.page)],
  );
}

/** 「frame 内滚动」的滚动步（runner 不要求首步是 goto——滚动步直接在场景
 *  已导航好的页面上跑）：value 是滚动像素量 */
const FRAME_SCROLL_ONE_STEPS: UitestStep[] = [
  {
    kind: "act",
    action: "scroll",
    locators: [css("#top-anchor")],
    frames: [frameLevel("#outer")],
    value: "300",
  },
];
const FRAME_SCROLL_TWO_STEPS: UitestStep[] = [
  {
    kind: "act",
    action: "scroll",
    locators: [css("#anchor")],
    frames: [frameLevel("#outer"), frameLevel("#nested")],
    value: "250",
  },
];

/** frame 内滚动一层（先取证，再被测）：对照组见 expectWheelScrollsMainPage，
 *  被测段经 runner 跑带 frames 的 scroll 步 */
async function runPathPFrameScrollOne(scene: PathPScene): Promise<void> {
  const one = "路径P frame 内滚动（一层）";
  await expectWheelScrollsMainPage(scene, one);
  await openScrollFixture(scene);
  const mainBefore = await mainScrollY(scene.page);
  const run = await runPathPSteps(scene, FRAME_SCROLL_ONE_STEPS);
  expectStepsPassed(run, one, "带 frames 的 scroll 步 passed");
  await expectFrameScrolled(scene, outerFrame, 300, one, "滚轮落在外层框内");
  await expectMainStill(scene, one, mainBefore);
  pass(
    one,
    "指针原本停在主页面上；hover 框内 #top-anchor 后滚轮滚的是外层框（300），主页面不动",
  );
}

/** frame 内滚动两层：经 runner 跑带两层 frames 的 scroll 步。没有对照组——
 *  起跑时的指针位置是从一层场景继承的：停在一层场景 hover 过的外层框
 *  #top-anchor 上（指针位置跨导航保留），靠被测的 hover 才进内层框；重排
 *  两个场景时别当成可独立成立 */
async function runPathPFrameScrollTwo(scene: PathPScene): Promise<void> {
  const two = "路径P frame 内滚动（两层）";
  await openScrollFixture(scene);
  const mainBefore = await mainScrollY(scene.page);
  const run = await runPathPSteps(scene, FRAME_SCROLL_TWO_STEPS);
  expectStepsPassed(run, two, "两层 frames 的 scroll 步 passed");
  await expectFrameScrolled(scene, nestedFrame, 250, two, "滚轮落在内层框内");
  await expectOuterAndMainStill(scene, two, mainBefore);
  pass(
    two,
    "两层 frames：hover 内层框 #anchor 后滚轮滚的是内层框（250），外层与主页面不动",
  );
}

/** frame 内滚动两层场景（PA 批 4a，台账 P2-6）：先取证「指针停在主页面上时
 *  滚轮滚的是主页面」，再经 runner 验证带 frames 的 scroll 滚在该 frame
 *  内、主页面与外层不动。runner 不要求首步是 goto——滚动步直接在当前页上跑 */
async function runPathPFrameScroll(scene: PathPScene): Promise<void> {
  await runPathPFrameScrollOne(scene);
  await runPathPFrameScrollTwo(scene);
}

const lateExtractSteps = (originA: string): UitestStep[] => [
  { kind: "goto", url: `${originA}/late` },
  {
    kind: "extract",
    name: "lateText",
    schemaHint: "string",
    locators: [css("#late-text")],
    frames: [frameLevel("#late")],
  },
];

/** 耗时下界断言：「等窗等到了」的时间证据（整跑耗时 / 取图耗时） */
function expectElapsedAtLeast(
  label: string,
  startedAt: number,
  minMs: number,
  what: string,
): void {
  const elapsed = Date.now() - startedAt;
  expectPathP(label, what, elapsed >= minMs, elapsed);
}

/** 取值断言：两步全 passed 且取到框内文本 */
function expectLateExtracted(label: string, run: StepRun): void {
  expectStepsPassed(
    run,
    label,
    "两步全 passed（改前第 2 步即时失败「定位链未命中」）",
  );
  expectPathP(
    label,
    "取到框内文本",
    run.outcomes[1]?.extractValue === "晚到的框内文本",
    run.outcomes[1]?.extractValue,
  );
}

/** 晚到的 frame ①取值：goto 的稳定窗过去时 frame 还没插入——取值在窗内
 *  等到它并取到值 */
async function runPathPLateExtract(scene: PathPScene): Promise<void> {
  const extractLabel = "路径P 晚到的 frame：extract 等窗取到值";
  const startedAt = Date.now();
  const run = await runPathPSteps(scene, lateExtractSteps(scene.originA));
  expectLateExtracted(extractLabel, run);
  expectElapsedAtLeast(
    extractLabel,
    startedAt,
    1400,
    "整跑耗时 ≥ 1400ms（frame 由页面脚本 1500ms 后才插入，实测约 1860ms）",
  );
  pass(
    extractLabel,
    "goto 的 500ms 稳定窗过去时 frame 还没插入——取值在窗内等到它并取到值",
  );
}

/** 元素级截图的取图结果：png 与 error 恰一个在场 */
interface LateShot {
  png?: Buffer | undefined;
  error?: unknown;
}

/** 请求元素级截图（不经 runner——runPathPSteps 之外唯一直接建驱动处）：
 *  驱动的直接抛错转成场景断言，别让异常冲出场景函数 */
async function takeLateScreenshot(scene: PathPScene): Promise<LateShot> {
  try {
    const png = await scene.core.makePlaywrightDriver(scene.page)
      .locatorScreenshot!([css("#late-text")], [frameLevel("#late")]);
    return { png };
  } catch (error) {
    return { error };
  }
}

/** 元素级截图断言：拿到图（不抛错）且带 PNG 文件头 */
function expectLateShot(label: string, shot: LateShot): void {
  expectPathP(
    label,
    "拿到元素级截图（不抛错）",
    shot.png !== undefined,
    shot.error instanceof Error ? shot.error.message : shot.error,
  );
  expectPathP(
    label,
    "PNG 文件头 89504e47",
    shot.png !== undefined && isPng(shot.png),
    shot.png?.subarray(0, 8).toString("hex"),
  );
}

/** 晚到的 frame ②元素级截图：在窗内等到框内元素后截到 PNG */
async function runPathPLateScreenshot(scene: PathPScene): Promise<void> {
  const shotLabel = "路径P 晚到的 frame：元素级截图等窗";
  await scene.page.goto(`${scene.originA}/late`);
  const shotAt = Date.now();
  const shot = await takeLateScreenshot(scene);
  expectLateShot(shotLabel, shot);
  expectElapsedAtLeast(
    shotLabel,
    shotAt,
    1200,
    "等到 frame 出现才截（≥ 1200ms）",
  );
  pass(shotLabel, "goto 一返回就请求元素级截图——在窗内等到框内元素后截到 PNG");
}

const lateAriaSteps = (originA: string): UitestStep[] => [
  { kind: "goto", url: `${originA}/late` },
  {
    kind: "expect",
    matcher: "visible",
    locators: [css("#late-text")],
    frames: [frameLevel("#late")],
    args: {},
    timeoutMs: 300,
  },
];

/** 失败步补捕断言：断言步 failed，补捕的快照来自框内 */
function expectLateCaptured(label: string, run: StepRun): void {
  expectPathP(
    label,
    "断言步 failed（300ms 窗内 frame 还没出现）",
    run.status === "failed" && run.outcomes[1]?.status === "failed",
    run.outcomes[1]?.status,
  );
  const captured = run.outcomes[1]?.ariaSnapshot ?? "";
  expectPathP(
    label,
    "补捕的快照来自框内",
    captured.includes("晚到的框内文本"),
    captured.slice(0, 200),
  );
}

/** 晚到的 frame ③失败步补捕：断言步 300ms 即失败，随后的补捕在 2 秒窗内
 *  等到 frame */
async function runPathPLateCapture(scene: PathPScene): Promise<void> {
  const ariaLabel = "路径P 晚到的 frame：失败步补捕等到框内快照";
  const ariaRun = await runPathPSteps(scene, lateAriaSteps(scene.originA));
  expectLateCaptured(ariaLabel, ariaRun);
  pass(
    ariaLabel,
    "断言步 300ms 即失败，随后的补捕在 2 秒窗内等到 frame——快照含框内文案（改前降级为无快照）",
  );
}

/** 晚到的 frame 三场景（PA 批 4a，台账 P2-5）：取值 / 元素级截图 / 失败步
 *  补捕在 frame 路径「还没出现」时等窗，而不是立即失败 */
async function runPathPLateFrame(scene: PathPScene): Promise<void> {
  await runPathPLateExtract(scene);
  await runPathPLateScreenshot(scene);
  await runPathPLateCapture(scene);
}

// —— 路径 P 对话框与下载面（PA 批 4c Task 8）：⑭ 对话框、⑮ 对话框缺省取消、
// ⑯ 下载断言、⑰ beforeunload 不挡跳转——四个直跑场景各自新开页面（见
// openOwnPage）；第十八个场景「对话框与下载的会话工具」借路径 C 的工具直调
// 装配，见 runPathPEventsTools ——

/** 页面 #log 的全文断言（PA 批 4c 对话框场景的读回面：<pre> 每行以换行
 *  结尾，innerText 保留末尾换行——与计划期预核同一种读法） */
async function expectLogText(
  label: string,
  page: Page,
  expected: string,
  what: string,
): Promise<void> {
  const log = await page.locator("#log").innerText();
  expectPathP(label, what, log === expected, log);
}

/** 通过步不挂对话框提示：indexes 指名的步 detail 都是 undefined（带策略
 *  处置的、被接受的 beforeunload 都不出提示——只有被缺省取消的才挂） */
function expectNoDialogNote(
  label: string,
  run: StepRun,
  indexes: number[],
  what: string,
): void {
  const details = indexes.map((index) => run.outcomes[index]?.detail);
  expectPathP(
    label,
    what,
    details.every((detail) => detail === undefined),
    details,
  );
}

/** 被缺省取消的对话框在通过步 detail / act 回喂里的提示文案（与 core
 *  page-events 的 describeDismissedDialogs 逐字对应） */
const DIALOG_DISMISSED_NOTE =
  "出现对话框并已取消（未指定 dialog）：confirm「确定删除？」";

/** ⑭ 对话框的十三步正文（goto 由 DIALOG_STEPS 拼，合成十四步）：同步弹出的
 *  confirm / prompt / alert 各按步的 dialog 处置后断言读回（prompt 接受得
 *  空串）；三个 expect dialog 在运行期缓冲里命中；框内弹出的确认框经顶层
 *  监听同样按步处置；点击后 600ms 才弹的确认框落在留驻窗里 */
const DIALOG_BODY_STEPS: UitestStep[] = [
  { kind: "act", action: "click", locators: [css("#del")], dialog: "accept" },
  {
    kind: "expect",
    matcher: "text",
    locators: [css("#log")],
    args: { text: "confirm:accepted" },
  },
  { kind: "act", action: "click", locators: [css("#ask")], dialog: "accept" },
  {
    kind: "expect",
    matcher: "text",
    locators: [css("#log")],
    args: { text: 'prompt:""' },
  },
  { kind: "act", action: "click", locators: [css("#info")], dialog: "dismiss" },
  {
    kind: "expect",
    matcher: "text",
    locators: [css("#log")],
    args: { text: "alert:closed" },
  },
  { kind: "expect", matcher: "dialog", args: { text: "确定删除？" } },
  { kind: "expect", matcher: "dialog", args: { text: "请输入名称" } },
  {
    kind: "act",
    action: "click",
    locators: [css("#frame-del")],
    frames: [frameLevel("#outer")],
    dialog: "accept",
  },
  {
    kind: "expect",
    matcher: "text",
    locators: [css("#log")],
    frames: [frameLevel("#outer")],
    args: { text: "frame:accepted" },
  },
  {
    kind: "act",
    action: "click",
    locators: [css("#late-del")],
    dialog: "accept",
  },
  {
    kind: "expect",
    matcher: "text",
    locators: [css("#log")],
    args: { text: "late:accepted" },
  },
  { kind: "expect", matcher: "dialog", args: { text: "迟到的确认" } },
];
const DIALOG_STEPS = (originA: string): UitestStep[] => [
  { kind: "goto", url: `${originA}/events` },
  ...DIALOG_BODY_STEPS,
];

/** ⑭ 对话框：/events 上 confirm / prompt / alert（同步弹出）按步的 dialog
 *  处置后流程继续；框内弹出的确认框同样生效；点击后 600ms 才弹的确认框在
 *  留驻窗内被接受；三个 expect dialog 在运行期缓冲里命中 */
async function runPathPDialog(scene: PathPScene): Promise<void> {
  const label = "路径P 对话框";
  const own = await openOwnPage(scene);
  const run = await runPathPSteps(own, DIALOG_STEPS(own.originA));
  expectStepsPassed(run, label, "十四步全 passed");
  await expectLogText(
    label,
    own.page,
    'confirm:accepted\nprompt:""\nalert:closed\nlate:accepted\n',
    "顶层 #log 全文逐字（四行）",
  );
  expectNoDialogNote(label, run, [1, 11], "带策略处置的两个 click 步不挂提示");
  pass(
    label,
    "同步弹出的 confirm / prompt / alert 按步处置后流程继续；框内的确认框同样生效；点击后 600ms 才弹的确认框在留驻窗内被接受；三个 expect dialog 在运行期缓冲里命中",
  );
}

/** ⑮ 对话框缺省取消的五步：不带 dialog 的点击按缺省取消（通过步 detail 挂
 *  提示）；显式 dismiss 的点击不挂提示 */
const DIALOG_DEFAULT_STEPS = (originA: string): UitestStep[] => [
  { kind: "goto", url: `${originA}/events` },
  { kind: "act", action: "click", locators: [css("#del")] },
  {
    kind: "expect",
    matcher: "text",
    locators: [css("#log")],
    args: { text: "confirm:cancelled" },
  },
  { kind: "act", action: "click", locators: [css("#del")], dialog: "dismiss" },
  { kind: "expect", matcher: "dialog", args: { text: "确定删除？" } },
];

/** ⑮ 的步级断言：不带 dialog 的 click 步 passed 且 detail 逐字是缺省取消的
 *  提示；显式 dismiss 的 click 步不挂提示 */
function expectDialogDefaultOutcomes(label: string, run: StepRun): void {
  const dismissed = run.outcomes[1];
  expectPathP(
    label,
    "不带 dialog 的 click 步 passed、detail 逐字是缺省取消的提示",
    dismissed?.status === "passed" &&
      dismissed.detail === DIALOG_DISMISSED_NOTE,
    dismissed,
  );
  expectNoDialogNote(label, run, [3], "显式 dismiss 的 click 步不挂提示");
}

/** ⑮ 对话框缺省取消：不带 dialog 的 confirm 按缺省取消、通过步 detail 挂
 *  提示；带 dialog: dismiss 的点击是本步本意，不挂提示 */
async function runPathPDialogDefault(scene: PathPScene): Promise<void> {
  const label = "路径P 对话框缺省取消";
  const own = await openOwnPage(scene);
  const run = await runPathPSteps(own, DIALOG_DEFAULT_STEPS(own.originA));
  expectStepsPassed(run, label, "五步全 passed");
  expectDialogDefaultOutcomes(label, run);
  await expectLogText(
    label,
    own.page,
    "confirm:cancelled\nconfirm:cancelled\n",
    "#log 全文逐字（两行）",
  );
  pass(
    label,
    "不带 dialog 的点击按缺省取消、通过步的 detail 挂提示；显式 dismiss 的点击不挂提示",
  );
}

/** ⑯ 下载断言的八步：blob 下载的建议文件名进运行期缓冲——缺省任意 / glob
 *  命中 / not 反转（给 timeoutMs: 600——否定断言要等满窗才判，不给就白等
 *  30000 的缺省窗）/ 第二个下载按 glob 命中；未命中的在 timeoutMs 内失败并
 *  列出本次运行内的下载 */
const DOWNLOAD_STEPS = (originA: string): UitestStep[] => [
  { kind: "goto", url: `${originA}/events` },
  { kind: "act", action: "click", locators: [css("#export")] },
  { kind: "expect", matcher: "download", args: {} },
  { kind: "expect", matcher: "download", args: { name: "*.csv" } },
  {
    kind: "expect",
    matcher: "download",
    args: { name: "*.pdf" },
    not: true,
    timeoutMs: 600,
  },
  { kind: "act", action: "click", locators: [css("#export-xlsx")] },
  { kind: "expect", matcher: "download", args: { name: "明细.*" } },
  {
    kind: "expect",
    matcher: "download",
    args: { name: "*.pdf" },
    timeoutMs: 600,
  },
];

/** ⑯ 末步的未命中文案（与 core page-events 的 missDiff 逐字对应） */
const DOWNLOAD_MISS_DETAIL =
  "期望出现文件名匹配「*.pdf」的下载，本次运行内出现 2 个下载：report.csv、明细.xlsx";

/** 耗时断言的上限（ms）：判别的是「没等满 30000 的缺省窗」（timeoutMs 被忽略
 *  时才是 30000 量级）——不取更紧的 3000，免得吃机器负载 */
const DOWNLOAD_DURATION_MAX_MS = 10_000;

/** ⑯ 的状态断言：整跑 failed、前七步 passed、末步 failed（缺省即停，其后
 *  没有步） */
function expectDownloadStatuses(label: string, run: StepRun): void {
  const statuses = run.outcomes.map((outcome) => outcome.status);
  const ok =
    run.status === "failed" &&
    statuses.length === 8 &&
    statuses.slice(0, 7).every((status) => status === "passed") &&
    statuses[7] === "failed";
  expectPathP(label, "整跑 failed、前七步 passed、末步 failed", ok, {
    status: run.status,
    statuses,
  });
}

/** 耗时断言：该步的 durationMs 小于 DOWNLOAD_DURATION_MAX_MS（判别「没等满
 *  30000 的缺省窗」）；步缺席按无穷大计 */
function expectDurationUnder(
  label: string,
  what: string,
  durationMs: number | undefined,
): void {
  const actual = durationMs ?? Number.POSITIVE_INFINITY;
  expectPathP(label, what, actual < DOWNLOAD_DURATION_MAX_MS, actual);
}

/** ⑯ 的三条步级断言：第一个 expect download 轮询等到事件就返回（不是等满
 *  窗）；not 反转那一步的 timeoutMs: 600 生效（没等满缺省窗）；末步 detail
 *  逐字是未命中文案 */
function expectDownloadOutcomes(label: string, run: StepRun): void {
  expectDurationUnder(
    label,
    "第一个 expect download 的 durationMs < 10000（轮询等到事件，不是等满窗）",
    run.outcomes[2]?.durationMs,
  );
  // not: true 的断言要等满 timeoutMs 才判：timeoutMs 被忽略时会等满 30000 的
  // 缺省窗——场景照常绿、只是慢，所以要钉耗时
  expectDurationUnder(
    label,
    "not 反转那一步的 durationMs < 10000（timeoutMs: 600 生效，没等满缺省窗）",
    run.outcomes[4]?.durationMs,
  );
  expectPathP(
    label,
    "末步 detail 逐字是未命中文案",
    run.outcomes[7]?.detail === DOWNLOAD_MISS_DETAIL,
    run.outcomes[7]?.detail,
  );
}

/** ⑯ 下载断言：blob 下载触发 download 事件、建议文件名进缓冲，按 glob 命中
 *  / not 反转；未命中的在 timeoutMs 内失败并列出本次运行内的下载 */
async function runPathPDownload(scene: PathPScene): Promise<void> {
  const label = "路径P 下载断言";
  const own = await openOwnPage(scene);
  const run = await runPathPSteps(own, DOWNLOAD_STEPS(own.originA));
  expectDownloadStatuses(label, run);
  expectDownloadOutcomes(label, run);
  pass(
    label,
    "blob 下载触发 download 事件、建议文件名进运行期缓冲：任意 / glob 命中 / not 反转（timeoutMs: 600 内判过，没等满缺省窗）各通过；未命中的 *.pdf 在 600ms 内失败并列出本次运行内的两个下载",
  );
}

/** ⑰ beforeunload 的三步：注册了 onbeforeunload 的页面上点站内链接——常驻
 *  dialog 监听一律接受它，跳转照常落到下一页（取消会挡跳转） */
const BEFOREUNLOAD_STEPS = (originA: string): UitestStep[] => [
  { kind: "goto", url: `${originA}/bu` },
  { kind: "act", action: "click", locators: [css("#next")] },
  {
    kind: "expect",
    matcher: "text",
    locators: [css("#arrived")],
    args: { text: "下一页" },
    timeoutMs: 3000,
  },
];

/** ⑰ 的第二个 goto：先回到 /bu（注册了 beforeunload 的页面），再由第二个
 *  goto 步离开它——goto 是每个用例的第一步，离开注册页的只会是第二个 goto
 *  （真实形态；PA 批 4c 终审修复波前只有计划期探针）。新开页面跑——同一个
 *  页面只装配一次驱动 */
const BEFOREUNLOAD_LEAVE_STEPS = (originA: string): UitestStep[] => [
  { kind: "goto", url: `${originA}/bu` },
  { kind: "goto", url: `${originA}/bu-next` },
];

/** 第二个 goto 离开注册了 beforeunload 的页面：两步全 passed、页面落在
 *  目标页（常驻监听一律接受，导航照常） */
async function expectBeforeUnloadGotoLeave(
  scene: PathPScene,
  label: string,
): Promise<void> {
  const leave = await openOwnPage(scene);
  const left = await runPathPSteps(
    leave,
    BEFOREUNLOAD_LEAVE_STEPS(leave.originA),
  );
  expectStepsPassed(
    left,
    label,
    "回到 /bu 后第二个 goto 离开它，两步全 passed",
  );
  expectPathP(
    label,
    "第二个 goto 离开后页面落到 /bu-next",
    leave.page.url() === `${leave.originA}/bu-next`,
    leave.page.url(),
  );
}

/** ⑰ beforeunload 不挡跳转：常驻 dialog 监听对 beforeunload 一律接受，点
 *  站内链接照常落到下一页，点击步不挂提示；第二个 goto 步离开注册了
 *  beforeunload 的页面同样照常落到目标页（PA 批 4c 终审修复波，2026-12-16） */
async function runPathPBeforeUnload(scene: PathPScene): Promise<void> {
  const label = "路径P beforeunload 不挡跳转";
  const own = await openOwnPage(scene);
  const run = await runPathPSteps(own, BEFOREUNLOAD_STEPS(own.originA));
  expectStepsPassed(run, label, "三步全 passed");
  expectNoDialogNote(label, run, [1], "被接受的 beforeunload 不挂提示");
  expectPathP(
    label,
    "页面落到 /bu-next",
    own.page.url() === `${own.originA}/bu-next`,
    own.page.url(),
  );
  await expectBeforeUnloadGotoLeave(scene, label);
  pass(
    label,
    "注册了 onbeforeunload 的页面上点站内链接：常驻 dialog 监听一律接受，跳转照常落到下一页；第二个 goto 步离开它同样照常落到目标页",
  );
}

/** 路径 P 的场景，按执行顺序（第十、十三个场景「按 ref 拖拽」「按 ref 上传」
 *  与第十八个「对话框与下载的会话工具」借路径 C 的工具直调装配，不在这张
 *  表里——见 runPathPRef / runPathPUploadByRef / runPathPEventsTools） */
const PATH_P_SCENES = [
  runPathPActions,
  runPathPCheck,
  runPathPDragMiss,
  runPathPFrameDrag,
  runPathPFrameScroll,
  runPathPLateFrame,
  runPathPUpload,
  runPathPUploadRejected,
  runPathPDialog,
  runPathPDialogDefault,
  runPathPDownload,
  runPathPBeforeUnload,
];

/** 路径 P 的独立 context 视口（滚动场景的位置读数依赖它） */
const PATH_P_VIEWPORT = { width: 1280, height: 720 };

/** 路径 P 入口（PA 批 4a，spec §15）：自起夹具与独立 context（显式视口
 *  1280×720——滚动场景的位置读数依赖视口） */
async function runPathP(
  browser: Browser,
  core: CoreModule,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const servers = await startActionServers();
  const context = await browser.newContext({ viewport: PATH_P_VIEWPORT });
  try {
    const page = await context.newPage();
    const scene = { page, context, core, originA: servers.originA, assertUrl };
    for (const run of PATH_P_SCENES) {
      await run(scene);
    }
  } finally {
    await context.close().catch(() => {});
    await servers.close();
  }
}

// —— 路径 P「按 ref」两场景（拖拽 / 上传）共用的保存与落库比对 ——

/** 保存会话轨迹并取回落库的步骤：uitest_save_case（steps 省略 = 会话轨迹；
 *  name 是用例名）→ 核回喂 → 取 stub repo 最近一次 createCase 的 stepsJson
 *  解析结果。路径 O 的保存段是内联变体（另核第 2 / 3 步的 frames），不在
 *  此列 */
async function saveSessionCase(
  deps: PathORefDeps,
  label: string,
  name: string,
): Promise<UitestStep[]> {
  const saveMsg = await deps.runTool("uitest_save_case", { name });
  expectPathP(
    label,
    "保存回喂含「步通过」与「状态 passed」",
    saveMsg.includes("步通过") && saveMsg.includes("状态 passed"),
    saveMsg,
  );
  const saved = deps.calls.createCase.at(-1);
  if (!saved || typeof saved.stepsJson !== "string") {
    fail(
      label,
      `stub repo 未收到带 stepsJson 的 createCase：${JSON.stringify(saved ?? null)}`,
    );
  }
  return JSON.parse(saved.stepsJson) as UitestStep[];
}

/** 落库步骤的断言：恰两步（goto + 一个动作步——savedWhat 是这一条的断言锚
 *  文案）；第 2 步与 expected 按 JSON 整体比对（stepWhat 是这一条的断言锚
 *  文案——键序也须一致） */
function expectSavedStep(
  steps: UitestStep[],
  label: string,
  savedWhat: string,
  stepWhat: string,
  expected: UitestStep,
): void {
  expectPathP(label, savedWhat, steps.length === 2, steps.length);
  expectPathP(
    label,
    stepWhat,
    JSON.stringify(steps[1]) === JSON.stringify(expected),
    JSON.stringify(steps[1]),
  );
}

// —— 路径 P「按 ref 拖拽」（PA 批 4a Task 7）——
// 上面各场景直跑步骤；这一个验证的是会话工具的 toRef，借路径 C 的真
// UitestHost 工具直调装配（PathORefDeps 同款入参），调用点在路径 C 作用域
// 里 runPathORef 之后。

/** 路径 P「按 ref 拖拽」场景的断言锚 */
const PATH_P_REF_LABEL = "路径P 按 ref 拖拽";

/** /dnd 首拍里取到的三个 ref */
interface PathPRefIds {
  /** 框内「条目」（带 f 前缀） */
  itemRef: string;
  /** 框内「回收站」（带 f 前缀） */
  binRef: string;
  /** 顶层同名诱饵「条目」（无前缀） */
  topItemRef: string;
}

/** 打开 /dnd 并整页快照，取三个 ref：框内「条目」「回收站」带 f 前缀，顶层
 *  同名诱饵「条目」无前缀（按钮名与 ref 之间的其它属性不参与匹配） */
async function openPathPRefDnd(
  deps: PathORefDeps,
  originA: string,
): Promise<PathPRefIds> {
  await deps.runTool("uitest_open", { url: `${originA}/dnd` });
  const snap = await deps.runTool("uitest_snapshot", {});
  const itemRef = /- button "条目"[^\n]*\[ref=(f\d+e\d+)\]/.exec(snap)?.[1];
  const binRef = /- button "回收站"[^\n]*\[ref=(f\d+e\d+)\]/.exec(snap)?.[1];
  const topItemRef = /- button "条目"[^\n]*\[ref=(e\d+)\]/.exec(snap)?.[1];
  if (!itemRef || !binRef || !topItemRef) {
    fail(
      PATH_P_REF_LABEL,
      `未从快照解析出框内「条目」「回收站」与顶层「条目」的 ref：${snap.slice(0, 300)}`,
    );
  }
  return { itemRef, binRef, topItemRef };
}

/** 拖拽夹具的标记：框内 #log（#outer → /dnd-inner 里的那个）与顶层 #log */
const frameDndLog = (page: Page): Promise<string> =>
  page.locator("#outer").contentFrame().locator("#log").innerText();
const topDndLog = (page: Page): Promise<string> =>
  page.locator("#log").innerText();

/** 框内拖拽：源与目标两个 ref 都在 #outer 里（ref + toRef）→ drop 落在
 *  框内 */
async function dragWithinFrameByRef(
  deps: PathORefDeps,
  ids: PathPRefIds,
): Promise<void> {
  await deps.runTool("uitest_act", {
    action: "drag",
    ref: ids.itemRef,
    toRef: ids.binRef,
  });
  const page = sessionPageOf(deps.ctx, deps.host, PATH_P_REF_LABEL);
  const frameLog = await frameDndLog(page);
  expectPathP(
    PATH_P_REF_LABEL,
    "框内的拖拽触发 drop",
    frameLog === "dropped:inner",
    frameLog,
  );
}

/** 顶层 #log 仍是「未拖」：顶层那组同名诱饵没被拖过（dragstart 会先把顶层
 *  #log 写成「dragging」，drop 再写「dropped:top」） */
async function expectTopDecoyUntouched(
  deps: PathORefDeps,
  what: string,
): Promise<void> {
  const page = sessionPageOf(deps.ctx, deps.host, PATH_P_REF_LABEL);
  const topLog = await topDndLog(page);
  expectPathP(PATH_P_REF_LABEL, what, topLog === "未拖", topLog);
}

/** 跨 frame：源在顶层、目标在框内 → 会话工具明确拒绝，且没有执行。直接调
 *  工具取结构化错误——不经 runTool：它把结构化错误转成 fail，reporter 记下
 *  的 FAIL 行即使抛出被接住也进汇总与退出码 */
async function expectCrossFrameRejected(
  deps: PathORefDeps,
  ids: PathPRefIds,
): Promise<void> {
  const rejected = await deps.actTool.execute(deps.ctx, {
    action: "drag",
    ref: ids.topItemRef,
    toRef: ids.binRef,
  });
  expectPathP(
    PATH_P_REF_LABEL,
    "跨 frame 的拖拽被拒绝",
    typeof rejected !== "string" &&
      rejected.message.includes("拖拽的源与目标须在同一 frame"),
    rejected,
  );
  await expectTopDecoyUntouched(deps, "被拒绝的拖拽没有执行");
}

/** 保存会话轨迹（goto + 框内拖拽）：验证重放回喂全过，返回落库的步骤 */
async function savePathPRefCase(deps: PathORefDeps): Promise<UitestStep[]> {
  return saveSessionCase(deps, PATH_P_REF_LABEL, "框内按 ref 拖拽");
}

/** 保存后期望的拖拽步：源 role 定位 + to（toRef 折算成 role 定位）+ frames
 *  （#outer 一层） */
const REF_DRAG_STEP: UitestStep = {
  kind: "act",
  action: "drag",
  locators: [{ by: "role", role: "button", name: "条目" }],
  to: [{ by: "role", role: "button", name: "回收站" }],
  frames: [frameLevel("#outer")],
};

/** 落库步骤的断言：恰两步（goto + drag），拖拽步与 REF_DRAG_STEP 按 JSON
 *  整体比对（键序 locators → to → frames 也须一致） */
function expectSavedDragStep(steps: UitestStep[]): void {
  expectSavedStep(
    steps,
    PATH_P_REF_LABEL,
    "保存了两步（goto + drag）",
    "拖拽步 = 源 role 定位 + to 目标 role 定位 + frames",
    REF_DRAG_STEP,
  );
}

/**
 * 路径 P「按 ref 拖拽」场景（PA 批 4a Task 7）：借路径 C 的真 UitestHost 工具
 * 直调装配，在 /dnd（顶层一组同名诱饵 + #outer 嵌 /dnd-inner）上验证会话工具
 * 的 toRef——框内两个 ref 之间的拖拽落在框内；源在顶层、目标在框内时被明确
 * 拒绝；保存后的步骤带 to（折算成 role 定位）与 frames。自起夹具 server，
 * finally 里关会话与 server（轨迹与 aria 表随 close 清空）
 */
async function runPathPRef(deps: PathORefDeps): Promise<void> {
  const servers = await startActionServers();
  try {
    const ids = await openPathPRefDnd(deps, servers.originA);
    await dragWithinFrameByRef(deps, ids);
    await expectTopDecoyUntouched(deps, "顶层同名诱饵没被拖");
    await expectCrossFrameRejected(deps, ids);
    expectSavedDragStep(await savePathPRefCase(deps));
    pass(
      PATH_P_REF_LABEL,
      "框内按 ref + toRef 拖拽落在框内；跨 frame 被拒；保存的步骤带 to（折算成 role 定位）与 frames",
    );
  } finally {
    await deps.runTool("uitest_close", {}).catch(() => {});
    await servers.close();
  }
}

// —— 路径 P「按 ref 上传」（PA 批 4b Task 9）——
// 与「按 ref 拖拽」同一装配：借路径 C 的真 UitestHost 工具直调，验证会话
// 工具的 upload——按 ref 落到快照指名的文件输入上、省略哨兵内容被拒且未
// 执行、保存后的步骤带完整 files。

/** 路径 P「按 ref 上传」场景的断言锚 */
const PATH_P_UPLOAD_LABEL = "路径P 按 ref 上传";

/** 打开 /upload-ref 并整页快照，取文件输入的 ref（顶层文档、无 f 前缀） */
async function openPathPUploadRef(
  deps: PathORefDeps,
  originA: string,
): Promise<string> {
  await deps.runTool("uitest_open", { url: `${originA}/upload-ref` });
  const snap = await deps.runTool("uitest_snapshot", {});
  const ref = /- button "Choose File"[^\n]*\[ref=(e\d+)\]/.exec(snap)?.[1];
  if (!ref) {
    fail(
      PATH_P_UPLOAD_LABEL,
      `未从快照解析出文件输入「Choose File」的 ref：${snap.slice(0, 300)}`,
    );
  }
  return ref;
}

/** 当前会话页的 #report（上传夹具页面脚本的读回面） */
async function readUploadReport(deps: PathORefDeps): Promise<string> {
  const page = sessionPageOf(deps.ctx, deps.host, PATH_P_UPLOAD_LABEL);
  return page.locator("#report").innerText();
}

/** 保存后期望的上传步：ref 折算成 role 定位，files 原样带完整内容 */
const UPLOAD_BY_REF_FILES: UitestUploadFile[] = [
  { name: "数据.csv", mimeType: "text/csv", content: "k,v\n1,2\n" },
];
const UPLOAD_BY_REF_STEP: UitestStep = {
  kind: "act",
  action: "upload",
  locators: [{ by: "role", role: "button", name: "Choose File" }],
  files: UPLOAD_BY_REF_FILES,
};

/** 按 ref 上传（files 直给）：落在快照指名的文件输入上——页面脚本读回的
 *  那一行逐项相符。读回是异步的（页面脚本对 arrayBuffer / text 各 await
 *  一次），先等 #report 写出再读 */
async function uploadByRef(deps: PathORefDeps, ref: string): Promise<void> {
  await deps.runTool("uitest_act", {
    action: "upload",
    ref,
    files: UPLOAD_BY_REF_FILES,
  });
  await waitUntil(
    async () => (await readUploadReport(deps)) !== "",
    2000,
    PATH_P_UPLOAD_LABEL,
    "按 ref 上传后 #report 写出",
  );
  const report = await readUploadReport(deps);
  expectPathP(
    PATH_P_UPLOAD_LABEL,
    "按 ref 上传落在快照指名的文件输入上（#report 读回相符）",
    report.includes(
      uploadReportLine("doc", "数据.csv", "text/csv", "k,v\n1,2\n"),
    ),
    report,
  );
}

/** 省略哨兵内容被拒且未执行：直接调工具取结构化错误（不经 runTool——理由
 *  同 expectCrossFrameRejected），#report 没变 */
async function expectSentinelRejected(
  deps: PathORefDeps,
  ref: string,
): Promise<void> {
  const { UPLOAD_CONTENT_OMITTED } = await import("@tianshu/core");
  const before = await readUploadReport(deps);
  const rejected = await deps.actTool.execute(deps.ctx, {
    action: "upload",
    ref,
    files: [{ name: "数据.csv", content: UPLOAD_CONTENT_OMITTED }],
  });
  expectPathP(
    PATH_P_UPLOAD_LABEL,
    "省略哨兵内容的上传被拒",
    typeof rejected !== "string" && rejected.message.includes("省略哨兵"),
    rejected,
  );
  const after = await readUploadReport(deps);
  expectPathP(
    PATH_P_UPLOAD_LABEL,
    "被拒的哨兵上传没有执行（#report 没变）",
    after === before,
    [before, after],
  );
}

/** 保存会话轨迹（goto + 按 ref 上传）：验证重放回喂全过，返回落库的步骤 */
async function savePathPUploadCase(deps: PathORefDeps): Promise<UitestStep[]> {
  return saveSessionCase(deps, PATH_P_UPLOAD_LABEL, "按 ref 上传");
}

/** 落库步骤的断言：恰两步（goto + upload），上传步与 UPLOAD_BY_REF_STEP 按
 *  JSON 整体比对（键序 kind → action → locators → files、files 的完整内容
 *  也须一致） */
function expectSavedUploadStep(steps: UitestStep[]): void {
  expectSavedStep(
    steps,
    PATH_P_UPLOAD_LABEL,
    "保存了两步（goto + upload）",
    "上传步 = role 定位 + 完整 files（键序一致）",
    UPLOAD_BY_REF_STEP,
  );
}

/**
 * 路径 P「按 ref 上传」场景（PA 批 4b Task 9）：借路径 C 的真 UitestHost
 * 工具直调装配，在 /upload-ref（文档里唯一的 button 角色就是文件输入）上
 * 验证会话工具的 upload——按 ref 上传落在快照指名的文件输入上；省略哨兵
 * 内容被拒且未执行；保存后的步骤带完整 files。自起夹具 server，finally 里
 * 关会话与 server（轨迹与 aria 表随 close 清空）
 */
async function runPathPUploadByRef(deps: PathORefDeps): Promise<void> {
  const servers = await startActionServers();
  try {
    const ref = await openPathPUploadRef(deps, servers.originA);
    await uploadByRef(deps, ref);
    await expectSentinelRejected(deps, ref);
    expectSavedUploadStep(await savePathPUploadCase(deps));
    pass(
      PATH_P_UPLOAD_LABEL,
      "按 ref 上传落在快照指名的文件输入上；省略哨兵内容被拒且未执行；保存的步骤带完整 files",
    );
  } finally {
    await deps.runTool("uitest_close", {}).catch(() => {});
    await servers.close();
  }
}

// —— 路径 P「对话框与下载的会话工具」（PA 批 4c Task 8）——
// 与「按 ref 拖拽 / 上传」同一装配：借路径 C 的真 UitestHost 工具直调，验证
// 会话级常驻驱动在真页面上的四件事——uitest_act 的对话框回喂、uitest_expect
// 对两个事件 matcher 的直断、动作返回之后才弹的框在下一次回喂里报一次（PA 批
// 4c 终审修复波，2026-12-16）、监听不随调用累积且缓冲不跨会话。

/** 路径 P「对话框与下载的会话工具」场景的断言锚 */
const PATH_P_EVENTS_TOOLS_LABEL = "路径P 对话框与下载的会话工具";

/** 会话页上三类常驻监听（网络记录面 / 对话框 / 下载）各自的条数 */
type ListenerCounts = [request: number, dialog: number, download: number];

/** 会话页上某事件的监听数：Page 类型面没声明 listenerCount（运行期是
 *  Playwright 自带事件表的方法），经窄结构取 */
function listenerCountOf(page: Page, event: string): number {
  const emitter = page as unknown as { listenerCount(name: string): number };
  return emitter.listenerCount(event);
}

const listenerCountsOf = (page: Page): ListenerCounts => [
  listenerCountOf(page, "request"),
  listenerCountOf(page, "dialog"),
  listenerCountOf(page, "download"),
];

const sameCounts = (a: ListenerCounts, b: ListenerCounts): boolean =>
  a.every((count, index) => count === b[index]);

/** 本场景的工具回喂断言（expectPathP 的简写：回喂原文进红行） */
function expectFeed(what: string, ok: boolean, feed: string): void {
  expectPathP(PATH_P_EVENTS_TOOLS_LABEL, what, ok, feed);
}

/** 当前会话页的三类监听数与 opened 逐项相等（what 是这一条的断言锚文案） */
function expectListenerCounts(
  deps: PathORefDeps,
  what: string,
  opened: ListenerCounts,
): void {
  const page = sessionPageOf(deps.ctx, deps.host, PATH_P_EVENTS_TOOLS_LABEL);
  const now = listenerCountsOf(page);
  expectPathP(PATH_P_EVENTS_TOOLS_LABEL, what, sameCounts(now, opened), {
    opened,
    now,
  });
}

/** 打开 /events 并记下会话页上三类常驻监听的条数（常驻驱动在导航之前就
 *  建好——监听须都在场） */
async function openEventsSession(
  deps: PathORefDeps,
  url: string,
): Promise<ListenerCounts> {
  await deps.runTool("uitest_open", { url });
  const opened = listenerCountsOf(
    sessionPageOf(deps.ctx, deps.host, PATH_P_EVENTS_TOOLS_LABEL),
  );
  expectPathP(
    PATH_P_EVENTS_TOOLS_LABEL,
    "打开后的会话页上三类常驻监听都在场（各 > 0）",
    opened.every((count) => count > 0),
    opened,
  );
  return opened;
}

/** 第 1 步：不带 dialog 点「删除」——回喂含「已执行 click」与缺省取消的说明
 *  （点击一律直供 locators：按 ref 的回喂会带 ref） */
async function expectEventsActDismissed(deps: PathORefDeps): Promise<void> {
  const feed = await deps.runTool("uitest_act", {
    action: "click",
    locators: [css("#del")],
  });
  expectFeed(
    "不带 dialog 的点击：回喂含「已执行 click」与缺省取消的说明",
    feed.includes("已执行 click") && feed.includes(DIALOG_DISMISSED_NOTE),
    feed,
  );
}

/** 第 2 步：带 dialog: accept 点「删除」——回喂逐字是「已执行 click」 */
async function expectEventsActAccepted(deps: PathORefDeps): Promise<void> {
  const feed = await deps.runTool("uitest_act", {
    action: "click",
    locators: [css("#del")],
    dialog: "accept",
  });
  expectFeed(
    "带 dialog: accept 的点击回喂逐字是「已执行 click」",
    feed === "已执行 click",
    feed,
  );
}

/** uitest_expect dialog（消息含「确定删除？」）的回喂；timeoutMs 省略即驱动
 *  的缺省窗（第 3 步与第 7 步共用） */
function expectDialogByTool(
  deps: PathORefDeps,
  timeoutMs?: number,
): Promise<string> {
  return deps.runTool("uitest_expect", {
    matcher: "dialog",
    args: { text: "确定删除？" },
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  });
}

/** 第 3 步：expect dialog——本会话出现过的对话框在缓冲里命中 */
async function expectEventsDialogHit(deps: PathORefDeps): Promise<void> {
  const hit = await expectDialogByTool(deps);
  expectFeed(
    "expect dialog 命中本会话出现过的对话框",
    hit.includes("断言通过"),
    hit,
  );
}

/** 第 4 步：尚无下载时 expect download 失败 */
async function expectEventsNoDownload(deps: PathORefDeps): Promise<void> {
  const feed = await deps.runTool("uitest_expect", {
    matcher: "download",
    args: {},
    timeoutMs: 500,
  });
  expectFeed(
    "尚无下载时 expect download 失败",
    feed.includes("断言失败"),
    feed,
  );
}

/** 第 5 步：点「导出」发起 blob 下载——回喂逐字是「已执行 click」（第 1 步被
 *  缺省取消的那个 confirm 已在第 1 步的回喂里结清：回喂游标之后没有未报的
 *  框，本步自己也没弹框），随后 download 按建议文件名的 glob 命中 */
async function expectEventsDownloadTool(deps: PathORefDeps): Promise<void> {
  const exported = await deps.runTool("uitest_act", {
    action: "click",
    locators: [css("#export")],
  });
  expectFeed(
    "点「导出」的回喂逐字是「已执行 click」（导出只触发下载；回喂过的框不重复附）",
    exported === "已执行 click",
    exported,
  );
  const hit = await deps.runTool("uitest_expect", {
    matcher: "download",
    args: { name: "report*.csv" },
  });
  expectFeed("expect download 按 glob 命中", hit.includes("断言通过"), hit);
}

/** 迟到提示的文案（PA 批 4c 终审修复波；与会话工具 dialogNoteSince 的迟到
 *  提示逐字对应——前导「上一步之后」点明它是上一步返回之后才弹的） */
const LATE_DIALOG_NOTE =
  "——上一步之后出现对话框并已取消（未指定 dialog）：confirm「迟到的确认」；要接受或显式取消它，带 dialog 参数重做触发它的那一步";

/** 第 6 步前半（PA 批 4c 终审修复波）：动作返回之后才弹的框——不带 dialog 点
 *  「迟到删除」（600ms 后才弹 confirm），点击当下的回喂逐字是「已执行 click」
 *  （动作执行时够不着它）；随后等页面记下处置结果——监听先记后处置，记下时
 *  条目已在缓冲里，这之后断言是确定的 */
async function clickLateDelAndSettle(deps: PathORefDeps): Promise<void> {
  const clicked = await deps.runTool("uitest_act", {
    action: "click",
    locators: [css("#late-del")],
  });
  expectFeed(
    "动作返回之后才弹的框：点击当下的回喂逐字是「已执行 click」",
    clicked === "已执行 click",
    clicked,
  );
  const page = sessionPageOf(deps.ctx, deps.host, PATH_P_EVENTS_TOOLS_LABEL);
  await page.waitForFunction(
    () =>
      (document.getElementById("log")?.textContent ?? "").includes(
        "late:cancelled",
      ),
    undefined,
    { polling: 100 },
  );
}

/** 第 6 步后半：迟到被缺省取消的确认框在下一次回喂（拍快照）里以「上一步
 *  之后」报出并指名出路，再拍不带 */
async function expectEventsLateDialog(deps: PathORefDeps): Promise<void> {
  const first = await deps.runTool("uitest_snapshot", {});
  expectFeed(
    "迟到被缺省取消的确认框在下一次回喂里以「上一步之后」报出并指名出路",
    first.includes(LATE_DIALOG_NOTE),
    first,
  );
  const second = await deps.runTool("uitest_snapshot", {});
  expectFeed(
    "同一个框只报一次：再拍不带",
    !second.includes("上一步之后"),
    second,
  );
}

/** 第 8 步：关会话再重开——新会话页的三类监听数与第一次打开时相等；上一
 *  会话的对话框不在新缓冲里（缓冲不跨会话） */
async function expectEventsReopened(
  deps: PathORefDeps,
  url: string,
  opened: ListenerCounts,
): Promise<void> {
  await deps.runTool("uitest_close", {});
  await deps.runTool("uitest_open", { url });
  expectListenerCounts(
    deps,
    "重开后新会话页的三类监听数与第一次打开时相等",
    opened,
  );
  const stale = await expectDialogByTool(deps, 400);
  expectFeed(
    "重开后 expect dialog 失败（缓冲不跨会话）",
    stale.includes("断言失败"),
    stale,
  );
}

/** 第 7 步的断言锚文案（提成常量让调用处保持一行）——第 6 步之后共九次
 *  工具调用（act×4、expect×3、snapshot×2），监听数仍与打开时相等 */
const LISTENERS_STEADY =
  "九次工具调用后三类监听数与打开时相等（监听不随调用累积）";

/** ⑱ 通过行的说明句（括号里是第一次打开时三类监听各自的条数） */
const eventsToolsSummary = (opened: ListenerCounts): string =>
  `uitest_act 不带 dialog 时回喂附缺省取消的说明、带 dialog: accept 时不附、回喂过的框不重复附；uitest_expect 直断 dialog / download；动作返回之后才弹的框在下一次回喂里报一次（每个框只报一次）；常驻驱动的监听不随调用累积（request / dialog / download 各 ${opened.join(" / ")} 条）；重开后缓冲不跨会话`;

/**
 * 路径 P「对话框与下载的会话工具」场景（PA 批 4c Task 8；终审修复波 2026-12-16
 * 增第 6 步）：借路径 C 的真 UitestHost 工具直调装配，在 /events 上验证会话级
 * 常驻驱动在真页面上的四件事——uitest_act 的对话框回喂、uitest_expect 对两个
 * 事件 matcher 的直断、动作返回之后才弹的框在下一次回喂里报一次、监听不随
 * 调用累积且缓冲不跨会话。自起夹具 server，finally 里关会话与 server（轨迹与
 * aria 表随 close 清空）
 */
async function runPathPEventsTools(deps: PathORefDeps): Promise<void> {
  const servers = await startActionServers();
  const url = `${servers.originA}/events`;
  try {
    const opened = await openEventsSession(deps, url);
    await expectEventsActDismissed(deps);
    await expectEventsActAccepted(deps);
    await expectEventsDialogHit(deps);
    await expectEventsNoDownload(deps);
    await expectEventsDownloadTool(deps);
    await clickLateDelAndSettle(deps);
    await expectEventsLateDialog(deps);
    expectListenerCounts(deps, LISTENERS_STEADY, opened);
    await expectEventsReopened(deps, url, opened);
    pass(PATH_P_EVENTS_TOOLS_LABEL, eventsToolsSummary(opened));
  } finally {
    await deps.runTool("uitest_close", {}).catch(() => {});
    await servers.close();
  }
}

// —— 路径 G / Q / R / S：录制回路（录制第二批 Task 6 增路径 G；PA 批 5 Task 4
// 增路径 Q / R；PA 批 5 补充修复增路径 S——真事件驱动 headed 录制） ——

/** 录制回调收集面（onStep/onStatus/onPickResult 三流） */
interface RecorderSink {
  steps: UitestStep[];
  statuses: RecorderStatus[];
  picks: PickResult[];
}

/** 录制 E2E 装配（路径 G / Q / R / S 共用）：宿主 + 三流收集 */
interface RecorderRig {
  host: RecorderHost;
  sink: RecorderSink;
  /** launch 闭包里记下的 browser 的取值函数（闭包内赋值 TS 控制流看不到
   *  ——直读恒窄化 null，经取值函数还原宽类型） */
  readBrowser: () => Browser | null;
}

/** 无显示环境启发式（CI/headless 容器里 headed 启动失败的报错关键词） */
const DISPLAYLESS_ENV_HINTS = ["headless", "display", "xvfb", "x server"];

function isDisplaylessEnvError(message: string): boolean {
  const lower = message.toLowerCase();
  return DISPLAYLESS_ENV_HINTS.some((hint) => lower.includes(hint));
}

/** 限时轮询（binding 回环异步：事件到达经 exposeBinding 微任务链）；owner
 *  是失败标签里的路径名 */
async function waitForCondition(
  cond: () => boolean,
  timeoutMs: number,
  label: string,
  owner: string = "路径G",
): Promise<void> {
  return waitUntil(
    async () => cond(),
    timeoutMs,
    `${owner} 录制事件等待`,
    label,
  );
}

/** 限时等待（路径 Q 的拾取限时断言）：promise 在 limitMs 内不落定即红——
 *  不陪它挂（真浏览器上对未提交文档的 frame 调 evaluate 不自己返回，修复前
 *  startPick 会被它挂住） */
function withinBudget(
  promise: Promise<void>,
  limitMs: number,
  label: string,
  what: string,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(what)), limitMs);
  });
  return Promise.race([promise, timeout])
    .finally(() => clearTimeout(timer))
    .catch((cause: unknown) =>
      fail(label, cause instanceof Error ? cause.message : String(cause)),
    );
}

/** 深等断言（deepStrictEqual 不等转 fail——录制产物的结构比对三路共用） */
function expectDeep(
  actual: unknown,
  expected: unknown,
  label: string,
  what: string,
): void {
  try {
    deepStrictEqual(actual, expected);
  } catch {
    fail(label, what);
  }
}

/** 深等断言失败详情的「实为」片段（打出 actual 的 JSON） */
const shows = (actual: unknown): string => `实为 ${JSON.stringify(actual)}`;

/** act 步窄类型（联合按 kind 判别后的 action 细分由谓词运行时保证） */
type ActStep = Extract<UitestStep, { kind: "act" }>;

/** act 步窄取（action 细分经类型谓词携带——返回值直取 locators/value） */
function findActStep(
  steps: UitestStep[],
  action: "click" | "fill",
): ActStep | undefined {
  return steps.find(
    (s): s is ActStep => s.kind === "act" && s.action === action,
  );
}

/** 第 index 步并要求是 act 步（index 支持负数；窄类型——断言侧直读
 *  action / locators / frames / to / files）；失败文案的序号是 1 基的正序 */
function actStepAt(steps: UitestStep[], index: number, label: string): ActStep {
  const step = steps.at(index);
  if (!step || step.kind !== "act") {
    const at = index < 0 ? steps.length + index : index;
    fail(label, `第 ${at + 1} 步期望 act，${shows(step)}`);
  }
  return step;
}

/** act 步的三件摘要（动作 / 定位链尾 / frames）——逐步核对的比对面 */
function actTriple(step: ActStep): unknown[] {
  return [step.action, step.locators.at(-1), step.frames];
}

/** 录制宿主依赖：launch 直透 chromium.launch（headless 由宿主 opts 给定
 *  ——录制恒 false）并把 browser 交给调用方记下、resolveBinary 按解析结果
 *  二选一透传、三流进 sink */
function recorderDeps(
  chromium: BrowserType,
  resolution: BinaryResolution,
  sink: RecorderSink,
  rememberBrowser: (browser: Browser) => void,
): RecorderHostDeps {
  return {
    launch: async (opts: RecorderLaunchOpts) => {
      const browser = await chromium.launch(opts);
      rememberBrowser(browser);
      return browser;
    },
    // resolveChromium 签名已对齐 BinaryResolution（channel: "msedge" |
    // null）——?? "msedge" 兜底保留为防御写法（历史签名曾宽化 string；
    // 失败分支保证 executablePath/channel 至少一非空，channel 值唯 msedge）
    resolveBinary: async () => ({
      executablePath: resolution.executablePath,
      channel: (resolution.channel ?? "msedge") as BinaryResolution["channel"],
      source: resolution.source,
    }),
    onStep: (step) => sink.steps.push(step),
    onStatus: (status) => sink.statuses.push(status),
    onPickResult: (result) => sink.picks.push(result),
  };
}

/** 录制 E2E 装配（路径 G / Q / R / S 共用）：RecorderHost + 三流收集；launch 闭包
 *  里记下 browser（断言侧直取录制页） */
async function createRecorderRig(
  chromium: BrowserType,
  resolution: BinaryResolution,
): Promise<RecorderRig> {
  const { RecorderHost } =
    await import("../../../electron/domains/ai/uitest/recorder/recorder-host.ts");
  const sink: RecorderSink = { steps: [], statuses: [], picks: [] };
  let recBrowser: Browser | null = null;
  const host = new RecorderHost(
    recorderDeps(chromium, resolution, sink, (browser) => {
      recBrowser = browser;
    }),
  );
  const readBrowser = (): Browser | null => recBrowser;
  return { host, sink, readBrowser };
}

/** headed 录制会话启动；无显示环境记 SKIP 并返回 false（照路径 G 既有分支：
 *  R15 headed 铁律——CI 容器里 launch 即败，报错关键词命中即跳过本链，exit 0
 *  不硬凑不假绿；其余失败照红） */
async function startRecorderOrSkip(
  host: RecorderHost,
  startUrl: string,
  label: string,
): Promise<boolean> {
  try {
    await host.start({ startUrl });
    return true;
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    if (!isDisplaylessEnvError(reason)) fail(`${label} 录制启动`, reason);
    log(
      `${label} SKIP：无显示环境（headed 录制窗不可用）——${reason.slice(0, 160)}`,
    );
    return false;
  }
}

/** 录制页（首 context 的首标签）——launch 闭包没记下 browser / 没开出页即红 */
function recorderPage(readBrowser: () => Browser | null, label: string): Page {
  const page = readBrowser()?.contexts()[0]?.pages()[0] ?? null;
  if (!page) fail(`${label} 录制页`, "launch 闭包未捕获 browser/context/page");
  return page;
}

/** 录制会话收口后的共性断言：statuses 首项 started、末项 stopped 且无
 *  failed；parseSteps(JSON.stringify(steps)) 与录制步骤 deepStrictEqual
 *  零改写（路径 Q / R / S 共用；路径 G 的两段断言保持原样） */
function expectRecorderClosed(
  sink: RecorderSink,
  core: CoreModule,
  label: string,
): void {
  expectDeep(
    [sink.statuses[0], sink.statuses.includes("failed"), sink.statuses.at(-1)],
    ["started", false, "stopped"],
    `${label} 状态流收口`,
    shows(sink.statuses),
  );
  const parsed = core.parseSteps(JSON.stringify(sink.steps));
  expectDeep(
    parsed,
    sink.steps,
    `${label} 往返闭环`,
    `parseSteps 产物与录制步骤深不等：${JSON.stringify(parsed)}`,
  );
}

/** 录制路径的启动与收口（路径 Q / R / S 共用）：headed 启动（无显示环境记
 *  SKIP，body 不跑）→ 录制页交给 body → finally 停宿主（幂等——断言中途炸
 *  也收口，无遗留 headed 窗）并关掉路径自起的服务 */
async function withRecorderRig(
  rig: RecorderRig,
  startUrl: string,
  label: string,
  servers: readonly { close(): Promise<void> }[],
  body: (page: Page) => Promise<void>,
): Promise<void> {
  try {
    if (!(await startRecorderOrSkip(rig.host, startUrl, label))) return;
    await body(recorderPage(rig.readBrowser, label));
  } finally {
    await rig.host.stop().catch(() => {});
    for (const server of servers) await server.close();
  }
}

/**
 * 路径 G 主体：直接 new RecorderHost（host 面驱动，不走 IPC——主进程侧
 * 先例同路径 C/D）→ headed 启动（无显示环境记 SKIP）→ Playwright 真事件
 * 驱动录制页（click/fill 的 CDP 输入 isTrusted=true，CAPTURE_SCRIPT 信任门
 * 放行）→ onStep/onPickResult/parseSteps 往返闭环断言 → stop 收口。
 */
async function runPathG(
  chromium: BrowserType,
  pageUrl: string,
  resolution: BinaryResolution,
  core: CoreModule,
): Promise<void> {
  const { host, sink, readBrowser } = await createRecorderRig(
    chromium,
    resolution,
  );
  try {
    if (!(await startRecorderOrSkip(host, pageUrl, "路径G"))) return;
    const recPage = recorderPage(readBrowser, "路径G");
    // 注入脚本实证：录制指示条挂载（addInitScript 全量求值 + UI 装配）
    await recPage.waitForSelector("#__tianshu-rec-bar", { timeout: 5_000 });
    if (sink.statuses[0] !== "started") {
      fail(
        "路径G 状态流",
        `首个状态期望 started 实为 ${sink.statuses[0] ?? "无"}`,
      );
    }

    // 真事件驱动：click 经扣留窗（600ms）放行——chain 非空 + role
    // 语义链居首（R16 优先级真浏览器锚：role button + name 点我加一）
    await recPage.click("#inc");
    await waitForCondition(
      () => findActStep(sink.steps, "click") !== undefined,
      5_000,
      "click 步未上浮",
    );
    const clickStep = findActStep(sink.steps, "click");
    if (!clickStep || clickStep.locators.length === 0) {
      fail(
        "路径G click 步",
        `chain 空或缺步：${JSON.stringify(clickStep ?? null)}`,
      );
    }
    const clickHint = clickStep.locators[0];
    if (
      clickHint.by !== "role" ||
      clickHint.role !== "button" ||
      clickHint.name !== "点我加一"
    ) {
      fail(
        "路径G click 语义链",
        `首 hint 期望 role button「点我加一」实为 ${JSON.stringify(clickHint)}`,
      );
    }
    // fill：input 事件开合并段（末事件为 input 当步缓发——stop 冲刷）。步骤序列
    // 恰为 [click, fill]：#name 的失焦 change 发生在下一步 startPick 之后点 #inc
    // 时，注入脚本对文本输入不上抛 change（PA 批 5 补充修复，清偿台账 P2-13），
    // 拾取窗同时也丢弃非 pick 事件——文本输入失焦 change 不多录的正向钉在
    // 路径 S（不经拾取；点别处与按 Tab 两种失焦）
    await recPage.fill("#name", "天枢录制");

    // 拾取：startPick("locator") + pick 态真 click → onPickResult（原样链，
    // pick click 经脚本 preventDefault 短路不漏入步骤流）
    const stepsBeforePick = sink.steps.length;
    await host.startPick("locator");
    await recPage.click("#inc");
    await waitForCondition(
      () => sink.picks.length >= 1,
      5_000,
      "pick 结果未上浮",
    );
    const pick = sink.picks[0];
    if (
      pick.kind !== "locator" ||
      pick.chain.length === 0 ||
      pick.chain[0].by !== "role"
    ) {
      fail(
        "路径G 拾取结果",
        `期望 locator+chain 首级 role 实为 ${JSON.stringify(pick)}`,
      );
    }
    // pick 事件隔离（此刻断——首个 click 已过扣留窗（600ms）放行；pick
    // click 若漏入步骤流，它作为非 input 事件会把 fill 合并段一并冲出来，
    // steps 立刻多于 click 一步；fill 合并段正常仍持有未派发，steps 应
    // 保持 click 一步）
    if (sink.steps.length !== stepsBeforePick) {
      fail(
        "路径G pick 事件隔离",
        `pick click 漏入步骤流：${JSON.stringify(sink.steps)}`,
      );
    }

    // stop 收口：冲刷未终结 fill 合并段 → click+fill 两步齐 + stopped
    await host.stop();
    const fillStep = findActStep(sink.steps, "fill");
    if (
      !fillStep ||
      fillStep.locators.length === 0 ||
      fillStep.value !== "天枢录制"
    ) {
      fail(
        "路径G fill 步",
        `期望 fill value=天枢录制 chain 非空实为 ${JSON.stringify(fillStep ?? null)}`,
      );
    }
    if (sink.steps.length !== 2 || sink.steps[0] !== clickStep) {
      fail(
        "路径G 步骤序列",
        `期望 [click, fill] 实为 ${JSON.stringify(sink.steps)}`,
      );
    }
    if (
      !sink.statuses.includes("stopped") ||
      sink.statuses.includes("failed") ||
      sink.statuses[sink.statuses.length - 1] !== "stopped"
    ) {
      fail("路径G 状态流收口", `statuses=${JSON.stringify(sink.statuses)}`);
    }
    // 往返闭环钉：录制产物 JSON → parseSteps 校验合法 + 零改写
    const parsed = core.parseSteps(JSON.stringify(sink.steps));
    expectDeep(
      parsed,
      sink.steps,
      "路径G 往返闭环",
      `parseSteps 产物与录制步骤深不等：${JSON.stringify(parsed)}`,
    );
    pass(
      "路径G 录制回路",
      `headed 真事件录制：click（role button「点我加一」居首）+ fill（天枢录制，stop 冲刷合并段）两步上浮，pick locator 原样链不漏步，parseSteps 往返零改写，statuses=${sink.statuses.join("→")}`,
    );
  } finally {
    // 断言中途炸也收口（幂等：已 stop 后 no-op）——无遗留 headed 窗
    await host.stop().catch(() => {});
  }
}

// —— 路径 Q：录制回路 · frame 上下文（PA 批 5 Task 4，spec §10） ——

/** url 以 suffix 结尾的 frame（找不到即红） */
function frameEndingWith(page: Page, suffix: string, label: string): Frame {
  const frame = page.frames().find((f) => f.url().endsWith(suffix));
  if (!frame) fail(label, `没有 url 以 ${suffix} 结尾的 frame`);
  return frame;
}

/** 等 url 以 suffix 结尾的 frame 出现再取它（iframe 文档提交前 url 是
 *  about:blank，按后缀找不到） */
async function waitFrameEndingWith(
  page: Page,
  suffix: string,
  label: string,
): Promise<Frame> {
  await waitUntil(
    async () => page.frames().some((f) => f.url().endsWith(suffix)),
    5_000,
    label,
    `url 以 ${suffix} 结尾的 frame 未出现`,
  );
  return frameEndingWith(page, suffix, label);
}

/** 等步骤流增到 count 条再做下一步：click 类步骤经扣留窗（600ms）放行、
 *  input 合并段要等终结事件或 stop 冲刷；会话终结后迟到的 binding 载荷被
 *  丢弃——最后一步必须在 stop 之前等到 */
const waitRecSteps = (
  sink: RecorderSink,
  count: number,
  what: string,
  owner: string,
): Promise<void> =>
  waitForCondition(() => sink.steps.length >= count, 5_000, what, owner);

/** frame 里录制 overlay 的 display（拾取态 block、平时 none；未挂载 missing） */
async function overlayDisplay(frame: Frame): Promise<string> {
  return frame.evaluate(() => {
    const overlay = document.getElementById("__tianshu-rec-overlay");
    return overlay ? getComputedStyle(overlay).display : "missing";
  });
}

/** 等几个 frame 的 overlay 都到指定 display（进入 / 退出拾取态） */
async function waitOverlays(
  frames: Frame[],
  display: string,
  label: string,
  what: string,
): Promise<void> {
  await waitUntil(
    async () => {
      const states = await Promise.all(frames.map(overlayDisplay));
      return states.every((state) => state === display);
    },
    5_000,
    label,
    what,
  );
}

/** ① 框内点击：同源子 frame 点 #inner-btn → 一步 act click，frames 是 iframe
 *  元素的定位链、链尾是框内按钮 */
async function recQFrameClick(page: Page, sink: RecorderSink): Promise<void> {
  const label = "路径Q 框内点击";
  const inner = await waitFrameEndingWith(page, "/rec-inner", label);
  await inner.click("#inner-btn");
  await waitRecSteps(sink, 1, "框内 click 步未上浮", "路径Q");
  const step = actStepAt(sink.steps, 0, label);
  expectDeep(
    actTriple(step),
    ["click", css("#inner-btn"), REC_FRAME_PATH],
    label,
    shows(step),
  );
}

/** ② 框内链接（修 D5）：子 frame 点同源链接 → 录成带 frames 的 act click，
 *  框自己跳到 /rec-inner-next 而全程不产 goto（主 frame 不动） */
async function recQFrameLink(page: Page, sink: RecorderSink): Promise<void> {
  const label = "路径Q 框内链接";
  const inner = await waitFrameEndingWith(page, "/rec-inner", label);
  await inner.click("#inner-link");
  await inner.waitForURL("**/rec-inner-next", { timeout: 5_000 });
  await waitRecSteps(sink, 2, "框内链接 click 步未上浮", "路径Q");
  expectDeep(
    sink.steps.map((s) => s.kind),
    ["act", "act"],
    `${label} goto`,
    shows(sink.steps),
  );
  const step = actStepAt(sink.steps, 1, label);
  expectDeep(
    actTriple(step),
    ["click", css("#inner-link"), REC_FRAME_PATH],
    label,
    shows(step),
  );
}

/** ③ 主文档点击：recPage.click("#main-btn") → 追加一步 act click，不带 frames
 *  键（主 frame 产物与无帧时代逐字相同） */
async function recQMainClick(page: Page, sink: RecorderSink): Promise<void> {
  const label = "路径Q 主文档点击";
  await page.click("#main-btn");
  await waitRecSteps(sink, 3, "主文档 click 步未上浮", "路径Q");
  const step = actStepAt(sink.steps, 2, label);
  expectDeep(
    actTriple(step),
    ["click", css("#main-btn"), undefined],
    label,
    shows(step),
  );
  if ("frames" in step) {
    fail(
      `${label} frames 键`,
      `主文档点击的步骤带了 frames 键：${shows(step)}`,
    );
  }
}

/** ④ 跨源 iframe：运行时把 #rec-xframe 的 src 指到第二个端口的 /rec-x（不同
 *  端口即不同源），等 #x-btn 可见后点它 → 追加一步 act click，frames 是跨源
 *  iframe 的定位链（路径在父文档里求——跨源可行） */
async function recQCrossFrame(
  page: Page,
  sink: RecorderSink,
  crossPort: number,
): Promise<void> {
  const label = "路径Q 跨源框";
  const crossUrl = `http://127.0.0.1:${crossPort}/rec-x`;
  await page.evaluate((url) => {
    document.querySelector("#rec-xframe")?.setAttribute("src", url);
  }, crossUrl);
  const xFrame = await waitFrameEndingWith(page, "/rec-x", label);
  await xFrame.locator("#x-btn").waitFor({ state: "visible", timeout: 5_000 });
  await xFrame.click("#x-btn");
  await waitRecSteps(sink, 4, "跨源框内 click 步未上浮", "路径Q");
  const step = actStepAt(sink.steps, 3, label);
  expectDeep(
    actTriple(step),
    ["click", css("#x-btn"), [[css("#rec-xframe")]]],
    label,
    shows(step),
  );
}

/** 路径 Q ⑤ 的三个 frame：主 frame、同源子 frame（已落到 /rec-inner-next）、
 *  跨源子 frame（/rec-x）——拾取对会话里全部 frame 生效，三者同进同退 */
async function recQFrames(page: Page, label: string): Promise<Frame[]> {
  const inner = await waitFrameEndingWith(page, "/rec-inner-next", label);
  return [page.mainFrame(), inner, frameEndingWith(page, "/rec-x", label)];
}

/** ⑤ 前置（钉宿主的「跳过从未提交文档的 frame」）：往录制页插一个 src 指向
 *  「只接受连接、永不应答」服务的 iframe——初始导航永不提交的 frame（url()
 *  为空串；对它调 evaluate 不自己返回——PA 批 5 终审修复起 startPick 跳过
 *  它） */
async function recQHangIframe(page: Page, hangPort: number): Promise<void> {
  const label = "路径Q 挂着不应答的 iframe";
  await page.evaluate((port) => {
    const iframe = document.createElement("iframe");
    iframe.id = "rec-hang";
    iframe.src = `http://127.0.0.1:${port}/rec-hang`;
    document.body.appendChild(iframe);
  }, hangPort);
  await waitUntil(
    async () => page.frames().some((f) => f.url() === ""),
    5_000,
    label,
    "挂着不应答的 iframe（url 为空串的 frame）未出现",
  );
}

/** ⑤ 全 frame 拾取——进入：startPick 对会话里全部已提交文档的 frame 求值
 *  （挂着不应答的 iframe 被跳过——限时断言：修复前 startPick 会被这个 frame
 *  挂住不返回，这里 3 秒内不返回即红、不陪它挂），主 frame、同源子 frame、
 *  跨源子 frame 的 overlay 同入拾取态（display: block）；返回同源子 frame
 *  （下一步在它里面拾取） */
async function recQStartPickAll(page: Page, rig: RecorderRig): Promise<Frame> {
  const label = "路径Q 全 frame 拾取";
  const [main, inner, cross] = await recQFrames(page, label);
  await withinBudget(
    rig.host.startPick("locator"),
    REC_PICK_BUDGET_MS,
    label,
    `startPick 在 ${REC_PICK_BUDGET_MS}ms 内未返回（页面上挂着不应答的 iframe——未跳过未提交文档的 frame）`,
  );
  await waitOverlays(
    [main, inner, cross],
    "block",
    label,
    "三个 frame 的 overlay 未同时进入拾取态",
  );
  return inner;
}

/** ⑤ 全 frame 拾取——拾取：子 frame 点 #arrived → onPickResult 恰一条、kind
 *  locator、frames 是子 frame 的路径、定位链尾是被点元素（子 frame 拾取回
 *  空链或错链即红） */
async function recQPickInFrame(
  inner: Frame,
  sink: RecorderSink,
): Promise<void> {
  const label = "路径Q 全 frame 拾取";
  await inner.click("#arrived");
  await waitForCondition(
    () => sink.picks.length >= 1,
    5_000,
    "子 frame 拾取结果未上浮",
    "路径Q",
  );
  const pick = sink.picks[0];
  expectDeep(
    [sink.picks.length, pick?.kind, pick?.frames, pick?.chain.at(-1)],
    [1, "locator", REC_FRAME_PATH, css("#arrived")],
    label,
    shows(sink.picks),
  );
}

/** ⑤ 全 frame 拾取——退出：三个 frame 的 overlay 回到 display: none；拾取窗
 *  已关，再点主文档 #main-btn 录成第 5 步 click，拾取结果不增 */
async function recQAfterPick(page: Page, sink: RecorderSink): Promise<void> {
  const label = "路径Q 拾取后录制";
  await waitOverlays(
    await recQFrames(page, label),
    "none",
    label,
    "三个 frame 的 overlay 未同时退出拾取态",
  );
  await page.click("#main-btn");
  await waitRecSteps(sink, 5, "拾取后主文档 click 步未上浮", "路径Q");
  const step = actStepAt(sink.steps, 4, label);
  expectDeep(
    [actTriple(step), sink.picks.length],
    [["click", css("#main-btn"), undefined], 1],
    label,
    shows(sink.steps),
  );
}

/** 场景 ①–⑤（按表序串行；每步都等步骤流到齐再做下一步）——⑤ 之前先往
 *  录制页挂一个不应答的 iframe */
async function recQScenes(
  page: Page,
  rig: RecorderRig,
  crossPort: number,
  hangPort: number,
): Promise<void> {
  await recQFrameClick(page, rig.sink);
  await recQFrameLink(page, rig.sink);
  await recQMainClick(page, rig.sink);
  await recQCrossFrame(page, rig.sink, crossPort);
  await recQHangIframe(page, hangPort);
  const inner = await recQStartPickAll(page, rig);
  await recQPickInFrame(inner, rig.sink);
  await recQAfterPick(page, rig.sink);
}

/** ⑥ 收口：stop → 五步全 act（全程没有 goto）→ 共性断言（statuses / 往返
 *  零改写） */
async function recQClose(rig: RecorderRig, core: CoreModule): Promise<void> {
  await rig.host.stop();
  expectDeep(
    rig.sink.steps.map((s) => s.kind),
    ["act", "act", "act", "act", "act"],
    "路径Q 步骤序列",
    shows(rig.sink.steps),
  );
  expectRecorderClosed(rig.sink, core, "路径Q");
  pass(
    "路径Q 录制回路 · frame 上下文",
    `headed 真事件录制：框内点击与跨源框内点击带 frames、框内链接录成 click 不产 goto、主文档点击不带 frames 键、全 frame 拾取结果带路径，共 ${rig.sink.steps.length} 步，parseSteps 往返零改写`,
  );
}

/**
 * 路径 Q 入口（PA 批 5 Task 4，spec §10）：录制装配同路径 G（headed 真事件
 * 驱动）；同源夹具用 startActionServers、跨源框页自起第二个端口的服务（不同
 * 端口即不同源）、挂着不应答的 iframe 另起一个永不应答的服务；场景 ①–⑤
 * 串行、⑥ stop 收口后一个 pass。
 */
async function runPathQ(
  chromium: BrowserType,
  resolution: BinaryResolution,
  core: CoreModule,
): Promise<void> {
  const rig = await createRecorderRig(chromium, resolution);
  const servers = await startActionServers();
  const cross = await startPageServer(() => REC_CROSS_PAGE);
  const hang = await startHangingServer();
  await withRecorderRig(
    rig,
    `${servers.originA}/rec`,
    "路径Q",
    [cross, hang, servers],
    async (page) => {
      await recQScenes(page, rig, cross.port, hang.port);
      await recQClose(rig, core);
    },
  );
}

// —— 路径 R：录制回路 · 新动作折叠（PA 批 5 Task 4，spec §10） ——

/** 做一个动作并等步骤流增到 count 条（每个动作之后必等：click 类步骤经
 *  扣留窗放行、input 合并段要等终结事件；动作若多录了步，这一等不会吞掉
 *  ——收尾的序列断言现形）；owner 是失败标签里的路径名 */
async function recAct(
  sink: RecorderSink,
  count: number,
  what: string,
  owner: string,
  action: () => Promise<void>,
): Promise<void> {
  await action();
  await waitRecSteps(sink, count, what, owner);
}

/** 1–4：勾选框 check → uncheck、单选框点 r1 → 点 r2——各录一步（勾选框 /
 *  单选框自身的 click 与 input 不上抛，不再录成 fill + select） */
async function recRToggles(page: Page, sink: RecorderSink): Promise<void> {
  await recAct(sink, 1, "check 步未上浮", "路径R", () => page.check("#cb"));
  await recAct(sink, 2, "uncheck 步未上浮", "路径R", () => page.uncheck("#cb"));
  await recAct(sink, 3, "单选 r1 步未上浮", "路径R", () => page.click("#r1"));
  await recAct(sink, 4, "单选 r2 步未上浮", "路径R", () => page.click("#r2"));
}

/** 5–7：单击（经扣留窗放行）→ 双击（两条 click 被回溯，只多出一步）→ 右键
 *  （之后按 Esc 关掉 headed 窗里可能弹出的原生菜单——脚本只收 Enter 的
 *  keydown，不影响录制产物） */
async function recRClicks(page: Page, sink: RecorderSink): Promise<void> {
  await recAct(sink, 5, "单击步未上浮", "路径R", () => page.click("#main-btn"));
  await recAct(sink, 6, "双击步未上浮", "路径R", () => page.dblclick("#dbl"));
  await recAct(sink, 7, "右键步未上浮", "路径R", () =>
    page.click("#rc", { button: "right" }),
  );
  await page.keyboard.press("Escape");
}

/** 8–9：HTML5 拖放（dragstart 与 drop 配对成一步）→ 文件上传（经 CDP 给
 *  文件输入选两个夹具文件） */
async function recRDragAndUpload(
  page: Page,
  sink: RecorderSink,
  workDir: string,
): Promise<void> {
  await recAct(sink, 8, "拖拽步未上浮", "路径R", () =>
    page.dragAndDrop("#src", "#dst"),
  );
  const files = writeRecUploadFixtures(workDir);
  await recAct(sink, 9, "上传步未上浮", "路径R", () =>
    setRecFilesViaCdp(page, files),
  );
}

/** 上传夹具：workDir 里写两个非空文本文件，返回绝对路径（CDP 选文件要磁盘上
 *  的路径；文件随 main 末尾的 workDir 清理一并删除） */
function writeRecUploadFixtures(workDir: string): string[] {
  return ["rec-a.txt", "rec-b.csv"].map((name) => {
    const file = path.join(workDir, name);
    writeFileSync(file, `PA 批5 路径R 上传夹具：${name}`);
    return file;
  });
}

/** 经 CDP 给 #files 选文件：受信通道——Playwright 的 setInputFiles 与
 *  filechooser.setFiles 派发的 input / change 是不可信事件，过不了注入脚本
 *  的信任门（PA 批 5 计划期实测）；DOM.setFileInputFiles 收磁盘上的绝对路径 */
async function setRecFilesViaCdp(page: Page, files: string[]): Promise<void> {
  const client = await page.context().newCDPSession(page);
  try {
    const { root } = await client.send("DOM.getDocument", { depth: -1 });
    const { nodeId } = await client.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector: "#files",
    });
    await client.send("DOM.setFileInputFiles", { nodeId, files });
  } finally {
    await client.detach().catch(() => {});
  }
}

/** 链接一步的断言：等步骤流到 count 条，第 count 步深等 goto（originA +
 *  REC_R_LINK_PATHS[pathAt]） */
async function expectRLinkGoto(
  sink: RecorderSink,
  count: number,
  originA: string,
  pathAt: number,
  what: string,
): Promise<void> {
  await waitRecSteps(sink, count, what, "路径R");
  expectDeep(
    sink.steps[count - 1],
    { kind: "goto", url: `${originA}${REC_R_LINK_PATHS[pathAt]}` },
    "路径R 链接",
    shows(sink.steps[count - 1]),
  );
}

/** 10–11：主 frame 同源链接（钉注入脚本的主 frame 守卫——PA 批 5 终审修复）：
 *  点 #lnk → 恰一步 goto（click 不上抛）；到回指页后双击 #lnk2 → 仍恰一步
 *  goto（两声 click 与 dblclick 都不上抛）。两次链接操作之间补足 fold 规则 6
 *  的导航去抖窗（REC_LINK_GAP_MS——同 page 间隔内的异 URL navigate 会被丢） */
async function recRLinks(
  page: Page,
  sink: RecorderSink,
  originA: string,
): Promise<void> {
  const clickedAt = Date.now();
  await page.click("#lnk");
  await expectRLinkGoto(sink, 10, originA, 0, "链接单击的 goto 步未上浮");
  await page.waitForURL(`**${REC_R_LINK_PATHS[0]}`, { timeout: 5_000 });
  const gap = REC_LINK_GAP_MS - (Date.now() - clickedAt);
  if (gap > 0) await page.waitForTimeout(gap);
  await page.dblclick("#lnk2");
  await expectRLinkGoto(sink, 11, originA, 1, "链接双击的 goto 步未上浮");
  // 双击的 dblclick 载荷比两声 navigate 晚几毫秒才到宿主（真浏览器实测
  // 1–10ms）：goto 一到就 stop 会把它关在闸外——等导航完成后再让步骤流静一
  // 静，守卫缺失时多出的 act dblclick 步才会在收口的步数断言上现形
  await page.waitForURL(`**${REC_R_LINK_PATHS[1]}`, { timeout: 5_000 });
  await page.waitForTimeout(REC_LINK_SETTLE_MS);
}

/** 路径 R 的前九步（九种被录动作各一步）——主 frame 链接两步在其后 */
const recRActionSteps = (sink: RecorderSink): UitestStep[] =>
  sink.steps.slice(0, REC_R_ACTIONS.length);

/** 动作序列与定位链尾逐项深等（路径 R / S 共用） */
function expectActionTails(
  steps: UitestStep[],
  expectedActions: readonly string[],
  expectedTails: readonly unknown[],
  owner: string,
): void {
  const actions = steps.map((s) => (s.kind === "act" ? s.action : s.kind));
  expectDeep(actions, expectedActions, `${owner} 动作序列`, shows(actions));
  const tails = steps.map((s) =>
    s.kind === "act" ? s.locators.at(-1) : undefined,
  );
  expectDeep(tails, expectedTails, `${owner} 定位链尾`, shows(tails));
}

/** act 步里带 value 的那些 value，按步骤顺序 */
const actValues = (steps: UitestStep[]): string[] =>
  steps.flatMap((s) =>
    s.kind === "act" && s.value !== undefined ? [s.value] : [],
  );

/** 前九步的动作序列与定位链尾逐项深等，且没有任何步带 value 键——整列没有
 *  fill / select：勾选框与文件输入的旧形态 fill "on" / select "C:\fakepath\…"
 *  一出现即红 */
function expectRSequence(steps: UitestStep[]): void {
  expectActionTails(steps, REC_R_ACTIONS, REC_R_TAILS, "路径R");
  expectDeep(actValues(steps), [], "路径R value 键", shows(steps));
}

/** 拖拽步与上传步的部件：drag 的 to 链尾 #dst；upload 的 files 只留文件名
 *  占位（content 空串——录制器不读本机文件内容） */
function expectRParts(steps: UitestStep[]): void {
  const drag = actStepAt(steps, -2, "路径R 拖拽步");
  expectDeep(
    [drag.action, drag.to?.at(-1)],
    ["drag", css("#dst")],
    "路径R 拖拽目标链尾",
    shows(drag),
  );
  const upload = actStepAt(steps, -1, "路径R 上传步");
  expectDeep(
    [upload.action, upload.files],
    ["upload", REC_R_UPLOAD_FILES],
    "路径R 上传占位",
    shows(upload),
  );
}

/** stop 之后的断言（收口在前、断言在后）与通过行：前九步各归其位，其后恰
 *  是链接两步（步数钉死——多出的 click / dblclick 步在这里现形） */
async function recRClose(rig: RecorderRig, core: CoreModule): Promise<void> {
  await rig.host.stop();
  expectRSequence(recRActionSteps(rig.sink));
  expectRParts(recRActionSteps(rig.sink));
  expectDeep(
    rig.sink.steps.length,
    REC_R_ACTIONS.length + REC_R_LINK_PATHS.length,
    "路径R 步数",
    shows(rig.sink.steps),
  );
  expectRecorderClosed(rig.sink, core, "路径R");
  pass(
    "路径R 录制回路 · 新动作折叠",
    "headed 真事件录制：勾选 / 单选 / 单击 / 双击 / 右键 / HTML5 拖放 / 文件上传九步各归其位——勾选框不再录成 fill + select，双击的两条 click 被回溯，上传只留文件名占位",
  );
}

/** 路径 R 入口（PA 批 5 Task 4）：录制装配同路径 G；九步到齐、链接两步之后
 *  才 stop——会话终结后迟到的 binding 载荷会被丢弃，最后一步必须在 stop
 *  之前到达 */
async function runPathR(
  chromium: BrowserType,
  resolution: BinaryResolution,
  workDir: string,
  core: CoreModule,
): Promise<void> {
  const rig = await createRecorderRig(chromium, resolution);
  const servers = await startActionServers();
  await withRecorderRig(
    rig,
    `${servers.originA}/rec-actions`,
    "路径R",
    [servers],
    async (page) => {
      await recRToggles(page, rig.sink);
      await recRClicks(page, rig.sink);
      await recRDragAndUpload(page, rig.sink, workDir);
      await recRLinks(page, rig.sink, servers.originA);
      await recRClose(rig, core);
    },
  );
}

// —— 路径 S：录制回路 · 录表单 → 回放（PA 批 5 补充修复，清偿台账 P2-13） ——

/** 第 1–3 步：点文本框 → 输入 → 点别处——#name 失焦的 change 不上抛（否则这里
 *  会多出一步 act select(#name)） */
async function recSTextBox(page: Page, sink: RecorderSink): Promise<void> {
  await recAct(sink, 1, "点文本框的 click 步未上浮", "路径S", () =>
    page.click("#name"),
  );
  await page.fill("#name", "天枢录制");
  await recAct(
    sink,
    3,
    "文本框的 fill 步与点别处的 click 步未上浮",
    "路径S",
    () => page.click("#inc"),
  );
}

/** 第 4 步：下拉框改选。selectOption 派发的 input / change 是不可信事件、过不了
 *  注入脚本的信任门（PA 批 5 补充修复计划期实测），改用键盘按平台分流（2026-12-21
 *  macOS 实测收口，spec §11 的已知边界就此闭环）：Windows 聚焦后按方向键直接改选
 *  （受信的 input + change 都落在 <select> 上——input 不上抛，恰录一步 act select）；
 *  macOS 方向键弹出原生菜单不改选也不派发事件（本机实测，headed / headless
 *  皆然），改走 Blink 的前导查找——键入选项文案的首个拉丁字母，同样派发受信的
 *  input + change（夹具选项文案带拉丁首字前缀正是为此；其它平台维持方向键） */
async function recSSelect(page: Page, sink: RecorderSink): Promise<void> {
  const changeSelect =
    process.platform === "darwin"
      ? () => page.keyboard.type("b")
      : () => page.keyboard.press("ArrowDown");
  await recAct(sink, 4, "下拉框的 select 步未上浮", "路径S", async () => {
    await page.focus("#color");
    await changeSelect();
  });
}

/** 第 5–6 步：点多行文本 → 输入 → 按 Tab 失焦。Tab 之后没有后续事件，末步 fill
 *  等 stop 冲刷；守卫缺失时 Tab 失焦多出的 act select(#note) 要在 stop 之前到达
 *  才会在收口的序列断言上现形——留一小段静默 */
async function recSTextArea(page: Page, sink: RecorderSink): Promise<void> {
  await recAct(sink, 5, "点多行文本的 click 步未上浮", "路径S", () =>
    page.click("#note"),
  );
  await page.fill("#note", "备注");
  await page.keyboard.press("Tab");
  await page.waitForTimeout(REC_S_TAB_SETTLE_MS);
}

/** 六步的动作、定位链尾、带值步的 value 逐一深等，步数恰为六（多出的
 *  act select / act fill 在这里现形） */
function expectSSequence(steps: UitestStep[]): void {
  expectActionTails(steps, REC_S_ACTIONS, REC_S_TAILS, "路径S");
  expectDeep(actValues(steps), REC_S_VALUES, "路径S 带值步", shows(steps));
  expectDeep(steps.length, REC_S_ACTIONS.length, "路径S 步数", shows(steps));
}

/** 回放一张不带注入脚本的页面并断言全部 passed（页面由调用方开、关） */
async function expectReplayPassed(
  page: Page,
  steps: UitestStep[],
  core: CoreModule,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const driver = core.makePlaywrightDriver(page);
  const result = await core.runTestSteps(driver, steps, { assertUrl });
  if (result.status === "passed") return;
  fail(
    "路径S 回放",
    `status=${result.status}（error=${result.error ?? "-"}）：${JSON.stringify(result.outcomes.map((o) => [o.index, o.status, o.detail]))}`,
  );
}

/** /rec-form 上三个表单控件的当前值 */
function formValuesOf(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => ({
    name: (document.querySelector("#name") as HTMLInputElement).value,
    color: (document.querySelector("#color") as HTMLSelectElement).value,
    note: (document.querySelector("#note") as HTMLTextAreaElement).value,
  }));
}

/** 录下来的六步原样回放到主 E2E 的 headless 浏览器新开的一张页面（不带注入
 *  脚本）：全部 passed，表单三个值与录制时一致 */
async function recSReplay(
  browser: Browser,
  originA: string,
  steps: UitestStep[],
  core: CoreModule,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(`${originA}/rec-form`);
    await expectReplayPassed(page, steps, core, assertUrl);
    const values = await formValuesOf(page);
    expectDeep(
      values,
      REC_S_FORM_VALUES,
      "路径S 回放后的表单值",
      shows(values),
    );
  } finally {
    await context.close().catch(() => {});
  }
}

/** stop 之后的断言与回放（收口在前、断言在后）：六步各归其位，再把录下来的六步
 *  回放到另一张页面（夹具服务由 withRecorderRig 收口，回放要在它之前） */
async function recSClose(
  rig: RecorderRig,
  browser: Browser,
  originA: string,
  core: CoreModule,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  await rig.host.stop();
  expectSSequence(rig.sink.steps);
  expectRecorderClosed(rig.sink, core, "路径S");
  await recSReplay(browser, originA, rig.sink.steps, core, assertUrl);
  pass(
    "路径S 录制回路 · 录表单 → 回放",
    "headed 真事件录制：点文本框 → 输入 → 点别处、下拉框键盘改选、点多行文本 → 输入 → Tab 失焦，恰录六步——文本框失焦不多录 act select、下拉框不多录 act fill；六步回放到新页面全部 passed、表单值一致",
  );
}

/** 路径 S 入口：录制装配同路径 R（编排同 runPathR 的形状，回调体四行） */
async function runPathS(
  browser: Browser,
  chromium: BrowserType,
  resolution: BinaryResolution,
  core: CoreModule,
  assertUrl: (url: string) => string | null,
): Promise<void> {
  const rig = await createRecorderRig(chromium, resolution);
  const servers = await startActionServers();
  await withRecorderRig(
    rig,
    `${servers.originA}/rec-form`,
    "路径S",
    [servers],
    async (page) => {
      await recSTextBox(page, rig.sink);
      await recSSelect(page, rig.sink);
      await recSTextArea(page, rig.sink);
      await recSClose(rig, browser, servers.originA, core, assertUrl);
    },
  );
}

// —— 路径 T：目录与本地字段（DR 批1 Task 4 修复轮 1）、新建与复制（DR 批1
// Task 5）、版本记录（DR 批1 Task 6）——真引擎行为的仓内回归钉 ——

/** 路径 T 用例的种子步（单 goto；本路径不重放，只借 createCase 落行） */
const PATH_T_SEED_STEPS = JSON.stringify([
  { kind: "goto", url: "http://127.0.0.1:9/" } satisfies UitestStep,
]);
/** 路径 T 钉给用例 updatedAt 的旧时间——明显不同于当前，免得「同一毫秒
 *  内刷新了也相等」的空真（路径 M 场景 3b 同法） */
const PATH_T_PINNED_UPDATED_AT = new Date("2020-01-01T00:00:00.000Z");

/** 目录行（uitest.repo TestFolderRow） */
type PathTFolder = Awaited<ReturnType<typeof UitestRepo.createFolder>>;
/** 用例行（uitest.repo TestCaseRow） */
type PathTCaseRow = NonNullable<Awaited<ReturnType<typeof UitestRepo.getCase>>>;
/** 批量三通道出参 */
interface PathTBatchResult {
  updated: number;
  skipped: number;
}
/** 删目录出参（两个计数） */
interface PathTDeleteResult {
  movedCases: number;
  movedFolders: number;
}
/** 路径 T 五个场景共用的取证面：真 prisma、真仓储、经 token 的通道直调 */
interface PathTDeps {
  workspaceId: number;
  prisma: typeof import("../../../electron/commons/prisma-client.ts").default;
  UitestRepo: typeof UitestRepo;
  /** 经已注册的通道 handler 调（handleUser：末参 token，剥出 userId 注入） */
  call: <T>(channel: string, ...args: unknown[]) => Promise<T>;
  /** 通道被拒时带回错误；没拒回 undefined（调用点自己判） */
  rejectionOf: (
    channel: string,
    ...args: unknown[]
  ) => Promise<Error | undefined>;
  /** 期望通道被拒且报错文案逐字等于 expected（渲染层 toast 的就是它） */
  expectRejected: (
    label: string,
    channel: string,
    input: unknown,
    expected: string,
  ) => Promise<void>;
  /** 经 uitest:folderCreate 建目录（三个场景共用） */
  createFolder: (name: string, parentId: number) => Promise<PathTFolder>;
}

/** 场景①：目录——根下建 → 子目录 → 同层重名 → 改名撞名（建同级后改名去撞
 *  它、改回原名、改成新名字）→ 深度上限 → 列表序；回根目录（场景②把用例
 *  移进去） */
async function pathTFolderCrud(deps: PathTDeps): Promise<PathTFolder> {
  const { workspaceId, call, expectRejected, createFolder, rejectionOf } = deps;
  const root = await createFolder("e2e 批1-登录", 0);
  const child = await createFolder("e2e 批1-扫码", root.id);
  // 同层重名：根下与子目录下各一次——唯一索引真触发、P2002 转成可读文案
  await expectRejected(
    "路径T 同层重名（根下）",
    "uitest:folderCreate",
    { workspaceId, name: "e2e 批1-登录", parentId: 0 },
    "同一目录下已有同名目录",
  );
  await expectRejected(
    "路径T 同层重名（子目录下）",
    "uitest:folderCreate",
    { workspaceId, name: "e2e 批1-扫码", parentId: root.id },
    "同一目录下已有同名目录",
  );
  // 改名撞名（DR11「重名报错、不自动改名」；台账 P3-65）：重名按「同一个
  // 父目录下的别的目录」判——先在 root 下给 child 建一个同级，再拿改名去撞
  // 它；位置参数的通道用 rejectionOf 直接判。改名成功放在两条 folderCreate
  // 撞名之后：放在前面，root 下就没有「e2e 批1-扫码」可撞了
  const sibling = await createFolder("e2e 批1-同级", root.id);
  const clash = await rejectionOf(
    "uitest:folderRename",
    child.id,
    sibling.name,
  );
  if (!clash || clash.message !== "同一目录下已有同名目录") {
    fail(
      "路径T 改名撞名",
      `uitest:folderRename 期望被拒（「同一目录下已有同名目录」）实际${clash ? `报「${clash.message}」` : "成功"}`,
    );
  }
  const kept = await call<PathTFolder>(
    "uitest:folderRename",
    child.id,
    "e2e 批1-扫码",
  );
  deepStrictEqual(
    [kept.id, kept.name],
    [child.id, "e2e 批1-扫码"],
    "路径T 改回原名：改回自己现在的名字不算重名，回行的 id 与 name 应原样",
  );
  const renamed = await call<PathTFolder>(
    "uitest:folderRename",
    child.id,
    "e2e 批1-扫码登录",
  );
  deepStrictEqual(
    renamed.name,
    "e2e 批1-扫码登录",
    "路径T 改名成功：回行的 name 应是新名字",
  );
  const level3 = await createFolder("e2e 批1-第3层", child.id);
  const level4 = await createFolder("e2e 批1-第4层", level3.id);
  await expectRejected(
    "路径T 深度上限",
    "uitest:folderCreate",
    { workspaceId, name: "e2e 批1-第5层", parentId: level4.id },
    "目录层级不能超过 4 层",
  );
  deepStrictEqual(
    (await call<PathTFolder[]>("uitest:folderList", workspaceId)).map(
      (folder) => [folder.parentId, folder.name],
    ),
    [
      [0, "e2e 批1-登录"],
      [root.id, "e2e 批1-同级"],
      [root.id, "e2e 批1-扫码登录"],
      [child.id, "e2e 批1-第3层"],
      [level3.id, "e2e 批1-第4层"],
    ],
    "目录列表应恰是五个合法目录（重名与超限的没落行），parentId 升序、同级 name 升序（「同」在「扫」前）",
  );
  return root;
}

/** 场景②：本地字段——updatedAt 钉旧时间后改优先级 / 移进目录 / 移到未分组
 *  都不翻新；他空间用例 id 不被改（updated 不计它） */
async function pathTLocalFields(
  deps: PathTDeps,
  root: PathTFolder,
): Promise<void> {
  const { workspaceId, prisma, UitestRepo, call } = deps;
  const localCase = await UitestRepo.createCase({
    userId: PATH_D_UID,
    workspaceId,
    name: "e2e 批1-本地字段",
    stepsJson: PATH_T_SEED_STEPS,
  });
  const otherWsCase = await UitestRepo.createCase({
    userId: PATH_D_UID,
    workspaceId: PATH_T_OTHER_WORKSPACE_ID,
    name: "e2e 批1-他空间用例",
    stepsJson: PATH_T_SEED_STEPS,
  });
  const pinnedUpdatedAtMs = PATH_T_PINNED_UPDATED_AT.getTime();
  await prisma.testCase.update({
    where: { id: localCase.id },
    data: { updatedAt: PATH_T_PINNED_UPDATED_AT },
  });
  /** 本地字段三个列的取证面（每次裸写之后读回比对） */
  const readLocal = async () => {
    const row = await prisma.testCase.findUniqueOrThrow({
      where: { id: localCase.id },
    });
    return {
      priority: row.priority,
      folderId: row.folderId,
      updatedAtMs: row.updatedAt.getTime(),
    };
  };
  deepStrictEqual(
    (await readLocal()).updatedAtMs,
    pinnedUpdatedAtMs,
    "旧时间应已写进用例的 updatedAt（否则「不变」断言空真）",
  );
  const caseIds = [localCase.id, otherWsCase.id];
  deepStrictEqual(
    await call<PathTBatchResult>("uitest:caseSetPriority", {
      workspaceId,
      caseIds,
      priority: 2,
    }),
    { updated: 1, skipped: 1 },
    "caseSetPriority：他空间用例 id 计入 skipped",
  );
  deepStrictEqual(
    await call<PathTBatchResult>("uitest:caseSetFolder", {
      workspaceId,
      caseIds,
      folderId: root.id,
    }),
    { updated: 1, skipped: 1 },
    "caseSetFolder：他空间用例 id 计入 skipped",
  );
  deepStrictEqual(
    await readLocal(),
    { priority: 2, folderId: root.id, updatedAtMs: pinnedUpdatedAtMs },
    "改优先级、移进目录后 updatedAt 应仍是钉住的旧时间（裸 UPDATE 不翻新）",
  );
  const otherRow = await prisma.testCase.findUniqueOrThrow({
    where: { id: otherWsCase.id },
  });
  deepStrictEqual(
    { priority: otherRow.priority, folderId: otherRow.folderId },
    { priority: null, folderId: null },
    "他空间用例的 priority / folderId 应原样",
  );
  // 移到未分组：folderId=null 走绑定参数；语句只写 folderId，priority 不动
  deepStrictEqual(
    await call<PathTBatchResult>("uitest:caseSetFolder", {
      workspaceId,
      caseIds: [localCase.id],
      folderId: null,
    }),
    { updated: 1, skipped: 0 },
    "移到未分组的出参",
  );
  deepStrictEqual(
    await readLocal(),
    { priority: 2, folderId: null, updatedAtMs: pinnedUpdatedAtMs },
    "移到未分组后 folderId 读回 null，priority 与 updatedAt 不动",
  );
}

/** 场景③：删目录——常规删（用例移未分组且 updatedAt 不动、子目录上移一
 *  级、目录行删除）；子目录与被删目录同名照删；叔目录撞名被拒且数据未变 */
async function pathTDeleteFolder(deps: PathTDeps): Promise<void> {
  const { workspaceId, prisma, UitestRepo, call, rejectionOf, createFolder } =
    deps;
  /** 目录的上级（行已删回 null） */
  const parentOf = async (id: number) =>
    (await prisma.testFolder.findUnique({ where: { id } }))?.parentId ?? null;
  const localCase = await UitestRepo.createCase({
    userId: PATH_D_UID,
    workspaceId,
    name: "e2e 批1-删目录",
    stepsJson: PATH_T_SEED_STEPS,
  });
  await prisma.testCase.update({
    where: { id: localCase.id },
    data: { updatedAt: PATH_T_PINNED_UPDATED_AT },
  });
  const pinnedUpdatedAtMs = PATH_T_PINNED_UPDATED_AT.getTime();
  /** 用例两个列的取证面 */
  const readCase = async () => {
    const row = await prisma.testCase.findUniqueOrThrow({
      where: { id: localCase.id },
    });
    return { folderId: row.folderId, updatedAtMs: row.updatedAt.getTime() };
  };
  const moveCaseInto = async (folderId: number, what: string) => {
    deepStrictEqual(
      await call<PathTBatchResult>("uitest:caseSetFolder", {
        workspaceId,
        caseIds: [localCase.id],
        folderId,
      }),
      { updated: 1, skipped: 0 },
      what,
    );
  };
  // a. 常规删：目录下一个用例、一个子目录
  const parent = await createFolder("e2e 批1-上级", 0);
  const victim = await createFolder("e2e 批1-被删", parent.id);
  const sub = await createFolder("e2e 批1-子目录", victim.id);
  await moveCaseInto(victim.id, "用例移进待删目录");
  deepStrictEqual(
    await call<PathTDeleteResult>("uitest:folderDelete", victim.id),
    { movedCases: 1, movedFolders: 1 },
    "常规删目录的两个计数",
  );
  deepStrictEqual(
    {
      ...(await readCase()),
      sub: await parentOf(sub.id),
      victim: await parentOf(victim.id),
    },
    {
      folderId: null,
      updatedAtMs: pinnedUpdatedAtMs,
      sub: parent.id,
      victim: null,
    },
    "常规删后：用例移未分组且 updatedAt 不动、子目录上移一级、目录行已删",
  );
  // b. 子目录与被删目录同名：不算撞——事务内先删目录行再上移，同名子目录
  //    接管上级下的名字（先上移后删则撞被删目录自己那行的唯一索引）
  const sameOuter = await createFolder("e2e 批1-同名", 0);
  const sameInner = await createFolder("e2e 批1-同名", sameOuter.id);
  deepStrictEqual(
    await call<PathTDeleteResult>("uitest:folderDelete", sameOuter.id),
    { movedCases: 0, movedFolders: 1 },
    "子目录与被删目录同名：照常删",
  );
  deepStrictEqual(await parentOf(sameInner.id), 0, "同名子目录应落到根下");
  // c. 叔目录撞名：根下已有「e2e 批1-撞名」，被删目录下也有一个——上移
  //    后同层重名。这一腿走的是预检（requireMovableChildren：文案带撞名的
  //    子目录名、不进事务），下面的「数据未变」是预检拦下的结果。预检之后
  //    并发窄窗里的事务内兜底（P2002 → 不带名字的同一句文案 → 事务回滚）
  //    这条 E2E 没有走到——只有 uitest-repo.test 的 mock 证（台账 P3-53）。
  //    先取证数据未变，再断言文案
  await createFolder("e2e 批1-撞名", 0);
  const clashVictim = await createFolder("e2e 批1-要删的", 0);
  const clashChild = await createFolder("e2e 批1-撞名", clashVictim.id);
  await moveCaseInto(clashVictim.id, "用例移进待删目录（撞名场景）");
  const clashError = await rejectionOf("uitest:folderDelete", clashVictim.id);
  deepStrictEqual(
    {
      child: await parentOf(clashChild.id),
      victim: await parentOf(clashVictim.id),
      ...(await readCase()),
    },
    {
      child: clashVictim.id,
      victim: 0,
      folderId: clashVictim.id,
      updatedAtMs: pinnedUpdatedAtMs,
    },
    "撞名删被拒后：子目录没上移、目录行还在、用例的 folderId 没动",
  );
  if (!clashError) {
    fail(
      "路径T 撞名拒绝",
      "删「e2e 批1-要删的」期望被拒（子目录上移撞叔目录），实际成功",
    );
  }
  const expected =
    "子目录「e2e 批1-撞名」上移后与上级目录下的目录重名，请先重命名";
  if (clashError.message !== expected) {
    fail("路径T 撞名文案", `期望「${expected}」实为「${clashError.message}」`);
  }
}

/** 场景④：新建带目录与优先级、复制用例（DR 批1 Task 5）——uitest:caseCreate
 *  带目录与优先级建后读回；目录在本人另一工作空间 → 被拒、不建行；
 *  uitest:caseDuplicate 照抄六个内容字段（名称换新）/ 凭据两列 / 目录 /
 *  优先级，centralId 为 null；folderId=null → 副本放到未分组；只带登录态
 *  文件路径的老用例、团队只读行作源各一步；他人的用例 id → not found；
 *  指定他人的目录 / 他空间的目录 → 被拒——被拒的三种都不建行。
 *  源用例带齐凭据 / 目录 / 优先级，否则「照抄」断言空真 */
async function pathTCreateAndDuplicate(deps: PathTDeps): Promise<void> {
  const { workspaceId, prisma, UitestRepo, call, rejectionOf, createFolder } =
    deps;
  const readRow = (id: number) =>
    prisma.testCase.findUniqueOrThrow({ where: { id } });
  /** 行的照抄面：六个内容字段 + 凭据两列 / 目录 / 优先级 + 归属 + 只读标记 */
  const copyFace = (row: Awaited<ReturnType<typeof readRow>>) => ({
    userId: row.userId,
    workspaceId: row.workspaceId,
    name: row.name,
    baseUrl: row.baseUrl,
    description: row.description,
    tagsJson: row.tagsJson,
    stepsJson: row.stepsJson,
    configJson: row.configJson,
    credentialId: row.credentialId,
    storageStateRelPath: row.storageStateRelPath,
    folderId: row.folderId,
    priority: row.priority,
    centralId: row.centralId,
  });
  /** 期望通道被拒且文案逐字等于 expected，并且没有留下叫 leakedName 的行
   *  （名称在一次性数据根里唯一） */
  const expectRejectedWithoutRow = async (
    label: string,
    channel: string,
    args: unknown[],
    expected: string,
    leakedName: string,
  ): Promise<void> => {
    const error = await rejectionOf(channel, ...args);
    if (!error) {
      fail(label, `${channel} 期望被拒（「${expected}」）实际成功`);
    }
    if (error.message !== expected) {
      fail(label, `${channel} 期望报「${expected}」实为「${error.message}」`);
    }
    const leaked = await prisma.testCase.findFirst({
      where: { name: leakedName },
    });
    if (leaked) {
      fail(label, `被拒的调用留下了行「${leakedName}」（id ${leaked.id}）`);
    }
  };

  // a. 新建带目录与优先级（priority=0 是 P0——真值判断会把它当成没给）
  const folder = await createFolder("e2e 批1-新建与复制", 0);
  const created = await call<PathTCaseRow>("uitest:caseCreate", {
    workspaceId,
    name: "e2e 批1-带目录新建",
    folderId: folder.id,
    priority: 0,
  });
  const createdRow = await readRow(created.id);
  deepStrictEqual(
    {
      userId: createdRow.userId,
      workspaceId: createdRow.workspaceId,
      folderId: createdRow.folderId,
      priority: createdRow.priority,
      version: createdRow.version,
    },
    {
      userId: PATH_D_UID,
      workspaceId,
      folderId: folder.id,
      priority: 0,
      version: 1,
    },
    "caseCreate 带目录与优先级：真库读回应是 folderId / priority=0 / version=1",
  );
  // b. 目录在本人另一工作空间 → 被拒、不建行
  const otherWsFolder = await prisma.testFolder.create({
    data: {
      userId: PATH_D_UID,
      workspaceId: PATH_T_OTHER_WORKSPACE_ID,
      parentId: 0,
      name: "e2e 批1-他空间目录",
    },
  });
  await expectRejectedWithoutRow(
    "路径T 新建指定他空间目录",
    "uitest:caseCreate",
    [{ workspaceId, name: "e2e 批1-越权新建", folderId: otherWsFolder.id }],
    "目录不存在或无权访问",
    "e2e 批1-越权新建",
  );

  // c. 复制：六个内容字段（名称换成新名）、凭据两列、目录、优先级照抄，
  //    centralId 为 null（私有行）
  const credential = await UitestRepo.createCredential(
    PATH_D_UID,
    "e2e 批1-复制凭据",
    "enc:v1:AAAA",
  );
  const content = {
    baseUrl: "http://example.com",
    description: "下单主流程",
    tagsJson: '["冒烟"]',
    stepsJson: PATH_T_SEED_STEPS,
    configJson: '{"vars":{"u":"a"}}',
  };
  const source = await UitestRepo.createCase({
    userId: PATH_D_UID,
    workspaceId,
    name: "e2e 批1-复制源",
    ...content,
    credentialId: credential.id,
    storageStateRelPath: null,
    folderId: folder.id,
    priority: 2,
  });
  const sourceFace = {
    userId: PATH_D_UID,
    workspaceId,
    name: "e2e 批1-复制源",
    ...content,
    credentialId: credential.id,
    storageStateRelPath: null,
    folderId: folder.id,
    priority: 2,
    centralId: null,
  };
  deepStrictEqual(
    copyFace(await readRow(source.id)),
    sourceFace,
    "复制源应带着六个内容字段、凭据、目录、优先级（否则「照抄」断言空真）",
  );
  const copy = await call<PathTCaseRow>("uitest:caseDuplicate", source.id, {
    name: "e2e 批1-复制源 (副本)",
  });
  const copyRow = await readRow(copy.id);
  deepStrictEqual(
    { ...copyFace(copyRow), isNewRow: copyRow.id !== source.id },
    {
      ...sourceFace,
      name: "e2e 批1-复制源 (副本)",
      isNewRow: true,
    },
    "复制：六个内容字段（名称换新）/ 凭据两列 / 目录 / 优先级照抄，centralId 为 null，且是新行",
  );
  // d. folderId=null → 副本放到未分组（不传才是照抄源目录，见 c）
  const ungrouped = await call<PathTCaseRow>(
    "uitest:caseDuplicate",
    source.id,
    {
      name: "e2e 批1-复制源 (未分组副本)",
      folderId: null,
    },
  );
  const ungroupedRow = await readRow(ungrouped.id);
  deepStrictEqual(
    {
      name: ungroupedRow.name,
      folderId: ungroupedRow.folderId,
      priority: ungroupedRow.priority,
      stepsJson: ungroupedRow.stepsJson,
    },
    {
      name: "e2e 批1-复制源 (未分组副本)",
      folderId: null,
      priority: 2,
      stepsJson: PATH_T_SEED_STEPS,
    },
    "复制时 folderId=null：副本落到未分组，其余照抄",
  );

  // e. 老用例作源（vault 之前的数据：没有凭据引用，只带登录态文件路径——
  //    读侧 resolveStorageState 回落它）：直接插一行旧版本写法的行；副本
  //    原样带上路径，否则副本能建出来但重放时静默变成匿名
  const legacyRelPath = "uitest/storage-states/e2e-legacy.json";
  const legacySource = await prisma.testCase.create({
    data: {
      userId: PATH_D_UID,
      workspaceId,
      name: "e2e 批1-老用例",
      stepsJson: PATH_T_SEED_STEPS,
      storageStateRelPath: legacyRelPath,
    },
  });
  const legacySourceRow = await readRow(legacySource.id);
  deepStrictEqual(
    {
      storageStateRelPath: legacySourceRow.storageStateRelPath,
      credentialId: legacySourceRow.credentialId,
    },
    { storageStateRelPath: legacyRelPath, credentialId: null },
    "老用例源行只带登录态文件路径、没有凭据引用（否则照抄断言空真）",
  );
  const legacyCopy = await call<PathTCaseRow>(
    "uitest:caseDuplicate",
    legacySource.id,
    { name: "e2e 批1-老用例 (副本)" },
  );
  const legacyCopyRow = await readRow(legacyCopy.id);
  deepStrictEqual(
    {
      name: legacyCopyRow.name,
      storageStateRelPath: legacyCopyRow.storageStateRelPath,
      credentialId: legacyCopyRow.credentialId,
      stepsJson: legacyCopyRow.stepsJson,
    },
    {
      name: "e2e 批1-老用例 (副本)",
      storageStateRelPath: legacyRelPath,
      credentialId: null,
      stepsJson: PATH_T_SEED_STEPS,
    },
    "复制只带登录态文件路径的老用例：副本原样带上该路径（凭据照抄，DR26）",
  );
  // f. 团队只读行作源（DR26 的头号场景）：副本是私有行——centralId 为 null
  const teamSource = await UitestRepo.upsertCentralCache(
    PATH_D_UID,
    workspaceId,
    {
      centralId: "e2e-dup-team-source",
      name: "e2e 批1-团队用例",
      baseUrl: "http://example.com",
      stepsJson: PATH_T_SEED_STEPS,
    },
  );
  deepStrictEqual(
    (await readRow(teamSource.caseId)).centralId,
    "e2e-dup-team-source",
    "团队只读源行应带着 centralId（否则「副本是私有行」断言空真）",
  );
  const teamCopy = await call<PathTCaseRow>(
    "uitest:caseDuplicate",
    teamSource.caseId,
    { name: "e2e 批1-团队用例 (副本)" },
  );
  const teamCopyRow = await readRow(teamCopy.id);
  deepStrictEqual(
    {
      userId: teamCopyRow.userId,
      workspaceId: teamCopyRow.workspaceId,
      centralId: teamCopyRow.centralId,
      name: teamCopyRow.name,
      baseUrl: teamCopyRow.baseUrl,
      stepsJson: teamCopyRow.stepsJson,
    },
    {
      userId: PATH_D_UID,
      workspaceId,
      centralId: null,
      name: "e2e 批1-团队用例 (副本)",
      baseUrl: "http://example.com",
      stepsJson: PATH_T_SEED_STEPS,
    },
    "复制团队只读行：副本是私有行（centralId 为 null），内容照抄、落在同一工作空间",
  );

  // g. 他人的用例 id → not found、不建行
  const otherUserCase = await UitestRepo.createCase({
    userId: PATH_T_OTHER_UID,
    workspaceId,
    name: "e2e 批1-他人的用例",
    stepsJson: PATH_T_SEED_STEPS,
  });
  deepStrictEqual(
    (await readRow(otherUserCase.id)).userId,
    PATH_T_OTHER_UID,
    "他人的用例行在场且属于他人（否则 not found 断言空真）",
  );
  await expectRejectedWithoutRow(
    "路径T 复制他人用例",
    "uitest:caseDuplicate",
    [otherUserCase.id, { name: "e2e 批1-他人用例的副本" }],
    `uitest case ${otherUserCase.id} not found`,
    "e2e 批1-他人用例的副本",
  );
  // h. 指定他人的目录 / 他空间的目录 → 被拒、不建行
  const otherUserFolder = await prisma.testFolder.create({
    data: {
      userId: PATH_T_OTHER_UID,
      workspaceId,
      parentId: 0,
      name: "e2e 批1-他人目录",
    },
  });
  for (const [what, target] of [
    ["他人的目录", otherUserFolder],
    ["他空间的目录", otherWsFolder],
  ] as const) {
    await expectRejectedWithoutRow(
      `路径T 复制到${what}`,
      "uitest:caseDuplicate",
      [source.id, { name: "e2e 批1-越权副本", folderId: target.id }],
      "目录不存在或无权访问",
      "e2e 批1-越权副本",
    );
  }
  // 收口：源用例名下恰有源、照抄副本、未分组副本三行
  const underSourceName = await prisma.testCase.findMany({
    where: { name: { startsWith: "e2e 批1-复制源" } },
    select: { name: true },
    orderBy: { id: "asc" },
  });
  deepStrictEqual(
    underSourceName.map((row) => row.name),
    ["e2e 批1-复制源", "e2e 批1-复制源 (副本)", "e2e 批1-复制源 (未分组副本)"],
    "源用例名下恰有三行——被拒的调用一个都没建行",
  );
}

/** 场景⑤：版本记录（DR 批1 Task 6，DR61/DR62/DR64/DR65）——单测的 prisma 是
 *  桩，而版本写入失败按规格只记日志（形状错了会静默），真引擎上要有牙：
 *  caseCreate 落第 1 版（human，快照是建时的名字）→ caseUpdate 改名加一版
 *  （快照是新名）→ 同名再存、只改启停都不产生版本 → 团队同步内容没变不
 *  产生版本、改了步骤产生一版（team）→ 版本到 31 时裁掉最旧的、恰留 30
 *  （CASE_VERSION_KEEP，清欠批 2026-12-28 从 100 降）
 *  → caseDelete 连带删版本行。版本行经真 prisma 取证（自增是否真落库、
 *  唯一索引 (caseId, version) 下第 1 版恰一行、裁剪真删行）。 */
async function pathTVersionRecord(deps: PathTDeps): Promise<void> {
  const { workspaceId, prisma, UitestRepo, call } = deps;
  /** 用例的版本面取证：用例行的 version + 版本行（version 升序的
   *  [版本, 来源, 名字]） */
  const versionFace = async (caseId: number) => {
    const [caseRow, versions] = await Promise.all([
      prisma.testCase.findUniqueOrThrow({ where: { id: caseId } }),
      prisma.testCaseVersion.findMany({
        where: { caseId },
        orderBy: { version: "asc" },
      }),
    ]);
    return {
      version: caseRow.version,
      versions: versions.map(
        (row) => [row.version, row.source, row.name] as const,
      ),
    };
  };
  const SEED_NAME = "e2e 批1-版本用例";
  const RENAMED = "e2e 批1-版本用例（改名）";

  // a. 新建：版本表恰一行 v1 / human，快照的 name 是建时的名字
  const created = await call<PathTCaseRow>("uitest:caseCreate", {
    workspaceId,
    name: SEED_NAME,
    stepsJson: PATH_T_SEED_STEPS,
  });
  deepStrictEqual(
    await versionFace(created.id),
    { version: 1, versions: [[1, "human", SEED_NAME]] },
    "caseCreate 后：用例 version=1，版本表恰一行 v1 / human / 建时的名字",
  );

  // b. 改名称：用例 version=2，版本表多一行 v2 / 新名
  await call<PathTCaseRow>("uitest:caseUpdate", created.id, {
    name: RENAMED,
  });
  const afterRename = {
    version: 2,
    versions: [
      [1, "human", SEED_NAME],
      [2, "human", RENAMED],
    ],
  };
  deepStrictEqual(
    await versionFace(created.id),
    afterRename,
    "caseUpdate 改名后：用例 version=2，版本表多一行 v2 / 新名",
  );

  // c. 同名再存一次、只改启停：version 不变、版本表行数不变（启停读回
  //    false——证明写真的发生了，「版本不变」不是空真）
  await call<PathTCaseRow>("uitest:caseUpdate", created.id, {
    name: RENAMED,
  });
  deepStrictEqual(
    await call<PathTBatchResult>("uitest:caseSetEnabled", {
      caseIds: [created.id],
      enabled: false,
    }),
    { updated: 1, skipped: 0 },
    "caseSetEnabled 的出参",
  );
  const disabledRow = await prisma.testCase.findUniqueOrThrow({
    where: { id: created.id },
    select: { enabled: true },
  });
  deepStrictEqual(
    { enabled: disabledRow.enabled, ...(await versionFace(created.id)) },
    { enabled: false, ...afterRename },
    "同名再存、只改启停：启停真改了，用例 version 与版本表行数都不变",
  );

  // d. 团队同步：同入参调两次 → 恰一行 v1 / team；换一次步骤内容再调 →
  //    多一行 v2 / team，快照是刷新后的步骤
  const TEAM_NAME = "e2e 批1-团队版本用例";
  const centralInput = {
    centralId: "e2e-version-team",
    name: TEAM_NAME,
    baseUrl: "http://example.com",
    stepsJson: PATH_T_SEED_STEPS,
  };
  const team = await UitestRepo.upsertCentralCache(
    PATH_D_UID,
    workspaceId,
    centralInput,
  );
  deepStrictEqual(
    await UitestRepo.upsertCentralCache(PATH_D_UID, workspaceId, centralInput),
    { caseId: team.caseId, created: false },
    "第二次同步应命中第一次建的缓存行（created=false）",
  );
  deepStrictEqual(
    await versionFace(team.caseId),
    { version: 1, versions: [[1, "team", TEAM_NAME]] },
    "团队同步内容完全相同：版本表恰一行 v1 / team",
  );
  const nextSteps = JSON.stringify([
    { kind: "goto", url: "http://127.0.0.1:9/v2" } satisfies UitestStep,
  ]);
  await UitestRepo.upsertCentralCache(PATH_D_UID, workspaceId, {
    ...centralInput,
    stepsJson: nextSteps,
  });
  deepStrictEqual(
    await versionFace(team.caseId),
    {
      version: 2,
      versions: [
        [1, "team", TEAM_NAME],
        [2, "team", TEAM_NAME],
      ],
    },
    "团队同步改了步骤：用例 version=2，版本表多一行 v2 / team",
  );
  deepStrictEqual(
    (
      await prisma.testCaseVersion.findUniqueOrThrow({
        where: { caseId_version: { caseId: team.caseId, version: 2 } },
      })
    ).stepsJson,
    nextSteps,
    "团队同步的第 2 版快照应是刷新后的步骤",
  );

  // e. 裁剪边界（DR65：每个用例最多留 CASE_VERSION_KEEP=30 版，清欠批
  //    2026-12-28 从 100 降）：直接插满 30 行版本行（version 1..30）并把
  //    用例 version 置成 30，再经 handler 改一次名称 → version=31，最旧的
  //    v1 被裁掉，剩 2..31 恰 30 行
  const FAT_NAME = "e2e 批1-裁剪用例";
  const FAT_RENAMED = "e2e 批1-裁剪用例（改名）";
  const fat = await prisma.testCase.create({
    data: {
      userId: PATH_D_UID,
      workspaceId,
      name: FAT_NAME,
      stepsJson: PATH_T_SEED_STEPS,
      version: 30,
    },
  });
  await prisma.testCaseVersion.createMany({
    data: Array.from({ length: 30 }, (_, i) => ({
      userId: PATH_D_UID,
      caseId: fat.id,
      version: i + 1,
      source: "human",
      name: FAT_NAME,
      stepsJson: PATH_T_SEED_STEPS,
    })),
  });
  const seeded = await versionFace(fat.id);
  deepStrictEqual(
    {
      version: seeded.version,
      count: seeded.versions.length,
      first: seeded.versions[0]?.[0],
      last: seeded.versions.at(-1)?.[0],
    },
    { version: 30, count: 30, first: 1, last: 30 },
    "裁剪场景的前置：用例 version=30、版本表 1..30 恰 30 行（否则后面的断言空真）",
  );
  await call<PathTCaseRow>("uitest:caseUpdate", fat.id, {
    name: FAT_RENAMED,
  });
  // 首尾 + 行数 + 唯一索引 (caseId, version)：30 行落在 [2, 31] 里即恰是
  // 2..31——最旧的 v1 被裁掉
  const pruned = await versionFace(fat.id);
  deepStrictEqual(
    {
      version: pruned.version,
      count: pruned.versions.length,
      first: pruned.versions[0],
      last: pruned.versions.at(-1),
    },
    {
      version: 31,
      count: 30,
      first: [2, "human", FAT_NAME],
      last: [31, "human", FAT_RENAMED],
    },
    "版本到 31：最旧的 v1 被裁掉，版本表剩 2..31 恰 30 行，第 31 版快照是新名",
  );

  // f. 删用例：版本行一并没了——两种有版本的用例各删一次（上面已取证它们
  //    分别有 2 行、30 行版本行，「删后为 0」不是空真）
  for (const [what, caseId] of [
    ["改名用例", created.id],
    ["裁剪用例", fat.id],
  ] as const) {
    deepStrictEqual(
      await call<number>("uitest:caseDelete", caseId),
      1,
      `caseDelete（${what}）的出参`,
    );
    deepStrictEqual(
      await prisma.testCaseVersion.count({ where: { caseId } }),
      0,
      `删${what}后它的版本行应一并没了`,
    );
  }
}

/**
 * 路径 T / U / V 共用：真 prisma + 已注册的通道 handler + token
 * （registerUitestIpc → stub handlers map → generateUserToken 真签发，路径 M
 * caseRunStats 直调同形）。call 经 handleUser 注册的包装调：末参 token、
 * 剥出 userId 注入——通道看到的 userId 恒是签 token 的那个用户：缺省
 * PATH_D_UID；路径 V 的归属腿另给一个 userId（那个用户得在 user 表里有行
 * ——verifyUserId 验签后回查）
 */
async function makeRegisteredCaller(
  workspaceId: number,
  user: { id: number; username: string } = {
    id: PATH_D_UID,
    username: "uitest-e2e",
  },
): Promise<{
  prisma: typeof import("../../../electron/commons/prisma-client.ts").default;
  workspaceId: number;
  call: <T>(channel: string, ...args: unknown[]) => Promise<T>;
  rejectionOf: (
    channel: string,
    ...args: unknown[]
  ) => Promise<Error | undefined>;
}> {
  const prisma = (await import("../../../electron/commons/prisma-client.ts"))
    .default;
  const { registerUitestIpc } =
    await import("../../../electron/domains/ai/uitest/uitest-ipc.ts");
  const { generateUserToken } =
    await import("../../../electron/commons/ipc-user.ts");
  registerUitestIpc(); // 幂等覆盖重取（路径 E/L/M 先例）
  const electronStub = (await import("electron")) as unknown as {
    ipcMain: { __handlers: Map<string, (...args: unknown[]) => unknown> };
  };
  const token = generateUserToken(user);
  /** 经已注册的通道 handler 调（handleUser：末参 token，剥出 userId 注入） */
  const call = async <T>(channel: string, ...args: unknown[]): Promise<T> => {
    const handler = electronStub.ipcMain.__handlers.get(channel);
    if (!handler) {
      fail("通道注册", `registerUitestIpc 后通道 ${channel} 未注册进 stub`);
    }
    return (await handler(null, ...args, token)) as T;
  };
  const rejectionOf = async (
    channel: string,
    ...args: unknown[]
  ): Promise<Error | undefined> => {
    try {
      await call(channel, ...args);
      return undefined;
    } catch (cause) {
      return cause instanceof Error ? cause : new Error(String(cause));
    }
  };
  return { prisma, workspaceId, call, rejectionOf };
}

/**
 * 路径 T 入口：真 prisma + 真 SQLite（路径 D 的临时数据根，迁移链含 v20
 * testFolder / testCaseVersion）上经已注册的通道 handler 走目录与本地字段
 * 七通道中的六个，外加新建带目录与优先级、复制用例两个通道（DR 批1 Task
 * 5）、版本记录的写入面（DR 批1 Task 6——caseCreate / caseUpdate /
 * caseSetEnabled / caseDelete 四个通道加 upsertCentralCache 直调；
 * registerUitestIpc → stub handlers map → generateUserToken 真签发，路径 M
 * caseRunStats 直调同形）。为什么单测不够：单测的 prisma 是桩，证不了
 * 唯一索引真触发与 P2002 转译、改名的重名预查按「同一个父目录下别的目录」
 * 判且改回原名不算重名（DR 批4 Task 5 补，台账 P3-65）、null 绑定、交互事务在真引擎上执行并提交
 * （删目录的三句——常规删与同名子目录两条腿，后者钉住「先删目录行再上移」
 * 的次序）、裸 UPDATE 不翻新 updatedAt、version 自增真落库与版本行裁剪
 * 真删行——这些此前只有不入库的探针证明过（评审 ⚠️），这条路径把它们钉
 * 在仓内。没有钉的：删目录事务内的撞名兜底（预检之后、并发窄窗里的
 * P2002 → 不带名字的文案 → 事务回滚）——场景③c 被预检拦在事务之前，回滚
 * 这条路只有单测的 mock 证、没有真引擎钉（复杂度台账 P3-53）。本路径留下
 * 的目录、他空间用例与团队缓存行数据没有后续路径可影响；读面都按本路径
 * 的 id 取，不受前面路径遗留数据的影响（路径 U 排在它之后，在自己的工作
 * 空间里取数——见 runPathU）。
 */
async function runPathT(workspaceId: number): Promise<void> {
  const { prisma, call, rejectionOf } = await makeRegisteredCaller(workspaceId);
  const { default: UitestRepo } =
    await import("../../../electron/domains/ai/uitest/uitest.repo.ts");
  const deps: PathTDeps = {
    workspaceId,
    prisma,
    UitestRepo,
    call,
    rejectionOf,
    expectRejected: async (label, channel, input, expected) => {
      const error = await rejectionOf(channel, input);
      if (!error) {
        fail(label, `${channel} 期望被拒（「${expected}」）实际成功`);
      }
      if (error.message !== expected) {
        fail(label, `${channel} 期望报「${expected}」实为「${error.message}」`);
      }
    },
    createFolder: (name, parentId) =>
      call<PathTFolder>("uitest:folderCreate", { workspaceId, name, parentId }),
  };
  const root = await pathTFolderCrud(deps);
  await pathTLocalFields(deps, root);
  await pathTDeleteFolder(deps);
  await pathTCreateAndDuplicate(deps);
  await pathTVersionRecord(deps);
  pass(
    "路径T 目录与本地字段、新建与复制、版本记录（真库）",
    `真 prisma + 真 SQLite 上经已注册的通道 handler：目录、改名撞名——根下建→子目录→同层重名报「同一目录下已有同名目录」（根下与子目录下各一次，唯一索引真触发）→改名撞名：给子目录建一个同级后把它改成同级的名字被拒（同一条文案——重名按同一父目录判）、改回自己现在的名字不算重名（回行 id 与 name 原样）、改成新名字成功→第 4 层下再建报「目录层级不能超过 4 层」，列表恰五个合法目录（user ${PATH_D_UID}，空间 ${workspaceId}）；本地字段——updatedAt 钉在 ${PATH_T_PINNED_UPDATED_AT.toISOString()}，caseSetPriority / caseSetFolder / 移到未分组之后不变，他空间（${PATH_T_OTHER_WORKSPACE_ID}）用例 id 计入 skipped 且未被改，folderId=null 读回 null；删目录——用例移未分组（updatedAt 不动）、子目录上移一级，子目录与被删目录同名照删，叔目录同名（「e2e 批1-撞名」）删被拒报「子目录「e2e 批1-撞名」上移后与上级目录下的目录重名，请先重命名」且子目录没上移、用例的 folderId 没动；新建与复制——caseCreate 带目录与优先级（priority=0 即 P0）建后读回 folderId / priority / version=1，目录在本人另一工作空间（${PATH_T_OTHER_WORKSPACE_ID}）被拒「目录不存在或无权访问」不建行，caseDuplicate 不传 folderId 照抄六个内容字段（名称换新）/ 凭据两列 / 目录 / 优先级且 centralId 为 null，folderId=null 的副本读回 null（未分组），只带登录态文件路径的老用例复制后副本原样带该路径，团队只读行（centralId 非空）复制出的副本 centralId 为 null，拿他人的用例 id（user ${PATH_T_OTHER_UID} 在场）复制报「uitest case <id> not found」，指定他人的目录 / 他空间的目录被拒「目录不存在或无权访问」——三种被拒都没建行；版本记录——caseCreate 后版本表恰一行 v1 / human（快照是建时的名字），caseUpdate 改名后用例 version=2、多一行 v2（快照是新名），同名再存与 caseSetEnabled 只改启停都不产生版本，upsertCentralCache 同入参调两次恰一行 v1 / team、换步骤内容后多一行 v2 / team（快照是刷新后的步骤），直接插满 30 行版本行（1..30）并置 version=30 后再改名 → version=31、最旧的 v1 被裁掉、剩 2..31 恰 30 行（CASE_VERSION_KEEP，清欠批 2026-12-28 从 100 降），caseDelete 后改名用例（2 行版本）与裁剪用例（30 行版本）的版本行一并没了`,
  );
}

// —— 路径 U：运行记录查询与清理旧记录（DR 批2 Task 3，DR35–DR37 / DR66 /
// DR81）——单测的 prisma 是桩，SQL 选行、Date 绑定的端点、LIKE 转义、目录
// 删除与分批事务只有这里有真引擎的证据 ——

/** 路径 U「他人」腿的 userId：显式值，库里没有这个用户的行（testCase.userId
 *  没有外键；路径 T 的 PATH_T_OTHER_UID 同款） */
const PATH_U_OTHER_UID = 900003;
/** 本路径造的孤儿目录（运行 id 的形状，远大于自增会到的数） */
const PATH_U_ORPHAN_DIR = "95000001";
/** 本路径造的非数字名目录：不是运行目录，清理不碰 */
const PATH_U_NON_RUN_DIR = "not-a-run";
/** 第五组的运行条数：跨过清理路径「500 一批」的上限（500 + 1） */
const PATH_U_CHUNKED_RUNS = 501;
const DAY_MS = 86_400_000;
const daysAgo = (days: number): Date => new Date(Date.now() - days * DAY_MS);
/** 一秒后（运行的结束时间：开始时刻 + 1s，与开始时刻可区分） */
const plus1s = (at: Date): Date => new Date(at.getTime() + 1_000);
/** 运行目录名的形状（正整数、不带前导零、不超过 32 位 Int 上界）——算期望
 *  字节数时自用，不借被测的 listRunDirIds */
const isRunDirName = (name: string): boolean =>
  /^[1-9]\d*$/.test(name) && Number(name) <= 2147483647;
/** uitest:runListAll 一行的键集合（排序后）：运行列去掉 stepsSnapshotJson /
 *  sessionId，加用例名与目录 */
const PATH_U_ROW_KEYS = [
  "attempt",
  "caseId",
  "caseName",
  "datasetIndex",
  "durationMs",
  "error",
  "failureCategory",
  "finishedAt",
  "folderId",
  "id",
  "passedSteps",
  "failedSteps",
  "startedAt",
  "status",
  "totalSteps",
  "triggerType",
].sort();
/** 甲乙两个用例名：前缀只差最后一个字符（搜索转义的断言靠它判别） */
const PATH_U_CASE_A_NAME = "e2e 批2-10甲";
const PATH_U_CASE_B_NAME = "e2e 批2-1%乙";
/** 用例没有已收口运行时三个「最近」字段的值（重算后清空） */
const NO_LAST_RUN = {
  lastRunId: null,
  lastRunStatus: null,
  lastRunAtMs: null,
};

/** uitest:runListAll 的一行：只列断言读到的键；两个日期列在出参里是 Date
 *  实例（DR66——expectUrunDates 断言钉住，不是 ISO 字符串） */
interface PathURunRow {
  id: number;
  status: string;
  triggerType: string;
  failureCategory: string | null;
  datasetIndex: number | null;
  attempt: number | null;
  error: string | null;
  startedAt: Date;
  finishedAt: Date | null;
  caseName: string;
  folderId: number | null;
}
/** uitest:runListAll 的出参 */
interface PathURunPage {
  rows: PathURunRow[];
  total: number;
  counts: { passed: number; failed: number; error: number; running: number };
}
/** uitest:runPrune 的出参 */
interface PathUPruneResult {
  count: number;
  bytes: number;
}
/** 夹具直插用的真 prisma 客户端类型 */
type PathUPrisma =
  typeof import("../../../electron/commons/prisma-client.ts").default;
/** 产物目录助手（算期望字节数用它的 dirBytes） */
type PathURunArtifacts =
  import("../../../electron/domains/ai/uitest/run-artifacts.ts").RunArtifacts;
/** 直插一条运行时步骤快照之外的列（时间显式给） */
interface PathURunSeed {
  triggerType: string;
  status: string;
  startedAt: Date;
  finishedAt?: Date | null;
  failureCategory?: string | null;
  datasetIndex?: number | null;
  attempt?: number | null;
  error?: string | null;
}
/** 路径 U 的夹具（五组断言共用的 id 与时刻） */
interface PathUFixture {
  /** 本路径专用的工作空间（与路径 D 同一个用户） */
  workspaceId: number;
  /** 甲、乙：本用户本空间（经通道建）；丙：他人的，同空间；丁：本用户的，他空间 */
  caseA: number;
  caseB: number;
  caseC: number;
  caseD: number;
  a1: number;
  a2: number;
  a3: number;
  b1: number;
  c1: number;
  d1: number;
  /** a1 的开始时刻（40 天前）；b1 的开始时刻（100 天前）；a2 的开始时刻 X
   *  （1 天前的整毫秒时刻，只算一次——端点断言的两端都用它） */
  a1StartedAt: Date;
  b1StartedAt: Date;
  x: Date;
}
/** 路径 U 五组断言共用的取证面 */
interface PathUDeps {
  caller: Awaited<ReturnType<typeof makeRegisteredCaller>>;
  prisma: PathUPrisma;
  runsDir: string;
  artifacts: PathURunArtifacts;
}
/** 夹具里的四个用例 id */
type PathUCases = Pick<PathUFixture, "caseA" | "caseB" | "caseC" | "caseD">;
/** 夹具里甲的三条运行与两个显式时刻 */
type PathUARuns = Pick<PathUFixture, "a1" | "a2" | "a3" | "a1StartedAt" | "x">;
/** 夹具里乙的那条运行与它的开始时刻 */
type PathUB1 = Pick<PathUFixture, "b1" | "b1StartedAt">;
/** 场景⑤的夹具：用例 id、这批运行 id 的首尾、这批运行的开始时刻 */
interface PathUChunked {
  caseId: number;
  first: number;
  last: number;
  startedAtMs: number;
}
/** 场景⑤里两条不删的运行：运行中的 r1（没有结束时间）与它所属的用例、
 *  10 天前才结束的 f1 与它所属的用例；两条都是 40 天前开始的 */
interface PathUProtected {
  runningCaseId: number;
  runningRunId: number;
  recentCaseId: number;
  recentRunId: number;
  startedAtMs: number;
  finishedAtMs: number;
}

/** 直插一条运行（执行时步骤快照恒 "[]"），回 id */
async function insertRun(
  prisma: PathUPrisma,
  caseId: number,
  triggerType: string,
  status: string,
  startedAt: Date,
  seed: Partial<PathURunSeed> = {},
): Promise<number> {
  const row = await prisma.testRun.create({
    data: {
      caseId,
      triggerType,
      status,
      startedAt,
      stepsSnapshotJson: "[]",
      ...seed,
    },
    select: { id: true },
  });
  return row.id;
}

/** uitest:runListAll 的入参对象（本路径空间；不给就是首页 50 条） */
const runListInput = (
  deps: PathUDeps,
  extra: Record<string, unknown> = {},
) => ({
  workspaceId: deps.caller.workspaceId,
  offset: 0,
  limit: 50,
  ...extra,
});
/** 经通道查一页运行（本路径空间；extra 是筛选键，page 是分页） */
function listUruns(
  deps: PathUDeps,
  extra: Record<string, unknown> = {},
  page: { offset: number; limit: number } = { offset: 0, limit: 50 },
): Promise<PathURunPage> {
  return deps.caller.call<PathURunPage>("uitest:runListAll", {
    workspaceId: deps.caller.workspaceId,
    ...extra,
    ...page,
  });
}
const idsOf = (page: PathURunPage): number[] => page.rows.map((row) => row.id);
/** 没有任何运行时 uitest:runListAll 的出参（行空、总数 0、计数全 0） */
const EMPTY_RUN_PAGE: PathURunPage = {
  rows: [],
  total: 0,
  counts: { passed: 0, failed: 0, error: 0, running: 0 },
};
/** 经通道清理（本路径空间） */
const pruneU = (
  deps: PathUDeps,
  beforeDays: 30 | 90 | 180,
  dryRun: boolean,
): Promise<PathUPruneResult> =>
  deps.caller.call<PathUPruneResult>("uitest:runPrune", {
    workspaceId: deps.caller.workspaceId,
    beforeDays,
    dryRun,
  });
/** runs 目录下某个直接子路径在不在 */
const dirExists = (deps: PathUDeps, name: string | number): boolean =>
  existsSync(path.join(deps.runsDir, String(name)));
/** 一个运行目录的字节数（期望值的自算面：目录助手与被测同一个 dirBytes） */
const dirBytesOf = (deps: PathUDeps, id: number): number =>
  deps.artifacts.dirBytes(path.join(deps.runsDir, String(id)));
/** runs 目录下名字是运行 id 的形状、库里却没有对应运行行的目录（孤儿）——
 *  期望值自算，不借被测的 listRunDirIds */
async function orphanDirIdsOf(deps: PathUDeps): Promise<number[]> {
  const ids = readdirSync(deps.runsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && isRunDirName(entry.name))
    .map((entry) => Number(entry.name));
  const alive = await deps.prisma.testRun.findMany({
    where: { id: { in: ids } },
    select: { id: true },
  });
  const aliveIds = new Set(alive.map((row) => row.id));
  return ids.filter((id) => !aliveIds.has(id));
}
/** 用例三个「最近」字段的取证面 */
interface LastRunFace {
  lastRunId: number | null;
  lastRunStatus: string | null;
  lastRunAtMs: number | null;
}
async function lastRunFace(
  deps: PathUDeps,
  caseId: number,
): Promise<LastRunFace> {
  const row = await deps.prisma.testCase.findUniqueOrThrow({
    where: { id: caseId },
    select: { lastRunId: true, lastRunStatus: true, lastRunAt: true },
  });
  return {
    lastRunId: row.lastRunId,
    lastRunStatus: row.lastRunStatus,
    lastRunAtMs: row.lastRunAt?.getTime() ?? null,
  };
}
/** 几个用例的最近结果取证面（按入参顺序，逐个读） */
async function lastRunFaces(deps: PathUDeps, caseIds: number[]) {
  const faces: LastRunFace[] = [];
  for (const caseId of caseIds) {
    faces.push(await lastRunFace(deps, caseId));
  }
  return faces;
}
/** 日期值在通道出参里的运行时形状 */
const shapeOf = (value: unknown): string =>
  value instanceof Date ? "Date 实例" : `${typeof value}「${String(value)}」`;
/** 期望通道被拒且报错文案逐字等于 expected（渲染层 toast 的就是它） */
async function expectURejected(
  deps: PathUDeps,
  label: string,
  channel: string,
  input: unknown,
  expected: string,
): Promise<void> {
  const error = await deps.caller.rejectionOf(channel, input);
  if (!error) {
    fail(label, `${channel} 期望被拒（「${expected}」）实际成功`);
  }
  if (error.message !== expected) {
    fail(label, `${channel} 期望报「${expected}」实为「${error.message}」`);
  }
}

/** 夹具·用例：甲乙经通道建（名字前缀只差最后一个字符），丙丁 prisma 直插
 *  （证归属两键：丙是他人、同空间；丁是本人、他空间） */
async function seedPathUCases(deps: PathUDeps): Promise<PathUCases> {
  const { call, workspaceId } = deps.caller;
  const create = (name: string) =>
    call<PathTCaseRow>("uitest:caseCreate", { workspaceId, name });
  const caseA = await create(PATH_U_CASE_A_NAME);
  const caseB = await create(PATH_U_CASE_B_NAME);
  const direct = (userId: number, owner: number, name: string) =>
    deps.prisma.testCase.create({
      data: { userId, workspaceId: owner, name, stepsJson: PATH_T_SEED_STEPS },
      select: { id: true },
    });
  const caseC = await direct(PATH_U_OTHER_UID, workspaceId, "e2e 批2-他人丙");
  const caseD = await direct(
    PATH_D_UID,
    PATH_T_OTHER_WORKSPACE_ID,
    "e2e 批2-他空间丁",
  );
  return { caseA: caseA.id, caseB: caseB.id, caseC: caseC.id, caseD: caseD.id };
}

/** 夹具·甲的三条运行（时间显式给）：a1 passed 40 天前（开始与结束都给）；
 *  a2 failed 1 天前（开始时刻钉在 X 上）；a3 running 现在（没有结束时间） */
async function seedPathUARuns(
  deps: PathUDeps,
  caseA: number,
): Promise<PathUARuns> {
  const { prisma } = deps;
  const a1StartedAt = daysAgo(40);
  const x = daysAgo(1);
  const a1 = await insertRun(prisma, caseA, "replay", "passed", a1StartedAt, {
    finishedAt: plus1s(a1StartedAt),
  });
  const a2 = await insertRun(prisma, caseA, "schedule", "failed", x, {
    finishedAt: plus1s(x),
    failureCategory: "timeout",
    datasetIndex: 2,
    attempt: 1,
  });
  const a3 = await insertRun(prisma, caseA, "replay", "running", new Date());
  return { a1, a2, a3, a1StartedAt, x };
}

/** 夹具·乙的一条运行：b1 error 100 天前（没有 finishedAt——清理候选的
 *  COALESCE 回落分支） */
async function seedPathUB1(deps: PathUDeps, caseB: number): Promise<PathUB1> {
  const b1StartedAt = daysAgo(100);
  const b1 = await insertRun(deps.prisma, caseB, "ai", "error", b1StartedAt, {
    error: "浏览器启动失败",
  });
  return { b1, b1StartedAt };
}

/** 夹具·他人（丙）与他空间（丁）各一条 40 天前的运行：查询结果与清理候选
 *  里都不该有它们 */
async function seedPathUForeignRuns(
  deps: PathUDeps,
  c: PathUCases,
): Promise<Pick<PathUFixture, "c1" | "d1">> {
  const at = daysAgo(40);
  const c1 = await insertRun(deps.prisma, c.caseC, "replay", "failed", at);
  const d1 = await insertRun(deps.prisma, c.caseD, "replay", "passed", at);
  return { c1, d1 };
}

/** 在 runs 目录下写一个文件（content 给数字就是那么多字节的占位；上级目录
 *  一并建出） */
function writePathUFile(
  deps: PathUDeps,
  dir: string,
  file: string,
  content: string | number,
): void {
  mkdirSync(path.join(deps.runsDir, dir), { recursive: true });
  const target = path.join(deps.runsDir, dir, file);
  writeFileSync(
    target,
    typeof content === "number" ? Buffer.alloc(content) : content,
  );
}

/** 夹具·目录与 a1 的步骤结果行：<a1>/step-0.png（1024 字节）、
 *  <a2>/trace.json、孤儿目录 <95000001>/step-0.png（512 字节）、非数字名目录
 *  not-a-run/keep.txt、他人的运行目录 <c1>/step-0.png（256 字节——c1 的运行行
 *  在，就不是孤儿；钉「别人的运行目录不被当孤儿删」，终审修复 F-M3） */
async function writePathUArtifacts(
  deps: PathUDeps,
  fx: PathUFixture,
): Promise<void> {
  writePathUFile(deps, String(fx.a1), "step-0.png", 1024);
  writePathUFile(deps, String(fx.a2), "trace.json", '{"version":1}');
  writePathUFile(deps, PATH_U_ORPHAN_DIR, "step-0.png", 512);
  writePathUFile(deps, PATH_U_NON_RUN_DIR, "keep.txt", "keep");
  writePathUFile(deps, String(fx.c1), "step-0.png", 256);
  await deps.prisma.testStepResult.create({
    data: {
      runId: fx.a1,
      stepIndex: 0,
      stepKind: "expect",
      status: "passed",
      screenshotPath: `uitest/runs/${fx.a1}/step-0.png`,
    },
  });
}

/** 把用例的三个「最近」字段钉在某条运行上（直插的运行不写它们；日期只绑
 *  Date 对象） */
async function pinLastRun(
  prisma: PathUPrisma,
  caseId: number,
  runId: number,
  status: string,
  at: Date,
): Promise<void> {
  await prisma.$executeRawUnsafe(
    "UPDATE testCase SET lastRunId = ?, lastRunStatus = ?, lastRunAt = ? WHERE id = ?",
    runId,
    status,
    at,
    caseId,
  );
}

/** 夹具·最近结果：甲钉到 a1（passed）、乙钉到 b1（error） */
async function pinPathULastRun(
  deps: PathUDeps,
  fx: PathUFixture,
): Promise<void> {
  await pinLastRun(
    deps.prisma,
    fx.caseA,
    fx.a1,
    "passed",
    plus1s(fx.a1StartedAt),
  );
  await pinLastRun(deps.prisma, fx.caseB, fx.b1, "error", fx.b1StartedAt);
}

/** 夹具入口：用例、六条运行、目录与最近结果 */
async function seedPathU(deps: PathUDeps): Promise<PathUFixture> {
  const cases = await seedPathUCases(deps);
  const a = await seedPathUARuns(deps, cases.caseA);
  const b = await seedPathUB1(deps, cases.caseB);
  const fx: PathUFixture = {
    workspaceId: deps.caller.workspaceId,
    ...cases,
    ...a,
    ...b,
    ...(await seedPathUForeignRuns(deps, cases)),
  };
  await writePathUArtifacts(deps, fx);
  await pinPathULastRun(deps, fx);
  return fx;
}

/** 场景①a·行形状：键集合恰是运行列加用例名与目录，用例名读回，未分组用例
 *  的 folderId 为 null */
function expectUrunRows(page: PathURunPage, fx: PathUFixture): void {
  deepStrictEqual(
    page.rows.map((row) => [
      Object.keys(row).sort(),
      row.caseName,
      row.folderId,
    ]),
    idsOf(page).map((id) => [
      PATH_U_ROW_KEYS,
      id === fx.b1 ? PATH_U_CASE_B_NAME : PATH_U_CASE_A_NAME,
      null,
    ]),
    "行上恰是运行列加 caseName / folderId（没有 stepsSnapshotJson 与 sessionId），用例名读回，未分组用例的 folderId 为 null",
  );
}

/** 场景①a·日期列：出参里是 Date 实例（DR66——真引擎经原生查询回的就是
 *  Date，主进程的类型声明 RunListRow 靠这里钉；渲染层另经 WireDate 归一），
 *  getTime() 读回插入的时刻（毫秒相等），运行中的 finishedAt 为 null */
function expectUrunDates(page: PathURunPage, fx: PathUFixture): void {
  // 每一行：startedAt 是 Date 实例，finishedAt 非 null 时也是（整页都查，
  // 不只查下面读时刻的那几格）
  for (const { id, startedAt, finishedAt } of page.rows) {
    if (
      !(startedAt instanceof Date) ||
      (finishedAt !== null && !(finishedAt instanceof Date))
    ) {
      fail(
        "路径U 日期列形状",
        `运行 ${id} 的日期列在出参里不是 Date 实例：startedAt ${shapeOf(startedAt)}、finishedAt ${shapeOf(finishedAt)}（DR66：主进程回 Date）`,
      );
    }
  }
  const byId = new Map(page.rows.map((row) => [row.id, row]));
  const msOf = (id: number, key: "startedAt" | "finishedAt"): number | null =>
    byId.get(id)?.[key]?.getTime() ?? null;
  deepStrictEqual(
    [fx.a1, fx.a2, fx.b1].map((id) => msOf(id, "startedAt")),
    [fx.a1StartedAt, fx.x, fx.b1StartedAt].map((at) => at.getTime()),
    "行上的 startedAt 是 Date 实例、读回插入的时刻（毫秒相等）：a1 = 40 天前、a2 = X、b1 = 100 天前",
  );
  deepStrictEqual(
    [msOf(fx.a1, "finishedAt"), byId.get(fx.a3)?.finishedAt],
    [plus1s(fx.a1StartedAt).getTime(), null],
    "a1 的 finishedAt 是 Date 实例、读回插入的结束时刻（开始 + 1s）；运行中的 a3 没有 finishedAt",
  );
}

/** 场景①a：无筛选的一页——恰四条、按 id 倒序（自增 id 即创建序；夹具故意
 *  让 id 序与开始时间序相反：b1 是 100 天前却排第一）、分状态计数各 1；行形状
 *  与日期（日期列是 Date 实例，断言钉） */
async function pathUListAllPage(
  deps: PathUDeps,
  fx: PathUFixture,
): Promise<{ page: PathURunPage }> {
  const page = await listUruns(deps);
  deepStrictEqual(
    { ids: idsOf(page), total: page.total, counts: page.counts },
    {
      ids: [fx.b1, fx.a3, fx.a2, fx.a1],
      total: 4,
      counts: { passed: 1, failed: 1, error: 1, running: 1 },
    },
    "无筛选：本用户本空间恰四条、按 id 倒序，他人（丙）与他空间（丁）的运行不算",
  );
  expectUrunRows(page, fx);
  expectUrunDates(page, fx);
  return { page };
}

/** 筛选逐项只断言 id 集合（what 是断言名，filter 是筛选键） */
async function expectUFilteredIds(
  deps: PathUDeps,
  filters: ReadonlyArray<
    readonly [string, Record<string, unknown>, readonly number[]]
  >,
): Promise<void> {
  for (const [what, filter, expected] of filters) {
    deepStrictEqual(
      idsOf(await listUruns(deps, filter)),
      expected,
      `筛选 ${what} 的 id 集合`,
    );
  }
}

/** 场景①b：筛选逐项只断言 id 集合 */
async function pathUListAllFilters(
  deps: PathUDeps,
  fx: PathUFixture,
): Promise<void> {
  await expectUFilteredIds(deps, [
    ["status=failed", { status: "failed" }, [fx.a2]],
    ["triggerType=schedule", { triggerType: "schedule" }, [fx.a2]],
    ["failureCategory=timeout", { failureCategory: "timeout" }, [fx.a2]],
    ["caseId=乙", { caseId: fx.caseB }, [fx.b1]],
    ["from=2 天前", { from: daysAgo(2) }, [fx.a3, fx.a2]],
    ["to=50 天前", { to: daysAgo(50) }, [fx.b1]],
    [
      "from=50 天前 + to=10 天前",
      { from: daysAgo(50), to: daysAgo(10) },
      [fx.a1],
    ],
  ]);
}

/** 场景①b·端点：a2 的 startedAt 钉在 X 上——from 含端点（a2 在）、to 不含
 *  端点（a2 不在），ISO 字符串与 Date 实例两种入参形态各钉一遍 */
async function pathUListAllEndpoints(
  deps: PathUDeps,
  fx: PathUFixture,
): Promise<void> {
  const xIso = fx.x.toISOString();
  await expectUFilteredIds(deps, [
    ["from=X（ISO 字符串，含端点）", { from: xIso }, [fx.a3, fx.a2]],
    ["to=X（ISO 字符串，不含端点）", { to: xIso }, [fx.b1, fx.a1]],
    ["from=X（Date 实例，含端点）", { from: fx.x }, [fx.a3, fx.a2]],
    ["to=X（Date 实例，不含端点）", { to: fx.x }, [fx.b1, fx.a1]],
  ]);
}

/** 场景①b·状态格：status=failed 只有 a2、该行带失败归类、total 含状态筛选；
 *  counts 与无筛选时完全相同（R-1：按「除状态之外的同一组筛选」算） */
async function pathUListAllStatusCounts(
  deps: PathUDeps,
  fx: PathUFixture,
  all: PathURunPage,
): Promise<void> {
  const failed = await listUruns(deps, { status: "failed" });
  const row = failed.rows[0];
  // 四项依次：id 集合、总数（含状态筛选）、该行的失败归类、分状态计数
  deepStrictEqual(
    [idsOf(failed), failed.total, row?.failureCategory, failed.counts],
    [[fx.a2], 1, "timeout", all.counts],
    "status=failed：只有 a2、该行 failureCategory 为 timeout、total 含状态筛选；counts 与无筛选时完全相同（R-1）",
  );
}

/** 场景①c·分页：首页 / 次页不相交 / 越界页 0 行，total 不变 */
async function pathUListAllPaging(
  deps: PathUDeps,
  fx: PathUFixture,
): Promise<void> {
  const at = (offset: number) => listUruns(deps, {}, { offset, limit: 2 });
  const [home, next, beyond] = [await at(0), await at(2), await at(10)];
  deepStrictEqual(
    [
      idsOf(home),
      idsOf(next),
      idsOf(beyond),
      [home.total, next.total, beyond.total],
    ],
    [[fx.b1, fx.a3], [fx.a2, fx.a1], [], [4, 4, 4]],
    "分页 limit=2：首页 [b1, a3]、次页 [a2, a1]（与首页不相交）、offset 10 → 0 行，total 恒为 4",
  );
}

/** 场景①c·归属两键：他人的用例 id 当 caseId → 空页、计数全 0；丁（本用户、
 *  他空间）的 d1 不在本空间的查询里（上面的全集已钉），拿他空间的
 *  workspaceId 查恰是 [d1] */
async function pathUListAllOwnership(
  deps: PathUDeps,
  fx: PathUFixture,
): Promise<void> {
  deepStrictEqual(
    await listUruns(deps, { caseId: fx.caseC }),
    EMPTY_RUN_PAGE,
    "归属 userId：他人的用例 id 当 caseId → 空页、计数全 0，不报错、不泄露存在性",
  );
  const otherSpace = await deps.caller.call<PathURunPage>(
    "uitest:runListAll",
    runListInput(deps, { workspaceId: PATH_T_OTHER_WORKSPACE_ID }),
  );
  deepStrictEqual(
    idsOf(otherSpace),
    [fx.d1],
    "归属 workspaceId：本空间的查询里没有 d1，拿他空间的 workspaceId 查恰是 [d1]",
  );
}

/** 场景①c·坏入参：即拒、文案逐字（渲染层 toast 的就是它） */
async function pathUListAllBadInput(deps: PathUDeps): Promise<void> {
  const base = runListInput(deps);
  for (const [what, bad, expected] of [
    ["limit=0", { limit: 0 }, "limit 必须为 1–200 的整数"],
    [
      "status=x",
      { status: "x" },
      "status 必须为 running / passed / failed / error",
    ],
    ["from=yesterday", { from: "yesterday" }, "from 必须为合法时间"],
  ] as const) {
    await expectURejected(
      deps,
      `路径U 坏入参 ${what}`,
      "uitest:runListAll",
      { ...base, ...bad },
      expected,
    );
  }
}

/** 场景①：运行记录查询 uitest:runListAll——无筛选的一页、行形状与日期、
 *  筛选与端点、分页、归属两键、坏入参 */
async function pathUListAll(deps: PathUDeps, fx: PathUFixture): Promise<void> {
  const { page } = await pathUListAllPage(deps, fx);
  await pathUListAllFilters(deps, fx);
  await pathUListAllEndpoints(deps, fx);
  await pathUListAllStatusCounts(deps, fx, page);
  await pathUListAllPaging(deps, fx);
  await pathUListAllOwnership(deps, fx);
  await pathUListAllBadInput(deps);
  pass(
    "路径U 运行记录查询（真库）",
    `真 prisma + 真 SQLite 上经已注册的通道 handler（user ${PATH_D_UID}，本路径专用空间 ${fx.workspaceId}）：无筛选恰四条、按 id 倒序（自增 id 即创建序；夹具故意让 id 序与开始时间序相反）[b1 ${fx.b1}, a3 ${fx.a3}, a2 ${fx.a2}, a1 ${fx.a1}]，counts = passed 1 / failed 1 / error 1 / running 1（他人 user ${PATH_U_OTHER_UID} 同空间的 c1 ${fx.c1}、本用户他空间 ${PATH_T_OTHER_WORKSPACE_ID} 的 d1 ${fx.d1} 都不算）；行上恰是运行列加 caseName / folderId（没有 stepsSnapshotJson 与 sessionId），未分组用例的 folderId 为 null；日期列在出参里是 Date 实例（断言钉住，不是 ISO 字符串）、读回插入的时刻——a1 的 startedAt = ${fx.a1StartedAt.toISOString()}（finishedAt = +1s）、a2 的 startedAt = X = ${fx.x.toISOString()}、b1 = ${fx.b1StartedAt.toISOString()}，运行中的 a3 没有 finishedAt；筛选逐项只看 id 集合：status=failed → [a2]（该行 failureCategory = timeout、total = 1，counts 与无筛选时完全相同）、triggerType=schedule → [a2]、failureCategory=timeout → [a2]、caseId=乙 → [b1]、from=2 天前 → [a3, a2]、to=50 天前 → [b1]、from=50 天前 + to=10 天前 → [a1]；端点：from=X → [a3, a2]（含端点）、to=X → [b1, a1]（不含端点），ISO 字符串与 Date 实例两种入参形态结果相同；分页 limit=2：offset 0 → [b1, a3]、offset 2 → [a2, a1]（与首页不相交）、offset 10 → []，total 恒为 4；归属：caseId=丙 → 空页、计数全 0，拿他空间的 workspaceId 查恰是 [d1]（本空间的查询里没有它）；坏入参 limit=0 / status=x / from=yesterday 各被拒，文案逐字`,
  );
}

/** 场景②·六个搜索词：`%`、`_`、反斜杠三个 LIKE 特殊字符按字面，用例名的
 *  一部分，去首尾空格。反斜杠的判别点是「反斜杠 + 乙」：不转义反斜杠时它
 *  吃掉自己、模式变成「%乙%」，会带出乙的 b1；单独一个反斜杠转不转义都空
 *  （反斜杠转义掉的是包裹的百分号，SQLite 不报错）——只钉「空、不抛」 */
async function expectUSearchTerms(
  deps: PathUDeps,
  fx: PathUFixture,
): Promise<void> {
  for (const [what, search, expected] of [
    ["% 是字面", "批2-1%", [fx.b1]],
    ["_ 是字面", "批2-_", []],
    ["单独一个反斜杠", "\\", []],
    ["反斜杠 + 乙（反斜杠是字面）", "\\乙", []],
    ["用例名的一部分", "批2-10甲", [fx.a3, fx.a2, fx.a1]],
    ["带首尾空格", `  ${PATH_U_CASE_B_NAME} `, [fx.b1]],
  ] as const) {
    const page = await listUruns(deps, { search });
    deepStrictEqual(
      [idsOf(page), page.total],
      [expected, expected.length],
      `search「${search}」（${what}）`,
    );
  }
}

/** 场景②：搜索转义——LIKE 的通配符（% _）与转义符（\）按字面匹配（R-3）。
 *  甲乙两个名字的前缀只差最后一个字符：不转义的话「批2-1%」会带出甲的三条、
 *  「批2-_」会命中四条；不转义反斜杠的话「反斜杠 + 乙」会带出乙 */
async function pathUSearchEscape(
  deps: PathUDeps,
  fx: PathUFixture,
): Promise<void> {
  await expectUSearchTerms(deps, fx);
  pass(
    "路径U 搜索转义（真库）",
    `真 SQLite 上 LIKE ... ESCAPE：用例名「${PATH_U_CASE_A_NAME}」与「${PATH_U_CASE_B_NAME}」的前缀只差最后一个字符——search「批2-1%」→ 只 [b1 ${fx.b1}]（% 是字面；不转义会把甲的三条也带出来）、「批2-_」→ []（不转义 _ 匹配任意一个字符，会命中甲乙全部四条）、「反斜杠 + 乙」→ []（反斜杠是字面；不转义时反斜杠吃掉自己、模式变成搜「乙」，会带出 b1）、单独一个反斜杠 → [] 且不抛（这一条没有判别力：转不转义都空）、「批2-10甲」→ [a3, a2, a1]、「  ${PATH_U_CASE_B_NAME} 」（带首尾空格）→ [b1]`,
  );
}

/** 期望字节数现算：a1 目录（候选里唯一有目录的）+ runs 目录下全部孤儿目录
 *  的字节数之和——前面路径可能留下孤儿（删用例不回收运行目录），所以不写死 */
async function expectedPruneBytes(
  deps: PathUDeps,
  fx: PathUFixture,
): Promise<{ a1Bytes: number; orphans: number[]; bytes: number }> {
  const orphans = await orphanDirIdsOf(deps);
  const a1Bytes = dirBytesOf(deps, fx.a1);
  deepStrictEqual(
    { a1Bytes, ownOrphanSeen: orphans.includes(Number(PATH_U_ORPHAN_DIR)) },
    { a1Bytes: 1024, ownOrphanSeen: true },
    "前置：a1 目录 1024 字节、本路径造的孤儿目录被认成孤儿（否则期望字节数的算式空真）",
  );
  const bytes = [fx.a1, ...orphans].reduce(
    (sum, id) => sum + dirBytesOf(deps, id),
    0,
  );
  return { a1Bytes, orphans, bytes };
}

/** 预览之前四个用例的最近结果该有的样子：夹具把甲钉到 a1（passed，a1 开始
 *  + 1s）、乙钉到 b1（error，b1 的开始时刻）；丙、丁夹具没钉，三个字段是
 *  空值 */
const pinnedLastRuns = (fx: PathUFixture): LastRunFace[] => [
  {
    lastRunId: fx.a1,
    lastRunStatus: "passed",
    lastRunAtMs: plus1s(fx.a1StartedAt).getTime(),
  },
  {
    lastRunId: fx.b1,
    lastRunStatus: "error",
    lastRunAtMs: fx.b1StartedAt.getTime(),
  },
  NO_LAST_RUN,
  NO_LAST_RUN,
];

/** 场景③·库与目录的取证面：运行行数、步骤结果行数、本路径建的五个目录在
 *  不在、甲乙丙丁的最近结果（预览不得动它们；真删那组的「重算」靠它不
 *  空真） */
async function pruneStateFace(deps: PathUDeps, fx: PathUFixture) {
  const { prisma } = deps;
  return {
    runs: await prisma.testRun.count(),
    steps: await prisma.testStepResult.count(),
    dirs: ownDirsFace(deps, fx),
    lastRuns: await lastRunFaces(deps, [
      fx.caseA,
      fx.caseB,
      fx.caseC,
      fx.caseD,
    ]),
  };
}

/** 场景③·预览前的前置取证：本路径建的五个目录（含他人的 <c1>）都在，甲、乙
 *  的最近结果钉在 a1（passed）、b1（error）上，丙、丁的是空值。回取证面（预览
 *  之后要原样） */
async function expectUPinnedState(deps: PathUDeps, fx: PathUFixture) {
  const face = await pruneStateFace(deps, fx);
  deepStrictEqual(
    face,
    {
      ...face,
      dirs: [true, true, true, true, true],
      lastRuns: pinnedLastRuns(fx),
    },
    "前置：本路径建的五个目录（含他人的 <c1>）都在，甲、乙的最近结果钉在 a1（passed）、b1（error）上，丙、丁的是空值",
  );
  return face;
}

/** 场景③·预览 30 天：候选两条、字节数 = a1 目录 + 全部孤儿目录，且零写入。
 *  回预览前的运行行数与步骤结果行数 */
async function expectUPrunePreview(
  deps: PathUDeps,
  fx: PathUFixture,
  bytes: number,
): Promise<{ runsBefore: number; stepsBefore: number }> {
  const before = await expectUPinnedState(deps, fx);
  deepStrictEqual(
    await pruneU(deps, 30, true),
    { count: 2, bytes },
    "预览 30 天：候选 a1（40 天前）、b1（100 天前）两条，字节数 = a1 目录 + 全部孤儿目录",
  );
  deepStrictEqual(
    await pruneStateFace(deps, fx),
    before,
    "预览零写入：运行行与步骤结果行数不变，本路径建的五个目录都还在，四个用例的最近结果没动",
  );
  return { runsBefore: before.runs, stepsBefore: before.steps };
}

/** 场景③·预览 180 天：100 天前的 b1 不算候选（count 0），孤儿目录仍计入 */
async function expectUPrunePreview180(
  deps: PathUDeps,
  fx: PathUFixture,
  bytes: number,
): Promise<void> {
  deepStrictEqual(
    await pruneU(deps, 180, true),
    { count: 0, bytes: bytes - dirBytesOf(deps, fx.a1) },
    "预览 180 天：b1 不算候选（count 0），孤儿目录仍计入",
  );
}

/** 场景③·坏入参：beforeDays 不在取值域、dryRun 缺省即拒，文案逐字 */
async function expectUPruneBadInput(deps: PathUDeps): Promise<void> {
  const { workspaceId } = deps.caller;
  for (const [what, bad, expected] of [
    [
      "天数",
      { beforeDays: 7, dryRun: true },
      "beforeDays 必须为 30 / 90 / 180",
    ],
    ["dryRun", { beforeDays: 30 }, "dryRun 必须为布尔值"],
  ] as const) {
    await expectURejected(
      deps,
      `路径U 清理${what}`,
      "uitest:runPrune",
      { workspaceId, ...bad },
      expected,
    );
  }
}

/** 场景③：清理预览——零写入：count 是候选条数、bytes 是候选目录与孤儿目录
 *  之和；180 天时 100 天前的 b1 不算候选、孤儿仍计入；坏入参即拒。回期望
 *  字节数（真删的出参要用） */
async function pathUPrunePreview(
  deps: PathUDeps,
  fx: PathUFixture,
): Promise<number> {
  const { a1Bytes, orphans, bytes } = await expectedPruneBytes(deps, fx);
  const { runsBefore, stepsBefore } = await expectUPrunePreview(
    deps,
    fx,
    bytes,
  );
  await expectUPrunePreview180(deps, fx, bytes);
  await expectUPruneBadInput(deps);
  pass(
    "路径U 清理预览（真库真目录）",
    `真 prisma + 真目录：runs 目录下整数名、库里没有对应运行行的孤儿目录共 ${orphans.length} 个（本路径造的 ${PATH_U_ORPHAN_DIR} 在内；他人的 c1 ${fx.c1} 有目录但运行行在，不算孤儿、不计入），期望字节数现算 = a1 目录 ${a1Bytes} + 孤儿目录之和 = ${bytes}；预览 30 天 → { count: 2, bytes: ${bytes} }（候选 a1 40 天前、b1 100 天前；1 天前的 a2、运行中的 a3、他人的 c1、他空间的 d1 都不是候选），预览后运行行与步骤结果行数不变（${runsBefore} / ${stepsBefore}），本路径建的五个目录（含他人的 <c1>）都还在、四个用例的最近结果没动（预览前的取证面：甲钉 a1、乙钉 b1，丙丁空值）；预览 180 天 → { count: 0, bytes: ${bytes - a1Bytes} }（b1 不算，孤儿仍计入）；beforeDays=7 被拒「beforeDays 必须为 30 / 90 / 180」、dryRun 缺省被拒「dryRun 必须为布尔值」`,
  );
  return bytes;
}

/** 本路径建的五个目录在不在（依次是 <a1>、<a2>、孤儿目录、not-a-run、他人
 *  的 <c1>——最后这个钉「别人的运行目录不被当孤儿删」：孤儿判定不带归属，
 *  但 c1 的运行行在，目录就不是孤儿） */
const ownDirsFace = (deps: PathUDeps, fx: PathUFixture): boolean[] =>
  [fx.a1, fx.a2, PATH_U_ORPHAN_DIR, PATH_U_NON_RUN_DIR, fx.c1].map((name) =>
    dirExists(deps, name),
  );

/** 场景④·真删后的行与目录：候选的运行行与步骤结果行、候选与孤儿的目录都
 *  没了，非候选的原样（他人的 <c1> 目录也在——运行行在就不是孤儿） */
async function expectUPrunedRowsAndDirs(deps: PathUDeps, fx: PathUFixture) {
  const left = await deps.prisma.testRun.findMany({
    where: { id: { in: [fx.a1, fx.a2, fx.a3, fx.b1, fx.c1, fx.d1] } },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  const a1Steps = await deps.prisma.testStepResult.count({
    where: { runId: fx.a1 },
  });
  deepStrictEqual(
    {
      runsLeft: left.map((row) => row.id),
      a1Steps,
      dirs: ownDirsFace(deps, fx),
      orphansLeft: await orphanDirIdsOf(deps),
    },
    {
      runsLeft: [fx.a2, fx.a3, fx.c1, fx.d1],
      a1Steps: 0,
      dirs: [false, true, false, true, true],
      orphansLeft: [],
    },
    "真删后：a1、b1 的运行行与 a1 的步骤结果行没了（a2 / a3 / c1 / d1 还在）；<a1> 与孤儿目录没了（runs 目录下不再有孤儿），<a2>、not-a-run 与他人的 <c1> 还在",
  );
}

/** 场景④·真删后四个用例的最近结果该有的样子：甲 → a2（failed，a2 结束的
 *  时刻；运行中的 a3 不占位），乙 → 清空（没有已收口的运行），丙、丁 → 仍
 *  是空值（不是候选，没被重算） */
const recomputedLastRuns = (fx: PathUFixture): LastRunFace[] => [
  {
    lastRunId: fx.a2,
    lastRunStatus: "failed",
    lastRunAtMs: plus1s(fx.x).getTime(),
  },
  NO_LAST_RUN,
  NO_LAST_RUN,
  NO_LAST_RUN,
];

/** 场景④·真删后的最近结果重算取证；再预览全 0（写死的 0） */
async function expectURecomputedLastRun(deps: PathUDeps, fx: PathUFixture) {
  deepStrictEqual(
    await lastRunFaces(deps, [fx.caseA, fx.caseB, fx.caseC, fx.caseD]),
    recomputedLastRuns(fx),
    "甲的最近结果重算到 a2（failed，lastRunAt = a2 的结束时间），乙的三个字段清空；丙、丁的三个字段仍是空值（不是候选，没被重算）",
  );
  deepStrictEqual(
    await pruneU(deps, 30, true),
    { count: 0, bytes: 0 },
    "再预览一次：候选与孤儿都已清空（写死的 0）",
  );
}

/** 场景④：清理真删——出参与预览相同（「重算」的前置——甲 a1 / 乙 b1——由
 *  第三组预览前的取证面钉住）；真删后的行、目录与最近结果各自取证 */
async function pathUPruneApply(
  deps: PathUDeps,
  fx: PathUFixture,
  expectedBytes: number,
) {
  deepStrictEqual(
    await pruneU(deps, 30, false),
    { count: 2, bytes: expectedBytes },
    "真删 30 天的出参与预览相同",
  );
  await expectUPrunedRowsAndDirs(deps, fx);
  await expectURecomputedLastRun(deps, fx);
  pass(
    "路径U 清理真删（真库真目录）",
    `真删 30 天 → { count: 2, bytes: ${expectedBytes} }：a1、b1 的运行行与 a1 的步骤结果行没了，a2 / a3 / c1 / d1 还在；<a1> 目录与本路径造的孤儿目录 ${PATH_U_ORPHAN_DIR} 没了（runs 目录下不再有整数名的孤儿目录——前面路径若留下孤儿也一并清掉），<a2>（有 trace.json）、not-a-run 与他人的 <c1 ${fx.c1}>（有 step-0.png；运行行在就不是孤儿——孤儿判定不带归属，别人的运行目录不被当孤儿删）还在；甲的最近结果从 a1（passed）重算到 a2（failed，lastRunAt = a2 的结束时间），运行中的 a3 不占位；乙的最近结果三个字段清空；丙、丁不是候选、没被重算，三个字段仍是空值；再预览一次 → { count: 0, bytes: 0 }`,
  );
}

/** 场景⑤·夹具的一批运行行：同一开始时刻、结束 = 开始 + 1s，执行时步骤快照
 *  恒 "[]" */
const chunkedRunRows = (caseId: number, startedAt: Date) =>
  Array.from({ length: PATH_U_CHUNKED_RUNS }, () => ({
    caseId,
    triggerType: "replay",
    status: "passed",
    passedSteps: 1,
    totalSteps: 1,
    stepsSnapshotJson: "[]",
    startedAt,
    finishedAt: plus1s(startedAt),
  }));

/** 场景⑤·夹具：给用例名下的每条运行各插一条步骤结果行；回这些运行 id（升序） */
async function seedChunkedStepRows(
  deps: PathUDeps,
  caseId: number,
): Promise<number[]> {
  const { prisma } = deps;
  const runs = await prisma.testRun.findMany({
    where: { caseId },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  await prisma.testStepResult.createMany({
    data: runs.map((run) => ({
      runId: run.id,
      stepIndex: 0,
      stepKind: "expect",
      status: "passed",
    })),
  });
  return runs.map((run) => run.id);
}

/** 场景⑤·夹具：经通道建一个新用例，直插 501 条 40 天前的 passed 运行，每条
 *  一条步骤结果行；回用例 id 与这批运行 id 的首尾 */
async function seedChunkedRuns(deps: PathUDeps): Promise<PathUChunked> {
  const { call, workspaceId } = deps.caller;
  const fat = await call<PathTCaseRow>("uitest:caseCreate", {
    workspaceId,
    name: `e2e 批2-${PATH_U_CHUNKED_RUNS}条`,
  });
  const startedAt = daysAgo(40);
  await deps.prisma.testRun.createMany({
    data: chunkedRunRows(fat.id, startedAt),
  });
  const ids = await seedChunkedStepRows(deps, fat.id);
  const first = ids[0];
  const last = ids.at(-1);
  if (first === undefined || last === undefined) {
    fail("路径U 分批夹具", `${PATH_U_CHUNKED_RUNS} 条运行读不回`);
  }
  return { caseId: fat.id, first, last, startedAtMs: startedAt.getTime() };
}

/** 场景⑤·这批运行的取证面：用例名下的运行行、这批运行 id 区间内的步骤结果
 *  行、用例的最近结果 */
async function chunkedFace(deps: PathUDeps, fat: PathUChunked) {
  const { prisma } = deps;
  return {
    runs: await prisma.testRun.count({ where: { caseId: fat.caseId } }),
    steps: await prisma.testStepResult.count({
      where: { runId: { gte: fat.first, lte: fat.last } },
    }),
    ...(await lastRunFace(deps, fat.caseId)),
  };
}

/** 场景⑤·最近结果：用例的三个「最近」字段钉在这批的最后一条上 */
async function pinChunkedLastRun(
  deps: PathUDeps,
  fat: PathUChunked,
): Promise<void> {
  await pinLastRun(
    deps.prisma,
    fat.caseId,
    fat.last,
    "passed",
    new Date(fat.startedAtMs),
  );
}

/** 场景⑤·前置取证：运行 id 连续（500 + 1 条跨过一批的上限）、501 条运行行与
 *  501 条步骤结果行在场，最近结果钉在最后一条上（否则「全部没了」断言空真） */
async function expectUChunkedSeeded(
  deps: PathUDeps,
  fat: PathUChunked,
): Promise<void> {
  deepStrictEqual(
    [fat.last - fat.first, await chunkedFace(deps, fat)],
    [
      PATH_U_CHUNKED_RUNS - 1,
      {
        runs: PATH_U_CHUNKED_RUNS,
        steps: PATH_U_CHUNKED_RUNS,
        lastRunId: fat.last,
        lastRunStatus: "passed",
        lastRunAtMs: fat.startedAtMs,
      },
    ],
    "前置：501 条运行 id 连续、运行行与步骤结果行各 501 条在场，用例的最近结果钉在最后一条上",
  );
}

/** 场景⑤·真删之后：运行行与步骤结果行全部没了，最近结果清空 */
async function expectUChunkedCleared(
  deps: PathUDeps,
  fat: PathUChunked,
): Promise<void> {
  deepStrictEqual(
    await chunkedFace(deps, fat),
    { runs: 0, steps: 0, ...NO_LAST_RUN },
    "501 条运行行与步骤结果行全部没了，用例的最近结果清空",
  );
}

/** 经通道建一个用例（本路径空间），回 id */
async function createUcase(deps: PathUDeps, name: string): Promise<number> {
  const { call, workspaceId } = deps.caller;
  const created = await call<PathTCaseRow>("uitest:caseCreate", {
    workspaceId,
    name,
  });
  return created.id;
}

/** 场景⑤·夹具：r1——运行中，40 天前开始、没有结束时间；所属用例的最近
 *  结果钉在它上（它若被误删，重算会把三个字段清空——断言靠这一点变红） */
async function seedRunningProtected(deps: PathUDeps, startedAt: Date) {
  const caseId = await createUcase(deps, "e2e 批2-运行中");
  const runId = await insertRun(
    deps.prisma,
    caseId,
    "replay",
    "running",
    startedAt,
  );
  await pinLastRun(deps.prisma, caseId, runId, "running", startedAt);
  return { caseId, runId };
}

/** 场景⑤·夹具：f1——passed，40 天前开始、10 天前才结束 */
async function seedRecentProtected(
  deps: PathUDeps,
  at: { startedAt: Date; finishedAt: Date },
) {
  const caseId = await createUcase(deps, "e2e 批2-近期结束");
  const runId = await insertRun(
    deps.prisma,
    caseId,
    "replay",
    "passed",
    at.startedAt,
    {
      finishedAt: at.finishedAt,
    },
  );
  return { caseId, runId };
}

/** 场景⑤·夹具：另建两个用例各直插一条 40 天前开始的运行——r1 运行中、f1
 *  10 天前才结束；按开始时间它们本该是候选，按状态与结束时间不是 */
async function seedProtectedRuns(deps: PathUDeps): Promise<PathUProtected> {
  const startedAt = daysAgo(40);
  const finishedAt = daysAgo(10);
  const running = await seedRunningProtected(deps, startedAt);
  const recent = await seedRecentProtected(deps, { startedAt, finishedAt });
  return {
    runningCaseId: running.caseId,
    runningRunId: running.runId,
    recentCaseId: recent.caseId,
    recentRunId: recent.runId,
    startedAtMs: startedAt.getTime(),
    finishedAtMs: finishedAt.getTime(),
  };
}

/** 场景⑤·两条不删的取证面：运行行（id、状态、结束时刻，id 升序）与 r1
 *  所属用例的最近结果 */
async function protectedFace(deps: PathUDeps, prot: PathUProtected) {
  const left = await deps.prisma.testRun.findMany({
    where: { id: { in: [prot.runningRunId, prot.recentRunId] } },
    select: { id: true, status: true, finishedAt: true },
    orderBy: { id: "asc" },
  });
  return {
    runs: left.map((row) => ({
      id: row.id,
      status: row.status,
      finishedAtMs: row.finishedAt?.getTime() ?? null,
    })),
    runningCase: await lastRunFace(deps, prot.runningCaseId),
  };
}

/** 场景⑤·两条不删的该有的样子（夹具刚建好时与真删之后期望相同） */
const protectedExpect = (prot: PathUProtected) => ({
  runs: [
    { id: prot.runningRunId, status: "running", finishedAtMs: null },
    { id: prot.recentRunId, status: "passed", finishedAtMs: prot.finishedAtMs },
  ],
  runningCase: {
    lastRunId: prot.runningRunId,
    lastRunStatus: "running",
    lastRunAtMs: prot.startedAtMs,
  },
});

/** 场景⑤·两条不删的取证（夹具刚建好时与真删之后各一次，期望相同） */
async function expectUProtectedRuns(
  deps: PathUDeps,
  prot: PathUProtected,
  when: string,
) {
  deepStrictEqual(
    await protectedFace(deps, prot),
    protectedExpect(prot),
    `${when}：运行中的运行 ${prot.runningRunId}（40 天前开始、没有结束时间）与 10 天前才结束的运行 ${prot.recentRunId}（40 天前开始）都在，前一条所属用例的最近结果仍指向它`,
  );
}

/** 场景⑤·先预览后真删，出参相同：count 恰比上一组之后的基础值多 501（本批
 *  没有目录，bytes 不变）；r1、f1 不算在 count 里 */
async function expectUChunkedPruneOut(deps: PathUDeps, base: PathUPruneResult) {
  const expected = {
    count: base.count + PATH_U_CHUNKED_RUNS,
    bytes: base.bytes,
  };
  for (const [dryRun, what] of [
    [
      true,
      "候选恰比上一组之后的基础值多 501 条（本批没有目录，bytes 不变；运行中的 r1 与 10 天前才结束的 f1 不算）",
    ],
    [false, "与预览相同"],
  ] as const) {
    deepStrictEqual(
      await pruneU(deps, 30, dryRun),
      expected,
      `${dryRun ? "预览" : "真删"} 30 天的出参：${what}`,
    );
  }
}

/** 场景⑤：分批的事务在真库上清得掉——预览的 count 恰比上一组之后的基础值
 *  多 501，真删后 501 条运行行与步骤结果行全部没了、最近结果清空；另两条
 *  按开始时间本该是候选、按状态与结束时间不是的运行（r1 运行中、f1 近期
 *  才结束）不算在 count 里、真删后还在 */
async function pathUPruneChunked(deps: PathUDeps): Promise<void> {
  const base = await pruneU(deps, 30, true);
  const fat = await seedChunkedRuns(deps);
  await pinChunkedLastRun(deps, fat);
  await expectUChunkedSeeded(deps, fat);
  const prot = await seedProtectedRuns(deps);
  await expectUProtectedRuns(deps, prot, "夹具刚建好时");
  await expectUChunkedPruneOut(deps, base);
  await expectUChunkedCleared(deps, fat);
  await expectUProtectedRuns(deps, prot, "真删后");
  pass(
    "路径U 清理分批（真库）",
    `经通道建新用例「e2e 批2-${PATH_U_CHUNKED_RUNS}条」（case ${fat.caseId}），prisma.testRun.createMany 直插 ${PATH_U_CHUNKED_RUNS} 条 40 天前的 passed 运行（id ${fat.first}..${fat.last} 连续，开始与结束时间显式给，stepsSnapshotJson 为 "[]"）、每条一条步骤结果行，最近结果钉在最后一条上；另建两个用例各直插一条 40 天前开始的运行——运行中的 ${prot.runningRunId}（没有结束时间，所属用例 ${prot.runningCaseId} 的最近结果钉在它上）与 10 天前才结束的 ${prot.recentRunId}（passed）：预览 30 天的 count 恰比上一组之后的基础值（${base.count} 条 / ${base.bytes} 字节）多 ${PATH_U_CHUNKED_RUNS}（这两条不算），真删后 ${PATH_U_CHUNKED_RUNS} 条运行行与步骤结果行全部没了、用例的 lastRunId 为 null，这两条还在、运行中那条所属用例的最近结果仍指向它——分批的事务（500 + 1）在真库上清得掉，「运行中的不删」与「按结束时间算」各钉了一条`,
  );
}

/**
 * 路径 U 入口：真 prisma + 真 SQLite + 真目录上经已注册的通道 handler 走
 * 运行记录的两个通道（uitest:runListAll / uitest:runPrune，DR 批2 Task 1 /
 * 2）。为什么单测不够：单测的 prisma 是桩，证不了三条原生查询在真库上选对
 * 行、Date 绑定后的端点比较、LIKE 的转义序列在真 SQLite 上成立、预览零写入、
 * 候选与孤儿的目录真删掉而非候选的不被碰、分批的事务真提交——这些只有这里
 * 有证据。为什么用自己的工作空间：同一个用户在路径 D 的空间里已有前面各
 * 路径留下的几十条运行，「恰四条」的全集断言与 offset 越界在那里无从判别
 * ——本路径给同一个用户新建一个空间，夹具与查询都落在它里面；运行目录是
 * 全机一份，前面路径留下的孤儿目录照单全收（期望字节数现算）。「运行中的
 * 不删」与「按结束时间算」在第五组各钉一条：a3 是现在开始的，只靠它时
 * status <> 'running' 与 COALESCE 写错都不会红。留下的运行中的 a3 与 r1、
 * 用例与 <a2> 目录没有后续路径可影响（路径 V 排在它之后：读面都按自己的
 * id 取，用例计数按 caseId 取，本路径的清理都已跑完）。
 */
async function runPathU(): Promise<void> {
  const prisma = (await import("../../../electron/commons/prisma-client.ts"))
    .default;
  const workspace = await prisma.workspace.create({
    data: { name: "uitest-e2e 批2 空间", userId: PATH_D_UID },
  });
  const caller = await makeRegisteredCaller(workspace.id);
  const { uitestRunsDir } = await import("../../../electron/commons/paths.ts");
  const { nodeRunArtifacts } =
    await import("../../../electron/domains/ai/uitest/run-artifacts.ts");
  const deps: PathUDeps = {
    caller,
    prisma,
    runsDir: uitestRunsDir(),
    artifacts: nodeRunArtifacts,
  };
  const fx = await seedPathU(deps);
  await pathUListAll(deps, fx);
  await pathUSearchEscape(deps, fx);
  const expectedBytes = await pathUPrunePreview(deps, fx);
  await pathUPruneApply(deps, fx, expectedBytes);
  await pathUPruneChunked(deps);
}

// —— 路径 V：详情页通道与每步截图（DR 批3 Task 6 收口门，DR45 / DR61–DR67 /
// DR74–DR76）——前五个任务的通道与 replayCase 在真库、真目录与真 Chromium 上
// 的证据：单测的 prisma 是桩、浏览器是替身，截图与 HAR 真落盘、PNG 字节、
// 版本行、乐观锁与清基线只有这里有真引擎的证据 ——

/** 路径 V「他人」腿的 userId：显式值。版本三通道与 harList / uitest:runCase
 *  的归属腿要签它的 token 经 handleUser 走（verifyUserId 验签后回查 user
 *  表），所以这个用户真建行——路径 L 建的 user 8 是别的路径的副作用，不借 */
const PATH_V_OTHER_UID = 900004;
const PATH_V_OTHER_USERNAME = "uitest-e2e-other-batch3";

/** uitest:runGet 的出参（仓储 getRunWithSteps 的回值：运行行 + 步骤行） */
type PathVRunDetail = NonNullable<
  Awaited<ReturnType<typeof UitestRepo.getRunWithSteps>>
>;
/** uitest:caseVersions 的一行（瘦身行：没有 stepsJson） */
type PathVVersionListItem =
  import("../../../electron/domains/ai/uitest/uitest-ipc-case-detail.ts").CaseVersionListItem;
/** 某一版的版本行（全列，含 stepsJson / configJson） */
type PathVVersionRow = NonNullable<
  Awaited<ReturnType<typeof UitestRepo.getCaseVersion>>
>;
/** 版本行的六个内容字段——回滚写回用例的就是这六个 */
type PathVContent = Pick<
  PathVVersionRow,
  "name" | "baseUrl" | "description" | "tagsJson" | "stepsJson" | "configJson"
>;
/** uitest:harList 的一行 */
type PathVHarFile =
  import("../../../electron/domains/ai/uitest/har-files.ts").HarFileInfo;
/** replayCase 的摘要（uitest:runCase 的出参同形） */
type PathVRunSummary = Awaited<
  ReturnType<
    typeof import("../../../electron/domains/ai/uitest/uitest-ipc.ts").replayCase
  >
>;
/** 路径 V 六组断言共用的取证面 */
interface PathVDeps {
  caller: Awaited<ReturnType<typeof makeRegisteredCaller>>;
  /** 「他人」的调用器（user PATH_V_OTHER_UID 签的 token）——归属腿用 */
  other: Pick<
    Awaited<ReturnType<typeof makeRegisteredCaller>>,
    "call" | "rejectionOf"
  >;
  UitestRepo: typeof UitestRepo;
  /** runCase 重放主体（截图两组直调——路径 I 同形；HAR 组经 uitest:runCase
   *  通道进它） */
  replayCase: typeof import("../../../electron/domains/ai/uitest/uitest-ipc.ts").replayCase;
  /** 数据根下的几个目录：数据根本身（screenshotPath 相对它）、runs / har /
   *  baselines */
  dirs: {
    appHome: string;
    runs: string;
    har: string;
    baselines: string;
  };
}

/** 期望通道被拒：报错文案等于 expected（字符串逐字；正则 test）——位置参数
 *  原样透传；回带回的错误（detail 行引用文案用） */
async function expectVRejected(
  caller: Pick<Awaited<ReturnType<typeof makeRegisteredCaller>>, "rejectionOf">,
  label: string,
  channel: string,
  expected: string | RegExp,
  ...args: unknown[]
): Promise<Error> {
  const error = await caller.rejectionOf(channel, ...args);
  if (
    error === undefined ||
    !(typeof expected === "string"
      ? error.message === expected
      : expected.test(error.message))
  ) {
    fail(
      label,
      `${channel} 期望被拒（「${String(expected)}」）实际${error === undefined ? "成功" : `报「${error.message}」`}`,
    );
  }
  return error;
}

/** 某用例的版本行（version 升序——最旧在前，与仓储 listCaseVersions 同序） */
async function versionRowsOf(
  deps: PathVDeps,
  caseId: number,
): Promise<PathVVersionRow[]> {
  return deps.caller.prisma.testCaseVersion.findMany({
    where: { caseId },
    orderBy: { version: "asc" },
  });
}

/** 版本行的六个内容字段 */
const contentOf = (row: PathVVersionRow): PathVContent => ({
  name: row.name,
  baseUrl: row.baseUrl,
  description: row.description,
  tagsJson: row.tagsJson,
  stepsJson: row.stepsJson,
  configJson: row.configJson,
});

/** 一条运行目录下的文件名（排序后） */
const runDirEntries = (deps: PathVDeps, runId: number): string[] =>
  readdirSync(path.join(deps.dirs.runs, String(runId))).sort();

/** 每步截图用例的两步：goto 夹具页 + 断言计数初值（两步都通过——每步截图
 *  给通过 / 失败 / 异常的步补图） */
const pathVShotSteps = (pageUrl: string): string =>
  JSON.stringify([
    { kind: "goto", url: pageUrl },
    {
      kind: "expect",
      matcher: "text",
      locators: [{ by: "css", selector: "#count" }],
      args: { text: "计数：0" },
    },
  ] satisfies UitestStep[]);

/** 跑完的两步用例经 uitest:runGet 读回：出参与仓储 getRunWithSteps 的库行
 *  deep equal（DR30 / DR33 的内存表顶替只在 running 时——收口后读的就是库
 *  行），运行 passed、两步都 passed；回整个详情 */
async function readVShotRun(
  deps: PathVDeps,
  summary: PathVRunSummary,
): Promise<PathVRunDetail> {
  if (summary.status !== "passed" || summary.error !== null) {
    fail(
      "路径V 每步截图重放",
      `期望 passed 实为 ${summary.status}（error=${summary.error ?? "-"}）`,
    );
  }
  const detail = await deps.caller.call<PathVRunDetail | null>(
    "uitest:runGet",
    summary.id,
  );
  deepStrictEqual(
    detail,
    await deps.UitestRepo.getRunWithSteps(summary.id, PATH_D_UID),
    "uitest:runGet 对已收口的运行回的就是 getRunWithSteps 的库行",
  );
  if (detail === null) fail("路径V 每步截图重放", "uitest:runGet 回 null");
  deepStrictEqual(
    [
      detail.run.status,
      detail.steps.map((step) => [step.stepIndex, step.stepKind, step.status]),
    ],
    [
      "passed",
      [
        [0, "goto", "passed"],
        [1, "expect", "passed"],
      ],
    ],
    "运行 passed，两步（goto / expect）都 passed",
  );
  return detail;
}

/** 场景①：每步截图开（DR74–DR76）——两步用例把 configJson 写成
 *  {"stepScreenshots":true} 后真 replayCase：两个通过步各带一张视口图落盘。
 *  回用例 id 给场景②（对照用同一个用例） */
async function pathVStepScreenshotsOn(
  deps: PathVDeps,
  pageUrl: string,
): Promise<number> {
  const { call, workspaceId } = deps.caller;
  const created = await call<PathTCaseRow>("uitest:caseCreate", {
    workspaceId,
    name: "e2e 批3-每步截图",
    stepsJson: pathVShotSteps(pageUrl),
  });
  // 开关经 uitest:caseUpdate 写进 configJson（新建通道不收 configJson——
  // 详情页的配置面板走的就是这条写径），回行原样带着
  const switched = await call<PathTCaseRow>("uitest:caseUpdate", created.id, {
    configJson: JSON.stringify({ stepScreenshots: true }),
  });
  deepStrictEqual(
    switched.configJson,
    '{"stepScreenshots":true}',
    "caseUpdate 写开关后回行的 configJson",
  );
  const detail = await readVShotRun(
    deps,
    await deps.replayCase(PATH_D_UID, created.id),
  );
  const { id: runId } = detail.run;
  const expected = [0, 1].map((i) => `uitest/runs/${runId}/step-${i}.png`);
  deepStrictEqual(
    detail.steps.map((step) => step.screenshotPath),
    expected,
    "两个通过步的 screenshotPath 非空：uitest/runs/<runId>/step-<n>.png（相对数据根、正斜杠）",
  );
  // 盘上：screenshotPath 指的文件在场，头四字节是 PNG 魔数 89 50 4e 47；
  // 顺带回字节数给 detail 行
  const sizes = expected.map((rel) => {
    const abs = path.join(deps.dirs.appHome, rel);
    if (!existsSync(abs)) {
      fail("路径V 每步截图落盘", `screenshotPath 指的文件不在盘上：${abs}`);
    }
    const bytes = readFileSync(abs);
    deepStrictEqual(
      [...bytes.subarray(0, 4)],
      [0x89, 0x50, 0x4e, 0x47],
      `${rel} 的头四字节应是 PNG 魔数 89 50 4e 47`,
    );
    return bytes.length;
  });
  deepStrictEqual(
    runDirEntries(deps, runId),
    ["step-0.png", "step-1.png", "trace.json"],
    "运行目录下恰是两张每步截图加 trace.json",
  );
  pass(
    "路径V 每步截图开（真浏览器真目录）",
    `用例 ${created.id}（两步：goto 夹具页 + expect「计数：0」）经 uitest:caseUpdate 写 configJson {"stepScreenshots":true} 后真 Chromium replayCase：run ${runId} passed 2/2；uitest:runGet（与 getRunWithSteps 的库行 deep equal）两步 screenshotPath = [${expected.join(", ")}]；盘上两个文件头四字节 89 50 4e 47（${sizes[0]}B / ${sizes[1]}B）；uitest/runs/${runId}/ 恰 [step-0.png, step-1.png, trace.json]`,
  );
  return created.id;
}

/** 场景②：对照（DR75：用例配置没开就不落 stepScreenshots 键）——同一用例把
 *  configJson 清成 null 后重放：通过步不带图、运行目录没有截图 */
async function pathVStepScreenshotsOff(
  deps: PathVDeps,
  caseId: number,
): Promise<void> {
  const { call } = deps.caller;
  const cleared = await call<PathTCaseRow>("uitest:caseUpdate", caseId, {
    configJson: null,
  });
  deepStrictEqual(
    cleared.configJson,
    null,
    "caseUpdate 写 null 清配置后回行的 configJson",
  );
  const detail = await readVShotRun(
    deps,
    await deps.replayCase(PATH_D_UID, caseId),
  );
  deepStrictEqual(
    detail.steps.map((step) => step.screenshotPath),
    [null, null],
    "对照：开关不在时两个通过步的 screenshotPath 是 null",
  );
  deepStrictEqual(
    runDirEntries(deps, detail.run.id),
    ["trace.json"],
    "对照运行的目录下没有截图，只有 trace.json",
  );
  pass(
    "路径V 每步截图关（对照）",
    `同一用例（case ${caseId}）经 uitest:caseUpdate 把 configJson 清成 null 后同样两步真 Chromium 重放：run ${detail.run.id} passed 2/2，两步 screenshotPath 都是 null，uitest/runs/${detail.run.id}/ 只剩 trace.json——场景①的两张图只来自开关（同页同步同浏览器，唯一差别是 configJson）`,
  );
}

/** 场景③：caseUpdate 的 configJson（DR45）——经注册 handler 写三次：合法的
 *  原样落库并多一版；取值超上限的被拒、行不变；null 清配置、再多一版 */
async function pathVConfigJson(deps: PathVDeps): Promise<void> {
  const { call, workspaceId, prisma } = deps.caller;
  const created = await call<PathTCaseRow>("uitest:caseCreate", {
    workspaceId,
    name: "e2e 批3-配置写入",
    stepsJson: PATH_T_SEED_STEPS,
  });
  /** 用例行的 configJson / version 与版本行（version 升序的
   *  [版本, 来源, 快照里的 configJson]） */
  const face = async () => {
    const row = await prisma.testCase.findUniqueOrThrow({
      where: { id: created.id },
      select: { configJson: true, version: true },
    });
    return {
      configJson: row.configJson,
      version: row.version,
      versions: (await versionRowsOf(deps, created.id)).map((v) => [
        v.version,
        v.source,
        v.configJson,
      ]),
    };
  };
  const seeded = {
    configJson: null,
    version: 1,
    versions: [[1, "human", null]],
  };
  deepStrictEqual(
    await face(),
    seeded,
    "前置：新建的用例没有配置、恰第 1 版 human（否则「多一版」空真）",
  );
  const GOOD = '{"retryCount":1,"stepScreenshots":true}';
  const afterFirst = {
    configJson: GOOD,
    version: 2,
    versions: [
      [1, "human", null],
      [2, "human", GOOD],
    ],
  };
  // 第一次：合法配置原样落库（只校验不改写）、多一版 human（快照带这份配置）
  const first = await call<PathTCaseRow>("uitest:caseUpdate", created.id, {
    configJson: GOOD,
  });
  const reread = await call<PathTCaseRow | null>("uitest:caseGet", created.id);
  deepStrictEqual(
    [first.configJson, reread?.configJson],
    [GOOD, GOOD],
    '第一次写 {"retryCount":1,"stepScreenshots":true}：回行与 caseGet 读回的 configJson 都是原串',
  );
  deepStrictEqual(
    await face(),
    afterFirst,
    "落库：用例 version=2，版本表多一行 v2 / human（快照带着这份配置）",
  );
  const configSummary = {
    stepsAdded: 0,
    stepsRemoved: 0,
    stepsChanged: 0,
    meta: [],
    configKeys: ["retryCount", "stepScreenshots"],
  };
  deepStrictEqual(
    (await call<PathVVersionListItem[]>("uitest:caseVersions", created.id)).map(
      (row) => [row.version, row.summary],
    ),
    [
      [2, configSummary],
      [1, null],
    ],
    "只改配置的那一版，变化摘要是 configKeys=[retryCount, stepScreenshots]（步骤与元信息都没变）",
  );
  // 第二次：取值超上限——core 的 parseCaseConfig 拒收、文案原样上抛，行不变
  const bad = await expectVRejected(
    deps.caller,
    "路径V configJson 非法",
    "uitest:caseUpdate",
    /^configJson 校验失败：retryCount/,
    created.id,
    { configJson: '{"retryCount":9}' },
  );
  deepStrictEqual(
    await face(),
    afterFirst,
    "被拒的那次没写库：configJson / version / 版本表都不变",
  );
  // 第三次：null 清配置（算内容变化）、再多一版（快照里 configJson 是 null）
  const third = await call<PathTCaseRow>("uitest:caseUpdate", created.id, {
    configJson: null,
  });
  deepStrictEqual(
    [third.configJson, third.version],
    [null, 3],
    "第三次写 null：回行 configJson 为 null、version=3",
  );
  deepStrictEqual(
    await face(),
    {
      configJson: null,
      version: 3,
      versions: [
        [1, "human", null],
        [2, "human", GOOD],
        [3, "human", null],
      ],
    },
    "清配置落库：版本表再多一行 v3 / human（快照的 configJson 是 null）",
  );
  deepStrictEqual(
    (await call<PathVVersionListItem[]>("uitest:caseVersions", created.id)).map(
      (row) => [row.version, row.summary?.configKeys],
    ),
    [
      [3, ["retryCount", "stepScreenshots"]],
      [2, ["retryCount", "stepScreenshots"]],
      [1, undefined],
    ],
    "清配置那一版的变化摘要同样是 configKeys=[retryCount, stepScreenshots]（null 与 {} 等价）",
  );
  pass(
    "路径V caseUpdate 的 configJson（真库）",
    `用例 ${created.id} 经已注册的 uitest:caseUpdate handler 写三次：写 {"retryCount":1,"stepScreenshots":true} → 回行与 caseGet 读回都是原串、用例 version 1→2、testCaseVersion 多一行 v2 / human；写 {"retryCount":9} → 被拒「${bad.message}」，configJson / version / 版本表与写之前 deep equal；写 null → configJson 清成 null、version→3、再多一行 v3 / human（快照里是 null）；caseVersions 对只改配置的 v2、v3 给出的变化摘要是 configKeys=[retryCount, stepScreenshots]`,
  );
}

/** 场景④：版本三通道（DR61–DR65）——改名、加步各存一次后列、取、回滚；
 *  乐观锁与归属各一条 */
async function pathVCaseVersions(deps: PathVDeps): Promise<void> {
  const { call, workspaceId, prisma } = deps.caller;
  const V1_NAME = "e2e 批3-版本用例";
  const V2_NAME = "e2e 批3-版本用例（改名）";
  const V1_STEPS = JSON.stringify([
    { kind: "goto", url: "http://127.0.0.1:9/v1" },
  ] satisfies UitestStep[]);
  /** 比 v1 多一步 expect（没对上的那一条是 added） */
  const V2_STEPS = JSON.stringify([
    { kind: "goto", url: "http://127.0.0.1:9/v1" },
    {
      kind: "expect",
      matcher: "text",
      locators: [{ by: "css", selector: "#state" }],
      args: { text: "v1" },
    },
  ] satisfies UitestStep[]);
  const folder = await call<PathTFolder>("uitest:folderCreate", {
    workspaceId,
    name: "e2e 批3-版本目录",
    parentId: 0,
  });
  const created = await call<PathTCaseRow>("uitest:caseCreate", {
    workspaceId,
    name: V1_NAME,
    stepsJson: V1_STEPS,
    folderId: folder.id,
    priority: 2,
  });
  // 启停经 caseUpdate（只改启停不产生版本）；三个字段都给非缺省值，回滚后
  // 「不动」才有判别力
  const disabled = await call<PathTCaseRow>("uitest:caseUpdate", created.id, {
    enabled: false,
  });
  deepStrictEqual(
    [disabled.enabled, disabled.folderId, disabled.priority, disabled.version],
    [false, folder.id, 2, 1],
    "前置：enabled=false、在目录里、priority=2、仍是第 1 版（只改启停不产生版本）",
  );
  // 乐观锁的时间戳钉在旧时间上：随后的改名把它翻新，拿旧时间去回滚必过期
  // （不钉的话几次写落在同一毫秒时「过期」不成立——路径 T 钉 updatedAt 同法）
  await prisma.testCase.update({
    where: { id: created.id },
    data: { updatedAt: PATH_T_PINNED_UPDATED_AT },
  });
  const staleIso = PATH_T_PINNED_UPDATED_AT.toISOString();
  /** 假的视觉基线：目录在不在 = 清没清（清基线删的是整个目录） */
  const baselineDir = path.join(deps.dirs.baselines, String(created.id));
  const putBaseline = (): void => {
    mkdirSync(baselineDir, { recursive: true });
    writeFileSync(path.join(baselineDir, "step-0.png"), "baseline");
  };
  /** 用例行的取证面：内容两列、回滚不该动的三列、updatedAt、基线目录 */
  const face = async () => {
    const row = await prisma.testCase.findUniqueOrThrow({
      where: { id: created.id },
    });
    return {
      name: row.name,
      stepsJson: row.stepsJson,
      version: row.version,
      enabled: row.enabled,
      folderId: row.folderId,
      priority: row.priority,
      updatedAtMs: row.updatedAt.getTime(),
      baseline: existsSync(baselineDir),
    };
  };

  // 改名（v2）、加步（v3）：改名不清视觉基线，步骤变了才清
  putBaseline();
  await call<PathTCaseRow>("uitest:caseUpdate", created.id, { name: V2_NAME });
  deepStrictEqual(
    existsSync(baselineDir),
    true,
    "改名不清视觉基线（基线绑定步骤结构）",
  );
  await call<PathTCaseRow>("uitest:caseUpdate", created.id, {
    stepsJson: V2_STEPS,
  });
  deepStrictEqual(existsSync(baselineDir), false, "步骤变了清视觉基线");
  const beforeRollback = await face();
  const seededVersions = [
    [1, "human"],
    [2, "human"],
    [3, "human"],
  ];
  deepStrictEqual(
    [
      beforeRollback.name,
      beforeRollback.stepsJson,
      beforeRollback.version,
      (await versionRowsOf(deps, created.id)).map((v) => [v.version, v.source]),
      beforeRollback.updatedAtMs !== PATH_T_PINNED_UPDATED_AT.getTime(),
    ],
    [V2_NAME, V2_STEPS, 3, seededVersions, true],
    "改名、加步各存一次后：名字是新名、步骤是两步、version=3、版本表三行 human，updatedAt 已不是钉住的旧时间（否则「过期」不成立）",
  );

  // caseVersions：倒序、瘦身行、摘要（core 的 version-diff 在真库行上现算）
  const SUM_ADDED = {
    stepsAdded: 1,
    stepsRemoved: 0,
    stepsChanged: 0,
    meta: [],
    configKeys: [],
  };
  const SUM_RENAMED = {
    stepsAdded: 0,
    stepsRemoved: 0,
    stepsChanged: 0,
    meta: ["name"],
    configKeys: [],
  };
  const SLIM_KEYS = ["createdAt", "source", "summary", "version"];
  const list = await call<PathVVersionListItem[]>(
    "uitest:caseVersions",
    created.id,
  );
  if (!list.every((row) => row.createdAt instanceof Date)) {
    fail(
      "路径V 版本三通道",
      "caseVersions 的 createdAt 在出参里不是 Date 实例",
    );
  }
  deepStrictEqual(
    list.map((row) => [
      Object.keys(row).sort(),
      row.version,
      row.source,
      row.summary,
    ]),
    [
      [SLIM_KEYS, 3, "human", SUM_ADDED],
      [SLIM_KEYS, 2, "human", SUM_RENAMED],
      [SLIM_KEYS, 1, "human", null],
    ],
    "caseVersions：最新在前 [3, 2, 1]；行上只有 version / source / createdAt / summary（没有 stepsJson）；v3 的摘要 stepsAdded=1，v2 的摘要 meta=[name]，v1 的摘要是 null",
  );

  // caseVersionGet：整行带 stepsJson / configJson；版本不在回 null
  const FULL_KEYS = [
    "baseUrl",
    "caseId",
    "configJson",
    "createdAt",
    "description",
    "id",
    "name",
    "source",
    "stepsJson",
    "tagsJson",
    "userId",
    "version",
  ];
  const v3 = await call<PathVVersionRow | null>(
    "uitest:caseVersionGet",
    created.id,
    3,
  );
  if (v3 === null) fail("路径V 版本三通道", "caseVersionGet(3) 回 null");
  deepStrictEqual(
    [
      Object.keys(v3).sort(),
      v3.caseId,
      v3.version,
      v3.source,
      v3.name,
      v3.stepsJson,
      v3.configJson,
    ],
    [FULL_KEYS, created.id, 3, "human", V2_NAME, V2_STEPS, null],
    "caseVersionGet(3)：整行带 stepsJson 与 configJson（与瘦身行不同），内容是第 3 版的",
  );
  const v1 = await call<PathVVersionRow | null>(
    "uitest:caseVersionGet",
    created.id,
    1,
  );
  if (v1 === null) fail("路径V 版本三通道", "caseVersionGet(1) 回 null");
  deepStrictEqual(
    contentOf(v1),
    {
      name: V1_NAME,
      baseUrl: null,
      description: null,
      tagsJson: null,
      stepsJson: V1_STEPS,
      configJson: null,
    },
    "caseVersionGet(1)：第 1 版的六个内容字段",
  );
  deepStrictEqual(
    await call<PathVVersionRow | null>("uitest:caseVersionGet", created.id, 99),
    null,
    "版本不在：caseVersionGet 回 null（不抛）",
  );

  // 过期的 expectedUpdatedAt：乐观锁未命中（用例行在、时间不等）→
  // UITEST_CASE_STALE；行与基线目录都不动
  putBaseline();
  await expectVRejected(
    deps.caller,
    "路径V 回滚过期",
    "uitest:caseRollback",
    "UITEST_CASE_STALE: 用例已被其他窗口或 AI 更新，请刷新后重试",
    created.id,
    1,
    staleIso,
  );
  deepStrictEqual(
    await face(),
    { ...beforeRollback, baseline: true },
    "过期的回滚被拒后行不变：名字、步骤、version、三个不动列、updatedAt 与基线目录都原样",
  );

  // 回滚到第 1 版：内容回到 v1，version 加一，enabled / folderId / priority
  // 不动；步骤变了 → 清基线
  const current = await prisma.testCase.findUniqueOrThrow({
    where: { id: created.id },
  });
  const rolled = await call<PathTCaseRow>(
    "uitest:caseRollback",
    created.id,
    1,
    current.updatedAt.toISOString(),
  );
  deepStrictEqual(
    [
      rolled.name,
      rolled.stepsJson,
      rolled.configJson,
      rolled.version,
      rolled.enabled,
      rolled.folderId,
      rolled.priority,
    ],
    [V1_NAME, V1_STEPS, null, 4, false, folder.id, 2],
    "caseRollback 的出参：名字与步骤回到第 1 版、version=4，enabled / folderId / priority 原样",
  );
  deepStrictEqual(
    await call<PathTCaseRow | null>("uitest:caseGet", created.id),
    rolled,
    "caseGet 读回的行与回滚的出参是同一行（库里就是它）",
  );
  const afterRollback = await face();
  deepStrictEqual(
    [afterRollback.baseline, afterRollback.version],
    [false, 4],
    "回滚后步骤与之前不同 → 视觉基线目录被清；用例 version=4",
  );
  const rows = await versionRowsOf(deps, created.id);
  deepStrictEqual(
    rows.map((row) => [row.version, row.source]),
    [
      [1, "human"],
      [2, "human"],
      [3, "human"],
      [4, "rollback"],
    ],
    "版本表恰四行，新版本行 source=rollback",
  );
  deepStrictEqual(
    contentOf(rows[3]),
    contentOf(rows[0]),
    "第 4 版的快照：六个内容字段与第 1 版逐字相同（完整快照，不是增量）",
  );
  deepStrictEqual(
    (await call<PathVVersionListItem[]>("uitest:caseVersions", created.id)).map(
      (row) => [row.version, row.source, row.summary],
    ),
    [
      [
        4,
        "rollback",
        {
          stepsAdded: 0,
          stepsRemoved: 1,
          stepsChanged: 0,
          meta: ["name"],
          configKeys: [],
        },
      ],
      [3, "human", SUM_ADDED],
      [2, "human", SUM_RENAMED],
      [1, "human", null],
    ],
    "回滚后的 caseVersions：v4 / rollback 排最前，它的变化摘要相对 v3 是 meta=[name]、stepsRemoved=1",
  );

  // 换一个 userId：三个通道都不认这个用例——两个通道抛同一句（不泄露
  // 存在性），单版读取回 null；别人的回滚没写库。时间戳给当下的（不过期），
  // 拒绝只可能来自归属
  const { other } = deps;
  await expectVRejected(
    other,
    "路径V 版本三通道归属",
    "uitest:caseVersions",
    "用例不存在或无权访问",
    created.id,
  );
  deepStrictEqual(
    await other.call<PathVVersionRow | null>(
      "uitest:caseVersionGet",
      created.id,
      1,
    ),
    null,
    "他人调 caseVersionGet → null（不是本人的与版本不存在同回 null）",
  );
  const freshIso = (
    await prisma.testCase.findUniqueOrThrow({ where: { id: created.id } })
  ).updatedAt.toISOString();
  await expectVRejected(
    other,
    "路径V 版本三通道归属",
    "uitest:caseRollback",
    "用例不存在或无权访问",
    created.id,
    1,
    freshIso,
  );
  deepStrictEqual(
    (await face()).version,
    4,
    "他人那次回滚被拒在后，用例仍是第 4 版",
  );
  pass(
    "路径V 版本三通道（真库）",
    `用例 ${created.id}（目录 ${folder.id}、priority=2、enabled=false）：改名、加步各存一次后 caseVersions 回 [v3, v2, v1]（行上只有 version / source / createdAt / summary），v3 的变化摘要 stepsAdded=1、v2 的 meta=["name"]、v1 的为 null；caseVersionGet(3) 回整行（12 列，带 stepsJson=两步与 configJson=null）、caseVersionGet(1) 的六个内容字段是第 1 版的、caseVersionGet(99) 回 null；改名不清视觉基线、加步清；过期的 expectedUpdatedAt（${staleIso}）回滚报「UITEST_CASE_STALE: 用例已被其他窗口或 AI 更新，请刷新后重试」，行与基线目录都不变；带当下的时间戳回滚到第 1 版 → 名字与步骤回到第 1 版、version 3→4、enabled=false / folderId=${folder.id} / priority=2 原样、版本表恰四行且新行 source=rollback（六个内容字段与第 1 版逐字相同）、caseVersions 里 v4 的变化摘要是 meta=["name"] + stepsRemoved=1、基线目录被清；换 userId ${PATH_V_OTHER_UID} 调三个通道——caseVersions 与 caseRollback 抛「用例不存在或无权访问」、caseVersionGet 回 null，用例仍是第 4 版`,
  );
}

/** 路径 V 的 HAR 被测页：#api-state 随 /api/data 响应渲染（录制腿服务端回
 *  v=record；回放腿前服务端翻成 v=flipped——回放仍渲染 record 才是出自 HAR
 *  桩，真穿透渲染 flipped 即红） */
const HAR_PAGE_HTML = [
  '<!doctype html><html><head><meta charset="utf-8">',
  "<title>uitest e2e 批3 HAR 测试页</title></head><body>",
  "<main>",
  "  <h1>批3 HAR 测试页</h1>",
  '  <span id="api-state">api:pending</span>',
  "</main>",
  "<script>",
  "  fetch('/api/data').then(function (r) { return r.json(); }).then(function (j) {",
  "    document.getElementById('api-state').textContent = 'api:' + j.v;",
  "  });",
  "</script>",
  "</body></html>",
].join("\n");

/** 场景⑤：HAR 列表与 harName 回放（DR46 / DR66 / DR67）——另建一个用例
 *  （路径 I 场景③断言了它自己那个用例的 HAR 目录里恰一个文件，不往它的目录
 *  里再录） */
async function pathVHar(deps: PathVDeps): Promise<void> {
  const { call, workspaceId, prisma } = deps.caller;
  let apiBody = JSON.stringify({ v: "record" });
  const server = await startPageServer((url) =>
    url.split("?")[0] === "/api/data" ? apiBody : HAR_PAGE_HTML,
  );
  const netUrl = `http://127.0.0.1:${server.port}/`;
  try {
    const created = await call<PathTCaseRow>("uitest:caseCreate", {
      workspaceId,
      name: "e2e 批3-HAR 列表回放",
      stepsJson: JSON.stringify([
        { kind: "goto", url: netUrl },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#api-state" }],
          args: { text: "api:record" },
        },
      ] satisfies UitestStep[]),
    });
    await call<PathTCaseRow>("uitest:caseUpdate", created.id, {
      configJson: JSON.stringify({ harReplay: true }),
    });
    // 录制腿：经 uitest:runCase（observe 不给——渲染层手动运行的调用形状）
    const recordStartedAt = Date.now();
    const record = await call<PathVRunSummary>("uitest:runCase", created.id);
    if (record.status !== "passed" || record.error !== null) {
      fail(
        "路径V HAR 录制",
        `期望 passed 实为 ${record.status}（error=${record.error ?? "-"}）`,
      );
    }
    const files = await call<PathVHarFile[]>("uitest:harList", created.id);
    const [recorded] = files;
    if (files.length !== 1 || recorded === undefined) {
      fail(
        "路径V HAR 列表",
        `录制一次后 harList 期望恰一行实为 ${files.length}：${JSON.stringify(files)}`,
      );
    }
    if (!/^\d+\.har$/.test(recorded.name)) {
      fail(
        "路径V HAR 列表",
        `文件名不是 <时间戳>.har 的形状：${recorded.name}`,
      );
    }
    const harPath = path.join(deps.dirs.har, String(created.id), recorded.name);
    if (!existsSync(harPath)) {
      fail("路径V HAR 列表", `harList 列出的文件不在盘上：${harPath}`);
    }
    const harBytes = readFileSync(harPath);
    const harJson = JSON.parse(harBytes.toString("utf8")) as {
      log?: { entries?: Array<{ request?: { url?: string } }> };
    };
    const entryCount = harJson.log?.entries?.length ?? 0;
    deepStrictEqual(
      [
        recorded.size,
        recorded.recordedAt instanceof Date,
        recorded.recordedAt.getTime() >= recordStartedAt,
        (harJson.log?.entries ?? []).some((entry) =>
          (entry.request?.url ?? "").includes("/api/data"),
        ),
      ],
      [harBytes.length, true, true, true],
      "harList 的那一行：size 是盘上文件的字节数、recordedAt 是 Date 实例且不早于录制开始、HAR 里有 /api/data 条目",
    );
    // 对照：翻转服务端响应——直接向服务端取一次，证明翻过去了（回放腿真
    // 穿透会渲染 api:flipped，expect 即红）
    apiBody = JSON.stringify({ v: "flipped" });
    const served = await (await fetch(`${netUrl}api/data`)).text();
    deepStrictEqual(served, apiBody, "服务端的 /api/data 已翻成 flipped");
    // 两次被拒：文件名守卫与存在性检查都在建立 run 行之前
    const runCount = () =>
      prisma.testRun.count({ where: { caseId: created.id } });
    deepStrictEqual(await runCount(), 1, "前置：这个用例恰一条运行（录制腿）");
    await expectVRejected(
      deps.caller,
      "路径V harName 带路径",
      "uitest:runCase",
      "harName 必须是 .har 文件名（不含路径）",
      created.id,
      undefined,
      undefined,
      undefined,
      "../x.har",
    );
    await expectVRejected(
      deps.caller,
      "路径V harName 不存在",
      "uitest:runCase",
      "HAR 文件不存在：1700000000000.har",
      created.id,
      undefined,
      undefined,
      undefined,
      "1700000000000.har",
    );
    deepStrictEqual(
      await runCount(),
      1,
      "本人那两次被拒都没有建立 run 行（存在性检查在 createRun 之前）",
    );
    // 归属先于文件系统：拿别人的用例 id 带这份（存在的）harName 调
    // runCase、拿别人的用例调 harList——报的都是「用例不存在或无权访问」，
    // 不是「HAR 文件不存在」（两句的差别会成为别人 HAR 文件的存在性探针）
    await expectVRejected(
      deps.other,
      "路径V harName 归属",
      "uitest:runCase",
      "用例不存在或无权访问",
      created.id,
      undefined,
      undefined,
      undefined,
      recorded.name,
    );
    await expectVRejected(
      deps.other,
      "路径V harList 归属",
      "uitest:harList",
      "用例不存在或无权访问",
      created.id,
    );
    deepStrictEqual(await runCount(), 1, "他人那两次被拒也都没有建立 run 行");
    // 回放腿：只传文件名，路径由主进程按 <数据根>/uitest/har/<caseId>/ 拼
    const replay = await call<PathVRunSummary>(
      "uitest:runCase",
      created.id,
      undefined,
      undefined,
      undefined,
      recorded.name,
    );
    if (replay.status !== "passed" || replay.error !== null) {
      fail(
        "路径V harName 回放",
        `期望 passed 实为 ${replay.status}（error=${replay.error ?? "-"}）——服务端已翻转，HAR 桩未生效即 failed`,
      );
    }
    const runs = await prisma.testRun.findMany({
      where: { caseId: created.id },
      orderBy: { id: "asc" },
    });
    deepStrictEqual(
      runs.map((run) => [
        run.id,
        run.triggerType,
        run.status,
        run.passedSteps,
        run.totalSteps,
      ]),
      [
        [record.id, "replay", "passed", 2, 2],
        [replay.id, "replay", "passed", 2, 2],
      ],
      "两行 testRun：录制腿与回放腿都 passed 2/2、triggerType=replay",
    );
    // 回放腿又录了一份（用例的 harReplay 还开着）：两个文件，按修改时间
    // 从新到旧——录制腿那份排最后
    const after = await call<PathVHarFile[]>("uitest:harList", created.id);
    deepStrictEqual(
      [
        after.length,
        after[0]?.name === recorded.name,
        after[after.length - 1]?.name,
      ],
      [2, false, recorded.name],
      "回放腿又录了一份：harList 两个文件，录制腿那份排在最后（按修改时间从新到旧）",
    );
    pass(
      "路径V HAR 列表与 harName 回放（真浏览器真目录）",
      `另建用例 ${created.id}（configJson {"harReplay":true}）经 uitest:runCase 跑一次：run ${record.id} passed，uitest/har/${created.id}/${recorded.name} 落盘（${harBytes.length}B、${entryCount} entries 含 /api/data）；harList 恰一行——name 是时间戳.har、size 等于盘上字节数、recordedAt 是 Date 实例；服务端 /api/data 翻成 flipped（直接取回核实）后：harName "../x.har" 被拒「harName 必须是 .har 文件名（不含路径）」、不存在的 1700000000000.har 被拒「HAR 文件不存在：1700000000000.har」，本人这两次与「他人的用例 id 带这份 harName 调 uitest:runCase」「他人的 uitest:harList」（都报「用例不存在或无权访问」——归属先于文件系统）四次被拒前后 testRun 行数都是 1；带 harName=${recorded.name} 回放 → run ${replay.id} passed 2/2（「api:record」出自 HAR 桩——真穿透渲染 flipped 即红）；回放腿又录一份后 harList 两个文件、录制腿那份排最后`,
    );
  } finally {
    await server.close().catch(() => {});
  }
}

/** 路径 V 的「运行中」被测页：#a 在 2500ms 后翻成 a:ready、#b 在 5000ms 后翻
 *  成 b:ready——两步慢断言各等一次翻转，运行中内存表「一行 → 两行」的两个
 *  窗口才够宽（一行约 1.8 秒、两行 2.5 秒；终审修复波 F-01 加宽——原 1500 /
 *  3000 下一行窗口只有约 0.8 秒，轮询的事件循环卡一次就假红） */
const LIVE_PAGE_HTML = [
  '<!doctype html><html><head><meta charset="utf-8">',
  "<title>uitest e2e 批3 运行中测试页</title></head><body>",
  "<main>",
  "  <h1>批3 运行中测试页</h1>",
  '  <span id="a">a:pending</span> <span id="b">b:pending</span>',
  "</main>",
  "<script>",
  "  setTimeout(function () { document.getElementById('a').textContent = 'a:ready'; }, 2500);",
  "  setTimeout(function () { document.getElementById('b').textContent = 'b:ready'; }, 5000);",
  "</script>",
  "</body></html>",
].join("\n");

/** 场景⑥的步骤：goto + 两步慢断言（各等一次延迟翻转） */
const liveSteps = (liveUrl: string): UitestStep[] => [
  { kind: "goto", url: liveUrl },
  {
    kind: "expect",
    matcher: "text",
    locators: [{ by: "css", selector: "#a" }],
    args: { text: "a:ready" },
  },
  {
    kind: "expect",
    matcher: "text",
    locators: [{ by: "css", selector: "#b" }],
    args: { text: "b:ready" },
  },
];

/** 场景⑥等快照的预算：两份快照最晚在第二步落地时（约 2.5 秒；若第一份
 *  抓到时已有两行，第二份等到第三步落地的 5 秒）都抓得到，给到 8 秒 */
const LIVE_SNAPSHOT_BUDGET_MS = 8_000;

/** electron stub 的窗口面（captureUitestBroadcast 临时换上一个假窗口抓广播） */
interface StubWindow {
  isDestroyed: () => boolean;
  webContents: { send: (channel: string, payload: unknown) => void };
}

/** 抓这一段里的 uitest:* 广播：把 electron stub 的窗口面临时换成一个假窗口，
 *  返回按发出次序记下的 { channel, payload }；finally 还原（路径 V 场景⑥与
 *  路径 W 手动批量共用）。假窗口收得到全部广播，调用方按通道前缀筛 */
async function captureUitestBroadcast<T>(
  run: (events: { channel: string; payload: unknown }[]) => Promise<T>,
): Promise<T> {
  /** 抓到的广播（通道 + 载荷），按发出次序 */
  const events: { channel: string; payload: unknown }[] = [];
  const electronStub = (await import("electron")) as unknown as {
    BrowserWindow: { getAllWindows: () => StubWindow[] };
  };
  const originalWindows = electronStub.BrowserWindow.getAllWindows;
  // stub 的 BrowserWindow 恒回空数组（广播落不到任何消费者）——换成
  // 一个假窗口，把广播记下来；finally 还原
  electronStub.BrowserWindow.getAllWindows = () => [
    {
      isDestroyed: () => false,
      webContents: {
        send: (channel, payload) => {
          events.push({ channel, payload });
        },
      },
    },
  ];
  try {
    return await run(events);
  } finally {
    electronStub.BrowserWindow.getAllWindows = originalWindows;
  }
}

/** 场景⑥：运行中的逐步结果（DR30 / DR33，DR 批3 Task 4）——发起运行不
 *  await，轮询 uitest:runGet 抓运行中的快照：内存表顶替库行（行 id 从 1 起
 *  连续、没有截图与 diff）、每条步骤结果推进一行；收口后读回的是库行；广播
 *  次序 runStarted → stepFinished × 步数 → runFinished；结束清表 */
async function pathVLiveSteps(deps: PathVDeps): Promise<void> {
  const { call, workspaceId, prisma } = deps.caller;
  const server = await startPageServer(() => LIVE_PAGE_HTML);
  const liveUrl = `http://127.0.0.1:${server.port}/`;
  const LABEL = "路径V 运行中的逐步结果";
  try {
    await captureUitestBroadcast(async (events) => {
      const created = await call<PathTCaseRow>("uitest:caseCreate", {
        workspaceId,
        name: "e2e 批3-运行中的逐步结果",
        stepsJson: JSON.stringify(liveSteps(liveUrl)),
      });
      await call<PathTCaseRow>("uitest:caseUpdate", created.id, {
        configJson: JSON.stringify({ stepScreenshots: true }),
      });
      // 发起运行不 await（observe=false：不开帧流，广播里只剩生命周期事件）；
      // run 行在 replayCase 开头建立，id 从库里取
      const firedAt = Date.now();
      const running = call<PathVRunSummary>(
        "uitest:runCase",
        created.id,
        false,
      );
      void running.catch(() => {}); // 真拒了在下面 await 处报，别成未处理拒绝
      const caught: {
        runId: number | null;
        first?: PathVRunDetail;
        second?: PathVRunDetail;
        firstAtMs?: number;
        secondAtMs?: number;
      } = { runId: null };
      /** 读一次这个 run：run 行还没建回 undefined；已收口回 "ended"；否则回
       *  快照（steps 是内存表顶替后的行） */
      const probe = async (): Promise<PathVRunDetail | "ended" | undefined> => {
        if (caught.runId === null) {
          caught.runId =
            (
              await prisma.testRun.findFirst({
                where: { caseId: created.id },
                orderBy: { id: "desc" },
                select: { id: true },
              })
            )?.id ?? null;
          if (caught.runId === null) return undefined;
        }
        const snapshot = await call<PathVRunDetail | null>(
          "uitest:runGet",
          caught.runId,
        );
        if (snapshot === null) return undefined;
        return snapshot.run.status === "running" ? snapshot : "ended";
      };
      /** 轮询到运行中的快照行数达到 minRows（记下时刻）；收口了就停——
       *  调用点按 undefined 判「没抓到」 */
      const catchSnapshot = async (
        key: "first" | "second",
        minRows: number,
        what: string,
      ): Promise<PathVRunDetail | undefined> => {
        await waitUntil(
          async () => {
            const seen = await probe();
            if (seen === "ended") return true;
            if (seen !== undefined && seen.steps.length >= minRows) {
              // 运行中 runGet 回的 steps 是内存表那个数组的引用（readLiveSteps
              // 原样回它）——不拷的话跑完再读已经长成三行；抓到时逐行拷下来
              caught[key] = {
                ...seen,
                steps: seen.steps.map((step) => ({ ...step })),
              };
              caught[`${key}AtMs`] = Date.now() - firedAt;
              return true;
            }
            return false;
          },
          LIVE_SNAPSHOT_BUDGET_MS,
          LABEL,
          what,
        );
        return caught[key];
      };
      const first =
        (await catchSnapshot("first", 1, "运行中没等到带步骤行的快照")) ??
        fail(LABEL, "运行在抓到第一份快照前就收口了（慢断言的窗口不够宽？）");
      const runId = caught.runId ?? fail(LABEL, "没找到这次运行的 run 行");
      // 第二份要恰比第一份多一行：第一份抓到时已有几行，第二份就等到再推进
      // 一行（终审修复波 F-01：不写死「两行」——轮询的事件循环卡一次时第一份
      // 可能已带两行，写死两行会让第二份抓到的还是同一份）
      const second =
        (await catchSnapshot(
          "second",
          first.steps.length + 1,
          "运行中没等到再推进一行的快照",
        )) ??
        fail(LABEL, "运行在抓到第二份快照前就收口了（慢断言的窗口不够宽？）");
      const summary = await running;
      if (summary.status !== "passed" || summary.error !== null) {
        fail(
          LABEL,
          `期望 passed 实为 ${summary.status}（error=${summary.error ?? "-"}）`,
        );
      }
      deepStrictEqual(
        summary.id,
        runId,
        "uitest:runCase 的出参就是轮询的那个 run",
      );

      // (a) 两份运行中的快照：running、行 id 从 1 起连续、行数在 1 到总步数
      // 之间（最后一步推进后到收口之间内存表是满的、run 仍 running）、每步
      // 截图开着但内存行没有截图与 diff、startedAt 是 Date 实例
      const stepCount = liveSteps(liveUrl).length;
      for (const [what, snapshot] of [
        ["第一份", first],
        ["第二份", second],
      ] as const) {
        const rows = snapshot.steps.length;
        deepStrictEqual(
          [
            snapshot.run.status,
            snapshot.run.id,
            rows >= 1 && rows <= stepCount,
            snapshot.steps.map((step) => step.id),
            snapshot.steps.map((step) => [
              step.screenshotPath,
              step.diffImageRelPath,
              step.startedAt instanceof Date,
            ]),
          ],
          [
            "running",
            runId,
            true,
            Array.from({ length: rows }, (_, i) => i + 1),
            Array.from({ length: rows }, () => [null, null, true]),
          ],
          `${what}快照：运行 running、行数在 1 到总步数（${stepCount}）之间、行 id 是从 1 起的连续序号、每步截图开着但内存行的 screenshotPath / diffImageRelPath 都是 null、startedAt 是 Date 实例`,
        );
      }
      /** 一份快照的步骤行三元组（步序号 / 步类型 / 结论） */
      type LiveRow = [number, string, string];
      const rowsOf = (snapshot: PathVRunDetail): LiveRow[] =>
        snapshot.steps.map((step) => [
          step.stepIndex,
          step.stepKind,
          step.status,
        ]);
      /** 终审修复波 F-01：两份快照不写死「恰是 goto」「恰两行」，只要求都是
       *  终态三行的前缀、第二份恰比第一份多一行——轮询的事件循环卡一次时
       *  第一份可能已带两行，按前缀判不假红 */
      const FINAL_ROWS: LiveRow[] = [
        [0, "goto", "passed"],
        [1, "expect", "passed"],
        [2, "expect", "passed"],
      ];
      const sameRow = (a: LiveRow, b: LiveRow | undefined) =>
        b !== undefined && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
      const isPrefixOfFinal = (rows: LiveRow[]) =>
        rows.length <= FINAL_ROWS.length &&
        rows.every((row, i) => sameRow(row, FINAL_ROWS[i]));
      const firstRows = rowsOf(first);
      const secondRows = rowsOf(second);
      deepStrictEqual(
        [
          firstRows.length >= 1 && firstRows.length < FINAL_ROWS.length,
          isPrefixOfFinal(firstRows),
          secondRows.length === firstRows.length + 1,
          isPrefixOfFinal(secondRows),
        ],
        [true, true, true, true],
        `第一份快照 ${JSON.stringify(firstRows)} 是终态三行的前缀（1..2 行）；第二份 ${JSON.stringify(secondRows)} 恰比第一份多一行、也是前缀（每条步骤结果产生时推进一行）`,
      );

      // (b) 收口后读同一个 run：passed、steps 就是 testStepResult 的库行（行数
      // = 步数）、开了每步截图的通过步 screenshotPath 非空、id 是库的自增 id
      // 而不是 1..n；内存表已清
      const after = await call<PathVRunDetail | null>("uitest:runGet", runId);
      if (after === null) fail(LABEL, "收口后 uitest:runGet 回 null");
      deepStrictEqual(
        after.steps,
        await prisma.testStepResult.findMany({
          where: { runId },
          orderBy: [{ stepIndex: "asc" }, { id: "asc" }],
        }),
        "收口后 uitest:runGet 的 steps 就是 testStepResult 的库行",
      );
      const dbIds = after.steps.map((step) => step.id);
      deepStrictEqual(
        [
          after.run.status,
          rowsOf(after),
          after.steps.map((step) => step.screenshotPath),
          dbIds.every((id, i) => id === i + 1),
          dbIds[0] <= stepCount,
        ],
        [
          "passed",
          FINAL_ROWS,
          [0, 1, 2].map((i) => `uitest/runs/${runId}/step-${i}.png`),
          false,
          false,
        ],
        `收口后：passed、三步各一行（终态三行与运行中快照的前缀判据是同一个常量）、每步截图开着所以 screenshotPath 非空（uitest/runs/<runId>/step-<n>.png）、库行的 id 是自增 id（不是 1..n，首行 id 大于总步数 ${stepCount}）`,
      );
      deepStrictEqual(
        [
          Object.keys(first.steps[0]).sort(),
          [
            first.steps[0].stepIndex,
            first.steps[0].stepKind,
            first.steps[0].status,
          ],
        ],
        [
          Object.keys(after.steps[0]).sort(),
          [
            after.steps[0].stepIndex,
            after.steps[0].stepKind,
            after.steps[0].status,
          ],
        ],
        "内存行与库行同形（键集合相同），第一份快照的那一行与库里的第 1 步是同一个步、同一个结论",
      );
      const { readLiveSteps } =
        await import("../../../electron/domains/ai/uitest/live-steps.ts");
      deepStrictEqual(
        readLiveSteps(runId),
        null,
        "运行结束后内存表里没有这个 run（清表）",
      );

      // (c) 广播次序（observe=false 没有帧流）：runStarted（runId 先行）→ 每条
      // 步骤结果 stepFinished 一次 → runFinished。只看 uitest:* 通道——假窗口
      // 收得到全部广播，别的总线这几秒里发什么与这条断言无关
      const uitestEvents = events.filter((event) =>
        event.channel.startsWith("uitest:"),
      );
      deepStrictEqual(
        uitestEvents.map((event) => [event.channel, event.payload]),
        [
          ["uitest:runStarted", { runId, caseId: created.id }],
          ["uitest:stepFinished", { runId, caseId: created.id }],
          ["uitest:stepFinished", { runId, caseId: created.id }],
          ["uitest:stepFinished", { runId, caseId: created.id }],
          [
            "uitest:runFinished",
            { runId, caseId: created.id, status: "passed" },
          ],
        ],
        "uitest:* 广播（经假窗口抓到）：runStarted 一次（runId 先行）、每条步骤结果 stepFinished 一次（载荷 {runId, caseId}）、runFinished 一次（带 status）——没有别的",
      );
      /** 一份快照的步骤行写成 `[#1 goto/passed, …]`（PASS 行用） */
      const showRows = (snapshot: PathVRunDetail) =>
        `[${snapshot.steps.map((step) => `#${step.id} ${step.stepKind}/${step.status}`).join(", ")}]`;
      pass(
        "路径V 运行中的逐步结果（真浏览器真库）",
        `用例 ${created.id}（三步：goto + 两步慢断言，每步截图开）经 uitest:runCase（observe=false）发起后不 await、轮询 uitest:runGet：第 ${caught.firstAtMs}ms 抓到第一份快照——run ${runId} running、steps ${showRows(first)}（id 从 1 起、screenshotPath / diffImageRelPath 都是 null、startedAt 是 Date）；第 ${caught.secondAtMs}ms 抓到第二份——${showRows(second)}，恰比第一份多一行；收口后同一 run：passed，steps 就是 testStepResult 的库行（id ${dbIds.join("/")}，不再是 1..n），三步 screenshotPath = [${after.steps.map((step) => step.screenshotPath?.split("/").pop()).join(", ")}]；广播次序 ${uitestEvents.map((event) => event.channel.replace("uitest:", "")).join(" → ")}；结束后 readLiveSteps 回 null`,
      );
    });
  } finally {
    await server.close().catch(() => {});
  }
}

/**
 * 路径 V 入口：真 prisma + 真 SQLite + 真目录 + 真 Chromium 上经已注册的
 * 通道 handler 走前五个任务的通道（与路径 T / U 共用一个调用器；用例落在
 * 路径 D 的空间里——读面都按本路径的 id 取，前面路径遗留的数据不影响）。
 * 为什么单测不够：单测的 prisma 是桩、浏览器是替身——每步截图是否真补了
 * 图、PNG 是否真落进 uitest/runs/<runId>/、configJson 原串是否原样落库并
 * 多一版、版本行的完整快照、乐观锁在真库上的等值比较、回滚写回六个字段
 * 且不动三个本地/启停列、清基线真删目录、HAR 真录真列、harName 的文件在
 * 主进程拼的路径下真被读到并转成桩、运行中的逐步结果（内存表顶替库行、
 * 逐条推进、stepFinished 广播、结束清表）——这些只有这里有证据。排在
 * 路径 U 之后，留下的数据没有后续路径可影响。
 */
async function runPathV(workspaceId: number, pageUrl: string): Promise<void> {
  const caller = await makeRegisteredCaller(workspaceId);
  // 「他人」：真建 user 行（handleUser 的 verifyUserId 验签后回查 user 表），
  // 再以它签 token——版本三通道与 harList / runCase 的归属腿都用它
  await caller.prisma.user.create({
    data: {
      id: PATH_V_OTHER_UID,
      username: PATH_V_OTHER_USERNAME,
      password: "-",
    },
  });
  const other = await makeRegisteredCaller(workspaceId, {
    id: PATH_V_OTHER_UID,
    username: PATH_V_OTHER_USERNAME,
  });
  const { default: UitestRepo } =
    await import("../../../electron/domains/ai/uitest/uitest.repo.ts");
  const { replayCase } =
    await import("../../../electron/domains/ai/uitest/uitest-ipc.ts");
  const { appDataHome, uitestBaselinesDir, uitestHarDir, uitestRunsDir } =
    await import("../../../electron/commons/paths.ts");
  const deps: PathVDeps = {
    caller,
    other,
    UitestRepo,
    replayCase,
    dirs: {
      appHome: appDataHome(),
      runs: uitestRunsDir(),
      har: uitestHarDir(),
      baselines: uitestBaselinesDir(),
    },
  };
  const shotCaseId = await pathVStepScreenshotsOn(deps, pageUrl);
  await pathVStepScreenshotsOff(deps, shotCaseId);
  await pathVConfigJson(deps);
  await pathVCaseVersions(deps);
  await pathVHar(deps);
  await pathVLiveSteps(deps);
}

// —— 路径 W：概览与凭据 usedBy、手动批量运行（DR 批4 Task 5，DR81 / DR23；
// 台账 P3-65）——单测的 prisma 是桩、浏览器是替身，概览四条语句（三条原生查询
// 加一次 findMany）在真库上的分桶与归属、usedBy 的引用归并、删除拦截的不删行、
// runMany 的在途槽位与 batchProgress 的真序列只有这里有证据 ——

/** 本路径五个用例的名字（健康面与 usedBy 的期望值里逐字出现） */
const PATH_W_NAME_A = "e2e 批4-时过时不过";
const PATH_W_NAME_B = "e2e 批4-连续失败";
const PATH_W_NAME_C = "e2e 批4-已停用";
const PATH_W_NAME_D = "e2e 批4-从未运行-P1";
const PATH_W_NAME_E = "e2e 批4-从未运行";
/** 本路径的三条凭据、引用 Z 的那个用例、他人在场的凭据的名字 */
const PATH_W_CRED_X_NAME = "e2e 批4-登录态";
const PATH_W_CRED_Y_NAME = "e2e 批4-备用";
const PATH_W_CRED_Z_NAME = "e2e 批4-别处引用";
const PATH_W_CRED_Z_USE_NAME = "e2e 批4-别处引用的用例";
const PATH_W_CRED_OTHER_NAME = "e2e 批4-他人的";
/** 批量运行的两个用例名 */
const PATH_W_BATCH_F_NAME = "e2e 批4-批量甲";
const PATH_W_BATCH_G_NAME = "e2e 批4-批量乙";
/** 「运行被清理光」段的两个用例名 */
const PATH_W_NAME_H = "e2e 批4-记录被清理光";
const PATH_W_NAME_I = "e2e 批4-清理后仍有记录";
/** 场景④的断言锚（waitUntil 超时与 deepStrictEqual 的失败信息共用） */
const PATH_W_BATCH_LABEL = "路径W 手动批量运行与停止";
/** 等批量进度事件的预算：被测页 1500ms 后才就绪，第一例至少跑两秒；
 *  浏览器冷启动另计 */
const PATH_W_BATCH_WAIT_MS = 20_000;

/** uitest:overview 的出参（overview.ts 的 UitestOverview） */
type PathWOverview =
  import("../../../electron/domains/ai/uitest/overview.ts").UitestOverview;
/** uitest:credentialList 的一行（仓储 listCredentials 的回值） */
type PathWCredentialRow = Awaited<
  ReturnType<typeof UitestRepo.listCredentials>
>[number];
/** uitest:runMany 的结果行 */
type PathWBatchItem =
  import("../../../electron/domains/ai/uitest/case-batch-run.ts").BatchRunItem;
/** 事件 uitest:batchProgress 的载荷 */
type PathWBatchEvent =
  import("../../../electron/domains/ai/uitest/case-batch-run.ts").BatchProgressEvent;
/** 假窗口抓到的一条广播（captureUitestBroadcast 的回调入参的元素） */
interface PathWBroadcast {
  channel: string;
  payload: unknown;
}
/** 路径 W 四组断言共用的取证面（照 PathVDeps 的形状） */
interface PathWDeps {
  /** 本人（PATH_D_UID 签的 token）；工作空间是本路径自建的 */
  caller: Awaited<ReturnType<typeof makeRegisteredCaller>>;
  /** 「他人」（PATH_V_OTHER_UID 签的 token）——归属腿用 */
  other: Pick<
    Awaited<ReturnType<typeof makeRegisteredCaller>>,
    "call" | "rejectionOf"
  >;
  UitestRepo: typeof UitestRepo;
  workspaceId: number;
  /** 夹具里的用例 / 运行 / 凭据 id（场景①③与断言共用） */
  seeded: {
    a: number;
    b: number;
    c: number;
    d: number;
    e: number;
    credX: number;
    credY: number;
    credZ: number;
    /** credZ 的引用用例（落在路径 D 的空间里） */
    credZUse: number;
    /** B 的两次 createRun 的运行 id（先 assertion、后 timeout） */
    bRunIds: number[];
  };
}

/** 本地日历日的 yyyy-MM-dd（概览 daily 的 date 键同形）——期望值自算，
 *  不借被测的 localDateKey */
const localDateKeyOf = (at: Date): string =>
  [at.getFullYear(), at.getMonth() + 1, at.getDate()]
    .map((n) => String(n).padStart(2, "0"))
    .join("-");

/** A / B / C 的运行。A 的四条按开始时间先后插入——不要重排：
 *  RUN_WINDOW_SQL 拿运行 id 倒序当时间序，自增 id 序必须与 startedAt 序一致
 *  （真实运行如此），A 的近窗才是 failed → passed → error；换个次序插，A 的
 *  近窗首条就是 error、结尾连续失败 2 次，进 failing 段。最后一条直插
 *  running（今天）——不进任何数字。B 走真 createRun → finishRun（今天两次，
 *  都 failed），最近结果三个字段随之写入。C 三条 failed（12 天前——落在近
 *  7 天的上一周期里）。回 B 的两个运行 id */
async function seedWRuns(
  deps: Omit<PathWDeps, "seeded">,
  cases: { a: number; b: number; c: number },
): Promise<number[]> {
  const { prisma } = deps.caller;
  const { UitestRepo } = deps;
  const { a, b, c } = cases;
  await insertRun(prisma, a, "replay", "error", daysAgo(20), {
    failureCategory: "timeout",
  });
  await insertRun(prisma, a, "schedule", "passed", daysAgo(2));
  await insertRun(prisma, a, "replay", "failed", daysAgo(1), {
    failureCategory: "selector",
  });
  await insertRun(prisma, a, "replay", "running", new Date());
  const bRunIds: number[] = [];
  for (const failureCategory of ["assertion", "timeout"] as const) {
    const run = await UitestRepo.createRun({
      caseId: b,
      triggerType: "replay",
      stepsSnapshotJson: "[]",
    });
    await UitestRepo.finishRun(run.id, {
      status: "failed",
      passedSteps: 1,
      failedSteps: 1,
      totalSteps: 2,
      durationMs: 5,
      failureCategory,
    });
    bRunIds.push(run.id);
  }
  for (let i = 0; i < 3; i += 1) {
    await insertRun(prisma, c, "replay", "failed", daysAgo(12), {
      failureCategory: "assertion",
    });
  }
  return bRunIds;
}

/** 夹具：三条凭据先建（A / B 引用 X，Z 由路径 D 空间里的一个用例引用，他人
 *  的凭据在场）、五个用例（C 停用、D 的优先级是 P1），再铺运行——回断言
 *  共用的 id */
async function seedPathW(
  deps: Omit<PathWDeps, "seeded">,
  pathDWorkspaceId: number,
): Promise<PathWDeps["seeded"]> {
  const { UitestRepo, workspaceId } = deps;
  const sealed = "enc:v1:AAAA";
  const credX = await UitestRepo.createCredential(
    PATH_D_UID,
    PATH_W_CRED_X_NAME,
    sealed,
  );
  const credY = await UitestRepo.createCredential(
    PATH_D_UID,
    PATH_W_CRED_Y_NAME,
    sealed,
  );
  const credZ = await UitestRepo.createCredential(
    PATH_D_UID,
    PATH_W_CRED_Z_NAME,
    sealed,
  );
  await UitestRepo.createCredential(
    PATH_V_OTHER_UID,
    PATH_W_CRED_OTHER_NAME,
    sealed,
  );
  const makeCase = (
    name: string,
    extra: { credentialId?: number; priority?: number } = {},
  ) =>
    UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name,
      stepsJson: PATH_T_SEED_STEPS,
      ...extra,
    });
  const a = (await makeCase(PATH_W_NAME_A, { credentialId: credX.id })).id;
  const b = (await makeCase(PATH_W_NAME_B, { credentialId: credX.id })).id;
  const c = (await makeCase(PATH_W_NAME_C, { priority: 0 })).id;
  await UitestRepo.updateCase(c, PATH_D_UID, { enabled: false });
  const d = (await makeCase(PATH_W_NAME_D, { priority: 1 })).id;
  const e = (await makeCase(PATH_W_NAME_E)).id;
  const credZUse = await UitestRepo.createCase({
    userId: PATH_D_UID,
    workspaceId: pathDWorkspaceId,
    name: PATH_W_CRED_Z_USE_NAME,
    stepsJson: PATH_T_SEED_STEPS,
    credentialId: credZ.id,
  });
  const bRunIds = await seedWRuns(deps, { a, b, c });
  return {
    a,
    b,
    c,
    d,
    e,
    credX: credX.id,
    credY: credY.id,
    credZ: credZ.id,
    credZUse: credZUse.id,
    bRunIds,
  };
}

/** 健康面的期望值（场景①②共用——健康类不随时间范围变）：B 行的 lastRunAt
 *  是它第二次收口的完成时间（finishRun 让 lastRunAt 与 finishedAt 取同一
 *  时刻，期望值从 testRun 行读——两处不一致即红） */
async function expectWHealth(
  deps: PathWDeps,
  overview: PathWOverview,
  what: string,
): Promise<void> {
  const { a, b, d, e, bRunIds } = deps.seeded;
  const second = await deps.caller.prisma.testRun.findUniqueOrThrow({
    where: { id: bRunIds[1] },
    select: { finishedAt: true },
  });
  deepStrictEqual(
    overview.health,
    {
      caseCount: 5,
      failing: 2,
      failingStreak3: 0,
      flaky: 1,
      attention: [
        {
          caseId: b,
          name: PATH_W_NAME_B,
          reason: "failing",
          streak: 2,
          failCount: null,
          priority: null,
          lastRunId: bRunIds[1],
          lastRunAt: second.finishedAt,
          lastStatus: "failed",
        },
        {
          caseId: a,
          name: PATH_W_NAME_A,
          reason: "flaky",
          streak: null,
          failCount: 1,
          priority: null,
          lastRunId: null,
          lastRunAt: null,
          lastStatus: "failed",
        },
        {
          caseId: d,
          name: PATH_W_NAME_D,
          reason: "neverRun",
          streak: null,
          failCount: null,
          priority: 1,
          lastRunId: null,
          lastRunAt: null,
          lastStatus: null,
        },
        {
          caseId: e,
          name: PATH_W_NAME_E,
          reason: "neverRun",
          streak: null,
          failCount: null,
          priority: null,
          lastRunId: null,
          lastRunAt: null,
          lastStatus: null,
        },
      ],
    },
    `${what}：health 应是 caseCount 5（含停用的 C）/ failing 2 / failingStreak3 0 / flaky 1，「需要关注」依次是 B（failing，结尾连续失败 2 次，最近运行是第二次收口的那条）、A（flaky，近窗 failed 1 次）、D（neverRun，P1 在前）、E（neverRun，未设优先级）——停用的 C 不在其中，running 那条不占 A 的近窗`,
  );
}

/** 场景①：概览通道——近 7 天的活动面与健康面、归属、入参 */
async function pathWOverview(deps: PathWDeps): Promise<void> {
  const { caller, other, workspaceId, seeded } = deps;
  const LABEL = "路径W 概览通道";
  const overview = await caller.call<PathWOverview>("uitest:overview", {
    workspaceId,
    days: 7,
  });
  await expectWHealth(deps, overview, "近 7 天");
  const { activity } = overview;
  deepStrictEqual(
    [
      overview.days,
      activity.runs,
      activity.prevRuns,
      activity.byTrigger,
      activity.passed,
      activity.failed,
      activity.error,
      activity.passRate,
      activity.prevPassRate,
      activity.daily.length,
      activity.daily[6],
      activity.reasons,
    ],
    [
      7,
      4,
      3,
      { replay: 3, ai: 0, heal: 0, schedule: 1 },
      1,
      3,
      0,
      0.25,
      0,
      7,
      { date: localDateKeyOf(new Date()), passed: 0, failed: 2, error: 0 },
      [
        { category: "assertion", count: 1 },
        { category: "timeout", count: 1 },
        { category: "selector", count: 1 },
      ],
    ],
    `${LABEL}：activity 应是 runs 4（A 的 passed 与 failed、B 的两条）/ prevRuns 3（停用的 C 在上一周期的三条——活动面不看用例是否启用）/ byTrigger replay 3 + schedule 1 / passed 1 / failed 3 / error 0 / passRate 0.25 / prevPassRate 0 / daily 7 格且今天是 passed 0 / failed 2 / error 0 / reasons 同数按值序 assertion、timeout、selector；A 20 天前的 error 与 running 那条不在任何数字里`,
  );
  deepStrictEqual(
    [
      overview.from instanceof Date,
      overview.to instanceof Date,
      overview.prevFrom instanceof Date,
      overview.prevFrom < overview.from,
      overview.from < overview.to,
    ],
    [true, true, true, true, true],
    `${LABEL}：from / to / prevFrom 应是 Date 实例且 prevFrom < from < to`,
  );
  // 归属：他人拿同一个 workspaceId 调——用例与运行都不是他的，全空
  const theirs = await other.call<PathWOverview>("uitest:overview", {
    workspaceId,
    days: 7,
  });
  deepStrictEqual(
    [
      theirs.health.caseCount,
      theirs.health.attention,
      theirs.activity.runs,
      theirs.activity.passRate,
    ],
    [0, [], 0, null],
    `${LABEL}：他人调同一个 workspaceId 应是 caseCount 0、需要关注空、runs 0、passRate null`,
  );
  // 入参：两个键都在取数之前被拒（校验与用户无关——本人调）
  await expectVRejected(
    caller,
    LABEL,
    "uitest:overview",
    "days 必须为 7 / 30",
    { workspaceId, days: 14 },
  );
  await expectVRejected(
    caller,
    LABEL,
    "uitest:overview",
    "workspaceId 必须为整数",
    { workspaceId: 1.5, days: 7 },
  );
  pass(
    "路径W 概览通道（真库）",
    `本路径专用空间 ${workspaceId}（user ${PATH_D_UID}）五个用例 A ${seeded.a}（passed 2 天前 / failed 1 天前 / error 20 天前 / running 今天）、B ${seeded.b}（真 createRun → finishRun 两次，今天都 failed）、C ${seeded.c}（停用，三条 failed 12 天前）、D ${seeded.d}（P1，从未运行）、E ${seeded.e}（从未运行）经 uitest:overview { days: 7 }：health = caseCount ${overview.health.caseCount} / failing ${overview.health.failing} / failingStreak3 ${overview.health.failingStreak3} / flaky ${overview.health.flaky}，「需要关注」= ${overview.health.attention.map((item) => `${item.caseId}:${item.reason}`).join(" → ")}；activity = runs ${activity.runs} / prevRuns ${activity.prevRuns} / byTrigger ${JSON.stringify(activity.byTrigger)} / passed ${activity.passed} / failed ${activity.failed} / error ${activity.error} / passRate ${activity.passRate} / prevPassRate ${activity.prevPassRate} / daily ${activity.daily.length} 格（今天 ${JSON.stringify(activity.daily[6])}） / reasons ${JSON.stringify(activity.reasons)}；from / to / prevFrom 都是 Date 且 prevFrom < from < to；他人（user ${PATH_V_OTHER_UID}）同一个空间：caseCount ${theirs.health.caseCount}、attention ${theirs.health.attention.length} 行、runs ${theirs.activity.runs}、passRate ${theirs.activity.passRate}；days: 14 被拒「days 必须为 7 / 30」、workspaceId: 1.5 被拒「workspaceId 必须为整数」`,
  );
}

/** 场景②：近 30 天——活动面换成 30 天的分桶，健康面与近 7 天逐字段相同 */
async function pathWOverviewMonth(deps: PathWDeps): Promise<void> {
  const { caller, workspaceId } = deps;
  const LABEL = "路径W 概览近 30 天";
  const month = await caller.call<PathWOverview>("uitest:overview", {
    workspaceId,
    days: 30,
  });
  const week = await caller.call<PathWOverview>("uitest:overview", {
    workspaceId,
    days: 7,
  });
  const { activity } = month;
  deepStrictEqual(
    [
      month.days,
      activity.daily.length,
      activity.runs,
      activity.prevRuns,
      activity.passed,
      activity.failed,
      activity.error,
      activity.passRate,
      activity.prevPassRate,
    ],
    [30, 30, 8, 0, 1, 6, 1, 0.125, null],
    `${LABEL}：activity 应是 daily 30 格 / runs 8（A 三条 + B 两条 + C 三条）/ prevRuns 0（上一个 30 天没有已收口的运行）/ passed 1 / failed 6 / error 1 / passRate 0.125 / prevPassRate null`,
  );
  await expectWHealth(deps, month, "近 30 天");
  deepStrictEqual(
    month.health,
    week.health,
    `${LABEL}：health 应与近 7 天逐字段相同（健康类不随时间范围变）`,
  );
  pass(
    "路径W 概览近 30 天（真库）",
    `同一空间 ${workspaceId} 经 uitest:overview { days: 30 }：runs ${activity.runs} / prevRuns ${activity.prevRuns} / passed ${activity.passed} / failed ${activity.failed} / error ${activity.error} / passRate ${activity.passRate} / prevPassRate ${activity.prevPassRate} / daily ${activity.daily.length} 格；health 与近 7 天逐字段相同（caseCount ${month.health.caseCount} / failing ${month.health.failing} / flaky ${month.health.flaky}，「需要关注」${month.health.attention.map((item) => `${item.caseId}:${item.reason}`).join(" → ")}）`,
  );
}

/** 场景③：凭据清单的 usedBy 与删除拦截（DR54） */
async function pathWCredentials(
  deps: PathWDeps,
  credZUseName: string,
): Promise<void> {
  const { caller, seeded } = deps;
  const LABEL = "路径W 凭据 usedBy 与删除拦截";
  const list = () => caller.call<PathWCredentialRow[]>("uitest:credentialList");
  const rowOf = (rows: PathWCredentialRow[], name: string) =>
    rows.find((row) => row.name === name) ??
    fail(LABEL, `清单里没有「${name}」`);
  const rows = await list();
  const x = rowOf(rows, PATH_W_CRED_X_NAME);
  const y = rowOf(rows, PATH_W_CRED_Y_NAME);
  const z = rowOf(rows, PATH_W_CRED_Z_NAME);
  deepStrictEqual(
    [
      x.usedBy,
      x.usedBy.length,
      y.usedBy,
      y.usedBy.length,
      z.usedBy,
      z.usedBy.length,
      rows.some((row) => row.name === PATH_W_CRED_OTHER_NAME),
      [x, y, z].map((row) => [row.byteSize > 0, row.encrypted]),
    ],
    [
      [
        { caseId: seeded.a, name: PATH_W_NAME_A },
        { caseId: seeded.b, name: PATH_W_NAME_B },
      ],
      2,
      [],
      0,
      [{ caseId: seeded.credZUse, name: credZUseName }],
      1,
      false,
      [
        [true, true],
        [true, true],
        [true, true],
      ],
    ],
    `${LABEL}：X 的 usedBy 应是引用它的 A、B 两个用例（按用例 id 升序）、usedBy.length 2；Y 没人引用（[] / 0）；Z 只被路径 D 空间那个用例引用；他人的凭据不在本人的清单里；三条 byteSize > 0、encrypted 为 true`,
  );
  // 删除：被引用的拦下且不删行；没人引用的删掉
  const blocked = await caller.call<
    { ok: false; caseNames: string[] } | { ok: true }
  >("uitest:credentialDelete", x.id);
  if (blocked.ok) fail(LABEL, "删 X 没被拦截（它被 A、B 引用）");
  deepStrictEqual(
    [...blocked.caseNames].sort(),
    [PATH_W_NAME_A, PATH_W_NAME_B].sort(),
    `${LABEL}：删 X 的 caseNames 应恰是引用它的 A、B 两个名字`,
  );
  deepStrictEqual(
    await caller.call("uitest:credentialDelete", y.id),
    { ok: true },
    `${LABEL}：删 Y 应是 { ok: true }`,
  );
  const after = await list();
  deepStrictEqual(
    [
      after.some((row) => row.id === x.id),
      after.some((row) => row.id === y.id),
    ],
    [true, false],
    `${LABEL}：删 X 一次后 X 仍在（被引用的不删行），删 Y 后清单里没有 Y`,
  );
  pass(
    "路径W 凭据 usedBy 与删除拦截（真库）",
    `uitest:credentialList（user ${PATH_D_UID}，清单 ${rows.length} 条——含前面各路径建的，不断言总数）：X ${x.id}「${PATH_W_CRED_X_NAME}」usedBy = ${x.usedBy.map((use) => use.caseId).join("/")}（usedBy.length ${x.usedBy.length}）、Y ${y.id}「${PATH_W_CRED_Y_NAME}」usedBy 空（usedBy.length ${y.usedBy.length}）、Z ${z.id}「${PATH_W_CRED_Z_NAME}」usedBy 只有路径 D 空间的 ${z.usedBy.map((use) => use.caseId).join("/")}，三条 byteSize ${[x, y, z].map((row) => row.byteSize).join("/")}、encrypted 都为 true，他人的「${PATH_W_CRED_OTHER_NAME}」不在；删 X → { ok: false, caseNames: ${JSON.stringify(blocked.ok ? [] : blocked.caseNames)} }、X 仍在；删 Y → { ok: true }、清单里没有 Y 了`,
  );
}

/** 场景③之后：运行被「清理旧记录」删光的用例在概览里按 neverRun 列出（DR51 ③
 *  的订正——全部清理后三个「最近」字段被 recomputeLastRun 清空，与从未运行不可
 *  区分，文案因此说「没有运行记录」）；只删掉一部分的不算。两个新用例：H 一条
 *  40 天前；I 两条（35 天前、5 天前）——都经 recomputeLastRun 把最近结果钉到各自
 *  的运行上（真跑过的用例就是这副样子），再走通道清理 30 天前的运行 */
async function pathWPrunedToNeverRun(deps: PathWDeps): Promise<void> {
  const { caller, UitestRepo, workspaceId } = deps;
  const { prisma } = caller;
  const LABEL = "路径W 运行被清理光的用例";
  const make = (name: string) =>
    UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name,
      stepsJson: PATH_T_SEED_STEPS,
    });
  const h = (await make(PATH_W_NAME_H)).id;
  const i = (await make(PATH_W_NAME_I)).id;
  const hOld = await insertRun(prisma, h, "replay", "passed", daysAgo(40));
  await insertRun(prisma, i, "replay", "passed", daysAgo(35));
  const iRecent = await insertRun(prisma, i, "replay", "passed", daysAgo(5));
  await UitestRepo.recomputeLastRun([h, i]);
  /** 用例的三个「最近」字段：[lastRunId, lastRunStatus, lastRunAt 是否为 null] */
  const lastRunOf = async (caseId: number) => {
    const row = await prisma.testCase.findUniqueOrThrow({
      where: { id: caseId },
      select: { lastRunId: true, lastRunStatus: true, lastRunAt: true },
    });
    return [row.lastRunId, row.lastRunStatus, row.lastRunAt === null];
  };
  /** 「需要关注」里某个用例的那一行在不在、长什么样（不在为 undefined） */
  const attentionOf = async (caseId: number) => {
    const out = await caller.call<PathWOverview>("uitest:overview", {
      workspaceId,
      days: 30,
    });
    const item = out.health.attention.find((row) => row.caseId === caseId);
    return (
      item && [
        item.reason,
        item.lastRunId,
        item.lastRunAt,
        item.lastStatus,
        item.streak,
        item.failCount,
      ]
    );
  };
  deepStrictEqual(
    [
      await lastRunOf(h),
      await lastRunOf(i),
      [await attentionOf(h), await attentionOf(i)],
    ],
    [
      [hOld, "passed", false],
      [iRecent, "passed", false],
      [undefined, undefined],
    ],
    `${LABEL}：清理前 H、I 的最近结果都指向各自的运行（I 指向 5 天前那条），概览的「需要关注」里没有它们`,
  );
  const pruned = await caller.call<PathUPruneResult>("uitest:runPrune", {
    workspaceId,
    beforeDays: 30,
    dryRun: false,
  });
  const [hAfter, iAfter] = [await attentionOf(h), await attentionOf(i)];
  deepStrictEqual(
    [pruned.count, await lastRunOf(h), await lastRunOf(i), hAfter, iAfter],
    [
      2,
      [null, null, true],
      [iRecent, "passed", false],
      ["neverRun", null, null, null, null, null],
      undefined,
    ],
    `${LABEL}：清理 30 天前应恰删 H、I 各一条旧运行；之后 H 的最近结果三个字段全空、概览里 H 在「需要关注」且 reason neverRun（与从未运行不可区分）；I 的最近结果仍指向 5 天前那条、不在「需要关注」里`,
  );
  pass(
    "路径W 运行被清理光的用例（真库）",
    `两个新用例 H ${h}「${PATH_W_NAME_H}」（一条 40 天前）、I ${i}「${PATH_W_NAME_I}」（35 天前、5 天前各一条），最近结果经 recomputeLastRun 钉到各自的运行上；uitest:overview { days: 30 } 清理前「需要关注」里没有它们；uitest:runPrune { beforeDays: 30, dryRun: false } → count ${pruned.count}；清理后 H 的最近结果三个字段全空（lastRunId null）、概览里 H 在「需要关注」且 reason ${hAfter?.[0]}（没有运行记录——与从未运行的用例长得一样），I 的最近结果仍是 5 天前那条（lastRunId ${iRecent}）、不在「需要关注」里`,
  );
}

/** 批量两个用例的步骤：goto 被测页（1500ms 后才就绪）+ 等文本翻成 m:ready
 *  ——第一例在跑的窗口够宽，停止落在它身上 */
const pathWBatchSteps = (wUrl: string): string =>
  JSON.stringify([
    { kind: "goto", url: `${wUrl}/t1500` },
    {
      kind: "expect",
      matcher: "text",
      locators: [{ by: "css", selector: "#state" }],
      args: { text: "m:ready" },
    },
  ] satisfies UitestStep[]);

/** 只看 uitest:batchProgress 通道的载荷（逐条的键值由 deepStrictEqual 钉；
 *  同一段里还有每个 run 自己的 runStarted / stepFinished / runFinished） */
function batchProgressOf(events: readonly PathWBroadcast[]): PathWBatchEvent[] {
  return events
    .filter((event) => event.channel === "uitest:batchProgress")
    .map((event) => event.payload as PathWBatchEvent);
}

/** 等到第 1 例的 started 进度发出 */
async function waitWBatchStarted(
  events: readonly PathWBroadcast[],
  what: string,
): Promise<void> {
  await waitUntil(
    async () =>
      batchProgressOf(events).some(
        (event) => event?.phase === "started" && event.index === 1,
      ),
    PATH_W_BATCH_WAIT_MS,
    PATH_W_BATCH_LABEL,
    `${what}没等到第 1 例的 started 进度`,
  );
}

/** 段 1：两例、第一例跑着时停止——F 照跑完（passed），G 没开跑记 skipped；
 *  done 带 cancelled: true；库里 F 恰一条 passed、G 不落行 */
async function pathWBatchStopFirst(
  deps: PathWDeps,
  f: number,
  g: number,
): Promise<void> {
  const { call, prisma } = deps.caller;
  await captureUitestBroadcast(async (events) => {
    const running = call<PathWBatchItem[]>("uitest:runMany", {
      caseIds: [f, g],
    });
    void running.catch(() => {}); // 真拒了在下面 await 处报，别成未处理拒绝
    await waitWBatchStarted(events, "第一例跑着时停止：");
    deepStrictEqual(
      await call("uitest:runManyCancel"),
      { cancelled: true },
      `${PATH_W_BATCH_LABEL}：第一例跑着时停止应回 { cancelled: true }`,
    );
    deepStrictEqual(
      await running,
      [
        { caseId: f, status: "passed" },
        { caseId: g, status: "skipped" },
      ],
      `${PATH_W_BATCH_LABEL}：停止后整批的结果应是 F passed、G skipped`,
    );
    const progress = batchProgressOf(events);
    const finished = progress[1];
    deepStrictEqual(
      [
        progress.length,
        progress[0],
        finished && { ...finished, runId: typeof finished.runId },
        progress[2],
      ],
      [
        3,
        { phase: "started", index: 1, total: 2, caseId: f },
        {
          phase: "finished",
          index: 1,
          total: 2,
          caseId: f,
          runId: "number",
          status: "passed",
        },
        { phase: "done", index: 2, total: 2, cancelled: true },
      ],
      `${PATH_W_BATCH_LABEL}：batchProgress 应恰是 started 1 → finished 1（带数字 runId、passed）→ done（index 2、total 2、cancelled: true）——G 没开跑不发事件`,
    );
    const fStatuses = (
      await prisma.testRun.findMany({
        where: { caseId: f },
        select: { status: true },
      })
    ).map((row) => row.status);
    deepStrictEqual(
      [fStatuses, await prisma.testRun.count({ where: { caseId: g } })],
      [["passed"], 0],
      `${PATH_W_BATCH_LABEL}：库里 F 应恰一条 passed，G 没开跑不落行`,
    );
  });
}

/** 段 2：在途再发起被拒——第一例跑着时另起一批报「已有批量运行在进行中」，
 *  停掉在途的那批，余下的记 skipped */
async function pathWBatchRejectInFlight(
  deps: PathWDeps,
  f: number,
  g: number,
): Promise<void> {
  const { call, rejectionOf } = deps.caller;
  await captureUitestBroadcast(async (events) => {
    const running = call<PathWBatchItem[]>("uitest:runMany", {
      caseIds: [f, g],
    });
    void running.catch(() => {});
    await waitWBatchStarted(events, "在途再发起：");
    const error = await rejectionOf("uitest:runMany", { caseIds: [f] });
    deepStrictEqual(
      error?.message,
      "已有批量运行在进行中",
      `${PATH_W_BATCH_LABEL}：批量在途时再发起应被拒「已有批量运行在进行中」`,
    );
    deepStrictEqual(
      await call("uitest:runManyCancel"),
      { cancelled: true },
      `${PATH_W_BATCH_LABEL}：停掉在途的那批应回 { cancelled: true }`,
    );
    const items = await running;
    deepStrictEqual(
      items[1],
      { caseId: g, status: "skipped" },
      `${PATH_W_BATCH_LABEL}：在途的那批停掉后第二项应是 G skipped`,
    );
  });
}

/** 段 3：不停、两例跑完——恰五条进度，done 带 cancelled: false；之后再停
 *  回 { cancelled: false }（没有批量可停） */
async function pathWBatchRunThrough(
  deps: PathWDeps,
  f: number,
  g: number,
): Promise<void> {
  const { call } = deps.caller;
  await captureUitestBroadcast(async (events) => {
    const items = await call<PathWBatchItem[]>("uitest:runMany", {
      caseIds: [f, g],
    });
    deepStrictEqual(
      items,
      [
        { caseId: f, status: "passed" },
        { caseId: g, status: "passed" },
      ],
      `${PATH_W_BATCH_LABEL}：不停时两例应都 passed`,
    );
    const progress = batchProgressOf(events);
    deepStrictEqual(
      progress.map((event) => [
        event.phase,
        event.index,
        event.total,
        event.caseId,
        event.status,
      ]),
      [
        ["started", 1, 2, f, undefined],
        ["finished", 1, 2, f, "passed"],
        ["started", 2, 2, g, undefined],
        ["finished", 2, 2, g, "passed"],
        ["done", 2, 2, undefined, undefined],
      ],
      `${PATH_W_BATCH_LABEL}：batchProgress 应恰五条——started 1 → finished 1 → started 2 → finished 2 → done`,
    );
    deepStrictEqual(
      progress[4],
      { phase: "done", index: 2, total: 2, cancelled: false },
      `${PATH_W_BATCH_LABEL}：done 应带 cancelled: false`,
    );
    deepStrictEqual(
      await call("uitest:runManyCancel"),
      { cancelled: false },
      `${PATH_W_BATCH_LABEL}：没有批量在跑时停止应回 { cancelled: false }`,
    );
  });
}

/** 场景④：手动批量运行（DR23）——两个新用例 F / G，三段各自在假窗口下取
 *  batchProgress 的真序列 */
async function pathWBatchRun(deps: PathWDeps, wUrl: string): Promise<void> {
  const { UitestRepo, workspaceId } = deps;
  const { prisma } = deps.caller;
  const make = (name: string) =>
    UitestRepo.createCase({
      userId: PATH_D_UID,
      workspaceId,
      name,
      stepsJson: pathWBatchSteps(wUrl),
    });
  const f = (await make(PATH_W_BATCH_F_NAME)).id;
  const g = (await make(PATH_W_BATCH_G_NAME)).id;
  await pathWBatchStopFirst(deps, f, g);
  await pathWBatchRejectInFlight(deps, f, g);
  await pathWBatchRunThrough(deps, f, g);
  const tally = async (caseId: number) =>
    (
      await prisma.testRun.findMany({
        where: { caseId },
        select: { status: true },
        orderBy: { id: "asc" },
      })
    )
      .map((row) => row.status)
      .join("/");
  const tallies = [await tally(f), await tally(g)];
  deepStrictEqual(
    tallies,
    ["passed/passed/passed", "passed"],
    `${PATH_W_BATCH_LABEL}：三段下来库里的运行应是 F 三条 passed、G 一条 passed`,
  );
  pass(
    "路径W 手动批量运行与停止（真浏览器真库）",
    `两个新用例 F ${f}「${PATH_W_BATCH_F_NAME}」/ G ${g}「${PATH_W_BATCH_G_NAME}」（goto ${wUrl}/t1500 + expect 文本 m:ready，自起夹具 server）经已注册的 uitest:runMany { caseIds } 在真 Chromium 上顺序重放，假窗口抓 uitest:batchProgress：①两例、第 1 例的 started 发出后停止——{ cancelled: true }，结果 [passed, skipped]，进度恰三条 started 1 → finished 1（runId 是数字）→ done(cancelled: true)，库里 F 恰一条 passed、G 0 条；②再发起、第 1 例跑着时另起一批被拒「已有批量运行在进行中」，停掉在途的那批、第二项 skipped；③不停——结果 [passed, passed]，进度恰五条 started 1 → finished 1 → started 2 → finished 2 → done(cancelled: false)，再停止回 { cancelled: false }；三段下来库里的运行 F ${tallies[0]}、G ${tallies[1]}`,
  );
}

/**
 * 路径 W 入口：真 prisma + 真 SQLite（+ 场景④的真 Chromium）上经已注册的
 * 通道 handler 走概览通道、凭据列表 / 删除与批量运行两通道（与路径 T / U /
 * V 共用一个调用器）。为什么单测不够：单测的 prisma 是桩、浏览器是替身——
 * 概览四条语句（三条原生查询加一次 findMany）在真库上的分桶与归属、usedBy
 * 的引用归并、删除拦截在真库上的不删行、运行被清理光后在概览里的样子、
 * runMany 的在途槽位与 batchProgress 的真序列，这些只有这里有证据。为什么
 * 用自己的工作空间：概览的数字是整个工作空间的合计，落在路径 D 的空间里会被
 * 前面各路径留下的用例与运行搅乱。排在路径 V 之后，留下的数据没有后续路径
 * 可影响。
 */
async function runPathW(pathDWorkspaceId: number): Promise<void> {
  const prisma = (await import("../../../electron/commons/prisma-client.ts"))
    .default;
  const workspace = await prisma.workspace.create({
    data: { name: "uitest-e2e 批4 空间", userId: PATH_D_UID },
  });
  const caller = await makeRegisteredCaller(workspace.id);
  // 「他人」：路径 V 已给 PATH_V_OTHER_UID 建过 user 行，这里只签 token
  const other = await makeRegisteredCaller(workspace.id, {
    id: PATH_V_OTHER_UID,
    username: PATH_V_OTHER_USERNAME,
  });
  const { default: UitestRepo } =
    await import("../../../electron/domains/ai/uitest/uitest.repo.ts");
  const base = { caller, other, UitestRepo, workspaceId: workspace.id };
  const deps: PathWDeps = {
    ...base,
    seeded: await seedPathW(base, pathDWorkspaceId),
  };
  // 被测页 server：/t<delay> 的延迟翻转页（路径 M 的夹具页同形）——主被测页
  // 是静态页，没有能让第一例跑上一阵的路由
  const wServer = await startPageServer((url) => {
    const delay = /^\/t(\d+)$/.exec(url.split("?")[0]);
    return mPageHtml(delay ? Number(delay[1]) : 500);
  });
  const wUrl = `http://127.0.0.1:${wServer.port}`;
  try {
    await pathWOverview(deps);
    await pathWOverviewMonth(deps);
    await pathWCredentials(deps, PATH_W_CRED_Z_USE_NAME);
    await pathWPrunedToNeverRun(deps);
    await pathWBatchRun(deps, wUrl);
  } finally {
    await wServer.close().catch(() => {});
  }
}

// —— 路径 X / Y：AI 判定战线收口门（spec 2026-12-31-uitest-llm-judgment，
// 批 4 Task 4——AJ22-AJ30 aiAssert 全链 X / AJ9-AJ17 复核链 Y）真 DB +
// 真 Chromium + env 注入假模型；为什么需要假模型：E2E 临时数据根没有
// provider/model 行，judge 与复核的模型解析必走 unavailable——注入缝替的
// 只是模型调用，闸判定 / 步骤执行 / 落库 / 广播全真 ——

/** 路径 X 用例名（保存后按名查回用例行） */
const PATH_X_NAME = "e2e AI判定-aiAssert 全链";
/** 路径 X 的 ai 断言步 prompt（runner 透传进 judge 入参——E2E 断言
 *  透传形态；判定真假无语义：judge 是 env 假回包） */
const PATH_X_PROMPT = "页面标题包含 e2e";
/** 路径 X 的假 judge 回包（T2 的 TIANSHU_E2E_AI_JUDGE_RESPONSE 环境注入
 *  缝——uitest-ai-model.ts e2eJudgeResponse：在场合法 JSON 直回假 judge、
 *  优先于总闸不经模型；非法 JSON 当缺席走正常链） */
const PATH_X_JUDGE_RESPONSE = JSON.stringify({
  verdict: "pass",
  reason: "页面符合预期",
});
/** 路径 X 主链 ai 步的 detail 期望（runner 的 [AI 断言] 前缀 + 假 judge
 *  reason——pass/fail 都带前缀，AJ28 计划期裁定） */
const PATH_X_PASS_DETAIL = "[AI 断言] 页面符合预期";
/** 总闸关恒 fail 指引的 detail 期望（makeUitestJudge 固定文案 + [AI 断言]
 *  前缀——AJ27/裁定 15：不装配 undefined、零模型调用） */
const PATH_X_GATE_CLOSED_DETAIL =
  "[AI 断言] AI 断言总闸未开启：设置 → UI 测试 → AI 判定辅助";

/** 路径 Y 用例名 */
const PATH_Y_NAME = "e2e AI判定-复核链";
/** 路径 Y 的假复核回包（本批补的环境注入缝——uitest-review.ts
 *  e2eReviewResponse：TIANSHU_E2E_AI_REVIEW_RESPONSE 在场合 JSON 假
 *  invoke 直回、模型解析之前双闸之后；非法当缺席走正常链） */
const PATH_Y_REVIEW_RESPONSE = JSON.stringify({
  verdict: "agrees",
  reason: "真实回归",
});
/** 等复核完成广播的预算（runCase 收口后复核异步派发——动态 import +
 *  双闸读 + 读图 + 假 invoke + 落列全程后台；真机毫秒级，预算给宽） */
const PATH_Y_REVIEW_WAIT_MS = 8_000;

/** uitest:runCase 的回包摘要（replayCase 返回面 ReplayRunSummary 的裁剪） */
interface PathXYRunSummary {
  id: number;
  status: "passed" | "failed" | "error";
  passedSteps: number;
  failedSteps: number;
  totalSteps: number;
  error: string | null;
}
/** uitest:runGet 回包的步骤行（testStepResult 库行面——AI 断言 detail 与
 * 复核结论条两路径共用的数据源） */
interface PathXYStepRow {
  stepIndex: number;
  status: string;
  detail: string | null;
  diffImageRelPath: string | null;
  reviewStatus: string | null;
  reviewText: string | null;
}
/** uitest:runGet 回包（getRunWithSteps 的形状裁剪） */
interface PathXYRunDetail {
  run: {
    id: number;
    caseId: number;
    status: string;
    stepsSnapshotJson: string | null;
  };
  steps: PathXYStepRow[];
}

/**
 * 路径 X 主体：真 DB + 真 Chromium 上钉 AI 断言全链——env 假 judge 下三腿：
 * ①save_case 显式 steps 建用例 + 同步验证重放（真 UitestHost + 真 repo +
 * deps.makeJudge 注入——T2 的接线在 installUitestTools 同款闭包）假
 * judge pass 全过；②uitest:runCase 通道重放全链 passed——ai 步行
 * detail [AI 断言] 前缀 + reason（runGet 的 steps 与库行同面）+ 快照里
 * 的 ai 步带 prompt（步骤清单徽标的数据源）；③总闸关（缺席=关）+
 * 无 env → 恒 fail 指引 judge：ai 步 failed 固定文案、run failed（AJ27
 * advisory——不拦截整次重放）。次数闸支线（AJ26：31 步 ai 用例第
 * 31 步 fail 指明上限）按 brief 计划授权取舍：core 单测已钉
 * （runner.test.ts「次数闸：AI_ASSERT_MAX_PER_RUN=30」），E2E 只钉主链
 * ——31 步用例的构建与真浏览器执行时长与主链不成比例。
 */
async function runPathX(
  workspaceId: number,
  host: UitestHost,
  pageUrl: string,
  workDir: string,
): Promise<void> {
  const { prisma, call } = await makeRegisteredCaller(workspaceId);
  const { makeUitestTools } =
    await import("../../../electron/domains/ai/uitest/uitest-tools.ts");
  const { makeUitestJudge } =
    await import("../../../electron/domains/ai/uitest/uitest-ai-model.ts");
  const { default: UitestRepo } =
    await import("../../../electron/domains/ai/uitest/uitest.repo.ts");
  const {
    appDataHome,
    uitestBaselinesDir,
    uitestHarDir,
    uitestStorageStatesDir,
  } = await import("../../../electron/commons/paths.ts");
  // env 注入缝先开——save_case 验证重放与 uitest:runCase 两腿都吃它
  process.env.TIANSHU_E2E_AI_JUDGE_RESPONSE = PATH_X_JUDGE_RESPONSE;
  // 生产装配同款接线（installUitestTools）：真 repo + 真目录 + 真宿主；
  // 本路径步骤无视觉步，baselines/har/shots 不触写盘——传真目录保接线
  // 形态。makeJudge 同款闭包注入真 prisma（env 缝在 makeUitestJudge 内
  // 部第 0 步短路——读不到总闸读不到模型）
  const tools = makeUitestTools({
    host,
    repo: UitestRepo,
    shotsRootDir: appDataHome,
    storageStatesDir: uitestStorageStatesDir,
    baselinesDir: uitestBaselinesDir,
    harDir: uitestHarDir,
    makeJudge: (uid, caseId, caseRow) =>
      makeUitestJudge(uid, caseId, caseRow, { db: prisma }),
  });
  // 工具直调上下文（路径 C 同形：显式 steps 的会话语境；workspacePath
  // 给审计/备份面——save_case 只读 workspaceId/userId）
  const ctx: ToolContext = {
    workspacePath: workDir,
    sessionId: 31,
    userId: PATH_D_UID,
    workspaceId,
  };
  const runTool = makeToolRunner(tools as ToolDefinition<never>[], ctx);
  try {
    await runTool("uitest_open", { url: pageUrl });
    // ① save_case 显式 steps：建用例 + 同步验证重放（env 假 judge pass）
    const saveMsg = await runTool("uitest_save_case", {
      name: PATH_X_NAME,
      steps: [
        { kind: "goto", url: pageUrl },
        { kind: "expect", matcher: "ai", args: { prompt: PATH_X_PROMPT } },
      ],
    });
    if (!saveMsg.includes("2/2 步通过") || !saveMsg.includes("状态 passed")) {
      fail(
        "路径X save_case 验证重放",
        `回喂缺 2/2 通过/passed 文案：${saveMsg.slice(0, 300)}`,
      );
    }
    const caseRow = await prisma.testCase.findFirst({
      where: { name: PATH_X_NAME },
      orderBy: { id: "desc" },
      select: { id: true },
    });
    if (!caseRow) {
      fail("路径X save_case 落库", `真库里无「${PATH_X_NAME}」保存行`);
    }
    // ② uitest:runCase 通道重放全链——假 judge pass、ai 步 detail 前缀
    const run = await call<PathXYRunSummary>(
      "uitest:runCase",
      caseRow.id,
      false,
    );
    if (
      run.status !== "passed" ||
      run.passedSteps !== 2 ||
      run.totalSteps !== 2
    ) {
      fail(
        "路径X runCase 全链",
        `期望 passed 2/2 实为 ${run.status} ${run.passedSteps}/${run.totalSteps}（error=${run.error ?? "-"}）`,
      );
    }
    const detail = await call<PathXYRunDetail | null>("uitest:runGet", run.id);
    const aiStep = detail?.steps.find((s) => s.stepIndex === 1);
    if (
      !detail ||
      detail.run.stepsSnapshotJson === null ||
      aiStep === undefined ||
      aiStep.status !== "passed" ||
      aiStep.detail !== PATH_X_PASS_DETAIL
    ) {
      fail(
        "路径X runCase 步行 detail",
        `runGet 步行 status=${aiStep?.status} detail=「${aiStep?.detail ?? "-"}」（期望 passed「${PATH_X_PASS_DETAIL}」）`,
      );
    }
    // 快照里的 ai 步（kind/matcher/prompt 原样）——步骤清单「AI 断言」
    // 徽标的数据源（stepsSnapshotJson 喂步骤清单）
    const snapshot = JSON.parse(detail.run.stepsSnapshotJson) as Array<{
      kind?: string;
      matcher?: string;
      args?: { prompt?: unknown };
    }>;
    if (
      snapshot[1]?.kind !== "expect" ||
      snapshot[1]?.matcher !== "ai" ||
      snapshot[1]?.args?.prompt !== PATH_X_PROMPT
    ) {
      fail(
        "路径X 步骤快照",
        `快照缺 ai 步（kind/matcher/prompt）：${detail.run.stepsSnapshotJson}`,
      );
    }
    // 库行同面（真库上的 recordStepResult 落列）
    const row = await prisma.testStepResult.findFirst({
      where: { runId: run.id, stepIndex: 1 },
    });
    if (row?.status !== "passed" || row?.detail !== PATH_X_PASS_DETAIL) {
      fail(
        "路径X 落库行",
        `testStepResult status=${row?.status} detail=「${row?.detail ?? "-"}」（期望 passed「${PATH_X_PASS_DETAIL}」）`,
      );
    }
    // ③ 总闸关支线：无 env + option 缺席（=关）→ 恒 fail 指引 judge
    //（advisory：ai 步 fail 固定文案、run failed——不拦截整次重放）
    delete process.env.TIANSHU_E2E_AI_JUDGE_RESPONSE;
    const gateRun = await call<PathXYRunSummary>(
      "uitest:runCase",
      caseRow.id,
      false,
    );
    if (gateRun.status !== "failed" || gateRun.failedSteps !== 1) {
      fail(
        "路径X 总闸关重放",
        `期望 failed 1 步实为 ${gateRun.status} ${gateRun.passedSteps}/${gateRun.totalSteps}（error=${gateRun.error ?? "-"}）`,
      );
    }
    if (!gateRun.error?.includes("AI 断言总闸未开启")) {
      fail(
        "路径X 总闸关 run error",
        `run.error 应含指引文案：${gateRun.error ?? "-"}`,
      );
    }
    const gateRow = await prisma.testStepResult.findFirst({
      where: { runId: gateRun.id, stepIndex: 1 },
    });
    if (
      gateRow?.status !== "failed" ||
      gateRow?.detail !== PATH_X_GATE_CLOSED_DETAIL
    ) {
      fail(
        "路径X 总闸关指引",
        `testStepResult status=${gateRow?.status} detail=「${gateRow?.detail ?? "-"}」（期望「${PATH_X_GATE_CLOSED_DETAIL}」）`,
      );
    }
    pass(
      "路径X AI 断言全链（env 假 judge）",
      `TIANSHU_E2E_AI_JUDGE_RESPONSE 下三腿：save_case 验证重放 2/2 passed（真 UitestHost + 真 repo + deps.makeJudge 闭包注入）→ uitest:runCase 全链 passed、ai 步 detail「${PATH_X_PASS_DETAIL}」（runGet 步行与库行同面）+ 快照 ai 步带 prompt「${PATH_X_PROMPT}」（徽标数据源）→ 无 env + 总闸关（缺席=关）→ 恒 fail 指引：ai 步 failed「${PATH_X_GATE_CLOSED_DETAIL}」、run failed（次数闸 31 步支线按计划授权由 core 单测钉——runner.test.ts）`,
    );
  } finally {
    delete process.env.TIANSHU_E2E_AI_JUDGE_RESPONSE;
  }
}

/**
 * 路径 Y 主体：真 DB + 真 Chromium 上钉视觉复核全链——用例开
 * ai.review.enabled（caseUpdate 写 configJson——caseCreate 不收
 * configJson，路径 V 同款两步）+ 总闸开（option 行真写）+ 视觉步首跑
 * 捕获基线（路径 E 同款链）→ 换页面版本二跑制造 diff（failed +
 * diffImageRelPath 入库）→ env 假复核（TIANSHU_E2E_AI_REVIEW_RESPONSE）
 * → runGet 断言 diff 步 reviewStatus=agrees + reviewText 落库 + 假窗口
 * 捕获 uitest:reviewUpdated 广播 {runId, caseId}（runCase 收口后复核
 * 异步派发——fire-and-forget，waitUntil 等到）。advisory 不翻
 * pass/fail：复核后 run 行仍 failed、步仍 failed（A1）。复核落列前
 * 先等广播：广播在编排 resolve 之后发，等到了即落列已写（DB 断言在
 * 广播之后零竞态）。
 */
async function runPathY(workspaceId: number): Promise<void> {
  const { prisma, call } = await makeRegisteredCaller(workspaceId);
  // 总闸开：option 行真写（路径 M 直插同款；缺席=关，行在场 enabled=true
  //——闸判定读的是真 option 表，不 mock）
  await prisma.option.create({
    data: {
      type: "app",
      name: "uitestAiJudgment",
      value: JSON.stringify({ enabled: true }),
      userId: null,
    },
  });
  // 可变被测页（路径 E 同款两版——闭包换值即「被测页变更」制造 diff）
  let currentHtml = visualPageHtml(1);
  const yServer = await startPageServer(() => currentHtml);
  const yUrl = `http://127.0.0.1:${yServer.port}/`;
  try {
    // 用例：goto + expect screenshot（视觉步——首跑捕获基线、换版二跑
    // 出 diff）；用例闸开（ai.review.enabled 经 caseUpdate 落 configJson）
    const created = await call<{ id: number }>("uitest:caseCreate", {
      workspaceId,
      name: PATH_Y_NAME,
      stepsJson: JSON.stringify([
        { kind: "goto", url: yUrl },
        { kind: "expect", matcher: "screenshot", args: {} },
      ]),
    });
    await call("uitest:caseUpdate", created.id, {
      configJson: JSON.stringify({ ai: { review: { enabled: true } } }),
    });
    // 一跑：无基线走捕获语义——passed、基线落盘（路径 E 同款链；本跑
    // 无 diff 步 → 复核空候选跳过，但闸开时照样广播——按 runId 过滤）
    const run1 = await call<PathXYRunSummary>(
      "uitest:runCase",
      created.id,
      false,
    );
    if (run1.status !== "passed" || run1.passedSteps !== 2) {
      fail(
        "路径Y 首跑捕获",
        `期望 passed 2/2 实为 ${run1.status} ${run1.passedSteps}/${run1.totalSteps}（error=${run1.error ?? "-"}）`,
      );
    }
    // 二跑：换版 → 视觉步 failed + diff 步 → 复核派发（总闸开 + 用例闸
    // 开 + env 假复核）——复核结论落列与广播都在假窗口里等得到
    currentHtml = visualPageHtml(2);
    process.env.TIANSHU_E2E_AI_REVIEW_RESPONSE = PATH_Y_REVIEW_RESPONSE;
    const run2 = await captureUitestBroadcast(async (events) => {
      const summary = await call<PathXYRunSummary>(
        "uitest:runCase",
        created.id,
        false,
      );
      if (summary.status !== "failed" || summary.failedSteps !== 1) {
        fail(
          "路径Y 换版重放",
          `期望 failed 1/2 实为 ${summary.status} ${summary.passedSteps}/${summary.totalSteps}（error=${summary.error ?? "-"}）`,
        );
      }
      // 等 run2 的复核完成广播（一跑的空候选复核也广播——按 runId 过滤）
      await waitUntil(
        async () =>
          events.some(
            (event) =>
              event.channel === "uitest:reviewUpdated" &&
              (event.payload as { runId?: unknown }).runId === summary.id,
          ),
        PATH_Y_REVIEW_WAIT_MS,
        "路径Y 复核链",
        "没等到 uitest:reviewUpdated 复核完成广播",
      );
      // 广播载荷逐字（AJ15/AJ16：{runId, caseId}）
      const broadcast = events.find(
        (event) =>
          event.channel === "uitest:reviewUpdated" &&
          (event.payload as { runId?: unknown }).runId === summary.id,
      );
      deepStrictEqual(
        broadcast?.payload,
        { runId: summary.id, caseId: created.id },
        "路径Y 复核链：reviewUpdated 广播载荷应恰是 {runId, caseId}（AJ15/AJ16）",
      );
      return summary;
    });
    // runGet：diff 步复核结论落列（advisory 不翻 pass/fail——步仍 failed）
    const detail = await call<PathXYRunDetail | null>("uitest:runGet", run2.id);
    const diffStep = detail?.steps.find((s) => s.stepIndex === 1);
    if (
      !diffStep ||
      diffStep.status !== "failed" ||
      diffStep.diffImageRelPath === null
    ) {
      fail(
        "路径Y diff 步",
        `runGet 步行 status=${diffStep?.status} diff=${diffStep?.diffImageRelPath ?? "-"}（期望 failed + diff 在场——它是复核的候选源）`,
      );
    }
    if (
      diffStep.reviewStatus !== "agrees" ||
      diffStep.reviewText !== "真实回归"
    ) {
      fail(
        "路径Y 复核结论落列",
        `runGet 步行 reviewStatus=${diffStep.reviewStatus} reviewText=「${diffStep.reviewText ?? "-"}」（期望 agrees/真实回归——env 假复核经 parseVisionVerdict 真解析链落列）`,
      );
    }
    // 库行同面（真库上的 updateStepReview——updateMany 按 (runId, stepIndex)）
    const row = await prisma.testStepResult.findFirst({
      where: { runId: run2.id, stepIndex: 1 },
    });
    if (
      row?.status !== "failed" ||
      row?.reviewStatus !== "agrees" ||
      row?.reviewText !== "真实回归"
    ) {
      fail(
        "路径Y 复核落库",
        `testStepResult status=${row?.status} reviewStatus=${row?.reviewStatus} reviewText=「${row?.reviewText ?? "-"}」`,
      );
    }
    // A1 面：advisory 不翻 pass/fail——复核后 run 行终态仍 failed（编排只写
    // reviewStatus/reviewText 两列，不碰 run/outcome/failureCategory 写路径）
    const runRow = await prisma.testRun.findUnique({
      where: { id: run2.id },
    });
    if (runRow?.status !== "failed") {
      fail(
        "路径Y advisory 不翻案",
        `复核后 run 行应仍 failed，实为 ${runRow?.status}（A1：复核只落两列）`,
      );
    }
    pass(
      "路径Y 视觉复核链（env 假复核）",
      `用例「${PATH_Y_NAME}」开 ai.review.enabled + 总闸开：首跑捕获基线 passed → 换版二跑 failed（diff 步 diffImageRelPath 入库）→ TIANSHU_E2E_AI_REVIEW_RESPONSE 假复核 agrees「真实回归」→ runGet 步行与库行同面（reviewStatus=agrees、reviewText=真实回归）+ 假窗口捕获 uitest:reviewUpdated {runId:${run2.id}, caseId:${created.id}}；advisory 不翻案——run 行仍 failed（A1）`,
    );
  } finally {
    delete process.env.TIANSHU_E2E_AI_REVIEW_RESPONSE;
    // 总闸复位（删行回缺席=关）——不留闸残留给后续（路径 X 的闸关支线
    // 依赖缺席语义，先跑的它已断言完；复位保证本批结束后环境干净）
    await prisma.option
      .deleteMany({ where: { type: "app", name: "uitestAiJudgment" } })
      .catch(() => {});
    await yServer.close().catch(() => {});
  }
}

// —— chromium 二进制解析（真接线；source 三态皆可接受） ——

async function resolveChromium(): Promise<BinaryResolution> {
  const require = createRequire(import.meta.url);
  const pkgPath = require.resolve("playwright-core/package.json");
  const browsersJson = JSON.parse(
    readFileSync(path.join(path.dirname(pkgPath), "browsers.json"), "utf8"),
  ) as {
    browsers: Array<{
      name: string;
      revision: string;
      browserVersion: string;
    }>;
  };
  const entry = browsersJson.browsers.find((b) => b.name === "chromium");
  if (!entry) fail("browsers.json", "缺 chromium 条目");
  const { resolveChromiumBinary } =
    await import("../../../electron/domains/ai/uitest/binary-resolver.ts");
  const startedAt = Date.now();
  const resolution = await resolveChromiumBinary({
    browsersJson: {
      revision: entry.revision,
      browserVersion: entry.browserVersion,
    },
    platform: process.platform,
    installDir: CHROMIUM_CACHE_DIR,
    fetchImpl: async (url) => {
      // 下载给足时间（30min——慢网直连实测 ~31KB/s 时 600s 只够半截包；
      // 200MB 按 ≥110KB/s 预算；无网时较快失败 → channel 降级）
      const resp = await fetch(url, { signal: AbortSignal.timeout(1_800_000) });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.arrayBuffer();
    },
    existsImpl: async (p) =>
      fs.promises.stat(p).then(
        (s) => s.isFile(),
        () => false,
      ),
  });
  log(
    `chromium 解析 source=${resolution.source} 耗时 ${Date.now() - startedAt}ms（executablePath=${resolution.executablePath ?? "无"} channel=${resolution.channel ?? "无"}）`,
  );
  if (!resolution.executablePath && !resolution.channel) {
    fail("chromium 解析", "executablePath 与 channel 皆空");
  }
  // 证据钉（浏览器下载档批 Task 2）：downloaded/cached 档产物+标记真盘
  // 断言（fail 即红非跳过）——downloaded 档 happy path 首跑实证 + 重跑
  // cached 命中同守；channel 档（无网/下载失败降级 Edge）不适用，跳过
  if (resolution.source !== "channel") {
    const markerPath = path.join(
      CHROMIUM_CACHE_DIR,
      `chromium-${entry.revision}`,
      "INSTALLATION_COMPLETE",
    );
    if (!resolution.executablePath) {
      fail(
        "chromium 产物证据",
        `source=${resolution.source} 但 executablePath 为空`,
      );
    }
    if (!existsSync(resolution.executablePath)) {
      fail("chromium 产物证据", `可执行不存在：${resolution.executablePath}`);
    }
    if (!existsSync(markerPath)) {
      fail(
        "chromium 产物证据",
        `INSTALLATION_COMPLETE 标记缺失：${markerPath}`,
      );
    }
    log(
      `chromium 产物实证（${resolution.source} 档）：exe=${resolution.executablePath} 标记=${markerPath}`,
    );
  }
  return resolution;
}

// —— 入口 ——

async function main(): Promise<number> {
  log("uitest 域 E2E 冒烟启动（真浏览器二十五条路径）");
  const hooksDir = mkdtempSync(path.join(os.tmpdir(), "uitest-e2e-hooks-"));
  const workDir = mkdtempSync(path.join(os.tmpdir(), "tianshu-uitest-e2e-"));
  // 路径 D 前置：数据根与 userData 隔离到临时目录（真 prisma SQLite 落
  // workDir；Log 开发日志落 cwd=desktop 根 logs/（开发态常规去向，
  // gitignored）——chdir 须先于主进程域源码 import）
  process.chdir(DESKTOP_ROOT);
  process.env.TIANSHU_DATA_ROOT = path.join(workDir, "data-root");
  process.env.TIANSHU_E2E_USER_DATA = path.join(workDir, "user-data");
  redirectNativeSqliteResolution();
  await ensureHooksInstalled(hooksDir);

  // 浏览器直连、不随系统代理解析（见文件头「浏览器直连」）——须先于任何
  // chromium.launch；补丁打在 chromium.launch 实例属性上，之后 import 到的
  // chromium（含产品闭包里的）是同一实例
  await import(
    pathToFileURL(
      path.join(DESKTOP_ROOT, "tests", "lib", "browser-direct-proxy.mjs"),
    ).href
  );
  const { chromium } = await import("playwright-core");
  const { UitestHost } =
    await import("../../../electron/domains/ai/uitest/uitest-browser.ts");
  const { makeUitestTools } =
    await import("../../../electron/domains/ai/uitest/uitest-tools.ts");
  const { assertUrl } =
    await import("../../../electron/domains/security/assert-url.ts");
  const core = await import("@tianshu/core");

  const pageServer = await startPageServer(() => TEST_PAGE_HTML);
  const pageUrl = `http://127.0.0.1:${pageServer.port}/`;
  log(`测试页 server：${pageUrl}`);

  let browser: Browser | null = null;
  let host: InstanceType<typeof UitestHost> | null = null;
  try {
    assertBrowserDirectProxy(chromium);
    // ② chromium 真解析 + launch（降级链：downloaded/cached → channel msedge）
    const resolution = await resolveChromium();
    const launchOpts = resolution.executablePath
      ? { executablePath: resolution.executablePath, headless: true as const }
      : {
          channel: (resolution.channel ?? "msedge") as "msedge",
          headless: true as const,
        };
    try {
      browser = await chromium.launch(launchOpts);
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      if (resolution.source === "channel") {
        console.log(
          "[uitest-e2e] SKIP：chromium 下载不可用且系统 Edge 启动失败——" +
            `无浏览器环境（CI 无网不阻塞）。launch 失败原因：${reason}`,
        );
        return 0;
      }
      fail(
        "浏览器 launch",
        `source=${resolution.source} 仍启动失败：${reason}`,
      );
    }
    if (!browser) fail("浏览器 launch", "未取得 browser 实例");
    pass(
      "浏览器 launch",
      `headless chromium（source=${resolution.source}，${resolution.executablePath ?? `channel ${resolution.channel}`}）`,
    );

    // ③ 路径 A：全绿重放
    await runPathA(browser, pageUrl, core, assertUrl);

    // ④ 路径 B：失败取证
    await runPathB(browser, pageUrl, core, assertUrl, workDir);

    // ⑤ 路径 C：工具直调（真 UitestHost + stub repo）
    host = new UitestHost({
      launch: async (opts) => chromium.launch({ ...opts, headless: true }),
      resolveBinary: async () => resolution,
    });
    const calls: RepoStubCalls = {
      createCase: [],
      createRun: [],
      recordStepResult: [],
      finishRun: [],
      saveStepScreenshot: [],
      saveSessionScreenshot: [],
    };
    const tools = makeUitestTools({
      host,
      repo: makeRepoStub(calls),
      shotsRootDir: () => workDir,
      storageStatesDir: () => workDir,
      // 三期 T4 起 save_case 依赖必填（捕获模式视觉 ctx 落基线图的根）；
      // 本路径步骤无 screenshot 步不触写盘，传 workDir 占位同真实接线
      baselinesDir: () => workDir,
      // 批 3 传导收口 P2-2：uitest_har 依赖必填 harDir——路径 C 不触 har
      // 面，传 workDir 占位同上（deps 契约对齐）
      harDir: () => workDir,
    });
    const ctx: ToolContext = {
      workspacePath: workDir,
      sessionId: 9,
      userId: 1,
      workspaceId: 1,
    };
    const runTool = makeToolRunner(tools as ToolDefinition<never>[], ctx);

    await runTool("uitest_open", { url: pageUrl });
    const snapshot = await runTool("uitest_snapshot", {});
    if (!snapshot.includes("点我加一")) {
      fail(
        "路径C snapshot",
        `快照缺按钮 aria 文本「点我加一」：${snapshot.slice(0, 200)}`,
      );
    }
    // PA 批 1（感知与动作）：ref 回归守护——ai 模式快照带 ref，按 ref 操作
    // 真点击生效
    if (!snapshot.includes("[ref=")) {
      fail(
        "路径C snapshot ref",
        `快照不含 [ref=（D1 回归：ai 模式未生效）：${snapshot.slice(0, 200)}`,
      );
    }
    const incRef = /- button "点我加一"[^\n]*\[ref=([^\]]+)\]/.exec(
      snapshot,
    )?.[1];
    if (!incRef) {
      fail(
        "路径C snapshot ref",
        `未从快照解析出「点我加一」的 ref：${snapshot.slice(0, 300)}`,
      );
    }
    await runTool("uitest_act", { action: "click", ref: incRef });
    const countText = await runTool("uitest_extract", {
      description: "计数",
      locators: [{ by: "css", selector: "#count" }],
    });
    if (!countText.includes("计数：1")) {
      fail("路径C 按 ref 点击", `期望「计数：1」实为「${countText}」`);
    }
    // 无名容器（main）的 ref 不可折算 → 明确拒绝并引导直供，不进重拍循环
    const actTool = tools.find(
      (t) => t.name === "uitest_act",
    ) as unknown as ToolDefinition<Record<string, unknown>>;
    const mainRef = /- main[^\n]*\[ref=([^\]]+)\]/.exec(snapshot)?.[1];
    if (!mainRef) {
      fail(
        "路径C snapshot ref",
        `未从快照解析出 main 的 ref：${snapshot.slice(0, 300)}`,
      );
    }
    const rejected = await actTool.execute(ctx, {
      action: "click",
      ref: mainRef,
    });
    if (
      typeof rejected === "string" ||
      !rejected.message.includes("无法折算定位链")
    ) {
      fail(
        "路径C 无名容器 ref",
        `期望按 ref 操作被拒并引导直供，实为：${JSON.stringify(rejected)}`,
      );
    }
    // 定向快照：depth 调浅仍见按钮；locators 下钻带 ref；多命中直接失败
    const shallow = await runTool("uitest_snapshot", { depth: 3 });
    if (!shallow.includes("点我加一")) {
      fail(
        "路径C 定向快照",
        `浅深度快照缺「点我加一」：${shallow.slice(0, 200)}`,
      );
    }
    const scoped = await runTool("uitest_snapshot", {
      locators: [{ by: "css", selector: "#inc" }],
    });
    if (!scoped.includes("点我加一") || !scoped.includes("[ref=")) {
      fail("路径C 定向快照", `定向子树快照异常：${scoped.slice(0, 200)}`);
    }
    // 定向快照只增补：整页里拿到的其它 ref 在下钻后仍可用（替换语义下此处
    // 「ref 未命中」）
    const nameRef = /- textbox "姓名"[^\n]*\[ref=([^\]]+)\]/.exec(
      snapshot,
    )?.[1];
    if (!nameRef) {
      fail(
        "路径C aria 表增补",
        `未从快照解析出「姓名」输入框的 ref：${snapshot.slice(0, 300)}`,
      );
    }
    await runTool("uitest_act", { action: "fill", ref: nameRef, value: "pa1" });
    const nameCheck = await runTool("uitest_expect", {
      matcher: "value",
      args: { value: "pa1" },
      locators: [{ by: "css", selector: "#name" }],
    });
    if (nameCheck !== "断言通过") {
      fail("路径C aria 表增补", `期望「断言通过」实为「${nameCheck}」`);
    }
    // depth 真生效：depth 1 截掉更深层，不应再看到下拉选项（depth 被忽略时
    // 此处会红）
    const topOnly = await runTool("uitest_snapshot", { depth: 1 });
    if (!topOnly.includes("点我加一")) {
      fail(
        "路径C 定向快照",
        `depth:1 的快照缺「点我加一」（截得过深）：${topOnly.slice(0, 200)}`,
      );
    }
    if (topOnly.includes("- option")) {
      fail(
        "路径C 定向快照",
        `depth:1 的快照仍含下拉选项行：${topOnly.slice(0, 200)}`,
      );
    }
    const snapshotTool = tools.find(
      (t) => t.name === "uitest_snapshot",
    ) as unknown as ToolDefinition<Record<string, unknown>>;
    const multi = await snapshotTool.execute(ctx, {
      locators: [{ by: "css", selector: "main" }],
    });
    if (typeof multi === "string" || !multi.message.includes("命中 2 个元素")) {
      fail("路径C 定向快照", `期望多命中被拒，实为：${JSON.stringify(multi)}`);
    }
    // PA 批 1：整页导航后主页面的 ref 带 f 前缀（如 f3e4）——按 ref 操作仍须
    // 成功（批 1：过渡守卫按快照结构判定、不按前缀；PA 批 3 Task 4 撤守卫后
    // 同样靠结构——标注给这些元素写 frames: []，动作进主 frame）；PA 批 3：
    // 导航后的主 frame 是带前缀的锚点，图例以「fN=主页面」给出（直接经会话
    // 页导航，不动共享测试页夹具）
    // sessionId 声明类型 number | null（ToolContext）——null 即无会话页，
    // 与 forSession 返回 null 同落下一行失败
    const live = ctx.sessionId === null ? null : host.forSession(ctx.sessionId);
    if (!live) fail("路径C 导航后按 ref", "会话页不存在");
    await live.page.goto(pageUrl);
    const afterNav = await runTool("uitest_snapshot", {});
    // 页面没有 iframe：图例仅锚点一条
    if (!/^\[frame 图例\] f\d+=主页面$/.test(lastLine(afterNav))) {
      fail(
        "路径C 导航后按 ref",
        `导航后的整页快照末行不是单条「主页面」图例：「${lastLine(afterNav)}」`,
      );
    }
    const navRef = /- button "点我加一"[^\n]*\[ref=(f\d+e\d+)\]/.exec(
      afterNav,
    )?.[1];
    if (!navRef) {
      fail(
        "路径C 导航后按 ref",
        `整页导航后的快照里「点我加一」的 ref 不是 f 前缀形态：${afterNav.slice(0, 300)}`,
      );
    }
    // 整页快照整体替换：导航前的旧 ref 不再命中（不会指向新页面的别的元素）
    const stale = await actTool.execute(ctx, { action: "click", ref: incRef });
    if (
      typeof stale === "string" ||
      !stale.message.includes(`ref「${incRef}」未命中`)
    ) {
      fail(
        "路径C aria 表替换",
        `期望旧 ref「${incRef}」未命中，实为：${JSON.stringify(stale)}`,
      );
    }
    await runTool("uitest_act", { action: "click", ref: navRef });
    const navCount = await runTool("uitest_extract", {
      description: "计数",
      locators: [{ by: "css", selector: "#count" }],
    });
    if (!navCount.includes("计数：1")) {
      fail("路径C 导航后按 ref", `期望「计数：1」实为「${navCount}」`);
    }
    await runTool("uitest_act", {
      action: "click",
      locators: [{ by: "css", selector: "#inc" }],
    });
    const expectMsg = await runTool("uitest_expect", {
      matcher: "visible",
      locators: [{ by: "css", selector: "#later" }],
    });
    if (expectMsg !== "断言通过") {
      fail("路径C expect", `期望「断言通过」实为「${expectMsg}」`);
    }
    const shotMsg = await runTool("uitest_screenshot", {
      note: "路径C 会话截图",
    });
    if (calls.saveSessionScreenshot.length !== 1) {
      fail(
        "路径C screenshot 落盘",
        `stub repo 收到 saveSessionScreenshot ${calls.saveSessionScreenshot.length} 次（期望 1）`,
      );
    }
    await runTool("uitest_close", {});
    pass(
      "路径C 工具直调",
      `open→snapshot(含「点我加一」与 ref)→按 ref 点击(计数：1)→无名容器 ref 被拒→定向快照(depth/locators/多命中被拒)→下钻后旧 ref 可用→depth:1 截断(不含下拉选项行)→导航后旧 ref 失效→导航后按 ref 点击(计数：1)→act→expect visible→screenshot（repo 收到 ${calls.saveSessionScreenshot[0].bytes}B）→close 全通；「${shotMsg.slice(0, 60)}」`,
    );

    // PA 批 3：iframe 按 ref（Task 9 翻转 PA 批 1 的 iframe 守护）——同源
    // 子页 iframe 页：框内元素挂在 iframe 行之下、快照末尾带 frame 图例
    // （真浏览器证据），按 ref 点击落在框内生效；同一份快照里主页面元素
    // 的 ref 照常可用
    const frameServer = await startPageServer((url) =>
      url.split("?")[0] === "/frame-child"
        ? FRAME_CHILD_HTML
        : IFRAME_PAGE_HTML,
    );
    try {
      await runTool("uitest_open", {
        url: `http://127.0.0.1:${frameServer.port}/`,
      });
      const frameSnap = await runTool("uitest_snapshot", {});
      const inFrameRef =
        /- iframe[^\n]*:\n\s+- button "框内按钮" \[ref=([^\]]+)\]/.exec(
          frameSnap,
        )?.[1];
      if (!inFrameRef) {
        fail(
          "路径C iframe 按 ref",
          `快照里未找到挂在 iframe 行之下的「框内按钮」：${frameSnap.slice(0, 300)}`,
        );
      }
      // frame 图例：首个文档的主页面元素无前缀、不进图例，无属性 iframe 按兄弟
      // 序折路径（同标签兄弟唯一时只写标签）——末行恰为单条
      const frameLegendLine = lastLine(frameSnap);
      if (!/^\[frame 图例\] f\d+=body > main > iframe$/.test(frameLegendLine)) {
        fail(
          "路径C iframe 按 ref",
          `期望快照末行是单条「body > main > iframe」图例，实为：「${frameLegendLine}」`,
        );
      }
      // 按 ref 进框：aria 表条目带探测出的 frame 路径，动作落在框内按钮上
      // （frames 被丢则主页面找不到「框内按钮」、动作轮询窗尽即红）
      await runTool("uitest_act", { action: "click", ref: inFrameRef });
      const frameCount = await runTool("uitest_extract", {
        description: "计数",
        locators: [{ by: "css", selector: "#count" }],
      });
      if (!frameCount.includes("计数：框内已点")) {
        fail(
          "路径C iframe 按 ref",
          `期望「计数：框内已点」实为「${frameCount}」`,
        );
      }
      // 直供 frames：按图例给出的路径进框取值
      const inFrameText = await runTool("uitest_extract", {
        description: "框内按钮",
        frames: [[{ by: "css", selector: "body > main > iframe" }]],
        locators: [{ by: "css", selector: "#fin" }],
      });
      if (!inFrameText.includes("框内按钮")) {
        fail(
          "路径C iframe 按 ref",
          `期望带 frames 取到「框内按钮」实为「${inFrameText}」`,
        );
      }
      const mainBtnRef = /- button "主页面按钮" \[ref=([^\]]+)\]/.exec(
        frameSnap,
      )?.[1];
      if (!mainBtnRef) {
        fail(
          "路径C iframe 按 ref",
          `未从快照解析出「主页面按钮」的 ref：${frameSnap.slice(0, 300)}`,
        );
      }
      await runTool("uitest_act", { action: "click", ref: mainBtnRef });
      const mainCount = await runTool("uitest_extract", {
        description: "计数",
        locators: [{ by: "css", selector: "#count" }],
      });
      if (!mainCount.includes("计数：1")) {
        fail("路径C iframe 按 ref", `期望「计数：1」实为「${mainCount}」`);
      }
      pass(
        "路径C iframe 按 ref",
        `同源 iframe 页：框内 ref「${inFrameRef}」按 ref 点击生效（计数：框内已点）、带 frames 的取值读到「框内按钮」、图例「${frameLegendLine}」；主页面 ref「${mainBtnRef}」按 ref 点击生效（计数：1）`,
      );
    } finally {
      await runTool("uitest_close", {}).catch(() => {});
      // 照 main 末尾收口 pageServer 的方式关掉这个 server
      await frameServer.close();
    }

    // 路径 O「按 ref」（PA 批 3 Task 9）：接在路径 C 的 iframe 段之后——借用
    // 这里的真 UitestHost 工具直调装配；函数自己起夹具 server，finally 里关
    // 会话 9（轨迹与 aria 表随之清空），其后的场景不受影响
    await runPathORef({ ctx, runTool, actTool, host, calls });

    // 路径 P「按 ref 拖拽」（PA 批 4a Task 7）：同样借这里的工具直调装配，
    // 自起夹具 server，finally 里关会话 9（轨迹与 aria 表随之清空）
    await runPathPRef({ ctx, runTool, actTool, host, calls });

    // 路径 P「按 ref 上传」（PA 批 4b Task 9）：同样借这里的工具直调装配，
    // 自起夹具 server，finally 里关会话 9（轨迹与 aria 表随之清空）
    await runPathPUploadByRef({ ctx, runTool, actTool, host, calls });

    // 路径 P「对话框与下载的会话工具」（PA 批 4c Task 8）：同样借这里的工具
    // 直调装配，自起夹具 server，finally 里关会话 9（轨迹与 aria 表随之清空）
    await runPathPEventsTools({ ctx, runTool, actTool, host, calls });

    // save_case 显式 steps：同步验证重放回喂含「通过」。上一个场景的保存
    // 也经本 stub repo 落过 run 行与步记录——落库断言与计数只取本次新增的
    const runsBefore = calls.createRun.length;
    const stepLogsBefore = calls.recordStepResult.length;
    const saveMsg = await runTool("uitest_save_case", {
      name: "e2e 直存用例",
      steps: [
        { kind: "goto", url: pageUrl },
        {
          kind: "act",
          action: "click",
          locators: [{ by: "css", selector: "#inc" }],
        },
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#count" }],
          args: { text: "计数：1" },
        },
      ],
    });
    if (!saveMsg.includes("通过") || !saveMsg.includes("状态 passed")) {
      fail(
        "路径C save_case",
        `回喂缺通过率/状态文案：${saveMsg.slice(0, 300)}`,
      );
    }
    const runCall = calls.createRun[runsBefore];
    const finishCall = calls.finishRun[runsBefore];
    if (
      !runCall ||
      runCall.triggerType !== "ai" ||
      !finishCall ||
      finishCall.status !== "passed"
    ) {
      fail(
        "路径C save_case 落库",
        `createRun=${JSON.stringify(runCall)} finishRun=${JSON.stringify(finishCall)}`,
      );
    }
    pass(
      "save_case 同步验证重放",
      `「${saveMsg.split("\n")[1] ?? saveMsg.slice(0, 60)}」；createRun(triggerType=ai)+finishRun(status=passed)+${calls.recordStepResult.length - stepLogsBefore} 步记录`,
    );

    // ⑥ 路径 D：定时回归批执行真跑（executeUitestTask）
    const pathD = await runPathD(pageUrl, resolution.executablePath ?? null);

    // ⑦ 路径 E：视觉基线链（捕获 → 换版 diff → setBaseline → 绿）
    await runPathE(pathD.workspaceId);

    // ⑧ 路径 F：凭据 vault 链（登录态重放 + touchCredentialUsed）
    await runPathF(pathD.workspaceId);

    // ⑨ 路径 H：批 1 工程版六场景（vars 数据流/loop/branch/matcher
    // 扩充/datasets/retry——工程版批 1 Task 13 收口门）
    await runPathH(browser, pathD.workspaceId, core, assertUrl);

    // ⑩ 路径 I：批 2 网络面三场景（netMocks 拦截命中/wait netMock 双向/
    // HAR 录制回放贯通——工程版批 2 Task 7 收口门）
    await runPathI(browser, pathD.workspaceId, core, assertUrl);

    // ⑪ 路径 G：录制回路（headed 真事件 → fold 产物 → 拾取 → 收口）
    await runPathG(chromium, pageUrl, resolution, core);

    // ⑫ 路径 J：批 3 save_case configJson 全链（产生→落库→重读消费 +
    // 对照 + 自愈回喂——工程版批 3 Task 6 收口门；复用路径 C 真 UitestHost，
    // repo 换内存仓变体承载 getCase 重读语义）
    await runPathJ(host, workDir);

    // ⑬ 路径 K：批 4 视觉增强三场景（元素级基线/mask 涂色/多 viewport
    // 基线名与旧名回退——工程版批 4 Task 6 收口门；save_case 腿复用
    // UitestHost + 内存仓，replayCase 腿走真 DB）
    await runPathK(host, pathD.workspaceId, workDir, core);

    // ⑭ 路径 L：批 5 trace 轻量版四场景（trace.json 落盘/网络区间归属/
    // 失败步 aria 与 skipped/traceRead 三态——工程版批 5 Task 5 收口门；
    // 真 DB replayCase + 真 IPC handler 直调）
    await runPathL(pathD.workspaceId);

    // ⑮ 路径 M：批 6 批并发与抖动聚合三场景（缺省并发 2 稳定排序/区间
    // 重叠 + option=1 串行对照 + caseRunStats 通道——工程版批 6 Task 7
    // 收口门，③ 自 DR 批1 Task 7 起由 caseRunStats 取代 flakeSummary；真
    // DB + 真 replay 批执行 + 真 IPC handler 直调）+ 启动清扫与最近结果
    // 重算（DR 批1 Task 2，DR59/DR60）+ 最近结果列与运行新列（DR 批1 Task 7）
    await runPathM(pathD.workspaceId);

    // ⑯ 路径 N：批 7 块编辑产物重放两场景（loop over ${item} 插值/
    // branch op=eq 命中臂——工程版批 7 Task 7 收口门；编辑产物
    // serializeSteps 经真 IPC caseUpdate 写径落库 → 真 replayCase）
    await runPathN(pathD.workspaceId, pageUrl, core);
    // ⑰ 路径 O：PA 批 2 frame 执行面——跨源嵌套两层 iframe（中间层走
    // localhost，跨站）上带 frames 的步骤真跑（正链/不带 frames 落到
    // 诱饵/路径错误立即失败/失败步补捕/元素级截图与插值）
    await runPathO(browser, core, assertUrl);

    // ⑱ 路径 P：PA 批 4a 动作面——拖拽/双击/右键/勾选幂等/框内拖拽/拖拽
    // 目标缺失/frame 内滚动两层与定位轮询窗三场景
    await runPathP(browser, core, assertUrl);

    // ⑲ 路径 Q：录制回路 · frame 上下文（PA 批 5 Task 4 收口门；headed 真事件
    // → 子 frame / 跨源框内点击带 frames → 框内链接录成 click → 全 frame
    // 拾取（挂着不应答的 iframe 不拖住 startPick）→ stop 收口）
    await runPathQ(chromium, resolution, core);

    // ⑳ 路径 R：录制回路 · 新动作折叠（PA 批 5 Task 4 收口门；勾选 / 单选 /
    // 单击 / 双击 / 右键 / HTML5 拖放 / 文件上传九步各归其位，主 frame 同源
    // 链接的单击与双击各恰录一步 goto）
    await runPathR(chromium, resolution, workDir, core);

    // ㉑ 路径 S：录制回路 · 录表单 → 回放（PA 批 5 补充修复，清偿台账 P2-13：
    // 文本输入失焦的 change 与 <select> 的 input 不上抛——录表单恰六步、回放全过）
    await runPathS(browser, chromium, resolution, core, assertUrl);

    // ㉒ 路径 T：目录与本地字段（DR 批1 Task 4 修复轮 1 收口门；真 prisma +
    // 真 SQLite 上经已注册的通道 handler 走目录 CRUD / 本地字段批量写 / 删
    // 目录撞名预检）、新建带目录、优先级 / 复制用例（DR 批1 Task 5）与版本
    // 记录（DR 批1 Task 6）——单测的 prisma 是桩，真引擎行为钉在这里；留下
    // 的目录、他空间用例与团队缓存行数据不影响后面的路径 U——它在自己的
    // 工作空间里取数）
    await runPathT(pathD.workspaceId);

    // ㉓ 路径 U：运行记录查询与清理旧记录（DR 批2 Task 3 收口门；真 prisma +
    // 真 SQLite + 真目录上经已注册的通道 handler 走 uitest:runListAll /
    // uitest:runPrune——SQL 选行、Date 绑定的端点、LIKE 转义、预览零写入、
    // 目录删除与 501 条的分批事务；单测的 prisma 是桩，真引擎行为钉在这里。
    // 排在路径 T 之后：在自己的工作空间里取数，前面路径留下的运行不干扰，
    // 留下的孤儿目录照单全收）
    await runPathU();

    // ㉔ 路径 V：详情页通道与每步截图（DR 批3 Task 6 收口门；真 prisma + 真
    // 目录 + 真 Chromium 上经已注册的通道 handler 走 caseUpdate 的 configJson、
    // 版本三通道 caseVersions / caseVersionGet / caseRollback 与 harList，
    // replayCase 的每步截图、uitest:runCase 的 harName 回放与运行中的逐步
    // 结果——单测的 prisma 是桩、浏览器是替身，落盘、PNG 字节、版本行、
    // 乐观锁与内存表顶替的真引擎行为钉在这里。排在路径 U 之后：读面都按
    // 本路径的 id 取，用例落在路径 D 的空间里也不受前面路径遗留数据的影响）
    await runPathV(pathD.workspaceId, pageUrl);

    // ㉕ 路径 W：概览与凭据 usedBy、手动批量运行（DR 批4 Task 5 收口门；真
    // prisma + 真 SQLite + 真 Chromium 上经已注册的通道 handler 走
    // uitest:overview、uitest:credentialList / credentialDelete 与
    // uitest:runMany / runManyCancel）。为什么单测不够：单测的 prisma 是桩、
    // 浏览器是替身——概览四条语句（三条原生查询加一次 findMany）在真库上的
    // 分桶与归属、usedBy 的引用归并、删除拦截在真库上的不删行、runMany 的在途
    // 槽位与 batchProgress 的真序列只有这里有证据。留下的数据在自己的
    // 空间里，后续路径 X / Y 按各自的用例名与 id 取数，不受影响
    await runPathW(pathD.workspaceId);

    // ㉖ 路径 X：AI 断言全链（AI 判定批 4 收口门，AJ22-AJ30；真 DB + 真
    // Chromium + env 假 judge——save_case 验证重放（真 UitestHost + 真
    // repo + deps.makeJudge 注入）→ uitest:runCase 全链 passed + ai 步
    // detail [AI 断言] 前缀与快照形态 → 总闸关恒 fail 指引支线；次数闸
    // 支线按计划授权由 core 单测钉，E2E 只钉主链）
    await runPathX(pathD.workspaceId, host, pageUrl, workDir);

    // ㉗ 路径 Y：视觉复核链（AI 判定批 4 补路径，AJ9-AJ17；真 DB + 真
    // Chromium + env 假复核——本批补的 TIANSHU_E2E_AI_REVIEW_RESPONSE 缝
    // 在 uitest-review.ts 的模型解析之前、双闸之后：捕获基线 → 换版
    // diff → 复核 agrees 落列 → reviewUpdated 广播。排最后：无后续路径
    // 消费其数据，总闸行随本路径 finally 复位（回缺席=关）
    await runPathY(pathD.workspaceId);
  } finally {
    if (host) await host.dispose().catch(() => {});
    if (uitestHostRef) await uitestHostRef.dispose().catch(() => {});
    if (browser) await browser.close().catch(() => {});
    if (prismaRef) await prismaRef.$disconnect().catch(() => {});
    await pageServer.close();
    for (const dir of [workDir, hooksDir]) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch (cause) {
        log(
          `临时目录清理失败（忽略）：${dir}`,
          cause instanceof Error ? cause.message : cause,
        );
      }
    }
  }
  return reporter.printSummary() > 0 ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    console.error("[uitest-e2e] 未预期异常：", e);
    process.exit(1);
  });
