// Code indexes a module asks for with "index": the only commands harness-kit
// runs. The command lines are fixed here, in the kit, never read from a module.
// They run after the file actions with the user's environment, minus the npm_*
// variables of an outer npx that launched the kit, and fetch the
// pinned package through npx, from a fresh empty temp directory with the
// project's absolute path as argument: run inside the project, npx would honour
// the project's .npmrc and node_modules, so a cloned repository could pick the
// code that runs.
//
// A failed run never undoes the file actions: the manifest already records that
// the kit owns the index, so `update` builds it again.

import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { entryAt } from "./fsafe.mjs";
import { NODE_FIX, onPath } from "./prereq.mjs";

export const INDEXERS = {
  gitnexus: {
    name: "GitNexus",
    dir: ".gitnexus",
    // Written last by `analyze`: present = a finished index.
    built: ".gitnexus/gitnexus.json",
    pkg: "gitnexus@1.6.12",
    node: "^22.18.0 || >=24.11.0",
    license: "PolyForm Noncommercial 1.0.0",
    // What the tool itself writes besides `dir`, for the install notice.
    alsoWrites: "adds .gitnexus/ to .git/info/exclude and registers the project in ~/.gitnexus/registry.json",
  },
};

// The `engines` range of the pinned GitNexus: ^22.18.0 || >=24.11.0.
export function supportsNode(version) {
  const [major, minor] = version.replace(/^v/, "").split(".").map(Number);
  return (major === 22 && minor >= 18) || (major === 24 && minor >= 11) || major > 24;
}

// GitNexus refuses a folder without .git unless told to index it as a plain folder.
async function argsFor(root, def, step) {
  const target = path.resolve(root);
  if (step === "remove") return ["-y", def.pkg, "remove", target, "--force"];
  // --index-only: never write AGENTS.md, CLAUDE.md or skills.
  const plain = (await entryAt(root, ".git")) === "missing";
  return ["-y", def.pkg, "analyze", target, "--index-only", ...(plain ? ["--skip-git"] : [])];
}

export async function describeRun(root, run) {
  const def = INDEXERS[run.tool];
  return `${run.step} the ${def.name} index (${def.dir}): npx ${(await argsFor(root, def, run.step)).join(" ")}`;
}

// Run as `npx --package=<kit> harness-kit ...`, the kit inherits npm_* variables
// that describe that outer npx call. The nested npx would take them as its own
// options: npm_config_package makes it look for a `gitnexus@1.6.12` command in
// the kit's package (exit 127), npm_config_call replaces the command, and
// npm_config_local_prefix names the project. Drop those; keep the user's npm
// settings (registry, cache, proxy) and everything else.
const OUTER_NPX = /^npm_(config_(package|call|local_prefix)$|command$|lifecycle_|package_|execpath$|node_execpath$)/i;

function childEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !OUTER_NPX.test(key)));
}

// Windows runs npx.cmd through cmd.exe, which expands % and ! even in quotes.
const WIN_UNSAFE = /["%!\r\n]/;

async function npx(args) {
  const win = process.platform === "win32";
  if (win && args.some((a) => WIN_UNSAFE.test(a))) return 'the project path contains " % or !, which cmd.exe would expand';
  const cwd = await mkdtemp(path.join(os.tmpdir(), "harness-kit-npx-"));
  try {
    return await new Promise((resolve) => {
      // Windows needs a shell for npx.cmd; quote every argument for it.
      const argv = win ? args.map((a) => `"${a}"`) : args;
      const child = spawn(win ? "npx.cmd" : "npx", argv, { cwd, env: childEnv(process.env), stdio: "inherit", shell: win });
      child.on("error", (err) => resolve(err.code === "ENOENT" ? "npx not found on PATH" : err.message));
      child.on("close", (code, signal) => resolve(code === 0 ? null : `exited with ${signal ?? `code ${code}`}`));
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

// What this machine lacks to carry out `run`, as {problem, fix}, or null.
// Removing an index has no Node range of its own: it only needs npx.
export function missingFor(run) {
  const def = INDEXERS[run.tool];
  if (run.step !== "remove" && !supportsNode(process.versions.node)) {
    return { problem: `${def.name} needs Node ${def.node} and this is Node ${process.versions.node}`, fix: NODE_FIX };
  }
  if (!onPath("npx")) {
    return { problem: `${def.name} needs npx and it is not on PATH`, fix: `${NODE_FIX}, which ships with npx` };
  }
  return null;
}

// null on success, else the reason in words.
export async function runIndex(root, run) {
  const def = INDEXERS[run.tool];
  const missing = missingFor(run);
  // A failed remove already ends with what to do: delete the directory.
  if (missing) return run.step === "remove" ? missing.problem : `${missing.problem}; ${missing.fix}`;
  const failed = await npx(await argsFor(root, def, run.step));
  if (failed) return `npx ${def.pkg} ${failed}`;
  if (run.step === "remove") {
    return (await entryAt(root, def.dir)) === "missing" ? null : `${def.dir} is still there — delete it yourself`;
  }
  return (await entryAt(root, def.built)) === "file" ? null : `finished without writing ${def.built}`;
}
