/**
 * IPC 通道白名单（单一事实源）：
 * - INVOKE/SEND 为主进程注册的请求通道（renderer → main）
 * - EVENT 为主进程推送的事件通道（main → renderer），PREFIXES 匹配动态通道
 * preload 据此收敛暴露面（防渲染层 XSS 直达任意 ipcRenderer 通道）；
 * src-react/lib/ipc.ts 的 IPCChannel 类型由 INVOKE 数组推导，加通道只改这里。
 * 本模块必须保持零依赖（preload/renderer/main 三方共同打包）。
 */
export const IPC_INVOKE_ALLOWLIST = [
  // user 域
  "user:getByUsername",
  "user:create",
  "user:modify",
  "user:login",
  "user:verifyToken",
  "user:modifyPassword",
  // option 域
  "option:listByType",
  "option:create",
  "option:delete",
  "option:update",
  // AI 模块（可选）
  "provider:list",
  "provider:getById",
  "provider:create",
  "provider:update",
  "provider:delete",
  // provider 级连通测试（终审 I-2：comfyui 无模型行，设置页「测试连接」）
  "provider:test",
  // 数据源配置（PG 首选通道，切片 B 2026-10-29）：database 节点
  // dataSourceId 的配置面 CRUD + 连通测试（凭据只写不读）
  "dataSource:list",
  "dataSource:create",
  "dataSource:update",
  "dataSource:delete",
  "dataSource:test",
  "model:listByProvider",
  "model:listAll",
  "model:create",
  "model:update",
  "model:delete",
  "model:test",
  // 模型测速（批5 provider-model §6 项 4）：流式首字延迟/生成速度（本地专属）
  "model:bench",
  "model:listOllama",
  "model:listRemote",
  "workspace:list",
  "workspace:create",
  "workspace:update",
  "workspace:delete",
  "workspace:bindDirectory",
  "workspace:unbindDirectory",
  "workspace:openLocal",
  "workspace:openDirectory",
  "workspace:readFile",
  "workspace:listDir",
  "workspace:revealFile",
  "workspace:exportFile",
  "workspace:listArtifacts",
  "workspace:toggleArtifactFavorite",
  // 查看变更 tab：工作树变更列表与单文件 diff（git 只读三命令白名单）
  "workspace:gitStatus",
  "workspace:gitDiff",
  "file:pickLocalFolder",
  "session:listByWorkspace",
  "session:create",
  "session:rename",
  "session:delete",
  "session:setModel",
  "session:setAssistant",
  "session:setMode",
  "session:listAll",
  "session:pin",
  "session:archive",
  "session:searchByTitle",
  // 文件窗 AI 面板（T22）按 id 精确拉取单会话（ChatPane 渲染数据源）
  "session:getById",
  // P1 尾未读角标：已读游标单调推进（ChatPane 消息就绪/定稿后上报；
  // repo.markSessionRead 归属 + message 属会话校验，同报 SESSION_NOT_FOUND）
  "session:markRead",
  // 会话绑定/解绑应用（切片 C P1）：appId null=解绑
  "session:setApp",
  // 会话记录（TR 批）：显示 / 导出 / 导入——仅本地主机
  "session:transcriptReveal",
  "session:transcriptExport",
  "session:transcriptImport",
  // Hook（HK 批）：设置页列表 / 审阅（唯一入口）/ 近期运行 / 打开配置
  "hooks:list",
  "hooks:approve",
  "hooks:reject",
  "hooks:recentRuns",
  "hooks:openConfig",
  "message:listBySession",
  "message:search",
  "assistant:list",
  "assistant:create",
  "assistant:update",
  "assistant:delete",
  "assistant:export",
  "assistant:import",
  "chat:status",
  "chat:send",
  "chat:regenerate",
  "chat:editAndResend",
  "chat:stop",
  // 中断恢复·手动继续（A2 批 Task 4）：resume 原流（checkpoint 重放）
  "chat:resumeTurn",
  "chat:compact",
  "chat:usage",
  "chat:polish",
  "chat:handoverSummary",
  "agent:approve",
  // 确认卡决议（切片 B 2026-10-29）：confirm_form 挂起 → 渲染层确认/取消
  "agent:confirmRespond",
  "permission:get",
  "permission:set",
  "permission:rememberTool",
  "permission:listAllowedTools",
  "permission:forgetTool",
  // 系统授权卡（SP6 安全中心）
  "permission:listFullGrants",
  "permission:revokeAllFull",
  "permission:listRemembered",
  "permission:revokeRemembered",
  "permission:revokeAllRemembered",
  "skill:openDir",
  "skill:list",
  "skill:setEnabled",
  "skill:setScenarios",
  "skill:batchSetEnabled",
  "skill:uninstall",
  "skill:batchUninstall",
  "skill:import",
  "skill:pickImport",
  "skill:stats",
  "skill:readSkill",
  "skillhub:list",
  "skillhub:top",
  "skillhub:categories",
  "skillhub:install",
  "file:pickAndRead",
  "file:pickLocalFiles",
  "file:listWorkspaceFiles",
  "file:readWorkspaceFile",
  "file:readExternalFile",
  // 粘贴附件：截图 blob 落盘（字节钉住在渲染层完成）与 macOS size-0
  // 截图主进程兜底（chat.service，spec 2026-10-10）
  "file:savePastedImage",
  "file:readClipboardImage",
  // 消息图片块展示：按相对数据根路径读 dataUrl（多模态附件回看）
  "file:readMessageImage",
  // 聊天输出便捷导出批：dataUrl 图片另存为（消息图片 lightbox / mermaid
  // 导出 / widget 截图下载共用）+ widget 图表区域截图（iframe rect DIP →
  // event.sender.capturePage）
  "file:saveDataUrl",
  "widget:capture",
  // 内置浏览器：清除浏览数据（cookies 登录态 / cache 站点存储与缓存）；
  // 工具栏动作（WorkBuddy `...` 菜单）：设备模拟 / 截图到剪贴板 / 外开
  "browser:clearData",
  "browser:emulateDevice",
  "browser:captureScreenshot",
  "browser:openExternal",
  // 资料库
  "library:list",
  "library:search",
  "library:addFiles",
  "library:createFolder",
  "library:createFile",
  "library:importFolder",
  "library:addLink",
  "library:openLink",
  "library:rename",
  "library:move",
  "library:delete",
  "library:revealItem",
  "library:subtreeCount",
  "library:tree",
  "library:writeFileContent",
  "library:toggleFavorite",
  "library:markViewed",
  "library:listRecent",
  "library:listFavorites",
  "mcpServer:list",
  "mcpServer:create",
  "mcpServer:update",
  "mcpServer:delete",
  "mcpServer:reconnect",
  "mcpServer:setEnabled",
  "mcpServer:statuses",
  "mcpServer:sync",
  "mcpServer:openHub",
  // 应用定义（聚合期核心，切片 C）：CRUD 四通道
  "app:list",
  "app:create",
  "app:update",
  "app:delete",
  // 自动化模块
  "automation:list",
  "automation:create",
  "automation:update",
  "automation:delete",
  "automation:toggle",
  "automation:runNow",
  "automation:templates",
  "automation:runs:page",
  "automation:runGroups",
  "automation:run:get",
  "automation:run:ensureSession",
  "automation:stat",
  "automation:stats",
  // UI 测试域（uitest T9）：用例 CRUD 四 + 单查 + 重放 + 运行查一 + 失败步
  // 截图预览（base64）；观察帧流走事件通道（见 EVENT 白名单）；
  // credential 三通道（三期 Task 5，R35）：凭据 vault 列表/重命名/删除
  // （删除带引用拦截，返回 {ok:false, caseNames} 不删行）；
  // setBaseline（三期 Task 6，R29①）：视觉步「设为新基线」——复制该步
  // 视口 actual 覆盖基线（双层 gating：IPC 校验视觉步 + UI 按步属性）
  "uitest:caseList",
  "uitest:caseCreate",
  "uitest:caseUpdate",
  "uitest:caseDelete",
  "uitest:caseGet",
  "uitest:runCase",
  "uitest:runGet",
  "uitest:screenshotRead",
  // traceRead（工程版批 5 EN13）：run 终态 trace.json 归属读——
  // {trace: UitestTrace | null}（旧 run 无档宽容 null）
  "uitest:traceRead",
  // caseRunStats（DR 批1 Task 7，DR28/DR72）：用例运行统计——每用例近 10 次
  // 终态（新到旧）+ 运行中的用例，恒两次查询
  "uitest:caseRunStats",
  "uitest:setBaseline",
  "uitest:credentialList",
  "uitest:credentialRename",
  "uitest:credentialDelete",
  // exportSpec（三期 Task 8，R39）：spec 导出保存对话框 + 写盘（内容渲染层生成）
  "uitest:exportSpec",
  // 中心用例库编排三通道（uitest 四期二线 T4，spec 2026-11-28 §3）：发布/
  // 拉取/同步——拒发前置（R62/R73）与 centralId 回填在主进程；团队区
  // CRUD/版本/租约编辑面走下方 server:caseLibrary* 直通通道
  "uitest:casePublishToTeam",
  "uitest:casePullFromTeam",
  "uitest:caseSyncFromTeam",
  // 团队凭据上传编排（uitest 四期四线 T3，R77/R82）：本地凭据选取上传团队
  // vault——blob 明文只在主进程内存（解封→transport 直调），invoke 返回值
  // 无明文；vault/upload/get 无渲染层直通（blob 面仅主进程编排直调）
  "uitest:vaultUploadFromLocal",
  // 录制四通道（uitest 第二批 Task 4，spec R20/R21）：会话启停（recordStart
  // 带 credentialId 解登录态 + recordStop）与拾取启停（pickStart/pickCancel
  // ——kind 枚举主进程校验）；步骤/状态/拾取结果事件见 EVENT 白名单
  "uitest:recordStart",
  "uitest:recordStop",
  "uitest:pickStart",
  "uitest:pickCancel",
  // pickUploadFiles（uitest PA 批 4b Task 7）：「选取本机文件」——主进程开
  // 文件对话框并读文件，通道不收入参（渲染层传不了路径）
  "uitest:pickUploadFiles",
  // 目录与本地字段七通道（uitest DR 批1 Task 4，spec 2026-12-19 DR66/DR70）
  // folderList：目录树数据源（userId + workspaceId 过滤）
  "uitest:folderList",
  // folderCreate：新建目录（parentId 缺省 0=根；同层重名/超深度/上级不存在报错）
  "uitest:folderCreate",
  // folderRename：目录改名（同层不重名，重名报错不自动改名）
  "uitest:folderRename",
  // folderDelete：删目录——目录下用例移到未分组、子目录上移，回两个计数
  "uitest:folderDelete",
  // caseSetFolder：批量移动到目录（folderId null=未分组）；本地字段，团队只读行也可改
  "uitest:caseSetFolder",
  // caseSetPriority：批量改优先级（0–3 / null 清除）；本地字段，团队只读行也可改
  "uitest:caseSetPriority",
  // caseSetEnabled：批量启停（逐个预检归属与只读后经 updateCase——团队只读行计入 skipped）
  "uitest:caseSetEnabled",
  // caseDuplicate（uitest DR 批1 Task 5，DR26）：复制用例——产物是私有行，
  // 步骤/配置/标签/描述/入口地址/凭据/优先级/目录照抄，名称由入参给；
  // folderId 不传照抄、null=副本放到未分组、数字=指定目录（校验归属）；
  // 同批 uitest:caseCreate 多收可选键 folderId / priority（DR67），通道名不变
  "uitest:caseDuplicate",
  // 批量运行两通道（uitest DR 批1 Task 8，DR23）：runMany——按入参顺序在
  // 主进程逐个重放（同一时间只许一个手动批量，已有在跑的报错；用例页的
  // 批量运行不带实时画面）；runManyCancel——停止（跑完手里这个再停）；
  // 进度经事件 uitest:batchProgress 推送（见 EVENT 白名单）
  "uitest:runMany",
  "uitest:runManyCancel",
  // runListAll（uitest DR 批2 Task 1，DR35/DR36/DR66）：跨用例的运行查询——
  // 运行记录页的数据源；入参一个 input 对象（workspaceId + 筛选 + 分页），
  // 出参 { rows, total, counts }，行 / 总数 / 分状态计数恒三条查询；归属
  // 在 repo 的 SQL 里按 userId + workspaceId 过滤
  "uitest:runListAll",
  // runPrune（uitest DR 批2 Task 2，DR37）：清理旧记录——「清理旧记录」对话
  // 框的数据面；入参 { workspaceId, beforeDays: 30|90|180, dryRun }，出参
  // { count, bytes }；dryRun=true 只统计；归属同 runListAll（候选在 repo 的
  // SQL 里按 userId + workspaceId 过滤，运行中的不删，顺带删孤儿目录）
  "uitest:runPrune",
  // 详情页四通道（uitest DR 批3 Task 5，DR45/DR61–DR64/DR66）：caseVersions
  // 版本历史瘦身行（变化摘要现算、最新在前）；caseVersionGet 某一版整行
  // （含 stepsJson）——入参都是位置参数 (caseId[, version])，不是本人的与
  // 不存在同报
  "uitest:caseVersions",
  "uitest:caseVersionGet",
  // caseRollback 回滚到某一版：入参 (caseId, version, expectedUpdatedAt)，
  // 出参更新后的用例行；经 updateCase——团队只读行被拒、带乐观锁、落新版
  "uitest:caseRollback",
  // harList 该用例已录的 HAR 文件（名 / 字节数 / 修改时间，新到旧）——
  // 「运行 ▾」菜单挑一份录制回放的数据源
  "uitest:harList",
  // harDelete 删该用例的 HAR 录制（清欠批 2026-12-28）：入参 (caseId[,
  // fileName])，fileName 缺省清空该用例全部；rm force 幂等
  "uitest:harDelete",
  // overview（uitest DR 批4 Task 3，DR66）：概览页的数据源——入参 { workspaceId,
  // days: 7|30 }，出参整份概览（时间窗 / 活动面 / 健康面 / 需要关注，主进程
  // 算好，日期字段是 Date）；注册在 uitest-ipc-overview.ts
  "uitest:overview",
  // aiDiagnose（uitest AI 判定批 3，AJ18）：失败 run 一键「AI 解释」——入参
  // (runId, caseId)，出参判别联合 {ok:true, diagnosis} | {ok:false, error}
  // （业务拒绝不抛 IPC 异常，渲染层 toast 直显 error——setBaseline 先例）；
  // 注册在 uitest-ipc-diagnose.ts
  "uitest:aiDiagnose",
  // 监控模块（token/工具监控）
  "monitor:stats",
  // 编排域（LangGraph）
  "orchestration:list",
  "orchestration:create",
  "orchestration:update",
  "orchestration:delete",
  "orchestration:toggle",
  "orchestration:bindAiSession",
  "orchestration:templates",
  // LLM 节点工具白名单候选（maxTokens 候选勾选批）：与图运行注入面同源，
  // 出参轻量三列 { name, description, kind }；注册在 graph.repo.ts（动态
  // import automation-runner 的 listToolCandidates）
  "orchestration:toolCandidates",
  "orchestration:runTest",
  "orchestration:cancelTestRun",
  // 失败 run 的断点续跑、挂起运行的审批决议（graph.repo.ts 登记在案；此前漏登
  // 白名单——preload 一律拒绝，本地这两个入口一直是坏的）
  "orchestration:resumeRun",
  // 运行输入的记忆（工作流列表第 3 批）：上次输入与预设，本地主机的库
  "orchestration:runPresetsGet",
  "orchestration:runPresetsSave",
  // 版本历史三通道（工作流版本历史批）：列表（带摘要）/ 某一版（带差异）/ 恢复到
  // 某一版（带乐观锁、来源 rollback）——本地主机的库，远程态门控
  "orchestration:graphVersions",
  "orchestration:graphVersionGet",
  "orchestration:graphVersionRollback",
  // 团队共享编排口五通道（工作流团队共享批，设计 2026-12-28 §6/§7）：publish /
  // confirmPublish（闭包解析 + 密钥确认闸 + 同名指纹对齐在主进程）、pull
  // （依赖闭包 + 引用重写 + 后序落地 + 重绑清单）、sync（冲突回执 / 404
  // detach）、status（镜像三列 + 本地 version，列表状态判定的数据源）；注册在
  // graph-team-library-ipc.ts。可预期阻断回返回值，意外失败才抛
  "orchestration:graphLibraryPublish",
  "orchestration:graphLibraryConfirmPublish",
  "orchestration:graphLibraryPull",
  "orchestration:graphLibrarySync",
  "orchestration:graphLibraryStatus",
  "orchestration:runs",
  "orchestration:runNodes",
  // 运行 trace 导出（C2 批 Task 4）：OTel span 树落 tracesDir/{runId}.json
  "orchestration:exportTrace",
  "orchestration:polishPrompt",
  "orchestration:pickBinaryFile",
  "orchestration:exportWorkflow",
  "orchestration:exportWorkflows",
  "orchestration:importWorkflow",
  "orchestration:testNode",
  "orchestration:webhookEnable",
  "orchestration:webhookDisable",
  "orchestration:webhookStatus",
  // 项目模块
  "project:list",
  "project:getDetail",
  "project:create",
  "project:update",
  "project:delete",
  "project:setBindings",
  "project:listMembers",
  // 项目记忆回写（批8 P0：交接摘要 + 产出物索引 → 资产空间 memory.md）
  "project:appendMemory",
  // 项目资产空间（二期）
  "projectAsset:list",
  "projectAsset:createFolder",
  "projectAsset:rename",
  "projectAsset:delete",
  "projectAsset:upload",
  "projectAsset:storage",
  "projectAsset:openFile",
  "projectAsset:revealFile",
  "projectAsset:pickFiles",
  // 计划事项（三期）：fields 两通道 Task 3 注册 handler
  "planItem:list",
  "planItem:listMine",
  "planItem:create",
  "planItem:update",
  "planItem:delete",
  "planItem:move",
  "planItem:fields:list",
  "planItem:fields:save",
  "planItem:attachments:list",
  "planItem:attachments:create",
  "planItem:attachments:delete",
  // 计划视图（三期子系统 A）：5 通道 Task 4 注册 handler
  "planView:list",
  "planView:create",
  "planView:update",
  "planView:delete",
  "planView:reorder",
  // 个性化记忆（记忆与进化）
  "personalization:applyMemoryInstruction",
  "personalization:compileMemory",
  // 批9 P4：条目溯源（msgId → 来源会话，设置页逐条跳转源）
  "personalization:resolveMemorySources",
  // MF（RM 批）：个人记忆文件三通道（信息 / 打开 / 显示位置）
  "personalization:memoryFileInfo",
  "personalization:openMemoryFile",
  "personalization:revealMemoryFile",
  // 设置（通用设置面板）
  "settings:getAll",
  "settings:set",
  "settings:getWebhookPort",
  "settings:setWebhookPort",
  "settings:getRunRetention",
  "settings:setRunRetention",
  "settings:getTranscriptRetention",
  "settings:setTranscriptRetention",
  // uitest AI 判定总闸（uitest-llm-judgment 批 1 AJ4，2026-12-31）：读回
  // { enabled }（缺席 = 缺省关）；写经主进程严格校验（坏值拒绝）整行 upsert
  "settings:getUitestAiJudgment",
  "settings:setUitestAiJudgment",
  "settings:getAutoLaunch",
  "settings:setAutoLaunch",
  "settings:getKeepAwake",
  "settings:setKeepAwake",
  "settings:setProxy",
  "settings:storageInfo",
  "settings:getDataRoot",
  "settings:setDataRoot",
  "settings:relaunchApp",
  "settings:pickDirectory",
  "settings:openDirectory",
  "settings:beep",
  "settings:openExternal",
  "settings:testNotification",
  // 应用信息
  "app:getInfo",
  // 窗口控制（快捷键分发 + Windows 自绘标题栏）
  "window:toggleFullScreen",
  "window:getState",
  "window:minimize",
  "window:toggleMaximize",
  "window:close",
  // 安全中心（SP1）
  "security:getConfig",
  "security:setConfig",
  "security:auditList",
  "security:auditExport",
  "security:auditClear",
  "security:openBackupDir",
  "security:resetCommandRules",
  "security:resetFileRules",
  // 加密降级状态（批1A 设置页警示条）
  "security:masterKeyStatus",
  // OS 沙箱状态（OS 沙箱 spec §6.2）：平台支持 × sandbox-exec 探测
  "security:osSandboxStatus",
  // 更新日志
  "update-log:getContent",
  // 终端域（DetailPanel 终端 tab）：create/probe/replay 走 invoke（鉴权；
  // probe 探活挂起重挂的 pty 是否仍存活，replay 拉回放缓冲——重挂续连不
  // 空白），高频 write/resize/kill 走 send
  "terminal:create",
  "terminal:probe",
  "terminal:replay",
  // 文件独立窗口（WorkBuddy office window 对齐）；pickFile/grantFilePath
  // 本期 Task 1 先登记通道，handler 由后续任务注册
  "fileWindow:open",
  "fileWindow:confirmClose",
  "fileWindow:cancelClose",
  "fileWindow:close-ready",
  "fileWindow:setSessionState",
  "fileWindow:getSessionState",
  "fileWindow:pickFile",
  "fileWindow:grantFilePath",
  "fileWindow:revokeSession",
  // 文件窗 AI 面板「打开主页」：唤起主窗（show+focus）
  "fileWindow:focusMain",
  // 文件窗跨窗导航（T22，spec §13 项 3）：ChatPane 设置类入口 → 聚焦
  // 主窗并发 fileWindow:navigate 事件（主窗渲染层跳转对应路由）
  "fileWindow:openRoute",
  // 文件窗口保存写回（spec 2026-10-14 §5.2；handler 见 file-write-ipc，
  // fileChanged 事件已在上方 EVENT 白名单）
  "workspace:writeFile",
  // 被控面（server-face spec §6.3）：状态查询与启停开关；配置编辑
  // （端口/host/relay/token）走 setEnabled 对象载荷合并落库（spec §13 项 1）
  "serverFace:status",
  "serverFace:setEnabled",
  // 被控面登录用户上报（问题 2 方案 A 2026-10-22）：渲染层登录/登出/
  // 切换/rehydrate 时上报 userId，face resolveUserId/info 身份跟随真实
  // 登录用户（此前只能猜 user 表最新一行，切回旧账号即错位）
  "serverFace:reportActiveUser",
  // 控制端（T16）：连接注册表 CRUD/测试 + 本地无头端启停 + session 遥控
  // 透传（session 类末参可选 connId，缺省走活动连接 activeConnId）
  "server:connectionList",
  "server:connectionSave",
  "server:connectionDelete",
  // 连接激活（HostSwitcher 切换即连批 2026-11-10）：idle 连接点击切换时
  // 自动建链（activate 持久化 activeConnId + fire-and-forget 建链——
  // 此前无 IPC 通道，非活动连接重启后永困 idle）
  "server:connectionActivate",
  // TOFU 指纹用户确认（P0-1 确认仪式）：确认卡「核对后确认」动作
  "server:connectionConfirmFingerprint",
  "server:testConnection",
  "server:localStart",
  "server:localStop",
  "server:localStatus",
  "server:sessionList",
  "server:sessionGet",
  "server:sessionSend",
  "server:sessionAbort",
  "server:sessionCreate",
  // 会话删除（双端均有 session/delete；UI 打磨——列表行删除入口）
  "server:sessionDelete",
  // 远程审批应答（T17，移动端 spec §4.2「顺带补」）：POST session/approve
  // 透传——被控端 4040 = 该审批已被处理或已失效（双端竞速先到/超时自动拒）
  "server:sessionApprove",
  // 会话待审清单（审批消费批 Task 4）：session/status 透传——重启恢复的
  // 挂起审批行（SessionStatusResult；老被控端无端点 → 渲染层空清单降级）
  "server:sessionStatus",
  // 中断轮恢复（resumeTurn 远程化批 Task 3）：session/resumeTurn 透传
  // ——202 受理，恢复轮 chunk 经 server:chunk:* 回传；归属门先行 4040
  "server:sessionResumeTurn",
  // 控制端模型面：provider/query 全量查（headless+desktop 被控端均有）；
  // provider/save 仅无头端有此端点（desktop 被控面 provider 只读——模型
  // 配置在其本地 AI 模块页管理），UI 按 headless 判定（capabilities 含
  // graph）才开编辑表单
  "server:providerQuery",
  "server:providerSave",
  // 模型面打磨（FA 批）：批量删除（级联/单删）、连通测试、上游模型拉取
  "server:providerDelete",
  "server:providerTest",
  "server:providerFetchModels",
  // 会话重命名 + 专家列表（发送选专家，send assistantId）+ 重新生成
  "server:sessionUpdate",
  "server:sessionRegenerate",
  "server:assistantQuery",
  // 单 UI 远程态侧栏分组树（HD-A1）：workspace 概要列表
  "server:workspaceList",
  // 工作空间写面透传（2026-11-09 批）：face A8 端点（create/update/
  // delete）控制端接线——远程态「新建空间」可用；bindDirectory 按
  // spec §1.4 留桌面端本地，无透传
  "server:workspaceCreate",
  "server:workspaceUpdate",
  "server:workspaceDelete",
  // 聊天面板对齐（CU 批）：编辑重发 + 会话权限模式
  "server:sessionEditResend",
  "server:sessionAccessMode",
  // 会话内工具批（A9）：压缩 202 受理 + 润色同步透传（P1-A 路由化补登记）
  "server:sessionCompact",
  "server:sessionPolish",
  // P1 尾未读角标：远程主机已读推进透传（session/read——与移动端
  // loadHistory 后上报同语义，被控端清远端角标经 enriched session.updated）
  "server:sessionRead",
  // 文件面（FA-T3）：files 三端点透传（@ 联想/守卫读取/图片上传）
  "server:filesList",
  "server:filesRead",
  "server:filesUploadImage",
  // 对齐批（AL）：上下文用量 + 技能面（联想/读全文）
  "server:sessionUsage",
  "server:skillsQuery",
  "server:skillsRead",
  // ＋菜单子菜单（PM 批）：技能启停
  "server:skillsSetEnabled",
  // 监控读面（P0-1，spec monitoring.md §6）：monitor/stats 透传——
  // monitor.api 主机路由化的远程分支（本地走 monitor:stats 用户通道）
  "server:monitorStats",
  // 控制端编排区（GA-T8）：graph 五端点 + automation 四端点透传（同款
  // 末参可选 connId，缺省走活动连接；启停语义 = automation/save 全量
  // enabled 字段，无 toggle 端点——Ruling 12）
  "server:graphQuery",
  "server:graphSave",
  "server:graphDelete",
  "server:graphRun",
  "server:graphRunAbort",
  // 失败 run 断点续跑（A1 批 Task 3）：graph/runResume 透传
  "server:graphRunResume",
  // 编排页路由化（orchestration 批 2026-11-10）：toggle 直达端点 + 图
  // 运行历史两读面（automation/runPage graphId 过滤 + runNodes）
  "server:graphToggle",
  "server:graphRuns",
  "server:graphRunNodes",
  "server:automationQuery",
  "server:automationSave",
  "server:automationDelete",
  "server:automationRunNow",
  "server:automationToggle",
  "server:automationRunGroups",
  "server:automationRunById",
  "server:automationEnsureRunSession",
  // 自动化任务页路由化（automation/library 批 2026-11-10）：runPage 的
  // taskId+status 任务口径（graphRuns 为 graphId 图口径）+ stats 健康度
  // 原始行集（客户端聚合）
  "server:automationRuns",
  "server:automationStats",
  // 资料库路由化（automation/library 批）：library/* 十七端点透传
  // （uploadFile 未接——「添加文件/导入文件夹」本地盘扫描深水门控）
  "server:libraryList",
  "server:libraryTree",
  "server:librarySearch",
  "server:libraryListRecent",
  "server:libraryListFavorites",
  "server:libraryCreateFolder",
  "server:libraryCreateFile",
  "server:libraryAddLink",
  "server:libraryRename",
  "server:libraryMove",
  "server:libraryDelete",
  "server:librarySubtreeCount",
  "server:libraryToggleFavorite",
  "server:libraryMarkViewed",
  "server:libraryRead",
  "server:libraryReadImage",
  "server:libraryWriteContent",
  // 跨端上传组合（automation/library 批挂账收口 2026-11-10）：控制端
  // 本地文件（选择器授权路径）读盘 base64 → 远端 uploadFile 逐个入库
  //（3MB 对齐 server 上限）；目录导入组合（2026-11-11）：递归建层 +
  // 逐文件上传同构本地 importFolder
  "server:libraryAddFiles",
  "server:libraryImportFolder",
  // webhook 配置遥控（WH 消费端批）
  "server:webhookEnable",
  "server:webhookDisable",
  "server:webhookStatus",
  // 控制端 ui-drive（UD-T2，spec §3.3）：被控桌面端 UI 驱动三端点透传
  // （openSession 配「在被控端打开」按钮；notify/openRoute 协议端点供
  // 外部/调试调用，spec §6 假设 2 不配 UI）
  "server:uiOpenSession",
  "server:uiNotify",
  "server:uiOpenRoute",
  // 团队通道（一线团队鉴权批 T5，spec §4）：team/* 九端点透传——读面
  // GET 三通道（info/members/activity）+ 写面 POST 六通道（claim/join/
  // invites 签发吊销/成员吊销改名）；owner-only 门禁在被控端守卫链
  "server:teamInfo",
  "server:teamMemberList",
  "server:teamActivity",
  "server:teamClaimOwner",
  "server:teamJoin",
  "server:teamInviteCreate",
  "server:teamInviteRevoke",
  "server:teamMemberRevoke",
  "server:teamMemberRename",
  // 中心用例库通道（uitest 四期二线 T4）：读面 GET 三通道 + 写面 POST
  // 七通道透传（publish 无直通——发布走 uitest:casePublishToTeam 编排口）；
  // 乐观锁 409/读面 404 在被控端直出真状态码，控制端原样透传
  "server:caseLibraryList",
  "server:caseLibraryGet",
  "server:caseLibraryVersions",
  "server:caseLibraryCreate",
  "server:caseLibraryUpdate",
  "server:caseLibraryDelete",
  "server:caseLibraryRollback",
  "server:caseLibraryLease",
  "server:caseLibraryLeaseHeartbeat",
  "server:caseLibraryLeaseRelease",
  // 团队凭据 vault 元数据五直通（uitest 四期四线 T3）：list 读面 GET +
  // rollback/restore/delete/rename 写面 POST 四通道透传；**upload/get 为
  // blob 面服务端点不注册**（R77/R82——仅主进程编排 transport 直调，
  // 明文只在主进程内存）；403/409/404 在被控端直出真状态码
  "server:vaultList",
  "server:vaultRollback",
  "server:vaultRestore",
  "server:vaultDelete",
  "server:vaultRename",
  // 团队 uitest-run 九直通（uitest 四期三线 T5，spec 2026-11-29 §4）：读面
  // GET 四通道（scheduleList/runList/runGet/runArtifact）+ 写面 POST 五
  // 通道（scheduleCreate/scheduleDelete/scheduleToggle/scheduleRunNow/
  // caseRun）透传；scheduleCreate/caseRun=member、三写面创建者或 owner
  // （越权 403+审计）与 runArtifact 路径白名单（R94 逃逸 400）在被控端
  // 直出真状态码，控制端原样透传
  "server:uitestRunScheduleList",
  "server:uitestRunScheduleCreate",
  "server:uitestRunScheduleDelete",
  "server:uitestRunScheduleToggle",
  "server:uitestRunScheduleRunNow",
  "server:uitestRunCaseRun",
  "server:uitestRunRunList",
  "server:uitestRunRunGet",
  "server:uitestRunRunArtifact",
  // trace 读直通（工程版批 5 EN13）：run 终态 trace.json 归属读——
  // {trace: UitestTrace | null}（旧 run 无档宽容 null 非 404）
  "server:uitestRunRunTraceRead",
  // 关注两直通（uitest 四期五线 T3，spec 2026-11-30 §3）：followToggle 写
  // 面 POST + followList 读面 GET 透传（capability 沿 uitestRun 不新开
  // R105）；门禁在被控端直出真状态码，控制端原样透传
  "server:uitestRunFollowToggle",
  "server:uitestRunFollowList",
  // flake 聚合直通（工程版批 6 EN15）：用例列表抖动率读面 POST 带体
  // 透传（centralCaseId 键控 + retryCount 附带，Task 6 消费）
  "server:uitestRunFlakeSummary",
  // Hook 审阅四直通（HK 批 3 Task 7，裁定 R86）：读面 GET 两通道（list /
  // recent-runs）+ 写面 POST 两通道（approve / reject）透传；四端点在被控端
  // 全 owner 专属（成员 403 / 未知指纹与未绑定空间 404 直出真状态码，控制端
  // 原样透传）；openConfig 无直通（无头端不暴露）
  "server:hooksList",
  "server:hooksApprove",
  "server:hooksReject",
  "server:hooksRecentRuns",
  // 团队工作流库六直通（工作流团队共享批，设计 2026-12-28 §5.2）：读面 GET 四
  // 通道（list/get/versions/versionGet）+ 写面 POST 两通道（rollback/delete）
  // 透传；**publish / sync / pull 无直通**——闭包解析 / 密钥闸 / 引用重写 /
  // 镜像列回填必经主进程编排口 orchestration:graphLibrary*；404 / 409 三键 /
  // 403 在被控端直出真状态码，控制端原样透传
  "server:graphLibraryList",
  "server:graphLibraryGet",
  "server:graphLibraryVersions",
  "server:graphLibraryVersionGet",
  "server:graphLibraryRollback",
  "server:graphLibraryDelete",
  // 桥审批应答（TB-T2，spec §4.2）：渲染层审批卡 → 主进程 bridge-executor
  // 收敛挂起审批（本地通道，非远程透传——执行与 respond 回传都在主进程）
  "server:bridgeDecision",
  // 备份域（spec 2026-10-27 §4）：四 invoke（入参含连接 id，仅 direct 开放）
  // + 恢复后用户手动重启薄封装；backup:progress 事件在 EVENT 白名单。
  // 多用户扩展（spec 2026-10-28）：claim 邀请码申领（成功自动写回连接
  // backupToken）+ invites/clients 管理面五通道（admin 判定在 server 端）。
  // 本地链路：无服务端导出/恢复（不碰连接注册表，选择器取消返回 null）
  "backup:list",
  "backup:create",
  "backup:restore",
  "backup:delete",
  "backup:relaunch",
  "backup:create:local",
  "backup:restore:local",
  "backup:claim",
  "backup:invites:create",
  "backup:invites:list",
  "backup:invites:delete",
  "backup:clients:list",
  "backup:clients:delete",
] as const;

