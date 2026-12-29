import type { Attachment, CompactRecord, History, ToolCallRecord, TurnRecord, VersionFile, VersionRecord } from "../types";
import { restoreDisplayUserMessage } from "./restore-display-message";
import { normalizeAttachments } from "../types";

type SessionMessage = {
  id: number;
  role: "user" | "assistant" | "tool_call" | "tool_result" | "stopped" | "clear";
  text?: string;
  name?: string;
  arguments?: any;
  result?: any;
  callId?: string;
  tag?: string;
  terminal?: boolean;
  attachments?: string[];
  createdAt: string;
};

type SessionMessagesResponse = {
  messages: SessionMessage[];
  hasMore: boolean;
  oldestId: number;
  attachedNames?: string[];
};

/** 服务端消息时间（如 "2026/11/05 17:30:58"，按本地时区解析）转 Unix ms，解析失败兜底为当前时间。 */
function messageTimeToMs(value: string | undefined): number {
  const t = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(t) ? t : Date.now();
}

/**
 * 历史附件类型推断：messages 接口只回传文件名数组（无 mime），
 * 按扩展名区分「图片缩略图」与「文件名 chip」。
 */
const HISTORY_IMAGE_EXTENSIONS = new Set(["png", "jfif", "pjpeg", "jpeg", "pjp", "jpg", "webp", "gif"]);

function isImageAttachmentPath(path: string): boolean {
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  if (dot < 0) return false;
  return HISTORY_IMAGE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

/** appId 归一化：存在即字符串化，undefined/null → undefined（与 websocket-agent 同口径）。 */
function resolveAppId(v?: string | number): string | undefined {
  return v === undefined || v === null ? undefined : String(v);
}

/** 服务端的 arguments 可能是 JSON 字符串（也可能已是对象），统一解析成对象供工具卡片使用。 */
function parseToolArguments(value: unknown): any {
  if (value === null || value === undefined) return {};
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    // 解析失败沿用实时链路的 _argsRaw 约定，避免把原始串直接当对象用。
    return { _argsRaw: value };
  }
}

/** 翻页游标：turn.id 形如 "session-msg-42"（也可能直接是数字串），解析出消息 id；解析不了返回 undefined。 */
function parseMessageCursor(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const match = /^(?:session-msg-)?(\d+)$/.exec(value);
  return match ? Number(match[1]) : undefined;
}

/**
 * 为 tool_result 定位对应的工具调用记录：
 *   - 消息带 callId 时全 turn 精确匹配；
 *   - 服务端消息可能不带 callId，此时取「最早一个还没等到结果、且工具名一致」的
 *     pending 调用兜底（会话消息按序到达，结果通常紧随其调用）；再退而取最早
 *     的 pending 调用，尽量不让结果落空、工具卡一直转圈。
 */
function findResultTargetCall(turn: TurnRecord, message: SessionMessage): ToolCallRecord | undefined {
  if (message.callId) {
    for (let i = turn.iterations.length - 1; i >= 0; i -= 1) {
      const iter = turn.iterations[i];
      if ("type" in iter) continue;
      const call = iter.toolCalls.find((c) => c.callId === message.callId);
      if (call) return call;
    }
    return undefined;
  }
  let fallback: ToolCallRecord | undefined;
  for (const iter of turn.iterations) {
    if ("type" in iter) continue;
    for (const call of iter.toolCalls) {
      if (call.status !== "pending") continue;
      if (!fallback) fallback = call;
      if (message.name && call.name === message.name) return call;
    }
  }
  return fallback;
}

/**
 * 基于会话消息接口的历史记录读取实现。
 *
 * 只实现读接口：load / loadTurns 从 /api/v1/sessions/{sessionId}/messages 拉取，
 * 并把服务端消息列表转换为 TurnRecord[] 供 UI 展示和上下文重建。
 *
 * 写接口（append/update/clear/版本快照）故意不实现，因为历史写入仍由本地 IDBHistory 负责。
 */
export class SessionHTTPHistory implements History {
  readonly persistMode = "turn" as const;
  private baseUrl: string;
  private token: string | (() => string | undefined | null);
  private session: string | (() => string | undefined | null);
  private appId?: string | number;
  private getSessionId: () => string | undefined;

  /** 附件 blob 全部就位（或失败兜底）后触发一次，外部借此通知 UI 重渲染。 */
  onAttachmentsResolved?: () => void;

