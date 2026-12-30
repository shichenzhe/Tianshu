// A9 会话内工具批（spec 2026-10-26 §1 阶段 2/3）：POST session/compact
// （202 受理 + 异步写链——摘要轮读全量历史 → 按回合结局验收：成功才回填
// summary/compactedUpToId，中止 / 失败回滚本轮的行、失败经 notice 提示，
// 照桌面 chat.service compact 行为 golden）与 POST
// session/polish（同步一次性补全 30s 超时；模型解析回退链
// workspace 默认模型 → 首个启用 provider 的 id 最小启用模型）。
// fake model 经 CHAT_RUNNER_DEPS 注入点（session-send.spec 同款手法）。
import request from 'supertest';
import * as http from 'node:http';
import { INestApplication } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { ChatCoreModule } from 'src/core/chat-core.module';
import {
  CHAT_RUNNER_DEPS,
  ChatRunnerService,
} from 'src/core/chat-runner.service';
import type { ProviderRuntimeInfo } from 'src/core/provider/model-factory';
import { EventModule } from 'src/modules/event/event.module';
import { SessionModule } from 'src/modules/session/session.module';
import { EventBusModule } from 'src/commons/event-bus/event-bus.module';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
import type { ChatStreamChunk, ServerEvent } from '@tianshu/protocol';
import type { ChatResult } from '@langchain/core/outputs';
import type { BaseMessage } from '@langchain/core/messages';
import { createTestDb, type TestDb } from '../support/test-db';
import { createTestApp, WrappedBody } from '../support/test-app';
import { waitFor } from '../support/wait-for';
import { makeDirs, seedSession } from '../support/chat-fixture';
import {
  HangingChatModel,
  ScriptedChatModel,
} from '../helpers/scripted-chat-model';

/** polish 超时用假模型：非流式 _generate 挂起至 signal 中止后 reject
 * （真实 provider 半开连接形态——AbortSignal.timeout 触发即抛） */
class HangingGenerateModel extends ScriptedChatModel {
  override _generate(
    _messages: BaseMessage[],
    options?: { signal?: AbortSignal },
  ): Promise<ChatResult> {
    this.calls += 1;
    return new Promise<ChatResult>((_, reject) => {
      if (options?.signal?.aborted) {
        reject(new Error('aborted by timeout signal'));
        return;
      }
      options?.signal?.addEventListener(
        'abort',
        () => reject(new Error('aborted by timeout signal')),
        { once: true },
      );
    });
  }
}

