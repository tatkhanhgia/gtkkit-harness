# Module format (harness-kit v2)

This file is the contract between the installer engine (`src/`) and module
payloads (`modules/`). Module authors and engine code both follow it.

## Layout

```
modules/
  presets.json                 # named selections, see "Presets"
  groups.json                  # picker and `list` groups, see "Groups"
  <id>/
    module.json                # metadata and declarative operations
    managed/<target path>      # files the kit owns (restored on update)
    seeded/<target path>       # starter files the user owns after install
    blocks/<host path>         # text stamped as a marker block into a host file
```

`<id>` matches `^[a-z][a-z0-9-]{1,39}$` and equals the directory name.
`<target path>` is the path relative to the target repository root, for
example `modules/core/managed/docs/ai-memory/README.md` installs
`docs/ai-memory/README.md`. Every file under `managed/`, `seeded/` and
`blocks/` is installed; there is no per-file list to keep in sync.

Two modules must never install the same target path. The registry refuses to
load a module set that violates this.

## module.json

```json
{
  "id": "runtime-hooks",
  "title": "Runtime guard hooks",
  "description": "One sentence a user reads in the TUI.",
  "enforcement": ["hook"],
  "enforcementNote": "What actually blocks or checks, and where. Say 'text only' when nothing does.",
  "required": false,
  "requires": ["core"],
  "skillLinkDirs": [],
  "jsonMerge": []
}
```

| Field | Type | Meaning |
|---|---|---|
| `id`, `title`, `description` | string | Required. Description is one line, English. |
| `enforcement` | array of `text-only` \| `hook` \| `lint` \| `ci` \| `test` | Required, non-empty. `text-only` cannot be combined with another value. |
| `enforcementNote` | string | Required. Names the real mechanism (U5). |
| `required` | boolean | `true` = core: always installed, shown as fixed in the TUI. |
| `requires` | array of ids | Installed automatically with this module; removal of a required-by module is refused. Cycles are refused. |
| `skillLinkDirs` | array of dir paths | Adapter only. For every installed skill `<name>` the engine creates `<dir>/<name>` as a relative symlink to `.agents/skills/<name>`. |
| `jsonMerge` | array of merge ops | See "JSON merge". |
| `params` | array of param specs | Optional. See "Parameters". |
| `index` | `"gitnexus"` | Optional. The engine builds this code index after install. See "Code index". |
| `group` | group id | Optional module only. The group it is listed under in the picker and `list`. See "Groups". |

Unknown fields are refused, so typos fail loudly.

## Parameters

A module may ask the installer for values, for example the root Java package
to check:

```json
"params": [
  { "name": "rootPackage", "prompt": "Root Java package to check",
    "pattern": "^[a-z_][a-z0-9_]*(\\.[a-z_][a-z0-9_]*)*$", "default": "com.example" }
]
```

- `name` matches `^[a-zA-Z][a-zA-Z0-9]{0,39}$`, unique in the module.
  `prompt` is one line. `pattern` is required and anchored; a value that does
  not match is a usage error (exit 2). `default` is optional and must match.
  `suggest` is optional and names a guess the installer reads from the
  repository; the only one is `java-root-package`: from `src/main/java`, the
  directories that each hold one directory and no `.java` file
  (`src/main/java/com/acme/shop/{api,domain}` gives `com.acme.shop`; a class
  directly in `src/main/java` is in no package and is ignored). A guess that
  does not match `pattern` is not used. Install prints
  `note: <module>.<name> = "<value>", found in src/main/java` when it uses one.
- Values come from, highest first: `--param <module>.<name>=<value>`
  (repeatable), `--config` `{"modules": [...], "params": {"<module>": {"<name>": "<value>"}}}`,
  the TUI (a text prompt per param of each newly selected module, prefilled
  with the guess or the default), the value recorded in the manifest, the
  guess, the default. A
  module being installed with a param that has no value from any source is a
  usage error. A `--param` for a module that is not selected is a usage
  error.
- Substitution: `{{param:<name>}}` is replaced in files under `seeded/` only.
  Managed files and blocks stay byte-identical across installs, so drift and
  checksums do not depend on params; a managed script reads the value from
  the seeded file. An unknown `{{param:...}}` in a seeded file is a registry
  error.
- The manifest records the values in `modules[].params`. `update`, `add` and
  `doctor` reuse them. Changing the value of an installed module is not
  supported: edit the seeded file, or `remove` and `add` the module.

## Shared payload contract: the ratchet registry

