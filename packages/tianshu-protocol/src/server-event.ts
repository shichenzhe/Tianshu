/**
 * 服务端协议事件与常量（RC-T1 收编单份）——原三处同构双写
 * （tianshu-server src/protocol/server-event.ts / mirror
 * electron/domains/server/protocol.ts / mirror server-face/face-events.ts）。
 *
 * **wire 口径（T7/T12 契约注记）**：事件 payload 的 updatedAt 一律 ISO
 * 字符串——SSE data / relay event 帧承载日期均为字符串，勿 new Date(str)
 * 假设时区（tianshu-server 仓内存态为 Date，序列化出口与本定义对齐）。
 *
 * server.connected 为连接级合成事件不进被控端事件总线（FaceEvent 不含
 * 它）：DirectTransport 来自 SSE 首帧；RelayTransport 无 SSE，连上后自动
 * GET info 合成同构事件（见 relay-transport.ts 头注释）。控制端
 * connections.ts 就地消化为连接态后仍经 eventSink 下发渲染层（重连全量
 * 刷新信号）。
 *
 * session.error 事件 ARCHIVED_SESSION 语义：无头端 202 受理后经事件回传，
 * 与 mirror 桌面端 5000 即拒有意分歧——spec §4 裁决 4。
 *
 * GA-T6 增两名无头端编排事件（spec §4.2，编排+自动化+webhook+定时归并
 * 单一 graph 能力域）：graph.run.updated（run 级状态流，state 投影枚举
 * 以 GA-T4 executor-runtime 投影为 wire 契约——run 表单一状态源
 * success|failed，aborted 为 user_aborted 的展示精化态；queued 保留给
 * 控制层队列语义，无头端不合成——run 生命周期从 running 起）与
 * automation.changed（任务级变更刷新信号，mirror AUTOMATION_CHANGED 全
 * 窗口广播语义 + 载荷提示；消费端一律以重拉列表为准）。
 *
 * TB-T1 增 tool.request（桌面工具桥，spec §2.1）：无头端遇桥工具
 * （browser 四件）回调控制端桌面执行——广播给全部活跃控制端连接（SSE
 * data / relay event 帧，现有通道零新传输）；requestId 一次性，多控制
 * 端并发时首个 respond 生效（spec §7.1）。仅无头端发布，不进 mirror
 * 桌面端被控面事件总线（FaceEvent 不含它——与 graph.run.updated 同侧）。
 *
 * TB-T3 增 BridgeToolResult（spec §2.2）：respond 端点 result 载荷——
 * 双仓（mirror bridge-executor / server bridge-registry+tool DTO）原先
 * 本地同形定义，上提单份（ruling 4）。
 *
 * uitest 四期五线通知关注批（spec 2026-11-30）：增 uitestRun.finished
 * （run 终态通知事件——与 graph.run.updated 同侧无头端专属发布，不进
 * mirror 桌面端被控面事件总线（FaceEvent 不含它）；旧桌面接收器白名单
 * 丢弃未知类型零危害）；ENDPOINTS.uitestRun 扩 followToggle/followList
 * 两键（关注两通道，capability 沿 uitestRun 不新开）。
 */
import type { ChatStreamChunk } from "./chat-contract";
import type { BackupProgressPayload } from "./backup-contract";

/** P1 未读角标批（spec §1.2）：末条消息摘要 wire 契约——会话列表/详情
 *  与 session.updated 事件透传，移动端角标行渲染数据源。kind 优先级
 *  text > image > tool > empty（@tianshu/core summarizeLastMessage 产出口
 *  径）；image 的 text 恒空串（「[图片]」文案由消费端本地化） */
export interface SessionLastMessage {
  id: number;
  role: string;
  /** text=摘要文本（≤80 字符截断加省略号）/ image=空串 / tool=首个
   *  tool_call 的 toolName / empty=空串（无可摘要块） */
  kind: "text" | "image" | "tool" | "empty";
  text: string;
  /** ISO 字符串（wire 口径） */
  createdAt: string;
}

/** P1 未读角标批（spec §1.2）：session/read 响应——lastReadMessageId 为
 *  单调推进后的生效游标（请求 id 小于库内游标时不回退）；unreadCount 按
 *  生效游标现算（cursor 后 assistant 消息条数，NULL 游标=全计） */
export interface SessionReadResult {
  sessionId: number;
  lastReadMessageId: number;
  unreadCount: number;
}

/** 被控端事件总线事件（server.connected 除外——其为连接级合成帧；
 * graph.run.updated/automation.changed/tool.request/uitestRun.finished
 * 仅无头端发布，不进 mirror 桌面端被控面事件总线） */
export type FaceEvent =
  | {
      type: "session.updated";
      payload: {
        id: number;
        title: string | null;
        updatedAt: string;
        /** P1 未读角标批：未读数（查询期动态算，cursor 后 assistant 条数） */
        unreadCount: number;
        /** P1 未读角标批：末条消息摘要（无消息为 null） */
        lastMessage: SessionLastMessage | null;
      };
    }
  | {
      type: "message.chunk";
      payload: { sessionId: number; chunk: ChatStreamChunk };
    }
  | {
      type: "session.error";
      payload: { sessionId: number; code: string; message: string };
    }
  | {
      /** 移动端 CRUD 批（2026-10-27）：桌面被控面任务级变更信号（本地
       *  repo runNow 收口/scheduler/event-bus/face save·delete →
       *  change-bus → face 桥扇出）；与无头端 EventBus automation.changed
       *  同载荷——taskId 0 = 列表级刷新（tick 聚合多任务变更无单一 id） */
      type: "automation.changed";
      payload: AutomationChangedPayload;
    }
  | {
      /** 备份面批（2026-10-27）：桌面被控面备份进度帧——202 受理的
       *  backup/create 后台执行经此推进度；done=true 终态帧（error 携
       *  失败原因），移动端据此复位并重拉列表 */
      type: "backup.progress";
      payload: BackupProgressPayload;
    }
  | {
      /** 空间/项目变更跨端刷新批（2026-11-01）：workspace 行级变更（创建·
       *  更新·删除）列表级刷新信号——发射点=无头端 workspace.service 写后
       *  与桌面被控面（repo 埋点经 change-bus→face 桥，本地 UI 写面与远
       *  程写面同覆盖）；payload 空（消费端以重拉列表为准，对齐
       *  automation.changed taskId 0 列表级语义） */
      type: "workspace.changed";
      payload: Record<string, never>;
    }
  | {
      /** 同上批：project 变更列表级刷新信号——仅桌面被控端发射（无头端
       *  无 project 模块）；资产空间行连带变不另发 workspace 事件（不进
       *  workspace 分组树，projectId:null 过滤语义不变） */
      type: "project.changed";
      payload: Record<string, never>;
    };

/** graph.run.updated 事件载荷（GA-T6；GA-T4 executor publishRunUpdated 同形） */
export interface GraphRunUpdatedPayload {
  runId: number;
  graphId: number;
  /** run 状态投影（wire 契约；aborted=failed+user_aborted 展示精化；
   * interrupted（A1 批 Task 4）= approve 节点挂起等待人工决议——恢复经
   * runResume 携 resumePayload，另起新 run） */
  state:
    "queued" | "running" | "succeeded" | "failed" | "aborted" | "interrupted";
  /** 终态 output（succeeded 时为最后成功节点完整输出） */
  output?: string;
  /** 终态错误聚合（run 表 error 同源） */
  error?: string;
  /** 节点级状态变化（run 级 state 恒 running）；degraded = 节点失败后按
   *  出错策略以默认值继续执行 */
  progress?: {
    nodeId: string;
    nodeStatus: "running" | "success" | "failed" | "degraded";
  };
}

