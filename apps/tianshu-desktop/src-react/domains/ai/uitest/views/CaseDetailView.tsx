// src-react/domains/ai/uitest/views/CaseDetailView.tsx
/**
 * 用例详情页（T11，automation TaskDetailView 先例风格；T12 运行详情
 * 完整版接入；编辑器一批 Task 7 编辑面集成）：
 * - 顶栏（page-header）：返回 + 用例名 + 删除（confirm → caseDelete →
 *   回列表）/ 导出 spec / 重放（runCase → 刷新运行历史并展开新 run
 *   详情态）；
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
 *   行点击展开运行详情（components/RunDetail：通过率头/三态步骤行/
 *   失败截图预览/「让 AI 修复」入口）；
 * - 完成事件订阅（三期 Task 1）：uitest:runFinished（caseId 匹配）失效
 *   run 详情单数键 + 运行历史复数键（followup T1 minor①）refetch——
 *   automation observe 完成面统一收口（幂等补充，与既有 handleReplay
 *   失效并存）；
 * - 录制编排（第二批 Task 5）：recordStart/recordStop/pickStart IPC +
 *   三事件消费（recordStep 经 insertStep 插入——selected 非 null 插
 *   selected+1 否则尾（R20），插入后锚点随插推进（fix #1）且补丁走
 *   函数式更新防背靠背丢步（fix #2）；recordStatus 三态驱动按钮态，
 *   failed 附 toast；pickResult locator 替换选中步骤指定 hint 行 /
 *   assert 三分支渲染层组装 expect 草案 append，载荷带 frames 才落步骤
 *   （PA 批 3 Task 8：[] 即删键，不带不动；目标步骤的表单不出「所在框架」
 *   区块时不落——生产侧属批 5）；PA 批 4a Task 8：drag 目标行的拾取回填
 *   step.to（载荷的 frames 不落）；三消费前置会话所有权守卫——他视图发起
 *   的会话事件不消费
 *   （fix #4），重开覆盖的中间
 *   态 stopped 在 recordStart 在途时不释放所有权（fix round 2 死锁）；
 *   退出编辑（取消/保存成功）录制中自动停录（fix #3）；无会话的拾取
 *   先开空白会话（R19）；启动参数 startUrl 仅绝对 http(s)、credentialId
 *   非 null 才传键；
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
import {
  serializeSteps,
  type FramePath,
  type LocatorChain,
  type UitestStep,
} from "@tianshu/core/uitest/schema";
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
  type AssertPickKind,
  type PickResult,
  type UitestCaseRow,
  type UitestPriority,
  type UitestRunRow,
} from "../api/uitest.api";
import { useUitestStore } from "../store/uitest.store";
import {
  countSteps,
  parseCaseTags,
  parseStepsOrEmpty,
  runStatusKey,
  triggerTypeKey,
} from "../lib/display";
import { buildSpecSource } from "../lib/spec-export";
import { formShowsFrameBlock, isFrameScopedStep } from "../lib/frames-usage";
import { RunStatusBadge } from "../components/RunStatusBadge";
import RunDetail from "../components/RunDetail";
import StepTimeline from "../components/StepTimeline";
import StepsEditor from "../components/editor/steps-editor";
import {
  firstIncompleteStep,
  stepsDraftError,
  stepsReadOnlyNote,
  stepsSourceError,
  type PickChain,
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

/** 拾取回填的 frames 三态（PA 批 3 Task 8，计划层裁定 14——只做消费
 *  侧，生产侧由批 5 填 PickResult.frames）：载荷不带 frames → 原样返回，
 *  不动步骤既有的 frames；[] → 删掉 frames 键（不留空数组——stepsJson
 *  与 JSON 视图不落键）；非空 → 写入。locator 回填与断言步组装两处共用
 *  （组装的是新步骤，[] 与缺席都不落键） */
function withPickedFrames<T extends { frames?: FramePath }>(
  step: T,
  frames: FramePath | undefined,
): T {
  if (frames === undefined) return step;
  const next = { ...step };
  if (frames.length === 0) {
    delete next.frames;
  } else {
    next.frames = frames;
  }
  return next;
}

