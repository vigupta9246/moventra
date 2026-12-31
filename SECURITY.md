# Moventra Security Model & Zero-Leak Guarantee

1. **Zero External APIs & Zero Secrets**
   - No API keys, OAuth tokens, cloud credentials, or third-party endpoints exist anywhere in the codebase.
   - `tests/verify.mjs` enforces zero `http://` / `https://` URLs (except the XML namespace `http://www.w3.org/2000/svg`).

2. **Strict Browser Hardening**
   - Strict `Content-Security-Policy`: `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'`.
   - Zero `innerHTML`, `outerHTML`, `eval`, or `new Function`. Every dynamic string is rendered via `textContent`.
   - HTTP server (`server.js`) adds `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`, and strict `Permissions-Policy`.

3. **Tamper-Evident Append-Only Ledger**
   - Every movement (`INWARD`, `OUTWARD`, `TRANSFER`, `RGP_OUT`, `RETURN_IN`, `ADJUSTMENT`) is chained via **SHA-256**: `hash = SHA-256(canonicalPayload + prevHash)`.
   - Silent modification or deletion of any past entry breaks the hash chain and triggers an immediate integrity alert.

4. **Encrypted Disaster Recovery (`.mvault`)**
   - Full snapshots are encrypted client-side with **AES-256-GCM** + **PBKDF2-SHA256 (250,000 iterations)** and a SHA-256 checksum.
   - On restore, the passphrase is verified, checksum checked, **and** the entire SHA-256 movement chain is validated before touching IndexedDB.

5. **Device App Lock**
   - Optional PIN/Passphrase is stored only as a salted **PBKDF2-SHA256 (250,000 iterations)** digest with constant-time comparison.

6. **Spreadsheet Safety**
   - CSV export prefixes formula-trigger characters (`=`, `+`, `-`, `@`, tab, CR) with `'` to prevent Excel formula injection.
