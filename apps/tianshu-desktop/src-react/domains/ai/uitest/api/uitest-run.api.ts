/**
 * 团队 uitest 运行面遥控 API（uitest 四期三线 T5，spec 2026-11-29 §4/§6）：
 * uitest-run/* 九段端点 + follow 两直通（四期五线 T3）+ flake 聚合直通
 * （工程版批 6 EN15）的 server:uitestRun* 通道封装——读面 GET 四通道
 * （server:uitestRunScheduleList/RunList/RunGet/RunArtifact，主进程
 * remoteGetHandler query 串化）+ 写面 POST 五通道（scheduleCreate/
 * scheduleDelete/scheduleToggle/scheduleRunNow/caseRun）+ 关注两通道
 * （server:uitestRunFollowToggle 写面 POST / FollowList 读面 GET——
 * capability 沿 uitestRun 不新开，R105）。权限分层在被控
 * 端（scheduleCreate/caseRun=member、scheduleDelete/Toggle/RunNow=创建者
 * 或 owner——越权 403+forbidden 审计；runArtifact 数据根相对路径白名单
 * R94——逃逸 400；读面 404/runNow 撞在途 409 直出真状态码），控制端原样
 * 透传不二次判权。消费契约与 CaseLibraryApi/VaultApi 同款：{status, body}
 * 全信封、判错查 body.success（业务错抛 RemoteRequestError 携 code）。
 * caseRun/scheduleRunNow 出参 {accepted:true} 受理（202 语义——执行异步
 * 入队，runList 见行为准）。runArtifact 出参 {mime, dataBase64}（library
 * readImage 通道先例同形状）——渲染层拼 data:<mime>;base64,<payload> 内嵌。
 * wire 类型为 tianshu-server uitest-run.controller / uitest-run.repository
 * 出参 type-only 同构副本（Date 经 JSON 传输为 string）。
 */
import { invoke, type IPCChannel } from "@/lib/ipc";
import { RemoteRequestError } from "@/domains/ai/server/api/server.api";
import type { UitestTrace } from "@tianshu/core/uitest/runner";
import type { FlakeSummary } from "@tianshu/core/uitest/flake-summary";

/** 团队调度行（scheduleList 出参；targetKind=uitest 行——REST automation
 *  面不可见 R98；centralCaseIds 为目标快照解析面，快照坏兜底空数组） */
export interface TeamScheduleRow {
  taskId: number;
  name: string;
  /** ScheduleConfig JSON 串（保存期 zod 深校验+规范化重序列化） */
  scheduleJson: string;
  /** 调度文案（被控端固定中文推导——headless 面不跟 i18n 先例） */
  scheduleText: string;
  centralCaseIds: string[];
  enabled: boolean;
  status: string;
  statusNote: string | null;
  lastRunAt: string | null;
  nextRunAt: string | null;
  /** 创建者显示名（硬删兜底「已移除成员」——member-display 单源） */
  createdBy: string;
  /** 行归属自证（被控端 createdByMemberId === 本机 memberId——创建者
   *  自管理显示面：team/info 只回 role 无 memberId，UI 据 mine 放行
   *  创建者三操作，T5 fix F1） */
  mine: boolean;
}

/** 建调度入参（R89 member 可建；scheduleJson 为 ScheduleConfig JSON 串，
 *  被控端 zod 深校验非法 400；centralCaseIds 目标快照建面不验中心存在性
 *  ——批语义 case_missing 兜运行时删除） */
export interface TeamScheduleCreateInput {
  name: string;
  scheduleJson: string;
  centralCaseIds: string[];
}

/** run 摘要（runList 出参；与被控端 RunSummary 同构） */
export interface TeamRunRow {
  id: string;
  centralCaseId: string;
  triggerType: "manual" | "schedule";
  status: "running" | "passed" | "failed" | "error";
  stepTotal: number;
  stepPassed: number;
  stepFailed: number;
  /** 触发者显示名（硬删兜底——member-display 单源） */
  triggeredBy: string;
  /** 调度批成员挂 automationRunId（manual 单跑 null） */
  automationRunId: number | null;
  startedAt: string;
  finishedAt: string | null;
  errorText: string | null;
}

