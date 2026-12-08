// JSON merge for files the user may own. Ownership rules: docs/module-format.md
// "JSON merge". Everything here is in memory; the planner decides what to write.

import { KitError } from "./errors.mjs";
import { decodeUtf8, sha256 } from "./fsafe.mjs";
import { splice } from "./jsonsplice.mjs";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// UTF-8 byte order equals code point order.
const byCodePoint = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));

export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isObject(value)) {
    const keys = Object.keys(value).sort(byCodePoint);
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export const hashValue = (value) => sha256(canonical(value));

export const pointerSegments = (pointer) =>
  pointer === "" ? [] : pointer.slice(1).split("/").map((s) => s.replaceAll("~1", "/").replaceAll("~0", "~"));

const toPointer = (segs) => segs.map((s) => `/${s.replaceAll("~", "~0").replaceAll("/", "~1")}`).join("");

export function getAt(root, pointer) {
  let cur = root;
  for (const seg of pointerSegments(pointer)) {
    const isIndex = Array.isArray(cur) && /^(0|[1-9]\d*)$/.test(seg);
    if (!(isIndex || isObject(cur)) || !Object.hasOwn(cur, seg)) return { found: false };
    cur = cur[seg];
  }
  return { found: true, value: cur };
}

export function keyHash(element, keyPointer) {
  const r = getAt(element, keyPointer);
  return r.found ? hashValue(r.value) : null;
}

// JSON.parse keeps the last of two equal keys silently; find them in the
// already-validated text.
function duplicateKey(text) {
  const tokens = text.match(/"(?:[^"\\]|\\.)*"|[{}[\]:]/g) ?? [];
  const stack = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === "{") stack.push(new Set());
    else if (t === "[") stack.push(null);
    else if (t === "}" || t === "]") stack.pop();
    else if (t !== ":" && tokens[i + 1] === ":") {
      const key = JSON.parse(t);
      if (stack.at(-1).has(key)) return key;
      stack.at(-1).add(key);
    }
  }
  return null;
}

export function parseStrict(buffer, file) {
  const text = decodeUtf8(buffer, file);
  if (text.startsWith("﻿")) throw new KitError(`${file}: has a byte-order mark — remove it first`);
  let doc;
  try {
    doc = JSON.parse(text);
  } catch (err) {
    throw new KitError(`${file}: not valid JSON (comments are not supported) — ${err.message}`);
  }
  const dup = duplicateKey(text);
  if (dup !== null) throw new KitError(`${file}: duplicate object key ${JSON.stringify(dup)}`);
  if (!isObject(doc)) throw new KitError(`${file}: root is not a JSON object`);
  return { doc, text };
}

function holds(text, doc) {
  try {
    return canonical(JSON.parse(text)) === canonical(doc) && duplicateKey(text) === null;
  } catch {
    return false;
  }
}

// Keeps the formatting of `text` around what changed. Should that ever produce
// a wrong document, re-serialize everything with the indent, line ending and
// final newline found in `text`.
export function serialize(doc, text, file) {
  if (text !== null) {
    const spliced = splice(text, doc);
    if (holds(spliced, doc)) return spliced;
  }
  const indent = text?.match(/^[ \t]+(?=\S)/m)?.[0] ?? "  ";
  let out = JSON.stringify(doc, null, indent);
  if (text === null || text.endsWith("\n")) out += "\n";
  if (text?.includes("\r\n")) out = out.replaceAll("\n", "\r\n");
  if (!holds(out, doc)) throw new KitError(`${file}: rewrite would not round-trip — no changes made`);
  return out;
}

// "ok" | "missing" | "changed" (the user's now) | "drift" (append: kit element
// edited under the same key)
export function recordState(doc, record) {
  const at = getAt(doc, record.pointer);
  if (record.op === "set") {
    if (!at.found) return "missing";
    return hashValue(at.value) === record.valueSha256 ? "ok" : "changed";
  }
  if (!Array.isArray(at.value)) return "missing";
  if (at.value.some((el) => hashValue(el) === record.valueSha256)) return "ok";
  if (!at.value.some((el) => keyHash(el, record.key) === record.keySha256)) return "missing";
  return record.preexisting ? "changed" : "drift";
}

// "package.json › devDependencies › @commitlint/cli": the keys as people read
// them, without RFC 6901 escapes.
export const describeEntry = (file, entry) =>
  `${[file, ...pointerSegments(entry.pointer)].join(" › ")}` +
  `${entry.op === "append" && entry.key ? ` [element key ${entry.key}]` : ""}`;

// The tail of a refusal's next step: deselecting the modules that cause it.
export const orLeaveOut = (ids) => (ids?.length ? `, or leave out ${ids.join(", ")}` : "");

// A JSON value for a message, cut short when long.
const show = (value) => {
  const text = JSON.stringify(value);
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
};

const identity = (x) => (x.op === "set" ? `set ${x.pointer}` : `append ${x.pointer} ${x.keySha256}`);

function checkContainers(doc, op, file) {
  const segs = pointerSegments(op.pointer);
  let cur = doc;
  for (let i = 0; i < segs.length; i++) {
    if (!Object.hasOwn(cur, segs[i])) return;
    cur = cur[segs[i]];
    const last = i === segs.length - 1;
    if (last ? op.op === "append" && !Array.isArray(cur) : !isObject(cur)) {
      throw new KitError(`${file} ${op.pointer}: pointer crosses a non-container`);
    }
  }
}

