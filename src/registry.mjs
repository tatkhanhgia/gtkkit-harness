// Module registry: loads modules/<id>/ per docs/module-format.md, refuses an
// inconsistent module set, and derives the desired state of a selection.

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { MARKER_PREFIX } from "./blocks.mjs";
import { KitError } from "./errors.mjs";
import { ancestors, decodeUtf8, isSafeRel, sha256 } from "./fsafe.mjs";
import { INDEXERS } from "./indexer.mjs";
import { getAt, hashValue, keyHash, pointerSegments } from "./jsonmerge.mjs";
import { GUESSES } from "./suggest.mjs";

export const MANIFEST_REL = ".harness/manifest.json";
// Paths an unfinished run created; exists only while a run is in progress or
// was interrupted (see planner.mjs).
export const JOURNAL_REL = ".harness/journal.json";
// Kit state files: no module may write them.
export const RESERVED = [MANIFEST_REL, JOURNAL_REL];
export const SKILLS_DIR = ".agents/skills";
export const ID_RE = /^[a-z][a-z0-9-]{1,39}$/;
const ENFORCEMENT = ["text-only", "hook", "lint", "ci", "test"];
const MODULE_FIELDS = [
  "id", "title", "description", "enforcement", "enforcementNote",
  "required", "requires", "skillLinkDirs", "jsonMerge", "params", "index", "group",
];
const GROUP_FIELDS = ["id", "title"];
const OP_FIELDS = ["file", "op", "pointer", "key", "value", "createFile", "ifModules", "onConflict"];
const PARAM_FIELDS = ["name", "prompt", "pattern", "default", "suggest"];
const PARAM_NAME_RE = /^[a-zA-Z][a-zA-Z0-9]{0,39}$/;
const PARAM_REF = /\{\{param:([^{}]*)\}\}/g;

export const paramMatches = (spec, value) => new RegExp(`^(?:${spec.pattern})$`).test(value);

export const linkTarget = (linkPath) =>
  path.posix.relative(path.posix.dirname(linkPath), `${SKILLS_DIR}/${path.posix.basename(linkPath)}`);

// RFC 6901 pointer with no numeric or "-" segment.
export const isOpPointer = (p) =>
  typeof p === "string" && p.startsWith("/") && !pointerSegments(p).some((s) => s === "-" || /^\d+$/.test(s));

function fail(message) {
  throw new KitError(`registry: ${message}`);
}

const isStringArray = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");

async function readJson(file, label) {
  let raw;
  try {
    raw = await readFile(file, "utf8");
  } catch (err) {
    fail(`${label}: cannot read (${err.code ?? err.message})`);
  }
  try {
    return JSON.parse(raw);
  } catch {
    fail(`${label}: not valid JSON`);
  }
}

// Every file under dir as Map(posix relative path -> bytes). Missing dir = empty.
async function readTree(dir, label, prefix = "", out = new Map()) {
  let entries;
  try {
    entries = await readdir(path.join(dir, prefix), { withFileTypes: true });
  } catch (err) {
    if (err.code === "ENOENT" && prefix === "") return out;
    throw err;
  }
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.name === ".DS_Store") continue;
    if (entry.isDirectory()) await readTree(dir, label, rel, out);
    else if (!entry.isFile()) fail(`${label}/${rel}: only regular files are allowed in a module`);
    else {
      if (!isSafeRel(rel)) fail(`${label}/${rel}: unsafe target path`);
      out.set(rel, await readFile(path.join(dir, rel)));
    }
  }
  return out;
}

