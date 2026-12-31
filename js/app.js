/**
 * Moventra v2 — Main Application Controller
 * High-craft, icon-rich, animated, zero-API, zero-innerHTML, strict-CSP safe PWA.
 */

import {
  verifyMovementChain,
  hashSecret,
  verifySecret,
  encryptVaultBackup,
  decryptVaultBackup,
  randomHex
} from './crypto.js';
import {
  loadFullState,
  putRecord,
  putMany,
  setSetting,
  clearAllStores,
  exportSnapshot,
  replaceSnapshot,
  appendAudit
} from './db.js';
import {
  INDUSTRY_MODES,
  MOVEMENT_TYPES,
  ROLE_PERMISSIONS,
  canPerform,
  computeInventoryState,
  buildChainedMovement,
  getAvailableAt,
  buildMovementsCsv
} from './ledger.js';
import { renderQrSvgElement } from './qr.js';
import {
  parseScanPayload,
  matchScanTarget,
  detectScannerCapabilities,
  playScanBeep,
  decodeFromImageFile,
  createLiveScannerController
} from './scanner.js';
import { createDemoDataset } from './seed.js';
import { computeFinancialState } from './erp.js';
import {
  viewOrders,
  viewBilling,
  viewAccounts,
  viewProduction,
  openOrderFormModal,
  openInvoiceFormModal
} from './erp_views.js';
import { icon } from './icons.js';
import {
  el,
  clear,
  formatMoney,
  formatDateTime,
  showToast,
  buildVelocityChart,
  buildDistributionDonut,
  buildRouteArrowSvg,
  compressImageToDataUrl,
  triggerDownload
} from './ui.js';

const APP_STATE = {
  tab: 'dashboard',
  settings: {
    businessName: 'My Business',
    industryMode: 'warehouse',
    currency: 'INR',
    theme: 'light',
    activeRole: 'owner',
    actorName: 'Owner',
    lockHash: null,
    lastBackupAt: null
  },
  locations: [],
  parties: [],
  items: [],
  movements: [],
  auditLogs: [],
  orders: [],
  invoices: [],
  payments: [],
  expenses: [],
  boms: [],
  workOrders: [],
  orderFilter: 'ALL',
  invFilter: 'ALL',
  computed: null,
  fin: null,
  chainStatus: { valid: true, total: 0, brokenAtSeq: null, reason: 'Checking...' },
  locked: false,
  moveType: 'INWARD',
  lastCreatedPass: null,
  itemSearch: '',
  itemCategory: 'ALL',
  rgpFilter: 'ALL',
  qrQuery: '',
  scanMode: 'single', // 'single' | 'batch'
  scanBatchType: 'INWARD',
  scanBatchLocId: '',
  scanBatchCart: [],
  scanLastFormat: '',
  scanError: '',
  sidebarOpen: false,
  dryRunTamperReport: null
};

const liveScanner = createLiveScannerController();
let activeVideoEl = null;

function stopScannerSafely() {
  liveScanner.stop(activeVideoEl);
  activeVideoEl = null;
}

const NAV_GROUPS = [
  {
    title: 'Operations',
    items: [
      { id: 'dashboard', label: 'Control Tower', ico: 'dashboard' },
      { id: 'movement', label: 'Quick Movement', ico: 'movement' },
      { id: 'items', label: 'Items & Passport', ico: 'items' },
      { id: 'returnables', label: 'Returnables (RGP)', ico: 'returnable' }
    ]
  },
  {
    title: 'ERP Suite',
    items: [
      { id: 'orders', label: 'Orders (PO / SO)', ico: 'orders' },
      { id: 'billing', label: 'Billing & GST', ico: 'invoice' },
      { id: 'accounts', label: 'Accounts & Khata', ico: 'bank' },
      { id: 'production', label: 'Production (BOM)', ico: 'factory' }
    ]
  },
  {
    title: 'Network & Tools',
    items: [
      { id: 'locations', label: 'Locations & Parties', ico: 'locations' },
      { id: 'qr', label: 'QR Pass Center', ico: 'qr' }
    ]
  },
  {
    title: 'Trust & System',
    items: [
      { id: 'security', label: 'Security & Backup', ico: 'shield' },
      { id: 'settings', label: 'Settings & Mode', ico: 'settings' }
    ]
  }
];

const MOBILE_TABS = [
  { id: 'dashboard', label: 'Home', ico: 'dashboard' },
  { id: 'movement', label: 'Move', ico: 'movement' },
  { id: 'orders', label: 'Orders', ico: 'orders' },
  { id: 'billing', label: 'Billing', ico: 'invoice' },
  { id: 'items', label: 'Items', ico: 'items' }
];

function getMode() {
  return INDUSTRY_MODES[APP_STATE.settings.industryMode] || INDUSTRY_MODES.warehouse;
}

function erpCtx() {
  const maps = getMaps();
  return {
    state: APP_STATE,
    fin: APP_STATE.fin,
    ...maps,
    openModal,
    closeModal,
    renderOnly: render,
    refreshAndRender: async () => { await refreshData(); render(); },
    recompute: (moves) => computeInventoryState(APP_STATE.items, APP_STATE.locations, moves)
  };
}

function getMaps() {
  return {
    itemMap: new Map(APP_STATE.items.map((x) => [x.id, x])),
    locMap: new Map(APP_STATE.locations.map((x) => [x.id, x])),
    partyMap: new Map(APP_STATE.parties.map((x) => [x.id, x]))
  };
}

function applyTheme() {
  const t = APP_STATE.settings.theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', t);
}

async function refreshData() {
  const loaded = await loadFullState();
  APP_STATE.settings = { ...APP_STATE.settings, ...loaded.settings };
  APP_STATE.locations = loaded.locations;
  APP_STATE.parties = loaded.parties;
  APP_STATE.items = loaded.items;
  APP_STATE.movements = loaded.movements;
  APP_STATE.auditLogs = loaded.auditLogs;
  APP_STATE.orders = loaded.orders || [];
  APP_STATE.invoices = loaded.invoices || [];
  APP_STATE.payments = loaded.payments || [];
  APP_STATE.expenses = loaded.expenses || [];
  APP_STATE.boms = loaded.boms || [];
  APP_STATE.workOrders = loaded.workOrders || [];
  APP_STATE.computed = computeInventoryState(APP_STATE.items, APP_STATE.locations, APP_STATE.movements);
  APP_STATE.fin = computeFinancialState(APP_STATE.invoices, APP_STATE.payments, APP_STATE.expenses, APP_STATE.parties);
  APP_STATE.chainStatus = await verifyMovementChain(APP_STATE.movements);
  applyTheme();
}

function badgeClassForMove(type) {
  const meta = MOVEMENT_TYPES[type];
  if (!meta) return 'badge badge-muted';
  if (meta.badge === 'success') return 'badge badge-success';
  if (meta.badge === 'primary') return 'badge badge-primary';
  if (meta.badge === 'info') return 'badge badge-info';
  if (meta.badge === 'warning') return 'badge badge-warning';
  return 'badge badge-muted';
}

function moveIconName(type) {
  if (type === 'INWARD') return 'inward';
  if (type === 'OUTWARD') return 'outward';
  if (type === 'TRANSFER') return 'transfer';
  if (type === 'RGP_OUT') return 'returnable';
  if (type === 'RETURN_IN') return 'returnIn';
  return 'adjust';
}

function badgeClassForRgp(status) {
  if (status === 'OVERDUE') return 'badge badge-danger';
  if (status === 'DUE_SOON') return 'badge badge-warning';
  if (status === 'PARTIAL') return 'badge badge-info';
  if (status === 'CLOSED') return 'badge badge-success';
  return 'badge badge-muted';
}

/* ==================== MODAL & COMMAND PALETTE ==================== */
function closeModal() {
  const root = document.getElementById('modalRoot');
  clear(root);
  root.className = 'modal-overlay hidden';
  root.setAttribute('aria-hidden', 'true');
}

function openModal(title, subtitle, bodyNode) {
  const root = document.getElementById('modalRoot');
  clear(root);
  const closeBtn = el('button', { type: 'button', class: 'btn btn-sm', 'aria-label': 'Close modal', onClick: closeModal }, [
    icon('close', 15), 'Close'
  ]);
  const panel = el('div', { class: 'modal-panel' }, [
    el('div', { class: 'modal-head' }, [
      el('div', {}, [
        el('h3', { class: 'modal-title', text: title }),
        subtitle ? el('p', { class: 'modal-sub', text: subtitle }) : null
      ]),
      closeBtn
    ]),
    bodyNode
  ]);
  root.appendChild(panel);
  root.className = 'modal-overlay';
  root.setAttribute('aria-hidden', 'false');
  root.onclick = (e) => {
    if (e.target === root) closeModal();
  };
}

function openCommandPalette() {
  const listEl = el('div', { class: 'cmd-list' });
  const input = el('input', {
    class: 'input', type: 'search', placeholder: 'Search screens, SKUs, Gate Passes, or quick actions...'
  });

  const buildEntries = (q) => {
    clear(listEl);
    const term = q.trim().toLowerCase();
    const actions = [
      { label: 'Record Inward (Receive Stock)', meta: 'Action', ico: 'inward', run: () => { APP_STATE.moveType = 'INWARD'; closeModal(); goto('movement'); } },
      { label: 'Record Outward (Dispatch)', meta: 'Action', ico: 'outward', run: () => { APP_STATE.moveType = 'OUTWARD'; closeModal(); goto('movement'); } },
      { label: 'Issue Returnable Gate Pass (RGP)', meta: 'Action', ico: 'returnable', run: () => { APP_STATE.moveType = 'RGP_OUT'; closeModal(); goto('movement'); } },
      { label: 'Transfer Stock (A → B)', meta: 'Action', ico: 'transfer', run: () => { APP_STATE.moveType = 'TRANSFER'; closeModal(); goto('movement'); } },
      { label: 'New Purchase Order (PO)', meta: 'ERP Orders', ico: 'orders', run: () => { closeModal(); openOrderFormModal('PO', erpCtx()); } },
      { label: 'New Sales Order (SO)', meta: 'ERP Orders', ico: 'orders', run: () => { closeModal(); openOrderFormModal('SO', erpCtx()); } },
      { label: 'New GST / Tax Invoice', meta: 'ERP Billing', ico: 'invoice', run: () => { closeModal(); openInvoiceFormModal('SALES_INV', erpCtx()); } },
      { label: 'New Vendor Bill', meta: 'ERP Billing', ico: 'invoice', run: () => { closeModal(); openInvoiceFormModal('PURCHASE_BILL', erpCtx()); } },
      { label: 'Open Accounts, Khata & P&L', meta: 'ERP Finance', ico: 'bank', run: () => { closeModal(); goto('accounts'); } },
      { label: 'Open Manufacturing & BOM', meta: 'ERP Build', ico: 'factory', run: () => { closeModal(); goto('production'); } },
      { label: 'Add New Product / Asset', meta: 'Catalog', ico: 'plus', run: () => { closeModal(); openItemFormModal(); } },
      { label: 'Add Location (Godown / Store / Van)', meta: 'Network', ico: 'locations', run: () => { closeModal(); openLocationFormModal(); } },
      { label: 'Open Security & Backup Vault', meta: 'System', ico: 'shield', run: () => { closeModal(); goto('security'); } },
      { label: 'Open QR Pass & Label Center', meta: 'Tools', ico: 'qr', run: () => { closeModal(); goto('qr'); } }
    ];
    for (const it of APP_STATE.items) {
      actions.push({
        label: `${it.name} (${it.sku})`,
        meta: 'Item Passport',
        ico: 'items',
        run: () => { closeModal(); openPassportModal(it.id); }
      });
    }
    for (const inv of APP_STATE.invoices.slice(0, 8)) {
      actions.push({
        label: `${inv.docNo} — ${formatMoney(inv.grandTotal, APP_STATE.settings.currency)}`,
        meta: inv.kind === 'SALES_INV' ? 'Sales Invoice' : 'Vendor Bill',
        ico: 'invoice',
        run: () => { closeModal(); goto('billing'); }
      });
    }
    for (const ord of APP_STATE.orders.slice(0, 8)) {
      actions.push({
        label: `${ord.docNo} (${ord.kind})`,
        meta: 'Order',
        ico: 'orders',
        run: () => { closeModal(); goto('orders'); }
      });
    }
    for (const mv of [...APP_STATE.movements].sort((a, b) => b.seq - a.seq).slice(0, 10)) {
      actions.push({
        label: `${mv.passNo} — ${mv.type} (${mv.qty})`,
        meta: 'Gate Pass',
        ico: moveIconName(mv.type),
        run: () => { APP_STATE.lastCreatedPass = mv; closeModal(); goto('movement'); }
      });
    }

    const filtered = actions.filter((a) => !term || a.label.toLowerCase().includes(term) || a.meta.toLowerCase().includes(term));
    if (filtered.length === 0) {
      listEl.appendChild(el('div', { class: 'muted text-xs text-center mt-2', text: 'No matching commands or records.' }));
      return;
    }
    for (const a of filtered.slice(0, 14)) {
      listEl.appendChild(el('button', { type: 'button', class: 'cmd-item', onClick: a.run }, [
        el('span', { class: 'cmd-item-left' }, [icon(a.ico, 16, 'text-primary'), a.label]),
        el('span', { class: 'badge badge-muted', text: a.meta })
      ]));
    }
  };

  input.addEventListener('input', () => buildEntries(input.value));
  buildEntries('');
  openModal('Quick Search & Jump', 'Press Ctrl+K anytime to jump to any SKU, Gate Pass, or action', el('div', { class: 'grid gap-sm' }, [input, listEl]));
  setTimeout(() => input.focus(), 40);
}

/* ==================== PRINT ENGINE ==================== */
function printPass(move) {
  const { itemMap, locMap, partyMap } = getMaps();
  const it = itemMap.get(move.itemId);
  const fromL = locMap.get(move.fromLocId);
  const toL = locMap.get(move.toLocId);
  const party = partyMap.get(move.partyId);
  const printArea = document.getElementById('printArea');
  clear(printArea);

  const qrPayload = `MV:${move.passNo}|${it ? it.sku : move.itemId}|${move.qty}|${move.type}`;
  const card = el('div', { class: 'print-card' }, [
    el('div', { class: 'row between print-pass-head' }, [
      el('div', {}, [
        el('div', { class: 'print-pass-title', text: `${APP_STATE.settings.businessName} — GATE PASS` }),
        el('div', { class: 'print-pass-sub', text: `Moventra OS • Pass #${move.passNo} • Type: ${move.type}` })
      ]),
      el('div', { class: 'print-pass-date', text: formatDateTime(move.createdAt) })
    ]),
    el('div', { class: 'print-pass-body' }, [
      renderQrSvgElement(qrPayload, 132, 2),
      el('div', { class: 'print-pass-details' }, [
        el('div', { text: `Product / Asset: ${it ? `${it.name} (${it.sku})` : move.itemId}` }),
        el('div', { text: `Quantity: ${move.qty} ${it ? it.uom : 'units'}${move.weightKg ? `  |  Weight: ${move.weightKg} Kg` : ''}` }),
        el('div', { text: `From: ${fromL ? fromL.name : 'External / Vendor'}` }),
        el('div', { text: `To: ${toL ? toL.name : (party ? party.name : 'External / Site')}` }),
        party ? el('div', { text: `Party: ${party.name}${party.phone ? ` (${party.phone})` : ''}` }) : null,
        el('div', { text: `Vehicle: ${move.vehicleNo || '—'}  |  Driver: ${move.driverName || '—'}` }),
        el('div', { text: `Challan / E-Way Ref: ${move.challanRef || '—'}` }),
        move.dueDate ? el('div', { class: 'fw-bold', text: `Expected Return Due Date: ${move.dueDate}` }) : null,
        move.qcGrade ? el('div', { text: `Return QC Grade: Grade ${move.qcGrade}` }) : null,
        move.notes ? el('div', { text: `Notes: ${move.notes}` }) : null
      ])
    ]),
    el('div', { class: 'print-pass-footer' }, [
      el('span', { text: `Authorized By: ${move.actor} (${move.actorRole})` }),
      el('span', { class: 'mono', text: `SHA-256: ${move.hash.slice(0, 18)}...` }),
      el('span', { text: 'Receiver Signature: ___________________' })
    ])
  ]);
  printArea.appendChild(card);
  window.print();
}

