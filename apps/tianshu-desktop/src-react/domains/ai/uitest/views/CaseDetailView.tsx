// src-react/domains/ai/uitest/views/CaseDetailView.tsx
/**
 * 用例详情页（DR 批3 Task 13-A / 13-B 重建；路由 /module/ai/uitest/case/:id，在
 * 模块壳下——顶栏分段标签由壳注册，本页不调 usePageHeader，DR1 的「/case/:id 高亮
 * 用例」靠壳的回落生效；规格 DR5、DR23、DR38–DR47、DR80；裁定 B3-5 至 B3-9、
 * B3-12、B3-15、B3-16、B3-18、B3-21、B3-22、B3-24）。
 * 两层结构（照批 2 的 RunView / RunPage）：
 * - CaseDetailView（外层，对 caseId 始终挂载）：路由参数、用例查询（键
 *   lib/case-detail-route 的 caseDetailKey——挂在用例列表前缀之下，列表侧写操作后的
 *   ["uitest","cases"] 前缀失效顺带盖到这里，与运行结果页共用一份缓存）、发起运行
 *   与跟随（useRunCase）、三态（读取中 / 读取失败带重试 / 查无此用例——页内空态，
 *   标题行只剩「返回」，不再 toast 后跳转，B3-24）。
 * - CasePage（key=row.id）：其余全部——版本列表（标签栏计数与信息条的「x 由 … 修改」，
 *   与版本历史标签页同一个键）、运行统计（键与 hooks/use-case-table 同一字面量
 *   ["uitest","runStats",workspaceId]，共用缓存：running / flaky）、HAR 文件（用例开了
 *   HAR 录制才取）、运行记录（caseRunsKey(caseId, 页码)，挂在 ["uitest","runs"] 之下
 *   ——runStarted / runFinished 的全局失效盖得到，B3-15）、目录名与凭据名（信息条 /
 *   信息表单）、URL 参数（?tab= / ?page= 写回地址，replace 不堆历史；查看态不消费
 *   ?step=、也不清掉它，B3-22）、标题行、标签栏、信息条、四个标签页。
 * - 运行入口（DR23 / DR46）：「运行 ▾ → 运行」或「回放 <HAR 文件名>」都经 useRunCase
 *   ——只跟本页发起的那一次（旧页 replayWantedRef 的语义）；配置标签页里的「回放并
 *   运行」同一个函数，查看态对团队只读行也出（DR46 回放是运行——评审修复轮 1 M1）。
 * - 「⋯」的启停 / 发布 / 同步 / 删除取自 useCaseActions；删除成功（requestDelete 回
 *   true）离开详情页去用例页——不走来路（来路可能是这次运行的结果页，那条运行已随
 *   用例级联删除）。删除在途期间外层停掉详情查询：删除成功后的 ["uitest","cases"]
 *   前缀失效不会把还挂着的本页重拉成「查无此用例」的空态（旧页同一道考虑）。
 * - 「⋯」菜单项打开的对话框关框后焦点回到「⋯」触发器（DR 批4 Task 9，裁定
 *   B4-22 / 台账 P3-90）：CaseHeader 把 triggerRef 随 onDuplicate / publish 的入参
 *   传进来，随对话框的开合状态存着，再交给对话框的 useReturnFocus。
 * - 「返回」（B3-18）：判据是 lib/history-entry 的 hasPreviousEntry——站内历史里有前
 *   一项就后退，没有（直接落在页面上）去用例页。
 * - 标签栏是共用基件 components/tab-bar 的 TabBar（DR 批4 Task 13；P3-104 清账主体：
 *   roving tabindex、方向键、aria-controls 都在基件里——方向键切标签页同样写回
 *   地址）；内容区那层是它的面板（id case-tabpanel，aria-labelledby 指向选中的
 *   标签）。编辑态标签栏照常在（DR43：四个标签页在编辑态都还在），面板也照常。
 * 编辑态（DR43；裁定 B3-6 至 B3-8、B3-12、B3-21、B3-22）：
 * - 进入编辑态的四个入口——标题行「编辑」「录制」、?edit=1、
 *   「恢复草稿」——都经 enterEdit：先记乐观锁基准（B3-7：进入那一刻的 updatedAt，
 *   保存时用它而不是保存那一拍的行值——编辑期间 AI 存过一次、刷新会把行值换新，
 *   旧草稿会静默覆盖那一次修改；保存冲突后 toast 说明后果、基准换成拉回来的新行
 *   值，再存即覆盖），再落草稿。草稿是 CaseEditDraft
 *   （components/editor/use-case-draft），基准每次渲染从用例行重算（draftOfRow）；
 *   目录、优先级与配置都在草稿里（B3-6：离开守卫盖得到）。
 *   「录制」是「进编辑态并立刻开录」：置标记，等草稿非 null 的那一拍在 effect 里
 *   调一次 useCaseRecorder.toggleRecord。
 * - 布局：标题行的操作区不出（B3-8：编辑态没有运行入口），信息条换成信息表单
 *   （InfoForm），步骤标签页是步骤编辑器、配置标签页可改、运行记录与版本历史只读
 *   （回滚不出），底部固定「取消」「保存」。
 * - ?edit=1（DR5 / DR25：新建用例后的落点）：用例加载完、没有内存草稿也没有盘上
 *   草稿、且这行可编辑才进编辑态；无论进没进都只删 edit 一个参数。?step=N 只在
 *   编辑态消费（B3-22）：选中第 N 步，越界落到最后一步，每次变化消费一次——
 *   「录制」入口除外（终审修复波 R-04：进编辑态是为开录不是为选步；预先标成
 *   已消费，录进步照 R20 落在尾部）。
 * - 保存（DR43：一个动作、至多三次调用）见 handleSaveEdit。
 * - 盘上有草稿而没在编辑态时出提示条（「恢复草稿」「丢弃」）。
 * - 离开守卫照旧（草稿脏时 useBlocker 拦截路由离开，确认框决定留下 / 放行——离开
 *   保留草稿可恢复）；文案只剩一句（B3-6：目录、优先级与配置都在草稿里，不再按
 *   「草稿 / 目录优先级 / 两者」分三句）。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
} from "react";
import { useTranslation } from "react-i18next";
import {
  useBlocker,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
  type BlockerFunction,
  type Location,
} from "react-router-dom";
import {
  useQuery,
  useQueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { toast } from "sonner";
import type { TFunction } from "i18next";
import { serializeSteps } from "@tianshu/core/uitest/schema";
import { FileX, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { useConfirm } from "../components/confirm-dialog";
import {
  UitestApi,
  CaseStaleConflictError,
  type UitestCaseRow,
  type UitestCaseVersionSource,
  type UitestHarFile,
  type UitestRunListPage,
} from "../api/uitest.api";
import {
  CaseBackButton,
  CaseHeader,
} from "../components/case-detail/case-header";
import { ConfigTab } from "../components/case-detail/config-tab";
import { InfoBar, InfoForm } from "../components/case-detail/info-bar";
import { RunsTab } from "../components/case-detail/runs-tab";
import { StepsTab } from "../components/case-detail/steps-tab";
import { VersionsTab } from "../components/case-detail/versions-tab";
import { DuplicateCaseDialog } from "../components/case-table/duplicate-case-dialog";
import { PublishCarryDialog } from "../components/case-table/publish-carry-dialog";
import { EmptyState } from "../components/empty-state";
import { LoadErrorState, LoadingState } from "../components/load-states";
import { TabBar, type TabItem } from "../components/tab-bar";
import {
  firstIncompleteStep,
  stepsDraftError,
  stepsReadOnlyNote,
  stepsSourceError,
} from "../components/editor/step-forms";
import {
  draftOfRow,
  useCaseDraft,
  type CaseEditDraft,
} from "../components/editor/use-case-draft";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { HOVER_CLASS, POPOVER_CLASS } from "../components/ui-classes";
import { folderListQueryOptions } from "../hooks/use-folder-list";
import { invalidateAfterCaseWrite } from "../hooks/invalidate-after-case-write";
import { useCaseActions, type CaseActions } from "../hooks/use-case-actions";
import { useCaseRecorder, type CaseRecorder } from "../hooks/use-case-recorder";
import { useRunStartedFollow } from "../hooks/use-run-observe";
import type { ReturnFocusTarget } from "../hooks/use-return-focus";
import { useTeamConnId } from "../hooks/use-team-conn-id";
import {
  configJsonToWire,
  validateConfigDraft,
  type ConfigIssue,
} from "../lib/case-config";
import {
  CASE_DETAIL_TABS,
  CASES_PATH,
  caseDetailKey,
  caseHarKey,
  caseRunsKey,
  caseVersionsKey,
  parseCaseDetailQuery,
  toCasePath,
  type CaseDetailParams,
  type CaseDetailTab,
} from "../lib/case-detail-route";
import { isPublished } from "../lib/case-table";
import { countSteps, tagsToArray } from "../lib/display";
import { hasPreviousEntry } from "../lib/history-entry";
import { RUNS_PAGE_SIZE, runLocation } from "../lib/run-list";

// —— 保存链的本地字段 ——

/** 专用通道单发：失败只 toast 原因、不抛（见 applyMetaEdit） */
async function reportFailure(run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (e) {
    toast.error(mapIpcError(e));
  }
}