`.harness/ratchet.json` lists the baselines that may only shrink. It is a JSON
merge file: modules add entries with `set` ops, and the user may add entries
by hand.

```json
{ "stores": {
    "archunit-java": { "path": "src/test/archunit/violation-store", "debt": "TD-3" },
    "my-allowlist":  { "path": "config/legacy-allowlist.txt" } } }
```

- A store is a file or a directory (every regular file under it, recursively).
  Its content is the set of lines over its files; blank lines and lines that
  start with `#` are ignored.
- Growth = a line in the head content that the merge base does not have, per
  file path. Deleting or reordering lines is never growth.
- A module that ships a store owns only `/stores/<id>/path` (one `set` op).
  `approvers` is the user's; no module writes it.
  `debt` is the user's, written by hand: it names the `TECH_DEBT.md` entry
  (`TD-<n>`) that explains the store. A store whose content is not empty must
  have an open debt entry; an empty store needs none.
- The check covers stores registered at the merge base or at head. A store
  registered at the merge base that is gone at head, or whose path changed,
  fails like growth. A store, or a directory above it, that is a symlink fails.
- A change to the top-level `approvers` key between the merge base and head
  is gated like growth. A value at head that is not a valid list still counts
  as a change, not as bad input.
- The approval label is `harness-ratchet-approved`. It counts when the newest
  event for it is an approver adding it. Approvers are read from the `--base`
  commit itself (`pull_request.base.sha` in CI), never from the merge base or
  head: the logins in `approvers` (a non-empty array of GitHub logins,
  case-insensitive; `[bot]` accounts are rejected), or `--approver`
  (`github.repository_owner`) when the key or the file is absent. A list that
  is present but invalid, or a registry that does not parse at that commit,
  fails closed: nobody can approve, and gated pull requests report the field.
  Agents are blocked from naming the label in GitHub commands.
- On an organization-owned repository without a list no login equals the
  owner, so nothing can be approved until a list lands on the base branch.
- `.harness/scripts/debt-lint.mjs` (module `tech-debt`) enforces the debt rule;
  the ratchet itself does not.

## Skills

A skill is any directory `managed/.agents/skills/<name>/` that contains
`SKILL.md`. The installed skill set is the union over installed modules.
`.agents/skills/` is the only editable copy; harness directories hold links.

The desired link set is {link dirs of installed adapters} x {installed
skills}: `<dir>/<name>` is a relative symlink to `.agents/skills/<name>`. A
link belongs to the adapter that declared the dir. Links outside the desired
set are deleted before their skill dir. A real file or dir already at a link
path blocks the install (preflight). Two modules providing the same skill name
are refused by the registry.

## Tiers

- **managed**: kit-owned. `update` rewrites it when missing. Local edits are
  drift: `doctor` reports `FAIL`, `update` and `uninstall` refuse before any
  write. `uninstall`/`remove` deletes it. Exception: a file that was already in
  the project with exactly the module's bytes before the kit first wrote that
  path stays the project's (`preexisting`, see Recovery).
- **seeded**: written once when absent. Never overwritten, never deleted.
- **block**: `blocks/<host>` is wrapped in
  `<!-- harness-kit:begin <id> -->` / `<!-- harness-kit:end <id> -->` and
  prepended to the host file (created if absent). Edits inside the markers are
  drift. Removal strips the block and the separator it added; a host file the
  kit created and that is empty afterwards is deleted.
- **link**: see Skills. A symlink at the path that points elsewhere is drift.
  A link whose target is gone is `WARN broken`; `update` restores it when the
  skill is still installed. A regular file whose bytes equal the recorded
  target (a Windows clone with `core.symlinks=false`) is
  `WARN link-unsupported` with the hint "enable Developer Mode,
  `git config core.symlinks true`, re-checkout"; `update` and `uninstall` may
  replace or delete it. Any other non-link at the path is drift. Copy mode is
  not supported. A link that was already in the project, pointing at the same
  target, stays the project's like a managed file does.

## JSON merge

Merge ops edit JSON files the user may own (`.claude/settings.json`,
`.codex/hooks.json`, `package.json`, `opencode.json`). Each op:

```json
{ "file": ".claude/settings.json", "op": "append",
  "pointer": "/hooks/PreToolUse", "key": "/hooks/0/command",
  "value": { "matcher": "Bash", "hooks": [{ "type": "command", "command": "node guard.mjs" }] },
  "createFile": true, "ifModules": ["claude-code"] }
```

