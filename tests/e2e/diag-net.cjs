const { chromium } = require("playwright-core");
const EXEC = "C:\\Users\\gopal\\AppData\\Local\\ms-playwright\\chromium-1248\\chrome-win64\\chrome.exe";
const BASE_URL = "http://localhost:5173";
function log(m) { process.stdout.write(m + "\n"); }

async function main() {
  const browser = await chromium.launch({ executablePath: EXEC, headless: true });
  const page = await (await browser.newContext()).newPage();
  const bad = [];
  page.on("response", (res) => { if (res.status() >= 400) bad.push(`${res.status()} ${res.request().method()} ${res.url()}`); });
  page.on("requestfailed", (r) => bad.push(`FAILED ${r.method()} ${r.url()} -> ${r.failure()?.errorText}`));
  await page.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 15000 });
  await page.waitForTimeout(3500);
  log("== non-2xx / failed requests on cold load (no auth) ==");
  log(bad.length ? bad.join("\n") : "(none)");
  await browser.close();
}
main().catch((e) => { log("FATAL: " + e.message); process.exit(2); });