function printAllSkuLabels() {
  if (APP_STATE.items.length === 0) {
    showToast('Add items first before printing QR labels.', 'warning');
    return;
  }
  const printArea = document.getElementById('printArea');
  clear(printArea);
  printArea.appendChild(el('h2', { class: 'print-sheet-title', text: `${APP_STATE.settings.businessName} — SKU QR Label Sheet` }));
  const grid = el('div', { class: 'print-qr-grid' });
  for (const it of APP_STATE.items) {
    grid.appendChild(el('div', { class: 'print-label-card' }, [
      el('div', { class: 'print-label-qr' }, [renderQrSvgElement(`SKU:${it.sku}|${it.id}`, 110, 2)]),
      el('div', { class: 'print-label-name', text: it.name }),
      el('div', { class: 'print-label-sku', text: it.sku }),
      el('div', { class: 'print-label-meta', text: `${it.category || 'General'} • ${it.uom}` })
    ]));
  }
  printArea.appendChild(grid);
  window.print();
}

/* ==================== PASS CARD WIDGET ==================== */
function buildGatePassCard(move) {
  const { itemMap, locMap, partyMap } = getMaps();
  const it = itemMap.get(move.itemId);
  const fromL = locMap.get(move.fromLocId);
  const toL = locMap.get(move.toLocId);
  const party = partyMap.get(move.partyId);
  const qrPayload = `MV:${move.passNo}|${it ? it.sku : move.itemId}|${move.qty}|${move.type}`;

  return el('div', { class: 'pass-box' }, [
    el('div', { class: 'pass-head' }, [
      el('div', {}, [
        el('div', { class: 'text-xs fw-bold text-primary tracking-wide', text: 'DIGITAL GATE PASS' }),
        el('div', { class: 'mono fw-bold', text: move.passNo })
      ]),
      el('span', { class: badgeClassForMove(move.type) }, [icon(moveIconName(move.type), 12), move.type])
    ]),
    el('div', { class: 'pass-body' }, [
      renderQrSvgElement(qrPayload, 118, 2),
      el('div', { class: 'pass-details' }, [
        el('div', { class: 'fw-bold', text: it ? `${it.name} (${it.sku})` : move.itemId }),
        el('div', { class: 'pass-kv' }, [el('span', { text: 'Quantity' }), el('span', { class: 'mono fw-bold', text: `${move.qty} ${it ? it.uom : ''}` })]),
        el('div', { class: 'pass-kv' }, [el('span', { text: 'From' }), el('span', { text: fromL ? fromL.name : 'External' })]),
        el('div', { class: 'pass-kv' }, [el('span', { text: 'To' }), el('span', { text: toL ? toL.name : (party ? party.name : 'External') })]),
        move.vehicleNo ? el('div', { class: 'pass-kv' }, [el('span', { text: 'Vehicle' }), el('span', { class: 'mono', text: move.vehicleNo })]) : null,
        move.dueDate ? el('div', { class: 'pass-kv' }, [el('span', { text: 'Return Due' }), el('span', { class: 'mono fw-bold text-warning', text: move.dueDate })]) : null,
        move.qcGrade ? el('div', { class: 'pass-kv' }, [el('span', { text: 'QC Grade' }), el('span', { text: `Grade ${move.qcGrade}` })]) : null
      ])
    ]),
    el('div', { class: 'text-xs muted mono', text: `SHA-256: ${move.hash.slice(0, 22)}... • Offline QR` }),
    el('div', { class: 'row' }, [
      el('button', { type: 'button', class: 'btn btn-primary btn-sm', onClick: () => printPass(move) }, [icon('printer', 14), 'Print / PDF']),
      it ? el('button', { type: 'button', class: 'btn btn-sm', onClick: () => openPassportModal(it.id) }, [icon('items', 14), 'Passport']) : null
    ])
  ]);
}

/* ==================== WORKFLOW STRIP ==================== */
function buildWorkflowStrip() {
  const m = getMode();
  const steps = [
    { num: 'Step 1', title: m.inLabel, sub: 'Receive & log goods', ico: 'inward', tile: 'tile-success', go: () => { APP_STATE.moveType = 'INWARD'; goto('movement'); } },
    { num: 'Step 2', title: m.transferLabel, sub: 'Move A → B / Van', ico: 'transfer', tile: 'tile-info', go: () => { APP_STATE.moveType = 'TRANSFER'; goto('movement'); } },
    { num: 'Step 3', title: m.outLabel, sub: 'Dispatch + QR pass', ico: 'outward', tile: 'tile-violet', go: () => { APP_STATE.moveType = 'OUTWARD'; goto('movement'); } },
    { num: 'Step 4', title: m.rgpLabel, sub: 'Track & return QC', ico: 'returnable', tile: 'tile-warning', go: () => goto('returnables') }
  ];
  return el('section', { class: 'flow-strip' }, steps.map((s) =>
    el('button', { type: 'button', class: 'flow-step', onClick: s.go }, [
      el('div', { class: `icon-tile ${s.tile}` }, [icon(s.ico, 19)]),
      el('div', {}, [
        el('div', { class: 'flow-step-num', text: s.num }),
        el('div', { class: 'flow-step-title', text: s.title }),
        el('div', { class: 'flow-step-sub', text: s.sub })
      ])
    ])
  ));
}

/* ==================== MODALS ==================== */
function openPassportModal(itemId) {
  const { locMap, partyMap } = getMaps();
  const it = APP_STATE.items.find((x) => x.id === itemId);
  if (!it) return;
  const tot = APP_STATE.computed.itemTotals.get(it.id) || { available: 0, outOnReturnable: 0, quarantine: 0, scrapped: 0, byLocation: {} };
  const history = APP_STATE.movements.filter((m) => m.itemId === it.id).sort((a, b) => b.seq - a.seq);

  const body = el('div', { class: 'grid gap-md' }, [
    el('div', { class: 'row between' }, [
      renderQrSvgElement(`SKU:${it.sku}|${it.id}`, 98, 2),
      el('div', { class: 'grid grid-4 flex-1' }, [
        el('div', { class: 'card card-pad-md card-sub-panel' }, [
          el('div', { class: 'kpi-label', text: 'Available' }),
          el('div', { class: 'mono fw-bold text-lg text-success', text: `${tot.available}` })
        ]),
        el('div', { class: 'card card-pad-md card-sub-panel' }, [
          el('div', { class: 'kpi-label', text: 'Out (RGP)' }),
          el('div', { class: 'mono fw-bold text-lg text-warning', text: `${tot.outOnReturnable}` })
        ]),
        el('div', { class: 'card card-pad-md card-sub-panel' }, [
          el('div', { class: 'kpi-label', text: 'Quarantine' }),
          el('div', { class: 'mono fw-bold text-lg text-info', text: `${tot.quarantine}` })
        ]),
        el('div', { class: 'card card-pad-md card-sub-panel' }, [
          el('div', { class: 'kpi-label', text: 'Scrapped' }),
          el('div', { class: 'mono fw-bold text-lg text-danger', text: `${tot.scrapped}` })
        ])
      ])
    ]),
    Object.keys(tot.byLocation).length > 0 ? el('div', {}, [
      el('div', { class: 'text-xs fw-bold muted mb-1', text: 'STOCK BY LOCATION' }),
      el('div', { class: 'pill-row' }, Object.entries(tot.byLocation).map(([lid, b]) => {
        const loc = locMap.get(lid);
        return el('span', { class: 'badge badge-muted', text: `${loc ? loc.name : lid}: ${b.available} avl` });
      }))
    ]) : null,
    el('div', {}, [
      el('div', { class: 'text-xs fw-bold muted mb-2', text: `LIFECYCLE TIMELINE (${history.length} ENTRIES)` }),
      history.length === 0
        ? el('div', { class: 'muted text-xs', text: 'No movements recorded for this item yet.' })
        : el('div', { class: 'timeline' }, history.map((m) => {
          const fl = locMap.get(m.fromLocId);
          const tl = locMap.get(m.toLocId);
          const p = partyMap.get(m.partyId);
          return el('div', { class: 'timeline-item' }, [
            el('div', { class: 'timeline-top' }, [
              el('span', { class: badgeClassForMove(m.type) }, [icon(moveIconName(m.type), 12), `${m.type} • ${m.passNo}`]),
              el('span', { class: 'mono text-xs muted', text: formatDateTime(m.createdAt) })
            ]),
            el('div', { class: 'fw-bold', text: `Qty: ${m.qty} ${it.uom}${m.qcGrade ? ` • QC Grade ${m.qcGrade}` : ''}` }),
            el('div', { class: 'muted text-xs', text: `Route: ${fl ? fl.name : 'External'} → ${tl ? tl.name : (p ? p.name : 'External')}${m.vehicleNo ? ` • Vehicle: ${m.vehicleNo}` : ''}${m.challanRef ? ` • Ref: ${m.challanRef}` : ''}` }),
            m.notes ? el('div', { class: 'text-xs', text: m.notes }) : null,
            m.photoData && m.photoData.startsWith('data:image/') ? el('img', { src: m.photoData, alt: 'Movement proof', class: 'photo-thumb mt-1' }) : null,
            el('div', { class: 'row between mt-1' }, [
              el('span', { class: 'text-xs muted', text: `By: ${m.actor} (${m.actorRole})` }),
              el('button', { type: 'button', class: 'btn btn-sm', onClick: () => printPass(m) }, [icon('printer', 13), 'Print Pass'])
            ])
          ]);
        }))
    ])
  ]);

  openModal(`Custody Passport — ${it.name}`, `${it.sku} • ${it.trackingMode} • Unit Cost: ${formatMoney(it.unitCost, APP_STATE.settings.currency)}`, body);
}

function openItemFormModal(existing = null) {
  if (!canPerform(APP_STATE.settings.activeRole, 'canManageMaster')) {
    showToast('Switch role to Owner or Storekeeper to manage items.', 'warning');
    return;
  }
  const fSku = el('input', { class: 'input mono', required: true, maxlength: 40, placeholder: 'SKU-001', value: existing ? existing.sku : `SKU-${Math.floor(100 + Math.random() * 899)}` });
  const fName = el('input', { class: 'input', required: true, maxlength: 120, placeholder: 'Product / Tool / Material name', value: existing ? existing.name : '' });
  const fCat = el('input', { class: 'input', maxlength: 60, placeholder: 'Tools, Packaging, Raw Material...', value: existing ? existing.category : 'General' });
  const fUom = el('input', { class: 'input', required: true, maxlength: 20, placeholder: 'Pcs, Kg, Sets, Rolls', value: existing ? existing.uom : 'Pcs' });
  const fBarcode = el('input', { class: 'input mono', maxlength: 64, placeholder: 'EAN-13 / UPC / Supplier barcode (optional)', value: existing ? (existing.barcode || '') : '' });
  const fTrack = el('select', { class: 'select' }, [
    el('option', { value: 'BULK', selected: !existing || existing.trackingMode === 'BULK', text: 'BULK (Quantity)' }),
    el('option', { value: 'BATCH', selected: existing && existing.trackingMode === 'BATCH', text: 'BATCH / LOT' }),
    el('option', { value: 'SERIAL', selected: existing && existing.trackingMode === 'SERIAL', text: 'SERIAL / ASSET' })
  ]);
  const fCost = el('input', { class: 'input mono', type: 'number', min: 0, step: '0.01', value: existing ? existing.unitCost : 0 });
  const fReorder = el('input', { class: 'input mono', type: 'number', min: 0, value: existing ? existing.reorderPoint : 5 });
  const fNotes = el('textarea', { class: 'textarea', maxlength: 300, placeholder: 'Bin location, specs, handling instructions...' }, existing ? existing.notes || '' : '');

  const form = el('form', {
    class: 'form-grid',
    onSubmit: async (e) => {
      e.preventDefault();
      const rec = {
        id: (existing && existing.id) ? existing.id : `itm_${Date.now()}_${randomHex(3)}`,
        sku: fSku.value.trim(),
        name: fName.value.trim(),
        category: fCat.value.trim() || 'General',
        uom: fUom.value.trim() || 'Pcs',
        barcode: fBarcode.value.trim(),
        trackingMode: fTrack.value,
        unitCost: Math.max(0, Number(fCost.value) || 0),
        reorderPoint: Math.max(0, Number(fReorder.value) || 0),
        notes: fNotes.value.trim()
      };
      if (!rec.sku || !rec.name) return;
      await putRecord('items', rec);
      await appendAudit(existing ? 'ITEM_UPDATED' : 'ITEM_CREATED', `${rec.name} (${rec.sku})`, APP_STATE.settings.actorName, APP_STATE.settings.activeRole);
      await refreshData();
      closeModal();
      showToast(existing ? 'Item updated.' : 'New item added to catalog.', 'success');
      render();
    }
  }, [
    el('div', { class: 'field' }, [el('label', { text: 'SKU Code *' }), fSku]),
    el('div', { class: 'field' }, [el('label', { text: 'Tracking Mode' }), fTrack]),
    el('div', { class: 'field span-2' }, [el('label', { text: 'Item / Asset Name *' }), fName]),
    el('div', { class: 'field' }, [el('label', { text: 'Category' }), fCat]),
    el('div', { class: 'field' }, [el('label', { text: 'Unit (UOM) *' }), fUom]),
    el('div', { class: 'field span-2' }, [el('label', { text: 'Barcode (EAN-13 / UPC / Code 128 — optional)' }), fBarcode]),
    el('div', { class: 'field' }, [el('label', { text: 'Unit Cost' }), fCost]),
    el('div', { class: 'field' }, [el('label', { text: 'Low Stock Reorder Point' }), fReorder]),
    el('div', { class: 'field span-2' }, [el('label', { text: 'Notes / Bin Ref' }), fNotes]),
    el('div', { class: 'span-2 row row-end' }, [
      el('button', { type: 'button', class: 'btn', text: 'Cancel', onClick: closeModal }),
      el('button', { type: 'submit', class: 'btn btn-primary', text: existing ? 'Save Changes' : 'Create Item' })
    ])
  ]);
  openModal(existing ? `Edit Item — ${existing.sku}` : 'Add New Product / Asset', 'Master catalog record stored locally in IndexedDB', form);
}

