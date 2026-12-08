// One planner for install/add/remove/update/uninstall: reconcile what the
// manifest records with the desired state of a selection. Reads only. Every
// refusal is collected before anything is written; the caller writes nothing if
// there is even one. Action order: links removed before their skill dirs,
// manifest written (or removed) last.

import { readdir } from "node:fs/promises";
import { parseBlocks, renderBlock, replaceBlock, stripBlock } from "./blocks.mjs";
import { KitError } from "./errors.mjs";
import { ancestors, decodeUtf8, entryAt, kindOf, linkEntry, readBytes, resolveInside, sha256 } from "./fsafe.mjs";
import { canonical, mergeDocument, orLeaveOut, parseStrict, serialize } from "./jsonmerge.mjs";
import { SCHEMA_VERSION } from "./manifest.mjs";
import { MANIFEST_REL } from "./registry.mjs";

const drift = (where, detail) =>
  new KitError(`managed drift: ${where} — ${detail}; restore it before changing the installation`);

const union = (...lists) => [...new Set(lists.flatMap((l) => [...l]))].sort();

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
      const kind = await kindOf(root, rel);
      if (kind !== "missing" && kind !== "file") throw drift(rel, `not a regular file (${kind})`);
      const current = kind === "file" ? sha256(await readBytes(root, rel)) : null;
      // Bytes equal to what the kit would write now are not drift (re-run after
      // an interrupted write).
      if (prev?.tier === "managed" && current !== null && current !== prev.sha256 && current !== managed?.sha) {
        throw drift(rel, "checksum mismatch (edited locally)");
      }
      if (managed) {
        if (current !== null && current !== managed.sha && prev?.tier !== "managed") {
          throw new KitError(
            `${rel}: already exists with different content, module ${managed.module} installs its own — ` +
              `move yours aside${orLeaveOut(managed.leaveOut)}`,
          );
        }
        if (current !== managed.sha) {
          plan.write(rel, managed.content, prev ? "managed refresh" : "managed");
        }
        plan.next.files.push({ path: rel, tier: "managed", module: managed.module, sha256: managed.sha });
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
      // A text file holding the recorded target = checkout without symlink support.
      const unsupported = Boolean(prev) && entry.kind === "file" && entry.text === prev.target;
      if (prev && entry.kind !== "missing" && !points(prev.target) && !points(want?.target) && !unsupported) {
        throw drift(rel, entry.kind === "symlink" ? `link points to ${entry.target}` : `not a link (${entry.kind})`);
      }
      if (want) {
        if (entry.kind === "missing") plan.link(rel, want.target, false);
        else if (unsupported) plan.link(rel, want.target, true);
        else if (!points(want.target)) {
          throw new KitError(
            `${rel}: ${occupant(entry)} is already at this skill link path, module ${want.module} links a skill here — ` +
              `move it aside${orLeaveOut(want.leaveOut)}`,
          );
        }
        plan.next.links.push({ path: rel, target: want.target, module: want.module });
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

// Directories the kit created are removed (non-recursively) once its own
// removals leave them empty.
async function planDirs(root, createdDirs, plan) {
  const removed = new Set(plan.removals.map((a) => a.path));
  if (plan.removeManifest) removed.add(MANIFEST_REL);
  const incoming = [...plan.writes, ...plan.links].map((a) => a.path);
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

export async function planReconcile(root, manifest, desired, kitVersion) {
  const plan = {
    refusals: [],
    notices: [],
    removals: [],
    writes: [],
    links: [],
    keptSeeded: [],
    removeManifest: Boolean(manifest) && desired.ids.length === 0,
    next: { files: [], hosts: [], links: [], merges: [], mergeFiles: [] },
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

  const createdDirs = new Set(manifest?.createdDirs ?? []);
  const targets = [...plan.writes, ...plan.links].map((a) => a.path);
  if (desired.ids.length > 0) targets.push(MANIFEST_REL);
  for (const dir of new Set(targets.flatMap(ancestors))) {
    await plan.attempt(async () => {
      if ((await entryAt(root, dir)) === "missing") createdDirs.add(dir);
    });
  }
  const rmdirs = await planDirs(root, createdDirs, plan);

  const manifestActions = [];
  if (plan.removeManifest) {
    manifestActions.push({ type: "delete", path: MANIFEST_REL, note: "manifest" });
  } else if (desired.ids.length > 0) {
    for (const { path } of rmdirs) createdDirs.delete(path);
    const next = {
      schemaVersion: SCHEMA_VERSION,
      kitVersion,
      installedAt: manifest?.installedAt ?? new Date().toISOString(),
      modules: desired.ids.map((id) => ({ id, params: desired.params[id] ?? {} })),
      ...plan.next,
      createdDirs: [...createdDirs].sort(),
    };
    if (!manifest || canonical(manifest) !== canonical(next)) {
      const content = `${JSON.stringify(next, null, 2)}\n`;
      manifestActions.push({ type: "write", path: MANIFEST_REL, content, note: "manifest" });
    }
  }
  // Only the kit directory can be emptied by removing the manifest itself.
  const last = rmdirs.filter((a) => MANIFEST_REL.startsWith(`${a.path}/`));
  return {
    refusals: plan.refusals,
    notices: plan.notices,
    keptSeeded: plan.keptSeeded,
    actions: [
      ...plan.removals,
      ...plan.writes,
      ...plan.links,
      ...rmdirs.filter((a) => !last.includes(a)),
      ...manifestActions,
      ...last,
    ].sort((a, b) => Number(b.type === "unlink") - Number(a.type === "unlink")),
  };
}
