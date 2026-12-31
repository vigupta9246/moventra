/**
 * Moventra ERP v3 Views Module
 * 4 fully connected, strict-CSP, zero-innerHTML ERP workspaces:
 *  - Orders (Purchase Orders PO & Sales Orders SO -> 1-click Receive/Dispatch & Invoice!)
 *  - Billing & Invoices (GST CGST/SGST/IGST/Flat Tax, Printable PDF, Payment Recording)
 *  - Accounts & Khata (P&L Snapshot, 6-Mo Cashflow Chart, AR/AP Party Khata, Payments, Expenses)
 *  - Manufacturing & BOM (Assembly Recipes, Live Raw-Material Check, 1-Click Production Run)
 */

import {
  EXPENSE_CATEGORIES,
  PAYMENT_MODES,
  round2,
  generateDocNo,
  computeOrderProgress,
  computeInvoiceTotals,
  validatePaymentAmount,
  checkBomAvailability,
  buildInvoicesCsv,
  buildExpensesCsv
} from './erp.js';
import { putRecord, deleteRecord, appendAudit } from './db.js';
import { canPerform, buildChainedMovement } from './ledger.js';
import { randomHex } from './crypto.js';
import { icon } from './icons.js';
import {
  el,
  clear,
  formatMoney,
  formatDateShort,
  showToast,
  buildFinanceChart,
  triggerDownload
} from './ui.js';

function invStatusBadge(status) {
  if (status === 'PAID') return 'badge badge-success';
  if (status === 'OVERDUE') return 'badge badge-danger';
  if (status === 'PARTIAL') return 'badge badge-warning';
  return 'badge badge-muted';
}

function orderStatusBadge(status) {
  if (status === 'FULFILLED') return 'badge badge-success';
  if (status === 'PARTIAL') return 'badge badge-info';
  if (status === 'CANCELLED') return 'badge badge-danger';
  return 'badge badge-warning';
}

/* ==================== PRINTABLE TAX / GST INVOICE ==================== */
export function printInvoiceDoc(inv, ctx) {
  const { state, itemMap, partyMap } = ctx;
  const party = partyMap.get(inv.partyId);
  const printArea = document.getElementById('printArea');
  clear(printArea);

  const isSales = inv.kind === 'SALES_INV';
  const cur = state.settings.currency;
  const docTitle = isSales ? 'TAX INVOICE' : 'PURCHASE / VENDOR BILL';

  const taxRows = [];
  if (inv.taxMode === 'CGST_SGST') {
    taxRows.push(el('div', { class: 'pass-kv' }, [el('span', { text: `CGST (${inv.taxRatePct / 2}%)` }), el('span', { class: 'mono', text: formatMoney(inv.cgst, cur) })]));
    taxRows.push(el('div', { class: 'pass-kv' }, [el('span', { text: `SGST (${inv.taxRatePct / 2}%)` }), el('span', { class: 'mono', text: formatMoney(inv.sgst, cur) })]));
  } else if (inv.taxMode === 'IGST') {
    taxRows.push(el('div', { class: 'pass-kv' }, [el('span', { text: `IGST (${inv.taxRatePct}%)` }), el('span', { class: 'mono', text: formatMoney(inv.igst, cur) })]));
  } else if (inv.taxMode === 'FLAT') {
    taxRows.push(el('div', { class: 'pass-kv' }, [el('span', { text: `Tax (${inv.taxRatePct}%)` }), el('span', { class: 'mono', text: formatMoney(inv.flatTax, cur) })]));
  }

  const card = el('div', { class: 'print-card' }, [
    el('div', { class: 'row between print-pass-head' }, [
      el('div', {}, [
        el('div', { class: 'print-pass-title', text: `${state.settings.businessName} — ${docTitle}` }),
        el('div', { class: 'print-pass-sub', text: `${inv.docNo} • Date: ${formatDateShort(inv.date)}${inv.dueDate ? ` • Due: ${formatDateShort(inv.dueDate)}` : ''}` })
      ]),
      el('div', { class: 'print-pass-date', text: inv.status })
    ]),
    party ? el('div', { class: 'mb-2 text-sm' }, [
      el('div', { class: 'fw-bold', text: `${isSales ? 'Bill To' : 'Vendor'}: ${party.name}` }),
      party.taxId ? el('div', { class: 'mono text-xs', text: `Tax/GST ID: ${party.taxId}` }) : null,
      party.address ? el('div', { class: 'text-xs muted', text: party.address }) : null,
      party.phone ? el('div', { class: 'text-xs mono', text: `Phone: ${party.phone}` }) : null
    ]) : null,
    el('table', { class: 'mb-3' }, [
      el('thead', {}, [el('tr', {}, [
        el('th', { text: 'Item / Description' }),
        el('th', { text: 'Qty' }),
        el('th', { text: 'Rate' }),
        el('th', { text: 'Amount' })
      ])]),
      el('tbody', {}, (inv.lines || []).map((ln) => {
        const it = itemMap.get(ln.itemId);
        return el('tr', {}, [
          el('td', { text: ln.label || (it ? `${it.name} (${it.sku})` : ln.itemId) }),
          el('td', { class: 'mono', text: `${ln.qty} ${it ? it.uom : ''}` }),
          el('td', { class: 'mono', text: formatMoney(ln.unitPrice, cur) }),
          el('td', { class: 'mono fw-bold', text: formatMoney((Number(ln.qty) || 0) * (Number(ln.unitPrice) || 0), cur) })
        ]);
      }))
    ]),
    el('div', { class: 'print-totals' }, [
      el('div', { class: 'pass-kv' }, [el('span', { text: 'Subtotal' }), el('span', { class: 'mono', text: formatMoney(inv.subtotal, cur) })]),
      inv.discount > 0 ? el('div', { class: 'pass-kv' }, [el('span', { text: 'Discount' }), el('span', { class: 'mono', text: `- ${formatMoney(inv.discount, cur)}` })]) : null,
      ...taxRows,
      el('div', { class: 'pass-kv fw-extrabold text-base mt-1' }, [el('span', { text: 'Grand Total' }), el('span', { class: 'mono', text: formatMoney(inv.grandTotal, cur) })]),
      el('div', { class: 'pass-kv text-xs' }, [el('span', { text: 'Paid' }), el('span', { class: 'mono', text: formatMoney(inv.paid, cur) })]),
      el('div', { class: 'pass-kv text-xs fw-bold' }, [el('span', { text: 'Balance Due' }), el('span', { class: 'mono', text: formatMoney(inv.balance, cur) })])
    ]),
    inv.notes ? el('div', { class: 'text-xs mt-2', text: `Notes: ${inv.notes}` }) : null,
    el('div', { class: 'print-pass-footer' }, [
      el('span', { text: 'Generated locally by Moventra ERP (₹0 Offline Edition)' }),
      el('span', { text: 'Authorized Signatory: ___________________' })
    ])
  ]);
  printArea.appendChild(card);
  window.print();
}

