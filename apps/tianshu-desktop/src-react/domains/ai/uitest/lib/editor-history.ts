/**
 * 编辑器撤销/重做栈（编辑器第一批 spec R5）：不可变快照式——past 越旧
 * 越靠前，present 当前态，future 被撤销的态（新 push 清空）。默认上限
 * 50 步（超限丢最旧），limit 随状态携带作为裁剪依据。纯函数无副作用，
 * StepsEditor 经 useReducer 或 setState 消费。
 */
export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  limit: number;
}

const DEFAULT_LIMIT = 50;

export function createHistory<T>(
  initial: T,
  limit = DEFAULT_LIMIT,
): HistoryState<T> {
  return { past: [], present: initial, future: [], limit };
}

export function pushToHistory<T>(
  state: HistoryState<T>,
  next: T,
): HistoryState<T> {
  const past = [...state.past, state.present];
  if (past.length > state.limit) past.splice(0, past.length - state.limit);
  return { ...state, past, present: next, future: [] };
}

export function undoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    ...state,
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
  };
}

export function redoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.future.length === 0) return state;
  const [next, ...rest] = state.future;
  return {
    ...state,
    past: [...state.past, state.present],
    present: next,
    future: rest,
  };
}
