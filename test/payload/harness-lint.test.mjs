import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MODULES = fileURLToPath(new URL("../../modules/", import.meta.url));
const LINT = path.join(MODULES, "drift-lint/managed/.harness/scripts/harness-lint.mjs");

const roots = [];
after(() => roots.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function project(files = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "harness-lint-"));
  roots.push(root);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  return root;
}

function link(root, file, target) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  symlinkSync(target, path.join(root, file));
}

// Runs the lint and returns its exit status and `file:line CODE` findings.
function lint(root) {
  const result = spawnSync(process.execPath, [LINT], { cwd: root, encoding: "utf8" });
  const findings = result.stdout.split("\n").flatMap((line) => line.match(/^\S+:\d+ [EW]\d/) ?? []);
  return { status: result.status, findings: findings.sort(), stdout: result.stdout };
}

const memory = (verified, body = "") => `---\nlast_verified: ${verified}\n---\n${body}`;
const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

test("a fresh install of the shipped payload has no errors", () => {
  const root = project();
  for (const tree of ["core/managed", "core/seeded", "drift-lint/managed"]) {
    cpSync(path.join(MODULES, tree), root, { recursive: true });
  }
  for (const dir of [".claude/skills", ".codex/skills"]) {
    link(root, `${dir}/ai-memory`, "../../.agents/skills/ai-memory");
  }
  const { jsonMerge } = JSON.parse(readFileSync(path.join(MODULES, "drift-lint/module.json"), "utf8"));
  const result = spawnSync("sh", ["-c", jsonMerge[0].value], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /harness-lint: 0 error\(s\)/);
});

test("broken skill links, skill front matter and memory links fail with their location", () => {
  const root = project({
    ".agents/skills/good/SKILL.md": "---\nname: good\ndescription: >\n  Folded text.\n---\n",
    ".agents/skills/bad/SKILL.md": "---\nname: other\n---\n",
    ".claude/skills/copied/SKILL.md": "---\nname: copied\n---\n",
    "docs/ai-memory/A.md": memory(
      daysAgo(0),
      [
        "[ok](B.md#part) [web](https://example.com) [here](#top) `[code](no.md)`",
        "[gone](missing.md)",
        "```",
        "[fenced](missing.md)",
        "```",
        "",
      ].join("\n"),
    ),
    "docs/ai-memory/B.md": memory(daysAgo(0)),
  });
  link(root, ".claude/skills/good", "../../.agents/skills/good");
  link(root, ".claude/skills/absolute", path.join(root, ".agents/skills/good"));
  link(root, ".claude/skills/renamed", "../../.agents/skills/good");
  link(root, ".codex/skills/gone", "../../.agents/skills/gone");

  const { status, findings, stdout } = lint(root);
  assert.equal(status, 1, stdout);
  assert.deepEqual(findings, [
    ".agents/skills/bad/SKILL.md:1 E2",
    ".agents/skills/bad/SKILL.md:2 E2",
    ".claude/skills/absolute:1 E1",
    ".claude/skills/copied:1 E1",
    ".claude/skills/renamed:1 E1",
    ".codex/skills/gone:1 E1",
    "docs/ai-memory/A.md:5 E3",
  ]);
});

test("incomplete technical debt entries fail", () => {
  const entry = (heading, fields = {}) => {
    const all = {
      Status: "open",
      Noted: "2026-01-05",
      Area: "api",
      Source: "review",
      Problem: "slow",
      "Constraints to preserve": "response shape",
      "Preferred direction": "cache",
      "Closed-by": "",
      ...fields,
    };
    return `${heading}\n${Object.entries(all).map(([k, v]) => `- ${k}: ${v}`).join("\n")}\n`;
  };
  const entries = [
    entry("### TD-1: complete and open"),
    entry("### TD-2: complete and closed", { Status: "closed", "Closed-by": "abc1234" }),
    entry("### TD-3: closed without proof", { Status: "closed" }),
    entry("### TD-4: no problem stated", { Problem: "" }),
    entry("### TD-5: unknown status", { Status: "done" }),
    entry("## TD-6: wrong heading level"),
  ];
  const root = project({ "docs/ai-memory/TECH_DEBT.md": memory(daysAgo(0), entries.join("")) });

  const { status, findings, stdout } = lint(root);
  assert.equal(status, 1, stdout);
  // Each entry is nine lines long and the front matter is three.
  assert.deepEqual(findings, [
    "docs/ai-memory/TECH_DEBT.md:22 E4",
    "docs/ai-memory/TECH_DEBT.md:31 E4",
    "docs/ai-memory/TECH_DEBT.md:40 E4",
    "docs/ai-memory/TECH_DEBT.md:49 E4",
  ]);
});

test("old or missing verification dates warn without failing, except on kit-owned files", () => {
  const root = project({
    "docs/ai-memory/fresh.md": memory(daysAgo(89)),
    "docs/ai-memory/stale.md": memory(daysAgo(92)),
    "docs/ai-memory/template.md": memory("YYYY-MM-DD"),
    "docs/ai-memory/undated.md": "# No front matter\n",
    "docs/ai-memory/kit.md": "# Kit owned\n",
    "docs/ai-memory/seeded.md": "# User owned\n",
    ".harness/manifest.json": JSON.stringify({
      schemaVersion: 2,
      files: [
        { path: "docs/ai-memory/kit.md", tier: "managed" },
        { path: "docs/ai-memory/seeded.md", tier: "seeded" },
      ],
    }),
  });

  const { status, findings, stdout } = lint(root);
  assert.equal(status, 0, stdout);
  assert.deepEqual(findings, [
    "docs/ai-memory/seeded.md:1 W1",
    "docs/ai-memory/stale.md:2 W1",
    "docs/ai-memory/template.md:2 W1",
    "docs/ai-memory/undated.md:1 W1",
  ]);
});
