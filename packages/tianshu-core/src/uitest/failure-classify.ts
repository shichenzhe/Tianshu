// packages/tianshu-core/src/uitest/failure-classify.ts
/**
 * uitest 批失败聚类词表（工程版批 6 EN16，批内裁定 7）：spec 原文
 * 「复用 error-classify.ts 归类」实况偏差回写——chat 词表
 * （AUTH_FAILED/MODEL_NOT_FOUND/...）对 uitest 断言失败/选择器未
 * 命中等无类可归，本模块照其手法（大小写不敏感正则、顺序敏感先
 * 特后泛）另立 uitest 词表。数据源 = replay 摘要 error 位（终态
 * failed 时宿主摘要携带的失败原因文本）；双端同构消费。零依赖。
 */
export type UitestFailureHint =
  | "assertion"
  | "timeout"
  | "network"
  | "navigation"
  | "selector"
  | "credential"
  | "unknown";

/** 顺序敏感：先特后泛（timeout 先于 assertion——断言文本可含「超时」
 * 字样；selector 先于 network——locator 等待文本可能含 net 字样） */
const HINT_RULES: Array<[UitestFailureHint, RegExp]> = [
  ["timeout", /timed?\s*out|timeout/i],
  ["network", /net::err|econnrefused|econnreset|fetch failed|network error|getaddrinfo|enotfound|dns/i],
  ["selector", /waiting for locator|locator resolved|strict mode violation|selector|not attached|element not visible/i],
  ["navigation", /ns_error|navigation|about:blank|goto failed|导航/i],
  ["credential", /凭据|credential|seal|解封|登录态/i],
  ["assertion", /expect|assert|断言|期望|实际|received|predicted/i],
];

export function classifyUitestFailure(errorText: string): UitestFailureHint {
  if (!errorText) return "unknown";
  for (const [hint, re] of HINT_RULES) {
    if (re.test(errorText)) return hint;
  }
  return "unknown";
}
