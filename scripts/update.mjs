// FixPass nightly catalog update.
// Runs every night on GitHub Actions (see .github/workflows/nightly.yml), or by hand with `npm run update`.
//
// 1. Reads the brand list (docs/catalog.json).
// 2. If Icecat login details are set (English and Hebrew product names) (secrets ICECAT_USER / ICECAT_PASS), downloads yesterday's new and
//    updated products from Open Icecat for those brands, in the product types FixPass knows.
// 3. Adds your own products and corrections from data/my-products.json (these always win).
// 4. Publishes the result as small files the app looks up:
//      docs/products/gtin/<first 3 digits of barcode>.json   { "<barcode>": product }
//      docs/products/model/<brand>.json                       { "<MODEL CODE>": product }
//    and docs/meta.json with the date and counts.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { Readable } from 'node:stream';
import sax from 'sax';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DOCS = path.join(ROOT, 'docs');
const DATA = path.join(ROOT, 'data');
const ICECAT_USER = process.env.ICECAT_USER || '';
const ICECAT_PASS = process.env.ICECAT_PASS || '';
const ICECAT_MAX = Math.max(0, parseInt(process.env.ICECAT_MAX || '400', 10));
const FIXTURES = process.env.FIXTURES || ''; // test only: read Icecat files from this folder
const today = new Date().toISOString().slice(0, 10);
const log = (...a) => console.log('[catalog]', ...a);

// ---------- names and keys (same rules as the app) ----------
const slug = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
const modelKey = s => String(s || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Z0-9]/g, '');
const cleanGtin = s => String(s || '').replace(/\D/g, '');
const gtinOk = g => g.length >= 8 && g.length <= 14;
const prefix = g => g.padStart(13, '0').slice(0, 3);

// ---------- Icecat category name -> FixPass product type ----------
const CATEGORY_RULES = [
  [/washer[- ]?dryer|washing machine|washer\b|laundry washer/i, 'Washing machine'],
  [/tumble dryer|clothes dryer|dryer/i, 'Dryer'],
  [/dishwasher/i, 'Dishwasher'],
  [/fridge-freezer|fridge|refrigerator|cooler/i, 'Refrigerator'],
  [/freezer/i, 'Freezer'],
  [/microwave/i, 'Microwave'],
  [/oven|cooker|hob|cooktop|range\b/i, 'Oven / cooktop'],
  [/air condition|air conditioner|heat pump/i, 'Air conditioner'],
  [/vacuum|robot cleaner|steam cleaner/i, 'Vacuum cleaner'],
  [/coffee|espresso/i, 'Coffee machine'],
  [/kettle|toaster|blender|mixer|food processor|air fryer|juicer|grill|multicooker|deep fryer/i, 'Small kitchen appliance'],
  [/water heater|boiler/i, 'Water heater / boiler'],
  [/\btvs?\b|televisions?|tv sets?|smart tv/i, 'Television'],
  [/smartphone|mobile phone|cell phone/i, 'Smartphone'],
  [/notebook|laptop|desktop|all-in-one pc|\bpc\b|workstation|chromebook/i, 'Laptop / computer'],
  [/tablet/i, 'Tablet'],
  [/headphone|headset|earphone|earbud|speaker|soundbar|audio/i, 'Headphones / audio'],
  [/camera|camcorder|lens/i, 'Camera'],
  [/game console|gaming console/i, 'Game console'],
  [/smartwatch|smart watch|activity tracker|wearable/i, 'Smartwatch'],
  [/printer|multifunctional|scanner/i, 'Printer'],
  [/drill|screwdriver|saw\b|angle grinder|sander|power tool|impact driver|rotary hammer/i, 'Power tool'],
  [/lawn|mower|trimmer|hedge|chainsaw|leaf blower|pressure washer/i, 'Garden equipment'],
  [/e-bike|electric bicycle|bicycle|e-scooter|electric scooter/i, 'Electric bike / bicycle']
];
// accessories and supplies are not warranty-worthy products for FixPass
const SKIP = /mount|stand\b|bracket|cable|adapter|charger|case\b|cases\b|cover|accessor|remote control|spare|replacement part|ink\b|toner|cartridge|filter|bag\b|bags\b|strap|screen protector|stylus|mouse pad|consumable|detergent|descal/i;
const categoryOf = name => { if (!name || SKIP.test(name)) return null; for (const [re, cat] of CATEGORY_RULES) if (re.test(name)) return cat; return null; };

