/**
 * 工作流列表行上的两个异步动作（工作流列表第 1 批：列表表格化时自退役的
 * GraphRow 抽出）。返回的函数都以行为目标，由表格的行传图调用。
 * - useGraphToggle：启用开关——切库 → 失效 ["orchestration","graphs"] → 成功
 *   提示；失败提示读取失败。
 * - useGraphExport：「导出 JSON」——主进程另存对话框，取消返回 null（静默）；
 *   落盘路径非空才提示；抛错（含远程态门控的拒绝）提示导出失败。
 */
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { GraphApi, type GraphRecord } from "../api/orchestration.api";

/** 启用开关的下一次取值 → 切库 */
export type GraphToggleHandler = (next: boolean) => Promise<void>;

/** 把一张图导出成 JSON 文件 */
export type GraphExportHandler = (graph: GraphRecord) => Promise<void>;

/** 导出载荷：与 GraphApi.exportWorkflow 的入参同一形状 */
type ExportPayload = Parameters<typeof GraphApi.exportWorkflow>[0];

/** 未知异常 → 提示里的 message */
function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 图 → 导出载荷（名称 / 描述 / 图的 JSON） */
function exportPayload(graph: GraphRecord): ExportPayload {
  return {
    name: graph.name,
    description: graph.description,
    graphJson: graph.graphJson,
  };
}

/** 列表行上启用开关的动作：切库后失效列表查询（行上的开关跟着库内值走） */
export function useGraphToggle(graphId: number): GraphToggleHandler {
  const { t } = useTranslation(["chat"]);
  const queryClient = useQueryClient();
  return async (next) => {
    try {
      await GraphApi.toggle(graphId, next);
      await queryClient.invalidateQueries({
        queryKey: ["orchestration", "graphs"],
      });
      toast.success(
        t(next ? "chat:orchestration.enabled" : "chat:orchestration.disabled"),
      );
    } catch (e) {
      toast.error(
        t("chat:orchestration.loadFailed", { message: errorMessage(e) }),
      );
    }
  };
}

/** 列表行上「导出 JSON」的动作：取消静默，落盘后提示路径 */
export function useGraphExport(): GraphExportHandler {
  const { t } = useTranslation(["chat"]);
  return async (graph) => {
    try {
      const path = await GraphApi.exportWorkflow(exportPayload(graph));
      if (path) {
        toast.success(t("chat:orchestration.exported", { path }));
      }
    } catch (e) {
      toast.error(
        t("chat:orchestration.exportFailed", { message: errorMessage(e) }),
      );
    }
  };
}
