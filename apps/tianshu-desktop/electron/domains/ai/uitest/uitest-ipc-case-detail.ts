/**
 * 用例详情页的四个通道（DR 批3 Task 5，spec 2026-12-19 DR45 / DR61–DR64 /
 * DR66–DR67，裁定 B3-10 / B3-11）：
 * - uitest:caseVersions——版本历史（瘦身行）：{ version, source, createdAt,
 *   summary }，最新在前；summary 是这一版相对上一版的变化摘要（core 的
 *   version-diff 现算，不落库）——第 1 版、或上一行不是紧邻的前一版（更早
 *   的已裁剪，DR65）时为 null。不带 stepsJson：单版的步骤走 caseVersionGet。
 * - uitest:caseVersionGet——某一版的整行（含 stepsJson / configJson），不是
 *   本人的与版本不存在同回 null。
 * - uitest:caseRollback——回滚到某一版：仓储 rollbackCase 把六个内容字段经
 *   updateCase 写回（R69 团队只读行被拒、UITEST_CASE_STALE 乐观锁、产生来源
 *   rollback 的新版本），出参是更新后的用例行；仓储抛的错原样上抛。回滚
 *   是人工编辑写径，expectedUpdatedAt 必给（与 uitest:caseUpdate 同键同
 *   文案——回滚覆盖当前内容，先确认看到的就是库里的）。
 * - uitest:harList——该用例已录的 HAR 文件（<数据根>/uitest/har/<caseId>/ 下
 *   的 .har，按修改时间从新到旧），「运行 ▾」菜单挑一份录制回放的数据源。
 * - uitest:harDelete（清欠批 2026-12-28）——删该用例的 HAR 录制：fileName
 *   缺省清空整个用例目录（rm force 幂等）；文件名过 isHarFileName 守卫，
 *   坏名即抛不碰文件系统。归属一律按 userId、别人的 id 一律拒绝且不泄露
 *   存在性：caseVersions / caseRollback / harList / harDelete 在碰版本表或
 *   文件系统之前先验用例归属（别人的抛
 * 「用例不存在或无权访问」——caseRollback 的这一步在仓储 rollbackCase 里），
 * caseVersionGet 的归属在仓储的 where 里。
 * 入参是位置参数（照 uitest:caseGet / uitest:runGet：只带 id 的查询不包
 * 对象），走 ipc-args 手写校验，坏入参即抛、不触仓储。
 * 由 registerUitestIpc 末尾转调注册——Application 装配与 E2E 冒烟都只调
 * registerUitestIpc，通道集合对外仍是一个入口；本文件不 import
 * uitest-ipc.ts（很重的装配模块，互引还会成环——uitest-ipc-runs 同款）。
 */
import {
  diffCaseVersions,
  summarizeVersionDiff,
  type CaseVersionContent,
  type CaseVersionSummary,
} from "@tianshu/core/uitest/version-diff";
import { handleUser } from "../../../commons/ipc-user";
import { optionalIsoDate, requireIntId } from "./ipc-args";
import {
  deleteHarFiles,
  harCaseDir,
  isHarFileName,
  listHarFiles,
} from "./har-files";
import UitestRepo, {
  type CaseVersionSource,
  type TestCaseVersionRow,
} from "./uitest.repo";

/** 用例不是本人的（或不存在）——两句文案不分家，不泄露存在性 */
const NOT_OWNED_CASE = "用例不存在或无权访问";

const INVALID_EXPECTED_UPDATED_AT = "expectedUpdatedAt 必须为 ISO 字符串";

/** caseVersions 的一行（瘦身行：不带 stepsJson） */
export interface CaseVersionListItem {
  version: number;
  /** 这一版是谁写的（human / ai / heal / team / rollback——仓储的
   *  CaseVersionSource，与渲染层 versionSource.* 文案键同名） */
  source: CaseVersionSource;
  createdAt: Date;
  /** 相对上一版的变化摘要；第 1 版、或上一行不是紧邻的前一版时为 null */
  summary: CaseVersionSummary | null;
}

/** 版本行的六个内容字段（core 的 CaseVersionContent——diffCaseVersions 的
 *  入参）。tagsJson 在库里是可空列（建用例的写径落 null），core 那边是
 *  string——这里兜成 "[]"（空标签集；null 与 "[]" 读侧等价，不在 core 放宽） */
function contentOf(row: TestCaseVersionRow): CaseVersionContent {
  return {
    name: row.name,
    baseUrl: row.baseUrl,
    description: row.description,
    tagsJson: row.tagsJson ?? "[]",
    stepsJson: row.stepsJson,
    configJson: row.configJson,
  };
}

