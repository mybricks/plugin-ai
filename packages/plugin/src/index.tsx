import React from "react";

import pkg from "../../../package.json";
console.log(`%c ${pkg.name} %c@${pkg.version}`, `color:#FFF;background:#fa6400`, ``, ``);

import { IDBHistory, normalizeConfigDirName } from "../../agent/src";
import type { AgentOptions, CodeAgentPluginInput, SkillFile, TurnSender } from "../../agent/src";
import { createRequestAsStream, createOnUpload } from "../../request/src";
import type { RequestAsStreamFn, ProviderConfig } from "../../request/src";
export type { ProviderConfig, RemoteProviderConfig, CustomProviderConfig, ModelConfig, ModelSelection } from "../../request/src";
import { type PromptSections } from "../../kit/src";
import { DEFAULT_PLUGIN_SKILLS } from "./skills/default";
import { createUnderstandAnyContribute } from "./contributes/understand";
import { createUnderstandAnyCorePlugin } from "../../kit/src/plugins/understand-any";

import { context } from "./context";
import { lang } from "./i18n";
import { setupSandbox } from "./sandbox";
import type { SkillAgent } from "./client-connect";
import { getClientConnectTarget } from "./client-connect/connection-url";
import { createClientAgent } from "./client-connect/client-agent";
import { isCustomAgent } from "./agent-selection";
import { chipRegistry } from "./sandbox/setup";
import type { AgentRuntimeConfig, RemoteAgentConfig, Designer, Hooks, RegistSandBoxConfig, PluginGetUserContextMessage, ProjectContext, SendToAgentParams } from "./sandbox";
import { ChatPanelList } from "./ui/chat/chat-panel-list";
import { ComChatFocusView } from "./ui/chat/chat-focus-view";
import { ensureAIPanelOpen, ensureFocusComId } from "./utils/ensure-ai-panel-open";
import { createDomChip } from "./utils/dom-info";
import { exportRxAI } from "./utils/export-rxai";
import type { MentionProvider } from "./ui/components/types";
import type { AttachProcessor } from "./content-limits";

// ─── 工具类型重导出 ────────────────────────────────────────────────────────────

export { Agent, IDBHistory, IDBSandbox, Tools } from "../../agent/src";
export { CodeAgent } from "./compat-code-agent";
export type { CompatibleCodeAgentOptions } from "./compat-code-agent";
export { createAgentSandboxFromV1, isAgentSandbox } from "../../agent/src";
export type {
  AgentSandbox,
  AgentSandboxCommandNext,
  AgentSandboxCommandProxy,
  AgentSandboxCommandRequest,
  AgentSandboxCommandResult,
  AgentSandboxCommandTransport,
  AgentSandboxCommands,
  AgentSandboxFiles,
  SandboxFileOptions,
  CreateAgentSandboxFromV1Options,
  SandboxV1,
} from "../../agent/src";
export { DisabledHandler } from "./disabled-handler";
export { createCheckStatusTool, CHECK_STATUS_TOOL_NAME } from "./sandbox/tools/check-status";
export type { AgentTaskHandle, AgentTaskStatus } from "./context/queue";
export type { DisabledMessage, DisabledRequestHandler } from "./disabled-handler";
export type { AgentEventMap, AgentHooks, CodeAgentPlugin, CodeAgentPluginFactory, CodeAgentPluginInput, PromptTemplateFile, SkillFile, UnifiedFile } from "../../agent/src";
export { createRequestAsStream, createOnUpload } from "../../request/src";
export type { RequestAsStreamFn } from "../../request/src";
export { openSetting, closeSetting, SettingModal } from "./ui/setting";
export { AgentConnectionIndicator, useAgentConnection } from "./client-connect/connection-indicator";
export type { AgentConnectionState, AgentConnectionStatus } from "./client-connect/connection-state";
export type { SettingModalProps } from "./ui/setting";
export type { AgentRuntimeConfig, RemoteAgentConfig, ConnectToAIResult, Designer, CanvasNodeContext, Hooks, RegistSandBoxConfig, SandboxAPI, SandboxHelpers, SandboxConfig, SendToAgentParams, SenderOptions, PluginGetUserContextMessage, ProjectContext, VirtualFilesRuntimeContext, ChatChipRemoveHandler, SandboxChipConfig, SandboxChipRecordConfig, SandboxChipsConfig } from "./sandbox";
export type { MentionProvider, MentionMenuItem } from "./ui/components/types";
export type { AttachProcessor, FileContent, FileReference, LinkAttachment } from "./content-limits";
// ProviderConfig / ModelConfig 已由 request 包导出，此处仅导出 plugin 专属类型
export type { SettingValue } from "./ui/setting";
export { ChatPanel } from "./ui/chat";
export { HttpAgent } from "./ui/chat";
export type {
  BrowserToolRequest,
  BrowserToolResult,
  DisplayModelHttpAgentRequestAIParams,
  ChatPanelProps,
  ChatPanelRef,
  HttpAgentOptions,
  HttpAgentRequestAIParams,
  MessageHttpAgentRequestAIParams,
} from "./ui/chat";
export * from "../../kit/src/preset";
export { createGeneratePageStatesPlugin } from "../../kit/src"

