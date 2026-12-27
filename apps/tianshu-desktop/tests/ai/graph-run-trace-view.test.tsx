// tests/ai/graph-run-trace-view.test.tsx
// @vitest-environment jsdom
/**
 * 节点轨迹时间线(Task 14,spec §4 三层下钻第二层):三条目状态类名
 * (success=text-primary/failed=text-destructive/skipped=muted)、failed
 * 行点击展开 error.code/message 与 toolCalls 摘要(ok=false 标红)、
 * success 行点击展开输出预览(outputPreview)、skipped 行无展开、
 * parseTrace 容错。i18n mock t 直返 key(先例 graph-editor-view.test.tsx)。
 * imageGen 可视化(Task 7):outputImage 有值 → MessageImage chip（点开 lightbox 大图）替代
 * 路径文本 pre(@/lib/ipc mock + QueryClientProvider 包装,先例
 * message-image.test.tsx;仓库未装 user-event/jest-dom,点击走
 * fireEvent、断言走 toBeNull/getAttribute。react-i18next 改 partial
 * mock(MessageImage→dialog→utils 链拉 @/i18n 需 initReactI18next)。
 * 行展开下钻全文(去会话化 2026-10-28):TraceRow 起 useQuery——所有渲染
 * 须包 QueryClientProvider(renderView 助手);runNodes 按 invoke 通道名
 * 分流 mock;runId 在场即拉/老 run 回落预览/无 runId 纯预览三态钉住
 * (C3-b 起 runId 在场即拉;C2 批 Task 3 全轮行放开——每完成态 occurrence
 * 按 (nodeId,round) 命中自己的轮次行独立钻取,×N 徽标=同 nodeId 行数)。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

vi.mock("react-i18next", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-i18next")>();
  return {
    ...actual,
    useTranslation: () => ({ t: (key: string) => key }),
  };
});

vi.mock("@/lib/ipc", () => ({
  invoke: vi.fn(async () => "data:image/png;base64,AAA"),
}));
// 决议失败的提示要断言文案（挂起审批一组的 mapResumeError 用例）
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { toast } from "sonner";
import GraphRunTraceView, {
  parseTrace,
  type TraceEntry,
} from "@/domains/ai/orchestration/components/GraphRunTraceView";
import { invoke } from "@/lib/ipc";
import zhChat from "../../src-react/i18n/locales/zh-CN/chat.json";
import enChat from "../../src-react/i18n/locales/en-US/chat.json";

afterEach(cleanup);

/** useQuery 已进 TraceRow（runNodes 下钻）：所有渲染须包 QueryClient */
function renderView(ui: ReactElement) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

const entries: TraceEntry[] = [
  {
    id: "collect",
    name: "收集",
    status: "success",
    startedAt: "2026-10-03T08:00:00.000Z",
    durationMs: 800,
    tokens: { promptTokens: 10, completionTokens: 5 },
    outputPreview: "上游节点输出预览文本",
  },
  {
    id: "report",
    name: "成文",
    status: "failed",
    startedAt: "2026-10-03T08:00:01.000Z",
    durationMs: 1200,
    error: {
      code: "model_missing",
      message: "模型缺失",
      toolName: "web_search",
    },
    toolCalls: [
      { name: "web_search", ok: false, durationMs: 300 },
      { name: "file_read", ok: true, durationMs: 100 },
    ],
  },
  {
    id: "notify",
    name: "通知",
    status: "skipped",
    startedAt: "2026-10-03T08:00:02.000Z",
    durationMs: 0,
  },
];

