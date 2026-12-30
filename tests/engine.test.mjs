import assert from 'node:assert/strict';
import { loadUmd } from './load-umd.mjs';

const E = loadUmd('src/engine.js');

// 1. Structural invariants
assert.equal(E.ACCOUNTS.length, 31, 'Expected 31 accounts');
assert.equal(E.CORE_ACCOUNT_CODES.length, 15, 'Expected 15 core accounts');
assert.equal(E.EVENT_TYPES.length, 18, 'Expected 18 event types');
assert.equal(E.EXPENSE_KINDS.length, 8, 'Expected 8 expense kinds');
assert.equal(E.ALLOWED_EXPENSE_CODES.length, 8, 'Expected 8 allowed expense codes');
assert.equal(E.PAY_TARGETS.length, 6, 'Expected 6 pay targets');
assert.equal(E.ADJUST_KINDS.length, 3, 'Expected 3 adjust kinds');
assert.equal(E.PREPAID_KINDS.length, 2, 'Expected 2 prepaid kinds');
assert.equal(E.CF_CAT_KEYS.length, 12, 'Expected 12 Direct Method CF categories');
assert.equal(E.NONCASH_EVENT_TYPES.length, 3, 'Expected 3 noncash event types');

// 2. SAMPLE_EVENTS baseline regression
const sample = E.computeLedger(E.SAMPLE_EVENTS);
assert.equal(sample.invariants.ok, true);
assert.equal(sample.invariants.safeIntOk, true);
assert.equal(sample.balanceSheet.totalAssets, 17875000);
assert.equal(sample.balanceSheet.totalLiabilities, 6000000);
assert.equal(sample.balanceSheet.totalEquity, 11875000);
assert.equal(sample.income.netIncome, 1875000);
assert.equal(sample.cashFlow.operating, 1475000);
assert.equal(sample.cashFlow.investing, -6000000);
assert.equal(sample.cashFlow.financing, 15000000);
assert.equal(sample.cashFlow.cats.op_customers, 4200000);
assert.equal(sample.cashFlow.cats.op_suppliers, -1500000);
assert.equal(sample.cashFlow.cats.op_expenses, -1200000);
assert.equal(sample.cashFlow.cats.op_interest, -25000);

// 3. Empty ledger safety
const empty = E.computeLedger([]);
assert.equal(empty.invariants.ok, true);
assert.equal(empty.journal.length, 0);
assert.equal(empty.balanceSheet.totalAssets, 0);
assert.equal(empty.warnings.length, 0);

// 4. Full 31-account coverage with UNIQUE satang amounts per account/line so swaps cannot hide
const fullEvents = [
  { id: 't1', date: '2026-12-01', type: 'invest', amountSatang: 50001100, payMode: 'cash', note: 'invest' },
  { id: 't2', date: '2026-12-02', type: 'loan', amountSatang: 20002200, payMode: 'cash', note: 'loan' },
  { id: 't3', date: '2026-12-03', type: 'buy_equipment', amountSatang: 10003300, payMode: 'cash', note: 'eq_cash' },
  { id: 't4', date: '2026-12-04', type: 'buy_equipment', amountSatang: 1000400, payMode: 'credit', note: 'eq_cr' },
  { id: 't5', date: '2026-12-05', type: 'pay_ap', payTarget: '2110_equipment', amountSatang: 400500, payMode: 'cash', note: 'pay_eq' },
  { id: 't6', date: '2026-12-06', type: 'buy_intangible', amountSatang: 6006600, payMode: 'cash', note: 'intang_cash' },
  { id: 't7', date: '2026-12-07', type: 'buy_intangible', amountSatang: 900700, payMode: 'credit', note: 'intang_cr' },
  { id: 't8', date: '2026-12-08', type: 'pay_ap', payTarget: '2110_intangible', amountSatang: 300800, payMode: 'cash', note: 'pay_intang' },
  { id: 't9', date: '2026-12-09', type: 'buy_inventory', amountSatang: 8009900, payMode: 'credit', note: 'inv_cr' },
  { id: 't10', date: '2026-12-10', type: 'sale', amountSatang: 15011100, costSatang: 4012200, payMode: 'cash', note: 'sale_cash' },
  { id: 't11', date: '2026-12-11', type: 'sale', amountSatang: 10013300, costSatang: 2014400, payMode: 'credit', note: 'sale_cr' },
  { id: 't12', date: '2026-12-12', type: 'collect_ar', amountSatang: 3015500, payMode: 'cash', note: 'col_ar' },
  { id: 't13', date: '2026-12-13', type: 'pay_ap', payTarget: '2110', amountSatang: 4016600, payMode: 'cash', note: 'pay_2110' },
  { id: 't14', date: '2026-12-14', type: 'prepaid', amountSatang: 2417700, payMode: 'cash', note: 'prepaid' },
  { id: 't15', date: '2026-12-15', type: 'use_prepaid', expenseCode: '5210', amountSatang: 418800, payMode: 'cash', note: 'use_prepaid_rent' },
  { id: 't16', date: '2026-12-15', type: 'use_prepaid', expenseCode: '5310', amountSatang: 119900, payMode: 'cash', note: 'use_prepaid_int' },
  { id: 't17', date: '2026-12-16', type: 'unearned', amountSatang: 3021100, payMode: 'cash', note: 'unearned' },
  { id: 't18', date: '2026-12-17', type: 'earn_unearned', amountSatang: 1222200, costSatang: 523300, payMode: 'cash', note: 'earn_un' },
  { id: 't19', date: '2026-12-18', type: 'other_income', amountSatang: 524400, payMode: 'cash', note: 'other_inc' },
  { id: 't20', date: '2026-12-19', type: 'expense', expenseCode: '5220', amountSatang: 2025500, payMode: 'cash', note: 'sal' },
  { id: 't21', date: '2026-12-20', type: 'expense', expenseCode: '5230', amountSatang: 326600, payMode: 'cash', note: 'util' },
  { id: 't22', date: '2026-12-21', type: 'expense', expenseCode: '5240', amountSatang: 227700, payMode: 'cash', note: 'sw' },
  { id: 't23', date: '2026-12-22', type: 'expense', expenseCode: '5250', amountSatang: 528800, payMode: 'cash', note: 'ads' },
  { id: 't24', date: '2026-12-23', type: 'expense', expenseCode: '5260', amountSatang: 129900, payMode: 'cash', note: 'ship' },
  { id: 't25', date: '2026-12-24', type: 'expense', expenseCode: '5270', amountSatang: 131100, payMode: 'credit', note: 'other_cr' },
  { id: 't26', date: '2026-12-24', type: 'pay_ap', payTarget: '2120', amountSatang: 41200, payMode: 'cash', note: 'pay_2120' },
  { id: 't27', date: '2026-12-25', type: 'expense', expenseCode: '5310', amountSatang: 133300, payMode: 'credit', note: 'int_cr' },
  { id: 't28', date: '2026-12-25', type: 'pay_ap', payTarget: '2120_interest', amountSatang: 31400, payMode: 'cash', note: 'pay_int_acc' },
  { id: 't29', date: '2026-12-26', type: 'adjust_noncash', adjustKind: 'depreciation', amountSatang: 535500, payMode: 'cash', note: 'dep' },
  { id: 't30', date: '2026-12-27', type: 'adjust_noncash', adjustKind: 'amortization', amountSatang: 336600, payMode: 'cash', note: 'amort' },
  { id: 't31', date: '2026-12-28', type: 'adjust_noncash', adjustKind: 'bad_debt', amountSatang: 237700, payMode: 'cash', note: 'baddebt' },
  { id: 't32', date: '2026-12-28', type: 'income_tax', amountSatang: 1038800, payMode: 'credit', note: 'tax_cr' },
  { id: 't33', date: '2026-12-29', type: 'pay_ap', payTarget: '2130', amountSatang: 639900, payMode: 'cash', note: 'pay_2130' },
  { id: 't34', date: '2026-12-29', type: 'income_tax', amountSatang: 141100, payMode: 'cash', note: 'tax_cash' },
  { id: 't35', date: '2026-12-30', type: 'repay_loan', amountSatang: 2042200, payMode: 'cash', note: 'repay' },
  { id: 't36', date: '2026-12-30', type: 'drawings', amountSatang: 1043300, payMode: 'cash', note: 'draw' },
];
const full = E.computeLedger(fullEvents);
assert.equal(full.invariants.ok, true);
assert.equal(full.warnings.length, 0);
assert.equal(full.trialBalance.filter((a) => a.dr === 0 && a.cr === 0).length, 0, 'Every account should be exercised');

// Exact assertions for ALL 12 Direct Method CF categories
const c = full.cashFlow.cats;
assert.equal(c.op_customers, 15011100 + 3015500 + 3021100);
assert.equal(c.op_other_in, 524400);
assert.equal(c.op_suppliers, -4016600);
assert.equal(c.op_expenses, -(2417700 + 2025500 + 326600 + 227700 + 528800 + 129900 + 41200));
assert.equal(c.op_interest, -31400);
assert.equal(c.op_tax, -(639900 + 141100));
assert.equal(c.inv_equipment, -(10003300 + 400500));
assert.equal(c.inv_intangible, -(6006600 + 300800));
assert.equal(full.cashFlow.investing, -(10003300 + 400500 + 6006600 + 300800), 'Investing CF must include equipment and intangible payments (kills M02)');
assert.equal(c.fin_invest, 50001100);
assert.equal(c.fin_loan_in, 20002200);
assert.equal(c.fin_loan_out, -2042200);
assert.equal(c.fin_drawings, -1043300);

