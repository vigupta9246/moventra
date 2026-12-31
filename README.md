# Moventra — Universal Movement & Inventory OS (₹0 Edition)

A **zero-budget, zero-external-API, offline-first** Progressive Web App (PWA) for end-to-end inventory tracking:
- **Inward (GRN)** • **Outward (NRGP / Dispatch)** • **Transfers (A → B)** • **Returnable Gate Pass (RGP)** • **Partial/Full Returns + QC Grading (A/B/C)** • **Adjustments**
- **Digital Custody Passport** for every SKU/asset
- **100% Local ISO/IEC 18004 QR Code Generator** + printable Gate Pass / Challan PDF & QR Label Sheets
- **SHA-256 Tamper-Evident Ledger** + **AES-256-GCM Encrypted Backups (`.mvault`)** + optional **PBKDF2 App Lock**
- **Industry Mode Adapter** (`Warehouse`, `Factory`, `Retail`, `Service / Events`, `Furniture / Repair Workshop`)

## Run Locally (₹0)
```bash
node server.js
# Open http://localhost:8080
```

## Run Automated Security & Logic Tests
```bash
node tests/verify.mjs
```

## Free Global Hosting (₹0/month, HTTPS included)
Because Moventra is 100% static (zero backend or paid APIs required), you can host it free forever on:
- **GitHub Pages** (push this folder to a new repo → Settings → Pages → Deploy from `main`)
- **Cloudflare Pages** (connect repo → Framework preset: None → Output dir: `.`)

Once hosted over HTTPS, open on Android/iOS and tap **"Add to Home Screen"** to install Moventra like a native offline app!
