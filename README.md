# ClaimBasis — Zero-Upload Amazon FBA Reimbursement, IDR Cost-Basis & Cubiscan Auditor

100% browser-local static web app for Amazon FBA sellers to audit Seller Central CSV/TSV reports with **zero upload, zero SP-API bots, and 0% commission** (built as a privacy-first alternative to 25% commission agencies).

## Core Capabilities

- **Smart Multi-Report Dropzone**: Auto-detects `Inventory Ledger Detailed (V2)`, `FBA Reimbursements (V2)`, `FBA Customer Returns`, `FBA Fee Preview`, `SKU COGS/Specs CSV`, and local factory invoice `.txt`/`.pdf` files.
- **4 Deterministic Audit Modules (Exact Penny Reconciliation)**:
  1. **FC Lost & Warehouse Damaged (`60-day` window)** — FIFO netting of Found (`Code F`) and prior warehouse reimbursements (excluding `Inbound` payouts and harmless `H/K/P` transfers).
  2. **IDR Manufacturing Cost-Basis Underpayment (`60-day` dispute window + 12-month uplift)** — Compares Amazon payouts vs. verified factory COGS, parses commercial invoices locally (stripping freight/duty/prep), and exports `IDR Upload CSV`.
  3. **Customer Returns Never Returned / Carrier-Damaged (`45–105 day` window)** — Deduplicates by Order ID and parks `<45d` refunds safely in a Waitlist.
  4. **Cubiscan Dimension & 2026–2027 Size-Tier Audit (`90-day` lookback)** — Auto-counts 90-day shipped units from Inventory Ledger, models 2026 US FBA fee tiers & `139` DIM divisor, and flags Jan 15, 2027 Flat Product / Overhang Handling Fee risks.
- **Compliant `1-Ticket-1-MSKU` Case Queue**: Generates Seller Central case drafts strictly grouped by one MSKU per ticket with filing progress tracker, ID masking, and CSV/TXT exports.
- **SEO Landing Pages**:
  - `index.html` — Interactive Local FBA Auditor (`?demo=sample&tab=idr|cubiscan|tickets`)
  - `idr-cost-audit.html` — Post-March 2025 IDR Manufacturing Cost Audit Guide
  - `cubiscan-audit.html` — Cubiscan Dimension Drift & 2027 Flat Product Fee Checker
  - `fba-reimbursement-checklist.html` — Interactive 2026 FBA Reimbursement Windows SOP

## Local Setup & Regression Tests

```bash
git clone https://github.com/AndrewLL25/claimbasis.git
cd claimbasis
node test-engine.js
```

Open `index.html` locally (or serve via `npx serve .` / `npx wrangler dev`).

## Deploy to Cloudflare Workers (Static Assets)

1. In Cloudflare Dashboard → **Workers & Pages** → **Create** → **Import a repository** → select `AndrewLL25/claimbasis`.
2. Deploy command: `npx wrangler deploy` (uses `wrangler.jsonc` + `.assetsignore` automatically).
3. Every push to `main` auto-deploys to `https://claimbasis.llandrew0925.workers.dev/`.
