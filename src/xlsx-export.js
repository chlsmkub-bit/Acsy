/* Local .xlsx exporter with SUM/SUMIFS formulas, chunked XML, and incremental CRC32. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.LedgerXlsx = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MAX_JOURNAL_ROWS = 1048571; // Leaves room for title/subtitle/totals/header (5 rows) inside Excel's 1,048,576 limit
  const MAX_EXCEL_SATANG = 999999999999999; // 15 significant digits max in IEEE-754 Excel numbers
  const MAX_CELL_CHARS = 32767;
  const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
  const XML_CHUNK_ROWS = 2000;

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32Update(crc, bytes) {
    let c = crc >>> 0;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    }
    return c >>> 0;
  }

  const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  function utf8(str) {
    if (encoder) return encoder.encode(str);
    return Uint8Array.from(Buffer.from(str, 'utf8'));
  }

  function u16(arr, val) {
    arr.push(val & 0xFF, (val >>> 8) & 0xFF);
  }
  function u32(arr, val) {
    arr.push(val & 0xFF, (val >>> 8) & 0xFF, (val >>> 16) & 0xFF, (val >>> 24) & 0xFF);
  }

  /** Build a ZIP archive (store method 0) with a fixed timestamp (1980-01-01 00:00).
   * Supports string, Uint8Array, or Array<Uint8Array> chunked file contents.
   */
  function buildZip(files) {
    const chunks = [];
    const central = [];
    let offset = 0;

    for (const f of files) {
      const nameBytes = utf8(f.name);
      let dataChunks;
      if (Array.isArray(f.content)) dataChunks = f.content;
      else if (typeof f.content === 'string') dataChunks = [utf8(f.content)];
      else dataChunks = [f.content];

      let crc = 0xFFFFFFFF;
      let size = 0;
      for (let i = 0; i < dataChunks.length; i++) {
        const part = dataChunks[i];
        crc = crc32Update(crc, part);
        size += part.length;
      }
      crc = (crc ^ 0xFFFFFFFF) >>> 0;

      const local = [];
      u32(local, 0x04034B50); // local header signature
      u16(local, 20);         // version needed
      u16(local, 0x0800);     // UTF-8 flag
      u16(local, 0);          // compression: store
      u16(local, 0);          // mod time
      u16(local, 0x0021);     // mod date (1980-01-01)
      u32(local, crc);
      u32(local, size);
      u32(local, size);
      u16(local, nameBytes.length);
      u16(local, 0);

      chunks.push(new Uint8Array(local), nameBytes);
      for (let i = 0; i < dataChunks.length; i++) chunks.push(dataChunks[i]);

      const cd = [];
      u32(cd, 0x02014B50);    // central header signature
      u16(cd, 20);            // version made by
      u16(cd, 20);            // version needed
      u16(cd, 0x0800);        // UTF-8 flag
      u16(cd, 0);             // store
      u16(cd, 0);             // mod time
      u16(cd, 0x0021);        // mod date
      u32(cd, crc);
      u32(cd, size);
      u32(cd, size);
      u16(cd, nameBytes.length);
      u16(cd, 0);             // extra len
      u16(cd, 0);             // comment len
      u16(cd, 0);             // disk start
      u16(cd, 0);             // internal attrs
      u32(cd, 0);             // external attrs
      u32(cd, offset);
      central.push(new Uint8Array(cd), nameBytes);

      offset += local.length + nameBytes.length + size;
    }

    const cdStart = offset;
    let cdSize = 0;
    for (let i = 0; i < central.length; i++) cdSize += central[i].length;

    const end = [];
    u32(end, 0x06054B50);
    u16(end, 0);
    u16(end, 0);
    u16(end, files.length);
    u16(end, files.length);
    u32(end, cdSize);
    u32(end, cdStart);
    u16(end, 0);
    const endBytes = new Uint8Array(end);

    let totalLen = endBytes.length;
    for (let i = 0; i < chunks.length; i++) totalLen += chunks[i].length;
    totalLen += cdSize;

    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (let i = 0; i < chunks.length; i++) {
      const part = chunks[i];
      out.set(part, pos);
      pos += part.length;
    }
    for (let i = 0; i < central.length; i++) {
      const part = central[i];
      out.set(part, pos);
      pos += part.length;
    }
    out.set(endBytes, pos);
    return out;
  }

  /** Strip illegal XML 1.0 control characters before entity escaping. */
  function escXml(s) {
    return String(s == null ? '' : s)
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  const CF_CAT_TO_GROUP = {
    op_customers: 'operating',
    op_other_in: 'operating',
    op_suppliers: 'operating',
    op_expenses: 'operating',
    op_interest: 'operating',
    op_tax: 'operating',
    inv_equipment: 'investing',
    inv_intangible: 'investing',
    fin_invest: 'financing',
    fin_loan_in: 'financing',
    fin_loan_out: 'financing',
    fin_drawings: 'financing',
  };
  const CF_CAT_KEYS = Object.keys(CF_CAT_TO_GROUP);

  /** Escape OOXML _xHHHH_ sequences and truncate text at Excel's 32,767-char limit safely. */
  function sanitizeCellText(val) {
    let clean = String(val == null ? '' : val)
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '')
      .replace(/_x([0-9A-Fa-f]{4})_/g, '_x005F_x$1_');
    if (clean.length > MAX_CELL_CHARS) {
      let cut = MAX_CELL_CHARS;
      const last = clean.charCodeAt(cut - 1);
      if (last >= 0xD800 && last <= 0xDBFF) cut -= 1;
      // Avoid cutting inside an _x005F_xHHHH_ escape sequence
      const tailStart = Math.max(0, cut - 12);
      const tail = clean.slice(tailStart, Math.min(clean.length, cut + 12));
      const escRe = /_x005F_x[0-9A-Fa-f]{4}_/g;
      let m;
      while ((m = escRe.exec(tail)) !== null) {
        const s = tailStart + m.index;
        const e = s + m[0].length;
        if (s < cut && e > cut) {
          cut = s;
          break;
        }
      }
      clean = clean.slice(0, cut);
    }
    return clean;
  }

  function isoToExcelSerial(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return null;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (y < 1900) return null;
    const utc = Date.UTC(y, mo - 1, d);
    const probe = new Date(utc);
    if (probe.getUTCFullYear() !== y || probe.getUTCMonth() + 1 !== mo || probe.getUTCDate() !== d) return null;
    let serial = Math.round((utc - EXCEL_EPOCH_MS) / 86400000);
    // Match Excel's Lotus 1-2-3 1900 leap-year compatibility (1900-01-01 = 1, 1900-02-28 = 59, 1900-03-01 = 61)
    if (utc < Date.UTC(1900, 2, 1)) serial -= 1;
    return serial;
  }

  function colName(idx1) {
    let n = idx1;
    let out = '';
    while (n > 0) {
      const r = (n - 1) % 26;
      out = String.fromCharCode(65 + r) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  }

  // Style indices defined in styles.xml:
  // 0 = normal, 1 = title, 2 = header, 3 = money, 4 = bold label, 5 = bold money,
  // 6 = check OK/accent money, 7 = section header, 8 = date (yyyy-mm-dd)
  function cStr(ref, val, style) {
    const clean = sanitizeCellText(val);
    if (clean === '' && !style) return '';
    const s = style ? ` s="${style}"` : '';
    const needPreserve = /^\s|\s$/.test(clean);
    const tTag = needPreserve ? '<t xml:space="preserve">' : '<t>';
    return `<c r="${ref}" t="inlineStr"${s}><is>${tTag}${clean.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')}</t></is></c>`;
  }
  function cNum(ref, val, style) {
    const s = style ? ` s="${style}"` : '';
    return `<c r="${ref}"${s}><v>${val}</v></c>`;
  }
  function cForm(ref, formula, cachedValue, style) {
    const s = style ? ` s="${style}"` : '';
    const v = cachedValue !== undefined && cachedValue !== null ? `<v>${cachedValue}</v>` : '';
    return `<c r="${ref}"${s}><f>${escXml(formula)}</f>${v}</c>`;
  }

  /** Pure integer satang -> baht string without float rounding bugs. */
  function toBaht(satang) {
    const n = Number(satang || 0);
    const neg = n < 0;
    const abs = Math.abs(n);
    const baht = Math.floor(abs / 100);
    const st = String(abs % 100).padStart(2, '0');
    return (neg ? '-' : '') + String(baht) + '.' + st;
  }

  function makeSheetXmlChunks(rows, colWidths, hiddenColIdx1) {
    const hiddenSet = new Set(hiddenColIdx1 || []);
    const colsXml = colWidths && colWidths.length
      ? '<cols>' + colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"${hiddenSet.has(i + 1) ? ' hidden="1"' : ''}/>`).join('') + '</cols>'
      : '';
    const chunks = [];
    chunks.push(utf8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
      + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
      + colsXml
      + `<sheetData>`
    ));

    let buf = '';
    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const rNum = rIdx + 1;
      const row = rows[rIdx];
      let rowCells = '';
      for (let i = 0; i < row.length; i++) {
        const cell = row[i];
        if (!cell) continue;
        const ref = colName(cell.c) + rNum;
        if (cell.f !== undefined) rowCells += cForm(ref, cell.f, cell.v, cell.s);
        else if (cell.n !== undefined) rowCells += cNum(ref, cell.n, cell.s);
        else rowCells += cStr(ref, cell.t, cell.s);
      }
      buf += `<row r="${rNum}">${rowCells}</row>`;
      if ((rIdx + 1) % XML_CHUNK_ROWS === 0) {
        chunks.push(utf8(buf));
        buf = '';
      }
    }
    if (buf) chunks.push(utf8(buf));
    chunks.push(utf8(`</sheetData></worksheet>`));
    return chunks;
  }

  /** Build Journal sheet XML chunks with totals above data (rows 3-4), hidden helpers (K:O), and Excel Table binding. */
  function makeJournalXmlChunks(ledger, colWidths, subtitle) {
    const colsXml = colWidths && colWidths.length
      ? '<cols>' + colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"${i >= 10 ? ' hidden="1"' : ''}/>`).join('') + '</cols>'
      : '';
    const chunks = [];
    chunks.push(utf8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
      + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
      + colsXml
      + `<sheetData>`
    ));

    let buf = '';
    buf += `<row r="1">${cStr('A1', 'สมุดรายวันทั่วไป (General Journal)', 1)}</row>`;
    buf += `<row r="2">${cStr('A2', subtitle, 0)}</row>`;
    buf += `<row r="3">`
      + cStr('E3', 'รวมสมุดรายวัน', 4)
      + cForm('I3', 'SUM(K5:K1048576)/100', toBaht(ledger.invariants.tbDr), 5)
      + cForm('J3', 'SUM(L5:L1048576)/100', toBaht(ledger.invariants.tbCr), 5)
      + `</row>`;
    buf += `<row r="4">`
      + cStr('E4', 'ผลต่าง Dr - Cr', 4)
      + cStr('G4', 'แถวที่ยังไม่ครบสูตรหรือผิดปกติ', 4)
      + cForm('H4', 'ABS(COUNT(I5:I1048576)-COUNT(K5:K1048576))+ABS(COUNT(J5:J1048576)-COUNT(L5:L1048576))+SUM(M5:M1048576)+COUNTIF(O5:O1048576,">0")', 0, 9)
      + cForm('I4', 'ROUND((SUM(K5:K1048576)-SUM(L5:L1048576))/100,2)', '0.00', 6)
      + `</row>`;
    buf += `<row r="5">`
      + cStr('A5', 'ลำดับ', 2) + cStr('B5', 'วันที่', 2) + cStr('C5', 'รายการ / คำอธิบาย', 2)
      + cStr('D5', 'รหัสบัญชี', 2) + cStr('E5', 'ชื่อบัญชี', 2) + cStr('F5', 'หมวด', 2)
      + cStr('G5', 'กิจกรรมกระแสเงินสด', 2) + cStr('H5', 'หมวดกระแสเงินสด', 2)
      + cStr('I5', 'เดบิต (Dr.)', 2) + cStr('J5', 'เครดิต (Cr.)', 2)
      + cStr('K5', 'Dr_satang', 2) + cStr('L5', 'Cr_satang', 2)
      + cStr('M5', 'Err_row', 2) + cStr('N5', 'Entry_bal', 2) + cStr('O5', 'Entry_diff', 2)
      + `</row>`;

    let rNum = 5;
    const jLen = ledger.journal.length;
    if (jLen === 0) {
      rNum = 6;
      buf += `<row r="6">`
        + cNum('A6', 0, 0)
        + cStr('C6', '(ยังไม่มีรายการ)', 0)
        + cNum('I6', '0.00', 3)
        + cNum('J6', '0.00', 3)
        + cForm('K6', 'IF(I6="","",ROUND(I6*100,0))', 0, 0)
        + cForm('L6', 'IF(J6="","",ROUND(J6*100,0))', 0, 0)
        + cForm('M6', 'IF(AND(D6="",I6="",J6=""),0,IF(AND(A6=0,D6="",N(I6)=0,N(J6)=0),0,IF(OR(N(I6)<0,N(J6)<0,ROUND(N(I6),2)<>N(I6),ROUND(N(J6),2)<>N(J6),(N(I6)>0)+(N(J6)>0)<>1),1,0)))', 0, 0)
        + cForm('N6', 'IF(A6=INDEX($A:$A,ROW()-1),INDEX($N:$N,ROW()-1),0)+N(K6)-N(L6)', 0, 0)
        + cForm('O6', 'IF(AND(A6<>"",A6<>INDEX($A:$A,ROW()+1)),ABS(N6),0)', 0, 0)
        + `</row>`;
    } else {
      let prevNo = null;
      let runningBal = 0;
      for (let i = 0; i < jLen; i++) {
        const row = ledger.journal[i];
        rNum += 1;
        runningBal = (prevNo === row.no ? runningBal : 0) + row.dr - row.cr;
        prevNo = row.no;
        const serial = isoToExcelSerial(row.date);
        const dateCell = serial !== null ? cNum('B' + rNum, serial, 8) : cStr('B' + rNum, row.date, 0);
        buf += `<row r="${rNum}">`
          + cNum('A' + rNum, row.no, 0)
          + dateCell
          + cStr('C' + rNum, row.note || row.type, 0)
          + cStr('D' + rNum, row.code, 0)
          + cStr('E' + rNum, row.name, 0)
          + cStr('F' + rNum, row.group, 0)
          + (row.cfGroup ? cStr('G' + rNum, row.cfGroup, 0) : '')
          + (row.cfCat ? cStr('H' + rNum, row.cfCat, 0) : '')
          + cNum('I' + rNum, toBaht(row.dr), 3)
          + cNum('J' + rNum, toBaht(row.cr), 3)
          + cForm('K' + rNum, `IF(I${rNum}="","",ROUND(I${rNum}*100,0))`, row.dr, 0)
          + cForm('L' + rNum, `IF(J${rNum}="","",ROUND(J${rNum}*100,0))`, row.cr, 0)
          + cForm('M' + rNum, `IF(AND(D${rNum}="",I${rNum}="",J${rNum}=""),0,IF(AND(A${rNum}=0,D${rNum}="",N(I${rNum})=0,N(J${rNum})=0),0,IF(OR(N(I${rNum})<0,N(J${rNum})<0,ROUND(N(I${rNum}),2)<>N(I${rNum}),ROUND(N(J${rNum}),2)<>N(J${rNum}),(N(I${rNum})>0)+(N(J${rNum})>0)<>1),1,0)))`, 0, 0)
          + cForm('N' + rNum, `IF(A${rNum}=INDEX($A:$A,ROW()-1),INDEX($N:$N,ROW()-1),0)+N(K${rNum})-N(L${rNum})`, runningBal, 0)
          + cForm('O' + rNum, `IF(AND(A${rNum}<>"",A${rNum}<>INDEX($A:$A,ROW()+1)),ABS(N${rNum}),0)`, 0, 0)
          + `</row>`;
        if ((i + 1) % XML_CHUNK_ROWS === 0) {
          chunks.push(utf8(buf));
          buf = '';
        }
      }
    }

    const cfListFormula = `"${CF_CAT_KEYS.join(',')}"`;
    buf += `</sheetData>`
      + `<dataValidations count="3">`
      + `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="D6:D1048576"><formula1>Trial_Balance!$A$4:$A$${3 + ledger.trialBalance.length}</formula1></dataValidation>`
      + `<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="H6:H1048576"><formula1>${escXml(cfListFormula)}</formula1></dataValidation>`
      + `<dataValidation type="decimal" operator="greaterThanOrEqual" allowBlank="1" showErrorMessage="1" sqref="I6:J1048576"><formula1>0</formula1></dataValidation>`
      + `</dataValidations>`
      + `<tableParts count="1"><tablePart r:id="rId1"/></tableParts>`
      + `</worksheet>`;
    chunks.push(utf8(buf));
    return { chunks, lastRow: rNum };
  }

  /** Shared workbook eligibility check used by both UI and buildWorkbook. */
  function checkWorkbookEligibility(ledger) {
    if (!ledger || !ledger.invariants || !ledger.invariants.ok) {
      const diff = ledger && ledger.invariants ? ledger.invariants.bsDiff : 'unknown';
      const safe = ledger && ledger.invariants ? ledger.invariants.safeIntOk : false;
      return { ok: false, reason: 'Cannot export unbalanced or invalid ledger (diff=' + diff + ', safeIntOk=' + safe + ')' };
    }
    if (ledger.journal.length > MAX_JOURNAL_ROWS) {
      return { ok: false, reason: 'Journal exceeds Excel row limit (' + MAX_JOURNAL_ROWS + ' data rows max)' };
    }
    for (let i = 0; i < ledger.journal.length; i++) {
      const row = ledger.journal[i];
      if (!Number.isSafeInteger(row.dr) || row.dr < 0 || Object.is(row.dr, -0)
        || !Number.isSafeInteger(row.cr) || row.cr < 0 || Object.is(row.cr, -0)) {
        return { ok: false, reason: 'Cannot export invalid journal amount at row ' + (i + 1) };
      }
      if (row.dr > MAX_EXCEL_SATANG || row.cr > MAX_EXCEL_SATANG) {
        return { ok: false, reason: 'Amount exceeds Excel 15-digit precision limit at row ' + (i + 1) };
      }
    }
    if (ledger.invariants.tbDr > MAX_EXCEL_SATANG || ledger.invariants.tbCr > MAX_EXCEL_SATANG) {
      return { ok: false, reason: 'Ledger total exceeds Excel 15-digit precision limit' };
    }
    return { ok: true };
  }

  /** Build the 6-sheet formula-driven workbook bytes from a balanced LedgerEngine result. */
  function buildWorkbook(ledger, opts) {
    const elig = checkWorkbookEligibility(ledger);
    if (!elig.ok) throw new Error(elig.reason);

    // Independently re-verify per-entry balances, row IDs, account codes, CF group/category pairs, trace, and all statement caches
    const validCodes = Object.create(null);
    const metaByCode = Object.create(null);
    const traceCountByCode = Object.create(null);
    const traceSumByCode = Object.create(null);
    for (let i = 0; i < ledger.trialBalance.length; i++) {
      const a = ledger.trialBalance[i];
      validCodes[a.code] = { dr: 0, cr: 0 };
      metaByCode[a.code] = a;
      traceCountByCode[a.code] = 0;
      traceSumByCode[a.code] = 0;
    }
    const cashByCat = Object.create(null);
    for (let i = 0; i < CF_CAT_KEYS.length; i++) cashByCat[CF_CAT_KEYS[i]] = 0;
    const entryDrCr = Object.create(null);
    const noToEventId = new Map();
    const eventIdToNo = new Map();
    const knownEventIds = Array.isArray(ledger.events) ? new Set(ledger.events.map((e) => e && e.id)) : null;

    let minDate = (ledger.period && ledger.period.start) || '';
    let maxDate = (ledger.period && ledger.period.end) || '';
    let actualDr = 0;
    let actualCr = 0;
    for (let i = 0; i < ledger.journal.length; i++) {
      const row = ledger.journal[i];
      if (!Object.prototype.hasOwnProperty.call(validCodes, row.code)) {
        throw new Error('Invalid account code in journal at row ' + (i + 1) + ': ' + row.code);
      }
      if (!Number.isSafeInteger(row.no) || row.no <= 0 || Object.is(row.no, -0)) {
        throw new Error('Invalid journal entry number at row ' + (i + 1) + ': ' + row.no);
      }
      if (typeof row.eventId !== 'string' || !row.eventId) {
        throw new Error('Missing or invalid eventId in journal at row ' + (i + 1));
      }
      if (knownEventIds && !knownEventIds.has(row.eventId)) {
        throw new Error('Unknown eventId in journal at row ' + (i + 1) + ': ' + row.eventId);
      }
      if (noToEventId.has(row.no) && noToEventId.get(row.no) !== row.eventId) {
        throw new Error('Merged or conflicting journal entry #' + row.no + ' across events');
      }
      if (eventIdToNo.has(row.eventId) && eventIdToNo.get(row.eventId) !== row.no) {
        throw new Error('Conflicting entry numbers for eventId ' + row.eventId);
      }
      noToEventId.set(row.no, row.eventId);
      eventIdToNo.set(row.eventId, row.no);

      if (typeof row.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.date)) {
        if (!minDate || row.date < minDate) minDate = row.date;
        if (!maxDate || row.date > maxDate) maxDate = row.date;
      }

      const entryKey = String(row.no);
      if (!entryDrCr[entryKey]) entryDrCr[entryKey] = { dr: 0, cr: 0 };
      entryDrCr[entryKey].dr += row.dr;
      entryDrCr[entryKey].cr += row.cr;
      if (!Number.isSafeInteger(entryDrCr[entryKey].dr) || !Number.isSafeInteger(entryDrCr[entryKey].cr)) {
        throw new Error('Journal entry exceeds safe integer limit at entry #' + entryKey);
      }

      const m = metaByCode[row.code];
      validCodes[row.code].dr += row.dr;
      validCodes[row.code].cr += row.cr;
      traceCountByCode[row.code] += 1;
      traceSumByCode[row.code] += m.normal === 'dr' ? (row.dr - row.cr) : (row.cr - row.dr);
      if (row.code === '1100') {
        if (!row.cfCat || !Object.prototype.hasOwnProperty.call(CF_CAT_TO_GROUP, row.cfCat)) {
          throw new Error('Missing or invalid cfCat on Cash row ' + (i + 1));
        }
        if (row.cfGroup !== CF_CAT_TO_GROUP[row.cfCat]) {
          throw new Error('Cash cfGroup mismatch for ' + row.cfCat + ' at row ' + (i + 1));
        }
        cashByCat[row.cfCat] += (row.dr - row.cr);
      } else if (row.cfCat || row.cfGroup) {
        throw new Error('Non-cash row must not carry cfGroup/cfCat at row ' + (i + 1));
      }
      actualDr += row.dr;
      actualCr += row.cr;
      if (!Number.isSafeInteger(actualDr) || !Number.isSafeInteger(actualCr)) {
        throw new Error('Journal total exceeds JavaScript safe integer limit');
      }
    }
    const entryKeys = Object.keys(entryDrCr);
    for (let i = 0; i < entryKeys.length; i++) {
      const e = entryDrCr[entryKeys[i]];
      if (e.dr !== e.cr) {
        throw new Error('Unbalanced journal entry #' + entryKeys[i] + ' (dr=' + e.dr + ', cr=' + e.cr + ')');
      }
    }
    if (actualDr !== actualCr || actualDr !== ledger.invariants.tbDr || actualCr !== ledger.invariants.tbCr) {
      throw new Error('Cannot export unbalanced or tampered journal (dr=' + actualDr + ', cr=' + actualCr + ')');
    }
    if (actualDr > MAX_EXCEL_SATANG || actualCr > MAX_EXCEL_SATANG) {
      throw new Error('Ledger total exceeds Excel 15-digit precision limit');
    }
    const balOf = (code) => {
      const m = metaByCode[code];
      const v = validCodes[code];
      return m.normal === 'dr' ? v.dr - v.cr : v.cr - v.dr;
    };
    for (let i = 0; i < ledger.trialBalance.length; i++) {
      const acc = ledger.trialBalance[i];
      if (validCodes[acc.code].dr !== acc.dr || validCodes[acc.code].cr !== acc.cr || balOf(acc.code) !== acc.balance) {
        throw new Error('Trial balance mismatch against journal for account ' + acc.code);
      }
    }
    if (ledger.traceByAccount && typeof ledger.traceByAccount === 'object') {
      for (let i = 0; i < ledger.trialBalance.length; i++) {
        const code = ledger.trialBalance[i].code;
        const list = ledger.traceByAccount[code];
        if (!Array.isArray(list) || list.length !== traceCountByCode[code]) {
          throw new Error('traceByAccount length mismatch for account ' + code);
        }
        let s = 0;
        for (let k = 0; k < list.length; k++) s += Number(list[k].delta || 0);
        if (s !== traceSumByCode[code]) {
          throw new Error('traceByAccount sum mismatch for account ' + code);
        }
      }
    }
    for (let i = 0; i < CF_CAT_KEYS.length; i++) {
      const k = CF_CAT_KEYS[i];
      if (cashByCat[k] !== ledger.cashFlow.cats[k]) {
        throw new Error('Cash flow category mismatch against journal for ' + k);
      }
    }

    // Recompute statement caches independently to reject stale/tampered statement objects
    const expRev = balOf('4100');
    const expCogs = balOf('5100');
    const expGp = expRev - expCogs;
    const expRent = balOf('5210');
    const expSal = balOf('5220');
    const expUtil = balOf('5230');
    const expSw = balOf('5240');
    const expMkt = balOf('5250');
    const expTrans = balOf('5260');
    const expOtherOpex = balOf('5270');
    const expDep = balOf('5280');
    const expAmort = balOf('5285');
    const expBadDebt = balOf('5290');
    const expOpex = expRent + expSal + expUtil + expSw + expMkt + expTrans + expOtherOpex + expDep + expAmort + expBadDebt;
    const expOpProf = expGp - expOpex;
    const expOtherInc = balOf('4200');
    const expInt = balOf('5310');
    const expEbt = expOpProf + expOtherInc - expInt;
    const expTax = balOf('5410');
    const expNet = expEbt - expTax;
    const incCheck = ledger.income;
    if (incCheck.revenue !== expRev || incCheck.cogs !== expCogs || incCheck.grossProfit !== expGp
      || incCheck.rent !== expRent || incCheck.salaries !== expSal || incCheck.utilities !== expUtil
      || incCheck.software !== expSw || incCheck.marketing !== expMkt || incCheck.transport !== expTrans
      || incCheck.otherOpex !== expOtherOpex || incCheck.depreciation !== expDep
      || incCheck.amortization !== expAmort || incCheck.badDebt !== expBadDebt
      || incCheck.opex !== expOpex || incCheck.operatingProfit !== expOpProf
      || incCheck.otherIncome !== expOtherInc || incCheck.interest !== expInt
      || incCheck.ebt !== expEbt || incCheck.incomeTax !== expTax || incCheck.netIncome !== expNet) {
      throw new Error('Income statement cache mismatch against journal');
    }
    const expCap = balOf('3100');
    const expDraw = balOf('3200');
    const expEqEnd = expCap + expNet - expDraw;
    if (ledger.equity.opening !== 0 || ledger.equity.capital !== expCap || ledger.equity.drawings !== expDraw
      || ledger.equity.netIncome !== expNet || ledger.equity.ending !== expEqEnd) {
      throw new Error('Equity statement cache mismatch against journal');
    }
    const expCash = balOf('1100');
    const expArGross = balOf('1120');
    const expAllow = balOf('1125');
    const expArNet = expArGross - expAllow;
    const expInv = balOf('1130');
    const expPrepaid = balOf('1140');
    const expCurA = expCash + expArNet + expInv + expPrepaid;
    const expEqGross = balOf('1210');
    const expAccumDep = balOf('1215');
    const expEqNet = expEqGross - expAccumDep;
    const expIntangGross = balOf('1220');
    const expAccumAmort = balOf('1225');
    const expIntangNet = expIntangGross - expAccumAmort;
    const expNonCurA = expEqNet + expIntangNet;
    const expTotA = expCurA + expNonCurA;
    const expAp = balOf('2110');
    const expAccrued = balOf('2120');
    const expTaxPay = balOf('2130');
    const expUnearned = balOf('2140');
    const expCurL = expAp + expAccrued + expTaxPay + expUnearned;
    const expLoan = balOf('2210');
    const expTotL = expCurL + expLoan;
    const expRetained = expNet - expDraw;
    const bsCheck = ledger.balanceSheet;
    if (bsCheck.cash !== expCash || bsCheck.arGross !== expArGross || bsCheck.allowanceBadDebt !== expAllow
      || bsCheck.arNet !== expArNet || bsCheck.inventory !== expInv || bsCheck.prepaid !== expPrepaid
      || bsCheck.currentAssets !== expCurA || bsCheck.equipmentGross !== expEqGross
      || bsCheck.accumDep !== expAccumDep || bsCheck.equipmentNet !== expEqNet
      || bsCheck.intangibleGross !== expIntangGross || bsCheck.accumAmort !== expAccumAmort
      || bsCheck.intangibleNet !== expIntangNet || bsCheck.nonCurrentAssets !== expNonCurA
      || bsCheck.totalAssets !== expTotA || bsCheck.ap !== expAp || bsCheck.accrued !== expAccrued
      || bsCheck.taxPayable !== expTaxPay || bsCheck.unearned !== expUnearned
      || bsCheck.currentLiabilities !== expCurL || bsCheck.loan !== expLoan
      || bsCheck.nonCurrentLiabilities !== expLoan || bsCheck.totalLiabilities !== expTotL
      || bsCheck.capital !== expCap || bsCheck.retainedEarnings !== expRetained
      || bsCheck.totalEquity !== expEqEnd || bsCheck.totalLiabEquity !== expTotL + expEqEnd
      || bsCheck.bsDiff !== 0) {
      throw new Error('Balance sheet cache mismatch against journal');
    }
    const expCfOp = cashByCat.op_customers + cashByCat.op_other_in + cashByCat.op_suppliers
      + cashByCat.op_expenses + cashByCat.op_interest + cashByCat.op_tax;
    const expCfInv = cashByCat.inv_equipment + cashByCat.inv_intangible;
    const expCfFin = cashByCat.fin_invest + cashByCat.fin_loan_in + cashByCat.fin_loan_out + cashByCat.fin_drawings;
    const expCfNet = expCfOp + expCfInv + expCfFin;
    if (ledger.cashFlow.operating !== expCfOp || ledger.cashFlow.investing !== expCfInv
      || ledger.cashFlow.financing !== expCfFin || ledger.cashFlow.netChange !== expCfNet
      || ledger.cashFlow.endingCash !== expCash || expCfNet !== expCash) {
      throw new Error('Cash flow cache mismatch against journal');
    }

    const bizName = (opts && typeof opts.businessName === 'string') ? opts.businessName.trim() : '';
    const periodText = minDate && maxDate
      ? (minDate === maxDate ? `วันที่ ${minDate}` : `ช่วงวันที่ ${minDate} ถึง ${maxDate}`)
      : '';
    const asOfText = maxDate ? `ณ วันที่ ${maxDate}` : '';
    const mkSub = (base, isAsOf) => {
      const parts = [];
      if (bizName) parts.push(bizName);
      const dt = isAsOf ? asOfText : periodText;
      if (dt) parts.push(dt);
      parts.push(base);
      return parts.join(' | ');
    };

    // 2. Trial Balance (31 accounts; hidden integer satang columns G:I avoid IEEE-754 SUMIFS drift)
    const tbRows = [
      [{ c: 1, t: 'งบทดลอง (Trial Balance)', s: 1 }],
      [{ c: 1, t: mkSub('ดึงยอดสตางค์จากชีต Journal (' + ledger.trialBalance.length + ' บัญชี) แล้วแสดงผลเป็นบาท', false), s: 0 }],
      [
        { c: 1, t: 'รหัสบัญชี', s: 2 }, { c: 2, t: 'ชื่อบัญชี', s: 2 }, { c: 3, t: 'หมวด', s: 2 },
        { c: 4, t: 'รวมเดบิต (Dr.)', s: 2 }, { c: 5, t: 'รวมเครดิต (Cr.)', s: 2 }, { c: 6, t: 'ยอดคงเหลือตามธรรมชาติ', s: 2 },
        { c: 7, t: 'Dr_satang', s: 2 }, { c: 8, t: 'Cr_satang', s: 2 }, { c: 9, t: 'Net_satang', s: 2 },
      ],
    ];
    const tbRowByCode = Object.create(null);
    ledger.trialBalance.forEach((acc, i) => {
      const r = i + 4;
      tbRowByCode[acc.code] = r;
      const natSatangFormula = acc.normal === 'dr' ? `G${r}-H${r}` : `H${r}-G${r}`;
      tbRows.push([
        { c: 1, t: acc.code, s: 0 },
        { c: 2, t: acc.name, s: 0 },
        { c: 3, t: acc.group, s: 0 },
        { c: 4, f: `G${r}/100`, v: toBaht(acc.dr), s: 3 },
        { c: 5, f: `H${r}/100`, v: toBaht(acc.cr), s: 3 },
        { c: 6, f: `I${r}/100`, v: toBaht(acc.balance), s: 3 },
        { c: 7, f: `SUMIFS(Journal!$K$5:$K$1048576,Journal!$D$5:$D$1048576,A${r})`, v: acc.dr, s: 0 },
        { c: 8, f: `SUMIFS(Journal!$L$5:$L$1048576,Journal!$D$5:$D$1048576,A${r})`, v: acc.cr, s: 0 },
        { c: 9, f: natSatangFormula, v: acc.balance, s: 0 },
      ]);
    });
    const tbEnd = 3 + ledger.trialBalance.length;
    const tbTotRow = tbEnd + 1;
    tbRows.push([
      { c: 2, t: 'รวมงบทดลอง', s: 4 },
      { c: 4, f: `SUM(G4:G${tbEnd})/100`, v: toBaht(ledger.invariants.tbDr), s: 5 },
      { c: 5, f: `SUM(H4:H${tbEnd})/100`, v: toBaht(ledger.invariants.tbCr), s: 5 },
      { c: 6, f: `ROUND((SUM(G4:G${tbEnd})-SUM(H4:H${tbEnd}))/100,2)`, v: '0.00', s: 6 },
    ]);
    tbRows.push([
      { c: 2, t: 'ผลต่างเทียบสมุดรายวัน', s: 4 },
      { c: 4, f: `ROUND((SUM(G4:G${tbEnd})-SUM(Journal!$K$5:$K$1048576))/100,2)`, v: '0.00', s: 6 },
      { c: 5, f: `ROUND((SUM(H4:H${tbEnd})-SUM(Journal!$L$5:$L$1048576))/100,2)`, v: '0.00', s: 6 },
      { c: 6, f: `ROUND(ABS(D${tbTotRow + 1})+ABS(E${tbTotRow + 1}),2)`, v: '0.00', s: 6 },
    ]);

    const refTb = (code) => `Trial_Balance!F${tbRowByCode[code]}`;
    const makePush = (rows) => (cells) => {
      rows.push(cells);
      return rows.length;
    };

    // 3. Income Statement (Operating Profit, EBT, Tax, Net Income)
    const inc = ledger.income;
    const isRows = [
      [{ c: 1, t: 'งบกำไรขาดทุน (Income Statement)', s: 1 }],
      [{ c: 1, t: mkSub('ดึงยอดจากชีต Trial_Balance', false), s: 0 }],
      [{ c: 1, t: 'รายการ', s: 2 }, { c: 2, t: 'จำนวนเงิน (บาท)', s: 2 }],
    ];
    const pushIs = makePush(isRows);
    const rRev = pushIs([{ c: 1, t: 'รายได้จากการขาย (Sales Revenue)', s: 0 }, { c: 2, f: refTb('4100'), v: toBaht(inc.revenue), s: 3 }]);
    const rCogs = pushIs([{ c: 1, t: 'หัก: ต้นทุนขาย (COGS)', s: 0 }, { c: 2, f: refTb('5100'), v: toBaht(inc.cogs), s: 3 }]);
    const rGp = pushIs([{ c: 1, t: 'กำไรขั้นต้น (Gross Profit)', s: 4 }, { c: 2, f: `B${rRev}-B${rCogs}`, v: toBaht(inc.grossProfit), s: 5 }]);
    pushIs([{ c: 1, t: 'ค่าใช้จ่ายในการดำเนินงาน', s: 7 }, { c: 2, t: '', s: 7 }]);
    const rOpexStart = pushIs([{ c: 1, t: '  ค่าเช่าและสถานที่', s: 0 }, { c: 2, f: refTb('5210'), v: toBaht(inc.rent), s: 3 }]);
    pushIs([{ c: 1, t: '  ค่าจ้าง/เงินเดือน', s: 0 }, { c: 2, f: refTb('5220'), v: toBaht(inc.salaries), s: 3 }]);
    pushIs([{ c: 1, t: '  ค่าน้ำและค่าไฟ', s: 0 }, { c: 2, f: refTb('5230'), v: toBaht(inc.utilities), s: 3 }]);
    pushIs([{ c: 1, t: '  ค่าอินเทอร์เน็ต/ซอฟต์แวร์', s: 0 }, { c: 2, f: refTb('5240'), v: toBaht(inc.software), s: 3 }]);
    pushIs([{ c: 1, t: '  ค่าโฆษณา/การตลาด', s: 0 }, { c: 2, f: refTb('5250'), v: toBaht(inc.marketing), s: 3 }]);
    pushIs([{ c: 1, t: '  ค่าขนส่ง/เดินทาง', s: 0 }, { c: 2, f: refTb('5260'), v: toBaht(inc.transport), s: 3 }]);
    pushIs([{ c: 1, t: '  ค่าใช้จ่ายดำเนินงานอื่น', s: 0 }, { c: 2, f: refTb('5270'), v: toBaht(inc.otherOpex), s: 3 }]);
    pushIs([{ c: 1, t: '  ค่าเสื่อมราคา', s: 0 }, { c: 2, f: refTb('5280'), v: toBaht(inc.depreciation), s: 3 }]);
    pushIs([{ c: 1, t: '  ค่าตัดจำหน่าย', s: 0 }, { c: 2, f: refTb('5285'), v: toBaht(inc.amortization), s: 3 }]);
    const rOpexEnd = pushIs([{ c: 1, t: '  หนี้สงสัยจะสูญ', s: 0 }, { c: 2, f: refTb('5290'), v: toBaht(inc.badDebt), s: 3 }]);
    const rOpexTot = pushIs([{ c: 1, t: 'รวมค่าใช้จ่ายในการดำเนินงาน', s: 4 }, { c: 2, f: `SUM(B${rOpexStart}:B${rOpexEnd})`, v: toBaht(inc.opex), s: 5 }]);
    const rOpProf = pushIs([{ c: 1, t: 'กำไรจากการดำเนินงาน (Operating Profit)', s: 4 }, { c: 2, f: `B${rGp}-B${rOpexTot}`, v: toBaht(inc.operatingProfit), s: 5 }]);
    const rOtherInc = pushIs([{ c: 1, t: 'บวก: รายได้อื่น (Other Income)', s: 0 }, { c: 2, f: refTb('4200'), v: toBaht(inc.otherIncome), s: 3 }]);
    const rInt = pushIs([{ c: 1, t: 'หัก: ดอกเบี้ยจ่าย (Interest Expense)', s: 0 }, { c: 2, f: refTb('5310'), v: toBaht(inc.interest), s: 3 }]);
    const rEbt = pushIs([{ c: 1, t: 'กำไรก่อนภาษี (EBT)', s: 4 }, { c: 2, f: `B${rOpProf}+B${rOtherInc}-B${rInt}`, v: toBaht(inc.ebt), s: 5 }]);
    const rTax = pushIs([{ c: 1, t: 'หัก: ภาษีเงินได้ (Income Tax)', s: 0 }, { c: 2, f: refTb('5410'), v: toBaht(inc.incomeTax), s: 3 }]);
    const rNet = pushIs([{ c: 1, t: 'กำไรสุทธิ (Net Income)', s: 4 }, { c: 2, f: `B${rEbt}-B${rTax}`, v: toBaht(inc.netIncome), s: 6 }]);

    // 4. Changes in Equity (งบแสดงการเปลี่ยนแปลงส่วนของเจ้าของ)
    const eq = ledger.equity;
    const eqRows = [
      [{ c: 1, t: 'งบแสดงการเปลี่ยนแปลงส่วนของเจ้าของ (Changes in Equity)', s: 1 }],
      [{ c: 1, t: mkSub('ดึงกำไรสุทธิจากชีต Income_Statement', false), s: 0 }],
      [{ c: 1, t: 'รายการ', s: 2 }, { c: 2, t: 'จำนวนเงิน (บาท)', s: 2 }],
    ];
    const pushEq = makePush(eqRows);
    const rEqOpen = pushEq([{ c: 1, t: 'ทุนต้นงวด', s: 0 }, { c: 2, n: '0.00', s: 3 }]);
    const rEqCap = pushEq([{ c: 1, t: 'บวก: เจ้าของลงทุนเพิ่ม', s: 0 }, { c: 2, f: refTb('3100'), v: toBaht(eq.capital), s: 3 }]);
    const rEqNet = pushEq([{ c: 1, t: 'บวก: กำไรสุทธิสำหรับงวด', s: 0 }, { c: 2, f: `Income_Statement!B${rNet}`, v: toBaht(eq.netIncome), s: 3 }]);
    const rEqDraw = pushEq([{ c: 1, t: 'หัก: เงินถอนใช้ส่วนตัว', s: 0 }, { c: 2, f: refTb('3200'), v: toBaht(eq.drawings), s: 3 }]);
    pushEq([{ c: 1, t: 'รวมส่วนของเจ้าของปลายงวด', s: 4 }, { c: 2, f: `B${rEqOpen}+B${rEqCap}+B${rEqNet}-B${rEqDraw}`, v: toBaht(eq.ending), s: 6 }]);

    // 5. Balance Sheet (contra-assets shown as negative and summed)
    const bs = ledger.balanceSheet;
    const bsRows = [
      [{ c: 1, t: 'งบแสดงฐานะการเงิน (Balance Sheet)', s: 1 }],
      [{ c: 1, t: mkSub('สินทรัพย์ = หนี้สิน + ส่วนของเจ้าของ', true), s: 0 }],
      [{ c: 1, t: 'รายการ', s: 2 }, { c: 2, t: 'จำนวนเงิน (บาท)', s: 2 }],
    ];
    const pushBs = makePush(bsRows);
    pushBs([{ c: 1, t: 'สินทรัพย์ (Assets)', s: 7 }, { c: 2, t: '', s: 7 }]);
    const rCash = pushBs([{ c: 1, t: '  เงินสดและธนาคาร', s: 0 }, { c: 2, f: refTb('1100'), v: toBaht(bs.cash), s: 3 }]);
    pushBs([{ c: 1, t: '  ลูกหนี้การค้า', s: 0 }, { c: 2, f: refTb('1120'), v: toBaht(bs.arGross), s: 3 }]);
    pushBs([{ c: 1, t: '  หัก: ค่าเผื่อหนี้สงสัยจะสูญ', s: 0 }, { c: 2, f: `-${refTb('1125')}`, v: toBaht(-bs.allowanceBadDebt), s: 3 }]);
    pushBs([{ c: 1, t: '  สินค้าคงเหลือ', s: 0 }, { c: 2, f: refTb('1130'), v: toBaht(bs.inventory), s: 3 }]);
    const rPrepaid = pushBs([{ c: 1, t: '  ค่าใช้จ่ายจ่ายล่วงหน้า', s: 0 }, { c: 2, f: refTb('1140'), v: toBaht(bs.prepaid), s: 3 }]);
    const rCurA = pushBs([{ c: 1, t: 'รวมสินทรัพย์หมุนเวียน', s: 4 }, { c: 2, f: `SUM(B${rCash}:B${rPrepaid})`, v: toBaht(bs.currentAssets), s: 5 }]);

    const rEqGross = pushBs([{ c: 1, t: '  อุปกรณ์และเครื่องมือ', s: 0 }, { c: 2, f: refTb('1210'), v: toBaht(bs.equipmentGross), s: 3 }]);
    pushBs([{ c: 1, t: '  หัก: ค่าเสื่อมราคาสะสม', s: 0 }, { c: 2, f: `-${refTb('1215')}`, v: toBaht(-bs.accumDep), s: 3 }]);
    pushBs([{ c: 1, t: '  สินทรัพย์ไม่มีตัวตน', s: 0 }, { c: 2, f: refTb('1220'), v: toBaht(bs.intangibleGross), s: 3 }]);
    const rAccumAmort = pushBs([{ c: 1, t: '  หัก: ค่าตัดจำหน่ายสะสม', s: 0 }, { c: 2, f: `-${refTb('1225')}`, v: toBaht(-bs.accumAmort), s: 3 }]);
    const rNonCurA = pushBs([{ c: 1, t: 'รวมสินทรัพย์ไม่หมุนเวียน', s: 4 }, { c: 2, f: `SUM(B${rEqGross}:B${rAccumAmort})`, v: toBaht(bs.nonCurrentAssets), s: 5 }]);
    const rTotA = pushBs([{ c: 1, t: 'รวมสินทรัพย์ทั้งหมด (Total Assets)', s: 4 }, { c: 2, f: `B${rCurA}+B${rNonCurA}`, v: toBaht(bs.totalAssets), s: 5 }]);

    pushBs([{ c: 1, t: 'หนี้สิน (Liabilities)', s: 7 }, { c: 2, t: '', s: 7 }]);
    const rAp = pushBs([{ c: 1, t: '  เจ้าหนี้การค้า', s: 0 }, { c: 2, f: refTb('2110'), v: toBaht(bs.ap), s: 3 }]);
    pushBs([{ c: 1, t: '  ค่าใช้จ่ายค้างจ่าย', s: 0 }, { c: 2, f: refTb('2120'), v: toBaht(bs.accrued), s: 3 }]);
    pushBs([{ c: 1, t: '  ภาษีเงินได้ค้างจ่าย', s: 0 }, { c: 2, f: refTb('2130'), v: toBaht(bs.taxPayable), s: 3 }]);
    const rUnearned = pushBs([{ c: 1, t: '  รายได้รับล่วงหน้า', s: 0 }, { c: 2, f: refTb('2140'), v: toBaht(bs.unearned), s: 3 }]);
    const rCurL = pushBs([{ c: 1, t: 'รวมหนี้สินหมุนเวียน', s: 4 }, { c: 2, f: `SUM(B${rAp}:B${rUnearned})`, v: toBaht(bs.currentLiabilities), s: 5 }]);
    const rLoan = pushBs([{ c: 1, t: '  เงินกู้ยืมระยะยาว', s: 0 }, { c: 2, f: refTb('2210'), v: toBaht(bs.loan), s: 3 }]);
    const rTotL = pushBs([{ c: 1, t: 'รวมหนี้สินทั้งหมด (Total Liabilities)', s: 4 }, { c: 2, f: `B${rCurL}+B${rLoan}`, v: toBaht(bs.totalLiabilities), s: 5 }]);

    pushBs([{ c: 1, t: 'ส่วนของเจ้าของ (Equity)', s: 7 }, { c: 2, t: '', s: 7 }]);
    const rCap = pushBs([{ c: 1, t: '  ทุนเจ้าของ', s: 0 }, { c: 2, f: refTb('3100'), v: toBaht(bs.capital), s: 3 }]);
    const rRe = pushBs([{ c: 1, t: '  กำไรสะสม (สุทธิหลังหักถอนใช้)', s: 0 }, { c: 2, f: `Income_Statement!B${rNet}-${refTb('3200')}`, v: toBaht(bs.retainedEarnings), s: 3 }]);
    const rTotE = pushBs([{ c: 1, t: 'รวมส่วนของเจ้าของ (Total Equity)', s: 4 }, { c: 2, f: `SUM(B${rCap}:B${rRe})`, v: toBaht(bs.totalEquity), s: 5 }]);
    const rTotLE = pushBs([{ c: 1, t: 'รวมหนี้สินและส่วนของเจ้าของ', s: 4 }, { c: 2, f: `B${rTotL}+B${rTotE}`, v: toBaht(bs.totalLiabEquity), s: 5 }]);
    pushBs([{ c: 1, t: 'ผลต่างดุล (สินทรัพย์ - หนี้สินและทุน)', s: 4 }, { c: 2, f: `ROUND(B${rTotA}-B${rTotLE},2)`, v: '0.00', s: 6 }]);

    // 6. Cash Flow Statement (Direct Method; sums hidden satang cols K:L to avoid float64 drift)
    const cf = ledger.cashFlow;
    const cats = cf.cats;
    const cfCatFormula = (cat) =>
      `(SUMIFS(Journal!$K$5:$K$1048576,Journal!$D$5:$D$1048576,"1100",Journal!$H$5:$H$1048576,"${cat}")`
      + `-SUMIFS(Journal!$L$5:$L$1048576,Journal!$D$5:$D$1048576,"1100",Journal!$H$5:$H$1048576,"${cat}"))/100`;
    const cfRows = [
      [{ c: 1, t: 'งบกระแสเงินสด (Cash Flow Statement)', s: 1 }],
      [{ c: 1, t: mkSub('สรุปบัญชีเงินสด (1100) จากชีต Journal', false), s: 0 }],
      [{ c: 1, t: 'รายการ', s: 2 }, { c: 2, t: 'จำนวนเงิน (บาท)', s: 2 }],
    ];
    const pushCf = makePush(cfRows);

    pushCf([{ c: 1, t: 'กิจกรรมดำเนินงาน (Operating Activities)', s: 7 }, { c: 2, t: '', s: 7 }]);
    const rOpStart = pushCf([{ c: 1, t: '  เงินสดรับจากลูกค้า/มัดจำ', s: 0 }, { c: 2, f: cfCatFormula('op_customers'), v: toBaht(cats.op_customers), s: 3 }]);
    pushCf([{ c: 1, t: '  เงินสดรับรายได้อื่น', s: 0 }, { c: 2, f: cfCatFormula('op_other_in'), v: toBaht(cats.op_other_in), s: 3 }]);
    pushCf([{ c: 1, t: '  เงินสดจ่ายซื้อสินค้า/เจ้าหนี้การค้า', s: 0 }, { c: 2, f: cfCatFormula('op_suppliers'), v: toBaht(cats.op_suppliers), s: 3 }]);
    pushCf([{ c: 1, t: '  เงินสดจ่ายค่าใช้จ่ายดำเนินงาน/ล่วงหน้า', s: 0 }, { c: 2, f: cfCatFormula('op_expenses'), v: toBaht(cats.op_expenses), s: 3 }]);
    pushCf([{ c: 1, t: '  เงินสดจ่ายดอกเบี้ย', s: 0 }, { c: 2, f: cfCatFormula('op_interest'), v: toBaht(cats.op_interest), s: 3 }]);
    const rOpEnd = pushCf([{ c: 1, t: '  เงินสดจ่ายภาษีเงินได้', s: 0 }, { c: 2, f: cfCatFormula('op_tax'), v: toBaht(cats.op_tax), s: 3 }]);
    const rOpTot = pushCf([{ c: 1, t: 'กระแสเงินสดสุทธิจากกิจกรรมดำเนินงาน', s: 4 }, { c: 2, f: `SUM(B${rOpStart}:B${rOpEnd})`, v: toBaht(cf.operating), s: 5 }]);

    pushCf([{ c: 1, t: 'กิจกรรมลงทุน (Investing Activities)', s: 7 }, { c: 2, t: '', s: 7 }]);
    const rInvStart = pushCf([{ c: 1, t: '  เงินสดจ่ายซื้ออุปกรณ์', s: 0 }, { c: 2, f: cfCatFormula('inv_equipment'), v: toBaht(cats.inv_equipment), s: 3 }]);
    const rInvEnd = pushCf([{ c: 1, t: '  เงินสดจ่ายซื้อสินทรัพย์ไม่มีตัวตน', s: 0 }, { c: 2, f: cfCatFormula('inv_intangible'), v: toBaht(cats.inv_intangible), s: 3 }]);
    const rInvTot = pushCf([{ c: 1, t: 'กระแสเงินสดสุทธิจากกิจกรรมลงทุน', s: 4 }, { c: 2, f: `SUM(B${rInvStart}:B${rInvEnd})`, v: toBaht(cf.investing), s: 5 }]);

    pushCf([{ c: 1, t: 'กิจกรรมจัดหาเงิน (Financing Activities)', s: 7 }, { c: 2, t: '', s: 7 }]);
    const rFinStart = pushCf([{ c: 1, t: '  เงินสดรับจากเจ้าของลงทุน', s: 0 }, { c: 2, f: cfCatFormula('fin_invest'), v: toBaht(cats.fin_invest), s: 3 }]);
    pushCf([{ c: 1, t: '  เงินสดรับจากเงินกู้ยืม', s: 0 }, { c: 2, f: cfCatFormula('fin_loan_in'), v: toBaht(cats.fin_loan_in), s: 3 }]);
    pushCf([{ c: 1, t: '  เงินสดจ่ายคืนเงินต้นกู้', s: 0 }, { c: 2, f: cfCatFormula('fin_loan_out'), v: toBaht(cats.fin_loan_out), s: 3 }]);
    const rFinEnd = pushCf([{ c: 1, t: '  เงินสดจ่ายเงินถอนใช้ส่วนตัว', s: 0 }, { c: 2, f: cfCatFormula('fin_drawings'), v: toBaht(cats.fin_drawings), s: 3 }]);
    const rFinTot = pushCf([{ c: 1, t: 'กระแสเงินสดสุทธิจากกิจกรรมจัดหาเงิน', s: 4 }, { c: 2, f: `SUM(B${rFinStart}:B${rFinEnd})`, v: toBaht(cf.financing), s: 5 }]);

    const rNetChg = pushCf([{ c: 1, t: 'เงินสดเพิ่มขึ้น(ลดลง)สุทธิ', s: 4 }, { c: 2, f: `B${rOpTot}+B${rInvTot}+B${rFinTot}`, v: toBaht(cf.netChange), s: 5 }]);
    const rOpen = pushCf([{ c: 1, t: 'เงินสดต้นงวด', s: 0 }, { c: 2, n: '0.00', s: 3 }]);
    const rEnd = pushCf([{ c: 1, t: 'เงินสดปลายงวด', s: 4 }, { c: 2, f: `B${rNetChg}+B${rOpen}`, v: toBaht(cf.endingCash), s: 5 }]);
    pushCf([{ c: 1, t: 'ผลต่างเทียบเงินสดในงบฐานะฯ', s: 4 }, { c: 2, f: `ROUND(B${rEnd}-Balance_Sheet!B${rCash},2)`, v: '0.00', s: 6 }]);

    const journalSub = mkSub('หน่วย: บาท (พิมพ์ต่อท้ายหรือแทรกแถวในตารางได้ สูตรตรวจสอบในคอลัมน์ซ่อน K:O ทำงานอัตโนมัติ)', false);
    const journalBuilt = makeJournalXmlChunks(ledger, [8, 12, 34, 12, 26, 12, 16, 18, 24, 24, 16, 16, 10, 16, 16], journalSub);
    const sheets = [
      { name: 'Journal', chunks: journalBuilt.chunks },
      { name: 'Trial_Balance', chunks: makeSheetXmlChunks(tbRows, [12, 30, 14, 24, 24, 24, 16, 16, 16], [7, 8, 9]) },
      { name: 'Income_Statement', chunks: makeSheetXmlChunks(isRows, [44, 24]) },
      { name: 'Changes_in_Equity', chunks: makeSheetXmlChunks(eqRows, [40, 24]) },
      { name: 'Balance_Sheet', chunks: makeSheetXmlChunks(bsRows, [44, 24]) },
      { name: 'Cash_Flow', chunks: makeSheetXmlChunks(cfRows, [46, 24]) },
    ];

    const journalTableCols = [
      'ลำดับ', 'วันที่', 'รายการ / คำอธิบาย', 'รหัสบัญชี', 'ชื่อบัญชี', 'หมวด',
      'กิจกรรมกระแสเงินสด', 'หมวดกระแสเงินสด', 'เดบิต (Dr.)', 'เครดิต (Cr.)',
      'Dr_satang', 'Cr_satang', 'Err_row', 'Entry_bal', 'Entry_diff',
    ];
    const calcFormulas = {
      11: 'IF(I6="","",ROUND(I6*100,0))',
      12: 'IF(J6="","",ROUND(J6*100,0))',
      13: 'IF(AND(D6="",I6="",J6=""),0,IF(AND(A6=0,D6="",N(I6)=0,N(J6)=0),0,IF(OR(N(I6)<0,N(J6)<0,ROUND(N(I6),2)<>N(I6),ROUND(N(J6),2)<>N(J6),(N(I6)>0)+(N(J6)>0)<>1),1,0)))',
      14: 'IF(A6=INDEX($A:$A,ROW()-1),INDEX($N:$N,ROW()-1),0)+N(K6)-N(L6)',
      15: 'IF(AND(A6<>"",A6<>INDEX($A:$A,ROW()+1)),ABS(N6),0)',
    };
    const tableXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
      + `<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="tblJournal" displayName="tblJournal" ref="A5:O${journalBuilt.lastRow}" headerRowCount="1" totalsRowShown="0">`
      + `<autoFilter ref="A5:O${journalBuilt.lastRow}"/>`
      + `<tableColumns count="${journalTableCols.length}">`
      + journalTableCols.map((name, idx) => {
        const colId = idx + 1;
        if (calcFormulas[colId]) {
          return `<tableColumn id="${colId}" name="${escXml(name)}"><calculatedColumnFormula>${escXml(calcFormulas[colId])}</calculatedColumnFormula></tableColumn>`;
        }
        return `<tableColumn id="${colId}" name="${escXml(name)}"/>`;
      }).join('')
      + `</tableColumns>`
      + `<tableStyleInfo name="TableStyleLight1" showFirstColumn="0" showLastColumn="0" showRowStripes="0" showColumnStripes="0"/>`
      + `</table>`;

    const sheet1RelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
      + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
      + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table1.xml"/>`
      + `</Relationships>`;

    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
      + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
      + `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
      + `<Default Extension="xml" ContentType="application/xml"/>`
      + `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`
      + `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`
      + `<Override PartName="/xl/tables/table1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>`
      + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
      + `</Types>`;

    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
      + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
      + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>`
      + `</Relationships>`;

    const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
      + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
      + `<sheets>`
      + sheets.map((s, i) => `<sheet name="${escXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')
      + `</sheets>`
      + `</workbook>`;

    const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
      + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
      + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
      + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
      + `</Relationships>`;

    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
      + `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
      + `<numFmts count="2">`
      + `<numFmt numFmtId="164" formatCode="#,##0.00;(#,##0.00);&quot;-&quot;"/>`
      + `<numFmt numFmtId="165" formatCode="yyyy-mm-dd"/>`
      + `</numFmts>`
      + `<fonts count="4">`
      + `<font><sz val="11"/><name val="Sarabun"/></font>`
      + `<font><b/><sz val="14"/><color rgb="FF182230"/><name val="Sarabun"/></font>`
      + `<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Sarabun"/></font>`
      + `<font><b/><sz val="11"/><color rgb="FF182230"/><name val="Sarabun"/></font>`
      + `</fonts>`
      + `<fills count="5">`
      + `<fill><patternFill patternType="none"/></fill>`
      + `<fill><patternFill patternType="gray125"/></fill>`
      + `<fill><patternFill patternType="solid"><fgColor rgb="FF1E3A5F"/></patternFill></fill>`
      + `<fill><patternFill patternType="solid"><fgColor rgb="FFEAF4EE"/></patternFill></fill>`
      + `<fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>`
      + `</fills>`
      + `<borders count="2">`
      + `<border><left/><right/><top/><bottom/><diagonal/></border>`
      + `<border><left/><right/><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FF94A3B8"/></bottom><diagonal/></border>`
      + `</borders>`
      + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`
      + `<cellXfs count="10">`
      + `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`
      + `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>`
      + `<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>`
      + `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`
      + `<xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>`
      + `<xf numFmtId="164" fontId="3" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>`
      + `<xf numFmtId="164" fontId="3" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>`
      + `<xf numFmtId="0" fontId="3" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1"/>`
      + `<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>`
      + `<xf numFmtId="1" fontId="3" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>`
      + `</cellXfs>`
      + `</styleSheet>`;

    const files = [
      { name: '[Content_Types].xml', content: contentTypes },
      { name: '_rels/.rels', content: rootRels },
      { name: 'xl/workbook.xml', content: workbookXml },
      { name: 'xl/_rels/workbook.xml.rels', content: workbookRels },
      { name: 'xl/styles.xml', content: stylesXml },
      { name: 'xl/tables/table1.xml', content: tableXml },
      { name: 'xl/worksheets/_rels/sheet1.xml.rels', content: sheet1RelsXml },
      ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, content: s.chunks })),
    ];

    return buildZip(files);
  }

  return {
    buildWorkbook,
    checkWorkbookEligibility,
    buildZip,
    toBaht,
    isoToExcelSerial,
    MAX_JOURNAL_ROWS,
    MAX_EXCEL_SATANG,
    MAX_CELL_CHARS,
  };
});
