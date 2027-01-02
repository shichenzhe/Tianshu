// @vitest-environment jsdom
/**
 * useFramesGate 混版本能力门控 hook 回归（FG 批，台账 P2-9；设计
 * docs/superpowers/specs/2027-01-02-uitest-frames-capability-gate-design.md §5.5）：
 * 连接的运行时能力清单里没有 uitestFrames 时，带 frames（frame 定位）的中心
 * 用例 / 步骤草稿不交给这个服务端去跑或存——旧服务端 / 陈旧 core dist 会把
 * frames 静默剥掉、步骤落到主 frame，可能假绿。拦下时自己弹 toast、回 false。
 * - framesCapable 为真：两个方法直接放行、零详情请求（只在缺能力时才查）
 * - allowsCentralCases：逐个拉详情看原始 stepsJson；有带 frames 的 → toast
 *   点名（名字按 detail.name → nameOf(id) → id 兜底）回 false；详情拉不到的
 *   跳过不拦（后面的真请求会报它自己的错）
 * - allowsSteps：草稿带 frames（含 loop 子步里带）→ toast 回 false
 * - en-US 两键在场（uitest-i18n-keys 守的是两份键集一致，这一条钉键名本身）
 * mock：CaseLibraryApi.get / sonner——真实 i18n（zh-CN）据文案断言。
 */
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "../../src-react/i18n";
import { toast } from "sonner";
import type { CentralCaseDetail } from "../../src-react/domains/ai/uitest/api/case-library.api";
import CaseLibraryApi from "../../src-react/domains/ai/uitest/api/case-library.api";
import enUS from "../../src-react/i18n/locales/en-US/uitest.json";
import {
  collectFramesBlockedCases,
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
});

describe("useFramesGate：连接没上报 uitestFrames —— allowsCentralCases", () => {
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
    expect(errorMessage()).toContain("不支持 frame 定位");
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

  it("某个详情拉不到（get reject）→ 跳过不拦：其余不带 frames 时回 true、零 toast", async () => {
    const gate = setup(false);
    vi.mocked(CaseLibraryApi.get)
      .mockRejectedValueOnce(new Error("请求失败"))
      .mockResolvedValue(detail({ id: "cc-2" }));
    await expect(gate.allowsCentralCases(["cc-1", "cc-2"])).resolves.toBe(true);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("nameOf 兜底：详情 name 为空串时用 nameOf 的结果；没给 nameOf 用 id", async () => {
    const gate = setup(false);
    vi.mocked(CaseLibraryApi.get).mockImplementation(async (id) =>
      detail({ id, name: "", stepsJson: FRAMES_STEPS_JSON }),
    );
    await expect(
      gate.allowsCentralCases(["cc-1"], () => "列表里的名字"),
    ).resolves.toBe(false);
    expect(errorMessage()).toContain("列表里的名字");
    expect(await collectFramesBlockedCases(CONN, ["cc-1"])).toEqual(["cc-1"]);
  });
});

describe("useFramesGate：连接没上报 uitestFrames —— allowsSteps", () => {
  it("草稿带 frames（含 loop 子步里带）→ 回 false + toast.error 文案含「请先升级服务端再保存」；不带 → true", () => {
    const gate = setup(false);
    expect(
      gate.allowsSteps([{ kind: "loop", count: 2, steps: [FRAMES_STEP] }]),
    ).toBe(false);
    expect(errorMessage()).toContain("请先升级服务端再保存");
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
  it("en-US 也有这两个键", () => {
    expect(enUS.team.framesUnsupportedCases).toBeTruthy();
    expect(enUS.team.framesUnsupportedDraft).toBeTruthy();
  });
});
