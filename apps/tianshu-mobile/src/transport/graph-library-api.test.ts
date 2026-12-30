/** graph-library-api 解析钉测（2026-12-30 移动端接入批）：行必填门禁与
 *  pull outcome 形态门禁。wireRequest 以 transport 注入替身驱动。 */
import { describe, expect, it, vi } from "vitest";

const requestMock = vi.hoisted(() => vi.fn());

vi.mock("../store/connections.store", () => ({
  activeTransport: () => null,
}));

vi.mock("./wire", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./wire")>();
  return {
    ...actual,
    wireRequest: requestMock,
  };
});

import { graphLibraryList, graphLibraryPull } from "./graph-library-api";

const okRow = {
  id: "u1",
  name: "中心图",
  description: null,
  tagsJson: null,
  refsJson: "[]",
  version: 2,
  createdBy: "成员甲",
  lastModifiedBy: "成员甲",
  lastModifiedAt: "2026-12-30T00:00:00.000Z",
};

describe("graphLibraryList", () => {
  it("行必填门禁：缺 id/name/version/refsJson 的行整行丢弃", async () => {
    requestMock.mockResolvedValue({
      ok: true,
      data: [okRow, { id: "u2" }, null, { ...okRow, name: 42 }],
    });
    const r = await graphLibraryList();
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data).toHaveLength(1);
      expect(r.data[0]?.name).toBe("中心图");
    }
  });

  it("wire 失败原样透传（code/message）", async () => {
    requestMock.mockResolvedValue({
      ok: false,
      code: "4010",
      message: "成员凭据缺失或无效",
    });
    const r = await graphLibraryList();
    expect(r).toEqual({
      ok: false,
      code: "4010",
      message: "成员凭据缺失或无效",
    });
  });
});

describe("graphLibraryPull", () => {
  it("outcome 在五臂集合内才认；臂内字段原样透传", async () => {
    requestMock.mockResolvedValue({
      ok: true,
      data: {
        outcome: "pulled",
        pulled: [
          { localId: 1, centralId: "u1", created: true, aligned: false },
        ],
        rebind: [],
      },
    });
    const r = await graphLibraryPull({ centralId: "u1" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.outcome).toBe("pulled");
    }
  });

  it("outcome 不认识 → 失败臂（空 code/message，屏幕走网络错误兜底）", async () => {
    requestMock.mockResolvedValue({
      ok: true,
      data: { outcome: "something-else" },
    });
    const r = await graphLibraryPull({ centralId: "u1" });
    expect(r).toEqual({ ok: false, code: "", message: "" });
  });

  it("confirmOverwrite 只在给了 true 时进载荷", async () => {
    requestMock.mockResolvedValue({
      ok: true,
      data: { outcome: "detached" },
    });
    await graphLibraryPull({ centralId: "u1", confirmOverwrite: true });
    expect(requestMock).toHaveBeenLastCalledWith("POST", expect.any(String), {
      centralId: "u1",
      confirmOverwrite: true,
    });
    await graphLibraryPull({ centralId: "u1" });
    expect(requestMock).toHaveBeenLastCalledWith("POST", expect.any(String), {
      centralId: "u1",
    });
  });
});
