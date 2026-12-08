## Architecture

Before adding a module, an external dependency or a call between layers, read
`docs/ai-memory/rules/CLEAN_ARCHITECTURE.md`. Short form: source dependencies
point inward, and business code imports no framework, database or transport.
