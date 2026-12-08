// The gitnexus module's index run, through the real CLI and shipped modules,
// with the fake npx from helpers.mjs standing in for the network.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { supportsNode } from "../src/indexer.mjs";
import { cli, readJson, readTxt, sandbox, writeTxt } from "./helpers.mjs";

const box = sandbox("indexer");
after(box.cleanup);

const BUILD = ["-y", "gitnexus@1.6.12", "analyze", ".", "--index-only"];
const REMOVE = ["-y", "gitnexus@1.6.12", "remove", ".", "--force"];
const SKILL = ".agents/skills/gitnexus/SKILL.md";

// Runs the CLI on `dir` and returns its result plus the npx calls it made.
function kit(dir, args, env = {}) {
  const log = path.join(dir, "..", `${path.basename(dir)}.npx.log`);
  const before = existsSync(log) ? readFileSync(log, "utf8") : "";
  const res = cli([...args, "--dir", dir], { modules: null, env: { FAKE_NPX_LOG: log, ...env } });
  const now = existsSync(log) ? readFileSync(log, "utf8") : "";
  const calls = now.slice(before.length).split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return { ...res, calls };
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
  assert.ok(dry.out.includes(`npx ${BUILD.join(" ")}`), dry.out);
  assert.match(dry.out, /third-party.*PolyForm Noncommercial 1\.0\.0/);

  const first = ok(dir, ["install", "--modules", "gitnexus"]);
  assert.deepEqual(first.calls, [{ cwd: dir, args: BUILD }]);
  assert.deepEqual(readJson(dir, ".harness/manifest.json").indexes, [{ tool: "gitnexus", module: "gitnexus" }]);
  assert.match(ok(dir, ["doctor"]).out, /ok {4}GitNexus index built \(\.gitnexus\)/);

  assert.deepEqual(ok(dir, ["install", "--modules", "gitnexus"]).calls, [], "a built index is not rebuilt by install");
  assert.deepEqual(ok(dir, ["update"]).calls, [{ cwd: dir, args: BUILD }]);

  const removed = ok(dir, ["remove", "gitnexus"]);
  assert.deepEqual(removed.calls, [{ cwd: dir, args: REMOVE }]);
  assert.equal(readJson(dir, ".harness/manifest.json").indexes, undefined);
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

test("a failed index run keeps the installed files, exits 1 with the way out, and update builds it later", () => {
  const dir = box.fixture("failed"); // no .git: GitNexus must be told to index a plain folder
  const plain = [...BUILD, "--skip-git"];

  const failed = kit(dir, ["install", "--modules", "gitnexus"], { FAKE_NPX_FAIL: "1" });
  assert.equal(failed.status, 1, failed.out);
  assert.deepEqual(failed.calls, [{ cwd: dir, args: plain }]);
  assert.match(failed.out, /! FAILED {2}build gitnexus index: .*run update again/);
  assert.ok(existsSync(path.join(dir, SKILL)), "the files stay installed");
  assert.match(ok(dir, ["doctor"]).out, /WARN {2}index-missing: \.gitnexus/);

  assert.deepEqual(ok(dir, ["update"]).calls, [{ cwd: dir, args: plain }]);
  assert.match(ok(dir, ["doctor"]).out, /GitNexus index built/);
});

test("the Node check follows the engines range of the pinned GitNexus (^22.18.0 || >=24.11.0)", () => {
  const cases = {
    "20.19.0": false, "22.17.9": false, "v22.18.0": true, "23.11.0": false,
    "24.10.9": false, "24.11.0": true, "25.0.0": true,
  };
  for (const [version, expected] of Object.entries(cases)) assert.equal(supportsNode(version), expected, version);
});