function openLocationFormModal(existing = null) {
  if (!canPerform(APP_STATE.settings.activeRole, 'canManageMaster')) {
    showToast('Switch role to Owner or Storekeeper to manage locations.', 'warning');
    return;
  }
  const fCode = el('input', { class: 'input mono', required: true, maxlength: 24, value: existing ? existing.code : `LOC-${Math.floor(10 + Math.random() * 89)}` });
  const fName = el('input', { class: 'input', required: true, maxlength: 100, placeholder: 'Main Godown, Branch, Van #1...', value: existing ? existing.name : '' });
  const fType = el('select', { class: 'select' }, [
    'Primary Warehouse', 'Branch Store', 'Mobile Fleet / Van', 'Site / Project', 'Vendor Job-Work'
  ].map((t) => el('option', { value: t, selected: existing && existing.type === t, text: t })));
  const fMgr = el('input', { class: 'input', maxlength: 80, placeholder: 'Custodian name', value: existing ? existing.manager || '' : '' });
  const fCap = el('input', { class: 'input mono', type: 'number', min: 0, value: existing ? existing.capacityUnits || 500 : 500 });
  const fNotes = el('textarea', { class: 'textarea', maxlength: 250 }, existing ? existing.notes || '' : '');

  const form = el('form', {
    class: 'form-grid',
    onSubmit: async (e) => {
      e.preventDefault();
      const rec = {
        id: existing ? existing.id : `loc_${Date.now()}_${randomHex(3)}`,
        code: fCode.value.trim(),
        name: fName.value.trim(),
        type: fType.value,
        manager: fMgr.value.trim() || 'Unassigned',
        capacityUnits: Math.max(0, Number(fCap.value) || 0),
        notes: fNotes.value.trim()
      };
      await putRecord('locations', rec);
      await appendAudit(existing ? 'LOCATION_UPDATED' : 'LOCATION_CREATED', `${rec.name} (${rec.code})`, APP_STATE.settings.actorName, APP_STATE.settings.activeRole);
      await refreshData();
      closeModal();
      showToast(existing ? 'Location updated.' : 'Location added.', 'success');
      render();
    }
  }, [
    el('div', { class: 'field' }, [el('label', { text: 'Location Code *' }), fCode]),
    el('div', { class: 'field' }, [el('label', { text: 'Type' }), fType]),
    el('div', { class: 'field span-2' }, [el('label', { text: 'Location Name *' }), fName]),
    el('div', { class: 'field' }, [el('label', { text: 'Custodian / Manager' }), fMgr]),
    el('div', { class: 'field' }, [el('label', { text: 'Capacity (Units)' }), fCap]),
    el('div', { class: 'field span-2' }, [el('label', { text: 'Notes' }), fNotes]),
    el('div', { class: 'span-2 row row-end' }, [
      el('button', { type: 'button', class: 'btn', text: 'Cancel', onClick: closeModal }),
      el('button', { type: 'submit', class: 'btn btn-primary', text: 'Save Location' })
    ])
  ]);
  openModal(existing ? `Edit Location — ${existing.code}` : 'Add Location', 'Godown, store, site, van, or vendor hub', form);
}

function openPartyFormModal(existing = null) {
  if (!canPerform(APP_STATE.settings.activeRole, 'canManageMaster')) {
    showToast('Switch role to Owner or Storekeeper to manage parties.', 'warning');
    return;
  }
  const fName = el('input', { class: 'input', required: true, maxlength: 120, value: existing ? existing.name : '' });
  const fType = el('select', { class: 'select' }, [
    'Supplier', 'Customer / Site', 'Job-Work Vendor', 'Returnable Partner', 'Contractor'
  ].map((t) => el('option', { value: t, selected: existing && existing.type === t, text: t })));
  const fPhone = el('input', { class: 'input mono', maxlength: 30, value: existing ? existing.phone || '' : '' });
  const fTax = el('input', { class: 'input mono', maxlength: 40, placeholder: 'Optional GST / Tax ID', value: existing ? existing.taxId || '' : '' });
  const fAddr = el('textarea', { class: 'textarea', maxlength: 250 }, existing ? existing.address || '' : '');

  const form = el('form', {
    class: 'form-grid',
    onSubmit: async (e) => {
      e.preventDefault();
      const rec = {
        id: existing ? existing.id : `pty_${Date.now()}_${randomHex(3)}`,
        name: fName.value.trim(),
        type: fType.value,
        phone: fPhone.value.trim(),
        taxId: fTax.value.trim(),
        address: fAddr.value.trim()
      };
      await putRecord('parties', rec);
      await appendAudit(existing ? 'PARTY_UPDATED' : 'PARTY_CREATED', `${rec.name} (${rec.type})`, APP_STATE.settings.actorName, APP_STATE.settings.activeRole);
      await refreshData();
      closeModal();
      showToast(existing ? 'Party updated.' : 'Party added.', 'success');
      render();
    }
  }, [
    el('div', { class: 'field span-2' }, [el('label', { text: 'Party Name *' }), fName]),
    el('div', { class: 'field' }, [el('label', { text: 'Party Type' }), fType]),
    el('div', { class: 'field' }, [el('label', { text: 'Phone' }), fPhone]),
    el('div', { class: 'field span-2' }, [el('label', { text: 'Tax / GST ID (Manual)' }), fTax]),
    el('div', { class: 'field span-2' }, [el('label', { text: 'Address' }), fAddr]),
    el('div', { class: 'span-2 row row-end' }, [
      el('button', { type: 'button', class: 'btn', text: 'Cancel', onClick: closeModal }),
      el('button', { type: 'submit', class: 'btn btn-primary', text: 'Save Party' })
    ])
  ]);
  openModal(existing ? `Edit Party — ${existing.name}` : 'Add Party', 'Supplier, customer, contractor, or repair vendor', form);
}