  /** 每次成功拉取一页消息后触发，供外部（Agent）同步 hasMore 分页状态。 */
  onPageLoaded?: (info: { hasMore: boolean; oldestId: number }) => void;

  /**
   * 本页开头、尚无 user 消息归属的孤儿消息（页窗口切在某个 turn 中间时产生）。
   * 由 messagesToTurns 转换时回填，Agent 在翻到更早分页后凭它把残段合并进完整 turn。
   */
  headOrphans: SessionMessage[] = [];
  /** headOrphans 所属会话；sessionId 变化时孤儿段作废，避免串会话。 */
  private lastOrphanSessionId?: string;

  constructor(options: {
    baseUrl: string;
    token: string | (() => string | undefined | null);
    session: string | (() => string | undefined | null);
    /** 应用 ID：HTTP 以 "appId" header 发送（与 token/session 同口径）。 */
    appId?: string | number;
    getSessionId?: () => string | undefined;
  }) {
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.token = options.token;
    this.session = options.session;
    this.appId = options.appId;
    this.getSessionId = options.getSessionId ?? (() => undefined);
  }

  /** 允许在创建对象后重新绑定 sessionId 来源。 */
  setGetSessionId(getter: () => string | undefined): void {
    this.getSessionId = getter;
  }

  private defaultHeaders(): Record<string, string> {
    const resolve = (v?: string | (() => string | undefined | null)) =>
      typeof v === "function" ? (v() ?? undefined) : v;
    const token = resolve(this.token);
    const session = resolve(this.session);
    const appId = resolveAppId(this.appId);
    return {
      ...(token ? { token } : {}),
      ...(session ? { session } : {}),
      ...(appId ? {'App-Id' :appId } : {}),
      "Content-Type": "application/json",
    };
  }

  async load(_key: string): Promise<TurnRecord[]> {
    const sessionId = this.getSessionId();
    const page = await this.fetchMessages();
    this.onPageLoaded?.({ hasMore: page.hasMore, oldestId: page.oldestId });
    // 服务端默认窗口可能切在 turn 中间：页首孤儿消息先转成 partial turn 上屏（不丢），
    // 翻页拿到 user 消息后由 Agent 凭 partialTurn 标记把残段合并进对应 turn。
    const messages = this.sortMessages([...this.takeHeadOrphans(sessionId), ...page.messages]);
    this.stashHeadOrphans(sessionId, messages);
    const turns = this.messagesToTurns(messages);
    this.hydrateAttachments(turns);
    return turns;
  }

  async loadTurns(
    _key: string,
    options: { after?: string; before?: string; limit?: number },
  ): Promise<{ turns: TurnRecord[]; hasMore: boolean }> {
    // 游标来自上一轮已渲染 turn 的 id（"session-msg-42" 形式）；纯数字串兼容直接传消息 id。
    const beforeId = parseMessageCursor(options.before);
    const afterId = parseMessageCursor(options.after);
    if ((options.before !== undefined && beforeId === undefined) ||
        (options.after !== undefined && afterId === undefined)) {
      console.warn(`[SessionHTTPHistory] unrecognized cursor, skip paging: before=${options.before} after=${options.after}`);
      return { turns: [], hasMore: false };
    }
    const sessionId = this.getSessionId();
    const page = await this.fetchMessages({
      beforeId,
      limit: options.limit ?? 50,
    });
    this.onPageLoaded?.({ hasMore: page.hasMore, oldestId: page.oldestId });
    // beforeId 游标把窗口对齐在消息边界：残段 turn 的最后一条消息 id 等于 beforeId，
    // 不会被排除在窗口外。它必须拼回本页参与转换，才能归属本页找到的 user（并把
    // user 之前仍无归属的前缀继续留给下一页）。fetch 后已由 beforeId 重建 id，
    // 覆盖 takeHeadOrphans 空化 lastOrphanSessionId 的影响。
    const messages = this.sortMessages([...this.takeHeadOrphans(sessionId), ...page.messages]);
    this.stashHeadOrphans(sessionId, messages);
    let turns = this.messagesToTurns(messages);
    if (afterId !== undefined) {
      turns = turns.filter((turn) => {
        const id = parseMessageCursor(turn.id);
        return id !== undefined && id > afterId;
      });
    }
    this.hydrateAttachments(turns);
    return { turns, hasMore: page.hasMore };
  }