| Field | Meaning |
|---|---|
| `file` | Target path. |
| `op` | `set` (object key) or `append` (array element). |
| `pointer` | RFC 6901 pointer with no numeric or `-` segment. For `set`, the key to set. For `append`, the array. |
| `key` | `append` only, required. Pointer relative to the element whose value identifies the element. `""` = the whole element (plain string arrays such as `opencode.json` `skills`). |
| `value` | Any JSON value. |
| `onConflict` | `set` only. `refuse` (default) or `keep`: when the key already holds a different value, leave it, record it `released` and print a note instead of refusing. For values a project often pins itself, such as a dependency version range. |
| `createFile` | Default `true`. `false` = skip the op when the file is absent (do not create `package.json` in a non-Node repo). |
| `ifModules` | Optional. Op applies only while every listed module is installed. |

Hashes (`valueSha256`, `keySha256`) are sha256 of the canonical JSON form:
object keys sorted by code point, no whitespace (RFC 8785 for the values the
kit writes). Removal therefore never needs the module payload.

Ownership contract:

1. A `set` is identified by `(file, pointer)`. An `append` is identified by
   `(file, pointer, key value)`. No two installed modules may declare the same
   `set` identity or the same `append` identity; the registry refuses.
2. `set` on a key with no manifest record: absent -> write it and own it;
   present and deep-equal -> record `preexisting`, never removed; present and
   different -> conflict, refuse before any write; with `onConflict: "keep"`,
   record `preexisting` and `released` instead, leave the value and print
   `note: kept <file> › <key path> = <value>`.
3. `append`: no element with the same key -> push to the end and own it. An
   element deep-equal to the value -> own one such element (if the kit did
   not write it, record `preexisting`); deep-equal copies are a multiset and the
   kit removes at most one. An element with the same key but a different value
   -> refuse before any write when the kit has no record of it; when the kit
   owns it, `merge-drift`: `doctor` FAIL, `update`/`remove`/`uninstall` refuse before
   any write. Exception: a `preexisting` element belongs to the user, so a later
   edit to it is `WARN merge-released` (rule 8), never merge-drift.
4. Missing parent objects/arrays are created and recorded per file (see
   `mergeFiles`). A created pointer is removed when it is empty and no remaining
   merge record lies under it. A file the kit created is deleted when it is `{}`.
5. Removal: `set` deletes the key only if its value still hashes to the owned
   value. `append` removes one element deep-equal to the owned value.
   `preexisting` and `released` records are dropped from the manifest without
   touching the file.
6. Refuse before any write when a merge file is a symlink or not a regular
   file, is not UTF-8, has a byte-order mark, has comments (JSONC), has
   duplicate object keys, fails to parse, has a non-object root, or a pointer
   crosses a non-container.
7. A rewrite changes only what the operations change: unchanged values keep
   their bytes (layout, indent, line endings, final newline, key order, number
   and string spelling). New content takes the style of the container it joins;
   an empty container the kit fills takes its parent's style, and `{ }` may come
   back as `{}`. Files the kit creates are two-space JSON. All removals and
   additions for one file are applied to one in-memory document, removals
   first. If the edited text does not re-parse deep-equal to that document, the
   whole file is re-serialized instead (detected indent, final newline kept;
   a one-line array is then reflowed, integer-like keys move first and integers
   beyond 2^53 lose precision). Byte-exact restore is not promised for merged
   files; semantic restore is.
8. `doctor`: an owned value that is gone is `WARN merge-missing`; `update` adds
   it back (a `createFile: false` op whose file is gone is skipped instead). A
   `set` value or a `preexisting` element the user changed is
   `WARN merge-released`; the record
   stays with `"released": true`, and ops matching a released record are
   skipped from then on.
9. `update` reconciles: manifest merge records with no current op (the module
   or op left the kit) are removed by rule 5, then current ops are applied.

## Preflight

Before the first write the engine builds the whole plan in memory and refuses,
writing zero bytes, on any of:

- a manifest that is not schema 2, or names a higher `schemaVersion` or an
  unknown `op`;
- a registry error: unknown field, duplicate target path, duplicate skill,
  duplicate merge identity, unknown or cyclic `requires`;
- a symlink in any parent segment of a planned path (the final segment may be
  a symlink only for link-tier paths);
- managed or host-block drift, malformed or duplicate `begin/end <id>` markers,
  markers with no manifest record;
- any merge refusal from rule 3 or 6, or a `set` conflict without
  `onConflict: "keep"`;
