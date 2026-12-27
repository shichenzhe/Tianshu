// @vitest-environment jsdom
// 图 AI 消息级回执卡片单测：解析→校验→应用并保存→回执 / 撤销 / 没应用时
// 让模型重做
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

afterEach(cleanup);

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, opts?: unknown) => key + JSON.stringify(opts ?? {}),
    i18n: { language: "zh" },
  }),
  initReactI18next: { type: "3rdParty", init: () => {} },
}));
const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

import {
  canUndoReceipt,
  default as GraphEditCard,
} from "@/domains/ai/orchestration/components/GraphEditCard";
import {
  emptyGraph,
  newCodeNode,
  serializeGraph,
} from "@/domains/ai/orchestration/lib/graph-editor-model";
import {
  applyGraphOps,
  type GraphApplyResult,
} from "@/domains/ai/orchestration/lib/graph-ai-ops";
import {
  normalizeGraph,
  validateGraph,
} from "@/domains/ai/orchestration/api/graph.schema";
import { fullReplaceNeedsConfirm } from "@/domains/ai/orchestration/lib/graph-ai-apply";
import type { GraphRetryOutcome } from "@/domains/ai/orchestration/hooks/use-graph-ai-retry";
import {
  EMPTY_REPLY_MEMO,
  type GraphAiReplyMemo,
} from "@/domains/ai/orchestration/lib/graph-ai-receipts";
import type { MessageRecord } from "@/domains/ai/api/session.api";

const validNode = { ...newCodeNode("code-1"), name: "代码", script: "echo hi" };
const AI_KEY = "chat:orchestration.editor.ai";
const saved = (): Promise<GraphApplyResult> =>
  Promise.resolve({ kind: "saved" });
/** 无插值文案经 t 替身后的实际文本（替身恒追加 opts JSON） */
const label = (key: string): string => `${AI_KEY}.${key}{}`;

// 补齐占位节点为合法图（emptyGraph 的 node-1 name/modelId/prompt 为空）
function validGraph() {
  const g = emptyGraph();
  return {
    ...g,
    nodes: g.nodes.map((n) =>
      n.id === "node-1"
        ? { ...n, name: "首节点", modelId: 1, prompt: "你好" }
        : n,
    ),
  };
}

function assistantMessage(text: string): MessageRecord {
  return {
    id: 1,
    sessionId: 1,
    role: "assistant",
    blocks: JSON.stringify([{ type: "text", text }]),
    createdAt: "2026-12-23T00:00:00Z",
  };
}

function opsMessage(ops: unknown[]): MessageRecord {
  const block = "```json\n" + JSON.stringify({ ops }) + "\n```";
  return assistantMessage(`已修改：\n${block}`);
}

/** 新增节点 + 连线：合法变更单 */
const legalOps = [
  { op: "addNode", node: validNode },
  { op: "addEdge", edge: { from: "node-1", to: "code-1" } },
];

interface Handlers {
  onApplyOps?: (ops: never[]) => Promise<GraphApplyResult>;
  onApplyFull?: (json: unknown) => Promise<GraphApplyResult>;
  onUndo?: (beforeJson: string) => Promise<GraphApplyResult>;
  onRetry?: (
    hint: string,
    opts: { manual: boolean },
  ) => Promise<GraphRetryOutcome>;
}

interface CardExtra {
  retried?: boolean;
  graphJson?: string;
  isNew?: boolean;
  memo?: GraphAiReplyMemo;
  onMemoChange?: (patch: Partial<GraphAiReplyMemo>) => void;
}

function cardElement(
  message: MessageRecord,
  handlers: Handlers = {},
  extra: CardExtra = {},
) {
  return (
    <GraphEditCard
      message={message}
      graphJson={extra.graphJson ?? serializeGraph(validGraph())}
      autoApplyAfter={0}
      retried={extra.retried ?? false}
      {...(extra.isNew !== undefined ? { isNew: extra.isNew } : {})}
      {...(extra.memo !== undefined ? { memo: extra.memo } : {})}
      {...(extra.onMemoChange ? { onMemoChange: extra.onMemoChange } : {})}
      onApplyOps={handlers.onApplyOps ?? saved}
      onApplyFull={handlers.onApplyFull ?? (() => saved())}
      onUndo={handlers.onUndo ?? (() => saved())}
      {...(handlers.onRetry ? { onRetry: handlers.onRetry } : {})}
    />
  );
}

function renderCard(
  message: MessageRecord,
  handlers: Handlers = {},
  extra: CardExtra = {},
) {
  return render(cardElement(message, handlers, extra));
}

/** 模拟面板侧的处理记忆：存在卡片之外，重挂载时原样传回 */
function memoHarness(): CardExtra {
  const state = { current: { ...EMPTY_REPLY_MEMO } as GraphAiReplyMemo };
  return {
    get memo() {
      return state.current;
    },
    onMemoChange: (patch) => {
      state.current = { ...state.current, ...patch };
    },
  };
}

/** 编辑器画布在 AI 应用之后的图（与编辑器 handleApplyOps 同一条管线） */
function appliedGraphJson(): string {
  const result = validateGraph(
    normalizeGraph(applyGraphOps(validGraph(), legalOps as never[])),
  );
  if (!result.ok) throw new Error("夹具：合法变更单应能通过校验");
  return serializeGraph(result.value);
}

const cardText = async (): Promise<string> =>
  (await screen.findByTestId("graph-edit-card")).textContent ?? "";

