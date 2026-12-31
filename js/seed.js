/**
 * Moventra ERP v3 Optional Demo Dataset (1-click loader for testing & onboarding).
 * Seeds realistic Inventory + SHA-256 Ledger + PO/SO + GST Invoices + Payments + Expenses + BOM + Work Order!
 */

import { computeInventoryState, buildChainedMovement } from './ledger.js';
import { computeInvoiceTotals } from './erp.js';

function isoDaysAgo(days) {
  return new Date(Date.now() - days * 86400000).toISOString();
}

function dateOffset(days) {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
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
    { id: 'pty_alpha', name: 'Alpha Events Crew', type: 'Returnable Partner', phone: '97170-88332', taxId: '06AABCA1109D1Z4', address: 'Gurugram Sector 18' }
  ];

  const items = [
    { id: 'itm_jack', sku: 'SKU-HJ-108', name: 'Heavy Hydraulic Jack (5T)', category: 'Equipment', uom: 'Pcs', trackingMode: 'SERIAL', unitCost: 4200, reorderPoint: 8, notes: 'Annual seal calibration required' },
    { id: 'itm_crate', sku: 'SKU-CP-224', name: 'Reusable Steel Crate (120L)', category: 'Packaging', uom: 'Units', trackingMode: 'BATCH', unitCost: 950, reorderPoint: 100, notes: 'Returnable transit crate' },
    { id: 'itm_drill', sku: 'SKU-EL-409', name: 'Industrial Power Drill Kit', category: 'Tools', uom: 'Sets', trackingMode: 'SERIAL', unitCost: 6800, reorderPoint: 6, notes: 'Includes 2 batteries & case' },
    { id: 'itm_cable', sku: 'SKU-CB-710', name: 'Copper Cable Roll (90m)', category: 'Raw Material', uom: 'Rolls', trackingMode: 'BULK', unitCost: 3150, reorderPoint: 25, notes: 'Flame-retardant grade' },
    { id: 'itm_frame', sku: 'SKU-SC-301', name: 'Aluminum Scaffolding Frame', category: 'Assets', uom: 'Sets', trackingMode: 'SERIAL', unitCost: 5400, reorderPoint: 5, notes: 'Foldable 6ft unit' },
    { id: 'itm_kit', sku: 'SKU-KT-900', name: 'Pro Site Maintenance Kit', category: 'Finished Kit', uom: 'Kits', trackingMode: 'SERIAL', unitCost: 12500, reorderPoint: 3, notes: 'Assembled via BOM recipe' }
  ];

  const movements = [];
  const pushMove = async (inp) => {
    const state = computeInventoryState(items, locations, movements);
    const entry = await buildChainedMovement(inp, movements, state, 'owner', 'Demo Setup');
    movements.push(entry);
    return entry;
  };

  await pushMove({ type: 'INWARD', itemId: 'itm_jack', qty: 23, toLocId: 'loc_hq', partyId: 'pty_bharat', vehicleNo: 'HR-55-T-1904', driverName: 'Dinesh Yadav', challanRef: 'GRN-2091', weightKg: 280, notes: 'Fresh batch received & counted', createdAt: isoDaysAgo(10) });
  await pushMove({ type: 'INWARD', itemId: 'itm_crate', qty: 300, toLocId: 'loc_hq', partyId: 'pty_bharat', vehicleNo: 'DL-01-LG-7712', driverName: 'Mahesh Pal', challanRef: 'GRN-2094', weightKg: 1450, notes: 'Stackable yard batch B-88', createdAt: isoDaysAgo(9) });
  await pushMove({ type: 'INWARD', itemId: 'itm_drill', qty: 16, toLocId: 'loc_hq', partyId: 'pty_bharat', challanRef: 'GRN-2099', weightKg: 96, notes: 'Warranty stickers attached', createdAt: isoDaysAgo(8) });
  await pushMove({ type: 'INWARD', itemId: 'itm_cable', qty: 80, toLocId: 'loc_hq', partyId: 'pty_bharat', weightKg: 410, challanRef: 'GRN-2102', notes: 'Warehouse Rack C1', createdAt: isoDaysAgo(6) });
  await pushMove({ type: 'INWARD', itemId: 'itm_frame', qty: 18, toLocId: 'loc_hq', partyId: 'pty_bharat', weightKg: 210, challanRef: 'GRN-2105', notes: 'Ready for site issue', createdAt: isoDaysAgo(6) });
  await pushMove({ type: 'TRANSFER', itemId: 'itm_jack', qty: 4, fromLocId: 'loc_hq', toLocId: 'loc_van2', vehicleNo: 'DL-04-CV-2201', driverName: 'M. Singh', challanRef: 'TRF-0102', notes: 'Loaded in Service Van #02', createdAt: isoDaysAgo(5) });
  await pushMove({ type: 'TRANSFER', itemId: 'itm_cable', qty: 18, fromLocId: 'loc_hq', toLocId: 'loc_noida', vehicleNo: 'UP-16-BT-8830', driverName: 'K. Lal', challanRef: 'TRF-0105', notes: 'Branch replenishment', createdAt: isoDaysAgo(4) });

  const rgpDrill = await pushMove({ type: 'RGP_OUT', itemId: 'itm_drill', qty: 9, fromLocId: 'loc_hq', partyId: 'pty_metro', vehicleNo: 'DL-09-AT-3310', driverName: 'Raju Kumar', challanRef: 'RGP-SITE-B', dueDate: dateOffset(-3), notes: 'Issued for Dwarka Site B installation', createdAt: isoDaysAgo(7) });
  await pushMove({ type: 'RETURN_IN', itemId: 'itm_drill', qty: 2, toLocId: 'loc_hq', partyId: 'pty_metro', parentMoveId: rgpDrill.id, qcGrade: 'A', reason: 'Early partial return', notes: 'Both kits inspected & restocked', createdAt: isoDaysAgo(4) });

  const rgpCrate = await pushMove({ type: 'RGP_OUT', itemId: 'itm_crate', qty: 85, fromLocId: 'loc_hq', partyId: 'pty_metro', vehicleNo: 'DL-01-GC-4821', driverName: 'Harish', challanRef: 'CRATE-PASS-85', dueDate: dateOffset(2), notes: 'Transit crates must come back', createdAt: isoDaysAgo(3) });
  await pushMove({ type: 'RETURN_IN', itemId: 'itm_crate', qty: 20, toLocId: 'loc_hq', partyId: 'pty_metro', parentMoveId: rgpCrate.id, qcGrade: 'A', reason: 'Partial batch returned', notes: 'All 20 in clean condition', createdAt: isoDaysAgo(1) });

  const rgpJack = await pushMove({ type: 'RGP_OUT', itemId: 'itm_jack', qty: 6, fromLocId: 'loc_hq', partyId: 'pty_apex', vehicleNo: 'UP-16-AT-5009', driverName: 'Suresh', challanRef: 'CAL-RGP-412', dueDate: dateOffset(5), notes: 'Annual pressure calibration', createdAt: isoDaysAgo(2) });
  await pushMove({ type: 'RETURN_IN', itemId: 'itm_jack', qty: 1, toLocId: 'loc_hq', partyId: 'pty_apex', parentMoveId: rgpJack.id, qcGrade: 'B', reason: 'Seal leak spotted', notes: 'Held in Quarantine bin pending repair', createdAt: isoDaysAgo(1) });

  await pushMove({ type: 'OUTWARD', itemId: 'itm_cable', qty: 14, fromLocId: 'loc_hq', partyId: 'pty_metro', vehicleNo: 'DL-03-BT-6412', driverName: 'Ajay', challanRef: 'NRGP-0891', weightKg: 72, notes: 'Confirmed site delivery', createdAt: isoDaysAgo(1) });

  // Demo Production BOM + 1 completed batch (2 Pro Site Maintenance Kits)
  const boms = [
    {
      id: 'bom_site_kit',
      name: 'Pro Site Maintenance Kit Assembly',
      finishedItemId: 'itm_kit',
      overheadCost: 450,
      components: [
        { itemId: 'itm_jack', qtyPerUnit: 1 },
        { itemId: 'itm_cable', qtyPerUnit: 2 },
        { itemId: 'itm_crate', qtyPerUnit: 1 }
      ],
      createdAt: isoDaysAgo(5)
    }
  ];

  // Run the demo kit build cleanly via ledger
  await pushMove({ type: 'OUTWARD', itemId: 'itm_jack', qty: 2, fromLocId: 'loc_hq', challanRef: 'WO-2026-0001', reason: 'Consumed for Production WO-2026-0001', createdAt: isoDaysAgo(2) });
  await pushMove({ type: 'OUTWARD', itemId: 'itm_cable', qty: 4, fromLocId: 'loc_hq', challanRef: 'WO-2026-0001', reason: 'Consumed for Production WO-2026-0001', createdAt: isoDaysAgo(2) });
  await pushMove({ type: 'OUTWARD', itemId: 'itm_crate', qty: 2, fromLocId: 'loc_hq', challanRef: 'WO-2026-0001', reason: 'Consumed for Production WO-2026-0001', createdAt: isoDaysAgo(2) });
  await pushMove({ type: 'INWARD', itemId: 'itm_kit', qty: 2, toLocId: 'loc_hq', challanRef: 'WO-2026-0001', reason: 'Produced via Work Order WO-2026-0001', createdAt: isoDaysAgo(2) });

  const workOrders = [
    {
      id: 'wo_demo_1',
      docNo: 'WO-2026-0001',
      bomId: 'bom_site_kit',
      bomName: 'Pro Site Maintenance Kit Assembly',
      finishedItemId: 'itm_kit',
      locationId: 'loc_hq',
      qtyBuilt: 2,
      status: 'COMPLETED',
      overheadTotal: 900,
      createdAt: isoDaysAgo(2)
    }
  ];

  // ERP Orders (PO + SO)
  const orders = [
    {
      id: 'ord_po_1',
      docNo: 'PO-2026-0001',
      kind: 'PO',
      partyId: 'pty_bharat',
      locationId: 'loc_hq',
      date: dateOffset(-6),
      dueDate: dateOffset(3),
      status: 'OPEN',
      lines: [
        { itemId: 'itm_drill', qty: 10, fulfilledQty: 0, unitPrice: 6800 },
        { itemId: 'itm_cable', qty: 20, fulfilledQty: 0, unitPrice: 3150 }
      ],
      notes: 'Urgent restock for NCR projects',
      createdAt: isoDaysAgo(6)
    },
    {
      id: 'ord_so_1',
      docNo: 'SO-2026-0001',
      kind: 'SO',
      partyId: 'pty_metro',
      locationId: 'loc_hq',
      date: dateOffset(-2),
      dueDate: dateOffset(4),
      status: 'OPEN',
      lines: [
        { itemId: 'itm_kit', qty: 2, fulfilledQty: 0, unitPrice: 16500 },
        { itemId: 'itm_frame', qty: 4, fulfilledQty: 0, unitPrice: 7200 }
      ],
      notes: 'Deliver with signed gate pass',
      createdAt: isoDaysAgo(2)
    }
  ];

  // ERP Tax Invoices & Vendor Bill
  const inv1Lines = [
    { itemId: 'itm_cable', label: 'Copper Cable Roll (90m)', qty: 14, unitPrice: 4100 },
    { itemId: 'itm_frame', label: 'Aluminum Scaffolding Frame', qty: 6, unitPrice: 7000 }
  ];
  const inv1Tot = computeInvoiceTotals(inv1Lines, 'CGST_SGST', 18, 2000);

  const inv2Lines = [
    { itemId: 'itm_kit', label: 'Pro Site Maintenance Kit', qty: 3, unitPrice: 16500 }
  ];
  const inv2Tot = computeInvoiceTotals(inv2Lines, 'IGST', 18, 0);

  const bill1Lines = [
    { itemId: 'itm_cable', label: 'Copper Cable Roll (90m)', qty: 20, unitPrice: 3150 }
  ];
  const bill1Tot = computeInvoiceTotals(bill1Lines, 'CGST_SGST', 18, 0);

  const invoices = [
    {
      id: 'inv_demo_1',
      docNo: 'INV-2026-0001',
      kind: 'SALES_INV',
      orderId: '',
      partyId: 'pty_metro',
      date: dateOffset(-12),
      dueDate: dateOffset(-2), // Overdue
      lines: inv1Lines,
      ...inv1Tot,
      notes: 'Net 10 days payment terms',
      createdAt: isoDaysAgo(12)
    },
    {
      id: 'inv_demo_2',
      docNo: 'INV-2026-0002',
      kind: 'SALES_INV',
      orderId: '',
      partyId: 'pty_alpha',
      date: dateOffset(-4),
      dueDate: dateOffset(11),
      lines: inv2Lines,
      ...inv2Tot,
      notes: 'UPI / NEFT accepted',
      createdAt: isoDaysAgo(4)
    },
    {
      id: 'bill_demo_1',
      docNo: 'BILL-2026-0001',
      kind: 'PURCHASE_BILL',
      orderId: '',
      partyId: 'pty_bharat',
      date: dateOffset(-8),
      dueDate: dateOffset(7),
      lines: bill1Lines,
      ...bill1Tot,
      notes: 'Supplier batch B-202',
      createdAt: isoDaysAgo(8)
    }
  ];

  // Payments (Partial receipt + full receipt + partial vendor payout)
  const payments = [
    { id: 'pay_demo_1', invoiceId: 'inv_demo_1', partyId: 'pty_metro', kind: 'RECEIPT', amount: 65000, mode: 'Bank Transfer', date: dateOffset(-5), ref: 'UTR-99401283', createdAt: isoDaysAgo(5) },
    { id: 'pay_demo_2', invoiceId: 'inv_demo_2', partyId: 'pty_alpha', kind: 'RECEIPT', amount: inv2Tot.grandTotal, mode: 'UPI', date: dateOffset(-2), ref: 'UPI-55210944', createdAt: isoDaysAgo(2) },
    { id: 'pay_demo_3', invoiceId: 'bill_demo_1', partyId: 'pty_bharat', kind: 'PAYOUT', amount: 40000, mode: 'Bank Transfer', date: dateOffset(-3), ref: 'NEFT-88012312', createdAt: isoDaysAgo(3) }
  ];

  // Operating Expenses
  const expenses = [
    { id: 'exp_demo_1', title: 'Main Godown Monthly Rent', category: 'Warehouse Rent', amount: 28000, mode: 'Bank Transfer', date: dateOffset(-15), partyId: '', notes: 'December lease', createdAt: isoDaysAgo(15) },
    { id: 'exp_demo_2', title: 'NCR Local Freight & Tempo', category: 'Transport / Freight', amount: 6400, mode: 'UPI', date: dateOffset(-4), partyId: '', notes: '3 dispatches', createdAt: isoDaysAgo(4) },
    { id: 'exp_demo_3', title: 'Packing Tape & Shrink Wrap', category: 'Packaging Supplies', amount: 3250, mode: 'Cash', date: dateOffset(-2), partyId: '', notes: 'Store consumables', createdAt: isoDaysAgo(2) }
  ];

  return { locations, parties, items, movements, orders, invoices, payments, expenses, boms, workOrders };
}