/** automation.changed 事件载荷（GA-T6）：taskId 必带；enabled/nextRunAt 仅
 * 在相应字段变化时携带（enabled 为启停端点预留——九端点面未列 toggle），
 * 缺席不表示字段未变——消费端以重拉列表为准（刷新信号语义） */
export interface AutomationChangedPayload {
  taskId: number;
  enabled?: boolean;
  /** ISO 字符串（wire 口径同头注释）；null = 不再调度（once 已跑完等） */
  nextRunAt?: string | null;
}

/** tool.request 事件载荷（TB-T1，spec §2.1）：桥工具执行请求——args 为
 * 桥工具 zod 校验后的参数原样（控制端按 tool 名分发到对应桌面工具） */
export interface ToolRequestPayload {
  /** 一次性请求 id：respond 端点匹配键（重复/未知应答 4005） */
  requestId: string;
  /** 发起桥调用的会话 id（控制端执行上下文/审计用）；图执行无会话传
   * null（2026-10-28 去会话化——桥窗与本地会话 tab 无关，null 照常执行） */
  sessionId: number | null;
  /** 桥工具名（首批 browser 四件——widget/file-window 等后续批再扩枚举） */
  tool:
    "browser_snapshot" | "browser_navigate" | "browser_click" | "browser_type";
  /** 工具参数（zod 校验后原样；快照类为空对象） */
  args: Record<string, unknown>;
}

/** uitestRun.finished 事件载荷（uitest 四期五线通知关注 spec 2026-11-30
 * §3）：run 终态（passed/failed/error）通知帧——无头端 executor 在
 * finishRun 后 publish（仅真实执行路径两挂点；failStaleRunning 重启扫行
 * 不发布，R108）。受众已在 server 侧按 R101 并集 + R102 打扰规则筛好随
 * 载荷下发（audienceMemberIds，R103——桌面无 AK→memberId 反解面），筛后
 * 空受众不发布；桌面主进程按自身 memberId 命中过滤后弹系统通知（R105）。
 * 无日期字段（通知标题/正文取 caseName/计数/triggerType，wire 无 ISO 归一
 * 面）；不加 creatorMemberId（R110——triggerType 显示级区分，调度触发时
 * 触发者即创建者，语义无信息增量）。 */
export interface UitestRunFinishedPayload {
  /** TestRun 台账行 id（uuid 字符串——桌面 runId 去重键，R105） */
  runId: string;
  centralCaseId: string;
  /** 中心用例名（通知标题数据源，R105） */
  caseName: string;
  status: "passed" | "failed" | "error";
  stepTotal: number;
  stepPassed: number;
  stepFailed: number;
  triggerType: "manual" | "schedule";
  /** 触发者 memberId（调度触发时=调度创建者，R110） */
  triggeredByMemberId: string;
  /** schedule 触发时=回归调度（automationTask.id）——schedule 粒度关注
   *  的匹配键；manual 不携带 */
  scheduleTaskId?: number;
  /** server 侧算好的受众成员 id 集（触发者 ∪ 调度创建者 ∪ 双粒度关注者
   *  去重并按 R102 筛；吊销成员遗留关注行的幽灵 id 不滤——广播+self-match
   *  语义下自然不命中在线成员） */
  audienceMemberIds: string[];
}

/** hooks.notice 载荷（HK 批 3 R81）：kind 决定其余字段——pending 带 count，
 *  systemMessage 带 message 与可选 sessionId */
export interface HooksNoticePayload {
  kind: "pending" | "systemMessage";
  count?: number;
  message?: string;
  sessionId?: number;
}

/**
 * 桥工具执行结果（TB-T3 上提单份，spec §2.2）：控制端桌面执行完经
 * POST tool/respond 回传的 result 载荷（请求侧对应 ToolRequestPayload——
 * tool.request 事件出、tool/respond 端点入，同为桥 wire 契约）。
 * ok=true 携模型可见 output（软失败走 ok:false.error 裸文案，由服务端
 * fail→toolResultText 补「错误: 」前缀）；
 * ok=false 携 error（控制端拒绝/审批超时/执行失败文案由控制端定义——
 * server 侧转「错误:」前缀回喂模型）。
 */
export type BridgeToolResult =
  { ok: true; output: string } | { ok: false; error: string };

/** 控制端事件全量（= FaceEvent ∪ 连接级合成 server.connected ∪ 无头端
 * 编排/桥/uitest/hook 通知事件） */
export type ServerEvent =
  | {
      type: "server.connected";
      payload: {
        instanceId: string;
        capabilities: string[];
        /** 协议版本（批3B）：与 /info 同源；缺省 = 老被控端（不告警） */
        protocolVersion?: number;
        /** 团队密钥降级态（AR-T4）：与 /info 同源；缺省 = 老被控端未上报
         *  或探测失败（不告警——与 protocolVersion 缺省口径同）。source
         *  五形态语义单源在 server vault-key（env/env-invalid/stored/
         *  stored-corrupt/unconfigured），此处宽松 string（跨端演进不
         *  炸）；消费面只看 degraded（UI 警示条开关） */
        teamVaultKey?: { source: string; degraded: boolean };
      };
    }
  | FaceEvent
  | { type: "graph.run.updated"; payload: GraphRunUpdatedPayload }
  | { type: "automation.changed"; payload: AutomationChangedPayload }
  | { type: "graph.changed"; payload: GraphChangedPayload }
  | { type: "tool.request"; payload: ToolRequestPayload }
  | { type: "uitestRun.finished"; payload: UitestRunFinishedPayload }
  /** 生命周期 hook 提示（HK 批 3 R81）：pending = 有待审阅的 hook（count =
   *  当前待审阅数）；systemMessage = 给用户看的说明（Stop 续跑上限、continue:
   *  false 的理由）。无头端 HookService 产出，控制端 Hook 页 / toast 消费 */
  | {
      type: "hooks.notice";
      payload: HooksNoticePayload;
    };

/** graph.changed 事件载荷（orchestration 路由化批 2026-11-10）：图定义
 * 级变更信号——无头端写面（graph 模块端点 + workflow_write 对话工具）
 * create/update/delete 成功后发布，控制端编排页据此失效重拉。与
 * automation.changed 同为「刷新信号非状态镜像」语义：graphId 必带，
 * 字段级差异不携带——消费端一律以重拉列表为准（多端并发写时以库为准，
 * 事件只做触达） */
export interface GraphChangedPayload {
  graphId: number;
}

/** 能力清单（无头端面，spec §3.1+§4.2：tianshu-server /info 与 relay
 * register 报此值；GA-T6 增 graph——编排/自动化/webhook/定时归并单一
 * 能力域，控制端据此渲染编排区；FA-T1 增 files——文件三端点
 * （list/read/uploadImage），控制端 caps.files 据此开文件面；
 * library 批增 library——资料库十七端点管理面（list/tree/search/recent/
 * favorites/新建/链接/重命名/移动/删除/收藏/读/读图/写内容），无头端
 * LibraryModule 全量实现，连接 capability 三上报点（info/event/relay）
 * 同引本常量自动携带；一线团队鉴权批（2026-11-28）增 team——团队面
 * team/* 通道全集（claim-owner/join/info/members/activity/invites 及
 * revoke/rename 写径），控制端据此渲染团队管理面；uitest 四期二线
 * 中心用例库批（2026-11-28）增 caseLibrary——中心共享用例库
 * case-library/* 通道全集（发布/拉取/团队 CRUD/版本回滚/软租约），
 * 控制端据此渲染用例库页「团队」tab；uitest 四期四线团队凭据 vault 批
 * （2026-11-29）增 teamVault——团队凭据 vault/* 通道全集（元数据五直通
 * + blob 二编排直调），控制端据此渲染凭据管理区（R76）；uitest 四期三线
 * server 执行批（2026-11-29）增 uitestRun——中心用例库 uitest-run/*
 * 通道全集（调度五段/运行四段），控制端据此渲染团队 tab「调度」「运行」
 * 两区（R92/R96）；HK 批 3（2026-12-20）增 hooks——hooks/* 审阅四段
 * （全 owner 专属，R76），控制端据此渲染设置页远程态；工作流团队共享批
 * （2026-12-28）增 graphLibrary——graph-library/* 九段（发布/同步/拉取/
 * 删除/版本链与回滚——2026-12-30 移动端接入批加 pull；级联解析与密钥
 * 检测在桌面主进程），控制端据此渲染工作流库团队面 */
