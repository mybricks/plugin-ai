import React, { useEffect, useRef, useState, useImperativeHandle, forwardRef, useCallback, useMemo } from "react"
import classNames from "classnames";
import { toast } from "sonner";
import { Loading, Plus, Send } from "../icons";
import { Popup } from "../popup";
import { AttachmentsList } from "../attachments";
import { abbreviateFileName } from "../attachments/attachmentMeta";
import type { Attachment as AttachmentItem } from "../attachments";
import { Connector, Check } from "../icons";
import type { MentionProvider } from "../types";
import { ChatMode, type ChatModeType } from "../chat-mode";
import { ModelSelector } from "../model-selector";
import type { ModelSelectorProps } from "../model-selector";
import type { QueueItem } from "../../../context/queue";
import { context } from "../../../context";
import { lang } from "../../../i18n";
import type { SendToAgentParams } from "../../../sandbox";
import { triggerChipRemove } from "../../../sandbox/chip-remove";
import type { AgentMode, ChatChipDef, ChatChipInstance } from "../../../../../agent/src";
import { removeLeadingPlaceholderBreakBeforeChip } from "./utils";
import { createChatChipId } from "../../../utils/chip-id";
import { readMchipClipboard } from "./mchip-clipboard";
import {
  unmountChipContainer,
  createChipContainer,
  updateChipContainer,
  updateChipWrapperSpacing,
  measureEditorContent,
  removeChipFromEditor,
  fileChipDef,
} from "./chip";
import { getAdjacentSenderInlineToken, removeSenderInlineToken } from "./inline-token";
import { focusEditorAtEnd, getEditorTextCaret } from "./editor-selection";
import { insertSlashTemplateToken, readSlashMenuInput, selectSlashTemplateCommand, clearSlashTrigger } from "./slash-editor";
import { serializeCopiedSenderContent, serializeSenderContent } from "./sender-serialization";
import {
  isSupportedImageFile,
  readFileToBase64,
  getImageSize,
  resolveFileRoute,
  FILE_CHIP_TYPE,
  toFileChipData,
  MAX_IMAGE_SIZE_MB,
  MAX_IMAGE_SIZE_BYTES,
  MAX_ATTACHMENT_SIZE_MB,
  MAX_ATTACHMENT_SIZE_BYTES,
  SUPPORTED_FILE_ACCEPT,
  SUPPORTED_IMAGE_LABEL,
} from "./upload";
import {
  applyFileProcessors,
  processFileDefault,
  processFileInSandbox,
} from "./attach-processor";
import {
  MentionMenu,
  buildRootMentionSections,
  createFileMentionEntry,
  flattenMentionItems,
  flattenMentionSections,
  toMentionEntries,
  MENTION_SECTION_MAX_ENTRIES,
  type MentionMenuEntry,
  type MentionMenuSection,
} from "./mention";
import type { AttachProcessor, FileContent } from "../../../content-limits";
import { CodeAgent, parseMbsTemplateRecord } from "../../../../../agent/src";
import { useSlashMenu } from "./slash-menu";
import type { SenderPromptTemplateSlashCommand, SenderSlashCommand } from "./slash-command";
import { resolvePromptTemplateSlashCommand } from "./slash-protocol";
import { handleListNavigationKeyDown } from "../menu-keyboard";
import css from "./index.less"

// ─── 全局鼠标位置追踪（模块级单例，供飞行动画读取起点）────────────────────────────

let _lastMouseX = -1;
let _lastMouseY = -1;
if (typeof window !== 'undefined') {
  window.addEventListener('mousemove', (e) => {
    _lastMouseX = e.clientX;
    _lastMouseY = e.clientY;
  }, { passive: true });
}

/**
 * 从鼠标最后落点发射一个幽灵胶囊飞向目标 DOM 元素，模拟"加入购物车"的抛物线动画。
 * onLanded 在动画结束时回调。
 */
function flyToTarget(targetEl: HTMLElement, label: string, onLanded: () => void) {
  const startX = _lastMouseX;
  const startY = _lastMouseY;

  // 鼠标位置未捕获时（-1）退化为直接回调，不播放飞行动画
  if (startX < 0 || startY < 0) {
    onLanded();
    return;
  }

  const targetRect = targetEl.getBoundingClientRect();
  const targetX = targetRect.left + targetRect.width / 2;
  const targetY = targetRect.top + 12;

  // ── 外层 wrapper 控制 X 轴匀速平移 ──
  const wrapper = document.createElement('div');
  wrapper.style.cssText = [
    'position:fixed',
    'left:0',
    'top:0',
    'z-index:99999',
    'pointer-events:none',
    `transform:translate3d(${startX}px,${startY}px,0)`,
    'transition:transform 0.55s linear',
    'will-change:transform',
  ].join(';');

  // ── 内层 chip 控制 Y 轴抛物线 + 缩放 + 透明度 ──
  const chip = document.createElement('div');
  const displayLabel = label.length > 12 ? `${label.slice(0, 12)}…` : label;
  chip.textContent = `+ ${displayLabel}`;
  chip.style.cssText = [
    'padding:3px 10px',
    'background:var(--mybricks-color-primary,#FA6400)',
    'color:#fff',
    'border-radius:999px',
    'font-size:11px',
    'line-height:18px',
    'white-space:nowrap',
    'box-shadow:0 3px 10px rgba(250,100,0,0.35)',
    'transform:translate3d(0,0,0) scale(1)',
    'opacity:1',
    // Y 轴用 ease-in（先慢后快，模拟重力加速落地）
    'transition:transform 0.55s cubic-bezier(0.4,0,1,1),opacity 0.55s ease-in',
    'will-change:transform,opacity',
  ].join(';');

  wrapper.appendChild(chip);
  document.body.appendChild(wrapper);

  // 强制重绘，保证初始状态被浏览器记录
  wrapper.getBoundingClientRect();

  // 设置终点：X 轴 wrapper 平移到目标，Y 轴 chip 内部平移
  const deltaX = targetX - startX;
  const deltaY = targetY - startY;

  wrapper.style.transform = `translate3d(${startX + deltaX}px,${startY}px,0)`;
  chip.style.transform = `translate3d(0,${deltaY}px,0) scale(0.3)`;
  chip.style.opacity = '0';

  const DURATION = 560;
  setTimeout(() => {
    try { document.body.removeChild(wrapper); } catch (_) { }
    onLanded();
  }, DURATION);
}

// ─── PendingQueue ─────────────────────────────────────────────────────────────

