/**
 * 会话记录文件层（TR 批，spec 2026-12-19 §4.2 / §4.5）：
 * - 目录懒建（首次写入才 mkdir，0700）；文件 0600——会话内容敏感
 * - append：文件不以换行结尾时先补一个换行（崩溃残行自愈，Codex 同款）
 * - writeAll：临时文件 + rename 原子整写（新文件 / 孤儿重建）
 * - 同会话追加经 promise 尾链串行（不交错）；跨进程不加锁（单写者假设）
 * 纪律：禁用 enum 与构造参数属性（桌面 E2E 以 node strip-types 直跑 core 源）。
 */
import {
  appendFile,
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

const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const NEWLINE = 0x0a;

export interface TranscriptFileStore {
  readonly dir: string;
  pathOf(sessionId: number): string;
  /** 文件不存在返回 null */
  readText(sessionId: number): Promise<{ text: string; size: number } | null>;
  /** 字节数；文件不存在返回 -1 */
  sizeOf(sessionId: number): Promise<number>;
  /** 串行追加已编码的行（每行自带行尾换行）；返回追加后字节数 */
  append(sessionId: number, lines: readonly string[]): Promise<number>;
  /** 原子整写（临时文件 + rename）；返回字节数 */
  writeAll(sessionId: number, text: string): Promise<number>;
  remove(sessionId: number): Promise<boolean>;
  listSessionIds(): Promise<number[]>;
}

function transcriptPath(dir: string, sessionId: number): string {
  return path.join(dir, transcriptFileName(sessionId));
}

/** 字节数；文件不存在返回 -1 */
async function sizeOfFile(file: string): Promise<number> {
  return (await stat(file).catch(() => null))?.size ?? -1;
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

/** 每会话一条 promise 尾链：前序任务无论成败都接续，结算后自清 */
function createTailQueue() {
  const tails = new Map<number, Promise<unknown>>();
  const enqueue = <T>(
    sessionId: number,
    task: () => Promise<T>,
  ): Promise<T> => {
    const run = (tails.get(sessionId) ?? Promise.resolve()).then(task, task);
    const tail = run.catch(() => undefined);
    tails.set(sessionId, tail);
    void tail.then(() => {
      if (tails.get(sessionId) === tail) {
        tails.delete(sessionId);
      }
    });
    return run;
  };
  return enqueue;
}

async function appendUnlocked(
  dir: string,
  sessionId: number,
  lines: readonly string[],
): Promise<number> {
  await mkdir(dir, { recursive: true, mode: DIR_MODE });
  const file = transcriptPath(dir, sessionId);
  let size = await sizeOfFile(file);
  if (size < 0) {
    await writeFile(file, "", { mode: FILE_MODE });
    size = 0;
  }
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

async function readTextOfFile(
  file: string,
): Promise<{ text: string; size: number } | null> {
  try {
    const text = await readFile(file, "utf8");
    return { text, size: Buffer.byteLength(text) };
  } catch {
    return null;
  }
}

async function removeFile(file: string): Promise<boolean> {
  const existed = (await sizeOfFile(file)) >= 0;
  await rm(file, { force: true });
  return existed;
}

async function listSessionIdsIn(dir: string): Promise<number[]> {
  const names = await readdir(dir).catch(() => [] as string[]);
  return names
    .map((name) => sessionIdOfFileName(name))
    .filter((id): id is number => id !== null)
    .sort((a, b) => a - b);
}

export function createTranscriptFileStore(dir: string): TranscriptFileStore {
  const enqueue = createTailQueue();
  const pathOf = (sessionId: number): string => transcriptPath(dir, sessionId);
  const sizeOf = (sessionId: number): Promise<number> =>
    sizeOfFile(pathOf(sessionId));
  return {
    dir,
    pathOf,
    readText: (sessionId) => readTextOfFile(pathOf(sessionId)),
    sizeOf,
    append: (sessionId, lines) =>
      enqueue(sessionId, () => appendUnlocked(dir, sessionId, lines)),
    writeAll: (sessionId, text) =>
      enqueue(sessionId, () => writeAllUnlocked(dir, sessionId, text)),
    remove: (sessionId) => removeFile(pathOf(sessionId)),
    listSessionIds: () => listSessionIdsIn(dir),
  };
}
