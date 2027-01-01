import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const preloadSource = readFileSync(new URL("../electron/preload.ts", import.meta.url), "utf8");
// 注：原 components/session-sidebar/PiAgentTitle.tsx 已在 P 系迁移中并入 SidebarHeader.tsx，
// 标题改为 pi-title-light / pi-title-dark 双 span（按暗色模式切换）
const headerSource = readFileSync(
  new URL("../components/session-sidebar/SidebarHeader.tsx", import.meta.url),
  "utf8",
);
const appShellSource = readFileSync(new URL("../components/AppShell.tsx", import.meta.url), "utf8");
const globalStyles = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

test("macOS Electron title bar keeps sidebar controls clear of the traffic lights", () => {
  assert.match(preloadSource, /dataset\.electronPlatform\s*=\s*process\.platform/);
  assert.match(headerSource, /sidebar-title-row/);
  assert.match(globalStyles, /\.sidebar-new-session-button\s*\{[^}]*margin-left:\s*auto/s);
  assert.match(
    globalStyles,
    /html\[data-electron-platform="darwin"\]\s+\.sidebar-title-row\s+\.pi-agent-title\s*\{[^}]*display:\s*none/s,
  );
});

test("sidebar title bar actions use the compact toolbar scale", () => {
  assert.match(globalStyles, /\.sidebar-new-session-button\s*\{[^}]*min-height:\s*28px/s);
  assert.match(globalStyles, /\.sidebar-new-session-button\s*\{[^}]*font-size:\s*14px/s);  // 三档制：侧栏按钮 14px（能用 14 尽量 14）
  assert.match(globalStyles, /\.sidebar-icon-button\s*\{[^}]*width:\s*26px;\s*height:\s*26px/s);
  assert.match(headerSource, /className="sidebar-icon-button sidebar-refresh-button"/);
});

test("collapsed macOS sidebar reserves the traffic-light area in the main toolbar", () => {
  assert.match(appShellSource, /macos-titlebar-leading-safe-area/);
  assert.match(appShellSource, /sidebarOpen\s*\?\s*""\s*:\s*" is-active"/);
  assert.match(
    globalStyles,
    /html\[data-electron-platform="darwin"\]\s+\.macos-titlebar-leading-safe-area\.is-active\s*\{[^}]*width:\s*80px/s,
  );
  assert.match(
    globalStyles,
    /\.macos-titlebar-leading-safe-area\s*\{[^}]*transition:\s*width var\(--duration-fast\) var\(--ease-smooth-out\)/s,
  );
});

/** 菜单自身的类列表（非贪婪匹配，避免把文件里后续元素的类（如 chevron 的 absolute）算进来） */
const menuClass = (() => {
  const match = /id="workbench-menu"[^]*?className="([^"]*)"/.exec(appShellSource);
  return match ? match[1] : "";
})();

test("workbench menu escapes the clipped chat column", () => {
  assert.match(appShellSource, /const \[shellMenuPosition, setShellMenuPosition\]/);
  assert.match(appShellSource, /shellMenuButtonRef\.current[^]*getBoundingClientRect\(\)/);
  assert.ok(menuClass.includes("fixed"), "菜单必须用 fixed 定位（参考系是视口）");
  assert.ok(menuClass.includes("z-[1000]"), "菜单层级必须高于内容面板");
  assert.ok(!menuClass.includes("absolute"), "菜单不能用 absolute（会被聊天列裁剪）");
  // 真机反馈补充：仅靠 fixed 不够 —— 祖先元素一旦成为“固定定位包含块”
  // （transform / filter / backdrop-filter，Safari 对此尤其敏感），坐标会被错误解释、
  // 层叠上下文也被限制在祖先内，弹窗就会跑到下层或跑到很下面。必须 portal 到 body。
  assert.match(appShellSource, /createPortal\(\s*<div\s+ref=\{shellMenuPanelRef\}/);
  assert.match(appShellSource, /<\/div>,\s*document\.body,\s*\)\}/);
  assert.match(appShellSource, /useDismissOnOutsideClick\(\[shellMenuRef, shellMenuPanelRef\]/);
});

test("language 选择在设置弹窗里；工作台菜单宽度自适应、不把长文案顶出面板", () => {
  const settingsSource = readFileSync(new URL("../components/SettingsModal.tsx", import.meta.url), "utf8");
  assert.match(settingsSource, /aria-label=\{t\("language\.label"\)\}/);
  assert.match(settingsSource, /<option value="system">/);
  assert.ok(menuClass.includes("w-max"), "弹窗宽度应内容自适应");
  assert.ok(menuClass.includes("min-w-52"), "弹窗应有最小宽度");
  assert.ok(menuClass.includes("max-w-"), "弹窗应有最大宽度上限");
  assert.ok(menuClass.includes("overflow-hidden"), "面板需兜底，极端长文案不溢出弹窗");
});

test("设置弹窗的语言选择使用设计系统样式（圆角/边框/焦点色）", () => {
  const settingsSource = readFileSync(new URL("../components/SettingsModal.tsx", import.meta.url), "utf8");
  assert.match(settingsSource, /rounded-control border border-border bg-bg-elevated/);
  assert.match(settingsSource, /focus:border-focus-ring/);
});

test("会话行的操作菜单也 portal 到 body（否则被行内 overflow 裁掉）", () => {
  // 真机反馈：菜单只有一小部分可见、文字看不见 —— 根因是菜单渲染在带 overflow-hidden 的行内，
  // 祖先一旦成为 fixed 的包含块（Safari 尤其敏感）就会被裁掉大半。
  const tree = readFileSync(
    new URL("../components/session-sidebar/SessionTree.tsx", import.meta.url),
    "utf8",
  );
  assert.match(tree, /createPortal\(\s*<div\s+ref=\{menuRef\}/);
  assert.match(tree, /document\.body\s*\)\}/);
  assert.match(tree, /useDismissOnOutsideClick\(menuRef, menuOpen/);
  assert.match(tree, /menuPos\.y/);
});
