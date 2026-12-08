#!/usr/bin/env node
// harness-kit CLI: install modules from modules/<id>/ into a repository.
//
// Invariants:
// - No eval. The only commands run are the index tools in indexer.mjs, after
//   the file actions, for a module that declares "index".
// - Every command plans first and writes nothing when the plan holds a refusal
//   (drift, unsafe path, unparseable or conflicting JSON, bad manifest).
// - Seeded files are user-owned: created once, never overwritten or deleted.
// - Symlinks are refused on every managed path; link-tier paths may be symlinks
//   in their final segment only.
// - Exit codes: 0 success, 1 refused or failed, 2 usage error.

import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { diagnose } from "./doctor.mjs";
import { KitError, UsageError } from "./errors.mjs";
import { execute } from "./execute.mjs";
import { INDEXERS, describeRun, missingFor, runIndex } from "./indexer.mjs";
import { ensureTargetDir } from "./fsafe.mjs";
import { installedIds, readManifest } from "./manifest.mjs";
import { planReconcile } from "./planner.mjs";
import { onPath } from "./prereq.mjs";
import { MANIFEST_REL, desiredState, loadRegistry } from "./registry.mjs";
import { keptModules, leftOutNotes, resolveParams, resolveSelection } from "./selection.mjs";
import { GUESSES, suggestParams } from "./suggest.mjs";
import { chooseInteractively } from "./tui.mjs";

const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

const USAGE = `harness-kit v${VERSION} — modular agent harness installer

Usage: harness-kit <command> [options]

Commands:
  install       install or reconcile modules (alias: init)
  add <id...>   add modules to an installed repository
  remove <id...>  remove modules
  update        refresh installed modules; restore missing files
  doctor        report drift, gaps and path safety (read-only)
  uninstall     remove everything the kit manages; keeps user content
  list          show available and installed modules

Selection (install; at most one; required modules are always included):
  --modules a,b    these optional modules ("" = required only)
  --preset <name>  a preset from the kit
  --config <file>  JSON file: {"modules": ["a"], "params": {"a": {"name": "value"}}}
  (none)           interactive picker; needs a terminal

Module parameters (install, add, update):
  --param <module>.<name>=<value>   repeatable; wins over --config, the picker,
                   the installed value and the module default. An installed
                   value cannot be changed.

Options:
  --dir <path>   target project directory (default: current directory)
  --dry-run      print the planned actions, write nothing
  --yes          do not ask for confirmation in the picker
  --help, -h     show this help
  --version      show version

Exit codes: 0 success · 1 refused or problem found · 2 usage error`;

const loadModules = () =>
  loadRegistry(process.env.HARNESS_KIT_MODULES_DIR || fileURLToPath(new URL("../modules/", import.meta.url)));

// What this machine lacks for the plan, said before anything is written. Notes,
// never refusals: the files install without any of it.
function missingNotes(ids, runs) {
  const notes = [];
  for (const r of runs) {
    const missing = missingFor(r);
    if (!missing) continue;
    const { name, dir } = INDEXERS[r.tool];
    notes.push(
      r.step === "remove"
        ? `${missing.problem}, so the index will not be removed: delete ${dir} yourself.`
        : `${missing.problem}, so the files will be installed but the ${name} index will not be built: ` +
            `${missing.fix}, then run \`harness-kit update\`.`,
    );
  }
  if (ids.length > 0 && !onPath("git")) {
    notes.push(
      "git is not on PATH, so any installed hook or script that calls git will not work until you install it " +
        "(macOS: `xcode-select --install`, elsewhere: https://git-scm.com/downloads).",
    );
  }
  return notes;
}

// `sources` carries the --param and --config values; `answers` the picker's.
// `refresh` rebuilds indexes the kit owns (update).
const planFor = (root, manifest, registry, sources = {}, refresh = false) => async (ids, answers) => {
  const suggested = registry ? await suggestParams(root, registry, ids) : {};
  const { values, guessed } = resolveParams(registry, ids, { ...sources, manifest, answers, suggested });
  const plan = await planReconcile(root, manifest, desiredState(registry, ids, values), VERSION, { refresh });
  for (const key of guessed) {
    const [id, name] = key.split(".");
    const { from } = GUESSES[registry.modules.get(id).params.find((p) => p.name === name).suggest];
    plan.notices.unshift(`${key} = "${values[id][name]}", found in ${from} (to change it: --param ${key}=<value>)`);
  }
  plan.notices.push(...missingNotes(ids, plan.runs));
  return plan;
};