describe("GraphRunTraceView", () => {
  it("三条目状态类：success=text-primary/failed=text-destructive/skipped=text-muted-foreground", () => {
    renderView(<GraphRunTraceView trace={entries} />);
    expect(screen.getByText("收集").className).toContain("text-primary");
    expect(screen.getByText("成文").className).toContain("text-destructive");
    expect(screen.getByText("通知").className).toContain(
      "text-muted-foreground",
    );
  });

  it("failed 行点击展开 error.code(+toolName)/message 与 toolCalls 摘要(ok=false 标红)", () => {
    renderView(<GraphRunTraceView trace={entries} />);
    expect(screen.queryByText(/model_missing/)).toBeNull();
    fireEvent.click(screen.getByText("成文"));
    // code 行拼接 toolName 定位
    expect(screen.getByText("model_missing · web_search")).toBeTruthy();
    expect(screen.getByText("模型缺失")).toBeTruthy();
    expect(screen.getByText("chat:orchestration.trace.toolCalls")).toBeTruthy();
    expect(screen.getByText("web_search · 300ms").className).toContain(
      "text-destructive",
    );
    expect(screen.getByText("file_read · 100ms").className).toContain(
      "text-muted-foreground",
    );
  });

  it("failed 行展开显示 error.detail（长 stderr/响应体/堆栈全貌，与 message 200 字摘要并存）", () => {
    const withDetail: TraceEntry[] = [
      {
        ...entries[1],
        error: {
          ...entries[1].error!,
          detail:
            'Traceback (most recent call last):\n  File "app.py", line 42\nZeroDivisionError: division by zero',
        },
      },
    ];
    renderView(<GraphRunTraceView trace={withDetail} />);
    fireEvent.click(screen.getByText("成文"));
    expect(
      screen.getByText("chat:orchestration.trace.errorDetail"),
    ).toBeTruthy();
    expect(
      screen.getByText(/Traceback \(most recent call last\)/),
    ).toBeTruthy();
    expect(screen.getByText(/ZeroDivisionError/)).toBeTruthy();
  });

  it("success 行点击展开输出预览；skipped 行不可展开", () => {
    renderView(<GraphRunTraceView trace={entries} />);
    expect(screen.queryByText("上游节点输出预览文本")).toBeNull();
    fireEvent.click(screen.getByText("收集"));
    expect(screen.getByText("chat:orchestration.trace.output")).toBeTruthy();
    expect(screen.getByText("上游节点输出预览文本")).toBeTruthy();
    // skipped 无输出/错误详情：行不带展开光标，点击无展开区
    const skippedRow = screen.getByText("通知").closest("li");
    expect(skippedRow?.className).not.toContain("cursor-pointer");
    fireEvent.click(screen.getByText("通知"));
    expect(screen.getAllByText("chat:orchestration.trace.output")).toHaveLength(
      1,
    );
  });

  it("展开后点击详情区文本（复制意图）不冒泡触发收起——详情保持展开", () => {
    renderView(<GraphRunTraceView trace={entries} />);
    fireEvent.click(screen.getByText("收集"));
    expect(screen.getByText("上游节点输出预览文本")).toBeTruthy();
    // 点击详情内文本：冒泡到行 onToggle 会收起（缺陷），须保持展开
    fireEvent.click(screen.getByText("上游节点输出预览文本"));
    expect(screen.getByText("上游节点输出预览文本")).toBeTruthy();
    expect(screen.getByText("chat:orchestration.trace.output")).toBeTruthy();
  });

  it("outputImage 存在 → 渲染缩略图且不显示路径文本 pre", async () => {
    const trace: TraceEntry[] = [
      {
        id: "gen",
        name: "生图",
        status: "success",
        startedAt: "2026-10-23T00:00:00Z",
        durationMs: 1000,
        outputPreview: "/abs/path/image-1.png",
        outputImage: "workflow-assets/image-1.png",
      },
    ];
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={qc}>
        <GraphRunTraceView trace={trace} />
      </QueryClientProvider>,
    );
    // 展开行（MessageImage 现为 chip+lightbox 形态：行展开渲染文件名
    // chip，点 chip 进 lightbox 才拉 dataUrl 展大图——2026-10-24 改版）
    fireEvent.click(screen.getByText("生图"));
    fireEvent.click(screen.getByRole("button", { name: /image-1\.png/ }));
    const img = await screen.findByRole("img");
    expect(img.getAttribute("src")).toBe("data:image/png;base64,AAA");
    // 有图时不再显示路径文本块
    expect(screen.queryByText("/abs/path/image-1.png")).toBeNull();
  });

  it("notifySkipped 在场：展开显示通知未送达标注与原因（无头端降级可见）", () => {
    const trace: TraceEntry[] = [
      {
        id: "notify",
        name: "通知",
        status: "success",
        startedAt: "2026-11-05T08:00:00.000Z",
        durationMs: 10,
        outputPreview: "任务完成",
        notifySkipped: "no_channel",
      },
    ];
    renderView(<GraphRunTraceView trace={trace} />);
    fireEvent.click(screen.getByText("通知"));
    expect(
      screen.getByText("chat:orchestration.trace.notifySkipped"),
    ).toBeTruthy();
    expect(
      screen.getByText("chat:orchestration.trace.notifySkippedNoChannel"),
    ).toBeTruthy();
    // send_failed 原因分支
    const failedSend: TraceEntry[] = [
      { ...trace[0], notifySkipped: "send_failed" },
    ];
    cleanup();
    renderView(<GraphRunTraceView trace={failedSend} />);
    fireEvent.click(screen.getByText("通知"));
    expect(
      screen.getByText("chat:orchestration.trace.notifySkippedSendFailed"),
    ).toBeTruthy();
  });

  it("空轨迹显示空态文案", () => {
    renderView(<GraphRunTraceView trace={[]} />);
    expect(screen.getByText("chat:orchestration.trace.empty")).toBeTruthy();
  });

  // —— 行展开下钻全文（去会话化 2026-10-28，runNodes 拉取）——

  /** graphRunNode 行样例（Task 1 表结构，nodeId 命中首条目 collect；
   * round 为 C3-b 环图轮次——缺省 1 即单轮） */
  const nodeRow = {
    id: 21,
    runId: 9,
    nodeId: "collect",
    round: 1,
    nodeName: "收集",
    status: "success",
    input: "完整输入全文……",
    output: "完整输出全文……",
    errorJson: null,
    toolCallsJson: null,
    promptTokens: 10,
    completionTokens: 5,
    durationMs: 800,
    startedAt: "2026-10-28T00:00:00.000Z",
    outputImage: null,
    errorOutput: null,
    fallbackJson: null,
  };

  it("runId 在场：渲染即拉节点行（C3-b 徽标数据面）；展开命中节点行 → 输入块+完整输出（标签切 outputFull，预览被覆盖）", async () => {
    // invoke mock 为文件级共享：先清调用史，只断言本用例行为
    vi.mocked(invoke).mockClear();
    vi.mocked(invoke).mockImplementation(async (channel: string) =>
      channel === "orchestration:runNodes"
        ? [nodeRow]
        : "data:image/png;base64,AAA",
    );
    renderView(<GraphRunTraceView trace={entries} runId={9} />);
    // C3-b 起 runId 在场即拉（折叠态行头也要显 ×N 轮次徽标，不再等展开；
    // 同 run 各行共用 queryKey 缓存，全程一次 invoke）
    expect(
      await vi.waitFor(() => {
        if (vi.mocked(invoke).mock.calls.length === 0) {
          throw new Error("runNodes 未发起");
        }
      }),
    ).toBeUndefined();
    // 单轮节点（round 1）无 ×N 徽标
    expect(screen.queryByText("×1")).toBeNull();
    fireEvent.click(screen.getByText("收集"));
    expect(await screen.findByText("完整输出全文……")).toBeTruthy();
    expect(
      screen.getByText("chat:orchestration.trace.outputFull"),
    ).toBeTruthy();
    expect(screen.getByText("chat:orchestration.trace.input")).toBeTruthy();
    expect(screen.getByText("完整输入全文……")).toBeTruthy();
    // 全文在场时预览文本与预览标签均不出现
    expect(screen.queryByText("上游节点输出预览文本")).toBeNull();
    expect(screen.queryByText("chat:orchestration.trace.output")).toBeNull();
  });

  it("runId 在场但节点行不命中（老 run 无节点行）→ 回落 outputPreview 预览", async () => {
    vi.mocked(invoke).mockResolvedValue([]);
    renderView(<GraphRunTraceView trace={entries} runId={9} />);
    fireEvent.click(screen.getByText("收集"));
    expect(await screen.findByText("上游节点输出预览文本")).toBeTruthy();
    expect(screen.getByText("chat:orchestration.trace.output")).toBeTruthy();
    expect(screen.queryByText("chat:orchestration.trace.input")).toBeNull();
  });

  // —— 每轮独立钻取（C2 批 Task 3：runNodes 全轮行放开）——

  /** loop 三次执行的 trace 条目（同 id 多 occurrence——环图重入） */
  const loopTrace: TraceEntry[] = [1, 2, 3].map((n) => ({
    id: "loop",
    name: "循环",
    status: "success",
    startedAt: `2026-11-29T08:00:0${n}.000Z`,
    durationMs: 100 * n,
    outputPreview: `第${n}轮预览`,
  }));
  const loopRow = (round: number, output: string) => ({
    ...nodeRow,
    id: 40 + round,
    nodeId: "loop",
    round,
    output,
  });

  it("每轮独立钻取：round 1/2/3 各自展开自己的全文行（早轮不再黑箱）；×3 徽标=轮数提示折叠态即显", async () => {
    vi.mocked(invoke).mockClear();
    vi.mocked(invoke).mockImplementation(async (channel: string) =>
      channel === "orchestration:runNodes"
        ? [loopRow(1, "go"), loopRow(2, "again"), loopRow(3, "stop")]
        : "data:image/png;base64,AAA",
    );
    renderView(<GraphRunTraceView trace={loopTrace} runId={9} />);
    // ×N 徽标=同 nodeId 行数（轮数提示）：三个 occurrence 行头折叠态即显
    expect(await screen.findAllByText("×3")).toHaveLength(3);
    const names = await screen.findAllByText("循环");
    // occurrence 1 → round 1 全文 + 轮次标签，预览被覆盖
    fireEvent.click(names[0]!);
    expect(await screen.findByText("go")).toBeTruthy();
    expect(
      screen.getByText("chat:orchestration.trace.roundLabel"),
    ).toBeTruthy();
    expect(screen.queryByText("第1轮预览")).toBeNull();
    expect(screen.queryByText("chat:orchestration.trace.output")).toBeNull();
    // occurrence 2 → round 2 全文（round 1 不冒充）
    fireEvent.click(names[0]!);
    fireEvent.click(names[1]!);
    expect(await screen.findByText("again")).toBeTruthy();
    expect(screen.queryByText("go")).toBeNull();
    // occurrence 3 → round 3 全文
    fireEvent.click(names[1]!);
    fireEvent.click(names[2]!);
    expect(await screen.findByText("stop")).toBeTruthy();
    expect(screen.queryByText("again")).toBeNull();
  });

  it("老 run（单轮行）钻取不劣化：单行仅末次 occurrence 命中全文，早期轮回落预览（不冒充末轮全文）；单行无轮数徽标", async () => {
    vi.mocked(invoke).mockClear();
    vi.mocked(invoke).mockImplementation(async (channel: string) =>
      channel === "orchestration:runNodes"
        ? [loopRow(1, "末轮全文")]
        : "data:image/png;base64,AAA",
    );
    renderView(<GraphRunTraceView trace={loopTrace} runId={9} />);
    // 单行 → 行数=1 → 无 ×N 徽标（与旧展示一致）
    expect(await screen.findAllByText("循环")).toHaveLength(3);
    expect(screen.queryByText("×1")).toBeNull();
    const names = screen.getAllByText("循环");
    // occurrence 1：无自己轮次行 → 回落预览（不冒充单行全文）
    fireEvent.click(names[0]!);
    expect(await screen.findByText("第1轮预览")).toBeTruthy();
    expect(screen.getByText("chat:orchestration.trace.output")).toBeTruthy();
    expect(screen.queryByText("末轮全文")).toBeNull();
    expect(
      screen.queryByText("chat:orchestration.trace.outputFull"),
    ).toBeNull();
    fireEvent.click(names[0]!);
    // occurrence 2：同样回落预览
    fireEvent.click(names[1]!);
    expect(await screen.findByText("第2轮预览")).toBeTruthy();
    expect(screen.queryByText("末轮全文")).toBeNull();
    fireEvent.click(names[1]!);
    // occurrence 3（末次）：旧行为逐字节一致——单行全文命中（标签 outputFull）
    fireEvent.click(names[2]!);
    expect(await screen.findByText("末轮全文")).toBeTruthy();
    expect(
      screen.getByText("chat:orchestration.trace.outputFull"),
    ).toBeTruthy();
  });

  it("不传 runId（单节点测试等即席）→ 展开纯预览，不发起 runNodes 查询", () => {
    vi.mocked(invoke).mockClear();
    renderView(<GraphRunTraceView trace={entries} />);
    fireEvent.click(screen.getByText("收集"));
    expect(screen.getByText("上游节点输出预览文本")).toBeTruthy();
    expect(
      vi.mocked(invoke).mock.calls.map((call) => call[0] as string),
    ).not.toContain("orchestration:runNodes");
  });
});