/** run 步骤结果行（runGet 聚合步骤行，stepIndex 升序） */
export interface TeamRunStepRow {
  id: string;
  runId: string;
  stepIndex: number;
  stepTitle: string;
  status: "passed" | "failed" | "error" | "skipped";
  errorClass: string | null;
  errorText: string | null;
  /** 数据根相对路径（runArtifact 白名单读面） */
  screenshotRelPath: string | null;
  diffImageRelPath: string | null;
  durationMs: number | null;
}

/** run 详情（runGet 出参：摘要 + 执行时步骤快照 + 步骤结果行） */
export interface TeamRunDetail extends TeamRunRow {
  stepsSnapshotJson: string;
  steps: TeamRunStepRow[];
}

/** 产物图像读出参（run-artifact；mime 白名单成员 + base64） */
export interface TeamRunArtifact {
  mime: string;
  dataBase64: string;
}

/** 抖动聚合行（flakeSummary 出参，工程版批 6 EN15）：FlakeSummary 聚合
 *  形状（@tianshu/core 单源）+ centralCaseId 键控 + retryCount 附带
 *  （D-c：中心 list 行 CentralCaseSummary 不含 configJson——徽章 tooltip
 *  联动数据源由本端点随行携带，行上不解析） */
export interface TeamFlakeSummaryRow extends FlakeSummary {
  centralCaseId: string;
  retryCount: number;
}

/** 关注目标粒度（follow-toggle 入参：case=中心用例 / schedule=回归调度，
 *  targetId=centralCaseId 或 automationTask.id 字符串化） */
export type FollowTargetType = "case" | "schedule";

/** 本人关注行（followList 出参；服务端 FollowView 白名单三字段同构——
 *  memberId 由入参定位不回传；createdAt 经 JSON 传输为 string） */
export interface TeamFollowRow {
  targetType: FollowTargetType;
  targetId: string;
  createdAt: string;
}

/** 信封拆封（requestRemote 判错语义；409 在途冲突无独立分支——批 7 起
 *  caseRun 撞执行中：被控端真 HTTP 409 + 信封 code 4090，与失败信封同走
 *  RemoteRequestError 透出 code+message，UI catch 面统一 toast）。
 *  本 helper 即唯一信封口，不与 server.api.requestRemote 重复抽取（后者
 *  不透出原始信封） */
async function requestUitestRun<T>(
  channel: IPCChannel,
  body: unknown,
  connId: string,
): Promise<T> {
  const envelope = await invoke<{ status: number; body: unknown }>(
    channel,
    body,
    connId,
  );
  const wire = envelope?.body as
    | { success?: unknown; data?: unknown; code?: unknown; message?: unknown }
    | undefined;
  if (!wire || typeof wire !== "object" || wire.success !== true) {
    throw new RemoteRequestError(
      String(wire?.code ?? "UNKNOWN"),
      String(wire?.message ?? "请求失败"),
    );
  }
  return wire.data as T;
}

/** 团队 uitest 运行面遥控（九直通；T5 团队 tab「调度」「运行」区消费面） */
export default class UitestRunApi {
  /** 调度列表（全员可读 R95；createdAt 倒序） */
  static async scheduleList(connId: string): Promise<TeamScheduleRow[]> {
    return requestUitestRun("server:uitestRunScheduleList", {}, connId);
  }

  /** 建调度（R89 member 可建；nextRunAt 首点被控端即算） */
  static async scheduleCreate(
    input: TeamScheduleCreateInput,
    connId: string,
  ): Promise<{ taskId: number }> {
    return requestUitestRun("server:uitestRunScheduleCreate", input, connId);
  }

  /** 删调度（创建者或 owner——越权 403；run 行级联，TestRun 台账留痕） */
  static async scheduleDelete(taskId: number, connId: string): Promise<void> {
    await requestUitestRun(
      "server:uitestRunScheduleDelete",
      { taskId },
      connId,
    );
  }

