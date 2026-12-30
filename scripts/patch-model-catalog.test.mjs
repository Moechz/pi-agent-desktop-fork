import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "patch-model-catalog.mjs");

function makeRoot(catalog) {
  const root = mkdtempSync(join(tmpdir(), "pi-catalog-"));
  const file = join(root, "node_modules/@earendil-works/pi-ai/dist/providers/data/deepseek.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(catalog, null, 2));
  return { root, file };
}

test("patch-model-catalog 给缺 type 的 deepseek 模型补上 type=chat（幂等）", () => {
  const { root, file } = makeRoot({
    "openai-completions": {
      "deepseek-flash": { id: "deepseek-flash", api: "openai-completions" },
      "deepseek-v4-pro": { id: "deepseek-v4-pro", api: "openai-completions" },
    },
  });
  const r1 = spawnSync(process.execPath, [script, root], { encoding: "utf8" });
  assert.equal(r1.status, 0, r1.stderr);
  const after = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(after["openai-completions"]["deepseek-flash"].type, "chat");
  assert.equal(after["openai-completions"]["deepseek-v4-pro"].type, "chat");
  // 幂等：第二次运行不改文件
  const snapshot = readFileSync(file, "utf8");
  const r2 = spawnSync(process.execPath, [script, root], { encoding: "utf8" });
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(readFileSync(file, "utf8"), snapshot);
});
