// @vitest-environment jsdom
// ModelDialog 类型链路：默认 llm 显示采样参数；切非 llm 隐藏采样参数；
// 提交带 type；编辑态回显类型。真实 i18n（jsdom 恒 zh-CN），断言正则兼容
// 去前缀 key 形式
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const create = vi.fn();
const update = vi.fn();
vi.mock("../../src-react/domains/ai/api/model.api", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../../src-react/domains/ai/api/model.api")
    >();
  return {
    ...actual,
    default: {
      create: (...a: unknown[]) => create(...a),
      update: (...a: unknown[]) => update(...a),
    },
  };
});
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

// Radix Select 触发器 pointerDown 分支依赖 hasPointerCapture/scrollIntoView
window.HTMLElement.prototype.scrollIntoView = () => {};
window.HTMLElement.prototype.hasPointerCapture = () => false;

import ModelDialog from "../../src-react/domains/ai/provider/components/ModelDialog";
import type { ModelRecord } from "../../src-react/domains/ai/api/model.api";
// sonner 已 mock（上方 vi.mock）：toast.error 即断言用的 vi.fn
import { toast } from "sonner";
import i18n from "../../src-react/i18n";

/** Radix Select 选项切换：mouse pointerDown 展开 + click 选中 */
async function selectOption(trigger: HTMLElement, optionName: RegExp) {
  fireEvent.pointerDown(trigger, {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
  fireEvent.click(await screen.findByRole("option", { name: optionName }));
}

function renderDialog(editing?: ModelRecord, providerWindow?: number | null) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ModelDialog
        open
        onOpenChange={() => {}}
        providerId={1}
        editing={editing}
        providerWindow={providerWindow}
      />
    </QueryClientProvider>,
  );
}

/** 输出上限输入框：按标签文本「输出」（ai:model.outputLimit）找同组的数字输入框 */
function outputLimitInput(): HTMLInputElement {
  const label = screen.getByText("输出");
  return label.parentElement!.querySelector("input") as HTMLInputElement;
}

/** 上下文窗口输入框：同法，按标签文本「输入」（ai:model.inputLimit） */
function contextWindowInput(): HTMLInputElement {
  const label = screen.getByText("输入");
  return label.parentElement!.querySelector("input") as HTMLInputElement;
}

/** 显示名输入框：同法，按标签文本（ai:model.displayName）找同组的输入框 */
function displayNameInput(): HTMLInputElement {
  const label = screen.getByText(i18n.t("ai:model.displayName"));
  return label.parentElement!.querySelector("input") as HTMLInputElement;
}

function fillModelId(value: string) {
  // modelId 输入框为唯一 font-mono 文本框（display name 无等宽类）；
  // Dialog 内容走 Radix portal，从 document 查询而非 render 容器
  fireEvent.change(document.querySelector("input.font-mono")!, {
    target: { value },
  });
}

const editingEmbedding = {
  id: 9,
  providerId: 1,
  modelId: "text-embedding-3",
  enabled: true,
  type: "embedding",
  createdAt: "",
  updatedAt: "",
} as ModelRecord;

describe("ModelDialog 模型类型", () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    create.mockResolvedValue({});
    update.mockResolvedValue({});
  });

  it("默认 llm：显示采样参数（温度）且 create 带 type llm", async () => {
    renderDialog();
    expect(screen.getByText(/model\.temperature|温度/)).toBeTruthy();
    fillModelId("deepseek-v3");
    fireEvent.click(screen.getByRole("button", { name: /确定|confirm/ }));
    await waitFor(() => {
      expect(create).toHaveBeenCalledTimes(1);
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ modelId: "deepseek-v3", type: "llm" }),
    );
  });

  it("切 embedding：隐藏采样参数且 create 带 type embedding", async () => {
    renderDialog();
    const trigger = screen.getByRole("combobox", {
      name: /model\.type|类型/,
    }) as HTMLElement;
    await selectOption(trigger, /model\.type\.embedding|向量/);
    // 非 llm 采样参数无意义：温度/输出上限不再渲染
    expect(screen.queryByText(/model\.temperature|温度/)).toBeNull();
    expect(screen.queryByText(/model\.outputLimit|输出上限/)).toBeNull();
    fillModelId("text-embedding-3");
    fireEvent.click(screen.getByRole("button", { name: /确定|confirm/ }));
    await waitFor(() => {
      expect(create).toHaveBeenCalledTimes(1);
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: "text-embedding-3",
        type: "embedding",
      }),
    );
  });

  it("编辑态回显类型：embedding 打开即隐藏采样参数", () => {
    renderDialog(editingEmbedding);
    expect(screen.queryByText(/model\.temperature|温度/)).toBeNull();
    expect(screen.getByRole("combobox").textContent).toMatch(
      /model\.type\.embedding|向量/,
    );
  });
});

