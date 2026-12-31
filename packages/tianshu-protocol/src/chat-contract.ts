/**
 * chat 线上契约类型（RC-T1 自 mirror 收编，原位改 re-export）：
 * - ChatSendParams/ChatModelParams/ChatSendImage：session/send 请求体与
 *   本机 IPC chat:send 的共用形态；
 * - ChatStreamChunk：流式增量协议（SSE message.chunk / IPC
 *   chat:stream:{sessionId} / relay event 帧三承载同构，全部 chunk 类型
 *   不过滤原样透传——title-updated 等控制型 chunk 由控制端自行识别消费）；
 * - TextBlock..MessageBlock：消息 blocks 持久化协议（message.blocks 列
 *   文本的 JSON 形态，双仓零翻译复用——tianshu-server spec §3.1）。
 * 历史出处在 mirror src-react/domains/ai/api/chat.api.ts 与
 * electron/domains/ai/chat/blocks.ts（现为 re-export 兼容层，老 import
 * 链不变）。
 */

export interface ChatModelParams {
  temperature?: number;
  topP?: number;
  maxTokens?: number;
}

/** 用户消息图片附件（绝对路径；主进程校验须在 attachments/library 数据子目录内） */
export interface ChatSendImage {
  absPath: string;
  /** FA-T3 远程图片链：控制端图片字节（粘贴/拖拽 blob 直接转存，不落
   *  控制端盘）；远程主机 send 时经 files/uploadImage 上传被控端，
   *  本地链忽略该字段（absPath 落盘链照常） */
  base64?: string;
}

export interface ChatSendParams {
  sessionId: number;
  content: string;
  modelId?: number;
  overrides?: ChatModelParams;
  /** 图片附件（多模态输入，视觉模型识别）；缺省纯文本 */
  images?: ChatSendImage[];
  /** 技能引用（skill_ref 批）：引用 ⚡技能 名单——落 SkillRefBlock 前置
   *  于 text 块（消息库不存全文，组装侧 loadSkill 展开注入）；
   *  缺省走旧 text 前缀注入形态（历史兼容） */
  skillRefs?: string[];
  /** 内容注入式文件引用（file_ref 批）：path+内容随块落库（组装侧直取
   *  展开，渲染零泄漏）；缺省走旧 text 前缀注入形态（历史兼容） */
  contentRefs?: Array<{ path: string; content: string }>;
  /** 请求级隐藏上下文（图 AI 指令/图快照）：不写入用户消息 blocks、
   *  不在会话 UI 展示；每次发送由调用方刷新。B4 批 Task 3 起注入最后
   *  一条 user 消息尾部文本块（回喂副本，前缀稳定改造——system 字节
   *  恒定供 Anthropic 前缀缓存），不再并入 system */
  systemContext?: string;
}

