// The ratchet check of modules/ratchet, run as installed: real git history in a
// temp repository, the shipped script, and its exit code and output.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { cli, writeTxt } from "../helpers.mjs";

const GIT_ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid",
  GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid",
};
const roots = [];
after(() => roots.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const git = (dir, ...args) => execFileSync("git", args, { cwd: dir, env: GIT_ENV, encoding: "utf8" });

function commit(dir, files = {}) {
  for (const [rel, content] of Object.entries(files)) writeTxt(dir, rel, content);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "--allow-empty", "-m", "c");
}

const LIST = "config/allow.txt";
const FROZEN = "baseline/frozen/rule-a";
const registry = (stores) => JSON.stringify({ stores });
const STORES = { list: { path: LIST, debt: "TD-1" }, frozen: { path: "baseline/frozen" } };

// main holds two stores; the test then works on a branch.
function repo() {
  const dir = mkdtempSync(path.join(tmpdir(), "ratchet-"));
  roots.push(dir);
  git(dir, "init", "-q", "-b", "main");
  const res = cli(["install", "--modules", "ratchet", "--dir", dir], { modules: null });
  assert.equal(res.status, 0, res.out);
  commit(dir, { ".harness/ratchet.json": registry(STORES), [LIST]: "one\ntwo\n", [FROZEN]: "v1\n" });
  git(dir, "checkout", "-q", "-b", "work");
  return dir;
}

function ratchet(dir, ...args) {
  const script = path.join(dir, ".harness/ratchet/ratchet.mjs");
  const res = spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env: GIT_ENV });
  return { status: res.status, out: res.stdout + res.stderr };
}

function expect(dir, status, text, args = ["--base", "main"]) {
  const res = ratchet(dir, ...args);
  assert.equal(res.status, status, res.out);
  assert.ok(res.out.includes(text), `expected "${text}" in: ${res.out}`);
  return res.out;
}

test("a new line fails naming file and line; shrinking, reordering and comments pass", () => {
  const dir = repo();
  commit(dir, { [LIST]: "# note\ntwo\n\none\n", [FROZEN]: "" });
  expect(dir, 0, "no baseline grew");

  // main shrinks after the branch point: the branch is compared with the merge base.
  git(dir, "checkout", "-q", "main");
  commit(dir, { [LIST]: "one\n" });
  git(dir, "checkout", "-q", "work");
  expect(dir, 0, "no baseline grew");

  commit(dir, { [LIST]: "one\ntwo\nthree\n", "baseline/frozen/deep/rule-b": "v2\n" });
  const out = expect(dir, 1, `${LIST}:3: new baseline line: three`);
  assert.ok(out.includes("baseline/frozen/deep/rule-b:1: new baseline line: v2"), out);
  assert.ok(out.includes("harness-ratchet-approved"), out);
});

test("only the owner's newest label event turns growth into warnings", () => {
  const dir = repo();
  commit(dir, { [LIST]: "one\ntwo\nthree\n" });
  const events = path.join(dir, ".git", "events.jsonl");
  const event = (name, actor, label = "harness-ratchet-approved") => JSON.stringify({ event: name, actor, label });
  const args = ["--base", "main", "--format", "github", "--label-events", events, "--approver", "Owner"];
  const cases = [
    [[event("labeled", "owner"), event("unlabeled", "owner", "bug")], 0, "::warning file=config/allow.txt,line=3::"],
    [[event("labeled", "someone")], 1, "::error file=config/allow.txt,line=3::"],
    [[event("labeled", "owner"), event("unlabeled", "someone")], 1, "::error "],
    [[event("labeled", "owner", "bug")], 1, "::error "],
    [[], 1, "::error "],
  ];
  for (const [list, status, text] of cases) {
    writeTxt(dir, ".git/events.jsonl", list.map((l) => `${l}\n`).join(""));
    expect(dir, status, text, args);
  }
});

