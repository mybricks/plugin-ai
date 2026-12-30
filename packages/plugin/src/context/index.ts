import type React from "react";
import type { SendToAgentParams } from "../sandbox";
import { AgentQueue } from "./queue";
import { LLMProvider } from "../../../request/src";
import type { ProviderConfig, RequestAsStreamFn } from "../../../request/src";
import type { SenderRef } from "../ui/components/sender";
import { PluginAIKVStore } from "./kv";
import { ModelSelectionController } from "../model-selection";
import { lang } from "../i18n";
import { clientAgentAppend, showClientAgentError } from "../client-connect/client-agent";
import { chipRegistry } from "../sandbox/chip-registry";

type SenderInputValue = ReturnType<SenderRef["getInput"]>;

/** LLM 设置值类型（避免循环依赖） */
export interface SettingValue {
  channel?: "infra" | "mybricks" | "custom";
  providers?: ProviderConfig[];
}

class Context {
  private _name?: string;

  /** UI 显示名称；宿主未覆盖时跟随当前语言。 */
  get name(): string {
    return this._name ?? lang.common.assistant();
  }

  set name(value: string) {
    this._name = value;
  }

  /** 插件命名空间 key，用于 agentKey 拼接 */
  private _pluginKey: string = "";

  /** pluginAI KV 持久化层 */
  readonly kv = new PluginAIKVStore();

  setPluginKey(key: string) {
    this._pluginKey = key;
    this.kv.setNamespace(key);
  }

  /**
   * 根据 comId 生成 agentKey。
   * 不传 comId 时，从 currentFocus 中自动取。
   */
  getAgentKey(comId?: string): string {
    const id = comId ?? this.currentFocus?.comId ?? this.currentFocus?.pageId ?? "";
    return this._pluginKey + "_" + id;
  }

  /** 当前聚焦元素 */
  currentFocus?: AiServiceFocusParams;
  /** 画布失焦时保留对话目标，暂停写入输入框的默认引用。 */
  defaultFocusContentSuppressed = false;

  /** plugin 初始化参数 */
  pluginParams: any = {};

  /** 事件总线 */
  events = new (class {
    private listeners: Record<string, Function[]> = {};
    on(event: string, handler: Function) {
      (this.listeners[event] ??= []).push(handler);
      return () => {
        this.listeners[event] = this.listeners[event].filter(h => h !== handler);
      };
    }
    emit(event: string, data?: any) {
      (this.listeners[event] ?? []).forEach(h => h(data));
    }
  })();

  /**
   * comId → CodeAgent 映射
   * agent 在 plugin 侧统一管理，保证按 comId 复用
   */
  agentMap = new Map<string, any>();
  /** 优先匹配组件；只有一个 agent 时允许其他组件共享它。 */
  resolveAgentKey(comId?: string): string {
    const key = this.getAgentKey(comId);
    if (this.agentMap.has(key) || this.agentMap.size !== 1) return key;
    return this.agentMap.keys().next().value ?? key;
  }
  /** Host-owned V1 sandbox façades used by plugin UI integrations. */
  sandboxMap = new Map<string, any>();
  understandAnyUI = new Map<string, (React.ComponentType<{ bindingTo?: string; disabled?: boolean; Sender?: React.ComponentType<any>; Modal?: React.ComponentType<any>; setTitle?: (title: string) => void; hintAtZones?: (hint?: { selector: string | string[]; title: string }) => void }> & { getInfo?: (params: { id?: string }) => Promise<{ title?: string; description?: string } | undefined> })>();

  /** 已注册过 Agent 的 comId，用于无画布 focus 时兜底打开对话面板。 */
  private _agentComIds: string[] = [];

  registerAgentComId(comId: string) {
    if (!comId) return;
    this._agentComIds = [...this._agentComIds.filter((id) => id !== comId), comId];
    this.events.emit("agentComId", comId);
  }

  getFallbackAgentComId(): string | undefined {
    return this._agentComIds[this._agentComIds.length - 1];
  }