/** 保存成功后的目录与优先级（DR58 本地字段，不参与乐观锁）：与用例行当前值不同才
 *  各调一次专用通道（caseIds 只有本例；不带 expectedUpdatedAt——本地字段直接写列）。
 *  专用通道失败只提示原因、不回滚已成功的 caseUpdate，调用方照旧失效缓存 */
async function applyMetaEdit(
  draft: CaseEditDraft,
  row: UitestCaseRow,
): Promise<void> {
  if (draft.folderId !== row.folderId) {
    await reportFailure(() =>
      UitestApi.caseSetFolder({
        workspaceId: row.workspaceId,
        caseIds: [row.id],
        folderId: draft.folderId,
      }),
    );
  }
  if (draft.priority !== row.priority) {
    await reportFailure(() =>
      UitestApi.caseSetPriority({
        workspaceId: row.workspaceId,
        caseIds: [row.id],
        priority: draft.priority,
      }),
    );
  }
}

// —— 取数 ——

/** 本用例的运行记录（运行记录标签页与标签栏计数共用一个查询）：键
 *  caseRunsKey(caseId, page)——挂在 ["uitest","runs"] 之下，runStarted /
 *  runFinished 的全局失效盖得到（B3-15）；翻页期间拿上一页的数据顶着，不闪白 */
function useCaseRuns(
  row: UitestCaseRow,
  page: number,
): UseQueryResult<UitestRunListPage> {
  return useQuery({
    queryKey: caseRunsKey(row.id, page),
    queryFn: () =>
      UitestApi.runListAll({
        workspaceId: row.workspaceId,
        caseId: row.id,
        offset: (page - 1) * RUNS_PAGE_SIZE,
        limit: RUNS_PAGE_SIZE,
      }),
    placeholderData: (previous) => previous,
  });
}

// —— 页面内的状态 ——

/** 发起一次运行（普通或回放某个 HAR）；只跟本页发起的那一次——同旧页的 replayWantedRef 语义 */
function useRunCase(
  caseId: number,
  onStarted: (runId: number) => void,
): { starting: boolean; run: (harName?: string) => Promise<void> } {
  const { t } = useTranslation(["uitest"]);
  const queryClient = useQueryClient();
  // 本页点过运行、这次运行还没开跑：run 调 runCase 前置位，runStarted 回调里读一次
  // 即清；runCase 落定时在 finally 复位——发起在落库前就被拒的话不会有 runStarted，
  // 别处之后发起的运行不能被当成本页发起的
  const wantedRef = useRef(false);
  // 在途守卫（13-A 复审）：配置页的「回放并运行」在发起期间不禁用，连点会发第二次
  // runCase（标题行「运行 ▾」是 disabled 的，只有这一个入口漏）。用 ref 判定、不读
  // starting——同一拍连点两次时 state 还没更新
  const inFlightRef = useRef(false);
  const [starting, setStarting] = useState(false);

  /** 本用例的运行记录键前缀（caseRunsKey(caseId, 页码) 的前缀） */
  const invalidateRuns = () =>
    queryClient.invalidateQueries({
      queryKey: ["uitest", "runs", "case", caseId],
    });

  // runStarted（caseId 匹配当前用例）先失效运行记录键——此刻 run 行已落库 running，
  // 缓存里还是旧数据，不失效的话回到本页时「运行记录」里没有这次运行；定时回归、
  // 会话里的重放是后台运行，只做这一步。随后读并清标记：只有本页发起的那一次才跳到
  // 这次运行的结果页（压栈，来路带用例 id——运行已被清理时结果页靠它给「打开用例」）。
  // runFinished 不在这里订阅——终态刷新由全局失效负责（lib/query-invalidate-events）
  useRunStartedFollow(caseId, (runId) => {
    void invalidateRuns();
    if (!wantedRef.current) return;
    wantedRef.current = false;
    onStarted(runId);
  });

  async function run(harName?: string): Promise<void> {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    wantedRef.current = true;
    setStarting(true);
    try {
      // 详情页上的运行带实时画面（DR23：不传 observe:false）
      await UitestApi.runCase(caseId, harName === undefined ? {} : { harName });
      // 跑完：最近结果在用例行上，运行记录与列表侧的近 10 次一并刷新，回到本页是新的
      // （用例行经 invalidateAfterCaseWrite 的 ["uitest","cases"] 前缀失效盖到——
      // 详情键挂在它之下；不再单独失效详情键：终审修复波 R-07，同一次收尾里两次
      // 失效同一拍各触发一次重取、第二次 cancelRefetch 掉第一次，caseGet 多打一次）
      await Promise.all([
        invalidateRuns(),
        invalidateAfterCaseWrite(queryClient),
      ]);
    } catch (e) {
      // 失败路径后端也已收口 error run 落库：运行记录一并刷新
      await invalidateRuns();
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    } finally {
      wantedRef.current = false;
      inFlightRef.current = false;
      setStarting(false);
    }
  }

  return { starting, run };
}

