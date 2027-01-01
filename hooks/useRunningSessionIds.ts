"use client";

/**
 * FORK: P15 运行中绿点 —— 轮询 /api/agent/{id} 的 running + state.isStreaming（真实状态）。
 *
 * 从 SessionSidebar.tsx 抽出：上游重写侧栏时，冲突面只剩一行 hook 调用。
 */
import { useEffect, useState } from "react";
import { withBasePath } from "../lib/base-path.ts";

export function useRunningSessionIds(sessionIds: readonly string[]): Set<string> {
  const [runningIds, setRunningIds] = useState<Set<string>>(new Set());
  const idsKey = sessionIds.join(",");

  useEffect(() => {
    let alive = true;
    const ids = idsKey ? idsKey.split(",") : [];
    const tick = async () => {
      const results = await Promise.all(
        ids.map(async (id) => {
          try {
            const a = await fetch(withBasePath(`/api/agent/${encodeURIComponent(id)}`));
            if (!a.ok) return [id, false] as const;
            const j = (await a.json()) as { running?: boolean; state?: { isStreaming?: boolean } };
            return [id, !!(j.running && j.state?.isStreaming)] as const;
          } catch {
            return [id, false] as const;
          }
        })
      );
      if (alive) setRunningIds(new Set(results.filter(([, run]) => run).map(([id]) => id)));
    };
    void tick();
    const iv = setInterval(tick, 4000);
    return () => {
      alive = false;
      clearInterval(iv);
    };
  }, [idsKey]);

  return runningIds;
}