// "2 year(s) warranty", "24 months", "3 Jahre" -> months
function warrantyMonths(text) {
  const t = String(text || '').toLowerCase();
  let m = t.match(/(\d{1,2})\s*(?:-|\s)?\s*(?:years?|yrs?|jahre?|ans?|anni|años)/);
  if (m) return +m[1] * 12;
  m = t.match(/(\d{1,3})\s*(?:-|\s)?\s*(?:months?|mo\b|monate?|mois|mesi|meses)/);
  if (m) return +m[1];
  return null;
}

// ---------- brand list ----------
const catalog = JSON.parse(fs.readFileSync(path.join(DOCS, 'catalog.json'), 'utf8'));
const brandByKey = new Map(); // slug(name or alias) -> canonical brand name
for (const b of catalog.brands || []) {
  brandByKey.set(slug(b.name), b.name);
  for (const a of b.aliases || []) if (slug(a)) brandByKey.set(slug(a), b.name);
}
const canonicalBrand = name => brandByKey.get(slug(name)) || String(name || '').trim();

// ---------- product files (loaded on demand, written only when changed) ----------
const shards = new Map(); // file path -> { data, dirty }
function shard(kind, key) {
  const file = path.join(DOCS, 'products', kind, key + '.json');
  if (!shards.has(file)) {
    let data = {};
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* new file */ }
    shards.set(file, { data, dirty: false });
  }
  return shards.get(file);
}

const MINE_FIELDS = ['name', 'category', 'parts', 'manuals', 'warrantyText', 'warrantyMonths', 'verified', 'image'];
function merge(old, rec) {
  if (!old) return rec;
  const out = { ...old };
  if (rec.source === 'mine') {
    for (const [k, v] of Object.entries(rec)) if (v !== undefined && v !== null && !(Array.isArray(v) && !v.length && k !== 'barcodes')) out[k] = v;
    out.barcodes = [...new Set([...(old.barcodes || []), ...(rec.barcodes || [])])];
    out.source = 'mine';
  } else if (old.source === 'mine') {
    // keep your corrections; only fill what is missing
    for (const k of Object.keys(rec)) if (out[k] === undefined || out[k] === null || (Array.isArray(out[k]) && !out[k].length)) out[k] = rec[k];
    out.barcodes = [...new Set([...(old.barcodes || []), ...(rec.barcodes || [])])];
    out.icecatId = rec.icecatId || old.icecatId;
  } else {
    Object.assign(out, rec);
    out.barcodes = [...new Set([...(old.barcodes || []), ...(rec.barcodes || [])])];
  }
  out.updated = today;
  return out;
}

function put(rec) {
  const ms = shard('model', rec.brandId);
  const merged = merge(ms.data[rec.modelKey], rec);
  ms.data[rec.modelKey] = merged; ms.dirty = true;
  for (const g of merged.barcodes || []) { const gs = shard('gtin', prefix(g)); gs.data[g] = merged; gs.dirty = true; }
  return merged;
}

function removeRecord(brandId, mk, onlySource) {
  const ms = shard('model', brandId);
  const rec = ms.data[mk];
  if (!rec || (onlySource && rec.source !== onlySource)) return false;
  delete ms.data[mk]; ms.dirty = true;
  for (const g of rec.barcodes || []) { const gs = shard('gtin', prefix(g)); if (gs.data[g] && modelKey(gs.data[g].model) === mk) { delete gs.data[g]; gs.dirty = true; } }
  return true;
}

// ---------- downloads ----------
const auth = 'Basic ' + Buffer.from(`${ICECAT_USER}:${ICECAT_PASS}`).toString('base64');
async function openStream(url, fixtureName) {
  if (FIXTURES) return fs.createReadStream(path.join(FIXTURES, fixtureName));
  const r = await fetch(url, { headers: { Authorization: auth, 'Accept-Encoding': 'gzip' } });
  if (!r.ok) throw new Error(`${url} -> HTTP ${r.status}`);
  return Readable.fromWeb(r.body);
}
async function getJson(url, fixtureName) {
  if (FIXTURES) { try { return JSON.parse(fs.readFileSync(path.join(FIXTURES, fixtureName), 'utf8')); } catch { return null; } }
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    if (r.ok) return r.json();
    if (r.status === 403 || r.status === 404 || r.status === 400) return null; // not in Open Icecat
    await new Promise(res => setTimeout(res, 2000 * (attempt + 1)));
  }
  return null;
}
// gzip XML -> calls onTag(name, attrs, parentName) for every opening tag
function parseGzXml(stream, onTag) {
  return new Promise((resolve, reject) => {
    const p = sax.createStream(true, { trim: true });
    const stack = [];
    p.on('opentag', n => { onTag(n.name, n.attributes, stack[stack.length - 1]); stack.push(n.name); });
    p.on('closetag', name => { stack.pop(); onTag('/' + name, {}, stack[stack.length - 1]); });
    p.on('error', reject);
    p.on('end', resolve);
    stream.on('error', reject);
    stream.pipe(zlib.createGunzip()).on('error', reject).pipe(p);
  });
}