export const PendingQueue = ({
  queue,
  onRemove,
  onSendNow,
  onEdit,
  compact = false,
}: {
  queue: QueueItem[];
  onRemove?: (id: string) => void;
  onSendNow?: (id: string) => void;
  onEdit?: (item: QueueItem) => void;
  compact?: boolean;
}) => {
  if (!queue.length) return null;
  return (
    <div className={classNames(css.pendingQueue, { [css.pendingQueueMini]: compact })}>
      <div className={css.pendingQueueHeader}>
        <span className={css.pendingQueueCount}>{lang.sender.queuedMessages(queue.length)}</span>
      </div>
      <div className={classNames(css.pendingQueueList, { [css.miniList]: compact })}>
        {queue.map((item, index) => (
          <div key={item.id} className={css.pendingQueueItem}>
            <span className={css.pendingQueueIndex}>{index + 1}</span>
            <div className={css.pendingQueueContent}>
              {item.params?.focus && (item.params.focus.focusArea || item.params.focus.title) && (
                <span className={css.pendingQueueFocus}>
                  <span className={css.pendingQueueFocusArea}>
                    "{item.params.focus.focusArea?.title || item.params.focus.title}"
                  </span>
                </span>
              )}
              <span className={css.pendingQueueMsg}>{item.message || lang.sender.message(index + 1)}</span>
              {item.attachments && item.attachments.length > 0 && (
                <span className={css.pendingQueueBadge}>{lang.sender.attachments(item.attachments.length)}</span>
              )}
            </div>
            <div className={css.pendingQueueActions}>
              {/* {onSendNow && (
                <button
                  className={css.pendingQueueSend}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSendNow(item.id);
                  }}
                  data-mybricks-tip={lang.sender.sendNowQueued()}
                  aria-label={lang.sender.sendNowQueued()}
                >
                  <svg viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg" fill="currentColor"><path d="M86 896L981 512 86 128l-1 299 640 85-640 85z" /></svg>
                </button>
              )} */}
              {onEdit && (
                <button
                  className={css.pendingQueueEdit}
                  onClick={(e) => {
                    e.stopPropagation();
                    onEdit(item);
                  }}
                  data-mybricks-tip={lang.sender.editQueued()}
                  aria-label={lang.sender.editQueued()}
                >
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"></path></svg>
                </button>
              )}
              <button
                className={css.pendingQueueDel}
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove?.(item.id);
                }}
                data-mybricks-tip={lang.sender.remove()}
                aria-label={lang.sender.remove()}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

// ─── 剪贴板文本提取 ──────────────────────────────────────────────────────────

function getClipboardText(data: DataTransfer): string {
  const plain = data.getData('text/plain');
  let text = plain;
  if (!text) {
    const html = data.getData('text/html');
    if (!html) return '';
    const doc = new DOMParser().parseFromString(html, 'text/html');
    text = doc.body.innerText || doc.body.textContent || '';
  }
  // Windows 剪贴板普遍是 CRLF：execCommand("insertText") 只按 \n 拆块，
  // \r 会残留成文本节点进入发送内容，这里统一归一化为 \n。
  return text.replace(/\r\n?/g, "\n");
}

// ─── SenderProps ─────────────────────────────────────────────────────────────

export interface SenderAbovePanel {
  key: string;
  content: React.ReactNode;
}

type SenderAppendInputParams = string | SendToAgentParams | { message: string; meta?: { chips?: ChatChipInstance[] }; animation?: boolean };

interface SenderSerializedInput {
  /** 输入框当前文本（含 [[chip:id]] 占位符） */
  message: string;
  /** 当前 chat chip 实例列表 */
  chips: ChatChipInstance[];
}

interface SenderConnectorOption {
  id: string;
  name: string;
  description?: string;
}

interface SenderActionPrefixRenderContext {
  /** 当前输入框是否有文本/chip 内容 */
  hasInput: boolean;
  /** 当前输入框文本（默认 focus 内容串匹配时为 null） */
  inputContent: string | null;
  /** Sender 是否处于不可发送状态 */
  disabled: boolean;
}

interface SenderProps {
  onSend: (message: {
    message: string;
    attachments: AttachmentItem[];
    chips?: ChatChipInstance[];
    mode?: AgentMode;
    [key: string]: any;
  }) => void;
  loading?: boolean;
  placeholder?: string;
  /** 命中默认 focus 内容串时展示的 placeholder，不传则复用普通 placeholder。 */
  defaultFocusPlaceholder?: string;
  attachmentsPrompt?: string;
  disabled?: boolean;
  onBlur?: () => void;
  mode?: "mention"
  chatMode?: ChatModeType;
  /** 当前 agent 实际可用的模式集合；缺省时下拉会展示全部内置模式。 */
  availableChatModes?: NonNullable<ChatModeType>[];
  onChatModeChange?: (chatMode: ChatModeType) => void;
  /** 输入框风格：compact（紧凑，默认）| loose（松散，padding 更大）| bubble（悬浮气泡，最紧凑，无附件按钮）*/
  variant?: 'compact' | 'loose' | 'bubble';
  /** 是否展示附件上传入口（+ 号），默认 true */
  showAttachments?: boolean;
  /**
   * 非图片文件的手动上传路由：
   * - 'chip'（默认）：走 file chip 流程，文件内容内联进消息（本地 CodeAgent 等场景）
   * - 'attachment'：走附件流程，随消息发送并由远程通道统一上传会话文件（WebSocketAgent）
   */
  nonImageRoute?: "chip" | "attachment";
  /** 自定义图片上传函数，返回 CDN URL；不传则使用 base64 */
  onUpload?: (file: File) => Promise<string>;
  onStop?: () => void;
  pendingQueue?: QueueItem[];
  onRemoveFromQueue?: (id: string) => void;
  /** 插队：中止当前请求并立即发送指定排队消息。 */
  onSendNowFromQueue?: (id: string) => void;
  /** 阻塞式工具等待用户操作时，收起输入框并显示紧凑队列栏。 */
  blocking?: boolean;
  /** 输入框上方的 focus 信息渲染（mention 区域展示） */
  renderFocus?: () => React.ReactNode;
  /** 在 Sender 顶部渲染一组 panel，Sender 负责统一外壳与分割线 */
  abovePanels?: SenderAbovePanel[];
  /** 在发送按钮左侧插入自定义操作（如「追加到对话」按钮），不影响发送按钮本身 */
  renderActionPrefix?: (context: SenderActionPrefixRenderContext) => React.ReactNode;
  /**
   * ⚠️ 试验性 API，后续版本将移除。
   * 在附件上传按钮之后插入自定义渲染内容。
   */
  renderAttachmentSuffix?: () => React.ReactNode;
  /** 自定义根元素类名，用于外部覆盖样式 */
  className?: string;
  /** 模型选择器配置 */
  modelSelector?: ModelSelectorProps["modelSelector"];
  /**
   * Chat chip 类型注册表（从 agent.getChipTypes() 获取）。
   * 用于在输入框中渲染 chip。
   */
  chipTypes?: ChatChipDef[];
  /**
   * 自定义 mention 注册源。
   * - 点击 + 号时展示 provider/menu
   * - 输入 @ 时搜索 provider items
   * - 选中后插入 ChatChipInstance，发送前由对应 ChatChipDef.format 转为模型上下文
   */
  mentions?: MentionProvider[];
  /** Commands discovered by ChatPanel from the active CodeAgent plugins. */
  slashCommands?: SenderSlashCommand[];
  /**
   * 连接器选择配置（受控对象）。
   * - 在输入框左下角渲染一个连接器下拉按钮
   * - 用户多选后，通过 onChange 通知外部；外部负责把选中连接器元数据写入 variables
   */
  mcpConnectors?: {
    options: SenderConnectorOption[];
    selected: string[];
    onChange: (selected: string[]) => void;
  };
  /**
   * 判断当前输入是否是默认 focus 内容串。
   * Sender 不理解具体 prefix/chip 结构，只根据返回值决定 placeholder 是否后移展示。
   */
  matchDefaultFocusContent?: (input: SenderSerializedInput) => boolean;
  /**
   * 是否将模式选择器和模型选择器渲染在 renderFocus / 附件区域下方、输入框上方。
   * 默认 false（渲染在底部 editorAction 左区）。
   */
  selectorRenderInTop?: boolean;
  /**
   * 附件前置处理器列表。
   * 按顺序匹配，命中第一个即执行，不继续匹配后续处理器。
   * - type: "file"  → match 测文件名，process 接收 File，返回转换后的 File / FileContent / FileReference
   *   File / FileContent 会在发送前进入内置主处理；FileReference 会直接作为最终引用。
   * - type: "link"  → match 测完整 URL，process 接收 LinkAttachment，返回转换后的 LinkAttachment
   * 图片（image/*）始终走 attachment 流程，不受此配置影响。
   */
  attachProcessors?: AttachProcessor[];
  /**
   * 当前 agent 实例（由 ChatPanel 传入）。
   * Sender 内部用于判断是否为 CodeAgent，以决定走 processFileInSandbox 还是 processFileDefault。
   */
  agent?: import("../../../../../agent/src").CodeAgent;
}

interface SenderRef {
  focus: () => void;
  /** 当前输入框是否可以被外部自动追加内容 */
  canAppendInput: () => boolean;
  /**
   * 当前输入框是否可同步默认 focus 内容。
   *
   * 默认 focus 内容在面板隐藏期间也需要保持最新；因此仅要求编辑器已挂载，
   * 不要求其当前具有可见布局。
   */
  canSyncFocusContent: () => boolean;
  /**
   * 向输入框追加内容。
   * - string / SendToAgentParams：纯文本追加（兼容旧用法）
   * - { message, meta }：message 中可含 [[chip:id]] 占位符，
   *   meta.chips 提供对应实例，appendInput 内部会将占位符渲染成 chip span。
   */
  appendInput: (params: SenderAppendInputParams) => void;
  /** 获取输入框当前草稿内容（文本 + 附件 + chips） */
  getInput: () => {
    /** 输入框当前文本（含 [[chip:id]] 占位符） */
    message: string;
    /** 当前附件列表（含上传中的占位项） */
    attachments: AttachmentItem[];
    /** 当前 chat chip 实例列表 */
    chips: ChatChipInstance[];
  };
  /** 清空输入框内容和附件 */
  clear: () => void;
  /**
   * 在当前光标位置插入一个 chat chip。
   * chipTypes prop 中必须有对应 type 的注册，否则只展示 label。
   */
  insertChip: (instance: ChatChipInstance) => void;
  /** 替换当前输入框内容为新的默认 focus 内容串，不清空附件。 */
  replaceFocusContent: (params: Exclude<SenderAppendInputParams, string>) => void;
  /** 清空当前输入框文本/chip，不清空附件。 */
  clearFocusContent: () => void;
}

// ─── Sender ───────────────────────────────────────────────────────────────────

const Sender = forwardRef<SenderRef, SenderProps>((props, ref) => {
  const {
    loading, placeholder = lang.sender.placeholder(), defaultFocusPlaceholder, disabled,
    onBlur, attachmentsPrompt, mode, chatMode, availableChatModes, onChatModeChange,
    variant = 'compact', onUpload, onStop, pendingQueue, onRemoveFromQueue, onSendNowFromQueue, blocking = false,
    renderFocus, abovePanels, renderActionPrefix, renderAttachmentSuffix,
    modelSelector, className, chipTypes = [], matchDefaultFocusContent,
    selectorRenderInTop = false,
    showAttachments = true,
    nonImageRoute = "chip",
    attachProcessors,
    agent,
    mentions: mentionProviders = [],
    mcpConnectors: connectorConfig,
    slashCommands = [],
  } = props;

  const isBubble = variant === 'bubble';
  const containerRef = useRef<HTMLDivElement>(null);
  const inputEditorRef = useRef<HTMLDivElement>(null);
  const [isComposing, setIsComposing] = useState(false);
  const [inputContent, setInputContent] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [mentionMenuOpen, setMentionMenuOpen] = useState(false);
  const [mentionMenuTitle, setMentionMenuTitle] = useState(lang.sender.addContext());
  const [mentionMenuSections, setMentionMenuSections] = useState<MentionMenuSection[]>([]);
  const [mentionMenuLoading, setMentionMenuLoading] = useState(false);
  const [mentionMenuMode, setMentionMenuMode] = useState<"plus" | "trigger">("plus");
  const [mentionAnchorRect, setMentionAnchorRect] = useState<DOMRect | null>(null);
  const [mentionMenuMaxWidth, setMentionMenuMaxWidth] = useState<number | undefined>(undefined);
  const [mentionHighlightIndex, setMentionHighlightIndex] = useState(0);
  const [connectorMenuOpen, setConnectorMenuOpen] = useState(false);
  /** 防止 dragLeave 在子元素之间移动时误触发，通过计数器追踪真正的进出 */
  const dragCounterRef = useRef(0);
  const processingSendRef = useRef(false);

  /** chat chip 实例 Map：id → ChatChipInstance */
  const chipMapRef = useRef<Map<string, ChatChipInstance>>(new Map());
  /** chip 容器 wrapper DOM 引用：id → HTMLSpanElement（直接持有，无需 DOM 搜索） */
  const chipWrapperMapRef = useRef<Map<string, HTMLSpanElement>>(new Map());
  /** 当前正在 applyFileProcessors 处理中的 chip id 集合 */
  const loadingChipIdsRef = useRef<Set<string>>(new Set());
  const [hasLoadingChips, setHasLoadingChips] = useState(false);
  const pendingFileMapRef = useRef<Map<string, File | FileContent>>(new Map());
  const mentionTriggerRangeRef = useRef<Range | null>(null);
  const mentionMenuRequestRef = useRef(0);
  /** 展开分类为扁平条目，供键盘导航按整体索引移动/选中，索引顺序与渲染顺序一致。 */
  const mentionMenuFlatEntries = useMemo(
    () => flattenMentionSections(mentionMenuSections),
    [mentionMenuSections],
  );
  const selectMentionEntryRef = useRef<(entry: MentionMenuEntry) => void | Promise<void>>(() => {});
  const uploadAttachmentRef = useRef<() => void>(() => {});
  const mentionFileInputRef = useRef<HTMLInputElement>(null);

  /** 默认 focus 内容串的整体尺寸，用于把 placeholder 推到内容串后面。 */
  const [defaultFocusContentSize, setDefaultFocusContentSize] = useState<{ width: number; height: number } | null>(null);
  const [isDefaultFocusContent, setIsDefaultFocusContent] = useState(false);
  const currentPlaceholder = isDefaultFocusContent
    ? (defaultFocusPlaceholder ?? placeholder)
    : placeholder;
  const hasCustomMentions = mentionProviders.length > 0;

  /**
   * 内置 fileChipDef 合并到 chipTypes 里，确保 sender 内部能正确渲染文件 chip。
   * 外部传入相同 type 的 def 时，外部优先（放后面 Map 会覆盖）。
   */
  const allChipTypes = [fileChipDef, ...chipTypes, ...mentionProviders.map((provider) => provider.chip)];
  const notifyChipRemove = useCallback((chip: ChatChipInstance | undefined) => {
    if (!chip || !agent?.key) return;
    triggerChipRemove(agent.key, chip);
  }, [agent?.key]);

  /** chipTypes 的 Map 形式（type → def），方便查找 */
  const chipTypesMapRef = useRef<Map<string, ChatChipDef>>(new Map());
  useEffect(() => {
    chipTypesMapRef.current = new Map(allChipTypes.map(def => [def.type, def]));
  }, [chipTypes, mentionProviders]);

  /** 根据当前 editor DOM 同步 inputContent 状态 */
  const syncInputContent = useCallback(() => {
    if (!inputEditorRef.current) return;
    const editor = inputEditorRef.current;
    removeLeadingPlaceholderBreakBeforeChip(editor);
    updateChipWrapperSpacing(editor);
    const { message, chips } = serializeSenderContent(editor, chipMapRef.current);
    const nextIsDefaultFocusContent = !!message && !!matchDefaultFocusContent?.({ message, chips });
    setIsDefaultFocusContent(nextIsDefaultFocusContent);
    setInputContent(nextIsDefaultFocusContent ? null : message || null);

    if (!nextIsDefaultFocusContent) {
      setDefaultFocusContentSize(null);
      return;
    }

    const measuredNow = measureEditorContent(editor);
    setDefaultFocusContentSize((prev) => measuredNow ?? prev);

    requestAnimationFrame(() => {
      if (!inputEditorRef.current) return;
      const nextInput = serializeSenderContent(inputEditorRef.current, chipMapRef.current);
      if (!nextInput.message || !matchDefaultFocusContent?.(nextInput)) {
        setIsDefaultFocusContent(false);
        setDefaultFocusContentSize(null);
        return;
      }
      const next = measureEditorContent(inputEditorRef.current);
      setDefaultFocusContentSize(next ?? measuredNow);
    });
  }, [matchDefaultFocusContent]);

  const triggerReceiveAnimation = useCallback((label?: string) => {
    // 队列与输入区共享 Sender 根节点；阻塞时仅隐藏输入区，动画始终落到同一容器。
    const target = containerRef.current;
    if (!target) return;

    const doLand = () => {
      target.classList.add(css.receivingBounce);
      target.classList.add(css.receivingGlow);
      setTimeout(() => target.classList.remove(css.receivingBounce), 450);
      setTimeout(() => target.classList.remove(css.receivingGlow), 1400);
      target.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    };

    flyToTarget(target, label ?? '内容', doLand);
  }, []);

  const appendInput = useCallback((params: SenderAppendInputParams) => {
    // 外部注入的文本可能带 CRLF（Windows 剪贴板链路），统一归一化成 \n
    const content = (typeof params === "string" ? params : params.message ?? "")
      .replace(/\r\n?/g, "\n");
    const nextAttachments = typeof params === "string"
      ? undefined
      : (params as SendToAgentParams).attachments?.map((attachment: any) => (
        attachment?.type === "file"
          ? {
            type: "file" as const,
            content: attachment.content,
            filename: attachment.filename ?? attachment.title ?? "",
            mime: attachment.mime,
            size: attachment.size ?? 0,
          }
          : {
            type: "image" as const,
            content: attachment.content,
            filename: attachment.filename ?? "",
            mime: attachment.mime,
            size: attachment.size ?? 0,
          }
      ));
    // chip 实例表：从 meta.chips 构建，供解析占位符时使用
    const incomingChips: Map<string, ChatChipInstance> = new Map(
      ((params as any)?.meta?.chips as ChatChipInstance[] | undefined)?.map((c) => [c.id, c]) ?? []
    );

    if (nextAttachments?.length) {
      setAttachments((prev) => [...prev, ...nextAttachments]);
    }

    if (!content) {
      return;
    }

    const editor = inputEditorRef.current;
    if (!editor) {
      return;
    }

    // 记录当前是否已聚焦，后续仅在已聚焦时才更新光标，避免隐式 focus
    const isEditorFocused = document.activeElement === editor;

    // 若 editor 当前为空（只有 <br> 占位），先清掉，防止插入后产生多余换行
    if (!editor.textContent?.trim() && !editor.querySelector('[data-chip-id]')) {
      editor.querySelectorAll('br').forEach((br: HTMLBRElement) => br.remove());
      // 清掉残留空文本节点
      Array.from(editor.childNodes as NodeListOf<ChildNode>).forEach((n: ChildNode) => {
        if (n.nodeType === Node.TEXT_NODE && !(n.textContent ?? '').trim()) editor.removeChild(n);
      });
    }

    if (incomingChips.size > 0) {
      // 有 chip 实例：按 [[chip:id]] 分割，交替插入文本节点和 chip span，直接 appendChild 不碰 selection
      const parts = content.split(/(\[\[chip:[^\]]+\]\])/);
      for (const part of parts) {
        const match = part.match(/^\[\[chip:([^\]]+)\]\]$/);
        if (match) {
          const instance = incomingChips.get(match[1]);
          if (instance) {
            chipMapRef.current.set(instance.id, instance);
            const def = chipTypesMapRef.current.get(instance.type);
            const onRemove = () => {
              notifyChipRemove(instance);
              const w = chipWrapperMapRef.current.get(instance.id);
              if (w) {
                unmountChipContainer(w);
                w.parentNode?.removeChild(w);
                editor.normalize();
                chipWrapperMapRef.current.delete(instance.id);
              }
              chipMapRef.current.delete(instance.id);
              loadingChipIdsRef.current.delete(instance.id);
              if (loadingChipIdsRef.current.size === 0) setHasLoadingChips(false);
              syncInputContent();
            };
            const chipEl = createChipContainer(instance, def, onRemove);
            chipWrapperMapRef.current.set(instance.id, chipEl);
            editor.appendChild(chipEl);
          }
        } else if (part) {
          editor.appendChild(document.createTextNode(part));
        }
      }
    } else {
      // 纯文本追加（兼容旧用法）
      editor.appendChild(document.createTextNode(content));
    }

    // 仅在 editor 本身已聚焦时才把光标移到末尾，不主动抢焦点
    if (isEditorFocused) {
      focusEditorAtEnd(editor);
    }
    syncInputContent();

    // 触发注入动画（仅 animation: true 时）
    const shouldAnimate = typeof params !== 'string' && (params as any).animation === true;
    if (shouldAnimate) {
      // 优先取第一个 chip 的 label，其次取文本前12字，作为飞行胶囊的标签
      const firstChip = (params as any)?.meta?.chips?.[0] as ChatChipInstance | undefined;
      const animLabel = firstChip?.label ?? (content?.slice(0, 12) ?? '内容');
      triggerReceiveAnimation(animLabel);
    }
  }, [syncInputContent, triggerReceiveAnimation, notifyChipRemove]);

  /** 在当前光标位置插入一个 chat chip */
  const insertChip = useCallback((instance: ChatChipInstance, loading = false) => {
    const editor = inputEditorRef.current;
    if (!editor) return;

    // 存入 chipMap
    chipMapRef.current.set(instance.id, instance);

    const def = chipTypesMapRef.current.get(instance.type);

    // 点击删除按钮时：卸载 React、从 DOM 移除、清理 chipMap、同步内容
    const onRemove = () => {
      notifyChipRemove(instance);
      const wrapper = chipWrapperMapRef.current.get(instance.id);
      if (wrapper) {
        unmountChipContainer(wrapper);
        wrapper.parentNode?.removeChild(wrapper);
        editor.normalize();
      }
      chipMapRef.current.delete(instance.id);
      chipWrapperMapRef.current.delete(instance.id);
      pendingFileMapRef.current.delete(instance.id);
      loadingChipIdsRef.current.delete(instance.id);
      if (loadingChipIdsRef.current.size === 0) setHasLoadingChips(false);
      syncInputContent();
    };

    const chipEl = createChipContainer(instance, def, onRemove, loading);

    // 持有 wrapper 引用
    chipWrapperMapRef.current.set(instance.id, chipEl);

    // 插入到当前光标位置
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      // 确保光标在 editor 内
      if (editor.contains(range.commonAncestorContainer)) {
        range.deleteContents();
        range.insertNode(chipEl);
        // 把光标移到 chip 之后
        range.setStartAfter(chipEl);
        range.setEndAfter(chipEl);
        selection.removeAllRanges();
        selection.addRange(range);
      } else {
        editor.appendChild(chipEl);
      }
    } else {
      // 无选区：追加到末尾
      editor.appendChild(chipEl);
    }

    syncInputContent();
  }, [syncInputContent, notifyChipRemove]);

  /**
   * 每次唤起 @ 菜单时同步测量一次 Sender 容器宽度，用于撑开 mention 菜单的最大宽度。
   * 不引入 ResizeObserver / resize 监听：菜单本来就是"每次打开都重新计算候选项"，
   * 顺手在打开的这一刻测量一次即可，容器宽度变化只会在下次打开时生效。
   */
  const measureMentionMenuMaxWidth = useCallback(() => {
    const containerWidth = containerRef.current?.getBoundingClientRect().width;
    if (!containerWidth) {
      setMentionMenuMaxWidth(undefined);
      return;
    }
    const MIN_WIDTH = 180;
    const MAX_WIDTH = 360;
    const clamped = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(containerWidth)));
    setMentionMenuMaxWidth(clamped);
  }, []);

  const openRootMentionMenu = useCallback(async (nextMode: "plus" | "trigger") => {
    if (disabled || uploading) return;
    const requestId = ++mentionMenuRequestRef.current;
    measureMentionMenuMaxWidth();
    if (nextMode === "plus") {
      mentionTriggerRangeRef.current = null;
      setMentionAnchorRect(null);
    }
    setMentionMenuMode(nextMode);
    setMentionMenuTitle(nextMode === "plus" ? lang.sender.addContext() : "@");
    setMentionMenuOpen(true);
    setMentionMenuLoading(true);

    const sections = await buildRootMentionSections(mentionProviders);

    if (requestId !== mentionMenuRequestRef.current) return;
    setMentionMenuSections(sections);
    setMentionHighlightIndex(0);
    setMentionMenuLoading(false);
  }, [disabled, mentionProviders, uploading, measureMentionMenuMaxWidth]);

  const openPlusMentionMenu = useCallback(async () => {
    if (!hasCustomMentions) {
      uploadAttachmentRef.current();
      return;
    }
    await openRootMentionMenu("plus");
  }, [hasCustomMentions, openRootMentionMenu]);

  const openTriggerMentionMenu = useCallback(async (query: string) => {
    if (disabled) return;
    const requestId = ++mentionMenuRequestRef.current;
    measureMentionMenuMaxWidth();
    setMentionMenuMode("trigger");
    setMentionMenuTitle(query ? `@${query}` : "@");
    setMentionMenuOpen(true);
    setMentionMenuLoading(true);

    const normalizedQuery = query.trim().toLowerCase();
    let sections: MentionMenuSection[];

    if (!normalizedQuery) {
      sections = await buildRootMentionSections(mentionProviders);
    } else {
      sections = [];
      const fileEntry = createFileMentionEntry();
      const fileText = [fileEntry.label, ...(fileEntry.keywords ?? [])].join(" ").toLowerCase();
      if (fileText.includes(normalizedQuery)) {
        sections.push({ key: "__root__", entries: [fileEntry] });
      }

      for (const provider of mentionProviders) {
        const items = provider.search
          ? await provider.search(query)
          : (await flattenMentionItems(provider)).filter((item) => {
              const text = [item.label, item.description, ...(item.keywords ?? [])].filter(Boolean).join(" ").toLowerCase();
              return text.includes(normalizedQuery);
            });
        if (items.length === 0) continue;
        sections.push({
          key: provider.id,
          title: provider.label,
          entries: toMentionEntries(provider, items).slice(0, MENTION_SECTION_MAX_ENTRIES),
        });
      }
    }

    if (requestId !== mentionMenuRequestRef.current) return;
    setMentionMenuSections(sections);
    setMentionHighlightIndex(0);
    setMentionMenuLoading(false);
  }, [disabled, mentionProviders]);

  const closeMentionMenu = useCallback(() => {
    mentionMenuRequestRef.current += 1;
    mentionTriggerRangeRef.current = null;
    setMentionAnchorRect(null);
    setMentionMenuOpen(false);
    setMentionMenuLoading(false);
    setMentionHighlightIndex(0);
  }, []);

  const measureRangeRect = useCallback((range: Range): DOMRect | null => {
    const rect = range.getBoundingClientRect();
    if (rect.width || rect.height) return rect;

    const marker = document.createElement("span");
    marker.textContent = "\u200b";
    marker.style.display = "inline-block";
    marker.style.width = "0";
    marker.style.height = "1em";

    const clonedRange = range.cloneRange();
    clonedRange.collapse(false);
    clonedRange.insertNode(marker);
    const markerRect = marker.getBoundingClientRect();
    marker.parentNode?.removeChild(marker);
    inputEditorRef.current?.normalize();
    return markerRect.width || markerRect.height ? markerRect : null;
  }, []);

  const detectMentionTrigger = useCallback(() => {
    const editor = inputEditorRef.current;
    if (!editor || !hasCustomMentions || disabled) return;
    const caret = getEditorTextCaret(editor);
    if (!caret) {
      closeMentionMenu();
      return;
    }
    const match = caret.before.match(/(^|\s)@([^\s@]*)$/);
    if (!match) {
      closeMentionMenu();
      return;
    }

    const query = match[2] ?? "";
    const start = caret.offset - query.length - 1;
    const triggerRange = document.createRange();
    triggerRange.setStart(caret.node, start);
    triggerRange.setEnd(caret.node, caret.offset);
    mentionTriggerRangeRef.current = triggerRange;
    setMentionAnchorRect(measureRangeRect(triggerRange));
    void openTriggerMentionMenu(query);
  }, [closeMentionMenu, disabled, hasCustomMentions, measureRangeRect, openTriggerMentionMenu]);

  const readSlashInput = useCallback(() => {
    return readSlashMenuInput(inputEditorRef.current);
  }, []);

  const insertSlashTemplate = useCallback((command: SenderPromptTemplateSlashCommand, args = "") => {
    const editor = inputEditorRef.current;
    if (editor && insertSlashTemplateToken(editor, command, args)) syncInputContent();
  }, [syncInputContent]);

  const selectSlashCommand = useCallback((command: SenderSlashCommand) => {
    if (command.kind === "action") {
      const editor = inputEditorRef.current;
      if (editor && clearSlashTrigger(editor)) syncInputContent();
      void command.execute();
      return;
    }
    const editor = inputEditorRef.current;
    if (editor && selectSlashTemplateCommand(editor, command)) syncInputContent();
  }, [syncInputContent]);

  const slashMenu = useSlashMenu({
    commands: slashCommands,
    disabled,
    readInput: readSlashInput,
    onSelectCommand: selectSlashCommand,
  });

  const insertMentionChip = useCallback((chip: ChatChipInstance, replaceRange?: Range | null) => {
    const editor = inputEditorRef.current;
    if (!editor) return;

    if (replaceRange) {
      replaceRange.deleteContents();
      const selection = window.getSelection();
      replaceRange.collapse(true);
      selection?.removeAllRanges();
      selection?.addRange(replaceRange);
    } else if (document.activeElement !== editor) {
      focusEditorAtEnd(editor);
    }

    insertChip(chip);
    const selection = window.getSelection();
    if (selection?.rangeCount) {
      const range = selection.getRangeAt(0);
      const space = document.createTextNode(" ");
      range.insertNode(space);
      range.setStartAfter(space);
      range.setEndAfter(space);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    syncInputContent();
  }, [insertChip, syncInputContent]);

  const clearEditorContent = useCallback(() => {
    const editor = inputEditorRef.current;
    if (!editor) return;
    editor.querySelectorAll<HTMLSpanElement>(`[data-chip-id]`).forEach(unmountChipContainer);
    editor.textContent = "";
    chipMapRef.current.clear();
    chipWrapperMapRef.current.clear();
    loadingChipIdsRef.current.clear();
    setHasLoadingChips(false);
    setInputContent("");
    setIsDefaultFocusContent(false);
    setDefaultFocusContentSize(null);
  }, []);

  const replaceFocusContent = useCallback((params: Exclude<SenderAppendInputParams, string>) => {
    clearEditorContent();
    appendInput(params);
  }, [appendInput, clearEditorContent]);

  useImperativeHandle(ref, () => {
    return {
      focus: () => {
        if (inputEditorRef.current) {
          focusEditorAtEnd(inputEditorRef.current);
        }
      },
      canAppendInput: () => {
        const editor = inputEditorRef.current;
        return !!(!disabled && editor?.isConnected && editor.getClientRects().length > 0);
      },
      canSyncFocusContent: () => {
        const editor = inputEditorRef.current;
        return !!(!disabled && editor?.isConnected);
      },
      appendInput,
      getInput: () => {
        const editor = inputEditorRef.current;
        if (!editor) {
          return { message: "", attachments: [...attachments], chips: [] };
        }
        updateChipWrapperSpacing(editor);
        const { message, chips } = serializeSenderContent(editor, chipMapRef.current);
        return {
          message,
          attachments: [...attachments],
          chips,
        };
      },
      clear: () => {
        clearEditorContent();
        setAttachments([]);
      },
      insertChip,
      replaceFocusContent,
      clearFocusContent: clearEditorContent,
    };
  }, [appendInput, attachments, insertChip, disabled, clearEditorContent, replaceFocusContent]);

  const resolvePendingFileChips = async (chips: ChatChipInstance[]): Promise<ChatChipInstance[] | null> => {
    const sandbox = agent instanceof CodeAgent ? context.sandboxMap.get(agent.key) : undefined;
    const nextChips: ChatChipInstance[] = [];

    for (const chip of chips) {
      const pending = pendingFileMapRef.current.get(chip.id);
      if (chip.type !== FILE_CHIP_TYPE || !pending) {
        nextChips.push(chip);
        continue;
      }

      const file = pending instanceof File ? pending : new File(
        [pending.content],
        pending.fileName,
        { type: "text/plain" }
      );
      try {
        const result = sandbox
          ? await processFileInSandbox(file, sandbox, message)
          : await processFileDefault(file, message);
        const chipData = toFileChipData(file, result);
        if (chipData === null) {
          return null;
        }
        nextChips.push({
          ...chip,
          label: chipData.fileName,
          data: chipData,
        });
      } catch (err) {
        console.error("[@mybricks/plugin-ai - 处理文件失败]", err);
        toast.error(lang.sender.fileProcessFailed(file.name));
        return null;
      }
    }

    return nextChips;
  };

  const send = async () => {
    const editor = inputEditorRef.current!;
    const { message: serializedMessage, chips } = serializeSenderContent(editor, chipMapRef.current);
    const hasUploadingAttachment = attachments.some((a) => a.uploading);
    if (serializedMessage && !disabled && !uploading && !hasLoadingChips && !hasUploadingAttachment && !processingSendRef.current) {
      processingSendRef.current = true;
      let resolvedChips: ChatChipInstance[] | null = null;
      try {
        setUploading(true);
        resolvedChips = await resolvePendingFileChips(chips);
      } finally {
        setUploading(false);
        processingSendRef.current = false;
      }
      if (resolvedChips === null) return;

      props.onSend({
        message: serializedMessage,
        attachments,
        ...(chatMode ? { mode: chatMode } : {}),
        ...(resolvedChips.length > 0 ? { chips: resolvedChips } : {}),
      })

      // 清空输入框（卸载 chip React 实例后清空 DOM）
      editor.querySelectorAll<HTMLSpanElement>(`[data-chip-id]`).forEach(unmountChipContainer);
      editor.textContent = "";
      chipMapRef.current.clear();
      chipWrapperMapRef.current.clear();
      loadingChipIdsRef.current.clear();
      setHasLoadingChips(false);
      pendingFileMapRef.current.clear();
      setIsDefaultFocusContent(false);
      setDefaultFocusContentSize(null);
      setAttachments([]);
      setInputContent("");
    }
  }

  const onSendButtonClick = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    void send();
  };

  const onInput = () => {
    syncInputContent();
    setTimeout(detectMentionTrigger, 0);
    slashMenu.onInput();
  }

  const notifySelectedChipRemove = useCallback((editor: HTMLDivElement, range: Range) => {
    if (range.collapsed) return false;

    const selectedChipIds: string[] = [];
    editor.querySelectorAll<HTMLSpanElement>(`[data-chip-id]`).forEach((chipEl) => {
      if (range.intersectsNode(chipEl)) {
        const chipId = chipEl.dataset.chipId;
        if (chipId) selectedChipIds.push(chipId);
      }
    });

    if (!selectedChipIds.length) return false;

    selectedChipIds.forEach((chipId) => {
      notifyChipRemove(chipMapRef.current.get(chipId));
      pendingFileMapRef.current.delete(chipId);
      const wrapper = chipWrapperMapRef.current.get(chipId);
      if (wrapper) unmountChipContainer(wrapper);
      chipMapRef.current.delete(chipId);
      chipWrapperMapRef.current.delete(chipId);
      loadingChipIdsRef.current.delete(chipId);
    });
    if (loadingChipIdsRef.current.size === 0) setHasLoadingChips(false);
    return true;
  }, [notifyChipRemove]);

  const handleMentionMenuKeyDown = useCallback((event: Pick<KeyboardEvent | React.KeyboardEvent, "key" | "preventDefault">): boolean => {
    if (handleListNavigationKeyDown(event, {
      open: mentionMenuOpen,
      items: mentionMenuFlatEntries,
      highlightedIndex: mentionHighlightIndex,
      onMoveHighlight: (step, itemCount) => {
        setMentionHighlightIndex((previous) => (previous + step + itemCount) % itemCount);
      },
      onSelect: (entry) => selectMentionEntryRef.current(entry),
      onClose: closeMentionMenu,
    })) return true;

    return false;
  }, [closeMentionMenu, mentionHighlightIndex, mentionMenuFlatEntries, mentionMenuOpen]);

  /**
   * 所有输入浮层共用的热键入口。顺序即优先级；新增浮层时只需在此注册
   * 自己的 handler，编辑器和浮层外的 document capture 会自动保持一致。
   */
  const handleOverlayKeyDown = useCallback((event: Pick<KeyboardEvent | React.KeyboardEvent, "key" | "preventDefault">): boolean => {
    return slashMenu.onKeyDown(event) || handleMentionMenuKeyDown(event);
  }, [handleMentionMenuKeyDown, slashMenu]);

  useEffect(() => {
    if (!mentionMenuOpen && !slashMenu.open) return;
    const onDocumentKeyDown = (event: KeyboardEvent) => {
      const editor = inputEditorRef.current;
      if (editor?.contains(event.target as Node)) return;
      handleOverlayKeyDown(event);
    };
    document.addEventListener("keydown", onDocumentKeyDown, true);
    return () => document.removeEventListener("keydown", onDocumentKeyDown, true);
  }, [handleOverlayKeyDown, mentionMenuOpen, slashMenu.open]);

  // ── 撤销/重做保护 ──────────────────────────────────────────────────────────
  // 宿主设计器在 document 上监听 Ctrl+Z（画布撤销）：start-view 渲染在宿主页面的
  // editor 自身的 onKeyDown 晚于宿主监听，拦不住，
  // 只有 window capture（先于 document capture 执行）能抢在前面：
  // 焦点在编辑器内时 stopPropagation 阻断宿主监听，同时不 preventDefault，
  // 让浏览器执行 contentEditable 的原生撤销/重做。
  useEffect(() => {
    const onUndoRedoKeyDownCapture = (event: KeyboardEvent) => {
      if (disabled || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      const isUndo = key === "z" && !event.shiftKey;
      const isRedo = (key === "z" && event.shiftKey) || key === "y";
      if (!isUndo && !isRedo) return;

      const editor = inputEditorRef.current;
      if (!editor) return;
      // 焦点可能位于 ShadowRoot 内，document.activeElement 只能看到 shadow host，
      // 需取编辑器所在 root 的 activeElement 才能判断焦点是否真的在编辑器里
      const root = editor.getRootNode();
      const active = root instanceof ShadowRoot ? root.activeElement : document.activeElement;
      if (!active || !editor.contains(active)) return;

      event.stopPropagation();
    };
    window.addEventListener("keydown", onUndoRedoKeyDownCapture, true);
    return () => window.removeEventListener("keydown", onUndoRedoKeyDownCapture, true);
  }, [disabled]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (handleOverlayKeyDown(event)) {
      return;
    }

    if (event.key === "Enter") {
      if (isComposing) {
        return;
      }

      if (event.shiftKey) {

      } else {
        event.preventDefault();
        void send();
      }
      return;
    }

    // ── 整体删除 chat chip ──────────────────────────────────────────────
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    const editor = inputEditorRef.current;

    if ((event.key === 'Backspace' || event.key === 'Delete') && editor && !range.collapsed) {
      const hasRemovedChips = notifySelectedChipRemove(editor, range);
      if (hasRemovedChips) {
        requestAnimationFrame(() => syncInputContent());
      }
      return;
    }

    if (event.key === 'Backspace') {
      const inlineToken = editor ? getAdjacentSenderInlineToken(editor, range, "backward") : null;
      if (editor && inlineToken?.kind === "slash") {
        event.preventDefault();
        removeSenderInlineToken(editor, inlineToken.element);
        syncInputContent();
        return;
      }

      const chipEl = inlineToken?.kind === "chip" ? inlineToken.element : null;
      if (editor && chipEl) {
        event.preventDefault();
        const chipId = chipEl.dataset.chipId ?? "";
        notifyChipRemove(chipMapRef.current.get(chipId));
        pendingFileMapRef.current.delete(chipId);
        removeChipFromEditor(editor, chipEl, chipMapRef.current);
        syncInputContent();
        return;
      }
    }

    if (event.key === 'Delete') {
      const inlineToken = editor ? getAdjacentSenderInlineToken(editor, range, "forward") : null;
      if (editor && inlineToken?.kind === "slash") {
        event.preventDefault();
        removeSenderInlineToken(editor, inlineToken.element);
        syncInputContent();
        return;
      }

      const chipEl = inlineToken?.kind === "chip" ? inlineToken.element : null;
      if (editor && chipEl) {
        event.preventDefault();
        const chipId = chipEl.dataset.chipId ?? "";
        notifyChipRemove(chipMapRef.current.get(chipId));
        pendingFileMapRef.current.delete(chipId);
        removeChipFromEditor(editor, chipEl, chipMapRef.current);
        syncInputContent();
        return;
      }
    }
  }

  const onCompositionStart = () => {
    setIsComposing(true);
  }

  const onCompositionEnd = () => {
    setIsComposing(false);
  }

  // ─── 文件处理：统一分流入口 ───────────────────────────────────────────────

  /**
   * 统一处理多文件入口（拖拽、点击、粘贴）。
   * 根据文件类型分流：图片 → attachment，其他 → file chip。
   * file chip 路径：先走 attachProcessors 前置处理；processFileInSandbox / processFileDefault 延迟到发送前。
   */
  const processFiles = useCallback(async (rawFiles: File[]) => {
    const imageFiles: File[] = [];
    const nonImageFiles: File[] = [];

    for (const file of rawFiles) {
      const route = resolveFileRoute(file);
      if (route.target === "image") {
        imageFiles.push(file);
      } else if (route.target === "chip") {
        nonImageFiles.push(file);
      }
    }

    // WebSocketAgent 场景（nonImageRoute='attachment'）：非图片文件也走 attachment 流程，
    // 发送时由远程通道统一上传会话文件；'chip'（默认）维持内容内联的 file chip 流程。
    if (nonImageRoute === "attachment" && nonImageFiles.length > 0) {
      imageFiles.push(...nonImageFiles);
      nonImageFiles.length = 0;
    }

    // 图片走 attachment 流程
    if (imageFiles.length > 0) {
      await updateAttachmentsByFiles(imageFiles);
    }

    // 非图片走 chip 流程：前置处理后暂存 File / FileContent，发送前再主处理。
    // FileReference 已经是最终引用文本，可立即生成 chip 数据。
    const processors = attachProcessors ?? [];

    for (const rawFile of nonImageFiles) {
      const id = createChatChipId();
      const placeholderInstance: ChatChipInstance = {
        id,
        type: FILE_CHIP_TYPE,
        label: rawFile.name,
        data: {
          kind: "content" as const,
          fileName: rawFile.name,
          content: "",
          language: "",
          truncated: false,
          originalSize: rawFile.size,
        },
      };

      // 1. 先插入 loading 态 chip，让用户立即看到反馈
      loadingChipIdsRef.current.add(id);
      setHasLoadingChips(true);
      insertChip(placeholderInstance, true);

      try {
        // 2. 前置处理（first-match transform）—— 可能耗时
        const transformed = await applyFileProcessors(rawFile, processors);
        if (!chipWrapperMapRef.current.has(id)) {
          continue;
        }
        if (transformed === undefined || transformed === null) {
          const wrapper = chipWrapperMapRef.current.get(id);
          if (wrapper) {
            unmountChipContainer(wrapper);
            wrapper.parentNode?.removeChild(wrapper);
            inputEditorRef.current?.normalize();
            chipWrapperMapRef.current.delete(id);
          }
          chipMapRef.current.delete(id);
          loadingChipIdsRef.current.delete(id);
          if (loadingChipIdsRef.current.size === 0) setHasLoadingChips(false);
          syncInputContent();
          continue;
        }

        const chipData = !(transformed instanceof File) && transformed.type === "reference"
          ? toFileChipData(rawFile, transformed)
          : null;
        if (!(transformed instanceof File) && transformed.type === "reference" && chipData === null) {
          // 同上，移除
          const wrapper = chipWrapperMapRef.current.get(id);
          if (wrapper) {
            unmountChipContainer(wrapper);
            wrapper.parentNode?.removeChild(wrapper);
            inputEditorRef.current?.normalize();
            chipWrapperMapRef.current.delete(id);
          }
          chipMapRef.current.delete(id);
          loadingChipIdsRef.current.delete(id);
          if (loadingChipIdsRef.current.size === 0) setHasLoadingChips(false);
          syncInputContent();
          continue;
        }

        const pendingFile = transformed instanceof File ? transformed : undefined;
        const pendingContent = !(transformed instanceof File) && transformed.type === "content" ? transformed : undefined;
        // chip 展示名统一缩写（渲染层收口；上传落库名服务端自有策略）
        const label = abbreviateFileName(chipData?.fileName ?? pendingFile?.name ?? pendingContent?.fileName ?? rawFile.name);
        if (!chipData) {
          pendingFileMapRef.current.set(id, pendingFile ?? pendingContent!);
        }

        // 3. 处理完毕：更新 chip 为正常态（直接用持有的 wrapper 引用）
        const finalInstance: ChatChipInstance = {
          id,
          type: FILE_CHIP_TYPE,
          label,
          data: chipData ?? {
            kind: "content" as const,
            fileName: label,
            content: "",
            language: pendingContent?.language ?? "",
            truncated: false,
            originalSize: pendingFile?.size ?? rawFile.size,
          },
        };
        chipMapRef.current.set(id, finalInstance);
        loadingChipIdsRef.current.delete(id);
        if (loadingChipIdsRef.current.size === 0) setHasLoadingChips(false);

        const wrapper = chipWrapperMapRef.current.get(id);
        if (wrapper) {
          const def = chipTypesMapRef.current.get(FILE_CHIP_TYPE);
          const onRemove = () => {
            notifyChipRemove(chipMapRef.current.get(id));
            const w = chipWrapperMapRef.current.get(id);
            if (w) {
              unmountChipContainer(w);
              w.parentNode?.removeChild(w);
              inputEditorRef.current?.normalize();
              chipWrapperMapRef.current.delete(id);
            }
            chipMapRef.current.delete(id);
            pendingFileMapRef.current.delete(id);
            loadingChipIdsRef.current.delete(id);
            if (loadingChipIdsRef.current.size === 0) setHasLoadingChips(false);
            syncInputContent();
          };
          updateChipContainer(wrapper, finalInstance, def, onRemove, false);
        }
        syncInputContent();
      } catch (err) {
        console.error("[@mybricks/plugin-ai - 读取文件失败]", err);
        toast.error(lang.sender.fileReadFailed(rawFile.name));
        const wrapper = chipWrapperMapRef.current.get(id);
        if (wrapper) {
          unmountChipContainer(wrapper);
          wrapper.parentNode?.removeChild(wrapper);
          inputEditorRef.current?.normalize();
          chipWrapperMapRef.current.delete(id);
        }
        chipMapRef.current.delete(id);
        loadingChipIdsRef.current.delete(id);
        if (loadingChipIdsRef.current.size === 0) setHasLoadingChips(false);
        syncInputContent();
      }
    }
  }, [attachProcessors, insertChip, notifyChipRemove, nonImageRoute]);

  // ─── 图片 attachment 处理 ─────────────────────────────────────────────────

  /**
   * 统一的多图片附件处理入口。
   */
  const updateAttachmentsByFiles = async (rawFiles: File[]) => {
    // Step 1：分类。非图片仅在 attachment 路由下有效
    //（chip 路由下非图片由 processFiles 走 chip 流程，不会到达此处，防御性保留旧提示）
    const validFiles: File[] = [];
    const invalidFiles: File[] = [];
    for (const file of rawFiles) {
      if (isSupportedImageFile(file) || nonImageRoute === "attachment") {
        validFiles.push(file);
      } else {
        invalidFiles.push(file);
      }
    }

    if (invalidFiles.length > 0 && validFiles.length === 0) {
      toast.info(lang.sender.uploadUnsupportedImage(SUPPORTED_IMAGE_LABEL));
      return;
    }
    if (invalidFiles.length > 0) {
      toast.info(lang.sender.skippedUnsupportedFiles(invalidFiles.length, SUPPORTED_IMAGE_LABEL));
    }

    if (validFiles.length === 0) return;

    // Step 2：数量上限截断（图片 + 文件合计）
    const slots = 5 - attachments.length;
    if (slots <= 0) {
      toast.info(lang.sender.attachmentLimitReached());
      return;
    }
    const toUpload = validFiles.slice(0, slots);
    if (validFiles.length > slots) {
      toast.info(lang.sender.extraImagesSkipped(slots, validFiles.length - slots));
    }

    // Step 3：逐个校验并上传（图片/附件分开校验大小；尺寸校验仅图片）
    for (const file of toUpload) {
      const isImage = isSupportedImageFile(file);
      const maxBytes = isImage ? MAX_IMAGE_SIZE_BYTES : MAX_ATTACHMENT_SIZE_BYTES;
      if (file.size > maxBytes) {
        if (isImage) {
          toast.info(lang.sender.imageTooLarge(file.name, (file.size / 1024 / 1024).toFixed(2), MAX_IMAGE_SIZE_MB));
        } else {
          toast.info(lang.sender.fileTooLarge(file.name, `${MAX_ATTACHMENT_SIZE_MB}MB`));
        }
        continue;
      }

      if (isSupportedImageFile(file)) {
        try {
          const { width, height } = await getImageSize(file);
          if (width > 8000 || height > 8000) {
            toast.info(lang.sender.imageTooLargeDimensions(file.name, width, height));
            continue;
          }
        } catch (event) {
          console.error("[@mybricks/plugin-ai - 读取图片尺寸失败]", event);
          toast.error(lang.sender.imageDimensionsReadFailed(file.name));
          continue;
        }
      }

      await uploadSingleFile(file);
    }
  };

  /** 上传单个已通过校验的文件（图片或文件），内部抽取避免重复逻辑 */
  const uploadSingleFile = async (file: File) => {
    if (onUpload && isSupportedImageFile(file)) {
      // 先插入占位，上传完成后替换为真实 URL
      const localUrl = URL.createObjectURL(file);
      const placeholder: AttachmentItem = {
        type: "image",
        filename: file.name,
        mime: file.type,
        size: file.size,
        content: localUrl,
        uploading: true,
      };
      setAttachments((prev) => [...prev, placeholder]);
      setUploading(true);
      onUpload(file)
        .then((url) => {
          URL.revokeObjectURL(localUrl);
          setAttachments((prev) => {
            const next = [...prev];
            const idx = next.findIndex((a) => a === placeholder);
            if (idx !== -1)
              next[idx] = {
                type: "image",
                filename: file.name,
                mime: file.type,
                size: file.size,
                content: url,
              };
            return next;
          });
          if (!inputContent && attachmentsPrompt) {
            setInputContent(attachmentsPrompt);
            const selection = window.getSelection();
            if (!selection?.rangeCount) return;
            const range = selection.getRangeAt(0);
            const textNode = document.createTextNode(attachmentsPrompt);
            range.insertNode(textNode);
            range.setStartAfter(textNode);
            range.setEndAfter(textNode);
          }
        })
        .catch((event) => {
          URL.revokeObjectURL(localUrl);
          setAttachments((prev) => prev.filter((a) => a !== placeholder));
          console.error("[@mybricks/plugin-ai - 图片上传CDN失败]", event);
          toast.error(lang.sender.imageUploadFailed());
        })
        .finally(() => {
          setUploading(false);
        });
    } else {
      // 无 onUpload 或非图片文件：base64 dataURI 承载（远程通道发送时统一上传会话文件）
      readFileToBase64(file)
        .then((base64) => {
          setAttachments((attachments) => {
            const item: AttachmentItem = isSupportedImageFile(file)
              ? { type: "image", filename: file.name, mime: file.type, size: file.size, content: base64 }
              : { type: "file", filename: file.name, mime: file.type, size: file.size, content: base64 };
            return [...attachments, item];
          })
          if (!inputContent && attachmentsPrompt) {
            setInputContent(attachmentsPrompt);
            const selection = window.getSelection();

            if (!selection?.rangeCount) {
              return;
            }

            const range = selection.getRangeAt(0);
            const textNode = document.createTextNode(attachmentsPrompt);
            range.insertNode(textNode);
            range.setStartAfter(textNode);
            range.setEndAfter(textNode);
          }
        })
        .catch((event) => {
          console.error("[@mybricks/plugin-ai - 上传附件失败]", event);
          toast.error("[@mybricks/plugin-ai - 上传附件失败]");
        })
    }
  };

  const uploadAttachment = () => {
    if (disabled || uploading) {
      return;
    }
    if (mentionFileInputRef.current) {
      mentionFileInputRef.current.value = "";
      mentionFileInputRef.current.click();
    }
  };
  uploadAttachmentRef.current = uploadAttachment;

  const handleMentionFileInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const target = event.target;
    if (!target.files?.length) return;
    if (mentionMenuMode === "trigger" && mentionTriggerRangeRef.current) {
      mentionTriggerRangeRef.current.deleteContents();
      syncInputContent();
    }
    closeMentionMenu();
    processFiles(Array.from(target.files));
    target.value = "";
  };

  const selectMentionEntry = useCallback(async (entry: MentionMenuEntry) => {
    if (entry.id === "__files__") {
      if (mentionMenuMode === "trigger" && mentionTriggerRangeRef.current) {
        mentionTriggerRangeRef.current.deleteContents();
        mentionTriggerRangeRef.current = null;
        syncInputContent();
      }
      closeMentionMenu();
      uploadAttachmentRef.current();
      return;
    }

    const chip = entry.toChip
      ? await entry.toChip(entry)
      : {
        id: `${entry.provider.id}_${createChatChipId()}`,
        type: entry.type ?? entry.provider.chip.type,
        label: entry.label,
        data: { ...(entry.data ?? {}), label: entry.label },
      };

    insertMentionChip(chip, mentionMenuMode === "trigger" ? mentionTriggerRangeRef.current : null);
    closeMentionMenu();
  }, [closeMentionMenu, insertMentionChip, mentionMenuMode]);
  selectMentionEntryRef.current = selectMentionEntry;

  const onCopy = useCallback((event: React.ClipboardEvent<HTMLDivElement>) => {
    const editor = inputEditorRef.current;
    const selection = window.getSelection();
    if (!editor || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!editor.contains(range.commonAncestorContainer)) return;

    const copied = serializeCopiedSenderContent(range.cloneContents());
    if (!copied.containsSlashToken) return;
    event.preventDefault();
    event.clipboardData.setData("text/plain", copied.text);
  }, []);

  const onPaste = (event: React.ClipboardEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (disabled || uploading) {
      return;
    }

    const mchip = readMchipClipboard(event.clipboardData);
    // Prefer the durable MBS protocol over the Sender-private clipboard
    // payload. This makes copied text from any app round-trip as an inline
    // slash token, while ordinary chips keep using the private payload below.
    const content = mchip?.message || getClipboardText(event.clipboardData);
    if (content) {
      const mbsTemplate = parseMbsTemplateRecord(content);
      if (mbsTemplate) {
        insertSlashTemplate(
          resolvePromptTemplateSlashCommand(
            mbsTemplate.reference,
            slashCommands.filter((command): command is SenderPromptTemplateSlashCommand => command.kind === "prompt-template"),
          ),
          mbsTemplate.args,
        );
        return;
      }

      // MBS 协议消息走 appendInput（chip 结构化插入）。
      if (mchip) {
        appendInput(mchip);
        return;
      }

      // 优先用 execCommand 插入：会进入浏览器原生撤销栈（Ctrl+Z 可撤销本次粘贴），
      // 且自动替换当前选区内容；insertText 不解析 HTML，无需转义。
      // execCommand 不可用（返回 false / 抛错）时退回手动 DOM 插入（该路径不可撤销）。
      let inserted = false;
      try {
        inserted = document.execCommand("insertText", false, content);
      } catch (_) {
        inserted = false;
      }
      if (inserted) {
        syncInputContent();
        return;
      }

      const selection = window.getSelection();
      if (!selection?.rangeCount) return;
      const range = selection.getRangeAt(0);
      if (!inputEditorRef.current?.contains(range.commonAncestorContainer)) return;
      range.deleteContents();
      const textNode = document.createTextNode(content);
      range.insertNode(textNode);
      range.setStartAfter(textNode);
      range.setEndAfter(textNode);
      selection.removeAllRanges();
      selection.addRange(range);

      syncInputContent();
      return;
    }

    const files = event.clipboardData.files;
    if (files?.length) {
      processFiles(Array.from(files));
    }
  }

  const onAttachmentsDelete = (index: number) => {
    setAttachments((attachments) => {
      attachments.splice(index, 1)
      return [...attachments]
    })
  }

  const onDragEnter = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragCounterRef.current += 1;
    if (disabled || uploading) return;
    // 仅当拖拽内容包含文件时才高亮
    if (Array.from(event.dataTransfer.types).includes('Files')) {
      setIsDraggingOver(true);
    }
  };

  const onDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    // 告诉浏览器允许 drop（必须，否则 drop 不触发）
    event.dataTransfer.dropEffect = 'copy';
  };

  const onDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current === 0) {
      setIsDraggingOver(false);
    }
  };

  const onDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    dragCounterRef.current = 0;
    setIsDraggingOver(false);
    if (disabled || uploading) return;
    const files = event.dataTransfer.files;
    if (files?.length) {
      processFiles(Array.from(files));
    }
  };

  const mentionMenuNode = mentionMenuOpen ? (
    <MentionMenu
      title={mentionMenuTitle}
      sections={mentionMenuSections}
      loading={mentionMenuLoading}
      highlightedIndex={mentionHighlightIndex}
      onHighlight={setMentionHighlightIndex}
      onSelect={(entry) => {
        void selectMentionEntry(entry);
      }}
      maxWidth={mentionMenuMaxWidth}
    />
  ) : null;

  const connectorMenuNode = connectorConfig && connectorConfig.options.length > 0 ? (
    <div className={css.connectorMenu}>
      <div className={css.connectorMenuTitle}>{lang.sender.selectConnector()}</div>
      {connectorConfig.options.map((option) => {
        const checked = connectorConfig.selected.includes(option.id);
        return (
          <div
            key={option.id}
            className={classNames(css.connectorMenuItem, { [css.checked]: checked })}
            onClick={() => {
              const next = checked
                ? connectorConfig.selected.filter((id) => id !== option.id)
                : [...connectorConfig.selected, option.id];
              connectorConfig.onChange(next);
            }}
          >
            <span className={css.connectorMenuCheckbox}>{checked && <Check />}</span>
            <div className={css.connectorMenuInfo}>
              <span className={css.connectorMenuName}>{option.name}</span>
              {option.description && (
                <span className={css.connectorMenuDesc}>{option.description}</span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  ) : null;

  const handleEditQueueItem = useCallback((item: QueueItem) => {
    onRemoveFromQueue?.(item.id);
    clearEditorContent();
    setAttachments(item.attachments || []);
    appendInput({
      message: item.message || "",
      meta: { chips: item.params?.chips || [] }
    });
  }, [onRemoveFromQueue, clearEditorContent, appendInput]);

  return (
    <div ref={containerRef} className={classNames(css.container, {
      [css.loose]: variant === 'loose',
      [css.bubble]: variant === 'bubble',
      [css.blocking]: blocking,
    }, className)}>
      {blocking && pendingQueue && pendingQueue.length > 0 ? (
        <div className={css.blockingQueueSummary}>
          {lang.sender.queuedMessages(pendingQueue.length)}
        </div>
      ) : null}
      <div style={{ display: blocking ? "none" : undefined }}>
      {abovePanels && abovePanels.length > 0 ? (
        <div className={css.senderAbove}>
          {abovePanels.map((panel) => (
            <div key={panel.key} className={css.senderAboveItem}>
              {panel.content}
            </div>
          ))}
        </div>
      ) : null}
      {pendingQueue && pendingQueue.length > 0 && (
        <PendingQueue queue={pendingQueue} onRemove={onRemoveFromQueue} onSendNow={onSendNowFromQueue} onEdit={!blocking ? handleEditQueueItem : undefined} />
      )}
      <div className={classNames(css.editor, {
        [css.noMentions]: mode === "mention" && !renderFocus,
        [css.dragging]: isDraggingOver,
      })}
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {attachments.length ? (
          <div className={css.topArea}>
            <AttachmentsList attachments={attachments} onDelete={onAttachmentsDelete} />
          </div>
        ) : null}
        {isDraggingOver && (
          <div className={css.dragOverlay}>
            <span className={css.dragOverlayTitle}>{lang.sender.dragFilesHere()}</span>
            <span className={css.dragOverlayHint}>{lang.sender.dragFilesHint(MAX_IMAGE_SIZE_MB)}</span>
          </div>
        )}
        {renderFocus ? (
          <div className={css.mentions}>
            {renderFocus()}
          </div>
        ) : null}
        {selectorRenderInTop && (chatMode || (modelSelector && modelSelector.models.length > 0)) ? (
          <div className={css.selectorsAboveInput}>
            {chatMode ? <ChatMode disabled={disabled || loading} chatMode={chatMode} availableModes={availableChatModes} onChange={onChatModeChange} /> : null}
            {modelSelector && modelSelector.models.length > 0 && (
              <ModelSelector modelSelector={modelSelector} disabled={disabled || uploading || loading} />
            )}
          </div>
        ) : null}
        <div className={css.input}>
          <div className={css.inputEditorContainer}>
            <div
              data-zone-type="ai-request"
              ref={inputEditorRef}
              className={css.inputEditor}
              contentEditable={disabled ? false : true}
              onKeyDown={onKeyDown}
              onCompositionStart={onCompositionStart}
              onCompositionEnd={onCompositionEnd}
              onInput={onInput}
              onCopy={onCopy}
              onPaste={onPaste}
              onBlur={onBlur}
            ></div>
            <Popup
              open={slashMenu.open}
              onOpenChange={(nextOpen) => {
                if (!nextOpen) slashMenu.close();
              }}
              placement="top-start"
              offset={8}
              disabled
              anchorRect={inputEditorRef.current?.getBoundingClientRect() ?? null}
              className={css.slashPopupTrigger}
              overlayClassName={css.slashPopup}
              trigger={<span />}
            >
              {slashMenu.node}
            </Popup>
            {!inputContent && (!isDefaultFocusContent || defaultFocusContentSize) && (
              <div className={css.inputPlaceholder}>
                {defaultFocusContentSize ? (
                  <>
                    <span
                      className={css.placeholderFocusContentGhost}
                      style={{ width: defaultFocusContentSize.width, height: defaultFocusContentSize.height }}
                      aria-hidden="true"
                    />
                    <span className={css.placeholderText}>{currentPlaceholder}</span>
                  </>
                ) : (
                  <span className={css.placeholderText}>{currentPlaceholder}</span>
                )}
              </div>
            )}
          </div>
        </div>
        <div className={css.editorAction}>
          <div className={classNames(css.leftArea, {
            [css.disabled]: disabled || uploading
          })}>
            {showAttachments && (
              <>
                <input
                  ref={mentionFileInputRef}
                  className={css.fileMenuInput}
                  type="file"
                  accept={SUPPORTED_FILE_ACCEPT}
                  multiple
                  onChange={handleMentionFileInputChange}
                />
                <Popup
              open={mentionMenuOpen}
              onOpenChange={(nextOpen) => {
                if (!nextOpen) {
                  closeMentionMenu();
                  return;
                }
                void openPlusMentionMenu();
              }}
              placement="top-start"
              offset={8}
              disabled={disabled || uploading}
              anchorRect={mentionMenuMode === "trigger" ? mentionAnchorRect : null}
              className={classNames(css.mentionPopupTrigger, { [css.bubbleMentionAnchor]: isBubble })}
              overlayClassName={css.mentionPopup}
              trigger={(
                <div
                  data-zone-type="ai-request"
                  data-mybricks-tip={lang.sender.add()}
                  aria-label={lang.sender.add()}
                  className={classNames(css.attachmentButton, css.plusButton, { [css.open]: mentionMenuOpen })}
                >
                  <Plus />
                </div>
              )}
            >
              {mentionMenuNode}
            </Popup>

            {renderAttachmentSuffix?.()}
            {connectorConfig && connectorConfig.options.length > 0 && (
              <Popup
                open={connectorMenuOpen}
                onOpenChange={setConnectorMenuOpen}
                placement="top-start"
                offset={8}
                disabled={disabled || uploading}
                overlayClassName={css.connectorPopup}
                trigger={(
                  <div
                    data-zone-type="ai-request"
                    className={classNames(css.attachmentButton, css.connectorButton, {
                      [css.active]: connectorConfig.selected.length > 0,
                      [css.open]: connectorMenuOpen,
                    })}
                    style={{
                      width: 'auto',
                      padding: '4px 10px',
                      borderRadius: '20px',
                      gap: 4
                    }}
                  >
                    <Connector />
                    {lang.sender.connectors()}
                  </div>
                )}
              >
                {connectorMenuNode}
              </Popup>
            )}
              </>
            )}
            {/* {!selectorRenderInTop && chatMode ? <ChatMode disabled={disabled || loading} chatMode={chatMode} availableModes={availableChatModes} onChange={onChatModeChange} /> : null} */}
          </div>
          <div className={css.rightArea}>
            {renderActionPrefix?.({
              hasInput: !!inputContent?.trim(),
              inputContent,
              disabled: !!disabled,
            })}
            {!selectorRenderInTop && modelSelector && modelSelector.models.length > 0 && (
              <ModelSelector modelSelector={modelSelector} disabled={disabled || uploading || loading} />
            )}
            <div data-zone-type="ai-request" className={classNames(css.sendButtonContainer, {
              [css.disabled]: !loading && (disabled || !inputContent || uploading || hasLoadingChips || attachments.some((a) => a.uploading))
            })} onClick={onSendButtonClick}>
              <div
                data-zone-type="ai-request"
                className={classNames(css.sendButton, {
                  [css.loadingButton]: loading || uploading || hasLoadingChips
                })}
                data-mybricks-tip={loading ? lang.sender.stop() : uploading || hasLoadingChips ? lang.tool.processing() : lang.sender.send()}
                aria-label={loading ? lang.sender.stop() : uploading || hasLoadingChips ? lang.tool.processing() : lang.sender.send()}
                onClick={(e) => {
                  if (loading) {
                    e.stopPropagation();
                    onStop?.();
                  }
                }}
              >
                {(loading || uploading || hasLoadingChips) ? <Loading /> : <Send />}
              </div>
            </div>
          </div>
        </div>
      </div>
      </div>
    </div>
  )
})

export { Sender }
export type { SenderRef, SenderProps }
