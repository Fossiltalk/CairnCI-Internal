// Org-free tests for sf-validate.yml's `org-mode: scratch` (dogfood finding F1)
// and for sf-deploy.yml never quick-deploying a scratch validation.
//   node --test tests/unit/*.test.mjs
//
// The Dev Hub / scratch-org steps themselves need a real Dev Hub and are not
// exercised here; these tests cover pre-flight, config resolution, step gating
// and the quick-deploy guard.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { readWorkflow, stepIf, stepLines, stepNodeScript, stepRun } from "../lib/workflow-scripts.mjs";

const V = "sf-validate.yml";
const FORCE = "force://PlatformCLI::secret@example.my.salesforce.com";

let dirs = [];
function tmp(prefix = "sc-") {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  dirs = [];
});

function bash(script, { cwd = tmp(), env = {}, binDir } = {}) {
  const out = path.join(cwd, "github-output");
  fs.writeFileSync(out, "");
  const res = spawnSync("bash", ["-c", script], {
    cwd, encoding: "utf8",
    env: { ...process.env, PATH: binDir ? `${binDir}:${process.env.PATH}` : process.env.PATH, GITHUB_OUTPUT: out, ...env },
  });
  return { ...res, all: res.stdout + res.stderr, output: fs.readFileSync(out, "utf8") };
}

// --- pre-flight ----------------------------------------------------------------
const preflight = stepRun("Pre-flight checks", V);

function scratchWs(withDef = true) {
  const ws = tmp();
  if (withDef) {
    fs.mkdirSync(path.join(ws, "config"));
    fs.writeFileSync(path.join(ws, "config", "project-scratch-def.json"), "{}");
  }
  return ws;
}
const scratchEnv = (extra = {}) => ({
  ORG_MODE: "scratch", SCRATCH_DEF_FILE: "config/project-scratch-def.json",
  SFDX_AUTH_URL: "", DEVHUB_SFDX_AUTH_URL: FORCE, ...extra,
});

test("scratch pre-flight passes with a Dev Hub URL and no SFDX_AUTH_URL", () => {
  const r = bash(preflight, { cwd: scratchWs(), env: scratchEnv() });
  assert.equal(r.status, 0, r.all);
  assert.ok(!r.all.includes("secret@"));
});

test("scratch pre-flight rejects a missing or placeholder DEVHUB_SFDX_AUTH_URL", () => {
  let r = bash(preflight, { cwd: scratchWs(), env: scratchEnv({ DEVHUB_SFDX_AUTH_URL: "" }) });
  assert.notEqual(r.status, 0);
  assert.match(r.all, /needs the DEVHUB_SFDX_AUTH_URL secret/);
  r = bash(preflight, { cwd: scratchWs(), env: scratchEnv({ DEVHUB_SFDX_AUTH_URL: "[REDACTED] x" }) });
  assert.notEqual(r.status, 0);
  assert.match(r.all, /DEVHUB_SFDX_AUTH_URL is set but is not an SFDX auth URL/);
  assert.ok(!r.all.includes("[REDACTED]"));
});

test("scratch pre-flight rejects a missing scratch definition file", () => {
  const r = bash(preflight, { cwd: scratchWs(false), env: scratchEnv() });
  assert.notEqual(r.status, 0);
  assert.match(r.all, /Scratch definition file 'config\/project-scratch-def.json' not found/);
});

test("pre-flight rejects an unknown org-mode, and auth-url mode still needs SFDX_AUTH_URL", () => {
  let r = bash(preflight, { env: { ORG_MODE: "sandbox", SFDX_AUTH_URL: FORCE } });
  assert.notEqual(r.status, 0);
  assert.match(r.all, /org-mode must be 'auth-url' or 'scratch'/);
  r = bash(preflight, { env: { ORG_MODE: "auth-url", SFDX_AUTH_URL: "", DEVHUB_SFDX_AUTH_URL: FORCE } });
  assert.notEqual(r.status, 0);
  assert.match(r.all, /SFDX_AUTH_URL secret is empty/);
});

