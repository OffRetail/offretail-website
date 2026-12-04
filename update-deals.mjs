#!/usr/bin/env node
/*
  Off Retail deal updater. No packages needed: plain Node 18+.

  What it does, every time it runs:
    1. Downloads each Awin product feed you've set up (AWIN_FEEDS).
    2. Keeps only real deals: in stock, and at least minDiscountPercent below the original price.
    3. Downloads live discount codes and offers from Awin's Offers API (AWIN_PUBLISHER_ID + AWIN_API_TOKEN).
    4. Adds anything you've typed into config/manual-deals.json and config/manual-codes.json
       (for brands on Partnerize, Rakuten, Impact, CJ, Expedia etc.).
    5. Writes site/data/deals.json and site/data/codes.json, which the website reads.

  Secrets come from environment variables (GitHub Actions secrets), never from files in the repo:
    AWIN_FEEDS         One feed per line. Either just the download URL, or "<section> <url>".
                       Sections: beauty, fragrance, fashion, trainers, travel, phone
    AWIN_PUBLISHER_ID  Your Awin publisher ID (a number).
    AWIN_API_TOKEN     Your Awin API token (from ui.awin.com/awin-api).

  Run it yourself:  node scripts/update-deals.mjs
*/
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createReadStream, existsSync } from "node:fs";
import { createGunzip } from "node:zlib";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = path.join(ROOT, "site", "data");
const CONFIG = JSON.parse(await readFile(path.join(ROOT, "config", "settings.json"), "utf8"));
const MANUAL_DIR = path.resolve(ROOT, process.env.MANUAL_DIR || "config");
const SAMPLE = process.env.OFFRETAIL_SAMPLE === "1";
const SECTIONS = new Set(["beauty", "fragrance", "fashion", "trainers", "travel", "phone"]);
const now = new Date();
const log = (...a) => console.log("•", ...a);
const warn = (...a) => console.warn("!", ...a);

