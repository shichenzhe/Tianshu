// B4 批 Task 5：chat-runner usage 管道缓存计量与校准样本接线（T2 ⚠️ 路由
// 补全）端到端——①uncached 总和口径样本（input+cacheRead+cacheCreation，
// 缓存命中时裸 input 偏小会拉低比率）②llmCallEvent 缓存两列落库（迁移
// 9_llm_call_cache_tokens 成对面）③fallback 轮不写样本（备选 usage 不作
// 主模型样本，mirror 同款守卫）。夹具 chat-runner.spec 同款（临时库 +
// scripted 假模型）。
import {
  calibrationRatio,
  modelFamilyKey,
  recordUsageSample,
  resetTokenCountingForTests,
} from '@tianshu/core';
import { ChatRunnerService } from 'src/core/chat-runner.service';
import { ScriptedChatModel } from '../helpers/scripted-chat-model';
import { createTestDb, type TestDb } from '../support/test-db';
import {
  makeDirs,
  makeRunner,
  seedSession,
  type TestDirs,
} from '../support/chat-fixture';

describe('ChatRunnerService usage 缓存计量（B4 T5）', () => {
  let db: TestDb;
  let dirs: TestDirs;
  // seedSession 固定造数面：provider type=openai-compatible + modelId=test-model
  const FAMILY = modelFamilyKey('openai-compatible', 'test-model');

  beforeAll(async () => {
    db = await createTestDb();
    dirs = makeDirs();
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
    dirs.cleanup();
  });

  beforeEach(() => {
    resetTokenCountingForTests();
  });

  it('usage 携带缓存字段：uncached 总和口径写样本（比率经 clamp 上界移动）+ 缓存两列落库', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeRunner(db, dirs, [
      {
        steps: [{ kind: 'text', delta: '回答' }],
        // 可辨性构造：裸 input 10（除以有界 baseline 越下界 → EMA 0.79）；
        // 总和 10+1e6 恒越上界 3 → EMA 1.6——两口径结果可辨
        usage: { input: 10, output: 5, cacheRead: 1_000_000 },
      },
    ]);
    // 预置 3 样本使比率激活于 1（第 4 样本起 EMA 可观测移动）
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY, 100, 100);
    }
    expect(calibrationRatio(FAMILY)).toBe(1);

    await runner.run({ sessionId: session.id, content: '问一句' });

    expect(calibrationRatio(FAMILY)).toBeCloseTo(1.6, 5);
    // recordLlmCall fire-and-forget（void 不 await）：轮询等行落库
    let row: { scene: string } | null = null;
    for (let i = 0; i < 200 && !row; i++) {
      row = await db.prisma.llmCallEvent.findFirst({
        where: { sessionId: session.id },
      });
      if (!row) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
    expect(row).toMatchObject({
      scene: 'chat',
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 1_000_000,
      cacheCreationTokens: 0,
    });
  }, 30000);

  it('旧形状 usage（无缓存字段）：样本与埋点行照常、缓存列 NULL（协议向后兼容）', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeRunner(db, dirs, [
      {
        steps: [{ kind: 'text', delta: '回答' }],
        usage: { input: 8, output: 2 },
      },
    ]);
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY, 100, 100);
    }
    await runner.run({ sessionId: session.id, content: '再问' });
    // fire-and-forget 埋点：轮询等行落库
    let row: {
      inputTokens: number;
      cacheReadTokens: number | null;
      cacheCreationTokens: number | null;
    } | null = null;
    for (let i = 0; i < 200 && !row; i++) {
      row = await db.prisma.llmCallEvent.findFirst({
        where: { sessionId: session.id },
      });
      if (!row) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
    expect(row?.inputTokens).toBe(8);
    expect(row?.cacheReadTokens).toBeNull();
    expect(row?.cacheCreationTokens).toBeNull();
  }, 30000);

  it('fallback 轮不写样本（T2 ⚠️ 路由钉）：备选模型 usage 不作主模型样本', async () => {
    const { session } = await seedSession(db, dirs);
    // 同一 scripted 实例两次调用：script[0] 配置类错误（零产出，跳过同模型
    // 重试）→ 切备选（modelFactory 同实例）→ script[1] 成功带大 usage
    const model = new ScriptedChatModel([
      {
        steps: [{ kind: 'text', delta: 'x' }],
        error: Object.assign(new Error('bad key'), { status: 401 }),
      },
      {
        steps: [{ kind: 'text', delta: '备选回答' }],
        usage: { input: 1_000_000, output: 3 },
      },
    ]);
    // 主模型行带 fallbackModelId → 备选行链（同用户 llm）
    const fbModel = await db.prisma.model.create({
      data: {
        providerId: (
          await db.prisma.model.findUnique({ where: { id: session.currentModelId! } })
        )!.providerId,
        modelId: 'fb-model',
        name: '备选',
        type: 'llm',
      },
    });
    await db.prisma.model.update({
      where: { id: session.currentModelId! },
      data: { fallbackModelId: fbModel.id },
    });
    const runner = new ChatRunnerService(db.prisma, {
      modelFactory: () => model,
      config: () => ({
        dataRoot: dirs.dataRoot,
        allowDangerousTools: false,
        deleteProtection: true,
        accessMode: 'default',
      }),
    });
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY, 100, 100);
    }
    await runner.run({ sessionId: session.id, content: '问一句' });
    // fallbackUsed 分支守卫：主族比率不动
    expect(calibrationRatio(FAMILY)).toBe(1);
  }, 30000);
});