// ─── PluginAI 实例 API ────────────────────────────────────────────────────────

/** pluginAI() 返回的 controller 控制方法集合，与 Mybricks 插件属性隔离 */
export interface PluginAIController {
  /** 获取插件当前使用的共享 context 实例。 */
  getContext(): typeof context;
  /** 禁用输入框发送，等同于 setDisabled(true) */
  disable(): void;
  /** 启用输入框发送，等同于 setDisabled(false) */
  enable(): void;
  /** 动态设置禁用状态 */
  setDisabled(value: boolean): void;
  /** 向指定 comId 的 Agent 发送消息；openPanel 默认为 true。 */
  requestAI(comId: string, params: SendToAgentParams, options?: { openPanel?: boolean }): void;
  /**
   * ⚠️ 试验性 API：设置当前聚焦 Agent 的运行配置。
   * 直接更新当前 CodeAgent 实例。建议在 Agent 空闲时调用；执行中更新会在后续 LLM step 生效。
   * @experimental
   */
  setAgentRuntime(config: AgentRuntimeConfig): void;
  /**
   * ⚠️ 试验性 API：清除当前聚焦 Agent 的运行配置，恢复 pluginAI 初始化配置。
   * @experimental
   */
  clearAgentRuntime(): void;
  /** 向指定 comId 的对话输入框追加文本或图片附件。 */
  appendInput(comId: string, input: string | SendToAgentParams): void;
  /**
   * 获取指定 comId 对话框的当前输入草稿（文本 + 附件 + chips）。
   * 不传 comId 时返回当前活跃面板的草稿；面板未挂载时返回 undefined。
   */
  getInput(comId?: string): ReturnType<import("./ui/components/sender").SenderRef["getInput"]> | undefined;
}

/** pluginAI() 返回值，顶层为 Mybricks 插件标准属性，controller 为扩展控制接口 */
export interface PluginAIAPI {
  /** 扩展控制接口，非 Mybricks 设计器属性，与插件数据结构隔离 */
  controller: PluginAIController;
}

function isSameAiFocus(prev?: AiServiceFocusParams, next?: AiServiceFocusParams): boolean {
  return (
    prev?.comId === next?.comId &&
    prev?.pageId === next?.pageId &&
    prev?.title === next?.title &&
    prev?.focusArea === next?.focusArea
  );
}

// ─── plugin 主入口 ────────────────────────────────────────────────────────────

interface FileModules {
  /** 基于babel的自定义插件 */
  babelPlugins?: ((params: { filename: string }) => ((params: any) => any))[]
  /** 获取依赖信息 */
  getDependencies?: (params: any) => Record<string, any>
  /** 入口文件 */
  entryFile: string
}

