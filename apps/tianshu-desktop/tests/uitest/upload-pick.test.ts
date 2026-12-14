// PA 批 4b Task 7：「选取本机文件」的纯逻辑——读成 base64、超限与读取失败分拣、不拖累其余文件。
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  UPLOAD_FILE_CONTENT_MAX,
  UPLOAD_FILE_MAX_BYTES,
  uitestUploadFileSchema,
} from "@tianshu/core/uitest/upload";
import { readUploadFiles } from "../../electron/domains/ai/uitest/upload-pick";

/** 内存文件系统替身：值是 Buffer 表示读得到、长度即大小；是 Error 表示该路径的操作抛它；
 *  unreadable 里的路径在 readFile 阶段抛错（stat 得到、读不到） */
function ioOf(
  entries: Record<string, Buffer | Error>,
  unreadable: string[] = [],
) {
  const hit = (p: string) => {
    const value = entries[p];
    if (value === undefined) throw new Error(`ENOENT: ${p}`);
    if (value instanceof Error) throw value;
    return value;
  };
  return {
    sizeOf: vi.fn(async (p: string) => hit(p).length),
    readFile: vi.fn(async (p: string) => {
      if (unreadable.includes(p)) throw new Error("EBUSY");
      return hit(p);
    }),
  };
}

describe("readUploadFiles（PA 批 4b）", () => {
  it("读成 base64、contentBase64 为 true，文件名取 basename", async () => {
    // 夹具经 path.join 拼分隔符：CI 在 macOS/Ubuntu 跑，POSIX 的
    // path.basename 不认 `\`（Windows 上拼出的就是 C:\data\报表.csv）
    const picked = path.join("C:\\data", "报表.csv");
    const out = await readUploadFiles(
      [picked],
      ioOf({ [picked]: Buffer.from("x,y\n") }),
    );
    expect(out).toEqual({
      files: [
        {
          name: "报表.csv",
          content: Buffer.from("x,y\n").toString("base64"),
          contentBase64: true,
        },
      ],
      rejected: [],
    });
    // 读出来的文件交给真实的单文件校验器（A 的产物交给 B 校验）
    expect(uitestUploadFileSchema.safeParse(out.files[0]).success).toBe(true);
  });

  it("超过 96,000 字节 → rejected tooLarge，且不读内容", async () => {
    const io = ioOf({
      "/big.bin": Buffer.alloc(UPLOAD_FILE_MAX_BYTES + 1, 1),
    });
    const out = await readUploadFiles(["/big.bin"], io);
    expect(out).toEqual({
      files: [],
      rejected: [{ name: "big.bin", reason: "tooLarge" }],
    });
    expect(io.readFile).not.toHaveBeenCalled();
  });

  it("恰好 96,000 字节 → 通过，base64 长度恰为 128,000", async () => {
    const out = await readUploadFiles(
      ["/edge.bin"],
      ioOf({ "/edge.bin": Buffer.alloc(UPLOAD_FILE_MAX_BYTES, 1) }),
    );
    expect(out.rejected).toEqual([]);
    expect(out.files[0]?.content).toHaveLength(UPLOAD_FILE_CONTENT_MAX);
    // 读出来的文件交给真实的单文件校验器（A 的产物交给 B 校验）
    expect(uitestUploadFileSchema.safeParse(out.files[0]).success).toBe(true);
  });

  it("stat 之后文件变大 → 读取后判超限，按 tooLarge 拒收", async () => {
    // stat 报得很小（过了第一道防线），读进来的却超限——第二道防线兜住
    const io = {
      sizeOf: vi.fn(async () => 1),
      readFile: vi.fn(async () => Buffer.alloc(UPLOAD_FILE_MAX_BYTES + 1, 1)),
    };
    const out = await readUploadFiles(["/growing.bin"], io);
    expect(out).toEqual({
      files: [],
      rejected: [{ name: "growing.bin", reason: "tooLarge" }],
    });
    expect(io.readFile).toHaveBeenCalledTimes(1);
  });

  it("stat 抛错 / 读取出错 → rejected unreadable，其余文件照常", async () => {
    const io = ioOf(
      {
        "/ok.txt": Buffer.from("ok"),
        "/no-read.txt": Buffer.from("x"),
        "/too-big.bin": Buffer.alloc(UPLOAD_FILE_MAX_BYTES + 1),
        "/no-size.txt": new Error("EACCES"),
      },
      ["/no-read.txt"],
    );
    const out = await readUploadFiles(
      ["/ok.txt", "/no-size.txt", "/no-read.txt", "/too-big.bin"],
      io,
    );
    expect(out.files.map((file) => file.name)).toEqual(["ok.txt"]);
    expect(out.rejected).toEqual([
      { name: "no-size.txt", reason: "unreadable" },
      { name: "no-read.txt", reason: "unreadable" },
      { name: "too-big.bin", reason: "tooLarge" },
    ]);
  });

  // —— PA 批 4b 终审修复波：选取通道显式拒收 0 字节文件 ——————————————————
  it("0 字节文件 → rejected empty，不进 files，也不读内容", async () => {
    const io = ioOf({ "/empty.txt": Buffer.alloc(0) });
    const out = await readUploadFiles(["/empty.txt"], io);
    expect(out).toEqual({
      files: [],
      rejected: [{ name: "empty.txt", reason: "empty" }],
    });
    expect(io.readFile).not.toHaveBeenCalled();
  });

  it("stat 报了大小、读进来却是 0 字节 → 第二道防线同样按 empty 拒收", async () => {
    // 与「stat 之后文件变大」对称：stat 与读取之间文件可能被清空
    const io = {
      sizeOf: vi.fn(async () => 1),
      readFile: vi.fn(async () => Buffer.alloc(0)),
    };
    const out = await readUploadFiles(["/shrinking.txt"], io);
    expect(out).toEqual({
      files: [],
      rejected: [{ name: "shrinking.txt", reason: "empty" }],
    });
    expect(io.readFile).toHaveBeenCalledTimes(1);
  });

  it("空文件与正常文件混选 → 空文件按 empty 拒收且不读它，其余照常读入", async () => {
    const io = ioOf({
      "/ok.txt": Buffer.from("ok"),
      "/empty.txt": Buffer.alloc(0),
    });
    const out = await readUploadFiles(["/ok.txt", "/empty.txt"], io);
    expect(out.files.map((file) => file.name)).toEqual(["ok.txt"]);
    expect(out.rejected).toEqual([{ name: "empty.txt", reason: "empty" }]);
    expect(io.readFile).toHaveBeenCalledTimes(1);
    expect(io.readFile).toHaveBeenCalledWith("/ok.txt");
  });

  it("空路径列表 → 两个空数组，不碰文件系统", async () => {
    const io = ioOf({});
    expect(await readUploadFiles([], io)).toEqual({
      files: [],
      rejected: [],
    });
    expect(io.sizeOf).not.toHaveBeenCalled();
    expect(io.readFile).not.toHaveBeenCalled();
  });
});
