// Pure selection rules shared by the flags, the TUI and add/remove/update.

import { UsageError } from "./errors.mjs";
import { installedIds } from "./manifest.mjs";
import { paramMatches } from "./registry.mjs";

// Required modules + chosen ones + their "requires" closure, in registry order.
export function resolveSelection(registry, chosen) {
  const ids = new Set();
  const visit = (id) => {
    const mod = registry.modules.get(id);
    if (!mod) throw new UsageError(`unknown module: ${id}`);
    if (ids.has(id)) return;
    ids.add(id);
    mod.requires.forEach(visit);
  };
  for (const m of registry.modules.values()) if (m.required) visit(m.id);
  chosen.forEach(visit);
  return [...registry.modules.keys()].filter((id) => ids.has(id));
}

// Values for every param of the selected modules, highest source first:
// --param, --config, picker answers, manifest, a guess from the repository that
// matches the pattern, default. `flags`, `config`, `answers` and `suggested` are
// {module: {name: value}}. `guessed` lists the "<module>.<name>" set by a guess.
export function resolveParams(
  registry,
  ids,
  { manifest = null, flags = {}, config = {}, answers = {}, suggested = {} } = {},
) {
  for (const [source, given] of [["--param", flags], ["--config params", config]]) {
    for (const [id, values] of Object.entries(given)) {
      if (!ids.includes(id)) throw new UsageError(`${source}: module "${id}" is not selected`);
      for (const name of Object.keys(values)) {
        if (!registry.modules.get(id).params.some((p) => p.name === name)) {
          throw new UsageError(`${source}: module "${id}" has no parameter "${name}"`);
        }
      }
    }
  }
  const recorded = Object.fromEntries((manifest?.modules ?? []).map((m) => [m.id, m.params]));
  const out = {};
  const guessed = [];
  for (const id of ids) {
    out[id] = {};
    for (const spec of registry.modules.get(id).params) {
      const key = `${id}.${spec.name}`;
      const from = (source) => (Object.hasOwn(source[id] ?? {}, spec.name) ? source[id][spec.name] : undefined);
      const given = from(flags) ?? from(config) ?? from(answers) ?? from(recorded);
      const guess = from(suggested);
      const useGuess = given === undefined && guess !== undefined && paramMatches(spec, guess);
      if (useGuess) guessed.push(key);
      const value = given ?? (useGuess ? guess : spec.default);
      if (value === undefined) {
        throw new UsageError(`${key} has no value — pass --param ${key}=<value> (install, add or update)`);
      }
      if (!paramMatches(spec, value)) {
        throw new UsageError(`${key}: "${value}" does not match ${spec.pattern}`);
      }
      const old = from(recorded);
      if (old !== undefined && old !== value) {
        throw new UsageError(
          `${key} is already "${old}"; changing it is not supported — edit the seeded file, or remove and add the module`,
        );
      }
      out[id][spec.name] = value;
    }
  }
  return { values: out, guessed };
}

// A kit file the project has, now shipped by a module it does not have: the
// kit moved that content out of an installed module. Returns those modules.
function movedInto(registry, manifest, installed) {
  const moved = [];
  for (const f of manifest.files) {
    if (f.tier !== "managed" || f.preexisting) continue;
    const owner = [...registry.modules.values()].find((m) => m.managed.has(f.path));
    if (owner && owner.id !== f.module && !installed.includes(owner.id) && !moved.includes(owner.id)) {
      moved.push(owner.id);
    }
  }
  return moved;
}

// What an installed project keeps when the kit changes: its modules this kit
// still ships, plus each module that now ships kit content the project already
// has, so an upgrade never drops rules it had. `dropping` lists the modules a
// remove takes out.
export function keptModules(registry, manifest, dropping = []) {
  const installed = installedIds(manifest);
  const gone = installed.filter((id) => !registry.modules.has(id) && !dropping.includes(id));
  const moved = movedInto(registry, manifest, installed).filter((id) => !dropping.includes(id));
  const notes = [];
  if (gone.length) notes.push(`no longer in the kit, removing: ${gone.join(", ")}`);
  for (const id of moved) notes.push(`kit content moved into module ${id}, kept installed — to drop it: harness-kit remove ${id}`);
  const ids = installed.filter((id) => registry.modules.has(id) && !dropping.includes(id));
  return { ids: [...ids, ...moved], moved, notes };
}

// For install, whose selection is the exact set: what leaving out a module that
// kit content moved into does.
export function leftOutNotes(registry, manifest, ids) {
  const moved = manifest ? keptModules(registry, manifest).moved : [];
  return moved
    .filter((id) => !ids.includes(id))
    .map((id) => `kit content moved into module ${id}, which this selection leaves out and removes — add ${id} to keep it`);
}

// The label carries the id: refusals and --modules name modules by id.
// `groups` maps each group title to its options, in display order.
export function tuiModel(registry) {
  const entry = (m) => ({ value: m.id, label: `${m.title} [${m.id}]`, hint: m.enforcement.join(", ") });
  const all = [...registry.modules.values()];
  return {
    required: all.filter((m) => m.required).map(entry),
    groups: Object.fromEntries(registry.groups.map((g) => [g.title, g.ids.map((id) => entry(registry.modules.get(id)))])),
  };
}

// Optional modules the project keeps, or the "recommended" preset on a fresh repo.
export function initialChoices(registry, manifest) {
  const ids = manifest ? keptModules(registry, manifest).ids : (registry.presets.recommended ?? []);
  return ids.filter((id) => registry.modules.get(id)?.required === false);
}

export function planSummary(registry, oldIds, newIds, picked, actions) {
  const added = newIds.filter((id) => !oldIds.includes(id));
  const removed = oldIds.filter((id) => !newIds.includes(id));
  const pulled = newIds.filter((id) => !picked.includes(id) && !registry.modules.get(id).required);
  const lines = [];
  if (added.length) lines.push(`add modules:    ${added.join(", ")}`);
  if (removed.length) lines.push(`remove modules: ${removed.join(", ")}`);
  if (!added.length && !removed.length) lines.push("modules unchanged");
  if (pulled.length) lines.push(`needed by your selection: ${pulled.join(", ")}`);
  const counts = new Map();
  for (const a of actions) {
    if (a.note !== "manifest") counts.set(a.type, (counts.get(a.type) ?? 0) + 1);
  }
  const text = [...counts].map(([type, n]) => `${n} ${type}`).join(", ");
  lines.push(`file actions:   ${text || "none"}`);
  return lines;
}
