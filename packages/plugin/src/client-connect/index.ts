import { createConnectionIndicator } from './indicator';
import { resolveClientConnectUrl } from './connection-url';
import { resolveSkillMeta, type SkillFile } from '../../../agent/src/code-agent/skills';
import { buildSubAgentPrompt, filterSubAgentTools } from '../../../agent/src/sub-agent/config';
import {
  hasEmbeddedIndicator,
  subscribeIndicatorPlacement,
  updateConnectionState,
} from './connection-state';
import type {
  AgentHooks,
  SubAgentConfig,
  TurnRecord,
} from '../../../agent/src';

export interface ClientConnectOptions {
  port?: number;
  url?: string;
  agent: ToolAgent;
  ready?: Promise<unknown>;
  getGuide: () => Promise<string | null>;
  getProjectSection?: () => string | undefined;
  getSnapshot?: () => Promise<unknown>;
  skillAgent?: SkillAgent;
  hooks?: AgentHooks;
  signal?: AbortSignal;
}

type ClientTool = {
  name: string;
  description?: string;
  parameters?: unknown;
  validate?: (input: unknown, context?: any) => void;
  execute: (input: any, context?: any) => Promise<any>;
};
type ClientToolDefinition = { name: string; description?: string; inputSchema?: unknown };
type ScopedTool = ClientToolDefinition & { privateTool?: ClientTool };
type ToolAgent = {
  locale?: string;
  initializePlugins?: () => Promise<unknown>;
  getTools?: () => ClientTool[];
  getToolDefinitions?: () => Promise<ClientToolDefinition[]>;
  callTool?: (name: string, input: unknown) => Promise<unknown>;
  getResources?: () => Promise<Array<{ name: string; path: string; text: string }>>;
  _getPluginResources?: () => { skills: SkillFile[]; subAgents?: SubAgentConfig[] };
};
export type SkillAgent = {
  onSave?: () => Promise<string>;
  onExport?: (input: { kind: 'source' | 'compiled'; conversationId: string }) => Promise<string>;
};
const excluded = (name: string) =>
  name === 'init-project' ||
  name === 'ask_questions' ||
  /sub[-_]?agent/i.test(name) ||
  name.startsWith('__');
const READ_SUB_AGENT_PROMPT = 'read-sub-agent-prompt';
const promptUsage =
  '获取子Agent 提示词，请直接使用提示词，防止重复打开连接器，不建议真的启动子 Agent 来使用。';

function supportsTextSystem(version?: string): boolean {
  if (!version || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) return false;
  const parts = version.split('.').map(Number);
  return parts[0] > 0 || parts[1] > 0 || parts[2] >= 22;
}

function formatSystem(tools: ClientToolDefinition[], skills: Array<{ name: string; description?: string; whenToUse?: string | null; activation?: string; content?: string }>, projectSection?: string): string {
  const catalog = tools.map(tool => [
    `### ${tool.name}`,
    tool.description || '',
    '参数 JSON Schema：',
    '```json',
    JSON.stringify(tool.inputSchema ?? { type: 'object', properties: {} }, null, 2),
    '```',
  ].filter(Boolean).join('\n\n')).join('\n\n');
  const skillCatalog = skills.map(skill =>
    `- ${skill.name}${skill.description ? `：${skill.description}` : ''}${skill.whenToUse ? `（适用场景：${skill.whenToUse}）` : ''}${skill.activation === 'manual' ? '（仅用户明确要求时使用）' : skill.activation === 'always' ? '（默认启用）' : ''}${skill.activation === 'always' && skill.content ? `\n\n${skill.content}` : ''}`,
  ).join('\n\n');
  return [projectSection?.trim(), '## 可用工具', catalog || '当前没有可用工具。', '## 可用 Skill', skillCatalog || '当前没有可用 Skill。'].filter(Boolean).join('\n\n');
}

function formatSubAgentTools(tools: ScopedTool[]): string {
  if (!tools.length) return '';
  const definitions = tools.map(({ name, description, inputSchema }) => ({
    name,
    description,
    inputSchema: inputSchema ?? { type: 'object', properties: {} },
  }));
  return [
    '## 可用工具',
    '使用当前连接向 `BASE_URL/client/call` 发送 POST 请求，`Content-Type` 为 `application/json`。使用下列工具的原名，并按对应的 `inputSchema` 填写 `arguments`。',
    '```json',
    '{"name":"工具名","arguments":{}}',
    '```',
    '工具定义',
    '```json',
    JSON.stringify(definitions, null, 2),
    '```',
  ].join('\n');
}

