const { chromium } = require("playwright-core");
const EXEC = "C:\\Users\\gopal\\AppData\\Local\\ms-playwright\\chromium-1248\\chrome-win64\\chrome.exe";
const BASE_URL = "http://localhost:5173";
function log(m) { process.stdout.write(m + "\n"); }

async function main() {
  const browser = await chromium.launch({ executablePath: EXEC, headless: true });
  const page = await (await browser.newContext()).newPage();
  // For each console error, print its source location (the failing resource URL).
  page.on("console", (m) => {
    if (m.type() === "error") {
      const loc = m.location();
      log(`CONSOLE-ERR text="${m.text()}" @ ${loc.url || "(no url)"}${loc.lineNumber != null ? ":" + loc.lineNumber : ""}`);
    }
  });
  // Also track raw request/response for any 404 regardless of initiator.
  page.on("response", (res) => { if (res.status() === 404) log(`RESP-404 ${res.request().method()} ${res.url()}`); });
  await page.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 20000 });
  await page.waitForTimeout(4000);
  log("== done ==");
  await browser.close();
}
main().catch((e) => { log("FATAL: " + e.message); process.exit(2); });