/** 「返回」的去处（R-17 / B3-18；判据单份在 lib/history-entry——运行结果页共用）：
 *  站内有前一项就后退；直接落在详情页（首项、没有可退的）就去用例页 */
function useBack(): () => void {
  const navigate = useNavigate();
  const { key } = useLocation();
  return () => {
    if (hasPreviousEntry(key)) navigate(-1);
    else navigate(CASES_PATH);
  };
}

/** 空操作占位：查看态下 ConfigTab 的 onChange（控件禁用，不会被调） */
const notWired = (): void => {};

// —— 三态里的读取中 / 读取失败直接用基件 components/load-states（DR 批4 修复波
// S-1：此前这里私有的 CaseLoading / CaseLoadError 与基件同形，只差 testid、文案键与
// 「原因拼在标题里」——原因改由基件的原因行出，标题键 detail.loadFailed 去掉
// {{message}}）；查无此用例在下面 ——

/** 查无此用例（B3-24）：页内空态——标题行只剩「返回」，正文是说明与「返回用例」；
 *  不 toast、不跳转（地址不变，用户看到的是为什么停在原地） */
function CaseMissing({ onBack }: { onBack: () => void }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const navigate = useNavigate();
  return (
    <div
      data-testid="case-detail-missing"
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-border/50 px-3 py-2">
        <CaseBackButton onClick={onBack} />
      </div>
      <EmptyState
        icon={<FileX className="h-12 w-12" aria-hidden="true" />}
        title={t("uitest:detail.notFound")}
        actions={
          <Button
            type="button"
            data-testid="case-back-to-cases"
            variant="outline"
            className={HOVER_CLASS}
            onClick={() => navigate(CASES_PATH)}
          >
            {t("uitest:detail.backToCases")}
          </Button>
        }
      />
    </div>
  );
}

// —— 标签栏 ——

/** 四个标签页各自的计数；null = 还取不到（不显示数字） */
type TabCounts = Record<CaseDetailTab, number | null>;

/** 内容区（标签页内容）的 id：标签栏每个标签的 aria-controls 都指它 */
const CASE_TABPANEL_ID = "case-tabpanel";

/** 标签栏的四个标签（DR39），计数拼进 label——null = 还取不到，不显示数字。
 *  标签与计数写在同一个文字里：可访问名才是「运行记录 12」（可访问名的计算会
 *  丢掉只含空白的文本节点、并裁掉每个文本节点两端的空白——拆成两个节点就成了
 *  「运行记录12」） */
function caseTabItems(
  t: TFunction,
  counts: TabCounts,
): ReadonlyArray<TabItem<CaseDetailTab>> {
  return CASE_DETAIL_TABS.map((key) => {
    const label = t(`uitest:detail.tabs.${key}`);
    const count = counts[key];
    return {
      key,
      label: count === null ? label : `${label} ${count}`,
      id: `case-tab-${key}`,
      testId: `case-tab-${key}`,
    };
  });
}

/** 草稿提示条（R6 消费方契约）：persisted 且未在编辑才显示——restorePersisted 后
 *  persisted 仍 true，仅凭 persisted 门控会横幅滞留 */
