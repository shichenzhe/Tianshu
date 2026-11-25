/**
 * library-vectorize 单测（批2 收编）：server 2026-11-02 批编排本体收编
 * @tianshu/core 后的同源守护——文本判定矩阵 + 编排全路径（非文本/空内容/
 * 无 embedding 模型/embed 失败/形状不符均 skip 不炸；正常路径 upsert 参数
 * 断言）。deps 全注入（core 面 db/embed/upsert 必填，无平台缺省）。
 */
import { afterEach, describe, expect, it } from "vitest";
import { chunkText } from "./retrieval";
import {
  isTextualContent,
  vectorizeLibraryContent,
  resolveEmbeddingModel,
  LIBRARY_VECTOR_COLLECTION,
  type LibraryVectorizeDeps,
  type LibraryVectorizePrisma,
} from "./library-vectorize";

/** db stub：可控 embedding 模型查询返回 */
function makeDb(model: { id: number } | null): LibraryVectorizePrisma {
  return {
    model: {
      findFirst: async () => model,
    },
  };
}

/** 定长向量 fake embed（每 chunk [1, 0.5]） */
const fakeEmbed: LibraryVectorizeDeps["embed"] = async (_modelId, texts) =>
  texts.map(() => [1, 0.5]);

/** upsert spy（deps 注入面） */
type UpsertParams = Parameters<LibraryVectorizeDeps["upsert"]>[0];
function makeUpsertSpy() {
  const calls: UpsertParams[] = [];
  const deps: LibraryVectorizeDeps = {
    db: makeDb({ id: 9 }),
    embed: fakeEmbed,
    upsert: async (params) => {
      calls.push(params);
    },
  };
  return { deps, calls };
}

const skips: string[] = [];

afterEach(() => {
  skips.length = 0;
});

describe("isTextualContent 文本判定矩阵", () => {
  it("text/* mime 与白名单 fileType 放行", () => {
    expect(isTextualContent("text/plain", null)).toBe(true);
    expect(isTextualContent("text/markdown", null)).toBe(true);
    expect(isTextualContent(null, "md")).toBe(true);
    expect(isTextualContent(null, "code")).toBe(true);
    expect(isTextualContent(null, "json")).toBe(true);
    expect(isTextualContent(null, "yaml")).toBe(true);
  });

  it("二进制/图片/空 fileType 拒绝", () => {
    expect(isTextualContent("image/png", null)).toBe(false);
    expect(isTextualContent("application/pdf", null)).toBe(false);
    expect(isTextualContent(null, "binary")).toBe(false);
    expect(isTextualContent(null, "png")).toBe(false);
    expect(isTextualContent(null, null)).toBe(false);
  });
});

