// src-react/domains/ai/uitest/views/TeamView.tsx
/**
 * 团队用例库子路由视图（DR 批 1 Task 10）：URL ?focus=<中心用例 id>
 * 透传给 TeamLibraryPanel（跨分区「在团队区打开」焦点）；消费后只删
 * 掉 focus 参数、replace（后退/刷新不重复展开）。
 */
import { useSearchParams } from "react-router-dom";
import TeamLibraryPanel from "../components/TeamLibraryPanel";

export default function TeamView() {
  const [params, setParams] = useSearchParams();
  return (
    <TeamLibraryPanel
      focusCaseId={params.get("focus")}
      onFocusConsumed={() => {
        params.delete("focus");
        setParams(params, { replace: true });
      }}
    />
  );
}
