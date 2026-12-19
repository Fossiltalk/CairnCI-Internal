// Deploy tracking (deltaBase: last-deploy): runs the real "Choose delta base"
// and "Record deployed commit" scripts from sf-deploy.yml / sf-validate.yml
// against throwaway git repos (a bare "origin" plus a clone), so the tag logic
// is checked at git level without a GitHub runner or an org.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stepRun, stepIf } from "../lib/workflow-scripts.mjs";

const ZERO = "0".repeat(40);

function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

// A bare origin and a working clone with identity set.
function makeRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cairnci-base-"));
  const origin = path.join(root, "origin.git");
  const ws = path.join(root, "ws");
  git(root, "init", "--quiet", "--bare", "-b", "main", origin);
  git(root, "clone", "--quiet", origin, ws);
  git(ws, "config", "user.email", "ci@example.invalid");
  git(ws, "config", "user.name", "ci");
  git(ws, "config", "commit.gpgsign", "false");
  git(ws, "config", "tag.gpgsign", "false");
  git(ws, "checkout", "--quiet", "-b", "main");
  return { root, origin, ws };
}

function commit(ws, file, body = file) {
  fs.mkdirSync(path.dirname(path.join(ws, file)), { recursive: true });
  fs.writeFileSync(path.join(ws, file), body + "\n");
  git(ws, "add", "-A");
  git(ws, "commit", "--quiet", "-m", `add ${file}`);
  return git(ws, "rev-parse", "HEAD");
}

function remoteTag(origin, tag) {
  const r = spawnSync("git", ["rev-parse", "-q", "--verify", `refs/tags/${tag}`], { cwd: origin, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
}

// Runs a step's bash script in `ws`; returns its outputs, GITHUB_ENV writes and stdout.
function runStep(name, file, ws, env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cairnci-step-"));
  const out = path.join(dir, "out");
  const envFile = path.join(dir, "env");
  fs.writeFileSync(out, "");
  fs.writeFileSync(envFile, "");
  const r = spawnSync("bash", ["-c", stepRun(name, file)], {
    cwd: ws, encoding: "utf8",
    env: { ...process.env, GITHUB_OUTPUT: out, GITHUB_ENV: envFile, ...env },
  });
  const kv = (f) => Object.fromEntries(fs.readFileSync(f, "utf8").trim().split("\n")
    .filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, outputs: kv(out), env: kv(envFile) };
}

const deployBase = (ws, env = {}) => runStep("Choose delta base", "sf-deploy.yml", ws, {
  DELTA_BASE: "last-deploy", DELTA: "true", BEFORE_SHA: ZERO, REF_TYPE: "branch", BRANCH: "main", ...env,
});
const record = (ws, tag) => runStep("Record deployed commit", "sf-deploy.yml", ws, { TAG: tag });
const changed = (ws, from) => git(ws, "diff", "--name-only", from, "HEAD").split("\n").filter(Boolean).sort();

test("record step runs only after a fully successful, tracked deploy", () => {
  assert.equal(stepIf("Record deployed commit"), "if: success() && steps.base.outputs.tag != ''");
});

test("no tag yet: full deploy (delta forced off), then recording creates the tag", () => {
  const { origin, ws } = makeRepo();
  commit(ws, "a.cls");
  const b = commit(ws, "b.cls");
  git(ws, "push", "--quiet", "origin", "main");

  const r = deployBase(ws);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.outputs.full, "true");
  assert.equal(r.outputs.tag, "cairnci/deployed/main");
  assert.equal(r.env.EFFECTIVE_DELTA, "false");
  assert.match(r.stdout, /::notice::No cairnci\/deployed\/main tag yet/);

  const rec = record(ws, r.outputs.tag);
  assert.equal(rec.status, 0, rec.stderr);
  assert.equal(remoteTag(origin, "cairnci/deployed/main"), b);
});

test("full fallback with delta already off writes nothing to GITHUB_ENV", () => {
  const { ws } = makeRepo();
  commit(ws, "a.cls");
  const r = deployBase(ws, { DELTA: "false" });
  assert.equal(r.outputs.full, "true");
  assert.equal(r.env.EFFECTIVE_DELTA, undefined);
});

test("tag present and an ancestor: the delta starts at the tag", () => {
  const { ws } = makeRepo();
  const a = commit(ws, "a.cls");
  git(ws, "push", "--quiet", "origin", "main");
  assert.equal(record(ws, "cairnci/deployed/main").status, 0);
  const b = commit(ws, "b.cls");
  commit(ws, "c.cls");

  const r = deployBase(ws, { BEFORE_SHA: b });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.outputs.full, "false");
  assert.equal(r.outputs.from, a);
  assert.equal(r.env.EFFECTIVE_DELTA, undefined);
});

