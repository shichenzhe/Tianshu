/** misc 域路由 handler（自 routes.ts 拆出，逐字迁移零行为变化；
 * 注册见 routes.ts ROUTES 表） */
import { faceDeps } from "../deps";
import { MonitorScene } from "@tianshu/protocol";
import {
  bizError,
  bizErrorFrom,
  ok,
  withUserId,
  type RouteResult,
} from "../route-utils";

export async function handleInfo(): Promise<RouteResult> {
  return ok(await faceDeps().info());
}

/** MCP 批：连接器列表（敏感字段 env/headers 不透出——裁剪在装配层） */

// ===== 移动端 CRUD 批（2026-10-27）：automation 五端点 + graph/query
// 只读（桌面本地 repo 单源桥——automation-tap；与无头端
// AutomationController 同构，save 全量 upsert/runPage 剔 graphTrace） =====

// ===== 记忆进化批（2026-10-27）：memory 五端点——桌面被控面专属；
// 批9（2026-11-05）画像 per-user 化后挂 withUserId（被控端当前登录用户，
// 与其余数据面同口径）；AI 操作错误码透传协议包 MemoryErrorCode 五值 =====

// ===== 备份面批（2026-10-27）：backup 三端点——桌面被控面专属（遥控
// 桌面备份客户端；create 202 受理+事件流推进度） =====
export async function handleBackupList(): Promise<RouteResult> {
  const backup = faceDeps().backup;
  if (!backup) return bizError("5000", "备份面未装配");
  return backup.list().then(ok).catch(bizErrorFrom);
}

export async function handleBackupCreate(body: unknown): Promise<RouteResult> {
  const backup = faceDeps().backup;
  if (!backup) return bizError("5000", "备份面未装配");
  const b = (body ?? {}) as { note?: unknown };
  if (b.note !== undefined && typeof b.note !== "string") {
    return bizError("5000", "note 必须为字符串");
  }
  return backup
    .create(
      typeof b.note === "string" && b.note.trim() ? b.note.trim() : undefined,
    )
    .then((result) => ok(result, 202))
    .catch(bizErrorFrom);
}

export async function handleBackupDelete(body: unknown): Promise<RouteResult> {
  const backup = faceDeps().backup;
  if (!backup) return bizError("5000", "备份面未装配");
  const b = (body ?? {}) as { id?: unknown };
  if (typeof b.id !== "string" || !b.id) {
    return bizError("5000", "id 必填");
  }
  return backup
    .delete(b.id)
    .then(() => ok({ deleted: true }))
    .catch(bizErrorFrom);
}

export async function handleMemoryGet(): Promise<RouteResult> {
  return withUserId(async (userId) => {
    const memory = faceDeps().memory;
    if (!memory) return bizError("5000", "记忆面未装配");
    return memory.get(userId).then(ok).catch(bizErrorFrom);
  });
}

export async function handleMemorySaveConfig(
  body: unknown,
): Promise<RouteResult> {
  return withUserId(async (userId) => {
    const memory = faceDeps().memory;
    if (!memory) return bizError("5000", "记忆面未装配");
    const b = (body ?? {}) as { enabled?: unknown; modelId?: unknown };
    if (b.enabled !== undefined && typeof b.enabled !== "boolean") {
      return bizError("5000", "enabled 必须为布尔");
    }
    if (
      b.modelId !== undefined &&
      b.modelId !== null &&
      typeof b.modelId !== "number"
    ) {
      return bizError("5000", "modelId 必须为数字或 null");
    }
    return memory
      .saveConfig(userId, b as { enabled?: boolean; modelId?: number | null })
      .then(ok)
      .catch(bizErrorFrom);
  });
}

export async function handleMemorySaveProfile(
  body: unknown,
): Promise<RouteResult> {
  return withUserId(async (userId) => {
    const memory = faceDeps().memory;
    if (!memory) return bizError("5000", "记忆面未装配");
    const b = (body ?? {}) as { profile?: unknown };
    if (typeof b.profile !== "string") {
      return bizError("5000", "profile 必须为字符串");
    }
    return memory.saveProfile(userId, b.profile).then(ok).catch(bizErrorFrom);
  });
}

export async function handleMemoryApplyInstruction(
  body: unknown,
): Promise<RouteResult> {
  return withUserId(async (userId) => {
    const memory = faceDeps().memory;
    if (!memory) return bizError("5000", "记忆面未装配");
    const b = (body ?? {}) as { instruction?: unknown };
    if (typeof b.instruction !== "string" || !b.instruction.trim()) {
      return bizError("5000", "instruction 必填");
    }
    return memory
      .applyInstruction(userId, b.instruction)
      .then(ok)
      .catch(bizErrorFrom);
  });
}

export async function handleMemoryCompile(): Promise<RouteResult> {
  return withUserId(async (userId) => {
    const memory = faceDeps().memory;
    if (!memory) return bizError("5000", "记忆面未装配");
    return memory.compile(userId).then(ok).catch(bizErrorFrom);
  });
}

/** A6 监控读面：scene 白名单（非法/缺省归 undefined，对齐桌面 IPC 口径）；
 *  uitest（AI 判定批 1）与桌面 IPC 白名单同步扩 */
export const SCENE_LIST = ["chat", "graph", "automation", "uitest"] as const;

/** monitor/stats：用量监控只读聚合 */
export async function handleMonitorStats(body: unknown): Promise<RouteResult> {
  const scene = (body as { scene?: unknown })?.scene;
  const monitor = faceDeps().monitor;
  if (!monitor) return bizError("5000", "monitor 面未装配");
  return withUserId(async (userId) =>
    ok(
      await monitor.stats(
        userId,
        SCENE_LIST.includes(scene as never)
          ? (scene as MonitorScene)
          : undefined,
      ),
    ),
  );
}
