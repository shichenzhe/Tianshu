// 被控面路由表（server-face spec §3.1 / T11）：逻辑协议单一分发点，
// HTTP 面（server-face.ts）与 relay 客户端（relay-client.ts）共用同一张表。
// 响应包装与 tianshu-server starter 同构（双仓协议契约）：
// - 成功：{code:"2000", success:true, data, message:"success"}
// - 业务错：HTTP 200 + {code:"4005"|"4040"|"5000", success:false, data:null, message}
//   （控制端查 body.success 勿只看 res.ok——T3/T4 契约注记）
//   错误码表：4005 参数错（ui/openRoute 白名单外/穿越段，UD-T3 上提）；
//   4040 资源不存在或路由未登记；5000 参数畸形/未初始化/内部错误
// path 口径：表内键不带前导斜杠（"session/query"），handleRoute 归一 HTTP
// 侧 "/session/query" 与 relay 帧侧 "session/query" 等价。
//
// P2 追加批（2026-12-02）：~190 个域 handler 拆居 route-handlers/（按域
// 一文件）+ 共享工具拆居 route-utils.ts；本文件留守 ROUTES 注册表
// （键→handler 的单一分发点）+ 公共 API 面 re-export。
import { ENDPOINTS } from "@tianshu/protocol";
import {
  bizError,
  bizErrorFrom,
  type RouteHandler,
  type RouteResult,
} from "./route-utils";
import {
  handleArtifactList,
  handleArtifactRead,
  handleArtifactToggleFavorite,
} from "./route-handlers/artifact";
import {
  handleAssistantDelete,
  handleAssistantDetail,
  handleAssistantExport,
  handleAssistantImport,
  handleAssistantMarketDetail,
  handleAssistantMarketList,
  handleAssistantQuery,
  handleAssistantSave,
} from "./route-handlers/assistant";
import {
  handleAutomationDelete,
  handleAutomationQuery,
  handleAutomationRunNodes,
  handleAutomationRunNow,
  handleAutomationRunPage,
  handleAutomationSave,
  handleGraphQueryReadonly,
} from "./route-handlers/automation";
import {
  handleFilesList,
  handleFilesRead,
  handleFilesUploadImage,
} from "./route-handlers/files";
import {
  handleLibraryAddLink,
  handleLibraryCreateFile,
  handleLibraryCreateFolder,
  handleLibraryDelete,
  handleLibraryId,
  handleLibraryList,
  handleLibraryListFavorites,
  handleLibraryListRecent,
  handleLibraryMove,
  handleLibraryRename,
  handleLibrarySearch,
  handleLibraryTree,
  handleLibraryUploadFile,
  handleLibraryWriteContent,
} from "./route-handlers/library";
import {
  handleMcpDelete,
  handleMcpDetail,
  handleMcpQuery,
  handleMcpReconnect,
  handleMcpSave,
  handleMcpSetEnabled,
  handleMcpStatuses,
} from "./route-handlers/mcp";
import {
  handleBackupCreate,
  handleBackupDelete,
  handleBackupList,
  handleInfo,
  handleMemoryApplyInstruction,
  handleMemoryCompile,
  handleMemoryGet,
  handleMemorySaveConfig,
  handleMemorySaveProfile,
  handleMonitorStats,
} from "./route-handlers/misc";
import {
  handlePermissionListFullGrants,
  handlePermissionListRemembered,
  handlePermissionRevokeAllFull,
  handlePermissionRevokeAllRemembered,
  handlePermissionRevokeRemembered,
} from "./route-handlers/permission";
import {
  handlePlanItemAttachmentCreate,
  handlePlanItemAttachmentDelete,
  handlePlanItemAttachmentList,
  handlePlanItemCreate,
  handlePlanItemDelete,
  handlePlanItemFieldsList,
  handlePlanItemFieldsSave,
  handlePlanItemList,
  handlePlanItemListMine,
  handlePlanItemMove,
  handlePlanItemUpdate,
  handlePlanViewCreate,
  handlePlanViewDelete,
  handlePlanViewList,
  handlePlanViewReorder,
  handlePlanViewUpdate,
  handleProjectCreate,
  handleProjectDelete,
  handleProjectGetDetail,
  handleProjectListMembers,
  handleProjectQuery,
  handleProjectSetBindings,
  handleProjectUpdate,
} from "./route-handlers/project";
import {
  handleProjectAssetCreateFolder,
  handleProjectAssetDelete,
  handleProjectAssetList,
  handleProjectAssetReadImage,
  handleProjectAssetRename,
  handleProjectAssetStorage,
  handleProjectAssetUpload,
} from "./route-handlers/project-asset";
import {
  handleProviderDelete,
  handleProviderFetchModels,
  handleProviderQuery,
  handleProviderSave,
  handleProviderTest,
} from "./route-handlers/provider";
import {
  handleAbort,
  handleAccessMode,
  handleApprove,
  handleCompact,
  handleCreate,
  handleDelete,
  handleEditAndResend,
  handleGetById,
  handleHandoverSummary,
  handlePolish,
  handleQuery,
  handleRegenerate,
  handleSend,
  handleSessionRead,
  handleSessionStatus,
  handleSessionUpdate,
  handleSessionUsage,
} from "./route-handlers/session";
import {
  handleSkillHubCategories,
  handleSkillHubDetail,
  handleSkillHubInstall,
  handleSkillHubList,
  handleSkillHubTop,
} from "./route-handlers/skillhub";
import {
  handleSkillsInstallUpload,
  handleSkillsQuery,
  handleSkillsRead,
  handleSkillsSetEnabled,
  handleSkillsSetScenarios,
  handleSkillsStats,
  handleSkillsUninstall,
} from "./route-handlers/skills";
import {
  handleImage,
  handleUiNotify,
  handleUiOpenRoute,
  handleUiOpenSession,
} from "./route-handlers/ui";
import {
  handleWorkspaceCreate,
  handleWorkspaceDelete,
  handleWorkspaceQuery,
  handleWorkspaceUpdate,
} from "./route-handlers/workspace";