  private async fetchMessages(params?: { beforeId?: number; limit?: number }): Promise<SessionMessagesResponse> {
    const sessionId = this.getSessionId();
    if (!sessionId) return { messages: [], hasMore: false, oldestId: 0 };
    const query = new URLSearchParams();
    if (params?.beforeId !== undefined) query.set("beforeId", String(params.beforeId));
    if (params?.limit !== undefined) query.set("limit", String(params.limit));
    const queryString = query.toString();
    const url = `${this.baseUrl}/api/v1/sessions/${encodeURIComponent(sessionId)}/messages${queryString ? `?${queryString}` : ""}`;
    const res = await fetch(url, { headers: this.defaultHeaders() });
    if (!res.ok) {
      console.warn(`[SessionHTTPHistory] fetch messages failed: ${res.status} ${res.statusText}`);
      return { messages: [], hasMore: false, oldestId: 0 };
    }
    return (await res.json()) as SessionMessagesResponse;
  }

  /**
   * 把消息列表转换为 turn 列表。
   *
   * 归属规则：一条 user 消息开启一个 turn，其后的 assistant/tool_call/tool_result/
   * stopped 都归属该 turn，直到下一条 user 出现。
   *
   * 页首孤儿兜底：分页窗口可能切在 turn 中间（user 消息在更早分页），此时不再
   * 丢弃无归属消息，而是先建一个 partial turn 占位（userText 为空串、partialTurn
   * 标记），翻页拿到 user 消息后由 Agent 合并并移除占位。孤儿段内的 tool_result
   * 若配不到对应 tool_call（调用在更早分页），结果文本仍会缺失——服务端窗口
   * 天然跨页，这里只保证"消息不丢"。
   */
  private messagesToTurns(messages: SessionMessage[]): TurnRecord[] {
    const turns: TurnRecord[] = [];
    let current: TurnRecord | undefined;

    for (const message of messages) {
      if (message.role === "clear") {
        if (current) turns.push(current);
        current = undefined;
        const time = messageTimeToMs(message.createdAt);
        turns.push({
          id: `session-msg-${message.id}`,
          contextClear: message.text || "模型上下文已清空",
          startTime: time,
          endTime: time,
          userText: "",
          userAttachments: [],
          iterations: [],
          status: "success",
        });
      } else if (message.role === "user") {
        if (current) turns.push(current);
        // 服务端只存发给模型的组装文本(<user_query> + 引用块),需还原为展示格式,
        // 刷新后 UI 才能按 chip 样式渲染(与实时消息一致)。
        const restored = restoreDisplayUserMessage(message.text ?? "");
        current = {
          id: `session-msg-${message.id}`,
          startTime: messageTimeToMs(message.createdAt),
          userText: restored.userText,
          // 原始组装文本保留在 userFormattedText,供 retry 重发模型消息时使用
          ...(restored.userText !== message.text ? { userFormattedText: message.text } : {}),
          ...(restored.chips ? { meta: { chips: restored.chips } } : {}),
          // messages 接口只回传文件名数组，按扩展名区分子类型：
          // 图片先转 uploading 占位，由 hydrateAttachments 异步下载后原地替换为 blob URL；
          // 非图片直接渲染文件名 chip（uploading=false 跳过下载），url 保留供溯源。
          // 历史回填走 normalizeAttachments 兜底（filename/mime/size 必填规范）
          userAttachments: normalizeAttachments((message.attachments ?? []).map((path) => {
            const filename = path.split("/").pop() ?? "";
            if (isImageAttachmentPath(path)) {
              return {
                type: "image",
                content: "",
                uploading: true,
                filename,
                url: path, // 原始相对路径保留在 url，供下载与溯源
              };
            }
            return {
              type: "file",
              filename,
              url: path, // 原始相对路径保留在 url，供下载与溯源
            };
          })),
          iterations: [{
            content: "",
            toolCalls: [],
            startTime: messageTimeToMs(message.createdAt),
          }],
          status: "success",
        };
      } else if (message.role === "assistant") {
        if (!current) current = this.createPartialTurn(message);
        const time = messageTimeToMs(message.createdAt);
        const last = current.iterations[current.iterations.length - 1];
        // 正文只归属最后一个 iter；若它已有内容或工具调用（说明这段正文是工具之后
        // 才产出的新 LLM 输出），另起新 iter——分段规则与实时链路 appendDelta 保持
        // 一致。否则多条正文会互相覆盖（只显示最后一条），且同一 iter 的 content
        // 会渲染在 toolCalls 之前，工具卡错位到整轮消息末尾。
        if (!last || "type" in last || last.content || last.toolCalls.length > 0) {
          current.iterations.push({ content: "", toolCalls: [], startTime: time });
        }
        const iter = current.iterations[current.iterations.length - 1];
        if (iter && !("type" in iter)) {
          iter.content = message.text ?? "";
          iter.endTime = time;
        }
      } else if (message.role === "tool_call") {
        if (!current) current = this.createPartialTurn(message);
        const iter = current.iterations[current.iterations.length - 1];
        if (iter && !("type" in iter)) {
          iter.toolCalls.push({
            callId: message.callId ?? String(message.id),
            name: message.name ?? "",
            args: parseToolArguments(message.arguments),
            status: "pending",
            execStartTime: messageTimeToMs(message.createdAt),
            execEndTime: 0,
          });
        }
      } else if (message.role === "tool_result") {
        if (!current) current = this.createPartialTurn(message);
        const call = findResultTargetCall(current, message);
        if (call) {
          const success = message.result !== undefined && message.result !== null && !(message.result instanceof Error);
          call.status = success ? "success" : "error";
          call.result = success ? { output: String(message.result) } : undefined;
          call.error = success ? undefined : String(message.result);
          call.execEndTime = messageTimeToMs(message.createdAt);
        }
      } else if (message.role === "stopped") {
        if (!current) current = this.createPartialTurn(message);
        current.status = "abort";
        current.endTime = messageTimeToMs(message.createdAt);
        const iter = current.iterations[current.iterations.length - 1];
        if (iter && !("type" in iter)) {
          iter.endTime = messageTimeToMs(message.createdAt);
        }
      }
    }

    if (current) turns.push(current);

    // 兜底：历史接口返回的都是已结束的回合，给每个没有 endTime 的 turn 补上结束时间，
    // 避免 UI 层 `!turn.endTime && turn.status === "success"` 将其误判为 pending。
    // 用 startTime 兜底而非 Date.now()：startTime 已是真实时间，用 now 会把耗时撑成"从消息创建到现在"。
    for (const turn of turns) {
      if (!turn.endTime) {
        turn.endTime = turn.startTime;
      }
      const iter = turn.iterations[turn.iterations.length - 1];
      if (iter && !("type" in iter) && !iter.endTime) {
        iter.endTime = iter.startTime;
      }
    }

    return turns;
  }

