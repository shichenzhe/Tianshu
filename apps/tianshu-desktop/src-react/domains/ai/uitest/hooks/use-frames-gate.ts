// src-react/domains/ai/uitest/hooks/use-frames-gate.ts
/**
 * 混版本能力门控（FG 批，台账 P2-9；设计 docs/superpowers/specs/
 * 2027-01-02-uitest-frames-capability-gate-design.md §5.5）：带 frames（frame 定位）
 * 的用例只能交给认得 frames 的执行端——旧服务端 / 陈旧的 core dist 会把 frames
 * 静默剥掉、步骤落到主 frame，可能假绿。连接的运行时能力清单里没有 uitestFrames
 * （framesCapable 为假）时，团队面四个入口经本 hook 拦下并 toast、不发请求：
 * - allowsCentralCases：新建调度（所选用例）/ 调度行「立即运行」（该行的
 *   centralCaseIds）/ 用例行「运行」；
 * - allowsSteps：团队区步骤编辑保存（完整度门与 schema 校验之后）。
 * 只在缺能力时才查：framesCapable 为真两个方法都直接放行、零请求。详情的
 * 判读 fail-closed（整批终审 I-1）：404 跳过；其余读不到 / 回包不成形一律按
 * 无法确认拦下——读失败不保证真请求也失败，真请求成功即假绿（与「桌面侧一律
 * fail-closed」及主进程发布口同向）。不拦版本回滚（还原的是本服务端自己的
 * 历史版本）与调度启停（到期触发桌面拦不住，由服务端执行器的守卫兜）。
 * 发布口在主进程另有一道（uitest:casePublishToTeam）。
 */
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { toast } from "sonner";
import { stepsUseFrames } from "@tianshu/core/uitest/schema";
import { RemoteRequestError } from "@/domains/ai/server/api/server.api";
import CaseLibraryApi, {
  type CentralCaseDetail,
} from "../api/case-library.api";

export interface FramesGate {
  /** 这批中心用例当前服务端跑不了（有用到 frames 的），或详情读不到、无从
   *  判（fail-closed）→ 弹 toast、回 false */
  allowsCentralCases: (
    ids: readonly string[],
    nameOf?: (id: string) => string,
  ) => Promise<boolean>;
  /** 这份步骤草稿当前服务端存不了 → 弹 toast、回 false */
  allowsSteps: (steps: readonly unknown[]) => boolean;
}

/** allowsCentralCases 的判读结局：allows = 这批用例当前服务端都跑得了；
 *  blocked = 有确定带 frames 的；unverified = 有读不到 / 回包不成形的
 *  （fail-closed）。两类并存时 blocked 优先——一次调用至多一条 toast，出
 *  可执行的那条（升级服务端） */
export type FramesGateResult =
  { kind: "allows" } | { kind: "blocked" | "unverified"; names: string[] };

/** 用例 id → 显示名（调用方手上有列表行时给，toast 点名用） */
type NameOf = (id: string) => string;

/** 服务端 ErrorCodeEnum.NOT_FOUND：中心用例 get 端点对已删用例回 404 + 信封
 *  code 4040，渲染层 requestCaseLibrary 拆成 RemoteRequestError 携 code
 *  （渲染层不引服务端枚举，字面量钉住） */
const CASE_NOT_FOUND_CODE = "4040";

/** 中心用例原始 stepsJson 是否带 frames。解析不了 / 不是数组都按不带——门控
 *  只替真请求判 frames 这一件事，坏数据交给后面的真请求报它自己的错
 *  （stepsUseFrames 对非数组入参会抛，先判形状再调） */
function jsonUsesFrames(json: string): boolean {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return false;
  }
  return Array.isArray(raw) && stepsUseFrames(raw);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 是否「用例不存在」（已删的用例不会被执行——门控对它无事可做） */
function isCaseNotFound(reason: unknown): boolean {
  return (
    reason instanceof RemoteRequestError && reason.code === CASE_NOT_FOUND_CODE
  );
}

/** 显示名：detail.name（非空串）→ nameOf(id) → id */
function displayName(
  detail: Record<string, unknown> | undefined,
  id: string,
  nameOf?: NameOf,
): string {
  const own = typeof detail?.name === "string" ? detail.name : "";
  return own || nameOf?.(id) || id;
}