// —— 节点内 agent 步骤展开（C2 批 Task 5：steps 步骤列表按轮分组）——

/** 2 轮 3 工具 steps fixture（wire 形状 = GraphNodeStepRecord）：
 * 轮1 = llm + web_search(ok)；轮2 = llm + web_search(fail) + file_read(ok) */
const stepFixture = [
  {
    kind: "llm",
    nodeRound: 1,
    modelId: 7,
    modelName: "DeepSeek",
    promptTokens: 30,
    completionTokens: 12,
    durationMs: 1200,
  },
  {
    kind: "tool",
    nodeRound: 1,
    toolName: "web_search",
    ok: true,
    durationMs: 120,
  },
  {
    kind: "llm",
    nodeRound: 2,
    modelId: 7,
    modelName: "DeepSeek",
    promptTokens: 60,
    completionTokens: 20,
    durationMs: 1500,
  },
  {
    kind: "tool",
    nodeRound: 2,
    toolName: "web_search",
    ok: false,
    durationMs: 300,
  },
  {
    kind: "tool",
    nodeRound: 2,
    toolName: "file_read",
    ok: true,
    durationMs: 100,
  },
];
const stepRowBase = {
  id: 21,
  runId: 9,
  nodeId: "collect",
  round: 1,
  nodeName: "收集",
  status: "success",
  input: "完整输入全文……",
  output: "完整输出全文……",
  errorJson: null,
  toolCallsJson: null,
  promptTokens: 10,
  completionTokens: 5,
  durationMs: 800,
  startedAt: "2026-10-28T00:00:00.000Z",
  outputImage: null,
  errorOutput: null,
  fallbackJson: null,
};
const stepNodeRow = {
  ...stepRowBase,
  steps: stepFixture,
};

