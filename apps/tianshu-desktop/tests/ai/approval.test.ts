import { describe, expect, it, vi } from "vitest";
import { approvalArgsDigest } from "@tianshu/core";
import {
  ApprovalCoordinator,
  type ApprovalPendingMeta,
} from "../../electron/domains/ai/agent/approval";

describe("ApprovalCoordinator", () => {
  it("request 挂起，respond true 后 resolve true", async () => {
    const c = new ApprovalCoordinator();
    const p = c.request(1, "t1", "写入 a.txt");
    expect(c.pendingCount).toBe(1);
    c.respond("t1", true);
    await expect(p).resolves.toBe(true);
    expect(c.pendingCount).toBe(0);
  });
  it("respond false → resolve false", async () => {
    const c = new ApprovalCoordinator();
    const p = c.request(1, "t1", "x");
    c.respond("t1", false);
    await expect(p).resolves.toBe(false);
  });
  it("未知 toolCallId respond 返回 false 且无副作用", () => {
    const c = new ApprovalCoordinator();
    expect(c.respond("ghost", true)).toBe(false);
  });
  it("voidAll 作废本会话全部 pending（resolve false）并返回数量", async () => {
    const c = new ApprovalCoordinator();
    const p1 = c.request(1, "a", "x");
    const p2 = c.request(1, "b", "y");
    expect(c.voidAll(1)).toBe(2);
    await expect(p1).resolves.toBe(false);
    await expect(p2).resolves.toBe(false);
    expect(c.pendingCount).toBe(0);
  });
});

/** 内存假持久层：落行/删行语义与 prisma 适配器同构 */
function fakePersistence() {
  const rows: ApprovalPendingMeta[] = [];
  return {
    rows,
    insert: vi.fn(async (meta: ApprovalPendingMeta) => {
      rows.push(meta);
    }),
    remove: vi.fn(async (toolCallId: string) => {
      const idx = rows.findIndex((row) => row.toolCallId === toolCallId);
      if (idx >= 0) rows.splice(idx, 1);
    }),
    list: vi.fn(async () => [...rows]),
  };
}

const metaOf = (
  overrides: Partial<ApprovalPendingMeta> = {},
): ApprovalPendingMeta => ({
  toolCallId: "tc-1",
  sessionId: 7,
  userId: 3,
  toolName: "bash",
  argSummary: "bash → git push",
  messageId: 42,
  argsDigest: null,
  ...overrides,
});

