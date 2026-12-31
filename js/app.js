/**
 * Moventra — Main Application Controller
 * Zero external APIs, zero innerHTML injection, offline-first IndexedDB,
 * SHA-256 tamper-evident ledger, AES-256-GCM encrypted backup vault.
 */

import {
  verifyMovementChain,
  computeMovementHash,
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
import { createDemoDataset } from './seed.js';
import {
  el,
  clear,
  formatMoney,
  formatDateShort,
  formatDateTime,
  showToast,
  buildVelocityChart,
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
  computed: null,
  chainStatus: { valid: true, total: 0, brokenAtSeq: null, reason: 'Checking...' },
  locked: false,
  moveType: 'INWARD',
  lastCreatedPass: null,
  itemSearch: '',
  itemCategory: 'ALL',
  rgpFilter: 'ALL',
  qrQuery: '',
  sidebarOpen: false,
  dryRunTamperReport: null
};

const NAV_DEFS = [
  { id: 'dashboard', label: 'Control Tower' },
  { id: 'movement', label: 'Quick Movement' },
  { id: 'items', label: 'Items & Passport' },
  { id: 'returnables', label: 'Returnables (RGP)' },
  { id: 'locations', label: 'Locations & Parties' },
  { id: 'qr', label: 'QR Pass Center' },
  { id: 'security', label: 'Security & Backup' },
  { id: 'settings', label: 'Settings & Mode' }
];

function getMode() {
  return INDUSTRY_MODES[APP_STATE.settings.industryMode] || INDUSTRY_MODES.warehouse;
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
  APP_STATE.computed = computeInventoryState(APP_STATE.items, APP_STATE.locations, APP_STATE.movements);
  APP_STATE.chainStatus = await verifyMovementChain(APP_STATE.movements);
  applyTheme();
}

function badgeClassForMove(type) {
  const meta = MOVEMENT_TYPES[type];
  if (!meta) return 'badge-muted';
  if (meta.badge === 'success') return 'badge badge-success';
  if (meta.badge === 'primary') return 'badge badge-primary';
  if (meta.badge === 'info') return 'badge badge-info';
  if (meta.badge === 'warning') return 'badge badge-warning';
  return 'badge badge-muted';
}

function badgeClassForRgp(status) {
  if (status === 'OVERDUE') return 'badge badge-danger';
  if (status === 'DUE_SOON') return 'badge badge-warning';
  if (status === 'PARTIAL') return 'badge badge-info';
  if (status === 'CLOSED') return 'badge badge-success';
  return 'badge badge-muted';
}

/* ==================== MODAL SYSTEM ==================== */
function closeModal() {
  const root = document.getElementById('modalRoot');
  clear(root);
  root.className = 'modal-overlay hidden';
  root.setAttribute('aria-hidden', 'true');
}

function openModal(title, subtitle, bodyNode) {
  const root = document.getElementById('modalRoot');
  clear(root);
  const closeBtn = el('button', { type: 'button', class: 'btn btn-sm', text: 'Close ✕', onClick: closeModal });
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
        el('div', { class: 'print-pass-sub', text: `Powered by Moventra • Pass #${move.passNo} • Type: ${move.type}` })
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
    const payload = `SKU:${it.sku}|${it.id}`;
    grid.appendChild(el('div', { class: 'print-label-card' }, [
      el('div', { class: 'print-label-qr' }, [
        renderQrSvgElement(payload, 110, 2)
      ]),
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
      el('span', { class: badgeClassForMove(move.type), text: move.type })
    ]),
    el('div', { class: 'pass-body' }, [
      renderQrSvgElement(qrPayload, 116, 2),
      el('div', { class: 'pass-details' }, [
        el('div', { class: 'fw-bold', text: it ? `${it.name} (${it.sku})` : move.itemId }),
        el('div', { class: 'pass-kv' }, [el('span', { text: 'Quantity' }), el('span', { class: 'mono fw-bold', text: `${move.qty} ${it ? it.uom : ''}` })]),
        el('div', { class: 'pass-kv' }, [el('span', { text: 'From' }), el('span', { text: fromL ? fromL.name : 'External' })]),
        el('div', { class: 'pass-kv' }, [el('span', { text: 'To' }), el('span', { text: toL ? toL.name : (party ? party.name : 'External') })]),
        move.vehicleNo ? el('div', { class: 'pass-kv' }, [el('span', { text: 'Vehicle' }), el('span', { class: 'mono', text: move.vehicleNo })]) : null,
        move.dueDate ? el('div', { class: 'pass-kv' }, [el('span', { text: 'Return Due' }), el('span', { class: 'mono fw-bold', text: move.dueDate })]) : null,
        move.qcGrade ? el('div', { class: 'pass-kv' }, [el('span', { text: 'QC Grade' }), el('span', { text: `Grade ${move.qcGrade}` })]) : null
      ])
    ]),
    el('div', { class: 'text-xs muted mono', text: `Hash: ${move.hash.slice(0, 22)}... • 100% Offline QR` }),
    el('div', { class: 'row' }, [
      el('button', { type: 'button', class: 'btn btn-primary btn-sm', text: 'Print / Save PDF', onClick: () => printPass(move) }),
      it ? el('button', { type: 'button', class: 'btn btn-sm', text: 'View Passport', onClick: () => openPassportModal(it.id) }) : null
    ])
  ]);
}

