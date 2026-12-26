// src-react/domains/ai/orchestration/components/graph-list-toolbar.tsx
/**
 * 工作流列表的工具栏（工作流列表第 1 批：列表表格化时自 GraphListView 抽出）：
 * 新建入口三段（新建 / 模板下拉 / 导入）、有图才出的「批量管理」、右端的搜索框。
 * 远程主机下导入与批量导出只会报错，两个入口都不出。
 * 这里不持状态：回调都由页面给；模板下拉是页面渲染好的节点（经 prop 传进来，免得
 * 两个文件互相 import）。搜索框与输入法合成处理引 uitest 域的 SearchBox 与
 * SearchInputState——文字、写回、合成与失焦的回调都在页面给的搜索状态里。
 */
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ListChecks, Plus, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SearchBox } from "@/domains/ai/uitest/components/search-box";
import { HOVER_CLASS } from "@/domains/ai/uitest/components/ui-classes";
import type { SearchInputState } from "@/domains/ai/uitest/hooks/use-search-input";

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

export function GraphListToolbar(props: GraphListToolbarProps) {
  return (
    <div className="flex items-center gap-2">
      <CreationButtons
        remote={props.remote}
        onCreate={props.onCreate}
        onImport={props.onImport}
        templateMenu={props.templateMenu}
      />
      {props.graphCount > 0 && !props.remote && (
        <BatchModeButton
          batchMode={props.batchMode}
          onToggle={props.onToggleBatch}
        />
      )}
      <GraphSearchBox search={props.search} />
    </div>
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
