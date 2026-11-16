const { chromium } = require("playwright-core");
const EXEC = "C:\\Users\\gopal\\AppData\\Local\\ms-playwright\\chromium-1248\\chrome-win64\\chrome.exe";
const BASE_URL = "http://localhost:5173";
const STAMP = Date.now();
const EMAIL = `diag4-${STAMP}@example.test`;
const PASSWORD = "StrongPass123!";
function log(m) { process.stdout.write(m + "\n"); }

async function main() {
  const browser = await chromium.launch({ executablePath: EXEC, headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  // Capture EVERY non-2xx with its full URL, so a stray 404 can be named exactly.
  const bad = [];
  page.on("response", (res) => { if (res.status() >= 400) bad.push(`${res.status()} ${res.request().method()} ${res.url()}`); });
  page.on("requestfailed", (r) => bad.push(`FAILED ${r.method()} ${r.url()} -> ${r.failure()?.errorText}`));

  await page.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 20000 });
  await page.getByRole("button", { name: "Create an account" }).waitFor({ timeout: 15000 });
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.locator("#email").fill(EMAIL);
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#confirm").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "Start tracking" }).waitFor({ timeout: 20000 });
  await page.locator('input[placeholder="Your name"]').fill(`Diag ${STAMP}`);
  await page.getByRole("button", { name: "Start tracking" }).click();
  await page.getByRole("banner").waitFor({ timeout: 20000 });
  await page.waitForTimeout(800);

  log("== non-2xx / failed requests (full URLs) ==");
  log(bad.length ? [...new Set(bad)].join("\n") : "(none)");

  // Robust persistence check across a real reload.
  const NEW = `Persisted ${STAMP}`;
  await page.getByRole("button", { name: /^profile$/i }).first().click();
  await page.waitForTimeout(800);
  await page.locator("#profile-display_name").fill(NEW);
  await page.getByRole("button", { name: /save changes/i }).click();
  // Wait for the save to actually land (the app-data refetch), not the transient badge.
  await page.waitForTimeout(2500);

  log("== reload and re-check ==");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("banner").waitFor({ timeout: 20000 });
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: /^profile$/i }).first().click();
  await page.waitForTimeout(1200);
  const val = await page.locator("#profile-display_name").inputValue();
  log("after reload display_name = " + val + "  (expected " + NEW + ") => " + (val === NEW ? "PERSISTED" : "NOT PERSISTED"));

  log("== non-2xx after reload (full URLs) ==");
  log(bad.length ? [...new Set(bad)].join("\n") : "(none)");

  await browser.close();
}
main().catch((e) => { log("FATAL: " + (e.stack || e.message)); process.exit(2); });