/** ipcMain.on 注册的消息通道（fire-and-forget） */
export const IPC_SEND_ALLOWLIST = [
  "check-for-updates",
  "install-update",
  // 终端域（DetailPanel）：高频流数据不走 invoke；id 仅 create 成功者持有
  "terminal:write",
  "terminal:resize",
  "terminal:kill",
  // browser_use：渲染层 webview dom-ready 上报会话绑定（guest 注册表）
  "browser:bindSession",
] as const;

/** 主进程 webContents.send 推送的事件通道（renderer 侧 on/once） */
export const IPC_EVENT_ALLOWLIST = [
  "main-process-message",
  "update-available",
  "update-downloaded",
  "update-error",
  "update-not-available",
  // Windows 自绘标题栏：原生最大化/还原状态同步
  "window:stateChanged",
  // 内置浏览器：guest 站内开窗（target=_blank）转新 tab 转发
  "browser:openInNewTab",
  // 业务变更推送（preload 拒听非白名单事件，缺此两通道时
  // use-automation-tasks/useGraphs 的失效监听会静默失效）：
  // automation:tasks-changed 修既有 bug（scheduler 推送从未放行）；
  // orchestration:graphs-changed 图变更推送——对话建图写库后、运行行
  // 创建 / 收尾后（先例同上）
  "automation:tasks-changed",
  "orchestration:graphs-changed",
  // repo 写面变更推送 → 渲染层 React Query 失效（query-invalidate-events
  // 常驻监听）：批③（2026-11-01）workspace/project 两通道漏登白名单——
  // preload 拒听非白名单事件，失效链自此静默失效（主进程 send 正常、
  // 渲染层 on 被 console.error 拒绝，2026-11-06 修复时发现）；session
  // 通道随同批补登（远程建会话桌面树实时刷新）
  "workspace:changed",
  "project:changed",
  "session:changed",
  // 图试运行/运行中的节点状态实时推送（GraphEditorView 画布高亮监听；
  // preload 拒听非白名单事件，缺此通道高亮会静默失效）
  "orchestration:node-status",
  // AI 面板联动（web 工具 browse）：主进程 → 渲染层开右栏浏览器 tab
  "detailPanel:openBrowser",
  // 文件独立窗口：resources 投递 / 关闭询问 / AI 写盘联动
  "fileWindow:deliver",
  "fileWindow:close-request",
  // 跨窗导航（T22）：openRoute handler → 主窗渲染层路由跳转
  "fileWindow:navigate",
  // 库维度文件变更（T14 修复轮：AI write 直改库文件全窗广播；
  // workspace:fileChanged 反解不了库 storagePath，另立事件）
  "fileWindow:libraryChanged",
  "workspace:fileChanged",
  // ui-drive（spec 2026-10-17 §2.3，UD-T1）：被控面三端点 → 主窗渲染层
  // 动作——会话打开 / sonner toast / 路由跳转（openRoute 白名单已在主
  // 进程校验，渲染层二次校验前缀双保险；preload 拒听非白名单事件）
  "ui:openSession",
  "ui:notify",
  "ui:openRoute",
  // 桥审批卡（TB-T2，spec §4.2）：主进程 bridge-executor write 门 → 渲染层
  // 审批卡（工具名/参数摘要/允许/拒绝——应答走 server:bridgeDecision）
  "server:bridgeApproval",
  // 备份域（spec 2026-10-27 §4）：备份/恢复四相字节进度推送
  // （设置面板 BackupGroup 进度条监听；preload 拒听非白名单事件）
  "backup:progress",
  // UI 测试观察帧流（uitest T7/T9）：CDP screencast 帧 jpeg base64 推渲染层
  // DetailPanel 测试观察 tab（preload 拒听非白名单事件）；runStarted（二期
  // T4/R21）：重放 runId 先行事件（createRun 后推送；运行结果页 RunView 据
  // 此切到新运行并收它的帧，用例详情页据此跳到这次运行的结果页）；
  // runFinished（三期 Task 1）：重放完成事件（replayCase 返回前
  // 推送、与 observe 解耦，payload {runId, caseId, status}；渲染层由
  // src-react/lib/query-invalidate-events 全局失效 ["uitest"] 前缀来刷新）
  "uitest:screencastFrame",
  "uitest:runStarted",
  "uitest:runFinished",
  // stepFinished（uitest DR 批3 Task 4，DR30/DR33）：运行中的逐步结果——
  // 每条步骤结果推进主进程内存表后广播（{runId, caseId}），渲染层只失效
  // 那一次运行的详情键（uitest:runGet 在 run 仍 running 时回内存行）
  "uitest:stepFinished",
  // reviewUpdated（uitest AI 判定批 2，AJ15/AJ16）：复核完成广播——视觉
  // 复核异步落列后推送（payload {runId, caseId}，走 sendScreencastFrame
  // 面），渲染层订阅失效那一次运行的详情键（query-invalidate-events）
  "uitest:reviewUpdated",
  // batchProgress（uitest DR 批1 Task 8，DR69）：批量运行进度——每个用例
  // 开跑 / 跑完各一条 started / finished（{index, total, caseId, runId?,
  // status?}），整批结束一条 done（{index, total, cancelled}）；不触发查询
  // 失效（runFinished 已覆盖）
  "uitest:batchProgress",
  // 录制事件三通道（uitest 第二批 Task 4，spec R20/R21）：录制步骤流
  // （recordStep {step}——RecorderHost onStep 经 fold 增量派发）/ 状态流
  // （recordStatus {status, error?}——started/stopped/failed，关窗即
  // stopped）/ 拾取结果（pickResult {result}——语义定位链 + 断言要素，
  // 渲染层组装断言草案）
  "uitest:recordStep",
  "uitest:recordStatus",
  "uitest:pickResult",
  // Hook：待审阅提示（toast 直达设置页）/ systemMessage
  "hooks:pending",
  "hooks:systemMessage",
] as const;

