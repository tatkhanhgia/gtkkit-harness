# Agent assets

## Skills

`.agents/skills/<name>/SKILL.md` is the only editable copy of a skill. Harness
folders such as `.claude/skills/` and `.codex/skills/` hold relative symlinks
to it, created by harness-kit for the installed adapter modules. Never edit
through a copy and never replace a link with a folder.

To add a skill:

1. Create `.agents/skills/<name>/SKILL.md` with front matter:

   ```markdown
   ---
   name: <name>
   description: What it does and when an agent should use it.
   ---
   ```

   `name` must equal the folder name. Use lowercase letters, digits and
   hyphens.
2. Keep the body short and put long material in files beside it.
3. For each harness folder you use, add the link from the repository root:

   ```sh
   ln -s ../../.agents/skills/<name> .claude/skills/<name>
   ```

   harness-kit creates links only for the skills it installs.

## Sub-agent definitions

Sub-agent definitions use a different format in each harness, so they live in
that harness's own folder (for example `.claude/agents/` or `.codex/agents/`).
Keep them thin: point to `docs/ai-memory/` and to skills instead of repeating
rules.

## Windows

Git needs symlink support, otherwise each link is checked out as a text file.
Enable Developer Mode, run `git config core.symlinks true`, then check the
links out again.
