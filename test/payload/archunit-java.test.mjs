// modules/archunit-java installed into a small Maven project and run with the
// real build. Needs mvn and, on the first run, downloads into .tmp-test/m2.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { PKG_ROOT, cli, readTxt, sandbox, writeTxt } from "../helpers.mjs";

const box = sandbox("archunit-java");
after(box.cleanup);
const skip = spawnSync("mvn", ["-v"]).status === 0 ? false : "mvn is not on PATH";

const STORE = "src/test/archunit/violation-store";
const RULES = [
  "domain depends only on domain and the JDK",
  "application and usecase depend only on application, usecase, domain and the JDK",
  "top-level packages are free of cycles",
];
const GIT_ENV = {
  ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid",
  GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid",
};

const dependency = (group, artifact, version) =>
  `<dependency><groupId>${group}</groupId><artifactId>${artifact}</artifactId><version>${version}</version><scope>test</scope></dependency>`;
const POM = `<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>sample</groupId><artifactId>shop</artifactId><version>1</version>
  <properties><maven.compiler.release>8</maven.compiler.release><project.build.sourceEncoding>UTF-8</project.build.sourceEncoding></properties>
  <dependencies>
    ${dependency("com.tngtech.archunit", "archunit", "1.5.1")}
    ${dependency("org.junit.jupiter", "junit-jupiter", "5.13.4")}
  </dependencies>
</project>
`;

function java(dir, name, body) {
  const [layer, type] = name.split(".");
  const imports = [...body.matchAll(/\b(domain|usecase|adapter|infrastructure)\.([A-Z]\w*)/g)];
  const source =
    `package org.sample.shop.${layer};\n` +
    imports.map((m) => `import org.sample.shop.${m[0]};\n`).join("") +
    `public class ${type} { ${body.replace(/\b(domain|usecase|adapter|infrastructure)\./g, "")} }\n`;
  writeTxt(dir, `src/main/java/org/sample/shop/${layer}/${type}.java`, source);
}
const drop = (dir, name) => rmSync(path.join(dir, `src/main/java/org/sample/shop/${name.replace(".", "/")}.java`));

// A Maven project with the module installed and a layout that follows the rules.
function project(name) {
  const dir = box.fixture(name);
  writeTxt(dir, "pom.xml", POM);
  writeTxt(dir, ".gitignore", "target/\n");
  const res = cli(
    ["install", "--modules", "archunit-java", "--param", "archunit-java.rootPackage=org.sample.shop", "--dir", dir],
    { modules: null },
  );
  assert.equal(res.status, 0, res.out);
  java(dir, "domain.Order", "java.util.List<int[]> lines; domain.Order[][] history;");
  java(dir, "usecase.PlaceOrder", "domain.Order order;");
  java(dir, "infrastructure.Db", "domain.Order saved;");
  java(dir, "adapter.Api", "usecase.PlaceOrder place;");
  return dir;
}

function mvn(dir, mode) {
  writeTxt(box.root, "settings.xml", "<settings/>\n");
  const settings = path.join(box.root, "settings.xml");
  const res = spawnSync(
    "mvn",
    ["-B", "-q", "-s", settings, "-gs", settings, `-Dmaven.repo.local=${path.join(PKG_ROOT, ".tmp-test", "m2")}`,
      ...(mode ? [`-Dharness.archunit.store=${mode}`] : []), "clean", "test"],
    { cwd: dir, encoding: "utf8", maxBuffer: 1 << 26 },
  );
  return { status: res.status, out: res.stdout + res.stderr };
}
function green(dir, mode) {
  const res = mvn(dir, mode);
  assert.equal(res.status, 0, res.out);
}
function red(dir) {
  const res = mvn(dir);
  assert.notEqual(res.status, 0, "expected the build to fail");
  assert.ok(res.out.includes("Architecture Violation"), res.out);
  return res.out;
}

// Every non-comment line of every store file, as "<file>|<line>".
function storeLines(dir) {
  if (!existsSync(path.join(dir, STORE))) return [];
  return readdirSync(path.join(dir, STORE)).sort().flatMap((file) =>
    readTxt(dir, `${STORE}/${file}`).split("\n").filter((l) => l && !l.startsWith("#")).map((l) => `${file}|${l}`));
}

test("a clean layout passes; outward dependencies and a cycle fail all three rules", { skip }, () => {
  const dir = project("rules");
  green(dir);

  java(dir, "domain.Leak", "adapter.Api api;");
  java(dir, "usecase.Shortcut", "infrastructure.Db db;");
  const out = red(dir);
  for (const rule of RULES) assert.ok(out.includes(`Rule '${rule}' was violated`), `${rule}: ${out}`);
  assert.ok(!existsSync(path.join(dir, STORE)), "a normal run created the store");
});

test("freeze accepts current violations; a normal run fails only for new ones and never writes", { skip }, () => {
  const dir = project("freeze");
  java(dir, "domain.Leak", "adapter.Api api;");
  java(dir, "usecase.Shortcut", "infrastructure.Db db;");
  green(dir, "freeze");
  const frozen = storeLines(dir);
  assert.ok(frozen.some((l) => l.includes("org.sample.shop.domain.Leak")), frozen.join("\n"));
  green(dir);

  drop(dir, "usecase.Shortcut");
  green(dir);
  java(dir, "domain.Fresh", "infrastructure.Db db;");
  const out = red(dir);
  assert.ok(out.includes("org.sample.shop.domain.Fresh"), out);
  assert.ok(!out.includes("org.sample.shop.domain.Leak"), out);
  assert.deepEqual(storeLines(dir), frozen);
});

test("the ratchet rejects a new freeze and accepts a shrink after fixes and moved lines", { skip }, () => {
  const dir = project("ratchet");
  const git = (...args) => execFileSync("git", args, { cwd: dir, env: GIT_ENV, encoding: "utf8" });
  const commit = (message) => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
  };
  const ratchet = () => {
    const script = path.join(dir, ".harness/ratchet/ratchet.mjs");
    const res = spawnSync(process.execPath, [script, "--base", "main"], { encoding: "utf8", env: GIT_ENV });
    return { status: res.status, out: res.stdout + res.stderr };
  };
  java(dir, "domain.Leak", "\n  adapter.Api api;\n");
  java(dir, "usecase.Shortcut", "infrastructure.Db db;");
  git("init", "-q", "-b", "main");
  commit("before freeze");

  git("checkout", "-q", "-b", "freeze");
  green(dir, "freeze");
  commit("freeze");
  const grown = ratchet();
  assert.equal(grown.status, 1, grown.out);
  assert.ok(grown.out.includes(`${STORE}/`), grown.out);

  git("branch", "-f", "main", "HEAD");
  const frozen = storeLines(dir);
  drop(dir, "usecase.Shortcut");
  java(dir, "domain.Leak", "\n\n\n  adapter.Api api;\n");
  green(dir, "shrink");
  const shrunk = storeLines(dir);
  assert.ok(shrunk.length < frozen.length, shrunk.join("\n"));
  commit("shrink");
  const kept = ratchet();
  assert.equal(kept.status, 0, kept.out);
});
