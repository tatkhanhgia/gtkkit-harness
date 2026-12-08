#!/usr/bin/env node
// Prints "<next version> <level>" from the Conventional Commits since the newest
// vX.Y.Z tag, or "none" when nothing calls for a release. Creates no tag.
//   breaking (`!` or BREAKING CHANGE) -> major, feat -> minor, fix/perf -> patch
import { execFileSync } from "node:child_process";

const LEVELS = ["patch", "minor", "major"];

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
}

function levelOf(message) {
  const [, type, breaking] = message.match(/^(\w+)(?:\([^)\n]*\))?(!)?:/) ?? [];
  if (breaking || /^BREAKING[ -]CHANGE:/m.test(message)) return 2;
  if (type === "feat") return 1;
  return type === "fix" || type === "perf" ? 0 : -1;
}

try {
  if (git("rev-parse", "--is-shallow-repository").trim() === "true") {
    throw new Error("this clone is shallow; fetch the full history and tags first");
  }
  const [last] = git("tag", "--list", "v*")
    .split("\n")
    .map((tag) => tag.match(/^v(\d+)\.(\d+)\.(\d+)$/))
    .filter(Boolean)
    .sort((a, b) => b[1] - a[1] || b[2] - a[2] || b[3] - a[3]);
  const messages = git("log", "--format=%B%x00", last ? `${last[0]}..HEAD` : "HEAD").split("\0");
  const level = Math.max(-1, ...messages.map((message) => levelOf(message.trim())));
  if (level < 0) console.log("none");
  else {
    const [major, minor, patch] = last ? last.slice(1).map(Number) : [0, 0, 0];
    const next = [[major, minor, patch + 1], [major, minor + 1, 0], [major + 1, 0, 0]][level];
    console.log(`${next.join(".")} ${LEVELS[level]}`);
  }
} catch (error) {
  console.error(`next-version: ${error.stderr?.trim() || error.message}`);
  process.exitCode = 1;
}