export type ChatStreamChunk =
  | { type: "text-delta"; text: string }
  | { type: "reasoning-delta"; text: string }
  | { type: "finish" }
  | {
      type: "error";
      errorCode: string;
      message: string;
      /**
       * 静默终态错误（quiet: true）：渲染层照常收尾流状态，但通用错误 toast
       * 不弹。带 true 的有三处——① 手动 /compact 摘要轮自己的终态错误
       * （会话压缩加固批 1，CH5：由紧随其后的 notice 说明原因；发送前自动
       * 压缩的摘要轮按 ST2 不下发自己的终态，不在此列）；② 过界之后本流抛错
       * 逃逸时补推的终态 error（清欠批 4，ST4 (b)：发起端同时收到 chunk 与
       * IPC 拒绝，只弹一次；失败终态归调用方的入口——审批恢复——不补推）；
       * ③ 本轮 finish 已扣下之后编排器异常逃逸的兜底终态（清欠批 4，桌面
       * closeHeldTurn——生产不可达）。
       * 其它回合不带，行为不变。可选字段：旧渲染层不认时照旧弹通用 toast
       * （协议向后兼容）
       */
      quiet?: boolean;
    }
  | {
      /**
       * 主进程提示（会话压缩加固批 1，CH5）：自动压缩失败 / 被停止 / 压缩
       * 无效 / 手动压缩失败时下发，走现有流式通道原样透传。消费端对未知
       * code 与未知 chunk 类型静默忽略（对端版本更新的向后兼容；移动端
       * 本就不消费）；notice 不改变流状态
       */
      type: "notice";
      /** 提示码（CHAT_NOTICE_CODES）——渲染层文案键 chat:notices.<code> */
      code: ChatNoticeCode;
      /** 提示色调：渲染层据此选 toast 的 info / warning / error */
      level: "info" | "warning" | "error";
      /** 失败原因（COMPACTION_FAILURE_REASONS）——仅失败类提示携带 */
      reason?: CompactionFailureReason;
      /** 原始错误文本——仅失败类提示携带，作详情行 */
      detail?: string;
    }
  | {
      /**
       * 过界（会话压缩战线清欠批 4，ST1）：一次发送里的一轮到头了、后面还有
       * 轮次——**非终态**，不改变流状态：发送态保持（停止键在、发送不可用）。
       * 自此终态 chunk（finish / error）的含义收紧为「这次发送结束了」：一次
       * 发送恰好一个，且总在所有 round-end 之后；过界之后必有终态（ST4）。
       * 消费端对未知 chunk 类型静默忽略（同 notice——旧控制端连新主进程只是
       * 把前后两轮并进同一个气泡，不会提前解锁）
       */
      type: "round-end";
      /** compaction = 发送前自动压缩这一轮结算完（提交或回滚之后、同一轮的
       *  notice 之前；没有摘要轮的提前收场——没有可摘要的内容 skipped / 落指令
       * 行之前被停止 aborted / 压缩轮之外抛错——同样发它；用户消息尚未落库
       * ——重取会抹掉在途的乐观消息）；
       *  continuation = Stop 续跑的非末轮返回之后、下一轮起跑之前（这一轮的
       *  assistant 行已落库） */
      reason: "compaction" | "continuation";
    }
  | { type: "title-updated"; title: string }
  | {
      type: "tool-update";
      toolCallId: string;
      toolName: string;
      args?: unknown;
      state:
        "ready" | "awaiting-approval" | "running" | "done" | "denied" | "error";
      output?: string;
    }
  | {
      type: "approval-request";
      toolCallId: string;
      toolName: string;
      argSummary: string;
    }
  | {
      /**
       * 专家团成员流式增量（A2 批 Task 2，spec 2026-11-26 裁定 4）：成员
       * agent 循环的产出渐进反馈——成员引擎 chunk 由 member-loop 包装本型
       * 经主理人流转发（成员审批链 chunk 例外：awaiting-approval /
       * approval-request 与决议后终态原样透传，供渲染层复用既有审批横幅
       * 链）；前端按 memberId#round 双键路由进流式 memberReport 卡。
       * 控制端（mobile/server-face）不消费的未知型原样透传不炸
       */
      type: "member-update";
      /** 成员 id（dispatch args.member；路由键之一） */
      memberId: string;
      /** 成员名（展示用） */
      memberName: string;
      /** 当次请求内第几次成员调度（1 起，dispatch 发起时分配；路由键之二——
       *  同成员串行两轮分卡） */
      round: number;
      /** text = 成员正文增量（渐进 content）；tool = 工具步骤行（steps 追加） */
      phase: "tool" | "text";
      text: string;
      /** 任务描述（dispatch args.task）：仅每轮成员的首个 memberUpdate 携带
       *  （running 卡头部展示，消费侧首见锁定） */
      task?: string;
      /** 成员循环收敛标记（卡态 running → done；落库 memberReport 块顶替） */
      done?: boolean;
    };

export interface TextBlock {
  type: "text";
  text: string;
  /** 这一块内容因达到输出长度上限被截断（缺席 = 没截断；旧块没有字段） */
  truncated?: boolean;
  /** 截断时生效的输出上限（tokens）；模型没设上限时缺席 */
  outputLimit?: number;
}

export interface ThinkingBlock {
  type: "thinking";
  text: string;
  /** 同 TextBlock：推理型模型把额度花在思考上、正文一个字没出的情形恰恰最需要提示 */
  truncated?: boolean;
  /** 同 TextBlock */
  outputLimit?: number;
}

