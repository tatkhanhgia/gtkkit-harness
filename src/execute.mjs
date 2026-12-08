// The only code that writes to the target directory.

import { mkdir, rename, rm, rmdir, symlink, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { KitError } from "./errors.mjs";
import { assertSafeParents, kindOf, resolveInside } from "./fsafe.mjs";

async function apply(root, a) {
  const abs = resolveInside(root, a.path);
  if (a.type === "write") {
    await kindOf(root, a.path); // refuses a symlink that appeared after planning
    await mkdir(path.dirname(abs), { recursive: true });
    if (a.atomic) {
      // A crash leaves the old file or the whole new one, never a torn one.
      const tmp = `${abs}.harness-kit-tmp`;
      await writeFile(tmp, a.content);
      await rename(tmp, abs);
    } else await writeFile(abs, a.content);
  } else if (a.type === "link") {
    await mkdir(path.dirname(abs), { recursive: true });
    if (a.replace) {
      // Create first, then swap, so a failed symlink keeps the existing file.
      const tmp = `${abs}.harness-kit-tmp`;
      await symlink(a.target, tmp, "dir");
      await rename(tmp, abs);
    } else await symlink(a.target, abs, "dir");
  } else if (a.type === "unlink") {
    await unlink(abs);
  } else if (a.type === "delete") {
    await rm(abs, { force: true });
  } else if (a.type === "rmdir") {
    await rmdir(abs); // non-recursive by design: refuses a non-empty directory
  } else {
    throw new KitError(`unknown action type: ${a.type}`);
  }
}

export async function execute(root, actions) {
  let done = 0;
  for (const a of actions) {
    await assertSafeParents(root, a.path); // defense in depth; planning already checked
    try {
      await apply(root, a);
    } catch (err) {
      if (err instanceof KitError) throw err;
      throw new KitError(`${a.type} ${a.path} failed (${err.code ?? err.message}) after ${done} action(s)`);
    }
    if (!a.internal) done += 1; // kit bookkeeping is not counted
  }
  return done;
}
