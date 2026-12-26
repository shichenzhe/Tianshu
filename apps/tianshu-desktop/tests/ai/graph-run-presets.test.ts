/**
 * 运行输入的记忆（工作流列表第 3 批）：上次输入与预设存在 graphDefinition.runPresetsJson
 * 一列里。纯函数（解析、校验）与读写两条路径（替身库）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  graphDefinition: { findFirst: vi.fn() },
  $executeRawUnsafe: vi.fn(),
}));
vi.mock("../../electron/commons/prisma-client", () => ({ default: prisma }));
const log = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("../../electron/commons/Log", () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: log.error },
}));

import {
  PRESET_INPUT_LIMIT,
  PRESET_LIMIT,
  PRESET_NAME_LIMIT,
  getRunPresets,
  parseRunPresets,
  recordLastInput,
  saveRunPresets,
  validateRunPresets,
} from "../../electron/domains/ai/orchestration/graph-run-presets";

const preset = (over: Record<string, unknown> = {}) => ({
  id: "p_a",
  name: "冒烟",
  inputs: { q: "你好" },
  workspaceId: 3,
  ...over,
});
const EMPTY = { lastInput: null, presets: [] };
const UPDATE_SQL =
  "UPDATE graphDefinition SET runPresetsJson = ? WHERE id = ? AND userId = ?";
/** 库里现有的一行（只有 runPresetsJson） */
const owned = (value: unknown) =>
  prisma.graphDefinition.findFirst.mockResolvedValue({
    runPresetsJson: value === null ? null : JSON.stringify(value),
  });

beforeEach(() => {
  vi.resetAllMocks();
});

describe("parseRunPresets", () => {
  it("没有 / 坏 JSON / 不是对象 → 上次输入与预设都是空", () => {
    for (const raw of [null, undefined, "", "{坏的", "[]", "null"]) {
      expect(parseRunPresets(raw)).toEqual(EMPTY);
    }
  });

  it("合形的原样解析；上次输入形状不对按没有；预设里不合规的条目丢掉", () => {
    const value = {
      lastInput: { inputs: { q: "x" }, workspaceId: 3 },
      presets: [preset(), preset({ id: "p_b", inputs: "不是对象" })],
    };
    expect(parseRunPresets(JSON.stringify(value))).toEqual({
      lastInput: { inputs: { q: "x" }, workspaceId: 3 },
      presets: [preset()],
    });
    expect(
      parseRunPresets(
        JSON.stringify({ lastInput: { inputs: [], workspaceId: 3 } }),
      ),
    ).toEqual(EMPTY);
  });
});

describe("validateRunPresets", () => {
  it("合规的清单：名称去首尾空白、多余的键丢掉", () => {
    expect(validateRunPresets([preset({ name: "  冒烟 ", extra: 1 })])).toEqual(
      [preset()],
    );
    expect(
      validateRunPresets([preset({ name: "长".repeat(PRESET_NAME_LIMIT) })]),
    ).toHaveLength(1);
  });

  it("超过 20 组 → GRAPH_PRESET_LIMIT；恰好 20 组可以", () => {
    const many = Array.from({ length: PRESET_LIMIT + 1 }, (_, i) =>
      preset({ id: `p_${i}`, name: `预设 ${i}` }),
    );
    expect(() => validateRunPresets(many)).toThrow("GRAPH_PRESET_LIMIT");
    expect(validateRunPresets(many.slice(0, PRESET_LIMIT))).toHaveLength(
      PRESET_LIMIT,
    );
  });

  it("不合规 → GRAPH_PRESET_INVALID", () => {
    const bad: unknown[] = [
      "不是数组",
      [preset({ name: "   " })],
      [preset({ name: "长".repeat(PRESET_NAME_LIMIT + 1) })],
      [preset({ id: "" })],
      [preset(), preset({ name: "重号" })],
      [preset({ inputs: "不是对象" })],
      [preset({ inputs: { q: null } })],
      [preset({ inputs: { q: undefined } })],
      [preset({ inputs: { q: Number.NaN } })],
      [preset({ inputs: { q: () => 1 } })],
      [preset({ workspaceId: 0 })],
      [preset({ workspaceId: 1.5 })],
      [preset({ inputs: { q: "长".repeat(PRESET_INPUT_LIMIT) } })],
    ];
    for (const value of bad) {
      expect(() => validateRunPresets(value)).toThrow("GRAPH_PRESET_INVALID");
    }
  });
});