export interface UsageBlock {
  type: "usage";
  input: number;
  output: number;
  /**
   * 缓存读命中 token（B4 批 Task 5，prompt caching 计量）：emitter 自
   * additional_kwargs.usage（anthropic 原始 usage 面）补读。可选字段——
   * 旧块/非缓存族无字段，解析与渲染不炸（三端向后兼容）
   */
  cacheReadTokens?: number;
  /** 缓存写 token（anthropic cache_creation_input_tokens 等价面） */
  cacheCreationTokens?: number;
  /**
   * 首步 usage 三值（校准持久化批 F-2 首步配对）：回合**首个 LLM 调用**
   * 的 input/cacheRead/cacheCreation——与请求前 baseline 同 payload 的
   * 请求只有首步（工具循环 N≥2 步时总量是回合累计，配对面取总量会把
   * 比率抬高 N 倍）。可选字段仅在首步与总量不一致（工具循环多轮）时
   * 携带——单轮/纯聊天场景旧块形状逐字节等价（协议向后兼容同 B4 T5
   * 先例），缺席时消费方回退总量口径（首步=总量，语义零变化）
   */
  firstRunInputTokens?: number;
  firstRunCacheReadTokens?: number;
  firstRunCacheCreationTokens?: number;
}

export interface ToolCallBlock {
  type: "tool_call";
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  state:
    "ready" | "awaiting-approval" | "running" | "done" | "denied" | "error";
  output?: unknown;
  /** 这一块内容因达到输出长度上限被截断（缺席 = 没截断；旧块没有字段）——
   *  末轮截在工具调用的参数里时，标记挂在这一块上 */
  truncated?: boolean;
  /** 截断时生效的输出上限（tokens）；模型没设上限时缺席 */
  outputLimit?: number;
}

/**
 * 用户消息图片块：多模态输入（视觉模型识图）。imagePath 为相对数据根
 * 路径（attachments/xxx.png、library/xxx.png——数据根迁移后仍有效），
 * base64 不落库（防 SQLite 膨胀），回喂/展示时按路径读盘。
 */
export interface ImageBlock {
  type: "image";
  imagePath: string;
  mime: string;
  /** 展示名（原文件名，降级占位提示用） */
  name?: string;
}

/**
 * 技能引用块（user 消息）：引用 ⚡技能 落块的形态——只存技能名，全文由
 * 组装侧 loadSkill 展开注入（对齐 WorkBuddy resource_link 语义：消息库
 * 不膨胀、技能改版后重发取新版全文；引用块前置于 text，与旧注入前缀
 * 同序）。渲染侧独立技能卡片（点击按名预览全文）。
 */
export interface SkillRefBlock {
  type: "skill_ref";
  /** 技能名（readSkill 键） */
  name: string;
}

/**
 * 文件内容引用块（user 消息，file_ref 批）：内容注入式文件引用的落块
 * 形态——**内容随块落库**（发送侧已按授权门读到的文本原样入块，组装侧
 * 直接展开 `[引用文件 path]\n<内容>`，零重读零 TOCTOU——消息库体积与
 * 旧 text 前缀注入形态持平）。根治渲染层从扁平 text 逆推的空行切段泄漏
 * （与 skill_ref 同构范式：块化即渲染无歧义）；引用式（路径行 + AI 自读
 * 指示，无空行问题）维持 text 前缀形态不动。
 */
export interface FileRefBlock {
  type: "file_ref";
  /** 文件路径（展示与注入前缀标识；卡片预览走既有文件通道） */
  path: string;
  /** 文件文本内容（发送侧授权读取的结果；空文件为空串） */
  content: string;
}

/**
 * 专家团成员产出块（assistant 消息，专家团可观测性批 2026-11-05）：
 * dispatch 成员补全的结构化留痕——落库落卡可审计，但**不回喂模型**
 * （dispatch tool_call 块的 output 已携带同文作为 tool-result 回喂，
 * 此处再进正文会双份）。增量可选块型：老端遇未知块型经 isValidBlock
 * 丢弃不炸。
 */
export interface MemberReportBlock {
  type: "memberReport";
  /** 成员名（展示用；args.member id 经成员清单解析，缺席回退 id 原文） */
  memberName: string;
  /** 本轮交给成员的任务描述（dispatch args.task） */
  task: string;
  /** 成员产出原文 */
  content: string;
  /** 当次请求内第几次成员调度（1 起） */
  round: number;
  /**
   * 运行态（A2 批 Task 2 流式批）：running = 成员循环进行中（仅流式
   * memberUpdate 路径构造，落库块恒不带 running）；缺席或 done = 已完成
   * （历史块无字段默认按 done 渲染；withMemberReportBlocks done 后插块
   * 路径维持不带字段——实时路径优先，两路兼容）
   */
  state?: "running" | "done" | "error";
  /** 工具步骤行摘要（running 态渐进追加；done 后插块路径不携带） */
  steps?: string[];
}

