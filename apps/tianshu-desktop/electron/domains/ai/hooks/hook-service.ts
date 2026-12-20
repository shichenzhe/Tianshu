/**
 * 生命周期 hook 门面——桌面适配层（HK 批，spec 2026-12-19 §5；HK 批 3 Task 2
 * 上收，裁定 R73）：门面本体（审阅制、三作用域配置、载荷与执行、transcript
 * hook 行、近期运行、Stop 续跑、工具 hook 端口、退出结算）是 @tianshu/core/hooks
 * 的宿主无关类 HookHost；本文件只做桌面专属的三件事——
 * 1. 生产依赖装配（Electron appDataHome / Prisma option 表 / 主窗定向广播 /
 *    shell.openPath / 用户级 settings.json 路径 / option 表总开关）；
 * 2. Electron 退出守卫 installQuitGuard（before-quit 拦一道，SessionEnd 结算后放行）；
 * 3. 进程内单例 hooks()（未装配返回 no-op 实例，裁定 R15）。
 * 构造入参 = 生产依赖的覆盖项——未给出的取生产装配（归属校验等安全缺省不可
 * 经「不传」绕过，裁定 R52）。Application.ts 显式
 * setHookService(new HookService({ auditSink }))。
 * 公开面保持上收前的全部导出名（类型自 core re-export）——既有导入方零改动。
 */
import { app, BrowserWindow, shell } from "electron";
import Log from "../../../commons/Log";
import { appDataHome, userSettingsPath } from "../../../commons/paths";
import prisma from "../../../commons/prisma-client";
import {
  getAppOptionMap,
  OPTION_NAMES,
  parseBoolOption,
  type OptionPrismaLike,
} from "../../app-settings/option-store";
import {
  HookHost,
  SESSION_END_BUDGET_MS,
  STOP_HOOK_LIMIT_MESSAGE,
  STOP_HOOK_MAX_CONTINUATIONS,
  createHookConfigFile,
  type HookApprovalDb,
  type HookHostDeps,
} from "@tianshu/core/hooks";
import { extractAssistantText } from "../chat/assistant-text";
import { ownedWorkspaceId } from "../chat/session-record";
import { normalizeWorkspacePath } from "../agent/workspace-path";
import {
  sessionTranscripts,
  workspaceDirectoryOf,
} from "../chat/session-transcript";
import type { SecurityEvent } from "../../../../src-react/domains/security/model/types";
import { createHookConfigLoader } from "./hook-config-loader";
import { createHookExecutors, hookChildEnv } from "./hook-executors";

export {
  HookHost,
  SESSION_END_BUDGET_MS,
  STOP_HOOK_LIMIT_MESSAGE,
  STOP_HOOK_MAX_CONTINUATIONS,
};
export type {
  HookAuditEvent,
  HookHostDeps,
  HookListItem,
  HookRunRecord,
  HooksListView,
  HookStartSource,
  PromptHookVerdict,
} from "@tianshu/core/hooks";

/** 桌面装配入参：生产依赖的覆盖项。db 同时承担总开关读值（option 表 type=app）
 *  与审阅登记（type=hookApproval）；auditSink 是审计链入口（HookAuditEvent 的
 *  结构超集） */
export type HookServiceDeps = Partial<
  Omit<HookHostDeps, "db" | "auditSink">
> & {
  /** option 表（开关 + 审阅）；缺省 prisma */
  db?: HookApprovalDb & OptionPrismaLike;
  auditSink?: (event: SecurityEvent) => void;
};

