# 上游同步（UPSTREAM-SYNC）

我们的分支 `custom/main` fork 自 `Chasen-Liao/pi-agent-desktop`（UI 层）+ npm 依赖 `@earendil-works/*`（agent 核心）。
本文是**每次合上游**的固定动作清单（2026-12-30 合并 v0.8.8 → v0.14.1 后沉淀）。

## 0. 原则

- **小步快跑**：每 1 个上游 minor（或每月）merge 一次，不要攒 6 个版本（跨度越大冲突面越炸）。
- **用 `git merge upstream/main`，不要 cherry-pick** —— 让 merge-base 前进，下次只处理增量。
- **rerere 已开**（`git config rerere.enabled`）：记得不要清 `.git/rr-cache`，同类冲突会自动套用旧解法。
- **上游文件里尽量只留「接口点」**（带 `// FORK:` 注释）；实现放我们自己的文件：
  - `components/ForkSystemPromptPanel.tsx`、`hooks/useRunningSessionIds.ts`、`lib/i18n/*` …
- 新增定制后：把锚点加进 `scripts/verify-fork-customizations.mjs`。

## 1. 拉上游 & 预测冲突面

```bash
git checkout custom/main && git pull --rebase origin custom/main
# NAS 上 https 拉不动 github → 用 SSH key（见 GITHUB-TOKEN.md / AGENTS.md）
git -c core.sshCommand="ssh -i $HOME/.ssh/id_ed25519_github -o IdentitiesOnly=yes -o UserKnownHostsFile=$HOME/.ssh/known_hosts" \
  fetch git@github.com:Chasen-Liao/pi-agent-desktop.git '+refs/heads/main:refs/remotes/upstream/main' --tags

node scripts/upstream-impact.mjs          # 打印「上游改的 ∩ 我们改的」= 潜在冲突文件
```

## 2. 开分支合并

```bash
git switch -c upstream/vX.Y.Z custom/main
git merge --no-ff upstream/main
```

## 3. 解冲突顺序（固定）

1. **机械类**：`package.json`（取上游 + 保留我们 test 项/版本口径）、`package-lock.json`
   （**直接 `git checkout upstream/main -- package-lock.json && npm install`**，别自己重生成 —— 0.14.1 合并时自造 lock 把 chord 升到 1.12 丢了 esbuild，macOS 构建挂）、
   `lib/i18n/dictionaries.ts`（双方新增取并集）、`README.md` / `AGENTS.md`（保留我们的）。
   - i18n 的 19 个 locale 文件现在是 `Partial<Record<TranslationKey,string>>`：**缺 key 会回退 en**，
     所以上游新增 key 只需要 dictionaries.ts，**不用再补 19 个文件**。
2. **核心逻辑**：`lib/rpc-manager.ts`、`hooks/useAgentSession.ts`、`hooks/agent-session/use-chat-scroll.ts`、
   `lib/session-export.ts`、`lib/desktop-approval-extension.ts`、`lib/slash-commands.ts`。
3. **UI**：`components/AppShell.tsx`、`ChatWindow.tsx`、`SessionSidebar.tsx`、`session-sidebar/*`、`StatsBar.tsx`、`McpConfigModal.tsx`。
   - 上游重写过的组件（侧栏/设置/用量/统计）通常**取上游新版**，再把我们的 P 定制补回去
     （P1 折叠 / P15 运行绿点 / P18 explorer 默认收起 / IME 守卫 …；用 `grep -rn "FORK"` 找接口点）。
4. **electron**：`main.ts` / `tray.ts` / `preload.ts`（保留 i18n 与 `set-locale`）。

## 4. 合并后必跑

```bash
export PATH=<node24>/bin:$PATH; export NODE_ENV=development
npm install
npx tsc --noEmit
npm test                          # 含 lib/font-scale.test.mjs、lib/fork-customizations.test.mjs
node scripts/verify-fork-customizations.mjs
TOS_BASE_PATH=/piagentfortos npx next build && node scripts/…（或 npm run build:standalone）
# 构建完再跑 smoke：
node scripts/smoke-standalone-server.mjs
```

## 5. 版本 / 发版

- 桌面端：`package.json` → `<上游版本>-N`（如 `0.14.1-1`），tag `v<上游版本>-N`。
- TOS：`tos/config.env` 的 `UPSTREAM_VERSION` / `PKG_RELEASE` / `VERSION`（如 `0.14.1.9-43`），tag `tos-v…`。
- 同步更新 `docs/CHANGELOG.md` + `docs/TASK_STATE.md`。

## 6. 已知坑（合并实录）

| 坑 | 处理 |
|---|---|
| `@earendil-works/*` 版本与上游 lock 不一致 → API 变了（`emitBeforeAgentStart` 3→2 参）、缺 esbuild | 以**上游 package-lock 为准**；必要时用 `overrides` 钉住全部 8 个包同版本 |
| `deepseek.json` 模型缺 `"type":"chat"` → `flattenModelCatalog` 严格过滤全丢 | `scripts/patch-model-catalog.mjs` 构建期自动补（已带测试） |
| i18n 19 个 locale 被上游新 key 刷爆 | 已改 partial + fallback（见上） |
| `withBasePath` 在新增的 fetch 里被漏掉（TOS 子路径 404） | `verify-fork-customizations.mjs` 会扫裸 `fetch("/api/...")` |
| 字号越加越散 | 三档制 12/14/18 + `lib/font-scale.test.mjs` 门禁 |
| macOS 打包 `ensure-standalone-macos-universal-runtimes` 找不到 esbuild | 见上（上游 lock） |
