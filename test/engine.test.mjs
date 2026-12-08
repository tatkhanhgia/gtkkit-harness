// Module engine behavior: link tier, JSON merge ownership, module selection and
// the registry contract of docs/module-format.md. Black-box except the last test.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, readlinkSync, renameSync, rmSync, symlinkSync } from "node:fs";
import path from "node:path";
import { loadRegistry } from "../src/registry.mjs";
import { initialChoices, planSummary, resolveSelection, tuiModel } from "../src/selection.mjs";
import {
  ALL, FIXTURES, assertUnchanged, cli, copyModules, editJson, install, ok, readJson, readTxt, refuses, run,
  sandbox, snapshot, writeTxt,
} from "./helpers.mjs";

const box = sandbox("engine");
const fixture = box.fixture;
after(box.cleanup);

const SETTINGS = ".claude/settings.json";
const LINK = ".claude/skills/ai-memory";
const TARGET = "../../.agents/skills/ai-memory";
const HOOK = { matcher: "Bash", hooks: [{ type: "command", command: "sh .harness/hooks/guard.sh" }] };
const LINT = "sh .harness/hooks/guard.sh";

const ids = (dir) => readJson(dir, ".harness/manifest.json").modules.map((m) => m.id);
const exists = (dir, rel) => existsSync(path.join(dir, rel));
const clean = (dir) => assert.ok(ok(dir, "doctor").stdout.includes("no drift"));

test("doctor names damaged skill links; a checkout without symlinks is repaired by update", () => {
  const dir = fixture("links");
  install(dir);
  const link = path.join(dir, LINK);

  rmSync(link);
  symlinkSync("../../docs", link);
  assert.ok(run(dir, "doctor").stdout.includes(`link-drift: ${LINK}`));
  refuses(dir, ["update"], `managed drift: ${LINK}`);
  refuses(dir, ["uninstall"], `managed drift: ${LINK}`);

  rmSync(link);
  const missing = run(dir, "doctor");
  assert.equal(missing.status, 1);
  assert.ok(missing.stdout.includes(`link-missing: ${LINK}`), missing.stdout);

  writeTxt(dir, LINK, TARGET); // what git writes with core.symlinks=false
  const unsupported = ok(dir, "doctor");
  assert.ok(unsupported.stdout.includes(`link-unsupported: ${LINK}`), unsupported.stdout);
  ok(dir, "update");
  assert.equal(readlinkSync(link), TARGET);

  rmSync(path.join(dir, ".agents/skills/ai-memory"), { recursive: true });
  assert.ok(run(dir, "doctor").stdout.includes(`broken: ${LINK}`));
});

test("user JSON survives install with its formatting; uninstall removes only kit parts", () => {
  const dir = fixture("merge-preserve");
  const userHook = { matcher: "Write", hooks: [{ type: "command", command: "mine.sh" }] };
  const originals = {
    [SETTINGS]: `${JSON.stringify({ permissions: { allow: ["Read"] }, hooks: { PreToolUse: [userHook] } }, null, 4)}\n`,
    "package.json": JSON.stringify({ name: "app", scripts: { test: "x" } }, null, "\t"),
    "opencode.json": `${JSON.stringify({ skills: ["mine"] }, null, 2)}\n`.replaceAll("\n", "\r\n"),
  };
  for (const [rel, text] of Object.entries(originals)) writeTxt(dir, rel, text);
  install(dir, ALL);

  assert.deepEqual(readJson(dir, SETTINGS), { permissions: { allow: ["Read"] }, hooks: { PreToolUse: [userHook, HOOK] } });
  assert.deepEqual(readJson(dir, "package.json").scripts, { test: "x", "harness:lint": LINT });
  assert.deepEqual(readJson(dir, "opencode.json").skills, ["mine", ".agents/skills"]);
  assert.ok(readTxt(dir, SETTINGS).includes('\n    "permissions"'), "4-space indent lost");
  assert.ok(readTxt(dir, "package.json").includes('\n\t"name"') && !readTxt(dir, "package.json").endsWith("\n"));
  assert.equal(readTxt(dir, "opencode.json").split("\r\n").length, readTxt(dir, "opencode.json").split("\n").length);

  ok(dir, "uninstall");
  for (const [rel, text] of Object.entries(originals)) assert.equal(readTxt(dir, rel), text, rel);
});