/* ==================== SHARED ERP MODALS ==================== */
export function openOrderFormModal(kind, ctx) {
  const { state, openModal, closeModal, refreshAndRender } = ctx;
  if (!canPerform(state.settings.activeRole, 'canManageMaster')) {
    showToast('Switch role to Owner or Storekeeper to create orders.', 'warning');
    return;
  }
  if (state.items.length === 0) {
    showToast('Add at least 1 item first before creating an order.', 'warning');
    return;
  }
  const isPo = kind === 'PO';
  const fParty = el('select', { class: 'select', required: true }, [
    el('option', { value: '', text: isPo ? '-- Select Supplier --' : '-- Select Customer --' }),
    ...state.parties.map((p) => el('option', { value: p.id, text: `${p.name} (${p.type})` }))
  ]);
  const fLoc = el('select', { class: 'select', required: true },
    state.locations.map((l) => el('option', { value: l.id, text: l.name }))
  );
  const fDue = el('input', { class: 'input mono', type: 'date', value: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10) });
  const fNotes = el('input', { class: 'input', maxlength: 240, placeholder: 'Delivery instructions, terms...' });

  // Dynamic line rows
  const lines = [{ itemId: state.items[0].id, qty: 1, unitPrice: Number(state.items[0].unitCost) || 0 }];
  const linesBox = el('div', { class: 'grid gap-xs span-2' });

  const renderLines = () => {
    clear(linesBox);
    lines.forEach((ln, idx) => {
      const sel = el('select', {
        class: 'select',
        onChange: (e) => {
          ln.itemId = e.target.value;
          const it = state.items.find((x) => x.id === ln.itemId);
          if (it) ln.unitPrice = isPo ? Number(it.unitCost) || 0 : round2((Number(it.unitCost) || 0) * 1.25);
          renderLines();
        }
      }, state.items.map((it) => el('option', { value: it.id, selected: it.id === ln.itemId, text: `${it.name} (${it.sku})` })));
      const qIn = el('input', {
        class: 'input mono', type: 'number', min: 1, step: 'any', value: ln.qty, placeholder: 'Qty',
        onInput: (e) => { ln.qty = Math.max(1, Number(e.target.value) || 1); }
      });
      const rIn = el('input', {
        class: 'input mono', type: 'number', min: 0, step: '0.01', value: ln.unitPrice, placeholder: 'Unit Price',
        onInput: (e) => { ln.unitPrice = Math.max(0, Number(e.target.value) || 0); }
      });
      linesBox.appendChild(el('div', { class: 'line-row' }, [
        sel, qIn, rIn,
        el('button', {
          type: 'button', class: 'btn btn-sm btn-danger', 'aria-label': 'Remove line',
          disabled: lines.length === 1,
          onClick: () => { lines.splice(idx, 1); renderLines(); }
        }, [icon('trash', 13)])
      ]));
    });
  };
  renderLines();

  const form = el('form', {
    class: 'form-grid',
    onSubmit: async (e) => {
      e.preventDefault();
      if (!fParty.value) {
        showToast('Select a supplier/customer party.', 'warning');
        return;
      }
      const order = {
        id: `ord_${Date.now()}_${randomHex(3)}`,
        docNo: generateDocNo(isPo ? 'PO' : 'SO', state.orders.filter((o) => o.kind === kind)),
        kind,
        partyId: fParty.value,
        locationId: fLoc.value,
        date: new Date().toISOString().slice(0, 10),
        dueDate: fDue.value,
        status: 'OPEN',
        lines: lines.map((ln) => ({ itemId: ln.itemId, qty: Number(ln.qty), fulfilledQty: 0, unitPrice: round2(ln.unitPrice) })),
        notes: fNotes.value.trim(),
        createdAt: new Date().toISOString()
      };
      await putRecord('orders', order);
      await appendAudit(isPo ? 'PO_CREATED' : 'SO_CREATED', `${order.docNo} (${order.lines.length} line item(s))`, state.settings.actorName, state.settings.activeRole);
      closeModal();
      showToast(`${order.docNo} created!`, 'success');
      await refreshAndRender();
    }
  }, [
    el('div', { class: 'field' }, [el('label', { text: isPo ? 'Supplier *' : 'Customer *' }), fParty]),
    el('div', { class: 'field' }, [el('label', { text: isPo ? 'Receive Into Location *' : 'Dispatch From Location *' }), fLoc]),
    el('div', { class: 'field' }, [el('label', { text: isPo ? 'Expected Delivery Date' : 'Dispatch Due Date' }), fDue]),
    el('div', { class: 'field' }, [el('label', { text: 'Notes / Terms' }), fNotes]),
    el('div', { class: 'span-2 row between' }, [
      el('span', { class: 'text-xs fw-bold muted', text: 'ORDER LINE ITEMS (ITEM / QTY / UNIT RATE)' }),
      el('button', {
        type: 'button', class: 'btn btn-sm',
        onClick: () => {
          const it = state.items[0];
          lines.push({ itemId: it.id, qty: 1, unitPrice: Number(it.unitCost) || 0 });
          renderLines();
        }
      }, [icon('plus', 13), 'Add Line'])
    ]),
    linesBox,
    el('div', { class: 'span-2 row row-end' }, [
      el('button', { type: 'button', class: 'btn', text: 'Cancel', onClick: closeModal }),
      el('button', { type: 'submit', class: 'btn btn-primary' }, [icon('check', 14), isPo ? 'Create Purchase Order' : 'Create Sales Order'])
    ])
  ]);

  openModal(isPo ? 'New Purchase Order (PO)' : 'New Sales Order (SO)', 'Order connects directly to GRN/Dispatch & Tax Invoice', form);
}

