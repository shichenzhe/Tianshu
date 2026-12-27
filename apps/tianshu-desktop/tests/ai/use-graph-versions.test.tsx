// @vitest-environment jsdom
/**
 * useGraphVersions（工作流版本历史批）：版本列表与选中那一版的详情两个查询、缺省选中
 * 最新一版、点过的那一行跟得住列表刷新、恢复到某一版（成功后失效并回到最新一版）。
 * API 与提示替身，真实 QueryClientProvider、真实 i18n（zh-CN，据文案断言）。
 * 不开假定时器：React Query 的通知走真定时器，等数据一律 waitFor / act。
 */
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const api = vi.hoisted(() => ({
  graphVersions: vi.fn(),
  graphVersionGet: vi.fn(),
  graphVersionRollback: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock(
  "../../src-react/domains/ai/orchestration/api/orchestration.api",
  () => ({
    GraphApi: api,
  }),
);
vi.mock("sonner", () => ({ toast }));

import "../../src-react/i18n";
import type {
  GraphRecord,
  GraphVersionDetail,
  GraphVersionListItem,
  GraphVersionSource,
} from "../../src-react/domains/ai/orchestration/api/orchestration.api";
import {
  graphVersionKey,
  graphVersionsKey,
} from "../../src-react/domains/ai/orchestration/lib/graph-version-view";
import {
  useGraphVersions,
  type GraphVersionsState,
} from "../../src-react/domains/ai/orchestration/hooks/use-graph-versions";

const GRAPH_ID = 7;

/** 一行版本。行 id 与版本号取不同的数：断言里分得清「行 id」与「第几版」 */
const row = (
  id: number,
  version: number,
  source: GraphVersionSource = "human",
): GraphVersionListItem => ({
  id,
  version,
  source,
  name: "周报",
  description: null,
  createdAt: `2026-12-${String(version).padStart(2, "0")}T08:00:00.000Z`,
  nodeCount: 3,
  summary: null,
});
const LATEST = row(30, 3, "ai");
const MIDDLE = row(20, 2);
const OLDEST = row(10, 1);
/** 三版的列表，新的在前 */
const LIST = [LATEST, MIDDLE, OLDEST];
/** 恢复成功之后的列表：多了一版来源 rollback 的，原有的几版都还在 */
const AFTER_RESTORE = [row(40, 4, "rollback"), ...LIST];
/** 对话框开着的时候对话里的助手改了这个图：多了一版来源 tool 的 */
const EDITED_ELSEWHERE = [row(40, 4, "tool"), ...LIST];
/** 第 1 版被清理掉了（每个图只留 50 版） */
const PRUNED = [row(40, 4), LATEST, MIDDLE];

/** 某一版的详情（差异这里都是 null——hook 只透传） */
const detailOf = (item: GraphVersionListItem): GraphVersionDetail => ({
  id: item.id,
  version: item.version,
  source: item.source,
  name: item.name,
  description: item.description,
  createdAt: item.createdAt,
  nodeCount: item.nodeCount,
  diff: null,
});

/** 恢复通道回的图记录 */
const RECORD: GraphRecord = {
  id: GRAPH_ID,
  name: "周报",
  graphJson: "{}",
  version: 10,
  enabled: true,
  createdAt: "2026-12-01T08:00:00.000Z",
  updatedAt: "2026-12-27T08:00:00.000Z",
  nodeCount: 3,
};

interface Props {
  open: boolean;
  expectedVersion: number;
}

function setup(open: boolean, expectedVersion = 5) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  // 盯住失效的调用（照常放行：重取是真的发生）
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const rendered = renderHook(
    (props: Props) =>
      useGraphVersions(GRAPH_ID, props.open, props.expectedVersion),
    { wrapper, initialProps: { open, expectedVersion } },
  );
  return { ...rendered, client, invalidate };
}

type Mounted = ReturnType<typeof setup>;
/** renderHook 的 result（与 RTL 导出的 RenderResult<T>——那是 render 的返回——不是一个东西） */
type Current = { current: GraphVersionsState };

const selectedId = (result: Current) => result.current.selected?.id;

/** 等列表到位（选中项随之定下来） */
const listReady = (result: Current) =>
  waitFor(() => expect(result.current.versions.data).toEqual(LIST));

/** 打开、等列表到位、另选 id 那一行——恢复与「选中不变」几条用例的共同起点 */
async function setupPicked(id: number, expectedVersion = 5) {
  const mounted = setup(true, expectedVersion);
  await listReady(mounted.result);
  act(() => mounted.result.current.select(id));
  return mounted;
}

/** 列表换成 next 并重取：失效沿 ["orchestration"] 前缀下来（图在别处改过） */
async function listChangesTo(mounted: Mounted, next: GraphVersionListItem[]) {
  api.graphVersions.mockResolvedValue(next);
  await act(async () => {
    await mounted.client.invalidateQueries({
      queryKey: ["orchestration"],
    });
  });
  await waitFor(() =>
    expect(mounted.result.current.versions.data).toEqual(next),
  );
}

beforeEach(() => {
  for (const fn of [
    api.graphVersions,
    api.graphVersionGet,
    api.graphVersionRollback,
    toast.success,
    toast.error,
  ]) {
    fn.mockReset();
  }
  api.graphVersions.mockResolvedValue(LIST);
  // 详情：回一行 id 等于所求 id 的详情（其余字段照第 2 版）
  api.graphVersionGet.mockImplementation(async (_id, versionId) =>
    detailOf({ ...MIDDLE, id: versionId }),
  );
  api.graphVersionRollback.mockResolvedValue(RECORD);
});
afterEach(() => {
  cleanup();
});

describe("useGraphVersions", () => {
  it("关着不取数；打开后取列表，缺省选中最新一版", async () => {
    const { result, rerender } = setup(false);
    expect(result.current.versions.data).toBeUndefined();
    expect(result.current.selected).toBeUndefined();
    // 关着：没有选中行，恢复不发请求、也不提示
    await act(async () => {
      await result.current.restore();
    });
    expect(api.graphVersions).not.toHaveBeenCalled();
    expect(api.graphVersionGet).not.toHaveBeenCalled();
    expect(api.graphVersionRollback).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();

    rerender({ open: true, expectedVersion: 5 });
    await listReady(result);
    expect(api.graphVersions).toHaveBeenCalledTimes(1);
    expect(selectedId(result)).toBe(LATEST.id);
    expect(result.current.selectedIsLatest).toBe(true);
    // 缺省选中的最新一版 → 取的是它的详情；没有选中行时键的 id 位填 0、不取数
    expect(api.graphVersionGet).toHaveBeenCalledWith(GRAPH_ID, LATEST.id);
    expect(api.graphVersionGet).not.toHaveBeenCalledWith(GRAPH_ID, 0);
  });

  it("点另一行：选中它并取那一版的详情；详情查询键是 graphVersionKey(graphId, id)", async () => {
    const { result, client } = setup(true);
    await listReady(result);
    expect(selectedId(result)).toBe(LATEST.id);

    act(() => result.current.select(MIDDLE.id));
    expect(selectedId(result)).toBe(MIDDLE.id);
    expect(result.current.selectedIsLatest).toBe(false);
    await waitFor(() =>
      expect(result.current.detail.data).toEqual(detailOf(MIDDLE)),
    );
    expect(api.graphVersionGet).toHaveBeenLastCalledWith(GRAPH_ID, MIDDLE.id);
    expect(client.getQueryData(graphVersionKey(GRAPH_ID, MIDDLE.id))).toEqual(
      detailOf(MIDDLE),
    );
  });

  it("列表刷新后选中不变", async () => {
    // 先选中第 3 行
    const mounted = await setupPicked(OLDEST.id);

    await listChangesTo(mounted, EDITED_ELSEWHERE);
    expect(selectedId(mounted.result)).toBe(OLDEST.id);
    expect(mounted.result.current.selectedIsLatest).toBe(false);
  });

  it("另选的那一版不在列表里了：回到最新一版", async () => {
    const mounted = await setupPicked(OLDEST.id);

    await listChangesTo(mounted, PRUNED);
    expect(selectedId(mounted.result)).toBe(40);
    expect(mounted.result.current.selectedIsLatest).toBe(true);
    await waitFor(() =>
      expect(api.graphVersionGet).toHaveBeenLastCalledWith(GRAPH_ID, 40),
    );
  });

  it('恢复：调 graphVersionRollback(graphId, 选中行 id, expectedVersion)；成功后 toast、失效 ["orchestration"]、选中回到最新一版', async () => {
    const { result, client, invalidate } = await setupPicked(MIDDLE.id);
    // 恢复之后列表会被重取：这一次回多了一版的新列表——先攥着不回，好看清 restore 等不等它
    let refetchDone!: (list: GraphVersionListItem[]) => void;
    api.graphVersions.mockImplementationOnce(
      () =>
        new Promise<GraphVersionListItem[]>((resolve) => {
          refetchDone = resolve;
        }),
    );
    let settled = false;
    let restoring: Promise<void> = Promise.resolve();
    expect(result.current.lastRestore).toBeNull();
    await act(async () => {
      restoring = result.current.restore();
      void restoring.then(() => {
        settled = true;
      });
    });
    expect(api.graphVersionRollback).toHaveBeenCalledTimes(1);
    expect(api.graphVersionRollback).toHaveBeenCalledWith(
      GRAPH_ID,
      MIDDLE.id,
      5,
    );
    // 文案里是「第几版」，不是行 id
    expect(toast.success).toHaveBeenCalledWith("已恢复到第 2 版");
    expect(toast.error).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["orchestration"] });
    // 失效带着重取了列表；重取没回来之前 restore 不返回、仍算在途
    expect(api.graphVersions).toHaveBeenCalledTimes(2);
    expect(settled).toBe(false);
    expect(result.current.restoring).toBe(true);

    await act(async () => {
      refetchDone(AFTER_RESTORE);
      await restoring;
    });
    expect(settled).toBe(true);
    expect(result.current.restoring).toBe(false);
    // 成功记在失效等完之后：带的是刷新后列表的第一行（恢复产生的那一版）
    expect(result.current.lastRestore).toEqual({ newestId: 40 });
    expect(client.getQueryData(graphVersionsKey(GRAPH_ID))).toEqual(
      AFTER_RESTORE,
    );
    // 第 2 版还在列表里，选中的却回到了最新一版——「另选」清掉了
    await waitFor(() =>
      expect(result.current.versions.data).toEqual(AFTER_RESTORE),
    );
    expect(selectedId(result)).toBe(40);
    expect(result.current.selectedIsLatest).toBe(true);
  });

  it("恢复带最新的 expectedVersion", async () => {
    const mounted = await setupPicked(MIDDLE.id);
    // 对话框开着：对话里的助手改了这个图 → 列表多了一版、选中的不变
    await listChangesTo(mounted, EDITED_ELSEWHERE);
    expect(selectedId(mounted.result)).toBe(MIDDLE.id);
    // 编辑器的图记录跟着重载 → 传进来的乐观锁版本号变了
    mounted.rerender({ open: true, expectedVersion: 6 });

    await act(async () => {
      await mounted.result.current.restore();
    });
    expect(api.graphVersionRollback).toHaveBeenCalledTimes(1);
    expect(api.graphVersionRollback).toHaveBeenCalledWith(GRAPH_ID, 20, 6);
  });

  it("关闭再打开：回到最新一版", async () => {
    const { result, rerender } = await setupPicked(MIDDLE.id);
    expect(selectedId(result)).toBe(MIDDLE.id);

    // 关着的时候选中项不跳（退出动画期间还在另选的那一行）
    rerender({ open: false, expectedVersion: 5 });
    expect(selectedId(result)).toBe(MIDDLE.id);
    // 重开的第一帧就是最新一版，详情也跟着换过去
    rerender({ open: true, expectedVersion: 5 });
    expect(selectedId(result)).toBe(LATEST.id);
    expect(result.current.selectedIsLatest).toBe(true);
    await waitFor(() =>
      expect(api.graphVersionGet).toHaveBeenLastCalledWith(GRAPH_ID, LATEST.id),
    );
  });
});

