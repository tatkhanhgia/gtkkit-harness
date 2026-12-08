#!/usr/bin/env node
// Checks the agent harness for drift. Run from the repository root.
//   E1  harness skill entries are relative links into .agents/skills
//   E2  skill front matter has a matching name and a description
//   E3  inline relative links in docs/ai-memory/*.md resolve
//   E4  TECH_DEBT.md entries are complete
//   W1  a project memory file has no recent last_verified date
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";

const SKILLS = ".agents/skills";
const MEMORY = "docs/ai-memory";
const STALE_DAYS = 90;
const DEBT_FIELDS = ["Status", "Noted", "Area", "Source", "Problem", "Constraints to preserve", "Preferred direction"];

const root = process.cwd();
let errors = 0;
let warnings = 0;

function report(code, file, line, message) {
  if (code.startsWith("E")) errors++;
  else warnings++;
  console.log(`${file}:${line} ${code} ${message}`);
}

const list = (dir) => (existsSync(join(root, dir)) ? readdirSync(join(root, dir)).sort() : []);
const readLines = (file) => readFileSync(join(root, file), "utf8").split(/\r?\n/);

// Blanks fenced code so templates and examples are not checked.
function prose(lines) {
  let fence = "";
  return lines.map((line) => {
    const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (!fence) {
      if (!marker) return line;
      fence = marker;
    } else if (marker?.startsWith(fence)) {
      fence = "";
    }
    return "";
  });
}

function frontMatter(lines) {
  const fields = {};
  if (lines[0]?.trim() !== "---") return fields;
  for (let i = 1; i < lines.length && lines[i].trim() !== "---"; i++) {
    const match = lines[i].match(/^([\w-]+):\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim().replace(/^(["'])(.*)\1$/, "$2");
    // A block or multi-line value keeps its text on the indented lines below.
    if (/^([>|][+-]?)?$/.test(value)) value = /^\s+\S/.test(lines[i + 1] ?? "") ? lines[i + 1].trim() : "";
    fields[match[1]] = { value, line: i + 1 };
  }
  return fields;
}

function checkSkillLinks(dir) {
  for (const name of list(dir)) {
    if (name.startsWith(".")) continue;
    const path = `${dir}/${name}`;
    if (!lstatSync(join(root, path)).isSymbolicLink()) {
      report("E1", path, 1, `must be a symlink to ${SKILLS}/${name}`);
      continue;
    }
    const target = readlinkSync(join(root, path));
    const expected = join(root, SKILLS, name);
    if (isAbsolute(target) || resolve(root, dirname(path), target) !== expected) {
      report("E1", path, 1, `must be a relative link to ${SKILLS}/${name}, found "${target}"`);
    } else if (!existsSync(join(expected, "SKILL.md"))) {
      report("E1", path, 1, `${SKILLS}/${name}/SKILL.md is missing`);
    }
  }
}

function checkSkills() {
  for (const name of list(SKILLS)) {
    const file = `${SKILLS}/${name}/SKILL.md`;
    if (!existsSync(join(root, file))) continue;
    const fields = frontMatter(readLines(file));
    if (fields.name?.value !== name) report("E2", file, fields.name?.line ?? 1, `front matter name must be "${name}"`);
    if (!fields.description?.value) report("E2", file, fields.description?.line ?? 1, "front matter needs a description");
  }
}

function checkLinks(file, lines) {
  prose(lines).forEach((line, index) => {
    for (const [, raw] of line.replace(/`[^`]*`/g, "").matchAll(/\]\(\s*(<[^>]*>|[^)\s]+)/g)) {
      const target = raw.replace(/^<|>$/g, "");
      if (/^([a-z][a-z0-9+.-]*:|[#/])/i.test(target)) continue;
      let path = target.split(/[?#]/)[0];
      try {
        path = decodeURIComponent(path);
      } catch {
        // A literal % is part of the file name.
      }
      if (!existsSync(resolve(root, dirname(file), path))) report("E3", file, index + 1, `broken link: ${target}`);
    }
  });
}

function checkDebtEntry(file, entry) {
  const value = (name) => entry.fields.get(name) ?? "";
  for (const name of DEBT_FIELDS) {
    if (!value(name)) report("E4", file, entry.line, `${entry.id} is missing "${name}"`);
  }
  const status = value("Status");
  if (status && status !== "open" && status !== "closed") {
    report("E4", file, entry.line, `${entry.id} Status must be open or closed`);
  }
  if (status === "closed" && !value("Closed-by")) report("E4", file, entry.line, `${entry.id} is closed without Closed-by`);
}

function checkDebt(file, lines) {
  let entry = null;
  let field = "";
  const close = () => {
    if (entry) checkDebtEntry(file, entry);
    entry = null;
  };
  prose(lines).forEach((line, index) => {
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const isDebt = /^TD-/i.test(heading[2]);
      if (!isDebt && heading[1].length > 3) return;
      close();
      if (!isDebt) return;
      const id = heading[2].match(/^(TD-\d+): \S/)?.[1];
      if (heading[1] !== "###" || !id) report("E4", file, index + 1, 'entry heading must be "### TD-<n>: title"');
      else entry = { id, line: index + 1, fields: new Map() };
      field = "";
      return;
    }
    if (!entry) return;
    const item = line.match(/^[-*]\s+\**([A-Za-z][\w -]*?)\**:\**\s*(.*)$/);
    if (item) {
      field = item[1];
      entry.fields.set(field, item[2].trim());
    } else if (field && /^\s+\S/.test(line) && !entry.fields.get(field)) {
      entry.fields.set(field, line.trim());
    }
  });
  close();
}

function managedPaths() {
  try {
    const manifest = JSON.parse(readFileSync(join(root, ".harness/manifest.json"), "utf8"));
    return new Set(manifest.files.filter((f) => f.tier === "managed").map((f) => f.path));
  } catch {
    return new Set();
  }
}

function checkFreshness(file, lines) {
  const verified = frontMatter(lines).last_verified;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(verified?.value) ? Date.parse(verified.value) : NaN;
  if (Number.isNaN(date)) {
    report("W1", file, verified?.line ?? 1, "last_verified is not set to a YYYY-MM-DD date");
    return;
  }
  const age = Math.floor((Date.now() - date) / 86_400_000);
  if (age > STALE_DAYS) report("W1", file, verified.line, `last verified ${age} days ago (limit ${STALE_DAYS})`);
}

for (const dir of [".claude/skills", ".codex/skills"]) checkSkillLinks(dir);
checkSkills();
const managed = managedPaths();
for (const name of list(MEMORY)) {
  if (!name.endsWith(".md")) continue;
  const file = `${MEMORY}/${name}`;
  const lines = readLines(file);
  checkLinks(file, lines);
  if (name === "TECH_DEBT.md") checkDebt(file, lines);
  if (!managed.has(file)) checkFreshness(file, lines);
}

console.log(`harness-lint: ${errors} error(s), ${warnings} warning(s)`);
process.exitCode = errors ? 1 : 0;
