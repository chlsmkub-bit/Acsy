import assert from 'node:assert/strict';
import { loadUmd } from './load-umd.mjs';

const E = loadUmd('src/engine.js');
const X = loadUmd('src/xlsx-export.js');

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/** Full ZIP validator: checks EOCD, Central Directory, Local Headers, names, offsets, sizes, and CRCs. */
function unzipAndVerify(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Locate EOCD at tail
  let eocdPos = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054B50) { eocdPos = i; break; }
  }
  assert.ok(eocdPos >= 0, 'Missing ZIP EOCD signature');
  const totalEntries = view.getUint16(eocdPos + 10, true);
  const cdSize = view.getUint32(eocdPos + 12, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);
  assert.equal(cdOffset + cdSize, eocdPos, 'Central directory offset+size must equal EOCD offset');

  const files = {};
  let cdPos = cdOffset;
  let localCount = 0;
  for (let i = 0; i < totalEntries; i++) {
    assert.equal(view.getUint32(cdPos, true), 0x02014B50, 'Invalid central directory signature');
    const cdCrc = view.getUint32(cdPos + 16, true);
    const cdCompSize = view.getUint32(cdPos + 20, true);
    const cdUncompSize = view.getUint32(cdPos + 24, true);
    const cdNameLen = view.getUint16(cdPos + 28, true);
    const cdExtraLen = view.getUint16(cdPos + 30, true);
    const cdCommentLen = view.getUint16(cdPos + 32, true);
    const localOffset = view.getUint32(cdPos + 42, true);
    const cdName = Buffer.from(bytes.slice(cdPos + 46, cdPos + 46 + cdNameLen)).toString('utf8');
    cdPos += 46 + cdNameLen + cdExtraLen + cdCommentLen;

    assert.equal(view.getUint32(localOffset, true), 0x04034B50, `Invalid local header at offset ${localOffset} for ${cdName}`);
    const locCrc = view.getUint32(localOffset + 14, true);
    const locCompSize = view.getUint32(localOffset + 18, true);
    const locUncompSize = view.getUint32(localOffset + 22, true);
    const locNameLen = view.getUint16(localOffset + 26, true);
    const locExtraLen = view.getUint16(localOffset + 28, true);
    const locName = Buffer.from(bytes.slice(localOffset + 30, localOffset + 30 + locNameLen)).toString('utf8');
    assert.equal(locName, cdName, 'Local vs CD filename mismatch');
    assert.equal(locCrc, cdCrc, `Local vs CD CRC mismatch for ${cdName}`);
    assert.equal(locCompSize, cdCompSize, `Local vs CD compressed size mismatch for ${cdName}`);
    assert.equal(locUncompSize, cdUncompSize, `Local vs CD uncompressed size mismatch for ${cdName}`);

    const dataStart = localOffset + 30 + locNameLen + locExtraLen;
    const data = bytes.slice(dataStart, dataStart + locCompSize);
    const actualCrc = crc32(data);
    assert.equal(actualCrc, cdCrc, `Recomputed CRC32 mismatch for ${cdName}`);
    files[cdName] = Buffer.from(data).toString('utf8');
    localCount += 1;
  }
  assert.equal(cdPos, eocdPos, 'Central directory cursor must reach EOCD exactly');
  assert.equal(localCount, totalEntries, 'Local entry count mismatch');
  return files;
}