async function fulfillOrderAll(order, ctx) {
  const { state, refreshAndRender } = ctx;
  const isPo = order.kind === 'PO';
  const moveType = isPo ? 'INWARD' : 'OUTWARD';
  if (!canPerform(state.settings.activeRole, 'movement', moveType)) {
    showToast(`Role "${state.settings.activeRole}" cannot post ${moveType}.`, 'warning');
    return;
  }

  let workingMoves = [...state.movements];
  let tempComp = state.computed;
  const updatedLines = order.lines.map((ln) => ({ ...ln }));
  let processed = 0;

  try {
    for (const ln of updatedLines) {
      const rem = Math.max(0, (Number(ln.qty) || 0) - (Number(ln.fulfilledQty) || 0));
      if (rem <= 0) continue;
      const entry = await buildChainedMovement({
        type: moveType,
        itemId: ln.itemId,
        qty: rem,
        fromLocId: isPo ? '' : order.locationId,
        toLocId: isPo ? order.locationId : '',
        partyId: order.partyId,
        challanRef: order.docNo,
        reason: isPo ? `GRN received against ${order.docNo}` : `Dispatched against ${order.docNo}`,
        notes: `Auto-linked ERP order fulfillment`
      }, workingMoves, tempComp, state.settings.activeRole, state.settings.actorName);

      await putRecord('movements', entry);
      workingMoves.push(entry);
      // Update balance snapshot for next line check
      tempComp = ctx.recompute(workingMoves);
      ln.fulfilledQty = Number(ln.qty);
      processed++;
    }
    if (processed === 0) {
      showToast('Order is already fully fulfilled.', 'info');
      return;
    }
    const updatedOrder = { ...order, lines: updatedLines, status: 'FULFILLED' };
    await putRecord('orders', updatedOrder);
    await appendAudit(isPo ? 'PO_RECEIVED' : 'SO_DISPATCHED', `${order.docNo}: ${processed} line(s) posted to SHA-256 ledger`, state.settings.actorName, state.settings.activeRole);
    showToast(`${order.docNo}: ${processed} item(s) ${isPo ? 'received into stock' : 'dispatched'} & hash-chained!`, 'success');
    await refreshAndRender();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

export function openInvoiceFormModal(kind, ctx, sourceOrder = null) {
  const { state, openModal, closeModal, refreshAndRender, itemMap } = ctx;
  const isSales = kind === 'SALES_INV';
  const fParty = el('select', { class: 'select', required: true }, [
    el('option', { value: '', text: isSales ? '-- Select Customer --' : '-- Select Supplier --' }),
    ...state.parties.map((p) => el('option', { value: p.id, selected: sourceOrder && sourceOrder.partyId === p.id, text: `${p.name} (${p.type})` }))
  ]);
  const fDate = el('input', { class: 'input mono', type: 'date', value: new Date().toISOString().slice(0, 10), required: true });
  const fDue = el('input', { class: 'input mono', type: 'date', value: new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10) });
  const fTaxMode = el('select', { class: 'select' }, [
    el('option', { value: 'CGST_SGST', text: 'GST Split (CGST + SGST)' }),
    el('option', { value: 'IGST', text: 'Interstate GST (IGST)' }),
    el('option', { value: 'FLAT', text: 'Flat Sales Tax / VAT' }),
    el('option', { value: 'NONE', text: 'No Tax (0%)' })
  ]);
  const fTaxRate = el('input', { class: 'input mono', type: 'number', min: 0, max: 100, step: '0.1', value: '18' });
  const fDiscount = el('input', { class: 'input mono', type: 'number', min: 0, step: '0.01', value: '0' });
  const fNotes = el('input', { class: 'input', maxlength: 240, placeholder: 'Payment terms, bank/UPI note...' });

  const lines = sourceOrder
    ? sourceOrder.lines.map((ln) => {
      const it = itemMap.get(ln.itemId);
      return { itemId: ln.itemId, label: it ? `${it.name} (${it.sku})` : ln.itemId, qty: ln.qty, unitPrice: ln.unitPrice };
    })
    : (state.items.length > 0
      ? [{ itemId: state.items[0].id, label: `${state.items[0].name} (${state.items[0].sku})`, qty: 1, unitPrice: round2((Number(state.items[0].unitCost) || 0) * (isSales ? 1.25 : 1)) }]
      : [{ itemId: '', label: 'Service / Product Charge', qty: 1, unitPrice: 1000 }]);

  const totalPreview = el('div', { class: 'banner banner-ok span-2' });
  const linesBox = el('div', { class: 'grid gap-xs span-2' });

  const updatePreview = () => {
    const t = computeInvoiceTotals(lines, fTaxMode.value, Number(fTaxRate.value), Number(fDiscount.value));
    clear(totalPreview);
    totalPreview.appendChild(el('span', { class: 'text-xs', text: `Taxable: ${formatMoney(t.taxable, state.settings.currency)} • Tax: ${formatMoney(t.totalTax, state.settings.currency)}` }));
    totalPreview.appendChild(el('span', { class: 'mono fw-extrabold text-base', text: `Grand Total: ${formatMoney(t.grandTotal, state.settings.currency)}` }));
  };

  const renderLines = () => {
    clear(linesBox);
    lines.forEach((ln, idx) => {
      const labelIn = el('input', {
        class: 'input', value: ln.label, placeholder: 'Item / Description',
        onInput: (e) => { ln.label = e.target.value; }
      });
      const qIn = el('input', {
        class: 'input mono', type: 'number', min: 0.01, step: 'any', value: ln.qty,
        onInput: (e) => { ln.qty = Math.max(0, Number(e.target.value) || 0); updatePreview(); }
      });
      const rIn = el('input', {
        class: 'input mono', type: 'number', min: 0, step: '0.01', value: ln.unitPrice,
        onInput: (e) => { ln.unitPrice = Math.max(0, Number(e.target.value) || 0); updatePreview(); }
      });
      linesBox.appendChild(el('div', { class: 'line-row' }, [
        labelIn, qIn, rIn,
        el('button', {
          type: 'button', class: 'btn btn-sm btn-danger', disabled: lines.length === 1,
          onClick: () => { lines.splice(idx, 1); renderLines(); updatePreview(); }
        }, [icon('trash', 13)])
      ]));
    });
    updatePreview();
  };

  fTaxMode.addEventListener('change', updatePreview);
  fTaxRate.addEventListener('input', updatePreview);
  fDiscount.addEventListener('input', updatePreview);
  renderLines();

  const form = el('form', {
    class: 'form-grid',
    onSubmit: async (e) => {
      e.preventDefault();
      if (!fParty.value) {
        showToast('Please select a party.', 'warning');
        return;
      }
      const totals = computeInvoiceTotals(lines, fTaxMode.value, Number(fTaxRate.value), Number(fDiscount.value));
      const inv = {
        id: `inv_${Date.now()}_${randomHex(3)}`,
        docNo: generateDocNo(isSales ? 'INV' : 'BILL', state.invoices.filter((i) => i.kind === kind)),
        kind,
        orderId: sourceOrder ? sourceOrder.id : '',
        partyId: fParty.value,
        date: fDate.value,
        dueDate: fDue.value,
        lines: lines.map((ln) => ({ itemId: ln.itemId || '', label: ln.label.trim() || 'Item', qty: Number(ln.qty) || 1, unitPrice: round2(ln.unitPrice) })),
        ...totals,
        notes: fNotes.value.trim(),
        createdAt: new Date().toISOString()
      };
      await putRecord('invoices', inv);
      await appendAudit(isSales ? 'INVOICE_CREATED' : 'BILL_CREATED', `${inv.docNo} total=${inv.grandTotal}`, state.settings.actorName, state.settings.activeRole);
      closeModal();
      showToast(`${inv.docNo} generated cleanly!`, 'success');
      await refreshAndRender();
    }
  }, [
    el('div', { class: 'field' }, [el('label', { text: isSales ? 'Customer *' : 'Supplier *' }), fParty]),
    el('div', { class: 'field' }, [el('label', { text: 'Invoice Date *' }), fDate]),
    el('div', { class: 'field' }, [el('label', { text: 'Due Date' }), fDue]),
    el('div', { class: 'field' }, [el('label', { text: 'Tax Mode' }), fTaxMode]),
    el('div', { class: 'field' }, [el('label', { text: 'Tax Rate (%)' }), fTaxRate]),
    el('div', { class: 'field' }, [el('label', { text: 'Discount Amount' }), fDiscount]),
    el('div', { class: 'span-2 row between' }, [
      el('span', { class: 'text-xs fw-bold muted', text: 'LINE ITEMS (DESCRIPTION / QTY / RATE)' }),
      el('button', {
        type: 'button', class: 'btn btn-sm',
        onClick: () => { lines.push({ itemId: '', label: 'Additional Charge', qty: 1, unitPrice: 0 }); renderLines(); }
      }, [icon('plus', 13), 'Add Line'])
    ]),
    linesBox,
    totalPreview,
    el('div', { class: 'field span-2' }, [el('label', { text: 'Notes / Payment Instructions' }), fNotes]),
    el('div', { class: 'span-2 row row-end' }, [
      el('button', { type: 'button', class: 'btn', text: 'Cancel', onClick: closeModal }),
      el('button', { type: 'submit', class: 'btn btn-primary' }, [icon('invoice', 14), isSales ? 'Save Sales Invoice' : 'Save Vendor Bill'])
    ])
  ]);

  openModal(isSales ? 'New Tax / GST Invoice' : 'New Purchase / Vendor Bill', sourceOrder ? `Converted from ${sourceOrder.docNo}` : 'Auto-updates Party Khata, Receivables & P&L', form);
}

export function openPaymentModal(inv, ctx) {
  const { state, openModal, closeModal, refreshAndRender } = ctx;
  const isSales = inv.kind === 'SALES_INV';
  const fAmt = el('input', { class: 'input mono', type: 'number', min: 0.01, max: inv.balance, step: '0.01', value: inv.balance, required: true });
  const fMode = el('select', { class: 'select' }, PAYMENT_MODES.map((m) => el('option', { value: m, text: m })));
  const fDate = el('input', { class: 'input mono', type: 'date', value: new Date().toISOString().slice(0, 10), required: true });
  const fRef = el('input', { class: 'input mono', maxlength: 60, placeholder: 'UTR / Cheque / Receipt No.' });

  const form = el('form', {
    class: 'form-grid',
    onSubmit: async (e) => {
      e.preventDefault();
      try {
        const amt = validatePaymentAmount(inv, inv.paid, fAmt.value);
        const pay = {
          id: `pay_${Date.now()}_${randomHex(3)}`,
          invoiceId: inv.id,
          partyId: inv.partyId,
          kind: isSales ? 'RECEIPT' : 'PAYOUT',
          amount: amt,
          mode: fMode.value,
          date: fDate.value,
          ref: fRef.value.trim(),
          createdAt: new Date().toISOString()
        };
        await putRecord('payments', pay);
        await appendAudit(isSales ? 'PAYMENT_RECEIVED' : 'VENDOR_PAID', `${inv.docNo}: ${amt} via ${pay.mode}`, state.settings.actorName, state.settings.activeRole);
        closeModal();
        showToast(`${formatMoney(amt, state.settings.currency)} ${isSales ? 'received' : 'paid'} via ${pay.mode}!`, 'success');
        await refreshAndRender();
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  }, [
    el('div', { class: 'field' }, [el('label', { text: `Amount (Balance: ${formatMoney(inv.balance, state.settings.currency)}) *` }), fAmt]),
    el('div', { class: 'field' }, [el('label', { text: 'Payment Mode' }), fMode]),
    el('div', { class: 'field' }, [el('label', { text: 'Date *' }), fDate]),
    el('div', { class: 'field' }, [el('label', { text: 'UTR / Reference No.' }), fRef]),
    el('div', { class: 'span-2 row row-end' }, [
      el('button', { type: 'button', class: 'btn', text: 'Cancel', onClick: closeModal }),
      el('button', { type: 'submit', class: 'btn btn-primary' }, [icon('check', 14), isSales ? 'Record Receipt' : 'Record Vendor Payout'])
    ])
  ]);

  openModal(isSales ? `Receive Payment — ${inv.docNo}` : `Pay Vendor Bill — ${inv.docNo}`, 'Partial or full payment updates Khata & Cashflow instantly', form);
}

function openExpenseModal(ctx) {
  const { state, openModal, closeModal, refreshAndRender } = ctx;
  const fTitle = el('input', { class: 'input', required: true, maxlength: 120, placeholder: 'e.g. Truck Freight Delhi -> Noida' });
  const fCat = el('select', { class: 'select' }, EXPENSE_CATEGORIES.map((c) => el('option', { value: c, text: c })));
  const fAmt = el('input', { class: 'input mono', type: 'number', min: 1, step: '0.01', required: true, placeholder: 'Amount' });
  const fMode = el('select', { class: 'select' }, PAYMENT_MODES.map((m) => el('option', { value: m, text: m })));
  const fDate = el('input', { class: 'input mono', type: 'date', value: new Date().toISOString().slice(0, 10), required: true });
  const fParty = el('select', { class: 'select' }, [
    el('option', { value: '', text: '-- Optional vendor/payee --' }),
    ...state.parties.map((p) => el('option', { value: p.id, text: p.name }))
  ]);
  const fNotes = el('input', { class: 'input', maxlength: 200, placeholder: 'Bill / receipt note' });

  const form = el('form', {
    class: 'form-grid',
    onSubmit: async (e) => {
      e.preventDefault();
      const exp = {
        id: `exp_${Date.now()}_${randomHex(3)}`,
        title: fTitle.value.trim(),
        category: fCat.value,
        amount: round2(fAmt.value),
        mode: fMode.value,
        date: fDate.value,
        partyId: fParty.value,
        notes: fNotes.value.trim(),
        createdAt: new Date().toISOString()
      };
      await putRecord('expenses', exp);
      await appendAudit('EXPENSE_LOGGED', `${exp.title}: ${exp.amount} (${exp.category})`, state.settings.actorName, state.settings.activeRole);
      closeModal();
      showToast('Expense logged & P&L updated!', 'success');
      await refreshAndRender();
    }
  }, [
    el('div', { class: 'field span-2' }, [el('label', { text: 'Expense Title *' }), fTitle]),
    el('div', { class: 'field' }, [el('label', { text: 'Category' }), fCat]),
    el('div', { class: 'field' }, [el('label', { text: 'Amount *' }), fAmt]),
    el('div', { class: 'field' }, [el('label', { text: 'Payment Mode' }), fMode]),
    el('div', { class: 'field' }, [el('label', { text: 'Date *' }), fDate]),
    el('div', { class: 'field' }, [el('label', { text: 'Payee / Vendor' }), fParty]),
    el('div', { class: 'field' }, [el('label', { text: 'Receipt / Notes' }), fNotes]),
    el('div', { class: 'span-2 row row-end' }, [
      el('button', { type: 'button', class: 'btn', text: 'Cancel', onClick: closeModal }),
      el('button', { type: 'submit', class: 'btn btn-primary' }, [icon('check', 14), 'Save Expense'])
    ])
  ]);
  openModal('Log Operating Expense', 'Directly factored into Monthly Profit & Loss (P&L)', form);
}

function openBomFormModal(ctx) {
  const { state, openModal, closeModal, refreshAndRender } = ctx;
  if (state.items.length < 2) {
    showToast('Add at least 2 items (1 finished good + 1 raw material) to create a BOM recipe.', 'warning');
    return;
  }
  const fName = el('input', { class: 'input', required: true, maxlength: 100, placeholder: 'e.g. Site Field Kit Assembly' });
  const fFinished = el('select', { class: 'select', required: true }, state.items.map((it) => el('option', { value: it.id, text: `${it.name} (${it.sku})` })));
  const fOverhead = el('input', { class: 'input mono', type: 'number', min: 0, step: '0.01', value: '250' });
  const comps = [{ itemId: state.items[1].id, qtyPerUnit: 1 }];
  const compsBox = el('div', { class: 'grid gap-xs span-2' });

  const renderComps = () => {
    clear(compsBox);
    comps.forEach((cp, idx) => {
      const sel = el('select', {
        class: 'select',
        onChange: (e) => { cp.itemId = e.target.value; }
      }, state.items.map((it) => el('option', { value: it.id, selected: it.id === cp.itemId, text: `${it.name} (${it.sku})` })));
      const qIn = el('input', {
        class: 'input mono', type: 'number', min: 0.01, step: 'any', value: cp.qtyPerUnit, placeholder: 'Qty / Unit',
        onInput: (e) => { cp.qtyPerUnit = Math.max(0.01, Number(e.target.value) || 1); }
      });
      compsBox.appendChild(el('div', { class: 'line-row line-row-3' }, [
        sel, qIn,
        el('button', {
          type: 'button', class: 'btn btn-sm btn-danger', disabled: comps.length === 1,
          onClick: () => { comps.splice(idx, 1); renderComps(); }
        }, [icon('trash', 13)])
      ]));
    });
  };
  renderComps();

  const form = el('form', {
    class: 'form-grid',
    onSubmit: async (e) => {
      e.preventDefault();
      if (comps.some((c) => c.itemId === fFinished.value)) {
        showToast('Finished product cannot be its own raw material component.', 'warning');
        return;
      }
      const bom = {
        id: `bom_${Date.now()}_${randomHex(3)}`,
        name: fName.value.trim(),
        finishedItemId: fFinished.value,
        overheadCost: round2(fOverhead.value),
        components: comps.map((c) => ({ itemId: c.itemId, qtyPerUnit: Number(c.qtyPerUnit) || 1 })),
        createdAt: new Date().toISOString()
      };
      await putRecord('boms', bom);
      await appendAudit('BOM_CREATED', `${bom.name} (${bom.components.length} components)`, state.settings.actorName, state.settings.activeRole);
      closeModal();
      showToast('BOM recipe saved!', 'success');
      await refreshAndRender();
    }
  }, [
    el('div', { class: 'field span-2' }, [el('label', { text: 'Recipe / Assembly Name *' }), fName]),
    el('div', { class: 'field' }, [el('label', { text: 'Finished Product Produced *' }), fFinished]),
    el('div', { class: 'field' }, [el('label', { text: 'Labor / Overhead per Unit' }), fOverhead]),
    el('div', { class: 'span-2 row between' }, [
      el('span', { class: 'text-xs fw-bold muted', text: 'RAW MATERIALS REQUIRED PER 1 FINISHED UNIT' }),
      el('button', {
        type: 'button', class: 'btn btn-sm',
        onClick: () => { comps.push({ itemId: state.items[0].id, qtyPerUnit: 1 }); renderComps(); }
      }, [icon('plus', 13), 'Add Material'])
    ]),
    compsBox,
    el('div', { class: 'span-2 row row-end' }, [
      el('button', { type: 'button', class: 'btn', text: 'Cancel', onClick: closeModal }),
      el('button', { type: 'submit', class: 'btn btn-primary' }, [icon('layers', 14), 'Save BOM Recipe'])
    ])
  ]);
  openModal('New Bill of Materials (BOM)', 'Define components required to build or assemble a finished item', form);
}

function openRunProductionModal(bom, ctx) {
  const { state, itemMap, openModal, closeModal, refreshAndRender } = ctx;
  const fLoc = el('select', { class: 'select', required: true }, state.locations.map((l) => el('option', { value: l.id, text: l.name })));
  const fQty = el('input', { class: 'input mono', type: 'number', min: 1, step: 1, value: 1, required: true });
  const checkBox = el('div', { class: 'alert-list span-2' });
  const submitBtn = el('button', { type: 'submit', class: 'btn btn-primary' }, [icon('factory', 14), 'Build & Update Stock Ledger']);

  const refreshCheck = () => {
    const res = checkBomAvailability(bom, Number(fQty.value), state.computed, fLoc.value);
    clear(checkBox);
    for (const r of res.requirements) {
      const it = itemMap.get(r.itemId);
      checkBox.appendChild(el('div', { class: `alert-item ${r.ok ? 'alert-success' : 'alert-danger'}` }, [
        icon(r.ok ? 'check' : 'alert', 16, r.ok ? 'text-success' : 'text-danger'),
        el('div', {}, [
          el('strong', { text: `${it ? it.name : r.itemId}: Need ${r.needed}` }),
          el('span', { class: 'text-xs mono', text: r.ok ? `Available: ${r.available} ✓ Ready` : `Available: ${r.available} (Short by ${r.shortage}!)` })
        ])
      ]));
    }
    submitBtn.disabled = !res.canBuild;
  };
  fLoc.addEventListener('change', refreshCheck);
  fQty.addEventListener('input', refreshCheck);
  refreshCheck();

  const form = el('form', {
    class: 'form-grid',
    onSubmit: async (e) => {
      e.preventDefault();
      const buildQty = Math.max(1, Math.floor(Number(fQty.value) || 0));
      const res = checkBomAvailability(bom, buildQty, state.computed, fLoc.value);
      if (!res.canBuild) {
        showToast('Insufficient raw materials at selected location.', 'error');
        return;
      }
      try {
        const woNo = generateDocNo('WO', state.workOrders);
        let workingMoves = [...state.movements];
        let tempComp = state.computed;
        for (const r of res.requirements) {
          const outMove = await buildChainedMovement({
            type: 'OUTWARD',
            itemId: r.itemId,
            qty: r.needed,
            fromLocId: fLoc.value,
            challanRef: woNo,
            reason: `Consumed for Production ${woNo} (${bom.name})`
          }, workingMoves, tempComp, state.settings.activeRole, state.settings.actorName);
          await putRecord('movements', outMove);
          workingMoves.push(outMove);
          tempComp = ctx.recompute(workingMoves);
        }
        const inMove = await buildChainedMovement({
          type: 'INWARD',
          itemId: bom.finishedItemId,
          qty: buildQty,
          toLocId: fLoc.value,
          challanRef: woNo,
          reason: `Produced via Work Order ${woNo} (${bom.name})`
        }, workingMoves, tempComp, state.settings.activeRole, state.settings.actorName);
        await putRecord('movements', inMove);

        const wo = {
          id: `wo_${Date.now()}_${randomHex(3)}`,
          docNo: woNo,
          bomId: bom.id,
          bomName: bom.name,
          finishedItemId: bom.finishedItemId,
          locationId: fLoc.value,
          qtyBuilt: buildQty,
          status: 'COMPLETED',
          overheadTotal: round2((Number(bom.overheadCost) || 0) * buildQty),
          createdAt: new Date().toISOString()
        };
        await putRecord('work_orders', wo);
        await appendAudit('PRODUCTION_COMPLETED', `${woNo}: Built ${buildQty}× ${bom.name}`, state.settings.actorName, state.settings.activeRole);
        closeModal();
        showToast(`${woNo} complete! Raw materials deducted & finished goods stocked.`, 'success');
        await refreshAndRender();
      } catch (err) {
        showToast(err.message, 'error');
      }
    }
  }, [
    el('div', { class: 'field' }, [el('label', { text: 'Factory / Godown Location *' }), fLoc]),
    el('div', { class: 'field' }, [el('label', { text: 'Quantity to Build *' }), fQty]),
    el('div', { class: 'span-2 text-xs fw-bold muted', text: 'LIVE RAW MATERIAL AVAILABILITY CHECK' }),
    checkBox,
    el('div', { class: 'span-2 row row-end' }, [
      el('button', { type: 'button', class: 'btn', text: 'Cancel', onClick: closeModal }),
      submitBtn
    ])
  ]);
  const fin = itemMap.get(bom.finishedItemId);
  openModal(`Run Production — ${bom.name}`, `Produces: ${fin ? fin.name : bom.finishedItemId} (Atomic SHA-256 ledger entries)`, form);
}

/* ==================== MAIN ERP VIEWS ==================== */
export function viewOrders(ctx) {
  const { state, partyMap, itemMap, locMap } = ctx;
  const cur = state.settings.currency;
  const filter = state.orderFilter || 'ALL';
  const list = state.orders.filter((o) => filter === 'ALL' || o.kind === filter);

  return el('div', { class: 'grid gap-lg view-enter' }, [
    el('div', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('div', {}, [
          el('h2', { class: 'card-title' }, [icon('orders', 18, 'text-primary'), 'Purchase Orders (PO) & Sales Orders (SO)']),
          el('p', { class: 'card-sub', text: '1-click Receive PO → GRN Inward, Dispatch SO → Outward, and Convert to GST Invoice' })
        ]),
        el('div', { class: 'row' }, [
          ...['ALL', 'PO', 'SO'].map((f) =>
            el('button', {
              type: 'button', class: `btn btn-sm ${filter === f ? 'btn-primary' : ''}`,
              text: f === 'ALL' ? 'All Orders' : f === 'PO' ? 'Purchase (PO)' : 'Sales (SO)',
              onClick: () => { state.orderFilter = f; ctx.renderOnly(); }
            })
          ),
          el('button', { type: 'button', class: 'btn btn-sm', onClick: () => openOrderFormModal('PO', ctx) }, [icon('plus', 13), 'New PO']),
          el('button', { type: 'button', class: 'btn btn-primary btn-sm', onClick: () => openOrderFormModal('SO', ctx) }, [icon('plus', 13), 'New SO'])
        ])
      ]),
      list.length === 0
        ? el('div', { class: 'empty' }, [
          el('div', { class: 'icon-tile tile-primary' }, [icon('orders', 22)]),
          el('h3', { text: 'No orders created yet' }),
          el('p', { text: 'Create a Purchase Order for suppliers or a Sales Order for customers — then fulfill & invoice in 1 click.' })
        ])
        : el('div', { class: 'grid grid-2' }, list.map((ord) => {
          const prog = computeOrderProgress(ord);
          const p = partyMap.get(ord.partyId);
          const loc = locMap.get(ord.locationId);
          const isPo = ord.kind === 'PO';
          const linkedInv = state.invoices.find((i) => i.orderId === ord.id);
          return el('div', { class: 'card card-sub-panel card-col' }, [
            el('div', { class: 'row between' }, [
              el('span', { class: 'row gap-xs' }, [
                el('span', { class: `badge ${isPo ? 'badge-info' : 'badge-violet'}`, text: isPo ? 'PURCHASE PO' : 'SALES SO' }),
                el('span', { class: 'mono text-xs muted', text: ord.docNo })
              ]),
              el('span', { class: orderStatusBadge(prog.status), text: prog.status })
            ]),
            el('div', { class: 'fw-bold text-base', text: p ? p.name : 'Party' }),
            el('div', { class: 'text-xs muted', text: `${loc ? loc.name : '—'} • ${ord.lines.length} line(s) • Due: ${ord.dueDate || '—'} • Value: ${formatMoney(prog.totalAmount, cur)}` }),
            el('div', { class: 'pill-row' }, ord.lines.slice(0, 3).map((ln) => {
              const it = itemMap.get(ln.itemId);
              return el('span', { class: 'badge badge-muted', text: `${it ? it.name : ln.itemId}: ${ln.qty}` });
            })),
            el('div', {}, [
              el('div', { class: 'row between text-xs mono mb-1' }, [
                el('span', { text: `Fulfilled ${prog.totalDone} / ${prog.totalOrdered}` }),
                el('span', { text: `${prog.pct}%` })
              ]),
              el('progress', { class: `meter ${prog.status === 'FULFILLED' ? 'meter-ok' : ''}`, value: prog.pct, max: 100 })
            ]),
            el('div', { class: 'row mt-1' }, [
              prog.status !== 'FULFILLED' ? el('button', {
                type: 'button', class: 'btn btn-primary btn-sm',
                onClick: () => fulfillOrderAll(ord, ctx)
              }, [icon(isPo ? 'inward' : 'outward', 13), isPo ? 'Receive Stock (GRN)' : 'Dispatch Stock']) : null,
              !linkedInv ? el('button', {
                type: 'button', class: 'btn btn-sm',
                onClick: () => openInvoiceFormModal(isSalesKind(ord.kind), ctx, ord)
              }, [icon('invoice', 13), isPo ? 'Create Bill' : 'Create Invoice']) : el('span', { class: 'badge badge-success', text: `Invoiced (${linkedInv.docNo})` })
            ])
          ]);
        }))
    ])
  ]);
}

