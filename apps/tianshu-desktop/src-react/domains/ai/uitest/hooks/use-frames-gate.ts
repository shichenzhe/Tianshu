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
 * 只在缺能力时才查：framesCapable 为真两个方法都直接放行、零请求。不拦版本
 * 回滚（还原的是本服务端自己的历史版本）与调度启停（到期触发桌面拦不住，由
 * 服务端执行器的守卫兜）。发布口在主进程另有一道（uitest:casePublishToTeam）。
 */
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { stepsUseFrames } from "@tianshu/core/uitest/schema";
import CaseLibraryApi from "../api/case-library.api";

export interface FramesGate {
  /** 这批中心用例当前服务端跑不了（有用到 frames 的）→ 弹 toast、回 false */
  allowsCentralCases: (
    ids: readonly string[],
    nameOf?: (id: string) => string,
  ) => Promise<boolean>;
  /** 这份步骤草稿当前服务端存不了 → 弹 toast、回 false */
  allowsSteps: (steps: readonly unknown[]) => boolean;
}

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

/** 这批中心用例里原始 stepsJson 带 frames 的——名字按 detail.name → nameOf(id) → id 兜底；
 *  详情拉不到的跳过不拦（后面的真请求会报它自己的错） */
export async function collectFramesBlockedCases(
  connId: string,
  ids: readonly string[],
  nameOf?: (id: string) => string,
): Promise<string[]> {
  const details = await Promise.allSettled(
    ids.map((id) => CaseLibraryApi.get(id, connId)),
  );
  const blocked: string[] = [];
  details.forEach((result, index) => {
    if (result.status !== "fulfilled") return;
    const detail = result.value;
    if (!jsonUsesFrames(detail.stepsJson)) return;
    const id = ids[index];
    blocked.push(detail.name || (nameOf?.(id) ?? id));
  });
  return blocked;
}

export function useFramesGate(
  connId: string,
  framesCapable: boolean,
): FramesGate {
  const { t } = useTranslation(["uitest"]);

  const allowsCentralCases = useCallback(
    async (ids: readonly string[], nameOf?: (id: string) => string) => {
      if (framesCapable || ids.length === 0) return true;
      const blocked = await collectFramesBlockedCases(connId, ids, nameOf);
      if (blocked.length === 0) return true;
      toast.error(
        t("uitest:team.framesUnsupportedCases", {
          names: blocked.join("、"),
        }),
      );
      return false;
    },
    [connId, framesCapable, t],
  );

  const allowsSteps = useCallback(
    (steps: readonly unknown[]) => {
      if (framesCapable || !stepsUseFrames(steps)) return true;
      toast.error(t("uitest:team.framesUnsupportedDraft"));
      return false;
    },
    [framesCapable, t],
  );

  return { allowsCentralCases, allowsSteps };
}