export const CAPABILITIES = [
  "chat",
  "provider",
  "graph",
  "runSessions",
  "files",
  "library",
  // MO 批（2026-10-27）：monitor/stats 只读聚合面——事件两表+三处埋点
  // （chat-runner/graph-executor/automation-runner）+端点已落；连接
  // capability 三上报点同引本常量自动携带
  "monitor",
  // 一线团队鉴权批（2026-11-28）：team/* 通道全集（R52/R53/R59/R60）——
  // 成员管理/邀请码/活动流，三上报点 [...] 单源自动携带
  "team",
  // uitest 四期二线中心用例库批（2026-11-28）：case-library/* 通道全集
  // （R61–R71）——发布/拉取/团队 CRUD（乐观锁）/版本回滚/软租约，三上报
  // 点 [...] 单源自动携带
  "caseLibrary",
  // uitest 四期四线团队凭据 vault 批（2026-11-29）：vault/* 通道全集
  // （R74–R85）——元数据五直通（list/rollback/restore/delete/rename）+
  // blob 二服务端点（upload/get——desktop 仅主进程编排 transport 直调，
  // R77/R82），三上报点 [...] 单源自动携带
  "teamVault",
  // uitest 四期三线 server 执行批（2026-11-29）：uitest-run/* 通道全集
  // （R92–R100）——调度五段（scheduleCreate member 可建/delete/toggle/
  // runNow 创建者或 owner）+ 运行四段（caseRun 单用例立即跑/runList/
  // runGet/runArtifact 图像读——数据根相对路径白名单 R94），三上报点
  // [...] 单源自动携带
  "uitestRun",
  // HK 批 3（2026-12-20）：hooks/* 四段（无头端专属生命周期 hook 审阅面——
  // 桌面被控面走本地 IPC 不报；控制端设置页远程态据此渲染，四端点全 owner
  // 专属，R76），三上报点（info / event / relay）单源自动携带
  "hooks",
  // 工作流团队共享批（2026-12-28）：graph-library/* 九段（发布/同步/拉取/
  // 删除/版本链与回滚——2026-12-30 移动端接入批加 pull；级联解析与密钥
  // 检测在桌面主进程），三上报点（info / event / relay）单源自动携带
  "graphLibrary",
] as const;

/** 按运行时 core 实况上报的能力项（FG 批，混版本能力门控，台账 P2-9）：
 *  **不在上方静态清单里**。uitestFrames——本机执行核心认得步骤的 frames
 *  （frame 定位）；旧 core 或陈旧的 core dist 会把 frames 静默剥掉、步骤
 *  落到主 frame，可能假绿。无头端三上报点（/info、server.connected、
 *  relay register）经同一个 reportedCapabilities() 在本机 core 认得时才
 *  追加；桌面发布口与团队面据它门控带 frames 的用例。 */
export const UITEST_FRAMES_CAPABILITY = "uitestFrames" as const;

/** 被控桌面端能力（spec §6.1：mirror server-face 报此值——桌面端被控面
 * 无 graph/automation 端点（远程编排属无头端专属），勿与 CAPABILITIES
 * 混用；RC-T1 收编时二者同引用，GA-T6 拆分——桌面端保持 chat+provider，
 * 老断言（FACE_CAPABILITIES 与包常量同引用）改为与本常量同引用；
 * UD-T1 增 ui-drive：桌面被控端专属 UI 驱动三端点（ui/openSession|
 * notify|openRoute），无头端不报——与 graph 相反方向，协商语义双向覆盖；
 * FA-T2 增 files：文件三端点双侧同构（桌面被控面读写本机数据根）；
 * MCP 批增 mcp：连接器管理面（mcp/query|setEnabled——列表+启停，
 * 增删改引导桌面端）仅桌面被控端（mcpServer 表在此，无头端无 MCP
 * 概念不实现不报）；
 * A5 增 library：资料库读面+元数据写面（list/tree/search/recent/
 * favorites/新建/重命名/移动/删除/收藏/预览读）仅桌面被控端——无头端
 * 有表但管理写面全缺另批（同 A6 monitor 先例）；
 * A7 增 project：项目域读面+计划/资产写面（23 段）仅桌面被控端——无头端
 * 仅 Project/PlanItem 两表（AI 工具用），member/binding/view/attachment
 * 四表与模块全缺另批；
 * A2/A3/A4 增 skillhub：技能市场面走桌面被控端 SkillHubClient（宿主侧
 * 下载 zip 落盘，手机零流量）——无头端无 SkillHub 概念不报 */
export const DESKTOP_CAPABILITIES = [
  "chat",
  "provider",
  "ui-drive",
  "files",
  "mcp",
  "monitor", // A6 监控读面
  "library", // A5 资料库批
  "project", // A7 项目批
  "skillhub", // A3 技能市场批（宿主侧安装）
  // 移动端 CRUD 批（2026-10-27）：桌面 face 透出 automation 五段 +
  // graph/query 只读（选图面）——GA-T6「远程编排属无头端专属」的
  // automation 半边推翻；graph 能力仍不报（Graphs 段/图运行遥控
  // graph/run 等仍无头端专属，控制端按本能力字独立判定 automation 面）
  "automation",
  // 记忆进化批（2026-10-27）：memory 五端点（读写面+AI 操作）——桌面
  // 被控面专属（option 表存储+每晚调度在此），无头端不报
  "memory",
  // 备份面批（2026-10-27）：backup 三端点（遥控桌面备份客户端：触发/
  // 列表/删除代理）——桌面被控面专属，无头端不报（它是存储端）
  "backup",
] as const;

/** 协议版本（批3B，design §5 项9）：控制端/被控端协商基线。被控端
 * /info 与 server.connected 首帧上报 protocolVersion；控制端低于本值给
 * 「建议升级」提示而非静默降级；缺省 = 老被控端未上报（增量兼容，不
 * 告警）。语义变更（端点载荷/事件语义分叉）时 +1——纯新增能力走
 * capabilities 数组，不动本值 */
export const PROTOCOL_VERSION = 1;

/** /info 端点结果形状（双侧被控端同构；username 为身份面增补——token
 * 是实例级非用户级，被控数据面实际归属的用户名单独透出：桌面 face =
 * user 表最新用户（resolveUserId 语义）、无头端 = 伴生用户 userId=1；
 * 旧被控端/伴生用户未建行时缺省或 null——控制端按未知显示） */
export interface RemoteInstanceInfo {
  name: string;
  version: string;
  instanceId: string;
  capabilities: string[];
  username?: string | null;
  /** 协议版本（批3B）：与 PROTOCOL_VERSION 协商；缺省 = 老被控端未
   * 上报（控制端不告警，增量兼容） */
  protocolVersion?: number;
}

