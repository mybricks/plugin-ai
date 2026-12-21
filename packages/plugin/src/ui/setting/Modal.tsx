import React, { useRef, useState } from "react";
import { Modal } from "../components/shadcn/dialog";
import { About } from "./About";
import { ModelService } from "./ModelService";
import { lang } from "../../i18n";
import css from "./index.less";

export type ChannelType = "infra" | "mybricks" | "custom";
export const ALL_CHANNEL_TYPES: ChannelType[] = ["infra", "mybricks", "custom"];

export function resolveChannel(saved: ChannelType | undefined, allowed?: ChannelType[]): ChannelType {
  const list = allowed?.length ? allowed : ALL_CHANNEL_TYPES;
  if (saved && list.includes(saved)) return saved;
  return list[0] ?? "infra";
}

export function getChannelLabel(c: ChannelType): string {
  switch (c) {
    case "infra":
      return lang.settings.defaultChannel();
    case "mybricks":
      return "MyBricks";
    case "custom":
      return lang.settings.customChannel();
    default:
      return lang.settings.defaultChannel();
  }
}

export interface ModelConfig {
  id: string;
  name: string;
  /** 模型简介，展示在下拉选择器中模型名下方（可选） */
  description?: string;
  /** 模型名右侧的展示文本，如「5.5x」（可选） */
  suffix?: string;
}

export interface ProviderConfig {
  format: "openai" | "anthropic";
  providerId: string;
  baseUrl: string;
  apiKey: string;
  models: ModelConfig[];
  logo?: string;
}

export interface SettingValue {
  channel?: ChannelType;
  mybricksAiToken?: string;
  /** @deprecated 使用 providers 替代 */
  customProvider?: "openai" | "anthropic";
  /** @deprecated 使用 providers 替代 */
  customApiUrl?: string;
  /** @deprecated 使用 providers 替代 */
  customApiKey?: string;
  /** @deprecated 使用 providers 替代 */
  customModel?: string;
  /** 自定义渠道的多供应商配置 */
  providers?: ProviderConfig[];
}

export interface AboutItem {
  label: string;
  value: string;
  type: "text" | "link";
}

export interface SettingModalProps {
  open: boolean;
  onClose: () => void;
  afterClose?: () => void;
  value?: SettingValue;
  onChange?: (value: SettingValue) => void;
  onSave?: (value: SettingValue) => void;
  channels?: ChannelType[];
  name?: string;
  version?: string;
  aboutItems?: AboutItem[];
}

type TabKey = "about" | "model";

export const SettingModal: React.FC<SettingModalProps> = ({
  open,
  onClose,
  afterClose,
  value = {},
  onChange,
  onSave,
  channels,
  name,
  version,
  aboutItems,
}) => {
  const [activeTab, setActiveTab] = useState<TabKey>('model');
  const [localValue, setLocalValue] = useState<SettingValue>(value);
  const localValueRef = useRef(localValue);
  const effectiveChannel = resolveChannel(localValue.channel, channels);

  const handleValueChange = (newValue: SettingValue) => {
    localValueRef.current = newValue;
    setLocalValue(newValue);
    onChange?.(newValue);
  };

  const handleClose = () => {
    onClose();
    // 原生无退场动画，关闭即回调（宿主靠它在 render(open=false) 后卸载容器）
    afterClose?.();
  };

  const tabs: Array<{ key: TabKey; label: string }> = [
    { key: 'model', label: lang.settings.modelService() },
    { key: 'about', label: lang.settings.about() },
  ];

  return (
    <Modal
      open={open}
      onClose={onClose}
      afterClose={afterClose}
      title={lang.settings.title()}
      width={800}
    >
      <div className={css.modalContent}>
        <div className={css.sidebar}>
          {tabs.map((tab) => (
            <div
              key={tab.key}
              className={`${css.sidebarItem} ${activeTab === tab.key ? css.active : ""}`}
              onClick={() => setActiveTab(tab.key)}
            >
              {tab.label}
            </div>
          ))}
        </div>
        <div className={css.mainContent}>
          {activeTab === "about" && (
            <About
              name={name}
              version={version}
              items={aboutItems}
              channel={effectiveChannel}
              onGoToModelService={() => setActiveTab("model")}
            />
          )}
          {activeTab === "model" && (
            <ModelService value={localValue} onChange={handleValueChange} onSave={onSave} channels={channels} />
          )}
        </div>
      </div>
    </Modal>
  );
};
