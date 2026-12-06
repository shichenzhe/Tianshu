// src-react/domains/ai/uitest/lib/array-move.ts
/** 数组元素移动（DnD 排序/上下移共用）：from/to 越界 clamp，不可变 */
export function arrayMove<T>(items: T[], from: number, to: number): T[] {
  const n = items.length;
  const f = Math.max(0, Math.min(n - 1, Math.floor(from)));
  const t = Math.max(0, Math.min(n - 1, Math.floor(to)));
  if (f === t) return items;
  const next = [...items];
  const [moved] = next.splice(f, 1);
  next.splice(t, 0, moved);
  return next;
}
