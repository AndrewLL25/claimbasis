#!/usr/bin/env node
'use strict';

const assert = require('assert');
const path = require('path');
const eng = require(path.join(__dirname, 'engine.js'));

// 1. Delimited parser: CSV + Amazon Seller Central TSV (.txt) + preamble skipping
const tsvText = [
  'Report Generated: 2026-12-05',
  'Date\tFNSKU\tASIN\tMSKU\tTitle\tDisposition\tEvent Type\tReference ID\tQuantity\tFulfillment Center\tReason\tCountry',
  '11/10/2026\tX001TEST01\tB0TEST0001\tSKU-TSV-1\t"Test Widget, Pro"\tSELLABLE\tAdjustments\tREF-1\t-4\tONT8\tM\tUS',
].join('\n');
const tsvParsed = eng.parseDelimited(tsvText);
assert.strictEqual(tsvParsed.delimiter, '\t', 'Auto-detect TSV tab delimiter');
assert.strictEqual(tsvParsed.rows.length, 1, 'Skip 1-column preamble and parse TSV row');
assert.strictEqual(tsvParsed.rows[0].Title, 'Test Widget, Pro', 'Preserve quoted comma inside TSV');
assert.strictEqual(eng.detectReportType(tsvParsed.headers).type, 'inventory_ledger', 'Classify Inventory Ledger');

// 2. Smart report auto-classifier across all 5 file types
const sample = eng.buildSampleDataset();
const ledgerParsed = eng.parseDelimited(sample.files.inventory_ledger);
const reimbParsed = eng.parseDelimited(sample.files.reimbursements);
const retParsed = eng.parseDelimited(sample.files.customer_returns);
const feeParsed = eng.parseDelimited(sample.files.fee_preview);
const cogsParsed = eng.parseDelimited(sample.files.sku_master_csv);

assert.strictEqual(eng.detectReportType(ledgerParsed.headers).type, 'inventory_ledger');
assert.strictEqual(eng.detectReportType(reimbParsed.headers).type, 'reimbursements');
assert.strictEqual(eng.detectReportType(retParsed.headers).type, 'customer_returns');
assert.strictEqual(eng.detectReportType(feeParsed.headers).type, 'fee_preview');
assert.strictEqual(eng.detectReportType(cogsParsed.headers).type, 'sku_master');

// 3. Local Supplier Invoice Parser (separates factory COGS vs excluded freight/duty/prep)
const invParsed = eng.parseSupplierInvoiceText(sample.files.sample_invoice_txt);
assert.strictEqual(invParsed.invoiceNumber, 'INV-SZ-2026-8841', 'Extract invoice number');
assert.strictEqual(invParsed.items.length, 4, 'Extract 4 SKU manufacturing cost lines');
assert.strictEqual(invParsed.items[0].sku, 'KG-BOTTLE-32-BLK');
assert.strictEqual(invParsed.items[0].manufacturingCost, 11.40);
assert.ok(invParsed.excludedLines.length >= 3, 'Exclude ocean freight, customs duty, prep fee from manufacturing cost');

// 4. 2026–2027 US FBA Size Tier & Flat Product Handling Fee Check
const smallStd = eng.evaluateFbaSizeTier(13.8, 9.5, 0.70, 0.68, 22.99);
assert.strictEqual(smallStd.tier, 'Small Standard', '0.70 in height fits Small Standard');
const bumpedLargeStd = eng.evaluateFbaSizeTier(14.1, 9.7, 0.96, 0.72, 22.99);
assert.strictEqual(bumpedLargeStd.tier, 'Large Standard', '0.96 in height bumps into Large Standard');
assert.ok(bumpedLargeStd.estimatedFee > smallStd.estimatedFee, 'Large Standard fee exceeds Small Standard');

const largeStdBox = eng.evaluateFbaSizeTier(10.6, 8.1, 7.6, 2.35, 44.95);
assert.strictEqual(largeStdBox.tier, 'Large Standard', '7.6 in shortest side fits Large Standard');
const bumpedBulky = eng.evaluateFbaSizeTier(11.1, 8.6, 8.4, 2.45, 44.95);
assert.strictEqual(bumpedBulky.tier, 'Small Bulky', '8.4 in shortest side bumps into Small Bulky');

const flatPanel = eng.evaluateFbaSizeTier(28.0, 26.2, 2.8, 6.40, 64.99);
assert.strictEqual(flatPanel.tier, 'Small Bulky');
assert.strictEqual(flatPanel.flatProduct2027Risk, true, '28x26.2x2.8 must trigger Jan 15, 2027 Flat Product Handling Fee warning');

