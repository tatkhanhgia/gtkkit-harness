// One planner for install/add/remove/update/uninstall: reconcile what the
// manifest records with the desired state of a selection. Reads only. Every
// refusal is collected before anything is written; the caller writes nothing if
// there is even one. Action order: links removed before their skill dirs,
// manifest written (or removed) last.
//
// Ownership of a file or link the manifest does not record yet: the kit owns it
// only if it created the path. A run that creates paths first writes them to a
// journal (JOURNAL_REL) and deletes the journal after the manifest. A re-run
// after a crash finds the journal and takes those paths back; any other file or
// link already in place with the kit's exact content is the project's own and is
// recorded `preexisting`: never rewritten, never removed.
//
// A code index (module "index") is not written by the kit but by a command the
// CLI runs after the actions (`runs`). The manifest records that the kit owns
// the index before the command runs, so an interrupted or failed run is built
// again by `update`; an index that was there before is the project's.

import { readdir } from "node:fs/promises";
import { parseBlocks, renderBlock, replaceBlock, stripBlock } from "./blocks.mjs";
import { KitError } from "./errors.mjs";
import {
  ancestors, decodeUtf8, entryAt, isSafeRel, kindOf, linkEntry, readBytes, resolveInside, sha256,
} from "./fsafe.mjs";
import { INDEXERS } from "./indexer.mjs";
import { canonical, mergeDocument, orLeaveOut, parseStrict, serialize } from "./jsonmerge.mjs";
import { SCHEMA_VERSION } from "./manifest.mjs";
import { JOURNAL_REL, MANIFEST_REL, RESERVED } from "./registry.mjs";

const drift = (where, detail) =>
  new KitError(`managed drift: ${where} — ${detail}; restore it before changing the installation`);

const union = (...lists) => [...new Set(lists.flatMap((l) => [...l]))].sort();

const YOURS = "kept as yours; update, remove and uninstall leave it";

// {exists, paths}. `base` ties the journal to the manifest its run started from:
// once that run has written its manifest the journal is stale and ignored.
async function readJournal(root, base) {
  const kind = await kindOf(root, JOURNAL_REL);
  if (kind === "missing") return { exists: false, paths: new Set(), dirs: [] };
  const bad = (why) =>
    new KitError(
      `${JOURNAL_REL}: ${why} — it lists files an interrupted harness-kit run created; ` +
        "delete it and re-run (files it listed that match the kit are then kept as yours)",
    );
  if (kind !== "file") throw bad(`not a regular file (${kind})`);
  let doc;
  try {
    doc = JSON.parse((await readBytes(root, JOURNAL_REL)).toString("utf8"));
  } catch {
    throw bad("not valid JSON");
  }
  const { created, createdDirs } = doc ?? {};
  const okBase = doc?.manifestSha256 === null || /^[0-9a-f]{64}$/.test(doc?.manifestSha256 ?? "");
  const okPaths = Array.isArray(created) && created.every((p) => isSafeRel(p) && !RESERVED.includes(p));
  const okDirs = Array.isArray(createdDirs) && createdDirs.every(isSafeRel);
  if (!okBase || !okPaths || !okDirs) throw bad("not a journal");
  const current = doc.manifestSha256 === base;
  return { exists: true, paths: new Set(current ? created : []), dirs: current ? createdDirs : [] };
}