function DraftBanner({
  onRestore,
  onDiscard,
}: {
  onRestore: () => void;
  onDiscard: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="draft-banner"
      className="flex shrink-0 items-center justify-between gap-3 border-b border-border/50 bg-primary-subtle px-3 py-2"
    >
      <span className="text-sm text-foreground">
        {t("uitest:detail.draftFound")}
      </span>
      <div className="flex shrink-0 gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={`h-7 ${HOVER_CLASS}`}
          onClick={onRestore}
        >
          {t("uitest:detail.restoreDraft")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={`h-7 ${HOVER_CLASS}`}
          onClick={onDiscard}
        >
          {t("uitest:detail.discardDraft")}
        </Button>
      </div>
    </div>
  );
}

/** 编辑器的外部选中推进（StepsEditor 的 externalSelect，按对象身份触发） */
interface EditorSelect {
  index: number;
  nonce: number;
}

// —— 就绪态 ——

/** 复制用例对话框的开合：null = 关着；开着时带着关框后焦点还给谁——标题行
 *  「⋯ → 复制一份」是菜单项，CaseHeader 把触发器随 onDuplicate 的入参传进来
 *  （裁定 B4-22） */
type DuplicateRequest = { returnFocusTo?: ReturnFocusTarget };

/** 就绪态的页面：标题行 + 标签栏 + 信息条 / 信息表单 + 当前标签页（+ 编辑态的底部
 *  操作条）。以 row.id 为 key——换用例时标签页选择、叠加开关、编辑草稿等页面内状态
 *  随之复位 */
function CasePage({
  row,
  starting,
  run,
  onBack,
  onDetailHeldChange,
}: {
  row: UitestCaseRow;
  starting: boolean;
  run: (harName?: string) => Promise<void>;
  onBack: () => void;
  /** 删除进行中让外层停掉详情查询（见 setDetailHeld） */
  onDetailHeldChange: (held: boolean) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest", "common"]);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const query = parseCaseDetailQuery(searchParams);
  const published = isPublished(row);
  const teamConnId = useTeamConnId();
  const actions = useCaseActions({ row, teamConnId });
  const [duplicate, setDuplicate] = useState<DuplicateRequest | null>(null);
  const [saving, setSaving] = useState(false);
  // 配置校验没过时交给 ConfigTab 标红出问题的行（B3-12；保存被拦后才有内容）
  const [configIssues, setConfigIssues] = useState<ConfigIssue[]>([]);

  // 版本列表：标签栏计数与信息条的「x 由 … 修改」取它（最新在前）；版本历史标签页
  // 里是同一个键，共用一次取数
  const versions = useQuery({
    queryKey: caseVersionsKey(row.id),
    queryFn: () => UitestApi.caseVersions(row.id),
  });
  // 运行统计：键与 hooks/use-case-table 同一字面量，与用例页共用缓存
  const stats = useQuery({
    queryKey: ["uitest", "runStats", row.workspaceId],
    queryFn: () => UitestApi.caseRunStats(row.workspaceId),
  });
  // 信息条的两个名字（目录名没取到或读取失败时 null——信息条显示「—」）；编辑态
  // 的信息表单直接用同两个查询的结果（目录下拉、凭据下拉）
  const folders = useQuery(folderListQueryOptions(row.workspaceId));
  const credentials = useQuery({
    queryKey: ["uitest", "credentials"],
    queryFn: () => UitestApi.credentialList(),
  });
  const runs = useCaseRuns(row, query.page);

  // 编辑草稿（DR43）：基准每次渲染从用例行重算（draftOfRow 两次调用深等——行 id 确定，
  // 「草稿对基准深不等」就是脏）；draft 非 null 即编辑态
  const saved = draftOfRow(row);
  const draftState = useCaseDraft(row.id, saved);
  const { draft, dirty, persisted } = draftState;
  const editing = draft !== null;
  // 当前生效的配置：编辑态是草稿里的（HAR 组跟着草稿的开关取文件），查看态是库内值
  const config = editing && draft !== null ? draft.config : saved.config;
  const har = useQuery({
    queryKey: caseHarKey(row.id),
    queryFn: () => UitestApi.harList(row.id),
    enabled: config.harReplay,
  });
  const harFiles: UitestHarFile[] | null = config.harReplay
    ? (har.data ?? [])
    : null;
  // HAR 文件列表的取数状态（终审修复波 C-04，DR81 四态）：开录制时才有——取数在途
  // （含出错态点「重试」后的重取，复审补修 S-7）/ 失败交 ConfigTab 出状态文案，不折成
  // 「还没有录制的文件」；手里有数据时后台重取（失败或在途）都停在 ready——列表
  // 不闪成「正在读取」、不进出错态（与版本历史右栏同口径）。标题行「运行 ▾」拿的
  // harFiles 不动
  const harStatus: "loading" | "error" | "ready" | undefined = !config.harReplay
    ? undefined
    : har.data !== undefined
      ? "ready"
      : har.isFetching || !har.isError
        ? "loading"
        : "error";

  // 删 HAR 录制（清欠批 2026-12-28）：单删与清空同一个 handler（fileName
  // 缺省 = 清空），都过确认框；成功后失效 harList 查询（config 关着时列表
  // 不显示，失效无副作用）。团队只读行也出（HAR 目录跟用例走，行本身可删
  // 录制——与目录/优先级两个本地字段同口径）
  const { confirm: confirmHar, dialog: harDeleteDialog } = useConfirm();
  const [harBusy, setHarBusy] = useState(false);
  async function handleDeleteHar(fileName?: string) {
    if (harBusy) return; // 删除请求在途：忽略再点（rm 幂等，这里只为少弹框）
    const confirmed = await confirmHar(
      fileName !== undefined
        ? {
            title: t("uitest:config.harDeleteConfirmTitle"),
            description: t("uitest:config.harDeleteConfirmBody", {
              name: fileName,
            }),
            destructive: true,
          }
        : {
            title: t("uitest:config.harClearConfirmTitle"),
            description: t("uitest:config.harClearConfirmBody", {
              count: harFiles?.length ?? 0,
            }),
            destructive: true,
          },
    );
    if (!confirmed) return;
    setHarBusy(true);
    try {
      await UitestApi.harDelete(row.id, fileName);
      await queryClient.invalidateQueries({ queryKey: caseHarKey(row.id) });
      toast.success(t("uitest:config.harDeleted"));
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    } finally {
      setHarBusy(false);
    }
  }

  // 私有行且步骤解析得了才可编辑（录制 / 编辑）；步骤解析不了的判定
  // 单份在 components/editor/step-forms 的 stepsSourceError（stepsJson 不是字符串的
  // 异常行同按解析失败处理）。回滚不绑在这上面（评审修复轮 1 M7）：查看态私有行都
  // 给——步骤解析不了的行不能编辑、导出 spec 也失败，回到能解析的旧版只剩这条路；
  // 编辑态不出（B3-8：版本历史在编辑态只读）
  const stepsError = useMemo(
    () => stepsSourceError(row.stepsJson),
    [row.stepsJson],
  );
  const canEdit = !published && stepsError === null;
  const canRollback = !published && !editing;

  // 录制编排（DR80 / B3-21）：录制与拾取的状态、所有权、三个录制事件的订阅都在
  // hooks/use-case-recorder；页面只把草稿、用例的入口地址与 updateDraft 交给它
  const recorder = useCaseRecorder({
    caseId: row.id,
    baseUrl: row.baseUrl,
    draft,
    updateDraft: draftState.update,
  });
  // 登录态保存选项（清欠批 2026-12-28）：只在 recorder.sealedLoginState 非空
  // （本会话停录拿到登录态）时随编辑态出。缺省对齐 AI 通道 save_case 语义
  // ——已绑定凭据默认刷新它（就地重录，共享凭据一处重录多用例生效）、没有
  // 默认铸新的；「不保存」是显式选项。mint 的名字缺省用例名，可改
  const [loginCapture, setLoginCapture] = useState<"skip" | "mint" | "refresh">(
    "skip",
  );
  const [mintName, setMintName] = useState("");
  useEffect(() => {
    if (recorder.sealedLoginState === null) return;
    setLoginCapture(row.credentialId !== null ? "refresh" : "mint");
    setMintName(row.name);
  }, [recorder.sealedLoginState, row.credentialId, row.name]);
  // 编辑器的外部选中推进：两个来源——录制插入后 hook 把选中推到新插入的那一行
  // （recorder.externalSelect）、地址上的 ?step=N 指到第 N 步。谁后到谁生效，在页面
  // 合成一条流交给 StepsTab（StepsEditor 只认一个 externalSelect）
  const [editorSelect, setEditorSelect] = useState<EditorSelect | null>(null);
  useEffect(() => {
    if (recorder.externalSelect !== null) {
      setEditorSelect(recorder.externalSelect);
    }
  }, [recorder.externalSelect]);
  const pushEditorSelect = (index: number) =>
    setEditorSelect((prev) => ({ index, nonce: (prev?.nonce ?? 0) + 1 }));
  const editorRecorder: CaseRecorder = {
    ...recorder,
    externalSelect: editorSelect,
  };

  const folderName =
    row.folderId === null
      ? null
      : (folders.data?.find((folder) => folder.id === row.folderId)?.name ??
        null);
  const credentialName =
    row.credentialId === null
      ? null
      : (credentials.data?.find((item) => item.id === row.credentialId)?.name ??
        null);
  const running = stats.data?.runningCaseIds.includes(row.id) ?? false;
  const flaky =
    stats.data?.stats.find((stat) => stat.caseId === row.id)?.flaky === true;
  const source: UitestCaseVersionSource | null =
    versions.data?.[0]?.source ?? null;

  /** 切标签页 / 翻页写回地址（replace，不堆历史）：以解析后的四个参数为底（tab /
   *  edit / step / page，lib/case-detail-route 的 parseCaseDetailQuery 产物——不是
   *  「当前地址上有什么就留什么」，别的参数不在这里续）——查看态不消费 step、
   *  也不清掉它（B3-22）；编辑态地址上没有 edit（进编辑不写地址） */
  function writeQuery(patch: Partial<CaseDetailParams>): void {
    navigate(
      toCasePath(row.id, {
        tab: query.tab,
        edit: query.edit || undefined,
        step: query.step ?? undefined,
        page: query.page,
        ...patch,
      }),
      { replace: true },
    );
  }

  /** 进某次运行的结果页：压栈，来路 state 带用例 id（运行页的返回判据读它；
   *  地址经 runLocation 拼） */
  const openRun = (runId: number) => {
    const target = runLocation(runId, row.id);
    navigate(target.pathname, { state: target.state });
  };

  // 乐观锁基准（B3-7）：进入编辑态那一刻用例行的 updatedAt——保存时用它，不用保存
  // 那一拍的行值。五个入口都经 enterEdit 记它；盘上恢复的草稿不存基准，取恢复那一刻
  // 的行值；保存冲突后换成详情重取拉回来的行值（再存即覆盖，见 handleSaveEdit）
  const lockBaseRef = useRef(row.updatedAt);
  // 同一次 ?edit=1 只处理一次（见下面的 effect）
  const handledEditRef = useRef(false);
  // 编辑态下 ?step=N 每次变化消费一次（B3-22）：记下已消费的 N；退出编辑态后重新武装
  const consumedStepRef = useRef<number | null>(null);
  // 「录制」= 进编辑态并立刻开录（DR43）：置标记，等草稿非 null 的那一拍在 effect 里
  // 开录——同一拍草稿还是 null（setState 还没回流），直接调 toggleRecord 读不到凭据
  const wantRecordRef = useRef(false);

  /** 进入编辑态（「编辑」「录制」、?edit=1、恢复草稿四个入口都经这里）：
   *  先记乐观锁基准，再按来源落草稿——盘上恢复的草稿由 restorePersisted 用当前基准
   *  补缺的键（批 3 之前落的草稿没有目录 / 优先级 / 配置）。record 为真是「录制」
   *  入口：进编辑态并开录（只对新建草稿有意义） */
  function enterEdit({
    restore = false,
    record = false,
  }: { restore?: boolean; record?: boolean } = {}) {
    // 新一轮编辑：上一会话残留的登录态作废（清欠批 2026-12-28——只跟本次
    // 录制会话走）
    recorder.clearLoginState();
    lockBaseRef.current = row.updatedAt;
    setConfigIssues([]);
    if (restore) draftState.restorePersisted();
    else draftState.beginEdit();
    if (record) {
      wantRecordRef.current = true;
      // 「录制」入口不消费地址上的 ?step=N（终审修复波 R-04）：步骤 effect 每次
      // 进编辑态都会重新消费它——对「编辑」入口是对的（地址指到哪步就选哪步，
      // DR2「地址即状态」），对录制却有副作用：选中步被推到第 N 步，录进步落进
      // 第 N 步之后而不是尾部（R20）。预先标成已消费，录进步照旧落在尾部
      consumedStepRef.current = query.step;
    }
  }

  // 「录制」入口的落地：草稿出来了（凭据读得到）才开录，随即清标记（只开一次）
  useEffect(() => {
    if (!wantRecordRef.current || draft === null) return;
    wantRecordRef.current = false;
    void recorder.toggleRecord();
  });

  // 接住 ?edit=1（DR5 / DR25：新建用例对话框创建成功后的落点）：用例加载完
  // （CasePage 只在就绪态挂载）、内存里没有草稿、盘上也没有 persisted 草稿、且这行
  // 可编辑才进编辑态——走的是「编辑」同一条路（没有编辑入口的行——已发布行、步骤
  // 解析不了的行——同样进不去）。无论进没进都只删 edit 一个参数（replace，不留一条
  // 带参历史——不清的话，之后每次回到非编辑态（取消）都会被再拉回编辑态；tab /
  // step / page 留着，13-A 的 writeQuery 同一口径）。同一次 ?edit=1 只处理一次：
  // RouterProvider 把路由状态同步给 React 要滞后一拍（实测：router.state 已清参、
  // useSearchParams 还读到带参的旧地址）——这期间别的更新（取消编辑、丢弃草稿）让
  // effect 重跑，不能再进一次编辑态、也不能再发一次清参导航。参数从地址上消失后
  // 重新武装，之后再来的 ?edit=1 照常接
  useEffect(() => {
    if (!query.edit) {
      handledEditRef.current = false;
      return;
    }
    if (handledEditRef.current) return;
    handledEditRef.current = true;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete("edit");
        return next;
      },
      { replace: true },
    );
    if (draft !== null || persisted || !canEdit) return;
    enterEdit();
    // enterEdit 读的是这一拍的 row / draftState：effect 只在这几个值变化时重跑，
    // 重跑时 handledEditRef 已拦住后续
  }, [query.edit, draft, persisted, canEdit, setSearchParams]);

  // 编辑态消费 ?step=N（DR5 / B3-22：从运行结果页「在编辑器里看这一步」跳来）：
  // 选中第 N 步（从 0 起的顶层序号）——recorder 的选中步 ref 与编辑器的展开卡都推到
  // 那一步；越界的 N 落到最后一步。每次 N 变化消费一次；查看态忽略它、不主动清掉
  useEffect(() => {
    if (!editing) {
      consumedStepRef.current = null;
      return;
    }
    if (
      draft === null ||
      query.step === null ||
      consumedStepRef.current === query.step
    ) {
      return;
    }
    consumedStepRef.current = query.step;
    const last = draft.steps.length - 1;
    if (last < 0) return;
    const index = Math.min(query.step, last);
    recorder.onSelectedChange(index);
    pushEditorSelect(index);
  });

  /** 取消编辑：录制中先停录（fix #3 裁定：退出编辑即放弃本条落点，录制产物无处
   *  落地的会话不该悬空），拾取进行中收拾取（终审修复波 R-05 同族——否则提示条随
   *  草稿消失、拾取会话却还在主进程里挂着），丢掉草稿（盘上已落的草稿留着，可
   *  恢复）、清掉配置的标红 */
  function handleCancelEdit() {
    if (recorder.recording) recorder.stopOwnedRecording();
    if (recorder.pickingKind !== null) recorder.cancelPick();
    setConfigIssues([]);
    draftState.cancelEdit();
  }

  // 路由脏守卫（data router 前提——useBlocker 要求 DataRouterContext）：草稿脏
  // （目录 / 优先级 / 配置都在草稿里，B3-6）时拦截离开，确认框（useConfirm）决定
  // proceed / reset——离开保留草稿可恢复。只拦「离开本页」：目标地址的 pathname 变了
  // 才拦——切标签页 / 翻页 / 清 ?edit=1 都是同一 pathname 下的 replace 导航，草稿还在
  // 内存里，不是离开（按 dirty 一个布尔拦的话，脏着的时候连标签页都切不了）。
  // 判定函数的身份要稳定（useBlocker 的 effect 以它为依赖，每次渲染换新会把 blocked
  // 态删掉重建——确认框开着时切换语言那条就坏了）：脏态经 ref 读。
  // 确认框是异步的：同一次拦截只问一次——记下已问过的那次拦截的目标 location
  // （blocker 停在 blocked 期间它是同一个对象，reset / proceed 之后再拦是新对象）。
  // effect 的依赖在拦截期间可能变（t 随切换语言换新），重跑时不能再问：再问会把前一
  // 个按「取消」结掉——等于替用户选了留下，框里剩下的那个点「离开」也不再放行。
  // returnFocusTo 不传（B3-16 的缺省：还给守卫触发前聚焦的元素）
  const { confirm: confirmLeave, dialog: leaveDialog } = useConfirm();
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);
  const blockLeave = useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) =>
      dirtyRef.current && nextLocation.pathname !== currentLocation.pathname,
    [],
  );
  const blocker = useBlocker(blockLeave);
  const askedLocationRef = useRef<Location | null | undefined>(undefined);
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    const target = blocker.location;
    if (askedLocationRef.current === target) return;
    askedLocationRef.current = target;
    void confirmLeave({
      title: t("uitest:detail.leaveDirtyTitle"),
      description: t("uitest:detail.leaveDirtyBody"),
      confirmLabel: t("uitest:detail.leaveConfirm"),
      destructive: true,
    }).then((leave) => {
      if (leave) blocker.proceed();
      else blocker.reset();
    });
  }, [blocker, confirmLeave, t]);

  /** 保存（DR43：一个动作、至多三次调用）。闸的次序照旧页 handleSaveEdit——
   *  1. 草稿基准解析不了（只有经「恢复草稿」进来的编辑面会碰到）→ toast 带原因，不发请求
   *     （终审修复波：解析失败会被吞成空草稿，完整度门对空数组放行）；
   *  2. 完整度闸（firstIncompleteStep 单源——团队区 CentralCaseEditor 共用）；
   *  3. schema 校验（stepsDraftError，台账 P3-12——完整度闸不镜像的规则：上传文件名
   *     含 / 或反斜杠、内容长度上限等；落库后详情面即转只读，编辑器里没有修复出口）；
   *  4. 配置校验（B3-12：渲染层先做一遍，文案走 i18n；主进程再裁决一次）——只在配置
   *     改了（configJsonToWire 有产出）时才跑：库里合法的 {"vars":{"a":""}} 读出草稿即报
   *     varValueRequired，先校验的话只改名称的保存也会被拦（Task 8 的订正）；拦下后切到
   *     配置标签页、issues 交给 ConfigTab 标红；
   *  5. caseUpdate 带乐观锁。字段语义（终审 #1/#2）：baseUrl/description 恒发（空串=
   *     清空——条件展开「不传键不更新」≠「清空」）；stepsJson 仅 steps 深不等才发
   *     （repo 以文本不等判清视觉基线，库内可能是带排版原文，恒发 compact 序列化会误清
   *     基线，含「改了又改回」假阳性）；tagsJson 恒发（"[]" 即清标签）；configJson 只在
   *     与库内值归一后不同才发（否则没配过配置的用例每次保存都多出一版；null = 清掉）。
   *  成功后依次：clearPersisted → cancelEdit → 录制中就停录 → 目录与优先级和用例行
   *  当前值不同才各调一次专用通道（不带锁、失败只 toast、不回滚）→ 失效（详情键、
   *  版本、列表——经 invalidateAfterCaseWrite 一次调全，见函数内注释）→
   *  toast「已保存」。冲突（CaseStaleConflictError）不 cancelEdit——保持编辑态由
   *  用户决定：toast 说明后果（staleConflictSave）+ 经 invalidateAfterCaseWrite
   *  失效（详情键在内，版本与用例列表一并——别人写过这一行；R-02）拉新行，拉回后
   *  基准换成缓存里的行值（评审前补修：B3-7 堵的是「不知道就被覆盖」——toast 之后
   *  用户是知情的，再点「保存」带新基准、以草稿覆盖对方那次修改；重取失败时
   *  缓存里没有更新的行，基准等于没换，下一次保存再冲突一次、再提示一次）。其余
   *  失败同样保持编辑态。保存不导航 */
  async function handleSaveEdit() {
    const current = draft;
    if (current === null) return;
    if (stepsError !== null) {
      toast.error(stepsReadOnlyNote(t, stepsError));
      return;
    }
    const incomplete = firstIncompleteStep(current.steps);
    if (incomplete !== null) {
      toast.error(
        t("uitest:editor.incomplete", {
          index: incomplete.index + 1,
          reason: t(`uitest:editor.${incomplete.reason}`),
        }),
      );
      return;
    }
    const draftError = stepsDraftError(current.steps);
    if (draftError !== null) {
      toast.error(t("uitest:editor.stepsInvalid", { message: draftError }));
      return;
    }
    const configJson = configJsonToWire(current.config, row.configJson);
    if (configJson !== undefined) {
      // 带基准（终审修复波 C-01）：库内原样、没碰过的空值行不拦——那些是 core
      // 收的形态，用户只改了配置里别的键不该被它们挡住
      const issues = validateConfigDraft(current.config, saved.config);
      if (issues.length > 0) {
        setConfigIssues(issues);
        writeQuery({ tab: "config" });
        toast.error(t(issues[0].messageKey));
        return;
      }
    }
    // 登录态保存（清欠批 2026-12-28）：铸新凭据必须有名字。录制中直接保存
    // 不带这一段（还没停录、没有出参）——停录拿到的登录态在退出编辑后作废
    const capture =
      recorder.sealedLoginState !== null && loginCapture !== "skip"
        ? {
            sealed: recorder.sealedLoginState,
            mode: loginCapture,
            ...(loginCapture === "mint" ? { name: mintName.trim() } : {}),
          }
        : undefined;
    if (capture !== undefined && capture.mode === "mint" && !capture.name) {
      toast.error(t("uitest:detail.loginStateNameRequired"));
      return;
    }
    setConfigIssues([]);
    setSaving(true);
    try {
      await UitestApi.caseUpdate(row.id, {
        name: current.name.trim(),
        baseUrl: current.baseUrl.trim(),
        description: current.description,
        tagsJson: JSON.stringify(tagsToArray(current.tags)),
        credentialId: current.credentialId,
        ...(JSON.stringify(current.steps) !== JSON.stringify(saved.steps)
          ? { stepsJson: serializeSteps(current.steps) }
          : {}),
        ...(configJson !== undefined ? { configJson } : {}),
        ...(capture !== undefined ? { loginStateCapture: capture } : {}),
        expectedUpdatedAt: lockBaseRef.current,
      });
      draftState.clearPersisted();
      draftState.cancelEdit();
      // 保存成功即退出编辑：录制中先停录（fix #3——同取消路径，本条已落库、后续
      // 录制步骤无处落地的会话不悬空）；登录态选项一并清（已随保存落库或被
      // 显式跳过，不再留给下一轮编辑）
      if (recorder.recording) recorder.stopOwnedRecording();
      recorder.clearLoginState();
      await applyMetaEdit(current, row);
      // 详情键在 ["uitest","cases"] 前缀之下（B3-5）：invalidateAfterCaseWrite 的
      // 前缀失效一并盖到它，不再单独失效详情键——两次失效同一拍各触发一次重取
      // （第二次 cancelRefetch 掉第一次），caseGet 会多打一次
      await invalidateAfterCaseWrite(queryClient);
      toast.success(t("uitest:detail.saved"));
    } catch (e) {
      if (e instanceof CaseStaleConflictError) {
        // 冲突没有写入：拉新行（让用户看到别人改了什么）。冲突意味着别人写过这
        // 一行——版本列表与用例列表都变了，而 toast 让用户「到版本历史里看」；
        // 应用缺省 staleTime 30 秒，只失效详情键的话 30 秒内看到的是旧列表（终审
        // 修复波 R-02）：走 invalidateAfterCaseWrite（详情键在 ["uitest","cases"]
        // 前缀之下，是它的超集）
        toast.error(t("uitest:detail.staleConflictSave"));
        await invalidateAfterCaseWrite(queryClient);
        // 基准换成缓存里当前的行值（评审前补修，见 handleSaveEdit 头注）：重取
        // 成功就是别人存过的那一版，再点「保存」带新基准——以草稿覆盖对方那次
        // 修改。重取失败时缓存留的是失败前的行：有比基准新的就用它（那一版已经
        // 显示在页面上、toast 也说明了后果），没有等于没换——下一次保存再冲突
        // 一次、再提示一次。行读不到（查无此用例）不动
        const latest = queryClient.getQueryData<UitestCaseRow | null>(
          caseDetailKey(row.id),
        );
        if (latest != null) lockBaseRef.current = latest.updatedAt;
      } else {
        toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
      }
    } finally {
      setSaving(false);
    }
  }

  // 标题行拿到的动作：删除成功后离开详情页去用例页（requestDelete 回 true = 已删）
  const headerActions: CaseActions = {
    ...actions,
    requestDelete: async (opts) => {
      // 删除进行中停掉详情查询：删除成功后的 ["uitest","cases"] 前缀失效（B3-5 起
      // 盖到详情键）不会把还挂着的本页重拉成「查无此用例」的空态——旧页同一道考虑
      onDetailHeldChange(true);
      const deleted = await actions.requestDelete(opts);
      if (deleted) navigate(CASES_PATH);
      else onDetailHeldChange(false);
      return deleted;
    },
  };

  const counts: TabCounts = {
    steps:
      editing && draft !== null
        ? draft.steps.length
        : countSteps(row.stepsJson),
    runs: runs.data?.total ?? null,
    config: null,
    versions: versions.data?.length ?? null,
  };

  return (
    <>
      <CaseHeader
        row={row}
        running={running}
        flaky={flaky}
        editing={editing}
        canEdit={canEdit}
        harFiles={harFiles}
        starting={starting}
        onBack={onBack}
        onRun={() => void run()}
        onReplayHar={(name) => void run(name)}
        onRecord={() => enterEdit({ record: true })}
        onEdit={() => enterEdit()}
        onDuplicate={(options) =>
          setDuplicate({ returnFocusTo: options?.returnFocusTo })
        }
        actions={headerActions}
      />
      {persisted && !editing && (
        <DraftBanner
          onRestore={() => enterEdit({ restore: true })}
          onDiscard={draftState.clearPersisted}
        />
      )}
      <TabBar
        items={caseTabItems(t, counts)}
        active={query.tab}
        onSelect={(tab) => writeQuery({ tab })}
        variant="underline"
        listClassName="flex shrink-0 items-center gap-1 border-b border-border/50 px-3"
        label={t("uitest:detail.tabs.label")}
        panelId={CASE_TABPANEL_ID}
      />
      <div className="shrink-0 border-b border-border/50 px-3 py-2">
        {editing && draft !== null ? (
          // 编辑态：信息条换成信息表单（DR43；值是草稿的子集，改动直接回草稿）
          <InfoForm
            value={draft}
            folders={folders.data ?? []}
            credentials={credentials.data ?? []}
            onChange={draftState.update}
          />
        ) : (
          <InfoBar
            row={row}
            // 「x 由 … 修改」的时间与来源同源：都取最新一版（终审修复波 R-12）——
            // row.updatedAt 会被启停这类不产生版本的写入刷新
            modifiedAt={versions.data?.[0]?.createdAt ?? row.updatedAt}
            folderName={folderName}
            credentialName={credentialName}
            source={source}
          />
        )}
      </div>
      {/* 标签页内容的面板：可访问名指向选中的标签（标签栏在编辑态照常在，面板也照常） */}
      <div
        id={CASE_TABPANEL_ID}
        role="tabpanel"
        aria-labelledby={`case-tab-${query.tab}`}
        className="flex min-h-0 flex-1 flex-col gap-3 p-3"
      >
        {query.tab === "steps" && (
          <StepsTab
            row={row}
            editing={editing}
            draft={draft}
            updateDraft={draftState.update}
            recorder={editorRecorder}
          />
        )}
        {query.tab === "runs" && (
          <RunsTab
            query={runs}
            pageNo={query.page}
            onRetry={() => void runs.refetch()}
            onPageChange={(page) => writeQuery({ page })}
            onOpenRun={openRun}
          />
        )}
        {query.tab === "config" &&
          (editing && draft !== null ? (
            // 编辑态：配置可改、是草稿的一部分（B3-12）；「回放并运行」不出（B3-8）
            <ConfigTab
              value={draft.config}
              readOnly={false}
              onChange={(config) => draftState.update({ config })}
              issues={configIssues}
              harFiles={harFiles}
              harStatus={harStatus}
              onRetryHar={() => void har.refetch()}
              onDeleteHar={(name) => void handleDeleteHar(name)}
              onClearHar={() => void handleDeleteHar()}
            />
          ) : (
            <ConfigTab
              value={saved.config}
              readOnly
              onChange={notWired}
              harFiles={harFiles}
              harStatus={harStatus}
              onRetryHar={() => void har.refetch()}
              onDeleteHar={(name) => void handleDeleteHar(name)}
              onClearHar={() => void handleDeleteHar()}
              // 查看态的「查看 JSON」显示库内原文（终审修复波 C-05）
              rawJson={row.configJson}
              // 「回放并运行」查看态随标题行「运行 ▾」：两种行都给（DR46 回放是运行，
              // 团队只读行照常——评审修复轮 1 M1）
              onReplayHar={(name) => void run(name)}
            />
          ))}
        {query.tab === "versions" && (
          <VersionsTab
            caseId={row.id}
            currentVersion={row.version}
            canRollback={canRollback}
            expectedUpdatedAt={row.updatedAt}
            // 回滚成功先把缓存里的行换成返回的行——只靠重取的话右栏会先短暂停在
            // 回滚前的那一版（失效在 VersionsTab 里已照常做过）
            onRolledBack={(updated) =>
              queryClient.setQueryData(caseDetailKey(row.id), updated)
            }
          />
        )}
      </div>
      {editing && recorder.sealedLoginState !== null && (
        // 本会话停录拿到登录态（清欠批 2026-12-28）：保存前选「铸新凭据 /
        // 刷新既有凭据 / 不保存」，随那一次「保存」经 loginStateCapture 落库
        <div
          data-testid="login-state-capture"
          className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border/50 px-3 py-2"
        >
          <span className="text-xs text-muted-foreground">
            {t("uitest:detail.loginStateFound")}
          </span>
          <Select
            value={loginCapture}
            onValueChange={(next) =>
              setLoginCapture(next as "skip" | "mint" | "refresh")
            }
          >
            <SelectTrigger
              aria-label={t("uitest:detail.loginStateFound")}
              className="h-7 w-44"
            >
              <SelectValue>
                {loginCapture === "refresh"
                  ? t("uitest:detail.loginStateRefresh", {
                      name: credentialName ?? `#${String(row.credentialId)}`,
                    })
                  : loginCapture === "mint"
                    ? t("uitest:detail.loginStateMint")
                    : t("uitest:detail.loginStateSkip")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent className={POPOVER_CLASS}>
              {row.credentialId !== null && (
                <SelectItem value="refresh">
                  {t("uitest:detail.loginStateRefresh", {
                    name: credentialName ?? `#${String(row.credentialId)}`,
                  })}
                </SelectItem>
              )}
              <SelectItem value="mint">
                {t("uitest:detail.loginStateMint")}
              </SelectItem>
              <SelectItem value="skip">
                {t("uitest:detail.loginStateSkip")}
              </SelectItem>
            </SelectContent>
          </Select>
          {loginCapture === "mint" && (
            <Input
              aria-label={t("uitest:detail.loginStateNameLabel")}
              placeholder={row.name}
              value={mintName}
              onChange={(event) => setMintName(event.target.value)}
              className="h-7 w-40"
            />
          )}
        </div>
      )}
      {editing && (
        // 编辑态底部固定「取消」「保存」（DR43）；保存期间「保存」禁用并转圈
        <div
          data-testid="case-edit-footer"
          className="flex shrink-0 justify-end gap-2 border-t border-border/50 px-3 py-2"
        >
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={`h-7 ${HOVER_CLASS}`}
            onClick={handleCancelEdit}
          >
            {t("common:cancel")}
          </Button>
          <Button
            type="button"
            size="sm"
            className="h-7"
            disabled={saving}
            onClick={() => void handleSaveEdit()}
          >
            {saving && (
              <Loader2
                className="h-3.5 w-3.5 animate-spin"
                aria-hidden="true"
              />
            )}
            {t("uitest:detail.save")}
          </Button>
        </div>
      )}
      {actions.confirmDialog}
      {/* HAR 删除 / 清空的确认框（清欠批 2026-12-28） */}
      {harDeleteDialog}
      {/* 离开守卫的确认框 */}
      {leaveDialog}
      {/* 登录态用例发布携带对话框：团队只读行没有发布入口，对话框也不挂；
          关框后焦点还到标题行「⋯」触发器（publish 传进来的） */}
      {published ? null : (
        <PublishCarryDialog
          row={row}
          open={actions.carryOpen}
          onOpenChange={actions.setCarryOpen}
          returnFocusTo={actions.carryReturnFocusTo}
          onPublish={(opts) => void actions.doPublish(opts)}
        />
      )}
      {/* 复制用例对话框：源就是本用例，源下拉不给别的候选（cases=[]）；关框后
          焦点还到标题行「⋯」触发器 */}
      <DuplicateCaseDialog
        open={duplicate !== null}
        onOpenChange={(open) => {
          if (!open) setDuplicate(null);
        }}
        returnFocusTo={duplicate?.returnFocusTo}
        source={row}
        cases={[]}
        workspaceId={row.workspaceId}
      />
    </>
  );
}