/** PA 批 4a：定位链的替换式回填——第 hintIndex 行换成拾取链（splice 展开，
 *  保留其余行）；步骤的源定位链 locators 与 drag 的目标定位链 to 共用 */
function spliceHint(
  chain: LocatorChain,
  hintIndex: number,
  picked: LocatorChain,
): LocatorChain {
  return [
    ...chain.slice(0, hintIndex),
    ...picked,
    ...chain.slice(hintIndex + 1),
  ];
}

/** PA 批 4a：拾取回填目标——定位行拾取点击时记下的目标行与回填到哪条
 *  定位链（assert 拾取不用）：locators = 步骤的源定位链；to = drag 的目标
 *  定位链 step.to */
interface PickTarget {
  hintIndex: number;
  chain: PickChain;
}

/** PA 批 4a：拾取链回填 drag 目标定位链 step.to 的第 hintIndex 行（替换
 *  式，spliceHint）；只有结构守卫——step.to 缺席或行号越界 → null，调用方
 *  据此不动 steps（拾取进行中该步被切离 drag、目标行被删时的防御）。
 *  to 只属于 drag：切离 drag 时 switchActAction 已删 to 键，非 drag 步没有
 *  to，同落 null——不另设动作判定（判了也是第二道，没有用例能钉它） */
function withPickedDragTarget(
  step: UitestStep,
  hintIndex: number,
  picked: LocatorChain,
): UitestStep | null {
  if (step.kind !== "act") return null;
  const to = step.to ?? [];
  if (hintIndex < 0 || hintIndex >= to.length) return null;
  return { ...step, to: spliceHint(to, hintIndex, picked) };
}

/** PA 批 3：拾取链回填步骤的源定位链 locators——第 hintIndex 行换成拾取链
 *  （替换式，spliceHint），frames 随载荷三态落键（PA 批 3 Task 8——不带
 *  不动既有 frames）；目标步骤不带数组形态的 locators 或行号越界 → null
 *  ——拾取期间步骤被改写/换类（goto 等无定位链 kind）、行被删时的防御，
 *  调用方据此不动 steps。与 withPickedDragTarget 同构（守卫 → null） */
function withPickedLocators(
  step: UitestStep,
  hintIndex: number,
  chain: LocatorChain,
  frames: FramePath | undefined,
): UitestStep | null {
  if (!("locators" in step) || !Array.isArray(step.locators)) return null;
  if (hintIndex < 0 || hintIndex >= step.locators.length) return null;
  const nextLocators = spliceHint(step.locators, hintIndex, chain);
  return withPickedFrames(
    { ...step, locators: nextLocators },
    pickedFramesFor(step, frames),
  );
}

/** 表单不出区块守卫（PA 批 3）：目标步骤的表单不出「所在框架」区块时
 *  （expect 的 url / title / screenshot / dialog / download、wait 的非
 *  selector 态——判据单份
 *  formShowsFrameBlock；act 各动作自 PA 批 4a 起恒出），载荷的 frames 按缺席
 *  处理，不写也不删，步骤既有的 frames 不动——落上去的 frames 在表单里看
 *  不见也删不掉；也关掉了「拾取进行中把 expect 切到 url / title、结果才
 *  到」的窄窗口 */
function pickedFramesFor(
  step: UitestStep,
  frames: FramePath | undefined,
): FramePath | undefined {
  return isFrameScopedStep(step) && formShowsFrameBlock(step)
    ? frames
    : undefined;
}

/** PA 批 4a：把草稿 steps 的第 stepIndex 步换成 replaced 的草稿补丁（拾取
 *  回填源定位链与 drag 目标定位链两条链共用） */
function replacedStepPatch(
  steps: UitestStep[],
  stepIndex: number,
  replaced: UitestStep,
): Pick<CaseEditDraft, "steps"> {
  return { steps: steps.map((s, i) => (i === stepIndex ? replaced : s)) };
}