async function openTarget(opts, { mustBeInstalled = false } = {}) {
  const root = await ensureTargetDir(opts.dir);
  const manifest = await readManifest(root);
  if (mustBeInstalled && !manifest) {
    throw new KitError(`not installed: ${MANIFEST_REL} not found — run install first`);
  }
  return { root, manifest };
}

const header = (root, name, opts) => `harness-kit ${name}${opts.dryRun ? " (dry-run)" : ""} → ${root}`;

function describe(a) {
  const sym = ["delete", "unlink", "rmdir"].includes(a.type) ? "-" : "~";
  return `  ${sym} ${a.type.padEnd(6)} ${a.path}  (${a.note})`;
}

// Print the plan and, unless it is refused or a dry run, apply it.
async function finish(root, name, plan, opts, notes = []) {
  const out = [header(root, name, opts), ...notes.map((n) => `  ${n}`)];
  if (plan.refusals.length > 0) {
    for (const r of plan.refusals) out.push(`! REFUSED  ${r}`);
    out.push("no changes made.");
    console.log(out.join("\n"));
    return 1;
  }
  const shown = plan.actions.filter((a) => !a.internal);
  const runs = plan.runs ?? [];
  if (shown.length === 0 && runs.length === 0) out.push("  (no actions — already in the desired state)");
  else out.push(...shown.map(describe));
  for (const r of runs) out.push(`  > run    ${await describeRun(root, r)}`);
  if (plan.keptSeeded?.length) out.push(`  kept (user-owned, never removed): ${plan.keptSeeded.join(", ")}`);
  if (plan.keptYours?.length) out.push(`  kept (yours, was there before the kit): ${plan.keptYours.join(", ")}`);
  for (const n of plan.notices ?? []) out.push(`  note: ${n}`);
  if (opts.dryRun) {
    const ran = runs.length > 0 ? ` and ${runs.length} run(s)` : "";
    out.push(`dry-run: ${shown.length} action(s)${ran} planned, nothing written or run.`);
    console.log(out.join("\n"));
    return 0;
  }
  console.log(out.join("\n"));
  const done = await execute(root, plan.actions);
  console.log(`done: ${done} action(s).`);
  // The files are in place whatever a run does; a failure is reported, not undone.
  let failed = 0;
  for (const r of runs) {
    const why = await runIndex(root, r);
    if (!why) {
      console.log(`done: ${await describeRun(root, r)}`);
      continue;
    }
    failed += 1;
    const retry =
      r.step === "remove"
        ? " — the kit no longer tracks it; delete the index directory yourself"
        : " — the files are installed; to build the index, run update again once that is fixed";
    console.log(`! FAILED  ${r.step} ${r.tool} index: ${why}${retry}`);
  }
  return failed > 0 ? 1 : 0;
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

async function readConfig(file) {
  let config;
  try {
    config = JSON.parse(await readFile(file, "utf8"));
  } catch (err) {
    throw new UsageError(`--config ${file}: ${err.code === "ENOENT" ? "file not found" : err.message}`);
  }
  const { modules, params = {} } = config ?? {};
  if (!Array.isArray(modules) || !modules.every((m) => typeof m === "string")) {
    throw new UsageError(`--config ${file}: expected {"modules": ["id", ...]}`);
  }
  const isValues = (v) => isObject(v) && Object.values(v).every((x) => typeof x === "string");
  if (!isObject(params) || !Object.values(params).every(isValues)) {
    throw new UsageError(`--config ${file}: "params" must be {"<module>": {"<name>": "<value>"}}`);
  }
  return { chosen: modules, config: params };
}

async function flagSelection(registry, opts) {
  if (opts.modules !== undefined) return { chosen: opts.modules.split(",").map((s) => s.trim()).filter(Boolean) };
  if (opts.config !== undefined) return readConfig(opts.config);
  if (!Object.hasOwn(registry.presets, opts.preset)) {
    const known = Object.keys(registry.presets).join(", ") || "none";
    throw new UsageError(`unknown preset: ${opts.preset} (available: ${known})`);
  }
  return { chosen: registry.presets[opts.preset] };
}

async function cmdInstall(opts) {
  const interactive = opts.selectors.length === 0;
  if (interactive && !(process.stdin.isTTY && process.stdout.isTTY)) {
    throw new UsageError("no terminal for the interactive picker — pass --preset, --modules or --config");
  }
  const { root, manifest } = await openTarget(opts);
  const registry = await loadModules();
  let plan;
  if (interactive) {
    plan = await chooseInteractively({
      root,
      registry,
      manifest,
      planFor: planFor(root, manifest, registry, { flags: opts.params }),
      suggest: (ids) => suggestParams(root, registry, ids),
      flags: opts.params,
      yes: opts.yes,
      dryRun: opts.dryRun,
    });
  } else {
    const { chosen, config } = await flagSelection(registry, opts);
    const sources = { flags: opts.params, config };
    const ids = resolveSelection(registry, chosen);
    plan = await planFor(root, manifest, registry, sources)(ids);
    plan.notices = [...(plan.notices ?? []), ...leftOutNotes(registry, manifest, ids)];
  }
  return plan ? finish(root, "install", plan, opts) : 0;
}

async function cmdAdd(opts) {
  if (opts.args.length === 0) throw new UsageError("add needs at least one module id");
  const { root, manifest } = await openTarget(opts, { mustBeInstalled: true });
  const registry = await loadModules();
  const kept = keptModules(registry, manifest);
  const ids = resolveSelection(registry, [...kept.ids, ...opts.args]);
  return finish(root, "add", await planFor(root, manifest, registry, { flags: opts.params })(ids), opts, kept.notes);
}

async function cmdRemove(opts) {
  if (opts.args.length === 0) throw new UsageError("remove needs at least one module id");
  const { root, manifest } = await openTarget(opts, { mustBeInstalled: true });
  const registry = await loadModules();
  const installed = [...installedIds(manifest), ...keptModules(registry, manifest).moved];
  const remaining = installed.filter((id) => !opts.args.includes(id));
  const refusals = [];
  for (const id of opts.args) {
    if (!installed.includes(id)) {
      if (!registry.modules.has(id)) throw new UsageError(`unknown module: ${id}`);
      refusals.push(`${id}: not installed`);
      continue;
    }
    if (registry.modules.get(id)?.required) refusals.push(`${id}: required module — use uninstall to remove the kit`);
    const dependents = remaining.filter((other) => registry.modules.get(other)?.requires.includes(id));
    if (dependents.length > 0) refusals.push(`${id}: required by ${dependents.join(", ")} — remove those too`);
  }
  if (refusals.length > 0) return finish(root, "remove", { refusals, actions: [] }, opts);
  const kept = keptModules(registry, manifest, opts.args);
  const plan = await planFor(root, manifest, registry)(resolveSelection(registry, kept.ids));
  return finish(root, "remove", plan, opts, kept.notes);
}

async function cmdUpdate(opts) {
  const { root, manifest } = await openTarget(opts, { mustBeInstalled: true });
  const registry = await loadModules();
  const kept = keptModules(registry, manifest);
  const ids = resolveSelection(registry, kept.ids);
  const plan = await planFor(root, manifest, registry, { flags: opts.params }, true)(ids);
  return finish(root, "update", plan, opts, kept.notes);
}

// Needs no module payload: the manifest is enough to remove what was installed.
async function cmdUninstall(opts) {
  const { root, manifest } = await openTarget(opts);
  if (!manifest) throw new KitError(`not installed: ${MANIFEST_REL} not found — nothing to uninstall`);
  return finish(root, "uninstall", await planFor(root, manifest, null)([]), opts);
}

// For doctor's merge-missing hint only, so an unusable modules/ is not an error.
async function neverCreateOps(manifest) {
  try {
    const registry = await loadModules();
    const { ids } = keptModules(registry, manifest);
    return desiredState(registry, ids).ops.filter((op) => !op.createFile);
  } catch {
    return [];
  }
}

async function cmdDoctor(opts) {
  const root = await ensureTargetDir(opts.dir);
  console.log(`harness-kit doctor → ${root}${opts.dryRun ? " (dry-run: doctor never writes)" : ""}`);
  let manifest;
  try {
    manifest = await readManifest(root);
  } catch (err) {
    if (!(err instanceof KitError)) throw err;
    console.log(`FAIL  ${err.message}`);
    return 1;
  }
  if (!manifest) {
    console.log(`FAIL  not installed: ${MANIFEST_REL} not found in ${root}`);
    return 1;
  }
  const { lines, failed } = await diagnose(root, manifest, await neverCreateOps(manifest));
  console.log(lines.join("\n"));
  return failed ? 1 : 0;
}

async function cmdList(opts) {
  const { root, manifest } = await openTarget(opts);
  const registry = await loadModules();
  const installed = new Set(installedIds(manifest));
  const width = Math.max(...[...registry.modules.keys()].map((id) => id.length));
  console.log(`harness-kit list → ${root}   ([x] = installed)`);
  const row = (m) => {
    const tags = [m.enforcement.join(", "), ...(m.required ? ["required"] : [])].join("; ");
    return `  [${installed.has(m.id) ? "x" : " "}] ${m.id.padEnd(width)}  (${tags})  ${m.description}`;
  };
  const sections = [
    { title: "Always installed", ids: [...registry.modules.values()].filter((m) => m.required).map((m) => m.id) },
    ...registry.groups,
  ];
  for (const { title, ids } of sections.filter((s) => s.ids.length > 0)) {
    console.log(`${title}:`);
    for (const id of ids) console.log(row(registry.modules.get(id)));
  }
  const gone = [...installed].filter((id) => !registry.modules.has(id));
  if (gone.length > 0) console.log("No longer in the kit:");
  for (const id of gone) console.log(`  [x] ${id.padEnd(width)}  (no longer in the kit)`);
  return 0;
}

const SELECTORS = ["--modules", "--preset", "--config"];
const VALUE_OPTIONS = ["--dir", "--param", ...SELECTORS];

// "<module>.<name>=<value>" into params[module][name].
function addParam(params, text) {
  const match = /^([^.=]+)\.([^=]+)=(.*)$/s.exec(text);
  if (!match) throw new UsageError(`--param expects <module>.<name>=<value>, got "${text}"`);
  const [, id, name, value] = match;
  params[id] = { ...params[id], [name]: value };
}

function parseArgs(argv) {
  const opts = { dir: process.cwd(), dryRun: false, yes: false, selectors: [], params: {}, args: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (VALUE_OPTIONS.includes(a)) {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`${a} requires a value`);
      if (a === "--param") addParam(opts.params, value);
      else opts[a.slice(2)] = value;
      if (SELECTORS.includes(a)) opts.selectors.push(a);
    } else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--yes") opts.yes = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else if (a === "--version") opts.version = true;
    else if (a.startsWith("-")) throw new UsageError(`unknown option: ${a}`);
    else opts.args.push(a);
  }
  return opts;
}

