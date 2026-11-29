/**
 * The client gallery's progressive loading and the slideshow (2026-11-29): a big gallery opens with 20 photos and "Load more" adds 40 at a
 * time (nothing loads by scrolling); the slideshow changes the photo in the main view (not just the thumbnail) on every tick.
 * Against emulators seeded by emu-reset.sh and the fake Drive (serve-emu.sh): "bigtest" has 130 files, "pubtest" a few.
 * Usage: NODE_PATH=$(npm root -g) [AXE_PATH=<axe.min.js>] [SHOT=<dir>] node gallery-loadmore.cjs
 */
const { chromium } = require("playwright");
const fs = require("node:fs");
const BASE = process.env.BASE || "http://localhost:3997";
const SHOT = process.env.SHOT;
const axeSrc = process.env.AXE_PATH ? fs.readFileSync(process.env.AXE_PATH, "utf8") : null;
let failed = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : " :: " + String(extra).slice(0, 300)}`); if (!ok) failed++; };

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (r) => r.abort());
  const tiles = () => page.locator("#photos div.group").count();
  const audit = async (name) => {
    if (!axeSrc) return;
    await page.waitForTimeout(600);
    await page.evaluate(axeSrc);
    const r = await page.evaluate(() => axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } }));
    check(`axe ${name}`, r.violations.length === 0, r.violations.map((v) => `${v.id}(${v.nodes.length}): ${v.nodes.slice(0, 3).map((n) => n.target.join(" ").slice(0, 60)).join("|")}`).join(" ;; "));
  };

  // ---- load more
  await page.goto(`${BASE}/gallery/bigtest`, { waitUntil: "load" });
  await page.waitForSelector("#photos div.group"); await page.waitForTimeout(800);
  check("a big gallery opens with its first 20 photos", (await tiles()) === 20, String(await tiles()));
  const more = page.locator('[data-ui="load-more"] button');
  check("a Load more button offers the next 40", /Load more \(40\)/.test(await more.innerText()), await more.innerText());
  check("it says how far along the visitor is", /20 \/ \d+/.test(await page.locator('[data-ui="load-more"] p').innerText()), await page.locator('[data-ui="load-more"] p').innerText());
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await page.waitForTimeout(1200);
  check("scrolling to the bottom loads nothing by itself", (await tiles()) === 20, String(await tiles()));
  if (SHOT) await page.screenshot({ path: `${SHOT}/loadmore-390.png` });
  await audit("big gallery");
  await more.click(); await page.waitForTimeout(500);
  check("one tap adds 40 (60 shown)", (await tiles()) === 60, String(await tiles()));
  await more.click(); await page.waitForTimeout(400); await more.click(); await page.waitForTimeout(400);
  const n = await tiles();
  check("the button goes away when everything is shown", n > 120 && (await more.count()) === 0, `${n} ${await more.count()}`);
  await page.getByRole("button", { name: /Favorites/ }).first().click().catch(() => {});

  // ---- slideshow
  await page.goto(`${BASE}/gallery/pubtest`, { waitUntil: "load" });
  await page.waitForSelector("#photos div.group"); await page.waitForTimeout(1000);
  await page.locator("#photos div.group > button").first().click();
  await page.waitForSelector('[role="dialog"]'); await page.waitForTimeout(1200);
  const state = () => page.evaluate(() => {
    const d = document.querySelector('[role=dialog]');
    const img = d.querySelector("img[alt]");
    const spinner = !!d.querySelector(".animate-spin");
    return { alt: img && img.alt, opacity: img && getComputedStyle(img).opacity, spinner };
  });
  const s0 = await state();
  check("the viewer opens on the first photo, visible", s0.alt === "a.jpg" && s0.opacity === "1", JSON.stringify(s0));
  await page.keyboard.press("Space"); // start the slideshow
  await page.waitForTimeout(4700);
  const s1 = await state();
  check("after one tick the MAIN view shows the next photo, visible and with no spinner", s1.alt === "b.jpg" && s1.opacity === "1" && !s1.spinner, JSON.stringify(s1));
  const counter = await page.evaluate(() => [...document.querySelectorAll('[role=dialog] *')].map((e) => e.textContent).find((t) => /^\s*\d+\s*\/\s*\d+\s*$/.test(t || "")));
  check("…while the counter agrees", /^\s*2\s*\/\s*\d+/.test(counter || ""), counter);
  await page.keyboard.press("Space"); // stop
  // rapid navigation with preloaded neighbours (the case that left the photo invisible)
  for (let i = 0; i < 6; i++) { await page.keyboard.press(i % 2 ? "ArrowLeft" : "ArrowRight"); await page.waitForTimeout(250); }
  await page.waitForTimeout(800);
  const s2 = await state();
  check("after quick next / previous presses the photo is visible, never stuck behind a spinner", s2.opacity === "1" && !s2.spinner, JSON.stringify(s2));
  await audit("viewer");

  await browser.close();
  console.log(failed ? `${failed} FAILED` : "ALL PASSED");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("SCRIPT ERROR", e); process.exit(1); });