async function planFiles(root, manifest, desired, plan) {
  const old = new Map((manifest?.files ?? []).map((f) => [f.path, f]));
  for (const rel of union(old.keys(), desired.managed.keys(), desired.seeded.keys())) {
    await plan.attempt(async () => {
      const prev = old.get(rel);
      const managed = desired.managed.get(rel);
      const seeded = desired.seeded.get(rel);
      if (prev?.tier === "seeded" && !managed && !seeded) {
        // User-owned: never touched, only reported.
        if ((await entryAt(root, rel)) !== "missing") plan.keptSeeded.push(rel);
        return;
      }
      if (prev?.preexisting && !managed && !seeded) {
        if ((await entryAt(root, rel)) !== "missing") plan.keptYours.push(rel);
        return;
      }
      const kind = await kindOf(root, rel);
      if (kind !== "missing" && kind !== "file") throw drift(rel, `not a regular file (${kind})`);
      const current = kind === "file" ? sha256(await readBytes(root, rel)) : null;
      // Bytes equal to what the kit would write now are not drift (re-run after
      // an interrupted write).
      const owned = prev?.tier === "managed" && !prev.preexisting;
      if (owned && current !== null && current !== prev.sha256 && current !== managed?.sha) {
        throw drift(rel, "checksum mismatch (edited locally)");
      }
      if (managed) {
        const record = { path: rel, tier: "managed", module: managed.module, sha256: managed.sha };
        if (prev?.preexisting && current !== null) {
          if (current !== managed.sha) {
            plan.notices.push(
              `${rel}: yours, kept — module ${managed.module}'s copy differs; ` +
                "to take the kit's copy, delete yours and run update",
            );
          }
          plan.next.files.push({ ...record, preexisting: true });
          return;
        }
        if (current !== null && current !== managed.sha && prev?.tier !== "managed") {
          const hint = plan.journal.has(rel) ? " (an interrupted run created it: delete it and re-run)" : "";
          throw new KitError(
            `${rel}: already exists with different content${hint}, module ${managed.module} installs its own — ` +
              `move yours aside${orLeaveOut(managed.leaveOut)}`,
          );
        }
        if (!prev && current !== null && !plan.journal.has(rel)) {
          plan.notices.push(`${rel}: already in the project with module ${managed.module}'s content — ${YOURS}`);
          plan.next.files.push({ ...record, preexisting: true });
          return;
        }
        if (current === null) plan.created.push(rel);
        if (current !== managed.sha) {
          plan.write(rel, managed.content, prev ? "managed refresh" : "managed");
        }
        plan.next.files.push(record);
      } else if (seeded) {
        if (current === null) plan.write(rel, seeded.content, "seed (created once)");
        const sum = prev?.tier === "seeded" ? prev.sha256 : seeded.sha;
        plan.next.files.push({ path: rel, tier: "seeded", module: seeded.module, sha256: sum });
      } else if (current !== null) {
        plan.remove("delete", rel, "managed file");
      }
    });
  }
}

async function planHost(root, host, records, wants, plan) {
  const kind = await kindOf(root, host);
  if (kind !== "missing" && kind !== "file") throw drift(host, `not a regular file (${kind})`);
  const text = kind === "file" ? decodeUtf8(await readBytes(root, host), host) : null;
  const found = text === null ? new Map() : parseBlocks(text, host);
  for (const id of found.keys()) {
    if (!records.some((r) => r.module === id)) {
      throw new KitError(`${host}: harness-kit markers for ${id} have no manifest record — resolve manually`);
    }
  }
  if (text !== null) {
    for (const record of records) {
      const region = found.get(record.module);
      if (!region) throw drift(host, `marker block of ${record.module} is missing`);
      const want = wants.find((w) => w.module === record.module);
      if (region.sha !== record.blockSha256 && region.sha !== want?.sha) {
        throw drift(host, `marker block of ${record.module} differs (edited inside markers)`);
      }
    }
  }
  // "existed" is a property of the file: false once the kit has created it.
  const existed = text !== null && records.every((r) => r.existed);

  let out = text ?? "";
  for (const record of records) {
    if (wants.some((w) => w.module === record.module)) continue;
    const region = parseBlocks(out, host).get(record.module);
    if (region) out = stripBlock(out, region, record.separator);
  }
  // Reverse order: each new block is prepended, so the first module ends on top.
  for (const want of [...wants].reverse()) {
    const block = renderBlock(want.module, want.body);
    const region = parseBlocks(out, host).get(want.module);
    out = region ? replaceBlock(out, region, block) : `${block}\n\n${out}`;
  }
  for (const want of wants) {
    const record = records.find((r) => r.module === want.module);
    plan.next.hosts.push({
      path: host,
      module: want.module,
      blockSha256: want.sha,
      separator: record && text !== null ? record.separator : "\n\n",
      existed,
    });
  }

  if (wants.length === 0) {
    if (text === null) return;
    if (out.trim() === "" && !existed) plan.remove("delete", host, "kit-created host, empty after block removal");
    else if (out !== text) plan.write(host, out, "strip block, keep user content");
  } else if (out !== text) {
    plan.write(host, out, text === null ? "host create" : "stamp block");
  }
}