// Exact postings & prepaid 5310 verification
assert.equal(full.income.interest, 119900 + 133300, 'use_prepaid 5310 must debit Interest Expense 5310');
assert.equal(full.income.rent, 418800);
assert.equal(full.income.software, 227700);
assert.equal(full.income.marketing, 528800);
assert.equal(full.income.depreciation, 535500);
assert.equal(full.income.badDebt, 237700);
assert.equal(full.balanceSheet.equipmentGross, 10003300 + 1000400);
assert.equal(full.balanceSheet.intangibleGross, 6006600 + 900700);
assert.equal(full.balanceSheet.ap, (1000400 - 400500) + (900700 - 300800) + (8009900 - 4016600));
assert.equal(full.balanceSheet.accrued, (131100 - 41200) + (133300 - 31400));

// Trace delta signs
const cashTraceSum = full.traceByAccount['1100'].reduce((s, r) => s + r.delta, 0);
assert.equal(cashTraceSum, full.balanceSheet.cash, 'Cash trace deltas must sum to Cash balance');
const apTraceSum = full.traceByAccount['2110'].reduce((s, r) => s + r.delta, 0);
assert.equal(apTraceSum, full.balanceSheet.ap, 'AP trace deltas must sum to AP balance');

// Direct helper checks killing M07 & M09 + prepaid interest subtype
const noCostSale = E.buildEventLines({ type: 'sale', amountSatang: 50000, payMode: 'cash' });
assert.equal(noCostSale.lines.length, 2, 'Sale without cost must emit exactly 2 lines (kills M07)');
const earnedWithCost = E.buildEventLines({ type: 'earn_unearned', amountSatang: 100000, costSatang: 45000 });
assert.equal(earnedWithCost.lines.length, 4, 'earn_unearned with cost must emit 4 lines (kills M09)');
assert.equal(
  JSON.stringify(earnedWithCost.lines.slice(2).map((l) => [l.code, l.dr, l.cr])),
  JSON.stringify([['5100', 45000, 0], ['1130', 0, 45000]]),
  'earn_unearned cost must debit 5100 and credit 1130 (kills M09)',
);
const prepaidInt = E.buildEventLines({ type: 'prepaid', prepaidKind: 'interest', amountSatang: 120000 });
assert.equal(prepaidInt.lines[1].cfCat, 'op_interest', 'prepaid interest must use op_interest');

// 5. Strict invalid-parameter guards in buildEventLines (#35)
assert.throws(() => E.buildEventLines(null), /event/i);
assert.throws(() => E.buildEventLines({ type: 'sale', amountSatang: -1, payMode: 'cash' }), /amountSatang/);
assert.throws(() => E.buildEventLines({ type: 'invest', amountSatang: 0 }), /amountSatang/);
assert.throws(() => E.buildEventLines({ type: 'sale', amountSatang: 100, costSatang: -1 }), /costSatang/);
assert.throws(() => E.buildEventLines({ type: 'loan', amountSatang: 100, costSatang: 10 }), /costSatang/);
assert.throws(() => E.buildEventLines({ type: 'pay_ap', amountSatang: 100, payTarget: 2110 }), /payTarget/);
assert.throws(() => E.buildEventLines({ type: 'prepaid', amountSatang: 100, prepaidKind: 'bad' }), /prepaidKind/);
assert.throws(() => E.buildEventLines({ type: 'sale', amountSatang: 100, payMode: 'credt' }), /payMode/);
assert.throws(() => E.buildEventLines({ type: 'invest', amountSatang: 100, payMode: 'credit' }), /credit/);
assert.throws(() => E.buildEventLines({ type: 'use_prepaid', amountSatang: 100, expenseCode: '9999' }), /expenseCode/);
assert.throws(() => E.buildEventLines({ type: 'expense', amountSatang: 100, expenseCode: '9999' }), /expenseCode/);
assert.throws(() => E.buildEventLines({ type: 'pay_ap', amountSatang: 100, payTarget: '9999' }), /payTarget/);
assert.throws(() => E.buildEventLines({ type: 'adjust_noncash', amountSatang: 100, adjustKind: 'typo' }), /adjustKind/);

// 6. Warnings: negative cash, negative inventory, AND intraday negative inventory recovery
const negLedger = E.computeLedger([
  { id: 'w1', date: '2026-12-01', type: 'pay_ap', payTarget: '2110', amountSatang: 50000, payMode: 'cash', note: 'overpay' },
]);
assert.ok(negLedger.warnings.some((w) => w.includes('เงินสดติดลบ')), 'Should warn on negative cash');
assert.ok(negLedger.warnings.some((w) => w.includes('เจ้าหนี้การค้าติดลบ')), 'Should warn on negative AP');

const intradayNeg = E.computeLedger([
  { id: 'n1', date: '2026-12-01', type: 'sale', amountSatang: 50000, costSatang: 100000, payMode: 'cash', note: 'sell before buy' },
  { id: 'n2', date: '2026-12-02', type: 'buy_inventory', amountSatang: 100000, payMode: 'cash', note: 'restock' },
]);
assert.equal(intradayNeg.balanceSheet.inventory, 0);
assert.ok(intradayNeg.warnings.some((w) => w.includes('เคยติดลบระหว่างงวด')), 'Should warn on intraday negative inventory');

// 7. Safe-integer overflow guard & exact integer formatting
const huge = Array.from({ length: 1000 }, (_, i) => ({ id: 'h' + i, date: '2026-12-01', type: 'invest', amountSatang: 10000000000000, payMode: 'cash', note: 'huge' }));
const hugeLedger = E.computeLedger(huge);
assert.equal(hugeLedger.invariants.safeIntOk, false);
assert.equal(hugeLedger.invariants.ok, false);

assert.equal(E.formatSatang(-123456), '-1,234.56');
assert.equal(E.formatSatang(0), '0.00');
assert.equal(E.formatSatangPlain(9007199254740990), '90071992547409.90');
assert.equal(E.formatSatangPlain(-505), '-5.05');

// 8. Strict number & date parsing edge cases
assert.equal(E.parseBahtToSatang('๑,๒๐๐.-').value, 120000);
assert.equal(E.parseBahtToSatang('500฿').value, 50000);
assert.equal(E.parseBahtToSatang('300 บาท').value, 30000);
assert.equal(E.parseBahtToSatang('0').ok, false);
assert.equal(E.parseBahtToSatang('-500').ok, false);
assert.equal(E.parseBahtToSatang('100.123').ok, false);
assert.equal(E.parseBahtToSatang('100 200').ok, false);
assert.equal(E.parseBahtToSatang('500฿500').ok, false);
assert.equal(E.parseBahtToSatang('100.5.').ok, false);
assert.equal(E.parseBahtToSatang('.50').ok, false);
assert.equal(E.parseBahtToSatang('1,50').ok, false);
assert.equal(E.parseBahtToSatang('1,2,3').ok, false);
assert.equal(E.normalizeAmountToken('01200'), '1200');
assert.equal(E.normalizeAmountToken('0.50'), '0.50');
assert.equal(E.parseValidIsoDate('2025-02-28').ok, true);
assert.equal(E.parseValidIsoDate('2025-02-31').ok, false);
assert.equal(E.parseValidIsoDate('31/12/2568').ok, false);