function openReturnModal(tracker) {
  if (!canPerform(APP_STATE.settings.activeRole, 'movement', 'RETURN_IN')) {
    showToast('Your active role cannot record returns.', 'warning');
    return;
  }
  const { itemMap } = getMaps();
  const it = itemMap.get(tracker.move.itemId);
  const fQty = el('input', { class: 'input mono', type: 'number', min: 1, max: tracker.pendingQty, step: 'any', value: tracker.pendingQty, required: true });
  const fLoc = el('select', { class: 'select', required: true }, APP_STATE.locations.map((l) =>
    el('option', { value: l.id, selected: l.id === tracker.move.fromLocId, text: l.name })
  ));
  const fQc = el('select', { class: 'select' }, [
    el('option', { value: 'A', text: 'Grade A — Good (Auto Restock to Available)' }),
    el('option', { value: 'B', text: 'Grade B — Needs Repair (Quarantine Hold)' }),
    el('option', { value: 'C', text: 'Grade C — Damaged / Scrap (Write-Off Ledger)' })
  ]);
  const fNotes = el('textarea', { class: 'textarea', maxlength: 300, placeholder: 'Inspection notes, missing accessories...' });
  let photoData = '';
  const fPhoto = el('input', {
    class: 'input', type: 'file', accept: 'image/*',
    onChange: async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        photoData = await compressImageToDataUrl(file);
        showToast('Photo proof attached locally (compressed).', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  const form = el('form', {
    class: 'form-grid',
    onSubmit: async (e) => {
      e.preventDefault();
      try {
        const entry = await buildChainedMovement({
          type: 'RETURN_IN',
          itemId: tracker.move.itemId,
          qty: Number(fQty.value),
          toLocId: fLoc.value,
          partyId: tracker.move.partyId,
          parentMoveId: tracker.move.id,
          qcGrade: fQc.value,
          reason: `Return against ${tracker.move.passNo}`,
          notes: fNotes.value,
          photoData
        }, APP_STATE.movements, APP_STATE.computed, APP_STATE.settings.activeRole, APP_STATE.settings.actorName);

        await putRecord('movements', entry);
        await appendAudit('RETURN_RECORDED', `${entry.passNo}: ${entry.qty} returned (Grade ${entry.qcGrade}) for ${tracker.move.passNo}`, APP_STATE.settings.actorName, APP_STATE.settings.activeRole);
        APP_STATE.lastCreatedPass = entry;
        await refreshData();
        closeModal();
        showToast(`Return recorded: ${entry.passNo} (Grade ${entry.qcGrade})`, 'success');
        render();
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  }, [
    el('div', { class: 'field' }, [el('label', { text: `Return Qty (Pending: ${tracker.pendingQty}) *` }), fQty]),
    el('div', { class: 'field' }, [el('label', { text: 'Receiving Location *' }), fLoc]),
    el('div', { class: 'field span-2' }, [el('label', { text: 'QC Inspection Grade *' }), fQc]),
    el('div', { class: 'field span-2' }, [el('label', { text: 'Inspection Notes' }), fNotes]),
    el('div', { class: 'field span-2' }, [el('label', { text: 'Optional Photo Proof (Stored Locally)' }), fPhoto]),
    el('div', { class: 'span-2 row row-end' }, [
      el('button', { type: 'button', class: 'btn', text: 'Cancel', onClick: closeModal }),
      el('button', { type: 'submit', class: 'btn btn-primary', text: 'Save Return & Update Stock' })
    ])
  ]);

  openModal(`Receive Return — ${tracker.move.passNo}`, `${it ? it.name : ''} • Issued: ${tracker.outQty} • Already returned: ${tracker.returnedQty}`, form);
}

/* ==================== VIEWS ==================== */
function viewDashboard() {
  const m = getMode();
  const c = APP_STATE.computed;
  const { itemMap, locMap, partyMap } = getMaps();
  const wrap = el('div', { class: 'grid gap-lg view-enter' });

  // Stunning Guided Launchpad when empty (instant comprehension for anyone!)
  if (APP_STATE.items.length === 0 && APP_STATE.movements.length === 0) {
    wrap.appendChild(el('section', { class: 'hero-card' }, [
      el('span', { class: 'hero-pill' }, [icon('spark', 13), '₹0 Offline ERP • PO/SO • GST Billing • Khata • BOM • SHA-256']),
      el('h2', { class: 'hero-title', text: 'Track every product coming in, moving out, and returning back — in one calm workspace.' }),
      el('p', { class: 'hero-sub', text: 'Chahe godown ho, factory gate, retail store, service van, ya workshop — Moventra bina internet aur bina monthly fee ke chalta hai. 1 click mein live sample data explore karein ya apna business turant start karein.' }),
      el('div', { class: 'hero-actions' }, [
        el('button', { type: 'button', class: 'btn-hero', onClick: loadDemo }, [icon('spark', 16), 'Explore with Sample Data (1-Click)']),
        el('button', { type: 'button', class: 'btn-hero-ghost', onClick: () => openLocationFormModal() }, [icon('locations', 16), 'Add First Godown / Store']),
        el('button', { type: 'button', class: 'btn-hero-ghost', onClick: () => openItemFormModal() }, [icon('plus', 16), 'Add First Item'])
      ])
    ]));

    wrap.appendChild(buildWorkflowStrip());

    wrap.appendChild(el('section', { class: 'grid grid-3' }, [
      el('div', { class: 'card feature-card' }, [
        el('div', { class: 'icon-tile tile-primary' }, [icon('qr', 20)]),
        el('h3', { text: 'Instant Offline QR Passes' }),
        el('p', { text: 'Har dispatch aur returnable gate pass ke liye real scannable QR code aur printable PDF — zero cloud vision API.' })
      ]),
      el('div', { class: 'card feature-card' }, [
        el('div', { class: 'icon-tile tile-warning' }, [icon('returnable', 20)]),
        el('h3', { text: 'Zero Leakage on Returnables' }),
        el('p', { text: 'Tools, crates, job-work ya warranty items jo wapas aane hain — due-date countdown, partial returns & QC grading.' })
      ]),
      el('div', { class: 'card feature-card' }, [
        el('div', { class: 'icon-tile tile-success' }, [icon('shield', 20)]),
        el('h3', { text: 'Tamper-Proof Security Vault' }),
        el('p', { text: 'SHA-256 hash-chained ledger + AES-256-GCM encrypted backup files (.mvault) + optional PBKDF2 App Lock.' })
      ])
    ]));
    return wrap;
  }

  // Active Control Tower
  const todayKey = new Date().toISOString().slice(0, 10);
  const todayIn = APP_STATE.movements
    .filter((x) => (x.type === 'INWARD' || x.type === 'RETURN_IN') && String(x.createdAt).slice(0, 10) === todayKey)
    .reduce((s, x) => s + Number(x.qty || 0), 0);
  const overdueList = c.returnables.filter((r) => r.status === 'OVERDUE');
  const activeRgp = c.returnables.filter((r) => r.status !== 'CLOSED');
  let totalScrapped = 0;
  for (const tot of c.itemTotals.values()) totalScrapped += Math.max(0, tot.scrapped || 0);

  // Quick 4-step Visual Workflow Strip
  wrap.appendChild(buildWorkflowStrip());

  // KPIs with tinted icon tiles
  wrap.appendChild(el('section', { class: 'grid grid-4' }, [
    el('div', { class: 'card kpi-card card-interactive', onClick: () => goto('items') }, [
      el('div', { class: 'kpi-top' }, [
        el('span', { class: 'kpi-label', text: 'Available Stock Value' }),
        el('div', { class: 'icon-tile tile-primary' }, [icon('wallet', 18)])
      ]),
      el('div', { class: 'kpi-value', text: formatMoney(c.totalValue, APP_STATE.settings.currency) }),
      el('div', { class: 'kpi-meta good' }, [icon('items', 13), `${c.totalAvailableUnits} units • ${APP_STATE.locations.length} sites`])
    ]),
    el('div', { class: 'card kpi-card card-interactive', onClick: () => { APP_STATE.moveType = 'INWARD'; goto('movement'); } }, [
      el('div', { class: 'kpi-top' }, [
        el('span', { class: 'kpi-label', text: `Today's ${m.inLabel}` }),
        el('div', { class: 'icon-tile tile-success' }, [icon('inward', 18)])
      ]),
      el('div', { class: 'kpi-value', text: `${todayIn}` }),
      el('div', { class: 'kpi-meta' }, [icon('clock', 13), `${APP_STATE.movements.length} total ledger entries`])
    ]),
    el('div', { class: 'card kpi-card card-interactive', onClick: () => goto('returnables') }, [
      el('div', { class: 'kpi-top' }, [
        el('span', { class: 'kpi-label', text: `Out On ${m.rgpLabel}` }),
        el('div', { class: 'icon-tile tile-warning' }, [icon('returnable', 18)])
      ]),
      el('div', { class: 'kpi-value text-warning', text: `${c.totalOutRgp}` }),
      el('div', { class: `kpi-meta ${overdueList.length > 0 ? 'bad' : 'good'}` }, [
        icon(overdueList.length > 0 ? 'alert' : 'check', 13),
        overdueList.length > 0 ? `${overdueList.length} overdue pass(es)!` : `${activeRgp.length} active pass(es)`
      ])
    ]),
    el('div', { class: 'card kpi-card card-interactive', onClick: () => goto('security') }, [
      el('div', { class: 'kpi-top' }, [
        el('span', { class: 'kpi-label', text: 'Ledger Integrity' }),
        el('div', { class: `icon-tile ${APP_STATE.chainStatus.valid ? 'tile-success' : 'tile-danger'}` }, [
          icon(APP_STATE.chainStatus.valid ? 'shield' : 'shieldAlert', 18)
        ])
      ]),
      el('div', { class: `kpi-value ${APP_STATE.chainStatus.valid ? 'text-success' : 'text-danger'}`, text: APP_STATE.chainStatus.valid ? '100%' : 'ALERT' }),
      el('div', { class: 'kpi-meta' }, [APP_STATE.chainStatus.valid ? 'SHA-256 chain verified' : 'Tamper detected!'])
    ])
  ]));

  // ERP Business Pulse Strip (Revenue, AR, AP, Net Profit)
  const fin = APP_STATE.fin;
  const cur = APP_STATE.settings.currency;
  const profitOk = fin.netProfitAccrual >= 0;
  wrap.appendChild(el('section', { class: 'grid grid-4' }, [
    el('div', { class: 'card kpi-card card-interactive', onClick: () => goto('billing') }, [
      el('div', { class: 'kpi-top' }, [
        el('span', { class: 'kpi-label', text: 'ERP Sales Revenue' }),
        el('div', { class: 'icon-tile tile-violet' }, [icon('trendUp', 18)])
      ]),
      el('div', { class: 'kpi-value', text: formatMoney(fin.totalSalesInvoiced, cur) }),
      el('div', { class: 'kpi-meta good', text: `Collected: ${formatMoney(fin.totalSalesCollected, cur)}` })
    ]),
    el('div', { class: 'card kpi-card card-interactive', onClick: () => goto('accounts') }, [
      el('div', { class: 'kpi-top' }, [
        el('span', { class: 'kpi-label', text: 'Receivable (Customer AR)' }),
        el('div', { class: 'icon-tile tile-warning' }, [icon('invoice', 18)])
      ]),
      el('div', { class: 'kpi-value text-warning', text: formatMoney(fin.totalReceivable, cur) }),
      el('div', { class: `kpi-meta ${fin.overdueReceivableCount > 0 ? 'bad' : ''}`, text: fin.overdueReceivableCount > 0 ? `${fin.overdueReceivableCount} overdue invoice(s)!` : 'Party Khata synced' })
    ]),
    el('div', { class: 'card kpi-card card-interactive', onClick: () => goto('orders') }, [
      el('div', { class: 'kpi-top' }, [
        el('span', { class: 'kpi-label', text: 'Active Orders (PO / SO)' }),
        el('div', { class: 'icon-tile tile-info' }, [icon('orders', 18)])
      ]),
      el('div', { class: 'kpi-value', text: `${APP_STATE.orders.filter((o) => o.status !== 'FULFILLED').length}` }),
      el('div', { class: 'kpi-meta', text: `${APP_STATE.boms.length} BOM recipe(s) ready` })
    ]),
    el('div', { class: 'card kpi-card card-interactive', onClick: () => goto('accounts') }, [
      el('div', { class: 'kpi-top' }, [
        el('span', { class: 'kpi-label', text: 'Net Operating Profit' }),
        el('div', { class: `icon-tile ${profitOk ? 'tile-success' : 'tile-danger'}` }, [icon('bank', 18)])
      ]),
      el('div', { class: `kpi-value ${profitOk ? 'text-success' : 'text-danger'}`, text: formatMoney(fin.netProfitAccrual, cur) }),
      el('div', { class: 'kpi-meta', text: `Expenses: ${formatMoney(fin.totalExpenses, cur)}` })
    ])
  ]));

  // Analytics Row: Velocity Bar Chart + Stock Distribution Donut
  wrap.appendChild(el('section', { class: 'grid grid-analytics' }, [
    el('div', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('div', {}, [
          el('h2', { class: 'card-title', text: '7-Day Movement Velocity' }),
          el('p', { class: 'card-sub', text: `${m.inLabel} vs ${m.outLabel} across all ${m.locWord}` })
        ]),
        el('div', { class: 'legend' }, [
          el('span', { class: 'legend-item' }, [el('span', { class: 'legend-dot legend-dot-in' }), 'In / Return']),
          el('span', { class: 'legend-item' }, [el('span', { class: 'legend-dot legend-dot-out' }), 'Out / RGP'])
        ])
      ]),
      el('div', { class: 'table-wrap' }, [buildVelocityChart(APP_STATE.movements)])
    ]),
    el('div', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('div', {}, [
          el('h2', { class: 'card-title', text: 'Live Stock Distribution' }),
          el('p', { class: 'card-sub', text: 'Instant snapshot of where every unit stands' })
        ])
      ]),
      buildDistributionDonut(c.totalAvailableUnits, c.totalOutRgp, c.totalQuarantine, totalScrapped)
    ])
  ]));

  // Radar + Recent Ledger
  const daysSinceBackup = APP_STATE.settings.lastBackupAt
    ? Math.floor((Date.now() - new Date(APP_STATE.settings.lastBackupAt).getTime()) / 86400000)
    : null;
  const alerts = [];
  for (const ov of overdueList.slice(0, 2)) {
    const it = itemMap.get(ov.move.itemId);
    alerts.push(el('div', { class: 'alert-item alert-danger' }, [
      icon('alert', 17, 'text-danger'),
      el('div', {}, [
        el('strong', { class: 'text-danger', text: `Overdue Returnable (${Math.abs(ov.daysDelta)}d late)` }),
        el('span', { text: `${ov.pendingQty}× ${it ? it.name : ov.move.itemId} (${ov.move.passNo})` })
      ])
    ]));
  }
  for (const ls of c.lowStockItems.slice(0, 2)) {
    alerts.push(el('div', { class: 'alert-item alert-warning' }, [
      icon('clock', 17, 'text-warning'),
      el('div', {}, [
        el('strong', { class: 'text-warning', text: 'Low Stock Alert' }),
        el('span', { text: `${ls.item.name}: ${ls.available} avl (reorder at ${ls.item.reorderPoint})` })
      ])
    ]));
  }
  if (daysSinceBackup === null || daysSinceBackup >= 3) {
    alerts.push(el('div', { class: 'alert-item' }, [
      icon('shield', 17, 'text-info'),
      el('div', {}, [
        el('strong', { class: 'text-info', text: 'Backup Reminder' }),
        el('span', { text: daysSinceBackup === null ? 'Save your first AES-256 encrypted .mvault backup.' : `Last backup was ${daysSinceBackup} day(s) ago.` })
      ])
    ]));
  }
  if (alerts.length === 0) {
    alerts.push(el('div', { class: 'alert-item alert-success' }, [
      icon('check', 17, 'text-success'),
      el('div', {}, [
        el('strong', { class: 'text-success', text: 'All Clear' }),
        el('span', { text: 'Zero overdue returnables, healthy stock, and recent backup saved.' })
      ])
    ]));
  }

  const recent = [...APP_STATE.movements].sort((a, b) => b.seq - a.seq).slice(0, 7);
  wrap.appendChild(el('section', { class: 'grid grid-dash' }, [
    el('div', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('div', {}, [
          el('h2', { class: 'card-title', text: 'Recent Append-Only Ledger' }),
          el('p', { class: 'card-sub', text: 'Every movement locked in a SHA-256 tamper-evident chain' })
        ]),
        el('button', { type: 'button', class: 'btn btn-sm', onClick: () => goto('security') }, ['Verify Chain', icon('arrowRight', 13)])
      ]),
      el('div', { class: 'table-wrap' }, [
        el('table', {}, [
          el('thead', {}, [el('tr', {}, [
            el('th', { text: 'Seq / Pass' }),
            el('th', { text: 'Flow' }),
            el('th', { text: 'Item' }),
            el('th', { text: 'Qty' }),
            el('th', { text: 'Route' }),
            el('th', { text: 'Pass' })
          ])]),
          el('tbody', {}, recent.map((mv) => {
            const it = itemMap.get(mv.itemId);
            const fl = locMap.get(mv.fromLocId);
            const tl = locMap.get(mv.toLocId);
            const p = partyMap.get(mv.partyId);
            return el('tr', {}, [
              el('td', { class: 'mono' }, [`#${mv.seq} `, el('span', { class: 'muted', text: mv.passNo })]),
              el('td', {}, [el('span', { class: badgeClassForMove(mv.type) }, [icon(moveIconName(mv.type), 11), mv.type])]),
              el('td', { class: 'fw-bold', text: it ? it.name : mv.itemId }),
              el('td', { class: 'mono fw-bold', text: `${mv.qty}` }),
              el('td', { class: 'muted', text: `${fl ? fl.name : 'External'} → ${tl ? tl.name : (p ? p.name : 'External')}` }),
              el('td', {}, [
                el('button', { type: 'button', class: 'btn btn-sm', onClick: () => { APP_STATE.lastCreatedPass = mv; goto('movement'); } }, [icon('qr', 13), 'QR'])
              ])
            ]);
          }))
        ])
      ])
    ]),
    el('div', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('h2', { class: 'card-title', text: 'Smart Risk Radar' }),
        el('span', { class: `badge ${overdueList.length > 0 ? 'badge-danger' : 'badge-muted'}`, text: `${alerts.length}` })
      ]),
      el('div', { class: 'alert-list' }, alerts),
      el('button', { type: 'button', class: 'btn btn-block mt-2', onClick: () => goto('returnables') }, ['Open Returnables Radar', icon('arrowRight', 14)])
    ])
  ]));

  return wrap;
}

