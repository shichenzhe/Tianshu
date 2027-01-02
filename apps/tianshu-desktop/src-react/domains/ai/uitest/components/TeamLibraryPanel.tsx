// src-react/domains/ai/uitest/components/TeamLibraryPanel.tsx
/**
 * 团队用例库面板（uitest 四期二线 T5，spec §6，用例库页「团队」tab 载体）：
 * - 内嵌连接选择器（R72）：列连接注册表中已配置 memberAk 的连接（ TeamPanel
 *   先例——uitest 页无连接概念），恰一条自动选中并隐藏选择器
 * - 五态门控（绑定所选连接的运行时 capability 与 teamInfo）：未连接 / 无
 *   caseLibrary 能力（入口全隐零报错——能力门先于 teamInfo 探测，旧 server
 *   零请求；判定用连接运行时上报值，勿 import CAPABILITIES 常量）/ 未认领 /
 *   已注册（列表+详情+编辑+版本历史）/ 无效身份（claimed 无 role）
 * - 列表行：名/版本/最近修改人/「<显示名> 正在编辑」软锁徽标（R63 非排他，
 *   列表 editing 与 lease occupant 同源）+「拉取到本地」（R68 UI 入口，
 *   终审 I1：调 uitest:casePullFromTeam 编排通道，workspaceId=workspaces
 *   首个；幂等双用途——本地无该 centralId 行新建缓存行 / 有则刷新五字段，
 *   created 分流两文案）
 * - 详情=复用既有展示件（只读步骤清单 StepList——DR 批4 Task 11 换装，解析
 *   不了时不画清单、说明由面板自己出；编辑器第三批 Task 2 换装
 *   StepsEditor 表单⇄JSON 双模式——CaseDetailView 同款内核组件，保存
 *   patch { stepsJson: serializeSteps(草稿) } 形状不变）对中心行
 *   CRUD：保存走 update {id, expectedVersion: 当前 version}，409
 *   （CaseVersionConflictError）→ toast「已被 <lastModifiedBy> 更新为
 *   v<version>」+ 失效详情刷新重试（乐观锁 R63/R71）；版本历史=列表+
 *   回滚按钮（带当前 version 作 expectedVersion，R66/R71）；PA 批 4b 终审
 *   修复波（终审 I-1）：草稿来源的 stepsJson 解析不了（本端 schema 不认识
 *   的步骤）即转只读——不出「编辑步骤」、标题下给出带原因的说明，
 *   CentralCaseEditor 的保存入口另有一道保险（解析不了直接拒绝）；PA 批
 *   4b 合并后补充修复（台账 P3-12）：保存前在完整度门之后另过一遍
 *   parseSteps，完整度门不镜像的 schema 规则不再经表单模式落库
 * - 软锁生命周期：进编辑面 lease acquire → 心跳（45s≤60s，租约 TTL 90s）
 *   → 卸载 release（退出编辑/换详情/面板卸载）；lease 返回他人 occupant →
 *   「<显示名> 正在编辑」徽标，非排他不阻断
 * - 本地面（发布/同步/只读徽标）在 CaseListView，与此面板独立——无能力仅
 *   隐团队面，本地私有库照常
 * - 凭据管理区（四期四线 T4，spec 2026-11-29 §4）：registered 相位内嵌
 *   TeamVaultPanel，teamVault 能力键（运行时上报值）无则整区隐藏零报错
 * - 调度/运行两区（四期三线 T5，spec 2026-11-29 §6）：registered 相位内嵌
 *   TeamRunPanel，uitestRun 能力键（运行时上报值）无则整区隐藏零报错；
 *   用例列表行「运行」按钮（caseRun 受理）随同能力门收口
 * - 关注铃铛（四期五线 T3，spec 2026-11-30 §3）：用例行 case 粒度 + 调度行
 *   schedule 粒度（行在 TeamRunPanel，乐观态经 props 下传共用）铃铛——
 *   following 态= followList 行集与列表行合并判定（不逐行拉取）；乐观更新
 *   +失败回滚 toast（useFollowBell）；能力门随 uitestRun（R105 不新开键）
 * - 抖动徽章（工程版批 6 EN15）：面板级批量拉 server 面 flake 聚合（key
 *   带 connId + ids 排序串）；非 200 自理降级回 []（对齐本地通道语义，
 *   徽章隐藏不炸列表）；retryCount 由端点随行附带（中心 list 行无
 *   configJson，D-c——行上不解析）
 * - 混版本门控（FG 批，台账 P2-9）：连接没上报 uitestFrames（运行时能力值，
 *   派生量 framesCapable）时，带 frames 的用例不交给它跑或存——旧服务端 /
 *   陈旧 core dist 会把 frames 静默剥掉、步骤落到主 frame，可能假绿。本文件的
 *   两个入口：用例行「运行」（allowsCentralCases）、团队区步骤编辑保存
 *   （allowsSteps）；调度区「新建调度」「立即运行」两个入口在 TeamRunPanel
 *   （framesCapable 下传）。判法与 toast 单份在 hooks/use-frames-gate，连接
 *   上报了就零请求不多拦
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { serializeSteps, type UitestStep } from "@tianshu/core/uitest/schema";
import { UITEST_FRAMES_CAPABILITY } from "@tianshu/protocol";
import {
  ArrowLeft,
  Bell,
  BellOff,
  CircleAlert,
  Download,
  History,
  Loader2,
  Pencil,
  Play,
  RefreshCw,
  Undo2,
  Users,
} from "lucide-react";
import IconTooltip from "@/components/common/icon-tooltip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { WorkspaceApi } from "@/domains/ai/api/workspace.api";
import { formatDateTime } from "@/domains/ai/automation/lib/run-display";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import ServerApi, {
  type ConnectionView,
} from "@/domains/ai/server/api/server.api";
import TeamApi from "@/domains/ai/server/api/team.api";
import { UitestApi } from "../api/uitest.api";
import UitestRunApi, {
  type FollowTargetType,
  type TeamFlakeSummaryRow,
} from "../api/uitest-run.api";
import CaseLibraryApi, {
  type CentralCaseDetail,
  type CentralCaseSummary,
  CaseVersionConflictError,
} from "../api/case-library.api";
import { invalidateAfterCaseWrite } from "../hooks/invalidate-after-case-write";
import { useFramesGate } from "../hooks/use-frames-gate";
import { countSteps, parseStepsOrEmpty } from "../lib/display";
import StepsEditor from "./editor/steps-editor";
import {
  firstIncompleteStep,
  stepsDraftError,
  stepsReadOnlyNote,
  stepsSourceError,
} from "./editor/step-forms";
import { HOVER_CLASS, LIST_FRAME_CLASS } from "./ui-classes";
import { StatusPill } from "./status-pill";
import { StepList } from "./step-list";
import TeamRunPanel from "./TeamRunPanel";
import TeamVaultPanel from "./TeamVaultPanel";

/** 心跳间隔（≤60s 规则上限内取 45s——被控端租约 TTL 90s，一次丢拍不断租） */
const LEASE_HEARTBEAT_MS = 45_000;