/**
 * 逻辑端点路径表（spec §3.1；值为无前导斜杠形态——与被控面 handleRoute
 * 的归一口径一致：HTTP "/session/query" 与 relay 帧 "session/query" 等
 * 价，直连 HTTP 实际请求由 transport 拼接 "/" 前缀与 base）。
 * 双端面合并表：provider/graph/automation/webhook 由 tianshu-server 提供
 * （mirror 被控面暂未实现该组端点）；ui/* 三段为桌面被控端专属（UD-T1，
 * 无头端不实现——capability 不报即控制端不可达，直连调用返回 404）；
 * webhook 两段带路径参数占位（POST 触发 / GET 任务状态，外部系统语义，
 * bearer 非业务 token）。graph 五段 + automation 四段为 GA-T6/T8 落地
 * 端点的补录（终审 Minor 5 清账）。tool 一段（TB）为无头端工具桥应答
 * 回传入口（POST tool/respond，与 ui/* 相反方向的无头端专属面——TB 终审
 * Minor 补录；值以 server tool.controller 实际路由为准）。
 */
export const ENDPOINTS = {
  info: "info",
  session: {
    create: "session/create",
    query: "session/query",
    getById: "session/getById",
    delete: "session/delete",
    update: "session/update",
    send: "session/send",
    regenerate: "session/regenerate",
    editAndResend: "session/editAndResend",
    abort: "session/abort",
    accessMode: "session/accessMode",
    usage: "session/usage",
    approve: "session/approve",
    // A2 批 Task 6（A1 deferred 清偿）：被控面待审清单透出——重启恢复的
    // 挂起审批行（响应 SessionStatusResult）。无头端自审批消费批 Task 3
    // （2026-11-29）起实现同形端点（desktop server-face 专属口径随之退役
    // ——旧端按接口不存在 404，控制端空清单降级）
    status: "session/status",
    // P1 未读角标批：已读游标单调推进（响应 SessionReadResult）
    read: "session/read",
    // 中断轮恢复公开面（resumeTurn 远程化批 Task 2，2026-11-30）：SSE 续跑
    // 流——对齐 session/send 形态（202 受理，chunk 经 message.chunk 透传，
    // 错误走 session.error 事件面）；归属门+archivedAt 门先行 4040
    resumeTurn: "session/resumeTurn",
    // A9 会话内工具批：compact 异步语义（202 受理后台执行，完成后
    // session.updated 事件刷新）；polish 同步 30s 超时（桌面 chat:polish
    // 同款 AbortSignal.timeout(30_000)）
    compact: "session/compact",
    polish: "session/polish",
    /** AI 交接摘要（#15 转办批，桌面被控端专属）：同步返回摘要文本——
     *  LLM 调用耗时，控制端需放宽超时（对齐桌面 Loading 语义） */
    handoverSummary: "session/handoverSummary",
  },
  provider: {
    query: "provider/query",
    save: "provider/save",
    delete: "provider/delete",
    test: "provider/test",
    fetchModels: "provider/fetchModels",
  },
  // A2 专家批（5 段新增，桌面被控面专属）：detail 归属校验全量透出；
  // save 单条 upsert 三态；marketList 概要无 systemPrompt，marketDetail
  // 按 slug 取单条全文（数据收编 @tianshu/core expert-market）
  assistant: {
    query: "assistant/query",
    detail: "assistant/detail",
    save: "assistant/save",
    delete: "assistant/delete",
    marketList: "assistant/marketList",
    marketDetail: "assistant/marketDetail",
    // A2 尾导入导出批：export 归属校验产 JSON 文本（builtin 同样可导——
    // 内容是用户可见的）；import 解析校验新建（重名 dedupeName 后缀）
    export: "assistant/export",
    import: "assistant/import",
  },
  // A8 工作空间管理批：create/update/delete 写面双端同批（无 bindDirectory
  // ——绑定目录留桌面端，spec §1.4）
  workspace: {
    query: "workspace/query",
    create: "workspace/create",
    update: "workspace/update",
    delete: "workspace/delete",
  },
  files: {
    list: "files/list",
    read: "files/read",
    uploadImage: "files/uploadImage",
  },
  // A3 技能批：setScenarios 场景打标 / uninstall 卸载（builtin 拒）；
  // skillhub 四段为市场面（宿主侧 SkillHubClient 转发，zip 不过手机）；
  // A3 尾：installUpload base64 zip 直装（≤3MB）/ stats 事件表聚合统计
  skills: {
    query: "skills/query",
    read: "skills/read",
    setEnabled: "skills/setEnabled",
    setScenarios: "skills/setScenarios",
    uninstall: "skills/uninstall",
    installUpload: "skills/installUpload",
    stats: "skills/stats",
  },
  // detail 批（2026-10-27）：hub /api/v1/skills/{slug} 详情透传——正文/
  //  统计/作者/安全归一，移动端详情页增广区消费
  skillhub: {
    list: "skillhub/list",
    top: "skillhub/top",
    categories: "skillhub/categories",
    install: "skillhub/install",
    detail: "skillhub/detail",
  },
  // A4 MCP 批：statuses 运行态透出 / save HTTP-only upsert（headers 掩码
  // 三态）/ delete / reconnect；detail 读面供编辑表单取数（stdio 仅摘要）
  mcp: {
    query: "mcp/query",
    setEnabled: "mcp/setEnabled",
    statuses: "mcp/statuses",
    save: "mcp/save",
    delete: "mcp/delete",
    reconnect: "mcp/reconnect",
    detail: "mcp/detail",
  },
  // A6：只读聚合面
  monitor: {
    stats: "monitor/stats",
  },
  // A5 资料库批：读面 + 元数据写面（桌面被控面专属）；read/readImage
  // 按 id 取内容——服务端校验归属后解析磁盘路径，DTO 不携带本机路径；
  // writeContent 为资料库编辑批新增内容写面（全量覆写，最后写赢）
  library: {
    list: "library/list",
    tree: "library/tree",
    search: "library/search",
    listRecent: "library/listRecent",
    listFavorites: "library/listFavorites",
    createFolder: "library/createFolder",
    createFile: "library/createFile",
    addLink: "library/addLink",
    rename: "library/rename",
    move: "library/move",
    delete: "library/delete",
    subtreeCount: "library/subtreeCount",
    toggleFavorite: "library/toggleFavorite",
    markViewed: "library/markViewed",
    read: "library/read",
    readImage: "library/readImage",
    // 资料库编辑批（spec 2026-10-26）：文本内容覆写——全量覆盖写，
    // ≤512KiB 对齐 read 口径；回传刷新 DTO（size/updatedAt）
    writeContent: "library/writeContent",
    // 资料库上传批（spec 2026-10-26）：移动端二进制入库——base64 原始
    // ≤3MB（skills installUpload 口径，relay 单帧 4MiB 余量）；落盘
    // {libraryDir}/{id}/{name}，fileType/mime 经扩展名分类表推断
    uploadFile: "library/uploadFile",
    // 流式读（2026-12-02 补收编——server 端点早已在，协议曾缺席致遥控
    // 侧消费方手写字符串）：SSE 分块直读，下载大文件不经 JSON base64
    stream: "library/stream",
  },
  image: "image",
  // A10 审批记忆批：记忆管理五段双端同批（remembered=toolPermission 表
  // 读删；full=会话级运行态列表/清空）——permission 不在 sdk-contract
  // 自动覆盖组，无头端侧显式入册
  permission: {
    listRemembered: "permission/listRemembered",
    revokeRemembered: "permission/revokeRemembered",
    revokeAllRemembered: "permission/revokeAllRemembered",
    listFullGrants: "permission/listFullGrants",
    revokeAllFull: "permission/revokeAllFull",
  },
  // A7 项目批（28 段，桌面被控面专属）：project 六段 / planItem 十段 /
  // planView 五段（含懒播种语义；写面四段 2026-11-05 批）/ projectAsset
  // 七段（readImage 服务端解析资产根，不泄物理布局；upload 为 base64
  // 单文件写面——3MB 解码后字节计，对齐 library uploadFile 口径）；
  // 文本预览复用 files/list|read
  project: {
    query: "project/query",
    getDetail: "project/getDetail",
    create: "project/create",
    update: "project/update",
    delete: "project/delete",
    listMembers: "project/listMembers",
    /** 能力挂载全量覆盖（items 为替换后全集；仅 owner——repo 内聚校验） */
    setBindings: "project/setBindings",
  },
  planItem: {
    list: "planItem/list",
    listMine: "planItem/listMine",
    create: "planItem/create",
    update: "planItem/update",
    delete: "planItem/delete",
    move: "planItem/move",
    fieldsList: "planItem/fieldsList",
    /** 字段定义全量替换（消失字段名同步清理行内值——repo 内聚）；可见性
     *  校验在 repo（成员可编辑，同桌面 IPC 语义） */
    fieldsSave: "planItem/fieldsSave",
    attachmentList: "planItem/attachmentList",
    attachmentCreate: "planItem/attachmentCreate",
    attachmentDelete: "planItem/attachmentDelete",
  },
  planView: {
    list: "planView/list",
    /** 创建视图（type 五型枚举校验；重名自动 (n) 后缀在服务端）；返回
     *  PlanViewRecordDto */
    create: "planView/create",
    /** 局部更新（name/type/groupBy/filterJson/sortJson 传啥改啥） */
    update: "planView/update",
    /** 删除（最后一个拒删 PLAN_VIEW_LAST_ONE） */
    delete: "planView/delete",
    /** Tab 顺序批量更新 */
    reorder: "planView/reorder",
  },
  projectAsset: {
    list: "projectAsset/list",
    createFolder: "projectAsset/createFolder",
    rename: "projectAsset/rename",
    delete: "projectAsset/delete",
    storage: "projectAsset/storage",
    readImage: "projectAsset/readImage",
    /** 载荷 { projectId, parentPath, name, base64 }（parentPath 同 createFolder
     *  口径 "/" 拼接，缺省根层）；返回服务端去重后的落盘名 */
    upload: "projectAsset/upload",
  },
  ui: {
    openSession: "ui/openSession",
    notify: "ui/notify",
    openRoute: "ui/openRoute",
  },
  graph: {
    query: "graph/query",
    save: "graph/save",
    delete: "graph/delete",
    run: "graph/run",
    runAbort: "graph/runAbort",
    // 失败 run 断点续跑（A1 批 Task 3）：202 受理回新 runId——saver 在座
    // 自断点重入（thread 重入、attempt+1），降级态退化全新执行
    runResume: "graph/runResume",
    // orchestration 路由化批（2026-11-10）：控制端编排页 toggle 通道的
    // 远端等价（无乐观锁轻量 update；成功后 server 发 graph.changed）
    toggle: "graph/toggle",
  },
  automation: {
    query: "automation/query",
    save: "automation/save",
    delete: "automation/delete",
    runNow: "automation/runNow",
    runGroups: "automation/runGroups",
    runById: "automation/runById",
    ensureRunSession: "automation/ensureRunSession",
    // 移动端 CRUD+运行历史批：分页运行历史（page/taskId?/status? 下推
    // 筛选；载荷 AutomationRunRecord 剔 graphTrace 精简面）
    runPage: "automation/runPage",
    // 移动端执行详情批：runId 查节点级执行详情（载荷
    // AutomationRunNodeRecord[]，graphRunNode 表透传；图 run 专有，
    // prompt run 恒空数组）
    runNodes: "automation/runNodes",
    // automation/library 路由化批（2026-11-10）：健康度总览原始行集——
    // since（ISO）起的精简 run 行 + error 任务行；「今日」/趋势日键取
    // 设备时区，聚合在客户端 computeStats（@tianshu/core 单源）完成，
    // 端点不做时区假设
    stats: "automation/stats",
    // trace 导出（2026-12-02 补收编——server 端点 C2 批 Task 4 落地，
    // 协议曾缺席）：OTel span 树 JSON 下载，与 desktop 本地通道
    // orchestration:exportTrace 同源（@tianshu/core otel-export）
    exportTrace: "automation/exportTrace",
    // 任务启停（2026-12-02 P2-4 补端点——graph/toggle 同构；取代控制端
    // 「拉全量列表→翻转 enabled→save 全量回传」三跳编舞；重新启用含
    // 恢复语义：status 回 active + 清 statusNote）
    toggle: "automation/toggle",
  },
  tool: {
    respond: "tool/respond",
  },
  // webhook 触发两段（外部系统语义，token 路径参数占位）：POST 触发 +
  // GET 任务状态查询（tianshu-server webhook.controller / mirror
  // webhook-server.ts 双端同构路由）；管理三段（WH 批 2026-10-27）：
  // 开启（重开换 token）/ 关闭 / 查询回显——业务语义受 TIANSHU_TOKEN
  // 守卫，逻辑路径带 graph/webhook/ 前缀避开 `/webhook/` 触发面守卫
  // 豁免前缀（token.guard 终审 F1）：管理面含 fullAccess 全权开关，
  // 落豁免前缀即匿名可达，安全裁定不可
  webhook: {
    trigger: "webhook/:token",
    jobStatus: "webhook/:token/jobs/:id",
    enable: "graph/webhook/enable",
    disable: "graph/webhook/disable",
    status: "graph/webhook/status",
  },
  // 备份面批（2026-10-27）：桌面被控面专属三端点——遥控桌面备份客户端
  // （打包上传它所配 direct 连接的无头端）；恢复不做；无头端自身的
  // /backup/* 托管面（claim/clients/invites/chunk/commit/download 等，随
  // 备份存储批增量）是存储服务面（BACKUP_TOKEN 守卫），按裁定不进本表
  // ——消费方 backup-client.ts 直连，sdk-contract 反向对照以豁免清单对齐
  backup: {
    list: "backup/list",
    create: "backup/create",
    delete: "backup/delete",
  },
  // 记忆进化批（2026-10-27）：桌面被控面专属五端点——记忆数据（option
  // 表）与每晚整理调度在桌面端，无头端不实现不报
  memory: {
    get: "memory/get",
    saveConfig: "memory/saveConfig",
    saveProfile: "memory/saveProfile",
    applyInstruction: "memory/applyInstruction",
    compile: "memory/compile",
  },
  // AR 批（2026-10-27）：本地产物三端点——桌面被控面专属（artifact 表
  // 只在桌面端；无头端不实现不报，移动端首 404 隐藏视图）
  artifact: {
    list: "artifact/list",
    toggleFavorite: "artifact/toggleFavorite",
    read: "artifact/read",
  },
  // 一线团队鉴权批（2026-11-28 T5）：team/* 九端点（无头端专属——桌面
  // 被控面无成员概念不实现不报；控制端 remoteHandler/remoteGetHandler
  // 引本常量，键漂移编译期红）。路径以 tianshu-server team.controller
  // 实际路由为准；GET 读面三段（info/members/activity）+ 写面 POST 六段
  team: {
    claimOwner: "team/claim-owner",
    join: "team/join",
    info: "team/info",
    members: "team/members",
    activity: "team/activity",
    invites: "team/invites",
    inviteRevoke: "team/invites/revoke",
    memberRevoke: "team/members/revoke",
    memberRename: "team/members/rename",
  },
  // uitest 四期二线中心用例库批（2026-11-28 T2）：case-library/* 十一段
  // （无头端专属团队用例库——桌面被控面无此概念不实现不报；控制端 T4
  // wire 消费，键漂移编译期红）。路径以 tianshu-server
  // case-library.controller 实际路由为准；GET 读面三段（list/get/
  // versions）+ 写面 POST 八段。无 pull 键——casePull 的 server 面=get
  // 端点（不另设通道）；leaseHeartbeat/leaseRelease 为 lease 子路径
  caseLibrary: {
    publish: "case-library/publish",
    list: "case-library/list",
    get: "case-library/get",
    create: "case-library/create",
    update: "case-library/update",
    delete: "case-library/delete",
    versions: "case-library/versions",
    rollback: "case-library/rollback",
    lease: "case-library/lease",
    leaseHeartbeat: "case-library/lease/heartbeat",
    leaseRelease: "case-library/lease/release",
  },
  // uitest 四期四线团队凭据 vault 批（2026-11-29 T2）：vault/* 七段（无头
  // 端专属团队凭据库——桌面被控面无此概念不实现不报；控制端 T3 wire 消费，
  // 键漂移编译期红）。路径以 tianshu-server vault.controller 实际路由为准；
  // GET 读面二段（list/get）+ 写面 POST 五段。upload/get 为 blob 面服务
  // 端点（R77/R82）——desktop 仅主进程编排 transport 直调，不注册渲染层
  // 通道（T3 wire 反断言钉）；delete=软删（restore 恢复），键名照
  // ENDPOINTS.caseLibrary.delete 先例（service 面 softDelete）
  vault: {
    list: "vault/list",
    upload: "vault/upload",
    get: "vault/get",
    rollback: "vault/rollback",
    restore: "vault/restore",
    delete: "vault/delete",
    rename: "vault/rename",
  },
  // uitest 四期三线 server 执行批（2026-11-29 T3）：uitest-run/* 九段（无头
  // 端专属团队运行面——桌面被控面无此概念不实现不报；控制端 T5 wire 消费，
  // 键漂移编译期红）。路径以 tianshu-server uitest-run.controller 实际路由
  // 为准；GET 读面四段（scheduleList/runList/runGet/runArtifact——
  // runArtifact 数据根相对路径白名单 R94）+ 写面 POST 五段。scheduleCreate
  // member 可建（R89）；scheduleDelete/scheduleToggle/scheduleRunNow=
  // 创建者或 owner；caseRun member 可（受理 202 语义——单用例立即跑，
  // R100）。四期五线通知关注批（2026-11-30 T2）扩 follow 两段：followToggle
  // member 可（幂等切换 R106）/followList 本人行读面——控制器在
  // follow.controller.ts（同 uitest-run 前缀异路由），capability 沿
  // uitestRun 不新开（通知是执行面伴生，R105）。工程版批 5（2026-12-09
  // EN13 trace 轻量版）扩 runTraceRead：run 终态 trace.json 读面（固定
  // 文件名零路径参数——runArtifact mime 表仅五图片扩展名故独立端点；旧
  // run 无档 {trace:null} 非 404），capability 沿 uitestRun 不新开
  // 工程版批 6（2026-12-09 EN15 flake 聚合）扩 flakeSummary：用例列表
  // 抖动率聚合读面（POST 带体——centralCaseIds 批量入参超 GET query 舒展
  // 面；近 10 次终态 flaky/flakeRate，centralCaseId 键控 + retryCount
  // 附带），capability 沿 uitestRun 不新开（照 runTraceRead 先例）
  uitestRun: {
    scheduleCreate: "uitest-run/schedule-create",
    scheduleList: "uitest-run/schedule-list",
    scheduleDelete: "uitest-run/schedule-delete",
    scheduleToggle: "uitest-run/schedule-toggle",
    scheduleRunNow: "uitest-run/schedule-run-now",
    caseRun: "uitest-run/case-run",
    runList: "uitest-run/run-list",
    runGet: "uitest-run/run-get",
    runArtifact: "uitest-run/run-artifact",
    followToggle: "uitest-run/follow-toggle",
    followList: "uitest-run/follow-list",
    runTraceRead: "uitest-run/run-trace-read",
    flakeSummary: "uitest-run/flake-summary",
  },
  // HK 批 3（2026-12-20 T6）：hooks/* 四段（无头端专属团队审阅面——桌面被控
  // 面无此概念不实现不报；控制端 T7 wire 消费，键漂移编译期红）。路径以
  // tianshu-server hooks.controller 实际路由为准；四段全 owner 专属（R76）：
  // list 未选工作空间只看用户级配置；approve / reject 是审阅的唯一写入面
  // （带操作者审计 hookApprove / hookReject）；recent-runs 读进程内缓冲
  hooks: {
    list: "hooks/list",
    approve: "hooks/approve",
    reject: "hooks/reject",
    recentRuns: "hooks/recent-runs",
  },
  // 工作流团队共享批（2026-12-28 T2）：graph-library/* 九段（无头端专属
  // 团队工作流库——桌面被控面无此概念不实现不报；控制端编排口 wire 消费，
  // 键漂移编译期红）。路径以 tianshu-server graph-library.controller 实际
  // 路由为准；GET 读面四段（list/get/versions/versionGet）+ 写面 POST
  // 五段（publish 批量发布/sync 单图同步/delete/rollback 带乐观锁/pull
  // 拉取编排——2026-12-30 移动端接入批）。
  // 级联解析（refs 重写）与内嵌密钥检测在桌面主进程编排口（设计 §6.2——
  // publish refs 恰 clientKey 或 refCentralId 其一），通道名常量不设
  // （R-P18：协议无通道名层，桌面 ipc.ts 字面量即基准）
  graphLibrary: {
    list: "graph-library/list",
    get: "graph-library/get",
    publish: "graph-library/publish",
    sync: "graph-library/sync",
    delete: "graph-library/delete",
    versions: "graph-library/versions",
    versionGet: "graph-library/version-get",
    rollback: "graph-library/rollback",
    // 无头端拉取编排（2026-12-30 移动端接入批）：移动端遥控无头端从中心库
    // 拉取落地到无头端自己的图库——桌面拉取仍是主进程本地编排（落桌面本地
    // 库），两边编排宿主不同、纯函数单份在 @tianshu/core/graph-team-library
    pull: "graph-library/pull",
  },
} as const;