export type MessageBlock =
  | TextBlock
  | ThinkingBlock
  | UsageBlock
  | ToolCallBlock
  | ImageBlock
  | SkillRefBlock
  | FileRefBlock
  | MemberReportBlock;

/** 审批应答（移动端 spec §4.1）：批准/拒绝挂起的 write 工具调用；
 *  remember=true 时被控端写工作空间级工具记忆（toolPermission 持久行，
 *  归属校验在被控端收口——审批记住批；approved=false 时忽略） */
export interface ApproveParams {
  sessionId: number;
  toolCallId: string;
  approved: boolean;
  /** remember=true 时被控端写工作空间级工具记忆（toolPermission 持久行，
   *  归属校验在被控端收口——审批记住批；approved=false 时忽略） */
  remember?: boolean;
  /** remember 时由控制端上送的 pending 工具名（token 全权语义下可接受；
   *  被控端仍校验会话归属，写行落会话所属工作空间） */
  toolName?: string;
  /**
   * remember 时可选上送的参数级 pattern（审批参数级批）：bash 命令前缀
   * （`git *`）/ write·rm 路径 glob（`src/**`）；缺席 = 整工具记忆。
   * 命中判定单源 @tianshu/core matchPermissionPattern。
   */
  pattern?: string;
}

/**
 * 重启恢复的待审审批项（A1 批 Task 5 桌面 chat:status 本机 IPC 形态；
 * A2 批 Task 6 收编单份——wire 面 session/status 复用，desktop
 * chat.api.ts 同名接口自此 re-export 本型）
 */
export interface RestoredApprovalItem {
  toolCallId: string;
  toolName: string;
  argSummary: string;
}

/**
 * 中断可恢复轮标记（resumeTurn 远程化批 Task 2，2026-11-30；desktop
 * electron/domains/ai/chat/chat.service.ts ResumableTurnInfo 同形 wire
 * 收编单份——字段集逐字段对齐 desktop 实况：turnKey + interruptedAt）：
 * session/status.resumableTurn 载荷——渲染层据此渲染「从中断处继续」
 * （resume 原流 = checkpoint 重放）
 */
export interface ResumableTurnInfo {
  turnKey: string;
  /** 最新 checkpoint 时间 ISO（尽力估计，uuid v6 时间戳）；解析失败 null */
  interruptedAt: string | null;
}

/**
 * session/status 响应（A2 批 Task 6，A1 deferred 清偿）：被控面待审清单
 * 透出——远程端可查重启恢复的挂起审批（决议走既有 session/approve）；
 * 活流挂起仍由 approval-request chunk 推送渲染，两源不重叠
 * （chat:status.pendingApprovals 同口径）。无头端自审批消费批 Task 3
 * （2026-11-29）起实现同形端点（归属门先行，恢复行 wire 同三字段）——
 * 旧被控端无此端点按接口不存在 4040/404，控制端按空清单降级
 */
export interface SessionStatusResult {
  sessionId: number;
  /** 重启恢复的待审行（消息级重建待审卡渲染源；活流挂起不进本清单） */
  pendingApprovals: RestoredApprovalItem[];
  /** 中断可恢复轮标记（resumeTurn 远程化批 Task 2）：最新 pending 聊天轮
   *  （「从中断处继续」渲染源；在飞轮/孤儿幽灵不透）。可选形——老端无
   *  字段时控制端回退 null（逐字节等价纪律，anti-goal：wire 加形破坏
   *  旧端兼容） */
  resumableTurn?: ResumableTurnInfo | null;
}

/** 图片读取响应（移动端 spec §4.2）：base64 单一形态，direct/relay 同构 */
export interface ImagePayload {
  mime: string;
  dataBase64: string;
}

/**
 * provider/query 脱敏掩码（M5 终审安全跟踪项）：两仓查询响应将
 * apiKey/extraHeaders 有值时替换为该常量（空值保持原样——空与已配置
 * 可区分）；控制端（移动端/远控台）只读展示字段，save 回传该掩码时
 * 服务端按未传处理保持现值，勿当真实密钥回写。
 */
export const REDACTED_SECRET = "__REDACTED__";

