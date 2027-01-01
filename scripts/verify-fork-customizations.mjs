#!/usr/bin/env node
/**
 * FORK 定制锚点校验 —— 合并上游后跑一遍，确认我们的 P 系列定制没被冲掉。
 *
 * 用法:
 *   node scripts/verify-fork-customizations.mjs     # 打印报告（失败退出码 1）
 * 也可被 lib/fork-customizations.test.mjs 引用（verifyForkCustomizations()）。
 *
 * 新增定制时：把「文件 + 锚点正则」加进 CHECKS。
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** @type {{id:string,file:string,pattern:RegExp}[]} */
const CHECKS = [
  { id: "P1 块级折叠（完成态只留末 text 块）", file: "components/MessageView.tsx", pattern: /piLastTextIdx/ },
  { id: "P15 运行绿点（树）", file: "components/session-sidebar/SessionTree.tsx", pattern: /isRunning/ },
  { id: "P15 运行绿点（轮询 hook）", file: "hooks/useRunningSessionIds.ts", pattern: /export function useRunningSessionIds/ },
  { id: "P15 运行绿点（侧栏接线）", file: "components/SessionSidebar.tsx", pattern: /useRunningSessionIds\(/ },
  { id: "P18 资源管理器默认收起", file: "components/session-sidebar/projects.ts", pattern: /explorerOpen:\s*false/ },
  { id: "IME 回车守卫", file: "components/session-sidebar/SessionTree.tsx", pattern: /useImeGuard/ },
  { id: "P24 网关兼容（会话创建）", file: "lib/rpc-manager.ts", pattern: /applyGatewayDeveloperRoleCompat/ },
  { id: "P24 网关兼容（模型配置）", file: "lib/pi-runtime.ts", pattern: /applyGatewayDeveloperRoleCompat/ },
  { id: "随包搜索工具安装", file: "lib/rpc-manager.ts", pattern: /installBundledTools/ },
  { id: "系统提示词面板（实现）", file: "components/ForkSystemPromptPanel.tsx", pattern: /export function ForkSystemPromptPanel/ },
  { id: "系统提示词面板（AppShell 接线）", file: "components/AppShell.tsx", pattern: /<ForkSystemPromptPanel/ },
  { id: "系统提示词面板（clip 外点关闭）", file: "components/AppShell.tsx", pattern: /useDismissOnOutsideClick\(\[topPanelRef, topBarRef\]/ },
  { id: "托盘/对话框 i18n（tray）", file: "electron/tray.ts", pattern: /mainT\(/ },
  { id: "托盘/对话框 i18n（对话框）", file: "electron/main.ts", pattern: /mainT\("update\.availableTitle"/ },
  { id: "托盘语言同步 IPC（preload）", file: "electron/preload.ts", pattern: /setLocale/ },
  { id: "贴底定位（ResizeObserver）", file: "hooks/agent-session/use-chat-scroll.ts", pattern: /new ResizeObserver/ },
  { id: "DeepSeek 目录补丁（type=chat）", file: "scripts/patch-model-catalog.mjs", pattern: /type = "chat"/ },
  { id: "字号三档门禁", file: "lib/font-scale.test.mjs", pattern: /new Set\(\[12, 14, 18\]\)/ },
  { id: "i18n 回退（缺 key 回落 en）", file: "lib/i18n/index.ts", pattern: /DICTIONARIES\[DEFAULT_LOCALE\]\[key\]/ },
];

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name === "release" || name === "dist") continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if ([".tsx", ".ts"].includes(extname(p)) && !p.includes(".test.")) out.push(p);
  }
  return out;
}

/** 返回失败列表（空 = 全部通过） */
export function verifyForkCustomizations(root = DEFAULT_ROOT) {
  const failures = [];

  for (const c of CHECKS) {
    const p = join(root, c.file);
    if (!existsSync(p)) {
      failures.push({ id: c.id, detail: `文件不存在: ${c.file}` });
      continue;
    }
    const src = readFileSync(p, "utf8");
    if (!c.pattern.test(src)) failures.push({ id: c.id, detail: `锚点缺失: ${c.file} ${c.pattern}` });
  }

  // 所有 /api 的 fetch/EventSource 必须走 withBasePath（TOS 子路径部署）
  for (const f of [...walk(join(root, "components")), ...walk(join(root, "hooks")), ...walk(join(root, "app")), ...walk(join(root, "lib"))]) {
    const src = readFileSync(f, "utf8");
    const rel = relative(root, f);
    for (const m of src.matchAll(/(fetch|new EventSource)\(\s*(["`])(\/api\/[^"`]*)/g)) {
      failures.push({ id: `withBasePath 缺失`, detail: `${rel}: ${m[1]}("${m[3]}"...)` });
    }
  }

  // vendor deepseek 目录保留 type:chat
  const vendor = join(root, "vendor/pi-ai/deepseek-0.86.1.json");
  if (existsSync(vendor)) {
    const j = JSON.parse(readFileSync(vendor, "utf8"));
    for (const [id, model] of Object.entries(j["openai-completions"] ?? {})) {
      if (model.type !== "chat") failures.push({ id: "vendor deepseek type=chat", detail: `${id} 缺 type` });
    }
  }

  return failures;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const failures = verifyForkCustomizations(process.argv[2]);
  if (failures.length === 0) {
    console.log(`verify-fork-customizations: OK（${CHECKS.length} 项锚点 + withBasePath + vendor）`);
  } else {
    console.error(`verify-fork-customizations: ${failures.length} 项失败`);
    for (const f of failures) console.error(`  ✗ [${f.id}] ${f.detail}`);
    process.exit(1);
  }
}
