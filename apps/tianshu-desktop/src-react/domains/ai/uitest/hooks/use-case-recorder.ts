// src-react/domains/ai/uitest/hooks/use-case-recorder.ts
/**
 * 用例录制与拾取的编排（DR 批3 Task 9，规格 DR80 第一步；裁定 B3-21）。
 * 从旧详情页 views/CaseDetailView 原样抽出——录制相关的状态、ref、三个
 * 录制事件的订阅、开录 / 停录 / 拾取的处理函数都在这里，逻辑逐字未动；
 * 回归网是 tests/uitest/case-detail-view.test.tsx 的「录制接线」与「drag
 * 目标定位链的拾取回填」两组用例（Task 13 重建详情页时靠它们保住行为）。
 * 与旧页的差别只有三处入参——从「渲染闭包里读」改成「从入参读」：
 * baseUrl（原 caseRow?.baseUrl ?? null）、draft、updateDraft。
 *
 * 录制编排（第二批 Task 5）：recordStart/recordStop/pickStart IPC +
 * 三事件消费（recordStep 经 insertStep 插入——selected 非 null 插
 * selected+1 否则尾（R20），插入后锚点随插推进（fix #1）且补丁走
 * 函数式更新防背靠背丢步（fix #2）；recordStatus 三态驱动按钮态，
 * failed 附 toast；pickResult locator 替换选中步骤指定 hint 行 /
 * assert 三分支渲染层组装 expect 草案 append，载荷带 frames 才落步骤
 * （PA 批 3 Task 8：[] 即删键，不带不动；目标步骤的表单不出「所在框架」
 * 区块时不落——生产侧属批 5）；PA 批 4a Task 8：drag 目标行的拾取回填
 * step.to（载荷的 frames 不落）；三消费前置会话所有权守卫——他视图发起
 * 的会话事件不消费
 * （fix #4），重开覆盖的中间
 * 态 stopped 在 recordStart 在途时不释放所有权（fix round 2 死锁）；
 * 退出编辑（取消/保存成功）录制中自动停录（fix #3——两处调用点留在页面，
 * 经返回值 stopOwnedRecording）；无会话的拾取先开空白会话（R19）；启动
 * 参数 startUrl 仅绝对 http(s)、credentialId 非 null 才传键。
 * DR 批 3 终审修复波：started 到达时草稿已不在（recordStart 在途时退出了
 * 编辑）→ 释放所有权并 recordStop、不置 recording（R-05——否则留下一个编辑面
 * 已经没了、停不掉的录制会话）；stopOwnedRecording 开头先收拾取提示（R-13——
 * recordStop 失败时没有 stopped 回来复位）。两条由 tests/uitest/
 * use-case-recorder.test.tsx 直测。
 *
 * 几处看着可以顺手统一、但被回归用例钉死的形状（所有权守卫、停录冲刷、
 * 重开覆盖那几条——fix #4、final #1、fix round 2），重建页面时也别改：
 * - 三个录制事件恒订阅（非编辑态也挂——draft 为 null 时录制来的步骤
 *   丢弃；用例钉「页面非编辑态恰好四个 ipcRenderer.on 且卸载全 off」），
 *   走 window.ipcRenderer?.on 的可选链；
 * - recordStart 的入参是整对象相等、键条件展开（用例按整个入参对象
 *   断言，多一个键、少一个键都红）；
 * - 卸载即停录（不走 stopOwnedRecording——冲刷无处落地=放弃）；
 * - stopInFlightRef 只写不读：所有权延迟到 onRecordStatus 的 stopped
 *   分支释放。
 */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type {
  FramePath,
  LocatorChain,
  UitestStep,
} from "@tianshu/core/uitest/schema";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import {
  UitestApi,
  type AssertPickKind,
  type PickResult,
} from "../api/uitest.api";
import { formShowsFrameBlock, isFrameScopedStep } from "../lib/frames-usage";
import type { PickChain } from "../components/editor/step-forms";
import type { CaseEditDraft } from "../components/editor/use-case-draft";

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

export interface UseCaseRecorderArgs {
  caseId: number;
  /** 用例入口地址——录制起步地址，只有绝对 http(s) 才带 startUrl */
  baseUrl: string | null;
  /** 当前草稿；null = 非编辑态（事件照常订阅，录制来的步骤丢弃） */
  draft: CaseEditDraft | null;
  updateDraft: (
    patch:
      | Partial<CaseEditDraft>
      | ((prev: CaseEditDraft) => Partial<CaseEditDraft>),
  ) => void;
}

