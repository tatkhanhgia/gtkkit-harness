#!/usr/bin/env node
// Fails when a baseline listed in .harness/ratchet.json gained lines, or its
// entry was removed or moved, or the "approvers" list changed, compared with the
// merge base of --base and --head. Who may approve is read from --base itself,
// never from the pull request. Reads committed files only.
// Exit codes: 0 unchanged, shrunk, approved or skipped · 1 failed · 2 bad input.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";

const REGISTRY = ".harness/ratchet.json";
const LABEL = "harness-ratchet-approved";
const GUIDE = "docs/ai-memory/RATCHET.md";
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const USAGE =
  "usage: node .harness/ratchet/ratchet.mjs --base <ref> [--head <ref>] [--format text|github] " +
  "[--label-events <jsonl> --approver <login>]";

class InputError extends Error {}
const bad = (why) => new InputError(`${REGISTRY}: ${why}`);
// GitHub login syntax; "[bot]" accounts cannot match.
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

const git = (...args) =>
  execFileSync("git", ["--literal-pathspecs", ...args], {
    cwd: ROOT, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"],
  }).toString("utf8");

function commitOf(ref) {
  try {
    return git("rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`).trim();
  } catch {
    return null;
  }
}

function mergeBase(a, b) {
  try {
    return git("merge-base", a, b).trim();
  } catch {
    return null;
  }
}

// [{mode, sha, file}] for the paths, relative to ROOT.
function tree(commit, paths, ...flags) {
  if (paths.length === 0) return [];
  return git("ls-tree", ...flags, "-z", commit, "--", ...paths)
    .split("\0")
    .filter(Boolean)
    .map((entry) => {
      const [meta, file] = entry.split(/\t(.*)/s);
      const [mode, , sha] = meta.split(" ");
      return { mode, sha, file };
    });
}

const isRegular = (mode) => mode === "100644" || mode === "100755";

const lines = (sha) =>
  git("cat-file", "blob", sha)
    .split(/\r?\n/)
    .map((text, i) => ({ text, number: i + 1 }))
    .filter(({ text }) => text.trim() !== "" && !text.startsWith("#"));

// The registry at `commit`, parsed; null when there is no registry file.
function readRegistry(commit) {
  const [entry] = tree(commit, [REGISTRY]);
  if (!entry) return null;
  let config;
  try {
    config = JSON.parse(git("cat-file", "blob", entry.sha));
  } catch {
    throw bad("not valid JSON");
  }
  if (!isRegular(entry.mode)) throw bad('expected a file holding {"stores": {...}}');
  return config;
}

// Store id -> path in a parsed registry.
function storesOf(config) {
  const stores = config?.stores ?? {};
  if (typeof stores !== "object" || Array.isArray(stores)) throw bad('expected a file holding {"stores": {...}}');
  const paths = new Map();
  for (const [id, store] of Object.entries(stores)) {
    // An entry with only "debt" is what removing a module leaves behind.
    if (store?.path === undefined) continue;
    const path = typeof store.path === "string" ? store.path.replace(/\/+$/, "") : "";
    if (path.split("/").some((part) => part === "" || part === "." || part === "..")) {
      throw bad(`store "${id}": "path" must be a relative path inside the repository`);
    }
    paths.set(id, path);
  }
  return paths;
}

function compare(base, head, paths) {
  const grown = [];
  const unreadable = [];
  // A symlink above a store would make the store look empty.
  const parents = paths.flatMap((p) => p.split("/").slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join("/")));
  for (const parent of new Set(parents)) {
    if (tree(head, [parent]).some((e) => e.mode === "120000")) unreadable.push(parent);
  }
  const before = new Map(tree(base, paths, "-r").map((e) => [e.file, e]));
  for (const { mode, sha, file } of tree(head, paths, "-r")) {
    if (!isRegular(mode)) unreadable.push(file);
    else if (before.get(file)?.sha !== sha) {
      const old = before.get(file);
      const known = new Set(old && isRegular(old.mode) ? lines(old.sha).map((l) => l.text) : []);
      for (const line of lines(sha)) if (!known.has(line.text)) grown.push({ file, ...line });
    }
  }
  return { grown, unreadable };
}

// {absent}, {logins} (lowercase, sorted, unique) or {invalid: why} for "approvers".
function approverList(config) {
  if (config === null || typeof config !== "object" || !Object.hasOwn(config, "approvers")) return { absent: true };
  const list = config.approvers;
  if (!Array.isArray(list) || list.length === 0) return { invalid: "must be a non-empty list of GitHub logins" };
  const wrong = list.find((login) => typeof login !== "string" || !LOGIN.test(login));
  if (wrong !== undefined) return { invalid: `${JSON.stringify(wrong)} is not a GitHub login` };
  return { logins: [...new Set(list.map((login) => login.toLowerCase()))].sort() };
}

// Equal keys mean the same approvers; an invalid list compares by its raw value.
const approverKey = (config) => {
  const list = approverList(config);
  if (list.absent) return "absent";
  return list.logins ? JSON.stringify(list.logins) : `invalid ${JSON.stringify(config.approvers)}`;
};

