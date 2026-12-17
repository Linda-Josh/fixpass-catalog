# FixPass catalog – the online product database on GitHub

**עברית:** [README.he.md](README.he.md)

This repository is FixPass's online database. Every night a robot (GitHub Actions) collects the newest products and publishes them with GitHub Pages. The FixPass app on iPhone and Android looks products up here when someone scans a barcode or types a brand and model.

It is **free**: GitHub Actions and GitHub Pages cost nothing for a public repository. The data in it is public product information. Users' own products, documents and claims never come here: they stay on their phones.

## What's inside

| File / folder | What it is |
|---|---|
| `docs/catalog.json` | The brand list: names, other spellings, what they sell, support contacts, typical warranty periods |
| `docs/products/` | The product catalog, written by the robot. Don't edit these files by hand |
| `docs/meta.json` | Date of the last update and how many products there are |
| `docs/index.html` | Your privacy policy page (also the app's support page) |
| `docs/app/` | FixPass as a home-screen app for iPhone and Android: open https://linda-josh.github.io/fixpass-catalog/app/ in Safari → Share → Add to Home Screen |
| `data/my-products.json` | **Your own products and corrections.** Anything here wins over the automatic data |
| `scripts/update.mjs` | The robot |
| `.github/workflows/nightly.yml` | Tells GitHub to run the robot every night at about 02:00 Israel time |
| `test/` | A test with sample data: `npm test` |

## Where the products come from

1. **Open Icecat** (free): every night the robot reads Icecat's list of products added or updated the day before. It keeps those from brands in your brand list and in product types FixPass knows. For each one it saves the barcode(s), model code, name (also in Hebrew when Icecat has it), product type, manual links and the manufacturer's warranty text. Accessories and spare parts are skipped. It takes up to 400 products a night.
2. **You**: products you add to `data/my-products.json`, for example cars, Israeli importers' models, or corrections to warranty periods. Delete an entry and it disappears from the catalog the next night.

Users' own products are not sent anywhere. GitHub only publishes files and can't receive data from the app.

---

## Status

| Step | |
|---|---|
| Repository created (public) | ✅ |
| Files uploaded | ✅ |
| GitHub Pages on, from `main` / `docs` – https://linda-josh.github.io/fixpass-catalog/ | ✅ |
| Robot allowed to save (Settings → Actions → Workflow permissions: read and write) | ✅ |
| First run of the robot | ✅ |
| App points to this catalog | ✅ |
| **Open Icecat login** (see below) | ⬜ |
| **Your name and email in the privacy page** (`docs/index.html`, both languages) | ⬜ |

### Connect Open Icecat (free)
1. Register at https://icecat.biz for a free **Open Icecat** account and confirm your email.
2. In this repository: **Settings → Secrets and variables → Actions → New repository secret**:
   - Name `ICECAT_USER`, value: your Icecat user name
   - Name `ICECAT_PASS`, value: your Icecat password

   Secrets stay private even though the repository is public.
3. **Actions → Nightly catalog update → Run workflow** to fetch the first products now instead of waiting for the night.

## Everyday use

**Add a product or correct one** – edit `data/my-products.json` on GitHub (open it, click the ✏️ pencil, edit, **Commit changes**). Each entry:
```json
{
  "brand": "Hyundai",
  "model": "Tucson 1.6 T-GDI HEV",
  "name": "Hyundai Tucson Hybrid",
  "category": "Car",
  "barcodes": [],
  "parts": [
    { "part": "ptCarWhole", "months": 60 },
    { "part": "ptEvBattery", "months": 96 }
  ],
  "manuals": [ { "label": "User manual", "url": "https://www.hyundai.com" } ],
  "nameHe": "יונדאי טוסון היברידית",
  "warrantyText": "5 years or 100,000 km in Israel",
  "warrantyTextHe": "5 שנים או 100,000 ק״מ בישראל",
  "verified": true
}
```
- `category` must be one of FixPass's product types, written exactly as in `docs/catalog.json` → `templates` (for example `"Television"`, `"Washing machine"`, `"Car"`).
- `parts`: built-in part names (`ptWhole`, `ptMotor`, `ptCompressor`, `ptBattery`, `ptPanel`, `ptPowertrain` …) are translated into all four languages; plain text like `"Inverter board"` is shown as written.
- `nameHe` and `warrantyTextHe` (optional) are shown to people who use FixPass in Hebrew.
- `verified: true` means you checked the periods. The app then doesn't ask users to check them.
- Delete the two example entries once you add your own.

**Change brands, spellings or support contacts** – edit `docs/catalog.json` the same way and raise `"version"` by 1 (the app picks up the new list within a day). Country contacts: add `"contacts": { "IL": { "phone": "…", "email": "…" } }` to a brand.

**See what happened last night** – open the **Actions** tab, or `docs/meta.json`.

**Run it now instead of waiting** – **Actions → Nightly catalog update → Run workflow**.

Paste JSON into https://jsonlint.com before saving if you're unsure about commas and quotes. If a file is broken, the robot stops without changing anything and the Actions tab shows a red ✗ with the reason.

## Good to know
- GitHub starts scheduled runs at roughly the set time; delays of a few minutes to an hour are normal.
- GitHub switches off scheduled runs in a repository with no activity for 60 days. The robot saves `docs/meta.json` every night, so this repository never goes quiet.
- Open Icecat covers brands that share their data with it for free (strong in TVs, phones, computers, cameras and many home appliances). Cars and some brands come only from `data/my-products.json`.
- Manufacturers' warranty text is usually the international one. Importers in Israel often give different periods, so check popular products and add corrections to `data/my-products.json`.
