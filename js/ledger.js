/**
 * Moventra Universal Movement Engine
 * Single source of truth: every stock balance is computed deterministically
 * from the append-only, SHA-256 hash-chained movements ledger.
 */

import { GENESIS_HASH, computeMovementHash, randomHex } from './crypto.js';

export const INDUSTRY_MODES = {
  warehouse: {
    id: 'warehouse',
    label: 'Warehouse / Wholesale',
    subtitle: 'PO / GRN Inward • Dispatch Outward • Multi-Bin Transfer • Returnable Pallets',
    inLabel: 'Inward (GRN)',
    outLabel: 'Outward (Dispatch)',
    transferLabel: 'Transfer (A → B)',
    rgpLabel: 'Returnable Pass',
    returnLabel: 'Return In + QC',
    locWord: 'Godowns / Bins'
  },
  factory: {
    id: 'factory',
    label: 'Factory / Manufacturing',
    subtitle: 'Raw Material Gate-In • NRGP Dispatch • Job-Work RGP • Tool Recovery',
    inLabel: 'Gate Inward',
    outLabel: 'NRGP Dispatch',
    transferLabel: 'Plant Transfer',
    rgpLabel: 'RGP Job-Work',
    returnLabel: 'Return In + QC',
    locWord: 'Plants / Stores'
  },
  retail: {
    id: 'retail',
    label: 'Retail / E-Commerce',
    subtitle: 'Vendor Receive • Store Replenish • Order Dispatch • RMA Grading',
    inLabel: 'Stock Receive',
    outLabel: 'Order Dispatch',
    transferLabel: 'Store Transfer',
    rgpLabel: 'Demo / Sample Out',
    returnLabel: 'RMA Return + QC',
    locWord: 'Stores / Hubs'
  },
  service: {
    id: 'service',
    label: 'Service / Field / Events',
    subtitle: 'Asset Check-In • Site Issue • Van Transfer • Rental & Tool Comeback',
    inLabel: 'Asset Check-In',
    outLabel: 'Site Issue',
    transferLabel: 'Van Transfer',
    rgpLabel: 'Returnable Kit',
    returnLabel: 'Comeback + QC',
    locWord: 'Vans / Sites'
  },
  workshop: {
    id: 'workshop',
    label: 'Furniture / Repair Workshop',
    subtitle: 'Pickup Inward • Delivery Out • Workshop Transfer • Spare & Tool Return',
    inLabel: 'Job Pickup In',
    outLabel: 'Final Delivery',
    transferLabel: 'Workshop Move',
    rgpLabel: 'Sample / Tool Out',
    returnLabel: 'Warranty / Return QC',
    locWord: 'Workshops / Vans'
  }
};

export const MOVEMENT_TYPES = {
  INWARD: { code: 'INWARD', prefix: 'IN', label: 'Inward', badge: 'success' },
  OUTWARD: { code: 'OUTWARD', prefix: 'OUT', label: 'Outward', badge: 'primary' },
  TRANSFER: { code: 'TRANSFER', prefix: 'TRF', label: 'Transfer', badge: 'info' },
  RGP_OUT: { code: 'RGP_OUT', prefix: 'RGP', label: 'RGP Out', badge: 'warning' },
  RETURN_IN: { code: 'RETURN_IN', prefix: 'RET', label: 'Return In', badge: 'success' },
  ADJUSTMENT: { code: 'ADJUSTMENT', prefix: 'ADJ', label: 'Adjustment', badge: 'muted' }
};

export const ROLE_PERMISSIONS = {
  owner: {
    label: 'Owner (Full Access)',
    canCreateMovement: true,
    canManageMaster: true,
    canAdjustStock: true,
    canExportBackup: true,
    canManageSecurity: true
  },
  storekeeper: {
    label: 'Storekeeper (In/Out/Transfer)',
    canCreateMovement: true,
    canManageMaster: true,
    canAdjustStock: false,
    canExportBackup: true,
    canManageSecurity: false
  },
  gate: {
    label: 'Gate Security (Pass & Return)',
    canCreateMovement: true,
    allowedTypes: ['INWARD', 'RGP_OUT', 'RETURN_IN', 'OUTWARD'],
    canManageMaster: false,
    canAdjustStock: false,
    canExportBackup: false,
    canManageSecurity: false
  },
  viewer: {
    label: 'Viewer (Read-Only)',
    canCreateMovement: false,
    canManageMaster: false,
    canAdjustStock: false,
    canExportBackup: false,
    canManageSecurity: false
  }
};

