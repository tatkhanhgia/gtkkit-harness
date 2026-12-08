# Comment rules

Code says what happens. A comment says why, when the code cannot. These are text
rules; the optional `comment-lint` module warns about a few of them on added
lines.

| Rule id | Rule |
|---|---|
| `COMMENTED_OUT_CODE` | Delete dead code; version control keeps it. |
| `EDITOR_FOLD` | No editor fold or region markers. |
| `PLAN_REFERENCE` | No plan phases, finding numbers or review labels. |
| `CHANGE_NARRATION` | Describe the code, not the edit that produced it. |
| `NON_ENGLISH` | Write comments in English; quote non-English literals. |
| `TRIVIAL_DOC` | No doc comment on an obvious accessor or self-explaining name. |
| `DENSITY` | Do not narrate every step. |
| `VERBOSE` | One or two sentences for a doc comment, one line for a step. |
