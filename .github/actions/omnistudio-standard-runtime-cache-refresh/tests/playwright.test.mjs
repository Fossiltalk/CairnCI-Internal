// Unit tests for choosing the playwright-core copy (lib/playwright.mjs):
// the shipped vendor/ copy, an install at run time, and the fallbacks.
// npm and the filesystem are faked; nothing is installed.
//   node --test .github/actions/omnistudio-standard-runtime-cache-refresh/tests/playwright.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isValidPlaywrightSpec, resolvePlaywright } from "../lib/playwright.mjs";
import { resolveSettings } from "../lib/cache-refresh.mjs";

const VENDOR = "/action/vendor/playwright-core";
const quiet = { log: () => {} };

/** Fake fs holding a vendored copy (version or null) plus whatever npm "installs". */
function fakeWorld({ vendored = "1.66.1", npmVersion = "1.70.0", npmFails = false } = {}) {
  const files = new Map();
  if (vendored) files.set(path.join(VENDOR, "package.json"), JSON.stringify({ version: vendored }));
  const runs = [];
  const run = (cmd, args) => {
    runs.push(args);
    if (npmFails) return { status: 1, stderr: "npm error code ENOTFOUND registry.npmjs.org" };
    const dir = args[args.indexOf("--prefix") + 1];
    const spec = args.at(-1).replace("playwright-core@", "");
    files.set(path.join(dir, "node_modules", "playwright-core", "package.json"),
      JSON.stringify({ version: spec === "latest" ? npmVersion : spec }));
    return { status: 0 };
  };
  return {
    runs,
    opts: { vendorDir: VENDOR, installRoot: "/tmp/rt", logger: quiet, run,
      exists: (p) => files.has(p), read: (p) => files.get(p) },
  };
}

test("stable installs npm's latest and uses it", () => {
  const w = fakeWorld();
  const got = resolvePlaywright({ requested: "stable", ...w.opts });
  assert.equal(got.source, "installed");
  assert.equal(got.version, "1.70.0");
  assert.equal(w.runs[0].at(-1), "playwright-core@latest");
  assert.ok(w.runs[0].includes("--ignore-scripts"));
});

test("stable falls back to the shipped copy, with a notice, when npm can't be reached", () => {
  const w = fakeWorld({ npmFails: true });
  const lines = [];
  const got = resolvePlaywright({ requested: "stable", ...w.opts, logger: { log: (l) => lines.push(l) } });
  assert.deepEqual(got, { dir: VENDOR, version: "1.66.1", source: "bundled" });
  assert.match(lines.join("\n"), /::notice::Could not install the latest playwright-core/);
});

test("stable with no network and no shipped copy throws, so activation warns", () => {
  const w = fakeWorld({ npmFails: true, vendored: null });
  assert.throws(() => resolvePlaywright({ requested: "stable", ...w.opts }), /no playwright-core copy was found/);
});

test("bundled uses the shipped copy and never runs npm (air-gapped)", () => {
  const w = fakeWorld();
  assert.deepEqual(resolvePlaywright({ requested: "bundled", ...w.opts }), { dir: VENDOR, version: "1.66.1", source: "bundled" });
  assert.equal(w.runs.length, 0);
  assert.throws(() => resolvePlaywright({ requested: "bundled", ...fakeWorld({ vendored: null }).opts }), /'bundled' but no playwright-core copy/);
});

test("a pinned version that matches the shipped copy needs no network", () => {
  const w = fakeWorld();
  assert.equal(resolvePlaywright({ requested: "1.66.1", ...w.opts }).source, "bundled");
  assert.equal(w.runs.length, 0);
});

test("a different pinned version is installed, and failing that is an error, not a silent fallback", () => {
  const w = fakeWorld();
  const got = resolvePlaywright({ requested: "1.64.0", ...w.opts });
  assert.equal(got.version, "1.64.0");
  assert.equal(got.source, "installed");
  const offline = fakeWorld({ npmFails: true });
  assert.throws(() => resolvePlaywright({ requested: "1.64.0", ...offline.opts }), /was requested, so the shipped 1\.66\.1 is not used/);
});

test("only keywords and semver versions or ranges are accepted", () => {
  for (const ok of ["stable", "latest", "bundled", "1.66.1", "^1.66.0", "~1.66", "1.67.0-beta.1", ">=1.60 <2"]) {
    assert.ok(isValidPlaywrightSpec(ok), ok);
  }
  for (const bad of ["", "file:../x", "github:user/repo", "https://evil.example/p.tgz", "../vendor", "next"]) {
    assert.ok(!isValidPlaywrightSpec(bad), bad);
  }
  assert.equal(resolveSettings({}).playwrightVersion, "stable");
  assert.equal(resolveSettings({ policy: { playwrightVersion: "bundled" } }).playwrightVersion, "bundled");
  assert.equal(resolveSettings({ inputs: { playwrightVersion: "1.66.1" }, policy: { playwrightVersion: "bundled" } }).playwrightVersion, "1.66.1");
  assert.throws(() => resolveSettings({ inputs: { playwrightVersion: "file:/tmp/x" } }), /playwrightVersion must be/);
});

test("the shipped vendor/ copy is the version package-lock.json pins", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));
  const vendored = JSON.parse(fs.readFileSync(path.join(root, "vendor", "playwright-core", "package.json"), "utf8"));
  assert.equal(vendored.version, lock.packages["node_modules/playwright-core"].version);
});
