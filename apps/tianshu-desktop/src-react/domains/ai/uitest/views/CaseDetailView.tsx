// src-react/domains/ai/uitest/views/CaseDetailView.tsx
/**
 * 用例详情页（T11，automation TaskDetailView 先例风格；T12 运行详情
 * 完整版接入；编辑器一批 Task 7 编辑面集成）：
 * - 顶栏（page-header）：返回 + 用例名 + 删除（confirm → caseDelete →
 *   回列表）/ 导出 spec / 重放（runCase → 开跑后由 runStarted 订阅带到
 *   这次运行的结果页，DR23——只跟本页发起的重放；定时回归、会话里的重放
 *   是后台运行，不带走页面）；
 * - 左栏：信息行（名称/入口地址/启停开关 caseUpdate enabled）+ 步骤区
 *   （只读 StepTimeline）；「编辑信息」/「编辑步骤」进入统一编辑态
 *   （编辑器一批 Task 7，spec R6/R8/R9）——信息卡变元数据表单（名称/
 *   入口地址/描述/标签/登录态凭据下拉，credentialList 数据源）+ 步骤区
 *   变 StepsEditor + 底部保存/取消条；一次保存一次乐观锁（caseUpdate
 *   patch 含 expectedUpdatedAt——baseUrl/description 恒发空串可清空、
 *   stepsJson 仅 steps 深不等才发防误清基线，冲突 toast 且保持编辑态由用户决
 *   定）；编辑草稿 useCaseDraft（dirty 防抖落 localStorage，恢复提示条
 *   以 persisted && draft===null 门控）；useBlocker 脏守卫（data router
 *   前提）；centralId 非空（团队只读行，R69）零编辑/删除入口；PA 批 4b
 *   终审修复波（终审 I-1）：步骤解析不了（本端 schema 不认识的步骤）即
 *   转只读——「编辑信息」/「编辑步骤」两个入口都不出（统一编辑态会挂载
 *   StepsEditor，而 JSON 模式显示的是解析后的草稿、会显示成 []，不是修复
 *   的出口，一并挡住），步骤标题下给出带原因的说明；保存入口另有一道
 *   保险（草稿基准解析不了直接拒绝，不发更新请求）；PA 批 4b 合并后补充
 *   修复（台账 P3-12）：保存闸在完整度闸之后再过一遍 parseSteps
 *   （stepsDraftError）——完整度闸不镜像的 schema 规则（上传文件名含 /
 *   或反斜杠、内容长度上限等）不再经表单模式落库，toast 带原因、保持
 *   编辑态；
 * - 右栏：运行历史列表（triggerType 徽标/status/durationMs/startedAt），
 *   行点击进这次运行的结果页（DR 批2 Task 9，裁定 R-25：此前在页内展开
 *   components/RunDetail——该组件已退役，运行详情单份在运行结果页 RunView）；
 * - runStarted 订阅（R21 review Important 1）：uitest:runStarted（caseId
 *   匹配）→ 失效运行历史复数键；是本页点「重放」发起的那次才跳到该运行的
 *   结果页（压栈，「返回」回到用例页）。订阅走 hooks/use-run-observe 的
 *   useRunStartedFollow——页面层跟随订阅的单份实现（全局失效另有一份，在
 *   src-react/lib/query-invalidate-events.ts；别再手写第三份）。
 *   三期 Task 1 的 runFinished 订阅已删（R-25）——页内没有运行详情键了，
 *   刷新由全局失效负责（src-react/lib/query-invalidate-events.ts）；
 * - 录制编排（第二批 Task 5）：DR 批3 Task 9 抽成 hooks/use-case-recorder
 *   （DR80 第一步——录制 / 拾取的状态、三事件订阅、开录 / 停录 / 拾取的
 *   处理函数都在那里，逻辑逐字未动，说明见那里）；本页只留两处停录
 *   调用点——退出编辑（取消/保存成功）录制中自动停录（fix #3）；
 * - 查询失败显式错误态（回填 store currentCaseError），不静默空态。
 * - DR 批1 Task 15（旧详情页过渡——整体重建在批 3）：两个系统确认框（脏
 *   守卫、删除）换成 useConfirm；编辑表单加「目录」「优先级」两个下拉
 *   （DR58 本地字段——不进 caseUpdate，保存时与进入编辑态那一刻的初值比较，
 *   变了才各调一次专用通道 caseSetFolder / caseSetPriority）；接住 ?edit=1
 *   （新建用例对话框创建成功后的落点：加载完直接进编辑态，随后清参）；
 *   返回、删除成功、查无此用例三处导航改指新用例页 /module/ai/uitest/cases。
 *   DR 批1 终审修复：只改目录 / 优先级也算未保存（离开守卫按草稿与目录 /
 *   优先级两类脏各出一句文案，两者同时脏用合并文案；目录 / 优先级不进草稿，
 *   离开就丢）；两个下拉的显示值不再被 `??` 回落成旧值（选「未分组 / 未设置」
 *   看得见）；删除成功后失效用例列表（带缓存的列表里被删的行不能留着）。
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useBlocker,
  useNavigate,
  useParams,
  useSearchParams,
  type Location,
} from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ArrowLeft,
  CircleAlert,
  Download,
  History,
  Loader2,
  Play,
  Trash2,
} from "lucide-react";
import { serializeSteps } from "@tianshu/core/uitest/schema";
import IconTooltip from "@/components/common/icon-tooltip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { usePageHeader } from "@/components/layout/page-header.store";
import {
  formatDateTime,
  formatDuration,
} from "@/domains/ai/automation/lib/run-display";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import {
  UitestApi,
  CaseStaleConflictError,
  type UitestCaseRow,
  type UitestPriority,
  type UitestRunRow,
} from "../api/uitest.api";
import { useUitestStore } from "../store/uitest.store";
import {
  countSteps,
  parseCaseTags,
  parseStepsOrEmpty,
  triggerTypeKey,
} from "../lib/display";
import { buildSpecSource } from "../lib/spec-export";
import { RUNS_PATH } from "../lib/run-list";
import { RunStatusBadge } from "../components/RunStatusBadge";
import StepTimeline from "../components/StepTimeline";
import StepsEditor from "../components/editor/steps-editor";
import {
  firstIncompleteStep,
  stepsDraftError,
  stepsReadOnlyNote,
  stepsSourceError,
} from "../components/editor/step-forms";
import {
  useCaseDraft,
  type CaseEditDraft,
} from "../components/editor/use-case-draft";
import { useConfirm } from "../components/confirm-dialog";
import {
  FolderSelect,
  FormField,
  PrioritySelect,
} from "../components/case-table/selects";
import { toPriority } from "../lib/case-table";
import { useFolderList } from "../hooks/use-folder-list";
import { invalidateAfterCaseWrite } from "../hooks/invalidate-after-case-write";
import { useRunStartedFollow } from "../hooks/use-run-observe";
import { useCaseRecorder } from "../hooks/use-case-recorder";

/** 新用例页（DR 批1）：返回、删除成功、查无此用例三处导航的落点 */
const CASES_PATH = "/module/ai/uitest/cases";