test("add and remove one module at a time, honoring createFile and ifModules", () => {
  const dir = fixture("add-remove");
  ok(dir, "install", "--preset", "minimal");

  ok(dir, "add", "drift-lint"); // pulls runtime-hooks
  assert.deepEqual(ids(dir), ["core", "drift-lint", "runtime-hooks"]);
  assert.equal(exists(dir, "package.json"), false, "createFile:false must not create the file");
  assert.equal(exists(dir, SETTINGS), false, "ifModules op applied without claude-code");
  clean(dir);

  ok(dir, "add", "claude-code");
  assert.deepEqual(readJson(dir, SETTINGS), { hooks: { PreToolUse: [HOOK] } });
  assert.equal(readlinkSync(path.join(dir, ".claude/skills/lint-check")), "../../.agents/skills/lint-check");
  clean(dir);

  ok(dir, "remove", "claude-code");
  assert.deepEqual(ids(dir), ["core", "drift-lint", "runtime-hooks"]);
  assert.equal(exists(dir, ".claude"), false, "links, merged file and kit dirs must go");
  assert.equal(exists(dir, ".agents/skills/lint-check/SKILL.md"), true);
  clean(dir);

  ok(dir, "remove", "drift-lint");
  assert.deepEqual(ids(dir), ["core", "runtime-hooks"]);
  assert.equal(exists(dir, ".agents/skills/lint-check"), false);
  clean(dir);
});

test("remove refuses required modules, dependencies in use and modules not installed", () => {
  const dir = fixture("remove-refusals");
  refuses(dir, ["add", "claude-code"], "not installed");
  install(dir, "drift-lint");
  assert.deepEqual(ids(dir), ["core", "drift-lint", "runtime-hooks"]);
  refuses(dir, ["remove", "runtime-hooks"], "required by drift-lint");
  refuses(dir, ["remove", "core"], "required module");
  refuses(dir, ["remove", "claude-code"], "claude-code: not installed");
  refuses(dir, ["remove", "nope"], "unknown module: nope", 2);
  refuses(dir, ["add", "nope"], "unknown module: nope", 2);
  ok(dir, "remove", "runtime-hooks", "drift-lint");
  assert.deepEqual(ids(dir), ["core"]);
});

test("an edited kit element is merge-drift: doctor names it and nothing is written", () => {
  const dir = fixture("merge-drift");
  install(dir);
  editJson(dir, SETTINGS, (d) => (d.hooks.PreToolUse[0].matcher = "*"));
  const res = run(dir, "doctor");
  assert.equal(res.status, 1);
  assert.ok(res.stdout.includes(`merge-drift: ${SETTINGS} › hooks › PreToolUse`), res.stdout);
  for (const args of [["update"], ["uninstall"], ["remove", "claude-code"]]) {
    refuses(dir, args, `merge-drift: ${SETTINGS} › hooks › PreToolUse`);
  }
});

test("unmergeable JSON targets refuse install with zero mutation", () => {
  const cases = [
    ["opencode.json", "{ nope", "not valid JSON"],
    ["opencode.json", "{\n  // mine\n}\n", "not valid JSON"],
    ["opencode.json", '{"x": {"a": 1, "a": 2}}', 'duplicate object key "a"'],
    ["opencode.json", "﻿{}", "byte-order mark"],
    ["opencode.json", "[]", "root is not a JSON object"],
    ["opencode.json", '{"skills": "mine"}', "pointer crosses a non-container"],
    ["package.json", '{"scripts": {"harness:lint": "other"}}',
      'package.json › scripts › harness:lint is "other", module drift-lint needs "sh .harness/hooks/guard.sh" — ' +
      "the kit never changes a value you set: change it yourself, or leave out drift-lint"],
    [SETTINGS, JSON.stringify({ hooks: { PreToolUse: [{ ...HOOK, matcher: "*" }] } }),
      `${SETTINGS} › hooks › PreToolUse [element key /hooks/0/command] already has an entry with the same key, ` +
      "module runtime-hooks adds"],
    // drift-lint requires runtime-hooks, so leaving out runtime-hooks alone is not enough.
    [SETTINGS, JSON.stringify({ hooks: { PreToolUse: [{ ...HOOK, matcher: "*" }] } }),
      "change or remove yours, or leave out drift-lint, runtime-hooks"],
  ];
  for (const [i, [file, content, message]] of cases.entries()) {
    const dir = fixture(`merge-refuse-${i}`);
    writeTxt(dir, file, content);
    const res = refuses(dir, ["install", "--modules", ALL], message);
    assert.ok(res.stdout.includes(file), res.stdout);
  }
});

