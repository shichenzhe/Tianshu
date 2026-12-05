// AR-T4（spec 2026-12-05-audit-remediation §4）：团队密钥降级态无副作用
// 探测单测——五形态（env 命中 degraded=false / env 坏格式 env-invalid /
// 无 env 无行 unconfigured / option 行在场 stored / 行损坏 stored-corrupt）
// + 探测异常返回 null 不抛 + 零副作用断言（unconfigured 探测后 option 表
// 仍无行——与 getTeamMasterKey 的关键差异：peek 不触发生成落库，这是
// /info 与 /event 首帧能安全携带状态的前提）。真临时库照 vault.service.spec
// 先例（createTestDb）；env/option 行每例隔离。
import { randomBytes } from 'node:crypto';
import {
  TEAM_KEY_ENV,
  TEAM_KEY_OPTION_NAME,
  peekTeamKeyStatus,
} from 'src/modules/team/vault-key';
import { createTestDb, type TestDb } from '../support/test-db';

describe('团队密钥降级态探测 peekTeamKeyStatus（AR-T4）', () => {
  let db: TestDb;
  const originalEnv = process.env[TEAM_KEY_ENV];

  beforeAll(async () => {
    db = await createTestDb();
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
  });

  afterEach(async () => {
    if (originalEnv === undefined) {
      delete process.env[TEAM_KEY_ENV];
    } else {
      process.env[TEAM_KEY_ENV] = originalEnv;
    }
    await db.prisma.option.deleteMany({
      where: { type: 'app', name: TEAM_KEY_OPTION_NAME },
    });
  });

  it('env 命中（64 字符 hex）：source=env 且 degraded=false（唯一非降级形态）', async () => {
    process.env[TEAM_KEY_ENV] = randomBytes(32).toString('hex');
    await expect(peekTeamKeyStatus(db.prisma)).resolves.toEqual({
      source: 'env',
      degraded: false,
    });
  });

  it('env 在场但格式坏：env-invalid + degraded（启动预热已 throw 的兜底口径）', async () => {
    process.env[TEAM_KEY_ENV] = 'not-hex-at-all';
    await expect(peekTeamKeyStatus(db.prisma)).resolves.toEqual({
      source: 'env-invalid',
      degraded: true,
    });
  });

  it('无 env 无行：unconfigured + degraded，且探测零副作用（不触发生成落库）', async () => {
    delete process.env[TEAM_KEY_ENV];
    await expect(peekTeamKeyStatus(db.prisma)).resolves.toEqual({
      source: 'unconfigured',
      degraded: true,
    });
    const row = await db.prisma.option.findFirst({
      where: { type: 'app', name: TEAM_KEY_OPTION_NAME },
    });
    expect(row).toBeNull();
  });

  it('option 行在场（hex:v1: 明文形态）：stored + degraded', async () => {
    delete process.env[TEAM_KEY_ENV];
    await db.prisma.option.create({
      data: {
        type: 'app',
        name: TEAM_KEY_OPTION_NAME,
        value: `hex:v1:${randomBytes(32).toString('hex')}`,
      },
    });
    await expect(peekTeamKeyStatus(db.prisma)).resolves.toEqual({
      source: 'stored',
      degraded: true,
    });
  });

  it('option 行损坏（前缀不符）：stored-corrupt + degraded（首用即 throw 的预警口径）', async () => {
    delete process.env[TEAM_KEY_ENV];
    await db.prisma.option.create({
      data: {
        type: 'app',
        name: TEAM_KEY_OPTION_NAME,
        value: 'garbage:not-a-key',
      },
    });
    await expect(peekTeamKeyStatus(db.prisma)).resolves.toEqual({
      source: 'stored-corrupt',
      degraded: true,
    });
  });

  it('探测异常（option 查询抛错）：返回 null 不抛——载荷省略字段的老端口径', async () => {
    const broken = {
      option: {
        findUnique: () => {
          throw new Error('db down');
        },
      },
    } as unknown as Parameters<typeof peekTeamKeyStatus>[0];
    await expect(peekTeamKeyStatus(broken)).resolves.toBeNull();
  });
});
