"use client";

/**
 * FORK: 系统提示词面板 + 状态（上游没有这一块）。
 *
 * 从 AppShell.tsx 抽出（合并上游时 AppShell 只在两处留 `// FORK:` 接线点），
 * 合上游时的冲突面从 ~80 行降到 ~5 行。
 *
 * 语义（详见 docs/CHANGELOG 2026-10-01 条目）：
 * - 打开面板时**按需拉一次**：`?includeState` 走 peekState()，不重置空闲回收计时（无副作用）；
 * - 冷会话给显式「载入」按钮（会唤醒服务端 agent；未信任项目 409 时只回落到提示文案）。
 */
import { useCallback, useEffect, useState } from "react";
import { fetchSession } from "@/hooks/agent-session/session-loader-api";
import { withBasePath } from "../lib/base-path.ts";
import { useI18n } from "./I18nProvider";

export interface SystemPromptPanelState {
  systemPrompt: string | null;
  setSystemPrompt: (prompt: string | null) => void;
  loading: boolean;
  load: () => Promise<void>;
}

export function useSystemPromptPanel(active: boolean, sessionId?: string): SystemPromptPanelState {
  const [systemPrompt, setSystemPrompt] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // ① 打开面板时按需拉一次（已有内容不重复拉）
  useEffect(() => {
    if (!active) return;
    if (systemPrompt !== null) return;
    if (!sessionId) return;
    let alive = true;
    void (async () => {
      try {
        const data = (await fetchSession(sessionId, true)) as
          | { agentState?: { running?: boolean; state?: { systemPrompt?: string } } }
          | null;
        const prompt = data?.agentState?.state?.systemPrompt;
        if (alive && typeof prompt === "string") setSystemPrompt(prompt);
      } catch {
        /* 忽略：保持“发送消息后将加载”的提示文案 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [active, systemPrompt, sessionId]);

  // ② 冷会话显式「载入」
  const load = useCallback(async () => {
    if (!sessionId) return;
    setLoading(true);
    try {
      const res = await fetch(withBasePath(`/api/agent/${encodeURIComponent(sessionId)}`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "get_state" }),
      });
      if (!res.ok) {
        if (res.status === 409) {
          console.warn("[system-prompt] 该会话需要项目信任确认（409）；先发送一条消息即可触发确认流程");
        }
        return;
      }
      const data = (await fetchSession(sessionId, true)) as
        | { agentState?: { state?: { systemPrompt?: string } } }
        | null;
      const prompt = data?.agentState?.state?.systemPrompt;
      if (typeof prompt === "string") setSystemPrompt(prompt);
    } catch (error) {
      console.warn("[system-prompt] 载入失败", error);
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  return { systemPrompt, setSystemPrompt, loading, load };
}

export interface ForkSystemPromptPanelProps {
  systemPrompt: string | null;
  loading: boolean;
  canLoad: boolean;
  onLoad: () => void;
  onClose: () => void;
}

export function ForkSystemPromptPanel({
  systemPrompt,
  loading,
  canLoad,
  onLoad,
  onClose,
}: ForkSystemPromptPanelProps) {
  const { t } = useI18n();
  return (
    <div
      className="t-dropdown is-open overflow-hidden rounded-panel border border-border shadow-popover"
      data-origin="top-center"
      /* 底色显式内联：不依赖 --material-popover（本仓库多处同样兜底，如 ModelSelector / BranchNavigator） */
      style={{ background: "var(--bg)" }}
    >
      <div className="flex items-center justify-between gap-2 border-b border-divider px-3.5 py-2">
        <span className="text-[12px] font-medium text-text">{t("shell.systemPrompt")}</span>
        {/* 关闭按钮：此前只能“再点一次菜单项”才能关（用户反馈） */}
        <button
          type="button"
          onClick={onClose}
          aria-label={t("common.close")}
          title={t("common.close")}
          className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-control border-none bg-transparent text-text-muted transition-colors duration-150 hover:bg-bg-hover hover:text-text"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="6" y1="6" x2="18" y2="18" />
            <line x1="18" y1="6" x2="6" y2="18" />
          </svg>
        </button>
      </div>
      {systemPrompt ? (
        <div className="max-h-[min(600px,75vh)] overflow-y-auto px-4 py-3 font-mono text-[14px] leading-[1.6] whitespace-pre-wrap break-words text-text-muted">
          {systemPrompt}
        </div>
      ) : systemPrompt === "" ? (
        <div className="px-4 py-2.5 text-[14px] italic text-text-muted">
          {t("shell.systemPromptEmpty")}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-[14px] italic text-text-muted">
          <span>{t("shell.systemPromptLoadHint")}</span>
          {canLoad && (
            <button
              type="button"
              onClick={onLoad}
              disabled={loading}
              className="shrink-0 cursor-pointer rounded-control border border-border bg-chrome-button-bg px-2.5 py-1 text-[12px] not-italic text-text transition-colors duration-150 hover:bg-chrome-button-hover disabled:opacity-60"
            >
              {t("shell.systemPromptLoad")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