test("values the user owns or changes are left alone; deleted ones are added back", () => {
  const dir = fixture("merge-ownership");
  const settings = `${JSON.stringify({ hooks: { PreToolUse: [HOOK] } }, null, 2)}\n`;
  writeTxt(dir, SETTINGS, settings);
  writeTxt(dir, "package.json", '{\n  "name": "app"\n}\n');
  install(dir, ALL);
  assert.equal(readTxt(dir, SETTINGS), settings, "identical element must not be duplicated");

  editJson(dir, "package.json", (d) => (d.scripts["harness:lint"] = "mine"));
  editJson(dir, "opencode.json", (d) => (d.skills = []));
  const res = ok(dir, "doctor");
  assert.ok(res.stdout.includes("WARN  merge-released: package.json › scripts › harness:lint"), res.stdout);
  assert.ok(res.stdout.includes("WARN  merge-missing: opencode.json › skills"), res.stdout);
  ok(dir, "update");
  assert.deepEqual(readJson(dir, "opencode.json").skills, [".agents/skills"]);
  assert.equal(readJson(dir, "package.json").scripts["harness:lint"], "mine");

  // The element was theirs before install, so an edit releases it: no drift,
  // and no command touches it.
  editJson(dir, SETTINGS, (d) => (d.hooks.PreToolUse[0].matcher = "*"));
  const edited = readTxt(dir, SETTINGS);
  const report = ok(dir, "doctor").stdout;
  assert.ok(report.includes(`WARN  merge-released: ${SETTINGS} › hooks › PreToolUse`), report);
  const early = fixture("merge-ownership-early");
  cpSync(dir, early, { recursive: true, verbatimSymlinks: true });
  ok(early, "uninstall"); // before any command has recorded the release
  assert.equal(readTxt(early, SETTINGS), edited);
  ok(dir, "update");
  const record = readJson(dir, ".harness/manifest.json").merges.find((r) => r.file === SETTINGS);
  assert.equal(record.released, true);
  ok(dir, "remove", "claude-code");
  assert.equal(readTxt(dir, SETTINGS), edited);
  ok(dir, "uninstall");
  assert.equal(readTxt(dir, SETTINGS), edited, "preexisting element must survive");
  assert.equal(readJson(dir, "package.json").scripts["harness:lint"], "mine");

  const had = fixture("merge-preexisting-set");
  const pkg = `${JSON.stringify({ scripts: { "harness:lint": LINT } }, null, 2)}\n`;
  writeTxt(had, "package.json", pkg);
  install(had, ALL);
  ok(had, "uninstall");
  assert.equal(readTxt(had, "package.json"), pkg, "preexisting key must survive uninstall");

  // A deleted file the kit never creates is skipped, not added back.
  install(had, ALL);
  rmSync(path.join(had, "package.json"));
  rmSync(path.join(had, "opencode.json"));
  const gone = ok(had, "doctor").stdout;
  assert.match(gone, /merge-missing: package\.json › scripts › harness:lint — the file is absent.*skipped/);
  assert.match(gone, /merge-missing: opencode\.json › skills.* — run update to add it back/);
  const bare = cli(["doctor", "--dir", had], { modules: path.join(had, "no-such-modules") });
  assert.equal(bare.status, 0, `doctor needs no module payload: ${bare.out}`);
});

