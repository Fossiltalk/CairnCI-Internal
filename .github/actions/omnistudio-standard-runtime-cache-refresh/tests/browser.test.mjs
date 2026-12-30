// Unit tests for the shared browser helpers (lib/browser.mjs). All fakes:
// no Chrome, no playwright-core install needed, no org.
//   node --test .github/actions/omnistudio-standard-runtime-cache-refresh/tests/browser.test.mjs

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CI_CHROME_ARGS,
  closeQuietly,
  findBrowserExecutable,
  frontdoorUrl,
  launchBrowser,
  openSalesforcePage,
  orgUrl,
  pageText,
  waitForPageSignal,
} from "../lib/browser.mjs";
import { frontdoorUrl as reExported } from "../lib/cache-refresh.mjs";

const SESSION = { instanceUrl: "https://acme.my.salesforce.com/", accessToken: "00D!tok" };

test("launchBrowser drives the given Chrome headless through playwright-core's chromium", async () => {
  let opts;
  const browser = await launchBrowser("/usr/bin/google-chrome", {
    load: async () => ({ chromium: { launch: async (o) => { opts = o; return "browser"; } } }),
  });
  assert.equal(browser, "browser");
  assert.deepEqual(opts, { executablePath: "/usr/bin/google-chrome", headless: true, args: CI_CHROME_ARGS });
});

test("findBrowserExecutable keeps its order: setting, env vars, known paths", () => {
  const has = (p) => p === "/env/chrome" || p === "/usr/bin/google-chrome";
  assert.equal(findBrowserExecutable({ browserExecutable: "/missing" }, { CHROME_PATH: "/env/chrome" }, has), "/env/chrome");
  assert.equal(findBrowserExecutable({}, {}, has), "/usr/bin/google-chrome");
  assert.equal(findBrowserExecutable({}, {}, () => false), null);
  assert.equal(findBrowserExecutable({}, { PUPPETEER_EXECUTABLE_PATH: "/env/chrome" }, has), "/env/chrome",
    "the puppeteer-era variable still works");
});

test("openSalesforcePage logs in through frontdoor.jsp and lands on the path", async () => {
  const calls = [];
  const page = { goto: async (url, o) => calls.push({ url, o }) };
  const got = await openSalesforcePage({ newPage: async () => page }, SESSION, "/apex/P?id=1", { timeoutMs: 5000 });
  assert.equal(got, page);
  assert.equal(calls[0].url, frontdoorUrl(SESSION.instanceUrl, SESSION.accessToken, "/apex/P?id=1"));
  assert.match(calls[0].url, /^https:\/\/acme\.my\.salesforce\.com\/secur\/frontdoor\.jsp\?sid=/);
  assert.deepEqual(calls[0].o, { waitUntil: "domcontentloaded", timeout: 5000 });
  assert.equal(reExported, frontdoorUrl, "cache-refresh.mjs still exports frontdoorUrl");
});

test("waitForPageSignal passes options in playwright's third position and returns the value", async () => {
  let args;
  const page = { waitForFunction: async (...a) => { args = a; return { jsonValue: async () => "ok" }; } };
  assert.equal(await waitForPageSignal(page, "1", { timeoutMs: 7000 }), "ok");
  assert.deepEqual(args, ["1", undefined, { timeout: 7000, polling: 500 }]);
});

test("orgUrl, pageText and closeQuietly", async () => {
  assert.equal(orgUrl(SESSION, "/lightning"), "https://acme.my.salesforce.com/lightning");
  assert.equal(await pageText({ evaluate: async () => "hello" }), "hello");
  assert.equal(await pageText({ evaluate: async () => { throw new Error("gone"); } }), "(page text unavailable)");
  await closeQuietly(undefined);
  await closeQuietly({ close: async () => { throw new Error("already closed"); } });
});
