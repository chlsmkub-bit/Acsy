/* Acsy: double-entry accounting engine. Integer satang (1 THB = 100 satang). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LedgerEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ACCOUNTS = [
    // Assets (9)
    { code: '1100', name: 'เงินสดและธนาคาร', en: 'Cash & Bank', group: 'asset', sub: 'current', normal: 'dr' },
    { code: '1120', name: 'ลูกหนี้การค้า', en: 'Accounts Receivable', group: 'asset', sub: 'current', normal: 'dr' },
    { code: '1125', name: 'ค่าเผื่อหนี้สงสัยจะสูญ', en: 'Allowance for Doubtful Accounts', group: 'asset', sub: 'current_contra', normal: 'cr' },
    { code: '1130', name: 'สินค้าคงเหลือ', en: 'Inventory', group: 'asset', sub: 'current', normal: 'dr' },
    { code: '1140', name: 'ค่าใช้จ่ายจ่ายล่วงหน้า', en: 'Prepaid Expenses', group: 'asset', sub: 'current', normal: 'dr' },
    { code: '1210', name: 'อุปกรณ์และเครื่องมือ', en: 'Equipment', group: 'asset', sub: 'noncurrent', normal: 'dr' },
    { code: '1215', name: 'ค่าเสื่อมราคาสะสม', en: 'Accumulated Depreciation', group: 'asset', sub: 'noncurrent_contra', normal: 'cr' },
    { code: '1220', name: 'สินทรัพย์ไม่มีตัวตน', en: 'Intangible Assets', group: 'asset', sub: 'noncurrent', normal: 'dr' },
    { code: '1225', name: 'ค่าตัดจำหน่ายสะสม', en: 'Accumulated Amortization', group: 'asset', sub: 'noncurrent_contra', normal: 'cr' },
    // Liabilities (5)
    { code: '2110', name: 'เจ้าหนี้การค้า', en: 'Accounts Payable', group: 'liability', sub: 'current', normal: 'cr' },
    { code: '2120', name: 'ค่าใช้จ่ายค้างจ่าย', en: 'Accrued Expenses', group: 'liability', sub: 'current', normal: 'cr' },
    { code: '2130', name: 'ภาษีเงินได้ค้างจ่าย', en: 'Income Tax Payable', group: 'liability', sub: 'current', normal: 'cr' },
    { code: '2140', name: 'รายได้รับล่วงหน้า', en: 'Unearned Revenue', group: 'liability', sub: 'current', normal: 'cr' },
    { code: '2210', name: 'เงินกู้ยืมระยะยาว', en: 'Long-term Loan', group: 'liability', sub: 'noncurrent', normal: 'cr' },
    // Equity (2)
    { code: '3100', name: 'ทุนเจ้าของ', en: 'Owner Capital', group: 'equity', sub: 'capital', normal: 'cr' },
    { code: '3200', name: 'เงินถอนใช้ส่วนตัว', en: 'Owner Drawings', group: 'equity', sub: 'drawings', normal: 'dr' },
    // Revenue (2)
    { code: '4100', name: 'รายได้จากการขาย', en: 'Sales Revenue', group: 'revenue', sub: 'operating', normal: 'cr' },
    { code: '4200', name: 'รายได้อื่น', en: 'Other Income', group: 'revenue', sub: 'other', normal: 'cr' },
    // Expenses & Tax (13)
    { code: '5100', name: 'ต้นทุนขาย', en: 'Cost of Goods Sold', group: 'expense', sub: 'cogs', normal: 'dr' },
    { code: '5210', name: 'ค่าเช่าและสถานที่', en: 'Rent Expense', group: 'expense', sub: 'opex', normal: 'dr' },
    { code: '5220', name: 'ค่าจ้าง/เงินเดือน', en: 'Salaries & Wages', group: 'expense', sub: 'opex', normal: 'dr' },
    { code: '5230', name: 'ค่าน้ำและค่าไฟ', en: 'Utilities Expense', group: 'expense', sub: 'opex', normal: 'dr' },
    { code: '5240', name: 'ค่าอินเทอร์เน็ต/ซอฟต์แวร์', en: 'Internet & Software', group: 'expense', sub: 'opex', normal: 'dr' },
    { code: '5250', name: 'ค่าโฆษณา/การตลาด', en: 'Advertising & Marketing', group: 'expense', sub: 'opex', normal: 'dr' },
    { code: '5260', name: 'ค่าขนส่ง/เดินทาง', en: 'Shipping & Travel', group: 'expense', sub: 'opex', normal: 'dr' },
    { code: '5270', name: 'ค่าใช้จ่ายดำเนินงานอื่น', en: 'Other Operating Expenses', group: 'expense', sub: 'opex', normal: 'dr' },
    { code: '5280', name: 'ค่าเสื่อมราคา', en: 'Depreciation Expense', group: 'expense', sub: 'opex_noncash', normal: 'dr' },
    { code: '5285', name: 'ค่าตัดจำหน่าย', en: 'Amortization Expense', group: 'expense', sub: 'opex_noncash', normal: 'dr' },
    { code: '5290', name: 'หนี้สงสัยจะสูญ', en: 'Bad Debt Expense', group: 'expense', sub: 'opex_noncash', normal: 'dr' },
    { code: '5310', name: 'ดอกเบี้ยจ่าย', en: 'Interest Expense', group: 'expense', sub: 'finance', normal: 'dr' },
    { code: '5410', name: 'ภาษีเงินได้', en: 'Income Tax Expense', group: 'expense', sub: 'tax', normal: 'dr' },
  ];

  const CORE_ACCOUNT_CODES = [
    '1100', '1120', '1130', '1210',
    '2110', '2120', '2210',
    '3100', '3200',
    '4100', '5100', '5210', '5220', '5230', '5310',
  ];

  const ACCOUNT_MAP = Object.create(null);
  for (const a of ACCOUNTS) ACCOUNT_MAP[a.code] = a;

  const EVENT_TYPES = [
    { id: 'invest', label: 'ลงเงินเปิดร้าน', hint: 'เงินเราใส่เพิ่มเข้ากิจการ', payModes: [], needsCost: false, defaultNote: 'เจ้าของลงทุนเพิ่ม' },
    { id: 'sale', label: 'ขายของ', hint: 'ขายสินค้า/บริการ', payModes: ['cash', 'credit'], cashLabel: 'รับเงินเลย', creditLabel: 'ลูกค้าติดไว้ก่อน', needsCost: true, defaultNote: 'ขายสินค้า' },
    { id: 'buy_inventory', label: 'ซื้อของมาขาย', hint: 'เก็บเข้าสต็อก ยังไม่เป็นค่าใช้จ่าย', payModes: ['cash', 'credit'], cashLabel: 'จ่ายเงินเลย', creditLabel: 'ติดเจ้าหนี้ไว้', needsCost: false, defaultNote: 'ซื้อสินค้าเข้าสต็อก' },
    { id: 'expense', label: 'จ่ายค่าใช้จ่าย', hint: 'ค่าเช่า เงินเดือน น้ำไฟ โฆษณา ดอกเบี้ย', payModes: ['cash', 'credit'], cashLabel: 'จ่ายเงินเลย', creditLabel: 'ค้างจ่ายไว้ก่อน', needsCost: false, hasSubType: true, defaultNote: 'ค่าใช้จ่ายดำเนินงาน' },
    { id: 'collect_ar', label: 'รับเงินจากลูกหนี้', hint: 'ลูกค้าจ่ายหนี้ที่ติดไว้', payModes: [], needsCost: false, defaultNote: 'รับชำระลูกหนี้' },
    { id: 'pay_ap', label: 'จ่ายเงินเจ้าหนี้/ค้างจ่าย', hint: 'จ่ายบิล หนี้การค้า ค่าอุปกรณ์ ดอกเบี้ย หรือภาษีค้างจ่าย', payModes: [], needsCost: false, hasPayTarget: true, defaultNote: 'จ่ายชำระหนี้' },
    { id: 'buy_equipment', label: 'ซื้ออุปกรณ์ร้าน', hint: 'เครื่องจักร โต๊ะ คอมพิวเตอร์', payModes: ['cash', 'credit'], cashLabel: 'จ่ายเงินเลย', creditLabel: 'ติดเจ้าหนี้ไว้', needsCost: false, defaultNote: 'ซื้ออุปกรณ์' },
    { id: 'loan', label: 'กู้เงินธนาคาร', hint: 'เงินเข้าแต่มีหนี้เพิ่ม', payModes: [], needsCost: false, defaultNote: 'รับเงินกู้' },
    { id: 'repay_loan', label: 'คืนเงินต้นกู้', hint: 'ลดเงินสดและลดหนี้กู้', payModes: [], needsCost: false, defaultNote: 'ชำระคืนเงินต้นกู้' },
    { id: 'drawings', label: 'เจ้าของถอนเงินใช้', hint: 'ไม่ใช่ค่าใช้จ่ายร้าน แต่ลดทุน', payModes: [], needsCost: false, defaultNote: 'เจ้าของถอนเงินสด' },
    // Extended standard accounting & adjusting entries
    { id: 'other_income', label: 'รับรายได้อื่น', hint: 'ดอกเบี้ยรับ ค่าเช่ารับ ไม่ใช่ขายหลัก', payModes: [], needsCost: false, defaultNote: 'รายได้อื่น' },
    { id: 'prepaid', label: 'จ่ายค่าใช้จ่ายล่วงหน้า', hint: 'เช่น ค่าเช่า ประกัน หรือดอกเบี้ยจ่ายล่วงหน้า', payModes: [], needsCost: false, hasPrepaidKind: true, defaultNote: 'ค่าใช้จ่ายจ่ายล่วงหน้า' },
    { id: 'use_prepaid', label: 'ตัดค่าใช้จ่ายล่วงหน้า', hint: 'ทยอยรับรู้เป็นค่าใช้จ่ายของงวดนี้ (ไม่ใช้เงินสด)', payModes: [], needsCost: false, hasSubType: true, defaultNote: 'ตัดจ่ายล่วงหน้า' },
    { id: 'unearned', label: 'รับเงินมัดจำ/ล่วงหน้า', hint: 'ลูกค้าจ่ายก่อน ยังไม่ส่งของ (เป็นหนี้สิน)', payModes: [], needsCost: false, defaultNote: 'รับเงินมัดจำจากลูกค้า' },
    { id: 'earn_unearned', label: 'ส่งมอบงานที่รับมัดจำ', hint: 'รับรู้รายได้รับล่วงหน้าเป็นรายได้ (ไม่ใช้เงินสด)', payModes: [], needsCost: true, defaultNote: 'รับรู้รายได้จากมัดจำ' },
    { id: 'buy_intangible', label: 'ซื้อสินทรัพย์ไม่มีตัวตน', hint: 'ลิขสิทธิ์ สิทธิบัตร เครื่องหมายการค้า ซอฟต์แวร์', payModes: ['cash', 'credit'], cashLabel: 'จ่ายเงินเลย', creditLabel: 'ติดเจ้าหนี้ไว้', needsCost: false, defaultNote: 'ซื้อสินทรัพย์ไม่มีตัวตน' },
    { id: 'adjust_noncash', label: 'ปรับปรุงปลายงวด (ไม่ใช้เงินสด)', hint: 'ค่าเสื่อมราคา ค่าตัดจำหน่าย หนี้สงสัยจะสูญ', payModes: [], needsCost: false, hasAdjustType: true, defaultNote: 'รายการปรับปรุงปลายงวด' },
    { id: 'income_tax', label: 'บันทึกภาษีเงินได้', hint: 'กรอกยอดตามโจทย์ ไม่คำนวณกฎหมายภาษี', payModes: ['cash', 'credit'], cashLabel: 'จ่ายภาษีเลย', creditLabel: 'ตั้งค้างจ่ายไว้', needsCost: false, defaultNote: 'ภาษีเงินได้' },
  ];

  const EVENT_TYPE_MAP = Object.create(null);
  for (const t of EVENT_TYPES) EVENT_TYPE_MAP[t.id] = t;

  const NONCASH_EVENT_TYPES = ['use_prepaid', 'earn_unearned', 'adjust_noncash'];

  const EXPENSE_KINDS = [
    { code: '5210', label: 'ค่าเช่า' },
    { code: '5220', label: 'เงินเดือน' },
    { code: '5230', label: 'ค่าน้ำ-ค่าไฟ' },
    { code: '5240', label: 'อินเทอร์เน็ต/ซอฟต์แวร์' },
    { code: '5250', label: 'โฆษณา/การตลาด' },
    { code: '5260', label: 'ขนส่ง/เดินทาง' },
    { code: '5270', label: 'ค่าใช้จ่ายดำเนินงานอื่น' },
    { code: '5310', label: 'ดอกเบี้ยจ่าย' },
  ];

  const ALLOWED_EXPENSE_CODES = EXPENSE_KINDS.map((k) => k.code);

  const PAY_TARGETS = [
    { value: '2110', account: '2110', cfGroup: 'operating', cfCat: 'op_suppliers', label: 'เจ้าหนี้การค้า (สินค้า/วัตถุดิบ)', hint: 'จ่ายหนี้ค่าสินค้าที่ซื้อเชื่อไว้' },
    { value: '2110_equipment', account: '2110', cfGroup: 'investing', cfCat: 'inv_equipment', label: 'เจ้าหนี้ซื้ออุปกรณ์', hint: 'จ่ายค่าอุปกรณ์ที่ซื้อเชื่อไว้ (กระแสเงินสดลงทุน)' },
    { value: '2110_intangible', account: '2110', cfGroup: 'investing', cfCat: 'inv_intangible', label: 'เจ้าหนี้ซื้อสินทรัพย์ไม่มีตัวตน', hint: 'จ่ายค่าลิขสิทธิ์/ซอฟต์แวร์ที่ซื้อเชื่อไว้ (ลงทุน)' },
    { value: '2120', account: '2120', cfGroup: 'operating', cfCat: 'op_expenses', label: 'ค่าใช้จ่ายค้างจ่าย', hint: 'ค่าเช่า/เงินเดือน/ค่าน้ำไฟที่ค้างไว้' },
    { value: '2120_interest', account: '2120', cfGroup: 'operating', cfCat: 'op_interest', label: 'ดอกเบี้ยค้างจ่าย', hint: 'จ่ายดอกเบี้ยที่ตั้งค้างจ่ายไว้ (ดอกเบี้ยจ่ายใน CF)' },
    { value: '2130', account: '2130', cfGroup: 'operating', cfCat: 'op_tax', label: 'ภาษีเงินได้ค้างจ่าย', hint: 'ภาษีเงินได้ที่ตั้งค้างจ่ายไว้' },
  ];

  const PAY_TARGET_MAP = Object.create(null);
  for (const pt of PAY_TARGETS) PAY_TARGET_MAP[pt.value] = pt;

  const ADJUST_KINDS = [
    { id: 'depreciation', label: 'ค่าเสื่อมราคาอุปกรณ์', hint: 'Dr. ค่าเสื่อมราคา / Cr. ค่าเสื่อมราคาสะสม', drCode: '5280', crCode: '1215' },
    { id: 'amortization', label: 'ค่าตัดจำหน่ายสินทรัพย์ไม่มีตัวตน', hint: 'Dr. ค่าตัดจำหน่าย / Cr. ค่าตัดจำหน่ายสะสม', drCode: '5285', crCode: '1225' },
    { id: 'bad_debt', label: 'ตั้งค่าเผื่อหนี้สงสัยจะสูญ', hint: 'Dr. หนี้สงสัยจะสูญ / Cr. ค่าเผื่อหนี้สงสัยจะสูญ', drCode: '5290', crCode: '1125' },
  ];

  const ADJUST_KIND_MAP = Object.create(null);
  for (const ak of ADJUST_KINDS) ADJUST_KIND_MAP[ak.id] = ak;

  const PREPAID_KINDS = [
    { id: 'operating', label: 'ค่าใช้จ่ายดำเนินงานล่วงหน้า', hint: 'ค่าเช่า ประกัน โฆษณา (กระแสเงินสดค่าใช้จ่าย)', cfCat: 'op_expenses' },
    { id: 'interest', label: 'ดอกเบี้ยจ่ายล่วงหน้า', hint: 'จ่ายดอกเบี้ยล่วงหน้า (กระแสเงินสดจ่ายดอกเบี้ย)', cfCat: 'op_interest' },
  ];

  const PREPAID_KIND_MAP = Object.create(null);
  for (const pk of PREPAID_KINDS) PREPAID_KIND_MAP[pk.id] = pk;

  const CF_CAT_KEYS = [
    'op_customers', 'op_other_in', 'op_suppliers', 'op_expenses', 'op_interest', 'op_tax',
    'inv_equipment', 'inv_intangible',
    'fin_invest', 'fin_loan_in', 'fin_loan_out', 'fin_drawings',
  ];

  const SAMPLE_EVENTS = [
    { id: 'e1', date: '2026-12-01', type: 'invest', amountSatang: 10000000, payMode: 'cash', note: 'ลงเงินเปิดร้านกาแฟ' },
    { id: 'e2', date: '2026-12-02', type: 'loan', amountSatang: 5000000, payMode: 'cash', note: 'กู้ธนาคารเสริมสภาพคล่อง' },
    { id: 'e3', date: '2026-12-03', type: 'buy_equipment', amountSatang: 6000000, payMode: 'cash', note: 'ซื้อเครื่องชงกาแฟและเคาน์เตอร์' },
    { id: 'e4', date: '2026-12-04', type: 'buy_inventory', amountSatang: 2500000, payMode: 'credit', note: 'สั่งเมล็ดกาแฟและนม (เครดิต 30 วัน)' },
    { id: 'e5', date: '2026-12-08', type: 'sale', amountSatang: 3200000, costSatang: 1200000, payMode: 'cash', note: 'ขายหน้าร้านสัปดาห์แรก' },
    { id: 'e6', date: '2026-12-12', type: 'sale', amountSatang: 1800000, costSatang: 700000, payMode: 'credit', note: 'ขายเลี้ยงบริษัท (วางบิล)' },
    { id: 'e7', date: '2026-12-15', type: 'expense', expenseCode: '5210', amountSatang: 1200000, payMode: 'cash', note: 'จ่ายค่าเช่าหน้าร้าน' },
    { id: 'e8', date: '2026-12-18', type: 'collect_ar', amountSatang: 1000000, payMode: 'cash', note: 'บริษัทลูกค้าโอนชำระบางส่วน' },
    { id: 'e9', date: '2026-12-20', type: 'pay_ap', payTarget: '2110', amountSatang: 1500000, payMode: 'cash', note: 'จ่ายค่าเมล็ดกาแฟบางส่วน' },
    { id: 'e10', date: '2026-12-25', type: 'expense', expenseCode: '5310', amountSatang: 25000, payMode: 'cash', note: 'จ่ายดอกเบี้ยเงินกู้เดือนแรก' },
  ];

  const THAI_MONTH_MAP = {
    'ม.ค.': 1, 'มกราคม': 1, 'ม.ค': 1,
    'ก.พ.': 2, 'กุมภาพันธ์': 2, 'ก.พ': 2,
    'มี.ค.': 3, 'มีนาคม': 3, 'มี.ค': 3,
    'เม.ย.': 4, 'เมษายน': 4, 'เม.ย': 4,
    'พ.ค.': 5, 'พฤษภาคม': 5, 'พ.ค': 5,
    'มิ.ย.': 6, 'มิถุนายน': 6, 'มิ.ย': 6,
    'ก.ค.': 7, 'กรกฎาคม': 7, 'ก.ค': 7,
    'ส.ค.': 8, 'สิงหาคม': 8, 'ส.ค': 8,
    'ก.ย.': 9, 'กันยายน': 9, 'ก.ย': 9,
    'ต.ค.': 10, 'ตุลาคม': 10, 'ต.ค': 10,
    'พ.ย.': 11, 'พฤศจิกายน': 11, 'พ.ย': 11,
    'ธ.ค.': 12, 'ธันวาคม': 12, 'ธ.ค': 12,
  };
  const THAI_MONTH_PATTERN = 'มกราคม|กุมภาพันธ์|มีนาคม|เมษายน|พฤษภาคม|มิถุนายน|กรกฎาคม|สิงหาคม|กันยายน|ตุลาคม|พฤศจิกายน|ธันวาคม|ม\\.ค\\.?|ก\\.พ\\.?|มี\\.ค\\.?|เม\\.ย\\.?|พ\\.ค\\.?|มิ\\.ย\\.?|ก\\.ค\\.?|ส\\.ค\\.?|ก\\.ย\\.?|ต\\.ค\\.?|พ\\.ย\\.?|ธ\\.ค\\.?';

  /** Convert Thai digits (๐-๙) to ASCII digits (0-9). */
  function normalizeThaiDigits(str) {
    return String(str == null ? '' : str).replace(/[๐-๙]/g, (ch) => String(ch.charCodeAt(0) - 0x0E50));
  }

  function makeValidIso(yearCe, month, day) {
    if (!Number.isInteger(yearCe) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
    if (yearCe < 1900 || yearCe > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return null;
    const probe = new Date(Date.UTC(yearCe, month - 1, day));
    if (probe.getUTCFullYear() !== yearCe || probe.getUTCMonth() + 1 !== month || probe.getUTCDate() !== day) {
      return null;
    }
    return `${yearCe}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  /** Validate strict ISO calendar date (YYYY-MM-DD). Rejects non-ISO or impossible dates. */
  function parseValidIsoDate(raw) {
    const s = normalizeThaiDigits(raw).trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return { ok: false, error: 'วันที่ต้องอยู่ในรูปแบบ YYYY-MM-DD' };
    const iso = makeValidIso(Number(m[1]), Number(m[2]), Number(m[3]));
    if (!iso) return { ok: false, error: 'วันที่ไม่ถูกต้องตามปฏิทิน' };
    return { ok: true, iso };
  }

  /** Resolve a 2-digit year (00-99) preferring whichever of BE (25xx) or CE (20xx) is within 10 years of today. */
  function resolveTwoDigitYear(yy) {
    const n = Number(yy);
    const nowCe = new Date().getFullYear();
    const beCe = (2500 + n) - 543;
    const ce = 2000 + n;
    const distBe = Math.abs(beCe - nowCe);
    const distCe = Math.abs(ce - nowCe);
    if (distBe <= 10 && distCe > 10) return { yearCe: beCe, isBe: true };
    if (distCe <= 10 && distBe > 10) return { yearCe: ce, isBe: false };
    return { yearCe: beCe, isBe: true };
  }

  /** Extract a validated full calendar date (ISO, DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, DD/MM/YY, or Thai month) from text. */
  function extractCalendarDate(raw) {
    const norm = normalizeThaiDigits(raw);
    const reIso = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/;
    const mIso = reIso.exec(norm);
    if (mIso) {
      const y = Number(mIso[1]);
      const yCe = y >= 2400 ? y - 543 : y;
      const iso = makeValidIso(yCe, Number(mIso[2]), Number(mIso[3]));
      if (!iso) return { ok: false, error: 'วันที่ไม่ถูกต้องตามปฏิทิน (' + mIso[0] + ')' };
      return { ok: true, iso, stripped: norm.replace(mIso[0], ' ') };
    }

    const reDmy = /\b(\d{1,2})([/\-.])(\d{1,2})\2(\d{4})\b/;
    const mDmy = reDmy.exec(norm);
    if (mDmy) {
      const y = Number(mDmy[4]);
      const yCe = y >= 2400 ? y - 543 : y;
      const iso = makeValidIso(yCe, Number(mDmy[3]), Number(mDmy[1]));
      if (!iso) return { ok: false, error: 'วันที่ไม่ถูกต้องตามปฏิทิน (' + mDmy[0] + ')' };
      return { ok: true, iso, stripped: norm.replace(mDmy[0], ' ') };
    }

    const reThai = new RegExp(`(?:^|[\\s(\\[])(\\d{1,2})\\s*(${THAI_MONTH_PATTERN})\\s*(\\d{4}|\\d{2})(?=$|[\\s)\\]])`);
    const mThai = reThai.exec(norm);
    if (mThai) {
      const day = Number(mThai[1]);
      const month = THAI_MONTH_MAP[mThai[2]];
      const rawYearStr = mThai[3];
      const y = Number(rawYearStr);
      const rest = norm.slice(0, mThai.index) + ' ' + norm.slice(mThai.index + mThai[0].length);
      let useYear = true;
      if (rawYearStr.length === 4) {
        const inRange = (y >= 1950 && y <= 2100) || (y >= 2500 && y <= 2650);
        if (!inRange || !/\d/.test(rest)) useYear = false;
      }
      if (useYear) {
        const yCe = rawYearStr.length === 2
          ? resolveTwoDigitYear(y).yearCe
          : (y >= 2400 ? y - 543 : y);
        const iso = makeValidIso(yCe, month, day);
        if (!iso) return { ok: false, error: 'วันที่ไม่ถูกต้องตามปฏิทิน (' + mThai[0].trim() + ')' };
        return { ok: true, iso, stripped: rest };
      }
    }

    const reDmy2 = /\b(\d{1,2})([/\-])(\d{1,2})\2(\d{2})\b/;
    const mDmy2 = reDmy2.exec(norm);
    if (mDmy2) {
      const yCe = resolveTwoDigitYear(Number(mDmy2[4])).yearCe;
      const iso = makeValidIso(yCe, Number(mDmy2[3]), Number(mDmy2[1]));
      if (!iso) return { ok: false, error: 'วันที่ไม่ถูกต้องตามปฏิทิน (' + mDmy2[0] + ')' };
      return { ok: true, iso: null, shortYearIso: iso, stripped: norm.replace(mDmy2[0], ' ') };
    }

    const reThaiNoYear = new RegExp(`(?:^|[\\s(\\[])(\\d{1,2})\\s*(${THAI_MONTH_PATTERN})(?=$|[\\s)\\]\\d])`);
    const mThaiNy = reThaiNoYear.exec(norm);
    if (mThaiNy) {
      const day = Number(mThaiNy[1]);
      const month = THAI_MONTH_MAP[mThaiNy[2]];
      if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
        const rest = norm.slice(0, mThaiNy.index) + ' ' + norm.slice(mThaiNy.index + mThaiNy[0].length);
        return { ok: true, iso: null, incompleteDate: true, stripped: rest };
      }
    }

    return { ok: true, iso: null, stripped: norm };
  }

  /** Pure integer satang-to-baht string without floating-point rounding (e.g. "90071992547409.90"). */
  function formatSatangPlain(satang) {
    const n = Number(satang || 0);
    if (!Number.isSafeInteger(n)) return String(n);
    const neg = n < 0;
    const abs = Math.abs(n);
    const baht = Math.floor(abs / 100);
    const st = String(abs % 100).padStart(2, '0');
    return (neg ? '-' : '') + String(baht) + '.' + st;
  }

  /** Normalize leading zeros on a validated numeric token (e.g. "01200" -> "1200", "0.50" -> "0.50"). */
  function normalizeAmountToken(raw) {
    let s = normalizeThaiDigits(raw).trim();
    s = s.replace(/^฿\s*/, '');
    s = s.replace(/\s*(?:บาท|฿)$/, '');
    s = s.replace(/\.-$/, '');
    if (!/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/.test(s)) return s;
    const noComma = s.replace(/,/g, '');
    const parts = noComma.split('.');
    const intPart = parts[0].replace(/^0+(?=\d)/, '') || '0';
    return parts.length === 2 ? `${intPart}.${parts[1]}` : intPart;
  }

  const MAX_EXCEL_SATANG = 999999999999999; // 15 significant digits max in Excel numbers (9,999,999,999,999.99 THB)

  /** Strictly parse THB text (e.g. "1,250.50", "๑,๒๐๐.-", "500฿") into integer satang without float rounding bugs. */
  function parseBahtToSatang(raw) {
    let cleaned = normalizeThaiDigits(raw).trim();
    if (!cleaned) return { ok: false, error: 'กรุณาใส่จำนวนเงิน' };
    // Strip at most one leading currency symbol, one trailing currency label, and one trailing ".-"
    cleaned = cleaned.replace(/^฿\s*/, '');
    cleaned = cleaned.replace(/\s*(?:บาท|฿)$/, '');
    cleaned = cleaned.replace(/\.-$/, '');
    if (!cleaned) return { ok: false, error: 'กรุณาใส่จำนวนเงิน' };
    if (/[\s฿]/.test(cleaned)) {
      return { ok: false, error: 'รูปแบบจำนวนเงินไม่ถูกต้อง (มีช่องว่างหรือสัญลักษณ์ซ้ำ)' };
    }
    if (cleaned.includes(',')) {
      if (!/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(cleaned)) {
        return { ok: false, error: 'รูปแบบลูกน้ำคั่นหลักพันไม่ถูกต้อง' };
      }
    } else if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
      return { ok: false, error: 'ใส่ได้เฉพาะตัวเลขบวก ทศนิยมไม่เกิน 2 ตำแหน่ง' };
    }
    const noComma = cleaned.replace(/,/g, '');
    const parts = noComma.split('.');
    const baht = Number(parts[0]);
    const frac = (parts[1] || '').padEnd(2, '0');
    const satang = baht * 100 + Number(frac);
    if (!Number.isSafeInteger(baht) || !Number.isSafeInteger(satang) || satang <= 0) {
      return { ok: false, error: 'จำนวนเงินต้องมากกว่า 0 และไม่เกินขอบเขตที่รองรับ' };
    }
    if (satang > MAX_EXCEL_SATANG) {
      return { ok: false, error: 'จำนวนเงินเกินเพดาน 9,999,999,999,999.99 บาท ที่ Excel รองรับอย่างแม่นยำ' };
    }
    return { ok: true, value: satang };
  }

  function formatSatang(satang, opts) {
    const n = Number(satang || 0);
    const neg = n < 0;
    const abs = Math.abs(Math.round(n));
    const baht = Math.floor(abs / 100);
    const st = String(abs % 100).padStart(2, '0');
    const withComma = baht.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const showZeroDash = opts && opts.dashZero && abs === 0;
    if (showZeroDash) return '-';
    return (neg ? '-' : '') + withComma + '.' + st;
  }

  function buildEventLines(ev) {
    if (!ev || typeof ev !== 'object') throw new Error('Invalid event object');
    if (typeof ev.type !== 'string' || !Object.prototype.hasOwnProperty.call(EVENT_TYPE_MAP, ev.type)) {
      throw new Error('Unknown event type: ' + ev.type);
    }
    const def = EVENT_TYPE_MAP[ev.type];
    if (!Number.isSafeInteger(ev.amountSatang) || ev.amountSatang <= 0) {
      throw new Error('Invalid amountSatang: ' + ev.amountSatang);
    }
    const costVal = ev.costSatang === undefined || ev.costSatang === null ? 0 : ev.costSatang;
    if (!Number.isSafeInteger(costVal) || costVal < 0) {
      throw new Error('Invalid costSatang: ' + costVal);
    }
    if (costVal > 0 && !def.needsCost) {
      throw new Error('Event type "' + ev.type + '" does not support costSatang');
    }
    if (ev.payMode !== undefined && ev.payMode !== 'cash' && ev.payMode !== 'credit') {
      throw new Error('Invalid payMode: ' + ev.payMode);
    }
    if (ev.payMode === 'credit' && def.payModes.length === 0) {
      throw new Error('Event type "' + ev.type + '" does not support credit payMode');
    }
    if (ev.expenseCode !== undefined && (typeof ev.expenseCode !== 'string' || !ALLOWED_EXPENSE_CODES.includes(ev.expenseCode))) {
      throw new Error('Invalid expenseCode: ' + ev.expenseCode);
    }
    if (ev.payTarget !== undefined && (typeof ev.payTarget !== 'string' || !Object.prototype.hasOwnProperty.call(PAY_TARGET_MAP, ev.payTarget))) {
      throw new Error('Invalid payTarget: ' + ev.payTarget);
    }
    if (ev.adjustKind !== undefined && (typeof ev.adjustKind !== 'string' || !Object.prototype.hasOwnProperty.call(ADJUST_KIND_MAP, ev.adjustKind))) {
      throw new Error('Invalid adjustKind: ' + ev.adjustKind);
    }
    if (ev.prepaidKind !== undefined && (typeof ev.prepaidKind !== 'string' || !Object.prototype.hasOwnProperty.call(PREPAID_KIND_MAP, ev.prepaidKind))) {
      throw new Error('Invalid prepaidKind: ' + ev.prepaidKind);
    }

    const amt = ev.amountSatang;
    const lines = [];
    let summary = '';
    let cfNote = '';
    const push = (code, dr, cr, cfGroup, cfCat) => {
      if (dr === 0 && cr === 0) return;
      lines.push({ code, dr, cr, cfGroup: cfGroup || '', cfCat: cfCat || '' });
    };

    switch (ev.type) {
      case 'invest':
        push('1100', amt, 0, 'financing', 'fin_invest');
        push('3100', 0, amt, '', '');
        summary = 'เจ้าของใส่เงินเข้ากิจการ (เงินสด ↑, ทุน ↑)';
        cfNote = 'จัดหาเงินเข้า';
        break;
      case 'loan':
        push('1100', amt, 0, 'financing', 'fin_loan_in');
        push('2210', 0, amt, '', '');
        summary = 'รับเงินกู้ธนาคาร (เงินสด ↑, หนี้กู้ ↑)';
        cfNote = 'จัดหาเงินเข้า';
        break;
      case 'repay_loan':
        push('2210', amt, 0, '', '');
        push('1100', 0, amt, 'financing', 'fin_loan_out');
        summary = 'คืนเงินต้นกู้ (หนี้กู้ ↓, เงินสด ↓)';
        cfNote = 'จัดหาเงินออก';
        break;
      case 'buy_inventory':
        push('1130', amt, 0, '', '');
        if (ev.payMode === 'credit') {
          push('2110', 0, amt, '', '');
          summary = 'ซื้อของเข้าสต็อกแบบติดหนี้ (สต็อก ↑, เจ้าหนี้ ↑)';
          cfNote = 'ยังไม่กระทบเงินสด';
        } else {
          push('1100', 0, amt, 'operating', 'op_suppliers');
          summary = 'ซื้อของเข้าสต็อกจ่ายแล้ว (สต็อก ↑, เงินสด/ธนาคาร ↓)';
          cfNote = 'ดำเนินงานออก';
        }
        break;
      case 'buy_equipment':
        push('1210', amt, 0, '', '');
        if (ev.payMode === 'credit') {
          push('2110', 0, amt, '', '');
          summary = 'ซื้ออุปกรณ์แบบติดหนี้ (อุปกรณ์ ↑, เจ้าหนี้ ↑)';
          cfNote = 'ยังไม่กระทบเงินสด';
        } else {
          push('1100', 0, amt, 'investing', 'inv_equipment');
          summary = 'ซื้ออุปกรณ์จ่ายแล้ว (อุปกรณ์ ↑, เงินสด/ธนาคาร ↓)';
          cfNote = 'ลงทุนออก';
        }
        break;
      case 'buy_intangible':
        push('1220', amt, 0, '', '');
        if (ev.payMode === 'credit') {
          push('2110', 0, amt, '', '');
          summary = 'ซื้อสินทรัพย์ไม่มีตัวตนแบบติดหนี้ (สินทรัพย์ไม่มีตัวตน ↑, เจ้าหนี้ ↑)';
          cfNote = 'ยังไม่กระทบเงินสด';
        } else {
          push('1100', 0, amt, 'investing', 'inv_intangible');
          summary = 'ซื้อสินทรัพย์ไม่มีตัวตนจ่ายแล้ว (สินทรัพย์ไม่มีตัวตน ↑, เงินสด/ธนาคาร ↓)';
          cfNote = 'ลงทุนออก';
        }
        break;
      case 'sale': {
        if (ev.payMode === 'credit') {
          push('1120', amt, 0, '', '');
          summary = 'ขายเชื่อ (ลูกหนี้ ↑, รายได้ ↑)';
          cfNote = 'ยังไม่กระทบเงินสด';
        } else {
          push('1100', amt, 0, 'operating', 'op_customers');
          summary = 'ขายสด (เงินสด/ธนาคาร ↑, รายได้ ↑)';
          cfNote = 'ดำเนินงานเข้า';
        }
        push('4100', 0, amt, '', '');
        const cost = Number(ev.costSatang || 0);
        if (cost > 0) {
          push('5100', cost, 0, '', '');
          push('1130', 0, cost, '', '');
          summary += ', ตัดสต็อกเป็นต้นทุนขาย';
        }
        break;
      }
      case 'other_income':
        push('1100', amt, 0, 'operating', 'op_other_in');
        push('4200', 0, amt, '', '');
        summary = 'รับรายได้อื่น (เงินสด/ธนาคาร ↑, รายได้อื่น ↑)';
        cfNote = 'ดำเนินงานเข้า';
        break;
      case 'collect_ar':
        push('1100', amt, 0, 'operating', 'op_customers');
        push('1120', 0, amt, '', '');
        summary = 'รับเงินจากลูกหนี้ (เงินสด/ธนาคาร ↑, ลูกหนี้ ↓)';
        cfNote = 'ดำเนินงานเข้า';
        break;
      case 'prepaid': {
        const pk = PREPAID_KIND_MAP[ev.prepaidKind === undefined ? 'operating' : ev.prepaidKind];
        push('1140', amt, 0, '', '');
        push('1100', 0, amt, 'operating', pk.cfCat);
        summary = pk.id === 'interest'
          ? 'จ่ายดอกเบี้ยล่วงหน้า (จ่ายล่วงหน้า ↑, เงินสด/ธนาคาร ↓)'
          : 'จ่ายค่าใช้จ่ายล่วงหน้า (จ่ายล่วงหน้า ↑, เงินสด/ธนาคาร ↓)';
        cfNote = 'ดำเนินงานออก';
        break;
      }
      case 'use_prepaid': {
        const code = ev.expenseCode === undefined ? '5270' : ev.expenseCode;
        push(code, amt, 0, '', '');
        push('1140', 0, amt, '', '');
        summary = 'ตัดค่าใช้จ่ายล่วงหน้าเป็น' + ACCOUNT_MAP[code].name;
        cfNote = 'ไม่ใช้เงินสด';
        break;
      }
      case 'unearned':
        push('1100', amt, 0, 'operating', 'op_customers');
        push('2140', 0, amt, '', '');
        summary = 'รับเงินมัดจำ/ล่วงหน้า (เงินสด/ธนาคาร ↑, รายได้รับล่วงหน้า ↑)';
        cfNote = 'ดำเนินงานเข้า';
        break;
      case 'earn_unearned': {
        push('2140', amt, 0, '', '');
        push('4100', 0, amt, '', '');
        summary = 'รับรู้รายได้จากเงินมัดจำ (รายได้รับล่วงหน้า ↓, รายได้ ↑)';
        const cost = Number(ev.costSatang || 0);
        if (cost > 0) {
          push('5100', cost, 0, '', '');
          push('1130', 0, cost, '', '');
          summary += ', ตัดสต็อกเป็นต้นทุนขาย';
        }
        cfNote = 'ไม่ใช้เงินสด';
        break;
      }
      case 'pay_ap': {
        const pt = PAY_TARGET_MAP[ev.payTarget === undefined ? '2110' : ev.payTarget];
        push(pt.account, amt, 0, '', '');
        push('1100', 0, amt, pt.cfGroup, pt.cfCat);
        summary = 'จ่าย' + pt.label + ' (' + ACCOUNT_MAP[pt.account].name + ' ↓, เงินสด/ธนาคาร ↓)';
        cfNote = pt.cfGroup === 'investing' ? 'ลงทุนออก' : 'ดำเนินงานออก';
        break;
      }
      case 'expense': {
        const code = ev.expenseCode === undefined ? '5270' : ev.expenseCode;
        const cfCat = code === '5310' ? 'op_interest' : 'op_expenses';
        push(code, amt, 0, '', '');
        if (ev.payMode === 'credit') {
          push('2120', 0, amt, '', '');
          summary = 'บันทึก' + ACCOUNT_MAP[code].name + 'แบบค้างจ่าย';
          cfNote = 'ยังไม่กระทบเงินสด';
        } else {
          push('1100', 0, amt, 'operating', cfCat);
          summary = ACCOUNT_MAP[code].name + ' (จ่ายแล้ว · เงินสด/ธนาคาร)';
          cfNote = 'ดำเนินงานออก';
        }
        break;
      }
      case 'adjust_noncash': {
        const kind = ADJUST_KIND_MAP[ev.adjustKind === undefined ? 'depreciation' : ev.adjustKind];
        push(kind.drCode, amt, 0, '', '');
        push(kind.crCode, 0, amt, '', '');
        summary = 'ปรับปรุงปลายงวด: ' + kind.label;
        cfNote = 'ไม่ใช้เงินสด';
        break;
      }
      case 'income_tax':
        push('5410', amt, 0, '', '');
        if (ev.payMode === 'credit') {
          push('2130', 0, amt, '', '');
          summary = 'ตั้งภาษีเงินได้ค้างจ่าย (ภาษีเงินได้ ↑, ภาษีค้างจ่าย ↑)';
          cfNote = 'ยังไม่กระทบเงินสด';
        } else {
          push('1100', 0, amt, 'operating', 'op_tax');
          summary = 'จ่ายภาษีเงินได้แล้ว (เงินสด/ธนาคาร)';
          cfNote = 'ดำเนินงานออก';
        }
        break;
      case 'drawings':
        push('3200', amt, 0, '', '');
        push('1100', 0, amt, 'financing', 'fin_drawings');
        summary = 'เจ้าของถอนเงินส่วนตัว (เงินสด/ธนาคาร ↓, ทุนสุทธิ ↓)';
        cfNote = 'จัดหาเงินออก';
        break;
      default:
        throw new Error('Unknown event type: ' + ev.type);
    }

    return { lines, summary, cfNote };
  }

  /** Compute full ledger, all 4 statements, Direct Method CF, and invariant checks. */
  function computeLedger(events) {
    const journal = [];
    const drTotals = Object.create(null);
    const crTotals = Object.create(null);
    const traceByAccount = Object.create(null);
    for (const a of ACCOUNTS) {
      drTotals[a.code] = 0;
      crTotals[a.code] = 0;
      traceByAccount[a.code] = [];
    }

    let entryNo = 0;
    let badEntryCount = 0;
    let safeIntOk = true;
    let firstNegInvNo = null;
    let firstNegCashNo = null;
    let minDate = '';
    let maxDate = '';
    let cfOperating = 0;
    let cfInvesting = 0;
    let cfFinancing = 0;
    const cfCats = Object.create(null);
    for (const k of CF_CAT_KEYS) cfCats[k] = 0;
    const owedByTarget = Object.create(null);
    for (const pt of PAY_TARGETS) owedByTarget[pt.value] = 0;

    // Sort chronologically for Journal numbering and running balance warnings; preserve input order in enrichedEvents
    const indexed = events.map((ev, origIdx) => ({ ev, origIdx }));
    indexed.sort((a, b) => {
      const da = typeof a.ev.date === 'string' ? a.ev.date : '';
      const db = typeof b.ev.date === 'string' ? b.ev.date : '';
      if (da < db) return -1;
      if (da > db) return 1;
      return a.origIdx - b.origIdx;
    });
    const enrichedEvents = new Array(events.length);

    for (let idx = 0; idx < indexed.length; idx++) {
      const { ev, origIdx } = indexed[idx];
      entryNo += 1;
      if (typeof ev.date === 'string' && ev.date) {
        if (!minDate || ev.date < minDate) minDate = ev.date;
        if (!maxDate || ev.date > maxDate) maxDate = ev.date;
      }
      const costVal = ev.costSatang == null ? 0 : ev.costSatang;
      if (!Number.isSafeInteger(ev.amountSatang) || ev.amountSatang <= 0 || !Number.isSafeInteger(costVal) || costVal < 0) {
        safeIntOk = false;
      }
      const amt = ev.amountSatang;
      if (ev.type === 'buy_inventory' && ev.payMode === 'credit') owedByTarget['2110'] += amt;
      else if (ev.type === 'buy_equipment' && ev.payMode === 'credit') owedByTarget['2110_equipment'] += amt;
      else if (ev.type === 'buy_intangible' && ev.payMode === 'credit') owedByTarget['2110_intangible'] += amt;
      else if (ev.type === 'expense' && ev.payMode === 'credit') {
        owedByTarget[ev.expenseCode === '5310' ? '2120_interest' : '2120'] += amt;
      } else if (ev.type === 'income_tax' && ev.payMode === 'credit') owedByTarget['2130'] += amt;
      else if (ev.type === 'pay_ap') {
        const ptKey = ev.payTarget === undefined ? '2110' : ev.payTarget;
        owedByTarget[ptKey] -= amt;
      }
      const { lines, summary, cfNote } = buildEventLines(ev);
      let entryDr = 0;
      let entryCr = 0;
      const entryLines = [];
      for (const l of lines) {
        entryDr += l.dr;
        entryCr += l.cr;
        drTotals[l.code] += l.dr;
        crTotals[l.code] += l.cr;
        const acc = ACCOUNT_MAP[l.code];
        const jRow = {
          no: entryNo,
          eventId: ev.id,
          date: ev.date,
          type: ev.type,
          note: ev.note || '',
          code: l.code,
          name: acc.name,
          group: acc.group,
          sub: acc.sub,
          cfGroup: l.cfGroup,
          cfCat: l.cfCat,
          dr: l.dr,
          cr: l.cr,
        };
        journal.push(jRow);
        entryLines.push(jRow);
        traceByAccount[l.code].push({
          no: entryNo,
          eventId: ev.id,
          date: ev.date,
          note: ev.note || summary,
          dr: l.dr,
          cr: l.cr,
          delta: acc.normal === 'dr' ? l.dr - l.cr : l.cr - l.dr,
        });
        if (l.code === '1100') {
          const delta = l.dr - l.cr;
          if (l.cfGroup === 'operating') cfOperating += delta;
          else if (l.cfGroup === 'investing') cfInvesting += delta;
          else if (l.cfGroup === 'financing') cfFinancing += delta;
          if (l.cfCat && Object.prototype.hasOwnProperty.call(cfCats, l.cfCat)) {
            cfCats[l.cfCat] += delta;
          }
        }
      }
      if (firstNegInvNo === null && (drTotals['1130'] - crTotals['1130']) < 0) {
        firstNegInvNo = entryNo;
      }
      if (firstNegCashNo === null && (drTotals['1100'] - crTotals['1100']) < 0) {
        firstNegCashNo = entryNo;
      }
      if (entryDr !== entryCr) badEntryCount += 1;
      enrichedEvents[origIdx] = {
        ...ev,
        no: entryNo,
        summary,
        cfNote,
        lines: entryLines,
      };
    }

    const bal = (code) => {
      const a = ACCOUNT_MAP[code];
      return a.normal === 'dr' ? drTotals[code] - crTotals[code] : crTotals[code] - drTotals[code];
    };

    const trialBalance = ACCOUNTS.map((a) => {
      if (!Number.isSafeInteger(drTotals[a.code]) || !Number.isSafeInteger(crTotals[a.code])) {
        safeIntOk = false;
      }
      return {
        ...a,
        dr: drTotals[a.code],
        cr: crTotals[a.code],
        balance: bal(a.code),
      };
    });
    const tbDr = trialBalance.reduce((s, r) => s + r.dr, 0);
    const tbCr = trialBalance.reduce((s, r) => s + r.cr, 0);

    // Income Statement (Multi-step: Gross Profit -> Operating Profit -> EBT -> Net Income)
    const revenue = bal('4100');
    const cogs = bal('5100');
    const grossProfit = revenue - cogs;
    const rent = bal('5210');
    const salaries = bal('5220');
    const utilities = bal('5230');
    const software = bal('5240');
    const marketing = bal('5250');
    const transport = bal('5260');
    const otherOpex = bal('5270');
    const depreciation = bal('5280');
    const amortization = bal('5285');
    const badDebt = bal('5290');
    const opex = rent + salaries + utilities + software + marketing + transport + otherOpex
      + depreciation + amortization + badDebt;
    const operatingProfit = grossProfit - opex;
    const otherIncome = bal('4200');
    const interest = bal('5310');
    const ebt = operatingProfit + otherIncome - interest;
    const incomeTax = bal('5410');
    const netIncome = ebt - incomeTax;

    // Changes in Equity
    const capital = bal('3100');
    const drawings = bal('3200');
    const totalEquity = capital + netIncome - drawings;

    // Balance Sheet (with contra-assets deducted cleanly)
    const cash = bal('1100');
    const arGross = bal('1120');
    const allowanceBadDebt = bal('1125');
    const arNet = arGross - allowanceBadDebt;
    const inventory = bal('1130');
    const prepaid = bal('1140');
    const currentAssets = cash + arNet + inventory + prepaid;

    const equipmentGross = bal('1210');
    const accumDep = bal('1215');
    const equipmentNet = equipmentGross - accumDep;
    const intangibleGross = bal('1220');
    const accumAmort = bal('1225');
    const intangibleNet = intangibleGross - accumAmort;
    const nonCurrentAssets = equipmentNet + intangibleNet;
    const totalAssets = currentAssets + nonCurrentAssets;

    const ap = bal('2110');
    const accrued = bal('2120');
    const taxPayable = bal('2130');
    const unearned = bal('2140');
    const currentLiabilities = ap + accrued + taxPayable + unearned;
    const loan = bal('2210');
    const nonCurrentLiabilities = loan;
    const totalLiabilities = currentLiabilities + nonCurrentLiabilities;

    const totalLiabEquity = totalLiabilities + totalEquity;
    const bsDiff = totalAssets - totalLiabEquity;

    // Cash Flow Statement (Direct Method)
    const cfNetChange = cfOperating + cfInvesting + cfFinancing;
    const cfCatsSum = CF_CAT_KEYS.reduce((s, k) => s + cfCats[k], 0);
    const cfDiff = cfNetChange - cash;

    for (const v of [tbDr, tbCr, totalAssets, totalLiabilities, totalEquity, totalLiabEquity, cash, netIncome, cfNetChange, cfCatsSum]) {
      if (!Number.isSafeInteger(v)) safeIntOk = false;
    }

    // Balance warnings
    const warnings = [];
    if (!safeIntOk) warnings.push('ยอดเงินเกินขอบเขตจำนวนเต็มที่แม่นยำ (Number.MAX_SAFE_INTEGER)');
    if (cash < 0) warnings.push('เงินสดติดลบ (' + formatSatang(cash) + ' บาท): จ่ายเกินยอดคงเหลือ');
    else if (firstNegCashNo !== null) warnings.push('เงินสดเคยติดลบระหว่างงวด (รายการ #' + firstNegCashNo + ')');
    if (inventory < 0) warnings.push('สินค้าคงเหลือติดลบ (' + formatSatang(inventory) + ' บาท): ตัดต้นทุนขายเกินสต็อก');
    else if (firstNegInvNo !== null) warnings.push('สินค้าคงเหลือเคยติดลบระหว่างงวด (รายการ #' + firstNegInvNo + ')');
    if (arNet < 0) warnings.push('ลูกหนี้สุทธิติดลบ: รับชำระหรือตั้งค่าเผื่อเกินยอดลูกหนี้');
    if (prepaid < 0) warnings.push('ค่าใช้จ่ายจ่ายล่วงหน้าติดลบ: ตัดเกินยอดที่จ่ายไว้');
    if (equipmentNet < 0) warnings.push('อุปกรณ์สุทธิติดลบ: ค่าเสื่อมราคาสะสมเกินราคาทุน');
    if (intangibleNet < 0) warnings.push('สินทรัพย์ไม่มีตัวตนสุทธิติดลบ: ค่าตัดจำหน่ายสะสมเกินราคาทุน');
    if (ap < 0) warnings.push('เจ้าหนี้การค้าติดลบ: จ่ายเกินยอดค้างชำระ');
    if (accrued < 0) warnings.push('ค่าใช้จ่ายค้างจ่ายติดลบ: จ่ายเกินยอดค้างจ่าย');
    if (taxPayable < 0) warnings.push('ภาษีเงินได้ค้างจ่ายติดลบ: จ่ายเกินยอดที่ตั้งค้างไว้');
    if (unearned < 0) warnings.push('รายได้รับล่วงหน้าติดลบ: รับรู้รายได้เกินยอดมัดจำ');
    if (loan < 0) warnings.push('เงินกู้ติดลบ: คืนเงินต้นเกินยอดกู้');
    for (const pt of PAY_TARGETS) {
      if (owedByTarget[pt.value] < 0) {
        warnings.push('ยอดจ่าย' + pt.label + 'เกินยอดค้างชำระ (' + formatSatang(owedByTarget[pt.value]) + ' บาท)');
      }
    }

    const invariants = {
      ok: safeIntOk && badEntryCount === 0 && tbDr === tbCr && bsDiff === 0 && cfDiff === 0 && cfCatsSum === cfNetChange,
      safeIntOk,
      badEntryCount,
      tbDr,
      tbCr,
      tbDiff: tbDr - tbCr,
      totalAssets,
      totalLiabEquity,
      bsDiff,
      cfNetChange,
      cfCatsSum,
      cash,
      cfDiff,
    };

    const plainCfCats = {};
    for (const k of CF_CAT_KEYS) plainCfCats[k] = cfCats[k];

    return {
      accounts: ACCOUNTS,
      events: enrichedEvents,
      journal,
      trialBalance,
      traceByAccount,
      period: { start: minDate, end: maxDate },
      income: {
        revenue, cogs, grossProfit,
        rent, salaries, utilities, software, marketing, transport, otherOpex,
        depreciation, amortization, badDebt,
        opex, operatingProfit, otherIncome, interest, ebt, incomeTax, netIncome,
      },
      equity: { opening: 0, capital, netIncome, drawings, ending: totalEquity },
      balanceSheet: {
        cash, arGross, allowanceBadDebt, arNet, ar: arNet, inventory, prepaid, currentAssets,
        equipmentGross, accumDep, equipmentNet, equipment: equipmentNet,
        intangibleGross, accumAmort, intangibleNet, nonCurrentAssets, totalAssets,
        ap, accrued, taxPayable, unearned, currentLiabilities,
        loan, nonCurrentLiabilities, totalLiabilities,
        capital, retainedEarnings: netIncome - drawings, totalEquity, totalLiabEquity, bsDiff,
      },
      cashFlow: {
        operating: cfOperating,
        investing: cfInvesting,
        financing: cfFinancing,
        netChange: cfNetChange,
        endingCash: cash,
        cats: plainCfCats,
      },
      warnings,
      invariants,
    };
  }

  const MAX_BATCH_LINES = 500;
  const QTY_UNIT_RE = new RegExp(`^\\s*(?:แก้ว|ชิ้น|สาขา|กล่อง|อัน|ตัว|ขวด|เครื่อง|เดือน(?!\\s*(?:${THAI_MONTH_PATTERN}|ที่แล้ว|ก่อน|หน้า|นี้))|วัน|ปี|คน|กก\\.?|กิโล|ชุด|ใบ|แพ็ค|แพ็ก|ลัง|ถุง|จาน|ชาม|รอบ|ครั้ง|ชม\\.?|ชั่วโมง|รายการ|หน่วย|โหล|ถ้วย|ม้วน|เมตร|ลิตร|กระป๋อง|ซอง|pcs|ea)(?=\\s|$|[^\\u0E00-\\u0E7FA-Za-z0-9])`, 'i');
  const PCT_UNIT_RE = /^\s*(?:%|เปอร์เซ็นต์)/;

  /** Return ALL matching expense categories instead of first-match-wins. */
  function detectExpenseCodes(lower) {
    const hits = [];
    if (/ค่าน้ำมัน|ค่าขนส่ง|ค่าส่ง|ค่าเดินทาง|ค่าแท็กซี่|ค่าทางด่วน/.test(lower)) {
      hits.push({ code: '5260', reason: 'ค่าขนส่ง/เดินทาง' });
    }
    if (/ค่าน้ำ(?!มัน|ดื่ม|แข็ง|หวาน|ชา|อัดลม|ผลไม้|ปลา|ตาล|จิ้ม|หอม|ยา)|ค่าน้ำประปา|ค่าไฟ(?:ฟ้า)?/.test(lower)) {
      hits.push({ code: '5230', reason: 'ค่าน้ำ/ค่าไฟ' });
    }
    if (/(?<!รับ)ค่าเช่า(?!รับ)|(?<!รับค่า)เช่า(?:เครื่อง|ร้าน|ห้อง)/.test(lower)) {
      hits.push({ code: '5210', reason: 'ค่าเช่าและสถานที่' });
    }
    if (/เงินเดือน|ค่าจ้าง|ค่าแรง|ค่าลูกจ้าง|ค่าคอมมิชชั่น/.test(lower)) {
      hits.push({ code: '5220', reason: 'เงินเดือน/ค่าจ้าง' });
    }
    if (/ซอฟต์แวร์.*(?:รายเดือน|รายปี)|ค่าซอฟต์แวร์|ค่าโปรแกรม|ค่าคลาวด์|ค่าเน็ต|อินเทอร์เน็ต|อินเตอร์เน็ต|ค่าโดเมน/.test(lower)) {
      hits.push({ code: '5240', reason: 'ค่าอินเทอร์เน็ต/ซอฟต์แวร์' });
    }
    if (/ค่าโฆษณา|ค่าแอด|ยิงแอด|การตลาด|โปรโมท/.test(lower)) {
      hits.push({ code: '5250', reason: 'ค่าโฆษณา/การตลาด' });
    }
    if (/ค่าซ่อม|ซ่อม(?:แอร์|เครื่อง|คอม|รถ|ร้าน)|ล้างแอร์|ค่าน้ำดื่ม|ค่าน้ำแข็ง|ค่าแก๊ส|ค่าถุง(?:ร้อน|หิ้ว|ขยะ|พลาสติก)|ค่าแม่บ้าน|ค่าธรรมเนียม|ค่าเครื่องเขียน|ซื้อเครื่องเขียน|ค่าบำรุงรักษา|ค่าใช้จ่าย(?!ล่วงหน้า|จ่ายล่วงหน้า|ค้างจ่าย)/.test(lower)) {
      hits.push({ code: '5270', reason: 'ค่าใช้จ่ายดำเนินงานอื่น' });
    }
    if (/(?<!รับ)ดอกเบี้ย(?!รับ|เงินฝาก|เข้า)/.test(lower)) {
      hits.push({ code: '5310', reason: 'ดอกเบี้ยจ่าย' });
    }
    return hits;
  }

  function withDate(draft, date) {
    return date ? { ...draft, date } : draft;
  }

  /** Parse a single line of Thai text into an event draft. */
  function parseQuickText(text) {
    const raw = String(text || '').replace(/\t+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    if (!raw) return { status: 'empty' };

    // Stage 1: Extract full calendar date and strip non-money patterns (timestamps, phones, labeled IDs, years, month labels)
    const dtRes = extractCalendarDate(raw);
    if (!dtRes.ok) return { status: 'error', message: dtRes.error };
    const extractedDate = dtRes.iso;
    const shortYearIso = dtRes.shortYearIso || null;
    let hasIncompleteDate = Boolean(dtRes.incompleteDate);
    let forAmt = dtRes.stripped;
    let hasDateConflict = false;
    if (extractedDate && (extractCalendarDate(forAmt).iso !== null || extractCalendarDate(forAmt).shortYearIso)) {
      hasDateConflict = true;
    }
    const norm = normalizeThaiDigits(raw);
    const lower = norm.toLowerCase();

    const hasRelativeDate = /(?:เมื่อวาน|วานนี้|เมื่อวานนี้|มะรืน|เมื่อวานซืน|วานซืน|เดือนหน้า|เดือนที่แล้ว|เดือนก่อน|สัปดาห์หน้า|สัปดาห์ก่อน|อาทิตย์หน้า|อาทิตย์ก่อน|เมื่อคืน|เมื่อเช้า(?:วาน)?|วัน(?:จันทร์|อังคาร|พุธ|พฤหัส(?:บดี)?|ศุกร์|เสาร์|อาทิตย์)(?:หน้า|ก่อน|ที่แล้ว)|ปีหน้า|ปีที่แล้ว|ปีก่อน)/.test(lower);
    let hasStandaloneYear = /(?:พ\.ศ\.|ค\.ศ\.|(?<!ราย|ต่อ|\d)(?<!\d\s)ปี)\s*\d{2,4}(?![\d,.])/.test(forAmt);
    if (/(?<!\d[,.])\b(?:25\d{2}|20\d{2})\s*ปี(?:นี้|หน้า|ก่อน|ที่แล้ว)?(?=\s|$)/.test(forAmt)) {
      hasStandaloneYear = true;
      forAmt = forAmt.replace(/(?<!\d[,.])\b(?:25\d{2}|20\d{2})\s*ปี(?:นี้|หน้า|ก่อน|ที่แล้ว)?(?=\s|$)/g, ' ');
    }
    if (!extractedDate && (hasRelativeDate || hasStandaloneYear)) {
      hasDateConflict = true;
    }

    forAmt = forAmt
      .replace(/\[?\b\d{1,2}:\d{2}(?::\d{2})?\b\]?(?:\s*น\.?)?/g, ' ')
      .replace(/(?:^|\s)\d{1,2}\s*(?:ทุ่ม|โมง(?:เช้า|เย็น)?|นาฬิกา|น\.)(?=\s|$)/g, ' ')
      .replace(/(?<!\d[,.])\b\d{1,4}\s*นาฬิกา(?=\s|$)/g, ' ')
      .replace(/ตี\s*\d{1,2}(?=\s|$)/g, ' ')
      .replace(/\b\d{1,2}\/\d{4}\b/g, ' ')
      .replace(/(?:พ\.ศ\.|ค\.ศ\.|(?<!ราย|ต่อ|\d)(?<!\d\s)ปี)\s*\d{2,4}(?![\d,.])/g, ' ')
      .replace(/(?<!เงิน|ราย|ต่อ|ประจำ)เดือน(?:ที่)?\s*\d{1,2}(?![\d,.])/g, ' ')
      .replace(/(?:ชั้น|ห้อง|โต๊ะ|ซอย|หมู่|ล็อก)\s*\d{1,2}(?![\d,.]|\s*บาท)/g, ' ')
      .replace(/(?:โทร|เบอร์|tel\.?)\s*0\d{1,2}(?:[-\s]?\d{3,4}){2}/gi, ' ')
      .replace(/(?:โทร|เบอร์|tel\.?)\s*0\d{7,9}/gi, ' ')
      .replace(/(?:^|\s)0\d{8,9}(?=\s|$)/g, ' ')
      .replace(/(?:เลข(?:ที่)?(?:ผู้เสียภาษี|ประจำตัวผู้เสียภาษี|บัตรประชาชน|บัญชี|ออเดอร์|ใบเสร็จ|ใบกำกับ|บิล|อ้างอิง|คำสั่งซื้อ)|บิลเลขที่|รหัส(?:ลูกค้า|สินค้า|พนักงาน|อ้างอิง|บิล)?|order\s*(?:no\.?|id|#)?|inv(?:oice)?(?:\s*(?:no\.?|#))?|ref(?:\s*(?:no\.?|#|:))?|sku(?:\s*(?:no\.?|#|:))?|po(?:\s*(?:no\.?|#|:))?)\s*[:#-]?\s*[a-zA-Z]*\d[\d-]*/gi, ' ');

    forAmt = forAmt.replace(/(?:^|\s)(\d{1,2})\/(\d{1,2})(?!\/\d)(?=\s|$)/g, (m, d, mo) => {
      const dn = Number(d);
      const mn = Number(mo);
      if (dn >= 1 && dn <= 31 && mn >= 1 && mn <= 12) {
        hasIncompleteDate = true;
        return ' ';
      }
      return m;
    });

    // Stage 2: Hard error rejections BEFORE tokenizing money
    const taxNorm = lower.replace(/v\.?\s*a\.?\s*t\.?/gi, ' vat ').replace(/w\.?\s*h\.?\s*t\.?/gi, ' wht ');
    if (/ภาษีมูลค่า\s*เพ[ิื]่ม|ภาษีขาย|\bvat(?:\s*incl|included)?|\bincl\.?\s*vat\b|แว[ตท็][ตท]?|หัก(?:ภาษี)?\s*ณ\.?\s*(?:ที่)?\s*จ่าย|ถูกหักภาษี|\bwht(?:ax)?\b|ภ\.?ง\.?ด\.?|ภ\.?พ\.?/i.test(taxNorm)) {
      return { status: 'error', message: 'ไม่รองรับการคำนวณ VAT หรือภาษีหัก ณ ที่จ่าย กรุณาลงเฉพาะยอดสุทธิ' };
    }
    if (/คืนภาษี|ภาษีเงินได้พนักงาน/.test(lower)) {
      return { status: 'error', message: 'ไม่รองรับรายการคืนภาษีหรือภาษีหัก ณ ที่จ่ายพนักงาน' };
    }
    if (/ค้างรับ/.test(lower) && !/ขาย/.test(lower)) {
      return { status: 'error', message: 'ยังไม่มีบัญชีรายได้ค้างรับในผังบัญชี กรุณาบันทึกเมื่อรับเงินหรือใช้แบบละเอียด' };
    }
    if (/ยกเลิก|ยกเลก|โมฆะ|\bvoid(?:ed)?\b|\bcancel(?:ed|led)?\b/i.test(lower)) {
      return { status: 'error', message: 'รายการยกเลิกไม่สามารถบันทึกใหม่ได้ ให้ลบหรือแก้รายการเดิมแทน' };
    }
    if (/ใบเสนอราคา|เสนอราคา|ประเมินราคา|พรุ่งนี้|จะขาย|จะซื้อ|จะจ่าย|วางแผนจะ|ประมาณการ|\bquotation\b|เป้าหมาย|ยอดเป้า|ตั้งเป้า|ขั้นต่ำ|คาดไว้|คาดการณ์|ถ้า(?:ขาย|ซื้อ|จ่าย|รับ)ได้|รออนุมัติ|ยื่นกู้|ขอกู้|กู้(?:เงิน)?ไม่ผ่าน|เพื่อน.{0,6}(?:ขอกู้|คืนเงินกู้)|(?:ข้าม|ลบ)บิล|บิล.{0,12}ซ้ำ|รายการซ้ำ|(?:ทดสอบ|จำลอง)(?:ขาย|ซื้อ|จ่าย|รับ|ระบบ|บันทึก)|ดีลล่ม|ลูกค้าเท(?:ยอด|ออเดอร์)?|ยกยอด.*มา|ยอดยกมา|ของแถมฟรี|แถมฟรี|แจกฟรี/i.test(lower)) {
      return { status: 'error', message: 'เป็นใบเสนอราคา แผนล่วงหน้า หรือรายการที่ไม่เกิดยอดบัญชีงวดนี้' };
    }
    if (/(?:อย่า|ห้าม|ไม่ต้อง)\s*(?:เพิ่ง\s*)?(?:คีย์|ลง|บันทึก|ขาย|ซื้อ|จ่าย|รับ|โอน)|copy\s*บิลเก่า|สำเนาบิลเก่า/i.test(lower)) {
      return { status: 'error', message: 'พบคำสั่งห้ามบันทึกหรือสำเนาบิลเก่า' };
    }
    if (/ให้เพื่อนกู้|ให้.{0,12}กู้(?!ภัย)|ให้ยืม|ปล่อยกู้/.test(lower)) {
      return { status: 'error', message: 'ไม่รองรับรายการให้ผู้อื่นกู้ยืมเงิน' };
    }
    const errWithPrefill = (message) => {
      const m = forAmt.match(/\d[\d,]*(?:\.\d{1,2})?/);
      return { status: 'error', message, prefill: { amount: m ? m[0].replace(/,/g, '') : '', note: raw, date: extractedDate || shortYearIso || null } };
    };
    if (/รับคืนสินค้า|รับของคืน|ลูกค้าคืนของ|ลูกค้า(?:ส่งของ.*กลับ|ตีกลับ)|คืนสินค้า|คืนของที่ขาย|คืนเงิน(?!กู้|ต้น|(?:ที่)?ยืม|แม่|พ่อ|น้า|อา|ป้า|ลุง|พี่|น้อง|เพื่อน|ญาติ|เฮีย|เจ๊)|\brefund\b|chargeback|กลับรายการ|กลับบัญชี|ลดหนี้จากการขาย|ใบลดหนี้|รับมัดจำ.*คืน|ยกยอดรับมัดจำคืน|คืน(?:ค่า)?มัดจำ|คืนยอด(?:รับมัดจำ|แล้ว)?|คืนสตางค์|คืนเต็มจำนวน|โอน.*คืนให้ร้าน|คืนเงินให้ร้าน/i.test(lower)) {
      return errWithPrefill('ยังไม่มีประเภทรายการรับคืนสินค้า คืนเงิน กลับรายการ หรือลดหนี้ ให้แก้รายการเดิมหรือลงในแบบละเอียด');
    }
    const unpaidMatch = /(?:ลูกหนี้|ลูกค้า)(?:ยัง)?ไม่(?:ได้)?(?:จ่าย|โอน)|ลูกหนี้.{0,6}(?:ค้าง|หนี(?!้)|ผิดนัด|เลื่อน|ขอเลื่อน)|ทวงลูกหนี้/.test(lower);
    const hasBareSale = /ขาย/.test(lower);
    const forceAmbiguousUnpaidSale = unpaidMatch && hasBareSale;
    if (unpaidMatch && !hasBareSale) {
      return errWithPrefill('ลูกค้าหรือลูกหนี้ยังไม่ชำระเงิน ยังไม่มีเงินสดเข้า (ถ้าเป็นการขายเชื่อ ให้พิมพ์ "ขายเชื่อ" หรือกด "กรอกแบบละเอียด")');
    }
    if (/ฝากเงินเข้าธนาคาร|นำเงินสด.*ฝากธนาคาร|เอาเงินสด.*ฝากธนาคาร|ถอนเงิน(?:สด)?จากธนาคารมา(?:ใช้ที่ร้าน|เป็นเงินทอน)|เบิกเงินสดมาใช้ที่ร้าน|โอน.*จากบัญชีร้านไปบัญชีร้าน|โอนเข้าบัญชีร้านตัวเอง|ย้ายเข้าบัญชี(?:ออมทรัพย์|กระแสรายวัน)?ร้าน|โอน.*ระหว่างบัญชีร้าน/.test(lower)) {
      return { status: 'error', message: 'บัญชี 1100 รวมเงินสดและธนาคารไว้ด้วยกัน การย้ายเงินภายในร้านไม่ต้องลงเพิ่ม' };
    }
    if (/(?:ไม่ได้|ยังไม่|งด|เลิก)(?:ขาย|ซื้อ|เปิดร้าน|ส่งของ|ให้บริการ|ลงทุน|ถอน|ทำ|กิจการ)|ไม่มีการ(?:ขาย|ซื้อ|จ่าย|รับ|โอน|กู้|ลงทุน|ถอน)|ไม่ได้มีการ(?:ขาย|ซื้อ|จ่าย|รับ|โอน|กู้|ลงทุน|ถอน)|(?:ขาย|ซื้อ|จ่าย|โอน|กู้)(?:ไม่สำเร็จ|ไม่ผ่าน|ล่ม|บ่ได้|บ่ออก|ไม่ได้|ไม่ออก)|(?:ยัง)?มิได้(?:ขาย|ซื้อ|จ่าย|รับ|โอน|กู้|ลงทุน|ถอน)|(?:^|[\s:：]|วันนี้)ไม่\s*(?:ขาย|ซื้อ|จ่าย|รับ|กู้|คืน|โอน|ลงทุน|ถอน|เปิดร้าน)|(?<!ยัง)ไม่ได้(?:จ่าย|รับ|โอน|กู้|คืน|ลงทุน|ถอน)(?!เงิน)/.test(lower)) {
      return { status: 'error', message: 'พบคำปฏิเสธในข้อความ ไม่สามารถบันทึกได้' };
    }

    // Reject ambiguous trailing punctuation before stripping valid Thai currency ending ".-"
    if (/(?:\.\.-|\d\.\.(?!\d)|\d-(?=\s|$|บาท))/.test(forAmt)) {
      return { status: 'error', message: 'รูปแบบเครื่องหมายท้ายตัวเลขไม่ถูกต้อง กรุณาพิมพ์ตัวเลขให้ชัดเจน' };
    }
    forAmt = forAmt.replace(/(\d)\.-(?=\s|$|บาท)/g, '$1');

    if (/(?:^|[\s(ก-๙a-zA-Z])[-−–—]\s*฿?\s*\d|฿\s*[-−–—]\s*\d/.test(forAmt)) {
      return { status: 'error', message: 'จำนวนเงินติดลบไม่ได้ ให้ระบุเป็นรายการจ่ายหรือคืนแทน' };
    }
    if (/\(\s*\d[\d,]*(?:\.\d+)?\s*\)/.test(forAmt)) {
      return { status: 'error', message: 'พบตัวเลขในวงเล็บ กรุณาระบุจำนวนเงินบวกหรือใช้แบบละเอียด' };
    }
    if (/(?:^|[^\d])\.\d+/.test(forAmt)) {
      return { status: 'error', message: 'รูปแบบทศนิยมไม่ครบ เช่น .50 กรุณาพิมพ์ 0.50' };
    }
    if (/\d+(?:\.\d+)?[eE][+-]?\d+/.test(forAmt)) {
      return { status: 'error', message: 'ไม่รองรับรูปแบบสัญกรณ์วิทยาศาสตร์ เช่น 1e3 กรุณาพิมพ์ตัวเลขเต็ม' };
    }
    if (/\d\s*(?:สตางค์|สต\.)/.test(forAmt)) {
      return { status: 'error', message: 'กรุณาแปลงสตางค์เป็นทศนิยมบาท เช่น 8.50 บาท' };
    }
    if (/\b(?:usd|eur|gbp|jpy|cny|rmb|sgd|hkd|aud|krw|vnd|myr)\b|[$€£¥]|ดอลลาร์|ยูโร|ปอนด์|เยน|หยวน|วอน/i.test(lower)) {
      return { status: 'error', message: 'รองรับเฉพาะสกุลเงินบาท (THB) กรุณาแปลงเป็นบาทก่อนบันทึก' };
    }
    if (/\d[\d,]*(?:\.\d+)?\s*(?:k|m|ร้อย|พัน|หมื่น|แสน|ล้าน|ล\.)(?=\s|$|บาท|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|ครึ่ง)/i.test(forAmt)) {
      return { status: 'error', message: 'ไม่รองรับตัวย่อ เช่น 1k, 5 พัน, 2 ล้าน กรุณาพิมพ์ตัวเลขเต็ม' };
    }
    if (/(?:บวก|เพิ่ม|ลด|หัก(?:คืน)?)(?:อีก)?\s*(?:หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ยี่สิบ|สามสิบ|สี่สิบ|ห้าสิบ|ร้อย|พัน|หมื่น|แสน|ล้าน|ครึ่ง)/.test(lower)) {
      return { status: 'error', message: 'พบคำบวกหรือหักยอดเป็นตัวหนังสือ กรุณาพิมพ์ยอดสุทธิเป็นตัวเลข' };
    }
    if (/(?:(?:ชิ้น|แก้ว|ถ้วย|กล่อง|อัน|ตัว|ขวด|เครื่อง|ชุด|ใบ|แพ็ค|แพ็ก|ลัง|ถุง|จาน|ชาม|กก\.?|กิโล|โหล|หน่วย|คน|วัน|เดือน|ปี|ชั่วโมง|ชม\.?)\s*(?:ๆ\s*)?ละ\s*\d|@\s*\d|ราคาต่อหน่วย|ต่อ\s*(?:หน่วย|ชิ้น|แก้ว|ถ้วย|กล่อง|อัน|ตัว|ขวด|เครื่อง|ชุด|ใบ|แพ็ค|แพ็ก|ลัง|ถุง|จาน|ชาม|กก\.?|กิโล|โหล|คน|วัน|เดือน|ปี|ชั่วโมง|ชม\.?)|\/\s*(?:ชิ้น|แก้ว|ถ้วย|กล่อง|อัน|ตัว|ขวด|เครื่อง|ชุด|ใบ|แพ็ค|แพ็ก|ลัง|ถุง|จาน|ชาม|กก\.?|กิโล|โหล|หน่วย|คน|วัน|เดือน|ปี|ชั่วโมง|ชม\.?))/.test(forAmt) && !/รวม\s*\d/.test(forAmt)) {
      return { status: 'ambiguous', message: 'พบราคาต่อหน่วย กรุณาระบุยอดรวมสุทธิ', choices: [] };
    }

    // Stage 3: Extract all numeric tokens WITHOUT deduplication, tagging % and quantity units
    const allTokenMatches = [...forAmt.matchAll(/\d[\d,]*(?:\.\d+)?/g)];
    if (allTokenMatches.length === 0) {
      return { status: 'need_amount', message: 'ไม่พบจำนวนเงิน เช่น "ขายของ 1200"' };
    }

    const tokens = [];
    for (const m of allTokenMatches) {
      const rawTok = m[0];
      const idx = m.index;
      const after = forAmt.slice(idx + rawTok.length);
      const before = forAmt.slice(0, idx);
      if (rawTok.includes(',') && !/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(rawTok)) {
        return { status: 'error', message: 'รูปแบบลูกน้ำคั่นหลักพันไม่ถูกต้อง (' + rawTok + ')' };
      }
      const isPercent = PCT_UNIT_RE.test(after);
      const isQuantity = !isPercent && QTY_UNIT_RE.test(after);
      const precededByCost = /(?:ต้นทุน|(?<!ขาด|ลง|ใส่|เพิ่ม|เงิน|ถอน|ตั้ง)ทุน(?!เจ้าของ))\s*$/.test(before);
      tokens.push({
        raw: rawTok,
        norm: normalizeAmountToken(rawTok),
        index: idx,
        isPercent,
        isQuantity,
        precededByCost,
        isZeroCost: false,
      });
    }

    const moneyTokens = tokens.filter((t) => !t.isPercent && !t.isQuantity);
    for (const t of moneyTokens) {
      if (t.precededByCost && /^0+(?:\.0{1,2})?$/.test(t.norm)) {
        t.isZeroCost = true;
        continue;
      }
      const check = parseBahtToSatang(t.raw);
      if (!check.ok) return { status: 'error', message: check.error };
    }

    if (moneyTokens.length === 0) {
      if (tokens.some((t) => t.isPercent)) {
        return { status: 'error', message: 'พบเฉพาะเปอร์เซ็นต์ ยังไม่พบจำนวนเงินบาท' };
      }
      return { status: 'need_amount', message: 'พบเฉพาะจำนวนหน่วย ยังไม่พบจำนวนเงินบาท' };
    }

    const hasQuestion = /[?？]|ไหม(?:\s|$)|หรือเปล่า|รึเปล่า/.test(lower);
    const hasDiscount = /ส่วนลด|ลดราคา|(?:^|\s)ลด\s*\d|หลังหัก(?:ค่า|ส่วนลด)/.test(lower) || tokens.some((t) => t.isPercent);
    const hasCard = /บัตรเครดิต|รูดบัตร|ค่าบัตร|รูด\s*visa|รูด\s*master|เครดิตการ์ด|credit\s*card|\bvisa\b/i.test(lower);
    const hasExample = /ทดลองพิมพ์|ตัวอย่าง/.test(lower);
    const hasLossWord = /ขาดทุน/.test(lower);
    const hasSplitReceipt = /รับแล้ว|จ่ายแล้วบางส่วน|บางส่วน|ครึ่งนึง|ครึ่งหนึ่ง|แค่ครึ่ง|อีกครึ่ง|จ่ายมาไม่ครบ|ไม่ครบ|บางยอด|งวดแรก|ผ่อน|สดครึ่ง|เชื่อครึ่ง|สดและ(?:ขาย)?เชื่อ|สดบวกเชื่อ|paid\s*half|partial/i.test(lower);
    const hasExplicitCash = /เงินสด|จ่ายสด|รับเงินสด|รับสด|โอนแล้ว(?!บางส่วน)|จ่ายครบ|รับครบ/.test(lower);
    const hasExplicitCredit = /ขายเชื่อ|เชื่อ(?!ม)|(?<!บัตร)เครดิต(?!การ์ด)|ค้าง(?:จ่าย|รับ|ชำระ)?|วางบิล|ติด.{0,8}ไว้|ติดหนี้|ยังไม่(?:ได้)?(?:จ่าย|ชำระ|รับ|เก็บ|โอน)/.test(lower);
    const hasConflictingPay = hasExplicitCash && hasExplicitCredit;
    const hasAmbiguousSettlement = /รอโอน|นัดจ่าย|เซ็นไว้|ยังไม่ได้เงิน|ยังมิได้รับเงิน|ติดก่อน|ขอแปะไว้|แปะไว้ก่อน|เก็บปลายทาง|\bcod\b|pending(?:\s*payment)?|on\s*credit|เช็คลงวันที่ล่วงหน้า|เช็คล่วงหน้า|เทิร์น|หักของเก่า|แลกใหม่|แลกสินค้า|trade-?in|เงินยังไม่เข้า|โอนล้มเหลว|สลิปปลอม|ปัดเศษ|หักโปร|รอลดยอด|หักค่ารูด|โอนผิดบัญชี|รับเป็นทอง|แทนเงินสด/i.test(lower);
    const hasPriorPeriod = /เดือนที่แล้ว|ปีที่แล้ว|งวดก่อน|บิลเก่า/.test(lower);
    const hasQuantity = tokens.some((t) => t.isQuantity);
    const hasIncomePolarity = /รายได้|รายรับ|รับค่า|เก็บค่า|(?:ลูกค้า|ผู้เช่า|ธนาคาร|คู่ค้า).{0,10}(?:จ่าย|โอน|ให้)|(?:ได้|รับเงิน|รับโอน)\s*(?:ค่า|ดอกเบี้ย)|(?:^|\s)รับ(?!คืน|มัดจำ|ซื้อ|ของ|จ้าง|สมัคร|เหมา|ส่ง|มอบ).{1,16}ได้/.test(lower);
    const isAssetDisposal = /ขาย.*(?:อุปกรณ์?|เครื่องจักร|เครื่องชง|เครื่องพิมพ์|คอมพิวเตอร์|คอมเก่า|โต๊ะ|เก้าอี้|แอร์|ตู้เย็น|ลิขสิทธิ์|สิทธิบัตร|สินทรัพย์|ที่ดิน|อาคาร|สำนักงาน|เฟอร์นิเจอร์|ทรัพย์สิน|โน้ตบุ๊ก|โน๊ตบุ๊ค|แล็ปท็อป|รถ(?:บริษัท|ร้าน|ยนต์|กระบะ|ตู้|มอเตอร์ไซค์|เก่า))/.test(lower);
    const hasCostMention = /(?:ต้นทุน|(?<!ขาด|ลง|ใส่|เพิ่ม|เงิน|ถอน|ตั้ง)ทุน(?!เจ้าของ))/.test(lower);
    const hasUnresolvedCost = hasCostMention && !moneyTokens.some((t) => t.precededByCost);
    const isCredit = /เชื่อ|(?<!บัตร)เครดิต(?!การ์ด)|ค้าง(?:จ่าย|รับ|ชำระ)?|วางบิล|ติด.{0,8}ไว้|ติดหนี้|ยังไม่(?:ได้)?(?:จ่าย|ชำระ|รับ|เก็บ|โอน)/.test(lower);
    const payMode = isCredit ? 'credit' : 'cash';

    // Stage 4: Multi-number check using RAW moneyTokens.length (never deduplicated)
    if (moneyTokens.length > 1) {
      const saleOccurrences = (lower.match(/ขาย/g) || []).length;
      const hasAmbiguousCostQualifier = /(?:รวม|หัก|บวก)\s*(?:ต้นทุน|(?<!ขาด|ลง|ใส่|เพิ่ม|เงิน|ถอน|ตั้ง)ทุน(?!เจ้าของ))/.test(forAmt);
      const isCleanSaleCost = moneyTokens.length === 2
        && saleOccurrences === 1
        && !hasQuestion && !hasDiscount && !hasCard && !hasExample
        && !hasSplitReceipt && !hasConflictingPay && !hasAmbiguousSettlement
        && !hasDateConflict && !hasIncompleteDate && !shortYearIso && !hasQuantity && !forceAmbiguousUnpaidSale
        && !hasAmbiguousCostQualifier && !hasUnresolvedCost
        && !/ซื้อ/.test(lower)
        && !/มัดจำ/.test(lower)
        && !isAssetDisposal
        && detectExpenseCodes(lower).length === 0;
      if (isCleanSaleCost) {
        const costTokObj = moneyTokens.find((t) => t.precededByCost);
        const saleTokObj = moneyTokens.find((t) => t !== costTokObj);
        if (costTokObj && saleTokObj && !saleTokObj.isZeroCost
          && parseBahtToSatang(saleTokObj.raw).ok
          && (costTokObj.isZeroCost || parseBahtToSatang(costTokObj.raw).ok)) {
          return {
            status: 'ready',
            draft: withDate({
              type: 'sale',
              amount: saleTokObj.norm,
              cost: costTokObj.isZeroCost ? '' : costTokObj.norm,
              payMode,
              note: raw,
            }, extractedDate),
            reason: isCredit ? 'ขายเชื่อและต้นทุนขาย' : 'ขายสดและต้นทุนขาย',
          };
        }
      }

      const hasBuyAndSellVerbs = /ซื้อ/.test(lower) && /ขาย/.test(lower) && !/ซื้อ.{0,16}มา(?:ชง|ทำ|ต้ม|อบ|ทอด|ผัด|ปั่น|ปรุง|ประกอบ|ห่อ|แพ็ก|แพ็ค|ใช้|ผลิต)?ขาย/.test(lower);
      if (hasBuyAndSellVerbs) {
        return {
          status: 'ambiguous',
          message: 'พบหลายรายการในบรรทัดเดียว กรุณาแยกพิมพ์ทีละบรรทัด',
          choices: [],
        };
      }

      const uniqueSorted = [...new Set(moneyTokens.filter((t) => !t.isZeroCost).map((t) => t.norm))].sort((a, b) => Number(b) - Number(a));
      const strippedText = forAmt.replace(/\d[\d,]*(?:\.\d+)?/g, '').replace(/\s{2,}/g, ' ').trim();
      const draftDate = extractedDate || shortYearIso;
      return {
        status: 'ambiguous',
        message: 'พบหลายตัวเลขหรือเงื่อนไขขัดแย้ง เลือกยอดเงินที่ต้องการ:',
        choices: uniqueSorted.map((amtStr) => {
          const reparseText = (strippedText ? strippedText + ' ' : '') + amtStr;
          const single = parseQuickText(reparseText);
          if (single && single.status === 'ready' && single.draft) {
            return { label: `${single.reason} ${amtStr} บาท`, draft: withDate({ ...single.draft, amount: amtStr, note: raw }, draftDate) };
          }
          return { label: `ใช้ยอด ${amtStr} บาท`, reparseText, originalNote: raw, date: draftDate };
        }),
      };
    }

    const amountToken = moneyTokens[0];
    if (amountToken.precededByCost) {
      return { status: 'need_amount', message: 'พบเฉพาะต้นทุน ยังไม่พบราคาขาย' };
    }

    const amountRaw = amountToken.norm;

    const effectiveDate = extractedDate || shortYearIso;

    // Stage 5: Forced-review patterns (always ambiguous)
    if (hasDateConflict) {
      let relativeOffsetDays = null;
      if (/(?:เมื่อวานซืน|วานซืน)/.test(lower)) relativeOffsetDays = -2;
      else if (/(?:เมื่อวานนี้|เมื่อวาน|วานนี้|เมื่อคืน)/.test(lower)) relativeOffsetDays = -1;
      const guessedType = /ขาย/.test(lower) && !/ซื้อ/.test(lower)
        ? 'sale'
        : (/ซื้อ.*มา(?:ชง|ทำ|ต้ม|อบ|ทอด|ผัด|ปั่น|ปรุง|ประกอบ|ห่อ|แพ็ก|แพ็ค|ใช้|ผลิต)?ขาย|ซื้อสต็อก|ซื้อวัตถุดิบ/.test(lower) ? 'buy_inventory' : null);
      const msg = hasRelativeDate && !extractedDate
        ? 'พบวันที่อ้างอิงในข้อความ กรุณายืนยันวันที่จริงในแบบละเอียด'
        : 'พบวันที่อ้างอิงที่ไม่ชัดเจนหรือหลายวันที่ กรุณายืนยันวันที่ในแบบละเอียด';
      return {
        status: 'ambiguous',
        message: msg,
        choices: [],
        prefill: {
          amount: amountRaw,
          note: raw,
          date: extractedDate || shortYearIso || null,
          relativeOffsetDays,
          type: guessedType,
        },
      };
    }
    if (hasUnresolvedCost) {
      return {
        status: 'ambiguous',
        message: 'พบคำว่าต้นทุนแต่ยอดต้นทุนไม่ชัดเจน กรุณากรอกในแบบละเอียด',
        choices: [],
      };
    }
    if (/(?:อุปกรณ์|เครื่องจักร|เครื่องชง|เครื่องพิมพ์|คอมพิวเตอร์|คอม|แอร์|ตู้เย็น|โต๊ะ|เก้าอี้|เคาน์เตอร์)/.test(lower)
      && /(?:หาย|เสียหาย|พัง|ชำรุด|แตก|หัก|ทิ้ง|ทำลาย)/.test(lower)) {
      return {
        status: 'ambiguous',
        message: 'ไม่รองรับการตัดจำหน่ายหรือบันทึกอุปกรณ์ชำรุด/สูญหาย',
        choices: [],
      };
    }
    if (hasLossWord) {
      return {
        status: 'ambiguous',
        message: 'พบคำว่า "ขาดทุน" เลือกบันทึกเฉพาะยอดขาย หรือแยกยอดขายและต้นทุนในแบบละเอียด:',
        choices: [
          { label: 'ขายสด (บันทึกเฉพาะยอดขาย)', draft: withDate({ type: 'sale', amount: amountRaw, payMode: 'cash', cost: '', note: raw }, effectiveDate) },
        ],
      };
    }
    if (hasExample) {
      return {
        status: 'ambiguous',
        message: 'ข้อความระบุว่าเป็นตัวอย่าง ยืนยันก่อนบันทึก:',
        choices: [
          { label: 'ขายสด (4100)', draft: withDate({ type: 'sale', amount: amountRaw, payMode: 'cash', cost: '', note: raw }, effectiveDate) },
          { label: 'ซื้อของมาขาย (สต็อก 1130)', draft: withDate({ type: 'buy_inventory', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
          { label: 'จ่ายค่าใช้จ่าย (5270)', draft: withDate({ type: 'expense', expenseCode: '5270', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
        ],
      };
    }
    if (/(?:เงินเดือน|ค่าจ้าง)เจ้าของ/.test(lower)) {
      return {
        status: 'ambiguous',
        message: 'เงินเดือนเจ้าของ เลือกว่าจะบันทึกเป็นเงินถอนส่วนตัวหรือค่าใช้จ่าย:',
        choices: [
          { label: 'เงินถอนใช้ส่วนตัว (3200)', draft: withDate({ type: 'drawings', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
          { label: 'เงินเดือน (5220)', draft: withDate({ type: 'expense', expenseCode: '5220', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
        ],
      };
    }
    if (/ตัดล่วงหน้า/.test(lower) && !/ตัด.*จ่ายล่วงหน้า/.test(lower) && /จ่าย/.test(lower)) {
      const expHits = detectExpenseCodes(lower);
      const code = expHits.length ? expHits[0].code : '5270';
      return {
        status: 'ambiguous',
        message: 'พบทั้ง "จ่าย" และ "ตัดล่วงหน้า" เลือกรายการที่ต้องการ:',
        choices: [
          { label: 'ตัดค่าใช้จ่ายล่วงหน้า (ไม่ใช้เงินสด)', draft: withDate({ type: 'use_prepaid', expenseCode: code, amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
          { label: 'จ่ายค่าใช้จ่ายล่วงหน้า (1140)', draft: withDate({ type: 'prepaid', prepaidKind: 'operating', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
        ],
      };
    }
    if (forceAmbiguousUnpaidSale) {
      return {
        status: 'ambiguous',
        message: 'ลูกค้ายังไม่โอน ยืนยันเป็นการขายเชื่อ:',
        choices: [
          { label: 'ขายเชื่อ (ลูกหนี้การค้า 1120)', draft: withDate({ type: 'sale', amount: amountRaw, payMode: 'credit', cost: '', note: raw }, effectiveDate) },
        ],
      };
    }
    if (/(?:รับ|ลูกค้า(?:โอน|จ่าย))(?:เงิน)?มัดจำ/.test(lower) && /ส่งมอบ|ส่งของแล้ว|ส่งงานแล้ว/.test(lower)) {
      return {
        status: 'ambiguous',
        message: 'พบทั้งรับมัดจำและส่งมอบงาน เลือกบันทึกแยกขั้นตอน:',
        choices: [
          { label: 'รับเงินมัดจำ (2140)', draft: withDate({ type: 'unearned', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
          { label: 'รับรู้รายได้จากมัดจำ (2140→4100)', draft: withDate({ type: 'earn_unearned', amount: amountRaw, payMode: 'cash', cost: '', note: raw }, effectiveDate) },
        ],
      };
    }
    if (/(?:(?<!ลูกค้า)จ่าย|วาง|(?<!ลูกค้า)โอน)(?:เงิน)?มัดจำ/.test(lower)) {
      return {
        status: 'ambiguous',
        message: 'การจ่ายมัดจำไม่ใช่รายได้รับล่วงหน้า เลือกหมวดที่ต้องการ:',
        choices: [
          { label: 'ค่าใช้จ่ายจ่ายล่วงหน้า', draft: withDate({ type: 'prepaid', prepaidKind: 'operating', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
          { label: 'ค่าใช้จ่ายดำเนินงานอื่น', draft: withDate({ type: 'expense', expenseCode: '5270', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
        ],
      };
    }
    if (/จ่ายดอกเบี้ยและเงินต้น|เงินต้นและดอกเบี้ย/.test(lower)) {
      return {
        status: 'ambiguous',
        message: 'รวมทั้งเงินต้นและดอกเบี้ย กรุณาแยกบันทึกเป็น 2 รายการ:',
        choices: [
          { label: 'คืนเงินต้นกู้ (ลดหนี้ 2210)', draft: withDate({ type: 'repay_loan', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
          { label: 'ดอกเบี้ยจ่าย (5310)', draft: withDate({ type: 'expense', expenseCode: '5310', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
        ],
      };
    }
    if (/(?:จ่าย|ชำระ|ส่ง|ผ่อน|หัก|ตัด).{0,10}(?:หนี้|งวด|ค่างวด|เงิน)?กู้/.test(lower) && !/คืนเงินกู้|จ่ายเงินต้น|ชำระเงินต้น|โอนคืนเงินต้น|คืนเงินต้น/.test(lower)) {
      return {
        status: 'ambiguous',
        message: 'เลือกส่วนประกอบของการจ่ายเงินกู้:',
        choices: [
          { label: 'คืนเงินต้นกู้ (ลดหนี้ 2210)', draft: withDate({ type: 'repay_loan', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
          { label: 'ดอกเบี้ยจ่าย (5310)', draft: withDate({ type: 'expense', expenseCode: '5310', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
        ],
      };
    }
    if (/(?:จ่าย|ชำระ).*(?:ค้างจ่าย|ที่ค้างไว้)/.test(lower)
      && !/^(?:จ่าย|ชำระ|โอนชำระ)(?:ค่าใช้จ่าย|ภาษี|ดอกเบี้ย)?ค้างจ่าย(?:\s|$|\d)/.test(lower)
      && !/(?:จ่าย|ชำระ|โอนชำระ).+ที่ตั้งค้างไว้/.test(lower)
      && !/(?:จ่าย|ชำระ|โอนชำระ)ภาษี(?:เงินได้)?ค้างจ่าย/.test(lower)
      && !/(?:จ่าย|ชำระ|โอนชำระ)ดอกเบี้ย(?:ที่ตั้ง)?ค้าง(?:จ่าย|ไว้)/.test(lower)) {
      const expHits = detectExpenseCodes(lower);
      const expCode = expHits.length ? expHits[0].code : '5270';
      return {
        status: 'ambiguous',
        message: 'เลือกว่าจะจ่ายล้างหนี้ค้างจ่ายเดิม หรือบันทึกค่าใช้จ่ายใหม่แบบค้างจ่าย:',
        choices: [
          { label: 'จ่ายยอดค้างจ่ายเดิม (ลดหนี้ 2120)', draft: withDate({ type: 'pay_ap', payTarget: '2120', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
          { label: 'บันทึกค่าใช้จ่ายใหม่แบบค้างจ่าย', draft: withDate({ type: 'expense', expenseCode: expCode, amount: amountRaw, payMode: 'credit', note: raw }, effectiveDate) },
        ],
      };
    }
    if (/ตัดหนี้สูญ/.test(lower) && !/ค่าเผื่อ/.test(lower)) {
      return {
        status: 'ambiguous',
        message: 'รองรับเฉพาะการตั้งค่าเผื่อหนี้สงสัยจะสูญ:',
        choices: [
          { label: 'ตั้งค่าเผื่อหนี้สงสัยจะสูญ (5290/1125)', draft: withDate({ type: 'adjust_noncash', adjustKind: 'bad_debt', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
        ],
      };
    }
    if (/จ่ายภาษี(?:รถ|ป้าย|ที่ดิน|โรงเรือน|ธุรกิจเฉพาะ)/.test(lower)) {
      return {
        status: 'ambiguous',
        message: 'ไม่ใช่ภาษีเงินได้ (5410) เลือกหมวดค่าใช้จ่าย:',
        choices: [
          { label: 'ค่าใช้จ่ายดำเนินงานอื่น (5270)', draft: withDate({ type: 'expense', expenseCode: '5270', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
        ],
      };
    }
    if (isAssetDisposal) {
      return {
        status: 'ambiguous',
        message: 'ยังไม่มีรายการจำหน่ายสินทรัพย์ถาวร เลือกเฉพาะกรณีที่เป็นสต็อกสินค้า:',
        choices: [
          { label: 'ขายสินค้า (ถ้าเป็นสต็อกของร้าน)', draft: withDate({ type: 'sale', amount: amountRaw, payMode, cost: '', note: raw }, effectiveDate) },
        ],
      };
    }
    if (/ซือ.*มาขาย/.test(lower) && !/ซื้อ.*มาขาย/.test(lower)) {
      return {
        status: 'ambiguous',
        message: 'ยืนยันรายการซื้อของมาขาย:',
        choices: [
          { label: 'ซื้อของมาขาย (สต็อก 1130)', draft: withDate({ type: 'buy_inventory', amount: amountRaw, payMode, note: raw }, effectiveDate) },
        ],
      };
    }
    if (/ลงทุน.*หุ้น|ซื้อหุ้น/.test(lower)) {
      return {
        status: 'ambiguous',
        message: 'ไม่รองรับบัญชีเงินลงทุนในหลักทรัพย์',
        choices: [],
      };
    }
    if (/(?:ลงทุน|ใส่ทุน|เพิ่มทุน)/.test(lower) && /(?:ซื้อ|ทำ|จ่าย|โฆษณา|ถอน)/.test(lower)) {
      const choices = [];
      if (/ถอน/.test(lower)) {
        choices.push({ label: 'เงินถอนใช้ส่วนตัว (3200)', draft: withDate({ type: 'drawings', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) });
      } else if (/โฆษณา/.test(lower)) {
        choices.push({ label: 'ค่าโฆษณา/การตลาด (5250)', draft: withDate({ type: 'expense', expenseCode: '5250', amount: amountRaw, payMode, note: raw }, effectiveDate) });
      } else {
        choices.push({ label: 'ซื้ออุปกรณ์ร้าน (1210)', draft: withDate({ type: 'buy_equipment', amount: amountRaw, payMode, note: raw }, effectiveDate) });
        choices.push({ label: 'ซื้อของมาขาย (สต็อก 1130)', draft: withDate({ type: 'buy_inventory', amount: amountRaw, payMode, note: raw }, effectiveDate) });
        choices.push({ label: 'จ่ายค่าใช้จ่าย (5270)', draft: withDate({ type: 'expense', expenseCode: '5270', amount: amountRaw, payMode, note: raw }, effectiveDate) });
      }
      choices.push({ label: 'ลงเงินเปิดร้าน (ทุนเจ้าของ 3100)', draft: withDate({ type: 'invest', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) });
      return { status: 'ambiguous', message: 'พบคำว่า "ลงทุน" ร่วมกับรายการอื่น เลือกประเภทที่ต้องการ:', choices };
    }
    if (/(?:^|\s)เปิดร้าน/.test(lower) && /ได้/.test(lower) && !/ขาย/.test(lower)) {
      return {
        status: 'ambiguous',
        message: 'ยืนยันรายการเปิดร้านที่ได้รับเงิน:',
        choices: [
          { label: 'ขายสด (รายได้ 4100)', draft: withDate({ type: 'sale', amount: amountRaw, payMode: 'cash', cost: '', note: raw }, effectiveDate) },
          { label: 'ลงเงินเปิดร้าน (ทุนเจ้าของ 3100)', draft: withDate({ type: 'invest', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
        ],
      };
    }
    if (/ลูกค้าโอน(?!.*(?:หนี้|ชำระ|มัดจำ))/.test(lower) && !/ขาย/.test(lower)) {
      return {
        status: 'ambiguous',
        message: 'ลูกค้าโอนเงิน เลือกรายการที่ต้องการ:',
        choices: [
          { label: 'ขายสด (รับเงินแล้ว)', draft: withDate({ type: 'sale', amount: amountRaw, payMode: 'cash', cost: '', note: raw }, effectiveDate) },
          { label: 'รับชำระลูกหนี้ (ลูกค้าจ่ายหนี้เก่า)', draft: withDate({ type: 'collect_ar', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
        ],
      };
    }
    if (/ค่าที่ขายของ/.test(lower)) {
      return {
        status: 'ambiguous',
        message: 'เลือกหมวดค่าใช้จ่ายสำหรับ "ค่าที่ขายของ":',
        choices: [
          { label: 'ค่าเช่าและสถานที่ (5210)', draft: withDate({ type: 'expense', expenseCode: '5210', amount: amountRaw, payMode, note: raw }, effectiveDate) },
          { label: 'ค่าใช้จ่ายดำเนินงานอื่น (5270)', draft: withDate({ type: 'expense', expenseCode: '5270', amount: amountRaw, payMode, note: raw }, effectiveDate) },
        ],
      };
    }
    if (hasPriorPeriod) {
      const expHits = detectExpenseCodes(lower);
      if (expHits.length > 0) {
        return {
          status: 'ambiguous',
          message: 'รายการอ้างถึงงวดก่อน เลือกว่าจะจ่ายล้างค้างจ่ายเดิมหรือลงงวดนี้:',
          choices: [
            { label: 'จ่ายล้างค่าใช้จ่ายค้างจ่ายเดิม (2120)', draft: withDate({ type: 'pay_ap', payTarget: '2120', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) },
            { label: 'บันทึกเป็นค่าใช้จ่ายงวดนี้', draft: withDate({ type: 'expense', expenseCode: expHits[0].code, amount: amountRaw, payMode, note: raw }, effectiveDate) },
          ],
        };
      }
    }

    // Collect ALL matching intent candidates independently (never first-if-wins)
    const candidates = [];
    const addCand = (label, draft, reason) => {
      candidates.push({ label, draft: withDate(draft, effectiveDate), reason });
    };

    const isUsePrepaidPhrase = /ตัด(?:จ่าย|ค่า|ประกัน|ดอกเบี้ย).*ล่วงหน้า|ตัด(?:จ่าย)?ล่วงหน้า/.test(lower);
    const isEarnUnearnedPhrase = /ส่งมอบมัดจำ|รับรู้มัดจำ|รับรู้รายได้รับล่วงหน้า/.test(lower);
    const isUnearnedPhrase = !isEarnUnearnedPhrase && (/(?:รับ|ลูกค้า(?:โอน|จ่าย)?)(?:เงิน)?มัดจำ|ลูกค้า(?:จ่าย|โอน)ล่วงหน้า|รับล่วงหน้า|รายได้รับล่วงหน้า/.test(lower));
    const isPrepaidPhrase = !isUsePrepaidPhrase && !isUnearnedPhrase && !hasIncomePolarity && /(?:จ่าย|ค่า|ประกัน|ดอกเบี้ย).*ล่วงหน้า/.test(lower);
    const isTaxPayablePay = /(?:จ่าย|ชำระ|โอนชำระ)ภาษี(?:เงินได้)?ค้างจ่าย/.test(lower);
    const isIntAccruedPay = /(?:จ่าย|ชำระ|โอนชำระ)ดอกเบี้ย(?:ที่ตั้ง)?ค้าง(?:จ่าย|ไว้)/.test(lower);
    const isEquipApPay = /(?:จ่าย|ชำระ|โอนชำระ)(?:หนี้)?เจ้าหนี้.*(?:อุปกรณ์?|เครื่องจักร|เครื่องชง|คอมพิวเตอร์|โต๊ะ|เก้าอี้|แอร์|ตู้เย็น|เคาน์เตอร์)/.test(lower);
    const isIntangApPay = /(?:จ่าย|ชำระ|โอนชำระ)(?:หนี้)?เจ้าหนี้.*(?:ลิขสิทธิ์|สิทธิบัตร|เครื่องหมายการค้า|ไม่มีตัวตน|ซอฟต์แวร์)/.test(lower);
    const isAccruedPay = !isTaxPayablePay && !isIntAccruedPay && (
      /^(?:จ่าย|ชำระ|โอนชำระ)(?:ค่าใช้จ่าย)?ค้างจ่าย(?:\s|$|\d)/.test(lower)
      || /(?:จ่าย|ชำระ|โอนชำระ).+ที่ตั้งค้างไว้/.test(lower)
    );
    const isSupplierPay = !isEquipApPay && !isIntangApPay && /(?:จ่าย|ชำระ|โอนชำระ)(?:หนี้)?เจ้าหนี้|คืนหนี้เจ้าหนี้|จ่ายหนี้การค้า/.test(lower);
    const isAnyPayAp = isTaxPayablePay || isIntAccruedPay || isEquipApPay || isIntangApPay || isAccruedPay || isSupplierPay;
    const isDepreciation = /ค่าเสื่อม/.test(lower);
    const isAmortization = /ตัดจำหน่าย/.test(lower);
    const isBadDebt = /ค่าเผื่อหนี้|หนี้สงสัยจะสูญ/.test(lower);
    const isAdjustPhrase = isDepreciation || isAmortization || isBadDebt;

    if (/ลงเงิน|ใส่ทุน|เพิ่มทุน|เงินทุน|ลงเปิดร้าน|(?:เอา)?เงิน(?:ส่วนตัว)?.*เปิดร้าน|ลงทุน(?!.*(?:หุ้น|ซื้อ|ทำ|จ่าย|โฆษณา|ถอน))|(?:^|\s)เปิดร้าน(?!.*(?:ขาย|ค่าเช่า|ซื้อ|จ่าย|ได้))/.test(lower)
      && !/(?:ลงทุน|ใส่ทุน|เพิ่มทุน).*(?:ซื้อ|ทำ|จ่าย|โฆษณา|ถอน|กับ)/.test(lower)) {
      addCand('ลงเงินเปิดร้าน (ทุนเจ้าของ)', { type: 'invest', amount: amountRaw, payMode: 'cash', note: raw }, 'ลงทุนเจ้าของ');
    }
    if (/ดอกเบี้ยรับ|รับดอกเบี้ย|ได้ดอกเบี้ย|ธนาคารจ่ายดอกเบี้ย|ดอกเบี้ยเงินฝาก|ดอกเบี้ยเข้า|รับ(?:เงิน)?ค่าเช่า|ผู้เช่าจ่ายค่าเช่า|ค่าเช่ารับ|รายได้อื่น/.test(lower)) {
      addCand('รายได้อื่น (4200)', { type: 'other_income', amount: amountRaw, payMode: 'cash', note: raw }, 'รายได้อื่น');
    }
    if (isTaxPayablePay) {
      addCand('จ่ายภาษีเงินได้ค้างจ่าย (2130)', { type: 'pay_ap', payTarget: '2130', amount: amountRaw, payMode: 'cash', note: raw }, 'จ่ายภาษีค้างจ่าย');
    }
    if (isIntAccruedPay) {
      addCand('จ่ายดอกเบี้ยค้างจ่าย (2120)', { type: 'pay_ap', payTarget: '2120_interest', amount: amountRaw, payMode: 'cash', note: raw }, 'จ่ายดอกเบี้ยค้างจ่าย');
    }
    if (isEquipApPay) {
      addCand('จ่ายเจ้าหนี้ซื้ออุปกรณ์ (2110)', { type: 'pay_ap', payTarget: '2110_equipment', amount: amountRaw, payMode: 'cash', note: raw }, 'จ่ายเจ้าหนี้ซื้ออุปกรณ์');
    }
    if (isIntangApPay) {
      addCand('จ่ายเจ้าหนี้ซื้อสินทรัพย์ไม่มีตัวตน (2110)', { type: 'pay_ap', payTarget: '2110_intangible', amount: amountRaw, payMode: 'cash', note: raw }, 'จ่ายเจ้าหนี้ซื้อสินทรัพย์ไม่มีตัวตน');
    }
    if (isAccruedPay) {
      addCand('จ่ายค่าใช้จ่ายค้างจ่าย (2120)', { type: 'pay_ap', payTarget: '2120', amount: amountRaw, payMode: 'cash', note: raw }, 'จ่ายค่าใช้จ่ายค้างจ่าย');
    }
    if (isSupplierPay) {
      addCand('จ่ายเจ้าหนี้การค้า (2110)', { type: 'pay_ap', payTarget: '2110', amount: amountRaw, payMode: 'cash', note: raw }, 'จ่ายเจ้าหนี้การค้า');
    }
    if (!isTaxPayablePay && /ตั้งภาษี(?:เงินได้)?|ภาษีเงินได้|จ่ายภาษีเงินได้|(?:^|\s)จ่ายภาษี(?:\s|$|\d)/.test(lower)) {
      const taxMode = /ตั้ง|ค้าง|เชื่อ|ยังไม่จ่าย/.test(lower) ? 'credit' : 'cash';
      addCand(taxMode === 'credit' ? 'ตั้งภาษีเงินได้ค้างจ่าย (5410/2130)' : 'จ่ายภาษีเงินได้ (5410)', { type: 'income_tax', amount: amountRaw, payMode: taxMode, note: raw }, taxMode === 'credit' ? 'ตั้งภาษีเงินได้ค้างจ่าย' : 'จ่ายภาษีเงินได้');
    }
    if (/คืนเงินกู้|คืนเงิน(?:ที่)?ยืม|(?:จ่าย|ชำระ|โอนคืน|คืน)เงินต้น/.test(lower)) {
      addCand('คืนเงินต้นกู้ (2210)', { type: 'repay_loan', amount: amountRaw, payMode: 'cash', note: raw }, 'คืนเงินต้นกู้');
    } else if (/คืนเงิน/.test(lower)) {
      addCand('คืนเงินต้นกู้/เงินยืม', { type: 'repay_loan', amount: amountRaw, payMode: 'cash', note: raw }, 'คืนเงินต้นกู้');
      addCand('จ่ายเจ้าหนี้การค้า', { type: 'pay_ap', payTarget: '2110', amount: amountRaw, payMode: 'cash', note: raw }, 'จ่ายเจ้าหนี้การค้า');
    }
    if (/(?:รับ|ได้)เงินกู้|(?:^|\s)กู้(?:เงิน|ธนาคาร|แบงก์)?(?!ภัย)/.test(lower) && !/คืน|จ่าย|ชำระ|ส่ง|งวด|ผ่อน|หัก|ตัด|ดอกเบี้ย|เงินต้น|ยื่น|ขอ|ไม่ผ่าน|อนุมัติ/.test(lower)) {
      addCand('กู้เงินธนาคาร (2210)', { type: 'loan', amount: amountRaw, payMode: 'cash', note: raw }, 'กู้เงินธนาคาร');
    }
    if (/ถอนใช้|(?:ถอน|เบิก)เงิน.*ส่วนตัว|ถอนส่วนตัว/.test(lower)) {
      addCand('เจ้าของถอนเงินใช้ส่วนตัว (3200)', { type: 'drawings', amount: amountRaw, payMode: 'cash', note: raw }, 'ถอนเงินส่วนตัว');
    }
    if (!isUnearnedPhrase && !/มัดจำ/.test(lower) && !/ค้าง|ไม่|หนี(?!้)|ผิดนัด|ทวง|เลื่อน|ต้อง|ขอ/.test(lower) && /รับเงิน(?:จาก)?ลูกหนี้|รับชำระลูกหนี้|รับชำระหนี้(?:เก่า)?(?:จาก)?ลูก(?:ค้า|หนี้)|ลูกหนี้.*(?:จ่าย|โอน|ชำระ|คืน)|ลูกค้า.*(?:จ่ายหนี้|ชำระหนี้|คืนหนี้|โอนชำระ)/.test(lower)) {
      addCand('รับชำระจากลูกหนี้ (1120)', { type: 'collect_ar', amount: amountRaw, payMode: 'cash', note: raw }, 'รับชำระลูกหนี้');
    }
    if (isDepreciation) {
      addCand('ค่าเสื่อมราคา (5280/1215)', { type: 'adjust_noncash', adjustKind: 'depreciation', amount: amountRaw, payMode: 'cash', note: raw }, 'ค่าเสื่อมราคา');
    }
    if (isAmortization) {
      addCand('ค่าตัดจำหน่าย (5285/1225)', { type: 'adjust_noncash', adjustKind: 'amortization', amount: amountRaw, payMode: 'cash', note: raw }, 'ค่าตัดจำหน่าย');
    }
    if (isBadDebt) {
      addCand('ตั้งค่าเผื่อหนี้สงสัยจะสูญ (5290/1125)', { type: 'adjust_noncash', adjustKind: 'bad_debt', amount: amountRaw, payMode: 'cash', note: raw }, 'ค่าเผื่อหนี้สงสัยจะสูญ');
    }
    if (isUsePrepaidPhrase) {
      const expHits = detectExpenseCodes(lower);
      if (expHits.length === 0) {
        addCand('ตัดค่าใช้จ่ายล่วงหน้า (5270)', { type: 'use_prepaid', expenseCode: '5270', amount: amountRaw, payMode: 'cash', note: raw }, 'ตัดค่าใช้จ่ายล่วงหน้า');
      } else {
        for (const h of expHits) {
          addCand('ตัดค่าใช้จ่ายล่วงหน้า (' + h.code + ' ' + h.reason + ')', { type: 'use_prepaid', expenseCode: h.code, amount: amountRaw, payMode: 'cash', note: raw }, 'ตัดค่าใช้จ่ายล่วงหน้า');
        }
      }
    }
    if (isPrepaidPhrase) {
      const expHits = detectExpenseCodes(lower);
      const hasInt = expHits.some((h) => h.code === '5310');
      const hasOther = expHits.some((h) => h.code !== '5310');
      if (hasInt && !hasOther) {
        addCand('จ่ายดอกเบี้ยล่วงหน้า (1140)', { type: 'prepaid', prepaidKind: 'interest', amount: amountRaw, payMode: 'cash', note: raw }, 'ดอกเบี้ยจ่ายล่วงหน้า');
      } else if (hasInt && hasOther) {
        addCand('จ่ายดอกเบี้ยล่วงหน้า (1140)', { type: 'prepaid', prepaidKind: 'interest', amount: amountRaw, payMode: 'cash', note: raw }, 'ดอกเบี้ยจ่ายล่วงหน้า');
        addCand('จ่ายค่าใช้จ่ายล่วงหน้า (1140)', { type: 'prepaid', prepaidKind: 'operating', amount: amountRaw, payMode: 'cash', note: raw }, 'ค่าใช้จ่ายจ่ายล่วงหน้า');
      } else {
        addCand('จ่ายค่าใช้จ่ายล่วงหน้า (1140)', { type: 'prepaid', prepaidKind: 'operating', amount: amountRaw, payMode: 'cash', note: raw }, 'ค่าใช้จ่ายจ่ายล่วงหน้า');
      }
    }
    if (isEarnUnearnedPhrase) {
      addCand('รับรู้รายได้จากเงินมัดจำ (2140→4100)', { type: 'earn_unearned', amount: amountRaw, payMode: 'cash', cost: '', note: raw }, 'รับรู้รายได้จากมัดจำ');
    }
    if (isUnearnedPhrase) {
      addCand('รับเงินมัดจำ/ล่วงหน้า (2140)', { type: 'unearned', amount: amountRaw, payMode: 'cash', note: raw }, 'รับเงินมัดจำ');
    }
    if (/ซื้อ.*มา(?:ชง|ทำ|ต้ม|อบ|ทอด|ผัด|ปั่น|ปรุง|ประกอบ|ห่อ|แพ็ก|แพ็ค|ใช้|ผลิต)?ขาย|เข้าสต็อก|ซื้อสต็อก|ซื้อวัตถุดิบ|สั่งวัตถุดิบ|ซื้อสินค้ามาขาย|ซื้อเมล็ด/.test(lower)) {
      if (/(?:กล่อง(?:พัสดุ)?|ถุง|ซอง)/.test(lower) && !/สต็อก/.test(lower)) {
        addCand('จ่ายค่าใช้จ่ายร้าน (วัสดุบรรจุภัณฑ์)', { type: 'expense', expenseCode: '5270', amount: amountRaw, payMode, note: raw }, 'ค่าวัสดุบรรจุภัณฑ์');
        addCand('ซื้อของมาขาย (สต็อก)', { type: 'buy_inventory', amount: amountRaw, payMode, note: raw }, 'ซื้อสินค้าเข้าสต็อก');
      } else {
        addCand('ซื้อของมาขาย (สต็อก 1130)', { type: 'buy_inventory', amount: amountRaw, payMode, note: raw }, 'ซื้อสินค้าเข้าสต็อก');
      }
    }
    if (!isAnyPayAp && !isAmortization && !/ค่าซอฟต์แวร์|ซอฟต์แวร์.*(?:รายเดือน|รายปี)/.test(lower)
      && /ลิขสิทธิ์|สิทธิบัตร|เครื่องหมายการค้า|ไม่มีตัวตน|(?:ซื้อ|พัฒนา)ซอฟต์แวร์/.test(lower)) {
      addCand('ซื้อสินทรัพย์ไม่มีตัวตน (1220)', { type: 'buy_intangible', amount: amountRaw, payMode, note: raw }, 'ซื้อสินทรัพย์ไม่มีตัวตน');
    }
    if (!isAnyPayAp && !isAdjustPhrase && !/ซ่อม|เช่า|เช็ด|ถู|คลุม|ปู|ล้าง|ทิชชู่|แอลกอฮอล์|มาขาย|เครื่องดื่ม|เครื่องเขียน|คอมมิชชั่น|ขาย/.test(lower)
      && /(?:ซื้อ|จัดหา|สั่งซื้อ|ค่า).*(?:อุปกรณ์|เครื่องจักร|เครื่องชง|เครื่องพิมพ์|คอมพิวเตอร์|คอม|โต๊ะ|เก้าอี้|แอร์|ตู้เย็น|เคาน์เตอร์)/.test(lower)) {
      addCand('ซื้ออุปกรณ์ร้าน (1210)', { type: 'buy_equipment', amount: amountRaw, payMode, note: raw }, 'ซื้ออุปกรณ์');
    }
    if (/ขาย/.test(lower) && !/มา(?:ชง|ทำ|ต้ม|อบ|ทอด|ผัด|ปั่น|ปรุง|ประกอบ|ห่อ|แพ็ก|แพ็ค|ใช้|ผลิต)?ขาย|ผู้ขาย|คนขาย|พนักงานขาย|ที่ขาย|ของขาย|โฆษณาขาย/.test(lower)) {
      addCand(isCredit ? 'ขายเชื่อ' : 'ขายสด', { type: 'sale', amount: amountRaw, payMode, cost: '', note: raw }, isCredit ? 'ขายเชื่อ' : 'ขายสด');
    } else if (/ลูกค้าติดไว้ก่อน/.test(lower) && !/ซื้อ|มัดจำ|โอน|รับ|จ่าย|คืน/.test(lower)) {
      addCand('ขายเชื่อ (ลูกค้าติดไว้ก่อน)', { type: 'sale', amount: amountRaw, payMode: 'credit', cost: '', note: raw }, 'ขายเชื่อ');
    }
    if (!hasIncomePolarity && !isPrepaidPhrase && !isUsePrepaidPhrase && !isAnyPayAp && !isAdjustPhrase) {
      const expHits = detectExpenseCodes(lower);
      for (const h of expHits) {
        addCand(ACCOUNT_MAP[h.code].name + ' (' + h.code + ')', { type: 'expense', expenseCode: h.code, amount: amountRaw, payMode, note: raw }, h.reason);
      }
    }
    const creditSuffix = payMode === 'credit' ? ' (เชื่อ/ค้าง)' : '';
    const choiceMap = {
      drawings: () => ({ label: 'เจ้าของถอนใช้ส่วนตัว', draft: withDate({ type: 'drawings', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) }),
      expense: () => ({ label: `จ่ายค่าใช้จ่ายร้าน${creditSuffix}`, draft: withDate({ type: 'expense', expenseCode: '5270', amount: amountRaw, payMode, note: raw }, effectiveDate) }),
      loan: () => ({ label: 'กู้/ยืมเงิน (เป็นหนี้สิน)', draft: withDate({ type: 'loan', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) }),
      invest: () => ({ label: 'ลงเงินเปิดร้าน (ทุนเจ้าของ)', draft: withDate({ type: 'invest', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) }),
      collect_ar: () => ({ label: 'ลูกค้าจ่ายหนี้ให้ร้าน (รับชำระลูกหนี้)', draft: withDate({ type: 'collect_ar', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) }),
      pay_ap: () => ({ label: 'จ่ายเจ้าหนี้การค้า', draft: withDate({ type: 'pay_ap', payTarget: '2110', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) }),
      repay_loan: () => ({ label: 'คืนเงินต้นกู้/เงินยืม', draft: withDate({ type: 'repay_loan', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) }),
      other_income: () => ({ label: 'รายได้อื่น', draft: withDate({ type: 'other_income', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) }),
      sale_credit: () => ({ label: 'ขายเชื่อ (ลูกค้าติดไว้ก่อน)', draft: withDate({ type: 'sale', amount: amountRaw, payMode: 'credit', cost: '', note: raw }, effectiveDate) }),
      sale_cash: () => ({ label: 'ขายสด (รับเงินแล้ว)', draft: withDate({ type: 'sale', amount: amountRaw, payMode: 'cash', cost: '', note: raw }, effectiveDate) }),
      sale: () => ({ label: `ขายของ (รายได้)${creditSuffix}`, draft: withDate({ type: 'sale', amount: amountRaw, payMode, cost: '', note: raw }, effectiveDate) }),
      unearned: () => ({ label: 'รับเงินมัดจำ/ล่วงหน้า', draft: withDate({ type: 'unearned', amount: amountRaw, payMode: 'cash', note: raw }, effectiveDate) }),
      buy_inventory: () => ({ label: `ซื้อของมาขาย (สต็อก)${creditSuffix}`, draft: withDate({ type: 'buy_inventory', amount: amountRaw, payMode, note: raw }, effectiveDate) }),
      buy_equipment: () => ({ label: `ซื้ออุปกรณ์ร้าน${creditSuffix}`, draft: withDate({ type: 'buy_equipment', amount: amountRaw, payMode, note: raw }, effectiveDate) }),
    };
    const ask = (keys, message) => ({ status: 'ambiguous', message: message || `เลือกประเภทรายการสำหรับ "${raw}":`, choices: keys.map((k) => choiceMap[k]()) });

    if (hasIncomePolarity && candidates.length === 0) {
      const isArHint = /ลูกค้า|ลูกหนี้|ติด.{0,8}ไว้|หนี้/.test(lower);
      const saleKey = /(?:โอน|จ่าย)มาแล้ว/.test(lower) ? 'sale_cash' : 'sale';
      return ask(isArHint ? ['collect_ar', saleKey, 'other_income', 'unearned'] : [saleKey, 'other_income', 'unearned'], isArHint ? 'เลือกรายการรับเงิน:' : 'เลือกประเภทรายได้:');
    }
    if (/จ่ายหนี้|ชำระหนี้|คืนหนี้/.test(lower) && !isAnyPayAp && !/กู้/.test(lower) && candidates.length === 0) {
      const keys = /(?:โอน|จ่าย).{0,10}มา|รับ/.test(lower)
        ? ['collect_ar', 'pay_ap', 'repay_loan']
        : ['pay_ap', 'repay_loan', 'collect_ar'];
      return ask(keys, 'ใครจ่ายให้ใคร? เลือกรายการที่ต้องการ:');
    }

    // Candidate-driven hold gates (card/instalment, discount, partial/split, conflicting pay, ambiguous settlement)
    const needsSettlementHold = hasCard || hasDiscount || hasSplitReceipt || hasConflictingPay || hasAmbiguousSettlement;
    if (needsSettlementHold) {
      const holdMsg = hasCard
        ? 'พบการชำระด้วยบัตรเครดิต เลือกรูปแบบการรับจ่ายเงิน:'
        : (hasDiscount || hasSplitReceipt)
          ? 'พบส่วนลดหรือการรับจ่ายบางส่วน/ผ่อน ยืนยันยอดสุทธิที่ต้องการบันทึก:'
          : 'สถานะการรับจ่ายเงินไม่ชัดเจน กรุณาเลือกรูปแบบที่ต้องการ:';
      if (candidates.length > 0) {
        const expanded = [];
        for (const c of candidates) {
          const def = EVENT_TYPE_MAP[c.draft.type];
          if (def && def.payModes.length > 0) {
            const baseLbl = c.reason || def.label;
            expanded.push({
              label: `${baseLbl} (${def.cashLabel || 'เงินสด'})`,
              draft: { ...c.draft, payMode: 'cash' },
            });
            expanded.push({
              label: `${baseLbl} (${def.creditLabel || 'เชื่อ/ค้าง'})`,
              draft: { ...c.draft, payMode: 'credit' },
            });
          } else {
            expanded.push({ label: c.label, draft: c.draft });
          }
        }
        return { status: 'ambiguous', message: holdMsg, choices: expanded };
      }
      if (/ขาย/.test(lower)) {
        return {
          status: 'ambiguous',
          message: holdMsg,
          choices: [
            { label: 'ขายสด (รับเงินแล้ว)', draft: withDate({ type: 'sale', amount: amountRaw, payMode: 'cash', cost: '', note: raw }, effectiveDate) },
            { label: 'ขายเชื่อ (ยังไม่ได้รับเงิน)', draft: withDate({ type: 'sale', amount: amountRaw, payMode: 'credit', cost: '', note: raw }, effectiveDate) },
          ],
        };
      }
      return { status: 'ambiguous', message: holdMsg, choices: [] };
    }

    // Stage 6: Single-candidate gate
    if (candidates.length === 1 && !hasQuestion && !hasIncompleteDate && !shortYearIso) {
      return {
        status: 'ready',
        draft: candidates[0].draft,
        reason: candidates[0].reason,
      };
    }
    if (candidates.length >= 1) {
      const msg = hasQuestion
        ? 'พบเครื่องหมายคำถาม ยืนยันก่อนบันทึก:'
        : shortYearIso
          ? `พบวันที่ปี 2 หลัก ยืนยันวันที่ ${shortYearIso}:`
          : hasIncompleteDate
            ? 'วันที่ไม่ระบุปี ยืนยันใช้วันนี้:'
            : 'พบหลายความหมาย เลือกประเภทรายการ:';
      return {
        status: 'ambiguous',
        message: msg,
        choices: candidates.map((c) => ({ label: c.label, draft: c.draft })),
      };
    }

    if (/ส่วนตัว|กินเอง|ใช้เอง|เข้าบ้าน|ของตัวเอง|ค่าเทอม|ครอบครัว|ลูก(?!ค้า|หนี้|จ้าง|น้อง)|(?:เอา|เบิก|ถอน)เงิน/.test(lower)) return ask(['drawings', 'expense']);
    if (/ยืม(?:เงิน)?/.test(lower) && !/ให้.*ยืม|คืน/.test(lower)) return ask(['loan', 'invest']);
    if (/โอน.{0,20}(?:บัญชี|ออม|เงินฝาก)/.test(lower) && !/ลูกค้า|เจ้าหนี้|ค่า/.test(lower)) {
      return ask(['drawings', 'expense'], 'ถ้าโอนระหว่างบัญชีของร้านเองไม่ต้องลงเพิ่ม (เงินสดและธนาคารรวมกัน) หรือเลือกถ้าเป็นการถอนใช้ส่วนตัว:');
    }
    if (/ลูกค้า/.test(lower) && /(?:สั่ง|จอง|ยังไม่จ่าย|ยังไม่โอน|ค้าง|ติด.{0,8}ไว้|เชื่อ)/.test(lower)) return ask(['sale_credit', 'sale_cash', 'unearned']);
    if (/ซื้อ|สั่ง/.test(lower) && !/ขาย/.test(lower)) return ask(['buy_inventory', 'buy_equipment', 'expense']);
    if (/(?:^|\s)(?:จ่าย|ซ่อม)/.test(lower) && !/ขาย|รับ/.test(lower)) return ask(['expense', 'buy_inventory', 'buy_equipment', 'drawings']);
    return ask(['sale', 'buy_inventory', 'expense']);
  }

  /** Parse multi-line paste/text (e.g. from LINE/Excel) without dropping lines silently. */
  function parseBatchText(multilineText) {
    const nonEmpty = String(multilineText || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    const totalLines = nonEmpty.length;
    const truncated = totalLines > MAX_BATCH_LINES;
    const sliced = truncated ? nonEmpty.slice(0, MAX_BATCH_LINES) : nonEmpty;

    const counts = { ready: 0, ambiguous: 0, error: 0 };
    const lines = sliced.map((raw, idx) => {
      const res = parseQuickText(raw);
      let status = 'error';
      if (res.status === 'ready') status = 'ready';
      else if (res.status === 'ambiguous') status = 'ambiguous';
      counts[status] += 1;
      return {
        lineNo: idx + 1,
        raw,
        status,
        draft: res.draft || null,
        reason: res.reason || '',
        message: res.message || '',
        choices: res.choices || [],
      };
    });

    return {
      lines,
      counts,
      truncated,
      totalLines,
      limit: MAX_BATCH_LINES,
    };
  }

  return {
    ACCOUNTS,
    CORE_ACCOUNT_CODES,
    ACCOUNT_MAP,
    EVENT_TYPES,
    NONCASH_EVENT_TYPES,
    EXPENSE_KINDS,
    ALLOWED_EXPENSE_CODES,
    PAY_TARGETS,
    ADJUST_KINDS,
    PREPAID_KINDS,
    CF_CAT_KEYS,
    SAMPLE_EVENTS,
    MAX_BATCH_LINES,
    MAX_EXCEL_SATANG,
    normalizeThaiDigits,
    normalizeAmountToken,
    resolveTwoDigitYear,
    parseValidIsoDate,
    extractCalendarDate,
    formatSatangPlain,
    parseBahtToSatang,
    formatSatang,
    buildEventLines,
    computeLedger,
    parseQuickText,
    parseBatchText,
  };
});
