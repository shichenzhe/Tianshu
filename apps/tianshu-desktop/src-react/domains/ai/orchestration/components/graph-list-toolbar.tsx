// src-react/domains/ai/orchestration/components/graph-list-toolbar.tsx
/**
 * 工作流列表的工具栏（工作流列表第 1 批：列表表格化时自 GraphListView 抽出）：
 * 新建入口三段（新建 / 模板下拉 / 导入）、有图才出的「批量管理」、右端的搜索框。
 * 远程主机下导入与批量导出只会报错，两个入口都不出。
 * 这里不持状态：回调都由页面给；模板下拉是页面渲染好的节点（经 prop 传进来，免得
 * 两个文件互相 import）。搜索框与输入法合成处理引 uitest 域的 SearchBox 与
 * SearchInputState——文字、写回、合成与失焦的回调都在页面给的搜索状态里。
 * 「从团队拉取」（工作流团队共享批 Task 7，裁定 P-17）只在本地主机出：远程主机的
 * 工作流不出共享面（设计 §8）；没连接 / 旧服务端由页面在按钮回调里 toast。
 */
import type { ReactNode, Ref } from "react";
import { useTranslation } from "react-i18next";
import { CloudDownload, ListChecks, Plus, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SearchBox } from "@/domains/ai/uitest/components/search-box";
import { HOVER_CLASS } from "@/domains/ai/uitest/components/ui-classes";
import type { SearchInputState } from "@/domains/ai/uitest/hooks/use-search-input";
import { TEAM_KEYS } from "../lib/graph-team-messages";

export interface GraphListToolbarProps {
  /** 库内的图数（搜索过滤之前的）：有图才出「批量管理」 */
  graphCount: number;
  /** 远程主机：不出「导入」与「批量管理」（两个入口在那头只会报错） */
  remote: boolean;
  batchMode: boolean;
  onCreate: () => void;
  onImport: () => void;
  /** 进出批量模式 */
  onToggleBatch: () => void;
  /** 「从团队拉取」：打开中心工作流库浏览（给了且不在远程主机才出） */
  onPull?: () => void;
  /** 「从团队拉取」按钮的元素（对话框关框后焦点还给它） */
  pullButtonRef?: Ref<HTMLButtonElement>;
  /** 「从团队拉取」禁用（团队连接清单还在读——此刻点了只能被 toast「没连接」） */
  pullDisabled?: boolean;
  /** 模板创建下拉（页面渲染好传进来） */
  templateMenu: ReactNode;
  search: SearchInputState;
}

interface CreationProps {
  remote: boolean;
  onCreate: () => void;
  onImport: () => void;
  templateMenu: ReactNode;
}

interface BatchModeButtonProps {
  batchMode: boolean;
  onToggle: () => void;
}

/** 「从团队拉取」与「批量管理」两个入口的入参（都只在本地主机出） */
type ListActionsProps = Pick<
  GraphListToolbarProps,
  | "graphCount"
  | "remote"
  | "batchMode"
  | "onToggleBatch"
  | "onPull"
  | "pullButtonRef"
  | "pullDisabled"
>;

export function GraphListToolbar(props: GraphListToolbarProps) {
  return (
    <div className="flex items-center gap-2">
      <CreationButtons
        remote={props.remote}
        onCreate={props.onCreate}
        onImport={props.onImport}
        templateMenu={props.templateMenu}
      />
      <ListActions {...props} />
      <GraphSearchBox search={props.search} />
    </div>
  );
}

/** 新建入口之后、搜索框之前：「从团队拉取」（页面给了入口）与「批量管理」（有图） */
function ListActions(props: ListActionsProps) {
  return (
    <>
      {!props.remote && props.onPull && (
        <TeamPullButton
          ref={props.pullButtonRef}
          onPull={props.onPull}
          disabled={props.pullDisabled}
        />
      )}
      {props.graphCount > 0 && !props.remote && (
        <BatchModeButton
          batchMode={props.batchMode}
          onToggle={props.onToggleBatch}
        />
      )}
    </>
  );
}

interface TeamPullButtonProps {
  onPull: () => void;
  /** 对话框关框后焦点还到这颗按钮 */
  ref?: Ref<HTMLButtonElement>;
  /** 团队连接清单还在读时禁用 */
  disabled?: boolean;
}

/** 「从团队拉取」：打开中心工作流库浏览（次级按钮，悬停效果走规范那一串）。
 *  ref 给页面：对话框关框后焦点还到这颗按钮（空态与工具栏两处各一颗，互斥出现） */
export function TeamPullButton({ onPull, ref, disabled }: TeamPullButtonProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <Button
      ref={ref}
      variant="outline"
      size="sm"
      className={HOVER_CLASS}
      disabled={disabled}
      onClick={onPull}
    >
      <CloudDownload className="h-4 w-4 mr-1" />
      {t(`${TEAM_KEYS}.pullAction`)}
    </Button>
  );
}

/** 新建入口三段：新建（空白图直接进编辑器）、模板下拉、导入（远程主机下不出） */
function CreationButtons({
  remote,
  onCreate,
  onImport,
  templateMenu,
}: CreationProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      <Button size="sm" onClick={onCreate}>
        <Plus className="h-4 w-4 mr-1" />
        {t("chat:orchestration.new")}
      </Button>
      {templateMenu}
      {!remote && <ImportButton onImport={onImport} />}
    </>
  );
}

/** 导入：选文件与建库都是本机的事（本地文件系统 + 本地库语义），远程主机下
 *  被 GraphApi 的门控拦下、只会报错 */
function ImportButton({ onImport }: { onImport: () => void }) {
  const { t } = useTranslation(["chat"]);
  return (
    <Button variant="outline" size="sm" onClick={onImport}>
      <Upload className="h-4 w-4 mr-1" />
      {t("chat:orchestration.importAction")}
    </Button>
  );
}

/** 「批量管理」的开关：批量态是实心按钮、文案换成「退出批量」 */
function BatchModeButton({ batchMode, onToggle }: BatchModeButtonProps) {
  const { t } = useTranslation(["chat"]);
  return (
    <Button
      variant={batchMode ? "default" : "outline"}
      size="sm"
      className={batchMode ? "" : HOVER_CLASS}
      onClick={onToggle}
    >
      <ListChecks className="h-4 w-4 mr-1" />
      {t(
        batchMode
          ? "chat:orchestration.batchExit"
          : "chat:orchestration.batchManage",
      )}
    </Button>
  );
}

/** 搜索框：占位与可访问名是同一句文案；受控值与合成 / 失焦回调都取自搜索状态 */
function GraphSearchBox({ search }: { search: SearchInputState }) {
  const { t } = useTranslation(["chat"]);
  const placeholder = t("chat:orchestration.searchPlaceholder");
  return (
    <div className="ml-auto w-64">
      <SearchBox
        value={search.text}
        onChange={search.onChange}
        onCompositionStart={search.onCompositionStart}
        onCompositionEnd={search.onCompositionEnd}
        onBlur={search.onBlur}
        placeholder={placeholder}
        label={placeholder}
      />
    </div>
  );
}
