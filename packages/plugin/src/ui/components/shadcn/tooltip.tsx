import React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";

/** 插件内统一的悬停提示（Radix + antd 风格深色卡片，portal 到 body 不受面板裁剪/锚定影响） */
export function Tooltip(props: {
  title: string;
  children: React.ReactNode;
  side?: "top" | "bottom";
}) {
  return (
    <TooltipPrimitive.Provider delayDuration={300} skipDelayDuration={300}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>{props.children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            side={props.side ?? "bottom"}
            sideOffset={4}
            style={{
              backgroundColor: "rgba(0, 0, 0, 0.85)",
              color: "#fff",
              fontSize: 12,
              lineHeight: "18px",
              padding: "5px 10px",
              borderRadius: 6,
              boxShadow: "0 4px 12px rgba(0, 0, 0, 0.2)",
              maxWidth: 220,
              zIndex: 9999,
            }}
          >
            {props.title}
            {/* antd 风格的指向小三角，填色与卡片底色一致 */}
            <TooltipPrimitive.Arrow style={{ fill: "rgba(0, 0, 0, 0.85)" }} width={10} height={5} />
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
