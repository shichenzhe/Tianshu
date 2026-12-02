/** imageGen 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler } from "../../graph-compiler";
import { renderNodePrompt, type PromptRenderContext } from "../../graph-prompt";
import {
  isComfyUIImageGen,
  type ComfyImageGenNode,
  type ImageGenNode,
} from "../../graph-schema";
import * as path from "node:path";
// subflow 递归语义的本质环（handler → 编排入口）：函数声明提升 + 晚调用，运行时安全
import { graphExecutor, parseExtraHeaders } from "../executor";

import {
  GraphNodeFailure,
  GraphRunFailure,
  errorMessage,
  loadModelRuntime,
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** 图像生成节点 handler：openai/comfyui 双协议分流——openai 调 images/
 * generations（b64_json 优先、url 回退下载），comfyui 走 workflow API
 * 提交/轮询/取图；产物统一存 userData/workflow-assets/，output=文件
 * 绝对路径（可接 binary 上传/文件写入/通知） */
export function makeImageGenNodeHandler(
  node: ImageGenNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    try {
      const prompt = renderNodePrompt(node.prompt, {
        inputs: state.inputs,
        nodes: state.nodes,
        now: ctx.now,
      });
      const output = isComfyUIImageGen(node)
        ? await generateImageComfyUI(
            node,
            ctx,
            {
              inputs: state.inputs,
              nodes: state.nodes,
              now: ctx.now,
            },
            prompt,
          )
        : await generateImage(node, ctx, prompt);
      const outputImage = relativeAssetPath(output);
      await writeNodeRecord(
        ctx,
        node,
        prompt.slice(0, 100),
        output,
        startedAt,
        { outputImage },
      );
      ctx.trace.push(traceSuccess(node, startedAt, { output, outputImage }));
      return toNodeUpdate(node.id, { output });
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(
        ctx,
        node,
        node.prompt.slice(0, 100),
        failure,
        startedAt,
      );
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}

/** 生图产物落盘 workflow-assets，返回绝对路径（两协议共用） */
export async function writeWorkflowImage(buffer: Buffer): Promise<string> {
  const dir = graphExecutor().workflowAssetsDir();
  await (await import("node:fs/promises")).mkdir(dir, { recursive: true });
  const file = path.join(dir, `image-${Date.now()}.png`);
  await (await import("node:fs/promises")).writeFile(file, buffer);
  return file;
}

/** 产物绝对路径 → 相对数据根路径（workflow-assets/xxx.png，MessageImage
 * 展示通道）；不在 workflow-assets 下（理论不可达）→ undefined */
export function relativeAssetPath(output: string): string | undefined {
  const dir = graphExecutor().workflowAssetsDir();
  return output.startsWith(dir + path.sep)
    ? `workflow-assets/${path.basename(output)}`
    : undefined;
}

export async function generateImage(
  node: ImageGenNode,
  ctx: NodeContext,
  prompt: string,
): Promise<string> {
  // openai 协议 superRefine 保证 modelId 必填（comfyui 已在分流前摘走）
  const runtime = await loadModelRuntime(node.modelId!);
  const base = runtime.provider.baseUrl.replace(/\/+$/, "");
  const url = `${base}/images/generations`;
  const extraHeaders = parseExtraHeaders(runtime.provider.extraHeaders);
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(runtime.provider.apiKey
          ? { Authorization: `Bearer ${runtime.provider.apiKey}` }
          : {}),
        ...extraHeaders,
      },
      body: JSON.stringify({
        model: runtime.sdkId,
        prompt,
        size: node.size ?? "1024x1024",
        n: 1,
      }),
      signal: ctx.abort,
    });
  } catch (e) {
    throw new GraphNodeFailure(
      node.id,
      "image_request_failed",
      `生图请求失败: ${errorMessage(e)}`,
    );
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new GraphNodeFailure(
      node.id,
      "image_api_error",
      `生图接口返回 HTTP ${response.status}: ${JSON.stringify(payload)?.slice(0, 200)}`,
    );
  }
  const entry = (
    payload as { data?: Array<{ b64_json?: string; url?: string }> }
  )?.data?.[0];
  let buffer: Buffer | null = null;
  if (entry?.b64_json) {
    buffer = Buffer.from(entry.b64_json, "base64");
  } else if (entry?.url) {
    try {
      const download = await fetch(entry.url, { signal: ctx.abort });
      buffer = Buffer.from(await download.arrayBuffer());
    } catch (e) {
      throw new GraphNodeFailure(
        node.id,
        "image_download_failed",
        `生图结果下载失败: ${errorMessage(e)}`,
      );
    }
  }
  if (!buffer) {
    throw new GraphNodeFailure(
      node.id,
      "image_api_error",
      "生图接口未返回 b64_json 或 url",
    );
  }
  return writeWorkflowImage(buffer);
}