/** 工作流团队共享批（2026-12-28，设计
 * 2026-12-28-graph-team-library-design.md §5.2/§6）：graph-library/*
 * 九段载荷类型（2026-12-30 移动端接入批加 pull；前八段 server controller
 * 与桌面编排口共同消费，pull 段由无头端与移动端消费——桌面走自己的
 * orchestration:graphLibraryPull、不碰 graph-library/pull；名字逐字
 * 固定）。refs 带 nodeId——引用边挂在图内引用节点（subflow/iterate）
 * 上，指向目标中心图 */

/** refsJson 解析后的形状：nodeId 是本图内引用节点（subflow/iterate）的
 * 节点 id */
export interface GraphLibraryStoredRef {
  nodeId: string;
  refCentralId: string;
  refName: string;
}

/** 发布载荷的引用边：clientKey 与 refCentralId 恰其一——批内新建的用
 * clientKey（发布方本地 id 字符串），已在中心的用 refCentralId（设计
 * §6.2.4） */
export interface GraphLibraryPublishRef {
  nodeId: string;
  refName: string;
  clientKey?: string;
  refCentralId?: string;
}

/** 发布批内单项：clientKey 是发布方本地工作流的临时键（回包按它对号） */
export interface GraphLibraryPublishEntry {
  clientKey: string;
  name: string;
  description: string | null;
  graphJson: string;
  refs: GraphLibraryPublishRef[];
}

