export { Agent, AgentEvents, ForkAgent, DEFAULT_AGENT_LOCALE, normalizeAgentLocale } from "./agent";
export type {
  AfterToolCallParams,
  BeforeToolCallParams,
  BeforeToolCallResult,
  ToolCallDecision,
  ToolCallOutcome,
  TurnSummaryResult,
} from "./hooks";
export type { AgentMode, AgentOptions, AgentHooks, RequestAIOptions, RequestAICommonOptions, MessageRequestAIOptions, DisplayModelRequestAIOptions, FormatUserMessageParams, MaskOptions, HandoffOptions, ForkOptions, ForkAgentOptions, CompactRecord, FormatUserMessageResult, ToolExecutionParams, ToolExecutor } from "./agent";
export type { RequestAsStreamFn, RequestAsStreamParams, RequestAsStreamEmits, ToolDescriptor, ToolCallSpec, ToolCallStreamDelta } from "./types/request";
export { computeHandoffTurnIds } from "./handoff";

export { ChipRegistry, fileChipDef, FILE_CHIP_TYPE } from "./chip";
export type { ChatChipDef, ChatChipFormatContext, ChatChipInstance, FileChipData } from "./chip";

export type { AgentEventMap, SubAgentCreatedInfo } from "./events";
export type { Message, History, HistoryPersistMode, Tool, TurnErrorCode, TurnRecord, SubAgentTurnRecord, AgentEffect, TurnSender, ToolCallRecord, ToolResult, VersionFile, VersionRecord, BoundHistory, Attachment, IterationTrace, AttachmentContextItem, AttachmentContext, AttachmentContextEntry } from "./types";
export { ToolValidationError, bindHistory } from "./types";

export { AGENT_INTERNAL_FILE_EXCLUDE, getAgentInternalFileExclude, CodeAgent, isFileExcluded, DEFAULT_CONFIG_DIR_NAME, getConfigDirPath, getPlanDir, getSkillsDir, getSkillDir, getAgentMdPath, getConfigDirNameFromAgent, getConfigDirPattern, normalizeConfigDirName, parseMbsTemplateRecord } from "./code-agent";
export type { BashToolOptions, CodeAgentBuiltinToolName, CodeAgentOptions, CodeAgentPlugin, CodeAgentPluginFactory, CodeAgentPluginInput, CodeAgentPromptOptions, FileExclude, GetFilesOptions, Sandbox, SkillActivation, SkillFile, SkillMeta, PromptTemplateFile, MbsTemplateRecord, UnifiedFile } from "./code-agent";
export {
  createAgentSandboxFromV1,
  createAgentSandboxRuntime,
  createFileSystemFindCommandProxy,
  createFileSystemGrepCommandProxy,
  createFileSystemGlobCommandProxy,
  createMvCommandProxy,
  createCpCommandProxy,
  createRmCommandProxy,
  createRenameCommandProxy,
  createTouchCommandProxy,
  createSedCommandProxy,
  createHeadCommandProxy,
  createLsCommandProxy,
  DEFAULT_BASH_ALLOWED_COMMANDS,
  isAgentSandbox,
} from "./agent-sandbox";
export type {
  AgentSandbox,
  AgentSandboxCommandNext,
  AgentSandboxCommandExecutionOptions,
  AgentSandboxCommandErrorCode,
  AgentSandboxCommandError,
  AgentSandboxCommandProxy,
  AgentSandboxCommandRequest,
  AgentSandboxCommandResult,
  AgentSandboxCommandTransport,
  AgentSandboxCommands,
  AgentSandboxFile,
  AgentSandboxFileEntry,
  AgentSandboxListOptions,
  AgentSandboxFindInput,
  AgentSandboxFindResult,
  AgentSandboxFiles,
  AgentSandboxGrepInput,
  AgentSandboxGrepMatch,
  AgentSandboxGrepResult,
  CreateAgentSandboxFromV1Options,
  SandboxV1,
} from "./agent-sandbox";
export { IDBSandbox } from "./code-agent/idb-sandbox";
export type { IDBSandboxFileRecord, IDBSandboxOptions, IDBSandboxState } from "./code-agent/idb-sandbox";
export { READ_TOOL_NAME, WRITE_TOOL_NAME, MULTI_WRITE_TOOL_NAME, EDIT_TOOL_NAME, MULTI_EDIT_TOOL_NAME, DELETE_TOOL_NAME, GREP_TOOL_NAME, GLOB_TOOL_NAME, USE_SKILL_TOOL_NAME, BASH_TOOL_NAME, HISTORY_READ_TOOL_NAME, INIT_PROJECT_TOOL_NAME, createHistoryReadTool, createInitProjectTool } from "./code-agent/tools";
export type { HistoryReadFilter, HistoryReadMatch, HistoryReadOutputLevel, HistoryReadParams, HistoryReadRecord, HistoryReadRole, HistoryReadTurnRange } from "./code-agent/tools";
export {
  SWITCH_MODE_TOOL_NAME,
  getAvailableAgentModes,
  getAgentModeMetadata,
  AgentModeEnum,
  type AgentModeMetadata,
} from "./mode-manager";
export { kv } from "./kv";

