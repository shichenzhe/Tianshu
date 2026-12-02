/** database 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt } from "../../graph-prompt";
import { type DatabaseNode } from "../../graph-schema";
import { ResolveDataSourceResult, ResolvedDataSource } from "../ports";
// subflow 递归语义的本质环（handler → 编排入口）：函数声明提升 + 晚调用，运行时安全
import { graphExecutor } from "../executor";

import {
  GraphNodeFailure,
  retryAsync,
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** 数据源解析结果的 handler 侧适配：失败判别 → 节点失败（GraphNodeFailure
 * 归 executor 侧类型，resolver 零环依赖）；null = 无引用走裸配置 */
export function resolveDataSourceResult(
  result: ResolveDataSourceResult | null,
  nodeId: string,
): ResolvedDataSource | null {
  if (result === null) {
    return null;
  }
  if (!result.ok) {
    throw new GraphNodeFailure(nodeId, result.code, result.message);
  }
  return result.config;
}

/** database 参数的「单一 input 引用」形态（typed 直通判定）：整段恰为
 *  {{input.x}} 而无拼接文本（切片 D） */
export const DIRECT_INPUT_REF = /^\{\{input\.([A-Za-z0-9_]+)\}\}$/;

/** dataSourceId 解析（desktop 独有面收敛）：resolveDataSource port 在场
 * 即走宿主解析（desktop=元库行+password 密文解密）；缺席（server 等宿主
 * 未注入）时无引用恒 null 走裸配置零变化，带引用显式报
 * datasource_unsupported_host（A3 Task 1 裁定：server 副本原静默忽略
 * 引用，收编后显式报错防凭据悄悄丢失——装配层注入 port 即恢复语义） */
export async function resolveNodeDataSource(
  node: Pick<DatabaseNode, "id" | "dataSourceId">,
  userId: number,
): Promise<ResolveDataSourceResult | null> {
  const port = graphExecutor().resolveDataSource;
  if (port) {
    return port({ dataSourceId: node.dataSourceId, userId });
  }
  if (node.dataSourceId !== undefined) {
    throw new GraphNodeFailure(
      node.id,
      "datasource_unsupported_host",
      `数据源引用在当前宿主不可用（未装配 resolveDataSource）: id=${node.dataSourceId}`,
    );
  }
  return null;
}

/** 数据库节点 handler：连接参数/SQL/params 全渲染 → runDatabaseQuery →
 * 结果 JSON 为 output（SELECT 行数组 / 写操作 affectedRows）。数据源引用
 * （切片 B 2026-10-29）：dataSourceId 指向元库 dataSourceConfig——执行层
 * 解析出连接字段并覆盖节点裸配置（引用优先，两者并存），凭据不进图
 * 定义/画布/聊天上下文（graph JSON 与运行记录只有 id） */
export function makeDatabaseNodeHandler(
  node: DatabaseNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    // 节点标签（运行记录 input 列）：裸配置先行，数据源引用解析成功后
    // 覆盖为配置面的 engine/database（catch 侧也引用，故 try 外声明）
    let label = `${node.engine}:${node.database || node.sqlitePath}`;
    try {
      const ds = resolveDataSourceResult(
        await resolveNodeDataSource(node, ctx.userId),
        node.id,
      );
      if (ds) {
        label = `${ds.engine}:${ds.database}`;
      }
      const render = (text: string) =>
        renderNodePrompt(text, {
          inputs: state.inputs,
          nodes: state.nodes,
          now: ctx.now,
        });
      // 批量模式：batchSource 渲染后解析为二维参数数组（非数组/非二维 →
      // db_batch_invalid，与单语句 params 互不影响）
      let batchRows: string[][] | null = null;
      const batchRaw = render(node.batchSource ?? "");
      if (batchRaw.trim() !== "") {
        try {
          const parsed: unknown = JSON.parse(batchRaw);
          if (
            Array.isArray(parsed) &&
            parsed.every((row) => Array.isArray(row))
          ) {
            batchRows = (parsed as unknown[][]).map((row) =>
              row.map((cell) => String(cell ?? "")),
            );
          }
        } catch {
          // 非法 JSON 统一走下方报错
        }
        if (batchRows === null) {
          throw new GraphNodeFailure(
            node.id,
            "db_batch_invalid",
            '批量数据须为二维参数数组的 JSON（如 [[1,"a"],[2,"b"]]）',
          );
        }
      }
      const result = await retryAsync(
        () =>
          graphExecutor().runDatabaseQuery({
            engine: ds?.engine ?? node.engine,
            sqlitePath: render(node.sqlitePath),
            host: ds?.host ?? render(node.host),
            port: ds?.port ?? node.port,
            database: ds?.database ?? render(node.database),
            username: ds?.username ?? render(node.username),
            password: ds?.password ?? render(node.password),
            ssl: ds?.ssl ?? false,
            sql: render(node.sql),
            // typed 直通（切片 D）：param 模板恰为单一 input 引用（如
            // "{{input.amount}}"）且值为 number/boolean 时原生透传驱动
            // （pg/sqlite 原生支持，SQL 内不再依赖 CAST 兜底）；其余
            // （拼字模板/节点引用/纯文本）走渲染串——模板替换语义不变
            params: node.params.map((param) => {
              const direct = DIRECT_INPUT_REF.exec(param.trim());
              const hit = direct ? state.inputs[direct[1]] : undefined;
              return typeof hit === "number" || typeof hit === "boolean"
                ? hit
                : render(param);
            }),
            maxRows: node.maxRows ?? 1_000,
            batchRows,
            ctx,
          }),
        node.retries,
      );
      const output = graphExecutor().formatDbResult(
        result,
        node.maxRows ?? 1_000,
      );
      await writeNodeRecord(ctx, node, label, output, startedAt);
      ctx.trace.push(traceSuccess(node, startedAt, { output }));
      return toNodeUpdate(node.id, { output });
    } catch (e) {
      // DbError（db-client 定义）→ 结构化节点失败码；其余走通用归因
      const failure =
        e !== null && typeof e === "object" && e.constructor?.name === "DbError"
          ? new GraphNodeFailure(
              node.id,
              (e as { code: string }).code,
              (e as { message: string }).message,
            )
          : toNodeFailure(node, e);
      await writeNodeFailureRecord(ctx, node, label, failure, startedAt);
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}
