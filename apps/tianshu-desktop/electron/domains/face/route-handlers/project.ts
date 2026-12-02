/** project 域路由 handler（自 routes.ts 拆出，逐字迁移零行为变化；
 * 注册见 routes.ts ROUTES 表） */
import {
  PlanFieldDefDto,
  PlanItemCreatePayload,
  PlanItemMovePayload,
  PlanItemUpdatePayload,
  PlanViewCreatePayload,
  PlanViewUpdatePayload,
  ProjectBindingInputDto,
  ProjectCreatePayload,
  ProjectUpdatePayload,
} from "@tianshu/protocol";
import { asInt, bizError, faceHandler, type RouteResult } from "../route-utils";
import { asName } from "./library";

/** title 载荷：trim 截 200（空/非字符串 → null 参数错） */
export function asTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, 200);
  return trimmed === "" ? null : trimmed;
}

/** 字段非法信号（parse 内抛出，handler 口捕获归一为 5000 参数错） */
export class InvalidPayloadError extends Error {}

/** 可选字符串载荷：undefined 缺省；字符串直通；其余抛 InvalidPayloadError */
export function optString(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new InvalidPayloadError();
  return value;
}

/** 可空字符串载荷（description/startDate/dueDate 清空语义）：undefined 缺省 /
 *  null 清空 / 字符串直通；畸形抛 InvalidPayloadError */
export function optNullableString(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw new InvalidPayloadError();
  return value;
}

/** 可空 id 载荷（assigneeId 清空语义）：undefined 缺省 / null 清空 /
 *  整数直通；畸形抛 InvalidPayloadError */
export function optNullableInt(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const id = asInt(value);
  if (id === null) throw new InvalidPayloadError();
  return id;
}

/** asset 相对路径段：undefined/null/空串 归一根（""）；非字符串或 "/" 开头
 *  （绝对路径/段语义拒） → null 参数错；越界终防在 repo safeJoin */
export function asAssetPath(value: unknown): string | null {
  if (value == null || value === "") return "";
  if (typeof value !== "string") return null;
  return value.startsWith("/") ? null : value;
}

/** asset 文件路径（readImage/附件 assetPath）：非空、trim、不以 "/" 开头 */
export function asAssetFilePath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" || trimmed.startsWith("/") ? null : trimmed;
}

/** 字段写入：undefined 缺省不落键；null（清空语义）与值直写 */
export function setField(
  fields: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  if (value !== undefined) fields[key] = value;
}

/** planItem 写面公共字段收集（create/update 共用）：任一字段畸形抛
 *  InvalidPayloadError——枚举值透传（repo 自校验），日期 ISO 串透传 */
export function collectPlanItemFields(
  p: Record<string, unknown>,
): Omit<PlanItemUpdatePayload, "id"> {
  const fields = {} as Omit<PlanItemUpdatePayload, "id">;
  const record = fields as Record<string, unknown>;
  setField(record, "description", optNullableString(p.description));
  setField(record, "status", optString(p.status));
  setField(record, "priority", optString(p.priority));
  setField(record, "source", optString(p.source));
  setField(record, "startDate", optNullableString(p.startDate));
  setField(record, "dueDate", optNullableString(p.dueDate));
  setField(record, "assigneeId", optNullableInt(p.assigneeId));
  if (p.tags !== undefined) {
    if (!Array.isArray(p.tags) || !p.tags.every((t) => typeof t === "string")) {
      throw new InvalidPayloadError("tags");
    }
    record.tags = p.tags;
  }
  if (p.customFields !== undefined) {
    const cf = p.customFields;
    const valid =
      typeof cf === "object" &&
      cf !== null &&
      !Array.isArray(cf) &&
      Object.values(cf).every(
        (v) => typeof v === "string" || typeof v === "number",
      );
    if (!valid) throw new InvalidPayloadError("customFields");
    record.customFields = cf;
  }
  return fields;
}

export function handleProjectQuery(): Promise<RouteResult> {
  return faceHandler(
    (d) => d.project,
    "project",
    (face, userId) => face.query(userId),
  );
}

export function handleProjectGetDetail(body: unknown): Promise<RouteResult> {
  const id = asInt((body as { id?: unknown } | null)?.id);
  if (id === null) return Promise.resolve(bizError("4040", "项目不存在"));
  return faceHandler(
    (d) => d.project,
    "project",
    (face, userId) => face.getDetail(userId, id),
  );
}

/** project/create：name 必填 trim；systemPrompt/templateKey/welcomeMessage
 *  可选字符串——载荷只含协议键，ownerId 无从混入（身份唯一来源 withUserId） */
