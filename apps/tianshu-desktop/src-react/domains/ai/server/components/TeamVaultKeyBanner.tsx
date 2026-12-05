/**
 * 团队密钥降级警示条（AR-T4，spec 2026-12-05-audit-remediation §4）：
 * 被控端 /info 与 server.connected 上报 teamVaultKey.degraded=true 时
 * 主机页常驻——env 缺省下团队凭据以 hex:v1: 明文形态落库，库文件外流
 * 不在防护内（Ruling 对称性：显式坏配置启动即拒，静默缺省此前零可见）。
 * 缺省（老被控端未上报/探测失败）不出条——与 protocolVersion 缺省不
 * 告警同口径。source 五形态（env/env-invalid/stored/stored-corrupt/
 * unconfigured）经 title tooltip 细分，语义单源 server vault-key.ts。
 */
import { useTranslation } from "react-i18next";
import { ShieldAlert } from "lucide-react";

import type { ConnectionView } from "../api/server.api";

export default function TeamVaultKeyBanner({
  connection,
}: {
  connection: ConnectionView;
}) {
  const { t } = useTranslation(["ai"]);
  if (!connection.teamVaultKey?.degraded) return null;
  return (
    <div
      data-testid="team-vault-degraded-banner"
      title={t("ai:server.teamVault.sourceTitle", {
        source: connection.teamVaultKey.source,
      })}
      className="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary-subtle px-3 py-2 text-xs text-primary"
    >
      <ShieldAlert className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">
        <span className="font-medium">
          {t("ai:server.teamVault.degradedTitle")}
        </span>
        <span className="ml-1 text-primary/80">
          {t("ai:server.teamVault.degradedBody")}
        </span>
      </div>
    </div>
  );
}