test("kit upgrade replaces, drops and removes what changed in the modules", () => {
  const dir = fixture("upgrade");
  const modules = copyModules(fixture("upgrade-modules"));
  const pkg = '{\n  "name": "app"\n}\n';
  writeTxt(dir, "package.json", pkg);
  const kit = (...args) => {
    const res = cli([...args, "--dir", dir], { modules });
    assert.equal(res.status, 0, res.out);
    return res;
  };
  kit("install", "--modules", ALL);

  editJson(modules, "runtime-hooks/module.json", (m) => {
    m.jsonMerge = [{ ...m.jsonMerge[0], value: { ...HOOK, matcher: "Bash|Write" } }];
  });
  rmSync(path.join(modules, "drift-lint"), { recursive: true });
  const res = kit("update");
  assert.ok(res.stdout.includes("no longer in the kit, removing: drift-lint"), res.stdout);
  assert.deepEqual(readJson(dir, SETTINGS).hooks.PreToolUse, [{ ...HOOK, matcher: "Bash|Write" }]);
  assert.equal(exists(dir, "opencode.json"), false, "kit-created file emptied by a dropped op");
  assert.equal(readTxt(dir, "package.json"), pkg);
  assert.equal(exists(dir, ".agents/skills/lint-check"), false);
  assert.equal(exists(dir, ".claude/skills/lint-check"), false);
  assert.deepEqual(ids(dir), ["core", "claude-code", "runtime-hooks"]);
  kit("doctor");
});

// A kit release that moves a core file into a new optional module (as the
// coding principles moved out of core): projects that had it keep it.
test("kit content moved into a new module stays installed; remove, an edit or an exact selection behave as stated", async () => {
  const MOVED = "docs/ai-memory/README.md";
  const setup = (name) => {
    const dir = fixture(name);
    const modules = copyModules(fixture(`${name}-modules`));
    const kit = (...args) => cli([...args, "--dir", dir], { modules });
    assert.equal(kit("install", "--modules", "claude-code").status, 0);
    mkdirSync(path.join(modules, "rules-extra/managed/docs/ai-memory"), { recursive: true });
    renameSync(path.join(modules, "core/managed", MOVED), path.join(modules, "rules-extra/managed", MOVED));
    writeTxt(modules, "rules-extra/module.json", JSON.stringify({
      id: "rules-extra", title: "Extra rules", description: "Moved out of core.",
      enforcement: ["text-only"], enforcementNote: "Text only.", requires: ["core"],
    }));
    return { dir, modules, kit, original: readTxt(dir, MOVED) };
  };
  const owner = (dir) => readJson(dir, ".harness/manifest.json").files.find((f) => f.path === MOVED)?.module;
  const SKILL = ".agents/skills/ai-memory/SKILL.md";

  const up = setup("moved-update");
  const manifest = readJson(up.dir, ".harness/manifest.json");
  assert.deepEqual(initialChoices(await loadRegistry(up.modules), manifest), ["claude-code", "rules-extra"]);
  const updated = up.kit("update");
  assert.equal(updated.status, 0, updated.out);
  assert.ok(updated.stdout.includes("kit content moved into module rules-extra, kept installed"), updated.stdout);
  assert.equal(readTxt(up.dir, MOVED), up.original);
  assert.deepEqual(ids(up.dir), ["core", "claude-code", "rules-extra"]);
  assert.equal(owner(up.dir), "rules-extra");
  assert.ok(up.kit("doctor").stdout.includes("no drift"));
  assert.ok(!up.kit("update").stdout.includes("moved into"), "recorded once, not moved again");
  assert.equal(up.kit("remove", "rules-extra").status, 0);
  assert.equal(exists(up.dir, MOVED), false);
  assert.ok(exists(up.dir, SKILL), "the rest of core stays");
  assert.deepEqual(ids(up.dir), ["core", "claude-code"]);

  const direct = setup("moved-remove"); // remove straight after the kit upgrade, no update first
  const removed = direct.kit("remove", "rules-extra");
  assert.equal(removed.status, 0, removed.out);
  assert.equal(exists(direct.dir, MOVED), false);
  assert.deepEqual(ids(direct.dir), ["core", "claude-code"]);

  const edited = setup("moved-edited");
  writeTxt(edited.dir, MOVED, "mine\n");
  refuses(edited.dir, ["update"], `managed drift: ${MOVED}`, 1, { modules: edited.modules });

  const exact = setup("moved-exact");
  const res = exact.kit("install", "--modules", "claude-code");
  assert.equal(res.status, 0, res.out);
  assert.ok(res.stdout.includes("which this selection leaves out and removes — add rules-extra to keep it"), res.stdout);
  assert.equal(exists(exact.dir, MOVED), false);
});

