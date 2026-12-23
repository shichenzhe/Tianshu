// src-react/domains/ai/uitest/hooks/use-case-actions.ts
/**
 * 用例的写动作（DR 批3 Task 10，规格 DR70）：启停、删除、发布到团队、从团队
 * 同步——自 components/case-table/case-row-menu.tsx 的 useRowMenuActions 原样
 * 搬出，用例页的行菜单与用例详情页（Task 13 标题行的「⋯」）共用。逻辑不改
 * （发布分流是旧 CaseRow 的原样搬迁）：
 * - 启停 / 删除被 R69 拦（主进程 updateCase / deleteCase 开头检查 centralId），
 *   UI 对团队只读行不给入口；发布相关的分流是 R62/R73 拒发 UI 预检双层
 *   （publishBlockKey：登录态文件行永久拒发，文案引导重录铸凭据；缺 baseUrl
 *   拒发）；credentialId 行（R85 三态）开携带对话框（PublishCarryDialog 由持有者
 *   渲染，这里只持有开合状态）而不是裸拒发；无团队连接前置提示不开对话框
 *   （评审 M1）；同步 detached=true=中心已删（已恢复私有可编辑）、
 *   credentialSkipped=团队凭据软删跳过对齐、否则已同步。发布成功后失效列表即得
 *   只读行（centralId 由主进程回填），并连带失效团队用例库的列表（刚发布的用例
 *   立刻出现在团队页，DR 批4 修复波 B-7）。
 * - 改动了用例数据之后失效 ["uitest","cases"] 前缀键——同时命中带与不带
 *   workspaceId 的列表查询。删除与从团队同步另外走 invalidateAfterCaseWrite
 *   （删用例级联删运行行；同步把团队侧的用例名写回本地，运行列表行跟着变）。
 * - 在途防重（DR 批1 终审修复）：四件事共用一个 ref 守卫 + busy 状态——
 *   useConfirm 一确认就关框、菜单项选中时菜单也已关，在途窗口里没有留驻的闸；
 *   busy 给调用方做可见反馈（行菜单：「⋯」触发器看着是禁用并转圈）。守卫放在
 *   动作入口（删除在出确认框之前；发布 / 同步在前置提示之后、通道调用之前）。
 * - 删除：先确认（红色确定、写明运行历史一并删），确认后调通道、提示、失效。
 *   回 true = 已删除（详情页据此离开；行菜单不看返回值）；在途、取消或失败都回
 *   false。确认框的还焦点（裁定 B3-16，台账 P3-90）：不给 opts.returnFocusTo 时
 *   useConfirm 记打开那一刻聚焦的元素——经菜单打开时那是即将卸载的菜单项，关框
 *   后还不到，所以行菜单与详情页标题行的「⋯」都把触发器经 opts.returnFocusTo
 *   显式传回来（传 ref 对象：真删后行已卸载、ref 取不到当前值就不聚焦——既有
 *   语义）。携带对话框同理（DR 批4 Task 9，裁定 B4-22）：publish 的入参带
 *   returnFocusTo，随对话框的开合一起存着，经 carryReturnFocusTo 交给对话框的
 *   useReturnFocus。
 * 回归网：tests/uitest/case-list.test.tsx、case-list-central.test.tsx、
 * case-list-batch.test.tsx（经行菜单）。
 */
import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { UitestApi, type UitestCaseRow } from "../api/uitest.api";
import { useConfirm } from "../components/confirm-dialog";
import { invalidateAfterCaseWrite } from "./invalidate-after-case-write";
import type { ReturnFocusTarget } from "./use-return-focus";

/** 发布拒发 UI 预检（R62/R73 双层的 UI 侧；主进程前置仍兜底）——四期四线
 *  R85 三态：登录态文件行永久拒发（legacy 不可携带，文案引导重录铸凭据）；
 *  缺 baseUrl 拒发；credentialId 行不再裸拒发——开携带对话框（勾选面） */
export function publishBlockKey(row: UitestCaseRow): string | null {
  if (row.storageStateRelPath !== null) {
    return "uitest:list.publishBlockedLegacy";
  }
  if (!row.baseUrl) {
    return "uitest:list.publishBlockedBaseUrl";
  }
  return null;
}