/** 近窗宽度常量复刻（工程版批 6 EN15 的批内裁定：不跨层 import 运行面——同源
 * @tianshu/core/uitest/flake-summary FLAKE_WINDOW=10，窗口变更须双改） */
const FLAKE_WINDOW = 10;

export interface TeamLibraryPanelProps {
  /** 「在团队区打开」跳转焦点（CaseListView 发布行携带）：列表到手后命中
   *  即自动开详情并回调消费，避免往返残留重复触发；没命中也回调消费并
   *  toast 说明找不到（DR 批4 Task 11，裁定 B4-28） */
  focusCaseId?: string | null;
  /** 焦点消费回调（TeamView 删掉 URL 的 focus 参数） */
  onFocusConsumed?: () => void;
}

/** 面板展示相位（五态 + 加载/失败中间态） */
type TeamPhase =
  | "disconnected"
  | "no-capability"
  | "loading"
  | "load-error"
  | "unclaimed"
  | "invalid-identity"
  | "registered";

/** 铃铛乐观态 hook（四期五线 T3，spec 2026-11-30 §3）：following 态=
 *  followList 行集（服务端真相）∪ 本地乐观覆盖；toggle 即翻转覆盖 +
 *  followToggle {targetType, targetId}，成功失效 followList（真相收敛）+
 *  toast、失败清覆盖（回滚）+ 错误 toast（铃铛回到翻转前态）。同 key
 *  in-flight 钳制（重复点击零请求）。用例行/调度行共用本 hook 的
 *  following/toggle——两粒度（case/schedule）同面（R106）。乐观覆盖键
 *  含 connId（五线终审记账核销）：连接切换瞬间旧连接的 in-flight 覆盖
 *  不再错染新连接同 id 行（查询键/失效键本就含 connId，此处对齐）。 */