// 9. Comprehensive adversarial parser suite (Codex 50 + Claude + Blind QA cases)
const cases = [
  // Quick-pill & false-sale traps
  ['ซื้อของมาขาย 500', 'ready', { type: 'buy_inventory', payMode: 'cash', amount: '500' }],
  ['ซื้อของมาขาย 2500', 'ready', { type: 'buy_inventory', amount: '2500' }],
  ['ซื้อกาแฟมาขาย 2500', 'ready', { type: 'buy_inventory', amount: '2500' }],
  ['ซื้อคอมมาขาย 20000', 'ready', { type: 'buy_inventory', amount: '20000' }],
  ['จ่ายค่าโฆษณาขายของ 500', 'ready', { type: 'expense', expenseCode: '5250', amount: '500' }],
  ['ค่าแรงคนขายของ 400', 'ready', { type: 'expense', expenseCode: '5220', amount: '400' }],
  ['ค่าที่ขายของ 200', 'ambiguous', null],
  ['ถุงใส่ของขาย 90', 'ambiguous', null],
  ['ขายของออนไลน์ค่าส่ง 50', 'ambiguous', null],
  ['ซือของมาขาย 500', 'ambiguous', null],
  ['ขายของให้กู้ภัย 500', 'ready', { type: 'sale', payMode: 'cash', amount: '500' }],
  // Duplicate amounts & sale/cost role preservation
  ['ขาย 100 ต้นทุน 100', 'ready', { type: 'sale', payMode: 'cash', amount: '100', cost: '100' }],
  ['ขาย 500 ต้นทุน 500', 'ready', { type: 'sale', payMode: 'cash', amount: '500', cost: '500' }],
  ['ขาย 500 ต้นทุน 200', 'ready', { type: 'sale', payMode: 'cash', amount: '500', cost: '200' }],
  ['ขาย 1000 ต้นทุน 400', 'ready', { type: 'sale', payMode: 'cash', amount: '1000', cost: '400' }],
  ['ค่าเช่า 5000 ค่าไฟ 5000', 'ambiguous', null],
  ['ขาย 100 ขาย 100', 'ambiguous', null],
  ['ซื้อ 100 ขาย 100', 'ambiguous', null],
  ['ขาย 100 ลด 100', 'ambiguous', null],
  ['ขาย 100 รับแล้ว 50', 'ambiguous', null],
  ['ขาย 100 รับแล้ว 100', 'ambiguous', null],
  ['ขายขาดทุน 500', 'ambiguous', null],
  ['ขาย 1000 ขาดทุน 200', 'ambiguous', null],
  // Negations, cancellations, returns, non-transactions, VAT, questions
  ['ยกเลิกขาย 500', 'error', null],
  ['ไม่ขาย 500', 'error', null],
  ['ไม่ได้ขาย 500', 'error', null],
  ['ไม่จ่ายค่าเช่า 5000', 'error', null],
  ['รับคืนสินค้าที่ขาย 500', 'error', null],
  ['ลูกค้าคืนของที่ขาย 500', 'error', null],
  ['คืนมัดจำลูกค้า 2000', 'error', null],
  ['ใบเสนอราคาขาย 5000', 'error', null],
  ['พรุ่งนี้จะขาย 500', 'error', null],
  ['ลูกหนี้ยังไม่จ่าย 500', 'error', null],
  ['LINE: ลูกค้ายังไม่โอน ขาย 500', 'ambiguous', null],
  ['จ่ายภาษีมูลค่าเพิ่ม 700', 'error', null],
  ['ให้เพื่อนกู้ 5000', 'error', null],
  ['ขาย 500?', 'ambiguous', null],
  // Direction & category precision
  ['จ่ายมัดจำ 500', 'ambiguous', null],
  ['จ่ายมัดจำ 10000', 'ambiguous', null],
  ['ลูกค้าโอนมัดจำ 500', 'ready', { type: 'unearned', amount: '500' }],
  ['ชำระเงินกู้ 500', 'ambiguous', null],
  ['จ่ายเงินกู้ 5000', 'ambiguous', null],
  ['ผ่อนเงินกู้ 5000', 'ambiguous', null],
  ['ชำระเงินกู้ธนาคาร 5000', 'ambiguous', null],
  ['ลูกค้าคืนหนี้ 3000', 'ready', { type: 'collect_ar', amount: '3000' }],
  ['ลูกค้าโอนค่ากาแฟ 120', 'ambiguous', null],
  ['ขายให้ลูกค้า โอนแล้ว 1200', 'ready', { type: 'sale', payMode: 'cash', amount: '1200' }],
  ['รับดอกเบี้ย 300', 'ready', { type: 'other_income', amount: '300' }],
  ['ดอกเบี้ยรับ 300', 'ready', { type: 'other_income', amount: '300' }],
  ['ดอกเบี้ยเงินกู้ 500', 'ready', { type: 'expense', expenseCode: '5310', amount: '500' }],
  ['รับค่าเช่าห้อง 5000', 'ready', { type: 'other_income', amount: '5000' }],
  ['จ่ายค่าเช่าเปิดร้าน 5000', 'ready', { type: 'expense', expenseCode: '5210', amount: '5000' }],
  ['เปิดร้านวันนี้ ขายได้ 3500', 'ready', { type: 'sale', amount: '3500' }],
  ['ลงทุนซื้อหุ้น 50000', 'ambiguous', null],
  ['ค่าน้ำมัน 500', 'ready', { type: 'expense', expenseCode: '5260', amount: '500' }],
  ['ค่าคอมมิชชั่น 500', 'ready', { type: 'expense', expenseCode: '5220', amount: '500' }],
  ['ซ่อมแอร์ 1500', 'ready', { type: 'expense', expenseCode: '5270', amount: '1500' }],
  ['ค่าซ่อมเครื่องชงกาแฟ 1200', 'ready', { type: 'expense', expenseCode: '5270', amount: '1200' }],
  ['เช่าเครื่องจักร 5000', 'ready', { type: 'expense', expenseCode: '5210', amount: '5000' }],
  ['ซื้อเครื่องเขียน 200', 'ready', { type: 'expense', expenseCode: '5270', amount: '200' }],
  ['ซื้อเครื่องดื่ม 500', 'ambiguous', null],
  ['จ่ายค่าเช่าล่วงหน้า 30000', 'ready', { type: 'prepaid', amount: '30000' }],
  ['จ่ายค่าเช่าล่วงหน้า 500', 'ready', { type: 'prepaid', amount: '500' }],
  ['ตัดค่าโฆษณาล่วงหน้า 1000', 'ready', { type: 'use_prepaid', expenseCode: '5250', amount: '1000' }],
  ['ตัดจ่ายล่วงหน้า ค่าโฆษณา 1000', 'ready', { type: 'use_prepaid', expenseCode: '5250', amount: '1000' }],
  ['ตัดค่าเช่าล่วงหน้า 2000', 'ready', { type: 'use_prepaid', expenseCode: '5210', amount: '2000' }],
  ['ตัดประกันล่วงหน้า 1000', 'ready', { type: 'use_prepaid', expenseCode: '5270', amount: '1000' }],
  ['จ่ายดอกเบี้ยและเงินต้น 500', 'ambiguous', null],
  ['จ่ายค่าไฟและค่าเช่า 500', 'ambiguous', null],
  ['ขายเครดิต 500', 'ready', { type: 'sale', payMode: 'credit', amount: '500' }],
  ['ขายเชื่อ 500', 'ready', { type: 'sale', payMode: 'credit', amount: '500' }],
  ['ขายของยังไม่ได้รับเงิน 500', 'ready', { type: 'sale', payMode: 'credit', amount: '500' }],
  ['ค่าไฟยังไม่ได้จ่าย 800', 'ready', { type: 'expense', expenseCode: '5230', payMode: 'credit', amount: '800' }],
  ['คืนหนี้เจ้าหนี้ 500', 'ready', { type: 'pay_ap', payTarget: '2110', amount: '500' }],
  ['คืนหนี้เจ้าหนี้การค้า 5000', 'ready', { type: 'pay_ap', payTarget: '2110', amount: '5000' }],
  ['จ่ายดอกเบี้ยค้างจ่าย 500', 'ready', { type: 'pay_ap', payTarget: '2120_interest', amount: '500' }],
  ['จ่ายดอกเบี้ยล่วงหน้า 1200', 'ready', { type: 'prepaid', prepaidKind: 'interest', amount: '1200' }],
  ['จ่ายค่าไฟที่ค้างไว้ 800', 'ambiguous', null],
  ['จ่ายค่าเช่าค้างจ่าย 12000', 'ambiguous', null],
  ['จ่ายค่าเช่าเดือนที่แล้ว 500', 'ambiguous', null],
  ['จ่ายค่าใช้จ่ายค้างจ่าย 3000', 'ready', { type: 'pay_ap', payTarget: '2120', amount: '3000' }],
  ['จ่ายภาษีค้างจ่าย 15000', 'ready', { type: 'pay_ap', payTarget: '2130', amount: '15000' }],
  ['จ่ายภาษีรถ 500', 'ambiguous', null],
  ['ตัดหนี้สูญ 500', 'ambiguous', null],
  ['ขายเครื่องชงกาแฟเก่า 8000', 'ambiguous', null],
  // Corrupt amounts, shorthands, phones, quantities, dates
  ['ขาย-500', 'error', null],
  ['ขาย −500', 'error', null],
  ['ขาย –500', 'error', null],
  ['ขาย (500)', 'error', null],
  ['ขาย 500 ต้นทุน -200', 'error', null],
  ['ขาย .50', 'error', null],
  ['ขาย 1,50', 'error', null],
  ['ขายของ 1,2,3', 'error', null],
  ['ขาย 1.234', 'error', null],
  ['ขายของ 100.123', 'error', null],
  ['ขาย 10%', 'error', null],
  ['ขาย ๒๐๐ บาท ลด 10%', 'ambiguous', null],
  ['ขาย 1k', 'error', null],
  ['ขาย 1.5k', 'error', null],
  ['ขาย 5 พัน', 'error', null],
  ['กู้ 2 ล้าน', 'error', null],
  ['ขาย 1e3', 'error', null],
  ['ขาย 12/12', 'need_amount', null],
  ['12/12 ขาย 500', 'ambiguous', null],
  ['พ.ศ. 2569 ขาย', 'need_amount', null],
  ['ค่าเช่าเดือน 12', 'need_amount', null],
  ['โทร 0812345678 ขายของ', 'need_amount', null],
  ['ขายกาแฟ 3 แก้ว', 'need_amount', null],
  ['ขาย 2 ชิ้น ต้นทุน 50', 'need_amount', null],
  ['ลงทุน 50000 เปิดร้านขายกาแฟ 2 สาขา', 'ambiguous', null],
  ['[12:45] A: ขาย 500', 'ready', { type: 'sale', amount: '500' }],
  ['๓๐/๑๒/๒๕๖๙ ขาย ๕๐๐', 'ready', { type: 'sale', amount: '500', date: '2026-12-30' }],
  ['2025-01-31\tขาย\t500', 'ready', { type: 'sale', amount: '500', date: '2025-01-31' }],
  ['01/11/2569\tขายของ\t1,200', 'ready', { type: 'sale', amount: '1200', date: '2026-11-01' }],
  ['30 ธ.ค. 69 ขาย 500', 'ready', { type: 'sale', amount: '500', date: '2026-12-30' }],
  ['2026-12-30 ขายของ 1200', 'ready', { type: 'sale', amount: '1200', date: '2026-12-30' }],
  ['30/12/2569\tค่าเช่า\t8,000', 'ready', { type: 'expense', expenseCode: '5210', amount: '8000', date: '2026-12-30' }],
  // Standard happy paths
  ['ขายกาแฟ 500', 'ready', { type: 'sale', payMode: 'cash', amount: '500' }],
  ['ขายของลูกค้าติดไว้ 1,500.50', 'ready', { type: 'sale', payMode: 'credit', amount: '1500.50' }],
  ['จ่ายค่าเช่าร้าน 12000', 'ready', { type: 'expense', expenseCode: '5210', payMode: 'cash', amount: '12000' }],
  ['จ่ายค่าแรง 500', 'ready', { type: 'expense', expenseCode: '5220', amount: '500' }],
  ['ค่าน้ำค่าไฟ 1,850.-', 'ready', { type: 'expense', expenseCode: '5230', amount: '1850' }],
  ['ค่าไฟ ๐๑,๒๐๐ บาท', 'ready', { type: 'expense', expenseCode: '5230', amount: '1200' }],
  ['ค่าเน็ต 699', 'ready', { type: 'expense', expenseCode: '5240', amount: '699' }],
  ['ซื้อซอฟต์แวร์บัญชีรายเดือน 990', 'ready', { type: 'expense', expenseCode: '5240', amount: '990' }],
  ['ซื้อลิขสิทธิ์ระบบ 50000', 'ready', { type: 'buy_intangible', amount: '50000' }],
  ['ยิงแอดเฟซบุ๊ก 3,000', 'ready', { type: 'expense', expenseCode: '5250', amount: '3000' }],
  ['ค่าขนส่งสินค้า 250', 'ready', { type: 'expense', expenseCode: '5260', amount: '250' }],
  ['ค่าเสื่อมราคาเครื่องจักร 4500', 'ready', { type: 'adjust_noncash', adjustKind: 'depreciation', amount: '4500' }],
  ['ค่าตัดจำหน่ายลิขสิทธิ์ 1200', 'ready', { type: 'adjust_noncash', adjustKind: 'amortization', amount: '1200' }],
  ['ตั้งค่าเผื่อหนี้สงสัยจะสูญ 3000', 'ready', { type: 'adjust_noncash', adjustKind: 'bad_debt', amount: '3000' }],
  ['จ่ายประกันล่วงหน้า 12000', 'ready', { type: 'prepaid', amount: '12000' }],
  ['รับมัดจำลูกค้า 20000', 'ready', { type: 'unearned', amount: '20000' }],
  ['ส่งมอบมัดจำ 10000', 'ready', { type: 'earn_unearned', amount: '10000' }],
  ['ตั้งภาษีเงินได้ 15000', 'ready', { type: 'income_tax', payMode: 'credit', amount: '15000' }],
  ['จ่ายภาษีเงินได้ 15000', 'ready', { type: 'income_tax', payMode: 'cash', amount: '15000' }],
  ['คืนเงินกู้ 10000', 'ready', { type: 'repay_loan', amount: '10000' }],
  ['กู้ธนาคาร 100000', 'ready', { type: 'loan', amount: '100000' }],
  ['ถอนเงินใช้ส่วนตัว 5000', 'ready', { type: 'drawings', amount: '5000' }],
  ['ลูกหนี้โอนจ่าย 4000', 'ready', { type: 'collect_ar', amount: '4000' }],
  ['จ่ายเจ้าหนี้ 6000', 'ready', { type: 'pay_ap', payTarget: '2110', amount: '6000' }],
  ['ซื้อของมาใช้เอง 500', 'ambiguous', null],
  ['โอนเงิน 500', 'ambiguous', null],
  ['ซื้อกาแฟให้ลูกค้า 200', 'ambiguous', null],
  ['ซื้อของ 3 ชิ้น 500', 'ambiguous', null],
  ['จ่ายค่าเช่า 10,000 บาท ค่าไฟ 2,000 บาท', 'ambiguous', null],
  ['0', 'error', null],
  ['-500', 'error', null],
  ['ไม่ใส่ตัวเลขเลย', 'need_amount', null],
  // Fresh adversarial probes (round 2)
  ['ซื้อของเข้าสต็อกติดหนี้ 4000', 'ready', { type: 'buy_inventory', payMode: 'credit', amount: '4000' }],
  ['ขายของยังไม่เก็บเงิน 1200', 'ready', { type: 'sale', payMode: 'credit', amount: '1200' }],
  ['ขายของ 500 จ่ายด้วยบัตรเครดิต', 'ambiguous', null],
  ['รายได้จากค่าส่ง 150', 'ambiguous', null],
  ['ค่าน้ำดื่มลูกค้า 200', 'ready', { type: 'expense', expenseCode: '5270', amount: '200' }],
  ['ล้างแอร์ 500', 'ready', { type: 'expense', expenseCode: '5270', amount: '500' }],
  ['ค่าธรรมเนียมธนาคาร 35', 'ready', { type: 'expense', expenseCode: '5270', amount: '35' }],
  ['จ่ายค่าอินเตอร์เน็ต 699', 'ready', { type: 'expense', expenseCode: '5240', amount: '699' }],
  ['จ่ายค่าเช่า 5000 ตัดล่วงหน้า', 'ambiguous', null],
  ['ขาย 1000 รวมต้นทุน 400', 'ambiguous', null],
  ['เงินเดือนเจ้าของ 20000', 'ambiguous', null],
  ['อย่าลง ขาย 500', 'error', null],
  ['ฝากเงินเข้าธนาคาร 5000', 'error', null],
  ['เบิกเงินสดมาใช้ที่ร้าน 2000', 'error', null],
  ['ทดลองพิมพ์ ขาย 500', 'ambiguous', null],
  ['ตัวอย่าง ขาย 500', 'ambiguous', null],
  // Everyday effortless happy paths remain instant ready
  ['ขายกาแฟ 120', 'ready', { type: 'sale', payMode: 'cash', amount: '120' }],
  ['จ่ายเงินเดือนพนักงาน 15000', 'ready', { type: 'expense', expenseCode: '5220', amount: '15000' }],
  ['ขายเชื่อ 1000 ต้นทุน 400', 'ready', { type: 'sale', payMode: 'credit', amount: '1000', cost: '400' }],
  ['โอนจ่ายค่าเช่า 8000', 'ready', { type: 'expense', expenseCode: '5210', amount: '8000' }],
  // Adversarial re-audit Q regressions
  ['วันนี้ไม่ได้ขายของ 875', 'error', null],
  ['ยังไม่ขายล็อตนี้ 7250', 'error', null],
  ['งดขายหน้าร้าน 615', 'error', null],
  ['ขายไม่ได้ 1280', 'error', null],
  ['ขายไม่ออก 955', 'error', null],
  ['ไม่ต้องบันทึกยอดขาย 3456', 'error', null],
  ['ห้ามขาย 290', 'error', null],
  ['ขาย 1240 รอโอน', 'ambiguous', null],
  ['ขาย 873 นัดจ่ายสิ้นเดือน', 'ambiguous', null],
  ['ขายหน้าร้าน 1290 จ่ายสดครึ่งนึง อีกครึ่งติดไว้', 'ambiguous', null],
  ['ขายสดและขายเชื่อรวม 7390', 'ambiguous', null],
  ['ขายเชื่อ 790 รับเงินสดแล้ว', 'ambiguous', null],
  ['ยอดขายหลังหักค่าบัตร 750', 'ambiguous', null],
  ['คืนเงินให้ลูกค้าจากยอดขาย 399', 'error', null],
  ['รับของคืนจากการขาย 240', 'error', null],
  ['refund ยอดขาย 125.75', 'error', null],
  ['ลดหนี้จากการขาย 189', 'error', null],
  ['ขายรวมแวท 2140', 'error', null],
  ['ขายหักภาษี ณ ที่จ่าย 2950', 'error', null],
  ['โอนยอดขายจากบัญชีร้านไปบัญชีร้านอีกเล่ม 990', 'error', null],
  ['นำเงินสดจากยอดขายฝากธนาคาร 6400', 'error', null],
  ['เจ้าของเบิกเงินสดไปใช้ส่วนตัว 2800', 'ready', { type: 'drawings', amount: '2800' }],
  ['โอนคืนเงินต้นเงินกู้ธนาคาร 11400', 'ready', { type: 'repay_loan', amount: '11400' }],
  ['ขายรถบริษัทที่ใช้แล้ว 175000', 'ambiguous', null],
  ['จ่ายเงินมัดจำให้ผู้ขาย 4300', 'ambiguous', null],
  ['ตัดดอกเบี้ยจ่ายล่วงหน้า 615', 'ready', { type: 'use_prepaid', expenseCode: '5310', amount: '615' }],
  ['จ่ายค่าเช่าที่ตั้งค้างไว้ 7550', 'ready', { type: 'pay_ap', payTarget: '2120', amount: '7550' }],
  ['โอนชำระเจ้าหนี้ค่าเครื่องจักร 45500', 'ready', { type: 'pay_ap', payTarget: '2110_equipment', amount: '45500' }],
  ['จ่ายเจ้าหนี้ค่าลิขสิทธิ์ 58000', 'ready', { type: 'pay_ap', payTarget: '2110_intangible', amount: '58000' }],
  ['จ่ายเจ้าหนี้ค่าซื้อซอฟต์แวร์ 3999', 'ready', { type: 'pay_ap', payTarget: '2110_intangible', amount: '3999' }],
  ['จ่ายภาษีเงินได้ค้างจ่าย 12600', 'ready', { type: 'pay_ap', payTarget: '2130', amount: '12600' }],
  ['จ่ายค่าแอดเฟซบุ๊ก 345', 'ready', { type: 'expense', expenseCode: '5250', amount: '345' }],
  ['ดอกเบี้ยเงินฝากเข้า 18.75', 'ready', { type: 'other_income', amount: '18.75' }],
  ['ขายของให้ลูกค้าเซ็นไว้ก่อน 825', 'ambiguous', null],
  ['ขาย 12 ชิ้น ชิ้นละ 110', 'ambiguous', null],
  ['ขาย 2พันห้า', 'error', null],
  ['ขาย -฿550', 'error', null],
  ['ขาย 620-', 'error', null],
  ['ขาย 200..-', 'error', null],
  ['ขายบริการ 600 ต้นทุน 0', 'ready', { type: 'sale', amount: '600', cost: '' }],
  ['ขาย 3950 ต้นทุนยังไม่ทราบ', 'ambiguous', null],
  ['ขาย 450 ต้นทุน 2 ชิ้น', 'ambiguous', null],
  ['ขายต้นทุน 960 คืนเงิน 200', 'error', null],
  ['ขายขาดทุน 1000 ต้นทุน 1200', 'ready', { type: 'sale', amount: '1000', cost: '1200' }],
  ['ขายสด 560 โทร 081-234-5678', 'ready', { type: 'sale', amount: '560' }],
  ['ขาย 690 โทร 02-345-6789', 'ready', { type: 'sale', amount: '690' }],
  ['ขาย 456 เมื่อวาน', 'ambiguous', null],
  ['ขาย 4 ทุ่ม', 'need_amount', null],
  ['ขาย 0520001234', 'need_amount', null],
  ['ขาย ๒ ล. บาท', 'error', null],
  ['ขาย 8 โหล', 'need_amount', null],
  ['ขายของ 350 copy บิลเก่า ห้ามบันทึก', 'error', null],
  ['ขายสินค้า 1250 ยังไม่ได้เงิน', 'ambiguous', null],
  ['รับมัดจำจากลูกค้า 4500 แล้วส่งมอบงาน', 'ambiguous', null],
  ['โอนค่าโฆษณาคืนให้ร้าน 1650', 'error', null],
  ['พรุ่งนี้ขายขนม 460', 'error', null],
  ['ขาย 1250 ต้นทุน 530 สดครึ่งเชื่อครึ่ง', 'ambiguous', null],
  ['ยกยอดขายเดือนก่อนมา 17800', 'error', null],
  ['ยอดขายเป้าหมาย 124500', 'error', null],
  ['ขายเชื่อแล้วลูกค้าจ่ายครบ 998', 'ambiguous', null],
  ['ขายของแถมฟรีมูลค่า 355', 'error', null],
  ['ขาย 1290 จ่ายด้วยเครดิตร้านครึ่งหนึ่ง', 'ambiguous', null],
  ['ตัดค่าเช่าและค่าไฟล่วงหน้า 3150', 'ambiguous', null],
  ['ขาย 1250 ต้นทุน 450 จ่ายค่าเช่า', 'ambiguous', null],
  ['ขาย 820 ต้นทุน 320 ผ่านบัตรเครดิต', 'ambiguous', null],
  ['ขาย 920 ต้นทุน 500 รับมัดจำ', 'ambiguous', null],
  ['ขาย 370 ต้นทุน 210 ตัวอย่าง', 'ambiguous', null],
  ['ขายของ 3 แพ็ค แพ็คละ 265', 'ambiguous', null],
  ['ขาย 460 พ.ศ. 2567', 'ambiguous', null],
  ['ขายอุปกรณ์เก่า 1550', 'ambiguous', null],
  ['ขายแล้ว 15 ชิ้น รวม 1500', 'ready', { type: 'sale', amount: '1500' }],
  ['ขาย 2,500.- บาท', 'ready', { type: 'sale', amount: '2500' }],
  ['ขาย 390 18:25 น.', 'ready', { type: 'sale', amount: '390' }],
  ['ขาย 650 ๓๐ ธ.ค. ๖๙', 'ready', { type: 'sale', amount: '650', date: '2026-12-30' }],
  ['ขาย 420 ต้นทุน 250 ยังไม่ได้รับเงิน', 'ready', { type: 'sale', payMode: 'credit', amount: '420', cost: '250' }],
  ['ขาย 1450 วันนี้ยังไม่ได้โอน', 'ready', { type: 'sale', payMode: 'credit', amount: '1450' }],
  ['12/12/2569 ขาย 725 รับเงิน 13/12/2569', 'ambiguous', null],
  ['23/09/69 ขายสด 810', 'ambiguous', null],
];

