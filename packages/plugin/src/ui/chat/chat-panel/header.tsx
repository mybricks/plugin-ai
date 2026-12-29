import React from "react";
import classNames from "classnames";
import { Tooltip } from "../../components/shadcn/tooltip";
import { Delete, Export } from "../../components/icons";
import { context } from "../../../context";
import { lang } from "../../../i18n";
import css from "./header.less";

interface HeaderProps {
  onClear?: () => void;
  clearTitle?: string;
  onExport?: () => void;
  title?: string;
  disabled?: boolean;
  /**
   * 在标题之后插入自定义内容（如宿主的状态图标+文案）。
   * 内容、交互、状态完全由宿主决定，Header 只提供挂载位置。
   */
  renderExtra?: () => React.ReactNode;
  /** 在清空/导出按钮之后插入宿主图标按钮（如收起面板，置于最右），与操作图标同簇渲染 */
  renderActions?: () => React.ReactNode;
}

const Header = ({ onClear, clearTitle, onExport, title, disabled = false, renderExtra, renderActions }: HeaderProps) => {
  return (
    <div className={css.header}>
      <div className={css.left}>
        <span className={css.title}>{title ?? context.name}</span>
        {renderExtra?.()}
      </div>
      <div className={classNames(css.right, css.actions)}>
        <Tooltip title={clearTitle ?? lang.header.clearHistory()} side="bottom">
          <div
            className={classNames(css.action, { [css.disabled]: disabled })}
            onClick={disabled ? undefined : onClear}
          >
            <Delete />
          </div>
        </Tooltip>
        <Tooltip title={lang.header.exportHistory()} side="bottom">
          <div className={classNames(css.action, css.export)} onClick={onExport}>
            <Export />
          </div>
        </Tooltip>
        {renderActions?.()}
      </div>
    </div>
  );
};

export { Header };