function isSalesKind(orderKind) {
  return orderKind === 'SO' ? 'SALES_INV' : 'PURCHASE_BILL';
}

export function viewBilling(ctx) {
  const { state, partyMap, fin } = ctx;
  const cur = state.settings.currency;
  const filter = state.invFilter || 'ALL';
  const list = fin.invoices.filter((inv) => filter === 'ALL' || inv.status === filter || inv.kind === filter);

  return el('div', { class: 'grid gap-lg view-enter' }, [
    el('section', { class: 'grid grid-4' }, [
      el('div', { class: 'card kpi-card' }, [
        el('div', { class: 'kpi-top' }, [el('span', { class: 'kpi-label', text: 'Sales Invoiced' }), el('div', { class: 'icon-tile tile-success' }, [icon('trendUp', 18)])]),
        el('div', { class: 'kpi-value', text: formatMoney(fin.totalSalesInvoiced, cur) }),
        el('div', { class: 'kpi-meta good', text: `Collected: ${formatMoney(fin.totalSalesCollected, cur)}` })
      ]),
      el('div', { class: 'card kpi-card' }, [
        el('div', { class: 'kpi-top' }, [el('span', { class: 'kpi-label', text: 'Receivable (Customer Due)' }), el('div', { class: 'icon-tile tile-warning' }, [icon('wallet', 18)])]),
        el('div', { class: 'kpi-value text-warning', text: formatMoney(fin.totalReceivable, cur) }),
        el('div', { class: `kpi-meta ${fin.overdueReceivableCount > 0 ? 'bad' : ''}`, text: `${fin.overdueReceivableCount} overdue invoice(s)` })
      ]),
      el('div', { class: 'card kpi-card' }, [
        el('div', { class: 'kpi-top' }, [el('span', { class: 'kpi-label', text: 'Vendor Bills Total' }), el('div', { class: 'icon-tile tile-info' }, [icon('invoice', 18)])]),
        el('div', { class: 'kpi-value', text: formatMoney(fin.totalBillsInvoiced, cur) }),
        el('div', { class: 'kpi-meta', text: `Paid: ${formatMoney(fin.totalBillsPaid, cur)}` })
      ]),
      el('div', { class: 'card kpi-card' }, [
        el('div', { class: 'kpi-top' }, [el('span', { class: 'kpi-label', text: 'Payable (Supplier Due)' }), el('div', { class: 'icon-tile tile-danger' }, [icon('clock', 18)])]),
        el('div', { class: 'kpi-value text-danger', text: formatMoney(fin.totalPayable, cur) }),
        el('div', { class: 'kpi-meta', text: `${fin.overduePayableCount} overdue bill(s)` })
      ])
    ]),

    el('section', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('div', {}, [
          el('h2', { class: 'card-title' }, [icon('invoice', 18, 'text-primary'), 'Tax / GST Invoices & Vendor Bills']),
          el('p', { class: 'card-sub', text: 'Auto CGST+SGST / IGST / Flat tax breakup, printable PDF & 1-click payment' })
        ]),
        el('div', { class: 'row' }, [
          ...['ALL', 'SALES_INV', 'PURCHASE_BILL', 'UNPAID', 'PARTIAL', 'OVERDUE', 'PAID'].map((st) =>
            el('button', {
              type: 'button', class: `btn btn-sm ${filter === st ? 'btn-primary' : ''}`,
              text: st === 'SALES_INV' ? 'Sales' : st === 'PURCHASE_BILL' ? 'Bills' : st,
              onClick: () => { state.invFilter = st; ctx.renderOnly(); }
            })
          ),
          el('button', {
            type: 'button', class: 'btn btn-sm',
            onClick: () => {
              const csv = buildInvoicesCsv(fin.invoices, partyMap);
              triggerDownload(`moventra-invoices-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv;charset=utf-8');
              showToast('Invoices CSV exported safely.', 'success');
            }
          }, [icon('download', 13), 'CSV']),
          el('button', { type: 'button', class: 'btn btn-sm', onClick: () => openInvoiceFormModal('PURCHASE_BILL', ctx) }, [icon('plus', 13), 'Vendor Bill']),
          el('button', { type: 'button', class: 'btn btn-primary btn-sm', onClick: () => openInvoiceFormModal('SALES_INV', ctx) }, [icon('plus', 13), 'Sales Invoice'])
        ])
      ]),
      list.length === 0
        ? el('div', { class: 'empty' }, [
          el('div', { class: 'icon-tile tile-primary' }, [icon('invoice', 22)]),
          el('h3', { text: 'No invoices or bills yet' }),
          el('p', { text: 'Generate a GST Sales Invoice or log a Vendor Bill to track cashflow & party balances.' })
        ])
        : el('div', { class: 'table-wrap' }, [
          el('table', {}, [
            el('thead', {}, [el('tr', {}, [
              el('th', { text: 'Doc No / Date' }),
              el('th', { text: 'Type' }),
              el('th', { text: 'Party' }),
              el('th', { text: 'Tax' }),
              el('th', { text: 'Grand Total' }),
              el('th', { text: 'Balance' }),
              el('th', { text: 'Status' }),
              el('th', { text: 'Actions' })
            ])]),
            el('tbody', {}, list.map((inv) => {
              const p = partyMap.get(inv.partyId);
              return el('tr', {}, [
                el('td', {}, [
                  el('div', { class: 'mono fw-bold', text: inv.docNo }),
                  el('div', { class: 'text-xs muted', text: formatDateShort(inv.date) })
                ]),
                el('td', {}, [el('span', { class: `badge ${inv.kind === 'SALES_INV' ? 'badge-violet' : 'badge-info'}`, text: inv.kind === 'SALES_INV' ? 'SALES' : 'BILL' })]),
                el('td', { class: 'fw-bold', text: p ? p.name : '—' }),
                el('td', { class: 'mono text-xs muted', text: `${inv.taxMode} ${inv.taxRatePct}%` }),
                el('td', { class: 'mono fw-bold', text: formatMoney(inv.grandTotal, cur) }),
                el('td', { class: `mono fw-bold ${inv.balance > 0 ? 'text-warning' : 'text-success'}`, text: formatMoney(inv.balance, cur) }),
                el('td', {}, [el('span', { class: invStatusBadge(inv.status), text: inv.status })]),
                el('td', {}, [
                  el('div', { class: 'row' }, [
                    inv.balance > 0.01 ? el('button', { type: 'button', class: 'btn btn-primary btn-sm', onClick: () => openPaymentModal(inv, ctx) }, [icon('wallet', 13), 'Pay']) : null,
                    el('button', { type: 'button', class: 'btn btn-sm', onClick: () => printInvoiceDoc(inv, ctx) }, [icon('printer', 13), 'PDF'])
                  ])
                ])
              ]);
            }))
          ])
        ])
    ])
  ]);
}

export function viewAccounts(ctx) {
  const { state, partyMap, fin } = ctx;
  const cur = state.settings.currency;
  const profitPos = fin.netProfitAccrual >= 0;

  return el('div', { class: 'grid gap-lg view-enter' }, [
    el('section', { class: 'grid grid-4' }, [
      el('div', { class: 'card kpi-card' }, [
        el('div', { class: 'kpi-top' }, [el('span', { class: 'kpi-label', text: 'Net Profit (Accrual P&L)' }), el('div', { class: `icon-tile ${profitPos ? 'tile-success' : 'tile-danger'}` }, [icon('trendUp', 18)])]),
        el('div', { class: `kpi-value ${profitPos ? 'text-success' : 'text-danger'}`, text: formatMoney(fin.netProfitAccrual, cur) }),
        el('div', { class: 'kpi-meta', text: 'Sales − Vendor Bills − Expenses' })
      ]),
      el('div', { class: 'card kpi-card' }, [
        el('div', { class: 'kpi-top' }, [el('span', { class: 'kpi-label', text: 'Cash in Hand (Net Cashflow)' }), el('div', { class: 'icon-tile tile-primary' }, [icon('bank', 18)])]),
        el('div', { class: 'kpi-value', text: formatMoney(fin.netCashflow, cur) }),
        el('div', { class: 'kpi-meta', text: 'Collected − Paid − Expenses' })
      ]),
      el('div', { class: 'card kpi-card' }, [
        el('div', { class: 'kpi-top' }, [el('span', { class: 'kpi-label', text: 'Total Operating Expenses' }), el('div', { class: 'icon-tile tile-warning' }, [icon('wallet', 18)])]),
        el('div', { class: 'kpi-value text-warning', text: formatMoney(fin.totalExpenses, cur) }),
        el('div', { class: 'kpi-meta', text: `${state.expenses.length} recorded voucher(s)` })
      ]),
      el('div', { class: 'card kpi-card' }, [
        el('div', { class: 'kpi-top' }, [el('span', { class: 'kpi-label', text: 'Payments Logged' }), el('div', { class: 'icon-tile tile-info' }, [icon('check', 18)])]),
        el('div', { class: 'kpi-value', text: `${state.payments.length}` }),
        el('div', { class: 'kpi-meta', text: 'UPI / Bank / Cash / Cheque' })
      ])
    ]),

    el('section', { class: 'grid grid-analytics' }, [
      el('div', { class: 'card' }, [
        el('div', { class: 'card-header' }, [
          el('div', {}, [
            el('h2', { class: 'card-title', text: '6-Month Revenue vs Outflow (P&L)' }),
            el('p', { class: 'card-sub', text: 'Sales invoices vs vendor bills + operating expenses' })
          ]),
          el('div', { class: 'legend' }, [
            el('span', { class: 'legend-item' }, [el('span', { class: 'legend-dot legend-dot-in' }), 'Revenue']),
            el('span', { class: 'legend-item' }, [el('span', { class: 'legend-dot legend-dot-out' }), 'Outflow'])
          ])
        ]),
        el('div', { class: 'table-wrap' }, [buildFinanceChart(fin.monthlyTrend, cur)])
      ]),
      el('div', { class: 'card' }, [
        el('div', { class: 'card-header' }, [
          el('h2', { class: 'card-title', text: 'Expenses by Category' }),
          el('button', { type: 'button', class: 'btn btn-primary btn-sm', onClick: () => openExpenseModal(ctx) }, [icon('plus', 13), 'Log Expense'])
        ]),
        fin.expenseByCategory.size === 0
          ? el('div', { class: 'muted text-xs', text: 'No expenses logged yet.' })
          : el('div', { class: 'alert-list' }, [...fin.expenseByCategory.entries()].sort((a, b) => b[1] - a[1]).map(([cat, amt]) => {
            const pct = fin.totalExpenses > 0 ? Math.round((amt / fin.totalExpenses) * 100) : 0;
            return el('div', { class: 'card card-pad-sm card-sub-panel' }, [
              el('div', { class: 'row between text-xs mb-1' }, [el('span', { class: 'fw-bold', text: cat }), el('span', { class: 'mono', text: `${formatMoney(amt, cur)} (${pct}%)` })]),
              el('progress', { class: 'meter meter-warn', value: pct, max: 100 })
            ]);
          }))
      ])
    ]),

    el('section', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('div', {}, [
          el('h2', { class: 'card-title' }, [icon('users', 18, 'text-info'), 'Party Khata (Customer AR & Supplier AP Ledger)']),
          el('p', { class: 'card-sub', text: 'Exact balance owed by every customer and owed to every supplier' })
        ])
      ]),
      fin.khataList.length === 0
        ? el('div', { class: 'muted text-xs', text: 'Create sales invoices or vendor bills to populate Party Khata automatically.' })
        : el('div', { class: 'table-wrap' }, [
          el('table', {}, [
            el('thead', {}, [el('tr', {}, [
              el('th', { text: 'Party' }),
              el('th', { text: 'Billed to Customer' }),
              el('th', { text: 'Received' }),
              el('th', { text: 'Customer Owes (AR)' }),
              el('th', { text: 'Vendor Bills' }),
              el('th', { text: 'We Owe (AP)' })
            ])]),
            el('tbody', {}, fin.khataList.map((k) => {
              const p = partyMap.get(k.partyId);
              return el('tr', {}, [
                el('td', { class: 'fw-bold', text: p ? p.name : k.partyId }),
                el('td', { class: 'mono', text: formatMoney(k.billedToCustomer, cur) }),
                el('td', { class: 'mono text-success', text: formatMoney(k.receivedFromCustomer, cur) }),
                el('td', { class: `mono fw-bold ${k.netReceivable > 0 ? 'text-warning' : 'muted'}`, text: formatMoney(k.netReceivable, cur) }),
                el('td', { class: 'mono', text: formatMoney(k.billedByVendor, cur) }),
                el('td', { class: `mono fw-bold ${k.netPayable > 0 ? 'text-danger' : 'muted'}`, text: formatMoney(k.netPayable, cur) })
              ]);
            }))
          ])
        ])
    ]),

    el('section', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('h2', { class: 'card-title', text: 'Operating Expenses Register' }),
        el('div', { class: 'row' }, [
          el('button', {
            type: 'button', class: 'btn btn-sm',
            onClick: () => {
              const csv = buildExpensesCsv(state.expenses, partyMap);
              triggerDownload(`moventra-expenses-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv;charset=utf-8');
              showToast('Expenses CSV exported safely.', 'success');
            }
          }, [icon('download', 13), 'Export CSV']),
          el('button', { type: 'button', class: 'btn btn-primary btn-sm', onClick: () => openExpenseModal(ctx) }, [icon('plus', 13), 'Add Expense'])
        ])
      ]),
      state.expenses.length === 0
        ? el('div', { class: 'muted text-xs', text: 'No expenses logged yet.' })
        : el('div', { class: 'table-wrap' }, [
          el('table', {}, [
            el('thead', {}, [el('tr', {}, [
              el('th', { text: 'Date' }),
              el('th', { text: 'Title' }),
              el('th', { text: 'Category' }),
              el('th', { text: 'Mode' }),
              el('th', { text: 'Amount' }),
              el('th', { text: 'Action' })
            ])]),
            el('tbody', {}, state.expenses.map((ex) => el('tr', {}, [
              el('td', { class: 'mono text-xs muted', text: formatDateShort(ex.date) }),
              el('td', { class: 'fw-bold', text: ex.title }),
              el('td', {}, [el('span', { class: 'badge badge-muted', text: ex.category })]),
              el('td', { class: 'text-xs', text: ex.mode }),
              el('td', { class: 'mono fw-bold text-danger', text: formatMoney(ex.amount, cur) }),
              el('td', {}, [
                el('button', {
                  type: 'button', class: 'btn btn-sm btn-danger', 'aria-label': 'Delete expense',
                  onClick: async () => {
                    await deleteRecord('expenses', ex.id);
                    await appendAudit('EXPENSE_DELETED', ex.title, state.settings.actorName, state.settings.activeRole);
                    showToast('Expense removed.', 'warning');
                    await ctx.refreshAndRender();
                  }
                }, [icon('trash', 13)])
              ])
            ])))
          ])
        ])
    ])
  ]);
}

