// Drift guard between docs/consumer-setup.md and the reusable workflows
// (dogfood findings F3, F4): the toolchain defaults table and the config-key
// table must match what the workflows actually do.
//   node --test tests/unit/*.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { repoRoot, readWorkflow, stepNodeScript } from "../lib/workflow-scripts.mjs";

const docs = fs.readFileSync(path.join(repoRoot, "docs", "consumer-setup.md"), "utf8");
const WORKFLOWS = { validate: "sf-validate.yml", deploy: "sf-deploy.yml" };

function inputDefault(yaml, name) {
  const m = yaml.match(new RegExp(`\\n      ${name}:\\n(?:        .*\\n)*?        default: "?([^"\\n]*)"?\\n`));
  assert.ok(m, `no default for input ${name}`);
  return m[1];
}

function docsDefault(name) {
  const m = docs.match(new RegExp("\\| `" + name + "` *\\| `([^`]*)`"));
  assert.ok(m, `no docs row for ${name}`);
  return m[1].replace(/^""$/, "");
}

for (const name of ["node-version", "sf-cli-version", "sgd-version"]) {
  test(`docs default for ${name} matches both workflows`, () => {
    for (const wf of Object.values(WORKFLOWS)) {
      assert.equal(docsDefault(name), inputDefault(readWorkflow(wf), name), `${wf} vs docs`);
    }
  });
}

test("the docs config-key table lists exactly the keys each resolver reads", () => {
  const rows = [...docs.matchAll(/^\| `(\w+)` \| `[\w-]+` \| `([^`]*)` \| ([a-z, ]+) \|$/gm)]
    .map(([, key, def, by]) => ({ key, def, by: by.split(", ") }));
  assert.ok(rows.length >= 9, "config-key table not found");
  for (const [short, wf] of Object.entries(WORKFLOWS)) {
    const script = stepNodeScript("Resolve configuration (input > config file > default)", wf);
    const defaults = Function(`return ${script.match(/const defaults = (\{[^\n]*\});/)[1]}`)();
    const used = Object.keys(defaults);
    const documented = rows.filter((r) => r.by.includes(short));
    assert.deepEqual(documented.map((r) => r.key).sort(), used.sort(), `${wf} keys`);
    for (const r of documented) {
      assert.equal(r.def.replace(/^""$/, ""), defaults[r.key], `${wf} default for ${r.key}`);
    }
  }
});

test("both resolvers share one allKeys list, the union of their defaults", () => {
  const parse = (wf) => {
    const script = stepNodeScript("Resolve configuration (input > config file > default)", wf);
    const lit = (name) => Function(`return ${script.match(new RegExp(`const ${name} = ([\\[{][^\\n]*[\\]}]);`))[1]}`)();
    return { all: lit("allKeys"), defaults: Object.keys(lit("defaults")) };
  };
  const v = parse("sf-validate.yml");
  const d = parse("sf-deploy.yml");
  assert.deepEqual(v.all, d.all);
  assert.deepEqual([...new Set([...v.defaults, ...d.defaults])].sort(), [...v.all].sort());
});

test("docs defaults for the validate-only scratch inputs match sf-validate.yml", () => {
  for (const name of ["org-mode", "scratch-def-file", "scratch-permission-sets"]) {
    assert.equal(docsDefault(name), inputDefault(readWorkflow("sf-validate.yml"), name), name);
    assert.doesNotMatch(readWorkflow("sf-deploy.yml"), new RegExp(`\\n      ${name}:\\n`), `${name} must stay validate-only`);
  }
});
