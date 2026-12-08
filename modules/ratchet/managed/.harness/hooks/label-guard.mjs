#!/usr/bin/env node
// PreToolUse hook for shell tools in Claude Code and Codex. The ratchet approval
// label belongs to the ratchet approvers, so a command that names it and reaches
// GitHub is blocked (exit 2, reason on stderr); anything else exits 0.
// It reads command text, so it is a seat belt, not a sandbox. Unreadable input
// fails open so a broken payload never stops the shell.
import { readFileSync } from "node:fs";

const LABEL = /harness-ratchet-approved/i;
const GITHUB =
  /\bgh\b|\bcurl\b|\bwget\b|api\.github\.com|--add-label|--label(?![\w-])|\blabels\b|labelable|(create|update|delete)Label\b/i;

try {
  const input = JSON.parse(readFileSync(0, "utf8")).tool_input;
  const command = input?.command ?? input?.cmd;
  // Codex may send an argv array instead of a command line.
  const text = Array.isArray(command) ? command.join(" ") : typeof command === "string" ? command : "";
  if (LABEL.test(text) && GITHUB.test(text)) {
    process.stderr.write(
      "label-guard: blocked: only a ratchet approver may set or change harness-ratchet-approved. " +
        "Fix the new violation, or ask an approver to approve the pull request (docs/ai-memory/RATCHET.md).\n",
    );
    process.exitCode = 2;
  }
} catch {
  process.exitCode = 0;
}
