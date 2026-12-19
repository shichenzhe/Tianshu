/**
 * 目录与本地字段七通道（DR 批1 Task 4，spec 2026-12-19 §5.2 DR10–DR12、
 * §7 DR66/DR70）加复制用例一通道（DR 批1 Task 5，DR26）与用例运行统计
 * 一通道（DR 批1 Task 7，DR28/DR72）：
 * 目录四——folderList / folderCreate / folderRename / folderDelete；
 * 用例批量三——caseSetFolder / caseSetPriority / caseSetEnabled；
 * 复制用例——caseDuplicate；用例运行统计——caseRunStats。由
 * registerUitestIpc 末尾转调注册——Application 装配与 E2E 冒烟都只调
 * registerUitestIpc，通道集合对外仍是一个入口；本文件
 * 不反向依赖 uitest-ipc.ts（很重的装配模块，互引还会成环）。
 * - 入参照两类先例（DR66）：纯查询传 workspaceId 数字（uitest:caseList），
 *   写操作传一个 input 对象（uitest:caseCreate）；字段走 ipc-args 手写
 *   校验，坏入参即抛（渲染层原样 toast 文案）。
 * - 归属在 repo 按 userId（和 workspaceId）过滤：目录 id 必须属于本人
 *   同一工作空间，他人与不存在同报一类错误（不泄露存在性）。
 * - 批量三通道出参 { updated, skipped }：skipped = 去重后 id 个数 − 实际
 *   更新数。caseIds 上限 500（requireCaseIds）——超过要明确报错，不让
 *   IN 列表撑爆绑定参数上限。
 * - 目录与优先级是用例的本地字段（DR70）：走 repo 专用方法直写列、不经
 *   updateCase，团队只读行同样可改。启停逐个经 updateCase，写前先预检
 *   归属与只读标记——不存在/非本人/团队只读行（R69）计入 skipped；预检
 *   之后的意外错误（库锁等）原样上抛，不吞成 skipped。
 * - 复制用例通道 uitest:caseDuplicate（DR 批1 Task 5，DR26）：入参 (id,
 *   { name, folderId? })——名称去首尾空格后必须非空；folderId 三态：不传照抄
 *   源目录、null=副本放到未分组、数字=指定目录。照抄什么、指定目录的归属
 *   校验（须为本人、且与源用例同一工作空间，DR66）都在 repo 的 duplicateCase；
 *   出参是新建的用例行。
 * - 用例运行统计通道 uitest:caseRunStats（DR 批1 Task 7，DR28/DR72——取代
 *   工程版批 6 按用例数逐个取数的 uitest:flakeSummary）：纯查询、入参
 *   workspaceId，照 folderList 透传 (userId, workspaceId)。每用例近 10 次
 *   终态 + 运行中的用例恒两条查询（次数不随用例数增长），归属过滤与整数
 *   结果归一 number 都在 repo 的 caseRunStats；查询失败原样上抛（渲染层
 *   toast），不吞成空集——空集会被读成「没有运行」。
 */
import { handleUser } from "../../../commons/ipc-user";
import {
  optionalIntIdOrNull,
  requireCaseIds,
  requireIntId,
  requireNonEmptyString,
  requirePriorityOrNull,
} from "./ipc-args";
import UitestRepo, { FOLDER_NAME_MAX_LENGTH } from "./uitest.repo";

/** 目录名校验（folderCreate / folderRename 共用；DR11：名称非空）：存库的
 *  是去首尾空格后的名字，长度也按它算——非字符串同按空名处理 */
function requireFolderName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";
  if (name.length === 0) {
    throw new Error("目录名称不能为空");
  }
  if (name.length > FOLDER_NAME_MAX_LENGTH) {
    throw new Error(`目录名称不能超过 ${FOLDER_NAME_MAX_LENGTH} 个字符`);
  }
  return name;
}

/** 复制用例的新名称（uitest:caseDuplicate）：存库的是去首尾空格后的名字
 *  （目录名同款），去完必须非空；默认「原名 (副本)」由对话框拼好传进来 */
function requireDuplicateName(value: unknown): string {
  return requireNonEmptyString(
    typeof value === "string" ? value.trim() : value,
    "name",
  );
}

/** 批量通道出参：skipped = 去重后 id 个数 − 实际更新数（无权/不存在的
 *  用例与团队只读行都在这里，不逐个回报——不泄露存在性） */
function batchResult(
  selected: number,
  updated: number,
): { updated: number; skipped: number } {
  return { updated, skipped: selected - updated };
}

/** 单个用例启停（caseSetEnabled 逐个调用）：先预检归属与只读标记——
 *  不存在/非本人/团队只读行（centralId 非空，R69）回 false 计入 skipped、
 *  不写。不靠 updateCase 抛错来判别（也不看错误文案——R69 的文案以后可能
 *  改）：那样库锁之类的意外错误也会被吞成「跳过」。可写的才经
 *  updateCase，它抛出的错原样上抛 */
