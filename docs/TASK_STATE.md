# Task state

快照日期：2026-12-30 ｜ 当前版本：`package.json 0.14.1-5`（桌面端） / `tos 0.14.1.9-44`（TOS 包）｜ 分支：`custom/main`

## 🆕 2026-12-30：12px 信息文字尽量抬到 14px（0.14.1-5）

| 项 | 内容 |
|---|---|
| 改动 | TSX text-[12px]→14px、内联 fontSize 12→14、text-xs→text-sm、CSS 19 条规则 12→14 |
| 保留 12px | 侧栏时间列（41px）、计数列（28px） |
| 附带 | 侧栏中文相对时间紧凑档改最短（3分/2时/3天/刚刚） |

## 🆕 2026-12-30：降低下次上游同步成本（0.14.1-4）

| 项 | 内容 |
|---|---|
| i18n | locale 改 Partial + `translate()` 回退 en（缺 key 不再报错，19 个文件不用逐次补） |
| 锚点校验 | `scripts/verify-fork-customizations.mjs` + 测试（19 项锚点 + 无裸 fetch + vendor type） |
| 冲突预测 | `scripts/upstream-impact.mjs` |
| 抽出 fork 代码 | `components/ForkSystemPromptPanel.tsx`、`hooks/useRunningSessionIds.ts`、`// FORK:` 标记 |
| 手册 | `docs/UPSTREAM-SYNC.md` |

## 🆕 2026-12-30：字号再收为三档 12/14/18（0.14.1-3）

| 项 | 内容 |
|---|---|
| 变更 | 11→12、13→14；最终三档：12 / 14（UI）+ 18（大字形/标题） |
| 门禁 | `lib/font-scale.test.mjs` 白名单改为 `{12,14,18}`；titlebar 测试断言同步 |

## 🆕 2026-12-30：字号收敛为五档（11/12/13/14/18，0.14.1-2）

| 项 | 内容 |
|---|---|
| 问题 | 合并上游 v0.14.1 后字号散成 12 档（含上游 9/10px），侧栏/用量面板字偏小 |
| 处理 | 9/10 → 11；15 → 14；16/20/21 → 18；text-base → 18；markdown 标题改相对 em |
| 终态 | 11 / 12 / 13 / 14 + 18（共 5 档） |
| 门禁 | `lib/font-scale.test.mjs` 锁死五档（TSX text-[Npx] 与内联 fontSize） |

## 🆕 2026-12-30：路线 B — 全量合并上游 v0.14.1（0.14.1-1 / TOS 0.14.1.9-43）

| 项 | 内容 |
|---|---|
| 合并 | `git merge upstream/main`（v0.8.8 → v0.14.1）；27 个冲突文件已解，rerere 已记录 |
| 新能力 | 设置弹窗/检查更新、侧栏项目文件夹+搜索+排序+拖拽、用量显示、原生 MCP+Codemode、流式自动滚动开关、关闭按钮动作、右键菜单、更新安装可重试 |
| 保留的 P 定制 | P1 块级折叠 · P15 运行绿点轮询 · P18 explorer 默认收起 · IME 回车守卫 · P24 网关兜底 · 托盘/对话框 i18n · 系统提示词面板 |
| 核心依赖 | 全 `@earendil-works/*` 锁 **1.1.0**（overrides，对齐上游 lock）；next 16.3.8；electron 43.x |
| 验证 | tsc 0 错；880 例 875 绿 / 5 红（既有 git 2.34 worktree env）；TOS basePath 构建 + smoke 通过 |
| 分支 / 提交 | 分支 `upstream/v0.14.1`（merge commit `02f5fb3`），待验证后合入 `custom/main` |

## 🆕 2026-11-27：路线 A — 核心依赖 0.84.3 → 1.12.0（0.8.8-17）