  /** 归属关系依赖消息顺序（user 锚点在前），防御性按 id 升序排一次，不信任服务端返回顺序。 */
  private sortMessages(messages: SessionMessage[]): SessionMessage[] {
    return [...messages].sort((a, b) => a.id - b.id);
  }

  /** 取出上一页残留的页首孤儿消息（其 user 在更早分页），取后清空待本轮重新计算。 */
  private takeHeadOrphans(sessionId: string | undefined): SessionMessage[] {
    const orphans = this.headOrphans;
    // sessionId 变化（重建会话/清空）视为旧孤儿全部作废。
    if (!sessionId || this.lastOrphanSessionId !== sessionId) return [];
    return orphans;
  }

  /** 记录本轮消息里第一条 user 之前的孤儿段，供下次翻更早分页时拼接合并。 */
  private stashHeadOrphans(sessionId: string | undefined, messages: SessionMessage[]): void {
    this.lastOrphanSessionId = sessionId;
    const index = messages.findIndex((message) => message.role === "user" || message.role === "clear");
    this.headOrphans = index < 0 ? messages : messages.slice(0, index);
  }

  /**
   * 页首孤儿消息兜底成"残段 turn"：userText 必须是空串（UI 的 chips 预览对
   * userText 直接调 includes，不能给 undefined）；id 取首条孤儿消息 id，稳定且
   * 唯一——翻页游标（beforeId）、跨页去重、React key 都依赖它。
   */
  private createPartialTurn(message: SessionMessage): TurnRecord {
    const time = messageTimeToMs(message.createdAt);
    return {
      id: `session-msg-${message.id}`,
      startTime: time,
      userText: "",
      userAttachments: [],
      iterations: [{ content: "", toolCalls: [], startTime: time }],
      status: "success",
      partialTurn: true,
    };
  }