/** ComfyUI 服务商直取（comfyui 协议无 model 行，providerId 即引用） */
export async function loadProviderRuntime(providerId: number) {
  const ports = graphExecutor();
  const row = await ports.loadProviderRow(providerId);
  if (!row) {
    throw new GraphRunFailure(
      "provider_missing",
      `节点服务商不存在: ${providerId}`,
    );
  }
  // 凭证列解密（批1A 收口，loadModelRuntime 同款）
  const secrets = await ports.openProviderSecrets(row);
  return {
    baseUrl: row.baseUrl,
    apiKey: secrets.apiKey,
    extraHeaders: secrets.extraHeaders,
  };
}

/** "1024x1024" → [w, h]；非法格式报 comfyui_invalid_size（防御性，UI
 * Select 已限定格式） */
export function parseImageSize(size: string): [number, number] {
  const m = /^(\d{2,5})x(\d{2,5})$/.exec(size);
  if (!m) {
    throw new GraphRunFailure("comfyui_invalid_size", `尺寸格式非法: ${size}`);
  }
  return [Number(m[1]), Number(m[2])];
}

/** 深度遍历应用本地占位：{{prompt}} 字符串内嵌入替换（可多次出现）；
 * {{width}}/{{height}}/{{seed}} 整值匹配替换保数值类型。返回是否已显式
 * 占位 {{seed}} */
export function applyPlaceholders(
  value: unknown,
  vars: { prompt: string; width: number; height: number; seed: number },
): { value: unknown; seedPlaced: boolean } {
  if (typeof value === "string") {
    const withPrompt = value.split("{{prompt}}").join(vars.prompt);
    const m = /^\{\{(width|height|seed)\}\}$/.exec(withPrompt);
    if (m) {
      const key = m[1] as "width" | "height" | "seed";
      return { value: vars[key], seedPlaced: key === "seed" };
    }
    return { value: withPrompt, seedPlaced: false };
  }
  if (Array.isArray(value)) {
    return {
      value: value.map((v) => applyPlaceholders(v, vars).value),
      seedPlaced: false,
    };
  }
  if (value && typeof value === "object") {
    let seedPlaced = false;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      const r = applyPlaceholders(v, vars);
      out[k] = r.value;
      seedPlaced = seedPlaced || r.seedPlaced;
    }
    return { value: out, seedPlaced };
  }
  return { value, seedPlaced: false };
}

/** randomizeSeed 且未显式占位时，替换 inputs 中 seed/noise_seed/rand_seed
 * 为随机 int——防 ComfyUI 缓存命中同 prompt 出同图 */
export function randomizeSeedsInPlace(
  workflow: Record<string, unknown>,
  seed: number,
): void {
  for (const node of Object.values(workflow)) {
    const inputs = (node as { inputs?: Record<string, unknown> })?.inputs;
    if (!inputs) continue;
    for (const key of ["seed", "noise_seed", "rand_seed"]) {
      if (key in inputs) inputs[key] = seed;
    }
  }
}

/** workflowJson 两段渲染：renderNodePrompt 注入上游变量（JSON 串层）→
 * parse → 深度应用本地占位 → 按需 seed 随机化 */
export function buildComfyWorkflow(
  node: ComfyImageGenNode,
  renderCtx: PromptRenderContext,
  prompt: string,
): Record<string, unknown> {
  const [width, height] = parseImageSize(node.size);
  const seed = Math.floor(Math.random() * 1_000_000_000);
  const upstream = renderNodePrompt(node.workflowJson, renderCtx);
  let parsed: unknown;
  try {
    parsed = JSON.parse(upstream);
  } catch {
    throw new GraphRunFailure(
      "comfyui_workflow_invalid",
      "workflowJson 渲染后不是合法 JSON",
    );
  }
  const { value: applied, seedPlaced } = applyPlaceholders(parsed, {
    prompt,
    width,
    height,
    seed,
  });
  const workflow = applied as Record<string, unknown>;
  if (node.randomizeSeed && !seedPlaced) {
    randomizeSeedsInPlace(workflow, seed);
  }
  return workflow;
}

/** comfyui 请求头（Bearer 可选 + provider extraHeaders） */
export async function comfyHeaders(runtime: {
  apiKey?: string;
  extraHeaders?: string;
}): Promise<Record<string, string>> {
  return {
    "Content-Type": "application/json",
    ...(runtime.apiKey ? { Authorization: `Bearer ${runtime.apiKey}` } : {}),
    ...parseExtraHeaders(runtime.extraHeaders),
  };
}

