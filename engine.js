/**
 * ClaimBasis — Privacy-First Amazon FBA Reimbursement, IDR Cost-Basis & Cubiscan Audit Engine
 * Runs 100% locally in the browser (zero upload, zero SP-API bots, zero commission).
 * Supports both Browser (window.ClaimBasisEngine) and Node.js (module.exports).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ClaimBasisEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DEFAULT_CONFIG = {
    asOfDate: null, // null -> today (YYYY-MM-DD); set explicitly for deterministic audits/demos
    fcLostDamagedMaxDays: 60, // Amazon US Oct 2024 policy (GGEV4254LJJ9BAEG): 60 days from report date
    customerReturnMinDays: 60, // Amazon US G9N934L7Y4SFWPJ4: wait 60 days after refund/replacement (CA/UK/AU: 45)
    customerReturnMaxDays: 120, // Amazon US G9N934L7Y4SFWPJ4: closes at day 120 (CA/UK/AU: 105)
    idrDisputeMaxDays: 60, // 60 days from reimbursement approval-date to dispute valuation (G200213130)
    cubiscanLookbackDays: 90, // 90-day FBA fee overcharge lookback
    urgentThresholdDays: 14, // Expiring within <=14 days flagged URGENT
    defaultCogsRatio: 0.28, // Fallback est. manufacturing cost ratio when SKU COGS not entered
    idrMinGapUsd: 0.50, // Ignore rounding noise under $0.50/unit
    idrMinGapPct: 0.08, // Flag when verified COGS exceeds Amazon payout by >= 8%
    cubiscanDimToleranceIn: 0.25, // Flag Cubiscan drift > 0.25 in
    cubiscanWeightToleranceLb: 0.15, // Flag weight drift > 0.15 lb
    cubiscanMinFeeDeltaUsd: 0.15, // Flag fee overcharge >= $0.15/unit
    agencyCommissionPct: 25, // Benchmark vs. GETIDA / Seller Investigators 25% commission
  };

  function round2(n) {
    return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
  }

  // ---- 1. Universal RFC-4180 CSV & TSV Parser (handles BOM, quotes, Seller Central TSV) ----
  function detectDelimiter(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0).slice(0, 5);
    let tabCount = 0;
    let commaCount = 0;
    for (const line of lines) {
      let inQ = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') inQ = !inQ;
        else if (!inQ) {
          if (ch === '\t') tabCount++;
          else if (ch === ',') commaCount++;
        }
      }
    }
    return tabCount > commaCount ? '\t' : ',';
  }

  function parseDelimited(text) {
    if (!text) return { headers: [], rows: [], delimiter: ',' };
    const clean = String(text).replace(/^\uFEFF/, '');
    const delimiter = detectDelimiter(clean);
    const rawRows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      const next = clean[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          field += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else {
        if (ch === '"' && field === '') {
          inQuotes = true;
        } else if (ch === delimiter) {
          row.push(field.trim());
          field = '';
        } else if (ch === '\r' && next === '\n') {
          row.push(field.trim());
          if (row.some((v) => v !== '')) rawRows.push(row);
          row = [];
          field = '';
          i++;
        } else if (ch === '\n' || ch === '\r') {
          row.push(field.trim());
          if (row.some((v) => v !== '')) rawRows.push(row);
          row = [];
          field = '';
        } else {
          field += ch;
        }
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field.trim());
      if (row.some((v) => v !== '')) rawRows.push(row);
    }

    if (rawRows.length < 2) {
      return { headers: rawRows[0] || [], rows: [], delimiter };
    }

    // Skip optional 1-3 Seller Central metadata preamble lines (rows with <=2 non-empty cells before wide header)
    let headerIdx = 0;
    for (let i = 0; i < Math.min(5, rawRows.length - 1); i++) {
      const nonEmpty = rawRows[i].filter((c) => c !== '').length;
      if (nonEmpty >= 3) {
        headerIdx = i;
        break;
      }
    }

    const headers = rawRows[headerIdx].map((h) => h.trim());
    const rows = rawRows.slice(headerIdx + 1).map((r, idx) => {
      const obj = { __rowNum: headerIdx + idx + 2 };
      headers.forEach((h, c) => {
        obj[h] = r[c] !== undefined ? r[c] : '';
      });
      return obj;
    });

    return { headers, rows, delimiter };
  }

  // ---- 2. Normalizers & Date Helpers ----
  function parseMoney(val) {
    if (typeof val === 'number') return isFinite(val) ? val : 0;
    if (val == null || val === '') return 0;
    let s = String(val).trim();
    if (s === '--' || s === 'N/A' || s === '-') return 0;
    const isParenNeg = /^\(.*\)$/.test(s);
    s = s.replace(/[$,€£¥\s()]/g, '');
    if (/^-?\d+,\d{2}$/.test(s)) s = s.replace(',', '.');
    else s = s.replace(/,/g, '');
    const n = parseFloat(s);
    if (!isFinite(n)) return 0;
    return isParenNeg ? -Math.abs(n) : n;
  }

  function parseNumber(val, fallback) {
    if (typeof val === 'number') return isFinite(val) ? val : (fallback || 0);
    if (val == null || val === '') return fallback || 0;
    const n = parseFloat(String(val).replace(/[^0-9.-]/g, ''));
    return isFinite(n) ? n : (fallback || 0);
  }

  function parseDateISO(val) {
    if (!val) return null;
    const s = String(val).trim();
    // YYYY-MM-DD or YYYY/MM/DD (with optional ISO timestamp)
    let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (m) {
      return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    }
    // MM/DD/YYYY (standard US Amazon Inventory Ledger CSV format)
    m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
    if (m) {
      const yr = m[3].length === 2 ? '20' + m[3] : m[3];
      const p1 = parseInt(m[1], 10);
      const p2 = parseInt(m[2], 10);
      // If first part > 12, interpret as DD/MM/YYYY; otherwise MM/DD/YYYY
      const month = p1 > 12 ? p2 : p1;
      const day = p1 > 12 ? p1 : p2;
      return `${yr}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
    const d = new Date(s);
    if (!isNaN(d.getTime())) {
      const yr = d.getUTCFullYear();
      const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
      const dy = String(d.getUTCDate()).padStart(2, '0');
      return `${yr}-${mo}-${dy}`;
    }
    return null;
  }

  function daysBetween(dateIsoA, dateIsoB) {
    if (!dateIsoA || !dateIsoB) return 0;
    const a = Date.parse(dateIsoA + 'T00:00:00Z');
    const b = Date.parse(dateIsoB + 'T00:00:00Z');
    if (isNaN(a) || isNaN(b)) return 0;
    return Math.floor((b - a) / 86400000);
  }

  function addDays(dateIso, days) {
    if (!dateIso) return '';
    const t = Date.parse(dateIso + 'T00:00:00Z');
    if (isNaN(t)) return '';
    const d = new Date(t + days * 86400000);
    return d.toISOString().slice(0, 10);
  }

  function normKey(s) {
    return String(s || '').trim().toUpperCase();
  }

  function pickField(row, candidates) {
    for (const key of candidates) {
      if (row[key] !== undefined && row[key] !== '') return row[key];
    }
    // Case-insensitive & normalized fallback
    const rowKeys = Object.keys(row);
    for (const cand of candidates) {
      const normCand = cand.toLowerCase().replace(/[^a-z0-9]/g, '');
      const match = rowKeys.find((k) => k.toLowerCase().replace(/[^a-z0-9]/g, '') === normCand);
      if (match && row[match] !== undefined && row[match] !== '') return row[match];
    }
    return '';
  }

  // ---- 3. Smart Seller Central Report Auto-Classifier ----
  function detectReportType(headers) {
    const lower = headers.map((h) => h.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim());
    const joined = ' ' + lower.join(' | ') + ' ';

    if (
      joined.includes('reimbursement id') ||
      (joined.includes('amount per unit') && (joined.includes('quantity reimbursed') || joined.includes('approval date')))
    ) {
      return { type: 'reimbursements', label: 'FBA Reimbursements Report (V2)' };
    }
    if (
      joined.includes('return date') ||
      joined.includes('detailed disposition') ||
      joined.includes('license plate number') ||
      (joined.includes('refund date') && joined.includes('order id')) ||
      (joined.includes('order id') && joined.includes('status') && (joined.includes('sku') || joined.includes('fnsku')))
    ) {
      return { type: 'customer_returns', label: 'FBA Customer Returns / Refunds Report' };
    }
    if (
      joined.includes('longest side') ||
      joined.includes('median side') ||
      joined.includes('shortest side') ||
      joined.includes('expected fulfillment fee') ||
      joined.includes('product size tier')
    ) {
      return { type: 'fee_preview', label: 'FBA Fee Preview Report (Cubiscan)' };
    }
    if (
      (joined.includes('event type') && (joined.includes('fnsku') || joined.includes('msku') || joined.includes('reference id'))) ||
      (joined.includes('fulfillment center') && joined.includes('disposition') && joined.includes('reason') && joined.includes('quantity'))
    ) {
      return { type: 'inventory_ledger', label: 'Inventory Ledger — Detailed View (V2)' };
    }
    if (
      joined.includes('manufacturing cost') ||
      joined.includes('sourcing cost') ||
      joined.includes('unit cost') ||
      joined.includes('cogs') ||
      joined.includes('spec longest') ||
      joined.includes('verified length')
    ) {
      return { type: 'sku_master', label: 'SKU Manufacturing Cost & Specs Sheet' };
    }
    return { type: 'unknown', label: 'Unrecognized CSV Format' };
  }

  // ---- 4. Inventory Ledger Adjustment Reason Code Classifier ----
  // Based on Amazon Seller Central Inventory Ledger Detailed View official codes
  const LEDGER_REASON_META = {
    M: { bucket: 'lost', label: 'Inventory misplaced (Code M)' },
    F: { bucket: 'found', label: 'Inventory found (Code F)' },
    E: { bucket: 'damaged', label: 'Damaged at Amazon FC (Code E)' },
    Q: { bucket: 'damaged', label: 'Warehouse / Misc damaged (Code Q)' },
    D: { bucket: 'disposed', label: 'Destroyed / Disposed (Code D)' },
    '6': { bucket: 'damaged', label: 'Damaged by carrier (Code 6)' },
    '7': { bucket: 'damaged', label: 'Damaged by distributor (Code 7)' },
    N: { bucket: 'transfer', label: 'Transfer from holding account (Code N)' },
    O: { bucket: 'transfer', label: 'Transfer to holding account (Code O)' },
    P: { bucket: 'transfer', label: 'Disposition change — added (Code P)' },
    K: { bucket: 'transfer', label: 'Defective disposition transfer (Code K)' },
    H: { bucket: 'transfer', label: 'Customer-damaged disposition transfer (Code H)' },
    U: { bucket: 'transfer', label: 'Distributor-damaged transfer (Code U)' },
    '3': { bucket: 'transfer', label: 'SKU redefinition add (Code 3)' },
    '4': { bucket: 'transfer', label: 'SKU redefinition remove (Code 4)' },
    '5': { bucket: 'ignore', label: 'Unrecoverable / Donation (Code 5)' },
  };

  function classifyLedgerReason(rawReason, eventType, disposition, qty) {
    const code = String(rawReason || '').trim().toUpperCase();
    const lower = String(rawReason || '').trim().toLowerCase();
    const evLower = String(eventType || '').trim().toLowerCase();
    const dispUpper = String(disposition || '').trim().toUpperCase();

    if (evLower.includes('shipment') || evLower === 'shipments') {
      return { bucket: 'shipment', label: 'Customer Shipment' };
    }
    if (evLower.includes('receipt')) {
      return { bucket: 'receipt', label: 'Inbound Receipt' };
    }
    if (evLower.includes('return')) {
      return { bucket: 'return', label: 'Customer Return Receipt' };
    }

    if (LEDGER_REASON_META[code]) {
      // Only treat D (Disposed) as claimable if disposition was SELLABLE and negative qty
      if (code === 'D' && dispUpper && dispUpper !== 'SELLABLE') {
        return { bucket: 'ignore', label: 'Disposed unsellable inventory (Code D)' };
      }
      return LEDGER_REASON_META[code];
    }

    // Online report text descriptions
    if (lower.includes('misplaced') || lower.includes('lost')) {
      return { bucket: 'lost', label: rawReason || 'Inventory misplaced' };
    }
    if (lower.includes('found')) {
      return { bucket: 'found', label: rawReason || 'Inventory found' };
    }
    if (lower.includes('damaged at amazon') || lower.includes('warehouse damaged') || lower.includes('fulfillment center')) {
      return { bucket: 'damaged', label: rawReason || 'Damaged at Amazon FC' };
    }
    if (lower.includes('destroyed') || lower.includes('disposed')) {
      if (dispUpper && dispUpper !== 'SELLABLE') {
        return { bucket: 'ignore', label: rawReason };
      }
      return { bucket: 'disposed', label: rawReason || 'Unauthorized disposal' };
    }
    if (lower.includes('transfer') || lower.includes('disposition') || lower.includes('redefinition')) {
      return { bucket: 'transfer', label: rawReason };
    }
    if (qty < 0 && evLower.includes('adjust') && !lower) {
      return { bucket: 'ignore', label: 'Unclassified adjustment' };
    }
    return { bucket: 'ignore', label: rawReason || eventType || 'Other' };
  }

  // ---- 5. 2026–2027 US Amazon FBA Size-Tier & Fulfillment Fee Engine ----
  function toInches(val, unit) {
    const n = parseNumber(val, 0);
    const u = String(unit || 'inches').toLowerCase();
    if (u.startsWith('cm') || u.includes('centi')) return n / 2.54;
    if (u.startsWith('mm') || u.includes('milli')) return n / 25.4;
    return n;
  }

  function toPounds(val, unit) {
    const n = parseNumber(val, 0);
    const u = String(unit || 'pounds').toLowerCase();
    if (u.startsWith('oz') || u.includes('ounce')) return n / 16;
    if (u === 'g' || u.includes('gram') && !u.includes('kilo')) return n / 453.592;
    if (u.startsWith('kg') || u.includes('kilo')) return n * 2.20462;
    return n;
  }

  /**
   * Classifies 2026 US Amazon FBA size tier & estimates non-peak FBA fulfillment fee per unit.
   * Incorporates Amazon 2026 price bands (<$10, $10-$50, >$50), 139 DIM divisor,
   * 2-inch minimum width/height for bulky DIM weight, and Jan 15, 2027 Flat/Overhang alert.
   */
  function evaluateFbaSizeTier(d1, d2, d3, weightLb, priceUsd) {
    const sides = [Math.max(0, Number(d1) || 0), Math.max(0, Number(d2) || 0), Math.max(0, Number(d3) || 0)].sort(
      (a, b) => b - a
    );
    const [L, W, H] = sides;
    const wt = Math.max(0, Number(weightLb) || 0);
    const price = Number(priceUsd) || 25;
    const girth = 2 * (W + H);
    const lengthPlusGirth = round2(L + girth);

    let tier = 'Extra-Large';
    let tierRank = 4;
    if (L <= 15 && W <= 12 && H <= 0.75 && wt <= 1.0) {
      tier = 'Small Standard';
      tierRank = 0;
    } else if (L <= 18 && W <= 14 && H <= 8 && wt <= 20) {
      tier = 'Large Standard';
      tierRank = 1;
    } else if (L <= 37 && W <= 28 && H <= 20 && lengthPlusGirth <= 130 && wt <= 50) {
      tier = 'Small Bulky';
      tierRank = 2;
    } else if (L <= 59 && W <= 33 && H <= 33 && lengthPlusGirth <= 130 && wt <= 50) {
      tier = 'Large Bulky';
      tierRank = 3;
    }

    // Dimensional weight rules (2026 US FBA)
    let dimWeightLb = 0;
    let shippingWeightLb = wt;
    if (tier === 'Small Standard' || (tier === 'Extra-Large' && wt > 150)) {
      dimWeightLb = round2((L * W * H) / 139);
      shippingWeightLb = wt;
    } else if (tier === 'Large Standard') {
      dimWeightLb = round2((L * W * H) / 139);
      shippingWeightLb = Math.max(wt, dimWeightLb);
    } else {
      // Small Bulky, Large Bulky, Extra-Large enforce 2" minimum on W and H
      dimWeightLb = round2((L * Math.max(W, 2) * Math.max(H, 2)) / 139);
      shippingWeightLb = Math.max(wt, dimWeightLb);
    }

    // 2026 Non-Peak US FBA Fee Schedule (accurate bands for <$10, $10-$50, >$50)
    const priceBandAdj = price < 10 ? -0.82 : price > 50 ? 0.26 : 0;
    let baseFee = 0;
    const shipOz = shippingWeightLb * 16;

    if (tier === 'Small Standard') {
      if (shipOz <= 2) baseFee = 3.15;
      else if (shipOz <= 4) baseFee = 3.25;
      else if (shipOz <= 6) baseFee = 3.34;
      else if (shipOz <= 8) baseFee = 3.42;
      else if (shipOz <= 10) baseFee = 3.51;
      else if (shipOz <= 12) baseFee = 3.60;
      else if (shipOz <= 14) baseFee = 3.69;
      else baseFee = 3.77;
      baseFee += price < 10 ? -0.77 : price > 50 ? 0.51 : 0;
    } else if (tier === 'Large Standard') {
      if (shipOz <= 4) baseFee = 3.73;
      else if (shipOz <= 8) baseFee = 3.95;
      else if (shipOz <= 12) baseFee = 4.20;
      else if (shipOz <= 16) baseFee = 4.55;
      else if (shippingWeightLb <= 1.25) baseFee = 4.99;
      else if (shippingWeightLb <= 1.5) baseFee = 5.37;
      else if (shippingWeightLb <= 1.75) baseFee = 5.52;
      else if (shippingWeightLb <= 2.0) baseFee = 5.77;
      else if (shippingWeightLb <= 2.25) baseFee = 5.87;
      else if (shippingWeightLb <= 2.5) baseFee = 6.05;
      else if (shippingWeightLb <= 2.75) baseFee = 6.21;
      else if (shippingWeightLb <= 3.0) baseFee = 6.62;
      else {
        const extraIntervals = Math.ceil((shippingWeightLb - 3.0) / 0.25);
        baseFee = 6.97 + extraIntervals * 0.08;
      }
      baseFee += priceBandAdj;
    } else if (tier === 'Small Bulky') {
      const lbCeil = Math.max(1, Math.ceil(shippingWeightLb));
      baseFee = 9.61 + Math.max(0, lbCeil - 1) * 0.38 + (price > 50 ? 0.26 : 0);
    } else if (tier === 'Large Bulky') {
      const lbCeil = Math.max(1, Math.ceil(shippingWeightLb));
      baseFee = 10.65 + Math.max(0, lbCeil - 1) * 0.42 + (price > 50 ? 0.26 : 0);
    } else {
      const lbCeil = Math.max(1, Math.ceil(shippingWeightLb));
      baseFee = 26.33 + Math.max(0, lbCeil - 1) * 0.45;
    }

    // 2027 Flat Product & Overhang Handling Fee check (Effective Jan 15, 2027)
    const flatProduct2027Risk = tierRank >= 2 && H < 4 && W >= 25;
    const overhang2027Risk = tierRank >= 2 && W > 43;

    return {
      longest: round2(L),
      median: round2(W),
      shortest: round2(H),
      lengthPlusGirth,
      unitWeightLb: round2(wt),
      dimWeightLb,
      shippingWeightLb: round2(shippingWeightLb),
      tier,
      tierRank,
      estimatedFee: round2(Math.max(0, baseFee)),
      flatProduct2027Risk,
      overhang2027Risk,
    };
  }

  // ---- 6. Local Supplier Invoice Text Parser (Zero-Upload COGS Extractor) ----
  /**
   * Parses plain text or extracted PDF text from a supplier commercial invoice.
   * Explicitly distinguishes Factory/FOB Manufacturing Cost from excluded freight/duty/prep lines
   * per Amazon's March 31, 2025 Manufacturing Cost policy.
   */
  function parseSupplierInvoiceText(text) {
    if (!text) return { items: [], excludedLines: [], invoiceNumber: '' };
    const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const items = [];
    const excludedLines = [];
    let invoiceNumber = '';

    const invMatch = String(text).match(/Invoice[ \t]*(?:#|No\.?|Number|ID)[ \t]*[:#-]?\s*((?=[A-Z0-9-]*\d)[A-Z0-9-]{4,24})/i);
    if (invMatch) invoiceNumber = invMatch[1];

    const EXCLUDED_RX = /(ocean\s*freight|air\s*freight|shipping|freight|customs|duty|tariff|import\s*tax|prep\s*(?:fee|&|services?)|labeling\s*fee|packaging\s*surcharge|drayage|brokerage|palletization|storage|subtotal|grand\s*total|total\s*due)/i;

    for (const line of lines) {
      if (EXCLUDED_RX.test(line)) {
        const moneyMatch = line.match(/\$?\s*([0-9,]+\.\d{2})/);
        excludedLines.push({
          line,
          amount: moneyMatch ? parseMoney(moneyMatch[1]) : 0,
          reason: 'Excluded from Amazon Manufacturing Cost (freight/duty/prep/subtotal)',
        });
        continue;
      }

      // Pattern 1: Structured line containing SKU/ASIN + Qty + Unit Price (e.g., "KG-BOTTLE-32-BLK | B0D8K3M9P1 | ... | 500 | $11.40 | $5,700.00")
      const skuMatch = line.match(/\b([A-Z]{2,6}(?:-[A-Z0-9]{1,12}){1,4})\b/);
      const asinMatch = line.match(/\b(B0[A-Z0-9]{8})\b/);
      const fnskuMatch = line.match(/\b(X00[A-Z0-9]{7})\b/);

      if (skuMatch || asinMatch || fnskuMatch) {
        // Look for unit cost patterns: "$11.40/unit", "USD 11.40", or first unit-sized dollar amount before extended total
        const unitExplicit = line.match(/(?:unit\s*(?:cost|price)|fob|mfg\s*cost|@)\s*[:=]?\s*\$?\s*(\d+(?:\.\d{2,4})?)/i);
        const allPrices = Array.from(line.matchAll(/\$\s*([0-9,]+\.\d{2,4})/g)).map((m) => parseMoney(m[1]));
        const plainDecimals = Array.from(line.matchAll(/\b(\d+\.\d{2})\b/g)).map((m) => parseMoney(m[1]));

        let unitCost = 0;
        if (unitExplicit) {
          unitCost = parseMoney(unitExplicit[1]);
        } else if (allPrices.length >= 2) {
          // Usually [unitPrice, lineTotal] -> take smaller positive value
          unitCost = Math.min(allPrices[0], allPrices[1]);
        } else if (allPrices.length === 1) {
          unitCost = allPrices[0];
        } else if (plainDecimals.length >= 1) {
          unitCost = plainDecimals[0];
        }

        if (unitCost > 0) {
          items.push({
            sku: skuMatch ? skuMatch[1] : '',
            asin: asinMatch ? asinMatch[1] : '',
            fnsku: fnskuMatch ? fnskuMatch[1] : '',
            manufacturingCost: round2(unitCost),
            sourceLine: line,
          });
        }
      }
    }

    return { items, excludedLines, invoiceNumber };
  }

  // ---- 7. Main Deterministic Audit Pipeline ----
  /**
   * datasets: {
   *   inventoryLedgerRows: Array<object>,
   *   reimbursementRows: Array<object>,
   *   customerReturnRows: Array<object>,
   *   feePreviewRows: Array<object>,
   *   skuMasterMap: { [skuKey]: { sku, fnsku, asin, title, manufacturingCost, retailPrice, specL, specW, specH, specWeightLb, units90d, cogsVerified, invoiceRef } }
   * }
   */
  function runAudit(datasets, userConfig) {
    const cfg = Object.assign({}, DEFAULT_CONFIG, userConfig || {});
    const asOfDate = cfg.asOfDate || new Date().toISOString().slice(0, 10);

    const ledgerRows = (datasets && datasets.inventoryLedgerRows) || [];
    const reimbRows = (datasets && datasets.reimbursementRows) || [];
    const returnRows = (datasets && datasets.customerReturnRows) || [];
    const feeRows = (datasets && datasets.feePreviewRows) || [];
    const inputSkuMaster = (datasets && datasets.skuMasterMap) || {};

    // Build unified SKU Catalog & Cross-Index (MSKU <-> FNSKU <-> ASIN)
    const skuCatalog = {};
    const fnskuToSku = {};
    const asinToSku = {};

    function ensureSku(rawSku, rawFnsku, rawAsin, rawTitle) {
      const msku = normKey(rawSku);
      const fnsku = normKey(rawFnsku);
      const asin = normKey(rawAsin);

      let canonical = msku;
      if (!canonical && fnsku && fnskuToSku[fnsku]) canonical = fnskuToSku[fnsku];
      if (!canonical && asin && asinToSku[asin]) canonical = asinToSku[asin];
      if (!canonical) canonical = fnsku || asin || 'UNKNOWN-SKU';

      if (!skuCatalog[canonical]) {
        skuCatalog[canonical] = {
          sku: canonical,
          fnsku: fnsku || '',
          asin: asin || '',
          title: rawTitle || '',
          manufacturingCost: 0,
          cogsVerified: false,
          invoiceRef: '',
          retailPrice: 0,
          specL: 0,
          specW: 0,
          specH: 0,
          specWeightLb: 0,
          units90d: 0,
          ledgerShipped90d: 0,
          avgReimbPayout: 0,
          reimbCashUnits: 0,
          reimbCashTotal: 0,
          reimbUnitPrices: [],
          lostDamagedEvents: 0,
        };
      }
      const entry = skuCatalog[canonical];
      if (fnsku && !entry.fnsku) entry.fnsku = fnsku;
      if (asin && !entry.asin) entry.asin = asin;
      if (rawTitle && !entry.title) entry.title = String(rawTitle).trim();
      if (fnsku) fnskuToSku[fnsku] = canonical;
      if (asin) asinToSku[asin] = canonical;
      return entry;
    }

    // Seed catalog from skuMasterMap first
    Object.values(inputSkuMaster).forEach((item) => {
      const e = ensureSku(item.sku, item.fnsku, item.asin, item.title);
      if (item.manufacturingCost > 0) {
        e.manufacturingCost = round2(item.manufacturingCost);
        e.cogsVerified = item.cogsVerified !== false;
      }
      if (item.invoiceRef) e.invoiceRef = item.invoiceRef;
      if (item.retailPrice > 0) e.retailPrice = round2(item.retailPrice);
      if (item.specL > 0) e.specL = Number(item.specL);
      if (item.specW > 0) e.specW = Number(item.specW);
      if (item.specH > 0) e.specH = Number(item.specH);
      if (item.specWeightLb > 0) e.specWeightLb = Number(item.specWeightLb);
      if (item.units90d > 0) e.units90d = Number(item.units90d);
      if (item.units90dOverride) {
        e.units90d = Math.max(0, Number(item.units90d) || 0);
        e.units90dOverride = true;
      }
    });

    // Seed retail prices & dims from Fee Preview so fallback estimates have retail prices
    feeRows.forEach((r) => {
      const e = ensureSku(
        pickField(r, ['sku', 'msku', 'merchant-sku', 'Merchant SKU']),
        pickField(r, ['fnsku', 'FNSKU']),
        pickField(r, ['asin', 'ASIN']),
        pickField(r, ['product-name', 'Title', 'product_name'])
      );
      const price = parseMoney(pickField(r, ['your-price', 'sales-price', 'price']));
      if (price > 0 && !e.retailPrice) e.retailPrice = round2(price);
      const u90 = parseNumber(pickField(r, ['units-sold-90d', 'units_90d', '90d-units']), 0);
      if (u90 > 0 && !e.units90d) e.units90d = u90;
    });

    // ---- Pass A: Index Reimbursements CSV (for netting + IDR audit) ----
    const whReimbUnitsBySku = {}; // sku -> total units reimbursed for warehouse lost/damaged/destroyed
    const orderReimbUnits = {}; // orderId -> total units reimbursed
    const reimbursementRecords = [];

    reimbRows.forEach((r) => {
      const approvalDate = parseDateISO(pickField(r, ['approval-date', 'Approval Date', 'date']));
      const reimbId = String(pickField(r, ['reimbursement-id', 'Reimbursement ID'])).trim();
      const caseId = String(pickField(r, ['case-id', 'Case ID'])).trim();
      const orderId = String(pickField(r, ['amazon-order-id', 'Amazon Order ID', 'order-id'])).trim();
      const reason = String(pickField(r, ['reason', 'Reason'])).trim();
      const skuRaw = pickField(r, ['sku', 'Merchant SKU', 'msku']);
      const fnskuRaw = pickField(r, ['fnsku', 'FNSKU']);
      const asinRaw = pickField(r, ['asin', 'ASIN']);
      const titleRaw = pickField(r, ['product-name', 'Title']);
      const amtPerUnit = parseMoney(pickField(r, ['amount-per-unit', 'Amount Per Unit']));
      const amtTotal = parseMoney(pickField(r, ['amount-total', 'Amount Total']));
      const qtyCash = parseNumber(pickField(r, ['quantity-reimbursed-cash', 'Quantity Reimbursed [Cash]']), 0);
      const qtyInv = parseNumber(pickField(r, ['quantity-reimbursed-inventory', 'Quantity Reimbursed [Inventory]']), 0);
      const qtyTotalField = parseNumber(
        pickField(r, ['quantity-reimbursed-total', 'Quantity Reimbursed [Total]', 'quantity']),
        0
      );
      const qtyTotal = qtyTotalField > 0 ? qtyTotalField : qtyCash + qtyInv;

      const entry = ensureSku(skuRaw, fnskuRaw, asinRaw, titleRaw);
      const reasonLower = reason.toLowerCase();

      if (qtyCash > 0 && amtPerUnit > 0) {
        entry.reimbCashUnits += qtyCash;
        entry.reimbCashTotal = round2(entry.reimbCashTotal + (amtTotal > 0 ? amtTotal : amtPerUnit * qtyCash));
        entry.reimbUnitPrices.push(amtPerUnit);
      }

      const isInboundReason = reasonLower.includes('inbound');
      const isWarehouseReason =
        !isInboundReason &&
        (reasonLower.includes('warehouse') ||
          reasonLower.includes('lost') ||
          reasonLower.includes('damaged') ||
          reasonLower.includes('destroyed') ||
          reasonLower.includes('misplaced'));

      if (orderId) {
        orderReimbUnits[orderId] = (orderReimbUnits[orderId] || 0) + Math.max(1, qtyTotal);
      } else if (isWarehouseReason && qtyTotal > 0) {
        whReimbUnitsBySku[entry.sku] = (whReimbUnitsBySku[entry.sku] || 0) + qtyTotal;
      }

      reimbursementRecords.push({
        rowNum: r.__rowNum,
        approvalDate,
        reimbId,
        caseId,
        orderId,
        reason,
        sku: entry.sku,
        fnsku: entry.fnsku,
        asin: entry.asin,
        title: entry.title,
        amtPerUnit,
        amtTotal: amtTotal > 0 ? amtTotal : round2(amtPerUnit * qtyCash),
        qtyCash,
        qtyInv,
        qtyTotal,
      });
    });

    Object.values(skuCatalog).forEach((e) => {
      if (e.reimbCashUnits > 0) {
        e.avgReimbPayout = round2(e.reimbCashTotal / e.reimbCashUnits);
      }
    });

    function getUnitValuation(skuEntry) {
      if (skuEntry.manufacturingCost > 0) {
        return {
          unitCost: skuEntry.manufacturingCost,
          source: skuEntry.cogsVerified ? 'Verified COGS' : 'Custom COGS',
          verified: skuEntry.cogsVerified,
        };
      }
      if (skuEntry.retailPrice > 0) {
        return {
          unitCost: round2(skuEntry.retailPrice * cfg.defaultCogsRatio),
          source: `Est. ${Math.round(cfg.defaultCogsRatio * 100)}% of Retail`,
          verified: false,
        };
      }
      if (skuEntry.avgReimbPayout > 0) {
        return {
          unitCost: skuEntry.avgReimbPayout,
          source: 'Prior Amazon Payout',
          verified: false,
        };
      }
      return { unitCost: 10.0, source: 'Default Fallback ($10)', verified: false };
    }

    const claims = [];
    let claimSeq = 1;
    let nettedFoundUnits = 0;
    let nettedReimbursedWhUnits = 0;
    let ignoredTransferRows = 0;
    let nettedReimbursedReturnOrders = 0;

    // ---- Pass B: Rule 1 — FC Lost, Misplaced & Warehouse Damaged (Inventory Ledger) ----
    const whLossesBySku = {};
    const whFoundBySku = {};

    ledgerRows.forEach((r) => {
      const dateIso = parseDateISO(pickField(r, ['Date', 'date', 'Date and Time', 'Event Date']));
      const fnskuRaw = pickField(r, ['FNSKU', 'Fulfillment network SKU (FNSKU)', 'fnsku']);
      const asinRaw = pickField(r, ['ASIN', 'asin']);
      const skuRaw = pickField(r, ['MSKU', 'Merchant SKU', 'SKU', 'sku']);
      const titleRaw = pickField(r, ['Title', 'product-name', 'Product Name']);
      const eventType = String(pickField(r, ['Event Type', 'Event type', 'event_type'])).trim();
      const disposition = String(pickField(r, ['Disposition', 'disposition'])).trim();
      const fc = String(pickField(r, ['Fulfillment Center', 'Fulfillment center', 'Location', 'FC'])).trim();
      const reason = String(pickField(r, ['Reason', 'reason'])).trim();
      const refId = String(pickField(r, ['Reference ID', 'reference_id', 'Transaction ID'])).trim();
      const qty = parseNumber(pickField(r, ['Quantity', 'quantity']), 0);

      const entry = ensureSku(skuRaw, fnskuRaw, asinRaw, titleRaw);
      const cls = classifyLedgerReason(reason, eventType, disposition, qty);

      // Count 90-day outbound shipments to accurately power Cubiscan 90-day refund math!
      if (cls.bucket === 'shipment' && dateIso) {
        const age = daysBetween(dateIso, asOfDate);
        if (age >= 0 && age <= cfg.cubiscanLookbackDays) {
          entry.ledgerShipped90d += Math.abs(qty);
        }
        return;
      }

      if (cls.bucket === 'transfer') {
        ignoredTransferRows++;
        return;
      }

      if (cls.bucket === 'found' && qty > 0) {
        whFoundBySku[entry.sku] = (whFoundBySku[entry.sku] || 0) + qty;
        return;
      }

      if ((cls.bucket === 'lost' || cls.bucket === 'damaged' || cls.bucket === 'disposed') && qty < 0) {
        if (!whLossesBySku[entry.sku]) whLossesBySku[entry.sku] = [];
        whLossesBySku[entry.sku].push({
          rowNum: r.__rowNum,
          dateIso,
          sku: entry.sku,
          fnsku: entry.fnsku,
          asin: entry.asin,
          title: entry.title,
          fc: fc || 'FC-Unknown',
          reasonCode: reason,
          reasonLabel: cls.label,
          bucket: cls.bucket,
          refId: refId || `ROW-${r.__rowNum}`,
          qtyLost: Math.abs(qty),
        });
        entry.lostDamagedEvents += Math.abs(qty);
      }
    });

    // FIFO Netting per SKU: subtract Found (F) units first, then already-reimbursed warehouse units
    Object.keys(whLossesBySku).forEach((skuKey) => {
      const events = whLossesBySku[skuKey].sort((a, b) => (a.dateIso || '').localeCompare(b.dateIso || ''));
      let foundPool = whFoundBySku[skuKey] || 0;
      let reimbPool = whReimbUnitsBySku[skuKey] || 0;
      const skuEntry = skuCatalog[skuKey];
      const valInfo = getUnitValuation(skuEntry);

      events.forEach((ev) => {
        let remaining = ev.qtyLost;

        // Found (F) offsets misplaced (lost) inventory first
        if (ev.bucket === 'lost' && foundPool > 0 && remaining > 0) {
          const offset = Math.min(remaining, foundPool);
          remaining -= offset;
          foundPool -= offset;
          nettedFoundUnits += offset;
        }

        // Reimbursed warehouse units offset any remaining lost/damaged/disposed units
        if (reimbPool > 0 && remaining > 0) {
          const offset = Math.min(remaining, reimbPool);
          remaining -= offset;
          reimbPool -= offset;
          nettedReimbursedWhUnits += offset;
        }

        if (remaining <= 0) return; // Fully reconciled — zero false positive!

        const ageDays = ev.dateIso ? daysBetween(ev.dateIso, asOfDate) : 0;
        const daysLeft = cfg.fcLostDamagedMaxDays - ageDays;
        const deadlineDate = ev.dateIso ? addDays(ev.dateIso, cfg.fcLostDamagedMaxDays) : '';
        const status = daysLeft < 0 ? 'EXPIRED' : daysLeft <= cfg.urgentThresholdDays ? 'URGENT' : 'OPEN';
        const amount = round2(remaining * valInfo.unitCost);

        claims.push({
          id: `CLM-${String(claimSeq++).padStart(4, '0')}`,
          ruleId: 'FC_LOST_DAMAGED',
          ruleName: 'FC Lost / Warehouse Damaged',
          status,
          sku: ev.sku,
          fnsku: ev.fnsku,
          asin: ev.asin,
          title: ev.title,
          eventDate: ev.dateIso || 'Unknown',
          deadlineDate,
          ageDays,
          daysLeft,
          fc: ev.fc,
          referenceId: ev.refId,
          orderId: '',
          reimbId: '',
          units: remaining,
          originalUnits: ev.qtyLost,
          unitValue: valInfo.unitCost,
          valuationSource: valInfo.source,
          amount,
          evidence: `${ev.reasonLabel} at ${ev.fc}: ${remaining} unreconciled unit(s) (of ${ev.qtyLost} reported, after netting Found & Reimbursements). Ref ${ev.refId}. ${
            status === 'EXPIRED'
              ? `Expired ${Math.abs(daysLeft)}d past 60-day FC claim window.`
              : `${daysLeft}d left in 60-day window (closes ${deadlineDate}).`
          }`,
        });
      });
    });

    // ---- Pass C: Rule 2 — Customer Returns Never Returned / Carrier-Damaged ----
    returnRows.forEach((r) => {
      const returnDate = parseDateISO(
        pickField(r, ['return-date', 'refund-date', 'Return Date', 'Refund Date', 'date'])
      );
      const orderId = String(pickField(r, ['order-id', 'amazon-order-id', 'Order ID'])).trim();
      const skuRaw = pickField(r, ['sku', 'msku', 'SKU']);
      const fnskuRaw = pickField(r, ['fnsku', 'FNSKU']);
      const asinRaw = pickField(r, ['asin', 'ASIN']);
      const titleRaw = pickField(r, ['product-name', 'Title']);
      const qty = Math.max(1, parseNumber(pickField(r, ['quantity', 'Quantity']), 1));
      const fc = String(pickField(r, ['fulfillment-center-id', 'Fulfillment Center', 'fc'])).trim();
      const detailedDisp = String(pickField(r, ['detailed-disposition', 'Detailed Disposition', 'disposition']))
        .trim()
        .toUpperCase();
      const statusRaw = String(pickField(r, ['status', 'Status'])).trim();
      const statusLower = statusRaw.toLowerCase();
      const reasonRaw = String(pickField(r, ['reason', 'Reason'])).trim();
      const refundAmt = parseMoney(pickField(r, ['refund-amount', 'Refund Amount']));

      const entry = ensureSku(skuRaw, fnskuRaw, asinRaw, titleRaw);

      // Determine whether this row is a candidate claim
      const isNeverReturned =
        statusLower.includes('not returned') ||
        statusLower.includes('unreturned') ||
        statusLower.includes('refund issued - no return') ||
        detailedDisp === 'NOT_RETURNED' ||
        detailedDisp === 'UNRETURNED';
      const isCarrierOrFcDamaged =
        detailedDisp === 'CARRIER_DAMAGED' ||
        detailedDisp === 'DAMAGED' ||
        detailedDisp === 'WAREHOUSE_DAMAGED' ||
        statusLower.includes('carrier damaged');

      if (!isNeverReturned && !isCarrierOrFcDamaged) return;

      // Net against Reimbursements report by Amazon Order ID
      const alreadyReimb = orderId ? orderReimbUnits[orderId] || 0 : 0;
      const remaining = qty - alreadyReimb;
      if (remaining <= 0) {
        nettedReimbursedReturnOrders++;
        return;
      }

      const ageDays = returnDate ? daysBetween(returnDate, asOfDate) : 0;
      const valInfo = getUnitValuation(entry);
      // For unreturned customer refunds, Amazon reimburses approx. net proceeds (or COGS if refund not provided)
      let unitVal = valInfo.unitCost;
      let valSrc = valInfo.source;
      if (isNeverReturned && refundAmt > 0) {
        unitVal = round2((refundAmt / qty) * 0.78); // Net of ~15% referral + FBA fee
        valSrc = 'Est. Net Proceeds (78% of Refund)';
      } else if (isNeverReturned && entry.retailPrice > 0 && !entry.cogsVerified) {
        unitVal = round2(entry.retailPrice * 0.72);
        valSrc = 'Est. Net Proceeds (72% of Price)';
      }

      let status = 'OPEN';
      let daysLeft = cfg.customerReturnMaxDays - ageDays;
      let deadlineDate = returnDate ? addDays(returnDate, cfg.customerReturnMaxDays) : '';
      let windowNote = '';

      if (isNeverReturned) {
        if (ageDays < cfg.customerReturnMinDays) {
          status = 'WAIT_WINDOW';
          const openDate = returnDate ? addDays(returnDate, cfg.customerReturnMinDays) : '';
          const waitDays = cfg.customerReturnMinDays - ageDays;
          windowNote = `Too early (${ageDays}d since refund). Wait ${waitDays}d — opens ${openDate} (${cfg.customerReturnMinDays}–${cfg.customerReturnMaxDays}d rule).`;
        } else if (daysLeft < 0) {
          status = 'EXPIRED';
          windowNote = `Expired ${Math.abs(daysLeft)}d past ${cfg.customerReturnMaxDays}-day customer return claim cutoff.`;
        } else {
          status = daysLeft <= cfg.urgentThresholdDays ? 'URGENT' : 'OPEN';
          windowNote = `${daysLeft}d left in ${cfg.customerReturnMinDays}–${cfg.customerReturnMaxDays}d window (closes ${deadlineDate}).`;
        }
      } else {
        // Carrier/Warehouse damaged return — 60 days from return receipt date
        daysLeft = cfg.fcLostDamagedMaxDays - ageDays;
        deadlineDate = returnDate ? addDays(returnDate, cfg.fcLostDamagedMaxDays) : '';
        status = daysLeft < 0 ? 'EXPIRED' : daysLeft <= cfg.urgentThresholdDays ? 'URGENT' : 'OPEN';
        windowNote =
          status === 'EXPIRED'
            ? `Expired ${Math.abs(daysLeft)}d past ${cfg.fcLostDamagedMaxDays}-day damaged-return window.`
            : `${daysLeft}d left in ${cfg.fcLostDamagedMaxDays}-day window (closes ${deadlineDate}).`;
      }

      claims.push({
        id: `CLM-${String(claimSeq++).padStart(4, '0')}`,
        ruleId: 'RETURN_UNREIMBURSED',
        ruleName: isNeverReturned ? 'Customer Return Never Returned' : 'Carrier-Damaged Return',
        status,
        sku: entry.sku,
        fnsku: entry.fnsku,
        asin: entry.asin,
        title: entry.title,
        eventDate: returnDate || 'Unknown',
        deadlineDate,
        ageDays,
        daysLeft,
        fc: fc || 'FBA-RET',
        referenceId: orderId || `RET-${r.__rowNum}`,
        orderId,
        reimbId: '',
        units: remaining,
        originalUnits: qty,
        unitValue: unitVal,
        valuationSource: valSrc,
        amount: round2(remaining * unitVal),
        evidence: `${isNeverReturned ? 'Refund issued, item never returned to FBA' : `Return arrived ${detailedDisp}`} (Order ${orderId || 'N/A'}, Reason: ${reasonRaw || 'N/A'}). Zero matching reimbursement found. ${windowNote}`,
      });
    });

    // ---- Pass D: Rule 3 — IDR Manufacturing Cost-Basis Underpayment Audit ----
    const idrSkuMap = {};

    reimbursementRecords.forEach((rec) => {
      if (rec.qtyCash <= 0 || rec.amtPerUnit <= 0) return;
      // Only audit inventory manufacturing cost payouts (skip fee reimbursements / promo adjustments)
      const rLower = rec.reason.toLowerCase();
      if (rLower.includes('fee') || rLower.includes('weight') || rLower.includes('dimension')) return;

      const entry = skuCatalog[rec.sku];
      if (!entry || entry.manufacturingCost <= 0) return;

      const gapPerUnit = round2(entry.manufacturingCost - rec.amtPerUnit);
      const pctGap = rec.amtPerUnit > 0 ? gapPerUnit / rec.amtPerUnit : 0;

      if (!idrSkuMap[rec.sku]) {
        idrSkuMap[rec.sku] = {
          sku: entry.sku,
          fnsku: entry.fnsku,
          asin: entry.asin,
          title: entry.title,
          verifiedCogs: entry.manufacturingCost,
          cogsVerified: entry.cogsVerified,
          invoiceRef: entry.invoiceRef,
          amazonAvgPaid: entry.avgReimbPayout,
          paidUnitsAudited: 0,
          underpaidUnits: 0,
          retroactiveClaimable: 0,
          expiredUnderpayment: 0,
          gapPerUnit: round2(entry.manufacturingCost - entry.avgReimbPayout),
          underpaidPct:
            entry.manufacturingCost > 0
              ? Math.round(((entry.manufacturingCost - entry.avgReimbPayout) / entry.manufacturingCost) * 100)
              : 0,
          projectedAnnualSavings: 0,
          needsIdrPortalFix: false,
        };
      }
      const idrRow = idrSkuMap[rec.sku];
      idrRow.paidUnitsAudited += rec.qtyCash;

      if (gapPerUnit >= cfg.idrMinGapUsd && pctGap >= cfg.idrMinGapPct) {
        idrRow.underpaidUnits += rec.qtyCash;
        idrRow.needsIdrPortalFix = true;

        const ageDays = rec.approvalDate ? daysBetween(rec.approvalDate, asOfDate) : 0;
        const daysLeft = cfg.idrDisputeMaxDays - ageDays;
        const deadlineDate = rec.approvalDate ? addDays(rec.approvalDate, cfg.idrDisputeMaxDays) : '';
        const status = daysLeft < 0 ? 'EXPIRED' : daysLeft <= cfg.urgentThresholdDays ? 'URGENT' : 'OPEN';
        const totalGap = round2(gapPerUnit * rec.qtyCash);

        if (status === 'EXPIRED') {
          idrRow.expiredUnderpayment = round2(idrRow.expiredUnderpayment + totalGap);
        } else {
          idrRow.retroactiveClaimable = round2(idrRow.retroactiveClaimable + totalGap);
        }

        claims.push({
          id: `CLM-${String(claimSeq++).padStart(4, '0')}`,
          ruleId: 'IDR_UNDERPAID',
          ruleName: 'IDR Manufacturing Cost Underpaid',
          status,
          sku: entry.sku,
          fnsku: entry.fnsku,
          asin: entry.asin,
          title: entry.title,
          eventDate: rec.approvalDate || 'Unknown',
          deadlineDate,
          ageDays,
          daysLeft,
          fc: 'IDR-PORTAL',
          referenceId: rec.reimbId || `REIMB-${rec.rowNum}`,
          orderId: rec.orderId,
          reimbId: rec.reimbId,
          units: rec.qtyCash,
          originalUnits: rec.qtyCash,
          unitValue: gapPerUnit,
          valuationSource: entry.cogsVerified ? 'Verified Invoice COGS' : 'Custom COGS',
          amount: totalGap,
          amazonPaidPerUnit: rec.amtPerUnit,
          verifiedCogs: entry.manufacturingCost,
          evidence: `Reimbursement ${rec.reimbId} (${rec.reason}) paid $${rec.amtPerUnit.toFixed(2)}/unit vs. verified manufacturing cost $${entry.manufacturingCost.toFixed(2)}/unit (short by $${gapPerUnit.toFixed(2)}/unit × ${rec.qtyCash} units). ${
            status === 'EXPIRED'
              ? `Expired ${Math.abs(daysLeft)}d past 60-day payout dispute window — still fix SKU in IDR Portal!`
              : `${daysLeft}d left to dispute underpayment (closes ${deadlineDate}).`
          }`,
        });
      }
    });

    // Also include SKUs in catalog with verified COGS even if no reimbursements yet, and compute projected 12-mo IDR savings
    const idrAuditRows = Object.values(idrSkuMap).map((row) => {
      const entry = skuCatalog[row.sku];
      // Annualize defect volume conservatively from audited 90d period (4x) or min 6 units/yr for active FBA SKUs with verified losses
      const observedPeriodDefects = Math.max(row.underpaidUnits, entry ? entry.lostDamagedEvents : 0);
      const estAnnualDefectUnits = observedPeriodDefects > 0 ? Math.max(observedPeriodDefects * 4, 8) : 0;
      row.projectedAnnualSavings =
        row.needsIdrPortalFix && row.gapPerUnit > 0 ? round2(estAnnualDefectUnits * row.gapPerUnit) : 0;
      row.estAnnualDefectUnits = estAnnualDefectUnits;
      return row;
    });
    idrAuditRows.sort((a, b) => b.retroactiveClaimable + b.projectedAnnualSavings - (a.retroactiveClaimable + a.projectedAnnualSavings));

    // ---- Pass E: Rule 4 — Cubiscan Dimension & 2026–2027 Size-Tier Audit ----
    const cubiscanRows = [];

    feeRows.forEach((r) => {
      const skuRaw = pickField(r, ['sku', 'msku', 'SKU']);
      const fnskuRaw = pickField(r, ['fnsku', 'FNSKU']);
      const asinRaw = pickField(r, ['asin', 'ASIN']);
      const titleRaw = pickField(r, ['product-name', 'Title']);
      const dimUnit = pickField(r, ['unit-of-dimension', 'unit_of_dimension']) || 'inches';
      const wtUnit = pickField(r, ['unit-of-weight', 'unit_of_weight']) || 'pounds';

      const amzL = toInches(pickField(r, ['longest-side', 'longest_side']), dimUnit);
      const amzW = toInches(pickField(r, ['median-side', 'median_side']), dimUnit);
      const amzH = toInches(pickField(r, ['shortest-side', 'shortest_side']), dimUnit);
      const amzWt = toPounds(pickField(r, ['item-package-weight', 'item-weight', 'weight']), wtUnit);
      const price = parseMoney(pickField(r, ['your-price', 'sales-price', 'price']));
      const amzTierRaw = String(pickField(r, ['product-size-tier', 'size-tier'])).trim();
      const amzFeeReported = parseMoney(
        pickField(r, ['expected-fulfillment-fee-per-unit', 'estimated-pick-pack-fee-per-unit', 'fba-fee'])
      );
      const units90dCsv = parseNumber(pickField(r, ['units-sold-90d', 'units_90d', '90d-units']), 0);

      if (amzL <= 0 && amzW <= 0 && amzH <= 0) return;

      const entry = ensureSku(skuRaw, fnskuRaw, asinRaw, titleRaw);
      const amzEval = evaluateFbaSizeTier(amzL, amzW, amzH, amzWt, price || entry.retailPrice);
      const amzFeeEffective = amzFeeReported > 0 ? amzFeeReported : amzEval.estimatedFee;

      // Determine verified packaging specs (from SKU Master, else mirror Amazon dims until user edits)
      const hasSpec = entry.specL > 0 && entry.specW > 0 && entry.specH > 0;
      const specL = hasSpec ? entry.specL : amzEval.longest;
      const specW = hasSpec ? entry.specW : amzEval.median;
      const specH = hasSpec ? entry.specH : amzEval.shortest;
      const specWt = entry.specWeightLb > 0 ? entry.specWeightLb : amzEval.unitWeightLb;
      const specEval = evaluateFbaSizeTier(specL, specW, specH, specWt, price || entry.retailPrice);

      // Auto-resolve 90-day shipped volume: Manual Override > Inventory Ledger Shipments > SKU Master > Fee Preview CSV
      const units90d = entry.units90dOverride
        ? entry.units90d
        : entry.ledgerShipped90d > 0
        ? entry.ledgerShipped90d
        : entry.units90d > 0
        ? entry.units90d
        : units90dCsv;

      const maxDimDrift = round2(
        Math.max(amzEval.longest - specEval.longest, amzEval.median - specEval.median, amzEval.shortest - specEval.shortest)
      );
      const wtDrift = round2(amzEval.unitWeightLb - specEval.unitWeightLb);
      const tierCrossed = amzEval.tierRank > specEval.tierRank;
      const feeDelta = hasSpec ? round2(Math.max(0, amzFeeEffective - specEval.estimatedFee)) : 0;

      const isOvercharged =
        hasSpec &&
        feeDelta >= cfg.cubiscanMinFeeDeltaUsd &&
        (maxDimDrift > cfg.cubiscanDimToleranceIn || wtDrift > cfg.cubiscanWeightToleranceLb || tierCrossed);

      const refund90d = isOvercharged && units90d > 0 ? round2(feeDelta * units90d) : 0;
      const annualSavings = isOvercharged && units90d > 0 ? round2(refund90d * 4) : 0;

      const cubiRow = {
        sku: entry.sku,
        fnsku: entry.fnsku,
        asin: entry.asin,
        title: entry.title,
        price: price || entry.retailPrice,
        amzDims: `${amzEval.longest}" × ${amzEval.median}" × ${amzEval.shortest}"`,
        specDims: `${specEval.longest}" × ${specEval.median}" × ${specEval.shortest}"`,
        amzEval,
        specEval,
        amzTierLabel: amzTierRaw || amzEval.tier,
        specTierLabel: specEval.tier,
        amzFee: amzFeeEffective,
        expectedFee: specEval.estimatedFee,
        feeDelta,
        maxDimDrift,
        wtDrift,
        tierCrossed,
        units90d,
        units90dSource: entry.units90dOverride
          ? 'Manual Override'
          : entry.ledgerShipped90d > 0
          ? 'Inventory Ledger'
          : entry.units90d > 0
          ? 'SKU Specs'
          : units90dCsv > 0
          ? 'Fee Preview'
          : 'Manual',
        isOvercharged,
        refund90d,
        annualSavings,
        flatProduct2027Risk: amzEval.flatProduct2027Risk,
        overhang2027Risk: amzEval.overhang2027Risk,
        hasSpec,
      };
      cubiscanRows.push(cubiRow);

      if (isOvercharged && refund90d > 0) {
        claims.push({
          id: `CLM-${String(claimSeq++).padStart(4, '0')}`,
          ruleId: 'CUBISCAN_OVERCHARGE',
          ruleName: 'Cubiscan Dimension / Fee Overcharge',
          status: 'OPEN',
          sku: entry.sku,
          fnsku: entry.fnsku,
          asin: entry.asin,
          title: entry.title,
          eventDate: asOfDate,
          deadlineDate: addDays(asOfDate, cfg.cubiscanLookbackDays),
          ageDays: 0,
          daysLeft: cfg.cubiscanLookbackDays,
          fc: 'CUBISCAN',
          referenceId: `CUBI-${entry.fnsku || entry.sku}`,
          orderId: '',
          reimbId: '',
          units: units90d,
          originalUnits: units90d,
          unitValue: feeDelta,
          valuationSource: '2026 US FBA Fee Schedule',
          amount: refund90d,
          cubiscanDetail: cubiRow,
          evidence: `Amazon Cubiscan recorded ${cubiRow.amzDims} (${amzEval.unitWeightLb} lb → ${amzEval.tier}, $${amzFeeEffective.toFixed(2)}/unit) vs. verified spec ${cubiRow.specDims} (${specEval.unitWeightLb} lb → ${specEval.tier}, $${specEval.estimatedFee.toFixed(2)}/unit). Overcharged $${feeDelta.toFixed(2)}/unit across ${units90d.toLocaleString()} units shipped in last 90d (rolling 90-day lookback).`,
        });
      }
    });
    cubiscanRows.sort((a, b) => b.refund90d - a.refund90d);

    // ---- Pass F: Exact Penny Reconciliation & Summary Metrics ----
    const RULE_LABELS = {
      FC_LOST_DAMAGED: `FC Lost & Warehouse Damaged (${cfg.fcLostDamagedMaxDays}d)`,
      IDR_UNDERPAID: `IDR Manufacturing Cost Underpaid (${cfg.idrDisputeMaxDays}d)`,
      RETURN_UNREIMBURSED: `Customer Returns Unreturned / Damaged (${cfg.customerReturnMinDays}–${cfg.customerReturnMaxDays}d)`,
      CUBISCAN_OVERCHARGE: `Cubiscan Size-Tier Fee Overcharge (${cfg.cubiscanLookbackDays}d)`,
    };

    const ruleTotals = {};
    Object.keys(RULE_LABELS).forEach((k) => {
      ruleTotals[k] = { ruleId: k, label: RULE_LABELS[k], count: 0, units: 0, amount: 0 };
    });

    let recoverableNowTotal = 0;
    let urgentTotal = 0;
    let urgentCount = 0;
    let openCount = 0;
    let waitWindowTotal = 0;
    let waitWindowCount = 0;
    let expiredLeakageTotal = 0;
    let expiredCount = 0;

    claims.forEach((c) => {
      if (c.status === 'URGENT' || c.status === 'OPEN') {
        recoverableNowTotal = round2(recoverableNowTotal + c.amount);
        ruleTotals[c.ruleId].count++;
        ruleTotals[c.ruleId].units += c.units;
        ruleTotals[c.ruleId].amount = round2(ruleTotals[c.ruleId].amount + c.amount);
        if (c.status === 'URGENT') {
          urgentTotal = round2(urgentTotal + c.amount);
          urgentCount++;
        } else {
          openCount++;
        }
      } else if (c.status === 'WAIT_WINDOW') {
        waitWindowTotal = round2(waitWindowTotal + c.amount);
        waitWindowCount++;
      } else if (c.status === 'EXPIRED') {
        expiredLeakageTotal = round2(expiredLeakageTotal + c.amount);
        expiredCount++;
      }
    });

    const ruleSummary = Object.values(ruleTotals).sort((a, b) => b.amount - a.amount);
    const annualIdrUplift = round2(idrAuditRows.reduce((s, r) => s + r.projectedAnnualSavings, 0));
    const annualCubiscanUplift = round2(cubiscanRows.reduce((s, r) => s + r.annualSavings, 0));
    const totalAnnualUplift = round2(annualIdrUplift + annualCubiscanUplift);
    const getidaCommissionSaved = round2(recoverableNowTotal * (cfg.agencyCommissionPct / 100));

    // Build 1-Ticket-1-MSKU Seller Central Filing Queue
    const tickets = buildCaseTickets(claims, { asOfDate, config: cfg });

    // Sort claims: URGENT first (fewest days left), then OPEN (highest $), then WAIT_WINDOW, then EXPIRED
    const statusOrder = { URGENT: 0, OPEN: 1, WAIT_WINDOW: 2, EXPIRED: 3 };
    claims.sort((a, b) => {
      const so = statusOrder[a.status] - statusOrder[b.status];
      if (so !== 0) return so;
      if (a.status === 'URGENT') return a.daysLeft - b.daysLeft || b.amount - a.amount;
      return b.amount - a.amount;
    });

    const flat2027Warnings = cubiscanRows.filter((c) => c.flatProduct2027Risk || c.overhang2027Risk);

    return {
      asOfDate,
      config: cfg,
      summary: {
        recoverableNowTotal,
        actionableCount: urgentCount + openCount,
        urgentTotal,
        urgentCount,
        openCount,
        waitWindowTotal,
        waitWindowCount,
        expiredLeakageTotal,
        expiredCount,
        annualIdrUplift,
        annualCubiscanUplift,
        totalAnnualUplift,
        getidaCommissionSaved,
        ticketCount: tickets.length,
        skuCount: Object.keys(skuCatalog).length,
        idrFixSkuCount: idrAuditRows.filter((r) => r.needsIdrPortalFix).length,
        cubiscanOverchargedCount: cubiscanRows.filter((r) => r.isOvercharged).length,
        flat2027RiskCount: flat2027Warnings.length,
        nettedFoundUnits,
        nettedReimbursedWhUnits,
        nettedReimbursedReturnOrders,
        ignoredTransferRows,
        rowCounts: {
          ledger: ledgerRows.length,
          reimbursements: reimbRows.length,
          returns: returnRows.length,
          feePreview: feeRows.length,
        },
      },
      ruleSummary,
      claims,
      tickets,
      idrAuditRows,
      cubiscanRows,
      flat2027Warnings,
      skuCatalog: Object.values(skuCatalog).sort((a, b) => a.sku.localeCompare(b.sku)),
    };
  }

  // ---- 8. Compliant 1-Ticket-1-MSKU Seller Central Case Generator ----
  function buildCaseTickets(claims, opts) {
    const actionable = claims.filter((c) => c.status === 'URGENT' || c.status === 'OPEN');
    const groups = {};

    actionable.forEach((c) => {
      const key = `${c.ruleId}::${c.sku}`;
      if (!groups[key]) {
        groups[key] = {
          key,
          ruleId: c.ruleId,
          ruleName: c.ruleName,
          sku: c.sku,
          fnsku: c.fnsku,
          asin: c.asin,
          title: c.title,
          claims: [],
          totalAmount: 0,
          totalUnits: 0,
          minDaysLeft: 999,
          urgent: false,
        };
      }
      const g = groups[key];
      g.claims.push(c);
      g.totalAmount = round2(g.totalAmount + c.amount);
      g.totalUnits += c.units;
      if (c.daysLeft < g.minDaysLeft) g.minDaysLeft = c.daysLeft;
      if (c.status === 'URGENT') g.urgent = true;
    });

    const tickets = Object.values(groups).map((g, idx) => {
      const ticketId = `TKT-${String(idx + 1).padStart(3, '0')}`;
      const draft = formatCaseDraft(g, opts);
      return Object.assign(g, {
        ticketId,
        sellerCentralPath: draft.path,
        subject: draft.subject,
        body: draft.body,
        checklist: draft.checklist,
      });
    });

    tickets.sort((a, b) => (a.urgent === b.urgent ? b.totalAmount - a.totalAmount : a.urgent ? -1 : 1));
    return tickets;
  }

  function formatCaseDraft(group, opts) {
    const { ruleId, sku, fnsku, asin, title, claims, totalUnits, totalAmount } = group;
    const cfg = (opts && opts.config) || DEFAULT_CONFIG;
    const retMin = cfg.customerReturnMinDays || DEFAULT_CONFIG.customerReturnMinDays;
    const retMax = cfg.customerReturnMaxDays || DEFAULT_CONFIG.customerReturnMaxDays;
    const fcMax = cfg.fcLostDamagedMaxDays || DEFAULT_CONFIG.fcLostDamagedMaxDays;
    const idrMax = cfg.idrDisputeMaxDays || DEFAULT_CONFIG.idrDisputeMaxDays;
    const itemLines = claims.map((c) => {
      if (ruleId === 'FC_LOST_DAMAGED') {
        return `- Event Date: ${c.eventDate} | FC: ${c.fc} | Reference ID: ${c.referenceId} | Unreconciled Qty: ${c.units} unit(s) | Est. Cost Basis: $${c.amount.toFixed(2)}`;
      }
      if (ruleId === 'RETURN_UNREIMBURSED') {
        return `- Order ID: ${c.orderId || c.referenceId} | Refund/Return Date: ${c.eventDate} | Qty: ${c.units} | Status: ${c.ruleName} | Est. Amount: $${c.amount.toFixed(2)}`;
      }
      if (ruleId === 'IDR_UNDERPAID') {
        return `- Reimbursement ID: ${c.reimbId} | Approval Date: ${c.eventDate} | Qty: ${c.units} | Paid: $${(c.amazonPaidPerUnit || 0).toFixed(2)}/unit vs. Invoice COGS: $${(c.verifiedCogs || 0).toFixed(2)}/unit | Shortfall: $${c.amount.toFixed(2)}`;
      }
      return `- 90-Day Shipped Units: ${c.units} | Overcharge: $${c.unitValue.toFixed(2)}/unit | Est. 90-Day Refund: $${c.amount.toFixed(2)}`;
    });

    if (ruleId === 'FC_LOST_DAMAGED') {
      return {
        path: 'Seller Central → Help → Get Support → Fulfillment by Amazon → Inventory Lost or Damaged in Amazon Fulfillment Center',
        subject: `FBA Reimbursement Request — Unreconciled FC Lost/Damaged Inventory (${fnsku || sku})`,
        body: [
          'Hello Amazon FBA Seller Support Team,',
          '',
          `I am requesting a manual investigation and reimbursement for ${totalUnits} unreconciled unit(s) of a single SKU that were reported lost or damaged in Amazon fulfillment center(s) within the active ${fcMax}-day claim window.`,
          '',
          `MSKU: ${sku}`,
          `FNSKU: ${fnsku || '[Insert FNSKU]'}`,
          `ASIN: ${asin || '[Insert ASIN]'}`,
          title ? `Product: ${title}` : null,
          '',
          'Inventory Ledger Detailed View Reference(s) (net of any Found "F" events and prior Reimbursements):',
          ...itemLines,
          '',
          `Total Unreconciled Units: ${totalUnits}`,
          `Estimated Reimbursement Basis (Manufacturing Cost): $${totalAmount.toFixed(2)}`,
          '',
          'I have verified against both the Inventory Ledger Detailed View and the FBA Reimbursements report that these units were neither found nor reimbursed. Please review and issue reimbursement per the FBA Inventory Reimbursement Policy.',
          '',
          'Thank you,',
          '[Your Name / Brand Operations]',
        ]
          .filter((l) => l !== null)
          .join('\n'),
        checklist: [
          'Confirm strictly ONE MSKU per Seller Central case (already grouped).',
          'Attach Inventory Ledger Detailed View CSV filtered to this FNSKU.',
          'Verify Sourcing Cost is updated in the IDR Portal before filing.',
        ],
      };
    }

    if (ruleId === 'RETURN_UNREIMBURSED') {
      return {
        path: 'Seller Central → Help → Get Support → Fulfillment by Amazon → Customer Return / Refund Reimbursement Inquiry',
        subject: `FBA Customer Return Reimbursement Inquiry — ${sku} (${claims.length} Order${claims.length > 1 ? 's' : ''})`,
        body: [
          'Hello Amazon FBA Seller Support Team,',
          '',
          `Please review the following customer return order(s) for MSKU ${sku} (${fnsku || 'N/A'}) where the buyer was refunded over ${retMin} days ago (within the active ${retMin}–${retMax} day claim window), yet the inventory was either never returned to FBA or arrived carrier/warehouse damaged with no reimbursement issued:`,
          '',
          `MSKU: ${sku}`,
          `FNSKU: ${fnsku || '[Insert FNSKU]'}`,
          `ASIN: ${asin || '[Insert ASIN]'}`,
          '',
          'Affected Order(s):',
          ...itemLines,
          '',
          `Total Units Pending Reimbursement: ${totalUnits}`,
          `Estimated Recoverable Amount: $${totalAmount.toFixed(2)}`,
          '',
          'I confirmed in the FBA Reimbursements report that no reimbursement exists for these Order ID(s). Please issue the applicable reimbursement.',
          '',
          'Thank you,',
          '[Your Name / Brand Operations]',
        ].join('\n'),
        checklist: [
          `Verify each listed Order ID is at least ${retMin} days past refund date (engine pre-filtered for ${retMin}–${retMax}d window).`,
          'Check Manage FBA Returns in Seller Central to confirm no late return scan in the last 48h.',
          'Submit one case per MSKU to avoid automated bulk-ticket rejection.',
        ],
      };
    }

    if (ruleId === 'IDR_UNDERPAID') {
      const c0 = claims[0];
      return {
        path: 'Seller Central → Inventory → Inventory Defect and Reimbursement (IDR) Portal → Manage Your Sourcing Cost & Reimbursement Dispute',
        subject: `Reimbursement Valuation Review (Manufacturing Cost Basis) — ${sku} / ${c0.reimbId || 'Reimbursement'}`,
        body: [
          'Hello Amazon FBA Reimbursement Team,',
          '',
          `I am requesting a valuation adjustment within the ${idrMax}-day dispute window for reimbursement(s) issued below our verified manufacturing cost for MSKU ${sku} (${asin || 'N/A'}).`,
          '',
          `MSKU: ${sku}`,
          `FNSKU: ${fnsku || '[Insert FNSKU]'}`,
          `ASIN: ${asin || '[Insert ASIN]'}`,
          `Verified Unit Manufacturing Cost (Excl. Freight/Duties/Prep): $${(c0.verifiedCogs || 0).toFixed(2)}`,
          '',
          'Underpaid Reimbursement Transaction(s):',
          ...itemLines,
          '',
          `Total Adjustment Requested: $${totalAmount.toFixed(2)} (${totalUnits} unit(s))`,
          '',
          'Attached is our commercial manufacturing invoice clearly showing the supplier name, SKU/product description, and per-unit factory manufacturing cost (excluding shipping, customs duties, and prep fees). I have also updated this SKU in Manage Your Sourcing Cost inside the IDR Portal.',
          '',
          'Thank you,',
          '[Your Name / Brand Operations]',
        ].join('\n'),
        checklist: [
          'Upload commercial supplier invoice in IDR Portal → Manage Your Sourcing Cost first.',
          'Ensure invoice clearly separates Unit Manufacturing Cost from Freight, Duties, and Prep.',
          'Attach the invoice PDF to this reimbursement valuation dispute case.',
        ],
      };
    }

    // CUBISCAN_OVERCHARGE
    const detail = claims[0].cubiscanDetail;
    return {
      path: 'Seller Central → Help → Get Support → Fulfillment by Amazon → FBA Fee Measurement / Cubiscan Remeasurement Request',
      subject: `Cubiscan Remeasurement & 90-Day FBA Fee Overcharge Refund — ${fnsku || sku}`,
      body: [
        'Hello Amazon FBA Fee & Measurement Team,',
        '',
        `Our Fee Preview report shows incorrect Cubiscan dimensions/weight for MSKU ${sku} (${fnsku || 'N/A'}), which placed this item in a higher FBA size tier and resulted in FBA fulfillment fee overcharges over the past 90 days.`,
        '',
        `MSKU: ${sku}`,
        `FNSKU: ${fnsku || '[Insert FNSKU]'}`,
        `ASIN: ${asin || '[Insert ASIN]'}`,
        detail ? `Amazon Recorded Measurements: ${detail.amzDims} | ${detail.amzEval.unitWeightLb} lb (${detail.amzTierLabel}) → $${detail.amzFee.toFixed(2)}/unit` : '',
        detail ? `Actual Packaged Measurements: ${detail.specDims} | ${detail.specEval.unitWeightLb} lb (${detail.specTierLabel}) → Est. $${detail.expectedFee.toFixed(2)}/unit` : '',
        '',
        `Estimated Fee Overcharge: $${claims[0].unitValue.toFixed(2)}/unit × ${totalUnits} units shipped (last 90 days) = $${totalAmount.toFixed(2)}`,
        '',
        'Please perform a manual Cubiscan remeasurement of a unit currently in stock at the fulfillment center, update the catalog dimensions/size tier, and issue a retroactive reimbursement for the overcharged FBA fulfillment fees from the past 90 days.',
        '',
        'Thank you,',
        '[Your Name / Brand Operations]',
      ]
        .filter(Boolean)
        .join('\n'),
      checklist: [
        'Confirm you have active FBA inventory on hand (Amazon requires stock at FC to remeasure).',
        'Optional: attach photo of sealed packaged unit next to a ruler & digital scale.',
        'Remember: Amazon enforces a monthly account remeasurement quota and max 2 scans per FNSKU per 60 days (GGL7U4JFSDXUTQAJ) — prioritize highest-volume SKUs first.',
      ],
    };
  }

  // ---- 9. CSV Exporters (IDR Bulk Upload CSV + Full Audit Ledger CSV) ----
  function csvEscape(v) {
    const s = String(v == null ? '' : v);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function maskId(s) {
    const str = String(s || '');
    if (!str || str === '—' || str.length <= 4) return str || '—';
    return str.slice(0, 3) + '****' + str.slice(-3);
  }

  function generateIDRCsv(idrRows) {
    const headers = [
      'MSKU',
      'FNSKU',
      'ASIN',
      'Product Title',
      'Amazon Avg Payout (USD)',
      'Verified Manufacturing Cost (USD)',
      'Underpayment Gap / Unit (USD)',
      'Retroactive Disputable <=60d (USD)',
      'Projected Annual IDR Uplift (USD)',
      'Invoice Reference',
      'IDR Portal Action',
    ];
    const lines = [headers.join(',')];
    (idrRows || [])
      .filter((r) => r.needsIdrPortalFix)
      .forEach((r) => {
        lines.push(
          [
            r.sku,
            r.fnsku,
            r.asin,
            r.title,
            r.amazonAvgPaid.toFixed(2),
            r.verifiedCogs.toFixed(2),
            r.gapPerUnit.toFixed(2),
            r.retroactiveClaimable.toFixed(2),
            r.projectedAnnualSavings.toFixed(2),
            r.invoiceRef || 'Attach Commercial Invoice PDF',
            'Upload to Manage Your Sourcing Cost in IDR Portal',
          ]
            .map(csvEscape)
            .join(',')
        );
      });
    return lines.join('\n');
  }

  function generateAuditCsv(claims, anonymize) {
    const headers = [
      'Claim ID',
      'Status',
      'Audit Module',
      'MSKU',
      'FNSKU',
      'ASIN',
      'Event / Approval Date',
      'Window Deadline',
      'Days Left',
      'FC / Source',
      'Reference / Order / Reimb ID',
      'Units',
      'Unit Value (USD)',
      'Amount (USD)',
      'Valuation Basis',
      'Evidence & Policy Window',
    ];
    const lines = [headers.join(',')];
    (claims || []).forEach((c) => {
      lines.push(
        [
          c.id,
          c.status,
          c.ruleName,
          anonymize ? maskId(c.sku) : c.sku,
          anonymize ? maskId(c.fnsku) : c.fnsku,
          anonymize ? maskId(c.asin) : c.asin,
          c.eventDate,
          c.deadlineDate,
          c.daysLeft,
          c.fc,
          anonymize ? maskId(c.referenceId) : c.referenceId,
          c.units,
          c.unitValue.toFixed(2),
          c.amount.toFixed(2),
          c.valuationSource,
          c.evidence,
        ]
          .map(csvEscape)
          .join(',')
      );
    });
    return lines.join('\n');
  }

  // ---- 10. Built-In Realistic 90-Day Sample Dataset ("Kestrel Goods" — 8 US FBA SKUs) ----
  // Anchored to reference date 2026-12-05 so urgency windows & penny math are 100% deterministic.
  const SAMPLE_AS_OF_DATE = '2026-12-05';

  function buildSampleSkuMaster() {
    const list = [
      {
        sku: 'KG-BOTTLE-32-BLK',
        fnsku: 'X003K9M2A1',
        asin: 'B0D8K3M9P1',
        title: 'Kestrel 32oz Insulated Titanium Bottle — Matte Black',
        manufacturingCost: 11.40,
        cogsVerified: true,
        invoiceRef: 'INV-SZ-2026-8841',
        retailPrice: 38.99,
        specL: 10.2,
        specW: 3.6,
        specH: 3.6,
        specWeightLb: 0.92,
        units90d: 0, // Auto-computed from Inventory Ledger Shipments!
      },
      {
        sku: 'KG-MAT-SILICONE-2PK',
        fnsku: 'X003K9M2B2',
        asin: 'B0D8K3M9P2',
        title: 'Kestrel Countertop Silicone Drying Mat (2-Pack)',
        manufacturingCost: 6.20,
        cogsVerified: true,
        invoiceRef: 'INV-SZ-2026-8841',
        retailPrice: 22.99,
        specL: 13.8,
        specW: 9.5,
        specH: 0.70, // Small Standard (<= 0.75") — Cubiscan wrongly scanned 0.95" -> Large Standard!
        specWeightLb: 0.68,
        units90d: 0,
      },
      {
        sku: 'KG-PRESS-COFFEE-34',
        fnsku: 'X003K9M2C3',
        asin: 'B0D8K3M9P3',
        title: 'Kestrel Double-Wall Stainless French Press 34oz',
        manufacturingCost: 14.80,
        cogsVerified: true,
        invoiceRef: 'INV-NB-2026-4102',
        retailPrice: 44.95,
        specL: 10.6,
        specW: 8.1,
        specH: 7.6, // Large Standard (<= 18x14x8") — Cubiscan wrongly scanned 11.1x8.6x8.4" (shortest > 8") -> Small Bulky!
        specWeightLb: 2.35,
        units90d: 0,
      },
      {
        sku: 'KG-KNIFE-ROLL-8SL',
        fnsku: 'X003K9M2D4',
        asin: 'B0D8K3M9P4',
        title: 'Kestrel Waxed Canvas Chef Knife Roll (8-Slot)',
        manufacturingCost: 12.60,
        cogsVerified: true,
        invoiceRef: 'INV-NB-2026-4102',
        retailPrice: 42.00,
        specL: 14.5,
        specW: 6.2,
        specH: 2.8,
        specWeightLb: 1.15,
        units90d: 0,
      },
      {
        sku: 'KG-SPICE-JARS-12',
        fnsku: 'X003K9M2E5',
        asin: 'B0D8K3M9P5',
        title: 'Kestrel Glass Spice Jar Set with Bamboo Lids (12-Pack)',
        manufacturingCost: 9.75,
        cogsVerified: true,
        invoiceRef: 'INV-SZ-2026-8841',
        retailPrice: 31.99,
        specL: 11.4,
        specW: 8.6,
        specH: 5.2,
        specWeightLb: 3.10,
        units90d: 0,
      },
      {
        sku: 'KG-FILTER-MESH-4PK',
        fnsku: 'X003K9M2F6',
        asin: 'B0D8K3M9P6',
        title: 'Kestrel Stainless Pour-Over Mesh Filter (4-Pack)',
        manufacturingCost: 3.45,
        cogsVerified: true,
        invoiceRef: 'INV-NB-2026-4102',
        retailPrice: 14.99,
        specL: 6.8,
        specW: 6.2,
        specH: 0.65,
        specWeightLb: 0.32,
        units90d: 0,
      },
      {
        sku: 'KG-WALL-PEG-26IN',
        fnsku: 'X003K9M2G7',
        asin: 'B0D8K3M9P7',
        title: 'Kestrel Modular Steel Wall Pegboard Panel (26" × 26")',
        manufacturingCost: 18.50,
        cogsVerified: true,
        invoiceRef: 'INV-NB-2026-4102',
        retailPrice: 64.99,
        specL: 28.0,
        specW: 26.2, // >= 25" median & < 4" shortest -> Triggers Jan 15, 2027 Flat Product Handling Fee!
        specH: 2.8,
        specWeightLb: 6.40,
        units90d: 0,
      },
      {
        sku: 'KG-THERM-PRO-DIG',
        fnsku: 'X003K9M2H8',
        asin: 'B0D8K3M9P8',
        title: 'Kestrel Instant-Read Digital Meat Thermometer',
        manufacturingCost: 7.90,
        cogsVerified: true,
        invoiceRef: 'INV-SZ-2026-8841',
        retailPrice: 27.99,
        specL: 7.5,
        specW: 2.4,
        specH: 0.72,
        specWeightLb: 0.28,
        units90d: 0,
      },
    ];
    const map = {};
    list.forEach((x) => {
      map[x.sku] = x;
    });
    return map;
  }

  function buildSampleInventoryLedgerCSV() {
    const header = 'Date,FNSKU,ASIN,MSKU,Title,Disposition,Event Type,Reference ID,Quantity,Fulfillment Center,Reason,Country';
    const rows = [
      // 90-day outbound Shipments rows (auto-feeds Cubiscan 90-day volume!)
      '10/01/2026,X003K9M2B2,B0D8K3M9P2,KG-MAT-SILICONE-2PK,"Kestrel Countertop Silicone Drying Mat (2-Pack)",SELLABLE,Shipments,SHP-OCT-B2,-215,ONT8,,US',
      '11/01/2026,X003K9M2B2,B0D8K3M9P2,KG-MAT-SILICONE-2PK,"Kestrel Countertop Silicone Drying Mat (2-Pack)",SELLABLE,Shipments,SHP-NOV-B2,-280,DFW7,,US',
      '12/01/2026,X003K9M2B2,B0D8K3M9P2,KG-MAT-SILICONE-2PK,"Kestrel Countertop Silicone Drying Mat (2-Pack)",SELLABLE,Shipments,SHP-DEC-B2,-185,CLT2,,US',
      '10/01/2026,X003K9M2C3,B0D8K3M9P3,KG-PRESS-COFFEE-34,"Kestrel Double-Wall Stainless French Press 34oz",SELLABLE,Shipments,SHP-OCT-C3,-95,ONT8,,US',
      '11/01/2026,X003K9M2C3,B0D8K3M9P3,KG-PRESS-COFFEE-34,"Kestrel Double-Wall Stainless French Press 34oz",SELLABLE,Shipments,SHP-NOV-C3,-120,CLT2,,US',
      '12/01/2026,X003K9M2C3,B0D8K3M9P3,KG-PRESS-COFFEE-34,"Kestrel Double-Wall Stainless French Press 34oz",SELLABLE,Shipments,SHP-DEC-C3,-75,DFW7,,US',
      '11/01/2026,X003K9M2G7,B0D8K3M9P7,KG-WALL-PEG-26IN,"Kestrel Modular Steel Wall Pegboard Panel (26"" x 26"")",SELLABLE,Shipments,SHP-NOV-G7,-140,IND9,,US',
      '11/01/2026,X003K9M2A1,B0D8K3M9P1,KG-BOTTLE-32-BLK,"Kestrel 32oz Insulated Titanium Bottle — Matte Black",SELLABLE,Shipments,SHP-NOV-A1,-420,ONT8,,US',

      // Harmless disposition transfers (K/H -> P) — MUST be ignored by engine (zero false positives)
      '11/10/2026,X003K9M2A1,B0D8K3M9P1,KG-BOTTLE-32-BLK,"Kestrel 32oz Insulated Titanium Bottle — Matte Black",CUSTOMER_DAMAGED,Adjustments,ADJ-TRF-101,-3,ONT8,H,US',
      '11/10/2026,X003K9M2A1,B0D8K3M9P1,KG-BOTTLE-32-BLK,"Kestrel 32oz Insulated Titanium Bottle — Matte Black",WAREHOUSE_DAMAGED,Adjustments,ADJ-TRF-101,3,ONT8,P,US',
      '11/12/2026,X003K9M2E5,B0D8K3M9P5,KG-SPICE-JARS-12,"Kestrel Glass Spice Jar Set with Bamboo Lids (12-Pack)",DEFECTIVE,Adjustments,ADJ-TRF-102,-2,CLT2,K,US',
      '11/12/2026,X003K9M2E5,B0D8K3M9P5,KG-SPICE-JARS-12,"Kestrel Glass Spice Jar Set with Bamboo Lids (12-Pack)",WAREHOUSE_DAMAGED,Adjustments,ADJ-TRF-102,2,CLT2,P,US',

      // SKU A1 (Bottle): 18 misplaced on 10/11 (55d old -> 5d left URGENT), 10 misplaced on 11/04 (31d old -> 29d left OPEN), 4 Found (F), 6 already reimbursed in Reimbursements CSV -> Net 8 urgent + 10 open!
      '10/11/2026,X003K9M2A1,B0D8K3M9P1,KG-BOTTLE-32-BLK,"Kestrel 32oz Insulated Titanium Bottle — Matte Black",SELLABLE,Adjustments,ADJ-904112,-18,ONT8,M,US',
      '10/22/2026,X003K9M2A1,B0D8K3M9P1,KG-BOTTLE-32-BLK,"Kestrel 32oz Insulated Titanium Bottle — Matte Black",SELLABLE,Adjustments,ADJ-904889,4,ONT8,F,US',
      '11/04/2026,X003K9M2A1,B0D8K3M9P1,KG-BOTTLE-32-BLK,"Kestrel 32oz Insulated Titanium Bottle — Matte Black",SELLABLE,Adjustments,ADJ-918204,-10,LGB8,M,US',

      // SKU C3 (French Press): 14 warehouse damaged (Code E) on 10/14 (52d old -> 8d left URGENT), 4 already reimbursed -> Net 10 urgent!
      '10/14/2026,X003K9M2C3,B0D8K3M9P3,KG-PRESS-COFFEE-34,"Kestrel Double-Wall Stainless French Press 34oz",SELLABLE,Adjustments,ADJ-905310,-14,DFW7,E,US',

      // SKU D4 (Knife Roll): 12 misplaced on 10/28 (38d old -> 22d left OPEN), 0 found/reimbursed
      '10/28/2026,X003K9M2D4,B0D8K3M9P4,KG-KNIFE-ROLL-8SL,"Kestrel Waxed Canvas Chef Knife Roll (8-Slot)",SELLABLE,Adjustments,ADJ-911408,-12,CLT2,M,US',

      // SKU E5 (Spice Jars): 20 warehouse damaged (Code E) on 11/14 (21d old -> 39d left OPEN), 5 already reimbursed -> Net 15 open!
      '11/14/2026,X003K9M2E5,B0D8K3M9P5,KG-SPICE-JARS-12,"Kestrel Glass Spice Jar Set with Bamboo Lids (12-Pack)",SELLABLE,Adjustments,ADJ-924511,-20,MDW2,E,US',

      // SKU G7 (Wall Pegboard): 6 destroyed/disposed while SELLABLE (Code D) on 10/16 (50d old -> 10d left URGENT)
      '10/16/2026,X003K9M2G7,B0D8K3M9P7,KG-WALL-PEG-26IN,"Kestrel Modular Steel Wall Pegboard Panel (26"" x 26"")",SELLABLE,Adjustments,ADJ-906772,-6,IND9,D,US',

      // SKU H8 (Thermometer): 9 misplaced on 09/18 (78d old -> EXPIRED by 18d! Honest exclusion from Recoverable Now)
      '09/18/2026,X003K9M2H8,B0D8K3M9P8,KG-THERM-PRO-DIG,"Kestrel Instant-Read Digital Meat Thermometer",SELLABLE,Adjustments,ADJ-882104,-9,PHX6,M,US',
    ];
    return [header].concat(rows).join('\n');
  }

  function buildSampleReimbursementsCSV() {
    const header =
      'approval-date,reimbursement-id,case-id,amazon-order-id,reason,sku,fnsku,asin,product-name,condition,currency-unit,amount-per-unit,amount-total,quantity-reimbursed-cash,quantity-reimbursed-inventory,quantity-reimbursed-total';
    const rows = [
      // SKU A1: 6 units auto-reimbursed on 10/25 (41d old -> 19d left in 60d dispute window) at lowball $5.10 vs $11.40 COGS! Gap = $6.30 * 6 = $37.80
      '2026-10-25T14:22:00Z,1884102931,,,Lost:Warehouse,KG-BOTTLE-32-BLK,X003K9M2A1,B0D8K3M9P1,"Kestrel 32oz Insulated Titanium Bottle — Matte Black",New,USD,5.10,30.60,6,0,6',
      // SKU A1: Additional earlier auto-reimbursement on 10/12 (54d old -> 6d left URGENT) for 12 units (inbound/other loss) at $5.10 vs $11.40! Wait: use order/inbound or separate SKU so WH netting stays clean!
      // Let's keep WH netting exact: C3 has 4 units paid on 10/18 (48d old -> 12d left URGENT) at $6.40 vs $14.80 COGS! Gap = $8.40 * 4 = $33.60
      '2026-10-18T09:11:00Z,1881920442,,,Damaged:Warehouse,KG-PRESS-COFFEE-34,X003K9M2C3,B0D8K3M9P3,"Kestrel Double-Wall Stainless French Press 34oz",New,USD,6.40,25.60,4,0,4',
      // SKU E5: 5 units paid on 11/19 (16d old -> 44d left OPEN) at $4.25 vs $9.75 COGS! Gap = $5.50 * 5 = $27.50
      '2026-11-19T18:05:00Z,1899201844,,,Damaged:Warehouse,KG-SPICE-JARS-12,X003K9M2E5,B0D8K3M9P5,"Kestrel Glass Spice Jar Set with Bamboo Lids (12-Pack)",New,USD,4.25,21.25,5,0,5',
      // SKU B2 (Mat): 22 units paid via inbound shortage on 11/02 (33d old -> 27d left OPEN) at $2.85 vs $6.20 COGS! Gap = $3.35 * 22 = $73.70
      '2026-11-02T11:30:00Z,1891044291,15829104421,,Missing From Inbound,KG-MAT-SILICONE-2PK,X003K9M2B2,B0D8K3M9P2,"Kestrel Countertop Silicone Drying Mat (2-Pack)",New,USD,2.85,62.70,22,0,22',
      // SKU G7 (Wall Pegboard): 15 units paid on 10/14 (52d old -> 8d left URGENT) for inbound shortage at $8.10 vs $18.50 COGS! Gap = $10.40 * 15 = $156.00
      '2026-10-14T16:40:00Z,1879440120,15780129341,,Lost:Inbound,KG-WALL-PEG-26IN,X003K9M2G7,B0D8K3M9P7,"Kestrel Modular Steel Wall Pegboard Panel (26"" x 26"")",New,USD,8.10,121.50,15,0,15',
      // SKU D4 (Knife Roll): 18 units paid on 09/20 (76d old -> EXPIRED 16d ago, still flags IDR Portal Fix!) at $5.60 vs $12.60 COGS!
      '2026-09-20T10:15:00Z,1862190441,,,Lost:Inbound,KG-KNIFE-ROLL-8SL,X003K9M2D4,B0D8K3M9P4,"Kestrel Waxed Canvas Chef Knife Roll (8-Slot)",New,USD,5.60,100.80,18,0,18',
      // Customer Return Order already reimbursed (MUST net out in Customer Returns report — zero false positive!)
      '2026-11-08T12:00:00Z,1894011220,,114-8820194-5510293,CustomerReturn,KG-BOTTLE-32-BLK,X003K9M2A1,B0D8K3M9P1,"Kestrel 32oz Insulated Titanium Bottle — Matte Black",New,USD,29.85,29.85,1,0,1',
      // Properly valued SKU F6 (Filter Mesh) — paid $3.35 vs $3.45 COGS (<$0.50 & <8% gap -> NOT flagged!)
      '2026-11-22T08:45:00Z,1902184991,,,Damaged:Warehouse,KG-FILTER-MESH-4PK,X003K9M2F6,B0D8K3M9P6,"Kestrel Stainless Pour-Over Mesh Filter (4-Pack)",New,USD,3.35,10.05,3,0,3',
    ];
    return [header].concat(rows).join('\n');
  }

  function buildSampleCustomerReturnsCSV() {
    const header =
      'return-date,order-id,sku,asin,fnsku,product-name,quantity,fulfillment-center-id,detailed-disposition,reason,status,license-plate-number,refund-amount';
    const rows = [
      // URGENT (111d old -> 9d left before day 120): Unreturned Bottle refund (2 units)
      '2026-08-16T15:10:00Z,112-4901823-7741022,KG-BOTTLE-32-BLK,B0D8K3M9P1,X003K9M2A1,"Kestrel 32oz Insulated Titanium Bottle — Matte Black",2,ONT8,NOT_RETURNED,ORDERED_WRONG_ITEM,Unit not returned,,77.98',
      // URGENT (114d old -> 6d left before day 120): Unreturned French Press refund (1 unit)
      '2026-08-13T11:45:00Z,113-7782910-1920481,KG-PRESS-COFFEE-34,B0D8K3M9P3,X003K9M2C3,"Kestrel Double-Wall Stainless French Press 34oz",1,DFW7,NOT_RETURNED,NO_REASON_GIVEN,Unit not returned,,44.95',
      // OPEN (79d old -> 41d left): Unreturned Wall Pegboard (2 units)
      '2026-09-17T09:20:00Z,114-3091844-8831204,KG-WALL-PEG-26IN,B0D8K3M9P7,X003K9M2G7,"Kestrel Modular Steel Wall Pegboard Panel (26"" x 26"")",2,IND9,NOT_RETURNED,UNWANTED_ITEM,Unit not returned,,129.98',
      // OPEN (70d old -> 50d left): Unreturned Knife Roll (2 units)
      '2026-09-26T19:05:00Z,111-6620194-2284910,KG-KNIFE-ROLL-8SL,B0D8K3M9P4,X003K9M2D4,"Kestrel Waxed Canvas Chef Knife Roll (8-Slot)",2,CLT2,NOT_RETURNED,NOT_COMPATIBLE,Unit not returned,,84.00',
      // OPEN (34d old -> 26d left in 60d damaged-return window): Carrier-Damaged Spice Jars (3 units)
      '2026-11-01T14:30:00Z,113-9021844-6620191,KG-SPICE-JARS-12,B0D8K3M9P5,X003K9M2E5,"Kestrel Glass Spice Jar Set with Bamboo Lids (12-Pack)",3,MDW2,CARRIER_DAMAGED,DAMAGED_BY_CARRIER,Reimbursed? Pending,LPNRR8821904,95.97',
      // WAIT_WINDOW (43d old -> Opens in 17d): Too early (<60d US rule)! Must NOT claim yet
      '2026-10-23T10:15:00Z,114-5182044-9012834,KG-PRESS-COFFEE-34,B0D8K3M9P3,X003K9M2C3,"Kestrel Double-Wall Stainless French Press 34oz",1,ONT8,NOT_RETURNED,UNWANTED_ITEM,Unit not returned,,44.95',
      // WAIT_WINDOW (51d old -> Opens in 9d): Too early (<60d US rule, though open in CA/UK/AU 45–105d)!
      '2026-10-15T16:50:00Z,112-8812093-4410922,KG-BOTTLE-32-BLK,B0D8K3M9P1,X003K9M2A1,"Kestrel 32oz Insulated Titanium Bottle — Matte Black",1,CLT2,NOT_RETURNED,NO_REASON_GIVEN,Unit not returned,,38.99',
      // ALREADY REIMBURSED (Order 114-8820194-5510293 matches Reimbursements CSV -> MUST be netted to $0!)
      '2026-09-20T12:15:00Z,114-8820194-5510293,KG-BOTTLE-32-BLK,B0D8K3M9P1,X003K9M2A1,"Kestrel 32oz Insulated Titanium Bottle — Matte Black",1,ONT8,NOT_RETURNED,UNWANTED_ITEM,Unit not returned,,38.99',
      // SELLABLE NORMAL RETURN (returned cleanly -> MUST be ignored!)
      '2026-10-18T11:00:00Z,111-1122334-5566778,KG-THERM-PRO-DIG,B0D8K3M9P8,X003K9M2H8,"Kestrel Instant-Read Digital Meat Thermometer",1,PHX6,SELLABLE,UNWANTED_ITEM,Unit returned to inventory,LPNRR1102938,27.99',
      // EXPIRED (133d old -> 13d past day 120 US cutoff -> honestly excluded from Recoverable Now!)
      '2026-07-25T08:40:00Z,112-1920481-3349102,KG-KNIFE-ROLL-8SL,B0D8K3M9P4,X003K9M2D4,"Kestrel Waxed Canvas Chef Knife Roll (8-Slot)",1,CLT2,NOT_RETURNED,ORDERED_WRONG_ITEM,Unit not returned,,42.00',
    ];
    return [header].concat(rows).join('\n');
  }

  function buildSampleFeePreviewCSV() {
    const header =
      'sku,fnsku,asin,product-name,your-price,longest-side,median-side,shortest-side,length-and-girth,unit-of-dimension,item-package-weight,unit-of-weight,product-size-tier,expected-fulfillment-fee-per-unit,units-sold-90d';
    const rows = [
      // Normal: Bottle matches spec cleanly
      'KG-BOTTLE-32-BLK,X003K9M2A1,B0D8K3M9P1,"Kestrel 32oz Insulated Titanium Bottle — Matte Black",38.99,10.2,3.6,3.6,24.6,inches,0.92,pounds,Large Standard,4.55,420',
      // OVERCHARGED #1: Silicone Mat polybag puffed by Cubiscan from 0.70" -> 0.96" -> jumped Small Standard ($3.60) to Large Standard ($4.20) = $0.60/unit × 680 units (from Ledger!) = $408.00!
      'KG-MAT-SILICONE-2PK,X003K9M2B2,B0D8K3M9P2,"Kestrel Countertop Silicone Drying Mat (2-Pack)",22.99,14.1,9.7,0.96,35.42,inches,0.72,pounds,Large Standard,4.20,680',
      // OVERCHARGED #2: French Press box scanned at 11.1" × 8.6" × 8.4" (shortest side > 8.0"!) vs 10.6" × 8.1" × 7.6" actual -> jumped Large Standard ($6.97+) to Small Bulky ($11.51) across 290 units!
      'KG-PRESS-COFFEE-34,X003K9M2C3,B0D8K3M9P3,"Kestrel Double-Wall Stainless French Press 34oz",44.95,11.1,8.6,8.4,45.1,inches,2.45,pounds,Small Bulky,11.51,290',
      // Normal: Knife Roll
      'KG-KNIFE-ROLL-8SL,X003K9M2D4,B0D8K3M9P4,"Kestrel Waxed Canvas Chef Knife Roll (8-Slot)",42.00,14.6,6.3,2.9,33.0,inches,1.18,pounds,Large Standard,4.99,190',
      // Normal: Spice Jars
      'KG-SPICE-JARS-12,X003K9M2E5,B0D8K3M9P5,"Kestrel Glass Spice Jar Set with Bamboo Lids (12-Pack)",31.99,11.5,8.6,5.2,39.1,inches,3.12,pounds,Large Standard,7.05,240',
      // Normal: Filter Mesh
      'KG-FILTER-MESH-4PK,X003K9M2F6,B0D8K3M9P6,"Kestrel Stainless Pour-Over Mesh Filter (4-Pack)",14.99,6.8,6.2,0.65,20.5,inches,0.32,pounds,Small Standard,3.34,310',
      // 2027 FLAT PRODUCT HANDLING FEE RISK: 28.0" × 26.2" × 2.8" (shortest < 4" & median >= 25")!
      'KG-WALL-PEG-26IN,X003K9M2G7,B0D8K3M9P7,"Kestrel Modular Steel Wall Pegboard Panel (26"" x 26"")",64.99,28.0,26.2,2.8,86.0,inches,6.40,pounds,Small Bulky,15.49,140',
      // Normal: Thermometer
      'KG-THERM-PRO-DIG,X003K9M2H8,B0D8K3M9P8,"Kestrel Instant-Read Digital Meat Thermometer",27.99,7.5,2.4,0.72,13.74,inches,0.28,pounds,Small Standard,3.34,265',
    ];
    return [header].concat(rows).join('\n');
  }

  function buildSampleCogsCSV() {
    const header =
      'sku,fnsku,asin,title,manufacturing_cost,retail_price,spec_longest_in,spec_median_in,spec_shortest_in,spec_weight_lb,invoice_ref';
    const map = buildSampleSkuMaster();
    const rows = Object.values(map).map((s) =>
      [
        s.sku,
        s.fnsku,
        s.asin,
        s.title,
        s.manufacturingCost.toFixed(2),
        s.retailPrice.toFixed(2),
        s.specL,
        s.specW,
        s.specH,
        s.specWeightLb,
        s.invoiceRef,
      ]
        .map(csvEscape)
        .join(',')
    );
    return [header].concat(rows).join('\n');
  }

  function buildSampleInvoiceText() {
    return [
      'COMMERCIAL MANUFACTURING INVOICE',
      'Supplier: ShenZhen Precision Houseware Co., Ltd.',
      'Invoice Number: INV-SZ-2026-8841',
      'Date: 2026-09-12   Incoterms: EXW Shenzhen (Manufacturing Cost Only)',
      '------------------------------------------------------------------------',
      'SKU                  | ASIN       | Qty  | Unit Cost | Line Total',
      'KG-BOTTLE-32-BLK     | B0D8K3M9P1 | 1200 | $11.40    | $13,680.00',
      'KG-MAT-SILICONE-2PK  | B0D8K3M9P2 | 2000 | $6.20     | $12,400.00',
      'KG-SPICE-JARS-12     | B0D8K3M9P5 | 1000 | $9.75     | $9,750.00',
      'KG-THERM-PRO-DIG     | B0D8K3M9P8 | 1500 | $7.90     | $11,850.00',
      '------------------------------------------------------------------------',
      'Ocean Freight (Shenzhen -> Los Angeles)                $2,840.00',
      'US Customs Duty & Brokerage Fee                        $1,490.00',
      'FNSKU Polybag Prep & Carton Labeling Fee                 $420.00',
      'Grand Total Due                                       $52,430.00',
    ].join('\n');
  }

  function buildSampleDataset() {
    return {
      asOfDate: SAMPLE_AS_OF_DATE,
      files: {
        inventory_ledger: buildSampleInventoryLedgerCSV(),
        reimbursements: buildSampleReimbursementsCSV(),
        customer_returns: buildSampleCustomerReturnsCSV(),
        fee_preview: buildSampleFeePreviewCSV(),
        sku_master_csv: buildSampleCogsCSV(),
        sample_invoice_txt: buildSampleInvoiceText(),
      },
      skuMasterMap: buildSampleSkuMaster(),
    };
  }

  // ---- 11. SKU Master CSV Parser ----
  function parseSkuMasterRows(rows) {
    const map = {};
    (rows || []).forEach((r) => {
      const sku = normKey(pickField(r, ['sku', 'msku', 'Merchant SKU', 'SKU']));
      if (!sku) return;
      map[sku] = {
        sku,
        fnsku: normKey(pickField(r, ['fnsku', 'FNSKU'])),
        asin: normKey(pickField(r, ['asin', 'ASIN'])),
        title: String(pickField(r, ['title', 'product-name', 'Product Name'])).trim(),
        manufacturingCost: parseMoney(
          pickField(r, ['manufacturing_cost', 'Manufacturing Cost', 'sourcing_cost', 'Sourcing Cost', 'cogs', 'COGS', 'unit_cost'])
        ),
        cogsVerified: true,
        invoiceRef: String(pickField(r, ['invoice_ref', 'Invoice Ref', 'invoice'])).trim(),
        retailPrice: parseMoney(pickField(r, ['retail_price', 'your-price', 'price'])),
        specL: parseNumber(pickField(r, ['spec_longest_in', 'verified_length', 'longest', 'length']), 0),
        specW: parseNumber(pickField(r, ['spec_median_in', 'verified_width', 'median', 'width']), 0),
        specH: parseNumber(pickField(r, ['spec_shortest_in', 'verified_height', 'shortest', 'height']), 0),
        specWeightLb: parseNumber(pickField(r, ['spec_weight_lb', 'verified_weight', 'weight_lb', 'weight']), 0),
        units90d: parseNumber(pickField(r, ['units_90d', 'units-sold-90d']), 0),
      };
    });
    return map;
  }

  return {
    DEFAULT_CONFIG,
    SAMPLE_AS_OF_DATE,
    LEDGER_REASON_META,
    round2,
    parseDelimited,
    parseMoney,
    parseNumber,
    parseDateISO,
    daysBetween,
    addDays,
    detectReportType,
    classifyLedgerReason,
    toInches,
    toPounds,
    evaluateFbaSizeTier,
    parseSupplierInvoiceText,
    parseSkuMasterRows,
    runAudit,
    buildCaseTickets,
    formatCaseDraft,
    generateIDRCsv,
    generateAuditCsv,
    maskId,
    buildSampleDataset,
    buildSampleSkuMaster,
    buildSampleInventoryLedgerCSV,
    buildSampleReimbursementsCSV,
    buildSampleCustomerReturnsCSV,
    buildSampleFeePreviewCSV,
    buildSampleCogsCSV,
    buildSampleInvoiceText,
  };
});
