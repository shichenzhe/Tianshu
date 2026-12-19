// src-react/domains/ai/uitest/views/TeamView.tsx
/**
 * 团队用例库子路由视图（DR 批 1 Task 10）：URL ?focus=<中心用例 id>
 * 透传给 TeamLibraryPanel（跨分区「在团队区打开」焦点），面板命中消
 * 费后 navigate replace 回本分区路径（URL 不再带 focus——防后退/刷新
 * 重复展开）。清参走 useNavigate 绝对路径 replace：setSearchParams
 * 内部走 react-router 私有 navigate，不经过模块导出的 useNavigate。
 */
import { useNavigate, useSearchParams } from "react-router-dom";
import TeamLibraryPanel from "../components/TeamLibraryPanel";

export default function TeamView() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  return (
    <TeamLibraryPanel
      focusCaseId={params.get("focus")}
      onFocusConsumed={() =>
        navigate("/module/ai/uitest/team", { replace: true })
      }
    />
  );
}
