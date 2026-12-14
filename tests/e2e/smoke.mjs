/**
 * Browser smoke E2E (CI + manual): public pages always; logged-in checks run only
 * when E2E_EMAIL/E2E_PASSWORD secrets are present (demo reviewer account).
 * Env: E2E_BASE_URL (default production), E2E_EMAIL, E2E_PASSWORD.
 * Exit code 0 = all executed checks passed; skipped login checks are reported, not failed.
 */
import { chromium } from "playwright-core";

const BASE = (process.env.E2E_BASE_URL || "https://fitness-tracker-sepia-nine.vercel.app").replace(/\/$/, "");
const EMAIL = process.env.E2E_EMAIL || "";
const PASSWORD = process.env.E2E_PASSWORD || "";
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} ${detail}`);
};

const browser = await chromium.launch({ args: ["--disable-gpu"] });
try {
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    isMobile: true,
    hasTouch: true,
    userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36",
  });
  const page = await context.newPage();

  await page.goto(BASE + "/", { waitUntil: "commit", timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(4000);
  check("sign-in renders", await page.getByText("Welcome back").first().waitFor({ timeout: 30000 }).then(() => true).catch(() => false));

  await page.goto(BASE + "/privacy", { waitUntil: "commit", timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(2500);
  check("privacy page renders", await page.getByText("Privacy Policy").first().waitFor({ timeout: 30000 }).then(() => true).catch(() => false));

  await page.goto(BASE + "/delete-account", { waitUntil: "commit", timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(2500);
  check("account deletion page renders", await page.getByText("Delete your account").first().waitFor({ timeout: 30000 }).then(() => true).catch(() => false));

  if (EMAIL && PASSWORD) {
    await page.goto(BASE + "/", { waitUntil: "commit", timeout: 90000 }).catch(() => {});
    await page.waitForTimeout(4000);
    await page.getByLabel(/email/i).first().fill(EMAIL, { timeout: 20000 });
    await page.getByLabel(/password/i).first().fill(PASSWORD, { timeout: 20000 });
    await page.getByRole("button", { name: /sign in/i }).first().click();
    // Backend cold starts can take minutes on the free tier; be patient, then assert shell landmarks.
    // On phone widths the tab bar hides behind the menu button, so shell presence is
    // proven by the <main> landmark + opening the menu to reveal a tab.
    const shellMain = page.locator("main.main").first();
    const entered = await shellMain.waitFor({ timeout: 240000 }).then(() => true).catch(() => false);
    check("demo login enters the app shell", entered);
    if (entered) {
      const menu = page.getByRole("button", { name: /menu/i }).first();
      if (await menu.isVisible().catch(() => false)) { await menu.click().catch(() => {}); await page.waitForTimeout(900); }
      const todayTab = await page.getByRole("button", { name: "Today", exact: true }).first()
        .waitFor({ timeout: 15000 }).then(() => true).catch(() => false);
      check("today tab reachable via menu", todayTab);
    }
    const hasMain = await page.evaluate(() => !!document.querySelector("main, [role=main]"));
    check("app shell exposes a main landmark", hasMain);
  } else {
    console.log("SKIP  logged-in checks (E2E_EMAIL/E2E_PASSWORD not set)");
  }
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} smoke checks passed`);
process.exit(failed.length ? 1 : 0);
