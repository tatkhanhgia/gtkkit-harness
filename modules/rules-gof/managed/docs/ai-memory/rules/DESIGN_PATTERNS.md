# Design patterns

A pattern is a trade: more indirection in exchange for one specific kind of
change becoming cheap. If that change is not happening, you pay for nothing.

## Before using one

1. Write the plain version first: a function, a `switch`, a constructor call.
2. Name the change that hurts today. "We might need it" is not a change.
3. Prefer a language feature (closure, first-class function, module, iterator,
   union type) over the class structure that imitates it.
4. Name the type after what it does in the domain, not after the pattern.

## When to use, when not to

| Pattern | Use when | Do not use when |
|---|---|---|
| Factory method / abstract factory | the concrete type is chosen at run time, or families of objects must match | there is one type; call the constructor |
| Builder | many optional values, or an object that must be validated before it exists | a few arguments or a language with named arguments |
| Singleton | almost never; construct once at startup and pass it in | you want global access or shared mutable state |
| Adapter | a third-party or legacy interface does not fit the one you need | you own both sides and can change one |
| Facade | callers repeat the same sequence across a subsystem | it only forwards one call |
| Decorator | optional behaviour (cache, retry, logging) stacks around one interface | one fixed behaviour; put it in the function |
| Proxy | access to an object must be lazy, remote or guarded | the caller can do the check directly |
| Composite | a tree where one item and a group are treated alike | the structure is a flat list |
| Strategy | several interchangeable algorithms exist and are picked at run time | two short branches in one place |
| Template method | variants share a fixed sequence with a few steps that differ | composition with passed-in functions says it more simply |
| State | behaviour depends on a mode with real transitions and rules | a boolean or a small enum is enough |
| Observer / event | the sender must not know who reacts | exactly one known receiver; call it, so the flow stays readable |
| Command | actions must be queued, retried, logged or undone | the action runs immediately and only once |
| Chain of responsibility | an ordered, changeable list of handlers | a fixed order that a few lines express |
| Visitor | many operations over a stable set of types | the set of types still changes |

## Signs of overuse

- An interface with one implementation and no test double or boundary.
- A factory that only calls a constructor.
- Following one request takes more than a few files that each do nothing.
- Configuration chooses between options where only one has ever been used.

Remove indirection that stopped earning its place, as its own change.