// The login whose newest event for the label added it, when that login may approve.
function approvedBy(file, approvers) {
  let events;
  try {
    events = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch (err) {
    throw new InputError(`--label-events ${file}: ${err.message}`);
  }
  const last = events.findLast(
    (e) => e.label?.toLowerCase() === LABEL && (e.event === "labeled" || e.event === "unlabeled"),
  );
  const actor = typeof last?.actor === "string" ? last.actor : "";
  return last?.event === "labeled" && approvers.includes(actor.toLowerCase()) ? actor : null;
}

const escapeData = (s) => s.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
const escapeProperty = (s) => escapeData(s).replaceAll(":", "%3A").replaceAll(",", "%2C");

function report(format, level, message, file, number) {
  if (format === "github") {
    const at = file ? ` file=${escapeProperty(file)}${number ? `,line=${number}` : ""}` : "";
    console.log(`::${level}${at}::${escapeData(message)}`);
  } else {
    const at = file ? `${file}${number ? `:${number}` : ""}: ` : "";
    console.log(`ratchet: ${level}: ${at}${message}`);
  }
}

function parseArgs(argv) {
  const known = ["--base", "--head", "--format", "--label-events", "--approver"];
  const opts = { head: "HEAD", format: "text" };
  for (let i = 0; i < argv.length; i += 2) {
    if (!known.includes(argv[i]) || argv[i + 1] === undefined) throw new InputError(`bad argument: ${argv[i]}\n${USAGE}`);
    opts[argv[i].slice(2)] = argv[i + 1];
  }
  if (opts.format !== "text" && opts.format !== "github") throw new InputError(USAGE);
  if ((opts["label-events"] === undefined) !== (opts.approver === undefined)) {
    throw new InputError(`--label-events and --approver go together\n${USAGE}`);
  }
  return opts;
}

function main(argv) {
  const opts = parseArgs(argv);
  const head = commitOf(opts.head);
  if (!head) throw new InputError(`--head "${opts.head}" is not a commit`);
  const baseTip = opts.base ? commitOf(opts.base) : null;
  const base = baseTip && mergeBase(baseTip, head);
  if (!base) {
    const why = opts.base ? `no merge base with "${opts.base}" (shallow clone?)` : "no --base given";
    report(opts.format, "warning", `skipped, nothing checked: ${why}`);
    return 0;
  }

  let baseConfig = null;
  let baseStores = new Map();
  try {
    const config = readRegistry(base);
    baseStores = storesOf(config);
    baseConfig = config;
  } catch (err) {
    if (!(err instanceof InputError)) throw err;
    report(opts.format, "warning", `merge base ignored: ${err.message}`);
  }
  const headConfig = readRegistry(head);
  const headStores = storesOf(headConfig);
  // A dropped or moved entry would leave the old file unchecked from now on.
  const lost = [...baseStores]
    .filter(([id, path]) => headStores.get(id) !== path)
    .map(([id, path]) =>
      headStores.has(id) ? `store "${id}" moved from ${path} to ${headStores.get(id)}` : `store "${id}" removed (was ${path})`,
    );
  // Lines are compared in the paths of both sides.
  const paths = [...new Set([...baseStores.values(), ...headStores.values()])];
  const { grown, unreadable } = compare(base, head, paths);
  // Who may approve comes from the base branch, so the pull request cannot name itself.
  let tipList;
  try {
    tipList = approverList(readRegistry(baseTip));
  } catch (err) {
    if (!(err instanceof InputError)) throw err;
    tipList = { invalid: `cannot be read (${err.message})` };
  }
  const approvers = tipList.logins ?? (tipList.absent && opts.approver ? [opts.approver.toLowerCase()] : []);
  const by = opts.approver !== undefined ? approvedBy(opts["label-events"], approvers) : null;
  const level = by ? "warning" : "error";
  const listChanged = approverKey(baseConfig) !== approverKey(headConfig);

  for (const file of unreadable) report(opts.format, "error", "a store must be regular files, not links", file);
  for (const message of lost) report(opts.format, level, message, REGISTRY);
  if (listChanged) report(opts.format, level, '"approvers" changed', REGISTRY);
  for (const g of grown) {
    report(opts.format, level, `new baseline line: ${g.text}`, g.file, g.number);
  }
  const gated = [
    grown.length > 0 && `${grown.length} new line(s)`,
    lost.length > 0 && `${lost.length} store(s) removed or moved`,
    listChanged && "approver list changed",
  ].filter(Boolean).join(", ");
  if (gated && tipList.invalid) {
    report(opts.format, "error", `"approvers" on ${opts.base} ${tipList.invalid}, so nobody can approve`, REGISTRY);
  }
  if (gated && by) console.log(`ratchet: ${gated}, approved by ${by}.`);
  else if (gated) {
    console.log(
      `ratchet: FAILED, ${gated}. Fix the problem instead of recording it. ` +
        `If the change is intended, an approver adds the label "${LABEL}" to the pull request: ` +
        `a login in "approvers" on the base branch, or the repository owner when there is no such list (see ${GUIDE}).`,
    );
  } else if (unreadable.length === 0) {
    console.log(`ratchet: ok, no baseline grew (${paths.length} store(s), merge base ${base.slice(0, 12)}).`);
  }
  return unreadable.length > 0 || (gated && !by) ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (err) {
  console.error(`ratchet: ${err instanceof InputError ? err.message : (err.stack ?? err)}`);
  process.exitCode = 2;
}