// ---------- 批5：能力矩阵（vision/tools）/价格/备用模型编辑 ----------

const editingLlm = {
  id: 5,
  providerId: 1,
  modelId: "gpt-4o",
  enabled: true,
  type: "llm",
  capabilities: { vision: true, tools: false },
  priceInPerMTokens: 2.5,
  priceOutPerMTokens: 10,
  fallbackModelId: 3,
  createdAt: "",
  updatedAt: "",
} as ModelRecord;

const fallbackOptions = [
  {
    id: 3,
    providerId: 1,
    modelId: "deepseek-chat",
    enabled: true,
    type: "llm",
    createdAt: "",
    updatedAt: "",
  } as ModelRecord,
  {
    id: 4,
    providerId: 1,
    modelId: "kimi-k2",
    enabled: true,
    type: "llm",
    createdAt: "",
    updatedAt: "",
  } as ModelRecord,
];

describe("ModelDialog 能力矩阵/价格/备用模型（批5）", () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
    create.mockResolvedValue({});
    update.mockResolvedValue({});
  });

  it("新建：勾选 vision/填价格 → create 带 capabilities 与单价", async () => {
    renderDialog();
    // 能力开关（vision）：aria-label 定位
    fireEvent.click(
      screen.getByRole("switch", { name: /model\.vision|视觉输入/ }),
    );
    // 价格输入（按 label）
    fireEvent.change(screen.getByLabelText(/model\.priceIn|输入单价/), {
      target: { value: "0.27" },
    });
    fireEvent.change(screen.getByLabelText(/model\.priceOut|输出单价/), {
      target: { value: "1.1" },
    });
    fillModelId("deepseek-chat");
    fireEvent.click(screen.getByRole("button", { name: /确定|confirm/ }));
    await waitFor(() => {
      expect(create).toHaveBeenCalledTimes(1);
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: "deepseek-chat",
        type: "llm",
        capabilities: { vision: true, tools: false },
        priceInPerMTokens: 0.27,
        priceOutPerMTokens: 1.1,
      }),
    );
  });

  it("编辑态回显能力/价格/备用；全清提交 null 差量", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ModelDialog
          open
          onOpenChange={() => {}}
          providerId={1}
          editing={editingLlm}
          fallbackOptions={fallbackOptions}
        />
      </QueryClientProvider>,
    );
    // 回显：vision 开、价格、备选下拉显示 deepseek-chat
    expect(
      screen.getByRole("switch", { name: /model\.vision|视觉输入/ }),
    ).toBeTruthy();
    expect(screen.getByLabelText(/model\.priceIn|输入单价/)).toHaveProperty(
      "value",
      "2.5",
    );
    // 清空：vision 取消勾选 + 价格清空 + 备选切「无」
    fireEvent.click(
      screen.getByRole("switch", { name: /model\.vision|视觉输入/ }),
    );
    fireEvent.change(screen.getByLabelText(/model\.priceIn|输入单价/), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByLabelText(/model\.priceOut|输出单价/), {
      target: { value: "" },
    });
    const trigger = screen.getByRole("combobox", {
      name: /model\.fallbackModel|备用模型/,
    }) as HTMLElement;
    await selectOption(trigger, /model\.fallbackNone|不启用/);
    fireEvent.click(screen.getByRole("button", { name: /确定|confirm/ }));
    await waitFor(() => {
      expect(update).toHaveBeenCalledTimes(1);
    });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 5,
        capabilities: null,
        priceInPerMTokens: null,
        priceOutPerMTokens: null,
        fallbackModelId: null,
      }),
    );
  });

  it("备用模型选择提交 fallbackModelId", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ModelDialog
          open
          onOpenChange={() => {}}
          providerId={1}
          fallbackOptions={fallbackOptions}
        />
      </QueryClientProvider>,
    );
    const trigger = screen.getByRole("combobox", {
      name: /model\.fallbackModel|备用模型/,
    }) as HTMLElement;
    await selectOption(trigger, /kimi-k2/);
    fillModelId("main-model");
    fireEvent.click(screen.getByRole("button", { name: /确定|confirm/ }));
    await waitFor(() => {
      expect(create).toHaveBeenCalledTimes(1);
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: "main-model",
        fallbackModelId: 4,
      }),
    );
  });

  it("非 llm 态不渲染能力/价格/备选（embedding 无对话面）", () => {
    renderDialog(editingEmbedding);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.queryByLabelText(/model\.priceIn|输入单价/)).toBeNull();
    expect(
      screen.queryByRole("combobox", { name: /model\.fallbackModel|备用模型/ }),
    ).toBeNull();
  });
});

