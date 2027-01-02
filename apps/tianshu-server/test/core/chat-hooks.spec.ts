// 聊天链路 × 生命周期 hook（HK 批 3 Task 5；桌面 tests/ai/chat-hooks*.test.ts 的
// 服务端 twin）：真临时库 + 真配置文件 + 假执行器直驱 ChatRunnerService 全链——
// UserPromptSubmit 拦截（R79）与 additionalContext、SessionStart 常驻上下文、
// Stop 续跑（R2 / R59）与上限（R4）、PreCompact 与压缩后补发
// SessionStart(compact)、工具 hook（PreToolUse deny）与留痕、Stop 评估窗口的
// 中止注册（R69 / R85）、Nest 装配图（ChatCoreModule → HookService）、发送面
// 错误码映射；终审修复波钉住三条核心不变量（R79 经真实派发路径 / 无人值守
// 装配零介入 / 压缩轮不评估 Stop）；首步溢出恢复（CH15）在 hook 门面在场的
// 生产形态下钉三条——恢复用压缩轮的 PreCompact trigger、重跑轮的 Stop 续跑、
// 恢复入口先看中止信号。
// eslint 并检适配：桌面 vitest 无这些类型感知规则——仅对仍报的行加
// 行级 disable（见各处行内说明）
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
import {
  parseTranscriptText,
  type TranscriptTurnHooks,
} from '@tianshu/core/dist/session-transcript';
import type { ChatStreamChunk, ServerEvent } from '@tianshu/protocol';
import { PrismaService } from 'src/commons/database/prisma.service';
import { EventBusModule } from 'src/commons/event-bus/event-bus.module';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
import { COMPANION_USER_ID } from 'src/commons/config/tianshu-config.entity';
import { ChatCoreModule } from 'src/core/chat-core.module';
import {
  CHAT_RUNNER_DEPS,
  ChatRunnerService,
} from 'src/core/chat-runner.service';
import { AUTO_COMPACT_DIRECTIVE } from 'src/core/chat/compaction-directive';
import type { AssembledContext } from 'src/core/chat/chat-context-assembly';
import { HookAuditRecorder } from 'src/core/hooks/hook-audit.recorder';
import { HOOKS_DEPS, HookService } from 'src/core/hooks/hook.service';
import { SessionTranscriptService } from 'src/core/session-transcript.service';
import { SessionModule } from 'src/modules/session/session.module';
import {
  describeSendError,
  SessionService,
} from 'src/modules/session/session.service';
import {
  ScriptedChatModel,
  type StepScript,
} from '../helpers/scripted-chat-model';
import {
  appendCompactableHistory,
  makeDirs,
  seedSession,
  type TestDirs,
} from '../support/chat-fixture';
import { createTestDb, type TestDb } from '../support/test-db';
import { waitFor } from '../support/wait-for';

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

/** 首步即溢出的脚本步（CH15）：零可见块后上游抛溢出错误（Anthropic 形态） */
const overflowTurn = (): StepScript => ({
  steps: [],
  error: Object.assign(
    new Error('prompt is too long: 215001 tokens > 200000 maximum'),
    { status: 400 },
  ),
});

/** 一次发送收到的「终态与过界」序列（按发生序；桌面 chat-hooks-integration 的
 *  marks 同款）：round-end:原因 / finish / error[(quiet)]:码——增量与其它类型
 *  不出现。一次发送一次终态（ST）：终态恰一个，且总在所有 round-end 之后 */
const marksOf = (chunks: ChatStreamChunk[]): string[] =>
  chunks.flatMap((chunk) => {
    if (chunk.type === 'round-end') {
      return [`round-end:${chunk.reason}`];
    }
    if (chunk.type === 'finish') {
      return ['finish'];
    }
    return chunk.type === 'error'
      ? [`error${chunk.quiet ? '(quiet)' : ''}:${chunk.errorCode}`]
      : [];
  });

