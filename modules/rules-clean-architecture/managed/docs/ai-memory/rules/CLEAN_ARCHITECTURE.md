# Clean Architecture

Where code goes and what it may depend on. Project-specific layer names and
exceptions belong in your own memory files, not in this one.

## The dependency rule

Source dependencies point inward. Inner code never names anything declared
further out: no import, type, annotation, error class or data shape.

| Layer, inner first | Holds | May depend on |
|---|---|---|
| Domain | business concepts and the invariants that are true in any application | nothing but the language and its basic library |
| Application | one use case per operation; the ports it needs | domain |
| Adapters | controllers, message consumers, repositories, API clients, presenters | application, domain |
| Frameworks and wiring | entry point, dependency construction, configuration, drivers | everything |

## Ports and adapters

- A port is an interface owned by the code that calls it, written in that
  code's words: `OrderRepository.findOpenByCustomer`, not `SqlExecutor.query`.
- An adapter implements a port and translates at the edge. SQL, HTTP, queue and
  file formats stay inside it.
- Driver errors are translated into errors the use case understands.
- Construct adapters in one place (the composition root) and pass them in.

## Boundaries

- Data crosses a boundary as a plain structure owned by the inner side. Do not
  pass request objects, ORM entities or framework types inward.
- Validate untrusted input at the entry adapter. Enforce business invariants in
  the domain, so no entry point can skip them.
- A transaction boundary belongs to the use case; the mechanism that provides
  it belongs to an adapter.
- Between feature modules, call the other module's public entry point. Never
  read its tables or internal classes.

## Checks before you finish

- Can the business rule be tested without a database, network or framework?
- Would replacing the database or the web framework leave domain and
  application code untouched?
- Does any inner file import an outer package?

## Do not overbuild

- A script, prototype or pure CRUD screen does not need four layers. Add a
  boundary when something concrete varies or must be tested apart.
- No interface with one implementation unless it crosses a boundary above.
- No mapping layer that copies identical fields only to look layered.
- Follow the structure the project already has. Changing it is its own task,
  agreed first.
