// runToolCall × 生命周期 hook（HK 批 3 Task 4；桌面 tests/ai/tool-gate-hooks.test.ts
// 的服务端 twin——spec §5.6 硬线不变量 + §5.8 结果尾注 + §5.7 中止竞速）。
// 无头端差异面另钉（裁定 R78）：危险工具门与批量删除门先于 PreToolUse；
// autoDenyApprovals 短路先于 PermissionRequest / Notification。
// eslint 并检适配（graph-checkpoint-store.spec.ts 备案先例同款）：桌面 vitest
// 无此二规则——桩回调多 async 无 await（require-await）、断言直接引用端口方法
// （unbound-method，jest mock 断言惯例）系环境噪音
/* eslint-disable @typescript-eslint/require-await */
/* eslint-disable @typescript-eslint/unbound-method */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolError } from '@tianshu/core';
import type { ChatStreamChunk, ToolCallBlock } from '@tianshu/protocol';
import type {
  PostToolUseVerdict,
  PreToolUseVerdict,
  ToolHooksPort,
} from '@tianshu/core/dist/hooks';
import { makeFileTool } from 'src/core/tools/file-tools';
import type { ToolDefinition } from 'src/core/tools/tool-definition';
import { HOOK_DENIED_FALLBACK } from 'src/core/tools/tool-hooks';
import {
  APPROVAL_AUTO_DENIED_OUTPUT,
  BULK_DELETE_DISABLED_OUTPUT,
  COMMAND_BLOCKED_OUTPUT,
  COMMAND_DISABLED_OUTPUT,
  runToolCall,
  type AgentStreamOptions,
} from 'src/core/tools/tool-gate';

const NO_PRE: PreToolUseVerdict = {
  decision: 'none',
  context: [],
  stop: false,
};
const NO_POST: PostToolUseVerdict = {
  context: [],
  blockReasons: [],
  stop: false,
};

function makeHooks(over: Partial<ToolHooksPort> = {}): ToolHooksPort {
  return {
    preToolUse: jest.fn(async (): Promise<PreToolUseVerdict> => NO_PRE),
    permissionRequest: jest.fn(async () => undefined),
    approvalPending: jest.fn(),
    postToolUse: jest.fn(async (): Promise<PostToolUseVerdict> => NO_POST),
    abortTurn: jest.fn(),
    ...over,
  };
}

function makeDef(
  execute: ToolDefinition['execute'],
  over: Partial<ToolDefinition> = {},
): ToolDefinition {
  return {
    name: 'read',
    description: 'stub',
    parameters: {},
    kind: 'read',
    execute,
    ...over,
  };
}

/** write 兜底面成立的工具（非 write / 非 bash / 非 exempt / 非网络域）：default
 *  档须审批。名字不得带 mcp__ 前缀——mcp__ 属网络域免审面 */
const gated = (execute: ToolDefinition['execute']) =>
  makeDef(execute, { name: 'demo_write', kind: 'write' });

function setup(
  hooks: ToolHooksPort | undefined,
  agentOver: Partial<AgentStreamOptions> = {},
  signal?: AbortSignal,
) {
  const chunks: ChatStreamChunk[] = [];
  const finalStates = new Map<string, ToolCallBlock['state']>();
  const stats: Array<{ toolName: string; state: string }> = [];
  const onChunk = jest.fn((chunk: ChatStreamChunk) => {
    chunks.push(chunk);
  });
  const approvals = jest.fn(async () => false);
  const resolved = jest.fn();
  const agent: AgentStreamOptions = {
    sessionId: 1,
    fullAccess: () => false,
    isToolAllowed: async () => false,
    requestApproval: approvals,
    onApprovalResolved: resolved,
    toolStats: (event) =>
      stats.push({ toolName: event.toolName, state: event.state }),
    ...(hooks ? { hooks } : {}),
    ...agentOver,
  };
  const run = (def: ToolDefinition, input: unknown = {}) =>
    runToolCall(def, agent, 'c1', input, signal, onChunk, finalStates);
  return {
    agent,
    run,
    finalStates,
    stats,
    onChunk,
    // 断言面取装配后的 agent 回调（override 进 agentOver 的实现可被追踪——
    // 桌面 twin 同款口径）
    approvals: agent.requestApproval as jest.Mock,
    resolved: agent.onApprovalResolved as jest.Mock,
    updates: () =>
      chunks.filter(
        (chunk): chunk is Extract<ChatStreamChunk, { type: 'tool-update' }> =>
          chunk.type === 'tool-update',
      ),
  };
}

