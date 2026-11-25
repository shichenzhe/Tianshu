// packages/tianshu-core/src/retrieval.test.ts
/**
 * chunkText 递归字符切分单测（批2，docs/design/library-rag.md §6 P1-2）：
 * 分隔符层级回退（段落 → 行 → 句 → 词 → 固定窗口兜底）+ 块上限不变量
 * （每块 ≤ size）+ 整段子块重叠携带。tokenizer/rankBm25/rrfFuse 的同源
 * 消费面单测在桌面 tests/core/retrieval.test.ts（alias 源码直跑）。
 */
import { describe, expect, it } from "vitest";
import { chunkText, rerankDocuments } from "./retrieval";

describe("chunkText 递归字符切分", () => {
  it("空串/纯空白返回空数组；短文本单块（v1 语义保留）", () => {
    expect(chunkText("")).toEqual([]);
    expect(chunkText("   \n  ")).toEqual([]);
    expect(chunkText("短文本")).toEqual(["短文本"]);
  });

  it("段落边界优先：多段文本按 \\n\\n 段组合块，段不拦腰切断", () => {
    const paras = Array.from({ length: 20 }, (_, i) => `第${i}段`.repeat(60)); // 每段 180 字
    const chunks = chunkText(paras.join("\n\n"), 500, 100);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(500);
      expect(chunk.startsWith("第")).toBe(true); // 块以整段起头
    }
  });

  it("换行层级回退：无空行的长文按 \\n 行边界组块", () => {
    const lines = Array.from({ length: 30 }, (_, i) =>
      `line${i}`.padEnd(30, "x"),
    );
    const chunks = chunkText(lines.join("\n"), 120, 0);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(120);
      expect(chunk.startsWith("line")).toBe(true); // 每行 30 < 120，行不被切断
    }
  });

  it("重叠携带：次块以首块尾部整段子块起头（不产生跨块拦腰新缝）", () => {
    const lines = Array.from({ length: 30 }, (_, i) =>
      `line${i}`.padEnd(30, "x"),
    );
    const chunks = chunkText(lines.join("\n"), 120, 60);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks[1].startsWith(lines[2])).toBe(true); // 首块 3 行（92 字），携带末行
  });

  it("中文句号层级：单段无换行长文按句组合块（句长完整）", () => {
    const sentence = "这是一个完整句子的内容".repeat(4); // 44 字/句（句号由分隔符贴回）
    const chunks = chunkText(`${sentence}。`.repeat(30), 500, 0);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(500);
      // 句子不被拦腰：每句拆出后长度恒等
      expect(chunk.split("。").every((s) => s.length === sentence.length)).toBe(
        true,
      );
    }
  });

  it("空格层级回退：无标点英文长串按词组块", () => {
    const words = Array.from({ length: 200 }, (_, i) => `word${i}`);
    const chunks = chunkText(words.join(" "), 120, 0);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(120);
      expect(chunk.startsWith("word")).toBe(true);
      expect(chunk.endsWith(" ")).toBe(false); // 词为整块边界，无悬挂分隔符
    }
  });

  it("无任何分隔符的超长串退固定字符窗口 + 重叠（v1 形态兜底）", () => {
    const text = Array.from({ length: 1200 }, (_, i) =>
      String.fromCharCode(97 + (i % 26)),
    ).join("");
    const chunks = chunkText(text, 500, 100);
    expect(chunks.map((c) => c.length)).toEqual([500, 500, 400]);
    expect(chunks.map((c) => c[0])).toEqual(["a", "k", "u"]); // 偏移 0/400/800
  });

  it("缺省参数 500/100：任意长文本每块 ≤ 500", () => {
    const text = Array.from({ length: 60 }, (_, i) =>
      `段落${i}。`.repeat(20),
    ).join("\n\n");
    for (const chunk of chunkText(text)) {
      expect(chunk.length).toBeLessThanOrEqual(500);
    }
  });
});

