// 审批消费批 Task 3（2026-11-29）：server resume-first 与恢复面接线实证。
// server chat 无 checkpoint 面（装配不注 saver——checkpoint-store 为 graph
// 域，见 chat-resume-degrade.spec A 组头注），resume-first 按实况裁定为
// 降级链形态：恢复行决议 preseedDecision（一级+二级键）先行 → 续新流
// （server 唯一形态）→ 失败 APPROVAL_RESUME_FAILED。四组锚：
// ① resume-first 直通：恢复行决议后续流重触发同签名工具经预注入直通
//   （不重挂起、不落行、工具真实执行——决议跨中断传递）
// ② 异参 miss 照常挂起：同工具异参摘要不命中——重挂审批等远程决议
// ③ 失败降级：续流 run 失败（模型缺失）→ APPROVAL_RESUME_FAILED error chunk
// ④ listRestored 接线：listPendingApprovals wire 形透出（活流挂起不在内
//   ——两源不重叠；session/status 端点数据源）
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import { join } from 'node:path';
import { approvalArgsDigest } from '@tianshu/core';
import type { ChatStreamChunk } from '@tianshu/protocol';
import { ChatRunnerService } from 'src/core/chat-runner.service';
import { ApprovalCoordinator } from 'src/core/tools/approval';
import {
  ScriptedChatModel,
  type StepScript,
} from '../helpers/scripted-chat-model';
import { createTestDb, type TestDb } from '../support/test-db';
import { waitFor, waitForAsync } from '../support/wait-for';
import { makeDirs, seedSession, type TestDirs } from '../support/chat-fixture';

/** 私有成员经类型收窄取用面（挂起计数断言用） */
type RunnerInternals = { approvals: ApprovalCoordinator };

/** error 变体的类型谓词（find 收窄用；expect().toBeDefined() 不收窄类型） */
const isErrorChunk = (
  chunk: ChatStreamChunk,
): chunk is Extract<ChatStreamChunk, { type: 'error' }> =>
  chunk.type === 'error';

/** 每用例独立临时库/目录（互不污染 restore 语义），用毕即弃 */
async function makeCase() {
  const db = await createTestDb();
  const dirs = makeDirs('tianshu-approval-resume-');
  return {
    db,
    dirs,
    cleanup: async () => {
      await db.cleanup();
      dirs.cleanup();
    },
  };
}

/** 审批行随决议的删除是 fire-and-forget（approval.ts deleteRow），终态 chunk
 *  可能先到——等行消失再断言（LD 批终审修复波，台账 P2-2） */
async function expectNoPendingRow(db: TestDb): Promise<void> {
  await waitForAsync(async () => {
    expect(await db.prisma.approvalPending.count()).toBe(0);
  });
}

/** 恢复行造数（重启前落库形态：T1 摘要列在座） */
async function seedPendingRow(
  db: TestDb,
  meta: {
    toolCallId: string;
    sessionId: number;
    toolName: string;
    argSummary: string;
    argsDigest: string | null;
  },
): Promise<void> {
  await db.prisma.approvalPending.create({
    data: {
      toolCallId: meta.toolCallId,
      sessionId: meta.sessionId,
      userId: 1,
      toolName: meta.toolName,
      argSummary: meta.argSummary,
      messageId: null,
      argsDigest: meta.argsDigest,
    },
  });
}

/** 手动模式 runner（恢复行决议链的 continuation chunk 经 deps 捕获） */
function makeManualRunner(
  db: TestDb,
  dirs: TestDirs,
  scripts: StepScript[],
  onChunk: (chunk: ChatStreamChunk) => void,
): ChatRunnerService {
  return new ChatRunnerService(db.prisma, {
    modelFactory: () => new ScriptedChatModel(scripts),
    config: () => ({
      dataRoot: dirs.dataRoot,
      allowDangerousTools: false,
      deleteProtection: true,
      accessMode: 'manual',
      approvalTimeoutMs: 5000,
    }),
    onContinuationChunk: (_sessionId, chunk) => onChunk(chunk),
  });
}