// What occupies a path, in words: "a directory", "a link to ../x".
const occupant = (entry) =>
  entry.kind === "symlink" ? `a link to ${entry.target}` : `a ${{ dir: "directory", other: "special file" }[entry.kind] ?? entry.kind}`;

async function planLinks(root, manifest, desired, plan) {
  const old = new Map((manifest?.links ?? []).map((l) => [l.path, l]));
  for (const rel of union(old.keys(), desired.links.keys())) {
    await plan.attempt(async () => {
      const prev = old.get(rel);
      const want = desired.links.get(rel);
      const entry = await linkEntry(root, rel);
      const points = (target) => entry.kind === "symlink" && entry.target === target;
      if (prev?.preexisting && entry.kind !== "missing") {
        if (!want) plan.keptYours.push(rel);
        else {
          if (!points(want.target)) {
            plan.notices.push(`${rel}: yours, kept — module ${want.module} links ${want.target} here`);
          }
          plan.next.links.push({ path: rel, target: want.target, module: want.module, preexisting: true });
        }
        return;
      }
      // A text file holding the recorded target = checkout without symlink support.
      const unsupported = Boolean(prev) && entry.kind === "file" && entry.text === prev.target;
      if (prev && entry.kind !== "missing" && !points(prev.target) && !points(want?.target) && !unsupported) {
        throw drift(rel, entry.kind === "symlink" ? `link points to ${entry.target}` : `not a link (${entry.kind})`);
      }
      if (want) {
        const record = { path: rel, target: want.target, module: want.module };
        if (entry.kind === "missing") {
          plan.created.push(rel);
          plan.link(rel, want.target, false);
        } else if (unsupported) plan.link(rel, want.target, true);
        else if (!points(want.target)) {
          throw new KitError(
            `${rel}: ${occupant(entry)} is already at this skill link path, module ${want.module} links a skill here — ` +
              `move it aside${orLeaveOut(want.leaveOut)}`,
          );
        } else if (!prev && !plan.journal.has(rel)) {
          plan.notices.push(`${rel}: already in the project as module ${want.module}'s skill link — ${YOURS}`);
          plan.next.links.push({ ...record, preexisting: true });
          return;
        }
        plan.next.links.push(record);
      } else if (entry.kind !== "missing") {
        plan.remove("unlink", rel, "skill link");
      }
    });
  }
}

async function planMergeFile(root, file, manifest, desired, plan) {
  const records = (manifest?.merges ?? []).filter((r) => r.file === file);
  const meta = manifest?.mergeFiles.find((f) => f.file === file);
  const kind = await kindOf(root, file);
  if (kind !== "missing" && kind !== "file") throw new KitError(`${file}: merge target is not a regular file (${kind})`);
  const missing = kind === "missing";
  const ops = desired.ops.filter((op) => op.file === file && (!missing || op.createFile));
  if (missing && ops.length === 0) return;

  const parsed = missing ? { doc: {}, text: null } : parseStrict(await readBytes(root, file), file);
  const before = JSON.stringify(parsed.doc);
  const result = mergeDocument(file, parsed.doc, records, ops, missing ? [] : (meta?.createdPointers ?? []));
  plan.refusals.push(...result.refusals);
  if (result.refusals.length > 0) return;
  plan.notices.push(...result.notices);

  const changed = JSON.stringify(parsed.doc) !== before;
  const created = missing ? changed || Boolean(meta?.fileCreated) : Boolean(meta?.fileCreated);
  const empty = Object.keys(parsed.doc).length === 0;
  if (!missing && created && empty) plan.remove("delete", file, "kit-created JSON file, empty after removals");
  else if (changed && !(missing && empty)) {
    plan.write(file, serialize(parsed.doc, parsed.text, file), missing ? "create JSON" : "merge JSON");
  }
  if (result.records.length > 0) {
    plan.next.merges.push(...result.records);
    plan.next.mergeFiles.push({ file, fileCreated: created, createdPointers: result.createdPointers });
  }
}