describe("GraphRunTraceView 节点内 agent 步骤展开（C2 批 Task 5）", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockClear();
    vi.mocked(invoke).mockImplementation(async (channel: string) =>
      channel === "orchestration:runNodes"
        ? [stepNodeRow]
        : "data:image/png;base64,AAA",
    );
  });

  it("①步骤列表渲染：2 轮 3 工具展开区 5 步（2 llm + 3 tool）按轮分组（轮标签 ×2）、各步字段渲染", async () => {
    renderView(<GraphRunTraceView trace={entries} runId={9} />);
    fireEvent.click(screen.getByText("收集"));
    // 步骤区头 + 两轮分组标签（多轮按轮分组）
    expect(
      await screen.findByText("chat:orchestration.trace.agentSteps"),
    ).toBeTruthy();
    expect(
      screen.getAllByText("chat:orchestration.trace.stepRoundLabel"),
    ).toHaveLength(2);
    // llm 步 ×2：模型名 + tokens key（t mock 直返 key）——tokens 计 3 处
    // =2 llm 步 + 行头 entry.tokens 徽标（fixture collect 带 tokens）
    expect(screen.getAllByText("DeepSeek")).toHaveLength(2);
    expect(screen.getAllByText("chat:automation.runs.tokens")).toHaveLength(3);
    // tool 步：web_search r1/r2 各一条、file_read 一条；耗时字段渲染
    expect(screen.getAllByText("web_search")).toHaveLength(2);
    expect(screen.getByText("file_read")).toBeTruthy();
    expect(screen.getByText("120ms")).toBeTruthy();
    expect(screen.getByText("300ms")).toBeTruthy();
    expect(screen.getByText("100ms")).toBeTruthy();
    // llm 步耗时 ≥1s 走 formatDuration 秒档（1200ms→1.2s / 1500ms→1.5s）；
    // 1.2s 计 2 处 = llm 步 + fixture 条目「成文」行头耗时（1200）
    expect(screen.getAllByText("1.2s")).toHaveLength(2);
    expect(screen.getByText("1.5s")).toBeTruthy();
  });

  it("②ok 状态点主题色：失败工具步行 text-destructive（成功步 muted），与 toolCalls 摘要标红先例对齐", async () => {
    renderView(<GraphRunTraceView trace={entries} runId={9} />);
    fireEvent.click(screen.getByText("收集"));
    await screen.findByText("file_read");
    const webRows = screen
      .getAllByText("web_search")
      .map((el) => el.closest("p"));
    // r1 ok=true muted / r2 ok=false destructive——同名两步状态可区分
    expect(webRows.some((p) => p?.className.includes("text-destructive"))).toBe(
      true,
    );
    expect(
      webRows.some((p) => p?.className.includes("text-muted-foreground")),
    ).toBe(true);
    // 状态点：失败步点 bg-destructive、成功步点 bg-primary（DOT_CLASSES 先例）
    // （点为 p 内第一个 span 子元素）
    const failDot = webRows
      .find((p) => p?.className.includes("text-destructive"))
      ?.querySelector("span");
    expect(failDot?.className).toContain("bg-destructive");
    const okDot = webRows
      .find((p) => p?.className.includes("text-muted-foreground"))
      ?.querySelector("span");
    expect(okDot?.className).toContain("bg-primary");
  });

  it("③单轮节点（steps 全同轮）不显轮分组标签（平铺无轮头噪音）；无事件节点展开区零步骤列表零报错", async () => {
    // 单轮：全 steps nodeRound=1 → 无 stepRoundLabel
    vi.mocked(invoke).mockImplementation(async (channel: string) =>
      channel === "orchestration:runNodes"
        ? [{ ...stepRowBase, steps: [stepFixture[0], stepFixture[1]] }]
        : "data:image/png;base64,AAA",
    );
    renderView(<GraphRunTraceView trace={entries} runId={9} />);
    fireEvent.click(screen.getByText("收集"));
    await screen.findByText("DeepSeek");
    expect(
      screen.getByText("chat:orchestration.trace.agentSteps"),
    ).toBeTruthy();
    expect(
      screen.queryByText("chat:orchestration.trace.stepRoundLabel"),
    ).toBeNull();
    // 老 run（无 steps 字段）：展开区不渲染步骤列表、零报错（回落纯预览）
    cleanup();
    vi.mocked(invoke).mockImplementation(async (channel: string) =>
      channel === "orchestration:runNodes"
        ? [stepRowBase]
        : "data:image/png;base64,AAA",
    );
    renderView(<GraphRunTraceView trace={entries} runId={9} />);
    fireEvent.click(screen.getByText("收集"));
    expect(await screen.findByText("完整输出全文……")).toBeTruthy();
    expect(
      screen.queryByText("chat:orchestration.trace.agentSteps"),
    ).toBeNull();
  });

  it("④i18n 双语：zh-CN/en-US chat.json 均定义 agentSteps/stepRoundLabel（含 {{round}} 插值）", () => {
    const zhTrace = (
      zhChat as { orchestration: { trace: Record<string, unknown> } }
    ).orchestration.trace;
    const enTrace = (
      enChat as { orchestration: { trace: Record<string, unknown> } }
    ).orchestration.trace;
    expect(typeof zhTrace.agentSteps).toBe("string");
    expect(typeof enTrace.agentSteps).toBe("string");
    expect(String(zhTrace.stepRoundLabel)).toContain("{{round}}");
    expect(String(enTrace.stepRoundLabel)).toContain("{{round}}");
  });
});

