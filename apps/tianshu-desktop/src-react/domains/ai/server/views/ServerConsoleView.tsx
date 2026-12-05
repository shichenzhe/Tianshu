// src-react/domains/ai/server/views/ServerConsoleView.tsx
/**
 * 「主机」页（T17/T18；HD-P2c/P3b/P3d 收敛）：连接管理为主体——
 * 无编排能力时列表居中独占（HD-P3d 去冗余：详情卡/上下文条与列表行
 * 三重重复信息全删）；选中无头端（capabilities 含 graph）才展开右栏
 * 编排遥控（GraphPanel + AutomationPanel——单 UI 无等价物）。团队批
 * T5：上报含 team 能力的连接挂成员管理面板（TeamPanel——teamInfo 探测
 * 驱动五态，两布局各有挂点）。会话/
 * 聊天与模型配置遥控已由单 UI（HostSwitcher + api 主机路由 +
 * providerSave 写面）取代。capability 判定用连接运行时上报值，勿
 * import CAPABILITIES 常量做客户端判定。
 * 选中 relay 连接置指纹核对卡（P0-1 TOFU 确认仪式）：常显当前指纹 +
 * 待确认警示 + 核对确认动作（两布局各有挂点）。
 * 页面标题经 usePageHeader 迁入 TopBar 中段。
 */
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import ServerApi, { onRemoteEvent } from "../api/server.api";
import ConnectionList from "../components/ConnectionList";
import { CONNECTIONS_QUERY_KEY } from "../components/ConnectionDialog";
import E2eFingerprintCard from "../components/E2eFingerprintCard";
import GraphPanel from "../components/GraphPanel";
import AutomationPanel from "../components/AutomationPanel";
import TeamPanel from "../components/TeamPanel";
import TeamVaultKeyBanner from "../components/TeamVaultKeyBanner";
import BridgeApprovalCard from "../components/BridgeApprovalCard";
import MonitorSummaryCard from "../components/MonitorSummaryCard";
import { usePageHeader } from "@/components/layout/page-header.store";

export default function ServerConsoleView() {
  const { t } = useTranslation(["ai"]);
  const queryClient = useQueryClient();
  const [selectedConnId, setSelectedConnId] = useState<string | null>(null);

  // 初始选中粘性活动连接（后端 option 持久化的 activeConnId）
  const connectionsQuery = useQuery({
    queryKey: CONNECTIONS_QUERY_KEY,
    queryFn: () => ServerApi.listConnections(),
    refetchInterval: 5_000,
  });

  useEffect(() => {
    if (selectedConnId !== null) return;
    const active = connectionsQuery.data?.activeConnId;
    if (active) setSelectedConnId(active);
  }, [connectionsQuery.data, selectedConnId]);

  // 编排能力门控（Ruling 11）：无头端（capabilities 含 graph）才展开
  // 右栏遥控；桌面被控端/普通直连无此面——列表居中独占
  const selectedConnection = connectionsQuery.data?.connections.find(
    (c) => c.id === selectedConnId,
  );
  const graphCapable = (selectedConnection?.capabilities ?? []).includes(
    "graph",
  );
  // 用量监控能力门控（P0-1）：连接运行时上报含 monitor 才挂摘要卡
  // （两端被控面均含该位；判定用上报值勿 import CAPABILITIES 常量）
  const monitorCapable = (selectedConnection?.capabilities ?? []).includes(
    "monitor",
  );
  // 团队成员管理面门控（团队批 T5）：连接运行时上报含 team 才挂面板
  // （无头端专属能力；无 team 能力入口全隐——面板内再由 teamInfo 分五态）
  const teamCapable = (selectedConnection?.capabilities ?? []).includes("team");

  // 重连全量刷新（spec §13 项 2）：server.connected 下发渲染层——连接态
  // 即时刷新（免等 5s 轮询；会话/消息缓存失效重取在 HostSwitcher 侧承接）
  useEffect(() => {
    if (selectedConnId === null) return;
    return onRemoteEvent(selectedConnId, (event) => {
      if (event.type === "server.connected") {
        void queryClient.invalidateQueries({
          queryKey: ["server", "connections"],
        });
      }
    });
  }, [selectedConnId, queryClient]);

  // 页面顶行（TopBar 中段）：标题迁入（同 ProviderSettingsView 口径）
  usePageHeader({
    title: (
      <h2 className="truncate text-sm font-medium text-foreground">
        {t("ai:server.pageTitle")}
      </h2>
    ),
  });

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* 桥审批卡（TB-T2，spec §4.2）：无头端 write 桥调用在本机执行前的
          人工门——广播事件无连接定向，置顶常挂（无待办时零渲染） */}
      <BridgeApprovalCard />
      {/* 团队密钥降级警示条（AR-T4）：选中连接上报 degraded=true 时常驻
          （env 缺省明文形态——库文件外流不在防护内）；缺省零渲染 */}
      {selectedConnection ? (
        <TeamVaultKeyBanner connection={selectedConnection} />
      ) : null}
      <div className="flex min-h-0 flex-1">
        {graphCapable && selectedConnId ? (
          <>
            <ConnectionList
              className="w-72 shrink-0 border-r border-border/50"
              selectedConnId={selectedConnId}
              onSelect={setSelectedConnId}
            />
            {/* 编排遥控区（GA-T8 Ruling 11）：用量摘要 + graph 面板 +
                automation 面板 */}
            <div
              data-testid="orchestration-area"
              className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3"
            >
              {selectedConnection?.mode === "relay" && selectedConnId ? (
                <E2eFingerprintCard connection={selectedConnection} />
              ) : null}
              {monitorCapable ? (
                <MonitorSummaryCard connId={selectedConnId} />
              ) : null}
              <GraphPanel connId={selectedConnId} />
              <AutomationPanel connId={selectedConnId} />
              {teamCapable && selectedConnection ? (
                <TeamPanel connection={selectedConnection} />
              ) : null}
            </div>
          </>
        ) : (
          // 无编排面（HD-P3e）：列表平铺（max-w 居中限宽）——无外层卡、
          // 无内部滚动条，页面文档流自滚；主机管理即页面主体（monitor
          // 能力在场时摘要卡居中列于列表上方——远程主机用量桌面遥看）
          <div className="mx-auto flex w-full max-w-lg flex-col gap-3 py-4">
            {selectedConnection?.mode === "relay" ? (
              <E2eFingerprintCard connection={selectedConnection} />
            ) : null}
            {monitorCapable && selectedConnId ? (
              <MonitorSummaryCard connId={selectedConnId} />
            ) : null}
            {teamCapable && selectedConnection ? (
              <TeamPanel connection={selectedConnection} />
            ) : null}
            <ConnectionList
              variant="page"
              selectedConnId={selectedConnId}
              onSelect={setSelectedConnId}
            />
          </div>
        )}
      </div>
    </div>
  );
}
