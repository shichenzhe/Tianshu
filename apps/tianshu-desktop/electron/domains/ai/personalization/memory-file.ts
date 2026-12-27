/**
 * 个人记忆文件（MF，RM 批，spec 2026-12-22 §5）：画像记忆（memoryProfile）的真源——
 * 每用户一份 <数据根分组>/memory/<userId>/memory.md。
 * - 文件即真源（RM11）：读入口文件在场取文件、缺席回落 option 影子行；写入口先写
 *   文件、成功后落影子行（影子行用途：降级到旧版本不断忆；升级首启的回填来源；
 *   文件缺席时补建的底稿取行原文——生效副本已截限，超限画像用它补建会丢超出部分，RM32）
 * - 生效值 = 形态归一（去 BOM / 换行归一 / 去首尾空白）后截前 8000 字符；截限只作用
 *   于生效副本，盘上文件不动（RM13）
 * - 整理输入（RM34）：AI 整理喂给模型的当前记忆取文件全文——形态归一、不按画像上限截限，
 *   只受整理输入安全帽（2 倍上限）约束；超限时由提示词要求模型压回上限内
 * - 目录经显式注册注入（RM17）：本模块不静态依赖 commons/paths（它 import electron，
 *   而 personalization.repo 的间接依赖面很宽）。未注册 = 文件面关闭：读不叠加、写只
 *   落影子行——与改动前逐字一致
 * - 失败语义：读失败回落 + 告警；写文件失败上抛（真源写不进去不能报成功，RM14）；
 *   影子行写失败只告警
 * 纪律：禁用 enum 与构造参数属性；不新增依赖。
 */
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import prisma from "../../../commons/prisma-client";
import Log from "../../../commons/Log";
import {
  getAppOptionMap,
  listAppOptions,
  setAppOption,
  type OptionPrismaLike,
} from "../../app-settings/option-store";
import {
  PERSONALIZATION_KEYS,
  PERSONALIZATION_LIMITS,
  memoryProfileKeyFor,
  memoryProfileUserIdOf,
  type PersonalizationConfig,
} from "./personalization.config";

/** 记忆文件名（四段式画像 markdown 本体，无固定头 / frontmatter） */
export const MEMORY_FILE_NAME = "memory.md";
/** 画像生效副本的字符上限（单源 PERSONALIZATION_LIMITS.memoryProfile） */
export const MEMORY_PROFILE_LIMIT = PERSONALIZATION_LIMITS.memoryProfile;

/** 整理输入的安全帽（RM34）：进整理提示词的当前记忆最多取 2 倍画像上限 */
export const MEMORY_COMPILE_INPUT_LIMIT = MEMORY_PROFILE_LIMIT * 2;

const DIR_MODE = 0o700;
const FILE_MODE = 0o600;

/** 改名重试的退避间隔（毫秒，逐次放慢）：首试失败后最多再试这么多轮 */
export const RENAME_RETRY_DELAYS_MS: readonly number[] = [20, 50, 100, 200];

/** 值得重试的改名错误码：Windows 上目标或刚写完的临时文件被别的进程短暂占用
 *  （典型是杀毒软件扫描）时 rename 报 EPERM / EBUSY，片刻后再试即成 */
export const RETRYABLE_RENAME_CODES: ReadonlySet<string> = new Set([
  "EPERM",
  "EBUSY",
]);

/** 记忆文件信息（设置页记忆文件行 / 打开 / 显示位置的前置） */
export interface MemoryFileInfo {
  /** 记忆文件绝对路径 */
  path: string;
  /** 文件超过画像字符上限——生效副本被截断 */
  overLimit: boolean;
}

let userDirOf: ((userId: number) => string) | null = null;

/** 装配目录解析（Application 启动时调用一次；测试注册临时目录） */
export function installMemoryFile(location: {
  userDir: (userId: number) => string;
}): void {
  userDirOf = location.userDir;
}

/** 卸载目录解析（测试收尾）：文件面回到关闭态 */
export function uninstallMemoryFile(): void {
  userDirOf = null;
}

/** 文件面是否已装配 */
export function memoryFileInstalled(): boolean {
  return userDirOf !== null;
}

/** 某用户的记忆文件路径：未装配或 userId 非正整数返回 null */
function filePathOf(userId: number): string | null {
  if (userDirOf === null || !Number.isInteger(userId) || userId < 1) {
    return null;
  }
  return path.join(userDirOf(userId), MEMORY_FILE_NAME);
}

