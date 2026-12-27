/**
 * 运行输入的记忆（工作流列表第 3 批，设计 §6）：上次输入与预设，存在
 * graphDefinition.runPresetsJson 一列里。两个写入方各管各的——上次输入由主进程在
 * 手工试运行发起成功后落（recordLastInput），预设由用户经通道保存（saveRunPresets，
 * 只带预设清单、不动上次输入）。都走裸 UPDATE（uitest.repo 的 writeLastRun 先例）：
 * 模型面会翻新 @updatedAt，version 又是图内容的乐观锁——存个预设不该让图标成刚改过。
 * 两个写入口都是读整列、换一半、写整列，按图串行化（withPresetsLock）：不排队的话
 * 后写的会拿读到的旧列把先写的那一半盖回去。
 */
import prisma from "../../../commons/prisma-client";
import Log from "../../../commons/Log";
import type {
  RunInputSnapshot,
  RunPreset,
  RunPresetsValue,
} from "../../../../src-react/domains/ai/orchestration/api/orchestration.api";

/** 每个图的预设上限 */
export const PRESET_LIMIT = 20;
/** 预设名称的上限（去首尾空白后） */
export const PRESET_NAME_LIMIT = 50;
/** 一次输入序列化后的上限——与执行核截断运行行 inputJson 的 clipNodeIo 同一把尺
 *  （JS 字符串长度，不是字节数）；超过的不记也不收 */
export const PRESET_INPUT_LIMIT = 64 * 1024;

/** 对象（数组不算——inputs 与各个条目都是键值记录） */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** 输入值收得下的四种形态：有限的数 / 字符串 / 布尔 / 对象（含数组，null 不算）——
 *  渲染层表单上送的载荷只有这几种（json 字段是容器） */
function isInputValue(value: unknown): boolean {
  if (typeof value === "number") {
    return Number.isFinite(value);
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return true;
  }
  return value !== null && typeof value === "object";
}

/** inputs 的合规形态：对象、每个值合规、序列化得出来且不超上限；不合规回 null */
function inputsOf(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value) || !Object.values(value).every(isInputValue)) {
    return null;
  }
  try {
    return JSON.stringify(value).length <= PRESET_INPUT_LIMIT ? value : null;
  } catch {
    // 循环引用、BigInt 这类序列化不了的容器——存不下来就不算合规
    return null;
  }
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/** 上次输入的合规形态：inputs 合规、workspaceId 是正整数；返回的对象只带两个键 */
function snapshotOf(value: unknown): RunInputSnapshot | null {
  if (!isRecord(value)) {
    return null;
  }
  const inputs = inputsOf(value.inputs);
  if (!inputs || !isPositiveInt(value.workspaceId)) {
    return null;
  }
  return { inputs, workspaceId: value.workspaceId };
}

/** 一组预设的合规形态：id 非空、名称去首尾空白后 1–50 字、inputs 与 workspaceId
 *  同上次输入；返回的对象只带四个键 */
function presetOf(value: unknown): RunPreset | null {
  if (!isRecord(value) || typeof value.id !== "string" || value.id === "") {
    return null;
  }
  if (typeof value.name !== "string") {
    return null;
  }
  const name = value.name.trim();
  const inputs = inputsOf(value.inputs);
  if (name === "" || name.length > PRESET_NAME_LIMIT || !inputs) {
    return null;
  }
  if (!isPositiveInt(value.workspaceId)) {
    return null;
  }
  return { id: value.id, name, inputs, workspaceId: value.workspaceId };
}

/** 列里的 JSON → 值；没有、空串、坏 JSON 都回 null */
function parseJsonOrNull(raw: string | null | undefined): unknown {
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** 预设清单的读侧：数组里合规的条目留下、不合规的丢掉；不是数组按没有 */
function storedPresetsOf(value: unknown): RunPreset[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    const preset = presetOf(item);
    return preset ? [preset] : [];
  });
}

/** 读的一侧永不抛：坏 JSON、不是对象、形状不对都按没有（上次输入为空、预设为空表） */
export function parseRunPresets(
  raw: string | null | undefined,
): RunPresetsValue {
  const parsed = parseJsonOrNull(raw);
  if (!isRecord(parsed)) {
    return { lastInput: null, presets: [] };
  }
  return {
    lastInput: snapshotOf(parsed.lastInput),
    presets: storedPresetsOf(parsed.presets),
  };
}

/** 写的一侧：整份清单要么全部合规、要么抛错——条目不合规或 id 重复抛
 *  GRAPH_PRESET_INVALID，组数超上限抛 GRAPH_PRESET_LIMIT（渲染层按码出文案） */