export function handleProjectCreate(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as Record<string, unknown>;
  const name = asName(p.name);
  if (name === null) {
    return Promise.resolve(bizError("5000", "name 参数不合法"));
  }
  try {
    const systemPrompt = optString(p.systemPrompt);
    const templateKey = optString(p.templateKey);
    const welcomeMessage = optString(p.welcomeMessage);
    const payload: ProjectCreatePayload = {
      name,
      ...(systemPrompt !== undefined ? { systemPrompt } : {}),
      ...(templateKey !== undefined ? { templateKey } : {}),
      ...(welcomeMessage !== undefined ? { welcomeMessage } : {}),
    };
    return faceHandler(
      (d) => d.project,
      "project",
      (face, userId) => face.create(userId, payload),
    );
  } catch {
    return Promise.resolve(bizError("5000", "systemPrompt 等参数不合法"));
  }
}

/** project/update：id + name/systemPrompt 至少一项（均缺省 = 无操作属参数错） */
export function handleProjectUpdate(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as Record<string, unknown>;
  const id = asInt(p.id);
  if (id === null) {
    return Promise.resolve(bizError("5000", "id/name/systemPrompt 参数不合法"));
  }
  try {
    const name = optString(p.name);
    const systemPrompt = optString(p.systemPrompt);
    if (
      (name !== undefined && name.trim() === "") ||
      (name === undefined && systemPrompt === undefined)
    ) {
      return Promise.resolve(
        bizError("5000", "id/name/systemPrompt 参数不合法"),
      );
    }
    const payload: ProjectUpdatePayload = {
      id,
      ...(name !== undefined ? { name: name.trim() } : {}),
      ...(systemPrompt !== undefined ? { systemPrompt } : {}),
    };
    return faceHandler(
      (d) => d.project,
      "project",
      (face, userId) => face.update(userId, payload),
    );
  } catch {
    return Promise.resolve(bizError("5000", "id/name/systemPrompt 参数不合法"));
  }
}

export function handleProjectDelete(body: unknown): Promise<RouteResult> {
  const id = asInt((body as { id?: unknown } | null)?.id);
  if (id === null) return Promise.resolve(bizError("4040", "项目不存在"));
  return faceHandler(
    (d) => d.project,
    "project",
    (face, userId) => face.remove(userId, id).then(() => null),
  );
}

export function handleProjectListMembers(body: unknown): Promise<RouteResult> {
  const projectId = asInt((body as { projectId?: unknown } | null)?.projectId);
  if (projectId === null) {
    return Promise.resolve(bizError("4040", "项目不存在"));
  }
  return faceHandler(
    (d) => d.project,
    "project",
    (face, userId) => face.listMembers(userId, projectId),
  );
}

/** project/setBindings（#2 绑定写面批）：items 三枚举 itemType + 正整数
 *  itemId 校验；全量覆盖语义（items 即替换后全集，空数组=清空） */
export function handleProjectSetBindings(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as Record<string, unknown>;
  const projectId = asInt(p.projectId);
  const raw = p.items;
  const BINDING_TYPES = new Set(["assistant", "skill", "mcpServer"]);
  const items =
    Array.isArray(raw) &&
    raw.every(
      (item) =>
        item !== null &&
        typeof item === "object" &&
        BINDING_TYPES.has(String((item as Record<string, unknown>).itemType)) &&
        asInt((item as Record<string, unknown>).itemId) !== null &&
        (asInt((item as Record<string, unknown>).itemId) as number) > 0,
    )
      ? (raw as ProjectBindingInputDto[])
      : null;
  if (projectId === null || items === null) {
    return Promise.resolve(bizError("5000", "projectId/items 参数不合法"));
  }
  return faceHandler(
    (d) => d.project,
    "project",
    (face, userId) => face.setBindings(userId, projectId, items),
  );
}

export function handlePlanItemList(body: unknown): Promise<RouteResult> {
  const projectId = asInt((body as { projectId?: unknown } | null)?.projectId);
  if (projectId === null) {
    return Promise.resolve(bizError("4040", "项目不存在"));
  }
  return faceHandler(
    (d) => d.planItem,
    "planItem",
    (face, userId) => face.list(userId, projectId),
  );
}

export function handlePlanItemListMine(): Promise<RouteResult> {
  return faceHandler(
    (d) => d.planItem,
    "planItem",
    (face, userId) => face.listMine(userId),
  );
}