export function canPerform(role, action, moveType = null) {
  const p = ROLE_PERMISSIONS[role] || ROLE_PERMISSIONS.viewer;
  if (action === 'movement') {
    if (!p.canCreateMovement) return false;
    if (moveType === 'ADJUSTMENT' && !p.canAdjustStock) return false;
    if (p.allowedTypes && moveType && !p.allowedTypes.includes(moveType)) return false;
    return true;
  }
  return Boolean(p[action]);
}

function addBal(map, itemId, locId, field, delta) {
  if (!itemId || !locId) return;
  const key = `${itemId}::${locId}`;
  if (!map.has(key)) {
    map.set(key, {
      itemId,
      locationId: locId,
      available: 0,
      outOnReturnable: 0,
      quarantine: 0,
      scrapped: 0
    });
  }
  map.get(key)[field] += delta;
}

/**
 * Reconciles live stock balances per (itemId, locationId) and per item totals,
 * plus computes active RGP returnable passes with overdue/partial status.
 */
export function computeInventoryState(items, locations, movements) {
  const ordered = [...movements].sort((a, b) => a.seq - b.seq);
  const byItemLoc = new Map();
  const rgpMap = new Map(); // rgpMoveId -> tracker

  for (const m of ordered) {
    const qty = Number(m.qty) || 0;
    if (m.type === 'INWARD') {
      addBal(byItemLoc, m.itemId, m.toLocId, 'available', qty);
    } else if (m.type === 'OUTWARD') {
      addBal(byItemLoc, m.itemId, m.fromLocId, 'available', -qty);
    } else if (m.type === 'TRANSFER') {
      addBal(byItemLoc, m.itemId, m.fromLocId, 'available', -qty);
      addBal(byItemLoc, m.itemId, m.toLocId, 'available', qty);
    } else if (m.type === 'RGP_OUT') {
      addBal(byItemLoc, m.itemId, m.fromLocId, 'available', -qty);
      addBal(byItemLoc, m.itemId, m.fromLocId, 'outOnReturnable', qty);
      rgpMap.set(m.id, {
        move: m,
        outQty: qty,
        returnedQty: 0,
        gradeA: 0,
        gradeB: 0,
        gradeC: 0,
        returns: []
      });
    } else if (m.type === 'RETURN_IN') {
      const targetLoc = m.toLocId || m.fromLocId;
      if (m.qcGrade === 'B') {
        addBal(byItemLoc, m.itemId, targetLoc, 'quarantine', qty);
      } else if (m.qcGrade === 'C') {
        addBal(byItemLoc, m.itemId, targetLoc, 'scrapped', qty);
      } else {
        addBal(byItemLoc, m.itemId, targetLoc, 'available', qty);
      }
      if (m.parentMoveId && rgpMap.has(m.parentMoveId)) {
        const tr = rgpMap.get(m.parentMoveId);
        tr.returnedQty += qty;
        if (m.qcGrade === 'B') tr.gradeB += qty;
        else if (m.qcGrade === 'C') tr.gradeC += qty;
        else tr.gradeA += qty;
        tr.returns.push(m);
        // Reduce outOnReturnable from original issued location
        addBal(byItemLoc, m.itemId, tr.move.fromLocId, 'outOnReturnable', -qty);
      }
    } else if (m.type === 'ADJUSTMENT') {
      addBal(byItemLoc, m.itemId, m.toLocId || m.fromLocId, 'available', qty);
    }
  }

  // Per-item aggregates
  const itemTotals = new Map();
  for (const it of items) {
    itemTotals.set(it.id, {
      available: 0,
      outOnReturnable: 0,
      quarantine: 0,
      scrapped: 0,
      byLocation: {}
    });
  }

  const locationTotals = new Map();
  for (const loc of locations) {
    locationTotals.set(loc.id, { skuSet: new Set(), units: 0, outRgp: 0, quarantine: 0 });
  }

  for (const bal of byItemLoc.values()) {
    const itAgg = itemTotals.get(bal.itemId);
    if (itAgg) {
      itAgg.available += bal.available;
      itAgg.outOnReturnable += bal.outOnReturnable;
      itAgg.quarantine += bal.quarantine;
      itAgg.scrapped += bal.scrapped;
      itAgg.byLocation[bal.locationId] = bal;
    }
    const locAgg = locationTotals.get(bal.locationId);
    if (locAgg) {
      if (bal.available > 0 || bal.outOnReturnable > 0 || bal.quarantine > 0) {
        locAgg.skuSet.add(bal.itemId);
      }
      locAgg.units += Math.max(0, bal.available);
      locAgg.outRgp += Math.max(0, bal.outOnReturnable);
      locAgg.quarantine += Math.max(0, bal.quarantine);
    }
  }

  // Enrich RGP tracker statuses
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const returnables = [...rgpMap.values()].map((tr) => {
    const pendingQty = Math.max(0, tr.outQty - tr.returnedQty);
    let status = 'OPEN';
    let daysDelta = null;
    if (pendingQty === 0) {
      status = 'CLOSED';
    } else if (tr.move.dueDate) {
      const due = new Date(tr.move.dueDate + 'T00:00:00');
      daysDelta = Math.round((due - today) / 86400000);
      if (daysDelta < 0) status = 'OVERDUE';
      else if (tr.returnedQty > 0) status = 'PARTIAL';
      else if (daysDelta <= 3) status = 'DUE_SOON';
    } else if (tr.returnedQty > 0) {
      status = 'PARTIAL';
    }
    return { ...tr, pendingQty, status, daysDelta };
  }).sort((a, b) => {
    const rank = { OVERDUE: 0, DUE_SOON: 1, PARTIAL: 2, OPEN: 3, CLOSED: 4 };
    return (rank[a.status] - rank[b.status]) || b.move.seq - a.move.seq;
  });

  // Compute total inventory valuation
  let totalValue = 0;
  let totalAvailableUnits = 0;
  let totalOutRgp = 0;
  let totalQuarantine = 0;
  const lowStockItems = [];

  for (const it of items) {
    const tot = itemTotals.get(it.id) || { available: 0, outOnReturnable: 0, quarantine: 0 };
    totalAvailableUnits += tot.available;
    totalOutRgp += tot.outOnReturnable;
    totalQuarantine += tot.quarantine;
    totalValue += Math.max(0, tot.available) * (Number(it.unitCost) || 0);
    if (tot.available <= (Number(it.reorderPoint) || 0)) {
      lowStockItems.push({ item: it, available: tot.available, outOnReturnable: tot.outOnReturnable });
    }
  }

  return {
    byItemLoc,
    itemTotals,
    locationTotals,
    returnables,
    totalValue,
    totalAvailableUnits,
    totalOutRgp,
    totalQuarantine,
    lowStockItems
  };
}

