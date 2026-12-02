/** 远程适配器·library 域——自 remote-catalog.ts 按域拆出（2026-12-02），
 * 内容逐字迁移零行为变化；remote-catalog.ts re-export 保老 import 链 */
import RemoteLibraryApi from "../../server/api/library.api";
import ServerApi from "../../server/api/server.api";
import { invoke as invokeIpc } from "@/lib/ipc";
import { ENDPOINTS } from "@tianshu/protocol";
import { LibraryItem } from "../../library/api/library.api";
import { type RemoteLibraryItem } from "../../server/api/library.api";
import {} from "../../server/api/server.api";

/** 跨端上传（挂账收口 2026-11-10）：主进程组合通道（授权门 + 3MB +
 * uploadFile 逐个）——「文件在控制端、库在远端」；AddFilesResult 形状
 * 对齐本地链（added 行 wire 形状转制，failed 逐文件 reason；组合通道
 * 出装配结果非信封——失败语义已内化为 failed 行） */
export async function remoteLibraryAddFiles(
  paths: string[],
  folderId: number | undefined,
  connId: string,
): Promise<{
  added: LibraryItem[];
  failed: Array<{ path: string; reason: string }>;
}> {
  const result = await invokeIpc<{
    added: RemoteLibraryItem[];
    failed: Array<{ path: string; reason: string }>;
  }>("server:libraryAddFiles", { paths, parentId: folderId ?? null }, connId);
  return {
    added: (result.added ?? []).map(toLibraryItem),
    failed: result.failed ?? [],
  };
}

/** 跨端目录导入（挂账收口 2026-11-11）：主进程组合通道同构本地
 * importFolder（目录名建根 → 递归建层 + 逐文件上传，隐藏文件跳过） */
export async function remoteLibraryImportFolder(
  dirPath: string,
  parentId: number | undefined,
  connId: string,
): Promise<{
  added: LibraryItem[];
  failed: Array<{ path: string; reason: string }>;
}> {
  const result = await invokeIpc<{
    added: RemoteLibraryItem[];
    failed: Array<{ path: string; reason: string }>;
  }>(
    "server:libraryImportFolder",
    { dirPath, parentId: parentId ?? null },
    connId,
  );
  return {
    added: (result.added ?? []).map(toLibraryItem),
    failed: result.failed ?? [],
  };
}

// —— library 域适配器（automation/library 路由化批 2026-11-10）——
// 结构 CRUD 与内容读写全直传；wire 刻意剔除 storagePath/originalPath
// （spec §1.4：不作远程读取凭证）——适配层兜 null，预览/附件读内容改走
// read/readImage 按 id 取（remoteLibraryText/remoteLibraryImageDataUrl）。

function toLibraryItem(row: RemoteLibraryItem): LibraryItem {
  return {
    ...row,
    storagePath: null,
    originalPath: null,
  };
}

export async function remoteLibraryList(
  parentId: number | undefined,
  connId: string,
): Promise<{ items: LibraryItem[]; breadcrumbs: LibraryItem[] }> {
  const result = await RemoteLibraryApi.list(parentId ?? null, connId);
  return {
    items: result.items.map(toLibraryItem),
    breadcrumbs: result.breadcrumbs.map(toLibraryItem),
  };
}

export async function remoteLibraryTree(
  connId: string,
): Promise<LibraryItem[]> {
  return (await RemoteLibraryApi.tree(connId)).map(toLibraryItem);
}

export async function remoteLibrarySearch(
  keyword: string,
  connId: string,
): Promise<LibraryItem[]> {
  return (await RemoteLibraryApi.search(keyword, connId)).map(toLibraryItem);
}

export async function remoteLibraryListRecent(
  connId: string,
): Promise<LibraryItem[]> {
  return (await RemoteLibraryApi.listRecent(connId)).map(toLibraryItem);
}

export async function remoteLibraryListFavorites(
  connId: string,
): Promise<LibraryItem[]> {
  return (await RemoteLibraryApi.listFavorites(connId)).map(toLibraryItem);
}