/** 携带对话框确认时交给发布通道的选项 */
export interface PublishOptions {
  carryCredential: boolean;
  teamCredentialName?: string;
}

/** requestDelete 的入参 */
export interface RequestDeleteOptions {
  /** 确认框关框后焦点还给谁（经菜单打开时把「⋯」触发器传回来，裁定 B3-16）；
   *  不给由 useConfirm 记打开那一刻聚焦的元素 */
  returnFocusTo?: ReturnFocusTarget;
}

/** 携带对话框的请求：null = 关着；开着时带着 publish 传进来的还焦点目标
 *  （不给 = 缺省，对话框的 useReturnFocus 记打开那一拍聚焦的元素） */
type CarryRequest = { returnFocusTo?: ReturnFocusTarget };

export interface CaseActions {
  toggleEnabled: (next: boolean) => void;
  /** 回 true = 已删除 */
  requestDelete: (opts?: RequestDeleteOptions) => Promise<boolean>;
  /** 发布到团队（登录态用例开携带对话框）。options.returnFocusTo：携带对话框关框后
   *  焦点还给谁——经菜单项打开时调用方把「⋯」触发器传进来（裁定 B4-22） */
  publish: (options?: { returnFocusTo?: ReturnFocusTarget }) => void;
  doPublish: (opts?: PublishOptions) => Promise<void>;
  sync: () => Promise<void>;
  /** 启停 / 删除 / 发布 / 同步四件事里有在途的 */
  busy: boolean;
  /** 登录态用例的携带对话框开没开 */
  carryOpen: boolean;
  setCarryOpen: (open: boolean) => void;
  /** 携带对话框关框后焦点还给谁（publish 传进来的；持有者把它交给对话框） */
  carryReturnFocusTo: ReturnFocusTarget | undefined;
  /** 确认框的渲染结果，持有者把它放在 JSX 里 */
  confirmDialog: ReactNode;
}