describe("ModelDialog 输出上限一栏（输出长度上限设计 §5.8）", () => {
  const editingLlm = (over: Partial<ModelRecord>): ModelRecord =>
    ({
      id: 5,
      providerId: 1,
      modelId: "m-5",
      enabled: true,
      type: "llm",
      createdAt: "",
      updatedAt: "",
      ...over,
    }) as ModelRecord;
  const outputLimitHint = /留空时用服务商的默认上限|model\.outputLimitHint/;
  beforeEach(() => {
    vi.clearAllMocks();
    create.mockResolvedValue({});
    update.mockResolvedValue({});
  });
  afterEach(cleanup);

  it("新建模型：输出一栏预填 65536、上下文窗口一栏为空且占位文案在场；两栏下方有说明文字", () => {
    renderDialog();
    expect(outputLimitInput().value).toBe("65536");
    // 上下文窗口不预填（清欠批 4 补充修复 CW1）：模型显式值优先于内置目录，
    // 预填 128K 会盖掉目录 / 服务商默认的真实窗口——留空才走
    // 内置目录 → 服务商默认 → 128K
    const contextInput = contextWindowInput();
    expect(contextInput.value).toBe("");
    // 占位文案经 i18n：先钉文案真被解析出来（键在场），相等断言才不是空对空
    const placeholder = i18n.t("ai:model.inputLimitPlaceholder");
    expect(placeholder).not.toMatch(/inputLimitPlaceholder/);
    expect(contextInput.placeholder).toBe(placeholder);
    expect(screen.getByText(outputLimitHint)).toBeTruthy();
  });

  it("新建后只填模型 ID 保存：create 不带 contextWindow（undefined）、maxTokens 预填 65536 照存", async () => {
    // id 保留：claude-fable-5-2 在内置目录里、窗口 100 万，65536 不构成
    // 「输出 ≥ 生效窗口」——输入留空的新校验（修复轮 F-11）不拦
    renderDialog();
    fillModelId("claude-fable-5-2");
    fireEvent.click(screen.getByRole("button", { name: /确定|confirm/ }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: "claude-fable-5-2",
        contextWindow: undefined,
        maxTokens: 65536,
      }),
    );
  });

  it("编辑已有窗口（200000）的行只改模型 ID 保存：update 不带 contextWindow（undefined = 不清掉）", async () => {
    renderDialog(editingLlm({ contextWindow: 200000 }));
    expect(contextWindowInput().value).toBe("200000");
    fillModelId("m-5-renamed");
    fireEvent.click(screen.getByRole("button", { name: /确定|confirm/ }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 5,
        modelId: "m-5-renamed",
        contextWindow: undefined,
      }),
    );
  });

  it("编辑没设输出上限的模型：一栏为空；只改模型 ID 保存不写入默认值（Review Focus 4）", async () => {
    renderDialog(editingLlm({}));
    expect(outputLimitInput().value).toBe("");
    fillModelId("m-5-renamed");
    fireEvent.click(screen.getByRole("button", { name: /确定|confirm/ }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 5,
        modelId: "m-5-renamed",
        maxTokens: undefined,
        contextWindow: undefined,
      }),
    );
  });

  it("编辑没设上下文窗口的模型：上下文一栏为空（不预填 131072）；已有窗口的照常回显", () => {
    renderDialog(editingLlm({}));
    expect(contextWindowInput().value).toBe("");
    cleanup();
    renderDialog(editingLlm({ contextWindow: 200000 }));
    expect(contextWindowInput().value).toBe("200000");
  });

  it("非 LLM 类型不出说明文字（说明跟两栏一起只在 llm 态出）", () => {
    renderDialog(editingLlm({ type: "embedding" }));
    expect(screen.queryByText(outputLimitHint)).toBeNull();
    expect(screen.queryByText("输出")).toBeNull();
    expect(screen.queryByText("输入")).toBeNull();
  });

  it("已有上限的模型把一栏清空保存：传 null 真正清掉（Review Focus 4）", async () => {
    renderDialog(editingLlm({ maxTokens: 4096 }));
    expect(outputLimitInput().value).toBe("4096");
    fireEvent.change(outputLimitInput(), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /确定|confirm/ }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5, maxTokens: null }),
    );
  });
});

