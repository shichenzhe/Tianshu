// A9 会话内工具批（spec 2026-10-26 §1 阶段 2/3）：POST session/compact
// （202 受理 + 异步写链——前置段算压缩计划 → 摘要请求轮 → 按回合结局验收：
// 成功才回填 summary/compactedUpToId/保留窗口两列，中止 / 失败回滚本轮的行、
// 失败经 notice 提示，没有可摘要的内容提示 COMPACT_NOT_NEEDED——照桌面
// chat.service compact 行为 golden）与 POST session/polish（同步一次性补全
// 30s 超时；模型解析回退链 workspace 默认模型 → 首个启用 provider 的 id 最小
// 启用模型）。fake model 经 CHAT_RUNNER_DEPS 注入点（session-send.spec 同款
// 手法）。
import request from 'supertest';
import * as http from 'node:http';
import { INestApplication } from '@nestjs/common';
import type { Prisma, MessageRecord } from '@prisma/client';
import { SUMMARY_SYSTEM_PROMPT, prepareCompaction } from '@tianshu/core';
import { ChatCoreModule } from 'src/core/chat-core.module';
import {
  CHAT_RUNNER_DEPS,
  ChatRunnerService,
} from 'src/core/chat-runner.service';
import {
  AUTO_COMPACT_DIRECTIVE,
  COMPACT_DIRECTIVE,
} from 'src/core/chat/compaction-directive';
import { HookService } from 'src/core/hooks/hook.service';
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
  type StepScript,
} from '../helpers/scripted-chat-model';

