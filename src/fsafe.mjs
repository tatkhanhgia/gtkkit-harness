// Filesystem safety rules shared by every tier:
// - no path escapes the target directory;
// - a symlink in any parent segment is refused (the final segment may be a
//   symlink only for link-tier paths, which use entryAt instead of kindOf);
// - only ENOENT/ENOTDIR mean "missing"; other I/O errors fail closed.

import { createHash } from "node:crypto";
import { lstat, readFile, readlink } from "node:fs/promises";
import path from "node:path";
import { KitError } from "./errors.mjs";

export const sha256 = (data) => createHash("sha256").update(data).digest("hex");

// A repository-relative path as written in module payloads and manifests.
export function isSafeRel(rel) {
  return (
    typeof rel === "string" &&
    rel.length > 0 &&
    !/[\\\0]/.test(rel) &&
    !rel.startsWith("/") &&
    !rel.endsWith("/") &&
    path.posix.normalize(rel) === rel &&
    rel !== "." &&
    !rel.split("/").some((seg) => seg === ".." || seg.toLowerCase() === ".git")
  );
}

export function ancestors(rel) {
  const segs = rel.split("/");
  return segs.slice(0, -1).map((_, i) => segs.slice(0, i + 1).join("/"));
}

export function resolveInside(rootAbs, relPath) {
  if (typeof relPath !== "string" || relPath.length === 0 || relPath.includes("\0")) {
    throw new KitError(`invalid path: ${JSON.stringify(relPath)}`);
  }
  const root = path.resolve(rootAbs);
  const abs = path.resolve(root, relPath);
  const rel = path.relative(root, abs);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new KitError(`path escapes target directory: ${relPath}`);
  }
  return abs;
}

async function statOrNull(abs, relPath) {
  try {
    return await lstat(abs);
  } catch (err) {
    if (err?.code === "ENOENT" || err?.code === "ENOTDIR") return null;
    throw new KitError(`${relPath}: cannot inspect (${err.code ?? err.message})`);
  }
}

export async function assertSafeParents(rootAbs, relPath) {
  resolveInside(rootAbs, relPath);
  for (const parent of ancestors(relPath)) {
    const st = await statOrNull(path.join(rootAbs, parent), relPath);
    if (!st) return;
    if (st.isSymbolicLink()) {
      throw new KitError(`refusing symlink in managed path: ${relPath} (${parent} is a symlink)`);
    }
    if (!st.isDirectory()) throw new KitError(`${relPath}: parent ${parent} is not a directory`);
  }
}

// Kind of the final segment, never following it.
export async function entryAt(rootAbs, relPath) {
  await assertSafeParents(rootAbs, relPath);
  const st = await statOrNull(resolveInside(rootAbs, relPath), relPath);
  if (!st) return "missing";
  if (st.isSymbolicLink()) return "symlink";
  if (st.isFile()) return "file";
  if (st.isDirectory()) return "dir";
  return "other";
}

// Same, for every tier except links: a symlink at the path itself is refused.
export async function kindOf(rootAbs, relPath) {
  const kind = await entryAt(rootAbs, relPath);
  if (kind === "symlink") throw new KitError(`refusing symlink in managed path: ${relPath}`);
  return kind;
}

export async function readBytes(rootAbs, relPath) {
  try {
    return await readFile(resolveInside(rootAbs, relPath));
  } catch (err) {
    if (err instanceof KitError) throw err;
    throw new KitError(`${relPath}: cannot read (${err.code ?? err.message})`);
  }
}

// Refuses invalid UTF-8 (rewriting it would corrupt user bytes); keeps a BOM.
export function decodeUtf8(buffer, relPath) {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buffer);
  } catch {
    throw new KitError(`${relPath}: not valid UTF-8`);
  }
}

// Link-tier view of a path: symlink target, or file text (a Windows checkout
// with core.symlinks=false stores the target as a regular file).
export async function linkEntry(rootAbs, relPath) {
  const kind = await entryAt(rootAbs, relPath);
  if (kind === "symlink") {
    const target = await readlink(resolveInside(rootAbs, relPath));
    return { kind, target: target.replaceAll("\\", "/") };
  }
  if (kind === "file") return { kind, text: (await readBytes(rootAbs, relPath)).toString("utf8") };
  return { kind };
}

export async function ensureTargetDir(dirOpt) {
  const root = path.resolve(dirOpt);
  const st = await statOrNull(root, root);
  if (!st) throw new KitError(`target directory does not exist: ${root}`);
  if (st.isSymbolicLink()) throw new KitError(`target directory is a symlink: ${root}`);
  if (!st.isDirectory()) throw new KitError(`target is not a directory: ${root}`);
  return root;
}