export const ROUTES: Record<string, RouteHandler> = {
  "GET info": handleInfo,
  "POST session/create": handleCreate,
  "POST session/query": handleQuery,
  "POST session/getById": handleGetById,
  "POST session/delete": handleDelete,
  "POST session/update": handleSessionUpdate,
  "POST session/send": handleSend,
  "POST session/regenerate": handleRegenerate,
  "POST session/editAndResend": handleEditAndResend,
  "POST session/accessMode": handleAccessMode,
  "POST session/usage": handleSessionUsage,
  // P1 未读角标批：已读游标单调推进（响应 SessionReadResult）
  "POST session/read": handleSessionRead,
  // A9 会话内工具批（ENDPOINTS 协议常量直引——键漂移即测试红）
  [`POST ${ENDPOINTS.session.compact}`]: handleCompact,
  [`POST ${ENDPOINTS.session.polish}`]: handlePolish,
  // #15 转办批：AI 交接摘要（同步 LLM 调用，控制端放宽超时）
  [`POST ${ENDPOINTS.session.handoverSummary}`]: handleHandoverSummary,
  "POST skills/query": handleSkillsQuery,
  "POST skills/read": handleSkillsRead,
  "POST skills/setEnabled": handleSkillsSetEnabled,
  // A3 技能管理扩 + skillhub 市场四端点（ENDPOINTS 协议常量直引）
  [`POST ${ENDPOINTS.skills.setScenarios}`]: handleSkillsSetScenarios,
  [`POST ${ENDPOINTS.skills.uninstall}`]: handleSkillsUninstall,
  // A3 尾：base64 zip 直装（≤3MB）/ 事件表聚合统计
  [`POST ${ENDPOINTS.skills.installUpload}`]: handleSkillsInstallUpload,
  [`POST ${ENDPOINTS.skills.stats}`]: handleSkillsStats,
  [`POST ${ENDPOINTS.skillhub.list}`]: handleSkillHubList,
  [`POST ${ENDPOINTS.skillhub.top}`]: handleSkillHubTop,
  [`POST ${ENDPOINTS.skillhub.categories}`]: handleSkillHubCategories,
  [`POST ${ENDPOINTS.skillhub.install}`]: handleSkillHubInstall,
  // detail 批：hub 详情透传（正文/统计/作者/安全归一）
  [`POST ${ENDPOINTS.skillhub.detail}`]: handleSkillHubDetail,
  "POST mcp/query": handleMcpQuery,
  "POST mcp/setEnabled": handleMcpSetEnabled,
  // A4 MCP 五端点（ENDPOINTS.mcp 协议常量直引）
  [`POST ${ENDPOINTS.mcp.statuses}`]: handleMcpStatuses,
  [`POST ${ENDPOINTS.mcp.save}`]: handleMcpSave,
  [`POST ${ENDPOINTS.mcp.delete}`]: handleMcpDelete,
  [`POST ${ENDPOINTS.mcp.reconnect}`]: handleMcpReconnect,
  [`POST ${ENDPOINTS.mcp.detail}`]: handleMcpDetail,
  // 移动端 CRUD 批：automation 五端点 + graph/query 只读（ENDPOINTS 直引）；
  // 执行详情批：automation/runNodes 节点详情（桥桌面 GraphRepository 单源）
  [`POST ${ENDPOINTS.automation.query}`]: handleAutomationQuery,
  [`POST ${ENDPOINTS.automation.save}`]: handleAutomationSave,
  [`POST ${ENDPOINTS.automation.delete}`]: handleAutomationDelete,
  [`POST ${ENDPOINTS.automation.runNow}`]: handleAutomationRunNow,
  [`POST ${ENDPOINTS.automation.runPage}`]: handleAutomationRunPage,
  [`POST ${ENDPOINTS.automation.runNodes}`]: handleAutomationRunNodes,
  [`POST ${ENDPOINTS.graph.query}`]: handleGraphQueryReadonly,
  // 记忆进化批：memory 五端点（ENDPOINTS 直引；桌面被控面专属）
  [`POST ${ENDPOINTS.memory.get}`]: handleMemoryGet,
  [`POST ${ENDPOINTS.memory.saveConfig}`]: handleMemorySaveConfig,
  [`POST ${ENDPOINTS.memory.saveProfile}`]: handleMemorySaveProfile,
  [`POST ${ENDPOINTS.memory.applyInstruction}`]: handleMemoryApplyInstruction,
  [`POST ${ENDPOINTS.memory.compile}`]: handleMemoryCompile,
  // 备份面批：backup 三端点（ENDPOINTS 直引；桌面被控面专属）
  [`POST ${ENDPOINTS.backup.list}`]: handleBackupList,
  [`POST ${ENDPOINTS.backup.create}`]: handleBackupCreate,
  [`POST ${ENDPOINTS.backup.delete}`]: handleBackupDelete,
  "POST monitor/stats": handleMonitorStats,
  "POST session/abort": handleAbort,
  "POST session/approve": handleApprove,
  // A2 批 Task 6：待审清单透出（ENDPOINTS 协议常量直引——键漂移即测试红）
  [`POST ${ENDPOINTS.session.status}`]: handleSessionStatus,
  "POST provider/query": handleProviderQuery,
  "POST provider/save": handleProviderSave,
  "POST provider/delete": handleProviderDelete,
  "POST provider/test": handleProviderTest,
  "POST provider/fetchModels": handleProviderFetchModels,
  "POST assistant/query": handleAssistantQuery,
  // A2 专家写面五端点（ENDPOINTS.assistant 协议常量直引——键漂移即测试红）
  [`POST ${ENDPOINTS.assistant.detail}`]: handleAssistantDetail,
  [`POST ${ENDPOINTS.assistant.save}`]: handleAssistantSave,
  [`POST ${ENDPOINTS.assistant.delete}`]: handleAssistantDelete,
  [`POST ${ENDPOINTS.assistant.marketList}`]: handleAssistantMarketList,
  [`POST ${ENDPOINTS.assistant.marketDetail}`]: handleAssistantMarketDetail,
  // A2 尾导入导出（ENDPOINTS 协议常量直引——键漂移即测试红）
  [`POST ${ENDPOINTS.assistant.export}`]: handleAssistantExport,
  [`POST ${ENDPOINTS.assistant.import}`]: handleAssistantImport,
  "POST workspace/query": handleWorkspaceQuery,
  // A8 写面三端点（ENDPOINTS.workspace 协议常量直引——键漂移即测试红；
  // 无 bindDirectory——绑定目录留桌面端，spec §1.4）
  [`POST ${ENDPOINTS.workspace.create}`]: handleWorkspaceCreate,
  [`POST ${ENDPOINTS.workspace.update}`]: handleWorkspaceUpdate,
  [`POST ${ENDPOINTS.workspace.delete}`]: handleWorkspaceDelete,
  // A10 审批记忆五端点（ENDPOINTS.permission 协议常量直引——键漂移即测试红；
  // remembered 面幂等 no-op，full 面全局运行态，spec §1.1）
  [`POST ${ENDPOINTS.permission.listRemembered}`]:
    handlePermissionListRemembered,
  [`POST ${ENDPOINTS.permission.revokeRemembered}`]:
    handlePermissionRevokeRemembered,
  [`POST ${ENDPOINTS.permission.revokeAllRemembered}`]:
    handlePermissionRevokeAllRemembered,
  [`POST ${ENDPOINTS.permission.listFullGrants}`]:
    handlePermissionListFullGrants,
  [`POST ${ENDPOINTS.permission.revokeAllFull}`]: handlePermissionRevokeAllFull,
  "POST files/list": handleFilesList,
  "POST files/read": handleFilesRead,
  "POST files/uploadImage": handleFilesUploadImage,
  // AR 批本地产物三端点（桌面被控面专属——artifact 表只在桌面端）
  [`POST ${ENDPOINTS.artifact.list}`]: handleArtifactList,
  [`POST ${ENDPOINTS.artifact.toggleFavorite}`]: handleArtifactToggleFavorite,
  [`POST ${ENDPOINTS.artifact.read}`]: handleArtifactRead,
  // A5 资料库十八端点（ENDPOINTS.library 协议常量直引——键漂移即测试红；
  // 末段 writeContent/uploadFile 为资料库编辑批内容写面与上传批二进制入库）
  [`POST ${ENDPOINTS.library.list}`]: handleLibraryList,
  [`POST ${ENDPOINTS.library.tree}`]: handleLibraryTree,
  [`POST ${ENDPOINTS.library.search}`]: handleLibrarySearch,
  [`POST ${ENDPOINTS.library.listRecent}`]: handleLibraryListRecent,
  [`POST ${ENDPOINTS.library.listFavorites}`]: handleLibraryListFavorites,
  [`POST ${ENDPOINTS.library.createFolder}`]: handleLibraryCreateFolder,
  [`POST ${ENDPOINTS.library.createFile}`]: handleLibraryCreateFile,
  [`POST ${ENDPOINTS.library.addLink}`]: handleLibraryAddLink,
  [`POST ${ENDPOINTS.library.rename}`]: handleLibraryRename,
  [`POST ${ENDPOINTS.library.move}`]: handleLibraryMove,
  [`POST ${ENDPOINTS.library.delete}`]: handleLibraryDelete,
  [`POST ${ENDPOINTS.library.subtreeCount}`]: (body: unknown) =>
    handleLibraryId(body, (library, userId, id) =>
      library.subtreeCount(userId, id).then((count) => count),
    ),
  [`POST ${ENDPOINTS.library.toggleFavorite}`]: (body: unknown) =>
    handleLibraryId(body, (library, userId, id) =>
      library.toggleFavorite(userId, id),
    ),
  [`POST ${ENDPOINTS.library.markViewed}`]: (body: unknown) =>
    handleLibraryId(body, (library, userId, id) =>
      library.markViewed(userId, id),
    ),
  [`POST ${ENDPOINTS.library.read}`]: (body: unknown) =>
    handleLibraryId(body, (library, userId, id) => library.read(userId, id)),
  [`POST ${ENDPOINTS.library.readImage}`]: (body: unknown) =>
    handleLibraryId(body, (library, userId, id) =>
      library.readImage(userId, id),
    ),
  [`POST ${ENDPOINTS.library.writeContent}`]: handleLibraryWriteContent,
  [`POST ${ENDPOINTS.library.uploadFile}`]: handleLibraryUploadFile,
  // A7 项目域 23 端点（ENDPOINTS.project/planItem/planView/projectAsset 协议
  // 常量直引——键漂移即测试红）
  [`POST ${ENDPOINTS.project.query}`]: handleProjectQuery,
  [`POST ${ENDPOINTS.project.getDetail}`]: handleProjectGetDetail,
  [`POST ${ENDPOINTS.project.create}`]: handleProjectCreate,
  [`POST ${ENDPOINTS.project.update}`]: handleProjectUpdate,
  [`POST ${ENDPOINTS.project.delete}`]: handleProjectDelete,
  [`POST ${ENDPOINTS.project.listMembers}`]: handleProjectListMembers,
  // #2 绑定写面批：能力挂载全量覆盖
  [`POST ${ENDPOINTS.project.setBindings}`]: handleProjectSetBindings,
  [`POST ${ENDPOINTS.planItem.list}`]: handlePlanItemList,
  [`POST ${ENDPOINTS.planItem.listMine}`]: handlePlanItemListMine,
  [`POST ${ENDPOINTS.planItem.create}`]: handlePlanItemCreate,
  [`POST ${ENDPOINTS.planItem.update}`]: handlePlanItemUpdate,
  [`POST ${ENDPOINTS.planItem.delete}`]: handlePlanItemDelete,
  [`POST ${ENDPOINTS.planItem.move}`]: handlePlanItemMove,
  [`POST ${ENDPOINTS.planItem.fieldsList}`]: handlePlanItemFieldsList,
  // #3 字段定义批：全集替换
  [`POST ${ENDPOINTS.planItem.fieldsSave}`]: handlePlanItemFieldsSave,
  [`POST ${ENDPOINTS.planItem.attachmentList}`]: handlePlanItemAttachmentList,
  [`POST ${ENDPOINTS.planItem.attachmentCreate}`]:
    handlePlanItemAttachmentCreate,
  [`POST ${ENDPOINTS.planItem.attachmentDelete}`]:
    handlePlanItemAttachmentDelete,
  [`POST ${ENDPOINTS.planView.list}`]: handlePlanViewList,
  [`POST ${ENDPOINTS.planView.create}`]: handlePlanViewCreate,
  [`POST ${ENDPOINTS.planView.update}`]: handlePlanViewUpdate,
  [`POST ${ENDPOINTS.planView.delete}`]: handlePlanViewDelete,
  [`POST ${ENDPOINTS.planView.reorder}`]: handlePlanViewReorder,
  [`POST ${ENDPOINTS.projectAsset.list}`]: handleProjectAssetList,
  [`POST ${ENDPOINTS.projectAsset.createFolder}`]:
    handleProjectAssetCreateFolder,
  [`POST ${ENDPOINTS.projectAsset.rename}`]: handleProjectAssetRename,
  [`POST ${ENDPOINTS.projectAsset.delete}`]: handleProjectAssetDelete,
  [`POST ${ENDPOINTS.projectAsset.storage}`]: handleProjectAssetStorage,
  [`POST ${ENDPOINTS.projectAsset.readImage}`]: handleProjectAssetReadImage,
  // A7 项目批：base64 单文件上传写面（tap 层 3MB/空内容守卫，
  // ASSET_UPLOAD_INVALID 稳定码信封）
  [`POST ${ENDPOINTS.projectAsset.upload}`]: handleProjectAssetUpload,
  "POST image": handleImage,
  "POST ui/openSession": handleUiOpenSession,
  "POST ui/notify": handleUiNotify,
  "POST ui/openRoute": handleUiOpenRoute,
};