/** 单个详情的判读：clean = 不带 frames（含 404 跳过）；blocked = 确定
 *  带 frames；unverified = 无法确认（fail-closed）——读失败（非 404）或
 *  回包不成形（缺、stepsJson 不是字符串） */
type DetailVerdict =
  { kind: "clean" } | { kind: "blocked" | "unverified"; name: string };

function classifyDetail(
  result: PromiseSettledResult<CentralCaseDetail>,
  id: string,
  nameOf?: NameOf,
): DetailVerdict {
  if (result.status === "rejected") {
    // 4040「用例不存在」= 用例已删、不会被执行 → 跳过（调度没有编辑入口，
    // 目标被删后其余用例仍要能跑）；其余读失败 → 无法确认
    return isCaseNotFound(result.reason)
      ? { kind: "clean" }
      : { kind: "unverified", name: displayName(undefined, id, nameOf) };
  }
  const detail = isPlainObject(result.value) ? result.value : undefined;
  if (typeof detail?.stepsJson !== "string") {
    return { kind: "unverified", name: displayName(detail, id, nameOf) };
  }
  return jsonUsesFrames(detail.stepsJson)
    ? { kind: "blocked", name: displayName(detail, id, nameOf) }
    : { kind: "clean" };
}

/** 逐个详情判读，分拣成两份名单（名字已兜底成可显示的） */
function sortVerdicts(
  details: PromiseSettledResult<CentralCaseDetail>[],
  ids: readonly string[],
  nameOf?: NameOf,
): { blocked: string[]; unverified: string[] } {
  const blocked: string[] = [];
  const unverified: string[] = [];
  details.forEach((result, index) => {
    const verdict = classifyDetail(result, ids[index], nameOf);
    if (verdict.kind === "blocked") blocked.push(verdict.name);
    if (verdict.kind === "unverified") unverified.push(verdict.name);
  });
  return { blocked, unverified };
}

/** 这批中心用例的判读结局：逐个拉详情（全部落地才判，不短路）分类——
 *  确定带 frames 的 blocked 优先于无法确认的 unverified，都没有才 allows */
export async function judgeCentralCases(
  connId: string,
  ids: readonly string[],
  nameOf?: NameOf,
): Promise<FramesGateResult> {
  const { blocked, unverified } = sortVerdicts(
    await Promise.allSettled(ids.map((id) => CaseLibraryApi.get(id, connId))),
    ids,
    nameOf,
  );
  if (blocked.length > 0) return { kind: "blocked", names: blocked };
  if (unverified.length > 0) return { kind: "unverified", names: unverified };
  return { kind: "allows" };
}

/** 结局 → toast + 布尔：allows 放行零 toast；拦下弹对应那条文案（一次调用
 *  至多一条：blocked 优先于 unverified，由 judgeCentralCases 保证） */
function settleFramesGate(result: FramesGateResult, t: TFunction): boolean {
  if (result.kind === "allows") return true;
  const names = result.names.join("、");
  toast.error(
    result.kind === "blocked"
      ? t("uitest:team.framesUnsupportedCases", { names })
      : t("uitest:team.framesUnverifiedCases", { names }),
  );
  return false;
}

/** allowsCentralCases：缺能力才逐个拉详情判读，结局 → toast + 布尔 */
function useCentralCasesGate(
  connId: string,
  framesCapable: boolean,
  t: TFunction,
): FramesGate["allowsCentralCases"] {
  return useCallback(
    async (ids, nameOf) => {
      if (framesCapable || ids.length === 0) return true;
      return settleFramesGate(await judgeCentralCases(connId, ids, nameOf), t);
    },
    [connId, framesCapable, t],
  );
}

/** allowsSteps：缺能力且草稿带 frames 才拦 */
function useStepsGate(
  framesCapable: boolean,
  t: TFunction,
): FramesGate["allowsSteps"] {
  return useCallback(
    (steps) => {
      if (framesCapable || !stepsUseFrames(steps)) return true;
      toast.error(t("uitest:team.framesUnsupportedDraft"));
      return false;
    },
    [framesCapable, t],
  );
}

export function useFramesGate(
  connId: string,
  framesCapable: boolean,
): FramesGate {
  const { t } = useTranslation(["uitest"]);
  return {
    allowsCentralCases: useCentralCasesGate(connId, framesCapable, t),
    allowsSteps: useStepsGate(framesCapable, t),
  };
}
