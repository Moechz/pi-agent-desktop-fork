"use client";
import { createPortal } from "react-dom";
import { withBasePath } from "../lib/base-path.ts";

import { useState, useCallback, useRef, useEffect, useLayoutEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { SessionSidebar } from "./SessionSidebar";
import { ChatWindow } from "./ChatWindow";
import { FileViewer } from "./FileViewer";
import { TabBar } from "./TabBar";
import { ModelsConfig } from "./ModelsConfig";
import { SkillsConfig } from "./SkillsConfig";
import { BranchNavigator } from "./BranchNavigator";
import { ExtensionsConfigModal } from "./ExtensionsConfigModal";
import { SessionExportModal } from "./SessionExportModal";
import { BranchCloneModal, type BranchCloneMode } from "./BranchCloneModal";
import { DirectoryPickerHost } from "./DirectoryPickerHost";
import { SettingsModal, type SettingsTab } from "./SettingsModal";
import { useTheme } from "@/hooks/useTheme";
import type { SessionInfo, SessionTreeNode, StatuslineResponse } from "@/lib/types";
import type { ChatInputHandle } from "./ChatInput";
import { usePanelLayout } from "@/hooks/usePanelLayout";
import { useDismissOnOutsideClick } from "@/hooks/useDismissOnOutsideClick";
import { fetchSession } from "@/hooks/agent-session/session-loader-api";
import { useFileTabs } from "@/hooks/useFileTabs";
import { StatsBar, type SessionStats, type ContextUsage } from "./StatsBar";
import { useI18n } from "./I18nProvider";
import { LOCALE_ENDONYMS, SUPPORTED_LOCALES, type LocalePreference } from "@/lib/i18n";

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return target.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function getPathName(path: string | null): string {
  if (!path) return "Pi";
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? "Pi";
}

const SHELL_MENU_GAP = 6;
const SHELL_MENU_EDGE_PADDING = 8;
const SHELL_MENU_RIGHT_OFFSET = 4;

/** Top-level application shell managing sidebars, chat workspace, file viewer tabs, and global modals/settings. */
export function AppShell() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isDark, toggleTheme } = useTheme();
  const { preference: localePreference, setPreference: setLocalePreference, t } = useI18n();
  const [selectedSession, setSelectedSession] = useState<SessionInfo | null>(null);
  // When user clicks +, we only store the cwd — no fake session id
  const [newSessionCwd, setNewSessionCwd] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [sessionKey, setSessionKey] = useState(0);
  const [explorerRefreshKey, setExplorerRefreshKey] = useState(0);
  const [modelsConfigOpen, setModelsConfigOpen] = useState(false);
  const [modelsRefreshKey, setModelsRefreshKey] = useState(0);
  const [skillsConfigOpen, setSkillsConfigOpen] = useState(false);
  const [extensionsModalOpen, setExtensionsModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>("general");
  const [settingsAutoCheck, setSettingsAutoCheck] = useState(false);
  const [hasUpdateBadge, setHasUpdateBadge] = useState(false);
  const [followStreaming, setFollowStreaming] = useState(true);
  const desktopSettingsRevisionRef = useRef(0);
  const [shellMenuOpen, setShellMenuOpen] = useState(false);
  const shellMenuRef = useRef<HTMLDivElement>(null);
  // 菜单本体（portal 到 body 后与按钮容器分处两棵子树）
  const shellMenuPanelRef = useRef<HTMLDivElement>(null);
  const shellMenuButtonRef = useRef<HTMLButtonElement>(null);
  const [shellMenuPosition, setShellMenuPosition] = useState<{ top: number; right: number } | null>(null);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportSessionId, setExportSessionId] = useState<string | null>(null);
  const [branchCloneModal, setBranchCloneModal] = useState<{
    isOpen: boolean;
    mode: BranchCloneMode;
    sessionId: string | null;
    targetEntryId?: string;
  }>({ isOpen: false, mode: "branch", sessionId: null });
  const chatInputRef = useRef<ChatInputHandle | null>(null);
  const topBarRef = useRef<HTMLDivElement>(null);
  const {
    sidebarOpen,
    setSidebarOpen,
    rightPanelOpen,
    setRightPanelOpen,
    panelWidths,
    resizingSide,
    beginPanelResize,
  } = usePanelLayout();

  const {
    fileTabs,
    activeFileTabId,
    setActiveFileTabId,
    handleOpenFile,
    handleCloseFileTab,
  } = useFileTabs(
    () => setRightPanelOpen(true),
    () => setRightPanelOpen(false)
  );

  // Branch navigator state — populated by ChatWindow via onBranchDataChange
  const [branchTree, setBranchTree] = useState<SessionTreeNode[]>([]);
  const [branchActiveLeafId, setBranchActiveLeafId] = useState<string | null>(null);
  const branchLeafChangeFnRef = useRef<((leafId: string | null) => void) | null>(null);

  const handleBranchDataChange = useCallback(
    (tree: SessionTreeNode[], activeLeafId: string | null, onLeafChange: (leafId: string | null) => void) => {
      setBranchTree(tree);
      setBranchActiveLeafId(activeLeafId);
      branchLeafChangeFnRef.current = onLeafChange;
    },
    []
  );

  const handleBranchLeafChange = useCallback((leafId: string | null) => {
    branchLeafChangeFnRef.current?.(leafId);
  }, []);

  const [systemPrompt, setSystemPrompt] = useState<string | null>(null);
  const [loadingSystemPrompt, setLoadingSystemPrompt] = useState(false);

  const handleSystemPromptChange = useCallback((prompt: string | null) => {
    setSystemPrompt(prompt);
  }, []);

  const [sessionStats, setSessionStats] = useState<SessionStats | null>(null);
  const [currentModel, setCurrentModel] = useState<{ provider: string; modelId: string } | null>(null);
  const [contextUsage, setContextUsage] = useState<ContextUsage | null>(null);
  // Workspace status line (git + workspace state), refreshed by /statusline.
  const [statusline, setStatusline] = useState<StatuslineResponse | null>(null);
  // /statusline toggles the workspace section of the status bar.
  const [statuslineVisible, setStatuslineVisible] = useState(false);

  const handleSessionStatsChange = useCallback((stats: SessionStats | null) => {
    setSessionStats(stats);
  }, []);

  const handleModelChange = useCallback((model: { provider: string; modelId: string } | null) => {
    setCurrentModel(model);
  }, []);

  const handleContextUsageChange = useCallback((usage: ContextUsage | null) => {
    setContextUsage(usage);
  }, []);

  const handleStatusline = useCallback((status: StatuslineResponse) => {
    setStatusline(status);
    setStatuslineVisible((visible) => !visible);
  }, []);

  const handleDesktopSettingsChange = useCallback(
    (settings: { followStreaming?: boolean; closeAction?: "tray" | "quit" }) => {
      desktopSettingsRevisionRef.current += 1;
      if (typeof settings.followStreaming === "boolean") {
        setFollowStreaming(settings.followStreaming);
      }
      if (settings.closeAction === "tray" || settings.closeAction === "quit") {
        (
          window as Window & {
            electronAPI?: { setCloseAction?: (action: "tray" | "quit") => void };
          }
        ).electronAPI?.setCloseAction?.(settings.closeAction);
      }
    },
    []
  );

  // Single active panel — only one dropdown open at a time
  const [activeTopPanel, setActiveTopPanel] = useState<"branches" | "system" | null>(null);
  const [topPanelPos, setTopPanelPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const topPanelRef = useRef<HTMLDivElement>(null);

  const toggleTopPanel = useCallback((panel: "branches" | "system") => {
    setActiveTopPanel((cur) => (cur === panel ? null : panel));
  }, []);

  // 顶层面板（系统提示词 / 分支）点外部 / Esc 关闭。
  // topBarRef 也算“内部”：面板由工具条上的菜单项唤起，只看面板自身的话，
  // 按钮上的 pointerdown 会先关闭、随后的 click 又把它打开（永远关不掉）。
  // 用户反馈（2026-10-01）：该面板此前**根本没接已有的关闭机制**（仓库里 5 处浮层都已接），
  // 只能“再点一次同一个菜单项”才能关。
  useDismissOnOutsideClick([topPanelRef, topBarRef], activeTopPanel !== null, () => {
    setActiveTopPanel(null);
  });

  // ① 打开「系统提示词」面板时**按需拉一次**：`?includeState` 走 peekState()，
  //    不会重置服务端 10 分钟空闲回收计时（无副作用）。
  //    背景：提示词是 pi 运行时拼装的、**不落盘**，原先只在「每轮跑完」或「打开时恰好在跑」才有内容，
  //    因此打开一个空闲的历史会话时常看到空白（用户反馈“看不见系统提示词”）。
  useEffect(() => {
    if (activeTopPanel !== "system") return;
    if (systemPrompt !== null) return; // 已有内容（跑完推送过来的）不重复拉
    const sid = selectedSession?.id;
    if (!sid) return;
    let alive = true;
    void (async () => {
      try {
        const data = (await fetchSession(sid, true)) as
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
  }, [activeTopPanel, systemPrompt, selectedSession?.id]);

  /**
   * ② 冷会话「载入系统提示词」：显式唤醒服务端 agent（它会读 AGENTS.md 并拼装 prompt）。
   *
   * 为什么必须有副作用提示：空闲会话的提示词**根本不存在**（不落盘），只能让服务端起一个
   * agent 实例才能看到。代价：该会话会常驻到空闲回收；未信任的项目会返回 409
   * （此处只回落到提示文案 —— 正常发消息时应用本就会弹信任确认）。
   */
  const loadSystemPrompt = useCallback(async () => {
    const sid = selectedSession?.id;
    if (!sid) return;
    setLoadingSystemPrompt(true);
    try {
      const res = await fetch(withBasePath(`/api/agent/${encodeURIComponent(sid)}`), {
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
      const data = (await fetchSession(sid, true)) as
        | { agentState?: { state?: { systemPrompt?: string } } }
        | null;
      const prompt = data?.agentState?.state?.systemPrompt;
      if (typeof prompt === "string") setSystemPrompt(prompt);
    } catch (error) {
      console.warn("[system-prompt] 载入失败", error);
    } finally {
      setLoadingSystemPrompt(false);
    }
  }, [selectedSession?.id]);

  useDismissOnOutsideClick([shellMenuRef, shellMenuPanelRef], shellMenuOpen, (reason) => {
    setShellMenuOpen(false);
    if (reason === "escape") shellMenuButtonRef.current?.focus();
  });

  const updateShellMenuPosition = useCallback(() => {
    const button = shellMenuButtonRef.current;
    if (!button) return;

    const rect = button.getBoundingClientRect();
    // 视口内夹取：菜单用 fixed + 视口坐标定位，任何引擎下都不能跑出可视区域。
    // （真机反馈过弹窗“跑到最下层”——根因是祖先元素成为固定定位包含块时坐标被错误解释）
    const viewportWidth = window.visualViewport?.width ?? window.innerWidth;
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    const menuHeight = shellMenuPanelRef.current?.offsetHeight ?? 0;
    const preferredTop = rect.bottom + SHELL_MENU_GAP;
    const maxTop = viewportHeight - menuHeight - SHELL_MENU_EDGE_PADDING;

    setShellMenuPosition({
      top:
        menuHeight > 0
          ? Math.max(SHELL_MENU_EDGE_PADDING, Math.min(preferredTop, maxTop))
          : preferredTop,
      right: Math.max(
        SHELL_MENU_EDGE_PADDING,
        viewportWidth - rect.right + SHELL_MENU_RIGHT_OFFSET,
      ),
    });
  }, []);

  useLayoutEffect(() => {
    if (!shellMenuOpen) return;
    updateShellMenuPosition();
    window.addEventListener("resize", updateShellMenuPosition);
    return () => window.removeEventListener("resize", updateShellMenuPosition);
  }, [shellMenuOpen, updateShellMenuPosition]);

  useEffect(() => {
    if (!activeTopPanel || !topBarRef.current) return;
    const update = () => {
      const rect = topBarRef.current!.getBoundingClientRect();
      setTopPanelPos({ top: rect.bottom, left: rect.left, width: rect.width });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(topBarRef.current);
    return () => ro.disconnect();
  }, [activeTopPanel]);

  const [initialSessionId, setInitialSessionId] = useState<string | null>(null);
  const [initialSessionRestored, setInitialSessionRestored] = useState(false);
  const [activeCwd, setActiveCwd] = useState<string | null>(null);

  useEffect(() => {
    const s = searchParams.get("session");
    if (s) {
      setInitialSessionId(s);
    } else {
      setInitialSessionRestored(true);
    }
  }, [searchParams]);

  const handleCwdChange = useCallback((cwd: string | null) => {
    setActiveCwd(cwd);
    setExplorerRefreshKey((k) => k + 1);
    // 注意：这里**不能**做「解除目录隐藏」——应用启动时恢复上次目录也会走到这里，
    // 会把用户刚移除的目录又拉回来（实测踩到）。解除隐藏只放在用户点击处：
    // 侧栏「历史目录列表」行 / 自定义路径，以及输入框目录弹窗的选中。
  }, []);

  const handleSelectSession = useCallback(
    (session: SessionInfo, isRestore?: boolean) => {
      setSelectedSession(session);
      setNewSessionCwd(null);
      setSessionKey((k) => k + 1);
      setBranchTree([]);
      setBranchActiveLeafId(null);
      setSystemPrompt(null);
      setActiveTopPanel(null);

      if (session.cwd && session.cwd !== activeCwd) {
        setActiveCwd(session.cwd);
        setExplorerRefreshKey((k) => k + 1);
      }

      if (!isRestore) {
        router.replace(`/?session=${encodeURIComponent(session.id)}`, { scroll: false });
      }
      setInitialSessionRestored(true);
    },
    [router, activeCwd]
  );

  const handleNewSession = useCallback(
    (tempId: string, cwd: string) => {
      setSelectedSession(null);
      setNewSessionCwd(cwd);
      setSessionKey((k) => k + 1);
      setBranchTree([]);
      setBranchActiveLeafId(null);
      setSystemPrompt(null);
      setActiveTopPanel(null);

      if (cwd !== activeCwd) {
        setActiveCwd(cwd);
        setExplorerRefreshKey((k) => k + 1);
      }

      router.replace("/", { scroll: false });
    },
    [router, activeCwd]
  );

  // P17：编写器目录弹窗切换目录——复用侧栏「新会话」同一处理（清会话/设新会话目录/切项目/刷新）
  const handleNewSessionCwdChange = useCallback(
    (cwd: string) => handleNewSession("", cwd),
    [handleNewSession],
  );

  const handleSessionCreated = useCallback((session: SessionInfo) => {
    setRefreshKey((k) => k + 1);
    router.replace(`/?session=${encodeURIComponent(session.id)}`, { scroll: false });
  }, [router]);


  const handleSessionForked = useCallback(
    (newId: string) => {
      setRefreshKey((k) => k + 1);
      void (async () => {
        try {
          const { resolveForkedSession } = await import("@/lib/fork-session-wait");
          const found = await resolveForkedSession(
            newId,
            async () => {
              const res = await fetch(withBasePath("/api/sessions"));
              if (!res.ok) return [];
              const data = (await res.json()) as { sessions: SessionInfo[] };
              return data.sessions;
            },
            async (id) => {
              const res = await fetch(withBasePath(`/api/sessions/${encodeURIComponent(id)}`));
              if (!res.ok) return null;
              const data = (await res.json()) as { info?: SessionInfo | null };
              return data.info ?? null;
            }
          );
          if (found) handleSelectSession(found, false);
        } catch {
          // ignore
        }
      })();
    },
    [handleSelectSession]
  );

  const handleAgentEnd = useCallback(() => {
    setRefreshKey((k) => k + 1);
    setExplorerRefreshKey((k) => k + 1);
  }, []);

  const handleAtMention = useCallback((relativePath: string) => {
    chatInputRef.current?.insertText(`@${relativePath}`);
  }, []);

  const handleInitialRestoreDone = useCallback(() => {
    setInitialSessionRestored(true);
  }, []);

  const handleSessionDeleted = useCallback(
    (sessionId: string) => {
      setRefreshKey((k) => k + 1);
      if (selectedSession?.id === sessionId) {
        const cwd = selectedSession.cwd;
        setSelectedSession(null);
        setNewSessionCwd(cwd ?? null);
        setSessionKey((k) => k + 1);
        setBranchTree([]);
        setBranchActiveLeafId(null);
        setSystemPrompt(null);
        setActiveTopPanel(null);
        router.replace("/", { scroll: false });
      }
    },
    [selectedSession, router]
  );


  useEffect(() => {
    const win = window as Window & {
      electronAPI?: {
        onOpenSettings?: (cb: (payload: { tab?: SettingsTab }) => void) => () => void;
        onUpdateStatus?: (cb: (status: { status: string }) => void) => () => void;
        onUpdateAvailable?: (cb: () => void) => () => void;
        onUpdateDownloaded?: (cb: () => void) => () => void;
      };
    };
    const cleanups: (() => void)[] = [];
    if (win.electronAPI?.onOpenSettings) {
      cleanups.push(
        win.electronAPI.onOpenSettings((payload) => {
          setSettingsInitialTab(payload?.tab ?? "general");
          setSettingsModalOpen(true);
        })
      );
    }
    if (win.electronAPI?.onUpdateStatus) {
      cleanups.push(
        win.electronAPI.onUpdateStatus((status) => {
          setHasUpdateBadge(status.status === "available" || status.status === "downloaded");
        })
      );
    }
    if (win.electronAPI?.onUpdateAvailable) {
      cleanups.push(win.electronAPI.onUpdateAvailable(() => setHasUpdateBadge(true)));
    }
    if (win.electronAPI?.onUpdateDownloaded) {
      cleanups.push(win.electronAPI.onUpdateDownloaded(() => setHasUpdateBadge(true)));
    }
    let cancelled = false;
    const revision = desktopSettingsRevisionRef.current;
    fetch(withBasePath("/api/desktop-settings"))
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            closeAction?: "tray" | "quit";
            followStreaming?: boolean;
          } | null
        ) => {
          if (cancelled || revision !== desktopSettingsRevisionRef.current || !data) {
            return;
          }
          if (typeof data.followStreaming === "boolean") {
            setFollowStreaming(data.followStreaming);
          }
          if (data.closeAction === "tray" || data.closeAction === "quit") {
            (
              window as Window & {
                electronAPI?: { setCloseAction?: (action: "tray" | "quit") => void };
              }
            ).electronAPI?.setCloseAction?.(data.closeAction);
          }
        }
      )
      .catch(() => {});
    return () => {
      cancelled = true;
      for (const cleanup of cleanups) cleanup();
    };
  }, []);

  // Keyboard shortcuts: Windows-oriented app commands + universal Cmd/Ctrl+, for Settings.
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key === ",") {
        e.preventDefault();
        setSettingsInitialTab("general");
        setSettingsModalOpen((open) => !open);
        return;
      }

      if (!e.ctrlKey || e.metaKey || isEditableTarget(e.target)) return;
      const key = e.key.toLowerCase();

      if (e.altKey && !e.shiftKey && key === "b") {
        e.preventDefault();
        setRightPanelOpen((v) => !v);
        return;
      }
      if (e.altKey) return;

      if (!e.shiftKey && key === "b") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
        return;
      }
      if (e.shiftKey && key === "b") {
        e.preventDefault();
        setRightPanelOpen((v) => !v);
        return;
      }
      if (e.shiftKey && key === "m") {
        e.preventDefault();
        setModelsConfigOpen(true);
        return;
      }
      if (e.shiftKey && key === "s") {
        const cwd = activeCwd ?? selectedSession?.cwd ?? newSessionCwd;
        if (!cwd) return;
        e.preventDefault();
        setSkillsConfigOpen(true);
        return;
      }
      if (e.shiftKey && key === "t") {
        e.preventDefault();
        toggleTheme();
        return;
      }
      if (e.shiftKey && key === "f") {
        e.preventDefault();
        setRightPanelOpen(true);
        return;
      }
      if (!e.shiftKey && key === "n") {
        const cwd = activeCwd ?? selectedSession?.cwd ?? newSessionCwd;
        if (!cwd) return;
        e.preventDefault();
        handleNewSession("", cwd);
      }
    };
    
    window.addEventListener("keydown", handler);
    return () => {
      window.removeEventListener("keydown", handler);
    };
  }, [activeCwd, handleNewSession, newSessionCwd, selectedSession?.cwd, toggleTheme, setRightPanelOpen, setSidebarOpen]);

  const effectiveNewSessionCwd = newSessionCwd ?? (selectedSession === null && activeCwd ? activeCwd : null);
  const showChat = selectedSession !== null || effectiveNewSessionCwd !== null;
  const showPlaceholder = initialSessionRestored && !showChat;
  const activeFileTab = fileTabs.find((t) => t.id === activeFileTabId) ?? null;

  const sidebarContent = (
    <>
      <SessionSidebar
        selectedSessionId={selectedSession?.id ?? null}
        onSelectSession={handleSelectSession}
        onNewSession={handleNewSession}
        initialSessionId={initialSessionId}
        onInitialRestoreDone={handleInitialRestoreDone}
        refreshKey={refreshKey}
        onSessionDeleted={handleSessionDeleted}
        onBranchSession={async (s) => {
          let targetEntryId = s.leafEntryId;
          if (!targetEntryId && s.id === selectedSession?.id) {
            targetEntryId = selectedSession.leafEntryId ?? branchActiveLeafId ?? undefined;
          }
          if (!targetEntryId) {
            try {
              const res = await fetch(withBasePath(`/api/sessions/${encodeURIComponent(s.id)}`));
              if (res.ok) {
                const data = (await res.json()) as { context?: { entryIds?: string[] } };
                if (data.context?.entryIds?.length) {
                  targetEntryId = data.context.entryIds[data.context.entryIds.length - 1];
                }
              }
            } catch {}
          }
          setBranchCloneModal({
            isOpen: true,
            mode: "branch",
            sessionId: s.id,
            targetEntryId,
          });
        }}
        onCloneSession={(s) => setBranchCloneModal({ isOpen: true, mode: "clone", sessionId: s.id })}
        onExportSession={(s) => { setExportSessionId(s.id); setExportModalOpen(true); }}
        selectedCwd={activeCwd ?? selectedSession?.cwd ?? newSessionCwd ?? null}
        onCwdChange={handleCwdChange}
        onOpenFile={handleOpenFile}
        explorerRefreshKey={explorerRefreshKey}
        onAtMention={handleAtMention}
      />
      <div className="p-2 shrink-0 flex justify-start gap-1">
        {(
          [
            {
              label: t("shell.models"),
              onClick: () => setModelsConfigOpen(true),
              disabled: false,
              badge: false,
              icon: (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="4" y="4" width="16" height="16" rx="2" />
                  <rect x="9" y="9" width="6" height="6" />
                  <line x1="9" y1="1" x2="9" y2="4" />
                  <line x1="15" y1="1" x2="15" y2="4" />
                  <line x1="9" y1="20" x2="9" y2="23" />
                  <line x1="15" y1="20" x2="15" y2="23" />
                  <line x1="20" y1="9" x2="23" y2="9" />
                  <line x1="20" y1="14" x2="23" y2="14" />
                  <line x1="1" y1="9" x2="4" y2="9" />
                  <line x1="1" y1="14" x2="4" y2="14" />
                </svg>
              ),
            },
            {
              label: t("shell.skills"),
              onClick: () => setSkillsConfigOpen(true),
              disabled: !activeCwd && !selectedSession?.cwd && !newSessionCwd,
              badge: false,
              icon: (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 2L2 7l10 5 10-5-10-5z" />
                  <path d="M2 17l10 5 10-5" />
                  <path d="M2 12l10 5 10-5" />
                </svg>
              ),
            },
            {
              label: t("shell.settings"),
              onClick: () => {
                setSettingsInitialTab("general");
                setSettingsModalOpen(true);
              },
              disabled: false,
              badge: hasUpdateBadge,
              icon: (
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              ),
            },
          ] as { label: string; onClick: () => void; disabled: boolean; badge?: boolean; icon: React.ReactNode }[]
        ).map(({ label, onClick, disabled, badge, icon }) => (
          <button
            key={label}
            onClick={onClick}
            disabled={disabled}
            title={label}
            aria-label={label}
            className={`relative flex-1 flex items-center justify-center gap-1.5 h-control-height p-0 bg-transparent border-none rounded-control text-[12px] transition-[background-color,color,opacity,transform] duration-150 motion-reduce:transition-none ${
              disabled
                ? "cursor-default opacity-35 text-text-muted"
                : "cursor-pointer text-text-muted hover:bg-bg-hover hover:text-text active:scale-[0.97] motion-reduce:active:scale-100"
            }`}
          >
            {icon}
            {label}
            {badge && (
              <span
                className="w-1.5 h-1.5 rounded-full bg-accent shrink-0"
                aria-hidden="true"
              />
            )}
          </button>
        ))}
      </div>
    </>
  );

  return (
    <>
      <div className="flex h-screen overflow-hidden bg-bg">
        {/* Mobile overlay backdrop */}
        <div
          className="sidebar-overlay-backdrop fixed inset-0 z-[199] bg-black/40 transition-opacity duration-250 ease-in-out"
          onClick={() => setSidebarOpen(false)}
          style={{
            opacity: sidebarOpen ? 1 : 0,
            pointerEvents: sidebarOpen ? "auto" : "none",
          }}
        />

        {/* Left sidebar */}
        <div
          className={`sidebar-container${sidebarOpen ? " sidebar-open" : " sidebar-closed"}${resizingSide === "left" ? " is-resizing" : ""} material-sidebar border-r border-divider flex flex-col shrink-0 z-[200]`}
          style={{
            width: sidebarOpen ? panelWidths.left : 0,
            minWidth: sidebarOpen ? panelWidths.left : 0,
          }}
        >
          {sidebarContent}
          {sidebarOpen && (
            <div
              className="panel-resize-handle panel-resize-handle-left"
              role="separator"
              aria-orientation="vertical"
              aria-label={t("shell.resizeSidebar")}
              onPointerDown={(e) => beginPanelResize("left", e)}
            />
          )}
        </div>

        {/* Center: chat */}
        <div className="relative flex-1 flex flex-col overflow-hidden min-w-0">
          {/* Top bar with sidebar toggle */}
          <div ref={topBarRef} className="material-toolbar flex items-center shrink-0 border-b border-divider h-toolbar-height [-webkit-app-region:drag]">
            <div
              aria-hidden="true"
              className={`macos-titlebar-leading-safe-area${sidebarOpen ? "" : " is-active"}`}
            />
            <button
              onClick={() => setSidebarOpen((v) => !v)}
              title={sidebarOpen ? t("shell.hideSidebar") : t("shell.showSidebar")}
              aria-label={sidebarOpen ? t("shell.hideSidebar") : t("shell.showSidebar")}
              className="flex items-center justify-center w-9 h-full p-0 bg-transparent border-none border-r border-divider text-text-muted hover:text-text cursor-pointer shrink-0 transition-colors duration-150 [-webkit-app-region:no-drag]"
            >
              {sidebarOpen ? (
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="2" />
                  <line x1="9" y1="3" x2="9" y2="21" />
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="18" x2="21" y2="18" />
                </svg>
              )}
            </button>
            <div className="hidden min-w-0 items-center gap-1.5 px-3 text-[12px] select-none md:flex">
              <span className="max-w-36 truncate font-medium text-text">{getPathName(activeCwd)}</span>
              {showChat && (
                <>
                  <span className="text-text-dim">/</span>
                  <span className="max-w-52 truncate text-text-muted">
                    {selectedSession?.name || selectedSession?.firstMessage || t("shell.newSessionName")}
                  </span>
                </>
              )}
            </div>
            {showChat && (
              <div className="flex items-stretch h-full [-webkit-app-region:no-drag]">
                <BranchNavigator
                  tree={branchTree}
                  activeLeafId={branchActiveLeafId}
                  onLeafChange={handleBranchLeafChange}
                  onBranch={() => {
                    if (selectedSession) {
                      setBranchCloneModal({
                        isOpen: true,
                        mode: "branch",
                        sessionId: selectedSession.id,
                        targetEntryId: branchActiveLeafId ?? undefined,
                      });
                    }
                  }}
                  onClone={() => {
                    if (selectedSession) {
                      setBranchCloneModal({
                        isOpen: true,
                        mode: "clone",
                        sessionId: selectedSession.id,
                      });
                    }
                  }}
                  inline
                  containerRef={topBarRef}
                  open={activeTopPanel === "branches"}
                  onToggle={() => toggleTopPanel("branches")}
                  hasSession={!!selectedSession}
                />

              </div>
            )}
            <div className="flex-1" />
            <StatsBar
              showChat={showChat}
              sessionStats={sessionStats}
              contextUsage={contextUsage}
              currentProvider={currentModel?.provider}
              statusline={statuslineVisible ? statusline : null}
            />
            <div ref={shellMenuRef} className="relative h-full [-webkit-app-region:no-drag]">
              <button
                ref={shellMenuButtonRef}
                type="button"
                onClick={() => setShellMenuOpen((open) => !open)}
                aria-label={t("shell.workbenchMenu")}
                aria-haspopup="menu"
                aria-controls="workbench-menu"
                aria-expanded={shellMenuOpen}
                className="flex h-full w-9 items-center justify-center border-none border-l border-divider bg-transparent text-text-muted transition-colors duration-150 hover:text-text"
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" />
                </svg>
              </button>
              {shellMenuOpen &&
                shellMenuPosition &&
                typeof document !== "undefined" &&
                // portal 到 body：菜单不再受侧边栏/工具条的层叠上下文、
                // transform / backdrop-filter 等“固定定位包含块”影响 —— 始终在最上层且可点击。
                createPortal(
                  <div
                    ref={shellMenuPanelRef}
                    id="workbench-menu"
                    role="menu"
                    /* 宽度内容自适应（w-max）+ 上下限：英文等较长文案下弹窗自然变宽，
                       而不是挤压/截断内部控件；上限 + overflow-hidden 兼作极端长文案的兜底。 */
                    className="t-dropdown is-open material-popover fixed z-[1000] min-w-52 w-max max-w-[min(92vw,20rem)] overflow-hidden rounded-panel border border-border p-1.5 shadow-popover"
                    style={shellMenuPosition}
                    data-origin="top-right"
                  >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={(event) => {
                      const rect = event.currentTarget.getBoundingClientRect();
                      setShellMenuOpen(false);
                      toggleTheme({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
                    }}
                    className="flex w-full items-center gap-2 rounded-control border-none bg-transparent px-2.5 py-2 text-left text-[13px] text-text hover:bg-bg-hover"
                  >
                    <span className="w-4 text-center">{isDark ? "☀" : "◐"}</span>
                    {isDark ? t("shell.lightAppearance") : t("shell.darkAppearance")}
                  </button>
                  {showChat && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setShellMenuOpen(false); toggleTopPanel("system"); }}
                      className="flex w-full items-center gap-2 rounded-control border-none bg-transparent px-2.5 py-2 text-left text-[13px] text-text hover:bg-bg-hover"
                    >
                      <span className={`w-4 text-center ${systemPrompt ? "text-accent" : "text-text-dim"}`}>⌘</span> {t("shell.systemPrompt")}
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setShellMenuOpen(false); setExtensionsModalOpen(true); }}
                    className="flex w-full items-center gap-2 rounded-control border-none bg-transparent px-2.5 py-2 text-left text-[13px] text-text hover:bg-bg-hover"
                  >
                    <span className="w-4 text-center">⌘</span> {t("shell.extensionsMcp")}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!selectedSession}
                    onClick={() => {
                      setShellMenuOpen(false);
                      setExportSessionId(selectedSession?.id ?? null);
                      setExportModalOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-control border-none bg-transparent px-2.5 py-2 text-left text-[13px] text-text hover:bg-bg-hover disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <span className="w-4 text-center">⇩</span> {t("shell.exportSession")}
                  </button>
                  <div className="my-1 border-t border-divider" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShellMenuOpen(false);
                      setSettingsInitialTab("general");
                      setSettingsModalOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-control border-none bg-transparent px-2.5 py-2 text-left text-[12px] text-text hover:bg-bg-hover"
                  >
                    <span className="w-4 flex items-center justify-center" aria-hidden="true">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="12" cy="12" r="3" />
                        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
                      </svg>
                    </span>
                    <span className="flex-1">{t("shell.settings")}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShellMenuOpen(false);
                      setSettingsInitialTab("about");
                      setSettingsAutoCheck(true);
                      setSettingsModalOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-control border-none bg-transparent px-2.5 py-2 text-left text-[12px] text-text hover:bg-bg-hover"
                  >
                    <span className="w-4 flex items-center justify-center" aria-hidden="true">
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="23 4 23 10 17 10" />
                        <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
                      </svg>
                    </span>
                    <span className="flex-1">{t("shell.checkForUpdates")}</span>
                    {hasUpdateBadge && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-accent shrink-0"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                  <div className="my-1 border-t border-divider" />
                  <label className="flex w-full items-center gap-2 rounded-control px-2.5 py-1.5 text-[12px] text-text">
                    <span className="w-4 text-center" aria-hidden="true">🌐</span>
                    <span className="flex-1">{t("language.label")}</span>
                    <select
                      value={localePreference}
                      onChange={(event) => setLocalePreference(event.target.value as "system" | "en" | "zh-CN")}
                      aria-label={t("language.label")}
                      className="max-w-28 rounded-control border border-border bg-bg-panel px-1.5 py-1 text-[11px] text-text outline-none focus:border-focus-ring"
                    >
                      <option value="system">{t("language.system")}</option>
                      <option value="en">{t("language.english")}</option>
                      <option value="zh-CN">{t("language.chineseSimplified")}</option>
                    </select>
                  </label>
                  </div>,
                  document.body,
                )}
            </div>
            {!rightPanelOpen && (
              <>
                <button
                  onClick={() => setRightPanelOpen(true)}
                  title={t("shell.showFilePanel")}
                  aria-label={t("shell.showFilePanel")}
                  className="flex items-center justify-center w-9 h-full p-0 bg-transparent border-none border-l border-divider text-text-muted hover:text-text cursor-pointer shrink-0 transition-colors duration-150 [-webkit-app-region:no-drag]"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="3" width="18" height="18" rx="2" />
                    <line x1="15" y1="3" x2="15" y2="21" />
                  </svg>
                </button>
                <div className="w-titlebar shrink-0" />
              </>
            )}
            {/* Top panel dropdown — shared, only one active at a time */}
            {activeTopPanel &&
              topPanelPos &&
              typeof document !== "undefined" &&
              createPortal(
                <div
                  ref={topPanelRef}
                  className="fixed z-[500]"
                  style={{
                    top: topPanelPos.top,
                    left: topPanelPos.left,
                    width: topPanelPos.width,
                  }}
                >
                  {activeTopPanel === "system" && (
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
                          onClick={() => setActiveTopPanel(null)}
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
                        <div className="max-h-[min(600px,75vh)] overflow-y-auto px-4 py-3 font-mono text-[13px] leading-[1.6] whitespace-pre-wrap break-words text-text-muted">
                          {systemPrompt}
                        </div>
                      ) : systemPrompt === "" ? (
                        <div className="px-4 py-2.5 text-[13px] italic text-text-muted">
                          {t("shell.systemPromptEmpty")}
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px] italic text-text-muted">
                          <span>{t("shell.systemPromptLoadHint")}</span>
                          {selectedSession?.id && (
                            <button
                              type="button"
                              onClick={() => void loadSystemPrompt()}
                              disabled={loadingSystemPrompt}
                              className="shrink-0 cursor-pointer rounded-control border border-border bg-chrome-button-bg px-2.5 py-1 text-[12px] not-italic text-text transition-colors duration-150 hover:bg-chrome-button-hover disabled:opacity-60"
                            >
                              {t("shell.systemPromptLoad")}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>,
                document.body,
              )}
          </div>

          {/* Chat content */}
          <div className="flex-1 overflow-hidden relative">
            {showChat ? (
              <ChatWindow
                key={sessionKey}
                session={selectedSession}
                newSessionCwd={effectiveNewSessionCwd}
                onNewSessionCwdChange={handleNewSessionCwdChange}
                onAgentEnd={handleAgentEnd}
                onSessionCreated={handleSessionCreated}
                onSessionForked={handleSessionForked}
                modelsRefreshKey={modelsRefreshKey}
                followStreaming={followStreaming}
                chatInputRef={chatInputRef}
                onBranchDataChange={handleBranchDataChange}
                onSystemPromptChange={handleSystemPromptChange}
                onSessionStatsChange={handleSessionStatsChange}
                onContextUsageChange={handleContextUsageChange}
                onModelChange={handleModelChange}
                onStatusline={handleStatusline}
              />
            ) : showPlaceholder ? (
              activeCwd ? (
                <div className="h-full flex items-center justify-center text-text-muted text-[14px]">
                  {t("shell.selectSession")}
                </div>
              ) : (
                <div className="flex h-full flex-col items-center justify-center px-6 text-center select-none">
                  <div className="mb-3 grid h-10 w-10 place-items-center rounded-[13px] border border-border bg-bg-elevated font-mono text-[18px] font-semibold text-text-strong shadow-input">
                    π
                  </div>
                  <div className="text-[14px] font-medium text-text">{t("shell.openProject")}</div>
                  <div className="mt-1 max-w-64 text-[13px] leading-[1.6] text-text-muted">
                    {t("shell.openProjectHint")}
                  </div>
                </div>
              )
            ) : null}
          </div>

        </div>

        {/* Right panel: file viewer — always mounted, width animated via CSS */}
        <div
          className={`right-panel-container${rightPanelOpen ? " right-panel-open" : " right-panel-closed"}${resizingSide === "right" ? " is-resizing" : ""} flex flex-col border-l border-divider bg-bg relative`}
          style={{
            width: rightPanelOpen ? panelWidths.right : 0,
            minWidth: rightPanelOpen ? panelWidths.right : 0,
          }}
        >
          {rightPanelOpen && (
            <div
              className="panel-resize-handle panel-resize-handle-right"
              role="separator"
              aria-orientation="vertical"
              aria-label={t("shell.resizeFilePanel")}
              onPointerDown={(e) => beginPanelResize("right", e)}
            />
          )}
          {/* Right panel tab bar */}
          <div className="material-toolbar flex items-center shrink-0 border-b border-divider h-toolbar-height [-webkit-app-region:drag]">
            <div className="flex-1 overflow-hidden [-webkit-app-region:no-drag]">
              <TabBar
                tabs={fileTabs}
                activeTabId={activeFileTabId ?? ""}
                onSelectTab={setActiveFileTabId}
                onCloseTab={handleCloseFileTab}
              />
            </div>
            <button
              onClick={() => setRightPanelOpen(false)}
              title={t("shell.hideFilePanel")}
              aria-label={t("shell.hideFilePanel")}
              className="flex items-center justify-center w-9 h-full p-0 bg-transparent border-none border-l border-divider text-text hover:text-text cursor-pointer shrink-0 transition-colors duration-150 [-webkit-app-region:no-drag]"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <line x1="15" y1="3" x2="15" y2="21" />
              </svg>
            </button>
            <div className="w-titlebar shrink-0" />
          </div>

          {/* File content */}
          <div className="flex-1 overflow-hidden">
            {activeFileTab?.filePath ? (
              <FileViewer filePath={activeFileTab.filePath} cwd={activeCwd ?? undefined} />
            ) : (
              <div className="h-full flex items-center justify-center text-text-dim text-[13px]">{t("shell.noFileOpen")}</div>
            )}
          </div>
        </div>
      </div>

      {modelsConfigOpen && (
        <ModelsConfig
          onClose={() => {
            setModelsConfigOpen(false);
            setModelsRefreshKey((k) => k + 1);
          }}
        />
      )}
      {skillsConfigOpen && (activeCwd ?? selectedSession?.cwd ?? newSessionCwd) && (
        <SkillsConfig
          cwd={(activeCwd ?? selectedSession?.cwd ?? newSessionCwd)!}
          onClose={() => setSkillsConfigOpen(false)}
        />
      )}
      {/* Wave 2 Modals */}
      <ExtensionsConfigModal
        isOpen={extensionsModalOpen}
        onClose={() => setExtensionsModalOpen(false)}
        cwd={activeCwd ?? selectedSession?.cwd ?? newSessionCwd ?? undefined}
      />
      <SettingsModal
        isOpen={settingsModalOpen}
        onClose={() => setSettingsModalOpen(false)}
        initialTab={settingsInitialTab}
        isDark={isDark}
        onToggleTheme={toggleTheme}
        onOpenModels={() => setModelsConfigOpen(true)}
        onOpenSkills={() => setSkillsConfigOpen(true)}
        onOpenExtensions={() => setExtensionsModalOpen(true)}
        canOpenSkills={Boolean(activeCwd || selectedSession?.cwd || newSessionCwd)}
        autoCheckOnOpen={settingsAutoCheck}
        onAutoCheckHandled={() => setSettingsAutoCheck(false)}
        onDesktopSettingsChange={handleDesktopSettingsChange}
      />
      <SessionExportModal
        isOpen={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        sessionId={exportSessionId ?? selectedSession?.id ?? null}
      />
      <DirectoryPickerHost />
      <BranchCloneModal
        isOpen={branchCloneModal.isOpen}
        onClose={() => setBranchCloneModal((prev) => ({ ...prev, isOpen: false }))}
        mode={branchCloneModal.mode}
        sessionId={branchCloneModal.sessionId}
        targetEntryId={branchCloneModal.targetEntryId}
        cwd={activeCwd ?? selectedSession?.cwd ?? undefined}
        onSuccess={(newId) => handleSessionForked(newId)}
      />
    </>
  );
}