/** PA 批 4a：拾取回填产出的草稿补丁（函数式 updater 的入参形状——基于
 *  最新 steps 定位）。按回填目标分派：drag 目标行 → step.to；其余 → 步骤
 *  的源定位链。载荷的 frames 只随源定位链那次回填落——drag 的源与目标须在
 *  同一个 frame 作用域，落目标行的 frames 会盖掉源的路径。无回填目标、
 *  步骤越界（拾取期间该步被删）或守卫不过 → 空补丁（不动 steps） */
function pickedLocatorPatch(
  steps: UitestStep[],
  stepIndex: number,
  target: PickTarget | null,
  chain: LocatorChain,
  frames: FramePath | undefined,
): Partial<Pick<CaseEditDraft, "steps">> {
  const step = steps[stepIndex];
  if (target === null || step === undefined) return {};
  const replaced =
    target.chain === "to"
      ? withPickedDragTarget(step, target.hintIndex, chain)
      : withPickedLocators(step, target.hintIndex, chain, frames);
  return replaced === null ? {} : replacedStepPatch(steps, stepIndex, replaced);
}

type ExpectStep = Extract<UitestStep, { kind: "expect" }>;

/** 拾取产物的断言步草案组装（第二批 Task 5 裁定 1：渲染层组装——host
 *  传原始要素不组装 step）：三分支对应 expect 三 matcher；text/value 缺
 *  省空串（schema 必键不缺省，完整度闸对空串可拦截）；frames 在出口经
 *  withPickedFrames 三态落键一次（PA 批 3 Task 8——三分支同一口径，从结构
 *  上漏包不了；组装的是新步骤，[] 与缺席都不落键）。default 收拢
 *  assertVisible（locator 分支调用方已分拣——PickResult 非判别联合，
 *  属性窄化不覆盖穷举） */
function assertStepOf(result: PickResult): UitestStep {
  const draft: ExpectStep =
    result.kind === "assertText"
      ? {
          kind: "expect",
          matcher: "text",
          locators: result.chain,
          args: { text: result.text ?? "" },
        }
      : result.kind === "assertValue"
        ? {
            kind: "expect",
            matcher: "value",
            locators: result.chain,
            args: { value: result.value ?? "" },
          }
        : {
            kind: "expect",
            matcher: "visible",
            locators: result.chain,
            args: {},
          };
  return withPickedFrames(draft, result.frames);
}

/** 展开的运行详情（runGet 取数 + store 回填，渲染 components/RunDetail） */
function RunDetailSection({
  runId,
  caseRow,
}: {
  runId: number;
  caseRow: UitestCaseRow;
}) {
  const { t } = useTranslation(["uitest"]);
  const setCurrentRun = useUitestStore((s) => s.setCurrentRun);
  const detailQuery = useQuery({
    queryKey: ["uitest", "run", runId],
    queryFn: () => UitestApi.runGet(runId),
  });
  useEffect(() => {
    setCurrentRun(detailQuery.data ?? null);
  }, [detailQuery.data, setCurrentRun]);
  // 收起/换 run 时清空，防上一 run 详情残留串页
  useEffect(() => () => setCurrentRun(null), [setCurrentRun]);

  if (detailQuery.isLoading) {
    return (
      <div className="flex justify-center p-3">
        <Loader2 className="h-4 w-4 animate-spin text-primary" />
      </div>
    );
  }
  const detail = detailQuery.data;
  if (detail === null || detail === undefined || detailQuery.isError) {
    return (
      <p className="p-3 text-sm text-destructive">
        {t("uitest:detail.runLoadFailed", {
          message: detailQuery.isError
            ? mapIpcError(detailQuery.error)
            : t("uitest:detail.notFound"),
        })}
      </p>
    );
  }
  return <RunDetail detail={detail} caseRow={caseRow} />;
}

/** 单条运行行：triggerType 徽标 + 状态徽标 + 通过步数/耗时 + 时间；
 *  行点击展开运行详情态（再点收起） */