describe("ApprovalCoordinator 持久化钩子（A1 批 Task 5）", () => {
  it("request 落行（含 userId/toolName/messageId），respond 删行", async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({ persistence });
    const p = c.request(7, "tc-1", "bash → git push", undefined, {
      userId: 3,
      toolName: "bash",
      messageId: 42,
    });
    // 落行为异步 fire-and-forget：flush 微任务后可见
    await vi.waitFor(() =>
      expect(persistence.insert).toHaveBeenCalledWith(
        expect.objectContaining(metaOf()),
      ),
    );
    expect(c.respond("tc-1", true)).toBe(true);
    await expect(p).resolves.toBe(true);
    await vi.waitFor(() => expect(persistence.rows).toHaveLength(0));
  });

  it("timeout 自动 deny 同步删行（持久化行随超时消亡）", async () => {
    vi.useFakeTimers();
    try {
      const persistence = fakePersistence();
      const c = new ApprovalCoordinator({ persistence });
      const p = c.request(7, "tc-1", "x");
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 1);
      await expect(p).resolves.toBe(false);
      expect(persistence.rows).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("voidAll 逐条删行且会话隔离（已落库行立即删）", async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({ persistence });
    void c.request(7, "a", "x", undefined, metaOf({ toolCallId: "a" }));
    void c.request(
      8,
      "b",
      "y",
      undefined,
      metaOf({ toolCallId: "b", sessionId: 8 }),
    );
    await vi.waitFor(() => expect(persistence.rows).toHaveLength(2));
    expect(c.voidAll(7)).toBe(1);
    await vi.waitFor(() =>
      expect(persistence.rows.map((r) => r.toolCallId)).toEqual(["b"]),
    );
  });

  it("voidAll 对在途 insert 链式补删（NF-2）：收尾恰落 insert 飞行期不泄漏孤儿行", async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({ persistence });
    // 已落库行以恢复行形态在册（resolve null → 立即删路径）
    await persistence.insert(metaOf({ toolCallId: "settled" }));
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
    const p = c.request(7, "inflight", "y");
    expect(c.voidAll(7)).toBe(2);
    // insert 随后落行：若 voidAll 先行空删即孤儿行（跨重启复活幽灵卡）——
    // 链式补删后必须归零
    releaseInsert?.();
    await expect(p).resolves.toBe(false);
    await vi.waitFor(() => expect(persistence.rows).toHaveLength(0));
  });

  it("respond 早于 insert 落库完成：行落库后链式补删，不泄漏", async () => {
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
    const p = c.request(7, "tc-1", "x", undefined, metaOf());
    c.respond("tc-1", true);
    await expect(p).resolves.toBe(true);
    // insert 此刻仍未完成：释放后行必须被补删（先落行再删，防孤儿）
    releaseInsert?.();
    await vi.waitFor(() => expect(persistence.rows).toHaveLength(0));
  });

  it("无持久层（缺省构造）：行为与既有完全一致，零存储调用", async () => {
    const c = new ApprovalCoordinator();
    const p = c.request(1, "t1", "x");
    c.respond("t1", true);
    await expect(p).resolves.toBe(true);
    expect(c.pendingCount).toBe(0);
  });
});

