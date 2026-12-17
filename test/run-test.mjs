// Runs the nightly update against fake Icecat files in a temporary copy, and checks the result.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { execFileSync } from 'node:child_process'; import assert from 'node:assert';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fixpass-catalog-'));
for (const d of ['docs', 'data', 'scripts', 'node_modules']) fs.cpSync(path.join(root, d), path.join(tmp, d), { recursive: true });
fs.rmSync(path.join(tmp, 'docs', 'products'), { recursive: true, force: true });
const run = () => execFileSync('node', [path.join(tmp, 'scripts', 'update.mjs')], { env: { ...process.env, FIXTURES: path.join(root, 'test', 'fixtures') }, encoding: 'utf8' });
console.log(run());
const read = p => JSON.parse(fs.readFileSync(path.join(tmp, 'docs', p), 'utf8'));
const tv = read('products/gtin/880.json')['8806095467382'];
assert.equal(tv.brand, 'Samsung'); assert.equal(tv.category, 'Television'); assert.equal(tv.warrantyMonths, 24);
assert.equal(tv.manuals.length, 1, 'only https manuals');
assert.ok(/טלוויזיה/.test(tv.nameHe), 'Hebrew name saved'); assert.equal(tv.warrantyTextHe, 'אחריות לשנתיים');
assert.equal(read('products/gtin/880.json')['8806091234567'].nameHe, '', 'no Hebrew name when Icecat has none');
assert.ok(/בוש/.test(read('products/model/bosch.json').WGG24400IL.nameHe), 'Hebrew name from my-products'); assert.equal(read('products/model/samsung.json').QE65S90DAEXXN.name, tv.name);
assert.equal(read('products/gtin/880.json')['8806091234567'].category, 'Washing machine');
assert.ok(!read('products/gtin/880.json')['8806094000001'], 'chargers are skipped');
assert.ok(!fs.existsSync(path.join(tmp, 'docs/products/gtin/123.json')), 'unknown brands are skipped');
assert.equal(read('products/model/bosch.json').WGG24400IL.parts[1].months, 120, 'your own products are added');
// remove an entry from my-products.json -> it disappears next night
const mine = JSON.parse(fs.readFileSync(path.join(tmp, 'data/my-products.json'), 'utf8')); mine.products = mine.products.filter(p => p.brand !== 'Bosch');
fs.writeFileSync(path.join(tmp, 'data/my-products.json'), JSON.stringify(mine)); run();
assert.ok(!fs.existsSync(path.join(tmp, 'docs/products/model/bosch.json')) || !read('products/model/bosch.json').WGG24400IL, 'deleted entries are removed');
assert.ok(read('meta.json').products >= 3);
console.log('All catalog tests passed.'); fs.rmSync(tmp, { recursive: true, force: true });
