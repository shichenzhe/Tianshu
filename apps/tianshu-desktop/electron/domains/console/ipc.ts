// 控制端 IPC 面（T16）：连接注册表 CRUD/测试 + 本地无头端启停 + session
// 遥控透传（POST session/* 六端点——含 T17 approve 审批应答，被控端
// 协议契约——业务错 200+4xxx、send 202、认证 401/4010 → 注册表连接态
// invalid-token）+ 编排区遥控
// （GA-T8：graph/* 五端点 + automation/* 四端点同款透传，九端点面——
// 启停走 automation/save 全量 enabled 字段，无 toggle 端点，Ruling 12）。
// remoteHandler 端点路径全引 ENDPOINTS 常量（2026-11-01 审查架构债收敛：
// 43 处字面量改名只能运行时 4040 发现——键漂移编译期红，server-face
// routes.ts 同款口径）。
// 事件桥（Transport onEvent → 渲染层）：
// - message.chunk → `server:chunk:<connId>:<sessionId>`（chunk 载荷）
// - session.updated / session.error / server.connected / graph.run.updated /
//   automation.changed → `server:event:<connId>` 合并通道（载荷
//   {type, payload}——单一订阅口消费全部非 chunk 事件，T17/T18/T8 无需双通道；
//   graph/automation 事件仅无头端发布，GA-T6 起 ServerEvent 联合成员）
// - hooks.notice → 同一合并通道但只发主窗（HK 批 3 R81；批 2 R65 的远程
//   同构——无头端 hook 门面提示是本地 hooks:pending / hooks:systemMessage 的
//   远程对应，设置 Hook 页与「去审阅」只挂主窗，文件窗收到即重复弹）
// - server.connected 同时在注册表就地消化为连接态（下发渲染层是 spec §13
//   项 2 重连全量刷新信号：订阅方 refetch 会话列表/连接态，消卡流式态）
// - tool.request（TB-T2，spec §4.3）→ bridge-executor（隐藏桥窗执行 + write
//   经 server:bridgeApproval 审批卡，应答走 server:bridgeDecision INVOKE），
//   结果 POST tool/respond 回传被控端（Event 白名单登记 server:bridgeApproval）
// session 类通道末参可选 connId：显式指定即透传该连接并切换活动连接（粘性），
// 省略走当前活动连接（activeConnId，注册表维护、option 持久化）。
import { BrowserWindow, ipcMain } from "electron";
import fs from "node:fs";
import path from "node:path";
import { ENDPOINTS, type UitestRunFinishedPayload } from "@tianshu/protocol";
import { sendToMainWindow } from "../../commons/main-window";
import {
  localServerStatus,
  serverConnections,
  startLocalServer,
  stopLocalServer,
  type ConnectionRegistry,
} from "./connections";
import {
  bridgeExecutor,
  destroyBridgeWindow,
  handleBridgeToolRequest,
} from "./bridge-executor";
import {
  getSelfMemberId,
  handleUitestRunFinished,
  invalidateSelfMemberId,
} from "../ai/uitest/uitest-notify";
import { isExternalReadAllowed } from "../ai/chat/external-file-gate";

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, payload);
  }
}

/** 远程透传通道工厂（session/graph/automation 通用）：统一
 * (body?, connId?) 签名 POST 被控端端点；connId 缺省走活动连接（注册表
 * request 内部路由——save/delete/runNow 等控制面操作同口径） */
function remoteHandler(
  registry: ConnectionRegistry,
  wirePath: string,
): (
  event: Electron.IpcMainInvokeEvent,
  body: unknown,
  connId?: unknown,
) => unknown {
  return (_event, body, connId) =>
    registry.request(
      typeof connId === "string" && connId ? connId : null,
      "POST",
      wirePath,
      body,
    );
}

/** 远程透传通道工厂（GET 面，团队批 T5 起）：query 对象 → URL query 串
 * （undefined/null/空串值跳过——缺省语义由被控端钳制）；connId 语义同
 * POST 面（显式即透传并粘性切换，省略走活动连接）。options 原样交给
 * registry.request——只读浏览类通道传 { sticky: false }（P-63） */
function remoteGetHandler(
  registry: ConnectionRegistry,
  wirePath: string,
  options?: { sticky?: boolean },
): (
  event: Electron.IpcMainInvokeEvent,
  query?: unknown,
  connId?: unknown,
) => unknown {
  return (_event, query, connId) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(
      (query ?? {}) as Record<string, unknown>,
    )) {
      if (value === undefined || value === null || value === "") continue;
      search.append(key, String(value));
    }
    const queryString = search.toString();
    return registry.request(
      typeof connId === "string" && connId ? connId : null,
      "GET",
      queryString ? `${wirePath}?${queryString}` : wirePath,
      undefined,
      options,
    );
  };
}

/** 主进程通知消费链（uitest 四期五线 T3）：memberId（按 connId 缓存，
 *  R104）→ 命中过滤弹系统通知（R105）。fire-and-forget（事件流不等待；
 *  探活失败归 null 静默不通知——通知尽力而为）。request 经最小适配器
 *  注入（uitest-notify 不背注册表依赖） */
async function consumeUitestRunFinished(
  registry: ConnectionRegistry,
  connId: string,
  payload: UitestRunFinishedPayload,
): Promise<void> {
  const selfMemberId = await getSelfMemberId(connId, (c, m, p) =>
    registry.request(c, m, p),
  );
  handleUitestRunFinished(connId, payload, selfMemberId);
}