function productionDeps(db: HookApprovalDb & OptionPrismaLike): HookHostDeps {
  return {
    db,
    loader: createHookConfigLoader(),
    executors: createHookExecutors(),
    childEnv: hookChildEnv,
    userConfigPath: userSettingsPath,
    // option 表 hooksEnabled（缺省开）；读值失败由门面按开处理（不缓存）
    isEnabled: async () => {
      const map = await getAppOptionMap(db, [OPTION_NAMES.hooksEnabled]);
      return parseBoolOption(map.get(OPTION_NAMES.hooksEnabled), true);
    },
    // 门面的告警出口：单参调用不得补 undefined 第二参（Log.format 会把它输出成
    // 字面 "undefined"）
    warn: (message, error) => {
      if (error === undefined) {
        Log.warn(message);
      } else {
        Log.warn(message, error);
      }
    },
    cwdOfSession: sessionWorkingDirectory,
    messageCount: (sessionId) => prisma.message.count({ where: { sessionId } }),
    lastAssistantMessage: async (sessionId) => {
      const rows = await prisma.message.findMany({
        where: { sessionId, role: "assistant" },
        orderBy: { id: "desc" },
        take: 1,
        select: { id: true, blocks: true },
      });
      const last = rows[0];
      return last
        ? { id: last.id, text: extractAssistantText(last.blocks) }
        : null;
    },
    transcriptPathOf: (sessionId) =>
      sessionTranscripts().existingFilePath(sessionId),
    recordHook: (sessionId, event) =>
      sessionTranscripts().recordHookEvent(sessionId, event),
    // 主窗定向（审阅 I-2 / 裁定 R65）：设置 Hook 页只挂主窗，文件窗收不到
    broadcast: sendToMainWindow,
    // 归属校验缺省：工作空间不存在或不属于该用户一律按「未绑定」拒绝——
    // 不泄漏工作空间是否存在，也不新增错误码（裁定 R51）
    assertWorkspaceOwned: async (workspaceId, userId) => {
      if ((await ownedWorkspaceId(prisma, workspaceId, userId)) === null) {
        throw new Error("HOOK_WORKSPACE_UNBOUND");
      }
    },
    // hook 口径的运行目录：库内绑定目录经与工具面同款的规范化（指纹含 cwd——
    // 设置页 / 回合级事件 / 工具事件三处必须同形）
    workspaceDirectoryOf: async (workspaceId) =>
      hookCwdOf(await workspaceDirectoryOf(workspaceId)),
    createConfigFile: createHookConfigFile,
    openPath: (filePath) => shell.openPath(filePath),
    dataHome: appDataHome,
    now: Date.now,
    sessionEndBudgetMs: SESSION_END_BUDGET_MS,
  };
}

async function sessionWorkingDirectory(
  sessionId: number,
): Promise<string | null> {
  const row = await prisma.session.findFirst({
    where: { id: sessionId },
    select: { workspaceId: true },
  });
  return row ? hookCwdOf(await workspaceDirectoryOf(row.workspaceId)) : null;
}

/** hook 口径的工作目录：库内绑定目录经与工具面同款的规范化 */
function hookCwdOf(directoryPath: string | null): string | null {
  return directoryPath ? normalizeWorkspacePath(directoryPath) : null;
}

/** 主窗定向发送：设置 Hook 页只挂在主窗（文件窗无侧边栏与设置弹窗），hook
 *  事件只发主窗——主窗 = getAllWindows 首个（主窗先建不变式，与被控面 ui:*
 *  的 findMainWindow 同款取法）；主窗缺失 / 已销毁为降级态，不抛（待审阅
 *  状态仍可在 Hook 页看到）。导出仅为可测 */
export function sendToMainWindow(channel: string, payload: unknown): void {
  const win = BrowserWindow.getAllWindows()[0];
  if (win && !win.isDestroyed()) {
    win.webContents.send(channel, payload);
  }
}

export class HookService extends HookHost {
  /** SessionEnd 结算在途（防 before-quit 重入） */
  private quitting = false;

  constructor(overrides: HookServiceDeps = {}) {
    super({
      ...productionDeps(overrides.db ?? prisma.option),
      ...overrides,
    } as HookHostDeps);
  }

  /** before-quit 拦一道：有在册会话才拦（同步短路），SessionEnd 结算后放行 */
  installQuitGuard(): void {
    app.on("before-quit", (event) => {
      if (this.noop || this.quitting || this.startedSessions.size === 0) {
        return;
      }
      this.quitting = true;
      event.preventDefault();
      void this.endAllOnQuit()
        .catch(() => {
          // 结算失败不拦退出（门面已自吞错，此为防御）
        })
        .finally(() => {
          // 退出流程结束即复位（R67）：退出若被别的监听器取消，下一次退出仍要
          // 结算 SessionEnd。复位后紧接的 app.quit 会再次进入本守卫——
          // startedSessions 已清空 → 直接放行，不重复结算
          this.quitting = false;
          app.quit();
        });
    });
  }
}

// ---------- 进程内单例 ----------

let installed: HookService | null = null;

/** 装配（Application.ts 启动时一次）；重复装配以后到者为准 */
export function setHookService(service: HookService): void {
  installed = service;
}

const NOOP = new HookService({
  // no-op 实例一切评估短路；归属校验恒拒（未装配期的防御——设置页通道
  // 在装配后才注册，正常不可达）
  assertWorkspaceOwned: async () => {
    throw new Error("HOOK_WORKSPACE_UNBOUND");
  },
  noop: true,
});

/** 取门面：未装配返回 no-op 实例（裁定 R15） */
export function hooks(): HookService {
  return installed ?? NOOP;
}
