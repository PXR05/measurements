import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";

const BASE = (process.env.UI_URL || "http://127.0.0.1:8080").replace(/\/$/, "");

test("clean URL routing, legacy hash redirect, analysis drill-downs, and 404", async (t) => {
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(20000);

  await page.goto(`${BASE}/`);
  await page.waitForSelector("#view-home h1");

  await page.goto(`${BASE}/overview`);
  await page.waitForSelector("#view-overview .stat");

  await page.goto(`${BASE}/#/analysis?min_price=2`);
  await page.waitForFunction(
    () => location.pathname === "/analysis" && new URLSearchParams(location.search).get("min_price") === "2",
  );
  await page.waitForSelector("#analysis-results .stat");

  await page.goto(`${BASE}/analysis/brands?min_price=2`);
  await page.waitForSelector("h1:has-text('Brand analysis')");
  await page.goBack();
  await page.waitForFunction(() => location.pathname === "/analysis");

  await page.goto(`${BASE}/nonexistent-route`);
  await page.waitForSelector("text=404");

  await page.goto(`${BASE}/help/glossary`);
  await page.fill('input[aria-label="Search glossary"]', "preamp");
  await page.waitForSelector("#preamp");

  assert.deepEqual(errors, []);
});

test("request race regression: delayed cache response cannot overwrite active route", async (t) => {
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(20000);

  await page.route("**/admin/api/me", (route) =>
    route.fulfill({ json: { enabled: true, authenticated: true, username: "admin" } }),
  );
  await page.route("**/admin/api/status", (route) =>
    route.fulfill({ json: { snapshot_version: 2, running_job: "" } }),
  );
  await page.route("**/admin/api/events", (route) =>
    route.fulfill({ status: 200, contentType: "text/event-stream", body: ": ok\n\n" }),
  );
  await page.route("**/admin/api/cache", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({
      json: {
        data: { path: "/mock", files: 999, bytes: 123456, objects: 500, responses: 499 },
        initialized: true,
        refreshing: false,
        refreshed_at: "2026-01-01T00:00:00Z",
      },
    }).catch(() => {});
  });
  await page.route("**/admin/api/settings", (route) =>
    route.fulfill({
      json: { data: { registry_url: "https://example.test", workers: 4, timeout_seconds: 30 } },
    }),
  );

  await page.goto(`${BASE}/manage/cache`);
  await page.waitForSelector('a.tab-link:has-text("Settings")');
  await page.click('a.tab-link:has-text("Settings")');
  await page.waitForSelector('[data-manage-page="settings"]');

  await page.waitForTimeout(1800);
  assert.equal(await page.locator('[data-manage-page="settings"]').count(), 1);
  assert.equal(await page.locator('[data-manage-page="cache"]').count(), 0);
  assert.equal(await page.evaluate(() => location.pathname), "/manage/settings");

  assert.deepEqual(errors, []);
});

test("responsive viewports and dark/light themes have no horizontal overflow", async (t) => {
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(20000);

  for (const width of [1440, 1240, 1024, 768, 390, 340]) {
    await page.setViewportSize({ width, height: 844 });
    for (const path of ["/", "/overview", "/explorer", "/analysis", "/eq", "/help/faq"]) {
      await page.goto(`${BASE}${path}`);
      await page.waitForSelector("h1");
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      assert.ok(overflow <= 1, `Horizontal overflow ${overflow}px on ${path} at ${width}px`);
    }
  }

  await page.setViewportSize({ width: 1240, height: 844 });
  await page.goto(`${BASE}/overview`);
  await page.waitForSelector("#view-overview .stat");
  await page.click('button[aria-label="Change theme"]');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.pxMode), "light");

  await page.goto(`${BASE}/explorer`);
  await page.waitForSelector(".models-list thead");
  const explorerOverlap = await page.evaluate(() => {
    const tb = document.querySelector(".ui-toolbar");
    const tbl = document.querySelector(".px-table-wrap");
    if (!tb || !tbl) return 0;
    return tb.getBoundingClientRect().bottom - tbl.getBoundingClientRect().top;
  });
  assert.ok(explorerOverlap <= 1, `Explorer toolbar overlaps table by ${explorerOverlap}px`);

  await page.goto(`${BASE}/research`);
  await page.waitForSelector(".ui-toolbar");
  const researchOverlap = await page.evaluate(() => {
    const tb = document.querySelector(".ui-toolbar");
    const next = tb?.nextElementSibling;
    if (!tb || !next) return 0;
    return tb.getBoundingClientRect().bottom - next.getBoundingClientRect().top;
  });
  assert.ok(researchOverlap <= 1, `Research toolbar overlaps next element by ${researchOverlap}px`);

  assert.deepEqual(errors, []);
});