// Precision ceiling alignment check
assert.equal(E.parseBahtToSatang('9999999999999.99').ok, true);
assert.equal(E.parseBahtToSatang('10000000000000.00').ok, false);

for (const [input, expectedStatus, expectDraft] of cases) {
  const res = E.parseQuickText(input);
  assert.equal(res.status, expectedStatus, `Parser mismatch for "${input}": expected ${expectedStatus}, got ${res.status} (${res.message || ''})`);
  if (expectDraft) {
    for (const [k, v] of Object.entries(expectDraft)) {
      assert.equal(res.draft[k], v, `Draft field "${k}" mismatch for "${input}": expected ${v}, got ${res.draft[k]}`);
    }
  }
}

// Selling asset choice must NOT offer bogus other_income option
const sellEq = E.parseQuickText('ขายเครื่องชงกาแฟเก่า 8000');
assert.equal(sellEq.status, 'ambiguous');
assert.equal(sellEq.choices.some((ch) => ch.draft && ch.draft.type === 'other_income'), false, 'Asset sale must not offer other_income');

// Multi-number ambiguous choice carries reparseText
const multiAmb = E.parseQuickText('จ่ายค่าเช่า 10,000 บาท ค่าไฟ 2,000 บาท');
assert.equal(multiAmb.status, 'ambiguous');
assert.ok(multiAmb.choices.some((ch) => ch.reparseText && !ch.draft), 'Multi-number choice must preserve reparseText');

