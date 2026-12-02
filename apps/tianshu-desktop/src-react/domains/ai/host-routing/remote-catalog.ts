/**
 * 远程适配器聚合薄壳（2026-12-02 按域拆分）：实现分居 adapters/ 四域文件
 * （catalog=model/provider/assistant/skill/workspace 配置清单、orchestration、
 * automation、library），本文件 re-export 保老 import 链——消费者零改动。
 * 曾为 1036 行 56 函数 8 域的杂物抽屉（认知成本审计 P2 治理项）。
 */
export * from "./adapters/catalog";
export * from "./adapters/orchestration";
export * from "./adapters/automation";
export * from "./adapters/library";
