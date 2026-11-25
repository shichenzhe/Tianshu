// A1 批 Task 2（2026-11-25）：checkpoints.db 独立库装配层 server mirror——
// 懒建单例/幂等/deleteThreadByRun 反解与删除/关闭幂等单元面 + 装配面
// 注入口（graphCompileOptions port：默认 SQLite 引擎接 saver；PG 引擎
// 变体不注——ruling defer，不建 checkpoints.db）。
// better-sqlite3 经 jest moduleNameMapper 指桌面 .native-node node-ABI
// 副本（双 ABI 根治：主树 better-sqlite3 常驻 Electron ABI，系统 Node
// （jest/server 进程）不可载——见 checkpoint-store.ts 头注释）。
// eslint 并检适配（db-client.ts GA-T4 备案先例整文件豁免同款）：
// better-sqlite3 默认导入在 eslint projectService 下判 any（tsc 正常）
// + 运行时桩的窄面结构类型——unsafe-*/require-await 系环境噪音
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/require-await */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compileStateGraph } from '@tianshu/core';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import Database from 'better-sqlite3';
import { toLangChainTools } from 'src/core/tools/langchain-tool-adapter';
import {
  installGraphExecutorRuntime,
  resetGraphExecutorRuntime,
} from 'src/core/graph/executor-runtime';
import {
  closeCheckpointStore,
  deleteThreadByRun,
  getCheckpointSaver,
  purgeRunExternals,
  threadIdOfRun,
} from 'src/core/graph/checkpoint-store';
import { executeGraphRun } from 'src/core/graph/graph-executor';

/** 脚本化假模型（executor 非流式 invoke 消费面：content + usage_metadata） */
class FakeInvokeModel {
  private calls = 0;

  constructor(
    private readonly replies: Array<{
      content: string;
      usage?: { input: number; output: number };
    }>,
  ) {}

  invoke(): Promise<{
    content: string;
    usage_metadata?: { input_tokens: number; output_tokens: number };
  }> {
    const reply = this.replies[this.calls++] ?? { content: '' };
    return Promise.resolve({
      content: reply.content,
      ...(reply.usage
        ? {
            usage_metadata: {
              input_tokens: reply.usage.input,
              output_tokens: reply.usage.output,
            },
          }
        : {}),
    });
  }
}

/** 两节点直链图（research → report，均 text 输出） */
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

/** 最小运行时（数据面全桩；目录/checkpoints 落临时根） */
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tianshu-cp-test-'));
const checkpointsPath = path.join(tmpRoot, 'checkpoints.db');
const assetsRoot = path.join(tmpRoot, 'workflow-assets');

/** run 行原语桩：runId 恒 9（thread 即 graph-5-run-9） */
const runtimeStub = (overrides: Record<string, unknown> = {}) =>
  ({
    db: {
      graphRunNode: { upsert: async () => ({}), count: async () => 0 },
      model: {
        findUnique: async () => ({
          id: 1,
          providerId: 2,
          modelId: 'test-model',
          type: 'llm',
        }),
      },
      provider: {
        findUnique: async () => ({
          id: 2,
          type: 'openai-compatible',
          baseUrl: 'http://localhost:9',
          apiKey: 'k',
          extraHeaders: null,
        }),
      },
    },
    runs: {
      createRun: async () => 9,
      finishRun: async () => undefined,
    },
    checkpointsDbPath: () => checkpointsPath,
    workflowAssetsDir: () => assetsRoot,
    ...overrides,
  }) as never;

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

/** 直连检查用第二连接（用毕即关——Windows 打开句柄会阻 rmSync 清场） */
const threadRowCount = (threadId: string, dbPath = checkpointsPath): number => {
  const db = new Database(dbPath);
  try {
    return Number(
      db
        .prepare('SELECT COUNT(*) AS c FROM checkpoints WHERE thread_id = ?')
        .get(threadId)!.c,
    );
  } finally {
    db.close();
  }
};

/** 直连写入（同上用毕即关） */
const execProbe = (sql: string, dbPath = checkpointsPath): void => {
  const db = new Database(dbPath);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
};

beforeAll(() => {
  installGraphExecutorRuntime(runtimeStub());
});