test("pre-flight checks scratch-permission-sets names, and ignores them outside scratch mode", () => {
  for (const v of ["", " ", "Player", "Player, Admin", "ns__Player\nAdmin"]) {
    const r = bash(preflight, { cwd: scratchWs(), env: scratchEnv({ SCRATCH_PERMISSION_SETS: v }) });
    assert.equal(r.status, 0, `${JSON.stringify(v)}: ${r.all}`);
  }
  for (const v of ["--on-behalf-of", "Player;Admin", "Player $(id)"]) {
    const r = bash(preflight, { cwd: scratchWs(), env: scratchEnv({ SCRATCH_PERMISSION_SETS: v }) });
    assert.notEqual(r.status, 0, v);
    assert.match(r.all, /takes permission set API names/);
  }
  const r = bash(preflight, { env: { ORG_MODE: "auth-url", SFDX_AUTH_URL: FORCE, SCRATCH_PERMISSION_SETS: "Player" } });
  assert.equal(r.status, 0, r.all);
  assert.match(r.all, /::warning::scratch-permission-sets is ignored/);
});

// --- permission sets ---
const ASSIGN = "Deploy to scratch org and assign permission sets";

function assign(permsets, failOn = "") {
  const ws = tmp();
  const log = path.join(ws, "sf.log");
  fs.writeFileSync(log, "");
  fs.writeFileSync(path.join(ws, "sf"), `#!/usr/bin/env bash
echo "$*" >> "${log}"
case "$*" in "${failOn || "never"}"*) exit 1 ;; esac
`, { mode: 0o755 });
  const r = bash(stepRun(ASSIGN, V), {
    cwd: ws, binDir: ws, env: { DEPLOY_DIR: "force-app", WAIT: "60", SCRATCH_PERMISSION_SETS: permsets },
  });
  return { ...r, calls: fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean) };
}

test("permission sets are assigned after a real deploy, before the validation", () => {
  const r = assign("Player, Admin");
  assert.equal(r.status, 0, r.all);
  assert.deepEqual(r.calls, [
    "project deploy start --source-dir force-app --target-org target-org --test-level NoTestRun --wait 60",
    "org assign permset --name Player --name Admin --target-org target-org",
  ]);
  const yaml = readWorkflow(V);
  const at = (n) => yaml.indexOf(`- name: ${n}\n`);
  assert.ok(at("Extensions — pre-validate") < at(ASSIGN) && at(ASSIGN) < at("Validate (check-only)"));
});

test("a failed deploy or assignment fails the job; a blank list does nothing", () => {
  const d = assign("Player", "project deploy start");
  assert.notEqual(d.status, 0);
  assert.equal(d.calls.length, 1, "nothing is assigned after a failed deploy");
  assert.notEqual(assign("Player", "org assign permset").status, 0);
  const blank = assign(" , ");
  assert.equal(blank.status, 0, blank.all);
  assert.deepEqual(blank.calls, []);
});

test("the real deploy can only ever reach a scratch org", () => {
  assert.match(stepIf(ASSIGN, V), /^if: inputs\.org-mode == 'scratch' && /);
  assert.equal(readWorkflow(V).match(/sf project deploy start/g).length, 1);
});

// --- config resolution -------------------------------------------------------------
function resolve(cfg, env) {
  const ws = tmp();
  fs.writeFileSync(path.join(ws, "r.cjs"), stepNodeScript("Resolve configuration (input > config file > default)", V));
  fs.writeFileSync(path.join(ws, "config.json"), JSON.stringify(cfg));
  fs.writeFileSync(path.join(ws, "env"), "");
  const res = spawnSync(process.execPath, ["r.cjs"], {
    cwd: ws, encoding: "utf8",
    env: { PATH: process.env.PATH, GITHUB_ENV: path.join(ws, "env"), CONFIG_FILE: path.join(ws, "config.json"), ...env },
  });
  assert.equal(res.status, 0, res.stderr);
  const vars = Object.fromEntries(fs.readFileSync(path.join(ws, "env"), "utf8").trim().split("\n").map((l) => l.split(/=(.*)/s).slice(0, 2)));
  return { vars, log: res.stdout };
}

test("scratch mode forces full-branch, no destructive changes, no rule split", () => {
  const { vars, log } = resolve({}, { ORG_MODE: "scratch" });
  assert.equal(vars.EFFECTIVE_DELTA, "false");
  assert.equal(vars.EFFECTIVE_ALLOW_DESTRUCTIVE_CHANGES, "false");
  assert.equal(vars.EFFECTIVE_RULE_DEPLOY, "false");
  assert.doesNotMatch(log, /::warning::/, "defaults alone should not warn");
});