test("a stale local copy of the tag is replaced by origin's", () => {
  const { ws } = makeRepo();
  const a = commit(ws, "a.cls");
  const b = commit(ws, "b.cls");
  git(ws, "push", "--quiet", "origin", "main", `${b}:refs/tags/cairnci/deployed/main`);
  git(ws, "tag", "-f", "cairnci/deployed/main", a);
  commit(ws, "c.cls");
  assert.equal(deployBase(ws).outputs.from, b);
});

test("tag not an ancestor (history rewritten): full deploy from the push base", () => {
  const { ws } = makeRepo();
  const a = commit(ws, "a.cls");
  commit(ws, "old.cls");
  git(ws, "push", "--quiet", "origin", "HEAD:refs/tags/cairnci/deployed/main");
  git(ws, "reset", "--quiet", "--hard", a);
  commit(ws, "new.cls");

  const r = deployBase(ws, { BEFORE_SHA: a });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.outputs.full, "true");
  assert.equal(r.outputs.from, a);
  assert.equal(r.env.EFFECTIVE_DELTA, "false");
  assert.match(r.stdout, /is not an ancestor/);
});

test("deltaBase push: previous push, no tag output, nothing recorded", () => {
  const { ws } = makeRepo();
  commit(ws, "a.cls");
  const b = commit(ws, "b.cls");
  commit(ws, "c.cls");
  const r = deployBase(ws, { DELTA_BASE: "push", BEFORE_SHA: b });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.outputs.from, b);
  assert.equal(r.outputs.full, "false");
  assert.equal(r.outputs.tag, undefined);
});

test("a tag (not a branch) run skips tracking and uses the previous push", () => {
  const { ws } = makeRepo();
  const a = commit(ws, "a.cls");
  commit(ws, "b.cls");
  const r = deployBase(ws, { REF_TYPE: "tag", BRANCH: "v1" });
  assert.equal(r.outputs.from, a);
  assert.equal(r.outputs.tag, undefined);
});

test("an unknown deltaBase fails the step", () => {
  const { ws } = makeRepo();
  commit(ws, "a.cls");
  const r = deployBase(ws, { DELTA_BASE: "lastdeploy" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /deltaBase must be/);
});

test("branch names are encoded so nested branches get distinct, valid tags", () => {
  const { origin, ws } = makeRepo();
  const a = commit(ws, "a.cls");
  git(ws, "push", "--quiet", "origin", "main");
  for (const [branch, tag] of [
    ["release", "cairnci/deployed/release"],
    ["release/1.2", "cairnci/deployed/release%2F1.2"],
    ["odd%2Fname", "cairnci/deployed/odd%252Fname"],
  ]) {
    const r = deployBase(ws, { BRANCH: branch });
    assert.equal(r.outputs.tag, tag);
    assert.equal(record(ws, tag).status, 0);
    assert.equal(remoteTag(origin, tag), a, tag);
  }
});

test("recording moves the tag forward and never backwards or sideways", () => {
  const { origin, ws } = makeRepo();
  const tag = "cairnci/deployed/main";
  const a = commit(ws, "a.cls");
  git(ws, "push", "--quiet", "origin", "main");
  record(ws, tag);
  const b = commit(ws, "b.cls");
  const fwd = record(ws, tag);
  assert.equal(fwd.status, 0, fwd.stderr);
  assert.equal(remoteTag(origin, tag), b, "moves forward");

  // An older run finishing late (checked out at a) must not move it back.
  git(ws, "checkout", "--quiet", "--detach", a);
  const back = record(ws, tag);
  assert.equal(back.status, 0);
  assert.match(back.stdout, /::notice::Not moving/);
  assert.equal(remoteTag(origin, tag), b, "never backwards");

  // Nor sideways, to a commit that does not descend from it.
  commit(ws, "side.cls");
  record(ws, tag);
  assert.equal(remoteTag(origin, tag), b, "never sideways");

  // Re-recording the same commit is a no-op.
  git(ws, "checkout", "--quiet", "main");
  assert.match(record(ws, tag).stdout, /already points at/);
});

test("a rejected tag push warns but does not fail the deploy", () => {
  const { origin, ws } = makeRepo();
  commit(ws, "a.cls");
  git(origin, "config", "receive.denyCurrentBranch", "refuse");
  fs.writeFileSync(path.join(origin, "hooks", "pre-receive"), "#!/bin/sh\necho 'ruleset: tag blocked' >&2\nexit 1\n", { mode: 0o755 });
  const r = record(ws, "cairnci/deployed/main");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /::warning::Deployed, but could not move/);
  assert.equal(remoteTag(origin, "cairnci/deployed/main"), "");
});

