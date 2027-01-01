/**
 * app 设置项存取（option 表 type="app" 的最小读写层）。
 * 读写均为注入 prisma 的纯函数：settings 服务与后续 skill 自动化等
 * 系统行为流程共用；写为 upsert 语义（updateMany 命中 0 行则 create），
 * 与 option:update（仅 updateMany）互补。
 */

/** 设置项统一落在 option 表的 type 值 */
export const APP_OPTION_TYPE = "app";

/** hook 审阅记录的 option 行类型（HK 批）：写入只经 hooks:approve / hooks:reject。
 *  与 `@tianshu/core/hooks`（approvals.ts）的同名常量是两处字面量定义——此处
 *  不得 import 该子路径：option-store 在 uitest E2E 冒烟的 plain-node 模块图内
 *  （uitest-ipc → uitest-locale → 本文件），值导入会让整套冒烟 ERR_MODULE_NOT_FOUND
 *  （HK 批 3 裁定 R91）；两处相等由 tests/ai/hooks/hook-service.test.ts 钉住 */
export const HOOK_APPROVAL_TYPE = "hookApproval";

/** 保留的选项类型：通用 option:create / update / delete 一律拒写——
 *  审阅入口保持唯一（写入口自带审计与工作空间归属校验，裁定 R49） */
export const RESERVED_OPTION_TYPES: ReadonlySet<string> = new Set([
  HOOK_APPROVAL_TYPE,
]);

/** 设置项名（option.name）登记处：新增设置项在此补充 */
export const OPTION_NAMES = {
  keepAwake: "keepAwake",
  proxyMode: "proxyMode",
  proxyHost: "proxyHost",
  proxyPort: "proxyPort",
  autoInstallTrustedSkills: "autoInstallTrustedSkills",
  autoUpdateSkills: "autoUpdateSkills",
  /** 会话记录文件（TR 批）：缺省开——读值走 parseBoolOption(raw, true) */
  transcriptsEnabled: "transcriptsEnabled",
  /** 生命周期 Hook 总开关（HK 批）：缺省开——读值走 parseBoolOption(raw, true) */
  hooksEnabled: "hooksEnabled",
  /** 记录文件保留期（RM 批）：JSON 串 { enabled, days }，缺省开 30 天——读值走
   *  core parseTranscriptRetention，经专用通道 settings:setTranscriptRetention 写入 */
  transcriptsRetention: "transcriptsRetention",
  /** uitest AI 判定总闸（2026-12-31 uitest-llm-judgment spec AJ4）：JSON 串
   *  { enabled }，缺省关（缺席=关）——经专用通道 settings:setUitestAiJudgment
   *  写入；读值无门面缓存（专用通道每次现读），不进 CACHED_APP_OPTION_NAMES */
  uitestAiJudgment: "uitestAiJudgment",
} as const;

/** 读值带缓存的应用设置项名：写入只经 settings:set / settings:setTranscriptRetention（写后失效
 *  缓存）——通用 option:* 通道直写会让门面继续用旧值 */
export const CACHED_APP_OPTION_NAMES: ReadonlySet<string> = new Set([
  OPTION_NAMES.transcriptsEnabled,
  OPTION_NAMES.hooksEnabled,
  OPTION_NAMES.transcriptsRetention,
]);

/** prisma option delegate 结构子集（真实客户端/测试 stub 均可注入） */
export interface OptionPrismaLike {
  findMany(args: {
    where: { type: string; name?: { in: string[] } };
    select: { name: true; value: true };
  }): Promise<Array<{ name: string; value: string }>>;
  updateMany(args: {
    where: { type: string; name: string };
    data: { value: string };
  }): Promise<{ count: number }>;
  create(args: {
    data: { type: string; name: string; value: string };
  }): Promise<unknown>;
}

/** type="app" 全部设置项（按返回行序） */
export async function listAppOptions(
  db: OptionPrismaLike,
): Promise<Array<{ name: string; value: string }>> {
  return db.findMany({
    where: { type: APP_OPTION_TYPE },
    select: { name: true, value: true },
  });
}

/** 按名取一批设置项（缺项不出现于结果） */
export async function getAppOptionMap(
  db: OptionPrismaLike,
  names: string[],
): Promise<Map<string, string>> {
  const rows = await db.findMany({
    where: { type: APP_OPTION_TYPE, name: { in: names } },
    select: { name: true, value: true },
  });
  return new Map(rows.map((row) => [row.name, row.value]));
}

/** upsert：先 updateMany（type+name 定位），命中 0 行则 create */
export async function setAppOption(
  db: OptionPrismaLike,
  name: string,
  value: string,
): Promise<void> {
  const result = await db.updateMany({
    where: { type: APP_OPTION_TYPE, name },
    data: { value },
  });
  if (result.count === 0) {
    await db.create({ data: { type: APP_OPTION_TYPE, name, value } });
  }
}

/** 布尔设置项解析：仅字面 "true" 为真，缺省回退 fallback（畸形值视为关） */
export function parseBoolOption(
  raw: string | undefined,
  fallback: boolean,
): boolean {
  if (raw === undefined) {
    return fallback;
  }
  return raw === "true";
}

/** skill 自动化开关（安全默认全关；消费点接入前仅持久化） */
export interface SkillAutomationFlags {
  autoInstallTrusted: boolean;
  autoUpdate: boolean;
}

/** 读 skill 自动化开关：autoInstallTrustedSkills / autoUpdateSkills，缺省 false */
export async function readSkillAutomationFlags(
  db: OptionPrismaLike,
): Promise<SkillAutomationFlags> {
  const map = await getAppOptionMap(db, [
    OPTION_NAMES.autoInstallTrustedSkills,
    OPTION_NAMES.autoUpdateSkills,
  ]);
  return {
    autoInstallTrusted: parseBoolOption(
      map.get(OPTION_NAMES.autoInstallTrustedSkills),
      false,
    ),
    autoUpdate: parseBoolOption(map.get(OPTION_NAMES.autoUpdateSkills), false),
  };
}