describe("canUndoReceipt", () => {
  it("应用后画布未被再改时可撤销，再改后不可", () => {
    const json = serializeGraph(validGraph());
    expect(canUndoReceipt(json, json)).toBe(true);
    expect(canUndoReceipt(json, serializeGraph(emptyGraph()))).toBe(false);
  });
});

describe("GraphEditCard 应用与回执", () => {
  it("历史消息（早于本次会话起点）不自动应用且不渲染卡片", () => {
    const onApplyOps = vi.fn(saved);
    const msg = opsMessage([{ op: "addNode", node: validNode }]);
    msg.createdAt = "2026-11-01T00:00:00.000Z";
    render(
      <GraphEditCard
        message={msg}
        graphJson={serializeGraph(validGraph())}
        autoApplyAfter={Date.now()}
        retried={false}
        onApplyOps={onApplyOps as (ops: never[]) => Promise<GraphApplyResult>}
        onApplyFull={() => saved()}
        onUndo={() => saved()}
      />,
    );
    expect(onApplyOps).not.toHaveBeenCalled();
    expect(screen.queryByTestId("graph-edit-card")).toBeNull();
  });

  it("历史消息重挂载仍不渲染、不应用", async () => {
    const onApplyOps = vi.fn(saved);
    const msg = opsMessage([{ op: "addNode", node: validNode }]);
    msg.createdAt = "2026-11-01T00:00:00.000Z";
    const props = {
      message: msg,
      graphJson: serializeGraph(validGraph()),
      autoApplyAfter: Date.now(),
      retried: false,
      onApplyOps: onApplyOps as (ops: never[]) => Promise<GraphApplyResult>,
      onApplyFull: () => saved(),
      onUndo: () => saved(),
    };
    const first = render(<GraphEditCard {...props} />);
    first.unmount();
    render(<GraphEditCard {...props} />);
    expect(onApplyOps).not.toHaveBeenCalled();
  });

  it("合法变更单自动应用一次，回执说明已应用并已保存", async () => {
    const onApplyOps = vi.fn(saved);
    const msg = opsMessage(legalOps);
    const { rerender } = renderCard(msg, { onApplyOps });
    expect(await cardText()).toContain(`${AI_KEY}.receiptSaved`);
    expect(onApplyOps).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("graph-edit-card").textContent).toContain(
      "code-1",
    );
    // 重复渲染不重复应用
    rerender(
      <GraphEditCard
        message={msg}
        graphJson={serializeGraph(validGraph())}
        autoApplyAfter={0}
        retried={false}
        onApplyOps={onApplyOps}
        onApplyFull={() => saved()}
        onUndo={() => saved()}
      />,
    );
    expect(onApplyOps).toHaveBeenCalledTimes(1);
  });

  it("保存成功出「已应用并已保存」toast", async () => {
    renderCard(opsMessage(legalOps));
    await cardText();
    expect(toastMock.success).toHaveBeenCalledWith(`${AI_KEY}.applySaved{}`);
  });

  it("新建的工作流还没保存过：回执说明只落到画布、保存后才写入", async () => {
    renderCard(opsMessage(legalOps), {
      onApplyOps: () => Promise.resolve({ kind: "unsaved" }),
    });
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.receiptApplied`);
    expect(text).not.toContain(`${AI_KEY}.receiptSaved`);
    expect(text).toContain(`${AI_KEY}.receiptDraftHint`);
    expect(toastMock.success).toHaveBeenCalledWith(`${AI_KEY}.applyOk{}`);
  });

  it("画布改了但保存失败：回执带出失败原因，不出成功 toast", async () => {
    toastMock.success.mockClear();
    renderCard(opsMessage(legalOps), {
      onApplyOps: () =>
        Promise.resolve({
          kind: "unsaved",
          reason: "error",
          message: "工作流已被别人改过",
        }),
    });
    const text = await cardText();
    expect(text).toContain(
      `${AI_KEY}.receiptSaveFailed{"message":"工作流已被别人改过"}`,
    );
    expect(text).not.toContain(`${AI_KEY}.receiptSaved`);
    expect(toastMock.success).not.toHaveBeenCalled();
  });

  it("编辑器一侧没应用（rejected）：回执是未应用，不显示已应用", async () => {
    renderCard(opsMessage(legalOps), {
      onApplyOps: () => Promise.resolve({ kind: "rejected" }),
    });
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.receiptFailed`);
    expect(text).not.toContain(`${AI_KEY}.receiptApplied`);
    expect(text).not.toContain(`${AI_KEY}.receiptSaved`);
  });

  it("新建图占位草稿未过 schema 时，合法全量替换仍可应用", async () => {
    const onApplyFull = vi.fn(saved);
    const full = "```json\n" + serializeGraph(validGraph()) + "\n```";
    renderCard(
      assistantMessage(full),
      { onApplyFull },
      {
        graphJson: serializeGraph(emptyGraph()),
      },
    );
    expect(await cardText()).toContain(`${AI_KEY}.receiptSaved`);
    expect(onApplyFull).toHaveBeenCalledTimes(1);
  });

  it("撤销：把应用前的图交给编辑器还原并保存，回执转为已撤销", async () => {
    const onUndo = vi.fn(saved);
    const before = serializeGraph(validGraph());
    const msg = opsMessage(legalOps);
    const { rerender } = renderCard(msg, { onUndo });
    await cardText();
    // 编辑器画布已更新为应用后的图——卡片的可撤销基准须与它逐字节一致
    const after = appliedGraphJson();
    rerender(cardElement(msg, { onUndo }, { graphJson: after }));
    fireEvent.click(screen.getByRole("button", { name: label("receiptUndo") }));
    await waitFor(() => expect(onUndo).toHaveBeenCalledWith(before));
    expect(await cardText()).toContain(`${AI_KEY}.receiptUndoneSaved`);
  });

  it("画布在应用之后又被改过：撤销按钮禁用", async () => {
    const msg = opsMessage(legalOps);
    const { rerender } = renderCard(msg);
    await cardText();
    rerender(
      <GraphEditCard
        message={msg}
        graphJson={serializeGraph(validGraph()) + " "}
        autoApplyAfter={0}
        retried={false}
        onApplyOps={saved}
        onApplyFull={() => saved()}
        onUndo={() => saved()}
      />,
    );
    const undoButton = screen.getByRole("button", {
      name: label("receiptUndo"),
    }) as HTMLButtonElement;
    expect(undoButton.disabled).toBe(true);
  });
});

