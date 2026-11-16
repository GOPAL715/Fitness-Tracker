const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");
const EXEC = "C:\\Users\\gopal\\AppData\\Local\\ms-playwright\\chromium-1248\\chrome-win64\\chrome.exe";
const BASE_URL = "http://localhost:5173";
const STAMP = Date.now();
const EMAIL = `e2e3-${STAMP}@example.test`;
const PASSWORD = "StrongPass123!";
const SHOT_DIR = path.join(__dirname, "shots");
const consoleErrors = []; const failedRequests = []; const non2xx = []; const results = [];
function log(m) { process.stdout.write(m + "\n"); }
function record(name, ok, detail) { results.push({ name, ok, detail }); log(`${ok ? "PASS" : "FAIL"} :: ${name}${detail ? " :: " + detail : ""}`); }
function attach(page) {
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => consoleErrors.push("pageerror: " + e.message));
  page.on("requestfailed", (r) => { const u = r.url(); if (!u.includes("favicon")) failedRequests.push(`${r.method()} ${u} -> ${r.failure()?.errorText}`); });
  page.on("response", (res) => { if (res.status() >= 400) non2xx.push(`${res.status()} ${res.request().method()} ${res.url()}`); });
}
async function shot(page, name) { if (!fs.existsSync(SHOT_DIR)) fs.mkdirSync(SHOT_DIR, { recursive: true }); await page.screenshot({ path: path.join(SHOT_DIR, name + ".png"), fullPage: true }); }
async function enter(page) {
  await page.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 20000 });
  await page.getByRole("button", { name: "Create an account" }).waitFor({ timeout: 15000 });
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.locator("#email").fill(EMAIL); await page.locator("#password").fill(PASSWORD); await page.locator("#confirm").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("button", { name: "Start tracking" }).waitFor({ timeout: 20000 });
  await page.locator('input[placeholder="Your name"]').fill(`E2E ${STAMP}`);
  await page.getByRole("button", { name: "Start tracking" }).click();
  await page.getByRole("banner").waitFor({ timeout: 20000 });
}

async function main() {
  const browser = await chromium.launch({ executablePath: EXEC, headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  attach(page);
  await enter(page);
  await page.waitForTimeout(800);

  try {
    await page.getByRole("button", { name: /^profile$/i }).first().click();
    await page.waitForTimeout(1200);
    const hasPanel = await page.getByText(/Health Connect|integrations|Connect/i).first().isVisible();
    record("health integrations panel renders providers", hasPanel);
    await shot(page, "20-health");
  } catch (e) { record("health integrations panel renders providers", false, e.message); }

  try {
    await page.getByRole("button", { name: /^reminders$/i }).first().click();
    await page.getByText(/No reminders yet|New reminder/i).first().waitFor({ timeout: 8000 });
    await page.getByRole("button", { name: /new reminder/i }).click();
    await page.waitForTimeout(600);
    const titleInput = page.locator("input").first();
    await titleInput.fill(`Water ${STAMP}`);
    await shot(page, "21-reminder-modal");
    await page.getByRole("button", { name: /save|create/i }).first().click();
    await page.waitForTimeout(2000);
    const inList = await page.getByText(new RegExp(`Water ${STAMP}`)).first().isVisible().catch(() => false);
    record("reminder created and appears in list", inList, inList ? "" : "title not found after save");
    await shot(page, "22-reminders-list");
  } catch (e) { record("reminder created and appears in list", false, e.message); }

  try {
    await page.getByRole("button", { name: /^profile$/i }).first().click();
    await page.waitForTimeout(800);
    await page.getByRole("button", { name: /notification settings/i }).click();
    await page.waitForTimeout(1000);
    const hasSettings = await page.getByText(/Device status|notification/i).first().isVisible();
    record("notification settings view opens", hasSettings);
    await shot(page, "23-notifications");
    await page.getByRole("button", { name: /back to profile/i }).click();
    await page.waitForTimeout(600);
    record("notification settings returns to profile", await page.getByText(/Private health records/i).first().isVisible().catch(() => false));
  } catch (e) { record("notification settings view opens", false, e.message); }

  try {
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByRole("heading", { name: /Welcome back|Create your account/ }).waitFor({ timeout: 10000 });
    record("sign out returns to auth screen", true);
  } catch (e) { record("sign out returns to auth screen", false, e.message); }

  try {
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByText(/valid email|at least 6/i).first().waitFor({ timeout: 5000 });
    record("login form shows validation for empty fields", true);
  } catch (e) { record("login form shows validation for empty fields", false, e.message); }

  try {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.waitForTimeout(400);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    record("no horizontal overflow at 375px", !overflow, overflow ? "page overflows horizontally" : "fits viewport");
    await shot(page, "24-mobile");
  } catch (e) { record("no horizontal overflow at 375px", false, e.message); }

  fs.writeFileSync(path.join(__dirname, "results3.json"), JSON.stringify({ results, consoleErrors, failedRequests, non2xx }, null, 2));
  log("\n=== CONSOLE ERRORS ===\n" + (consoleErrors.length ? JSON.stringify([...new Set(consoleErrors)], null, 2) : "(none)"));
  log("\n=== NON-2xx (full URLs) ===\n" + (non2xx.length ? [...new Set(non2xx)].join("\n") : "(none)"));
  log("\n=== FAILED REQUESTS ===\n" + (failedRequests.length ? JSON.stringify([...new Set(failedRequests)], null, 2) : "(none)"));
  log(`\nSUMMARY: ${results.filter(r => r.ok).length} passed, ${results.filter(r => !r.ok).length} failed`);
  await browser.close();
}
main().catch((e) => { log("FATAL: " + (e.stack || e.message)); process.exit(2); });