describe("ApprovalCoordinator 重启恢复（消息级重建折中）", () => {
  it("restore 扫行重建内存条目：listRestored 透出、status 可渲染", async () => {
    const persistence = fakePersistence();
    await persistence.insert(metaOf({ toolCallId: "r1" }));
    await persistence.insert(
      metaOf({ toolCallId: "r2", sessionId: 9, argSummary: "write → b.txt" }),
    );
    const c = new ApprovalCoordinator({ persistence });
    const restored = await c.restore();
    expect(restored.map((m) => m.toolCallId)).toEqual(["r1", "r2"]);
    expect(c.pendingCount).toBe(2);
    expect(c.listRestored(9).map((m) => m.toolCallId)).toEqual(["r2"]);
    expect(c.listRestored(7).map((m) => m.toolCallId)).toEqual(["r1"]);
  });

  it("恢复行决议：删行 + onRestoredDecision 回调（不 resolve 任何原流）", async () => {
    const persistence = fakePersistence();
    await persistence.insert(metaOf({ toolCallId: "r1" }));
    const onRestoredDecision = vi.fn();
    const c = new ApprovalCoordinator({ persistence, onRestoredDecision });
    await c.restore();
    expect(c.respond("r1", true)).toBe(true);
    expect(onRestoredDecision).toHaveBeenCalledTimes(1);
    expect(onRestoredDecision).toHaveBeenCalledWith(
      metaOf({ toolCallId: "r1" }),
      true,
    );
    await vi.waitFor(() => expect(persistence.rows).toHaveLength(0));
    expect(c.listRestored(7)).toHaveLength(0);
  });

  it("恢复行不重挂超时：跨重启持久（决议/会话新流收尾前不消亡）", async () => {
    vi.useFakeTimers();
    try {
      const persistence = fakePersistence();
      await persistence.insert(metaOf({ toolCallId: "r1", argSummary: "x" }));
      const c = new ApprovalCoordinator({ persistence });
      await c.restore();
      await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
      // 一小时后仍挂起：恢复行无超时（挂起审批重启不丢的字面语义）
      expect(c.pendingCount).toBe(1);
      expect(persistence.rows).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("恢复行与活流同 id 冲突：保活流，孤儿行删除", async () => {
    const persistence = fakePersistence();
    await persistence.insert(metaOf({ toolCallId: "dup", argSummary: "x" }));
    const c = new ApprovalCoordinator({ persistence });
    const live = c.request(7, "dup", "y");
    const restored = await c.restore();
    expect(restored).toHaveLength(0);
    await vi.waitFor(() => expect(persistence.rows).toHaveLength(0));
    // 活流不受影响
    expect(c.respond("dup", true)).toBe(true);
    await expect(live).resolves.toBe(true);
  });

  it("会话新流收尾 voidAll 作废恢复行：删行且不触发续跑回调", async () => {
    const persistence = fakePersistence();
    await persistence.insert(metaOf({ toolCallId: "r1", argSummary: "x" }));
    const onRestoredDecision = vi.fn();
    const c = new ApprovalCoordinator({ persistence, onRestoredDecision });
    await c.restore();
    expect(c.voidAll(7)).toBe(1);
    await vi.waitFor(() => expect(persistence.rows).toHaveLength(0));
    expect(onRestoredDecision).not.toHaveBeenCalled();
    expect(c.listRestored(7)).toHaveLength(0);
  });

  it("无持久层 restore：空列表零副作用", async () => {
    const c = new ApprovalCoordinator();
    await expect(c.restore()).resolves.toEqual([]);
  });
});

describe("ApprovalCoordinator 决议预注入（A2 批 Task 4）", () => {
  it("preseedDecision 注册后 request 立即按预注入值 resolve（不挂超时、不落行、不重挂审批卡）", async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({ persistence });
    c.preseedDecision("tc-9", true, 7);
    const p = c.request(7, "tc-9", "x");
    await expect(p).resolves.toBe(true);
    expect(c.pendingCount).toBe(0);
    expect(persistence.insert).not.toHaveBeenCalled();
  });

  it("预注入拒绝决议直通：重放 request 解析为 false（denied 块路径）", async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision("tc-10", false, 7);
    await expect(c.request(7, "tc-10", "x")).resolves.toBe(false);
    expect(c.pendingCount).toBe(0);
  });

  it("消费一次即失效：同 id 再 request 走正常挂起（不静默放行后续真实调用）", async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision("tc-11", true, 7);
    await expect(c.request(7, "tc-11", "x")).resolves.toBe(true);
    const second = c.request(7, "tc-11", "y");
    expect(c.pendingCount).toBe(1);
    c.respond("tc-11", false);
    await expect(second).resolves.toBe(false);
  });

  it("voidAll 清本会话未消费预注入（防泄漏误放行），他会话不受波及", async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision("tc-a", true, 7);
    c.preseedDecision("tc-b", false, 7);
    expect(c.voidAll(7)).toBe(0); // 恢复行/活流均不在座，仅清预注入
    const reseeded = c.request(7, "tc-a", "x");
    // tc-a 预注入已被清——正常挂起
    expect(c.pendingCount).toBe(1);
    c.respond("tc-a", true);
    await expect(reseeded).resolves.toBe(true);
  });

  it("重启恢复行决议 → 预注入 → 重放 request 命中（restore/respond/预注入协同全链）", async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({
      persistence,
      onRestoredDecision: (meta, approved) =>
        c.preseedDecision(meta.toolCallId, approved, meta.sessionId),
    });
    await persistence.insert(metaOf({ toolCallId: "tc-12", argSummary: "x" }));
    await c.restore();
    expect(c.respond("tc-12", true)).toBe(true);
    // 重放（resume 轮工具重触发审批）命中预注入立即放行
    await expect(c.request(7, "tc-12", "replay")).resolves.toBe(true);
    expect(c.pendingCount).toBe(0);
  });
});