export { IDBHistory } from "./history/idb-history";
export { HTTPHistory } from "./history/http-history";
export { SessionHTTPHistory } from "./history/session-http-history";
export { MergedHistory } from "./history/merged-history";
export { HistoryManager } from "./history/manager";
export { getTurnsManager } from "./history/turns";
export type { HistoryManagerSnapshot, HistoryStatus } from "./history/manager";

export { createSubAgentTool, CALL_SUB_AGENT_TOOL_NAME, collectSubAgentTurns, startBackgroundSubAgent, applyChildAgentEvent, readLegacySubAgentData } from "./sub-agent";
export type { SubAgentConfig, SubAgentMetadata, BackgroundSubAgentRequest, BackgroundSubAgentInfo, BackgroundSubAgentResult } from "./sub-agent";

export { createRequestTimeoutStrategy, createEmptyResponseStrategy } from "./retry";
export type { RetryOptions, RequestAttemptStrategy } from "./retry";
export { AbortError, isAbortError } from "./errors";
export { createToolUIChannel } from "./tool-ui";
export type { ToolUIChannel } from "./tool-ui";

// ─── Tools 公共工具集 ──────────────────────────────────────────────────────────
//
// 独立于 CodeAgent 的通用工具集，在创建 Agent 时通过 tools 数组传入：
//
//   import { Tools } from "@mybricks/plugin-ai/agent";
//
//   new CodeAgent({
//     tools: [Tools.createWebFetch({ headers: { Authorization: "Bearer xxx" } })],
//     // ...
//   });
//
import { createWebFetchTool } from "./tools/web-fetch";
import { createAskQuestionsTool } from "./tools/ask-questions";
export type { WebFetchConfig } from "./tools/web-fetch";
export { WEB_FETCH_TOOL_NAME } from "./tools/web-fetch";
export type { AskQuestionsParams, AskQuestionsQuestion, AskQuestionsOption, AskQuestionsAnswers } from "./tools/ask-questions";
export { ASK_QUESTIONS_TOOL_NAME } from "./tools/ask-questions";
import { createBeautifyConfirmTool } from "./tools/beautify-confirm";
import { createBeautifyChangeTool } from "./tools/beautify-change";
export {
  BEAUTIFY_CONFIRM_TOOL_NAME,
  BEAUTIFY_CONFIRM_MESSAGE,
  BEAUTIFY_CANCEL_MESSAGE,
} from "./tools/beautify-confirm";
export type { BeautifyConfirmCallbacks } from "./tools/beautify-confirm";
export { BEAUTIFY_CHANGE_TOOL_NAME } from "./tools/beautify-change";
export type { BeautifyChangeCallbacks } from "./tools/beautify-change";

export const Tools = {
  /**
   * 创建 web_fetch 工具。
   *
   * 允许 LLM 通过 HTTP GET 请求获取网页内容，
   * 支持 text / markdown / html 三种返回格式，可配置超时、大小限制和自定义 headers。
   *
   * @param config 可选配置
   * @returns 符合 Tool 接口的工具对象，通过 Agent 构造器的 tools 数组传入
   *
   * @example
   * ```ts
   * new CodeAgent({
   *   tools: [Tools.createWebFetch()],
   * });
   * ```
   */
  createWebFetch: createWebFetchTool,
  /**
   * 创建一个等待工具卡片 UI 回答的问答工具。
   * Agent 会自动维护运行期通信通道；调用方只需自行提供 renderer。
   */
  createAskQuestions: createAskQuestionsTool,
  /** 需求确认卡片与需求变化通知；需宿主按需传入，不默认注册。 */
  createBeautifyConfirm: createBeautifyConfirmTool,
  createBeautifyChange: createBeautifyChangeTool,
} as const;
