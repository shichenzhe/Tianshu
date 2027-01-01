// ChatRunnerService 端到端（临时库 + scripted 假模型注入）：
// 验证 run() 全链——用户消息落库 → 上下文组装（模型/助手/参数/时间行/
// 工作空间）→ 工具集装配 → runChatStream → assistant 落库 → finish chunk。
// DB 夹具走 test/support/test-db（prisma db push 建临时库），目录/造数/runner
// 构造走 test/support/chat-fixture（session-send.spec M2/M3 用例共用）。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BaseMessage } from '@langchain/core/messages';
import type { AgentStreamOptions } from 'src/core/tools/tool-gate';
import { ApprovalCoordinator } from 'src/core/tools/approval';
import {
  installBridgeRuntime,
  resetBridgeRuntime,
  respondBridgeTool,
} from 'src/core/tools/bridge/bridge-registry';
import type { ToolRequestPayload } from '@tianshu/protocol';
import type { ChatStreamChunk } from '@tianshu/protocol';
import {
  parseTranscriptText,
  type TurnEndRecord,
} from '@tianshu/core/dist/session-transcript';
import { ChatRunnerService } from 'src/core/chat-runner.service';
import * as chatStreamOrchestrator from 'src/core/chat/chat-stream-orchestrator';
import type { HookService } from 'src/core/hooks/hook.service';
import { SessionTranscriptService } from 'src/core/session-transcript.service';
import { SessionRepository } from 'src/modules/session/session.repository';
import {
  ScriptedChatModel,
  type StepScript,
} from '../helpers/scripted-chat-model';
import {
  AUTO_COMPACT_DIRECTIVE,
  isCompactDirective,
} from 'src/core/chat/compaction-directive';
import { createTestDb, type TestDb } from '../support/test-db';
import { waitFor } from '../support/wait-for';
import {
  makeDirs,
  makeRunner,
  seedSession,
  appendCompactableHistory,
  type TestDirs,
} from '../support/chat-fixture';
import { HangingChatModel } from '../helpers/scripted-chat-model';
import {
  clearCatalogOverlay,
  registerCatalogOverlay,
  SUMMARY_SYSTEM_PROMPT,
} from '@tianshu/core';

/** 私有成员经类型收窄取用面（assembleContext 产出的 agent 参数对象断言用） */
type RunnerInternals = {
  approvals: ApprovalCoordinator;
  assembleContext: (
    sessionId: number,
    userId: number,
  ) => Promise<{ agent: AgentStreamOptions; systemWithSummary?: string }>;
};

