import React from "react";
import { Tooltip } from "antd";
import classNames from "classnames";
import { Delete, Export } from "../../components/icons";
import { context } from "../../../context";
import { lang } from "../../../i18n";
import css from "./header.less";

interface HeaderProps {
  onClear?: () => void;
  onExport?: () => void;
  title?: string;
  disabled?: boolean;
  /**
   * 在清空/导出按钮之前插入自定义内容（如宿主的状态图标+文案）。
   * 内容、交互、状态完全由宿主决定，Header 只提供挂载位置。
   */
  renderExtra?: () => React.ReactNode;
}

const Header = ({ onClear, onExport, title, disabled = false, renderExtra }: HeaderProps) => {
  const clearActionRef = React.useRef<HTMLDivElement>(null);
  const exportActionRef = React.useRef<HTMLDivElement>(null);

  return (
    <div className={css.header}>
      <div className={css.left}>
        <span className={css.title}>{title ?? context.name}</span>
        <div className={css.actions}>
          <Tooltip
            placement="bottom"
            title={() => clearActionRef.current?.dataset.mybricksTip ?? "清空会话记录"}
            color="var(--mybricks-color-primary, #FA6400)"
            overlayInnerStyle={{ fontSize: 12, borderRadius: 6 }}
          >
            <div
              ref={clearActionRef}
              className={classNames(css.action, { [css.disabled]: disabled })}
              data-mybricks-tip={lang.header.clearHistory()}
              onClick={disabled ? undefined : onClear}
            >
              <Delete />
            </div>
          </Tooltip>
          {renderExtra?.()}
        </div>
      </div>
      <div className={css.right}>
        <Tooltip
          placement="bottomRight"
          title={() => exportActionRef.current?.dataset.mybricksTip ?? "导出会话记录"}
          color="var(--mybricks-color-primary, #FA6400)"
          overlayInnerStyle={{ fontSize: 12, borderRadius: 6 }}
        >
          <div
            ref={exportActionRef}
            className={classNames(css.action, css.export)}
            data-mybricks-tip={lang.header.exportHistory()}
            onClick={onExport}
          >
            <Export />
          </div>
        </Tooltip>
      </div>
    </div>
  );
};

export { Header };