/** Application 构造期装配（幂等由 ipcMain "second handler" 报错保障，
 * server-face/ipc 同款口径）；测试可注入独立注册表实例 */
export function registerServerIpc(
  registry: ConnectionRegistry = serverConnections,
): void {
  registry.setEventSink((connId, event) => {
    if (event.type === "message.chunk") {
      broadcast(
        `server:chunk:${connId}:${event.payload.sessionId}`,
        event.payload.chunk,
      );
      return;
    }
    // 桥执行请求（TB-T2，spec §4.3）：过滤出 tool.request → bridge-executor
    // （隐藏桥窗执行 + write 审批卡），结果经 requestRemote POST tool/respond
    if (event.type === "tool.request") {
      handleBridgeToolRequest(registry, connId, event.payload);
      return;
    }
    // —— run 终态通知消费（uitest 四期五线 T3，spec 2026-11-30 §3）：
    //    uitestRun.finished 双消费——白名单广播（渲染层运行区刷新信号，
    //    graph.changed 同款「刷新非状态镜像」）+ 主进程命中过滤弹系统通知
    //    （受众 server 侧筛好随载荷下发 R103；memberId 缓存自 GET
    //    team/info R104，连接删除/配置变更/重连三挂点清）。fire-and-forget
    //    不阻塞事件流，通知尽力而为——
    if (event.type === "uitestRun.finished") {
      broadcast(`server:event:${connId}`, event);
      void consumeUitestRunFinished(registry, connId, event.payload);
      return;
    }
    // 重连全量刷新信号点顺带清 memberId 缓存（断连期间成员身份可能已变
    // ——吊销重邀换新 id 场景；缓存键=connId，重探一次 team/info 代价可忽略）
    if (event.type === "server.connected") {
      invalidateSelfMemberId(connId);
    }
    // HK 批 3（裁定 R81；批 2 R65 的远程同构）：无头端 hook 门面提示（待审阅
    // 计数 / hook 的 systemMessage）只发主窗——设置 Hook 页与「去审阅」只在
    // 主窗，并入下面的全窗口广播会让文件窗重复弹 toast、按钮无处可去
    if (event.type === "hooks.notice") {
      sendToMainWindow(`server:event:${connId}`, event);
      return;
    }
    if (
      event.type === "session.updated" ||
      event.type === "session.error" ||
      event.type === "server.connected" ||
      event.type === "graph.run.updated" ||
      event.type === "automation.changed" ||
      // 编排页路由化（orchestration 批 2026-11-10）：图定义级变更刷新
      // 信号（无头端写面/对话工具建图/启停 → 编排页列表失效重拉）
      event.type === "graph.changed" ||
      // 批③（2026-11-01）：空间/项目变更列表级刷新信号——远程主机态侧栏
      // 分组树失效消费（HostSwitcher onRemoteEvent 分支）
      event.type === "workspace.changed" ||
      event.type === "project.changed"
    ) {
      broadcast(`server:event:${connId}`, event);
    }
  });
  ipcMain.handle("server:connectionList", () => registry.list());
  // 保存（配置变更）即清 memberId 缓存（uitest 四期五线 T3，R104 失效
  // 挂点——AK 换绑随保存生效；备份申领写回同走 saveConnection，多清一次
  // 缓存无害）；下一次通知消费重探 team/info
  ipcMain.handle("server:connectionSave", async (_event, raw) => {
    const result = await registry.saveConnection(raw);
    const savedId = (raw as { id?: unknown } | null)?.id;
    if (typeof savedId === "string" && savedId !== "") {
      invalidateSelfMemberId(savedId);
    }
    return result;
  });
  // 切换即连（2026-11-10）：HostSwitcher 对 idle 连接触发建链（activate
  // 持久化 activeConnId + fire-and-forget 建链；渲染层轮询 connected 再切）
  ipcMain.handle("server:connectionActivate", (_event, id: string) =>
    registry.activate(id),
  );
  ipcMain.handle("server:connectionDelete", async (_event, raw) => {
    const result = await registry.deleteConnection(String(raw ?? ""));
    // 删除即清 memberId 缓存（R104 失效挂点——连接不复存在）
    invalidateSelfMemberId(String(raw ?? ""));
    return result;
  });
  // TOFU 指纹用户确认（P0-1 确认仪式）：协商指纹钉扎 + confirmedAt 落档，
  // 重建 transport 转 expectedFingerprint 强制校验
  ipcMain.handle("server:connectionConfirmFingerprint", (_event, raw) =>
    registry.confirmFingerprint(String(raw ?? "")),
  );
  ipcMain.handle("server:testConnection", (_event, raw) => registry.test(raw));
  ipcMain.handle("server:localStart", (_event, raw) =>
    startLocalServer(registry, String(raw ?? "")),
  );
  ipcMain.handle("server:localStop", () => stopLocalServer(registry));
  ipcMain.handle("server:localStatus", () => localServerStatus());
  ipcMain.handle(
    "server:sessionList",
    remoteHandler(registry, ENDPOINTS.session.query),
  );
  ipcMain.handle(
    "server:sessionGet",
    remoteHandler(registry, ENDPOINTS.session.getById),
  );
  ipcMain.handle(
    "server:sessionSend",
    remoteHandler(registry, ENDPOINTS.session.send),
  );
  ipcMain.handle(
    "server:sessionAbort",
    remoteHandler(registry, ENDPOINTS.session.abort),
  );
  ipcMain.handle(
    "server:sessionCreate",
    remoteHandler(registry, ENDPOINTS.session.create),
  );
  ipcMain.handle(
    "server:sessionDelete",
    remoteHandler(registry, ENDPOINTS.session.delete),
  );
  // 审批应答（T17）：approve 透传——4040=已被处理/已失效，渲染层 Banner
  // 内联提示（与移动端同协议）
  ipcMain.handle(
    "server:sessionApprove",
    remoteHandler(registry, ENDPOINTS.session.approve),
  );
  // 会话待审清单（审批消费批 Task 4）：session/status 透传——重启恢复的
  // 挂起审批行（SessionStatusResult；决议走既有 server:sessionApprove）
  ipcMain.handle(
    "server:sessionStatus",
    remoteHandler(registry, ENDPOINTS.session.status),
  );
  // 中断轮恢复（resumeTurn 远程化批 Task 3）：session/resumeTurn 透传
  // ——202 受理，恢复轮 chunk 经事件桥 server:chunk:* 回传（send 先例
  // 同通道）；RESUME_THREAD_LOST 等早期失败经 session.error 事件帧必达
  ipcMain.handle(
    "server:sessionResumeTurn",
    remoteHandler(registry, ENDPOINTS.session.resumeTurn),
  );
  // —— 模型面（会话指定模型配套）：provider 查/存透传——headless 有
  // save 端点（upsert 数组语义，密钥脱敏回显），desktop 被控面 provider
  // 只读（无 save 路由，调用将 404——UI 按 headless 判定隐藏编辑表单） ——
  ipcMain.handle(
    "server:providerQuery",
    remoteHandler(registry, ENDPOINTS.provider.query),
  );
  ipcMain.handle(
    "server:providerSave",
    remoteHandler(registry, ENDPOINTS.provider.save),
  );
  // —— 模型面打磨（FA 批）：删除/测试/上游拉取 + 会话重命名 + 专家列表 ——
  ipcMain.handle(
    "server:providerDelete",
    remoteHandler(registry, ENDPOINTS.provider.delete),
  );
  ipcMain.handle(
    "server:providerTest",
    remoteHandler(registry, ENDPOINTS.provider.test),
  );
  ipcMain.handle(
    "server:providerFetchModels",
    remoteHandler(registry, ENDPOINTS.provider.fetchModels),
  );
  ipcMain.handle(
    "server:sessionUpdate",
    remoteHandler(registry, ENDPOINTS.session.update),
  );
  ipcMain.handle(
    "server:sessionRegenerate",
    remoteHandler(registry, ENDPOINTS.session.regenerate),
  );
  // —— 聊天面板对齐（CU 批）：编辑重发 + 权限模式（get/set 合一） ——
  ipcMain.handle(
    "server:sessionEditResend",
    remoteHandler(registry, ENDPOINTS.session.editAndResend),
  );
  ipcMain.handle(
    "server:sessionAccessMode",
    remoteHandler(registry, ENDPOINTS.session.accessMode),
  );
  // —— P1 尾未读角标：已读推进透传（session/read，与移动端上报同语义） ——
  ipcMain.handle(
    "server:sessionRead",
    remoteHandler(registry, ENDPOINTS.session.read),
  );
  // —— 会话内工具批（A9）：压缩 202 受理 + 润色同步透传（两端被控面
  //  session/compact、session/polish 齐备——修复前缺注册致远程恒走
  //  本地通道） ——
  ipcMain.handle(
    "server:sessionCompact",
    remoteHandler(registry, ENDPOINTS.session.compact),
  );
  ipcMain.handle(
    "server:sessionPolish",
    remoteHandler(registry, ENDPOINTS.session.polish),
  );
  // —— 文件面（FA-T3，spec 2026-10-20）：files 三端点透传 ——
  ipcMain.handle(
    "server:filesList",
    remoteHandler(registry, ENDPOINTS.files.list),
  );
  ipcMain.handle(
    "server:filesRead",
    remoteHandler(registry, ENDPOINTS.files.read),
  );
  ipcMain.handle(
    "server:filesUploadImage",
    remoteHandler(registry, ENDPOINTS.files.uploadImage),
  );
  // —— 对齐批（AL）：上下文用量 + 技能面 ——
  ipcMain.handle(
    "server:sessionUsage",
    remoteHandler(registry, ENDPOINTS.session.usage),
  );
  ipcMain.handle(
    "server:skillsQuery",
    remoteHandler(registry, ENDPOINTS.skills.query),
  );
  ipcMain.handle(
    "server:skillsRead",
    remoteHandler(registry, ENDPOINTS.skills.read),
  );
  ipcMain.handle(
    "server:skillsSetEnabled",
    remoteHandler(registry, ENDPOINTS.skills.setEnabled),
  );
  ipcMain.handle(
    "server:assistantQuery",
    remoteHandler(registry, ENDPOINTS.assistant.query),
  );
  ipcMain.handle(
    "server:workspaceList",
    remoteHandler(registry, ENDPOINTS.workspace.query),
  );
  // —— 工作空间写面透传（2026-11-09 批：face A8 端点已装配，控制端补
  //    接线——远程态「新建空间」可用；bindDirectory 仍按 spec §1.4 留
  //    桌面端本地，无透传）——
  ipcMain.handle(
    "server:workspaceCreate",
    remoteHandler(registry, ENDPOINTS.workspace.create),
  );
  ipcMain.handle(
    "server:workspaceUpdate",
    remoteHandler(registry, ENDPOINTS.workspace.update),
  );
  ipcMain.handle(
    "server:workspaceDelete",
    remoteHandler(registry, ENDPOINTS.workspace.delete),
  );
  // —— 监控读面（P0-1，spec monitoring.md §6）：monitor/stats 透传——
  //  monitor.api 主机路由化（本地 monitor:stats / 远程此通道），两端
  //  被控面均含 monitor capability ——
  ipcMain.handle(
    "server:monitorStats",
    remoteHandler(registry, ENDPOINTS.monitor.stats),
  );
  // —— 编排区遥控（GA-T8）：graph 五端点 + automation 四端点（同款透传） ——
  ipcMain.handle(
    "server:graphQuery",
    remoteHandler(registry, ENDPOINTS.graph.query),
  );
  ipcMain.handle(
    "server:graphSave",
    remoteHandler(registry, ENDPOINTS.graph.save),
  );
  ipcMain.handle(
    "server:graphDelete",
    remoteHandler(registry, ENDPOINTS.graph.delete),
  );
  ipcMain.handle(
    "server:graphRun",
    remoteHandler(registry, ENDPOINTS.graph.run),
  );
  ipcMain.handle(
    "server:graphRunAbort",
    remoteHandler(registry, ENDPOINTS.graph.runAbort),
  );
  // —— 失败 run 断点续跑（A1 批 Task 3）：编排页运行历史「从断点续跑」
  //    按钮的远端通道（graph/runResume 202 受理回新 runId） ——
  ipcMain.handle(
    "server:graphRunResume",
    remoteHandler(registry, ENDPOINTS.graph.runResume),
  );
  // —— 编排页路由化（orchestration 批 2026-11-10）：toggle 直达端点 +
  //   图运行历史两读面（automation/runPage graphId 过滤 + runNodes
  //   节点级行；编排页 GraphApi.runs/runNodes 的远程通道） ——
  ipcMain.handle(
    "server:graphToggle",
    remoteHandler(registry, ENDPOINTS.graph.toggle),
  );
  ipcMain.handle(
    "server:graphRuns",
    remoteHandler(registry, ENDPOINTS.automation.runPage),
  );
  ipcMain.handle(
    "server:graphRunNodes",
    remoteHandler(registry, ENDPOINTS.automation.runNodes),
  );
  ipcMain.handle(
    "server:automationQuery",
    remoteHandler(registry, ENDPOINTS.automation.query),
  );
  ipcMain.handle(
    "server:automationSave",
    remoteHandler(registry, ENDPOINTS.automation.save),
  );
  ipcMain.handle(
    "server:automationDelete",
    remoteHandler(registry, ENDPOINTS.automation.delete),
  );
  ipcMain.handle(
    "server:automationRunNow",
    remoteHandler(registry, ENDPOINTS.automation.runNow),
  );
  // —— 任务启停（P2-4 2026-12-02 补端点）：取代渲染层「拉全量列表→
  //    翻转 enabled→save 全量回传」三跳编舞，graph/toggle 同构 ——
  ipcMain.handle(
    "server:automationToggle",
    remoteHandler(registry, ENDPOINTS.automation.toggle),
  );
  ipcMain.handle(
    "server:automationRunGroups",
    remoteHandler(registry, ENDPOINTS.automation.runGroups),
  );
  ipcMain.handle(
    "server:automationRunById",
    remoteHandler(registry, ENDPOINTS.automation.runById),
  );
  ipcMain.handle(
    "server:automationEnsureRunSession",
    remoteHandler(registry, ENDPOINTS.automation.ensureRunSession),
  );
  // —— 自动化任务页路由化（automation/library 批 2026-11-10）：运行历史
  //   任务口径（taskId+status 过滤；graphRuns 为图口径同端点） ——
  ipcMain.handle(
    "server:automationRuns",
    remoteHandler(registry, ENDPOINTS.automation.runPage),
  );
  // —— 健康度总览原始行集（automation/library 批挂账收口 2026-11-10）：
  //   时区敏感聚合在渲染层 computeStats（core 单源）完成 ——
  ipcMain.handle(
    "server:automationStats",
    remoteHandler(registry, ENDPOINTS.automation.stats),
  );
  // —— 资料库路由化（automation/library 批）：library/* 十七端点同款
  //   透传（结构 CRUD + 收藏/打点 + read/readImage 内容读 + writeContent
  //   内容写；uploadFile 未接——本地盘导入深水门控挂账） ——
  ipcMain.handle(
    "server:libraryList",
    remoteHandler(registry, ENDPOINTS.library.list),
  );
  ipcMain.handle(
    "server:libraryTree",
    remoteHandler(registry, ENDPOINTS.library.tree),
  );
  ipcMain.handle(
    "server:librarySearch",
    remoteHandler(registry, ENDPOINTS.library.search),
  );
  ipcMain.handle(
    "server:libraryListRecent",
    remoteHandler(registry, ENDPOINTS.library.listRecent),
  );
  ipcMain.handle(
    "server:libraryListFavorites",
    remoteHandler(registry, ENDPOINTS.library.listFavorites),
  );
  ipcMain.handle(
    "server:libraryCreateFolder",
    remoteHandler(registry, ENDPOINTS.library.createFolder),
  );
  ipcMain.handle(
    "server:libraryCreateFile",
    remoteHandler(registry, ENDPOINTS.library.createFile),
  );
  ipcMain.handle(
    "server:libraryAddLink",
    remoteHandler(registry, ENDPOINTS.library.addLink),
  );
  ipcMain.handle(
    "server:libraryRename",
    remoteHandler(registry, ENDPOINTS.library.rename),
  );
  ipcMain.handle(
    "server:libraryMove",
    remoteHandler(registry, ENDPOINTS.library.move),
  );
  ipcMain.handle(
    "server:libraryDelete",
    remoteHandler(registry, ENDPOINTS.library.delete),
  );
  ipcMain.handle(
    "server:librarySubtreeCount",
    remoteHandler(registry, ENDPOINTS.library.subtreeCount),
  );
  ipcMain.handle(
    "server:libraryToggleFavorite",
    remoteHandler(registry, ENDPOINTS.library.toggleFavorite),
  );
  ipcMain.handle(
    "server:libraryMarkViewed",
    remoteHandler(registry, ENDPOINTS.library.markViewed),
  );
  ipcMain.handle(
    "server:libraryRead",
    remoteHandler(registry, ENDPOINTS.library.read),
  );
  ipcMain.handle(
    "server:libraryReadImage",
    remoteHandler(registry, ENDPOINTS.library.readImage),
  );
  ipcMain.handle(
    "server:libraryWriteContent",
    remoteHandler(registry, ENDPOINTS.library.writeContent),
  );
  // —— 跨端上传组合（automation/library 批挂账收口 2026-11-10）——
  //   控制端本地文件（选择器/拖拽授权路径）读盘 base64 → 远端
  //   library/uploadFile 逐个入库；paths 过 external-file-gate 授权门
  //   （未授权路径直接拒——与 file:readExternalFile 同口径防任意读），
  //   ≤3MB 对齐 server 上限（超限入 failed 不发往返）；同层重名序号在
  //   server 侧。importFolder（目录树组合）仍门控挂账。
  ipcMain.handle(
    "server:libraryAddFiles",
    async (_event, raw: unknown, connId?: unknown) => {
      const body = (raw ?? {}) as { paths?: unknown; parentId?: unknown };
      const pathsIn = Array.isArray(body.paths) ? body.paths : [];
      const parentId = typeof body.parentId === "number" ? body.parentId : null;
      const targetConnId = typeof connId === "string" && connId ? connId : null;
      const UPLOAD_LIMIT_BYTES = 3 * 1024 * 1024;
      const added: unknown[] = [];
      const failed: Array<{ path: string; reason: string }> = [];
      for (const rawPath of pathsIn) {
        const absPath = typeof rawPath === "string" ? rawPath : "";
        if (!absPath) {
          continue;
        }
        const name = path.basename(absPath);
        try {
          if (!isExternalReadAllowed(absPath)) {
            throw new Error("未授权的文件路径");
          }
          const stat = await fs.promises.stat(absPath);
          if (!stat.isFile()) {
            throw new Error("非普通文件");
          }
          if (stat.size > UPLOAD_LIMIT_BYTES) {
            throw new Error("超过 3MB 上限");
          }
          const buf = await fs.promises.readFile(absPath);
          // registry.request 出原始信封 {status, body}——同渲染层
          // requestRemote 拆封语义（success=false 的业务错入 failed）
          const envelope = (await registry.request(
            targetConnId,
            "POST",
            ENDPOINTS.library.uploadFile,
            {
              name,
              base64: buf.toString("base64"),
              ...(parentId !== null ? { parentId } : {}),
            },
          )) as {
            body?: { success?: boolean; data?: unknown; message?: unknown };
          };
          const wire = envelope?.body;
          if (!wire || wire.success !== true) {
            throw new Error(
              typeof wire?.message === "string" ? wire.message : "上传失败",
            );
          }
          added.push(wire.data);
        } catch (e) {
          failed.push({
            path: absPath,
            reason: e instanceof Error ? e.message : "上传失败",
          });
        }
      }
      return { added, failed };
    },
  );
  // —— 跨端目录导入组合（挂账收口 2026-11-11）：本地 importFolder 同构
  //   （目录名建根 → 递归建层 + 逐文件上传；隐藏文件跳过；单条失败不
  //   阻断批次）——dirPath 来自主进程目录选择器（不经渲染层授权链，与
  //   本地 library:importFolder 同口径）；建层/入库走远端
  //   createFolder/uploadFile，信封拆封同上。
  ipcMain.handle(
    "server:libraryImportFolder",
    async (_event, raw: unknown, connId?: unknown) => {
      const body = (raw ?? {}) as { dirPath?: unknown; parentId?: unknown };
      const dirPath = typeof body.dirPath === "string" ? body.dirPath : "";
      const parentId = typeof body.parentId === "number" ? body.parentId : null;
      const targetConnId = typeof connId === "string" && connId ? connId : null;
      const UPLOAD_LIMIT_BYTES = 3 * 1024 * 1024;
      const request = async (
        endpoint: string,
        payload: object,
      ): Promise<{ id?: number }> => {
        const envelope = (await registry.request(
          targetConnId,
          "POST",
          endpoint,
          payload,
        )) as {
          body?: { success?: boolean; data?: unknown; message?: unknown };
        };
        const wire = envelope?.body;
        if (!wire || wire.success !== true) {
          throw new Error(
            typeof wire?.message === "string" ? wire.message : "请求失败",
          );
        }
        return wire.data as { id?: number };
      };
      /** 递归铺目录内容（镜像本地 importDirContents 语义） */
      const importDir = async (
        dir: string,
        folderId: number,
      ): Promise<{
        added: unknown[];
        failed: Array<{ path: string; reason: string }>;
      }> => {
        const entries = await fs.promises.readdir(dir, {
          withFileTypes: true,
        });
        const result = {
          added: [] as unknown[],
          failed: [] as Array<{ path: string; reason: string }>,
        };
        for (const entry of entries) {
          if (entry.name.startsWith(".")) {
            continue;
          }
          const absPath = path.join(dir, entry.name);
          try {
            if (entry.isDirectory()) {
              const sub = await request(ENDPOINTS.library.createFolder, {
                name: entry.name,
                parentId: folderId,
              });
              const subResult = await importDir(
                absPath,
                typeof sub.id === "number" ? sub.id : folderId,
              );
              result.added.push(...subResult.added);
              result.failed.push(...subResult.failed);
            } else if (entry.isFile()) {
              const stat = await fs.promises.stat(absPath);
              if (stat.size > UPLOAD_LIMIT_BYTES) {
                throw new Error("超过 3MB 上限");
              }
              const buf = await fs.promises.readFile(absPath);
              const row = await request(ENDPOINTS.library.uploadFile, {
                name: entry.name,
                base64: buf.toString("base64"),
                parentId: folderId,
              });
              result.added.push(row);
            }
          } catch (e) {
            result.failed.push({
              path: absPath,
              reason: e instanceof Error ? e.message : "导入失败",
            });
          }
        }
        return result;
      };
      try {
        const stat = await fs.promises.stat(dirPath);
        if (!stat.isDirectory()) {
          throw new Error("源路径不是目录");
        }
      } catch (e) {
        return {
          added: [],
          failed: [
            {
              path: dirPath,
              reason: e instanceof Error ? e.message : "源目录不存在",
            },
          ],
        };
      }
      try {
        const root = await request(ENDPOINTS.library.createFolder, {
          name: path.basename(dirPath),
          parentId,
        });
        return importDir(dirPath, typeof root.id === "number" ? root.id : 0);
      } catch (e) {
        return {
          added: [],
          failed: [
            {
              path: dirPath,
              reason: e instanceof Error ? e.message : "导入失败",
            },
          ],
        };
      }
    },
  );
  // —— webhook 配置遥控（WH 消费端批）：无头端 graph/webhook/* 三端点
  // 同款透传（enable 重开换 token；路径带 graph/ 前缀是 WH 批安全裁定
  // ——管理面不落 /webhook/ 触发面守卫豁免前缀） ——
  ipcMain.handle(
    "server:webhookEnable",
    remoteHandler(registry, ENDPOINTS.webhook.enable),
  );
  ipcMain.handle(
    "server:webhookDisable",
    remoteHandler(registry, ENDPOINTS.webhook.disable),
  );
  ipcMain.handle(
    "server:webhookStatus",
    remoteHandler(registry, ENDPOINTS.webhook.status),
  );
  // —— ui-drive（UD-T2，spec §3.3）：被控桌面端 UI 驱动三端点透传
  // （openSession 配控制端按钮；notify/openRoute 协议端点供外部/调试，
  // spec §6 假设 2 不配 UI——通道面齐备按需调用） ——
  ipcMain.handle(
    "server:uiOpenSession",
    remoteHandler(registry, ENDPOINTS.ui.openSession),
  );
  ipcMain.handle(
    "server:uiNotify",
    remoteHandler(registry, ENDPOINTS.ui.notify),
  );
  ipcMain.handle(
    "server:uiOpenRoute",
    remoteHandler(registry, ENDPOINTS.ui.openRoute),
  );
  // —— 团队通道（一线团队鉴权批 T5，spec §4）：读面 GET 三通道
  //   （info/members/activity——remoteGetHandler query 串）+ 写面 POST
  //   六通道；owner-only 门禁在被控端守卫链（非 owner 403、无 AK 401
  //   直出真实状态码），控制端原样透传不二次判权 ——
  ipcMain.handle(
    "server:teamInfo",
    remoteGetHandler(registry, ENDPOINTS.team.info),
  );
  ipcMain.handle(
    "server:teamMemberList",
    remoteGetHandler(registry, ENDPOINTS.team.members),
  );
  ipcMain.handle(
    "server:teamActivity",
    remoteGetHandler(registry, ENDPOINTS.team.activity),
  );
  ipcMain.handle(
    "server:teamClaimOwner",
    remoteHandler(registry, ENDPOINTS.team.claimOwner),
  );
  ipcMain.handle(
    "server:teamJoin",
    remoteHandler(registry, ENDPOINTS.team.join),
  );
  ipcMain.handle(
    "server:teamInviteCreate",
    remoteHandler(registry, ENDPOINTS.team.invites),
  );
  ipcMain.handle(
    "server:teamInviteRevoke",
    remoteHandler(registry, ENDPOINTS.team.inviteRevoke),
  );
  ipcMain.handle(
    "server:teamMemberRevoke",
    remoteHandler(registry, ENDPOINTS.team.memberRevoke),
  );
  ipcMain.handle(
    "server:teamMemberRename",
    remoteHandler(registry, ENDPOINTS.team.memberRename),
  );
  // —— 中心用例库通道（uitest 四期二线 T4，spec §4）：读面 GET 三通道
  //   （list/get/versions——remoteGetHandler query 串）+ 写面 POST 七通道
  //   （create/update/delete/rollback/lease/leaseHeartbeat/leaseRelease）；
  //   publish 不设直通——发布必经 uitest:casePublishToTeam 编排口（拒发
  //   前置 + 载荷收窄恰五字段 + centralId 回填在主进程，R62/R73）；成员
  //   门禁与乐观锁 409/读面 404 在被控端（TeamStatusFilter 直出真状态码），
  //   控制端原样透传不二次判权 ——
  ipcMain.handle(
    "server:caseLibraryList",
    remoteGetHandler(registry, ENDPOINTS.caseLibrary.list),
  );
  ipcMain.handle(
    "server:caseLibraryGet",
    remoteGetHandler(registry, ENDPOINTS.caseLibrary.get),
  );
  ipcMain.handle(
    "server:caseLibraryVersions",
    remoteGetHandler(registry, ENDPOINTS.caseLibrary.versions),
  );
  ipcMain.handle(
    "server:caseLibraryCreate",
    remoteHandler(registry, ENDPOINTS.caseLibrary.create),
  );
  ipcMain.handle(
    "server:caseLibraryUpdate",
    remoteHandler(registry, ENDPOINTS.caseLibrary.update),
  );
  ipcMain.handle(
    "server:caseLibraryDelete",
    remoteHandler(registry, ENDPOINTS.caseLibrary.delete),
  );
  ipcMain.handle(
    "server:caseLibraryRollback",
    remoteHandler(registry, ENDPOINTS.caseLibrary.rollback),
  );
  ipcMain.handle(
    "server:caseLibraryLease",
    remoteHandler(registry, ENDPOINTS.caseLibrary.lease),
  );
  ipcMain.handle(
    "server:caseLibraryLeaseHeartbeat",
    remoteHandler(registry, ENDPOINTS.caseLibrary.leaseHeartbeat),
  );
  ipcMain.handle(
    "server:caseLibraryLeaseRelease",
    remoteHandler(registry, ENDPOINTS.caseLibrary.leaseRelease),
  );
  // —— 团队凭据 vault 元数据五直通（uitest 四期四线 T3，spec 2026-11-29
  //    §4）：list 读面 GET + rollback/restore/delete/rename 写面 POST 四
  //    通道；**upload/get 为 blob 面服务端点不注册渲染层通道**（R77/R82
  //    ——仅主进程编排 transport 直调：uitest:casePublishToTeam 携带流/
  //    uitest:vaultUploadFromLocal/拉取同步对齐链，明文只在主进程内存）；
  //    软删越权 403/撞名 409/读面 404 在被控端直出真状态码，原样透传 ——
  ipcMain.handle(
    "server:vaultList",
    remoteGetHandler(registry, ENDPOINTS.vault.list),
  );
  ipcMain.handle(
    "server:vaultRollback",
    remoteHandler(registry, ENDPOINTS.vault.rollback),
  );
  ipcMain.handle(
    "server:vaultRestore",
    remoteHandler(registry, ENDPOINTS.vault.restore),
  );
  ipcMain.handle(
    "server:vaultDelete",
    remoteHandler(registry, ENDPOINTS.vault.delete),
  );
  ipcMain.handle(
    "server:vaultRename",
    remoteHandler(registry, ENDPOINTS.vault.rename),
  );
  // —— 团队 uitest-run 九直通（uitest 四期三线 T5，spec 2026-11-29 §4）：
  //    读面 GET 四通道（scheduleList/runList/runGet/runArtifact——query
  //    串化，runArtifact 数据根相对路径白名单 R94）+ 写面 POST 五通道
  //    （scheduleCreate/scheduleDelete/scheduleToggle/scheduleRunNow/
  //    caseRun）；scheduleCreate/caseRun=member、三写面创建者或 owner
  //    （越权 403+forbidden 审计）与坏调度 400 在被控端直出真状态码，
  //    控制端原样透传不二次判权 ——
  ipcMain.handle(
    "server:uitestRunScheduleList",
    remoteGetHandler(registry, ENDPOINTS.uitestRun.scheduleList),
  );
  ipcMain.handle(
    "server:uitestRunScheduleCreate",
    remoteHandler(registry, ENDPOINTS.uitestRun.scheduleCreate),
  );
  ipcMain.handle(
    "server:uitestRunScheduleDelete",
    remoteHandler(registry, ENDPOINTS.uitestRun.scheduleDelete),
  );
  ipcMain.handle(
    "server:uitestRunScheduleToggle",
    remoteHandler(registry, ENDPOINTS.uitestRun.scheduleToggle),
  );
  ipcMain.handle(
    "server:uitestRunScheduleRunNow",
    remoteHandler(registry, ENDPOINTS.uitestRun.scheduleRunNow),
  );
  ipcMain.handle(
    "server:uitestRunCaseRun",
    remoteHandler(registry, ENDPOINTS.uitestRun.caseRun),
  );
  ipcMain.handle(
    "server:uitestRunRunList",
    remoteGetHandler(registry, ENDPOINTS.uitestRun.runList),
  );
  ipcMain.handle(
    "server:uitestRunRunGet",
    remoteGetHandler(registry, ENDPOINTS.uitestRun.runGet),
  );
  ipcMain.handle(
    "server:uitestRunRunArtifact",
    remoteGetHandler(registry, ENDPOINTS.uitestRun.runArtifact),
  );
  // trace 读直通（工程版批 5 EN13）：run 终态 trace.json 读面 GET——固定
  // 文件名零路径参数（runArtifact mime 表仅图片故独立端点）；旧 run 无档
  // {trace:null} 非 404（桌面 uitest:traceRead 同语义）；capability 沿
  // uitestRun 不新开（照 follow 先例），门禁在被控端直出真状态码
  ipcMain.handle(
    "server:uitestRunRunTraceRead",
    remoteGetHandler(registry, ENDPOINTS.uitestRun.runTraceRead),
  );
  // —— 关注两直通（uitest 四期五线 T3，spec 2026-11-30 §3）：followToggle
  //    写面 POST（R106 幂等切换，member 可）+ followList 读面 GET（本人
  //    关注行——UI following 态合并判定数据源）；capability 沿 uitestRun
  //    不新开（R105），门禁在被控端直出真状态码，控制端原样透传 ——
  ipcMain.handle(
    "server:uitestRunFollowToggle",
    remoteHandler(registry, ENDPOINTS.uitestRun.followToggle),
  );
  ipcMain.handle(
    "server:uitestRunFollowList",
    remoteGetHandler(registry, ENDPOINTS.uitestRun.followList),
  );
  // flake 聚合直通（工程版批 6 EN15）：用例列表抖动率读面 POST 带体——
  // centralCaseIds 批量入参（带 body 故 remoteHandler 非 remoteGetHandler，
  // 照 followToggle 带体形）；出参 centralCaseId 键控 + retryCount 附带
  // （TeamLibraryPanel 徽章 tooltip 数据源，Task 6 消费）；capability 沿
  // uitestRun 不新开（照 runTraceRead 先例），门禁在被控端直出真状态码
  ipcMain.handle(
    "server:uitestRunFlakeSummary",
    remoteHandler(registry, ENDPOINTS.uitestRun.flakeSummary),
  );
  // —— Hook 审阅四直通（HK 批 3 Task 7，裁定 R86）：list / recent-runs 读面
  //    GET + approve / reject 写面 POST；四端点在被控端全 owner 专属（成员
  //    403、未知指纹 / 未绑定空间 404 直出真状态码，控制端原样透传）；
  //    openConfig 无直通——无头端没有可打开配置文件的界面 ——
  ipcMain.handle(
    "server:hooksList",
    remoteGetHandler(registry, ENDPOINTS.hooks.list),
  );
  ipcMain.handle(
    "server:hooksApprove",
    remoteHandler(registry, ENDPOINTS.hooks.approve),
  );
  ipcMain.handle(
    "server:hooksReject",
    remoteHandler(registry, ENDPOINTS.hooks.reject),
  );
  ipcMain.handle(
    "server:hooksRecentRuns",
    remoteGetHandler(registry, ENDPOINTS.hooks.recentRuns),
  );
  // —— 团队工作流库六直通（工作流团队共享批，设计 2026-12-28 §5.2）：读面 GET
  //    四通道（list/get/versions/versionGet——query 串化；非粘性：浏览不该切走
  //    应用的活动连接，P-63）+ 写面 POST 两通道（rollback/delete 带乐观锁与
  //    创建者/owner 门禁，粘性——用户动作）；**publish / sync / pull 不设直通**
  //    ——闭包解析 / 密钥闸 / 引用重写 / 镜像列回填都在主进程编排口
  //    （orchestration:graphLibrary* 五通道，graph-team-library-ipc.ts）；
  //    404 / 409 三键 / 403 在被控端直出真状态码，控制端原样透传不二次判权 ——
  ipcMain.handle(
    "server:graphLibraryList",
    remoteGetHandler(registry, ENDPOINTS.graphLibrary.list, {
      sticky: false,
    }),
  );
  ipcMain.handle(
    "server:graphLibraryGet",
    remoteGetHandler(registry, ENDPOINTS.graphLibrary.get, {
      sticky: false,
    }),
  );
  ipcMain.handle(
    "server:graphLibraryVersions",
    remoteGetHandler(registry, ENDPOINTS.graphLibrary.versions, {
      sticky: false,
    }),
  );
  ipcMain.handle(
    "server:graphLibraryVersionGet",
    remoteGetHandler(registry, ENDPOINTS.graphLibrary.versionGet, {
      sticky: false,
    }),
  );
  ipcMain.handle(
    "server:graphLibraryRollback",
    remoteHandler(registry, ENDPOINTS.graphLibrary.rollback),
  );
  ipcMain.handle(
    "server:graphLibraryDelete",
    remoteHandler(registry, ENDPOINTS.graphLibrary.delete),
  );
  // —— 桥审批应答（TB-T2，spec §4.2）：渲染层审批卡 → 主进程收敛挂起审批
  // （命中消费返回 true；未知/已超时返回 false——渲染层示 stale） ——
  ipcMain.handle("server:bridgeDecision", (_event, raw) => {
    const body = (raw ?? {}) as { requestId?: unknown; approved?: unknown };
    return bridgeExecutor.resolveDecision(
      typeof body.requestId === "string" ? body.requestId : "",
      body.approved === true,
    );
  });
}

/** 应用退出收口：拆全部 transport（停重连计时器）+ 停本地无头端 + 销毁桥窗 */
export async function shutdownServerConsole(): Promise<void> {
  serverConnections.closeAll();
  await stopLocalServer(serverConnections);
  destroyBridgeWindow();
}