function useFollowBell(
  connId: string,
  followingKeys: Set<string>,
): {
  following: (targetType: FollowTargetType, targetId: string) => boolean;
  toggle: (targetType: FollowTargetType, targetId: string) => void;
} {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const pendingRef = useRef<Set<string>>(new Set());

  const clearOverride = useCallback((key: string) => {
    setOverrides((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const following = useCallback(
    (targetType: FollowTargetType, targetId: string) =>
      overrides[`${connId}:${targetType}:${targetId}`] ??
      followingKeys.has(`${targetType}:${targetId}`),
    [connId, overrides, followingKeys],
  );

  const toggle = useCallback(
    (targetType: FollowTargetType, targetId: string) => {
      // 覆盖键含 connId（连接切换旧连接 in-flight 覆盖不错染新连接同
      // id 行——五线终审记账核销）；followingKeys 判定键保持行键形
      // （行集本身经 queryKey connId 域内）；in-flight 钳制键保持连接
      // 无关（保守去重，语义不变）
      const key = `${connId}:${targetType}:${targetId}`;
      const rowKey = `${targetType}:${targetId}`;
      if (pendingRef.current.has(rowKey)) return;
      const next = !(overrides[key] ?? followingKeys.has(rowKey));
      pendingRef.current.add(rowKey);
      // 乐观翻转先行
      setOverrides((prev) => ({ ...prev, [key]: next }));
      void UitestRunApi.followToggle({ targetType, targetId }, connId)
        .then(async () => {
          toast.success(
            next ? t("uitest:team.followOk") : t("uitest:team.unfollowOk"),
          );
          await queryClient.invalidateQueries({
            queryKey: ["uitest", "teamFollows", connId],
          });
          clearOverride(key);
        })
        .catch((e: unknown) => {
          // 失败回滚：清覆盖即回到翻转前态（服务端真相未变，列表不重拉）
          clearOverride(key);
          toast.error(
            t("uitest:team.followFailed", { message: mapIpcError(e) }),
          );
        })
        .finally(() => {
          pendingRef.current.delete(rowKey);
        });
    },
    [connId, overrides, followingKeys, t, queryClient, clearOverride],
  );

  return { following, toggle };
}

/** 用例抖动徽标（工程版批 6 EN15；DR 批4 Task 11 起徽标本体是 StatusPill 的
 *  「不稳定」，裁定 B4-26）：flaky=false 零渲染（稳定失败/全通过不打扰）；
 *  tooltip 两句——近窗失败统计，retryCount===0（未配置重试）时追加「建议
 *  配置重试」联动提示（retryCount 由 flake-summary 端点随行附带）。徽标直接做
 *  IconTooltip（TooltipTrigger asChild）的子元素：Slot 把处理器、data-state 与
 *  ref 合并到它上面，StatusPill 透传到 DOM；tabIndex=0 让键盘聚焦也出提示
 *  （旧的 FlakeBadge 只有悬停能出——DR 批4 修复波 B-1 顺带的改进） */
function FlakePill({ row }: { row: TeamFlakeSummaryRow }) {
  const { t } = useTranslation(["uitest"]);
  if (!row.flaky) return null;
  const label = `${t("uitest:flakeTooltip", {
    failed: row.failedCount,
    window: FLAKE_WINDOW,
  })}${row.retryCount === 0 ? ` ${t("uitest:flakeRetryHint")}` : ""}`;
  return (
    <IconTooltip label={label} side="top">
      <StatusPill status="flaky" tabIndex={0} />
    </IconTooltip>
  );
}

/** 已注册团队用例行（名/版本/修改人/软锁徽标；行点击开详情）。行内
 *  「拉取到本地」（R68 UI 入口，终审 I1）：调 uitest:casePullFromTeam
 *  编排通道——workspaceId 取 workspaces 首个（CaseListView 同款口径）；
 *  R68 幂等双用途：本地无该 centralId 行新建缓存行 / 有则刷新五字段，
 *  created 分流两文案（不承诺新建）。行内关注铃铛（四期五线 T3，case
 *  粒度）：乐观更新+失败回滚，能力门随 runCapable（通知是执行面伴生
 *  R105——capability 沿 uitestRun 不新开）。「运行」过混版本门控（FG 批：
 *  连接没上报 uitestFrames 时带 frames 的用例不交给它跑，useFramesGate） */
function CentralCaseRow({
  row,
  flake,
  connId,
  workspaceId,
  runCapable,
  framesCapable,
  following,
  onToggleFollow,
  onOpen,
}: {
  row: CentralCaseSummary;
  /** 抖动聚合行（面板级批量查询按 centralCaseId 命中；undefined=无数据
   *  不渲染徽章——retryCount 由端点随行附带） */
  flake: TeamFlakeSummaryRow | undefined;
  connId: string;
  workspaceId: number | undefined;
  /** 「运行」按钮门（uitestRun 能力——caseRun 受理面，R100） */
  runCapable: boolean;
  /** 连接的运行时能力含 uitestFrames（FG 批混版本门控——假时带 frames 的
   *  用例不交给这个服务端跑） */
  framesCapable: boolean;
  /** 关注态（followList+行合并判定经 useFollowBell）；
   *  undefined=未接铃铛（能力门外）即不渲染 */
  following?: boolean;
  onToggleFollow?: () => void;
  onOpen: () => void;
}) {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  const [pulling, setPulling] = useState(false);
  const [running, setRunning] = useState(false);
  const framesGate = useFramesGate(connId, framesCapable);

  /** 单用例立即跑（R100 member 可，202 受理）：受理 toast「已提交，运行
   *  列表稍后可见」+ 失效团队 run 列表（前缀键——带筛选变体一并刷新）；
   *  混版本门控（FG 批）在受理之前——拦下只 toast、不发请求 */
  async function handleCaseRun() {
    setRunning(true);
    try {
      if (!(await framesGate.allowsCentralCases([row.id], () => row.name))) {
        return;
      }
      await UitestRunApi.caseRun(row.id, connId);
      toast.success(t("uitest:team.caseRunSubmitted"));
      await queryClient.invalidateQueries({ queryKey: ["uitest", "teamRuns"] });
    } catch (e) {
      toast.error(t("uitest:team.actionFailed", { message: mapIpcError(e) }));
    } finally {
      setRunning(false);
    }
  }

  /** 拉取（幂等）：成功后经 invalidateAfterCaseWrite 失效用例列表、运行记录
   *  列表与版本历史——拉取经 upsertCentralCache 把团队侧的用例名写回本地
   *  缓存行（运行记录页的行 JOIN 的是用例行的当前值，只失效用例列表的话旧
   *  用例名在那一页要留到缓存过期，台账 P3-139），内容变了还会多一版；失败
   *  toast 携 mapIpcError 原文 */
  async function handlePull() {
    if (workspaceId === undefined) return;
    setPulling(true);
    try {
      const result = await UitestApi.casePullFromTeam({
        centralCaseId: row.id,
        connId,
        workspaceId,
      });
      if (result.credentialSkipped === true) {
        // R83：中心凭据软删跳过对齐——用例照常落库不挂接，本地保留副本
        toast.warning(t("uitest:team.credentialSkippedToast"));
      } else {
        toast.success(
          result.created
            ? t("uitest:team.pullOk")
            : t("uitest:team.pullRefreshed"),
        );
      }
      await invalidateAfterCaseWrite(queryClient);
    } catch (e) {
      toast.error(t("uitest:team.actionFailed", { message: mapIpcError(e) }));
    } finally {
      setPulling(false);
    }
  }

  return (
    <div
      data-testid={`team-case-row-${row.id}`}
      className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-primary-subtle"
      onClick={onOpen}
    >
      <div className="min-w-0 flex-1">
        {/* 徽标渲染的是 div：这里不能再是 <p>（div 不能嵌在 p 里——React 开发态
            告警，DR 批4 修复波 B-5） */}
        <div className="flex flex-wrap items-center gap-1.5 truncate text-sm font-medium text-foreground">
          {row.name}
          {row.editing !== null && (
            <Badge
              data-testid="team-lease-badge"
              variant="outline"
              className="border-primary/30 px-1.5 py-0 font-medium text-primary"
            >
              {t("uitest:team.editingBadge", {
                name: row.editing.displayName,
              })}
            </Badge>
          )}
          {/* 抖动徽标（EN15）：近窗统计与重试建议在 tooltip 里 */}
          {flake !== undefined && <FlakePill row={flake} />}
        </div>
        <p className="flex flex-wrap items-center gap-x-1.5 truncate text-xs text-muted-foreground">
          <span>{t("uitest:team.versionLabel", { version: row.version })}</span>
          <span>
            {t("uitest:team.lastModifiedBy", { name: row.lastModifiedBy })}
          </span>
          <span>{formatDateTime(row.lastModifiedAt)}</span>
        </p>
      </div>
      {/* 关注铃铛（四期五线 T3，case 粒度；能力门随 runCapable R105） */}
      {runCapable && onToggleFollow !== undefined && (
        <Button
          variant="ghost"
          size="sm"
          data-testid={`team-case-follow-${row.id}`}
          className="h-7 w-7 shrink-0 p-0 hover:bg-primary-subtle hover:text-primary"
          aria-label={
            following
              ? t("uitest:team.followingButton")
              : t("uitest:team.followButton")
          }
          onClick={(e) => {
            e.stopPropagation();
            onToggleFollow();
          }}
        >
          {following ? (
            <Bell className="h-3.5 w-3.5 text-primary" />
          ) : (
            <BellOff className="h-3.5 w-3.5" />
          )}
        </Button>
      )}
      {/* 运行按钮（R100 单用例立即跑——uitestRun 能力门在父面收口） */}
      {runCapable && (
        <Button
          variant="outline"
          size="sm"
          className={`h-7 shrink-0 ${HOVER_CLASS}`}
          disabled={running}
          aria-label={t("uitest:team.caseRunButton")}
          onClick={(e) => {
            e.stopPropagation();
            void handleCaseRun();
          }}
        >
          {running ? (
            <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
          ) : (
            <Play className="mr-1 h-3.5 w-3.5" />
          )}
          {t("uitest:team.caseRunButton")}
        </Button>
      )}
      <Button
        variant="outline"
        size="sm"
        className={`h-7 shrink-0 ${HOVER_CLASS}`}
        disabled={pulling || workspaceId === undefined}
        aria-label={t("uitest:team.pullButton")}
        onClick={(e) => {
          e.stopPropagation();
          void handlePull();
        }}
      >
        {pulling ? (
          <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
        ) : (
          <Download className="mr-1 h-3.5 w-3.5" />
        )}
        {t("uitest:team.pullButton")}
      </Button>
    </div>
  );
}

/** 步骤编辑器（第三批 Task 2 换装，spec §2）：内核=StepsEditor 表单⇄JSON
 *  双模式（双模式同步/切换校验/undo 栈单份在 StepsEditor 组件内，语义
 *  对齐 CaseDetailView——本面零复制）；草稿源=detail.stepsJson 解析出的
 *  steps（保存时 serializeSteps 回写，patch { stepsJson } 形状不变），
 *  保存前置完整度门（firstIncompleteStep 单源，本地面同款 toast 拦截）。
 *  软锁生命周期挂本组件：进面 acquire（他人占用 → occupant 徽标，非排他
 *  不阻断）→ 心跳续租 → 卸载 release。录制相关 props（onToggleRecord/
 *  onPickAssert/recording）团队版不传（可选 props，无编排态）；草稿随
 *  组件卸载重置（换页/退出编辑全新挂载），冲突刷新 detail 不重置——
 *  保持用户编辑以新 expectedVersion 重试（与旧 Textarea 草稿同语义）。
 *  PA 批 4b 终审修复波（终审 I-1）：保存入口另有一道保险——草稿基准
 *  （当前 detail.stepsJson）解析不了时直接拒绝，不发更新请求；详情面的
 *  「编辑步骤」入口此时已收走，这一道管的是「编辑中详情刷新成解析不了
 *  的步骤」（保存撞 409 冲突刷新）：旧草稿不能再写回去覆盖对方的步骤。
 *  PA 批 4b 合并后补充修复（台账 P3-12）：完整度门之后再过一遍
 *  parseSteps（stepsDraftError，本地面 CaseDetailView 同款）——完整度门
 *  不镜像的 schema 规则（上传文件名含 / 或反斜杠、内容长度上限等）不再
 *  经表单模式落库，toast 带原因、保持编辑态。混版本门控（FG 批，台账 P2-9）
 *  排在 schema 校验之后、发请求之前：连接没上报 uitestFrames 而草稿带 frames
 *  → 拦下保持编辑态（存进去会被剥掉 frames 落到主 frame，可能假绿） */
function CentralCaseEditor({
  connId,
  detail,
  framesCapable,
  onSaved,
  onConflict,
  onCancel,
}: {
  connId: string;
  detail: CentralCaseDetail;
  /** 连接的运行时能力含 uitestFrames（FG 批混版本门控——假时带 frames 的
   *  步骤草稿不存给这个服务端） */
  framesCapable: boolean;
  onSaved: () => void;
  onConflict: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation(["uitest", "common"]);
  const framesGate = useFramesGate(connId, framesCapable);
  // 结构化草稿（惰性初始化：detail 引用刷新不重置草稿——冲突重试保持）
  const [draftSteps, setDraftSteps] = useState<UitestStep[]>(() =>
    parseStepsOrEmpty(detail.stepsJson),
  );
  const [saving, setSaving] = useState(false);
  const [occupant, setOccupant] = useState<{
    displayName: string;
    since: string;
  } | null>(null);

  useEffect(() => {
    let gone = false;
    CaseLibraryApi.lease(detail.id, connId)
      .then((r) => {
        if (!gone && r.occupant !== null) setOccupant(r.occupant);
      })
      .catch(() => {});
    const timer = setInterval(() => {
      CaseLibraryApi.leaseHeartbeat(detail.id, connId).catch(() => {});
    }, LEASE_HEARTBEAT_MS);
    return () => {
      gone = true;
      clearInterval(timer);
      CaseLibraryApi.leaseRelease(detail.id, connId).catch(() => {});
    };
  }, [detail.id, connId]);

  async function handleSave() {
    // 保险（终审修复波）：草稿基准解析不了——解析失败会被吞成空草稿，
    // 完整度门对空数组放行，写回去就是把步骤清成 "[]"（版本 +1）
    const sourceError = stepsSourceError(detail.stepsJson);
    if (sourceError !== null) {
      toast.error(stepsReadOnlyNote(t, sourceError));
      return;
    }
    // 完整度门（firstIncompleteStep 单源——CaseDetailView 保存闸共用）
    const incomplete = firstIncompleteStep(draftSteps);
    if (incomplete !== null) {
      toast.error(
        t("uitest:editor.incomplete", {
          index: incomplete.index + 1,
          reason: t(`uitest:editor.${incomplete.reason}`),
        }),
      );
      return;
    }
    // schema 校验（PA 批 4b 合并后补充修复，台账 P3-12；本地面同款）：过
    // 不了 schema 的步骤落库后详情即转只读，编辑器里没有修复出口——在这
    // 里拦下、保持编辑态让用户就地改
    const draftError = stepsDraftError(draftSteps);
    if (draftError !== null) {
      toast.error(t("uitest:editor.stepsInvalid", { message: draftError }));
      return;
    }
    // 混版本门控（FG 批，台账 P2-9）：当前服务端不认得 frames 而草稿用到了——
    // 拦下、保持编辑态（toast 由 useFramesGate 出）
    if (!framesGate.allowsSteps(draftSteps)) return;
    setSaving(true);
    try {
      await CaseLibraryApi.update(
        {
          id: detail.id,
          expectedVersion: detail.version,
          patch: { stepsJson: serializeSteps(draftSteps) },
        },
        connId,
      );
      toast.success(t("uitest:team.stepsSaved"));
      onSaved();
    } catch (e) {
      if (e instanceof CaseVersionConflictError) {
        toast.error(
          t("uitest:team.conflict", {
            name: e.lastModifiedBy,
            version: e.version,
          }),
        );
        onConflict();
      } else {
        toast.error(t("uitest:team.actionFailed", { message: mapIpcError(e) }));
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div data-testid="team-case-editor" className="flex flex-col gap-3">
      {occupant !== null && (
        <Badge
          data-testid="team-editor-lease-badge"
          variant="outline"
          className="border-primary/30 px-1.5 py-0 font-medium text-primary"
        >
          {t("uitest:team.editingBadge", { name: occupant.displayName })}
        </Badge>
      )}
      {/* JSON 模式非法文本不上抛（父层持最近合法草稿，StepsEditor 终审
          #3 语义）——保存禁用条件仅 saving，双模式保存语义与本地面一致 */}
      <StepsEditor steps={draftSteps} onChange={setDraftSteps} />
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          {t("common:cancel")}
        </Button>
        <Button size="sm" disabled={saving} onClick={() => void handleSave()}>
          {saving ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            t("uitest:detail.save")
          )}
        </Button>
      </div>
    </div>
  );
}

/** 版本历史（versions 倒序快照链）：列表 + 行内回滚（目标版快照为新
 *  version 追加，乐观锁同 update——expectedVersion 带当前 version）。
 *  回滚只还原版本表列集（name/baseUrl/stepsJson），按钮文案不含「还原
 *  全部字段」语义。onRollbackApplied：回滚成功回调（编辑器竞争收口
 *  P2-7——详情段用于丢弃激活中的编辑草稿） */
function VersionHistorySection({
  connId,
  caseId,
  currentVersion,
  onRollbackApplied,
}: {
  connId: string;
  caseId: string;
  currentVersion: number;
  onRollbackApplied?: () => void;
}) {
  const { t } = useTranslation(["uitest", "common"]);
  const queryClient = useQueryClient();
  const [rolling, setRolling] = useState<number | null>(null);
  const versionsQuery = useQuery({
    queryKey: ["uitest", "centralCaseVersions", connId, caseId],
    queryFn: () => CaseLibraryApi.versions(caseId, connId),
  });

  const handleRollback = async (targetVersion: number) => {
    setRolling(targetVersion);
    try {
      const next = await CaseLibraryApi.rollback(
        { caseId, targetVersion, expectedVersion: currentVersion },
        connId,
      );
      toast.success(t("uitest:team.rollbackOk", { version: next.version }));
      onRollbackApplied?.();
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "centralCaseVersions", connId, caseId],
      });
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "centralCase", connId, caseId],
      });
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "centralCases", connId],
      });
    } catch (e) {
      if (e instanceof CaseVersionConflictError) {
        toast.error(
          t("uitest:team.conflict", {
            name: e.lastModifiedBy,
            version: e.version,
          }),
        );
        await queryClient.invalidateQueries({
          queryKey: ["uitest", "centralCase", connId, caseId],
        });
      } else {
        toast.error(t("uitest:team.actionFailed", { message: mapIpcError(e) }));
      }
    } finally {
      setRolling(null);
    }
  };

  return (
    <div className="space-y-1.5">
      <h3 className="text-sm font-medium text-foreground">
        <History className="mr-1 inline h-4 w-4 text-muted-foreground" />
        {t("uitest:team.versionsTitle")}
      </h3>
      {versionsQuery.isError ? (
        <p className="text-sm text-destructive">
          {t("uitest:team.versionsLoadFailed", {
            message: mapIpcError(versionsQuery.error),
          })}
        </p>
      ) : versionsQuery.isPending ? (
        <div className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t("common:loading")}
        </div>
      ) : versionsQuery.data.length === 0 ? (
        <p className="py-2 text-sm text-muted-foreground">
          {t("uitest:team.versionsEmpty")}
        </p>
      ) : (
        versionsQuery.data.map((row) => (
          <div
            key={row.version}
            data-testid={`team-version-row-${row.version}`}
            className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-primary-subtle"
          >
            <Badge
              variant="outline"
              className="border-primary/30 px-1.5 py-0 font-medium text-primary"
            >
              {t("uitest:team.versionLabel", { version: row.version })}
            </Badge>
            <span className="min-w-0 flex-1 truncate text-foreground">
              {row.name}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {t("uitest:team.lastModifiedBy", { name: row.modifiedBy })} ·{" "}
              {formatDateTime(row.modifiedAt)}
            </span>
            <Button
              variant="outline"
              size="sm"
              className={`h-7 shrink-0 px-2 text-xs ${HOVER_CLASS}`}
              aria-label={t("uitest:team.rollbackButton")}
              disabled={rolling !== null}
              onClick={() => void handleRollback(row.version)}
            >
              {rolling === row.version ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Undo2 className="h-3.5 w-3.5" />
              )}
              {t("uitest:team.rollbackButton")}
            </Button>
          </div>
        ))
      )}
    </div>
  );
}