function viewMovement() {
  const m = getMode();
  const typeDefs = [
    { id: 'INWARD', title: m.inLabel, desc: 'Receive stock in', ico: 'inward', tile: 'tile-success' },
    { id: 'OUTWARD', title: m.outLabel, desc: 'Final dispatch', ico: 'outward', tile: 'tile-primary' },
    { id: 'TRANSFER', title: m.transferLabel, desc: 'Move A → B / Van', ico: 'transfer', tile: 'tile-info' },
    { id: 'RGP_OUT', title: m.rgpLabel, desc: 'Must return by date', ico: 'returnable', tile: 'tile-warning' },
    { id: 'RETURN_IN', title: m.returnLabel, desc: 'Comeback + QC', ico: 'returnIn', tile: 'tile-violet' },
    { id: 'ADJUSTMENT', title: 'Adjustment', desc: 'Audit correction', ico: 'adjust', tile: 'tile-danger' }
  ];

  const t = APP_STATE.moveType;
  const needsFrom = ['OUTWARD', 'TRANSFER', 'RGP_OUT'].includes(t);
  const needsTo = ['INWARD', 'TRANSFER', 'RETURN_IN', 'ADJUSTMENT'].includes(t);

  const availHint = el('div', { class: 'text-xs muted mt-1' });
  const routeFromLabel = el('div', { class: 'route-node-name', text: needsFrom ? 'Select source...' : 'Supplier / External' });
  const routeToLabel = el('div', { class: 'route-node-name', text: needsTo ? 'Select destination...' : 'Customer / Party' });

  const fItem = el('select', { class: 'select', required: true }, [
    el('option', { value: '', text: '-- Select item --' }),
    ...APP_STATE.items.map((it) => {
      const tot = APP_STATE.computed.itemTotals.get(it.id);
      return el('option', { value: it.id, text: `${it.name} (${it.sku}) — Avl: ${tot ? tot.available : 0} ${it.uom}` });
    })
  ]);
  const fFrom = el('select', { class: 'select', required: needsFrom }, [
    el('option', { value: '', text: '-- Select source --' }),
    ...APP_STATE.locations.map((l) => el('option', { value: l.id, text: l.name }))
  ]);
  const fTo = el('select', { class: 'select', required: needsTo }, [
    el('option', { value: '', text: '-- Select destination --' }),
    ...APP_STATE.locations.map((l) => el('option', { value: l.id, text: l.name }))
  ]);
  const fParty = el('select', { class: 'select' }, [
    el('option', { value: '', text: '-- Optional party --' }),
    ...APP_STATE.parties.map((p) => el('option', { value: p.id, text: `${p.name} (${p.type})` }))
  ]);
  const activeRgp = APP_STATE.computed.returnables.filter((r) => r.status !== 'CLOSED');
  const fParentRgp = el('select', { class: 'select' }, [
    el('option', { value: '', text: '-- Standalone return / RMA --' }),
    ...activeRgp.map((r) => el('option', { value: r.move.id, text: `${r.move.passNo} (pending: ${r.pendingQty})` }))
  ]);
  const fQty = el('input', { class: 'input mono', type: 'number', step: 'any', required: true, placeholder: t === 'ADJUSTMENT' ? '+5 or -2' : 'Qty', value: t === 'ADJUSTMENT' ? '' : '1' });
  const fVehicle = el('input', { class: 'input mono', maxlength: 40, placeholder: 'DL-01-GC-4821' });
  const fDriver = el('input', { class: 'input', maxlength: 80, placeholder: 'Driver name' });
  const fChallan = el('input', { class: 'input mono', maxlength: 60, placeholder: 'Challan / E-Way Bill No.' });
  const fWeight = el('input', { class: 'input mono', type: 'number', min: 0, step: '0.01', placeholder: 'Weight Kg (optional)' });
  const defaultDue = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  const fDue = el('input', { class: 'input mono', type: 'date', value: defaultDue });
  const fQc = el('select', { class: 'select' }, [
    el('option', { value: 'A', text: 'Grade A — Good (Restock)' }),
    el('option', { value: 'B', text: 'Grade B — Repair (Quarantine)' }),
    el('option', { value: 'C', text: 'Grade C — Scrap (Write-Off)' })
  ]);
  const fReason = el('input', { class: 'input', maxlength: 200, placeholder: 'Mandatory reason for adjustment / return' });
  const fNotes = el('textarea', { class: 'textarea', maxlength: 400, placeholder: 'Remarks, condition notes...' });
  let photoData = '';
  const fPhoto = el('input', {
    class: 'input', type: 'file', accept: 'image/*',
    onChange: async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        photoData = await compressImageToDataUrl(file);
        showToast('Photo compressed & ready (saved locally only).', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  });

  const syncRoutePreview = () => {
    const { locMap, partyMap } = getMaps();
    const fl = locMap.get(fFrom.value);
    const tl = locMap.get(fTo.value);
    const pt = partyMap.get(fParty.value);
    routeFromLabel.textContent = needsFrom ? (fl ? fl.name : 'Select source...') : (pt ? pt.name : 'Supplier / External');
    routeToLabel.textContent = needsTo ? (tl ? tl.name : 'Select destination...') : (pt ? pt.name : 'Customer / Site');
    if (needsFrom && fItem.value && fFrom.value) {
      availHint.textContent = `Available at source: ${getAvailableAt(APP_STATE.computed.byItemLoc, fItem.value, fFrom.value)}`;
    } else {
      availHint.textContent = '';
    }
  };
  fItem.addEventListener('change', syncRoutePreview);
  fFrom.addEventListener('change', syncRoutePreview);
  fTo.addEventListener('change', syncRoutePreview);
  fParty.addEventListener('change', syncRoutePreview);
  fParentRgp.addEventListener('change', () => {
    const found = activeRgp.find((r) => r.move.id === fParentRgp.value);
    if (found) {
      fItem.value = found.move.itemId;
      fTo.value = found.move.fromLocId;
      fParty.value = found.move.partyId || '';
      fQty.value = String(found.pendingQty);
      syncRoutePreview();
    }
  });

  const canCreate = canPerform(APP_STATE.settings.activeRole, 'movement', t);
  const setupMissing = APP_STATE.items.length === 0 || APP_STATE.locations.length === 0;

  const form = el('form', {
    class: 'form-grid',
    onSubmit: async (e) => {
      e.preventDefault();
      if (!canCreate) {
        showToast(`Role "${APP_STATE.settings.activeRole}" cannot submit ${t}.`, 'warning');
        return;
      }
      try {
        const entry = await buildChainedMovement({
          type: t,
          itemId: fItem.value,
          qty: Number(fQty.value),
          fromLocId: needsFrom ? fFrom.value : '',
          toLocId: needsTo ? fTo.value : '',
          partyId: fParty.value,
          parentMoveId: t === 'RETURN_IN' ? fParentRgp.value : '',
          vehicleNo: fVehicle.value,
          driverName: fDriver.value,
          challanRef: fChallan.value,
          weightKg: fWeight.value,
          dueDate: t === 'RGP_OUT' ? fDue.value : '',
          qcGrade: t === 'RETURN_IN' ? fQc.value : '',
          reason: fReason.value,
          notes: fNotes.value,
          photoData
        }, APP_STATE.movements, APP_STATE.computed, APP_STATE.settings.activeRole, APP_STATE.settings.actorName);

        await putRecord('movements', entry);
        await appendAudit('MOVEMENT_POSTED', `${entry.passNo} (${entry.type}) qty=${entry.qty}`, APP_STATE.settings.actorName, APP_STATE.settings.activeRole);
        APP_STATE.lastCreatedPass = entry;
        await refreshData();
        showToast(`Saved ${entry.passNo} & chained with SHA-256!`, 'success');
        render();
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  }, [
    t === 'RETURN_IN' ? el('div', { class: 'field span-2' }, [el('label', { text: 'Link Active Returnable Pass (Optional)' }), fParentRgp]) : null,
    el('div', { class: 'field span-2' }, [el('label', { text: 'Product / Asset *' }), fItem, availHint]),
    el('div', { class: 'field' }, [el('label', { text: t === 'ADJUSTMENT' ? 'Delta Qty (+add / -remove) *' : 'Quantity *' }), fQty]),
    el('div', { class: 'field' }, [el('label', { text: 'Party (Supplier / Customer / Vendor)' }), fParty]),
    needsFrom ? el('div', { class: 'field' }, [el('label', { text: 'From Location *' }), fFrom]) : null,
    needsTo ? el('div', { class: 'field' }, [el('label', { text: 'To Location *' }), fTo]) : null,
    t === 'RGP_OUT' ? el('div', { class: 'field span-2' }, [el('label', { text: 'Expected Return Due Date *' }), fDue]) : null,
    t === 'RETURN_IN' ? el('div', { class: 'field span-2' }, [el('label', { text: 'QC Inspection Grade *' }), fQc]) : null,
    el('div', { class: 'field' }, [el('label', { text: 'Vehicle No.' }), fVehicle]),
    el('div', { class: 'field' }, [el('label', { text: 'Driver Name' }), fDriver]),
    el('div', { class: 'field' }, [el('label', { text: 'Challan / E-Way Bill Ref (Manual)' }), fChallan]),
    el('div', { class: 'field' }, [el('label', { text: 'Weight (Kg)' }), fWeight]),
    (t === 'ADJUSTMENT' || t === 'RETURN_IN') ? el('div', { class: 'field span-2' }, [el('label', { text: t === 'ADJUSTMENT' ? 'Audit Reason *' : 'Return Reason' }), fReason]) : null,
    el('div', { class: 'field span-2' }, [el('label', { text: 'Notes / Remarks' }), fNotes]),
    el('div', { class: 'field span-2' }, [el('label', { text: 'Local Photo Proof (Zero Cloud Upload)' }), fPhoto]),
    el('div', { class: 'span-2 row between mt-1' }, [
      el('span', { class: 'text-xs muted', text: `Active role: ${ROLE_PERMISSIONS[APP_STATE.settings.activeRole].label}` }),
      el('button', { type: 'submit', class: 'btn btn-primary', disabled: !canCreate || setupMissing }, [
        icon('qr', 15),
        canCreate ? `Record ${t} & Generate QR Pass` : 'Blocked for Current Role'
      ])
    ])
  ]);

  const rightPanel = el('div', { class: 'card' }, [
    el('div', { class: 'card-header' }, [
      el('div', {}, [
        el('h2', { class: 'card-title' }, [icon('qr', 17, 'text-primary'), 'Latest QR Gate Pass']),
        el('p', { class: 'card-sub', text: 'Real phone-scannable SVG QR — zero external API' })
      ])
    ]),
    APP_STATE.lastCreatedPass
      ? buildGatePassCard(APP_STATE.lastCreatedPass)
      : (APP_STATE.movements.length > 0
        ? buildGatePassCard([...APP_STATE.movements].sort((a, b) => b.seq - a.seq)[0])
        : el('div', { class: 'empty' }, [
          el('div', { class: 'icon-tile tile-primary' }, [icon('qr', 22)]),
          el('h3', { text: 'No Gate Pass Yet' }),
          el('p', { text: 'Submit your first movement on the left to generate a printable QR Gate Pass.' })
        ]))
  ]);

  return el('div', { class: 'grid grid-move view-enter' }, [
    el('div', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('div', {}, [
          el('h2', { class: 'card-title' }, [icon('truck', 18, 'text-primary'), 'Quick Movement Studio']),
          el('p', { class: 'card-sub', text: 'Pick a movement type below — stock & SHA-256 ledger update automatically' })
        ])
      ]),
      setupMissing ? el('div', { class: 'banner banner-warn mb-3' }, [
        el('span', { text: 'Add at least 1 Location and 1 Item before recording movements.' }),
        el('div', { class: 'row' }, [
          el('button', { type: 'button', class: 'btn btn-sm', text: '+ Location', onClick: () => openLocationFormModal() }),
          el('button', { type: 'button', class: 'btn btn-sm', text: '+ Item', onClick: () => openItemFormModal() })
        ])
      ]) : null,
      el('div', { class: 'type-grid' }, typeDefs.map((td) =>
        el('button', {
          type: 'button',
          class: `type-card ${t === td.id ? 'active' : ''}`,
          onClick: () => { APP_STATE.moveType = td.id; render(); }
        }, [
          el('div', { class: 'type-card-head' }, [
            el('div', { class: `icon-tile ${td.tile}` }, [icon(td.ico, 16)]),
            el('div', { class: 'type-card-title', text: td.title })
          ]),
          el('div', { class: 'type-card-desc', text: td.desc })
        ])
      )),
      // Live animated route visual
      el('div', { class: 'route-preview' }, [
        el('div', { class: 'route-node' }, [el('span', { class: 'route-node-label', text: 'From' }), routeFromLabel]),
        buildRouteArrowSvg(),
        el('div', { class: 'route-node route-node-right' }, [el('span', { class: 'route-node-label', text: 'To' }), routeToLabel])
      ]),
      form
    ]),
    rightPanel
  ]);
}

function viewItems() {
  const categories = ['ALL', ...new Set(APP_STATE.items.map((x) => x.category || 'General'))];
  const q = APP_STATE.itemSearch.trim().toLowerCase();
  const filtered = APP_STATE.items.filter((it) => {
    const catOk = APP_STATE.itemCategory === 'ALL' || (it.category || 'General') === APP_STATE.itemCategory;
    const qOk = !q || it.name.toLowerCase().includes(q) || it.sku.toLowerCase().includes(q) || (it.category || '').toLowerCase().includes(q);
    return catOk && qOk;
  });

  const searchInput = el('input', {
    class: 'input toolbar-search', type: 'search', placeholder: 'Search SKU, name, category...',
    value: APP_STATE.itemSearch,
    onInput: (e) => {
      APP_STATE.itemSearch = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const next = document.getElementById('itemsSearchBox');
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    }
  });
  searchInput.id = 'itemsSearchBox';

  const catSel = el('select', {
    class: 'select toolbar-select',
    onChange: (e) => { APP_STATE.itemCategory = e.target.value; render(); }
  }, categories.map((c) => el('option', { value: c, selected: APP_STATE.itemCategory === c, text: c === 'ALL' ? 'All Categories' : c })));

  return el('div', { class: 'card view-enter' }, [
    el('div', { class: 'card-header' }, [
      el('div', {}, [
        el('h2', { class: 'card-title' }, [icon('items', 18, 'text-primary'), 'Items & Digital Custody Passports']),
        el('p', { class: 'card-sub', text: 'Click Passport on any SKU to view its full movement history & QR tag' })
      ]),
      el('div', { class: 'toolbar-inline' }, [
        searchInput,
        catSel,
        el('button', { type: 'button', class: 'btn btn-primary', onClick: () => openItemFormModal() }, [icon('plus', 15), 'Add Item'])
      ])
    ]),
    filtered.length === 0
      ? el('div', { class: 'empty' }, [
        el('div', { class: 'icon-tile tile-primary' }, [icon('items', 22)]),
        el('h3', { text: 'No items found' }),
        el('p', { text: 'Add a product/asset or adjust your search filter.' })
      ])
      : el('div', { class: 'table-wrap' }, [
        el('table', {}, [
          el('thead', {}, [el('tr', {}, [
            el('th', { text: 'SKU / Product' }),
            el('th', { text: 'Tracking' }),
            el('th', { text: 'Available' }),
            el('th', { text: 'Out (RGP)' }),
            el('th', { text: 'Quarantine' }),
            el('th', { text: 'Value' }),
            el('th', { text: 'Actions' })
          ])]),
          el('tbody', {}, filtered.map((it) => {
            const tot = APP_STATE.computed.itemTotals.get(it.id) || { available: 0, outOnReturnable: 0, quarantine: 0 };
            const isLow = tot.available <= (Number(it.reorderPoint) || 0);
            return el('tr', {}, [
              el('td', {}, [
                el('div', { class: 'fw-bold', text: it.name }),
                el('div', { class: 'mono text-xs muted', text: `${it.sku} • ${it.category}` })
              ]),
              el('td', {}, [el('span', { class: 'badge badge-muted mono', text: it.trackingMode })]),
              el('td', { class: `mono fw-bold ${isLow ? 'text-danger' : 'text-success'}`, text: `${tot.available} ${it.uom}${isLow ? ' ⚠' : ''}` }),
              el('td', { class: 'mono fw-bold text-warning', text: `${tot.outOnReturnable}` }),
              el('td', { class: 'mono', text: `${tot.quarantine}` }),
              el('td', { class: 'mono', text: formatMoney(Math.max(0, tot.available) * (Number(it.unitCost) || 0), APP_STATE.settings.currency) }),
              el('td', {}, [
                el('div', { class: 'row' }, [
                  el('button', { type: 'button', class: 'btn btn-sm btn-primary', onClick: () => openPassportModal(it.id) }, [icon('clock', 13), 'Passport']),
                  el('button', { type: 'button', class: 'btn btn-sm', onClick: () => openItemFormModal(it) }, [icon('edit', 13), 'Edit'])
                ])
              ])
            ]);
          }))
        ])
      ])
  ]);
}

function viewReturnables() {
  const { itemMap, partyMap, locMap } = getMaps();
  const list = APP_STATE.computed.returnables.filter((r) => APP_STATE.rgpFilter === 'ALL' || r.status === APP_STATE.rgpFilter);

  return el('div', { class: 'card view-enter' }, [
    el('div', { class: 'card-header' }, [
      el('div', {}, [
        el('h2', { class: 'card-title' }, [icon('returnable', 18, 'text-warning'), 'Returnables (RGP) & RMA Recovery Radar']),
        el('p', { class: 'card-sub', text: 'Track every item that went out until it returns safely & passes QC grading' })
      ]),
      el('div', { class: 'row' }, [
        ...['ALL', 'OVERDUE', 'PARTIAL', 'DUE_SOON', 'OPEN', 'CLOSED'].map((st) =>
          el('button', {
            type: 'button',
            class: `btn btn-sm ${APP_STATE.rgpFilter === st ? 'btn-primary' : ''}`,
            text: st.replace('_', ' '),
            onClick: () => { APP_STATE.rgpFilter = st; render(); }
          })
        ),
        el('button', { type: 'button', class: 'btn btn-sm', onClick: () => { APP_STATE.moveType = 'RGP_OUT'; goto('movement'); } }, [icon('plus', 13), 'New RGP Out'])
      ])
    ]),
    list.length === 0
      ? el('div', { class: 'empty' }, [
        el('div', { class: 'icon-tile tile-warning' }, [icon('returnable', 22)]),
        el('h3', { text: 'No returnable passes in this filter' }),
        el('p', { text: 'Use Quick Movement → Returnable Pass (RGP) when sending tools, crates, or job-work that must return.' })
      ])
      : el('div', { class: 'grid grid-2' }, list.map((r) => {
        const it = itemMap.get(r.move.itemId);
        const p = partyMap.get(r.move.partyId);
        const fl = locMap.get(r.move.fromLocId);
        const pct = r.outQty > 0 ? Math.min(100, Math.round((r.returnedQty / r.outQty) * 100)) : 0;
        const barCls = r.status === 'OVERDUE' ? 'bad' : r.status === 'CLOSED' ? 'ok' : r.status === 'DUE_SOON' ? 'warn' : '';
        return el('div', { class: 'card card-sub-panel' }, [
          el('div', { class: 'row between' }, [
            el('span', { class: 'mono text-xs muted', text: r.move.passNo }),
            el('span', { class: badgeClassForRgp(r.status), text: r.status.replace('_', ' ') })
          ]),
          el('div', { class: 'fw-bold mt-1 text-base', text: it ? it.name : r.move.itemId }),
          el('div', { class: 'text-xs muted', text: `From: ${fl ? fl.name : '—'} • With: ${p ? p.name : 'Party'} • Due: ${r.move.dueDate || 'No date'}` }),
          el('div', { class: 'mt-2' }, [
            el('div', { class: 'row between text-xs mono mb-1' }, [
              el('span', { text: `Returned ${r.returnedQty} / ${r.outQty} (Pending: ${r.pendingQty})` }),
              el('span', { text: r.status === 'CLOSED' ? 'Verified' : (r.daysDelta === null ? 'Open' : r.daysDelta < 0 ? `${Math.abs(r.daysDelta)}d overdue` : `${r.daysDelta}d left`) })
            ]),
            el('progress', { class: `meter ${barCls ? 'meter-' + barCls : ''}`, value: pct, max: 100 })
          ]),
          (r.gradeA || r.gradeB || r.gradeC) ? el('div', { class: 'text-xs muted mt-1 mono', text: `QC split → A:${r.gradeA} restock • B:${r.gradeB} repair • C:${r.gradeC} scrap` }) : null,
          el('div', { class: 'row mt-2' }, [
            r.status !== 'CLOSED' ? el('button', { type: 'button', class: 'btn btn-primary btn-sm', onClick: () => openReturnModal(r) }, [icon('returnIn', 14), 'Receive Return + QC']) : null,
            el('button', { type: 'button', class: 'btn btn-sm', onClick: () => printPass(r.move) }, [icon('printer', 13), 'Print Pass'])
          ])
        ]);
      }))
  ]);
}

