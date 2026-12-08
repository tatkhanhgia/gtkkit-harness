#!/usr/bin/env node
// PreToolUse hook for shell tools in Claude Code and Codex: exit 2 with a reason
// on stderr blocks a destructive git command; anything else exits 0.
// It reads command text, so it is a seat belt, not a sandbox: scripts and aliases
// pass. Unreadable input fails open so a broken payload never stops the shell.
import { execFileSync } from "node:child_process";
import { basename, resolve } from "node:path";
import { PREFIXES, SHELLS, parse, readCall } from "./lib/shell.mjs";

const PROTECTED = new Set(["main", "master"]);
const UNDELETABLE = new Set(["main", "master", "dev"]);

// True when `args` has the long option, or the short letter inside a cluster.
// Letters in `valued` take the rest of the cluster as their value.
function has(args, long, short = "", valued = "") {
  return args.some((arg) => {
    if (arg === long) return true;
    if (!short || !/^-[A-Za-z]/.test(arg)) return false;
    for (const letter of arg.slice(1)) {
      if (letter === short) return true;
      if (valued.includes(letter)) return false;
    }
    return false;
  });
}

function currentBranch(cwd) {
  try {
    const options = { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] };
    return execFileSync("git", ["symbolic-ref", "--short", "HEAD"], options).trim();
  } catch {
    return "";
  }
}

function checkPush(args, cwd) {
  if (has(args, "--no-verify")) return "--no-verify skips the pre-push hook";
  if (has(args, "--dry-run", "n", "o")) return null;
  if (
    has(args, "--force", "f", "o") ||
    args.some((a) => a.startsWith("--force-with-lease") || a === "--mirror" || /^\+./.test(a))
  ) {
    return "force push can overwrite commits on the remote";
  }
  if (has(args, "--all")) return "push --all updates the default branch directly";
  if (has(args, "--prune")) return "push --prune deletes remote branches that have no local copy";
  const [, ...refspecs] = args.filter((a) => !a.startsWith("-"));
  const deleting = has(args, "--delete", "d", "o");
  for (const refspec of refspecs.filter((r) => deleting || r.startsWith(":"))) {
    const name = refspec.replace(/^:/, "").replace(/^refs\/(heads|tags)\//, "");
    if (UNDELETABLE.has(name)) return `deleting the remote ${name} branch`;
    if (/^v\d+\.\d+\.\d+([-+].*)?$/.test(name)) return `deleting the published tag ${name}`;
  }
  if (!refspecs.length && has(args, "--tags")) return null;
  for (const refspec of refspecs.length ? refspecs : ["HEAD"]) {
    let target = refspec.split(":").pop().replace(/^refs\/heads\//, "");
    if (target === "HEAD") target = currentBranch(cwd);
    if (PROTECTED.has(target)) return `direct push to ${target}; use a branch and a pull request`;
  }
  return null;
}

function checkGit(words, cwd) {
  let i = 0;
  let dir = cwd;
  for (; i < words.length && words[i].startsWith("-"); i++) {
    if (words[i] === "-C") dir = resolve(dir, words[++i] ?? ".");
    else if (words[i] === "-c") {
      if (/^commit\.gpgsign=(false|0|no|off)$/i.test(words[++i] ?? "")) return "commit.gpgsign=false bypasses signing";
    } else if (["--git-dir", "--work-tree", "--namespace"].includes(words[i])) i++;
  }
  const sub = words[i];
  // A commit message is never read as a flag.
  const isMessage = (_, n, all) => ["commit", "merge", "tag"].includes(sub) && /^(-[A-Za-z]*m|--message)$/.test(all[n - 1]);
  const args = words.slice(i + 1).filter((word, n, all) => !isMessage(word, n, all));
  if (["commit", "merge", "rebase", "am", "cherry-pick", "revert", "pull", "tag"].includes(sub)) {
    if (has(args, "--no-gpg-sign")) return "--no-gpg-sign bypasses signing";
    if (has(args, "--no-verify", sub === "commit" ? "n" : "", "mFCctSu")) {
      return "--no-verify skips the repository hooks; fix the failing hook instead";
    }
  }
  if (sub === "push") return checkPush(args, dir);
  if (sub === "pull" && !has(args, "--ff-only") && ["--no-ff", "--no-rebase", "--rebase=false"].some((a) => args.includes(a))) {
    return "this pull creates a merge commit; use --rebase or --ff-only";
  }
  if (sub === "reset" && has(args, "--hard")) return "reset --hard discards uncommitted work";
  if (sub === "clean" && has(args, "--force", "f", "e") && !has(args, "--dry-run", "n", "e")) {
    return "clean -f deletes untracked files for good";
  }
  const wholeTree = args.some((a) => a === "." || a === "./" || a === ":/");
  if (sub === "checkout" && wholeTree) return "checkout of the whole tree discards uncommitted changes";
  const unstageOnly = has(args, "--staged", "S") && !has(args, "--worktree", "W");
  if (sub === "restore" && wholeTree && !unstageOnly) return "restore of the whole tree discards uncommitted changes";
  if (sub === "branch") {
    const forced = has(args, "-D", "D") || (has(args, "--delete", "d") && has(args, "--force", "f"));
    const name = forced && args.find((a) => UNDELETABLE.has(a));
    if (name) return `force-deleting the ${name} branch`;
  }
  return null;
}

function check(commands, cwd) {
  let dir = cwd;
  for (const words of commands) {
    let i = 0;
    while (i < words.length && (PREFIXES.has(words[i]) || /^(\w+=|\d+[smhd]?$)/.test(words[i]))) i++;
    const program = basename(words[i] ?? "");
    const args = words.slice(i + 1);
    let reason = null;
    if (program === "cd" && args[0]) dir = resolve(dir, args[0]);
    else if (program === "git") reason = checkGit(args, dir);
    else if (SHELLS.has(program)) {
      const flag = args.findIndex((a) => /^-[a-z]*c$/.test(a));
      if (flag >= 0 && args[flag + 1]) reason = check(parse(args[flag + 1]), dir);
    }
    if (reason) return reason;
  }
  return null;
}

try {
  const { commands, cwd } = readCall();
  const reason = check(commands, cwd);
  if (reason) {
    process.stderr.write(`git-guard: blocked: ${reason}. If the user explicitly asked for this, ask them to run it.\n`);
    process.exitCode = 2;
  }
} catch {
  process.exitCode = 0;
}
