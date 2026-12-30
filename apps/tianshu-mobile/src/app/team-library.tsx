import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert, FlatList, Pressable, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ArrowDownToLine } from "lucide-react-native";
import type { GraphLibraryEntry } from "@tianshu/protocol";

import { DetailSheet } from "@/components/DetailSheet";
import {
  entryNeedsConfirm,
  entryStateOf,
  type TeamLibraryState,
} from "@/logic/team-library-status";
import { formatAbsolute } from "@/logic/time";
import { toast } from "@/lib/toast-bus";
import { useConnectionsStore } from "@/store/connections.store";
import { useOrchestrationStore } from "@/store/orchestration.store";
import {
  useTeamLibraryStore,
  type PullActionOutcome,
} from "@/store/team-library.store";
import { useThemeColors } from "@/store/theme";

/** 五态徽标色（语义固定色，非主题强调色——GraphCard 六态同款手法） */
const STATE_STYLE: Record<TeamLibraryState, { fg: string; bg: string }> = {
  local: { fg: "#8E8E93", bg: "#8E8E9324" },
  synced: { fg: "#16a34a", bg: "#22c55e22" },
  localChanged: { fg: "#d97706", bg: "#f59e0b22" },
  centralAhead: { fg: "#2563eb", bg: "#3b82f622" },
  diverged: { fg: "#FF3B30", bg: "#FF3B3022" },
};