export function getAvailableAt(byItemLoc, itemId, locId) {
  const row = byItemLoc.get(`${itemId}::${locId}`);
  return row ? row.available : 0;
}

export function generatePassNo(type, seq) {
  const meta = MOVEMENT_TYPES[type] || MOVEMENT_TYPES.ADJUSTMENT;
  const year = new Date().getFullYear();
  return `MV-${meta.prefix}-${year}-${String(seq).padStart(4, '0')}`;
}

/**
 * Validates and builds a new SHA-256 hash-chained immutable ledger entry.
 */
export async function buildChainedMovement(input, existingMovements, computedState, actorRole = 'owner', actorName = 'Owner') {
  const type = input.type;
  if (!MOVEMENT_TYPES[type]) {
    throw new Error('Invalid movement type.');
  }
  if (!canPerform(actorRole, 'movement', type)) {
    throw new Error(`Role "${actorRole}" is not allowed to record ${type}.`);
  }

  const rawQty = Number(input.qty);
  if (!Number.isFinite(rawQty) || rawQty === 0) {
    throw new Error('Quantity must be a valid non-zero number.');
  }
  if (type !== 'ADJUSTMENT' && rawQty < 0) {
    throw new Error('Quantity must be positive.');
  }
  if (!input.itemId) {
    throw new Error('Please select a product / asset.');
  }

  // Validate required locations & stock guards
  if (type === 'INWARD' && !input.toLocId) {
    throw new Error('Destination location is required for Inward.');
  }
  if (type === 'OUTWARD' && !input.fromLocId) {
    throw new Error('Source location is required for Outward.');
  }
  if (type === 'TRANSFER') {
    if (!input.fromLocId || !input.toLocId) {
      throw new Error('Both source and destination locations are required.');
    }
    if (input.fromLocId === input.toLocId) {
      throw new Error('Source and destination locations must be different.');
    }
  }
  if (type === 'RGP_OUT' && !input.fromLocId) {
    throw new Error('Source location is required for Returnable Pass.');
  }
  if (type === 'RETURN_IN' && !input.toLocId) {
    throw new Error('Receiving location is required for Return In.');
  }
  if (type === 'ADJUSTMENT' && !input.toLocId && !input.fromLocId) {
    throw new Error('Target location is required for Adjustment.');
  }

  // Negative stock guard (unless adjustment)
  if (type === 'OUTWARD' || type === 'TRANSFER' || type === 'RGP_OUT') {
    const avail = getAvailableAt(computedState.byItemLoc, input.itemId, input.fromLocId);
    if (rawQty > avail) {
      throw new Error(`Insufficient stock at source location. Available: ${avail}, Requested: ${rawQty}.`);
    }
  }

  // Partial / full return overpayment guard
  if (type === 'RETURN_IN' && input.parentMoveId) {
    const tr = computedState.returnables.find((r) => r.move.id === input.parentMoveId);
    if (!tr) {
      throw new Error('Linked Returnable Gate Pass (RGP) not found.');
    }
    if (rawQty > tr.pendingQty) {
      throw new Error(`Return qty (${rawQty}) exceeds pending balance (${tr.pendingQty}) on ${tr.move.passNo}.`);
    }
  }

  if (type === 'ADJUSTMENT' && !String(input.reason || '').trim()) {
    throw new Error('Adjustment requires a written reason for audit compliance.');
  }

  const ordered = [...existingMovements].sort((a, b) => a.seq - b.seq);
  const last = ordered.length ? ordered[ordered.length - 1] : null;
  const seq = last ? last.seq + 1 : 1;
  const prevHash = last ? last.hash : GENESIS_HASH;
  const passNo = generatePassNo(type, seq);

  const entry = {
    seq,
    id: `mov_${Date.now()}_${randomHex(4)}`,
    passNo,
    type,
    itemId: String(input.itemId),
    qty: Math.round(rawQty * 1000) / 1000,
    fromLocId: input.fromLocId ? String(input.fromLocId) : '',
    toLocId: input.toLocId ? String(input.toLocId) : '',
    partyId: input.partyId ? String(input.partyId) : '',
    parentMoveId: input.parentMoveId ? String(input.parentMoveId) : '',
    vehicleNo: String(input.vehicleNo || '').trim().slice(0, 40),
    driverName: String(input.driverName || '').trim().slice(0, 80),
    challanRef: String(input.challanRef || '').trim().slice(0, 60),
    weightKg: input.weightKg !== '' && input.weightKg !== null && input.weightKg !== undefined
      ? Math.max(0, Math.round(Number(input.weightKg) * 100) / 100)
      : null,
    dueDate: input.dueDate ? String(input.dueDate).slice(0, 10) : '',
    qcGrade: type === 'RETURN_IN' ? (['A', 'B', 'C'].includes(input.qcGrade) ? input.qcGrade : 'A') : '',
    reason: String(input.reason || '').trim().slice(0, 200),
    notes: String(input.notes || '').trim().slice(0, 400),
    photoData: input.photoData ? String(input.photoData) : '',
    actor: String(actorName || 'Owner').trim().slice(0, 60),
    actorRole: String(actorRole || 'owner'),
    createdAt: input.createdAt || new Date().toISOString(),
    prevHash,
    hash: ''
  };
  entry.hash = await computeMovementHash(entry);
  return entry;
}

