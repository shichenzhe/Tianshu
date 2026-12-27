/**
 * builtin-skills 单测：内置技能启动自愈安装与升级
 * 纯 Node：临时目录模拟 builtinRoot/skillsRoot + 内存 stub prisma。
 * 升级路径靠目标目录里的标记文件（内容 = 安装那一刻内置版 SKILL.md 的指纹）。
 * 目录在时按次序判定：有标记且内容 ≠ 标记 ≠ 当前内置 → 用户改过，文件不动；
 * 没有标记 → 问库，记录是用户装的（source 非 builtin 或带版本 / slug）就归
 * 用户、文件与记录都不碰，否则视作本批之前装的、覆盖一次；然后才看内置资源
 * 在不在（缺失 → 只纠 source）；内容就是当前内置版 → 已是最新，不复制，标记
 * 缺失 / 过时才补写；标记 = 当前内容 ≠ 内置 → 落后，升级；SKILL.md 缺失
 * （ENOENT）→ 视同目录缺。SKILL.md 与标记文件都只有 ENOENT 算缺失：标记
 * 文件读得到才算没有标记，读失败原样上抛。其余情况
 * （最新 / 用户改过 / 内置资源缺失而目录在）只 upsert 纠 source。逐技能隔离：
 * 一个出错不阻断其余，循环后上抛第一个错。禁用记录不阻判定，卸载(目录被删)
 * 后重启恢复(重装)。
 */
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// 「读失败不等于缺失」的用例要让对某一个文件（SKILL.md / 标记文件）的读取按
// 给定错误码失败。node:fs 的模块命名空间 spyOn 不了（vitest 4：Module
// namespace is not configurable in ESM），改走部分 mock：readFileSync 包一层，
// 命中 fsFault.file 才抛 fsFault.error，其余调用原样透传（其余用例零感知；
// afterEach 清）
const fsFault = vi.hoisted(() => ({
  file: null as string | null,
  error: null as Error | null,
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  // readFileSync 是重载签名,按「任意参数」转一道再调,免得逐个重载对类型
  const read = actual.readFileSync as unknown as AnyFn;
  const readFileSync = ((file: unknown, options: unknown) => {
    if (fsFault.file !== null && String(file) === fsFault.file) {
      throw fsFault.error;
    }
    return read(file, options);
  }) as unknown as typeof actual.readFileSync;
  return { ...actual, readFileSync };
});

type AnyFn = (...args: unknown[]) => unknown;

import {
  BUILTIN_MARKER_FILE,
  ensureBuiltinSkills,
  fingerprintOf,
  readMarker,
} from "../../electron/domains/ai/skill/builtin-skills";
import type {
  SkillRecordDbRow,
  SkillRecordPrismaLike,
} from "../../electron/domains/ai/skill/skill-installer";

const SKILL_MD = `---
name: skill-creator
description: 指导创建自定义技能
---

# 技能创作指南

正文内容`;

const DESCRIPTION = "指导创建自定义技能";

const WORKFLOW_MD = `---
name: workflow-creator
description: 指导创建工作流
---

# 工作流创作指南

正文内容`;

const WORKFLOW_DESCRIPTION = "指导创建工作流";

/** 本批之前装的旧版内置内容（与内置资源不同，用来区分覆盖前 / 覆盖后） */
const LEGACY_MD =
  "---\nname: skill-creator\ndescription: 旧版内置\n---\n\n旧版正文";

const LEGACY_WORKFLOW_MD =
  "---\nname: workflow-creator\ndescription: 旧版内置工作流\n---\n\n旧版正文";

/** 用户手动改过的内容 */
const USER_MD =
  "---\nname: skill-creator\ndescription: 用户手动改过的版本\n---\n\n用户正文";

const USER_WORKFLOW_MD =
  "---\nname: workflow-creator\ndescription: 用户手动改过的版本\n---\n\n用户正文";

const sha256 = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

const skillFile = (dir: string): string => path.join(dir, "SKILL.md");

const markerFile = (dir: string): string => path.join(dir, BUILTIN_MARKER_FILE);

interface UpsertArgs {
  where: { name: string };
  create: Record<string, unknown>;
  update: Record<string, unknown>;
}

/** prisma skillRecord 结构子集 stub：内存 Map + findFirst / upsert 调用记录 */
function createPrismaStub(
  seed: Array<Partial<SkillRecordDbRow> & { name: string }> = [],
) {
  const rows = new Map<string, SkillRecordDbRow>();
  let nextId = 1;
  for (const item of seed) {
    rows.set(item.name, {
      id: item.id ?? nextId++,
      name: item.name,
      slug: item.slug ?? null,
      version: item.version ?? null,
      source: item.source ?? "local",
      dir: item.dir ?? "",
      description: item.description ?? null,
      enabled: item.enabled ?? true,
      installedAt: item.installedAt ?? new Date(0),
    });
  }
  const upsertCalls: UpsertArgs[] = [];
  const findFirstCalls: string[] = [];
  const prisma: SkillRecordPrismaLike = {
    async findFirst(args) {
      findFirstCalls.push(args.where.name);
      return rows.get(args.where.name) ?? null;
    },
    async upsert(args) {
      upsertCalls.push(args as unknown as UpsertArgs);
      const existing = rows.get(args.where.name);
      if (existing) return existing;
      const created: SkillRecordDbRow = {
        ...(args.create as unknown as SkillRecordDbRow),
        id: nextId++,
        enabled: true,
        installedAt: new Date(),
      };
      rows.set(args.where.name, created);
      return created;
    },
    async delete() {
      return undefined;
    },
  };
  return { prisma, upsertCalls, findFirstCalls };
}

const tmpDirs: string[] = [];
function makeTmpDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "tianshu-builtin-"));
  tmpDirs.push(dir);
  return dir;
}

