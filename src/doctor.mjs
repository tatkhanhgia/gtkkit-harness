// Read-only diagnosis of what the manifest records. Needs no module payload;
// when one is available it only sharpens a hint.

import { parseBlocks } from "./blocks.mjs";
import { KitError } from "./errors.mjs";
import { INDEXERS } from "./indexer.mjs";
import { decodeUtf8, entryAt, kindOf, linkEntry, readBytes, sha256 } from "./fsafe.mjs";
import { describeEntry, parseStrict, recordState } from "./jsonmerge.mjs";
import { SKILLS_DIR } from "./registry.mjs";
import path from "node:path";

const YOURS = "was in the project before the kit; the kit does not change or remove it";

// A file or link recorded `preexisting` is the project's: reported, never drift.
async function checkYours(root, rel, warn) {
  if ((await entryAt(root, rel)) === "missing") warn(`kept-yours: ${rel} — gone; run update to install the kit's copy`);
  else warn(`kept-yours: ${rel} — ${YOURS}`);
}

async function checkFile(root, f, fail, warn) {
  if (f.preexisting) return checkYours(root, f.path, warn);
  const kind = await kindOf(root, f.path);
  if (kind === "missing") {
    if (f.tier === "seeded") warn(`seeded-missing: ${f.path} — run update to re-seed`);
    else fail(`managed-missing: ${f.path} — run update to restore`);
  } else if (kind !== "file") {
    fail(`path-type: ${f.path} — not a regular file (${kind})`);
  } else if (f.tier === "managed" && sha256(await readBytes(root, f.path)) !== f.sha256) {
    fail(`managed-drift: ${f.path} — checksum mismatch (edited locally)`);
  }
}

async function checkHost(root, host, records, fail) {
  const kind = await kindOf(root, host);
  if (kind === "missing") return fail(`host-missing: ${host} — run update to restore`);
  if (kind !== "file") return fail(`path-type: ${host} — not a regular file (${kind})`);
  const found = parseBlocks(decodeUtf8(await readBytes(root, host), host), host);
  for (const r of records) {
    const region = found.get(r.module);
    if (!region) fail(`host-drift: ${host} — marker block of ${r.module} is missing`);
    else if (region.sha !== r.blockSha256) {
      fail(`host-drift: ${host} — marker block of ${r.module} differs (edited inside markers)`);
    }
  }
  for (const id of found.keys()) {
    if (!records.some((r) => r.module === id)) fail(`host-drift: ${host} — unrecorded markers for ${id}`);
  }
}

async function checkLink(root, l, fail, warn) {
  if (l.preexisting) return checkYours(root, l.path, warn);
  const entry = await linkEntry(root, l.path);
  if (entry.kind === "missing") {
    fail(`link-missing: ${l.path} — run update to restore`);
  } else if (entry.kind === "symlink" && entry.target === l.target) {
    const skill = `${SKILLS_DIR}/${path.posix.basename(l.path)}`;
    if ((await entryAt(root, skill)) === "missing") warn(`broken: ${l.path} — target ${skill} is gone`);
  } else if (entry.kind === "file" && entry.text === l.target) {
    warn(
      `link-unsupported: ${l.path} — enable Developer Mode, \`git config core.symlinks true\`, re-checkout`,
    );
  } else {
    const detail = entry.kind === "symlink" ? `points to ${entry.target}` : `is a ${entry.kind}`;
    fail(`link-drift: ${l.path} — ${detail}, expected a link to ${l.target}`);
  }
}

async function checkMergeFile(root, file, records, neverCreate, fail, warn) {
  const kind = await kindOf(root, file);
  if (kind !== "missing" && kind !== "file") return fail(`merge-invalid: ${file} — not a regular file (${kind})`);
  const doc = kind === "missing" ? {} : parseStrict(await readBytes(root, file), file).doc;
  for (const r of records) {
    const state = r.released ? "changed" : recordState(doc, r);
    const where = describeEntry(file, r);
    if (state === "drift") fail(`merge-drift: ${where} — element with this key was edited`);
    else if (state === "changed") warn(`merge-released: ${where} — holds your value, the kit does not manage it`);
    else if (state === "missing") {
      const skipped =
        kind === "missing" &&
        neverCreate.some(
          (op) => op.file === file && op.op === r.op && op.pointer === r.pointer && op.keySha256 === r.keySha256,
        );
      const hint = skipped
        ? "the file is absent and the kit does not create it, so this op is skipped"
        : "run update to add it back";
      warn(`merge-missing: ${where} — ${hint}`);
    }
  }
}

// A missing index is a warning: the files work without it, and the run that
// builds it can fail for reasons outside the project (network, Node version).
async function checkIndex(root, record, lines, warn) {
  const def = INDEXERS[record.tool];
  if (record.preexisting) return checkYours(root, def.dir, warn);
  if ((await entryAt(root, def.built)) === "file") lines.push(`ok    ${def.name} index built (${def.dir})`);
  else warn(`index-missing: ${def.dir} — no finished ${def.name} index; run update to build it`);
}

// neverCreate: current merge ops with createFile false.
export async function diagnose(root, manifest, neverCreate = []) {
  const lines = [];
  let failed = false;
  const fail = (msg) => {
    lines.push(`FAIL  ${msg}`);
    failed = true;
  };
  const warn = (msg) => lines.push(`WARN  ${msg}`);
  // One unreadable or unsafe path is a finding, not the end of the report.
  const check = async (fn) => {
    try {
      await fn();
    } catch (err) {
      if (!(err instanceof KitError)) throw err;
      fail(err.message);
    }
  };

  lines.push(
    `ok    manifest parses (schema v${manifest.schemaVersion}, kitVersion ${manifest.kitVersion}); ` +
      `modules: ${manifest.modules.map((m) => m.id).join(", ")}`,
  );
  for (const f of manifest.files) await check(() => checkFile(root, f, fail, warn));
  for (const host of new Set(manifest.hosts.map((h) => h.path))) {
    await check(() => checkHost(root, host, manifest.hosts.filter((h) => h.path === host), fail));
  }
  for (const l of manifest.links) await check(() => checkLink(root, l, fail, warn));
  for (const file of new Set(manifest.merges.map((r) => r.file))) {
    const records = manifest.merges.filter((r) => r.file === file);
    await check(() => checkMergeFile(root, file, records, neverCreate, fail, warn));
  }
  for (const r of manifest.indexes ?? []) await check(() => checkIndex(root, r, lines, warn));
  if (!failed) lines.push("ok    no drift, no missing managed files, no path escapes detected");
  return { lines, failed };
}
