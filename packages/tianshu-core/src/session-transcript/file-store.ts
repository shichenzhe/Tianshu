/**
 * 会话记录文件层（TR 批，spec 2026-12-19 §4.2 / §4.5）：
 * - 目录懒建（首次写入才 mkdir，0700）；文件 0600——会话内容敏感；
 *   追加到已在文件时权限位带 0600 之外的位即收紧为 0600（只收紧不放宽）
 * - append：文件不以换行结尾时先补一个换行（崩溃残行自愈，Codex 同款）
 * - writeAll：临时文件 + rename 原子整写（新文件 / 孤儿重建）
 * - 同会话追加经 promise 尾链串行（不交错）；跨进程不加锁（单写者假设）
 * 纪律：禁用 enum 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源）。
 */
import {
  appendFile,
  chmod,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { sessionIdOfFileName, transcriptFileName } from "./records";
import { createTailQueue } from "./tail-queue";

const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const NEWLINE = 0x0a;

export interface TranscriptFileStore {
  readonly dir: string;
  pathOf(sessionId: number): string;
  /** 文件内容；仅文件不存在（ENOENT）返回 null，其余错误上抛 */
  readText(sessionId: number): Promise<{ text: string; size: number } | null>;
  /** 字节数；仅文件不存在（ENOENT）返回 -1，其余错误上抛 */
  sizeOf(sessionId: number): Promise<number>;
  /** 最后写入时间（mtime 毫秒）；仅文件不存在（ENOENT）返回 -1，其余错误上抛 */
  modifiedAt(sessionId: number): Promise<number>;
  /** 串行追加已编码的行（每行自带行尾换行）；返回追加后字节数 */
  append(sessionId: number, lines: readonly string[]): Promise<number>;
  /** 原子整写（临时文件 + rename）；返回字节数 */
  writeAll(sessionId: number, text: string): Promise<number>;
  remove(sessionId: number): Promise<boolean>;
  /** 目录内记录文件的会话 id（升序）；仅目录不存在（ENOENT）返回空表，
   *  其余错误（EACCES / ENOTDIR…）上抛——调用方告警，不静默当作空目录 */
  listSessionIds(): Promise<number[]>;
}

function transcriptPath(dir: string, sessionId: number): string {
  return path.join(dir, transcriptFileName(sessionId));
}

function isENOENT(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

/** 文件字节数与权限位；仅文件不存在（ENOENT）返回 null，其余错误上抛 */
async function statOfFile(
  file: string,
): Promise<{ size: number; mode: number; mtimeMs: number } | null> {
  try {
    const stats = await stat(file);
    return { size: stats.size, mode: stats.mode, mtimeMs: stats.mtimeMs };
  } catch (error) {
    if (isENOENT(error)) {
      return null;
    }
    throw error;
  }
}

/** 字节数；仅文件不存在（ENOENT）返回 -1，其余错误（EACCES 等）上抛 */
async function sizeOfFile(file: string): Promise<number> {
  return (await statOfFile(file))?.size ?? -1;
}

/** 最后写入时间（毫秒）；仅文件不存在（ENOENT）返回 -1，其余错误（EACCES 等）上抛 */
async function modifiedAtOfFile(file: string): Promise<number> {
  return (await statOfFile(file))?.mtimeMs ?? -1;
}

/** POSIX：权限位含 0600 之外的位（group / other / 执行位）才需收紧；
 *  已是 0600 子集的更严权限不放宽；Windows 无 POSIX 权限位不处理 */
function needsTightening(mode: number): boolean {
  return process.platform !== "win32" && (mode & 0o777 & ~FILE_MODE) !== 0;
}

/** 已在文件的权限纠正：仅当带 0600 之外的位时 chmod（外部以宽权限创建的
 *  文件不再带着宽权限累积会话内容） */
async function tightenPermissions(file: string, mode: number): Promise<void> {
  if (needsTightening(mode)) {
    await chmod(file, FILE_MODE);
  }
}

/** 末字节非换行（残行）时返回 true；空文件返回 false */
async function lacksTrailingNewline(
  file: string,
  size: number,
): Promise<boolean> {
  if (size <= 0) {
    return false;
  }
  const handle = await open(file, "r");
  try {
    const byte = Buffer.alloc(1);
    await handle.read(byte, 0, 1, size - 1);
    return byte[0] !== NEWLINE;
  } finally {
    await handle.close();
  }
}

async function appendUnlocked(
  dir: string,
  sessionId: number,
  lines: readonly string[],
): Promise<number> {
  await mkdir(dir, { recursive: true, mode: DIR_MODE });
  const file = transcriptPath(dir, sessionId);
  const existing = await statOfFile(file);
  if (existing === null) {
    await writeFile(file, "", { mode: FILE_MODE });
  } else {
    await tightenPermissions(file, existing.mode);
  }
  const size = existing?.size ?? 0;
  const prefix = (await lacksTrailingNewline(file, size)) ? "\n" : "";
  await appendFile(file, prefix + lines.join(""));
  return sizeOfFile(file);
}

async function writeAllUnlocked(
  dir: string,
  sessionId: number,
  text: string,
): Promise<number> {
  await mkdir(dir, { recursive: true, mode: DIR_MODE });
  const file = transcriptPath(dir, sessionId);
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temp, text, { mode: FILE_MODE });
  await rename(temp, file);
  return Buffer.byteLength(text);
}

/** 文件内容；仅文件不存在（ENOENT）返回 null，其余错误上抛（调用方自处） */
async function readTextOfFile(
  file: string,
): Promise<{ text: string; size: number } | null> {
  try {
    const text = await readFile(file, "utf8");
    return { text, size: Buffer.byteLength(text) };
  } catch (error) {
    if (isENOENT(error)) {
      return null;
    }
    throw error;
  }
}

async function removeFile(file: string): Promise<boolean> {
  const existed = (await sizeOfFile(file)) >= 0;
  await rm(file, { force: true });
  return existed;
}

/** 目录内记录文件的会话 id（升序）；目录不存在（ENOENT）即空表，其余错误上抛 */
async function listSessionIdsIn(dir: string): Promise<number[]> {
  const names = await readdir(dir).catch((error: unknown) => {
    if (isENOENT(error)) {
      return [] as string[];
    }
    throw error;
  });
  return names
    .map((name) => sessionIdOfFileName(name))
    .filter((id): id is number => id !== null)
    .sort((a, b) => a - b);
}

export function createTranscriptFileStore(dir: string): TranscriptFileStore {
  const { enqueue } = createTailQueue();
  const pathOf = (sessionId: number): string => transcriptPath(dir, sessionId);
  const sizeOf = (sessionId: number): Promise<number> =>
    sizeOfFile(pathOf(sessionId));
  return {
    dir,
    pathOf,
    readText: (sessionId) => readTextOfFile(pathOf(sessionId)),
    sizeOf,
    modifiedAt: (sessionId) => modifiedAtOfFile(pathOf(sessionId)),
    append: (sessionId, lines) =>
      enqueue(sessionId, () => appendUnlocked(dir, sessionId, lines)),
    writeAll: (sessionId, text) =>
      enqueue(sessionId, () => writeAllUnlocked(dir, sessionId, text)),
    remove: (sessionId) => removeFile(pathOf(sessionId)),
    listSessionIds: () => listSessionIdsIn(dir),
  };
}
