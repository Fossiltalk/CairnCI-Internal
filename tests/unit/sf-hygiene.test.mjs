// Org-free tests for the security/correctness hygiene of both reusable
// workflows (dogfood findings F6, F7, F8, F12):
//   node --test tests/unit/*.test.mjs
//
// Embedded step scripts are extracted by step name (tests/lib/workflow-scripts.mjs)
// and run with stub `gh`/`sf` binaries on PATH.

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { readWorkflow, stepLines, stepRun } from "../lib/workflow-scripts.mjs";

const WORKFLOWS = ["sf-validate.yml", "sf-deploy.yml"];

let dirs = [];
function tmp(prefix = "cc-") {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  dirs = [];
});

function runBash(script, { cwd, env = {}, binDir } = {}) {
  const ws = cwd || tmp("ws-");
  const outFile = path.join(ws, "github-output");
  fs.writeFileSync(outFile, "");
  const PATH = binDir ? `${binDir}:${process.env.PATH}` : process.env.PATH;
  const res = spawnSync("bash", ["-c", script], {
    cwd: ws, encoding: "utf8",
    env: { ...process.env, PATH, GITHUB_OUTPUT: outFile, ...env },
  });
  const output = fs.readFileSync(outFile, "utf8");
  return { ...res, output };
}

function stub(binDir, name, body) {
  fs.mkdirSync(binDir, { recursive: true });
  const f = path.join(binDir, name);
  fs.writeFileSync(f, `#!/usr/bin/env bash\n${body}\n`);
  fs.chmodSync(f, 0o755);
}

// --- F12: pre-flight ----------------------------------------------------------
for (const wf of WORKFLOWS) {
  const script = stepRun("Pre-flight checks", wf);

  test(`${wf}: pre-flight rejects an empty SFDX_AUTH_URL`, () => {
    const r = runBash(script, { env: { SFDX_AUTH_URL: "" } });
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /empty or not set/);
  });

  test(`${wf}: pre-flight rejects the redacted placeholder without echoing it`, () => {
    const value = "[REDACTED] Use 'sf org auth show-sfdx-auth-url' to view";
    const r = runBash(script, { env: { SFDX_AUTH_URL: value } });
    assert.notEqual(r.status, 0);
    const all = r.stdout + r.stderr;
    assert.match(all, /must start with force:\/\//);
    assert.match(all, /sf org auth show-sfdx-auth-url/);
    assert.ok(!all.includes("[REDACTED]"), "the secret value must never be echoed");
  });

  test(`${wf}: pre-flight accepts a force:// URL silently`, () => {
    const r = runBash(script, { env: { SFDX_AUTH_URL: "force://PlatformCLI::secret@example.my.salesforce.com" } });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!(r.stdout + r.stderr).includes("secret"));
  });
}

// --- F6 / F7: toolchain cache -----------------------------------------------------
for (const wf of WORKFLOWS) {
  test(`${wf}: the toolchain cache never stores org auth, is keyed by arch and can be turned off`, () => {
    const step = stepLines("Cache Salesforce toolchain", wf).join("\n");
    assert.ok(!/~\/\.sf(\s|$|dx)/m.test(step), "~/.sf or ~/.sfdx must not be cached");
    assert.match(step, /runner\.arch/);
    assert.match(step, /if: inputs\.cache-toolchain/);
    const yaml = readWorkflow(wf);
    assert.match(yaml, /cache-toolchain:\n(?: +\S[^\n]*\n)*? +type: boolean\n +default: true/);
  });

  test(`${wf}: the job logs out of its own org login after every extension phase`, () => {
    const yaml = readWorkflow(wf);
    const names = [...yaml.matchAll(/^      - name: (.*)$/gm)].map((m) => m[1]);
    const logout = names.indexOf("Log out of target org");
    assert.ok(logout > Math.max(...names.map((n, i) => (n.startsWith("Extensions") ? i : -1))),
      "logout must come after every extension phase");
    assert.ok(names.slice(logout + 1).every((n) => /scratch org|Dev Hub/.test(n)),
      "only scratch-org cleanup may follow the logout");
    assert.match(stepLines("Log out of target org", wf).join("\n"), /if: always\(\) && env\.CAIRNCI_LOGGED_IN == 'true'/);
    assert.match(stepRun("Authenticate to target org", wf), /CAIRNCI_LOGGED_IN=true" >> "\$GITHUB_ENV"/);
  });
}

// --- F8: quick-deploy lookup surfaces a 403 ----------------------------------------
function gitRepo() {
  const ws = tmp("repo-");
  const g = (...a) => spawnSync("git", a, { cwd: ws, encoding: "utf8" });
  g("init", "-q");
  fs.writeFileSync(path.join(ws, "f.txt"), "x");
  g("add", ".");
  g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  return ws;
}

function lookup(listBehaviour) {
  const ws = gitRepo();
  const bin = path.join(ws, "stub-bin");
  stub(bin, "unzip", "exit 1");
  stub(bin, "gh", `
case "$*" in
  *"/actions/artifacts?"*) ${listBehaviour} ;;

  *) exit 1 ;;
esac`);
  return runBash(stepRun("Find a reusable validation job-id"), {
    cwd: ws, binDir: bin,
    env: { GITHUB_REPOSITORY: "o/r", REPO_ID: "123", DELTA_FROM: "HEAD", DELTA: "true", ALLOW_DESTRUCTIVE: "false" },
  });
}

test("sf-deploy.yml: a 403 listing artifacts names the missing actions: read", () => {
  const r = lookup(`echo "gh: Resource not accessible by integration (HTTP 403)" >&2; exit 1`);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /::notice::.*actions: read/);
  assert.match(r.output, /^job-id=$/m);
});

test("sf-deploy.yml: any other listing failure is reported, not swallowed", () => {
  const r = lookup(`echo "gh: Server Error (HTTP 502)" >&2; exit 1`);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /::notice::.*listing artifacts failed.*HTTP 502/);
  assert.match(r.output, /^job-id=$/m);
});

test("sf-deploy.yml: an empty artifact list falls back quietly", () => {
  const r = lookup(`exit 0`);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /::notice::/);
  assert.match(r.stdout, /No validation matches/);
  assert.match(r.output, /^job-id=$/m);
});

// --- F8: actions: read -----------------------------------------------------------
test("sf-deploy.yml requests actions: read, and the example caller grants every scope it requests", () => {
  const scopes = (text) => {
    const m = text.match(/\n    permissions:\n((?:      [a-z-]+: [a-z]+\n)+)/);
    assert.ok(m, "no job-level permissions block");
    return Object.fromEntries(m[1].trim().split("\n").map((l) => l.trim().split(": ")));
  };
  const job = scopes(readWorkflow("sf-deploy.yml"));
  assert.equal(job.actions, "read");
  const example = scopes(fs.readFileSync(new URL("../../examples/caller-deploy.yml", import.meta.url), "utf8"));
  assert.deepEqual(example, job);
});

test("every internal caller of sf-deploy.yml grants actions: read", () => {
  const dir = new URL("../../.github/workflows/", import.meta.url);
  for (const f of fs.readdirSync(dir)) {
    const text = fs.readFileSync(new URL(f, dir), "utf8");
    if (!/uses: \.\/\.github\/workflows\/sf-deploy\.yml/.test(text)) continue;
    if (!/^permissions:|^    permissions:/m.test(text)) continue;
    assert.match(text, /^\s+actions: read/m, `${f} sets permissions but not actions: read`);
  }
});