/** refsJson → 引用数（坏 JSON 容错 0——server 写入时按协议重建） */
function refCountOf(refsJson: string): number {
  try {
    const parsed: unknown = JSON.parse(refsJson);
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

/**
 * 团队工作流库（2026-12-30 移动端接入批）：中心库浏览（graphLibrary 能力
 * 门控）+ 五态标记 + 拉取（P-62 覆盖闸回弹确认 / §7.4 detach / 重绑清单
 * 免责——闸语义对齐桌面编排口）。拉取落地无头端自己的图库，成功后编排区
 * 图列表自动刷新。
 */
export default function TeamLibraryScreen() {
  const { t } = useTranslation(["orchestration"]);
  const colors = useThemeColors();
  const activeConnId = useConnectionsStore((s) => s.activeConnId);
  const capabilities = useConnectionsStore(
    (s) => (activeConnId ? s.capabilitiesByConn[activeConnId] : null) ?? null,
  );
  const hasLibrary = capabilities?.includes("graphLibrary") ?? false;
  const graphs = useOrchestrationStore((s) => s.graphs);
  const entries = useTeamLibraryStore((s) => s.entries);
  const loading = useTeamLibraryStore((s) => s.loading);
  const pullingId = useTeamLibraryStore((s) => s.pullingId);
  const lastRebind = useTeamLibraryStore((s) => s.lastRebind);
  const loadList = useTeamLibraryStore((s) => s.loadList);
  const pull = useTeamLibraryStore((s) => s.pull);
  const clearRebind = useTeamLibraryStore((s) => s.clearRebind);
  const [rebindOpen, setRebindOpen] = useState(false);

  useEffect(() => {
    if (hasLibrary) void loadList();
  }, [hasLibrary, loadList]);

  // 拉取成功后 store 记了重绑清单 → 开展示面板；关闭即收（一次性展示）
  useEffect(() => {
    if (lastRebind !== null) setRebindOpen(true);
  }, [lastRebind]);

  function blockedMessage(code: string, names: string[]): string {
    if (code === "GRAPH_LIB_CLOSURE_MISSING") {
      return t("orchestration:teamLibrary.blockedMissing", {
        names: names.join("、"),
      });
    }
    if (code === "GRAPH_LIB_CLOSURE_CYCLE") {
      return t("orchestration:teamLibrary.blockedCycle", {
        names: names.join("、"),
      });
    }
    if (code === "GRAPH_LIB_NOT_FOUND") {
      return t("orchestration:teamLibrary.blockedNotFound");
    }
    return t("orchestration:teamLibrary.blockedUnknown");
  }

  /** 拉取一次的结局分流（覆盖闸二次调用也走这里——confirmOverwrite 带上） */
  async function runPull(
    entry: Pick<GraphLibraryEntry, "id" | "name" | "version">,
    confirmOverwrite?: boolean,
  ): Promise<void> {
    const r: PullActionOutcome = await pull(entry, confirmOverwrite);
    switch (r.kind) {
      case "pulled":
        toast.info(
          t("orchestration:teamLibrary.pulledToast", {
            created: r.created,
            updated: r.updated,
          }),
        );
        return;
      case "needOverwriteConfirm":
        Alert.alert(
          t("orchestration:teamLibrary.overwriteConfirmTitle"),
          t("orchestration:teamLibrary.overwriteConfirmBody", {
            names: r.names.join("、"),
          }),
          [
            { text: t("orchestration:cancel"), style: "cancel" },
            {
              text: t("orchestration:teamLibrary.overwriteConfirmAction"),
              style: "destructive",
              onPress: () => {
                void runPull(entry, true);
              },
            },
          ],
          { cancelable: true },
        );
        return;
      case "detached":
        toast.info(t("orchestration:teamLibrary.detachedToast"));
        return;
      case "localChanged":
        toast.error(t("orchestration:teamLibrary.localChanged"));
        return;
      case "blocked":
        toast.error(blockedMessage(r.code, r.names));
        return;
      case "error":
        toast.error(r.message || t("orchestration:networkError"));
        return;
    }
  }

  /** 拉取入口：本地镜像有未同步改动先弹覆盖确认（P-58——这些状态下拉取
   *  会丢本地改动）；无改动直拉 */
  function handlePull(entry: GraphLibraryEntry): void {
    if (pullingId !== null) return;
    if (entryNeedsConfirm(entryStateOf(graphs, entry))) {
      Alert.alert(
        t("orchestration:teamLibrary.overwriteConfirmTitle"),
        t("orchestration:teamLibrary.overwriteConfirmBody", {
          names: mirrorNamesOf(graphs, entry.id),
        }),
        [
          { text: t("orchestration:cancel"), style: "cancel" },
          {
            text: t("orchestration:teamLibrary.overwriteConfirmAction"),
            style: "destructive",
            onPress: () => {
              void runPull(entry, true);
            },
          },
        ],
        { cancelable: true },
      );
      return;
    }
    void runPull(entry);
  }

  if (!activeConnId || !hasLibrary) {
    return (
      <SafeAreaView style={{ flex: 1 }} edges={["bottom"]}>
        <View className="flex-1 items-center justify-center bg-white px-6 dark:bg-black">
          <Text className="text-center text-sm text-label2 dark:text-[#EBEBF599]">
            {t("orchestration:teamLibrary.unsupported")}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  function renderEmpty() {
    return (
      <View className="flex-1 items-center justify-center gap-1 px-4">
        <Text className="text-sm text-label2 dark:text-[#EBEBF599]">
          {t("orchestration:teamLibrary.empty")}
        </Text>
        <Text className="text-xs text-label3 dark:text-[#EBEBF54D]">
          {t("orchestration:teamLibrary.emptyTip")}
        </Text>
      </View>
    );
  }

  function renderRow(item: GraphLibraryEntry) {
    const state = entryStateOf(graphs, item);
    const pulling = pullingId === item.id;
    const updatable =
      state === "centralAhead" ||
      state === "diverged" ||
      state === "localChanged";
    return (
      <View
        className={`bg-card px-4 py-3 dark:bg-[#1C1C1E] ${
          item.id === entries[entries.length - 1]?.id
            ? ""
            : "border-b border-sep dark:border-[#545458A6]"
        }`}
      >
        <View className="flex-row items-center gap-2">
          <Text
            numberOfLines={1}
            className="flex-1 text-base text-black dark:text-white"
          >
            {item.name}
          </Text>
          <View
            className="rounded px-1.5 py-0.5"
            style={{
              backgroundColor: STATE_STYLE[state ?? "local"].bg,
            }}
          >
            <Text
              className="text-xs font-medium"
              style={{ color: STATE_STYLE[state ?? "local"].fg }}
            >
              {t(
                `orchestration:teamLibrary.state${
                  (state ?? "local").charAt(0).toUpperCase() +
                  (state ?? "local").slice(1)
                }`,
              )}
            </Text>
          </View>
        </View>
        {item.description ? (
          <Text
            numberOfLines={2}
            className="mt-1 text-xs text-label2 dark:text-[#EBEBF599]"
          >
            {item.description}
          </Text>
        ) : null}
        <View className="mt-2 flex-row items-center gap-2">
          <Text className="text-xs text-label3 dark:text-[#EBEBF54D]">
            {t("orchestration:teamLibrary.modifiedBy", {
              name: item.lastModifiedBy,
              time: formatAbsolute(item.lastModifiedAt),
            })}
          </Text>
          <View className="flex-1" />
          <Text className="text-xs text-label3 dark:text-[#EBEBF54D]">
            {t("orchestration:teamLibrary.version", { version: item.version })}
          </Text>
          {refCountOf(item.refsJson) > 0 ? (
            <Text className="text-xs text-label3 dark:text-[#EBEBF54D]">
              {t("orchestration:teamLibrary.refs", {
                count: refCountOf(item.refsJson),
              })}
            </Text>
          ) : null}
          {state === "synced" ? (
            <Text className="text-xs text-label3 dark:text-[#EBEBF54D]">
              {t("orchestration:teamLibrary.pullLatest")}
            </Text>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(
                updatable
                  ? "orchestration:teamLibrary.pullUpdate"
                  : "orchestration:teamLibrary.pull",
              )}
              onPress={() => handlePull(item)}
              disabled={pulling}
              className="flex-row items-center gap-1 rounded-lg px-3 py-1.5"
              style={{
                backgroundColor: colors.primary,
                opacity: pulling ? 0.6 : 1,
              }}
            >
              <ArrowDownToLine size={13} color="#fff" />
              <Text className="text-sm text-white">
                {pulling
                  ? t("orchestration:teamLibrary.pulling")
                  : t(
                      updatable
                        ? "orchestration:teamLibrary.pullUpdate"
                        : "orchestration:teamLibrary.pull",
                    )}
              </Text>
            </Pressable>
          )}
        </View>
      </View>
    );
  }

  return (
    <SafeAreaView style={{ flex: 1 }} edges={["bottom"]}>
      <View className="flex-1 bg-grouped dark:bg-black">
        <FlatList
          data={entries}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => renderRow(item)}
          onRefresh={() => void loadList()}
          refreshing={loading}
          contentContainerStyle={{
            flexGrow: entries.length === 0 ? 1 : 0,
            margin: 16,
            overflow: "hidden",
            borderRadius: 16,
          }}
          ListEmptyComponent={renderEmpty}
        />
        <DetailSheet
          visible={rebindOpen && lastRebind !== null}
          title={t("orchestration:teamLibrary.rebindTitle")}
          onClose={() => {
            setRebindOpen(false);
            clearRebind();
          }}
        >
          <Text className="mb-2 text-xs text-label2 dark:text-[#EBEBF599]">
            {t("orchestration:teamLibrary.rebindHint")}
          </Text>
          {lastRebind?.hits.map((hit, i) => (
            <Text
              key={`${hit.graphId}-${hit.nodeName}-${i}`}
              className="mb-1 text-sm text-black dark:text-white"
            >
              {t("orchestration:teamLibrary.rebindItem", {
                graph: hit.graphName,
                node: hit.nodeName,
                kind: t(`orchestration:teamLibrary.rebindKind.${hit.kind}`),
                status: hit.hit
                  ? t("orchestration:teamLibrary.rebindHit")
                  : t("orchestration:teamLibrary.rebindMiss"),
              })}
            </Text>
          ))}
        </DetailSheet>
      </View>
    </SafeAreaView>
  );
}

/** 本机镜像行名（覆盖确认点名——(userId, centralId) 唯一，至多一行） */
function mirrorNamesOf(
  graphs: { id: number; name: string; centralId?: string | null }[],
  centralId: string,
): string[] {
  return graphs.filter((g) => g.centralId === centralId).map((g) => g.name);
}