export interface CaseRecorder {
  recording: boolean;
  pickingKind: AssertPickKind | "locator" | null;
  /** 编辑器选中卡的顶层序号；null = 没选中 */
  selectedStepRef: RefObject<number | null>;
  /** 外部锚点推进（录制插入后让编辑器选中那一行）；nonce 区分同序号复用 */
  externalSelect: { index: number; nonce: number } | null;
  onSelectedChange: (index: number | null) => void;
  toggleRecord: () => Promise<void>;
  /** 本视图发起停录（取消编辑 / 保存） */
  stopOwnedRecording: () => void;
  cancelPick: () => void;
  pickLocator: (hintIndex: number, chain?: PickChain) => void;
  pickAssert: (kind: AssertPickKind) => void;
  /** 本会话停录拿到的登录态（主进程密封的密文，清欠批 2026-12-28）：
   *  null = 没有可保存的登录态。保存面据此出「登录态保存为凭据」选项 */
  sealedLoginState: string | null;
  /** 显式清理（页面 enterEdit 进新一轮编辑、保存成功后调） */
  clearLoginState: () => void;
}

export function useCaseRecorder(args: UseCaseRecorderArgs): CaseRecorder {
  const { caseId, baseUrl, draft, updateDraft } = args;
  const { t } = useTranslation(["uitest"]);

  // —— 录制编排（第二批 Task 5，spec R15/R17/R19/R20/R21/R22）——————————
  // 编辑器不自持录制态：这里持 recording（recordStatus 三态驱动）与
  // 拾取/插入两个定位 ref，调用方经返回值注入 StepsEditor
  const [recording, setRecording] = useState(false);
  // 本会话停录拿到的登录态（清欠批 2026-12-28）：recordStop 出参的密文。
  // started（新会话开始）作废旧值；clearLoginState 供页面 enterEdit /
  // 保存成功显式清理——只跟「本会话停录」走，不跨编辑会话残留
  const [sealedLoginState, setSealedLoginState] = useState<string | null>(null);
  const clearLoginState = useCallback(() => setSealedLoginState(null), []);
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
  // 变化重建；ref 经 effect 同步——hooks/use-run-observe 的
  // useRunStartedFollow 同款）。注意其 steps 只作编辑态守卫——写补丁一律
  // 走函数式（fix #2）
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
        // 新录制会话开始：上一会话的登录态作废（清欠批 2026-12-28——只跟
        // 本会话走）
        setSealedLoginState(null);
        // 草稿已不在（recordStart 在途时退出了编辑——取消 / 保存；终审修复波
        // R-05）：退出那一刻 recording 还是 false，取消路径的「录制中先停录」
        // 没触发；这里若照常置 recording，会留下一个编辑面已经没了、停不掉的
        // 录制会话。释放所有权并停掉它，不置 recording（错误静默——与卸载面
        // 同款：冲刷无处落地=放弃）
        if (draftRef.current === null) {
          recordingOwnedRef.current = false;
          void UitestApi.recordStop().catch(() => {});
          return;
        }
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
    const url = baseUrl;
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
    // 拾取随会话终结一并收（终审修复波 R-13）：recordStop 失败时没有 stopped
    // 事件回来复位 pickingKind，提示条会残留——提示是本地态，先收
    setPickingKind(null);
    void UitestApi.recordStop()
      .then((sealed) => {
        // 本会话登录态（清欠批 2026-12-28）：暂存给保存面的「登录态保存为
        // 凭据」选项；null（无会话 / 空登录态 / 导出或密封失败）不覆盖既有值
        if (sealed !== null) setSealedLoginState(sealed);
      })
      .catch((e) => {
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

  function onSelectedChange(index: number | null) {
    selectedStepRef.current = index;
  }

  // 对外按 CaseRecorder 的名字给（内部保留旧页的函数名，便于与搬出前的
  // 代码逐行对照）
  return {
    recording,
    pickingKind,
    selectedStepRef,
    externalSelect,
    onSelectedChange,
    toggleRecord: handleToggleRecord,
    stopOwnedRecording,
    cancelPick: handleCancelPick,
    pickLocator: handlePickLocator,
    pickAssert: handlePickAssert,
    sealedLoginState,
    clearLoginState,
  };
}
