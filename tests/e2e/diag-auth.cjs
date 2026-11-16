const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright-core");

const EXEC = "C:\\Users\\gopal\\AppData\\Local\\ms-playwright\\chromium-1248\\chrome-win64\\chrome.exe";
const BASE_URL = "http://localhost:5173";
const STAMP = Date.now();
const EMAIL = `diag-${STAMP}@example.test`;
const PASSWORD = "StrongPass123!";

function log(m) { process.stdout.write(m + "\n"); }

async function main() {
  const browser = await chromium.launch({ executablePath: EXEC, headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();

  const net = [];
  page.on("response", async (res) => {
    const u = res.url();
    if (u.includes("/api/")) {
      let body = "";
      try { body = (await res.text()).slice(0, 300); } catch {}
      net.push(`${res.request().method()} ${u.replace(BASE_URL, "")} -> ${res.status()} ${body}`);
    }
  });
  page.on("console", (m) => { if (m.type() === "error") log("CONSOLE-ERR: " + m.text()); });

  log("== goto ==");
  await page.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 15000 });
  await page.getByRole("button", { name: "Create an account" }).waitFor({ timeout: 10000 });
  log("heading: " + await page.locator("h1").first().innerText().catch(() => "(none)"));

  log("== switch to signup ==");
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.waitForTimeout(300);
  log("heading: " + await page.locator("h1").first().innerText().catch(() => "(none)"));

  log("== submit signup ==");
  await page.locator("#email").fill(EMAIL);
  await page.locator("#password").fill(PASSWORD);
  await page.locator("#confirm").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForTimeout(3000);
  log("heading after signup: " + await page.locator("h1").first().innerText().catch(() => "(none)"));
  const alert = await page.locator("[role=alert], [role=status]").allInnerTexts().catch(() => []);
  log("alerts/notices: " + JSON.stringify(alert));
  log("busy? submit text: " + await page.locator("button.auth-submit").innerText().catch(() => "(none)"));

  log("== try login (same page) ==");
  await page.locator("#email").fill(EMAIL);
  await page.locator("#password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForTimeout(3000);
  log("heading after login: " + await page.locator("h1").first().innerText().catch(() => "(none)"));
  const banner = await page.getByRole("banner").isVisible().catch(() => false);
  log("app banner visible: " + banner);
  const alert2 = await page.locator("[role=alert], [role=status]").allInnerTexts().catch(() => []);
  log("alerts after login: " + JSON.stringify(alert2));

  log("\n== NETWORK (/api/) ==");
  log(net.join("\n"));

  await browser.close();
}

main().catch((e) => { log("FATAL: " + (e.stack || e.message)); process.exit(2); });