- a link-path collision (preflight for links above).

Every refusal is listed, not only the first. Each one names the path
(`package.json › devDependencies › husky`), the value found and the value the
module needs, and what to do: change the value or move the file aside, or
leave out the listed modules (the module itself and every selected module that
requires it; a required module is never listed). In the TUI a refused
selection goes back to the module picker.

### Recovery and files the project already had

If an I/O error happens during execution, recovery relies on write order: the
manifest is written last on install and removed last on uninstall. A run that
creates files, links or directories first writes their paths to
`.harness/journal.json` and deletes it after the manifest. The journal is kit
bookkeeping: it is not listed among the planned actions.

A managed file or link with no manifest record that already holds exactly what
the module would write is then:

- the kit's, when the journal lists it (an interrupted run created it), so
  re-running an interrupted install succeeds and `uninstall` later removes it;
- the project's otherwise: recorded `preexisting`, never rewritten by `update`,
  never removed by `remove` or `uninstall`. Install prints
  `note: <path>: already in the project with module <id>'s content — kept as
  yours; …`, `doctor` prints `WARN kept-yours: <path>`, `remove`/`uninstall`
  print `kept (yours, was there before the kit): <path>`. When a newer module
  copy differs, `update` keeps the project's bytes and prints a note; deleting
  the file and running `update` installs the kit's copy, which is then the
  kit's.

A different file is a collision. The journal records the manifest it started
from; once a later run has written a manifest the journal is ignored and
deleted. An unreadable journal refuses install, add, remove and update with its
path; `uninstall` deletes it unread. Blocks stamped without a manifest record
still refuse; strip them by hand and re-run. JSON merges are not journaled:
values (and a merge target file) an interrupted run wrote are then treated as
the project's and kept by `uninstall`. Manifests written before
`preexisting` existed are read unchanged: a file such an install took over is
the kit's, and `uninstall` removes it. A kit older than `preexisting` ignores
the field, so running such a kit's `uninstall` removes those files too.

Trust boundary: the manifest and the journal are trusted as far as anyone with
write access to the repository is; a journal can only make the kit treat a
file identical to its own as the kit's. `uninstall` deletes a recorded path only when its sha256
still matches and the path stays inside the repository and outside `.git`.

Known limits: a host file or link directory that is itself a symlink (for
example `CLAUDE.md -> AGENTS.md`) is refused. Installed files do not keep an
executable bit, so payload scripts are run through `node`. `npm pack` drops
files named `.gitignore`, so a payload must not ship one.

## Code index

A module with `"index": "gitnexus"` gets a GitNexus index of the project in
`.gitnexus/`. The kit does not write that directory: after the file actions it
runs a command fixed in `src/indexer.mjs`, never one read from a module:

- build or refresh: `npx -y gitnexus@1.6.12 analyze <project> --index-only`,
  plus `--skip-git` when the project has no `.git`. `<project>` is the
  absolute path. `npx` downloads GitNexus from the npm registry and GitNexus
  writes `.gitnexus/`, `.gitnexus/.gitignore`, a line in `.git/info/exclude` and
  its entry in `~/.gitnexus/registry.json` (`GITNEXUS_HOME` moves that one).
- remove: `npx -y gitnexus@1.6.12 remove <project> --force`, which deletes
  `.gitnexus/` and the registry entry. The `.git/info/exclude` line stays.

`npx` runs with the user's environment from a fresh empty temp directory,
never from the project: there it would read the project's `.npmrc` and
`node_modules`, and a cloned repository could choose the code that runs.
When the kit itself was started by `npx --package=<kit> harness-kit`, that
npx's own variables (`npm_config_package`, `npm_config_call`,
`npm_config_local_prefix`, `npm_command`, `npm_lifecycle_*`, `npm_package_*`,
`npm_execpath`, `npm_node_execpath`) are not passed on: the nested `npx` would
take them as its own options. Other `npm_config_*` settings pass through. On
Windows `npx.cmd` needs `cmd.exe`; a project path containing `"`, `%` or `!`
fails the run.

Rules:

1. Ownership is decided before anything runs. No `.gitnexus` and no record:
   the manifest records `{"tool": "gitnexus", "module": "gitnexus"}` and the
   index is built. A `.gitnexus` already there with no record is the
   project's: recorded `preexisting: true`, never built, refreshed or removed;
   install prints a note, `doctor` `WARN kept-yours: .gitnexus`.
