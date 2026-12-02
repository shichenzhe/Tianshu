/** http 节点执行器（P1-6 第三阶段自 executor.ts 拆出，逐字迁移零行为
 * 变化）——注册表 NODE_HANDLER_MAKERS（executor.ts）按 kind 分发至此 */
import { type NodeHandler, type NodeResult } from "../../graph-compiler";
import { graphHttpUrlErrorDns } from "../../graph-http-guard";
import { GraphInputValue } from "../../graph-inputs";
import { renderNodePrompt } from "../../graph-prompt";
import { type HttpNode } from "../../graph-schema";
import { readFile } from "node:fs/promises";
import * as path from "node:path";
// subflow 递归语义的本质环（handler → 编排入口）：函数声明提升 + 晚调用，运行时安全
import { graphExecutor } from "../executor";

import {
  GraphNodeFailure,
  clipDetail,
  errorDetailOf,
  errorMessage,
  toNodeFailure,
  toNodeUpdate,
  traceFailure,
  traceSuccess,
  withQueryParams,
  writeNodeFailureRecord,
  writeNodeRecord,
  type NodeContext,
} from "../node-support";

/** HTTP 响应体收集上限（对齐 code 节点 stdout 上限，防撑爆 DB/渲染层） */
export const HTTP_OUTPUT_LIMIT = 64 * 1024;

/** bodyType → 缺省 Content-Type（headers 显式指定则不覆盖） */
export const HTTP_BODY_CONTENT_TYPE: Record<
  Exclude<HttpNode["bodyType"], "none">,
  string
> = {
  json: "application/json",
  text: "text/plain",
  form: "application/x-www-form-urlencoded",
  // binary 由用户显式设精确类型（如 image/png），缺省兜底流式八进制
  binary: "application/octet-stream",
};

/** binary 请求体文件大小上限（防误读巨型文件撑爆内存/请求） */
export const HTTP_BINARY_LIMIT = 10 * 1024 * 1024;

/** 失败重试固定间隔（网络失败/非 2xx 均重试，Coze 同款简化语义） */
export const HTTP_RETRY_INTERVAL_MS = 500;

/** HTTP 节点 handler（参照 Coze HTTP 节点）：url/headers/query/body 全量
 * 模板替换（{{input.x}}/{{nodes.*.output}}，与 llm/code 同一套）→ fetch
 * （超时与图中止信号任一触发即断开）→ 响应体文本（截 64KB）即节点
 * output；非 2xx → http_status_error；网络层失败 → http_request_failed；
 * 失败按 retries 重试（固定间隔） */
export function makeHttpNodeHandler(
  node: HttpNode,
  ctx: NodeContext,
): NodeHandler {
  return async (state) => {
    const startedAt = Date.now();
    try {
      const output = await runHttpRequest(node, ctx, state);
      await writeNodeRecord(
        ctx,
        node,
        `${node.method} ${node.url}`,
        output,
        startedAt,
      );
      ctx.trace.push(traceSuccess(node, startedAt, { output }));
      return toNodeUpdate(node.id, { output });
    } catch (e) {
      const failure = toNodeFailure(node, e);
      await writeNodeFailureRecord(
        ctx,
        node,
        `${node.method} ${node.url}`,
        failure,
        startedAt,
      );
      ctx.trace.push(traceFailure(node, startedAt, failure));
      throw failure;
    }
  };
}

export async function runHttpRequest(
  node: HttpNode,
  ctx: NodeContext,
  state: {
    inputs: Record<string, GraphInputValue>;
    nodes: Record<string, NodeResult>;
  },
): Promise<string> {
  const attempts = (node.retries ?? 0) + 1;
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fetchOnce(node, ctx, state);
    } catch (e) {
      lastError = e;
      if (attempt < attempts) {
        await new Promise((resolve) =>
          setTimeout(resolve, HTTP_RETRY_INTERVAL_MS),
        );
      }
    }
  }
  throw lastError;
}