describe('ChatRunnerService run', () => {
  let db: TestDb;
  let dirs: TestDirs;

  beforeAll(async () => {
    db = await createTestDb();
    dirs = makeDirs();
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
    dirs.cleanup();
  });

  it('approveRemember（审批记忆批）：记忆先落表后 respond，isToolAllowed 查表免审', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeRunner(db, dirs, []);
    const internals = runner as unknown as RunnerInternals;
    // 挂起一个审批（等价 manual 模式 awaiting-approval 态）
    const pending = internals.approvals.request(1, 'tc-mem', 'x', 5_000);
    const r = await runner.approveRemember(
      session.id,
      'tc-mem',
      true,
      true,
      'write',
    );
    expect(r).toEqual({ hit: true, remembered: true });
    // 记忆行已落（workspaceId 取会话行——先落防竞速；seedSession 返回
    // 窄类型无 workspaceId，此处现查）
    const sessionRow = await db.prisma.sessionRecord.findUnique({
      where: { id: session.id },
      select: { workspaceId: true },
    });
    // 批7 参数级审批批：复合唯一扩含 pattern（可空列 NULL 互异不可用
    // findUnique——findFirst 断言，与写路径同形态）
    const row = await db.prisma.toolPermission.findFirst({
      where: {
        workspaceId: sessionRow!.workspaceId,
        toolName: 'write',
        pattern: null,
      },
    });
    expect(row).not.toBeNull();
    // pending 被 resolve 为批准
    await expect(pending).resolves.toBe(true);
    // isToolAllowed 查表：记忆工具免审、未记忆仍审批（无 pattern 行 =
    // 旧全等语义，任意参数命中）
    const ctx = await internals.assembleContext(session.id, 1);
    await expect(ctx.agent.isToolAllowed('write')).resolves.toBe(true);
    await expect(ctx.agent.isToolAllowed('bash')).resolves.toBe(false);
    // 参数级 pattern 行：bash `git *` 命中 git push 不命中 npm（批7）
    await db.prisma.toolPermission.create({
      data: {
        workspaceId: sessionRow!.workspaceId,
        toolName: 'bash',
        pattern: 'git *',
      },
    });
    await expect(
      ctx.agent.isToolAllowed('bash', { command: 'git push' }),
    ).resolves.toBe(true);
    await expect(
      ctx.agent.isToolAllowed('bash', { command: 'npm install' }),
    ).resolves.toBe(false);
    // 危险链不命中（安全红线：`git *` 不覆盖 `git fetch; rm -rf /`）
    await expect(
      ctx.agent.isToolAllowed('bash', { command: 'git fetch; rm -rf /' }),
    ).resolves.toBe(false);
  }, 15000);

  it('纯文本轮：chunks 顺序 text-delta…finish 收尾，双消息落库（usage 块收尾）', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeRunner(db, dirs, [
      {
        steps: [
          { kind: 'text', delta: '你好' },
          { kind: 'text', delta: '！' },
        ],
        usage: { input: 4, output: 6 },
      },
    ]);
    const chunks: ChatStreamChunk[] = [];

    await runner.run({
      sessionId: session.id,
      content: '打个招呼',
      onChunk: (chunk) => chunks.push(chunk),
    });

    // chunk 序列：文本增量按序、finish 收尾（usage 不是 chunk，块收尾）
    expect(chunks).toEqual([
      { type: 'text-delta', text: '你好' },
      { type: 'text-delta', text: '！' },
      { type: 'finish' },
    ]);

    const messages = await db.prisma.messageRecord.findMany({
      where: { sessionId: session.id },
      orderBy: { id: 'asc' },
    });
    expect(messages).toHaveLength(2);
    expect(JSON.parse(messages[0].blocks)).toEqual([
      { type: 'text', text: '打个招呼' },
    ]);
    expect(JSON.parse(messages[1].blocks)).toEqual([
      { type: 'text', text: '你好！' },
      { type: 'usage', input: 4, output: 6 },
    ]);
    expect(messages[1].modelId).toBe(session.currentModelId);
    expect(messages[1].error).toBeNull();
  }, 15000);

  it('run 关联会话注入固定追问摘要，普通会话 system 保持不变', async () => {
    const { session } = await seedSession(db, dirs);
    const graph = await db.prisma.graphDefinition.create({
      data: { name: 'followup-graph', graphJson: '{}', userId: 1 },
    });
    await db.prisma.automationRun.create({
      data: {
        graphId: graph.id,
        sessionId: session.id,
        workspaceId: 1,
        attempt: 1,
        triggerType: 'manual',
        status: 'success',
        startedAt: new Date('2026-11-20T01:02:03.000Z'),
        graphTrace: JSON.stringify([
          {
            id: 'last',
            name: 'Last',
            status: 'success',
            outputPreview: 'final-output',
          },
        ]),
      },
    });
    const { runner } = makeRunner(db, dirs, []);
    const internals = runner as unknown as RunnerInternals;

    const assembled = await internals.assembleContext(session.id, 1);
    expect(assembled.systemWithSummary).toContain('final-output');
    expect(assembled.systemWithSummary).toContain('followup-graph');

    const { session: ordinarySession } = await seedSession(db, dirs);
    const ordinary = await internals.assembleContext(ordinarySession.id, 1);
    expect(ordinary.systemWithSummary ?? '').not.toContain('final-output');
    expect(ordinary.systemWithSummary ?? '').not.toContain('【运行上下文】');
  });

  it('会话标题 heuristic 兜底（2026-11-02）：默认标题改写为首条 user 消息前 20 字；第二轮不改写（mirror autotitleIfDefault 同构）', async () => {
    // seedSession fixture 硬编码 title 't'（非 schema 默认），显式造默认哨兵态
    const { session } = await seedSession(db, dirs, { title: '新会话' });
    const { runner } = makeRunner(db, dirs, [
      {
        steps: [{ kind: 'text', delta: '好' }],
        usage: { input: 1, output: 1 },
      },
      {
        steps: [{ kind: 'text', delta: '嗯' }],
        usage: { input: 1, output: 1 },
      },
    ]);
    const long = '这是一条超过二十个字符的用户提问用来验证标题截断';

    await runner.run({
      sessionId: session.id,
      content: long,
      onChunk: () => {},
    });
    let row = await db.prisma.sessionRecord.findUnique({
      where: { id: session.id },
    });
    expect(row?.title).toBe(long.slice(0, 20));

    // 第二轮：标题已非默认哨兵 → 不改写
    await runner.run({
      sessionId: session.id,
      content: '第二轮不该覆盖标题',
      onChunk: () => {},
    });
    row = await db.prisma.sessionRecord.findUnique({
      where: { id: session.id },
    });
    expect(row?.title).toBe(long.slice(0, 20));
  }, 15000);

  it('会话标题 heuristic 兜底：手动命名会话（非默认标题）首条消息不改写', async () => {
    const { session } = await seedSession(db, dirs, { title: '手动命名' });
    const { runner } = makeRunner(db, dirs, [
      {
        steps: [{ kind: 'text', delta: '好' }],
        usage: { input: 1, output: 1 },
      },
    ]);
    await runner.run({
      sessionId: session.id,
      content: '这条消息不该触发标题改写',
      onChunk: () => {},
    });
    const row = await db.prisma.sessionRecord.findUnique({
      where: { id: session.id },
    });
    expect(row?.title).toBe('手动命名');
  }, 15000);

  it('FA-T1 images：user 消息 blocks 含 text+image 块（imagePath 原样/mime 按扩展名）；越界前缀拒', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeRunner(db, dirs, [
      { steps: [{ kind: 'text', delta: '收到' }] },
    ]);

    await runner.run({
      sessionId: session.id,
      content: '看图',
      images: ['attachments/mvgk1/截图.png', 'attachments/mvgk2/photo.jpeg'],
      onChunk: () => {},
    });

    const messages = await db.prisma.messageRecord.findMany({
      where: { sessionId: session.id, role: 'user' },
    });
    expect(JSON.parse(messages[0].blocks)).toEqual([
      { type: 'text', text: '看图' },
      {
        type: 'image',
        imagePath: 'attachments/mvgk1/截图.png',
        mime: 'image/png',
        name: '截图.png',
      },
      {
        type: 'image',
        imagePath: 'attachments/mvgk2/photo.jpeg',
        mime: 'image/jpeg',
        name: 'photo.jpeg',
      },
    ]);

    // 越界前缀（非 attachments/ 起）拒——防任意路径注入引用（code 稳定）
    const escape = await runner
      .run({
        sessionId: session.id,
        content: '坏图',
        images: ['../secrets/x.png'],
        onChunk: () => {},
      })
      // fallback 文本形态显式化（不进断言路径——code 分支由下行钉死）
      .catch((e: { code?: string }) => e.code ?? JSON.stringify(e));
    expect(escape).toBe('FILES_IMAGE_PATH_INVALID');
  }, 15000);

  it('loadImage 回喂：落盘图片转 dataUrl 传给模型、读不到降级占位文本（修复：runChatStream 缺席 loader 时整链静默降级）', async () => {
    const { session } = await seedSession(db, dirs);
    // uploadImage 落盘根同口径：loader 读 config().dataRoot（makeRunner
    // 注入 dirs.dataRoot——与 files.service uploadImage 的 config 口径闭环）
    const attachRoot = join(dirs.dataRoot, 'attachments', 'timgfeed');
    mkdirSync(attachRoot, { recursive: true });
    writeFileSync(join(attachRoot, 'shot.png'), Buffer.from('fake-png'));
    const { runner, model } = makeRunner(db, dirs, [
      { steps: [{ kind: 'text', delta: 'ok' }] },
    ]);

    await runner.run({
      sessionId: session.id,
      content: '看图',
      images: [
        'attachments/timgfeed/shot.png',
        'attachments/timgfeed/gone.png',
      ],
      onChunk: () => {},
    });

    // 模型首轮收到的末条 HumanMessage：落盘图 → image_url dataUrl part；
    // 缺失图 → 降级占位文本（core imageFallbackText）
    const human = model.seenInputs[0].at(-1)!;
    const parts = human.content as Array<{
      type: string;
      text?: string;
      image_url?: { url: string };
    }>;
    expect(Array.isArray(parts)).toBe(true);
    const imageUrl = parts.find((part) => part.type === 'image_url');
    expect(imageUrl?.image_url?.url.startsWith('data:image/png;base64,')).toBe(
      true,
    );
    expect(
      parts.some(
        (part) =>
          part.type === 'text' && part.text!.includes('gone.png 已失效'),
      ),
    ).toBe(true);
  }, 15000);

  it('bash：allowDangerousTools=false 时整体拒绝（denied 终态块，命令不执行）', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner, model } = makeRunner(db, dirs, [
      {
        steps: [
          {
            kind: 'tool',
            toolCallId: 't1',
            toolName: 'bash',
            input: { command: 'echo hi' },
          },
        ],
      },
      { steps: [{ kind: 'text', delta: '命令不可用' }] },
    ]);
    const chunks: ChatStreamChunk[] = [];

    await runner.run({
      sessionId: session.id,
      content: '跑个命令',
      onChunk: (chunk) => chunks.push(chunk),
    });

    // 一次工具调用 + 一次续答；拒绝终态进块
    expect(model.calls).toBe(2);
    const denied = chunks.filter(
      (chunk) =>
        chunk.type === 'tool-update' &&
        (chunk as { state: string }).state === 'denied',
    );
    expect(denied).toHaveLength(1);
    expect((denied[0] as { output: string }).output).toContain(
      'allowDangerousTools',
    );
    const messages = await db.prisma.messageRecord.findMany({
      where: { sessionId: session.id, role: 'assistant' },
    });
    const persistedBlocks = JSON.parse(messages[0].blocks) as Array<{
      type: string;
    }>;
    const toolBlocks = persistedBlocks.filter(
      (block) => block.type === 'tool_call',
    );
    expect(toolBlocks).toEqual([
      {
        type: 'tool_call',
        toolCallId: 't1',
        toolName: 'bash',
        args: { command: 'echo hi' },
        state: 'denied',
        output: expect.stringContaining('allowDangerousTools') as string,
      },
    ]);
  }, 15000);

  it('技能启用态过滤（spec §13 项 4）：用户级禁用剔除、工作空间级豁免，重启用即时生效', async () => {
    // 用户级 + 工作空间级技能目录各造一枚（frontmatter name/description 齐全）
    const userSkillDir = join(dirs.dataRoot, 'skills', 'user-skill');
    mkdirSync(userSkillDir, { recursive: true });
    writeFileSync(
      join(userSkillDir, 'SKILL.md'),
      '---\nname: user-skill\ndescription: 用户级技能\n---\n正文',
    );
    const wsSkillDir = join(dirs.workspace, '.tianshu', 'skills', 'ws-skill');
    mkdirSync(wsSkillDir, { recursive: true });
    writeFileSync(
      join(wsSkillDir, 'SKILL.md'),
      '---\nname: ws-skill\ndescription: 工作空间技能\n---\n正文',
    );
    // 两枚都落禁用记录：用户级应剔除，工作空间级不受全局开关管
    // （mirror filterDisabledSkills 同构：仅 source=user 受管）
    for (const name of ['user-skill', 'ws-skill']) {
      await db.prisma.skillRecord.create({
        data: { name, source: 'user', dir: 'unused', enabled: false },
      });
    }

    /** 最近一次 run 的首次模型调用入参拼接（system prompt 含技能清单段） */
    let seenBase = 0;
    const messageText = (m: BaseMessage): string =>
      typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
    const systemTextOf = (): string =>
      model.seenInputs[seenBase].map(messageText).join('\n');

    const { session } = await seedSession(db, dirs);
    const { runner, model } = makeRunner(db, dirs, [
      { steps: [{ kind: 'text', delta: 'ok' }] },
      { steps: [{ kind: 'text', delta: 'ok' }] },
    ]);
    await runner.run({ sessionId: session.id, content: '第一轮' });
    expect(systemTextOf()).toContain('ws-skill');
    expect(systemTextOf()).not.toContain('user-skill');

    // 禁用对模型=不存在是即时语义：重新启用后下一轮即恢复（免重启）
    await db.prisma.skillRecord.update({
      where: { name: 'user-skill' },
      data: { enabled: true },
    });
    seenBase = model.seenInputs.length;
    await runner.run({ sessionId: session.id, content: '第二轮' });
    expect(systemTextOf()).toContain('ws-skill');
    expect(systemTextOf()).toContain('user-skill');
  }, 15000);

  it('write 默认模式直执行（权限放宽 spec §4.4）：工作空间内免审，文件落盘且循环继续', async () => {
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
      },
      { steps: [{ kind: 'text', delta: '写好了' }] },
    ]);
    const chunks: ChatStreamChunk[] = [];

    await runner.run({
      sessionId: session.id,
      content: '写个文件',
      onChunk: (chunk) => chunks.push(chunk),
    });

    // 兜底审批移除：无审批 chunk（不挂起也不自动拒），直执行后循环继续
    expect(model.calls).toBe(2);
    expect(
      chunks.filter((chunk) => chunk.type === 'approval-request'),
    ).toHaveLength(0);
    const denied = chunks.filter(
      (chunk) =>
        chunk.type === 'tool-update' &&
        (chunk as { state: string }).state === 'denied',
    );
    expect(denied).toHaveLength(0);

    // 文件真实落盘；done 终态块（已写入文案）+ 终文本 + finish
    expect(existsSync(join(dirs.workspace, 'a.txt'))).toBe(true);
    const messages = await db.prisma.messageRecord.findMany({
      where: { sessionId: session.id, role: 'assistant' },
    });
    expect(JSON.parse(messages[0].blocks)).toEqual([
      {
        type: 'tool_call',
        toolCallId: 't1',
        toolName: 'write',
        args: { path: 'a.txt', content: 'hi' },
        state: 'done',
        output: expect.stringContaining('已写入') as string,
      },
      { type: 'text', text: '写好了' },
    ]);
    expect(chunks[chunks.length - 1]).toEqual({ type: 'finish' });
  }, 15000);

  it('write auto-approve 模式：静默放行，文件落盘', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeRunner(
      db,
      dirs,
      [
        {
          steps: [
            {
              kind: 'tool',
              toolCallId: 'w1',
              toolName: 'write',
              input: { path: 'b.txt', content: '落盘内容' },
            },
          ],
        },
        { steps: [{ kind: 'text', delta: '写好了' }] },
      ],
      { accessMode: 'auto-approve' },
    );
    const chunks: ChatStreamChunk[] = [];

    await runner.run({
      sessionId: session.id,
      content: '写个文件',
      onChunk: (chunk) => chunks.push(chunk),
    });

    expect(existsSync(join(dirs.workspace, 'b.txt'))).toBe(true);
    const done = chunks.filter(
      (chunk) =>
        chunk.type === 'tool-update' &&
        (chunk as { state: string }).state === 'done',
    );
    expect(done).toHaveLength(1);
    expect(chunks[chunks.length - 1]).toEqual({ type: 'finish' });
  }, 15000);

  it('双 null 兜底（P1）：空会话模型+空 workspace 默认 → 取首个启用 llm 模型发送；全无可用模型 → NO_MODEL', async () => {
    // 清场：禁用此前用例 seed 的模型，模拟 fresh 库全空
    await db.prisma.model.updateMany({ data: { enabled: false } });
    const workspace = await db.prisma.workspace.create({
      data: { name: 'fallback-ws', userId: 1 },
    });
    const session = await db.prisma.sessionRecord.create({
      data: { workspaceId: workspace.id, title: 't', userId: 1 },
    });
    const { runner } = makeRunner(db, dirs, [
      { steps: [{ kind: 'text', delta: '兜底成功' }] },
    ]);

    // 全空（无启用模型）→ 维持 NO_MODEL
    await expect(
      runner.run({ sessionId: session.id, content: 'hi' }),
    ).rejects.toThrow('NO_MODEL');

    // 配置可用模型：embedding 模型与禁用 provider 的 llm 模型应被跳过，
    // 兜底命中启用 provider 下首个启用 llm 模型（id 序更小也无妨，跳过条件为准）
    const disabledProvider = await db.prisma.provider.create({
      data: {
        name: 'p-off',
        type: 'openai-compatible',
        baseUrl: 'http://localhost:9/v1',
        enabled: false,
        userId: 1,
      },
    });
    await db.prisma.model.create({
      data: {
        providerId: disabledProvider.id,
        modelId: 'embed-model',
        type: 'embedding',
        enabled: true,
      },
    });
    await db.prisma.model.create({
      data: {
        providerId: disabledProvider.id,
        modelId: 'orphan-llm',
        type: 'llm',
        enabled: true,
      },
    });
    const provider = await db.prisma.provider.create({
      data: {
        name: 'p-on',
        type: 'openai-compatible',
        baseUrl: 'http://localhost:9/v1',
        apiKey: 'sk-test',
        userId: 1,
      },
    });
    const model = await db.prisma.model.create({
      data: {
        providerId: provider.id,
        modelId: 'fallback-llm',
        type: 'llm',
        enabled: true,
      },
    });

    const chunks: ChatStreamChunk[] = [];
    await runner.run({
      sessionId: session.id,
      content: 'hi',
      onChunk: (chunk) => chunks.push(chunk),
    });

    // 正常发送收尾 + assistant 落库模型即兜底命中的 llm 模型
    expect(chunks[chunks.length - 1]).toEqual({ type: 'finish' });
    const assistant = await db.prisma.messageRecord.findFirst({
      where: { sessionId: session.id, role: 'assistant' },
      orderBy: { id: 'desc' },
    });
    expect(assistant?.modelId).toBe(model.id);
  }, 20000);

  it('无效 modelId 前置校验（M4）：MODEL_OR_PROVIDER_MISSING，用户消息未落库且会话当前模型未被写穿', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner, model } = makeRunner(db, dirs, [
      { steps: [{ kind: 'text', delta: 'x' }] },
    ]);
    // 库中不存在的 model id（远端脏请求/模型已被删除的旧引用）
    const bogusModelId = 999_999;

    await expect(
      runner.run({
        sessionId: session.id,
        content: 'hi',
        modelId: bogusModelId,
      }),
    ).rejects.toThrow('MODEL_OR_PROVIDER_MISSING');

    // 干净失败：用户消息未落库、模型未被调用
    const messages = await db.prisma.messageRecord.findMany({
      where: { sessionId: session.id },
    });
    expect(messages).toHaveLength(0);
    expect(model.calls).toBe(0);
    // currentModelId 未被无效值写穿（仍是 seed 的模型）
    const after = await db.prisma.sessionRecord.findUnique({
      where: { id: session.id },
    });
    expect(after?.currentModelId).toBe(session.currentModelId);
  }, 10000);

  it('未配模型/并发守卫：NO_MODEL 与 CONCURRENT_REQUEST 错误码', async () => {
    // 兜底链存在后 NO_MODEL 需全库无启用模型（此前用例 seed 的已禁用）
    await db.prisma.model.updateMany({ data: { enabled: false } });
    const workspace = await db.prisma.workspace.create({
      data: { name: 'empty-ws', userId: 1 },
    });
    const noModelSession = await db.prisma.sessionRecord.create({
      data: { workspaceId: workspace.id, title: 't', userId: 1 },
    });
    const { runner } = makeRunner(db, dirs, [
      { steps: [{ kind: 'text', delta: 'x' }] },
    ]);

    await expect(
      runner.run({ sessionId: noModelSession.id, content: 'hi' }),
    ).rejects.toThrow('NO_MODEL');

    // 并发守卫：挂起流（永不产出的模型）期间二次 run 拒绝
    const { session } = await seedSession(db, dirs);
    const hangingRunner = makeRunner(db, dirs, new HangingChatModel());
    const first = hangingRunner.runner.run({
      sessionId: session.id,
      content: 'hi',
    });
    await expect(
      hangingRunner.runner.run({ sessionId: session.id, content: 'again' }),
    ).rejects.toThrow('CONCURRENT_REQUEST');
    hangingRunner.runner.stop(session.id);
    await first; // 中止后收尾不抛（已生成部分保留）
  }, 15000);

  it('中止挂起流：stop 后 run 收尾（finish chunk）且不抛错', async () => {
    const { session } = await seedSession(db, dirs);
    const chunks: ChatStreamChunk[] = [];
    const { runner, model } = makeRunner(db, dirs, new HangingChatModel());
    const pending = runner.run({
      sessionId: session.id,
      content: 'hi',
      onChunk: (chunk) => chunks.push(chunk),
    });
    await waitFor(() => expect(model.calls).toBeGreaterThan(0));
    runner.stop(session.id);
    await pending;
    expect(chunks[chunks.length - 1]).toEqual({ type: 'finish' });
  }, 20000);

  it('桥工具装配（TB-T2/R3 缺口 1）：session/send 组装的工具表含 browser 四件', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner, model } = makeRunner(db, dirs, [
      { steps: [{ kind: 'text', delta: 'ok' }] },
    ]);
    await runner.run({ sessionId: session.id, content: 'hi' });
    const names = model.callsLog[0].toolNames;
    for (const name of [
      'browser_snapshot',
      'browser_navigate',
      'browser_click',
      'browser_type',
    ]) {
      expect(names).toContain(name);
    }
  }, 15000);

  it('桥 write 豁免端到端（TB-T2/R3）：default accessMode 下 browser_click 发出 tool.request 并回喂 respond 结果', async () => {
    const published: ToolRequestPayload[] = [];
    installBridgeRuntime({
      publishToolRequest: (payload) => published.push(payload),
      subscriberCount: () => 1,
      timeoutMs: () => 30_000,
      onSubscribersChanged: () => () => {},
    });
    try {
      const { session } = await seedSession(db, dirs);
      const { runner } = makeRunner(db, dirs, [
        {
          steps: [
            {
              kind: 'tool',
              toolCallId: 'b1',
              toolName: 'browser_click',
              input: { idx: 3 },
            },
          ],
        },
        { steps: [{ kind: 'text', delta: '已点击' }] },
      ]);
      const chunks: ChatStreamChunk[] = [];
      const running = runner.run({
        sessionId: session.id,
        content: '点一下',
        onChunk: (chunk) => chunks.push(chunk),
      });
      await waitFor(() => expect(published).toHaveLength(1));
      expect(published[0]).toMatchObject({
        sessionId: session.id,
        tool: 'browser_click',
        args: { idx: 3 },
      });
      // default accessMode（makeRunner 缺省）下不是本机拒绝——等控制端应答
      respondBridgeTool(published[0].requestId, { ok: true, output: 'OK' });
      await running;
      expect(
        chunks.filter(
          (chunk) =>
            chunk.type === 'tool-update' &&
            (chunk as { state: string }).state === 'denied',
        ),
      ).toHaveLength(0);
      const done = chunks.find(
        (chunk) =>
          chunk.type === 'tool-update' &&
          (chunk as { state: string }).state === 'done',
      ) as { output: string } | undefined;
      expect(done?.output).toBe('OK');
      expect(chunks[chunks.length - 1]).toEqual({ type: 'finish' });
    } finally {
      resetBridgeRuntime();
    }
  }, 20000);

  it('manual 模式 requestApproval 挂起等待 approvals.request，autoDenyApprovals=false', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner } = makeRunner(
      db,
      dirs,
      [{ steps: [{ kind: 'text', delta: 'x' }] }],
      { accessMode: 'manual' },
    );
    const internals = runner as unknown as RunnerInternals;
    const spy = jest.spyOn(internals.approvals, 'request');

    const manual = await internals.assembleContext(session.id, 1);
    expect(manual.agent.autoDenyApprovals).toBe(false);
    const viaAgent = manual.agent.requestApproval('tc1', '摘要');
    // 挂起语义（A1 批 Task 5 起落行上下文齐备）：requestApproval 先解
    // lastUserMessageId（锚定消息历史）再透传 approvals.request——超时按
    // 缺省 300s（config approvalTimeoutMs 未配置），注册经一跳微任务
    await waitFor(() => expect(spy).toHaveBeenCalled());
    expect(spy).toHaveBeenCalledWith(session.id, 'tc1', '摘要', 300_000, {
      userId: 1,
      toolName: '',
      messageId: null,
    });
    // 远程应答经 respond 决议进同一挂起（settle 沿 .then 链传播）
    expect(internals.approvals.respond('tc1', true)).toBe(true);
    await expect(viaAgent).resolves.toBe(true);

    spy.mockRestore();

    // 对照：default 模式不挂起（requestApproval 直拒）且 autoDenyApprovals=true
    const { runner: defaultRunner } = makeRunner(db, dirs, [
      { steps: [{ kind: 'text', delta: 'x' }] },
    ]);
    const defaultInternals = defaultRunner as unknown as RunnerInternals;
    const fallback = await defaultInternals.assembleContext(session.id, 1);
    expect(fallback.agent.autoDenyApprovals).toBe(true);
    await expect(fallback.agent.requestApproval('tc2', '摘要')).resolves.toBe(
      false,
    );
  }, 10000);

  it('C4 tools 路由（B2 批 Task 3，Review Focus 5）：catalog tools:false 模型零注入 + warn 一次/会话；未收录零漂移', async () => {
    // catalog 静态表无 tools:false 形态——overlay 注入夹具条目（跑完清理）
    registerCatalogOverlay({ 'no-tools-model': { tools: false } });
    try {
      const { session, model } = await seedSession(db, dirs);
      await db.prisma.model.update({
        where: { id: model.id },
        data: { modelId: 'no-tools-model' },
      });
      const { runner, model: scripted } = makeRunner(db, dirs, [
        {
          steps: [{ kind: 'text', delta: '好' }],
          usage: { input: 1, output: 1 },
        },
        {
          steps: [{ kind: 'text', delta: '再好' }],
          usage: { input: 1, output: 1 },
        },
      ]);
      const warnSpy = jest.spyOn(
        (
          runner as unknown as {
            logger: { warn: (...args: unknown[]) => void };
          }
        ).logger,
        'warn',
      );
      const chunks: ChatStreamChunk[] = [];
      await runner.run({
        sessionId: session.id,
        content: '打个招呼',
        onChunk: (chunk) => chunks.push(chunk),
      });
      // 零注入：模型调用未绑定任何工具名（纯聊天跑）
      expect(scripted.callsLog.length).toBeGreaterThan(0);
      expect(
        scripted.callsLog.every((call) => call.toolNames.length === 0),
      ).toBe(true);
      // warn 恰一次（会话级键）
      expect(
        warnSpy.mock.calls.filter((call) =>
          String(call.join(' ')).includes('工具调用'),
        ),
      ).toHaveLength(1);
      expect(chunks[chunks.length - 1]).toEqual({ type: 'finish' });
      // 二次 run（同会话）：告警集去重不再 warn
      await runner.run({ sessionId: session.id, content: '再来' });
      expect(
        warnSpy.mock.calls.filter((call) =>
          String(call.join(' ')).includes('工具调用'),
        ),
      ).toHaveLength(1);
      warnSpy.mockRestore();

      // 未收录零漂移锚：默认 test-model（目录未收录）照常注入工具组
      const plain = await seedSession(db, dirs);
      const { runner: plainRunner, model: plainModel } = makeRunner(db, dirs, [
        { steps: [{ kind: 'text', delta: 'ok' }] },
      ]);
      await plainRunner.run({ sessionId: plain.session.id, content: 'hi' });
      expect(plainModel.callsLog[0].toolNames.length).toBeGreaterThan(0);
    } finally {
      clearCatalogOverlay();
    }
  }, 20000);

  // ---------- 修复环 Round 1：loadFallbackModel 备选 plan（自身参数/窗口） ----------

  describe('loadFallbackModel（备用 plan 解析，修复环 Round 1）', () => {
    /** 备选 attempt 运行时 plan 形状（私有方法产物） */
    type FallbackPlan = {
      chatModel: unknown;
      contextWindow: number;
      params: { temperature?: number; topP?: number; maxTokens?: number };
    };
    type LoadFallback = (
      modelRow: { fallbackModelId: number | null },
      userId: number,
      upperLayers: Array<
        { temperature?: number; topP?: number; maxTokens?: number } | undefined
      >,
    ) => Promise<FallbackPlan | undefined>;

    it('备选按自身行参数构造（assistant 上层保留）+ 自身窗口；构造抛错降级 undefined', async () => {
      // 备选 provider/model：窗口 8192、temperature 0.2、maxTokens 2048
      const fbProvider = await db.prisma.provider.create({
        data: {
          name: 'fb-provider',
          type: 'openai-compatible',
          baseUrl: 'http://localhost:9/v1',
          apiKey: 'sk-fb',
          userId: 1,
        },
      });
      const fbModel = await db.prisma.model.create({
        data: {
          providerId: fbProvider.id,
          modelId: 'fb-llm',
          type: 'llm',
          contextWindow: 8192,
          temperature: 0.2,
          maxTokens: 2048,
        },
      });
      const mainModel = await db.prisma.model.create({
        data: {
          providerId: fbProvider.id,
          modelId: 'main-llm',
          type: 'llm',
        },
      });
      const mainRow = await db.prisma.model.update({
        where: { id: mainModel.id },
        data: { fallbackModelId: fbModel.id },
      });

      const made: Array<{
        providerId: number;
        modelId: string;
        options?: { temperature?: number; maxTokens?: number };
      }> = [];
      const runner = new ChatRunnerService(db.prisma, {
        modelFactory: (provider, modelId, options) => {
          made.push({
            providerId: (provider as { baseUrl?: string }).baseUrl?.includes(
              '9/v1',
            )
              ? fbProvider.id
              : -1,
            modelId,
            options,
          });
          return new ScriptedChatModel([]);
        },
        config: () => ({
          dataRoot: dirs.dataRoot,
          allowDangerousTools: false,
          deleteProtection: true,
          accessMode: 'default' as const,
        }),
      });
      const plan = await (
        runner as unknown as { loadFallbackModel: LoadFallback }
      ).loadFallbackModel(mainRow, 1, [{ maxTokens: 4096 }]);
      // 构造：备选行 temperature 0.2 基层 + assistant 上层 maxTokens 4096
      expect(made.at(-1)).toMatchObject({
        modelId: 'fb-llm',
        options: { temperature: 0.2, maxTokens: 4096 },
      });
      // plan：备选自身窗口（server Provider 无 contextWindow 列，model 显式 8192）
      expect(plan?.contextWindow).toBe(8192);
      expect(plan?.params).toEqual({ temperature: 0.2, maxTokens: 4096 });

      // 修复环 Minor 2：构造抛错（comfyui 备选 provider → COMFYUI_NOT_CHAT 等）
      // 降级 undefined——备选不可用不毁主路径
      const throwing = new ChatRunnerService(db.prisma, {
        modelFactory: () => {
          throw Object.assign(new Error('ComfyUI 服务商无对话能力'), {
            code: 'COMFYUI_NOT_CHAT',
          });
        },
        config: () => ({
          dataRoot: dirs.dataRoot,
          allowDangerousTools: false,
          deleteProtection: true,
          accessMode: 'default' as const,
        }),
      });
      await expect(
        (
          throwing as unknown as { loadFallbackModel: LoadFallback }
        ).loadFallbackModel(mainRow, 1, []),
      ).resolves.toBeUndefined();
    }, 10000);
  });

  // ---------- 首步溢出恢复（CH15）：桌面 tests/ai/chat.service.test.ts 同名组的 twin ----------

  /**
   * 首步溢出恢复（CH15）：用户发送的回合首步即溢出（零可见块 + 错误码
   * CONTEXT_OVERFLOW）→ 编排器暂挂（不落行、不推终态）→ 服务层走一次压缩轮
   * （trigger auto、不经手动压缩的结算）→ 成功后发提示、不落新输入重跑本回合
   * （regenerate、不再暂挂）；失败 / 没有可摘要的内容照常报溢出错误；被停止推
   * finish + warning 提示。恢复用的压缩轮对控制端静默——摘要轮的增量、它自己
   * 的终态与失败 / 抛错后补发的静默 error 都不外发，一次发送只有一个终态。
   * 真临时库：落库回写、回滚删行、压缩态写回会话
   */
  describe('首步溢出恢复（CH15）', () => {
    /** 首步溢出的上游报错（Anthropic 形态：HTTP 400 + prompt is too long） */
    const overflowError = () =>
      Object.assign(
        new Error('prompt is too long: 215001 tokens > 200000 maximum'),
        { status: 400 },
      );
    /** 首步溢出的脚本步：零可见块后上游抛错 */
    const overflowTurn = (): StepScript => ({
      steps: [],
      error: overflowError(),
    });
    const say = (delta: string): StepScript => ({
      steps: [{ kind: 'text', delta }],
    });
    /** 终态 chunk 的标签（非终态不出现）：finish / error(quiet):码 / notice:码 */
    const terminalLabel = (chunk: ChatStreamChunk): string[] =>
      chunk.type === 'finish'
        ? ['finish']
        : chunk.type === 'error'
          ? [`error${chunk.quiet ? '(quiet)' : ''}:${chunk.errorCode}`]
          : chunk.type === 'notice'
            ? [`notice:${chunk.code}`]
            : [];
    /** chunk 流的读法：终态序列、全部 error chunk（静默后一次发送至多一个
     *  error 终态——摘要轮自己的 quiet error 不再外发，出现即是回归）、提示 */
    const tapOf = (chunks: ChatStreamChunk[]) => ({
      terminals: () => chunks.flatMap(terminalLabel),
      errorChunks: () => chunks.filter((chunk) => chunk.type === 'error'),
      notices: () => chunks.filter((chunk) => chunk.type === 'notice'),
    });
    /** 待摘要的长历史：一轮超长问答（两条 2 万 CJK 字符——两种计数口径下都超出
     *  保留窗口预算：seedSession 模型窗口 8192 → 约 2000 token）；用户这条消息
     *  其后就是末轮，进保留窗口。返回落库行（按落序） */
    const seedLongTurn = async (
      sessionId: number,
    ): Promise<Array<{ id: number }>> => {
      const script: Array<[string, string]> = [
        ['user', '巨'.repeat(20000)],
        ['assistant', '巭'.repeat(20000)],
      ];
      const rows: Array<{ id: number }> = [];
      for (const [role, text] of script) {
        const blocks = JSON.stringify([{ type: 'text', text }]);
        rows.push(
          await db.prisma.messageRecord.create({
            data: { sessionId, role, blocks },
            select: { id: true },
          }),
        );
      }
      return rows;
    };
    /** 会话的消息行（按 id 升序） */
    const rowsOf = (sessionId: number) =>
      db.prisma.messageRecord.findMany({
        where: { sessionId },
        orderBy: { id: 'asc' },
      });
    /** 行的首个文本块 */
    const textOf = (row: { blocks: string }): string =>
      (JSON.parse(row.blocks) as Array<{ text: string }>)[0].text;
    /** 本次落的用户行（id 在既有历史之后；压缩指令行除外）的文本 */
    const userTexts = async (
      sessionId: number,
      sinceId: number,
    ): Promise<string[]> =>
      (await rowsOf(sessionId))
        .filter(
          (row) =>
            row.id > sinceId &&
            row.role === 'user' &&
            !isCompactDirective(textOf(row)),
        )
        .map(textOf);
    /** 落库的压缩指令行的文本 */
    const directiveTexts = async (sessionId: number): Promise<string[]> =>
      (await rowsOf(sessionId))
        .filter((row) => row.role === 'user' && isCompactDirective(textOf(row)))
        .map(textOf);
    /** 带错误的 assistant 行 */
    const errorRows = async (sessionId: number) =>
      (await rowsOf(sessionId)).filter(
        (row) => row.role === 'assistant' && !!row.error,
      );
    /** 会话行的压缩态四列 */
    const stateOf = async (sessionId: number) => {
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
    /** LangChain MessageContent → 纯文本（字符串原样；文本块数组按块拼接） */
    const fedText = (message: BaseMessage): string =>
      typeof message.content === 'string'
        ? message.content
        : message.content
            // eslint-disable-next-line @typescript-eslint/no-base-to-string -- 断言取 LangChain MessageContent 的字符串形态（桌面 vitest 无此规则）
            .map((part) => String((part as { text?: unknown }).text ?? ''))
            .join('\n');
    /** 发送一条「放不下」的消息，收回全部 chunk */
    const sendTooLong = async (
      runner: ChatRunnerService,
      sessionId: number,
    ): Promise<ChatStreamChunk[]> => {
      const chunks: ChatStreamChunk[] = [];
      await runner.run({
        sessionId,
        content: '这条消息放不下',
        onChunk: (chunk) => chunks.push(chunk),
      });
      return chunks;
    };
    /** 直构 runner 的配置（夹具 makeRunner 同款） */
    const runnerConfig = () => ({
      dataRoot: dirs.dataRoot,
      allowDangerousTools: false,
      deleteProtection: true,
      accessMode: 'default' as const,
    });
    /** 带会话记录门面的 runner（转录断言用——夹具 makeRunner 不带记录面） */
    const makeTranscriptRunner = (scripts: StepScript[]) => {
      const transcripts = new SessionTranscriptService(db.prisma, {
        dataRoot: dirs.dataRoot,
        appVersion: 'test',
      });
      const model = new ScriptedChatModel(scripts);
      const runner = new ChatRunnerService(
        db.prisma,
        { modelFactory: () => model, config: runnerConfig },
        transcripts,
      );
      return { runner, model, transcripts };
    };
    /** 会话记录文件里的 turn_end 记录（读前先经 touch 冲刷同会话尾链） */
    const turnEndsOf = async (
      transcripts: SessionTranscriptService,
      sessionId: number,
    ): Promise<TurnEndRecord[]> => {
      await transcripts.touch(sessionId);
      const records = parseTranscriptText(
        readFileSync(
          join(dirs.dataRoot, 'transcripts', `${sessionId}.jsonl`),
          'utf8',
        ),
      ).records;
      return records.filter(
        (record): record is TurnEndRecord => record.type === 'turn_end',
      );
    };

    it('首步溢出：不落错误行、没有 error 终态；压缩成功后重跑成功', async () => {
      const { session } = await seedSession(db, dirs);
      const seeded = await seedLongTurn(session.id);
      const { runner, model } = makeRunner(db, dirs, [
        overflowTurn(),
        say('摘要正文'),
        say('重跑后的回答'),
      ]);
      const chunks = await sendTooLong(runner, session.id);
      const tap = tapOf(chunks);
      expect(model.calls).toBe(3);
      // 没有 error 终态；终态序列 = 恢复提示 → 重跑轮的 finish（用户回合以一次
      // finish 收尾）
      expect(tap.errorChunks()).toEqual([]);
      expect(tap.terminals()).toEqual([
        'notice:CONTEXT_OVERFLOW_RECOVERED',
        'finish',
      ]);
      expect(tap.notices()).toEqual([
        { type: 'notice', code: 'CONTEXT_OVERFLOW_RECOVERED', level: 'info' },
      ]);
      // 整条 chunk 流就这三条：恢复用的压缩轮对控制端静默——摘要轮的增量与
      // 它自己的 finish 都不外发（一次发送只有一个终态）；提示在重跑之前
      expect(chunks).toEqual([
        { type: 'notice', code: 'CONTEXT_OVERFLOW_RECOVERED', level: 'info' },
        { type: 'text-delta', text: '重跑后的回答' },
        { type: 'finish' },
      ]);
      // 第 3 次调用 = 新摘要 + 用户这条消息（旧的原始历史不在）
      const rerun = model.callsLog[2].messages;
      expect(rerun[0].getType()).toBe('system');
      expect(fedText(rerun[0])).toContain('摘要正文');
      const fed = rerun.filter((message) => message.getType() !== 'system');
      expect(fed.map((message) => message.getType())).toEqual(['human']);
      expect(fedText(fed[0])).toContain('这条消息放不下');
      expect(fedText(fed[0])).not.toContain('巨');
      // 用户行只落一次；指令行是自动压缩指令；压缩态一次写入、窗口含用户
      // 这条消息（窗口 = (长答, 用户这条消息]）
      expect(await userTexts(session.id, seeded[1].id)).toEqual([
        '这条消息放不下',
      ]);
      expect(await directiveTexts(session.id)).toEqual([
        AUTO_COMPACT_DIRECTIVE,
      ]);
      const userRow = (await rowsOf(session.id))[2];
      // 压缩点 = 摘要行（本轮落的第三行：用户行、指令行之后）
      const state = await stateOf(session.id);
      expect(state.summary).toContain('摘要正文');
      expect(state.compactedUpToId).toBe((await rowsOf(session.id))[4].id);
      expect(state.compactedKeptFromId).toBe(seeded[1].id);
      expect(state.compactedKeptToId).toBe(userRow.id);
      expect(await errorRows(session.id)).toEqual([]);
      // 恢复段结束槽位已释放
      expect(runner.stop(session.id)).toBe(false);
    }, 20000);

    it('压缩失败 → error 终态一次（CONTEXT_OVERFLOW）、错误行落库、没有 COMPACT_FAILED', async () => {
      const { session } = await seedSession(db, dirs);
      const seeded = await seedLongTurn(session.id);
      const { runner, model } = makeRunner(db, dirs, [
        overflowTurn(),
        { steps: [], error: new Error('SUMMARY_BROKEN') },
      ]);
      const chunks = await sendTooLong(runner, session.id);
      const tap = tapOf(chunks);
      expect(model.calls).toBe(2);
      // 终态序列 = 暂挂轮照普通错误轮推的终态 error 一次——摘要轮自己的静默
      // error 不再外发
      expect(tap.terminals()).toEqual(['error:CONTEXT_OVERFLOW']);
      expect(tap.errorChunks()).toHaveLength(1);
      // 整条 chunk 流就这一条：终态 error 不带 quiet、文案是上游原文（与落库行
      // 同源）；没有摘要轮的半截增量
      expect(chunks).toEqual([
        {
          type: 'error',
          errorCode: 'CONTEXT_OVERFLOW',
          message: 'prompt is too long: 215001 tokens > 200000 maximum',
        },
      ]);
      // 不发失败提示、不发「不需要压缩」
      expect(tap.notices()).toEqual([]);
      // 带错误的 assistant 行恰一条（摘要轮的残文行已随指令行回滚）
      const errors = await errorRows(session.id);
      expect(errors).toHaveLength(1);
      expect(errors[0].blocks).toBe('[]');
      expect(errors[0].error).toContain('prompt is too long');
      // 回滚：最终行里没有指令行；用户行照旧；压缩态没写
      expect(await directiveTexts(session.id)).toEqual([]);
      expect(await userTexts(session.id, seeded[1].id)).toEqual([
        '这条消息放不下',
      ]);
      expect((await stateOf(session.id)).summary).toBeNull();
      expect(runner.stop(session.id)).toBe(false);
    }, 20000);

    it('压缩被停止 → finish + warning 提示，不重跑', async () => {
      const { session } = await seedSession(db, dirs);
      const seeded = await seedLongTurn(session.id);
      const { runner, model } = makeRunner(db, dirs, [
        overflowTurn(),
        say('摘要正文'),
        say('不该重跑'),
      ]);
      // 摘要轮的模型调用起跑时按「停止」（摘要轮对控制端静默，计时点只能从
      // 模型侧定）：此刻压缩轮在飞——槽位里就是本流重注册的控制器，stop 落得到
      // （槽位空着的话 stop 返回 false、压缩会成功并重跑，下面的断言即红）
      let stopResult: boolean | undefined;
      model.onCall = (index) => {
        if (index === 1 && stopResult === undefined) {
          stopResult = runner.stop(session.id);
        }
      };
      const chunks = await sendTooLong(runner, session.id);
      const tap = tapOf(chunks);
      expect(stopResult).toBe(true);
      expect(model.calls).toBe(2);
      // 终态序列 = 暂挂轮的 finish → 被停止提示；没有 error；整条 chunk 流就这
      // 两条（摘要轮的增量与它自己的 finish 不外发）
      expect(tap.terminals()).toEqual([
        'finish',
        'notice:CONTEXT_OVERFLOW_RECOVER_STOPPED',
      ]);
      expect(chunks).toEqual([
        { type: 'finish' },
        {
          type: 'notice',
          code: 'CONTEXT_OVERFLOW_RECOVER_STOPPED',
          level: 'warning',
        },
      ]);
      expect(tap.notices()).toEqual([
        {
          type: 'notice',
          code: 'CONTEXT_OVERFLOW_RECOVER_STOPPED',
          level: 'warning',
        },
      ]);
      expect(tap.errorChunks()).toEqual([]);
      // 没有重跑：库里只有用户行（指令行与摘要行已回滚）、压缩态没写
      expect(await userTexts(session.id, seeded[1].id)).toEqual([
        '这条消息放不下',
      ]);
      expect(await directiveTexts(session.id)).toEqual([]);
      expect(await errorRows(session.id)).toEqual([]);
      expect((await stateOf(session.id)).summary).toBeNull();
      expect(runner.stop(session.id)).toBe(false);
    }, 20000);

    it('摘要轮正常收尾后、提交压缩态的窗口里落下的停止：不发恢复提示、不重跑——与被停止同一个结局，压缩态保留', async () => {
      const { session } = await seedSession(db, dirs);
      const seeded = await seedLongTurn(session.id);
      const { runner, model } = makeRunner(db, dirs, [
        overflowTurn(),
        say('摘要正文'),
        say('不该重跑'),
      ]);
      // 摘要轮已交回（结局已判成功）、压缩态提交的那一步起跑时按「停止」
      const internals = runner as unknown as {
        commitCompaction: (...args: unknown[]) => Promise<void>;
      };
      // tsconfig 关闭 strictBindCallApply——bind 的结果显式标注类型（否则 any）
      const commit = internals.commitCompaction.bind(runner) as (
        ...args: unknown[]
      ) => Promise<void>;
      let stopResult: boolean | undefined;
      jest
        .spyOn(internals, 'commitCompaction')
        .mockImplementation(async (...args) => {
          stopResult = runner.stop(session.id);
          await commit(...args);
        });
      const chunks = await sendTooLong(runner, session.id);
      const tap = tapOf(chunks);
      expect(stopResult).toBe(true);
      expect(model.calls).toBe(2);
      expect(tap.terminals()).toEqual([
        'finish',
        'notice:CONTEXT_OVERFLOW_RECOVER_STOPPED',
      ]);
      expect(chunks).toEqual([
        { type: 'finish' },
        {
          type: 'notice',
          code: 'CONTEXT_OVERFLOW_RECOVER_STOPPED',
          level: 'warning',
        },
      ]);
      expect(tap.notices()).toEqual([
        {
          type: 'notice',
          code: 'CONTEXT_OVERFLOW_RECOVER_STOPPED',
          level: 'warning',
        },
      ]);
      expect(tap.errorChunks()).toEqual([]);
      // 压缩态已提交就保留（它本来就是成功的）：不回滚
      const state = await stateOf(session.id);
      expect(state.summary).toContain('摘要正文');
      expect(state.compactedKeptFromId).toBe(seeded[1].id);
      expect(await directiveTexts(session.id)).toEqual([
        AUTO_COMPACT_DIRECTIVE,
      ]);
      expect(await errorRows(session.id)).toEqual([]);
      expect(runner.stop(session.id)).toBe(false);
    }, 20000);

    it('重跑仍溢出 → 普通错误轮，不再恢复', async () => {
      const { session } = await seedSession(db, dirs);
      await seedLongTurn(session.id);
      const { runner, model } = makeRunner(db, dirs, [
        overflowTurn(),
        say('摘要正文'),
        overflowTurn(),
      ]);
      const chunks = await sendTooLong(runner, session.id);
      const tap = tapOf(chunks);
      expect(model.calls).toBe(3);
      expect(tap.terminals()).toEqual([
        'notice:CONTEXT_OVERFLOW_RECOVERED',
        'error:CONTEXT_OVERFLOW',
      ]);
      expect(tap.errorChunks()).toHaveLength(1);
      // 整条 chunk 流：恢复提示 → 重跑轮的终态 error（摘要轮静默）
      expect(chunks).toEqual([
        { type: 'notice', code: 'CONTEXT_OVERFLOW_RECOVERED', level: 'info' },
        {
          type: 'error',
          errorCode: 'CONTEXT_OVERFLOW',
          message: 'prompt is too long: 215001 tokens > 200000 maximum',
        },
      ]);
      expect(tap.notices()).toEqual([
        { type: 'notice', code: 'CONTEXT_OVERFLOW_RECOVERED', level: 'info' },
      ]);
      expect(await errorRows(session.id)).toHaveLength(1);
      // 成功的压缩不回滚：指令行与摘要行留在库里
      expect(await directiveTexts(session.id)).toEqual([
        AUTO_COMPACT_DIRECTIVE,
      ]);
      expect((await stateOf(session.id)).summary).toContain('摘要正文');
      expect(runner.stop(session.id)).toBe(false);
    }, 20000);

    it('暂挂轮 fail() 落行的 durationMs 只含模型调用耗时——不含其后的压缩耗时', async () => {
      const { session } = await seedSession(db, dirs);
      await seedLongTurn(session.id);
      // 只拨 Date.now（定时器照旧）：摘要轮的模型调用起跑时把时钟拨快一分钟——
      // 耗时在结果到手时记定，压缩轮之后再 fail() 也不变
      // Date.now 是不依赖 this 的静态方法：先存原函数再 spy，spy 后经它取真实时钟
      const realNow: () => number = Date.now;
      let offset = 0;
      const now: jest.Spied<typeof Date.now> = jest.spyOn(Date, 'now');
      now.mockImplementation(() => realNow() + offset);
      const { runner, model } = makeRunner(db, dirs, [
        overflowTurn(),
        {
          steps: [{ kind: 'text', delta: '半截' }],
          error: new Error('SUMMARY_BROKEN'),
        },
      ]);
      model.onCall = (index) => {
        if (index === 1) offset += 60_000;
      };
      try {
        await sendTooLong(runner, session.id);
        expect(model.calls).toBe(2);
        expect(offset).toBe(60_000);
        const [row] = await errorRows(session.id);
        expect(row.durationMs).toBeGreaterThanOrEqual(0);
        expect(row.durationMs).toBeLessThan(60_000);
      } finally {
        now.mockRestore();
      }
    }, 20000);

    it('单轮会话（没有可摘要的内容）→ 不重跑、不落指令行、照常报错', async () => {
      const { session } = await seedSession(db, dirs);
      const { runner, model } = makeRunner(db, dirs, [overflowTurn()]);
      const chunks = await sendTooLong(runner, session.id);
      const tap = tapOf(chunks);
      expect(model.calls).toBe(1);
      expect(tap.terminals()).toEqual(['error:CONTEXT_OVERFLOW']);
      expect(tap.errorChunks()).toHaveLength(1);
      expect(tap.notices()).toEqual([]);
      expect(await directiveTexts(session.id)).toEqual([]);
      expect(await errorRows(session.id)).toHaveLength(1);
      expect(await userTexts(session.id, 0)).toEqual(['这条消息放不下']);
      expect(runner.stop(session.id)).toBe(false);
    }, 20000);

    it('已产出内容后溢出不进恢复', async () => {
      const { session } = await seedSession(db, dirs);
      await seedLongTurn(session.id);
      const { runner, model } = makeRunner(db, dirs, [
        {
          steps: [{ kind: 'text', delta: '半截回答' }],
          error: overflowError(),
        },
      ]);
      const chunks = await sendTooLong(runner, session.id);
      const tap = tapOf(chunks);
      expect(model.calls).toBe(1);
      expect(tap.terminals()).toEqual(['error:CONTEXT_OVERFLOW']);
      expect(tap.notices()).toEqual([]);
      const errors = await errorRows(session.id);
      expect(errors).toHaveLength(1);
      expect(textOf(errors[0])).toBe('半截回答');
      expect(errors[0].error).toContain('prompt is too long');
      expect(await directiveTexts(session.id)).toEqual([]);
    }, 20000);

    it('非 send 轮不进恢复', async () => {
      // 重新生成的回合首步溢出是普通错误轮（regenerate 路径）
      const { session } = await seedSession(db, dirs);
      await seedLongTurn(session.id);
      const { runner, model } = makeRunner(db, dirs, [
        say('第一版'),
        overflowTurn(),
      ]);
      await runner.run({ sessionId: session.id, content: '问题' });
      const chunks: ChatStreamChunk[] = [];
      await runner.regenerate({
        sessionId: session.id,
        onChunk: (chunk) => chunks.push(chunk),
      });
      expect(model.calls).toBe(2);
      expect(tapOf(chunks).terminals()).toEqual(['error:CONTEXT_OVERFLOW']);
      expect(tapOf(chunks).notices()).toEqual([]);
      expect(await directiveTexts(session.id)).toEqual([]);
      expect(await errorRows(session.id)).toHaveLength(1);
      expect(runner.stop(session.id)).toBe(false);
    }, 20000);

    it('恢复用的压缩轮前置段抛错 → 折成失败判定：照常报溢出错误、不外抛、槽位已释放', async () => {
      const { session } = await seedSession(db, dirs);
      const seeded = await seedLongTurn(session.id);
      const { runner, model } = makeRunner(db, dirs, [
        overflowTurn(),
        say('不该被调用'),
      ]);
      // 前置段装配抛错（如 NO_MODEL）：只有恢复用的压缩轮经前置段——首段不经
      jest
        .spyOn(
          runner as unknown as { prepareCompaction: () => Promise<unknown> },
          'prepareCompaction',
        )
        .mockRejectedValue(new Error('NO_MODEL'));
      const chunks = await sendTooLong(runner, session.id);
      const tap = tapOf(chunks);
      expect(model.calls).toBe(1);
      expect(tap.terminals()).toEqual(['error:CONTEXT_OVERFLOW']);
      expect(tap.errorChunks()).toHaveLength(1);
      expect(tap.notices()).toEqual([]);
      expect(await directiveTexts(session.id)).toEqual([]);
      expect(await errorRows(session.id)).toHaveLength(1);
      expect(await userTexts(session.id, seeded[1].id)).toEqual([
        '这条消息放不下',
      ]);
      expect(runner.stop(session.id)).toBe(false);
    }, 20000);

    it('摘要轮编排器抛错 → 回滚后补发的静默 error 同样不外发：终态只有 error CONTEXT_OVERFLOW 一次', async () => {
      const { session } = await seedSession(db, dirs);
      await seedLongTurn(session.id);
      const { runner, model } = makeRunner(db, dirs, [
        overflowTurn(),
        say('半截摘要'),
        say('不该重跑'),
      ]);
      // 摘要轮落 assistant 行时编排器抛错（try 体内逃逸——没有终态 chunk；结算处
      // 在回滚之后补发静默 error）：只拦第一条 assistant 行，暂挂轮 fail() 落的
      // 错误行照常写
      const internals = runner as unknown as {
        appendMessage: (message: {
          role: 'user' | 'assistant';
        }) => Promise<number | undefined>;
      };
      // tsconfig 关闭 strictBindCallApply——bind 的结果显式标注类型（否则 any）
      const append = internals.appendMessage.bind(runner) as (message: {
        role: 'user' | 'assistant';
      }) => Promise<number | undefined>;
      let assistantRows = 0;
      jest.spyOn(internals, 'appendMessage').mockImplementation((message) => {
        if (message.role === 'assistant' && assistantRows++ === 0) {
          return Promise.reject(new Error('ROW_WRITE_FAILED'));
        }
        return append(message);
      });
      const chunks = await sendTooLong(runner, session.id);
      const tap = tapOf(chunks);
      expect(model.calls).toBe(2);
      expect(assistantRows).toBe(2);
      // 整条 chunk 流只有暂挂轮的终态 error：补发的静默 error 不外发
      expect(tap.terminals()).toEqual(['error:CONTEXT_OVERFLOW']);
      expect(chunks).toEqual([
        {
          type: 'error',
          errorCode: 'CONTEXT_OVERFLOW',
          message: 'prompt is too long: 215001 tokens > 200000 maximum',
        },
      ]);
      expect(tap.notices()).toEqual([]);
      // 回滚：指令行不在库里、压缩态没写；错误行照常落
      expect(await directiveTexts(session.id)).toEqual([]);
      expect((await stateOf(session.id)).summary).toBeNull();
      const errors = await errorRows(session.id);
      expect(errors).toHaveLength(1);
      expect(errors[0].error).toContain('prompt is too long');
      expect(runner.stop(session.id)).toBe(false);
    }, 20000);

    it('配了备选模型且两边都溢出 → 同样进恢复；重跑仍两边都溢出 → 普通错误轮，终态 error 与转录带 [fallback retried] 尾缀', async () => {
      const { session, model } = await seedSession(db, dirs);
      await seedLongTurn(session.id);
      // 另建备选模型行、把会话模型的 fallbackModelId 指过去（引擎已试过备选的
      // 那一次——首步溢出的判据只看错误码与可见块，照样暂挂）
      const mainRow = await db.prisma.model.findUniqueOrThrow({
        where: { id: model.id },
      });
      const fbModel = await db.prisma.model.create({
        data: {
          providerId: mainRow.providerId,
          modelId: 'fb-llm',
          type: 'llm',
        },
      });
      await db.prisma.model.update({
        where: { id: model.id },
        data: { fallbackModelId: fbModel.id },
      });
      // 模型工厂同一 scripted 实例：主 / 备各消费脚本一步
      const {
        runner,
        model: scripted,
        transcripts,
      } = makeTranscriptRunner([
        overflowTurn(),
        overflowTurn(),
        say('摘要正文'),
        overflowTurn(),
        overflowTurn(),
      ]);
      const chunks = await sendTooLong(runner, session.id);
      const tap = tapOf(chunks);
      // 五次模型调用：主 / 备各溢出一次 → 摘要轮 → 重跑的主 / 备各溢出一次
      expect(scripted.calls).toBe(5);
      expect(tap.terminals()).toEqual([
        'notice:CONTEXT_OVERFLOW_RECOVERED',
        'error:CONTEXT_OVERFLOW',
      ]);
      // 整条 chunk 流：恢复提示 → 重跑轮的终态 error（备选全灭带尾缀）
      expect(chunks).toEqual([
        { type: 'notice', code: 'CONTEXT_OVERFLOW_RECOVERED', level: 'info' },
        {
          type: 'error',
          errorCode: 'CONTEXT_OVERFLOW',
          message:
            'prompt is too long: 215001 tokens > 200000 maximum [fallback retried]',
        },
      ]);
      // 转录：暂挂轮与重跑轮的 turn_end 都记 error + CONTEXT_OVERFLOW，文案带尾缀
      // （落库的 error 行不带尾缀是存量分叉，不在这里断言）；中间是摘要轮
      const ends = await turnEndsOf(transcripts, session.id);
      expect(ends.map((end) => [end.status, end.errorCode])).toEqual([
        ['error', 'CONTEXT_OVERFLOW'],
        ['completed', undefined],
        ['error', 'CONTEXT_OVERFLOW'],
      ]);
      expect(ends[0].errorMessage).toMatch(/\[fallback retried\]$/);
      expect(ends[2].errorMessage).toMatch(/\[fallback retried\]$/);
      expect(await errorRows(session.id)).toHaveLength(1);
      expect(runner.stop(session.id)).toBe(false);
    }, 20000);
  });
});