/** 编辑态里目录与优先级的表单值（DR58 本地字段，不进 CaseEditDraft、不走
 *  caseUpdate）。initial 是进入编辑态那一刻 caseRow 上的值——保存时与表单
 *  值比较，变了才调专用通道 */
interface MetaEdit {
  /** null = 未分组 */
  folderId: number | null;
  /** null = 未设置 */
  priority: UitestPriority | null;
  initial: { folderId: number | null; priority: UitestPriority | null };
}

/** 专用通道单发：失败只 toast 原因、不抛（见 applyMetaEdit） */
async function reportFailure(run: () => Promise<unknown>): Promise<void> {
  try {
    await run();
  } catch (e) {
    toast.error(mapIpcError(e));
  }
}

/** 保存时的目录与优先级：与进入编辑态那一刻的初值比较，变了才各调一次专用
 *  通道（caseIds 只有本例；不带 expectedUpdatedAt——本地字段直接写列）。
 *  专用通道失败只提示原因、不回滚已成功的 caseUpdate，调用方照旧失效缓存 */
async function applyMetaEdit(
  meta: MetaEdit,
  row: UitestCaseRow,
): Promise<void> {
  if (meta.folderId !== meta.initial.folderId) {
    await reportFailure(() =>
      UitestApi.caseSetFolder({
        workspaceId: row.workspaceId,
        caseIds: [row.id],
        folderId: meta.folderId,
      }),
    );
  }
  if (meta.priority !== meta.initial.priority) {
    await reportFailure(() =>
      UitestApi.caseSetPriority({
        workspaceId: row.workspaceId,
        caseIds: [row.id],
        priority: meta.priority,
      }),
    );
  }
}