| 项 | 内容 |
|---|---|
| 升级 | `@earendil-works/pi-ai` / `pi-coding-agent` `^0.84.3` → `^1.1.0`（实测装入 1.12.0） |
| 适配 ① | `systemPrompt` 只读（Pi 0.87+）：不再直接赋值；`desktop-approval-extension.ts` 加 `before_agent_start` 钩子（工具全关且非 plan → 空串）；`buildStateSnapshot` 同步返回空串 |
| 适配 ② | `lib/session-export.ts` 的深路径值引用改成运行时 `getPackageDir()` + `pathToFileURL` 动态 import，否则 Turbopack 会把 `quickjs-wasi` 打进 bundle 报错 |
| 验证 | tsc 0 错；全量 748：740 绿 / 5 红（既有 git 2.34 worktree `-z` 环境问题）；TOS basePath 构建成功；smoke health/sessions/auth 均 200 |
| 未做 | 未打 tag / 未发版（待用户验证） |

## 🆕 2026-11-16：打开会话停在旧内容（贴底定位重做，0.8.8-16）

| 项 | 内容 |
|---|---|
| 用户反馈 | 每次打开一个会话，页面显示的是**较早**的内容，要往下滚好几屏才看到最新部分 |
| 根因 | `use-chat-scroll.ts` 用 `scrollIntoView` + 固定延时（0/120/400ms）猜时机；长会话的 markdown/高亮/字体图片回流都发生在数据到达之后，定时器猜不中 → 停在中途；且没有“钉底”状态，内容继续变高不会补跳 |
| 修法 | ① 会话切换时直接写 `scrollTop = scrollHeight`；② 消息容器挂 `ResizeObserver`，钉底状态下持续贴底；③ 用户往上滚解除钉底、滚回底部自动恢复 |
| 代码 | `hooks/agent-session/use-chat-scroll.ts`、新增 `chat-scroll-metrics.ts`（纯函数）+ `chat-scroll-metrics.test.ts`（5 例） |
| 验证 | `tsc --noEmit` 0 错；`hooks/** + components/**` 共 103 例全绿 |

## 🆕 2026-10-01（下半场）：远程/relay 访问修复链 -33 → -40（已由用户确认修复）

| 版本 | 修什么 |
|---|---|
| -33 | 回环 HTTPS 支持（`node:https` + 仅对 127.0.0.1 放宽自签校验）→ 修「只改 HTTPS 端口后加不了目录」 |
| -34/-35 | 301 重定向自愈 + 修「fetch 自动跟随吞掉 Location」（`redirect:"manual"`） |
| -36/-37 | 流式路由补 `no-transform` / `X-Accel-Buffering`（防中转缓冲）+ 心跳 15s；`no-transform` 被 next.config 兜底覆盖的修复 |
| -38 | relay 排障诊断日志（`[origin-check]` / `[agent-api]` / `[sse]`） |
| -39 | SSE **自愈重连**（不再 5 次封顶、不再依赖 agentRunning、`visibilitychange`/`online` 唤醒）+ 服务端 `retry: 3000` |
| **-40** | **修 `forbidden origin`**：Origin 校验信任 `X-Forwarded-Host` + 浏览器 `Sec-Fetch-Site: same-origin`（只认 same-origin）→ **relay 下会话恢复正常** ✓ |

- 定位关键：**用户浏览器 Console** 的 `forbidden origin` 文案；并用**带 `Origin` 的 curl** 复现（不带 Origin 的 curl 会假绿 ✗）
- 打包侧新增门禁：`tos/build.sh` 断言本体 `basePath == /<appid>`（坑 68，防手工构建漏 `TOS_BASE_PATH`）
- 文档：指南新增**坑 68（basePath）**与**坑 69（反代/relay Origin 403）**
- 交付：`~/Downloads/piagentfortos_0.8.8.9-40_amd64.deb`（sha256 `8bab2d30…`）已由用户上传验证 ✓

## 🆕 2026-10-01：首次多人协作（PR #1 合并）+ CI 触发分支修复

- 仓库新增协作者 **`billyye2026`**（write 权限）；协作规则已写入 `AGENTS.md` **§8c**：
  外部改动一律 **PR → `custom/main`**、合并前 CI 必须全绿、**版本号 bump 由维护者独占**、发版入口唯一