export async function fetchOnce(
  node: HttpNode,
  ctx: NodeContext,
  state: {
    inputs: Record<string, GraphInputValue>;
    nodes: Record<string, NodeResult>;
  },
): Promise<string> {
  const render = (text: string) =>
    renderNodePrompt(text, {
      inputs: state.inputs,
      nodes: state.nodes,
      now: ctx.now,
    });
  const url = withQueryParams(
    render(node.url),
    node.query.map((kv) => ({ key: kv.key, value: render(kv.value) })),
  );
  const headers: Record<string, string> = {};
  for (const kv of node.headers) {
    headers[kv.key] = render(kv.value);
  }
  // 鉴权注入（显式配置优先，覆盖同名头）；凭据支持模板占位符。
  // acs3 需要完整请求（URL/body）参与签名，延后到 body 构造后注入
  const auth = node.auth;
  if (auth.type !== "acs3") {
    applyHttpAuth(headers, auth, render);
  }
  let body: string | Uint8Array | undefined;
  if (node.bodyType !== "none" && (node.body ?? "") !== "") {
    const raw = render(node.body ?? "");
    if (node.bodyType === "binary") {
      // Buffer → Uint8Array 视图（共享内存零拷贝，落进 fetch BodyInit 类型）
      body = new Uint8Array(await readBinaryBody(node.id, raw, ctx));
    } else {
      body = raw;
    }
    const hasContentType = Object.keys(headers).some(
      (name) => name.toLowerCase() === "content-type",
    );
    if (!hasContentType) {
      headers["Content-Type"] = HTTP_BODY_CONTENT_TYPE[node.bodyType];
    }
  }
  // ACS3 签名在 body/content-type 就绪后注入：自动补 x-acs-date/nonce/
  // content-sha256，签名写进 auth.authHeader（默认 Authorization，可改）
  if (auth.type === "acs3") {
    // ACS3 签名经 port 注入（desktop/server acs3-sign 单份镜像）
    const signed = graphExecutor().signAcs3({
      method: node.method,
      url: new URL(url),
      headers,
      body: body ?? "",
      accessKeyId: render(auth.accessKeyId),
      accessKeySecret: render(auth.accessKeySecret),
      headerPrefix: render(auth.headerPrefix),
      algorithm: render(auth.algorithm),
    });
    Object.assign(headers, signed.headers);
  }
  const init: RequestInit = {
    method: node.method,
    headers,
    signal: AbortSignal.any([
      ctx.abort,
      AbortSignal.timeout(node.timeoutMs ?? 120_000),
    ]),
  };
  if (body !== undefined && node.method !== "GET") {
    // TS TypedArray 泛型差异（Uint8Array<ArrayBufferLike> 不协变
    // BodyInit 的 <ArrayBuffer>）；运行时 fetch 完全接受，显式收口
    init.body = body as BodyInit;
  }
  // 安全批 S5：URL 守卫（协议白名单 + 环回/私网/链路本地字面 IP +
  // metadata 段）——节点 URL 可被 webhook 输入/LLM 输出模板化，不设守卫
  // 即完整 SSRF read-back。2026-11-04 裁定：桌面端=用户本人机器，内网
  // 全权（allowPrivateNetwork 放行；协议/metadata/链路本地硬边界仍在，
  // server 部署态经 config.yml tianshu.graph 段显式登记）
  const urlError = await graphHttpUrlErrorDns(
    url,
    graphExecutor().httpUrlPolicy ?? { allowPrivateNetwork: true },
  );
  if (urlError !== null) {
    throw new GraphNodeFailure(
      node.id,
      "http_url_blocked",
      `HTTP 节点 URL 被安全守卫拒绝（${urlError}）：${url}`,
    );
  }
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (e) {
    throw new GraphNodeFailure(
      node.id,
      "http_request_failed",
      `请求失败: ${errorMessage(e)}`,
      errorDetailOf(e),
    );
  }
  const text = await response.text();
  if (!response.ok) {
    throw new GraphNodeFailure(
      node.id,
      "http_status_error",
      `HTTP ${response.status}: ${text.slice(0, 200)}`,
      // 响应体全貌进 detail（错误页/网关诊断信息常超 200 字摘要）
      text !== "" ? clipDetail(text) : undefined,
    );
  }
  return text.length > HTTP_OUTPUT_LIMIT
    ? text.slice(0, HTTP_OUTPUT_LIMIT)
    : text;
}

/** 鉴权头注入（headers 合并后调用 → 显式鉴权配置覆盖同名头） */
export function applyHttpAuth(
  headers: Record<string, string>,
  auth: HttpNode["auth"],
  render: (text: string) => string,
): void {
  if (auth.type === "none") {
    return;
  }
  if (auth.type === "basic") {
    const encoded = Buffer.from(
      `${render(auth.user)}:${render(auth.password)}`,
    ).toString("base64");
    headers.Authorization = `Basic ${encoded}`;
    return;
  }
  if (auth.type === "bearer") {
    headers.Authorization = `Bearer ${render(auth.token)}`;
    return;
  }
  if (auth.type === "acs3") {
    return; // fetchOnce 内 body 就绪后统一签名注入
  }
  headers[render(auth.name)] = render(auth.value);
}

/** binary 请求体：body 为文件路径，限「工作空间 ∪ 应用 workflow-assets」
 * 两根内（fileRead 同款授权边界；workflow-assets 承载 imageGen 产物供
 * 直传，不要求绑定工作空间），读 Buffer 上传（10MB 上限） */
export async function readBinaryBody(
  nodeId: string,
  rawPath: string,
  ctx: NodeContext,
): Promise<Buffer> {
  const assetsRoot = graphExecutor().workflowAssetsDir();
  const resolved = path.isAbsolute(rawPath)
    ? rawPath
    : ctx.workspacePath
      ? path.resolve(ctx.workspacePath, rawPath)
      : null;
  const inAssets =
    resolved !== null &&
    (resolved === assetsRoot ||
      resolved.startsWith(`${assetsRoot}${path.sep}`));
  const inWorkspace =
    resolved !== null &&
    ctx.workspacePath !== undefined &&
    (resolved === ctx.workspacePath ||
      resolved.startsWith(`${ctx.workspacePath}${path.sep}`));
  if (!inAssets && !inWorkspace) {
    if (resolved === null) {
      throw new GraphNodeFailure(
        nodeId,
        "file_workspace_missing",
        "未绑定工作空间目录，binary 请求体的相对路径不可用",
      );
    }
    throw new GraphNodeFailure(
      nodeId,
      "http_body_outside_workspace",
      `请求体文件越界（仅可读工作空间与应用产物目录内文件）: ${rawPath}`,
    );
  }
  let content: Buffer;
  try {
    content = await readFile(resolved);
  } catch (e) {
    throw new GraphNodeFailure(
      nodeId,
      "http_body_file_missing",
      `请求体文件不可读: ${resolved} (${errorMessage(e)})`,
    );
  }
  if (content.length > HTTP_BINARY_LIMIT) {
    throw new GraphNodeFailure(
      nodeId,
      "http_body_too_large",
      `请求体文件超过 10MB 上限: ${resolved}`,
    );
  }
  return content;
}