// 5. Full Sample Audit Reconciliation (Exact Penny Math & Zero False Positives)
const audit = eng.runAudit(
  {
    inventoryLedgerRows: ledgerParsed.rows,
    reimbursementRows: reimbParsed.rows,
    customerReturnRows: retParsed.rows,
    feePreviewRows: feeParsed.rows,
    skuMasterMap: eng.parseSkuMasterRows(cogsParsed.rows),
  },
  { asOfDate: sample.asOfDate }
);

const ruleSum = eng.round2(audit.ruleSummary.reduce((s, r) => s + r.amount, 0));
assert.strictEqual(
  ruleSum,
  audit.summary.recoverableNowTotal,
  `Exact penny reconciliation failed: ruleSum=${ruleSum} vs recoverableNowTotal=${audit.summary.recoverableNowTotal}`
);

// Verify ticket sum also reconciles to the exact penny!
const ticketSum = eng.round2(audit.tickets.reduce((s, t) => s + t.totalAmount, 0));
assert.strictEqual(
  ticketSum,
  audit.summary.recoverableNowTotal,
  `Ticket penny reconciliation failed: ticketSum=${ticketSum} vs recoverableNowTotal=${audit.summary.recoverableNowTotal}`
);

// Verify zero false positives on netted Found (F), already-reimbursed WH units, K/H/P transfers, already-reimbursed return order
assert.strictEqual(audit.summary.nettedFoundUnits, 4, 'Must net 4 Found (Code F) units on Bottle');
assert.strictEqual(audit.summary.nettedReimbursedWhUnits, 15, 'Must net 6+4+5=15 warehouse-reimbursed units (NOT inbound!)');
assert.strictEqual(audit.summary.ignoredTransferRows, 4, 'Must ignore 4 H/K/P disposition transfer rows');
assert.strictEqual(audit.summary.nettedReimbursedReturnOrders, 1, 'Must net 1 already-reimbursed return order');

// Verify Wait (<60d US) & Expired (>60d FC / >60d IDR / >120d US Return) are separated honestly from Recoverable Now
assert.strictEqual(audit.summary.waitWindowCount, 2, '2 customer returns under 60d US wait floor must be parked in WAIT_WINDOW');
assert.strictEqual(audit.summary.expiredCount, 3, '3 expired items (1 FC >60d, 1 IDR >60d, 1 Return >120d) excluded from Recoverable Now');
assert.ok(audit.summary.urgentCount >= 5, 'Must flag urgent claims expiring within <=14 days');
assert.strictEqual(audit.summary.cubiscanOverchargedCount, 2, 'Must catch exactly 2 Cubiscan size-tier overcharges');
assert.strictEqual(audit.summary.flat2027RiskCount, 1, 'Must flag 1 SKU with Jan 2027 Flat Product Handling Fee risk');
const usRetRule = audit.ruleSummary.find((r) => r.ruleId === 'RETURN_UNREIMBURSED');
assert.ok(usRetRule.label.includes('60–120d'), 'Default US return rule label must display 60–120d');
const usRetTicket = audit.tickets.find((t) => t.ruleId === 'RETURN_UNREIMBURSED');
assert.ok(usRetTicket && usRetTicket.body.includes('60–120 day'), 'Default US return ticket draft must cite 60–120 day window');

// Verify Cubiscan auto-pulled 90d units from Inventory Ledger Shipments (Mat = 215+280+185 = 680; Press = 95+120+75 = 290)
const matCubi = audit.cubiscanRows.find((r) => r.sku === 'KG-MAT-SILICONE-2PK');
const pressCubi = audit.cubiscanRows.find((r) => r.sku === 'KG-PRESS-COFFEE-34');
assert.strictEqual(matCubi.units90d, 680, 'Silicone Mat 90d volume auto-computed from Inventory Ledger');
assert.strictEqual(matCubi.units90dSource, 'Inventory Ledger');
assert.strictEqual(pressCubi.units90d, 290, 'French Press 90d volume auto-computed from Inventory Ledger');

// Verify strictly 1 MSKU per ticket
audit.tickets.forEach((t) => {
  const uniqueSkus = new Set(t.claims.map((c) => c.sku));
  assert.strictEqual(uniqueSkus.size, 1, `Ticket ${t.ticketId} must contain strictly 1 MSKU`);
  assert.ok(t.body.includes(t.sku), `Ticket ${t.ticketId} draft must reference MSKU ${t.sku}`);
  assert.ok(t.checklist.length >= 2, `Ticket ${t.ticketId} must include compliance checklist`);
});

// Verify IDR CSV & Audit CSV exporters (with anonymization check)
const idrCsv = eng.generateIDRCsv(audit.idrAuditRows);
assert.ok(idrCsv.includes('KG-BOTTLE-32-BLK') && idrCsv.includes('KG-WALL-PEG-26IN'), 'IDR CSV lists underpaid SKUs');
assert.ok(!idrCsv.includes('KG-FILTER-MESH-4PK'), 'IDR CSV must NOT flag properly valued Filter Mesh SKU');

