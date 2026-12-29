/**
 * Inline pi extension: Ask-mode confirms for bash/write/edit.
 */
import type { ExtensionAPI, ExtensionFactory, InlineExtension } from "@earendil-works/pi-coding-agent";
import {
  askBlockResult,
  needsAskConfirm,
  summarizeToolCall,
  type AgentMode,
  type ToolPreset,
} from "./approval-policy.ts";

export type AgentModeRef = { current: AgentMode; toolPreset?: ToolPreset };

export function createDesktopApprovalFactory(modeRef: AgentModeRef): ExtensionFactory {
  return (pi: ExtensionAPI) => {
    // Pi 0.87+ 的 systemPrompt 是只读属性（不能再直接给 agent.state.systemPrompt 赋值）。
    // 工具全关（preset=none 且不是 plan）时，改由 before_agent_start 返回空串来清空提示词
    // （与上游 v0.14.1 同一做法）。
    pi.on("before_agent_start", () => {
      if ((modeRef.toolPreset ?? "default") === "none" && modeRef.current !== "plan") {
        return { systemPrompt: "" };
      }
    });
    pi.on("tool_call", async (event, ctx) => {
      if (!needsAskConfirm(modeRef.current, event.toolName)) return;
      // 标题用 i18n key 约定传给界面（服务端不知道界面语言）：i18n:<key>|<参数>
      const ok = await ctx.ui.confirm(
        "i18n:approval.confirmToolTitle",
        summarizeToolCall(event.toolName, event.input)
      );
      if (!ok) return askBlockResult();
    });
  };
}

export function desktopApprovalInlineExtension(modeRef: AgentModeRef): InlineExtension {
  return {
    name: "desktop-approval",
    factory: createDesktopApprovalFactory(modeRef),
  };
}
