/**
 * 团队成员管理遥控 API（一线团队鉴权批 T5，spec §4）：team/* 九端点的
 * server:* 通道封装——读面 GET 三通道（server:teamInfo/teamMemberList/
 * teamActivity，主进程 remoteGetHandler query 串化）+ 写面 POST 六通道。
 * 消费契约与 server.api.requestRemote 同款：{status, body} 全信封、判错
 * 查 body.success（业务错 200+4xxx 抛 RemoteRequestError 携 code；
 * 团队面鉴权分层 R54——无效/吊销 AK 为 401 真状态码，owner 门禁 403）。
 * wire 类型为 tianshu-server team-member.service 出参 type-only 同构副本。
 */
import { requestRemote } from "./server.api";

/** GET /team/info 结果（tab 状态机驱动面）：claimed=false 恒无 role（claim
 *  窗口开）；claimed=true 时 role 仅在请求携有效成员 AK 时携带（AK 缺失/
 *  无效 → 无 role 的加入提示态——控制端即「无效身份」判定源） */
export interface TeamInfoResult {
  claimed: boolean;
  role?: "owner" | "member";
}

/** 成员名册行（R52 roster 只读基本面；字段白名单无 akHash） */
export interface TeamMemberRow {
  id: string;
  displayName: string;
  role: "owner" | "member";
  status: string;
  note?: string | null;
  createdAt: string;
  lastSeenAt?: string | null;
}

/** 活动流行（R60 全员可读；近期 MemberActionLog 倒序） */
export interface TeamActivityRow {
  id: string;
  memberId: string;
  action: string;
  detail?: string | null;
  createdAt: string;
}

/** claim/join 签发结果：AK 明文仅本响应回显一次（库存 hash——丢失只剩
 *  owner 吊销重邀，R53 文档口径） */
export interface TeamIssuedAk {
  memberId: string;
  ak: string;
}

/** 邀请码签发结果：明文仅此一次回显（响应键 inviteCode 非 code——对齐
 *  被控端请求日志打码集，T3 评审裁定） */
export interface TeamIssuedInvite {
  inviteId: string;
  inviteCode: string;
}

/** 邀请码签发入参（两值均缺省走被控端内置：1 次 / 24h） */
export interface TeamInviteCreateInput {
  maxUses?: number;
  ttlHours?: number;
}

export default class TeamApi {
  /** 团队状态探活（tab 状态机驱动）：claimed + 自身 role */
  static async teamInfo(connId: string): Promise<TeamInfoResult> {
    return requestRemote<TeamInfoResult>("server:teamInfo", {}, connId);
  }

  /** 成员名册（任意成员可读 R52） */
  static async memberList(connId: string): Promise<TeamMemberRow[]> {
    return requestRemote<TeamMemberRow[]>("server:teamMemberList", {}, connId);
  }

  /** 活动流（R60；limit 缺省 20 上限 100，钳制在被控端通道层） */
  static async activity(
    limit: number,
    connId: string,
  ): Promise<TeamActivityRow[]> {
    return requestRemote<TeamActivityRow[]>(
      "server:teamActivity",
      { limit },
      connId,
    );
  }

  /** 首连 owner 认领（R47 一次性窗口；AK 明文仅此一次回显） */
  static async claimOwner(
    displayName: string,
    connId: string,
  ): Promise<TeamIssuedAk> {
    return requestRemote<TeamIssuedAk>(
      "server:teamClaimOwner",
      { displayName },
      connId,
    );
  }

  /** 邀请码自助加入（R59：静态 token + 邀请码 + 自取 displayName → 发
   *  member AK 明文仅此一次回显） */
  static async join(
    inviteCode: string,
    displayName: string,
    connId: string,
  ): Promise<TeamIssuedAk> {
    return requestRemote<TeamIssuedAk>(
      "server:teamJoin",
      { inviteCode, displayName },
      connId,
    );
  }

  /** 签发邀请码（owner-only R59；明文仅此一次回显） */
  static async inviteCreate(
    input: TeamInviteCreateInput,
    connId: string,
  ): Promise<TeamIssuedInvite> {
    return requestRemote<TeamIssuedInvite>(
      "server:teamInviteCreate",
      input,
      connId,
    );
  }

  /** 吊销邀请码（owner-only；被控端幂等） */
  static async inviteRevoke(inviteId: string, connId: string): Promise<void> {
    await requestRemote("server:teamInviteRevoke", { inviteId }, connId);
  }

  /** 吊销成员（owner-only R55 硬删；自吊销被控端 409 拒绝） */
  static async memberRevoke(memberId: string, connId: string): Promise<void> {
    await requestRemote("server:teamMemberRevoke", { memberId }, connId);
  }

  /** 重命名成员（owner-only；自改名允许 R53） */
  static async memberRename(
    memberId: string,
    displayName: string,
    connId: string,
  ): Promise<void> {
    await requestRemote(
      "server:teamMemberRename",
      { memberId, displayName },
      connId,
    );
  }
}