export async function remoteLibraryCreateFolder(
  name: string,
  parentId: number | undefined,
  connId: string,
): Promise<LibraryItem> {
  return toLibraryItem(
    await RemoteLibraryApi.createFolder(name, parentId ?? null, connId),
  );
}

export async function remoteLibraryCreateFile(
  name: string,
  folderId: number | undefined,
  connId: string,
): Promise<LibraryItem> {
  return toLibraryItem(
    await RemoteLibraryApi.createFile(name, folderId ?? null, connId),
  );
}

export async function remoteLibraryAddLink(
  url: string,
  title: string | null,
  folderId: number | undefined,
  connId: string,
): Promise<LibraryItem> {
  return toLibraryItem(
    await RemoteLibraryApi.addLink(url, title, folderId ?? null, connId),
  );
}

export async function remoteLibraryRename(
  id: number,
  name: string,
  connId: string,
): Promise<LibraryItem> {
  return toLibraryItem(await RemoteLibraryApi.rename(id, name, connId));
}

export async function remoteLibraryMove(
  ids: number[],
  targetParentId: number | undefined,
  connId: string,
): Promise<null> {
  return RemoteLibraryApi.move(ids, targetParentId ?? null, connId);
}

export async function remoteLibraryDelete(
  ids: number[],
  connId: string,
): Promise<null> {
  return RemoteLibraryApi.delete(ids, connId);
}

export async function remoteLibrarySubtreeCount(
  id: number,
  connId: string,
): Promise<number> {
  return RemoteLibraryApi.subtreeCount(id, connId);
}

export async function remoteLibraryToggleFavorite(
  id: number,
  connId: string,
): Promise<LibraryItem> {
  return toLibraryItem(await RemoteLibraryApi.toggleFavorite(id, connId));
}

export async function remoteLibraryMarkViewed(
  id: number,
  connId: string,
): Promise<LibraryItem> {
  return toLibraryItem(await RemoteLibraryApi.markViewed(id, connId));
}

export async function remoteLibraryWriteContent(
  id: number,
  content: string,
  connId: string,
): Promise<LibraryItem> {
  return toLibraryItem(
    await RemoteLibraryApi.writeContent(id, content, connId),
  );
}

/** 远端文本内容读（512KiB/NUL 守卫在服务端——预览与附件预检/发送共用） */
export async function remoteLibraryText(
  id: number,
  connId: string,
): Promise<string> {
  const result = await RemoteLibraryApi.read(id, connId);
  return result.content;
}

/** 远端图片读 → dataUrl（mime 白名单 + base64 在服务端；dev/生产同链
 * ——远程态无本地路径，生产也不能 file:// 直链） */
export async function remoteLibraryImage(
  id: number,
  connId: string,
): Promise<string> {
  const result = await RemoteLibraryApi.readImage(id, connId);
  return `data:${result.mime};base64,${result.dataBase64}`;
}

/** webview 类预览直连流式 URL（webview 批 2026-11-11）：direct 连接拼
 *  baseUrl + query token（StaticTokenGuard 双形态鉴权，webview src 导航
 *  带不了 Bearer）；relay 连接无直连 HTTP 面——返回 null 由调用方维持
 *  不支持占位（token 为实例级静态密钥，桌面本地已持有，URL 不出本机
 *  webview partition） */
export async function remoteLibraryStreamUrl(
  id: number,
  connId: string,
): Promise<string | null> {
  const list = await ServerApi.listConnections();
  const conn = list.connections.find((c) => c.id === connId);
  if (!conn?.baseUrl || !conn.token) {
    return null;
  }
  const base = conn.baseUrl.replace(/\/+$/, "");
  // 端点常量（2026-12-02 补收编，此前手写字符串）
  const endpoint = ENDPOINTS.library.stream;
  return `${base}/${endpoint}?id=${id}&token=${encodeURIComponent(conn.token)}`;
}
