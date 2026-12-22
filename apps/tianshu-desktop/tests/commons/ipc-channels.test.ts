// tests/commons/ipc-channels.test.ts
/** IPC 事件白名单：业务推送通道逐项放行（缺项 = preload 拒听 = 功能静默死亡） */
import { describe, expect, it } from "vitest";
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
    "uitest:runList",
    "uitest:runGet",
    "uitest:screenshotRead",
    // trace 读（工程版批 5 EN13）：run 终态 trace.json 归属读
    "uitest:traceRead",
    // 抖动率聚合（工程版批 6 EN15）：用例列表 flaky 徽标数据源
    "uitest:flakeSummary",
    // 凭据 vault 三通道（三期 Task 5，R35/R36）
    "uitest:credentialList",
    "uitest:credentialRename",
    "uitest:credentialDelete",
    // 录制四通道（第二批 Task 4，R20/R21）
    "uitest:recordStart",
    "uitest:recordStop",
    "uitest:pickStart",
    "uitest:pickCancel",
  ] as const;

  it("invoke 放行 uitest 十八通道（CRUD 四 + 用例查 + 重放 + 运行查二 + 截图预览 + trace 读（批 5 EN13）+ 抖动聚合（批 6 EN15）+ 凭据三 + 录制四）", () => {
    for (const ch of UITEST_INVOKE) {
      expect(IPC_INVOKE_ALLOWLIST).toContain(ch);
      expect(isInvokeAllowed(ch)).toBe(true);
    }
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
