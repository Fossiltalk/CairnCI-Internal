// Copy the installed playwright-core (node_modules, pinned by package-lock.json)
// to vendor/playwright-core, the copy the action uses with
// playwright-version: bundled and when the registry can't be reached.
// Run by `npm run build`; CI fails if vendor/ is out of date.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(root, "node_modules", "playwright-core");
const dest = path.join(root, "vendor", "playwright-core");
if (!fs.existsSync(path.join(src, "package.json"))) {
  console.error("node_modules/playwright-core is missing: run npm ci first.");
  process.exit(1);
}
fs.rmSync(dest, { recursive: true, force: true });
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.cpSync(src, dest, { recursive: true });
const { version } = JSON.parse(fs.readFileSync(path.join(dest, "package.json"), "utf8"));
console.log(`vendored playwright-core ${version} -> vendor/playwright-core`);