  /**
   * 延迟水合历史附件：把 messagesToTurns 产出的 uploading 占位下载成 blob URL。
   *
   * 同步返回、内部异步执行，不阻塞 turn 首屏渲染；下载完成后原地 mutate 附件对象，
   * 全部 settle 后触发一次 onAttachmentsResolved，外部借此通知 UI 重渲染
   * （turn 对象在 agent.turns 与 UI 间共享引用，mutate 对 UI 可见）。
   * blob URL 不主动 revoke：附件需在整个会话期间可渲染/预览，页面关闭时自动回收。
   */
  private hydrateAttachments(turns: TurnRecord[]): void {
    const sessionId = this.getSessionId();
    // 按 url（相对路径）去重：同一文件被多条消息引用时只下载一次，共享同一 blob URL。
    const byPath = new Map<string, Attachment[]>();
    for (const turn of turns) {
      for (const att of turn.userAttachments ?? []) {
        if (!att.uploading || !att.url) continue;
        const list = byPath.get(att.url);
        if (list) list.push(att);
        byPath.set(att.url, list ?? [att]);
      }
    }
    if (byPath.size === 0) return;

    if (!sessionId) {
      console.warn("[SessionHTTPHistory] skip attachment hydration: no sessionId");
      for (const atts of byPath.values()) {
        for (const att of atts) att.uploading = false;
      }
      this.onAttachmentsResolved?.();
      return;
    }

    const downloads = [...byPath].map(async ([path, atts]) => {
      try {
        const { url, type } = await this.downloadSessionFile(sessionId, path);
        for (const att of atts) {
          att.content = url;
          if (type && !att.mime) att.mime = type;
          att.uploading = false;
        }
      } catch (error) {
        // 失败兜底：停止占位转圈，不抛错。
        console.warn(`[SessionHTTPHistory] attachment download failed: ${path}`, error);
        for (const att of atts) att.uploading = false;
      }
    });
    void Promise.allSettled(downloads).then(() => {
      this.onAttachmentsResolved?.();
    });
  }

  /** 下载会话文件并转成 blob URL（接口需鉴权，不能直接当 <img src>）。失败时抛错。 */
  private async downloadSessionFile(
    sessionId: string,
    path: string,
  ): Promise<{ url: string; type: string }> {
    const query = new URLSearchParams({ path });
    const url = `${this.baseUrl}/api/v1/sessions/${encodeURIComponent(sessionId)}/files/download?${query.toString()}`;
    const res = await fetch(url, { headers: this.defaultHeaders() });
    if (!res.ok) {
      throw new Error(`${res.status} ${res.statusText}`);
    }
    const blob = await res.blob();
    return { url: URL.createObjectURL(blob), type: blob.type };
  }

  // ── 写接口：本实现只读，写操作交给本地 IDBHistory ──────────────────────────

  async append(_key: string, _record: TurnRecord): Promise<void> {
    // no-op：历史写入仍走本地 IDBHistory
  }

  async update(_key: string, _turnId: string, _patch: Partial<TurnRecord>): Promise<void> {
    // no-op
  }

  async clear(_key: string): Promise<void> {
    // no-op
  }

  async import(_key: string, _turns: TurnRecord[]): Promise<void> {
    // no-op
  }

  async loadCompact(_key: string): Promise<CompactRecord | null> {
    return null;
  }

  async saveCompact(_key: string, _record: CompactRecord): Promise<void> {
    // no-op
  }

  // ── 版本快照：本实现不支持 ──────────────────────────────────────────────────

  async listVersions(_key: string, _params: { pageSize: number; pageNum: number }): Promise<{ total: number; list: VersionRecord[] }> {
    return { total: 0, list: [] };
  }

  async addVersion(_key: string, _record: VersionRecord, _files: VersionFile[]): Promise<void> {
    // no-op
  }

  async getVersion(_versionId: string): Promise<VersionRecord | null> {
    return null;
  }

  async updateVersion(_versionId: string, _patch: Partial<Pick<VersionRecord, "summary">>): Promise<void> {
    // no-op
  }

  async getVersionFiles(_versionId: string): Promise<VersionFile[]> {
    return [];
  }
}