/** graph-library/publish 载荷：一次可发布多份（级联子图随批同发） */
export interface GraphLibraryPublishPayload {
  entries: GraphLibraryPublishEntry[];
}

/** 发布回包单项：centralId 为中心图 id、version 为落库版本（后续
 * sync/rollback 的乐观锁基准） */
export interface GraphLibraryPublishItem {
  clientKey: string;
  centralId: string;
  version: number;
}

/** graph-library/publish 回包 */
export interface GraphLibraryPublishResult {
  items: GraphLibraryPublishItem[];
}

/** graph-library/sync 载荷：单图镜像上行（baseVersion 乐观锁；refs 已是
 * StoredRef 形状——同步只认已在中心的目标）；force 越过他人改动覆盖 */
export interface GraphLibrarySyncPayload {
  centralId: string;
  baseVersion: number;
  name: string;
  description: string | null;
  graphJson: string;
  refs: GraphLibraryStoredRef[];
  force?: boolean;
}

/** 列表行（不含 graphJson）；时间字段是线上 ISO 字符串 */
export interface GraphLibraryEntry {
  id: string;
  name: string;
  description: string | null;
  tagsJson: string | null;
  refsJson: string;
  version: number;
  createdBy: string;
  lastModifiedBy: string;
  lastModifiedAt: string;
}