interface FrontendFileModules extends FileModules {
  /** 模块类型 */
  type: 'frontend'
  /** 画布 */
  canvas?: {
    width?: number
    height?: number
  },
}

interface BackendFileModules extends FileModules {
  /** 模块类型 */
  type: 'backend'
}

export interface PluginAIParams {
  createAgent?: import("./sandbox/connect-shared").CreateAgent;
  getDesignerSnapshot?: () => Promise<unknown>;
  /** 宿主提供给 Skill Agent 的能力。 */
  skillAgent?: SkillAgent;
  name?: string;
  user?: { name?: string; avatar?: string };
  /** 插件命名空间，用于隔离多实例的 agent 存储和队列，必填 */
  key: string;
  onRequest?: RequestAsStreamFn;
  onUpload?: (file: File) => Promise<string>;
  onDownload?: (params: { name: string; content: string }) => Promise<void> | void;
  /**
   * 插件处于 disabled 时若仍尝试发送消息、清空历史或写入版本，会调用此回调。
   * 典型用途：由宿主弹出 toast / message 提示用户当前不可操作。
   * 参数支持字符串，或 `{ type: 'info' | 'warn', content }`。
   */
  onDisabledRequest?: import("./disabled-handler").DisabledRequestHandler;
  codingConfig?: {
    availableLibraries?: any[];
    themes?: any[];
    codeRules?: string;
    designRules?: string;
  };
  /**
   * CodeAgent 的项目配置目录名，默认 `.agent`。
   * Skills、规则文件和计划文件会分别使用 `<configDirName>/skills/`、
   * `<configDirName>/agent.md` 和 `<configDirName>/plans/`。
   */
  configDirName?: string;
  /**
   * 注入到根工程虚拟 FS 的文件（每个 turn 调用一次）。
   * 典型用途：在根工程放 `<configDirName>/agent.md` 提供项目规范，LLM 可通过 `read_file` 读取。
   * 同路径下 virtualFiles 优先级高于真实文件。
   *
   * @example
   * ```ts
    * virtualFiles: async (context) => [{
    *   path: `${context.configDirName}/agent.md`,
   *   content: "# 项目规范\n...",
   * }]
   * ```
   */
  virtualFiles?: (context: import("./sandbox").VirtualFilesRuntimeContext) => Promise<import("../../agent/src").UnifiedFile[]>;
  /**
   * 本地 CodeAgent 的初始化文件快照。仅非空数组生效：首次请求前会与当前 sandbox 做 diff，
   * 更新新增/变更文件，并删除本地可删除但不在快照中的文件；空数组不会清空工程。
   * 注意：导入或默认赋值时可能传入空数组，它不代表初始化内容一定为空，因此会被视为未提供。
   */
  initialFiles?: Array<{ path: string; content: string }>;
  /** 技能文件列表，挂载为虚拟 <configDirName>/skills/ 目录，LLM 通过 use_skill 工具按需加载 */
  skills?: SkillFile[];
  /** 插件列表，会将内部 skills / agents / tools / hooks 合并进 CodeAgent 顶层配置 */
  plugins?: CodeAgentPluginInput[];
  /** 覆盖内置系统提示词各节，按 key 深度合并，未提供的 key 保留 MYBRICKS_PROMPT_SECTIONS 默认值 */
  promptSections?: PromptSections;
  /** 额外自定义工具，追加到内置工具（read_file / write_file 等）之后 */
  tools?: import("../../agent/src").Tool[];
  /** 附件前置处理器，按文件名或链接 URL 匹配并在内置处理前执行。 */
  attachProcessors?: AttachProcessor[];
  /**
   * 外部增量注入的用户上下文文本。每个 turn 开始时读取一次，
   * 返回内容会拼接到内置项目空间上下文后，作为 user context 注入给 CodeAgent。
   */
  getUserContextMessage?: PluginGetUserContextMessage;
  /** 项目空间上下文；默认项目级。目录级须传入当前工作目录展示名。 */
  projectContext?: ProjectContext;
  /**
   * 外部自定义用户消息格式化函数。入参是经过 plugin sandbox 标准处理后的参数
   * （例如已追加 focus 信息、focus meta、sender），返回值会作为最终发给 CodeAgent 的用户消息。
   * TODO: 当前仅返回值中的 message 会生效，attachments/meta/sender 的处理语义需要再评估。
   */
  formatUserMessage?: AgentOptions["formatUserMessage"];
  /** 禁用的 Agent 运行模式；当只剩一种可用模式时隐藏模式切换器且不注册切换工具。 */
  disabledModes?: AgentOptions["disabledModes"];
  /** 本地 Agent 的历史消息遮蔽配置。 */
  mask?: AgentOptions["mask"];
  /** 组件运行时扩展 */
  componentRuntime?: {
    modules: Record<string, FrontendFileModules | BackendFileModules>
    /** 开发、调试 工作区 */
    workspace?: {
      /** 代码编辑器内复制回调 */
      onCodeEditorCopy: () => { filename: string; code: string; }
    }
    mode?: string
  }
  /** 禁用调试环境列表 */
  disallowedDebugEnvs?: string[];
  /**
   * ⚠️ 试验性 API，后续版本将移除。
   * 在 Sender 附件上传按钮之后插入自定义渲染内容。
   */
  renderAttachmentSuffix?: () => React.ReactNode;
  /**
   * 在 Header 清空/导出按钮之后插入自定义内容（如宿主自己的状态图标+文案）。
   * 入参 ctx.overlay 是一个覆盖层操作句柄：调用 overlay.open(node) 可以让该 node
   * 覆盖在消息列表区域上方展示，overlay.close() 收起；展示什么、什么时候开关
   * 完全由宿主自己决定（典型用法：图标点击时 open 一个操作日志/详情面板）。
   * pluginAI 只提供这一个开关能力和挂载位置，不关心里面渲染什么。
   * 参数是对象而非直接传 overlay，方便后续扩展字段而不破坏签名。
   * renderHeaderExtra 返回 null/false/undefined 时不展示图标本身。
   * 典型用途：展示某个外部资源（如无头浏览器）的连接/运行状态，点击查看详情。
   */
  renderHeaderExtra?: (ctx: import("./ui/chat").ChatHeaderExtraContext) => React.ReactNode;
  /**
   * 自定义 mention 注册源。
   * 点击 Sender 的 + 号或输入 @ 时可选择，选中后插入 chip，发送前由 chip.format 转成模型上下文。
   */
  mentions?: MentionProvider[];
  /** LLM 配置（自定义渠道时使用） */
  llm?: {
    /**
     * 供应商配置列表。支持两种类型：
     * - RemoteProviderConfig：直连供应商（需提供 baseUrl / apiKey / format）
     * - CustomProviderConfig：自定义请求（只需提供 providerId / models / request），
     *   典型用途：配置 providerId 为 "auto" 的条目，把请求 delegate 给智能路由函数。
     */
    providers?: ProviderConfig[];
  };
  /** 透传给 CodeAgent 的历史记录实现，不传时使用内置 IDBHistory */
  history?: import("../../agent/src").History;
  /** 服务端 Agent 配置。设置后会创建 HTTP Agent；未设置时使用本地 CodeAgent。 */
  remoteAgent?: RemoteAgentConfig;
  /** 消息发送者信息，注入到每条用户消息中，UI 展示时优先使用 */
  sender?: TurnSender;
}