/** Independent transport for exposing the current designer's tools. */
export function connectClient(options: ClientConnectOptions): () => void {
  const { agent, ready, getGuide, getSnapshot, skillAgent, hooks, signal } =
    options;
  // 直接调用连接方法也要校验，避免绕过页面参数解析后将画布能力交给未知服务。
  const connectionUrl = resolveClientConnectUrl(options.url ?? options.port);
  if (!connectionUrl) throw new Error('clientConnect requires a valid port or allowed WSS URL');
  let socket: WebSocket | undefined;
  let clientVersion: string | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let tools: ClientToolDefinition[] = [];
  const subAgentPrompts = new Map<string, { config: SubAgentConfig; tools: ScopedTool[] }>();
  const registeredPrivateTools = new Map<string, ScopedTool>();
  let queue = Promise.resolve();
  let activeSaves = 0;
  let finishSaving: (() => void) | undefined;
  let lifecycleQueue = Promise.resolve();
  let activeTurn: TurnRecord | undefined;
  const finishTurn = async (status: TurnRecord['status']) => {
    if (!activeTurn) return;
    const turn = activeTurn;
    activeTurn = undefined;
    turn.endTime = Date.now();
    turn.status = status;
    try {
      await hooks?.afterTurn?.(turn);
    } catch (error) {
      console.error('[plugin-ai] client afterTurn failed', error);
    }
  };
  const updateLifecycle = (message?: { state: string; turnId: string; startTime: number }) => {
    lifecycleQueue = lifecycleQueue
      .then(async () => {
        if (!message || message.state !== 'running') {
          if (!message || activeTurn?.id === message.turnId)
            await finishTurn(message?.state === 'stopped' ? 'success' : 'abort');
          return;
        }
        if (activeTurn?.id === message.turnId) return;
        await finishTurn('abort');
        activeTurn = {
          id: message.turnId,
          startTime: message.startTime,
          userText: '',
          userAttachments: [],
          iterations: [],
          status: 'success',
        };
        try {
          await hooks?.beforeTurn?.({ message: '', formattedMessage: '', attachments: [] });
          await hooks?.beforeRequest?.({});
        } catch (error) {
          await finishTurn('error');
          throw error;
        }
      })
      .catch((error) => console.error('[plugin-ai] client lifecycle failed', error));
  };
  const indicator = createConnectionIndicator((activity) => updateConnectionState({ activity }));
  const syncPlacement = () => indicator.setVisible(!hasEmbeddedIndicator());
  syncPlacement();
  const unsubscribePlacement = subscribeIndicatorPlacement(syncPlacement);
  updateConnectionState({
    enabled: true,
    status: 'connecting',
    clientName: undefined,
    version: undefined,
    activity: undefined,
  });
  const refreshTools = async () => {
    tools = (
      agent.getToolDefinitions
        ? await agent.getToolDefinitions()
        : (agent.getTools?.() ?? []).map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.parameters,
          }))
    ).filter((tool) => !excluded(tool.name));
    const resources = agent._getPluginResources?.();
    subAgentPrompts.clear();
    registeredPrivateTools.clear();
    const ambiguousNames = new Set<string>();
    for (const config of resources?.subAgents ?? []) {
      const privateTools = (config.tools ?? []).map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.parameters,
        privateTool: tool,
      }));
      const scopedTools = new Map<string, ScopedTool>();
      for (const tool of filterSubAgentTools<ScopedTool>([...tools, ...privateTools], config)) {
        if (!excluded(tool.name) && !scopedTools.has(tool.name)) scopedTools.set(tool.name, tool);
      }
      subAgentPrompts.set(config.name, { config, tools: [...scopedTools.values()] });
    }
    for (const prompt of subAgentPrompts.values()) {
      for (const tool of prompt.tools) {
        if (!tool.privateTool) continue;
        const registered = registeredPrivateTools.get(tool.name);
        if (registered && registered.privateTool !== tool.privateTool)
          ambiguousNames.add(tool.name);
        registeredPrivateTools.set(tool.name, tool);
      }
    }
    for (const name of ambiguousNames) registeredPrivateTools.delete(name);
    for (const { name, description, inputSchema } of registeredPrivateTools.values()) {
      tools.push({ name, description, inputSchema });
    }
    if (subAgentPrompts.size) {
      tools.push({
        name: READ_SUB_AGENT_PROMPT,
        description: [
          promptUsage,
          '可用提示词及使用场景',
          ...[...subAgentPrompts.values()].map(
            ({ config }) => `- ${config.name}：${config.description}`,
          ),
        ].join('\n'),
        inputSchema: {
          type: 'object',
          properties: { name: { type: 'string', enum: [...subAgentPrompts.keys()] } },
          required: ['name'],
          additionalProperties: false,
        },
      });
    }
    return tools;
  };
  const executeTool = async (
    name: string,
    input: unknown,
    callId: string,
    privateTool?: ClientTool,
  ) => {
    if (!privateTool && agent.callTool) return agent.callTool(name, input);
    const tool = privateTool ?? agent.getTools?.().find((tool) => tool.name === name);
    if (!tool || excluded(tool.name)) throw new Error('工具不可用');
    const execution = {
      turnId: callId,
      callId,
      iterations: [],
      getUserMessage: () => ({ message: '' }),
      getAgent: () => agent,
      mode: 'build',
      getMode: () => 'build',
      setMode: () => {},
      signal: new AbortController().signal,
      emitProgress: () => {},
    };
    tool.validate?.(input, execution);
    return tool.execute(input, execution);
  };
  const getSkills = async () => {
    const raw = agent._getPluginResources?.().skills;
    const resources = raw
      ? await Promise.all(
          raw.map(async (skill: any) => {
            await skill.updateContent?.();
            const main = skill.files?.find((file: any) => file.path === 'SKILL.md');
            return main ? { name: skill.name, text: main.content } : null;
          }),
        )
      : ((await agent.getResources?.()) ?? []).filter((file) => file.path === 'SKILL.md');
    const seen = new Set<string>();
    return resources.flatMap((resource: any) => {
      if (!resource || seen.has(resource.name)) return [];
      seen.add(resource.name);
      const meta = resolveSkillMeta(resource.text, resource.name);
      if (meta.activation === 'disabled') return [];
      return [
        {
          name: resource.name,
          description: meta.description,
          whenToUse: meta.whenToUse,
          activation: meta.activation,
          ...(meta.activation === 'always' ? { content: resource.text } : {}),
        },
      ];
    });
  };
  const connect = async () => {
    try {
      await ready;
      await agent.initializePlugins?.();
      if (stopped) return;
      await refreshTools();
      const ws = (socket = new WebSocket(connectionUrl));
      clientVersion = undefined;
      ws.onopen = () => {
        const url = new URL(window.location.href);
        url.searchParams.delete('connectTo');
        // 导出不进工具目录；连接器靠能力标记识别尚未升级或不支持导出的设计器。
        ws.send(
          JSON.stringify({
            type: 'register',
            tools,
            page: { url: url.href, title: document.title },
            ...(skillAgent?.onExport ? { canExport: true } : {}),
          }),
        );
        indicator.show();
        updateConnectionState({ status: 'connected' });
      };
      ws.onmessage = (event) => {
        let message: any;
        try {
          message = JSON.parse(event.data);
        } catch {
          return;
        }
        if (message?.type === 'connected' && typeof message.clientName === 'string') {
          const name = message.clientName.trim();
          if (name && name.length <= 60 && !/[\u0000-\u001f\u007f]/.test(name)) {
            const version =
              typeof message.version === 'string' &&
              /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(message.version)
                ? message.version
                : undefined;
            clientVersion = version;
            indicator.setClientName(name);
            indicator.setVersion(version);
            updateConnectionState({ clientName: name, version });
          }
          return;
        }
        if (message?.type === 'activity' && message.operation === 'save') {
          if (message.state === 'start') {
            if (activeSaves++ === 0) finishSaving = indicator.startActivity({ type: 'save' });
          } else if (message.state === 'end' && activeSaves > 0 && --activeSaves === 0) {
            finishSaving?.();
            finishSaving = undefined;
          }
          return;
        }
        if (
          message?.type === 'lifecycle' &&
          ['running', 'stopped', 'interrupted'].includes(message.state) &&
          typeof message.turnId === 'string' &&
          Number.isFinite(message.startTime)
        ) {
          updateLifecycle(message);
          return;
        }
        if (!message || typeof message.id !== 'string') return;
        queue = queue.then(async () => {
          const finishActivity = activeSaves ? undefined : indicator.startActivity(message);
          try {
            let result: unknown;
            if (message.type === 'system') {
              const systemTools = await refreshTools();
              const skills = await getSkills();
              result = supportsTextSystem(clientVersion)
                ? formatSystem(systemTools, skills, options.getProjectSection?.())
                : { tools: systemTools, skills };
            } else if (message.type === 'development-guide') {
              result = await getGuide();
            } else if (message.type === 'save') {
              if (!skillAgent?.onSave) throw new Error('当前设计器不支持保存');
              result = await skillAgent.onSave();
              if (typeof result !== 'string') throw new Error('保存结果格式无效');
            } else if (message.type === 'export') {
              if (!skillAgent?.onExport) throw new Error('当前设计器不支持导出');
              result = await skillAgent.onExport(message.input);
            } else if (message.type === 'snapshot') {
              if (!getSnapshot) throw new Error('当前设计器不支持获取保存快照');
              result = await getSnapshot();
            } else if (message.type === 'call') {
              if (!tools.some((tool) => tool.name === message.name)) throw new Error('工具不可用');
              if (message.name === READ_SUB_AGENT_PROMPT) {
                const prompt = subAgentPrompts.get(message.arguments?.name);
                if (!prompt) throw new Error('提示词不可用，请从工具列出的名称中选择');
                const skills = agent._getPluginResources?.().skills ?? [];
                const text =
                  buildSubAgentPrompt(prompt.config, skills, agent.locale) ||
                  prompt.config.description;
                const availableTools = prompt.tools.filter(
                  (tool) => !tool.privateTool || registeredPrivateTools.has(tool.name),
                );
                result = [promptUsage, text, formatSubAgentTools(availableTools)]
                  .filter(Boolean)
                  .join('\n\n');
              } else {
                const privateTool = registeredPrivateTools.get(message.name)?.privateTool;
                result = await executeTool(
                  message.name,
                  message.arguments ?? {},
                  message.id,
                  privateTool,
                );
              }
            } else return;
            if (ws.readyState === WebSocket.OPEN)
              ws.send(JSON.stringify({ type: 'result', id: message.id, result }));
          } catch (error) {
            if (ws.readyState === WebSocket.OPEN)
              ws.send(
                JSON.stringify({
                  type: 'error',
                  id: message.id,
                  error: error instanceof Error ? error.message : String(error),
                }),
              );
          } finally {
            finishActivity?.();
          }
        });
      };
      ws.onclose = (event) => {
        updateLifecycle();
        if (stopped) return;
        activeSaves = 0;
        finishSaving = undefined;
        indicator.hide();
        if (event.code === 4001) {
          indicator.setNotice('Agent 可能打开了多个页面，已被其他页面抢占，此页面可关闭');
          indicator.show();
          updateConnectionState({ status: 'replaced', activity: undefined });
          return;
        }
        updateConnectionState({ status: 'disconnected' });
        retry = setTimeout(connect, 2000);
      };
      ws.onerror = () => ws.close();
    } catch (error) {
      console.error('[plugin-ai] clientConnect failed', error);
      if (!stopped) {
        updateConnectionState({ status: 'disconnected', activity: undefined });
        retry = setTimeout(connect, 2000);
      }
    }
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    updateLifecycle();
    unsubscribePlacement();
    indicator.hide();
    updateConnectionState({ status: 'disconnected', activity: undefined });
    if (retry) clearTimeout(retry);
    socket?.close();
  };
  if (signal?.aborted) stop();
  else {
    signal?.addEventListener('abort', stop, { once: true });
    void connect();
  }
  return () => {
    signal?.removeEventListener('abort', stop);
    stop();
  };
}

/** Read the local connector port from the current page, if present and valid. */
export function getClientConnectPort(): number | undefined {
  if (typeof window === 'undefined') return undefined;
  const value = new URLSearchParams(window.location.search).get('connectTo');
  const port = value && /^\d+$/.test(value) ? Number(value) : 0;
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : undefined;
}

// 每个页面只维护当前设计器的连接。
let stopCurrentClient: (() => void) | undefined;
export function connectCurrentClient(options: ClientConnectOptions): () => void {
  stopCurrentClient?.();
  const stopConnection = connectClient(options);
  const stop = () => {
    window.removeEventListener('pagehide', stop);
    stopConnection();
    if (stopCurrentClient === stop) stopCurrentClient = undefined;
  };
  stopCurrentClient = stop;
  window.addEventListener('pagehide', stop, { once: true });
  return stop;
}
