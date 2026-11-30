// A2 批 Task 5（2026-11-26）：server 共享面回归与降级实证——A2 批 core 改动
// （runChatStream 的 checkpointer/threadId/eventTags/resumeThread 注入口，
// T1-T4 落地）在 server 侧的编译/行为不回归 + 恢复通道降级优雅实证。
//
// server 范围裁定（spec 2026-11-26-a2-subagent-design 裁定 4）：成员面
// desktop-only，server 只保共享面——本 spec 两组锚：
//
// A. 恢复通道降级 + 注入口行为（经 src/core/chat-runner.service 薄包装）。
//    server 聊天装配自 resumeTurn 远程化批 Task 1（2026-11-30）起注入 chat
//    面 checkpointer（graph 域 checkpoint-store getCheckpointSaver，graph
//    运行时未装注 undefined 的降级守卫）；A1 的「resumeThread 意图在场而
//    checkpointer 缺席」即降级守卫命中态的等价形态：core nullReentry 三件
//    齐备门（resumeThread && checkpointer && threadId）使恢复通道优雅退化
//    为普通形态（输入形态不变、零异常、流式照常）。「探测不可用即不透出
//    resumable 标记」原为无探测面下的结构性满足——resumeTurn 远程化批后
//    server 有真探测/恢复面（findResumableTurn + session/status
//    resumableTurn + resumeTurn 端点，行为锚另册：chat-resume.spec 与
//    session-resume.spec），本 spec A 组只钉降级形态与注入口行为。A2/A3
//    以真 SqliteSaver 断言注入口行为与恢复通道全语义（saver 在座形态）
//    ——better-sqlite3 经 jest moduleNameMapper 指桌面 .native-node
//    node-ABI 副本（graph-checkpoint-store.spec 同策略）。A4 钉
//    eventTags 注入口经薄包装行为零变化。
//
// B. dormant preseed 面行为（T4 review C4 残差收口）：server approval.ts 的
//    preseedDecision 为 drift 同构镜像（生产无调用方——恢复面 defer，决议
//    续跑走 approvalResumeDirective 消息级重建新流），行为钉在本组 5 例
//    （对齐 mirror tests/ai/approval.test.ts 预注入组逐例）——服务端恢复
//    面启用时行为已有 server 侧本地证据。B0 为「审批模式不变」锚：注册表
//    在座、无预注入命中时既有挂起/respond 链零变化（manual 挂起与远程
//    respond、default 直拒的端到端既有覆盖在 chat-runner.spec.ts，
//    基线对照保零回归）。
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BaseMessage } from '@langchain/core/messages';
import { HumanMessage, AIMessage } from '@langchain/core/messages';
import Database from 'better-sqlite3';
import { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite';
import { runChatStream } from 'src/core/chat-runner.service';
import {
  ApprovalCoordinator,
  type ApprovalPendingMeta,
} from 'src/core/tools/approval';
import {
  scriptedChatModel,
  type StepScript,
} from '../helpers/scripted-chat-model';

// ---------- 夹具 ----------

const userHistory = (text: string) => [
  { role: 'user' as const, blocks: JSON.stringify([{ type: 'text', text }]) },
];

const agentModel = (scripts: StepScript[]) => scriptedChatModel(scripts);

/** 模型收到的消息序列纯文本化（历史重喂断言用；chat-resume 同构） */
const textOf = (messages: BaseMessage[]): string[] =>
  messages.map((m) =>
    m instanceof HumanMessage || m instanceof AIMessage
      ? typeof m.content === 'string'
        ? m.content
        : JSON.stringify(m.content)
      : `(${m.getType()})`,
  );

/** checkpoints.db 第二连接 thread 计数（用毕即关——Windows 句柄；
 *  库文件未物化返回 0，与 desktop threadPrefixCount 同构） */
const threadCount = (dbPath: string): number => {
  if (!existsSync(dbPath)) {
    return 0;
  }
  const db = new Database(dbPath);
  try {
    const row = db
      .prepare('SELECT COUNT(DISTINCT thread_id) AS c FROM checkpoints')
      .get() as { c: number | bigint };
    return Number(row.c);
  } catch {
    return 0;
  } finally {
    db.close();
  }
};

/** 隔离 checkpoints.db + 真 SqliteSaver（saver 在座形态断言用） */
function makeSaver(): {
  saver: SqliteSaver;
  dbPath: string;
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), 'tianshu-chat-degrade-'));
  const dbPath = join(dir, 'checkpoints.db');
  const db = new Database(dbPath);
  return {
    saver: new SqliteSaver(db),
    dbPath,
    cleanup: () => {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

// ===========================================================================
// A. 恢复通道降级 + 注入口行为（server 薄包装经手）
// ===========================================================================

describe('A. chat 恢复通道降级与注入口（server 共享面）', () => {
  it('A1 saverUnavailable 降级形态：resumeThread 意图在场而 checkpointer 缺席 → 优雅退化普通形态（输入形态不变、零异常）', async () => {
    const { model } = agentModel([
      {
        steps: [{ kind: 'text', delta: '答' }],
        usage: { input: 1, output: 2 },
      },
    ]);
    const chunks: unknown[] = [];

    const result = await runChatStream({
      model,
      history: userHistory('hi'),
      params: {},
      // 装配降级形态：恢复意图在场，saver 缺席（server 装配自 resumeTurn
      // 远程化批 Task 1 起注 chat 面 saver，graph 运行时未装/ABI 降级时
      // 注 undefined——本用例钉该缺席形态下的优雅退化）
      threadId: 'chat-11-turn-degrade',
      resumeThread: true,
      onChunk: (chunk) => chunks.push(chunk),
    });

    // 普通形态执行：模型被调用恰一次，收到全量历史（null 重入未发生）
    expect(model.calls).toBe(1);
    expect(textOf(model.seenInputs[0])).toEqual(['hi']);
    expect(model.seenInputs[0].length).toBe(1);
    expect(result.blocks).toEqual([
      { type: 'text', text: '答' },
      { type: 'usage', input: 1, output: 2 },
    ]);
    expect(result.errorCode).toBeUndefined();
    // 流式照常（降级不哑流）
    expect(chunks).toEqual([{ type: 'text-delta', text: '答' }]);
    // 判别锚（变异实证记 task 报告）：core 若缺三件齐备门（resumeThread
    // 单独生效 → null 输入重入），无 checkpoint 的 null invoke 直接报错
    // ——本用例必红
  });

  it('A2 注入口行为：checkpointer+threadId 经薄包装在座 → 真 SqliteSaver 落库（thread 写入 checkpoints.db）', async () => {
    const { saver, dbPath, cleanup } = makeSaver();
    try {
      const { model } = agentModel([
        {
          steps: [{ kind: 'text', delta: '落库轮' }],
          usage: { input: 2, output: 3 },
        },
      ]);

      const result = await runChatStream({
        model,
        history: userHistory('hi'),
        params: {},
        checkpointer: saver,
        threadId: 'chat-12-turn-cp',
      });

      expect(result.errorCode).toBeUndefined();
      expect(result.blocks).toEqual([
        { type: 'text', text: '落库轮' },
        { type: 'usage', input: 2, output: 3 },
      ]);
      // T3 注入口行为实证：thread 状态落 checkpoints.db（可恢复地基）
      expect(threadCount(dbPath)).toBe(1);
    } finally {
      cleanup();
    }
  });

  it('A3 恢复通道全语义（saver 在座）：流中中断 → resume null 重入续跑失败步，模型输入为 checkpoint 状态恰一份（不重喂历史）', async () => {
    const { saver, cleanup } = makeSaver();
    try {
      // 首轮：模型流中抛错（意外中断形态——UNKNOWN 非瞬态，无重试清底，
      // thread 保留输入 checkpoint）
      const { model: model1 } = agentModel([
        { steps: [], error: new Error('MIDSTREAM_CRASH') },
      ]);
      const r1 = await runChatStream({
        model: model1,
        history: userHistory('问'),
        params: {},
        checkpointer: saver,
        threadId: 'chat-13-turn-r',
      });
      expect(r1.errorCode).toBe('UNKNOWN');

      // resume 轮：null 重入同 thread——重跑失败步（history 置空表达
      // 「输入不重喂」，恢复语义由 checkpoint 状态承载）
      const { model: model2 } = agentModel([
        { steps: [{ kind: 'text', delta: '续答' }] },
      ]);
      const r2 = await runChatStream({
        model: model2,
        history: [],
        params: {},
        checkpointer: saver,
        threadId: 'chat-13-turn-r',
        resumeThread: true,
      });
      expect(r2.errorCode).toBeUndefined();
      expect(r2.blocks).toEqual([{ type: 'text', text: '续答' }]);
      // 模型输入 = checkpoint 状态恰一份（恰一条 HumanMessage「问」，
      // 无全量历史重喂——add_messages 累积语义下重喂即双份）
      expect(model2.calls).toBe(1);
      expect(model2.seenInputs[0].length).toBe(1);
      expect(textOf(model2.seenInputs[0])).toEqual(['问']);
    } finally {
      cleanup();
    }
  });

  it('A4 eventTags 注入口：经薄包装在场时流式行为零变化（共享面编译+行为不回归）', async () => {
    const { model } = agentModel([
      { steps: [{ kind: 'text', delta: 'tag 轮' }] },
    ]);
    const chunks: unknown[] = [];

    const result = await runChatStream({
      model,
      history: userHistory('hi'),
      params: {},
      eventTags: ['tianshu-nested-agent'],
      onChunk: (chunk) => chunks.push(chunk),
    });

    // 自标透传：本层事件照常归一推送（嵌套过滤面在 server 无生产注入口
    // ——成员面 desktop-only，此处只钉注入口不破坏既有流）
    expect(result.errorCode).toBeUndefined();
    expect(chunks).toEqual([{ type: 'text-delta', text: 'tag 轮' }]);
    expect(result.blocks).toEqual([{ type: 'text', text: 'tag 轮' }]);
  });
});

// ===========================================================================
// B. dormant preseed 面行为 + 审批模式不变（coordinator 级）
// ===========================================================================

/** 内存假持久层（approval.spec.ts 同构） */
function fakePersistence() {
  const rows: ApprovalPendingMeta[] = [];
  return {
    rows,
    insert: jest.fn((meta: ApprovalPendingMeta) => {
      rows.push(meta);
      return Promise.resolve();
    }),
    remove: jest.fn((toolCallId: string) => {
      const idx = rows.findIndex((row) => row.toolCallId === toolCallId);
      if (idx >= 0) rows.splice(idx, 1);
      return Promise.resolve();
    }),
    list: jest.fn(() => Promise.resolve([...rows])),
  };
}

const metaOf = (
  overrides: Partial<ApprovalPendingMeta> = {},
): ApprovalPendingMeta => ({
  toolCallId: 'tc-1',
  sessionId: 7,
  userId: 3,
  toolName: 'bash',
  argSummary: 'bash → git push',
  messageId: 42,
  argsDigest: null,
  ...overrides,
});

describe('B. dormant preseed 面（drift 同构镜像的行为本地钉）', () => {
  it('B0 审批模式不变锚：注册表在座、无预注入命中时既有挂起/respond 链零变化', async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({ persistence });
    // 预注入注册在别的 id 上（不命中的常态）
    c.preseedDecision('tc-other', true, 7);

    // 既有链：request 挂起（落行）→ respond 决议（删行）——零变化
    const p = c.request(7, 'tc-live', 'write → a.txt', undefined, {
      userId: 3,
      toolName: 'write',
      messageId: 42,
    });
    expect(c.pendingCount).toBe(1);
    await waitForSpy(() =>
      expect(persistence.insert).toHaveBeenCalledWith(
        expect.objectContaining(
          metaOf({
            toolCallId: 'tc-live',
            toolName: 'write',
            argSummary: 'write → a.txt',
          }),
        ),
      ),
    );
    expect(c.respond('tc-live', true)).toBe(true);
    await expect(p).resolves.toBe(true);
    await waitForSpy(() => expect(persistence.rows).toHaveLength(0));
  });

  it('P1 预注入直通：preseedDecision 后 request 立即按预注入值 resolve（不挂起、不落行、不挂超时）', async () => {
    jest.useFakeTimers();
    try {
      const persistence = fakePersistence();
      const c = new ApprovalCoordinator({ persistence });
      c.preseedDecision('tc-9', true, 7);
      const p = c.request(7, 'tc-9', 'x');
      await expect(p).resolves.toBe(true);
      expect(c.pendingCount).toBe(0);
      expect(persistence.insert).not.toHaveBeenCalled();
      // 不挂超时：推进过超时阈值后决议值不被改写（挂起链未注册）
      jest.advanceTimersByTime(300_001);
      await expect(Promise.resolve(p)).resolves.toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  it('P2 预注入拒绝决议直通：重放 request 解析为 false（denied 块路径）', async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision('tc-10', false, 7);
    await expect(c.request(7, 'tc-10', 'x')).resolves.toBe(false);
    expect(c.pendingCount).toBe(0);
  });

  it('P3 消费一次即失效：同 id 再 request 走正常挂起（不静默放行后续真实调用）', async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision('tc-11', true, 7);
    await expect(c.request(7, 'tc-11', 'x')).resolves.toBe(true);
    const second = c.request(7, 'tc-11', 'y');
    expect(c.pendingCount).toBe(1);
    c.respond('tc-11', false);
    await expect(second).resolves.toBe(false);
  });

  it('P4 voidAll 清本会话未消费预注入（防泄漏误放行），他会话不受波及', async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision('tc-a', true, 7);
    c.preseedDecision('tc-b', false, 7);
    expect(c.voidAll(7)).toBe(0); // 恢复行/活流均不在座，仅清预注入
    const reseeded = c.request(7, 'tc-a', 'x');
    // tc-a 预注入已被清——正常挂起（不静默放行）
    expect(c.pendingCount).toBe(1);
    c.respond('tc-a', true);
    await expect(reseeded).resolves.toBe(true);
  });

  it('P5 协同全链：restore 恢复行决议 → 预注入 → 重放 request 命中直通', async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({
      persistence,
      onRestoredDecision: (meta, approved) =>
        c.preseedDecision(meta.toolCallId, approved, meta.sessionId),
    });
    await persistence.insert(metaOf({ toolCallId: 'tc-12', argSummary: 'x' }));
    await c.restore();
    expect(c.respond('tc-12', true)).toBe(true);
    // 重放（resume 轮工具重触发审批）命中预注入立即放行
    await expect(c.request(7, 'tc-12', 'replay')).resolves.toBe(true);
    expect(c.pendingCount).toBe(0);
  });
});

/** 微任务排空的轮询等待（fire-and-forget 落行/删行断言用；approval.spec 同构） */
async function waitForSpy(assert: () => void, timeoutMs = 1000): Promise<void> {
  const start = Date.now();
  for (;;) {
    try {
      assert();
      return;
    } catch (e) {
      if (Date.now() - start > timeoutMs) {
        throw e;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
}