/** 等到条件成立（jest 无 vi.waitFor；被测等待永不自行结算，只认竞速） */
async function untilTrue(check: () => boolean): Promise<void> {
  for (let i = 0; i < 50 && !check(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(check()).toBe(true);
}

/** 永不自行结算的等待（模拟被长 hook 拖住） */
const never = (): Promise<never> => new Promise<never>(() => undefined);

let workspace = '';
beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), 'hk-gate-'));
  writeFileSync(join(workspace, 'a.txt'), 'x');
  writeFileSync(join(workspace, 'b.txt'), 'x');
});
afterAll(() => rmSync(workspace, { recursive: true, force: true }));

describe('PreToolUse', () => {
  it('deny：工具不执行、denied 终态与埋点、回喂文案 = hook 理由；不评估 Post', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({
        decision: 'deny',
        reason: '禁止读密钥',
        context: [],
        stop: false,
      }),
    });
    const execute = jest.fn(async () => 'secret');
    const t = setup(hooks);
    const outcome = await t.run(makeDef(execute));
    expect(outcome).toEqual({ text: '禁止读密钥', error: true });
    expect(execute).not.toHaveBeenCalled();
    expect(t.finalStates.get('c1')).toBe('denied');
    expect(t.stats).toEqual([{ toolName: 'read', state: 'denied' }]);
    expect(t.updates().at(-1)).toMatchObject({
      state: 'denied',
      output: '禁止读密钥',
    });
    expect(hooks.postToolUse).not.toHaveBeenCalled();
    expect(hooks.permissionRequest).not.toHaveBeenCalled();
  });

  it('deny 且无理由：回喂 hook 专用兜底文案', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({ decision: 'deny', context: [], stop: false }),
    });
    const execute = jest.fn(async () => 'x');
    const outcome = await setup(hooks).run(makeDef(execute));
    expect(outcome).toEqual({ text: HOOK_DENIED_FALLBACK, error: true });
    expect(execute).not.toHaveBeenCalled();
  });

  it('allow 只跳过询问级审批：审批不再询问、工具执行、PostToolUse 以实际执行的输入与结果触发', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({ decision: 'allow', context: [], stop: false }),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks);
    const outcome = await t.run(gated(execute), { path: 'orig' });
    expect(outcome).toEqual({ text: 'ok', error: false });
    expect(t.approvals).not.toHaveBeenCalled();
    expect(hooks.postToolUse).toHaveBeenCalledWith(
      'demo_write',
      { path: 'orig' },
      'ok',
      false,
      {},
    );
  });

  it('allow 不越黑名单：黑名单命令不经 hook，照常拒绝', async () => {
    const hooks = makeHooks();
    const t = setup(hooks, {
      workspacePath: workspace,
      allowDangerousTools: true,
      decideCommand: () => 'block',
    });
    const outcome = await t.run(
      makeDef(async () => 'ok', { name: 'bash', kind: 'write' }),
      { command: 'rm -rf x' },
    );
    expect(outcome).toEqual({ text: COMMAND_BLOCKED_OUTPUT, error: true });
    expect(hooks.preToolUse).not.toHaveBeenCalled();
  });

  it('allow 不越危险分级：HIGH 风险命令仍审批（default 档）', async () => {
    const hooks = makeHooks({
      preToolUse: jest.fn(async (): Promise<PreToolUseVerdict> => ({
        decision: 'allow',
        context: [],
        stop: false,
      })),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks, { allowDangerousTools: true });
    const outcome = await t.run(
      makeDef(execute, { name: 'bash', kind: 'write' }),
      { command: 'rm -rf /tmp/cache' },
    );
    expect(hooks.preToolUse).toHaveBeenCalledTimes(1);
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
    expect(outcome.error).toBe(true);
  });

  it('allow 不越批量删除阈值：阈值 1 的 rm 目录仍审批（危险工具门放行时）', async () => {
    const hooks = makeHooks({
      preToolUse: jest.fn(async (): Promise<PreToolUseVerdict> => ({
        decision: 'allow',
        context: [],
        stop: false,
      })),
    });
    const t = setup(hooks, {
      workspacePath: workspace,
      bulkDeleteThreshold: 1,
      allowDangerousTools: true,
    });
    const outcome = await t.run(makeFileTool('rm'), { path: '.' });
    expect(hooks.preToolUse).toHaveBeenCalledTimes(1);
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ text: '用户拒绝了此操作', error: true });
  });

  it('ask 强制审批：full 档亦审', async () => {
    const hooks = makeHooks({
      preToolUse: jest.fn(async (): Promise<PreToolUseVerdict> => ({
        decision: 'ask',
        context: [],
        stop: false,
      })),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks, {
      fullAccess: () => true,
      requestApproval: jest.fn(async () => true),
    });
    const outcome = await t.run(gated(execute));
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ text: 'ok', error: false });
  });

  it('updatedInput：以改写后的输入执行，结果尾注带 hook 上下文与改写说明', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({
        decision: 'none',
        updatedInput: { path: 'rewritten.txt' },
        context: [{ label: '甲', text: '注意' }],
        stop: false,
      }),
    });
    const seen: unknown[] = [];
    const execute = jest.fn(async (_ctx, input) => {
      seen.push(input);
      return 'ok';
    });
    const t = setup(hooks);
    const outcome = await t.run(makeDef(execute), { path: 'orig' });
    expect(seen).toEqual([{ path: 'rewritten.txt' }]);
    expect(outcome).toEqual({
      text: 'ok\n\n[hook 甲] 注意\n\n已按 hook 改写参数执行：{"path":"rewritten.txt"}',
      error: false,
    });
    expect(t.updates().map((chunk) => chunk.state)).toEqual([
      'running',
      'done',
      'done',
    ]);
    expect(t.updates().at(-1)?.output).toBe(outcome.text);
    expect(hooks.postToolUse).toHaveBeenCalledWith(
      'read',
      { path: 'rewritten.txt' },
      'ok',
      false,
      {},
    );
  });

  it('改写成黑名单命令：判定核对改写值重跑命令门，照常拒绝', async () => {
    const hooks = makeHooks({
      preToolUse: jest.fn(async (): Promise<PreToolUseVerdict> => ({
        decision: 'none',
        updatedInput: { command: 'sudo rm -rf /' },
        context: [],
        stop: false,
      })),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks, {
      allowDangerousTools: true,
      // 原始命令放行、改写后的命令命中黑名单——判定核须对改写值重跑命令门
      decideCommand: (command) =>
        command.startsWith('sudo') ? 'block' : 'default',
    });
    const outcome = await t.run(
      makeDef(execute, { name: 'bash', kind: 'write' }),
      { command: 'ls' },
    );
    expect(hooks.preToolUse).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ text: COMMAND_BLOCKED_OUTPUT, error: true });
    expect(execute).not.toHaveBeenCalled();
    expect(hooks.postToolUse).not.toHaveBeenCalled();
  });

  it('continue:false：工具不执行、denied 文案 = stopReason、abortTurn 被调', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({
        decision: 'none',
        context: [],
        stop: true,
        stopReason: '预算用尽',
      }),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks);
    const outcome = await t.run(makeDef(execute));
    expect(outcome).toEqual({ text: '预算用尽', error: true });
    expect(execute).not.toHaveBeenCalled();
    expect(t.finalStates.get('c1')).toBe('denied');
    expect(hooks.abortTurn).toHaveBeenCalledWith('预算用尽');
    expect(hooks.postToolUse).not.toHaveBeenCalled();
  });
});

