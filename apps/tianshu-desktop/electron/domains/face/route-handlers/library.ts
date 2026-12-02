/** library 域路由 handler（自 routes.ts 拆出，逐字迁移零行为变化；
 * 注册见 routes.ts ROUTES 表） */
import { faceDeps, type ServerFaceDeps } from "../deps";
import { FaceLibraryError } from "../library-tap";
import {
  asInt,
  bizError,
  bizErrorFrom,
  ok,
  withUserId,
  type RouteResult,
} from "../route-utils";

// —— library 十八端点桥（A5 资料库批 + 资料库编辑批 writeContent + 上传批
// uploadFile）：单端点直映射
// 仓储方法（不做 save 式聚合——各项失败即该项报错，与桌面本地行为一致）；
// FaceLibraryError 稳定码透传信封，控制端判 LIBRARY_* 勿落 5000 兜底——
/** library 面通用桥：未装配/调用/错误信封同 filesHandler 口径 */
export async function libraryHandler(
  call: (
    library: NonNullable<ServerFaceDeps["library"]>,
    userId: number,
  ) => Promise<unknown>,
): Promise<RouteResult> {
  const library = faceDeps().library;
  if (!library) {
    return bizError("5000", "library 面未装配");
  }
  return withUserId(async (userId) => {
    try {
      return ok(await call(library, userId));
    } catch (error) {
      if (error instanceof FaceLibraryError) {
        return bizError(error.code, error.message);
      }
      return bizErrorFrom(error);
    }
  });
}

/** name 类载荷：非空字符串 trim 截 255（空/非字符串 → null 参数错） */
export function asName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().slice(0, 255);
  return trimmed === "" ? null : trimmed;
}

/** ids 载荷：纯数字数组且非空（过滤数字项；空 → null 参数错） */
export function asIdArray(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const ids = value.filter(
    (v): v is number => typeof v === "number" && Number.isInteger(v),
  );
  return ids.length === 0 ? null : ids;
}

/** addLink url 载荷：http/https 开头（桌面 repo 同口径前置守卫） */
export function asHttpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

/** parentId/targetParentId 载荷：null/缺省 → 根层；数字直通；其余 → undefined
 *  （与根层 null 区分，调用方判参数错） */
export function asParentId(value: unknown): number | null | undefined {
  if (value == null) return null;
  return asInt(value) ?? undefined;
}

/** 新建类载荷（createFolder/createFile 共用形状）：name + parentId */
export function parseCreatePayload(
  body: unknown,
): { name: string; parentId: number | null } | null {
  const p = (body ?? {}) as { name?: unknown; parentId?: unknown };
  const name = asName(p.name);
  const parentId = asParentId(p.parentId);
  if (name === null || parentId === undefined) return null;
  return { name, parentId };
}

export function handleLibraryList(body: unknown): Promise<RouteResult> {
  const parentId = asParentId(
    (body as { parentId?: unknown } | null)?.parentId,
  );
  if (parentId === undefined) {
    return Promise.resolve(bizError("5000", "parentId 参数不合法"));
  }
  return libraryHandler((library, userId) => library.list(userId, parentId));
}

export function handleLibraryTree(): Promise<RouteResult> {
  return libraryHandler((library, userId) => library.tree(userId));
}

export function handleLibrarySearch(body: unknown): Promise<RouteResult> {
  const keyword = (body as { keyword?: unknown } | null)?.keyword;
  if (typeof keyword !== "string") {
    return Promise.resolve(bizError("5000", "keyword 参数不合法"));
  }
  return libraryHandler((library, userId) =>
    library.search(userId, keyword.trim().slice(0, 100)),
  );
}

export function handleLibraryListRecent(): Promise<RouteResult> {
  return libraryHandler((library, userId) => library.listRecent(userId));
}

export function handleLibraryListFavorites(): Promise<RouteResult> {
  return libraryHandler((library, userId) => library.listFavorites(userId));
}

