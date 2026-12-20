// 聊天链路 × 生命周期 hook（HK 批 3 Task 5；桌面 tests/ai/chat-hooks*.test.ts 的
// 服务端 twin）：真临时库 + 真配置文件 + 假执行器直驱 ChatRunnerService 全链——
// UserPromptSubmit 拦截（R79）与 additionalContext、SessionStart 常驻上下文、
// Stop 续跑（R2 / R59）与上限（R4）、PreCompact 与压缩后补发
// SessionStart(compact)、工具 hook（PreToolUse deny）与留痕、Stop 评估窗口的
// 中止注册（R69 / R85）、Nest 装配图（ChatCoreModule → HookService）、发送面
// 错误码映射。
// eslint 并检适配（tool-gate-hooks.spec.ts 备案先例同款）：桌面 vitest 无此三
// 规则——断言取 LangChain MessageContent 的字符串形态（no-base-to-string）、
// 桩回调 async 无 await（require-await）、jest.fn 入参仅供 mock.calls[0][0]
// 类型面（no-unused-vars）系环境噪音
/* eslint-disable @typescript-eslint/no-base-to-string */
/* eslint-disable @typescript-eslint/require-await */
/* eslint-disable @typescript-eslint/no-unused-vars */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  STOP_HOOK_LIMIT_MESSAGE,
  STOP_HOOK_MAX_CONTINUATIONS,
  type HookEventName,
  type HookExecResult,
  type HookExecutionInput,
} from '@tianshu/core/dist/hooks';
import { parseTranscriptText } from '@tianshu/core/dist/session-transcript';
import type { ChatStreamChunk } from '@tianshu/protocol';
import { PrismaService } from 'src/commons/database/prisma.service';
import { EventBusModule } from 'src/commons/event-bus/event-bus.module';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
import { ChatCoreModule } from 'src/core/chat-core.module';
import {
  CHAT_RUNNER_DEPS,
  ChatRunnerService,
} from 'src/core/chat-runner.service';
import { HookAuditRecorder } from 'src/core/hooks/hook-audit.recorder';
import { HOOKS_DEPS, HookService } from 'src/core/hooks/hook.service';
import { SessionTranscriptService } from 'src/core/session-transcript.service';
import { describeSendError } from 'src/modules/session/session.service';
import {
  ScriptedChatModel,
  type StepScript,
} from '../helpers/scripted-chat-model';
import { makeDirs, seedSession, type TestDirs } from '../support/chat-fixture';
import { createTestDb, type TestDb } from '../support/test-db';

type HookScript = Partial<
  Record<
    HookEventName,
    (input: HookExecutionInput) => HookExecResult | Promise<HookExecResult>
  >
>;

interface HookRun {
  event: string;
  payload: Record<string, unknown>;
}

const OK: HookExecResult = {
  outcome: 'success',
  exitCode: 0,
  stdout: '',
  stderr: '',
};
/** 结构化输出（顶层字段） */
const says = (value: unknown): HookExecResult => ({
  ...OK,
  stdout: JSON.stringify(value),
});
/** 结构化输出（hookSpecificOutput） */
const specific = (
  hookEventName: string,
  fields: Record<string, unknown>,
): HookExecResult => says({ hookSpecificOutput: { hookEventName, ...fields } });

const say = (delta: string): StepScript => ({
  steps: [{ kind: 'text', delta }],
});

/** 造会话并取其工作空间 id（审阅须经会话工作空间口径——指纹含 cwd） */
async function seedHookSession(db: TestDb, dirs: TestDirs) {
  const { session } = await seedSession(db, dirs);
  const workspaceId = (
    await db.prisma.sessionRecord.findFirstOrThrow({
      where: { id: session.id },
      select: { workspaceId: true },
    })
  ).workspaceId;
  return { sessionId: session.id, workspaceId };
}

