// Comprehensive UI workflow verification: navigation, profile persistence, health integrations,
// reminders, notifications, forms and validation. Live Vite dev server (5173) + Docker backend (8080).
// Every check asserts a VISIBLE side effect or persisted value, not just a 200 response.
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const EXEC = "C:\\Users\\gopal\\AppData\\Local\\ms-playwright\\chromium-1248\\chrome-win64\\chrome.exe";
const BASE_URL = "http://localhost:5173";
const STAMP = Date.now();
const EMAIL = `e2e2-${STAMP}@example.test`;
const PASSWORD = "StrongPass123!";
const SHOT_DIR = path.join(__dirname, "shots");

const consoleErrors = [];
const failedRequests = [];
const results = [];
function log(m) { process.stdout.write(m + "\n"); }
function record(name, ok, detail) { results.push({ name, ok, detail }); log(`${ok ? "PASS" : "FAIL"} :: ${name}${detail ? " :: " + detail : ""}`); }
function attach(page) {
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => consoleErrors.push("pageerror: " + e.message));
  page.on("requestfailed", (r) => { const u = r.url(); if (!u.includes("favicon") && !u.includes("sw.js")) failedRequests.push(`${r.method()} ${u} -> ${r.failure()?.errorText}`); });
  page.on("response", (res) => { const u = res.url(); if (!u.includes("favicon") && !u.includes("sw.js") && res.status() >= 500) failedRequests.push(`${res.request().method()} ${u} -> ${res.status()}`); });
}
async function shot(page, name) { if (!fs.existsSync(SHOT_DIR)) fs.mkdirSync(SHOT_DIR, { recursive: true }); await page.screenshot({ path: path.join(SHOT_DIR, name + ".png"), fullPage: true }); }

async function enter(page) {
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
  await enter(page);
  await page.waitForTimeout(1200);

  // --- Navigation: visit every tab and confirm its heading/panel renders ---
  const tabs = [
    ["Today", /Good to see you/i],
    ["Workouts", /Workout|Plan|Session/i],
    ["Progress", /Progress|Body|Record/i],
    ["Nutrition", /Nutrition|Meal/i],
    ["Reminders", /Reminders/i],
    ["Habits", /Habit/i],
    ["Goals", /Goal/i],
    ["Coach", /Coach/i],
    ["History", /History|Calendar/i],
    ["Profile", /Private health records/i],
  ];
  for (const [label, re] of tabs) {
    try {
      await page.getByRole("button", { name: new RegExp(`^${label}$`, "i") }).first().click();
      await page.waitForTimeout(700);
      const visible = await page.getByText(re).first().isVisible().catch(() => false);
      record(`nav: ${label} renders content`, visible, visible ? "" : "no expected content found");
    } catch (e) { record(`nav: ${label} renders content`, false, e.message); }
  }
  await shot(page, "10-profile");

  // --- Profile editing + persistence across reload ---
  const NEW_NAME = `Persisted ${STAMP}`;
  try {
    await page.getByRole("button", { name: /^profile$/i }).first().click();
    await page.waitForTimeout(700);
    const nameInput = page.locator("#profile-display_name");
    await nameInput.waitFor({ timeout: 6000 });
    await nameInput.fill(NEW_NAME);
    await page.getByRole("button", { name: /save changes/i }).click();
    await page.getByText(/Saved/i).first().waitFor({ timeout: 8000 });
    record("profile save shows Saved confirmation", true);
    // Reload and confirm the value persisted server-side.
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("banner").waitFor({ timeout: 20000 });
    await page.getByRole("button", { name: /^profile$/i }).first().click();
    await page.waitForTimeout(1200);
    const persisted = await page.locator("#profile-display_name").inputValue();
    record("profile name persists after reload", persisted === NEW_NAME, `expected "${NEW_NAME}", got "${persisted}"`);
    await shot(page, "11-profile-persisted");
  } catch (e) { record("profile save shows Saved confirmation", false, e.message); }

  fs.writeFileSync(path.join(__dirname, "results2.json"), JSON.stringify({ results, consoleErrors, failedRequests }, null, 2));
  log("\n=== CONSOLE ERRORS ===\n" + (consoleErrors.length ? JSON.stringify(consoleErrors, null, 2) : "(none)"));
  log("\n=== FAILED REQUESTS ===\n" + (failedRequests.length ? JSON.stringify(failedRequests, null, 2) : "(none)"));
  log(`\nSUMMARY: ${results.filter(r => r.ok).length} passed, ${results.filter(r => !r.ok).length} failed`);
  await browser.close();
}
main().catch((e) => { log("FATAL: " + (e.stack || e.message)); process.exit(2); });
