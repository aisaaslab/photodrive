/**
 * Landing page polish (S6 follow-up): the floating header that stays fixed while scrolling (denser once scrolled, highlights the section being
 * read, anchors land below it), the video player (poster, one large play target, running time, native controls once playing, replay), the
 * "Try it" split panel and the closing call to action, at 1440 and 390 px, with axe. Run against the home page with seeded plans.
 * Usage: NODE_PATH=$(npm root -g) [AXE_PATH=<axe.min.js>] [SHOT=<dir>] node landing-polish.cjs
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
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (r) => r.abort());
  const audit = async (name) => {
    if (!axeSrc) return;
    await page.waitForTimeout(700);
    await page.evaluate(axeSrc);
    const r = await page.evaluate(() => axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } }));
    check(`axe ${name}`, r.violations.length === 0, r.violations.map((v) => `${v.id}(${v.nodes.length}): ${v.nodes.slice(0, 3).map((n) => n.target.join(" ").slice(0, 70)).join("|")}`).join(" ;; "));
  };
  const nav = page.locator("header nav").first();
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 0);
  const shot = async (sel, name) => { if (!SHOT) return; const e = page.locator(sel).first(); await e.scrollIntoViewIfNeeded(); await page.waitForTimeout(600); await e.screenshot({ path: `${SHOT}/${name}.png` }); };

  await page.goto(`${BASE}/`, { waitUntil: "load" });
  await page.waitForTimeout(1200);
  // ---- order and images
  check("Try it comes right after the hero (visitors see it early)", await page.evaluate(() => { const hero = document.getElementById("top"); const t = document.getElementById("try-it"); return hero.nextElementSibling === t; }));
  check("there is clear space between the hero's gallery preview and the Try it panel", await page.evaluate(() => { const hero = document.getElementById("top").getBoundingClientRect(); const panel = document.querySelector("#try-it .rounded-panel").getBoundingClientRect(); return panel.top - hero.bottom >= 56; }));
  check("the hero shows the sunset couple; the closing section the other photo", (await page.locator("#top img").first().getAttribute("src")).includes("gallery-6") && (await page.locator("section[aria-labelledby=cta-title] img").first().getAttribute("src")).includes("hero"), `${await page.locator("#top img").first().getAttribute("src")} | ${await page.locator("section[aria-labelledby=cta-title] img").first().getAttribute("src")}`);
  check("the hero's line reads “…impress clients, PhotoDrive was.”", /impress clients, PhotoDrive was\./.test(await page.locator("#top p").filter({ hasText: "impress clients" }).first().innerText()));
  // ---- header
  check("the header is fixed to the window", (await page.locator("header").first().evaluate((e) => getComputedStyle(e).position)) === "fixed");
  check("at the top the bar is see-through", (await nav.getAttribute("data-scrolled")) === "false");
  if (SHOT) await page.screenshot({ path: `${SHOT}/nav-top.png`, clip: { x: 0, y: 0, width: 1440, height: 160 } });
  await audit("landing top");
  await page.evaluate(() => document.getElementById("pricing").scrollIntoView());
  await page.waitForTimeout(900);
  const box = await page.locator("header").first().boundingBox();
  check("after scrolling the header is still at the top of the window", !!box && box.y >= 0 && box.y < 20, JSON.stringify(box));
  check("…and has become denser (scrolled state)", (await nav.getAttribute("data-scrolled")) === "true");
  check("the link of the section being read is highlighted", (await nav.getByRole("link", { name: "Pricing" }).getAttribute("aria-current")) === "location");
  if (SHOT) await page.screenshot({ path: `${SHOT}/nav-scrolled.png`, clip: { x: 0, y: 0, width: 1440, height: 160 } });
  await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(500);
  await nav.getByRole("link", { name: "FAQ" }).click(); await page.waitForTimeout(900);
  const faqTop = await page.evaluate(() => document.getElementById("faq").getBoundingClientRect().top);
  check("an anchor link lands the section below the header, not under it", faqTop >= 70 && faqTop < 220, String(faqTop));

  // ---- video
  const video = page.locator("video");
  await video.scrollIntoViewIfNeeded(); await page.waitForTimeout(1200);
  check("between sections no link is highlighted (the video section belongs to none)", (await nav.locator("a[aria-current]").count()) === 0);
  const playBtn = page.getByRole("button", { name: /Watch the demo/ });
  check("the video shows its still frame (poster), not a black box", (await video.getAttribute("poster")) === "/landing/video-poster.webp");
  check("one large play button covers the frame (keyboard focusable)", (await playBtn.count()) === 1 && (await playBtn.evaluate((e) => e.getBoundingClientRect().width)) > 600);
  check("the running time is shown (1:10)", /1:10/.test(await playBtn.innerText()), await playBtn.innerText());
  check("no native controls before it starts", !(await video.evaluate((e) => e.controls)));
  await shot("section[aria-labelledby=video-title]", "video-poster");
  await audit("video poster");
  await playBtn.focus(); await page.keyboard.press("Enter"); await page.waitForTimeout(1500);
  check("Enter on the button starts it; the overlay goes and native controls come", (await video.evaluate((e) => !e.paused && e.currentTime > 0 && e.controls)) && (await page.getByRole("button", { name: /Watch the demo/ }).count()) === 0);
  await video.evaluate((e) => e.pause()); await page.waitForTimeout(400);
  check("pausing shows the native controls, not the poster overlay", (await page.getByRole("button", { name: /Watch the demo|Watch again/ }).count()) === 0);
  await video.evaluate((e) => { e.currentTime = e.duration - 0.3; e.play(); }); await page.waitForTimeout(2500);
  check("at the end a Replay button comes back", (await page.getByRole("button", { name: /Watch again/ }).count()) === 1);
  await page.getByRole("button", { name: /Watch again/ }).click(); await page.waitForTimeout(1200);
  check("Replay starts it from the beginning", await video.evaluate((e) => !e.paused && e.currentTime < 5));
  await video.evaluate((e) => e.pause());

  // ---- try it, final cta
  await shot("#try-it", "tryit");
  const form = page.locator("#try-it form");
  check("Try it: the field and its button sit in one pill (same row on desktop)", (await (async () => { const a = await page.locator("#try-it-url").boundingBox(); const b = await form.getByRole("button").boundingBox(); return Math.abs((a.y + a.height / 2) - (b.y + b.height / 2)) < 6; })()));
  check("Try it: the two columns share the panel (copy left, preview right)", await page.evaluate(() => { const h = document.getElementById("try-it-title").getBoundingClientRect(); const img = document.querySelector("#try-it [aria-hidden=true] img"); const r = img.getBoundingClientRect(); return r.left > h.right - 40; }));
  await audit("try it");
  await shot("section[aria-labelledby=cta-title]", "cta");
  const cta = await page.evaluate(() => { const s = document.querySelector("section[aria-labelledby=cta-title]"); const h = s.querySelector("h2").getBoundingClientRect(); const ol = s.querySelector("ol").getBoundingClientRect(); return { hRight: h.right, olLeft: ol.left, olRight: ol.right, sRight: s.getBoundingClientRect().right }; });
  check("Final CTA: the steps card fills the right side (no empty right half)", cta.olLeft > cta.hRight - 200 && cta.olRight > cta.sRight - 160, JSON.stringify(cta));
  check("Final CTA: three steps, numbered", (await page.locator("section[aria-labelledby=cta-title] ol li").count()) === 3);
  await audit("final cta");

  // ---- a phone
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(500);
  check("390 px: no horizontal overflow", await overflow());
  if (SHOT) await page.screenshot({ path: `${SHOT}/nav-390.png`, clip: { x: 0, y: 0, width: 390, height: 120 } });
  await shot("section[aria-labelledby=video-title]", "video-390");
  await shot("#try-it", "tryit-390");
  await shot("section[aria-labelledby=cta-title]", "cta-390");
  check("390 px: the final CTA stacks (card under the copy)", await page.evaluate(() => { const s = document.querySelector("section[aria-labelledby=cta-title]"); return s.querySelector("ol").getBoundingClientRect().top > s.querySelector("a[href='/login']").getBoundingClientRect().bottom; }));
  await page.evaluate(() => window.scrollTo(0, 1500)); await page.waitForTimeout(500);
  const pb = await page.locator("header").first().boundingBox();
  check("390 px: the header stays fixed while scrolling", !!pb && pb.y >= 0 && pb.y < 20, JSON.stringify(pb));
  await audit("landing at 390");

  await browser.close();
  console.log(failed ? `${failed} FAILED` : "ALL PASSED");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("SCRIPT ERROR", e); process.exit(1); });
