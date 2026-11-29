// ApprovalCoordinator 单测：T7 一期 default 模式经 tool-gate autoDenyApprovals
// 门自动拒绝，审批挂起链（request→respond/voidAll）在 run 链路不再触达——
// 保留链的正确性由本单测钉死（二期 approve 端点接入的前提）。
// A1 批 Task 5：持久化钩子与重启恢复（消息级重建折中）同构钉死（mirror
// tests/ai/approval.test.ts 对齐——两仓协调器逐字同源）。
import {
  ApprovalCoordinator,
  approvalResumeDirective,
  type ApprovalPendingMeta,
} from 'src/core/tools/approval';
import { approvalArgsDigest } from '@tianshu/core';

describe('ApprovalCoordinator 会话隔离作废', () => {
  it('voidAll(sessionId) 只作废该会话未决审批，他会的仍可决议', async () => {
    const c = new ApprovalCoordinator();
    const pA = c.request(1, 'tc-a', '摘要A');
    const pB = c.request(2, 'tc-b', '摘要B');
    expect(c.voidAll(1)).toBe(1);
    await expect(pA).resolves.toBe(false);
    expect(c.pendingCount).toBe(1);
    // 会话 2 的挂起不受会话 1 收尾影响，仍可正常决议
    expect(c.respond('tc-b', true)).toBe(true);
    await expect(pB).resolves.toBe(true);
  });

  it('voidAll(sessionId) 未命中返回 0', () => {
    const c = new ApprovalCoordinator();
    expect(c.voidAll(999)).toBe(0);
  });
});

describe('ApprovalCoordinator（保留审批链）', () => {
  it('request 挂起 → respond(true/false) 决议，未知 id 返回 false', async () => {
    const coordinator = new ApprovalCoordinator();
    const pending = coordinator.request(1, 't1', 'write → a.txt');
    expect(coordinator.pendingCount).toBe(1);

    // 未知 id 不决议也不误伤在挂条目
    expect(coordinator.respond('unknown', true)).toBe(false);
    expect(coordinator.pendingCount).toBe(1);
    expect(coordinator.respond('t1', true)).toBe(true);
    expect(await pending).toBe(true);
    expect(coordinator.pendingCount).toBe(0);

    const denied = coordinator.request(1, 't2', 'bash → rm -rf');
    expect(coordinator.respond('t2', false)).toBe(true);
    expect(await denied).toBe(false);
  });

  it('voidAll：本会话未决全部作废（resolve false），返回作废数量', async () => {
    const coordinator = new ApprovalCoordinator();
    const first = coordinator.request(1, 'a', 's1');
    const second = coordinator.request(1, 'b', 's2');
    expect(coordinator.voidAll(1)).toBe(2);
    expect(await first).toBe(false);
    expect(await second).toBe(false);
    expect(coordinator.pendingCount).toBe(0);
    expect(coordinator.respond('a', true)).toBe(false);
  });

  describe('request 超时', () => {
    it('超时自动 deny 并清理 pending', async () => {
      jest.useFakeTimers();
      const c = new ApprovalCoordinator();
      const p = c.request(1, 'tc1', 's');
      jest.advanceTimersByTime(300_001);
      await expect(p).resolves.toBe(false);
      expect(c.pendingCount).toBe(0);
      jest.useRealTimers();
    });
  });
});

/** 内存假持久层：落行/删行语义与 prisma 适配器同构 */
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