// refresh: rebuild an index the kit owns even when it is present (update).
async function planIndexes(root, manifest, desired, plan, refresh) {
  const old = new Map((manifest?.indexes ?? []).map((r) => [r.tool, r]));
  const want = new Map(desired.indexes.map((i) => [i.tool, i]));
  for (const tool of union(old.keys(), want.keys())) {
    await plan.attempt(async () => {
      const def = INDEXERS[tool];
      const prev = old.get(tool);
      const wanted = want.get(tool);
      const kind = await entryAt(root, def.dir);
      const present = kind !== "missing";
      if (!wanted) {
        if (prev?.preexisting && present) plan.keptYours.push(def.dir);
        else if (kind === "dir") plan.runs.push({ tool, step: "remove" });
        // A symlink or file there is not the directory the kit had built.
        else if (present) plan.notices.push(`${def.dir}: not a directory, so not the index the kit built; kept`);
        return;
      }
      const record = { tool, module: wanted.module };
      if (present && (prev?.preexisting || !prev)) {
        if (!prev) {
          plan.notices.push(
            `${def.dir}: your ${def.name} index, kept — the kit neither rebuilds nor removes it; ` +
              `refresh it with: npx -y ${def.pkg} analyze . --index-only`,
          );
        }
        plan.next.indexes.push({ ...record, preexisting: true });
        return;
      }
      plan.next.indexes.push(record);
      const built = (await entryAt(root, def.built)) === "file";
      if (!built || refresh) {
        plan.runs.push({ tool, step: built ? "refresh" : "build" });
        plan.notices.push(
          `${def.name} is third-party software (${def.pkg}, license ${def.license}): npx downloads and runs it ` +
            `to index this project; a large project takes minutes. It writes ${def.dir}/, ${def.alsoWrites}`,
        );
      }
    });
  }
}

// Directories the kit created are removed (non-recursively) once its own
// removals leave them empty.
async function planDirs(root, createdDirs, plan) {
  const removed = new Set(plan.removals.map((a) => a.path));
  if (plan.removeManifest) removed.add(MANIFEST_REL);
  if (plan.clearJournal) removed.add(JOURNAL_REL);
  const incoming = [...plan.writes, ...plan.links].map((a) => a.path);
  if (!plan.removeManifest) incoming.push(MANIFEST_REL);
  const candidates = [...createdDirs]
    .filter((dir) => [...removed].some((p) => p.startsWith(`${dir}/`)))
    .sort((a, b) => b.split("/").length - a.split("/").length || (a < b ? -1 : 1));
  const rmdirs = [];
  for (const dir of candidates) {
    await plan.attempt(async () => {
      if ((await entryAt(root, dir)) !== "dir") return;
      const entries = await readdir(resolveInside(root, dir));
      if (!entries.every((e) => removed.has(`${dir}/${e}`))) return;
      if (incoming.some((p) => p.startsWith(`${dir}/`))) return;
      removed.add(dir);
      rmdirs.push({ type: "rmdir", path: dir, note: "empty after removals" });
    });
  }
  return rmdirs;
}

