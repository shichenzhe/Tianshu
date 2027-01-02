// @vitest-environment jsdom
/**
 * useFramesGate 混版本能力门控 hook 回归（FG 批，台账 P2-9；设计
 * docs/superpowers/specs/2027-01-02-uitest-frames-capability-gate-design.md §5.5）：
 * 连接的运行时能力清单里没有 uitestFrames 时，带 frames（frame 定位）的中心
 * 用例 / 步骤草稿不交给这个服务端去跑或存——旧服务端 / 陈旧 core dist 会把
 * frames 静默剥掉、步骤落到主 frame，可能假绿。拦下时自己弹 toast、回 false。
 * - framesCapable 为真：两个方法直接放行、零详情请求（只在缺能力时才查）
 * - allowsCentralCases：逐个拉详情看原始 stepsJson，判读 fail-closed（整批
 *   终审 I-1）——
 *   - 带 frames 的 → toast 点名（名字按 detail.name → nameOf(id) → id 兜底）
 *     回 false（「确定不支持」那条）；
 *   - 详情读不到（非 404 的 reject，RemoteRequestError 别的码 / 传输层的裸
 *     Error）/ 回包不成形（缺、stepsJson 不是字符串）→ 按「无法确认」拦下：
 *     另一条 toast 点名、回 false——读失败不保证真请求也失败，真请求成功
 *     即假绿；
 *   - 唯一例外 4040「用例不存在」：用例已删、不会被执行 → 跳过（不拦也不
 *     点名），同批的兄弟照常判；
 *   - 确定带 frames 的与无法确认的并存 → 只弹「确定不支持」那条（可执行）；
 *   - stepsJson 是字符串但解析不了 / 不是数组 → 仍按不带（服务端自己的
 *     parseSteps 会拒跑，不会假绿）
 * - allowsSteps：草稿带 frames（含 loop 子步里带）→ toast 回 false
 * - en-US 三键在场（uitest-i18n-keys 守的是两份键集一致，这一条钉键名本身）
 * mock：CaseLibraryApi.get / sonner——真实 i18n（zh-CN）据文案断言。
 */
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "../../src-react/i18n";
import { toast } from "sonner";
import { RemoteRequestError } from "../../src-react/domains/ai/server/api/server.api";
import type { CentralCaseDetail } from "../../src-react/domains/ai/uitest/api/case-library.api";
import CaseLibraryApi from "../../src-react/domains/ai/uitest/api/case-library.api";
import enUS from "../../src-react/i18n/locales/en-US/uitest.json";
import {
  judgeCentralCases,
  useFramesGate,
} from "../../src-react/domains/ai/uitest/hooks/use-frames-gate";