export function useCaseActions({
  row,
  teamConnId,
}: {
  row: UitestCaseRow;
  teamConnId: string | null;
}): CaseActions {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirm();
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const [carry, setCarry] = useState<CarryRequest | null>(null);

  /** 四件事共用的在途闸：在途中再进来直接返回；跑完（成功或失败）复位 */
  async function exclusive(action: () => Promise<void>): Promise<void> {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function reportFailure(e: unknown): void {
    toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
  }

  /** 失效用例列表（["uitest","cases"] 前缀键，带与不带 workspaceId 的都命中）——
   *  只有启停 / 发布用（不进运行列表）；删除与从团队同步走
   *  invalidateAfterCaseWrite（连带运行列表） */
  async function invalidateCases(): Promise<void> {
    await queryClient.invalidateQueries({ queryKey: ["uitest", "cases"] });
  }

  /** 发布成功后的失效（DR 批4 修复波 B-7）：用例列表之外连带团队用例库的列表
   *  （["uitest","centralCases"] 前缀键，团队页 TeamLibraryPanel 的查询键）——
   *  只失效用例列表的话，团队页手里还是发布前那份缓存（全局 staleTime 30 秒
   *  内不重拉），刚发布的用例要等缓存过期才出现在团队页；带着「在团队区打开」
   *  的 ?focus= 过去时会误报「没有找到这个用例（可能已被删除）」 */
  async function invalidateAfterPublish(): Promise<void> {
    await Promise.all([
      invalidateCases(),
      queryClient.invalidateQueries({ queryKey: ["uitest", "centralCases"] }),
    ]);
  }

  async function handleToggle(next: boolean) {
    await exclusive(async () => {
      try {
        await UitestApi.caseUpdate(row.id, { enabled: next });
        await invalidateCases();
      } catch (e) {
        reportFailure(e);
      }
    });
  }

  /** 删除：先确认（红色确定、写明运行历史一并删），确认后调通道、提示、失效
   *  用例列表与运行列表（运行历史随用例级联删了）；失败 toast。入口守卫在出确认框
   *  之前。opts.returnFocusTo 透传给确认框（不给就是 useConfirm 的缺省） */
  async function requestDelete(opts?: RequestDeleteOptions): Promise<boolean> {
    if (busyRef.current) return false;
    const confirmed = await confirm({
      title: t("uitest:list.deleteTitle"),
      description: t("uitest:list.deleteBody", { name: row.name }),
      destructive: true,
      returnFocusTo: opts?.returnFocusTo,
    });
    if (!confirmed || busyRef.current) return false;
    let deleted = false;
    await exclusive(async () => {
      try {
        await UitestApi.caseDelete(row.id);
        deleted = true;
        toast.success(t("uitest:list.toastDeleted"));
        await invalidateAfterCaseWrite(queryClient);
      } catch (e) {
        reportFailure(e);
      }
    });
    return deleted;
  }

  /** 发布到团队（R61 + 四期四线 R85 三态）：UI 预检分流——legacy 登录态
   *  文件拒发引导重录 / 缺 baseUrl 拒发 / 无连接前置提示（评审 M1——不
   *  开携带对话框）/ 登录态行开携带对话框（勾选面）/ 普通行直发（通道
   *  调用与二线零 diff）；成功 toast 后失效列表——centralId 已由主进程
   *  回填，行即转只读缓存形态。在途中前置提示照旧给，通道不再发。
   *  options.returnFocusTo 随携带对话框的开合一起存着（关框后焦点还给谁） */
  function handlePublish(options?: { returnFocusTo?: ReturnFocusTarget }) {
    const blocked = publishBlockKey(row);
    if (blocked !== null) {
      toast.error(t(blocked));
      return;
    }
    if (teamConnId === null) {
      // 评审 M1：连接前置——无连接不进携带对话框（确认前即提示）
      toast.error(t("uitest:list.publishNoConnection"));
      return;
    }
    if (row.credentialId !== null) {
      // 登录态用例：携带对话框（勾选默认开 + 团队名缺省本地凭据名）
      if (!busyRef.current) setCarry({ returnFocusTo: options?.returnFocusTo });
      return;
    }
    void doPublish(undefined);
  }

  /** 通道调用收口（普通行直发 opts=undefined——载荷恰 {caseId, connId}
   *  二线零 diff；携带路径带 carryCredential/teamCredentialName）。携带对话框
   *  的「发布」也走这里：对话框开着时在途窗口里再确认一次不会发第二个 */
  async function doPublish(opts?: PublishOptions) {
    if (teamConnId === null) {
      toast.error(t("uitest:list.publishNoConnection"));
      return;
    }
    await exclusive(async () => {
      try {
        await (opts === undefined
          ? UitestApi.casePublishToTeam(row.id, teamConnId)
          : UitestApi.casePublishToTeam(row.id, teamConnId, opts));
        toast.success(t("uitest:list.publishOk"));
        await invalidateAfterPublish();
      } catch (e) {
        reportFailure(e);
      }
    });
  }

  /** 从团队同步（R67/R68）：detached=true=中心已删（主进程已恢复私有
   *  可编辑），toast 后失效列表即得；成功为五字段权威刷新——用例名也在其中
   *  （主进程经 upsertCentralCache 落 name），所以连同运行列表一起失效 */
  async function handleSync() {
    if (teamConnId === null) {
      toast.error(t("uitest:list.publishNoConnection"));
      return;
    }
    await exclusive(async () => {
      try {
        const result = await UitestApi.caseSyncFromTeam(row.id, teamConnId);
        if (result.detached) {
          toast.info(t("uitest:list.toastDetached"));
        } else if (result.credentialSkipped === true) {
          // R83：中心凭据软删跳过对齐——本地保留副本，用例照常可用
          toast.warning(t("uitest:team.credentialSkippedToast"));
        } else {
          toast.success(t("uitest:list.toastSynced"));
        }
        await invalidateAfterCaseWrite(queryClient);
      } catch (e) {
        reportFailure(e);
      }
    });
  }

  return {
    toggleEnabled: (next) => void handleToggle(next),
    requestDelete,
    publish: handlePublish,
    doPublish,
    sync: handleSync,
    busy,
    carryOpen: carry !== null,
    setCarryOpen: (open) => setCarry(open ? {} : null),
    carryReturnFocusTo: carry?.returnFocusTo,
    confirmDialog: dialog,
  };
}
