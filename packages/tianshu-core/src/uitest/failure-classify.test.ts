// packages/tianshu-core/src/uitest/failure-classify.test.ts
import { describe, it, expect } from "vitest";
import { classifyUitestFailure } from "./failure-classify";

describe("classifyUitestFailure（EN16 批 6）", () => {
  it("断言 diff 文本 → assertion", () => {
    expect(classifyUitestFailure("expect(received).toBe(200)")).toBe(
      "assertion",
    );
    expect(classifyUitestFailure("断言失败：期望 5 实际 3")).toBe("assertion");
  });

  it("超时文本 → timeout（先于 assertion 判定）", () => {
    expect(
      classifyUitestFailure("Timeout 30000ms exceeded waiting for locator"),
    ).toBe("timeout");
    expect(classifyUitestFailure("Navigation timed out")).toBe("timeout");
  });

  it("网络文本 → network", () => {
    expect(
      classifyUitestFailure("net::ERR_CONNECTION_REFUSED at http://localhost"),
    ).toBe("network");
    expect(classifyUitestFailure("getaddrinfo ENOTFOUND example.com")).toBe(
      "network",
    );
    expect(classifyUitestFailure("fetch failed")).toBe("network");
  });

  it("导航文本 → navigation", () => {
    expect(classifyUitestFailure("goto 失败：ns_error abort")).toBe(
      "navigation",
    );
  });

  it("选择器文本 → selector", () => {
    expect(
      classifyUitestFailure('waiting for locator "#submit" to be visible'),
    ).toBe("selector");
    expect(
      classifyUitestFailure(
        "strict mode violation: locator resolved to 2 elements",
      ),
    ).toBe("selector");
  });

  it("凭据文本 → credential", () => {
    expect(classifyUitestFailure("凭据解封失败：团队密钥不匹配")).toBe(
      "credential",
    );
    expect(classifyUitestFailure("credential seal parse error")).toBe(
      "credential",
    );
  });

  it("selector 文本含 dns/enotfound 字样 → selector（词表序 selector 先于 network，review P2-1）", () => {
    expect(
      classifyUitestFailure(
        "strict mode violation: locator('#dns-records') resolved to 3 elements",
      ),
    ).toBe("selector");
    expect(
      classifyUitestFailure(
        "waiting for locator('[name=enotfound]') to be visible",
      ),
    ).toBe("selector");
  });

  it("空/null/无匹配 → unknown", () => {
    expect(classifyUitestFailure("")).toBe("unknown");
    expect(classifyUitestFailure("某种全新错误形态")).toBe("unknown");
  });
});

// PA 批 4a Task 1 追加：drag 执行面的失败文案（Task 2 才引入）不被既有
// 词表误归 network / assertion——守护词表回归。
it("PA 批 4a 守护：「拖拽目标定位链未命中」不被误归 network / assertion", () => {
  const hint = classifyUitestFailure("拖拽目标定位链未命中");
  expect(hint).toBe("unknown");
  expect(hint).not.toBe("network");
});

describe("PA2 批 2 frame 路径文案", () => {
  it("路径配置错归 selector；驱动不支持不被误归为 network", () => {
    expect(
      classifyUitestFailure(
        "frame 路径第 1 层命中 2 个元素（strict mode violation：须唯一）——请细化该层定位链（如 css :nth-of-type）",
      ),
    ).toBe("selector");
    expect(
      classifyUitestFailure(
        'frame 路径第 1 层无法进入（须指向 iframe 元素）——locator.count: Error: Selector "#main" resolved to <div id="main">主页面</div>, <iframe> was expected',
      ),
    ).toBe("selector");
    // 该文案无词表词命中（无 locator/selector 字样、不含 Timeout 等）——
    // 确切归类是 unknown（PA2 终审：弱断言收紧为确切值）
    expect(
      classifyUitestFailure(
        "当前驱动不支持 frame 定位（需真实 Playwright 页面）",
      ),
    ).toBe("unknown");
  });
});