/** 造会话并取其工作空间 id（审阅须经会话工作空间口径——指纹含 cwd） */
async function seedHookSession(
  db: TestDb,
  dirs: TestDirs,
  sessionOverrides: Record<string, unknown> = {},
) {
  const { session } = await seedSession(db, dirs, sessionOverrides);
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
    /** 恢复审批决议续跑的 chunk 出口（A1 批 Task 5；生产装配是 EventBus
     *  message.chunk 发布）——审批恢复续跑的用例靠它捕获续跑新流的 chunk */
    onContinuationChunk?: (sessionId: number, chunk: ChatStreamChunk) => void,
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
        ...(onContinuationChunk ? { onContinuationChunk } : {}),
      },
      transcripts,
      hooks,
    );
    return { runner, model };
  }

  /** 恢复行造数（重启前落库形态；chat-approval-resume.spec 同款）：决议后经
   *  onRestoredDecision 续跑新流——审批恢复入口的用例靠它进那条入口 */
  async function seedPendingRow(meta: {
    toolCallId: string;
    sessionId: number;
    toolName: string;
    argSummary: string;
  }): Promise<void> {
    await db.prisma.approvalPending.create({
      data: {
        toolCallId: meta.toolCallId,
        sessionId: meta.sessionId,
        userId: 1,
        toolName: meta.toolName,
        argSummary: meta.argSummary,
        messageId: null,
        argsDigest: null,
      },
    });
  }

  const systemOf = (messages: unknown[]): string =>
    String((messages[0] as { content?: unknown } | undefined)?.content);

  /** LangChain MessageContent → 纯文本（字符串原样；文本块数组按块拼接） */
  const textOf = (content: unknown): string =>
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content
            // eslint-disable-next-line @typescript-eslint/no-base-to-string -- 断言取 LangChain MessageContent 的字符串形态（桌面 vitest 无此规则）
            .map((part) => String((part as { text?: unknown }).text ?? ''))
            .join('\n')
        : String(content);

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

  it('UserPromptSubmit 的 additionalContext 与 SessionStart 常驻上下文注最后一条 user 消息尾部（system 不变，R103）；常驻在本进程后续每轮回喂', async () => {
    // 带提示词的助手：让 SystemMessage 在场——「system 不带 hook 上下文」的断言
    // 才有区分力（无助手提示 / 技能 / 摘要的会话不前置 SystemMessage；先例
    // chat-runner.spec 的 seedAnthropicSession）
    const assistant = await db.prisma.assistant.create({
      data: { name: 'ctx-assist', systemPrompt: '稳定 system 字节锚' },
    });
    const { sessionId, workspaceId } = await seedHookSession(db, dirs, {
      assistantId: assistant.id,
    });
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

    // hook 上下文注最后一条 user 消息尾部文本块：原文在前，请求级（仅本轮）
    // 接常驻（spec §5.8 的次序）
    const first = model.callsLog[0].messages;
    const firstTail = textOf(first[first.length - 1].content);
    // 各段带引擎加的 `[hook <命令 / URL 预览>]` 标签（批 2 裁定 R70——标签取进
    // 指纹的命令；真门面 joinHookContributions 的行为，桌面 twin 用假门面所以
    // 无标签），故按段定位比次序、不按整串比较
    expect(firstTail).toContain(
      '[hook echo UserPromptSubmit] 需求：用中文回答',
    );
    expect(firstTail).toContain('[hook echo SessionStart] 常驻：保持简洁');
    expect(firstTail.indexOf('第一问')).toBeLessThan(
      firstTail.indexOf('需求：用中文回答'),
    );
    expect(firstTail.indexOf('需求：用中文回答')).toBeLessThan(
      firstTail.indexOf('常驻：保持简洁'),
    );
    // system 在场、带助手提示词，且不带 hook 上下文（前缀稳定：连续轮次
    // system 字节一致——hook 每轮给的上下文不进 system，裁定 R103）
    expect(first[0].getType()).toBe('system');
    expect(systemOf(first)).toContain('稳定 system 字节锚');
    expect(systemOf(first)).not.toContain('需求：用中文回答');
    expect(systemOf(first)).not.toContain('常驻：保持简洁');
    const second = model.callsLog[1].messages;
    const secondTail = textOf(second[second.length - 1].content);
    expect(secondTail).toContain('第二问');
    expect(secondTail).toContain('常驻：保持简洁');
    expect(secondTail).not.toContain('需求：用中文回答');
    expect(systemOf(second)).toBe(systemOf(first));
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
    // 一次发送一次终态（ST3）：首轮的 finish 不下发（发射口扣下）、两轮之间过界
    // 一次；终态只在续跑轮末尾——控制端在整段发送里保持发送态，finish 恰一个
    // 且在 round-end 之后
    expect(chunks).toEqual([
      { type: 'text-delta', text: '初稿' },
      { type: 'round-end', reason: 'continuation' },
      { type: 'text-delta', text: '总结如下' },
      { type: 'finish' },
    ]);
    // 合成 user 轮位于刚落库的 assistant 回复之后；库内只有一条 user 行
    const second = model.callsLog[1].messages;
    const last = second[second.length - 1];
    // LangChain 1.x HumanMessage.getType() = 'human'（仓内先例
    // session-compact-polish.spec 同款）
    expect(last.getType()).toBe('human');
    // eslint-disable-next-line @typescript-eslint/no-base-to-string -- 断言取 LangChain MessageContent 的字符串形态（桌面 vitest 无此规则）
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
    const chunks: ChatStreamChunk[] = [];
    await runner.run({
      sessionId,
      content: '开始',
      onChunk: (chunk) => chunks.push(chunk),
    });
    expect(model.calls).toBe(STOP_HOOK_MAX_CONTINUATIONS + 1);
    expect(notices).toEqual([
      { kind: 'systemMessage', message: STOP_HOOK_LIMIT_MESSAGE, sessionId },
    ]);
    // 到限前的每一轮都以过界收口、到限那一轮才推 finish（ST3）：整条流 8 个
    // round-end 在前、终态恰一个
    expect(marksOf(chunks)).toEqual([
      ...Array.from({ length: STOP_HOOK_MAX_CONTINUATIONS }, () => {
        return 'round-end:continuation';
      }),
      'finish',
    ]);
    expect(runner.stop(sessionId)).toBe(false);
  });

  it('Stop 续跑：首轮不发 finish、发 round-end(continuation)；续跑轮末尾恰一个 finish', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['Stop']);
    let stopCalls = 0;
    const { hooks } = makeHooks({
      Stop: () => {
        stopCalls += 1;
        return stopCalls === 1
          ? says({ decision: 'block', reason: '补一段总结' })
          : OK;
      },
    });
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner([say('初稿'), say('总结如下')], hooks);
    const chunks: ChatStreamChunk[] = [];
    await runner.run({
      sessionId,
      content: '写文章',
      onChunk: (chunk) => chunks.push(chunk),
    });

    expect(model.calls).toBe(2);
    // 首轮的 finish 被发射口扣下（ST3）：控制端看到的是首轮增量 → 过界 →
    // 续跑轮增量 → 唯一的 finish；首尾之间发送态不中断
    expect(marksOf(chunks)).toEqual(['round-end:continuation', 'finish']);
    expect(chunks).toEqual([
      { type: 'text-delta', text: '初稿' },
      { type: 'round-end', reason: 'continuation' },
      { type: 'text-delta', text: '总结如下' },
      { type: 'finish' },
    ]);
    expect(runner.stop(sessionId)).toBe(false);
  });

  it('过界之后、续跑轮起跑前被停止：补推 finish——终态恰一个', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['Stop']);
    const { hooks } = makeHooks({
      Stop: () => says({ decision: 'block', reason: '补一段总结' }),
    });
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner(
      [say('初稿'), say('不该被调用')],
      hooks,
    );
    const chunks: ChatStreamChunk[] = [];
    // 「停止」落在过界之后（round-end 已到控制端、续跑轮尚未起跑）：此刻发送
    // 态仍在，「停止」必须可达——不空跑续跑轮，扣下的 finish 由回合包装层补推
    // 收场（ST4 a）
    let stopResult: boolean | undefined;
    await runner.run({
      sessionId,
      content: '写文章',
      onChunk: (chunk) => {
        chunks.push(chunk);
        if (chunk.type === 'round-end' && stopResult === undefined) {
          stopResult = runner.stop(sessionId);
        }
      },
    });

    expect(stopResult).toBe(true);
    expect(model.calls).toBe(1);
    expect(chunks).toEqual([
      { type: 'text-delta', text: '初稿' },
      { type: 'round-end', reason: 'continuation' },
      { type: 'finish' },
    ]);
    expect(runner.stop(sessionId)).toBe(false);
  });

  it('过界之后续跑轮预检抛错：补推 quiet 的 error 终态后上抛——终态恰一个', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['Stop']);
    const { hooks } = makeHooks({
      Stop: () => says({ decision: 'block', reason: '补一段总结' }),
    });
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner(
      [say('初稿'), say('不该被调用')],
      hooks,
    );
    // 续跑轮的起点才读常驻上下文（send 轮的起点早由 onTurnStart 读过）——那一刻
    // 让装配抛错 = 续跑轮的预检段逃逸（如两轮之间模型被删）
    const assemble = jest.spyOn(
      runner as unknown as { assembleContext: () => Promise<unknown> },
      'assembleContext',
    );
    jest.spyOn(hooks, 'residentContext').mockImplementation(() => {
      assemble.mockRejectedValue(new Error('NO_MODEL'));
      return undefined;
    });
    const chunks: ChatStreamChunk[] = [];
    await expect(
      runner.run({
        sessionId,
        content: '写文章',
        onChunk: (chunk) => chunks.push(chunk),
      }),
    ).rejects.toThrow('NO_MODEL');

    expect(model.calls).toBe(1);
    // 过界之后本流抛错逃逸（ST4 b）：没发起这次发送的控制端也要能收尾——补推
    // 一条带 quiet 的终态 error 再上抛（发起端另由 session.error 收尾，quiet 让
    // 它不弹第二次）；没有第二个 finish
    expect(chunks).toEqual([
      { type: 'text-delta', text: '初稿' },
      { type: 'round-end', reason: 'continuation' },
      { type: 'error', errorCode: 'UNKNOWN', message: 'NO_MODEL', quiet: true },
    ]);
    expect(runner.stop(sessionId)).toBe(false);
  });

  it('续跑轮进行中被停止：续跑轮以 finish 收场——过界一次、终态恰一个（过界后控制端全程处于发送态，停止键在续跑轮里才对用户可达）', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['Stop']);
    let stopCalls = 0;
    const { hooks, runs } = makeHooks({
      Stop: () => {
        stopCalls += 1;
        return stopCalls === 1
          ? says({ decision: 'block', reason: '补一段总结' })
          : OK;
      },
    });
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner(
      [say('初稿'), say('续跑轮的输出')],
      hooks,
    );
    // 「停止」落在续跑轮的模型调用起跑时（这一轮在飞只能从模型侧定时——
    // chat-runner.spec「压缩被停止」用例同款）：过界已到控制端、续跑轮已起跑
    let stopResult: boolean | undefined;
    model.onCall = (index) => {
      if (index === 1 && stopResult === undefined) {
        stopResult = runner.stop(sessionId);
      }
    };
    const chunks: ChatStreamChunk[] = [];
    await runner.run({
      sessionId,
      content: '写文章',
      onChunk: (chunk) => chunks.push(chunk),
    });

    expect(stopResult).toBe(true);
    expect(model.calls).toBe(2); // 续跑轮确实起跑了
    // 中止轮不评估 Stop（Stop 恰评估一次——首轮）；续跑轮的 finish 照发
    // （发射口扣留的前提是发射时未中止）：整条流过界一次、终态恰一个
    expect(runs.filter((run) => run.event === 'Stop')).toHaveLength(1);
    expect(marksOf(chunks)).toEqual(['round-end:continuation', 'finish']);
    expect(chunks.filter((chunk) => chunk.type === 'finish')).toHaveLength(1);
    expect(runner.stop(sessionId)).toBe(false);
  });

  it('审批恢复续跑 + Stop 续跑过界 + 续跑轮预检抛错：只发调用方的 APPROVAL_RESUME_FAILED——终态恰一个（裁定 P-8）', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    await seedPendingRow({
      toolCallId: 'hook-ar-1',
      sessionId,
      toolName: 'write',
      argSummary: 'write → a.txt',
    });
    writeHookConfig(['Stop']);
    let stopCalls = 0;
    const { hooks } = makeHooks({
      Stop: () => {
        stopCalls += 1;
        return stopCalls === 1
          ? says({ decision: 'block', reason: '补一段总结' })
          : OK;
      },
    });
    await approveAll(hooks, workspaceId);
    // 续跑新流的 chunk 出口（生产装配是 EventBus message.chunk）
    const continuation: ChatStreamChunk[] = [];
    const { runner, model } = makeRunner(
      [say('初稿'), say('不该被调用')],
      hooks,
      undefined,
      (_sessionId, chunk) => continuation.push(chunk),
    );
    // 续跑轮的预检段抛错（同「过界之后续跑轮预检抛错」用例的替身）
    const assemble = jest.spyOn(
      runner as unknown as { assembleContext: () => Promise<unknown> },
      'assembleContext',
    );
    jest.spyOn(hooks, 'residentContext').mockImplementation(() => {
      assemble.mockRejectedValue(new Error('NO_MODEL'));
      return undefined;
    });
    await runner.restorePendingApprovals();
    expect(runner.approve('hook-ar-1', true)).toBe(true);
    // 恢复行决议续跑是 fire-and-forget：等到调用方的失败终态到达
    await waitFor(() =>
      expect(
        continuation.some(
          (chunk) =>
            chunk.type === 'error' &&
            chunk.errorCode === 'APPROVAL_RESUME_FAILED',
        ),
      ).toBe(true),
    );

    expect(model.calls).toBe(1);
    // 这条入口的失败终态只有调用方的那一个（APPROVAL_RESUME_FAILED 是它唯一
    // 的失败提示——不经 SessionService、没有 session.error）；包装层在过界
    // 之后不再补推 quiet error（修复前是 round-end → error(quiet) → error）
    expect(marksOf(continuation)).toEqual([
      'round-end:continuation',
      'error:APPROVAL_RESUME_FAILED',
    ]);
    expect(continuation.filter((chunk) => chunk.type === 'error')).toHaveLength(
      1,
    );
    expect(
      continuation.find((chunk) => chunk.type === 'error'),
    ).not.toHaveProperty('quiet');
    expect(runner.stop(sessionId)).toBe(false);
  });

  it('审批恢复续跑 + 过界后被停止：补推 finish 收场——过界一次、终态恰一个、没有 APPROVAL_RESUME_FAILED', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    await seedPendingRow({
      toolCallId: 'hook-ar-2',
      sessionId,
      toolName: 'write',
      argSummary: 'write → a.txt',
    });
    writeHookConfig(['Stop']);
    const { hooks } = makeHooks({
      Stop: () => says({ decision: 'block', reason: '补一段总结' }),
    });
    await approveAll(hooks, workspaceId);
    // 声明与赋值分离（出口回调须前向引用 runner，而 runner 构造又依赖回调
    // ——构造序所迫，prefer-const 不适用）
    // eslint-disable-next-line prefer-const -- 声明与赋值分离：出口回调须前向引用 runner，而 runner 构造又依赖回调（构造序所迫）
    let hooked: ChatRunnerService | undefined;
    let stopResult: boolean | undefined;
    const continuation: ChatStreamChunk[] = [];
    const { runner, model } = makeRunner(
      [say('初稿'), say('不该被调用')],
      hooks,
      undefined,
      (id, chunk) => {
        continuation.push(chunk);
        // 「停止」落在过界之后（round-end 已到控制端、续跑轮尚未起跑）
        if (chunk.type === 'round-end' && stopResult === undefined) {
          stopResult = hooked?.stop(id);
        }
      },
    );
    hooked = runner;
    await runner.restorePendingApprovals();
    expect(runner.approve('hook-ar-2', true)).toBe(true);
    await waitFor(() =>
      expect(continuation.some((chunk) => chunk.type === 'finish')).toBe(true),
    );

    expect(stopResult).toBe(true);
    expect(model.calls).toBe(1);
    // 被停止由包装层补推 finish 收场（不看入口标记——ST4 a）、run 正常
    // resolve：调用方的 catch 不发 APPROVAL_RESUME_FAILED；整条流终态恰一个
    expect(marksOf(continuation)).toEqual(['round-end:continuation', 'finish']);
    expect(continuation.filter((chunk) => chunk.type === 'error')).toHaveLength(
      0,
    );
    expect(runner.stop(sessionId)).toBe(false);
  });

  it('regenerate 走到 Stop 续跑时同样——首轮无 finish、有 round-end(continuation)、末轮一个 finish', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    // 库里已有一轮问答：重新生成最后一条 assistant 行（删尾后重跑）
    await appendCompactableHistory(db, sessionId);
    writeHookConfig(['Stop']);
    let stopCalls = 0;
    const { hooks } = makeHooks({
      Stop: () => {
        stopCalls += 1;
        return stopCalls === 1
          ? says({ decision: 'block', reason: '补一段总结' })
          : OK;
      },
    });
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner([say('重写'), say('总结如下')], hooks);
    const chunks: ChatStreamChunk[] = [];
    await runner.regenerate({
      sessionId,
      onChunk: (chunk) => chunks.push(chunk),
    });

    // 入口无关（ST3）：回合包装层的每个入口都过同一套判定——重新生成也不例外
    expect(model.calls).toBe(2);
    expect(marksOf(chunks)).toEqual(['round-end:continuation', 'finish']);
    expect(runner.stop(sessionId)).toBe(false);
  });

  it('compact：摘要轮之前评估 PreCompact；回填后下一回合补发 SessionStart(source=compact)', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    await appendCompactableHistory(db, sessionId);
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

  it('恢复用的压缩轮：PreCompact 的 trigger 是 auto、指令行是自动压缩指令', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    await appendCompactableHistory(db, sessionId);
    writeHookConfig(['PreCompact', 'UserPromptSubmit', 'SessionStart', 'Stop']);
    const { hooks, runs } = makeHooks({});
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner(
      [overflowTurn(), say('这是摘要'), say('重跑后的回答')],
      hooks,
    );
    await runner.run({ sessionId, content: '继续' });

    expect(model.calls).toBe(3);
    // 恢复用的压缩轮：恰评估一次 PreCompact，trigger 是 auto（手动压缩是 manual）
    const preCompacts = runs.filter((run) => run.event === 'PreCompact');
    expect(preCompacts).toHaveLength(1);
    expect(preCompacts[0].payload).toMatchObject({ trigger: 'auto' });
    // 落库的指令行是自动压缩指令（带 [自动压缩] 前缀），紧跟用户这条消息
    const userRows = await db.prisma.messageRecord.findMany({
      where: { sessionId, role: 'user' },
      orderBy: { id: 'asc' },
      select: { blocks: true },
    });
    const lastUserTexts = userRows
      .slice(-2)
      .map(
        (row) => (JSON.parse(row.blocks) as Array<{ text: string }>)[0].text,
      );
    expect(lastUserTexts).toEqual(['继续', AUTO_COMPACT_DIRECTIVE]);
    // UserPromptSubmit 只在 send() 入口评估一次（重跑不重评）；压缩成功后的
    // 重跑轮补发 SessionStart(source=compact)
    expect(runs.filter((run) => run.event === 'UserPromptSubmit')).toHaveLength(
      1,
    );
    expect(
      runs
        .filter((run) => run.event === 'SessionStart')
        .map((run) => run.payload.source),
    ).toEqual(['resume', 'compact']);
    // 压缩轮不评估 Stop；重跑轮正常完成照常评估
    expect(runs.filter((run) => run.event === 'Stop')).toHaveLength(1);
  });

  it('重跑轮的 Stop 钩子续跑：重跑轮正常完成后评估 Stop，拦截即以 stopHook 续跑一轮、再评估放行', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    await appendCompactableHistory(db, sessionId);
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
      [overflowTurn(), say('这是摘要'), say('重跑后的回答'), say('总结如下')],
      hooks,
      transcripts,
    );
    const chunks: ChatStreamChunk[] = [];
    await runner.run({
      sessionId,
      content: '继续',
      onChunk: (chunk) => chunks.push(chunk),
    });

    // 四次模型调用：溢出、摘要轮、重跑轮、Stop 续跑轮
    expect(model.calls).toBe(4);
    // Stop 只评估给正常完成的轮次：暂挂的错误轮与压缩轮不评估；重跑轮被拦截
    // 后续跑一轮（stop_hook_active 随之为 true）、续跑轮放行
    expect(
      runs
        .filter((run) => run.event === 'Stop')
        .map((run) => run.payload.stop_hook_active),
    ).toEqual([false, true]);
    // 控制端看到的整条 chunk 流：恢复提示 → 重跑增量 → 过界 → 续跑轮增量 →
    // finish（ST3：重跑轮的 finish 由发射口扣下、续跑轮末尾才是这次发送的终态；
    // 摘要轮静默）——入口无关：首步溢出的重跑轮走到 Stop 续跑同样过界
    expect(chunks).toEqual([
      { type: 'notice', code: 'CONTEXT_OVERFLOW_RECOVERED', level: 'info' },
      { type: 'text-delta', text: '重跑后的回答' },
      { type: 'round-end', reason: 'continuation' },
      { type: 'text-delta', text: '总结如下' },
      { type: 'finish' },
    ]);
    // 续跑指令以合成 user 轮交付，不落库：user 行 = 历史两问 + 用户这一条 +
    // 自动压缩指令行
    expect(
      await db.prisma.messageRecord.count({
        where: { sessionId, role: 'user' },
      }),
    ).toBe(4);
    const kinds = parseTranscriptText(
      readFileSync(
        join(db.dataRoot, 'transcripts', `${sessionId}.jsonl`),
        'utf8',
      ),
    )
      .records.filter((record) => record.type === 'turn_start')
      .map((record) => (record as { kind: string }).kind);
    expect(kinds).toEqual(['send', 'compact', 'regenerate', 'stopHook']);
    expect(runner.stop(sessionId)).toBe(false);
  });

  it('恢复入口先看中止信号：暂挂轮收尾窗口里落下的停止 → 不跑压缩前置段（prepareCompaction 零调用）、按被停止收尾', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    await appendCompactableHistory(db, sessionId);
    // hook 门面在场 = 生产装配：暂挂轮的 Stop 评估在场，编排器收尾期间槽位仍由
    // 本流持有（门面缺席的直构在收尾时就释放，「停止」落不到本流）
    writeHookConfig([]);
    const transcripts = new SessionTranscriptService(db.prisma, {
      dataRoot: db.dataRoot,
      appVersion: 'test',
    });
    const { hooks } = makeHooks({}, { transcripts });
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner(
      [overflowTurn(), say('不该被调用')],
      hooks,
      transcripts,
    );
    const internals = runner as unknown as {
      prepareCompaction: () => Promise<unknown>;
    };
    const prepare = jest.spyOn(internals, 'prepareCompaction');
    // 暂挂轮的回合留痕落定之际（编排器 finally：首步溢出已交回、终态未推）按
    // 「停止」——恢复入口拿到的中止信号已经为真
    const projector = transcripts.turnHooks();
    // tsconfig 关闭 strictBindCallApply——bind 的结果显式标注类型（否则 any）
    const turnEnd = projector.turnEnd.bind(
      projector,
    ) as TranscriptTurnHooks['turnEnd'];
    let stopResult: boolean | undefined;
    jest.spyOn(projector, 'turnEnd').mockImplementation(async (id, input) => {
      if (stopResult === undefined) stopResult = runner.stop(id);
      await turnEnd(id, input);
    });
    const chunks: ChatStreamChunk[] = [];
    await runner.run({
      sessionId,
      content: '继续',
      onChunk: (chunk) => chunks.push(chunk),
    });

    expect(stopResult).toBe(true);
    // 压缩轮没有起跑：模型只被调用一次（溢出那次），前置段也没跑
    expect(model.calls).toBe(1);
    expect(prepare).not.toHaveBeenCalled();
    // 被停止结局：finish → 被停止提示；没有 error、没有指令行（user 行 = 历史两问
    // + 用户这一条）、没有错误行、压缩态没写
    expect(chunks).toEqual([
      { type: 'finish' },
      {
        type: 'notice',
        code: 'CONTEXT_OVERFLOW_RECOVER_STOPPED',
        level: 'warning',
      },
    ]);
    expect(
      await db.prisma.messageRecord.count({
        where: { sessionId, role: 'user' },
      }),
    ).toBe(3);
    expect(
      await db.prisma.messageRecord.count({
        where: { sessionId, role: 'assistant', error: { not: null } },
      }),
    ).toBe(0);
    expect(
      (
        await db.prisma.sessionRecord.findUniqueOrThrow({
          where: { id: sessionId },
        })
      ).summary,
    ).toBeNull();
    expect(runner.stop(sessionId)).toBe(false);
  });

  it('没有可摘要的内容的 compact 不触发 PreCompact：前置段跳过（不落指令行、不跑摘要轮）', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    // 空会话：没有可摘要的行
    writeHookConfig(['PreCompact']);
    const { hooks, runs } = makeHooks({});
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner([say('这是摘要')], hooks);
    await runner.compact({ sessionId });

    expect(runs.map((run) => run.event)).not.toContain('PreCompact');
    expect(model.calls).toBe(0);
    expect(await db.prisma.messageRecord.count({ where: { sessionId } })).toBe(
      0,
    );
  });

  it('PreCompact 评估期间被停止：不落指令行、不跑摘要轮、不回滚（没有可回滚的行）；compact 正常收尾、注册释放、可再次压缩', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    await appendCompactableHistory(db, sessionId);
    writeHookConfig(['PreCompact']);
    // 声明与赋值分离（PreCompact 回调须前向引用 runner，而 runner 构造又依赖
    // hooks——构造序所迫，prefer-const 不适用）
    // eslint-disable-next-line prefer-const -- 声明与赋值分离：PreCompact 回调须前向引用 runner，而 runner 构造又依赖 hooks（构造序所迫）
    let hooked: ChatRunnerService | undefined;
    /** 「停止」只落在第一次评估期间：第二次压缩走完整——证明注册没泄漏 */
    let stopped = false;
    const { hooks, runs } = makeHooks({
      // 「停止」落在 PreCompact 评估期间（配了 hook 时这段 await 可达超时上限）
      PreCompact: () => {
        if (!stopped) {
          stopped = true;
          hooked?.stop(sessionId);
        }
        return OK;
      },
    });
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner(
      [say('这是摘要'), say('再摘要')],
      hooks,
    );
    hooked = runner;
    const rowsBefore = await db.prisma.messageRecord.count({
      where: { sessionId },
    });
    // 指令行落库与失败回滚删行都走 message 表：被停止的压缩两者都不该发生
    const create = jest.spyOn(db.prisma.messageRecord, 'create');
    const deleteMany = jest.spyOn(db.prisma.messageRecord, 'deleteMany');
    const chunks: ChatStreamChunk[] = [];
    try {
      await runner.compact({
        sessionId,
        onChunk: (chunk) => chunks.push(chunk),
      });
      // 有计划才触发 PreCompact（确实评估了），之后按被停止收场——指令行没
      // 落、没有可回滚的行（spy 断言须在还原之前：mockRestore 清调用记录）
      expect(runs.map((run) => run.event)).toEqual(['PreCompact']);
      expect(create).not.toHaveBeenCalled();
      expect(deleteMany).not.toHaveBeenCalled();
    } finally {
      create.mockRestore();
      deleteMany.mockRestore();
    }
    expect(model.calls).toBe(0);
    expect(chunks).toEqual([]);
    expect(await db.prisma.messageRecord.count({ where: { sessionId } })).toBe(
      rowsBefore,
    );
    // 被停止不是失败：compact 正常收尾（不抛错）、注册已释放——再压一次照常
    // 走完（PreCompact 再评估、摘要轮起跑）
    expect(runner.stop(sessionId)).toBe(false);
    await runner.compact({ sessionId });
    expect(runs.map((run) => run.event)).toEqual(['PreCompact', 'PreCompact']);
    expect(model.calls).toBe(1);
  });

  it('摘要轮失败：不 noteCompact——随后的回合 SessionStart 不按 compact 补发', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    await appendCompactableHistory(db, sessionId);
    writeHookConfig(['PreCompact', 'SessionStart']);
    const { hooks, runs } = makeHooks({});
    await approveAll(hooks, workspaceId);
    // 首个脚本 = 摘要轮模型出错（错误轮，不是中止）
    const { runner } = makeRunner(
      [{ steps: [], error: new Error('SUMMARY_BROKEN') }, say('好的')],
      hooks,
    );
    await runner.compact({ sessionId });
    await runner.run({ sessionId, content: '继续' });

    expect(runs.filter((run) => run.event === 'PreCompact')).toHaveLength(1);
    const sources = runs
      .filter((run) => run.event === 'SessionStart')
      .map((run) => run.payload.source);
    // 随后的回合确实评估了 SessionStart（断言不空转），且来源不是 compact
    expect(sources.length).toBeGreaterThan(0);
    expect(sources).not.toContain('compact');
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
    // eslint-disable-next-line @typescript-eslint/no-base-to-string -- 断言取 LangChain MessageContent 的字符串形态（桌面 vitest 无此规则）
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

  it('正常完成的回合在 Stop 评估期间被停止：turn_end 仍记 completed、finish 照发、不续跑、注册释放（R104）', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['Stop']);
    const transcripts = new SessionTranscriptService(db.prisma, {
      dataRoot: db.dataRoot,
      appVersion: 'test',
    });
    // 声明与赋值分离（Stop 回调须前向引用 runner，而 runner 构造又依赖
    // hooks——构造序所迫，prefer-const 不适用）
    // eslint-disable-next-line prefer-const -- 声明与赋值分离：Stop 回调须前向引用 runner，而 runner 构造又依赖 hooks（构造序所迫）
    let hooked: ChatRunnerService | undefined;
    const { hooks } = makeHooks(
      {
        // 「停止」落在 Stop 评估期间：回合输出已完整、finish 将照发
        Stop: () => {
          hooked?.stop(sessionId);
          return says({ decision: 'block', reason: '不该续跑' });
        },
      },
      { transcripts },
    );
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner([say('完')], hooks, transcripts);
    hooked = runner;
    const chunks: ChatStreamChunk[] = [];
    await runner.run({
      sessionId,
      content: '开始',
      onChunk: (chunk) => chunks.push(chunk),
    });
    expect(model.calls).toBe(1);
    expect(chunks.filter((chunk) => chunk.type === 'finish')).toHaveLength(1);
    // ST3：评估期间被「停止」= 没有登记续跑意图——finish 照发，没有过界
    expect(marksOf(chunks)).toEqual(['finish']);
    expect(runner.stop(sessionId)).toBe(false);
    await transcripts.touch(sessionId);
    const records = parseTranscriptText(
      readFileSync(
        join(db.dataRoot, 'transcripts', `${sessionId}.jsonl`),
        'utf8',
      ),
    ).records;
    expect(
      records.filter((record) => record.type === 'turn_start'),
    ).toHaveLength(1);
    // 修复前这里读评估后的实时信号 → aborted（回合输出完整却记成中止）
    expect(
      records
        .filter((record) => record.type === 'turn_end')
        .map((record) => (record as { status: string }).status),
    ).toEqual(['completed']);
  });

  it('续跑意图登记后、收尾窗口内被停止：不续跑、注册不泄漏、可再次发送', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['Stop']);
    const transcripts = new SessionTranscriptService(db.prisma, {
      dataRoot: db.dataRoot,
      appVersion: 'test',
    });
    let stopCalls = 0;
    const { hooks } = makeHooks(
      {
        Stop: () => {
          stopCalls += 1;
          return stopCalls === 1
            ? says({ decision: 'block', reason: '继续' })
            : OK;
        },
      },
      { transcripts },
    );
    await approveAll(hooks, workspaceId);
    const { runner, model } = makeRunner(
      [say('初稿'), say('再次发送')],
      hooks,
      transcripts,
    );
    // 「停止」落在 Stop 评估之后的收尾窗口里（评估已登记续跑意图、注册留给
    // 续跑轮；回合留痕 turnEnd 排在编排器推终态之前）——编排器推终态时信号
    // 已中止：这一轮的 finish 照发、不扣留（发射口扣留的前提是发射时未中止）
    let stopResult: boolean | undefined;
    const projector = transcripts.turnHooks();
    // tsconfig 关闭 strictBindCallApply——bind 的结果显式标注类型（否则 any）
    const turnEnd = projector.turnEnd.bind(
      projector,
    ) as TranscriptTurnHooks['turnEnd'];
    jest.spyOn(projector, 'turnEnd').mockImplementation(async (id, input) => {
      if (stopResult === undefined) stopResult = runner.stop(id);
      await turnEnd(id, input);
    });
    const chunks: ChatStreamChunk[] = [];
    await runner.run({
      sessionId,
      content: '写文章',
      onChunk: (chunk) => chunks.push(chunk),
    });

    expect(stopResult).toBe(true);
    expect(model.calls).toBe(1);
    // ST3：评估后的收尾窗口里被「停止」的那一轮 finish 照发一次、没有过界
    // ——终态恰一个（发射口没扣下它，回合包装层也就不补推）
    expect(marksOf(chunks)).toEqual(['finish']);
    await transcripts.touch(sessionId);
    const records = parseTranscriptText(
      readFileSync(
        join(db.dataRoot, 'transcripts', `${sessionId}.jsonl`),
        'utf8',
      ),
    ).records;
    expect(
      records.filter((record) => record.type === 'turn_start'),
    ).toHaveLength(1);
    expect(runner.stop(sessionId)).toBe(false);
    // 泄漏的后果是再次发送永远 CONCURRENT_REQUEST——必须可再发送
    await runner.run({ sessionId, content: '再来' });
    expect(model.calls).toBe(2);
  });

  it('无人值守装配零介入：同一份已批准配置（PreToolUse + Stop）下，非流式装配的工具门禁入参没有 hooks 端口（流式装配有）；非流式公开入口跑完假执行器调用计数为 0', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['PreToolUse', 'Stop']);
    const { hooks, command } = makeHooks({});
    await approveAll(hooks, workspaceId);
    const { runner } = makeRunner([say('润色结果')], hooks);
    // assembleContext 为私有方法——经 unknown 桥接读取（断言拆离泛型调用）
    const bridge = runner as unknown as {
      assembleContext(
        sessionId: number,
        userId: number,
        streaming?: boolean,
      ): Promise<AssembledContext>;
    };
    // 非流式 = automation / 辅助面经 auxDeps() 走的入口；流式 = 聊天流（第三参）
    const unattended = await bridge.assembleContext(
      sessionId,
      COMPANION_USER_ID,
    );
    const streamed = await bridge.assembleContext(
      sessionId,
      COMPANION_USER_ID,
      true,
    );
    expect(unattended.agent.hooks).toBeUndefined();
    expect(streamed.agent.hooks).toBeDefined();

    // 非流式公开入口各跑一次：用量拆解（经 auxDeps 走非流式组装）与润色
    // （一次性补全）——门面端口缺席，hook 一次都不评估
    expect(await runner.getUsageBreakdown(sessionId)).not.toBeNull();
    await runner.polish({ workspaceId, text: '待润色', style: 'professional' });
    expect(command).not.toHaveBeenCalled();
  });

  it('压缩轮不评估 Stop：compact 走完只评估 PreCompact（trigger: manual）、事件序列里没有 Stop；同一配置下随后的普通回合评估 Stop', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    await appendCompactableHistory(db, sessionId);
    writeHookConfig(['PreCompact', 'Stop', 'SessionStart']);
    const { hooks, runs } = makeHooks({});
    await approveAll(hooks, workspaceId);
    const { runner } = makeRunner([say('这是摘要'), say('好的')], hooks);
    await runner.compact({ sessionId });

    const compactEvents = runs.map((run) => run.event);
    expect(
      compactEvents.filter((event) => event === 'PreCompact'),
    ).toHaveLength(1);
    expect(
      runs.find((run) => run.event === 'PreCompact')?.payload,
    ).toMatchObject({ trigger: 'manual' });
    expect(compactEvents).not.toContain('Stop');

    // 在场守卫：配置与批准确实生效——同一份配置下普通回合会评估 Stop
    await runner.run({ sessionId, content: '继续' });
    const runEvents = runs.slice(compactEvents.length).map((run) => run.event);
    expect(runEvents).toContain('Stop');
  });

  it('describeSendError（R79）：HOOK_PROMPT_BLOCKED 前缀码拆出 hook 理由；其余错误码照旧', () => {
    expect(
      describeSendError(new Error('HOOK_PROMPT_BLOCKED: 今晚不加班')),
    ).toEqual({ code: 'HOOK_PROMPT_BLOCKED', message: '今晚不加班' });
    expect(describeSendError(new Error('NO_MODEL')).code).toBe('NO_MODEL');
    expect(describeSendError(new Error('NO_MODEL')).message).toContain(
      '未选择模型',
    );
    expect(describeSendError(new Error('WHATEVER'))).toEqual({
      code: 'WHATEVER',
      message: '会话执行失败: WHATEVER',
    });
  });

  it('Nest 装配图：ChatCoreModule 里 ChatRunnerService 用的是图内的 HookService', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['SessionStart']);
    // 入参显式标注（类型面）：断言处 mock.calls[0][0] 须经 HookExecutionInput
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- 入参仅供 mock.calls 的类型面（桌面 vitest 无此规则）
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

  it('R79 经真实派发路径：SessionService.send → dispatchRound 的拦截以 session.error 回传 HOOK_PROMPT_BLOCKED + hook 理由；用户消息不落库、模型零调用', async () => {
    const { sessionId, workspaceId } = await seedHookSession(db, dirs);
    writeHookConfig(['UserPromptSubmit']);
    const command = jest.fn(() =>
      Promise.resolve(says({ decision: 'block', reason: '今晚不加班' })),
    );
    const model = new ScriptedChatModel([say('不该被调用')]);
    // 图 = 既有 Nest 装配图用例 + SessionModule（取 SessionService——send 的
    // 真实入口；compile() 不触发 onModuleInit，不建默认工作空间，会话由
    // seedHookSession 预置）
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [() => ({})] }),
        EventBusModule,
        ChatCoreModule,
        SessionModule,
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
    const events: ServerEvent[] = [];
    const unsubscribe = moduleRef
      .get(EventBusService)
      .subscribe((event) => events.push(event));
    try {
      await approveAll(moduleRef.get(HookService), workspaceId);
      // send 为 202 受理即返回（setImmediate 异步派发）——轮询到 session.error
      const accepted = await moduleRef
        .get(SessionService)
        .send({ sessionId, content: '写个报告' });
      expect(accepted).toEqual({ accepted: true });
      await untilTrue(() =>
        events.some((event) => event.type === 'session.error'),
      );
      const error = events.find(
        (event): event is Extract<ServerEvent, { type: 'session.error' }> =>
          event.type === 'session.error',
      );
      // code 取前缀码、message 恰为 hook 理由（不带前缀码）
      expect(error?.payload.sessionId).toBe(sessionId);
      expect(error?.payload.code).toBe('HOOK_PROMPT_BLOCKED');
      expect(error?.payload.message).toBe('今晚不加班');
      // 拦截 = 本轮不发送、不落库
      expect(
        await db.prisma.messageRecord.count({ where: { sessionId } }),
      ).toBe(0);
      expect(model.calls).toBe(0);
    } finally {
      unsubscribe();
      await moduleRef.close();
    }
  });
});
