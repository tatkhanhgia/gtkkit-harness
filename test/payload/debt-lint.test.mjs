import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { sandbox, writeTxt } from "../helpers.mjs";

const LINT = fileURLToPath(new URL("../../modules/tech-debt/managed/.harness/scripts/debt-lint.mjs", import.meta.url));
const box = sandbox("debt-lint");
after(box.cleanup);

const entry = (id, status, closedBy = "") =>
  `### TD-${id}: something\n\n- Status: ${status}\n- Closed-by: ${closedBy}\n\n`;

function lint(files) {
  const dir = box.fixture("project");
  for (const [rel, content] of Object.entries(files)) writeTxt(dir, rel, content);
  const res = spawnSync(process.execPath, [LINT], { cwd: dir, encoding: "utf8" });
  return { status: res.status, out: res.stdout + res.stderr };
}

const registry = (store) => JSON.stringify({ stores: { baseline: store } });

test("a ratchet store with content needs an open debt entry", () => {
  // The template inside a fence must not count as an entry.
  const register = `\`\`\`markdown\n${entry(9, "open")}\`\`\`\n\n## Entries\n\n${entry(1, "open")}${entry(2, "closed", "#7")}`;
  const check = (files) => lint({ "docs/ai-memory/TECH_DEBT.md": register, ...files });
  const flat = (debt) => ({ ".harness/ratchet.json": registry({ path: "allow.txt", debt }), "allow.txt": "# why\n\nlegacy.A\n" });

  for (const [debt, message] of [[undefined, /no "debt" entry/], ["TD-9", /TD-9 is not in/], ["TD-2", /TD-2 is not open/]]) {
    const res = check(flat(debt));
    assert.equal(res.status, 1, `${debt}: ${res.out}`);
    assert.match(res.out, message);
  }
  // A directory store counts files at any depth.
  const nested = check({ ".harness/ratchet.json": registry({ path: "store" }), "store/a/b/frozen": "violation\n" });
  assert.equal(nested.status, 1, nested.out);

  for (const files of [flat("TD-1"), {}, { ".harness/ratchet.json": registry({ path: "allow.txt" }), "allow.txt": "# empty\n\n" },
    { ".harness/ratchet.json": registry({ path: "missing" }) }]) {
    const res = check(files);
    assert.equal(res.status, 0, res.out);
  }
});

test("a closed entry must name a pull request number", () => {
  const run = (closedBy) => lint({ "docs/ai-memory/TECH_DEBT.md": entry(1, "closed", closedBy) });
  for (const closedBy of ["", "abc1234", "the last release"]) {
    const res = run(closedBy);
    assert.equal(res.status, 1, `"${closedBy}": ${res.out}`);
    assert.match(res.out, /TECH_DEBT\.md:1 D2 TD-1/);
  }
  assert.equal(run("#42").status, 0);
});
