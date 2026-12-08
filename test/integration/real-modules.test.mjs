// The shipped modules/ through the real CLI, using its default modules directory.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { PKG_ROOT, cli, readJson, readTxt, refuses, sandbox, writeTxt } from "../helpers.mjs";

const box = sandbox("integration");
after(box.cleanup);

function shipped(dir, ...args) {
  const res = cli([...args, "--dir", dir], { modules: null });
  assert.equal(res.status, 0, `${args.join(" ")}: ${res.out}`);
  return res;
}

test("recommended preset: merged lint and guard commands work; uninstall gives user files back", () => {
  const dir = box.fixture("recommended");
  const settings = { permissions: { allow: ["Read"] } };
  const pkg = { name: "app", scripts: { test: "x" } };
  const agents = "# My Project\r\n\r\nKeep these bytes.";
  writeTxt(dir, ".claude/settings.json", `${JSON.stringify(settings, null, 2)}\n`);
  writeTxt(dir, "package.json", `${JSON.stringify(pkg, null, 2)}\n`);
  writeTxt(dir, "AGENTS.md", agents);

  shipped(dir, "install", "--preset", "recommended");
  assert.match(shipped(dir, "doctor").stdout, /no drift/);

  // Run the merged commands the way a user and Claude Code run them.
  const env = { ...process.env, CLAUDE_PROJECT_DIR: dir };
  const sh = (command, input) => spawnSync("sh", ["-c", command], { cwd: dir, env, input, encoding: "utf8" });
  const lint = sh(readJson(dir, "package.json").scripts["harness:lint"]);
  assert.equal(lint.status, 0, lint.stdout + lint.stderr);
  const guard = readJson(dir, ".claude/settings.json").hooks.PreToolUse[0].hooks[0].command;
  const call = (command) => JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: dir });
  assert.equal(sh(guard, call("git push --force")).status, 2);
  assert.equal(sh(guard, call("git status")).status, 0);

  shipped(dir, "uninstall");
  assert.deepEqual(readJson(dir, ".claude/settings.json"), settings);
  assert.deepEqual(readJson(dir, "package.json"), pkg);
  assert.equal(readTxt(dir, "AGENTS.md"), agents);
});

test("the guard hook is wired only for the adapters that are installed", () => {
  const dir = box.fixture("adapters");
  const wired = () => [".claude/settings.json", ".codex/hooks.json"].filter((f) => existsSync(path.join(dir, f)));
  shipped(dir, "install", "--modules", "runtime-hooks");
  assert.deepEqual(wired(), []);
  shipped(dir, "add", "codex");
  assert.deepEqual(wired(), [".codex/hooks.json"]);
  shipped(dir, "add", "claude-code");
  assert.deepEqual(wired(), [".claude/settings.json", ".codex/hooks.json"]);
});

test("commitlint keeps the commitlint and husky versions a project has; a different prepare script refuses", () => {
  const dir = box.fixture("commitlint-versions");
  const devDependencies = { "@commitlint/cli": "^20.2.0", "@commitlint/config-conventional": "^20.2.0", husky: "^9.0.0" };
  const pkg = `${JSON.stringify({ name: "app", scripts: { prepare: "husky" }, devDependencies }, null, 2)}\n`;
  writeTxt(dir, "package.json", pkg);

  const out = shipped(dir, "install", "--modules", "commitlint").stdout;
  for (const [name, version] of Object.entries(devDependencies)) {
    const note = `note: kept package.json › devDependencies › ${name} = "${version}" (module commitlint suggests "`;
    assert.ok(out.includes(note), `expected "${note}" in: ${out}`);
  }
  assert.equal(readTxt(dir, "package.json"), pkg);
  assert.ok(readTxt(dir, ".husky/commit-msg").includes("commitlint"));
  const report = shipped(dir, "doctor").stdout;
  assert.match(report, /WARN {2}merge-released: package\.json › devDependencies › husky — holds your value/);
  shipped(dir, "uninstall");
  assert.equal(readTxt(dir, "package.json"), pkg);

  // A script is run by the project, so a different one is not silently kept.
  const other = box.fixture("commitlint-prepare");
  writeTxt(other, "package.json", `${JSON.stringify({ name: "app", scripts: { prepare: "npm run build" } }, null, 2)}\n`);
  refuses(other, ["install", "--modules", "commitlint"],
    'package.json › scripts › prepare is "npm run build", module commitlint needs "husky" — ' +
      "the kit never changes a value you set: change it yourself, or leave out commitlint", 1, { modules: null });
});

// Read from the registry so a new module is covered without editing these tests.
const MODULES = path.join(PKG_ROOT, "modules");
const registry = readdirSync(MODULES, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => readJson(MODULES, `${entry.name}/module.json`));

const closure = (id) => [id, ...(registry.find((m) => m.id === id).requires ?? []).flatMap(closure)];

