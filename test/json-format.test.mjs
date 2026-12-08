// A JSON merge keeps the user's formatting (docs/module-format.md "JSON
// merge"): expected bytes are written by hand, and uninstall must give the
// original file back byte for byte.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { install, ok, readTxt, sandbox, writeTxt } from "./helpers.mjs";

const box = sandbox("json-format");
after(box.cleanup);

const SETTINGS = ".claude/settings.json";
const CMD = "sh .harness/hooks/guard.sh";
const HOOK = `{"matcher": "Bash", "hooks": [{"type": "command", "command": "${CMD}"}]}`;
const MIN = HOOK.replaceAll(": ", ":").replaceAll(", ", ",");
const crlf = (...lines) => lines.map((l) => `${l}\r\n`).join("");

test("one-line, minified and tab/CRLF files keep their formatting through install and uninstall", () => {
  const cases = {
    "one-line": [
      '{"permissions": {"allow": ["Bash(ls:*)"]}}\n',
      `{"permissions": {"allow": ["Bash(ls:*)"]}, "hooks": {"PreToolUse": [${HOOK}]}}\n`,
    ],
    minified: [
      '{"hooks":{"PreToolUse":[{"matcher":"Write","hooks":[]}]}}',
      `{"hooks":{"PreToolUse":[{"matcher":"Write","hooks":[]},${MIN}]}}`,
    ],
    "tabs-crlf": [
      crlf("{", '\t"permissions": { "allow": ["Read"] },', '\t"hooks": {', '\t\t"PreToolUse": []', "\t}", "}"),
      crlf(
        "{", '\t"permissions": { "allow": ["Read"] },', '\t"hooks": {', '\t\t"PreToolUse": [', "\t\t\t{",
        '\t\t\t\t"matcher": "Bash",', '\t\t\t\t"hooks": [', "\t\t\t\t\t{", '\t\t\t\t\t\t"type": "command",',
        `\t\t\t\t\t\t"command": "${CMD}"`, "\t\t\t\t\t}", "\t\t\t\t]", "\t\t\t}", "\t\t]", "\t}", "}",
      ),
    ],
  };
  for (const [name, [original, merged]] of Object.entries(cases)) {
    const dir = box.fixture(name);
    writeTxt(dir, SETTINGS, original);
    install(dir);
    assert.equal(readTxt(dir, SETTINGS), merged, `${name}: after install`);
    ok(dir, "uninstall");
    assert.equal(readTxt(dir, SETTINGS), original, `${name}: after uninstall`);
  }
});

test("number precision, key order and the user's later lines survive the removal of a kit key", () => {
  const dir = box.fixture("values");
  const original = '{\n  "id": 9007199254740993,\n  "2": 1.50,\n  "scripts": { "test": "x" }\n}\n';
  writeTxt(dir, "package.json", original);
  install(dir, "drift-lint");
  const merged = original.replace('"x" }', `"x", "harness:lint": "${CMD}" }`);
  assert.equal(readTxt(dir, "package.json"), merged);

  // The kit key is now neither first nor last.
  writeTxt(dir, "package.json", merged.replace(`${CMD}" }`, `${CMD}",   "build": "y" }`));
  ok(dir, "uninstall");
  assert.equal(readTxt(dir, "package.json"), original.replace('"x" }', '"x",   "build": "y" }'));
});
