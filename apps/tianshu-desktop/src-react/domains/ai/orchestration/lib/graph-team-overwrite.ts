// src-react/domains/ai/orchestration/lib/graph-team-overwrite.ts
/**
 * 覆盖闸点名之后的处置（裁定 P-66；三个入口——拉取对话框 / 行菜单「拉取更新」/ 冲突对话框
 * 「确认拉取更新」——共用这一份规则）：
 * - 覆盖根图的确认做完之后一律不带 confirmOverwrite 发：主进程按闭包预检回
 *   { needOverwriteConfirm: { names } }（names 是本机镜像行的名字，根在前）。
 * - names 里去掉本次已经确认过根图名字（P-58 / P-52 带丢改动警告的确认句、冲突框内的确认句
 *   都算「已确认过根图」；只提了根图的普通确认句不算）。剩下的 others：
 *   - 非空 → 弹点名确认（只列 others）→ 确认后带 confirmOverwrite: true 重发；取消不重发；
 *   - 空（只有根图、且根图已确认过）→ 不再弹，直接带 confirmOverwrite: true 重发一次。
 * 结果：根图至多确认一次；只有闭包里别的图也有未同步改动时才多一次确认，且那一次带新信息。
 */
import type { GraphTeamPullResult } from "../api/graph-team-library.api";

/** 本次对根图的确认情况：confirmed = 已经确认过覆盖它的本地改动；name = 它在本机的名字
 *  （主进程点名用的是本机镜像行的名字——与中心条目名可能不同） */
export interface OverwriteRoot {
  confirmed: boolean;
  name: string | undefined;
}

/** 一次拉取回包里闸点名的名字（不是闸的结局 / 没有回包 → null） */
export function askedOverwriteNames(
  outcome: GraphTeamPullResult | null,
): string[] | null {
  return outcome !== null && "needOverwriteConfirm" in outcome
    ? outcome.needOverwriteConfirm.names
    : null;
}

/**
 * 闸点名之后还要点名确认的本机工作流：已确认过根图的去掉根图——只看第一个名字。按主进程
 * 契约名单「根在前」，而 rootConfirmed 为真意味着根图本地有未同步改动、必在名单首位（主进程
 * 与渲染层同一判定 lastSyncedLocalVersion !== version），所以这时 names[0] 就是根图：相等即
 * 剥。对不上的情形都是渲染层手里的状态陈旧（根名已改、或根图其实已没有改动）——名字不同
 * 就原样给，失败方向是多问一次；唯一会错剥的是「根图其实已没有改动、且首位恰好是同名的
 * 子图」这一巧合（重发带 confirmOverwrite: true，主进程不再问）。没确认过根图的原样给。
 * 回空数组 = 不用再弹
 */
export function unconfirmedOverwriteNames(
  names: readonly string[],
  root: OverwriteRoot,
): string[] {
  if (!root.confirmed || names[0] !== root.name) {
    return [...names];
  }
  return names.slice(1);
}

/** 闸点名之后（asked = askedOverwriteNames 的结果；null = 不是闸，什么都不做）的处置：
 *  还没确认过的非空 → ask（点名确认，等用户）；空 → resend（直接带 confirmOverwrite: true
 *  重发一次） */
export async function settleOverwriteGate(
  asked: readonly string[] | null,
  root: OverwriteRoot,
  actions: {
    ask: (names: string[]) => void;
    resend: () => Promise<unknown>;
  },
): Promise<void> {
  if (asked === null) {
    return;
  }
  const others = unconfirmedOverwriteNames(asked, root);
  if (others.length > 0) {
    actions.ask(others);
    return;
  }
  await actions.resend();
}
