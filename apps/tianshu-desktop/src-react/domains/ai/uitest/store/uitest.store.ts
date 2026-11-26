// src-react/domains/ai/uitest/store/uitest.store.ts
/**
 * UI 测试视图状态（内存态，zustand，T10 骨架；automation.store 先例）：
 * 用例列表/加载态、当前用例与其运行历史、当前打开的运行详情。
 * 数据获取由视图层（T11/T12）经 react-query 接线后回填此处，store 只
 * 承载跨组件选中态与加载态；切换用例走 setCurrentCase 时运行态整体
 * 复位（防上一用例的运行历史/详情残留串页）。T11 增补错误态
 * （casesError/currentCaseError）：视图层回填查询失败原因，组件据此
 * 渲染显式错误 UI——失败不得伪装成静默空态。
 */
import { create } from "zustand";
import type {
  UitestCaseRow,
  UitestRunDetail,
  UitestRunRow,
} from "../api/uitest.api";

interface UitestState {
  /** 用例列表（当前工作空间，caseList 归一后回填） */
  cases: UitestCaseRow[];
  casesLoading: boolean;
  /** 列表查询失败原因（null = 无错误；失败不得静默空态） */
  casesError: string | null;
  /** 详情页当前用例（null = 未选中） */
  currentCase: UitestCaseRow | null;
  /** 当前用例查询失败原因（null = 无错误） */
  currentCaseError: string | null;
  /** 当前用例的运行历史（runList 回填，最新在前） */
  currentCaseRuns: UitestRunRow[];
  /** 当前打开的运行详情（runGet 回填；null = 未打开） */
  currentRun: UitestRunDetail | null;
  setCases: (cases: UitestCaseRow[]) => void;
  setCasesLoading: (loading: boolean) => void;
  setCasesError: (error: string | null) => void;
  /** 选中用例：连带清空该用例的运行历史与运行详情 */
  setCurrentCase: (row: UitestCaseRow | null) => void;
  setCurrentCaseError: (error: string | null) => void;
  setCurrentCaseRuns: (runs: UitestRunRow[]) => void;
  setCurrentRun: (detail: UitestRunDetail | null) => void;
  /** 离开域整体复位（列表回初始空态） */
  reset: () => void;
}

const initialState = {
  cases: [] as UitestCaseRow[],
  casesLoading: false,
  casesError: null as string | null,
  currentCase: null,
  currentCaseError: null as string | null,
  currentCaseRuns: [] as UitestRunRow[],
  currentRun: null,
};

export const useUitestStore = create<UitestState>((set) => ({
  ...initialState,
  setCases: (cases) => set({ cases }),
  setCasesLoading: (casesLoading) => set({ casesLoading }),
  setCasesError: (casesError) => set({ casesError }),
  setCurrentCase: (currentCase) =>
    set({
      currentCase,
      currentCaseError: null,
      currentCaseRuns: [],
      currentRun: null,
    }),
  setCurrentCaseError: (currentCaseError) => set({ currentCaseError }),
  setCurrentCaseRuns: (currentCaseRuns) => set({ currentCaseRuns }),
  setCurrentRun: (currentRun) => set({ currentRun }),
  reset: () => set(initialState),
}));
