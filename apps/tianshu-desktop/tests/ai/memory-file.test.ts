/**
 * 个人记忆文件（MF，RM 批，spec 2026-12-22 §5）单测：真临时目录 + 内存 option 行。
 * - 归一与截限：形态归一作用于落盘与生效两处，截限只作用于生效副本（RM13）
 * - 未装配 = 文件面关闭：读回落、写只落影子行（既有单测零回归的前提，RM17）
 * - 读写：文件即真源、影子行落原文（RM11 / RM14）、权限、失败语义
 * - 整理输入取全文、带安全帽、缺席回落（RM34）
 * - 读叠加：loadPersonalization 与 settings:getAll 两入口（RM15）
 * - 启动回填与确保文件在场（RM16）；Application 装配绑定
 * - 原子写：改名被占用时退避重试（Windows EPERM / EBUSY）
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn() },
  app: {
    getPath: vi.fn(() => `/tmp/tianshu-memory-file-user-data-${process.pid}`),
    getAppPath: vi.fn(() => `/tmp/tianshu-memory-file-app-${process.pid}`),
    isPackaged: false,
  },
}));

vi.mock("../../electron/commons/Log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

/** 内存 option 行（findMany / updateMany / create 均可断言） */
const optionRows = new Map<string, string>();
const optionStub = {
  findMany: vi.fn(
    async (args: { where: { type: string; name?: { in: string[] } } }) => {
      const names = args.where.name?.in;
      return [...optionRows]
        .filter(([name]) => !names || names.includes(name))
        .map(([name, value]) => ({ name, value }));
    },
  ),
  updateMany: vi.fn(
    async (args: { where: { name: string }; data: { value: string } }) => {
      if (!optionRows.has(args.where.name)) {
        return { count: 0 };
      }
      optionRows.set(args.where.name, args.data.value);
      return { count: 1 };
    },
  ),
  create: vi.fn(async (args: { data: { name: string; value: string } }) => {
    optionRows.set(args.data.name, args.data.value);
    return {};
  }),
};
vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    option: {
      findMany: (args: unknown) => optionStub.findMany(args),
      updateMany: (args: unknown) => optionStub.updateMany(args),
      create: (args: unknown) => optionStub.create(args),
    },
  },
}));

import Log from "../../electron/commons/Log";
import prisma from "../../electron/commons/prisma-client";
import {
  PERSONALIZATION_KEYS,
  defaultPersonalization,
  memoryProfileKeyFor,
} from "../../electron/domains/ai/personalization/personalization.config";
import { loadPersonalization } from "../../electron/domains/ai/personalization/personalization.repo";
import {
  MEMORY_COMPILE_INPUT_LIMIT,
  MEMORY_PROFILE_LIMIT,
  RENAME_RETRY_DELAYS_MS,
  applyMemoryProfileFile,
  backfillMemoryFiles,
  effectiveMemoryText,
  ensureMemoryFile,
  installMemoryFile,
  memoryFileInstalled,
  normalizeMemoryText,
  overlayMemoryProfiles,
  persistPersonalizationOption,
  readMemoryCompileText,
  readMemoryProfile,
  readShadowProfile,
  uninstallMemoryFile,
  writeMemoryProfile,
} from "../../electron/domains/ai/personalization/memory-file";
import { MEMORY_PROFILE_LIMIT as MARKDOWN_PROFILE_LIMIT } from "../../src-react/domains/app-settings/model/memory-markdown";

const PROFILE_KEY = memoryProfileKeyFor(7);
const LEGACY_KEY = PERSONALIZATION_KEYS.memoryProfile;

let root: string;
const fileOf = (userId: number) =>
  path.join(root, "memory", String(userId), "memory.md");
/** 绕过模块直接落一份文件（模拟外部编辑器 / 旧版本） */
const putFile = (userId: number, text: string) => {
  mkdirSync(path.dirname(fileOf(userId)), { recursive: true });
  writeFileSync(fileOf(userId), text);
};

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "memory-file-"));
  optionRows.clear();
  vi.clearAllMocks();
  installMemoryFile({
    userDir: (userId) => path.dirname(fileOf(userId)),
  });
});

