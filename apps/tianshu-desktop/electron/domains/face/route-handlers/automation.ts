/** automation 域路由 handler（自 routes.ts 拆出，逐字迁移零行为变化；
 * 注册见 routes.ts ROUTES 表） */
import { faceDeps, ServerFaceAutomation } from "../deps";
import { AutomationRunRecord } from "@tianshu/protocol";
import {
  bizError,
  bizErrorFrom,
  ok,
  withUserId,
  type RouteResult,
} from "../route-utils";

export async function handleAutomationQuery(
  body: unknown,
): Promise<RouteResult> {
  const face = faceDeps().automation;
  if (!face) return bizError("5000", "自动化面未装配");
  const b = (body ?? {}) as {
    page?: number;
    pageSize?: number;
    keyword?: string;
  };
  return withUserId((userId) =>
    face
      .query(b.page ?? 1, b.pageSize ?? 20, b.keyword, userId)
      .then(ok)
      .catch(bizErrorFrom),
  );
}

export async function handleAutomationSave(
  body: unknown,
): Promise<RouteResult> {
  const face = faceDeps().automation;
  if (!face) return bizError("5000", "自动化面未装配");
  return withUserId((userId) =>
    face
      .save(body as Parameters<ServerFaceAutomation["save"]>[0], userId)
      .then(ok)
      .catch((error: unknown) =>
        bizError(
          "5000",
          error instanceof Error ? error.message : "任务保存失败",
        ),
      ),
  );
}

export async function handleAutomationDelete(
  body: unknown,
): Promise<RouteResult> {
  const face = faceDeps().automation;
  if (!face) return bizError("5000", "自动化面未装配");
  const b = (body ?? {}) as { ids?: unknown };
  if (!Array.isArray(b.ids)) return bizError("5000", "ids 必须为数组");
  return withUserId((userId) =>
    face
      .delete(b.ids as number[], userId)
      .then(() => ok(null))
      .catch(bizErrorFrom),
  );
}

export async function handleAutomationRunNow(
  body: unknown,
): Promise<RouteResult> {
  const face = faceDeps().automation;
  if (!face) return bizError("5000", "自动化面未装配");
  const b = (body ?? {}) as { taskId?: unknown };
  const taskId = b.taskId;
  if (typeof taskId !== "number") return bizError("5000", "taskId 必填");
  return withUserId((userId) =>
    face
      .runNow(taskId, userId)
      .then(() => ok({ accepted: true }))
      .catch(bizErrorFrom),
  );
}

export async function handleAutomationRunPage(
  body: unknown,
): Promise<RouteResult> {
  const face = faceDeps().automation;
  if (!face) return bizError("5000", "自动化面未装配");
  const b = (body ?? {}) as {
    page?: unknown;
    taskId?: unknown;
    status?: unknown;
  };
  if (typeof b.page !== "number") return bizError("5000", "page 必填");
  if (b.taskId !== undefined && typeof b.taskId !== "number") {
    return bizError("5000", "taskId 必须为数字");
  }
  return withUserId((userId) =>
    face
      .runPage(
        b.page as number,
        b.taskId as number | undefined,
        b.status as AutomationRunRecord["status"] | undefined,
        userId,
      )
      .then(ok)
      .catch(bizErrorFrom),
  );
}

/** 运行节点详情（执行详情批）：桥桌面 GraphRepository.listRunNodes
 *  单源；空集语义同无头端（不符/prompt run/老 run 无节点行） */
export async function handleAutomationRunNodes(
  body: unknown,
): Promise<RouteResult> {
  const face = faceDeps().automation;
  if (!face) return bizError("5000", "自动化面未装配");
  const b = (body ?? {}) as { runId?: unknown };
  if (typeof b.runId !== "number") return bizError("5000", "runId 必填");
  return withUserId((userId) =>
    face
      .runNodes(b.runId as number, userId)
      .then(ok)
      .catch(bizErrorFrom),
  );
}

export async function handleGraphQueryReadonly(
  body: unknown,
): Promise<RouteResult> {
  const face = faceDeps().graphsReadonly;
  if (!face) return bizError("5000", "图面未装配");
  const b = (body ?? {}) as {
    page?: number;
    pageSize?: number;
    keyword?: string;
  };
  return withUserId((userId) =>
    face
      .query(b.page ?? 1, b.pageSize ?? 20, b.keyword, userId)
      .then(ok)
      .catch(bizErrorFrom),
  );
}