/**
 * 路由分发（HTTP 面与 relay req 帧共用）。
 * @param method GET | POST
 * @param path 逻辑路径（前导斜杠归一；"session/query" 或 "/session/query"）
 * @param body JSON 载荷（GET 传 null）
 */
export async function handleRoute(
  method: "GET" | "POST",
  path: string,
  body: unknown,
): Promise<RouteResult> {
  const handler = ROUTES[`${method} ${path.replace(/^\//, "")}`];
  if (!handler) {
    return bizError("4040", "接口不存在");
  }
  try {
    return await handler(body);
  } catch (error) {
    return bizErrorFrom(error);
  }
}

// —— 拆出符号 re-export（消费方 import 面不变） ——
export {
  handleInfo,
  handleBackupList,
  handleBackupCreate,
  handleBackupDelete,
  handleMemoryGet,
  handleMemorySaveConfig,
  handleMemorySaveProfile,
  handleMemoryApplyInstruction,
  handleMemoryCompile,
  SCENE_LIST,
  handleMonitorStats,
} from "./route-handlers/misc";
export {
  handleAutomationQuery,
  handleAutomationSave,
  handleAutomationDelete,
  handleAutomationRunNow,
  handleAutomationRunPage,
  handleAutomationRunNodes,
  handleGraphQueryReadonly,
} from "./route-handlers/automation";
export {
  handleCreate,
  handleQuery,
  handleGetById,
  handleDelete,
  SEND_ERROR_MESSAGES,
  describeSendError,
  publishSessionUpdated,
  handleSend,
  handleRegenerate,
  handleAbort,
  handleApprove,
  handleSessionStatus,
  handleSessionUpdate,
  handleEditAndResend,
  handleSessionUsage,
  handleCompact,
  handleHandoverSummary,
  handlePolish,
  handleSessionRead,
  handleAccessMode,
} from "./route-handlers/session";
export {
  handleProviderQuery,
  handleProviderSave,
  handleProviderDelete,
  handleProviderTest,
  handleProviderFetchModels,
} from "./route-handlers/provider";
export {
  handleSkillsQuery,
  handleSkillsSetEnabled,
  handleSkillsRead,
  skillsHandler,
  parseSetScenariosPayload,
  handleSkillsSetScenarios,
  handleSkillsUninstall,
  parseInstallUploadPayload,
  handleSkillsInstallUpload,
  handleSkillsStats,
} from "./route-handlers/skills";
export {
  skillhubHandler,
  parseSkillHubListPayload,
  handleSkillHubList,
  handleSkillHubTop,
  handleSkillHubCategories,
  handleSkillHubInstall,
  handleSkillHubDetail,
} from "./route-handlers/skillhub";
export {
  handleAssistantQuery,
  expertHandler,
  handleAssistantDetail,
  parseAssistantSavePayload,
  handleAssistantSave,
  handleAssistantDelete,
  handleAssistantMarketList,
  handleAssistantMarketDetail,
  handleAssistantExport,
  handleAssistantImport,
} from "./route-handlers/assistant";
export {
  handleMcpQuery,
  handleMcpSetEnabled,
  mcpHandler,
  handleMcpStatuses,
  parseMcpSavePayload,
  handleMcpSave,
  handleMcpDelete,
  handleMcpReconnect,
  handleMcpDetail,
} from "./route-handlers/mcp";
export {
  handleWorkspaceQuery,
  workspaceCall,
  parseWorkspaceSavePayload,
  handleWorkspaceCreate,
  handleWorkspaceUpdate,
  handleWorkspaceDelete,
} from "./route-handlers/workspace";
export {
  permissionCall,
  parsePermissionId,
  handlePermissionListRemembered,
  handlePermissionRevokeRemembered,
  handlePermissionRevokeAllRemembered,
  handlePermissionListFullGrants,
  handlePermissionRevokeAllFull,
} from "./route-handlers/permission";
export {
  filesHandler,
  handleFilesList,
  handleFilesRead,
  handleFilesUploadImage,
} from "./route-handlers/files";
export {
  artifactHandler,
  handleArtifactList,
  handleArtifactToggleFavorite,
  handleArtifactRead,
} from "./route-handlers/artifact";
export {
  libraryHandler,
  asName,
  asIdArray,
  asHttpUrl,
  asParentId,
  parseCreatePayload,
  handleLibraryList,
  handleLibraryTree,
  handleLibrarySearch,
  handleLibraryListRecent,
  handleLibraryListFavorites,
  handleLibraryCreateFolder,
  handleLibraryCreateFile,
  handleLibraryAddLink,
  handleLibraryRename,
  handleLibraryMove,
  handleLibraryDelete,
  handleLibraryId,
  handleLibraryWriteContent,
  handleLibraryUploadFile,
} from "./route-handlers/library";
export {
  handleImage,
  findMainWindow,
  focusWindow,
  handleUiOpenSession,
  handleUiNotify,
  isAllowedRoute,
  handleUiOpenRoute,
} from "./route-handlers/ui";
export {
  asTitle,
  InvalidPayloadError,
  optString,
  optNullableString,
  optNullableInt,
  asAssetPath,
  asAssetFilePath,
  setField,
  collectPlanItemFields,
  handleProjectQuery,
  handleProjectGetDetail,
  handleProjectCreate,
  handleProjectUpdate,
  handleProjectDelete,
  handleProjectListMembers,
  handleProjectSetBindings,
  handlePlanItemList,
  handlePlanItemListMine,
  handlePlanItemCreate,
  handlePlanItemUpdate,
  handlePlanItemDelete,
  handlePlanItemMove,
  handlePlanItemFieldsList,
  handlePlanItemFieldsSave,
  handlePlanItemAttachmentList,
  handlePlanItemAttachmentCreate,
  handlePlanItemAttachmentDelete,
  handlePlanViewList,
  handlePlanViewCreate,
  handlePlanViewUpdate,
  handlePlanViewDelete,
  handlePlanViewReorder,
} from "./route-handlers/project";
export {
  handleProjectAssetList,
  handleProjectAssetCreateFolder,
  handleProjectAssetRename,
  handleProjectAssetDelete,
  handleProjectAssetStorage,
  handleProjectAssetReadImage,
  handleProjectAssetUpload,
} from "./route-handlers/project-asset";