// ---------- B2 批 Task 6：B4 批间发现补装——server 面 anthropic 缓存断点 ----------
// 形态对齐 mirror tests/ai/chat-cache-control.test.ts A1/A2 锚：请求面快照
// （scripted 假模型实收消息）断言 system 尾块 + conversation 末 user turn
// 携 ephemeral cache_control；非 anthropic 族请求面零 cache_control。

describe('ChatRunnerService anthropic 缓存断点（B4 T4 mirror 补装，B2 T6）', () => {
  let db: TestDb;
  let dirs: TestDirs;

  beforeAll(async () => {
    db = await createTestDb();
    dirs = makeDirs();
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
    dirs.cleanup();
  });

  /** anthropic 链夹具：anthropic provider + assistant（system 锚文本）绑定
   *  会话；scripted 模型覆写 _llmType 为 anthropic 族（引擎二次门控命中） */
  async function seedAnthropicSession(): Promise<{ sessionId: number }> {
    const provider = await db.prisma.provider.create({
      data: {
        name: 'p-anthropic',
        type: 'anthropic',
        baseUrl: 'http://localhost:9/v1',
        apiKey: 'sk-ant',
        userId: 1,
      },
    });
    const model = await db.prisma.model.create({
      data: {
        providerId: provider.id,
        modelId: 'claude-x',
        name: 'Claude',
        contextWindow: 8192,
        type: 'llm',
        enabled: true,
      },
    });
    const assistant = await db.prisma.assistant.create({
      data: { name: 'cache-assist', systemPrompt: '稳定 system 字节锚' },
    });
    const workspace = await db.prisma.workspace.create({
      data: {
        name: `ws-anthropic-${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
        directoryPath: dirs.workspace,
        defaultModelId: model.id,
        userId: 1,
      },
    });
    const session = await db.prisma.sessionRecord.create({
      data: {
        workspaceId: workspace.id,
        currentModelId: model.id,
        assistantId: assistant.id,
        title: 't',
        userId: 1,
      },
    });
    return { sessionId: session.id };
  }

  it('anthropic 族：cacheControl 门控装配 system 尾块 + conversation 末 user turn 断点（请求面快照，文本逐字节保真）', async () => {
    const { sessionId } = await seedAnthropicSession();
    // scripted 假模型覆写 _llmType 为 anthropic 族（引擎侧 isAnthropicFamily
    // 二次门控命中——mirror scriptedAs 同款）
    const scripted = new ScriptedChatModel([
      {
        steps: [{ kind: 'text', delta: '答' }],
        usage: { input: 40, output: 4 },
      },
    ]);
    (scripted as unknown as { _llmType: () => string })._llmType = () =>
      'anthropic';
    const { runner, model } = makeRunner(db, dirs, scripted);
    // 发送前捕获组装 system（断点文本逐字节保真的对照基准；无自动化
    // run 行/个性化默认 = 组装确定性）
    const internals = runner as unknown as RunnerInternals;
    const captured = await internals.assembleContext(sessionId, 1);

    await runner.run({ sessionId, content: '打个招呼' });

    const first = model.seenInputs[0];
    // system 尾块断点：单文本块承载全量 system 并标 ephemeral，文本保真
    const systemMsg = first[0] as {
      content: Array<{ type: string; text: string; cache_control?: unknown }>;
      constructor: { name: string };
    };
    expect(systemMsg.constructor.name).toBe('SystemMessage');
    expect(systemMsg.content).toEqual([
      {
        type: 'text',
        text: captured.systemWithSummary,
        cache_control: { type: 'ephemeral' },
      },
    ]);
    // conversation 末 user turn 断点：末条 HumanMessage 最后文本块标 ephemeral
    const lastMsg = first[first.length - 1] as unknown as {
      constructor: { name: string };
      content: Array<{ type: string; text?: string; cache_control?: unknown }>;
    };
    expect(lastMsg.constructor.name).toBe('HumanMessage');
    const lastPart = lastMsg.content[lastMsg.content.length - 1];
    expect(lastPart.cache_control).toEqual({ type: 'ephemeral' });
    expect(lastPart.text).toContain('打个招呼');
    // 恰两处断点（system + conversation 末 turn），无第三处污染
    expect(JSON.stringify(first).split('cache_control').length - 1).toBe(2);
  }, 15000);

  it('anthropic 族：摘要请求不带缓存断点（一次性请求不值得写缓存）；普通回合照旧带', async () => {
    const { sessionId } = await seedAnthropicSession();
    // 有可摘要的内容才会跑摘要轮（前置段对空会话直接跳过）
    await appendCompactableHistory(db, sessionId);
    // 两次调用：先普通回合、后压缩摘要轮——同一个 anthropic 族假模型
    const scripted = new ScriptedChatModel([
      {
        steps: [{ kind: 'text', delta: '答' }],
        usage: { input: 40, output: 4 },
      },
      { steps: [{ kind: 'text', delta: '摘要' }] },
    ]);
    (scripted as unknown as { _llmType: () => string })._llmType = () =>
      'anthropic';
    const { runner, model } = makeRunner(db, dirs, scripted);

    await runner.run({ sessionId, content: '打个招呼' });
    await runner.compact({ sessionId });

    expect(model.callsLog).toHaveLength(2);
    // 普通回合照旧：恰两处断点
    expect(
      JSON.stringify(model.callsLog[0].messages).split('cache_control').length -
        1,
    ).toBe(2);
    // 摘要请求轮：system 是固定的摘要提示词、请求面零 cache_control
    const summaryCall = model.callsLog[1];
    expect(summaryCall.messages[0].content).toBe(SUMMARY_SYSTEM_PROMPT);
    expect(JSON.stringify(summaryCall.messages)).not.toContain('cache_control');
  }, 15000);

  it('openai-compatible 族：cacheControl 不传——请求面零 cache_control（Review Focus 4）', async () => {
    const { session } = await seedSession(db, dirs);
    const { runner, model } = makeRunner(db, dirs, [
      { steps: [{ kind: 'text', delta: '答' }] },
    ]);

    await runner.run({ sessionId: session.id, content: '打个招呼' });

    expect(JSON.stringify(model.seenInputs[0])).not.toContain('cache_control');
  }, 15000);
});

describe('ChatRunnerService 审批挂起持久化（A1 批 Task 5）', () => {
  let db: TestDb;
  let dirs: TestDirs;

  beforeAll(async () => {
    db = await createTestDb();
    dirs = makeDirs();
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
    dirs.cleanup();
  });

  it('恢复审批决议续跑：restore 扫行 → approve 命中 → 决议指令新流 + 双源删行', async () => {
    const { session } = await seedSession(db, dirs);
    // 模拟进程重启后的存量挂起行（重启前 request 落库、原流已死）
    await db.prisma.approvalPending.create({
      data: {
        toolCallId: 'r-resume',
        sessionId: session.id,
        userId: 1,
        toolName: 'bash',
        argSummary: 'bash → git push',
        messageId: null,
      },
    });
    const chunks: ChatStreamChunk[] = [];
    const model = new ScriptedChatModel([
      {
        steps: [{ kind: 'text' as const, delta: '已继续' }],
        usage: { input: 2, output: 3 },
      },
    ]);
    const runner = new ChatRunnerService(db.prisma, {
      modelFactory: () => model,
      config: () => ({
        dataRoot: dirs.dataRoot,
        allowDangerousTools: false,
        deleteProtection: true,
        accessMode: 'default' as const,
      }),
      onContinuationChunk: (_sessionId, chunk) => chunks.push(chunk),
    });
    // 重启恢复：扫行重建内存表（无活流等待者）
    await runner.restorePendingApprovals();
    // 决议命中恢复行：删行 + 以决议指令续跑新流（消息级重建）——
    // 续跑 fire-and-forget，轮询等双消息落库（waitFor 仅收同步断言）
    expect(runner.approve('r-resume', true)).toBe(true);
    const deadline = Date.now() + 10_000;
    let rows: Array<{ role: string; blocks: string }> = [];
    // 轮询退出条件含 finish chunk（CI 慢 runner 竞态修复 2026-12-03）：
    // 实现侧 assistant 落库在 try 段、终态 chunk 在 finally 后推（先删
    // thread 再推 finish——A2 批 Task 4 时序裁定），慢机上清理耗时拉长
    // 两事件间隔——只等落库就断言 finish 会先于 finish 推送执行而红
    const finishArrived = () => chunks.some((chunk) => chunk.type === 'finish');
    for (;;) {
      rows = await db.prisma.messageRecord.findMany({
        where: { sessionId: session.id },
        orderBy: { id: 'asc' },
      });
      if ((rows.length >= 2 && finishArrived()) || Date.now() > deadline) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    // 决议 = 新用户输入：[审批决议] 指令落 user 消息行
    expect(rows[0].role).toBe('user');
    const blocks = JSON.parse(rows[0].blocks) as Array<{
      type: string;
      text?: string;
    }>;
    expect(blocks.at(-1)?.text).toContain('[审批决议]');
    expect(blocks.at(-1)?.text).toContain('已批准');
    expect(blocks.at(-1)?.text).toContain('bash：bash → git push');
    // 新流收尾：assistant 回复落库
    expect(rows[1].role).toBe('assistant');
    // 续跑 chunk 经 onContinuationChunk 出口（在线控制端可见）
    expect(chunks.some((chunk) => chunk.type === 'finish')).toBe(true);
    // 双源一致性：挂起行随决议删除
    expect(await db.prisma.approvalPending.count()).toBe(0);
  }, 30_000);

  it('会话删除清理联动：delete 事务一并删挂起行', async () => {
    const { session } = await seedSession(db, dirs);
    await db.prisma.approvalPending.create({
      data: {
        toolCallId: 'r-del',
        sessionId: session.id,
        userId: 1,
        toolName: 'write',
        argSummary: 'write → x.txt',
        messageId: null,
      },
    });
    const repo = new SessionRepository(db.prisma);
    await repo.delete(session.id);
    expect(await db.prisma.approvalPending.count()).toBe(0);
  }, 15_000);
});

/**
 * 扣下 finish 之后编排器异常逃逸的兜底（closeHeldTurn——桌面 chat.service 同名
 * 同义；一次发送一次终态 ST 的收口）：真编排器推完终态 chunk 之后只剩 return，
 * 这条路径生产不可达，但「过界之后一定有终态」的不变量不依赖这一点——被扣的
 * finish 此时没人补（回合包装层的补推只对已登记的过界动手），不兜底就是零终态。
 * 编排器换成「onStreamEnd → evaluateStop → 推 finish → 抛错」的替身（桌面
 * tests/ai/chat-hooks.test.ts 的 rejectAfterEmit 同款）；Stop 评估经 hook 门面
 * 替身给出续跑指令（finish 才会被发射口扣下）。真临时库——run 的落库段照常
 */
describe('ChatRunnerService 扣下 finish 之后编排器异常逃逸的兜底（closeHeldTurn，桌面同构）', () => {
  let db: TestDb;
  let dirs: TestDirs;

  beforeAll(async () => {
    db = await createTestDb();
    dirs = makeDirs('tianshu-chat-held-');
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
    dirs.cleanup();
  });

  // 编排器替身挂在模块出口上（jest.spyOn）：每条用例后还原
  afterEach(() => {
    jest.restoreAllMocks();
  });

  /** 一次发送收到的「终态与过界」序列（桌面 chat-hooks 的 marks 同款）：
   *  round-end:原因 / finish / error[(quiet)]:码——增量与其它类型不出现 */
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

  /** 编排器替身：收尾序列 = onStreamEnd → evaluateStop（未中止时）→ 推 finish
   *  （经服务层发射口——将续跑的轮次在那里按 ST3 扣下）→ rejectAfterEmit 非空
   *  即抛出（真身不可达：推完终态 chunk 之后只剩 return）。不交回回合结局 */
  const stubOrchestrator = () => {
    const stub = { rejectAfterEmit: null as null | Error };
    jest
      .spyOn(chatStreamOrchestrator, 'streamAndPersist')
      .mockImplementation(
        async (sessionId, _userId, abort, options, _resume, deps) => {
          deps.onStreamEnd(sessionId);
          if (deps.evaluateStop && !abort.signal.aborted) {
            await deps.evaluateStop();
          }
          options.onChunk?.({ type: 'finish' });
          if (stub.rejectAfterEmit) throw stub.rejectAfterEmit;
          return undefined as never;
        },
      );
    return stub;
  };

  /** 让 finish 被扣下的最小 hook 门面替身（桌面 chat-hooks.test.ts 的 fakeHooks
   *  同款——只有服务层用到的六个面）：stop 回续跑指令 = 这一轮的 finish 被扣下。
   *  异步面一律 `Promise.resolve`（本仓 eslint 开 require-await，无 await 的
   *  async 箭头是 error） */
  const makeHooks = () => {
    const stop = jest.fn((): Promise<{ continuation: string } | null> =>
      Promise.resolve(null),
    );
    const hooks = {
      stop,
      lastAssistantId: jest.fn(() => Promise.resolve(null)),
      residentContext: jest.fn(() => undefined),
      onTurnStart: jest.fn(() => Promise.resolve(undefined)),
      systemMessage: jest.fn(),
      userPromptSubmit: jest.fn(() => Promise.resolve({})),
    };
    return { stop, hooks: hooks as unknown as HookService };
  };

  /** 带上 hook 门面替身直构 runner（夹具的 makeRunner 不带 hook 面）——编排器
   *  是替身，模型不会被调用 */
  const makeHeldRunner = (hooks: HookService) =>
    new ChatRunnerService(
      db.prisma,
      {
        modelFactory: () => new ScriptedChatModel([]),
        config: () => ({
          dataRoot: dirs.dataRoot,
          allowDangerousTools: false,
          deleteProtection: true,
          accessMode: 'default',
        }),
      },
      undefined,
      hooks,
    );

  /** 跑一次发送并收集 chunk 流；编排器抛出的错误原样上抛到调用方 */
  const runAndCollect = async (
    runner: ChatRunnerService,
    sessionId: number,
    entry?: { failureTerminal?: 'caller' },
  ) => {
    const chunks: ChatStreamChunk[] = [];
    await expect(
      runner.run(
        {
          sessionId,
          content: '写文章',
          onChunk: (chunk) => chunks.push(chunk),
        },
        entry,
      ),
    ).rejects.toThrow('boom');
    return chunks;
  };

  it('普通入口：编排器扣下 finish 之后异常逃逸——兜底补推带 quiet 的终态 error，终态恰一个（不兜底就是零终态）', async () => {
    const { session } = await seedSession(db, dirs);
    const sessionId = session.id;
    const { hooks, stop } = makeHooks();
    stop.mockResolvedValueOnce({ continuation: '继续' });
    const runner = makeHeldRunner(hooks);
    stubOrchestrator().rejectAfterEmit = new Error('boom');
    const chunks = await runAndCollect(runner, sessionId);
    // 这一轮的 finish 已按续跑扣下、还没过界（包装层的补推只对已登记的过界
    // 动手）——被扣的终态由 runTurn 的 catch 兜底，控制端收到的终态恰一个
    expect(marksOf(chunks)).toEqual(['error(quiet):UNKNOWN']);
    expect(chunks).toEqual([
      { type: 'error', errorCode: 'UNKNOWN', message: 'boom', quiet: true },
    ]);
    expect(runner.stop(sessionId)).toBe(false);
  }, 15_000);

  it('带调用方标记的入口 run(options, { failureTerminal: "caller" })：同场景不补推——流里没有任何终态（终态由调用方发：审批恢复入口的 APPROVAL_RESUME_FAILED）', async () => {
    const { session } = await seedSession(db, dirs);
    const sessionId = session.id;
    const { hooks, stop } = makeHooks();
    stop.mockResolvedValueOnce({ continuation: '继续' });
    const runner = makeHeldRunner(hooks);
    stubOrchestrator().rejectAfterEmit = new Error('boom');
    const chunks = await runAndCollect(runner, sessionId, {
      failureTerminal: 'caller',
    });
    // 带标记的入口在流失败时必发自己的终态 error（APPROVAL_RESUME_FAILED 是
    // 它唯一的失败提示）：兜底若不看标记就是 [error(quiet), 调用方的
    // APPROVAL_RESUME_FAILED] 两个终态（桌面修前的形态）。本用例没有调用方
    // 替身——钉服务层一个终态都不发，尤其没有带 quiet 的 error
    expect(chunks.filter((chunk) => chunk.type === 'error')).toEqual([]);
    expect(marksOf(chunks)).toEqual([]);
    expect(runner.stop(sessionId)).toBe(false);
  }, 15_000);

  it('对照：上一轮已过界的续跑轮走到这里——兜底终态下发时过界登记作废，包装层的 catch 不再补推第二个，终态总数不变（仍恰一个）', async () => {
    const { session } = await seedSession(db, dirs);
    const sessionId = session.id;
    const { hooks, stop } = makeHooks();
    const stub = stubOrchestrator();
    // 首轮正常收尾（finish 扣下、过界）；续跑轮评估 Stop 时上抛就位——推完
    // finish（扣下）之后异常逃逸
    stop
      .mockResolvedValueOnce({ continuation: '继续' })
      .mockImplementationOnce(() => {
        stub.rejectAfterEmit = new Error('boom');
        return Promise.resolve({ continuation: '再继续' });
      });
    const runner = makeHeldRunner(hooks);
    const chunks = await runAndCollect(runner, sessionId);
    // 兜底终态与过界补推不重叠：[round-end, error(quiet)]——恰一个终态
    expect(marksOf(chunks)).toEqual([
      'round-end:continuation',
      'error(quiet):UNKNOWN',
    ]);
    expect(
      chunks.filter(
        (chunk) => chunk.type === 'finish' || chunk.type === 'error',
      ),
    ).toHaveLength(1);
    expect(runner.stop(sessionId)).toBe(false);
  }, 15_000);
});
