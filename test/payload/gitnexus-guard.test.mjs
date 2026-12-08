import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { sandbox } from "../helpers.mjs";

const managed = (id) => fileURLToPath(new URL(`../../modules/${id}/managed/`, import.meta.url));
const box = sandbox("gitnexus-guard");
after(box.cleanup);

test("only analyze commands that leave agent files alone pass", () => {
  // The installed layout: the guard imports the parser that runtime-hooks ships.
  const project = box.fixture("project");
  for (const id of ["runtime-hooks", "gitnexus"]) cpSync(managed(id), project, { recursive: true });
  const run = (command) =>
    spawnSync(process.execPath, [path.join(project, ".harness/hooks/gitnexus-guard.mjs")], {
      input: JSON.stringify({ tool_input: { command } }),
      encoding: "utf8",
    }).status;

  for (const command of [
    "gitnexus analyze",
    "npx -y gitnexus@1.6.12 analyze . --force",
    "cd app && timeout 600 ./node_modules/.bin/gitnexus analyze --skip-agents-md",
    "pnpm dlx gitnexus analyze --skip-agents-md --skip-skills --skills",
    "npx -p gitnexus gitnexus analyze",
    "bash -lc 'gitnexus analyze'",
  ]) {
    assert.equal(run(command), 2, command);
  }
  for (const command of [
    "npx -y gitnexus@1.6.12 analyze . --index-only",
    "gitnexus analyze --skip-agents-md --skip-skills",
    "gitnexus analyze --watch",
    "gitnexus analyze --help",
    "gitnexus impact analyze",
    'echo "gitnexus analyze"',
  ]) {
    assert.equal(run(command), 0, command);
  }
});
