/**
 * 用例编辑草稿（编辑器第一批 spec R6）：dirty=deepEqual 取反；变更防抖
 * 800ms 落 localStorage（key uitest-case-draft-<id>，draft 空态/干净态
 * 不落盘）；卸载时草稿非空就立刻落一次（DR 批 3 终审修复波 R-06——否则最后
 * 一次击键后 800ms 内确认离开的尾部改动会丢，守卫文案却承诺保留）；
 * persisted=盘上有未恢复草稿（详情页提示条消费）；路由离开
 * 拦截不在本 hook（CaseDetailView useBlocker 消费 dirty）。
 * update 兼收函数补丁（录制回路 fix #2，照 React setState 函数式语义）：
 * 补丁基于最新 draft 计算——背靠背事件（recordStep 连发）在渲染回流
 * 前先后到达时，对象补丁会以陈旧 base 整组覆盖丢前发。
 * DR 批3 Task 13（裁定 B3-6）：草稿扩到九个字段——目录与优先级（DR58 本地
 * 字段，保存时走专用通道、不进 caseUpdate）与配置（DR45 / B3-12，宽松形态的
 * CaseConfigDraft，表格里打到一半的值也得能存能恢复）进草稿，离开守卫盖得到。
 * 基准由 draftOfRow 从用例行算出，页面每次渲染传给 saved（两次调用深等——行 id
 * 确定，「草稿对基准深不等」可以判脏）；restorePersisted 用当前基准补盘上旧格式
 * 草稿缺的键（批 3 之前落的草稿只有前六个字段）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UitestStep } from "@tianshu/core/uitest/schema";
import type { UitestCaseRow, UitestPriority } from "../../api/uitest.api";
import {
  configDraftFromJson,
  type CaseConfigDraft,
} from "../../lib/case-config";
import { toPriority } from "../../lib/case-table";
import { parseCaseTags, parseStepsOrEmpty } from "../../lib/display";

export interface CaseEditDraft {
  name: string;
  baseUrl: string;
  description: string;
  /** 逗号分隔原始输入，保存时转 tagsJson */
  tags: string;
  credentialId: number | null;
  /** 结构化编辑态（非 JSON 文本） */
  steps: UitestStep[];
  /** DR43：目录是本地字段——进草稿（离开守卫盖得到），保存时走专用通道 */
  folderId: number | null;
  priority: UitestPriority | null;
  /** DR45：配置草稿 */
  config: CaseConfigDraft;
}

const DEBOUNCE_MS = 800;
const keyOf = (caseId: number) => `uitest-case-draft-${caseId}`;

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 用例行 → 草稿基准（页面每次渲染传给 useCaseDraft 的 saved）：tags 是逗号
 *  分隔的原始输入、steps 结构化、目录与优先级取行上的值（优先级 0–3 之外当未
 *  设置）、配置是 configDraftFromJson（configJson 为 null 时是空草稿）。空值的
 *  去处同保存时的恒发字段：baseUrl / description 为 null 时是空串 */
export function draftOfRow(row: UitestCaseRow): CaseEditDraft {
  return {
    name: row.name,
    baseUrl: row.baseUrl ?? "",
    description: row.description ?? "",
    tags: parseCaseTags(row.tagsJson).join(", "),
    credentialId: row.credentialId,
    steps: parseStepsOrEmpty(row.stepsJson),
    folderId: row.folderId,
    priority: toPriority(row.priority),
    config: configDraftFromJson(row.configJson),
  };
}

export function useCaseDraft(caseId: number, saved: CaseEditDraft | null) {
  const [draft, setDraft] = useState<CaseEditDraft | null>(null);
  const [persistedTick, setPersistedTick] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const persisted = useMemo(() => {
    void persistedTick;
    return localStorage.getItem(keyOf(caseId)) !== null;
  }, [caseId, persistedTick]);

  const dirty = draft !== null && saved !== null && !deepEqual(draft, saved);

  const update = useCallback(
    (
      patch:
        | Partial<CaseEditDraft>
        | ((prev: CaseEditDraft) => Partial<CaseEditDraft>),
    ) => {
      setDraft((prev) =>
        prev === null
          ? prev
          : { ...prev, ...(typeof patch === "function" ? patch(prev) : patch) },
      );
    },
    [],
  );

  // 防抖落盘（dirty 才写；干净态清残留）
  useEffect(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    if (draft === null) return;
    timer.current = setTimeout(() => {
      if (dirty) {
        localStorage.setItem(keyOf(caseId), JSON.stringify(draft));
      } else {
        localStorage.removeItem(keyOf(caseId));
      }
      setPersistedTick((n) => n + 1);
    }, DEBOUNCE_MS);
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, [draft, dirty, caseId]);

  // 卸载落盘（DR 批 3 终审修复波 R-06）：落盘只在防抖到点时写，而卸载只清
  // 定时器——最后一次击键后 800ms 内确认「离开」的话尾部改动不落盘，守卫文案
  // 却承诺「离开将保留草稿」。卸载时草稿非空就按防抖那一拍的同一口径立刻做
  // 一次（脏写、干净清）；读最新的草稿与脏标记经 ref（不用挂载那一刻的闭包）。
  // 保存与取消路径草稿已是 null，不受影响
  const latestRef = useRef({ draft, dirty });
  useEffect(() => {
    latestRef.current = { draft, dirty };
  }, [draft, dirty]);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
      const latest = latestRef.current;
      if (latest.draft === null) return;
      if (latest.dirty) {
        localStorage.setItem(keyOf(caseId), JSON.stringify(latest.draft));
      } else {
        localStorage.removeItem(keyOf(caseId));
      }
    },
    [caseId],
  );

  const beginEdit = useCallback(() => setDraft(saved), [saved]);
  const cancelEdit = useCallback(() => setDraft(null), []);
  const clearPersisted = useCallback(() => {
    localStorage.removeItem(keyOf(caseId));
    setPersistedTick((n) => n + 1);
  }, [caseId]);
  // 盘上的草稿盖在当前基准上：批 3 之前落的草稿没有后三个键（config /
  // folderId / priority），缺的按当前用例行补——目录与优先级按当前值初始化、
  // 配置按库内值，不误报脏
  const restorePersisted = useCallback(() => {
    const raw = localStorage.getItem(keyOf(caseId));
    if (raw === null || saved === null) return;
    try {
      const parsed = JSON.parse(raw) as Partial<CaseEditDraft>;
      setDraft({ ...saved, ...parsed });
    } catch {
      localStorage.removeItem(keyOf(caseId));
      setPersistedTick((n) => n + 1);
    }
  }, [caseId, saved]);

  return {
    draft,
    dirty,
    persisted,
    beginEdit,
    update,
    cancelEdit,
    clearPersisted,
    restorePersisted,
  };
}