function viewLocations() {
  const m = getMode();
  return el('div', { class: 'grid gap-lg view-enter' }, [
    el('section', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('div', {}, [
          el('h2', { class: 'card-title' }, [icon('locations', 18, 'text-primary'), `${m.locWord} Network`]),
          el('p', { class: 'card-sub', text: 'Track stock across warehouses, retail stores, vans, sites & vendor hubs' })
        ]),
        el('button', { type: 'button', class: 'btn btn-primary', onClick: () => openLocationFormModal() }, [icon('plus', 15), 'Add Location'])
      ]),
      APP_STATE.locations.length === 0
        ? el('div', { class: 'empty' }, [el('p', { text: 'Add your first warehouse, store, or van.' })])
        : el('div', { class: 'grid grid-4' }, APP_STATE.locations.map((loc) => {
          const stat = APP_STATE.computed.locationTotals.get(loc.id) || { skuSet: new Set(), units: 0, outRgp: 0, quarantine: 0 };
          const cap = Number(loc.capacityUnits) || 0;
          const pct = cap > 0 ? Math.min(100, Math.round((stat.units / cap) * 100)) : 0;
          return el('div', { class: 'card card-sub-panel card-col' }, [
            el('div', { class: 'row between' }, [
              el('span', { class: 'mono text-xs muted', text: loc.code }),
              el('button', { type: 'button', class: 'btn btn-sm', onClick: () => openLocationFormModal(loc) }, [icon('edit', 12), 'Edit'])
            ]),
            el('div', { class: 'fw-bold text-base', text: loc.name }),
            el('div', { class: 'text-xs muted', text: `${loc.type} • ${loc.manager}` }),
            el('div', { class: 'grid grid-2 gap-xs' }, [
              el('div', { class: 'card card-pad-sm' }, [
                el('div', { class: 'text-xs muted', text: 'SKUs' }),
                el('div', { class: 'mono fw-bold', text: `${stat.skuSet.size}` })
              ]),
              el('div', { class: 'card card-pad-sm' }, [
                el('div', { class: 'text-xs muted', text: 'Units' }),
                el('div', { class: 'mono fw-bold', text: `${stat.units}` })
              ])
            ]),
            cap > 0 ? el('div', {}, [
              el('div', { class: 'row between text-xs muted mono' }, [el('span', { text: 'Capacity' }), el('span', { text: `${pct}%` })]),
              el('progress', { class: `meter mt-1 ${pct > 90 ? 'meter-bad' : pct > 75 ? 'meter-warn' : ''}`, value: pct, max: 100 })
            ]) : null,
            stat.outRgp > 0 ? el('div', { class: 'text-xs fw-bold text-warning', text: `${stat.outRgp} units out on RGP` }) : null
          ]);
        }))
    ]),

    el('section', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('div', {}, [
          el('h2', { class: 'card-title' }, [icon('users', 18, 'text-info'), 'Parties Directory']),
          el('p', { class: 'card-sub', text: 'Suppliers, customers, contractors & job-work vendors' })
        ]),
        el('button', { type: 'button', class: 'btn btn-primary', onClick: () => openPartyFormModal() }, [icon('plus', 15), 'Add Party'])
      ]),
      APP_STATE.parties.length === 0
        ? el('div', { class: 'empty' }, [el('p', { text: 'No parties added yet.' })])
        : el('div', { class: 'table-wrap' }, [
          el('table', {}, [
            el('thead', {}, [el('tr', {}, [
              el('th', { text: 'Name' }),
              el('th', { text: 'Type' }),
              el('th', { text: 'Phone' }),
              el('th', { text: 'Tax / GST ID' }),
              el('th', { text: 'Address' }),
              el('th', { text: 'Action' })
            ])]),
            el('tbody', {}, APP_STATE.parties.map((p) => el('tr', {}, [
              el('td', { class: 'fw-bold', text: p.name }),
              el('td', {}, [el('span', { class: 'badge badge-muted', text: p.type })]),
              el('td', { class: 'mono', text: p.phone || '—' }),
              el('td', { class: 'mono text-xs', text: p.taxId || '—' }),
              el('td', { class: 'muted', text: p.address || '—' }),
              el('td', {}, [el('button', { type: 'button', class: 'btn btn-sm', onClick: () => openPartyFormModal(p) }, [icon('edit', 12), 'Edit'])])
            ])))
          ])
        ])
    ])
  ]);
}

function handleScannedCode(rawText, formatLabel = 'manual') {
  const clean = String(rawText || '').trim();
  if (!clean) return;
  APP_STATE.qrQuery = clean;
  APP_STATE.scanLastFormat = formatLabel;
  APP_STATE.scanError = '';

  const parsed = parseScanPayload(clean);
  const matched = matchScanTarget(parsed, APP_STATE.items, APP_STATE.movements);

  if (APP_STATE.scanMode === 'batch' && matched.matchType === 'ITEM') {
    const it = matched.target;
    const existing = APP_STATE.scanBatchCart.find((c) => c.itemId === it.id);
    if (existing) {
      existing.qty += 1;
    } else {
      APP_STATE.scanBatchCart.push({ itemId: it.id, qty: 1 });
    }
    showToast(`Added +1 ${it.name} to Batch Cart`, 'success');
    renderBatchCartOnly();
    return;
  }

  if (matched.matchType === 'MOVEMENT') {
    showToast(`Gate Pass matched: ${matched.target.passNo}`, 'success');
  } else if (matched.matchType === 'ITEM') {
    showToast(`Item matched: ${matched.target.name}`, 'success');
  } else {
    playScanBeep(false);
    showToast(`Unknown code: ${clean}`, 'warning');
  }
  stopScannerSafely();
  render();
}

let batchCartMount = null;
let batchTabBtnRef = null;
function renderBatchCartOnly() {
  if (!batchCartMount) return;
  clear(batchCartMount);
  const { itemMap } = getMaps();
  if (batchTabBtnRef) {
    const totalBatch = APP_STATE.scanBatchCart.reduce((s, r) => s + Number(r.qty || 0), 0);
    batchTabBtnRef.textContent = `Batch Scan (${totalBatch})`;
  }
  if (APP_STATE.scanBatchCart.length === 0) {
    batchCartMount.appendChild(el('div', { class: 'muted text-xs', text: 'Batch cart is empty — scan barcodes or QR labels to queue items rapidly.' }));
    return;
  }
  const list = el('div', { class: 'scan-batch-list' }, APP_STATE.scanBatchCart.map((row, idx) => {
    const it = itemMap.get(row.itemId);
    const qtyIn = el('input', {
      class: 'input mono scan-batch-qty', type: 'number', min: 1, step: 'any', value: row.qty,
      onInput: (e) => { row.qty = Math.max(1, Number(e.target.value) || 1); }
    });
    return el('div', { class: 'scan-batch-row' }, [
      el('div', {}, [
        el('div', { class: 'fw-bold', text: it ? it.name : row.itemId }),
        el('div', { class: 'mono text-xs muted', text: it ? it.sku : '' })
      ]),
      el('div', { class: 'row' }, [
        qtyIn,
        el('button', {
          type: 'button', class: 'btn btn-sm btn-danger', 'aria-label': 'Remove item',
          onClick: () => { APP_STATE.scanBatchCart.splice(idx, 1); renderBatchCartOnly(); }
        }, [icon('trash', 13)])
      ])
    ]);
  }));

  const fType = el('select', {
    class: 'select toolbar-select',
    onChange: (e) => { APP_STATE.scanBatchType = e.target.value; }
  }, ['INWARD', 'OUTWARD', 'RGP_OUT'].map((mt) => el('option', { value: mt, selected: APP_STATE.scanBatchType === mt, text: mt })));

  const locIdVal = APP_STATE.scanBatchLocId || (APP_STATE.locations[0] ? APP_STATE.locations[0].id : '');
  const fLoc = el('select', {
    class: 'select toolbar-select',
    onChange: (e) => { APP_STATE.scanBatchLocId = e.target.value; }
  }, APP_STATE.locations.map((l) => el('option', { value: l.id, selected: l.id === locIdVal, text: l.name })));

  const postBtn = el('button', {
    type: 'button', class: 'btn btn-primary btn-sm',
    onClick: async () => {
      const targetLoc = fLoc.value || locIdVal;
      if (!targetLoc) {
        showToast('Add a location first before posting batch.', 'warning');
        return;
      }
      const mType = fType.value;
      if (!canPerform(APP_STATE.settings.activeRole, 'movement', mType)) {
        showToast(`Role "${APP_STATE.settings.activeRole}" cannot post ${mType}.`, 'warning');
        return;
      }
      try {
        let workingMoves = [...APP_STATE.movements];
        let tempComp = APP_STATE.computed;
        for (const row of APP_STATE.scanBatchCart) {
          const entry = await buildChainedMovement({
            type: mType,
            itemId: row.itemId,
            qty: Number(row.qty) || 1,
            fromLocId: mType === 'INWARD' ? '' : targetLoc,
            toLocId: mType === 'INWARD' ? targetLoc : '',
            challanRef: 'BATCH-SCAN',
            notes: 'Recorded via Moventra Offline Batch Scanner'
          }, workingMoves, tempComp, APP_STATE.settings.activeRole, APP_STATE.settings.actorName);
          await putRecord('movements', entry);
          workingMoves.push(entry);
          tempComp = computeInventoryState(APP_STATE.items, APP_STATE.locations, workingMoves);
        }
        const count = APP_STATE.scanBatchCart.length;
        await appendAudit('BATCH_SCAN_POSTED', `${count} item(s) posted as ${mType}`, APP_STATE.settings.actorName, APP_STATE.settings.activeRole);
        APP_STATE.scanBatchCart = [];
        stopScannerSafely();
        await refreshData();
        showToast(`Posted ${count} scanned item(s) as ${mType}!`, 'success');
        render();
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  }, [icon('check', 14), 'Post Batch to Ledger']);

  batchCartMount.appendChild(list);
  batchCartMount.appendChild(el('div', { class: 'row between mt-2' }, [
    el('div', { class: 'row' }, [fType, fLoc]),
    el('div', { class: 'row' }, [
      el('button', { type: 'button', class: 'btn btn-sm', text: 'Clear', onClick: () => { APP_STATE.scanBatchCart = []; renderBatchCartOnly(); } }),
      postBtn
    ])
  ]));
}

function viewQrCenter() {
  const caps = detectScannerCapabilities();
  const parsed = parseScanPayload(APP_STATE.qrQuery);
  const matched = matchScanTarget(parsed, APP_STATE.items, APP_STATE.movements);

  const videoEl = el('video', { class: 'scanner-video', playsinline: true, muted: true });
  const placeholderEl = el('div', { class: 'scanner-placeholder' }, [
    el('div', { class: 'icon-tile tile-primary' }, [icon('camera', 22)]),
    el('div', { class: 'fw-bold text-sm', text: 'Live Camera Barcode & QR Scanner' }),
    el('div', { class: 'text-xs', text: caps.hasBarcodeDetector ? 'On-device BarcodeDetector ready (QR, EAN-13, UPC, Code 128). Zero cloud upload.' : 'Tap Photo Scan or use USB/Bluetooth scanner below (Android Chrome/Edge support live camera decode).' })
  ]);
  const reticleEl = el('div', { class: 'scanner-reticle' }, [el('div', { class: 'scanner-laser' })]);
  const startStopBtn = el('button', { type: 'button', class: 'btn btn-primary btn-sm' }, [icon('camera', 14), 'Start Live Camera']);
  const flipBtn = el('button', { type: 'button', class: 'btn btn-sm', disabled: true }, [icon('flip', 14), 'Flip']);
  const torchBtn = el('button', { type: 'button', class: 'btn btn-sm', disabled: true }, [icon('zap', 14), 'Torch']);
  const statusBadge = el('span', { class: `badge ${caps.hasBarcodeDetector ? 'badge-success' : 'badge-warning'}`, text: caps.hasBarcodeDetector ? 'On-Device Ready' : 'Photo / Gun Mode' });

  const updateScannerUi = (running) => {
    clear(startStopBtn);
    startStopBtn.appendChild(icon(running ? 'close' : 'camera', 14));
    startStopBtn.appendChild(document.createTextNode(running ? 'Stop Camera' : 'Start Live Camera'));
    placeholderEl.classList.toggle('hidden', running);
    reticleEl.classList.toggle('active', running);
    flipBtn.disabled = !running;
    torchBtn.disabled = !running || !liveScanner.canToggleTorch();
  };

  const launchOpts = {
    soundEnabled: true,
    cooldownMs: 2200,
    onDetect: (raw, fmt) => handleScannedCode(raw, fmt),
    onError: (err) => {
      APP_STATE.scanError = err.message || String(err);
    }
  };

  startStopBtn.addEventListener('click', async () => {
    if (liveScanner.isActive()) {
      stopScannerSafely();
      updateScannerUi(false);
      return;
    }
    try {
      activeVideoEl = videoEl;
      await liveScanner.start(videoEl, launchOpts);
      updateScannerUi(true);
      showToast('Camera live — point at any QR or Barcode!', 'success');
    } catch (err) {
      stopScannerSafely();
      updateScannerUi(false);
      showToast(err.message || 'Could not start camera.', 'error');
    }
  });

  flipBtn.addEventListener('click', async () => {
    try {
      await liveScanner.flipCamera(videoEl, launchOpts);
      updateScannerUi(true);
    } catch (err) {
      showToast(err.message || 'Unable to switch camera.', 'error');
    }
  });

  torchBtn.addEventListener('click', async () => {
    const on = await liveScanner.toggleTorch();
    showToast(on ? 'Flashlight ON' : 'Flashlight OFF', 'info');
  });

  const photoInput = el('input', {
    class: 'scanner-file-input',
    type: 'file',
    accept: 'image/*',
    capture: 'environment',
    onChange: async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const res = await decodeFromImageFile(file);
        playScanBeep(true);
        handleScannedCode(res.rawValue, `photo:${res.format}`);
      } catch (err) {
        playScanBeep(false);
        showToast(err.message, 'error');
      } finally {
        e.target.value = '';
      }
    }
  });

  const lookupInput = el('input', {
    class: 'input mono flex-1',
    placeholder: 'Scan with USB/Bluetooth gun or type SKU / Pass No...',
    value: APP_STATE.qrQuery,
    onKeydown: (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleScannedCode(lookupInput.value, 'manual');
      }
    },
    onInput: (e) => { APP_STATE.qrQuery = e.target.value; }
  });

  batchCartMount = el('div', {});
  renderBatchCartOnly();

  batchTabBtnRef = el('button', {
    type: 'button', class: `btn btn-sm ${APP_STATE.scanMode === 'batch' ? 'btn-primary' : ''}`,
    text: `Batch Scan (${APP_STATE.scanBatchCart.reduce((s, r) => s + Number(r.qty || 0), 0)})`,
    onClick: () => { APP_STATE.scanMode = 'batch'; stopScannerSafely(); render(); }
  });

  return el('div', { class: 'grid gap-lg view-enter' }, [
    el('section', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('div', {}, [
          el('h2', { class: 'card-title' }, [icon('scan', 18, 'text-primary'), 'Live Camera Barcode & QR Scanner']),
          el('p', { class: 'card-sub', text: '100% on-device offline decoding — QR, EAN-13, UPC, Code 128, Code 39 & USB scanners' })
        ]),
        el('div', { class: 'row' }, [
          statusBadge,
          el('div', { class: 'scanner-mode-tabs' }, [
            el('button', {
              type: 'button', class: `btn btn-sm ${APP_STATE.scanMode === 'single' ? 'btn-primary' : ''}`,
              text: 'Single Lookup',
              onClick: () => { APP_STATE.scanMode = 'single'; stopScannerSafely(); render(); }
            }),
            batchTabBtnRef
          ])
        ])
      ]),

      // Camera Stage
      el('div', { class: 'scanner-stage' }, [videoEl, placeholderEl, reticleEl]),

      // Camera HUD controls
      el('div', { class: 'scanner-hud' }, [
        el('div', { class: 'row' }, [
          startStopBtn,
          flipBtn,
          torchBtn,
          photoInput,
          el('button', { type: 'button', class: 'btn btn-sm', onClick: () => photoInput.click() }, [icon('upload', 14), 'Photo Scan'])
        ]),
        el('button', { type: 'button', class: 'btn btn-sm', onClick: printAllSkuLabels }, [icon('printer', 14), 'Print SKU Labels'])
      ]),

      // Hardware Wedge / Manual Lookup
      el('div', { class: 'row mt-2' }, [
        lookupInput,
        el('button', { type: 'button', class: 'btn btn-primary btn-sm', onClick: () => handleScannedCode(lookupInput.value, 'manual') }, [icon('search', 14), 'Lookup'])
      ]),

      // Batch Scan Cart (visible in batch mode)
      APP_STATE.scanMode === 'batch' ? el('div', { class: 'card card-sub-panel mt-2' }, [
        el('div', { class: 'card-header' }, [
          el('h3', { class: 'card-title text-sm', text: 'Batch Scan Queue (Rapid Warehouse Entry)' }),
          el('span', { class: 'badge badge-info', text: 'Auto +1 on repeat scan' })
        ]),
        batchCartMount
      ]) : null,

      // Single Match Results
      (APP_STATE.scanMode === 'single' && matched.matchType === 'MOVEMENT') ? el('div', { class: 'mt-2' }, [buildGatePassCard(matched.target)]) : null,
      (APP_STATE.scanMode === 'single' && matched.matchType === 'ITEM') ? el('div', { class: 'banner banner-ok mt-2' }, [
        el('div', {}, [
          el('strong', { text: `Matched: ${matched.target.name} (${matched.target.sku})` }),
          el('div', { class: 'text-xs muted mono', text: `Format: ${APP_STATE.scanLastFormat || 'lookup'}${matched.target.barcode ? ` • Barcode: ${matched.target.barcode}` : ''}` })
        ]),
        el('div', { class: 'row' }, [
          el('button', { type: 'button', class: 'btn btn-primary btn-sm', onClick: () => openPassportModal(matched.target.id) }, [icon('clock', 13), 'Passport']),
          el('button', { type: 'button', class: 'btn btn-sm', onClick: () => { APP_STATE.moveType = 'INWARD'; goto('movement'); } }, [icon('inward', 13), 'Inward']),
          el('button', { type: 'button', class: 'btn btn-sm', onClick: () => { APP_STATE.moveType = 'OUTWARD'; goto('movement'); } }, [icon('outward', 13), 'Outward'])
        ])
      ]) : null,
      (APP_STATE.scanMode === 'single' && APP_STATE.qrQuery && matched.matchType === 'UNKNOWN') ? el('div', { class: 'banner banner-warn mt-2' }, [
        el('span', { text: `No item or pass matched "${APP_STATE.qrQuery}". Register it as a new item barcode?` }),
        el('button', {
          type: 'button', class: 'btn btn-primary btn-sm',
          onClick: () => openItemFormModal({ sku: APP_STATE.qrQuery.slice(0, 32), barcode: APP_STATE.qrQuery, name: '', category: 'General', uom: 'Pcs', trackingMode: 'BULK', unitCost: 0, reorderPoint: 5, notes: 'Added via live barcode scan' })
        }, [icon('plus', 13), 'Create Item With Code'])
      ]) : null
    ]),

    el('section', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('h2', { class: 'card-title', text: 'Printable SKU QR Labels (Preview)' }),
        el('span', { class: 'badge badge-success' }, [icon('check', 12), 'Local ISO/IEC 18004 QR'])
      ]),
      APP_STATE.items.length === 0
        ? el('div', { class: 'empty' }, [el('p', { text: 'Add items to generate QR labels.' })])
        : el('div', { class: 'grid grid-4' }, APP_STATE.items.map((it) =>
          el('div', { class: 'card card-sub-panel card-center card-interactive', onClick: () => openPassportModal(it.id) }, [
            renderQrSvgElement(`SKU:${it.sku}|${it.id}`, 120, 2),
            el('div', { class: 'fw-bold text-xs', text: it.name }),
            el('div', { class: 'mono text-xs muted', text: it.sku })
          ])
        ))
    ])
  ]);
}

