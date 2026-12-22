/**
 * RM spec §11 的验收条目——真库集成（RM 清偿批，spec §13.4 / RM30）。
 * 临时数据根（tests/setup.ts）上的真库：跑迁移建表，经真实的 option-store、
 * IPC 处理器、会话记录门面与文件系统走通验收链路。库、门面、文件系统
 * 不用替身（electron / Log / undici 为桩），不改 ~/.tianshu。
 * §11.5（无头端配置）由服务端 spec 覆盖；§11.8（备份档）由 tests/ai/backup 覆盖；
 * 设置页上的点击与输入由组件测试覆盖；§11.10 的模型调用是替身。
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

// 失败即停闸（早于一切 import 的副作用）：数据根由 tests/setup.ts 指到临时目录。
// 环境变量缺席时路径解析会落到真实的 ~/.tianshu——prisma-client 在模块求值期就
// 建目录，beforeAll 的 runMigrations 与 afterEach 的 rmSync 更会直接改真实数据
const dataRoot = vi.hoisted(() => {
  const root = process.env.TIANSHU_DATA_ROOT;
  if (!root) {
    throw new Error(
      "真库测试要求 TIANSHU_DATA_ROOT 指向临时数据根（tests/setup.ts 负责）",
    );
  }
  return root;
});

vi.mock("electron", () => ({
  app: {
    // 桩路径落本次运行的临时数据根下（tests/setup.ts）：ensureTianshuData
    // 会读 <userData>/data-root.json 并从 userData、appPath 迁旧数据——
    // 固定的 /tmp 路径在机器上恰好有同名文件时会碰真实数据
    getPath: vi.fn(() => `${dataRoot}/electron-user-data`),
    getAppPath: vi.fn(() => `${dataRoot}/electron-app`),
    isPackaged: false,
    getName: vi.fn(() => "tianshu"),
    getVersion: vi.fn(() => "0.0.0-test"),
    on: vi.fn(),
    getLoginItemSettings: vi.fn(() => ({ openAtLogin: false })),
    setLoginItemSettings: vi.fn(),
    relaunch: vi.fn(),
    exit: vi.fn(),
  },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  shell: {
    showItemInFolder: vi.fn(),
    openPath: vi.fn(async () => ""),
    beep: vi.fn(),
    openExternal: vi.fn(async () => undefined),
  },
  dialog: { showOpenDialog: vi.fn() },
  session: { defaultSession: { setProxy: vi.fn(async () => undefined) } },
  powerSaveBlocker: {
    start: vi.fn(),
    stop: vi.fn(),
    isStarted: vi.fn(() => false),
  },
  Notification: Object.assign(vi.fn(), { isSupported: vi.fn(() => false) }),
  BrowserWindow: { getAllWindows: () => [] },
}));

// SettingsService 的模块图静态引入 undici（proxy-dispatcher），照
// settings.service.test.ts 的桩补齐（PolicyDispatcher 的基类等）
vi.mock("undici", () => ({
  Agent: vi.fn(),
  EnvHttpProxyAgent: vi.fn(),
  ProxyAgent: vi.fn(),
  setGlobalDispatcher: vi.fn(),
  Dispatcher: class {},
}));

vi.mock("../../electron/commons/Log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// §11.10 走真实的 MemoryService 装配（整理输入取全文，RM34）：模型调用不落地——
// 其余导出（素材提取 / 模型解析 / 输出校验）保留真实实现
const compileMemoryMock = vi.hoisted(() => vi.fn());
vi.mock(
  "../../electron/domains/ai/personalization/memory-compiler",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../electron/domains/ai/personalization/memory-compiler")
      >();
    return { ...actual, compileMemory: compileMemoryMock };
  },
);

import { ipcMain } from "electron";
import Log from "../../electron/commons/Log";
import { Constants } from "../../electron/Constants";
import prisma from "../../electron/commons/prisma-client";
import { memoryUserDir, transcriptsDir } from "../../electron/commons/paths";
import { runMigrations } from "../../electron/infrastructure/migrations/runner";
import SettingsService from "../../electron/domains/app-settings/settings.service";
import {
  OPTION_NAMES,
  getAppOptionMap,
  setAppOption,
} from "../../electron/domains/app-settings/option-store";
import { sessionTranscripts } from "../../electron/domains/ai/chat/session-transcript";
import { MemoryFileService } from "../../electron/domains/ai/personalization/memory-file-ipc";
import {
  MEMORY_FILE_NAME,
  backfillMemoryFiles,
  installMemoryFile,
} from "../../electron/domains/ai/personalization/memory-file";
import MemoryService from "../../electron/domains/ai/personalization/memory.service";
import { loadPersonalization } from "../../electron/domains/ai/personalization/personalization.repo";
import {
  PERSONALIZATION_KEYS,
  memoryProfileKeyFor,
} from "../../electron/domains/ai/personalization/personalization.config";

/** 取 ipcMain.handle 登记的处理器（直调时首位传 undefined 占事件位） */
const handlerOf = (channel: string) =>
  vi
    .mocked(ipcMain.handle)
    .mock.calls.find(([name]) => name === channel)?.[1] as (
    ...args: unknown[]
  ) => unknown;

