import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sandbox, writeTxt } from "../helpers.mjs";

const MANAGED = fileURLToPath(new URL("../../modules/git-tools/managed/.harness/", import.meta.url));
const ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};
delete ENV.HARNESS_WORKTREE_DIR;
const box = sandbox("git-tools");
after(box.cleanup);

const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: ENV, encoding: "utf8" });
const commit = (cwd, ...paragraphs) =>
  git(cwd, "commit", "-q", "--allow-empty", ...paragraphs.flatMap((text) => ["-m", text]));
const node = (script, cwd, args, input) =>
  spawnSync(process.execPath, [path.join(MANAGED, script), ...args], { cwd, env: ENV, input, encoding: "utf8" });

function repo(name) {
  const dir = path.join(realpathSync(box.fixture(name)), "app");
  git(path.dirname(dir), "init", "-q", "-b", "main", dir);
  commit(dir, "chore: start");
  return dir;
}

test("wt creates and lists task worktrees and cleans only clean ones", () => {
  const dir = repo("wt");
  const wt = (...args) => node("bin/wt.mjs", dir, args);
  const tree = path.join(path.dirname(dir), "app_worktrees", "feat-x");

  assert.equal(wt("create", "feat/x").stdout, `${tree}\n`);
  assert.match(wt("list").stdout, new RegExp(`^feat/x\\t${tree}$`, "m"));

  writeTxt(tree, "notes.txt", "unsaved\n");
  const refused = wt("clean", "feat/x");
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /uncommitted or untracked/);
  assert.ok(existsSync(path.join(tree, "notes.txt")));

  assert.equal(wt("clean", "feat/x", "--force").status, 0);
  assert.equal(existsSync(tree), false);
  assert.match(git(dir, "branch", "--list", "feat/x"), /feat\/x/);
  assert.equal(wt("clean", "main").status, 1);
});

test("next-version bumps from the newest tag by commit type", () => {
  const dir = repo("version");
  const next = () => node("bin/next-version.mjs", dir, []).stdout.trim();

  commit(dir, "fix: before any tag");
  assert.equal(next(), "0.0.1 patch");
  git(dir, "tag", "v1.9.3");
  git(dir, "tag", "v1.10.0");
  commit(dir, "docs: words");
  assert.equal(next(), "none");
  commit(dir, "perf(db): faster");
  assert.equal(next(), "1.10.1 patch");
  commit(dir, "feat: more");
  commit(dir, "fix: less");
  assert.equal(next(), "1.11.0 minor");
  commit(dir, "refactor: swap", "BREAKING CHANGE: old config no longer loads");
  assert.equal(next(), "2.0.0 major");
  git(dir, "tag", "v2.0.0");
  commit(dir, "feat(api)!: drop a field");
  assert.equal(next(), "3.0.0 major");
});

test("the worktree guard blocks edits that leave the current worktree", () => {
  const dir = repo("guard");
  const tree = path.join(path.dirname(dir), "task");
  git(dir, "worktree", "add", "-q", "-b", "task", tree);
  const guard = (cwd, toolInput) =>
    node("hooks/worktree-guard.mjs", cwd, [], JSON.stringify({ cwd, tool_input: toolInput })).status;
  const patch = (file) => ({ command: `*** Begin Patch\n*** Add File: ${file}\n+x\n*** End Patch\n` });

  assert.equal(guard(tree, { file_path: path.join(dir, "src/new.js") }), 2);
  assert.equal(guard(tree, { notebook_path: "../app/a.ipynb" }), 2);
  assert.equal(guard(tree, patch("../app/a.js")), 2);
  assert.equal(guard(tree, { file_path: path.join(tree, "src/new.js") }), 0);
  assert.equal(guard(tree, patch("src/a.js")), 0);
  assert.equal(guard(tree, { file_path: path.join(path.dirname(dir), "scratch.txt") }), 0);
  assert.equal(guard(dir, { file_path: path.join(tree, "a.js") }), 0);
});
