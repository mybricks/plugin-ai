import { useRef, useState } from "react";
import { BeautifyConfirmRenderer } from "@plugin/ui/chat/messages/tool-renders/built-ins/beautify-confirm";
import type { ToolRecord, ToolRendererContext } from "@plugin/ui/chat/messages/tool-renders";

/**
 * 「需求确认」tool-render 可视预览（不经过 Agent/LLM）。
 * 渲染层点击走 ctx.send（等同输入框发送消息），预览用 fake ctx 打 console.log。
 * 样式无需另引：组件自带 render.less（经 vite lessAsCssModules 管道），
 * 色板走 app.css :root 的 --mybricks-* 变量，与真实皮肤一致。
 */

let fakeCallIdSeq = 0;

function makeFakeTool(status: ToolRecord["status"]): ToolRecord {
  const now = Date.now();
  return {
    callId: `preview-beautify-confirm-${++fakeCallIdSeq}`,
    name: "beautify-confirm",
    args: {},
    status,
    execStartTime: now,
    execEndTime: status === "pending" ? 0 : now,
  };
}

function makeFakeCtx(tool: ToolRecord): ToolRendererContext {
  return {
    toolCallId: tool.callId,
    submit: async () => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      return true;
    },
    cancel: async () => false,
    configDirName: "playground-preview",
  };
}

interface PreviewCardProps {
  title: string;
  desc: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

function PreviewCard({ title, desc, footer, children }: PreviewCardProps) {
  return (
    <section className="pg-trp-card">
      <header className="pg-trp-card-head">
        <strong className="pg-trp-card-title">{title}</strong>
        <span className="pg-trp-card-desc">{desc}</span>
      </header>
      <div className="pg-trp-card-body">{children}</div>
      {footer}
    </section>
  );
}

/** 成功链路：点击 → 按钮翻转已确认禁用（send 打 log）。 */
function SuccessDemoCard() {
  const tool = makeFakeTool("success");
  return (
    <PreviewCard
      title="1. 待确认 → 已确认"
      desc="点击「需求确认」：按钮翻转已确认禁用，控制台打印 send 消息"
    >
      {BeautifyConfirmRenderer(tool, makeFakeCtx(tool))}
    </PreviewCard>
  );
}

/** error 态卡：契约是渲染空 fragment，这里只验证不出卡片。 */
function ErrorDemoRenderer() {
  const tool = makeFakeTool("error");
  return BeautifyConfirmRenderer(tool, makeFakeCtx(tool));
}

/** pending 静态卡：无交互。 */
function PendingDemoRenderer() {
  const tool = makeFakeTool("pending");
  return BeautifyConfirmRenderer(tool, makeFakeCtx(tool));
}

export function ToolRenderPreview() {
  const [revision, setRevision] = useState(0);

  return (
    <div className="pg-tool-render-preview">
      <div className="pg-trp-toolbar">
        <button onClick={() => setRevision((v) => v + 1)}>重置全部卡片</button>
        <span className="pg-trp-hint">
          已确认态由组件内部持有（点击后翻转，无法从外部预置），点「重置」可重放交互；
          点击会打印 <code>[preview] send message</code> 到控制台。
        </span>
      </div>
      <div className="pg-trp-grid">
        <PreviewCard title="0. pending 态（静态）" desc="工具执行中的加载卡（无按钮）">
          <PendingDemoRenderer />
        </PreviewCard>
        <SuccessDemoCard key={`success-${revision}`} />
        <PreviewCard
          title="2. error 态（契约）"
          desc="工具失败不出卡片：下方渲染结果应为空（右侧虚线框是占位说明）"
        >
          <div className="pg-trp-error-demo">
            <div className="pg-trp-error-demo-render">
              <ErrorDemoRenderer />
            </div>
            <span className="pg-trp-error-demo-note">← 空白 = 正确（error 状态渲染空 fragment）</span>
          </div>
        </PreviewCard>
      </div>
    </div>
  );
}
