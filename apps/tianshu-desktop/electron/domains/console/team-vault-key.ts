// 团队密钥降级态 wire 契约（AR-T4，spec 2026-12-05-audit-remediation §4）：
// 被控端 /info 与 server.connected 首帧上报；缺省 = 老被控端未上报或探测
// 失败（不告警——与 protocolVersion 缺省口径同）。source 五形态语义单源
// 在 server src/modules/team/vault-key.ts（env / env-invalid / stored /
// stored-corrupt / unconfigured），控制端类型面宽松 string（跨端演进不炸）；
// 消费面只看 degraded（UI 警示条开关），source 供 tooltip 细分。
// 独立小模块（不 import connections/transport）：两侧（连接注册表与
// relay transport 合成帧）共用且零依赖，避免类型/守卫重复三处。
export interface TeamVaultKeyStatusWire {
  source: string;
  degraded: boolean;
}

/** 载荷形状复核（防御未知被控端）：source 字符串 + degraded 布林 */
export function isTeamVaultKeyStatus(
  value: unknown,
): value is TeamVaultKeyStatusWire {
  if (typeof value !== "object" || value === null) return false;
  const v = value as { source?: unknown; degraded?: unknown };
  return typeof v.source === "string" && typeof v.degraded === "boolean";
}