describe("GraphEditCard 没应用时让模型重做", () => {
  const truncated =
    '改好了：\n```json\n{"ops": [{"op": "updateNode", "id": "node-1", "pat';

  function truncatedMessage(text: string, outputLimit?: number): MessageRecord {
    return {
      ...assistantMessage(text),
      blocks: JSON.stringify([
        {
          type: "text",
          text,
          truncated: true,
          ...(outputLimit !== undefined ? { outputLimit } : {}),
        },
      ]),
    };
  }

  it("有标记、文本里没有 JSON：不出卡片、不重做（标记本身不触发，设计 §5.7）", async () => {
    const onRetry = vi.fn();
    const { container } = renderCard(truncatedMessage("这是一段被截断的问答"), {
      onRetry,
    });
    expect(container.firstChild).toBeNull();
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("有标记且文本是半截 JSON：卡片判「被截断」并多出原因那一行（带当时生效的上限）", async () => {
    const onRetry = vi.fn((): Promise<GraphRetryOutcome> =>
      Promise.resolve("started"),
    );
    renderCard(truncatedMessage(truncated, 4096), { onRetry });
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.unparsedTruncated`);
    expect(text).toContain(`${AI_KEY}.truncatedByLimit{"limit":4096}`);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("有标记但没记到数值：原因那一行只说达到了输出上限", async () => {
    renderCard(truncatedMessage(truncated), {});
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.truncatedByLimitUnset{}`);
    expect(text).not.toContain(`${AI_KEY}.truncatedByLimit{`);
  });

  it("没标记的半截 JSON：原有文本猜测照旧、没有原因那一行", async () => {
    renderCard(assistantMessage(truncated), {});
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.unparsedTruncated`);
    expect(text).not.toContain(`${AI_KEY}.truncatedByLimit`);
  });

  it("输出被截断：卡片说明原因，并自动带提示让模型重做一次", async () => {
    const onRetry = vi.fn((): Promise<GraphRetryOutcome> =>
      Promise.resolve("started"),
    );
    renderCard(assistantMessage(truncated), { onRetry });
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.notRecognized`);
    expect(text).toContain(`${AI_KEY}.unparsedTruncated`);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledWith(
      `${AI_KEY}.retry.truncated{"detail":""}`,
      { manual: false },
    );
  });

  it("JSON 是变更单的写法但不合规：自动重做，提示指向格式", async () => {
    const onRetry = vi.fn((): Promise<GraphRetryOutcome> =>
      Promise.resolve("started"),
    );
    renderCard(
      assistantMessage('```json\n{"ops": [{"op": "deleteEverything"}]}\n```'),
      { onRetry },
    );
    expect(await cardText()).toContain(`${AI_KEY}.unparsedFormat`);
    expect(onRetry).toHaveBeenCalledWith(
      `${AI_KEY}.retry.format{"detail":""}`,
      {
        manual: false,
      },
    );
  });

  it("JSON 只是举例（不是在写变更单）：不自动重做，给出手动入口", async () => {
    const onRetry = vi.fn((): Promise<GraphRetryOutcome> =>
      Promise.resolve("started"),
    );
    renderCard(
      assistantMessage('```json\n{"id": "node-1", "kind": "llm"}\n```'),
      { onRetry },
    );
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.retryManualHint`);
    expect(onRetry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: label("retryButton") }));
    expect(onRetry).toHaveBeenCalledWith(
      `${AI_KEY}.retry.format{"detail":""}`,
      {
        manual: true,
      },
    );
  });

  it("没过校验：自动重做，问题清单随提示带给模型", async () => {
    const onRetry = vi.fn((): Promise<GraphRetryOutcome> =>
      Promise.resolve("started"),
    );
    // 孤立节点（复制首节点换个 id、不连线）→ 过得了应用器、过不了校验
    const orphan = {
      ...validGraph().nodes.find((n) => n.id === "node-1")!,
      id: "orphan",
    };
    renderCard(opsMessage([{ op: "addNode", node: orphan }]), { onRetry });
    expect(await cardText()).toContain(`${AI_KEY}.receiptFailed`);
    expect(onRetry).toHaveBeenCalledTimes(1);
    const [hint] = onRetry.mock.calls[0];
    expect(hint.startsWith(`${AI_KEY}.retry.invalid{"detail":`)).toBe(true);
    expect(hint).toContain("chat:orchestration.validation.");
  });

  it("应用报错：自动重做，错误文案随提示带给模型", async () => {
    const onRetry = vi.fn((): Promise<GraphRetryOutcome> =>
      Promise.resolve("started"),
    );
    renderCard(
      opsMessage([{ op: "updateNode", id: "ghost", patch: { name: "x" } }]),
      { onRetry },
    );
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.errNodeMissing`);
    expect(text).not.toContain("节点不存在");
    expect(onRetry).toHaveBeenCalledWith(
      `${AI_KEY}.retry.applyError{"detail":"${AI_KEY}.errNodeMissing{\\"detail\\":\\"ghost\\"}"}`,
      { manual: false },
    );
  });

  it("这一回合已经重做过：不再自动发起，说明并保留手动入口", async () => {
    const onRetry = vi.fn((): Promise<GraphRetryOutcome> =>
      Promise.resolve("started"),
    );
    renderCard(assistantMessage(truncated), { onRetry }, { retried: true });
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.retryExhausted`);
    expect(onRetry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: label("retryButton") }));
    expect(onRetry).toHaveBeenCalledWith(
      `${AI_KEY}.retry.truncated{"detail":""}`,
      { manual: true },
    );
  });

  it("自动重做被拒（AI 正在回复）：卡片说明原因，不再发起", async () => {
    const onRetry = vi.fn((): Promise<GraphRetryOutcome> =>
      Promise.resolve("busy"),
    );
    renderCard(assistantMessage(truncated), { onRetry });
    expect(await cardText()).toContain(`${AI_KEY}.retryBusy`);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("自动重做已到上限（回合已重做过）：卡片说明", async () => {
    renderCard(assistantMessage(truncated), {
      onRetry: () => Promise.resolve("limit"),
    });
    expect(await cardText()).toContain(`${AI_KEY}.retryExhausted`);
  });

  it("当前画布本身解析不了：说明原因，不让模型重做", async () => {
    const onRetry = vi.fn((): Promise<GraphRetryOutcome> =>
      Promise.resolve("started"),
    );
    renderCard(opsMessage(legalOps), { onRetry }, { graphJson: "not json" });
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.currentUnparseable`);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("没有重做入口（旧调用方）：失败卡片仍给出追问提示", async () => {
    renderCard(assistantMessage(truncated));
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.unparsedTruncated`);
    expect(text).toContain(`${AI_KEY}.receiptFailedHint`);
    expect(
      screen.queryByRole("button", { name: label("retryButton") }),
    ).toBeNull();
  });

  it("纯问答（没有 JSON）不渲染卡片", () => {
    const { container } = renderCard(assistantMessage("这个图先收集再成文。"));
    expect(container.firstChild).toBeNull();
  });
});

describe("GraphEditCard 处理记忆：面板重挂载后同一条回复不重复应用、不重复重做", () => {
  it("同一条回复重挂载：不再应用第二次，回执原样续上", async () => {
    const onApplyOps = vi.fn(saved);
    const memo = memoHarness();
    const msg = opsMessage(legalOps);
    const first = renderCard(msg, { onApplyOps }, memo);
    expect(await cardText()).toContain(`${AI_KEY}.receiptSaved`);
    first.unmount();
    renderCard(msg, { onApplyOps }, memo);
    expect(await cardText()).toContain(`${AI_KEY}.receiptSaved`);
    expect(onApplyOps).toHaveBeenCalledTimes(1);
  });

  it("撤销过的回复重挂载后仍是已撤销（撤销不会自己回来）", async () => {
    const onApplyOps = vi.fn(saved);
    const onUndo = vi.fn(saved);
    const memo = memoHarness();
    const msg = opsMessage(legalOps);
    const first = renderCard(msg, { onApplyOps, onUndo }, memo);
    await cardText();
    first.rerender(
      cardElement(
        msg,
        { onApplyOps, onUndo },
        { ...memo, graphJson: appliedGraphJson() },
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: label("receiptUndo") }));
    await waitFor(() => expect(onUndo).toHaveBeenCalledTimes(1));
    first.unmount();
    renderCard(
      msg,
      { onApplyOps, onUndo },
      { ...memo, graphJson: appliedGraphJson() },
    );
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.receiptUndoneSaved`);
    expect(onApplyOps).toHaveBeenCalledTimes(1);
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it("自动重做过的一次不因重挂载再来一次", async () => {
    const onRetry = vi.fn((): Promise<GraphRetryOutcome> =>
      Promise.resolve("started"),
    );
    const memo = memoHarness();
    const msg = assistantMessage(
      '改好了：\n```json\n{"ops": [{"op": "updateNode", "id": "node-1", "pat',
    );
    const first = renderCard(msg, { onRetry }, memo);
    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1));
    first.unmount();
    // 面板重挂载后「这一回合已重做过」照常传下来（回合键记在面板之外）
    renderCard(msg, { onRetry }, { ...memo, retried: true });
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.retryExhausted`);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("重做发起在途中卡片被卸载：重挂载后不再发起，也不说「已重做过」", async () => {
    let settle!: (outcome: GraphRetryOutcome) => void;
    const onRetry = vi.fn(
      () => new Promise<GraphRetryOutcome>((resolve) => (settle = resolve)),
    );
    const memo = memoHarness();
    const msg = assistantMessage(
      '改好了：\n```json\n{"ops": [{"op": "updateNode", "id": "node-1", "pat',
    );
    const first = renderCard(msg, { onRetry }, memo);
    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1));
    first.unmount();
    renderCard(msg, { onRetry }, memo);
    await act(async () => {
      settle("started");
    });
    const text = await cardText();
    expect(text).not.toContain(`${AI_KEY}.retryExhausted{}`);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("自动重做被拒的说明在重挂载后仍在", async () => {
    const onRetry = vi.fn((): Promise<GraphRetryOutcome> =>
      Promise.resolve("busy"),
    );
    const memo = memoHarness();
    const msg = assistantMessage(
      '改好了：\n```json\n{"ops": [{"op": "updateNode", "id": "node-1", "pat',
    );
    const first = renderCard(msg, { onRetry }, memo);
    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1));
    first.unmount();
    renderCard(msg, { onRetry }, memo);
    expect(await cardText()).toContain(`${AI_KEY}.retryBusy`);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("处理记忆里只留下应用结果时（已发起的标记没带上）也不再次应用", async () => {
    const onApplyOps = vi.fn(saved);
    renderCard(
      opsMessage(legalOps),
      { onApplyOps },
      {
        memo: {
          ...EMPTY_REPLY_MEMO,
          attempt: {
            kind: "applied",
            beforeJson: serializeGraph(validGraph()),
            appliedJson: appliedGraphJson(),
            save: { kind: "saved" },
          },
        },
      },
    );
    await act(async () => {});
    expect(onApplyOps).not.toHaveBeenCalled();
    expect(await cardText()).toContain(`${AI_KEY}.receiptSaved`);
  });
  it("撤销在途卡片被卸载：撤销结果仍写进处理记忆，重挂载后显示已撤销", async () => {
    let finishUndo!: (result: GraphApplyResult) => void;
    const onUndo = vi.fn(
      () => new Promise<GraphApplyResult>((resolve) => (finishUndo = resolve)),
    );
    const memo = memoHarness();
    const msg = opsMessage(legalOps);
    const extra = () => ({ ...memo, graphJson: appliedGraphJson() });
    const first = renderCard(msg, { onUndo }, memo);
    await cardText();
    first.rerender(cardElement(msg, { onUndo }, extra()));
    fireEvent.click(screen.getByRole("button", { name: label("receiptUndo") }));
    await waitFor(() => expect(onUndo).toHaveBeenCalledTimes(1));
    // 保存并重载期间面板被卸载（画布 ⇄ JSON）
    first.unmount();
    await act(async () => {
      finishUndo({ kind: "saved" });
    });
    renderCard(msg, { onUndo }, extra());
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.receiptUndoneSaved`);
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it("重做发起的结果出来前卡片被卸载：说明仍写进处理记忆，重挂载后卡片有文字", async () => {
    let settle!: (outcome: GraphRetryOutcome) => void;
    const onRetry = vi.fn(
      () => new Promise<GraphRetryOutcome>((resolve) => (settle = resolve)),
    );
    const memo = memoHarness();
    const msg = assistantMessage(
      '改好了：\n```json\n{"ops": [{"op": "updateNode", "id": "node-1", "pat',
    );
    const first = renderCard(msg, { onRetry }, memo);
    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1));
    first.unmount();
    await act(async () => {
      settle("busy");
    });
    renderCard(msg, { onRetry }, memo);
    expect(await cardText()).toContain(`${AI_KEY}.retryBusy`);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
  it("应用在途时卸载又挂载：结果落地后下一次渲染续上回执，不重复应用", async () => {
    let finishApply!: (result: GraphApplyResult) => void;
    const onApplyOps = vi.fn(
      () => new Promise<GraphApplyResult>((resolve) => (finishApply = resolve)),
    );
    const memo = memoHarness();
    const msg = opsMessage(legalOps);
    const first = renderCard(msg, { onApplyOps }, memo);
    first.unmount();
    const second = renderCard(msg, { onApplyOps }, memo);
    expect(screen.queryByTestId("graph-edit-card")).toBeNull();
    await act(async () => {
      finishApply({ kind: "saved" });
    });
    second.rerender(cardElement(msg, { onApplyOps }, memo));
    expect(await cardText()).toContain(`${AI_KEY}.receiptSaved`);
    expect(onApplyOps).toHaveBeenCalledTimes(1);
  });
});

describe("GraphEditCard 整图替换的确认", () => {
  /** 重搭的三节点流程：与画布上现有的图只共用 start */
  const rebuild = {
    ...validGraph(),
    nodes: [
      validGraph().nodes[0],
      { ...validNode, id: "fresh-a" },
      { ...validNode, id: "fresh-b" },
    ],
    edges: [
      { from: "start", to: "fresh-a" },
      { from: "fresh-a", to: "fresh-b" },
    ],
  };
  const fullMessage = (graph: unknown) =>
    assistantMessage("```json\n" + serializeGraph(graph as never) + "\n```");

  it("已有图上整图替换、一半以上节点没了：不自动应用，点了「应用」才落", async () => {
    const onApplyFull = vi.fn(saved);
    renderCard(
      fullMessage(rebuild),
      { onApplyFull },
      { graphJson: appliedGraphJson() },
    );
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.confirmTitle{}`);
    expect(text).toContain(`${AI_KEY}.confirmBody{"current":3,"kept":1}`);
    expect(onApplyFull).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: label("applyButton") }));
    await waitFor(() => expect(onApplyFull).toHaveBeenCalledTimes(1));
    expect(await cardText()).toContain(`${AI_KEY}.receiptSaved`);
  });

  it("新建图：整图替换直接应用（只有画布，撤销栈就够）", async () => {
    const onApplyFull = vi.fn(saved);
    renderCard(
      fullMessage(rebuild),
      { onApplyFull },
      { graphJson: appliedGraphJson(), isNew: true },
    );
    expect(await cardText()).toContain(`${AI_KEY}.receiptSaved`);
    expect(onApplyFull).toHaveBeenCalledTimes(1);
  });

  it("已有图上整图替换、一半以上节点还在：直接应用", async () => {
    const onApplyFull = vi.fn(saved);
    renderCard(
      fullMessage(validGraph()),
      { onApplyFull },
      { graphJson: appliedGraphJson() },
    );
    expect(await cardText()).toContain(`${AI_KEY}.receiptSaved`);
    expect(onApplyFull).toHaveBeenCalledTimes(1);
  });

  it("等用户确认的整图替换重挂载后仍是确认卡片，不自己应用", async () => {
    const onApplyFull = vi.fn(saved);
    const memo = memoHarness();
    const msg = fullMessage(rebuild);
    const first = renderCard(
      msg,
      { onApplyFull },
      { ...memo, graphJson: appliedGraphJson() },
    );
    expect(await cardText()).toContain(`${AI_KEY}.confirmTitle{}`);
    first.unmount();
    renderCard(
      msg,
      { onApplyFull },
      { ...memo, graphJson: appliedGraphJson() },
    );
    expect(await cardText()).toContain(`${AI_KEY}.confirmTitle{}`);
    expect(onApplyFull).not.toHaveBeenCalled();
  });

  it("需要确认的整图替换：把「要确认」记进处理记忆", async () => {
    const onApplyFull = vi.fn(saved);
    const memo = memoHarness();
    renderCard(
      fullMessage(rebuild),
      { onApplyFull },
      { ...memo, graphJson: appliedGraphJson() },
    );
    await cardText();
    expect(memo.memo.confirmRequired).toBe(true);
  });

  it("确认门判过要确认之后不放宽：重挂载时画布变了、按现在的画布本不用确认，仍是确认卡片", async () => {
    const onApplyFull = vi.fn(saved);
    const memo = memoHarness();
    const msg = fullMessage(rebuild);
    const first = renderCard(
      msg,
      { onApplyFull },
      { ...memo, graphJson: appliedGraphJson() },
    );
    expect(await cardText()).toContain(`${AI_KEY}.confirmTitle{}`);
    first.unmount();
    // 等确认期间画布被改到节点变少：按现在的画布这份定义保留的过了半
    const smaller = JSON.parse(serializeGraph(validGraph()));
    expect(fullReplaceNeedsConfirm(smaller, rebuild, false)).toBe(false);
    renderCard(
      msg,
      { onApplyFull },
      { ...memo, graphJson: serializeGraph(validGraph()) },
    );
    expect(await cardText()).toContain(`${AI_KEY}.confirmTitle{}`);
    expect(onApplyFull).not.toHaveBeenCalled();
  });
  it("不再属于本次打开的回复（早于本轮会话起点）：确认卡片不渲染，也不应用", async () => {
    const onApplyFull = vi.fn(saved);
    const msg = {
      ...fullMessage(rebuild),
      createdAt: "2026-11-01T00:00:00.000Z",
    };
    render(
      <GraphEditCard
        message={msg}
        graphJson={appliedGraphJson()}
        autoApplyAfter={Date.now()}
        retried={false}
        onApplyOps={saved}
        onApplyFull={onApplyFull}
        onUndo={() => saved()}
      />,
    );
    await act(async () => {});
    expect(screen.queryByTestId("graph-edit-card")).toBeNull();
    expect(onApplyFull).not.toHaveBeenCalled();
  });

  it("确认应用在途时卸载又挂载：按钮保持禁用，结果落地后转回执，不重复应用", async () => {
    let finishApply!: (result: GraphApplyResult) => void;
    const onApplyFull = vi.fn(
      () => new Promise<GraphApplyResult>((resolve) => (finishApply = resolve)),
    );
    const memo = memoHarness();
    const msg = fullMessage(rebuild);
    // 处理记忆每次渲染现读（面板侧由缓存订阅给出最新值）
    const extra = () => ({ ...memo, graphJson: appliedGraphJson() });
    const first = renderCard(msg, { onApplyFull }, extra());
    fireEvent.click(
      await screen.findByRole("button", { name: label("applyButton") }),
    );
    first.unmount();
    const second = renderCard(msg, { onApplyFull }, extra());
    const button = (await screen.findByRole("button", {
      name: label("applyButton"),
    })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    await act(async () => {
      finishApply({ kind: "saved" });
    });
    // 结果由旧实例写进处理记忆；新实例随面板的缓存订阅重渲染后读到
    second.rerender(cardElement(msg, { onApplyFull }, extra()));
    expect(await cardText()).toContain(`${AI_KEY}.receiptSaved`);
    expect(onApplyFull).toHaveBeenCalledTimes(1);
  });
});

describe("GraphEditCard 保存撞上版本冲突", () => {
  const conflict = (): Promise<GraphApplyResult> =>
    Promise.resolve({ kind: "unsaved", reason: "conflict" });

  it("回执说明没能保存，不说「已应用到画布」，也没有撤销入口（画布已是最新版本）", async () => {
    toastMock.success.mockClear();
    renderCard(opsMessage(legalOps), { onApplyOps: conflict });
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.conflictTitle{}`);
    expect(text).toContain(`${AI_KEY}.conflictBody{}`);
    expect(text).not.toContain(`${AI_KEY}.receiptApplied`);
    expect(
      screen.queryByRole("button", { name: label("receiptUndo") }),
    ).toBeNull();
    expect(toastMock.success).not.toHaveBeenCalled();
  });

  it("留「让 AI 重做」入口但不自动发起：提示让模型以最新的图为基准", async () => {
    const onRetry = vi.fn((): Promise<GraphRetryOutcome> =>
      Promise.resolve("started"),
    );
    renderCard(opsMessage(legalOps), { onApplyOps: conflict, onRetry });
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.conflictRetryHint{}`);
    expect(onRetry).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: label("retryButton") }));
    expect(onRetry).toHaveBeenCalledWith(
      `${AI_KEY}.retry.conflict{"detail":""}`,
      { manual: true },
    );
  });

  it("冲突而这条回复已不能再重做：出通用的追问提示，不出「以最新的图为基准重做」", async () => {
    const onRetry = vi.fn((): Promise<GraphRetryOutcome> =>
      Promise.resolve("stale"),
    );
    renderCard(opsMessage(legalOps), { onApplyOps: conflict, onRetry });
    expect(await cardText()).toContain(`${AI_KEY}.conflictTitle{}`);
    // 回复之后又有了新消息：重做会被拒（会连带删掉后面的消息），按钮随之收起
    fireEvent.click(
      await screen.findByRole("button", { name: label("retryButton") }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: label("retryButton") }),
      ).toBeNull(),
    );
    const text = screen.getByTestId("graph-edit-card").textContent ?? "";
    expect(text).toContain(`${AI_KEY}.receiptFailedHint{}`);
    expect(text).not.toContain(`${AI_KEY}.conflictRetryHint{}`);
  });
  it("撤销时撞上版本冲突：说明撤销没能保存", async () => {
    const msg = opsMessage(legalOps);
    const { rerender } = renderCard(msg, { onUndo: conflict });
    await cardText();
    rerender(
      cardElement(msg, { onUndo: conflict }, { graphJson: appliedGraphJson() }),
    );
    fireEvent.click(screen.getByRole("button", { name: label("receiptUndo") }));
    await waitFor(() =>
      expect(screen.getByTestId("graph-edit-card").textContent).toContain(
        `${AI_KEY}.undoConflictHint{}`,
      ),
    );
  });
});

describe("GraphEditCard 回执口径", () => {
  it("举例用的 JSON（不像变更单也不像整图）：中性说明加手动入口，不出红色失败", async () => {
    toastMock.error.mockClear();
    const onRetry = vi.fn((): Promise<GraphRetryOutcome> =>
      Promise.resolve("started"),
    );
    renderCard(
      assistantMessage(
        'llm 节点可以这样配置：\n```json\n{"id": "n", "kind": "llm"}\n```',
      ),
      { onRetry },
    );
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.notChangeSet{}`);
    expect(text).toContain(`${AI_KEY}.retryManualHint{}`);
    expect(text).not.toContain(`${AI_KEY}.notRecognized{}`);
    expect(
      screen.getByTestId("graph-edit-card").querySelector(".text-destructive"),
    ).toBeNull();
    expect(toastMock.error).not.toHaveBeenCalledWith(
      `${AI_KEY}.applyFailedToast{}`,
    );
  });

  it("重做没发出去（通道报错）：不说「已让 AI 重做过一次」，只留手动入口", async () => {
    const onRetry = vi.fn((): Promise<GraphRetryOutcome> =>
      Promise.resolve("failed"),
    );
    renderCard(
      assistantMessage(
        '改好了：\n```json\n{"ops": [{"op": "updateNode", "id": "node-1", "pat',
      ),
      { onRetry },
    );
    const text = await cardText();
    expect(text).not.toContain(`${AI_KEY}.retryExhausted{}`);
    expect(
      screen.getByRole("button", { name: label("retryButton") }),
    ).toBeTruthy();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("没过校验是因为画布上本来就有问题：说明不是这次改动带来的，不让模型重做", async () => {
    const onRetry = vi.fn((): Promise<GraphRetryOutcome> =>
      Promise.resolve("started"),
    );
    renderCard(
      opsMessage(legalOps),
      { onRetry },
      { graphJson: serializeGraph(emptyGraph()) },
    );
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.canvasInvalidTitle{}`);
    expect(text).toContain(`${AI_KEY}.canvasInvalidHint{}`);
    expect(text).not.toContain(`${AI_KEY}.receiptFailed{}`);
    expect(onRetry).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: label("retryButton") }),
    ).toBeNull();
  });

  it("已有图但没有名称：回执说明缺名称", async () => {
    renderCard(opsMessage(legalOps), {
      onApplyOps: () => Promise.resolve({ kind: "unsaved", reason: "unnamed" }),
    });
    const text = await cardText();
    expect(text).toContain(`${AI_KEY}.unnamedHint{}`);
    expect(text).not.toContain(`${AI_KEY}.receiptDraftHint{}`);
    expect(text).not.toContain(`${AI_KEY}.receiptSaveFailed{`);
  });

  it("撤销时应用前的图没法落库：说明画布已回退、要补全后自己保存", async () => {
    const msg = opsMessage(legalOps);
    const { rerender } = renderCard(msg, {
      onUndo: () => Promise.resolve({ kind: "unsaved", reason: "draft" }),
    });
    await cardText();
    rerender(
      cardElement(
        msg,
        { onUndo: () => Promise.resolve({ kind: "unsaved", reason: "draft" }) },
        { graphJson: appliedGraphJson() },
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: label("receiptUndo") }));
    await waitFor(() =>
      expect(screen.getByTestId("graph-edit-card").textContent).toContain(
        `${AI_KEY}.undoDraftHint{}`,
      ),
    );
  });

  it("撤销后回退没能保存：说明原因，不说已保存", async () => {
    const fail = (): Promise<GraphApplyResult> =>
      Promise.resolve({
        kind: "unsaved",
        reason: "error",
        message: "disk full",
      });
    const msg = opsMessage(legalOps);
    const { rerender } = renderCard(msg, { onUndo: fail });
    await cardText();
    rerender(
      cardElement(msg, { onUndo: fail }, { graphJson: appliedGraphJson() }),
    );
    fireEvent.click(screen.getByRole("button", { name: label("receiptUndo") }));
    await waitFor(() =>
      expect(screen.getByTestId("graph-edit-card").textContent).toContain(
        `${AI_KEY}.receiptUndoSaveFailed{"message":"disk full"}`,
      ),
    );
  });
});

it("新建图上撤销（工作流还没保存过）：说明画布已回退、库里没有需要撤销的", async () => {
  const msg = opsMessage(legalOps);
  const undo = (): Promise<GraphApplyResult> =>
    Promise.resolve({ kind: "unsaved" });
  const extra = () => ({ isNew: true, graphJson: appliedGraphJson() });
  const { rerender } = renderCard(msg, { onUndo: undo }, { isNew: true });
  await cardText();
  rerender(cardElement(msg, { onUndo: undo }, extra()));
  fireEvent.click(screen.getByRole("button", { name: label("receiptUndo") }));
  await waitFor(() =>
    expect(screen.getByTestId("graph-edit-card").textContent).toContain(
      `${AI_KEY}.undoUnsavedHint{}`,
    ),
  );
  expect(screen.getByTestId("graph-edit-card").textContent).not.toContain(
    `${AI_KEY}.receiptDraftHint{}`,
  );
});

it("撤销时工作流没有名称：说明画布已回退但没能保存，不说「改动已记在画布上」", async () => {
  const msg = opsMessage(legalOps);
  const undo = (): Promise<GraphApplyResult> =>
    Promise.resolve({ kind: "unsaved", reason: "unnamed" });
  const extra = () => ({ graphJson: appliedGraphJson() });
  const { rerender } = renderCard(msg, { onUndo: undo });
  await cardText();
  rerender(cardElement(msg, { onUndo: undo }, extra()));
  fireEvent.click(screen.getByRole("button", { name: label("receiptUndo") }));
  await waitFor(() =>
    expect(screen.getByTestId("graph-edit-card").textContent).toContain(
      `${AI_KEY}.undoUnnamedHint{}`,
    ),
  );
  expect(screen.getByTestId("graph-edit-card").textContent).not.toContain(
    `${AI_KEY}.unnamedHint{}`,
  );
});
describe("GraphEditCard 没应用成时的 toast（面板收起 / 切在属性页时卡片看不见）", () => {
  const truncated =
    '改好了：\n```json\n{"ops": [{"op": "updateNode", "id": "node-1", "pat';

  beforeEach(() => {
    toastMock.error.mockClear();
  });

  it("这一回合已重做过、仍没应用成：弹一次失败 toast", async () => {
    renderCard(assistantMessage(truncated), { retried: true });
    await cardText();
    expect(toastMock.error).toHaveBeenCalledWith(
      `${AI_KEY}.applyFailedToast{}`,
    );
  });

  it("自动重做发起成功：不弹（模型正在重做）", async () => {
    renderCard(assistantMessage(truncated), {
      onRetry: () => Promise.resolve("started"),
    });
    await cardText();
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("举例用的 JSON 不算失败：不弹", async () => {
    renderCard(
      assistantMessage('```json\n{"id": "node-1", "kind": "llm"}\n```'),
    );
    await cardText();
    expect(toastMock.error).not.toHaveBeenCalled();
  });

  it("弹过的 toast 重挂载后不再弹", async () => {
    const memo = memoHarness();
    const first = renderCard(
      assistantMessage(truncated),
      { retried: true },
      memo,
    );
    await cardText();
    expect(toastMock.error).toHaveBeenCalledTimes(1);
    first.unmount();
    renderCard(assistantMessage(truncated), { retried: true }, memo);
    await cardText();

    expect(toastMock.error).toHaveBeenCalledTimes(1);
  });
  it("StrictMode 下 effect 双跑：失败 toast 仍只弹一次", async () => {
    const msg = assistantMessage(truncated);
    render(
      <StrictMode>
        <GraphEditCard
          message={msg}
          graphJson={serializeGraph(validGraph())}
          autoApplyAfter={0}
          retried
          onApplyOps={saved}
          onApplyFull={() => saved()}
          onUndo={() => saved()}
        />
      </StrictMode>,
    );
    await cardText();
    expect(toastMock.error).toHaveBeenCalledTimes(1);
  });
});
