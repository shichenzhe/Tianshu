// tests/ai/graph-typed-inputs.test.ts
/**
 * typed 输入执行链（切片 D2）：
 * - db-client typed 参数：number/boolean 原生抵达驱动绑定（真库经
 *   .native-node node-ABI 副本可跑——2026-11-04 双 ABI 根治；本文件沿用
 *   仓内「两路替身法」先例，stub 捕获绑定值断言归一逻辑：boolean → 1/0）
 * - run_workflow 入口归一：typed inputs 原样直达 launch（number 保型）、
 *   required 缺参结构化回喂、enum 越界回喂、未声明键丢弃
 * - normalizeGraphInputs 空声明直通（旧图 inputSchema 未声明仍可透传）
 */
import { describe, expect, it, vi } from "vitest";
import { tmpdir } from "node:os";
import path from "node:path";

vi.mock("electron", () => ({
  // 安全批：密封链引 safeStorage（降级形态——master-key 走 hex 路径）
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: () => {
      throw new Error("safeStorage unavailable in test");
    },
    decryptString: () => {
      throw new Error("safeStorage unavailable in test");
    },
  },
  ipcMain: { handle: vi.fn() },
}));
// better-sqlite3 真库经 .native-node node-ABI 副本可跑（2026-11-04 双 ABI
// 根治）；本文件沿用「两路替身法」先例：stub 只断言绑定值形态（toSqliteValue
// 归一逻辑）
vi.mock("better-sqlite3", () => {
  class DatabaseStub {
    static lastBind: unknown[] = [];
    prepare(sql: string) {
      const self = DatabaseStub;
      return {
        reader: /^SELECT/i.test(sql),
        run: (...values: unknown[]) => {
          self.lastBind = values;
          return { changes: values.length };
        },
        iterate: (..._values: unknown[]) => [],
      };
    }
    close() {}
  }
  return { default: DatabaseStub };
});

import { runDatabaseQuery } from "../../electron/domains/ai/orchestration/db-client";
import { makeRunWorkflowTool } from "../../electron/domains/ai/orchestration/create-workflow";
import { toolResultText } from "@tianshu/core";
import { normalizeGraphInputs } from "../../../../packages/tianshu-core/src/graph-inputs";
import { validateGraph } from "../../../../packages/tianshu-core/src/graph-schema";

/** stub 捕获的最近一次绑定值 */
import DatabaseStub from "better-sqlite3";

// 夹具工作空间用本机真实绝对路径："/ws" 在 Windows 上会落到当前盘符根，
// sqlite 的越界检查恒不中（台账 P3-287 ④）
const WS = path.resolve(tmpdir(), "tianshu-graph-typed-inputs-ws");

describe("db-client typed 参数（原生类型绑定，stub 捕获绑定值）", () => {
  it("number/boolean 原生抵达驱动绑定；sqlite 侧 boolean 归一 1/0", async () => {
    const ctx = { workspacePath: WS } as never;
    const run = (params: Array<string | number | boolean>) =>
      runDatabaseQuery({
        engine: "sqlite",
        sqlitePath: "demo.db",
        host: "",
        port: 5432,
        database: "",
        username: "",
        password: "",
        sql: "INSERT INTO t (a, b) VALUES (?, ?)",
        params,
        maxRows: 10,
        batchRows: null,
        ctx,
      });
    await run([42.5, "x"]);
    // number 与 string 原样抵达绑定（无字符串化）
    expect(
      (DatabaseStub as unknown as { lastBind: unknown[] }).lastBind,
    ).toEqual([42.5, "x"]);
    await run([42.5, true]);
    // boolean 归一 1/0（better-sqlite3 不收布尔——toSqliteValue 逻辑）
    expect(
      (DatabaseStub as unknown as { lastBind: unknown[] }).lastBind,
    ).toEqual([42.5, 1]);
  });
});

/** run_workflow typed 流（stub 装配，先例 create-workflow.test.ts） */
const TYPED_GRAPH = (() => {
  const json = {
    version: 1,
    inputSchema: {
      amount: { type: "number", required: true },
      category: {
        type: "enum",
        enumValues: ["餐饮", "交通"],
        default: "餐饮",
      },
      note: { type: "string", required: false, default: "" },
    },
    nodes: [
      { id: "start", name: "开始", kind: "start", variables: ["amount"] },
      {
        id: "insert",
        name: "插入",
        kind: "database",
        engine: "sqlite",
        sqlitePath: "demo.db",
        sql: "INSERT INTO expense (amount, category) VALUES (?, ?)",
        params: ["{{input.amount}}", "{{input.category}}"],
      },
    ],
    edges: [
      { from: "start", to: "insert" },
      { from: "insert", to: "END" },
    ],
  };
  expect(validateGraph(json).ok).toBe(true);
  return json;
})();

const CTX = { workspacePath: WS, sessionId: 42 };

function makeStubs() {
  return {
    graphDefinition: {
      findFirst: vi.fn(async () => ({
        id: 1,
        name: "typed-flow",
        description: null,
        graphJson: JSON.stringify(TYPED_GRAPH),
        version: 1,
      })),
    },
    session: {
      findUnique: vi.fn(async () => ({ userId: 7, appId: null })),
    },
    workspace: {
      findFirst: vi.fn(async () => ({ id: 9, directoryPath: WS })),
    },
  };
}