// Batch parser truncation check
const bigBatch = Array.from({ length: 505 }, (_, i) => `ขายของ ${100 + i}`).join('\n');
const bRes = E.parseBatchText(bigBatch);
assert.equal(bRes.totalLines, 505);
assert.equal(bRes.truncated, true);
assert.equal(bRes.lines.length, E.MAX_BATCH_LINES);

// 10. Round 3 Q1-Q173 adverse hold probes + Q174-Q185 controls
const r3HoldProbes = [
  'วันนี้ไม่ขายของ 731', 'ไม่ได้มีการขาย 732', 'ไม่มีการขาย 733', 'เลิกขายไปแล้ว 734',
  'ขายไม่สำเร็จ 735', 'ขายไม่ผ่าน 736', 'ขายล่ม 737', 'ลูกค้าเทยอดขาย 738',
  'ขายบ่ได้ 739', 'ขายบ่ออก 740', 'ยังมิได้ขาย 741', 'มิได้ขาย 742',
  'ห้าม ขาย 743', 'ไม่ ขาย 744', 'อย่าเพิ่งขาย 745', 'ไม่ต้องคีย์ขาย 746',
  'ข้ามบิลขาย 747', 'ลบบิลขาย 748', 'บิลขายซ้ำ 749', 'ทดสอบขาย 750',
  'จำลองขาย 751', 'ขาย 752 ยกเลิกแล้ว', 'ยกเลิกขาย 753', 'ขาย 754 cancelแล้ว',
  'ขาย 755 CANCELED', 'ขาย 756 ยกเลก', 'ขาย 757 voided', 'ขาย 758 ดีลล่ม',
  'ขาย 759 รออนุมัติ', 'ยอดขายคาดไว้ 760', 'ถ้าขายได้ 761', 'งบคาดการณ์ยอดขาย 762',
  'ยอดขายตัวอย่าง 763', 'ตั้งเป้าขาย 764', 'ยอดขายขั้นต่ำ 765',
  'ขาย 766 ลูกค้าจ่ายแค่ครึ่งเดียว', 'ขาย 767 จ่ายมาไม่ครบ', 'ขาย 768 รับโอนบางยอด',
  'ขาย 769 จ่ายงวดแรกแล้ว', 'ขาย 770 ผ่อนรายเดือน', 'ขาย 771 ยังมิได้รับเงิน',
  'ขาย 772 ติดก่อนนะ', 'ขาย 773 ขอแปะไว้ก่อน', 'ขาย 774 เก็บปลายทาง',
  'ขาย 775 COD', 'ขาย 776 pending payment', 'ขาย 777 on credit', 'ขาย 778 paid half',
  'ขาย 779 สดบวกเชื่อ', 'ขาย 780 รับเช็คลงวันที่ล่วงหน้า', 'ขาย 781 เทิร์นเครื่องเก่า',
  'ขาย 782 หักของเก่าแลกใหม่', 'ขาย 783 รูด VISA', 'ขาย 784 เครดิตการ์ด',
  'ขาย 785 เงินยังไม่เข้า', 'ขาย 786 โอนล้มเหลว', 'ขาย 787 สลิปปลอม',
  'ขาย 788 ค้างอีกครึ่ง', 'ขาย 789 ปัดเศษลงสิบบาท', 'ขาย 790 หักโปรแล้วรอลดยอด',
  'ขาย 791 ลดอีกห้าสิบ', 'ขาย 792 แถมส่วนลด', 'ขาย 793 หักค่ารูด',
  'ขาย 794 โอนผิดบัญชี', 'ขาย 795 รับเป็นทองแทนเงินสด',
  'ยอดขาย 796 incl.V.A.T.', 'ขาย 797 ก่อนบวกแว็ต', 'ขาย 798 รวมภาษีขาย',
  'ขาย 799 รวมภาษีมูลค่าเพื่ม', 'ขาย 800 รวมภาษีมูลค่า เพิ่ม', 'ขาย 801 หักภาษี ณ จ่าย',
  'ขาย 802 ถูกหักภาษี', 'ขาย 803 W.H.T.', 'ขาย 804 WHTax', 'ขาย 805 VATincluded',
  'ขาย 806 +VAT7%', 'ขาย 807 หัก ณ. ที่จ่าย', 'ขาย 808 VAT', 'ขาย 809 หัก ณ ที่จ่าย',
  'รับมัดจำ 810 คืนให้ลูกค้าแล้ว', 'คืนยอดรับมัดจำ 811', 'ยกยอดรับมัดจำคืน 812',
  'โอนมัดจำกลับลูกค้า 813', 'คืนค่ามัดจำขายของ 814', 'กลับรายการขาย 815',
  'กลับรายการค่าเช่า 816', 'กลับรายการเงินเดือนค้างจ่าย 817', 'กลับบัญชีดอกเบี้ยค้างจ่าย 818',
  'กลับรายการค่าเสื่อม 819', 'รับคืนของขาย 820', 'ลูกค้าส่งของที่ซื้อกลับ ยอดขาย 821',
  'ขาย 822 chargeback', 'ขาย 823 คืนยอดแล้ว', 'ขาย 824 ลูกค้าตีกลับ',
  'ขาย 825 คืนสตางค์แล้ว', 'ขาย 826 คืนเต็มจำนวน', 'ยอดขาย 827 ย้ายเข้าบัญชีออมทรัพย์ร้าน',
  'โอนยอดขายระหว่างบัญชีร้าน 828', 'ขายที่ดินบริษัท 829', 'ขายอาคารสำนักงานเก่า 830',
  'ขายรถกระบะกิจการ 831', 'ขายเฟอร์นิเจอร์ใช้แล้ว 832', 'ขายทรัพย์สินร้าน 833',
  'ขายโน้ตบุ๊กประจำร้าน 834', 'ขาย 835 trade-in', 'ขาย 836 แลกสินค้า',
  'รับมัดจำ 837 คืนครบแล้ว',
  'ขาย 3 ห่อ ห่อละ 838', 'ขาย 4 ถุง ถุงละ 839', 'ขาย 3 ลัง ลังละ 840',
  'ขาย 7 ชุด ๆ ละ 841', 'ขาย 10 แก้ว @842', 'ขาย 4 ตัว ตัวละ 843',
  'ขาย 8 ใบ เฉลี่ยใบละ 844', 'ขายชิ้นละ 845', 'ขายราคาต่อหน่วย 846',
  'ขาย 847 บาทต่อกิโล', 'ขาย 848 ต่อตัว', 'ขาย 849/ชิ้น',
  'ขาย 850 สตางค์', 'ขาย 851 USD', 'ขาย 852 ดอลลาร์', 'ขาย 853 เยน',
  'ขาย ๕ ร้อยบาท', 'ขาย 1.2Kบาทถ้วน', 'ขาย 856 บวกอีกสิบ', 'ขาย 857 หักคืนยี่สิบ',
  'ซื้อของมาขาย 858 ค่าแรง 160', 'จ่ายค่าเช่า 859 ค่าไฟ 180', 'รับมัดจำ 860 และรับเพิ่ม 30',
  'ขาย เลขออเดอร์ 861', 'ขาย OrderNo862', 'ขาย invoice INV863', 'ขายบิลเลขที่ 864',
  'ขาย ref 865', 'ขายเลขบัญชี 1234567890', 'ขายพร้อมเพย์ 0912345678', 'ขาย โทร 02-111-2222',
  'ขาย รหัสลูกค้า 869', 'ขาย SKU870', 'ขายเลขที่ใบเสร็จ 871', 'ขาย เลขผู้เสียภาษี 1234567890123',
  'ขาย 873 นาฬิกา', 'ขาย 6 โมงเย็น', 'ขาย 2569 ปีนี้',
  'ขาย 876 มะรืนนี้', 'ขาย 877 วานซืน', 'ขาย 878 เดือนหน้า', 'ขาย 879 สัปดาห์ก่อน',
  'ขาย 880 เมื่อคืน', 'ขาย 881 เมื่อเช้าวาน', 'ขาย 882 วันศุกร์หน้า', 'ขาย 883 ปีหน้า',
  'ขาย 884 เดือนที่แล้ว', 'ขาย 885 29/2/2568', 'ขาย 886 31/11/26', 'ขาย 887 11/09/69',
  'ขาย 888 18-09-69', 'ขาย 889 1 ถึง 7 มี.ค. 2569', 'ขาย 890 1/1/2569 ถึง 2/1/2569',
  'ขาย 891 2569-02-29', 'ขาย 892 00/00/2026', 'ขาย 893 29 ก.พ. 69',
  'ขาย 894 ต้นทุน 321 ผ่อนสองงวด', 'ขาย 895 ต้นทุน 220 บาท รับแค่ครึ่งเดียว',
  'ขาย 896 ต้นทุน 123 USD', 'ขาย 897 ต้นทุน 91 โอนพรุ่งนี้', 'ขาย 898 ต้นทุน 90 chargeback',
  'ขาย 899 ต้นทุน 45 VATincluded', 'ขาย 900 ต้นทุน 41 คืนยอดแล้ว', 'ขาย 901 ต้นทุน 350 เมื่อคืน',
  'ขาย 902 ต้นทุน 100 pending', 'ขาย 903 ทุน 120 สดบวกเชื่อ',
];
for (const input of r3HoldProbes) {
  const res = E.parseQuickText(input);
  assert.notEqual(res.status, 'ready', `Round 3 adverse probe must NOT be ready: "${input}" => ${JSON.stringify(res)}`);
}

