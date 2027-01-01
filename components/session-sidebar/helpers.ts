import { withBasePath } from "../../lib/base-path.ts";
import { isDirectoryPickerAvailable, requestDirectoryPick } from "../../lib/directory-picker.ts";
import { probeTosAvailabilityDetail } from "../../lib/tos-api.ts";
import type { SessionInfo } from "../../lib/types";
import { normalizeLocale, translate, type Locale } from "../../lib/i18n/index.ts";

export interface SessionTreeNode {
  session: SessionInfo;
  children: SessionTreeNode[];
}

export function formatRelativeTime(dateStr: string, locale: string = "en", compact = false): string {
  const loc = normalizeLocale(typeof locale === "string" ? locale : "en") ?? "en";
  const date = new Date(dateStr);
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  // 紧凑档（侧栏 41px 宽时间列）：中文用最短写法（3分 / 2时 / 3天 / 刚刚），
  // 其它语种走 Intl.RelativeTimeFormat 的 narrow 形式（en: 3m ago）
  const zh = loc === "zh-CN" || loc === "zh-HK";
  if (compact) {
    if (mins < 1) return zh ? "刚刚" : translate(loc, "sidebar.time.justNow");
    if (mins < 60) return zh ? `${mins}分` : new Intl.RelativeTimeFormat(loc, { style: "narrow", numeric: "always" }).format(-mins, "minute");
    if (hours < 24) return zh ? `${hours}时` : new Intl.RelativeTimeFormat(loc, { style: "narrow", numeric: "always" }).format(-hours, "hour");
    if (days < 7) return zh ? `${days}天` : new Intl.RelativeTimeFormat(loc, { style: "narrow", numeric: "always" }).format(-days, "day");
    return date.toLocaleDateString(loc, { month: "numeric", day: "numeric" });
  }
  if (mins < 1) return translate(loc, "sidebar.time.justNow");
  if (mins < 60) return translate(loc, "sidebar.time.minutesAgo", { count: mins });
  if (hours < 24) return translate(loc, "sidebar.time.hoursAgo", { count: hours });
  if (days < 7) return translate(loc, "sidebar.time.daysAgo", { count: days });
  return date.toLocaleDateString(loc);
}

type ElectronAPI = {
  selectDirectory?: () => Promise<string | null>;
};

export async function pickDirectoryFromHost(): Promise<string | null> {
  const electronAPI = (window as Window & { electronAPI?: ElectronAPI }).electronAPI;
  if (electronAPI?.selectDirectory) {
    return electronAPI.selectDirectory();
  }

  // TOS（浏览器）环境：用 TOS 官方文件管理 API 的应用内目录选择器
  // 可用性经服务端代理探测（TOS 会话 Cookie 多为 HttpOnly，前端读不到）。
  if (isDirectoryPickerAvailable()) {
    const probe = await probeTosAvailabilityDetail();
    if (probe.ok) {
      return requestDirectoryPick();
    }
    // 服务端能给出更具体的原因（如"TOS API 不可达：网页端口变了"）时优先展示它；
    // 否则按最常见的"没有可用的 TOS 会话"提示，而不是回落到"仅 Windows"的报错。
    const locale = normalizeLocale(document.documentElement.lang) ?? "en";
    throw new Error(probe.hint ?? translate(locale, "tos.sessionMissing"));
  }

  const res = await fetch(withBasePath("/api/select-directory"), { method: "POST" });
  let data: { path?: string | null; error?: string };
  try {
    data = await res.json();
  } catch {
    throw new Error(`Invalid JSON response (HTTP ${res.status})`);
  }
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data.path ?? null;
}

export function buildSessionTree(sessions: SessionInfo[]): SessionTreeNode[] {
  const byId = new Map<string, SessionTreeNode>();
  for (const s of sessions) {
    byId.set(s.id, { session: s, children: [] });
  }

  // Build a map of parentSessionId chains so we can resolve missing ancestors
  const parentOf = new Map<string, string>();
  for (const s of sessions) {
    if (s.parentSessionId) parentOf.set(s.id, s.parentSessionId);
  }

  // Walk up the parentSessionId chain to find the nearest ancestor that exists in byId
  function resolveAncestor(id: string): string | null {
    let cur = parentOf.get(id);
    const visited = new Set<string>();
    while (cur) {
      if (visited.has(cur)) return null; // cycle guard
      visited.add(cur);
      if (byId.has(cur)) return cur;
      cur = parentOf.get(cur);
    }
    return null;
  }

  const roots: SessionTreeNode[] = [];
  for (const node of byId.values()) {
    const ancestor = resolveAncestor(node.session.id);
    if (ancestor) {
      byId.get(ancestor)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  // Sort each level by modified desc
  const sort = (nodes: SessionTreeNode[]) => {
    nodes.sort((a, b) => b.session.modified.localeCompare(a.session.modified));
    nodes.forEach((n) => sort(n.children));
  };
  sort(roots);
  return roots;
}
