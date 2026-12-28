/**
 * 团队成员管理面板（一线团队鉴权批 T5，spec §4）：主机页连接详情遥控面，
 * capability 含 team 才挂载（判定用连接运行时上报值，勿 import
 * CAPABILITIES 常量）。teamInfo 探测驱动五态状态机（R48）：未连接 /
 * 未认领（claim 表单 + 「我有邀请码」自助加入并存，R47/R59）/ owner 全量
 * 管理（成员表 + 邀请码签发吊销 + 活动流）/ member（roster 只读 + 活动
 * 流，R52/R60）/ 无效身份（claimed 无 role——本机未持有效成员 AK，提示 +
 * 加入表单，团队管理面隐藏）。
 * AK/邀请码明文回显各恰一次（复制按钮 + 确认收起，R45/R59）；claim/join
 * 成功自动回填连接行 memberAk（R58，与静态 token 同层密封持久化）并重建
 * transport——下一请求起携第二头/帧字段。回显与落库解耦（评审 Important-1）：
 * AK 明文到手即展示，落库失败单独明示手动保存路径——签发窗口已关，吞明文
 * =唯一副本丢失。owner 行自吊销按钮禁用（R53 前置
 * UX：签发响应 memberId 留档识别自身；重开面板降级为服务端 409 兜底）。
 * 邀请码无列表端点（T2/T3 面）——本面板逐张陈列本会话签发项不替换（评审
 * Important-2：单槽替换会消灭旧码吊销入口），明文丢失即吊销重发（文档口径）。
 */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Copy, Loader2, RefreshCw, Users } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import ServerApi, { type ConnectionView } from "../api/server.api";
import { CONNECTIONS_QUERY_KEY } from "./ConnectionDialog";
import TeamApi, {
  type TeamActivityRow,
  type TeamIssuedAk,
  type TeamIssuedInvite,
  type TeamMemberRow,
} from "../api/team.api";
import { describeError } from "../lib/describe-error";

const ACTIVITY_LIMIT = 20;

export const TEAM_INFO_QUERY_KEY = (connId: string) =>
  ["server", "teamInfo", connId] as const;
export const TEAM_MEMBERS_QUERY_KEY = (connId: string) =>
  ["server", "teamMembers", connId] as const;
export const TEAM_ACTIVITY_QUERY_KEY = (connId: string) =>
  ["server", "teamActivity", connId] as const;

/** 面板展示相位（五态 + 中间态）：owner/member 即已注册双视角 */
type TeamPhase =
  | "disconnected"
  | "loading"
  | "error"
  | "unclaimed"
  | "invalid-identity"
  | "owner"
  | "member";

/** 已知活动动作的文案键（未知动作（战线 2 扩枚举）回退原文）。graph* 五个是
 *  工作流团队共享批的审计动作（Task 3 → Task 7 带走） */
const ACTIVITY_ACTION_KEYS: Record<string, string> = {
  claimOwner: "claimOwner",
  inviteCreate: "inviteCreate",
  inviteRevoke: "inviteRevoke",
  join: "join",
  revoke: "revoke",
  rename: "rename",
  authFail: "authFail",
  forbidden: "forbidden",
  graphPublish: "graphPublish",
  graphPull: "graphPull",
  graphSync: "graphSync",
  graphDelete: "graphDelete",
  graphRollback: "graphRollback",
};

/** claim/join 成功后的连接行回填：拆运行态字段，携 memberAk 落库
 * （validateConfig 白名单收口；保存即拆重建 transport 换携新头） */
async function saveMemberAk(
  connection: ConnectionView,
  ak: string,
): Promise<void> {
  const {
    state: _state,
    capabilities: _capabilities,
    e2e: _e2e,
    protocolVersion: _protocolVersion,
    e2eFingerprint: _e2eFingerprint,
    ...config
  } = connection;
  await ServerApi.saveConnection({ ...config, memberAk: ak });
}