/* ── chat 域错误码词表（2026-12-02 单源化）──────────────────────────
 * 此前三套词表各自手抄、无同步机制（渲染层 mapIpcError 白名单两组 +
 * core classifyError 上游码 + 流式 chunk 专属码），全部落到 i18n
 * chat:errors.* 命名空间——新增错误码须人肉改三处。现收敛三组常量，
 * 消费方一律派生；守护测试双向断言 i18n 资源覆盖（desktop
 * tests/ai/chat-error-codes.test.ts）。
 */

/**
 * 流式 notice chunk 的提示码（会话压缩加固批 1，CH5；裁定 R6：词表放
 * 协议包单处声明）——主进程在自动压缩失败 / 被停止 / 压缩无效 / 手动
 * 压缩失败时经 `{ type: "notice" }` chunk 下发；手动压缩没有可摘要的内容
 * 时下发 COMPACT_NOT_NEEDED（info）。首步上下文溢出（请求超出模型的
 * 上下文窗口）自动恢复的结局提示（CH15）：
 * CONTEXT_OVERFLOW_RECOVERED（info，已压缩并重新发送）/
 * CONTEXT_OVERFLOW_RECOVER_STOPPED（warning，恢复被用户停止）。桌面
 * 渲染层按 chat:notices.<code> 出 toast，不在本表的码（对端版本更新）
 * 静默忽略
 */
export const CHAT_NOTICE_CODES = [
  "AUTO_COMPACT_FAILED",
  "AUTO_COMPACT_STOPPED",
  "AUTO_COMPACT_INEFFECTIVE",
  "COMPACT_FAILED",
  "COMPACT_NOT_NEEDED",
  "CONTEXT_OVERFLOW_RECOVERED",
  "CONTEXT_OVERFLOW_RECOVER_STOPPED",
] as const;
export type ChatNoticeCode = (typeof CHAT_NOTICE_CODES)[number];

/**
 * 压缩失败原因词表（notice chunk 的 reason，仅 AUTO_COMPACT_FAILED /
 * COMPACT_FAILED 携带）：modelError 模型调用出错 / truncated 摘要撞到输出
 * 长度上限 / empty 没有摘要正文（CH2 判定表三类失败）/ exception 编排器
 * 自身抛错（R8）。被停止不是失败原因（另成 AUTO_COMPACT_STOPPED 提示码）。
 * 桌面策略模块与无头端 twin 都从这里取类型，渲染层按
 * chat:notices.reasons.<reason> 出文案
 */
export const COMPACTION_FAILURE_REASONS = [
  "modelError",
  "truncated",
  "empty",
  "exception",
] as const;
export type CompactionFailureReason =
  (typeof COMPACTION_FAILURE_REASONS)[number];

/**
 * 上游 provider 错误分类码——@tianshu/core classifyError 产出，流式
 * error chunk 的 errorCode 承载；渲染层按 chat:errors.<code> 映射文案。
 * CONTEXT_OVERFLOW 表示请求超出模型的上下文窗口（CH14）
 */
export const CHAT_UPSTREAM_ERROR_CODES = [
  "AUTH_FAILED",
  "RATE_LIMITED",
  "MODEL_NOT_FOUND",
  "IMAGE_UNSUPPORTED",
  "TIMEOUT",
  "NETWORK",
  "UNKNOWN",
  "CONTEXT_OVERFLOW",
] as const;
export type ChatUpstreamErrorCode = (typeof CHAT_UPSTREAM_ERROR_CODES)[number];

/**
 * IPC 业务错误码——主进程约定业务错误 throw new Error(CODE)（Electron
 * invoke 拒绝仅保留 message），渲染层 mapIpcError 以本表为白名单精确
 * 匹配；含流式通道专属码（如 APPROVAL_RESUME_FAILED——chunk errorCode
 * 直构不经 throw，同表维护防词表再分裂）
 */
