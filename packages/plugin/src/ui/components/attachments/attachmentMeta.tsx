/**
 * attachmentMeta：附件展示层唯一入口——分类 / 命名 / 图标全部从这里算，组件只消费结果。
 *
 * 分类判定优先级：mime（image/*、application/pdf…）→ 扩展名 → 显式 type（image/file 等）
 * → 兜底 file。来源支持 data URI（base64）与 http/https URL（uploadAttachments 客户端代下）。
 */
import type { ReactNode } from "react";
import React from "react";
import type { Attachment as AgentAttachment } from "../../../../../agent/src/types";
import { FileIcon, PdfIcon, WordIcon, ExcelIcon, TextIcon, HtmlIcon, MarkdownIcon, ImageIcon } from "../icons";

/** UI 侧附件描述符：即 agent 规范 Attachment（filename/mime/size 必填已规范化） */
export type Attachment = AgentAttachment;

export type AttachmentCategory = "image" | "pdf" | "word" | "excel" | "markdown" | "text" | "html" | "file";

/** 图片扩展名：历史加载的附件常缺 mime/content，靠扩展名兜底判定 */
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".jfif", ".pjp", ".webp", ".gif"]);

const EXT_CATEGORY: Record<string, AttachmentCategory> = {
  ".pdf": "pdf",
  ".doc": "word",
  ".docx": "word",
  ".xls": "excel",
  ".xlsx": "excel",
  ".csv": "excel",
  ".md": "markdown",
  ".markdown": "markdown",
  ".txt": "text",
  ".html": "html",
  ".htm": "html",
};

const CATEGORY_ICON: Record<AttachmentCategory, ReactNode> = {
  image: <FileIcon />,  // image 走缩略图渲染，不会经此分支；占位兜底
  pdf: <PdfIcon />,
  word: <WordIcon />,
  excel: <ExcelIcon />,
  markdown: <MarkdownIcon />,
  text: <TextIcon />,
  html: <HtmlIcon />,
  file: <FileIcon />,
};

const extOf = (name: string): string => {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot).toLowerCase();
};

/** 分类判定：mime → 扩展名 → 显式 type → 兜底 file（image 判定同理，不依赖手工标记） */
export function attachmentCategory(a: Attachment): AttachmentCategory {
  const mime = a.mime ?? (typeof a.content === "string" ? a.content.slice(5, a.content.indexOf(";")) : "");
  const name = a.filename ?? a.title ?? "";
  if (mime.startsWith("image/")) return "image";
  if (typeof a.content === "string" && a.content.startsWith("data:image/")) return "image";
  if (a.type === "image") return "image";  // 聊天面板 sender 组装的图片带 type 信号
  if (IMAGE_EXTS.has(extOf(name))) return "image";
  if (mime === "application/pdf") return "pdf";
  if (mime.includes("word") || mime.includes("msword")) return "word";
  if (mime.includes("sheet") || mime.includes("excel") || mime === "text/csv") return "excel";
  if (mime === "text/html") return "html";
  const byExt = EXT_CATEGORY[extOf(name)];
  if (byExt) return byExt;
  if (mime.startsWith("text/") || ["text", "file", "document"].includes(a.type ?? "")) return "text";
  return "file";
}



/** 上传名消毒：替换路径分隔符与连续点（服务端 PATH_ESCAPE 校验拒绝含 / \ .. 的名字） */
export function sanitizeFileName(name: string): string {
  return name.replace(/[/\\]+/g, "_").replace(/\.{2,}/g, "_").trim() || "attachment";
}

/** 附件名缩写：主名前 headLen 字 + '...' + 后 tailLen 字 + 后缀（含点）；主名不够长或无后缀原样返回 */
export function abbreviateFileName(name: string, headLen = 2, tailLen = 2): string {
  const dot = name.lastIndexOf(".");
  if (dot === -1) return name;
  const stem = name.slice(0, dot);
  if (stem.length <= headLen + tailLen) return name;
  return stem.slice(0, headLen) + "..." + stem.slice(-tailLen) + name.slice(dot);
}

/** 附件展示元信息：组件渲染只消费这一个结果 */
export interface AttachmentView {
  /** 展示名（filename 优先，title 兜底） */
  name: string
  category: AttachmentCategory
  isImage: boolean
}

export function attachmentView(a: Attachment): AttachmentView {
  const category = attachmentCategory(a);
  return {
    // 展示名统一缩写：任何来源（面板上传/宿主直传/历史加载）都在渲染层截取，单一收口；
    // 注入图片等无名的给分类标签兜底
    name: abbreviateFileName(a.filename ?? a.title ?? "") || (category === "image" ? "图片" : "附件"),
    category,
    isImage: category === "image",
  };
}


/** 分类 → 图标 */
export function categoryIcon(category: AttachmentCategory): ReactNode {
  return CATEGORY_ICON[category];
}