function isENOENT(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

/** 告警兜底：宿主 logger 自身抛错不得外溢 */
function warn(message: string, error?: unknown): void {
  try {
    Log.warn(message, error);
  } catch {
    // logger 抛错不影响调用方
  }
}

/** 形态归一：去 BOM、CRLF 与 CR 归一为 LF、去首尾空白 */
export function normalizeMemoryText(raw: string): string {
  return raw
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim();
}

/** 生效值：形态归一后截前 8000 字符（盘上文件不动） */
export function effectiveMemoryText(raw: string): string {
  return normalizeMemoryText(raw).slice(0, MEMORY_PROFILE_LIMIT);
}

/** 读文件原文；仅文件不存在（ENOENT）返回 null，其余错误上抛 */
async function readMemoryFile(filePath: string): Promise<string | null> {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (error) {
    if (isENOENT(error)) {
      return null;
    }
    throw error;
  }
}

/** 读某用户的记忆文件并投影成文本：文件缺席或读取失败回落 fallback（读失败告警），
 *  不外抛。生效值与整理输入共用这一段读逻辑，只是投影不同 */
async function readMemoryTextThrough(
  userId: number,
  fallback: string,
  project: (raw: string) => string,
): Promise<string> {
  const filePath = filePathOf(userId);
  if (filePath === null) {
    return fallback;
  }
  try {
    const raw = await readMemoryFile(filePath);
    return raw === null ? fallback : project(raw);
  } catch (error) {
    warn(
      `[memory-file] 用户 ${userId} 的记忆文件读取失败，回落库内影子行`,
      error,
    );
    return fallback;
  }
}

/** 读某用户的画像生效值：文件在场取文件；缺席或读取失败回落 fallback（option
 *  影子行）——不外抛 */
export async function readMemoryProfile(
  userId: number,
  fallback: string,
): Promise<string> {
  return readMemoryTextThrough(userId, fallback, effectiveMemoryText);
}

/** 整理输入文本（RM34）：形态归一后截前 MEMORY_COMPILE_INPUT_LIMIT 字符 */
function compileInputText(raw: string): string {
  return normalizeMemoryText(raw).slice(0, MEMORY_COMPILE_INPUT_LIMIT);
}

/** 读某用户的整理输入（RM34）：记忆文件全文——形态归一、不按画像上限截限，只受整理
 * 输入安全帽约束；文件缺席或读取失败回落 fallback（生效副本，与改动前的整理输入
 * 一致）——不外抛 */
export async function readMemoryCompileText(
  userId: number,
  fallback: string,
): Promise<string> {
  return readMemoryTextThrough(userId, fallback, compileInputText);
}

/** 取错误对象上的错误码（Node 系统错误的 code 属性）；取不到返回 undefined */
function codeOf(error: unknown): string | undefined {
  return (error as { code?: string } | undefined)?.code;
}

/**
 * 改名（临时文件 → 目标）被占用时退避重试。Windows 上 rename 覆盖已有文件时，
 * 目标或刚写完的临时文件被别的进程短暂占用（典型是杀毒软件扫描）会报
 * EPERM / EBUSY，片刻后再试即成：首试 + RENAME_RETRY_DELAYS_MS 各一轮（每轮
 * 失败先等那一档再试）；错误码不可重试或余量用尽即上抛最后一个错。
 * 等待走真实时间（node:timers/promises）——假定时器接管不了它
 */
async function renameWithRetry(temp: string, filePath: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fs.rename(temp, filePath);
      return;
    } catch (error) {
      const delay = RENAME_RETRY_DELAYS_MS[attempt];
      const code = codeOf(error);
      // 这一轮之后没有退避余量、或不是占用类错误：原样上抛
      if (delay === undefined || !RETRYABLE_RENAME_CODES.has(code ?? "")) {
        throw error;
      }
      await sleep(delay);
    }
  }
}

/** 原子整写：目录懒建（0700）→ 临时文件收紧 0600 → rename（被占用时退避重试，
 *  见 renameWithRetry）；任一步失败都清理临时文件后再抛（临时文件名对齐 core
 *  file-store 先例，备份遍历不残留） */
async function writeFileAtomically(
  filePath: string,
  text: string,
): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: DIR_MODE });
  const temp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(temp, text, { mode: FILE_MODE });
    await fs.chmod(temp, FILE_MODE);
    await renameWithRetry(temp, filePath);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * 写某用户的画像（全部写入口的唯一落点）：先写文件（形态归一、不截限），
 * 成功后落影子行（原文——与改动前逐字一致）。
 * 文件写失败 → 上抛（保存失败）；影子行写失败 → 只告警。
 */
export async function writeMemoryProfile(
  userId: number,
  text: string,
): Promise<void> {
  const filePath = filePathOf(userId);
  if (filePath !== null) {
    await writeFileAtomically(filePath, normalizeMemoryText(text));
  }
  try {
    await setAppOption(prisma.option, memoryProfileKeyFor(userId), text);
  } catch (error) {
    warn(`[memory-file] 用户 ${userId} 的画像影子行写入失败`, error);
  }
}

