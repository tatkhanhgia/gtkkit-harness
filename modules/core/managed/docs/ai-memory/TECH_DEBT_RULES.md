# Technical debt rules

## Fix now, record, or decide

| Situation | Action |
|---|---|
| The weakness is inside the current change and cheap to fix | Fix it now. |
| It breaks correctness, security or data safety | Fix it now, or stop and raise it. Do not park it as debt. |
| It is outside the current scope, or the fix needs its own change | Record it in `TECH_DEBT.md`. |
| The "debt" is a deliberate, long-lived trade-off | Write an ADR in `DECISIONS/`. |

Debt is not a plan. An entry does not authorize anyone to start the work.

## Entries

Use the template in `TECH_DEBT.md`. Every field is required:

| Field | Content |
|---|---|
| heading | `### TD-<n>: title`, with `<n>` never reused |
| Status | `open` or `closed` |
| Noted | date the debt was recorded |
| Area | component or path affected |
| Source | where it was found: review, incident, task |
| Problem | what is wrong and what it costs |
| Constraints to preserve | behavior a fix must not break |
| Preferred direction | the intended shape of the fix |
| Closed-by | empty while open; the pull request number, such as `#42`, once closed |

## Closing

Set `Status: closed` and put the number of the pull request that resolved it in
`Closed-by`, such as `#42`. Keep the entry; move old closed entries to
`ARCHIVE/` when the file gets long.

## Baselines and frozen violations

Any baseline, allow-list, suppression file or frozen violation store must point
to a debt entry that says why it exists and when it can be removed. A baseline
that only grows is hidden debt.

List such a store in `.harness/ratchet.json` and name its entry in `debt`:

```json
{ "stores": { "legacy-allowlist": { "path": "config/legacy-allowlist.txt", "debt": "TD-3" } } }
```

A store with content needs an open entry; an empty one needs none. Lines that
are blank or start with `#` are not content. With the `tech-debt` module,
`node .harness/scripts/debt-lint.mjs` checks this and the `Closed-by` rule.
