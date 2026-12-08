# Ratchet: baselines that only shrink

A baseline is a committed list of known problems, such as a frozen violation
store or an allow list. The ratchet lets it shrink and stops it growing.
Removing a store from the registry, or changing its `path`, fails the check as
well, because the old file would no longer be watched. Removing a module that
ships a store counts too. So does changing the `approvers` list.

## Register a baseline

Add it to `.harness/ratchet.json`:

```json
{ "stores": { "legacy-allowlist": { "path": "config/legacy-allowlist.txt", "debt": "TD-3" } } }
```

- `path` is a file, or a directory (every file under it). One entry per line;
  blank lines and lines that start with `#` are ignored.
- `debt` names the `TECH_DEBT.md` entry that explains a store that is not empty.
  The ratchet does not check it; the `tech-debt` module
  (`.harness/scripts/debt-lint.mjs`) does, if you install it.
- A module that ships a store adds its own `path`; you add `debt`.

## Check locally

```sh
node .harness/ratchet/ratchet.mjs --base origin/main
```

It compares committed files: `HEAD` (or `--head <ref>`) against the merge base.
A line counts as new when the same file did not have it, so renaming a file or
editing a line counts too. Deleting and reordering lines never does.

## When it fails

Fix the new problem. That is the normal answer.

If the change is really intended, explain why in the pull request and ask an
approver to add the label `harness-ratchet-approved`. Only a label added by an
approver counts. Agents must not set it.

The label stays valid for later pushes to the same pull request, including
pushes that change the `approvers` list. The approver removes it when new
commits need another look.

## Who approves

Approvers are read from the base branch, never from the pull request, so a pull
request cannot add itself. In CI that is the base commit of the pull request.

```json
{ "stores": { ... }, "approvers": ["alice", "bob"] }
```

- `approvers` is a non-empty list of GitHub logins, matched without regard to
  case. Bot accounts (`name[bot]`) are not accepted.
- With the list, only those logins count; the repository owner does not, unless
  listed.
- Without the key, or without the file, the repository owner is the approver.
- A list that is not a list of logins, or a `.harness/ratchet.json` on the base
  branch that is not valid JSON, lets nobody approve. The check names the field
  when a pull request needs approval.
- Changing the list is itself gated, and approved by the list on the base
  branch.

On a repository owned by an organization there is no owner login, so add the
list first. That pull request changes the list and nobody can approve it yet:
an administrator merges it over the failed check, if your branch rules allow
that, or someone allowed to push commits it straight to the base branch.

## Refreeze

Regenerate the baseline with the tool that owns it, review the diff and commit
it. A diff that only removes lines needs no approval. The first freeze of a new
baseline adds lines, so it needs the label.

## Limits

- A pull request can edit the check or its workflow. Require review for
  `.harness/` and `.github/`.
- On a repository owned by an organization with no `approvers` list, the
  label never counts. See "Who approves".
- A broken list on the base branch blocks every approval until a fix lands
  there. The fix changes the list, so an administrator merges it over the
  failed check, or someone allowed to push commits it to the base branch.
- A renamed GitHub account stops matching until the list is updated.
- Re-running an old job reuses the base commit it started with, so an approver
  removed on the base branch since then still counts. A new push, or turning on
  "Require branches to be up to date before merging", reads the list again.