/** 轮询 sleep（abort 立即醒） */
export function sleepMs(ms: number, abort: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    abort.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

/** ComfyUI workflow API 生图：/prompt 提交 → 1s 轮询 /history → /view
 * 取第一张 output 图落盘（多图只取第一张，对齐 n:1 语义） */
export async function generateImageComfyUI(
  node: ComfyImageGenNode,
  ctx: NodeContext,
  renderCtx: PromptRenderContext,
  prompt: string,
): Promise<string> {
  const runtime = await loadProviderRuntime(node.providerId);
  const base = runtime.baseUrl.replace(/\/+$/, "");
  const headers = await comfyHeaders(runtime);
  const workflow = buildComfyWorkflow(node, renderCtx, prompt);
  const promptId = await submitComfyPrompt(node, base, headers, workflow, ctx);
  const historyEntry = await pollComfyHistory(
    node,
    base,
    headers,
    promptId,
    ctx,
  );
  const image = firstComfyImage(node, historyEntry);
  const buffer = await downloadComfyImage(node, base, headers, image, ctx);
  return writeWorkflowImage(buffer);
}

/** POST /prompt；非 200 或 node_errors 非空 → comfyui_api_error */
export async function submitComfyPrompt(
  node: ComfyImageGenNode,
  base: string,
  headers: Record<string, string>,
  workflow: Record<string, unknown>,
  ctx: NodeContext,
): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${base}/prompt`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        prompt: workflow,
        client_id: `tianshu-${Date.now()}`,
      }),
      signal: ctx.abort,
    });
  } catch (e) {
    throw new GraphNodeFailure(
      node.id,
      "comfyui_request_failed",
      `ComfyUI 提交失败: ${errorMessage(e)}`,
    );
  }
  const payload = (await res.json().catch(() => null)) as {
    prompt_id?: string;
    node_errors?: Record<string, unknown>;
  } | null;
  if (!res.ok || !payload?.prompt_id || hasEntries(payload.node_errors)) {
    throw new GraphNodeFailure(
      node.id,
      "comfyui_api_error",
      `ComfyUI 提交被拒 HTTP ${res.status}: ${JSON.stringify(payload)?.slice(0, 200)}`,
    );
  }
  return payload.prompt_id;
}

export function hasEntries(obj: Record<string, unknown> | undefined): boolean {
  return Boolean(obj && Object.keys(obj).length > 0);
}

/** 轮询 GET /history/{id}，1s 间隔，超 timeoutMs → comfyui_timeout */
export async function pollComfyHistory(
  node: ComfyImageGenNode,
  base: string,
  headers: Record<string, string>,
  promptId: string,
  ctx: NodeContext,
): Promise<Record<string, unknown>> {
  const timeoutMs = node.timeoutMs ?? 300_000;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (ctx.abort.aborted) break;
    let payload: Record<string, unknown> | null = null;
    try {
      const res = await fetch(`${base}/history/${promptId}`, {
        headers,
        signal: ctx.abort,
      });
      payload = res.ok ? await res.json().catch(() => null) : null;
    } catch {
      // 单轮网络抖动吞掉（payload 维持 null），靠 deadline 兜底
    }
    const entry = payload?.[promptId];
    if (entry) return entry as Record<string, unknown>;
    await sleepMs(1_000, ctx.abort);
  }
  throw new GraphNodeFailure(
    node.id,
    "comfyui_timeout",
    `ComfyUI 生图超时（${timeoutMs}ms）`,
  );
}

/** history entry.outputs 取第一张 type=output 图 */
export function firstComfyImage(
  node: ComfyImageGenNode,
  entry: Record<string, unknown>,
): { filename: string; subfolder: string; type: string } {
  const outputs = (
    entry as {
      outputs?: Record<
        string,
        {
          images?: Array<{ filename: string; subfolder: string; type: string }>;
        }
      >;
    }
  ).outputs;
  for (const out of Object.values(outputs ?? {})) {
    const img = out.images?.find((i) => i.type === "output");
    if (img) return img;
  }
  throw new GraphNodeFailure(
    node.id,
    "comfyui_no_output",
    "ComfyUI 未产出图片",
  );
}

/** GET /view 下载图 */
export async function downloadComfyImage(
  node: ComfyImageGenNode,
  base: string,
  headers: Record<string, string>,
  image: { filename: string; subfolder: string; type: string },
  ctx: NodeContext,
): Promise<Buffer> {
  const query = new URLSearchParams({
    filename: image.filename,
    subfolder: image.subfolder,
    type: image.type,
  });
  try {
    const res = await fetch(`${base}/view?${query}`, {
      headers,
      signal: ctx.abort,
    });
    if (!res.ok) {
      throw new GraphNodeFailure(
        node.id,
        "comfyui_download_failed",
        `ComfyUI 取图失败 HTTP ${res.status}`,
      );
    }
    return Buffer.from(await res.arrayBuffer());
  } catch (e) {
    if (e instanceof GraphNodeFailure) throw e;
    throw new GraphNodeFailure(
      node.id,
      "comfyui_download_failed",
      `ComfyUI 取图失败: ${errorMessage(e)}`,
    );
  }
}