const maskedCsv = eng.generateAuditCsv(audit.claims, true);
assert.ok(!maskedCsv.includes('KG-BOTTLE-32-BLK'), 'Anonymized audit CSV masks MSKUs');
assert.ok(maskedCsv.includes('****'), 'Anonymized audit CSV includes masked identifiers');

// Verify 25% GETIDA commission savings calculation
assert.strictEqual(
  audit.summary.getidaCommissionSaved,
  eng.round2(audit.summary.recoverableNowTotal * 0.25),
  '25% GETIDA commission savings exact match'
);

// Verify dynamic CA/UK/AU 45-105d override updates WAIT_WINDOW, labels, and ticket drafts without hardcoded 60-120d text
const intlAudit = eng.runAudit(
  {
    inventoryLedgerRows: ledgerParsed.rows,
    reimbursementRows: reimbParsed.rows,
    customerReturnRows: retParsed.rows,
    feePreviewRows: feeParsed.rows,
    skuMasterMap: eng.parseSkuMasterRows(cogsParsed.rows),
  },
  { asOfDate: sample.asOfDate, customerReturnMinDays: 45, customerReturnMaxDays: 105 }
);
const intlRetRule = intlAudit.ruleSummary.find((r) => r.ruleId === 'RETURN_UNREIMBURSED');
assert.ok(intlRetRule.label.includes('45–105d'), 'CA/UK/AU override rule label must dynamically render 45–105d');
assert.strictEqual(intlAudit.summary.waitWindowCount, 1, 'Under 45-105d override, Day-51 return opens while Day-43 stays in WAIT_WINDOW');
const intlRetTicket = intlAudit.tickets.find((t) => t.ruleId === 'RETURN_UNREIMBURSED');
assert.ok(intlRetTicket && intlRetTicket.body.includes('45–105 day'), 'CA/UK/AU override case draft must dynamically render 45–105 day');

// Verify manual 90d units override supersedes Inventory Ledger volume
const customSkuMaster = eng.parseSkuMasterRows(cogsParsed.rows);
customSkuMaster['KG-MAT-SILICONE-2PK'].units90d = 1000;
customSkuMaster['KG-MAT-SILICONE-2PK'].units90dOverride = true;
const overrideAudit = eng.runAudit(
  {
    inventoryLedgerRows: ledgerParsed.rows,
    reimbursementRows: reimbParsed.rows,
    customerReturnRows: retParsed.rows,
    feePreviewRows: feeParsed.rows,
    skuMasterMap: customSkuMaster,
  },
  { asOfDate: sample.asOfDate }
);
const overrideMat = overrideAudit.cubiscanRows.find((r) => r.sku === 'KG-MAT-SILICONE-2PK');
assert.strictEqual(overrideMat.units90d, 1000, 'Manual override must supersede ledger volume');
assert.strictEqual(overrideMat.units90dSource, 'Manual Override');
assert.strictEqual(
  eng.round2(overrideAudit.ruleSummary.reduce((s, r) => s + r.amount, 0)),
  overrideAudit.summary.recoverableNowTotal,
  'Override audit maintains exact penny reconciliation'
);

console.log('=== ClaimBasis Engine Regression Test Summary ===');
console.log(`Recoverable Now (Open Windows): $${audit.summary.recoverableNowTotal.toFixed(2)} (${audit.summary.actionableCount} items across ${audit.summary.ticketCount} 1-MSKU tickets)`);
console.log(`  - Urgent (<=14d left):        $${audit.summary.urgentTotal.toFixed(2)} (${audit.summary.urgentCount} items)`);
console.log(`  - Wait (<60d US return):      $${audit.summary.waitWindowTotal.toFixed(2)} (${audit.summary.waitWindowCount} items)`);
console.log(`  - Expired (Missed Leakage):   $${audit.summary.expiredLeakageTotal.toFixed(2)} (${audit.summary.expiredCount} items)`);
console.log(`  - Annual IDR + Cubiscan Save: $${audit.summary.totalAnnualUplift.toFixed(2)}/yr (IDR $${audit.summary.annualIdrUplift.toFixed(2)} + Cubiscan $${audit.summary.annualCubiscanUplift.toFixed(2)})`);
console.log(`  - 25% Agency Fee Saved:       $${audit.summary.getidaCommissionSaved.toFixed(2)}`);
console.log('Rule Breakdown:');
audit.ruleSummary.forEach((r) => {
  console.log(`  * ${r.label}: $${r.amount.toFixed(2)} (${r.count} items, ${r.units} units)`);
});
console.log('PASS: All ClaimBasis engine assertions, penny reconciliations, netting rules, dynamic US/Intl windows & 1-MSKU tickets verified OK.');
