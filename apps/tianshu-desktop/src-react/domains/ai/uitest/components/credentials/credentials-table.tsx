// src-react/domains/ai/uitest/components/credentials/credentials-table.tsx
/**
 * 凭据表格（DR 批4 Task 10，规格 DR53；裁定 B4-23、B4-24）：凭据页就绪态的七列
 * 表——名称、状态、大小、被这些用例使用、最后使用、更新时间、⋯（重命名、删除）。
 * - 状态（StatusBadge）：已加密是主题色描边徽标，未加密是红字描边（R36 明文兜底行）
 *   ——不是运行状态，不用 StatusPill。kind 不显示（取值只有 storageState 一种）。
 * - 大小只给字节数（credentials.byteSize）：凭据内容不回显（spec §4.3）。
 * - 被这些用例使用（UsedByCell，B4-23）：没有引用显示「—」；引用一个或两个直接列
 *   用例名，各自是进详情页的 Link（地址经 toCasePath 拼；title 是全名）；超过两个先列前两个、其余折叠成
 *   「+N」按钮，点一下展开这一行——展开是行内状态，不进地址，别的行不受影响。
 *   按钮的可访问名以可见的「+N」开头、再说还剩几个（「+N：再显示 N 个用例」——
 *   WCAG 2.5.3：语音控制用户照屏幕念「+2」要点得中，可见文字必须原样出现在名字里）；
 *   展开后按钮自己卸载，焦点移到新露出的第一个链接上（DR 批4 修复波 B-3）。
 * - 行 <tr data-testid="credential-row-<id>">；行尾「⋯」（CredentialRowActions）的两项
 *   都打开对话框，关框后焦点要还到这一行的触发器：菜单项选中那一刻聚焦的是即将
 *   卸载的菜单项，缺省记下的那个还不回去——触发器的 ref 经 returnFocusTo 交给重命名
 *   对话框与删除确认框（hooks/use-return-focus，DR 批4 Task 9，裁定 B4-22）。
 * - 删除（useCredentialDelete）走 useConfirm（红色确定、正文带凭据名）；确认后照现状
 *   （R35 引用拦截）：被用例引用时主进程回 {ok:false, caseNames}——提示列出是谁在用、
 *   列表不重查（行还在）；{ok:true}——提示、失效 ["uitest","credentials"]。
 * - 表头粘住：照运行记录页（runs-table）用裸 <table> + 表格基件的头 / 行 / 格——基件
 *   <Table> 自带一层 overflow-auto 包裹，粘住的表头要贴着真正的滚动容器；粘住的表头
 *   要配分离边框模型（基件的边框挂在 tr 上，粘住的 thead 的下边框会随滚动走掉），边框
 *   挪到单元格。表头类串与表格骨架四串引 ui-classes 的常量。
 */
