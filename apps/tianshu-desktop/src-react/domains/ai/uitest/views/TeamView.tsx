// src-react/domains/ai/uitest/views/TeamView.tsx
/**
 * 团队用例库子路由视图（DR 批 1 Task 10）：URL ?focus=<中心用例 id>
 * 透传给 TeamLibraryPanel（跨分区「在团队区打开」焦点）；消费后只删
 * 掉 focus 参数、replace（后退/刷新不重复展开）。回调经 useCallback 包住，
 * 但依赖里有 params 与 setParams——地址的查询串一变它就换新；对本用法
 * 无害：消费后 focusCaseId 变 null，面板的焦点消费 effect 按 focusCaseId
 * 把关，回调换新不会重跑消费。
 */
import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import TeamLibraryPanel from "../components/TeamLibraryPanel";

export default function TeamView() {
  const [params, setParams] = useSearchParams();
  const consumeFocus = useCallback(() => {
    params.delete("focus");
    setParams(params, { replace: true });
  }, [params, setParams]);
  return (
    <TeamLibraryPanel
      focusCaseId={params.get("focus")}
      onFocusConsumed={consumeFocus}
    />
  );
}