export default function pluginAI(params: PluginAIParams): PluginAIAPI & Record<string, any> {
  const {
    name,
    user,
    createAgent: inputCreateAgent,
    getDesignerSnapshot,
    skillAgent,
    key: pluginKey,
    onRequest,
    onUpload,
    onDownload,
    onDisabledRequest,
    codingConfig,
    configDirName,
    virtualFiles,
    initialFiles,
    skills,
    plugins,
    promptSections,
    tools,
    attachProcessors,
    getUserContextMessage,
    projectContext,
    formatUserMessage,
    disabledModes,
    mask,
    componentRuntime,
    disallowedDebugEnvs,
    llm,
    history,
    // remoteAgent = {
    //   baseUrl: 'https://aicode.staging.kuaishou.com/agents/api',
    //   workspaceId: '29820'
    // },
    remoteAgent: inputRemoteAgent,
    sender,
    renderAttachmentSuffix,
    renderHeaderExtra,
    mentions,
  } = params;

  const clientConnectTarget = getClientConnectTarget();
  const clientConnectPort = typeof clientConnectTarget === 'number' ? clientConnectTarget : undefined;
  const clientConnectUrl = typeof clientConnectTarget === 'string' ? clientConnectTarget : undefined;
  const createAgent = clientConnectTarget !== undefined ? createClientAgent : inputCreateAgent;
  const remoteAgent = clientConnectTarget !== undefined ? undefined : inputRemoteAgent;
  const resolvedConfigDirName = normalizeConfigDirName(configDirName);

  // 先设置 KV 命名空间，再恢复模型选择，避免读取到上一个 plugin 实例的状态。
  context.setPluginKey(pluginKey);
  const mergedSkills = [...DEFAULT_PLUGIN_SKILLS, ...(skills ?? [])];

  context.configureLLMProvider(pluginKey, llm?.providers);
  const effectiveRequest: RequestAsStreamFn = onRequest ?? createRequestAsStream();

  const requestAsStream: RequestAsStreamFn = effectiveRequest;
  const upload = onUpload ?? createOnUpload();
  const download = onDownload ?? (({ name, content }: { name: string; content: string }) => {
    const eleLink = document.createElement("a");
    eleLink.download = name;
    eleLink.style.display = "none";

    const blob = new Blob([content]);
    eleLink.href = URL.createObjectURL(blob);
    document.body.appendChild(eleLink);
    eleLink.click();
    document.body.removeChild(eleLink);
  });

  if (name) context.name = name;
  (mentions ?? []).forEach((mention) => chipRegistry.register(mention.chip));
  context.pluginParams = { createAgent, clientConnectPort, clientConnectUrl, name: context.name, user, onUpload: upload, onDownload: download, renderAttachmentSuffix, attachProcessors, mentions, renderHeaderExtra, history: history ?? new IDBHistory({ dbName: "@plugin-ai/plugin/messages" }) };

  // ── 调试工具：导入历史记录 ─────────────────────────────────────────────────

  (window as any).__importRxAIJson__ = () => new Promise<boolean>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,.rxai";
    input.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) {
        resolve(false);
        return;
      }
      
      try {
        const text = await file.text();
        const data = JSON.parse(text);
        
        if (!Array.isArray(data.turns)) {
          alert("无效的历史记录文件格式");
          resolve(false);
          return;
        }
        
        const currentAgentKey = context.getAgentKey();
        if (!currentAgentKey) {
          alert("当前没有聚焦的组件，请先点击一个组件后再导入");
          resolve(false);
          return;
        }
        const currentAgent = context.agentMap.get(currentAgentKey);
        if (currentAgent?.kind === "http") {
          alert("当前是服务端 Agent，历史导入需要走服务端 history 接口，不能写入本地 IDB。");
          resolve(false);
          return;
        }
        
        // 使用宿主注入的 history，保证 showcase 等按工作区隔离历史的场景写回正确的存储。
        const importHistory = history ?? new IDBHistory({ dbName: "@plugin-ai/plugin/messages" });
        await importHistory.import(currentAgentKey, data.turns);
        // 导入是覆盖操作：文件未包含 compact 时也要清除目标工作区旧的摘要，
        // 否则摘要游标可能指向已不存在的 turn。
        await importHistory.saveCompact(currentAgentKey, data.compactRecord ?? null);
        alert(`导入成功！agentKey: ${currentAgentKey}, turns: ${data.turns.length}`);
        resolve(true);
      } catch (err) {
        console.error("导入失败:", err);
        alert(`导入失败: ${err instanceof Error ? err.message : String(err)}`);
        resolve(false);
      }
    };
    input.oncancel = () => resolve(false);
    input.click();
  });

  (window as any).__exportRxAIJson__ = async (): Promise<boolean> => {
    const agent = context.agentMap.get(context.getAgentKey());
    if (!agent) {
      alert("当前没有聚焦的 Agent，请先打开一个对话后再导出。");
      return false;
    }
    try {
      await exportRxAI(agent, context.pluginParams.history, context.pluginParams.onDownload);
      return true;
    } catch (error) {
      console.error("[plugin-ai] export history failed", error);
      alert(`导出失败: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  };

  // ── window._sandbox_：sandbox 与 Plugin 的统一交互 API ─────────────────────

  const agentRuntimeController = setupSandbox({
    createAgent,
    clientConnectPort,
    clientConnectUrl,
    getDesignerSnapshot,
    skillAgent,
    requestAsStream,
    llmPluginKey: pluginKey,
    configDirName: resolvedConfigDirName,
    virtualFiles,
    initialFiles,
    skills: mergedSkills,
    plugins: [...(plugins ?? []), createUnderstandAnyCorePlugin(resolvedConfigDirName)],
    promptSections,
    tools,
    getUserContextMessage,
    projectContext,
    formatUserMessage,
    disabledModes,
    mask,
    onDisabledRequest,
    availableLibraries: codingConfig?.availableLibraries ?? [],
    themes: codingConfig?.themes ?? [],
    disallowedDebugEnvs: disallowedDebugEnvs ?? [],
    codeRules: codingConfig?.codeRules,
    designRules: codingConfig?.designRules,
    componentRuntime,
    history,
    remoteAgent,
    sender,
  });

  return {
    name: "@mybricks/plugins/ai",
    title: name,
    author: "MyBricks",
    ["author.zh"]: "MyBricks",
    version: "0.0.1",
    // ─── 外部控制接口，与 Mybricks 插件属性隔离 ────────────────────────────
    controller: {
      getContext() {
        return context;
      },
      disable() {
        context.setDisabled(true);
      },
      enable() {
        context.setDisabled(false);
      },
      setDisabled(value: boolean) {
        context.setDisabled(value);
      },
      requestAI(comId: string, params: SendToAgentParams, options?: { openPanel?: boolean }) {
        window._sandbox_?.helpers.sendToAgent(comId, params, options);
      },
      setAgentRuntime(config: AgentRuntimeConfig) {
        agentRuntimeController.setAgentRuntime(config);
      },
      clearAgentRuntime() {
        agentRuntimeController.clearAgentRuntime();
      },
      appendInput(comId: string, input: string | SendToAgentParams) {
        ensureAIPanelOpen(comId).then(() => {
          context.appendInput(comId, input);
        });
      },
      getInput(comId?: string) {
        return context.getInput(comId);
      },
    },
    contributes: {
      secondaryToolbarNormal: createUnderstandAnyContribute(),
      aiService: {
        init(_api: any) {
          // 兼容旧版：给组件 runtime 提供项目配置读取入口
          (window as any)._getProjectConfig_ = () => {
            return {
              availableLibraries: codingConfig?.availableLibraries ?? [],
              themes: codingConfig?.themes ?? [],
              disallowedDebugEnvs: disallowedDebugEnvs ?? [],
              codeRules: codingConfig?.codeRules ?? "",
              designRules: codingConfig?.designRules ?? "",
            };
          };

          return {
            renderMessageBox(params?: { close?: () => void }) {
              return <ComChatFocusView onSent={() => params?.close?.()} />;
            },
            focus(params?: AiServiceFocusParams) {
              console.log('focus:params', params)
              if (componentRuntime?.mode === 'local-iframe') {
                const ele = params?.focusArea?.ele
                if (ele) {
                  const testDocument = ele.ownerDocument
                  // @ts-ignore
                  window.__APP__.runTestEvents.emit('test', {
                    document: testDocument,
                    window: testDocument.defaultView
                  })
                }
              }

              // 兼容设计器传入只有 pageId 的无效聚焦。
              if (!params?.comId && params?.pageId) {
                console.warn("Invalid focus params");
                return
              }

              if (!params) {
                context.defaultFocusContentSuppressed = true;
                context.events.emit("syncDefaultFocusContent");
                // 后续要干掉
                ;(window as any)._ai_focus_params_ = params
                return;
              }

              if (params.type === 'slot') {
                // 无限画布，聚焦画布节点类型为 slot，没有 focusArea，需补齐
                params.focusArea = {
                  ele: document.querySelector('#_mybricks-geo-webview_')!.shadowRoot?.getElementById(params.comId!)!,
                  title: params.title!,
                  selector: `#${params.comId}`
                }
              }

              const currentFocus = params;
              const restoreDefaultFocusContent = context.defaultFocusContentSuppressed;
              context.defaultFocusContentSuppressed = false;
              if (isSameAiFocus(context.currentFocus, currentFocus)) {
                if (restoreDefaultFocusContent) {
                  context.events.emit("syncDefaultFocusContent", currentFocus);
                }
                return;
              }

              context.currentFocus = currentFocus;

              // 后续要干掉
              ;(window as any)._ai_focus_params_ = params

              context.events.emit("focus", currentFocus);
            },

            request(requestParams: AiServiceRequestParams) {
              const focus = context.currentFocus;
              if (!focus) return;

              const comId = focus.comId ?? focus.pageId;
              if (!comId) return;

              const agentKey = context.getAgentKey(comId);
              const agent = context.agentMap.get(agentKey);

              if (!agent) return;
              // 权限不足时不能先打开 AI 面板；队列会在真正发送时再校验一次，
              // 以处理等待面板挂载期间权限变化的情况。
              if (context.aiQueue.blockIfDisabled(agent)) return;

              const attachments = Array.isArray(requestParams.attachments)
                ? requestParams.attachments.map((a: any) => ({ ...a }))
                : [];
              const focusChip = requestParams.mentionFocus && focus.focusArea?.ele
                ? createDomChip(focus)
                : undefined;
              const requestMessage = focusChip
                ? lang.chat.focusReference(`[[chip:${focusChip.id}]]`, requestParams.message ?? "")
                : requestParams.message ?? "";
              const requestMeta = focusChip
                ? {
                    ...(requestParams.meta ?? {}),
                    chips: [...(requestParams.meta?.chips ?? []), focusChip],
                  }
                : requestParams.meta;

              ensureAIPanelOpen(comId).then(() => {
                context.aiQueue.send(
                  agent,
                  async () => {
                    await ensureFocusComId(comId);
                    await agent.requestAI(chipRegistry.formatRequestParams({
                      message: requestMessage,
                      attachments,
                      ...(requestMeta ? { meta: requestMeta } : {}),
                    }));
                  },
                  { message: requestMessage, attachments, ...(requestMeta ? { meta: requestMeta } : {}), focus }
                );
              })
            },
          };
        },
      },

      aiView: {
        render(_api: AiViewApi) {
          return isCustomAgent(createAgent) ? null : <ChatPanelList user={user} copilot={{ name }} />;
        },
        display() {
          context.events.emit("aiViewDisplay", true);
        },
        hide() {},
      },
    },
  };
}