- **PR #1 已合并**（squash `2f70827`，作者身份保留）—— 修 3 个**只在 Windows 复现**的测试失败：
  `desktop-packages-workflow.test.mjs` 读取时 CRLF→LF 归一化；`client-basepath` / `secure-context-apis`
  收集路径归一化为正斜杠；并把这三个文件补进 `test:windows` 清单。**纯测试改动，未碰产品代码与版本号**
- **CI 触发分支修复（本次最重要的基础设施修复）**：`ci.yml` 之前只监听 `main`，而本仓库**所有开发都在 `custom/main`**
  → 这套 CI（linux `lint·typecheck·test` / windows test / macOS test + next build）**事实上从未在开发分支上跑过**。
  改成 `[main, custom/main]` 后**首次运行并全绿**（run `36746562741`）
- 顺带补强：该测试的 `section()` 缺 fail-fast —— 正则匹配不到时（Windows CRLF）断言会退化成「在空串上断言」、
  **静默假通过**（PR #1 正是这么漏的）；已加 `assert.ok(text.length > 0)`。实测 macOS 上 `section("win")`
  本来是正常的（110 字符、不含 `identity:`），PR 正文里「macOS 也假通过」的说法不准确
- 两侧工作副本（macOS / NAS）均已同步到 `2f70827`；NAS 侧 GitHub 直连超时 → 走 59K bundle 增量

## 🆕 2026-09-28：「已添加目录」可移除（P17 弹窗补 UI）

- 用户反馈目录「加了删不掉」→ 首版做弹窗 hover × **被否**（太隐蔽），改版为**侧栏目录组头「…」→「移除」**（隐藏表 `__piDirsHidden`；不删会话）
- 移除范围：侧栏分组 + 历史目录列表 + 输入框弹窗三处同时隐藏；恢复 = **重新添加**（新建目录/自定义路径/选择其他目录…）
- 解除隐藏只认用户点击（曾放 AppShell 导致启动时自动撤销，已改）
- 逻辑在 `lib/added-dirs.ts`（纯函数、8 例单测）+ `pi:dirs-visibility` 事件做跨面板同步；复用 `common.remove` 键，21 语无需改
- 顺带：`/_next/static` 的 immutable 改为仅生产生效（dev 会缓存旧 chunk，坑见 CHANGELOG 同日条目）
- 详见 `docs/CHANGELOG.md` 同日条目；版本已 bump 至 `0.8.8-11`（尚未打 tag 发版）


## ✅ 里程碑（2026-09-21 16:30）：正式版切换完成

- `official-v1`（b93ec66）= 验收终版，已安装于 `/Applications`，用户宣布转正
- 验收期共 41 项改动全部落地：P1–P21 移植 + 深度审计 7 修 + 逐条验收微调
- 补丁系统同日退役：launchd `com.user.pi-ui-patch` 卸载，`~/.pi-ui-patches` 归档至旧仓 `backup/patches-retired/`
- 后续唯一定制入口 = 本仓库；更新流程 = 改码 → commit → 干净重建 → Cmd+Q 换装
## 🚀 发布（2026-09-21）：v0.8.8-2

- 版本号 `package.json` = `0.8.8-2`；推 tag `v0.8.8-2` → `.github/workflows/desktop-packages.yml` 打包三平台
- 发布说明 `docs/releases/v0.8.8-2.md`；仓库已转 public
- 更新源指向本仓库；后续发版 = 改码 → commit → 推 tag（CI 全自动打包）


## 1. 仓库状态
- 全量克隆自 upstream，`custom/main` 自 v0.8.8 分叉；remotes：origin=upstream（自有远端待建）。
- 文档骨架已提交；**代码零修改**。

## 2. 完成情况
- [x] 立项决策与六文档骨架
- [x] 关键前提验证：源码公开(MIT) / 核心依赖在公共 npm(0.84.3 锁定版可装，最新 0.86.0) / electron-builder 双平台目标现成
- [x] `npm ci` 依赖安装：1319 包 / 1.3G（⚠ 必须 `NODE_ENV=development`，否则只装 16 个）
- [x] `npx tsc --noEmit` 零错误（基线健康）
- [x] 基线运行：`npx next dev -p 30199` HTTP 200（30141 被正式应用占用；须先 unset 宿主注入的 __NEXT_PRIVATE_* 环境变量）
- [~] A 批 CSS/配置移植：已完成 P6（globals.css 四变量）、P2（ChatInput.tsx:562）、P19（决策不移植，D-008）；剩 P3/P8/P15/P20
- [ ] B 批组件逻辑移植（P1/P5/P13/P7/P10/P11/P12/P14/P16/P17/P18/P21）
- [ ] C 批打包切换

