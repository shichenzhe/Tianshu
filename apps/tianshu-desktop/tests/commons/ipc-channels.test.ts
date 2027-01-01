// tests/commons/ipc-channels.test.ts
/** IPC 事件白名单：业务推送通道逐项放行（缺项 = preload 拒听 = 功能静默死亡） */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  IPC_INVOKE_ALLOWLIST,
  IPC_SEND_ALLOWLIST,
  IPC_EVENT_ALLOWLIST,
  IPC_EVENT_PREFIXES,
  isEventAllowed,
  isInvokeAllowed,
  isSendAllowed,
} from "../../electron/commons/ipc-channels";

describe("IPC 事件白名单", () => {
  it("放行 orchestration:node-status（试运行画布节点高亮）", () => {
    expect(isEventAllowed("orchestration:node-status")).toBe(true);
  });

  it("invoke 放行 server:connectionConfirmFingerprint（TOFU 指纹确认仪式，P0-1）", () => {
    expect(IPC_INVOKE_ALLOWLIST).toContain(
      "server:connectionConfirmFingerprint",
    );
    expect(isInvokeAllowed("server:connectionConfirmFingerprint")).toBe(true);
  });

  it("放行 orchestration:graphs-changed 与 automation:tasks-changed", () => {
    expect(isEventAllowed("orchestration:graphs-changed")).toBe(true);
    expect(isEventAllowed("automation:tasks-changed")).toBe(true);
  });

  it("放行 workspace/project/session 三个 changed 推送（repo 写面失效链）", () => {
    // 2026-11-06 修复：批③ workspace:changed/project:changed 漏登白名单
    // 静默失效（渲染层 on 被 preload 拒听，console.error 后返回空退订——
    // 监听从未建立）；session:changed 随同批补登
    expect(isEventAllowed("workspace:changed")).toBe(true);
    expect(isEventAllowed("project:changed")).toBe(true);
    expect(isEventAllowed("session:changed")).toBe(true);
  });

  it("放行动态前缀 chat:stream:<sessionId>，拒绝未知名通道", () => {
    expect(isEventAllowed("chat:stream:42")).toBe(true);
    expect(isEventAllowed("orchestration:unknown-event")).toBe(false);
  });
});

describe("ipc-channels detailPanel 新通道", () => {
  it("invoke 放行 terminal:create 与 workspace:listDir", () => {
    expect(IPC_INVOKE_ALLOWLIST).toContain("terminal:create");
    expect(IPC_INVOKE_ALLOWLIST).toContain("workspace:listDir");
  });

  it("invoke 放行 terminal:probe（挂载探活，pty 已退出时显示退出态）", () => {
    expect(IPC_INVOKE_ALLOWLIST).toContain("terminal:probe");
  });

  it("invoke 放行 terminal:replay（重挂回放缓冲，防切会话空白）", () => {
    expect(IPC_INVOKE_ALLOWLIST).toContain("terminal:replay");
    expect(isInvokeAllowed("terminal:replay")).toBe(true);
  });

  it("send 放行 terminal 写/缩放/关闭", () => {
    for (const ch of ["terminal:write", "terminal:resize", "terminal:kill"]) {
      expect(IPC_SEND_ALLOWLIST).toContain(ch);
    }
  });

  it("事件动态前缀放行 terminal:data: 与 terminal:exit:", () => {
    expect(IPC_EVENT_PREFIXES).toContain("terminal:data:");
    expect(IPC_EVENT_PREFIXES).toContain("terminal:exit:");
    expect(isEventAllowed("terminal:data:abc123")).toBe(true);
    expect(isEventAllowed("terminal:exit:abc123")).toBe(true);
  });
});

describe("ipc-channels web 工具联动通道", () => {
  it("事件放行 detailPanel:openBrowser", () => {
    expect(IPC_EVENT_ALLOWLIST).toContain("detailPanel:openBrowser");
    expect(isEventAllowed("detailPanel:openBrowser")).toBe(true);
  });
});

describe("ipc-channels browser_use 通道", () => {
  it("send 放行 browser:bindSession（渲染层 webview dom-ready 上报会话绑定）", () => {
    expect(IPC_SEND_ALLOWLIST).toContain("browser:bindSession");
  });
});

describe("ipc-changes 通道", () => {
  it("invoke 放行 workspace:gitStatus 与 workspace:gitDiff", () => {
    expect(IPC_INVOKE_ALLOWLIST).toContain("workspace:gitStatus");
    expect(IPC_INVOKE_ALLOWLIST).toContain("workspace:gitDiff");
  });
});