describe("恢复失败：冲突文案 + 失效；版本已不在：文案 + 失效、选中回第一行；快照校验不通过：只 toast、不失效；恢复途中连点只发一次", () => {
  it("撞上版本冲突：冲突文案 + 失效；选中项不动", async () => {
    const { result, invalidate } = await setupPicked(MIDDLE.id);
    api.graphVersionRollback.mockRejectedValue(new Error("VERSION_CONFLICT"));

    await act(async () => {
      await result.current.restore();
    });
    expect(toast.error).toHaveBeenCalledWith(
      "工作流已在其他位置被修改，已为你重新加载最新版本，请重新选择要恢复的版本再试。",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["orchestration"] });
    expect(result.current.restoring).toBe(false);
    await waitFor(() => expect(result.current.versions.data).toEqual(LIST));
    expect(selectedId(result)).toBe(MIDDLE.id);
  });

  it("撞上版本已不在（GRAPH_VERSION_NOT_FOUND）：toast 版本已不在的文案 + 失效；重取后那一行不在了，选中回到第一行", async () => {
    const { result, invalidate } = await setupPicked(MIDDLE.id);
    // 重取回的列表里第 2 版已经不在（被清理）
    api.graphVersions.mockResolvedValue([LATEST, OLDEST]);
    api.graphVersionRollback.mockRejectedValue(
      new Error("GRAPH_VERSION_NOT_FOUND"),
    );

    await act(async () => {
      await result.current.restore();
    });
    expect(toast.error).toHaveBeenCalledWith("这一版已不在了，列表已刷新");
    expect(toast.success).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["orchestration"] });
    expect(result.current.restoring).toBe(false);
    // 没恢复成：不记成功
    expect(result.current.lastRestore).toBeNull();
    // 「另选」的那一行在刷新后的列表里找不到了：选中回到第一行
    await waitFor(() =>
      expect(result.current.versions.data).toEqual([LATEST, OLDEST]),
    );
    expect(selectedId(result)).toBe(LATEST.id);
    expect(result.current.selectedIsLatest).toBe(true);
  });

  it("快照校验不通过：只 toast、不失效", async () => {
    const { result, invalidate } = await setupPicked(MIDDLE.id);
    api.graphVersionRollback.mockRejectedValue(
      new Error("GRAPH_VERSION_INVALID:schema"),
    );

    await act(async () => {
      await result.current.restore();
    });
    expect(toast.error).toHaveBeenCalledWith(
      "这一版的内容按现在的规则校验不通过，恢复不了",
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
    expect(result.current.restoring).toBe(false);
    expect(selectedId(result)).toBe(MIDDLE.id);
  });

  it("恢复途中连点只发一次；结束后可以再恢复", async () => {
    const { result } = await setupPicked(MIDDLE.id);
    let finish!: (record: GraphRecord) => void;
    api.graphVersionRollback.mockImplementationOnce(
      () =>
        new Promise<GraphRecord>((resolve) => {
          finish = resolve;
        }),
    );
    let first: Promise<void> = Promise.resolve();
    let second: Promise<void> = Promise.resolve();
    // 同一轮里连点两次：靠 ref 守卫挡住第二次
    await act(async () => {
      first = result.current.restore();
      second = result.current.restore();
      await second;
    });
    expect(api.graphVersionRollback).toHaveBeenCalledTimes(1);
    expect(result.current.restoring).toBe(true);

    await act(async () => {
      finish(RECORD);
      await first;
    });
    expect(api.graphVersionRollback).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(result.current.restoring).toBe(false);

    // 不在途了：再点会发第二个请求
    api.graphVersions.mockResolvedValue(AFTER_RESTORE);
    await act(async () => {
      await result.current.restore();
    });
    expect(api.graphVersionRollback).toHaveBeenCalledTimes(2);
    await waitFor(() =>
      expect(result.current.versions.data).toEqual(AFTER_RESTORE),
    );
  });
});