2. `install` and `add` build a kit-owned index only when
   `.gitnexus/gitnexus.json` is missing; `update` also refreshes one that is
   present. `remove` of the module and `uninstall` run the remove command on a
   kit-owned index, and only when `.gitnexus` is a directory: a symlink or
   file there is kept with a note.
3. A run that fails (no network, `npx` missing, Node outside
   `^22.18.0 || >=24.11.0`, GitNexus error, no `gitnexus.json` afterwards) does
   not undo the file actions. The command prints `! FAILED`, exits 1, and the
   record stays, so the next `update` builds the index. A failed remove also
   exits 1; the record is already gone, so delete `.gitnexus` by hand. An interrupted run is
   the same. The Node check reads the Node running the kit; `npx` uses the
   `node` on `PATH`.
4. `--dry-run` prints each run as `> run` and runs nothing. The TUI lists runs
   in the plan and asks before running one. Every build or refresh prints that
   GitNexus is third-party, its package and its license. A planned run this
   machine cannot do (Node outside the range, no `npx` on `PATH`) is also a
   note in the plan, with the fix; the plan is not refused.
5. `doctor` reads only: `ok GitNexus index built` or
   `WARN index-missing: .gitnexus`. It does not judge freshness; nothing
   refreshes the index on commit.

## Manifest

`.harness/manifest.json`, schema version 2:

```json
{
  "schemaVersion": 2,
  "kitVersion": "2.0.0",
  "installedAt": "ISO-8601",
  "modules": [{ "id": "core", "params": {} }, { "id": "claude-code", "params": {} }],
  "files": [{ "path": "...", "tier": "managed|seeded", "module": "core", "sha256": "..." },
            { "path": ".husky/commit-msg", "tier": "managed", "module": "commitlint", "sha256": "...", "preexisting": true }],
  "hosts": [{ "path": "AGENTS.md", "module": "core", "blockSha256": "...", "separator": "\n\n", "existed": false }],
  "links": [{ "path": ".claude/skills/ai-memory", "target": "../../.agents/skills/ai-memory", "module": "claude-code" }],
  "merges": [{ "file": "package.json", "module": "drift-lint", "op": "set", "pointer": "/scripts/harness:lint",
               "key": null, "keySha256": null, "valueSha256": "...", "preexisting": false, "released": false }],
  "mergeFiles": [{ "file": "package.json", "fileCreated": false, "createdPointers": [] }],
  "createdDirs": [".harness", ".claude/skills"],
  "indexes": [{ "tool": "gitnexus", "module": "gitnexus" }]
}
```

`params` holds the values of the module's parameters (`{}` when it has none).
`createdDirs` lists directories the kit created; each is removed when empty
after a removal. `preexisting: true` (managed files and links only, absent
otherwise) marks a path the project had before the kit; its `sha256` is the
module's copy, not checked for drift. `indexes` is present only when a
module with `index` is installed (see "Code index").
Optional additive fields do not bump `schemaVersion`. A schema-1 manifest
(harness-kit 0.1.x) is refused with a message telling the user to run
`uninstall` with 0.1.x first.

## Groups

`modules/groups.json` lists the groups in display order:

```json
[{ "id": "agents", "title": "AI agent adapters" }, { "id": "methodology", "title": "Coding methodology" }]
```

An optional module names its group with `"group"`; an unknown id is refused.
A module without one is listed under "Other modules", after every group. A
group with no module is not shown. In the picker, space on a group title
selects or clears the whole group. Adding a module to a group is a one-field
change to its `module.json`; ids, presets and manifests do not change.

## Moved content

A kit release may move a managed file out of a module into another one, for
example a file core shipped into a new optional module, keeping its target
path. A project whose manifest records that file under a module it has, and
which does not have the new owner, keeps the new owner: `update`, `add`,
`remove` and `doctor` treat it as installed, the picker preselects it, and
`update` records it in the manifest with a note. Unchanged bytes are not
rewritten; a file edited locally stops the command as managed drift. Only
`remove <new module>` or a selection that leaves it out removes the file. For
`install --modules`, `--preset` and `--config`, the selection stays the exact
set, so the run says when it leaves out a module that content moved into.

## Presets

`modules/presets.json` maps a name to optional module ids:

```json
{ "minimal": [], "recommended": ["claude-code", "codex", "opencode", "runtime-hooks", "drift-lint", "rules-coding-principles"] }
```

Required modules are always added. `--config <file>` reads
`{ "modules": [...] }` with the same meaning.