describe("ipc-channels 远程审批通道（T17）", () => {
  it("invoke 放行 server:sessionApprove（远控台审批应答透传）", () => {
    expect(IPC_INVOKE_ALLOWLIST).toContain("server:sessionApprove");
    expect(isInvokeAllowed("server:sessionApprove")).toBe(true);
  });
});

describe("ipc-channels 白名单负向（缺项即拒，防拼写绕过）", () => {
  it("send 未注册的 terminal:* 变体拒绝", () => {
    expect(isSendAllowed("terminal:foo")).toBe(false);
  });

  it("事件动态前缀裸名（无尾 id）拒绝：terminal:data 不等于 terminal:data:<id>", () => {
    expect(isEventAllowed("terminal:data")).toBe(false);
    expect(isEventAllowed("terminal:exit")).toBe(false);
  });

  it("invoke 未注册的 workspace:* 变体拒绝", () => {
    expect(isInvokeAllowed("workspace:nope")).toBe(false);
  });

  it("send 未注册的 workspace:* 拒绝（gitStatus 仅 invoke 通道）", () => {
    expect(isSendAllowed("workspace:gitStatus")).toBe(false);
    expect(IPC_EVENT_ALLOWLIST).not.toContain("terminal:data");
  });
});

describe("ipc-channels 项目域新通道（批8）", () => {
  it("invoke 放行 project:appendMemory（项目记忆回写）", () => {
    expect(IPC_INVOKE_ALLOWLIST).toContain("project:appendMemory");
    expect(isInvokeAllowed("project:appendMemory")).toBe(true);
  });
});

