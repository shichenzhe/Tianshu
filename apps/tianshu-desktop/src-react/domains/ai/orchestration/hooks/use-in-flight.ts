/**
 * 在途标记（7b 清欠自 use-graph-run 抽出）：一次只许一个在途请求的按钮状态。发起 /
 * 中断 / 续跑（use-graph-run）与恢复到某一版（use-graph-versions）共用这一份。
 */
import { useCallback, useMemo, useRef, useState } from "react";

/** 在途标记：value 给渲染用，wrap 给动作用 */
export interface InFlight {
  /** 在途中（给渲染用：禁按钮、出转圈、按钮的 aria-disabled） */
  value: boolean;
  /** 把 task 包进在途标记：已在途就直接返回（不发第二个请求）；task 不论
   *  成败结束都落回不在途 */
  wrap: (task: () => Promise<void>) => Promise<void>;
}

/** 在途标记：ref 同步可读——同一轮渲染里连点两次也挡得住；value 给渲染用。
 *  返回的对象按 value / wrap 记忆——下游把它整个放进依赖数组不会每次渲染都重建 */
export function useInFlight(): InFlight {
  const [value, setValue] = useState(false);
  const inFlight = useRef(false);
  const wrap = useCallback(async (task: () => Promise<void>) => {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setValue(true);
    try {
      await task();
    } finally {
      inFlight.current = false;
      setValue(false);
    }
  }, []);
  return useMemo(() => ({ value, wrap }), [value, wrap]);
}
