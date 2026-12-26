/**
 * 降级条目判定的叶子模块（工作流列表第 3 批，2026-12-26）：自 node-support.ts
 * 原样搬出，零运行时依赖——桌面 uitest E2E 冒烟的 core shim 只拷得进无依赖的
 * 纯函数（node-support 拖着 langgraph 与整个执行核），而迁移步骤
 * （migrations/steps.ts 的 v21 回填）要从包主入口取它。唯一的依赖是对
 * ./node-support 的类型引用（type-only，擦除后不留运行时边）；node-support
 * 原位再导出，既有引用方不动。
 * 注：本注释不写导入语句的英文关键字——uitest E2E 的模块图守卫用多行正则取
 * 导入说明符（只认 ASCII 分号），注释里的那个词会把下面这条 type-only 引用
 * 误读成运行时导入，把 node-support 的整片闭包错拉进「零不可擦除语法」的检查。
 */
import type { TraceEntry } from "./node-support";

/** success 且带 fallback 才是降级（失败轮、跳过轮都不算）。渲染层的
 *  trace-degrade.ts 有同一条规则的 isDegradedEntry——桌面侧有一条用例钉两份一致 */
export function isDegradedTraceEntry(
  entry: Pick<TraceEntry, "status" | "fallback">,
): boolean {
  return entry.status === "success" && Boolean(entry.fallback);
}
