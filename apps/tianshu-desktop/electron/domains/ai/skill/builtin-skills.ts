/**
 * 内置技能启动自愈安装与升级(P-D spec §2、工作流优化战线 7b 取舍表 P0-2):
 * 从应用资源复制到 userData/skills 并落库(source: builtin)。纯 Node
 * (禁 import electron),builtinRoot/skillsRoot/prisma 全注入可测。
 * 升级路径靠目标目录里的标记文件:内容 = 安装/升级那一刻内置版 SKILL.md 的
 * 指纹。目录缺 / 当前内容读不到 / 没有标记(本批之前装的)→ 复制 + 写标记 +
 * upsert 全量;标记 = 当前内容 ≠ 内置 → 原样但落后,同上升级;当前内容 ≠
 * 标记 → 用户改过,文件一律不动;内置资源缺失时目录缺照旧抛 ENOENT。
 * 其余情况(最新 / 用户改过 / 内置资源缺失而目录在)只 upsert 纠 source
 * (update 只写 source,启停/描述等用户状态原样保留)——自愈机制上线前的
 * 存量记录可能以 local 落库,不纠会混入「用户技能」组(分组/卸载拦截/
 * Badge 均按 source 判定);禁用记录不阻判定,卸载(目录被删)后重启恢复
 * 重装(内置语义,spec §6 决策 3)。
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseFrontmatter } from "../agent/skill-loader";
import type { SkillRecordPrismaLike } from "./skill-installer";

/** 内置技能清单(资源目录名 = frontmatter name,与 target 目录名一致) */
const BUILTIN_SKILL_NAMES = ["skill-creator", "workflow-creator"];

/**
 * 标记文件名(落在已安装的技能目录里):内容 = 安装/升级那一刻内置版
 * SKILL.md 的指纹。点前缀且不是 SKILL.md——技能扫描只读 SKILL.md,不受影响
 */
export const BUILTIN_MARKER_FILE = ".tianshu-builtin";

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** `<dir>/SKILL.md` 字节的 sha256 十六进制;文件读不到(缺失/不可读)返回 null */
export function fingerprintOf(dir: string): string | null {
  try {
    return sha256Hex(readFileSync(path.join(dir, "SKILL.md")));
  } catch {
    return null;
  }
}

/** 读目标目录的标记(安装那一刻的内置版指纹);标记文件读不到返回 null */
function readMarker(targetDir: string): string | null {
  try {
    return readFileSync(path.join(targetDir, BUILTIN_MARKER_FILE), "utf8");
  } catch {
    return null;
  }
}

type InstallPlan = "full" | "source-only";

/**
 * 目录在时的分支判定(取舍表 P0-2)。有标记时先认「用户改过」再看落后:
 * 当前内容改过,哪怕标记指向的内置版已经更新也不覆盖
 */
function planInstall(targetDir: string, bundled: string | null): InstallPlan {
  if (bundled === null) return "source-only"; // 内置资源缺失:只纠 source
  const installed = fingerprintOf(targetDir);
  if (installed === null) return "full"; // 当前内容读不到:视同目录缺
  const marker = readMarker(targetDir);
  if (marker === null) return "full"; // 没有标记:本批之前装的,视作原样
  if (installed !== marker) return "source-only"; // 用户改过:不动文件
  return marker === bundled ? "source-only" : "full"; // 原样:最新 / 落后
}

/** 内置技能记录的全量字段(source 自洽为 builtin、无 slug/版本) */
function builtinRecord(targetDir: string, description?: string) {
  return {
    slug: null,
    version: null,
    source: "builtin",
    dir: targetDir,
    description: description ?? "",
  };
}

/**
 * 逐个确保内置技能已安装、尽量新且 source 正确:目录缺 / 需要安装或升级 →
 * cpSync 递归复制 + 写标记 + upsert(全量);其余 → 仅 upsert 纠 source
 */
export async function ensureBuiltinSkills(deps: {
  builtinRoot: string;
  skillsRoot: string;
  prisma: SkillRecordPrismaLike;
}): Promise<void> {
  for (const name of BUILTIN_SKILL_NAMES) {
    await ensureOne(name, deps);
  }
}

async function ensureOne(
  name: string,
  deps: {
    builtinRoot: string;
    skillsRoot: string;
    prisma: SkillRecordPrismaLike;
  },
): Promise<void> {
  const sourceDir = path.join(deps.builtinRoot, name);
  const targetDir = path.join(deps.skillsRoot, name);
  const plan: InstallPlan = existsSync(targetDir)
    ? planInstall(targetDir, fingerprintOf(sourceDir))
    : "full";
  if (plan === "source-only") {
    await upsertSourceOnly(name, targetDir, deps.prisma);
    return;
  }
  await installBundled(name, sourceDir, targetDir, deps.prisma);
}

/**
 * 安装/升级:复制内置版 → 写标记 → upsert 全量(description 取自内置
 * frontmatter)。内置资源缺失时读 SKILL.md 抛 ENOENT,先于任何落盘(原行为)
 */
async function installBundled(
  name: string,
  sourceDir: string,
  targetDir: string,
  prisma: SkillRecordPrismaLike,
): Promise<void> {
  const bytes = readFileSync(path.join(sourceDir, "SKILL.md"));
  cpSync(sourceDir, targetDir, { recursive: true });
  writeFileSync(path.join(targetDir, BUILTIN_MARKER_FILE), sha256Hex(bytes));
  const { description } = parseFrontmatter(bytes.toString("utf8"));
  const data = builtinRecord(targetDir, description);
  await prisma.upsert({
    where: { name },
    create: { name, ...data },
    update: data,
  });
}

/**
 * 只纠 source,文件面不动:update 只写 source,启停/描述等用户状态原样保留;
 * create 兜底 description 留空,由 list 对账补齐
 */
async function upsertSourceOnly(
  name: string,
  targetDir: string,
  prisma: SkillRecordPrismaLike,
): Promise<void> {
  await prisma.upsert({
    where: { name },
    create: { name, ...builtinRecord(targetDir) },
    update: { source: "builtin" },
  });
}