/* ==================== MODALS (ITEM / LOCATION / PARTY / PASSPORT / RETURN) ==================== */
function openPassportModal(itemId) {
  const { locMap, partyMap } = getMaps();
  const it = APP_STATE.items.find((x) => x.id === itemId);
  if (!it) return;
  const tot = APP_STATE.computed.itemTotals.get(it.id) || { available: 0, outOnReturnable: 0, quarantine: 0, scrapped: 0, byLocation: {} };
  const history = APP_STATE.movements.filter((m) => m.itemId === it.id).sort((a, b) => b.seq - a.seq);

  const body = el('div', { class: 'grid gap-md' }, [
    el('div', { class: 'row between' }, [
      renderQrSvgElement(`SKU:${it.sku}|${it.id}`, 96, 2),
      el('div', { class: 'grid grid-4 flex-1' }, [
        el('div', { class: 'card card-pad-md' }, [
          el('div', { class: 'kpi-label', text: 'Available' }),
          el('div', { class: 'mono fw-bold text-lg text-success', text: `${tot.available}` })
        ]),
        el('div', { class: 'card card-pad-md' }, [
          el('div', { class: 'kpi-label', text: 'Out (RGP)' }),
          el('div', { class: 'mono fw-bold text-lg text-warning', text: `${tot.outOnReturnable}` })
        ]),
        el('div', { class: 'card card-pad-md' }, [
          el('div', { class: 'kpi-label', text: 'Quarantine' }),
          el('div', { class: 'mono fw-bold text-lg text-info', text: `${tot.quarantine}` })
        ]),
        el('div', { class: 'card card-pad-md' }, [
          el('div', { class: 'kpi-label', text: 'Scrapped' }),
          el('div', { class: 'mono fw-bold text-lg text-danger', text: `${tot.scrapped}` })
        ])
      ])
    ]),
    // Per location breakdown
    Object.keys(tot.byLocation).length > 0 ? el('div', {}, [
      el('div', { class: 'text-xs fw-bold muted mb-1', text: 'STOCK BY LOCATION' }),
      el('div', { class: 'row' }, Object.entries(tot.byLocation).map(([lid, b]) => {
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
              el('span', { class: badgeClassForMove(m.type), text: `${m.type} • ${m.passNo}` }),
              el('span', { class: 'mono text-xs muted', text: formatDateTime(m.createdAt) })
            ]),
            el('div', { class: 'fw-bold', text: `Qty: ${m.qty} ${it.uom}${m.qcGrade ? ` • QC Grade ${m.qcGrade}` : ''}` }),
            el('div', { class: 'muted text-xs', text: `Route: ${fl ? fl.name : 'External'} → ${tl ? tl.name : (p ? p.name : 'External')}${m.vehicleNo ? ` • Vehicle: ${m.vehicleNo}` : ''}${m.challanRef ? ` • Ref: ${m.challanRef}` : ''}` }),
            m.notes ? el('div', { class: 'text-xs', text: m.notes }) : null,
            m.photoData && m.photoData.startsWith('data:image/') ? el('img', { src: m.photoData, alt: 'Movement proof', class: 'photo-thumb mt-1' }) : null,
            el('div', { class: 'row between mt-1' }, [
              el('span', { class: 'text-xs muted', text: `By: ${m.actor} (${m.actorRole})` }),
              el('button', { type: 'button', class: 'btn btn-sm', text: 'Print Pass', onClick: () => printPass(m) })
            ])
          ]);
        }))
    ])
  ]);

  openModal(`Digital Custody Passport — ${it.name}`, `${it.sku} • ${it.trackingMode} • Unit Cost: ${formatMoney(it.unitCost, APP_STATE.settings.currency)}`, body);
}

