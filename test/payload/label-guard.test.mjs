// The PreToolUse hook of modules/ratchet, run through the command that install
// writes into .claude/settings.json.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cli, readJson, sandbox } from "../helpers.mjs";

const box = sandbox("label-guard");
after(box.cleanup);

const dir = box.fixture("repo");
const installed = cli(["install", "--modules", "claude-code,ratchet", "--dir", dir], { modules: null });
assert.equal(installed.status, 0, installed.out);
const command = readJson(dir, ".claude/settings.json").hooks.PreToolUse[0].hooks[0].command;

function hook(input) {
  const env = { ...process.env, CLAUDE_PROJECT_DIR: dir };
  return spawnSync(command, { shell: true, input, encoding: "utf8", env });
}
const call = (tool_input) => hook(JSON.stringify({ tool_name: "Bash", tool_input }));

test("a command that names the approval label and reaches GitHub is blocked", () => {
  const label = "harness-ratchet-approved";
  const blocked = [
    { command: `gh pr edit 1 --add-label ${label}` },
    { command: `gh pr create --title t --label=${label}` },
    { command: `gh api repos/o/r/issues/1/labels -f 'labels[]=${label}'` },
    { command: `curl -X POST https://api.github.com/repos/o/r/labels -d '{"name":"Harness-Ratchet-Approved"}'` },
    { command: `gh api graphql -f query='mutation { createLabel(input: {name: "${label}"}) { label { id } } }'` },
    { command: `http POST "$GRAPHQL_URL" query='mutation { createLabel(input: {name: "${label}"}) { label { id } } }'` },
    { command: ["gh", "issue", "edit", "1", "--add-label", label] },
    { cmd: `cd sub && gh label delete ${label}` },
  ];
  for (const input of blocked) {
    const res = call(input);
    assert.equal(res.status, 2, `${JSON.stringify(input)}: ${res.stderr}`);
    assert.ok(res.stderr.includes("only a ratchet approver"), res.stderr);
  }
});

test("other commands and unreadable payloads pass", () => {
  const allowed = [
    "gh pr view 1",
    "gh pr list --label bug",
    "grep -rn harness-ratchet-approved docs",
    "git commit -m 'docs: explain harness-ratchet-approved'",
  ];
  for (const command of allowed) assert.equal(call({ command }).status, 0, command);
  assert.equal(hook("not json").status, 0);
  assert.equal(hook("{}").status, 0);
});
