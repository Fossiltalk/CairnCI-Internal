// Org-free tests for how sf-validate.yml reports coverage and skipped
// validations (CairnCI-Public #7 and #4):
//   node --test tests/unit/*.test.mjs
//
// A validation that ran no Apex tests has no coverage. It must not be reported
// as 100%, and the coverage gate warns or fails on it per `noTestsRun`.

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
