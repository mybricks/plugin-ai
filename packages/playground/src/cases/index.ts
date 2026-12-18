import type { TestCase, Priority } from "./types";
import {
  networkErrorCase,
  requestBusinessErrorMessageCase,
  networkErrorDelayedCase,
  networkErrorAfterStreamCase,
  networkErrorAfterToolCallNoHistoryCase,
  toolCallArgsMidErrorCase,
  emptyResponseRetryCase,
  requestIdleTimeoutRetryCase,
  requestIdleTimeoutExhaustedCase,
  networkErrorRetrySuccessCase,
  networkErrorMultiRetrySuccessCase,
  networkErrorRetryExhaustedCase,
  networkErrorStreamInterruptRetryCase,
  networkErrorBeforeToolRetryCase,
  networkErrorLongRetryCase,
} from "./network-error";
import { retrySwitchModelCase } from "./retry-switch-model";
import {
  toolSuccessCase,
  toolWriteCase,
  toolMultiWriteCase,
  toolReadThenWriteCase,
  toolNotFoundCase,
  toolWriteUnicodeEscapeCase,
  toolWriteUnicodeMidStreamCase,
  toolArgsJsonParseErrorCase,
  toolWriteLongFilenameCase,
} from "./tool-error";
import {
  toolDeleteCase,
  toolDeletePartialPermissionCase,
} from "./delete";
import {
  customSlowToolCase,
  customToolOutputLimitExceededCase,
  customToolOutputLimitPassCase,
  customToolRendererErrorBoundaryCase,
  customToolValidationErrorThenSlowStreamCase,
} from "./custom-tool";
import { askQuestionsCase } from "./ask-questions";
import { askQuestionsInputCase } from "./ask-questions-input";
import { askQuestionsDelayedBrowserTaskCase } from "./ask-questions-delayed-browser-task";
import { askQuestionsQueueCase } from "./ask-questions-queue";
import { senderQueueCase } from "./sender-queue";
import { taskVerifySenderBlockCase } from "./task-verify-sender-block";
import { taskVerifyHandoffNoCriteriaCase } from "./task-verify-handoff-no-criteria";
import {
  maskByTurnsCase,
  maskByAgeCase,
  maskToolHistoryCase,
} from "./mask";
import {
  multiTurnNormalCase,
  multiTurnMidErrorCase,
  multiTurnWithHistoryCase,
  thinkingCase,
} from "./multi-turn";
import {
  doomLoopCase,
  doomLoopThreshold5Case,
  abortCase,
  abortThenNextTurnAwarenessCase,
  retrySuccessCase,
  maxStepsCase,
} from "./edge-cases";
import { interruptedTurnRetryCase } from "./interrupted-retry";
import { abortGrepCase, abortMoveCase, abortSyncChildStartupCase } from "./tool-cancellation";
import {
  compactTriggerCase,
  compactWithToolsCase,
  compactHandoffCase,
  compactWarmupByUsageCase,
  compactFirstTurnUsageNoCompactCase,
  compactErrorCase,
  compactEmptyResponseCase,
  compactNoContentCase,
  compactInfiniteCase,
  compactRetrySuccessErrorCase,
  compactRetrySuccessTagCase,
  compactThresholdSuccessCase,
  compactOversizedMaskCase,
  compactOversizedHandoffCase,
  compactOversizedTrimCase,
  compactOversizedFailureCase,
  compactMidTurnErrorRetryCase,
} from "./compact";
import { markdownRichCase, userMessageWithLinksCase, userMessageWithTenImagesCase, oversizedUserMessageWithTenImagesCase, assistantMessageWithMarkdownImageCase, streamingMarkdownCase, toolThenEmptyContentCase, assistantMessageWithLinksCase, assistantMessageLinkOpenCase } from "./ui-render";
import { toolCallGroupingCase } from "./tool-call-grouping";
import { renderEmptyAboveCase } from "./ui-render-empty-above";
import { selectorRenderInTopCase } from "./ui-selector-render-in-top";
import { multiEditSameFileCase, multiEditPartialSuccessCase } from "./multi-edit";
import { editDoomLoopCase, editNoDoomLoopCase } from "./edit-doom-loop";
import { editFewLinesCase } from "./edit-few-lines";
import { summaryBasicCase, summaryEmptyResponseCase, suggestionsDisplayCase } from "./summary";
import {
  webFetchBasicCase,
  webFetchFormatCase,
  webFetchImageCase,
  webFetchValidationCase,
  webFetchHttpErrorCase,
} from "./web-fetch";
import { settingCase } from "./setting";
import { modelSwitchCase } from "./model-switch";
import { requestAIButtonsCase } from "./request-ai-buttons";
import { disabledModesPlanCase } from "./disabled-modes";
import { slashModeCase } from "./slash-mode";
import { planWriteGeneratedFileCase } from "./plan-write-file";
import { toolContractCase } from "./tool-contract";
import {
  grepDefaultFilesCase,
  grepCommandsCase,
  grepContentGlobCase,
  grepCountPaginationCase,
  grepNoMatchCase,
  grepValidationCase,
} from "./grep-search";
import { skillUseThenContinueCase } from "./skill";
import { promptTemplateMbsCase } from "./prompt-template";
import {
  initProjectSubAgentErrorCase,
  initProjectSubAgentImmediateErrorCase,
  initProjectMissingClosingFenceCase,
  initProjectPartialUpdateFailureCase,
  initProjectSubAgentLengthContinueCase,
  initProjectThirdCallWarnLargeCase,
  initProjectIgnoreOutOfScopeFilesCase,
  initProjectSlowAbortCase,
} from "./init-project-error";
import { chatPanelSkinHistoryCase, chatPanelDefaultSkinCase, chatPanelSkinEmptyCase } from "./chat-panel-skin";
import { historyCollapseRestoreCase, historyCollapseGrowingCase, historyCollapseCustomMaxItersCase } from "./ui-history-collapse";
import {
  userMessageShortCase,
  userMessageLongCase,
  userMessageVeryLongCase,
  userMessageMixedCase,
} from "./ui-user-message-collapse";
import { historySlowLoadCase, historyLoadErrorCase, historyLazyLoadCase, historyLazyLoadFallbackCase, historyLazyLoadSlowCase } from "./history-load";
import {
  fileUploadInlineCase,
  fileUploadMhtmlCase,
  fileUploadReferenceCase,
  fileUploadProcessorReferenceCase,
  fileUploadProcessorContentCase,
  fileUploadSlowProcessorCase,
} from "./file-upload";
import { mentionCustomCase, referMentionCase } from "./mention";
import { longChipCase } from "./long-chip";
import { renderAttachmentSuffixCase } from "./attachment-suffix";
import { renderFocusCase } from "./render-focus";
import { clientConnectIndicatorCase } from "./client-connect-indicator";
import { clientConnectToolbarCase } from "./client-connect-toolbar";
import { customActionBarCase } from "./action-bar";
import { streamingRenderPerformanceCase } from "./render-performance";
import { agentRuntimeSwitchCase } from "./agent-runtime";
import {
  bashMvRenameCase,
  bashMvToDirectoryCase,
  bashMvRecursiveCase,
  bashMvRenameDirectoryCase,
  bashCpCase,
  bashCpGlobCase,
  bashCpRecursiveCase,
  bashCpRecursiveExistingDirCase,
  bashCpRecursiveMultiSourceCase,
  bashRmSingleCase,
  bashRmRecursiveCase,
  bashRmGlobCase,
  bashRenameCase,
  bashRenameComponentCase,
  bashMkdirCase,
  bashTouchCase,
  bashLsCase,
  bashLsNoArgCase,
  bashLsDirectoryFlagCase,
  bashLsTimeFlagCase,
  bashLsRecursiveCase,
  bashLsNotFoundCase,
  bashSedImportCase,
  bashSedMultiExpressionCase,
  bashSedMultiGlobCase,
  bashRefactorSequenceCase,
  bashMvNotFoundCase,
  bashUnsupportedCommandCase,
} from "./bash";

