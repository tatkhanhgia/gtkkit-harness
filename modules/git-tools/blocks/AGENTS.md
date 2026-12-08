## Worktrees and releases

Run parallel tasks in separate worktrees: `node .harness/bin/wt.mjs create
<branch> [base]`, then work inside the printed folder and remove it with
`wt.mjs clean <branch>`. Before tagging or releasing, read
`docs/ai-memory/RELEASE.md`.