function unescXml(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function colToIdx(col) {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

function parseSheet(xml) {
  const cells = {};
  const styles = {};
  const formulas = {};
  const labels = {};
  let maxRow = 0;
  for (const m of xml.matchAll(/<c r="([A-Z]+)(\d+)"([^>]*)>([\s\S]*?)<\/c>/g)) {
    const ref = m[1] + m[2];
    const rNum = Number(m[2]);
    if (rNum > maxRow) maxRow = rNum;
    const attrs = m[3];
    const sMatch = /\bs="(\d+)"/.exec(attrs);
    if (sMatch) styles[ref] = Number(sMatch[1]);
    const body = m[4];
    const tMatch = /<t[^>]*>([\s\S]*?)<\/t>/.exec(body);
    const vMatch = /<v>([\s\S]*?)<\/v>/.exec(body);
    const fMatch = /<f>([\s\S]*?)<\/f>/.exec(body);
    if (fMatch) {
      const f = unescXml(fMatch[1]);
      formulas[ref] = { f, cached: vMatch ? Number(vMatch[1]) : NaN };
      cells[ref] = null; // Mark formula cell; evaluator MUST NOT trust cached <v>
    } else if (tMatch) {
      const txt = unescXml(tMatch[1]);
      cells[ref] = txt;
      labels[ref] = txt;
    } else if (vMatch) {
      cells[ref] = Number(vMatch[1]);
    }
  }
  return { cells, styles, formulas, labels, maxRow };
}

/** True recursive workbook formula evaluator ignoring cached <v> values with cycle detection. */
function createEvaluator(files) {
  const wbXml = files['xl/workbook.xml'];
  const sheetNames = [...wbXml.matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]);
  const sheets = {};
  sheetNames.forEach((name, idx) => {
    sheets[name] = parseSheet(files[`xl/worksheets/sheet${idx + 1}.xml`]);
  });

    const memo = new Map();
  const visiting = new Set();

  function evalCell(sheetName, rawRef) {
    const ref = rawRef.replace(/\$/g, '');
    const key = sheetName + '!' + ref;
    if (memo.has(key)) return memo.get(key);
    if (visiting.has(key)) throw new Error('Circular formula reference detected at ' + key);
    const sh = sheets[sheetName];
    if (!sh) throw new Error('Unknown sheet: ' + sheetName);
    const fm = sh.formulas[ref];
    if (!fm) {
      const v = sh.cells[ref];
      return v === undefined ? 0 : v;
    }
    visiting.add(key);
    const val = evalFormula(sheetName, fm.f, Number(/(\d+)$/.exec(ref)[1]));
    visiting.delete(key);
    memo.set(key, val);
    return val;
  }

  function parseRangeMeta(sheetName, rgTok) {
    const bang = rgTok.indexOf('!');
    const sn = bang >= 0 ? rgTok.slice(0, bang) : sheetName;
    const rg = bang >= 0 ? rgTok.slice(bang + 1) : rgTok;
    const [startRef, endRef] = rg.split(':');
    const m1 = /^([A-Z]+)(\d+)$/.exec(startRef.replace(/\$/g, ''));
    const m2 = /^([A-Z]+)(\d+)$/.exec(endRef.replace(/\$/g, ''));
    return {
      sn,
      startRef,
      endRef,
      c1: colToIdx(m1[1]),
      c2: colToIdx(m2[1]),
      r1: Number(m1[2]),
      r2: Number(m2[2]),
      declaredRows: Number(m2[2]) - Number(m1[2]) + 1,
      declaredCols: colToIdx(m2[1]) - colToIdx(m1[1]) + 1,
    };
  }

  function getRangeValues(sheetName, startRef, endRef) {
    const sh = sheets[sheetName];
    const m1 = /^([A-Z]+)(\d+)$/.exec(startRef.replace(/\$/g, ''));
    const m2 = /^([A-Z]+)(\d+)$/.exec(endRef.replace(/\$/g, ''));
    const c1 = colToIdx(m1[1]);
    const c2 = colToIdx(m2[1]);
    const r1 = Number(m1[2]);
    // Cap open-ended Excel column end (1048576) at actual parsed maxRow for speed
    const r2 = Math.min(Number(m2[2]), Math.max(sh.maxRow, r1));
    const out = [];
    for (let c = c1; c <= c2; c++) {
      const col = String.fromCharCode(64 + c);
      for (let r = r1; r <= r2; r++) {
        out.push(evalCell(sheetName, col + r));
      }
    }
    return out;
  }

  function getRangeRawValues(sheetName, startRef, endRef) {
    const sh = sheets[sheetName];
    const m1 = /^([A-Z]+)(\d+)$/.exec(startRef.replace(/\$/g, ''));
    const m2 = /^([A-Z]+)(\d+)$/.exec(endRef.replace(/\$/g, ''));
    const c1 = colToIdx(m1[1]);
    const c2 = colToIdx(m2[1]);
    const r1 = Number(m1[2]);
    const r2 = Math.min(Number(m2[2]), Math.max(sh.maxRow, r1));
    const out = [];
    for (let c = c1; c <= c2; c++) {
      const col = String.fromCharCode(64 + c);
      for (let r = r1; r <= r2; r++) {
        const ref = col + r;
        if (sh.formulas[ref]) out.push(evalCell(sheetName, ref));
        else out.push(sh.cells[ref]);
      }
    }
    return out;
  }

  function splitArgsTopLevel(argStr) {
    const out = [];
    let cur = '';
    let depth = 0;
    let inQuote = false;
    for (let i = 0; i < argStr.length; i++) {
      const ch = argStr[i];
      if (ch === '"') inQuote = !inQuote;
      else if (!inQuote && ch === '(') depth += 1;
      else if (!inQuote && ch === ')') depth -= 1;
      if (ch === ',' && depth === 0 && !inQuote) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  function evalFormula(sheetName, f, curRow = 0) {
    let expr = f;
    const isNumLike = (v) => typeof v === 'number' && Number.isFinite(v);
    // Resolve innermost Excel function calls iteratively
    const resolveCall = (src, fnName, handler) => {
      let out = src;
      const needle = fnName + '(';
      let searchFrom = 0;
      while (searchFrom < out.length) {
        const idx = out.indexOf(needle, searchFrom);
        if (idx < 0) break;
        if (idx > 0 && /[A-Za-z0-9_]/.test(out[idx - 1])) {
          searchFrom = idx + needle.length;
          continue;
        }
        let depth = 1;
        let inQ = false;
        let j = idx + needle.length;
        for (; j < out.length && depth > 0; j++) {
          const ch = out[j];
          if (ch === '"') inQ = !inQ;
          else if (!inQ && ch === '(') depth += 1;
          else if (!inQ && ch === ')') depth -= 1;
        }
        const inner = out.slice(idx + needle.length, j - 1);
        const skipPreEval = fnName === 'OR' || fnName === 'AND' || fnName === 'IF';
        const hasNestedFn = !skipPreEval && /(?:^|[^A-Za-z0-9_])(?:SUMIFS|COUNTIF|COUNT|SUM|ROUND|ABS|AND|OR|IF|N|INDEX|ROW)\(/.test(inner);
        const formatArg = (v) => (typeof v === 'string' ? `"${v}"` : (typeof v === 'number' && v < 0 ? `(${v})` : String(v)));
        if (hasNestedFn) {
          // Only recurse on inner arguments containing nested calls
          const args = splitArgsTopLevel(inner);
          const resolvedArgs = args.map((a) => {
            if (/(?:^|[^A-Za-z0-9_])(?:SUMIFS|COUNTIF|COUNT|SUM|ROUND|ABS|AND|OR|IF|N|INDEX|ROW)\(/.test(a)) {
              return formatArg(evalFormula(sheetName, a, curRow));
            }
            return a;
          });
          const rep = formatArg(handler(resolvedArgs.join(',')));
          out = out.slice(0, idx) + rep + out.slice(j);
          searchFrom = idx + rep.length;
        } else {
          const rep = formatArg(handler(inner));
          out = out.slice(0, idx) + rep + out.slice(j);
          searchFrom = idx + rep.length;
        }
      }
      return out;
    };

    const evalScalar = (rawTok, rawBlank = false) => {
      const t = String(rawTok || '').trim();
      if (t === '') return '';
      if (t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1);
      if (t === 'TRUE' || t === 'true') return true;
      if (t === 'FALSE' || t === 'false') return false;
      if (/^[A-Za-z_][A-Za-z0-9_]*!\$?[A-Z]+\$?\d+$/.test(t)) {
        const [sn, rf] = t.split('!');
        const sh = sheets[sn];
        const cleanRef = rf.replace(/\$/g, '');
        if (rawBlank && sh && !sh.formulas[cleanRef] && sh.cells[cleanRef] === undefined) return '';
        return evalCell(sn, rf);
      }
      if (/^\$?[A-Z]+\$?\d+$/.test(t)) {
        const sh = sheets[sheetName];
        const cleanRef = t.replace(/\$/g, '');
        if (rawBlank && sh && !sh.formulas[cleanRef] && sh.cells[cleanRef] === undefined) return '';
        return evalCell(sheetName, t);
      }
      if (/^-?\d+(?:\.\d+)?$/.test(t)) return Number(t);
      return evalFormula(sheetName, t, curRow);
    };

    const evalCond = (rawCond) => {
      const s = rawCond.trim();
      // Split top-level comparison operators: <>, >=, <=, =, <, >
      let inQ = false;
      let depth = 0;
      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (ch === '"') inQ = !inQ;
        else if (!inQ && ch === '(') depth += 1;
        else if (!inQ && ch === ')') depth -= 1;
        else if (!inQ && depth === 0) {
          const two = s.slice(i, i + 2);
          if (two === '<>' || two === '>=' || two === '<=') {
            const rs = s.slice(i + 2).trim();
            const ls = s.slice(0, i).trim();
            const blankCmp = rs === '""' || ls === '""';
            const l = evalScalar(ls, blankCmp);
            const r = evalScalar(rs, blankCmp);
            if (two === '<>') return l !== r;
            if (two === '>=') return Number(l) >= Number(r);
            return Number(l) <= Number(r);
          }
          if (ch === '=' || ch === '<' || ch === '>') {
            const rs = s.slice(i + 1).trim();
            const ls = s.slice(0, i).trim();
            const blankCmp = rs === '""' || ls === '""';
            const l = evalScalar(ls, blankCmp);
            const r = evalScalar(rs, blankCmp);
            if (ch === '=') return l === r;
            if (ch === '<') return Number(l) < Number(r);
            return Number(l) > Number(r);
          }
        }
      }
      return Boolean(evalScalar(s));
    };

    const coerceNum = (v) => (typeof v === 'number' ? v : (v === true ? 1 : (v === false || v === '' ? 0 : Number(v))));

    // Fast path for top-level IF/AND/OR/N/COUNTIF/SUMIFS/COUNT/SUM/ABS/ROUND
    let prev;
    let guard = 0;
    do {
      prev = expr;
      guard += 1;
      expr = resolveCall(expr, 'SUMIFS', (argStr) => {
        const args = splitArgsTopLevel(argStr);
        const sumMeta = parseRangeMeta(sheetName, args[0]);
        const sumVals = getRangeRawValues(sumMeta.sn, sumMeta.startRef, sumMeta.endRef);
        const conds = [];
        for (let i = 1; i < args.length; i += 2) {
          const critMeta = parseRangeMeta(sheetName, args[i]);
          if (critMeta.declaredRows !== sumMeta.declaredRows || critMeta.declaredCols !== sumMeta.declaredCols) {
            throw new Error(`SUMIFS dimension mismatch: ${args[0]} (${sumMeta.declaredRows}x${sumMeta.declaredCols}) vs ${args[i]} (${critMeta.declaredRows}x${critMeta.declaredCols})`);
          }
          const critRg = getRangeRawValues(critMeta.sn, critMeta.startRef, critMeta.endRef);
          let crit = args[i + 1];
          if (crit.startsWith('"') && crit.endsWith('"')) crit = crit.slice(1, -1);
          else crit = evalScalar(crit);
          conds.push([critRg, crit]);
        }
        let total = 0;
        for (let k = 0; k < sumVals.length; k++) {
          if (isNumLike(sumVals[k]) && conds.every(([rg, crit]) => String(rg[k] == null ? '' : rg[k]) === String(crit))) {
            total += sumVals[k];
          }
        }
        return total;
      });
      expr = resolveCall(expr, 'COUNTIF', (argStr) => {
        const args = splitArgsTopLevel(argStr);
        const m = parseRangeMeta(sheetName, args[0].trim());
        const vals = getRangeRawValues(m.sn, m.startRef, m.endRef);
        let crit = args[1].trim();
        if (crit.startsWith('"') && crit.endsWith('"')) crit = crit.slice(1, -1);
        if (crit.startsWith('>')) {
          const thr = Number(crit.slice(1));
          return vals.filter((v) => isNumLike(v) && v > thr).length;
        }
        return vals.filter((v) => String(v == null ? '' : v) === crit).length;
      });
      expr = resolveCall(expr, 'COUNT', (argStr) => {
        const m = parseRangeMeta(sheetName, argStr.trim());
        return getRangeRawValues(m.sn, m.startRef, m.endRef).filter((v) => isNumLike(v)).length;
      });
      expr = resolveCall(expr, 'SUM', (argStr) => {
        const m = parseRangeMeta(sheetName, argStr.trim());
        return getRangeRawValues(m.sn, m.startRef, m.endRef).reduce((s, x) => s + (isNumLike(x) ? x : 0), 0);
      });
      expr = resolveCall(expr, 'ROW', () => curRow);
      expr = resolveCall(expr, 'INDEX', (argStr) => {
        const args = splitArgsTopLevel(argStr);
        const colTok = args[0].replace(/\$/g, '').split(':')[0];
        const rNum = coerceNum(evalScalar(args[1]));
        const sh = sheets[sheetName];
        const rf = colTok + rNum;
        if (!sh.formulas[rf] && sh.cells[rf] === undefined) return '';
        return evalCell(sheetName, rf);
      });
      expr = resolveCall(expr, 'N', (argStr) => {
        const v = evalScalar(argStr);
        return isNumLike(v) ? v : (v === true ? 1 : 0);
      });
      expr = resolveCall(expr, 'AND', (argStr) => splitArgsTopLevel(argStr).every(evalCond));
      expr = resolveCall(expr, 'OR', (argStr) => splitArgsTopLevel(argStr).some(evalCond));
      expr = resolveCall(expr, 'IF', (argStr) => {
        const args = splitArgsTopLevel(argStr);
        const ok = evalCond(args[0]);
        return evalScalar(ok ? args[1] : args[2]);
      });
      expr = resolveCall(expr, 'ROUND', (inner) => {
        const parts = splitArgsTopLevel(inner);
        const val = coerceNum(evalScalar(parts[0]));
        const dec = coerceNum(evalScalar(parts[1]));
        const factor = Math.pow(10, dec);
        return Math.round(val * factor) / factor;
      });
      expr = resolveCall(expr, 'ABS', (inner) => Math.abs(coerceNum(evalScalar(inner))));
    } while (expr !== prev && guard < 12);

    const trimmed = expr.trim();
    if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.indexOf('"', 1) === trimmed.length - 1) {
      return trimmed.slice(1, -1);
    }
    if (trimmed === 'true' || trimmed === 'TRUE') return 1;
    if (trimmed === 'false' || trimmed === 'FALSE') return 0;
    let arith = trimmed.replace(/([A-Za-z_][A-Za-z0-9_]*)!(\$?[A-Z]+\$?\d+)/g, (_, sn, rf) => '(' + Number(evalCell(sn, rf)) + ')');
    arith = arith.replace(/\b(\$?[A-Z]+\$?\d+)\b/g, (tok) => '(' + Number(evalCell(sheetName, tok)) + ')');
    return Function('return (' + arith + ')')();
  }

  function verifyAllCached() {
    let checked = 0;
    const perSheet = {};
    for (const sn of sheetNames) {
      const refs = Object.keys(sheets[sn].formulas);
      perSheet[sn] = refs.length;
      for (const ref of refs) {
        const computed = evalCell(sn, ref);
        const cached = sheets[sn].formulas[ref].cached;
        assert.ok(Math.abs(computed - cached) < 1e-6, `Formula mismatch ${sn}!${ref}: ${sheets[sn].formulas[ref].f} => ${computed} != ${cached}`);
        checked += 1;
      }
    }
    return { checked, perSheet };
  }

  return { sheetNames, sheets, evalCell, verifyAllCached, clearMemo: () => memo.clear() };
}

// 1. Determinism + full ZIP/CRC + recursive formula audit on SAMPLE_EVENTS
const sLedger = E.computeLedger(E.SAMPLE_EVENTS);
const bytesA = X.buildWorkbook(sLedger);
const bytesB = X.buildWorkbook(sLedger);
assert.equal(Buffer.compare(Buffer.from(bytesA), Buffer.from(bytesB)), 0, 'XLSX output must be deterministic');
const sFiles = unzipAndVerify(bytesA);
assert.ok(sFiles['[Content_Types].xml'].includes('styles+xml'), '[Content_Types].xml must declare styles.xml');
assert.ok(sFiles['[Content_Types].xml'].includes('table+xml'), '[Content_Types].xml must declare table1.xml');
assert.ok(sFiles['xl/tables/table1.xml'].includes('tblJournal'), 'Expected tblJournal Excel Table definition');
assert.ok(sFiles['xl/worksheets/_rels/sheet1.xml.rels'].includes('../tables/table1.xml'), 'sheet1 rels must link table1.xml');
const sEv = createEvaluator(sFiles);
const sRes = sEv.verifyAllCached();
// Journal: 4 header + 5*rows (K:O helper cols); TB: 31*6 + 6; IS: 20; Eq: 4; BS: 24; CF: 18
const expectedSampleFormulas = (4 + 5 * sLedger.journal.length) + 192 + 20 + 4 + 24 + 18;
assert.equal(sRes.checked, expectedSampleFormulas);

// Verify table1.xml exact ref A5:O... and calculatedColumnFormula (kills Round-3 mutants)
const tblXml = sFiles['xl/tables/table1.xml'];
assert.ok(tblXml.includes(`ref="A5:O${5 + sLedger.journal.length}"`), 'table1.xml ref must span A5:O' + (5 + sLedger.journal.length));
assert.ok(tblXml.includes('<calculatedColumnFormula>IF(I6=&quot;&quot;,&quot;&quot;,ROUND(I6*100,0))</calculatedColumnFormula>'), 'col 11 must use IF(I6="","",ROUND(I6*100,0))');
assert.ok(tblXml.includes('<calculatedColumnFormula>IF(J6=&quot;&quot;,&quot;&quot;,ROUND(J6*100,0))</calculatedColumnFormula>'), 'col 12 must use IF(J6="","",ROUND(J6*100,0))');

// Verify Journal date cell B6 is a true Excel date serial with style 8
assert.equal(sEv.sheets['Journal'].styles['B6'], 8, 'Journal date must use Excel date format style 8');
assert.equal(typeof sEv.sheets['Journal'].cells['B6'], 'number', 'Journal date must be numeric serial, not text');
assert.equal(sEv.sheets['Journal'].cells['B6'], X.isoToExcelSerial('2026-12-01'));
assert.ok(sEv.sheets['Journal'].formulas['I3'].f.includes('K5:K1048576'), 'Journal total must start at row 5 (Claude #3)');
assert.equal(sEv.sheets['Journal'].formulas['H4'].f.includes('COUNT(I5:I1048576)'), true, 'H4 must start at row 5');
assert.equal(sEv.sheets['Balance_Sheet'].formulas['B30'].f, 'ROUND(B16-B29,2)', 'Balance Sheet check formula must not be constant');
assert.equal(sEv.sheets['Cash_Flow'].formulas['B25'].f, 'ROUND(B24-Balance_Sheet!B5,2)', 'Cash Flow check formula must not be constant');

// 2. Live mutation test: appending a balanced entry WITH blank unused sides (Codex #16) keeps H4 = 0
const jSheet = sEv.sheets['Journal'];
const appendRow = jSheet.maxRow + 1;
const helperFor = (r) => {
  jSheet.formulas['K' + r] = { f: `IF(I${r}="","",ROUND(I${r}*100,0))`, cached: 0 };
  jSheet.formulas['L' + r] = { f: `IF(J${r}="","",ROUND(J${r}*100,0))`, cached: 0 };
  jSheet.formulas['M' + r] = { f: `IF(AND(D${r}="",I${r}="",J${r}=""),0,IF(AND(A${r}=0,D${r}="",N(I${r})=0,N(J${r})=0),0,IF(OR(N(I${r})<0,N(J${r})<0,ROUND(N(I${r}),2)<>N(I${r}),ROUND(N(J${r}),2)<>N(J${r}),(N(I${r})>0)+(N(J${r})>0)<>1),1,0)))`, cached: 0 };
  jSheet.formulas['N' + r] = { f: `IF(A${r}=INDEX($A:$A,ROW()-1),INDEX($N:$N,ROW()-1),0)+N(K${r})-N(L${r})`, cached: 0 };
  jSheet.formulas['O' + r] = { f: `IF(AND(A${r}<>"",A${r}<>INDEX($A:$A,ROW()+1)),ABS(N${r}),0)`, cached: 0 };
};
jSheet.cells['A' + appendRow] = 99;
jSheet.cells['D' + appendRow] = '1100';
jSheet.cells['H' + appendRow] = 'op_customers';
jSheet.cells['I' + appendRow] = 500;
helperFor(appendRow);
jSheet.cells['A' + (appendRow + 1)] = 99;
jSheet.cells['D' + (appendRow + 1)] = '4100';
jSheet.cells['J' + (appendRow + 1)] = 500;
helperFor(appendRow + 1);
jSheet.maxRow = appendRow + 1;
sEv.clearMemo();
const updatedCash = sEv.evalCell('Balance_Sheet', 'B5');
assert.equal(updatedCash, (sLedger.balanceSheet.cash / 100) + 500, 'Appended Journal row must flow into Balance Sheet Cash');
assert.equal(sEv.evalCell('Balance_Sheet', 'B30'), 0, 'Balanced append must keep BS check = 0');
assert.equal(sEv.evalCell('Cash_Flow', 'B25'), 0, 'Balanced append must keep CF check = 0');
assert.equal(sEv.evalCell('Journal', 'H4'), 0, 'Blank unused legs must keep H4 = 0 (Codex #16)');
assert.equal(sEv.evalCell('Trial_Balance', 'F36'), 0, 'Valid account codes must keep TB reconcile diff = 0');

// Negative, zero, and 3-decimal edits must trigger H4 > 0 (Codex #17)
jSheet.cells['I' + appendRow] = -5;
jSheet.cells['J' + (appendRow + 1)] = -5;
sEv.clearMemo();
assert.ok(sEv.evalCell('Journal', 'H4') > 0, 'Negative Journal amounts must trigger H4 > 0');
jSheet.cells['I' + appendRow] = 0;
jSheet.cells['J' + (appendRow + 1)] = 0;
sEv.clearMemo();
assert.ok(sEv.evalCell('Journal', 'H4') > 0, 'Zero Journal rows must trigger H4 > 0');
jSheet.cells['I' + appendRow] = 1.004;
jSheet.cells['J' + (appendRow + 1)] = 1.004;
sEv.clearMemo();
assert.ok(sEv.evalCell('Journal', 'H4') > 0, '3-decimal Journal amounts must trigger H4 > 0');
jSheet.cells['I' + appendRow] = 500;
jSheet.cells['J' + (appendRow + 1)] = 500;

// Simulate skipped helper formula (blank row edit outside table) -> H4 catches it
const skippedRow = appendRow + 3;
jSheet.cells['D' + skippedRow] = '1100';
jSheet.cells['I' + skippedRow] = 10;
jSheet.cells['J' + skippedRow] = 0;
jSheet.maxRow = skippedRow;
sEv.clearMemo();
assert.ok(sEv.evalCell('Journal', 'H4') > 0, 'Missing satang helper formula must trigger H4 > 0');
delete jSheet.cells['D' + skippedRow];
delete jSheet.cells['I' + skippedRow];
delete jSheet.cells['J' + skippedRow];
jSheet.maxRow = appendRow + 1;

// Unmapped account codes 9998/9999 -> TB F36 catches it (#28)
jSheet.cells['D' + appendRow] = '9998';
jSheet.cells['D' + (appendRow + 1)] = '9999';
sEv.clearMemo();
assert.equal(sEv.evalCell('Trial_Balance', 'F36'), 1000, 'Unmapped codes must trigger TB F36 > 0');
jSheet.cells['D' + appendRow] = '1100';
jSheet.cells['D' + (appendRow + 1)] = '4100';

// Mutate one side to break balance and assert checks catch it
jSheet.cells['I' + appendRow] = 750;
sEv.clearMemo();
assert.equal(sEv.evalCell('Journal', 'I4'), 250, 'Unbalanced Journal edit must raise I4 diff');
assert.equal(sEv.evalCell('Trial_Balance', 'F35'), 250, 'Unbalanced Journal edit must raise TB diff');

// 3. Empty ledger export
const eFiles = unzipAndVerify(X.buildWorkbook(E.computeLedger([])));
assert.equal(createEvaluator(eFiles).verifyAllCached().checked, 9 + 192 + 20 + 4 + 24 + 18);

// 4. Precision test (#08): 9.9e12 + 10,000 * 0.01 must stay exact (no 2.34 drift)
const precEvents = [
  { id: 'p0', date: '2026-01-01', type: 'sale', amountSatang: 990000000000000, payMode: 'cash', note: 'base' },
  ...Array.from({ length: 1000 }, (_, i) => ({ id: 'p' + (i + 1), date: '2026-01-01', type: 'sale', amountSatang: 1, payMode: 'cash', note: 'c' })),
];
const pLedger = E.computeLedger(precEvents);
const pEv = createEvaluator(unzipAndVerify(X.buildWorkbook(pLedger)));
assert.equal(pEv.evalCell('Journal', 'I3'), 9900000000010.00, 'Integer satang sum must stay exact at 9.9T');
assert.equal(pEv.evalCell('Trial_Balance', 'D4'), 9900000000010.00);
assert.equal(pEv.evalCell('Income_Statement', 'B24'), 9900000000010.00);

// 4b. XML 1.0 control-char stripping, _xHHHH_ escape (#36), and surrogate-safe truncation (kills M15)
const longNote = 'Bad\x00Ctrl\x0BChar\x1F\uFFFF<Note>&"ok" _x0041_ ' + 'ก'.repeat(40000);
const emojiNote = 'a'.repeat(32766) + '😀' + 'b'.repeat(100);
const dirty = [
  { id: 'x1', date: '2026-12-01', type: 'invest', amountSatang: 100000, payMode: 'cash', note: longNote },
  { id: 'x2', date: '2026-12-02', type: 'invest', amountSatang: 100000, payMode: 'cash', note: emojiNote },
];
const dFiles = unzipAndVerify(X.buildWorkbook(E.computeLedger(dirty)));
const jXml = dFiles['xl/worksheets/sheet1.xml'];
assert.equal(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/.test(jXml), false, 'Illegal XML 1.0 control chars must be stripped');
assert.ok(jXml.includes('BadCtrlChar&lt;Note&gt;&amp;&quot;ok&quot; _x005F_x0041_'), 'Literal _x0041_ must be escaped with _x005F_');
const noteMatch = /<c r="C6"[^>]*><is><t[^>]*>([\s\S]*?)<\/t><\/is><\/c>/.exec(jXml);
assert.ok(noteMatch && unescXml(noteMatch[1]).length <= X.MAX_CELL_CHARS, 'Note must be truncated to <= 32,767 chars');
const emojiMatch = /<c r="C8"[^>]*><is><t[^>]*>([\s\S]*?)<\/t><\/is><\/c>/.exec(jXml);
assert.ok(emojiMatch, 'Expected C8 emoji cell');
const emojiOut = unescXml(emojiMatch[1]);
assert.equal(emojiOut.length, 32766, 'Emoji spanning 32,767 limit must not leave lone high surrogate (kills M15)');
createEvaluator(dFiles).verifyAllCached();

// 5. Guards: tampered journal, precision > 15 digits, overflow, row limit
const badFlag = structuredClone(sLedger);
badFlag.invariants.ok = false;
assert.throws(() => X.buildWorkbook(badFlag), /Cannot export/);

// Verify Lotus 1900 leap-year Excel serial accuracy
assert.equal(X.isoToExcelSerial('1899-12-31'), null, 'Pre-1900 dates must return null');
assert.equal(X.isoToExcelSerial('1900-01-01'), 1, '1900-01-01 must map to Excel serial 1');
assert.equal(X.isoToExcelSerial('1900-02-28'), 59, '1900-02-28 must map to Excel serial 59');
assert.equal(X.isoToExcelSerial('1900-03-01'), 61, '1900-03-01 must map to Excel serial 61');
assert.equal(X.isoToExcelSerial('2026-12-30'), 46386, '2026-12-30 must map to Excel serial 46386');

const tampered = structuredClone(sLedger);
tampered.journal[0].dr += 1; // invariants.ok is STILL true!
assert.throws(() => X.buildWorkbook(tampered), /tampered|unbalanced/i);

const tamperedCode = structuredClone(sLedger);
tamperedCode.journal[0].code = '9999';
assert.throws(() => X.buildWorkbook(tamperedCode), /Invalid account code/i);

const tamperedCf = structuredClone(sLedger);
tamperedCf.journal[0].cfCat = '';
assert.throws(() => X.buildWorkbook(tamperedCf), /cfCat/i);

// Kills M21: changing only TB debit rejects export
const tamperedTbDr = structuredClone(sLedger);
tamperedTbDr.trialBalance[0].dr += 1;
assert.throws(() => X.buildWorkbook(tamperedTbDr), /Trial balance mismatch/i);

// Kills M22: valid but incorrect cash category (matching group) rejects export
const tamperedCfWrongCat = structuredClone(sLedger);
tamperedCfWrongCat.cashFlow.cats.fin_invest -= 100;
assert.throws(() => X.buildWorkbook(tamperedCfWrongCat), /Cash flow category mismatch/i);

// #29: swapped credits across two entries, wrong cfGroup, noncash cfCat, stale income.netIncome
const twoSale = E.computeLedger([
  { id: 's0', date: '2026-01-01', type: 'sale', amountSatang: 100, payMode: 'cash', note: '' },
  { id: 's1', date: '2026-01-01', type: 'sale', amountSatang: 200, payMode: 'cash', note: '' },
]);
const swapped = structuredClone(twoSale);
swapped.journal[1].cr = 200;
swapped.journal[3].cr = 100;
assert.throws(() => X.buildWorkbook(swapped), /Unbalanced journal entry/i);

const badGroup = structuredClone(twoSale);
badGroup.journal[0].cfGroup = 'financing';
assert.throws(() => X.buildWorkbook(badGroup), /cfGroup mismatch/i);

const noncashCf = structuredClone(twoSale);
noncashCf.journal[1].cfCat = 'op_customers';
assert.throws(() => X.buildWorkbook(noncashCf), /Non-cash row/i);

const staleInc = structuredClone(twoSale);
staleInc.income.netIncome = 9876543;
assert.throws(() => X.buildWorkbook(staleInc), /Income statement cache mismatch/i);

// Round 3 tamper rejection (Codex #18 & #19) + mutant kills
const negZero = structuredClone(twoSale);
negZero.journal[0].cr = -0;
assert.throws(() => X.buildWorkbook(negZero), /invalid journal amount/i);
for (const badNo of [0, 'constructor', 'A&B']) {
  const b = structuredClone(twoSale);
  b.journal.forEach((x) => { x.no = badNo; });
  assert.throws(() => X.buildWorkbook(b), /entry number/i);
}
const merged = structuredClone(twoSale);
merged.journal.forEach((x) => { x.no = 1; });
merged.journal[1].cr += 1;
merged.journal[3].cr -= 1;
assert.throws(() => X.buildWorkbook(merged), /Merged|Conflicting/i);
const badTrace = structuredClone(twoSale);
badTrace.traceByAccount['1100'] = [];
assert.throws(() => X.buildWorkbook(badTrace), /traceByAccount/i);
const badRent = structuredClone(twoSale);
badRent.income.rent += 1;
assert.throws(() => X.buildWorkbook(badRent), /Income statement cache mismatch/i);
const badRe = structuredClone(twoSale);
badRe.balanceSheet.retainedEarnings += 1;
assert.throws(() => X.buildWorkbook(badRe), /Balance sheet cache mismatch/i);
const badAr = structuredClone(twoSale);
badAr.balanceSheet.arNet += 1;
assert.throws(() => X.buildWorkbook(badAr), /Balance sheet cache mismatch/i);
const badEqNet = structuredClone(twoSale);
badEqNet.balanceSheet.equipmentNet += 1;
assert.throws(() => X.buildWorkbook(badEqNet), /Balance sheet cache mismatch/i);
const badBsCash = structuredClone(twoSale);
badBsCash.balanceSheet.cash += 1;
assert.throws(() => X.buildWorkbook(badBsCash), /Balance sheet cache mismatch/i);
const badCfOp = structuredClone(twoSale);
badCfOp.cashFlow.operating += 1;
badCfOp.cashFlow.investing -= 1;
assert.throws(() => X.buildWorkbook(badCfOp), /Cash flow cache mismatch/i);

// Business name & period subtitle header (Claude #27)
const bizFiles = unzipAndVerify(X.buildWorkbook(sLedger, { businessName: 'ร้านทดสอบ' }));
assert.ok(bizFiles['xl/worksheets/sheet1.xml'].includes('ร้านทดสอบ'), 'Journal subtitle must include business name');
assert.ok(bizFiles['xl/worksheets/sheet1.xml'].includes('2026-12-01'), 'Journal subtitle must include period start');
assert.ok(bizFiles['xl/worksheets/sheet5.xml'].includes('ณ วันที่ 2026-12-25'), 'Balance Sheet subtitle must show as-of date');

// Kills M20: exact MAX_EXCEL_SATANG must export successfully
const exactMax = [{ id: 'mx1', date: '2026-12-01', type: 'invest', amountSatang: X.MAX_EXCEL_SATANG, payMode: 'cash', note: 'exact-max' }];
assert.ok(X.buildWorkbook(E.computeLedger(exactMax)).length > 0, 'Exact MAX_EXCEL_SATANG must export (kills M20)');

const huge = [{ id: 'h1', date: '2026-12-01', type: 'invest', amountSatang: X.MAX_EXCEL_SATANG + 1, payMode: 'cash', note: 'prec' }];
assert.throws(() => X.buildWorkbook(E.computeLedger(huge)), /15-digit precision/i);

const fakeOverflowRows = structuredClone(sLedger);
fakeOverflowRows.journal = new Proxy([], { get(t, prop) { if (prop === 'length') return X.MAX_JOURNAL_ROWS + 1; return t[prop]; } });
assert.throws(() => X.buildWorkbook(fakeOverflowRows), /row limit/i);

// 6. Full 31-account unique-amount workbook & exact label verification
const fullEvents = [
  { id: 't1', date: '2026-12-01', type: 'invest', amountSatang: 50001100, payMode: 'cash', note: 'invest' },
  { id: 't2', date: '2026-12-02', type: 'loan', amountSatang: 20002200, payMode: 'cash', note: 'loan' },
  { id: 't3', date: '2026-12-03', type: 'buy_equipment', amountSatang: 10003300, payMode: 'cash', note: 'eq' },
  { id: 't4', date: '2026-12-04', type: 'buy_intangible', amountSatang: 6006600, payMode: 'cash', note: 'intang' },
  { id: 't5', date: '2026-12-05', type: 'buy_inventory', amountSatang: 8009900, payMode: 'credit', note: 'inv_cr' },
  { id: 't6', date: '2026-12-06', type: 'sale', amountSatang: 15011100, costSatang: 4012200, payMode: 'cash', note: 'sale_cash' },
  { id: 't7', date: '2026-12-07', type: 'sale', amountSatang: 10013300, costSatang: 2014400, payMode: 'credit', note: 'sale_cr' },
  { id: 't8', date: '2026-12-08', type: 'collect_ar', amountSatang: 3015500, payMode: 'cash', note: 'col_ar' },
  { id: 't9', date: '2026-12-09', type: 'pay_ap', payTarget: '2110', amountSatang: 4016600, payMode: 'cash', note: 'pay_2110' },
  { id: 't10', date: '2026-12-10', type: 'prepaid', amountSatang: 2417700, payMode: 'cash', note: 'prepaid' },
  { id: 't11', date: '2026-12-11', type: 'use_prepaid', expenseCode: '5210', amountSatang: 418800, payMode: 'cash', note: 'use_prepaid' },
  { id: 't12', date: '2026-12-12', type: 'unearned', amountSatang: 3021100, payMode: 'cash', note: 'unearned' },
  { id: 't13', date: '2026-12-13', type: 'earn_unearned', amountSatang: 1222200, costSatang: 523300, payMode: 'cash', note: 'earn_un' },
  { id: 't14', date: '2026-12-14', type: 'other_income', amountSatang: 524400, payMode: 'cash', note: 'other_inc' },
  { id: 't15', date: '2026-12-15', type: 'expense', expenseCode: '5220', amountSatang: 2025500, payMode: 'cash', note: 'sal' },
  { id: 't16', date: '2026-12-16', type: 'expense', expenseCode: '5230', amountSatang: 326600, payMode: 'cash', note: 'util' },
  { id: 't17', date: '2026-12-17', type: 'expense', expenseCode: '5240', amountSatang: 227700, payMode: 'cash', note: 'sw' },
  { id: 't18', date: '2026-12-18', type: 'expense', expenseCode: '5250', amountSatang: 528800, payMode: 'cash', note: 'ads' },
  { id: 't19', date: '2026-12-19', type: 'expense', expenseCode: '5260', amountSatang: 129900, payMode: 'cash', note: 'ship' },
  { id: 't20', date: '2026-12-20', type: 'expense', expenseCode: '5270', amountSatang: 131100, payMode: 'credit', note: 'other_cr' },
  { id: 't21', date: '2026-12-21', type: 'pay_ap', payTarget: '2120', amountSatang: 41200, payMode: 'cash', note: 'pay_2120' },
  { id: 't22', date: '2026-12-22', type: 'expense', expenseCode: '5310', amountSatang: 133300, payMode: 'cash', note: 'int' },
  { id: 't23', date: '2026-12-23', type: 'adjust_noncash', adjustKind: 'depreciation', amountSatang: 535500, payMode: 'cash', note: 'dep' },
  { id: 't24', date: '2026-12-24', type: 'adjust_noncash', adjustKind: 'amortization', amountSatang: 336600, payMode: 'cash', note: 'amort' },
  { id: 't25', date: '2026-12-25', type: 'adjust_noncash', adjustKind: 'bad_debt', amountSatang: 237700, payMode: 'cash', note: 'baddebt' },
  { id: 't26', date: '2026-12-26', type: 'income_tax', amountSatang: 1038800, payMode: 'credit', note: 'tax_cr' },
  { id: 't27', date: '2026-12-27', type: 'pay_ap', payTarget: '2130', amountSatang: 639900, payMode: 'cash', note: 'pay_2130' },
  { id: 't28', date: '2026-12-28', type: 'repay_loan', amountSatang: 2042200, payMode: 'cash', note: 'repay' },
  { id: 't29', date: '2026-12-29', type: 'drawings', amountSatang: 1043300, payMode: 'cash', note: 'draw' },
];
const fLedger = E.computeLedger(fullEvents);
const fFiles = unzipAndVerify(X.buildWorkbook(fLedger));
const fEv = createEvaluator(fFiles);
assert.equal(fEv.verifyAllCached().checked, (4 + 5 * fLedger.journal.length) + 192 + 20 + 4 + 24 + 18);
assert.ok(fEv.sheets['Income_Statement'].labels['A8'].includes('ค่าเช่า'), 'IS row A8 must be Rent');
assert.ok(fEv.sheets['Income_Statement'].labels['A9'].includes('เงินเดือน'), 'IS row A9 must be Salaries');
assert.ok(fEv.sheets['Income_Statement'].labels['A19'].includes('Operating Profit') && !fEv.sheets['Income_Statement'].labels['A19'].includes('EBIT'), 'Must not label operating profit as EBIT');
assert.equal(X.toBaht(9007199254740990), '90071992547409.90', 'toBaht must be exact integer formatting');

console.log(JSON.stringify({
  xlsxTests: 'PASS',
  sampleBytes: bytesA.length,
  formulasPerWorkbook: sRes.checked,
  perSheet: sRes.perSheet,
  zipCrcAndOffsetsVerified: true,
  xmlCtrlAndTruncVerified: true,
  dateSerialVerified: true,
  liveAppendRecalcVerified: true,
  guardsPassed: 4,
}, null, 2));
