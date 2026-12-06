import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { generateKeyPair, SignJWT } from "jose";
import { Miniflare } from "miniflare";
import { handleRequest } from "../server/api.mjs";
import { CALLBACK, ISSUER } from "../server/network-auth.mjs";
import { migrateDatabase } from "./database.mjs";

const preview = process.env.REALMS_PREVIEW_URL || "http://localhost:3000";
const serverOrigin = "https://realms.browser-fixture";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium", headless: true, args: ["--no-sandbox"]
});
let databaseRuntime;
const errors = [];
function observe(page) {
  page.on("pageerror", error => errors.push(error.message));
}

async function checkLayout(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    `Page overflows at ${page.viewportSize().width}px.`);
}

try {
  for (const width of [320, 390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 860 }, isMobile: width < 500, hasTouch: width < 500 });
    const page = await context.newPage();
    observe(page);
    await page.goto(preview);
    await page.getByRole("heading", { name: "ENTER THE REALMS." }).waitFor();
    await checkLayout(page);
    await page.locator("#account-state").click();
    await page.getByText("CrashØut Network sign-in is unavailable on this deployment.").waitFor();
    assert.equal(await page.locator("input[type=password]").count(), 0);
    await page.locator("#close-account").click();

    await page.evaluate(() => { location.hash = "decks"; });
    await page.locator("#deck-realm").selectOption("upper-strata");
    await page.locator("#deck-name").fill("Browser checked");
    const unit = page.locator('[data-add-card="ELI-001"]');
    for (let count = 0; count < 4; count++) await unit.click();
    assert.ok(await unit.isDisabled());
    const special = page.locator('[data-add-card="ELI-021"]');
    await special.click();
    assert.ok(await special.isDisabled());
    await checkLayout(page);
    await page.reload();
    assert.equal(await page.locator("#deck-name").inputValue(), "Browser checked");
    assert.equal(await page.locator(".deck-card-total strong").textContent(), "5");

    await page.evaluate(() => { location.hash = "play"; });
    await page.getByText("Testing your selected Eliteborn draft.", { exact: false }).waitFor();
    assert.equal(await page.locator('[data-hand="ELI-001"]').count(), 4);
    await page.locator('[data-hand="ELI-001"]').first().click();
    await page.locator("#lab-deploy").click();
    assert.equal(await page.locator('[data-unit][data-side="you"]').count(), 1);
    await checkLayout(page);
    await context.close();
    console.log(`Chromium navigation, draft validation, persistence and local play at ${width}px passed.`);
  }

  databaseRuntime = new Miniflare({
    modules: true, script: "export default { fetch() { return new Response(null); } }",
    compatibilityDate: "2026-08-06", d1Databases: ["REALMS_DB"]
  });
  const db = await databaseRuntime.getD1Database("REALMS_DB");
  await migrateDatabase(db);
  const signing = await generateKeyPair("ES256");
  const clientId = "browser-fixture";
  const env = {
    REALMS_DB: db, REALMS_FORMATION_PLAYTEST: "true",
    CRASHOUT_OIDC_CLIENT_ID: clientId, CRASHOUT_OIDC_CLIENT_SECRET: "fixture-only",
    CRASHOUT_OIDC_REDIRECT_URI: serverOrigin + CALLBACK
  };

  function call(path, init, fetcher) {
    return handleRequest(new Request(serverOrigin + path, init), env, { verificationKey: signing.publicKey, fetcher });
  }

  async function signInThroughFixture(context, name, subject) {
    const start = await call("/api/auth/network/start", {});
    const query = new URL(start.headers.get("Location")).searchParams;
    const flow = start.headers.getSetCookie()[0].split(";")[0];
    const response = await call(CALLBACK + "?code=browser-fixture&state=" + query.get("state"), { headers: { Cookie: flow } }, async () => {
      const issuerTime = Math.floor(Date.now() / 1000);
      const token = await new SignJWT({
        iss: ISSUER, aud: clientId, sub: subject, nonce: query.get("nonce"), name, iat: issuerTime, exp: issuerTime + 600
      }).setProtectedHeader({ alg: "ES256", kid: "fixture" }).sign(signing.privateKey);
      return Response.json({ access_token: "test-only", expires_in: 600, id_token: token });
    });
    const sessionCookie = response.headers.getSetCookie().find(value => value.startsWith("__Host-realms-session="));
    assert.ok(sessionCookie);
    await context.addCookies([{
      url: preview.replace(/^http:/, "https:"), name: "__Host-realms-session", value: sessionCookie.split(";")[0].split("=")[1],
      httpOnly: true, secure: true, sameSite: "Lax"
    }]);
  }

  async function openPlayer(width, name, subject) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await context.route(preview + "/api/**", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const headers = await request.allHeaders();
      if (headers.origin === preview) headers.origin = serverOrigin;
      const options = { method: request.method(), headers };
      if (request.postDataBuffer()) options.body = request.postDataBuffer();
      const response = await call(url.pathname + url.search, options);
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) });
    });
    await signInThroughFixture(context, name, subject);
    const page = await context.newPage();
    observe(page);
    await page.goto(preview + "/#play/online");
    await page.getByRole("button", { name: "Join queue" }).waitFor();
    return page;
  }

  const first = await openPlayer(1440, "First Player", "94920641-1e17-4a06-95da-17547ff24bcc");
  const second = await openPlayer(390, "Second Player", "89c1af45-314c-43d3-bf59-4d6dcc35683f");
  await first.evaluate(() => { location.hash = "decks"; });
  await first.locator("#deck-realm").selectOption("upper-strata");
  await first.locator("#deck-name").fill("Synced formation");
  await first.locator('[data-add-card="ELI-001"]').click();
  await first.getByRole("button", { name: "Sync draft" }).click();
  await first.getByText("Draft synced to your REALMS account.").waitFor();
  await first.reload();
  const cloudDraft = first.locator("#cloud-draft");
  await cloudDraft.getByRole("option", { name: "Synced formation" }).waitFor({ state: "attached" });
  await cloudDraft.selectOption({ label: "Synced formation" });
  assert.equal(await first.locator("#deck-name").inputValue(), "Synced formation");
  await first.evaluate(() => { location.hash = "play/online"; });
  await first.getByRole("button", { name: "Join queue" }).click();
  await first.getByText("Waiting for another player.").waitFor();
  await second.getByRole("button", { name: "Join queue" }).click();
  await Promise.all([first, second].map(page => page.getByRole("button", { name: "End turn" }).waitFor()));
  assert.equal(await first.locator(".hand-card").count(), 5);
  assert.equal(await second.locator(".hand-card").count(), 5);
  const active = await first.getByRole("button", { name: "End turn" }).isEnabled() ? first : second;
  const waiting = active === first ? second : first;
  await active.getByRole("button", { name: "End turn" }).click();
  await waiting.getByText("Upper Strata · Turn 2 · YOUR TURN").waitFor();
  await waiting.reload();
  await waiting.getByText("Upper Strata · Turn 2 · YOUR TURN").waitFor();
  await checkLayout(waiting);
  waiting.once("dialog", dialog => dialog.accept());
  await waiting.getByRole("button", { name: "Concede" }).click();
  await active.getByText("Upper Strata · Turn 2 · VICTORY").waitFor();
  await active.getByRole("link", { name: "Match history" }).click();
  await active.getByText(/Victory · /).waitFor();
  console.log("Chromium verified synced draft reload and two-player matchmaking, turn exchange, reconnect, concession and history against D1.");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await databaseRuntime?.dispose();
}