const r3Controls = [
  ['จ่ายดอกเบี้ยล่วงหน้า 904', { type: 'prepaid', prepaidKind: 'interest', amount: '904' }],
  ['จ่ายค่าเช่าล่วงหน้า 905', { type: 'prepaid', prepaidKind: 'operating', amount: '905' }],
  ['จ่ายเจ้าหนี้การค้า 906', { type: 'pay_ap', payTarget: '2110', amount: '906' }],
  ['จ่ายเจ้าหนี้ค่าโต๊ะ 907', { type: 'pay_ap', payTarget: '2110_equipment', amount: '907' }],
  ['ชำระเจ้าหนี้ค่าซอฟต์แวร์ 908', { type: 'pay_ap', payTarget: '2110_intangible', amount: '908' }],
  ['จ่ายค่าใช้จ่ายค้างจ่าย 909', { type: 'pay_ap', payTarget: '2120', amount: '909' }],
  ['จ่ายดอกเบี้ยค้างจ่าย 910', { type: 'pay_ap', payTarget: '2120_interest', amount: '910' }],
  ['จ่ายภาษีเงินได้ค้างจ่าย 911', { type: 'pay_ap', payTarget: '2130', amount: '911' }],
  ['ขาย 912 17/06/2569', { type: 'sale', amount: '912', date: '2026-06-17' }],
  ['ขาย 913 2026-06-17', { type: 'sale', amount: '913', date: '2026-06-17' }],
  ['ขาย 914 17 มิ.ย. 69', { type: 'sale', amount: '914', date: '2026-06-17' }],
  ['ขายกาแฟสด 915 บาท', { type: 'sale', amount: '915' }],
];
for (const [input, exp] of r3Controls) {
  const res = E.parseQuickText(input);
  assert.equal(res.status, 'ready', `Control failed for "${input}": ${res.status} (${res.message || ''})`);
  for (const [k, v] of Object.entries(exp)) assert.equal(res.draft[k], v, `Control "${input}" field ${k}`);
}

// 11. Round 4 Claude #1 (comma amounts after เดือน/ปี)
const r4CommaCases = [
  ['จ่ายเงินเดือน 12,500', '12500'],
  ['จ่ายเงินเดือน ๑๒,๕๐๐', '12500'],
  ['เงินเดือน 1,234,567', '1234567'],
  ['ค่าเช่าประจำเดือน 7,250', '7250'],
  ['ค่าเน็ตรายเดือน 1,299', '1299'],
  ['30/12/2569 ค่าเช่ารายปี 12,500', '12500'],
  ['30/12/2569 ค่าเช่ารายปี 123456', '123456'],
  ['30/12/2569 ค่าโดเมน 1 ปี 350', '350'],
  ['จ่ายเงินเดือน 25,000', '25000'],
  ['ค่าโปรแกรมรายปี 1200', '1200'],
];
for (const [input, amt] of r4CommaCases) {
  const res = E.parseQuickText(input);
  assert.equal(res.status, 'ready', `Round 4 comma case failed: "${input}" => ${res.status} (${res.message || ''})`);
  assert.equal(res.draft.amount, amt, `Round 4 comma amount mismatch for "${input}": got ${res.draft.amount}`);
}

// Round 4 #4-#13 & #26
assert.equal(E.parseQuickText('ลูกค้าจ่ายล่วงหน้า 5000').draft.type, 'unearned');
assert.notEqual(E.parseQuickText('ลูกค้าจ่ายค่าส่ง 50').draft?.type, 'expense');
assert.notEqual(E.parseQuickText('ลูกค้าจ่ายค่าซ่อม 1500').draft?.type, 'expense');
assert.equal(E.parseQuickText('ผู้เช่าจ่ายค่าเช่า 5000').draft.type, 'other_income');
assert.equal(E.parseQuickText('รับเงินค่าเช่า 5000').draft.type, 'other_income');
assert.equal(E.parseQuickText('รับโอนค่าส่งจากลูกค้า 50').status, 'ambiguous');
assert.equal(E.parseQuickText('ได้ค่าคอมมิชชั่น 3000').status, 'ambiguous');
assert.equal(E.parseQuickText('ธนาคารจ่ายดอกเบี้ย 120').draft.type, 'other_income');
assert.equal(E.parseQuickText('ได้ดอกเบี้ย 120').draft.type, 'other_income');