describe("ApprovalCoordinator 落行摘要（审批消费批 Task 1）", () => {
  it("request 落行带 argsDigest（context.args 经 core 单源摘要，硬编码锚）", async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({ persistence });
    void c.request(7, "tc-d1", "bash → ls", undefined, {
      toolName: "bash",
      args: { command: "ls" },
    });
    await vi.waitFor(() => expect(persistence.rows).toHaveLength(1));
    expect(persistence.rows[0].argsDigest).toBe("a3b28e181957b9ec");
  });

  it("同参恒同摘要、异参异摘要（确定性锚）", async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({ persistence });
    void c.request(7, "tc-a1", "x", undefined, {
      toolName: "bash",
      args: { command: "ls" },
    });
    void c.request(7, "tc-a2", "x", undefined, {
      toolName: "bash",
      args: { command: "ls" },
    });
    void c.request(7, "tc-a3", "x", undefined, {
      toolName: "bash",
      args: { command: "ls -la" },
    });
    await vi.waitFor(() => expect(persistence.rows).toHaveLength(3));
    const digests = persistence.rows.map((r) => r.argsDigest);
    expect(digests[0]).toBe(digests[1]);
    expect(digests[0]).not.toBe(digests[2]);
  });

  it("context.args 缺席落行摘要 null（旧行为零变化）", async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({ persistence });
    void c.request(7, "tc-n1", "x");
    await vi.waitFor(() => expect(persistence.rows).toHaveLength(1));
    expect(persistence.rows[0].argsDigest).toBeNull();
  });

  it("预注入命中不落行不计摘要（摘要算入时机=落 approvalPending 行时）", async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({ persistence });
    c.preseedDecision("tc-p1", true, 7);
    await expect(
      c.request(7, "tc-p1", "x", undefined, {
        toolName: "bash",
        args: { command: "ls" },
      }),
    ).resolves.toBe(true);
    expect(persistence.rows).toHaveLength(0);
    expect(c.pendingCount).toBe(0);
  });
});

