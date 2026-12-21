// src-react/domains/ai/uitest/lib/history-entry.ts
/**
 * 「返回」判据（DR 批2 终审修复 R-17；DR 批3 Task 7 自 views/RunView.tsx 原样
 * 搬出，裁定 B3-18）：运行结果页与用例详情页共用——站内历史里有前一项就
 * 后退（navigate(-1)），没有（直接落在页面上）才去各自的兜底去处（运行结果页
 * 是运行记录页，详情页是用例页）。
 * - historyIndex：react-router 的 getUrlBasedHistory 把站内历史栈的下标放在
 *   window.history.state.idx——本窗口的第一条应用记录是 0，push 才 +1、replace
 *   只换 key 不换下标；拿不到（内存路由、还没初始化）为 null。
 * - hasPreviousEntry：不能只看 location.key——点某一步的 setSearchParams(…,
 *   { replace: true }) 会换 key，直接落在页面上的用户点过一步就会被判成
 *   「站内来过」，后退一格会退到应用之外。所以有下标时以下标为准（0 就是
 *   首项）；拿不到下标（测试里的内存路由）才退回 key 判据（首项的 key 是
 *   default）。react-router 这边的约定由 tests/uitest/run-view-hash-history.test.tsx
 *   钉着。
 */

/** 站内历史栈的下标（浏览器 / hash 历史）；拿不到为 null */
export function historyIndex(): number | null {
  const state: unknown = window.history.state;
  if (typeof state !== "object" || state === null) return null;
  const idx = (state as { idx?: unknown }).idx;
  return typeof idx === "number" ? idx : null;
}

/** 站内历史里有没有可以回去的前一项（R-17） */
export function hasPreviousEntry(locationKey: string): boolean {
  const idx = historyIndex();
  return idx === null ? locationKey !== "default" : idx > 0;
}
