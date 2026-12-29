// Org-free tests for how sf-validate.yml reports coverage and skipped
// validations (CairnCI-Public #7 and #4):
//   node --test tests/unit/*.test.mjs
//
// A validation that ran no Apex tests has no coverage. It must not be reported
// as 100%, and the coverage gate warns or fails on it per `noTestsRun`, except
// where the test level means no coverage is due (NoTestRun, or a change-scoped
// level with no Apex in the change).

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { stepRun } from "../lib/workflow-scripts.mjs";

const V = "sf-validate.yml";

let dirs = [];
function tmp(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  dirs = [];
});

function run(script, { cwd, env = {}, binDir } = {}) {
  const ws = cwd || tmp("ws-");
  const outFile = path.join(ws, "github-output");
  const summary = path.join(ws, "step-summary");
  fs.writeFileSync(outFile, "");
  fs.writeFileSync(summary, "");
  const PATH = binDir ? `${binDir}:${process.env.PATH}` : process.env.PATH;
  const res = spawnSync("bash", ["-c", script], {
    cwd: ws, encoding: "utf8",
    env: { ...process.env, PATH, GITHUB_OUTPUT: outFile, GITHUB_STEP_SUMMARY: summary, ...env },
  });
  const output = Object.fromEntries(fs.readFileSync(outFile, "utf8").trim().split("\n")
    .filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));
  return { ...res, log: res.stdout + res.stderr, output, summary: fs.readFileSync(summary, "utf8") };
}