function RunRow({
  run,
  caseRow,
  expanded,
  onToggle,
}: {
  run: UitestRunRow;
  caseRow: UitestCaseRow;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="border-b border-border/30">
      <div
        className="flex cursor-pointer items-center gap-2 px-4 py-2.5 hover:bg-primary-subtle"
        onClick={onToggle}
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
      {expanded && <RunDetailSection runId={run.id} caseRow={caseRow} />}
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
  const [expandedRunId, setExpandedRunId] = useState<number | null>(null);
  const notFoundRef = useRef(false);
  // 最近一次 runStarted 的 runId（中断路径失效单数详情键用——handleReplay
  // 的 catch 里拿不到 runCase 的返回，state 又可能因点击后未重渲而陈旧）
  const liveRunIdRef = useRef<number | null>(null);
  const { confirm, dialog } = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  const folderFieldId = useId();
  const priorityFieldId = useId();
  // 删除在途：useConfirm 一确认就关框，确认框留驻到请求结束的那道防重保护
  // 没有了——在途期间入口禁用，入口函数里也直接返回（ref 是判据，state
  // 只管按钮的禁用态）
  const [deleting, setDeleting] = useState(false);
  const deleteInFlightRef = useRef(false);
  // 目录与优先级的表单值（见 MetaEdit）：进入编辑态那一刻经 initMetaEdit 初始化
  const [metaEdit, setMetaEdit] = useState<MetaEdit | null>(null);

  // 重放实时观察主路径（R21，review Important 1）：runStarted（caseId
  // 匹配当前用例）→ 立即展开该 run 详情——RunDetail 观察区随之挂载收
  // 帧，不再等 runCase 完成后才展开（「打开用例页 → 点重放」全程可看）；
  // 同时刷新运行历史列表（此刻 run 行已落库 running，列表还是旧数据，
  // 不刷则无 id 命中行、展开落空）
  useEffect(() => {
    const onStarted = (_event: unknown, ...args: unknown[]) => {
      const payload = args[0] as
        { runId?: number; caseId?: number } | undefined;
      if (payload?.caseId !== caseId || typeof payload.runId !== "number") {
        return;
      }
      liveRunIdRef.current = payload.runId;
      setExpandedRunId(payload.runId);
      void queryClient.invalidateQueries({
        queryKey: ["uitest", "runs", caseId],
      });
    };
    // listener 签名 (event, ...args)（载荷取 args[0]，FilePreview 同口径）
    const off = window.ipcRenderer?.on("uitest:runStarted", onStarted);
    return () => off?.();
  }, [caseId, queryClient]);

  // 完成事件失效（三期 Task 1，幂等补充）：replayCase 返回前推
  // uitest:runFinished（与 observe 解耦，手动与 automation observe 双路径
  // 共用）——payload.caseId 匹配当前用例 → 失效该 run 详情单数键，展开区
  // refetch 到终态；同时失效运行历史复数键（followup T1 minor①：
  // automation observe 场景无 handleReplay 在场，run 行 status 已落终态而
  // 列表不刷，行徽标滞留 running）。既有 handleReplay 完成失效与
  // liveRunIdRef catch 路径保留不动（幂等防御）；此订阅统一收口
  // automation observe 完成面（该场景无 handleReplay 在场，完成通知仅此
  // 一路）。不匹配忽略；卸载 off。
  useEffect(() => {
    const onFinished = (_event: unknown, ...args: unknown[]) => {
      const payload = args[0] as
        { runId?: number; caseId?: number; status?: string } | undefined;
      if (payload?.caseId !== caseId || typeof payload.runId !== "number") {
        return;
      }
      void queryClient.invalidateQueries({
        queryKey: ["uitest", "run", payload.runId],
      });
      void queryClient.invalidateQueries({
        queryKey: ["uitest", "runs", caseId],
      });
    };
    // listener 签名 (event, ...args)（同 onStarted 口径）
    const off = window.ipcRenderer?.on("uitest:runFinished", onFinished);
    return () => off?.();
  }, [caseId, queryClient]);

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
  // 拉回编辑态。本批详情页只有 edit 一个查询参数，所以整包清空；批 3 加
  // ?tab= 与 &step=N 时要改成只删 edit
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

  // —— 录制编排（第二批 Task 5，spec R15/R17/R19/R20/R21/R22）——————————
  // 编辑器不自持录制态：本视图持 recording（recordStatus 三态驱动）与
  // 拾取/插入两个定位 ref，经 props 注入 StepsEditor
  const [recording, setRecording] = useState(false);
  // 拾取进行中（第三批 spec §3-3）：pickStart 成功置位（带 kind 供提示
  // 文案），pickResult 到达/取消拾取/会话终结复位——cancelPick 主进程
  // 吞错无事件回流，取消走本地复位
  const [pickingKind, setPickingKind] = useState<
    AssertPickKind | "locator" | null
  >(null);
  // StepsEditor 选中卡（onSelectedChange 上报）：录制步骤插入位（R20——
  // 非 null 插 selected+1 否则尾）与拾取回填的目标步骤定位
  const selectedStepRef = useRef<number | null>(null);
  // 拾取回填目标（locator 拾取点击时记下——形状见 PickTarget；assert 拾取
  // 不用）。PA 批 4a：drag 目标行记 "to"，其余记 "locators"（步骤的源定位链）
  const pickTargetRef = useRef<PickTarget | null>(null);
  // 会话所有权（fix #4）：录制三事件无 caseId 载荷可滤，本视图
  // recordStart 发起后置 true（乐观先于 await——host started 广播可能
  // 先于 invoke 应答到达，事后置位会丢 started）；stopped/failed 事件
  // 或本视图停录时清 false。他视图（其他用例编辑器）发起的会话事件
  // 一律不消费（按钮不翻转、步骤不串流）
  const recordingOwnedRef = useRef(false);
  // recordStart 在途（fix round 2 重开覆盖死锁）：会话存活时再启动，
  // 主进程 recordStart 先 recorderHost().stop() 善后旧会话——该 stopped
  // 是全窗口广播（有意不抑制）但语义属「旧会话善后」而非「用户停录」，
  // stopped 处理器见在途即不释放所有权/不翻转态，紧随的 started 由
  // 本视图正常消费；真实停录路径（stopOwnedRecording）无 start 在途
  const startInFlightRef = useRef(false);
  // recordStop 在途（final #1 停录冲刷）：所有权延迟到 stopped 分支释放
  // ——host.stop() 冲刷缓发合并段 fill（末值）经 recordStep 广播回来时
  // 所有权仍在，不被守卫丢弃（「输完最后字段→点停止录制」收尾流）；
  // IPC 失败由 .catch 兜底释放；卸载路径不走此面（冲刷无处落地=放弃）
  const stopInFlightRef = useRef(false);
  // 外部锚点推进下发（fix #1：录制插入后 selectedRef 推进——视觉选中
  // 经 StepsEditor externalSelect 同步跟随，nonce 区分同 index 复用）
  const [externalSelect, setExternalSelect] = useState<{
    index: number;
    nonce: number;
  } | null>(null);
  // 事件回调闭包免重订阅的最新 draft（录制事件随时到达，订阅不随 draft
  // 变化重建；ref 经 effect 同步——RunDetail targetRef 先例）。注意其
  // steps 只作编辑态守卫——写补丁一律走函数式（fix #2）
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  // 录制三事件消费（照 runStarted/runFinished 先例：载荷取 args[0]、
  // 卸载 off）：recordStep → insertStep；recordStatus 三态 → recording
  // 复位（failed 附带中止 toast）；pickResult → locator 替换选中步骤
  // 指定 hint / assert 三分支组装 expect 草案 append（载荷带 frames 才
  // 落步骤——PA 批 3 Task 8）。三消费前置所有权守卫（fix #4）
  useEffect(() => {
    const insertStep = (step: UitestStep) => {
      if (draftRef.current === null) return; // 非编辑态忽略（会话照常，步骤丢弃）
      const anchor = selectedStepRef.current;
      // 插入组在函数式 updater 内基于最新 draft 计算（fix #2：背靠背
      // 事件在 draftRef 同步 effect flush 前先后到达，预读整组会以后
      // 发覆盖先发丢步）
      updateDraft((prev) => {
        const at =
          anchor !== null
            ? Math.min(anchor + 1, prev.steps.length)
            : prev.steps.length;
        return {
          steps: [...prev.steps.slice(0, at), step, ...prev.steps.slice(at)],
        };
      });
      // 锚点随插入推进（fix #1，照编辑器 addStep 的 applySelected 模式：
      // 连续录制步骤依次落 selected+1 链，不推进则逆序 [A,S2,S1,B]）；
      // null 保持 null——尾插等价位，无需推进。视觉选中经 externalSelect
      // 同步（保持拾取目标与展开卡一致）
      if (anchor !== null) {
        selectedStepRef.current = anchor + 1;
        setExternalSelect((prev) => ({
          index: anchor + 1,
          nonce: (prev?.nonce ?? 0) + 1,
        }));
      }
    };
    const applyPickedLocator = (chain: LocatorChain, frames?: FramePath) => {
      const stepIndex = selectedStepRef.current;
      // 拾取进行中折叠了卡（selected → null）：无可回填目标，提示后丢弃
      if (stepIndex === null) {
        toast.error(t("uitest:recorder.pickNoStep"));
        return;
      }
      // 替换在函数式 updater 内基于最新 steps 定位（fix #2 同因：与录制
      // 追加交错时不整组覆盖）；回填目标与 stepIndex 同在事件到达时取值
      const target = pickTargetRef.current;
      updateDraft((prev) =>
        pickedLocatorPatch(prev.steps, stepIndex, target, chain, frames),
      );
    };
    const onRecordStep = (_event: unknown, ...args: unknown[]) => {
      if (recordingOwnedRef.current !== true) return;
      const payload = args[0] as
        { step?: UitestStep; caseId?: number } | undefined;
      if (payload?.step === undefined) return;
      // 串写守卫（第三批 spec §3-5）：载荷 caseId 非空且≠本例 → 他例
      // 编辑面的会话事件，忽略；缺席（空白拾取会话/旧主进程）= 现状行为
      if (payload.caseId !== undefined && payload.caseId !== caseId) return;
      insertStep(payload.step);
    };
    const onRecordStatus = (_event: unknown, ...args: unknown[]) => {
      if (recordingOwnedRef.current !== true) return;
      const payload = args[0] as
        | {
            status?: "started" | "stopped" | "failed";
            error?: string;
            caseId?: number;
          }
        | undefined;
      if (payload?.status === undefined) return;
      // 同款串写守卫：异例会话的 status 不驱动本视图按钮态
      if (payload.caseId !== undefined && payload.caseId !== caseId) return;
      if (payload.status === "started") {
        setRecording(true);
      } else {
        if (payload.status === "stopped" && startInFlightRef.current) {
          // 重开覆盖的中间态 stopped（fix round 2）：recordStart 在途时
          // host 先 stop() 善后旧会话再 start()——不释放所有权、不翻转
          // recording，紧随的 started 由本视图消费；started/failed 分支
          // 不变（failed 仍释放——真失败，recordStart 亦将 reject）
          return;
        }
        // 会话终结（stopped/failed）：所有权释放（final #1：停录冲刷窗
        // 后移到此处——stopOwnedRecording 不再同步释放，stopped 到达前
        // 的 flush recordStep 仍被消费）；拾取随会话终结一并复位
        recordingOwnedRef.current = false;
        stopInFlightRef.current = false;
        setRecording(false);
        setPickingKind(null);
        if (payload.status === "failed") {
          toast.error(
            t("uitest:recorder.recordStoppedUnexpected", {
              message: payload.error ?? "",
            }),
          );
        }
      }
    };
    const onPickResult = (_event: unknown, ...args: unknown[]) => {
      if (recordingOwnedRef.current !== true) return;
      const payload = args[0] as { result?: PickResult } | undefined;
      if (payload?.result === undefined) return;
      // 拾取闭环：提示条收起（随后回填/组装）；载荷带 frames 一并落步骤
      // （PA 批 3 Task 8——源定位链回填与断言组装两处共用 withPickedFrames
      // 三态；drag 目标行的回填不落 frames，见 pickedLocatorPatch）
      setPickingKind(null);
      if (payload.result.kind === "locator") {
        applyPickedLocator(payload.result.chain, payload.result.frames);
      } else {
        insertStep(assertStepOf(payload.result));
      }
    };
    // listener 签名 (event, ...args)（同 runStarted 口径）
    const offs = [
      window.ipcRenderer?.on("uitest:recordStep", onRecordStep),
      window.ipcRenderer?.on("uitest:recordStatus", onRecordStatus),
      window.ipcRenderer?.on("uitest:pickResult", onPickResult),
    ];
    return () => offs.forEach((off) => off?.());
  }, [t, updateDraft, caseId]);

  // 录制启动参数（裁定 3）：baseUrl 仅绝对 http(s) 才传（相对地址主进程
  // assertUrl 拒——渲染层判过后 about:blank 起步）；credentialId 非 null
  // 才传键（主进程对 null 硬拒，无凭据=不传键）；caseId 恒传本例 id
  // （第三批 spec §3-5——编辑面录制绑定本例，广播回来按其过滤防串写；
  // 拾取空白会话的 recordStart({}) 不走本函数，保持不带 caseId）
  function recordStartInputOf(): {
    startUrl?: string;
    credentialId?: number;
    caseId?: number;
  } {
    const url = caseRow?.baseUrl ?? null;
    return {
      ...(url !== null && /^https?:\/\//i.test(url) ? { startUrl: url } : {}),
      ...(draft?.credentialId != null
        ? { credentialId: draft.credentialId }
        : {}),
      caseId,
    };
  }

  /** 本视图发起停录（按钮/退出编辑，fix #3；final #1 修订）：只置按钮
   *  态与 stopInFlight——所有权延迟到 onRecordStatus 的 stopped 分支
   *  释放：host.stop() 冲刷的末段 fill 步（recordStep 广播）在 stopped
   *  前到达时所有权仍在、不被守卫丢弃；IPC 失败（无 stopped 可期）
   *  .catch 兜底释放 */
  function stopOwnedRecording() {
    if (!recordingOwnedRef.current) return;
    stopInFlightRef.current = true;
    setRecording(false);
    void UitestApi.recordStop().catch((e) => {
      recordingOwnedRef.current = false;
      stopInFlightRef.current = false;
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    });
  }

  // 卸载停录（final #2）：录制中路由离开（draft 干净 useBlocker 不拦）
  // 不留孤儿 headed 会话（浏览器滞留、广播无消费者、tmp 登录态不回
  // 收）。不走 stopOwnedRecording——冲刷无处落地=放弃（语义正确），
  // 错误静默（卸载面无 toast 落点）
  useEffect(
    () => () => {
      if (recordingOwnedRef.current) {
        void UitestApi.recordStop().catch(() => {});
      }
    },
    [],
  );

  async function handleToggleRecord() {
    if (recording) {
      stopOwnedRecording();
      return;
    }
    // 所有权先行（乐观）：host started 广播可能先于 invoke 应答到达，
    // 成功后置位会丢 started（按钮不翻转）；启动失败即释放。在途标记
    // finally 清——重开覆盖的中间态 stopped 在途窗口内不释放所有权
    // （fix round 2）
    recordingOwnedRef.current = true;
    startInFlightRef.current = true;
    try {
      await UitestApi.recordStart(recordStartInputOf());
    } catch (e) {
      recordingOwnedRef.current = false;
      // 凭据解封失败等拒录（此路径主进程未起 host、无 failed 广播）
      toast.error(
        t("uitest:recorder.recordStartFailed", { message: mapIpcError(e) }),
      );
    } finally {
      startInFlightRef.current = false;
    }
  }

  /** 拾取入口共用（定位行选取/断言下拉）：无录制会话先开空白会话承载
   *  拾取（R19——拾取完不自动停，用户继续用或手动停）；所有权先行
   *  同 handleToggleRecord（fix #4） */
  async function runPick(kind: AssertPickKind | "locator"): Promise<void> {
    if (!recording) {
      recordingOwnedRef.current = true;
      startInFlightRef.current = true;
      try {
        await UitestApi.recordStart({});
      } catch (e) {
        recordingOwnedRef.current = false;
        toast.error(
          t("uitest:recorder.recordStartFailed", { message: mapIpcError(e) }),
        );
        return;
      } finally {
        startInFlightRef.current = false;
      }
    }
    try {
      await UitestApi.pickStart(kind);
      // 拾取模式已进入：提示条出现（失败不置位——模式未开不该挂提示）
      setPickingKind(kind);
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    }
  }

  /** 取消拾取（第三批 spec §3-3）：本地先复位提示条 + 调 pickCancel——
   *  主进程 cancelPick 同步吞错（无活页静默、无事件回流），失败也不
   *  留悬挂提示（用户可再发起拾取覆盖） */
  function handleCancelPick() {
    setPickingKind(null);
    void UitestApi.pickCancel().catch(() => {});
  }

  /** 定位链行「选取元素」（PA 批 4a：第二参 chain 标识回填到哪条定位链——
   *  缺省步骤的源定位链，"to" 为 drag 目标定位链 step.to） */
  function handlePickLocator(hintIndex: number, chain: PickChain = "locators") {
    pickTargetRef.current = { hintIndex, chain };
    void runPick("locator");
  }

  function handlePickAssert(kind: AssertPickKind) {
    void runPick(kind);
  }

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
  // （启停/编辑保存/窗口聚焦 refetch）不重放 setCurrentCase 的整体复位，
  // 防展开中的运行详情被 store 清掉；离开详情复位选中用例（连带运行态）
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
    await queryClient.invalidateQueries({ queryKey: ["uitest", "cases"] });
  }

  async function handleToggle(next: boolean) {
    try {
      await UitestApi.caseUpdate(caseId, { enabled: next });
      await invalidateCase();
    } catch (e) {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    }
  }

  async function handleReplay() {
    setRunning(true);
    try {
      const summary = await UitestApi.runCase(caseId);
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "runs", caseId],
      });
      // 自动展开的详情键一并失效（fix round 2）：runStarted 自动展开挂载
      // 的 ["uitest","run",runId] 查询无人失效会永远渲染 running 徽标 +
      // 空步骤（refetchOnWindowFocus:false + staleTime 下永不 refetch），
      // 「让 AI 修复」/失败截图不出现
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "run", summary.id],
      });
      await invalidateCase();
      setExpandedRunId(summary.id);
      toast.success(
        t("uitest:list.toastRunDone", {
          status: t(runStatusKey(summary.status)),
        }),
      );
    } catch (e) {
      // 失败路径后端也已收口 error run 落库，运行历史一并刷新；自动展开
      // 的详情同样失效（runId 取 runStarted 记录——catch 无 summary）
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "runs", caseId],
      });
      if (liveRunIdRef.current !== null) {
        await queryClient.invalidateQueries({
          queryKey: ["uitest", "run", liveRunIdRef.current],
        });
      }
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    } finally {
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
      // 失效用例列表（不带 workspaceId 的前缀键）：全局 staleTime 30 秒，不失效
      // 的话回到列表时被删的行还留在缓存里可点可勾。不复用 invalidateCase()
      // ——它会把还挂着的详情页重拉成 404、多弹一条「用例不存在」
      await queryClient.invalidateQueries({ queryKey: ["uitest", "cases"] });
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

  // 顶栏：返回 + 用例名 + 删除/导出 spec/重放（AI 修复入口挂在失败 run 详情内）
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
                      onClick={handleCancelPick}
                    >
                      {t("uitest:recorder.cancelPick")}
                    </Button>
                  </div>
                )}
                <StepsEditor
                  steps={draft.steps}
                  onChange={(next) => draftState.update({ steps: next })}
                  recording={recording}
                  onToggleRecord={() => void handleToggleRecord()}
                  onPickAssert={handlePickAssert}
                  onSelectedChange={(index) => {
                    selectedStepRef.current = index;
                  }}
                  onPick={handlePickLocator}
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
                <RunRow
                  key={run.id}
                  run={run}
                  caseRow={caseRow}
                  expanded={expandedRunId === run.id}
                  onToggle={() =>
                    setExpandedRunId(expandedRunId === run.id ? null : run.id)
                  }
                />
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
