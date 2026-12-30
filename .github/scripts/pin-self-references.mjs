#!/usr/bin/env node
// Release-time pinning for publish-tag.yml (dogfood finding F9).
//
// A `uses:` ref must be a literal, so the reusable workflows cannot choose the
// version of their own composite actions at run time. In CairnCI-Internal they
// call `Fossiltalk/CairnCI-Public/.github/actions/<name>@v1` (the floating
// major), which would let a consumer pinned to sf-validate.yml@v1.4.0 run a
// newer extension-caller once v1 moves. At publish time this script rewrites
// every such self-reference in the published workflow and action files to the
// exact release tag, then refuses the release if any self-reference still
// points anywhere else.
//
// Scope: YAML files under <dir>/.github only. docs/ and examples/ are left
// alone: there consumers choose their own pin.
//
// Usage: node .github/scripts/pin-self-references.mjs <vX.Y.Z> <published-tree-dir>

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// `uses: Fossiltalk/CairnCI-Public/.github/actions/<path>@<ref>`; owner/repo
// are case-insensitive on GitHub.
const SELF_REF = /(Fossiltalk\/CairnCI-Public\/\.github\/actions\/[A-Za-z0-9._\/-]+)@([^\s"'#]+)/gi;

function yamlFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : yamlFiles(p);
    return /\.ya?ml$/.test(e.name) ? [p] : [];
  });
}

// Returns { rewritten: [{file, from, to}], stray: [{file, ref}] }.
export function pinSelfReferences(tag, root, { write = true } = {}) {
  const m = /^(v\d+)\.\d+\.\d+$/.exec(tag);
  if (!m) throw new Error(`'${tag}' is not a release tag (vMAJOR.MINOR.PATCH)`);
  const major = m[1];
  const rewritten = [];
  const stray = [];
  for (const file of yamlFiles(path.join(root, ".github"))) {
    const rel = path.relative(root, file);
    const before = fs.readFileSync(file, "utf8");
    const after = before.replace(SELF_REF, (all, action, ref) => {
      if (ref !== major) return all;
      rewritten.push({ file: rel, from: `${action}@${ref}`, to: `${action}@${tag}` });
      return `${action}@${tag}`;
    });
    for (const [, action, ref] of after.matchAll(SELF_REF)) {
      if (ref !== tag) stray.push({ file: rel, ref: `${action}@${ref}` });
    }
    if (write && after !== before) fs.writeFileSync(file, after);
  }
  return { rewritten, stray };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [tag, root] = process.argv.slice(2);
  if (!tag || !root) {
    console.error("usage: pin-self-references.mjs <vX.Y.Z> <published-tree-dir>");
    process.exit(2);
  }
  let result;
  try {
    result = pinSelfReferences(tag, root);
  } catch (e) {
    console.log(`::error::${e.message}`);
    process.exit(1);
  }
  for (const r of result.rewritten) console.log(`pinned ${r.file}: ${r.from} -> ${r.to}`);
  for (const s of result.stray) {
    console.log(`::error file=${s.file}::Self-reference ${s.ref} is not pinned to ${tag}. Every CairnCI-Public action a published workflow calls must use the exact release tag.`);
  }
  if (result.stray.length) process.exit(1);
  console.log(`${result.rewritten.length} self-reference(s) pinned to ${tag}.`);
}