describe("rerankDocuments 纯函数（B3 批 Task 5）", () => {
  /** fetch 替身：记录请求并回放可编程响应 */
  const makeFetch = (respond: (url: string, init: RequestInit) => unknown) => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const impl = async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const body = respond(url, init);
      return {
        ok: body instanceof Error ? false : true,
        status: body instanceof Error ? 500 : 200,
        json: async () => (body instanceof Error ? { detail: "x" } : body),
      } as Response;
    };
    return { impl, calls };
  };

  it("请求形态对齐 graph rerank 节点：POST {base}/rerank + Bearer + model/query/documents/top_n（clamp）", async () => {
    const fetch = makeFetch(() => ({
      results: [
        { index: 1, relevance_score: 0.9 },
        { index: 0, relevance_score: 0.1 },
      ],
    }));
    const out = await rerankDocuments(
      {
        baseUrl: "http://api.example/v1/",
        apiKey: "sk-1",
        model: "rerank-m",
        query: "发版流程",
        documents: ["甲", "乙", "丙"],
        topN: 5,
      },
      fetch.impl,
    );
    // 尾斜杠归一 + Bearer + top_n clamp 至候选数
    expect(fetch.calls).toHaveLength(1);
    expect(fetch.calls[0].url).toBe("http://api.example/v1/rerank");
    const init = fetch.calls[0].init;
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer sk-1",
    );
    expect(JSON.parse(String(init.body))).toEqual({
      model: "rerank-m",
      query: "发版流程",
      documents: ["甲", "乙", "丙"],
      top_n: 3,
    });
    // 按 relevance_score 降序切 topN，index 映射原始位置
    expect(out).toEqual([
      { index: 1, score: 0.9 },
      { index: 0, score: 0.1 },
    ]);
  });

  it("空 documents 不发请求直接空结果（graph 节点空召回不算错同语义）", async () => {
    const fetch = makeFetch(() => ({ results: [] }));
    const out = await rerankDocuments(
      {
        baseUrl: "http://x",
        model: "m",
        query: "q",
        documents: [],
        topN: 3,
      },
      fetch.impl,
    );
    expect(out).toEqual([]);
    expect(fetch.calls).toHaveLength(0);
  });

  it("非法条目过滤：缺 index/越界 index 剔除，relevance_score 缺失按 0", async () => {
    const fetch = makeFetch(() => ({
      results: [
        { index: 9, relevance_score: 0.99 },
        { relevance_score: 0.8 },
        { index: 2 },
        { index: 0, relevance_score: 0.5 },
      ],
    }));
    const out = await rerankDocuments(
      {
        baseUrl: "http://x",
        model: "m",
        query: "q",
        documents: ["a", "b", "c"],
        topN: 10,
      },
      fetch.impl,
    );
    expect(out).toEqual([
      { index: 0, score: 0.5 },
      { index: 2, score: 0 },
    ]);
  });

  it("非 2xx / 缺 results 数组 → 抛错（错误链对齐 embedTexts/rerank 节点）", async () => {
    const bad = makeFetch(() => new Error("http fail"));
    await expect(
      rerankDocuments(
        {
          baseUrl: "http://x",
          model: "m",
          query: "q",
          documents: ["a"],
          topN: 1,
        },
        bad.impl,
      ),
    ).rejects.toThrow(/HTTP 500/);

    const noResults = makeFetch(() => ({ data: [] }));
    await expect(
      rerankDocuments(
        {
          baseUrl: "http://x",
          model: "m",
          query: "q",
          documents: ["a"],
          topN: 1,
        },
        noResults.impl,
      ),
    ).rejects.toThrow(/results 数组/);
  });

  it("无 apiKey 不带 Authorization 头；extraHeaders 合并", async () => {
    const fetch = makeFetch(() => ({ results: [] }));
    await rerankDocuments(
      {
        baseUrl: "http://x",
        model: "m",
        query: "q",
        documents: ["a"],
        topN: 1,
        extraHeaders: { "X-Custom": "1" },
      },
      fetch.impl,
    );
    const headers = fetch.calls[0].init.headers as Record<string, string>;
    expect(headers.Authorization).toBeUndefined();
    expect(headers["X-Custom"]).toBe("1");
  });
});