describe("GraphRunTraceView 挂起审批（A1 批 Task 4）", () => {
  const interruptedEntry: TraceEntry = {
    id: "gate",
    name: "审批",
    status: "interrupted",
    startedAt: "2026-11-26T00:00:00.000Z",
    durationMs: 0,
    interrupt: { nodeId: "gate", summary: "是否发布 周报草稿？" },
  };

  it("挂起条目：等待审批标注 + 主题色类；无 runId 不渲染决议按钮（即席场景）", () => {
    vi.mocked(invoke).mockClear();
    renderView(<GraphRunTraceView trace={[interruptedEntry]} />);
    expect(
      screen.getByText("chat:orchestration.trace.awaitApproval"),
    ).toBeTruthy();
    expect(screen.getByText("审批").className).toContain("text-primary-active");
    expect(
      screen.queryByRole("button", {
        name: "chat:orchestration.trace.approve",
      }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "chat:orchestration.trace.reject" }),
    ).toBeNull();
  });

  it("展开挂起条目：显示挂起说明（interrupt.summary 已模板渲染）", () => {
    renderView(<GraphRunTraceView trace={[interruptedEntry]} />);
    fireEvent.click(screen.getByText("审批"));
    expect(screen.getByText("是否发布 周报草稿？")).toBeTruthy();
  });

  it("runId 在场：通过/拒绝两键 → resumeRun 通道携 resumePayload true/false", async () => {
    vi.mocked(invoke).mockClear();
    vi.mocked(invoke).mockImplementation(async (channel: string) =>
      channel === "orchestration:runNodes" ? [] : undefined,
    );
    renderView(<GraphRunTraceView trace={[interruptedEntry]} runId={9} />);
    fireEvent.click(
      screen.getByRole("button", { name: "chat:orchestration.trace.approve" }),
    );
    await vi.waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("orchestration:resumeRun", 9, true);
    });
    // 决议流收尾（pending 复位、按钮重新可点）后再点拒绝
    await vi.waitFor(() => {
      const rejectBtn = screen.getByRole("button", {
        name: "chat:orchestration.trace.reject",
      }) as HTMLButtonElement;
      expect(rejectBtn.disabled).toBe(false);
    });
    fireEvent.click(
      screen.getByRole("button", { name: "chat:orchestration.trace.reject" }),
    );
    await vi.waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("orchestration:resumeRun", 9, false);
    });
  });

  it("决议被拒且工作空间不存在：通过 / 拒绝两键都出专门文案，不是原始码（mapResumeError）", async () => {
    vi.mocked(toast.error).mockClear();
    vi.mocked(invoke).mockImplementation(async (channel: string) => {
      if (channel === "orchestration:runNodes") return [];
      throw new Error("WORKSPACE_NOT_FOUND");
    });
    renderView(<GraphRunTraceView trace={[interruptedEntry]} runId={9} />);
    fireEvent.click(
      screen.getByRole("button", { name: "chat:orchestration.trace.approve" }),
    );
    await vi.waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith(
        "chat:orchestration.testRun.workspaceMissing",
      );
    });
    // 决议流收尾（pending 复位）后再点拒绝——同一头也出同一句
    await vi.waitFor(() => {
      const rejectBtn = screen.getByRole("button", {
        name: "chat:orchestration.trace.reject",
      }) as HTMLButtonElement;
      expect(rejectBtn.disabled).toBe(false);
    });
    fireEvent.click(
      screen.getByRole("button", { name: "chat:orchestration.trace.reject" }),
    );
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2));
    expect(vi.mocked(toast.error).mock.calls[1]![0]).toBe(
      "chat:orchestration.testRun.workspaceMissing",
    );
    // 还原文件顶部的缺省实现——后面的用例不该继承一个会拒绝的通道
    vi.mocked(invoke).mockImplementation(
      async () => "data:image/png;base64,AAA",
    );
  });

  it("无 runId 的挂起条目也可展开（说明可见）且不发起决议通道", () => {
    vi.mocked(invoke).mockClear();
    renderView(<GraphRunTraceView trace={[interruptedEntry]} />);
    fireEvent.click(screen.getByText("审批"));
    expect(screen.getByText("是否发布 周报草稿？")).toBeTruthy();
    expect(
      vi.mocked(invoke).mock.calls.map((call) => call[0] as string),
    ).not.toContain("orchestration:resumeRun");
  });
});