function normalizeOp(raw, where) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail(`${where}: expected an object`);
  for (const k of Object.keys(raw)) if (!OP_FIELDS.includes(k)) fail(`${where}: unknown field "${k}"`);
  const { file, op, pointer, key, value, createFile = true, ifModules = [], onConflict = "refuse" } = raw;
  if (!isSafeRel(file) || RESERVED.includes(file)) fail(`${where}: unsafe "file"`);
  if (op !== "set" && op !== "append") fail(`${where}: "op" must be "set" or "append"`);
  if (!isOpPointer(pointer)) fail(`${where}: "pointer" must be an RFC 6901 pointer with no numeric or "-" segment`);
  if (!Object.hasOwn(raw, "value")) fail(`${where}: "value" is required`);
  if (typeof createFile !== "boolean") fail(`${where}: "createFile" must be a boolean`);
  if (!isStringArray(ifModules)) fail(`${where}: "ifModules" must be an array of ids`);
  if (onConflict !== "refuse" && onConflict !== "keep") fail(`${where}: "onConflict" must be "refuse" or "keep"`);
  if (op === "set") {
    if (key !== undefined) fail(`${where}: "key" is only valid for "append"`);
  } else {
    if (onConflict !== "refuse") fail(`${where}: "onConflict" is only valid for "set"`);
    if (typeof key !== "string" || (key !== "" && !key.startsWith("/"))) fail(`${where}: "append" needs "key"`);
    if (!getAt(value, key).found) fail(`${where}: "key" ${key} does not resolve inside "value"`);
  }
  return {
    file,
    op,
    pointer,
    key: op === "append" ? key : null,
    keySha256: op === "append" ? keyHash(value, key) : null,
    value,
    valueSha256: hashValue(value),
    createFile,
    ifModules,
    onConflict,
  };
}

function normalizeParam(raw, where) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail(`${where}: expected an object`);
  for (const k of Object.keys(raw)) if (!PARAM_FIELDS.includes(k)) fail(`${where}: unknown field "${k}"`);
  const { name, prompt, pattern } = raw;
  if (typeof name !== "string" || !PARAM_NAME_RE.test(name)) fail(`${where}: "name" must match ${PARAM_NAME_RE}`);
  if (typeof prompt !== "string" || prompt === "" || /[\r\n]/.test(prompt)) fail(`${where}: "prompt" must be one line`);
  if (typeof pattern !== "string" || !pattern.startsWith("^") || !pattern.endsWith("$")) {
    fail(`${where}: "pattern" must be anchored with ^ and $`);
  }
  try {
    new RegExp(pattern);
  } catch {
    fail(`${where}: "pattern" is not a valid regular expression`);
  }
  if (Object.hasOwn(raw, "default") && (typeof raw.default !== "string" || !paramMatches(raw, raw.default))) {
    fail(`${where}: "default" must be a string that matches "pattern"`);
  }
  if (Object.hasOwn(raw, "suggest") && !Object.hasOwn(GUESSES, raw.suggest)) {
    fail(`${where}: "suggest" must be one of ${Object.keys(GUESSES).join(", ")}`);
  }
  return { name, prompt, pattern, default: raw.default, suggest: raw.suggest };
}

function loadParams(raw, seeded, id) {
  if (!Array.isArray(raw)) fail(`${id}/module.json: "params" must be an array`);
  const params = raw.map((p, i) => normalizeParam(p, `${id}/module.json: params[${i}]`));
  const names = new Set(params.map((p) => p.name));
  if (names.size !== params.length) fail(`${id}/module.json: duplicate param name`);
  for (const [file, bytes] of seeded) {
    if (!bytes.includes("{{param:")) continue;
    const text = decodeUtf8(bytes, `registry: ${id}/seeded/${file}`);
    for (const [ref, name] of text.matchAll(PARAM_REF)) {
      if (!names.has(name)) fail(`${id}/seeded/${file}: unknown ${ref}`);
    }
  }
  return params;
}