describe("ipc-channels uitest 域通道（T9 装配）", () => {
  const UITEST_INVOKE = [
    "uitest:caseList",
    "uitest:caseCreate",
    "uitest:caseUpdate",
    "uitest:caseDelete",
    "uitest:caseGet",
    "uitest:runCase",
    "uitest:runGet",
    "uitest:screenshotRead",
    // trace 读（工程版批 5 EN13）：run 终态 trace.json 归属读
    "uitest:traceRead",
    // 用例运行统计（DR 批1 Task 7，DR28/DR72）：近 10 次终态 + 运行中用例，
    // 恒两次查询——取代批 6 的抖动率聚合
    "uitest:caseRunStats",
    // 失败步设为视觉基线（三期 Task 6，R29①）
    "uitest:setBaseline",
    // 凭据 vault 三通道（三期 Task 5，R35/R36）
    "uitest:credentialList",
    "uitest:credentialRename",
    "uitest:credentialDelete",
    // 导出 spec（三期 Task 8，R39）；四期二线的中心库编排三通道；四期四线
    // 的上传编排
    "uitest:exportSpec",
    "uitest:casePublishToTeam",
    "uitest:casePullFromTeam",
    "uitest:caseSyncFromTeam",
    "uitest:vaultUploadFromLocal",
    // 录制四通道（第二批 Task 4，R20/R21）
    "uitest:recordStart",
    "uitest:recordStop",
    "uitest:pickStart",
    "uitest:pickCancel",
    // 选取本机文件（PA 批 4b）
    "uitest:pickUploadFiles",
    // 目录与本地字段七通道（DR 批1 Task 4，DR66/DR70）：目录四 + 批量三
    "uitest:folderList",
    "uitest:folderCreate",
    "uitest:folderRename",
    "uitest:folderDelete",
    "uitest:caseSetFolder",
    "uitest:caseSetPriority",
    "uitest:caseSetEnabled",
    // 复制用例（DR 批1 Task 5，DR26）：产物是私有行；uitest:caseCreate 同批
    // 多收可选键 folderId / priority（DR67），通道名不变、不新增
    "uitest:caseDuplicate",
    // 批量运行二通道（DR 批1 Task 8，DR23）：runMany 按顺序逐个重放（同一
    // 时间只许一个手动批量），runManyCancel 停止（跑完手里这个再停）
    "uitest:runMany",
    "uitest:runManyCancel",
    // 跨用例的运行查询（DR 批2 Task 1，DR35/DR36/DR66）：运行记录页的数据源
    // ——行 / 总数 / 分状态计数恒三条查询
    "uitest:runListAll",
    // 清理旧记录（DR 批2 Task 2，DR37）：预览 / 真删两用，dryRun=true 只统计
    "uitest:runPrune",
    // 详情页四通道（DR 批3 Task 5，DR45/DR61–DR64/DR66）：版本历史 / 单版
    // 读取 / 回滚，与已录 HAR 文件清单（注册在 uitest-ipc-case-detail.ts）
    "uitest:caseVersions",
    "uitest:caseVersionGet",
    "uitest:caseRollback",
    "uitest:harList",
    // 概览（DR 批4）：入参 { workspaceId, days }，出参整份概览
    "uitest:overview",
    // 删该用例的 HAR 录制（清欠批 2026-12-28）：入参 (caseId[, fileName])，
    // fileName 缺省清空该用例全部
    "uitest:harDelete",
    // 失败诊断（uitest AI 判定批 3，AJ18）：失败 run 一键「AI 解释」——
    // 判别联合出参（业务拒绝 {ok:false, error} 不抛 IPC 异常）
    "uitest:aiDiagnose",
  ] as const;

  it("invoke 放行 uitest 四十三通道（CRUD 四 + 用例查 + 重放 + 运行查一 + 截图预览 + trace 读（批 5 EN13）+ 用例运行统计（DR 批1 Task 7，取代抖动聚合）+ 设基线 + 凭据三 + 导出 spec + 中心库编排三 + 团队凭据上传 + 录制四 + 上传拾取（PA 批 4b）+ 目录与本地字段七（DR 批1 Task 4）+ 复制用例（DR 批1 Task 5）+ 批量运行二（DR 批1 Task 8）+ 运行记录查询与清理（DR 批2）+ 详情页四（DR 批3）+ 概览（DR 批4）+ HAR 删除（清欠批 2026-12-28）+ 失败诊断（AI 判定批 3，AJ18））", () => {
    // 清单长度与用例名里的计数一致（少登记一项名字就成了空话）
    expect(UITEST_INVOKE).toHaveLength(43);
    for (const ch of UITEST_INVOKE) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(ch);
      expect(isInvokeAllowed(ch)).toBe(true);
    }
    // 反向也钉（DR 批4，P3-40）：白名单里的 uitest invoke 通道恰是这份清单——
    // 多登记、少登记都在这里现形，不再只钉「清单里的都在白名单里」
    const allowlisted = IPC_INVOKE_ALLOWLIST.filter((ch) =>
      ch.startsWith("uitest:"),
    ).sort();
    expect(allowlisted).toEqual([...UITEST_INVOKE].sort());
  });

  it("事件放行 uitest:screencastFrame（观察帧流，preload 拒听非白名单事件）", () => {
    expect(IPC_EVENT_ALLOWLIST).toContain("uitest:screencastFrame");
    expect(isEventAllowed("uitest:screencastFrame")).toBe(true);
  });

  it("事件放行录制三通道（第二批 Task 4：recordStep/recordStatus/pickResult）", () => {
    for (const ch of [
      "uitest:recordStep",
      "uitest:recordStatus",
      "uitest:pickResult",
    ] as const) {
      expect(IPC_EVENT_ALLOWLIST).toContain(ch);
      expect(isEventAllowed(ch)).toBe(true);
    }
  });

  // 批量运行进度（DR 批1 Task 8，DR69）：started / finished / done 三相；
  // 不触发查询失效（runFinished 已覆盖）
  it("事件放行 uitest:batchProgress（DR 批1 Task 8：批量运行进度）", () => {
    expect(IPC_EVENT_ALLOWLIST).toContain("uitest:batchProgress");
    expect(isEventAllowed("uitest:batchProgress")).toBe(true);
  });

  it("事件放行 uitest:stepFinished（DR 批3 Task 4：运行中的逐步结果）", () => {
    expect(IPC_EVENT_ALLOWLIST).toContain("uitest:stepFinished");
    expect(isEventAllowed("uitest:stepFinished")).toBe(true);
  });

  // 复核完成广播（uitest AI 判定批 2，AJ15/AJ16）：视觉复核异步落列后推送
  // （payload {runId, caseId}），渲染层订阅失效那一次运行的详情键
  it("事件放行 uitest:reviewUpdated（uitest AI 判定批 2：复核完成广播）", () => {
    expect(IPC_EVENT_ALLOWLIST).toContain("uitest:reviewUpdated");
    expect(isEventAllowed("uitest:reviewUpdated")).toBe(true);
    // 拼写变体拒绝（防拼写绕过）
    expect(isEventAllowed("uitest:reviewUpdatedX")).toBe(false);
  });

  it("invoke 拒绝未注册的 uitest:* 变体（防拼写绕过）", () => {
    expect(isInvokeAllowed("uitest:nope")).toBe(false);
    expect(isInvokeAllowed("uitest:runDelete")).toBe(false);
  });
});

