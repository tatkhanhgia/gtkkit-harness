import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { sandbox, writeTxt } from "../helpers.mjs";

const MODULE = new URL("../../modules/anti-patterns/", import.meta.url);
const SCRIPT = fileURLToPath(new URL("managed/.harness/scripts/anti-pattern-reminders.mjs", MODULE));
const LEDGER = "docs/ai-memory/anti-patterns.yaml";
const box = sandbox("anti-patterns");
after(box.cleanup);

const entry = (id, status, glob) =>
  `  - id: ${id}\n    title: "about ${id}"\n    status: ${status} # note\n    paths:\n      - "${glob}"\n`;

test("reminders name the entries that match changed files and never fail", () => {
  const dir = box.fixture("repo");
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: "utf8" });
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir });
  git("commit", "-q", "--allow-empty", "-m", "base");

  writeTxt(dir, LEDGER, `entries:\n${entry("deep", "candidate", "src/**/*.js")}${entry("shallow", "candidate", "src/*.js")}`
    + `${entry("covered", "gated", "src/**")}${entry("elsewhere", "accepted", "docs/*.txt")}`);
  writeTxt(dir, "src/a/b.js", "x\n");
  const untracked = run();
  assert.equal(untracked.status, 0);
  assert.match(untracked.stdout, /^deep: about deep\n {2}src\/a\/b\.js$/m);
  assert.doesNotMatch(untracked.stdout, /shallow:|covered:|elsewhere:/);

  git("add", "src/a/b.js");
  git("commit", "-q", "-m", "change");
  assert.match(run("--base", "HEAD~1", "--format", "github").stdout, /^::notice file=src\/a\/b\.js,title=anti-pattern::deep:/m);

  const unknown = run("--base", "no-such-ref");
  assert.equal(unknown.status, 0);
  assert.match(unknown.stdout, /skipped/);
});
