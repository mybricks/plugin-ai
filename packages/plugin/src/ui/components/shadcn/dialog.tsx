import React, { useEffect, useRef } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "../icons/x";
import css from "./dialog.module.less";

/**
 * 插件内通用弹窗（Radix Dialog + 插件 design tokens）。
 * shadcn/ui dialog 模式：通用壳在此封装，业务弹层引用它再改样式。
 * 关闭生命周期：无退场动画，onOpenChange(false) 时即时触发 afterClose。
 */
export interface ModalProps {
  open: boolean;
  onClose: () => void;
  /** 关闭完成回调（无动画即同步触发，宿主靠它卸载容器） */
  afterClose?: () => void;
  title: React.ReactNode;
  width?: number;
  zIndex?: number;
  children: React.ReactNode;
}

export function Modal({ open, onClose, afterClose, title, width = 520, zIndex = 1000, children }: ModalProps) {
  // afterClose 等「关闭落地」后再触发（portal 内容已随 open=false 卸载），
  // 不能在 onOpenChange 里同步调——那时宿主的 open=false 渲染还没落地
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (!open && wasOpenRef.current) afterClose?.();
    wasOpenRef.current = open;
  }, [open]);

  const handleOpenChange = (next: boolean) => {
    if (!next) onClose();
  };
  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={css.overlay} style={{ zIndex }} />
        <Dialog.Content
          className={css.content}
          style={{ width, zIndex: zIndex + 1 }}
          aria-describedby={undefined}
        >
          <div className={css.header}>
            <Dialog.Title className={css.title}>{title}</Dialog.Title>
            <button type="button" className={css.close} onClick={() => handleOpenChange(false)} aria-label="Close">
              <X size={16} />
            </button>
          </div>
          <div className={css.body}>{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
