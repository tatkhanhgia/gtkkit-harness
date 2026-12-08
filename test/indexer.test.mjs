// The gitnexus module's index run, through the real CLI and shipped modules,
// with the fake npx from helpers.mjs standing in for the network.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, symlinkSync } from "node:fs";
import path from "node:path";
import { supportsNode } from "../src/indexer.mjs";
import { cli, readJson, readTxt, sandbox, writeTxt } from "./helpers.mjs";

const box = sandbox("indexer");
after(box.cleanup);

const BUILD = (dir) => ["-y", "gitnexus@1.6.12", "analyze", dir, "--index-only"];
const REMOVE = (dir) => ["-y", "gitnexus@1.6.12", "remove", dir, "--force"];
const SKILL = ".agents/skills/gitnexus/SKILL.md";

// Runs the CLI on `dir` and returns its result plus the argv of each npx call
// and the names of the npm_* variables each call received.
// npx must never start inside the project: there it would honour the
// project's .npmrc and node_modules.
function kit(dir, args, env = {}) {
  const log = path.join(dir, "..", `${path.basename(dir)}.npx.log`);
  const before = existsSync(log) ? readFileSync(log, "utf8") : "";
  const res = cli([...args, "--dir", dir], { modules: null, env: { FAKE_NPX_LOG: log, ...env } });
  const now = existsSync(log) ? readFileSync(log, "utf8") : "";
  const logged = now.slice(before.length).split("\n").filter(Boolean).map((line) => JSON.parse(line));
  for (const { cwd } of logged) {
    assert.ok(path.relative(dir, cwd).startsWith(".."), `npx ran inside the project: ${cwd}`);
  }
  return { ...res, calls: logged.map((c) => c.args), npm: logged.map((c) => c.npm) };
}

function ok(dir, args, env) {
  const res = kit(dir, args, env);
  assert.equal(res.status, 0, `${args.join(" ")}: ${res.out}`);
  return res;
}

test("install builds the index with the pinned index-only command; update rebuilds; remove deletes it", () => {
  const dir = box.fixture("lifecycle");
  mkdirSync(path.join(dir, ".git"));

  const dry = ok(dir, ["install", "--modules", "gitnexus", "--dry-run"]);
  assert.deepEqual(dry.calls, []);
  assert.ok(dry.out.includes(`npx ${BUILD(dir).join(" ")}`), dry.out);
  assert.match(dry.out, /third-party.*PolyForm Noncommercial 1\.0\.0/);

  const first = ok(dir, ["install", "--modules", "gitnexus"]);
  assert.deepEqual(first.calls, [BUILD(dir)]);
  assert.deepEqual(readJson(dir, ".harness/manifest.json").indexes, [{ tool: "gitnexus", module: "gitnexus" }]);
  assert.match(ok(dir, ["doctor"]).out, /ok {4}GitNexus index built \(\.gitnexus\)/);

  assert.deepEqual(ok(dir, ["install", "--modules", "gitnexus"]).calls, [], "a built index is not rebuilt by install");
  assert.deepEqual(ok(dir, ["update"]).calls, [BUILD(dir)]);

  const removed = ok(dir, ["remove", "gitnexus"]);
  assert.deepEqual(removed.calls, [REMOVE(dir)]);
  assert.equal(readJson(dir, ".harness/manifest.json").indexes, undefined);

  assert.deepEqual(ok(dir, ["add", "gitnexus"]).calls, [BUILD(dir)]);
  assert.deepEqual(ok(dir, ["uninstall"]).calls, [REMOVE(dir)]);
  assert.equal(existsSync(path.join(dir, ".gitnexus")), false);
});

