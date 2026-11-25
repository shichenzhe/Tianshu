// A1 批 Task 2 review F-3（2026-11-26）：server mirror 降级路径用例——
// native 构造期失败（monorepo 主树 Electron ABI 于系统 Node：bindings 把
// dlopen 延迟到构造器，require 成功、new Database 抛 ERR_DLOPEN_FAILED）
// 必须降级停用 saver（compile 注空），图运行行为与未接 checkpointer 的
// 现状零变化；且降级 sticky（每进程只 warn 一次、不重试构造）。
// 本文件正是 review Critical F-1 的复现锚：修复前图运行落 failed。
// better-sqlite3 经 jest.mock 整体顶替（优先级高于 package.json
// moduleNameMapper 的 .native-node 映射），构造器抛真实 code 形态。
jest.mock('better-sqlite3', () => {
  const attempts = { constructorCalls: 0 };
  class AbiMismatchDatabase {
    constructor() {
      attempts.constructorCalls += 1;
      const e = new Error(
        'The module was compiled against a different Node.js version ' +
          'using NODE_MODULE_VERSION 149. This version requires 137',
      );
      (e as NodeJS.ErrnoException).code = 'ERR_DLOPEN_FAILED';
      throw e;
    }
  }
  return { __esModule: true, default: AbiMismatchDatabase, attempts };
});
jest.mock('../../src/core/security/command-gate', () => ({
  commandGate: jest.fn(() => 'default'),
}));
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compileStateGraph } from '@tianshu/core';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { toLangChainTools } from 'src/core/tools/langchain-tool-adapter';
import {
  installGraphExecutorRuntime,
  resetGraphExecutorRuntime,
} from 'src/core/graph/executor-runtime';
import { getCheckpointSaver } from 'src/core/graph/checkpoint-store';
import { executeGraphRun } from 'src/core/graph/graph-executor';
import * as betterSqlite3Module from 'better-sqlite3';

/** mock 侧信道（构造计数——@types 面无此导出，经命名空间断言取出） */
const attempts = (
  betterSqlite3Module as unknown as {
    attempts: { constructorCalls: number };
  }
).attempts;

/** 脚本化假模型（两节点图各一答） */
class FakeInvokeModel {
  private calls = 0;

  constructor(private readonly replies: Array<{ content: string }>) {}

  invoke(): Promise<{ content: string }> {
    return Promise.resolve({
      content: this.replies[this.calls++]?.content ?? '',
    });
  }
}

const twoNodeGraphJson = JSON.stringify({
  version: 1,
  inputSchema: { topic: 'string' },
  nodes: [
    {
      id: 'research',
      name: '调研',
      kind: 'llm',
      modelId: 1,
      prompt: '调研 {{input.topic}}',
      tools: false,
      outputMode: 'text',
    },
    {
      id: 'report',
      name: '成文',
      kind: 'llm',
      modelId: 1,
      prompt: '基于 {{nodes.research.output}} 成文',
      tools: false,
      outputMode: 'text',
    },
  ],
  edges: [
    { from: 'research', to: 'report' },
    { from: 'report', to: 'END' },
  ],
});

const graphRow = {
  id: 5,
  name: 'demo',
  graphJson: twoNodeGraphJson,
  version: 1,
  enabled: true,
  userId: 1,
  createdAt: new Date(),
  updatedAt: new Date(),
} as never;

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tianshu-cp-degrade-'));
const checkpointsPath = path.join(tmpRoot, 'checkpoints.db');

const runtimeStub = {
  db: {
    graphRunNode: {
      upsert: () => Promise.resolve({}),
      count: () => Promise.resolve(0),
    },
    model: {
      findUnique: () =>
        Promise.resolve({
          id: 1,
          providerId: 2,
          modelId: 'test-model',
          type: 'llm',
        }),
    },
    provider: {
      findUnique: () =>
        Promise.resolve({
          id: 2,
          type: 'openai-compatible',
          baseUrl: 'http://localhost:9',
          apiKey: 'k',
          extraHeaders: null,
        }),
    },
  },
  runs: {
    createRun: () => Promise.resolve(9),
    finishRun: () => Promise.resolve(undefined),
  },
  checkpointsDbPath: () => checkpointsPath,
  workflowAssetsDir: () => path.join(tmpRoot, 'workflow-assets'),
} as never;

const makeDeps = (model: FakeInvokeModel) => ({
  createChatModel: () => model as unknown as BaseChatModel,
  toLangChainTools,
  compileStateGraph,
});

const runParams = {
  graph: graphRow,
  task: null,
  inputs: { topic: 'AI' },
  triggerType: 'manual' as const,
  attempt: 1,
  abort: new AbortController().signal,
  workspace: { id: 1, directoryPath: null },
};

beforeAll(() => {
  installGraphExecutorRuntime(runtimeStub);
});

afterAll(() => {
  resetGraphExecutorRuntime();
  delete process.env.TIANSHU_DB_URL;
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('checkpoint-store 构造期 ABI 失败降级（review F-1/F-3）', () => {
  it('构造抛 ERR_DLOPEN_FAILED → saver 停用、图运行仍 success（行为零变化）', async () => {
    const model = new FakeInvokeModel([
      { content: '调研结论' },
      { content: '最终报告' },
    ]);
    const outcome = await executeGraphRun(runParams, makeDeps(model));
    // F-1 复现锚：修复前构造错误穿透 compile 口 → run failed
    expect(outcome).toBe('success');
    expect(getCheckpointSaver()).toBeUndefined();
    expect(fs.existsSync(checkpointsPath)).toBe(false);
  });

  it('降级 sticky：第二次图运行不再重试构造（warn 一次语义）', async () => {
    const before = attempts.constructorCalls;
    const model = new FakeInvokeModel([
      { content: '调研结论' },
      { content: '最终报告' },
    ]);
    const outcome = await executeGraphRun(runParams, makeDeps(model));
    expect(outcome).toBe('success');
    expect(attempts.constructorCalls).toBe(before);
    expect(getCheckpointSaver()).toBeUndefined();
  });
});
