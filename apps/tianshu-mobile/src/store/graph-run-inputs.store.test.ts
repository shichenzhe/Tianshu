/**
 * 图试运行输入记忆（AsyncStorage 按「连接 + graphId」存上次提交的 inputs）：
 * 键控隔离、超限裁最旧（写入刷新键序）、坏档按空档不炸。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

// —— AsyncStorage 内存 Map 替身（node vitest 环境无 RN 原生模块，照
//    notify.store.test.ts 做法） ——
const storageMock = vi.hoisted(() => {
  const storage = new Map<string, string>();
  return {
    storage,
    getItem: vi.fn(async (key: string) => storage.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => {
      storage.set(key, value);
      return Promise.resolve();
    }),
  };
});

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: storageMock,
}));

const KEY = "tianshu.graphRunInputs.v1";

describe("graph-run-inputs store（试运行输入记忆）", () => {
  beforeEach(() => {
    storageMock.storage.clear();
    storageMock.getItem.mockClear();
    storageMock.setItem.mockClear();
    vi.resetModules();
  });

  it("save→get：按 connId:graphId 键控存取，连接/图两维互不串", async () => {
    const mod = await import("./graph-run-inputs.store");
    await mod.saveLastRunInputs("conn-a", 7, { city: "北京" });
    await mod.saveLastRunInputs("conn-b", 7, { city: "上海" });
    await mod.saveLastRunInputs("conn-a", 8, { city: "广州" });
    expect(await mod.getLastRunInputs("conn-a", 7)).toEqual({ city: "北京" });
    expect(await mod.getLastRunInputs("conn-b", 7)).toEqual({ city: "上海" });
    expect(await mod.getLastRunInputs("conn-a", 8)).toEqual({ city: "广州" });
    expect(await mod.getLastRunInputs("conn-a", 9)).toBeNull();
    expect(JSON.parse(storageMock.storage.get(KEY) ?? "{}")).toMatchObject({
      "conn-a:7": { city: "北京" },
    });
  });

  it("重复写刷新键序，超 50 条裁最旧；重写旧键变为最新", async () => {
    const mod = await import("./graph-run-inputs.store");
    for (let i = 0; i < 51; i++) {
      await mod.saveLastRunInputs("conn-a", i, { v: String(i) });
    }
    const map = JSON.parse(storageMock.storage.get(KEY) ?? "{}") as Record<
      string,
      unknown
    >;
    expect(Object.keys(map).length).toBe(50);
    expect(map["conn-a:0"]).toBeUndefined(); // 最旧裁掉
    expect(map["conn-a:50"]).toEqual({ v: "50" }); // 最新在
    await mod.saveLastRunInputs("conn-a", 5, { v: "refresh" });
    const map2 = JSON.parse(storageMock.storage.get(KEY) ?? "{}") as Record<
      string,
      unknown
    >;
    expect(map2["conn-a:5"]).toEqual({ v: "refresh" });
    expect(Object.keys(map2)[49]).toBe("conn-a:5");
  });

  it("坏档按空档（不抛），后续写可恢复", async () => {
    storageMock.storage.set(KEY, "{oops");
    const mod = await import("./graph-run-inputs.store");
    expect(await mod.getLastRunInputs("conn-a", 7)).toBeNull();
    await mod.saveLastRunInputs("conn-a", 7, { a: "1" });
    expect(await mod.getLastRunInputs("conn-a", 7)).toEqual({ a: "1" });
  });

  it("无档时 get 返回 null（不炸）", async () => {
    const mod = await import("./graph-run-inputs.store");
    expect(await mod.getLastRunInputs("conn-c", 4)).toBeNull();
  });
});