vi.mock("../../src-react/domains/ai/uitest/api/case-library.api", () => ({
  default: { get: vi.fn() },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const CONN = "c1";

/** 带 frames 的 act 步（与服务端启动自检的探针步同形，spec §5.3） */
const FRAMES_STEP = {
  kind: "act",
  action: "click",
  locators: [{ by: "css", selector: "#go" }],
  frames: [[{ by: "css", selector: "iframe" }]],
};
const FRAMES_STEPS_JSON = JSON.stringify([FRAMES_STEP]);
const PLAIN_STEPS_JSON = '[{"kind":"goto","url":"/login"}]';

/** 两条拦截文案各自的识别片段（互不包含——据以断言「弹的是哪一条」） */
const UNSUPPORTED = "不支持 frame 定位";
const UNVERIFIED = "无法确认";

/** 服务端 ErrorCodeEnum.NOT_FOUND：中心用例 get 端点对已删用例的信封
 *  （TeamStatusFilter 直出 404 + code 4040，渲染层 requestCaseLibrary 拆成
 *  RemoteRequestError 携 code） */
const NOT_FOUND = () => new RemoteRequestError("4040", "用例不存在");

/** 中心用例详情（列表行字段齐全；stepsJson 缺省是不带 frames 的 goto 步） */
function detail(p: {
  id: string;
  name?: string;
  stepsJson?: string;
}): CentralCaseDetail {
  return {
    id: p.id,
    name: p.name ?? "登录冒烟",
    baseUrl: "https://a.test",
    description: null,
    tagsJson: null,
    version: 3,
    createdBy: "张三",
    lastModifiedBy: "李四",
    lastModifiedAt: "2026-11-28T00:00:00.000Z",
    editing: null,
    stepsJson: p.stepsJson ?? PLAIN_STEPS_JSON,
  };
}

function setup(framesCapable: boolean) {
  return renderHook(() => useFramesGate(CONN, framesCapable)).result.current;
}

/** toast.error 收到的文案（第一条） */
function errorMessage(): string {
  const [message] = vi.mocked(toast.error).mock.calls[0] ?? [];
  return String(message);
}

beforeEach(() => {
  vi.mocked(CaseLibraryApi.get).mockReset();
  // toast mock 工厂单例跨用例累积调用史——逐用例清
  for (const m of [toast.success, toast.error, toast.warning, toast.info]) {
    vi.mocked(m).mockClear();
  }
});

describe("useFramesGate：连接上报了 uitestFrames（只在缺能力时才查）", () => {
  it("allowsCentralCases 回 true 且零详情请求；allowsSteps 对带 frames 的草稿回 true", async () => {
    const gate = setup(true);
    await expect(gate.allowsCentralCases(["cc-1"])).resolves.toBe(true);
    expect(gate.allowsSteps([FRAMES_STEP])).toBe(true);
    expect(CaseLibraryApi.get).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("详情全都会读失败也零请求、放行、零 toast（有能力就不判读，无从 fail-closed）", async () => {
    vi.mocked(CaseLibraryApi.get).mockRejectedValue(new Error("超时"));
    const gate = setup(true);
    await expect(gate.allowsCentralCases(["cc-1", "cc-2"])).resolves.toBe(true);
    expect(CaseLibraryApi.get).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe("useFramesGate：连接没上报 uitestFrames —— allowsCentralCases（确定带 frames）", () => {
  it("所选用例的原始 stepsJson 带 frames → 回 false + toast.error 一次，文案含用例名与「不支持 frame 定位」；get 按 (id, connId) 各调一次", async () => {
    const gate = setup(false);
    vi.mocked(CaseLibraryApi.get).mockImplementation(async (id) =>
      id === "cc-1"
        ? detail({ id, name: "内嵌页登录", stepsJson: FRAMES_STEPS_JSON })
        : detail({ id }),
    );
    await expect(gate.allowsCentralCases(["cc-1", "cc-2"])).resolves.toBe(
      false,
    );
    expect(CaseLibraryApi.get).toHaveBeenCalledTimes(2);
    expect(CaseLibraryApi.get).toHaveBeenCalledWith("cc-1", CONN);
    expect(CaseLibraryApi.get).toHaveBeenCalledWith("cc-2", CONN);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(errorMessage()).toContain("内嵌页登录");
    expect(errorMessage()).toContain(UNSUPPORTED);
    expect(errorMessage()).not.toContain(UNVERIFIED);
    // 只点名带 frames 的那个
    expect(errorMessage()).not.toContain("登录冒烟");
  });

  it("都不带 frames（含 frames: [] 的详情——空数组是主 frame）→ 回 true、零 toast", async () => {
    const gate = setup(false);
    vi.mocked(CaseLibraryApi.get).mockImplementation(async (id) =>
      id === "cc-1"
        ? detail({ id })
        : detail({
            id,
            stepsJson: JSON.stringify([{ ...FRAMES_STEP, frames: [] }]),
          }),
    );
    await expect(gate.allowsCentralCases(["cc-1", "cc-2"])).resolves.toBe(true);
    expect(CaseLibraryApi.get).toHaveBeenCalledTimes(2);
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("stepsJson 是字符串但解析不了 / 不是数组 → 仍按不带 frames 放过（服务端 parseSteps 会拒跑，不会假绿）", async () => {
    const gate = setup(false);
    vi.mocked(CaseLibraryApi.get).mockImplementation(async (id) =>
      id === "cc-1"
        ? detail({ id, stepsJson: "not json" })
        : detail({ id, stepsJson: '{"kind":"goto"}' }),
    );
    await expect(gate.allowsCentralCases(["cc-1", "cc-2"])).resolves.toBe(true);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("nameOf 兜底：详情 name 为空串 / 不是字符串时用 nameOf 的结果；没给 nameOf 用 id", async () => {
    const gate = setup(false);
    vi.mocked(CaseLibraryApi.get).mockImplementation(async (id) =>
      detail({ id, name: "", stepsJson: FRAMES_STEPS_JSON }),
    );
    await expect(
      gate.allowsCentralCases(["cc-1"], () => "列表里的名字"),
    ).resolves.toBe(false);
    expect(errorMessage()).toContain("列表里的名字");
    vi.mocked(CaseLibraryApi.get).mockResolvedValue({
      ...detail({ id: "cc-1" }),
      name: 42,
      stepsJson: FRAMES_STEPS_JSON,
    } as unknown as CentralCaseDetail);
    expect(await judgeCentralCases(CONN, ["cc-1"])).toEqual({
      kind: "blocked",
      names: ["cc-1"],
    });
  });
});

describe("useFramesGate：连接没上报 uitestFrames —— allowsCentralCases（404 跳过，其余 fail-closed）", () => {
  it("某个详情 404（RemoteRequestError 4040「用例不存在」= 用例已删）→ 跳过不拦：其余不带 frames 时回 true、零 toast", async () => {
    const gate = setup(false);
    vi.mocked(CaseLibraryApi.get)
      .mockRejectedValueOnce(NOT_FOUND())
      .mockResolvedValue(detail({ id: "cc-2" }));
    await expect(gate.allowsCentralCases(["cc-1", "cc-2"])).resolves.toBe(true);
    expect(CaseLibraryApi.get).toHaveBeenCalledTimes(2);
    expect(toast.error).not.toHaveBeenCalled();
    expect(await judgeCentralCases(CONN, ["cc-1"])).toEqual({
      kind: "allows",
    });
  });

  it("404 不挡同批的兄弟：兄弟带 frames → 回 false + 恰一条「不支持 frame 定位」toast、只点名兄弟", async () => {
    const gate = setup(false);
    vi.mocked(CaseLibraryApi.get)
      .mockRejectedValueOnce(NOT_FOUND())
      .mockResolvedValue(
        detail({
          id: "cc-2",
          name: "内嵌页登录",
          stepsJson: FRAMES_STEPS_JSON,
        }),
      );
    await expect(gate.allowsCentralCases(["cc-1", "cc-2"])).resolves.toBe(
      false,
    );
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(errorMessage()).toContain(UNSUPPORTED);
    expect(errorMessage()).toContain("内嵌页登录");
    expect(errorMessage()).not.toContain(UNVERIFIED);
    // 已删的那个既不拦也不点名
    expect(errorMessage()).not.toContain("cc-1");
  });

  it("某个详情读不到（非 404 的 RemoteRequestError）→ 无法确认拦下：回 false + toast.error 点名（nameOf 兜底）、文案含「无法确认」「frame 定位（frames）」", async () => {
    const gate = setup(false);
    vi.mocked(CaseLibraryApi.get)
      .mockRejectedValueOnce(new RemoteRequestError("5000", "内部错误"))
      .mockResolvedValue(detail({ id: "cc-2" }));
    await expect(
      gate.allowsCentralCases(["cc-1", "cc-2"], (id) => `列表名-${id}`),
    ).resolves.toBe(false);
    expect(CaseLibraryApi.get).toHaveBeenCalledTimes(2);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(errorMessage()).toContain(UNVERIFIED);
    expect(errorMessage()).toContain("frame 定位（frames）");
    expect(errorMessage()).toContain("列表名-cc-1");
    expect(errorMessage()).not.toContain(UNSUPPORTED);
    expect(errorMessage()).not.toContain("登录冒烟");
  });

  it("传输 / IPC 层的裸 Error 同样按无法确认拦下；没给 nameOf 时点名 id", async () => {
    const gate = setup(false);
    vi.mocked(CaseLibraryApi.get).mockRejectedValue(
      new Error("direct request 超时 TIMEOUT"),
    );
    await expect(gate.allowsCentralCases(["cc-1"])).resolves.toBe(false);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(errorMessage()).toContain(UNVERIFIED);
    expect(errorMessage()).toContain("cc-1");
  });

  it("回包成形但缺 stepsJson（有可读的 name）→ 无法确认拦下：toast 点名 detail.name；没 name 走 nameOf → id", async () => {
    const gate = setup(false);
    vi.mocked(CaseLibraryApi.get).mockResolvedValueOnce({
      id: "cc-1",
      name: "坏包用例",
    } as unknown as CentralCaseDetail);
    await expect(gate.allowsCentralCases(["cc-1"])).resolves.toBe(false);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(errorMessage()).toContain(UNVERIFIED);
    expect(errorMessage()).toContain("坏包用例");
    // 第二问：回包里没有可读的 name、nameOf 回空串 → 点名 id（清掉上一问的 toast 史）
    vi.mocked(toast.error).mockClear();
    vi.mocked(CaseLibraryApi.get).mockResolvedValueOnce({
      id: "cc-1",
    } as unknown as CentralCaseDetail);
    await expect(gate.allowsCentralCases(["cc-1"], () => "")).resolves.toBe(
      false,
    );
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(errorMessage()).toContain(UNVERIFIED);
    expect(errorMessage()).toContain("cc-1");
  });

  it.each([
    ["undefined", undefined],
    ["null", null],
    ["非对象", "detail"],
    ["stepsJson 不是字符串", { id: "cc-1", stepsJson: [{ kind: "goto" }] }],
    ["name 不是字符串", { id: "cc-1", name: 42 }],
  ])(
    "回包不成形（%s）→ 不抛 TypeError、按无法确认拦下：回 false + toast.error 一次",
    async (_label, malformed) => {
      const gate = setup(false);
      vi.mocked(CaseLibraryApi.get).mockResolvedValueOnce(
        malformed as unknown as CentralCaseDetail,
      );
      await expect(gate.allowsCentralCases(["cc-1"])).resolves.toBe(false);
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(errorMessage()).toContain(UNVERIFIED);
    },
  );

  it("确定带 frames 的与无法确认的并存 → 只弹「不支持 frame 定位」那条（可执行）、回 false；不弹「无法确认」", async () => {
    const gate = setup(false);
    vi.mocked(CaseLibraryApi.get)
      .mockRejectedValueOnce(new Error("超时"))
      .mockResolvedValueOnce(
        detail({
          id: "cc-2",
          name: "内嵌页登录",
          stepsJson: FRAMES_STEPS_JSON,
        }),
      )
      .mockRejectedValueOnce(NOT_FOUND());
    await expect(
      gate.allowsCentralCases(["cc-1", "cc-2", "cc-3"]),
    ).resolves.toBe(false);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(errorMessage()).toContain(UNSUPPORTED);
    expect(errorMessage()).toContain("内嵌页登录");
    expect(errorMessage()).not.toContain(UNVERIFIED);
  });

  it("只有无法确认的（含 404 之外的多个）→ toast 点名全部无法确认的、不含 404 的", async () => {
    const gate = setup(false);
    vi.mocked(CaseLibraryApi.get)
      .mockRejectedValueOnce(new Error("超时"))
      .mockRejectedValueOnce(NOT_FOUND())
      .mockResolvedValueOnce({
        ...detail({ id: "cc-3", name: "坏包用例" }),
        stepsJson: undefined,
      } as unknown as CentralCaseDetail);
    await expect(
      gate.allowsCentralCases(["cc-1", "cc-2", "cc-3"]),
    ).resolves.toBe(false);
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(errorMessage()).toContain(UNVERIFIED);
    expect(errorMessage()).toContain("cc-1");
    expect(errorMessage()).toContain("坏包用例");
    expect(errorMessage()).not.toContain("cc-2");
  });
});

describe("useFramesGate：连接没上报 uitestFrames —— allowsSteps", () => {
  it("草稿带 frames（含 loop 子步里带）→ 回 false + toast.error 文案含「请先升级服务端（或重建其 @tianshu/core）再保存」；不带 → true", () => {
    const gate = setup(false);
    expect(
      gate.allowsSteps([{ kind: "loop", count: 2, steps: [FRAMES_STEP] }]),
    ).toBe(false);
    expect(errorMessage()).toContain(
      "请先升级服务端（或重建其 @tianshu/core）再保存",
    );
    expect(errorMessage()).toContain(UNSUPPORTED);
    // 仍是带 frames 的草稿：再问一次照拦（不是只拦第一次）
    expect(gate.allowsSteps([FRAMES_STEP])).toBe(false);
    expect(toast.error).toHaveBeenCalledTimes(2);
    expect(CaseLibraryApi.get).not.toHaveBeenCalled();
    vi.mocked(toast.error).mockClear();
    expect(gate.allowsSteps([{ kind: "goto", url: "/login" }])).toBe(true);
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe("i18n", () => {
  it("en-US 也有这三个键（两条拦截文案都点名升级服务端或重建其 @tianshu/core）", () => {
    expect(enUS.team.framesUnsupportedCases).toContain("@tianshu/core");
    expect(enUS.team.framesUnsupportedDraft).toContain("@tianshu/core");
    expect(enUS.team.framesUnverifiedCases).toContain(
      "frame locators (frames)",
    );
    expect(enUS.team.framesUnverifiedCases).toContain("{{names}}");
  });
});
