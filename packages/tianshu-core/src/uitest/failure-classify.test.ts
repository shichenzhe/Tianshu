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
