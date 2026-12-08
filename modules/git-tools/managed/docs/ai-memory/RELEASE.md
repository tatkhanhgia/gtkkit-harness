# Release rules

## Version

Versions are `MAJOR.MINOR.PATCH` and tags are `vMAJOR.MINOR.PATCH`.
`node .harness/bin/next-version.mjs` reads the commits since the newest tag:

| Commit | Bump |
|---|---|
| `type!:` or a `BREAKING CHANGE:` footer | major |
| `feat:` | minor |
| `fix:`, `perf:` | patch |
| anything else | no release |

It needs the full history and tags (`git fetch --tags`). It only prints; it
does not tag.

## Releasing

1. Release from an up-to-date default branch whose checks pass.
2. Tag that commit with the printed version.
3. Write release notes from the commits since the previous tag.

A published tag is never moved or deleted. Ship a fix as a new version.

An agent tags, publishes or deploys only when the user asks for that release.