const DAY_MS = 24 * 60 * 60 * 1000;
const aged = (file: string, daysAgo: number): void => {
  const at = new Date(Date.now() - daysAgo * DAY_MS);
  utimesSync(file, at, at);
};
const putFile = (
  sessionId: number,
  lines: string[],
  daysAgo: number,
): string => {
  const dir = transcriptsDir();
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${sessionId}.jsonl`);
  writeFileSync(file, lines.join("\n") + "\n");
  aged(file, daysAgo);
  return file;
};

/** 真库里种一行工作空间 + 会话 + 一条 user 消息，返回消息正文（重建断言用）；
 *  userId 缺省 4201 */
const seedSession = async (
  sessionId: number,
  userId: number = 4201,
): Promise<string> => {
  const workspace = await prisma.workspace.create({
    data: { name: `验收工作空间 ${sessionId}` },
  });
  await prisma.session.create({
    data: {
      id: sessionId,
      workspaceId: workspace.id,
      title: `验收会话 ${sessionId}`,
      userId,
    },
  });
  const text = `rm-acceptance-${sessionId}`;
  await prisma.message.create({
    data: {
      sessionId,
      role: "user",
      blocks: JSON.stringify([{ type: "text", text }]),
    },
  });
  return text;
};

const memoryFileOf = (userId: number): string =>
  path.join(memoryUserDir(userId), MEMORY_FILE_NAME);

/** 真库 + 文件系统上的清扫，全量并行下可能超过 waitFor 缺省的 1 秒 */
const SWEEP_WAIT_MS = 3000;

/** 把保留期复位成缺省，并等写后即扫的清扫跑完——否则它会拖到下一用例建好
 *  过期文件之后才轮到删除，串场误删。牺牲文件恒为候选里的最后一个（id 最大），
 *  waitFor 等它被删即清扫结束 */
const drainRetentionSweep = async (): Promise<void> => {
  const drain = putFile(919_999, [], 400);
  await handlerOf("settings:setTranscriptRetention")(undefined, {
    enabled: true,
    days: 30,
  });
  await vi.waitFor(
    () => {
      expect(existsSync(drain)).toBe(false);
    },
    { timeout: SWEEP_WAIT_MS },
  );
};

/** 收起迁移执行器的 console.info 并收集成行；返回收集到的行与恢复函数——只收 info
 *  一路，迁移里的 warn / error 在绿跑时照样可见 */
function captureConsole(): { lines: string[]; restore: () => void } {
  const lines: string[] = [];
  const spies = (["info"] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines.push(`${method} ${args.join(" ")}`);
    }),
  );
  return {
    lines,
    restore: () => spies.forEach((spy) => spy.mockRestore()),
  };
}

/** 迁移期间收起 SQL 执行器的逐文件 info 输出，只在迁移抛错时回放——红跑时失败信息
 *  不被淹没，迁移本身坏了时轨迹还在 */
async function runMigrationsQuietly(): Promise<void> {
  const { lines, restore } = captureConsole();
  try {
    const result = await runMigrations(Constants.DATABASE_VERSION);
    expect(result.from).toBe(0);
  } catch (error) {
    lines.forEach((line) => {
      process.stderr.write(`${line}\n`);
    });
    throw error;
  } finally {
    restore();
  }
}

beforeAll(async () => {
  // 路径解析必须落在闸校验过的根下（transcriptsDir / memoryUserDir 不经桩）
  expect(transcriptsDir().startsWith(dataRoot)).toBe(true);
  expect(memoryUserDir(4201).startsWith(dataRoot)).toBe(true);
  await runMigrationsQuietly();
  installMemoryFile({ userDir: memoryUserDir });
  new SettingsService();
});

afterEach(async () => {
  await drainRetentionSweep();
  // 清桩放在排空之后：复位触发的清扫会记一条 info
  vi.mocked(Log.info).mockClear();
  vi.mocked(Log.warn).mockClear();
  vi.mocked(Log.error).mockClear();
  rmSync(transcriptsDir(), { recursive: true, force: true });
  rmSync(memoryUserDir(4201), { recursive: true, force: true });
  rmSync(memoryUserDir(4202), { recursive: true, force: true });
  rmSync(memoryUserDir(4203), { recursive: true, force: true });
  compileMemoryMock.mockReset();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("RM spec §11 验收条目（真库集成）", () => {
  it("§11.1 过期文件被删、会话仍在、同步后由库回填重建", async () => {
    const sessionId = 910_001;
    const text = await seedSession(sessionId);
    const file = putFile(sessionId, [], 31);
    expect(await sessionTranscripts().sweepExpired()).toBe(1);
    expect(existsSync(file)).toBe(false);
    expect(
      await prisma.session.findUnique({ where: { id: sessionId } }),
    ).not.toBeNull();
    const rebuilt = await sessionTranscripts().sync(sessionId);
    expect(rebuilt).toBe(file);
    expect(readFileSync(file, "utf8")).toContain(text);
  });

  it("§11.2 29 天前的文件不动；有未收尾回合的会话文件不动", async () => {
    const freshFile = putFile(910_011, [], 29);
    const sessionId = 910_012;
    await seedSession(sessionId);
    // 未收尾回合是投影器的进程内状态：先同步建出文件、再开回合
    // （直接往文件里写 turn_start 行不算数）
    const openFile = await sessionTranscripts().sync(sessionId);
    expect(openFile).toBe(path.join(transcriptsDir(), `${sessionId}.jsonl`));
    await sessionTranscripts().turnHooks().turnStart(sessionId, {
      turnKey: "t1",
      kind: "send",
      resumed: false,
    });
    aged(openFile!, 40);
    expect(await sessionTranscripts().sweepExpired()).toBe(0);
    expect(existsSync(freshFile)).toBe(true);
    expect(existsSync(openFile!)).toBe(true);
  });

  it("§11.3 关闭后不清扫；改天数后立即清扫一次", async () => {
    // 夹具文件必须已过期（40 天 > 缺省 30 天）：否则关闭被无视、照 30 天
    // 清扫时它也不过期，「关闭后不清扫」的断言就没有牙
    const file = putFile(910_013, [], 40);
    await handlerOf("settings:setTranscriptRetention")(undefined, {
      enabled: false,
    });
    // 关闭 → 生效天数为 null（days 落库仍 30），不删任何文件
    expect(await sessionTranscripts().sweepExpiredWithInfo()).toEqual({
      removed: 0,
      days: null,
    });
    expect(existsSync(file)).toBe(true);
    await handlerOf("settings:setTranscriptRetention")(undefined, {
      enabled: true,
      days: 7,
    });
    // 写设置后门面自己扫了一次：不等手动清扫，轮询到文件被删
    await vi.waitFor(
      () => {
        expect(existsSync(file)).toBe(false);
      },
      { timeout: SWEEP_WAIT_MS },
    );
    expect(
      await handlerOf("settings:getTranscriptRetention")(undefined),
    ).toEqual({ enabled: true, days: 7 });
  });

  it("§11.4 配置行是坏 JSON：不清扫、告警一次、设置页读到关闭", async () => {
    const file = putFile(910_014, [], 40);
    await handlerOf("settings:set")(
      undefined,
      OPTION_NAMES.transcriptsRetention,
      "{bad json",
    );
    expect(await sessionTranscripts().sweepExpiredWithInfo()).toEqual({
      removed: 0,
      days: null,
    });
    expect(await sessionTranscripts().sweepExpiredWithInfo()).toEqual({
      removed: 0,
      days: null,
    });
    expect(existsSync(file)).toBe(true);
    // 不可解析只告警一次（读值有缓存；设置重写后允许再告警一次）
    expect(
      vi
        .mocked(Log.warn)
        .mock.calls.filter(([message]) => String(message).includes("保留期")),
    ).toHaveLength(1);
    expect(
      await handlerOf("settings:getTranscriptRetention")(undefined),
    ).toEqual({ enabled: false, days: 30 });
  });

  it("§11.6 升级回填：库内既有画像落成文件且幂等；旧全局键用户首读后也有文件", async () => {
    await setAppOption(
      prisma.option,
      memoryProfileKeyFor(4201),
      "user 4201 profile",
    );
    await setAppOption(
      prisma.option,
      PERSONALIZATION_KEYS.memoryProfile,
      "legacy profile",
    );
    expect(await backfillMemoryFiles(prisma.option)).toBe(1);
    expect(readFileSync(memoryFileOf(4201), "utf8")).toBe("user 4201 profile");
    expect(await backfillMemoryFiles(prisma.option)).toBe(0);
    // 旧全局键的用户：首次带 userId 读取把旧全局行搬入用户命名空间
    await loadPersonalization(4202);
    // 搬移确实落了库：用户命名空间的行在场（只看文件内容钉不住搬移——
    // readShadowProfile 自己也会回落旧全局键）
    const userKey = memoryProfileKeyFor(4202);
    expect((await getAppOptionMap(prisma.option, [userKey])).get(userKey)).toBe(
      "legacy profile",
    );
    const info = await new MemoryFileService().fileInfo(4202);
    expect(info).not.toBeNull();
    expect(readFileSync(info!.path, "utf8")).toBe("legacy profile");
    if (process.platform !== "win32") {
      expect(statSync(memoryUserDir(4201)).mode & 0o777).toBe(0o700);
      expect(statSync(memoryFileOf(4201)).mode & 0o777).toBe(0o600);
      expect(statSync(memoryUserDir(4202)).mode & 0o777).toBe(0o700);
      expect(statSync(info!.path).mode & 0o777).toBe(0o600);
    }
  });

  it("§11.7 外部改文件后不重启即生效", async () => {
    const key = memoryProfileKeyFor(4201);
    await setAppOption(prisma.option, key, "库内影子行");
    mkdirSync(memoryUserDir(4201), { recursive: true });
    writeFileSync(memoryFileOf(4201), "edited externally");
    const rows = (await handlerOf("settings:getAll")(undefined)) as Array<{
      name: string;
      value: string;
    }>;
    expect(rows.find((row) => row.name === key)?.value).toBe(
      "edited externally",
    );
    expect((await loadPersonalization(4201)).memoryProfile).toBe(
      "edited externally",
    );
  });

  it("§11.9 超限：注入用前 8000 字符、提示超限、文件不被改写", async () => {
    mkdirSync(memoryUserDir(4201), { recursive: true });
    writeFileSync(memoryFileOf(4201), "x".repeat(9000));
    expect((await loadPersonalization(4201)).memoryProfile).toHaveLength(8000);
    const info = await new MemoryFileService().fileInfo(4201);
    expect(info?.overLimit).toBe(true);
    expect(readFileSync(memoryFileOf(4201), "utf8")).toHaveLength(9000);
  });

  it("§11.10 超限文件被整理：模型收到文件全文，产物整写回后不再超限", async () => {
    // 承重准备：手动整理无对话材料即 MEMORY_NO_MATERIAL（闸门见 memory.service 的
    // passGates），种一条会话让闸门放行
    await seedSession(910_020, 4203);
    mkdirSync(memoryUserDir(4203), { recursive: true });
    const full = "z".repeat(9000);
    writeFileSync(memoryFileOf(4203), full);
    const compiled =
      "## 工作背景\n压缩后的画像\n\n## 个人背景\nb\n\n## 当前关注\nc\n\n## 近期动态\nd";
    compileMemoryMock.mockResolvedValue(compiled);
    const service = new MemoryService({
      providerRepo: {
        getRuntimeInfo: async () => ({
          type: "openai-compatible",
          baseUrl: "http://x",
        }),
      },
      modelRepo: {
        getById: async (id: number) => ({
          id,
          providerId: 1,
          modelId: "m1",
          enabled: true,
        }),
        listAllEnabledAnyUser: async () => [
          { id: 1, providerId: 1, modelId: "m1", enabled: true },
        ],
      },
    });
    expect(await service.compileNow(4203)).toEqual({
      ok: true,
      memory: compiled,
    });
    expect(compileMemoryMock).toHaveBeenCalledTimes(1);
    const fed = (
      compileMemoryMock.mock.calls[0][0] as {
        currentMemory: string;
      }
    ).currentMemory;
    expect(fed).toBe(full);
    expect(readFileSync(memoryFileOf(4203), "utf8")).toBe(compiled);
    const profileKey = memoryProfileKeyFor(4203);
    expect(
      (await getAppOptionMap(prisma.option, [profileKey])).get(profileKey),
    ).toBe(compiled);
    expect((await new MemoryFileService().fileInfo(4203))?.overLimit).toBe(
      false,
    );
    await prisma.option.deleteMany({
      where: { name: { startsWith: "personalization.4203." } },
    });
  });
});