async function loadModule(modulesDir, id) {
  const dir = path.join(modulesDir, id);
  const meta = await readJson(path.join(dir, "module.json"), `${id}/module.json`);
  const where = `${id}/module.json`;
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) fail(`${where}: expected an object`);
  for (const k of Object.keys(meta)) if (!MODULE_FIELDS.includes(k)) fail(`${where}: unknown field "${k}"`);
  if (!ID_RE.test(id) || meta.id !== id) fail(`${where}: "id" must match ${ID_RE} and equal the directory name`);
  for (const k of ["title", "description", "enforcementNote"]) {
    if (typeof meta[k] !== "string" || meta[k] === "") fail(`${where}: "${k}" must be a non-empty string`);
  }
  const { enforcement, required = false, requires = [], skillLinkDirs = [], jsonMerge = [] } = meta;
  if (!isStringArray(enforcement) || enforcement.length === 0 || !enforcement.every((e) => ENFORCEMENT.includes(e))) {
    fail(`${where}: "enforcement" must be a non-empty array of ${ENFORCEMENT.join("|")}`);
  }
  if (enforcement.includes("text-only") && enforcement.length > 1) fail(`${where}: "text-only" cannot be combined`);
  if (typeof required !== "boolean") fail(`${where}: "required" must be a boolean`);
  if (!isStringArray(requires)) fail(`${where}: "requires" must be an array of ids`);
  if (!isStringArray(skillLinkDirs) || !skillLinkDirs.every(isSafeRel)) fail(`${where}: unsafe "skillLinkDirs"`);
  if (!Array.isArray(jsonMerge)) fail(`${where}: "jsonMerge" must be an array`);
  if (meta.index !== undefined && !Object.hasOwn(INDEXERS, meta.index)) {
    fail(`${where}: "index" must be one of ${Object.keys(INDEXERS).join(", ")}`);
  }
  if (meta.group !== undefined && (required || typeof meta.group !== "string")) {
    fail(`${where}: "group" must be a group id, and only on an optional module`);
  }

  const managed = await readTree(path.join(dir, "managed"), `${id}/managed`);
  const blocks = new Map();
  for (const [host, bytes] of await readTree(path.join(dir, "blocks"), `${id}/blocks`)) {
    const body = decodeUtf8(bytes, `registry: ${id}/blocks/${host}`).trim();
    if (MARKER_PREFIX.test(body)) fail(`${id}/blocks/${host}: must not contain harness-kit markers`);
    blocks.set(host, body);
  }
  const skillPrefix = `${SKILLS_DIR}/`;
  const skills = [...managed.keys()]
    .filter((p) => p.startsWith(skillPrefix) && p.slice(skillPrefix.length).split("/").slice(1).join("/") === "SKILL.md")
    .map((p) => p.slice(skillPrefix.length).split("/")[0]);

  const seeded = await readTree(path.join(dir, "seeded"), `${id}/seeded`);

  return {
    id,
    title: meta.title,
    description: meta.description,
    enforcement,
    enforcementNote: meta.enforcementNote,
    required,
    requires,
    skillLinkDirs,
    jsonMerge: jsonMerge.map((op, i) => normalizeOp(op, `${where}: jsonMerge[${i}]`)),
    managed,
    seeded,
    params: loadParams(meta.params === undefined ? [] : meta.params, seeded, id),
    index: meta.index ?? null,
    group: meta.group ?? null,
    blocks,
    skills,
  };
}

function checkRequires(modules) {
  const done = new Set();
  const visit = (id, trail) => {
    if (trail.includes(id)) fail(`cyclic "requires": ${[...trail, id].join(" -> ")}`);
    if (done.has(id)) return;
    for (const dep of modules.get(id).requires) {
      if (!modules.has(dep)) fail(`${id}: requires unknown module "${dep}"`);
      visit(dep, [...trail, id]);
    }
    done.add(id);
  };
  for (const id of modules.keys()) visit(id, []);
}