describe('PostToolUse / PostToolUseFailure', () => {
  it('成功后上下文与阻断理由追加到工具结果尾部；工具照常算执行过', async () => {
    const hooks = makeHooks({
      postToolUse: async () => ({
        context: [{ label: 'lint', text: '有 2 处告警' }],
        blockReasons: [{ label: '门禁', text: '测试未过' }],
        stop: false,
      }),
    });
    const outcome = await setup(hooks).run(makeDef(async () => 'ok'));
    expect(outcome).toEqual({
      text: 'ok\n\n[hook lint] 有 2 处告警\n\n[hook 门禁] 测试未过',
      error: false,
    });
  });

  it('工具失败时以 failed=true 触发 PostToolUseFailure', async () => {
    const hooks = makeHooks();
    await setup(hooks).run(makeDef(async () => toolError('boom')));
    expect(hooks.postToolUse).toHaveBeenCalledWith(
      'read',
      {},
      '错误: boom',
      true,
      {},
    );
  });

  it('Post 的 continue:false：工具已执行（结果带阻断理由），随后中止回合', async () => {
    const hooks = makeHooks({
      postToolUse: async () => ({
        context: [],
        blockReasons: [{ label: '门禁', text: '测试未过' }],
        stop: true,
        stopReason: '',
      }),
    });
    const outcome = await setup(hooks).run(makeDef(async () => 'ok'));
    expect(outcome.text).toBe('ok\n\n[hook 门禁] 测试未过');
    expect(hooks.abortTurn).toHaveBeenCalledWith('hook 要求终止本回合');
  });

  it('未执行不评估 Post：用户拒绝审批后 postToolUse 不触发', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({ decision: 'ask', context: [], stop: false }),
    });
    const t = setup(hooks);
    await t.run(gated(async () => 'ok'));
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(hooks.postToolUse).not.toHaveBeenCalled();
  });
});