// Parent object of the pointer's last segment, creating missing containers.
function ensureParents(doc, pointer, created) {
  const segs = pointerSegments(pointer);
  let cur = doc;
  for (let i = 0; i < segs.length - 1; i++) {
    if (!Object.hasOwn(cur, segs[i])) {
      cur[segs[i]] = {};
      created.add(toPointer(segs.slice(0, i + 1)));
    }
    cur = cur[segs[i]];
  }
  return [cur, segs.at(-1)];
}

function removeElement(doc, pointer, valueSha256) {
  const arr = getAt(doc, pointer).value;
  const i = Array.isArray(arr) ? arr.findIndex((el) => hashValue(el) === valueSha256) : -1;
  if (i !== -1) arr.splice(i, 1);
}

function applyOp(doc, op, record, created, file, notices) {
  checkContainers(doc, op, file);
  const base = {
    file,
    module: op.module,
    op: op.op,
    pointer: op.pointer,
    key: op.key,
    keySha256: op.keySha256,
    valueSha256: op.valueSha256,
    released: false,
  };
  const at = getAt(doc, op.pointer);
  if (op.op === "set") {
    const current = at.found ? hashValue(at.value) : null;
    if (current === op.valueSha256) return { ...base, preexisting: record ? record.preexisting : true };
    const upgradable = record && !record.preexisting && current === record.valueSha256;
    if (!at.found || upgradable) {
      const [parent, key] = ensureParents(doc, op.pointer, created);
      parent[key] = structuredClone(op.value);
      return { ...base, preexisting: false };
    }
    if (record) return { ...record, module: op.module, released: true };
    const where = describeEntry(file, op);
    if (op.onConflict === "keep") {
      // The user's value stays and stays theirs: never changed, never removed.
      notices.push(`kept ${where} = ${show(at.value)} (module ${op.module} suggests ${show(op.value)})`);
      return { ...base, preexisting: true, released: true };
    }
    throw new KitError(
      `${where} is ${show(at.value)}, module ${op.module} needs ${show(op.value)} — ` +
        `the kit never changes a value you set: change it yourself${orLeaveOut(op.leaveOut)}`,
    );
  }

  const arr = at.value ?? [];
  if (arr.some((el) => hashValue(el) === op.valueSha256)) {
    // A kit upgrade whose new element is already there still drops the old one.
    if (record && !record.preexisting && record.valueSha256 !== op.valueSha256) {
      removeElement(doc, op.pointer, record.valueSha256);
    }
    return { ...base, preexisting: record ? record.preexisting : true };
  }
  const sameKey = arr.filter((el) => keyHash(el, op.key) === op.keySha256);
  const upgradable =
    record && !record.preexisting && sameKey.length === 1 && hashValue(sameKey[0]) === record.valueSha256;
  if (sameKey.length > 0 && !upgradable) {
    // The element was the user's before the kit saw it, so it stays theirs.
    if (record?.preexisting) return { ...record, module: op.module, released: true };
    if (record) throw new KitError(`merge-drift: ${describeEntry(file, op)} — element edited locally; restore it first`);
    throw new KitError(
      `${describeEntry(file, op)} already has an entry with the same key, module ${op.module} adds ` +
        `${show(op.value)} — the kit never changes an entry you wrote: change or remove yours${orLeaveOut(op.leaveOut)}`,
    );
  }
  if (upgradable) removeElement(doc, op.pointer, record.valueSha256);
  const [parent, key] = ensureParents(doc, op.pointer, created);
  if (!Object.hasOwn(parent, key)) {
    parent[key] = [];
    created.add(op.pointer);
  }
  parent[key].push(structuredClone(op.value));
  return { ...base, preexisting: false };
}

// Reconcile one document (mutated in place) from `records` to `ops`: stale
// records are removed first, then current ops are applied. Collects refusals,
// and notices for values the user keeps.
export function mergeDocument(file, doc, records, ops, createdPointers) {
  const refusals = [];
  const notices = [];
  const next = [];
  const created = new Set(createdPointers);
  const wanted = new Set(ops.map(identity));

  for (const record of records.filter((r) => !wanted.has(identity(r)))) {
    // Nothing of the kit's to take back: the record is dropped, the file is not touched.
    if (record.released || record.preexisting) continue;
    const state = recordState(doc, record);
    if (state === "drift") {
      refusals.push(`merge-drift: ${describeEntry(file, record)} — element edited locally; restore it first`);
    } else if (state === "ok") {
      if (record.op === "append") removeElement(doc, record.pointer, record.valueSha256);
      else {
        const [parent, key] = ensureParents(doc, record.pointer, created);
        delete parent[key];
      }
    }
  }

  for (const op of ops) {
    const record = records.find((r) => identity(r) === identity(op));
    if (record?.released) {
      next.push({ ...record, module: op.module });
      continue;
    }
    try {
      next.push(applyOp(doc, op, record, created, file, notices));
    } catch (err) {
      if (!(err instanceof KitError)) throw err;
      refusals.push(err.message);
    }
  }

  // Drop containers the kit created once they are empty and unclaimed.
  const kept = [];
  for (const pointer of [...created].sort((a, b) => b.length - a.length)) {
    const at = getAt(doc, pointer);
    if (!at.found) continue;
    const empty = typeof at.value === "object" && at.value !== null && Object.keys(at.value).length === 0;
    const claimed = next.some((r) => r.pointer === pointer || r.pointer.startsWith(`${pointer}/`));
    if (empty && !claimed) {
      const [parent, key] = ensureParents(doc, pointer, created);
      delete parent[key];
    } else kept.push(pointer);
  }
  return { records: next, createdPointers: kept.sort(), refusals, notices };
}