afterEach(() => {
  uninstallMemoryFile();
  rmSync(root, { recursive: true, force: true });
});

describe("normalizeMemoryText / effectiveMemoryText（RM13）", () => {
  it("形态归一：去 BOM、CRLF 与 CR 归一为 LF、去首尾空白", () => {
    expect(normalizeMemoryText("\uFEFF## 工作背景\r\n后端\r\n\r\n  ")).toBe(
      "## 工作背景\n后端",
    );
  });

  it("截限只作用于生效副本：超过上限只取前 8000 字符", () => {
    const long = "x".repeat(MEMORY_PROFILE_LIMIT + 500);
    expect(effectiveMemoryText(long)).toHaveLength(MEMORY_PROFILE_LIMIT);
    expect(normalizeMemoryText(long)).toHaveLength(MEMORY_PROFILE_LIMIT + 500);
  });
});

describe("未装配 = 文件面关闭（RM17）", () => {
  beforeEach(() => {
    uninstallMemoryFile();
  });

  it("读回落 fallback；写只落影子行（原文）、不触磁盘；叠加与回填均为空操作", async () => {
    const config = defaultPersonalization();
    const rows = [{ name: PROFILE_KEY, value: "库里" }];
    expect(memoryFileInstalled()).toBe(false);
    expect(await readMemoryProfile(7, "库里")).toBe("库里");
    await writeMemoryProfile(7, "  新画像  ");
    expect(optionRows.get(PROFILE_KEY)).toBe("  新画像  ");
    expect(existsSync(path.join(root, "memory"))).toBe(false);
    expect(await applyMemoryProfileFile(7, config)).toBe(config);
    expect(await overlayMemoryProfiles(rows)).toBe(rows);
    expect(await ensureMemoryFile(7, "x")).toBeNull();
    expect(await backfillMemoryFiles(prisma.option)).toBe(0);
  });
});

describe("writeMemoryProfile / readMemoryProfile（RM11 / RM14）", () => {
  it("写入：文件 = 形态归一后的全文（不截限）；影子行 = 原文；读回 = 截限后的生效值", async () => {
    const long = `  ${"x".repeat(MEMORY_PROFILE_LIMIT + 500)}  `;
    await writeMemoryProfile(7, long);
    expect(readFileSync(fileOf(7), "utf8")).toBe(long.trim());
    expect(optionRows.get(PROFILE_KEY)).toBe(long);
    expect(await readMemoryProfile(7, "不该用到")).toHaveLength(
      MEMORY_PROFILE_LIMIT,
    );
  });

  it("POSIX 权限：目录 0700、文件 0600；原子写不留临时文件", async () => {
    await writeMemoryProfile(7, "## 工作背景\n画像");
    expect(statSync(path.dirname(fileOf(7))).mode & 0o777).toBe(0o700);
    expect(statSync(fileOf(7)).mode & 0o777).toBe(0o600);
    expect(readdirSync(path.dirname(fileOf(7)))).toEqual(["memory.md"]);
  });

  it("文件缺席：读回落 fallback 且不告警；删除文件不等于清空（回落影子行，RM16）", async () => {
    await writeMemoryProfile(7, "第一次");
    rmSync(fileOf(7));
    expect(await readMemoryProfile(7, optionRows.get(PROFILE_KEY)!)).toBe(
      "第一次",
    );
    expect(Log.warn).not.toHaveBeenCalled();
  });

  it("读失败（路径被目录占用）：回落 fallback 并告警", async () => {
    mkdirSync(fileOf(7), { recursive: true });
    expect(await readMemoryProfile(7, "库里")).toBe("库里");
    expect(Log.warn).toHaveBeenCalled();
  });

  it("影子行写失败只告警、不致命；文件（真源）已写成功", async () => {
    // 根因：updateMany 拒绝即抛、走不到 create——不要再给 create 排一次性
    // 拒绝（clearAllMocks 不清一次性队列，残留会泄漏到后续用例）
    optionStub.updateMany.mockRejectedValueOnce(new Error("EACCES"));
    await expect(writeMemoryProfile(7, "画像")).resolves.toBeUndefined();
    expect(readFileSync(fileOf(7), "utf8")).toBe("画像");
    expect(Log.warn).toHaveBeenCalled();
  });

  it("文件写失败上抛（保存失败）且不落影子行", async () => {
    writeFileSync(path.join(root, "blocker"), "");
    installMemoryFile({ userDir: () => path.join(root, "blocker", "7") });
    await expect(writeMemoryProfile(7, "画像")).rejects.toThrow();
    expect(optionStub.updateMany).not.toHaveBeenCalled();
    expect(optionStub.create).not.toHaveBeenCalled();
  });
});