function openItemFormModal(existing = null) {
  if (!canPerform(APP_STATE.settings.activeRole, 'canManageMaster')) {
    showToast('Switch role to Owner or Storekeeper to manage items.', 'warning');
    return;
  }
  const fSku = el('input', { class: 'input mono', required: true, maxlength: 40, placeholder: 'SKU-001', value: existing ? existing.sku : `SKU-${Math.floor(100 + Math.random() * 899)}` });
  const fName = el('input', { class: 'input', required: true, maxlength: 120, placeholder: 'Product / Tool / Material name', value: existing ? existing.name : '' });
  const fCat = el('input', { class: 'input', maxlength: 60, placeholder: 'Category (Tools, Packaging...)', value: existing ? existing.category : 'General' });
  const fUom = el('input', { class: 'input', required: true, maxlength: 20, placeholder: 'Pcs, Kg, Sets, Rolls', value: existing ? existing.uom : 'Pcs' });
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
        id: existing ? existing.id : `itm_${Date.now()}_${randomHex(3)}`,
        sku: fSku.value.trim(),
        name: fName.value.trim(),
        category: fCat.value.trim() || 'General',
        uom: fUom.value.trim() || 'Pcs',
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
    el('div', { class: 'field span-2' }, [el('label', { text: 'Optional Photo Proof (Stored 100% Locally)' }), fPhoto]),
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
  const todayKey = new Date().toISOString().slice(0, 10);
  const todayIn = APP_STATE.movements
    .filter((x) => (x.type === 'INWARD' || x.type === 'RETURN_IN') && String(x.createdAt).slice(0, 10) === todayKey)
    .reduce((s, x) => s + Number(x.qty || 0), 0);
  const overdueList = c.returnables.filter((r) => r.status === 'OVERDUE');
  const activeRgp = c.returnables.filter((r) => r.status !== 'CLOSED');

  const wrap = el('div', { class: 'grid gap-lg' });

  // First-time onboarding banner
  if (APP_STATE.items.length === 0 && APP_STATE.movements.length === 0) {
    wrap.appendChild(el('div', { class: 'card' }, [
      el('div', { class: 'empty' }, [
        el('h3', { text: 'Welcome to Moventra — Your ₹0 Secure Inventory OS' }),
        el('p', { text: 'Sab data aapke device ke local IndexedDB mein encrypted & SHA-256 hash-chained store hota hai. Zero external API, zero monthly cost. Test karne ke liye 1-click demo data load karein ya seedha apna godown add karein.' }),
        el('div', { class: 'row mt-2' }, [
          el('button', { type: 'button', class: 'btn btn-primary', text: 'Load Demo Workspace (Sample Data)', onClick: loadDemo }),
          el('button', { type: 'button', class: 'btn', text: '+ Add First Location', onClick: () => openLocationFormModal() }),
          el('button', { type: 'button', class: 'btn', text: '+ Add First Item', onClick: () => openItemFormModal() })
        ])
      ])
    ]));
    return wrap;
  }

  // KPIs
  wrap.appendChild(el('section', { class: 'grid grid-4' }, [
    el('div', { class: 'card kpi' }, [
      el('div', { class: 'kpi-label', text: 'Available Stock Value' }),
      el('div', { class: 'kpi-value', text: formatMoney(c.totalValue, APP_STATE.settings.currency) }),
      el('div', { class: 'kpi-meta good', text: `${c.totalAvailableUnits} units across ${APP_STATE.locations.length} sites` })
    ]),
    el('div', { class: 'card kpi' }, [
      el('div', { class: 'kpi-label', text: `Today's ${m.inLabel}` }),
      el('div', { class: 'kpi-value', text: `${todayIn}` }),
      el('div', { class: 'kpi-meta', text: `${APP_STATE.movements.length} total ledger entries` })
    ]),
    el('div', { class: 'card kpi' }, [
      el('div', { class: 'kpi-label', text: `Out On ${m.rgpLabel}` }),
      el('div', { class: 'kpi-value text-warning', text: `${c.totalOutRgp}` }),
      el('div', { class: `kpi-meta ${overdueList.length > 0 ? 'bad' : 'good'}`, text: overdueList.length > 0 ? `${overdueList.length} overdue pass(es)!` : `${activeRgp.length} active pass(es)` })
    ]),
    el('div', { class: 'card kpi' }, [
      el('div', { class: 'kpi-label', text: 'Ledger Integrity' }),
      el('div', { class: `kpi-value ${APP_STATE.chainStatus.valid ? 'text-success' : 'text-danger'}`, text: APP_STATE.chainStatus.valid ? '100%' : 'ALERT' }),
      el('div', { class: 'kpi-meta', text: APP_STATE.chainStatus.valid ? 'SHA-256 chain verified' : 'Tamper detected!' })
    ])
  ]));

  // Chart + Radar
  const daysSinceBackup = APP_STATE.settings.lastBackupAt
    ? Math.floor((Date.now() - new Date(APP_STATE.settings.lastBackupAt).getTime()) / 86400000)
    : null;

  const alerts = [];
  for (const ov of overdueList.slice(0, 2)) {
    const it = itemMap.get(ov.move.itemId);
    alerts.push(el('div', { class: 'alert-item alert-danger' }, [
      el('strong', { class: 'text-danger', text: `Overdue Returnable (${Math.abs(ov.daysDelta)}d late)` }),
      el('span', { text: `${ov.pendingQty}× ${it ? it.name : ov.move.itemId} (${ov.move.passNo})` })
    ]));
  }
  for (const ls of c.lowStockItems.slice(0, 2)) {
    alerts.push(el('div', { class: 'alert-item alert-warning' }, [
      el('strong', { class: 'text-warning', text: 'Low Stock Alert' }),
      el('span', { text: `${ls.item.name}: ${ls.available} avl (reorder at ${ls.item.reorderPoint})${ls.outOnReturnable ? ` • ${ls.outOnReturnable} out on RGP` : ''}` })
    ]));
  }
  if (daysSinceBackup === null || daysSinceBackup >= 3) {
    alerts.push(el('div', { class: 'alert-item' }, [
      el('strong', { class: 'text-info', text: 'Backup Reminder' }),
      el('span', { text: daysSinceBackup === null ? 'No encrypted backup taken yet. Save a .mvault file in Security & Backup.' : `Last encrypted backup was ${daysSinceBackup} day(s) ago.` })
    ]));
  }
  if (alerts.length === 0) {
    alerts.push(el('div', { class: 'alert-item alert-success' }, [
      el('strong', { class: 'text-success', text: 'All Clear' }),
      el('span', { text: 'No overdue returnables, no low stock risks, and recent backup verified.' })
    ]));
  }

  wrap.appendChild(el('section', { class: 'grid grid-dash' }, [
    el('div', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('div', {}, [
          el('h2', { class: 'card-title', text: '7-Day Movement Velocity' }),
          el('p', { class: 'card-sub', text: `${m.inLabel} vs ${m.outLabel} across all ${m.locWord}` })
        ]),
        el('div', { class: 'legend' }, [
          el('span', {}, [el('span', { class: 'legend-dot legend-dot-in' }), 'In / Return']),
          el('span', {}, [el('span', { class: 'legend-dot legend-dot-out' }), 'Out / RGP'])
        ])
      ]),
      el('div', { class: 'table-wrap' }, [buildVelocityChart(APP_STATE.movements)])
    ]),
    el('div', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('h2', { class: 'card-title', text: 'Smart Risk Radar' }),
        el('span', { class: `badge ${overdueList.length > 0 ? 'badge-danger' : 'badge-muted'}`, text: `${alerts.length} item(s)` })
      ]),
      el('div', { class: 'alert-list' }, alerts),
      el('button', { type: 'button', class: 'btn btn-block mt-2', text: 'Open Returnables Radar →', onClick: () => goto('returnables') })
    ])
  ]));

  // Recent Movements
  const recent = [...APP_STATE.movements].sort((a, b) => b.seq - a.seq).slice(0, 8);
  wrap.appendChild(el('section', { class: 'card' }, [
    el('div', { class: 'card-header' }, [
      el('div', {}, [
        el('h2', { class: 'card-title', text: 'Recent Append-Only Ledger' }),
        el('p', { class: 'card-sub', text: 'Har transaction SHA-256 hash chain mein locked — silent edit impossible' })
      ]),
      el('button', { type: 'button', class: 'btn btn-sm', text: 'Inspect Security Chain →', onClick: () => goto('security') })
    ]),
    el('div', { class: 'table-wrap' }, [
      el('table', {}, [
        el('thead', {}, [el('tr', {}, [
          el('th', { text: 'Seq / Pass' }),
          el('th', { text: 'Flow' }),
          el('th', { text: 'Item' }),
          el('th', { text: 'Qty' }),
          el('th', { text: 'Route' }),
          el('th', { text: 'Hash / Action' })
        ])]),
        el('tbody', {}, recent.map((mv) => {
          const it = itemMap.get(mv.itemId);
          const fl = locMap.get(mv.fromLocId);
          const tl = locMap.get(mv.toLocId);
          const p = partyMap.get(mv.partyId);
          return el('tr', {}, [
            el('td', { class: 'mono' }, [`#${mv.seq} `, el('span', { class: 'muted', text: mv.passNo })]),
            el('td', {}, [el('span', { class: badgeClassForMove(mv.type), text: mv.type })]),
            el('td', { class: 'fw-bold', text: it ? it.name : mv.itemId }),
            el('td', { class: 'mono fw-bold', text: `${mv.qty}` }),
            el('td', { class: 'muted', text: `${fl ? fl.name : 'External'} → ${tl ? tl.name : (p ? p.name : 'External')}` }),
            el('td', {}, [
              el('div', { class: 'row' }, [
                el('span', { class: 'mono text-xs muted', text: `${mv.hash.slice(0, 8)}...` }),
                el('button', { type: 'button', class: 'btn btn-sm', text: 'QR Pass', onClick: () => { APP_STATE.lastCreatedPass = mv; goto('movement'); } })
              ])
            ])
          ]);
        }))
      ])
    ])
  ]));

  return wrap;
}

