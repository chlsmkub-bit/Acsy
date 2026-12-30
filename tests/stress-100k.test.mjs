import assert from 'node:assert/strict';
import { loadUmd } from './load-umd.mjs';

const E = loadUmd('src/engine.js');
const X = loadUmd('src/xlsx-export.js');

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function genStressEvents(count, seed) {
  const rng = makeRng(seed);
  const events = [
    { id: 'e1', date: '2026-01-01', type: 'invest', amountSatang: 5000000000, payMode: 'cash', note: 'Capital injection' },
    { id: 'e2', date: '2026-01-01', type: 'loan', amountSatang: 2000000000, payMode: 'cash', note: 'Bank facility' },
    { id: 'e3', date: '2026-01-02', type: 'buy_equipment', amountSatang: 800000000, payMode: 'cash', note: 'Machinery' },
    { id: 'e4', date: '2026-01-02', type: 'buy_intangible', amountSatang: 300000000, payMode: 'cash', note: 'Software License' },
    { id: 'e5', date: '2026-01-03', type: 'buy_inventory', amountSatang: 1500000000, payMode: 'credit', note: 'Opening stock' },
  ];
  const expCodes = ['5210', '5220', '5230', '5240', '5250', '5260', '5270', '5310'];
  const adjKinds = ['depreciation', 'amortization', 'bad_debt'];

  for (let i = 6; i <= count; i++) {
    const day = ((i * 7) % 360) + 1;
    const m = Math.min(12, Math.floor((day - 1) / 30) + 1);
    const d = ((day - 1) % 28) + 1;
    const date = `2026-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const r = rng();
    const amt = Math.floor(rng() * 5000000) + 10000;
    if (r < 0.38) {
      events.push({ id: 'e' + i, date, type: 'sale', amountSatang: amt, costSatang: Math.floor(amt * (0.3 + rng() * 0.35)), payMode: rng() < 0.35 ? 'credit' : 'cash', note: 'INV-' + i });
    } else if (r < 0.52) {
      events.push({ id: 'e' + i, date, type: 'buy_inventory', amountSatang: amt, payMode: rng() < 0.5 ? 'credit' : 'cash', note: 'PO-' + i });
    } else if (r < 0.66) {
      events.push({ id: 'e' + i, date, type: 'expense', expenseCode: expCodes[i % expCodes.length], amountSatang: amt, payMode: rng() < 0.25 ? 'credit' : 'cash', note: 'EXP-' + i });
    } else if (r < 0.74) {
      events.push({ id: 'e' + i, date, type: 'collect_ar', amountSatang: amt, payMode: 'cash', note: 'AR-' + i });
    } else if (r < 0.81) {
      events.push({ id: 'e' + i, date, type: 'pay_ap', payTarget: rng() < 0.2 ? '2120' : (rng() < 0.1 ? '2130' : '2110'), amountSatang: amt, payMode: 'cash', note: 'AP-' + i });
    } else if (r < 0.85) {
      events.push({ id: 'e' + i, date, type: 'prepaid', amountSatang: amt, payMode: 'cash', note: 'PP-' + i });
    } else if (r < 0.88) {
      events.push({ id: 'e' + i, date, type: 'use_prepaid', expenseCode: '5210', amountSatang: Math.floor(amt / 3) + 100, payMode: 'cash', note: 'UPP-' + i });
    } else if (r < 0.91) {
      events.push({ id: 'e' + i, date, type: 'unearned', amountSatang: amt, payMode: 'cash', note: 'DEP-' + i });
    } else if (r < 0.94) {
      events.push({ id: 'e' + i, date, type: 'earn_unearned', amountSatang: Math.floor(amt / 2) + 100, costSatang: Math.floor(amt / 6), payMode: 'cash', note: 'DEL-' + i });
    } else if (r < 0.96) {
      events.push({ id: 'e' + i, date, type: 'other_income', amountSatang: amt, payMode: 'cash', note: 'OIN-' + i });
    } else if (r < 0.98) {
      events.push({ id: 'e' + i, date, type: 'adjust_noncash', adjustKind: adjKinds[i % 3], amountSatang: Math.floor(amt / 4) + 100, payMode: 'cash', note: 'ADJ-' + i });
    } else if (r < 0.99) {
      events.push({ id: 'e' + i, date, type: 'income_tax', amountSatang: amt, payMode: rng() < 0.5 ? 'credit' : 'cash', note: 'TAX-' + i });
    } else {
      events.push({ id: 'e' + i, date, type: rng() < 0.5 ? 'repay_loan' : 'drawings', amountSatang: amt, payMode: 'cash', note: 'FIN-' + i });
    }
  }
  return events;
}

function verifyZipDirectory(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocdPos = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054B50) { eocdPos = i; break; }
  }
  assert.ok(eocdPos >= 0, 'Missing ZIP EOCD signature');
  const totalEntries = view.getUint16(eocdPos + 10, true);
  const cdSize = view.getUint32(eocdPos + 12, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);
  assert.equal(cdOffset + cdSize, eocdPos, 'CD offset+size mismatch');
  let cdPos = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    assert.equal(view.getUint32(cdPos, true), 0x02014B50, 'Bad CD entry signature');
    const nameLen = view.getUint16(cdPos + 28, true);
    const extraLen = view.getUint16(cdPos + 30, true);
    const commentLen = view.getUint16(cdPos + 32, true);
    const localOffset = view.getUint32(cdPos + 42, true);
    assert.equal(view.getUint32(localOffset, true), 0x04034B50, 'Bad local header signature');
    cdPos += 46 + nameLen + extraLen + commentLen;
  }
  assert.equal(cdPos, eocdPos, 'CD cursor mismatch');
  return totalEntries;
}

const results = [];
for (const n of [10000, 100000]) {
  const events = genStressEvents(n, 20261230 + n);
  const t0 = Date.now();
  const ledger = E.computeLedger(events);
  const computeMs = Date.now() - t0;

  assert.equal(ledger.invariants.ok, true, `Invariants failed at N=${n}`);
  assert.equal(ledger.invariants.safeIntOk, true, `safeIntOk failed at N=${n}`);
  assert.equal(ledger.invariants.bsDiff, 0);
  assert.equal(ledger.invariants.cfDiff, 0);
  assert.equal(ledger.invariants.tbDiff, 0);

  // All 31 accounts exercised
  const untouched = ledger.trialBalance.filter((a) => a.dr === 0 && a.cr === 0);
  assert.equal(untouched.length, 0, `Untouched accounts at N=${n}: ${untouched.map((a) => a.code).join(',')}`);

  // Flow 8-box sum check
  const b = ledger.balanceSheet;
  const flowL = b.cash + b.arNet + (b.inventory + b.prepaid) + b.nonCurrentAssets;
  const flowR = b.ap + (b.accrued + b.taxPayable + b.unearned) + b.loan + b.totalEquity;
  assert.equal(flowL, b.totalAssets);
  assert.equal(flowR, b.totalLiabEquity);
  assert.equal(flowL, flowR);

  // Direct CF sum check
  const cfSum = Object.values(ledger.cashFlow.cats).reduce((s, v) => s + v, 0);
  assert.equal(cfSum, ledger.cashFlow.netChange);
  assert.equal(ledger.cashFlow.netChange, b.cash);

  // Chunked XLSX export check
  const tx0 = Date.now();
  const xlsxBytes = X.buildWorkbook(ledger);
  const xlsxMs = Date.now() - tx0;
  const zipEntries = verifyZipDirectory(xlsxBytes);
  assert.equal(zipEntries, 13, `Expected 13 ZIP entries (including table1.xml and rels), got ${zipEntries}`);

  results.push({
    events: n,
    journalRows: ledger.journal.length,
    computeMs,
    xlsxMs,
    xlsxMiB: +(xlsxBytes.length / 1048576).toFixed(2),
    heapMiB: +(process.memoryUsage().heapUsed / 1048576).toFixed(1),
    zipEntries,
    invariantsOk: true,
    bsDiff: 0,
    cfDiff: 0,
  });
}

console.log(JSON.stringify({ stressTests: 'PASS', results }, null, 2));
