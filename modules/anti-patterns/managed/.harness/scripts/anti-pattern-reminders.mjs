#!/usr/bin/env node
// Advisory: lists ledger entries whose paths match the changed files. Always exits 0.
//   node .harness/scripts/anti-pattern-reminders.mjs [--base <ref>] [--format github]
// Without --base it looks at uncommitted and untracked files.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";

const LEDGER = "docs/ai-memory/anti-patterns.yaml";

function parse(text) {
  const entries = [];
  let entry = null;
  let inPaths = false;
  const scalar = (raw) => {
    const quoted = raw.match(/^\s*(["'])(.*)\1/);
    return quoted ? quoted[2] : raw.replace(/\s+#.*$/, "").trim();
  };
  for (const line of text.split(/\r?\n/)) {
    const id = line.match(/^ {2}- id:(.*)$/);
    const field = line.match(/^ {4}([\w-]+):(.*)$/);
    const item = line.match(/^ {6}- (.*)$/);
    if (id) {
      entry = { id: scalar(id[1]), paths: [] };
      entries.push(entry);
      inPaths = false;
    } else if (entry && field) {
      inPaths = field[1] === "paths";
      if (!inPaths) entry[field[1]] = scalar(field[2]);
    } else if (entry && inPaths && item) {
      entry.paths.push(scalar(item[1]));
    }
  }
  return entries;
}

function matcher(glob) {
  const source = glob.replace(/\*\*\/|\*\*|\*|\?|[.+^${}()|[\]\\]/g, (token) => {
    if (token === "**/") return "(?:.*/)?";
    if (token === "**") return ".*";
    if (token === "*") return "[^/]*";
    if (token === "?") return "[^/]";
    return `\\${token}`;
  });
  return new RegExp(`^${source}$`);
}

function git(...args) {
  const out = execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return out.split("\0").filter(Boolean);
}

function changedFiles(base) {
  const diff = ["diff", "--name-only", "-z", "--diff-filter=AMR", "--relative"];
  if (base) return git(...diff, `${base}...HEAD`);
  return [...git(...diff, "HEAD"), ...git("ls-files", "--others", "--exclude-standard", "-z")];
}

function main() {
  const args = process.argv.slice(2);
  const value = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const github = value("--format") === "github";
  const files = changedFiles(value("--base"));
  const hits = [];
  for (const entry of parse(readFileSync(LEDGER, "utf8"))) {
    if (entry.status === "gated") continue;
    const patterns = entry.paths.map(matcher);
    const matched = files.filter((file) => patterns.some((pattern) => pattern.test(file)));
    if (matched.length) hits.push({ ...entry, matched });
  }
  for (const hit of hits) {
    const message = `${hit.id}: ${hit.title ?? ""}`;
    if (github) console.log(`::notice file=${hit.matched[0]},title=anti-pattern::${message}`);
    else console.log(`${message}\n  ${hit.matched.join("\n  ")}`);
  }
  console.log(`anti-patterns: ${hits.length} reminder(s) for ${files.length} changed file(s)`);
  if (github && hits.length && process.env.GITHUB_STEP_SUMMARY) {
    const rows = hits.map((hit) => `- \`${hit.id}\` ${hit.title ?? ""} (${hit.matched.length} file(s))`);
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Anti-pattern reminders\n\n${rows.join("\n")}\n`);
  }
}

try {
  main();
} catch (error) {
  console.log(`anti-patterns: skipped (${error.message.split("\n")[0]})`);
}