describe("parseTrace 容错", () => {
  it("undefined/非法 JSON/非数组 → 空数组；合法 → 条目", () => {
    expect(parseTrace(undefined)).toEqual([]);
    expect(parseTrace("not json")).toEqual([]);
    expect(parseTrace('{"a":1}')).toEqual([]);
    expect(parseTrace(JSON.stringify(entries))).toHaveLength(3);
  });
});

describe("降级条目（并行汇合批 4，设计 §8）", () => {
  const degraded: TraceEntry[] = [
    {
      id: "fetch",
      name: "抓取",
      status: "success",
      startedAt: "2026-12-25T08:00:00.000Z",
      durationMs: 300,
      outputPreview: "暂无数据",
      fallback: { code: "http_500", message: "服务端错误" },
    },
  ];

  it("行头用降级色并带「降级继续」小字；展开后降级块列出原因（可断行）", () => {
    renderView(<GraphRunTraceView trace={degraded} />);
    const name = screen.getByText("抓取");
    expect(name.className).toContain("text-degraded");
    expect(name.previousElementSibling?.className).toContain("bg-degraded");
    expect(
      screen.getByText("chat:automation.runs.statusDegraded"),
    ).toBeTruthy();
    fireEvent.click(name);
    expect(
      screen.getByText("chat:orchestration.trace.fallback").className,
    ).toContain("text-degraded");
    expect(screen.getByText("http_500: 服务端错误").className).toContain(
      "break-all",
    );
  });

  it("没有降级的成功条目外观不变：主色、没有小字", () => {
    renderView(<GraphRunTraceView trace={entries} />);
    expect(screen.getByText("收集").className).toContain("text-primary");
    expect(
      screen.queryByText("chat:automation.runs.statusDegraded"),
    ).toBeNull();
  });
});