/* ---------------- helpers ---------------- */
async function readJSON(file, fallback) {
  try { return JSON.parse(await readFile(file, "utf8")); } catch { return fallback; }
}
const num = (v) => {
  if (v == null) return null;
  const n = parseFloat(String(v).replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const pctOff = (price, was) => (was && price && was > price ? Math.round((1 - price / was) * 100) : 0);
const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const httpsOnly = (u) => (/^https:\/\//i.test(u || "") ? u : /^http:\/\//i.test(u || "") ? u.replace(/^http:/i, "https:") : "");

function sectionFor(merchant, category, forced) {
  if (forced && SECTIONS.has(forced)) return forced;
  const byShop = CONFIG.shopSections || {};
  const key = Object.keys(byShop).find((k) => merchant.toLowerCase().includes(k.toLowerCase()));
  if (key) return byShop[key];
  const c = (category || "").toLowerCase();
  if (/perfume|fragrance|aftershave|eau de/.test(c)) return "fragrance";
  if (/makeup|make-up|skin|beauty|hair|cosmetic|nail/.test(c)) return "beauty";
  if (/trainer|sneaker|footwear|shoe/.test(c)) return "trainers";
  return CONFIG.defaultSection || "fashion";
}

/* Streaming CSV reader: copes with quoted commas and line breaks, and with very large feeds. */
async function* csvRows(stream) {
  let field = "", row = [], inQuotes = false, pendingQuote = false;
  for await (const chunk of stream) {
    const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (pendingQuote) {
        pendingQuote = false;
        if (ch === '"') { field += '"'; continue; }
        inQuotes = false;
      }
      if (inQuotes) {
        if (ch === '"') pendingQuote = true; else field += ch;
        continue;
      }
      if (ch === '"') inQuotes = true;
      else if (ch === ",") { row.push(field); field = ""; }
      else if (ch === "\n") { row.push(field); field = ""; yield row; row = []; }
      else if (ch !== "\r") field += ch;
    }
  }
  if (field || row.length) { row.push(field); yield row; }
}

async function openFeed(source) {
  let body;
  if (/^https?:\/\//i.test(source)) {
    const res = await fetch(source, { headers: { "User-Agent": "OffRetailBot/1.0" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    body = Readable.fromWeb(res.body);
  } else {
    body = createReadStream(path.resolve(ROOT, source));
  }
  // Peek at the first bytes: gzip files start with 1f 8b.
  const it = body[Symbol.asyncIterator]();
  const first = await it.next();
  const head = first.value ? Buffer.from(first.value) : Buffer.alloc(0);
  const rest = Readable.from((async function* () { if (head.length) yield head; for (;;) { const n = await it.next(); if (n.done) return; yield n.value; } })());
  if (head[0] === 0x50 && head[1] === 0x4b) throw new Error("This feed is a .zip file. In Awin's Create-a-Feed, choose Compression: gzip (or none).");
  return head[0] === 0x1f && head[1] === 0x8b ? rest.pipe(createGunzip()) : rest;
}

/* ---------------- 1. Awin product feeds ---------------- */
async function readAwinFeed(line) {
  const parts = line.trim().split(/\s+/);
  const forced = parts.length > 1 && SECTIONS.has(parts[0]) ? parts.shift() : null;
  const source = parts.join(" ");
  const stream = await openFeed(source);
  const deals = [];
  let header = null, total = 0;
  for await (const cells of csvRows(stream)) {
    if (!header) { header = cells.map((h) => h.trim().toLowerCase()); continue; }
    if (cells.length < 2) continue;
    total++;
    const r = Object.fromEntries(header.map((h, i) => [h, cells[i]]));
    const price = num(r.search_price ?? r.store_price ?? r.display_price);
    const was = num(r.rrp_price) || num(r.product_price_old) || num(r.base_price) || num(r.store_price);
    const off = pctOff(price, was);
    const inStock = r.in_stock == null || r.in_stock === "" || /^(1|yes|true|in stock)$/i.test(r.in_stock);
    const url = httpsOnly(r.aw_deep_link);
    if (!url || !price || !inStock || price < (CONFIG.minPrice ?? 5) || off < CONFIG.minDiscountPercent || off > 90) continue;
    const merchant = clean(r.merchant_name);
    deals.push({
      id: "aw" + clean(r.aw_product_id || r.merchant_product_id || url).replace(/[^a-zA-Z0-9]/g, "").slice(-24),
      section: sectionFor(merchant, r.merchant_category || r.category_name, forced),
      name: clean(r.product_name).slice(0, 140),
      brand: clean(r.brand_name),
      merchant,
      price, was,
      currency: clean(r.currency) || "GBP",
      url,
      image: httpsOnly(r.merchant_image_url || r.aw_image_url || r.large_image)
    });
  }
  log(`${source.slice(0, 60)}…: ${total} products, ${deals.length} real deals`);
  return deals;
}

/* ---------------- 2. Awin Offers API (codes and promotions) ---------------- */
async function readAwinOffers() {
  const id = process.env.AWIN_PUBLISHER_ID, token = process.env.AWIN_API_TOKEN;
  if (!id || !token) { log("Awin Offers API not set up yet (AWIN_PUBLISHER_ID / AWIN_API_TOKEN). Skipping codes."); return []; }
  const out = [];
  for (let page = 1; page <= 20; page++) {
    const res = await fetch(`https://api.awin.com/publisher/${encodeURIComponent(id)}/promotions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        filters: { membership: "joined", status: "active", regionCodes: ["GB"] },
        pagination: { page, pageSize: 200 }
      })
    });
    if (!res.ok) throw new Error(`Offers API HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = await res.json();
    const list = body.data || [];
    for (const p of list) {
      const merchant = clean(p.advertiser?.name);
      const code = clean(p.voucher?.code) || null;
      const url = httpsOnly(p.urlTracking || p.url);
      if (!merchant || !url) continue;
      out.push({
        id: "awo" + p.promotionId,
        merchant,
        section: sectionFor(merchant, ""),
        title: clean(p.title || p.description).slice(0, 120),
        code,
        url,
        ends: p.endDate || null,
        terms: clean(p.terms).slice(0, 160)
      });
    }
    const total = body.pagination?.total ?? list.length;
    if (page * 200 >= total || !list.length) break;
  }
  log(`Awin offers: ${out.length} live codes and promotions`);
  return out;
}

/* ---------------- 3. Manual entries (other networks) ---------------- */
async function readManual() {
  const deals = (await readJSON(path.join(MANUAL_DIR, "manual-deals.json"), { deals: [] })).deals || [];
  const codes = (await readJSON(path.join(MANUAL_DIR, "manual-codes.json"), { codes: [] })).codes || [];
  const okDeals = deals.filter((d) => d.id && d.name && d.merchant && httpsOnly(d.url) && (d.price || d.priceText))
    .filter((d) => !d.ends || Date.parse(d.ends) > now)
    .map((d) => ({ ...d, url: httpsOnly(d.url), currency: d.currency || "GBP", section: SECTIONS.has(d.section) ? d.section : sectionFor(d.merchant, "") }));
  const okCodes = codes.filter((c) => c.id && c.merchant && httpsOnly(c.url) && (!c.ends || Date.parse(c.ends) > now))
    .map((c) => ({ ...c, url: httpsOnly(c.url) }));
  if (okDeals.length || okCodes.length) log(`Manual: ${okDeals.length} deals, ${okCodes.length} codes`);
  return { deals: okDeals, codes: okCodes };
}

/* ---------------- run ---------------- */
const feedLines = (process.env.AWIN_FEEDS || "").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
const previous = await readJSON(path.join(DATA_DIR, "deals.json"), { deals: [] });
const previousById = new Map((previous.deals || []).map((d) => [d.id, d]));

let feedDeals = [], failures = 0;
for (const line of feedLines) {
  try { feedDeals.push(...(await readAwinFeed(line))); }
  catch (e) { failures++; warn(`Feed failed (${line.slice(0, 50)}…): ${e.message}`); }
}
let offerCodes = [];
try { offerCodes = await readAwinOffers(); } catch (e) { failures++; warn(e.message); }
const manual = await readManual();

const configured = feedLines.length || offerCodes.length || manual.deals.length || manual.codes.length;
if (!configured) {
  log("Nothing set up yet, so the current data (sample deals) is left as it is.");
  process.exit(0);
}

// Cap deals per shop so one big shop can't flood the site; keep each shop's biggest savings.
const byShop = new Map();
for (const d of [...feedDeals, ...manual.deals]) {
  if (!byShop.has(d.merchant)) byShop.set(d.merchant, []);
  byShop.get(d.merchant).push(d);
}
const seen = new Set();
let deals = [];
for (const list of byShop.values()) {
  list.sort((a, b) => pctOff(b.price, b.was) - pctOff(a.price, a.was));
  for (const d of list.slice(0, CONFIG.maxDealsPerShop || 40)) {
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    const before = previousById.get(d.id);
    deals.push({
      ...d,
      firstSeen: before?.firstSeen && !previous.sample ? before.firstSeen : now.toISOString(),
      dropped: !!(before && !previous.sample && d.price < before.price)
    });
  }
}

// Safety net: if feeds failed and we'd lose most of yesterday's deals, keep the old file.
const oldCount = previous.sample ? 0 : (previous.deals || []).length;
if (failures && deals.length < oldCount * 0.3) {
  warn(`Only ${deals.length} deals this run vs ${oldCount} last time, with ${failures} failure(s). Keeping the previous deals.`);
  deals = previous.deals;
}

// Price history: one price per item per day (the lowest seen that day), kept for 90 days.
// The site uses it to show a small price chart and an honest "lowest in 30 days" mark.
const HISTORY_FILE = path.join(DATA_DIR, "history.json");
const history = previous.sample ? {} : await readJSON(HISTORY_FILE, {});
const today = now.toISOString().slice(0, 10);
const cutoff90 = new Date(now.getTime() - 90 * 864e5).toISOString().slice(0, 10);
const cutoff30 = new Date(now.getTime() - 30 * 864e5).toISOString().slice(0, 10);
for (const d of deals) {
  if (typeof d.price !== "number") continue;
  const h = (history[d.id] || []).filter(([day]) => day >= cutoff90);
  const last = h[h.length - 1];
  if (last && last[0] === today) last[1] = Math.min(last[1], d.price); else h.push([today, d.price]);
  history[d.id] = h;
  const recent = h.filter(([day]) => day >= cutoff30);
  const low = Math.min(...recent.map((x) => x[1]));
  d.historyDays = recent.length;
  d.spark = recent.map((x) => x[1]);
  // Only claim "lowest in 30 days" once we have at least 14 days of our own data.
  d.lowest30 = recent.length >= 14 && d.price <= low;
}
for (const id of Object.keys(history)) {
  if (!history[id].some(([day]) => day >= cutoff90)) delete history[id];
}

// Steal of the Day: biggest saving on something worth having (changes daily as prices move).
const steal = [...deals].filter((d) => d.price >= 15 && d.was).sort((a, b) => pctOff(b.price, b.was) - pctOff(a.price, a.was))[0];

const codes = [...offerCodes, ...manual.codes].filter((c) => !c.ends || Date.parse(c.ends) > now);

await mkdir(DATA_DIR, { recursive: true });
await writeFile(path.join(DATA_DIR, "deals.json"), JSON.stringify({ updatedAt: now.toISOString(), sample: SAMPLE, stealOfTheDay: steal?.id || null, deals }, null, 0));
await writeFile(path.join(DATA_DIR, "codes.json"), JSON.stringify({ updatedAt: now.toISOString(), codes }, null, 0));
if (!SAMPLE) await writeFile(HISTORY_FILE, JSON.stringify(history));
log(`Done: ${deals.length} deals and ${codes.length} codes written.`);
if (failures && !deals.length) process.exit(1);