export function handlePlanItemCreate(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as Record<string, unknown>;
  const title = asTitle(p.title);
  const projectId = asInt(p.projectId);
  if (title === null || (p.projectId !== undefined && projectId === null)) {
    return Promise.resolve(bizError("5000", "title/projectId 参数不合法"));
  }
  try {
    const payload: PlanItemCreatePayload = {
      title,
      ...(projectId !== null ? { projectId } : {}),
      ...collectPlanItemFields(p),
    };
    return faceHandler(
      (d) => d.planItem,
      "planItem",
      (face, userId) => face.create(userId, payload),
    );
  } catch {
    return Promise.resolve(bizError("5000", "参数字段不合法"));
  }
}

export function handlePlanItemUpdate(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as Record<string, unknown>;
  const id = asInt(p.id);
  const title = p.title === undefined ? undefined : asTitle(p.title);
  if (id === null || title === null) {
    return Promise.resolve(bizError("5000", "id/title 参数不合法"));
  }
  try {
    const payload: PlanItemUpdatePayload = {
      id,
      ...(title !== undefined ? { title } : {}),
      ...collectPlanItemFields(p),
    };
    return faceHandler(
      (d) => d.planItem,
      "planItem",
      (face, userId) => face.update(userId, payload),
    );
  } catch {
    return Promise.resolve(bizError("5000", "参数字段不合法"));
  }
}

export function handlePlanItemDelete(body: unknown): Promise<RouteResult> {
  const id = asInt((body as { id?: unknown } | null)?.id);
  if (id === null) {
    return Promise.resolve(bizError("4040", "计划事项不存在"));
  }
  return faceHandler(
    (d) => d.planItem,
    "planItem",
    (face, userId) => face.remove(userId, id).then(() => null),
  );
}

/** planItem/move：状态流转落点（status 枚举 + sortOrder 列内新序，repo 校验） */
export function handlePlanItemMove(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as Record<string, unknown>;
  const id = asInt(p.id);
  const sortOrder = asInt(p.sortOrder);
  if (id === null || sortOrder === null) {
    return Promise.resolve(bizError("5000", "id/status/sortOrder 参数不合法"));
  }
  try {
    const status = optString(p.status);
    if (status === undefined) throw new InvalidPayloadError();
    // 枚举值 repo 自校验（中文错误 5000 兜底）——形状层只保证字符串
    const payload: PlanItemMovePayload = {
      id,
      status: status as PlanItemMovePayload["status"],
      sortOrder,
    };
    return faceHandler(
      (d) => d.planItem,
      "planItem",
      (face, userId) => face.move(userId, payload).then(() => null),
    );
  } catch {
    return Promise.resolve(bizError("5000", "id/status/sortOrder 参数不合法"));
  }
}

export function handlePlanItemFieldsList(body: unknown): Promise<RouteResult> {
  const projectId = asInt((body as { projectId?: unknown } | null)?.projectId);
  if (projectId === null) {
    return Promise.resolve(bizError("4040", "项目不存在"));
  }
  return faceHandler(
    (d) => d.planItem,
    "planItem",
    (face, userId) => face.listFields(userId, projectId),
  );
}

/** planItem/fieldsSave（#3 批）：字段定义全集替换（name trim 非空 + type
 *  三枚举；消失字段行内值清理内聚 repo） */
export function handlePlanItemFieldsSave(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as Record<string, unknown>;
  const projectId = asInt(p.projectId);
  const FIELD_TYPES = new Set(["text", "number", "date"]);
  const raw = p.fields;
  const fields =
    Array.isArray(raw) &&
    raw.every((field) => {
      if (field === null || typeof field !== "object") return false;
      const row = field as Record<string, unknown>;
      return (
        typeof row.name === "string" &&
        row.name.trim() !== "" &&
        FIELD_TYPES.has(String(row.type))
      );
    })
      ? (raw as PlanFieldDefDto[])
      : null;
  if (projectId === null || fields === null) {
    return Promise.resolve(bizError("5000", "projectId/fields 参数不合法"));
  }
  return faceHandler(
    (d) => d.planItem,
    "planItem",
    (face, userId) => face.saveFields(userId, projectId, fields),
  );
}

export function handlePlanItemAttachmentList(
  body: unknown,
): Promise<RouteResult> {
  const planItemId = asInt(
    (body as { planItemId?: unknown } | null)?.planItemId,
  );
  if (planItemId === null) {
    return Promise.resolve(bizError("4040", "计划事项不存在"));
  }
  return faceHandler(
    (d) => d.planItem,
    "planItem",
    (face, userId) => face.listAttachments(userId, planItemId),
  );
}

