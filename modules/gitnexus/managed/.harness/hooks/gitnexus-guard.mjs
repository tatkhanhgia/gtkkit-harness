#!/usr/bin/env node
// PreToolUse hook for shell tools: a plain `gitnexus analyze` rewrites AGENTS.md,
// CLAUDE.md and installs skills, so only the index-only forms pass.
import { basename } from "node:path";
import { PREFIXES, SHELLS, parse, readCall } from "./lib/shell.mjs";

const RUNNERS = new Set(["npx", "npm", "pnpm", "yarn", "bun", "bunx", "dlx", "exec", "x"]);
const GITNEXUS = /^(?:.*\/)?gitnexus(?:@\S+)?$/;

function leavesFilesAlone(args) {
  const has = (flag) => args.includes(flag);
  if (has("--help") || has("-h") || has("--index-only") || has("--watch")) return true;
  return has("--skip-agents-md") && has("--skip-skills") && !has("--skills");
}

function rewrites(commands) {
  return commands.some((words) => {
    let i = 0;
    while (i < words.length && (PREFIXES.has(words[i]) || RUNNERS.has(words[i]) || /^(\w+=|-|\d+[smhd]?$)/.test(words[i]))) i++;
    const rest = words.slice(i + 1);
    if (SHELLS.has(basename(words[i] ?? ""))) {
      const flag = rest.findIndex((arg) => /^-[a-z]*c$/.test(arg));
      return flag >= 0 && rewrites(parse(rest[flag + 1] ?? ""));
    }
    if (!GITNEXUS.test(words[i] ?? "")) return false;
    // `npx -p gitnexus gitnexus analyze` names the package before the command.
    while (rest.length && (rest[0].startsWith("-") || GITNEXUS.test(rest[0]))) rest.shift();
    return rest[0] === "analyze" && !leavesFilesAlone(rest);
  });
}

try {
  if (rewrites(readCall().commands)) {
    process.stderr.write(
      "gitnexus-guard: blocked: this analyze rewrites agent instructions and skills. Add --index-only.\n",
    );
    process.exitCode = 2;
  }
} catch {
  process.exitCode = 0;
}
