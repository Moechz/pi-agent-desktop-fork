import test from "node:test";
import assert from "node:assert/strict";
import { verifyForkCustomizations } from "../scripts/verify-fork-customizations.mjs";

test("FORK 定制锚点齐全（合上游后不要被冲掉）", () => {
  const failures = verifyForkCustomizations();
  assert.deepEqual(
    failures.map((f) => `[${f.id}] ${f.detail}`),
    [],
    "以下 FORK 定制缺失（见 scripts/verify-fork-customizations.mjs）：\n" + failures.map((f) => `  - [${f.id}] ${f.detail}`).join("\n"),
  );
});