export default function CaseDetailView(): JSX.Element {
  const { id } = useParams<{ id: string }>();
  const caseId = Number(id);
  const navigate = useNavigate();
  const { starting, run } = useRunCase(caseId, (runId) => {
    const target = runLocation(runId, caseId);
    navigate(target.pathname, { state: target.state });
  });
  // 删除进行中停掉详情查询（停用中的查询不算活动，前缀失效不重拉它）；取消或失败
  // 后恢复——恢复时数据已过期会重取一次
  const [detailHeld, setDetailHeld] = useState(false);
  const caseQuery = useQuery({
    queryKey: caseDetailKey(caseId),
    queryFn: () => UitestApi.caseGet(caseId),
    enabled: !detailHeld,
  });
  const back = useBack();
  const row = caseQuery.data;
  if (row === undefined) {
    if (caseQuery.isError) {
      return (
        <LoadErrorState
          testId="case-detail-error"
          retryTestId="case-detail-retry"
          titleKey="uitest:detail.loadFailed"
          error={caseQuery.error}
          onRetry={() => void caseQuery.refetch()}
        />
      );
    }
    return (
      <LoadingState
        testId="case-detail-loading"
        messageKey="uitest:detail.loading"
      />
    );
  }
  if (row === null) return <CaseMissing onBack={back} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <CasePage
        key={row.id}
        row={row}
        starting={starting}
        run={run}
        onBack={back}
        onDetailHeldChange={setDetailHeld}
      />
    </div>
  );
}
