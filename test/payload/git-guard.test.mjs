import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MODULE = fileURLToPath(new URL("../../modules/runtime-hooks/", import.meta.url));
const GUARD = path.join(MODULE, "managed/.harness/hooks/git-guard.mjs");
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };

const roots = [];
after(() => roots.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function repo(branch) {
  const dir = mkdtempSync(path.join(tmpdir(), "git-guard-"));
  roots.push(dir);
  execFileSync("git", ["init", "-q", "-b", branch, dir], { env: GIT_ENV });
  return dir;
}

const feature = repo("feature/x");

function guard(command, cwd = feature) {
  const input = JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd });
  return spawnSync(process.execPath, [GUARD], { input, encoding: "utf8", env: GIT_ENV });
}

test("destructive git commands are blocked with a reason", () => {
  const blocked = [
    "git push -f origin feature/x",
    "git push --force-with-lease",
    "git push origin +feature/x",
    "git push origin main",
    "git push origin HEAD:refs/heads/master",
    "git push origin --delete main",
    "git push origin main 2>&1 | tail -n 5",
    "git push --no-verify origin feature/x",
    "git commit --no-verify -m wip",
    "git commit -anm wip",
    "git commit --no-gpg-sign -m wip",
    "git -c commit.gpgsign=false commit -m wip",
    "git reset --hard HEAD~1",
    "git clean -fdx",
    "git checkout -- .",
    "git restore .",
    "git branch -D dev",
    "npm test && git -C . push --force",
    "echo ok; sudo git reset --hard",
    "if true; then git clean -f; fi",
    "git push --prune origin",
    "git push origin --delete dev",
    "git push origin :dev",
    "git push -d origin v1.2.0",
    "git push origin :refs/tags/v1.2.0",
    "git pull --no-rebase",
    "git pull --no-ff origin main",
  ];
  for (const command of blocked) {
    const result = guard(command);
    assert.equal(result.status, 2, command);
    assert.match(result.stderr, /git-guard: blocked: \S/, command);
  }
});

test("ordinary and look-alike commands pass", () => {
  const allowed = [
    "git status && git log --oneline -n 5",
    "git push -u origin feature/main-menu",
    "git push --dry-run origin main",
    "git push origin v1.2.0",
    'git commit -m "document why --no-verify and reset --hard are banned"',
    'git commit -m "--no-verify"',
    "git commit -m \"$(cat <<'EOF'\nfix: guard\n\ngit push --force is blocked\nEOF\n)\"",
    "git commit -F - <<'EOF'\nfix: guard\n\ngit push --force is blocked\nEOF",
    'echo "git reset --hard"',
    "grep -rn 'push --force' docs # git clean -fd",
    "git clean -nfd",
    "git restore --staged .",
    "git restore src/app.js",
    "git checkout -b feature/y",
    "git branch -D feature/old",
    "git merge -n feature/y",
    "git push origin dev",
    "git push origin --delete feature/old",
    "git push origin :v2-experiment",
    "git pull --rebase",
    "git pull --ff-only origin main",
  ];
  for (const command of allowed) {
    const result = guard(command);
    assert.equal(result.status, 0, `${command}\n${result.stderr}`);
  }
});

test("a bare push is blocked only while on a protected branch", () => {
  const main = repo("main");
  for (const command of ["git push", "git push origin HEAD", "git push origin 2>&1", `cd ${main} && git push`]) {
    assert.equal(guard(command, main).status, 2, `on main: ${command}`);
  }
  for (const command of ["git push", "git push origin HEAD", "git push origin 2>&1", `git -C ${feature} push`]) {
    assert.equal(guard(command, feature).status, 0, `on a feature branch: ${command}`);
  }
});

test("the hook commands registered in module.json block, and bad input passes", () => {
  const project = repo("feature/x");
  cpSync(path.join(MODULE, "managed"), project, { recursive: true });
  const nested = path.join(project, "src");
  mkdirSync(nested);
  const { jsonMerge } = JSON.parse(readFileSync(path.join(MODULE, "module.json"), "utf8"));
  assert.equal(jsonMerge.length, 2);
  for (const { file, value } of jsonMerge) {
    const run = (input) =>
      spawnSync("sh", ["-c", value.hooks[0].command], {
        cwd: nested,
        input,
        encoding: "utf8",
        env: { ...GIT_ENV, CLAUDE_PROJECT_DIR: project },
      }).status;
    for (const toolInput of [
      { command: "git reset --hard" },
      { command: ["bash", "-lc", "git reset --hard"] },
      { cmd: "git reset --hard" },
    ]) {
      assert.equal(run(JSON.stringify({ tool_input: toolInput })), 2, `${file}: ${JSON.stringify(toolInput)}`);
    }
    for (const input of ["", "not json git reset --hard", "null", '{"tool_input":{}}']) {
      assert.equal(run(input), 0, `${file}: ${JSON.stringify(input)}`);
    }
  }
});
