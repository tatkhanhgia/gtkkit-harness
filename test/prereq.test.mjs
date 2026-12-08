// What the CLI says when the machine lacks something, through the real CLI and
// shipped modules. A missing program is a note and never refuses the install.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { PKG_ROOT, assertUnchanged, cli, readJson, sandbox, snapshot } from "./helpers.mjs";

const box = sandbox("prereq");
after(box.cleanup);

const SKILL = ".agents/skills/gitnexus/SKILL.md";

const asNode = (version) => ({
  NODE_OPTIONS: `--require "${path.join(PKG_ROOT, "test", "fixtures", "fake-node-version.cjs")}"`,
  FAKE_NODE_VERSION: version,
});

test("the installed command stops below the engines floor with one sentence, and runs at the floor", () => {
  const dir = box.fixture("floor");
  const bin = path.join(PKG_ROOT, readJson(PKG_ROOT, "package.json").bin["harness-kit"]);
  const install = (version) => cli(["install", "--modules", "", "--dir", dir], { bin, modules: null, env: asNode(version) });
  const before = snapshot(dir);

  const old = install("20.11.1");
  assert.equal(old.status, 1, old.out);
  assert.equal(
    old.stderr,
    "harness-kit needs Node 20.12.0 or newer and this is Node 20.11.1: " +
      "install Node 24 LTS (https://nodejs.org), then run the command again.\n",
  );
  assertUnchanged(dir, before);

  const floor = install("20.12.0");
  assert.equal(floor.status, 0, floor.out);
  assert.match(floor.out, /^done: /m);
});

test("outside GitNexus's Node range the plan says so before writing; the install keeps the files and exits 1", () => {
  const dir = box.fixture("range");
  const log = path.join(box.root, "range.npx.log");
  const install = (...extra) =>
    cli(["install", "--modules", "gitnexus", "--dir", dir, ...extra], {
      modules: null,
      env: { ...asNode("24.5.0"), FAKE_NPX_LOG: log },
    });
  const note =
    /note: GitNexus needs Node \^22\.18\.0 \|\| >=24\.11\.0 and this is Node 24\.5\.0, so the files will be installed but the GitNexus index will not be built: install Node 24 LTS \(https:\/\/nodejs\.org\), then run `harness-kit update`\./;
  const before = snapshot(dir);

  const dry = install("--dry-run");
  assert.equal(dry.status, 0, dry.out);
  assert.match(dry.out, note);
  assertUnchanged(dir, before);

  const real = install();
  assert.equal(real.status, 1, real.out);
  assert.match(real.out, new RegExp(`${note.source}[^]*^done: `, "m"), "the note comes before the files are written");
  assert.match(real.out, /! FAILED {2}build gitnexus index: .*this is Node 24\.5\.0; install Node 24 LTS .*run update again/);
  assert.ok(existsSync(path.join(dir, SKILL)), "the files stay installed");
  assert.equal(existsSync(log), false, "npx is not started");
});

test("without git and npx on PATH, each is named with its fix and nothing is refused", () => {
  const dir = box.fixture("bare");
  const empty = path.join(box.root, "empty-path");
  mkdirSync(empty, { recursive: true });
  const kit = (args, searchPath) => cli([...args, "--dir", dir], { modules: null, searchPath });
  const git = /note: git is not on PATH, .*`xcode-select --install`.*https:\/\/git-scm\.com\/downloads/;
  const npx = /GitNexus needs npx and it is not on PATH/;

  const core = kit(["install", "--modules", ""], empty);
  assert.equal(core.status, 0, core.out);
  assert.match(core.out, git);
  assert.doesNotMatch(core.out, npx);

  const withIndex = kit(["install", "--modules", "gitnexus"], empty);
  assert.equal(withIndex.status, 1, withIndex.out);
  assert.match(withIndex.out, git);
  assert.match(withIndex.out, /note: GitNexus needs npx and it is not on PATH, so the files will be installed .*ships with npx, then run `harness-kit update`\./);
  assert.match(withIndex.out, /! FAILED {2}build gitnexus index: GitNexus needs npx and it is not on PATH; .*run update again/);
  assert.ok(existsSync(path.join(dir, SKILL)), "the files stay installed");

  const healthy = kit(["update"]);
  assert.equal(healthy.status, 0, healthy.out);
  assert.doesNotMatch(healthy.out, /not on PATH/);

  const removed = kit(["uninstall"], empty);
  assert.equal(removed.status, 1, removed.out);
  assert.match(removed.out, /note: GitNexus needs npx and it is not on PATH, so the index will not be removed: delete \.gitnexus yourself\./);
  assert.match(removed.out, /! FAILED {2}remove gitnexus index: .*delete the index directory yourself/);
  assert.doesNotMatch(removed.out, git, "nothing stays installed that would need git");
});