export const CHAT_BIZ_ERROR_CODES = [
  "CONCURRENT_REQUEST",
  "SESSION_NOT_FOUND",
  "MESSAGE_NOT_FOUND",
  "NO_MODEL",
  "MODEL_OR_PROVIDER_MISSING",
  "NOTHING_TO_REGENERATE",
  "MODEL_MISSING",
  "PROVIDER_MISSING",
  "ASSISTANT_BUILTIN",
  "GRAPH_NOT_RUNNING",
  // 失败 run 断点续跑：非失败终态拒绝（A1 批 Task 3）
  "RUN_NOT_RESUMABLE",
  // 挂起 run 审批恢复（A1 批 Task 4）：interrupted 缺决议 / failed 带决议
  "RUN_DECISION_REQUIRED",
  "RUN_NOT_INTERRUPTED",
  // 决议类型硬化：IPC 乱值非布尔拒绝
  "RUN_DECISION_INVALID",
  // 恢复通道任务在途互斥：同任务 run 在途时决议/续跑拒绝（runNow 同码同判）
  "TASK_ALREADY_RUNNING",
  "ARCHIVED_SESSION",
  // workspace:listDir 沙箱越界（外指 symlink 展开出界等），DetailPanel 文件树
  "PATH_OUTSIDE_WORKSPACE",
  // workspace:writeFile 新建语义撞名（+ 菜单换名重试后仍冲突）
  "FILE_EXISTS",
  // 远程链图片无法随行上传（无 base64 读取通道，如资料库图片 pill）——
  // 阻断发送而非静默剔图（裁定 2026-10-21）
  "REMOTE_IMAGE_UNAVAILABLE",
  // 聊天输出导出批：dataUrl 图片另存（media-export）与 widget 截图
  "IMAGE_DATAURL_INVALID",
  "WIDGET_CAPTURE_RECT_INVALID",
  // mermaid SVG → PNG 导出（mermaid-export，渲染层同码直 throw）
  "MERMAID_PNG_RENDER_FAILED",
  "MERMAID_PNG_CANVAS_UNAVAILABLE",
  // 中断恢复点丢失（resumeTurn 远程化批）：本地 invoke 拒绝裸码；
  // 远程 session.error 帧经 chat-stream 合成 error chunk 同键映射
  "RESUME_THREAD_LOST",
  // 流式 error chunk 专属（审批挂起重启恢复失败，chunk errorCode 直构）
  "APPROVAL_RESUME_FAILED",
  // 会话记录（TR 批）：显示 / 导出 / 导入（session:transcript* 通道拒绝裸码；
  // TRANSCRIPT_LOCAL_ONLY 为渲染层远程态入口提示直用；坏行码带行号尾参
  // ——见下方前缀式码表）
  "TRANSCRIPT_DISABLED",
  "TRANSCRIPT_UNAVAILABLE",
  "TRANSCRIPT_EXPORT_FAILED",
  "TRANSCRIPT_IMPORT_FAILED",
  "TRANSCRIPT_LOCAL_ONLY",
  "TRANSCRIPT_IMPORT_NOT_TRANSCRIPT",
  "TRANSCRIPT_IMPORT_UNSUPPORTED_SCHEMA",
  "TRANSCRIPT_IMPORT_EMPTY",
  // 生命周期 Hook（HK 批）：审阅 / 打开配置的业务码
  "HOOK_NOT_FOUND",
  "HOOK_WORKSPACE_REQUIRED",
  "HOOK_WORKSPACE_UNBOUND",
] as const;
export type ChatBizErrorCode = (typeof CHAT_BIZ_ERROR_CODES)[number];

/**
 * 前缀式错误码——消息形如 "CODE: detail"（精确匹配不到时按前缀命中映射，
 * detail 作为插值变量传入文案）：尾参细节对用户无意义的（mime 名/字节数
 * 等）文案不消费；对用户有意义的（坏行行号）文案以 {{detail}} 呈现
 */
export const CHAT_BIZ_PREFIXED_ERROR_CODES = [
  "IMAGE_DATAURL_MIME_REJECTED",
  "IMAGE_DATAURL_TOO_LARGE",
  "SPEC_EXPORT_TOO_LARGE",
  // 会话记录导入：detail = 损坏行的行号（逗号分隔，spec §4.6「报行号」）；
  // 体积上限的 detail = 上限（64 MiB，挂账清偿批 2）
  "TRANSCRIPT_IMPORT_CORRUPT_LINES",
  "TRANSCRIPT_IMPORT_TOO_LARGE",
  // 生命周期 Hook（HK 批）：HOOK_PROMPT_BLOCKED 的 detail = 拦截理由；
  // HOOK_OPEN_FAILED 的 detail = 系统打开失败的说明
  "HOOK_PROMPT_BLOCKED",
  "HOOK_OPEN_FAILED",
] as const;
export type ChatBizPrefixedErrorCode =
  (typeof CHAT_BIZ_PREFIXED_ERROR_CODES)[number];