for (const s of ['จ่ายหนี้เงินกู้ 5000', 'ชำระหนี้เงินกู้ 5000', 'ส่งค่างวดเงินกู้ 3000', 'จ่ายงวดเงินกู้ 3000', 'กู้เงินไม่ผ่าน 50000', 'ยื่นกู้ 500000', 'เพื่อนขอกู้เงิน 5000', 'เพื่อนคืนเงินกู้ 5000']) {
  assert.notEqual(E.parseQuickText(s).status, 'ready', `Loan case must not be ready: ${s}`);
}
for (const s of ['ลูกหนี้ค้างชำระ 5000', 'ลูกหนี้ค้างจ่าย 5000', 'ลูกหนี้ไม่ยอมจ่าย 500', 'ลูกหนี้หนีไม่จ่าย 500', 'ลูกหนี้ผิดนัดชำระ 500', 'ทวงลูกหนี้ให้จ่าย 500', 'ลูกหนี้ขอเลื่อนจ่าย 500']) {
  assert.notEqual(E.parseQuickText(s).status, 'ready', `Unpaid debtor must not be ready: ${s}`);
}
for (const s of ['ลงทุนซื้อตู้แช่ 15000', 'ลงทุนซื้อเตาอบ 20000', 'ลงทุนทำป้ายร้าน 3500', 'ลงทุนโฆษณา 3000', 'ใส่ทุนไปซื้อของ 500', 'ถอนเงินลงทุน 5000', 'เปิดร้านวันแรกได้ 3500']) {
  assert.notEqual(E.parseQuickText(s).status, 'ready', `Capital trap must not be ready: ${s}`);
}

const multiVerb = E.parseQuickText('ซื้อนม 500 ขายกาแฟ 1200');
assert.equal(multiVerb.status, 'ambiguous');
assert.equal(multiVerb.choices.length, 0, 'Multi-verb line must not offer misleading amount buttons (#8)');

for (const s of ['จ่ายเจ้าหนี้บางส่วน 5000', 'จ่ายค่าเช่าบางส่วน 3000', 'จ่ายค่าเช่า 9000 ลดราคาแล้ว', 'จ่ายค่าไฟที่ค้างไว้เป็นเงินสด 5000']) {
  const res = E.parseQuickText(s);
  assert.equal(res.status, 'ambiguous', `Must hold: ${s}`);
  assert.ok(res.choices.length > 0 && res.choices.every((ch) => !ch.draft || ch.draft.type !== 'sale'), `Must not offer sale choices for "${s}" (#9)`);
}
for (const s of ['ซื้อเครื่องชงกาแฟผ่านบัตรเครดิต 30000', 'จ่ายค่าโฆษณาด้วยบัตรเครดิต 3000', 'ซื้อแอร์ผ่อน 10 เดือน 20000']) {
  assert.equal(E.parseQuickText(s).status, 'ambiguous', `Card/instalment purchase must hold (#10): ${s}`);
}
for (const s of ['ดอกเบี้ยค้างรับ 500', 'ค่าเช่าค้างรับ 5000', 'รับคืนภาษีเงินได้ 1500', 'ภาษีเงินได้ค้างรับ 300', 'นำส่งภาษีเงินได้พนักงาน 300']) {
  assert.equal(E.parseQuickText(s).status, 'error', `Accrued income / tax refund must reject (#11): ${s}`);
}
for (const s of ['อุปกรณ์หาย 5000', 'อุปกรณ์เสียหาย 500', 'คอมพิวเตอร์พัง 12000']) {
  assert.equal(E.parseQuickText(s).status, 'ambiguous', `Damaged/lost equipment must hold (#12): ${s}`);
}
assert.equal(E.resolveTwoDigitYear(26).yearCe, 2026, '2-digit year 26 must resolve to 2026 (#13)');
assert.equal(E.resolveTwoDigitYear(69).yearCe, 2026, '2-digit BE year 69 must resolve to 2026');
assert.equal(E.parseQuickText('25 ธ.ค. 26 ขายของ 1200').draft.date, '2026-12-25', '25 ธ.ค. 26 must not become 1983 (#13)');
const incRent = E.parseQuickText('ค่าเช่า 5 ธ.ค. 8000');
assert.equal(incRent.status, 'ambiguous');
assert.equal(incRent.choices[0].draft.amount, '8000');
const incUtil = E.parseQuickText('ค่าไฟ 5 ธ.ค. 2500');
assert.equal(incUtil.status, 'ambiguous');
assert.equal(incUtil.choices[0].draft.amount, '2500');
assert.equal(E.parseQuickText('ค่าเช่า 5000 เดือน ธ.ค.').status, 'ready');
assert.equal(E.parseQuickText('เงินทุน 50000').draft.type, 'invest');
const dmy69 = E.parseQuickText('30/12/69 ขายของ 1200');
assert.equal(dmy69.status, 'ambiguous');
assert.equal(dmy69.choices[0].draft.date, '2026-12-30', 'Short-year choice must preserve 2026-12-30 (#26)');
assert.equal(E.parseQuickText('ขายสด 1000 ขายเชื่อ ต้นทุน 400').status, 'ambiguous', 'Conflicting pay on sale+cost must hold');

// Non-accountant fallback choices: personal withdrawal offers drawings; generic buy never offers sale
const persChoice = E.parseQuickText('เอาเงินส่วนตัวไปใช้ 500');
assert.equal(persChoice.status, 'ambiguous');
assert.equal(persChoice.choices[0].draft.type, 'drawings', 'Personal withdrawal must offer drawings first');
assert.equal(persChoice.choices.some((c) => c.draft && c.draft.type === 'sale'), false);
const buyChoice = E.parseQuickText('ซื้อของ 500');
assert.equal(buyChoice.status, 'ambiguous');
assert.equal(buyChoice.choices.some((c) => c.draft && c.draft.type === 'sale'), false, 'Generic buy must not offer sale');

// Blind non-accountant R2 regressions
const brewBuy = E.parseQuickText('ซื้อกาแฟมาชงขาย 3000');
assert.equal(brewBuy.status, 'ready', 'Buy-to-brew-and-sell must parse cleanly as buy_inventory');
assert.equal(brewBuy.draft.type, 'buy_inventory');
assert.equal(brewBuy.draft.amount, '3000');

const mealPersonal = E.parseQuickText('เอาเงินร้านไปซื้อข้าวกินเอง 120');
assert.equal(mealPersonal.status, 'ambiguous');
assert.equal(mealPersonal.choices[0].draft.type, 'drawings');

const homePersonal = E.parseQuickText('ซื้อของเข้าบ้าน 300');
assert.equal(homePersonal.status, 'ambiguous');
assert.equal(homePersonal.choices[0].draft.type, 'drawings');

const borrowMom = E.parseQuickText('ยืมเงินแม่มาหมุน 10000');
assert.equal(borrowMom.status, 'ambiguous');
assert.equal(borrowMom.choices[0].draft.type, 'loan');

const transferSave = E.parseQuickText('โอนเงินจากบัญชีร้านไปออม 5000');
assert.equal(transferSave.status, 'ambiguous');
assert.ok(transferSave.message.includes('ไม่ต้องลงเพิ่ม'));
assert.equal(transferSave.choices[0].draft.type, 'drawings');

const custUnpaid = E.parseQuickText('ลูกค้าสั่งเค้กไว้ยังไม่จ่าย 900');
assert.equal(custUnpaid.status, 'ambiguous');
assert.equal(custUnpaid.choices[0].draft.type, 'sale');
assert.equal(custUnpaid.choices[0].draft.payMode, 'credit');

const payIce = E.parseQuickText('จ่ายค่าน้ำแข็งไป 200');
assert.equal(payIce.status, 'ready');
assert.equal(payIce.draft.type, 'expense');
assert.equal(payIce.draft.expenseCode, '5270');

const yestSale = E.parseQuickText('เมื่อวานขายได้ 800 ลืมลง');
assert.equal(yestSale.status, 'ambiguous');
assert.equal(yestSale.prefill.amount, '800');
assert.equal(yestSale.prefill.relativeOffsetDays, -1);
assert.equal(yestSale.prefill.type, 'sale');
assert.equal(yestSale.prefill.note, 'เมื่อวานขายได้ 800 ลืมลง');

const custTransfer = E.parseQuickText('ลูกค้าโอนค่ากาแฟ 450');
assert.equal(custTransfer.status, 'ambiguous');
assert.equal(custTransfer.choices.some((c) => /\b4100\b|\b1120\b/.test(c.label)), false, 'Keep account codes out of plain-Thai choices');

// Blind non-accountant R3 regressions
const custDeposit = E.parseQuickText('ลูกค้าจ่ายมัดจำทำเค้กวันเกิด 500');
assert.equal(custDeposit.status, 'ready', 'Customer paying deposit must be unearned revenue');
assert.equal(custDeposit.draft.type, 'unearned');
assert.equal(custDeposit.draft.amount, '500');

const tuitionWithdraw = E.parseQuickText('ถอนเงินไปจ่ายค่าเทอมลูก 4000');
assert.equal(tuitionWithdraw.status, 'ambiguous');
assert.equal(tuitionWithdraw.choices[0].draft.type, 'drawings');

const boxPack = E.parseQuickText('ซื้อกล่องพัสดุมาแพ็กขาย 350');
assert.equal(boxPack.status, 'ambiguous', 'Packaging supplies must ask expense vs inventory');
assert.equal(boxPack.choices.some((c) => c.draft && c.draft.type === 'expense'), true);
assert.equal(boxPack.choices.some((c) => c.draft && c.draft.type === 'buy_inventory'), true);