afterAll(() => {
  resetGraphExecutorRuntime();
  closeCheckpointStore();
  delete process.env.TIANSHU_DB_URL;
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('checkpoint-store server mirror（A1 批 Task 2）', () => {
  it('threadIdOfRun 映射与 executor invoke 注入一致（可反解）', () => {
    expect(threadIdOfRun(5, 9)).toBe('graph-5-run-9');
    const parsed = /^graph-(\d+)-run-(\d+)$/.exec(threadIdOfRun(12, 345))!;
    expect(parsed.slice(1).map(Number)).toEqual([12, 345]);
  });

  it('装配面注入：两节点图跑通且 checkpoints 表有 thread 行（graph-5-run-9）', async () => {
    const model = new FakeInvokeModel([
      { content: '调研结论' },
      { content: '最终报告' },
    ]);
    const outcome = await executeGraphRun(runParams, makeDeps(model));
    expect(outcome).toBe('success');
    expect(fs.existsSync(checkpointsPath)).toBe(true);
    expect(threadRowCount('graph-5-run-9')).toBeGreaterThan(0);
  });

  it('deleteThreadByRun 清该 run 的 thread', async () => {
    expect(threadRowCount('graph-5-run-9')).toBeGreaterThan(0);
    await deleteThreadByRun(5, 9);
    expect(threadRowCount('graph-5-run-9')).toBe(0);
  });

  it('懒建单例：重复访问同一 saver 实例（不重建连接）', () => {
    const first = getCheckpointSaver();
    expect(first).toBeDefined();
    expect(getCheckpointSaver()).toBe(first);
  });

  it('close 幂等；关闭后重开为全新连接', () => {
    const first = getCheckpointSaver();
    closeCheckpointStore();
    closeCheckpointStore();
    const second = getCheckpointSaver();
    expect(second).toBeDefined();
    expect(second).not.toBe(first);
    // 重开后 thread 清理照常可用（setup 幂等，既有数据仍在）
    expect(() => deleteThreadByRun(5, 9)).not.toThrow();
  });

  it('purgeRunExternals：删 checkpoint thread + run-assets 目录；graphId null 只删目录', async () => {
    execProbe(
      "INSERT OR REPLACE INTO checkpoints (thread_id, checkpoint_ns, checkpoint_id) VALUES ('graph-5-run-12', '', 'stub-1')",
    );
    for (const runId of [12, 13]) {
      const dir = path.join(assetsRoot, 'run-assets', String(runId));
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'node-collect-output-r1.txt'), 'x');
    }

    await purgeRunExternals([
      { id: 12, graphId: 5 },
      { id: 13, graphId: null },
    ]);

    expect(threadRowCount('graph-5-run-12')).toBe(0);
    expect(fs.existsSync(path.join(assetsRoot, 'run-assets', '12'))).toBe(
      false,
    );
    expect(fs.existsSync(path.join(assetsRoot, 'run-assets', '13'))).toBe(
      false,
    );
    await expect(purgeRunExternals([])).resolves.toBeUndefined();
  });

  it('PG 引擎变体不注 saver：TIANSHU_DB_URL=postgres:// 时新 run 不建 checkpoints.db', async () => {
    // 独立落点 + 换装运行时，防上文单例连接串场
    closeCheckpointStore();
    const pgPath = path.join(tmpRoot, 'pg-mode-checkpoints.db');
    installGraphExecutorRuntime(
      runtimeStub({ checkpointsDbPath: () => pgPath }),
    );
    const prevUrl = process.env.TIANSHU_DB_URL;
    process.env.TIANSHU_DB_URL = 'postgresql://user:pass@host:5432/db';

    try {
      const model = new FakeInvokeModel([
        { content: '调研结论' },
        { content: '最终报告' },
      ]);
      const outcome = await executeGraphRun(runParams, makeDeps(model));
      // run 照常成功（未接 checkpointer 路径行为零变化），库文件不落
      expect(outcome).toBe('success');
      expect(fs.existsSync(pgPath)).toBe(false);
    } finally {
      if (prevUrl === undefined) {
        delete process.env.TIANSHU_DB_URL;
      } else {
        process.env.TIANSHU_DB_URL = prevUrl;
      }
    }
  });

  it('清理面惰性：库文件缺席时 deleteThreadByRun 零落盘（不物化空库，review F-4）', async () => {
    closeCheckpointStore();
    installGraphExecutorRuntime(runtimeStub());
    fs.rmSync(checkpointsPath, { force: true });

    await deleteThreadByRun(5, 9);

    expect(fs.existsSync(checkpointsPath)).toBe(false);
  });
});
