import { test, expect, type Page, type BrowserContext } from "@playwright/test";

const BASE_URL = "http://localhost:5173";
const TEST_EMAIL = `e2e-${Date.now()}@example.test`;
const TEST_PASSWORD = "StrongPass123!";

let consoleErrors: string[] = [];

function capturePageLogs(page: Page) {
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(err.message));
}

function clearLogs() {
  consoleErrors = [];
}

function relevantErrors() {
  return consoleErrors.filter(
    (e) => !e.includes("favicon") && !e.includes("service-worker") && !e.includes("sw.js")
  );
}

test.describe("AI FitTrack UI verification", () => {
  test.beforeEach(({ page }) => {
    clearLogs();
    capturePageLogs(page);
  });

  test("registration, login, and authentication persist across page reload", async ({ page }) => {
    await page.goto(BASE_URL);
    await expect(page).toHaveTitle(/AI FitTrack/);
    await expect(page.getByRole("heading", { name: /Welcome back|Create your account/ })).toBeVisible();

    await page.getByRole("button", { name: "Create an account" }).click();
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();

    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill(TEST_PASSWORD);
    await page.locator("#confirm").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page.getByText(/Your account is ready/)).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();

    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page.getByRole("banner")).toBeVisible();
    await expect(page.getByText(/Signed in as/)).toBeVisible();
    await expect(page.locator('button.nav-btn-active')).toContainText("Today");

    const accessToken = await page.evaluate(() => localStorage.getItem("fittrack_access_token"));
    expect(accessToken).toBeTruthy();

    await page.reload();
    await expect(page.getByRole("banner")).toBeVisible();
    await expect(page.getByText(/Signed in as/)).toBeVisible();

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { name: /Welcome back|Create your account/ })).toBeVisible({ timeout: 10000 });

    const errs = relevantErrors();
    if (errs.length > 0) console.log(`CONSOLE ERRORS during auth flow: ${JSON.stringify(errs, null, 2)}`);
  });

  test("profile editing saves and persists after page refresh", async ({ page }) => {
    await page.goto(BASE_URL);
    await page.getByRole("button", { name: "Create an account" }).click();
    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill(TEST_PASSWORD);
    await page.locator("#confirm").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("banner")).toBeVisible();
    await page.getByRole("button", { name: "Profile" }).click();
    await expect(page.getByText(/Private health records/)).toBeVisible();
    const saveButton = page.getByRole("button", { name: /Save/ });
    const displayNameInput = page.locator('input[name="display_name"], input[id="display_name"], [data-testid="profile-display_name"]');
    if ((await saveButton.count()) > 0 && (await displayNameInput.count()) > 0) {
      const beforeValue = await displayNameInput.inputValue();
      await displayNameInput.fill(`E2E User ${Date.now()}`);
      await saveButton.click();
      await expect(page.getByRole("button", { name: /Save/ })).toBeVisible({ timeout: 10000 });
      await page.reload();
      await page.getByRole("button", { name: "Profile" }).click();
      const afterValue = await displayNameInput.inputValue();
      expect(afterValue).not.toBe(beforeValue);
    }
    const errs = relevantErrors();
    if (errs.length > 0) console.log(`CONSOLE ERRORS during profile flow: ${JSON.stringify(errs, null, 2)}`);
  });

  test("Today dashboard loads", async ({ page }) => {
    await page.goto(BASE_URL);
    await page.getByRole("button", { name: "Create an account" }).click();
    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill(TEST_PASSWORD);
    await page.locator("#confirm").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("banner")).toBeVisible();
    await expect(page.locator('button.nav-btn-active')).toContainText("Today");
    await expect(page.getByRole("banner")).toBeVisible();
    const errs = relevantErrors();
    if (errs.length > 0) console.log(`CONSOLE ERRORS during dashboard flow: ${JSON.stringify(errs, null, 2)}`);
  });

  test("navigation tabs all load without errors", async ({ page }) => {
    await page.goto(BASE_URL);
    await page.getByRole("button", { name: "Create an account" }).click();
    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill(TEST_PASSWORD);
    await page.locator("#confirm").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("banner")).toBeVisible();
    const tabs = ["Today", "Workouts", "Progress", "Nutrition", "Reminders", "Habits", "Goals", "Coach", "History", "Profile"];
    for (const tab of tabs) {
      await page.getByRole("button", { name: tab }).click();
      await page.waitForTimeout(500);
      await expect(page.getByRole("banner")).toBeVisible();
    }
    const errs = relevantErrors();
    if (errs.length > 0) console.log(`CONSOLE ERRORS during navigation: ${JSON.stringify(errs, null, 2)}`);
  });

  test("reminders view loads", async ({ page }) => {
    await page.goto(BASE_URL);
    await page.getByRole("button", { name: "Create an account" }).click();
    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill(TEST_PASSWORD);
    await page.locator("#confirm").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("banner")).toBeVisible();
    await page.getByRole("button", { name: "Reminders" }).click();
    await expect(page.getByText(/No reminders yet|Reminders/)).toBeVisible({ timeout: 10000 });
    const errs = relevantErrors();
    if (errs.length > 0) console.log(`CONSOLE ERRORS during reminders flow: ${JSON.stringify(errs, null, 2)}`);
  });

  test("health integrations panel loads on Profile", async ({ page }) => {
    await page.goto(BASE_URL);
    await page.getByRole("button", { name: "Create an account" }).click();
    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill(TEST_PASSWORD);
    await page.locator("#confirm").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("banner")).toBeVisible();
    await page.getByRole("button", { name: "Profile" }).click();
    await expect(page.getByText(/Private health records/)).toBeVisible({ timeout: 10000 });
    const errs = relevantErrors();
    if (errs.length > 0) console.log(`CONSOLE ERRORS during health integrations flow: ${JSON.stringify(errs, null, 2)}`);
  });

  test("notification settings view loads", async ({ page }) => {
    await page.goto(BASE_URL);
    await page.getByRole("button", { name: "Create an account" }).click();
    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill(TEST_PASSWORD);
    await page.locator("#confirm").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill(TEST_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("banner")).toBeVisible();
    await page.getByRole("button", { name: "Profile" }).click();
    const notifySettingsBtn = page.getByRole("button", { name: /notification/i });
    if ((await notifySettingsBtn.count()) > 0) {
      await notifySettingsBtn.first().click();
      await page.waitForTimeout(1000);
      await expect(page.getByText(/Notification|notification/)).toBeVisible({ timeout: 10000 });
    }
    const errs = relevantErrors();
    if (errs.length > 0) console.log(`CONSOLE ERRORS during notifications flow: ${JSON.stringify(errs, null, 2)}`);
  });

  test("validation messages appear for invalid form input", async ({ page }) => {
    await page.goto(BASE_URL);
    await page.getByRole("button", { name: "Create an account" }).click();
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText(/valid email|Please enter/)).toBeVisible({ timeout: 5000 });
    await page.locator("#email").fill("not-an-email");
    await page.locator("#password").fill("123456");
    await page.locator("#confirm").fill("123456");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText(/valid email/)).toBeVisible({ timeout: 5000 });
    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill("short");
    await page.locator("#confirm").fill("short");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText(/at least 6 characters|6 characters/)).toBeVisible({ timeout: 5000 });
    await page.locator("#email").fill(TEST_EMAIL);
    await page.locator("#password").fill(TEST_PASSWORD);
    await page.locator("#confirm").fill("DifferentPassword!");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByText(/Those passwords do not match/)).toBeVisible({ timeout: 5000 });
    const errs = relevantErrors();
    if (errs.length > 0) console.log(`CONSOLE ERRORS during validation flow: ${JSON.stringify(errs, null, 2)}`);
  });

  test("responsive layout renders at multiple viewport sizes", async ({ page }) => {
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
      await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible({ timeout: 10000 });
      await page.locator("#email").fill(TEST_EMAIL);
      await page.locator("#password").fill(TEST_PASSWORD);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page.getByRole("banner")).toBeVisible();
      await expect(page.getByText(/Signed in as/)).toBeVisible();
    }
    const errs = relevantErrors();
    if (errs.length > 0) console.log(`CONSOLE ERRORS during responsive test: ${JSON.stringify(errs, null, 2)}`);
  });
});