import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { sandbox, writeTxt } from "../helpers.mjs";

const SCRIPT = fileURLToPath(new URL("../../modules/comment-lint/managed/.harness/scripts/comment-lint.mjs", import.meta.url));
const box = sandbox("comment-lint");
after(box.cleanup);

test("only noisy comment lines added by the change are reported", () => {
  const dir = box.fixture("repo");
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir });
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  writeTxt(dir, "a.js", "// total = 0;\n");
  git("add", "a.js");
  git("commit", "-q", "-m", "base");

  writeTxt(dir, "a.js", [
    "// total = 0;",
    "// retries are capped because the server drops the sixth",
    "// count += 1;",
    "// #region Helpers",
    "/** Added for phase 2 */",
    " * example(1);",
    "// Previously this used a map",
    'const url = "http://example.com";',
  ].join("\n") + "\n");
  writeTxt(dir, "b.py", "#!/usr/bin/env python\n# def old(x):\n# keeps the order stable\n");
  writeTxt(dir, "notes.md", "# updated text;\n");
  git("add", "a.js", "b.py", "notes.md");

  const staged = run("--staged");
  assert.equal(staged.status, 0, staged.stderr);
  assert.deepEqual(staged.stdout.trim().split("\n").map((line) => line.split(" ", 2).join(" ")), [
    "a.js:3 COMMENTED_OUT_CODE",
    "a.js:4 EDITOR_FOLD",
    "a.js:5 PLAN_REFERENCE",
    "a.js:7 CHANGE_NARRATION",
    "b.py:2 COMMENTED_OUT_CODE",
    "comment-lint: 5",
  ]);

  git("commit", "-q", "-m", "change");
  const strict = run("--base", "HEAD~1", "--strict", "--format", "github");
  assert.equal(strict.status, 1);
  assert.match(strict.stdout, /^::warning file=a\.js,line=3,title=comment-lint COMMENTED_OUT_CODE::count \+= 1;$/m);
  assert.equal(run("--base", "no-such-ref").status, 0);
  assert.equal(run("--base", "no-such-ref", "--strict").status, 1);
});
