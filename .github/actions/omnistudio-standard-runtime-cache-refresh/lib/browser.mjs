// Shared headless-browser helpers for CairnCI extensions: find the runner's
// Chrome, launch it through playwright-core, log in to Salesforce with the
// deploy job's session, and wait for a page to reach a state. Nothing here
// knows about OmniStudio, so a later extension (UI validation, for one) can
// reuse it as is.
//
// Which playwright-core gets loaded (the shipped copy or one installed at run
// time) is decided by ./playwright.mjs; launchBrowser() takes the loader, so
// unit tests run without playwright-core present. playwright-core downloads
// no browser: we drive the Chrome the runner already has.
//
// This module imports nothing but node:fs, so any extension can reuse it.

import fs from "node:fs";

const CHROME_CANDIDATES = [
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium-browser",
  "/usr/bin/chromium",
  "/opt/google/chrome/chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
];

/**
 * Resolve a Chrome/Chromium binary: setting > env vars > known paths.
 * PUPPETEER_EXECUTABLE_PATH is still read so runners configured for the
 * puppeteer-based releases keep working.
 */
export function findBrowserExecutable(settings = {}, env = process.env, exists = fs.existsSync) {
  const candidates = [
    settings.browserExecutable,
    env.PUPPETEER_EXECUTABLE_PATH,
    env.CHROME_PATH,
    env.CHROME_BIN,
    ...CHROME_CANDIDATES,
  ].filter(Boolean);
  for (const c of candidates) {
    if (exists(c)) return c;
  }
  return null;
}

/** Chrome flags that make headless runs work in CI containers. */
export const CI_CHROME_ARGS = ["--no-sandbox", "--disable-dev-shm-usage"];

/**
 * Launch headless Chrome at `executablePath` with playwright-core.
 * `load` returns the playwright-core module (see ./playwright.mjs).
 */
export async function launchBrowser(executablePath, { load }) {
  const { chromium } = await load();
  return chromium.launch({ executablePath, headless: true, args: CI_CHROME_ARGS });
}

/** frontdoor.jsp URL that logs a browser in with an access token, landing on `retUrl`. */
export function frontdoorUrl(instanceUrl, accessToken, retUrl) {
  const base = String(instanceUrl).replace(/\/+$/, "");
  return `${base}/secur/frontdoor.jsp?sid=${encodeURIComponent(accessToken)}&retURL=${encodeURIComponent(retUrl)}`;
}

/**
 * Open a page logged in to the org of `session` ({ instanceUrl, accessToken }),
 * landing on `retPath` (a path such as /lightning or /apex/SomePage).
 */
export async function openSalesforcePage(browser, session, retPath, { timeoutMs }) {
  const page = await browser.newPage();
  await page.goto(frontdoorUrl(session.instanceUrl, session.accessToken, retPath), {
    waitUntil: "domcontentloaded",
    timeout: timeoutMs,
  });
  return page;
}

/** Absolute URL for a path on the org of `session`. */
export function orgUrl(session, path) {
  return String(session.instanceUrl).replace(/\/+$/, "") + path;
}

/**
 * Wait until the page expression `expression` (a string evaluated in the page)
 * returns a truthy value, polling every `pollMs`, and return that value.
 * Throws on timeout.
 */
export async function waitForPageSignal(page, expression, { timeoutMs, pollMs = 500 }) {
  // playwright-core: waitForFunction(pageFunction, arg, options).
  const handle = await page.waitForFunction(expression, undefined, { timeout: timeoutMs, polling: pollMs });
  return handle.jsonValue();
}

/** The page's visible text, for diagnostics. Never throws. */
export async function pageText(page) {
  try {
    return await page.evaluate("document.body ? document.body.innerText : ''");
  } catch {
    return "(page text unavailable)";
  }
}

/** Close the browser, ignoring teardown errors. */
export async function closeQuietly(browser) {
  if (!browser) return;
  try {
    await browser.close();
  } catch {
    /* teardown best-effort */
  }
}
