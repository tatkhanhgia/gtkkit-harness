#!/usr/bin/env node
// Checks the full-line comments that a change ADDS; old comments are left alone.
//   node .harness/scripts/comment-lint.mjs --staged | --base <ref> [--head <ref>]
//     [--strict] [--format github]
// Report-only unless --strict.
import { execFileSync } from "node:child_process";

const SLASH = /\.(?:[cm]?[jt]sx?|java|kts?|scala|go|rs|swift|dart|php|cs|c|h|cc|cpp|hpp)$/;
const HASH = /\.(?:py|rb|sh|bash)$/;

const RULES = {
  EDITOR_FOLD: (text) => /<\/?editor-fold\b|^#?(?:end)?region(?:\s+[A-Z].*)?$/.test(text),
  PLAN_REFERENCE: (text) => /\b(?:phase|milestone|sprint|wave)\s*\d+\b|\bper (?:the )?plan\b|\bas (?:discussed|agreed)\b/i.test(text),
  CHANGE_NARRATION: (text) =>
    /^(?:added|changed|removed|updated|fixed|refactored|replaced|renamed)\b|^(?:new|changed):|\bpreviously\b|\bused to be\b/i.test(text),
  // Not applied to block-comment bodies, where examples are normal.
  COMMENTED_OUT_CODE: (text, marker) =>
    (marker === "//" || marker === "#") &&
    /[;{]$|^\}[;)]?$|^[\w.]+\(.*\)$|^[\w.]+\s*=\s*[\w"'([{]\S*$|^(?:def|class) \w+[(:]|^from [\w.]+ import /.test(text),
};

function comment(file, line) {
  if (SLASH.test(file)) return line.match(/^\s*(\/\/|\/\*+|\*(?!\/))(.*)$/);
  if (HASH.test(file)) return line.match(/^\s*(#)(?!!)(.*)$/);
  return null;
}

function findings(diff) {
  const found = [];
  let file = "";
  let number = 0;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    const hunk = line.match(/^@@ [^+]*\+(\d+)/);
    if (line.startsWith("diff --git ")) inHunk = false;
    else if (hunk) {
      inHunk = true;
      number = Number(hunk[1]);
    } else if (!inHunk && line.startsWith("+++ b/")) file = line.slice(6).replace(/\t$/, "");
    else if (inHunk && line.startsWith("+")) {
      const [, marker, rest] = comment(file, line.slice(1).replace(/\r$/, "")) ?? [];
      const text = rest?.replace(/\*\/\s*$/, "").trim();
      const rule = text && Object.keys(RULES).find((name) => RULES[name](text, marker));
      if (rule) found.push({ file, line: number, rule, text });
      number++;
    }
  }
  return found;
}

const args = process.argv.slice(2);
const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const strict = args.includes("--strict");
const base = value("--base");

if (!base && !args.includes("--staged")) {
  console.error("usage: comment-lint.mjs --staged | --base <ref> [--head <ref>] [--strict] [--format github]");
  process.exitCode = 2;
} else {
  try {
    const diff = execFileSync(
      "git",
      ["-c", "core.quotePath=false", "diff", "-U0", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/",
        "--diff-filter=AMR", base ? `${base}...${value("--head") ?? "HEAD"}` : "--cached"],
      { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] },
    );
    const found = findings(diff);
    for (const { file, line, rule, text } of found) {
      if (value("--format") === "github") console.log(`::warning file=${file},line=${line},title=comment-lint ${rule}::${text}`);
      else console.log(`${file}:${line} ${rule} ${text}`);
    }
    console.log(`comment-lint: ${found.length} finding(s)`);
    if (strict && found.length) process.exitCode = 1;
  } catch (error) {
    console.log(`comment-lint: skipped (${(error.stderr || error.message).split("\n")[0]})`);
    if (strict) process.exitCode = 1;
  }
}