export type { TestCase, Priority } from "./types";

export const ALL_CASES: TestCase[] = [
  // ─── P0 核心场景 ───────────────────────────────
  networkErrorCase,
  networkErrorAfterStreamCase,
  networkErrorAfterToolCallNoHistoryCase,
  compactMidTurnErrorRetryCase,
  multiEditPartialSuccessCase,
  skillUseThenContinueCase,
  promptTemplateMbsCase,
  planWriteGeneratedFileCase,
  toolContractCase,
  initProjectSubAgentErrorCase,
  initProjectSubAgentImmediateErrorCase,
  initProjectMissingClosingFenceCase,
  initProjectPartialUpdateFailureCase,
  initProjectSubAgentLengthContinueCase,
  initProjectThirdCallWarnLargeCase,
  initProjectIgnoreOutOfScopeFilesCase,
  initProjectSlowAbortCase,
  suggestionsDisplayCase,
  abortThenNextTurnAwarenessCase,
  abortGrepCase,
  abortMoveCase,
  abortSyncChildStartupCase,
  interruptedTurnRetryCase,
  customToolRendererErrorBoundaryCase,
  askQuestionsCase,
  askQuestionsInputCase,
  askQuestionsDelayedBrowserTaskCase,
  askQuestionsQueueCase,
  senderQueueCase,
  taskVerifySenderBlockCase,
  taskVerifyHandoffNoCriteriaCase,
  historyCollapseRestoreCase,
  historyCollapseGrowingCase,
  historySlowLoadCase,
  historyLoadErrorCase,
  historyLazyLoadCase,
  historyLazyLoadFallbackCase,
  historyLazyLoadSlowCase,
  toolDeletePartialPermissionCase,
  // ─── 实验性 ─────────────────────────────────────
  agentRuntimeSwitchCase,
  // ─── 网络中断 ───────────────────────────────────
  requestBusinessErrorMessageCase,
  networkErrorDelayedCase,
  toolCallArgsMidErrorCase,
  // 网络中断（带重试）
  emptyResponseRetryCase,
  requestIdleTimeoutRetryCase,
  requestIdleTimeoutExhaustedCase,
  networkErrorRetrySuccessCase,
  networkErrorMultiRetrySuccessCase,
  networkErrorRetryExhaustedCase,
  networkErrorStreamInterruptRetryCase,
  networkErrorBeforeToolRetryCase,
  networkErrorLongRetryCase,
  retrySwitchModelCase,
  // 工具调用（真实 MemFS）
  toolSuccessCase,
  toolWriteCase,
  toolMultiWriteCase,
  toolReadThenWriteCase,
  toolDeleteCase,
  toolNotFoundCase,
  toolWriteUnicodeEscapeCase,
  toolWriteUnicodeMidStreamCase,
  toolArgsJsonParseErrorCase,
  toolWriteLongFilenameCase,
  customToolOutputLimitPassCase,
  customToolOutputLimitExceededCase,
  customSlowToolCase,
  customToolValidationErrorThenSlowStreamCase,
  multiEditSameFileCase,
  editDoomLoopCase,
  editNoDoomLoopCase,
  editFewLinesCase,
  // 多轮 ReAct
  multiTurnNormalCase,
  multiTurnMidErrorCase,
  multiTurnWithHistoryCase,
  thinkingCase,
  // 消息遮蔽
  maskByTurnsCase,
  maskByAgeCase,
  maskToolHistoryCase,
  // 异常检测
  doomLoopCase,
  doomLoopThreshold5Case,
  abortCase,
  retrySuccessCase,
  maxStepsCase,
  // Compact
  compactTriggerCase,
  compactWithToolsCase,
  compactHandoffCase,
  compactWarmupByUsageCase,
  compactFirstTurnUsageNoCompactCase,
  compactErrorCase,
  compactEmptyResponseCase,
  compactNoContentCase,
  compactInfiniteCase,
  compactRetrySuccessErrorCase,
  compactRetrySuccessTagCase,
  compactThresholdSuccessCase,
  compactOversizedMaskCase,
  compactOversizedHandoffCase,
  compactOversizedTrimCase,
  compactOversizedFailureCase,
  // Summary
  summaryEmptyResponseCase,
  // WebFetch
  webFetchBasicCase,
  webFetchFormatCase,
  webFetchImageCase,
  webFetchValidationCase,
  webFetchHttpErrorCase,
  // UI 渲染
  streamingRenderPerformanceCase,
  // 用户消息折叠
  userMessageShortCase,
  userMessageLongCase,
  userMessageVeryLongCase,
  userMessageMixedCase,
  markdownRichCase,
  userMessageWithLinksCase,
  userMessageWithTenImagesCase,
  oversizedUserMessageWithTenImagesCase,
  assistantMessageWithMarkdownImageCase,
  streamingMarkdownCase,
  assistantMessageWithLinksCase,
  assistantMessageLinkOpenCase,
  toolCallGroupingCase,
  renderEmptyAboveCase,
  selectorRenderInTopCase,
  renderAttachmentSuffixCase,
  renderFocusCase,
  clientConnectIndicatorCase,
  clientConnectToolbarCase,
  customActionBarCase,
  mentionCustomCase,
  referMentionCase,
  longChipCase,
  // 异常检测—工具后空 content
  toolThenEmptyContentCase,
  // 文件上传
  fileUploadInlineCase,
  fileUploadMhtmlCase,
  fileUploadReferenceCase,
  fileUploadProcessorReferenceCase,
  fileUploadProcessorContentCase,
  fileUploadSlowProcessorCase,
  // 设置
  settingCase,
  modelSwitchCase,
  requestAIButtonsCase,
  disabledModesPlanCase,
  slashModeCase,
  // Grep 搜索
  grepDefaultFilesCase,
  grepCommandsCase,
  grepContentGlobCase,
  grepCountPaginationCase,
  grepNoMatchCase,
  grepValidationCase,
  // 特殊皮肤
  chatPanelSkinHistoryCase,
  chatPanelDefaultSkinCase,
  chatPanelSkinEmptyCase,
  // 超长历史折叠（辅助）
  historyCollapseCustomMaxItersCase,
  // Bash 文件操作
  bashRefactorSequenceCase,
  bashMvRenameCase,
  bashMvToDirectoryCase,
  bashMvRecursiveCase,
  bashMvRenameDirectoryCase,
  bashCpCase,
  bashCpGlobCase,
  bashCpRecursiveCase,
  bashCpRecursiveExistingDirCase,
  bashCpRecursiveMultiSourceCase,
  bashRmSingleCase,
  bashRmRecursiveCase,
  bashRmGlobCase,
  bashRenameCase,
  bashRenameComponentCase,
  bashMkdirCase,
  bashTouchCase,
  bashLsCase,
  bashLsNoArgCase,
  bashLsDirectoryFlagCase,
  bashLsTimeFlagCase,
  bashLsRecursiveCase,
  bashLsNotFoundCase,
  bashSedImportCase,
  bashSedMultiExpressionCase,
  bashSedMultiGlobCase,
  bashMvNotFoundCase,
  bashUnsupportedCommandCase,
];
