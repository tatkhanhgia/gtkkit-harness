// Guesses for module params, read from the target repository. A guess only
// replaces the module default: an explicit or installed value always wins, and
// the picker shows the guess for the user to confirm. Reads only.

import { readdir } from "node:fs/promises";
import { KitError } from "./errors.mjs";
import { entryAt, resolveInside } from "./fsafe.mjs";

const JAVA_SOURCES = "src/main/java";

// Walks down from src/main/java while a directory holds exactly one directory
// and no .java file: src/main/java/com/acme/shop/{api,domain} gives com.acme.shop.
// Classes in the default package (directly in src/main/java) are in no package,
// so they do not stop the walk.
async function javaRootPackage(root) {
  if ((await entryAt(root, JAVA_SOURCES)) !== "dir") return null;
  const segments = [];
  let rel = JAVA_SOURCES;
  while (segments.length < 64) {
    const entries = await readdir(resolveInside(root, rel), { withFileTypes: true });
    const dirs = entries.filter((e) => e.isDirectory());
    const classes = segments.length > 0 && entries.some((e) => e.isFile() && e.name.endsWith(".java"));
    if (dirs.length !== 1 || classes) break;
    segments.push(dirs[0].name);
    rel = `${rel}/${dirs[0].name}`;
  }
  return segments.length > 0 ? segments.join(".") : null;
}

// "suggest" value -> where the guess comes from and how it is made.
export const GUESSES = {
  "java-root-package": { from: JAVA_SOURCES, guess: javaRootPackage },
};

// {module: {name: value}} for the params of `ids` that declare "suggest" and
// for which the repository gives an answer. The caller checks the pattern.
export async function suggestParams(root, registry, ids) {
  const out = {};
  for (const id of ids) {
    for (const spec of registry.modules.get(id).params) {
      if (!spec.suggest) continue;
      let value = null;
      try {
        value = await GUESSES[spec.suggest].guess(root);
      } catch (err) {
        // An unreadable or unsafe path is no guess, not an error.
        if (!(err instanceof KitError) && err?.code === undefined) throw err;
      }
      if (value !== null) out[id] = { ...out[id], [spec.name]: value };
    }
  }
  return out;
}