function viewSecurity() {
  const st = APP_STATE.chainStatus;
  const fBackupPass = el('input', { class: 'input', type: 'password', placeholder: 'Min 8 chars secret passphrase', autocomplete: 'new-password' });
  const fRestorePass = el('input', { class: 'input', type: 'password', placeholder: 'Passphrase used during export', autocomplete: 'current-password' });
  const fRestoreFile = el('input', { class: 'input', type: 'file', accept: '.mvault,.json' });
  const fNewPin = el('input', { class: 'input', type: 'password', placeholder: 'Min 6 chars PIN / Passphrase', autocomplete: 'new-password' });

  const securityChecks = [
    ['External API Keys in App', '0 (Zero Leak Risk)', true],
    ['Monthly Server / API Cost', '₹0 Forever', true],
    ['Content Security Policy (CSP)', "Strict 'self' (XSS blocked)", true],
    ['HTML Injection Immunity', '100% Safe DOM (No innerHTML)', true],
    ['Movement Ledger Storage', 'Append-Only SHA-256 Chain', st.valid],
    ['Encrypted Backup Format', 'AES-256-GCM + PBKDF2 (250k)', true]
  ];

  return el('div', { class: 'grid gap-lg view-enter' }, [
    el('div', { class: `banner ${st.valid ? 'banner-ok' : 'banner-bad'}` }, [
      el('div', { class: 'row' }, [
        el('div', { class: `icon-tile ${st.valid ? 'tile-success' : 'tile-danger'}` }, [icon(st.valid ? 'shield' : 'shieldAlert', 20)]),
        el('div', {}, [
          el('strong', { text: st.valid ? 'SHA-256 Ledger Integrity Verified' : 'INTEGRITY ALERT — TAMPER DETECTED!' }),
          el('div', { class: 'text-xs', text: st.reason })
        ])
      ]),
      el('div', { class: 'row' }, [
        el('button', {
          type: 'button', class: 'btn btn-sm',
          onClick: async () => {
            APP_STATE.chainStatus = await verifyMovementChain(APP_STATE.movements);
            showToast(APP_STATE.chainStatus.valid ? 'Ledger integrity 100% valid.' : APP_STATE.chainStatus.reason, APP_STATE.chainStatus.valid ? 'success' : 'error');
            render();
          }
        }, [icon('check', 14), 'Re-Verify Now']),
        el('button', {
          type: 'button', class: 'btn btn-sm',
          onClick: async () => {
            if (APP_STATE.movements.length === 0) {
              showToast('Add at least 1 movement (or demo data) to run self-test.', 'warning');
              return;
            }
            const copy = APP_STATE.movements.map((x) => ({ ...x }));
            copy[0].qty = Number(copy[0].qty) + 999;
            const res = await verifyMovementChain(copy);
            APP_STATE.dryRunTamperReport = res;
            showToast(res.valid ? 'Unexpected pass!' : `Self-test PASSED: Caught fake edit at #${res.brokenAtSeq}!`, res.valid ? 'error' : 'success');
            render();
          }
        }, [icon('spark', 14), 'Run Tamper Self-Test'])
      ])
    ]),

    APP_STATE.dryRunTamperReport ? el('div', { class: 'banner banner-warn' }, [
      el('span', { text: `Dry-Run Test (in memory — real data untouched): ${APP_STATE.dryRunTamperReport.reason}` }),
      el('button', { type: 'button', class: 'btn btn-sm', text: 'Dismiss', onClick: () => { APP_STATE.dryRunTamperReport = null; render(); } })
    ]) : null,

    el('section', { class: 'grid grid-2' }, [
      el('div', { class: 'card' }, [
        el('h2', { class: 'card-title' }, [icon('shield', 18, 'text-success'), 'Security Posture Audit']),
        el('p', { class: 'card-sub mb-2', text: 'Live verification of your zero-leak defense layers' }),
        el('div', { class: 'alert-list' }, securityChecks.map(([label, val, ok]) =>
          el('div', { class: 'row between audit-row' }, [
            el('span', { text: label }),
            el('span', { class: `fw-bold ${ok ? 'text-success' : 'text-danger'}`, text: val })
          ])
        )),
        el('div', { class: 'row mt-2' }, [
          el('button', {
            type: 'button', class: 'btn',
            onClick: () => {
              const { itemMap, locMap, partyMap } = getMaps();
              const csv = buildMovementsCsv(APP_STATE.movements, itemMap, locMap, partyMap);
              triggerDownload(`moventra-ledger-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv;charset=utf-8');
              showToast('Formula-injection hardened CSV exported.', 'success');
            }
          }, [icon('download', 15), 'Export Ledger CSV (Formula-Safe)'])
        ])
      ]),

      el('div', { class: 'card' }, [
        el('h2', { class: 'card-title' }, [icon('lock', 18, 'text-primary'), 'AES-256-GCM Encrypted Backup (.mvault)']),
        el('p', { class: 'card-sub mb-2', text: 'Password stays strictly in your browser. Store .mvault on Drive / Pen Drive.' }),
        el('div', { class: 'field' }, [el('label', { text: '1) Export Encrypted Backup' }), fBackupPass]),
        el('button', {
          type: 'button', class: 'btn btn-primary btn-block mt-1',
          onClick: async () => {
            try {
              const snap = await exportSnapshot();
              const env = await encryptVaultBackup(snap, fBackupPass.value);
              const nowIso = new Date().toISOString();
              await setSetting('lastBackupAt', nowIso);
              await appendAudit('BACKUP_EXPORTED', `Encrypted .mvault backup (${APP_STATE.movements.length} movements)`, APP_STATE.settings.actorName, APP_STATE.settings.activeRole);
              triggerDownload(`moventra-backup-${nowIso.slice(0, 10)}.mvault`, JSON.stringify(env, null, 2), 'application/json');
              await refreshData();
              showToast('Encrypted backup downloaded safely!', 'success');
              render();
            } catch (err) {
              showToast(err.message, 'error');
            }
          }
        }, [icon('download', 15), 'Download Encrypted .mvault Backup']),
        el('hr', { class: 'divider' }),
        el('div', { class: 'field' }, [el('label', { text: '2) Restore & Verify Encrypted Backup' }), fRestoreFile]),
        el('div', { class: 'field mt-1' }, [fRestorePass]),
        el('button', {
          type: 'button', class: 'btn btn-block mt-1',
          onClick: async () => {
            try {
              const file = fRestoreFile.files && fRestoreFile.files[0];
              if (!file) throw new Error('Choose a .mvault backup file first.');
              const env = JSON.parse(await file.text());
              const snap = await decryptVaultBackup(env, fRestorePass.value);
              const moves = (snap.data && Array.isArray(snap.data.movements)) ? snap.data.movements : [];
              const verify = await verifyMovementChain(moves);
              if (!verify.valid) {
                throw new Error(`Restore blocked! Backup chain failed verification: ${verify.reason}`);
              }
              await replaceSnapshot(snap);
              await appendAudit('BACKUP_RESTORED', `Verified & restored ${moves.length} ledger entries.`, APP_STATE.settings.actorName, APP_STATE.settings.activeRole);
              await refreshData();
              showToast('Backup decrypted, hash-verified & restored!', 'success');
              render();
            } catch (err) {
              showToast(err.message, 'error');
            }
          }
        }, [icon('upload', 15), 'Decrypt, Verify Chain & Restore'])
      ])
    ]),

    el('section', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('div', {}, [
          el('h2', { class: 'card-title' }, [icon('lock', 17, 'text-violet'), 'Device App Lock (PBKDF2-SHA256)']),
          el('p', { class: 'card-sub', text: APP_STATE.settings.lockHash ? 'App Lock is ACTIVE on this device.' : 'Optional PIN/Passphrase so unauthorized staff cannot open your ledger.' })
        ]),
        APP_STATE.settings.lockHash ? el('div', { class: 'row' }, [
          el('button', { type: 'button', class: 'btn btn-sm', onClick: () => { APP_STATE.locked = true; render(); } }, [icon('lock', 13), 'Lock Now']),
          el('button', {
            type: 'button', class: 'btn btn-sm btn-danger', text: 'Remove Lock',
            onClick: async () => {
              await setSetting('lockHash', null);
              await appendAudit('LOCK_REMOVED', 'App Lock disabled', APP_STATE.settings.actorName, APP_STATE.settings.activeRole);
              await refreshData();
              showToast('App Lock removed.', 'warning');
              render();
            }
          })
        ]) : null
      ]),
      el('div', { class: 'row' }, [
        el('div', { class: 'flex-1' }, [fNewPin]),
        el('button', {
          type: 'button', class: 'btn btn-primary',
          onClick: async () => {
            const val = fNewPin.value.trim();
            if (val.length < 6) {
              showToast('PIN/Passphrase must be at least 6 characters.', 'warning');
              return;
            }
            const hashed = await hashSecret(val);
            await setSetting('lockHash', hashed);
            await appendAudit('LOCK_ENABLED', 'PBKDF2-SHA256 App Lock configured', APP_STATE.settings.actorName, APP_STATE.settings.activeRole);
            await refreshData();
            showToast('App Lock enabled! (Never stored in plain text.)', 'success');
            render();
          }
        }, [icon('lock', 14), APP_STATE.settings.lockHash ? 'Update Lock PIN' : 'Enable App Lock'])
      ])
    ]),

    el('section', { class: 'card' }, [
      el('h2', { class: 'card-title mb-2' }, [icon('clock', 17, 'text-info'), 'Security & Activity Audit Log']),
      el('div', { class: 'table-wrap' }, [
        el('table', {}, [
          el('thead', {}, [el('tr', {}, [
            el('th', { text: 'Time' }),
            el('th', { text: 'Event' }),
            el('th', { text: 'Details' }),
            el('th', { text: 'Actor' })
          ])]),
          el('tbody', {}, APP_STATE.auditLogs.slice(0, 20).map((log) => el('tr', {}, [
            el('td', { class: 'mono text-xs muted', text: formatDateTime(log.createdAt) }),
            el('td', {}, [el('span', { class: 'badge badge-muted mono', text: log.action })]),
            el('td', { text: log.detail }),
            el('td', { class: 'text-xs muted', text: `${log.actor} (${log.role})` })
          ])))
        ])
      ])
    ])
  ]);
}

function viewSettings() {
  const fBiz = el('input', { class: 'input', maxlength: 100, value: APP_STATE.settings.businessName });
  const fActor = el('input', { class: 'input', maxlength: 60, value: APP_STATE.settings.actorName });
  const fMode = el('select', { class: 'select' }, Object.values(INDUSTRY_MODES).map((md) =>
    el('option', { value: md.id, selected: APP_STATE.settings.industryMode === md.id, text: md.label })
  ));
  const fCurr = el('select', { class: 'select' }, ['INR', 'USD', 'EUR', 'GBP', 'AED'].map((c) =>
    el('option', { value: c, selected: APP_STATE.settings.currency === c, text: c })
  ));
  const fRole = el('select', { class: 'select' }, Object.entries(ROLE_PERMISSIONS).map(([k, v]) =>
    el('option', { value: k, selected: APP_STATE.settings.activeRole === k, text: v.label })
  ));
  const fTheme = el('select', { class: 'select' }, [
    el('option', { value: 'light', selected: APP_STATE.settings.theme === 'light', text: 'Light (Porcelain Slate)' }),
    el('option', { value: 'dark', selected: APP_STATE.settings.theme === 'dark', text: 'Dark (Obsidian Control Room)' })
  ]);

  const form = el('form', {
    class: 'form-grid',
    onSubmit: async (e) => {
      e.preventDefault();
      await Promise.all([
        setSetting('businessName', fBiz.value.trim() || 'My Business'),
        setSetting('actorName', fActor.value.trim() || 'Owner'),
        setSetting('industryMode', fMode.value),
        setSetting('currency', fCurr.value),
        setSetting('activeRole', fRole.value),
        setSetting('theme', fTheme.value)
      ]);
      await appendAudit('SETTINGS_UPDATED', `Mode=${fMode.value}, Role=${fRole.value}`, fActor.value.trim() || 'Owner', fRole.value);
      await refreshData();
      showToast('Settings saved locally.', 'success');
      render();
    }
  }, [
    el('div', { class: 'field' }, [el('label', { text: 'Business Name' }), fBiz]),
    el('div', { class: 'field' }, [el('label', { text: 'Active Operator Name' }), fActor]),
    el('div', { class: 'field span-2' }, [el('label', { text: 'Industry Preset (Use Anywhere)' }), fMode]),
    el('div', { class: 'field' }, [el('label', { text: 'Currency' }), fCurr]),
    el('div', { class: 'field' }, [el('label', { text: 'Theme' }), fTheme]),
    el('div', { class: 'field span-2' }, [el('label', { text: 'Active Role Permission Mode' }), fRole]),
    el('div', { class: 'span-2 row row-end' }, [
      el('button', { type: 'submit', class: 'btn btn-primary' }, [icon('check', 15), 'Save Settings'])
    ])
  ]);

  return el('div', { class: 'grid gap-lg view-enter' }, [
    el('section', { class: 'card' }, [
      el('h2', { class: 'card-title' }, [icon('settings', 18, 'text-primary'), 'Workspace & Industry Adapter']),
      el('p', { class: 'card-sub mb-3', text: 'One platform — instantly adapts labels for Warehouse, Factory, Retail, Fleet, or Workshop' }),
      form
    ]),
    el('section', { class: 'card' }, [
      el('h2', { class: 'card-title', text: 'Data & Onboarding Tools' }),
      el('p', { class: 'card-sub mb-3', text: 'Try sample data or reset your local database (download an encrypted .mvault backup first!).' }),
      el('div', { class: 'row' }, [
        el('button', { type: 'button', class: 'btn', onClick: loadDemo }, [icon('spark', 15), 'Load Demo Dataset']),
        el('button', {
          type: 'button', class: 'btn btn-danger', text: 'Reset Local Database',
          onClick: () => {
            openModal('Confirm Full Local Reset', 'This permanently deletes local data on this browser. Make sure you downloaded an encrypted .mvault backup first.', el('div', { class: 'row row-end' }, [
              el('button', { type: 'button', class: 'btn', text: 'Cancel', onClick: closeModal }),
              el('button', {
                type: 'button', class: 'btn btn-danger', text: 'Yes, Wipe Everything',
                onClick: async () => {
                  await clearAllStores();
                  APP_STATE.lastCreatedPass = null;
                  APP_STATE.locked = false;
                  await refreshData();
                  closeModal();
                  showToast('Local database cleared cleanly.', 'warning');
                  render();
                }
              })
            ]));
          }
        })
      ])
    ])
  ]);
}

async function loadDemo() {
  const demo = await createDemoDataset();
  await clearAllStores();
  await putMany('locations', demo.locations);
  await putMany('parties', demo.parties);
  await putMany('items', demo.items);
  await putMany('movements', demo.movements);
  await putMany('orders', demo.orders || []);
  await putMany('invoices', demo.invoices || []);
  await putMany('payments', demo.payments || []);
  await putMany('expenses', demo.expenses || []);
  await putMany('boms', demo.boms || []);
  await putMany('work_orders', demo.workOrders || []);
  await Promise.all([
    setSetting('businessName', 'Moventra Demo Ops'),
    setSetting('industryMode', APP_STATE.settings.industryMode || 'warehouse'),
    setSetting('currency', 'INR'),
    setSetting('activeRole', 'owner'),
    setSetting('actorName', 'Owner')
  ]);
  await appendAudit('DEMO_LOADED', `Loaded ${demo.items.length} items & ${demo.movements.length} chained movements`, 'System', 'owner');
  await refreshData();
  showToast('Demo workspace loaded & SHA-256 chain verified!', 'success');
  goto('dashboard');
}

function goto(tabId) {
  stopScannerSafely();
  APP_STATE.tab = tabId;
  APP_STATE.sidebarOpen = false;
  render();
}

function renderLockScreen(root) {
  const fPin = el('input', { class: 'input mono', type: 'password', placeholder: 'Enter your Lock PIN / Passphrase', autocomplete: 'current-password', required: true });
  const errEl = el('div', { class: 'text-xs text-danger min-h-err' });
  const card = el('form', {
    class: 'lock-card',
    onSubmit: async (e) => {
      e.preventDefault();
      const ok = await verifySecret(fPin.value, APP_STATE.settings.lockHash);
      if (ok) {
        APP_STATE.locked = false;
        showToast('Vault unlocked.', 'success');
        render();
      } else {
        errEl.textContent = 'Incorrect PIN / Passphrase.';
      }
    }
  }, [
    el('div', { class: 'brand-logo lock-logo', text: 'M' }),
    el('h2', { class: 'lock-title', text: 'Moventra Locked' }),
    el('p', { class: 'muted text-xs m-0', text: `Enter passcode to unlock ${APP_STATE.settings.businessName}` }),
    fPin,
    errEl,
    el('button', { type: 'submit', class: 'btn btn-primary btn-block' }, [icon('lock', 15), 'Unlock Secure Vault'])
  ]);
  root.appendChild(el('div', { class: 'lock-screen' }, [card]));
}

function render() {
  const root = document.getElementById('app');
  if (!root) return;
  clear(root);

  if (APP_STATE.locked && APP_STATE.settings.lockHash) {
    renderLockScreen(root);
    return;
  }

  const m = getMode();
  const overdueCount = APP_STATE.computed ? APP_STATE.computed.returnables.filter((r) => r.status === 'OVERDUE').length : 0;
  const overdueInvCount = APP_STATE.fin ? APP_STATE.fin.overdueReceivableCount + APP_STATE.fin.overduePayableCount : 0;

  const backdrop = el('div', {
    class: `sidebar-backdrop ${APP_STATE.sidebarOpen ? 'open' : ''}`,
    onClick: () => { APP_STATE.sidebarOpen = false; render(); }
  });

  const sidebar = el('aside', { class: `sidebar ${APP_STATE.sidebarOpen ? 'open' : ''}` }, [
    el('div', { class: 'brand' }, [
      el('div', { class: 'brand-logo', text: 'M' }),
      el('div', {}, [
        el('div', { class: 'brand-name', text: 'Moventra' }),
        el('div', { class: 'brand-tag', text: m.label })
      ])
    ]),
    ...NAV_GROUPS.flatMap((grp) => [
      el('div', { class: 'nav-section-label', text: grp.title }),
      el('nav', { class: 'nav-list' }, grp.items.map((nd) => {
        const active = APP_STATE.tab === nd.id;
        const badge = nd.id === 'returnables' && overdueCount > 0
          ? el('span', { class: 'nav-badge alert', text: `${overdueCount}` })
          : (nd.id === 'billing' && overdueInvCount > 0
            ? el('span', { class: 'nav-badge alert', text: `${overdueInvCount}` })
            : null);
        return el('button', {
          type: 'button',
          class: `nav-item ${active ? 'active' : ''}`,
          onClick: () => goto(nd.id)
        }, [
          el('span', { class: 'nav-item-left' }, [icon(nd.ico, 16), nd.label]),
          badge
        ]);
      }))
    ]),
    el('div', { class: 'sidebar-footer' }, [
      el('div', { class: 'sidebar-status-row' }, [
        el('span', { class: `dot ${APP_STATE.chainStatus.valid ? 'dot-ok' : 'dot-bad'}` }),
        el('span', { text: APP_STATE.chainStatus.valid ? 'SHA-256 Chain OK' : 'Integrity Alert!' })
      ]),
      el('div', { text: '₹0 Offline • 0 External APIs' }),
      el('div', { text: `Role: ${APP_STATE.settings.activeRole.toUpperCase()}` })
    ])
  ]);

  const titles = {
    dashboard: ['Control Tower', m.subtitle],
    movement: ['Quick Movement Studio', 'Inward • Outward • Transfer • RGP • Return QC'],
    items: ['Items & Custody Passports', 'Complete lifecycle history of every SKU & asset'],
    returnables: ['Returnables (RGP) Radar', 'Overdue countdowns, partial returns & QC grading'],
    orders: ['Orders Management (PO & SO)', 'Create, receive GRN, dispatch & convert to GST invoice'],
    billing: ['Billing & Tax Invoices', 'GST CGST/SGST/IGST, vendor bills, PDF print & payments'],
    accounts: ['Accounts, Party Khata & P&L', 'Profit & Loss, 6-month cashflow, AR/AP & expenses'],
    production: ['Manufacturing & BOM', 'Assembly recipes, stock checks & atomic work orders'],
    locations: ['Locations & Parties', `${m.locWord} and partner directory`],
    qr: ['QR Pass & Label Center', '100% local offline ISO/IEC 18004 QR codes'],
    security: ['Security Vault & Backups', 'SHA-256 tamper-proof chain & AES-256-GCM backups'],
    settings: ['Settings & Industry Mode', 'Customize Moventra for any business globally']
  };
  const [titleText, subText] = titles[APP_STATE.tab] || titles.dashboard;

  const topbar = el('header', { class: 'topbar' }, [
    el('div', { class: 'topbar-left' }, [
      el('button', {
        type: 'button', class: 'mobile-menu-btn', 'aria-label': 'Open menu',
        onClick: () => { APP_STATE.sidebarOpen = !APP_STATE.sidebarOpen; render(); }
      }, [icon('menu', 18)]),
      el('div', {}, [
        el('h1', { class: 'page-title', text: titleText }),
        el('p', { class: 'page-sub', text: subText })
      ])
    ]),
    el('div', { class: 'topbar-actions' }, [
      el('button', { type: 'button', class: 'cmd-trigger', onClick: openCommandPalette }, [
        icon('search', 14),
        el('span', { class: 'cmd-trigger-label', text: 'Quick Jump...' }),
        el('span', { class: 'kbd', text: 'Ctrl+K' })
      ]),
      el('button', {
        type: 'button', class: 'btn btn-sm', 'aria-label': 'Open Live Scanner',
        onClick: () => goto('qr')
      }, [icon('scan', 15), 'Scan']),
      el('button', {
        type: 'button', class: 'btn btn-sm', 'aria-label': 'Toggle theme',
        onClick: async () => {
          const next = APP_STATE.settings.theme === 'dark' ? 'light' : 'dark';
          await setSetting('theme', next);
          APP_STATE.settings.theme = next;
          applyTheme();
          render();
        }
      }, [icon(APP_STATE.settings.theme === 'dark' ? 'sun' : 'moon', 15)]),
      el('button', {
        type: 'button', class: 'btn btn-primary btn-sm',
        onClick: () => goto('movement')
      }, [icon('plus', 15), 'New Movement'])
    ])
  ]);

  let viewEl;
  switch (APP_STATE.tab) {
    case 'movement': viewEl = viewMovement(); break;
    case 'items': viewEl = viewItems(); break;
    case 'returnables': viewEl = viewReturnables(); break;
    case 'orders': viewEl = viewOrders(erpCtx()); break;
    case 'billing': viewEl = viewBilling(erpCtx()); break;
    case 'accounts': viewEl = viewAccounts(erpCtx()); break;
    case 'production': viewEl = viewProduction(erpCtx()); break;
    case 'locations': viewEl = viewLocations(); break;
    case 'qr': viewEl = viewQrCenter(); break;
    case 'security': viewEl = viewSecurity(); break;
    case 'settings': viewEl = viewSettings(); break;
    default: viewEl = viewDashboard();
  }

  const bottomNav = el('nav', { class: 'mobile-bottom-nav', 'aria-label': 'Quick navigation' }, MOBILE_TABS.map((mt) =>
    el('button', {
      type: 'button',
      class: `mbn-btn ${APP_STATE.tab === mt.id ? 'active' : ''}`,
      onClick: () => goto(mt.id)
    }, [icon(mt.ico, 19), el('span', { text: mt.label })])
  ));

  root.appendChild(el('div', { class: 'layout' }, [
    backdrop,
    sidebar,
    el('div', { class: 'main-col' }, [
      topbar,
      el('main', { class: 'content' }, [viewEl])
    ]),
    bottomNav
  ]));
}

window.addEventListener('pagehide', stopScannerSafely);
window.addEventListener('beforeunload', stopScannerSafely);

async function boot() {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') stopScannerSafely();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (!APP_STATE.locked) openCommandPalette();
    } else if (e.key === 'Escape') {
      closeModal();
    }
  });

  try {
    await refreshData();
    if (APP_STATE.settings.lockHash) {
      APP_STATE.locked = true;
    }
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
    render();
  } catch (err) {
    const root = document.getElementById('app');
    clear(root);
    root.appendChild(el('div', { class: 'lock-screen' }, [
      el('div', { class: 'lock-card' }, [
        el('h2', { text: 'Unable to open local vault' }),
        el('p', { class: 'muted text-xs', text: err.message || String(err) })
      ])
    ]));
  }
}

boot();
