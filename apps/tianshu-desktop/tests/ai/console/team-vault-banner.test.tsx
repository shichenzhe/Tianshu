// @vitest-environment jsdom
// AR-T4（spec 2026-12-05-audit-remediation §4）：团队密钥降级警示条条件
// 渲染——degraded=true 出条（title tooltip 携带 source 五形态细分）；
// degraded=false（env 真保护）/未上报（undefined，老被控端口径）零渲染。
import { beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({
      // t(key, {source}) → "key:source"（插值回显进 title 断言）
      t: (key: string, opts?: { source?: string }) =>
        key + (opts?.source ? `:${opts.source}` : ""),
    }),
  };
});

import TeamVaultKeyBanner from "../../../src-react/domains/ai/server/components/TeamVaultKeyBanner";

const conn = (teamVaultKey?: { source: string; degraded: boolean }) =>
  ({
    id: "c0",
    name: "n",
    mode: "direct",
    state: "connected",
    capabilities: ["chat"],
    baseUrl: "http://127.0.0.1:8410",
    teamVaultKey,
  }) as Parameters<typeof TeamVaultKeyBanner>[0]["connection"];

afterEach(cleanup);

describe("团队密钥降级警示条（AR-T4）", () => {
  it("degraded=true（明文降级形态）：出条，文案走 i18n 且 title 携带 source 细分", () => {
    render(
      <TeamVaultKeyBanner
        connection={conn({ source: "stored", degraded: true })}
      />,
    );
    const banner = screen.getByTestId("team-vault-degraded-banner");
    expect(banner.textContent).toContain("ai:server.teamVault.degradedTitle");
    expect(banner.getAttribute("title")).toContain("stored");
  });

  it("degraded=false（env 真保护）：零渲染", () => {
    render(
      <TeamVaultKeyBanner
        connection={conn({ source: "env", degraded: false })}
      />,
    );
    expect(screen.queryByTestId("team-vault-degraded-banner")).toBeNull();
  });

  it("未上报（undefined——老被控端/探测失败口径）：零渲染", () => {
    render(<TeamVaultKeyBanner connection={conn()} />);
    expect(screen.queryByTestId("team-vault-degraded-banner")).toBeNull();
  });
});