describe("ipc-channels Hook 域通道（HK 批）", () => {
  it("invoke 放行 hooks:* 五通道；事件放行 hooks:pending / hooks:systemMessage", () => {
    for (const channel of [
      "hooks:list",
      "hooks:approve",
      "hooks:reject",
      "hooks:recentRuns",
      "hooks:openConfig",
    ]) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
      expect(isInvokeAllowed(channel)).toBe(true);
    }
    expect(IPC_EVENT_ALLOWLIST).toContain("hooks:pending");
    expect(IPC_EVENT_ALLOWLIST).toContain("hooks:systemMessage");
    expect(isEventAllowed("hooks:pending")).toBe(true);
  });

  it("invoke 放行 server:hooks* 四直通（HK 批 3 远程态）；openConfig 无远程通道", () => {
    for (const channel of [
      "server:hooksList",
      "server:hooksApprove",
      "server:hooksReject",
      "server:hooksRecentRuns",
    ]) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
      expect(isInvokeAllowed(channel)).toBe(true);
    }
    expect(isInvokeAllowed("server:hooksOpenConfig")).toBe(false);
  });
});

describe("ipc-channels 工作流团队共享通道（graphLibrary 批）", () => {
  it("invoke 放行编排口五通道（发布 / 确认发布 / 拉取 / 同步 / 状态）；拼写变体拒绝", () => {
    for (const channel of [
      "orchestration:graphLibraryPublish",
      "orchestration:graphLibraryConfirmPublish",
      "orchestration:graphLibraryPull",
      "orchestration:graphLibrarySync",
      "orchestration:graphLibraryStatus",
    ]) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
      expect(isInvokeAllowed(channel)).toBe(true);
    }
    expect(isInvokeAllowed("orchestration:graphLibraryPulls")).toBe(false);
  });

  it("invoke 放行 server:graphLibrary* 六直通（读面 GET 四 + 写面 POST 两）；publish / sync / pull 无 server: 直通（必经主进程编排口）", () => {
    for (const channel of [
      "server:graphLibraryList",
      "server:graphLibraryGet",
      "server:graphLibraryVersions",
      "server:graphLibraryVersionGet",
      "server:graphLibraryRollback",
      "server:graphLibraryDelete",
    ]) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
      expect(isInvokeAllowed(channel)).toBe(true);
    }
    // 反向也钉：白名单里的 server:graphLibrary* 恰是这六条
    const allowlisted = IPC_INVOKE_ALLOWLIST.filter((ch) =>
      ch.startsWith("server:graphLibrary"),
    ).sort();
    expect(allowlisted).toEqual([
      "server:graphLibraryDelete",
      "server:graphLibraryGet",
      "server:graphLibraryList",
      "server:graphLibraryRollback",
      "server:graphLibraryVersionGet",
      "server:graphLibraryVersions",
    ]);
    for (const channel of [
      "server:graphLibraryPublish",
      "server:graphLibrarySync",
      "server:graphLibraryPull",
    ]) {
      expect(isInvokeAllowed(channel)).toBe(false);
    }
  });
});

describe("ipc-channels 记录保留期通道（RM 批）", () => {
  it("invoke 放行 settings:getTranscriptRetention / setTranscriptRetention；拼写变体拒绝", () => {
    for (const channel of [
      "settings:getTranscriptRetention",
      "settings:setTranscriptRetention",
    ]) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
      expect(isInvokeAllowed(channel)).toBe(true);
    }
    expect(isInvokeAllowed("settings:getTranscriptRetentions")).toBe(false);
  });
});

describe("ipc-channels uitest AI 判定总闸通道（uitest-llm-judgment 批 1，AJ4）", () => {
  it("invoke 放行 settings:getUitestAiJudgment / setUitestAiJudgment；拼写变体拒绝", () => {
    expect(isInvokeAllowed("settings:getUitestAiJudgment")).toBe(true);
    expect(isInvokeAllowed("settings:setUitestAiJudgment")).toBe(true);
    expect(isInvokeAllowed("settings:getUitestAiJudgments")).toBe(false);
  });
});

describe("ipc-channels 记忆文件通道（MF，RM 批）", () => {
  it("invoke 放行 personalization:memoryFile* 三通道；拼写变体拒绝", () => {
    for (const channel of [
      "personalization:memoryFileInfo",
      "personalization:openMemoryFile",
      "personalization:revealMemoryFile",
    ]) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
      expect(isInvokeAllowed(channel)).toBe(true);
    }
    expect(isInvokeAllowed("personalization:openMemoryFiles")).toBe(false);
  });
});

