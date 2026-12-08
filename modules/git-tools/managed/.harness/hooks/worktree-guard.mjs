#!/usr/bin/env node
// PreToolUse hook for file edits: a session in a linked worktree may not write
// into another worktree of the same repository, the main checkout included.
// Exit 2 blocks; unreadable input or no git fails open.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

// realpath of the deepest existing parent, so new files and symlinks compare.
function real(path) {
  const missing = [];
  let head = path;
  while (!existsSync(head) && dirname(head) !== head) {
    missing.unshift(basename(head));
    head = dirname(head);
  }
  return join(realpathSync(head), ...missing);
}

function owner(path, roots) {
  return roots
    .filter((root) => path === root || path.startsWith(root + sep))
    .sort((a, b) => b.length - a.length)[0];
}

function targets(input = {}) {
  const patch = [input.command, input.input, input.patch].flat().filter((part) => typeof part === "string").join("\n");
  const patched = [...patch.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)];
  const named = [input.file_path, input.notebook_path, input.path].filter((part) => typeof part === "string");
  return [...named, ...patched.map((match) => match[1].trim())];
}

try {
  const payload = JSON.parse(readFileSync(0, "utf8"));
  const cwd = real(resolve(payload.cwd || "."));
  const options = { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] };
  const roots = execFileSync("git", ["worktree", "list", "--porcelain"], options)
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => real(line.slice("worktree ".length)));
  const here = owner(cwd, roots);
  for (const target of here && here !== roots[0] ? targets(payload.tool_input) : []) {
    const there = owner(real(resolve(cwd, target)), roots);
    if (there && there !== here) {
      process.stderr.write(`worktree-guard: blocked: ${target} is in ${there}, but this session works in ${here}.\n`);
      process.exitCode = 2;
      break;
    }
  }
} catch {
  process.exitCode = 0;
}