/** graph-library/get 回包：列表行 + 整份图 */
export interface GraphLibraryDetail extends GraphLibraryEntry {
  graphJson: string;
}

/** 版本链行（graph-library/versions 读面） */
export interface GraphLibraryVersionRow {
  version: number;
  name: string;
  modifiedBy: string;
  modifiedAt: string;
}

/** graph-library/version-get 回包：单版详情（回滚预览/两版对照的读取面） */
export interface GraphLibraryVersionDetail {
  version: number;
  name: string;
  description: string | null;
  graphJson: string;
  refsJson: string;
  modifiedBy: string;
  modifiedAt: string;
}

/** graph-library/get 查询 */
export interface GraphLibraryGetQuery {
  id: string;
}

/** graph-library/versions 查询 */
export interface GraphLibraryVersionsQuery {
  graphId: string;
}

/** graph-library/version-get 查询 */
export interface GraphLibraryVersionGetQuery {
  graphId: string;
  version: number;
}

/** graph-library/delete 载荷（仍被引用时拒删——GRAPH_LIB_IN_USE） */
export interface GraphLibraryDeletePayload {
  id: string;
}

/** graph-library/rollback 载荷：targetVersion 回滚目标 + expectedVersion
 * 当前版本乐观锁（冲突回 GRAPH_LIB_VERSION_CONFLICT） */
export interface GraphLibraryRollbackPayload {
  graphId: string;
  targetVersion: number;
  expectedVersion: number;
}

/** graph-library 错误码全集（server controller 产出、桌面编排口消费——
 * 设计 §5.2）：冲突/占用/重名/不存在 + 闭包缺失/成环 + 子图冲突/未发布
 * 八态 */
export const GRAPH_LIB_ERROR_CODES = [
  "GRAPH_LIB_VERSION_CONFLICT",
  "GRAPH_LIB_IN_USE",
  "GRAPH_LIB_NAME_TAKEN",
  "GRAPH_LIB_NOT_FOUND",
  "GRAPH_LIB_CLOSURE_MISSING",
  "GRAPH_LIB_CLOSURE_CYCLE",
  "GRAPH_LIB_SUBGRAPH_CONFLICT",
  "GRAPH_LIB_SUBGRAPH_UNPUBLISHED",
] as const;

export type GraphLibErrorCode = (typeof GRAPH_LIB_ERROR_CODES)[number];

// ─── graph-library/pull（2026-12-30 移动端接入批）：无头端拉取编排端点。
// 桌面拉取是主进程本地编排（不落 wire）；本端点把同一套编排语义搬进无头端
// ——可预期结局一律 200 成功信封按 outcome 分臂返回（桌面编排口「可预期
// 结局是返回值、意外失败才抛」的线上形态，裁定 R-M2），HTTP 语义只留给
// 意外失败（500 / 团队面 401）与鉴权分层 ───

/** pull 载荷：confirmOverwrite 只在用户确认覆盖本机镜像未同步改动后给
 *  （桌面裁定 P-62 同语义——不给时闭包里有这种镜像 → needOverwriteConfirm
 *  臂、什么都不写） */
export interface GraphLibraryPullPayload {
  centralId: string;
  confirmOverwrite?: boolean;
}

/** 拉取落地的一行：localId 是落地方（无头端）的本地图 id */
export interface GraphLibraryPulledItem {
  localId: number;
  centralId: string;
  /** true = 无头端新建了图行；false = 已有镜像行（就地更新，或本就对齐没动） */
  created: boolean;
  /** true = 镜像本就对齐、这一行没动；false = 新建或就地更新了 */
  aligned: boolean;
}

/** 重绑清单的一项（字段语义对齐桌面编排口 GraphTeamRebindHit）：引用的
 *  本机资源 + 无头端本地是否命中（命中 ≠ 语义正确——同号可能是别的模型）；
 *  dataSource 项在无头端恒 hit=false（无 PG 凭据库，引用必缺） */
export interface GraphLibraryPullRebindHit {
  graphId: number;
  graphName: string;
  nodeName: string;
  nodeKind: string;
  kind: "model" | "provider" | "dataSource" | "localPath";
  /** 引用的本地 id（localPath 项为 null） */
  refId: number | null;
  hit: boolean;
}

/** pull 可预期的阻断：闭包缺失 / 成环 / 根条目不存在（无可 detach 的镜像） */
export type GraphLibraryPullBlockCode = Extract<
  GraphLibErrorCode,
  | "GRAPH_LIB_CLOSURE_MISSING"
  | "GRAPH_LIB_CLOSURE_CYCLE"
  | "GRAPH_LIB_NOT_FOUND"
>;

/** graph-library/pull 回包 data（outcome 判别联合）：
 *  - pulled：闭包落地完成（pulled 依赖在前、根在后）+ 重绑清单；
 *  - needOverwriteConfirm：闭包成员的本机镜像有未同步改动且没带
 *    confirmOverwrite——什么都不写，names 是这些镜像行的名字（根在前）；
 *  - detached：根条目在中心已删、无头端确有其镜像 → 已清镜像三列转回
 *    纯本地（设计 §7.4，与桌面拉取更新撞 404 同款）；
 *  - localChanged：落地途中镜像行被人改过（乐观锁竞态）——该行不落，
 *    重试按新状态再来；
 *  - blocked：闭包缺失 / 成环 / 根条目不在中心（codes 带给人看的指认）
 */
export type GraphLibraryPullResult =
  | {
      outcome: "pulled";
      pulled: GraphLibraryPulledItem[];
      rebind: GraphLibraryPullRebindHit[];
    }
  | { outcome: "needOverwriteConfirm"; names: string[] }
  | { outcome: "detached" }
  | { outcome: "localChanged" }
  | { outcome: "blocked"; code: GraphLibraryPullBlockCode; names: string[] };

/** provider/delete 载荷（批量删除，与 save upsert 数组语义对称）：
 * providerIds 删除级联清其 models；modelIds 单删模型行 */
export interface ProviderDeleteParams {
  providerIds?: number[];
  modelIds?: number[];
}