// ---------- step 2: Open Icecat ----------
const stats = { icecatChecked: 0, icecatAdded: 0, icecatRemoved: 0, icecatSkipped: 0, mine: 0, mineRemoved: 0 };

async function runIcecat() {
  if (!ICECAT_USER && !FIXTURES) { log('No Icecat login set: skipping Open Icecat. Add the ICECAT_USER and ICECAT_PASS secrets to turn it on.'); return; }

  // a) which Icecat supplier IDs are FixPass brands
  const suppliers = new Map(); // Supplier ID -> FixPass brand name
  await parseGzXml(await openStream('https://data.icecat.biz/export/freexml/refs/SuppliersList.xml.gz', 'SuppliersList.xml.gz'), (tag, a) => {
    if (tag === 'Supplier' && a.ID && a.Name) { const b = brandByKey.get(slug(a.Name)); if (b) suppliers.set(String(a.ID), b); }
  });
  log(`Icecat brands matched: ${suppliers.size}`);

  // b) yesterday's new / updated / removed products for those brands
  const candidates = [], removed = [];
  let cur = null;
  await parseGzXml(await openStream('https://data.icecat.biz/export/freexml/EN/daily.index.xml.gz', 'daily.index.xml.gz'), (tag, a) => {
    if (tag === 'file') {
      const brand = suppliers.get(String(a.Supplier_id));
      cur = brand ? { id: String(a.Product_ID), brand, prodId: a.Prod_ID || '', quality: a.Quality || '', onMarket: a.On_Market === '1', eans: [] } : null;
    } else if (tag === 'EAN_UPC' && cur && a.Value) cur.eans.push(cleanGtin(a.Value));
    else if (tag === '/file' && cur) {
      if (cur.quality === 'REMOVED') removed.push(cur);
      else if (cur.eans.some(gtinOk)) candidates.push(cur);
      cur = null;
    }
  });
  candidates.sort((x, y) => Number(y.onMarket) - Number(x.onMarket));
  const todo = candidates.slice(0, ICECAT_MAX);
  log(`Icecat daily index: ${candidates.length} products for FixPass brands, processing ${todo.length}; ${removed.length} removed`);

  for (const r of removed) if (removeRecord(slug(r.brand), modelKey(r.prodId), 'icecat')) stats.icecatRemoved++;

  // c) fetch each product sheet (4 at a time)
  let i = 0;
  async function worker() {
    while (i < todo.length) {
      const c = todo[i++];
      stats.icecatChecked++;
      const url = `https://live.icecat.biz/api?lang=EN&shopname=${encodeURIComponent(ICECAT_USER)}&icecat_id=${c.id}&content=essentialinfo,generalinfo,multimedia,image`;
      const j = await getJson(url, `json/${c.id}.json`);
      const g = j && j.data && j.data.GeneralInfo;
      if (!g) { stats.icecatSkipped++; continue; }
      const category = categoryOf(g.Category && g.Category.Name && g.Category.Name.Value);
      const model = g.BrandPartCode || c.prodId;
      if (!category || !model) { stats.icecatSkipped++; continue; }
      const barcodes = [...new Set([...(Array.isArray(g.GTIN) ? g.GTIN : []), ...c.eans].map(cleanGtin).filter(gtinOk))];
      const manuals = (j.data.Multimedia || [])
        .filter(m => m && /^https:\/\//i.test(m.URL || '') && /manual|leaflet|fiche|guide|warranty/i.test(m.Type || ''))
        .slice(0, 4)
        .map(m => ({ label: /manual|guide/i.test(m.Type) ? 'User manual' : /warranty/i.test(m.Type) ? 'Warranty terms' : 'Other', url: m.URL }));
      const wText = (g.Description && g.Description.WarrantyInfo) || '';
      // Hebrew name and warranty text, when Icecat has them
      const he = await getJson(url.replace('lang=EN', 'lang=HE'), `json/${c.id}.he.json`);
      const gh = he && he.data && he.data.GeneralInfo;
      const hasHe = v => /[\u0590-\u05FF]/.test(String(v || ''));
      const nameHe = gh && hasHe(gh.Title || gh.ProductName) ? (gh.Title || gh.ProductName) : '';
      const wTextHe = gh && gh.Description && hasHe(gh.Description.WarrantyInfo) ? gh.Description.WarrantyInfo : '';
      put({
        id: 'ic_' + c.id, source: 'icecat', icecatId: c.id,
        brand: c.brand, brandId: slug(c.brand),
        model, modelKey: modelKey(model),
        name: g.Title || g.ProductName || `${c.brand} ${model}`,
        category, barcodes, parts: null, manuals,
        warrantyText: String(wText).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300),
        warrantyMonths: warrantyMonths(wText),
        nameHe: String(nameHe).slice(0, 200),
        warrantyTextHe: String(wTextHe).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300),
        image: (j.data.Image && (j.data.Image.Pic500x500 || j.data.Image.LowPic)) || '',
        verified: false
      });
      stats.icecatAdded++;
      if (!FIXTURES) await new Promise(res => setTimeout(res, 150)); // be polite to Icecat
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
}

// ---------- step 3: your own products ----------
function runMine() {
  const file = path.join(DATA, 'my-products.json');
  const stateFile = path.join(DATA, 'state.json');
  let state = {};
  try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { /* first run */ }
  const list = JSON.parse(fs.readFileSync(file, 'utf8')).products || [];
  const keys = [];
  for (const p of list) {
    if (!p || !p.brand || !(p.model || (p.barcodes || []).length)) { log('Skipped an entry in my-products.json: it needs brand and model or barcode', JSON.stringify(p).slice(0, 80)); continue; }
    const brand = canonicalBrand(p.brand);
    const model = p.model || p.barcodes[0];
    const rec = {
      id: 'my_' + slug(brand) + '_' + modelKey(model), source: 'mine',
      brand, brandId: slug(brand), model, modelKey: modelKey(model),
      name: p.name || `${brand} ${model}`, nameHe: p.nameHe || '', category: p.category || null,
      barcodes: (p.barcodes || []).map(cleanGtin).filter(gtinOk),
      parts: Array.isArray(p.parts) && p.parts.length ? p.parts.filter(x => x && x.part && x.months >= 0).map(x => ({ part: String(x.part), months: +x.months })) : null,
      manuals: (p.manuals || []).filter(m => m && /^https:\/\//i.test(m.url || '')).map(m => ({ label: m.label || 'User manual', url: m.url })),
      warrantyText: p.warrantyText || '', warrantyTextHe: p.warrantyTextHe || '', warrantyMonths: p.warrantyMonths || null,
      verified: p.verified !== false
    };
    put(rec); keys.push([rec.brandId, rec.modelKey]); stats.mine++;
  }
  // entries you deleted from my-products.json are removed from the catalog too
  const now = new Set(keys.map(k => k.join('|')));
  for (const k of state.mineKeys || []) if (!now.has(k.join('|')) && removeRecord(k[0], k[1], 'mine')) stats.mineRemoved++;
  fs.writeFileSync(stateFile, JSON.stringify({ mineKeys: keys }, null, 1) + '\n');
}

// ---------- step 4: write ----------
function writeAll() {
  let written = 0;
  for (const [file, s] of shards) {
    if (!s.dirty) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const sorted = Object.fromEntries(Object.entries(s.data).sort(([a], [b]) => a.localeCompare(b)));
    if (Object.keys(sorted).length) fs.writeFileSync(file, JSON.stringify(sorted) + '\n'); else fs.rmSync(file, { force: true });
    written++;
  }
  let products = 0;
  const mdir = path.join(DOCS, 'products', 'model');
  for (const f of fs.existsSync(mdir) ? fs.readdirSync(mdir) : []) if (f.endsWith('.json')) products += Object.keys(JSON.parse(fs.readFileSync(path.join(mdir, f), 'utf8'))).length;
  // written every night, so the repository never looks inactive to GitHub
  fs.writeFileSync(path.join(DOCS, 'meta.json'), JSON.stringify({ app: 'FixPass', updated: new Date().toISOString(), products, brands: (catalog.brands || []).length, lastRun: stats }, null, 1) + '\n');
  fs.writeFileSync(path.join(DOCS, '.nojekyll'), '');
  log(`Files changed: ${written}. Products in catalog: ${products}.`, JSON.stringify(stats));
}

try {
  try { await runIcecat(); } catch (e) { log('Open Icecat step failed, keeping yesterday\'s data:', e.message); }
  runMine();
  writeAll();
} catch (e) {
  console.error('[catalog] Update failed:', e);
  process.exit(1);
}