describe("输出被长度上限截断的条目（输出长度上限设计 §5.5）", () => {
  afterEach(cleanup);

  const truncated: TraceEntry[] = [
    {
      id: "writer",
      name: "生成",
      status: "success",
      startedAt: "2026-12-27T08:00:00.000Z",
      durationMs: 120,
      outputPreview: "半截回答",
      truncated: true,
    },
  ];

  it("展开后在输出预览下面出提示块（原因 + 去处）；行头不是失败色", () => {
    renderView(<GraphRunTraceView trace={truncated} />);
    const name = screen.getByText("生成");
    expect(name.className).not.toContain("text-destructive");
    fireEvent.click(name);
    expect(
      screen.getByText("chat:orchestration.trace.truncated").className,
    ).toContain("text-muted-foreground");
    expect(
      screen.getByText("chat:orchestration.trace.truncatedHint"),
    ).toBeTruthy();
  });

  it("没带 truncated 的条目不出提示块", () => {
    renderView(
      <GraphRunTraceView trace={[{ ...truncated[0], truncated: undefined }]} />,
    );
    fireEvent.click(screen.getByText("生成"));
    expect(screen.queryByText("chat:orchestration.trace.truncated")).toBeNull();
    expect(
      screen.queryByText("chat:orchestration.trace.truncatedHint"),
    ).toBeNull();
  });

  it("文案：两份语言包都有这三个键（提示点名节点那一栏；行头小字是短句）", () => {
    expect(zhChat.orchestration.trace.truncated).toContain("长度上限");
    expect(zhChat.orchestration.trace.truncatedHint).toContain(
      "最大输出 Token",
    );
    expect(enChat.orchestration.trace.truncated).toContain("length limit");
    expect(enChat.orchestration.trace.truncatedHint).toContain(
      "Max output tokens",
    );
    expect(zhChat.orchestration.trace.truncatedRow).toBe("输出被截断");
    expect(enChat.orchestration.trace.truncatedRow).toBe("Output truncated");
  });

  describe("截断的行要找得到（终审修复：行头小字注记）", () => {
    const ROW_NOTE = "chat:orchestration.trace.truncatedRow";
    const BLOCK_TITLE = "chat:orchestration.trace.truncated";

    it("(a) 折叠态行头就带「输出被截断」小字；行头仍是成功色（圆点与名字都不变）", () => {
      renderView(<GraphRunTraceView trace={truncated} />);
      const note = screen.getByText(ROW_NOTE);
      expect(note.className).toContain("text-xs");
      const name = screen.getByText("生成");
      expect(name.className).toContain("text-primary");
      expect(name.previousElementSibling?.className).toContain("bg-primary");
      // 折叠态：完整提示块还没出
      expect(screen.queryByText(BLOCK_TITLE)).toBeNull();
    });

    it("(b) 没带 truncated 的条目：行头没有小字", () => {
      renderView(
        <GraphRunTraceView
          trace={[{ ...truncated[0], truncated: undefined }]}
        />,
      );
      expect(screen.queryByText(ROW_NOTE)).toBeNull();
    });

    it("(c) 展开后灰底提示块排在输出预览之后；行头小字仍在", () => {
      renderView(<GraphRunTraceView trace={truncated} />);
      fireEvent.click(screen.getByText("生成"));
      const preview = screen.getByText("半截回答");
      const block = screen.getByText(BLOCK_TITLE);
      // 灰底在提示块的包裹层上（与降级块同一款）
      expect(block.parentElement?.className).toContain("bg-muted/60");
      // 文档次序：预览在前、提示块在后（compareDocumentPosition 的 FOLLOWING 位）
      expect(
        preview.compareDocumentPosition(block) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(screen.getByText(ROW_NOTE)).toBeTruthy();
    });
  });
});