describe("run_workflow typed 入口归一", () => {
  it("number 保型直达 launch + default 填充 + 未声明键丢弃", async () => {
    const stubs = makeStubs();
    const launch = vi.fn();
    const tool = makeRunWorkflowTool({ ...stubs, launch } as never);
    const result = await tool.execute(CTX, {
      id: 1,
      inputs: { amount: 35, evil: "drop-me" },
    });
    expect(result).toContain("已启动");
    expect(launch).toHaveBeenCalledTimes(1);
    const params = launch.mock.calls[0][0];
    expect(params.inputs).toEqual({
      amount: 35,
      category: "餐饮",
      note: "",
    });
    // number 未被字符串化（原生类型直达执行层）
    expect(typeof params.inputs.amount).toBe("number");
  });

  it("required 缺参结构化回喂（可自纠）；enum 越界回喂值域", async () => {
    const stubs = makeStubs();
    const launch = vi.fn();
    const tool = makeRunWorkflowTool({ ...stubs, launch } as never);
    const missing = await tool.execute(CTX, { id: 1, inputs: {} });
    expect(toolResultText(missing)).toContain("输入参数无效");
    expect(toolResultText(missing)).toContain("缺少必填输入: amount");
    expect(launch).not.toHaveBeenCalled();
    const badEnum = await tool.execute(CTX, {
      id: 1,
      inputs: { amount: 1, category: "娱乐" },
    });
    expect(toolResultText(badEnum)).toContain("餐饮|交通");
    expect(launch).not.toHaveBeenCalled();
  });

  it("空声明直通（旧图 inputSchema 未声明——模板仍可引用 input.x）", () => {
    const result = normalizeGraphInputs({}, { topic: "x", n: 3 });
    expect(result).toEqual({ ok: true, inputs: { topic: "x", n: 3 } });
  });
});

/** json 容器图 fixture（2026-11-05 json 类型）：payload 声明 json，
 *  database 参数单一引用直通（容器经模板渲染为紧凑 JSON 文本绑定） */
const JSON_GRAPH = (() => {
  const json = {
    version: 1,
    inputSchema: {
      payload: { type: "json", required: true },
    },
    nodes: [
      { id: "start", name: "开始", kind: "start", variables: ["payload"] },
      {
        id: "insert",
        name: "插入",
        kind: "database",
        engine: "sqlite",
        sqlitePath: "demo.db",
        sql: "INSERT INTO t (a) VALUES (?)",
        params: ["{{input.payload}}"],
      },
    ],
    edges: [
      { from: "start", to: "insert" },
      { from: "insert", to: "END" },
    ],
  };
  expect(validateGraph(json).ok).toBe(true);
  return json;
})();

describe("run_workflow json 输入（容器保型，2026-11-05）", () => {
  function makeJsonStubs() {
    return {
      graphDefinition: {
        findFirst: vi.fn(async () => ({
          id: 1,
          name: "json-flow",
          description: null,
          graphJson: JSON.stringify(JSON_GRAPH),
          version: 1,
        })),
      },
      session: {
        findUnique: vi.fn(async () => ({ userId: 7, appId: null })),
      },
      workspace: {
        findFirst: vi.fn(async () => ({ id: 9, directoryPath: WS })),
      },
    };
  }

  it("工具参数 schema 收容器对象/数组（zod union 扩 json）", async () => {
    const tool = makeRunWorkflowTool({
      ...makeJsonStubs(),
      launch: vi.fn(),
    } as never);
    const parameters = tool.parameters as unknown as {
      safeParse: (value: unknown) => { success: boolean };
    };
    const object = parameters.safeParse({
      id: 1,
      inputs: { payload: { a: 1 } },
    });
    expect(object.success).toBe(true);
    const array = parameters.safeParse({
      id: 1,
      inputs: { payload: [1, 2] },
    });
    expect(array.success).toBe(true);
  });

  it("json 容器保型直达 launch（未字符串化）", async () => {
    const launch = vi.fn();
    const tool = makeRunWorkflowTool({
      ...makeJsonStubs(),
      launch,
    } as never);
    const result = await tool.execute(CTX, {
      id: 1,
      inputs: { payload: { a: 1, list: [1, 2] } },
    });
    expect(result).toContain("已启动");
    const params = launch.mock.calls[0][0];
    expect(params.inputs.payload).toEqual({ a: 1, list: [1, 2] });
    expect(typeof params.inputs.payload).toBe("object");
  });

  it("非法 JSON 文本结构化回喂（引导修正）", async () => {
    const launch = vi.fn();
    const tool = makeRunWorkflowTool({
      ...makeJsonStubs(),
      launch,
    } as never);
    const result = await tool.execute(CTX, {
      id: 1,
      inputs: { payload: "{a:1}" },
    });
    expect(toolResultText(result)).toContain("输入参数无效");
    expect(toolResultText(result)).toContain("JSON 对象/数组");
    expect(launch).not.toHaveBeenCalled();
  });
});
