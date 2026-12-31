/**
 * Moventra Optional Demo Dataset (1-click loader for testing & onboarding).
 * All entries pass through the exact same SHA-256 hash-chained ledger engine.
 */

import { computeInventoryState, buildChainedMovement } from './ledger.js';

function isoDaysAgo(days) {
  const d = new Date(Date.now() - days * 86400000);
  return d.toISOString();
}

function dateOffset(days) {
  const d = new Date(Date.now() + days * 86400000);
  return d.toISOString().slice(0, 10);
}

export async function createDemoDataset() {
  const locations = [
    { id: 'loc_hq', code: 'LOC-HQ', name: 'Main Godown — Delhi', type: 'Primary Warehouse', manager: 'R. Sharma', capacityUnits: 2500, notes: 'Central hub with Racks A–D' },
    { id: 'loc_noida', code: 'LOC-NOI', name: 'Noida Branch Hub', type: 'Branch Store', manager: 'A. Khan', capacityUnits: 1200, notes: 'East NCR dispatch point' },
    { id: 'loc_van2', code: 'LOC-VAN2', name: 'Service Van #02', type: 'Mobile Fleet', manager: 'M. Singh', capacityUnits: 200, notes: 'Field tool & spare van' },
    { id: 'loc_vendor', code: 'LOC-VND1', name: 'Apex Calibration Hub', type: 'Vendor Job-Work', manager: 'External Custody', capacityUnits: 300, notes: 'Authorized repair partner' }
  ];

  const parties = [
    { id: 'pty_bharat', name: 'Bharat Industrial Tools', type: 'Supplier', phone: '98100-11220', taxId: '07AAACB1234F1Z5', address: 'Okhla Phase II, New Delhi' },
    { id: 'pty_apex', name: 'Apex Engineering & Repair', type: 'Job-Work Vendor', phone: '98111-44559', taxId: '09AABCA9087K1Z2', address: 'Sector 63, Noida' },
    { id: 'pty_metro', name: 'Metro Site B Contractor', type: 'Customer / Site', phone: '98990-77661', taxId: '07AADCM5521R1Z9', address: 'Dwarka Sector 21, Delhi' },
    { id: 'pty_alpha', name: 'Alpha Events Crew', type: 'Returnable Partner', phone: '97170-88332', taxId: '', address: 'Gurugram Sector 18' }
  ];

  const items = [
    { id: 'itm_jack', sku: 'SKU-HJ-108', name: 'Heavy Hydraulic Jack (5T)', category: 'Equipment', uom: 'Pcs', trackingMode: 'SERIAL', unitCost: 4200, reorderPoint: 8, notes: 'Annual seal calibration required' },
    { id: 'itm_crate', sku: 'SKU-CP-224', name: 'Reusable Steel Crate (120L)', category: 'Packaging', uom: 'Units', trackingMode: 'BATCH', unitCost: 950, reorderPoint: 100, notes: 'Returnable transit crate' },
    { id: 'itm_drill', sku: 'SKU-EL-409', name: 'Industrial Power Drill Kit', category: 'Tools', uom: 'Sets', trackingMode: 'SERIAL', unitCost: 6800, reorderPoint: 6, notes: 'Includes 2 batteries & case' },
    { id: 'itm_cable', sku: 'SKU-CB-710', name: 'Copper Cable Roll (90m)', category: 'Raw Material', uom: 'Rolls', trackingMode: 'BULK', unitCost: 3150, reorderPoint: 25, notes: 'Flame-retardant grade' },
    { id: 'itm_frame', sku: 'SKU-SC-301', name: 'Aluminum Scaffolding Frame', category: 'Assets', uom: 'Sets', trackingMode: 'SERIAL', unitCost: 5400, reorderPoint: 5, notes: 'Foldable 6ft unit' }
  ];

  const movements = [];
  const pushMove = async (inp) => {
    const state = computeInventoryState(items, locations, movements);
    const entry = await buildChainedMovement(inp, movements, state, 'owner', 'Demo Setup');
    movements.push(entry);
    return entry;
  };

  // Seed realistic inward, transfer, outward, RGP out, partial return & QC grading
  await pushMove({
    type: 'INWARD', itemId: 'itm_jack', qty: 23, toLocId: 'loc_hq', partyId: 'pty_bharat',
    vehicleNo: 'HR-55-T-1904', driverName: 'Dinesh Yadav', challanRef: 'GRN-2091', weightKg: 280,
    notes: 'Fresh batch received & counted', createdAt: isoDaysAgo(10)
  });

  await pushMove({
    type: 'INWARD', itemId: 'itm_crate', qty: 300, toLocId: 'loc_hq', partyId: 'pty_bharat',
    vehicleNo: 'DL-01-LG-7712', driverName: 'Mahesh Pal', challanRef: 'GRN-2094', weightKg: 1450,
    notes: 'Stackable yard batch B-88', createdAt: isoDaysAgo(9)
  });

  await pushMove({
    type: 'INWARD', itemId: 'itm_drill', qty: 16, toLocId: 'loc_hq', partyId: 'pty_bharat',
    challanRef: 'GRN-2099', weightKg: 96, notes: 'Warranty stickers attached', createdAt: isoDaysAgo(8)
  });

  await pushMove({
    type: 'INWARD', itemId: 'itm_cable', qty: 80, toLocId: 'loc_hq', partyId: 'pty_bharat',
    challanRef: 'GRN-2102', weightKg: 410, notes: 'Warehouse Rack C1', createdAt: isoDaysAgo(6)
  });

  await pushMove({
    type: 'INWARD', itemId: 'itm_frame', qty: 18, toLocId: 'loc_hq', partyId: 'pty_bharat',
    challanRef: 'GRN-2105', weightKg: 210, notes: 'Ready for site issue', createdAt: isoDaysAgo(6)
  });

  await pushMove({
    type: 'TRANSFER', itemId: 'itm_jack', qty: 4, fromLocId: 'loc_hq', toLocId: 'loc_van2',
    vehicleNo: 'DL-04-CV-2201', driverName: 'M. Singh', challanRef: 'TRF-0102',
    notes: 'Loaded in Service Van #02', createdAt: isoDaysAgo(5)
  });

  await pushMove({
    type: 'TRANSFER', itemId: 'itm_cable', qty: 18, fromLocId: 'loc_hq', toLocId: 'loc_noida',
    vehicleNo: 'UP-16-BT-8830', driverName: 'K. Lal', challanRef: 'TRF-0105',
    notes: 'Branch replenishment', createdAt: isoDaysAgo(4)
  });

  // Overdue RGP
  const rgpDrill = await pushMove({
    type: 'RGP_OUT', itemId: 'itm_drill', qty: 9, fromLocId: 'loc_hq', partyId: 'pty_metro',
    vehicleNo: 'DL-09-AT-3310', driverName: 'Raju Kumar', challanRef: 'RGP-SITE-B',
    dueDate: dateOffset(-3), notes: 'Issued for Dwarka Site B installation', createdAt: isoDaysAgo(7)
  });

  await pushMove({
    type: 'RETURN_IN', itemId: 'itm_drill', qty: 2, toLocId: 'loc_hq', partyId: 'pty_metro',
    parentMoveId: rgpDrill.id, qcGrade: 'A', reason: 'Early partial return',
    notes: 'Both kits inspected & restocked', createdAt: isoDaysAgo(4)
  });

  // Active Partial RGP (steel crates)
  const rgpCrate = await pushMove({
    type: 'RGP_OUT', itemId: 'itm_crate', qty: 85, fromLocId: 'loc_hq', partyId: 'pty_metro',
    vehicleNo: 'DL-01-GC-4821', driverName: 'Harish', challanRef: 'CRATE-PASS-85',
    dueDate: dateOffset(2), notes: 'Transit crates must come back', createdAt: isoDaysAgo(3)
  });

  await pushMove({
    type: 'RETURN_IN', itemId: 'itm_crate', qty: 20, toLocId: 'loc_hq', partyId: 'pty_metro',
    parentMoveId: rgpCrate.id, qcGrade: 'A', reason: 'Partial batch returned',
    notes: 'All 20 in clean condition', createdAt: isoDaysAgo(1)
  });

  // Active RGP (hydraulic jacks sent for calibration)
  const rgpJack = await pushMove({
    type: 'RGP_OUT', itemId: 'itm_jack', qty: 6, fromLocId: 'loc_hq', partyId: 'pty_apex',
    vehicleNo: 'UP-16-AT-5009', driverName: 'Suresh', challanRef: 'CAL-RGP-412',
    dueDate: dateOffset(5), notes: 'Annual pressure calibration', createdAt: isoDaysAgo(2)
  });

  await pushMove({
    type: 'RETURN_IN', itemId: 'itm_jack', qty: 1, toLocId: 'loc_hq', partyId: 'pty_apex',
    parentMoveId: rgpJack.id, qcGrade: 'B', reason: 'Seal leak spotted',
    notes: 'Held in Quarantine bin pending repair', createdAt: isoDaysAgo(1)
  });

  // Closed RGP (scaffolding)
  const rgpFrame = await pushMove({
    type: 'RGP_OUT', itemId: 'itm_frame', qty: 10, fromLocId: 'loc_hq', partyId: 'pty_alpha',
    vehicleNo: 'HR-26-DK-9180', driverName: 'Vikas', challanRef: 'EVT-901',
    dueDate: dateOffset(-1), notes: 'Weekend event setup', createdAt: isoDaysAgo(5)
  });

  await pushMove({
    type: 'RETURN_IN', itemId: 'itm_frame', qty: 10, toLocId: 'loc_hq', partyId: 'pty_alpha',
    parentMoveId: rgpFrame.id, qcGrade: 'A', reason: 'Full return received',
    notes: 'Verified zero damage', createdAt: isoDaysAgo(1)
  });

  // Outward final dispatch
  await pushMove({
    type: 'OUTWARD', itemId: 'itm_cable', qty: 14, fromLocId: 'loc_hq', partyId: 'pty_metro',
    vehicleNo: 'DL-03-BT-6412', driverName: 'Ajay', challanRef: 'NRGP-0891', weightKg: 72,
    notes: 'Confirmed site delivery', createdAt: isoDaysAgo(1)
  });

  return { locations, parties, items, movements };
}