async function setCaseEnabledIfWritable(
  caseId: number,
  userId: number,
  enabled: boolean,
): Promise<boolean> {
  const owned = await UitestRepo.getCaseOwnership(caseId, userId);
  if (!owned || owned.centralId !== null) return false;
  await UitestRepo.updateCase(caseId, userId, { enabled });
  return true;
}

/** 注册目录与本地字段七通道、复制用例通道与用例运行统计通道
 *  （registerUitestIpc 末尾调一次） */
export function registerUitestOrganizeIpc(): void {
  handleUser(
    "uitest:folderList",
    async (_event, userId, workspaceId: unknown) =>
      UitestRepo.listFolders(userId, requireIntId(workspaceId, "workspaceId")),
  );

  handleUser(
    "uitest:folderCreate",
    async (
      _event,
      userId,
      input: { workspaceId?: unknown; name?: unknown; parentId?: unknown },
    ) =>
      UitestRepo.createFolder({
        userId,
        workspaceId: requireIntId(input?.workspaceId, "workspaceId"),
        // parentId 缺省 0 = 建在根下；null 不当根（要建在根下就不传该键）
        parentId:
          input?.parentId === undefined
            ? 0
            : requireIntId(input.parentId, "parentId"),
        name: requireFolderName(input?.name),
      }),
  );

  handleUser(
    "uitest:folderRename",
    async (_event, userId, id: unknown, name: unknown) =>
      UitestRepo.renameFolder(
        requireIntId(id, "folderId"),
        userId,
        requireFolderName(name),
      ),
  );

  handleUser("uitest:folderDelete", async (_event, userId, id: unknown) =>
    UitestRepo.deleteFolder(requireIntId(id, "folderId"), userId),
  );

  handleUser(
    "uitest:caseSetFolder",
    async (
      _event,
      userId,
      input: {
        workspaceId?: unknown;
        caseIds?: unknown;
        folderId?: unknown;
      },
    ) => {
      const caseIds = requireCaseIds(input?.caseIds);
      const workspaceId = requireIntId(input?.workspaceId, "workspaceId");
      // folderId null = 移到未分组（不查目录）；缺省/非整数拒绝
      const folderId =
        input?.folderId === null
          ? null
          : requireIntId(input?.folderId, "folderId");
      const updated = await UitestRepo.setCasesFolder(
        userId,
        workspaceId,
        caseIds,
        folderId,
      );
      return batchResult(caseIds.length, updated);
    },
  );

  handleUser(
    "uitest:caseSetPriority",
    async (
      _event,
      userId,
      input: {
        workspaceId?: unknown;
        caseIds?: unknown;
        priority?: unknown;
      },
    ) => {
      const caseIds = requireCaseIds(input?.caseIds);
      const workspaceId = requireIntId(input?.workspaceId, "workspaceId");
      const updated = await UitestRepo.setCasesPriority(
        userId,
        workspaceId,
        caseIds,
        requirePriorityOrNull(input?.priority),
      );
      return batchResult(caseIds.length, updated);
    },
  );

  handleUser(
    "uitest:caseSetEnabled",
    async (_event, userId, input: { caseIds?: unknown; enabled?: unknown }) => {
      const caseIds = requireCaseIds(input?.caseIds);
      const enabled = input?.enabled;
      if (typeof enabled !== "boolean") {
        throw new Error("enabled 必须为布尔值");
      }
      let updated = 0;
      for (const caseId of caseIds) {
        // 意外错误（库锁等）在 setCaseEnabledIfWritable 里原样上抛：逐个
        // 写不回滚，已改过的行保持已改
        if (await setCaseEnabledIfWritable(caseId, userId, enabled)) {
          updated += 1;
        }
      }
      return batchResult(caseIds.length, updated);
    },
  );

  // 复制用例（DR 批1 Task 5，DR26）：源用例按 userId 归属查、照抄与指定目录
  // 的归属校验都在 repo 的 duplicateCase——这里只校入参形状（folderId 的
  // null 是合法形态：副本放到未分组）
  handleUser(
    "uitest:caseDuplicate",
    async (
      _event,
      userId,
      id: unknown,
      input: { name?: unknown; folderId?: unknown },
    ) =>
      UitestRepo.duplicateCase(requireIntId(id, "caseId"), userId, {
        name: requireDuplicateName(input?.name),
        folderId: optionalIntIdOrNull(input?.folderId, "folderId"),
      }),
  );

  // 用例运行统计（DR 批1 Task 7，DR28/DR72）：纯查询，folderList 同形——
  // 归属过滤、恒两条查询与整数归一都在 repo
  handleUser(
    "uitest:caseRunStats",
    async (_event, userId, workspaceId: unknown) =>
      UitestRepo.caseRunStats(userId, requireIntId(workspaceId, "workspaceId")),
  );
}
