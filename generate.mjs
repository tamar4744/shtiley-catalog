// Builds the daily catalogue PDF. It opens the intake system's own "קטלוג" tab in a headless Chrome,
// filled with the products that are published on the site right now, and prints it, so the design is
// always exactly the one in the system. Everything it reads is public: no passwords, no keys.
// The system's server is never contacted (every request except the site's product images is blocked).
import { chromium } from "playwright-core";
import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const SITE = "https://shtiley-aryeh.co.il";
const APP_URL = process.env.APP_URL || "https://shtiley-1.onrender.com/";
const APP_HTML = process.env.APP_HTML || "";                 // a local copy of the app, for testing
const PUBLIC_BASE = (process.env.PUBLIC_BASE || "https://tamar4744.github.io/shtiley-catalog").replace(/\/$/, ""); // where it is published
const OUT = "public", CACHE = ".cache/images", FILE = "shtiley-catalog.pdf";
const ORIGIN = "https://catalog.local";
const UA = "Mozilla/5.0 (shtiley-catalog builder)";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function get(url, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(60000) });
      if (r.ok || r.status === 404 || i >= tries) return r;
    } catch (e) { if (i >= tries) throw e; }
    await sleep(5000 * i); // the site's firewall asks for patience
  }
}

async function getAll(route, what) {
  const all = [];
  for (let page = 1, pages = 1; page <= pages; page++) {
    const r = await get(`${SITE}/wp-json/${route}${route.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    if (!r.ok) throw new Error(`${what}: ${r.status}`);
    pages = Number(r.headers.get("x-wp-totalpages")) || 1;
    all.push(...(await r.json()));
    await sleep(700);
  }
  return all;
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…" };
const decode = (s) => String(s || "").replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) =>
  e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e.toLowerCase()] ?? m));
const text = (html) => decode(String(html || "").replace(/<br\s*\/?>|<\/(p|div|li)>/gi, "\n").replace(/<[^>]+>/g, " "))
  .replace(/[^\S\n]+/g, " ").replace(/\n\s*/g, "\n").trim();

async function readProducts() {
  log("reading products from the site…");
  const store = await getAll("wc/store/v1/products?orderby=id&order=asc", "products");
  const terms = new Map((await getAll("wp/v2/subject_cat?_fields=id,name", "topics")).map((t) => [t.id, decode(t.name)]));
  const posts = await getAll("wp/v2/product?_fields=id,subject_cat&orderby=id&order=asc", "product topics");
  const topicsOf = new Map(posts.map((p) => [p.id, (p.subject_cat || []).map((id) => terms.get(id)).filter(Boolean)]));
  const seen = new Set();
  const products = store.filter((p) => !seen.has(p.id) && seen.add(p.id)).map((p) => ({
    id: "s" + p.id, remote: true, remoteProductId: p.id, remoteStatus: "publish", status: "published", kind: "photo",
    title: decode(p.name), sku: p.sku || "", desc: text(p.description), imageDataUrl: p.images?.[0]?.src || "",
    categoryId: "aids", price: "", stockOn: true, pageInfo: null, downloadBase64: null, downloadFilename: null,
    topics: topicsOf.get(p.id) || [], tags: [], age: [], framework: [], languages: [], subjects: [], materialTypes: [],
    createdAt: Date.now(), updatedAt: Date.now(),
  }));
  log(products.length, "published products,", terms.size, "topics");
  return products;
}

// Product pictures: fetched a few at a time and kept between runs, so the site is only asked once per picture.
let active = 0, lastStart = 0;
const waiting = [], failed = new Set();
async function turn() {
  while (active >= 4) await new Promise((r) => waiting.push(r));
  active++;
  const wait = lastStart + 80 - Date.now();
  lastStart = Math.max(Date.now(), lastStart + 80);
  if (wait > 0) await sleep(wait);
}
function release() { active--; waiting.shift()?.(); }

async function image(url) {
  const file = path.join(CACHE, crypto.createHash("sha1").update(url).digest("hex") + path.extname(new URL(url).pathname));
  try { return await fs.readFile(file); } catch {}
  await turn();
  try {
    let r = await get(url);
    // Some pictures have no small copy on the site. Give the full one right away: a "not found" would make
    // the system's loader wait and retry, holding up all the other pictures.
    if (r.status === 404) r = await get(url.replace(/-\d+x\d+(\.[a-z]+)$/i, "$1"));
    if (!r.ok) return null;
    const data = Buffer.from(await r.arrayBuffer());
    await fs.writeFile(file, data);
    return data;
  } catch { return null; } finally { release(); }
}

async function main() {
  await fs.mkdir(CACHE, { recursive: true });
  await fs.mkdir(OUT, { recursive: true });
  const appHtml = APP_HTML ? await fs.readFile(APP_HTML, "utf8") : await (await get(APP_URL)).text();
  if (!appHtml.includes('data-view="catalog"')) throw new Error("the app page does not contain the catalogue tab");
  const products = await readProducts();

  let previous = null;
  try { const r = await get(`${PUBLIC_BASE}/catalog.json?t=${Date.now()}`); if (r.ok) previous = await r.json(); } catch {}
  // A half-read store must never replace a good catalogue: keep yesterday's file and fail loudly.
  if (!products.length || (previous && products.length < previous.products * 0.9)) {
    throw new Error(`only ${products.length} products (last time ${previous?.products}), not publishing`);
  }

  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "he-IL" });
  await context.route("**/*", async (route) => {
    const url = route.request().url();
    if (url === ORIGIN + "/") return route.fulfill({ contentType: "text/html; charset=utf-8", body: appHtml });
    if (url === ORIGIN + "/blank") return route.fulfill({ contentType: "text/html", body: "<title>.</title>" });
    if (url.startsWith(SITE + "/wp-content/uploads/")) {
      const data = await image(url);
      if (!data) { failed.add(url); return route.fulfill({ status: 404, body: "" }); }
      const type = /\.png$/i.test(url) ? "image/png" : /\.webp$/i.test(url) ? "image/webp" : "image/jpeg";
      return route.fulfill({ contentType: type, body: data });
    }
    return route.abort(); // nothing else leaves this browser
  });
  const page = await context.newPage();
  page.setDefaultTimeout(30 * 60 * 1000);

  await page.goto(ORIGIN + "/blank");
  await page.evaluate((items) => new Promise((resolve, reject) => {
    const open = indexedDB.open("shtiley-demo-products-db", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("products");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("products", "readwrite");
      tx.objectStore("products").put(items, "all");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
  }), products);

  log("building the pages…");
  await page.goto(ORIGIN + "/", { waitUntil: "load" });
  await sleep(4000);
  await page.evaluate(() => document.querySelector('.nav-tab[data-view="catalog"]').click());
  await sleep(2000);
  const cards = await page.evaluate(() => document.querySelectorAll(".cat-card").length);
  if (cards !== products.length) throw new Error(`the catalogue shows ${cards} of ${products.length} products`);

  log("loading pictures…");
  // The system's own print button: loads and decodes every picture, then calls print.
  await page.evaluate(() => { window.print = () => { window.__ready = true; }; document.getElementById("catalog-print-btn").click(); });
  await page.waitForFunction(() => window.__ready === true, null, { polling: 2000 });
  await sleep(3000);
  const state = await page.evaluate(() => {
    const imgs = [...document.querySelectorAll(".cat-img img")];
    const loose = [...document.querySelectorAll(".cat-card-top")].length;
    const none = [...document.querySelectorAll(".cat-head-main")].filter((e) => e.textContent === "ללא נושא")
      .reduce((n, e) => n + e.closest(".cat-sheet").querySelectorAll(".cat-card").length, 0);
    return { pages: document.querySelectorAll(".cat-sheet").length, pictures: imgs.length,
      broken: imgs.filter((i) => !(i.complete && i.naturalWidth)).length, noTopic: none, cards: loose };
  });
  log(JSON.stringify(state), "picture requests that failed:", failed.size);
  if (state.broken > state.pictures * 0.02) throw new Error(`${state.broken} of ${state.pictures} pictures did not load, not publishing`);

  log("printing to PDF…");
  const pdf = path.join(OUT, FILE);
  await page.pdf({ path: pdf, preferCSSPageSize: true, printBackground: true, timeout: 0 });
  await browser.close();

  const data = await fs.readFile(pdf);
  const meta = {
    updatedAt: new Date().toISOString(), products: products.length, pages: state.pages,
    sizeBytes: data.length, sha256: crypto.createHash("sha256").update(data).digest("hex"), file: FILE,
  };
  await fs.writeFile(path.join(OUT, "catalog.json"), JSON.stringify(meta, null, 2));
  const guide = await fs.readFile("docs/index.html", "utf8");
  await fs.writeFile(path.join(OUT, "index.html"), guide.replaceAll("__BASE__", PUBLIC_BASE));
  log("done:", meta.pages, "pages,", (data.length / 1048576).toFixed(1), "MB");
}

main().catch((e) => { console.error(e); process.exit(1); });