describe('server resume-first（审批消费批 Task 3）', () => {
  it('①resume-first 直通：恢复行决议预注入二级键——续流重触发同签名工具直通（不重挂起、工具真实执行）', async () => {
    const { db, dirs, cleanup } = await makeCase();
    try {
      const { session } = await seedSession(db, dirs);
      // 审批面工具选型：write 工作空间内免审（spec §4.4）——审批挂起用例
      // 改走仍在兜底审批面的 rm（run-chat-stream.spec 同款裁定）
      const ARGS = { path: 'r1.txt' };
      const target = join(dirs.workspace, 'r1.txt');
      await fs.writeFile(target, '恢复前内容', 'utf8');
      await seedPendingRow(db, {
        toolCallId: 'old-1',
        sessionId: session.id,
        toolName: 'rm',
        argSummary: 'rm → r1.txt',
        argsDigest: approvalArgsDigest('rm', ARGS),
      });
      const continuationChunks: ChatStreamChunk[] = [];
      const runner = makeManualRunner(
        db,
        dirs,
        [
          // 每次模型调用一个脚本：call1 发起同签名 rm 重触发（预注入二级
          // 直通），call2 收尾文本
          {
            steps: [
              {
                kind: 'tool',
                toolCallId: 'new-1',
                toolName: 'rm',
                input: ARGS,
              },
            ],
            usage: { input: 1, output: 1 },
          },
          {
            steps: [{ kind: 'text', delta: '续跑完成' }],
            usage: { input: 1, output: 1 },
          },
        ],
        (chunk) => continuationChunks.push(chunk),
      );
      await runner.restorePendingApprovals();
      // 恢复行决议：settle 出口删行 + onRestoredDecision → 预注入 → 续新流
      expect(runner.approve('old-1', true)).toBe(true);
      await waitFor(() => {
        expect(
          continuationChunks.some((chunk) => chunk.type === 'finish'),
        ).toBe(true);
      });
      // 直通实证：rm 无人工决议却真实执行（工作空间文件已被移除——批准的
      // rm 跨重启完成）。requestApproval 缺席响应时唯一放行路径即预注入
      // 直通（超时 auto-deny / miss 挂起都不可能执行 rm）；approval-request
      // chunk 在 tool-gate 侧先于协调器查表无条件发出，不作直通信号
      expect(existsSync(target)).toBe(false);
      // 消息级续跑落库：[审批决议] user 消息 + assistant 回复
      const messages = await db.prisma.messageRecord.findMany({
        where: { sessionId: session.id },
        orderBy: { id: 'asc' },
      });
      expect(messages).toHaveLength(2);
      expect(messages[0].role).toBe('user');
      // 解析结果按块的形状落位、直接取字段断言——jest 非对称匹配器的类型是 any，
      // 放进 toEqual 的对象字面量过不了 typed-lint
      const userBlocks = JSON.parse(messages[0].blocks) as Array<{
        type: string;
        text: string;
      }>;
      expect(userBlocks).toHaveLength(1);
      expect(userBlocks[0].type).toBe('text');
      // 块恰有 type / text 两键（LD 批终审修复波补回的隐含约束，台账 P2-2）
      expect(Object.keys(userBlocks[0]).sort()).toEqual(['text', 'type']);
      expect(userBlocks[0].text).toContain('[审批决议]');
      expect(messages[1].role).toBe('assistant');
      // 无残留挂起（预注入消费 + 流收尾 voidAll）
      const internals = runner as unknown as RunnerInternals;
      expect(internals.approvals.pendingCount).toBe(0);
      await expectNoPendingRow(db);
    } finally {
      await cleanup();
    }
  }, 30000);

  it('②异参重触发照常挂起：同工具异参摘要不命中——重挂审批等远程决议（不静默放行）', async () => {
    const { db, dirs, cleanup } = await makeCase();
    try {
      const { session } = await seedSession(db, dirs);
      const ARGS = { path: 'a.txt' };
      await seedPendingRow(db, {
        toolCallId: 'old-2',
        sessionId: session.id,
        toolName: 'rm',
        argSummary: 'rm → a.txt',
        argsDigest: approvalArgsDigest('rm', ARGS),
      });
      const continuationChunks: ChatStreamChunk[] = [];
      const runner = makeManualRunner(
        db,
        dirs,
        [
          // 异 path → 异摘要 → 二级 miss：重挂审批
          {
            steps: [
              {
                kind: 'tool',
                toolCallId: 'new-2',
                toolName: 'rm',
                input: { path: 'b.txt' },
              },
            ],
            usage: { input: 1, output: 1 },
          },
          {
            steps: [{ kind: 'text', delta: '收到拒绝' }],
            usage: { input: 1, output: 1 },
          },
        ],
        (chunk) => continuationChunks.push(chunk),
      );
      await runner.restorePendingApprovals();
      runner.approve('old-2', true);
      await waitFor(() => {
        expect(
          continuationChunks.some((chunk) => chunk.type === 'approval-request'),
        ).toBe(true);
      });
      // 挂起登记晚于 approval-request chunk：agent 侧先读一次
      // lastUserMessageId 才登记（chat-context-assembly 的 requestApproval）。
      // 按登记面等齐再决议——只等 chunk 时，负载下决议可能早于登记，
      // respond 找不到条目返回 false（2026-12-21 终验满负载实证；桌面 twin
      // agent-loop / member-loop 用例同款按 pendingCount 等）
      const internals = runner as unknown as RunnerInternals;
      await waitFor(() => {
        expect(internals.approvals.pendingCount).toBe(1);
      });
      // 远程决议拒绝 → denied 回喂 → 流继续 finish
      expect(runner.approve('new-2', false)).toBe(true);
      await waitFor(() => {
        expect(
          continuationChunks.some((chunk) => chunk.type === 'finish'),
        ).toBe(true);
      });
      // 拒绝语义落地：文件未被删除（挂起审批未直通）
      expect(existsSync(join(dirs.workspace, 'b.txt'))).toBe(false);
      expect(internals.approvals.pendingCount).toBe(0);
      await expectNoPendingRow(db);
    } finally {
      await cleanup();
    }
  }, 30000);

  it('③续跑失败降级：run 失败（模型缺失）→ APPROVAL_RESUME_FAILED error chunk 回传会话视图', async () => {
    const { db, dirs, cleanup } = await makeCase();
    try {
      const { session, model } = await seedSession(db, dirs);
      await seedPendingRow(db, {
        toolCallId: 'old-3',
        sessionId: session.id,
        toolName: 'write',
        argSummary: 'write → b.txt',
        argsDigest: null,
      });
      const continuationChunks: ChatStreamChunk[] = [];
      const runner = makeManualRunner(
        db,
        dirs,
        [{ steps: [{ kind: 'text', delta: '不应到达' }] }],
        (chunk) => continuationChunks.push(chunk),
      );
      await runner.restorePendingApprovals();
      // 模型行删除 → assembleContext NO_MODEL → run 抛出 → 降级失败面
      await db.prisma.model.delete({ where: { id: model.id } });
      expect(runner.approve('old-3', true)).toBe(true);
      await waitFor(() => {
        const errorChunk = continuationChunks.find(isErrorChunk);
        expect(errorChunk).toBeDefined();
        expect(errorChunk?.errorCode).toBe('APPROVAL_RESUME_FAILED');
        // 会话 currentModelId 悬挂 → assembleContext MODEL_OR_PROVIDER_MISSING
        expect(errorChunk?.message).toBe('MODEL_OR_PROVIDER_MISSING');
      });
      // 一次发送一次终态（终审修复波 B1）：没过界的失败包装层不补推——
      // 调用方的 APPROVAL_RESUME_FAILED 是这条流唯一的终态（error chunk 恰
      // 一个、没有 finish；过界之后的那条见 chat-hooks.spec）
      expect(
        continuationChunks.filter((chunk) => chunk.type === 'error'),
      ).toHaveLength(1);
      expect(
        continuationChunks.filter((chunk) => chunk.type === 'finish'),
      ).toHaveLength(0);
      // 行已随 settle 消亡，无残留
      await expectNoPendingRow(db);
    } finally {
      await cleanup();
    }
  }, 30000);

  it('④listRestored 接线：恢复行 wire 形透出（会话隔离；活流挂起不在内——两源不重叠）', async () => {
    const { db, dirs, cleanup } = await makeCase();
    try {
      const { session } = await seedSession(db, dirs);
      const { session: otherSession } = await seedSession(db, dirs);
      await seedPendingRow(db, {
        toolCallId: 'r-4a',
        sessionId: session.id,
        toolName: 'write',
        argSummary: 'write → a.txt',
        argsDigest: null,
      });
      await seedPendingRow(db, {
        toolCallId: 'r-4b',
        sessionId: session.id,
        toolName: 'bash',
        argSummary: 'bash → git push',
        argsDigest: null,
      });
      await seedPendingRow(db, {
        toolCallId: 'r-4c',
        sessionId: otherSession.id,
        toolName: 'write',
        argSummary: 'write → c.txt',
        argsDigest: null,
      });
      const runner = makeManualRunner(db, dirs, [], () => {});
      await runner.restorePendingApprovals();
      // wire 形三字段精确断言（userId/sessionId/messageId/argsDigest 不透出）
      expect(runner.listPendingApprovals(session.id)).toEqual([
        { toolCallId: 'r-4a', toolName: 'write', argSummary: 'write → a.txt' },
        { toolCallId: 'r-4b', toolName: 'bash', argSummary: 'bash → git push' },
      ]);
      expect(runner.listPendingApprovals(otherSession.id)).toEqual([
        { toolCallId: 'r-4c', toolName: 'write', argSummary: 'write → c.txt' },
      ]);
      // 活流挂起（resolve 非 null）不进清单——approval-request chunk 流态推送
      const internals = runner as unknown as RunnerInternals;
      void internals.approvals.request(
        session.id,
        'live-4',
        'live → x',
        60_000,
        {
          toolName: 'write',
        },
      );
      expect(runner.listPendingApprovals(session.id)).toHaveLength(2);
      internals.approvals.respond('live-4', true);
    } finally {
      await cleanup();
    }
  }, 30000);
});