describe('聊天链路 × 生命周期 hook（无头端）', () => {
  let db: TestDb;
  let dirs: TestDirs;

  beforeAll(async () => {
    db = await createTestDb();
    dirs = makeDirs('tianshu-chat-hooks-');
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
    dirs.cleanup();
  });

  /** 写用户级配置（每个事件一条占位命令——输出由假执行器决定） */
  const writeHookConfig = (events: HookEventName[]): void => {
    writeFileSync(
      join(db.dataRoot, 'settings.json'),
      JSON.stringify({
        hooks: Object.fromEntries(
          events.map((event) => [
            event,
            [{ hooks: [{ type: 'command', command: `echo ${event}` }] }],
          ]),
        ),
      }),
    );
  };

  /** 真 HookService（Nest 图外直构）+ 假执行器。transcripts 须与 runner 同一
   *  实例传入——生产装配同款（HooksModule 与 ChatRunnerService 共用同一个
   *  SessionTranscriptService，hook 行与回合行同 queue 才保序） */
  function makeHooks(
    script: HookScript,
    options: {
      bus?: EventBusService;
      audit?: HookAuditRecorder;
      transcripts?: SessionTranscriptService;
    } = {},
  ) {
    const runs: HookRun[] = [];
    const command = jest.fn(async (input: HookExecutionInput) => {
      runs.push({
        event: input.def.event,
        payload: JSON.parse(input.payload) as Record<string, unknown>,
      });
      return script[input.def.event]?.(input) ?? OK;
    });
    const hooks = new HookService(
      db.prisma,
      db.dataRoot,
      options.transcripts,
      options.bus,
      options.audit,
      { executors: { command, http: jest.fn() } },
    );
    return { hooks, runs, command };
  }

  const approveAll = async (hooks: HookService, workspaceId: number) => {
    const list = await hooks.list(workspaceId, 0);
    for (const hook of list.hooks) {
      await hooks.approve(hook.fingerprint, 0, workspaceId);
    }
  };

  function makeRunner(
    scripts: StepScript[],
    hooks?: HookService,
    transcripts?: SessionTranscriptService,
  ) {
    const model = new ScriptedChatModel(scripts);
    const runner = new ChatRunnerService(
      db.prisma,
      {
        modelFactory: () => model,
        config: () => ({
          dataRoot: db.dataRoot,
          allowDangerousTools: false,
          deleteProtection: true,
          accessMode: 'default',
        }),
      },
      transcripts,
      hooks,
    );
    return { runner, model };
  }

  const systemOf = (messages: unknown[]): string =>
    String((messages[0] as { content?: unknown } | undefined)?.content);

  async function untilTrue(check: () => boolean): Promise<void> {
    for (let i = 0; i < 100 && !check(); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(check()).toBe(true);
  }

  it('UserPromptSubmit 拦截（R79）：以 HOOK_PROMPT_BLOCKED 前缀码拒绝、用户消息不落库、模型不被调用、中止注册已释放', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['UserPromptSubmit']);
    const { hooks } = makeHooks({
      UserPromptSubmit: () => says({ decision: 'block', reason: '今晚不加班' }),
    });
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner([say('不该被调用')], hooks);
    await expect(
      runner.run({ sessionId, content: '写个报告' }),
    ).rejects.toThrow('HOOK_PROMPT_BLOCKED: 今晚不加班');
    expect(model.calls).toBe(0);
    expect(await db.prisma.messageRecord.count({ where: { sessionId } })).toBe(
      0,
    );
    // 中止注册已释放（R85）：再次发送不被 CONCURRENT_REQUEST 拒
    await expect(
      runner.run({ sessionId, content: '写个报告' }),
    ).rejects.toThrow('HOOK_PROMPT_BLOCKED');
    expect(runner.stop(sessionId)).toBe(false);
  });

  it('UserPromptSubmit 的 additionalContext 与 SessionStart 常驻上下文并入 system；常驻在本进程后续每轮回喂', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['UserPromptSubmit', 'SessionStart']);
    // UserPromptSubmit 只第一回合给 additionalContext（开关断言用：第二回合
    // 不含它才说明上下文未沉淀为常驻——每回合新给的 context 本就该进本轮）
    let promptCalls = 0;
    const { hooks, runs } = makeHooks({
      UserPromptSubmit: () => {
        promptCalls += 1;
        return promptCalls === 1
          ? specific('UserPromptSubmit', {
              additionalContext: '需求：用中文回答',
            })
          : OK;
      },
      // SessionStart：纯文本 stdout 即常驻上下文
      SessionStart: () => ({ ...OK, stdout: '常驻：保持简洁' }),
    });
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner([say('一'), say('二')], hooks);
    await runner.run({ sessionId, content: '第一问' });
    await runner.run({ sessionId, content: '第二问' });

    const first = systemOf(model.callsLog[0].messages);
    expect(first).toContain('需求：用中文回答');
    expect(first).toContain('常驻：保持简洁');
    const second = systemOf(model.callsLog[1].messages);
    expect(second).toContain('常驻：保持简洁');
    expect(second).not.toContain('需求：用中文回答');
    // SessionStart 本进程每会话只评估一次；UserPromptSubmit 每回合
    expect(runs.filter((run) => run.event === 'SessionStart')).toHaveLength(1);
    expect(runs.filter((run) => run.event === 'UserPromptSubmit')).toHaveLength(
      2,
    );
  });

  it('Stop 续跑（R2 / R59）：拦截后以合成 user 轮开新一轮（turnKind=stopHook、不落库），stop_hook_active 随之为 true', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['Stop']);
    let stopCalls = 0;
    const transcripts = new SessionTranscriptService(db.prisma, {
      dataRoot: db.dataRoot,
      appVersion: 'test',
    });
    const { hooks, runs } = makeHooks(
      {
        Stop: () => {
          stopCalls += 1;
          return stopCalls === 1
            ? says({ decision: 'block', reason: '补一段总结' })
            : OK;
        },
      },
      { transcripts },
    );
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner(
      [say('初稿'), say('总结如下')],
      hooks,
      transcripts,
    );
    const chunks: ChatStreamChunk[] = [];
    await runner.run({
      sessionId,
      content: '写文章',
      onChunk: (chunk) => chunks.push(chunk),
    });

    expect(model.calls).toBe(2);
    // 每轮各推一次 finish——首轮的 finish 先于续跑轮（评估在 finish 之前回调，
    // finish 一到控制端即可发送；与桌面同语义）
    expect(chunks.filter((chunk) => chunk.type === 'finish')).toHaveLength(2);
    // 合成 user 轮位于刚落库的 assistant 回复之后；库内只有一条 user 行
    const second = model.callsLog[1].messages;
    const last = second[second.length - 1];
    // LangChain 1.x HumanMessage.getType() = 'human'（仓内先例
    // session-compact-polish.spec 同款）
    expect(last.getType()).toBe('human');
    expect(String(last.content)).toContain('补一段总结');
    expect(
      await db.prisma.messageRecord.count({
        where: { sessionId, role: 'user' },
      }),
    ).toBe(1);
    const stopFlags = runs
      .filter((run) => run.event === 'Stop')
      .map((run) => run.payload.stop_hook_active);
    expect(stopFlags).toEqual([false, true]);
    const records = parseTranscriptText(
      readFileSync(
        join(db.dataRoot, 'transcripts', `${sessionId}.jsonl`),
        'utf8',
      ),
    ).records;
    const kinds = records
      .filter((record) => record.type === 'turn_start')
      .map((record) => (record as { kind: string }).kind);
    expect(kinds).toEqual(['send', 'stopHook']);
    // Stop 的留痕行落在所属回合内、turn_end 是该回合记录的末行（批 1 Task 9 裁定；
    // 桌面同构）——评估若排在 turnEnd 之后，这里会出现「turn_end 之后的 hook 行」
    const shape = records
      .filter((record) =>
        ['turn_start', 'turn_end', 'hook'].includes(record.type),
      )
      .map((record) =>
        record.type === 'hook'
          ? `hook:${(record as { event: string }).event}`
          : record.type,
      );
    expect(shape).toEqual([
      'turn_start',
      'hook:Stop',
      'turn_end',
      'turn_start',
      'hook:Stop',
      'turn_end',
    ]);
  });

  it('Stop 续跑上限（R4：每用户回合 8 次、不重置）：到限经 hooks.notice 提示后本轮结束', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['Stop']);
    const bus = new EventBusService();
    const notices: Array<Record<string, unknown>> = [];
    bus.subscribe((event) => {
      if (event.type === 'hooks.notice') {
        notices.push({ ...event.payload });
      }
    });
    const { hooks } = makeHooks(
      { Stop: () => says({ decision: 'block', reason: '再来' }) },
      { bus },
    );
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner(
      Array.from({ length: STOP_HOOK_MAX_CONTINUATIONS + 1 }, () =>
        say('再来一轮'),
      ),
      hooks,
    );
    await runner.run({ sessionId, content: '开始' });
    expect(model.calls).toBe(STOP_HOOK_MAX_CONTINUATIONS + 1);
    expect(notices).toEqual([
      { kind: 'systemMessage', message: STOP_HOOK_LIMIT_MESSAGE, sessionId },
    ]);
    expect(runner.stop(sessionId)).toBe(false);
  });

  it('compact：摘要轮之前评估 PreCompact；回填后下一回合补发 SessionStart(source=compact)', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['PreCompact', 'SessionStart']);
    const { hooks, runs } = makeHooks({
      SessionStart: () => ({ ...OK, stdout: '压缩后常驻' }),
    });
    await approveAll(hooks, workspaceId);
    const { runner } = makeRunner([say('这是摘要'), say('好的')], hooks);
    await runner.compact({ sessionId });
    await runner.run({ sessionId, content: '继续' });

    const preCompacts = runs.filter((run) => run.event === 'PreCompact');
    expect(preCompacts).toHaveLength(1);
    expect(preCompacts[0].payload).toMatchObject({ trigger: 'manual' });
    expect(
      runs
        .filter((run) => run.event === 'SessionStart')
        .map((run) => run.payload.source),
    ).toEqual(['compact']);
  });

  it('工具 hook：PreToolUse deny——工具不执行、hook 理由回喂模型、留痕 hookDenied、不评估 Post', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeFileSync(join(dirs.workspace, 'secret.txt'), 'TOP-SECRET');
    writeHookConfig(['PreToolUse']);
    const { hooks, runs } = makeHooks(
      {
        PreToolUse: () =>
          specific('PreToolUse', {
            permissionDecision: 'deny',
            permissionDecisionReason: '禁止读密钥',
          }),
      },
      { audit: new HookAuditRecorder(db.prisma) },
    );
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner(
      [
        {
          steps: [
            {
              kind: 'tool',
              toolCallId: 't1',
              toolName: 'read',
              input: { path: 'secret.txt' },
            },
          ],
        },
        say('读不了'),
      ],
      hooks,
    );
    await runner.run({ sessionId, content: '读密钥' });

    const second = model.callsLog[1].messages;
    const toolMessage = second.find((message) => message.getType() === 'tool');
    expect(String(toolMessage?.content)).toBe('禁止读密钥');
    expect(JSON.stringify(second)).not.toContain('TOP-SECRET');
    expect(runs.map((run) => run.event)).toEqual(['PreToolUse']);
    // 留痕是 fire-and-forget 落库：轮询到行出现
    for (let i = 0; i < 50; i++) {
      if (
        (await db.prisma.memberActionLog.count({
          where: { action: 'hookDenied' },
        })) === 1
      ) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const auditRow = await db.prisma.memberActionLog.findFirst({
      where: { action: 'hookDenied' },
    });
    expect(auditRow?.memberId).toBe('');
    expect(JSON.parse(auditRow?.detail ?? '{}')).toMatchObject({
      sessionId,
      summary: 'PreToolUse read：禁止读密钥',
    });
  });

  it('Stop 评估窗口内中止注册在位（并发发送被拒）；评估结束即释放（R69 / R85）', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['Stop']);
    let evaluating = false;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { hooks } = makeHooks({
      Stop: async () => {
        evaluating = true;
        await gate;
        return OK;
      },
    });
    await approveAll(hooks, workspaceId);
    const { runner } = makeRunner([say('完')], hooks);
    const pending = runner.run({ sessionId, content: '开始' });
    await untilTrue(() => evaluating);
    await expect(runner.run({ sessionId, content: '并发' })).rejects.toThrow(
      'CONCURRENT_REQUEST',
    );
    release();
    await pending;
    expect(runner.stop(sessionId)).toBe(false);
  });

  it('describeSendError（R79）：HOOK_PROMPT_BLOCKED 前缀码拆出 hook 理由；其余错误码照旧', () => {
    expect(
      describeSendError(new Error('HOOK_PROMPT_BLOCKED: 今晚不加班')),
    ).toEqual({ code: 'HOOK_PROMPT_BLOCKED', message: '今晚不加班' });
    expect(describeSendError(new Error('NO_MODEL'))).toEqual({
      code: 'NO_MODEL',
      message: expect.stringContaining('未选择模型'),
    });
    expect(describeSendError(new Error('WHATEVER'))).toEqual({
      code: 'WHATEVER',
      message: '会话执行失败: WHATEVER',
    });
  });

  it('Nest 装配图：ChatCoreModule 里 ChatRunnerService 用的是图内的 HookService', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['SessionStart']);
    // 入参显式标注（类型面）：断言处 mock.calls[0][0] 须经 HookExecutionInput
    const command = jest.fn(async (_input: HookExecutionInput) => ({ ...OK }));
    const model = new ScriptedChatModel([say('好')]);
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [() => ({})] }),
        EventBusModule,
        ChatCoreModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(db.prisma)
      .overrideProvider(CHAT_RUNNER_DEPS)
      .useValue({
        modelFactory: () => model,
        config: () => ({
          dataRoot: db.dataRoot,
          allowDangerousTools: false,
          deleteProtection: true,
          accessMode: 'default',
        }),
      })
      .overrideProvider(HOOKS_DEPS)
      .useValue({ executors: { command, http: jest.fn() } })
      .compile();
    try {
      const hooks = moduleRef.get(HookService);
      await approveAll(hooks, workspaceId);
      await moduleRef.get(ChatRunnerService).run({
        sessionId,
        content: '你好',
      });
      expect(command).toHaveBeenCalledTimes(1);
      expect(command.mock.calls[0][0].def.event).toBe('SessionStart');
    } finally {
      await moduleRef.close();
    }
  });
});
