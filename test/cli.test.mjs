// Real CLI lifecycle tests: every case spawns src/cli.mjs as a subprocess
// against a fresh directory and observes files on disk.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync } from "node:fs";
import path from "node:path";
import {
  ALL, CLI, FIXTURES, PKG_ROOT, VERSION, assertUnchanged, cli, copyModules, install, ok, readJson, readTxt, refuses,
  run, sandbox, sha, snapshot, writeTxt,
} from "./helpers.mjs";

const box = sandbox("cli");
const fixture = box.fixture;
after(box.cleanup);

const BEGIN = "<!-- harness-kit:begin core -->";
const END = "<!-- harness-kit:end core -->";
const README = "docs/ai-memory/README.md";
const SEEDED = "docs/ai-memory/PROJECT.md";

// ---------------------------------------------------------------------------
// install

test("install writes managed, seeded, block and link tiers and records them in manifest v2", () => {
  const dir = fixture("init-happy");
  const res = run(dir, "init", "--preset", "recommended");
  assert.equal(res.status, 0, res.out);

  const manifest = readJson(dir, ".harness/manifest.json");
  assert.equal(manifest.schemaVersion, 2);
  assert.equal(manifest.kitVersion, VERSION);
  assert.deepEqual(manifest.modules, ["core", "claude-code", "runtime-hooks"].map((id) => ({ id, params: {} })));
  const sources = {
    [README]: ["managed", `core/managed/${README}`],
    ".agents/skills/ai-memory/SKILL.md": ["managed", "core/managed/.agents/skills/ai-memory/SKILL.md"],
    ".harness/hooks/guard.sh": ["managed", "runtime-hooks/managed/.harness/hooks/guard.sh"],
    [SEEDED]: ["seeded", `core/seeded/${SEEDED}`],
  };
  assert.deepEqual(manifest.files.map((f) => f.path).sort(), Object.keys(sources).sort());
  for (const f of manifest.files) {
    const [tier, source] = sources[f.path];
    const expected = sha(readFileSync(path.join(FIXTURES, source)));
    assert.deepEqual([f.tier, f.sha256, sha(readFileSync(path.join(dir, f.path)))], [tier, expected, expected]);
  }
  for (const host of ["AGENTS.md", "CLAUDE.md"]) {
    const body = readTxt(FIXTURES, `core/blocks/${host}`).trim();
    assert.equal(readTxt(dir, host), `${BEGIN}\n${body}\n${END}\n\n`);
  }
  assert.equal(readlinkSync(path.join(dir, ".claude/skills/ai-memory")), "../../.agents/skills/ai-memory");
  assert.ok(readTxt(dir, ".claude/skills/ai-memory/SKILL.md").includes("name: ai-memory"));
  assert.ok(ok(dir, "doctor").stdout.includes("no drift"));
});

test("second install is idempotent: zero mutation, no duplicate blocks or merge elements", () => {
  const dir = fixture("init-idempotent");
  writeTxt(dir, "package.json", '{\n  "name": "app"\n}\n');
  install(dir, ALL);
  const before = snapshot(dir);
  const res = install(dir, ALL);
  assert.ok(res.stdout.includes("(no actions"), res.stdout);
  assert.ok(ok(dir, "update").stdout.includes("(no actions"));
  assertUnchanged(dir, before);
});

test("install preserves pre-existing host content (prepend, byte-exact suffix)", () => {
  const dir = fixture("init-prepend");
  writeTxt(dir, "AGENTS.md", "# My Project\n\nExisting notes.\n");
  install(dir);
  const text = readTxt(dir, "AGENTS.md");
  assert.ok(text.endsWith("\n\n# My Project\n\nExisting notes.\n"), "user content must stay verbatim");
  assert.ok(text.startsWith(BEGIN), "block is prepended deterministically");
  assert.equal(readJson(dir, ".harness/manifest.json").hosts.find((h) => h.path === "AGENTS.md").existed, true);
});

// ---------------------------------------------------------------------------
// dry-run

test("dry-run of every mutating command writes nothing", () => {
  const dir = fixture("dry-run");
  const empty = snapshot(dir);
  ok(dir, "install", "--preset", "recommended", "--dry-run");
  assertUnchanged(dir, empty);
  install(dir);
  rmSync(path.join(dir, README)); // gives update something to plan
  const before = snapshot(dir);
  for (const args of [["add", "drift-lint"], ["remove", "claude-code"], ["update"], ["uninstall"]]) {
    const res = ok(dir, ...args, "--dry-run");
    assert.match(res.stdout, /dry-run: [1-9]\d* action\(s\) planned, nothing written/);
  }
  assertUnchanged(dir, before);
});