  /** AI 请求队列（防并发 + loading 状态管理） */
  aiQueue = new AgentQueue();

  /** LLM 配置值 */
  settingValue?: SettingValue;

  private llmRuntimes = new Map<string, {
    provider: LLMProvider;
    storage: PluginAIKVStore;
    modelSelections: Map<string, ModelSelectionController>;
  }>();
  private agentLLMRuntimeKeys = new Map<string, string>();

  configureLLMProvider(pluginKey: string, providers?: ProviderConfig[]): void {
    if (!providers?.length) {
      this.llmRuntimes.delete(pluginKey);
      return;
    }
    const storage = new PluginAIKVStore();
    storage.setNamespace(pluginKey);
    this.llmRuntimes.set(pluginKey, {
      provider: new LLMProvider({ providers }),
      storage,
      modelSelections: new Map(),
    });
  }

  getModelSelection(agentKey?: string): ModelSelectionController | undefined {
    if (!agentKey) return undefined;
    const runtimeKey = this.agentLLMRuntimeKeys.get(agentKey);
    const runtime = runtimeKey ? this.llmRuntimes.get(runtimeKey) : undefined;
    if (!runtime) return undefined;
    const existing = runtime.modelSelections.get(agentKey);
    if (existing) return existing;
    const selection = new ModelSelectionController({
      providers: runtime.provider.getProviders(),
      storage: runtime.storage,
      storageKey: `llm-model-selection:${agentKey}`,
    });
    runtime.modelSelections.set(agentKey, selection);
    return selection;
  }

  createLLMRequest(pluginKey: string, agentKey: string): RequestAsStreamFn | undefined {
    this.agentLLMRuntimeKeys.set(agentKey, pluginKey);
    const selection = this.getModelSelection(agentKey);
    const runtime = this.llmRuntimes.get(pluginKey);
    if (!selection || !runtime) return undefined;
    return (params) => selection.request(runtime.provider, params);
  }

  /** 全局禁用输入框发送 */
  disabled: boolean = false;

  /** 设置全局禁用状态，并通过事件总线通知所有订阅组件 */
  setDisabled(value: boolean) {
    this.disabled = value;
    this.events.emit("disabled", value);
  }

  /**
   * 向指定 comId 的输入框追加内容。ChatPanelList 会负责确保面板存在。
   * - string / SendToAgentParams：纯文本追加
   * - { message, meta }：message 中可含 [[chip:id]] 占位符，meta.chips 提供实例数据
   */
  async appendInput(comId: string, input: string | SendToAgentParams | { message: string; meta?: { chips?: import("../../../agent/src").ChatChipInstance[] }; animation?: boolean }): Promise<boolean> {
    if ((this.pluginParams.clientConnectPort !== undefined || this.pluginParams.clientConnectUrl !== undefined) && window.parent !== window) {
      const params = typeof input === "string" ? { message: input } : input;
      const formatted = chipRegistry.formatRequestParams(params);
      try {
        if (await clientAgentAppend({ ...params, message: formatted.modelMessage })) return true;
      } catch (error) {
        showClientAgentError(error);
        return false;
      }
    }
    this.events.emit("appendInput", { comId, input });
    return true;
  }

  // ─── 输入框草稿读取 ────────────────────────────────────────────────────────

  /** 由 ChatPanelList 注册：comId → 输入框草稿 的同步 getter */
  private _inputGetter?: (comId?: string) => SenderInputValue | undefined;

  /** ChatPanelList mount 后注册 getter；unmount 时传 undefined 清空 */
  registerInputGetter(getter: ((comId?: string) => SenderInputValue | undefined) | undefined) {
    this._inputGetter = getter;
  }

  /**
   * 获取指定 comId 对话框的当前输入草稿（文本 + 附件 + chips）。
   * 不传 comId 时返回当前活跃面板的草稿；面板不存在时返回 undefined。
   */
  getInput(comId?: string): SenderInputValue | undefined {
    return this._inputGetter?.(comId);
  }

}

export const context = new Context();