/** 逗号分隔标签输入 → 去空数组（保存时转 tagsJson；不去重） */
function tagsToArray(tags: string): string[] {
  return tags
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 单条运行行：triggerType 徽标 + 状态徽标 + 通过步数/耗时 + 时间；行点击
 *  进这次运行的结果页（DR 批2 Task 9，裁定 R-25——不再在页内展开运行详情）。
 *  压栈：结果页的「返回」回到用例页；来路带用例 id，运行已被清理时结果页
 *  靠它给「打开用例」 */
function RunRow({ run, caseId }: { run: UitestRunRow; caseId: number }) {
  const { t } = useTranslation(["uitest"]);
  const navigate = useNavigate();
  return (
    <div className="border-b border-border/30">
      <div
        className="flex cursor-pointer items-center gap-2 px-4 py-2.5 hover:bg-primary-subtle"
        onClick={() =>
          navigate(`${RUNS_PATH}/${run.id}`, { state: { caseId } })
        }
      >
        <Badge
          variant="outline"
          className="border-primary/30 px-1.5 py-0 font-medium text-primary"
        >
          {t(triggerTypeKey(run.triggerType))}
        </Badge>
        <RunStatusBadge status={run.status} />
        <span className="ml-auto shrink-0 text-xs text-muted-foreground">
          {t("uitest:run.stepsSummary", {
            passed: run.passedSteps,
            total: run.totalSteps,
          })}
        </span>
      </div>
      <p className="px-4 pb-1 text-xs text-muted-foreground">
        {formatDateTime(run.startedAt)} ·{" "}
        {formatDuration(run.durationMs ?? undefined)}
      </p>
    </div>
  );
}

export default function CaseDetailView() {
  const { id } = useParams<{ id: string }>();
  const caseId = Number(id);
  const { t } = useTranslation(["uitest", "common"]);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const setCurrentCase = useUitestStore((s) => s.setCurrentCase);
  const setCurrentCaseError = useUitestStore((s) => s.setCurrentCaseError);
  const setCurrentCaseRuns = useUitestStore((s) => s.setCurrentCaseRuns);
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const notFoundRef = useRef(false);
  const { confirm, dialog } = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  const folderFieldId = useId();
  const priorityFieldId = useId();
  // 删除在途：useConfirm 一确认就关框，确认框留驻到请求结束的那道防重保护
  // 没有了——在途期间入口禁用，入口函数里也直接返回（ref 是判据，state
  // 只管按钮的禁用态）
  const [deleting, setDeleting] = useState(false);
  const deleteInFlightRef = useRef(false);
  // 本页点过「重放」、这次运行还没开跑：handleReplay 调 runCase 前置位，
  // runStarted 订阅回调里读一次即清（只跟本页发起的那一次）；runCase 落定
  // 时在 finally 复位——发起在落库前就被拒的话不会有 runStarted，别处之后
  // 发起的运行不能被当成本页发起的
  const replayWantedRef = useRef(false);
  // 目录与优先级的表单值（见 MetaEdit）：进入编辑态那一刻经 initMetaEdit 初始化
  const [metaEdit, setMetaEdit] = useState<MetaEdit | null>(null);

  // 跟随本页发起的重放（DR23 原文：用例详情页上发起的运行带实时画面，开跑后
  // 跳到这次运行的结果页；DR 批2 Task 9 / 终审修复 B2-I1；订阅单份在
  // useRunStartedFollow）：runStarted（caseId 匹配当前用例）先失效运行历史键
  // ——此刻 run 行已落库 running，缓存里还是旧数据，不失效的话回到本页时列表
  // 里没有这次运行；定时回归、会话里的重放是后台运行，只做这一步（右栏那一
  // 行照常出现，用户正在读用例或编辑步骤，页面不离开）。随后读并清
  // replayWantedRef：只有本页点过「重放」的那一次才跳到这次运行的结果页
  // （实时画面在那里看）——压栈，结果页的「返回」回到用例页；来路带用例 id，
  // 运行已被清理时结果页靠它给「打开用例」。runFinished 不在这里订阅——页内
  // 没有运行详情键了，终态刷新由全局失效负责
  useRunStartedFollow(caseId, (runId) => {
    void queryClient.invalidateQueries({
      queryKey: ["uitest", "runs", caseId],
    });
    const wanted = replayWantedRef.current;
    replayWantedRef.current = false;
    if (!wanted) return;
    navigate(`${RUNS_PATH}/${runId}`, { state: { caseId } });
  });

  const caseQuery = useQuery({
    queryKey: ["uitest", "case", caseId],
    queryFn: () => UitestApi.caseGet(caseId),
  });
  const caseRow = caseQuery.data ?? null;
  const runsQuery = useQuery({
    queryKey: ["uitest", "runs", caseId],
    queryFn: () => UitestApi.runList(caseId),
    enabled: caseRow !== null,
  });
  const runs = useMemo(() => runsQuery.data ?? [], [runsQuery.data]);
  const stepCount = caseRow !== null ? countSteps(caseRow.stepsJson) : 0;

  // 编辑草稿基准（编辑器一批 Task 7）：caseRow → CaseEditDraft（tags 逗号
  // 分隔原始输入、steps 结构化）；caseRow 未就绪时 null——beginEdit 落
  // null 由调用方保证 caseRow 就绪后才可进编辑（编辑入口均渲染于
  // caseRow 非空分支）
  const savedDraft: CaseEditDraft | null =
    caseRow === null
      ? null
      : {
          name: caseRow.name,
          baseUrl: caseRow.baseUrl ?? "",
          description: caseRow.description ?? "",
          tags: parseCaseTags(caseRow.tagsJson).join(", "),
          credentialId: caseRow.credentialId,
          steps: parseStepsOrEmpty(caseRow.stepsJson),
        };
  const draftState = useCaseDraft(caseId, savedDraft);
  const draft = draftState.draft;
  const updateDraft = draftState.update;

  // 草稿来源解析不了（终审修复波，终审 I-1；按 stepsJson 记忆化；本地行
  // 一般不会解析失败——团队区同款守卫的纵深防御）：详情面转只读，保存闸
  // 据此直接拒绝。不是字符串（异常的行）同按解析失败处理
  const savedStepsJson = caseRow?.stepsJson;
  const stepsError = useMemo(
    () => stepsSourceError(savedStepsJson),
    [savedStepsJson],
  );

  /** 目录与优先级的表单值按 caseRow 初始化（初值一并记下，保存时比较）——
   *  进入编辑态的入口都要先调它：两个编辑按钮与 ?edit=1 经 enterEdit，
   *  「恢复草稿」在按钮里单独调 */
  function initMetaEdit() {
    if (caseRow === null) return;
    const folderId = caseRow.folderId;
    const priority = toPriority(caseRow.priority);
    setMetaEdit({ folderId, priority, initial: { folderId, priority } });
  }

  /** 进入编辑态（「编辑信息」/「编辑步骤」/ ?edit=1 三处入口） */
  function enterEdit() {
    initMetaEdit();
    draftState.beginEdit();
  }

  // 目录下拉数据源（use-folder-list：与目录树、新建 / 复制对话框同一份查询
  // 定义）：仅编辑态拉取；用例没加载时没有 workspaceId，此时查询不启用
  const foldersQuery = useFolderList(caseRow?.workspaceId, {
    enabled: draft !== null && caseRow !== null,
  });

  // 接住 ?edit=1（DR25；DR5：本批只做 ?edit=1 进编辑态，?tab= 与 &step=N
  // 是批 3 的事）：新建用例对话框创建成功后跳 /case/<id>?edit=1——用例加载
  // 完、本地没有未保存的草稿（内存 draft 为空、盘上也没有 persisted 草稿）
  // 时直接进入编辑态，走的是「编辑信息」同一条路（没有编辑入口的行——已
  // 发布行 R69、步骤解析不了的行——同样进不去）；随后清掉参数（replace，
  // 不留一条带参历史）——不清的话，之后每次回到非编辑态（取消）都会被再
  // 拉回编辑态。本页只认 edit 一个参数，所以整包清空；批 2 起运行结果页的
  // 错误摘要卡会发 ?edit=1&step=N（「在编辑器里看这一步」）——step 本页不
  // 认、随整包清掉，落在步骤区顶上而不是那一步（过渡期可接受；批 3 重建
  // 详情页时改成只删 edit、接住 step 与 tab）
  const wantsEdit = searchParams.get("edit") === "1";
  // 同一次 ?edit=1 只处理一次：RouterProvider 把路由状态同步给 React 要滞后
  // 一拍（实测：router.state 已清参、useSearchParams 还读到带参的旧地址）——
  // 这期间别的更新（取消编辑、丢弃草稿）让 effect 重跑，不能再进一次编辑
  // 态、也不能再发一次清参导航。参数从地址上消失后重新武装，之后再来的
  // ?edit=1 照常接
  const handledEditRef = useRef(false);
  useEffect(() => {
    if (!wantsEdit) {
      handledEditRef.current = false;
      return;
    }
    if (caseRow === null || handledEditRef.current) return;
    handledEditRef.current = true;
    setSearchParams({}, { replace: true });
    if (draft !== null || draftState.persisted) return;
    if (caseRow.centralId !== null || stepsError !== null) return;
    enterEdit();
  }, [caseRow, draft, draftState.persisted, wantsEdit, setSearchParams]);

  // 录制编排（第二批 Task 5）：DR 批3 Task 9 抽成 hooks/use-case-recorder
  // （DR80 第一步）——状态、三事件订阅、开录 / 停录 / 拾取的处理函数都在
  // hook 里；本页只留两处停录调用点（取消编辑、保存成功，fix #3）
  const {
    recording,
    pickingKind,
    externalSelect,
    onSelectedChange,
    toggleRecord,
    stopOwnedRecording,
    cancelPick,
    pickLocator,
    pickAssert,
  } = useCaseRecorder({
    caseId,
    baseUrl: caseRow?.baseUrl ?? null,
    draft,
    updateDraft,
  });

  /** 取消编辑（fix #3 裁定）：录制中先停录——退出编辑即放弃本条落点，
   *  录制产物无处落地的会话不该悬空 */
  function handleCancelEdit() {
    if (recording) stopOwnedRecording();
    draftState.cancelEdit();
  }

  // 凭据下拉数据源（R9）：仅编辑态拉取（CredentialPanel 同查询键）
  const credentialsQuery = useQuery({
    queryKey: ["uitest", "credentials"],
    queryFn: () => UitestApi.credentialList(),
    enabled: draft !== null,
  });
  const credentials = useMemo(
    () => credentialsQuery.data ?? [],
    [credentialsQuery.data],
  );

  // 路由脏守卫（data router 前提——useBlocker 要求 DataRouterContext）：
  // 草稿脏、或目录 / 优先级改了（DR58 本地字段不进草稿，离开就丢——所以也
  // 要拦）时拦截离开，确认框（useConfirm，DR 批1 Task 15）决定 proceed/reset
  // （离开保留草稿可恢复；目录 / 优先级的修改不保留）。metaDirty 以编辑态
  // 为前提：取消与保存成功都只退出编辑态、不清 metaEdit，没有这个前提的话
  // 之后离开会误弹。确认框是异步的：同一次拦截只问一次——记下已问
  // 过的那次拦截的目标 location（blocker 停在 blocked 期间它是同一个对象，
  // reset/proceed 之后再拦是新对象）。effect 的依赖在拦截期间可能变（t 随
  // 切换语言换新），重跑时不能再问：再问会把前一个按「取消」结掉——等于
  // 替用户选了留下，框里剩下的那个点「离开」也不再放行
  const metaDirty =
    draft !== null &&
    metaEdit !== null &&
    (metaEdit.folderId !== metaEdit.initial.folderId ||
      metaEdit.priority !== metaEdit.initial.priority);
  const blocker = useBlocker(draftState.dirty || metaDirty);
  const askedLocationRef = useRef<Location | null | undefined>(undefined);
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    const target = blocker.location;
    if (askedLocationRef.current === target) return;
    askedLocationRef.current = target;
    void confirm({
      title: t("uitest:detail.leaveDirtyTitle"),
      // 文案按哪一类脏出：两者都有要点明「草稿保留、目录 / 优先级丢」
      description: t(
        draftState.dirty && metaDirty
          ? "uitest:detail.leaveBothDirtyBody"
          : metaDirty
            ? "uitest:detail.leaveMetaDirtyBody"
            : "uitest:detail.leaveDirtyBody",
      ),
      confirmLabel: t("uitest:detail.leaveConfirm"),
      destructive: true,
    }).then((leave) => {
      if (leave) blocker.proceed();
      else blocker.reset();
    });
  }, [blocker, confirm, t, draftState.dirty, metaDirty]);

  // 详情态回填 store（T10 契约）；选中回填按 id 门控——同 id 的数据刷新
  // （启停/编辑保存/窗口聚焦 refetch）不重放 setCurrentCase 的整体复位
  // （它会连带清空 store 里的运行历史）；离开详情复位选中用例
  const selectedIdRef = useRef<number | null>(null);
  useEffect(() => {
    const nextId = caseRow?.id ?? null;
    if (nextId === selectedIdRef.current) return;
    selectedIdRef.current = nextId;
    setCurrentCase(caseRow);
  }, [caseRow, setCurrentCase]);
  useEffect(() => () => setCurrentCase(null), [setCurrentCase]);
  useEffect(() => {
    setCurrentCaseError(
      caseQuery.error !== null ? mapIpcError(caseQuery.error) : null,
    );
  }, [caseQuery.error, setCurrentCaseError]);
  useEffect(() => {
    setCurrentCaseRuns(runs);
  }, [runs, setCurrentCaseRuns]);

  // 查无此用例（非加载态）：toast 后回列表（effect 内导航，防渲染期跳转）
  useEffect(() => {
    if (
      !caseQuery.isLoading &&
      caseQuery.data === null &&
      !notFoundRef.current
    ) {
      notFoundRef.current = true;
      toast.error(t("uitest:detail.notFound"));
      navigate(CASES_PATH, { replace: true });
    }
  }, [caseQuery.isLoading, caseQuery.data, navigate, t]);

  async function invalidateCase() {
    await queryClient.invalidateQueries({
      queryKey: ["uitest", "case", caseId],
    });
    await invalidateAfterCaseWrite(queryClient);
  }

  async function handleToggle(next: boolean) {
    try {
      await UitestApi.caseUpdate(caseId, { enabled: next });
      await invalidateCase();
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    }
  }

  /** 重放：详情页上发起的运行带实时画面（DR23），开跑后由上面的 runStarted
   *  订阅把用户带到这次运行的结果页——只跟本页发起的（调 runCase 前置
   *  replayWantedRef）；结果就在眼前，跑完不再提示（DR 批2 Task 9）；跑完
   *  刷新运行历史与用例行（最近结果），回到本页时是新的 */
  async function handleReplay() {
    replayWantedRef.current = true;
    setRunning(true);
    try {
      await UitestApi.runCase(caseId);
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "runs", caseId],
      });
      await invalidateCase();
    } catch (e) {
      // 失败路径后端也已收口 error run 落库，运行历史一并刷新
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "runs", caseId],
      });
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    } finally {
      replayWantedRef.current = false;
      setRunning(false);
    }
  }

  // 统一编辑态保存（元数据/凭据/步骤一次保存一次乐观锁，spec R8/R9）：
  // 前置完整度闸（firstIncompleteStep 单源——团队区 CentralCaseEditor 共用，
  // 首个不完整步 toast 拦截）→ 前置 schema 校验（stepsDraftError，PA 批 4b
  // 合并后补充修复——完整度闸不镜像的规则，如上传文件名含 / 或反斜杠、
  // 内容长度上限；toast 带原因，JSON 模式既有同款错误面）→ caseUpdate patch
  // 含 expectedUpdatedAt →
  // clearPersisted+cancelEdit → invalidateCase；冲突（CaseStaleConflictError）
  // 不 cancelEdit——保持编辑态由用户决定，toast + invalidateCase 拉新行
  // （重试即用新 updatedAt，无需重进编辑）。字段语义（终审 #1/#2）：
  // baseUrl/description 恒发（空串=清空——条件展开「不传键不更新」≠「清空」；
  // IPC caseUpdate 收 string、DB 列空串可存）；stepsJson 仅 steps 深不等
  // 才发——repo 以文本不等判清视觉基线，库内可能是带排版原文
  // （CreateCaseDialog 原样透传），恒发 compact 序列化会误清基线（含
  // 「改了又改回」假阳性）；tagsJson 维持恒发（"[]" 即清标签）
  async function handleSaveEdit() {
    if (draft === null || caseRow === null) return;
    // 目录/优先级这一刻的表单值与初值（DR58）：caseUpdate 成功之后才比较、
    // 才调专用通道——取点击这一刻的快照，不取之后的 state
    const meta = metaEdit;
    // 保险（终审修复波）：草稿基准解析不了——解析失败会被吞成空草稿，
    // 完整度门对空数组放行；编辑入口此时已收走，这一道管的是经「恢复
    // 草稿」进来的编辑面（旧草稿不能写回去覆盖解析不了的步骤）
    if (stepsError !== null) {
      toast.error(stepsReadOnlyNote(t, stepsError));
      return;
    }
    const incomplete = firstIncompleteStep(draft.steps);
    if (incomplete !== null) {
      toast.error(
        t("uitest:editor.incomplete", {
          index: incomplete.index + 1,
          reason: t(`uitest:editor.${incomplete.reason}`),
        }),
      );
      return;
    }
    // schema 校验（PA 批 4b 合并后补充修复，台账 P3-12）：过不了 schema 的
    // 步骤落库后详情面即转只读（上方 stepsError 守卫），编辑器里没有修复出口
    // ——在这里拦下、保持编辑态让用户就地改
    const draftError = stepsDraftError(draft.steps);
    if (draftError !== null) {
      toast.error(t("uitest:editor.stepsInvalid", { message: draftError }));
      return;
    }
    setSaving(true);
    try {
      await UitestApi.caseUpdate(caseId, {
        name: draft.name.trim(),
        baseUrl: draft.baseUrl.trim(),
        description: draft.description,
        tagsJson: JSON.stringify(tagsToArray(draft.tags)),
        credentialId: draft.credentialId,
        // 仅 steps 深不等才发键（savedDraft 理论非空——null 时
        // JSON.stringify(undefined) 恒不等字符串，保守发键）
        ...(JSON.stringify(draft.steps) !== JSON.stringify(savedDraft?.steps)
          ? { stepsJson: serializeSteps(draft.steps) }
          : {}),
        expectedUpdatedAt: caseRow.updatedAt,
      });
      draftState.clearPersisted();
      draftState.cancelEdit();
      // 保存成功即退出编辑：录制中先停录（fix #3——同取消路径，本条已
      // 落库、后续录制步骤无处落地的会话不悬空）
      if (recording) stopOwnedRecording();
      // 目录 / 优先级（DR58 本地字段）：变了才各调一次专用通道；失败只
      // 提示原因、不回滚已成功的 caseUpdate，缓存照旧失效（applyMetaEdit）
      if (meta !== null) await applyMetaEdit(meta, caseRow);
      await invalidateCase();
      toast.success(t("uitest:detail.stepsSaved"));
    } catch (e) {
      if (e instanceof CaseStaleConflictError) {
        toast.error(t("uitest:detail.staleConflict"));
        await invalidateCase();
      } else {
        toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
      }
    } finally {
      setSaving(false);
    }
  }

  // 删除入口（确认框二次确认 → caseDelete 应用层级联清运行与截图 →
  // toast + 回新用例页）；centralId 非空团队只读行不渲染入口（R69）。
  // 在途防重见 deleteInFlightRef 处的说明
  async function handleDelete() {
    if (caseRow === null || deleteInFlightRef.current) return;
    const ok = await confirm({
      title: t("uitest:detail.deleteConfirmTitle"),
      description: t("uitest:detail.deleteConfirmBody", { name: caseRow.name }),
      destructive: true,
    });
    if (!ok || deleteInFlightRef.current) return;
    deleteInFlightRef.current = true;
    setDeleting(true);
    try {
      await UitestApi.caseDelete(caseId);
      toast.success(t("uitest:detail.caseDeleted"));
      // 失效用例列表（不带 workspaceId 的前缀键）与运行列表（删用例级联删运行行）：
      // 全局 staleTime 30 秒，不失效的话回到列表 / 切到「运行」时被删的行还留在缓存
      // 里可点可勾。不复用 invalidateCase()——它会把还挂着的详情页重拉成 404、
      // 多弹一条「用例不存在」
      await invalidateAfterCaseWrite(queryClient);
      navigate(CASES_PATH);
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    } finally {
      deleteInFlightRef.current = false;
      setDeleting(false);
    }
  }

  // 导出 spec（三期 Task 8，R39 逃生舱）：渲染层生成模板（lib/spec-export
  // 纯模板零依赖）→ 主进程保存对话框写盘（uitest:exportSpec）；步骤 JSON
  // 非法与 IPC 失败 toast，用户取消静默
  async function handleExportSpec() {
    if (caseRow === null) return;
    const outcome = buildSpecSource({
      name: caseRow.name,
      baseUrl: caseRow.baseUrl,
      stepsJson: caseRow.stepsJson,
    });
    if (outcome.code === null) {
      toast.error(t("uitest:detail.exportFailed", { message: outcome.error }));
      return;
    }
    try {
      const saved = await UitestApi.exportSpec(caseRow.name, outcome.code);
      if (saved !== null) {
        toast.success(t("uitest:detail.specExported"));
      }
    } catch (e) {
      toast.error(t("uitest:detail.exportFailed", { message: mapIpcError(e) }));
    }
  }

  // 顶栏：返回 + 用例名 + 删除/导出 spec/重放（失败运行的「让 AI 修复」入口
  // 在运行结果页，DR 批2 Task 9 起本页不再内嵌运行详情）
  usePageHeader(
    caseRow
      ? {
          leading: (
            <IconTooltip label={t("uitest:detail.back")}>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label={t("uitest:detail.back")}
                onClick={() => navigate(CASES_PATH)}
              >
                <ArrowLeft className="h-4 w-4" />
              </Button>
            </IconTooltip>
          ),
          title: (
            <h2 className="truncate text-sm font-semibold text-foreground">
              {caseRow.name}
            </h2>
          ),
          trailing: (
            <div className="flex items-center gap-2">
              {caseRow.centralId === null && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
                  disabled={deleting}
                  onClick={() => void handleDelete()}
                >
                  <Trash2 className="h-4 w-4" />
                  {t("uitest:detail.deleteCase")}
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                className="h-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
                onClick={() => void handleExportSpec()}
              >
                <Download className="h-4 w-4" />
                {t("uitest:detail.exportSpec")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="h-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
                disabled={running}
                onClick={() => void handleReplay()}
              >
                {running ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                {t("uitest:detail.replay")}
              </Button>
            </div>
          ),
        }
      : null,
  );

  if (caseQuery.isError) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <CircleAlert className="h-10 w-10 text-destructive/60" />
        <p className="text-sm text-destructive">
          {t("uitest:detail.loadFailed", {
            message: mapIpcError(caseQuery.error),
          })}
        </p>
        <Button
          variant="outline"
          className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
          onClick={() => void caseQuery.refetch()}
        >
          {t("uitest:list.retry")}
        </Button>
      </div>
    );
  }

  if (caseRow === null) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-1 overflow-hidden">
        {/* 左栏：信息行 + 步骤区（编辑态：元数据表单 + StepsEditor + 保存条） */}
        <div className="w-[62%] space-y-4 overflow-y-auto p-4">
          {draft === null ? (
            <>
              {/* 草稿恢复提示条（R6 消费方契约）：persisted 且未在编辑才
                  显示——restorePersisted 后 persisted 仍 true，仅凭
                  persisted 门控会横幅滞留 */}
              {draftState.persisted && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary-subtle px-3 py-2">
                  <span className="text-sm text-foreground">
                    {t("uitest:detail.draftFound")}
                  </span>
                  <div className="flex shrink-0 gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
                      onClick={() => {
                        // 草稿里没有目录与优先级：下拉按用例当前值初始化
                        initMetaEdit();
                        draftState.restorePersisted();
                      }}
                    >
                      {t("uitest:detail.restoreDraft")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 hover:bg-primary-subtle hover:text-primary"
                      onClick={() => draftState.clearPersisted()}
                    >
                      {t("uitest:detail.discardDraft")}
                    </Button>
                  </div>
                </div>
              )}
              <div className="space-y-1.5 rounded-lg border border-border/50 p-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-semibold text-foreground">
                      {caseRow.name}
                    </h3>
                    <p className="truncate text-xs text-muted-foreground">
                      {t("uitest:detail.baseUrl")}：{caseRow.baseUrl ?? "-"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {caseRow.centralId === null && stepsError === null && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
                        onClick={enterEdit}
                      >
                        {t("uitest:detail.editCase")}
                      </Button>
                    )}
                    <Label className="text-xs text-muted-foreground">
                      {t("uitest:detail.enabled")}
                    </Label>
                    <Switch
                      checked={caseRow.enabled}
                      onCheckedChange={(next) => void handleToggle(next)}
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-medium text-foreground">
                    {t("uitest:detail.stepsTitle")}
                    <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                      {t("uitest:detail.stepsCount", { count: stepCount })}
                    </span>
                  </h3>
                  {caseRow.centralId === null && stepsError === null && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
                      onClick={enterEdit}
                    >
                      {t("uitest:detail.editSteps")}
                    </Button>
                  )}
                </div>
                {stepsError !== null && (
                  <p
                    data-testid="steps-readonly-note"
                    className="text-xs text-destructive"
                  >
                    {stepsReadOnlyNote(t, stepsError)}
                  </p>
                )}
                <StepTimeline stepsJson={caseRow.stepsJson} />
              </div>
            </>
          ) : (
            <>
              {/* 元数据表单（名称/入口地址/目录/优先级/描述/标签/登录态凭据，
                  R9；DR58 目录与优先级是本地字段——保存时变了才各调一次专用
                  通道，不进 caseUpdate）；sr-only 前缀作无障碍名（编辑模式
                  上下文 + 字段名）——目录与优先级两个字段的标签本身就是
                  「编辑目录」「编辑优先级」，不加前缀 */}
              <div className="space-y-3 rounded-lg border border-border/50 p-3">
                <div className="space-y-1.5">
                  <Label htmlFor="case-edit-name">
                    <span className="sr-only">
                      {t("uitest:detail.editCase")}{" "}
                    </span>
                    {t("uitest:create.name")}
                  </Label>
                  <Input
                    id="case-edit-name"
                    value={draft.name}
                    onChange={(e) =>
                      draftState.update({ name: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="case-edit-base-url">
                    <span className="sr-only">
                      {t("uitest:detail.editCase")}{" "}
                    </span>
                    {t("uitest:detail.baseUrl")}
                  </Label>
                  <Input
                    id="case-edit-base-url"
                    value={draft.baseUrl}
                    onChange={(e) =>
                      draftState.update({ baseUrl: e.target.value })
                    }
                  />
                </div>
                <FormField
                  id={folderFieldId}
                  label={t("uitest:detail.editFolder")}
                >
                  {/* 高度与邻居的凭据下拉一致（h-8）；显示值在编辑态下就是
                      表单值——metaEdit.folderId 为 null 正是选了「未分组」，不能
                      用 ?? 回落成用例的旧目录 */}
                  <FolderSelect
                    id={folderFieldId}
                    className="h-8"
                    value={
                      metaEdit === null ? caseRow.folderId : metaEdit.folderId
                    }
                    folders={foldersQuery.data ?? []}
                    allowUngrouped
                    onChange={(folderId) =>
                      setMetaEdit((prev) =>
                        prev === null ? prev : { ...prev, folderId },
                      )
                    }
                  />
                </FormField>
                <FormField
                  id={priorityFieldId}
                  label={t("uitest:detail.editPriority")}
                >
                  <PrioritySelect
                    id={priorityFieldId}
                    className="h-8"
                    value={
                      metaEdit === null
                        ? toPriority(caseRow.priority)
                        : metaEdit.priority
                    }
                    onChange={(priority) =>
                      setMetaEdit((prev) =>
                        prev === null ? prev : { ...prev, priority },
                      )
                    }
                  />
                </FormField>
                <div className="space-y-1.5">
                  <Label htmlFor="case-edit-description">
                    <span className="sr-only">
                      {t("uitest:detail.editCase")}{" "}
                    </span>
                    {t("uitest:detail.description")}
                  </Label>
                  <Textarea
                    id="case-edit-description"
                    value={draft.description}
                    className="min-h-16"
                    onChange={(e) =>
                      draftState.update({ description: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="case-edit-tags">
                    <span className="sr-only">
                      {t("uitest:detail.editCase")}{" "}
                    </span>
                    {t("uitest:detail.tags")}
                  </Label>
                  <Input
                    id="case-edit-tags"
                    value={draft.tags}
                    onChange={(e) =>
                      draftState.update({ tags: e.target.value })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="case-edit-credential">
                    <span className="sr-only">
                      {t("uitest:detail.editCase")}{" "}
                    </span>
                    {t("uitest:detail.credential")}
                  </Label>
                  <Select
                    value={
                      draft.credentialId === null
                        ? "none"
                        : String(draft.credentialId)
                    }
                    onValueChange={(value) =>
                      draftState.update({
                        credentialId: value === "none" ? null : Number(value),
                      })
                    }
                  >
                    <SelectTrigger id="case-edit-credential" className="h-8">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">
                        {t("uitest:detail.credentialNone")}
                      </SelectItem>
                      {credentials.map((credential) => (
                        <SelectItem
                          key={credential.id}
                          value={String(credential.id)}
                        >
                          {credential.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* 步骤编辑（StepsEditor 受控挂载，Task 6）+ 底部保存/取消条 */}
              <div className="space-y-2">
                <h3 className="text-sm font-medium text-foreground">
                  {t("uitest:detail.stepsTitle")}
                  <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                    {t("uitest:detail.stepsCount", {
                      count: draft.steps.length,
                    })}
                  </span>
                </h3>
                {/* 拾取进行中提示条（第三批 spec §3-3）：取消入口同区——
                    现状拾取指示只在注入页内，渲染层此前无任何取消通道 */}
                {pickingKind !== null && (
                  <div
                    data-testid="pick-hint"
                    className="flex items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary-subtle px-3 py-2"
                  >
                    <span className="text-sm text-foreground">
                      {t(
                        pickingKind === "locator"
                          ? "uitest:recorder.pickElement"
                          : `uitest:recorder.${pickingKind}`,
                      )}
                      …
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 shrink-0 hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
                      data-testid="pick-cancel"
                      onClick={cancelPick}
                    >
                      {t("uitest:recorder.cancelPick")}
                    </Button>
                  </div>
                )}
                <StepsEditor
                  steps={draft.steps}
                  onChange={(next) => draftState.update({ steps: next })}
                  recording={recording}
                  onToggleRecord={() => void toggleRecord()}
                  onPickAssert={pickAssert}
                  onSelectedChange={onSelectedChange}
                  onPick={pickLocator}
                  externalSelect={externalSelect}
                />
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" size="sm" onClick={handleCancelEdit}>
                    {t("common:cancel")}
                  </Button>
                  <Button
                    size="sm"
                    disabled={saving}
                    onClick={() => void handleSaveEdit()}
                  >
                    {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                    {t("uitest:detail.save")}
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* 右栏：运行历史 */}
        <div className="flex w-[38%] min-w-0 flex-col border-l border-border/50">
          <div className="flex items-center justify-between border-b border-border/50 px-4 py-3">
            <h2 className="text-sm font-medium">
              {t("uitest:detail.runsTitle", { count: runs.length })}
            </h2>
          </div>
          {runsQuery.isError ? (
            <p className="p-4 text-sm text-destructive">
              {t("uitest:detail.runsLoadFailed", {
                message: mapIpcError(runsQuery.error),
              })}
            </p>
          ) : runsQuery.isLoading ? (
            <div className="flex flex-1 items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
            </div>
          ) : runs.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
              <History className="h-8 w-8 text-muted-foreground/50" />
              <p className="text-sm text-muted-foreground">
                {t("uitest:detail.runsEmpty")}
              </p>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto">
              {runs.map((run) => (
                <RunRow key={run.id} run={run} caseId={caseId} />
              ))}
            </div>
          )}
        </div>
      </div>
      {/* 确认框（脏守卫、删除）的落点：随本视图挂载、卸载 */}
      {dialog}
    </div>
  );
}