/** provider/test 结果（两端实现口径：headless 轻探 /models 连通+鉴权，
 * desktop 被面桥本地模型对话测试——形状统一 ok/message，细节差异由
 * message 承载） */
export interface ProviderTestResult {
  ok: boolean;
  message: string;
}

/** provider/fetchModels 上游拉取项（OpenAI 兼容 /models 的 id 与可选
 * 展示名；导入时勾选转 provider/save 新建模型行） */
export interface RemoteUpstreamModel {
  modelId: string;
  name?: string;
}

/** provider/fetchModels 结果（连通失败是预期结果而非异常——结构化
 * success/errorCode 语义对齐 mirror 本地 listRemote） */
export interface ProviderFetchModelsResult {
  success: boolean;
  errorCode?: string;
  message: string;
  models: RemoteUpstreamModel[];
}

/** session/regenerate 载荷（messageId 缺省=最后一条 assistant 消息；
 * 删除该消息及之后全部，原位重跑其前最近一轮 user 输入——不新增 user 行） */
export interface SessionRegenerateParams {
  sessionId: number;
  messageId?: number;
}

/** session/update 载荷（重命名+模式切换——title/mode 至少一项；title
 * trim 非空、mode ∈ agent|ask|plan） */
export interface SessionUpdateParams {
  sessionId: number;
  title?: string;
  mode?: "agent" | "ask" | "plan";
  /** 归档切换（AL 批）：true=归档（只读），false=取消归档 */
  archived?: boolean;
  /** 置顶切换（LA 批）：true=置顶（列表前置），false=取消 */
  pinned?: boolean;
  /** 绑定专家切换（PM 批：＋菜单专家子菜单写会话；null=不使用助手） */
  assistantId?: number | null;
  /** 会话当前模型切换（HD 批：本地 session:setModel 持久同语义；写前
   *  校验存在性，null=清除回退链） */
  currentModelId?: number | null;
}

/** session/editAndResend 载荷：改写该 user 消息文本并删除其后全部，
 * 原位重跑（mirror ChatService.editAndResend 同语义） */
export interface SessionEditResendParams {
  sessionId: number;
  messageId: number;
  content: string;
}

/** session/compact 载荷（A9 会话内工具批）：异步语义对齐 send 先例——
 * POST 202 受理后台执行，完成后被控端 publish session.updated（enriched
 * 口径），控制端订阅后重拉 getById 刷新压缩态；执行语义桌面 golden：
 * 清旧压缩态 → 压缩指令走普通轮 → 末条 assistant 文本回填
 * summary/compactedUpToId；中止不回填 */
export interface SessionCompactParams {
  sessionId: number;
}

/** session/polish 润色风格（桌面 PolishStyle 同三值——wire 契约单份，
 * 渲染层 PolishStyle 与之为双向可赋值 witness） */
export type SessionPolishStyle = "professional" | "concise" | "translate-en";

/** session/polish 载荷（A9 会话内工具批）：一次性非流式补全，不落库不建
 * 会话；workspaceId 缺省时按被控端默认空间解析（桌面被控端 = 用户默认
 * 工作空间，无头端 = 伴生用户最近空间）；同步 30s 超时对齐桌面
 * AbortSignal.timeout(30_000)，超时走 5000 业务错 */
export interface SessionPolishParams {
  workspaceId?: number;
  text: string;
  style: SessionPolishStyle;
}

/** session/polish 结果：改写后文本 */
export interface SessionPolishResult {
  text: string;
}

/** 会话权限模式（session/accessMode；server PermissionStore / 本地
 * ChatService 同枚举） */
export type SessionAccessMode = "default" | "full";

/** session/usage 结果（上下文用量五类拆解——本地 ContextUsageBreakdown
 * 同构；未配模型/会话缺失为 null 前端灰态）。2026-11-05 专家团可观测性批：
 * truncated/truncatedMessages（截断丢失提示，chat-core §6 项 5）与 member
 * （成员调度累计，桌面被控端专有——server 无 dispatch 恒缺席）为增量可选
 * 字段，旧端/无数据不携带 */
export interface SessionUsageBreakdown {
  system: number;
  tools: number;
  messages: number;
  mcp: number;
  skills: number;
  total: number;
  contextWindow: number | null;
  /** 下次请求组装时硬截已发生（earliest 消息被裁出窗口） */
  truncated?: boolean;
  /** 被裁出的消息条数（truncated 时 > 0） */
  truncatedMessages?: number;
  /** 本会话成员调度累计（llmCallEvent meta 行聚合——真实发生量） */
  member?: SessionMemberUsage;
  /** 记忆占用（批9 P6，2026-11-05）：个性化段（persona/画像/手动记忆/
   *  自定义指令）实际注入 token——已含于 system 项，拆解展示不加总；
   *  无个性化注入不携带（旧端向前兼容） */
  memory?: number;
}

/** 成员调度累计用量（专家团可观测性批） */
export interface SessionMemberUsage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

/** skills/query 列表项（联想候选＋启停管理子菜单；enabled=全局启停） */
export interface RemoteSkillBrief {
  name: string;
  description?: string | null;
  enabled?: boolean;
}

/** mcp/query 列表项（MCP 批——移动端连接器管理面：列表+启停，增删改
 * 引导桌面端；transport=stdio|http 形态标识，command/url 摘要展示用，
 * 敏感字段（env/headers）不外露） */
export interface RemoteMcpBrief {
  id: number;
  name: string;
  transport: string;
  command?: string | null;
  url?: string | null;
  enabled: boolean;
}

/** mcp/setEnabled 载荷（MCP 批） */
export interface McpSetEnabledParams {
  id: number;
  enabled: boolean;
}

/** workspace/query 列表项（被控端工作空间概要——单 UI 远程态侧栏分组树；
 * icon/审计字段/writeApprovedAt/projectId 不外露） */
export interface RemoteWorkspaceBrief {
  id: number;
  name: string;
  /** 绑定目录（桌面被控端显式绑定；无头端沙箱目录） */
  directoryPath?: string | null;
  /** 空间默认模型（库内行 id——模型回退链/hasModel 判定用） */
  defaultModelId?: number | null;
}

/** skills/setEnabled 载荷（＋菜单技能子菜单多选切换——server
 * skillRecord.enabled 过滤口径，禁用对模型=不存在） */
export interface SkillSetEnabledParams {
  name: string;
  enabled: boolean;
}

/** skills/read 结果（技能全文——发送前并入消息文本，本地 token 机制同构） */
export interface RemoteSkillContent {
  content: string;
}

/** assistant/query 列表项（被控端专家概要——发送时 assistantId 选用） */
export interface AssistantBrief {
  id: number;
  name: string;
  description?: string | null;
  /** 专家 icon（emoji；消息流头像列显示） */
  icon?: string | null;
  /** 提示词胶囊（≤3 条；空会话输入区上方展示，点击填草稿） */
  quickPrompts?: string[] | null;
}

/** files/read 结果（守卫读取文本——512KB 上限/NUL 二进制判定在被控端，
 *  mirror file:readWorkspaceFile 同口径） */
export interface RemoteFileContent {
  content: string;
}

/** files/uploadImage 入参（控制端 base64 上行——≤3MB 解码前，relay 单帧
 *  4MiB 余量；落被控端数据根 attachments/） */
export interface RemoteFileUploadInput {
  workspaceId?: number;
  name: string;
  base64: string;
}

/** files/uploadImage 结果（被控端数据根相对路径——sessionSend images
 *  与 ImageBlock.imagePath 消费同值，远端引擎 loadImage 回喂零适配） */
export interface RemoteFileUploadResult {
  imagePath: string;
}
