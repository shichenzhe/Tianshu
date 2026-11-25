// library embedding 显式绑定桌面接线单测（B3 批 Task 4）：option 键形态
// （type=ai per-user / name=library.embeddingModelId）、读取面（合法值/
// 无行/非法值/读失败降级）、写侧 shell 配置透传 core（配置优先、未配置
// 现状不变）。option 表 per-user 惯例：非 "app" type 归当前用户
// （option.repo ownerOf）。
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn(() => `/tmp/tianshu-test-user-data-${process.pid}`),
    getAppPath: vi.fn(() => "/tmp/tianshu-test-app"),
    isPackaged: false,
  },
  ipcMain: { handle: vi.fn() },
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: {},
}));

import {
  LIBRARY_EMBEDDING_OPTION_NAME,
  LIBRARY_EMBEDDING_OPTION_TYPE,
  readConfiguredLibraryEmbeddingModel,
} from "../../electron/domains/ai/library/library-embedding-binding";
import { vectorizeLibraryContentDesktop } from "../../electron/domains/ai/library/library-vectorize";

describe("option 键形态（B3 Task 4）", () => {
  it("type=ai（per-user）、name=library.embeddingModelId", () => {
    expect(LIBRARY_EMBEDDING_OPTION_TYPE).toBe("ai");
    expect(LIBRARY_EMBEDDING_OPTION_NAME).toBe("library.embeddingModelId");
  });
});

describe("readConfiguredLibraryEmbeddingModel", () => {
  const makeOptionDb = (row: { value: string } | null | Error) => ({
    option: {
      findFirst: vi.fn(async () => {
        if (row instanceof Error) {
          throw row;
        }
        return row;
      }),
    },
  });

  it("行值合法 → 正整数 id；读取按 type/name/userId 定位", async () => {
    const db = makeOptionDb({ value: "42" });
    await expect(readConfiguredLibraryEmbeddingModel(db, 7)).resolves.toBe(42);
    expect(db.option.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          type: LIBRARY_EMBEDDING_OPTION_TYPE,
          name: LIBRARY_EMBEDDING_OPTION_NAME,
          userId: 7,
        },
      }),
    );
  });

  it("无行/非法值/缺 option 面 → null（未配置）", async () => {
    await expect(
      readConfiguredLibraryEmbeddingModel(makeOptionDb(null), 7),
    ).resolves.toBeNull();
    await expect(
      readConfiguredLibraryEmbeddingModel(makeOptionDb({ value: "abc" }), 7),
    ).resolves.toBeNull();
    await expect(
      readConfiguredLibraryEmbeddingModel(makeOptionDb({ value: "0" }), 7),
    ).resolves.toBeNull();
    await expect(
      readConfiguredLibraryEmbeddingModel({}, 7),
    ).resolves.toBeNull();
  });

  it("option 读失败 → null 降级（不炸写/检索面）", async () => {
    await expect(
      readConfiguredLibraryEmbeddingModel(makeOptionDb(new Error("boom")), 7),
    ).resolves.toBeNull();
  });
});

describe("vectorizeLibraryContentDesktop 配置透传", () => {
  const makeShellDb = (optionRow: { value: string } | null) => ({
    model: {
      findFirst: vi.fn(async () => ({ id: 3 })), // 缺省推断位（首个启用）
    },
    option: {
      findFirst: vi.fn(async () => optionRow),
    },
  });

  const run = async (db: unknown) =>
    vectorizeLibraryContentDesktop(
      {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        db: db as any,
        embed: async (modelId, texts) => {
          embeddedWith = modelId;
          return texts.map(() => [1, 0.5]);
        },
        upsert: async (params) => {
          upserted = params;
        },
      },
      {
        userId: 7,
        sourceName: "笔记.md",
        content: "有内容",
        mimeType: "text/markdown",
        fileType: "md",
      },
    );

  let embeddedWith: number | null = null;
  let upserted: { model: string } | null = null;

  it("配置位透传：embed/upsert 用配置模型（42），非缺省首个（3）", async () => {
    const out = await run(makeShellDb({ value: "42" }));
    expect(out).toBe("indexed");
    expect(embeddedWith).toBe(42);
    expect(upserted?.model).toBe("42");
  });

  it("未配置：缺省推断现状不变（db 首个启用模型）", async () => {
    const out = await run(makeShellDb(null));
    expect(out).toBe("indexed");
    expect(embeddedWith).toBe(3);
    expect(upserted?.model).toBe("3");
  });
});