  /** 启停（创建者或 owner；重新启用=清 statusNote 回 active——被控端） */
  static async scheduleToggle(
    input: { taskId: number; enabled: boolean },
    connId: string,
  ): Promise<void> {
    await requestUitestRun("server:uitestRunScheduleToggle", input, connId);
  }

  /** 手动触发批（创建者或 owner；202 受理——不消耗调度字段，撞在途 409） */
  static async scheduleRunNow(
    taskId: number,
    connId: string,
  ): Promise<{ accepted: true }> {
    return requestUitestRun(
      "server:uitestRunScheduleRunNow",
      { taskId },
      connId,
    );
  }

  /** 单用例立即跑（R100 member 可；202 受理——排队不进台账，runList 见行为准） */
  static async caseRun(
    centralCaseId: string,
    connId: string,
  ): Promise<{ accepted: true }> {
    return requestUitestRun(
      "server:uitestRunCaseRun",
      { centralCaseId },
      connId,
    );
  }

  /** run 列表（R95 全员可读；centralCaseId 缺省=全员 run 面；limit 缺省
   *  50 上限 200——钳制在被控端通道层；startedAt 倒序） */
  static async runList(
    connId: string,
    centralCaseId?: string,
    limit?: number,
  ): Promise<TeamRunRow[]> {
    return requestUitestRun(
      "server:uitestRunRunList",
      {
        ...(centralCaseId !== undefined ? { centralCaseId } : {}),
        ...(limit !== undefined ? { limit } : {}),
      },
      connId,
    );
  }

  /** run 详情（含步骤快照与步骤结果行；未知 id 404 直出） */
  static async runGet(runId: string, connId: string): Promise<TeamRunDetail> {
    return requestUitestRun("server:uitestRunRunGet", { runId }, connId);
  }

  /** 产物图像读（R94 数据根相对路径白名单：uitest/runs/ 或
   *  uitest/baselines/ 前缀且 resolve 后仍在数据根内——逃逸 400） */
  static async runArtifact(
    relPath: string,
    connId: string,
  ): Promise<TeamRunArtifact> {
    return requestUitestRun("server:uitestRunRunArtifact", { relPath }, connId);
  }

  /** run 终态 trace 读（工程版批 5 EN13，读面 GET——runs 域固定文件名零
   *  路径参数；旧 run 无档/档损坏宽容 {trace:null} 非 404，桌面
   *  uitest:traceRead 同语义——前端选中步段隐藏不报错） */
  static async runTraceRead(
    runId: string,
    connId: string,
  ): Promise<{ trace: UitestTrace | null }> {
    return requestUitestRun("server:uitestRunRunTraceRead", { runId }, connId);
  }

  /** 用例抖动率聚合（工程版批 6 EN15，POST 带体——centralCaseIds 为当前
   *  列表可见行，被控端钳 1..200）：capability 沿 uitestRun 不新开（照
   *  runTraceRead 先例）；非 200/能力缺经信封拆封抛 RemoteRequestError
   *  ——消费面（TeamLibraryPanel）自理降级回 []（对齐本地通道聚合失败
   *  回 [] 语义——徽章隐藏不炸列表） */
  static async flakeSummary(
    centralCaseIds: string[],
    connId: string,
  ): Promise<TeamFlakeSummaryRow[]> {
    return requestUitestRun(
      "server:uitestRunFlakeSummary",
      { centralCaseIds },
      connId,
    );
  }

  /** 关注切换（uitest 四期五线 T3，R106 member 可，幂等切换——无则建
   *  following:true / 有则删 following:false；targetId 不存在静默落关注） */
  static async followToggle(
    input: { targetType: FollowTargetType; targetId: string },
    connId: string,
  ): Promise<{ following: boolean }> {
    return requestUitestRun("server:uitestRunFollowToggle", input, connId);
  }

  /** 本人关注行列表（读面；UI following 态= 与列表行合并判定——不逐行
   *  拉取，列表行集 ∩ 关注行集即行内铃铛初态） */
  static async followList(connId: string): Promise<TeamFollowRow[]> {
    return requestUitestRun("server:uitestRunFollowList", {}, connId);
  }
}