describe('session/compact + session/polish (A9 会话内工具批)', () => {
  let app: INestApplication;
  let server: http.Server;
  let db: TestDb;
  let bus: EventBusService;
  /** 每用例置换的假模型（modelFactory 实时取引用） */
  let activeModel: ScriptedChatModel;
  /** modelFactory 收到的 SDK 模型标识序列（模型解析回退链断言用） */
  let factoryModelIds: string[];
  /** EventBus 全量事件序列（每用例清零重收） */
  let events: ServerEvent[];
  let unsubscribe: () => void;

  beforeAll(async () => {
    db = await createTestDb();
    activeModel = new ScriptedChatModel([]);
    const built = await createTestApp(
      db.prisma,
      [EventBusModule, SessionModule, ChatCoreModule, EventModule],
      (builder) =>
        builder.overrideProvider(CHAT_RUNNER_DEPS).useValue({
          modelFactory: (_provider: ProviderRuntimeInfo, modelId: string) => {
            factoryModelIds.push(modelId);
            return activeModel;
          },
          config: () => ({
            dataRoot: db.dataRoot,
            allowDangerousTools: false,
            deleteProtection: true,
            accessMode: 'default',
          }),
        }),
    );
    app = built.app;
    server = built.server;
    bus = app.get(EventBusService);
    events = [];
    factoryModelIds = [];
    unsubscribe = bus.subscribe((event) => events.push(event));
  }, 120_000);

  afterAll(async () => {
    unsubscribe();
    await app.close();
    await db.cleanup();
  });

  const post = (path: string, body?: Record<string, unknown>): request.Test =>
    request(server)
      .post(path)
      .send(body ?? {});

  beforeEach(() => {
    events.length = 0;
    factoryModelIds.length = 0;
  });

  describe('POST /session/compact', () => {
    /** 既有历史 + 旧压缩态：摘要轮读全量历史、旧态在成功前不动、失败 / 中止
     *  回滚到这两行——各条压缩用例的共同基线；返回旧压缩点（断言用）。
     *  绑一个带提示词的助手让 SystemMessage 在场——「摘要轮 system 不带旧摘要」
     *  的断言才有区分力（无助手提示 / 技能 / 摘要的会话不前置 SystemMessage） */
    const seedWithOldCompaction = async (
      sessionId: number,
    ): Promise<{ id: number }> => {
      await db.prisma.messageRecord.create({
        data: {
          sessionId,
          role: 'user',
          blocks: JSON.stringify([{ type: 'text', text: '问题一' }]),
        },
      });
      const oldAssistant = await db.prisma.messageRecord.create({
        data: {
          sessionId,
          role: 'assistant',
          blocks: JSON.stringify([{ type: 'text', text: '旧回答' }]),
        },
      });
      const assistant = await db.prisma.assistant.create({
        data: {
          name: `compact-assist-${sessionId}`,
          systemPrompt: '助手提示锚',
        },
      });
      await db.prisma.sessionRecord.update({
        where: { id: sessionId },
        data: {
          summary: '旧摘要',
          compactedUpToId: oldAssistant.id,
          assistantId: assistant.id,
        },
      });
      return oldAssistant;
    };

    /** 本会话经 message.chunk 事件下发过的 chunk 序列（按发生序） */
    const chunksOf = (sessionId: number): ChatStreamChunk[] =>
      events.flatMap((event) =>
        event.type === 'message.chunk' && event.payload.sessionId === sessionId
          ? [event.payload.chunk]
          : [],
      );

    const waitSessionUpdated = (sessionId: number): Promise<void> =>
      waitFor(() =>
        expect(
          events.some(
            (e) => e.type === 'session.updated' && e.payload.id === sessionId,
          ),
        ).toBe(true),
      );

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

    it('摘要轮进行中旧压缩态原样保留（原子化：摘要轮读全量历史，库里的压缩态成功前不动）', async () => {
      const { session } = await seedSession(db, makeDirs());
      const oldAssistant = await seedWithOldCompaction(session.id);
      activeModel = new HangingChatModel();

      await post('/session/compact', { sessionId: session.id }).expect(202);
      // 等摘要轮进入模型节点（指令已落库）——此刻库里的压缩态仍是旧值
      await waitFor(() => expect(activeModel.calls).toBe(1));
      const during = await db.prisma.sessionRecord.findUniqueOrThrow({
        where: { id: session.id },
      });
      expect(during.summary).toBe('旧摘要');
      expect(during.compactedUpToId).toBe(oldAssistant.id);
      // 摘要视图：模型读到压缩点之前的全量历史，system 在场（助手提示词）
      // 但不带旧摘要（LangChain 1.x HumanMessage.getType() = 'human'）
      const seen = activeModel.seenInputs[0] ?? [];
      expect(seen[0]?.getType()).toBe('system');
      expect(textOf(seen[0]?.content)).toContain('助手提示锚');
      expect(textOf(seen[0]?.content)).not.toContain('旧摘要');
      expect(
        seen.some(
          (message) =>
            message.getType() === 'human' &&
            textOf(message.content).includes('问题一'),
        ),
      ).toBe(true);
      expect(
        seen.some(
          (message) =>
            message.getType() === 'ai' &&
            textOf(message.content).includes('旧回答'),
        ),
      ).toBe(true);
      // 指令是最后一条 user 消息
      expect(seen.at(-1)?.getType()).toBe('human');
      expect(textOf(seen.at(-1)?.content)).toContain('压缩为一份简洁');

      // 收尾：中止摘要轮（中止路径的断言见下一条用例）
      await post('/session/abort', { sessionId: session.id }).expect(200);
      await waitSessionUpdated(session.id);
    }, 20000);

    it('成功路径：摘要轮回填 summary/compactedUpToId（压缩点 = 本轮 assistant 行）+ session.updated；无 notice、无 session.error', async () => {
      const { session } = await seedSession(db, makeDirs());
      await seedWithOldCompaction(session.id);
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '新摘要内容' }] },
      ]);

      const res = await post('/session/compact', {
        sessionId: session.id,
      }).expect(202);
      expect((res.body as WrappedBody<{ accepted: boolean }>).data).toEqual({
        accepted: true,
      });
      // 完成信号：enriched session.updated（写链已提交——含中止在内的
      // 正常收尾都发该事件，DB 断言在其后做，避免轮询异步断言）
      await waitSessionUpdated(session.id);

      const row = await db.prisma.sessionRecord.findUniqueOrThrow({
        where: { id: session.id },
      });
      expect(row.summary).toBe('新摘要内容');
      // 回填点 = 摘要轮 assistant 消息 id（本轮落库的那条，不是按时间猜的末条）
      const summaryMessage = await db.prisma.messageRecord.findFirstOrThrow({
        where: {
          sessionId: session.id,
          role: 'assistant',
          blocks: { contains: '新摘要内容' },
        },
      });
      expect(row.compactedUpToId).toBe(summaryMessage.id);
      // 指令轮：user 行落库（压缩指令走普通发送轮——流式可见同桌面）
      const userRows = await db.prisma.messageRecord.findMany({
        where: { sessionId: session.id, role: 'user' },
      });
      expect(userRows.some((m) => m.blocks.includes('压缩为一份简洁'))).toBe(
        true,
      );
      expect(chunksOf(session.id).at(-1)).toEqual({ type: 'finish' });
      expect(
        chunksOf(session.id).some((chunk) => chunk.type === 'notice'),
      ).toBe(false);
      expect(events.some((e) => e.type === 'session.error')).toBe(false);
    }, 20000);

    it('非压缩回合不变：压缩后的普通发送 system 带新摘要、模型历史只剩压缩点之后', async () => {
      const { session } = await seedSession(db, makeDirs());
      await seedWithOldCompaction(session.id);
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '新摘要内容' }] },
        { steps: [{ kind: 'text', delta: '答' }] },
      ]);
      await post('/session/compact', { sessionId: session.id }).expect(202);
      await waitSessionUpdated(session.id);
      events.length = 0;
      await post('/session/send', {
        sessionId: session.id,
        content: '问题二',
      }).expect(202);
      await waitSessionUpdated(session.id);

      // 两次模型调用：摘要轮、发送轮——发送轮是 model 视图
      expect(activeModel.callsLog).toHaveLength(2);
      const seen = activeModel.callsLog[1].messages;
      expect(seen[0]?.getType()).toBe('system');
      expect(textOf(seen[0]?.content)).toContain(
        '【此前对话摘要】\n新摘要内容',
      );
      expect(textOf(seen[0]?.content)).not.toContain('旧摘要');
      // 历史只剩压缩点之后：压缩点之前的原始历史与摘要轮自己的两行都不回喂
      const texts = seen.map((message) => textOf(message.content));
      expect(texts.some((t) => t.includes('问题一'))).toBe(false);
      expect(texts.some((t) => t.includes('旧回答'))).toBe(false);
      expect(texts.some((t) => t.includes('压缩为一份简洁'))).toBe(false);
      expect(seen.slice(1).map((message) => message.getType())).toEqual([
        'human',
      ]);
      expect(textOf(seen[1]?.content)).toContain('问题二');
    }, 20000);

    it('非压缩回合不变：普通发送的终态 error chunk 不带 quiet 键', async () => {
      const { session } = await seedSession(db, makeDirs());
      activeModel = new ScriptedChatModel([
        { steps: [], error: new Error('UPSTREAM_DOWN') },
      ]);

      await post('/session/send', {
        sessionId: session.id,
        content: '问题',
      }).expect(202);
      await waitSessionUpdated(session.id);

      const errors = chunksOf(session.id).filter(
        (chunk) => chunk.type === 'error',
      );
      expect(errors).toHaveLength(1);
      expect('quiet' in errors[0]).toBe(false);
      expect(Object.keys(errors[0]).sort()).toEqual([
        'errorCode',
        'message',
        'type',
      ]);
    }, 15000);

    it('中止：不回填、旧压缩态保留、本轮落的行回滚', async () => {
      const { session } = await seedSession(db, makeDirs());
      const oldAssistant = await seedWithOldCompaction(session.id);
      activeModel = new HangingChatModel();

      await post('/session/compact', { sessionId: session.id }).expect(202);
      await waitFor(() => expect(activeModel.calls).toBe(1));
      await post('/session/abort', { sessionId: session.id }).expect(200);
      await waitSessionUpdated(session.id);

      // 被停止不是失败：不回填、不提示，库里的压缩态原样是旧值
      const after = await db.prisma.sessionRecord.findUniqueOrThrow({
        where: { id: session.id },
      });
      expect(after.summary).toBe('旧摘要');
      expect(after.compactedUpToId).toBe(oldAssistant.id);
      // 本轮落的行回滚——中止轮模型挂起、没有输出，不落 assistant 行，实际
      // 回滚的只有指令 user 行：只剩基线的两行
      const remaining = await db.prisma.messageRecord.findMany({
        where: { sessionId: session.id },
        orderBy: { id: 'asc' },
        select: { role: true, blocks: true },
      });
      expect(remaining.map((m) => m.role)).toEqual(['user', 'assistant']);
      expect(remaining.some((m) => m.blocks.includes('压缩为一份简洁'))).toBe(
        false,
      );
      // 被停止的摘要轮正常收尾（finish 已推）：不补发终态 error
      expect(
        chunksOf(session.id).filter((chunk) => chunk.type === 'error'),
      ).toEqual([]);
      expect(
        chunksOf(session.id).some((chunk) => chunk.type === 'notice'),
      ).toBe(false);
      expect(events.some((e) => e.type === 'session.error')).toBe(false);
    }, 15000);

    it('模型出错：notice COMPACT_FAILED(modelError) 经 message.chunk 透传、本轮两行回滚、旧压缩态保留、无 session.error', async () => {
      const { session } = await seedSession(db, makeDirs());
      const oldAssistant = await seedWithOldCompaction(session.id);
      activeModel = new ScriptedChatModel([
        { steps: [], error: new Error('UPSTREAM_DOWN') },
      ]);

      await post('/session/compact', { sessionId: session.id }).expect(202);
      await waitSessionUpdated(session.id);

      // 摘要轮自己的终态错误带 quiet（控制端照常收尾流状态），紧随其后
      // 的 notice 说明原因
      const terminal = chunksOf(session.id).filter(
        (chunk) => chunk.type === 'error' || chunk.type === 'notice',
      );
      expect(terminal).toHaveLength(2);
      expect(terminal[0]).toMatchObject({ type: 'error', quiet: true });
      const notice = terminal[1] as { type: string } & Record<string, unknown>;
      expect(notice).toMatchObject({
        type: 'notice',
        code: 'COMPACT_FAILED',
        level: 'error',
        reason: 'modelError',
      });
      // 详情行带原始错误文本；除这五个字段外不带别的键
      expect(String(notice.detail)).toContain('UPSTREAM_DOWN');
      expect(Object.keys(notice).sort()).toEqual([
        'code',
        'detail',
        'level',
        'reason',
        'type',
      ]);
      const after = await db.prisma.sessionRecord.findUniqueOrThrow({
        where: { id: session.id },
      });
      expect(after.summary).toBe('旧摘要');
      expect(after.compactedUpToId).toBe(oldAssistant.id);
      // 本轮两行（指令 user 行 + 出错 assistant 行）回滚
      const remaining = await db.prisma.messageRecord.findMany({
        where: { sessionId: session.id },
        orderBy: { id: 'asc' },
        select: { role: true, blocks: true },
      });
      expect(remaining.map((m) => m.role)).toEqual(['user', 'assistant']);
      expect(remaining.some((m) => m.blocks.includes('压缩为一份简洁'))).toBe(
        false,
      );
      // 判定失败不是异常：compact 正常收尾，不经 session.error
      expect(events.some((e) => e.type === 'session.error')).toBe(false);
    }, 15000);

    it('编排器在摘要轮内抛错：compact 正常收尾、指令行已删、旧压缩态原样；notice COMPACT_FAILED(exception) 经 message.chunk 透传、无 session.error', async () => {
      const { session } = await seedSession(db, makeDirs());
      const oldAssistant = await seedWithOldCompaction(session.id);
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '新摘要' }] },
      ]);
      // 意外中断形态：摘要 assistant 行落库时抛错（指令 user 行照常落库）——
      // 实例 patch 私有 appendMessage 同步抛错（chat-checkpoint.spec 同款手法）
      const runner = app.get(ChatRunnerService);
      const face = runner as unknown as {
        appendMessage(message: { role: string }): Promise<number | undefined>;
      };
      // tsconfig 关闭 strictBindCallApply——bind 的结果显式标注类型（否则 any）
      const appendOriginal = face.appendMessage.bind(face) as (message: {
        role: string;
      }) => Promise<number | undefined>;
      const appendSpy = jest
        .spyOn(face, 'appendMessage')
        .mockImplementation((message) =>
          message.role === 'assistant'
            ? Promise.reject(new Error('PERSIST_FAILED'))
            : appendOriginal(message),
        );
      // 时点快照：回滚删行完成（deleteMany 兑现）后置位的同步标志 + 静默 error
      // 推出那一刻读它——控制端收到终态 error 即重拉会话状态，此刻库态必须是
      // 回滚后的（不能靠在 chunk 回调里现发查询：查询是异步的，读到什么取决于
      // 调度，不作时点证据）
      let rowsDeleted = false;
      type DeleteMany = (
        args: Prisma.MessageRecordDeleteManyArgs | undefined,
      ) => Prisma.PrismaPromise<Prisma.BatchPayload>;
      const messages = db.prisma.messageRecord as unknown as {
        deleteMany: DeleteMany;
      };
      const deleteOriginal = messages.deleteMany.bind(messages) as DeleteMany;
      const deleteSpy = jest
        .spyOn(db.prisma.messageRecord, 'deleteMany')
        .mockImplementation(((
          args: Prisma.MessageRecordDeleteManyArgs | undefined,
        ) =>
          deleteOriginal(args).then((result) => {
            rowsDeleted = true;
            return result;
          })) as DeleteMany);
      let rowsDeletedOnQuietError: boolean | undefined;
      const offTiming = bus.subscribe((event) => {
        if (
          event.type !== 'message.chunk' ||
          event.payload.sessionId !== session.id ||
          event.payload.chunk.type !== 'error'
        ) {
          return;
        }
        rowsDeletedOnQuietError = rowsDeleted;
      });
      try {
        await post('/session/compact', { sessionId: session.id }).expect(202);
        await waitSessionUpdated(session.id);
      } finally {
        appendSpy.mockRestore();
        deleteSpy.mockRestore();
        offTiming();
      }
      // 判定失败不是异常：compact 正常收尾，不经 session.error
      expect(events.some((e) => e.type === 'session.error')).toBe(false);
      const after = await db.prisma.sessionRecord.findUniqueOrThrow({
        where: { id: session.id },
      });
      expect(after.summary).toBe('旧摘要');
      expect(after.compactedUpToId).toBe(oldAssistant.id);
      // 指令行已删（assistant 行本就没落库）——只剩基线的两行
      const remaining = await db.prisma.messageRecord.findMany({
        where: { sessionId: session.id },
        orderBy: { id: 'asc' },
        select: { role: true, blocks: true },
      });
      expect(remaining.map((m) => m.role)).toEqual(['user', 'assistant']);
      expect(remaining.some((m) => m.blocks.includes('压缩为一份简洁'))).toBe(
        false,
      );
      // 时点：静默 error 推出的那一刻回滚删行已经做完（控制端收到终态 error
      // 即重拉会话状态，读到的恒是回滚后的状态）
      expect(rowsDeletedOnQuietError).toBe(true);
      // 失败经 notice 说明原因：reason exception，详情行带原始错误文本
      const notices = chunksOf(session.id).filter(
        (chunk) => chunk.type === 'notice',
      );
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({
        type: 'notice',
        code: 'COMPACT_FAILED',
        level: 'error',
        reason: 'exception',
      });
      expect(String((notices[0] as { detail?: unknown }).detail)).toContain(
        'PERSIST_FAILED',
      );
      // 异常逃逸路径编排器不推终态 chunk：runner 补发一条静默 error 收尾流态
      // （quiet——控制端不弹通用错误），且先于说明原因的 notice
      const terminal = chunksOf(session.id).filter(
        (chunk) => chunk.type === 'error' || chunk.type === 'notice',
      );
      expect(terminal).toHaveLength(2);
      expect(terminal[0]).toMatchObject({ type: 'error', quiet: true });
      expect(terminal[1]).toMatchObject({
        type: 'notice',
        code: 'COMPACT_FAILED',
      });
    }, 15000);

    it('回滚删行时点中止槽位由本流持有：收尾窗口里（终态 chunk 推送时）到达的并发流被挡在门外', async () => {
      const { session } = await seedSession(db, makeDirs());
      await seedWithOldCompaction(session.id);
      // 模型出错 → 失败判定 → 回滚删行
      activeModel = new ScriptedChatModel([
        { steps: [], error: new Error('UPSTREAM_DOWN') },
      ]);
      const runner = app.get(ChatRunnerService);
      const internals = runner as unknown as {
        aborts: Map<number, AbortController>;
      };
      // 本流的控制器：指令行落库时点读槽位（compact() 已注册、摘要轮还没起）
      let own: AbortController | undefined;
      const face = runner as unknown as {
        persistCompactDirective(sessionId: number): Promise<number | undefined>;
      };
      const persistOriginal = face.persistCompactDirective.bind(face) as (
        sessionId: number,
      ) => Promise<number | undefined>;
      const persistSpy = jest
        .spyOn(face, 'persistCompactDirective')
        .mockImplementation((sessionId) => {
          own = internals.aborts.get(sessionId);
          return persistOriginal(sessionId);
        });
      // 收尾窗口里的并发流：终态 chunk 在 onStreamEnd 之后、摘要轮返回之前
      // 推送——此刻到达的并发 run 按「槽位不在才注册」抢占槽位
      const foreign = new AbortController();
      const attempts: string[] = [];
      const offAttempt = bus.subscribe((event) => {
        if (
          event.type !== 'message.chunk' ||
          event.payload.sessionId !== session.id ||
          event.payload.chunk.type !== 'error'
        ) {
          return;
        }
        if (internals.aborts.has(session.id)) {
          attempts.push('rejected');
          return;
        }
        attempts.push('taken');
        internals.aborts.set(session.id, foreign);
      });
      // 回滚删行时点读槽位
      let slotOnRollback: unknown = '未取样';
      type DeleteMany = (
        args: Prisma.MessageRecordDeleteManyArgs | undefined,
      ) => Prisma.PrismaPromise<Prisma.BatchPayload>;
      const messages = db.prisma.messageRecord as unknown as {
        deleteMany: DeleteMany;
      };
      const deleteOriginal = messages.deleteMany.bind(messages) as DeleteMany;
      const deleteSpy = jest
        .spyOn(db.prisma.messageRecord, 'deleteMany')
        .mockImplementation((args) => {
          slotOnRollback = internals.aborts.get(session.id);
          return deleteOriginal(args);
        });
      try {
        await post('/session/compact', { sessionId: session.id }).expect(202);
        await waitSessionUpdated(session.id);
      } finally {
        offAttempt();
        persistSpy.mockRestore();
        deleteSpy.mockRestore();
      }
      expect(own).toBeInstanceOf(AbortController);
      // 修复前：终态 chunk 推送时槽位已被 onStreamEnd 释放——并发流抢占成功
      expect(attempts).toEqual(['rejected']);
      expect(slotOnRollback).toBe(own);
    }, 15000);

    it('回填抛错改判 exception：回滚、notice reason exception；摘要轮正常收尾（finish 已推），不补发第二条终态 error', async () => {
      const { session } = await seedSession(db, makeDirs());
      const oldAssistant = await seedWithOldCompaction(session.id);
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '新摘要' }] },
      ]);
      // 写 summary 抛错 → 改判 exception 交回滚（实例 patch 私有 commitCompaction）
      const runner = app.get(ChatRunnerService);
      const face = runner as unknown as {
        commitCompaction(
          sessionId: number,
          summaryText: string,
          summaryMessageId: number,
        ): Promise<void>;
      };
      const commitSpy = jest
        .spyOn(face, 'commitCompaction')
        .mockRejectedValueOnce(new Error('UPDATE_FAILED'));
      try {
        await post('/session/compact', { sessionId: session.id }).expect(202);
        await waitSessionUpdated(session.id);
      } finally {
        commitSpy.mockRestore();
      }
      const after = await db.prisma.sessionRecord.findUniqueOrThrow({
        where: { id: session.id },
      });
      expect(after.summary).toBe('旧摘要');
      expect(after.compactedUpToId).toBe(oldAssistant.id);
      const remaining = await db.prisma.messageRecord.findMany({
        where: { sessionId: session.id },
        orderBy: { id: 'asc' },
        select: { role: true, blocks: true },
      });
      expect(remaining.map((m) => m.role)).toEqual(['user', 'assistant']);
      // 补发终态 error 的判据是「回执带 error」而不是「判定是 exception」：这
      // 条路径的摘要轮正常收尾，error chunk 一条都没有，只有 notice
      expect(
        chunksOf(session.id).filter((chunk) => chunk.type === 'error'),
      ).toEqual([]);
      const notices = chunksOf(session.id).filter(
        (chunk) => chunk.type === 'notice',
      );
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({
        type: 'notice',
        code: 'COMPACT_FAILED',
        level: 'error',
        reason: 'exception',
      });
      expect(String((notices[0] as { detail?: unknown }).detail)).toContain(
        'UPDATE_FAILED',
      );
      expect(events.some((e) => e.type === 'session.error')).toBe(false);
    }, 15000);

    it('会话不存在：业务错 4040', async () => {
      const res = await post('/session/compact', { sessionId: 999999 });
      expect((res.body as WrappedBody<null>).code).toBe('4040');
    });

    it('进行中的流并发 compact：runner 并发守卫 → session.error CONCURRENT_REQUEST', async () => {
      const { session } = await seedSession(db, makeDirs());
      activeModel = new HangingChatModel();
      await post('/session/send', {
        sessionId: session.id,
        content: '挂着',
      }).expect(202);
      await waitFor(() => expect(activeModel.calls).toBe(1));
      events.length = 0;

      await post('/session/compact', { sessionId: session.id }).expect(202);
      await waitFor(() =>
        expect(
          events.some(
            (e) =>
              e.type === 'session.error' &&
              e.payload.sessionId === session.id &&
              e.payload.code === 'CONCURRENT_REQUEST',
          ),
        ).toBe(true),
      );
      await post('/session/abort', { sessionId: session.id });
    }, 15000);
  });

  describe('POST /session/polish', () => {
    it('workspace 默认模型优先：system 承载改写指令 + human 为原文，同步返回改写文本', async () => {
      const { session, model } = await seedSession(db, makeDirs());
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '润色后的文本' }] },
      ]);

      const res = await post('/session/polish', {
        workspaceId: 999999,
        text: '帮我把这段改专业点',
        style: 'professional',
      });
      // 错误空间 4040；改用真实 workspaceId 再走成功路径
      expect((res.body as WrappedBody<null>).code).toBe('4040');

      const workspace = await db.prisma.workspace.findFirstOrThrow({
        where: { defaultModelId: model.id },
      });
      factoryModelIds.length = 0;
      const ok = await post('/session/polish', {
        workspaceId: workspace.id,
        text: '帮我把这段改专业点',
        style: 'professional',
      });
      expect((ok.body as WrappedBody<{ text: string }>).data).toEqual({
        text: '润色后的文本',
      });
      // 模型解析：workspace 默认模型（SDK 模型标识透传工厂）
      expect(factoryModelIds).toEqual(['test-model']);
      // 消息形状：SystemMessage 改写指令 + HumanMessage 原文
      const messages = activeModel.seenInputs.at(-1) ?? [];
      expect(messages).toHaveLength(2);
      expect(messages[0].getType()).toBe('system');
      expect(messages[0].content as string).toContain('专业、正式');
      expect(messages[1].getType()).toBe('human');
      expect(messages[1].content).toBe('帮我把这段改专业点');
      // 不落库不建会话：消息表无新增（本会话无消息）
      expect(
        await db.prisma.messageRecord.count({
          where: { sessionId: session.id },
        }),
      ).toBe(0);
    });

    it('回退链：无默认模型 → 首个启用 provider 的 id 最小启用模型；未知 style 回退 professional', async () => {
      const { model } = await seedSession(db, makeDirs());
      // 第二个 provider（enabled 缺省 true）+ 更大 id 模型：回退链应仍取
      // id 最小的首个启用模型（model 与 provider 无 relation，两步查）
      const provider2 = await db.prisma.provider.create({
        data: {
          name: 'p2',
          type: 'openai-compatible',
          baseUrl: 'http://localhost:9/v1',
          userId: 1,
        },
      });
      await db.prisma.model.create({
        data: {
          providerId: provider2.id,
          modelId: 'other-model',
          name: '另一模型',
        },
      });
      const workspace = await db.prisma.workspace.findFirstOrThrow({
        where: { defaultModelId: model.id },
      });
      await db.prisma.workspace.update({
        where: { id: workspace.id },
        data: { defaultModelId: null },
      });
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '精简结果' }] },
      ]);

      const res = await post('/session/polish', {
        workspaceId: workspace.id,
        text: '一段很长很长的话',
        style: '不存在的风格',
      });
      expect((res.body as WrappedBody<{ text: string }>).data).toEqual({
        text: '精简结果',
      });
      expect(factoryModelIds).toEqual(['test-model']);
      // 未知 style 回退 professional 指令
      const messages = activeModel.seenInputs.at(-1) ?? [];
      expect(String((messages[0] as { content: unknown }).content)).toContain(
        '专业、正式',
      );
    });

    it('无可用模型：5000 有用文案（全部 provider 禁用）', async () => {
      const { model } = await seedSession(db, makeDirs());
      const workspace = await db.prisma.workspace.findFirstOrThrow({
        where: { defaultModelId: model.id },
      });
      await db.prisma.workspace.update({
        where: { id: workspace.id },
        data: { defaultModelId: null },
      });
      await db.prisma.provider.updateMany({
        where: { userId: 1 },
        data: { enabled: false },
      });
      const res = await post('/session/polish', {
        workspaceId: workspace.id,
        text: 'hi',
      });
      const body = res.body as WrappedBody<null>;
      expect(body.code).toBe('5000');
      expect(body.message).toContain('未配置可用模型');
    });

    it('30s 超时：AbortSignal.timeout 触发 → 5000 业务错（半开连接不永久挂起）', async () => {
      const { model } = await seedSession(db, makeDirs());
      const workspace = await db.prisma.workspace.findFirstOrThrow({
        where: { defaultModelId: model.id },
      });
      activeModel = new HangingGenerateModel([]);
      // 缩短超时窗口：真实 AbortSignal.timeout(30_000) 不可测，spy 为
      // 10ms 触发（信号语义不变——模型侧 abort 协作同真实 provider）
      const timeoutSpy = jest
        .spyOn(AbortSignal, 'timeout')
        .mockImplementation(() => {
          const controller = new AbortController();
          setTimeout(() => controller.abort(), 10);
          return controller.signal;
        });
      try {
        const res = await post('/session/polish', {
          workspaceId: workspace.id,
          text: '会挂起的文本',
        });
        expect((res.body as WrappedBody<null>).code).toBe('5000');
      } finally {
        timeoutSpy.mockRestore();
      }
    });
  });
});