test("an inconsistent module set is refused before anything is written", () => {
  const cases = [
    ["duplicate merge identity", (dir) => editJson(dir, "claude-code/module.json", (m) => {
      m.jsonMerge = [{ file: "opencode.json", op: "append", pointer: "/skills", key: "", value: ".agents/skills" }];
    })],
    ["duplicate target path", (dir) => writeTxt(dir, "claude-code/managed/docs/ai-memory/README.md", "x\n")],
    ['requires unknown module "ghost"', (dir) => editJson(dir, "claude-code/module.json", (m) => (m.requires = ["ghost"]))],
    ['cyclic "requires"', (dir) => editJson(dir, "core/module.json", (m) => (m.requires = ["claude-code"]))],
    ['unknown field "hooks"', (dir) => editJson(dir, "core/module.json", (m) => (m.hooks = []))],
    ["no numeric", (dir) => editJson(dir, "runtime-hooks/module.json", (m) => (m.jsonMerge[1].pointer = "/skills/0"))],
    ['"onConflict" must be "refuse" or "keep"',
      (dir) => editJson(dir, "drift-lint/module.json", (m) => (m.jsonMerge[0].onConflict = "overwrite"))],
    ['"onConflict" is only valid for "set"',
      (dir) => editJson(dir, "runtime-hooks/module.json", (m) => (m.jsonMerge[0].onConflict = "keep"))],
    ['unknown group "ghost"', (dir) => editJson(dir, "claude-code/module.json", (m) => (m.group = "ghost"))],
    ['"group" must be a group id, and only on an optional module',
      (dir) => editJson(dir, "core/module.json", (m) => (m.group = "checks"))],
    ['"id" must be a unique id', (dir) => editJson(dir, "groups.json", (g) => g.push({ id: "checks", title: "Again" }))],
  ];
  for (const [i, [message, breakKit]] of cases.entries()) {
    const dir = fixture(`registry-${i}`);
    const modules = copyModules(fixture(`registry-${i}-modules`));
    breakKit(modules);
    const res = refuses(dir, ["install", "--preset", "recommended"], message, 1, { modules });
    assert.ok(res.stderr.includes("registry:"), res.stderr);
  }
});

test("install reconciles to exactly the selection given by --preset, --modules or --config", () => {
  const dir = fixture("selection");
  ok(dir, "install", "--preset", "recommended");
  assert.deepEqual(ids(dir), ["core", "claude-code", "runtime-hooks"]);

  const config = path.join(fixture("selection-config"), "kit.json");
  writeTxt(path.dirname(config), "kit.json", '{"modules": ["drift-lint"]}');
  ok(dir, "install", "--config", config);
  assert.deepEqual(ids(dir), ["core", "drift-lint", "runtime-hooks"]);
  assert.equal(exists(dir, ".claude"), false, "deselected adapter must be removed");
  ok(dir, "install", "--modules", "");
  assert.deepEqual(ids(dir), ["core"]);
  assert.equal(exists(dir, ".harness/hooks"), false);

  writeTxt(path.dirname(config), "bad.json", '{"modules": "core"}');
  const bad = path.join(path.dirname(config), "bad.json");
  for (const [args, message] of [
    [["install", "--modules", "nope"], "unknown module: nope"],
    [["install", "--preset", "nope"], "unknown preset: nope"],
    [["install", "--config", `${bad}.missing`], "file not found"],
    [["install", "--config", bad], 'expected {"modules"'],
    [["install", "--modules", "core", "--preset", "minimal"], "use only one of"],
    [["update", "--preset", "minimal"], "only applies to install"],
  ]) {
    refuses(dir, args, message, 2);
  }
});