import { useEffect, useRef, useState, type JSX, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Ellipsis, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  TableCell,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { formatDateTime } from "@/domains/ai/automation/lib/run-display";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { UitestApi, type UitestCredentialRow } from "../../api/uitest.api";
import type { ReturnFocusTarget } from "../../hooks/use-return-focus";
import { toCasePath } from "../../lib/case-detail-route";
import { useConfirm } from "../confirm-dialog";
import {
  BARE_TABLE_CLASS,
  HOVER_CLASS,
  POPOVER_CLASS,
  STICKY_HEADER_CLASS,
  TABLE_BODY_ROW_BORDER_CLASS,
  TABLE_FRAME_CLASS,
  TABLE_HEAD_ROW_CLASS,
} from "../ui-classes";
import { RenameCredentialDialog } from "./rename-credential-dialog";

/** 行菜单打开的对话框请求：null = 关着；开着时带着关框后焦点还给谁 */
interface RowDialogRequest {
  returnFocusTo?: ReturnFocusTarget;
}

/** 没有值的格（从未使用、没有引用） */
const EMPTY_CELL = "—";

/** 表头六列的文案键，按列序；第七列是「⋯」操作列，表头只有读屏文字（table.
 *  columnActions「操作」——列头说的是这一列是什么，不是每行那个「更多操作」按钮
 *  的名字，DR 批4 Task 14 / 台账 P3-70） */
const COLUMN_KEYS = [
  "colName",
  "colStatus",
  "colSize",
  "colUsedBy",
  "columnLastUsedAt",
  "columnUpdatedAt",
] as const;

/** 「被这些用例使用」直接列出的上限；超过的折叠成「+N」 */
const USED_BY_VISIBLE = 2;

export function CredentialsTable({
  rows,
}: {
  rows: UitestCredentialRow[];
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className={TABLE_FRAME_CLASS}>
      <table className={BARE_TABLE_CLASS}>
        <TableHeader className={STICKY_HEADER_CLASS}>
          <TableRow className={TABLE_HEAD_ROW_CLASS}>
            {COLUMN_KEYS.map((key) => (
              <TableHead key={key}>{t(`uitest:credentials.${key}`)}</TableHead>
            ))}
            <TableHead className="w-16">
              <span className="sr-only">{t("uitest:table.columnActions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <CredentialTableRow key={row.id} row={row} />
          ))}
        </TableBody>
      </table>
    </div>
  );
}

function CredentialTableRow({
  row,
}: {
  row: UitestCredentialRow;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <TableRow
      data-testid={`credential-row-${row.id}`}
      // 行不可点：去掉基件行的悬停底色（悬停高亮在这几张表里读作「能点」）；
      // 边框挂在单元格上、末行的 td 不带下边框——见 ui-classes 的表格骨架四串
      className={cn("hover:bg-transparent", TABLE_BODY_ROW_BORDER_CLASS)}
    >
      <TableCell className="max-w-[280px] font-medium text-foreground">
        <div className="truncate" title={row.name}>
          {row.name}
        </div>
      </TableCell>
      <TableCell>
        <StatusBadge encrypted={row.encrypted} />
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {t("uitest:credentials.byteSize", { count: row.byteSize })}
      </TableCell>
      <UsedByCell row={row} />
      <TableCell className="text-muted-foreground tabular-nums">
        {row.lastUsedAt === null ? EMPTY_CELL : formatDateTime(row.lastUsedAt)}
      </TableCell>
      <TableCell className="text-muted-foreground tabular-nums">
        {formatDateTime(row.updatedAt)}
      </TableCell>
      <CredentialRowActions row={row} />
    </TableRow>
  );
}

/** 状态格：已加密是主题色描边徽标，未加密是红字描边（R36 明文兜底行） */
function StatusBadge({ encrypted }: { encrypted: boolean }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <Badge
      variant="outline"
      className={
        encrypted
          ? "border-primary/30 px-1.5 py-0 font-medium text-primary"
          : "border-destructive/40 px-1.5 py-0 text-destructive"
      }
    >
      {encrypted
        ? t("uitest:credentials.statusEncrypted")
        : t("uitest:credentials.notEncrypted")}
    </Badge>
  );
}

/** 用例名链接的外观（进详情页；超长截断，title 给全名） */
const USE_LINK_CLASS =
  "max-w-[200px] truncate rounded-sm text-foreground hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

