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
import { waitForAsync } from '../support/wait-for';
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

  /** 源头排水的后半步：等本用例自己的即写落库再收尾——saveCalibrationState 是
   *  fire-and-forget，在途的 upsert 会越过下一个用例的清理迟到落库（满负载下
   *  实测过：即写锚读到陈旧的 samples=4 行）。写样本的四个用例成对使用：开场先
   *  deleteMany 清族行——族行跨用例存续、四个用例写的又都是 samples=4，不清行
   *  的话这里的等待会被先前已落库的行即时满足，等不到本用例的写入；收尾再调
   *  本函数。fallback 轮与「即写失败自吞锚」不落库，不排 */
  async function awaitCalibrationRow(samples: number): Promise<void> {
    await waitForAsync(async () => {
      const row = await db.prisma.llmCalibration.findFirst({
        where: { familyKey: FAMILY },
      });
      expect(row?.samples).toBe(samples);
    });
  }

  it('usage 携带缓存字段：uncached 总和口径写样本（比率经 clamp 上界移动）+ 缓存两列落库', async () => {
    // 源头排水·开场：清族行，收尾的 awaitCalibrationRow 才等得到本用例自己的写入
    await db.prisma.llmCalibration.deleteMany();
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
    await awaitCalibrationRow(4);
  }, 30000);

  it('旧形状 usage（无缓存字段）：样本与埋点行照常、缓存列 NULL（协议向后兼容）', async () => {
    // 源头排水·开场：清族行，收尾的 awaitCalibrationRow 才等得到本用例自己的写入
    await db.prisma.llmCalibration.deleteMany();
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
    await awaitCalibrationRow(4);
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
        providerId: (await db.prisma.model.findUnique({
          where: { id: session.currentModelId! },
        }))!.providerId,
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

  // 校准持久化批 Task 3（F-2 首步配对 + EMA 持久化，desktop T2
  // chat.service.test 首步配对/等价/即写/失败自吞四锚 server 桩形态）：
  // 工具循环经 write 工具真执行（chat-runner.spec write 直执行先例——
  // 默认模式免审，工具结果回喂驱动第二轮模型调用）。可辨性构造同款：
  // 首步 input 10（/有界 baseline ≤0.3 → clamp 下界 → EMA 0.79）；回合
  // 累计 200010（/baseline ≥3 → clamp 上界 → EMA 1.6）——配对与累计两
  // 口径可辨；变异验证：usagePairingInput 改回累计口径两锚各自红。
  it('首步配对锚（校准持久化批 F-2）：N=2 步工具循环 actual=首步三值（EMA 0.79），非回合累计（1.6）', async () => {
    // 源头排水·开场：清族行，收尾的 awaitCalibrationRow 才等得到本用例自己的写入
    await db.prisma.llmCalibration.deleteMany();
    const { session } = await seedSession(db, dirs);
    const { runner, model } = makeRunner(db, dirs, [
      {
        steps: [
          {
            kind: 'tool',
            toolCallId: 't1',
            toolName: 'write',
            input: { path: 'a.txt', content: 'hi' },
          },
        ],
        usage: { input: 10, output: 3 },
      },
      {
        steps: [{ kind: 'text', delta: '写好了' }],
        usage: { input: 200_000, output: 9 },
      },
    ]);
    // 预置 3 样本使比率激活于 1（第 4 样本起 EMA 可观测移动）
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY, 100, 100);
    }
    expect(calibrationRatio(FAMILY)).toBe(1);
    await runner.run({ sessionId: session.id, content: '写个文件' });
    // N=2 步工具循环成真（write 直执行回喂驱动第二轮模型调用）
    expect(model.calls).toBe(2);
    expect(calibrationRatio(FAMILY)).toBeCloseTo(0.79, 5);
    await awaitCalibrationRow(4);
  }, 30000);

  it('单轮等价锚（校准持久化批 F-2）：usage 块无首步字段——actual=总量三值和（缓存字段并入可辨）', async () => {
    // 源头排水·开场：清族行，收尾的 awaitCalibrationRow 才等得到本用例自己的写入
    await db.prisma.llmCalibration.deleteMany();
    const { session } = await seedSession(db, dirs);
    const { runner } = makeRunner(db, dirs, [
      {
        steps: [{ kind: 'text', delta: '回答' }],
        usage: { input: 10, output: 5, cacheRead: 200_000 },
      },
    ]);
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY, 100, 100);
    }
    await runner.run({ sessionId: session.id, content: '问一句' });
    // 回退面：首步字段缺席 → 总量三值和 10+2e5=200010 → ≥3 clamp 上界
    // → EMA 1.6（现状口径——单轮首步=总量语义等价）；若回退面误丢总量
    // 缓存字段（actual=10 → 0.79 红）
    expect(calibrationRatio(FAMILY)).toBeCloseTo(1.6, 5);
    await awaitCalibrationRow(4);
  }, 30000);

  it('即写锚（校准持久化批）：采样后 llmCalibration 族行 upsert——真库行与内存 EMA 同源', async () => {
    // 行断言面从干净库观测（同 describe 前序用例也会触发即写落行）
    await db.prisma.llmCalibration.deleteMany();
    const { session } = await seedSession(db, dirs);
    const { runner } = makeRunner(db, dirs, [
      {
        steps: [{ kind: 'text', delta: '回答' }],
        usage: { input: 100, output: 5 },
      },
    ]);
    // 预置 2 样本 → 发送第 3 样本入 EMA → 行 samples=3（3 样本门槛达线，
    // 比率重启回灌后立即生效的存续口径）
    for (let i = 0; i < 2; i++) {
      recordUsageSample(FAMILY, 100, 100);
    }
    await runner.run({ sessionId: session.id, content: '问一句' });
    // saveCalibrationState fire-and-forget（void 不 await）：轮询等**本用例
    // 自己的**写入落库（llmCallEvent 同款轮询形态 + 迟到写隔离：满负载下
    // 前序用例的即写 upsert 可能晚于本用例 deleteMany 才落库，陈旧族行
    // （samples=4）会先出现——轮询收到 samples===3（本用例 2 预置 + 1 运行
    // 样本）才停，等到的必是本用例的写入；写入缺席/写错值时轮询超时，
    // expect 仍以 samples:3 判红，断言不弱化）
    // 陈旧行的源头（同文件四个写样本用例的在途 upsert）已由它们「开场清族行、
    // 收尾等自己的写入落库」排干；这里的条件保留为第二道防线
    let row: {
      familyKey: string;
      providerType: string;
      modelName: string;
      samples: number;
      ratio: number;
    } | null = null;
    for (let i = 0; i < 200 && (!row || row.samples !== 3); i++) {
      row = await db.prisma.llmCalibration.findFirst({
        where: { familyKey: FAMILY },
      });
      if (!row || row.samples !== 3) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    }
    expect(row).toMatchObject({
      familyKey: FAMILY,
      providerType: 'openai-compatible',
      modelName: 'test-model',
      samples: 3,
    });
    // 行 ratio = 内存 EMA 当前值（即写读侧 calibrationStateSnapshot 同源）
    expect(row!.ratio).toBeCloseTo(calibrationRatio(FAMILY), 10);
  }, 30000);

  it('即写失败自吞锚（校准持久化批）：upsert 拒绝不影响主链路——run 完成、样本照常入 EMA', async () => {
    const { session } = await seedSession(db, dirs);
    // llmCalibration.upsert 拒绝的 prisma 替身（其余面透传真库——主链路
    // 消息落库照常）
    const failPrisma = new Proxy(db.prisma, {
      get(target, prop): unknown {
        if (prop === 'llmCalibration') {
          return {
            upsert: () => Promise.reject(new Error('即写炸点')),
          };
        }
        return Reflect.get(target, prop);
      },
    });
    const model = new ScriptedChatModel([
      {
        steps: [{ kind: 'text', delta: '回答' }],
        usage: { input: 1_000_000, output: 5 },
      },
    ]);
    const runner = new ChatRunnerService(failPrisma, {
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
    // 主链路不受即写失败影响：样本照常入 EMA（actual=1e6 → ≥3 clamp 上界
    // → EMA 1.6 可辨构造）
    expect(calibrationRatio(FAMILY)).toBeCloseTo(1.6, 5);
  }, 30000);
});
