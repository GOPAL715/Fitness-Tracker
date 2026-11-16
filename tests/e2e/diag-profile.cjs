const { chromium } = require("playwright-core");
const EXEC = "C:\\Users\\gopal\\AppData\\Local\\ms-playwright\\chromium-1248\\chrome-win64\\chrome.exe";
const BASE_URL = "http://localhost:5173";
const STAMP = Date.now();
const EMAIL = `diag3-${STAMP}@example.test`;
const PASSWORD = "StrongPass123!";
function log(m) { process.stdout.write(m + "\n"); }

async function main() {
  const browser = await chromium.launch({ executablePath: EXEC, headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const net = [];
  page.on("response", async (res) => {
    const u = res.url();
    if (u.includes("/api/")) {
      let body = ""; try { body = (await res.text()).slice(0, 200); } catch {}
      net.push(`${res.status()} ${res.request().method()} ${u.replace("http://localhost:8080/api/v1", "")} ${body}`);
    }
  });
  page.on("console", (m) => { if (m.type() === "error") log("CONSOLE-ERR: " + m.text()); });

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
  await page.waitForTimeout(1000);

  net.length = 0; // isolate profile flow
  log("== go to Profile ==");
  await page.getByRole("button", { name: /^profile$/i }).first().click();
  await page.waitForTimeout(1000);

  const nameInput = page.locator("#profile-display_name");
  log("display_name input exists: " + (await nameInput.count()));
  log("display_name value: " + await nameInput.inputValue().catch(() => "(n/a)"));

  const NEW = `Persist ${STAMP}`;
  await nameInput.fill(NEW);
  log("== click Save changes ==");
  await page.getByRole("button", { name: /save changes/i }).click();
  await page.waitForTimeout(2500);

  const alerts = await page.locator("[role=alert], [role=status]").allInnerTexts().catch(() => []);
  log("alerts/status after save: " + JSON.stringify(alerts));
  log("display_name value after save: " + await nameInput.inputValue().catch(() => "(n/a)"));

  log("\n== NETWORK during profile flow ==");
  log(net.join("\n"));

  await browser.close();
}
main().catch((e) => { log("FATAL: " + (e.stack || e.message)); process.exit(2); });