test("an I/O failure mid-run leaves no manifest on install and keeps it on uninstall",
  { skip: process.getuid?.() === 0 }, () => {
    const dir = fixture("io-failure");
    const docs = path.join(dir, "docs");
    const failsWhileReadOnly = (locked, ...args) => {
      chmodSync(locked, 0o555);
      try {
        const res = run(dir, ...args);
        assert.equal(res.status, 1, res.out);
        assert.ok(res.stderr.includes("failed (EACCES)"), res.out);
      } finally {
        chmodSync(locked, 0o755);
      }
    };

    mkdirSync(docs);
    failsWhileReadOnly(docs, "install", "--preset", "minimal");
    assert.equal(exists(dir, ".harness/manifest.json"), false);
    const early = ".agents/skills/ai-memory/SKILL.md";
    assert.ok(exists(dir, early), "the failed run wrote a kit file before the failure");
    const rerun = ok(dir, "install", "--preset", "minimal"); // re-running completes the install
    assert.ok(!rerun.stdout.includes("kept as yours"), `the kit's own files are not the project's: ${rerun.out}`);
    clean(dir);

    failsWhileReadOnly(path.join(docs, "ai-memory"), "uninstall");
    assert.equal(exists(dir, ".harness/manifest.json"), true);
    ok(dir, "uninstall");
    assert.equal(exists(dir, ".harness"), false);
    assert.equal(exists(dir, early), false, "uninstall removes what the interrupted run wrote");
  });

test("list shows installed marker, enforcement and description, by group", () => {
  const dir = fixture("list");
  const before = snapshot(dir);
  assert.ok(ok(dir, "list").stdout.includes("[ ] core "));
  assertUnchanged(dir, before);
  install(dir);
  const { stdout } = ok(dir, "list");
  const headings = stdout.split("\n").slice(1).filter((l) => l && !l.startsWith(" "));
  assert.deepEqual(headings, ["Always installed:", "Checks:", "Agent adapters:", "Other modules:"]);
  assert.match(stdout, /\[x\] core +\(text-only; required\) +Memory hub, host pointers and the ai-memory skill\./);
  assert.match(stdout, /\[x\] runtime-hooks +\(hook\)/);
  assert.match(stdout, /\[ \] drift-lint +\(lint, ci\) +Adds a lint script/);
});

// The picker needs a terminal; these are the decisions it renders.
test("picker model: choices, initial values and plan summary", async () => {
  const registry = await loadRegistry(FIXTURES);
  const model = tuiModel(registry);
  assert.deepEqual(model.required, [{ value: "core", label: "Core memory [core]", hint: "text-only" }]);
  // groups.json order, empty groups skipped, ungrouped modules last.
  assert.deepEqual(Object.keys(model.groups), ["Checks", "Agent adapters", "Other modules"]);
  assert.deepEqual(Object.values(model.groups).map((g) => g.map((o) => o.value)), [
    ["drift-lint"], ["claude-code"], ["runtime-hooks"],
  ]);
  assert.equal(model.groups.Checks[0].hint, "lint, ci");
  assert.deepEqual(initialChoices(registry, null), ["claude-code", "runtime-hooks"]);
  const manifest = { modules: [{ id: "core" }, { id: "drift-lint" }, { id: "gone" }], files: [] };
  assert.deepEqual(initialChoices(registry, manifest), ["drift-lint"]);

  const selected = resolveSelection(registry, ["drift-lint"]);
  const actions = [{ type: "write" }, { type: "write" }, { type: "unlink" }, { type: "write", note: "manifest" }];
  assert.deepEqual(planSummary(registry, ["core", "claude-code"], selected, ["drift-lint"], actions), [
    "add modules:    drift-lint, runtime-hooks",
    "remove modules: claude-code",
    "needed by your selection: runtime-hooks",
    "file actions:   2 write, 1 unlink",
  ]);
});