export async function planReconcile(root, manifest, desired, kitVersion, { refresh = false } = {}) {
  const plan = {
    refusals: [],
    notices: [],
    removals: [],
    writes: [],
    links: [],
    keptSeeded: [],
    keptYours: [],
    created: [],
    journal: new Set(),
    journalDirs: [],
    clearJournal: false,
    removeManifest: Boolean(manifest) && desired.ids.length === 0,
    runs: [],
    next: { files: [], hosts: [], links: [], merges: [], mergeFiles: [], indexes: [] },
    write(path, content, note) {
      this.writes.push({ type: "write", path, content, note });
    },
    link(path, target, replace) {
      this.links.push({ type: "link", path, target, replace, note: `-> ${target}` });
    },
    remove(type, path, note) {
      this.removals.push({ type, path, note });
    },
    async attempt(fn) {
      try {
        await fn();
      } catch (err) {
        if (!(err instanceof KitError)) throw err;
        this.refusals.push(err.message);
      }
    },
  };

  const base = manifest ? sha256(canonical(manifest)) : null;
  await plan.attempt(async () => {
    if (desired.ids.length > 0) {
      const journal = await readJournal(root, base);
      plan.journal = journal.paths;
      plan.journalDirs = journal.dirs;
      plan.clearJournal = journal.exists;
    } else {
      // Uninstall creates nothing, so a leftover journal is deleted unread.
      plan.clearJournal = (await entryAt(root, JOURNAL_REL)) === "file";
    }
  });

  await planFiles(root, manifest, desired, plan);
  const oldHosts = manifest?.hosts ?? [];
  for (const host of union(oldHosts.map((h) => h.path), desired.blocks.keys())) {
    const records = oldHosts.filter((h) => h.path === host);
    await plan.attempt(() => planHost(root, host, records, desired.blocks.get(host) ?? [], plan));
  }
  await planLinks(root, manifest, desired, plan);
  const mergeTargets = union((manifest?.merges ?? []).map((r) => r.file), desired.ops.map((op) => op.file));
  for (const file of mergeTargets) {
    await plan.attempt(() => planMergeFile(root, file, manifest, desired, plan));
  }
  await planIndexes(root, manifest, desired, plan, refresh);

  // Directories an interrupted run created count as created by the kit.
  const createdDirs = new Set([...(manifest?.createdDirs ?? []), ...plan.journalDirs]);
  const newDirs = [];
  const targets = [...plan.writes, ...plan.links].map((a) => a.path);
  if (desired.ids.length > 0) targets.push(MANIFEST_REL);
  for (const dir of new Set(targets.flatMap(ancestors))) {
    await plan.attempt(async () => {
      if ((await entryAt(root, dir)) === "missing") {
        createdDirs.add(dir);
        newDirs.push(dir);
      }
    });
  }
  const rmdirs = await planDirs(root, createdDirs, plan);

  const manifestActions = [];
  if (plan.removeManifest) {
    manifestActions.push({ type: "delete", path: MANIFEST_REL, note: "manifest" });
  } else if (desired.ids.length > 0) {
    for (const { path } of rmdirs) createdDirs.delete(path);
    const { indexes, ...records } = plan.next;
    const next = {
      schemaVersion: SCHEMA_VERSION,
      kitVersion,
      installedAt: manifest?.installedAt ?? new Date().toISOString(),
      modules: desired.ids.map((id) => ({ id, params: desired.params[id] ?? {} })),
      ...records,
      createdDirs: [...createdDirs].sort(),
      ...(indexes.length > 0 ? { indexes } : {}),
    };
    if (!manifest || canonical(manifest) !== canonical(next)) {
      const content = `${JSON.stringify(next, null, 2)}\n`;
      manifestActions.push({ type: "write", path: MANIFEST_REL, content, note: "manifest" });
    }
  }
  // The journal is kit bookkeeping, not a change to the project: `internal`
  // actions run but are not listed or counted.
  const journalActions = { before: [], after: [] };
  const fresh = [...plan.created.filter((p) => !plan.journal.has(p)), ...newDirs];
  if (desired.ids.length > 0 && fresh.length > 0) {
    const doc = {
      manifestSha256: base,
      created: union(plan.journal, plan.created),
      createdDirs: union(plan.journalDirs, newDirs),
    };
    const content = `${JSON.stringify(doc, null, 2)}\n`;
    journalActions.before.push({ type: "write", path: JOURNAL_REL, content, note: "journal", internal: true, atomic: true });
    plan.clearJournal = true;
  }
  if (plan.clearJournal) journalActions.after.push({ type: "delete", path: JOURNAL_REL, note: "journal", internal: true });
  // Only the kit directory can be emptied by removing the manifest itself.
  const last = rmdirs.filter((a) => MANIFEST_REL.startsWith(`${a.path}/`));
  return {
    refusals: plan.refusals,
    notices: plan.notices,
    keptSeeded: plan.keptSeeded,
    keptYours: plan.keptYours,
    runs: plan.runs,
    actions: [
      ...journalActions.before,
      ...plan.removals,
      ...plan.writes,
      ...plan.links,
      ...rmdirs.filter((a) => !last.includes(a)),
      ...manifestActions,
      ...journalActions.after,
      ...last,
    ].sort((a, b) => Number(b.type === "unlink") - Number(a.type === "unlink")),
  };
}
