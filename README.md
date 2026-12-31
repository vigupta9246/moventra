# Moventra ERP — Universal Movement, Inventory & Business OS (₹0 Edition)

A **zero-budget, zero-external-API, offline-first** Progressive Web App (PWA) combining an end-to-end **Movement & Inventory OS** with a connected **Business ERP Suite**:

### Core Inventory & Gate Pass OS
- **Inward (GRN)** • **Outward (NRGP / Dispatch)** • **Transfers (A → B)** • **Returnable Gate Pass (RGP)** • **Partial/Full Returns + QC Grading (A/B/C)** • **Adjustments**
- **Digital Custody Passport** for every SKU/asset
- **100% Local ISO/IEC 18004 QR Code Generator** + printable Gate Pass / Challan PDF & QR Label Sheets

### Connected ERP Suite (v3)
- **Orders (PO & SO):** Purchase Orders & Sales Orders with **1-click Receive GRN**, **1-click Dispatch**, and **Convert to Tax Invoice / Bill**
- **Billing & GST Invoices:** Sales Invoices & Vendor Bills with **CGST+SGST / IGST / Flat Tax / 0%**, printable PDF invoice, overpayment guard, and payment tracking (`UNPAID / PARTIAL / OVERDUE / PAID`)
- **Accounts, Party Khata & P&L:** Profit & Loss snapshot, **6-Month Revenue vs Outflow SVG Chart**, Customer AR & Supplier AP Khata ledger, Payments register, and Operating Expenses tracker
- **Manufacturing & BOM:** Bill of Materials (assembly recipes), live raw-material availability/shortage checks, and **1-click Production Work Orders** linked atomically to the SHA-256 ledger

### Zero-Cost Security Architecture
- **0 External APIs, 0 API keys, ₹0/month**
- Strict CSP (`default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'`) + **zero `innerHTML`, `eval`, or inline styles**
- **SHA-256 Tamper-Evident Append-Only Ledger** + **AES-256-GCM Encrypted Backups (`.mvault`)** covering all 12 stores + optional **PBKDF2 App Lock**
- **Formula-Injection Hardened CSV Exports** for Ledger, Invoices, and Expenses
- **Live Website:** https://vigupta9246.github.io/moventra/

## Run Locally & Test
```bash
node server.js          # http://localhost:8080
node tests/verify.mjs   # 60/60 automated ERP, crypto, QR & security checks
```