/** 中心用例详情（复用只读步骤清单 StepList + 编辑器切换）：信息行
 *  （baseUrl/版本/最近修改人）+ 步骤区 + 版本历史 */
function CentralCaseDetailSection({
  connId,
  caseId,
  framesCapable,
  onBack,
}: {
  connId: string;
  caseId: string;
  /** 连接的运行时能力含 uitestFrames（FG 批混版本门控——透传给编辑器） */
  framesCapable: boolean;
  onBack: () => void;
}) {
  const { t } = useTranslation(["uitest", "common"]);
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  // 编辑态 ref 镜像（P2 终审修 3）：onRollbackApplied 若闭包捕获渲染代
  // editing，在途回滚窗口（点击回滚后、回调前用户点「编辑步骤」）持旧
  // 闭包 editing=false 不弃稿——新草稿以回滚前 stepsJson 起草却以回滚后
  // expectedVersion 提交可覆盖回滚；render 时同步 ref，回调改读当前值
  const editingRef = useRef(editing);
  editingRef.current = editing;
  const detailQuery = useQuery({
    queryKey: ["uitest", "centralCase", connId, caseId],
    queryFn: () => CaseLibraryApi.get(caseId, connId),
    retry: false,
  });
  // 草稿来源解析不了（终审修复波，终审 I-1；按 stepsJson 记忆化）：详情面
  // 转只读——不出「编辑步骤」（JSON 模式入口随之不出），标题下给出带原因
  // 的说明。不是字符串（异常的行）同按解析失败处理
  const detailStepsJson = detailQuery.data?.stepsJson;
  const stepsError = useMemo(
    () => stepsSourceError(detailStepsJson),
    [detailStepsJson],
  );

  const refreshAll = useCallback(async () => {
    await queryClient.invalidateQueries({
      queryKey: ["uitest", "centralCase", connId, caseId],
    });
    await queryClient.invalidateQueries({
      queryKey: ["uitest", "centralCaseVersions", connId, caseId],
    });
    await queryClient.invalidateQueries({
      queryKey: ["uitest", "centralCases", connId],
    });
  }, [queryClient, connId, caseId]);

  if (detailQuery.isError) {
    return (
      <div className="flex flex-col items-center gap-3 py-6">
        <p className="text-sm text-destructive">
          {t("uitest:team.listLoadFailed", {
            message: mapIpcError(detailQuery.error),
          })}
        </p>
        <Button
          variant="outline"
          size="sm"
          className={HOVER_CLASS}
          onClick={() => void detailQuery.refetch()}
        >
          <RefreshCw className="mr-1 h-3.5 w-3.5" />
          {t("uitest:list.retry")}
        </Button>
      </div>
    );
  }
  const detail = detailQuery.data;
  if (detail === undefined) {
    return (
      <div className="flex justify-center py-6">
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
      </div>
    );
  }
  return (
    <div data-testid="team-case-detail" className="space-y-3">
      <div className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="sm"
          className={`h-7 ${HOVER_CLASS}`}
          aria-label={t("uitest:detail.back")}
          onClick={onBack}
        >
          <ArrowLeft className="h-4 w-4" />
          {t("uitest:detail.back")}
        </Button>
        <h3 className="truncate text-sm font-semibold text-foreground">
          {detail.name}
        </h3>
        {detail.editing !== null && (
          <Badge
            variant="outline"
            className="border-primary/30 px-1.5 py-0 font-medium text-primary"
          >
            {t("uitest:team.editingBadge", {
              name: detail.editing.displayName,
            })}
          </Badge>
        )}
      </div>
      <div className="space-y-1 rounded-lg border border-border/50 p-3 text-xs text-muted-foreground">
        <p>
          {t("uitest:team.infoBaseUrl")}：{detail.baseUrl}
        </p>
        <p className="flex flex-wrap gap-x-3">
          <span>
            {t("uitest:team.infoVersion")}：
            {t("uitest:team.versionLabel", { version: detail.version })}
          </span>
          <span>
            {t("uitest:team.infoLastModifiedBy")}：{detail.lastModifiedBy}
          </span>
          <span>{formatDateTime(detail.lastModifiedAt)}</span>
        </p>
      </div>
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-medium text-foreground">
            {t("uitest:detail.stepsTitle")}
            <span className="ml-1.5 text-xs font-normal text-muted-foreground">
              {t("uitest:detail.stepsCount", {
                count: countSteps(detail.stepsJson),
              })}
            </span>
          </h3>
          {!editing && stepsError === null && (
            <Button
              variant="ghost"
              size="sm"
              className={`h-7 ${HOVER_CLASS}`}
              onClick={() => setEditing(true)}
            >
              <Pencil className="h-4 w-4" />
              {t("uitest:detail.editSteps")}
            </Button>
          )}
        </div>
        {stepsError !== null && (
          <p
            data-testid="steps-readonly-note"
            className="text-xs text-destructive"
          >
            {stepsReadOnlyNote(t, stepsError)}
          </p>
        )}
        {editing ? (
          <CentralCaseEditor
            connId={connId}
            detail={detail}
            framesCapable={framesCapable}
            onSaved={() => {
              setEditing(false);
              void refreshAll();
            }}
            onConflict={() => void refreshAll()}
            onCancel={() => setEditing(false)}
          />
        ) : (
          // 解析不了时不画清单（裁定 B4-27 以正文为准）：说明已经在上面那一句，
          // 有步骤却解析不了的用例不该显示清单的「暂无步骤」空态
          stepsError === null && (
            <StepList
              steps={parseStepsOrEmpty(detail.stepsJson)}
              groups={null}
              onSelect={null}
              emptyText={t("uitest:timeline.empty")}
            />
          )
        )}
      </div>
      <VersionHistorySection
        connId={connId}
        caseId={detail.id}
        currentVersion={detail.version}
        onRollbackApplied={() => {
          // 编辑器与回滚竞争收口（P2-7）：回滚刷新 detail 但编辑器草稿
          // 保留——旧草稿随后以新 expectedVersion 提交可覆盖回滚；编辑
          // 态激活即弃稿复位 + 提示（读 editingRef——在途回滚窗口闭包
          // 不持过期 editing）；失败路径不触本回调（草稿不丢）
          if (!editingRef.current) return;
          setEditing(false);
          toast.warning(t("uitest:team.rollbackDraftDropped"));
        }}
      />
    </div>
  );
}

