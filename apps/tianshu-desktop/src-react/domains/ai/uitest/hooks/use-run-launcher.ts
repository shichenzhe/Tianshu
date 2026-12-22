// src-react/domains/ai/uitest/hooks/use-run-launcher.ts
/**
 * 发起一次不带实时画面的运行（DR 批4 Task 7；规格 DR23、DR51；裁定 B4-12、B4-20）：
 * 概览「需要关注」每行的「运行」与用例页行内「运行」（Task 14 换过来——台账 P3-86 (1)
 * 同一处）共用的一份。此前用例页的 useRunCase 没有入口守卫、任何结局都弹成功。
 * - observe 显式 false——列表类页面没有实时画面的消费者，缺省 true 会让主进程对
 *   ephemeral page 空转产帧（R18 省流，照 case-row-menu.tsx 里那句）；runStarted 事件
 *   恒发，「最近运行」与运行统计照常刷新。runCase 的 invoke 挂到整次运行结束才返回。
 * - 入口守卫：在途集合放 ref（Set<number>），同一拍连点两次只发起一次；另有一份
 *   state（runningIds，渲染用）。按钮在途用 aria-disabled 而不是原生 disabled——聚焦
 *   它的键盘用户不在运行开始时失焦（台账 P3-90 的做法）。
 * - 结局提示按级别：通过 toast.success、失败或异常 toast.error，文案都是现有的
 *   「重放完成：{{status}}」；发起失败（通道拒绝）toast.error「操作失败：{{message}}」
 *   并回 null。
 * - onFinished：跑完之后的收尾（用例页在这里失效用例列表与运行统计；概览不给——
 *   runFinished 的全局失效 ["uitest"] 已盖到）。它在结局提示之后调用；它抛了也落进
 *   catch、按发起失败提示并回 null。
 * - 返回的对象引用稳定（useMemo / useCallback，闭包读 ref）：用例表的行是 memo 组件，
 *   Task 14 把它当 prop 下传——run 与 isRunning 不随渲染换引用；runningIds 是读 ref
 *   的取值器，拿到的是本次渲染的那份数组（只在在途集合变了时换新数组，用例表据此
 *   useMemo 出 Set）。
 */
import { useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { toast } from "sonner";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { UitestApi, type UitestRunSummary } from "../api/uitest.api";
import { runStatusKey } from "../lib/display";

export interface RunLauncher {
  /** 这个用例的运行从发起到结束为 true */
  isRunning: (caseId: number) => boolean;
  /** 发起一次不带实时画面的运行（observe: false，DR23），跑完按结局提示。回这次运行的
   *  结局；在途被入口守卫挡下、发起或执行失败时回 null */
  run: (caseId: number) => Promise<UitestRunSummary | null>;
  /** 在途的用例 id（渲染用——用例表拿它派生每行的布尔值） */
  runningIds: readonly number[];
}

export interface RunLauncherOptions {
  /** 跑完之后的收尾（拿到这次运行的结局；在结局提示之后调用） */
  onFinished?: (summary: UitestRunSummary) => void | Promise<void>;
}

/** 结局提示（B4-20）：通过是成功级别，失败与异常是错误级别 */
function notifyOutcome(summary: UitestRunSummary, t: TFunction): void {
  const message = t("uitest:list.toastRunDone", {
    status: t(runStatusKey(summary.status)),
  });
  if (summary.status === "passed") {
    toast.success(message);
  } else {
    toast.error(message);
  }
}

export function useRunLauncher(options: RunLauncherOptions = {}): RunLauncher {
  const { t } = useTranslation(["uitest"]);
  // 在途集合（入口守卫的判据）与渲染用的镜像：state 只为让持有者重渲染
  const inFlight = useRef(new Set<number>()).current;
  const [runningIds, setRunningIds] = useState<readonly number[]>([]);
  // 每次渲染更新的最新一份：launch 的闭包不攥着发起那一拍的 t 与 onFinished
  const latest = useRef({ t, onFinished: options.onFinished });
  latest.current = { t, onFinished: options.onFinished };
  // 本次渲染的 runningIds：返回对象上的取值器读它（对象引用才不用跟着变）
  const runningIdsRef = useRef(runningIds);
  runningIdsRef.current = runningIds;

  const launch = useCallback(
    async (caseId: number): Promise<UitestRunSummary | null> => {
      if (inFlight.has(caseId)) return null;
      inFlight.add(caseId);
      setRunningIds([...inFlight]);
      const { t: translate, onFinished } = latest.current;
      try {
        // observe 显式 false（R18 省流）：列表类页面无观察消费者，缺省 true 会让
        // 主进程对 ephemeral page 全程空转产帧
        const summary = await UitestApi.runCase(caseId, { observe: false });
        notifyOutcome(summary, translate);
        await onFinished?.(summary);
        return summary;
      } catch (cause) {
        toast.error(
          translate("uitest:list.actionFailed", {
            message: mapIpcError(cause),
          }),
        );
        return null;
      } finally {
        inFlight.delete(caseId);
        setRunningIds([...inFlight]);
      }
    },
    [inFlight, latest],
  );

  return useMemo<RunLauncher>(
    () => ({
      isRunning: (caseId) => inFlight.has(caseId),
      run: launch,
      get runningIds() {
        return runningIdsRef.current;
      },
    }),
    [inFlight, launch, runningIdsRef],
  );
}
