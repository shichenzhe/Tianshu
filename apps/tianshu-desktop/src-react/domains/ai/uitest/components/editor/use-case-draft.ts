/**
 * 用例编辑草稿（编辑器第一批 spec R6）：dirty=deepEqual 取反；变更防抖
 * 800ms 落 localStorage（key uitest-case-draft-<id>，draft 空态/干净态
 * 不落盘）；persisted=盘上有未恢复草稿（详情页提示条消费）；路由离开
 * 拦截不在本 hook（CaseDetailView useBlocker 消费 dirty）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UitestStep } from "@tianshu/core/uitest/schema";

export interface CaseEditDraft {
  name: string;
  baseUrl: string;
  description: string;
  /** 逗号分隔原始输入，保存时转 tagsJson */
  tags: string;
  credentialId: number | null;
  /** 结构化编辑态（非 JSON 文本） */
  steps: UitestStep[];
}

const DEBOUNCE_MS = 800;
const keyOf = (caseId: number) => `uitest-case-draft-${caseId}`;

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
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

  const update = useCallback((patch: Partial<CaseEditDraft>) => {
    setDraft((prev) => (prev === null ? prev : { ...prev, ...patch }));
  }, []);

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

  const beginEdit = useCallback(() => setDraft(saved), [saved]);
  const cancelEdit = useCallback(() => setDraft(null), []);
  const clearPersisted = useCallback(() => {
    localStorage.removeItem(keyOf(caseId));
    setPersistedTick((n) => n + 1);
  }, [caseId]);
  const restorePersisted = useCallback(() => {
    const raw = localStorage.getItem(keyOf(caseId));
    if (raw === null) return;
    try {
      const parsed = JSON.parse(raw) as CaseEditDraft;
      setDraft(parsed);
    } catch {
      localStorage.removeItem(keyOf(caseId));
      setPersistedTick((n) => n + 1);
    }
  }, [caseId]);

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