// Cross-module rules: one owner per target path, skill, link dir and merge identity.
function checkOwnership(modules) {
  const claim = (map, key, owner, what) => {
    if (map.has(key)) fail(`duplicate ${what}: ${key} (${map.get(key)} and ${owner})`);
    map.set(key, owner);
  };
  const files = new Map();
  const skills = new Map();
  const linkDirs = new Map();
  const identities = new Map();
  const indexes = new Map();
  for (const m of modules.values()) {
    if (m.index) claim(indexes, m.index, m.id, "index");
    for (const p of [...m.managed.keys(), ...m.seeded.keys()]) {
      if (RESERVED.includes(p)) fail(`${m.id}: ${p} is reserved`);
      claim(files, p, m.id, "target path");
    }
    for (const s of m.skills) claim(skills, s, m.id, "skill");
    for (const d of m.skillLinkDirs) {
      if (d === SKILLS_DIR || d.startsWith(`${SKILLS_DIR}/`)) fail(`${m.id}: skillLinkDirs cannot be ${d}`);
      claim(linkDirs, d, m.id, "target path");
    }
    for (const op of m.jsonMerge) {
      for (const dep of op.ifModules) if (!modules.has(dep)) fail(`${m.id}: ifModules names unknown module "${dep}"`);
      const key = `${op.file} ${op.op} ${op.pointer}${op.op === "append" ? ` ${op.keySha256}` : ""}`;
      claim(identities, key, m.id, "merge identity");
    }
  }
  const blockHosts = new Set([...modules.values()].flatMap((m) => [...m.blocks.keys()]));
  const mergeFiles = new Set([...modules.values()].flatMap((m) => m.jsonMerge.map((op) => op.file)));
  const targets = [...files.keys(), ...blockHosts, ...mergeFiles];
  const seen = new Set();
  for (const p of targets) {
    if (seen.has(p) || RESERVED.includes(p)) fail(`duplicate target path: ${p} (file, block host and merge file must differ)`);
    seen.add(p);
  }
  const indexDirs = [...indexes.keys()].map((tool) => INDEXERS[tool].dir);
  for (const p of [...targets, ...linkDirs.keys()]) {
    const dir = indexDirs.find((d) => p === d || p.startsWith(`${d}/`));
    if (dir) fail(`${p} is inside ${dir}, which the index tool writes`);
  }
  for (const p of targets) {
    for (const parent of ancestors(p)) {
      if (seen.has(parent)) fail(`duplicate target path: ${parent} is both a file and a directory`);
    }
    for (const dir of linkDirs.keys()) {
      if (p === dir || p.startsWith(`${dir}/`)) fail(`duplicate target path: ${p} is inside skill link dir ${dir}`);
    }
  }
}

export async function loadRegistry(modulesDir) {
  let entries;
  try {
    entries = await readdir(modulesDir, { withFileTypes: true });
  } catch (err) {
    fail(`cannot read modules directory ${modulesDir} (${err.code ?? err.message})`);
  }
  const loaded = [];
  for (const entry of entries) {
    if (entry.isDirectory() && !entry.name.startsWith(".")) loaded.push(await loadModule(modulesDir, entry.name));
  }
  if (loaded.length === 0) fail(`no modules found in ${modulesDir}`);
  // Required modules first, then by id: the order of every listing and manifest.
  loaded.sort((a, b) => Number(b.required) - Number(a.required) || (a.id < b.id ? -1 : 1));
  const modules = new Map(loaded.map((m) => [m.id, m]));
  checkRequires(modules);
  checkOwnership(modules);

  let presets = {};
  if (entries.some((e) => e.name === "presets.json")) {
    presets = await readJson(path.join(modulesDir, "presets.json"), "presets.json");
    if (!presets || typeof presets !== "object") fail("presets.json: expected an object");
    for (const [name, ids] of Object.entries(presets)) {
      if (!isStringArray(ids) || !ids.every((id) => modules.has(id))) fail(`preset "${name}" names unknown modules`);
    }
  }
  const groups = await loadGroups(modulesDir, entries, modules);
  return { modules, presets, groups };
}

// modules/groups.json: [{"id", "title"}] in display order. Each optional module
// names its group; one without a group is listed under OTHER, after the rest.
export const OTHER = "Other modules";