describe("getRunPresets", () => {
  it("图不存在或不是本人的 → graph <id> not found；按 id + userId 取那一行", async () => {
    prisma.graphDefinition.findFirst.mockResolvedValue(null);
    await expect(getRunPresets(7, 42)).rejects.toThrow("graph 7 not found");
    expect(prisma.graphDefinition.findFirst).toHaveBeenCalledWith({
      where: { id: 7, userId: 42 },
      select: { runPresetsJson: true },
    });
  });

  it("读的是本人那一行；空列与坏内容按没有", async () => {
    owned(null);
    expect(await getRunPresets(7, 42)).toEqual(EMPTY);
    owned({
      lastInput: { inputs: { q: "x" }, workspaceId: 3 },
      presets: [preset()],
    });
    expect(await getRunPresets(7, 42)).toEqual({
      lastInput: { inputs: { q: "x" }, workspaceId: 3 },
      presets: [preset()],
    });
  });
});

describe("saveRunPresets", () => {
  it("只换预设、不动上次输入；裸 UPDATE 带上归属；返回落库后的值", async () => {
    owned({
      lastInput: { inputs: { q: "上次" }, workspaceId: 3 },
      presets: [],
    });
    const saved = await saveRunPresets(7, 42, [preset()]);
    expect(saved).toEqual({
      lastInput: { inputs: { q: "上次" }, workspaceId: 3 },
      presets: [preset()],
    });
    expect(prisma.$executeRawUnsafe).toHaveBeenCalledWith(
      UPDATE_SQL,
      JSON.stringify(saved),
      7,
      42,
    );
  });

  it("校验不过就不读库、不写库", async () => {
    await expect(saveRunPresets(7, 42, [preset({ name: "" })])).rejects.toThrow(
      "GRAPH_PRESET_INVALID",
    );
    expect(prisma.graphDefinition.findFirst).not.toHaveBeenCalled();
    expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("图不是本人的 → graph <id> not found", async () => {
    prisma.graphDefinition.findFirst.mockResolvedValue(null);
    await expect(saveRunPresets(7, 42, [])).rejects.toThrow(
      "graph 7 not found",
    );
    expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
  });
});

describe("recordLastInput", () => {
  it("把这次输入记为上次输入，预设原样留着", async () => {
    owned({ lastInput: null, presets: [preset()] });
    await recordLastInput(7, 42, { inputs: { q: "新" }, workspaceId: 5 });
    expect(prisma.$executeRawUnsafe).toHaveBeenCalledWith(
      UPDATE_SQL,
      JSON.stringify({
        lastInput: { inputs: { q: "新" }, workspaceId: 5 },
        presets: [preset()],
      }),
      7,
      42,
    );
  });

  it("图不在、读写出错都不抛——出错记日志", async () => {
    prisma.graphDefinition.findFirst.mockRejectedValue(new Error("库坏了"));
    await expect(
      recordLastInput(7, 42, { inputs: { q: "x" }, workspaceId: 5 }),
    ).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalledTimes(1);
    prisma.graphDefinition.findFirst.mockResolvedValue({
      runPresetsJson: null,
    });
    prisma.$executeRawUnsafe.mockRejectedValue(new Error("只读"));
    await expect(
      recordLastInput(7, 42, { inputs: { q: "x" }, workspaceId: 5 }),
    ).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalledTimes(2);
  });

  it("输入序列化后超过 64KB 不记", async () => {
    owned(null);
    await recordLastInput(7, 42, {
      inputs: { q: "长".repeat(PRESET_INPUT_LIMIT) },
      workspaceId: 5,
    });
    expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
  });
});