describe("vectorizeLibraryContent 编排", () => {
  it("集合名常量为 library（检索侧同源契约）", () => {
    expect(LIBRARY_VECTOR_COLLECTION).toBe("library");
  });

  it("非文本内容 skip（onSkip 留观测），不触 embed/upsert", async () => {
    const upsert = makeUpsertSpy();
    const out = await vectorizeLibraryContent(
      {
        db: makeDb({ id: 9 }),
        embed: async () => {
          throw new Error("should not embed");
        },
        upsert: upsert.deps.upsert,
        onSkip: (r) => skips.push(r),
      },
      {
        userId: 1,
        sourceName: "图.png",
        content: "binary-ish",
        mimeType: "image/png",
        fileType: "png",
      },
    );
    expect(out).toBe("skipped");
    expect(skips).toEqual(["library_vectorize_skip_type"]);
    expect(upsert.calls).toHaveLength(0);
  });

  it("空白内容（chunkText 空块集）skip", async () => {
    const out = await vectorizeLibraryContent(makeUpsertSpy().deps, {
      userId: 1,
      sourceName: "空.md",
      content: "   ",
      mimeType: "text/markdown",
      fileType: "md",
    });
    expect(out).toBe("skipped");
    expect(skips).toEqual([]);
  });

  it("无可用 embedding 模型 skip 不炸（写面语义）", async () => {
    const upsert = makeUpsertSpy();
    const out = await vectorizeLibraryContent(
      {
        ...upsert.deps,
        db: makeDb(null),
        onSkip: (r) => skips.push(r),
      },
      {
        userId: 1,
        sourceName: "笔记.md",
        content: "有内容",
        mimeType: "text/markdown",
        fileType: "md",
      },
    );
    expect(out).toBe("skipped");
    expect(skips).toEqual(["library_vectorize_no_model"]);
    expect(upsert.calls).toHaveLength(0);
  });

  it("embed 失败 skip 不炸（fire-and-forget 语义保障）", async () => {
    const out = await vectorizeLibraryContent(
      {
        db: makeDb({ id: 9 }),
        embed: async () => {
          throw new Error("boom");
        },
        upsert: async () => {},
        onSkip: (r) => skips.push(r),
      },
      {
        userId: 1,
        sourceName: "笔记.md",
        content: "有内容",
        mimeType: "text/markdown",
        fileType: "md",
      },
    );
    expect(out).toBe("skipped");
    expect(skips).toEqual(["library_vectorize_embed_failed"]);
  });

  it("embed 返回数与块数不符 skip（形状防线）", async () => {
    const out = await vectorizeLibraryContent(
      {
        db: makeDb({ id: 9 }),
        embed: async () => [[1]], // 单向量应对多块
        upsert: async () => {},
        onSkip: (r) => skips.push(r),
      },
      {
        userId: 1,
        sourceName: "长文.md",
        content: "a".repeat(1200), // 500/100 窗口 → 多块
        mimeType: "text/markdown",
        fileType: "md",
      },
    );
    expect(out).toBe("skipped");
    expect(skips).toEqual(["library_vectorize_embed_shape"]);
  });

  it("正常路径：chunkText 分块 → embed → upsertChunks 参数齐全", async () => {
    const content = "第一段内容足够长".repeat(100); // 900 字 > 500 窗口 → 多块
    const upsert = makeUpsertSpy();
    const out = await vectorizeLibraryContent(upsert.deps, {
      userId: 1,
      sourceName: "笔记.md",
      content,
      mimeType: "text/markdown",
      fileType: "md",
    });
    expect(out).toBe("indexed");
    expect(upsert.calls).toHaveLength(1);
    const params = upsert.calls[0];
    expect(params.userId).toBe(1);
    expect(params.collection).toBe("library");
    expect(params.sourceName).toBe("笔记.md");
    expect(params.model).toBe("9"); // String(modelId) 入库契约
    expect(params.chunks.length).toBeGreaterThan(1);
    expect(params.chunks[0]).toEqual({
      seq: 0,
      text: expect.any(String),
      vector: [1, 0.5],
    });
    expect(params.chunks.map((c) => c.seq)).toEqual(
      params.chunks.map((_, i) => i),
    );
    // 分块本体即 core chunkText（递归切分升级后同源）
    expect(params.chunks.map((c) => c.text)).toEqual(chunkText(content));
  });
});

describe("resolveEmbeddingModel 显式绑定（B3 批 Task 4）", () => {
  it("配置位为正整数直接生效（不触 fallback 查询）", async () => {
    let queried = false;
    const db: LibraryVectorizePrisma = {
      model: {
        findFirst: async () => {
          queried = true;
          return { id: 3 };
        },
      },
    };
    await expect(resolveEmbeddingModel(db, { configured: 9 })).resolves.toEqual(
      { id: 9, source: "configured" },
    );
    expect(queried).toBe(false);
  });

  it("未配置/非法配置回退现状缺省（enabled 首个，确定性）", async () => {
    for (const configured of [null, undefined, 0, -1, Number.NaN, 2.5]) {
      await expect(
        resolveEmbeddingModel(makeDb({ id: 3 }), { configured }),
      ).resolves.toEqual({ id: 3, source: "fallback" });
    }
  });

  it("未配置且无启用模型 → null", async () => {
    await expect(resolveEmbeddingModel(makeDb(null), {})).resolves.toBeNull();
  });

  it("vectorizeLibraryContent 接 embeddingModelId：embed/upsert 用配置模型", async () => {
    const upsert = makeUpsertSpy();
    let embeddedWith: number | null = null;
    const out = await vectorizeLibraryContent(
      {
        db: upsert.deps.db,
        embed: async (modelId, texts) => {
          embeddedWith = modelId;
          return texts.map(() => [1, 0.5]);
        },
        upsert: upsert.deps.upsert,
      },
      {
        userId: 1,
        sourceName: "笔记.md",
        content: "有内容",
        mimeType: "text/markdown",
        fileType: "md",
        embeddingModelId: 42,
      },
    );
    expect(out).toBe("indexed");
    expect(embeddedWith).toBe(42);
    expect(upsert.calls[0].model).toBe("42");
  });

  it("缺省（不传 embeddingModelId）行为与现状逐字节一致", async () => {
    const upsert = makeUpsertSpy(); // db 里第一个启用模型 id=9
    const out = await vectorizeLibraryContent(upsert.deps, {
      userId: 1,
      sourceName: "笔记.md",
      content: "有内容",
      mimeType: "text/markdown",
      fileType: "md",
    });
    expect(out).toBe("indexed");
    expect(upsert.calls[0].model).toBe("9");
  });
});
