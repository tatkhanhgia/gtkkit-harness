// Module parameters (docs/module-format.md "Parameters"), black-box through the
// CLI against a copy of the fixture modules plus one module that has params.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import path from "node:path";
import {
  cli, copyModules, readJson, readTxt, refuses, sandbox, sha, writeTxt,
} from "./helpers.mjs";

const box = sandbox("params");
after(box.cleanup);

const PARAMS = [
  { name: "rootPackage", prompt: "Root package", pattern: "^[a-z]+(\\.[a-z]+)*$", default: "com.example" },
  { name: "owner", prompt: "Owner", pattern: "^.+$" },
  { name: "level", prompt: "Level", pattern: "^(strict|loose)$", default: "strict" },
];
const SEEDED = "config/greet.properties";
const MANAGED = "docs/greet.md";

function kit(name, edit = () => {}) {
  const modules = copyModules(box.fixture(name));
  const meta = {
    id: "greet", title: "Greet", description: "Has parameters.",
    enforcement: ["text-only"], enforcementNote: "text only", params: structuredClone(PARAMS),
  };
  const files = {
    seeded: "root={{param:rootPackage}}\nowner={{param:owner}}\nlevel={{param:level}}\n",
    managed: "literal {{param:rootPackage}}\n",
  };
  edit(meta, files);
  writeTxt(modules, "greet/module.json", JSON.stringify(meta));
  writeTxt(modules, `greet/seeded/${SEEDED}`, files.seeded);
  writeTxt(modules, `greet/managed/${MANAGED}`, files.managed);
  return modules;
}

function run(modules, dir, ...args) {
  const res = cli([...args, "--dir", dir], { modules });
  assert.equal(res.status, 0, `${args.join(" ")}: ${res.out}`);
  return res;
}

const recorded = (dir) => readJson(dir, ".harness/manifest.json").modules.find((m) => m.id === "greet").params;

test("--param beats --config beats the default, and only seeded files are filled", () => {
  const modules = kit("kit-sources");
  const dir = box.fixture("sources");
  writeTxt(box.root, "sources.json", JSON.stringify({
    modules: ["greet"], params: { greet: { rootPackage: "from.config", owner: "a$&b" } },
  }));
  run(modules, dir, "install", "--config", path.join(box.root, "sources.json"), "--param", "greet.rootPackage=org.acme");

  const seeded = readTxt(dir, SEEDED);
  assert.equal(seeded, "root=org.acme\nowner=a$&b\nlevel=strict\n");
  assert.equal(readTxt(dir, MANAGED), "literal {{param:rootPackage}}\n");
  assert.deepEqual(recorded(dir), { rootPackage: "org.acme", owner: "a$&b", level: "strict" });
  const entry = readJson(dir, ".harness/manifest.json").files.find((f) => f.path === SEEDED);
  assert.equal(entry.sha256, sha(seeded));
});

test("installed values are reused by update and add, and cannot be changed", () => {
  const modules = kit("kit-reuse");
  const dir = box.fixture("reuse");
  run(modules, dir, "install", "--modules", "greet", "--param", "greet.owner=ann", "--param", "greet.level=loose");

  rmSync(path.join(dir, SEEDED));
  run(modules, dir, "update");
  assert.equal(readTxt(dir, SEEDED), "root=com.example\nowner=ann\nlevel=loose\n");
  run(modules, dir, "add", "drift-lint");
  run(modules, dir, "update", "--param", "greet.owner=ann");
  assert.deepEqual(recorded(dir), { rootPackage: "com.example", owner: "ann", level: "loose" });
  refuses(dir, ["update", "--param", "greet.owner=bob"], "changing it is not supported", 2, { modules });
});

test("a missing, unknown or invalid value is a usage error that writes nothing", () => {
  const modules = kit("kit-usage");
  const dir = box.fixture("usage");
  writeTxt(box.root, "bad.json", JSON.stringify({ modules: ["greet"], params: { greet: "ann" } }));
  const withOwner = ["install", "--modules", "greet", "--param", "greet.owner=ann"];
  const cases = [
    [["install", "--modules", "greet"], "greet.owner has no value"],
    [[...withOwner, "--param", "greet.rootPackage=Com.Acme"], "does not match"],
    [[...withOwner, "--param", "greet.nope=1"], 'has no parameter "nope"'],
    [["install", "--modules", "", "--param", "greet.owner=ann"], 'module "greet" is not selected'],
    [["install", "--modules", "greet", "--param", "greet=ann"], "<module>.<name>=<value>"],
    [["install", "--config", path.join(box.root, "bad.json")], '"params" must be'],
    [["remove", "greet", "--param", "greet.owner=ann"], "only applies to install, add and update"],
  ];
  for (const [args, message] of cases) refuses(dir, args, message, 2, { modules });
});

test("an inconsistent param declaration is a registry error", () => {
  const cases = {
    "unknown field": (meta) => (meta.params[0].secret = true),
    "anchored": (meta) => (meta.params[0].pattern = "[a-z]+"),
    '"default" must': (meta) => (meta.params[2].default = "medium"),
    "duplicate param name": (meta) => meta.params.push(meta.params[0]),
    "unknown {{param:ownr}}": (meta, files) => (files.seeded = "owner={{param:ownr}}\n"),
    '"suggest" must be one of': (meta) => (meta.params[0].suggest = "maven-group"),
  };
  const dir = box.fixture("registry");
  Object.entries(cases).forEach(([message, edit], i) => {
    const modules = kit(`kit-registry-${i}`, edit);
    const res = refuses(dir, ["list"], message, 1, { modules });
    assert.ok(res.out.includes("registry: greet"), res.out);
  });
});

test('a "suggest" guess replaces only the default, and install says where it came from', () => {
  const modules = kit("kit-guess", (meta) => (meta.params[0].suggest = "java-root-package"));
  const note = (value) => `greet.rootPackage = "${value}", found in src/main/java (to change it: --param greet.rootPackage=<value>)`;
  // [classes under src/main/java, extra args, recorded rootPackage, guessed]
  const cases = [
    [["org/acme/shop/api/A.java", "org/acme/shop/domain/B.java"], [], "org.acme.shop", true],
    // A class in the default package is in no package; a class inside a package ends the walk.
    [["Tool.java", "org/acme/A.java", "org/acme/web/B.java"], [], "org.acme", true],
    [["org/acme/shop/api/A.java"], ["--param", "greet.rootPackage=com.mine"], "com.mine", false],
    [["org/acme_x/A.java"], [], "com.example", false], // the guess does not match the pattern
    [[], [], "com.example", false],
  ];
  const dirs = cases.map((_, i) => box.fixture(`guess-${i}`));
  for (const [i, [classes, args, value, guessed]] of cases.entries()) {
    const dir = dirs[i];
    for (const rel of classes) writeTxt(dir, `src/main/java/${rel}`, "class X {}\n");
    const out = run(modules, dir, "install", "--modules", "greet", "--param", "greet.owner=ann", ...args).stdout;
    assert.equal(recorded(dir).rootPackage, value, out);
    assert.equal(out.includes("found in src/main/java"), guessed, out);
    if (guessed) assert.ok(out.includes(note(value)), out);
  }

  // Once installed, the recorded value wins over a new guess.
  const [dir] = dirs;
  rmSync(path.join(dir, "src"), { recursive: true });
  writeTxt(dir, "src/main/java/net/other/A.java", "class X {}\n");
  const out = run(modules, dir, "update").stdout;
  assert.equal(recorded(dir).rootPackage, "org.acme.shop");
  assert.ok(!out.includes("found in"), out);
});
