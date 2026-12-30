// Picks which playwright-core this run uses. Shared with any extension that
// drives a browser through ./browser.mjs.
//
// Two ways to run, both supported:
//   - The copy committed under vendor/playwright-core/ (fixed version, no
//     network). This is what an air-gapped pipeline that vendors CairnCI uses.
//   - A copy installed from the npm registry at run time, for `stable`
//     (npm's `latest` dist-tag) or a version you name. npm's own config
//     (registry, proxy, auth) applies, so an internal mirror works too.
//
// playwright-core can't be bundled into dist/: it reads its own package
// files from disk when it loads. So it is always loaded from a real package
// directory, never from the bundle.

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const PLAYWRIGHT_KEYWORDS = ["stable", "latest", "bundled"];

// Exact versions and plain semver ranges only. No URLs, paths, git specs or
// tags beyond the keywords above, so a setting can't pull code from elsewhere.
const VERSION_SPEC = /^[0-9xX*^~<>=| .\-]+[0-9A-Za-z.\-]*$/;

/** True when `spec` is a keyword or a semver version/range. */
export function isValidPlaywrightSpec(spec) {
  const s = String(spec ?? "").trim();
  return PLAYWRIGHT_KEYWORDS.includes(s) || (s.length <= 64 && VERSION_SPEC.test(s));
}

function readVersion(pkgDir, exists = fs.existsSync, read = fs.readFileSync) {
  const p = path.join(pkgDir, "package.json");
  if (!pkgDir || !exists(p)) return null;
  try {
    return JSON.parse(read(p, "utf8")).version || null;
  } catch {
    return null;
  }
}

/** Default location of the committed copy: <action>/vendor/playwright-core. */
export function defaultVendorDir(env = process.env, argv1 = process.argv[1]) {
  if (env.CAIRNCI_PLAYWRIGHT_VENDOR_DIR) return env.CAIRNCI_PLAYWRIGHT_VENDOR_DIR;
  // dist/index.mjs (or refresh.mjs) sits one level below the action root.
  const here = argv1 ? path.dirname(path.resolve(argv1)) : process.cwd();
  const up = path.basename(here) === "dist" ? path.dirname(here) : here;
  return path.join(up, "vendor", "playwright-core");
}

/** npm install playwright-core@<spec> into its own directory under installRoot. */
function install(spec, { installRoot, run, timeoutMs, exists, read }) {
  const dir = path.join(installRoot, `cairnci-playwright-core-${spec.replace(/[^0-9A-Za-z.-]+/g, "_")}`);
  const pkgDir = path.join(dir, "node_modules", "playwright-core");
  const npm = process.platform === "win32" ? "npm.cmd" : "npm";
  const res = run(npm, [
    "install", "--prefix", dir, "--no-save", "--no-package-lock", "--no-audit", "--no-fund",
    "--ignore-scripts", "--loglevel=error", `playwright-core@${spec}`,
  ], { encoding: "utf8", timeout: timeoutMs });
  const version = res && res.status === 0 ? readVersion(pkgDir, exists, read) : null;
  if (!version) {
    const out = String(res?.stderr || res?.stdout || "");
    // npm prints its error code (ENOTFOUND, ETIMEDOUT, E404...) on one line,
    // then advice; the code is what tells you what went wrong.
    const code = /npm (?:error|ERR!) code (\S+)/.exec(out)?.[1];
    const why = res?.error ? res.error.message : code ? `npm error ${code}` : out.trim().split("\n").slice(-2).join(" ");
    return { ok: false, detail: `npm install playwright-core@${spec} failed${why ? `: ${why.slice(0, 300)}` : ""}` };
  }
  return { ok: true, dir: pkgDir, version };
}

/**
 * Decide which playwright-core to use for `requested`:
 *   stable / latest  install npm's latest; fall back to the committed copy
 *                    (with a notice) when the registry can't be reached
 *   bundled          the committed copy only; never touches the network
 *   <version/range>  the committed copy when its version is exactly that,
 *                    otherwise install it; no fallback, since you asked for it
 * Returns { dir, version, source: "bundled" | "installed" }; throws when no
 * usable copy exists, which the caller turns into warn outcomes.
 */
export function resolvePlaywright({
  requested = "stable",
  vendorDir = defaultVendorDir(),
  installRoot = process.env.RUNNER_TEMP || process.env.TMPDIR || "/tmp",
  logger = console,
  run = spawnSync,
  timeoutMs = 120000,
  exists = fs.existsSync,
  read = fs.readFileSync,
} = {}) {
  const spec = String(requested || "stable").trim();
  if (!isValidPlaywrightSpec(spec)) {
    throw new Error(`playwrightVersion must be stable, bundled or a version such as 1.66.1 (got '${spec}')`);
  }
  const vendored = readVersion(vendorDir, exists, read);
  const useVendored = () => ({ dir: vendorDir, version: vendored, source: "bundled" });
  const opts = { installRoot, run, timeoutMs, exists, read };

  if (spec === "bundled") {
    if (!vendored) throw new Error(`playwrightVersion is 'bundled' but no playwright-core copy was found at ${vendorDir}`);
    return useVendored();
  }
  if (spec === "stable" || spec === "latest") {
    const got = install("latest", opts);
    if (got.ok) return { dir: got.dir, version: got.version, source: "installed" };
    if (!vendored) throw new Error(`${got.detail}, and no playwright-core copy was found at ${vendorDir}`);
    logger.log(`::notice::Could not install the latest playwright-core (${got.detail}); using the copy shipped with the action (${vendored}). Set playwright-version: bundled to skip the install.`);
    return useVendored();
  }
  if (vendored && vendored === spec) return useVendored();
  const got = install(spec, opts);
  if (!got.ok) throw new Error(`${got.detail} (playwrightVersion '${spec}' was requested, so the shipped ${vendored || "copy"} is not used instead)`);
  return { dir: got.dir, version: got.version, source: "installed" };
}

/** Load the playwright-core module from a resolved package directory. */
export async function importPlaywright(dir) {
  // webpackIgnore keeps ncc from turning this into a lookup inside the bundle:
  // the module lives on disk, outside dist/.
  return import(/* webpackIgnore: true */ pathToFileURL(path.join(dir, "index.mjs")).href);
}
