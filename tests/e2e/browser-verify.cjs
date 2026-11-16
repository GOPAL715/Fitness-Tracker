// Reproduction + verification harness for FitTrack UI workflows.
// Runs against the live Vite dev server (5173) and the Docker backend (8080).
// Uses playwright-core with the locally cached Chromium to avoid any download.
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

function log(msg) { process.stdout.write(msg + "\n"); }

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  log(`${ok ? "PASS" : "FAIL"} :: ${name}${detail ? " :: " + detail : ""}`);
}

function attach(page) {
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => consoleErrors.push("pageerror: " + e.message));
  page.on("requestfailed", (r) => {
    const u = r.url();
    if (u.includes("favicon") || u.includes("sw.js")) return;
    failedRequests.push(`${r.method()} ${u} -> ${r.failure()?.errorText}`);
  });
  page.on("response", (res) => {
    const u = res.url();
    if (u.includes("favicon") || u.includes("sw.js")) return;
    if (res.status() >= 500) failedRequests.push(`${res.request().method()} ${u} -> ${res.status()}`);
  });
}

async function shot(page, name) {
  if (!fs.existsSync(SHOT_DIR)) fs.mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOT_DIR, name + ".png"), fullPage: true });
}

async function register(page) {
  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.locator("#email").fill(EMAIL);
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#confirm").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("heading", { name: "Welcome back" }).waitFor({ timeout: 15000 });
}

async function login(page) {
  await page.locator("#email").fill(EMAIL);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("banner").waitFor({ timeout: 15000 });
}

async function registerAndLogin(page) {
  await register(page);
  await login(page);
}

async function main() {
  const browser = await chromium.launch({ executablePath: EXEC, headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  attach(page);

  // --- 1. Registration + login ---
  try {
    await registerAndLogin(page);
    const token = await page.evaluate(() => localStorage.getItem("fittrack_access_token"));
    record("register + login stores JWT", Boolean(token), token ? "token present" : "no token");
  } catch (e) { record("register + login stores JWT", false, e.message); }

  // --- 2. Onboarding (new accounts land here) ---
  try {
    const onboarding = page.getByRole("button", { name: "Start tracking" });
    await onboarding.waitFor({ timeout: 10000 });
    await page.locator('input[placeholder="Your name"]').fill(`E2E ${STAMP}`);
    await onboarding.click();
    await page.getByRole("banner").waitFor({ timeout: 15000 });
    record("onboarding completes into app shell", true);
  } catch (e) { record("onboarding completes into app shell", false, e.message); }

  await page.waitForTimeout(1500);
  await shot(page, "01-dashboard");

  // --- 3. DEFECT CHECK: dashboard "Log today's session" button must do something ---
  try {
    const beforeUrl = page.url();
    const beforeHeading = await page.locator("h1").first().innerText();
    const btn = page.getByRole("button", { name: "Log today's session" });
    await btn.waitFor({ timeout: 5000 });
    await btn.click();
    await page.waitForTimeout(1200);
    const afterUrl = page.url();
    const afterHeading = await page.locator("h1").first().innerText();
    const modalVisible = await page.getByText(/Quick log|Session name|Save session|Log a workout/i).first().isVisible().catch(() => false);
    const changed = beforeUrl !== afterUrl || beforeHeading !== afterHeading || modalVisible;
    record("dashboard 'Log today's session' performs an action", changed,
      changed ? "visible change detected" : "NO visible change - button is inert");
    await shot(page, "02-after-log-session");
    const closeBtn = page.getByRole("button", { name: /Close|Cancel/i }).first();
    if (await closeBtn.isVisible().catch(() => false)) { await closeBtn.click().catch(() => {}); }
    await page.waitForTimeout(500);
  } catch (e) { record("dashboard 'Log today's session' performs an action", false, e.message); }

  // --- 4. Water logging updates the visible total ---
  try {
    const waterBtn = page.getByRole("button", { name: "Log 8 oz water" });
    await waterBtn.waitFor({ timeout: 5000 });
    const bodyBefore = await page.locator("main").innerText();
    await waterBtn.click();
    await page.waitForTimeout(2500);
    const bodyAfter = await page.locator("main").innerText();
    const changed = bodyBefore !== bodyAfter;
    record("water logging updates dashboard visibly", changed, changed ? "dashboard text changed" : "no visible change");
    await shot(page, "03-after-water");
  } catch (e) { record("water logging updates dashboard visibly", false, e.message); }

  log("\n=== CONSOLE ERRORS ===");
  log(consoleErrors.length ? JSON.stringify(consoleErrors, null, 2) : "(none)");
  log("\n=== FAILED REQUESTS (>=500 or network) ===");
  log(failedRequests.length ? JSON.stringify(failedRequests, null, 2) : "(none)");

  const pass = results.filter((r) => r.ok).length;
  const fail = results.filter((r) => !r.ok).length;
  log(`\nSUMMARY: ${pass} passed, ${fail} failed`);

  await browser.close();
  fs.writeFileSync(path.join(__dirname, "results.json"), JSON.stringify({ results, consoleErrors, failedRequests }, null, 2));
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => { log("FATAL: " + (e.stack || e.message)); process.exit(2); });
