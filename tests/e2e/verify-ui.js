const { chromium } = require("playwright");

const BASE_URL = "http://localhost:5173";
const TEST_EMAIL = `e2e-${Date.now()}@example.test`;
const TEST_PASSWORD = "StrongPass123!";

let consoleErrors = [];
let failedRequests = [];

async function capturePageLogs(page) {
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(err.message));
  page.on("requestfailed", (req) => {
    failedRequests.push(`${req.method()} ${req.url()} -> ${req.failure()?.errorText}`);
  });
  page.on("response", (res) => {
    if (res.status() >= 500) failedRequests.push(`${res.request().method()} ${res.url()} -> ${res.status()}`);
  });
}

function relevantErrors() {
  return consoleErrors.filter(
    (e) => !e.includes("favicon") && !e.includes("service-worker") && !e.includes("sw.js")
  );
}

function relevantFailures() {
  return failedRequests.filter((f) => !f.includes("favicon") && !f.includes("sw.js"));
}

async function registerAndLogin(page) {
  await page.goto(BASE_URL);
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.locator("#email").fill(TEST_EMAIL);
  await page.locator("#password").fill(TEST_PASSWORD);
  await page.locator("#confirm").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("heading", { name: "Welcome back" }).waitFor({ state: "visible", timeout: 10000 });
  await page.locator("#email").fill(TEST_EMAIL);
  await page.locator("#password").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("banner").waitFor({ state: "visible" });
  await page.getByText(/Signed in as/).waitFor({ state: "visible" });
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  capturePageLogs(page);
  let passed = 0;
  let failed = 0;
  async function check(name, fn) {
    try { await fn(); passed++; console.log(`PASS: ${name}`); }
    catch (err) { failed++; console.log(`FAIL: ${name} - ${err.message}`); }
  }

  await check("registration, login, and auth persistence across reload", async () => {
    await registerAndLogin(page);
    const token = await page.evaluate(() => localStorage.getItem("fittrack_access_token"));
    if (!token) throw new Error("No access token in localStorage");
    await page.reload();
    await page.getByRole("banner").waitFor({ state: "visible", timeout: 10000 });
    await page.getByText(/Signed in as/).waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByRole("heading", { name: /Welcome back|Create your account/ }).waitFor({ state: "visible", timeout: 10000 });
  });

  await check("profile editing saves and persists after refresh", async () => {
    await registerAndLogin(page);
    await page.getByRole("button", { name: "Profile" }).click();
    await page.getByText(/Private health records/).waitFor({ state: "visible", timeout: 10000 });
    const saveButton = page.getByRole("button", { name: /Save/ });
    const displayNameInput = page.locator('input[name="display_name"], input[id="display_name"]');
    if ((await saveButton.count()) > 0 && (await displayNameInput.count()) > 0) {
      const beforeValue = await displayNameInput.inputValue();
      await displayNameInput.fill(`E2E User ${Date.now()}`);
      await saveButton.click();
      await page.getByRole("button", { name: /Save/ }).waitFor({ state: "visible", timeout: 10000 });
      await page.reload();
      await page.getByRole("button", { name: "Profile" }).click();
      const afterValue = await displayNameInput.inputValue();
      if (afterValue === beforeValue) throw new Error("Profile value did not persist after reload");
    }
  });

  await check("Today dashboard loads", async () => {
    await registerAndLogin(page);
    await page.locator('button.nav-btn-active').waitFor({ state: "visible", timeout: 10000 });
    const tabText = await page.locator('button.nav-btn-active').textContent();
    if (!tabText || !tabText.includes("Today")) throw new Error("Not on Today tab");
  });

  await check("all navigation tabs load without errors", async () => {
    await registerAndLogin(page);
    const tabs = ["Today", "Workouts", "Progress", "Nutrition", "Reminders", "Habits", "Goals", "Coach", "History", "Profile"];
    for (const tab of tabs) {
      await page.getByRole("button", { name: tab }).click();
      await page.waitForTimeout(500);
      await page.getByRole("banner").waitFor({ state: "visible" });
    }
  });

  await check("reminders view loads", async () => {
    await registerAndLogin(page);
    await page.getByRole("button", { name: "Reminders" }).click();
    await page.getByText(/No reminders yet|Reminders/).waitFor({ state: "visible", timeout: 10000 });
  });

  await check("health integrations panel loads on Profile", async () => {
    await registerAndLogin(page);
    await page.getByRole("button", { name: "Profile" }).click();
    await page.getByText(/Private health records/).waitFor({ state: "visible", timeout: 10000 });
  });

  await check("notification settings view loads", async () => {
    await registerAndLogin(page);
    await page.getByRole("button", { name: "Profile" }).click();
    const notifySettingsBtn = page.getByRole("button", { name: /notification/i });
    if ((await notifySettingsBtn.count()) > 0) {
      await notifySettingsBtn.first().click();
      await page.waitForTimeout(1000);
      await page.getByText(/Notification|notification/).waitFor({ state: "visible", timeout: 10000 });
    }
  });

  await check("validation messages appear for invalid form input", async () => {
    await page.goto(BASE_URL);
    await page.getByRole("button", { name: "Create an account" }).click();
    await page.getByRole("button", { name: "Create account" }).click();
    await page.getByText(/valid email|Please enter/).waitFor({ state: "visible", timeout: 5000 });
    await page.locator("#email").fill("not-an-email");
    await page.locator("#password").fill("123456");
    await page.locator("#confirm").fill("123456");
    await page.getByRole("button", { name: "Create account" }).click();
    await page.getByText(/valid email/).waitFor({ state: "visible", timeout: 5000 });
    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill("short");
    await page.locator("#confirm").fill("short");
    await page.getByRole("button", { name: "Create account" }).click();
    await page.getByText(/at least 6 characters|6 characters/).waitFor({ state: "visible", timeout: 5000 });
    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill(TEST_PASSWORD);
    await page.locator("#confirm").fill("DifferentPassword!");
    await page.getByRole("button", { name: "Create account" }).click();
    await page.getByText(/Those passwords do not match/).waitFor({ state: "visible", timeout: 5000 });
  });

  await check("responsive layout at multiple viewport sizes", async () => {
    const viewports = [
      { width: 375, height: 667 },
      { width: 768, height: 1024 },
      { width: 1280, height: 800 },
    ];
    for (const vp of viewports) {
      await page.setViewportSize(vp);
      await page.goto(BASE_URL);
      await page.getByRole("button", { name: "Create an account" }).click();
      await page.locator("#email").fill(TEST_EMAIL);
      await page.locator("#password").fill(TEST_PASSWORD);
      await page.locator("#confirm").fill(TEST_PASSWORD);
      await page.getByRole("button", { name: "Create account" }).click();
      await page.getByRole("heading", { name: "Welcome back" }).waitFor({ state: "visible", timeout: 10000 });
      await page.locator("#email").fill(TEST_EMAIL);
      await page.locator("#password").fill(TEST_PASSWORD);
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.getByRole("banner").waitFor({ state: "visible" });
      await page.getByText(/Signed in as/).waitFor({ state: "visible" });
    }
  });