// .harness/manifest.json, schema 2. The file lives in the repository and drives
// deletions, so every path and field is validated before use.

import { SEPARATORS } from "./blocks.mjs";
import { KitError } from "./errors.mjs";
import { INDEXERS } from "./indexer.mjs";
import { isSafeRel, kindOf, readBytes } from "./fsafe.mjs";
import { ID_RE, MANIFEST_REL, RESERVED, isOpPointer, linkTarget } from "./registry.mjs";

export const SCHEMA_VERSION = 2;
const HEX64 = /^[0-9a-f]{64}$/;

function validate(m) {
  const fail = (msg) => {
    throw new KitError(`manifest invalid: ${msg}`);
  };
  if (!m || typeof m !== "object" || Array.isArray(m)) fail("expected a JSON object");
  if (m.schemaVersion === 1) {
    fail("schema 1 was written by harness-kit 0.1.x — run `uninstall` with harness-kit 0.1.x first");
  }
  if (typeof m.schemaVersion === "number" && m.schemaVersion > SCHEMA_VERSION) {
    fail(`schemaVersion ${m.schemaVersion} was written by a newer harness-kit`);
  }
  if (m.schemaVersion !== SCHEMA_VERSION) fail(`schemaVersion must be ${SCHEMA_VERSION}`);
  if (typeof m.kitVersion !== "string" || typeof m.installedAt !== "string") fail("kitVersion/installedAt missing");

  const text = (v) => typeof v === "string" && v.length > 0;
  const hex = (v) => typeof v === "string" && HEX64.test(v);
  const bool = (v) => typeof v === "boolean";
  const each = (field, idOf, check) => {
    if (!Array.isArray(m[field])) fail(`${field}[] missing`);
    const seen = new Set();
    for (const e of m[field]) {
      if (!e || typeof e !== "object") fail(`${field}[] entry must be an object`);
      check(e, `${field}[] ${JSON.stringify(idOf(e))}`);
      const id = JSON.stringify(idOf(e));
      if (seen.has(id)) fail(`${field}[] duplicate entry: ${id}`);
      seen.add(id);
    }
  };
  const need = (ok, where, what) => {
    if (!ok) fail(`${where}: bad ${what}`);
  };
  const target = (p, where) => need(isSafeRel(p) && !RESERVED.includes(p), where, "path");
  // Optional additive flag: the file or link was in the project before the kit
  // wrote it; the kit never rewrites or removes it.
  const yours = (e, at) => need(e.preexisting === undefined || e.preexisting === true, at, "preexisting");

  each("modules", (e) => e.id, (e, at) => {
    need(text(e.id) && ID_RE.test(e.id), at, "id");
    const { params } = e;
    const strings = params && !Array.isArray(params) && Object.values(params).every((v) => typeof v === "string");
    need(typeof params === "object" && strings, at, "params");
  });
  each("files", (e) => e.path, (e, at) => {
    target(e.path, at);
    need(e.tier === "managed" || e.tier === "seeded", at, "tier");
    need(text(e.module), at, "module");
    need(hex(e.sha256), at, "sha256");
    yours(e, at);
    need(e.preexisting === undefined || e.tier === "managed", at, "preexisting");
  });
  each("hosts", (e) => [e.path, e.module], (e, at) => {
    target(e.path, at);
    need(text(e.module), at, "module");
    need(hex(e.blockSha256), at, "blockSha256");
    need(SEPARATORS.includes(e.separator), at, "separator");
    need(bool(e.existed), at, "existed");
  });
  each("links", (e) => e.path, (e, at) => {
    target(e.path, at);
    need(text(e.module), at, "module");
    need(e.target === linkTarget(e.path), at, "target");
    yours(e, at);
  });
  each("merges", (e) => [e.file, e.op, e.pointer, e.keySha256], (e, at) => {
    target(e.file, at);
    if (e.op !== "set" && e.op !== "append") fail(`${at}: unknown op ${JSON.stringify(e.op)}`);
    need(text(e.module), at, "module");
    need(isOpPointer(e.pointer), at, "pointer");
    need(e.op === "set" ? e.key === null : typeof e.key === "string", at, "key");
    need(e.op === "set" ? e.keySha256 === null : hex(e.keySha256), at, "keySha256");
    need(hex(e.valueSha256), at, "valueSha256");
    need(bool(e.preexisting) && bool(e.released), at, "preexisting/released");
  });
  each("mergeFiles", (e) => e.file, (e, at) => {
    target(e.file, at);
    need(bool(e.fileCreated), at, "fileCreated");
    need(Array.isArray(e.createdPointers) && e.createdPointers.every(isOpPointer), at, "createdPointers");
  });
  // Optional additive field: code indexes of modules with "index". The kit
  // builds and removes only those without `preexisting`.
  if (m.indexes !== undefined) {
    each("indexes", (e) => e.tool, (e, at) => {
      need(Object.hasOwn(INDEXERS, e.tool), at, "tool");
      need(text(e.module), at, "module");
      yours(e, at);
    });
  }
  // Optional additive field: directories the kit created and may remove when empty.
  if (m.createdDirs !== undefined) {
    need(Array.isArray(m.createdDirs) && m.createdDirs.every(isSafeRel), "createdDirs", "path");
  }
}

export async function readManifest(root) {
  const kind = await kindOf(root, MANIFEST_REL);
  if (kind === "missing") return null;
  if (kind !== "file") throw new KitError(`${MANIFEST_REL} is not a regular file (${kind})`);
  let manifest;
  try {
    manifest = JSON.parse((await readBytes(root, MANIFEST_REL)).toString("utf8"));
  } catch (err) {
    if (err instanceof KitError) throw err;
    throw new KitError(`manifest is not valid JSON: ${MANIFEST_REL}`);
  }
  validate(manifest);
  return manifest;
}

export const installedIds = (manifest) => manifest?.modules.map((m) => m.id) ?? [];
