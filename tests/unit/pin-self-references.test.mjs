// Org-free tests for .github/scripts/pin-self-references.mjs, the release-time
// pinning publish-tag.yml applies to the published tree (dogfood finding F9).
//   node --test tests/unit/*.test.mjs

import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { repoRoot } from "../lib/workflow-scripts.mjs";
import { pinSelfReferences } from "../../.github/scripts/pin-self-references.mjs";

const SCRIPT = path.join(repoRoot, ".github", "scripts", "pin-self-references.mjs");

let dirs = [];
function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "pin-"));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  dirs = [];
});

function put(root, rel, text) {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), text);
}

// Dry run of the real publish: lay down the published workflow and action files
// the way publish-tag.yml does, then pin.
test("every self-reference in the real published files is pinned to the tag", () => {
  const root = tmp();
  for (const rel of [".github/workflows/sf-validate.yml", ".github/workflows/sf-deploy.yml"]) {
    put(root, rel, fs.readFileSync(path.join(repoRoot, rel), "utf8"));
  }
  fs.cpSync(path.join(repoRoot, ".github/actions/extension-caller"),
    path.join(root, ".github/actions/extension-caller"), { recursive: true });

  const { rewritten, stray } = pinSelfReferences("v1.5.0", root);
  assert.deepEqual(stray, []);
  assert.ok(rewritten.length >= 6, `expected the six extension-caller calls, got ${rewritten.length}`);
  for (const rel of [".github/workflows/sf-validate.yml", ".github/workflows/sf-deploy.yml"]) {
    const text = fs.readFileSync(path.join(root, rel), "utf8");
    assert.doesNotMatch(text, /CairnCI-Public\/\.github\/actions\/[^@\s]+@v1(?![.\d])/);
    assert.match(text, /uses: Fossiltalk\/CairnCI-Public\/\.github\/actions\/extension-caller@v1\.5\.0$/m);
  }
});

test("any action under .github/actions is pinned, not just extension-caller", () => {
  const root = tmp();
  put(root, ".github/actions/a/action.yml",
    "runs:\n  steps:\n    - uses: Fossiltalk/CairnCI-Public/.github/actions/other-tool@v1 # nested\n");
  const { rewritten, stray } = pinSelfReferences("v1.2.3", root);
  assert.deepEqual(stray, []);
  assert.equal(rewritten.length, 1);
  assert.match(fs.readFileSync(path.join(root, ".github/actions/a/action.yml"), "utf8"),
    /other-tool@v1\.2\.3 # nested/);
});

test("docs/ and examples/ keep the consumer's own pin", () => {
  const root = tmp();
  const example = "uses: Fossiltalk/CairnCI-Public/.github/actions/extension-caller@v1\n";
  put(root, "examples/caller.yml", example);
  put(root, "docs/x.md", example);
  pinSelfReferences("v1.2.3", root);
  assert.equal(fs.readFileSync(path.join(root, "examples/caller.yml"), "utf8"), example);
  assert.equal(fs.readFileSync(path.join(root, "docs/x.md"), "utf8"), example);
});

test("a self-reference to a branch, SHA or another major fails the release", () => {
  const root = tmp();
  put(root, ".github/workflows/w.yml", [
    "- uses: Fossiltalk/CairnCI-Public/.github/actions/extension-caller@main",
    "- uses: fossiltalk/cairnci-public/.github/actions/extension-caller@v2",
    "- uses: Fossiltalk/CairnCI-Public/.github/actions/extension-caller@v1",
  ].join("\n") + "\n");
  const res = spawnSync(process.execPath, [SCRIPT, "v1.2.3", root], { encoding: "utf8" });
  assert.equal(res.status, 1);
  assert.match(res.stdout, /::error file=\.github\/workflows\/w\.yml::.*extension-caller@main/);
  assert.match(res.stdout, /extension-caller@v2 is not pinned/);
  assert.doesNotMatch(res.stdout, /extension-caller@v1 is not pinned/);
});

test("a non-release tag is refused", () => {
  const res = spawnSync(process.execPath, [SCRIPT, "v1.2.3-rc.1", tmp()], { encoding: "utf8" });
  assert.equal(res.status, 1);
  assert.match(res.stdout, /::error::.*not a release tag/);
});
