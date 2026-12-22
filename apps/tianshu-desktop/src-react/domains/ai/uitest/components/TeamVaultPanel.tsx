// src-react/domains/ai/uitest/components/TeamVaultPanel.tsx
/**
 * 团队凭据管理区（uitest 四期四线 T4，spec 2026-11-29 §4）：团队 tab 内
 * 嵌「凭据」管理区——TeamLibraryPanel registered 相位渲染本组件，父面先
 * 做 teamVault 能力门（连接运行时上报值判定，勿 import CAPABILITIES 常
 * 量）：无键整区隐藏零报错，团队用例面照旧。
 * - 列表（R82 纯元数据）：名/当前版本 v N/版本数/大小/创建者/最近修改人/
 *   陈旧徽标（stale 服务端 14 天判定）/软删行灰显+「恢复」按钮（restore
 *   后失效列表）；软删行无改名/删除/版本历史入口（T1 评审携带③——恢复
 *   为唯一出口）
 * - 行为：改名（弹层预填当前名，撞名 409 toast 透传）/软删（确认弹层）/
 *   活跃行点开版本历史（版本/修改人/时间/大小+回滚，rollback connId
 *   末位——软删行 404 引导先 restore）
 * - 上传对话框（Review Focus 3）：本地 vault 凭据下拉（credentialList——
 *   切行重置缺省名）+ 团队名输入缺省本地凭据名 + 同名已存在提示「将更新
 *   既有团队凭据（v N→N+1）」（名字即身份追版语义可发现）；确认走
 *   uitest:vaultUploadFromLocal 编排通道——blob 明文只在主进程内存（R77）
 * - 对话框关框后焦点还给打开它的按钮（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90）：
 *   上传对话框、行内改名对话框与软删确认经 hooks/use-return-focus 接
 *   onCloseAutoFocus（没有 trigger 的受控对话框，Radix 关框时不还焦点）
 */
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  CircleAlert,
  CloudUpload,
  History,
  KeyRound,
  Loader2,
  Pencil,
  RefreshCw,
  Trash2,
  Undo2,
} from "lucide-react";
import IconTooltip from "@/components/common/icon-tooltip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatDateTime } from "@/domains/ai/automation/lib/run-display";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { UitestApi, type UitestCredentialRow } from "../api/uitest.api";
import VaultApi, { type VaultSummary } from "../api/vault.api";
import { useReturnFocus } from "../hooks/use-return-focus";
import { LIST_FRAME_CLASS } from "./runs-classes";

/** 版本历史（versions 倒序快照链，R82 列表随 summary 下发零额外请求）：
 *  版本/修改人/时间/大小 + 行内回滚（rollback connId 末位——软删行 404
 *  引导先 restore，入口已在父行收掉）；当前版无回滚入口（评审 M2） */