/** 某个目录下的 .ts 源文件（不含测试文件，跳过生成的 Prisma 客户端） */
function sourceFilesUnder(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "generated") {
          walk(full);
        }
      } else if (/\.ts$/.test(entry.name) && !/\.test\./.test(entry.name)) {
        files.push(full);
      }
    }
  };
  walk(root);
  return files;
}

/** 主进程源码里用字面量登记的 invoke 通道 → 登记所在的文件（相对 electron/） */
function registeredInvokeChannels(): Map<string, string> {
  const root = path.resolve(import.meta.dirname, "../../electron");
  const registered = new Map<string, string>();
  const pattern =
    /\b(?:ipcMain\.handle|handleUser|ipcMain\.handleOnce)\s*(?:<[^>]*>)?\s*\(\s*["'`]([^"'`]+)["'`]/g;
  for (const file of sourceFilesUnder(root)) {
    for (const match of readFileSync(file, "utf8").matchAll(pattern)) {
      if (!registered.has(match[1])) {
        registered.set(
          match[1],
          path.relative(root, file).split(path.sep).join("/"),
        );
      }
    }
  }
  return registered;
}

/** 扫描器看不见的一类登记：通道名经常量传入（handleUser(SOME_CONST, …)），正则只认
 *  字面量。主进程现有两处——commons/window.service.ts 的 TOGGLE_FULL_SCREEN_CHANNEL，
 *  与 domains/ai/file-window/file-window.service.ts 的 FILE_WINDOW_IPC（只列其中作
 *  invoke 登记的九个；deliver / closeRequest / navigate 走 webContents.send，归 EVENT
 *  白名单）。值逐字抄自两处常量的定义。**清单靠人维护**：新增常量登记、或常量改值
 *  时在此同步——漏了这里，下面那条「字面量登记都在白名单里」恒绿而功能静默死亡 */
const NON_LITERAL_INVOKE_CHANNELS = [
  // commons/window.service.ts：TOGGLE_FULL_SCREEN_CHANNEL
  "window:toggleFullScreen",
  // domains/ai/file-window/file-window.service.ts：FILE_WINDOW_IPC（作 invoke 登记的九个）
  "fileWindow:open",
  "fileWindow:setSessionState",
  "fileWindow:getSessionState",
  "fileWindow:close-ready",
  "fileWindow:confirmClose",
  "fileWindow:cancelClose",
  "fileWindow:pickFile",
  "fileWindow:focusMain",
  "fileWindow:openRoute",
] as const;

describe("IPC invoke 通道白名单守卫（工作流列表第 2 批）", () => {
  it("续跑通道放行：此前的「从断点续跑」「通过 / 拒绝」在真应用里一定失败", () => {
    expect(isInvokeAllowed("orchestration:resumeRun")).toBe(true);
  });

  it("输入预设的两个通道放行（工作流列表第 3 批）", () => {
    expect(isInvokeAllowed("orchestration:runPresetsGet")).toBe(true);
    expect(isInvokeAllowed("orchestration:runPresetsSave")).toBe(true);
  });

  it("版本历史的三个通道放行（工作流版本历史批）", () => {
    for (const channel of [
      "orchestration:graphVersions",
      "orchestration:graphVersionGet",
      "orchestration:graphVersionRollback",
    ]) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(channel);
      expect(isInvokeAllowed(channel)).toBe(true);
    }
  });

  it("主进程里用字面量登记的 invoke 通道都在白名单里（缺项 = preload 拒绝 = 功能静默死亡）", () => {
    const registered = registeredInvokeChannels();
    const missing = [...registered.keys()]
      .filter((channel) => !isInvokeAllowed(channel))
      .sort()
      .map((channel) => `${channel} @ ${registered.get(channel)}`);
    expect(missing).toEqual([]);
  });

  it("扫描器自检：跨行形态的登记也扫得到（orchestration:resumeRun @ graph.repo.ts）", () => {
    // 上面那条守卫拿 registeredInvokeChannels() 的结果去比。它的正则若悄悄失配
    //（比如吞不下「handleUser( 换行 再写通道名」），它拿空集去比、恒绿——
    // 钉一个已知的跨行登记在扫描结果里，失配就在这里点名
    const where = registeredInvokeChannels().get("orchestration:resumeRun");
    expect(where).toBeDefined();
    expect(where?.endsWith("domains/ai/orchestration/graph.repo.ts")).toBe(
      true,
    );
  });

  it("非字面量登记的 invoke 通道在白名单里（扫描器看不见这一类，清单靠人维护）", () => {
    for (const channel of NON_LITERAL_INVOKE_CHANNELS) {
      expect(isInvokeAllowed(channel), channel).toBe(true);
    }
  });
});
