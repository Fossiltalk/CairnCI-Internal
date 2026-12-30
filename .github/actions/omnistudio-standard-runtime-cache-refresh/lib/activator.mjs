// Headless-browser activation driver. Drives the org's own compile/activation
// Visualforce pages — the same thing the Designer's Activate button does —
// and watches their DOM completion signals, which surface compile errors the
// Setup UI never shows (design doc §5, §8c).
//
// The browser itself (finding Chrome, launching it with playwright-core,
// logging in with frontdoor.jsp, waiting on page state) lives in the shared
// ./browser.mjs. `launch` and `findExecutable` stay injectable for tests.
//
// DOM signals (confirmed from the live pages' markup):
//   OmniLwcCompile        -> <p id="compiler-message"> text becomes "DONE",
//                            or "ERROR: ..." on failure
//   FlexCardCompilePage   -> a div.compileMessage containing "DONE SUCCESSFULLY"
//                            is injected into #lightning on success

import {
  closeQuietly,
  findBrowserExecutable,
  launchBrowser,
  openSalesforcePage,
  orgUrl,
  pageText,
  waitForPageSignal,
} from "./browser.mjs";
import { compileUrlFor, redactSecrets } from "./cache-refresh.mjs";
import { importPlaywright, resolvePlaywright } from "./playwright.mjs";

export { findBrowserExecutable };

/** Pick the playwright-core copy for this run, then launch Chrome with it. */
async function launchWithResolvedPlaywright(executablePath, settings, logger) {
  const pw = resolvePlaywright({ requested: settings.playwrightVersion, logger });
  logger.log(`Using playwright-core ${pw.version} (${pw.source === "bundled" ? "shipped with the action" : "installed for this run"}).`);
  return launchBrowser(executablePath, { load: () => importPlaywright(pw.dir) });
}

const SIGNALS = {
  // Returns a string verdict once the page reaches a terminal state, else null.
  OmniProcess: `(() => {
    const el = document.getElementById("compiler-message");
    const text = (el && el.textContent || "").trim();
    if (text === "DONE") return "ok";
    if (text.startsWith("ERROR")) return "error";
    return null;
  })()`,
  OmniUiCard: `(() => {
    const els = document.querySelectorAll(".compileMessage");
    for (const el of els) {
      const text = (el.textContent || "").trim();
      if (text.includes("DONE SUCCESSFULLY")) return "ok";
      if (text.toUpperCase().includes("ERROR")) return "error";
    }
    return null;
  })()`,
};

async function driveOne(page, entry, settings, session, logger) {
  const url = orgUrl(session, compileUrlFor(entry, settings));
  const timeoutMs = settings.activationTimeoutSeconds * 1000;
  const attempts = settings.activationRetries + 1;
  let lastDetail = "";
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
      const verdict = await waitForPageSignal(page, SIGNALS[entry.family], { timeoutMs, pollMs: 500 });
      if (verdict === "ok") return { ok: true };
      // Terminal error state: capture the page's full text — this is the
      // error detail the Setup UI hides, and the whole point of the browser.
      lastDetail = `activation page reported an error: ${(await pageText(page)).slice(0, 2000)}`;
    } catch (e) {
      lastDetail = redactSecrets(`activation attempt timed out or crashed after ${settings.activationTimeoutSeconds}s: ${e.message}. Page text: ${(await pageText(page)).slice(0, 2000)}`, session.accessToken);
    }
    logger.log(`${entry.uniqueName}: attempt ${attempt}/${attempts} failed — ${lastDetail.slice(0, 300)}`);
  }
  return { ok: false, detail: lastDetail };
}

/**
 * Activate each planned entry sequentially with one shared browser (§11:
 * launch once per run, clean teardown even on failure). `recheck(entries)`
 * re-runs the SOQL sync check for the entries just activated and returns the
 * set of UniqueNames now confirmed active — the SOQL layer stays the source
 * of truth (§9). `launch` and `findExecutable` are injectable for tests.
 *
 * A missing browser is an expected environment, not an error: some runners
 * (self-hosted, containers) ship no Chrome. Every pending entry then becomes
 * a warn outcome — the job never fails over a missing dependency, and the
 * components are re-detected as out of sync on the next run (§9).
 */
export async function activateAll({
  entries,
  settings,
  session,
  recheck,
  logger = console,
  launch = (exe) => launchWithResolvedPlaywright(exe, settings, logger),
  findExecutable = findBrowserExecutable,
}) {
  const outcomes = [];
  if (entries.length === 0) return outcomes;

  const executablePath = findExecutable(settings);
  if (!executablePath) {
    for (const e of entries) {
      outcomes.push({
        uniqueName: e.uniqueName,
        family: e.family,
        ok: false,
        detail: "no Chrome/Chromium executable found (set browser-executable or CHROME_PATH) — component left unactivated",
      });
    }
    return outcomes;
  }

  let browser;
  try {
    browser = await launch(executablePath);
    // frontdoor.jsp logs the browser session in with the deploy job's access
    // token; land on the first compile URL directly.
    const page = await openSalesforcePage(browser, session, compileUrlFor(entries[0], settings), {
      timeoutMs: settings.activationTimeoutSeconds * 1000,
    });

    const driven = [];
    for (const entry of entries) {
      const res = await driveOne(page, entry, settings, session, logger);
      driven.push({ entry, res });
    }

    // Page said OK is not enough — confirm via SOQL re-query (§8c step 4).
    const saidOk = driven.filter((d) => d.res.ok).map((d) => d.entry);
    const confirmed = saidOk.length > 0 ? await recheck(saidOk) : new Set();
    for (const { entry, res } of driven) {
      if (res.ok && confirmed.has(entry.uniqueName)) {
        outcomes.push({ uniqueName: entry.uniqueName, family: entry.family, ok: true });
      } else if (res.ok) {
        outcomes.push({
          uniqueName: entry.uniqueName,
          family: entry.family,
          ok: false,
          detail: "activation page reported success but the SOQL re-check does not show the component active",
        });
      } else {
        outcomes.push({ uniqueName: entry.uniqueName, family: entry.family, ok: false, detail: res.detail });
      }
    }
  } catch (e) {
    // Browser-level failure (launch, frontdoor, crash): every entry without an
    // outcome yet is unconfirmed — a warning, never a job failure.
    const done = new Set(outcomes.map((o) => o.uniqueName));
    for (const entry of entries) {
      if (!done.has(entry.uniqueName)) {
        outcomes.push({
          uniqueName: entry.uniqueName,
          family: entry.family,
          ok: false,
          detail: redactSecrets(`headless browser failed before this component could be activated: ${e.message}`, session.accessToken),
        });
      }
    }
  } finally {
    await closeQuietly(browser);
  }
  return outcomes;
}
