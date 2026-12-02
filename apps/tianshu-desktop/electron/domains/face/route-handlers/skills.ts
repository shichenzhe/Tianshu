/** skills 域路由 handler（自 routes.ts 拆出，逐字迁移零行为变化；
 * 注册见 routes.ts ROUTES 表） */
import { faceDeps, type ServerFaceDeps } from "../deps";
import { FaceSkillError } from "../skills-tap";
import { SkillScenario } from "@tianshu/protocol";
import {
  bizError,
  bizErrorFrom,
  ok,
  withUserId,
  type RouteResult,
} from "../route-utils";

/** skills/query|read 桥（AL 批：联想候选+读全文） */
export async function handleSkillsQuery(): Promise<RouteResult> {
  return withUserId((userId) =>
    faceDeps()
      .skills.list(userId)
      .then((skills) => ok(skills)),
  );
}

/** skills/setEnabled 桥（PM 批：＋菜单技能启停多选） */
export async function handleSkillsSetEnabled(
  body: unknown,
): Promise<RouteResult> {
  const params = (body ?? {}) as { name?: unknown; enabled?: unknown };
  if (
    typeof params.name !== "string" ||
    params.name === "" ||
    typeof params.enabled !== "boolean"
  ) {
    return bizError("5000", "name/enabled 参数不合法");
  }
  return withUserId((userId) =>
    faceDeps()
      .skills.setEnabled(
        userId,
        params.name as string,
        params.enabled as boolean,
      )
      .then(() => ok({ updated: true }))
      .catch((error: unknown) => bizErrorFrom(error)),
  );
}

export async function handleSkillsRead(body: unknown): Promise<RouteResult> {
  const name = (body as { name?: unknown } | null)?.name;
  if (typeof name !== "string" || name === "") {
    return bizError("5000", "name 参数不合法");
  }
  return withUserId((userId) =>
    faceDeps()
      .skills.read(userId, name)
      .then((result) => ok(result))
      .catch((error: unknown) => bizErrorFrom(error)),
  );
}

// —— A3 技能管理扩 + skillhub 市场四端点（spec 2026-10-26 §1.3）——
/** 技能面通用桥：FaceSkillError 稳定码透传信封 */
export async function skillsHandler(
  call: (
    skills: NonNullable<ServerFaceDeps["skills"]>,
    userId: number,
  ) => Promise<unknown>,
): Promise<RouteResult> {
  return withUserId(async (userId) => {
    try {
      return ok(await call(faceDeps().skills, userId));
    } catch (error) {
      if (error instanceof FaceSkillError) {
        return bizError(error.code, error.message);
      }
      return bizErrorFrom(error);
    }
  });
}

/** skills/setScenarios 载荷：name 非空串 + scenarios 字符串数组 */
export function parseSetScenariosPayload(
  body: unknown,
): { name: string; scenarios: string[] } | null {
  const p = (body ?? {}) as { name?: unknown; scenarios?: unknown };
  if (typeof p.name !== "string" || p.name === "") return null;
  if (!Array.isArray(p.scenarios)) return null;
  const scenarios = p.scenarios.filter(
    (s): s is string => typeof s === "string",
  );
  return { name: p.name, scenarios };
}

export function handleSkillsSetScenarios(body: unknown): Promise<RouteResult> {
  const parsed = parseSetScenariosPayload(body);
  if (!parsed) {
    return Promise.resolve(bizError("5000", "name/scenarios 参数不合法"));
  }
  return skillsHandler((skills, userId) =>
    skills
      .setScenarios(userId, parsed.name, parsed.scenarios as SkillScenario[])
      .then(() => null),
  );
}

export function handleSkillsUninstall(body: unknown): Promise<RouteResult> {
  const name = (body as { name?: unknown } | null)?.name;
  if (typeof name !== "string" || name === "") {
    return Promise.resolve(bizError("5000", "name 参数不合法"));
  }
  return skillsHandler((skills, userId) =>
    skills.uninstall(userId, name).then(() => null),
  );
}

/** skills/installUpload 载荷：name 非空串 + base64 非空串（≤3MB 校验在
 *  tap——解码后字节数判定，同 files/uploadImage 口径） */
export function parseInstallUploadPayload(
  body: unknown,
): { name: string; base64: string } | null {
  const p = (body ?? {}) as { name?: unknown; base64?: unknown };
  if (typeof p.name !== "string" || p.name === "") return null;
  if (typeof p.base64 !== "string" || p.base64 === "") return null;
  return { name: p.name, base64: p.base64 };
}

export function handleSkillsInstallUpload(body: unknown): Promise<RouteResult> {
  const parsed = parseInstallUploadPayload(body);
  if (!parsed) {
    return Promise.resolve(bizError("5000", "name/base64 参数不合法"));
  }
  return skillsHandler((skills, userId) =>
    skills.installUpload(userId, parsed),
  );
}

/** skills/stats：skillStat 事件表聚合（无入参面） */
export function handleSkillsStats(): Promise<RouteResult> {
  return skillsHandler((skills, userId) => skills.stats(userId));
}