/** 个性化设置项的主进程写入口：画像键 → 记忆文件 + 影子行；其余键直落 option 表 */
export async function persistPersonalizationOption(
  name: string,
  value: string,
): Promise<void> {
  const userId = memoryProfileUserIdOf(name);
  return userId === null
    ? setAppOption(prisma.option, name, value)
    : writeMemoryProfile(userId, value);
}

/** loadPersonalization 的读叠加：画像换成记忆文件的生效值；其余字段不动 */
export async function applyMemoryProfileFile(
  userId: number,
  config: PersonalizationConfig,
): Promise<PersonalizationConfig> {
  if (!memoryFileInstalled()) {
    return config;
  }
  const profile = await readMemoryProfile(userId, config.memoryProfile);
  return profile === config.memoryProfile
    ? config
    : { ...config, memoryProfile: profile };
}

/** settings:getAll 的读叠加：每个画像键行的值换成对应用户记忆文件的生效值 */
export async function overlayMemoryProfiles(
  rows: Array<{ name: string; value: string }>,
): Promise<Array<{ name: string; value: string }>> {
  if (!memoryFileInstalled()) {
    return rows;
  }
  return Promise.all(
    rows.map(async (row) => {
      const userId = memoryProfileUserIdOf(row.name);
      return userId === null
        ? row
        : { ...row, value: await readMemoryProfile(userId, row.value) };
    }),
  );
}

/** 归一后是否超过画像字符上限（生效副本会被截断） */
function isOverLimit(raw: string): boolean {
  const normalized = normalizeMemoryText(raw);
  return normalized.length > MEMORY_PROFILE_LIMIT;
}

/**
 * 确保记忆文件在场并返回其信息（设置页记忆文件行 / 打开 / 显示位置的前置）：
 * 文件缺席时以 fallback（影子行）补建——空画像也建空文件，保证「打开」有文件可开。
 * 未装配或 userId 非法返回 null；建文件失败上抛（调用方映射错误码）
 */
export async function ensureMemoryFile(
  userId: number,
  fallback: string,
): Promise<MemoryFileInfo | null> {
  const filePath = filePathOf(userId);
  if (filePath === null) {
    return null;
  }
  const raw = await readMemoryFile(filePath);
  if (raw !== null) {
    return { path: filePath, overLimit: isOverLimit(raw) };
  }
  const text = normalizeMemoryText(fallback);
  await writeFileAtomically(filePath, text);
  return { path: filePath, overLimit: isOverLimit(text) };
}

/** 读影子行失败：告警并按「没有行」处理（调用方回落生效副本） */
function profileRowsOrNone(error: unknown): Map<string, string> {
  warn("[memory-file] 影子行读取失败，回落生效副本", error);
  return new Map<string, string>();
}

/** 影子行原文（与启动回填同款：形态归一、不截限）：记忆文件缺席时补建的底稿。
 *  先找当前用户的画像行，找不到再找旧全局键的行；都没有返回 null */
export async function readShadowProfile(
  userId: number,
): Promise<string | null> {
  const names = [
    memoryProfileKeyFor(userId),
    PERSONALIZATION_KEYS.memoryProfile,
  ];
  const map = await getAppOptionMap(prisma.option, names).catch(
    profileRowsOrNone,
  );
  for (const name of names) {
    const raw = map.get(name);
    if (raw !== undefined) {
      return normalizeMemoryText(raw);
    }
  }
  return null;
}

/**
 * 启动回填（RM16）：库里画像行非空而文件尚不存在的用户，把行值落成文件。
 * 幂等（文件已在即跳过）；任何单项失败只告警不中断。返回补建数
 */
export async function backfillMemoryFiles(
  db: OptionPrismaLike,
): Promise<number> {
  if (!memoryFileInstalled()) {
    return 0;
  }
  const rows = await listAppOptions(db).catch((error: unknown) => {
    warn("[memory-file] 启动回填读 option 行失败", error);
    return [] as Array<{ name: string; value: string }>;
  });
  let created = 0;
  for (const row of rows) {
    if (await backfillRow(row)) {
      created += 1;
    }
  }
  return created;
}

/** 单个画像行的回填：画像键、行值非空、文件缺席才落文件；失败只告警。返回是否补建 */
async function backfillRow(row: {
  name: string;
  value: string;
}): Promise<boolean> {
  const userId = memoryProfileUserIdOf(row.name);
  const filePath = userId === null ? null : filePathOf(userId);
  const text = normalizeMemoryText(row.value);
  if (filePath === null || text === "") {
    return false;
  }
  try {
    if ((await readMemoryFile(filePath)) !== null) {
      return false;
    }
    await writeFileAtomically(filePath, text);
    return true;
  } catch (error) {
    warn(`[memory-file] 用户 ${userId} 的记忆文件回填失败`, error);
    return false;
  }
}
