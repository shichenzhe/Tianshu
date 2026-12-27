/**
 * 内置技能启动自愈安装与升级(P-D spec §2、工作流优化战线 7b 取舍表 P0-2):
 * 从应用资源复制到 userData/skills 并落库(source: builtin)。纯 Node
 * (禁 import electron),builtinRoot/skillsRoot/prisma 全注入可测。
 * 升级路径靠目标目录里的标记文件:内容 = 安装/升级那一刻内置版 SKILL.md 的
 * 指纹。只有内置安装器写标记;skill-installer 落地时丢弃导入包里的标记,
 * 导入的技能一律从「没有标记」走起。目录缺 → 复制 + 写标记 + upsert 全量
 * (内置资源缺失时读 SKILL.md 照旧抛 ENOENT);目录在时按次序判定:
 * 1. 有标记且内容 ≠ 标记 ≠ 当前内置 → 用户改过,文件一律不动;
 * 2. 没有标记 → 问库:记录是用户装的(source 非 builtin 或带版本 / slug)就
 *    归用户,文件与记录都不碰;否则视作 2026-12-28 清欠批之前装的,覆盖一次
 *    (标记文件读得到才算没有标记;读失败上抛);
 * 3. 内置资源缺失 → 不复制(归属已由 1 / 2 定,资源缺失不抢先判定);
 * 4. 内容就是当前内置版 → 已是最新,不复制;标记缺失 / 过时才补写(自愈:
 *    升级时复制成功而写标记失败,下次启动内容 ≠ 旧标记,不补就会被当成用户
 *    改过、永远不再升级);
 * 5. 标记 = 内容 ≠ 内置 → 原样但落后,升级;SKILL.md 缺失(ENOENT)视同目录缺。
 * 复制 + 写标记 + upsert 全量之外的处置只 upsert 纠 source(update 只写
 * source,启停/描述等用户状态原样保留)——存量记录可能以 local 落库,不纠会
 * 混入「用户技能」组(分组/卸载拦截/Badge 均按 source 判定);禁用记录不阻
 * 判定,卸载(目录被删)后重启恢复重装(内置语义,spec §6 决策 3)。SKILL.md
 * 与标记文件读不到都不等于缺失:只有 ENOENT 返回 null,其余读错误上抛,由逐
 * 技能隔离接住、下次启动再试(当成缺失会走覆盖、无提示丢掉用户改动)。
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
 * SKILL.md 的指纹。点前缀且不是 SKILL.md——技能扫描只读 SKILL.md,不受影响;
 * skill-installer 按这个名字丢弃导入包自带的标记
 */
export const BUILTIN_MARKER_FILE = ".tianshu-builtin";

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** 只有「文件不存在」(ENOENT) 算读不到;其余读错误由调用方原样上抛 */
function isNotFound(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === "ENOENT";
}

/**
 * `<dir>/SKILL.md` 字节的 sha256 十六进制。只有文件缺失(ENOENT)返回 null;
 * 其余读错误(无权限 / 被占用 / 是个目录)原样上抛——读不到不等于没有,
 * 当成缺失会被视同目录缺、走复制覆盖
 */
