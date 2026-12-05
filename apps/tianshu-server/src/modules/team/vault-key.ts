/**
 * 团队 vault 主密钥（四期四线 spec 2026-11-29 R74；desktop security/
 * master-key.ts 降级链同构 server 版——server 无 safeStorage，落库即降级）。
 * 解析优先级：
 * 1. env TIANSHU_TEAM_KEY（hex 32B）命中 → 用之（唯一真保护，degraded=false）；
 *    env 存在但格式坏 → throw（显式配置错不静默换钥——静默换密钥会让既有
 *    密文全部不可解，必须显式暴露）；
 * 2. env 缺省 → option 表行（hex:v1: 明文形态）加载（degraded=true）；
 *    行损坏（前缀/长度不符）→ throw（勿删行重建：删行重生成会让既有凭据
 *    全部不可解，只能修值或重录）；
 * 3. 无行 → randomBytes 生成、hex:v1: 落 option 表 + degraded warn
 *    （挡「库文件外流」不挡主机 root——部署建议 env 注入）。
 * 运行时缓存 + 并发首调 in-flight 去重（上传为运行时触发面，防并发首调
 * 各自生成不同密钥互解不开）。
 */
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { masterKeyFromHex, type MasterKey } from '@tianshu/core';
import type { PrismaService } from '../../commons/database/prisma.service';

const logger = new Logger('TeamVaultKey');

/** env 变量名（64 字符 hex = 32 字节密钥） */
export const TEAM_KEY_ENV = 'TIANSHU_TEAM_KEY';

/** option 表行 name（type 恒 "app"——personalization APP_OPTION_TYPE 先例） */
export const TEAM_KEY_OPTION_NAME = 'teamVaultKey';

/** 明文降级存储形态前缀（desktop master-key 的 hex:v1: 同款——server 无
 *  safeStorage，hex 明文落 option 表即最终形态，无 ss:v1 升级面） */
const HEX_V1_PREFIX = 'hex:v1:';

interface ResolvedKey {
  key: MasterKey;
  degraded: boolean;
}

let cached: ResolvedKey | null = null;
let inflight: Promise<ResolvedKey> | null = null;

/** 取团队主密钥（首调加载/生成并缓存；并发首调共享同一 in-flight） */
export async function getTeamMasterKey(
  prisma: PrismaService,
): Promise<ResolvedKey> {
  if (cached) return cached;
  if (!inflight) {
    inflight = resolveKey(prisma)
      .then((resolved) => {
        cached = resolved;
        return resolved;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

async function resolveKey(prisma: PrismaService): Promise<ResolvedKey> {
  // 第一优先：env 命中（trim 容忍尾随空白/换行——env 注入面常见）
  const envHex = process.env[TEAM_KEY_ENV];
  if (envHex !== undefined && envHex !== '') {
    const key = masterKeyFromHex(envHex.trim());
    if (!key) {
      throw new Error(
        `${TEAM_KEY_ENV} 格式非法（须 64 字符 hex = 32 字节）——显式配置错不静默换钥，请修正后重启`,
      );
    }
    return { key, degraded: false };
  }
  // 第二优先：option 表既有行（hex:v1: 明文降级形态）
  const row = await prisma.option.findUnique({
    where: { type_name: { type: 'app', name: TEAM_KEY_OPTION_NAME } },
    select: { value: true },
  });
  if (row) {
    const key = parseStoredKey(row.value);
    if (!key) {
      throw new Error(
        `团队主密钥 option 行（${TEAM_KEY_OPTION_NAME}）损坏——勿删行重建（既有凭据会全部不可解），修复密钥值或重录凭据`,
      );
    }
    return { key, degraded: true };
  }
  // 兜底：randomBytes 生成落库（degraded——挡库文件外流不挡主机 root）
  const fresh = randomBytes(32);
  await prisma.option.create({
    data: {
      type: 'app',
      name: TEAM_KEY_OPTION_NAME,
      value: `${HEX_V1_PREFIX}${fresh.toString('hex')}`,
    },
  });
  logger.warn(
    '团队主密钥未配置 TIANSHU_TEAM_KEY——已自动生成并以 hex:v1: 明文落 option 表（degraded），建议 env 注入',
  );
  return { key: fresh, degraded: true };
}

/** 库存值解析（只认 hex:v1: 形态——本模块唯一写侧）；不符返回 null */
function parseStoredKey(value: string): MasterKey | null {
  if (!value.startsWith(HEX_V1_PREFIX)) return null;
  return masterKeyFromHex(value.slice(HEX_V1_PREFIX.length));
}

/** 测试隔离：清缓存与 in-flight */
export function resetTeamMasterKeyCacheForTest(): void {
  cached = null;
  inflight = null;
}

/** 密钥状态来源（AR-T4，spec 2026-12-05-audit-remediation §4）——五形态
 * 镜像 resolveKey 分支，供 UI 警示条区分语境（tooltip 细分，banner 只看
 * degraded）：env=唯一真保护；env-invalid/stored-corrupt=配置损坏（启动
 * 预热已 throw，此处兜底口径）；stored/unconfigured=明文降级形态 */
export type TeamVaultKeySource =
  'env' | 'env-invalid' | 'stored' | 'stored-corrupt' | 'unconfigured';

/** 密钥状态快照：degraded=true 即「库文件外流不在防护内」（仅 env 命中
 * 为 false）——desktop 主机页常驻警示条数据源（/info 与 /event 首帧透出） */
export interface TeamVaultKeyStatus {
  source: TeamVaultKeySource;
  degraded: boolean;
}

/** 无副作用状态探测（AR-T4）：peek env + option 行——不触发生成、不写
 * 库、不抛错（探测失败返回 null，载荷省略字段 = 老被控端未上报口径）。
 * 与 getTeamMasterKey 的关键差异：后者首调可能生成落库（写副作用），
 * 状态探测必须零副作用——unconfigured 即「首用将生成」的预警口径 */
export async function peekTeamKeyStatus(
  prisma: Pick<PrismaService, 'option'>,
): Promise<TeamVaultKeyStatus | null> {
  try {
    const envHex = process.env[TEAM_KEY_ENV];
    if (envHex !== undefined && envHex !== '') {
      return masterKeyFromHex(envHex.trim())
        ? { source: 'env', degraded: false }
        : { source: 'env-invalid', degraded: true };
    }
    const row = await prisma.option.findUnique({
      where: { type_name: { type: 'app', name: TEAM_KEY_OPTION_NAME } },
      select: { value: true },
    });
    if (!row) return { source: 'unconfigured', degraded: true };
    return parseStoredKey(row.value)
      ? { source: 'stored', degraded: true }
      : { source: 'stored-corrupt', degraded: true };
  } catch {
    return null;
  }
}
