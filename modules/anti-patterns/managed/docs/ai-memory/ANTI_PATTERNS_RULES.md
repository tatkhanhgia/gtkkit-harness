# Anti-pattern ledger rules

`anti-patterns.yaml` lists mistakes this project has made and should not make
again. `node .harness/scripts/anti-pattern-reminders.mjs` shows the entries
whose `paths` match your changes. It never fails a build.

## Admission

Add an entry only when both are true:

1. The mistake got as far as review or production.
2. It is a class, not one bug. A second instance extends the existing entry.

## Fields

| Field | Content |
|---|---|
| `id` | short, stable, kebab case |
| `title` | the mistake in one line |
| `status` | `candidate` (reminder only), `gated` (a test or lint now fails on it), `accepted` (known risk, no check) |
| `added` | date |
| `paths` | globs where instances live: `*` within a folder, `**` across folders |

Keep `paths` narrow. An entry that matches every change is noise nobody reads.

## Retire

Review the ledger regularly. Remove an entry when a gate fully covers it, when
the code it describes is gone, or when no useful check or reminder can be
written. Prefer turning an entry into a gate over keeping it as a reminder: a
test, then a lint rule, then a search in CI. A gated entry is no longer
reminded.