describe("ApprovalCoordinator 预注入二级键（审批消费批 Task 2）", () => {
  /** 成员场景锚定参数：同会话同工具同参——二级键三要素对齐 T1 落行摘要 */
  const ARGS = { command: "git push" };
  const DIGEST = approvalArgsDigest("bash", ARGS);
  const memberRequest = (
    c: ApprovalCoordinator,
    toolCallId: string,
    sessionId = 7,
  ) =>
    c.request(sessionId, toolCallId, "成员 → bash", undefined, {
      toolName: "bash",
      args: ARGS,
    });

  it("①成员场景二级键命中：中断重跑新 toolCallId 同签名直通不再挂起", async () => {
    const persistence = fakePersistence();
    const c = new ApprovalCoordinator({ persistence });
    // 恢复行决议预注入：一级=旧成员 toolCallId，二级=(7, bash, 摘要)
    c.preseedDecision("old-m1", true, 7, {
      toolName: "bash",
      argsDigest: DIGEST,
    });
    // resume 重跑成员循环生成新 toolCallId——一级必 miss，二级命中直通
    const p = memberRequest(c, "new-m1");
    expect(c.pendingCount).toBe(0);
    expect(persistence.insert).not.toHaveBeenCalled();
    c.respond("new-m1", true); // RED 排水（GREEN 直通后 settle miss 无害）
    await expect(p).resolves.toBe(true);
  });

  it("②主循环一级命中零回归：同 toolCallId 直通；联动清二级（裁定：一级命中即整单消费）", async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision("tc-1", true, 7, {
      toolName: "bash",
      argsDigest: DIGEST,
    });
    // 一级路径零回归：checkpoint 重放同 toolCallId 直通（既有语义不变）
    await expect(
      c.request(7, "tc-1", "x", undefined, { toolName: "bash", args: ARGS }),
    ).resolves.toBe(true);
    // 联动清二级：同签名新 id 再 request 走正常挂起（不静默放行）
    const p2 = memberRequest(c, "new-2");
    expect(c.pendingCount).toBe(1);
    c.respond("new-2", false);
    await expect(p2).resolves.toBe(false);
  });

  it("③二级消费一次即失效：同签名第二个新 id 走正常挂起", async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision("old-1", true, 7, {
      toolName: "bash",
      argsDigest: DIGEST,
    });
    const first = memberRequest(c, "new-1");
    expect(c.pendingCount).toBe(0);
    c.respond("new-1", true); // RED 排水
    await expect(first).resolves.toBe(true);
    // 消费后同签名真实调用照常挂起（不静默放行后续调用）
    const second = memberRequest(c, "new-2");
    expect(c.pendingCount).toBe(1);
    c.respond("new-2", false);
    await expect(second).resolves.toBe(false);
  });

  it("④voidAll 清二级残留：本会话同签名不再直通；他会话二级不受波及", async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision("old-a", true, 7, {
      toolName: "bash",
      argsDigest: DIGEST,
    });
    c.preseedDecision("old-b", false, 9, {
      toolName: "bash",
      argsDigest: DIGEST,
    });
    expect(c.voidAll(7)).toBe(0); // 恢复行/活流均不在座，仅清预注入
    // 本会话：二级已清——同签名新 id 挂起
    const p7 = memberRequest(c, "new-a");
    expect(c.pendingCount).toBe(1);
    c.respond("new-a", true);
    await expect(p7).resolves.toBe(true);
    // 他会话（9）二级未清：同签名新 id 仍直通 deny
    const p9 = memberRequest(c, "new-b", 9);
    expect(c.pendingCount).toBe(0);
    c.respond("new-b", false); // RED 排水（GREEN 直通后 settle miss 无害）
    await expect(p9).resolves.toBe(false);
  });

  it("⑤同签名后决议覆盖先决议：最近意图优先（后到 deny 覆盖先到 approve，测试钉）", async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision("id-a", true, 7, {
      toolName: "bash",
      argsDigest: DIGEST,
    });
    c.preseedDecision("id-b", false, 7, {
      toolName: "bash",
      argsDigest: DIGEST,
    });
    // 重放同签名命中后到决议（deny 直通）
    const p = memberRequest(c, "new-1");
    expect(c.pendingCount).toBe(0);
    c.respond("new-1", false); // RED 排水
    await expect(p).resolves.toBe(false);
    // 先到决议的一级键已随覆盖删除：旧 id-a 不再直通，照常挂起
    const stale = c.request(7, "id-a", "x");
    expect(c.pendingCount).toBe(1);
    c.respond("id-a", true);
    await expect(stale).resolves.toBe(true);
  });

  it("二级命中联动清一级：旧 toolCallId 残留不再直通（消费即整单）", async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision("old-1", true, 7, {
      toolName: "bash",
      argsDigest: DIGEST,
    });
    await expect(memberRequest(c, "new-1")).resolves.toBe(true);
    // 旧 id（一级键）已随二级消费联动删除：再以旧 id request → 照常挂起
    const stale = c.request(7, "old-1", "x");
    expect(c.pendingCount).toBe(1);
    c.respond("old-1", true);
    await expect(stale).resolves.toBe(true);
  });

  it("异参异摘要二级 miss：照常挂起（不静默放行异参调用）", async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision("old-1", true, 7, {
      toolName: "bash",
      argsDigest: DIGEST,
    });
    const p = c.request(7, "new-1", "成员 → bash", undefined, {
      toolName: "bash",
      args: { command: "rm -rf /tmp/x" }, // 异参 → 异摘要 → 不命中
    });
    expect(c.pendingCount).toBe(1);
    c.respond("new-1", false);
    await expect(p).resolves.toBe(false);
  });

  it("恢复行无摘要（argsDigest null/旧行）：仅一级索引，二级不误命中", async () => {
    const c = new ApprovalCoordinator();
    c.preseedDecision("old-1", true, 7, {
      toolName: "bash",
      argsDigest: null, // T1 前旧行
    });
    const p = memberRequest(c, "new-1");
    expect(c.pendingCount).toBe(1); // 无二级键可用——照常挂起
    c.respond("new-1", true);
    await expect(p).resolves.toBe(true);
    // 一级键不受影响：旧 id 直通（零回归）
    await expect(c.request(7, "old-1", "x")).resolves.toBe(true);
  });
});
