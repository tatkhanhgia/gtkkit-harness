# Governance

Rules for documentation, verification and finishing work.

## Documentation

- Project memory files carry `last_verified: YYYY-MM-DD` front matter. The date
  means "checked against the code on that day", not "last edited". Re-check
  anything older than 90 days before relying on it.
- Every symbol, path and command that memory names must exist. Check before you
  write it.
- One fact lives in one place. Link instead of copying.
- A decision that is hard to reverse gets an ADR in `DECISIONS/`: context,
  decision, consequences, status. To change it, add a new ADR that supersedes
  it.
- Read the current text before editing it, and keep the edit scoped.
- Never put secrets or real credentials in memory files.

## Verification must not distort production design

- Tests and other proof check the agreed contract. They do not define, weaken
  or reshape it.
- Do not change public APIs, schemas, behavior, boundaries, security,
  concurrency or performance only to make testing or mocking easier.
- Do not add test-only hooks, alternate runtime paths or fallback behavior to
  production code.
- A new seam is acceptable only when it is the right long-term design on its
  own.
- When ideal proof is not practical, run the strongest proof that does not
  distort the code, and report it as passed, failed, partial or skipped, with
  the reason and the remaining risk. Never report skipped proof as passed.
- A failing test is obsolete only when the contract it checks was deliberately
  removed.

## No plan references in code

Comments, file names, test names and commit messages do not cite plan phases,
finding numbers, review labels or task-list items. Plans get renumbered and
deleted; the reference then points nowhere.

Explain the invariant or the trade-off itself. Stable external identifiers are
fine: RFC numbers, CVE ids, durable issue ids, symbol names from this codebase.

## Closeout checklist

Before you say a task is done:

- [ ] The change does what was asked and nothing unrelated.
- [ ] The relevant tests and checks ran, and their real result is reported.
- [ ] Anything skipped or unverified is named.
- [ ] Memory that the change made wrong is fixed and re-dated.
- [ ] Deferred weaknesses are recorded in `TECH_DEBT.md`.
- [ ] A recurring or surprising failure is recorded in `FAILURES.md`.
- [ ] No secrets, debug output or temporary files are left behind.