function UsedByCell({ row }: { row: UitestCredentialRow }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const [expanded, setExpanded] = useState(false);
  // 展开后「+N」按钮自己卸载（单向展开，B4-23）：回车展开的键盘用户焦点会随
  // 元素移除落到 body——移到新露出的第一个用例链接上
  const firstRevealedRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (expanded) firstRevealedRef.current?.focus();
  }, [expanded]);
  const uses = row.usedBy;
  if (uses.length === 0) {
    return (
      <TableCell className="text-muted-foreground">{EMPTY_CELL}</TableCell>
    );
  }
  const folded = !expanded && uses.length > USED_BY_VISIBLE;
  const shown = folded ? uses.slice(0, USED_BY_VISIBLE) : uses;
  return (
    <TableCell className="max-w-[360px]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        {shown.map((use, index) => (
          <Link
            key={use.caseId}
            ref={index === USED_BY_VISIBLE ? firstRevealedRef : undefined}
            data-testid={`credential-use-${use.caseId}`}
            to={toCasePath(use.caseId)}
            title={use.name}
            className={USE_LINK_CLASS}
          >
            {use.name}
          </Link>
        ))}
        {folded && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid={`credential-use-more-${row.id}`}
            className={cn(
              "h-6 px-1.5 text-xs text-muted-foreground",
              HOVER_CLASS,
            )}
            aria-label={t("uitest:credentials.usedByMoreLabel", {
              count: uses.length - USED_BY_VISIBLE,
            })}
            onClick={() => setExpanded(true)}
          >
            {t("uitest:credentials.usedByMore", {
              count: uses.length - USED_BY_VISIBLE,
            })}
          </Button>
        )}
      </div>
    </TableCell>
  );
}

/** 行操作格：「⋯」菜单（重命名、删除）与它们打开的对话框——触发器的 ref 交给两个
 *  对话框的 returnFocusTo，关框后焦点还到这一行的「⋯」 */
function CredentialRowActions({
  row,
}: {
  row: UitestCredentialRow;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const { requestDelete, confirmDialog } = useCredentialDelete(row);
  // ref 经 DropdownMenuTrigger 的 asChild 落在传入的按钮上（case-row-menu 同款）
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [renameRequest, setRenameRequest] = useState<RowDialogRequest | null>(
    null,
  );
  const toTrigger: RowDialogRequest = { returnFocusTo: triggerRef };
  return (
    <TableCell className="w-16">
      <div className="flex justify-end">
        <DropdownMenu>
          <DropdownMenuTrigger asChild ref={triggerRef}>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              data-testid={`credential-menu-${row.id}`}
              className={cn("h-7 w-7", HOVER_CLASS)}
              aria-label={t("uitest:table.rowMenu")}
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className={POPOVER_CLASS}>
            <DropdownMenuItem
              data-testid={`credential-rename-${row.id}`}
              onSelect={() => setRenameRequest(toTrigger)}
            >
              <Pencil aria-hidden="true" />
              {t("uitest:credentials.renameButton")}
            </DropdownMenuItem>
            <DropdownMenuItem
              data-testid={`credential-delete-${row.id}`}
              className="text-destructive focus:text-destructive"
              onSelect={() => void requestDelete(toTrigger)}
            >
              <Trash2 aria-hidden="true" />
              {t("uitest:credentials.deleteButton")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <RenameCredentialDialog
        row={renameRequest === null ? null : row}
        onClose={() => setRenameRequest(null)}
        returnFocusTo={renameRequest?.returnFocusTo}
      />
      {confirmDialog}
    </TableCell>
  );
}

/** 删除：先确认（红色确定、正文带凭据名），确认后调通道。opts.returnFocusTo 透传给
 *  确认框（经菜单打开时把「⋯」触发器传回来——useConfirm 自己记下的会是即将卸载的
 *  菜单项）。确认框的渲染结果 confirmDialog 由持有者放进 JSX */
function useCredentialDelete(row: UitestCredentialRow): {
  requestDelete: (opts?: RowDialogRequest) => Promise<void>;
  confirmDialog: ReactNode;
} {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirm();

  async function requestDelete(opts?: RowDialogRequest): Promise<void> {
    const confirmed = await confirm({
      title: t("uitest:credentials.deleteTitle"),
      description: t("uitest:credentials.deleteBody", { name: row.name }),
      destructive: true,
      returnFocusTo: opts?.returnFocusTo,
    });
    if (!confirmed) return;
    try {
      const result = await UitestApi.credentialDelete(row.id);
      if (!result.ok) {
        // 被引用（R35 拦截）：提示列出是谁在用，列表不重查——行还在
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

  return { requestDelete, confirmDialog: dialog };
}
