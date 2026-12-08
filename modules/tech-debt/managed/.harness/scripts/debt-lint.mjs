#!/usr/bin/env node
// Checks the debt register against the ratchet registry. Run from the repository root.
//   D1  a ratchet store with content names an open TECH_DEBT.md entry
//   D2  a closed entry names the pull request number in Closed-by
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const REGISTER = "docs/ai-memory/TECH_DEBT.md";
const REGISTRY = ".harness/ratchet.json";

let errors = 0;
function report(code, where, message) {
  errors++;
  console.log(`${where} ${code} ${message}`);
}

// id -> { line, Status, "Closed-by" }. Fenced code (the entry template) is skipped.
function entries() {
  const found = new Map();
  if (!existsSync(REGISTER)) return found;
  let entry = null;
  let field = "";
  let fence = "";
  readFileSync(REGISTER, "utf8").split(/\r?\n/).forEach((line, index) => {
    const marker = line.match(/^\s*(`{3,}|~{3,})/)?.[1];
    if (fence) {
      if (marker?.startsWith(fence)) fence = "";
      return;
    }
    if (marker) {
      fence = marker;
      return;
    }
    const heading = line.match(/^#{1,3}\s+(.*)$/);
    if (heading) {
      const id = line.match(/^###\s+(TD-\d+):/)?.[1];
      entry = id ? { line: index + 1 } : null;
      if (id) found.set(id, entry);
      field = "";
      return;
    }
    if (!entry) return;
    const item = line.match(/^[-*]\s+\**([A-Za-z][\w -]*?)\**:\**\s*(.*)$/);
    if (item) {
      field = item[1];
      entry[field] = item[2].trim();
    } else if (field && !entry[field] && /^\s+\S/.test(line)) {
      entry[field] = line.trim();
    }
  });
  return found;
}

// Lines of content in a store: a file, or every regular file under a directory.
function contentLines(path) {
  if (!existsSync(path)) return 0;
  const files = statSync(path).isDirectory()
    ? readdirSync(path, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile())
        .map((f) => join(f.parentPath ?? f.path, f.name))
    : [path];
  return files
    .flatMap((file) => readFileSync(file, "utf8").split(/\r?\n/))
    .filter((line) => line.trim() && !line.startsWith("#")).length;
}

const register = entries();

for (const [id, entry] of register) {
  if (entry.Status === "closed" && !/#\d+\b/.test(entry["Closed-by"] ?? "")) {
    report("D2", `${REGISTER}:${entry.line}`, `${id} is closed; Closed-by must name the pull request, such as #42`);
  }
}

if (existsSync(REGISTRY)) {
  let stores = {};
  try {
    stores = JSON.parse(readFileSync(REGISTRY, "utf8")).stores ?? {};
  } catch (error) {
    report("D1", REGISTRY, `not readable JSON: ${error.message}`);
  }
  for (const [name, store] of Object.entries(stores)) {
    if (typeof store?.path !== "string") {
      report("D1", REGISTRY, `store "${name}" has no "path"`);
      continue;
    }
    const count = contentLines(store.path);
    if (!count) continue;
    const what = `store "${name}" has ${count} line(s) in ${store.path}`;
    const entry = register.get(store.debt);
    if (!store.debt) report("D1", REGISTRY, `${what} and no "debt" entry`);
    else if (!entry) report("D1", REGISTRY, `${what}; ${store.debt} is not in ${REGISTER}`);
    else if (entry.Status !== "open") report("D1", REGISTRY, `${what}; ${store.debt} is not open`);
  }
}

console.log(`debt-lint: ${errors} error(s)`);
process.exitCode = errors ? 1 : 0;
