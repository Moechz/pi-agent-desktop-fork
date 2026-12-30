import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";

// 字号五档制（合并上游 v0.14.1 后重新收敛，2026-12-30）：
//   11 / 12 / 13 / 14 为 UI 文本；18 仅用于大字形（模态关闭 ×、空态大图标）与标题
// 新增代码请只用这几档，别再造 9/10/15/16/19/20/21 这类散档。

const ALLOWED = new Set([11, 12, 13, 14, 18]);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === "node_modules" || name === ".next" || name === "release") continue;
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (".tsx" === extname(p) && !p.includes(".test.")) out.push(p);
  }
  return out;
}

const files = [...walk("components"), ...walk("app")];

test("TSX 字号只允许五档：11/12/13/14/18", () => {
  const bad = [];
  for (const f of files) {
    const s = readFileSync(f, "utf8");
    for (const m of s.matchAll(/text-\[(\d+(?:\.\d+)?)px\]/g)) {
      const n = Number(m[1]);
      if (!ALLOWED.has(n)) bad.push(`${f}: text-[${n}px]`);
    }
    for (const m of s.matchAll(/fontSize:\s*(\d+)/g)) {
      const n = Number(m[1]);
      if (!ALLOWED.has(n)) bad.push(`${f}: fontSize ${n}`);
    }
  }
  assert.deepEqual(bad, [], `出现散档字号：\n${bad.join("\n")}`);
});