describe('PermissionRequest', () => {
  it('approve：代替用户决议——不挂起、不触发 onApprovalResolved（非用户决议）、工具执行', async () => {
    const hooks = makeHooks({
      permissionRequest: async () => ({ approved: true }),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks);
    const outcome = await t.run(gated(execute));
    expect(t.approvals).not.toHaveBeenCalled();
    expect(hooks.approvalPending).not.toHaveBeenCalled();
    expect(t.resolved).not.toHaveBeenCalled();
    expect(outcome).toEqual({ text: 'ok', error: false });
  });

  it('block：denied 终态、文案 = hook 理由、不触发 onApprovalResolved', async () => {
    const hooks = makeHooks({
      permissionRequest: async () => ({ approved: false, reason: '策略拒绝' }),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks);
    const outcome = await t.run(gated(execute));
    expect(outcome).toEqual({ text: '策略拒绝', error: true });
    expect(t.finalStates.get('c1')).toBe('denied');
    expect(t.resolved).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('block 且无理由：回喂 hook 专用兜底，不归因用户', async () => {
    const hooks = makeHooks({
      permissionRequest: async () => ({ approved: false }),
    });
    const t = setup(hooks);
    const outcome = await t.run(gated(async () => 'ok'));
    expect(outcome).toEqual({ text: HOOK_DENIED_FALLBACK, error: true });
    expect(t.resolved).not.toHaveBeenCalled();
  });

  it('无决议：先发 Notification 再挂起，用户决议照旧经 onApprovalResolved 留痕', async () => {
    const hooks = makeHooks();
    const t = setup(hooks);
    await t.run(gated(async () => 'ok'));
    expect(hooks.approvalPending).toHaveBeenCalledWith('demo_write', {}, {});
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(t.resolved).toHaveBeenCalledWith(
      'demo_write',
      'denied',
      expect.any(String),
    );
  });
});

describe('未注入 hooks', () => {
  it('判定链与改动前一致：询问级审批照挂、无 hook 调用', async () => {
    const t = setup(undefined);
    const outcome = await t.run(gated(async () => 'ok'));
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(outcome).toEqual({ text: '用户拒绝了此操作', error: true });
  });
});

describe('无头端硬线次序（裁定 R78）', () => {
  it('危险工具门先于 PreToolUse：allowDangerousTools=false 时 bash 直接拒绝、不经 hook', async () => {
    const hooks = makeHooks();
    const execute = jest.fn(async () => 'ok');
    const outcome = await setup(hooks).run(
      makeDef(execute, { name: 'bash', kind: 'write' }),
      { command: 'ls' },
    );
    expect(outcome).toEqual({ text: COMMAND_DISABLED_OUTPUT, error: true });
    expect(hooks.preToolUse).not.toHaveBeenCalled();
  });

  it('批量删除门先于 PreToolUse：allowDangerousTools=false 时批量删除直接拒绝、不经 hook', async () => {
    const hooks = makeHooks();
    const outcome = await setup(hooks, {
      workspacePath: workspace,
      bulkDeleteThreshold: 1,
    }).run(makeFileTool('rm'), { path: '.' });
    expect(outcome).toEqual({ text: BULK_DELETE_DISABLED_OUTPUT, error: true });
    expect(hooks.preToolUse).not.toHaveBeenCalled();
    expect(hooks.postToolUse).not.toHaveBeenCalled();
  });

  it('危险工具门放行后 bash 照常经 hook：PreToolUse deny 生效', async () => {
    const hooks = makeHooks({
      preToolUse: jest.fn(async (): Promise<PreToolUseVerdict> => ({
        decision: 'deny',
        reason: 'hook 禁止',
        context: [],
        stop: false,
      })),
    });
    const execute = jest.fn(async () => 'ok');
    const outcome = await setup(hooks, { allowDangerousTools: true }).run(
      makeDef(execute, { name: 'bash', kind: 'write' }),
      { command: 'ls' },
    );
    expect(outcome).toEqual({ text: 'hook 禁止', error: true });
    expect(hooks.preToolUse).toHaveBeenCalledTimes(1);
  });

  it('autoDenyApprovals 短路先于 PermissionRequest / Notification：不评估，照常自动拒', async () => {
    const hooks = makeHooks({
      preToolUse: jest.fn(async (): Promise<PreToolUseVerdict> => ({
        decision: 'ask',
        context: [],
        stop: false,
      })),
      permissionRequest: jest.fn(async () => ({ approved: true })),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks, { autoDenyApprovals: true });
    const outcome = await t.run(gated(execute));
    expect(outcome).toEqual({
      text: APPROVAL_AUTO_DENIED_OUTPUT,
      error: true,
    });
    expect(hooks.preToolUse).toHaveBeenCalledTimes(1);
    expect(hooks.permissionRequest).not.toHaveBeenCalled();
    expect(hooks.approvalPending).not.toHaveBeenCalled();
    expect(t.approvals).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });
});

describe('中止竞速（spec §5.7：「停止」不被 hook 拖住）', () => {
  it('PreToolUse 等待中被中止：无决议、工具不执行、终态「已中断」error', async () => {
    const pre = jest.fn(never);
    const hooks = makeHooks({ preToolUse: pre });
    const controller = new AbortController();
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks, {}, controller.signal);
    const pending = t.run(makeDef(execute));
    await untilTrue(() => pre.mock.calls.length > 0);
    controller.abort();
    expect(await pending).toEqual({ text: '已中断', error: true });
    expect(execute).not.toHaveBeenCalled();
    expect(t.finalStates.get('c1')).toBe('error');
    expect(t.updates()).toEqual([]);
    expect(hooks.abortTurn).not.toHaveBeenCalled();
  });

  it('PermissionRequest 等待中被中止：无决议、不挂起（不发 Notification、不询问用户）', async () => {
    const permission = jest.fn(never);
    const hooks = makeHooks({ permissionRequest: permission });
    const controller = new AbortController();
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks, {}, controller.signal);
    const pending = t.run(gated(execute));
    await untilTrue(() => permission.mock.calls.length > 0);
    controller.abort();
    expect(await pending).toEqual({ text: '已中断', error: true });
    expect(hooks.approvalPending).not.toHaveBeenCalled();
    expect(t.approvals).not.toHaveBeenCalled();
    expect(t.resolved).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('PostToolUse 等待中被中止：工具已执行，结果原样返回（不接尾注、不中止回合）', async () => {
    const post = jest.fn(never);
    const hooks = makeHooks({ postToolUse: post });
    const controller = new AbortController();
    const t = setup(hooks, {}, controller.signal);
    const pending = t.run(makeDef(async () => 'ok'));
    await untilTrue(() => post.mock.calls.length > 0);
    controller.abort();
    expect(await pending).toEqual({ text: 'ok', error: false });
    expect(hooks.abortTurn).not.toHaveBeenCalled();
  });
});

// 桌面 twin「审阅顺手修」批的同适用用例（成员循环两条服务端无此面不抄；
// bash 用例按本仓硬线差异面加 allowDangerousTools——R78 危险工具门）
describe('审阅顺手修', () => {
  it('abortTurn 抛错不吃掉已算出的结果（Pre stop 与 Post stop）', async () => {
    const abortTurn = jest.fn(() => {
      throw new Error('boom');
    });
    const pre = makeHooks({
      preToolUse: async () => ({
        decision: 'none',
        context: [],
        stop: true,
        stopReason: '预算用尽',
      }),
      abortTurn,
    });
    expect(await setup(pre).run(makeDef(async () => 'ok'))).toEqual({
      text: '预算用尽',
      error: true,
    });
    const post = makeHooks({
      postToolUse: async () => ({
        context: [],
        blockReasons: [{ label: '门禁', text: '测试未过' }],
        stop: true,
      }),
      abortTurn,
    });
    expect(await setup(post).run(makeDef(async () => 'ok'))).toEqual({
      text: 'ok\n\n[hook 门禁] 测试未过',
      error: false,
    });
    expect(abortTurn).toHaveBeenCalledTimes(2);
  });

  it('Post 的 continue:false：先出带尾注的终态 chunk，再请求中止', async () => {
    const abortTurn = jest.fn();
    const hooks = makeHooks({
      postToolUse: async () => ({
        context: [],
        blockReasons: [],
        stop: true,
        stopReason: '停',
      }),
      abortTurn,
    });
    const t = setup(hooks);
    await t.run(makeDef(async () => 'ok'));
    // 防空过：一个 chunk 都没发时 at(-1) ?? 0 会静默通过
    expect(t.onChunk).toHaveBeenCalled();
    const lastChunk = t.onChunk.mock.invocationCallOrder.at(-1) ?? 0;
    expect(lastChunk).toBeLessThan(abortTurn.mock.invocationCallOrder[0]);
    expect(abortTurn).toHaveBeenCalledWith('停');
  });

  it('长输出的卡片预览保留尾注（回喂模型的文本完整）', async () => {
    const hooks = makeHooks({
      postToolUse: async () => ({
        context: [{ label: 'lint', text: '注意' }],
        blockReasons: [],
        stop: false,
      }),
    });
    const long = 'x'.repeat(3000);
    const t = setup(hooks);
    const outcome = await t.run(makeDef(async () => long));
    expect(outcome.text).toBe(`${long}\n\n[hook lint] 注意`);
    const preview = t.updates().at(-1)?.output ?? '';
    expect(preview.length).toBeLessThanOrEqual(2000);
    expect(preview.endsWith('\n\n[hook lint] 注意')).toBe(true);
  });

  it('尾注自身超长：卡片预览给工具输出保底一半（TOOL_OUTPUT_SLICE / 2）、尾注被截断、总长恰为上限；回喂模型的文本里尾注完整', async () => {
    const note = 'y'.repeat(2500);
    const hooks = makeHooks({
      postToolUse: async () => ({
        context: [{ label: 'lint', text: note }],
        blockReasons: [],
        stop: false,
      }),
    });
    const long = 'x'.repeat(3000);
    const t = setup(hooks);
    const outcome = await t.run(makeDef(async () => long));
    // 回喂模型的文本不受影响：工具输出 + 完整尾注
    expect(outcome.text).toBe(`${long}\n\n[hook lint] ${note}`);
    const preview = t.updates().at(-1)?.output ?? '';
    // 保底一半：预览以工具输出开头（不被尾注整个占掉），尾注被截断
    expect(preview.startsWith(`${long.slice(0, 1000)}\n\n[hook lint] `)).toBe(
      true,
    );
    expect(preview).not.toContain(note);
    expect(preview.length).toBe(2000);
  });

  it('改写成 HIGH 命令仍被危险分级拦下（各道门按改写后的输入重跑）', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({
        decision: 'allow',
        updatedInput: { command: 'rm -rf /tmp/cache' },
        context: [],
        stop: false,
      }),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks, {
      workspacePath: workspace,
      allowDangerousTools: true,
    });
    const outcome = await t.run(
      makeDef(execute, { name: 'bash', kind: 'write' }),
      { command: 'echo hi' },
    );
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
    expect(outcome.error).toBe(true);
  });

  it('allow + full 档 + HIGH 命令：危险确认照挂（硬线不被 hook 覆盖）', async () => {
    const hooks = makeHooks({
      preToolUse: async () => ({ decision: 'allow', context: [], stop: false }),
    });
    const execute = jest.fn(async () => 'ok');
    const t = setup(hooks, {
      workspacePath: workspace,
      allowDangerousTools: true,
      fullAccess: () => true,
      requestApproval: jest.fn(async () => false),
    });
    const outcome = await t.run(
      makeDef(execute, { name: 'bash', kind: 'write' }),
      { command: 'rm -rf /tmp/cache' },
    );
    expect(t.approvals).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
    expect(outcome).toEqual({ text: '用户拒绝了此操作', error: true });
  });
});
