import { describe, expect, it } from "vitest";

import { ENDPOINTS } from "@tianshu/protocol";

describe("@tianshu/protocol（npm file: symlink，node 侧消费）", () => {
  it("ENDPOINTS.session.approve 契约值不变", () => {
    expect(ENDPOINTS.session.approve).toBe("session/approve");
  });

  it("ENDPOINTS.session.status 契约值（A2 批 Task 6 待审清单端点）", () => {
    expect(ENDPOINTS.session.status).toBe("session/status");
  });
});