describe("persistPersonalizationOption（主进程写入口，RM14）", () => {
  it("画像键 → 记忆文件 + 影子行；其余键照旧落 option 表、不建文件", async () => {
    await persistPersonalizationOption(PROFILE_KEY, "文件里的画像");
    expect(readFileSync(fileOf(7), "utf8")).toBe("文件里的画像");
    expect(optionRows.get(PROFILE_KEY)).toBe("文件里的画像");
    await persistPersonalizationOption("theme", "dark");
    expect(optionRows.get("theme")).toBe("dark");
  });

  it("旧全局键（未登录态）不是画像键：只落 option 表、不建目录", async () => {
    await persistPersonalizationOption(LEGACY_KEY, "全局");
    expect(optionRows.get(LEGACY_KEY)).toBe("全局");
    expect(existsSync(path.join(root, "memory"))).toBe(false);
  });
});

describe("readMemoryCompileText（整理输入取全文，RM34）", () => {
  it("超过画像上限的文件：整理输入是不截限的全文（生效副本仍截到上限）", async () => {
    const full = "x".repeat(9000);
    putFile(7, full);
    expect(await readMemoryCompileText(7, "不该用到")).toBe(full);
    expect(await readMemoryProfile(7, "不该用到")).toHaveLength(
      MEMORY_PROFILE_LIMIT,
    );
  });

  it("超过整理输入安全帽：只取前 MEMORY_COMPILE_INPUT_LIMIT 字符", async () => {
    putFile(7, "y".repeat(MEMORY_COMPILE_INPUT_LIMIT + 500));
    expect(MEMORY_COMPILE_INPUT_LIMIT).toBe(MEMORY_PROFILE_LIMIT * 2);
    expect(await readMemoryCompileText(7, "不该用到")).toBe(
      "y".repeat(MEMORY_COMPILE_INPUT_LIMIT),
    );
  });

  it("整理说明的阈值与文件层的画像上限是同一个数（两处真源相等钉）", () => {
    // memory-compiler 的超限说明阈值与输出截限取 memory-markdown 的 MEMORY_PROFILE_LIMIT，
    // 文件层取 PERSONALIZATION_LIMITS.memoryProfile——两者分叉时「归一后不超限 ⇒ 无说明
    // 且 prompt 逐字一致」不再成立
    expect(MARKDOWN_PROFILE_LIMIT).toBe(MEMORY_PROFILE_LIMIT);
  });

  it("形态归一：去 BOM、换行归一为 LF、去首尾空白", async () => {
    putFile(7, "\uFEFF  甲\r\n乙  \n");
    expect(await readMemoryCompileText(7, "不该用到")).toBe("甲\n乙");
  });

  it("文件缺席：回落 fallback 且不告警", async () => {
    expect(await readMemoryCompileText(7, "生效副本")).toBe("生效副本");
    expect(Log.warn).not.toHaveBeenCalled();
  });

  it("读失败（路径被目录占用）：回落 fallback 并告警", async () => {
    mkdirSync(fileOf(7), { recursive: true });
    expect(await readMemoryCompileText(7, "生效副本")).toBe("生效副本");
    expect(Log.warn).toHaveBeenCalledTimes(1);
  });

  it("未装配（文件面关闭）：回落 fallback，不读盘", async () => {
    uninstallMemoryFile();
    putFile(7, "x".repeat(9000));
    expect(await readMemoryCompileText(7, "生效副本")).toBe("生效副本");
  });
});