/** 第 i 行相对上一行的摘要；第 1 行、或上一行不是紧邻的前一版（已裁剪）时为 null */
function summaryOf(
  rows: readonly TestCaseVersionRow[],
  i: number,
): CaseVersionSummary | null {
  const prev = rows[i - 1];
  if (prev === undefined || prev.version !== rows[i].version - 1) return null;
  return summarizeVersionDiff(
    diffCaseVersions(contentOf(prev), contentOf(rows[i])),
  );
}

/** 版本号（uitest:caseVersionGet / uitest:caseRollback 的第二个位置参数）：
 *  正整数——版本从 1 起，0 与负数没有对应的行 */
function requireVersion(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error("version 必须为正整数");
  }
  return value;
}

/** 回滚的乐观锁时间戳：必给、且必须是 ISO 形状的字符串（渲染层给
 *  toISOString()）——交仓储的是 toISOString() 后的 UTC 形状。optionalIsoDate
 *  对坏值的文案说的是「合法时间」；回滚这里没给与给了坏的同一句（没有
 *  「不设」这一档） */
function requireExpectedUpdatedAt(value: unknown): string {
  let parsed: Date | undefined;
  try {
    parsed = optionalIsoDate(value, "expectedUpdatedAt");
  } catch {
    throw new Error(INVALID_EXPECTED_UPDATED_AT);
  }
  if (parsed === undefined) throw new Error(INVALID_EXPECTED_UPDATED_AT);
  return parsed.toISOString();
}

/** 注册详情页的四个通道（registerUitestIpc 末尾调一次）。handler 与其余
 *  通道一样写成 async：校验抛出的错以 rejected Promise 交回调用方（真实
 *  handleUser 的包装本来也是 async） */
export function registerUitestCaseDetailIpc(): void {
  handleUser(
    "uitest:caseVersions",
    async (_event, userId, caseId: unknown): Promise<CaseVersionListItem[]> => {
      const rows = await UitestRepo.listCaseVersions(
        requireIntId(caseId, "caseId"),
        userId,
      );
      if (rows === null) throw new Error(NOT_OWNED_CASE);
      // 仓储按 version 升序回（摘要逐行看上一行）；出参最新在前。source 列
      // 在 Prisma 是 String——写入点只有仓储 recordVersion（入参即
      // CaseVersionSource），库里的值恒在值集内，这里收窄
      return rows
        .map((row, i) => ({
          version: row.version,
          source: row.source as CaseVersionSource,
          createdAt: row.createdAt,
          summary: summaryOf(rows, i),
        }))
        .reverse();
    },
  );

  handleUser(
    "uitest:caseVersionGet",
    async (_event, userId, caseId: unknown, version: unknown) => {
      const id = requireIntId(caseId, "caseId");
      return UitestRepo.getCaseVersion(id, requireVersion(version), userId);
    },
  );

  handleUser(
    "uitest:caseRollback",
    async (
      _event,
      userId,
      caseId: unknown,
      version: unknown,
      expectedUpdatedAt: unknown,
    ) => {
      const id = requireIntId(caseId, "caseId");
      const target = requireVersion(version);
      return UitestRepo.rollbackCase(id, target, userId, {
        expectedUpdatedAt: requireExpectedUpdatedAt(expectedUpdatedAt),
      });
    },
  );

  handleUser("uitest:harList", async (_event, userId, caseId: unknown) => {
    const id = requireIntId(caseId, "caseId");
    // 归属先于文件系统：别人的用例目录里有没有录制不该被看到
    if ((await UitestRepo.getCaseOwnership(id, userId)) === null) {
      throw new Error(NOT_OWNED_CASE);
    }
    return listHarFiles(harCaseDir(id));
  });

  // 删 HAR 录制（清欠批 2026-12-28）：fileName 缺省清空整个用例目录；归属
  // 先于文件系统（同 harList——否则报错文案的差别会成为存在性探针）；文件
  // 名守卫的错误文案与 uitest:runCase 的 harName 对齐（同一规则 isHarFileName）
  handleUser(
    "uitest:harDelete",
    async (_event, userId, caseId: unknown, fileName?: unknown) => {
      const id = requireIntId(caseId, "caseId");
      if ((await UitestRepo.getCaseOwnership(id, userId)) === null) {
        throw new Error(NOT_OWNED_CASE);
      }
      if (fileName === undefined) {
        await deleteHarFiles(harCaseDir(id));
        return;
      }
      if (typeof fileName !== "string" || !isHarFileName(fileName)) {
        throw new Error("fileName 必须是 .har 文件名（不含路径）");
      }
      await deleteHarFiles(harCaseDir(id), fileName);
    },
  );
}
