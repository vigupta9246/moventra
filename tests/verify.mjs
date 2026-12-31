/**
 * Moventra Automated Security & Logic Verification Suite (Zero Dependencies)
 * Tests:
 * 1. SHA-256 hash chaining & tamper detection
 * 2. PBKDF2 secret hashing & verification
 * 3. AES-256-GCM .mvault backup encrypt/decrypt + wrong-passphrase rejection
 * 4. Universal Movement Engine invariants (negative stock guard, RGP partial return, QC routing)
 * 5. Pure-JS QR generator validity across lengths
 * 6. Static security audit (zero innerHTML, zero eval, zero external API URLs)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  verifyMovementChain,
  hashSecret,
  verifySecret,
  encryptVaultBackup,
  decryptVaultBackup
} from '../js/crypto.js';
import {
  computeInventoryState,
  buildChainedMovement,
  csvCell
} from '../js/ledger.js';
import { generateQrMatrix } from '../js/qr.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function runTests() {
  let passed = 0;
  const check = (name, cond) => {
    assert.ok(cond, `FAILED: ${name}`);
    passed++;
    console.log(`  PASS: ${name}`);
  };

  console.log('1) Testing Movement Engine & SHA-256 Hash Chain...');
  const items = [{ id: 'i1', sku: 'SKU-1', name: 'Jack', unitCost: 1000, reorderPoint: 3 }];
  const locs = [{ id: 'l1', name: 'Godown A' }, { id: 'l2', name: 'Van 1' }];
  const moves = [];

  const m1 = await buildChainedMovement({ type: 'INWARD', itemId: 'i1', qty: 10, toLocId: 'l1' }, moves, computeInventoryState(items, locs, moves), 'owner', 'Tester');
  moves.push(m1);
  const m2 = await buildChainedMovement({ type: 'TRANSFER', itemId: 'i1', qty: 3, fromLocId: 'l1', toLocId: 'l2' }, moves, computeInventoryState(items, locs, moves), 'storekeeper', 'SK');
  moves.push(m2);
  const m3 = await buildChainedMovement({ type: 'RGP_OUT', itemId: 'i1', qty: 4, fromLocId: 'l1', dueDate: '2026-12-01' }, moves, computeInventoryState(items, locs, moves), 'owner', 'Tester');
  moves.push(m3);
  const m4 = await buildChainedMovement({ type: 'RETURN_IN', itemId: 'i1', qty: 2, toLocId: 'l1', parentMoveId: m3.id, qcGrade: 'A' }, moves, computeInventoryState(items, locs, moves), 'gate', 'Security');
  moves.push(m4);
  const m5 = await buildChainedMovement({ type: 'RETURN_IN', itemId: 'i1', qty: 1, toLocId: 'l1', parentMoveId: m3.id, qcGrade: 'B' }, moves, computeInventoryState(items, locs, moves), 'gate', 'Security');
  moves.push(m5);

  const st = computeInventoryState(items, locs, moves);
  const tot = st.itemTotals.get('i1');
  check('Godown A + Van 1 available balance = 8 (10 - 4 + 2 Grade A)', tot.available === 8);
  check('Out on RGP balance = 1 (4 - 2 - 1)', tot.outOnReturnable === 1);
  check('Quarantine balance = 1 (Grade B)', tot.quarantine === 1);
  check('RGP marked OVERDUE', st.returnables[0].status === 'OVERDUE');

  // Negative stock guard
  let blockedNegative = false;
  try {
    await buildChainedMovement({ type: 'OUTWARD', itemId: 'i1', qty: 99, fromLocId: 'l1' }, moves, st, 'owner', 'Tester');
  } catch { blockedNegative = true; }
  check('Negative stock blocked properly', blockedNegative);

  // Over-return guard
  let blockedOverReturn = false;
  try {
    await buildChainedMovement({ type: 'RETURN_IN', itemId: 'i1', qty: 5, toLocId: 'l1', parentMoveId: m3.id, qcGrade: 'A' }, moves, st, 'owner', 'Tester');
  } catch { blockedOverReturn = true; }
  check('RGP over-return blocked properly', blockedOverReturn);

  // Role permission guard
  let blockedViewer = false;
  try {
    await buildChainedMovement({ type: 'INWARD', itemId: 'i1', qty: 1, toLocId: 'l1' }, moves, st, 'viewer', 'ReadOnly');
  } catch { blockedViewer = true; }
  check('Viewer role blocked from creating movements', blockedViewer);

  // Chain verification
  const vOk = await verifyMovementChain(moves);
  check('Valid SHA-256 chain passes', vOk.valid && vOk.total === 5);

  // Tamper detection
  const tampered = moves.map((x) => ({ ...x }));
  tampered[2].qty = 40;
  const vBad = await verifyMovementChain(tampered);
  check('Tampered entry caught by SHA-256 chain', !vBad.valid && vBad.brokenAtSeq === 3);

  console.log('2) Testing PBKDF2 App Lock & AES-256-GCM Backup...');
  const hashed = await hashSecret('StrongPin#2026');
  check('PBKDF2 accepts right passphrase', await verifySecret('StrongPin#2026', hashed));
  check('PBKDF2 rejects wrong passphrase', !(await verifySecret('WrongPin', hashed)));

  const enc = await encryptVaultBackup({ hello: 'moventra', count: 5 }, 'VaultPass#99');
  check('Encrypted envelope uses AES-256-GCM', enc.cipher === 'AES-256-GCM');
  const dec = await decryptVaultBackup(enc, 'VaultPass#99');
  check('Decrypt restores exact payload', dec.hello === 'moventra' && dec.count === 5);
  let wrongPassFailed = false;
  try {
    await decryptVaultBackup(enc, 'WrongPass#11');
  } catch { wrongPassFailed = true; }
  check('Decrypt rejects wrong passphrase', wrongPassFailed);

  console.log('3) Testing CSV Formula Injection Guard...');
  check('Formula payload prefixed safely', csvCell('=CMD|calc') === `"'=CMD|calc"`);

  console.log('4) Testing Offline Pure-JS QR Generator...');
  for (const txt of ['SKU-1', 'MV:MV-RGP-2026-0008|SKU-HJ-108|4|RGP_OUT', 'A'.repeat(115)]) {
    const qr = generateQrMatrix(txt);
    check(`QR matrix valid for len=${txt.length} (v${qr.version}, ${qr.size}x${qr.size})`,
      qr.modules.length === qr.size && qr.modules[0][0] === 1 && qr.modules[0][6] === 1 && qr.modules[6][0] === 1
    );
  }

  console.log('5) Static Security & Zero-API Audit...');
  const files = [
    'index.html', 'styles.css', 'sw.js',
    'js/app.js', 'js/crypto.js', 'js/db.js', 'js/icons.js', 'js/ledger.js', 'js/qr.js', 'js/seed.js', 'js/ui.js'
  ];
  for (const f of files) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    check(`${f}: zero innerHTML/outerHTML/eval`, !/(\.innerHTML|\.outerHTML|\beval\s*\(|new\s+Function)/.test(src));
    check(`${f}: zero external http(s) URLs`, !/https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(src));
    if (f.startsWith('js/') && f !== 'js/ui.js') {
      check(`${f}: zero inline style attributes (CSP safe)`, !/\bstyle\s*:/.test(src));
    }
  }

  console.log(`\nALL ${passed} SECURITY & LOGIC CHECKS PASSED ✅`);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