/** attachmentCreate：fileName/assetPath 非空（assetPath 为资产树相对路径） */
export function handlePlanItemAttachmentCreate(
  body: unknown,
): Promise<RouteResult> {
  const p = (body ?? {}) as Record<string, unknown>;
  const planItemId = asInt(p.planItemId);
  const fileName = asName(p.fileName);
  const assetPath = asAssetFilePath(p.assetPath);
  if (planItemId === null || fileName === null || assetPath === null) {
    return Promise.resolve(
      bizError("5000", "planItemId/fileName/assetPath 参数不合法"),
    );
  }
  return faceHandler(
    (d) => d.planItem,
    "planItem",
    (face, userId) =>
      face.createAttachment(userId, planItemId, { fileName, assetPath }),
  );
}

export function handlePlanItemAttachmentDelete(
  body: unknown,
): Promise<RouteResult> {
  const id = asInt((body as { id?: unknown } | null)?.id);
  if (id === null) {
    return Promise.resolve(bizError("4040", "计划事项不存在"));
  }
  return faceHandler(
    (d) => d.planItem,
    "planItem",
    (face, userId) => face.removeAttachment(userId, id).then(() => null),
  );
}

export function handlePlanViewList(body: unknown): Promise<RouteResult> {
  const projectId = asInt((body as { projectId?: unknown } | null)?.projectId);
  if (projectId === null) {
    return Promise.resolve(bizError("4040", "项目不存在"));
  }
  return faceHandler(
    (d) => d.planView,
    "planView",
    (face, userId) => face.list(userId, projectId),
  );
}

/** planView 写面（2026-11-05 批）：type/groupBy 枚举校验在 repo
 *  （非枚举值抛错经 bizErrorFrom 落 5000）；groupBy null = 清除分组透传 */
export function handlePlanViewCreate(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as Record<string, unknown>;
  const projectId = asInt(p.projectId);
  if (projectId === null || typeof p.type !== "string") {
    return Promise.resolve(bizError("5000", "projectId/type 参数不合法"));
  }
  return faceHandler(
    (d) => d.planView,
    "planView",
    (face, userId) =>
      face.create(userId, projectId, {
        type: p.type as PlanViewCreatePayload["type"],
        ...(typeof p.name === "string" ? { name: p.name } : {}),
        ...(p.groupBy !== undefined
          ? { groupBy: p.groupBy as PlanViewCreatePayload["groupBy"] }
          : {}),
        ...(typeof p.filterJson === "string"
          ? { filterJson: p.filterJson }
          : {}),
        ...(typeof p.sortJson === "string" ? { sortJson: p.sortJson } : {}),
      }),
  );
}

export function handlePlanViewUpdate(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as Record<string, unknown>;
  const id = asInt(p.id);
  if (id === null) {
    return Promise.resolve(bizError("5000", "id 参数不合法"));
  }
  return faceHandler(
    (d) => d.planView,
    "planView",
    (face, userId) =>
      face.update(userId, {
        id,
        ...(typeof p.name === "string" ? { name: p.name } : {}),
        ...(typeof p.type === "string"
          ? { type: p.type as PlanViewUpdatePayload["type"] }
          : {}),
        ...(p.groupBy !== undefined
          ? { groupBy: p.groupBy as PlanViewUpdatePayload["groupBy"] }
          : {}),
        ...(typeof p.filterJson === "string"
          ? { filterJson: p.filterJson }
          : {}),
        ...(typeof p.sortJson === "string" ? { sortJson: p.sortJson } : {}),
      }),
  );
}

export function handlePlanViewDelete(body: unknown): Promise<RouteResult> {
  const id = asInt((body as { id?: unknown } | null)?.id);
  if (id === null) {
    return Promise.resolve(bizError("5000", "id 参数不合法"));
  }
  return faceHandler(
    (d) => d.planView,
    "planView",
    (face, userId) => face.remove(userId, id).then(() => null),
  );
}

export function handlePlanViewReorder(body: unknown): Promise<RouteResult> {
  const raw = (body as { items?: unknown } | null)?.items;
  if (
    !Array.isArray(raw) ||
    raw.length === 0 ||
    !raw.every(
      (item) =>
        item !== null &&
        typeof item === "object" &&
        asInt((item as Record<string, unknown>).id) !== null &&
        asInt((item as Record<string, unknown>).sortOrder) !== null,
    )
  ) {
    return Promise.resolve(bizError("5000", "items 参数不合法"));
  }
  const items = raw.map((item) => {
    const row = item as Record<string, unknown>;
    return {
      id: asInt(row.id) as number,
      sortOrder: asInt(row.sortOrder) as number,
    };
  });
  return faceHandler(
    (d) => d.planView,
    "planView",
    (face, userId) => face.reorder(userId, items).then(() => null),
  );
}