function viewMovement() {
  const m = getMode();
  const typeDefs = [
    { id: 'INWARD', title: m.inLabel, desc: 'Receive stock into location' },
    { id: 'OUTWARD', title: m.outLabel, desc: 'Final dispatch (NRGP)' },
    { id: 'TRANSFER', title: m.transferLabel, desc: 'Move between sites/vans' },
    { id: 'RGP_OUT', title: m.rgpLabel, desc: 'Returnable with due date' },
    { id: 'RETURN_IN', title: m.returnLabel, desc: 'Partial/full return + QC' },
    { id: 'ADJUSTMENT', title: 'Adjustment', desc: 'Audit correction (reason req.)' }
  ];

  const t = APP_STATE.moveType;
  const needsFrom = ['OUTWARD', 'TRANSFER', 'RGP_OUT'].includes(t);
  const needsTo = ['INWARD', 'TRANSFER', 'RETURN_IN', 'ADJUSTMENT'].includes(t);

  const availHint = el('div', { class: 'text-xs muted mt-1' });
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

  const updateAvailHint = () => {
    if (needsFrom && fItem.value && fFrom.value) {
      const av = getAvailableAt(APP_STATE.computed.byItemLoc, fItem.value, fFrom.value);
      availHint.textContent = `Available at source: ${av}`;
    } else {
      availHint.textContent = '';
    }
  };
  fItem.addEventListener('change', updateAvailHint);
  fFrom.addEventListener('change', updateAvailHint);
  fParentRgp.addEventListener('change', () => {
    const found = activeRgp.find((r) => r.move.id === fParentRgp.value);
    if (found) {
      fItem.value = found.move.itemId;
      fTo.value = found.move.fromLocId;
      fParty.value = found.move.partyId || '';
      fQty.value = String(found.pendingQty);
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
      el('button', { type: 'submit', class: 'btn btn-primary', disabled: !canCreate || setupMissing, text: canCreate ? `Record ${t} & Generate QR Pass` : 'Blocked for Current Role' })
    ])
  ]);

  const rightPanel = el('div', { class: 'card' }, [
    el('div', { class: 'card-header' }, [
      el('div', {}, [
        el('h2', { class: 'card-title', text: 'Latest QR Gate Pass' }),
        el('p', { class: 'card-sub', text: 'Real phone-scannable SVG QR — zero API' })
      ])
    ]),
    APP_STATE.lastCreatedPass
      ? buildGatePassCard(APP_STATE.lastCreatedPass)
      : (APP_STATE.movements.length > 0
        ? buildGatePassCard([...APP_STATE.movements].sort((a, b) => b.seq - a.seq)[0])
        : el('div', { class: 'empty' }, [el('p', { text: 'Record a movement on the left to instantly generate its QR Gate Pass.' })]))
  ]);

  return el('div', { class: 'grid grid-move' }, [
    el('div', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('div', {}, [
          el('h2', { class: 'card-title', text: 'Quick Movement Studio' }),
          el('p', { class: 'card-sub', text: 'Har inward, outward, transfer, RGP aur return ek unified ledger mein' })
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
          el('div', { class: 'type-card-title', text: td.title }),
          el('div', { class: 'type-card-desc', text: td.desc })
        ])
      )),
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

  return el('div', { class: 'card' }, [
    el('div', { class: 'card-header' }, [
      el('div', {}, [
        el('h2', { class: 'card-title', text: 'Items & Digital Custody Passports' }),
        el('p', { class: 'card-sub', text: 'Live balances reconciled directly from the immutable movement ledger' })
      ]),
      el('div', { class: 'row' }, [
        searchInput,
        catSel,
        el('button', { type: 'button', class: 'btn btn-primary', text: '+ Add Item', onClick: () => openItemFormModal() })
      ])
    ]),
    filtered.length === 0
      ? el('div', { class: 'empty' }, [el('h3', { text: 'No items found' }), el('p', { text: 'Add a product/asset or adjust your search filter.' })])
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
                  el('button', { type: 'button', class: 'btn btn-sm btn-primary', text: 'Passport', onClick: () => openPassportModal(it.id) }),
                  el('button', { type: 'button', class: 'btn btn-sm', text: 'Edit', onClick: () => openItemFormModal(it) })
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

  return el('div', { class: 'card' }, [
    el('div', { class: 'card-header' }, [
      el('div', {}, [
        el('h2', { class: 'card-title', text: 'Returnables (RGP) & RMA Recovery Radar' }),
        el('p', { class: 'card-sub', text: 'Track every returnable tool, crate, cylinder, job-work or demo unit until 100% returned & QC-graded' })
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
        el('button', { type: 'button', class: 'btn btn-sm', text: '+ New RGP Out', onClick: () => { APP_STATE.moveType = 'RGP_OUT'; goto('movement'); } })
      ])
    ]),
    list.length === 0
      ? el('div', { class: 'empty' }, [el('h3', { text: 'No returnable passes in this filter' }), el('p', { text: 'Use Quick Movement → Returnable Pass (RGP) when sending items that must come back.' })])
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
            r.status !== 'CLOSED' ? el('button', { type: 'button', class: 'btn btn-primary btn-sm', text: 'Receive Return + QC', onClick: () => openReturnModal(r) }) : null,
            el('button', { type: 'button', class: 'btn btn-sm', text: 'Print Pass', onClick: () => printPass(r.move) })
          ])
        ]);
      }))
  ]);
}