const COMMANDS = {
  install: cmdInstall,
  init: cmdInstall,
  add: cmdAdd,
  remove: cmdRemove,
  update: cmdUpdate,
  doctor: cmdDoctor,
  uninstall: cmdUninstall,
  list: cmdList,
};

async function main(argv) {
  const opts = parseArgs(argv);
  if (opts.version) {
    console.log(`harness-kit v${VERSION}`);
    return 0;
  }
  const name = opts.args.shift();
  if (opts.help || name === undefined) {
    console.log(USAGE);
    return opts.help ? 0 : 2;
  }
  if (!Object.hasOwn(COMMANDS, name)) throw new UsageError(`unknown command: ${name}`);
  const command = COMMANDS[name];
  if (command !== cmdAdd && command !== cmdRemove && opts.args.length > 0) {
    throw new UsageError(`unexpected extra arguments: ${opts.args.join(" ")}`);
  }
  if (opts.selectors.length > 0 && command !== cmdInstall) {
    throw new UsageError(`${opts.selectors[0]} only applies to install`);
  }
  if (Object.keys(opts.params).length > 0 && ![cmdInstall, cmdAdd, cmdUpdate].includes(command)) {
    throw new UsageError("--param only applies to install, add and update");
  }
  if (opts.selectors.length > 1) throw new UsageError(`use only one of ${SELECTORS.join(", ")}`);
  return command(opts);
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (err) {
  if (err instanceof UsageError) {
    console.error(`harness-kit: ${err.message}\n`);
    console.error(USAGE);
    process.exitCode = 2;
  } else if (err instanceof KitError) {
    console.error(`harness-kit: ${err.message}`);
    process.exitCode = 1;
  } else {
    console.error(`harness-kit: unexpected error: ${err?.stack ?? err}`);
    process.exitCode = 1;
  }
}