// Runs the "Validate (check-only)" step against a stub `sf` that prints `result`.
function validate(result) {
  const ws = tmp("val-");
  const g = (...a) => spawnSync("git", a, { cwd: ws, encoding: "utf8" });
  g("init", "-q");
  fs.mkdirSync(path.join(ws, "force-app"));
  fs.writeFileSync(path.join(ws, "force-app", "x.txt"), "x\n");
  g("add", ".");
  g("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
  const bin = path.join(ws, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(ws, "sf-result.json"), JSON.stringify({ status: 0, result }));
  fs.writeFileSync(path.join(bin, "sf"), `#!/usr/bin/env bash\ncat "${ws}/sf-result.json"\n`);
  fs.chmodSync(path.join(bin, "sf"), 0o755);
  return run(stepRun("Validate (check-only)", V), {
    cwd: ws, binDir: bin,
    env: { DEPLOY_DIR: "force-app", TEST_LEVEL: "RunLocalTests", TESTS: "", WAIT: "1",
      HEAD_SHA: "", DELTA_FROM: "HEAD", EFFECTIVE_RULE_DEPLOY: "false", HAS_RULES: "",
      ALLOW_DESTRUCTIVE: "false", DELTA: "true", ORG_MODE: "auth-url" },
  });
}

const cov = (n, notCovered) => ({ name: "C", numLocations: n, numLocationsNotCovered: notCovered });

test("validate: measured coverage is reported as a percentage", () => {
  const r = validate({ id: "0Af1", numberTestsCompleted: 3,
    details: { runTestResult: { numTestsRun: 3, codeCoverage: [cov(10, 2), cov(10, 0)] } } });
  assert.equal(r.status, 0, r.log);
  assert.equal(r.output.coverage, "90");
  assert.match(r.log, /coverage=90%/);
});

test("validate: no tests ran and no coverage is 'none', not 100% (Public #7)", () => {
  const r = validate({ id: "0Af2", numberTestsCompleted: 0,
    details: { runTestResult: { numTestsRun: 0, codeCoverage: [] } } });
  assert.equal(r.status, 0, r.log);
  assert.equal(r.output.coverage, "none");
  assert.match(r.log, /coverage=n\/a \(no Apex tests ran\)/);
  assert.doesNotMatch(r.log, /coverage=100%/);
});

test("validate: a result with no test details at all is 'none'", () => {
  const r = validate({ id: "0Af3" });
  assert.equal(r.output.coverage, "none");
});

test("validate: tests that ran with nothing to cover still count as 100%", () => {
  const r = validate({ id: "0Af4", details: { runTestResult: { numTestsRun: "2", codeCoverage: [] } } });
  assert.equal(r.output.coverage, "100");
});

const gate = (env) => run(stepRun("Check test coverage", V),
  { env: { MIN_COVERAGE: "75", NO_TESTS_RUN: "warn", TEST_LEVEL: "RunLocalTests", ...env } });

test("coverage gate: no tests ran warns by default and writes the run summary", () => {
  const r = gate({ COVERAGE: "none" });
  assert.equal(r.status, 0, r.log);
  assert.match(r.log, /::warning title=No tests ran::/);
  assert.match(r.summary, /Coverage not checked/);
});

test("coverage gate: no tests ran fails when noTestsRun is 'fail'", () => {
  const r = gate({ COVERAGE: "none", NO_TESTS_RUN: "fail" });
  assert.notEqual(r.status, 0);
  assert.match(r.log, /::error title=No tests ran::/);
});

test("coverage gate: an unknown noTestsRun value fails closed", () => {
  const r = gate({ COVERAGE: "none", NO_TESTS_RUN: "maybe" });
  assert.notEqual(r.status, 0);
  assert.match(r.log, /noTestsRun must be 'warn' or 'fail'/);
});

test("coverage gate: NoTestRun expects no tests and passes quietly", () => {
  const r = gate({ COVERAGE: "none", NO_TESTS_RUN: "fail", TEST_LEVEL: "NoTestRun" });
  assert.equal(r.status, 0, r.log);
  assert.doesNotMatch(r.log, /::(warning|error)/);
});

test("coverage gate: measured coverage below the minimum still fails", () => {
  const r = gate({ COVERAGE: "60" });
  assert.notEqual(r.status, 0);
  assert.match(r.log, /below the required minimum/);
});

test("coverage gate: an unknown noTestsRun value fails closed even when nothing needs checking", () => {
  const r = gate({ COVERAGE: "none", NO_TESTS_RUN: "maybe", TEST_LEVEL: "NoTestRun" });
  assert.notEqual(r.status, 0);
  assert.match(r.log, /noTestsRun must be 'warn' or 'fail'/);
});

for (const level of ["RunSpecifiedTests", "RunRelevantTests"]) {
  test(`coverage gate: ${level} with no Apex in the change passes quietly`, () => {
    for (const COVERAGE of ["none", "40"]) {
      const r = gate({ COVERAGE, NO_TESTS_RUN: "fail", TEST_LEVEL: level, HAS_APEX: "false" });
      assert.equal(r.status, 0, r.log);
      assert.doesNotMatch(r.log, /::(warning|error)/);
      assert.match(r.log, /no Apex classes or triggers/);
      assert.equal(r.summary, "");
    }
  });

  test(`coverage gate: ${level} with Apex and no tests warns, or fails with noTestsRun 'fail'`, () => {
    const w = gate({ COVERAGE: "none", TEST_LEVEL: level, HAS_APEX: "true" });
    assert.equal(w.status, 0, w.log);
    assert.match(w.log, /::warning title=No tests ran::This change holds Apex/);
    const f = gate({ COVERAGE: "none", NO_TESTS_RUN: "fail", TEST_LEVEL: level, HAS_APEX: "true" });
    assert.notEqual(f.status, 0);
  });

  test(`coverage gate: ${level} with Apex below the minimum still fails`, () => {
    const r = gate({ COVERAGE: "60", TEST_LEVEL: level, HAS_APEX: "true" });
    assert.notEqual(r.status, 0);
    assert.match(r.log, /below the required minimum/);
  });

  test(`coverage gate: ${level} checks as before when has-apex is unknown`, () => {
    const r = gate({ COVERAGE: "none", NO_TESTS_RUN: "fail", TEST_LEVEL: level, HAS_APEX: "" });
    assert.notEqual(r.status, 0);
  });
}

for (const level of ["RunLocalTests", "RunAllTestsInOrg"]) {
  test(`coverage gate: ${level} checks coverage even when the change has no Apex`, () => {
    const low = gate({ COVERAGE: "60", TEST_LEVEL: level, HAS_APEX: "false" });
    assert.notEqual(low.status, 0);
    const ok = gate({ COVERAGE: "90", TEST_LEVEL: level, HAS_APEX: "false" });
    assert.equal(ok.status, 0, ok.log);
    const none = gate({ COVERAGE: "none", TEST_LEVEL: level, HAS_APEX: "false" });
    assert.equal(none.status, 0, none.log);
    assert.match(none.log, /::warning title=No tests ran::.*runs the org's tests/);
  });
}

// Runs "Prepare sources" against a stub `sf` whose sgd writes `pkg` (and an
// optional destructive manifest), and returns the step's outputs.
function prepare({ pkg, destructive = "<Package/>", env = {}, files = {} }) {
  const ws = tmp("prep-");
  const g = (...a) => spawnSync("git", a, { cwd: ws, encoding: "utf8" });
  g("init", "-q");
  fs.mkdirSync(path.join(ws, "force-app"));
  fs.writeFileSync(path.join(ws, "force-app", "x.txt"), "x\n");
  for (const [f, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(ws, f)), { recursive: true });
    fs.writeFileSync(path.join(ws, f), body);
  }
  g("add", ".");
  g("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
  const bin = path.join(ws, "bin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(ws, "pkg.xml"), pkg);
  fs.writeFileSync(path.join(ws, "destr.xml"), destructive);
  fs.writeFileSync(path.join(bin, "sf"), `#!/usr/bin/env bash
mkdir -p changed-sources/package changed-sources/destructiveChanges
cp "${ws}/pkg.xml" changed-sources/package/package.xml
cp "${ws}/destr.xml" changed-sources/destructiveChanges/destructiveChanges.xml
`);
  fs.chmodSync(path.join(bin, "sf"), 0o755);
  return run(stepRun("Prepare sources (delta or full branch)", V), {
    cwd: ws, binDir: bin,
    env: { SRC_DIR: "force-app", DELTA: "true", ALLOW_DESTRUCTIVE: "false",
      DELTA_BASE: spawnSync("git", ["rev-parse", "HEAD"], { cwd: ws, encoding: "utf8" }).stdout.trim(), ...env },
  });
}

const pkgOf = (...names) => `<Package>${names.map((n) => `<types><members>X</members><name>${n}</name></types>`).join("")}</Package>`;

test("prepare sources: a delta with only a custom field has no Apex", () => {
  const r = prepare({ pkg: pkgOf("CustomField") });
  assert.equal(r.status, 0, r.log);
  assert.equal(r.output["has-changes"], "true");
  assert.equal(r.output["has-apex"], "false");
});

test("prepare sources: a delta with an Apex class or trigger has Apex", () => {
  assert.equal(prepare({ pkg: pkgOf("CustomField", "ApexClass") }).output["has-apex"], "true");
  assert.equal(prepare({ pkg: pkgOf("ApexTrigger") }).output["has-apex"], "true");
});

test("prepare sources: deleted Apex counts only when destructive changes are on", () => {
  const destructive = pkgOf("ApexClass");
  assert.equal(prepare({ pkg: pkgOf("CustomField"), destructive }).output["has-apex"], "false");
  assert.equal(prepare({ pkg: pkgOf("CustomField"), destructive,
    env: { ALLOW_DESTRUCTIVE: "true" } }).output["has-apex"], "true");
});

test("prepare sources: full-branch mode looks for Apex files in the source dir", () => {
  const none = prepare({ pkg: "<Package/>", env: { DELTA: "false" } });
  assert.equal(none.status, 0, none.log);
  assert.equal(none.output["has-apex"], "false");
  const some = prepare({ pkg: "<Package/>", env: { DELTA: "false" },
    files: { "force-app/main/default/classes/A.cls": "public class A {}\n" } });
  assert.equal(some.output["has-apex"], "true");
});

test("prepare sources: nothing changed is shown as a notice and in the run summary (Public #4)", () => {
  const ws = tmp("prep-");
  const g = (...a) => spawnSync("git", a, { cwd: ws, encoding: "utf8" });
  g("init", "-q");
  fs.mkdirSync(path.join(ws, "force-app"));
  fs.writeFileSync(path.join(ws, "force-app", "x.txt"), "x\n");
  g("add", ".");
  g("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
  const bin = path.join(ws, "bin");
  fs.mkdirSync(bin);
  // sgd writes an empty package: nothing deployable changed.
  fs.writeFileSync(path.join(bin, "sf"), `#!/usr/bin/env bash
mkdir -p changed-sources/package changed-sources/destructiveChanges
echo '<Package/>' > changed-sources/package/package.xml
`);
  fs.chmodSync(path.join(bin, "sf"), 0o755);
  const r = run(stepRun("Prepare sources (delta or full branch)", V), {
    cwd: ws, binDir: bin,
    env: { SRC_DIR: "force-app", DELTA: "true", ALLOW_DESTRUCTIVE: "false",
      DELTA_BASE: spawnSync("git", ["rev-parse", "HEAD"], { cwd: ws, encoding: "utf8" }).stdout.trim() },
  });
  assert.equal(r.status, 0, r.log);
  assert.equal(r.output["has-changes"], "false");
  assert.match(r.log, /::notice title=Nothing validated::/);
  assert.match(r.summary, /Nothing validated/);
});