test("deploy N fails, N+1 is pushed: N+1's delta includes N's changes", () => {
  const { origin, ws } = makeRepo();
  const tag = "cairnci/deployed/main";

  // Deploy 0 succeeds.
  commit(ws, "force-app/base.cls");
  git(ws, "push", "--quiet", "origin", "main");
  const d0 = deployBase(ws);
  assert.equal(d0.outputs.full, "true");
  record(ws, tag);
  const deployed = git(ws, "rev-parse", "HEAD");

  // Push N: its deploy fails, so "Record deployed commit" (if: success()) never runs.
  const beforeN = deployed;
  commit(ws, "force-app/fromN.cls");
  git(ws, "push", "--quiet", "origin", "main");
  const dN = deployBase(ws, { BEFORE_SHA: beforeN });
  assert.deepEqual(changed(ws, dN.outputs.from), ["force-app/fromN.cls"]);
  const n = git(ws, "rev-parse", "HEAD");

  // Push N+1: diffs from the last successful deploy, so N's change is retried.
  commit(ws, "force-app/fromN1.cls");
  git(ws, "push", "--quiet", "origin", "main");
  const dN1 = deployBase(ws, { BEFORE_SHA: n });
  assert.equal(dN1.status, 0, dN1.stderr);
  assert.equal(dN1.outputs.from, deployed);
  assert.equal(dN1.outputs.full, "false");
  assert.deepEqual(changed(ws, dN1.outputs.from), ["force-app/fromN.cls", "force-app/fromN1.cls"]);

  // The old base (github.event.before) would have dropped it.
  assert.deepEqual(changed(ws, n), ["force-app/fromN1.cls"]);

  // N+1 succeeds and records; the tag reaches N+1.
  record(ws, tag);
  assert.equal(remoteTag(origin, tag), git(ws, "rev-parse", "HEAD"));
});

// --- validation --------------------------------------------------------------
const validateBase = (ws, env = {}) => runStep("Choose delta base", "sf-validate.yml", ws, {
  DELTA_BASE: "last-deploy", BASE_REF: "main", BEFORE_SHA: "", EVENT_NAME: "pull_request",
  MERGE_GROUP_BASE_SHA: "", MERGE_GROUP_BASE_REF: "", ...env,
});

// main: deployed -> undeployed; a PR branch off main; HEAD = the PR merge commit.
function prRepo({ tagAt } = {}) {
  const r = makeRepo();
  const { ws } = r;
  const deployed = commit(ws, "force-app/deployed.cls");
  const undeployed = commit(ws, "force-app/undeployed.cls");
  git(ws, "push", "--quiet", "origin", "main");
  if (tagAt === "deployed") git(ws, "push", "--quiet", "origin", `${deployed}:refs/tags/cairnci/deployed/main`);
  git(ws, "checkout", "--quiet", "-b", "feature");
  commit(ws, "force-app/feature.cls");
  git(ws, "checkout", "--quiet", "--detach", undeployed);
  git(ws, "merge", "--quiet", "--no-ff", "-m", "merge", "feature");
  return { ...r, deployed, undeployed };
}

test("validate diffs from the base branch's tag, matching what the deploy will run", () => {
  const { ws, deployed } = prRepo({ tagAt: "deployed" });
  const r = validateBase(ws);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.outputs.from, deployed);
  assert.deepEqual(changed(ws, r.outputs.from), ["force-app/feature.cls", "force-app/undeployed.cls"]);
});

test("validate without a tag keeps the merge base", () => {
  const { ws, undeployed } = prRepo();
  const r = validateBase(ws);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.outputs.from, undeployed);
});

test("validate with a non-ancestor tag keeps the merge base, with a notice", () => {
  const { ws, undeployed } = prRepo();
  git(ws, "checkout", "--quiet", "--orphan", "elsewhere");
  commit(ws, "other.cls");
  git(ws, "push", "--quiet", "origin", "HEAD:refs/tags/cairnci/deployed/main");
  git(ws, "checkout", "--quiet", "--detach", "HEAD@{2}");
  const r = validateBase(ws);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.outputs.from, undeployed);
  assert.match(r.stdout, /::notice::.*not an ancestor/);
});

test("validate with deltaBase push ignores the tag", () => {
  const { ws, undeployed } = prRepo({ tagAt: "deployed" });
  assert.equal(validateBase(ws, { DELTA_BASE: "push" }).outputs.from, undeployed);
});
