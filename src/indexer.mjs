// Code indexes a module asks for with "index": the only commands harness-kit
// runs. The command lines are fixed here, in the kit, never read from a module.
// They run after the file actions, in the target directory, with the user's
// environment, and fetch the pinned package through npx.
//
// A failed run never undoes the file actions: the manifest already records that
// the kit owns the index, so `update` builds it again.

import { spawn } from "node:child_process";
import process from "node:process";
import { entryAt } from "./fsafe.mjs";

export const INDEXERS = {
  gitnexus: {
    name: "GitNexus",
    dir: ".gitnexus",
    // Written last by `analyze`: present = a finished index.
    built: ".gitnexus/gitnexus.json",
    pkg: "gitnexus@1.6.12",
    node: "^22.18.0 || >=24.11.0",
    license: "PolyForm Noncommercial 1.0.0",
  },
};

// The `engines` range of the pinned GitNexus: ^22.18.0 || >=24.11.0.
export function supportsNode(version) {
  const [major, minor] = version.replace(/^v/, "").split(".").map(Number);
  return (major === 22 && minor >= 18) || (major === 24 && minor >= 11) || major > 24;
}

// GitNexus refuses a folder without .git unless told to index it as a plain folder.
async function argsFor(root, def, step) {
  if (step === "remove") return ["-y", def.pkg, "remove", ".", "--force"];
  // --index-only: never write AGENTS.md, CLAUDE.md or skills.
  const plain = (await entryAt(root, ".git")) === "missing";
  return ["-y", def.pkg, "analyze", ".", "--index-only", ...(plain ? ["--skip-git"] : [])];
}

export async function describeRun(root, run) {
  const def = INDEXERS[run.tool];
  return `${run.step} the ${def.name} index (${def.dir}): npx ${(await argsFor(root, def, run.step)).join(" ")}`;
}

function npx(root, args) {
  const win = process.platform === "win32";
  return new Promise((resolve) => {
    // Windows needs a shell for npx.cmd; every argument is a constant above.
    const child = spawn(win ? "npx.cmd" : "npx", args, { cwd: root, stdio: "inherit", shell: win });
    child.on("error", (err) => resolve(err.code === "ENOENT" ? "npx not found on PATH" : err.message));
    child.on("close", (code, signal) => resolve(code === 0 ? null : `exited with ${signal ?? `code ${code}`}`));
  });
}

// null on success, else the reason in words.
export async function runIndex(root, run) {
  const def = INDEXERS[run.tool];
  if (run.step !== "remove" && !supportsNode(process.versions.node)) {
    return `${def.name} needs Node ${def.node}; this is Node ${process.versions.node}`;
  }
  const failed = await npx(root, await argsFor(root, def, run.step));
  if (failed) return `npx ${def.pkg} ${failed}`;
  if (run.step === "remove") {
    return (await entryAt(root, def.dir)) === "missing" ? null : `${def.dir} is still there — delete it yourself`;
  }
  return (await entryAt(root, def.built)) === "file" ? null : `finished without writing ${def.built}`;
}