function paramArgs(ids) {
  return registry
    .filter((m) => ids.includes(m.id))
    .flatMap((m) => (m.params ?? []).flatMap((param) => {
      assert.ok(param.default !== undefined, `give this test a value for ${m.id}.${param.name}`);
      return ["--param", `${m.id}.${param.name}=${param.default}`];
    }));
}

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

test("every shipped module installs together, runs, and uninstalls cleanly", () => {
  const dir = box.fixture("all-modules");
  const mine = {
    "AGENTS.md": "# Mine\r\n\r\nKeep these bytes.",
    ".claude/settings.json": json({ permissions: { allow: ["Read"] } }),
    "package.json": json({ name: "app", scripts: { test: "x" } }),
  };
  const mcp = { mcpServers: { other: { command: "x", args: ["a"] } } };
  for (const [file, content] of Object.entries(mine)) writeTxt(dir, file, content);
  writeTxt(dir, ".mcp.json", `${JSON.stringify(mcp)}\n`);
  const ids = registry.map((m) => m.id);
  const installAll = ["install", "--modules", ids.join(","), ...paramArgs(ids)];

  shipped(dir, ...installAll);
  assert.match(shipped(dir, "doctor").stdout, /no drift/);
  assert.match(shipped(dir, ...installAll).stdout, /done: 0 action/);

  // Every merged script and hook must run in the freshly installed tree.
  const env = { ...process.env, CLAUDE_PROJECT_DIR: dir };
  const sh = (command, input) => spawnSync("sh", ["-c", command], { cwd: dir, env, input, encoding: "utf8" });
  const pkg = readJson(dir, "package.json");
  const call = JSON.stringify({ tool_name: "Bash", tool_input: { command: "git status" }, cwd: dir });
  const commands = [
    ...Object.entries(pkg.scripts).filter(([name]) => name.startsWith("harness:")).map(([, command]) => command),
    ...readJson(dir, ".claude/settings.json").hooks.PreToolUse.map((group) => group.hooks[0].command),
  ];
  for (const command of commands) {
    const result = sh(command, call);
    assert.equal(result.status, 0, `${command}\n${result.stdout}${result.stderr}`);
  }
  for (const name of ["@commitlint/cli", "@commitlint/config-conventional", "husky"]) {
    assert.ok(pkg.devDependencies[name], name);
  }

  shipped(dir, "uninstall");
  for (const [file, content] of Object.entries(mine)) assert.equal(readTxt(dir, file), content, file);
  // Merged JSON is restored by value, not byte for byte (module-format, JSON merge).
  assert.deepEqual(readJson(dir, ".mcp.json"), mcp);
});

test("each optional module can be added and removed on its own", () => {
  const merged = ["package.json", ".claude/settings.json", ".codex/hooks.json", ".mcp.json"];
  for (const { id } of registry.filter((m) => !m.required)) {
    const dir = box.fixture(`add-${id}`);
    writeTxt(dir, "package.json", json({ name: "app" }));
    const adapters = ["claude-code", "codex"].filter((adapter) => adapter !== id);
    shipped(dir, "install", "--modules", adapters.join(","));
    const read = () => merged.map((file) => (existsSync(path.join(dir, file)) ? readJson(dir, file) : null));
    const before = read();

    shipped(dir, "add", id, ...paramArgs(closure(id)));
    assert.match(shipped(dir, "doctor").stdout, /no drift/, id);
    shipped(dir, "remove", id);
    assert.match(shipped(dir, "doctor").stdout, /no drift/, id);
    // Modules pulled in by `requires` stay installed, with their own merged values.
    if (closure(id).every((need) => need === id || need === "core")) assert.deepEqual(read(), before, id);
  }
});

test("the coding principles ship only with their module; without it no file or pointer mentions them", () => {
  const dir = box.fixture("principles");
  writeTxt(dir, "package.json", json({ name: "app" }));
  shipped(dir, "install", "--modules", "drift-lint");
  const files = (rel = "") => readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((e) => {
    const sub = path.join(rel, e.name);
    return e.isDirectory() ? files(sub) : e.isFile() ? [sub] : [];
  });
  const mentions = files().filter((f) => /YAGNI|Liskov|CODING_PRINCIPLES/.test(readTxt(dir, f)));
  assert.deepEqual(mentions, [], "a principles mention outside its module");
  // drift-lint checks that every memory link resolves, so core must not link to the file.
  const lint = spawnSync("sh", ["-c", readJson(dir, "package.json").scripts["harness:lint"]], { cwd: dir, encoding: "utf8" });
  assert.equal(lint.status, 0, lint.stdout + lint.stderr);

  shipped(dir, "add", "rules-coding-principles");
  assert.match(readTxt(dir, "docs/ai-memory/CODING_PRINCIPLES.md"), /\*\*YAGNI:\*\*/);
  assert.match(readTxt(dir, "AGENTS.md"), /read `docs\/ai-memory\/CODING_PRINCIPLES\.md`/);
});