export function validateRunPresets(value: unknown): RunPreset[] {
  if (!Array.isArray(value)) {
    throw new Error("GRAPH_PRESET_INVALID");
  }
  if (value.length > PRESET_LIMIT) {
    throw new Error("GRAPH_PRESET_LIMIT");
  }
  const presets: RunPreset[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const preset = presetOf(item);
    if (!preset || seen.has(preset.id)) {
      throw new Error("GRAPH_PRESET_INVALID");
    }
    seen.add(preset.id);
    presets.push(preset);
  }
  return presets;
}

/** 与 graph.repo 的 assertGraphOwned 同一句话（不存在与他人所有同报错，不泄露存在性） */
function notFoundError(graphId: number): Error {
  return new Error(`graph ${graphId} not found`);
}

/** 本人那一行的 runPresetsJson；归属校验就在这次读取里 */
async function readOwnedJson(
  graphId: number,
  userId: number,
): Promise<string | null> {
  const row = await prisma.graphDefinition.findFirst({
    where: { id: graphId, userId },
    select: { runPresetsJson: true },
  });
  if (!row) {
    throw notFoundError(graphId);
  }
  return row.runPresetsJson;
}

/** 只写这一列的裸 UPDATE；WHERE 带归属——0 行即图已不在本人名下，同报 not found */
async function writePresets(
  graphId: number,
  userId: number,
  value: RunPresetsValue,
): Promise<void> {
  const affected = await prisma.$executeRawUnsafe(
    "UPDATE graphDefinition SET runPresetsJson = ? WHERE id = ? AND userId = ?",
    JSON.stringify(value),
    graphId,
    userId,
  );
  if (affected === 0) {
    throw notFoundError(graphId);
  }
}

/** 每张图一条写链（图 id → 链上最后一条的 promise）；为什么要排队见文件头。
 *  只是主进程内的排队——这一列本就是本地主机的 */
const presetLocks = new Map<number, Promise<unknown>>();

/** 同一张图的读改写排队执行：task 接在上一条落定之后（上一条失败不挡后面——链上
 *  挂的 promise 可能是拒绝的，接之前先吞掉它的拒绝）；结束且链尾仍是自己即删键——
 *  后面又排了人的话由那一条去删，链排空不留键。没有 previous 时 task() 在 Map.set
 *  之前同步启动，task 若在首个 await 之前再进本函数会看到空锁、排队失效——当前
 *  两个任务都以 await 开头、不会在 set 前再进入本函数，以后加任务要保持这一点 */
function withPresetsLock<T>(
  graphId: number,
  task: () => Promise<T>,
): Promise<T> {
  const previous = presetLocks.get(graphId);
  const run = previous ? previous.catch(() => undefined).then(task) : task();
  presetLocks.set(graphId, run);
  void run
    .catch(() => undefined)
    .then(() => {
      if (presetLocks.get(graphId) === run) {
        presetLocks.delete(graphId);
      }
    });
  return run;
}

/** 读某个图的上次输入与预设（通道 orchestration:runPresetsGet 的处理器本体） */
export async function getRunPresets(
  graphId: number,
  userId: number,
): Promise<RunPresetsValue> {
  return parseRunPresets(await readOwnedJson(graphId, userId));
}

/** 保存预设清单：先校验（不合规不碰库、不进锁），再在按图的锁里读归属、与库里的上次
 *  输入合并后落库；返回的就是落库的那份 */
export async function saveRunPresets(
  graphId: number,
  userId: number,
  presets: unknown,
): Promise<RunPresetsValue> {
  const next = validateRunPresets(presets);
  return withPresetsLock(graphId, async () => {
    const current = parseRunPresets(await readOwnedJson(graphId, userId));
    const value: RunPresetsValue = {
      lastInput: current.lastInput,
      presets: next,
    };
    await writePresets(graphId, userId, value);
    return value;
  });
}

/** 手工试运行发起成功后把这次的输入记为上次输入，预设原样留着。永不抛——记不上
 *  不影响发起：读写出错记日志；输入不合规、或序列化后超上限的不记（记下的应当
 *  都是读得回来的）。读改写同在按图的锁里 */
export async function recordLastInput(
  graphId: number,
  userId: number,
  snapshot: RunInputSnapshot,
): Promise<void> {
  try {
    const next = snapshotOf(snapshot);
    if (!next) return;
    await withPresetsLock(graphId, async () => {
      const current = parseRunPresets(await readOwnedJson(graphId, userId));
      await writePresets(graphId, userId, {
        lastInput: next,
        presets: current.presets,
      });
    });
  } catch (e) {
    Log.error("记上次输入失败", graphId, e);
  }
}
