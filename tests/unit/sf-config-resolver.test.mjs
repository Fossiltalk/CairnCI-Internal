// Org-free tests for the "Resolve configuration" step of both reusable
// workflows (dogfood findings F2, F3): input > config file > default, the
// `delta` alias, and warnings on unknown config keys.
//   node --test tests/unit/*.test.mjs

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { stepNodeScript } from "../lib/workflow-scripts.mjs";

const STEP = "Resolve configuration (input > config file > default)";
const WORKFLOWS = ["sf-validate.yml", "sf-deploy.yml"];

let dirs = [];
afterEach(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  dirs = [];
});

function resolve(wf, cfg, inputs = {}) {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "cfg-"));
  dirs.push(ws);
  const script = path.join(ws, "resolve.cjs");
  fs.writeFileSync(script, stepNodeScript(STEP, wf));
  const cfgPath = path.join(ws, "config.json");
  if (cfg !== undefined) fs.writeFileSync(cfgPath, typeof cfg === "string" ? cfg : JSON.stringify(cfg));
  const envFile = path.join(ws, "github-env");
  fs.writeFileSync(envFile, "");
  const res = spawnSync(process.execPath, [script], {
    cwd: ws, encoding: "utf8",
    env: { PATH: process.env.PATH, GITHUB_ENV: envFile, CONFIG_FILE: cfgPath, ...inputs },
  });
  assert.equal(res.status, 0, res.stderr);
  const env = Object.fromEntries(fs.readFileSync(envFile, "utf8").trim().split("\n")
    .map((l) => l.split(/=(.*)/s).slice(0, 2)));
  return { env, log: res.stdout };
}

for (const wf of WORKFLOWS) {
  test(`${wf}: config 'delta: false' gives full-branch mode`, () => {
    const { env, log } = resolve(wf, { delta: false });
    assert.equal(env.EFFECTIVE_DELTA, "false");
    assert.doesNotMatch(log, /::warning::/);
  });

  test(`${wf}: allowDeltaDeploys wins over the delta alias, with a warning`, () => {
    const { env, log } = resolve(wf, { delta: true, allowDeltaDeploys: false });
    assert.equal(env.EFFECTIVE_DELTA, "false");
    assert.match(log, /::warning::.*both 'delta' and 'allowDeltaDeploys'/);
  });

  test(`${wf}: the delta input still beats the config file`, () => {
    const { env } = resolve(wf, { delta: false }, { IN_DELTA: "true" });
    assert.equal(env.EFFECTIVE_DELTA, "true");
  });

  test(`${wf}: an unknown key warns, $comment does not`, () => {
    const { log } = resolve(wf, { $comment: "x", testlevel: "NoTestRun" });
    assert.match(log, /::warning::Unknown key 'testlevel'/);
    assert.doesNotMatch(log, /\$comment/);
  });

  test(`${wf}: null counts as unset, and prototype names are unknown keys`, () => {
    const { env, log } = resolve(wf, '{"allowDeltaDeploys": null, "delta": false, "wait": null, "constructor": 1}');
    assert.equal(env.EFFECTIVE_DELTA, "false");
    assert.equal(env.EFFECTIVE_WAIT, "60");
    assert.match(log, /::warning::Unknown key 'constructor'/);
    assert.doesNotMatch(log, /both 'delta'/);
  });

  test(`${wf}: a non-object config file is ignored with a warning`, () => {
    const { env, log } = resolve(wf, "[1,2]");
    assert.match(log, /::warning::.*not a JSON object/);
    assert.equal(env.EFFECTIVE_SOURCE_DIR, "force-app");
  });

  test(`${wf}: the shipped examples/config.json resolves without warnings`, () => {
    const example = fs.readFileSync(new URL("../../examples/config.json", import.meta.url), "utf8");
    const { log } = resolve(wf, example);
    assert.doesNotMatch(log, /::warning::/);
  });
}

test("a key of the other workflow is not reported as unknown", () => {
  assert.doesNotMatch(resolve("sf-validate.yml", { omnistudioStandardRuntimeFirst: true }).log, /::warning::/);
  assert.doesNotMatch(resolve("sf-deploy.yml", { minCoverage: 80 }).log, /::warning::/);
});
