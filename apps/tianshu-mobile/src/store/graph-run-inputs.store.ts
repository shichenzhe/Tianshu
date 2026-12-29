/**
 * 图试运行输入记忆（移动端本地，输入记忆批）：对齐桌面 runPresetsJson 的
 * 「上次输入回填」语义——预设编辑面不搬（桌面预设是落库功能，移动端无对应
 * 界面），只做上次输入回填。AsyncStorage 单键存整表：「连接 + graphId」→
 * 最近一次试运行提交的 inputs（Record<string,string>，提交即存的原样串）。
 * 读现取（打开输入面时 await）、写发起即存（fire-and-forget，调用方不必
 * await）；写入刷新该键的插入序，超 50 条裁最旧（防换连接/删图残留无限
 * 堆积）。坏档按空档——记忆类功能不因坏档阻塞运行。
 */
import AsyncStorage from "@react-native-async-storage/async-storage";

const STORAGE_KEY = "tianshu.graphRunInputs.v1";

/** 条数上限（LRU 口径：写入刷新键序、超限裁最旧） */
const MAX_ENTRIES = 50;

type InputsMap = Record<string, Record<string, string>>;

/** 模块级缓存（null = 未从 AsyncStorage 装载） */
let cache: InputsMap | null = null;

function keyOf(connId: string, graphId: number): string {
  return `${connId}:${graphId}`;
}

async function ensureCache(): Promise<InputsMap> {
  if (cache) {
    return cache;
  }
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    cache = raw ? (JSON.parse(raw) as InputsMap) : {};
  } catch {
    cache = {}; // 坏档按空档（后续写照常、以正确形状覆回）
  }
  return cache;
}

/** 上次提交的 inputs；没有则 null（打开输入面时回填用） */
export async function getLastRunInputs(
  connId: string,
  graphId: number,
): Promise<Record<string, string> | null> {
  const map = await ensureCache();
  return map[keyOf(connId, graphId)] ?? null;
}

/** 试运行发起成功后写（发起即存；返回落档 Promise 供测试确定性，调用方
 *  不必 await）。写入刷新该键的插入序（对象键序 = 写入序），超上限裁最旧 */
export async function saveLastRunInputs(
  connId: string,
  graphId: number,
  inputs: Record<string, string>,
): Promise<void> {
  const map = await ensureCache();
  const key = keyOf(connId, graphId);
  delete map[key];
  map[key] = inputs;
  const keys = Object.keys(map);
  for (const stale of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) {
    delete map[stale];
  }
  cache = map;
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // 写档失败静默——记忆类功能不阻塞运行
  }
}
