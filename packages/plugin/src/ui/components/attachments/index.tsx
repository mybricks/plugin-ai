import React, { useRef, useState } from "react";
import { Close, Loading } from "../icons";
import css from "./index.less";
import classNames from "classnames";
import { ImagePreviewGroup } from "../image-preview";
import { lang } from "../../../i18n";
import { attachmentView, categoryIcon, type Attachment } from "./attachmentMeta";

interface AttachmentsProps {
  attachments: Attachment[];
  className?: string;
  onDelete?: (index: number) => void;
}

/** 附件列表：image 渲染缩略图（可预览），其余按分类渲染文件 chip（图标随分类，见 attachmentMeta） */
const AttachmentsList = (props: AttachmentsProps) => {
  const { attachments, onDelete, className } = props;
  const [preiviewVisible, setPreiviewVisible] = useState(false);
  const [preiviewCurrent, setPreiviewCurrent] = useState(0);

  // 预览时只使用已上传完成的图片附件
  const previewableAttachments = attachments.filter((a) => attachmentView(a).isImage && !a.uploading && !!a.content);

  return (
    <div className={classNames(css.attachments, className)}>
      {attachments.map((attachment, index) => {
        return (
          <AttachmentItem
            key={index}
            attachment={attachment}
            onDelete={onDelete ? () => onDelete(index) : undefined}
            onPreview={() => {
              const previewIndex = previewableAttachments.indexOf(attachment);
              if (previewIndex !== -1) {
                setPreiviewVisible(true);
                setPreiviewCurrent(previewIndex);
              }
            }}
          />
        )
      })}
      <ImagePreviewGroup
        images={previewableAttachments.map((attachment) => attachment.content as string)}
        visible={preiviewVisible}
        current={preiviewCurrent}
        onVisibleChange={setPreiviewVisible}
        onCurrentChange={setPreiviewCurrent}
      />
    </div>
  )
}

export { AttachmentsList };
export type { Attachment };

const AttachmentItem = (props: { attachment: Attachment, onDelete?: () => void; onPreview?: () => void; }) => {
  const imgRef = useRef<HTMLImageElement>(null);
  const { attachment, onDelete, onPreview } = props;
  const view = attachmentView(attachment);

  return (
    <>
      <div
        className={classNames(css.imageThumbnail, {
          [css.uploadingThumbnail]: !!attachment.uploading,
          [css.fileThumbnail]: !view.isImage && !attachment.uploading,
        })}
      >
        {attachment.uploading ? (
          <div className={css.uploadingPlaceholder} title={lang.sender.uploading()}>
            <Loading />
          </div>
        ) : !view.isImage || !attachment.content ? (
          // 文件 chip；图片缺 content（历史加载不回传 dataURI）时同样式降级为图示 chip
          <div className={css.fileChip} title={view.name}>
            <span className={css.fileChipIcon}>{categoryIcon(view.category)}</span>
            <span className={css.fileChipName}>{view.name}</span>
          </div>
        ) : (
          <img ref={imgRef} src={attachment.content} onClick={() => onPreview?.()} />
        )}
        {!attachment.uploading && onDelete && (
          <div className={css.imageDeleteContainer} onClick={onDelete}>
            <div className={css.imageDeleteIcon}>
              <Close />
            </div>
          </div>
        )}
      </div>
    </>
  )
}
