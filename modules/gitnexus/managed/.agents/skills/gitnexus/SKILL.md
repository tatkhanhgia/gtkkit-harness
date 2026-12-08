---
name: gitnexus
description: Use before editing, renaming or debugging code in a repository indexed by GitNexus, to find definitions, callers and what a change can break.
---

# GitNexus

GitNexus builds a graph of the code: symbols, who calls them and the flows that
cross files. It is a third-party tool under the PolyForm Noncommercial 1.0.0
license; confirm your project may use it.

## The index

harness-kit built the index in `.gitnexus/` when it installed this skill.
GitNexus keeps that folder out of commits. Nothing refreshes it on commit, and a
stale index gives stale answers, so refresh it after large changes:

```sh
npx -y gitnexus@1.6.12 analyze . --index-only
```

Always pass `--index-only`. A plain `analyze` also rewrites `AGENTS.md`,
`CLAUDE.md` and skill folders, which this project manages itself. In a folder
without `.git`, add `--skip-git`.

## Before you edit

| Question | MCP tool | CLI |
|---|---|---|
| Where is the code for a behavior? | `query` | `npx -y gitnexus@1.6.12 query "<words>"` |
| Who calls this, what does it call? | `context` | `npx -y gitnexus@1.6.12 context <name>` |
| What depends on it? | `impact` | `npx -y gitnexus@1.6.12 impact <name>` |

1. Find the symbol with `query`.
2. Read its callers and callees with `context`.
3. Run `impact` before changing a signature, a shared type or behavior others
   depend on. Tell the user when many callers or an important flow is affected.
4. Confirm in the source. The graph misses reflection, dynamic dispatch,
   generated code and configuration wiring.

No index or no tool: say so and search the source instead.