/** 动态事件通道前缀（chat:stream:<sessionId>、terminal:data:<ptyId>、terminal:exit:<ptyId>、
 * server:chunk:<connId>:<sessionId>（远程流式回显）、server:event:<connId>（远程
 * session.updated/error 合并通道，T16） */
export const IPC_EVENT_PREFIXES = [
  "chat:stream:",
  "terminal:data:",
  "terminal:exit:",
  "server:chunk:",
  "server:event:",
] as const;

export type IpcInvokeChannel = (typeof IPC_INVOKE_ALLOWLIST)[number];

const INVOKE_SET = new Set<string>(IPC_INVOKE_ALLOWLIST);
const SEND_SET = new Set<string>(IPC_SEND_ALLOWLIST);
const EVENT_SET = new Set<string>(IPC_EVENT_ALLOWLIST);

/** invoke 通道是否放行 */
export function isInvokeAllowed(channel: string): boolean {
  return INVOKE_SET.has(channel);
}

/** send 通道是否放行 */
export function isSendAllowed(channel: string): boolean {
  return SEND_SET.has(channel);
}

/** 事件监听通道是否放行（含动态前缀匹配） */
export function isEventAllowed(channel: string): boolean {
  return (
    EVENT_SET.has(channel) ||
    IPC_EVENT_PREFIXES.some((p) => channel.startsWith(p))
  );
}
