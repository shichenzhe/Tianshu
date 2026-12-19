// src-react/domains/ai/uitest/hooks/use-row-selection.ts
/**
 * 表格多选（DR 批1 Task 13，规格 2026-12-19 DR21）：一组用例 id（Set 状态）
 * 加五个操作。toggleAll 是表头复选框的语义——传进来的 id（当前过滤结果）
 * 已经全选中就整组取消，否则整组选上；表头的三态（全选 / 半选 / 未选）由
 * 表格按 selected 与当前行集自己比对。什么时候清空由调用方定
 * （useCaseTable 在目录范围、筛选、统计条变化时清）。
 */
import { useCallback, useMemo, useState } from "react";

export interface RowSelection {
  /** 已选 id（Set 的插入序） */
  selected: number[];
  isSelected: (id: number) => boolean;
  toggle: (id: number) => void;
  toggleAll: (ids: number[]) => void;
  setSelected: (ids: number[]) => void;
  clear: () => void;
}

export function useRowSelection(): RowSelection {
  const [ids, setIds] = useState<ReadonlySet<number>>(() => new Set());

  const selected = useMemo(() => [...ids], [ids]);
  const isSelected = useCallback((id: number) => ids.has(id), [ids]);

  const toggle = useCallback((id: number) => {
    setIds((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);

  const toggleAll = useCallback((targets: number[]) => {
    setIds((prev) => {
      const allSelected = targets.every((id) => prev.has(id));
      const next = new Set(prev);
      for (const id of targets) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }, []);

  const setSelected = useCallback(
    (targets: number[]) => setIds(new Set(targets)),
    [],
  );
  const clear = useCallback(() => setIds(new Set()), []);

  return { selected, isSelected, toggle, toggleAll, setSelected, clear };
}