export function handleLibraryCreateFolder(body: unknown): Promise<RouteResult> {
  const parsed = parseCreatePayload(body);
  if (!parsed) {
    return Promise.resolve(bizError("5000", "name/parentId 参数不合法"));
  }
  return libraryHandler((library, userId) =>
    library.createFolder(userId, parsed.name, parsed.parentId),
  );
}

export function handleLibraryCreateFile(body: unknown): Promise<RouteResult> {
  const parsed = parseCreatePayload(body);
  if (!parsed) {
    return Promise.resolve(bizError("5000", "name/parentId 参数不合法"));
  }
  return libraryHandler((library, userId) =>
    library.createFile(userId, parsed.name, parsed.parentId),
  );
}

export function handleLibraryAddLink(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as {
    url?: unknown;
    title?: unknown;
    parentId?: unknown;
  };
  const url = asHttpUrl(p.url);
  const parentId = asParentId(p.parentId);
  if (url === null || parentId === undefined) {
    return Promise.resolve(bizError("5000", "url/parentId 参数不合法"));
  }
  const title = asName(p.title);
  return libraryHandler((library, userId) =>
    library.addLink(userId, url, title, parentId),
  );
}

export function handleLibraryRename(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as { id?: unknown; name?: unknown };
  const id = asInt(p.id);
  const name = asName(p.name);
  if (id === null || name === null) {
    return Promise.resolve(bizError("5000", "id/name 参数不合法"));
  }
  return libraryHandler((library, userId) => library.rename(userId, id, name));
}

export function handleLibraryMove(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as { ids?: unknown; targetParentId?: unknown };
  const ids = asIdArray(p.ids);
  const targetParentId = asParentId(p.targetParentId);
  if (ids === null || targetParentId === undefined) {
    return Promise.resolve(bizError("5000", "ids/targetParentId 参数不合法"));
  }
  return libraryHandler((library, userId) =>
    library.move(userId, ids, targetParentId),
  );
}

export function handleLibraryDelete(body: unknown): Promise<RouteResult> {
  const ids = asIdArray((body as { ids?: unknown } | null)?.ids);
  if (ids === null) {
    return Promise.resolve(bizError("5000", "ids 参数不合法"));
  }
  return libraryHandler((library, userId) => library.delete(userId, ids));
}

/** 单 id 载荷端点共用：subtreeCount/toggleFavorite/markViewed/read/readImage */
export function handleLibraryId(
  body: unknown,
  call: (
    library: NonNullable<ServerFaceDeps["library"]>,
    userId: number,
    id: number,
  ) => Promise<unknown>,
): Promise<RouteResult> {
  const id = asInt((body as { id?: unknown } | null)?.id);
  if (id === null) {
    return Promise.resolve(bizError("5000", "id 参数不合法"));
  }
  return libraryHandler((library, userId) => call(library, userId, id));
}

/** 文本内容覆写载荷：id + content（content 全量覆盖写，非 diff——
 *  大小守卫在 tap，与 read 512KiB 同口径） */
export function handleLibraryWriteContent(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as { id?: unknown; content?: unknown };
  const id = asInt(p.id);
  if (id === null || typeof p.content !== "string") {
    return Promise.resolve(bizError("5000", "id/content 参数不合法"));
  }
  return libraryHandler((library, userId) =>
    library.writeContent(userId, id, p.content as string),
  );
}

/** 二进制上传载荷：name + base64 + parentId（可空——parentId 缺省/null 均
 *  根层；base64 形状只校验字符串，字符集/3MB 守卫在 tap 同码返回） */
export function handleLibraryUploadFile(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as {
    parentId?: unknown;
    name?: unknown;
    base64?: unknown;
  };
  const name = asName(p.name);
  const parentId = asParentId(p.parentId);
  if (name === null || parentId === undefined || typeof p.base64 !== "string") {
    return Promise.resolve(bizError("5000", "name/base64/parentId 参数不合法"));
  }
  return libraryHandler((library, userId) =>
    library.uploadFile(userId, {
      // 协议载荷 parentId?: number 不含 null——asParentId 的 null（根层）
      // 归一 undefined，tap 侧 ?? null 收口
      parentId: parentId ?? undefined,
      name,
      base64: p.base64 as string,
    }),
  );
}