/** 让对 file 的 readFileSync 抛给定错误码的错误（带 code，像真实的 fs 错误） */
function failReadsOf(file: string, code: string): void {
  fsFault.file = file;
  fsFault.error = Object.assign(new Error(`${code}: 读不了（用例注入）`), {
    code,
  });
}

function clearReadFault(): void {
  fsFault.file = null;
  fsFault.error = null;
}

afterEach(() => {
  clearReadFault();
  for (const dir of tmpDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** 构造含全部内置技能资源的 builtinRoot */
function makeBuiltinRoot(): string {
  const root = makeTmpDir();
  mkdirSync(path.join(root, "skill-creator"), { recursive: true });
  writeFileSync(path.join(root, "skill-creator", "SKILL.md"), SKILL_MD, "utf8");
  mkdirSync(path.join(root, "workflow-creator"), { recursive: true });
  writeFileSync(
    path.join(root, "workflow-creator", "SKILL.md"),
    WORKFLOW_MD,
    "utf8",
  );
  return root;
}

function makeDeps(
  builtinRoot: string,
  seed: Array<Partial<SkillRecordDbRow> & { name: string }> = [],
) {
  const skillsRoot = makeTmpDir();
  const stub = createPrismaStub(seed);
  return {
    deps: { builtinRoot, skillsRoot, prisma: stub.prisma },
    skillsRoot,
    ...stub,
  };
}

/** 在 skillsRoot 下造一个已存在的技能目录（SKILL.md + 可选标记），返回目录 */
function writeInstalled(
  skillsRoot: string,
  name: string,
  content: string,
  marker?: string,
): string {
  const dir = path.join(skillsRoot, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(skillFile(dir), content, "utf8");
  if (marker !== undefined) {
    writeFileSync(markerFile(dir), marker, "utf8");
  }
  return dir;
}

/** 内置版指纹（夹具里 builtinRoot 必有该技能的 SKILL.md，取不到即夹具搭错） */
function bundledFingerprint(builtinRoot: string, name: string): string {
  const fingerprint = fingerprintOf(path.join(builtinRoot, name));
  if (fingerprint === null) {
    throw new Error(`夹具缺内置资源: ${name}`);
  }
  return fingerprint;
}

/**
 * 造一个「装好且是最新」的内置技能目录：SKILL.md 与内置版逐字节相同，
 * 标记 = 内置版指纹（即 ensureBuiltinSkills 装完之后的样子）
 */
function writeUpToDate(
  builtinRoot: string,
  skillsRoot: string,
  name: string,
): string {
  return writeInstalled(
    skillsRoot,
    name,
    readFileSync(path.join(builtinRoot, name, "SKILL.md"), "utf8"),
    bundledFingerprint(builtinRoot, name),
  );
}

function callFor(upsertCalls: UpsertArgs[], name: string): UpsertArgs {
  return upsertCalls.find((call) => call.where.name === name)!;
}

/** 逐字节比对：盘上字节 = 文本按 utf8 编码后的字节 */
function expectBytes(file: string, content: string): void {
  expect(readFileSync(file)).toEqual(Buffer.from(content, "utf8"));
}

/**
 * 「没动文件」的正面证据：内容逐字节相同分辨不出「复制了一份相同的」，
 * 所以把 mtime 钉到固定的过去时刻——被复制 / 重写后 mtime 变成当下
 */
const PINNED_MTIME = new Date("2020-01-01T00:00:00Z");

function pinMtime(...files: string[]): void {
  for (const file of files) {
    utimesSync(file, PINNED_MTIME, PINNED_MTIME);
  }
}

function expectNotRewritten(...files: string[]): void {
  for (const file of files) {
    expect(statSync(file).mtimeMs).toBeLessThan(PINNED_MTIME.getTime() + 1000);
  }
}

/** 归用户的技能目录：SKILL.md 逐字节不变且没被重写，也没有被写上标记 */
function expectUserOwned(dir: string, content: string): void {
  expectBytes(skillFile(dir), content);
  expectNotRewritten(skillFile(dir));
  expect(existsSync(markerFile(dir))).toBe(false);
}

/**
 * 造一个「落后、要升级，但 SKILL.md 只读」的技能目录 → 升级的复制会失败
 * （代替「只读 / 被占用」这类落盘失败；非 root 环境下各平台都成立）
 */
function writeStuck(skillsRoot: string, name: string, content: string): string {
  const dir = writeInstalled(skillsRoot, name, content, sha256(content));
  chmodSync(skillFile(dir), 0o444);
  return dir;
}

/** 取回 rejection 的错误（没抛返回 null），供断言上抛的是哪一个错 */
function rejectionOf(promise: Promise<unknown>): Promise<Error | null> {
  return promise.then(
    () => null,
    (error: unknown) => error as Error,
  );
}

const FULL_UPDATE = (dir: string, description: string) => ({
  slug: null,
  version: null,
  source: "builtin",
  dir,
  description,
});

/**
 * 「记录是用户装的」的两种形态(判定是三者任一:source 非 builtin / 带版本 /
 * 带 slug),各配两个技能的记录
 */
const USER_INSTALLED_ROWS: Array<
  [string, Array<Partial<SkillRecordDbRow> & { name: string }>]
> = [
  [
    "source 不是 builtin",
    [
      { name: "skill-creator", source: "local" },
      { name: "workflow-creator", source: "market" },
    ],
  ],
  [
    "source 已是 builtin 但带版本 / slug",
    [
      { name: "skill-creator", source: "builtin", version: "1.2.3" },
      { name: "workflow-creator", source: "builtin", slug: "wc" },
    ],
  ],
];

describe("fingerprintOf", () => {
  it("取 <dir>/SKILL.md 字节的 sha256 十六进制；内容不同则指纹不同", () => {
    const root = makeTmpDir();
    writeInstalled(root, "a", SKILL_MD);
    writeInstalled(root, "b", `${SKILL_MD}多一行`);

    expect(fingerprintOf(path.join(root, "a"))).toBe(sha256(SKILL_MD));
    expect(fingerprintOf(path.join(root, "b"))).not.toBe(
      fingerprintOf(path.join(root, "a")),
    );
  });

  it("SKILL.md 缺失或目录不存在 → null，不抛", () => {
    const root = makeTmpDir();
    mkdirSync(path.join(root, "empty"));

    expect(fingerprintOf(path.join(root, "empty"))).toBeNull();
    expect(fingerprintOf(path.join(root, "no-such-dir"))).toBeNull();
  });

  it("SKILL.md 读失败(非 ENOENT)：原样上抛，不当成缺失", () => {
    const root = makeTmpDir();
    const dir = writeInstalled(root, "a", SKILL_MD);
    failReadsOf(skillFile(dir), "EACCES");

    expect(() => fingerprintOf(dir)).toThrow("EACCES");

    clearReadFault();
    expect(fingerprintOf(dir)).toBe(sha256(SKILL_MD)); // 故障撤掉即恢复
  });

  it("SKILL.md 是个目录(真实的非 ENOENT 读错误 EISDIR)：同样上抛", () => {
    const root = makeTmpDir();
    const dir = path.join(root, "a");
    mkdirSync(skillFile(dir), { recursive: true });

    expect(() => fingerprintOf(dir)).toThrow("EISDIR");
  });
});

describe("readMarker", () => {
  it("读出标记文件内容；没有标记文件 → null，不抛", () => {
    const root = makeTmpDir();
    const marked = writeInstalled(root, "a", SKILL_MD, sha256(LEGACY_MD));
    const unmarked = writeInstalled(root, "b", SKILL_MD);

    expect(readMarker(marked)).toBe(sha256(LEGACY_MD));
    expect(readMarker(unmarked)).toBeNull();
  });

  it("标记文件读失败(非 ENOENT)：原样上抛，不当成没有标记；撤掉故障即恢复", () => {
    const root = makeTmpDir();
    const dir = writeInstalled(root, "a", SKILL_MD, sha256(LEGACY_MD));
    failReadsOf(markerFile(dir), "EACCES");

    expect(() => readMarker(dir)).toThrow("EACCES");

    clearReadFault();
    expect(readMarker(dir)).toBe(sha256(LEGACY_MD));
  });
});

describe("ensureBuiltinSkills 自愈安装与升级", () => {
  it("缺失：复制目录 + 写标记 + upsert(source builtin、description 取自 frontmatter)", async () => {
    const builtinRoot = makeBuiltinRoot();
    const { deps, skillsRoot, upsertCalls } = makeDeps(builtinRoot);

    await ensureBuiltinSkills(deps);

    const installed = path.join(skillsRoot, "skill-creator", "SKILL.md");
    expect(existsSync(installed)).toBe(true);
    expect(readFileSync(installed, "utf8")).toBe(SKILL_MD);
    expect(upsertCalls).toHaveLength(2);
    expect(upsertCalls[0]!.where).toEqual({ name: "skill-creator" });
    expect(upsertCalls[0]!.create).toMatchObject({
      name: "skill-creator",
      source: "builtin",
      dir: path.join(skillsRoot, "skill-creator"),
      description: DESCRIPTION,
    });
    expect(upsertCalls[0]!.update).toMatchObject({
      source: "builtin",
      dir: path.join(skillsRoot, "skill-creator"),
      description: DESCRIPTION,
    });
    // 标记 = 内置版指纹（两个内置技能都写）：之后启动据此分辨原样与用户改过
    for (const name of ["skill-creator", "workflow-creator"]) {
      const marker = markerFile(path.join(skillsRoot, name));
      expect(existsSync(marker)).toBe(true);
      expect(readFileSync(marker, "utf8")).toBe(
        bundledFingerprint(builtinRoot, name),
      );
    }
  });

  it("存在 + 标记在 + 用户改过(当前指纹 ≠ 标记)：不覆盖、只纠 source", async () => {
    const builtinRoot = makeBuiltinRoot();
    const { deps, skillsRoot, upsertCalls } = makeDeps(builtinRoot, [
      { name: "skill-creator", source: "local", enabled: false },
    ]);
    // 两种「改过」都不得被覆盖：标记是某个旧版内置的指纹（先比「标记 ≠ 内置」
    // 会误判成落后）；标记就是当前内置版的指纹（装了最新版再手改——「标记是
    // 最新、内容却不是内置版」不是坏了，是用户改的，不能据此重装）
    const editedSkill = writeInstalled(
      skillsRoot,
      "skill-creator",
      USER_MD,
      sha256(LEGACY_MD),
    );
    const latestMarker = bundledFingerprint(builtinRoot, "workflow-creator");
    const editedWorkflow = writeInstalled(
      skillsRoot,
      "workflow-creator",
      USER_WORKFLOW_MD,
      latestMarker,
    );
    const untouched = [editedSkill, editedWorkflow].flatMap((dir) => [
      skillFile(dir),
      markerFile(dir),
    ]);
    pinMtime(...untouched);

    await ensureBuiltinSkills(deps);

    // 存量 local 记录(自愈机制上线前落库)被纠正为 builtin;文件一律不动
    expect(upsertCalls).toHaveLength(2);
    for (const call of upsertCalls) {
      expect(call.update).toEqual({ source: "builtin" });
    }
    expectBytes(skillFile(editedSkill), USER_MD);
    expectBytes(markerFile(editedSkill), sha256(LEGACY_MD));
    expectBytes(skillFile(editedWorkflow), USER_WORKFLOW_MD);
    expectBytes(markerFile(editedWorkflow), latestMarker);
    expectNotRewritten(...untouched);
  });

  it("禁用记录 + 目录在且已是最新：纠 source 不碰启停态(update 不含 enabled)", async () => {
    const builtinRoot = makeBuiltinRoot();
    const { deps, skillsRoot, upsertCalls } = makeDeps(builtinRoot, [
      { name: "skill-creator", source: "builtin", enabled: false },
    ]);
    writeUpToDate(builtinRoot, skillsRoot, "skill-creator");
    writeUpToDate(builtinRoot, skillsRoot, "workflow-creator");

    await ensureBuiltinSkills(deps);

    expect(upsertCalls).toHaveLength(2);
    for (const call of upsertCalls) {
      expect(call.update).toEqual({ source: "builtin" });
    }
  });

  it("卸载残留记录 + 目录缺失：重装(内置语义，重启恢复)", async () => {
    const builtinRoot = makeBuiltinRoot();
    const { deps, skillsRoot, upsertCalls } = makeDeps(builtinRoot, [
      {
        name: "skill-creator",
        source: "builtin",
        enabled: false,
        dir: "/already/gone",
      },
    ]);

    await ensureBuiltinSkills(deps);

    expect(existsSync(path.join(skillsRoot, "skill-creator", "SKILL.md"))).toBe(
      true,
    );
    expect(upsertCalls).toHaveLength(2);
    expect(upsertCalls[0]!.create).toMatchObject({ source: "builtin" });
  });

  it("本批之前装的(没有标记 + 没有记录 / 记录是内置形态)：覆盖成内置版并写标记，upsert 全量", async () => {
    const builtinRoot = makeBuiltinRoot();
    // skill-creator 没有记录;workflow-creator 的记录是内置形态(source builtin、无版本无 slug)
    const { deps, skillsRoot, upsertCalls, findFirstCalls } = makeDeps(
      builtinRoot,
      [{ name: "workflow-creator", source: "builtin", description: "旧描述" }],
    );
    const legacy = writeInstalled(skillsRoot, "skill-creator", LEGACY_MD);
    const legacyWorkflow = writeInstalled(
      skillsRoot,
      "workflow-creator",
      LEGACY_WORKFLOW_MD,
    );

    await ensureBuiltinSkills(deps);

    // 没有标记才问库:两个都查了
    expect(findFirstCalls).toEqual(["skill-creator", "workflow-creator"]);
    expectBytes(skillFile(legacy), SKILL_MD);
    expectBytes(
      markerFile(legacy),
      bundledFingerprint(builtinRoot, "skill-creator"),
    );
    expect(callFor(upsertCalls, "skill-creator").update).toEqual(
      FULL_UPDATE(legacy, DESCRIPTION),
    );
    expect(callFor(upsertCalls, "skill-creator").create).toMatchObject({
      name: "skill-creator",
      description: DESCRIPTION,
    });
    expectBytes(skillFile(legacyWorkflow), WORKFLOW_MD);
    expect(callFor(upsertCalls, "workflow-creator").update).toEqual(
      FULL_UPDATE(legacyWorkflow, WORKFLOW_DESCRIPTION),
    );
  });

  it.each(USER_INSTALLED_ROWS)(
    "没有标记 + 记录是用户装的(%s)：不覆盖、不写标记、不纠 source、不 upsert",
    async (_label, rows) => {
      const builtinRoot = makeBuiltinRoot();
      // 用户经安装器装了同名的两个技能(覆盖安装先删旧目录,所以没有标记)
      const { deps, skillsRoot, upsertCalls, findFirstCalls } = makeDeps(
        builtinRoot,
        rows,
      );
      const installed = writeInstalled(skillsRoot, "skill-creator", USER_MD);
      const installedWorkflow = writeInstalled(
        skillsRoot,
        "workflow-creator",
        USER_WORKFLOW_MD,
      );
      pinMtime(skillFile(installed), skillFile(installedWorkflow));

      await ensureBuiltinSkills(deps);

      expectUserOwned(installed, USER_MD);
      expectUserOwned(installedWorkflow, USER_WORKFLOW_MD);
      expect(upsertCalls).toHaveLength(0);
      expect(findFirstCalls).toEqual(["skill-creator", "workflow-creator"]);
    },
  );

  it("没有标记 + 内容恰好与内置版逐字节相同 + 记录是用户装的：仍归用户（问库先于「已是最新」），不补写标记、不 upsert", async () => {
    // 用户装的就是内置版的一份拷贝:归属看库,不看内容像不像内置版
    const builtinRoot = makeBuiltinRoot();
    const { deps, skillsRoot, upsertCalls, findFirstCalls } = makeDeps(
      builtinRoot,
      [{ name: "skill-creator", source: "local" }],
    );
    const installed = writeInstalled(skillsRoot, "skill-creator", SKILL_MD);
    pinMtime(skillFile(installed));

    await expect(ensureBuiltinSkills(deps)).resolves.toBeUndefined();

    expectUserOwned(installed, SKILL_MD);
    expect(upsertCalls.map((call) => call.where.name)).not.toContain(
      "skill-creator",
    );
    expect(findFirstCalls).toEqual(["skill-creator"]);
  });

  it("没有标记 + 当前内容读不到 + 记录是用户装的：同样不动(问库先于「视同目录缺」)", async () => {
    const builtinRoot = makeBuiltinRoot();
    const { deps, skillsRoot, upsertCalls, findFirstCalls } = makeDeps(
      builtinRoot,
      [{ name: "skill-creator", source: "local" }],
    );
    // 用户技能目录缺了 SKILL.md(没装完 / 被删):归技能列表对账处理,这里不接手
    const broken = path.join(skillsRoot, "skill-creator");
    mkdirSync(broken);

    await ensureBuiltinSkills(deps);

    expect(existsSync(skillFile(broken))).toBe(false);
    expect(existsSync(markerFile(broken))).toBe(false);
    expect(upsertCalls.map((call) => call.where.name)).not.toContain(
      "skill-creator",
    );
    expect(findFirstCalls).toEqual(["skill-creator"]);
  });

  it("内置版更新(标记 = 当前内容 ≠ 内置)：升级、刷新标记与描述", async () => {
    const builtinRoot = makeBuiltinRoot();
    const { deps, skillsRoot, upsertCalls } = makeDeps(builtinRoot, [
      { name: "skill-creator", description: "旧版描述" },
    ]);
    // 装的时候是旧版内置：内容与标记都是旧版的；之后应用升级带来了新内置版
    const outdated = writeInstalled(
      skillsRoot,
      "skill-creator",
      LEGACY_MD,
      sha256(LEGACY_MD),
    );
    const outdatedWorkflow = writeInstalled(
      skillsRoot,
      "workflow-creator",
      LEGACY_WORKFLOW_MD,
      sha256(LEGACY_WORKFLOW_MD),
    );

    await ensureBuiltinSkills(deps);

    expectBytes(skillFile(outdated), SKILL_MD);
    expectBytes(
      markerFile(outdated),
      bundledFingerprint(builtinRoot, "skill-creator"),
    );
    expect(callFor(upsertCalls, "skill-creator").update).toEqual(
      FULL_UPDATE(outdated, DESCRIPTION),
    );
    expectBytes(skillFile(outdatedWorkflow), WORKFLOW_MD);
    expectBytes(
      markerFile(outdatedWorkflow),
      bundledFingerprint(builtinRoot, "workflow-creator"),
    );
    expect(callFor(upsertCalls, "workflow-creator").update).toEqual(
      FULL_UPDATE(outdatedWorkflow, WORKFLOW_DESCRIPTION),
    );
  });

  it("已是最新(标记 = 当前 = 内置)：不复制，只纠 source", async () => {
    const builtinRoot = makeBuiltinRoot();
    const { deps, skillsRoot, upsertCalls, findFirstCalls } =
      makeDeps(builtinRoot);
    await ensureBuiltinSkills(deps); // 首次启动：装好并写下标记
    const pristine = ["skill-creator", "workflow-creator"].flatMap((name) => {
      const dir = path.join(skillsRoot, name);
      return [skillFile(dir), markerFile(dir)];
    });
    const before = pristine.map((file) => readFileSync(file));
    pinMtime(...pristine);
    upsertCalls.length = 0;

    await ensureBuiltinSkills(deps); // 下一次启动

    expect(upsertCalls).toHaveLength(2);
    for (const call of upsertCalls) {
      expect(call.update).toEqual({ source: "builtin" });
    }
    // 有标记就不问库
    expect(findFirstCalls).toEqual([]);
    // SKILL.md 与标记逐字节不变,且没被重写(mtime 仍是钉住的过去时刻)
    pristine.forEach((file, index) => {
      expect(readFileSync(file)).toEqual(before[index]);
    });
    expectNotRewritten(...pristine);
  });

  // 「内容已是当前内置版」而标记不对的两种形态:标记是旧指纹(升级时复制成功、
  // 写标记失败)/ 标记缺失(写标记前进程被杀)
  const HEAL_CASES: Array<[string, string | undefined]> = [
    ["是旧指纹", sha256(LEGACY_MD)],
    ["缺失", undefined],
  ];

  it.each(HEAL_CASES)(
    "内容已是当前内置版但标记%s：不复制、标记补写成当前指纹、upsert 仍是 source-only 形状",
    async (_label, marker) => {
      const builtinRoot = makeBuiltinRoot();
      const { deps, skillsRoot, upsertCalls, findFirstCalls } = makeDeps(
        builtinRoot,
        [{ name: "skill-creator", source: "builtin", description: "旧版描述" }],
      );
      // 升级的复制已把内容换成当前内置版,标记却没写成。不认「内容 = 当前内置」
      // 就会因「内容 ≠ 旧标记」被当成用户改过,永远不再升级
      const healed = writeInstalled(
        skillsRoot,
        "skill-creator",
        SKILL_MD,
        marker,
      );
      const latest = bundledFingerprint(builtinRoot, "skill-creator");
      pinMtime(skillFile(healed));

      await ensureBuiltinSkills(deps);

      expectBytes(skillFile(healed), SKILL_MD);
      expectNotRewritten(skillFile(healed));
      expectBytes(markerFile(healed), latest);
      // source-only 形状:update 只写 source(描述等用户状态原样保留)
      expect(callFor(upsertCalls, "skill-creator").update).toEqual({
        source: "builtin",
      });
      // 记录是内置形态、标记在:不问库(标记缺失那一形态才问)
      expect(findFirstCalls).toEqual(
        marker === undefined ? ["skill-creator"] : [],
      );

      // 标记已是对的:再启动一次不重写它(只在缺失 / 过时才补写)
      pinMtime(markerFile(healed));
      upsertCalls.length = 0;
      await ensureBuiltinSkills(deps);
      expectNotRewritten(skillFile(healed), markerFile(healed));
      expect(callFor(upsertCalls, "skill-creator").update).toEqual({
        source: "builtin",
      });
    },
  );

  it("内置资源缺失且目录在：不炸、只纠 source", async () => {
    // 资源缺失:若走了复制,readFileSync 会抛 ENOENT
    const builtinRoot = makeTmpDir();
    const { deps, skillsRoot, upsertCalls } = makeDeps(builtinRoot);
    // 两个目录若在资源齐全时都会走全量:一个没标记(存量)、一个标记落后
    const legacy = writeInstalled(skillsRoot, "skill-creator", LEGACY_MD);
    const outdated = writeInstalled(
      skillsRoot,
      "workflow-creator",
      LEGACY_WORKFLOW_MD,
      sha256(LEGACY_WORKFLOW_MD),
    );

    await expect(ensureBuiltinSkills(deps)).resolves.toBeUndefined();

    expect(upsertCalls).toHaveLength(2);
    for (const call of upsertCalls) {
      expect(call.update).toEqual({ source: "builtin" });
    }
    expectBytes(skillFile(legacy), LEGACY_MD);
    expect(existsSync(markerFile(legacy))).toBe(false);
    expectBytes(skillFile(outdated), LEGACY_WORKFLOW_MD);
    expectBytes(markerFile(outdated), sha256(LEGACY_WORKFLOW_MD));
  });

  it("内置资源缺失 + 没有标记 + 记录是用户装的：问库先于「资源缺失」——不 upsert、不复制", async () => {
    // 资源缺失时若抢先走「只纠 source」,用户装的记录会被改标内置(之后重启
    // 再按内置处理它)
    const builtinRoot = makeTmpDir();
    const { deps, skillsRoot, upsertCalls, findFirstCalls } = makeDeps(
      builtinRoot,
      [
        { name: "skill-creator", source: "local" },
        { name: "workflow-creator", source: "market", version: "1.0.0" },
      ],
    );
    const installed = writeInstalled(skillsRoot, "skill-creator", USER_MD);
    const installedWorkflow = writeInstalled(
      skillsRoot,
      "workflow-creator",
      USER_WORKFLOW_MD,
    );
    pinMtime(skillFile(installed), skillFile(installedWorkflow));

    await expect(ensureBuiltinSkills(deps)).resolves.toBeUndefined();

    expectUserOwned(installed, USER_MD);
    expectUserOwned(installedWorkflow, USER_WORKFLOW_MD);
    expect(upsertCalls).toHaveLength(0);
    expect(findFirstCalls).toEqual(["skill-creator", "workflow-creator"]);
  });

  it("目录在但当前内容读不到(SKILL.md 缺失)：视同目录缺，复制 + 写标记 + upsert 全量", async () => {
    const builtinRoot = makeBuiltinRoot();
    const { deps, skillsRoot, upsertCalls } = makeDeps(builtinRoot);
    // 一个空目录;一个删了 SKILL.md 只剩旧标记
    const empty = path.join(skillsRoot, "skill-creator");
    mkdirSync(empty);
    const markerOnly = path.join(skillsRoot, "workflow-creator");
    mkdirSync(markerOnly);
    writeFileSync(markerFile(markerOnly), sha256(LEGACY_WORKFLOW_MD));

    await ensureBuiltinSkills(deps);

    expectBytes(skillFile(empty), SKILL_MD);
    expectBytes(
      markerFile(empty),
      bundledFingerprint(builtinRoot, "skill-creator"),
    );
    expectBytes(skillFile(markerOnly), WORKFLOW_MD);
    expectBytes(
      markerFile(markerOnly),
      bundledFingerprint(builtinRoot, "workflow-creator"),
    );
    expect(callFor(upsertCalls, "skill-creator").update).toEqual(
      FULL_UPDATE(empty, DESCRIPTION),
    );
    expect(callFor(upsertCalls, "workflow-creator").update).toEqual(
      FULL_UPDATE(markerOnly, WORKFLOW_DESCRIPTION),
    );
  });

  it("内置资源缺失且目录缺失：与原行为一致(读 frontmatter 抛 ENOENT,不留半成品)", async () => {
    const builtinRoot = makeTmpDir();
    const { deps, skillsRoot, upsertCalls } = makeDeps(builtinRoot);

    await expect(ensureBuiltinSkills(deps)).rejects.toMatchObject({
      code: "ENOENT",
    });

    expect(existsSync(path.join(skillsRoot, "skill-creator"))).toBe(false);
    expect(upsertCalls).toHaveLength(0);
  });

  it("一个技能升级失败不阻断其余技能：另一个照常纠 source，最后仍上抛第一个错", async () => {
    const builtinRoot = makeBuiltinRoot();
    const { deps, skillsRoot, upsertCalls } = makeDeps(builtinRoot);
    // skill-creator 落后、要升级,但 SKILL.md 只读 → 复制失败;workflow-creator 已是最新
    const stuck = writeStuck(skillsRoot, "skill-creator", LEGACY_MD);
    writeUpToDate(builtinRoot, skillsRoot, "workflow-creator");

    const error = await rejectionOf(ensureBuiltinSkills(deps));

    // 错误照常上抛(调用方记日志),且是 skill-creator 那一次复制失败的错
    expect(error).not.toBeNull();
    expect(error?.message).toContain("skill-creator");
    // workflow-creator 没被牵连:照常只纠 source
    expect(upsertCalls).toHaveLength(1);
    expect(upsertCalls[0]!.where).toEqual({ name: "workflow-creator" });
    expect(upsertCalls[0]!.update).toEqual({ source: "builtin" });
    // 失败的技能文件与标记原样(下次启动再试)
    expectBytes(skillFile(stuck), LEGACY_MD);
    expectBytes(markerFile(stuck), sha256(LEGACY_MD));
  });

  it("两个技能都失败：上抛的是第一个技能的错", async () => {
    const builtinRoot = makeBuiltinRoot();
    const { deps, skillsRoot, upsertCalls } = makeDeps(builtinRoot);
    // skill-creator:升级复制失败(只读);workflow-creator:内置资源缺失且目录缺失 → ENOENT
    writeStuck(skillsRoot, "skill-creator", LEGACY_MD);
    rmSync(path.join(builtinRoot, "workflow-creator"), {
      recursive: true,
      force: true,
    });

    const error = await rejectionOf(ensureBuiltinSkills(deps));

    expect(error).not.toBeNull();
    expect(error?.message).toContain("skill-creator");
    expect(error?.message).not.toContain("workflow-creator");
    expect(upsertCalls).toHaveLength(0);
  });

  it("SKILL.md 读失败(非 ENOENT)：不复制、不 upsert，错误上抛（逐技能隔离接住，下次启动再试）", async () => {
    const builtinRoot = makeBuiltinRoot();
    const { deps, skillsRoot, upsertCalls } = makeDeps(builtinRoot);
    // 用户改过的技能(内容 ≠ 标记 ≠ 内置),SKILL.md 这一刻读不了(无权限 / 被占用):
    // 读不到不等于没有,当成缺失会走复制覆盖、无提示丢掉用户改动
    const edited = writeInstalled(
      skillsRoot,
      "skill-creator",
      USER_MD,
      sha256(LEGACY_MD),
    );
    writeUpToDate(builtinRoot, skillsRoot, "workflow-creator");
    pinMtime(skillFile(edited), markerFile(edited));
    failReadsOf(skillFile(edited), "EACCES");

    const error = await rejectionOf(ensureBuiltinSkills(deps));

    clearReadFault();
    expect(error).toMatchObject({ code: "EACCES" });
    expectBytes(skillFile(edited), USER_MD);
    expectBytes(markerFile(edited), sha256(LEGACY_MD));
    expectNotRewritten(skillFile(edited), markerFile(edited));
    // workflow-creator 没被牵连:照常只纠 source
    expect(upsertCalls.map((call) => call.where.name)).toEqual([
      "workflow-creator",
    ]);
  });

  it("SKILL.md 读失败(非 ENOENT) + 没有标记 + 记录是用户装的：同样不动、不报错（问库先于读内容）", async () => {
    // 归用户的技能读不了也不该每次启动报错:它本来就不归这里管
    const builtinRoot = makeBuiltinRoot();
    const { deps, skillsRoot, upsertCalls } = makeDeps(builtinRoot, [
      { name: "skill-creator", source: "local" },
    ]);
    const installed = writeInstalled(skillsRoot, "skill-creator", USER_MD);
    pinMtime(skillFile(installed));
    failReadsOf(skillFile(installed), "EACCES");

    await expect(ensureBuiltinSkills(deps)).resolves.toBeUndefined();

    clearReadFault();
    expectUserOwned(installed, USER_MD);
    expect(upsertCalls.map((call) => call.where.name)).not.toContain(
      "skill-creator",
    );
  });

  it("标记文件读失败(非 ENOENT) + 用户改过的目录：不复制、不 upsert、不重写标记与文件，错误上抛", async () => {
    // 内置装的技能被用户改过(内容 ≠ 标记),标记这一刻读不了(无权限 / 被占用)。
    // 当成「没有标记 → 问库」会因记录是内置形态被当成本批之前的存量,走 full
    // 覆盖——用户改过的内容无提示丢掉
    const builtinRoot = makeBuiltinRoot();
    const { deps, skillsRoot, upsertCalls, findFirstCalls } = makeDeps(
      builtinRoot,
      [{ name: "skill-creator", source: "builtin", description: "旧版描述" }],
    );
    const edited = writeInstalled(
      skillsRoot,
      "skill-creator",
      USER_MD,
      sha256(LEGACY_MD),
    );
    writeUpToDate(builtinRoot, skillsRoot, "workflow-creator");
    pinMtime(skillFile(edited), markerFile(edited));
    failReadsOf(markerFile(edited), "EACCES");

    const error = await rejectionOf(ensureBuiltinSkills(deps));

    clearReadFault();
    expect(error).toMatchObject({ code: "EACCES" });
    // 没有落到「没有标记 → 问库」那条路
    expect(findFirstCalls).toEqual([]);
    expectBytes(skillFile(edited), USER_MD);
    expectBytes(markerFile(edited), sha256(LEGACY_MD));
    expectNotRewritten(skillFile(edited), markerFile(edited));
    // workflow-creator 没被牵连:照常只纠 source
    expect(upsertCalls.map((call) => call.where.name)).toEqual([
      "workflow-creator",
    ]);
  });
});