// ---------------------------------------------------------------------------
// update and preservation

test("update restores missing managed files and links, keeps seeded edits and user content", () => {
  const dir = fixture("update-restore");
  install(dir);
  writeTxt(dir, "AGENTS.md", `${readTxt(dir, "AGENTS.md")}\n## Team conventions (user)\n`);
  writeTxt(dir, SEEDED, "user edited notes\n");
  writeTxt(dir, "docs/ai-memory/notes.md", "user note file\n");
  rmSync(path.join(dir, README));
  rmSync(path.join(dir, ".claude/skills/ai-memory"));
  ok(dir, "update");
  assert.equal(readTxt(dir, README), readTxt(FIXTURES, `core/managed/${README}`));
  assert.equal(readlinkSync(path.join(dir, ".claude/skills/ai-memory")), "../../.agents/skills/ai-memory");
  assert.ok(readTxt(dir, "AGENTS.md").includes("## Team conventions (user)"), "user host content lost");
  assert.equal(readTxt(dir, SEEDED), "user edited notes\n", "seeded file must never be replaced");
  assert.equal(readTxt(dir, "docs/ai-memory/notes.md"), "user note file\n", "untracked user file lost");
});

test("managed drift refuses every mutating command with zero mutation", () => {
  const dir = fixture("drift-refuse");
  install(dir);
  writeTxt(dir, README, `${readTxt(dir, README)}user edit\n`);
  for (const args of [["update"], ["uninstall"], ["add", "drift-lint"], ["remove", "claude-code"],
    ["install", "--preset", "minimal"]]) {
    refuses(dir, args, `managed drift: ${README}`);
  }
});

test("edits inside marker blocks refuse update and uninstall with zero mutation", () => {
  const dir = fixture("marker-drift");
  install(dir);
  writeTxt(dir, "AGENTS.md", readTxt(dir, "AGENTS.md").replace(`${BEGIN}\n`, `${BEGIN}\ninjected\n`));
  refuses(dir, ["update"], "AGENTS.md");
  refuses(dir, ["uninstall"], "AGENTS.md");
});

test("doctor names missing and edited managed files; update heals what is missing", () => {
  const dir = fixture("doctor-missing");
  install(dir);
  rmSync(path.join(dir, README));
  const missing = run(dir, "doctor");
  assert.equal(missing.status, 1);
  assert.ok(missing.stdout.includes(`managed-missing: ${README}`), missing.stdout);
  ok(dir, "update");
  assert.ok(ok(dir, "doctor").stdout.includes("no drift"));
  writeTxt(dir, ".harness/hooks/guard.sh", "#!/bin/sh\nexit 1\n");
  const edited = run(dir, "doctor");
  assert.equal(edited.status, 1);
  assert.ok(edited.stdout.includes("managed-drift: .harness/hooks/guard.sh"), edited.stdout);
});

// ---------------------------------------------------------------------------
// uninstall preservation

test("uninstall removes only kit parts, without needing the module payload", () => {
  const dir = fixture("uninstall-keep");
  writeTxt(dir, "src/app.js", "app\n");
  install(dir, ALL);
  writeTxt(dir, "AGENTS.md", `${readTxt(dir, "AGENTS.md")}\n## Keep me (user)\n`);
  writeTxt(dir, SEEDED, "edited by user\n");
  writeTxt(dir, ".harness/extra-user-file.txt", "mine\n");
  const res = cli(["uninstall", "--dir", dir], { modules: path.join(dir, "no-such-modules") });
  assert.equal(res.status, 0, res.out);
  assert.deepEqual(
    [...snapshot(dir).keys()].sort(),
    [".harness", ".harness/extra-user-file.txt", "AGENTS.md", "docs", "docs/ai-memory", SEEDED, "src", "src/app.js"].sort(),
  );
  assert.equal(readTxt(dir, SEEDED), "edited by user\n");
  assert.equal(readTxt(dir, "AGENTS.md"), "\n## Keep me (user)\n");
});

// ---------------------------------------------------------------------------
// collisions and path safety

test("collision: occupied managed path, occupied skill link path or foreign markers refuse install", () => {
  const cases = [
    // core is required, so the message offers no module to leave out.
    [README, "my own readme\n", `${README}: already exists with different content, module core installs its own — move yours aside\n`],
    [".claude/skills/ai-memory/SKILL.md", "my own skill\n",
      ".claude/skills/ai-memory: a directory is already at this skill link path, module claude-code links a skill here — move it aside, or leave out claude-code"],
    ["AGENTS.md", `${BEGIN}\nold block\n${END}\n`, "have no manifest record"],
  ];
  for (const [i, [rel, content, message]] of cases.entries()) {
    const dir = fixture(`collision-${i}`);
    writeTxt(dir, rel, content);
    refuses(dir, ["install", "--preset", "recommended"], message);
  }
});