describe("读叠加（RM15）", () => {
  it("loadPersonalization(userId)：文件在场取文件；文件改了下一次读即变；删了回落影子行", async () => {
    await writeMemoryProfile(7, "文件里的画像");
    expect((await loadPersonalization(7)).memoryProfile).toBe("文件里的画像");
    putFile(7, "手改后的画像");
    expect((await loadPersonalization(7)).memoryProfile).toBe("手改后的画像");
    rmSync(fileOf(7));
    expect((await loadPersonalization(7)).memoryProfile).toBe("文件里的画像");
  });

  it("loadPersonalization() 不带 userId（旧全局键路径）：不叠加", async () => {
    optionRows.set(LEGACY_KEY, "全局画像");
    expect((await loadPersonalization()).memoryProfile).toBe("全局画像");
  });

  it("overlayMemoryProfiles：画像键行的值换成文件生效值（归一）；其余行原样；不改入参", async () => {
    await writeMemoryProfile(7, "文件里的画像");
    const rows = [
      { name: "theme", value: "dark" },
      { name: PROFILE_KEY, value: "文件里的画像" },
      { name: LEGACY_KEY, value: "全局" },
    ];
    expect(await overlayMemoryProfiles(rows)).toEqual(rows);
    putFile(7, "  手改  ");
    const overlaid = await overlayMemoryProfiles(rows);
    expect(overlaid.map((row) => row.value)).toEqual(["dark", "手改", "全局"]);
    expect(rows[1].value).toBe("文件里的画像");
  });
});

describe("ensureMemoryFile / backfillMemoryFiles（RM16 / RM19）", () => {
  it("ensure：文件已在 → 路径 + 超限标志；缺席 → 以 fallback 补建（空 fallback 建空文件）", async () => {
    putFile(7, "x".repeat(MEMORY_PROFILE_LIMIT + 1));
    expect(await ensureMemoryFile(7, "不该用到")).toEqual({
      path: fileOf(7),
      overLimit: true,
    });
    expect(await ensureMemoryFile(8, "影子行画像")).toEqual({
      path: fileOf(8),
      overLimit: false,
    });
    expect(readFileSync(fileOf(8), "utf8")).toBe("影子行画像");
    await ensureMemoryFile(9, "");
    expect(readFileSync(fileOf(9), "utf8")).toBe("");
  });

  it("ensure：非法 userId 与未装配返回 null", async () => {
    expect(await ensureMemoryFile(0, "x")).toBeNull();
    uninstallMemoryFile();
    expect(await ensureMemoryFile(7, "x")).toBeNull();
  });

  it("backfill：非空画像行补建、空行不建、文件已在跳过（幂等）；旧全局键不建；返回补建数", async () => {
    optionRows.set(PROFILE_KEY, "  用户七的画像  ");
    optionRows.set(memoryProfileKeyFor(8), "   ");
    optionRows.set(memoryProfileKeyFor(9), "用户九的画像");
    await writeMemoryProfile(9, "已是文件的画像");
    optionRows.set(LEGACY_KEY, "旧全局画像");
    optionRows.set("theme", "dark");
    expect(await backfillMemoryFiles(prisma.option)).toBe(1);
    expect(readFileSync(fileOf(7), "utf8")).toBe("用户七的画像");
    expect(existsSync(fileOf(8))).toBe(false);
    expect(readFileSync(fileOf(9), "utf8")).toBe("已是文件的画像");
    expect(existsSync(path.join(root, "memory", "0"))).toBe(false);
    expect(await backfillMemoryFiles(prisma.option)).toBe(0);
  });

  it("backfill：读 option 行失败只告警、返回 0", async () => {
    optionStub.findMany.mockRejectedValueOnce(new Error("boom"));
    expect(await backfillMemoryFiles(prisma.option)).toBe(0);
    expect(Log.warn).toHaveBeenCalled();
  });
});