## 3. 最近一次验证
2026-09-20：`NODE_ENV=development npm ci` → added 1319 packages；`npx tsc --noEmit` 零错误。
2026-09-20：dev 服务器跑通（HTTP 200）；P6/P2 已移植并经 dev CSS 输出验证（--material-popover: var(--bg) 等）。⚠ dev 的 Turbopack 文件缓存偶发不热更 CSS：改样式没生效就 rm -rf .next 重启。

## 4. 测试环境状态
macOS（Apple Silicon）；Node v24.21.0（仓库无版本声明，暂用系统版，tsc 已通过）；
⚠ 本仓所有 npm 命令必须在 `NODE_ENV=development` 下跑（宿主应用环境传下来的是 production，会静默跳过 devDependencies）；
正式应用 v0.8.8（补丁版）仍在 /Applications 正常运行，作为对照基准与回滚兜底。

## 5. 开放问题
| 现象 → 已知 | 下一步 |
|---|---|
| ~~仓库无 Node 版本声明~~ 已用系统 Node v24，tsc 通过 | 跑 build 时若遇引擎问题再锁版本 |
| Electron 二进制下载需代理 | 安装/构建前 `export https_proxy=http://127.0.0.1:7890 http_proxy=http://127.0.0.1:7890`（AGENTS.md §5） |
| npm 装不全（16 包）/ next dev 崩（canonicalize /Users/runner） | **均已解**：宿主注入 NODE_ENV=production 与 __NEXT_PRIVATE_STANDALONE_CONFIG 等；一次性 unset+export 公式见 AGENTS.md §5 |
| P14 deepseek 目录过滤落点未知（可能在 core 包） | 移植 P14 时先查数据来源；若在 core 侧，改为 UI 层过滤并在 DESIGN_DECISIONS 记录 |

## 6. 发布闸门
Phase 1（切换）闸门 = A+B 批全过验收 + DMG 构建成功 + 覆盖安装后 7 天稳定。

## 7. 建议的恢复顺序
1. `cd ~/Documents/projects/pi-agent-desktop-fork && export NODE_ENV=development https_proxy=http://127.0.0.1:7890 http_proxy=http://127.0.0.1:7890`
2. `npm run dev` 验证基线可跑（:30141；Electron 壳另查 package.json scripts）
3. 按 REQUIREMENTS.md A 批顺序移植，每条一 commit
4. 移植遇行为不明 → 对照旧仓库 PATCHES.md 或直接看已装补丁版应用

## 8. 常用命令
见 `AGENTS.md` §6/§7（测试/构建/开发命令均可复制执行）。

## 2026-09-20 快照（B 批完成）

- **A 批（CSS/排版）✅ tag `port-css`**：P8/P8b/P8b2/P6/P2/P8c+P20/P15(样式) 全部入源码
- **B 批（组件逻辑）✅ tag `port-logic`**：
  - 侧栏集群：P3-2 分组组头 + P15 紧凑行/运行点 + P16 四钮 + P17 编写器目录弹窗 + P18 默认收起
  - 消息集群：P1 三层只留结果 + P13 错误红条
  - 输入/设置：P7 图标 18px + P10b 思考面板默认展开 + P11 保存过滤 + P12 模型名 + P14 deepseek 过滤（/api/models）
  - i18n：P21 21 处中文硬编码
- **验证**：tsc 零错误；dev 30199 浏览器 E2E（DOM 断言）——分组/折叠/切换链路/弹窗/40px 行/紧凑时间/18px 图标/模型名/P1 收拢全通过
- **下一步**：C 批——`npm run build` + electron-builder DMG → 归档 → 切换 → 7 天稳定期