test("run by `npx --package=<kit> harness-kit`, the index commands get none of that npx's own variables", () => {
  const dir = box.fixture("nested");
  mkdirSync(path.join(dir, ".git"));
  // What `npx --yes --package=<kit tarball> harness-kit ...` hands the kit (npm 11).
  // Passed on, npm_config_package alone makes the real npx exit 127 with
  // "gitnexus@1.6.12: command not found".
  const outer = {
    npm_config_package: "/elsewhere/harness-kit-2.0.0.tgz",
    npm_config_call: "harness-kit install",
    npm_config_local_prefix: dir,
    npm_command: "exec",
    npm_lifecycle_event: "npx",
    npm_lifecycle_script: "harness-kit",
    npm_package_name: "harness-kit",
    npm_execpath: "/usr/local/lib/node_modules/npm/bin/npm-cli.js",
    npm_node_execpath: "/usr/local/bin/node",
  };
  const env = { ...outer, npm_config_registry: "https://registry.example.invalid/" };

  const install = ok(dir, ["install", "--modules", "gitnexus"], env);
  const uninstall = ok(dir, ["uninstall"], env);
  assert.deepEqual(install.calls, [BUILD(dir)]);
  assert.deepEqual(uninstall.calls, [REMOVE(dir)]);
  for (const received of [...install.npm, ...uninstall.npm]) {
    assert.deepEqual(Object.keys(outer).filter((key) => received.includes(key)), []);
    assert.ok(received.includes("npm_config_registry"), "the user's own npm settings pass through");
  }
});

test("a kit-built index replaced by a symlink is not removed through the link", () => {
  const dir = box.fixture("swapped");
  mkdirSync(path.join(dir, ".git"));
  ok(dir, ["install", "--modules", "gitnexus"]);
  const elsewhere = path.join(dir, "..", "swapped-elsewhere");
  renameSync(path.join(dir, ".gitnexus"), elsewhere);
  symlinkSync(elsewhere, path.join(dir, ".gitnexus"));

  const removed = ok(dir, ["remove", "gitnexus"]);
  assert.deepEqual(removed.calls, []);
  assert.match(removed.out, /\.gitnexus: not a directory, so not the index the kit built; kept/);
  assert.ok(lstatSync(path.join(dir, ".gitnexus")).isSymbolicLink());
  assert.ok(existsSync(path.join(elsewhere, "gitnexus.json")));
});

test("an index that was there before the kit is kept: never rebuilt, never removed", () => {
  const dir = box.fixture("yours");
  mkdirSync(path.join(dir, ".git"));
  writeTxt(dir, ".gitnexus/gitnexus.json", "mine\n");

  const install = ok(dir, ["install", "--modules", "gitnexus"]);
  assert.deepEqual(install.calls, []);
  assert.match(install.out, /\.gitnexus: your GitNexus index, kept/);
  assert.deepEqual(ok(dir, ["update"]).calls, []);
  assert.match(ok(dir, ["doctor"]).out, /kept-yours: \.gitnexus/);

  const uninstall = ok(dir, ["uninstall"]);
  assert.deepEqual(uninstall.calls, []);
  assert.match(uninstall.out, /kept \(yours, was there before the kit\): \.gitnexus/);
  assert.equal(readTxt(dir, ".gitnexus/gitnexus.json"), "mine\n");
});

test("a failed index run keeps the installed files, exits 1 with the way out, and update builds it later; a failed remove says what is left", () => {
  const dir = box.fixture("failed"); // no .git: GitNexus must be told to index a plain folder
  const plain = [...BUILD(dir), "--skip-git"];

  const failed = kit(dir, ["install", "--modules", "gitnexus"], { FAKE_NPX_FAIL: "1" });
  assert.equal(failed.status, 1, failed.out);
  assert.deepEqual(failed.calls, [plain]);
  assert.match(failed.out, /! FAILED {2}build gitnexus index: .*run update again/);
  assert.ok(existsSync(path.join(dir, SKILL)), "the files stay installed");
  assert.match(ok(dir, ["doctor"]).out, /WARN {2}index-missing: \.gitnexus/);

  assert.deepEqual(ok(dir, ["update"]).calls, [plain]);
  assert.match(ok(dir, ["doctor"]).out, /GitNexus index built/);

  const notRemoved = kit(dir, ["remove", "gitnexus"], { FAKE_NPX_FAIL: "1" });
  assert.equal(notRemoved.status, 1, notRemoved.out);
  assert.match(notRemoved.out, /! FAILED {2}remove gitnexus index: .*delete the index directory yourself/);
  assert.ok(existsSync(path.join(dir, ".gitnexus/gitnexus.json")));
});

test("the Node check follows the engines range of the pinned GitNexus (^22.18.0 || >=24.11.0)", () => {
  const cases = {
    "20.19.0": false, "22.17.9": false, "v22.18.0": true, "23.11.0": false,
    "24.10.9": false, "24.11.0": true, "25.0.0": true,
  };
  for (const [version, expected] of Object.entries(cases)) assert.equal(supportsNode(version), expected, version);
});
