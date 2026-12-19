import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createTranscriptFileStore,
  type TranscriptFileStore,
} from "./file-store";

let dir: string;
let store: TranscriptFileStore;

beforeEach(() => {
  dir = path.join(
    mkdtempSync(path.join(os.tmpdir(), "transcript-store-")),
    "transcripts",
  );
  store = createTranscriptFileStore(dir);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("session-transcript file-store", () => {
  it("目录懒建；append 首次创建文件并返回字节数；readText / sizeOf / pathOf 一致", async () => {
    expect(await store.sizeOf(12)).toBe(-1);
    expect(await store.readText(12)).toBeNull();
    const size = await store.append(12, ['{"a":1}\n', '{"b":2}\n']);
    expect(size).toBe(16);
    expect(await store.readText(12)).toEqual({
      text: '{"a":1}\n{"b":2}\n',
      size: 16,
    });
    expect(store.pathOf(12)).toBe(path.join(dir, "12.jsonl"));
  });

  it("POSIX 权限：目录 0700、文件 0600", async () => {
    await store.append(12, ["{}\n"]);
    if (process.platform !== "win32") {
      expect(statSync(dir).mode & 0o777).toBe(0o700);
      expect(statSync(store.pathOf(12)).mode & 0o777).toBe(0o600);
    }
  });

  it("追加前补齐缺失的行尾换行（崩溃残行自愈）", async () => {
    await store.append(12, ['{"a":1}\n']);
    writeFileSync(store.pathOf(12), '{"a":1}\n{"partial":');
    await store.append(12, ['{"b":2}\n']);
    expect(readFileSync(store.pathOf(12), "utf8")).toBe(
      '{"a":1}\n{"partial":\n{"b":2}\n',
    );
  });

  it("同会话并发追加不交错", async () => {
    await Promise.all(
      Array.from({ length: 50 }, (_, i) => store.append(12, [`{"i":${i}}\n`])),
    );
    const lines = readFileSync(store.pathOf(12), "utf8")
      .split("\n")
      .filter(Boolean);
    expect(lines).toHaveLength(50);
    for (const line of lines) {
      expect(() => JSON.parse(line)).not.toThrow();
    }
  });

  it("writeAll 原子替换既有内容并保持权限", async () => {
    await store.append(12, ['{"old":true}\n']);
    const size = await store.writeAll(12, '{"new":true}\n');
    expect(size).toBe(13);
    expect(await store.readText(12)).toEqual({
      text: '{"new":true}\n',
      size: 13,
    });
    if (process.platform !== "win32") {
      expect(statSync(store.pathOf(12)).mode & 0o777).toBe(0o600);
    }
  });

  it("remove 返回是否存在过；listSessionIds 只认 <n>.jsonl", async () => {
    expect(await store.remove(12)).toBe(false);
    await store.append(12, ["{}\n"]);
    await store.append(7, ["{}\n"]);
    writeFileSync(path.join(dir, "notes.txt"), "x");
    expect(await store.listSessionIds()).toEqual([7, 12]);
    expect(await store.remove(12)).toBe(true);
    expect(await store.sizeOf(12)).toBe(-1);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "sizeOf / readText 仅 ENOENT 视为不存在，其余错误上抛",
    async () => {
      await store.append(12, ['{"a":1}\n']);
      const parent = path.dirname(store.dir);
      chmodSync(parent, 0o000);
      try {
        await expect(store.sizeOf(12)).rejects.toThrow();
        await expect(store.readText(12)).rejects.toThrow();
      } finally {
        chmodSync(parent, 0o700);
      }
      expect(await store.sizeOf(12)).toBe(8);
      expect((await store.readText(12))?.size).toBe(8);
    },
  );
});