test("a file or skill link the project had, identical to the kit's, is never rewritten or removed", () => {
  const dir = fixture("preexisting-identical");
  const LINK = ".claude/skills/ai-memory";
  const TARGET = "../../.agents/skills/ai-memory";
  const mine = readTxt(FIXTURES, `core/managed/${README}`);
  writeTxt(dir, README, mine);
  mkdirSync(path.join(dir, ".claude/skills"), { recursive: true });
  symlinkSync(TARGET, path.join(dir, LINK));
  const installed = install(dir);

  const kit = copyModules(path.join(box.root, "preexisting-kit"));
  writeTxt(kit, `core/managed/${README}`, "a newer kit readme\n");
  const updated = cli(["update", "--dir", dir], { modules: kit });
  assert.equal(updated.status, 0, updated.out);
  assert.equal(readTxt(dir, README), mine, "update must not rewrite the project's own file");

  const removed = ok(dir, "remove", "claude-code");
  assert.equal(readlinkSync(path.join(dir, LINK)), TARGET, "remove must not unlink the project's own link");
  const doctor = ok(dir, "doctor");
  const gone = ok(dir, "uninstall");
  assert.equal(readTxt(dir, README), mine, "uninstall must not delete the project's own file");
  assert.equal(existsSync(path.join(dir, ".harness")), false);

  assert.ok(installed.stdout.includes(`note: ${README}: already in the project with module core's content`), installed.out);
  assert.ok(installed.stdout.includes(`note: ${LINK}: already in the project as module claude-code's`), installed.out);
  assert.ok(updated.stdout.includes(`note: ${README}: yours, kept — module core's copy differs`), updated.out);
  assert.ok(removed.stdout.includes(`kept (yours, was there before the kit): ${LINK}`), removed.out);
  assert.ok(doctor.stdout.includes(`WARN  kept-yours: ${README} — was in the project before the kit`), doctor.out);
  assert.ok(gone.stdout.includes(`kept (yours, was there before the kit): ${README}`), gone.out);
});

test("symlink host file refuses install with zero mutation", () => {
  const dir = fixture("symlink-host");
  writeTxt(dir, "outside.md", "outside\n");
  symlinkSync(path.join(dir, "outside.md"), path.join(dir, "AGENTS.md"));
  refuses(dir, ["install", "--preset", "recommended"], "symlink");
});

test("symlinked or non-directory parent segments refuse install with zero mutation", () => {
  for (const parent of [".harness", ".claude", "docs"]) {
    const dir = fixture(`symlink-parent-${parent}`);
    const elsewhere = fixture(`elsewhere-${parent}`);
    symlinkSync(elsewhere, path.join(dir, parent));
    refuses(dir, ["install", "--preset", "recommended"], `${parent} is a symlink`);
    assert.equal(snapshot(elsewhere).size, 0, `nothing may be written through ${parent}`);
  }
  const dir = fixture("parent-is-file");
  writeTxt(dir, "docs", "a file\n");
  refuses(dir, ["install", "--preset", "recommended"], "parent docs is not a directory");
});

test("forged or foreign manifests are refused by every command", () => {
  const base = fixture("forged-base");
  install(base);
  const cases = [
    ["escape", (m) => m.files.push({ path: "../evil.txt", tier: "managed", module: "core", sha256: "0".repeat(64) }), "bad path"],
    ["git-dir", (m) => (m.files[0].path = ".git/config"), "bad path"],
    ["bad-sha", (m) => (m.files[0].sha256 = "zz"), "bad sha256"],
    ["bad-link", (m) => (m.links[0].target = "../../outside"), "bad target"],
    ["unknown-op", (m) => (m.merges[0].op = "delete"), "unknown op"],
    ["schema-1", (m) => (m.schemaVersion = 1), "harness-kit 0.1.x first"],
    ["newer-schema", (m) => (m.schemaVersion = 99), "newer harness-kit"],
  ];
  for (const [name, mutate, message] of cases) {
    const dir = fixture(`forged-${name}`);
    cpSync(base, dir, { recursive: true, verbatimSymlinks: true });
    const manifest = readJson(dir, ".harness/manifest.json");
    mutate(manifest);
    writeTxt(dir, ".harness/manifest.json", JSON.stringify(manifest));
    for (const args of [["doctor"], ["update"], ["uninstall"], ["install", "--preset", "minimal"]]) {
      const res = refuses(dir, args, message);
      assert.ok(res.out.includes("manifest invalid"), `${name}: ${res.out}`);
    }
  }
});