function VaultVersionHistory({
  connId,
  row,
}: {
  connId: string;
  row: VaultSummary;
}) {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  const [rolling, setRolling] = useState<number | null>(null);

  async function handleRollback(targetVersion: number) {
    setRolling(targetVersion);
    try {
      const next = await VaultApi.rollback(
        { id: row.id, targetVersion },
        connId,
      );
      toast.success(t("uitest:team.rollbackOk", { version: next.version }));
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "teamVault"],
      });
    } catch (e) {
      toast.error(t("uitest:team.actionFailed", { message: mapIpcError(e) }));
    } finally {
      setRolling(null);
    }
  }

  return (
    <div
      data-testid={`team-vault-history-${row.id}`}
      className="space-y-1 rounded-lg border border-border/50 px-2.5 py-1.5"
    >
      <p className="text-xs font-medium text-muted-foreground">
        <History className="mr-1 inline h-3.5 w-3.5" />
        {t("uitest:team.versionsTitle")}
      </p>
      {row.versions.map((v) => (
        <div
          key={v.version}
          data-testid={`team-vault-version-row-${v.version}`}
          className="flex items-center gap-2 px-1 py-1 text-sm"
        >
          <Badge
            variant="outline"
            className="border-primary/30 px-1.5 py-0 font-medium text-primary"
          >
            {t("uitest:team.versionLabel", { version: v.version })}
          </Badge>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {t("uitest:team.lastModifiedBy", { name: v.modifiedBy })}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {formatDateTime(v.modifiedAt)}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {t("uitest:credentials.byteSize", { count: v.byteSize })}
          </span>
          {/* 当前版不设回滚入口（评审 M2——回滚到当前版无意义） */}
          {v.version !== row.version && (
            <Button
              variant="outline"
              size="sm"
              className="h-6 shrink-0 px-2 text-xs hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
              aria-label={t("uitest:team.rollbackButton")}
              disabled={rolling !== null}
              onClick={() => void handleRollback(v.version)}
            >
              {rolling === v.version ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Undo2 className="h-3 w-3" />
              )}
              {t("uitest:team.rollbackButton")}
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}

/** 上传对话框（Review Focus 3 三件）：本地凭据下拉（打开即缺省选中首个，
 *  团队名缺省本地名；切行重置缺省名——可再改）+ 同名已存在提示（名字即
 *  身份，追版不 fork——含软删行：同名上传即恢复追版 restored） */
function UploadDialog({
  open,
  onOpenChange,
  connId,
  vaultRows,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connId: string;
  vaultRows: VaultSummary[];
}) {
  const { t } = useTranslation(["uitest", "common"]);
  const queryClient = useQueryClient();
  const onCloseAutoFocus = useReturnFocus(open);
  const [localId, setLocalId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const credsQuery = useQuery({
    queryKey: ["uitest", "credentials"],
    queryFn: () => UitestApi.credentialList(),
    enabled: open,
  });
  const locals = credsQuery.data ?? [];

  // 打开重置；缺省选中首个本地凭据、团队名缺省其名（Review Focus 3：
  // 缺省名回传同名团队凭据即追版不 fork）
  useEffect(() => {
    if (open) {
      setLocalId(null);
      setName("");
    }
  }, [open]);
  useEffect(() => {
    if (open && localId === null && locals.length > 0) {
      setLocalId(String(locals[0].id));
      setName(locals[0].name);
    }
  }, [open, localId, locals]);

  function handleSelect(id: string) {
    setLocalId(id);
    const cred = locals.find((c) => String(c.id) === id);
    if (cred) setName(cred.name);
  }

  // 同名提示：与既有团队凭据同名（含软删行——按名 upsert 即恢复追版）
  const existing =
    name.trim().length > 0
      ? vaultRows.find((r) => r.name === name.trim())
      : undefined;

  async function handleUpload() {
    if (localId === null || name.trim().length === 0) return;
    setSaving(true);
    try {
      const uploaded = await UitestApi.vaultUploadFromLocal({
        localCredentialId: Number(localId),
        name: name.trim(),
        connId,
      });
      toast.success(
        t("uitest:team.vaultUploadOk", { version: uploaded.version }),
      );
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "teamVault"],
      });
      onOpenChange(false);
    } catch (e) {
      toast.error(t("uitest:team.actionFailed", { message: mapIpcError(e) }));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-md border border-border/50 rounded-lg shadow-lg"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>{t("uitest:team.vaultUploadTitle")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label>{t("uitest:team.vaultUploadLocalLabel")}</Label>
            {locals.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("uitest:team.vaultUploadLocalEmpty")}
              </p>
            ) : (
              <Select value={localId ?? ""} onValueChange={handleSelect}>
                <SelectTrigger
                  className="h-8 w-full"
                  aria-label={t("uitest:team.vaultUploadLocalLabel")}
                >
                  <SelectValue
                    placeholder={t("uitest:team.vaultUploadLocalPlaceholder")}
                  />
                </SelectTrigger>
                <SelectContent>
                  {locals.map((c: UitestCredentialRow) => (
                    <SelectItem key={c.id} value={String(c.id)}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>{t("uitest:team.vaultUploadNameLabel")}</Label>
            <Input
              value={name}
              data-testid="team-vault-upload-name"
              aria-label={t("uitest:team.vaultUploadNameLabel")}
              onChange={(e) => setName(e.target.value)}
            />
            {existing && (
              <p
                data-testid="team-vault-upload-hint"
                className="text-xs text-primary"
              >
                {t("uitest:team.vaultUploadNameHint", {
                  version: existing.version,
                  next: existing.version + 1,
                })}
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common:cancel")}
          </Button>
          <Button
            disabled={saving || localId === null || name.trim().length === 0}
            onClick={() => void handleUpload()}
          >
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              t("uitest:team.vaultUploadConfirm")
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 单行（活跃：名+陈旧徽标+元信息+改名/软删入口，点行开版本历史；软删：
 *  整行灰显+「恢复」唯一出口，无改名/删除/历史入口——T1 评审携带③） */
function VaultRow({ row, connId }: { row: VaultSummary; connId: string }) {
  const { t } = useTranslation(["uitest", "common"]);
  const queryClient = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState(row.name);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const onRenameCloseAutoFocus = useReturnFocus(renameOpen);
  // 软删确认后这一行转灰显、删除按钮随之卸载——记下的它还不回焦点（focus() 无效，
  // 落回 body）；取消时还给它
  const onDeleteCloseAutoFocus = useReturnFocus(deleteOpen);
  const deleted = row.deletedAt !== null;

  /** 通用写动作（restore/rename/delete）：成功 toast+失效列表，失败 toast
   *  透传（撞名 409 等）；返回是否成功供弹层决定是否收口（失败保持打开） */
  async function runAction(
    action: () => Promise<void>,
    okKey: string,
  ): Promise<boolean> {
    setBusy(true);
    try {
      await action();
      toast.success(t(okKey));
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "teamVault"],
      });
      return true;
    } catch (e) {
      toast.error(t("uitest:team.actionFailed", { message: mapIpcError(e) }));
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <div
        data-testid={`team-vault-row-${row.id}`}
        className={`flex items-center gap-3 px-3 py-2.5 ${
          deleted ? "opacity-60" : "cursor-pointer hover:bg-primary-subtle"
        }`}
        onClick={deleted ? undefined : () => setExpanded((v) => !v)}
      >
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-1.5 truncate text-sm font-medium text-foreground">
            {row.name}
            {row.stale && (
              // 陈旧为状态警示色（非主题色——HostSwitcher/context-usage-button
              // amber 状态色先例同口径），主题色规范禁的是主题色硬编码
              <Badge
                data-testid="team-vault-stale-badge"
                variant="outline"
                className="border-amber-500/40 px-1.5 py-0 text-amber-500"
              >
                {t("uitest:team.vaultStaleBadge")}
              </Badge>
            )}
            {deleted && (
              <Badge variant="secondary" className="px-1.5 py-0">
                {t("uitest:team.vaultDeletedBadge")}
              </Badge>
            )}
          </p>
          <p className="flex flex-wrap items-center gap-x-1.5 truncate text-xs text-muted-foreground">
            <span>
              {t("uitest:team.versionLabel", { version: row.version })}
            </span>
            <span>
              {/* 版本数=当前版号（单调递增=真实历史总数）——versions 是
                  服务端保留上限 5 的截断链，length 会少计（评审 I1） */}
              {t("uitest:team.vaultVersionCount", { count: row.version })}
            </span>
            <span>
              {t("uitest:credentials.byteSize", { count: row.byteSize })}
            </span>
            <span>
              {t("uitest:team.vaultCreatedBy", { name: row.createdBy })}
            </span>
            <span>
              {t("uitest:team.lastModifiedBy", { name: row.lastModifiedBy })}
            </span>
            <span>{formatDateTime(row.lastModifiedAt)}</span>
          </p>
        </div>
        {deleted ? (
          <Button
            variant="outline"
            size="sm"
            className="h-7 shrink-0 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
            disabled={busy}
            aria-label={t("uitest:team.vaultRestoreButton")}
            onClick={() =>
              void runAction(
                () => VaultApi.restore(row.id, connId),
                "uitest:team.vaultRestoreOk",
              )
            }
          >
            {busy ? (
              <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
            ) : (
              <Undo2 className="mr-1 h-3.5 w-3.5" />
            )}
            {t("uitest:team.vaultRestoreButton")}
          </Button>
        ) : (
          <>
            <IconTooltip label={t("uitest:credentials.renameButton")}>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
                aria-label={t("uitest:credentials.renameButton")}
                onClick={(e) => {
                  e.stopPropagation();
                  setRenameDraft(row.name);
                  setRenameOpen(true);
                }}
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
                onClick={(e) => {
                  e.stopPropagation();
                  setDeleteOpen(true);
                }}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </IconTooltip>
          </>
        )}
      </div>
      {expanded && <VaultVersionHistory connId={connId} row={row} />}

      {/* 改名弹层（预填当前名；空名禁存——主进程同样校验） */}
      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent
          className="max-w-sm border border-border/50 rounded-lg shadow-lg"
          onCloseAutoFocus={onRenameCloseAutoFocus}
        >
          <DialogHeader>
            <DialogTitle>{t("uitest:team.vaultRenameTitle")}</DialogTitle>
          </DialogHeader>
          <Input
            value={renameDraft}
            aria-label={t("uitest:team.vaultRenameTitle")}
            onChange={(e) => setRenameDraft(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameOpen(false)}>
              {t("common:cancel")}
            </Button>
            <Button
              disabled={busy || renameDraft.trim().length === 0}
              onClick={() =>
                void runAction(
                  () =>
                    VaultApi.rename(
                      { id: row.id, name: renameDraft.trim() },
                      connId,
                    ),
                  "uitest:team.vaultRenameOk",
                ).then((ok) => {
                  if (ok) setRenameOpen(false);
                })
              }
            >
              {t("common:save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 软删确认弹层（幂等软删；恢复入口随失效列表出现） */}
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent
          className="border border-border/50 rounded-lg shadow-lg"
          onCloseAutoFocus={onDeleteCloseAutoFocus}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("uitest:team.vaultDeleteTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("uitest:team.vaultDeleteBody", { name: row.name })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common:cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={() =>
                void runAction(
                  () => VaultApi.delete(row.id, connId),
                  "uitest:team.vaultDeleteOk",
                ).then((ok) => {
                  if (ok) setDeleteOpen(false);
                })
              }
            >
              {t("common:confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** 团队凭据管理区主体（父面已过 teamVault 能力门 + registered 相位）：
 *  错误态/加载态/空态/列表 + 上传对话框，CaseListView/CredentialsView
 *  同款分支形态；列表套 LIST_FRAME_CLASS 外框、纵向间距 gap-3（DR 批4 Task 11，
 *  裁定 B4-25） */
export default function TeamVaultPanel({ connId }: { connId: string }) {
  const { t } = useTranslation(["uitest"]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const listQuery = useQuery({
    queryKey: ["uitest", "teamVault", connId],
    queryFn: () => VaultApi.list(connId),
  });

  return (
    <section
      data-testid="team-vault-section"
      className="flex flex-col gap-3 border-t border-border/50 pt-3"
    >
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-sm font-medium text-foreground">
          <KeyRound className="h-4 w-4 text-muted-foreground" />
          {t("uitest:team.vaultTitle")}
        </h3>
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            className="h-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
            aria-label={t("uitest:credentials.refreshButton")}
            onClick={() => void listQuery.refetch()}
          >
            <RefreshCw
              className={`mr-1 h-4 w-4 ${listQuery.isFetching ? "animate-spin" : ""}`}
            />
            {t("uitest:credentials.refreshButton")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
            onClick={() => setUploadOpen(true)}
          >
            <CloudUpload className="mr-1 h-4 w-4" />
            {t("uitest:team.vaultUploadButton")}
          </Button>
        </div>
      </div>

      {listQuery.isError ? (
        <div className="flex flex-col items-center gap-3 py-4">
          <CircleAlert className="h-8 w-8 text-destructive/60" />
          <p className="text-sm text-destructive">
            {t("uitest:team.vaultLoadFailed", {
              message: mapIpcError(listQuery.error),
            })}
          </p>
          <Button
            variant="outline"
            size="sm"
            className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
            onClick={() => void listQuery.refetch()}
          >
            {t("uitest:credentials.retry")}
          </Button>
        </div>
      ) : listQuery.isPending ? (
        <div className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          {t("common:loading")}
        </div>
      ) : (listQuery.data ?? []).length === 0 ? (
        <p
          data-testid="team-vault-empty"
          className="py-3 text-center text-sm text-muted-foreground"
        >
          {t("uitest:team.vaultEmpty")}
        </p>
      ) : (
        <div className={LIST_FRAME_CLASS}>
          {(listQuery.data ?? []).map((row) => (
            <VaultRow key={row.id} row={row} connId={connId} />
          ))}
        </div>
      )}

      <UploadDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        connId={connId}
        vaultRows={listQuery.data ?? []}
      />
    </section>
  );
}
