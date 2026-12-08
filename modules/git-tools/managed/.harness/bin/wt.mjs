#!/usr/bin/env node
// Task worktrees for parallel work.
//   node .harness/bin/wt.mjs create <name> [base]
//   node .harness/bin/wt.mjs list
//   node .harness/bin/wt.mjs clean <name> [--force]
// Worktrees go to ../<repo>_worktrees, or HARNESS_WORKTREE_DIR (relative paths
// start at the main checkout). clean keeps the branch; ignored files in the
// worktree are deleted with it.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const USAGE = "usage: wt.mjs create <name> [base] | list | clean <name> [--force]";

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function worktrees() {
  return git(["worktree", "list", "--porcelain"]).split(/\n\n+/).map((block) => {
    const field = (name) => block.split("\n").find((line) => line.startsWith(`${name} `))?.slice(name.length + 1);
    return { path: field("worktree"), branch: field("branch")?.replace(/^refs\/heads\//, "") };
  });
}

function create(name, base) {
  const [main] = worktrees();
  git(["check-ref-format", "--branch", name]);
  const root = resolve(main.path, process.env.HARNESS_WORKTREE_DIR || join("..", `${basename(main.path)}_worktrees`));
  const path = join(root, name.replaceAll("/", "-"));
  const exists = git(["branch", "--list", name]) !== "";
  if (exists && base) throw new Error(`branch ${name} already exists; leave out the base`);
  git(exists ? ["worktree", "add", path, name] : ["worktree", "add", "--no-track", "-b", name, path, base || "HEAD"]);
  console.log(path);
  if (existsSync(join(path, ".husky"))) console.error("wt: run `npm install` there to enable the git hooks");
}

function clean(name, force) {
  const found = worktrees().slice(1).find((tree) => tree.branch === name || basename(tree.path) === name);
  if (!found) throw new Error(`no task worktree for ${name}`);
  if (!force && git(["status", "--porcelain", "--untracked-files=normal"], found.path)) {
    throw new Error(`${found.path} has uncommitted or untracked files; commit them, or pass --force to discard them`);
  }
  git(["worktree", "remove", ...(force ? ["--force"] : []), found.path]);
  console.log(`removed ${found.path}; branch ${found.branch ?? "(detached)"} is kept`);
}

const args = process.argv.slice(2);
const [command, name, base] = args.filter((arg) => arg !== "--force");
try {
  if (command === "create" && name) create(name, base);
  else if (command === "list") for (const tree of worktrees()) console.log(`${tree.branch ?? "(detached)"}\t${tree.path}`);
  else if (command === "clean" && name) clean(name, args.includes("--force"));
  else {
    console.error(USAGE);
    process.exitCode = 2;
  }
} catch (error) {
  console.error(`wt: ${error.stderr?.trim() || error.message}`);
  process.exitCode = 1;
}
