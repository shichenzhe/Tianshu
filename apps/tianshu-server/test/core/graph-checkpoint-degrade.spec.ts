// A1 批 Task 2 review F-3/R-2（2026-11-26）：server mirror 降级路径用例——
// native 构造期失败（monorepo 主树 Electron ABI 于系统 Node：bindings 把
// dlopen 延迟到构造器，require 成功、new Database 抛 ERR_DLOPEN_FAILED）
// 必须降级停用 saver（compile 注空），图运行行为与未接 checkpointer 的
// 现状零变化；且降级 sticky（全程恰一次构造尝试 + 恰一次 warn——
// review R-1 锚：修复前每次调用重试构造并重复告警）。
// better-sqlite3 经 jest.mock 整体顶替（优先级高于 moduleNameMapper 的
// .native-node 映射）。R-2 教训备案：生产消费面是
// `const Database = require('better-sqlite3')` 直取模块对象——mock 工厂
// 返回值即 module.exports，构造器必须直出（先前包在 default 导出里，
// 生产侧实际抛 "mods.Database is not a constructor"，类体从不执行、
// 构造计数恒 0，「零重试」断言恒真）。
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
  // module.exports 直出构造器（生产 require 直取），attempts 作静态侧信道
  return Object.assign(AbiMismatchDatabase, { attempts });
});
jest.mock('../../src/core/security/command-gate', () => ({
  commandGate: jest.fn(() => 'default'),
}));
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Logger } from '@nestjs/common';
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

/** checkpoint-store 降级 warn 计数（Nest Logger 实例面） */
let warnSpy: jest.SpyInstance;
const degradeWarns = (): number =>
  (warnSpy.mock.calls as Array<[unknown, ...unknown[]]>).filter((call) =>
    String(call[0]).includes('SqliteSaver'),
  ).length;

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
  warnSpy = jest.spyOn(Logger.prototype, 'warn');
});

afterAll(() => {
  warnSpy.mockRestore();
  resetGraphExecutorRuntime();
  delete process.env.TIANSHU_DB_URL;
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('checkpoint-store 构造期 ABI 失败降级（review F-1/F-3/R-1/R-2）', () => {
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
    // 首失败即降级：此后的直呼不再构造
    expect(attempts.constructorCalls).toBe(1);
    expect(degradeWarns()).toBe(1);
  });

  it('降级 sticky：第二次图运行零重试零重复告警（全程恰 1 构造 + 1 warn）', async () => {
    const model = new FakeInvokeModel([
      { content: '调研结论' },
      { content: '最终报告' },
    ]);
    const outcome = await executeGraphRun(runParams, makeDeps(model));
    expect(outcome).toBe('success');
    // R-1 锚：修复前每次 getCheckpointSaver 都重试构造并重复 warn
    //（模块缓存命中先于降级标记检查），本断言当时必红
    expect(attempts.constructorCalls).toBe(1);
    expect(degradeWarns()).toBe(1);
    expect(getCheckpointSaver()).toBeUndefined();
    expect(attempts.constructorCalls).toBe(1);
    expect(degradeWarns()).toBe(1);
  });
});
