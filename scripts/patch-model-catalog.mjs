#!/usr/bin/env node
/**
 * 内置模型目录补丁（构建期执行，幂等）
 *
 * 背景：@earendil-works/pi-ai 0.84.3 的 deepseek 目录仍是旧 id `deepseek-v4-flash`；
 * 上游 0.86.1 已改名 `deepseek-flash`（DeepSeek V4.1 Flash）。本脚本把仓库内固化的
 * 上游目录数据（vendor/pi-ai/deepseek-0.86.1.json）写入 pi-ai 的运行时数据文件，
 * 使内置目录与线上一致（应用侧 app/api/models/route.ts 只保留 deepseek-flash）。
 *
 * 另:pi-ai 1.1.0 的 deepseek 条目没有 `"type": "chat"` 字段，而 pi-ai 的
 * `flattenModelCatalog()` 用严格 `model.type === "chat"` 过滤（不走 getModelType 的默认值），
 * 导致 deepseek 两个模型全被丢弃、`/api/models` 返回空、新会话报
 * "No API key found for the selected model"（2026-12-30 真机实测）。
 * 这里顺手把缺的 `type: "chat"` 补上（幂等）。
 *
 * 幂等：已是新版目录且所有模型均有 type 时不做改动。
 *
 * 用法：
 *   node scripts/patch-model-catalog.mjs                    # 打当前仓库的 node_modules
 *   node scripts/patch-model-catalog.mjs <standalone 根目录>  # 给已安装应用热打（免重编译）
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = process.argv[2] ?? process.cwd();
const target = join(
  root,
  "node_modules/@earendil-works/pi-ai/dist/providers/data/deepseek.json",
);
const source = join(here, "../vendor/pi-ai/deepseek-0.86.1.json");

if (!existsSync(target)) {
  console.log("patch-model-catalog: 目标无 pi-ai 目录文件，跳过");
  process.exit(0);
}
if (!existsSync(source)) {
  console.error("patch-model-catalog: 缺少 vendor/pi-ai/deepseek-0.86.1.json");
  process.exit(1);
}

const cur = JSON.parse(readFileSync(target, "utf8"));
const src = JSON.parse(readFileSync(source, "utf8"));
const group = cur["openai-completions"] ?? {};
const want = src["openai-completions"];

// 旧版目录（没有 deepseek-flash）→ 整组替换为 vendor 的上游新目录
if (!group["deepseek-flash"]) {
  cur["openai-completions"] = { ...want };
  writeFileSync(target, `${JSON.stringify(cur, null, 2)}\n`);
  console.log(`patch-model-catalog: 已更新 → ${Object.keys(want).join(", ")}`);
  process.exit(0);
}

// 新版目录但缺 type → pi-ai 的 flattenModelCatalog 用严格 === "chat" 过滤会丢弃全部 deepseek 模型
let fixed = 0;
for (const model of Object.values(group)) {
  if (model && typeof model === "object" && model.type !== "chat") {
    model.type = "chat";
    fixed += 1;
  }
}
if (fixed === 0) {
  console.log("patch-model-catalog: 已是新目录且 type 齐全，跳过");
  process.exit(0);
}
writeFileSync(target, `${JSON.stringify(cur, null, 2)}\n`);
console.log(`patch-model-catalog: 已补 type=chat → ${fixed} 个 deepseek 模型`);