test("approvers come from the base branch, so a pull request cannot approve itself", () => {
  const withList = (approvers) => JSON.stringify({ stores: STORES, approvers });
  const label = (dir, actor) =>
    writeTxt(dir, ".git/events.jsonl", `${JSON.stringify({ event: "labeled", label: "harness-ratchet-approved", actor })}\n`);
  const args = (dir) =>
    ["--base", "main", "--format", "github", "--label-events", path.join(dir, ".git", "events.jsonl"), "--approver", "org"];
  // The list lands on main after the branch point: it exists at the base tip, not at the merge base.
  const onMain = (dir, registryText) => {
    git(dir, "checkout", "-q", "main");
    commit(dir, { ".harness/ratchet.json": registryText });
    git(dir, "checkout", "-q", "work");
  };

  const dir = repo();
  onMain(dir, withList(["Alice", "bob", "x".repeat(39)]));
  commit(dir, { [LIST]: "one\ntwo\nthree\n" });
  // [registry on the branch (undefined = untouched), label actor, exit code, expected output]
  const cases = [
    [undefined, "ALICE", 0, "::warning file=config/allow.txt,line=3::"],
    [undefined, "org", 1, "::error file=config/allow.txt,line=3::"],
    [undefined, "mallory", 1, "::error file=config/allow.txt,line=3::"],
    [withList(["mallory"]), "mallory", 1, '::error file=.harness/ratchet.json::"approvers" changed'],
    [withList(["mallory"]), "bob", 0, '::warning file=.harness/ratchet.json::"approvers" changed'],
    [withList("mallory"), "mallory", 1, '::error file=.harness/ratchet.json::"approvers" changed'],
  ];
  for (const [branchRegistry, actor, status, text] of cases) {
    if (branchRegistry !== undefined) commit(dir, { ".harness/ratchet.json": branchRegistry });
    label(dir, actor);
    expect(dir, status, text, args(dir));
  }

  // A list on main that cannot be used fails closed, owner included, but only when something is gated.
  for (const tip of [withList([]), withList(["dependabot[bot]"]), withList(["x".repeat(40)]), withList("alice"), "{"]) {
    const broken = repo();
    onMain(broken, tip);
    label(broken, "org");
    expect(broken, 0, "no baseline grew", args(broken));
    commit(broken, { [LIST]: "one\ntwo\nthree\n" });
    for (const actor of ["org", "alice"]) {
      label(broken, actor);
      expect(broken, 1, '::error file=.harness/ratchet.json::"approvers" on main ', args(broken));
    }
  }
});

test("growth cannot be hidden by dropping or moving the store, or by a symlink", () => {
  const edit = (files) => (dir) => commit(dir, files);
  const link = (dir) => {
    commit(dir, { "elsewhere/frozen/rule-a": "v1\nv2\n" });
    rmSync(path.join(dir, "baseline"), { recursive: true });
    symlinkSync("elsewhere", path.join(dir, "baseline"));
    commit(dir);
  };
  const { frozen } = STORES;
  const movedTo = registry({ list: { path: "config/new.txt" }, frozen });
  // [change, expected output, exit code once the owner approved]
  const cases = [
    [edit({ ".harness/ratchet.json": registry({}), [LIST]: "one\ntwo\nthree\n" }), ["new baseline line: three"], 0],
    [edit({ ".harness/ratchet.json": movedTo, "config/new.txt": "x\n" }),
      [`store "list" moved from ${LIST} to config/new.txt`, "config/new.txt:1: new baseline line: x"], 0],
    // No line changes: without its entry the file could grow unchecked later.
    [edit({ ".harness/ratchet.json": registry({ frozen }) }), [`.harness/ratchet.json: store "list" removed (was ${LIST})`], 0],
    [link, ["baseline: a store must be regular files"], 1],
  ];
  for (const [change, texts, approvedStatus] of cases) {
    const dir = repo();
    change(dir);
    const out = expect(dir, 1, texts[0]);
    for (const text of texts) assert.ok(out.includes(text), `expected "${text}" in: ${out}`);
    writeTxt(dir, ".git/events.jsonl", '{"event":"labeled","label":"harness-ratchet-approved","actor":"owner"}\n');
    const args = ["--base", "main", "--label-events", path.join(dir, ".git", "events.jsonl"), "--approver", "owner"];
    expect(dir, approvedStatus, texts[0], args);
  }
});

test("no base or no registry passes with a message; an unusable registry exits 2", () => {
  const dir = repo();
  commit(dir, { [LIST]: "one\ntwo\nthree\n" });
  expect(dir, 0, "skipped, nothing checked", []);
  expect(dir, 0, "skipped, nothing checked", ["--base", "0000000000000000000000000000000000000000"]);
  expect(dir, 2, "is not a commit", ["--base", "main", "--head", "nope"]);

  commit(dir, { ".harness/ratchet.json": registry({ list: { path: "../outside" } }) });
  expect(dir, 2, "relative path inside the repository");
  commit(dir, { ".harness/ratchet.json": "{" });
  expect(dir, 2, "not valid JSON");

  const bare = repo();
  git(bare, "rm", "-q", ".harness/ratchet.json");
  commit(bare);
  git(bare, "branch", "-f", "main", "HEAD");
  commit(bare, { [LIST]: "one\ntwo\nthree\n" });
  expect(bare, 0, "0 store(s)");
});
