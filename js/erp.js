/**
 * Moventra ERP Business Engine (Pure Logic — Zero DOM, Zero APIs)
 * Handles:
 * - Purchase Orders (PO) & Sales Orders (SO) fulfillment progress
 * - GST / Tax Invoice calculation (CGST+SGST, IGST, Flat Tax, None)
 * - Payments reconciliation, Overdue detection & Party Khata (AR/AP)
 * - Operating Expenses & Net Profit & Loss (P&L)
 * - Bill of Materials (BOM) raw material availability check
 * - Formula-safe CSV exports for Invoices & Expenses
 */

import { csvCell, getAvailableAt } from './ledger.js';

export const EXPENSE_CATEGORIES = [
  'Transport / Freight',
  'Warehouse Rent',
  'Staff Salary / Labor',
  'Electricity & Utilities',
  'Packaging Supplies',
  'Repairs & Maintenance',
  'Marketing / Misc'
];

export const PAYMENT_MODES = ['UPI', 'Bank Transfer', 'Cash', 'Cheque', 'Card'];

export function round2(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

export function generateDocNo(prefix, existingList) {
  const year = new Date().getFullYear();
  let maxSeq = 0;
  for (const row of existingList || []) {
    const num = String(row.docNo || row.number || '');
    const m = num.match(/(\d+)$/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}-${year}-${String(maxSeq + 1).padStart(4, '0')}`;
}

/**
 * Computes order fulfillment status across all line items.
 */
export function computeOrderProgress(order) {
  const lines = Array.isArray(order && order.lines) ? order.lines : [];
  let totalOrdered = 0;
  let totalDone = 0;
  let totalAmount = 0;

  for (const ln of lines) {
    const q = Math.max(0, Number(ln.qty) || 0);
    const done = Math.min(q, Math.max(0, Number(ln.fulfilledQty) || 0));
    const rate = Math.max(0, Number(ln.unitPrice) || 0);
    totalOrdered += q;
    totalDone += done;
    totalAmount += q * rate;
  }

  let status = order && order.status === 'CANCELLED' ? 'CANCELLED' : 'OPEN';
  if (status !== 'CANCELLED') {
    if (totalOrdered > 0 && totalDone >= totalOrdered) status = 'FULFILLED';
    else if (totalDone > 0) status = 'PARTIAL';
    else status = 'OPEN';
  }

  const pct = totalOrdered > 0 ? Math.min(100, Math.round((totalDone / totalOrdered) * 100)) : 0;
  return { totalOrdered, totalDone, remaining: Math.max(0, totalOrdered - totalDone), totalAmount: round2(totalAmount), pct, status };
}

/**
 * Computes invoice / vendor bill tax breakdown accurately.
 * taxMode: 'CGST_SGST' | 'IGST' | 'FLAT' | 'NONE'
 */
export function computeInvoiceTotals(lines, taxMode = 'CGST_SGST', taxRatePct = 18, discountAmt = 0) {
  const safeLines = Array.isArray(lines) ? lines : [];
  let subtotal = 0;
  for (const ln of safeLines) {
    const q = Math.max(0, Number(ln.qty) || 0);
    const r = Math.max(0, Number(ln.unitPrice) || 0);
    subtotal += q * r;
  }
  subtotal = round2(subtotal);
  const discount = round2(Math.min(subtotal, Math.max(0, Number(discountAmt) || 0)));
  const taxable = round2(Math.max(0, subtotal - discount));
  const rate = taxMode === 'NONE' ? 0 : Math.min(100, Math.max(0, Number(taxRatePct) || 0));
  const totalTax = round2((taxable * rate) / 100);

  let cgst = 0;
  let sgst = 0;
  let igst = 0;
  let flatTax = 0;
  if (taxMode === 'CGST_SGST') {
    cgst = round2(totalTax / 2);
    sgst = round2(totalTax - cgst);
  } else if (taxMode === 'IGST') {
    igst = totalTax;
  } else if (taxMode === 'FLAT') {
    flatTax = totalTax;
  }

  const grandTotal = round2(taxable + totalTax);
  return { subtotal, discount, taxable, taxMode, taxRatePct: rate, cgst, sgst, igst, flatTax, totalTax, grandTotal };
}

export function validatePaymentAmount(invoice, paidSoFar, amount) {
  const amt = round2(amount);
  if (!Number.isFinite(amt) || amt <= 0) {
    throw new Error('Payment amount must be greater than zero.');
  }
  const balance = round2(Math.max(0, Number(invoice.grandTotal || 0) - Number(paidSoFar || 0)));
  if (amt > balance + 0.01) {
    throw new Error(`Payment (${amt}) exceeds remaining invoice balance (${balance}).`);
  }
  return amt;
}

/**
 * Full ERP financial reconciliation:
 * - Invoice paid/balance/status
 * - AR (Receivables from Customers) & AP (Payables to Suppliers)
 * - Operating Expenses & Net Profit
 * - Per-Party Khata balances
 * - 6-month Revenue vs Expense trend buckets
 */
export function computeFinancialState(invoices = [], payments = [], expenses = [], parties = []) {
  const paidByInvoice = new Map();
  for (const pay of payments) {
    if (!pay.invoiceId) continue;
    paidByInvoice.set(pay.invoiceId, round2((paidByInvoice.get(pay.invoiceId) || 0) + (Number(pay.amount) || 0)));
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  let totalSalesInvoiced = 0;
  let totalSalesCollected = 0;
  let totalReceivable = 0;
  let totalBillsInvoiced = 0;
  let totalBillsPaid = 0;
  let totalPayable = 0;
  let overdueReceivableCount = 0;
  let overduePayableCount = 0;

  const khataMap = new Map();
  const ensureKhata = (partyId) => {
    if (!partyId) return null;
    if (!khataMap.has(partyId)) {
      khataMap.set(partyId, {
        partyId,
        billedToCustomer: 0,
        receivedFromCustomer: 0,
        billedByVendor: 0,
        paidToVendor: 0,
        netReceivable: 0,
        netPayable: 0
      });
    }
    return khataMap.get(partyId);
  };
  for (const p of parties) ensureKhata(p.id);

  const enrichedInvoices = invoices.map((inv) => {
    const grand = round2(inv.grandTotal || 0);
    const paid = round2(paidByInvoice.get(inv.id) || 0);
    const balance = round2(Math.max(0, grand - paid));
    let status = 'UNPAID';
    let daysDelta = null;
    if (balance <= 0.01) {
      status = 'PAID';
    } else if (inv.dueDate) {
      const due = new Date(inv.dueDate + 'T00:00:00');
      daysDelta = Math.round((due - today) / 86400000);
      if (daysDelta < 0) status = 'OVERDUE';
      else if (paid > 0) status = 'PARTIAL';
    } else if (paid > 0) {
      status = 'PARTIAL';
    }

    const k = ensureKhata(inv.partyId);
    if (inv.kind === 'SALES_INV') {
      totalSalesInvoiced = round2(totalSalesInvoiced + grand);
      totalSalesCollected = round2(totalSalesCollected + paid);
      totalReceivable = round2(totalReceivable + balance);
      if (status === 'OVERDUE') overdueReceivableCount++;
      if (k) {
        k.billedToCustomer = round2(k.billedToCustomer + grand);
        k.receivedFromCustomer = round2(k.receivedFromCustomer + paid);
        k.netReceivable = round2(k.billedToCustomer - k.receivedFromCustomer);
      }
    } else {
      totalBillsInvoiced = round2(totalBillsInvoiced + grand);
      totalBillsPaid = round2(totalBillsPaid + paid);
      totalPayable = round2(totalPayable + balance);
      if (status === 'OVERDUE') overduePayableCount++;
      if (k) {
        k.billedByVendor = round2(k.billedByVendor + grand);
        k.paidToVendor = round2(k.paidToVendor + paid);
        k.netPayable = round2(k.billedByVendor - k.paidToVendor);
      }
    }

    return { ...inv, paid, balance, status, daysDelta };
  });

  // Track unlinked payments in Khata too if any exist
  const totalExpenses = round2(expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0));
  const netProfitAccrual = round2(totalSalesInvoiced - totalBillsInvoiced - totalExpenses);
  const netCashflow = round2(totalSalesCollected - totalBillsPaid - totalExpenses);

  // Expense breakdown by category
  const expenseByCategory = new Map();
  for (const e of expenses) {
    const cat = e.category || 'Misc';
    expenseByCategory.set(cat, round2((expenseByCategory.get(cat) || 0) + (Number(e.amount) || 0)));
  }

  // Monthly Revenue vs Outflow (6 months)
  const months = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleDateString('en-IN', { month: 'short' });
    months.push({ key, label, revenue: 0, outflow: 0 });
  }
  const monthMap = new Map(months.map((m) => [m.key, m]));
  for (const inv of enrichedInvoices) {
    const key = String(inv.date || inv.createdAt || '').slice(0, 7);
    const bucket = monthMap.get(key);
    if (!bucket) continue;
    if (inv.kind === 'SALES_INV') bucket.revenue = round2(bucket.revenue + (Number(inv.grandTotal) || 0));
    else bucket.outflow = round2(bucket.outflow + (Number(inv.grandTotal) || 0));
  }
  for (const ex of expenses) {
    const key = String(ex.date || ex.createdAt || '').slice(0, 7);
    const bucket = monthMap.get(key);
    if (bucket) bucket.outflow = round2(bucket.outflow + (Number(ex.amount) || 0));
  }

  return {
    invoices: enrichedInvoices,
    totalSalesInvoiced,
    totalSalesCollected,
    totalReceivable,
    totalBillsInvoiced,
    totalBillsPaid,
    totalPayable,
    overdueReceivableCount,
    overduePayableCount,
    totalExpenses,
    netProfitAccrual,
    netCashflow,
    khataList: [...khataMap.values()].filter((k) => k.billedToCustomer > 0 || k.billedByVendor > 0),
    expenseByCategory,
    monthlyTrend: months
  };
}

/**
 * Checks if a BOM production batch has enough raw material at the chosen location.
 */
export function checkBomAvailability(bom, buildQty, computedInventory, sourceLocId) {
  const qty = Math.max(0, Number(buildQty) || 0);
  const components = Array.isArray(bom && bom.components) ? bom.components : [];
  const requirements = components.map((comp) => {
    const needed = round2((Number(comp.qtyPerUnit) || 0) * qty);
    const available = sourceLocId ? getAvailableAt(computedInventory.byItemLoc, comp.itemId, sourceLocId) : 0;
    return {
      itemId: comp.itemId,
      qtyPerUnit: Number(comp.qtyPerUnit) || 0,
      needed,
      available,
      shortage: round2(Math.max(0, needed - available)),
      ok: available >= needed && needed > 0
    };
  });
  const canBuild = qty > 0 && requirements.length > 0 && requirements.every((r) => r.ok);
  return { buildQty: qty, requirements, canBuild };
}

export function buildInvoicesCsv(invoices, partyMap) {
  const headers = ['Doc No', 'Type', 'Date', 'Due Date', 'Party', 'Subtotal', 'Discount', 'Tax Mode', 'Tax Rate %', 'Tax Amt', 'Grand Total', 'Paid', 'Balance', 'Status'];
  const rows = [headers.map(csvCell).join(',')];
  for (const inv of invoices) {
    const p = partyMap.get(inv.partyId);
    rows.push([
      inv.docNo, inv.kind, inv.date, inv.dueDate || '', p ? p.name : '',
      inv.subtotal, inv.discount, inv.taxMode, inv.taxRatePct, inv.totalTax,
      inv.grandTotal, inv.paid, inv.balance, inv.status
    ].map(csvCell).join(','));
  }
  return rows.join('\r\n');
}

export function buildExpensesCsv(expenses, partyMap) {
  const headers = ['Date', 'Category', 'Title', 'Amount', 'Payment Mode', 'Vendor / Party', 'Ref', 'Notes'];
  const rows = [headers.map(csvCell).join(',')];
  for (const e of expenses) {
    const p = partyMap.get(e.partyId);
    rows.push([
      e.date, e.category, e.title, e.amount, e.mode, p ? p.name : '', e.ref || '', e.notes || ''
    ].map(csvCell).join(','));
  }
  return rows.join('\r\n');
}
