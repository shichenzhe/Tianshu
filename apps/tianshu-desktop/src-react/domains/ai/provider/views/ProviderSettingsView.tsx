/**
 * AI 服务商管理：主从双栏（左列服务商列表 + 右栏详情/模型管理，
 * 连通性测试/编辑/删除、远端模型拉取导入）
 */
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Plus, ShieldAlert } from "lucide-react";

import { usePageHeader } from "@/components/layout/page-header.store";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import ProviderApi, { type ProviderRecord } from "../../api/provider.api";
import ModelApi, {
  type BenchModelResult,
  type ModelBenchMetrics,
  type ModelRecord,
} from "../../api/model.api";
import type { ModelSortMode } from "../components/ModelList";
import ProviderDialog from "../components/ProviderDialog";
import ModelDialog from "../components/ModelDialog";
import RemoteModelImportDialog from "../components/RemoteModelImportDialog";
import ProviderList from "../components/ProviderList";
import ProviderDetail from "../components/ProviderDetail";
import { mapIpcError } from "../../chat/lib/error-message";
import { useHostStore } from "../../host-routing/host.store";
import { SecurityApi } from "@/domains/security/api/security.api";

const PROVIDERS_KEY = ["providers"] as const;
const MODELS_KEY = ["models"] as const;
const MASTER_KEY_STATUS_KEY = ["security", "masterKeyStatus"] as const;