describe('ApprovalCoordinator 持久化钩子（A1 批 Task 5）', () => {
  it('request 落行（含 userId/toolName/messageId），respond 删行', async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({ persistence });
    const p = c.request(7, 'tc-1', 'bash → git push', undefined, {
      userId: 3,
      toolName: 'bash',
      messageId: 42,
    });
    await waitForSpy(() =>
      expect(persistence.insert).toHaveBeenCalledWith(
        expect.objectContaining(metaOf()),
      ),
    );
    expect(c.respond('tc-1', true)).toBe(true);
    await expect(p).resolves.toBe(true);
    await waitForSpy(() => expect(persistence.rows).toHaveLength(0));
  });

  it('timeout 自动 deny 同步删行（持久化行随超时消亡）', async () => {
    jest.useFakeTimers();
    try {
      const persistence = fakePersistence();
      const c = new ApprovalCoordinator({ persistence });
      const p = c.request(7, 'tc-1', 'x');
      await jest.advanceTimersByTimeAsync(300_001);
      await expect(p).resolves.toBe(false);
      expect(persistence.rows).toHaveLength(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('respond 早于 insert 落库完成：行落库后链式补删，不泄漏', async () => {
    let releaseInsert: (() => void) | undefined;
    const persistence = fakePersistence();
    persistence.insert.mockImplementation(
      (meta) =>
        new Promise<void>((resolve) => {
          releaseInsert = () => {
            persistence.rows.push(meta);
            resolve();
          };
        }),
    );
    const c = new ApprovalCoordinator({ persistence });
    const p = c.request(7, 'tc-1', 'x', undefined, metaOf());
    c.respond('tc-1', true);
    await expect(p).resolves.toBe(true);
    releaseInsert?.();
    await waitForSpy(() => expect(persistence.rows).toHaveLength(0));
  });
});

describe('ApprovalCoordinator 重启恢复（消息级重建折中）', () => {
  it('restore 扫行重建内存条目：listRestored 会话维度透出', async () => {
    const persistence = fakePersistence();
    await persistence.insert(metaOf({ toolCallId: 'r1' }));
    await persistence.insert(
      metaOf({ toolCallId: 'r2', sessionId: 9, argSummary: 'write → b.txt' }),
    );
    const c = new ApprovalCoordinator({ persistence });
    const restored = await c.restore();
    expect(restored.map((m) => m.toolCallId)).toEqual(['r1', 'r2']);
    expect(c.pendingCount).toBe(2);
    expect(c.listRestored(9).map((m) => m.toolCallId)).toEqual(['r2']);
  });

  it('恢复行决议：删行 + onRestoredDecision 回调（不 resolve 任何原流）', async () => {
    const persistence = fakePersistence();
    await persistence.insert(metaOf({ toolCallId: 'r1' }));
    const onRestoredDecision = jest.fn();
    const c = new ApprovalCoordinator({ persistence, onRestoredDecision });
    await c.restore();
    expect(c.respond('r1', true)).toBe(true);
    expect(onRestoredDecision).toHaveBeenCalledWith(
      metaOf({ toolCallId: 'r1' }),
      true,
    );
    await waitForSpy(() => expect(persistence.rows).toHaveLength(0));
    expect(c.listRestored(7)).toHaveLength(0);
  });

  it('恢复行不重挂超时：跨重启持久（决议/会话新流收尾前不消亡）', async () => {
    jest.useFakeTimers();
    try {
      const persistence = fakePersistence();
      await persistence.insert(metaOf({ toolCallId: 'r1', argSummary: 'x' }));
      const c = new ApprovalCoordinator({ persistence });
      await c.restore();
      await jest.advanceTimersByTimeAsync(60 * 60 * 1000);
      expect(c.pendingCount).toBe(1);
      expect(persistence.rows).toHaveLength(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('voidAll 对在途 insert 链式补删（NF-2）：收尾恰落 insert 飞行期不泄漏孤儿行', async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({ persistence });
    // 已落库行以恢复行形态在册（resolve null → 立即删路径）
    await persistence.insert(metaOf({ toolCallId: 'settled' }));
    await c.restore();
    // insert 在途的活流（流的 finally-voidAll 恰落在飞行期）
    let releaseInsert: (() => void) | undefined;
    persistence.insert.mockImplementationOnce(
      (meta) =>
        new Promise<void>((resolve) => {
          releaseInsert = () => {
            persistence.rows.push(meta);
            resolve();
          };
        }),
    );
    const p = c.request(7, 'inflight', 'y');
    expect(c.voidAll(7)).toBe(2);
    // insert 随后落行：链式补删后必须归零（否则孤儿行跨重启复活幽灵卡）
    releaseInsert?.();
    await expect(p).resolves.toBe(false);
    await waitForSpy(() => expect(persistence.rows).toHaveLength(0));
  });

  it('会话新流收尾 voidAll 作废恢复行：删行且不触发续跑回调', async () => {
    const persistence = fakePersistence();
    await persistence.insert(metaOf({ toolCallId: 'r1', argSummary: 'x' }));
    const onRestoredDecision = jest.fn();
    const c = new ApprovalCoordinator({ persistence, onRestoredDecision });
    await c.restore();
    expect(c.voidAll(7)).toBe(1);
    await waitForSpy(() => expect(persistence.rows).toHaveLength(0));
    expect(onRestoredDecision).not.toHaveBeenCalled();
  });

  it('无持久层 restore：空列表零副作用', async () => {
    const c = new ApprovalCoordinator();
    await expect(c.restore()).resolves.toEqual([]);
  });
});

describe('approvalResumeDirective（决议续跑指令）', () => {
  it('批准：前缀 + 工具与参数摘要 + 继续语义', () => {
    const text = approvalResumeDirective(
      { toolName: 'bash', argSummary: 'bash → git push' },
      true,
    );
    expect(text).toContain('[审批决议]');
    expect(text).toContain('已批准');
    expect(text).toContain('bash：bash → git push');
  });

  it('拒绝：明示不执行该操作', () => {
    const text = approvalResumeDirective(
      { toolName: 'write', argSummary: 'write → a.txt' },
      false,
    );
    expect(text).toContain('已拒绝');
    expect(text).toContain('请勿执行该操作');
  });
});

/** 微任务排空的轮询等待（fire-and-forget 落行/删行断言用） */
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

describe('ApprovalCoordinator 落行摘要（审批消费批 Task 1，mirror 同构钉）', () => {
  it('request 落行带 argsDigest（context.args 经 @tianshu/core 单源摘要，硬编码锚）', async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({ persistence });
    void c.request(7, 'tc-d1', 'bash → ls', undefined, {
      toolName: 'bash',
      args: { command: 'ls' },
    });
    await waitForSpy(() => expect(persistence.rows).toHaveLength(1));
    expect(persistence.rows[0].argsDigest).toBe('a3b28e181957b9ec');
  });

  it('同参恒同摘要、异参异摘要（确定性锚）', async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({ persistence });
    void c.request(7, 'tc-a1', 'x', undefined, {
      toolName: 'bash',
      args: { command: 'ls' },
    });
    void c.request(7, 'tc-a2', 'x', undefined, {
      toolName: 'bash',
      args: { command: 'ls' },
    });
    void c.request(7, 'tc-a3', 'x', undefined, {
      toolName: 'bash',
      args: { command: 'ls -la' },
    });
    await waitForSpy(() => expect(persistence.rows).toHaveLength(3));
    const digests = persistence.rows.map((r) => r.argsDigest);
    expect(digests[0]).toBe(digests[1]);
    expect(digests[0]).not.toBe(digests[2]);
  });

  it('context.args 缺席落行摘要 null（旧行为零变化）', async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({ persistence });
    void c.request(7, 'tc-n1', 'x');
    await waitForSpy(() => expect(persistence.rows).toHaveLength(1));
    expect(persistence.rows[0].argsDigest).toBeNull();
  });

  it('预注入命中不落行不计摘要（摘要算入时机=落 ApprovalPending 行时）', async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({ persistence });
    c.preseedDecision('tc-p1', true, 7);
    await expect(
      c.request(7, 'tc-p1', 'x', undefined, {
        toolName: 'bash',
        args: { command: 'ls' },
      }),
    ).resolves.toBe(true);
    expect(persistence.rows).toHaveLength(0);
    expect(c.pendingCount).toBe(0);
  });
});

describe('ApprovalCoordinator 预注入二级键（审批消费批 Task 3 server mirror）', () => {
  /** 成员场景锚定参数：同会话同工具同参——二级键三要素对齐 T1 落行摘要 */
  const ARGS = { command: 'git push' };
  const DIGEST = approvalArgsDigest('bash', ARGS);
  const memberRequest = (
    c: ApprovalCoordinator,
    toolCallId: string,
    sessionId = 7,
  ) =>
    c.request(sessionId, toolCallId, '成员 → bash', undefined, {
      toolName: 'bash',
      args: ARGS,
    });

  it('①成员场景二级键命中：中断重跑新 toolCallId 同签名直通不再挂起', async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({ persistence });
    // 恢复行决议预注入：一级=旧成员 toolCallId，二级=(7, bash, 摘要)
    c.preseedDecision('old-m1', true, 7, {
      toolName: 'bash',
      argsDigest: DIGEST,
    });
    // resume 重跑成员循环生成新 toolCallId——一级必 miss，二级命中直通
    const p = memberRequest(c, 'new-m1');
    expect(c.pendingCount).toBe(0);
    expect(persistence.insert).not.toHaveBeenCalled();
    c.respond('new-m1', true); // 排水（直通后 settle miss 无害）
    await expect(p).resolves.toBe(true);
  });

  it('②主循环一级命中零回归：同 toolCallId 直通；联动清二级（一级命中即整单消费）', async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision('tc-1', true, 7, {
      toolName: 'bash',
      argsDigest: DIGEST,
    });
    // 一级路径零回归：重放同 toolCallId 直通（既有语义不变）
    await expect(
      c.request(7, 'tc-1', 'x', undefined, { toolName: 'bash', args: ARGS }),
    ).resolves.toBe(true);
    // 联动清二级：同签名新 id 再 request 走正常挂起（不静默放行）
    const p2 = memberRequest(c, 'new-2');
    expect(c.pendingCount).toBe(1);
    c.respond('new-2', false);
    await expect(p2).resolves.toBe(false);
  });

  it('③二级消费一次即失效：同签名第二个新 id 走正常挂起', async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision('old-1', true, 7, {
      toolName: 'bash',
      argsDigest: DIGEST,
    });
    const first = memberRequest(c, 'new-1');
    expect(c.pendingCount).toBe(0);
    c.respond('new-1', true); // 排水
    await expect(first).resolves.toBe(true);
    // 消费后同签名真实调用照常挂起（不静默放行后续调用）
    const second = memberRequest(c, 'new-2');
    expect(c.pendingCount).toBe(1);
    c.respond('new-2', false);
    await expect(second).resolves.toBe(false);
  });

  it('④voidAll 清二级残留：本会话同签名不再直通；他会话二级不受波及', async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision('old-a', true, 7, {
      toolName: 'bash',
      argsDigest: DIGEST,
    });
    c.preseedDecision('old-b', false, 9, {
      toolName: 'bash',
      argsDigest: DIGEST,
    });
    expect(c.voidAll(7)).toBe(0); // 恢复行/活流均不在座，仅清预注入
    // 本会话：二级已清——同签名新 id 挂起
    const p7 = memberRequest(c, 'new-a');
    expect(c.pendingCount).toBe(1);
    c.respond('new-a', true);
    await expect(p7).resolves.toBe(true);
    // 他会话（9）二级未清：同签名新 id 仍直通 deny
    const p9 = memberRequest(c, 'new-b', 9);
    expect(c.pendingCount).toBe(0);
    c.respond('new-b', false); // 排水（直通后 settle miss 无害）
    await expect(p9).resolves.toBe(false);
  });

  it('⑤同签名后决议覆盖先决议：最近意图优先（后到 deny 覆盖先到 approve，测试钉）', async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision('id-a', true, 7, {
      toolName: 'bash',
      argsDigest: DIGEST,
    });
    c.preseedDecision('id-b', false, 7, {
      toolName: 'bash',
      argsDigest: DIGEST,
    });
    // 重放同签名命中后到决议（deny 直通）
    const p = memberRequest(c, 'new-1');
    expect(c.pendingCount).toBe(0);
    c.respond('new-1', false); // 排水
    await expect(p).resolves.toBe(false);
    // 先到决议的一级键已随覆盖删除：旧 id-a 不再直通，照常挂起
    const stale = c.request(7, 'id-a', 'x');
    expect(c.pendingCount).toBe(1);
    c.respond('id-a', true);
    await expect(stale).resolves.toBe(true);
  });

  it('二级命中联动清一级：旧 toolCallId 残留不再直通（消费即整单）', async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision('old-1', true, 7, {
      toolName: 'bash',
      argsDigest: DIGEST,
    });
    await expect(memberRequest(c, 'new-1')).resolves.toBe(true);
    // 旧 id（一级键）已随二级消费联动删除：再以旧 id request → 照常挂起
    const stale = c.request(7, 'old-1', 'x');
    expect(c.pendingCount).toBe(1);
    c.respond('old-1', true);
    await expect(stale).resolves.toBe(true);
  });

  it('异参异摘要二级 miss：照常挂起（不静默放行异参调用）', async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision('old-1', true, 7, {
      toolName: 'bash',
      argsDigest: DIGEST,
    });
    const p = c.request(7, 'new-1', '成员 → bash', undefined, {
      toolName: 'bash',
      args: { command: 'rm -rf /tmp/x' }, // 异参 → 异摘要 → 不命中
    });
    expect(c.pendingCount).toBe(1);
    c.respond('new-1', false);
    await expect(p).resolves.toBe(false);
  });

  it('恢复行无摘要（argsDigest null/旧行）：仅一级索引，二级不误命中', async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision('old-1', true, 7, {
      toolName: 'bash',
      argsDigest: null, // T1 前旧行
    });
    const p = memberRequest(c, 'new-1');
    expect(c.pendingCount).toBe(1); // 无二级键可用——照常挂起
    c.respond('new-1', true);
    await expect(p).resolves.toBe(true);
    // 一级键不受影响：旧 id 直通（零回归）
    await expect(c.request(7, 'old-1', 'x')).resolves.toBe(true);
  });
});