/** 明文回显卡（AK/邀请码共用骨架）：复制 + 确认收起——收起即明文退场 */
function OnceCard({
  testId,
  title,
  hint,
  value,
  meta,
  dismissLabel,
  extraAction,
  onDismiss,
}: {
  testId: string;
  title: string;
  hint: string;
  value: string;
  /** 非敏感附注（邀请卡携 inviteId——无列表端点下的吊销定位面） */
  meta?: string;
  dismissLabel: string;
  /** 复制之外的行内动作（邀请码回显卡的「吊销」——丢失即吊销重发） */
  extraAction?: { label: string; testId: string; onClick: () => void };
  onDismiss: () => void;
}) {
  const { t } = useTranslation(["ai", "common"]);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t("common:copied"));
    } catch {
      toast.error(t("common:copyFailed"));
    }
  };
  return (
    <div
      data-testid={testId}
      className="flex flex-col gap-1.5 rounded-md border border-primary/30 bg-primary-subtle p-2.5"
    >
      <p className="text-sm font-medium text-foreground">{title}</p>
      <div className="flex items-center gap-1.5">
        <code
          data-testid={`${testId}-value`}
          className="min-w-0 flex-1 truncate rounded bg-background px-2 py-1 font-mono text-xs text-foreground"
        >
          {value}
        </code>
        <Button
          variant="outline"
          size="icon"
          data-testid={`${testId}-copy`}
          className="h-7 w-7 shrink-0 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
          aria-label={t("common:copy")}
          onClick={() => void handleCopy()}
        >
          <Copy className="h-3 w-3" />
        </Button>
        {extraAction && (
          <Button
            variant="outline"
            size="sm"
            data-testid={extraAction.testId}
            className="h-7 shrink-0 px-2 text-xs hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
            onClick={extraAction.onClick}
          >
            {extraAction.label}
          </Button>
        )}
      </div>
      {meta && <p className="text-[10px] text-muted-foreground/60">{meta}</p>}
      <p className="text-xs text-muted-foreground/80">{hint}</p>
      <Button
        variant="outline"
        size="sm"
        data-testid={`${testId}-dismiss`}
        className="h-7 self-start px-2 text-xs hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
        onClick={onDismiss}
      >
        {dismissLabel}
      </Button>
    </div>
  );
}

/** 显示名输入 + 提交按钮的窄表单骨架（claim/join 共用） */
function DisplayNameField({
  testId,
  label,
  placeholder,
  value,
  onChange,
}: {
  testId: string;
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={testId} className="text-xs text-muted-foreground">
        {label}
      </label>
      <Input
        id={testId}
        data-testid={testId}
        value={value}
        maxLength={64}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 text-sm"
      />
    </div>
  );
}