describe("readShadowProfile（补建底稿取影子行原文，RM32）", () => {
  it("用户行优先于旧全局行；用户行缺席才回落旧全局行（形态归一、不截限）", async () => {
    optionRows.set(LEGACY_KEY, `  ${"x".repeat(9000)}\r\n`);
    // 用户 7 还没有自己的行：回落旧全局行，取原文（不截限）并做形态归一
    expect(await readShadowProfile(7)).toHaveLength(9000);
    optionRows.set(PROFILE_KEY, "  用户七的画像  ");
    // 两行都在场：用户行优先
    expect(await readShadowProfile(7)).toBe("用户七的画像");
    optionRows.delete(LEGACY_KEY);
    optionRows.delete(PROFILE_KEY);
    expect(await readShadowProfile(7)).toBeNull();
  });

  it("读 option 行失败：告警并返回 null（调用方回落生效副本）", async () => {
    optionStub.findMany.mockRejectedValueOnce(new Error("boom"));
    expect(await readShadowProfile(7)).toBeNull();
    expect(Log.warn).toHaveBeenCalledWith(
      "[memory-file] 影子行读取失败，回落生效副本",
      expect.anything(),
    );
  });
});

describe("Application 装配绑定（漏注册时文件面静默关闭，RM17）", () => {
  it("Application.ts 注册记忆文件目录、启动回填，且被控面写入口走 persistPersonalizationOption", () => {
    const source = readFileSync(
      path.resolve(__dirname, "../../electron/Application.ts"),
      "utf8",
    );
    expect(
      source.split("installMemoryFile({ userDir: memoryUserDir })").length - 1,
    ).toBe(1);
    expect(source.split("backfillMemoryFiles(prisma.option)").length - 1).toBe(
      1,
    );
    expect(source).toContain("save: persistPersonalizationOption");
  });
});

/** 改名的真实实现：模块加载时先存（早于任何 spy），重试用例放行时装回去 */
const original = fsp.rename.bind(fsp);
/** 带 code 属性的 Error（Node 系统错误的形状；改名被占用时报 EPERM / EBUSY） */
const codeError = (code: string) => Object.assign(new Error(code), { code });
/** 该用户记忆目录下残留的临时文件（原子写成功与失败都不该留） */
const tmpFilesOf = (userId: number) =>
  readdirSync(path.dirname(fileOf(userId))).filter((name) =>
    name.endsWith(".tmp"),
  );
/** 文件写失败不落影子行（RM14）：影子行的两个写通道都没被调 */
const expectNoShadowRowWrite = () => {
  expect(optionStub.updateMany).not.toHaveBeenCalled();
  expect(optionStub.create).not.toHaveBeenCalled();
};

describe("原子写：改名被占用时重试（Windows EPERM / EBUSY）", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("前两次 EPERM、第三次放行：写入成功，rename 调了 3 次，不留临时文件", async () => {
    const spy = vi.spyOn(fsp, "rename");
    spy
      .mockRejectedValueOnce(codeError("EPERM"))
      .mockRejectedValueOnce(codeError("EPERM"));
    spy.mockImplementation(original);
    await writeMemoryProfile(7, "hello");
    expect(spy).toHaveBeenCalledTimes(3);
    expect(readFileSync(fileOf(7), "utf8")).toBe("hello");
    expect(optionRows.get(PROFILE_KEY)).toBe("hello");
    expect(tmpFilesOf(7)).toEqual([]);
  });

  it("不是 EPERM / EBUSY（ENOENT）：立即上抛，rename 恰 1 次", async () => {
    const spy = vi.spyOn(fsp, "rename");
    spy.mockRejectedValueOnce(codeError("ENOENT"));
    await expect(writeMemoryProfile(7, "hello")).rejects.toThrow(/ENOENT/);
    expect(spy).toHaveBeenCalledTimes(1);
    expectNoShadowRowWrite();
  });

  it("重试耗尽（四次都 EBUSY）：上抛最后一个错，rename 调 1 + RENAME_RETRY_DELAYS_MS.length 次，临时文件已清", async () => {
    const spy = vi.spyOn(fsp, "rename");
    spy.mockRejectedValue(codeError("EBUSY"));
    await expect(writeMemoryProfile(7, "hello")).rejects.toThrow(/EBUSY/);
    expect(spy).toHaveBeenCalledTimes(1 + RENAME_RETRY_DELAYS_MS.length);
    expect(tmpFilesOf(7)).toEqual([]);
    expectNoShadowRowWrite();
  });
});
