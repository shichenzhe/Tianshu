// TB-T2/R3 缺口 2 直证（spec §4.2 本意）：桥 write 工具（browser_click/
// browser_type——发 tool.request 的）豁免 server 本机 write 门禁——default
// accessMode（autoDenyApprovals=true、无完全访问、无工具记忆）下不经
// APPROVAL_AUTO_DENIED_OUTPUT 本机拒绝，直接发出 tool.request 挂起等控制端
// respond；对照非桥非免审 write（rm——权限放宽 spec §4.4 后
// write 已免审直执行，兜底审批面剩余项）照旧本机自动拒绝（豁免面
// 精确到桥工具+免审集，非全部 write）。
import type { ToolRequestPayload } from '@tianshu/protocol';
import { toolError, type ToolResult } from '@tianshu/core';
import {
  installBridgeRuntime,
  resetBridgeRuntime,
  respondBridgeTool,
} from 'src/core/tools/bridge/bridge-registry';
import { BROWSER_BRIDGE_TOOLS } from 'src/core/tools/bridge/browser-bridge-tools';
import { FILE_TOOLS } from 'src/core/tools/file-tools';
import type { ToolDefinition } from 'src/core/tools/tool-definition';
import {
  APPROVAL_AUTO_DENIED_OUTPUT,
  runToolCall,
  type AgentStreamOptions,
} from 'src/core/tools/tool-gate';
import type { ChatStreamChunk } from '@tianshu/protocol';
import { waitFor } from '../support/wait-for';

const published: ToolRequestPayload[] = [];

/** 桥运行时替身：广播捕获 + 恒一订阅者（在线）+ 30s 超时 */
beforeEach(() => {
  published.length = 0;
  installBridgeRuntime({
    publishToolRequest: (payload) => published.push(payload),
    subscriberCount: () => 1,
    timeoutMs: () => 30_000,
    onSubscribersChanged: () => () => {},
  });
});

afterEach(() => {
  resetBridgeRuntime();
});

/** default accessMode 语义的 agent：write 必审批 + 无应答方自动拒绝 */
function defaultModeAgent(): AgentStreamOptions {
  return {
    sessionId: 7,
    fullAccess: () => false,
    isToolAllowed: () => Promise.resolve(false),
    requestApproval: () => Promise.resolve(false),
    autoDenyApprovals: true,
  };
}

function findTool(name: string) {
  const tool = BROWSER_BRIDGE_TOOLS.find((def) => def.name === name);
  if (!tool) throw new Error(`桥工具未注册: ${name}`);
  return tool;
}

describe('桥 write 工具豁免本机 write 门禁（TB-T2/R3）', () => {
  it('browser_click：default 模式下发出 tool.request（非本机拒绝 chunk），respond 成功回喂', async () => {
    const chunks: ChatStreamChunk[] = [];
    const pending = runToolCall(
      findTool('browser_click'),
      defaultModeAgent(),
      'tc1',
      { idx: 3 },
      undefined,
      (chunk) => chunks.push(chunk),
    );
    await waitFor(() => expect(published).toHaveLength(1));
    expect(published[0]).toMatchObject({
      sessionId: 7,
      tool: 'browser_click',
      args: { idx: 3 },
    });
    expect(typeof published[0].requestId).toBe('string');

    respondBridgeTool(published[0].requestId, { ok: true, output: 'OK' });
    await expect(pending).resolves.toEqual({ text: 'OK', error: false });
    // 无 denied/awaiting-approval chunk：审批语义在控制端（spec §4.2）
    expect(
      chunks.filter(
        (chunk) =>
          chunk.type === 'tool-update' &&
          (chunk as { state: string }).state === 'denied',
      ),
    ).toHaveLength(0);
    expect(
      chunks.filter((chunk) => chunk.type === 'approval-request'),
    ).toHaveLength(0);
  }, 15000);

  it('browser_click：控制端拒绝 → 工具错误文案回喂（循环继续，非本机拒绝）', async () => {
    const pending = runToolCall(
      findTool('browser_click'),
      defaultModeAgent(),
      'tc2',
      { idx: 1 },
      undefined,
    );
    await waitFor(() => expect(published).toHaveLength(1));
    respondBridgeTool(published[0].requestId, {
      ok: false,
      error: 'denied by user',
    });
    // 桥错误臂经 gate toolResultText 收口回喂（C1 批 Task 5）
    await expect(pending).resolves.toEqual({
      text: '错误: denied by user',
      error: true,
    });
  }, 10000);

  it('豁免面精确：rm（非桥非免审）default 模式照旧本机自动拒绝，不发 tool.request', async () => {
    const deleteFile = FILE_TOOLS.find((def) => def.name === 'rm');
    if (!deleteFile) throw new Error('rm 未注册');
    const chunks: ChatStreamChunk[] = [];
    const output = await runToolCall(
      deleteFile,
      { ...defaultModeAgent(), workspacePath: '/tmp/ws' },
      'tc3',
      { path: 'a.txt' },
      undefined,
      (chunk) => chunks.push(chunk),
    );
    expect(output).toEqual({
      text: APPROVAL_AUTO_DENIED_OUTPUT,
      error: true,
    });
    expect(published).toHaveLength(0);
    expect(
      chunks.filter(
        (chunk) =>
          chunk.type === 'tool-update' &&
          (chunk as { state: string }).state === 'denied',
      ),
    ).toHaveLength(1);
  });
});