test("scratch mode warns when delta, destructive changes or ruleDeploy were asked for", () => {
  const { vars, log } = resolve({ allowDestructiveChanges: true, ruleDeploy: true }, { ORG_MODE: "scratch", IN_DELTA: "true" });
  assert.equal(vars.EFFECTIVE_DELTA, "false");
  assert.equal(vars.EFFECTIVE_ALLOW_DESTRUCTIVE_CHANGES, "false");
  assert.equal(vars.EFFECTIVE_RULE_DEPLOY, "false");
  for (const k of ["allowDeltaDeploys", "allowDestructiveChanges", "ruleDeploy"]) {
    assert.match(log, new RegExp(`::warning::org-mode 'scratch'.*${k}=true is ignored`));
  }
});

test("auth-url mode resolution is unchanged", () => {
  const { vars } = resolve({ allowDestructiveChanges: true }, { ORG_MODE: "auth-url" });
  assert.equal(vars.EFFECTIVE_DELTA, "true");
  assert.equal(vars.EFFECTIVE_ALLOW_DESTRUCTIVE_CHANGES, "true");
});

// --- step gating ----------------------------------------------------------------------
test("scratch steps are gated on org-mode and on what this job created", () => {
  assert.equal(stepIf("Authenticate to target org", V), "if: inputs.org-mode != 'scratch'");
  assert.equal(stepIf("Create scratch org", V), "if: inputs.org-mode == 'scratch'");
  assert.equal(stepIf("Delete scratch org", V), "if: always() && env.CAIRNCI_SCRATCH_CREATED == 'true'");
  assert.equal(stepIf("Log out of Dev Hub", V), "if: always() && env.CAIRNCI_DEVHUB_LOGGED_IN == 'true'");
  const create = stepRun("Create scratch org", V);
  assert.ok(create.indexOf("CAIRNCI_SCRATCH_CREATED=true") < create.indexOf("sf org create scratch"),
    "mark before creating, so a timed-out create is still cleaned up");
  assert.match(create, /--duration-days 1/);
  assert.doesNotMatch(create.split("\n").find((l) => l.includes("org login")), /--set-default-dev-hub/);
});

test("a scratch validation is never uploaded for quick deploy", () => {
  assert.equal(stepIf("Upload validation job-id", V),
    "if: steps.validate.outputs.job-id != '' && inputs.org-mode != 'scratch'");
  assert.match(stepLines("Validate (check-only)", V).join("\n"), /orgMode:e\.ORG_MODE/);
});

// --- sf-deploy.yml never reuses a scratch validation ----------------------------------------
function gitRepo() {
  const ws = tmp("repo-");
  const g = (...a) => spawnSync("git", a, { cwd: ws, encoding: "utf8" });
  g("init", "-q");
  fs.writeFileSync(path.join(ws, "f.txt"), "x");
  g("add", ".");
  g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  return { ws, tree: g("rev-parse", "HEAD^{tree}").stdout.trim() };
}

function lookupWith(validation) {
  const { ws, tree } = gitRepo();
  const bin = path.join(ws, "stub-bin");
  fs.mkdirSync(bin);
  const vfile = path.join(ws, "fixture-validation.json");
  fs.writeFileSync(vfile, JSON.stringify({
    version: 2, jobId: "0Af000000000001AAA", sha: "", tree, baseTree: tree,
    delta: true, allowDestructive: false, ...validation,
  }));
  fs.writeFileSync(path.join(bin, "gh"), `#!/usr/bin/env bash
case "$*" in
  *"/actions/artifacts?"*) echo "2026-12-10T00:00:00Z 42" ;;
  *"/artifacts/42/zip"*) echo zip ;;
  *) exit 1 ;;
esac
`);
  fs.writeFileSync(path.join(bin, "unzip"), `#!/usr/bin/env bash\ncat "${vfile}"\n`);
  for (const f of ["gh", "unzip"]) fs.chmodSync(path.join(bin, f), 0o755);
  return bash(stepRun("Find a reusable validation job-id"), {
    cwd: ws, binDir: bin,
    env: { GITHUB_REPOSITORY: "o/r", REPO_ID: "123", DELTA_FROM: "HEAD", DELTA: "true", ALLOW_DESTRUCTIVE: "false" },
  });
}

test("sf-deploy.yml quick-deploys a matching auth-url validation (control)", () => {
  for (const v of [{ orgMode: "auth-url" }, {}]) {
    const r = lookupWith(v);
    assert.equal(r.status, 0, r.all);
    assert.match(r.output, /^job-id=0Af000000000001AAA$/m);
  }
});

test("sf-deploy.yml never quick-deploys a scratch validation, even an exact match", () => {
  const r = lookupWith({ orgMode: "scratch" });
  assert.equal(r.status, 0, r.all);
  assert.match(r.output, /^job-id=$/m);
  assert.match(r.stdout, /No validation matches/);
});
