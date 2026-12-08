// Shared test support: spawn the real CLI against fixture modules and observe
// the target directory on disk. Each test file gets its own sandbox because
// node --test runs files concurrently.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const CLI = path.join(PKG_ROOT, "src", "cli.mjs");
export const FIXTURES = path.join(PKG_ROOT, "test", "fixtures", "modules");
export const VERSION = JSON.parse(readFileSync(path.join(PKG_ROOT, "package.json"), "utf8")).version;
export const ALL = "claude-code,drift-lint";

export function sandbox(label) {
  const root = path.join(PKG_ROOT, ".tmp-test", label);
  return {
    root,
    fixture(name) {
      const dir = path.join(root, name);
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      return dir;
    },
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

// Found first on PATH, so no test runs the real npx (see fixtures/fake-npx/npx).
export const FAKE_NPX = path.join(PKG_ROOT, "test", "fixtures", "fake-npx");

// modules: null runs the CLI with its default modules directory.
// searchPath: the CLI's whole PATH.
export function cli(args, { modules = FIXTURES, bin = CLI, env: extra = {}, searchPath } = {}) {
  const env = {
    ...process.env,
    ...extra,
    HARNESS_KIT_MODULES_DIR: modules ?? "",
    PATH: searchPath ?? `${FAKE_NPX}${path.delimiter}${process.env.PATH}`,
  };
  const res = spawnSync(process.execPath, [bin, ...args], { encoding: "utf8", env });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr, out: res.stdout + res.stderr };
}

export const run = (dir, ...args) => cli([...args, "--dir", dir]);

export function ok(dir, ...args) {
  const res = run(dir, ...args);
  assert.equal(res.status, 0, `${args.join(" ")}: ${res.out}`);
  return res;
}

export const install = (dir, modules = "claude-code,runtime-hooks") => ok(dir, "install", "--modules", modules);

export const sha = (data) => createHash("sha256").update(data).digest("hex");

// relPath -> "file:<sha>" | "dir" | "symlink:<target>"
export function snapshot(root, base = root, map = new Map()) {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const abs = path.join(root, entry.name);
    const rel = path.relative(base, abs);
    if (entry.isSymbolicLink()) map.set(rel, `symlink:${readlinkSync(abs)}`);
    else if (entry.isDirectory()) {
      map.set(rel, "dir");
      snapshot(abs, base, map);
    } else map.set(rel, `file:${sha(readFileSync(abs))}`);
  }
  return map;
}

export function assertUnchanged(dir, before, msg = "directory must be byte-identical") {
  assert.deepEqual([...snapshot(dir)].sort(), [...before].sort(), msg);
}

// A command that must exit with `status`, mention `text` and write nothing.
export function refuses(dir, args, text, status = 1, opts) {
  const before = snapshot(dir);
  const res = cli([...args, "--dir", dir], opts);
  assert.equal(res.status, status, `${args.join(" ")}: ${res.out}`);
  assert.ok(res.out.includes(text), `${args.join(" ")}: expected "${text}" in: ${res.out}`);
  assertUnchanged(dir, before, `${args.join(" ")} must not mutate`);
  return res;
}

export const readTxt = (root, rel) => readFileSync(path.join(root, rel), "utf8");
export const readJson = (root, rel) => JSON.parse(readTxt(root, rel));

export function writeTxt(root, rel, content) {
  const abs = path.join(root, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content);
}

export function editJson(root, rel, edit) {
  const doc = readJson(root, rel);
  edit(doc);
  writeTxt(root, rel, `${JSON.stringify(doc, null, 2)}\n`);
}

// A private copy of the fixture modules, for tests that change the kit.
export function copyModules(dest) {
  cpSync(FIXTURES, dest, { recursive: true });
  return dest;
}
