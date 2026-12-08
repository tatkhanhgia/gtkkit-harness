# Coding principles

Mandatory for every change. Prefer the simplest local solution that satisfies
them. `CONVENTIONS.md` holds the project-specific rules.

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
