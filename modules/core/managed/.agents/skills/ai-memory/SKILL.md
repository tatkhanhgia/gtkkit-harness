---
name: ai-memory
description: Read and update the project memory in docs/ai-memory. Use before starting unfamiliar work, when debugging, and when you learn something the next session needs.
---

# Project memory

## Reading

1. Open `docs/ai-memory/README.md` for the file map and authority order.
2. Load only the file the task needs. Search `FAILURES.md` by symptom before
   debugging, and `DECISIONS/` by keyword before questioning a design.
3. Treat memory as a past record. Check the code before relying on a claim, and
   say so when they disagree.

## Updating

1. Pick the file from "Where new knowledge goes" in the README. If the fact is
   already recorded, edit that entry.
2. Verify every symbol, path and command you name.
3. Set `last_verified` to today only for a file you actually re-checked.
4. Follow the entry template in `FAILURES.md` and `TECH_DEBT.md`.
5. Do not edit the kit-owned rule files; put project rules in `CONVENTIONS.md`
   or a decision record.

Never store secrets, raw logs, task progress or guesses.