// C1 批 Task 5：runToolCall 返回 ToolRunOutcome 协议单测（mirror
// tests/ai/tool-gate-outcome.test.ts 同构）——终态判定脱离「错误:」字符串
// 前缀。三面钉死：(a) 结构化错误臂 → error 终态 + finalStates 登记 +
// toolStats error + 回喂「错误: x」；(b) 成功直返文案恰含「错误:」前缀
// （旧协议假阳性）→ done 终态、finalStates 无记录；(c) denied 与两条
// 中止路径（审批中止/执行中止）→ error: true 且 text 原文零前缀新增
//（执行中止文案「已中断」不加前缀）。
function makeAgent(over: Partial<AgentStreamOptions> = {}): AgentStreamOptions {
  return {
    sessionId: 1,
    fullAccess: () => false,
    isToolAllowed: () => Promise.resolve(false),
    requestApproval: () => Promise.resolve(true),
    ...over,
  };
}

function makeDef(
  output: ToolResult,
  over: Partial<ToolDefinition> = {},
): ToolDefinition {
  return {
    name: 'read',
    description: 'outcome stub',
    parameters: {},
    kind: 'read',
    execute: () => Promise.resolve(output),
    ...over,
  };
}

describe('runToolCall ToolRunOutcome（C1 批 Task 5）', () => {
  it('结构化错误臂 → chunk error 终态 + finalStates 登记 + toolStats error + 回喂「错误: x」', async () => {
    const chunks: ChatStreamChunk[] = [];
    const events: Array<{
      toolName: string;
      state: string;
      durationMs?: number;
    }> = [];
    const finalStates = new Map<string, 'done' | 'denied' | 'error'>();
    const outcome = await runToolCall(
      makeDef(toolError('x')),
      makeAgent({ toolStats: (e) => events.push(e) }),
      'c-err',
      {},
      undefined,
      (c) => chunks.push(c),
      finalStates,
    );
    expect(outcome).toEqual({ text: '错误: x', error: true });
    expect(finalStates.get('c-err')).toBe('error');
    expect(chunks.filter((c) => c.type === 'tool-update')).toEqual([
      {
        type: 'tool-update',
        toolCallId: 'c-err',
        toolName: 'read',
        state: 'running',
      },
      {
        type: 'tool-update',
        toolCallId: 'c-err',
        toolName: 'read',
        state: 'error',
        output: '错误: x',
      },
    ]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ toolName: 'read', state: 'error' });
    expect(typeof events[0]?.durationMs).toBe('number');
  });

  it('成功直返文案含「错误:」前缀（旧协议假阳性）→ done 终态、finalStates 无记录', async () => {
    const chunks: ChatStreamChunk[] = [];
    const finalStates = new Map<string, 'done' | 'denied' | 'error'>();
    const outcome = await runToolCall(
      makeDef('错误: 这是文件内容'),
      makeAgent(),
      'c-ok',
      {},
      undefined,
      (c) => chunks.push(c),
      finalStates,
    );
    expect(outcome).toEqual({ text: '错误: 这是文件内容', error: false });
    expect(finalStates.has('c-ok')).toBe(false);
    const last = chunks.at(-1);
    expect(last).toMatchObject({ state: 'done', output: '错误: 这是文件内容' });
  });

  it('审批拒绝 → denied chunk/文案/终态逐字保持，outcome 包 error: true', async () => {
    const chunks: ChatStreamChunk[] = [];
    const finalStates = new Map<string, 'done' | 'denied' | 'error'>();
    const outcome = await runToolCall(
      makeDef('用户拒绝了此操作', { kind: 'write' }),
      makeAgent({ requestApproval: () => Promise.resolve(false) }),
      'c-denied',
      {},
      undefined,
      (c) => chunks.push(c),
      finalStates,
    );
    expect(outcome).toEqual({ text: '用户拒绝了此操作', error: true });
    expect(finalStates.get('c-denied')).toBe('denied');
    const denied = chunks.find(
      (chunk) =>
        chunk.type === 'tool-update' &&
        (chunk as { state: string }).state === 'denied',
    );
    expect(denied).toMatchObject({
      toolCallId: 'c-denied',
      output: '用户拒绝了此操作',
    });
  });

  it('审批中止 → finalStates error + 「已中断」回喂，outcome error: true', async () => {
    const finalStates = new Map<string, 'done' | 'denied' | 'error'>();
    const controller = new AbortController();
    const pending = runToolCall(
      makeDef('已中断', { kind: 'write' }),
      makeAgent({
        requestApproval: () => new Promise<boolean>(() => {}),
      }),
      'c-aborted',
      {},
      controller.signal,
      undefined,
      finalStates,
    );
    controller.abort();
    const outcome = await pending;
    expect(outcome).toEqual({ text: '已中断', error: true });
    expect(finalStates.get('c-aborted')).toBe('error');
  });

  it('执行中止（raceWithAbort onAbort 胜出）→ 同口径 error: true，「已中断」原文不加前缀', async () => {
    const chunks: ChatStreamChunk[] = [];
    const events: Array<{ toolName: string; state: string }> = [];
    const finalStates = new Map<string, 'done' | 'denied' | 'error'>();
    const controller = new AbortController();
    const pending = runToolCall(
      // execute 永挂：abort 竞速必走 onAbort 分支（中止兜底）
      { ...makeDef('never'), execute: () => new Promise<ToolResult>(() => {}) },
      makeAgent({ toolStats: (e) => events.push(e) }),
      'c-exec-abort',
      {},
      controller.signal,
      (c) => chunks.push(c),
      finalStates,
    );
    controller.abort();
    const outcome = await pending;
    expect(outcome).toEqual({ text: '已中断', error: true });
    expect(finalStates.get('c-exec-abort')).toBe('error');
    // 中止早退不发终态 chunk / toolStats（口径保持）：只有 running
    expect(chunks.filter((c) => c.type === 'tool-update')).toEqual([
      {
        type: 'tool-update',
        toolCallId: 'c-exec-abort',
        toolName: 'read',
        state: 'running',
      },
    ]);
    expect(events).toEqual([]);
  });
});
