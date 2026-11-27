// src-react/domains/ai/uitest/components/CredentialPanel.tsx
/**
 * 凭据面板（三期 Task 5，R35/R36；用例库页「凭据」tab 载体，CaseListView
 * 同风格）：列表（名/kind/更新时间/lastUsedAt/引用用例数/字节数）+
 * 「未加密」徽标（R36：safeStorage 不可用的明文兜底行 encrypted=false）+
 * 行内重命名（Pencil 切编辑态，保存落 credentialRename）+ 删除（R35 引用
 * 拦截：{ok:false, caseNames} toast 提示引用用例名不删行；{ok:true} 失效
 * 列表刷新）。安全口径（spec §4.3）：不回显凭据内容（只显字节数）、
 * 不面板内重录、不导出。
 */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  CircleAlert,
  KeyRound,
  Loader2,
  Pencil,
  RefreshCw,
  Trash2,
} from "lucide-react";
import IconTooltip from "@/components/common/icon-tooltip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { formatDateTime } from "@/domains/ai/automation/lib/run-display";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { UitestApi, type UitestCredentialRow } from "../api/uitest.api";

/** 行元信息（kind/更新时间/最后使用/引用数/字节数，分 span 保文案断言与
 *  换行折叠） */
function CredentialMeta({ row }: { row: UitestCredentialRow }) {
  const { t } = useTranslation(["uitest"]);
  return (
    <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
      <span>{row.kind}</span>
      <span>
        {t("uitest:credentials.columnUpdatedAt")}{" "}
        {formatDateTime(row.updatedAt)}
      </span>
      <span>
        {t("uitest:credentials.columnLastUsedAt")}{" "}
        {row.lastUsedAt === null ? "-" : formatDateTime(row.lastUsedAt)}
      </span>
      <span>{t("uitest:credentials.refCount", { count: row.refCount })}</span>
      <span>{t("uitest:credentials.byteSize", { count: row.byteSize })}</span>
    </p>
  );
}

/** 行内重命名编辑器：预填当前名，保存落 IPC 后失效列表（空名禁存——
 *  主进程同样校验非空字符串） */
function RenameEditor({
  row,
  onDone,
}: {
  row: UitestCredentialRow;
  onDone: () => void;
}) {
  const { t } = useTranslation(["uitest", "common"]);
  const queryClient = useQueryClient();
  const [name, setName] = useState(row.name);
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    setSaving(true);
    try {
      await UitestApi.credentialRename(row.id, name.trim());
      toast.success(t("uitest:credentials.toastRenamed"));
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "credentials"],
      });
      onDone();
    } catch (e) {
      toast.error(
        t("uitest:credentials.actionFailed", { message: mapIpcError(e) }),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-1 items-center gap-1.5">
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="h-7 text-sm"
        aria-label={t("uitest:credentials.renameTitle")}
      />
      <Button
        size="sm"
        className="h-7"
        disabled={saving || name.trim().length === 0}
        onClick={() => void handleSave()}
      >
        {t("common:save")}
      </Button>
      <Button
        size="sm"
        variant="outline"
        className="h-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
        onClick={onDone}
      >
        {t("common:cancel")}
      </Button>
    </div>
  );
}

/** 删除主体（引用拦截分支由 toast 呈现：不删行则列表自然不刷新） */
async function deleteCredentialRow(
  row: UitestCredentialRow,
  t: (key: string, opts?: Record<string, unknown>) => string,
  queryClient: ReturnType<typeof useQueryClient>,
): Promise<void> {
  try {
    const result = await UitestApi.credentialDelete(row.id);
    if (!result.ok) {
      toast.error(
        t("uitest:credentials.deleteBlocked", {
          names: result.caseNames.join("、"),
        }),
      );
      return;
    }
    toast.success(t("uitest:credentials.toastDeleted"));
    await queryClient.invalidateQueries({
      queryKey: ["uitest", "credentials"],
    });
  } catch (e) {
    toast.error(
      t("uitest:credentials.actionFailed", { message: mapIpcError(e) }),
    );
  }
}

/** 删除确认弹层（R35：正文带凭据名；拦截提示经 toast） */
function DeleteConfirm({
  row,
  open,
  onOpenChange,
}: {
  row: UitestCredentialRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation(["uitest", "common"]);
  const queryClient = useQueryClient();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="border border-border/50 rounded-lg shadow-lg">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("uitest:credentials.deleteTitle")}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {t("uitest:credentials.deleteBody", { name: row.name })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("common:cancel")}</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            onClick={() => void deleteCredentialRow(row, t, queryClient)}
          >
            {t("common:confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** 单行（展示态：名 + 未加密徽标 + 元信息 + 重命名/删除入口；编辑态：
 *  整行换 RenameEditor） */
function CredentialRow({ row }: { row: UitestCredentialRow }) {
  const { t } = useTranslation(["uitest"]);
  const [editing, setEditing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  if (editing) {
    return (
      <div className="flex items-center gap-3 rounded-lg px-3 py-2.5">
        <RenameEditor row={row} onDone={() => setEditing(false)} />
      </div>
    );
  }
  return (
    <div
      className="flex items-center gap-3 rounded-lg px-3 py-2.5"
      data-testid="credential-row"
    >
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-1.5 truncate text-sm font-medium text-foreground">
          {row.name}
          {row.encrypted === false && (
            <Badge
              variant="outline"
              className="border-destructive/40 px-1.5 py-0 text-destructive"
            >
              {t("uitest:credentials.notEncrypted")}
            </Badge>
          )}
        </p>
        <CredentialMeta row={row} />
      </div>
      <IconTooltip label={t("uitest:credentials.renameButton")}>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
          aria-label={t("uitest:credentials.renameButton")}
          onClick={() => setEditing(true)}
        >
          <Pencil className="h-4 w-4" />
        </Button>
      </IconTooltip>
      <IconTooltip label={t("uitest:credentials.deleteButton")}>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-muted-foreground hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
          aria-label={t("uitest:credentials.deleteButton")}
          onClick={() => setConfirmOpen(true)}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </IconTooltip>
      <DeleteConfirm
        row={row}
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
      />
    </div>
  );
}

/** 凭据面板主体（错误态/加载态/空态/列表，CaseListView 同款分支形态） */
export default function CredentialPanel() {
  const { t } = useTranslation(["uitest"]);
  const query = useQuery({
    queryKey: ["uitest", "credentials"],
    queryFn: () => UitestApi.credentialList(),
  });

  if (query.isError) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <CircleAlert className="h-10 w-10 text-destructive/60" />
        <p className="text-sm text-destructive">
          {t("uitest:credentials.loadFailed", {
            message: mapIpcError(query.error),
          })}
        </p>
        <Button
          variant="outline"
          className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
          onClick={() => void query.refetch()}
        >
          {t("uitest:credentials.retry")}
        </Button>
      </div>
    );
  }

  if (query.isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
      </div>
    );
  }

  const credentials = query.data ?? [];
  if (credentials.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
        <KeyRound className="h-12 w-12 text-muted-foreground/50" />
        <p className="text-sm text-muted-foreground">
          {t("uitest:credentials.empty")}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-3">
      {/* 工具栏（刷新；行布局非表格式） */}
      <div className="flex items-center justify-end gap-1">
        <Button
          variant="outline"
          size="sm"
          className="h-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
          onClick={() => void query.refetch()}
        >
          <RefreshCw className="mr-1 h-4 w-4" />
          {t("uitest:credentials.refreshButton")}
        </Button>
      </div>
      {credentials.map((row) => (
        <CredentialRow key={row.id} row={row} />
      ))}
    </div>
  );
}