/** owner 认领表单（R47 一次性窗口）：displayName → AK 回显一次 */
function ClaimForm({
  onSubmit,
}: {
  onSubmit: (displayName: string) => Promise<void>;
}) {
  const { t } = useTranslation(["ai", "common"]);
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const handleSubmit = async () => {
    if (!name.trim() || submitting) return;
    setSubmitting(true);
    try {
      await onSubmit(name.trim());
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border/50 p-2.5">
      <p className="text-sm font-medium text-foreground">
        {t("ai:server.team.claimTitle")}
      </p>
      <p className="text-xs text-muted-foreground/80">
        {t("ai:server.team.unclaimedHint")}
      </p>
      <DisplayNameField
        testId="team-claim-name"
        label={t("ai:server.team.displayName")}
        placeholder={t("ai:server.team.displayNamePlaceholder")}
        value={name}
        onChange={setName}
      />
      <Button
        size="sm"
        data-testid="team-claim-submit"
        disabled={submitting || !name.trim()}
        className="h-8 self-start px-3 text-sm"
        onClick={() => void handleSubmit()}
      >
        {submitting && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
        {submitting
          ? t("ai:server.team.claiming")
          : t("ai:server.team.claimSubmit")}
      </Button>
    </div>
  );
}

/** 邀请码自助加入表单（R59）：邀请码 + 自取 displayName → AK 回显一次 */
function JoinForm({
  onSubmit,
}: {
  onSubmit: (inviteCode: string, displayName: string) => Promise<void>;
}) {
  const { t } = useTranslation(["ai", "common"]);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const handleSubmit = async () => {
    if (!code.trim() || !name.trim() || submitting) return;
    setSubmitting(true);
    try {
      await onSubmit(code.trim(), name.trim());
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border/50 p-2.5">
      <p className="text-sm font-medium text-foreground">
        {t("ai:server.team.hasInvite")}
      </p>
      <DisplayNameField
        testId="team-join-code"
        label={t("ai:server.team.joinCode")}
        placeholder={t("ai:server.team.joinCodePlaceholder")}
        value={code}
        onChange={setCode}
      />
      <DisplayNameField
        testId="team-join-name"
        label={t("ai:server.team.displayName")}
        placeholder={t("ai:server.team.displayNamePlaceholder")}
        value={name}
        onChange={setName}
      />
      <Button
        size="sm"
        data-testid="team-join-submit"
        disabled={submitting || !code.trim() || !name.trim()}
        className="h-8 self-start px-3 text-sm"
        onClick={() => void handleSubmit()}
      >
        {submitting && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}
        {submitting
          ? t("ai:server.team.joining")
          : t("ai:server.team.joinSubmit")}
      </Button>
    </div>
  );
}

/** 成员名册（R52 member 可读）：owner 附行内吊销/改名（自吊销禁用 R53） */
function MembersTable({
  connId,
  owner,
  selfMemberId,
}: {
  connId: string;
  owner: boolean;
  selfMemberId: string | null;
}) {
  const { t } = useTranslation(["ai", "common"]);
  const queryClient = useQueryClient();
  const [renaming, setRenaming] = useState<{
    id: string;
    value: string;
  } | null>(null);
  const rosterQuery = useQuery({
    queryKey: TEAM_MEMBERS_QUERY_KEY(connId),
    queryFn: () => TeamApi.memberList(connId),
    retry: false,
  });

  const refreshAfterChange = async () => {
    await queryClient.invalidateQueries({
      queryKey: TEAM_MEMBERS_QUERY_KEY(connId),
    });
    await queryClient.invalidateQueries({
      queryKey: TEAM_ACTIVITY_QUERY_KEY(connId),
    });
  };

  const handleRevoke = async (member: TeamMemberRow) => {
    try {
      await TeamApi.memberRevoke(member.id, connId);
      await refreshAfterChange();
      toast.success(t("ai:server.team.revokeOk"));
    } catch (e) {
      toast.error(
        t("ai:server.team.revokeFailed", { message: describeError(e) }),
      );
    }
  };

  const handleRenameSubmit = async () => {
    if (!renaming || !renaming.value.trim()) return;
    try {
      await TeamApi.memberRename(renaming.id, renaming.value.trim(), connId);
      setRenaming(null);
      await refreshAfterChange();
      toast.success(t("ai:server.team.renameOk"));
    } catch (e) {
      toast.error(
        t("ai:server.team.renameFailed", { message: describeError(e) }),
      );
    }
  };

  return (
    <div data-testid="team-roster" className="flex flex-col gap-1">
      <p className="text-xs font-medium text-muted-foreground">
        {t("ai:server.team.rosterTitle")}
      </p>
      {rosterQuery.isPending ? (
        <div className="flex items-center justify-center gap-2 py-4 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t("common:loading")}
        </div>
      ) : rosterQuery.isError ? (
        <p className="py-2 text-sm text-destructive">
          {t("ai:server.team.rosterLoadFailed")}
        </p>
      ) : rosterQuery.data.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">
          {t("ai:server.team.rosterEmpty")}
        </p>
      ) : (
        rosterQuery.data.map((member) => (
          <div
            key={member.id}
            data-testid={`team-member-row-${member.id}`}
            className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm text-foreground"
          >
            <div className="min-w-0 flex-1">
              <p className="flex min-w-0 items-center gap-1.5 font-medium">
                <span className="truncate">{member.displayName}</span>
                <Badge
                  variant="outline"
                  className={`shrink-0 px-1.5 py-0 text-[10px] font-medium ${
                    member.role === "owner"
                      ? "border-primary/30 text-primary"
                      : "border-border text-muted-foreground"
                  }`}
                >
                  {t(
                    member.role === "owner"
                      ? "ai:server.team.memberRoleOwner"
                      : "ai:server.team.memberRoleMember",
                  )}
                </Badge>
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {member.lastSeenAt
                  ? `${t("ai:server.team.lastSeenLabel")} ${member.lastSeenAt}`
                  : t("ai:server.team.lastSeenNone")}
              </p>
            </div>
            {renaming?.id === member.id ? (
              <div className="flex shrink-0 items-center gap-1">
                <Input
                  data-testid={`team-rename-input-${member.id}`}
                  value={renaming.value}
                  maxLength={64}
                  className="h-7 w-32 text-xs"
                  onChange={(e) =>
                    setRenaming({ id: member.id, value: e.target.value })
                  }
                />
                <Button
                  variant="outline"
                  size="sm"
                  data-testid={`team-rename-confirm-${member.id}`}
                  disabled={!renaming.value.trim()}
                  className="h-7 px-2 text-xs hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
                  onClick={() => void handleRenameSubmit()}
                >
                  {t("common:save")}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => setRenaming(null)}
                >
                  {t("common:cancel")}
                </Button>
              </div>
            ) : owner ? (
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid={`team-member-rename-${member.id}`}
                  className="h-7 px-2 text-xs hover:bg-primary-subtle hover:text-primary"
                  onClick={() =>
                    setRenaming({ id: member.id, value: member.displayName })
                  }
                >
                  {t("ai:server.team.memberRename")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  data-testid={`team-member-revoke-${member.id}`}
                  disabled={member.id === selfMemberId}
                  title={
                    member.id === selfMemberId
                      ? t("ai:server.team.revokeSelfHint")
                      : undefined
                  }
                  className="h-7 px-2 text-xs hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
                  onClick={() => void handleRevoke(member)}
                >
                  {t("ai:server.team.memberRevoke")}
                </Button>
              </div>
            ) : null}
          </div>
        ))
      )}
    </div>
  );
}

/** 邀请码管理（owner-only R59）：签发（明文逐张回显）+ 本会话签发项吊销。
 *  陈列为数组不替换（评审 Important-2）：无列表端点（T2/T3 面如此），
 *  单槽替换会静默消灭旧码的吊销入口——违背「丢失即吊销重发」口径 */
function InviteSection({ connId }: { connId: string }) {
  const { t } = useTranslation(["ai", "common"]);
  const queryClient = useQueryClient();
  const [maxUses, setMaxUses] = useState("");
  const [ttlHours, setTtlHours] = useState("");
  const [creating, setCreating] = useState(false);
  const [issuedList, setIssuedList] = useState<TeamIssuedInvite[]>([]);

  const handleCreate = async () => {
    setCreating(true);
    try {
      const issued = await TeamApi.inviteCreate(
        {
          ...(maxUses.trim() ? { maxUses: Number(maxUses) } : {}),
          ...(ttlHours.trim() ? { ttlHours: Number(ttlHours) } : {}),
        },
        connId,
      );
      setIssuedList((prev) => [...prev, issued]);
    } catch (e) {
      toast.error(
        t("ai:server.team.inviteCreateFailed", { message: describeError(e) }),
      );
    } finally {
      setCreating(false);
    }
  };

  /** 单卡吊销（按 inviteId 定位）：成功即卡退场 + 活动流刷新 */
  const handleRevokeOne = async (invite: TeamIssuedInvite) => {
    try {
      await TeamApi.inviteRevoke(invite.inviteId, connId);
      setIssuedList((prev) =>
        prev.filter((item) => item.inviteId !== invite.inviteId),
      );
      await queryClient.invalidateQueries({
        queryKey: TEAM_ACTIVITY_QUERY_KEY(connId),
      });
      toast.success(t("ai:server.team.inviteRevokeOk"));
    } catch (e) {
      toast.error(
        t("ai:server.team.inviteRevokeFailed", { message: describeError(e) }),
      );
    }
  };

  return (
    <div data-testid="team-invite-section" className="flex flex-col gap-1.5">
      <p className="text-xs font-medium text-muted-foreground">
        {t("ai:server.team.invitesTitle")}
      </p>
      <div className="flex items-end gap-2">
        <div className="flex flex-col gap-1">
          <label
            htmlFor="team-invite-max-uses"
            className="text-xs text-muted-foreground"
          >
            {t("ai:server.team.inviteMaxUses")}
          </label>
          <Input
            id="team-invite-max-uses"
            data-testid="team-invite-max-uses"
            value={maxUses}
            inputMode="numeric"
            placeholder="1"
            className="h-7 w-20 text-xs"
            onChange={(e) => setMaxUses(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label
            htmlFor="team-invite-ttl"
            className="text-xs text-muted-foreground"
          >
            {t("ai:server.team.inviteTtlHours")}
          </label>
          <Input
            id="team-invite-ttl"
            data-testid="team-invite-ttl"
            value={ttlHours}
            inputMode="numeric"
            placeholder="24"
            className="h-7 w-20 text-xs"
            onChange={(e) => setTtlHours(e.target.value)}
          />
        </div>
        <Button
          size="sm"
          data-testid="team-invite-create"
          disabled={creating}
          className="h-7 px-2 text-xs"
          onClick={() => void handleCreate()}
        >
          {creating && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
          {creating
            ? t("ai:server.team.inviteCreating")
            : t("ai:server.team.inviteCreate")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground/80">
        {t("ai:server.team.inviteHint")}
      </p>
      {issuedList.map((invite) => (
        <OnceCard
          key={invite.inviteId}
          testId={`team-invite-once-${invite.inviteId}`}
          title={t("ai:server.team.inviteOnceTitle")}
          hint={t("ai:server.team.inviteOnceHint")}
          value={invite.inviteCode}
          meta={`${t("ai:server.team.inviteIdLabel")} ${invite.inviteId}`}
          dismissLabel={t("ai:server.team.inviteDismiss")}
          extraAction={{
            label: t("ai:server.team.inviteRevoke"),
            testId: `team-invite-once-${invite.inviteId}-revoke`,
            onClick: () => void handleRevokeOne(invite),
          }}
          onDismiss={() =>
            setIssuedList((prev) =>
              prev.filter((item) => item.inviteId !== invite.inviteId),
            )
          }
        />
      ))}
    </div>
  );
}

/** 活动流（R60 全员可读）：近期 MemberActionLog 倒序，ISO 字符串原样展示 */
function ActivityList({ connId }: { connId: string }) {
  const { t } = useTranslation(["ai", "common"]);
  const activityQuery = useQuery({
    queryKey: TEAM_ACTIVITY_QUERY_KEY(connId),
    queryFn: () => TeamApi.activity(ACTIVITY_LIMIT, connId),
    retry: false,
  });
  const actionLabel = (row: TeamActivityRow): string =>
    row.action in ACTIVITY_ACTION_KEYS
      ? t(`ai:server.team.activityAction.${ACTIVITY_ACTION_KEYS[row.action]}`)
      : row.action;
  return (
    <div data-testid="team-activity" className="flex flex-col gap-1">
      <p className="text-xs font-medium text-muted-foreground">
        {t("ai:server.team.activityTitle")}
      </p>
      {activityQuery.isPending ? (
        <div className="flex items-center justify-center gap-2 py-3 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t("common:loading")}
        </div>
      ) : activityQuery.isError ? (
        <p className="py-2 text-sm text-destructive">
          {t("ai:server.team.activityLoadFailed")}
        </p>
      ) : activityQuery.data.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">
          {t("ai:server.team.activityEmpty")}
        </p>
      ) : (
        activityQuery.data.map((row) => (
          <div
            key={row.id}
            data-testid={`team-activity-row-${row.id}`}
            className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-sm text-foreground"
          >
            <span className="min-w-0 flex-1 truncate">{actionLabel(row)}</span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {row.createdAt}
            </span>
          </div>
        ))
      )}
    </div>
  );
}

export interface TeamPanelProps {
  /** 目标连接（运行态 + 能力清单驱动面板相位） */
  connection: ConnectionView;
}

export default function TeamPanel({ connection }: TeamPanelProps) {
  const { t } = useTranslation(["ai", "common"]);
  const queryClient = useQueryClient();
  const connected = connection.state === "connected";
  const [akOnce, setAkOnce] = useState<string | null>(null);
  /** 签发响应留档识别自身行（自吊销禁用 R53 前置 UX；重开面板降级 409 兜底） */
  const [selfMemberId, setSelfMemberId] = useState<string | null>(null);

  const infoQuery = useQuery({
    queryKey: TEAM_INFO_QUERY_KEY(connection.id),
    queryFn: () => TeamApi.teamInfo(connection.id),
    enabled: connected,
    retry: false,
  });

  const phase: TeamPhase = !connected
    ? "disconnected"
    : infoQuery.isPending
      ? "loading"
      : infoQuery.isError
        ? "error"
        : !infoQuery.data.claimed
          ? "unclaimed"
          : (infoQuery.data.role ?? "invalid-identity");

  const handleRefresh = async () => {
    await queryClient.invalidateQueries({
      queryKey: TEAM_INFO_QUERY_KEY(connection.id),
    });
    await queryClient.invalidateQueries({
      queryKey: TEAM_MEMBERS_QUERY_KEY(connection.id),
    });
    await queryClient.invalidateQueries({
      queryKey: TEAM_ACTIVITY_QUERY_KEY(connection.id),
    });
  };

  /** 签发收口（claim/join 共用）：回显与落库解耦（评审 Important-1）——
   *  AK 明文到手即展示（claim/加入窗口在服务端已永久关闭，save 抛错时
   *  吞明文=唯一副本丢失，只剩 R53 DB 手术），落库随后进行；失败单独
   *  toast 明示手动保存路径，不走 claim/join 的失败面（服务端已签发成
   *  功，误报相悖） */
  const handleIssued = async (issued: TeamIssuedAk): Promise<void> => {
    setSelfMemberId(issued.memberId);
    setAkOnce(issued.ak);
    try {
      await saveMemberAk(connection, issued.ak);
    } catch {
      toast.warning(t("ai:server.team.akSaveFailed"));
    }
    await queryClient.invalidateQueries({ queryKey: CONNECTIONS_QUERY_KEY });
    await queryClient.invalidateQueries({
      queryKey: TEAM_INFO_QUERY_KEY(connection.id),
    });
  };

  const handleClaim = async (displayName: string): Promise<void> => {
    try {
      await handleIssued(await TeamApi.claimOwner(displayName, connection.id));
      toast.success(t("ai:server.team.claimOk"));
    } catch (e) {
      toast.error(
        t("ai:server.team.claimFailed", { message: describeError(e) }),
      );
    }
  };

  const handleJoin = async (
    inviteCode: string,
    displayName: string,
  ): Promise<void> => {
    try {
      await handleIssued(
        await TeamApi.join(inviteCode, displayName, connection.id),
      );
      toast.success(t("ai:server.team.joinOk"));
    } catch (e) {
      toast.error(
        t("ai:server.team.joinFailed", { message: describeError(e) }),
      );
    }
  };

  return (
    <section
      data-testid="team-panel"
      className="rounded-lg border border-border/50"
    >
      <div className="flex h-10 items-center justify-between border-b border-border/50 px-3">
        <span className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
          <Users className="h-4 w-4 text-primary" />
          {t("ai:server.team.title")}
        </span>
        {connected && (
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            aria-label={t("ai:server.team.refresh")}
            onClick={() => void handleRefresh()}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${infoQuery.isFetching ? "animate-spin" : ""}`}
            />
          </Button>
        )}
      </div>
      <div className="flex flex-col gap-3 p-2.5">
        {akOnce && (
          <OnceCard
            testId="team-ak-once"
            title={t("ai:server.team.akOnceTitle")}
            hint={t("ai:server.team.akOnceHint")}
            value={akOnce}
            dismissLabel={t("ai:server.team.akDismiss")}
            onDismiss={() => setAkOnce(null)}
          />
        )}
        {phase === "disconnected" && (
          <p
            data-testid="team-state-disconnected"
            className="py-4 text-center text-sm text-muted-foreground"
          >
            {t("ai:server.team.disconnected")}
          </p>
        )}
        {phase === "loading" && (
          <div className="flex items-center justify-center gap-2 py-4 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t("common:loading")}
          </div>
        )}
        {phase === "error" && (
          <div className="flex flex-col items-center gap-2 py-4">
            <p className="text-sm text-destructive">
              {t("ai:server.team.loadFailed")}
            </p>
            <Button
              variant="outline"
              size="sm"
              className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
              onClick={() => void infoQuery.refetch()}
            >
              <RefreshCw className="mr-1 h-3.5 w-3.5" />
              {t("common:reset")}
            </Button>
          </div>
        )}
        {phase === "unclaimed" && (
          <div className="flex flex-col gap-2.5">
            <ClaimForm onSubmit={handleClaim} />
            <JoinForm onSubmit={handleJoin} />
          </div>
        )}
        {phase === "invalid-identity" && (
          <div className="flex flex-col gap-2.5">
            <p
              data-testid="team-state-invalid"
              className="text-sm text-muted-foreground"
            >
              {t("ai:server.team.invalidIdentity")}
            </p>
            <JoinForm onSubmit={handleJoin} />
          </div>
        )}
        {(phase === "owner" || phase === "member") && (
          <div className="flex flex-col gap-3">
            <MembersTable
              connId={connection.id}
              owner={phase === "owner"}
              selfMemberId={selfMemberId}
            />
            {phase === "owner" && <InviteSection connId={connection.id} />}
            <ActivityList connId={connection.id} />
          </div>
        )}
      </div>
    </section>
  );
}