test("malformed markers (duplicate, orphan, reversed, nested, id-less) refuse with zero mutation", () => {
  const dir = fixture("markers-malformed");
  install(dir);
  const original = readTxt(dir, "AGENTS.md");
  const variants = [
    original.replace(END, `${END}\n${BEGIN}`),
    original.replace(`${BEGIN}\n`, ""),
    `${END}\nmid\n${BEGIN}\n`,
    original.replace(END, `<!-- harness-kit:begin other -->\n${END}`),
    `<!-- harness-kit:begin -->\nv1\n<!-- harness-kit:end -->\n${original}`,
  ];
  for (const content of variants) {
    writeTxt(dir, "AGENTS.md", content);
    for (const command of ["doctor", "update", "uninstall"]) refuses(dir, [command], "invalid marker structure");
  }
});

// ---------------------------------------------------------------------------
// byte-exact host restoration across the lifecycle

test("host bytes survive install/uninstall and a kit upgrade", () => {
  const variants = [
    ["empty-host", null],
    ["whitespace-host", "  \n\t\n"],
    ["crlf-host", "A\r\nB  \r\n\r\n"],
    ["bom-host", "﻿A\n\nB"],
  ];
  for (const [name, original] of variants) {
    const dir = fixture(`bytes-${name}`);
    if (original !== null) writeTxt(dir, "AGENTS.md", original);
    install(dir);
    ok(dir, "doctor");
    ok(dir, "uninstall");
    if (original === null) assert.equal(existsSync(path.join(dir, "AGENTS.md")), false, `${name}: kit host left`);
    else assert.equal(readTxt(dir, "AGENTS.md"), original, `${name}: AGENTS.md bytes differ`);
  }

  // Upgrade through a temporary COPY of the package with changed module content;
  // it also exercises the default modules/ directory next to src/.
  const dir = fixture("bytes-upgrade");
  writeTxt(dir, "AGENTS.md", "Upgraded project\n");
  install(dir);

  const pkg = fixture("pkg-next");
  cpSync(path.join(PKG_ROOT, "src"), path.join(pkg, "src"), { recursive: true });
  cpSync(FIXTURES, path.join(pkg, "modules"), { recursive: true });
  writeTxt(pkg, "package.json", JSON.stringify({ ...readJson(PKG_ROOT, "package.json"), version: "9.9.9" }));
  writeTxt(pkg, "modules/core/blocks/AGENTS.md", "Upgraded block line.\n");
  writeTxt(pkg, `modules/core/managed/${README}`, "Upgraded managed file.\n");
  const next = (...args) => cli([...args, "--dir", dir], { modules: null, bin: path.join(pkg, "src", path.basename(CLI)) });

  const up = next("update");
  assert.equal(up.status, 0, up.out);
  assert.ok(readTxt(dir, "AGENTS.md").includes("Upgraded block line."), "block not upgraded");
  assert.equal(readTxt(dir, README), "Upgraded managed file.\n");
  assert.equal(readJson(dir, ".harness/manifest.json").kitVersion, "9.9.9");
  assert.equal(next("uninstall").status, 0);
  assert.equal(readTxt(dir, "AGENTS.md"), "Upgraded project\n", "bytes must be exact after upgrade+uninstall");
});

// ---------------------------------------------------------------------------
// fail-closed I/O

test("unreadable managed file fails closed (exit 1, zero mutation)", { skip: process.getuid?.() === 0 }, () => {
  const dir = fixture("eacces");
  install(dir);
  const target = path.join(dir, README);
  const before = snapshot(dir);
  chmodSync(target, 0o000);
  let res;
  try {
    res = run(dir, "update");
  } finally {
    chmodSync(target, 0o644); // restore before snapshotting
  }
  assert.equal(res.status, 1, res.out);
  assert.ok(res.out.includes("cannot read (EACCES)"), res.out);
  assertUnchanged(dir, before);
});

// ---------------------------------------------------------------------------
// usage errors

test("usage errors exit 2; --version reports the package version", () => {
  const dir = fixture("usage");
  for (const args of [["bogus"], ["init", "--nope"], ["add"], ["remove"], ["update", "extra"]]) {
    refuses(dir, args, "Usage:", 2);
  }
  assert.equal(cli(["init", "--dir"]).status, 2);
  assert.equal(run(dir).status, 2);
  // spawned without a terminal and without a selection
  const res = refuses(dir, ["install"], "no terminal for the interactive picker", 2);
  for (const flag of ["--preset", "--modules", "--config"]) assert.ok(res.stderr.includes(flag), res.stderr);
  assert.equal(ok(dir, "--version").stdout, `harness-kit v${VERSION}\n`);
});