/**
 * Formula-injection hardened CSV generator (prefixes = + - @ \t \r with ').
 */
export function csvCell(val) {
  let s = val === null || val === undefined ? '' : String(val);
  if (/^[=+\-@\t\r]/.test(s)) {
    s = "'" + s;
  }
  return '"' + s.replace(/"/g, '""') + '"';
}

export function buildMovementsCsv(movements, itemMap, locMap, partyMap) {
  const headers = [
    'Seq', 'Pass No', 'Type', 'Date', 'SKU', 'Item', 'Qty', 'From', 'To',
    'Party', 'Vehicle', 'Driver', 'Challan / E-Way Ref', 'Weight Kg',
    'Due Date', 'QC Grade', 'Reason', 'Actor', 'Role', 'SHA-256 Hash'
  ];
  const rows = [headers.map(csvCell).join(',')];
  for (const m of [...movements].sort((a, b) => b.seq - a.seq)) {
    const it = itemMap.get(m.itemId);
    const fromL = locMap.get(m.fromLocId);
    const toL = locMap.get(m.toLocId);
    const p = partyMap.get(m.partyId);
    rows.push([
      m.seq,
      m.passNo,
      m.type,
      m.createdAt,
      it ? it.sku : m.itemId,
      it ? it.name : '',
      m.qty,
      fromL ? fromL.name : '',
      toL ? toL.name : '',
      p ? p.name : '',
      m.vehicleNo,
      m.driverName,
      m.challanRef,
      m.weightKg ?? '',
      m.dueDate,
      m.qcGrade,
      m.reason,
      m.actor,
      m.actorRole,
      m.hash
    ].map(csvCell).join(','));
  }
  return rows.join('\r\n');
}
