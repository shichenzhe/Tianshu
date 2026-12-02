/** ui 域路由 handler（自 routes.ts 拆出，逐字迁移零行为变化；
 * 注册见 routes.ts ROUTES 表） */
import { faceDeps } from "../deps";
import {
  ImagePayload,
  UiNotifyParams,
  UiOpenRouteParams,
} from "@tianshu/protocol";
import { BrowserWindow } from "electron";
import {
  asInt,
  bizError,
  ok,
  withUserId,
  type RouteResult,
} from "../route-utils";

export async function handleImage(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as { path?: unknown };
  if (typeof p.path !== "string" || p.path === "") {
    return bizError("5000", "path 参数不合法");
  }
  const payload: ImagePayload | null = await faceDeps().images.readImage(
    p.path,
  );
  if (!payload) {
    return bizError("4040", "图片不存在或不可读");
  }
  return ok(payload);
}

// —— ui-drive 三端点（spec 2026-10-17 §2.1，UD-T1）：控制端驱动被控桌面
// 端 UI——openSession 主窗聚焦+渲染层打开会话、notify toast、openRoute
// 白名单路由跳转。主窗 = BrowserWindow.getAllWindows() 首个（主窗先建
// 不变式，graph-executor notifyNodeStatus 同源取窗口径）；事件经主窗
// webContents.send（isDestroyed 守卫，terminal-ipc 先例）。主窗缺失/已
// 销毁为降级态非错误：返回值如实（opened/notified:false），不抛。——
/** 主窗（getAllWindows 首个）；缺失/已销毁返回 null（调用方降级不抛） */
export function findMainWindow(): BrowserWindow | null {
  const win = BrowserWindow.getAllWindows()[0];
  return win && !win.isDestroyed() ? win : null;
}

/** 主窗聚焦三连（file-window focusMain 同款：最小化先 restore） */
export function focusWindow(win: BrowserWindow): void {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

export async function handleUiOpenSession(body: unknown): Promise<RouteResult> {
  const sessionId = asInt((body as { sessionId?: unknown } | null)?.sessionId);
  if (sessionId == null) {
    return bizError("4040", "会话不存在");
  }
  return withUserId(async (userId) => {
    // 归属校验：他人会话/不存在同报 4040（存在性不泄露，abort/send 同
    // 口径）；getSessionById 抛 SESSION_NOT_FOUND 经兜底映射同码
    await faceDeps().sessions.getSessionById(sessionId, userId);
    const win = findMainWindow();
    if (!win) return ok({ opened: false });
    focusWindow(win);
    win.webContents.send("ui:openSession", { sessionId });
    return ok({ opened: true });
  });
}

export async function handleUiNotify(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as Partial<UiNotifyParams>;
  if (typeof p.title !== "string" || p.title === "") {
    return bizError("5000", "title 参数不合法");
  }
  // 不触用户数据（无 withUserId）；不抢焦点（spec §2.1 仅 openSession 聚焦）
  const win = findMainWindow();
  if (!win) return ok({ notified: false });
  win.webContents.send("ui:notify", {
    title: p.title,
    ...(p.message != null ? { message: p.message } : {}),
  });
  return ok({ notified: true });
}

/** openRoute 白名单（spec §4）：仅 `/module/` 前缀且无穿越段——主进程
 * 第一道校验（非白名单 4005 参数错），渲染层 isSafeModuleRoute（UD-T2）
 * 二次校验双保险，同款语义 UD-T3 上提：裸 startsWith 不够——点段会被
 * 路由器归一（"/module/../login" 归一后 "/login"，前缀穿越）、"//" 空段
 * 归一/协议相对语义歧义，均先拒；".." 段按字面比较（"..foo" 不算）；
 * 查询串（"?" 后）不参与段校验 */
export function isAllowedRoute(path: unknown): path is string {
  if (typeof path !== "string" || !path.startsWith("/module/")) return false;
  const routePart = path.split("?")[0];
  if (routePart.includes("//")) return false;
  return routePart
    .split("/")
    .every((segment) => segment !== "." && segment !== "..");
}

export async function handleUiOpenRoute(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as Partial<UiOpenRouteParams>;
  if (!isAllowedRoute(p.path)) {
    return bizError("4005", "path 必须为 /module/ 前缀的应用内路由");
  }
  const win = findMainWindow();
  if (!win) return ok({ opened: false });
  win.webContents.send("ui:openRoute", { path: p.path });
  return ok({ opened: true });
}