export function viewProduction(ctx) {
  const { state, itemMap, locMap } = ctx;
  const cur = state.settings.currency;

  return el('div', { class: 'grid gap-lg view-enter' }, [
    el('section', { class: 'card' }, [
      el('div', { class: 'card-header' }, [
        el('div', {}, [
          el('h2', { class: 'card-title' }, [icon('factory', 18, 'text-violet'), 'Manufacturing — Bill of Materials (BOM)']),
          el('p', { class: 'card-sub', text: 'Run assembly or production: raw materials auto-deduct & finished goods auto-stock via SHA-256 ledger' })
        ]),
        el('button', { type: 'button', class: 'btn btn-primary', onClick: () => openBomFormModal(ctx) }, [icon('plus', 15), 'New BOM Recipe'])
      ]),
      state.boms.length === 0
        ? el('div', { class: 'empty' }, [
          el('div', { class: 'icon-tile tile-violet' }, [icon('layers', 22)]),
          el('h3', { text: 'No BOM recipes defined yet' }),
          el('p', { text: 'Combine raw materials or spare parts into finished products or field kits with 1-click stock deduction.' })
        ])
        : el('div', { class: 'grid grid-2' }, state.boms.map((bom) => {
          const finIt = itemMap.get(bom.finishedItemId);
          return el('div', { class: 'card card-sub-panel card-col' }, [
            el('div', { class: 'row between' }, [
              el('span', { class: 'badge badge-violet', text: 'BOM RECIPE' }),
              el('span', { class: 'mono text-xs muted', text: `Overhead: ${formatMoney(bom.overheadCost || 0, cur)}/unit` })
            ]),
            el('div', { class: 'fw-bold text-base', text: bom.name }),
            el('div', { class: 'text-xs muted', text: `Produces: ${finIt ? `${finIt.name} (${finIt.sku})` : bom.finishedItemId}` }),
            el('div', { class: 'pill-row' }, (bom.components || []).map((c) => {
              const ci = itemMap.get(c.itemId);
              return el('span', { class: 'badge badge-muted', text: `${c.qtyPerUnit}× ${ci ? ci.name : c.itemId}` });
            })),
            el('div', { class: 'row mt-1' }, [
              el('button', { type: 'button', class: 'btn btn-primary btn-sm', onClick: () => openRunProductionModal(bom, ctx) }, [icon('factory', 14), 'Run Production Batch'])
            ])
          ]);
        }))
    ]),

    el('section', { class: 'card' }, [
      el('h2', { class: 'card-title mb-2', text: 'Completed Work Orders' }),
      state.workOrders.length === 0
        ? el('div', { class: 'muted text-xs', text: 'No production batches run yet.' })
        : el('div', { class: 'table-wrap' }, [
          el('table', {}, [
            el('thead', {}, [el('tr', {}, [
              el('th', { text: 'Work Order' }),
              el('th', { text: 'BOM / Product' }),
              el('th', { text: 'Location' }),
              el('th', { text: 'Qty Built' }),
              el('th', { text: 'Overhead' }),
              el('th', { text: 'Status' })
            ])]),
            el('tbody', {}, state.workOrders.map((wo) => {
              const loc = locMap.get(wo.locationId);
              return el('tr', {}, [
                el('td', { class: 'mono fw-bold', text: wo.docNo }),
                el('td', { class: 'fw-bold', text: wo.bomName }),
                el('td', { class: 'muted', text: loc ? loc.name : '—' }),
                el('td', { class: 'mono fw-bold text-success', text: `+${wo.qtyBuilt}` }),
                el('td', { class: 'mono', text: formatMoney(wo.overheadTotal || 0, cur) }),
                el('td', {}, [el('span', { class: 'badge badge-success', text: wo.status })])
              ]);
            }))
          ])
        ])
    ])
  ]);
}
