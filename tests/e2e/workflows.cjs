// Full UI workflow verification for FitTrack against the live Vite dev server (5173) + Docker backend (8080).
// Uses playwright-core with the locally cached Chromium. Each check asserts a VISIBLE side effect,
// not just that a request returned 200.
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const EXEC = "C:\\Users\\gopal\\AppData\\Local\\ms-playwright\\chromium-1248\\chrome-win64\\chrome.exe";
const BASE_URL = "http://localhost:5173";
const STAMP = Date.now();
const EMAIL = `e2e-${STAMP}@example.test`;
const PASSWORD = "StrongPass123!";
const SHOT_DIR = path.join(__dirname, "shots");

const consoleErrors = [];
const failedRequests = [];
const results = [];

function log(m) { process.stdout.write(m + "\n"); }
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  log(`${ok ? "PASS" : "FAIL"} :: ${name}${detail ? " :: " + detail : ""}`);
}
function attach(page) {
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => consoleErrors.push("pageerror: " + e.message));
  page.on("requestfailed", (r) => {
    const u = r.url(); if (u.includes("favicon") || u.includes("sw.js")) return;
    failedRequests.push(`${r.method()} ${u} -> ${r.failure()?.errorText}`);
  });
  page.on("response", (res) => {
    const u = res.url(); if (u.includes("favicon") || u.includes("sw.js")) return;
    if (res.status() >= 500) failedRequests.push(`${res.request().method()} ${u} -> ${res.status()}`);
  });
}
async function shot(page, name) {
  if (!fs.existsSync(SHOT_DIR)) fs.mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOT_DIR, name + ".png"), fullPage: true });
}

// Signup auto-logs-in (auth.tsx sets the session), then a fresh account lands on onboarding.
async function signUpAndEnter(page) {
  await page.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 20000 });
  await page.getByRole("button", { name: "Create an account" }).waitFor({ timeout: 15000 });
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.locator("#email").fill(EMAIL);
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#confirm").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "Start tracking" }).waitFor({ timeout: 20000 });
  await page.locator('input[placeholder="Your name"]').fill(`E2E ${STAMP}`);
  await page.getByRole("button", { name: "Start tracking" }).click();
  await page.getByRole("banner").waitFor({ timeout: 20000 });
}

async function main() {
  const browser = await chromium.launch({ executablePath: EXEC, headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  attach(page);

  try {
    await signUpAndEnter(page);
    const token = await page.evaluate(() => localStorage.getItem("fittrack_access_token"));
    record("signup auto-signs-in and stores JWT", Boolean(token));
  } catch (e) { record("signup auto-signs-in and stores JWT", false, e.message); }

  await page.waitForTimeout(1500);
  await shot(page, "01-dashboard");

  try {
    await page.getByRole("button", { name: "Log today's session" }).click();
    await page.getByRole("heading", { name: "Log a workout" }).waitFor({ timeout: 6000 });
    const hasField = await page.getByText("Session name").isVisible();
    record("dashboard 'Log today's session' opens session logger", hasField);
    await shot(page, "02-session-logger");
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("heading", { name: "Log a workout" }).waitFor({ state: "hidden", timeout: 5000 });
    record("session logger closes via Cancel", true);
  } catch (e) { record("dashboard 'Log today's session' opens session logger", false, e.message); }

  try {
    const waterBtn = page.getByRole("button", { name: "Log 8 oz water" });
    const before = await page.locator("main").innerText();
    await waterBtn.click();
    await page.getByRole("button", { name: "Log 8 oz water" }).waitFor({ timeout: 8000 });
    await page.waitForTimeout(1500);
    const after = await page.locator("main").innerText();
    record("water logging updates dashboard", before !== after, before === after ? "no visible change" : "total changed");
    await shot(page, "03-after-water");
  } catch (e) { record("water logging updates dashboard", false, e.message); }

  fs.writeFileSync(path.join(__dirname, "results.json"), JSON.stringify({ results, consoleErrors, failedRequests }, null, 2));
  log("\n=== CONSOLE ERRORS ===\n" + (consoleErrors.length ? JSON.stringify(consoleErrors, null, 2) : "(none)"));
  log("\n=== FAILED REQUESTS ===\n" + (failedRequests.length ? JSON.stringify(failedRequests, null, 2) : "(none)"));
  log(`\nSUMMARY: ${results.filter(r => r.ok).length} passed, ${results.filter(r => !r.ok).length} failed`);
  await browser.close();
}

main().catch((e) => { log("FATAL: " + (e.stack || e.message)); process.exit(2); });