export function fingerprintOf(dir: string): string | null {
  try {
    return sha256Hex(readFileSync(path.join(dir, "SKILL.md")));
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/**
 * 读目标目录的标记(安装那一刻的内置版指纹)。只有标记文件缺失(ENOENT)
 * 返回 null——标记在但读不了(无权限 / 被占用)不算没有标记:当成没有会去
 * 问库,内置形态的记录被当存量走 full 覆盖,用户改过的内容丢。导出供测试
 */
export function readMarker(targetDir: string): string | null {
  try {
    return readFileSync(path.join(targetDir, BUILTIN_MARKER_FILE), "utf8");
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/**
 * 目录在时的处置:full = 复制 + 写标记 + upsert 全量;skip = 文件与记录都
 * 不碰;source-only = 只 upsert 纠 source,其中 healMarker 非空表示内容已是
 * 当前内置版而标记缺失 / 过时,先补写它
 */
type InstallPlan =
  | { action: "full" }
  | { action: "skip" }
  | { action: "source-only"; healMarker: string | null };

function sourceOnly(healMarker: string | null): InstallPlan {
  return { action: "source-only", healMarker };
}

/**
 * 没有标记的目录问库定归属:记录是用户装的(source 不是 builtin,或带版本 /
 * slug;内置写的记录三者皆空)就归用户——纠正 source 会把用户技能错标成
 * 内置,那正是它每次重启都被覆盖的根子。安装器覆盖安装会先删掉旧目录连同
 * 标记、导入包自带的标记落地时被丢弃,所以用户装的技能在这里没有标记
 */
async function isUserInstalled(
  name: string,
  prisma: SkillRecordPrismaLike,
): Promise<boolean> {
  const row = await prisma.findFirst({ where: { name } });
  return (
    row !== null &&
    (row.source !== "builtin" || row.version !== null || row.slug !== null)
  );
}

/**
 * 目录在时的分支判定(取舍表 P0-2)。次序:先读标记——有标记的目录不问库;
 * 没有标记先问库(用户装的记录归用户,连 SKILL.md 都不读);之后才看内置
 * 资源在不在。标记文件读失败在第一步就上抛,不落到「没有标记」那条路
 */
async function planInstall(
  name: string,
  sourceDir: string,
  targetDir: string,
  prisma: SkillRecordPrismaLike,
): Promise<InstallPlan> {
  const marker = readMarker(targetDir);
  if (marker === null && (await isUserInstalled(name, prisma))) {
    return { action: "skip" };
  }
  return decide(marker, fingerprintOf(targetDir), fingerprintOf(sourceDir));
}

/**
 * 归属已定的分支。先认「内容就是当前内置版」(已是最新,标记缺失 / 过时才
 * 补写)再看「用户改过」:升级时复制成功而写标记失败,下次启动内容 ≠ 旧标记,
 * 不先认就会当成用户改过、永远不再升级
 */
function decide(
  marker: string | null,
  installed: string | null,
  bundled: string | null,
): InstallPlan {
  if (bundled === null) return sourceOnly(null); // 内置资源缺失:只纠 source
  if (installed === null) return { action: "full" }; // SKILL.md 缺失:视同目录缺
  if (installed === bundled) {
    return sourceOnly(marker === bundled ? null : bundled); // 已是最新
  }
  if (marker !== null && installed !== marker) {
    return sourceOnly(null); // 用户改过:不动文件
  }
  // 有标记:原样而落后,升级;没有标记:本批之前的存量,覆盖一次
  return { action: "full" };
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

/** ensureBuiltinSkills 的注入项(资源目录 / 安装目录 / 记录表) */
interface BuiltinSkillsDeps {
  builtinRoot: string;
  skillsRoot: string;
  prisma: SkillRecordPrismaLike;
}

/**
 * 逐个确保内置技能已安装、尽量新且 source 正确:目录缺 / 需要安装或升级 →
 * cpSync 递归复制 + 写标记 + upsert(全量);其余 → 仅 upsert 纠 source。
 * 逐技能隔离:一个技能出错(目标只读 / 被占用、内置资源缺失、SKILL.md 或
 * 标记文件读失败)不阻断其余技能,循环结束再上抛第一个错(调用方记日志,
 * 本模块不引日志)
 */
export async function ensureBuiltinSkills(
  deps: BuiltinSkillsDeps,
): Promise<void> {
  const errors: unknown[] = [];
  for (const name of BUILTIN_SKILL_NAMES) {
    try {
      await ensureOne(name, deps);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) throw errors[0];
}

async function ensureOne(name: string, deps: BuiltinSkillsDeps): Promise<void> {
  const sourceDir = path.join(deps.builtinRoot, name);
  const targetDir = path.join(deps.skillsRoot, name);
  if (!existsSync(targetDir)) {
    await installBundled(name, sourceDir, targetDir, deps.prisma);
    return;
  }
  const plan = await planInstall(name, sourceDir, targetDir, deps.prisma);
  await applyPlan(plan, name, sourceDir, targetDir, deps.prisma);
}

/**
 * 按分支落地:full → 安装/升级;source-only → 需要时先补写标记再纠 source;
 * skip → 什么都不做
 */
async function applyPlan(
  plan: InstallPlan,
  name: string,
  sourceDir: string,
  targetDir: string,
  prisma: SkillRecordPrismaLike,
): Promise<void> {
  if (plan.action === "full") {
    await installBundled(name, sourceDir, targetDir, prisma);
  } else if (plan.action === "source-only") {
    if (plan.healMarker !== null) writeMarker(targetDir, plan.healMarker);
    await upsertSourceOnly(name, targetDir, prisma);
  }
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
  writeMarker(targetDir, sha256Hex(bytes));
  const { description } = parseFrontmatter(bytes.toString("utf8"));
  const data = builtinRecord(targetDir, description);
  await prisma.upsert({
    where: { name },
    create: { name, ...data },
    update: data,
  });
}

/** 写标记:内容 = 这一刻内置版 SKILL.md 的指纹(只有内置安装器写它) */
function writeMarker(targetDir: string, fingerprint: string): void {
  writeFileSync(path.join(targetDir, BUILTIN_MARKER_FILE), fingerprint);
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
