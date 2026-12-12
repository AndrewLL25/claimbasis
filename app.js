(function () {
  'use strict';

  const E = window.ClaimBasisEngine;
  const $ = (id) => document.getElementById(id);

  // Live Formspree endpoint shared with Step 0 funnel (tagged [ClaimBasis] to separate leads cleanly)
  const FORMSPREE_ENDPOINT = 'https://formspree.io/f/moedbggo';

  // ---- Bilingual UI Dictionary (Default: English for r/FulfillmentByAmazon; 1-click 中文 toggle) ----
  const I18N = {
    en: {
      toggleBtn: '中文',
      privacyBadge: '100% Local in Browser · Zero Upload · 0% Commission',
      btnLoadDemo: 'Load 90-Day Sample',
      btnEarlyAccess: 'Early Access',
      heroTitle: 'Audit Your Amazon FBA Reimbursements & IDR Cost Gaps — Locally, With 0% Commission',
      heroSub:
        'Stop paying GETIDA or Seller Investigators 25% commissions and risking third-party SP-API bots. Drop your Seller Central CSV/TSV reports locally to catch 60-day FC losses, 60–120 day US unreturned refunds, lowball IDR manufacturing cost payouts, and Cubiscan fee overcharges — then copy compliant 1-Ticket-1-MSKU Seller Central drafts.',
      trust1:
        '<strong>Zero Upload, Zero TOS Risk:</strong> Pure browser-side JavaScript. No Seller Central user permissions, no automated bot filing, and zero server uploads.',
      trust2:
        '<strong>Post-2025 IDR Cost-Basis Recovery:</strong> Flags SKUs where Amazon\'s default estimate underpaid your real factory COGS — and exports a ready-to-upload IDR cost sheet.',
      trust3:
        '<strong>Exact Netting &amp; Tightened 2026 Windows:</strong> Nets Found (Code F) &amp; prior Reimbursements automatically, enforces US 60d / 60–120d / 90d cutoffs (editable for CA/UK/AU), and warns on Jan 2027 Flat/Overhang fees.',
      guideSummary: 'Where to export these 3–4 reports in Seller Central (takes ~60 seconds)',
      dropTitle: 'Drop Seller Central CSV / TSV Report(s) Here',
      dropMeta:
        'Select 1–5 files together — auto-detects Inventory Ledger, Reimbursements, Customer Returns, Fee Preview & SKU COGS CSV',
      btnChooseFiles: 'Choose Seller Central Files',
      sampleLabel: 'No reports handy? Run an instant 8-SKU FBA audit:',
      btnSampleRun: 'Load 90-Day FBA Sample',
      kpiRecoverable: 'Recoverable Now (Open Windows)',
      kpiUrgent: 'Expiring in ≤14 Days (Urgent)',
      kpiAnnual: 'Annual IDR + Cubiscan Uplift',
      kpiSaved: 'Kept vs. 25% Agency Commission',
      maskToggle: 'Mask SKU / ASIN / Order IDs',
      btnExportAudit: 'Export Audit CSV',
      chartWindowTitle: 'Claim Window Status & Urgency',
      chartModuleTitle: 'Recoverable Now by Audit Module',
      chartModuleSub: 'Exact penny reconciliation · zero double-counting',
      tabClaims: 'Claims Ledger',
      tabIdr: 'IDR Cost-Basis Audit',
      tabCubiscan: 'Cubiscan & 2026–27 Tiers',
      tabTickets: '1-Ticket-1-MSKU Queue',
    },
    zh: {
      toggleBtn: 'EN',
      privacyBadge: '100% 浏览器本地计算 · 零上传 · 0% 抽佣',
      btnLoadDemo: '加载 90 天示例数据',
      btnEarlyAccess: '预约内测',
      heroTitle: '亚马逊 FBA 零上传本地赔付体检与 IDR 制造成本缺口核查',
      heroSub:
        '拒绝 GETIDA 等代申诉机构 25% 高额抽佣与第三方 SP-API 机器人封号风险。在本地浏览器直接拖入 Seller Central 导出的 CSV/TSV 报表，秒级核对 60 天仓内丢损、60–120 天美国站未退回退款、IDR 制造成本低估差额及 Cubiscan 尺寸多收费，并生成合规「一票一 MSKU」人工申诉草稿。',
      trust1:
        '<strong>零上传、零账号风控：</strong>纯前端本地解析，无需授权店铺子账号或 SP-API，敏感销售与采购成本绝不离开本机。',
      trust2:
        '<strong>专治 2025 制造成本赔付新规（IDR）：</strong>比对亚马逊默认低估赔付 vs 真实出厂 COGS，标出 60 天内可追补差额并一键导出 IDR 上传清单。',
      trust3:
        '<strong>精准抵扣 + 2026 严苛窗口预警：</strong>自动冲抵 Found (F 码) 与历史已赔付数量防重复申诉，严控美国站 60 天 / 60–120 天 / 90 天死线（可改 CA/UK/AU 45–105 天）并预警 2027 扁平件新费。',
      guideSummary: '如何在 Seller Central 60 秒导出这 3–4 份 V2 报表？',
      dropTitle: '将 Seller Central CSV / TSV 报表拖入此处',
      dropMeta: '支持一次性多选 1–5 份文件 — 自动识别 Inventory Ledger、Reimbursements、Customer Returns、Fee Preview 及 COGS 表',
      btnChooseFiles: '选择本地报表文件',
      sampleLabel: '手头没有报表？一键体验 8 个 SKU 真实体检：',
      btnSampleRun: '一键加载 90 天示例体检',
      kpiRecoverable: '当前窗口可追回金额',
      kpiUrgent: '14 天内即将过期（紧急）',
      kpiAnnual: '修复 IDR + 尺寸年化增收',
      kpiSaved: '对比 25% 抽佣机构省下',
      maskToggle: '脱敏隐藏 SKU / ASIN / 订单号',
      btnExportAudit: '导出体检台账 CSV',
      chartWindowTitle: '申诉窗口期与紧迫度分布',
      chartModuleTitle: '各审计模块可追回金额拆解',
      chartModuleSub: '精确到分对账 · 零重复计算',
      tabClaims: '索赔明细台账',
      tabIdr: 'IDR 制造成本核查',
      tabCubiscan: 'Cubiscan 尺寸与费率',
      tabTickets: '一票一 MSKU 申诉包',
    },
  };

  // ---- Application State ----
  const state = {
    lang: 'en',
    datasets: {
      inventoryLedgerRows: [],
      reimbursementRows: [],
      customerReturnRows: [],
      feePreviewRows: [],
      skuMasterMap: {},
    },
    fileMeta: {
      inventory_ledger: null,
      reimbursements: null,
      customer_returns: null,
      fee_preview: null,
      sku_master: null,
    },
    rawHeadersBySlot: {},
    config: Object.assign({}, E.DEFAULT_CONFIG, { asOfDate: new Date().toISOString().slice(0, 10) }),
    audit: null,
    activeTab: 'claims',
    claimFilter: 'ACTIONABLE',
    claimSearch: '',
    anonymize: false,
    filedTicketKeys: new Set(),
  };

  function fmtUSD(n) {
    return '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function dispId(s) {
    if (!s) return '—';
    return state.anonymize ? E.maskId(s) : s;
  }

  // ---- Zero-Dependency Browser PDF Text Extractor (Uncompressed + FlateDecode) ----
  async function extractTextFromPdfBuffer(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const latin = new TextDecoder('latin1').decode(bytes);
    const chunks = [];

    function harvestOperators(str) {
      // Extract literal strings inside (...) followed by Tj or inside [...] TJ
      const tjMatches = str.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj/g);
      for (const m of tjMatches) {
        chunks.push(m[1].replace(/\\([()\\])/g, '$1'));
      }
      const tjArrMatches = str.matchAll(/\[([\s\S]*?)\]\s*TJ/g);
      for (const m of tjArrMatches) {
        const inner = Array.from(m[1].matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g))
          .map((x) => x[1].replace(/\\([()\\])/g, '$1'))
          .join('');
        if (inner.trim()) chunks.push(inner);
      }
    }

    harvestOperators(latin);

    // Attempt DecompressionStream inflate on FlateDecode streams in modern browsers
    if (typeof DecompressionStream !== 'undefined') {
      const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
      let match;
      while ((match = streamRegex.exec(latin)) !== null) {
        const startOffset = match.index + match[0].indexOf('\n') + 1;
        const endOffset = match.index + match[0].lastIndexOf('endstream');
        const slice = bytes.subarray(startOffset, endOffset);
        if (slice.length < 4) continue;
        try {
          const ds = new DecompressionStream('deflate');
          const writer = ds.writable.getWriter();
          writer.write(slice);
          writer.close();
          const outBuf = await new Response(ds.readable).arrayBuffer();
          const decoded = new TextDecoder('latin1').decode(new Uint8Array(outBuf));
          harvestOperators(decoded);
        } catch (_) {
          // Skip non-zlib streams silently
        }
      }
    }
    return chunks.join('\n');
  }

  // ---- Language Switching ----
  function applyLanguage() {
    const dict = I18N[state.lang];
    $('btn-lang-toggle').textContent = dict.toggleBtn;
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const key = el.getAttribute('data-i18n');
      if (dict[key]) el.innerHTML = dict[key];
    });
  }

  // ---- File Ingestion (Unified Multi-Report Smart Router) ----
  async function ingestFiles(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    let loadedAnyReport = false;
    const unknownNames = [];

    for (const file of files) {
      if (/\.pdf$/i.test(file.name)) {
        const buf = await file.arrayBuffer();
        const extracted = await extractTextFromPdfBuffer(buf);
        if (extracted.trim().length > 10) {
          applyInvoiceText(extracted, file.name);
        } else {
          openInvoiceExtractorWithNotice(
            `PDF "${file.name}" appears to be a scanned image. Paste the invoice SKU/cost text below to apply COGS locally.`
          );
        }
        continue;
      }

      const text = await file.text();
      const parsed = E.parseDelimited(text);
      const detected = E.detectReportType(parsed.headers);

      if (detected.type === 'inventory_ledger') {
        state.datasets.inventoryLedgerRows = parsed.rows;
        state.fileMeta.inventory_ledger = { name: file.name, count: parsed.rows.length };
        state.rawHeadersBySlot.inventory_ledger = parsed.headers;
        loadedAnyReport = true;
      } else if (detected.type === 'reimbursements') {
        state.datasets.reimbursementRows = parsed.rows;
        state.fileMeta.reimbursements = { name: file.name, count: parsed.rows.length };
        state.rawHeadersBySlot.reimbursements = parsed.headers;
        loadedAnyReport = true;
      } else if (detected.type === 'customer_returns') {
        state.datasets.customerReturnRows = parsed.rows;
        state.fileMeta.customer_returns = { name: file.name, count: parsed.rows.length };
        state.rawHeadersBySlot.customer_returns = parsed.headers;
        loadedAnyReport = true;
      } else if (detected.type === 'fee_preview') {
        state.datasets.feePreviewRows = parsed.rows;
        state.fileMeta.fee_preview = { name: file.name, count: parsed.rows.length };
        state.rawHeadersBySlot.fee_preview = parsed.headers;
        loadedAnyReport = true;
      } else if (detected.type === 'sku_master') {
        const parsedMap = E.parseSkuMasterRows(parsed.rows);
        Object.assign(state.datasets.skuMasterMap, parsedMap);
        state.fileMeta.sku_master = { name: file.name, count: Object.keys(parsedMap).length };
        state.rawHeadersBySlot.sku_master = parsed.headers;
        $('cogs-status').textContent = `Loaded COGS/Specs: ${file.name} (${Object.keys(parsedMap).length} SKUs)`;
        loadedAnyReport = true;
      } else {
        // Fallback: try parsing as plain-text supplier invoice!
        const inv = E.parseSupplierInvoiceText(text);
        if (inv.items.length > 0) {
          applyInvoiceText(text, file.name);
        } else {
          unknownNames.push(file.name);
          state.rawHeadersBySlot[file.name] = parsed.headers;
        }
      }
    }

    if (unknownNames.length > 0) {
      alert(
        `Could not auto-classify: ${unknownNames.join(', ')}.\nExpected Amazon Seller Central CSV/TSV headers (Inventory Ledger, Reimbursements, Customer Returns, Fee Preview) or a SKU COGS CSV / Invoice TXT.`
      );
    }

    updateSlotStatusUI();
    if (loadedAnyReport || hasAnyReportLoaded()) {
      $('btn-reset-all').classList.remove('hidden');
      recomputeAndRender(true);
    }
  }

  function hasAnyReportLoaded() {
    return (
      state.datasets.inventoryLedgerRows.length > 0 ||
      state.datasets.reimbursementRows.length > 0 ||
      state.datasets.customerReturnRows.length > 0 ||
      state.datasets.feePreviewRows.length > 0
    );
  }

  function openInvoiceExtractorWithNotice(msg) {
    switchTab('idr');
    $('invoice-extractor-box').classList.remove('hidden');
    $('invoice-parse-feedback').textContent = msg;
  }

  function applyInvoiceText(text, sourceLabel) {
    const parsed = E.parseSupplierInvoiceText(text);
    if (parsed.items.length === 0) {
      $('invoice-parse-feedback').style.color = 'var(--danger)';
      $('invoice-parse-feedback').textContent =
        'No SKU/ASIN + unit cost lines detected. Ensure lines include a SKU (e.g. KG-BOTTLE-32-BLK) or ASIN (B0...) and a unit price like $11.40.';
      return;
    }

    let applied = 0;
    parsed.items.forEach((item) => {
      // Find matching key in skuMasterMap or create new
      let targetKey = item.sku;
      if (!targetKey && item.asin) {
        const found = Object.values(state.datasets.skuMasterMap).find((s) => s.asin === item.asin);
        targetKey = found ? found.sku : item.asin;
      }
      if (!targetKey) return;
      const existing = state.datasets.skuMasterMap[targetKey] || {
        sku: targetKey,
        fnsku: item.fnsku || '',
        asin: item.asin || '',
        title: '',
      };
      existing.manufacturingCost = item.manufacturingCost;
      existing.cogsVerified = true;
      existing.invoiceRef = parsed.invoiceNumber || sourceLabel || 'Local Invoice';
      state.datasets.skuMasterMap[targetKey] = existing;
      applied++;
    });

    const excludedNote =
      parsed.excludedLines.length > 0
        ? ` · Excluded ${parsed.excludedLines.length} non-manufacturing line(s) (freight/duty/prep) per Amazon IDR policy.`
        : '';
    const msg = `Extracted & applied ${applied} SKU manufacturing cost(s) from ${parsed.invoiceNumber || sourceLabel || 'pasted invoice'}${excludedNote}`;
    $('cogs-status').textContent = msg;
    $('invoice-parse-feedback').style.color = 'var(--ok)';
    $('invoice-parse-feedback').textContent = msg;

    if (hasAnyReportLoaded()) recomputeAndRender(false);
  }

  // ---- Load Built-In 90-Day Realistic Sample Dataset ----
  function loadSampleAudit() {
    const sample = E.buildSampleDataset();
    const l = E.parseDelimited(sample.files.inventory_ledger);
    const r = E.parseDelimited(sample.files.reimbursements);
    const ret = E.parseDelimited(sample.files.customer_returns);
    const fee = E.parseDelimited(sample.files.fee_preview);

    state.datasets = {
      inventoryLedgerRows: l.rows,
      reimbursementRows: r.rows,
      customerReturnRows: ret.rows,
      feePreviewRows: fee.rows,
      skuMasterMap: E.buildSampleSkuMaster(),
    };
    state.fileMeta = {
      inventory_ledger: { name: 'inventory_ledger_detailed.csv', count: l.rows.length },
      reimbursements: { name: 'fba_reimbursements.csv', count: r.rows.length },
      customer_returns: { name: 'fba_customer_returns.csv', count: ret.rows.length },
      fee_preview: { name: 'fba_fee_preview.csv', count: fee.rows.length },
      sku_master: { name: 'supplier_cogs_specs.csv', count: Object.keys(state.datasets.skuMasterMap).length },
    };
    state.rawHeadersBySlot = {
      inventory_ledger: l.headers,
      reimbursements: r.headers,
      customer_returns: ret.headers,
      fee_preview: fee.headers,
    };
    state.config.asOfDate = sample.asOfDate;
    state.claimFilter = 'ACTIONABLE';
    state.claimSearch = '';
    state.filedTicketKeys.clear();

    $('cogs-status').textContent = 'Loaded verified COGS & Specs: 8 SKUs (INV-SZ-2026-8841 / INV-NB-2026-4102)';
    $('btn-reset-all').classList.remove('hidden');
    syncConfigInputs();
    updateSlotStatusUI();
    recomputeAndRender(true);
  }

  function resetAll() {
    state.datasets = {
      inventoryLedgerRows: [],
      reimbursementRows: [],
      customerReturnRows: [],
      feePreviewRows: [],
      skuMasterMap: {},
    };
    state.fileMeta = {
      inventory_ledger: null,
      reimbursements: null,
      customer_returns: null,
      fee_preview: null,
      sku_master: null,
    };
    state.rawHeadersBySlot = {};
    state.audit = null;
    state.filedTicketKeys.clear();
    $('cogs-status').textContent = 'Optional: drop COGS/Specs CSV or factory invoice (.txt / .pdf) locally';
    $('btn-reset-all').classList.add('hidden');
    $('results-section').classList.add('hidden');
    updateSlotStatusUI();
  }

  function updateSlotStatusUI() {
    const slots = [
      { key: 'inventory_ledger', empty: 'Not loaded' },
      { key: 'reimbursements', empty: 'Not loaded' },
      { key: 'customer_returns', empty: 'Not loaded' },
      { key: 'fee_preview', empty: 'Optional' },
    ];
    slots.forEach((s) => {
      const el = $(`slot-${s.key}`);
      const meta = $(`meta-${s.key}`);
      const icon = $(`icon-${s.key}`);
      const info = state.fileMeta[s.key];
      if (info) {
        el.classList.add('loaded');
        meta.textContent = `${info.count} rows · ${info.name}`;
        icon.textContent = '✓';
      } else {
        el.classList.remove('loaded');
        meta.textContent = s.empty;
        icon.textContent = '—';
      }
    });
  }

  // ---- Config Sync ----
  function syncConfigInputs() {
    $('cfg-asOfDate').value = state.config.asOfDate;
    $('cfg-fcMaxDays').value = state.config.fcLostDamagedMaxDays;
    $('cfg-retMinDays').value = state.config.customerReturnMinDays;
    $('cfg-retMaxDays').value = state.config.customerReturnMaxDays;
    $('cfg-idrMaxDays').value = state.config.idrDisputeMaxDays;
    $('cfg-defaultCogsPct').value = Math.round(state.config.defaultCogsRatio * 100);
  }

  function readConfigInputs() {
    state.config.asOfDate = $('cfg-asOfDate').value || new Date().toISOString().slice(0, 10);
    state.config.fcLostDamagedMaxDays = parseInt($('cfg-fcMaxDays').value, 10) || 60;
    state.config.customerReturnMinDays = parseInt($('cfg-retMinDays').value, 10) || 60;
    state.config.customerReturnMaxDays = parseInt($('cfg-retMaxDays').value, 10) || 120;
    state.config.idrDisputeMaxDays = parseInt($('cfg-idrMaxDays').value, 10) || 60;
    state.config.defaultCogsRatio = (parseFloat($('cfg-defaultCogsPct').value) || 28) / 100;
  }

  // ---- Main Audit & Render Pipeline ----
  function recomputeAndRender(scrollToResults) {
    state.audit = E.runAudit(state.datasets, state.config);
    $('results-section').classList.remove('hidden');

    renderKPIs();
    renderIntegrityBar();
    render2027Banner();
    renderWindowChart();
    renderRuleBars();
    renderTabCounts();
    renderClaimsTable();
    renderIdrTable();
    renderCubiscanTable();
    renderTicketQueue();
    renderSchemaPreview();

    if (scrollToResults) {
      $('results-section').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function renderKPIs() {
    const s = state.audit.summary;
    $('kpi-recoverable').textContent = fmtUSD(s.recoverableNowTotal);
    $('kpi-recoverable-sub').textContent = `${s.actionableCount} open item(s) → ${s.ticketCount} compliant 1-MSKU ticket(s)`;

    $('kpi-urgent').textContent = fmtUSD(s.urgentTotal);
    $('kpi-urgent-sub').textContent =
      s.urgentCount > 0
        ? `${s.urgentCount} item(s) closing within ≤${state.config.urgentThresholdDays} days`
        : 'No claims expiring in next 14 days';

    $('kpi-annual').textContent = `${fmtUSD(s.totalAnnualUplift)}/yr`;
    $('kpi-annual-sub').textContent = `IDR cost fix ${fmtUSD(s.annualIdrUplift)} + Cubiscan ${fmtUSD(s.annualCubiscanUplift)}`;

    $('kpi-saved').textContent = fmtUSD(s.getidaCommissionSaved);
    $('kpi-saved-sub').textContent = `0% fee vs. 25% GETIDA cut on ${fmtUSD(s.recoverableNowTotal)}`;

    $('audit-date-label').textContent = `Audit Date: ${state.audit.asOfDate}`;
    $('waitlist-headline').textContent =
      s.getidaCommissionSaved >= 100
        ? `You just saved ${fmtUSD(s.getidaCommissionSaved)} vs. 25% agencies — lock $49/mo flat forever`
        : 'Keep 100% of every FBA reimbursement — $49/mo flat, 0% commission';
  }

  function renderIntegrityBar() {
    const s = state.audit.summary;
    const retMin = state.config.customerReturnMinDays;
    const chips = [
      `<span class="integrity-chip">Netted Found (Code F): <strong class="mono">${s.nettedFoundUnits} units</strong></span>`,
      `<span class="integrity-chip">Netted Prior Reimbursements: <strong class="mono">${s.nettedReimbursedWhUnits} WH units + ${s.nettedReimbursedReturnOrders} return(s)</strong></span>`,
      `<span class="integrity-chip">Ignored Transfers (H/K/P): <strong class="mono">${s.ignoredTransferRows} rows</strong></span>`,
      `<span class="integrity-chip">Wait (&lt;${retMin}d): <strong class="mono">${fmtUSD(s.waitWindowTotal)} (${s.waitWindowCount})</strong></span>`,
      `<span class="integrity-chip">Expired (Excluded): <strong class="mono">${fmtUSD(s.expiredLeakageTotal)} (${s.expiredCount})</strong></span>`,
    ];
    $('integrity-items').innerHTML = chips.join('');
  }

  function render2027Banner() {
    const warns = state.audit.flat2027Warnings || [];
    const el = $('cliff-2027-banner');
    if (warns.length === 0) {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    $('cliff-2027-text').innerHTML = warns
      .map(
        (w) =>
          `<strong>${escHtml(dispId(w.sku))}</strong> (${escHtml(w.amzDims)}): triggers Amazon's <strong>${
            w.overhang2027Risk ? 'Overhang Handling Fee (median > 43")' : 'Flat Product Handling Fee (shortest < 4" & median ≥ 25")'
          }</strong> effective Jan 15, 2027. Adjusting carton height above 4.0" or median below 25.0" avoids the surcharge.`
      )
      .join('<br/>');
  }

  // ---- SVG Chart: Claim Window Urgency Buckets ----
  function renderWindowChart() {
    const s = state.audit.summary;
    const retMin = state.config.customerReturnMinDays;
    const openOnlyAmt = E.round2(s.recoverableNowTotal - s.urgentTotal);
    const buckets = [
      { label: 'Urgent (≤14d left)', amount: s.urgentTotal, count: s.urgentCount, color: '#b42318', filter: 'URGENT' },
      { label: 'Open Window (Ready)', amount: openOnlyAmt, count: s.openCount, color: '#0f4c5c', filter: 'OPEN' },
      { label: `Wait (<${retMin}d Return)`, amount: s.waitWindowTotal, count: s.waitWindowCount, color: '#a15207', filter: 'WAIT_WINDOW' },
      { label: 'Expired (Missed)', amount: s.expiredLeakageTotal, count: s.expiredCount, color: '#8a979f', filter: 'EXPIRED' },
    ];
    const maxVal = Math.max(1, ...buckets.map((b) => b.amount));

    const rowH = 38;
    const svgH = buckets.length * rowH + 10;
    const rowsSvg = buckets
      .map((b, i) => {
        const y = i * rowH + 6;
        const pct = Math.max(b.amount > 0 ? 3 : 0, (b.amount / maxVal) * 100);
        return `
          <g class="window-bar-hit" data-filter="${b.filter}" style="cursor:pointer;">
            <text x="0" y="${y + 12}" font-size="12" font-weight="600" fill="#131e24">${escHtml(b.label)}</text>
            <text x="100%" y="${y + 12}" text-anchor="end" font-size="12" font-family="ui-monospace,SFMono-Regular,monospace" font-weight="700" fill="${b.color}">${fmtUSD(b.amount)} (${b.count})</text>
            <rect x="0" y="${y + 18}" width="100%" height="9" rx="4.5" fill="#efede6"></rect>
            <rect x="0" y="${y + 18}" width="${pct.toFixed(1)}%" height="9" rx="4.5" fill="${b.color}"></rect>
          </g>
        `;
      })
      .join('');

    $('window-chart').innerHTML = `<svg width="100%" height="${svgH}" role="img" aria-label="Claim window urgency distribution">${rowsSvg}</svg>`;
    $('window-chart')
      .querySelectorAll('.window-bar-hit')
      .forEach((g) => {
        g.addEventListener('click', () => {
          state.claimFilter = g.dataset.filter;
          switchTab('claims');
          renderClaimsTable();
        });
      });
  }

  function renderRuleBars() {
    const rules = state.audit.ruleSummary;
    const maxAmt = Math.max(1, ...rules.map((r) => r.amount));
    const colorMap = {
      CUBISCAN_OVERCHARGE: '',
      FC_LOST_DAMAGED: 'danger',
      IDR_UNDERPAID: 'warn',
      RETURN_UNREIMBURSED: 'ok',
    };

    $('rule-bars').innerHTML = rules
      .map((r) => {
        const pct = Math.max(r.amount > 0 ? 2 : 0, (r.amount / maxAmt) * 100);
        return `
          <div class="rule-bar-row" data-rulefilter="${r.ruleId}" style="cursor:pointer;" title="Click to filter Claims Ledger">
            <div class="rule-bar-meta">
              <span style="font-weight:600;">${escHtml(r.label)}</span>
              <span class="mono" style="font-weight:700;">${fmtUSD(r.amount)} <span style="font-weight:400;color:var(--ink-soft);">(${r.count})</span></span>
            </div>
            <div class="rule-bar-track">
              <div class="rule-bar-fill ${colorMap[r.ruleId] || ''}" style="width:${pct.toFixed(1)}%;"></div>
            </div>
          </div>
        `;
      })
      .join('');

    $('rule-bars')
      .querySelectorAll('[data-rulefilter]')
      .forEach((row) => {
        row.addEventListener('click', () => {
          state.claimFilter = row.dataset.rulefilter;
          switchTab('claims');
          renderClaimsTable();
        });
      });
  }

  function renderTabCounts() {
    const s = state.audit.summary;
    $('tc-claims').textContent = state.audit.claims.length;
    $('tc-idr').textContent = s.idrFixSkuCount;
    $('tc-cubiscan').textContent = s.cubiscanOverchargedCount;
    $('tc-tickets').textContent = s.ticketCount;
  }

  // ---- TAB 1: Unified Claims Ledger ----
  function renderClaimsTable() {
    const claims = state.audit.claims;
    const retMin = state.config.customerReturnMinDays;
    const filters = [
      { id: 'ACTIONABLE', label: `Open & Urgent (${state.audit.summary.actionableCount})` },
      { id: 'URGENT', label: `Urgent ≤14d (${state.audit.summary.urgentCount})` },
      { id: 'FC_LOST_DAMAGED', label: 'FC Lost/Damaged' },
      { id: 'IDR_UNDERPAID', label: 'IDR Underpaid' },
      { id: 'RETURN_UNREIMBURSED', label: 'Customer Returns' },
      { id: 'CUBISCAN_OVERCHARGE', label: 'Cubiscan Fees' },
      { id: 'WAIT_WINDOW', label: `Wait <${retMin}d (${state.audit.summary.waitWindowCount})` },
      { id: 'EXPIRED', label: `Expired (${state.audit.summary.expiredCount})` },
      { id: 'ALL', label: `All (${claims.length})` },
    ];

    $('claim-filter-pills').innerHTML = filters
      .map(
        (f) =>
          `<button type="button" class="pill ${state.claimFilter === f.id ? 'active' : ''}" data-cfilter="${f.id}">${escHtml(f.label)}</button>`
      )
      .join('');

    $('claim-filter-pills')
      .querySelectorAll('[data-cfilter]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          state.claimFilter = btn.dataset.cfilter;
          renderClaimsTable();
        });
      });

    const q = state.claimSearch.trim().toLowerCase();
    const filtered = claims.filter((c) => {
      if (state.claimFilter === 'ACTIONABLE' && !(c.status === 'URGENT' || c.status === 'OPEN')) return false;
      else if (state.claimFilter === 'URGENT' && c.status !== 'URGENT') return false;
      else if (state.claimFilter === 'OPEN' && c.status !== 'OPEN') return false;
      else if (state.claimFilter === 'WAIT_WINDOW' && c.status !== 'WAIT_WINDOW') return false;
      else if (state.claimFilter === 'EXPIRED' && c.status !== 'EXPIRED') return false;
      else if (
        ['FC_LOST_DAMAGED', 'IDR_UNDERPAID', 'RETURN_UNREIMBURSED', 'CUBISCAN_OVERCHARGE'].includes(state.claimFilter) &&
        c.ruleId !== state.claimFilter
      ) {
        return false;
      }

      if (!q) return true;
      return (
        c.sku.toLowerCase().includes(q) ||
        c.fnsku.toLowerCase().includes(q) ||
        c.asin.toLowerCase().includes(q) ||
        c.referenceId.toLowerCase().includes(q) ||
        c.orderId.toLowerCase().includes(q) ||
        c.evidence.toLowerCase().includes(q)
      );
    });

    if (filtered.length === 0) {
      $('claims-tbody').innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--ink-soft);padding:24px;">No items match the current filter.</td></tr>`;
    } else {
      $('claims-tbody').innerHTML = filtered
        .map((c) => {
          const badgeClass =
            c.status === 'URGENT'
              ? 'badge-urgent'
              : c.status === 'OPEN'
              ? 'badge-open'
              : c.status === 'WAIT_WINDOW'
              ? 'badge-wait'
              : 'badge-expired';
          const statusLabel =
            c.status === 'URGENT'
              ? `URGENT · ${c.daysLeft}d left`
              : c.status === 'OPEN'
              ? c.ruleId === 'CUBISCAN_OVERCHARGE'
                ? 'OPEN · 90d rolling'
                : `OPEN · ${c.daysLeft}d left`
              : c.status === 'WAIT_WINDOW'
              ? `WAIT · ${state.config.customerReturnMinDays - c.ageDays}d to open`
              : `EXPIRED (${Math.abs(c.daysLeft)}d ago)`;

          const isActionable = c.status === 'URGENT' || c.status === 'OPEN';
          const ticketKey = `${c.ruleId}::${c.sku}`;
          const isFiled = state.filedTicketKeys.has(ticketKey);

          return `
            <tr>
              <td>
                <span class="badge ${badgeClass}">${escHtml(statusLabel)}</span>
                <div class="mono" style="font-size:11px;color:var(--ink-soft);margin-top:4px;">Due ${escHtml(c.deadlineDate || '—')}</div>
              </td>
              <td>
                <div style="font-weight:600;">${escHtml(c.ruleName)}</div>
                <div style="font-size:11.5px;color:var(--ink-soft);">${escHtml(c.valuationSource)}</div>
              </td>
              <td>
                <div class="mono" style="font-weight:700;font-size:12.5px;">${escHtml(dispId(c.sku))}</div>
                <div class="mono" style="font-size:11.5px;color:var(--ink-soft);">${escHtml(dispId(c.fnsku))} · ${escHtml(dispId(c.asin))}</div>
              </td>
              <td>
                <div class="mono" style="font-size:12px;">${escHtml(c.eventDate)}</div>
                <div class="mono" style="font-size:11.5px;color:var(--ink-soft);">${escHtml(c.fc)} · ${escHtml(dispId(c.referenceId))}</div>
              </td>
              <td class="num mono">${c.units.toLocaleString()}</td>
              <td class="num mono" style="font-weight:700;color:${c.status === 'EXPIRED' ? 'var(--ink-soft)' : c.status === 'URGENT' ? 'var(--danger)' : 'var(--ink)'};">
                ${fmtUSD(c.amount)}
                <div style="font-size:11px;font-weight:400;color:var(--ink-soft);">${fmtUSD(c.unitValue)}/u</div>
              </td>
              <td>
                <div class="evidence-text">${escHtml(c.evidence)}</div>
                ${
                  isActionable
                    ? `<div style="margin-top:6px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                         <button type="button" class="btn btn-secondary btn-xs" data-open-ticket="${escHtml(ticketKey)}">Open 1-MSKU Case Draft</button>
                         ${isFiled ? '<span class="badge badge-ok">Marked Filed ✓</span>' : ''}
                       </div>`
                    : ''
                }
              </td>
            </tr>
          `;
        })
        .join('');

      $('claims-tbody')
        .querySelectorAll('[data-open-ticket]')
        .forEach((btn) => {
          btn.addEventListener('click', () => openTicketModal(btn.dataset.openTicket));
        });
    }

    const shownTotal = E.round2(filtered.reduce((s, c) => s + c.amount, 0));
    $('claims-footer').textContent = `Showing ${filtered.length} of ${claims.length} audited items · Filtered subtotal: ${fmtUSD(shownTotal)}`;
  }

  // ---- TAB 2: IDR Manufacturing Cost-Basis Workbench ----
  function renderIdrTable() {
    const catalog = state.audit.skuCatalog;
    const idrBySku = {};
    state.audit.idrAuditRows.forEach((r) => {
      idrBySku[r.sku] = r;
    });

    if (catalog.length === 0) {
      $('idr-tbody').innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--ink-soft);padding:24px;">Load a Reimbursements or Inventory Ledger CSV to audit IDR manufacturing cost gaps.</td></tr>`;
      return;
    }

    $('idr-tbody').innerHTML = catalog
      .map((s) => {
        const idr = idrBySku[s.sku];
        const amzPaid = s.avgReimbPayout;
        const cogs = s.manufacturingCost || 0;
        const gap = amzPaid > 0 && cogs > 0 ? E.round2(cogs - amzPaid) : 0;
        const gapPct = cogs > 0 && amzPaid > 0 ? Math.round((gap / cogs) * 100) : 0;
        const retro = idr ? idr.retroactiveClaimable : 0;
        const annual = idr ? idr.projectedAnnualSavings : 0;
        const needsFix = idr && idr.needsIdrPortalFix;

        return `
          <tr>
            <td>
              <div class="mono" style="font-weight:700;font-size:12.5px;">${escHtml(dispId(s.sku))}</div>
              <div style="font-size:12px;color:var(--ink-muted);max-width:230px;">${escHtml(s.title || s.asin)}</div>
              ${s.invoiceRef ? `<div class="mono" style="font-size:11px;color:var(--ok);">Invoice: ${escHtml(s.invoiceRef)}</div>` : ''}
            </td>
            <td class="num mono">
              ${amzPaid > 0 ? fmtUSD(amzPaid) : '<span style="color:var(--ink-soft);">No payouts</span>'}
              ${s.reimbCashUnits > 0 ? `<div style="font-size:11px;color:var(--ink-soft);">${s.reimbCashUnits} unit(s) paid</div>` : ''}
            </td>
            <td class="num">
              <div style="display:inline-flex;align-items:center;gap:4px;">
                <span style="color:var(--ink-soft);">$</span>
                <input type="number" step="0.05" min="0" class="inline-num" data-idr-cogs="${escHtml(s.sku)}" value="${cogs > 0 ? cogs.toFixed(2) : ''}" placeholder="0.00" />
              </div>
              <div style="font-size:11px;color:var(--ink-soft);margin-top:2px;">${s.cogsVerified ? 'Verified COGS' : 'Enter Factory COGS'}</div>
            </td>
            <td class="num mono" style="font-weight:700;color:${gap >= 0.5 ? 'var(--danger)' : 'var(--ok)'};">
              ${amzPaid > 0 && cogs > 0 ? (gap >= 0 ? `-${fmtUSD(gap)} (${gapPct}%)` : `+${fmtUSD(Math.abs(gap))}`) : '—'}
            </td>
            <td class="num mono" style="font-weight:700;color:${retro > 0 ? 'var(--danger)' : 'var(--ink-soft)'};">
              ${fmtUSD(retro)}
            </td>
            <td class="num mono" style="font-weight:700;color:${annual > 0 ? 'var(--ok)' : 'var(--ink-soft)'};">
              ${annual > 0 ? `${fmtUSD(annual)}/yr` : '—'}
            </td>
            <td>
              ${
                needsFix
                  ? `<span class="badge badge-urgent">Fix in IDR Portal</span>
                     <div style="font-size:11.5px;color:var(--ink-muted);margin-top:4px;">Upload invoice to Manage Your Sourcing Cost${retro > 0 ? ' + file dispute' : ' (prevents future lowballs)'}.</div>`
                  : amzPaid > 0
                  ? `<span class="badge badge-ok">Aligned ✓</span>`
                  : `<span class="badge badge-expired">No Payouts Yet</span>`
              }
            </td>
          </tr>
        `;
      })
      .join('');

    $('idr-tbody')
      .querySelectorAll('[data-idr-cogs]')
      .forEach((inp) => {
        inp.addEventListener('change', () => {
          const sku = inp.dataset.idrCogs;
          const val = parseFloat(inp.value) || 0;
          const cat = state.audit.skuCatalog.find((x) => x.sku === sku);
          if (!state.datasets.skuMasterMap[sku]) {
            state.datasets.skuMasterMap[sku] = {
              sku,
              fnsku: cat ? cat.fnsku : '',
              asin: cat ? cat.asin : '',
              title: cat ? cat.title : '',
              retailPrice: cat ? cat.retailPrice : 0,
            };
          }
          state.datasets.skuMasterMap[sku].manufacturingCost = val;
          state.datasets.skuMasterMap[sku].cogsVerified = val > 0;
          recomputeAndRender(false);
        });
      });
  }

  // ---- TAB 3: Cubiscan & 2026–2027 Size-Tier Audit ----
  function renderCubiscanTable() {
    const rows = state.audit.cubiscanRows;
    if (rows.length === 0) {
      $('cubiscan-tbody').innerHTML = `<tr><td colspan="7" style="text-align:center;color:var(--ink-soft);padding:24px;">Drop your Seller Central Fee Preview CSV to audit Cubiscan dimensions, 2026 size tiers &amp; Jan 2027 Flat/Overhang fee risks.</td></tr>`;
      return;
    }

    $('cubiscan-tbody').innerHTML = rows
      .map((r) => {
        const statusBadge = r.isOvercharged
          ? `<span class="badge badge-urgent">Tier Drift +${fmtUSD(r.feeDelta)}/u</span>`
          : r.flatProduct2027Risk || r.overhang2027Risk
          ? `<span class="badge badge-wait">2027 Flat/Overhang Risk</span>`
          : `<span class="badge badge-ok">Dims Verified ✓</span>`;

        return `
          <tr>
            <td>
              <div class="mono" style="font-weight:700;font-size:12.5px;">${escHtml(dispId(r.sku))}</div>
              <div class="mono" style="font-size:11px;color:var(--ink-soft);">${escHtml(dispId(r.fnsku))}</div>
              <div style="margin-top:4px;">${statusBadge}</div>
            </td>
            <td>
              <div class="mono" style="font-size:12px;">${escHtml(r.amzDims)} · ${r.amzEval.unitWeightLb} lb</div>
              <div style="font-size:11.5px;color:var(--ink-muted);"><strong>${escHtml(r.amzTierLabel)}</strong> · DIM ${r.amzEval.dimWeightLb} lb</div>
              <div class="mono" style="font-size:12px;font-weight:700;color:${r.isOvercharged ? 'var(--danger)' : 'var(--ink)'};">${fmtUSD(r.amzFee)}/unit</div>
            </td>
            <td>
              <div class="inline-dim-group">
                <input type="number" step="0.1" min="0" class="inline-dim" data-spec-sku="${escHtml(r.sku)}" data-spec-field="specL" value="${r.specEval.longest}" title="Longest side (in)" />
                <span>×</span>
                <input type="number" step="0.1" min="0" class="inline-dim" data-spec-sku="${escHtml(r.sku)}" data-spec-field="specW" value="${r.specEval.median}" title="Median side (in)" />
                <span>×</span>
                <input type="number" step="0.05" min="0" class="inline-dim" data-spec-sku="${escHtml(r.sku)}" data-spec-field="specH" value="${r.specEval.shortest}" title="Shortest side (in)" />
                <span>"</span>
              </div>
              <div style="margin-top:5px;display:flex;align-items:center;gap:5px;font-size:11.5px;color:var(--ink-soft);">
                <span>Wt:</span>
                <input type="number" step="0.05" min="0" class="inline-dim" data-spec-sku="${escHtml(r.sku)}" data-spec-field="specWeightLb" value="${r.specEval.unitWeightLb}" title="Weight (lb)" />
                <span>lb</span>
              </div>
            </td>
            <td>
              <div style="font-size:12px;font-weight:600;color:var(--brand);">${escHtml(r.specTierLabel)}</div>
              <div class="mono" style="font-size:12px;font-weight:700;">${fmtUSD(r.expectedFee)}/unit</div>
              <div style="font-size:11px;color:var(--ink-soft);">DIM ${r.specEval.dimWeightLb} lb</div>
            </td>
            <td class="num">
              <input type="number" step="10" min="0" class="inline-num" style="width:68px;" data-spec-sku="${escHtml(r.sku)}" data-spec-field="units90d" value="${r.units90d}" />
              <div style="font-size:10.5px;color:var(--ink-soft);margin-top:2px;">${escHtml(r.units90dSource)}</div>
            </td>
            <td class="num mono" style="font-weight:700;color:${r.refund90d > 0 ? 'var(--danger)' : 'var(--ink-soft)'};">
              ${fmtUSD(r.refund90d)}
            </td>
            <td class="num mono" style="font-weight:700;color:${r.annualSavings > 0 ? 'var(--ok)' : 'var(--ink-soft)'};">
              ${r.annualSavings > 0 ? `${fmtUSD(r.annualSavings)}/yr` : '—'}
            </td>
          </tr>
        `;
      })
      .join('');

    $('cubiscan-tbody')
      .querySelectorAll('[data-spec-sku]')
      .forEach((inp) => {
        inp.addEventListener('change', () => {
          const sku = inp.dataset.specSku;
          const field = inp.dataset.specField;
          const val = parseFloat(inp.value) || 0;
          const row = state.audit.cubiscanRows.find((x) => x.sku === sku);
          if (!state.datasets.skuMasterMap[sku]) {
            state.datasets.skuMasterMap[sku] = {
              sku,
              fnsku: row ? row.fnsku : '',
              asin: row ? row.asin : '',
              title: row ? row.title : '',
              specL: row ? row.specEval.longest : 0,
              specW: row ? row.specEval.median : 0,
              specH: row ? row.specEval.shortest : 0,
              specWeightLb: row ? row.specEval.unitWeightLb : 0,
              units90d: row ? row.units90d : 0,
            };
          }
          state.datasets.skuMasterMap[sku][field] = val;
          if (field === 'units90d') state.datasets.skuMasterMap[sku].units90dOverride = true;
          recomputeAndRender(false);
        });
      });
  }

  // ---- TAB 4: 1-Ticket-1-MSKU Filing Queue ----
  function renderTicketQueue() {
    const tickets = state.audit.tickets;
    const totalTickets = tickets.length;
    const totalAmt = state.audit.summary.recoverableNowTotal;
    let filedCount = 0;
    let filedAmt = 0;

    tickets.forEach((t) => {
      if (state.filedTicketKeys.has(t.key)) {
        filedCount++;
        filedAmt = E.round2(filedAmt + t.totalAmount);
      }
    });

    const pct = totalTickets > 0 ? Math.round((filedCount / totalTickets) * 100) : 0;
    $('filing-progress-text').textContent = `${filedCount} of ${totalTickets} tickets marked filed · ${fmtUSD(filedAmt)} / ${fmtUSD(totalAmt)} submitted`;
    $('filing-progress-bar').style.width = `${pct}%`;

    if (tickets.length === 0) {
      $('ticket-list').innerHTML = `<div style="text-align:center;color:var(--ink-soft);padding:24px;">No actionable open-window claims found to file.</div>`;
      return;
    }

    $('ticket-list').innerHTML = tickets
      .map((t) => {
        const isFiled = state.filedTicketKeys.has(t.key);
        return `
          <article class="ticket-card ${isFiled ? 'filed' : ''}">
            <div class="ticket-head">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span class="mono" style="font-weight:700;font-size:12.5px;">${escHtml(t.ticketId)}</span>
                <span class="badge ${t.urgent ? 'badge-urgent' : 'badge-open'}">${
          t.urgent ? `URGENT · ${t.minDaysLeft}d left` : 'OPEN WINDOW'
        }</span>
                <strong>${escHtml(t.ruleName)}</strong>
                <span class="mono" style="color:var(--ink-muted);">MSKU: ${escHtml(dispId(t.sku))}</span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span class="mono" style="font-weight:700;font-size:14px;color:var(--brand);">${fmtUSD(t.totalAmount)}</span>
                <button type="button" class="btn btn-primary btn-xs" data-copy-ticket="${escHtml(t.key)}">Copy Draft</button>
                <button type="button" class="btn ${isFiled ? 'btn-ok' : 'btn-secondary'} btn-xs" data-toggle-filed="${escHtml(t.key)}">
                  ${isFiled ? 'Filed ✓' : 'Mark Filed'}
                </button>
              </div>
            </div>
            <div class="ticket-body">
              <div>
                <div class="ticket-path">${escHtml(t.sellerCentralPath)}</div>
                <textarea class="case-textarea" readonly aria-label="Seller Central case draft for ${escHtml(t.sku)}">${escHtml(
          `Subject: ${t.subject}\n\n${t.body}`
        )}</textarea>
              </div>
              <div class="checklist-box">
                <h4>Compliance &amp; Evidence Checklist (1-Ticket-1-MSKU)</h4>
                <ul>
                  ${t.checklist.map((item) => `<li>${escHtml(item)}</li>`).join('')}
                </ul>
                <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border);font-size:11.5px;color:var(--ink-muted);">
                  <div><strong>FNSKU:</strong> <span class="mono">${escHtml(dispId(t.fnsku))}</span></div>
                  <div><strong>ASIN:</strong> <span class="mono">${escHtml(dispId(t.asin))}</span></div>
                  <div><strong>Lines bundled (same MSKU):</strong> ${t.claims.length} (${t.totalUnits} units)</div>
                </div>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    $('ticket-list')
      .querySelectorAll('[data-copy-ticket]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const t = state.audit.tickets.find((x) => x.key === btn.dataset.copyTicket);
          if (!t) return;
          copyText(`Subject: ${t.subject}\n\n${t.body}`, btn);
        });
      });

    $('ticket-list')
      .querySelectorAll('[data-toggle-filed]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.toggleFiled;
          if (state.filedTicketKeys.has(k)) state.filedTicketKeys.delete(k);
          else state.filedTicketKeys.add(k);
          renderTicketQueue();
          renderClaimsTable();
        });
      });
  }

  // ---- Quick 1-MSKU Case Modal ----
  function openTicketModal(ticketKey) {
    const t = state.audit && state.audit.tickets.find((x) => x.key === ticketKey);
    if (!t) return;
    const isFiled = state.filedTicketKeys.has(t.key);

    $('modal-title').textContent = `${t.ticketId} · ${t.ruleName} — ${dispId(t.sku)}`;
    $('modal-sub').textContent = `${fmtUSD(t.totalAmount)} (${t.totalUnits} unit(s)) · Strictly 1 MSKU per Seller Central case`;
    $('modal-body').innerHTML = `
      <div class="ticket-path">${escHtml(t.sellerCentralPath)}</div>
      <textarea id="modal-draft-text" class="case-textarea" style="min-height:240px;">${escHtml(`Subject: ${t.subject}\n\n${t.body}`)}</textarea>
      <div class="checklist-box" style="margin-top:12px;">
        <h4>Before Clicking Submit in Seller Central</h4>
        <ul>${t.checklist.map((c) => `<li>${escHtml(c)}</li>`).join('')}</ul>
      </div>
      <div style="margin-top:14px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <button type="button" class="btn ${isFiled ? 'btn-ok' : 'btn-secondary'} btn-sm" id="btn-modal-filed">
          ${isFiled ? 'Marked Filed ✓' : 'Mark Ticket Filed'}
        </button>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-primary btn-sm" id="btn-modal-copy">Copy Case Draft</button>
        </div>
      </div>
    `;

    $('btn-modal-copy').addEventListener('click', () => {
      copyText($('modal-draft-text').value, $('btn-modal-copy'));
    });
    $('btn-modal-filed').addEventListener('click', () => {
      if (state.filedTicketKeys.has(t.key)) state.filedTicketKeys.delete(t.key);
      else state.filedTicketKeys.add(t.key);
      renderTicketQueue();
      renderClaimsTable();
      openTicketModal(t.key);
    });

    $('case-modal').classList.remove('hidden');
  }

  function closeModal() {
    $('case-modal').classList.add('hidden');
  }

  function copyText(text, btnEl) {
    const finish = () => {
      if (!btnEl) return;
      const old = btnEl.textContent;
      btnEl.textContent = 'Copied ✓';
      setTimeout(() => (btnEl.textContent = old), 1600);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(finish).catch(() => fallbackCopy(text, finish));
    } else {
      fallbackCopy(text, finish);
    }
  }

  function fallbackCopy(text, cb) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
    } catch (_) {}
    document.body.removeChild(ta);
    if (cb) cb();
  }

  function downloadFile(content, filename, mime) {
    const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function buildAnonymizedSchemaPayload() {
    const marketplace = ($('schema-marketplace') && $('schema-marketplace').value.trim()) || 'Amazon US / Unspecified';
    const replyEmail = ($('schema-email') && $('schema-email').value.trim()) || '';
    const payload = {
      project: 'claimbasis',
      submission_type: 'claimbasis_header_schema',
      _subject: `[ClaimBasis] Marketplace CSV Header Schema — ${marketplace}`,
      marketplace,
      privacy_guarantee: 'Headers only — zero SKUs, zero ASINs, zero Order IDs, zero dollar values',
      detected_reports: state.rawHeadersBySlot,
    };
    if (replyEmail) payload.email = replyEmail;
    return payload;
  }

  function renderSchemaPreview() {
    $('schema-preview').textContent = JSON.stringify(buildAnonymizedSchemaPayload(), null, 2);
  }

  function switchTab(tabId) {
    state.activeTab = tabId;
    document.querySelectorAll('.tab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tabId);
    });
    document.querySelectorAll('.tab-pane').forEach((p) => {
      p.classList.toggle('active', p.id === `pane-${tabId}`);
    });
  }

  // ---- Event Wiring ----
  function init() {
    syncConfigInputs();
    applyLanguage();

    // Language toggle
    $('btn-lang-toggle').addEventListener('click', () => {
      state.lang = state.lang === 'en' ? 'zh' : 'en';
      applyLanguage();
    });

    // Dropzone & multi-file input
    const dz = $('dropzone');
    const fi = $('file-input');
    dz.addEventListener('click', () => fi.click());
    dz.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        fi.click();
      }
    });
    dz.addEventListener('dragover', (e) => {
      e.preventDefault();
      dz.classList.add('dragover');
    });
    dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('dragover');
      ingestFiles(e.dataTransfer.files);
    });
    fi.addEventListener('change', (e) => {
      ingestFiles(e.target.files);
      fi.value = '';
    });

    $('invoice-file-input').addEventListener('change', (e) => {
      ingestFiles(e.target.files);
      e.target.value = '';
    });

    // Sample & Reset buttons
    $('btn-top-demo').addEventListener('click', loadSampleAudit);
    $('btn-sample-load').addEventListener('click', loadSampleAudit);
    $('btn-reset-all').addEventListener('click', resetAll);

    // Tab navigation
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Claims search & anonymize toggle
    $('claim-search').addEventListener('input', (e) => {
      state.claimSearch = e.target.value;
      renderClaimsTable();
    });
    $('chk-anonymize').addEventListener('change', (e) => {
      state.anonymize = e.target.checked;
      render2027Banner();
      renderClaimsTable();
      renderIdrTable();
      renderCubiscanTable();
      renderTicketQueue();
    });

    // Local Invoice Extractor drawer
    $('btn-toggle-invoice-parser').addEventListener('click', () => {
      $('invoice-extractor-box').classList.toggle('hidden');
    });
    $('btn-load-sample-invoice').addEventListener('click', () => {
      $('invoice-paste-area').value = E.buildSampleInvoiceText();
    });
    $('btn-apply-invoice-text').addEventListener('click', () => {
      applyInvoiceText($('invoice-paste-area').value, 'Pasted Invoice');
    });

    // CSV & Draft Exporters
    $('btn-export-audit-csv').addEventListener('click', () => {
      if (!state.audit) return;
      const csv = E.generateAuditCsv(state.audit.claims, state.anonymize);
      downloadFile(csv, `claimbasis_fba_audit_${state.audit.asOfDate}.csv`, 'text/csv;charset=utf-8;');
    });
    $('btn-export-idr-csv').addEventListener('click', () => {
      if (!state.audit) return;
      const csv = E.generateIDRCsv(state.audit.idrAuditRows);
      downloadFile(csv, `claimbasis_idr_sourcing_costs_${state.audit.asOfDate}.csv`, 'text/csv;charset=utf-8;');
    });
    $('btn-download-all-drafts').addEventListener('click', () => {
      if (!state.audit || state.audit.tickets.length === 0) return;
      const bundle = state.audit.tickets
        .map(
          (t) =>
            `====================================================================\n` +
            `${t.ticketId} | ${t.ruleName} | MSKU: ${t.sku} | Est: ${fmtUSD(t.totalAmount)}\n` +
            `Seller Central Path: ${t.sellerCentralPath}\n` +
            `Subject: ${t.subject}\n` +
            `====================================================================\n\n` +
            `${t.body}\n`
        )
        .join('\n\n');
      downloadFile(bundle, `claimbasis_1msku_case_drafts_${state.audit.asOfDate}.txt`, 'text/plain;charset=utf-8;');
    });

    // Policy Config live recalculation
    ['cfg-asOfDate', 'cfg-fcMaxDays', 'cfg-retMinDays', 'cfg-retMaxDays', 'cfg-idrMaxDays', 'cfg-defaultCogsPct'].forEach(
      (id) => {
        $(id).addEventListener('change', () => {
          readConfigInputs();
          if (hasAnyReportLoaded()) recomputeAndRender(false);
        });
      }
    );

    // Anonymized Marketplace CSV Header Schema submission (zero financial/PII data)
    $('schema-marketplace').addEventListener('input', renderSchemaPreview);
    $('schema-email').addEventListener('input', renderSchemaPreview);
    $('btn-send-schema').addEventListener('click', () => {
      const btn = $('btn-send-schema');
      const msgEl = $('schema-msg');
      const payload = buildAnonymizedSchemaPayload();
      if (Object.keys(payload.detected_reports || {}).length === 0) {
        msgEl.textContent = 'Drop a Seller Central CSV/TSV file first.';
        return;
      }
      btn.disabled = true;
      btn.textContent = 'Sending Headers...';
      msgEl.textContent = '';

      fetch(FORMSPREE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      })
        .then((res) => {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          msgEl.textContent = 'Sent! Only column headers were shared — we will add native marketplace support within 24h.';
          btn.textContent = 'Headers Sent ✓';
        })
        .catch(() => {
          msgEl.textContent = 'Network error submitting headers — please try again.';
          btn.disabled = false;
          btn.textContent = 'Send Anonymized Headers Only';
        });
    });

    // Modal closing
    $('btn-close-modal').addEventListener('click', closeModal);
    $('case-modal').addEventListener('click', (e) => {
      if (e.target === $('case-modal')) closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeModal();
    });

    // Founding Waitlist Form (Live Formspree with [ClaimBasis] prefix)
    $('waitlist-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const email = $('wl-email').value.trim();
      const gmv = $('wl-gmv').value.trim();
      const current = $('wl-current').value.trim();
      if (!email) return;

      const submitBtn = $('waitlist-form').querySelector('button[type="submit"]');
      const msgEl = $('wl-msg');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Submitting...';
      msgEl.textContent = '';

      fetch(FORMSPREE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          project: 'claimbasis',
          submission_type: 'claimbasis_founding_waitlist',
          _subject: `[ClaimBasis] Founding Flat-Rate Access — ${current || 'FBA Seller'} (${gmv || 'GMV TBD'})`,
          email,
          monthly_fba_gmv: gmv || 'Not specified',
          current_reimbursement_tool: current || 'Not specified',
          recoverable_preview_usd: state.audit ? state.audit.summary.recoverableNowTotal : 0,
          annual_uplift_preview_usd: state.audit ? state.audit.summary.totalAnnualUplift : 0,
        }),
      })
        .then((res) => {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          msgEl.textContent = 'You are on the ClaimBasis Founding Flat-Rate list! We will reach out within 24 hours.';
          $('waitlist-form').reset();
          submitBtn.textContent = 'Request Received ✓';
        })
        .catch(() => {
          msgEl.textContent = 'Network error submitting — please try again in a moment.';
          submitBtn.disabled = false;
          submitBtn.textContent = 'Lock Founding Flat Rate ($49/mo · 0% Commission)';
        });
    });

    // Support deep-links from SEO landing pages: ?demo=sample&tab=idr|cubiscan|tickets
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('demo') === 'sample') {
        loadSampleAudit();
        const targetTab = params.get('tab');
        if (targetTab && ['claims', 'idr', 'cubiscan', 'tickets'].includes(targetTab)) {
          switchTab(targetTab);
        }
      }
    } catch (_) {}
  }

  document.addEventListener('DOMContentLoaded', init);
})();