// 前置段传给共享包 prepareCompaction 的入参观测：@tianshu/core dist 的导出是
// non-configurable getter，jest.spyOn 改写报错——走工厂形态（chat-checkpoint.spec
// 同款），其余导出原样透传
jest.mock('@tianshu/core', () => {
  const actual =
    jest.requireActual<typeof import('@tianshu/core')>('@tianshu/core');
  return { ...actual, prepareCompaction: jest.fn(actual.prepareCompaction) };
});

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
    jest.mocked(prepareCompaction).mockClear();
  });

  describe('POST /session/compact', () => {
    /** 发送轮脚本模型的一轮纯文本回复（不带工具调用——一轮即一次模型调用） */
    const ANSWER_SCRIPT: StepScript[] = [
      { steps: [{ kind: 'text', delta: '答' }] },
    ];

    /** 超出保留窗口预算的正文（夹具把模型窗口放到 200000 → 保留窗口预算封顶
     *  20000 token；5 万 CJK 字符在两种计数口径下都稳超，又远低于摘要请求的
     *  预算——摘要请求里带着真实的对话正文） */
    const HUGE = '巨'.repeat(50000);

    /** 落一行消息（blocks 给块数组；error 给落库的 error 列——出错的行），
     *  返回落库行 */
    const appendRow = (
      sessionId: number,
      role: string,
      blocks: Array<Record<string, unknown>>,
      error?: string,
    ): Promise<MessageRecord> =>
      db.prisma.messageRecord.create({
        data: { sessionId, role, blocks: JSON.stringify(blocks), error },
      });

    /** 历史脚本的项：角色、正文，可选的追加块（工具调用等，接在文本之后） */
    type ScriptItem =
      [string, string] | [string, string, Array<Record<string, unknown>>];

    /** 按脚本顺序落行（id 单调递增），返回落库行（按落序） */
    const appendScript = async (
      sessionId: number,
      script: ScriptItem[],
    ): Promise<MessageRecord[]> => {
      const rows: MessageRecord[] = [];
      for (const [role, text, extra = []] of script) {
        rows.push(
          await appendRow(sessionId, role, [{ type: 'text', text }, ...extra]),
        );
      }
      return rows;
    };

    /** 把会话的模型窗口放到 200000：保留窗口预算封顶 20000 token（HUGE 稳超、
     *  短轮次稳进），摘要请求的预算宽裕到容纳 HUGE 本身 */
    const widenModelWindow = (modelId: number): Promise<unknown> =>
      db.prisma.model.update({
        where: { id: modelId },
        data: { contextWindow: 200000 },
      });

    /** 可压缩的既有态的历史脚本（六行，落序即行号）：行1–2 上一轮压缩点之前、
     *  行3–4 点之后的大轮（待摘要）、行5–6 末轮（进保留窗口） */
    const OLD_COMPACTION_SCRIPT: Array<[string, string]> = [
      ['user', '问题一'],
      ['assistant', '旧回答'],
      ['user', `早期的大问题 ${HUGE}`],
      ['assistant', '早期的大回答'],
      ['user', '近期的问'],
      ['assistant', '近期的答'],
    ];

    /** 绑一个带提示词的助手到会话（普通回合的 system 在场——保留窗口预算
     *  要扣它） */
    const bindAssistant = async (sessionId: number): Promise<void> => {
      const assistant = await db.prisma.assistant.create({
        data: {
          name: `compact-assist-${sessionId}`,
          systemPrompt: '助手提示锚',
        },
      });
      await db.prisma.sessionRecord.update({
        where: { id: sessionId },
        data: { assistantId: assistant.id },
      });
    };

    /** 可压缩的既有态（各条压缩用例的共同基线）：OLD_COMPACTION_SCRIPT 六行 +
     *  旧压缩态（摘要、压缩点 = 行2）——摘要轮由此有可摘要的内容（前置段不
     *  跳过）；库里的旧压缩态在成功前不动、失败 / 中止回滚到这六行。返回六行
     *  （按落序：压缩点 rows[1]、新窗口下界 rows[3]、新窗口上界 rows[5]） */
    const seedWithOldCompaction = async (
      sessionId: number,
      modelId: number,
    ): Promise<MessageRecord[]> => {
      await widenModelWindow(modelId);
      const rows = await appendScript(sessionId, OLD_COMPACTION_SCRIPT);
      await db.prisma.sessionRecord.update({
        where: { id: sessionId },
        data: { summary: '旧摘要', compactedUpToId: rows[1].id },
      });
      await bindAssistant(sessionId);
      return rows;
    };

    /** 大窗口下按脚本落历史（无旧压缩态）：脚本里的超大轮待摘要、短轮进窗口 */
    const seedWithWideWindow = async (
      sessionId: number,
      modelId: number,
      script: ScriptItem[],
    ): Promise<MessageRecord[]> => {
      await widenModelWindow(modelId);
      return appendScript(sessionId, script);
    };

    /** 批 1 之前失败的压缩留下的两行（按落序）：指令 user 行 + 带 error 的
     *  半截摘要 */
    const leftOfFailedCompaction = async (
      sessionId: number,
    ): Promise<MessageRecord[]> => [
      ...(await appendScript(sessionId, [['user', COMPACT_DIRECTIVE]])),
      await appendRow(
        sessionId,
        'assistant',
        [{ type: 'text', text: '半截摘要' }],
        'boom',
      ),
    ];

    /** 某会话的消息行（按 id 升序；角色与 blocks） */
    const rowsOf = (sessionId: number) =>
      db.prisma.messageRecord.findMany({
        where: { sessionId },
        orderBy: { id: 'asc' },
        select: { role: true, blocks: true },
      });

    /** 解析落库 blocks 的文本块（单 text 块即取其文本） */
    const textsOf = (blocks: string): string[] =>
      (JSON.parse(blocks) as Array<{ type: string; text?: string }>)
        .filter((block) => block.type === 'text')
        .map((block) => block.text ?? '');

    /** 会话行的压缩态四列 */
    const compactionStateOf = async (sessionId: number) => {
      const row = await db.prisma.sessionRecord.findUniqueOrThrow({
        where: { id: sessionId },
      });
      return {
        summary: row.summary,
        compactedUpToId: row.compactedUpToId,
        compactedKeptFromId: row.compactedKeptFromId,
        compactedKeptToId: row.compactedKeptToId,
      };
    };

    /** 断言：会话的消息行恰是基线六行（本轮落的指令行与摘要行已回滚） */
    const expectBaselineRows = async (sessionId: number): Promise<void> => {
      const remaining = await rowsOf(sessionId);
      expect(remaining.map((m) => m.role)).toEqual([
        'user',
        'assistant',
        'user',
        'assistant',
        'user',
        'assistant',
      ]);
      expect(remaining.some((m) => m.blocks.includes('压缩为一份简洁'))).toBe(
        false,
      );
    };

    /** 断言：库里的压缩态原样是基线的旧值（摘要、压缩点；保留窗口两列为空） */
    const expectOldState = async (
      sessionId: number,
      rows: MessageRecord[],
    ): Promise<void> => {
      expect(await compactionStateOf(sessionId)).toEqual({
        summary: '旧摘要',
        compactedUpToId: rows[1].id,
        compactedKeptFromId: null,
        compactedKeptToId: null,
      });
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

    /** messageRecord.findMany 委托方法的类型（bind 结果的显式标注用） */
    type FindMany = typeof db.prisma.messageRecord.findMany;

    /** 历史查询（chat-context-assembly 那条）的 select 签名：恰为 id / role /
     *  blocks / error 四列——同一轮里转录投影（八列或只取 id）与 hook 的
     *  lastAssistantMessage（id / blocks）也查 message 表，按它认 */
    const isHistoryQuery = (args: Prisma.MessageRecordFindManyArgs): boolean =>
      Object.keys(args.select ?? {})
        .sort()
        .join() === 'blocks,error,id,role';

    /** 「前置段期间被停止」的时点：前置段的装配读（历史查询）返回之前按
     *  「停止」——jest.spyOn 原样透传，只多调一次 runner.stop；返回还原函数 */
    const stopOnHistoryRead = (sessionId: number): (() => void) => {
      const messages = db.prisma.messageRecord;
      const original = messages.findMany.bind(messages) as FindMany;
      const runner = app.get(ChatRunnerService);
      const spy = jest
        .spyOn(messages, 'findMany')
        .mockImplementation((args: Prisma.MessageRecordFindManyArgs) => {
          if (args && isHistoryQuery(args)) {
            runner.stop(sessionId);
          }
          return original(args);
        });
      return () => spy.mockRestore();
    };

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

    it('摘要轮进行中旧压缩态原样保留（原子化：迭代式摘要请求读到旧摘要，库里的压缩态成功前不动）', async () => {
      const { session, model } = await seedSession(db, makeDirs());
      const rows = await seedWithOldCompaction(session.id, model.id);
      activeModel = new HangingChatModel();

      await post('/session/compact', { sessionId: session.id }).expect(202);
      // 等摘要轮进入模型节点——此刻库里的压缩态仍是旧值
      await waitFor(() => expect(activeModel.calls).toBe(1));
      expect(await compactionStateOf(session.id)).toEqual({
        summary: '旧摘要',
        compactedUpToId: rows[1].id,
        compactedKeptFromId: null,
        compactedKeptToId: null,
      });
      // 迭代式摘要请求（CH9）：system 固定为摘要提示词（不带助手提示、不带
      // 「此前对话摘要」段），旧摘要经 <previous-summary> 进唯一的一条 user 消息
      // （LangChain 1.x HumanMessage.getType() = 'human'）
      const seen = activeModel.seenInputs[0] ?? [];
      expect(seen.map((message) => message.getType())).toEqual([
        'system',
        'human',
      ]);
      expect(textOf(seen[0]?.content)).toBe(SUMMARY_SYSTEM_PROMPT);
      expect(textOf(seen[1]?.content)).toContain(
        '<previous-summary>\n旧摘要\n</previous-summary>',
      );

      // 收尾：中止摘要轮（中止路径的断言见下一条用例）
      await post('/session/abort', { sessionId: session.id }).expect(200);
      await waitSessionUpdated(session.id);
    }, 20000);

    it('没有可摘要的内容：不落指令行、不跑摘要轮、message.chunk 里有 COMPACT_NOT_NEEDED、压缩态不动、不触发 PreCompact', async () => {
      const { session } = await seedSession(db, makeDirs());
      // 旧压缩态（压缩点 = 答1）+ 点之后三轮短对话：全都进得了保留窗口预算
      // （seedSession 模型窗口 8192 → 约 2000 token）——没有可摘要的行
      const rows = await appendScript(session.id, [
        ['user', '问1'],
        ['assistant', '答1'],
        ['user', '问2'],
        ['assistant', '答2'],
        ['user', '问3'],
        ['assistant', '答3'],
        ['user', '问4'],
        ['assistant', '答4'],
      ]);
      await db.prisma.sessionRecord.update({
        where: { id: session.id },
        data: { summary: '旧摘要', compactedUpToId: rows[1].id },
      });
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '摘要内容' }] },
      ]);
      const preCompact = jest.spyOn(app.get(HookService), 'preCompact');
      try {
        await post('/session/compact', { sessionId: session.id }).expect(202);
        await waitSessionUpdated(session.id);
        expect(preCompact).not.toHaveBeenCalled();
      } finally {
        preCompact.mockRestore();
      }
      expect(activeModel.calls).toBe(0);
      // 跳过不是失败：恰一条 info 提示，没有 COMPACT_FAILED、没有 session.error
      expect(chunksOf(session.id)).toEqual([
        { type: 'notice', code: 'COMPACT_NOT_NEEDED', level: 'info' },
      ]);
      expect(events.some((e) => e.type === 'session.error')).toBe(false);
      // 不落指令行、压缩态不动
      const remaining = await rowsOf(session.id);
      expect(remaining).toHaveLength(8);
      expect(remaining.some((m) => m.blocks.includes('压缩为一份简洁'))).toBe(
        false,
      );
      expect(await compactionStateOf(session.id)).toEqual({
        summary: '旧摘要',
        compactedUpToId: rows[1].id,
        compactedKeptFromId: null,
        compactedKeptToId: null,
      });
    }, 15000);

    it('前置段期间被停止：不落指令行、不触发 PreCompact、不跑摘要轮；不发任何 chunk、压缩态不变、槽位已释放', async () => {
      const { session, model } = await seedSession(db, makeDirs());
      const rows = await seedWithOldCompaction(session.id, model.id);
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '摘要内容' }] },
      ]);
      const preCompact = jest.spyOn(app.get(HookService), 'preCompact');
      const restore = stopOnHistoryRead(session.id);
      try {
        await post('/session/compact', { sessionId: session.id }).expect(202);
        await waitSessionUpdated(session.id);
        // 没为一次不会发生的压缩发信号（spy 断言须在还原之前）
        expect(preCompact).not.toHaveBeenCalled();
      } finally {
        restore();
        preCompact.mockRestore();
      }
      expect(activeModel.calls).toBe(0);
      // 被停止不是失败也不是「不需要压缩」：一条 chunk 都不发
      expect(chunksOf(session.id)).toEqual([]);
      expect(events.some((e) => e.type === 'session.error')).toBe(false);
      await expectOldState(session.id, rows);
      await expectBaselineRows(session.id);
      // compact() 正常收尾、槽位已释放（没有进行中的流）
      expect(app.get(ChatRunnerService).stop(session.id)).toBe(false);
    }, 15000);

    it('前置段期间被停止且没有可摘要的内容：中止复核在跳过判定之前——不按跳过结算，不发 COMPACT_NOT_NEEDED', async () => {
      const { session } = await seedSession(db, makeDirs());
      // 没压过的短会话（两轮短对话全进得了保留窗口）——计划是「没有可摘要的
      // 内容」；「停止」落在前置段装配期间
      await appendScript(session.id, [
        ['user', '问1'],
        ['assistant', '答1'],
        ['user', '问2'],
        ['assistant', '答2'],
      ]);
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '摘要内容' }] },
      ]);
      const restore = stopOnHistoryRead(session.id);
      try {
        await post('/session/compact', { sessionId: session.id }).expect(202);
        await waitSessionUpdated(session.id);
      } finally {
        restore();
      }
      expect(activeModel.calls).toBe(0);
      // 被停止的流不提示「不需要压缩」（跳过按成功结算——不该发生在被停止的
      // 流上）
      expect(chunksOf(session.id)).toEqual([]);
      expect(events.some((e) => e.type === 'session.error')).toBe(false);
      const remaining = await rowsOf(session.id);
      expect(remaining.map((m) => m.role)).toEqual([
        'user',
        'assistant',
        'user',
        'assistant',
      ]);
      expect(await compactionStateOf(session.id)).toEqual({
        summary: null,
        compactedUpToId: null,
        compactedKeptFromId: null,
        compactedKeptToId: null,
      });
      expect(app.get(ChatRunnerService).stop(session.id)).toBe(false);
    }, 15000);

    it('没有可摘要的内容（没压过的短会话：全部进得了保留窗口）：同样跳过——恰一条 COMPACT_NOT_NEEDED、不落指令行、不触发 PreCompact', async () => {
      const { session } = await seedSession(db, makeDirs());
      // 没压过 + 两轮短对话：首次压缩的保留窗口起点是空（上一轮压缩点不存在）
      // ——没有可摘要的行
      await appendScript(session.id, [
        ['user', '问1'],
        ['assistant', '答1'],
        ['user', '问2'],
        ['assistant', '答2'],
      ]);
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '摘要内容' }] },
      ]);
      const preCompact = jest.spyOn(app.get(HookService), 'preCompact');
      try {
        await post('/session/compact', { sessionId: session.id }).expect(202);
        await waitSessionUpdated(session.id);
        expect(preCompact).not.toHaveBeenCalled();
      } finally {
        preCompact.mockRestore();
      }
      expect(activeModel.calls).toBe(0);
      expect(chunksOf(session.id)).toEqual([
        { type: 'notice', code: 'COMPACT_NOT_NEEDED', level: 'info' },
      ]);
      expect(events.some((e) => e.type === 'session.error')).toBe(false);
      const remaining = await rowsOf(session.id);
      expect(remaining.map((m) => m.role)).toEqual([
        'user',
        'assistant',
        'user',
        'assistant',
      ]);
      expect(await compactionStateOf(session.id)).toEqual({
        summary: null,
        compactedUpToId: null,
        compactedKeptFromId: null,
        compactedKeptToId: null,
      });
    }, 15000);

    it('未配模型的会话压缩：session.error 且码是 NO_MODEL，不落指令行、不触发 PreCompact、无失败提示', async () => {
      const { session, model } = await seedSession(db, makeDirs());
      await appendScript(session.id, [
        ['user', '问'],
        ['assistant', '答'],
      ]);
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '摘要内容' }] },
      ]);
      // 未配模型：会话与工作空间都没选模型，且没有启用的 provider（模型解析的
      // 回退链也落空）。工作空间默认模型按会话原选的模型清（seedSession 给的
      // model——不拿游离的会话对象当筛选值）；各 provider 的启用态先存原值，
      // 用例后逐条恢复（不把原本禁用的翻成启用），不影响后续用例的模型解析
      await db.prisma.sessionRecord.update({
        where: { id: session.id },
        data: { currentModelId: null },
      });
      await db.prisma.workspace.updateMany({
        where: { defaultModelId: model.id },
        data: { defaultModelId: null },
      });
      const providersBefore = await db.prisma.provider.findMany({
        where: { userId: 1 },
        select: { id: true, enabled: true },
      });
      await db.prisma.provider.updateMany({
        where: { userId: 1 },
        data: { enabled: false },
      });
      const preCompact = jest.spyOn(app.get(HookService), 'preCompact');
      try {
        await post('/session/compact', { sessionId: session.id }).expect(202);
        await waitFor(() =>
          expect(
            events.some(
              (e) =>
                e.type === 'session.error' &&
                e.payload.sessionId === session.id,
            ),
          ).toBe(true),
        );
        // 前置段装配就抛错：有计划才触发 PreCompact（spy 断言须在还原之前）
        expect(preCompact).not.toHaveBeenCalled();
      } finally {
        preCompact.mockRestore();
        for (const provider of providersBefore) {
          await db.prisma.provider.update({
            where: { id: provider.id },
            data: { enabled: provider.enabled },
          });
        }
      }
      // 业务码由前置段的装配报出（不是摘要轮编排器抛错的 exception 判定）
      const errorCodes = events.flatMap((e) =>
        e.type === 'session.error' && e.payload.sessionId === session.id
          ? [e.payload.code]
          : [],
      );
      expect(errorCodes).toEqual(['NO_MODEL']);
      expect(activeModel.calls).toBe(0);
      expect(chunksOf(session.id)).toEqual([]);
      // 不落指令行
      const remaining = await rowsOf(session.id);
      expect(remaining.map((m) => m.role)).toEqual(['user', 'assistant']);
    }, 15000);

    it('成功路径：摘要轮回填 summary/compactedUpToId（压缩点 = 本轮 assistant 行）+ session.updated；无 notice、无 session.error', async () => {
      const { session, model } = await seedSession(db, makeDirs());
      await seedWithOldCompaction(session.id, model.id);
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
      // 落库的指令 user 行文案不变（压缩指令仍走一次流式可见的发送轮——同桌面）
      const userRows = await db.prisma.messageRecord.findMany({
        where: { sessionId: session.id, role: 'user' },
      });
      expect(userRows.map((m) => textsOf(m.blocks))).toContainEqual([
        COMPACT_DIRECTIVE,
      ]);
      expect(chunksOf(session.id).at(-1)).toEqual({ type: 'finish' });
      expect(
        chunksOf(session.id).some((chunk) => chunk.type === 'notice'),
      ).toBe(false);
      expect(events.some((e) => e.type === 'session.error')).toBe(false);

      // 压缩之后没有新消息再压一次：上一次压缩点之后没有可摘要的行——跳过，
      // 恰一条 COMPACT_NOT_NEEDED、模型零调用、行数与压缩态不变
      events.length = 0;
      const stateAfterCompact = await compactionStateOf(session.id);
      const rowsAfterCompact = await rowsOf(session.id);
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '不该被调用' }] },
      ]);
      await post('/session/compact', { sessionId: session.id }).expect(202);
      await waitSessionUpdated(session.id);
      expect(activeModel.calls).toBe(0);
      expect(chunksOf(session.id)).toEqual([
        { type: 'notice', code: 'COMPACT_NOT_NEEDED', level: 'info' },
      ]);
      expect(events.some((e) => e.type === 'session.error')).toBe(false);
      expect(await rowsOf(session.id)).toEqual(rowsAfterCompact);
      expect(await compactionStateOf(session.id)).toEqual(stateAfterCompact);
    }, 20000);

    it('成功：模型收到的是摘要请求——系统提示词固定、一条 user 消息含 <conversation>、工具集为空；落库的指令行文案不变', async () => {
      const { session, model } = await seedSession(db, makeDirs());
      await seedWithWideWindow(session.id, model.id, [
        ['user', `早期的大问题 ${HUGE}`],
        ['assistant', '早期的大回答'],
        ['user', '近期的问'],
        ['assistant', '近期的答'],
      ]);
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '摘要内容' }] },
      ]);

      await post('/session/compact', { sessionId: session.id }).expect(202);
      await waitSessionUpdated(session.id);

      // 首次摘要请求（CH9）：system 是共享包的固定提示词；历史只有一条 user
      // 消息——文本化对话进 <conversation>，发给模型的指令是另一套（落库的
      // 指令原文不出现在请求里）；不带工具
      const call = activeModel.callsLog[0];
      expect(call.messages.map((m) => m.getType())).toEqual([
        'system',
        'human',
      ]);
      expect(textOf(call.messages[0].content)).toBe(SUMMARY_SYSTEM_PROMPT);
      const userText = textOf(call.messages[1].content);
      expect(userText).toContain('<conversation>');
      expect(userText).toContain('早期的大问题');
      expect(userText).toContain('整理成一份上下文摘要');
      expect(userText).not.toContain(COMPACT_DIRECTIVE);
      expect(call.toolNames).toEqual([]);
      // 落库的指令 user 行文案仍是 COMPACT_DIRECTIVE
      const userRows = await db.prisma.messageRecord.findMany({
        where: { sessionId: session.id, role: 'user' },
      });
      expect(userRows.map((m) => textsOf(m.blocks))).toEqual([
        [`早期的大问题 ${HUGE}`],
        ['近期的问'],
        [COMPACT_DIRECTIVE],
      ]);
    }, 20000);

    it('前置段把生效模型与当前时间传给共享包：摘要预算按该族校准、摘要请求带时间行（在指令之前）', async () => {
      const { session, model } = await seedSession(db, makeDirs());
      await seedWithOldCompaction(session.id, model.id);
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '新摘要' }] },
      ]);

      await post('/session/compact', { sessionId: session.id }).expect(202);
      await waitSessionUpdated(session.id);

      // 校准引用 = 生效模型的 providerType / modelName（与发送路径的模型族键
      // 同取法）；当前时间随请求现取
      expect(jest.mocked(prepareCompaction)).toHaveBeenCalledWith(
        expect.objectContaining({
          calibration: {
            providerType: 'openai-compatible',
            modelName: 'test-model',
          },
          now: expect.any(Date) as Date,
        }),
      );
      // 时间行确实进了摘要请求：版式是 <previous-summary>、<conversation>、
      // 时间行、更新摘要的指令——时间行在指令之前（模型没有时钟，摘要要知道
      // 今天几号）
      const userText = textOf(activeModel.callsLog[0].messages[1].content);
      const timeAt = userText.indexOf('当前时间：');
      expect(timeAt).toBeGreaterThan(userText.indexOf('</conversation>'));
      expect(timeAt).toBeLessThan(userText.indexOf('请把新信息并入'));
    }, 20000);

    it('历史里的旧压缩指令行（批 1 之前失败留下的）：不进摘要请求、不落在保留窗口里', async () => {
      const { session, model } = await seedSession(db, makeDirs());
      await widenModelWindow(model.id);
      // 八行：问 / 答、指令行 + 带 error 的半截摘要、一轮超大（超出保留窗口
      // 预算——它之前的行待摘要）、末轮短（进窗口）
      const rows = [
        ...(await appendScript(session.id, [
          ['user', '问1'],
          ['assistant', '答1'],
        ])),
        ...(await leftOfFailedCompaction(session.id)),
        ...(await appendScript(session.id, [
          ['user', `早期的大问题 ${HUGE}`],
          ['assistant', '答2'],
          ['user', '问3'],
          ['assistant', '答3'],
        ])),
      ];
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '摘要内容' }] },
      ]);

      await post('/session/compact', { sessionId: session.id }).expect(202);
      await waitSessionUpdated(session.id);

      const userText = textOf(activeModel.callsLog[0].messages[1].content);
      expect(userText).toContain('问1');
      expect(userText).not.toContain(COMPACT_DIRECTIVE);
      expect(userText).not.toContain('半截摘要');
      // 保留窗口 (答2, 答3]：指令行与半截摘要在窗口之外——窗口两端按剔除后
      // 的行推算
      expect(await compactionStateOf(session.id)).toMatchObject({
        compactedKeptFromId: rows[5].id,
        compactedKeptToId: rows[7].id,
      });
    }, 20000);

    it('成功：压缩态带保留窗口（末轮原文 (大答, 末答] 留在模型历史）；摘要正文尾部带文件清单', async () => {
      const { session, model } = await seedSession(db, makeDirs());
      // 首轮带 read / write 工具调用（工具结果超窗）——待摘要；末轮短——进
      // 保留窗口
      const rows = await seedWithWideWindow(session.id, model.id, [
        ['user', '帮我改 b.ts'],
        [
          'assistant',
          '先读',
          [
            {
              type: 'tool_call',
              toolCallId: 't1',
              toolName: 'read',
              args: { path: 'src/a.ts' },
              state: 'done',
              output: '源码'.repeat(30000),
            },
            {
              type: 'tool_call',
              toolCallId: 't2',
              toolName: 'write',
              args: { path: 'src/b.ts' },
              state: 'done',
            },
          ],
        ],
        ['user', '继续'],
        ['assistant', '改好了'],
      ]);
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '摘要内容' }] },
      ]);

      await post('/session/compact', { sessionId: session.id }).expect(202);
      await waitSessionUpdated(session.id);

      const summaryMessage = await db.prisma.messageRecord.findFirstOrThrow({
        where: {
          sessionId: session.id,
          role: 'assistant',
          blocks: { contains: '摘要内容' },
        },
      });
      // 一次写入四列：摘要正文（文件清单取自全部工具调用块，追加在正文之后）、
      // 压缩点、保留窗口 (大答, 末答]
      expect(await compactionStateOf(session.id)).toEqual({
        summary:
          '摘要内容\n\n<read-files>\nsrc/a.ts\n</read-files>\n\n<modified-files>\nsrc/b.ts\n</modified-files>',
        compactedUpToId: summaryMessage.id,
        compactedKeptFromId: rows[1].id,
        compactedKeptToId: rows[3].id,
      });
    }, 20000);

    it('再压缩（迭代式）：请求含 <previous-summary>；待摘要不含上一次压缩点之前的原始历史；新窗口下界落在上一次压缩点上', async () => {
      const { session, model } = await seedSession(db, makeDirs());
      // 行1–8 文本带「行N」标记：上一次压缩点 = 行6、保留窗口 (行4, 行5]；点
      // 之后只有一轮（行7、行8）且进得了新窗口——待摘要 = 上一次的保留窗口（行5）
      const rows = await seedWithWideWindow(
        session.id,
        model.id,
        Array.from({ length: 8 }, (_, i): [string, string] => [
          i % 2 === 0 ? 'user' : 'assistant',
          `行${i + 1}`,
        ]),
      );
      await db.prisma.sessionRecord.update({
        where: { id: session.id },
        data: {
          summary: '旧摘要',
          compactedUpToId: rows[5].id,
          compactedKeptFromId: rows[3].id,
          compactedKeptToId: rows[4].id,
        },
      });
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '新摘要' }] },
      ]);

      await post('/session/compact', { sessionId: session.id }).expect(202);
      await waitSessionUpdated(session.id);

      const userText = textOf(activeModel.callsLog[0].messages[1].content);
      expect(
        userText.startsWith('<previous-summary>\n旧摘要\n</previous-summary>'),
      ).toBe(true);
      expect(userText).toContain('<conversation>');
      expect(userText).toContain('行5');
      // 压缩点之前的原始历史（行1–4）与点之后的保留窗口（行6–8）都不进摘要
      for (const n of [1, 2, 3, 4, 6, 7, 8]) {
        expect(userText).not.toContain(`行${n}`);
      }
      const summaryMessage = await db.prisma.messageRecord.findFirstOrThrow({
        where: {
          sessionId: session.id,
          role: 'assistant',
          blocks: { contains: '新摘要' },
        },
      });
      expect(await compactionStateOf(session.id)).toEqual({
        summary: '新摘要',
        compactedUpToId: summaryMessage.id,
        compactedKeptFromId: rows[5].id,
        compactedKeptToId: rows[7].id,
      });
    }, 20000);

    it('非压缩回合不变：压缩后的普通发送 system 带新摘要、模型历史 = 保留窗口 ∪ 压缩点之后', async () => {
      const { session, model } = await seedSession(db, makeDirs());
      await seedWithOldCompaction(session.id, model.id);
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
      // 历史只剩保留窗口（近期的问 / 答）与压缩点之后：更早的原始历史与摘要轮
      // 自己的两行都不回喂
      const texts = seen.map((message) => textOf(message.content));
      expect(texts.some((t) => t.includes('问题一'))).toBe(false);
      expect(texts.some((t) => t.includes('旧回答'))).toBe(false);
      expect(texts.some((t) => t.includes('早期的大'))).toBe(false);
      expect(texts.some((t) => t.includes('压缩为一份简洁'))).toBe(false);
      expect(seen.slice(1).map((message) => message.getType())).toEqual([
        'human',
        'ai',
        'human',
      ]);
      expect(textOf(seen[1]?.content)).toContain('近期的问');
      expect(textOf(seen[2]?.content)).toContain('近期的答');
      expect(textOf(seen[3]?.content)).toContain('问题二');
    }, 20000);

    it('模型历史带保留窗口：压缩点之前的保留窗口里的消息也回到历史', async () => {
      const { session } = await seedSession(db, makeDirs());
      // 压缩态夹具（两列直接写会话行）：窗口之前的原始历史两行、保留窗口
      // 两行、压缩指令行与摘要行（摘要行 = 压缩点）——按序落行让 id 单调
      const rows = await appendScript(session.id, [
        ['user', '窗口之前的问'],
        ['assistant', '窗口之前的答'],
        ['user', '保留窗口的问'],
        ['assistant', '保留窗口的答'],
        ['user', '压缩指令'],
        ['assistant', '摘要行'],
      ]);
      await db.prisma.sessionRecord.update({
        where: { id: session.id },
        data: {
          summary: '摘要',
          compactedUpToId: rows[5].id, // 摘要行
          compactedKeptFromId: rows[1].id, // 窗口之前的答（开区间下界）
          compactedKeptToId: rows[3].id, // 保留窗口的答
        },
      });
      activeModel = new ScriptedChatModel(ANSWER_SCRIPT);

      await post('/session/send', {
        sessionId: session.id,
        content: '新问题',
      }).expect(202);
      await waitSessionUpdated(session.id);

      // 范围 (窗口之前的答, 保留窗口的答] ∪ (摘要行, ∞)：保留窗口两行回到
      // 历史；窗口之前只剩摘要；压缩指令与摘要行不回喂
      expect(activeModel.callsLog).toHaveLength(1);
      const seen = activeModel.callsLog[0].messages;
      const systemTexts = seen
        .filter((message) => message.getType() === 'system')
        .map((message) => textOf(message.content));
      expect(
        systemTexts.some((t) => t.includes('【此前对话摘要】\n摘要')),
      ).toBe(true);
      const dialog = seen.filter((message) => message.getType() !== 'system');
      expect(dialog.map((message) => message.getType())).toEqual([
        'human',
        'ai',
        'human',
      ]);
      expect(dialog.map((message) => textOf(message.content))).toEqual([
        expect.stringContaining('保留窗口的问'),
        expect.stringContaining('保留窗口的答'),
        expect.stringContaining('新问题'),
      ]);
      const texts = seen.map((message) => textOf(message.content));
      expect(texts.some((t) => t.includes('窗口之前'))).toBe(false);
      expect(texts.some((t) => t.includes('压缩指令'))).toBe(false);
      expect(texts.some((t) => t.includes('摘要行'))).toBe(false);
    }, 15000);

    describe('模型历史的保留窗口读取范围（CH11）', () => {
      /** 两次压缩后的历史脚本（落序即行号，文本带「行N」标记供断言）：行1–4
       *  上一轮压缩点之前的历史、行5 上一轮指令、行6 上一轮摘要（= 上一次压缩
       *  点）、行7–8 之后的问答、行9 本轮指令、行10 本轮摘要（= 压缩点）、行11–12
       *  压缩点之后的问答；本轮发送的 user 行是行13 */
      const TWICE_COMPACTED_SCRIPT: Array<[string, string]> = [
        ['user', '行1 更早的问'],
        ['assistant', '行2 更早的答'],
        ['user', '行3 上一轮窗口之前的问'],
        ['assistant', '行4 上一轮窗口之前的答'],
        ['user', '行5 上一轮指令'],
        ['assistant', '行6 上一轮摘要'],
        ['user', '行7 保留窗口的问'],
        ['assistant', '行8 保留窗口的答'],
        ['user', '行9 本轮指令'],
        ['assistant', '行10 本轮摘要'],
        ['user', '行11 压缩点之后的问'],
        ['assistant', '行12 压缩点之后的答'],
      ];
      const NEW_MESSAGE = '行13 新问题';
      /** 保留窗口两列的行号（null = 不带该列） */
      type KeptWindow = { from: number | null; to: number | null };
      /** 夹具返回面：会话 id + 行号 → 落库 id 的映射 */
      type SeededSession = {
        sessionId: number;
        idAt: (position: number) => number;
      };

      /** 夹具：按脚本落十二行，会话行写摘要 + 压缩点（= 行10）+ 保留窗口两列
       *  （用例给行号，null = 不带）；落库 id 是全库自增，经 idAt 映射 */
      const seedTwiceCompacted = async (
        kept: KeptWindow,
      ): Promise<SeededSession> => {
        const { session } = await seedSession(db, makeDirs());
        const rows = await appendScript(session.id, TWICE_COMPACTED_SCRIPT);
        const idAt = (position: number): number => rows[position - 1].id;
        await db.prisma.sessionRecord.update({
          where: { id: session.id },
          data: {
            summary: '摘要正文',
            compactedUpToId: idAt(10),
            compactedKeptFromId: kept.from == null ? null : idAt(kept.from),
            compactedKeptToId: kept.to == null ? null : idAt(kept.to),
          },
        });
        return { sessionId: session.id, idAt };
      };

      /** 捕获历史查询推到 messageRecord.findMany 的 where：jest.spyOn 原样透传
       *  只记参数；restore 还原。bind 的结果显式标注类型——tsconfig 关闭
       *  strictBindCallApply，否则它是 any */
      const captureHistoryWheres = (): {
        wheres: () => Array<Prisma.MessageRecordWhereInput | undefined>;
        restore: () => void;
      } => {
        const captured: Array<Prisma.MessageRecordWhereInput | undefined> = [];
        const messages = db.prisma.messageRecord;
        const original = messages.findMany.bind(messages) as FindMany;
        const spy = jest
          .spyOn(messages, 'findMany')
          .mockImplementation(
            (args: Prisma.MessageRecordFindManyArgs | undefined) => {
              if (args && isHistoryQuery(args)) {
                captured.push(args.where);
              }
              return original(args);
            },
          );
        return { wheres: () => captured, restore: () => spy.mockRestore() };
      };

      type SentRound = {
        seen: BaseMessage[];
        wheres: Array<Prisma.MessageRecordWhereInput | undefined>;
      };

      /** 发送一轮并等收尾：返回模型收到的消息与历史查询推到 findMany 的 where */
      const sendAndCapture = async (
        sessionId: number,
        content: string,
      ): Promise<SentRound> => {
        activeModel = new ScriptedChatModel(ANSWER_SCRIPT);
        const captured = captureHistoryWheres();
        try {
          await post('/session/send', { sessionId, content }).expect(202);
          await waitSessionUpdated(sessionId);
        } finally {
          captured.restore();
        }
        return {
          seen: activeModel.callsLog[0].messages,
          wheres: captured.wheres(),
        };
      };

      /** 模型收到的对话消息（system 除外）里的「行N」标记，按出现序——回喂历史
       *  的 id 面（时间行只加在最后一条 user 行头部，不含「行」字） */
      const fedRows = (seen: BaseMessage[]): string[] =>
        seen
          .filter((message) => message.getType() !== 'system')
          .flatMap((message) =>
            [...textOf(message.content).matchAll(/行(\d+)/g)].map(
              (match) => `行${match[1]}`,
            ),
          );

      it('再压缩：窗口下界落在上一次压缩点上——上一轮的指令行与摘要行不回到模型历史', async () => {
        // 窗口 (行6, 行8] ∪ (行10, ∞)：行7、行8 与压缩点之后的行回到历史；
        // 上一轮的指令与摘要（行5、行6）在窗口下界之下、本轮的指令与摘要（行9、
        // 行10）在窗口上界之上——都不回喂
        const { sessionId, idAt } = await seedTwiceCompacted({
          from: 6,
          to: 8,
        });
        const { seen, wheres } = await sendAndCapture(sessionId, NEW_MESSAGE);
        expect(fedRows(seen)).toEqual(['行7', '行8', '行11', '行12', '行13']);
        // 读取范围下推到 SQL：压缩点之后 ∪ 保留窗口，两个分支
        expect(wheres).toEqual([
          {
            sessionId,
            OR: [
              { id: { gt: idAt(10) } },
              { id: { gt: idAt(6), lte: idAt(8) } },
            ],
          },
        ]);
      }, 15000);

      it.each<[string, number | null, number | null]>([
        ['compactedKeptFromId 为空（存量会话）', null, 8],
        ['compactedKeptToId 为空（存量会话）', 6, null],
        ['窗口上界落在压缩点上', 6, 10],
        ['窗口上界越过压缩点', 6, 11],
        ['窗口为空区间', 8, 8],
        ['窗口两端倒置', 8, 7],
      ])(
        '窗口不生效、按旧行为读——%s：只回喂压缩点之后，where 是旧的顶层 id 区间',
        async (_case, from, to) => {
          const { sessionId, idAt } = await seedTwiceCompacted({ from, to });
          const { seen, wheres } = await sendAndCapture(sessionId, NEW_MESSAGE);
          // 宁可不带窗口，也不把指令行与摘要行（行9、行10）带回模型历史
          expect(fedRows(seen)).toEqual(['行11', '行12', '行13']);
          // 与改动前逐字相同：恰一次历史查询、顶层 id 区间、没有 OR
          expect(wheres).toEqual([{ sessionId, id: { gt: idAt(10) } }]);
        },
        15000,
      );

      it('保留窗口里的旧压缩指令行不回喂（读取侧兜底）：紧贴窗口下界的（跨骑）与夹在两个保留组之间的都不出现，窗口内其余行照常、压缩点之后的行照旧、where 形状不变', async () => {
        const { session } = await seedSession(db, makeDirs());
        /** 问答行（奇数 user / 偶数 assistant），正文「行N」 */
        const chatRow = (n: number): [string, string] => [
          n % 2 === 1 ? 'user' : 'assistant',
          `行${n}`,
        ];
        // 窗口 (行2, 行10]、压缩点 = 行12。前置段算计划时把指令行剔出了候选，
        // 下界落在行2：指令行 3 紧贴窗口下界之内（跨骑），指令行 7 夹在两个都被
        // 保留的组之间——窗口是 id 区间，两行都在范围里。11 / 12 是上一轮的指令
        // 与摘要（压缩点之前，本就不读）；15 在压缩点之后（与改动前一致：照旧
        // 回喂）
        const rows = [
          ...(await appendScript(session.id, [chatRow(1), chatRow(2)])),
          ...(await leftOfFailedCompaction(session.id)),
          ...(await appendScript(session.id, [chatRow(5), chatRow(6)])),
          ...(await leftOfFailedCompaction(session.id)),
          ...(await appendScript(session.id, [
            chatRow(9),
            chatRow(10),
            ['user', COMPACT_DIRECTIVE],
            chatRow(12),
            chatRow(13),
            chatRow(14),
          ])),
          ...(await leftOfFailedCompaction(session.id)),
          ...(await appendScript(session.id, [chatRow(17), chatRow(18)])),
        ];
        const idAt = (position: number): number => rows[position - 1].id;
        await db.prisma.sessionRecord.update({
          where: { id: session.id },
          data: {
            summary: '摘要正文',
            compactedUpToId: idAt(12),
            compactedKeptFromId: idAt(2),
            compactedKeptToId: idAt(10),
          },
        });
        activeModel = new ScriptedChatModel(ANSWER_SCRIPT);
        const captured = captureHistoryWheres();
        try {
          await post('/session/send', {
            sessionId: session.id,
            content: '新问题',
          }).expect(202);
          await waitSessionUpdated(session.id);
        } finally {
          captured.restore();
        }
        const seen = activeModel.callsLog[0].messages;
        const fed = seen
          .filter((message) => message.getType() !== 'system')
          .map((message) => textOf(message.content));
        // 窗口内的两条旧指令行都不出现（半截摘要带 error 本就不回喂）；压缩点
        // 之后的那条指令行照旧回喂——恰一条
        expect(
          fed.filter((text) => text.includes(COMPACT_DIRECTIVE)),
        ).toHaveLength(1);
        // 窗口内其余行照常、压缩点之后的行照旧
        expect(fedRows(seen)).toEqual([
          '行5',
          '行6',
          '行9',
          '行10',
          '行13',
          '行14',
          '行17',
          '行18',
        ]);
        // 窗口本身不变：读取范围照旧是 压缩点之后 ∪ 保留窗口
        expect(captured.wheres()).toEqual([
          {
            sessionId: session.id,
            OR: [
              { id: { gt: idAt(12) } },
              { id: { gt: idAt(2), lte: idAt(10) } },
            ],
          },
        ]);
      }, 15000);
    });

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

    /** 终态 chunk 的标签（非终态为空串）：finish / error(quiet):码 / notice:码 */
    const terminalLabel = (chunk: ChatStreamChunk): string =>
      chunk.type === 'finish'
        ? 'finish'
        : chunk.type === 'error'
          ? `error${chunk.quiet ? '(quiet)' : ''}:${chunk.errorCode}`
          : chunk.type === 'notice'
            ? `notice:${chunk.code}`
            : '';
    /** 首步溢出的上游报错（Anthropic 形态：HTTP 400 + prompt is too long） */
    const overflowError = () =>
      Object.assign(
        new Error('prompt is too long: 215001 tokens > 200000 maximum'),
        { status: 400 },
      );

    it('POST /session/send 首步溢出后自动恢复：message.chunk 流 = notice → 重跑文本 → finish（摘要轮静默，没有 error、没有 session.error）；会话行的保留窗口含用户这条消息', async () => {
      const { session, model } = await seedSession(db, makeDirs());
      // 待摘要的长历史（大窗口下）：一轮超大问答——早期轮待摘要；用户这条
      // 消息其后就是末轮，进保留窗口
      await seedWithWideWindow(session.id, model.id, [
        ['user', `早期的大问题 ${HUGE}`],
        ['assistant', '早期的大回答'],
      ]);
      activeModel = new ScriptedChatModel([
        { steps: [], error: overflowError() },
        { steps: [{ kind: 'text', delta: '新摘要内容' }] },
        { steps: [{ kind: 'text', delta: '答' }] },
      ]);

      await post('/session/send', {
        sessionId: session.id,
        content: '问题二',
      }).expect(202);
      await waitSessionUpdated(session.id);

      // 三次模型调用：溢出、摘要轮、重跑轮
      expect(activeModel.calls).toBe(3);
      const chunks = chunksOf(session.id);
      // 终态序列 = 恢复提示 → 重跑轮的 finish：恢复用的压缩轮对控制端静默，
      // 摘要轮的增量与它自己的 finish 都不出现在 message.chunk 流里（一次发送
      // 只有一个终态）；没有 error（摘要轮成功，没有静默 error）、没有 session.error
      expect(chunks.map(terminalLabel).filter((label) => label !== '')).toEqual(
        ['notice:CONTEXT_OVERFLOW_RECOVERED', 'finish'],
      );
      expect(JSON.stringify(chunks)).not.toContain('新摘要内容');
      expect(chunks.filter((chunk) => chunk.type === 'error')).toEqual([]);
      expect(events.some((e) => e.type === 'session.error')).toBe(false);
      // 提示在重跑文本之前，且是流里的第一个 chunk
      const chunkIndex = (needle: string) =>
        chunks.findIndex((chunk) => JSON.stringify(chunk).includes(needle));
      expect(chunkIndex('CONTEXT_OVERFLOW_RECOVERED')).toBe(0);
      expect(chunkIndex('CONTEXT_OVERFLOW_RECOVERED')).toBeLessThan(
        chunkIndex('"答"'),
      );
      // 重跑轮按新摘要读历史：system 带新摘要，模型历史 = 保留窗口（只有
      // 用户这条消息）
      const rerun = activeModel.callsLog[2].messages;
      expect(textOf(rerun[0].content)).toContain(
        '【此前对话摘要】\n新摘要内容',
      );
      expect(rerun.slice(1).map((message) => message.getType())).toEqual([
        'human',
      ]);
      expect(textOf(rerun[1].content)).toContain('问题二');
      // 压缩态：窗口 = (长答, 用户这条消息]、压缩点 = 摘要行；落库的指令行是
      // 自动压缩指令（恰一条）
      const rows = await db.prisma.messageRecord.findMany({
        where: { sessionId: session.id },
        orderBy: { id: 'asc' },
        select: { id: true, role: true, blocks: true },
      });
      const state = await compactionStateOf(session.id);
      expect(state.summary).toContain('新摘要内容');
      expect(state.compactedUpToId).toBe(rows[4].id);
      expect(state.compactedKeptFromId).toBe(rows[1].id);
      expect(state.compactedKeptToId).toBe(rows[2].id);
      expect(rows[2].role).toBe('user');
      expect(textsOf(rows[2].blocks)).toEqual(['问题二']);
      expect(
        rows.filter(
          (row) =>
            row.role === 'user' &&
            textsOf(row.blocks)[0] === AUTO_COMPACT_DIRECTIVE,
        ),
      ).toHaveLength(1);
    }, 20000);

    it('中止：不回填、旧压缩态保留、本轮落的行回滚', async () => {
      const { session, model } = await seedSession(db, makeDirs());
      const rows = await seedWithOldCompaction(session.id, model.id);
      activeModel = new HangingChatModel();

      await post('/session/compact', { sessionId: session.id }).expect(202);
      await waitFor(() => expect(activeModel.calls).toBe(1));
      await post('/session/abort', { sessionId: session.id }).expect(200);
      await waitSessionUpdated(session.id);

      // 被停止不是失败：不回填、不提示，库里的压缩态原样是旧值
      await expectOldState(session.id, rows);
      // 本轮落的行回滚——中止轮模型挂起、没有输出，不落 assistant 行，实际
      // 回滚的只有指令 user 行：只剩基线的六行
      await expectBaselineRows(session.id);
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
      const { session, model } = await seedSession(db, makeDirs());
      const rows = await seedWithOldCompaction(session.id, model.id);
      activeModel = new ScriptedChatModel([
        { steps: [], error: new Error('UPSTREAM_DOWN') },
      ]);

      await post('/session/compact', { sessionId: session.id }).expect(202);
      await waitSessionUpdated(session.id);

      // 摘要轮自己的终态错误带 quiet（控制端照常收尾流状态），紧随其后的
      // notice 说明原因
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
      await expectOldState(session.id, rows);
      // 本轮两行（指令 user 行 + 出错 assistant 行）回滚
      await expectBaselineRows(session.id);
      // 判定失败不是异常：compact 正常收尾，不经 session.error
      expect(events.some((e) => e.type === 'session.error')).toBe(false);
    }, 15000);

    it('编排器在摘要轮内抛错：compact 正常收尾、指令行已删、旧压缩态原样；notice COMPACT_FAILED(exception) 经 message.chunk 透传、无 session.error', async () => {
      const { session, model } = await seedSession(db, makeDirs());
      const rows = await seedWithOldCompaction(session.id, model.id);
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
      await expectOldState(session.id, rows);
      // 指令行已删（assistant 行本就没落库）——只剩基线的六行
      await expectBaselineRows(session.id);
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
      // （quiet——控制端不弹通用错误），文案与同一轮 notice 的详情同源，且先于
      // 说明原因的 notice
      const terminal = chunksOf(session.id).filter(
        (chunk) => chunk.type === 'error' || chunk.type === 'notice',
      );
      expect(terminal).toHaveLength(2);
      expect(terminal[0]).toEqual({
        type: 'error',
        errorCode: 'UNKNOWN',
        message: 'PERSIST_FAILED',
        quiet: true,
      });
      expect(terminal[1]).toMatchObject({
        type: 'notice',
        code: 'COMPACT_FAILED',
      });
    }, 15000);

    it('静默终态 error 的文案与同一轮 notice 的详情同源：编排器抛出的非 Error 对象（带字符串 message）不写成 [object Object]', async () => {
      const { session, model } = await seedSession(db, makeDirs());
      await seedWithOldCompaction(session.id, model.id);
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '新摘要' }] },
      ]);
      // provider 错误的常见形状：带字符串 message 的普通对象
      const runner = app.get(ChatRunnerService);
      const face = runner as unknown as {
        appendMessage(message: { role: string }): Promise<number | undefined>;
      };
      // tsconfig 关闭 strictBindCallApply——bind 的结果显式标注类型（否则 any）
      const appendOriginal = face.appendMessage.bind(face) as (message: {
        role: string;
      }) => Promise<number | undefined>;
      /** 摘要 assistant 行落库时抛出非 Error 对象（eslint 并检适配：要测的就是
       *  非 Error 的抛错对象，仅对此行 disable） */
      const rejectNotError = (): Promise<never> =>
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- 断言面是非 Error 对象的文案（[object Object] 回归）
        Promise.reject({ message: 'PERSIST_FAILED' });
      const appendSpy = jest
        .spyOn(face, 'appendMessage')
        .mockImplementation((message) =>
          message.role === 'assistant'
            ? rejectNotError()
            : appendOriginal(message),
        );
      try {
        await post('/session/compact', { sessionId: session.id }).expect(202);
        await waitSessionUpdated(session.id);
      } finally {
        appendSpy.mockRestore();
      }
      const terminal = chunksOf(session.id).filter(
        (chunk) => chunk.type === 'error' || chunk.type === 'notice',
      );
      expect(terminal).toHaveLength(2);
      expect(terminal[0]).toMatchObject({
        type: 'error',
        message: 'PERSIST_FAILED',
        quiet: true,
      });
      expect(String((terminal[1] as { detail?: unknown }).detail)).toBe(
        'PERSIST_FAILED',
      );
    }, 15000);

    it('回滚删行时点中止槽位由本流持有：收尾窗口里（终态 chunk 推送时）到达的并发流被挡在门外', async () => {
      const { session, model } = await seedSession(db, makeDirs());
      await seedWithOldCompaction(session.id, model.id);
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
      const { session, model } = await seedSession(db, makeDirs());
      const rows = await seedWithOldCompaction(session.id, model.id);
      activeModel = new ScriptedChatModel([
        { steps: [{ kind: 'text', delta: '新摘要' }] },
      ]);
      // 写 summary 抛错 → 改判 exception 交回滚（实例 patch 私有 commitCompaction）
      const runner = app.get(ChatRunnerService);
      const face = runner as unknown as {
        commitCompaction(
          attempt: unknown,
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
      await expectOldState(session.id, rows);
      await expectBaselineRows(session.id);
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