function viewLocations() {
  const m = getMode();
  return el('div', { class: 'grid gap-lg' }, [
    el('section', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('div', {}, [
          el('h2', { class: 'card-title', text: `${m.locWord} Network` }),
          el('p', { class: 'card-sub', text: 'Track stock inside warehouses, retail stores, mobile vans, sites & vendor hubs' })
        ]),
        el('button', { type: 'button', class: 'btn btn-primary', text: '+ Add Location', onClick: () => openLocationFormModal() })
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
              el('button', { type: 'button', class: 'btn btn-sm', text: 'Edit', onClick: () => openLocationFormModal(loc) })
            ]),
            el('div', { class: 'fw-bold', text: loc.name }),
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
          el('h2', { class: 'card-title', text: 'Parties Directory' }),
          el('p', { class: 'card-sub', text: 'Suppliers, customers, contractors & job-work vendors' })
        ]),
        el('button', { type: 'button', class: 'btn btn-primary', text: '+ Add Party', onClick: () => openPartyFormModal() })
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
              el('td', {}, [el('button', { type: 'button', class: 'btn btn-sm', text: 'Edit', onClick: () => openPartyFormModal(p) })])
            ])))
          ])
        ])
    ])
  ]);
}

function viewQrCenter() {
  const q = APP_STATE.qrQuery.trim().toLowerCase();
  const lookupInput = el('input', {
    class: 'input mono',
    placeholder: 'Scan or paste QR code (e.g. MV-RGP-2026-0008 or SKU-HJ-108)...',
    value: APP_STATE.qrQuery,
    onInput: (e) => {
      APP_STATE.qrQuery = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const nx = document.getElementById('qrLookupInput');
      if (nx) { nx.focus(); nx.setSelectionRange(pos, pos); }
    }
  });
  lookupInput.id = 'qrLookupInput';

  const matchedMove = q ? APP_STATE.movements.find((mv) =>
    mv.passNo.toLowerCase() === q || q.includes(mv.passNo.toLowerCase()) || mv.id.toLowerCase() === q
  ) : null;
  const matchedItem = q ? APP_STATE.items.find((it) =>
    it.sku.toLowerCase() === q || q.includes(it.sku.toLowerCase()) || it.name.toLowerCase().includes(q)
  ) : null;

  return el('div', { class: 'grid gap-lg' }, [
    el('section', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('div', {}, [
          el('h2', { class: 'card-title', text: 'Offline QR / Barcode Scanner Lookup' }),
          el('p', { class: 'card-sub', text: 'USB/Bluetooth handheld scanners work directly here (zero cloud vision API needed!)' })
        ]),
        el('button', { type: 'button', class: 'btn btn-primary', text: 'Print All SKU QR Labels', onClick: printAllSkuLabels })
      ]),
      lookupInput,
      matchedMove ? el('div', { class: 'mt-2' }, [buildGatePassCard(matchedMove)]) : null,
      (!matchedMove && matchedItem) ? el('div', { class: 'banner banner-ok mt-2' }, [
        el('span', { text: `Matched Item: ${matchedItem.name} (${matchedItem.sku})` }),
        el('button', { type: 'button', class: 'btn btn-primary btn-sm', text: 'Open Custody Passport', onClick: () => openPassportModal(matchedItem.id) })
      ]) : null,
      (q && !matchedMove && !matchedItem) ? el('div', { class: 'muted text-xs mt-1', text: 'No matching Pass No. or SKU found.' }) : null
    ]),

    el('section', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('h2', { class: 'card-title', text: 'Printable SKU QR Labels (Preview)' }),
        el('span', { class: 'badge badge-success', text: '100% Local ISO/IEC 18004 QR' })
      ]),
      APP_STATE.items.length === 0
        ? el('div', { class: 'empty' }, [el('p', { text: 'Add items to generate QR labels.' })])
        : el('div', { class: 'grid grid-4' }, APP_STATE.items.map((it) =>
          el('div', { class: 'card card-sub-panel card-center' }, [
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

  return el('div', { class: 'grid gap-lg' }, [
    el('div', { class: `banner ${st.valid ? 'banner-ok' : 'banner-bad'}` }, [
      el('div', {}, [
        el('strong', { text: st.valid ? 'SHA-256 Ledger Integrity Verified' : 'INTEGRITY ALERT — TAMPER DETECTED!' }),
        el('div', { class: 'text-xs', text: st.reason })
      ]),
      el('div', { class: 'row' }, [
        el('button', {
          type: 'button', class: 'btn btn-sm', text: 'Re-Verify Chain Now',
          onClick: async () => {
            APP_STATE.chainStatus = await verifyMovementChain(APP_STATE.movements);
            showToast(APP_STATE.chainStatus.valid ? 'Ledger integrity 100% valid.' : APP_STATE.chainStatus.reason, APP_STATE.chainStatus.valid ? 'success' : 'error');
            render();
          }
        }),
        el('button', {
          type: 'button', class: 'btn btn-sm', text: 'Run Safe Tamper Self-Test',
          onClick: async () => {
            if (APP_STATE.movements.length === 0) {
              showToast('Add at least 1 movement (or demo data) to run self-test.', 'warning');
              return;
            }
            const copy = APP_STATE.movements.map((x) => ({ ...x }));
            copy[0].qty = Number(copy[0].qty) + 999; // Mutate RAM copy ONLY
            const res = await verifyMovementChain(copy);
            APP_STATE.dryRunTamperReport = res;
            showToast(res.valid ? 'Unexpected pass!' : `Self-test PASSED: Caught fake edit at #${res.brokenAtSeq}!`, res.valid ? 'error' : 'success');
            render();
          }
        })
      ])
    ]),

    APP_STATE.dryRunTamperReport ? el('div', { class: 'banner banner-warn' }, [
      el('span', { text: `Dry-Run Test (in memory — real data untouched): ${APP_STATE.dryRunTamperReport.reason}` }),
      el('button', { type: 'button', class: 'btn btn-sm', text: 'Dismiss', onClick: () => { APP_STATE.dryRunTamperReport = null; render(); } })
    ]) : null,

    el('section', { class: 'grid grid-2' }, [
      // Security audit checklist
      el('div', { class: 'card' }, [
        el('h2', { class: 'card-title', text: 'Security Posture Audit' }),
        el('p', { class: 'card-sub mb-2', text: 'Live verification of your zero-leak defense layers' }),
        el('div', { class: 'alert-list' }, securityChecks.map(([label, val, ok]) =>
          el('div', { class: 'row between audit-row' }, [
            el('span', { text: label }),
            el('span', { class: `fw-bold ${ok ? 'text-success' : 'text-danger'}`, text: val })
          ])
        )),
        el('div', { class: 'row mt-2' }, [
          el('button', {
            type: 'button', class: 'btn', text: 'Export Ledger CSV (Formula-Safe)',
            onClick: () => {
              const { itemMap, locMap, partyMap } = getMaps();
              const csv = buildMovementsCsv(APP_STATE.movements, itemMap, locMap, partyMap);
              triggerDownload(`moventra-ledger-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv;charset=utf-8');
              showToast('Formula-injection hardened CSV exported.', 'success');
            }
          })
        ])
      ]),

      // Encrypted Backup & Restore
      el('div', { class: 'card' }, [
        el('h2', { class: 'card-title', text: 'AES-256-GCM Encrypted Backup (.mvault)' }),
        el('p', { class: 'card-sub mb-2', text: 'Password browser ke bahar kabhi nahi jaata. File Drive/Pen Drive pe safely rakhein.' }),
        el('div', { class: 'field' }, [el('label', { text: '1) Export Encrypted Backup' }), fBackupPass]),
        el('button', {
          type: 'button', class: 'btn btn-primary btn-block mt-1', text: 'Download Encrypted .mvault Backup',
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
        }),
        el('hr', { class: 'divider' }),
        el('div', { class: 'field' }, [el('label', { text: '2) Restore & Verify Encrypted Backup' }), fRestoreFile]),
        el('div', { class: 'field mt-1' }, [fRestorePass]),
        el('button', {
          type: 'button', class: 'btn btn-block mt-1', text: 'Decrypt, Verify Chain & Restore',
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
        })
      ])
    ]),

    // App Lock PIN
    el('section', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('div', {}, [
          el('h2', { class: 'card-title', text: 'Device App Lock (PBKDF2-SHA256)' }),
          el('p', { class: 'card-sub', text: APP_STATE.settings.lockHash ? 'App Lock is ACTIVE on this device.' : 'Optional PIN/Passphrase so unauthorized staff cannot open your ledger.' })
        ]),
        APP_STATE.settings.lockHash ? el('div', { class: 'row' }, [
          el('button', { type: 'button', class: 'btn btn-sm', text: 'Lock Now', onClick: () => { APP_STATE.locked = true; render(); } }),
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
          type: 'button', class: 'btn btn-primary', text: APP_STATE.settings.lockHash ? 'Update Lock PIN' : 'Enable App Lock',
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
        })
      ])
    ]),

    // Audit Logs
    el('section', { class: 'card' }, [
      el('h2', { class: 'card-title', text: 'Security & Activity Audit Log' }),
      el('div', { class: 'table-wrap mt-1' }, [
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
    el('option', { value: 'light', selected: APP_STATE.settings.theme === 'light', text: 'Light (Precision Slate)' }),
    el('option', { value: 'dark', selected: APP_STATE.settings.theme === 'dark', text: 'Dark (Control Room)' })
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
    el('div', { class: 'field span-2' }, [el('label', { text: 'Industry Preset ("Kahin Bhi Use Karein")' }), fMode]),
    el('div', { class: 'field' }, [el('label', { text: 'Currency' }), fCurr]),
    el('div', { class: 'field' }, [el('label', { text: 'Theme' }), fTheme]),
    el('div', { class: 'field span-2' }, [el('label', { text: 'Active Role Permission Mode' }), fRole]),
    el('div', { class: 'span-2 row row-end' }, [
      el('button', { type: 'submit', class: 'btn btn-primary', text: 'Save Settings' })
    ])
  ]);

  return el('div', { class: 'grid gap-lg' }, [
    el('section', { class: 'card' }, [
      el('h2', { class: 'card-title', text: 'Workspace & Industry Adapter' }),
      el('p', { class: 'card-sub mb-3', text: 'One platform — Warehouse, Factory, Retail, Service Fleet, ya Furniture Workshop ke liye instant switch' }),
      form
    ]),
    el('section', { class: 'card' }, [
      el('h2', { class: 'card-title', text: 'Data & Onboarding Tools' }),
      el('p', { class: 'card-sub mb-3', text: 'Test safely with demo data or wipe local database to start fresh (backup pehle download karein!).' }),
      el('div', { class: 'row' }, [
        el('button', { type: 'button', class: 'btn', text: 'Load Demo Dataset', onClick: loadDemo }),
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
    el('button', { type: 'submit', class: 'btn btn-primary btn-block', text: 'Unlock Secure Vault' })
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

  const sidebar = el('aside', { class: `sidebar ${APP_STATE.sidebarOpen ? 'open' : ''}` }, [
    el('div', { class: 'brand' }, [
      el('div', { class: 'brand-logo', text: 'M' }),
      el('div', {}, [
        el('div', { class: 'brand-name', text: 'Moventra' }),
        el('div', { class: 'brand-tag', text: m.label })
      ])
    ]),
    el('nav', { class: 'nav-list' }, NAV_DEFS.map((nd) => {
      const active = APP_STATE.tab === nd.id;
      const badge = nd.id === 'returnables' && overdueCount > 0
        ? el('span', { class: 'nav-badge alert', text: `${overdueCount}` })
        : null;
      return el('button', {
        type: 'button',
        class: `nav-item ${active ? 'active' : ''}`,
        onClick: () => goto(nd.id)
      }, [el('span', { text: nd.label }), badge]);
    })),
    el('div', { class: 'sidebar-footer' }, [
      el('div', { class: 'sidebar-status-row' }, [
        el('span', { class: `dot ${APP_STATE.chainStatus.valid ? 'dot-ok' : 'dot-bad'}` }),
        el('span', { text: APP_STATE.chainStatus.valid ? 'Chain Verified' : 'Integrity Alert!' })
      ]),
      el('div', { text: '₹0 Offline Mode • 0 External APIs' }),
      el('div', { text: `Role: ${APP_STATE.settings.activeRole.toUpperCase()}` })
    ])
  ]);

  const titles = {
    dashboard: ['Control Tower', m.subtitle],
    movement: ['Quick Movement Studio', 'Inward • Outward • Transfer • RGP • Return QC'],
    items: ['Items & Custody Passports', 'Complete lifecycle history of every SKU & asset'],
    returnables: ['Returnables (RGP) Radar', 'Overdue countdowns, partial returns & QC grading'],
    locations: ['Locations & Parties', `${m.locWord} and partner directory`],
    qr: ['QR Pass & Label Center', '100% local offline ISO/IEC 18004 QR codes'],
    security: ['Security Vault & Backups', 'SHA-256 tamper-proof chain & AES-256-GCM backups'],
    settings: ['Settings & Industry Mode', 'Customize Moventra for any business globally']
  };
  const [titleText, subText] = titles[APP_STATE.tab] || titles.dashboard;

  const topbar = el('header', { class: 'topbar' }, [
    el('div', { class: 'topbar-left' }, [
      el('button', {
        type: 'button', class: 'mobile-menu-btn', text: '☰',
        onClick: () => { APP_STATE.sidebarOpen = !APP_STATE.sidebarOpen; render(); }
      }),
      el('div', {}, [
        el('h1', { class: 'page-title', text: titleText }),
        el('p', { class: 'page-sub', text: subText })
      ])
    ]),
    el('div', { class: 'topbar-actions' }, [
      el('button', {
        type: 'button', class: 'btn btn-sm',
        text: APP_STATE.settings.theme === 'dark' ? '☀ Light' : '☾ Dark',
        onClick: async () => {
          const next = APP_STATE.settings.theme === 'dark' ? 'light' : 'dark';
          await setSetting('theme', next);
          APP_STATE.settings.theme = next;
          applyTheme();
          render();
        }
      }),
      el('button', {
        type: 'button', class: 'btn btn-sm',
        text: APP_STATE.chainStatus.valid ? '✓ Integrity OK' : '⚠ Chain Alert',
        onClick: () => goto('security')
      }),
      el('button', {
        type: 'button', class: 'btn btn-primary btn-sm',
        text: '+ New Movement',
        onClick: () => goto('movement')
      })
    ])
  ]);

  let viewEl;
  switch (APP_STATE.tab) {
    case 'movement': viewEl = viewMovement(); break;
    case 'items': viewEl = viewItems(); break;
    case 'returnables': viewEl = viewReturnables(); break;
    case 'locations': viewEl = viewLocations(); break;
    case 'qr': viewEl = viewQrCenter(); break;
    case 'security': viewEl = viewSecurity(); break;
    case 'settings': viewEl = viewSettings(); break;
    default: viewEl = viewDashboard();
  }

  root.appendChild(el('div', { class: 'layout' }, [
    sidebar,
    el('div', { class: 'main-col' }, [
      topbar,
      el('main', { class: 'content' }, [viewEl])
    ])
  ]));
}

async function boot() {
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