async function loadGroups(modulesDir, entries, modules) {
  let declared = [];
  if (entries.some((e) => e.name === "groups.json")) {
    declared = await readJson(path.join(modulesDir, "groups.json"), "groups.json");
    if (!Array.isArray(declared)) fail("groups.json: expected an array");
    const ids = new Set();
    for (const [i, g] of declared.entries()) {
      const where = `groups.json: [${i}]`;
      if (!g || typeof g !== "object" || Array.isArray(g)) fail(`${where}: expected an object`);
      for (const k of Object.keys(g)) if (!GROUP_FIELDS.includes(k)) fail(`${where}: unknown field "${k}"`);
      if (typeof g.id !== "string" || !ID_RE.test(g.id) || ids.has(g.id)) fail(`${where}: "id" must be a unique id`);
      if (typeof g.title !== "string" || g.title === "" || g.title === OTHER) fail(`${where}: bad "title"`);
      ids.add(g.id);
    }
  }
  const optional = [...modules.values()].filter((m) => !m.required);
  for (const m of optional) {
    if (m.group !== null && !declared.some((g) => g.id === m.group)) fail(`${m.id}: unknown group "${m.group}"`);
  }
  const groups = declared.map((g) => ({ title: g.title, ids: optional.filter((m) => m.group === g.id).map((m) => m.id) }));
  groups.push({ title: OTHER, ids: optional.filter((m) => m.group === null).map((m) => m.id) });
  return groups.filter((g) => g.ids.length > 0);
}

function substitute(content, values) {
  if (!content.includes("{{param:")) return content;
  const fill = (ref, name) => (Object.hasOwn(values, name) ? values[name] : ref);
  return Buffer.from(content.toString("utf8").replace(PARAM_REF, fill));
}

// The selected modules to leave out so that `id` is not installed: `id` and
// every selected module that needs it. null for a required module.
function leaveOutFor(registry, ids, id) {
  if (registry.modules.get(id).required) return null;
  // "requires" has no cycles: the registry refuses them.
  const needs = (other) => registry.modules.get(other).requires.some((dep) => dep === id || needs(dep));
  return ids.filter((other) => other === id || needs(other));
}

// What the target must hold when exactly `ids` are installed ([] = nothing,
// which needs no registry). `params` ({module: {name: value}}) fills seeded files.
// Managed files, links and merge ops carry `leaveOut` for refusal messages.
export function desiredState(registry, ids, params = {}) {
  const state = {
    ids, params, managed: new Map(), seeded: new Map(), blocks: new Map(), links: new Map(), ops: [], indexes: [],
  };
  const selected = ids.map((id) => registry.modules.get(id));
  const skills = selected.flatMap((m) => m.skills).sort();
  for (const m of selected) {
    const leaveOut = leaveOutFor(registry, ids, m.id);
    for (const [p, content] of m.managed) state.managed.set(p, { module: m.id, leaveOut, content, sha: sha256(content) });
    for (const [p, template] of m.seeded) {
      const content = substitute(template, params[m.id] ?? {});
      state.seeded.set(p, { module: m.id, content, sha: sha256(content) });
    }
    for (const [host, body] of m.blocks) {
      if (!state.blocks.has(host)) state.blocks.set(host, []);
      state.blocks.get(host).push({ module: m.id, body, sha: sha256(body) });
    }
    for (const dir of m.skillLinkDirs) {
      for (const name of skills) {
        const link = `${dir}/${name}`;
        state.links.set(link, { module: m.id, leaveOut, target: linkTarget(link) });
      }
    }
    for (const op of m.jsonMerge) {
      if (op.ifModules.every((dep) => ids.includes(dep))) state.ops.push({ ...op, module: m.id, leaveOut });
    }
    if (m.index) state.indexes.push({ tool: m.index, module: m.id });
  }
  return state;
}