export default function TeamLibraryPanel({
  focusCaseId,
  onFocusConsumed,
}: TeamLibraryPanelProps) {
  const { t } = useTranslation(["uitest", "common"]);
  const [selectedConnId, setSelectedConnId] = useState<string | null>(null);
  const [openCaseId, setOpenCaseId] = useState<string | null>(null);

  const connsQuery = useQuery({
    // 与主机页连接注册表同键同源（ServerConsoleView 同款查询），缓存共享
    queryKey: ["server", "connections"],
    queryFn: () => ServerApi.listConnections(),
    refetchInterval: 5_000,
  });
  /** 已配置成员身份的连接（R72 选择器候选） */
  const teamConns = useMemo(
    () =>
      (connsQuery.data?.connections ?? []).filter(
        (c) => typeof c.memberAk === "string" && c.memberAk.length > 0,
      ),
    [connsQuery.data],
  );
  // 恰一条自动选中并隐藏选择器（R72）；多条/零条等显式交互。滞留修复
  // （P2-7）：所选连接已不在候选列表（成员 AK 被移除/连接删除）→ 自动
  // 切第一条（列表空置 null 回未连接态）——不再滞留失格选择；openCaseId
  // 同步复位（P2 终审修 1）：否则详情区以新 connId 查旧连接的 caseId →
  // 404（手动切换选择器同款收口）
  useEffect(() => {
    if (
      selectedConnId !== null &&
      !teamConns.some((c) => c.id === selectedConnId)
    ) {
      setSelectedConnId(teamConns.length > 0 ? teamConns[0].id : null);
      setOpenCaseId(null);
      return;
    }
    if (selectedConnId === null && teamConns.length === 1) {
      setSelectedConnId(teamConns[0].id);
    }
  }, [teamConns, selectedConnId]);
  const selectedConn = teamConns.find((c) => c.id === selectedConnId) ?? null;
  const connected = selectedConn !== null && selectedConn.state === "connected";
  // capability 判定用连接运行时上报值（R70；TeamPanel/主机页同款判定法，
  // 勿 import CAPABILITIES 常量）——无能力仅隐团队面且零请求（Review
  // Focus 5：能力门先于 teamInfo 探测，旧 server 零报错）
  const capable =
    connected && (selectedConn?.capabilities ?? []).includes("caseLibrary");
  // 凭据区门（四期四线 T4，spec 2026-11-29 §4）：同款运行时值判定——
  // 无 teamVault 键仅隐凭据区（零请求零报错），团队用例面照旧
  const vaultCapable =
    connected && (selectedConn?.capabilities ?? []).includes("teamVault");
  // 调度/运行两区门（四期三线 T5，spec §6）：同款运行时值判定——无
  // uitestRun 键两区隐藏零报错（scheduleList/runList/caseRun 零请求），
  // 团队用例面照旧
  const runCapable =
    connected && (selectedConn?.capabilities ?? []).includes("uitestRun");
  // 混版本门控（FG 批，台账 P2-9）：同款运行时值判定——连接没上报 uitestFrames
  // 时带 frames 的用例不交给它跑或存（旧服务端 / 陈旧 core dist 会把 frames
  // 静默剥掉、步骤落到主 frame，可能假绿）。只派生、不下结论：四个入口各自
  // 调 hooks/use-frames-gate，拦下时 toast 点名
  const framesCapable =
    connected &&
    (selectedConn?.capabilities ?? []).includes(UITEST_FRAMES_CAPABILITY);

  const infoQuery = useQuery({
    queryKey: ["uitest", "teamInfo", selectedConnId],
    queryFn: () => TeamApi.teamInfo(selectedConnId as string),
    enabled: capable,
    retry: false,
  });
  // 本机成员角色（registered 相位恒有值——TeamRunPanel 权限显示门数据源）
  const teamRole = infoQuery.data?.role;
  const phase: TeamPhase = !capable
    ? connected
      ? "no-capability"
      : "disconnected"
    : infoQuery.isPending
      ? "loading"
      : infoQuery.isError
        ? "load-error"
        : !infoQuery.data.claimed
          ? "unclaimed"
          : infoQuery.data.role === undefined
            ? "invalid-identity"
            : "registered";

  // —— 关注铃铛（四期五线 T3，spec 2026-11-30 §3）：followList 读面 +
  //    useFollowBell 乐观态。能力门随 runCapable（通知是执行面伴生 R105
  //    ——capability 沿 uitestRun 不新开）；未注册相位查询禁用零请求。
  //    following 态= 关注行集与列表行合并判定（不逐行拉取）——键形如
  //    "case:<centralCaseId>"/"schedule:<taskId>"，两粒度共用一套乐观态
  //    （覆盖键含 connId——连接切换旧连接 in-flight 覆盖不错染新连接）
  const followsQuery = useQuery({
    queryKey: ["uitest", "teamFollows", selectedConnId],
    queryFn: () => UitestRunApi.followList(selectedConnId as string),
    enabled: phase === "registered" && runCapable,
  });
  const followingKeys = useMemo(
    () =>
      new Set(
        (followsQuery.data ?? []).map((r) => `${r.targetType}:${r.targetId}`),
      ),
    [followsQuery.data],
  );
  const followBell = useFollowBell(selectedConnId ?? "", followingKeys);

  const listQuery = useQuery({
    queryKey: ["uitest", "centralCases", selectedConnId],
    queryFn: () => CaseLibraryApi.list(selectedConnId as string),
    enabled: phase === "registered",
  });

  // 抖动聚合（工程版批 6 EN15）：中心 list 行集批量拉 server 面——key 带
  // connId（连接域缓存，followsQuery 同款）+ ids 排序串（与行序无关防陈
  // 旧）；非 200（旧 server 无端点/能力缺）自理降级回 []（对齐本地通道
  // 聚合失败回 [] 语义——徽章隐藏不炸列表）；能力门随 runCapable
  // （capability 沿 uitestRun 不新开），未注册相位查询禁用零请求。
  // >200 行整体跳过（批 7 散点收尾裁定：跳过查询比静默 catch 更诚实——
  // 大列表徽章整体缺席优于部分徽章误导；200 与 server flake-summary
  // zod max(200) 同源，FLAKE_WINDOW 的双源标注见文件头常量处）
  const centralIds = useMemo(
    () => (listQuery.data ?? []).map((row) => row.id).sort(),
    [listQuery.data],
  );
  const flakeQuery = useQuery({
    queryKey: ["uitest", "teamFlakes", selectedConnId, centralIds.join(",")],
    queryFn: () =>
      UitestRunApi.flakeSummary(centralIds, selectedConnId as string).catch(
        () => [],
      ),
    enabled:
      phase === "registered" &&
      runCapable &&
      centralIds.length > 0 &&
      centralIds.length <= 200,
  });
  const flakeByCase = useMemo(
    () =>
      new Map((flakeQuery.data ?? []).map((row) => [row.centralCaseId, row])),
    [flakeQuery.data],
  );

  // 拉取目标工作空间（终审 I1）：workspaces 首个（CaseListView 同款口径
  // ——列表域无会话选中上下文，deriveCurrentWorkspaceId 的无选中分支同口径）
  const workspacesQuery = useQuery({
    queryKey: ["workspaces"],
    queryFn: () => WorkspaceApi.list(),
  });
  const workspaceId = workspacesQuery.data?.[0]?.id;

  // 「在团队区打开」焦点消费（DR 批4 Task 11，裁定 B4-28 / 台账 P3-78）：注册
  // 相位、列表在手、没在重取、没出错时判一次——命中就开详情；没命中也消费
  // 掉参数（地址不再留着）并 toast 说明找不到（回调由 TeamView 删掉 URL 的
  // focus 参数，往返不残留）。列表还没到、读取失败（等用户点刷新）时不动；
  // 没命中而列表正在重取也不动——挂载时拿到的可能是过期缓存（刚发布、缓存
  // 里还没有的用例；发布那一侧已连带失效本列表，DR 批4 修复波 B-7），等重取
  // 落地再判。命中不等重取：详情另取，列表旧一点无妨。同一个焦点 id 只处理
  // 一次（focusConsumedRef）：参数被回调摘掉后 ref 清空，同一个 id 下次再来
  // 照常处理；参数没被摘掉时列表重取不会再提示第二遍
  const focusConsumedRef = useRef<string | null>(null);
  useEffect(() => {
    if (typeof focusCaseId !== "string" || focusCaseId.length === 0) {
      focusConsumedRef.current = null;
      return;
    }
    if (
      phase !== "registered" ||
      listQuery.data === undefined ||
      listQuery.isError ||
      focusConsumedRef.current === focusCaseId
    ) {
      return;
    }
    if (listQuery.data.some((c) => c.id === focusCaseId)) {
      setOpenCaseId(focusCaseId);
    } else {
      if (listQuery.isFetching) return;
      toast.info(t("uitest:team.focusMissing"));
    }
    focusConsumedRef.current = focusCaseId;
    onFocusConsumed?.();
  }, [
    focusCaseId,
    phase,
    listQuery.data,
    listQuery.isError,
    listQuery.isFetching,
    onFocusConsumed,
    t,
  ]);

  const backToList = useCallback(() => setOpenCaseId(null), []);

  return (
    <section
      data-testid="team-library-panel"
      className="flex flex-1 flex-col gap-3 overflow-y-auto p-3"
    >
      {/* 连接选择器（R72）：多条 memberAk 连接才现身；恰一条自动选中全隐 */}
      {teamConns.length > 1 && (
        <div className="flex items-center gap-2">
          <Label className="text-xs text-muted-foreground">
            {t("uitest:team.selectLabel")}
          </Label>
          <Select
            value={selectedConnId ?? ""}
            onValueChange={(v) => {
              setSelectedConnId(v);
              setOpenCaseId(null);
            }}
          >
            <SelectTrigger className="h-8 w-56">
              <SelectValue placeholder={t("uitest:team.selectPlaceholder")} />
            </SelectTrigger>
            {/* 弹层边框/圆角/阴影由 ui/select.tsx 基类默认携带（border-border/50
                rounded-lg shadow-lg），此处零叠加 */}
            <SelectContent>
              {teamConns.map((c: ConnectionView) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}

      {phase === "disconnected" && (
        <p
          data-testid="team-state-disconnected"
          className="py-6 text-center text-sm text-muted-foreground"
        >
          {t("uitest:team.disconnected")}
        </p>
      )}
      {phase === "no-capability" && (
        <p
          data-testid="team-state-no-capability"
          className="py-6 text-center text-sm text-muted-foreground"
        >
          {t("uitest:team.noCapability")}
        </p>
      )}
      {phase === "loading" && (
        <div className="flex flex-1 items-center justify-center py-6 text-sm text-muted-foreground">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          {t("common:loading")}
        </div>
      )}
      {phase === "load-error" && (
        <div className="flex flex-col items-center gap-3 py-6">
          <CircleAlert className="h-8 w-8 text-destructive/60" />
          <p className="text-sm text-destructive">
            {t("uitest:team.loadFailed", {
              message: mapIpcError(infoQuery.error),
            })}
          </p>
          <Button
            variant="outline"
            size="sm"
            className={HOVER_CLASS}
            onClick={() => void infoQuery.refetch()}
          >
            <RefreshCw className="mr-1 h-3.5 w-3.5" />
            {t("uitest:list.retry")}
          </Button>
        </div>
      )}
      {phase === "unclaimed" && (
        <p
          data-testid="team-state-unclaimed"
          className="py-6 text-center text-sm text-muted-foreground"
        >
          <Users className="mb-1 h-8 w-8 text-muted-foreground/50" />
          <br />
          {t("uitest:team.unclaimed")}
        </p>
      )}
      {phase === "invalid-identity" && (
        <p
          data-testid="team-state-invalid-identity"
          className="py-6 text-center text-sm text-muted-foreground"
        >
          {t("uitest:team.invalidIdentity")}
        </p>
      )}
      {phase === "registered" && selectedConnId !== null && (
        <div className="flex flex-1 flex-col gap-3">
          <div className="flex items-center justify-end">
            <Button
              variant="outline"
              size="sm"
              className={`h-7 ${HOVER_CLASS}`}
              onClick={() => void listQuery.refetch()}
            >
              <RefreshCw
                className={`mr-1 h-4 w-4 ${listQuery.isFetching ? "animate-spin" : ""}`}
              />
              {t("uitest:list.refreshButton")}
            </Button>
          </div>
          {openCaseId !== null ? (
            <CentralCaseDetailSection
              connId={selectedConnId}
              caseId={openCaseId}
              framesCapable={framesCapable}
              onBack={backToList}
            />
          ) : listQuery.isError ? (
            <div className="flex flex-col items-center gap-3 py-6">
              <CircleAlert className="h-8 w-8 text-destructive/60" />
              <p className="text-sm text-destructive">
                {t("uitest:team.listLoadFailed", {
                  message: mapIpcError(listQuery.error),
                })}
              </p>
              <Button
                variant="outline"
                size="sm"
                className={HOVER_CLASS}
                onClick={() => void listQuery.refetch()}
              >
                {t("uitest:list.retry")}
              </Button>
            </div>
          ) : (listQuery.data ?? []).length === 0 ? (
            <p
              data-testid="team-cases-empty"
              className="py-6 text-center text-sm text-muted-foreground"
            >
              {t("uitest:team.empty")}
            </p>
          ) : (
            <div className={LIST_FRAME_CLASS}>
              {(listQuery.data ?? []).map((row) => (
                <CentralCaseRow
                  key={row.id}
                  row={row}
                  flake={flakeByCase.get(row.id)}
                  connId={selectedConnId}
                  workspaceId={workspaceId}
                  runCapable={runCapable}
                  framesCapable={framesCapable}
                  following={followBell.following("case", row.id)}
                  onToggleFollow={
                    runCapable
                      ? () => followBell.toggle("case", row.id)
                      : undefined
                  }
                  onOpen={() => setOpenCaseId(row.id)}
                />
              ))}
            </div>
          )}
          {/* 调度/运行两区（四期三线 T5，spec §6）：uitestRun 能力门在
              能力判定处——无键整区隐藏零报错，团队用例面照旧；role 为
              registered 相位 teamInfo 已证值（undefined 守卫仅类型收口） */}
          {runCapable && teamRole !== undefined && (
            <TeamRunPanel
              connId={selectedConnId}
              role={teamRole}
              framesCapable={framesCapable}
              followingKeys={followingKeys}
              onToggleFollow={followBell.toggle}
            />
          )}
          {/* 凭据管理区（四期四线 T4）：teamVault 能力门在能力判定处——
              无键整区隐藏零报错，团队用例面照旧 */}
          {vaultCapable && <TeamVaultPanel connId={selectedConnId} />}
        </div>
      )}
    </section>
  );
}
