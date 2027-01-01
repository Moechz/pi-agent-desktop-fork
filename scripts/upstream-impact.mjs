#!/usr/bin/env node
/**
 * 上游影响面预测（合并上游前先看一眼要撞多少文件）。
 *
 * 用法:
 *   git fetch upstream --tags
 *   node scripts/upstream-impact.mjs [upstreamRef=upstream/main]
 *
 * 输出：
 *   - 自 merge-base 以来上游改了哪些文件
 *   - 我们改了哪些文件
 *   - **交集**（潜在冲突面）→ 合并时重点看这些
 */
import { execFileSync } from "node:child_process";

const upstreamRef = process.argv[2] ?? "upstream/main";

function git(args) {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function changedFiles(from, to) {
  const out = git(["diff", "--name-only", from, to]);
  return out ? out.split("\n").sort() : [];
}

try {
  const base = git(["merge-base", "HEAD", upstreamRef]);
  const upstream = changedFiles(base, upstreamRef);
  const ours = changedFiles(base, "HEAD");
  const oursSet = new Set(ours);
  const overlap = upstream.filter((f) => oursSet.has(f));
  const oursOnly = ours.filter((f) => !upstream.includes(f));

  console.log(`merge-base: ${base.slice(0, 7)}  (${git(["log", "-1", "--format=%ci %s", base]).slice(0, 60)})`);
  console.log(`上游改动文件 : ${upstream.length}`);
  console.log(`我们改动文件 : ${ours.length}`);
  console.log(`潜在冲突面   : ${overlap.length} 个文件`);
  if (overlap.length) {
    for (const f of overlap) console.log(`  ⚠ ${f}`);
  }
  console.log(`我们独有（不受影响）: ${oursOnly.length}`);
  console.log(`\n合并后必跑：npx tsc --noEmit → npm test → npm run build → node scripts/verify-fork-customizations.mjs`);
} catch (e) {
  console.error("upstream-impact 失败（先 git fetch upstream 再跑？）:", e.message);
  process.exit(1);
}