// ---------- 清欠批 4 补充修复的修复轮 F-11：输入留空时按生效窗口校验输出上限 ----------
// 背景：CW1（新建不预填上下文窗口）× F-3（输出仍预填 65536）——窗口留空时
// 运行时按 内置目录 → 服务商默认 → 128K 取生效窗口，取到的值不大于输出
// 上限时扣掉输出预留后输入预算只剩 1、历史被截到只剩最后一条。表单在保存
// 处按同一个生效窗口拦（不钳制运行时、不改预填）。

describe("ModelDialog 输入留空时按生效窗口校验输出上限（修复轮 F-11）", () => {
  // 真实 i18n（jsdom 恒 zh-CN）：先钉文案真被解析出来，相等断言才不是空对空
  const resolvedMessage = i18n.t("ai:model.exceedsContextResolved");
  const explicitMessage = i18n.t("ai:model.exceedsContext");
  const confirmButton = () =>
    screen.getByRole("button", { name: /确定|confirm/ });
  const editingQwenMax = {
    id: 21,
    providerId: 1,
    modelId: "qwen-max",
    enabled: true,
    type: "llm",
    createdAt: "",
    updatedAt: "",
  } as ModelRecord;

  beforeEach(() => {
    vi.clearAllMocks();
    create.mockResolvedValue({});
    update.mockResolvedValue({});
  });
  afterEach(cleanup);

  it("内置目录窗口不足（qwen-max 32K）+ 输入留空 + 输出 65536：不创建，toast 与输出栏提示同出按生效窗口算的那句", () => {
    expect(resolvedMessage).not.toMatch(/exceedsContextResolved/);
    renderDialog();
    // 空表单不报（模型 id 为空时不比）
    expect(screen.queryByText(resolvedMessage)).toBeNull();
    fillModelId("qwen-max");
    expect(contextWindowInput().value).toBe("");
    expect(outputLimitInput().value).toBe("65536");
    // 字段下方的 hint 即时出现 + 输入框红框
    expect(screen.getByText(resolvedMessage)).toBeTruthy();
    expect(outputLimitInput().getAttribute("aria-invalid")).toBe("true");
    fireEvent.click(confirmButton());
    expect(create).not.toHaveBeenCalled();
    // 提交时的 toast 与 hint 同一句；既有那句（两栏都有值）不出
    expect(toast.error).toHaveBeenCalledWith(resolvedMessage);
    expect(toast.error).not.toHaveBeenCalledWith(explicitMessage);
  });

  it("同上把输出改成 8192（小于生效窗口）：可保存，create 带 contextWindow undefined、maxTokens 8192", async () => {
    renderDialog();
    fillModelId("qwen-max");
    fireEvent.change(outputLimitInput(), { target: { value: "8192" } });
    expect(screen.queryByText(resolvedMessage)).toBeNull();
    fireEvent.click(confirmButton());
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: "qwen-max",
        contextWindow: undefined,
        maxTokens: 8192,
      }),
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("目录外的 id（生效 128K）+ 不传服务商默认窗口 + 输出 65536：可保存", async () => {
    renderDialog();
    fillModelId("my-custom-model");
    expect(screen.queryByText(resolvedMessage)).toBeNull();
    fireEvent.click(confirmButton());
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: "my-custom-model",
        contextWindow: undefined,
        maxTokens: 65536,
      }),
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("服务商默认窗口 32768 + 目录外 id + 输出 65536：被拦", () => {
    renderDialog(undefined, 32768);
    fillModelId("my-custom-model");
    expect(screen.getByText(resolvedMessage)).toBeTruthy();
    fireEvent.click(confirmButton());
    expect(create).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(resolvedMessage);
  });

  it("服务商默认窗口 32768 + 目录外 id + 输出 8192：可保存", async () => {
    renderDialog(undefined, 32768);
    fillModelId("my-custom-model");
    fireEvent.change(outputLimitInput(), { target: { value: "8192" } });
    fireEvent.click(confirmButton());
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: "my-custom-model",
        contextWindow: undefined,
        maxTokens: 8192,
      }),
    );
  });

  it("目录先于服务商默认（同运行时次序）：服务商默认给 200000 也救不回目录里的 qwen-max 32K", () => {
    renderDialog(undefined, 200000);
    fillModelId("qwen-max");
    expect(screen.getByText(resolvedMessage)).toBeTruthy();
    fireEvent.click(confirmButton());
    expect(create).not.toHaveBeenCalled();
  });

  it("显式窗口优先：qwen-max + 手填输入 131072 + 输出 65536：可保存（既有「两栏都有值」的校验不触发）", async () => {
    renderDialog();
    fillModelId("qwen-max");
    expect(screen.getByText(resolvedMessage)).toBeTruthy();
    fireEvent.change(contextWindowInput(), { target: { value: "131072" } });
    // 手填后新校验让位，既有校验 65536 < 131072 也不触发
    expect(screen.queryByText(resolvedMessage)).toBeNull();
    expect(screen.queryByText(explicitMessage)).toBeNull();
    fireEvent.click(confirmButton());
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        modelId: "qwen-max",
        contextWindow: 131072,
        maxTokens: 65536,
      }),
    );
  });

  it("两栏都有值且输出 ≥ 输入：仍走既有那句（exceedsContext），不出新文案", () => {
    renderDialog();
    fillModelId("qwen-max");
    fireEvent.change(contextWindowInput(), { target: { value: "32768" } });
    expect(screen.getByText(explicitMessage)).toBeTruthy();
    expect(screen.queryByText(resolvedMessage)).toBeNull();
    fireEvent.click(confirmButton());
    expect(create).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(explicitMessage);
    expect(toast.error).not.toHaveBeenCalledWith(resolvedMessage);
  });

  it("编辑态：qwen-max 行（窗口与输出都没设，回显为空）只改显示名：可保存，update 不带 contextWindow / maxTokens", async () => {
    renderDialog(editingQwenMax);
    expect(contextWindowInput().value).toBe("");
    expect(outputLimitInput().value).toBe("");
    expect(screen.queryByText(resolvedMessage)).toBeNull();
    fireEvent.change(displayNameInput(), { target: { value: "通义千问 Max" } });
    fireEvent.click(confirmButton());
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 21,
        modelId: "qwen-max",
        name: "通义千问 Max",
        maxTokens: undefined,
        contextWindow: undefined,
      }),
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("非 llm 类型不比这条新校验（两栏只在 llm 态可见可改）", async () => {
    renderDialog();
    const trigger = screen.getByRole("combobox", {
      name: /model\.type|类型/,
    }) as HTMLElement;
    await selectOption(trigger, /model\.type\.embedding|向量/);
    fillModelId("qwen-max");
    fireEvent.click(confirmButton());
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ modelId: "qwen-max", type: "embedding" }),
    );
    expect(toast.error).not.toHaveBeenCalled();
  });
});
