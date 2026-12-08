# Coding principles

Mandatory for every change. Prefer the simplest local solution that satisfies
them. `CONVENTIONS.md` holds the project-specific rules.

## Design

- **Single responsibility:** a unit has one reason to change.
- **Open/closed:** add behavior behind an existing abstraction instead of
  editing working code for each new case.
- **Liskov substitution:** a subtype keeps the parent's contract. Prefer
  polymorphism to repeated type checks.
- **Interface segregation:** small interfaces shaped by their callers.
- **Dependency inversion:** high-level flows depend on abstractions at real
  boundaries, not on concrete infrastructure.
- **DRY:** extract substantial repeated logic. Two similar lines are not a
  pattern.
- **KISS:** readable beats clever.
- **YAGNI:** build for the current requirement, not an imagined one.

| Anti-pattern | Symptom |
|---|---|
| God object | one unit owns orchestration, rules and I/O |
| Logic in the entry point | business rules inside a handler, controller or view |
| Leaky abstraction | callers depend on a lower layer's internals |
| Premature abstraction | an interface or factory with one implementation |
| Pass-through layer | a wrapper that only forwards a call |
| Copy-paste variant | near-identical blocks that must change together |
| Swallowed error | an empty catch, or a failure turned into a default |
| Speculative option | a flag or parameter no caller sets |

## Comments

Code says what happens. A comment says why, when the code cannot. These are text
rules; the optional `comment-lint` module warns about a few of them on added
lines.

| Rule id | Rule |
|---|---|
| `COMMENTED_OUT_CODE` | Delete dead code; version control keeps it. |
| `EDITOR_FOLD` | No editor fold or region markers. |
| `PLAN_REFERENCE` | No plan phases, finding numbers or review labels. |
| `CHANGE_NARRATION` | Describe the code, not the edit that produced it. |
| `NON_ENGLISH` | Write comments in English; quote non-English literals. |
| `TRIVIAL_DOC` | No doc comment on an obvious accessor or self-explaining name. |
| `DENSITY` | Do not narrate every step. |
| `VERBOSE` | One or two sentences for a doc comment, one line for a step. |
