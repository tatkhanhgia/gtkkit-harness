# Git safety

These are rules for agents. The optional runtime-hooks module blocks some of
the destructive commands; every other rule is text only.

## Workspace

- Preserve existing work. Never revert, overwrite or delete changes you did not
  make.
- Do not change git config (identity, remotes, hook paths) on your own.
- Never stage secrets: `.env*`, key and certificate files, credential files,
  local configuration. Warn before committing one even when asked.
- Stage files by name, not with `git add -A` or `git add .`.

## Commit

- Commit when the user or the task asks for it, and only when the checks pass.
- Follow the commit style already in the history.
- Prefer a new commit over `--amend`. A commit rejected by a hook did not
  happen: fix the cause and commit again.
- Never bypass hooks or signing (`--no-verify`, `--no-gpg-sign`,
  `commit.gpgsign=false`) unless explicitly asked.

## Push and pull

- Push, merge, release and deploy need explicit approval.
- Work on a branch. Do not push directly to the default or a protected branch.
- Never force push a shared branch.
- Pull or fetch before you push, and resolve conflicts by understanding both
  sides, not by discarding one.

## Version and release

- Do not bump versions, create tags or publish releases unless asked.
- Follow the project's release procedure in `WORKFLOWS.md`.

## Destructive operations

Ask first, and name what would be lost, before `reset --hard`,
`checkout -- <path>` or `restore` on modified files, `clean -f`, `branch -D`,
`stash drop`, or removing a worktree with uncommitted work. Prefer a reversible
alternative such as a temporary commit.

## Worktrees

- Use a separate worktree when several agents or tasks share one repository.
- Keep every write inside the active worktree.
- Do not merge the branch back or remove the worktree while its pull request is
  open.
- Remove a worktree and its branch after the pull request is merged, and only
  if nothing uncommitted or unmerged is left. Judge "merged" from the pull
  request state: `git branch --merged` misses squash merges.
