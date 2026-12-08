# Project memory

Durable knowledge about this repository, readable by any coding agent and any
person. Load only the file the task needs.

## Files

Kit-owned rules. Do not edit them: `update` and `uninstall` refuse to run while
they differ from the kit.

| Need | File |
|---|---|
| Documentation, verification and closeout rules | [GOVERNANCE.md](GOVERNANCE.md) |
| How to write code comments | [COMMENT_RULES.md](COMMENT_RULES.md) |
| Commit, push, branch and worktree rules | [GIT_SAFETY.md](GIT_SAFETY.md) |
| When and how to record technical debt | [TECH_DEBT_RULES.md](TECH_DEBT_RULES.md) |

Optional rule modules add more kit-owned files here; each one adds a pointer to
`AGENTS.md` that names its file.

Project files. They are yours: fill them in and keep them current.

| Need | File |
|---|---|
| What the project is, its parts and boundaries | [PROJECT.md](PROJECT.md) |
| Project-specific naming, patterns and wrong guesses | [CONVENTIONS.md](CONVENTIONS.md) |
| Build, test, run and release commands | [WORKFLOWS.md](WORKFLOWS.md) |
| Lessons from failures that can recur | [FAILURES.md](FAILURES.md) |
| Known debt | [TECH_DEBT.md](TECH_DEBT.md) |

Decisions go in `DECISIONS/`, one file per decision
(`ADR-0001-short-title.md`). Create the folder with the first decision.

## Authority order

When sources disagree, the higher one wins:

1. The user's current instruction.
2. `GOVERNANCE.md` and `GIT_SAFETY.md`.
3. Accepted decisions in `DECISIONS/` (a newer one beats an older one).
4. `CONVENTIONS.md`, `PROJECT.md`, `WORKFLOWS.md`.
5. `COMMENT_RULES.md`, `TECH_DEBT_RULES.md` and the rules optional modules add,
   the general defaults. A project rule replaces one of them when it names the
   rule it replaces.
6. Everything else. `FAILURES.md` and `TECH_DEBT.md` are records, not rules.

If two sources at the same level disagree, ask instead of choosing silently.
The code and the running system show what is true now; memory that contradicts
them is stale and gets fixed.

## Where new knowledge goes

| You learned | Put it in |
|---|---|
| a rule that outlives any one feature | `CONVENTIONS.md` |
| a fact about structure or boundaries | `PROJECT.md` |
| a command or procedure | `WORKFLOWS.md` |
| why something failed and how to avoid it | `FAILURES.md` |
| a weakness you are not fixing now | `TECH_DEBT.md` |
| a choice that is hard to reverse | a new file in `DECISIONS/` |
| a repeatable multi-step task | a skill in `.agents/skills/` |

Task progress, scratch notes and logs do not belong here.

## Keeping it orderly as the project grows

- State a fact once and link to it from everywhere else.
- Keep `CONVENTIONS.md` and `PROJECT.md` about patterns. Details of one feature
  go in a lesson or a decision.
- When a file passes about 300 lines, move a topic into its own file in a
  subfolder and leave a one-line pointer behind.
- Move superseded material to `ARCHIVE/`. Nothing in `ARCHIVE/` is current
  guidance.
- Fix memory in the same change that makes it wrong.