// Blind non-accountant R4 regressions
assert.equal(E.parseQuickText('จ่ายค่าแก๊ส 480').status, 'ready');
assert.equal(E.parseQuickText('จ่ายค่าลูกจ้างล้างจาน 350').draft.expenseCode, '5220');
assert.equal(E.parseQuickText('จ่ายค่าถุงร้อนใส่แกง 120').draft.expenseCode, '5270');
assert.equal(E.parseQuickText('ลูกค้าติดไว้ก่อน 180').status, 'ready');
assert.equal(E.parseQuickText('ลูกค้าติดไว้ก่อน 180').draft.payMode, 'credit');
const ppSale = E.parseQuickText('ลูกค้าจ่ายผ่านพร้อมเพย์ค่ากับข้าว 650');
assert.equal(ppSale.status, 'ambiguous');
assert.equal(ppSale.choices.some((c) => /\b4100\b|\b4200\b|\b2140\b/.test(c.label)), false);

// Blind non-accountant R5 regression
const laundryRev = E.parseQuickText('รับซักผ้าได้วันนี้ 1400');
assert.equal(laundryRev.status, 'ambiguous');
assert.equal(laundryRev.choices[0].draft.type, 'sale');
assert.equal(laundryRev.choices.some((c) => c.draft && c.draft.type === 'expense'), false);

// Unseeded blind R6 regressions (florist shop)
const creditShop = E.parseQuickText('สั่งกระดาษห่อช่อกับริบบิ้น ติดร้านไว้ก่อน 2400');
assert.equal(creditShop.status, 'ambiguous');
assert.equal(creditShop.choices.every((c) => c.draft.payMode === 'credit'), true, 'ติดร้านไว้ก่อน must be credit');
assert.equal(creditShop.choices.some((c) => c.label.includes('เชื่อ/ค้าง')), true);

const personalOpen = E.parseQuickText('เอาเงินส่วนตัวลงเปิดร้านดอกไม้ 80000');
assert.equal(personalOpen.status, 'ready');
assert.equal(personalOpen.draft.type, 'invest');
assert.equal(personalOpen.draft.amount, '80000');

const repayBorrow = E.parseQuickText('คืนเงินที่ยืมน้า 5000');
assert.equal(repayBorrow.status, 'ready');
assert.equal(repayBorrow.draft.type, 'repay_loan');
assert.equal(repayBorrow.draft.amount, '5000');

const custDepBare = E.parseQuickText('ลูกค้ามัดจำช่อรับปริญญา 1000');
assert.equal(custDepBare.status, 'ready');
assert.equal(custDepBare.draft.type, 'unearned');
assert.equal(custDepBare.draft.amount, '1000');

// Unseeded blind R7 regressions (pet shop)
const repayAunt = E.parseQuickText('คืนเงินน้าบางส่วน 5000');
assert.equal(repayAunt.status, 'ambiguous');
assert.equal(repayAunt.choices[0].draft.type, 'repay_loan');
const repairClip = E.parseQuickText('ซ่อมปัตตาเลี่ยนตัดขน 600');
assert.equal(repairClip.status, 'ambiguous');
assert.equal(repairClip.choices.some((c) => c.draft && c.draft.type === 'sale'), false);
const orderFoodCr = E.parseQuickText('สั่งอาหารหมาร้านส่งมาลง ค้างจ่าย 12000');
assert.equal(orderFoodCr.status, 'ambiguous');
assert.equal(orderFoodCr.choices.some((c) => c.draft && c.draft.type === 'sale'), false);
assert.equal(orderFoodCr.choices.every((c) => c.draft.payMode === 'credit'), true);
const refundPrefill = E.parseQuickText('คืนเงินให้ลูกค้าจากยอดขาย 399');
assert.equal(refundPrefill.status, 'error');
assert.equal(refundPrefill.prefill.amount, '399');

// Unseeded blind R8 regressions (bubble tea shop)
const floorSale = E.parseQuickText('ขายน้ำให้ออฟฟิศชั้น3 ติดไว้ก่อน 620');
assert.equal(floorSale.status, 'ready', 'ชั้น3 must not be parsed as 3 baht');
assert.equal(floorSale.draft.amount, '620');
assert.equal(floorSale.draft.payMode, 'credit');
const floorAr = E.parseQuickText('ลูกค้าชั้น3 จ่ายเงินที่ติดไว้ 620 โอน');
assert.equal(floorAr.status, 'ambiguous');
assert.equal(floorAr.choices.some((c) => c.draft && c.draft.type === 'collect_ar'), true, 'Must offer collect_ar');
const buyPearl = E.parseQuickText('ซื้อไข่มุกกับใบชา 1200 จ่ายเงินสด');
assert.equal(buyPearl.status, 'ambiguous');
assert.equal(buyPearl.choices[0].draft.type, 'buy_inventory');
assert.equal(buyPearl.choices.some((c) => c.draft && c.draft.type === 'drawings'), false);

// Unseeded blind R9 regressions (nail salon)
const wipeTable = E.parseQuickText('ซื้อทิชชู่กับแอลกอฮอล์เช็ดโต๊ะ 280');
assert.equal(wipeTable.status, 'ambiguous', 'Cleaning supplies mentioning โต๊ะ must not auto-book as equipment');
assert.equal(wipeTable.choices.some((c) => c.draft && c.draft.type === 'buy_equipment'), true);
const arPaid = E.parseQuickText('ลูกค้าที่ค้างไว้โอนมาแล้ว 850');
assert.equal(arPaid.status, 'ambiguous');
assert.equal(arPaid.message, 'เลือกรายการรับเงิน:');
assert.equal(arPaid.choices.some((c) => c.draft && c.draft.type === 'sale' && c.draft.payMode === 'credit'), false);

// Codex blind usability regressions (flower shop)
const auntRepay = E.parseQuickText('พี่อ้อยโอนจ่ายหนี้เก่ามา 600');
assert.equal(auntRepay.status, 'ambiguous');
assert.equal(auntRepay.message, 'ใครจ่ายให้ใคร? เลือกรายการที่ต้องการ:');
assert.equal(auntRepay.choices[0].draft.type, 'collect_ar');
assert.equal(auntRepay.choices.some((c) => c.draft && c.draft.type === 'pay_ap'), true);
assert.equal(auntRepay.choices.some((c) => c.draft && c.draft.type === 'repay_loan'), true);
const revCollect = E.parseQuickText('รับชำระหนี้จากลูกค้า 600');
assert.equal(revCollect.status, 'ready');
assert.equal(revCollect.draft.type, 'collect_ar');
assert.equal(revCollect.draft.amount, '600');

// 12. Engine chronological sort (#17), intraday cash warning (#18), per-target AP warning (#19)
const chronoNeg = E.computeLedger([
  { id: 'c1', date: '2026-12-30', type: 'buy_inventory', amountSatang: 30000, payMode: 'cash', note: 'late buy' },
  { id: 'c2', date: '2026-12-02', type: 'sale', amountSatang: 50000, costSatang: 20000, payMode: 'cash', note: 'early sale' },
]);
assert.equal(chronoNeg.journal[0].date, '2026-12-02', 'Journal must sort chronologically (#17)');
assert.ok(chronoNeg.warnings.some((w) => w.includes('สินค้าคงเหลือเคยติดลบ')), 'Chronological sort must catch early negative stock (#17)');
assert.equal(chronoNeg.period.start, '2026-12-02');
assert.equal(chronoNeg.period.end, '2026-12-30');

const intradayNegCash = E.computeLedger([
  { id: 'ic1', date: '2026-12-01', type: 'buy_inventory', amountSatang: 500000, payMode: 'cash', note: 'buy before invest' },
  { id: 'ic2', date: '2026-12-05', type: 'invest', amountSatang: 1000000, payMode: 'cash', note: 'later invest' },
]);
assert.equal(intradayNegCash.balanceSheet.cash, 500000);
assert.ok(intradayNegCash.warnings.some((w) => w.includes('เงินสดเคยติดลบ')), 'Must catch intraday negative cash (#18)');

const chronoOk = E.computeLedger([
  { id: 'k1', date: '2026-12-30', type: 'sale', amountSatang: 50000, costSatang: 20000, payMode: 'cash', note: 'later sale' },
  { id: 'k2', date: '2026-12-29', type: 'buy_inventory', amountSatang: 30000, payMode: 'cash', note: 'earlier buy' },
]);
assert.equal(chronoOk.warnings.some((w) => w.includes('สินค้าคงเหลือ')), false, 'Earlier restock must prevent false stock warning (#17)');

const mismatchAp = E.computeLedger([
  { id: 'a1', date: '2026-12-01', type: 'invest', amountSatang: 10000000, payMode: 'cash', note: 'cap' },
  { id: 'a2', date: '2026-12-02', type: 'buy_equipment', amountSatang: 6000000, payMode: 'credit', note: 'eq cr' },
  { id: 'a3', date: '2026-12-03', type: 'pay_ap', payTarget: '2110', amountSatang: 6000000, payMode: 'cash', note: 'wrong target' },
]);
assert.ok(mismatchAp.warnings.some((w) => w.includes('เจ้าหนี้การค้า') && w.includes('เกินยอดค้างชำระ')), 'Must warn when paying wrong AP target (#19)');

console.log(JSON.stringify({
  engineTests: 'PASS',
  accounts: E.ACCOUNTS.length,
  eventTypes: E.EVENT_TYPES.length,
  payTargets: E.PAY_TARGETS.length,
  parserCases: cases.length + r3HoldProbes.length + r3Controls.length + r4CommaCases.length,
  overflowGuard: true,
}, null, 2));