export default function ProviderSettingsView() {
  const { t } = useTranslation(["ai", "common", "settings"]);
  const queryClient = useQueryClient();
  const providersQuery = useQuery({
    queryKey: PROVIDERS_KEY,
    queryFn: () => ProviderApi.list(),
  });
  const modelsQuery = useQuery({
    queryKey: MODELS_KEY,
    queryFn: () => ModelApi.listAll(),
  });
  // 加密降级状态（批1A）：主密钥 hex 明文降级（safeStorage 不可用，典型
  // Linux 无 keychain）时本机密钥仅信封加密、挡库文件外流不挡同机用户
  // 上下文——服务商页是密钥落库页，警示条在此透出
  const masterKeyStatusQuery = useQuery({
    queryKey: MASTER_KEY_STATUS_KEY,
    queryFn: () => SecurityApi.masterKeyStatus(),
  });
  const encryptDegraded = masterKeyStatusQuery.data?.degraded === true;

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [providerDialogOpen, setProviderDialogOpen] = useState(false);
  const [editingProvider, setEditingProvider] = useState<ProviderRecord>();
  const [modelDialog, setModelDialog] = useState<{
    providerId: number;
    editing?: ModelRecord;
  } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [deletingProvider, setDeletingProvider] =
    useState<ProviderRecord | null>(null);
  const [deletingModel, setDeletingModel] = useState<ModelRecord | null>(null);
  const [testingModelId, setTestingModelId] = useState<number | null>(null);
  // 测速（批5 §6 项 4）：结果内存态（id → bench），不落库不进 query 缓存
  const [benchById, setBenchById] = useState<Record<number, ModelBenchMetrics>>(
    {},
  );
  const [benchingModelId, setBenchingModelId] = useState<number | null>(null);
  const [modelSortMode, setModelSortMode] = useState<ModelSortMode>("default");

  const providers = providersQuery.data ?? [];
  const models = modelsQuery.data ?? [];
  const modelCounts = useMemo(
    () =>
      models.reduce(
        (m, x) => m.set(x.providerId, (m.get(x.providerId) ?? 0) + 1),
        new Map<number, number>(),
      ),
    [models],
  );
  const selected = providers.find((p) => p.id === selectedId) ?? null;
  // 入口直达参数（?model=<编号>）：消费后由下方 effect 从地址里清掉
  const [searchParams, setSearchParams] = useSearchParams();
  const deepLinkModelId = searchParams.get("model");

  // 默认选中：数据就绪且未选中（或选中项已不存在）→ 首个
  useEffect(() => {
    if (providers.length > 0 && !providers.some((p) => p.id === selectedId)) {
      setSelectedId(providers[0].id);
    }
  }, [providers, selectedId]);

  const openCreate = () => {
    setEditingProvider(undefined);
    setProviderDialogOpen(true);
  };

  const openEdit = (provider: ProviderRecord) => {
    setEditingProvider(provider);
    setProviderDialogOpen(true);
  };

  const openAddModel = (providerId: number) => {
    setModelDialog({ providerId });
  };

  const openEditModel = (model: ModelRecord) => {
    setModelDialog({ providerId: model.providerId, editing: model });
  };

  const invalidateProviderData = async () => {
    await queryClient.invalidateQueries({ queryKey: PROVIDERS_KEY });
    await queryClient.invalidateQueries({ queryKey: MODELS_KEY });
  };

  const handleError = (e: unknown) => {
    toast.error(mapIpcError(e));
  };

  // 远程桌面被控端只读（HD-P3a）：provider save 端点仅无头端有（caps.graph
  // 判定——与 ProviderPanel editable 同口径）；只读态写回调轻提示不放行
  // （防远端 404 误导排障）
  const activeHost = useHostStore((s) => s.activeHost);
  const caps = useHostStore((s) => s.caps);
  const remoteReadOnly = activeHost.kind === "remote" && !caps.graph;
  const guardWrite =
    <A extends unknown[]>(
      action: (...args: A) => unknown,
    ): ((...args: A) => unknown) =>
    (...args) => {
      if (remoteReadOnly) {
        toast.info(t("ai:provider.remoteReadOnly"));
        return undefined;
      }
      return action(...args);
    };

  // 入口直达（输出长度上限设计 §5.9）：?model=<编号> → 等模型列表就绪，选中
  // 其服务商并打开编辑弹窗（远程只读按 guardWrite 口径 toast），然后把这个参数
  // 从地址里去掉（replace，不留在历史里）；指向不存在的模型不打开、参数照样
  // 清掉（免得地址一直挂着一个每次挂载都重触发的参数）。模型列表读取失败时
  // 同样清掉——不清的话它会一直挂在地址上，等之后某次重取成功时突然弹出弹窗
  useEffect(() => {
    if (deepLinkModelId === null) {
      return;
    }
    if (modelsQuery.data === undefined && !modelsQuery.isError) {
      return;
    }
    const target = modelsQuery.data?.find(
      (m) => m.id === Number(deepLinkModelId),
    );
    if (target) {
      setSelectedId(target.providerId);
      guardWrite(openEditModel)(target);
    }
    const next = new URLSearchParams(searchParams);
    next.delete("model");
    setSearchParams(next, { replace: true });
  }, [deepLinkModelId, modelsQuery.data, modelsQuery.isError]);

  const toggleEnabled = async (provider: ProviderRecord, enabled: boolean) => {
    if (remoteReadOnly) {
      toast.info(t("ai:provider.remoteReadOnly"));
      return;
    }
    try {
      await ProviderApi.update({ id: provider.id, enabled });
      await queryClient.invalidateQueries({ queryKey: PROVIDERS_KEY });
    } catch (e) {
      handleError(e);
    }
  };

  /** 模型开关：乐观翻转 → update → 失败回滚 + toast（spec §5） */
  const handleToggleModel = async (model: ModelRecord, enabled: boolean) => {
    if (remoteReadOnly) {
      toast.info(t("ai:provider.remoteReadOnly"));
      return;
    }
    const snapshot = models;
    queryClient.setQueryData<ModelRecord[]>(MODELS_KEY, (rows) =>
      (rows ?? []).map((r) => (r.id === model.id ? { ...r, enabled } : r)),
    );
    try {
      await ModelApi.update({ id: model.id, enabled });
    } catch (e) {
      queryClient.setQueryData(MODELS_KEY, snapshot);
      handleError(e);
    }
  };

  const handleTest = async (model: ModelRecord) => {
    if (testingModelId !== null) {
      return;
    }
    setTestingModelId(model.id);
    try {
      const result = await ModelApi.test(model.id);
      if (result.success) {
        toast.success(t("ai:model.testSuccess"));
      } else {
        toast.error(t(`ai:errors.${result.errorCode ?? "UNKNOWN"}`));
      }
    } catch (e) {
      handleError(e);
    } finally {
      setTestingModelId(null);
    }
  };

  /** 测速（批5 §6 项 4）：流式首字延迟/生成速度，结果回填行内展示 */
  const handleBench = async (model: ModelRecord) => {
    if (benchingModelId !== null) {
      return;
    }
    setBenchingModelId(model.id);
    try {
      const result: BenchModelResult = await ModelApi.bench(model.id);
      if (result.success && result.firstChunkMs !== undefined) {
        setBenchById((prev) => ({
          ...prev,
          [model.id]: {
            firstChunkMs: result.firstChunkMs ?? 0,
            completeMs: result.completeMs ?? 0,
            tokensPerSec: result.tokensPerSec ?? 0,
            outputTokens: result.outputTokens ?? 0,
          },
        }));
        toast.success(
          t("ai:model.benchResult", {
            firstChunkMs: result.firstChunkMs,
            tokensPerSec: result.tokensPerSec ?? 0,
          }),
        );
      } else {
        toast.error(
          result.errorCode
            ? t(`ai:errors.${result.errorCode}`)
            : t("ai:model.benchFailed"),
          { description: result.message },
        );
      }
    } catch (e) {
      handleError(e);
    } finally {
      setBenchingModelId(null);
    }
  };

  const handleDeleteProvider = async () => {
    if (!deletingProvider) {
      return;
    }
    try {
      await ProviderApi.delete(deletingProvider.id);
      await invalidateProviderData();
      // 删除后回落：清空选中，默认选中 effect 自动重选首个
      setSelectedId(null);
    } catch (e) {
      handleError(e);
    } finally {
      setDeletingProvider(null);
    }
  };

  const handleDeleteModel = async () => {
    if (!deletingModel) {
      return;
    }
    try {
      await ModelApi.delete(deletingModel.id);
      await queryClient.invalidateQueries({ queryKey: MODELS_KEY });
    } catch (e) {
      handleError(e);
    } finally {
      setDeletingModel(null);
    }
  };

  // 页面顶行（TopBar 中段）：标题迁入（原 PageTitle 横幅），页内留副标题
  usePageHeader({
    title: (
      <h2 className="truncate text-sm font-medium text-foreground">
        {t("ai:pageTitle")}
      </h2>
    ),
  });

  return (
    // 实底背景：遮住 body 壁纸叠加层（皮肤体系壁纸不透入本页内容区）
    <div className="h-full overflow-y-auto bg-background p-6">
      {encryptDegraded && (
        <div
          data-testid="encrypt-degraded-banner"
          className="mb-4 flex items-start gap-2 rounded-lg border border-primary/30 bg-primary-subtle/40 px-3 py-2"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <p className="text-xs leading-relaxed text-foreground">
            {t("settings:security.encryptDegraded")}
          </p>
        </div>
      )}
      {providersQuery.isPending ? (
        <p className="py-16 text-center text-sm text-muted-foreground">
          {t("common:loading")}
        </p>
      ) : providersQuery.isError ? (
        <p className="py-16 text-center text-sm text-destructive">
          {providersQuery.error instanceof Error
            ? providersQuery.error.message
            : t("ai:errors.UNKNOWN")}
        </p>
      ) : providers.length === 0 ? (
        <Card className="border-border/50 rounded-lg shadow-sm">
          <CardHeader>
            <CardTitle>{t("ai:provider.empty")}</CardTitle>
            <CardDescription>{t("ai:provider.emptyTip")}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={openCreate}>
              <Plus className="mr-1 h-4 w-4" />
              {t("ai:provider.add")}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="flex h-[calc(100vh-8.5rem)] gap-4">
          <ProviderList
            providers={providers}
            modelCounts={modelCounts}
            selectedId={selectedId}
            totalModels={models.length}
            onSelect={setSelectedId}
            onAdd={guardWrite(openCreate)}
          />
          {selected ? (
            <ProviderDetail
              provider={selected}
              models={models.filter((m) => m.providerId === selected.id)}
              testingModelId={testingModelId}
              benchById={benchById}
              benchingModelId={benchingModelId}
              benchAvailable={activeHost.kind === "local"}
              sortMode={modelSortMode}
              onToggleSort={() =>
                setModelSortMode((m) => (m === "bench" ? "default" : "bench"))
              }
              onBench={handleBench}
              onToggleEnabled={(enabled) => toggleEnabled(selected, enabled)}
              onEdit={guardWrite(() => openEdit(selected))}
              onDelete={guardWrite(() => setDeletingProvider(selected))}
              onFetchRemote={() => setImportOpen(true)}
              onToggleModel={handleToggleModel}
              onTestModel={handleTest}
              onEditModel={guardWrite(openEditModel)}
              onDeleteModel={guardWrite(setDeletingModel)}
              onAddModel={guardWrite(() => openAddModel(selected.id))}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-border/60 text-sm text-muted-foreground">
              {t("ai:provider.selectFirst")}
            </div>
          )}
        </div>
      )}

      <ProviderDialog
        open={providerDialogOpen}
        onOpenChange={setProviderDialogOpen}
        editing={editingProvider}
        onCreated={(id) => setSelectedId(id)}
      />
      <ModelDialog
        open={modelDialog !== null}
        onOpenChange={(open) => {
          if (!open) {
            setModelDialog(null);
          }
        }}
        providerId={modelDialog?.providerId ?? 0}
        editing={modelDialog?.editing}
        // 服务商级默认窗口：输入留空时按生效窗口校验输出上限（修复轮 F-11）
        providerWindow={
          providers.find((p) => p.id === modelDialog?.providerId)
            ?.contextWindow ?? null
        }
        fallbackOptions={models.filter(
          (m) =>
            m.type === "llm" && m.enabled && m.id !== modelDialog?.editing?.id,
        )}
      />
      <RemoteModelImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        provider={selected}
        existingModelIds={
          selected
            ? models
                .filter((m) => m.providerId === selected.id)
                .map((m) => m.modelId)
            : []
        }
      />

      <AlertDialog
        open={deletingProvider !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeletingProvider(null);
          }
        }}
      >
        <AlertDialogContent className="border border-border/50 rounded-lg shadow-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("ai:provider.deleteConfirmTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deletingProvider
                ? `${deletingProvider.name} · ${t("ai:provider.deleteConfirmDesc")}`
                : t("ai:provider.deleteConfirmDesc")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteProvider}>
              {t("common:confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={deletingModel !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDeletingModel(null);
          }
        }}
      >
        <AlertDialogContent className="border border-border/50 rounded-lg shadow-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("common:confirmDelete")}</AlertDialogTitle>
            <AlertDialogDescription>
              {deletingModel
                ? `${deletingModel.modelId} · ${t("common:irreversible")}`
                : t("common:irreversible")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteModel}>
              {t("common:confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
