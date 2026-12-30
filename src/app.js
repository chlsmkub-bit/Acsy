/* Acsy: double-entry accounting UI.
 * Virtualized event feed, paginated searchable Journal, cached 2-way hover,
 * revision-aware IndexedDB persistence with recovery banner.
 */
(function () {
  'use strict';

  const E = window.LedgerEngine;
  const X = window.LedgerXlsx;

  const STORAGE_KEY = 'acsy_ledger_v1';
  const LAYOUT_KEY = 'acsy_layout_v1';
  const PENDING_KEY = 'acsy_pending_v1';
  const IDB_NAME = 'acsy_db_v1';
  const IDB_STORE = 'kv';
  const IDB_KEY = 'state';
  const SYNC_CHANNEL = 'acsy_sync_v1';
  const SCHEMA_VERSION = 1;
  const DEFAULT_LEFT_W = 340;
  const MIN_LEFT_W = 220;
  const FEED_ROW_H = 62;
  const FEED_OVERSCAN = 8;
  const MAX_SPACER_H = 10000000;
  const JOURNAL_PAGE_SIZE = 250;
  const LOCAL_STORAGE_MAX_EVENTS = 2000;
  const VALID_TYPES = new Set(E.EVENT_TYPES.map((t) => t.id));
  const EVENT_TYPE_MAP = Object.create(null);
  for (const t of E.EVENT_TYPES) EVENT_TYPE_MAP[t.id] = t;
  const CORE_SET = new Set(E.CORE_ACCOUNT_CODES);
  const IS_NET_CODES = ['4100', '4200', '5100', '5210', '5220', '5230', '5240', '5250', '5260', '5270', '5280', '5285', '5290', '5310', '5410'];
  const RE_CODES = [...IS_NET_CODES, '3200'];
  const VALID_EXPENSE_CODES = new Set(E.ALLOWED_EXPENSE_CODES);
  const VALID_PAY_TARGETS = new Set(E.PAY_TARGETS.map((p) => p.value));
  const VALID_ADJUST_KINDS = new Set(E.ADJUST_KINDS.map((k) => k.id));
  const VALID_PREPAID_KINDS = new Set(E.PREPAID_KINDS.map((k) => k.id));
  const NONCASH_TYPES = new Set(E.NONCASH_EVENT_TYPES);
  const ID_CTRL_RE = /[\x00-\x1F\x7F]/;

  let events = [];
  let undoStack = [];
  let leftWidth = DEFAULT_LEFT_W;
  let activeView = 'all3';
  let replayStep = 0;
  let selectedEventId = null;
  let selectedAccountCode = null;
  let selectedCfCat = null;
  let focusedFeedEventId = null;
  let editingEventId = null;
  let editingInitialDefaultNote = null;
  let editingInitialAmountSatang = null;
  let batchState = null;
  let batchAnalyzedText = '';
  let batchIsStale = false;
  let activeChoicesSourceText = null;
  let toastTimer = null;
  let fallbackIdCounter = 0;
  let lastRenderedView = null;
  let lastAddedIds = new Set();
  let lastSummary = {};
  let eventsVersion = 0;
  let eventIdSet = new Set();
  let eventIdSetVersion = -1;
  let cachedFullVersion = -1;
  let cachedFullSnap = null;
  let currentSnap = null;
  let hoveredFeedIds = new Set();
  let commitQueue = Promise.resolve();
  let commitEpoch = 0;
  let currentCommitId = '';
  let lastEnqueuedCommitId = '';
  let lastCommittedState = null;
  let inFlightCommits = 0;
  let pendingWriteFailed = false;
  let pendingCommitPayload = null;
  let pendingCommitBaseRev = null;
  let pendingCommitParentId = '';
  let feedRafPending = false;
  let replayRafPending = false;
  let pendingReplayVal = null;
  let journalPage = 1;
  let journalQuery = '';
  let storageWarned = false;
  let currentRev = 0;
  let businessName = '';
  let isSampleMode = false;
  let hydrating = false;
  let autosaveBlocked = false;
  let idbOpenFailed = false;
  let validRecoveryIdbInfo = null;
  let unreadableRawBackup = null;
  let lsCorruptRaw = null;
  let idbCorruptRaw = null;
  let lsLoadedRev = -1;
  let lsLoadedValid = false;
  let modalBaseRev = 0;
  let queuedRemoteInfo = null;
  let lastFocusedEl = null;
  let lastFocusedEventId = null;
  let lastFocusedRowSelector = null;
  let editorBackdropDown = false;
  let batchBackdropDown = false;
  const tabId = generateEventId(new Set());
  let syncChannel = null;
  const snapCacheMap = new WeakMap();

  const $ = (id) => document.getElementById(id);
  const fmt = (s) => E.formatSatang(s);
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const TYPE_TONE = {
    invest: 'neutral', loan: 'neutral', repay_loan: 'out', drawings: 'out',
    sale: 'in', collect_ar: 'in', other_income: 'in', unearned: 'in',
    buy_inventory: 'out', buy_equipment: 'out', buy_intangible: 'out',
    expense: 'out', pay_ap: 'out', prepaid: 'out', income_tax: 'out',
    use_prepaid: 'neutral', earn_unearned: 'neutral', adjust_noncash: 'neutral',
  };

  function isComposingEvent(e) {
    return Boolean(e && (e.isComposing || e.keyCode === 229));
  }

  function getEventIdSet() {
    if (eventIdSetVersion !== eventsVersion) {
      eventIdSet = new Set(events.map((x) => x.id));
      eventIdSetVersion = eventsVersion;
    }
    return eventIdSet;
  }

  function generateEventId(existingSet) {
    let id = '';
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      id = 'e-' + crypto.randomUUID();
    } else {
      fallbackIdCounter += 1;
      id = 'e-' + Date.now().toString(36) + '-' + fallbackIdCounter.toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    }
    const existing = existingSet || (Array.isArray(events) ? getEventIdSet() : null);
    if (existing) {
      while (existing.has(id)) {
        fallbackIdCounter += 1;
        id = id + '-' + fallbackIdCounter;
      }
    }
    return id;
  }

  function maxHistoryForSize(n) {
    if (n > 20000) return 5;
    if (n > 2000) return 15;
    return 50;
  }

  /** Adaptive shallow-immutable Undo preserving events, Replay cutoff, and pending inverse op. */
  function pushUndo(inverseOp) {
    undoStack.push({
      events: events.slice(),
      replayStep,
      isSampleMode,
      businessName,
      inverseOp: inverseOp || null,
    });
    const cap = maxHistoryForSize(events.length);
    while (undoStack.length > cap) undoStack.shift();
  }

  function markEventsChanged() {
    eventsVersion += 1;
  }

  function computeDefaultNoteForEvent(ev) {
    if (!ev) return '';
    const def = EVENT_TYPE_MAP[ev.type];
    if (!def) return '';
    if ((ev.type === 'expense' || ev.type === 'use_prepaid') && ev.expenseCode) {
      const ek = E.EXPENSE_KINDS.find((k) => k.code === ev.expenseCode);
      if (ek) return (ev.type === 'use_prepaid' ? 'ตัดจ่ายล่วงหน้า: ' : '') + ek.label;
    } else if (ev.type === 'adjust_noncash' && ev.adjustKind) {
      const ak = E.ADJUST_KINDS.find((k) => k.id === ev.adjustKind);
      if (ak) return ak.label;
    } else if (ev.type === 'prepaid' && ev.prepaidKind === 'interest') {
      return 'ดอกเบี้ยจ่ายล่วงหน้า';
    }
    return def.defaultNote;
  }

  function getFullSnap() {
    if (cachedFullVersion !== eventsVersion || !cachedFullSnap) {
      cachedFullSnap = E.computeLedger(events);
      cachedFullVersion = eventsVersion;
    }
    return cachedFullSnap;
  }

  function getCurrentSnap() {
    if (replayStep === events.length) return getFullSnap();
    return E.computeLedger(visibleEvents());
  }

  function getSnapCache(ledger) {
    if (!ledger) return null;
    let c = snapCacheMap.get(ledger);
    if (!c) {
      const eventById = new Map();
      const eventAccounts = new Map();
      for (let i = 0; i < ledger.events.length; i++) {
        const ev = ledger.events[i];
        eventById.set(ev.id, ev);
        const set = new Set();
        for (let j = 0; j < ev.lines.length; j++) set.add(ev.lines[j].code);
        if (IS_NET_CODES.some((k) => set.has(k))) set.add('IS_NET');
        if (RE_CODES.some((k) => set.has(k))) set.add('RE');
        eventAccounts.set(ev.id, set);
      }
      const acctEvents = new Map();
      const cfCatEvents = new Map();
      c = { eventById, eventAccounts, acctEvents, cfCatEvents };
      snapCacheMap.set(ledger, c);
    }
    return c;
  }

  function showToast(msg, isErr) {
    const el = $('toast');
    el.textContent = msg;
    el.className = 'toast' + (isErr ? ' err' : '');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  function setEditingEnabled(enabled) {
    const ids = ['composerInput', 'btnManualOpen', 'btnComposerPlus', 'btnBatchOpen', 'btnLoadJsonMenu', 'btnSample', 'btnReset'];
    ids.forEach((id) => {
      const el = $(id);
      if (el) el.disabled = !enabled;
    });
    const sendBtn = document.querySelector('#composerForm .send-btn');
    if (sendBtn) sendBtn.disabled = !enabled;
  }

  function renderSampleBanner() {
    const box = $('sampleBanner');
    const sumTag = $('sampleSumTag');
    if (!box) return;
    if (!isSampleMode || events.length === 0 || autosaveBlocked) {
      box.classList.add('hidden');
      box.innerHTML = '';
      if (sumTag) sumTag.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    if (sumTag) sumTag.classList.remove('hidden');
    box.innerHTML = `<span>ข้อมูลตัวอย่าง: พิมพ์รายการแรกเพื่อเริ่มสมุดจริงอัตโนมัติ</span>`
      + `<button type="button" id="btnClearSample">เริ่มสมุดว่าง</button>`;
    const clr = $('btnClearSample');
    if (clr) {
      clr.addEventListener('click', () => {
        if (hydrating || autosaveBlocked) return;
        pushUndo({ op: 'replace', events: events.slice(), isSample: true, businessName });
        events = [];
        isSampleMode = false;
        markEventsChanged();
        replayStep = 0;
        selectedEventId = null;
        selectedAccountCode = null;
        selectedCfCat = null;
        journalPage = 1;
        journalQuery = '';
        renderAll(false, { pendingOp: { op: 'reset' } });
      });
    }
  }

  function snapshotCurrentState() {
    return {
      rev: currentRev,
      commitId: currentCommitId,
      events: events.slice(),
      businessName,
      isSample: isSampleMode,
    };
  }

  function restoreStateSnapshot(st) {
    if (!st) return;
    events = Array.isArray(st.events) ? st.events.slice() : [];
    currentRev = Number.isSafeInteger(st.rev) && st.rev >= 0 ? st.rev : currentRev;
    currentCommitId = typeof st.commitId === 'string' ? st.commitId : '';
    lastEnqueuedCommitId = currentCommitId;
    businessName = typeof st.businessName === 'string' ? st.businessName : '';
    isSampleMode = Boolean(st.isSample);
    markEventsChanged();
    replayStep = Math.min(events.length, Math.max(0, replayStep));
    if (replayStep === 0 && events.length > 0) replayStep = events.length;
  }

  function deleteIdbDatabase() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined' || typeof indexedDB.deleteDatabase !== 'function') {
        reject(new Error('IndexedDB deleteDatabase unavailable'));
        return;
      }
      try {
        const req = indexedDB.deleteDatabase(IDB_NAME);
        req.onsuccess = () => resolve({ ok: true });
        req.onerror = () => reject(req.error || new Error('IndexedDB delete failed'));
        req.onblocked = () => reject(new Error('IndexedDB delete blocked by another open tab'));
      } catch (err) {
        reject(err);
      }
    });
  }

  function renderStorageRecovery() {
    const box = $('storageRecovery');
    if (!autosaveBlocked) {
      box.classList.add('hidden');
      box.innerHTML = '';
      renderSampleBanner();
      return;
    }
    renderSampleBanner();
    box.classList.remove('hidden');
    const detail = unreadableRawBackup && unreadableRawBackup.idbError
      ? ' (เปิดฐานข้อมูลเดิมไม่สำเร็จ)'
      : '';
    const useIdbBtn = validRecoveryIdbInfo
      ? `<button type="button" class="btn-ghost rec-use-idb">ใช้ข้อมูลจาก IndexedDB (${validRecoveryIdbInfo.events.length.toLocaleString()} รายการ)</button>`
      : '';
    box.innerHTML = `<div><strong>พบข้อมูลเดิมที่อ่านไม่ได้หรือเป็นเวอร์ชันใหม่กว่า${detail}:</strong> ระงับการแก้ไขและบันทึกเพื่อกันข้อมูลหาย</div>`
      + `<div class="storage-recovery-actions">`
      + useIdbBtn
      + `<button type="button" class="btn-ghost rec-dl">ดาวน์โหลดข้อมูลดิบ</button>`
      + `<button type="button" class="btn-danger rec-reset">เริ่มสมุดว่างใหม่และอนุญาตบันทึกทับ</button>`
      + `</div>`;
    const useIdbEl = box.querySelector('.rec-use-idb');
    if (useIdbEl && validRecoveryIdbInfo) {
      useIdbEl.addEventListener('click', () => {
        const info = validRecoveryIdbInfo;
        try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
        try { localStorage.removeItem(PENDING_KEY); } catch (_) {}
        autosaveBlocked = false;
        lsCorruptRaw = null;
        idbCorruptRaw = null;
        unreadableRawBackup = null;
        validRecoveryIdbInfo = null;
        applyParsedState(info);
        lastCommittedState = snapshotCurrentState();
        renderStorageRecovery();
        setEditingEnabled(true);
        renderAll(true);
        showToast('กู้คืนจาก IndexedDB แล้ว');
      });
    }
    const dlBtn = box.querySelector('.rec-dl');
    if (dlBtn) {
      dlBtn.addEventListener('click', () => {
        const raw = typeof unreadableRawBackup === 'string'
          ? unreadableRawBackup
          : JSON.stringify(unreadableRawBackup, null, 2);
        const blob = new Blob([raw], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = 'acsy-recovery-raw.json';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
    }
    const rstBtn = box.querySelector('.rec-reset');
    if (rstBtn) {
      rstBtn.addEventListener('click', () => {
        const ok = window.confirm('ยืนยันเริ่มสมุดบัญชีว่างใหม่และอนุญาตบันทึกทับข้อมูลเดิมใช่ไหม? (แนะนำดาวน์โหลดข้อมูลดิบเก็บไว้ก่อน)');
        if (!ok) return;
        const baseRev = Math.max(0, currentRev);
        const nextRev = baseRev + 1;
        const resetPayload = {
          schema_version: SCHEMA_VERSION,
          app: 'Acsy',
          rev: nextRev,
          commitId: generateEventId(new Set()),
          businessName: '',
          isSample: false,
          events: [],
        };
        const finishUnlock = () => {
          autosaveBlocked = false;
          idbOpenFailed = false;
          validRecoveryIdbInfo = null;
          unreadableRawBackup = null;
          lsCorruptRaw = null;
          idbCorruptRaw = null;
          events = [];
          undoStack = [];
          replayStep = 0;
          selectedEventId = null;
          selectedAccountCode = null;
          selectedCfCat = null;
          businessName = '';
          isSampleMode = false;
          journalPage = 1;
          journalQuery = '';
          currentRev = nextRev;
          currentCommitId = resetPayload.commitId;
          lastEnqueuedCommitId = currentCommitId;
          markEventsChanged();
          lastCommittedState = snapshotCurrentState();
          try { localStorage.removeItem(PENDING_KEY); } catch (_) {}
          try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
          renderStorageRecovery();
          setEditingEnabled(true);
          renderAll(true);
          showToast('เริ่มสมุดบัญชีว่างใหม่แล้ว');
        };
        if (typeof indexedDB === 'undefined') {
          try {
            localStorage.removeItem(PENDING_KEY);
            localStorage.setItem(STORAGE_KEY, JSON.stringify(resetPayload));
            finishUnlock();
          } catch (_) {
            showToast('ล้างข้อมูลไม่สำเร็จ ระบบยังคงล็อกการแก้ไขไว้', true);
          }
          return;
        }
        rstBtn.disabled = true;
        const prep = idbOpenFailed ? deleteIdbDatabase() : Promise.resolve();
        prep
          .then(() => idbCompareAndSave(baseRev, '', resetPayload, true))
          .then(() => { finishUnlock(); })
          .catch(() => {
            rstBtn.disabled = false;
            autosaveBlocked = true;
            setEditingEnabled(false);
            showToast('ล้างฐานข้อมูลเดิมไม่สำเร็จ ฐานข้อมูลยังถูกล็อกหรือเปิดไม่ได้', true);
          });
      });
    }
  }

  /* ---- Combination-lock Thai Date Spinner ---- */
  const THAI_MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  let dlState = { day: 1, month: 1, yearBe: 2569 };

  function daysInMonthCE(yearCe, month1) {
    return new Date(Date.UTC(yearCe, month1, 0)).getUTCDate();
  }

  function parseYearBeInput(raw) {
    const clean = E.normalizeThaiDigits(raw).trim();
    if (!/^\d{1,4}$/.test(clean)) return null;
    const n = Number(clean);
    if (clean.length <= 2) return E.resolveTwoDigitYear(n).yearCe + 543;
    if (n >= 2400 && n <= 2743) return n;
    if (n >= 1900 && n <= 2200) return n + 543;
    return null;
  }

  function syncDateLockUI() {
    let yearCe = dlState.yearBe >= 2400 ? dlState.yearBe - 543 : dlState.yearBe;
    if (yearCe < 1900) { yearCe = 1900; dlState.yearBe = 2443; }
    if (yearCe > 2200) { yearCe = 2200; dlState.yearBe = 2743; }
    if (dlState.month < 1) dlState.month = 12;
    if (dlState.month > 12) dlState.month = 1;
    const maxD = daysInMonthCE(yearCe, dlState.month);
    if (dlState.day < 1) dlState.day = maxD;
    if (dlState.day > maxD) dlState.day = maxD;

    const dStr = String(dlState.day).padStart(2, '0');
    const mStr = String(dlState.month).padStart(2, '0');
    const yStr = String(dlState.yearBe);
    $('dlDay').value = dStr;
    $('dlMonth').value = mStr;
    $('dlYear').value = yStr;
    $('dlMonthName').textContent = THAI_MONTHS_SHORT[dlState.month - 1] + ' ' + yStr;
    $('edDate').value = `${yearCe}-${mStr}-${dStr}`;
  }

  function setDateLockFromIso(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    const fallback = m ? null : new Date();
    dlState = m
      ? { yearBe: Number(m[1]) + 543, month: Number(m[2]), day: Number(m[3]) }
      : { yearBe: fallback.getFullYear() + 543, month: fallback.getMonth() + 1, day: fallback.getDate() };
    syncDateLockUI();
  }

  function stepDateLock(part, dir) {
    // Commit valid typed text for the active field first so ArrowUp steps from what is shown
    const inpId = part === 'day' ? 'dlDay' : (part === 'month' ? 'dlMonth' : 'dlYear');
    const raw = E.normalizeThaiDigits($(inpId).value).trim();
    if (raw) {
      if (part === 'year') {
        const yBe = parseYearBeInput(raw);
        if (yBe !== null) dlState.yearBe = yBe;
      } else if (/^\d{1,2}$/.test(raw)) {
        const n = Number(raw);
        if (part === 'day' && n >= 1 && n <= 31) dlState.day = n;
        if (part === 'month' && n >= 1 && n <= 12) dlState.month = n;
      }
    }
    if (part === 'day') {
      const yearCe = dlState.yearBe - 543;
      const maxD = daysInMonthCE(yearCe, dlState.month);
      dlState.day += dir;
      if (dlState.day > maxD) dlState.day = 1;
      if (dlState.day < 1) dlState.day = maxD;
    } else if (part === 'month') {
      dlState.month += dir;
      if (dlState.month > 12) dlState.month = 1;
      if (dlState.month < 1) dlState.month = 12;
    } else if (part === 'year') {
      dlState.yearBe += dir;
    }
    syncDateLockUI();
    const err = $('edError');
    if (err) err.classList.add('hidden');
  }

  function validateDateLockOnBlur() {
    const dt = validateDateLockFields();
    const err = $('edError');
    if (!dt.ok) {
      if (err) { err.textContent = dt.error; err.classList.remove('hidden'); }
    } else if (err && err.textContent && (err.textContent.includes('วัน') || err.textContent.includes('เดือน') || err.textContent.includes('ปี'))) {
      err.classList.add('hidden');
    }
  }

  /** Validate all 3 raw date-lock fields together before touching dlState. */
  function validateDateLockFields() {
    const rawY = $('dlYear').value;
    const rawM = $('dlMonth').value;
    const rawD = $('dlDay').value;
    const yBe = parseYearBeInput(rawY);
    if (yBe === null) return { ok: false, error: 'ปี พ.ศ. ไม่ถูกต้อง (เช่น 2569 หรือ 69)' };
    const mStr = E.normalizeThaiDigits(rawM).trim();
    const dStr = E.normalizeThaiDigits(rawD).trim();
    if (!/^\d{1,2}$/.test(mStr)) return { ok: false, error: 'เดือนต้องเป็นตัวเลข 1–12' };
    if (!/^\d{1,2}$/.test(dStr)) return { ok: false, error: 'วันต้องเป็นตัวเลข 1–31' };
    const month = Number(mStr);
    const day = Number(dStr);
    if (month < 1 || month > 12) return { ok: false, error: 'เดือนต้องอยู่ระหว่าง 1–12' };
    const yearCe = yBe - 543;
    const maxD = daysInMonthCE(yearCe, month);
    if (day < 1 || day > maxD) return { ok: false, error: `วันที่ไม่ถูกต้อง (เดือน ${THAI_MONTHS_SHORT[month - 1]} ${yBe} มี ${maxD} วัน)` };
    const iso = `${yearCe}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const check = E.parseValidIsoDate(iso);
    if (!check.ok) return check;
    dlState = { yearBe: yBe, month, day };
    syncDateLockUI();
    return { ok: true, iso: check.iso };
  }

  function isoFromDate(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function clampLeftW(w) {
    const maxW = Math.max(360, Math.floor(window.innerWidth * 0.55));
    return Math.max(MIN_LEFT_W, Math.min(maxW, Math.round(w)));
  }

  function applyLeftWidth(w) {
    leftWidth = clampLeftW(w);
    document.documentElement.style.setProperty('--leftW', leftWidth + 'px');
  }

  function readLayout() {
    applyLeftWidth(DEFAULT_LEFT_W);
    try {
      const raw = localStorage.getItem(LAYOUT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.leftWidth === 'number') applyLeftWidth(parsed.leftWidth);
      }
    } catch (_) {}
  }

  function persistLayout() {
    try {
      localStorage.setItem(LAYOUT_KEY, JSON.stringify({ leftWidth }));
    } catch (_) {}
  }

  /* ---- Offline Persistence: Revision-checked IndexedDB + pending op log + Cross-tab sync ---- */
  function openIdb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return; }
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) db.createObjectStore(IDB_STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
      } catch (err) {
        reject(err);
      }
    });
  }

  function idbLoad() {
    return openIdb().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      let result = null;
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => { result = req.result === undefined ? null : req.result; };
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onerror = () => { db.close(); reject(tx.error || new Error('IndexedDB read failed')); };
      tx.onabort = () => { db.close(); reject(tx.error || new Error('IndexedDB read aborted')); };
    }));
  }

  function idbCompareAndSave(expectedBaseRev, expectedParentCommitId, payload, forceOverwrite) {
    return openIdb().then((db) => new Promise((resolve, reject) => {
      let abortReason = null;
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const safePut = () => {
        try {
          store.put(payload, IDB_KEY);
        } catch (err) {
          abortReason = { code: 'WRITE_FAILED', error: err };
          try { tx.abort(); } catch (_) {
            db.close();
            reject(abortReason);
          }
        }
      };
      if (forceOverwrite) {
        safePut();
      } else {
        const getReq = store.get(IDB_KEY);
        getReq.onsuccess = () => {
          const existing = getReq.result;
          if (existing !== null && existing !== undefined) {
            const remoteInfo = parseStoredPayload(existing);
            if (!remoteInfo.ok) {
              abortReason = { code: 'CORRUPT_REMOTE', raw: existing };
              try { tx.abort(); } catch (_) {
                db.close();
                reject(abortReason);
              }
              return;
            }
            const lineageConflict = remoteInfo.rev === expectedBaseRev
              && expectedParentCommitId
              && remoteInfo.commitId
              && remoteInfo.commitId !== expectedParentCommitId;
            if (remoteInfo.rev > expectedBaseRev || lineageConflict) {
              abortReason = { code: 'CONFLICT', remote: remoteInfo };
              try { tx.abort(); } catch (_) {
                db.close();
                reject(abortReason);
              }
              return;
            }
          }
          safePut();
        };
      }
      tx.oncomplete = () => { db.close(); resolve({ ok: true }); };
      tx.onerror = () => { db.close(); reject(abortReason || tx.error || new Error('IndexedDB write failed')); };
      tx.onabort = () => { db.close(); reject(abortReason || tx.error || new Error('IndexedDB write aborted')); };
    }));
  }

  function writePendingOp(baseRev, rev, op) {
    if (!op) return { ok: true };
    try {
      const existingRaw = localStorage.getItem(PENDING_KEY);
      let ops = [];
      let startBase = baseRev;
      if (existingRaw) {
        const parsed = JSON.parse(existingRaw);
        if (parsed && parsed.schema_version === SCHEMA_VERSION
          && Number.isSafeInteger(parsed.baseRev) && parsed.baseRev >= 0
          && Number.isSafeInteger(parsed.rev) && parsed.rev === baseRev
          && Array.isArray(parsed.ops) && parsed.rev === parsed.baseRev + parsed.ops.length) {
          ops = parsed.ops;
          startBase = parsed.baseRev;
        }
      }
      ops.push(op);
      localStorage.setItem(PENDING_KEY, JSON.stringify({
        schema_version: SCHEMA_VERSION,
        baseRev: startBase,
        rev,
        ops,
      }));
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err };
    }
  }

  function clearPendingUpTo(committedRev) {
    try {
      const raw = localStorage.getItem(PENDING_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || (Number.isSafeInteger(parsed.rev) && parsed.rev <= committedRev)) {
        localStorage.removeItem(PENDING_KEY);
      }
    } catch (_) {}
  }

  function buildStatePayload() {
    return {
      schema_version: SCHEMA_VERSION,
      app: 'Acsy',
      rev: currentRev,
      commitId: generateEventId(new Set()),
      businessName,
      isSample: isSampleMode,
      events,
    };
  }

  function isModalOpen() {
    return !$('editorBackdrop').classList.contains('hidden')
      || !$('batchBackdrop').classList.contains('hidden');
  }

  function handleRemoteConflict(remoteInfo) {
    if (!remoteInfo || !remoteInfo.ok) return;
    if (!$('editorBackdrop').classList.contains('hidden')) closeEditor();
    if (!$('batchBackdrop').classList.contains('hidden')) closeBatchModal();
    queuedRemoteInfo = null;
    applyParsedState(remoteInfo);
    lastCommittedState = snapshotCurrentState();
    undoStack = [];
    renderAll(true);
    showToast('อีกแท็บบันทึกข้อมูลใหม่ ยกเลิกการบันทึกนี้เพื่อกันทับข้อมูล', true);
  }

  function enqueueCommit(expectedBaseRev, expectedParentCommitId, payload, forceOverwrite) {
    const myEpoch = commitEpoch;
    inFlightCommits += 1;
    commitQueue = commitQueue.then(() => {
      if (myEpoch !== commitEpoch) return;
      if (autosaveBlocked && !forceOverwrite) return;
      if (typeof indexedDB === 'undefined') {
        if (payload.events.length <= LOCAL_STORAGE_MAX_EVENTS) {
          try {
            if (!forceOverwrite) {
              const raw = localStorage.getItem(STORAGE_KEY);
              if (raw !== null) {
                const existing = parseStoredPayload(JSON.parse(raw));
                if (existing.ok && existing.rev > expectedBaseRev) {
                  commitEpoch += 1;
                  handleRemoteConflict(existing);
                  return;
                }
              }
            }
            localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
            currentCommitId = payload.commitId;
            if (!lastEnqueuedCommitId) lastEnqueuedCommitId = currentCommitId;
            lastCommittedState = {
              rev: payload.rev,
              commitId: payload.commitId,
              events: payload.events.slice(),
              businessName: payload.businessName || '',
              isSample: Boolean(payload.isSample),
            };
            pendingWriteFailed = false;
            clearPendingUpTo(payload.rev);
            storageWarned = false;
          } catch (_) {
            pendingWriteFailed = true;
            if (!storageWarned) {
              storageWarned = true;
              showToast('บันทึกอัตโนมัติไม่สำเร็จ แนะนำกด "บันทึกงานไว้ทำต่อ (.json)" สำรองไว้', true);
            }
          }
        } else if (!storageWarned) {
          pendingWriteFailed = true;
          storageWarned = true;
          showToast('บันทึกอัตโนมัติไม่สำเร็จ แนะนำกด "บันทึกงานไว้ทำต่อ (.json)" สำรองไว้', true);
        }
        return;
      }

      return idbCompareAndSave(expectedBaseRev, expectedParentCommitId, payload, Boolean(forceOverwrite)).then(() => {
        if (myEpoch !== commitEpoch) return;
        storageWarned = false;
        pendingWriteFailed = false;
        currentCommitId = payload.commitId;
        lastCommittedState = {
          rev: payload.rev,
          commitId: payload.commitId,
          events: payload.events.slice(),
          businessName: payload.businessName || '',
          isSample: Boolean(payload.isSample),
        };
        clearPendingUpTo(payload.rev);
        if (payload.events.length <= LOCAL_STORAGE_MAX_EVENTS) {
          try { localStorage.setItem(STORAGE_KEY, JSON.stringify(payload)); } catch (_) {}
        } else {
          try { localStorage.removeItem(STORAGE_KEY); } catch (_) {}
        }
        if (syncChannel) {
          try { syncChannel.postMessage({ tabId, rev: payload.rev, count: payload.events.length }); } catch (_) {}
        }
      }).catch((err) => {
        if (myEpoch !== commitEpoch) return;
        commitEpoch += 1;
        pendingWriteFailed = false;
        const invalidatedMaxRev = Math.max(payload.rev, currentRev);
        if (err && err.code === 'CONFLICT') {
          clearPendingUpTo(invalidatedMaxRev);
          handleRemoteConflict(err.remote);
          return;
        }
        if (err && err.code === 'CORRUPT_REMOTE') {
          clearPendingUpTo(invalidatedMaxRev);
          autosaveBlocked = true;
          unreadableRawBackup = {
            localStorage: lsCorruptRaw,
            indexedDB: err.raw,
            uncommittedEvents: payload.events,
          };
          if (lastCommittedState) restoreStateSnapshot(lastCommittedState);
          undoStack = [];
          setEditingEnabled(false);
          renderAll(true);
          renderStorageRecovery();
          showToast('พบฐานข้อมูลเสียหายระหว่างบันทึก ย้อนกลับเป็นข้อมูลล่าสุดที่อ่านได้', true);
          return;
        }
        clearPendingUpTo(invalidatedMaxRev);
        return idbLoad().then((latestRaw) => {
          const parsed = latestRaw ? parseStoredPayload(latestRaw) : null;
          if (parsed && parsed.ok) {
            applyParsedState(parsed);
            lastCommittedState = snapshotCurrentState();
          } else if (lastCommittedState) {
            restoreStateSnapshot(lastCommittedState);
          }
        }).catch(() => {
          if (lastCommittedState) restoreStateSnapshot(lastCommittedState);
        }).finally(() => {
          undoStack = [];
          renderAll(true);
          showToast('บันทึกไม่สำเร็จ ย้อนกลับเป็นข้อมูลที่บันทึกล่าสุดแล้ว', true);
        });
      });
    }).finally(() => {
      inFlightCommits = Math.max(0, inFlightCommits - 1);
    });
    return commitQueue;
  }

  function persistNow() {
    if (hydrating || autosaveBlocked) return;
    const payload = pendingCommitPayload || buildStatePayload();
    const baseRev = pendingCommitBaseRev !== null ? pendingCommitBaseRev : Math.max(0, payload.rev - 1);
    const parentId = pendingCommitParentId || currentCommitId;
    pendingCommitPayload = null;
    pendingCommitBaseRev = null;
    pendingCommitParentId = '';
    enqueueCommit(baseRev, parentId, payload, false);
  }

  function saveState(opts) {
    if (hydrating || autosaveBlocked) return;
    const baseRev = (opts && typeof opts.baseRev === 'number') ? opts.baseRev : currentRev;
    const parentId = lastEnqueuedCommitId || currentCommitId;
    const prevRev = currentRev;
    currentRev += 1;
    const payload = buildStatePayload();
    lastEnqueuedCommitId = payload.commitId;
    if (opts && opts.pendingOp) {
      const logRes = writePendingOp(prevRev, currentRev, opts.pendingOp);
      if (!logRes.ok) {
        pendingWriteFailed = true;
        showToast('พื้นที่สำรองชั่วคราวเต็ม กำลังบันทึกลงฐานข้อมูล อย่าเพิ่งปิดหน้านี้', true);
      }
    } else if (payload.events.length > LOCAL_STORAGE_MAX_EVENTS) {
      pendingWriteFailed = true;
    }
    pendingCommitPayload = payload;
    pendingCommitBaseRev = baseRev;
    pendingCommitParentId = parentId;
    // Start IDB transaction immediately on edit (no debounce window where closing loses edits)
    persistNow();
  }

  function validateEventsArray(rawEvents) {
    if (!Array.isArray(rawEvents)) return { ok: false, error: 'รูปแบบรายการไม่ถูกต้อง (ไม่ใช่ array)' };
    const clean = [];
    const seenIds = new Set();
    for (let i = 0; i < rawEvents.length; i++) {
      const ev = rawEvents[i];
      const rowNo = i + 1;
      if (!ev || typeof ev !== 'object') return { ok: false, error: `รายการที่ ${rowNo} ไม่ถูกต้อง` };
      if (!VALID_TYPES.has(ev.type)) return { ok: false, error: `รายการที่ ${rowNo}: ไม่รู้จักประเภท "${ev.type}"` };
      const def = EVENT_TYPE_MAP[ev.type];
      if (!Number.isSafeInteger(ev.amountSatang) || ev.amountSatang <= 0) {
        return { ok: false, error: `รายการที่ ${rowNo}: amountSatang ต้องเป็นจำนวนเต็มบวก` };
      }
      if (ev.amountSatang > E.MAX_EXCEL_SATANG) {
        return { ok: false, error: `รายการที่ ${rowNo}: amountSatang เกินเพดาน 9,999,999,999,999.99 บาท` };
      }
      const cost = ev.costSatang == null ? 0 : ev.costSatang;
      if (!Number.isSafeInteger(cost) || cost < 0) {
        return { ok: false, error: `รายการที่ ${rowNo}: costSatang ไม่ถูกต้อง` };
      }
      if (cost > E.MAX_EXCEL_SATANG) {
        return { ok: false, error: `รายการที่ ${rowNo}: costSatang เกินเพดาน 9,999,999,999,999.99 บาท` };
      }
      if (cost > 0 && !def.needsCost) {
        return { ok: false, error: `รายการที่ ${rowNo}: ประเภท "${ev.type}" ไม่รองรับ costSatang` };
      }
      if (ev.payMode !== undefined && ev.payMode !== 'cash' && ev.payMode !== 'credit') {
        return { ok: false, error: `รายการที่ ${rowNo}: payMode "${ev.payMode}" ไม่ถูกต้อง` };
      }
      const payMode = ev.payMode === undefined ? 'cash' : ev.payMode;
      if (payMode === 'credit' && def.payModes.length === 0) {
        return { ok: false, error: `รายการที่ ${rowNo}: ประเภท "${ev.type}" ไม่รองรับแบบเชื่อ/ค้างจ่าย` };
      }
      if (typeof ev.date !== 'string' || !ev.date.trim()) {
        return { ok: false, error: `รายการที่ ${rowNo}: ต้องระบุวันที่ (YYYY-MM-DD)` };
      }
      const dtCheck = E.parseValidIsoDate(ev.date);
      if (!dtCheck.ok) return { ok: false, error: `รายการที่ ${rowNo}: ${dtCheck.error} ("${ev.date}")` };
      if (ev.expenseCode !== undefined) {
        if (typeof ev.expenseCode !== 'string' || !VALID_EXPENSE_CODES.has(ev.expenseCode)) {
          return { ok: false, error: `รายการที่ ${rowNo}: expenseCode "${ev.expenseCode}" ไม่ถูกต้อง` };
        }
      }
      if (ev.payTarget !== undefined) {
        if (typeof ev.payTarget !== 'string' || !VALID_PAY_TARGETS.has(ev.payTarget)) {
          return { ok: false, error: `รายการที่ ${rowNo}: payTarget "${ev.payTarget}" ไม่ถูกต้อง` };
        }
      }
      if (ev.adjustKind !== undefined) {
        if (typeof ev.adjustKind !== 'string' || !VALID_ADJUST_KINDS.has(ev.adjustKind)) {
          return { ok: false, error: `รายการที่ ${rowNo}: adjustKind "${ev.adjustKind}" ไม่ถูกต้อง` };
        }
      }
      if (ev.prepaidKind !== undefined) {
        if (typeof ev.prepaidKind !== 'string' || !VALID_PREPAID_KINDS.has(ev.prepaidKind)) {
          return { ok: false, error: `รายการที่ ${rowNo}: prepaidKind "${ev.prepaidKind}" ไม่ถูกต้อง` };
        }
      }
      if (ev.id !== undefined) {
        if (typeof ev.id !== 'string' || !ev.id) {
          return { ok: false, error: `รายการที่ ${rowNo}: รหัสรายการไม่ถูกต้อง` };
        }
        if (ID_CTRL_RE.test(ev.id)) {
          return { ok: false, error: `รายการที่ ${rowNo}: รหัสรายการมีอักขระควบคุมที่ไม่อนุญาต` };
        }
      }
      if (ev.note !== undefined && typeof ev.note !== 'string') {
        return { ok: false, error: `รายการที่ ${rowNo}: คำอธิบายรายการต้องเป็นข้อความ` };
      }
      const id = (typeof ev.id === 'string' && ev.id) ? ev.id : ('imp-' + rowNo);
      if (seenIds.has(id)) {
        return { ok: false, error: `รายการที่ ${rowNo}: พบรหัสรายการซ้ำ ("${id}")` };
      }
      seenIds.add(id);
      clean.push({
        id,
        date: dtCheck.iso,
        type: ev.type,
        amountSatang: ev.amountSatang,
        costSatang: cost,
        payMode,
        expenseCode: def.hasSubType ? (ev.expenseCode !== undefined ? ev.expenseCode : '5270') : ev.expenseCode,
        payTarget: def.hasPayTarget ? (ev.payTarget !== undefined ? ev.payTarget : '2110') : ev.payTarget,
        adjustKind: def.hasAdjustType ? (ev.adjustKind !== undefined ? ev.adjustKind : 'depreciation') : ev.adjustKind,
        prepaidKind: def.hasPrepaidKind ? (ev.prepaidKind !== undefined ? ev.prepaidKind : 'operating') : ev.prepaidKind,
        note: ev.note === undefined ? '' : ev.note,
      });
    }
    return { ok: true, events: clean };
  }

  function preflightEvents(nextEvents) {
    try {
      const ledger = E.computeLedger(nextEvents);
      if (!ledger.invariants.ok) {
        return {
          ok: false,
          error: !ledger.invariants.safeIntOk
            ? 'ยอดรวมเกินขอบเขตจำนวนเต็มที่ปลอดภัย'
            : 'รายการไม่ดุล',
        };
      }
      const elig = X.checkWorkbookEligibility(ledger);
      if (!elig.ok) {
        return { ok: false, error: 'ยอดรวมเกินขอบเขตที่ Excel รองรับ (9,999,999,999,999.99 บาท)' };
      }
      return { ok: true, ledger };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'ข้อมูลไม่ถูกต้อง' };
    }
  }

  function validateBusinessName(val) {
    if (val === undefined || val === '') return { ok: true, value: '' };
    if (typeof val !== 'string' || val.length > 120 || ID_CTRL_RE.test(val)) return { ok: false };
    return { ok: true, value: val };
  }

  function parseStoredPayload(parsed) {
    if (!parsed || typeof parsed !== 'object') return { ok: false, reason: 'not_object' };
    if (parsed.schema_version !== SCHEMA_VERSION) return { ok: false, reason: 'schema_version' };
    const v = validateEventsArray(parsed.events);
    if (!v.ok) return { ok: false, reason: 'invalid_events', error: v.error };
    const biz = validateBusinessName(parsed.businessName);
    if (!biz.ok) return { ok: false, reason: 'invalid_business_name' };
    const rev = Number.isSafeInteger(parsed.rev) && parsed.rev >= 0 ? parsed.rev : 0;
    const commitId = typeof parsed.commitId === 'string' ? parsed.commitId : '';
    const isSample = Boolean(parsed.isSample);
    return { ok: true, rev, commitId, businessName: biz.value, isSample, events: v.events };
  }

  function applyParsedState(info) {
    events = info.events;
    currentRev = Math.max(currentRev, info.rev);
    currentCommitId = typeof info.commitId === 'string' ? info.commitId : '';
    lastEnqueuedCommitId = currentCommitId;
    if (typeof info.businessName === 'string') businessName = info.businessName;
    if (typeof info.isSample === 'boolean') isSampleMode = info.isSample;
    markEventsChanged();
    replayStep = events.length;
  }

  function isValidPendingOp(op) {
    if (!op || typeof op !== 'object') return false;
    if (op.op === 'push') {
      return Array.isArray(op.events) && op.events.length > 0 && validateEventsArray(op.events).ok;
    }
    if (op.op === 'update') {
      return Boolean(op.event) && validateEventsArray([op.event]).ok;
    }
    if (op.op === 'delete') {
      return typeof op.id === 'string' && op.id.length > 0 && !ID_CTRL_RE.test(op.id);
    }
    if (op.op === 'delete_many') {
      return Array.isArray(op.ids) && op.ids.length > 0 && op.ids.every((id) => typeof id === 'string' && id.length > 0 && !ID_CTRL_RE.test(id));
    }
    if (op.op === 'insert') {
      return Number.isSafeInteger(op.index) && op.index >= 0 && Boolean(op.event) && validateEventsArray([op.event]).ok;
    }
    if (op.op === 'reset') {
      return true;
    }
    if (op.op === 'replace') {
      if (!Array.isArray(op.events) || !validateEventsArray(op.events).ok) return false;
      if (op.businessName !== undefined && !validateBusinessName(op.businessName).ok) return false;
      if (op.isSample !== undefined && typeof op.isSample !== 'boolean') return false;
      return true;
    }
    if (op.op === 'set_business_name') {
      return validateBusinessName(op.businessName).ok;
    }
    return false;
  }

  function replayPendingOpsIfAny() {
    let raw = null;
    try {
      raw = localStorage.getItem(PENDING_KEY);
    } catch (_) {
      return { replayed: false };
    }
    if (!raw) return { replayed: false };
    try {
      const parsed = JSON.parse(raw);
      const validHeader = parsed && typeof parsed === 'object'
        && parsed.schema_version === SCHEMA_VERSION
        && Number.isSafeInteger(parsed.baseRev) && parsed.baseRev >= 0
        && Number.isSafeInteger(parsed.rev) && parsed.rev >= 0
        && Array.isArray(parsed.ops) && parsed.ops.length > 0
        && parsed.rev === parsed.baseRev + parsed.ops.length
        && parsed.ops.every(isValidPendingOp);
      if (!validHeader) {
        showToast('พบข้อมูลค้างบันทึกที่ไม่สมบูรณ์ จึงข้ามเพื่อป้องกันข้อมูลเสียหาย', true);
        return { replayed: false, quarantined: true };
      }
      if (parsed.rev <= currentRev) {
        try { localStorage.removeItem(PENDING_KEY); } catch (_) {}
        return { replayed: false };
      }
      if (parsed.baseRev !== currentRev) return { replayed: false };
      let next = events.slice();
      let nextSample = isSampleMode;
      let nextBiz = businessName;
      for (const op of parsed.ops) {
        if (op.op === 'push') {
          const existingIds = new Set(next.map((x) => x.id));
          for (const ev of op.events) {
            if (existingIds.has(ev.id)) return { replayed: false, quarantined: true };
            next.push(ev);
            existingIds.add(ev.id);
          }
          nextSample = false;
        } else if (op.op === 'update') {
          const idx = next.findIndex((x) => x.id === op.event.id);
          if (idx < 0) return { replayed: false, quarantined: true };
          next[idx] = op.event;
        } else if (op.op === 'delete') {
          const idx = next.findIndex((x) => x.id === op.id);
          if (idx < 0) return { replayed: false, quarantined: true };
          next.splice(idx, 1);
        } else if (op.op === 'delete_many') {
          const delSet = new Set(op.ids);
          const beforeLen = next.length;
          next = next.filter((x) => !delSet.has(x.id));
          if (beforeLen - next.length !== delSet.size) return { replayed: false, quarantined: true };
        } else if (op.op === 'insert') {
          if (op.index > next.length) return { replayed: false, quarantined: true };
          if (next.some((x) => x.id === op.event.id)) return { replayed: false, quarantined: true };
          next.splice(op.index, 0, op.event);
        } else if (op.op === 'reset') {
          next = [];
          nextSample = false;
        } else if (op.op === 'replace') {
          next = op.events.slice();
          if (op.isSample !== undefined) nextSample = op.isSample;
          if (op.businessName !== undefined) nextBiz = op.businessName;
        } else if (op.op === 'set_business_name') {
          nextBiz = op.businessName || '';
        }
      }
      const checked = validateEventsArray(next);
      if (!checked.ok) return { replayed: false, quarantined: true };
      const pre = preflightEvents(checked.events);
      if (!pre.ok) return { replayed: false, quarantined: true };
      events = checked.events;
      isSampleMode = nextSample;
      businessName = nextBiz;
      currentRev = parsed.rev;
      markEventsChanged();
      replayStep = events.length;
      return { replayed: true, baseRev: parsed.baseRev };
    } catch (_) {
      showToast('พบข้อมูลค้างบันทึกที่ไม่สมบูรณ์ จึงข้ามเพื่อป้องกันข้อมูลเสียหาย', true);
      return { replayed: false, quarantined: true };
    }
  }

  function loadInitialState() {
    readLayout();
    lsLoadedValid = false;
    lsLoadedRev = -1;
    lsCorruptRaw = null;
    idbCorruptRaw = null;
    idbOpenFailed = false;
    validRecoveryIdbInfo = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw !== null) {
        const parsed = JSON.parse(raw);
        const info = parseStoredPayload(parsed);
        if (info.ok) {
          applyParsedState(info);
          lastCommittedState = snapshotCurrentState();
          lsLoadedValid = true;
          lsLoadedRev = info.rev;
          return;
        }
        lsCorruptRaw = raw;
      }
    } catch (_) {
      try { lsCorruptRaw = localStorage.getItem(STORAGE_KEY); } catch (__) {}
    }
    events = E.SAMPLE_EVENTS.map((e) => ({ ...e }));
    isSampleMode = true;
    markEventsChanged();
    replayStep = events.length;
    lastCommittedState = snapshotCurrentState();
  }

  function hydrateFromIdb() {
    const startVersion = eventsVersion;
    hydrating = true;
    setEditingEnabled(false);
    if (typeof indexedDB === 'undefined') {
      if (lsCorruptRaw !== null) {
        autosaveBlocked = true;
        unreadableRawBackup = { localStorage: lsCorruptRaw, indexedDB: null };
        renderStorageRecovery();
      } else {
        replayPendingOpsIfAny();
        lastCommittedState = snapshotCurrentState();
        renderAll(true);
      }
      hydrating = false;
      if (!autosaveBlocked) setEditingEnabled(true);
      return Promise.resolve();
    }
    return idbLoad().then((idbRaw) => {
      if (eventsVersion !== startVersion) return;
      let idbInfo = null;
      if (idbRaw !== null && idbRaw !== undefined) {
        const parsed = parseStoredPayload(idbRaw);
        if (parsed.ok) idbInfo = parsed;
        else idbCorruptRaw = idbRaw;
      }
      if (lsCorruptRaw !== null || idbCorruptRaw !== null) {
        autosaveBlocked = true;
        unreadableRawBackup = {
          localStorage: lsCorruptRaw,
          indexedDB: idbCorruptRaw !== null ? idbCorruptRaw : (idbRaw === undefined ? null : idbRaw),
        };
        if (lsCorruptRaw !== null && idbInfo) {
          validRecoveryIdbInfo = idbInfo;
          applyParsedState(idbInfo);
          lastCommittedState = snapshotCurrentState();
          renderAll(true);
        }
        renderStorageRecovery();
        return;
      }
      if (idbInfo && (!lsLoadedValid || idbInfo.rev >= lsLoadedRev)) {
        applyParsedState(idbInfo);
        lastCommittedState = snapshotCurrentState();
      } else if (lsLoadedValid && (!idbInfo || lsLoadedRev > idbInfo.rev)) {
        enqueueCommit(idbInfo ? idbInfo.rev : 0, idbInfo ? idbInfo.commitId : '', buildStatePayload(), false);
      }
      const replayRes = replayPendingOpsIfAny();
      if (replayRes.replayed) {
        enqueueCommit(replayRes.baseRev, currentCommitId, buildStatePayload(), false);
      }
      renderAll(true);
    }).catch((err) => {
      autosaveBlocked = true;
      idbOpenFailed = true;
      unreadableRawBackup = {
        localStorage: lsCorruptRaw,
        idbError: String((err && err.message) || err || 'IndexedDB open/read failed'),
      };
      renderStorageRecovery();
    }).finally(() => {
      hydrating = false;
      if (!autosaveBlocked) setEditingEnabled(true);
    });
  }

  function initCrossTabSync() {
    const applyRemoteInfo = (info) => {
      if (autosaveBlocked || !info || !info.ok || info.rev <= currentRev) return;
      if (isModalOpen()) {
        queuedRemoteInfo = info;
        showToast('อีกแท็บบันทึกข้อมูลใหม่ ปิดหน้าต่างนี้แล้วลองอีกครั้งเพื่อกันทับข้อมูล');
        return;
      }
      applyParsedState(info);
      undoStack = [];
      renderAll(true);
      showToast('อัปเดตข้อมูลล่าสุดจากอีกแท็บแล้ว');
    };
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        syncChannel = new BroadcastChannel(SYNC_CHANNEL);
        syncChannel.onmessage = (ev) => {
          const msg = ev && ev.data;
          if (!msg || msg.tabId === tabId || autosaveBlocked) return;
          if (typeof msg.rev === 'number' && msg.rev > currentRev) {
            idbLoad().then((idbRaw) => {
              applyRemoteInfo(parseStoredPayload(idbRaw));
            }).catch(() => {});
          }
        };
      } catch (_) {
        syncChannel = null;
      }
    }
    window.addEventListener('storage', (e) => {
      if (e.key !== STORAGE_KEY || !e.newValue || autosaveBlocked) return;
      try {
        applyRemoteInfo(parseStoredPayload(JSON.parse(e.newValue)));
      } catch (_) {}
    });
  }

  function visibleEvents() {
    replayStep = Math.max(0, Math.min(events.length, replayStep));
    return events.slice(0, replayStep);
  }

  function touchedAccountsForEvent(ledger, evId) {
    if (!evId || !ledger) return new Set();
    const cache = getSnapCache(ledger);
    return cache.eventAccounts.get(evId) || new Set();
  }

  function matchingEventsForCfCat(ledger, cfCat) {
    if (!cfCat || !ledger) return new Set();
    const cache = getSnapCache(ledger);
    let ids = cache.cfCatEvents.get(cfCat);
    if (ids) return ids;
    ids = new Set();
    for (let i = 0; i < ledger.journal.length; i++) {
      const r = ledger.journal[i];
      if (r.code === '1100' && r.cfCat === cfCat) ids.add(r.eventId);
    }
    cache.cfCatEvents.set(cfCat, ids);
    return ids;
  }

  function matchingEventsForSelection(ledger) {
    if (selectedCfCat) return matchingEventsForCfCat(ledger, selectedCfCat);
    return matchingEventsForAccount(ledger, selectedAccountCode);
  }

  function matchingEventsForAccount(ledger, code) {
    if (!code || !ledger) return new Set();
    const cache = getSnapCache(ledger);
    let ids = cache.acctEvents.get(code);
    if (ids) return ids;
    ids = new Set();
    const codes = code === 'IS_NET' ? IS_NET_CODES : (code === 'RE' ? RE_CODES : [code]);
    for (let c = 0; c < codes.length; c++) {
      const list = ledger.traceByAccount[codes[c]];
      if (!list) continue;
      for (let i = 0; i < list.length; i++) ids.add(list[i].eventId);
    }
    cache.acctEvents.set(code, ids);
    return ids;
  }

  /* ---- Virtualized Event Feed (proportional mapping above 10M px + roving tabindex) ---- */
  function feedMetrics(total, viewH) {
    const naturalH = total * FEED_ROW_H;
    const spacerH = Math.min(naturalH, MAX_SPACER_H);
    const scaled = naturalH > MAX_SPACER_H;
    const maxScroll = Math.max(0, spacerH - viewH);
    const maxNaturalScroll = Math.max(0, naturalH - viewH);
    return { naturalH, spacerH, scaled, maxScroll, maxNaturalScroll };
  }

  function renderFeedWindow() {
    const feed = $('eventFeed');
    const full = getFullSnap();
    const total = full.events.length;
    if (!total) {
      feed.innerHTML = '<div class="feed-empty"><strong>ยังไม่มีรายการ</strong>พิมพ์ด้านล่าง เช่น "ขายของ 1200"<br/>หรือวางหลายบรรทัด</div>';
      return;
    }

    const hadFeedFocus = typeof document !== 'undefined' && document.activeElement && typeof feed.contains === 'function' && feed.contains(document.activeElement);
    let spacer = feed.querySelector('.feed-spacer');
    let win = feed.querySelector('.feed-window');
    if (!spacer || !win) {
      feed.innerHTML = '<div class="feed-spacer"><div class="feed-window"></div></div>';
      spacer = feed.querySelector('.feed-spacer');
      win = feed.querySelector('.feed-window');
    }

    const viewH = feed.clientHeight || 600;
    const m = feedMetrics(total, viewH);
    spacer.style.height = m.spacerH + 'px';
    const scrollTop = Math.max(0, Math.min(m.maxScroll, feed.scrollTop));
    const logicalScroll = m.scaled && m.maxScroll > 0 ? (scrollTop / m.maxScroll) * m.maxNaturalScroll : scrollTop;
    const start = Math.max(0, Math.floor(logicalScroll / FEED_ROW_H) - FEED_OVERSCAN);
    const end = Math.min(total, Math.ceil((logicalScroll + viewH) / FEED_ROW_H) + FEED_OVERSCAN);
    const translateY = m.scaled ? (scrollTop + (start * FEED_ROW_H - logicalScroll)) : (start * FEED_ROW_H);
    win.style.transform = `translateY(${translateY}px)`;

    // Pick single roving-tabindex anchor inside mounted window
    let tabAnchorId = null;
    for (let idx = start; idx < end; idx++) {
      const id = full.events[idx].id;
      if (id === focusedFeedEventId) { tabAnchorId = id; break; }
    }
    if (!tabAnchorId && selectedEventId) {
      for (let idx = start; idx < end; idx++) {
        if (full.events[idx].id === selectedEventId) { tabAnchorId = selectedEventId; break; }
      }
    }
    if (!tabAnchorId && end > start) tabAnchorId = full.events[start].id;

    const acctHits = matchingEventsForSelection(currentSnap);
    const parts = [];
    for (let idx = start; idx < end; idx++) {
      const ev = full.events[idx];
      const baseTone = TYPE_TONE[ev.type] || 'neutral';
      const tone = ev.payMode === 'credit' ? 'neutral' : baseTone;
      const sign = baseTone === 'in' ? '+' : baseTone === 'out' ? '-' : '';
      const isFuture = idx >= replayStep;
      const isSel = ev.id === selectedEventId || acctHits.has(ev.id);
      const isHover = hoveredFeedIds.has(ev.id);
      const isNew = lastAddedIds.has(ev.id);
      const ti = ev.id === tabAnchorId ? '0' : '-1';
      const tag = ev.payMode === 'credit'
        ? '<span class="ev-tag">เชื่อ/ค้าง</span>'
        : (isFuture ? '<span class="ev-future-tag">ยังไม่ถึง</span>' : '');
      parts.push(
        `<article class="ev-item${isSel ? ' selected' : ''}${isHover ? ' hover-hit' : ''}${isFuture ? ' future' : ''}${isNew ? ' is-new' : ''}" data-id="${esc(ev.id)}" role="listitem" tabindex="${ti}">`
        + `<div class="ev-top">`
        + `<div class="ev-title"><span class="ev-no">${ev.no}.</span>${esc(ev.note || ev.type)}</div>`
        + `<div class="ev-amt ${tone}">${sign}${fmt(ev.amountSatang)}</div>`
        + `</div>`
        + `<div class="ev-sub"><span>${esc(ev.cfNote)} ${tag}</span><span class="ev-edit-hint">คลิกแก้</span></div>`
        + `</article>`
      );
    }
    win.innerHTML = parts.join('');
    if (lastAddedIds.size) lastAddedIds = new Set();
    if (hadFeedFocus && focusedFeedEventId) {
      const escId = (typeof CSS !== 'undefined' && typeof CSS.escape === 'function')
        ? CSS.escape(focusedFeedEventId)
        : focusedFeedEventId.replace(/["\\]/g, '\\$&');
      const node = win.querySelector(`[data-id="${escId}"]`);
      if (node && typeof node.focus === 'function') node.focus({ preventScroll: true });
    }
  }

  function scrollFeedToBottom() {
    const feed = $('eventFeed');
    const viewH = feed.clientHeight || 600;
    const m = feedMetrics(events.length, viewH);
    feed.scrollTop = m.maxScroll;
    renderFeedWindow();
  }

  function scrollFeedToIndex(idx) {
    const feed = $('eventFeed');
    const total = events.length;
    if (!total) return;
    const clamped = Math.max(0, Math.min(total - 1, idx));
    const viewH = feed.clientHeight || 600;
    const m = feedMetrics(total, viewH);
    const targetNatural = clamped * FEED_ROW_H;
    const curLogical = m.scaled && m.maxScroll > 0 ? (feed.scrollTop / m.maxScroll) * m.maxNaturalScroll : feed.scrollTop;
    if (targetNatural < curLogical || targetNatural + FEED_ROW_H > curLogical + viewH) {
      const nextNatural = targetNatural < curLogical ? targetNatural : targetNatural + FEED_ROW_H - viewH;
      feed.scrollTop = m.scaled && m.maxNaturalScroll > 0 ? (nextNatural / m.maxNaturalScroll) * m.maxScroll : nextNatural;
    }
    focusedFeedEventId = events[clamped].id;
    renderFeedWindow();
    const target = feed.querySelector(`.ev-item[tabindex="0"]`);
    if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
  }

  function syncFeedHighlightClasses() {
    const acctHits = matchingEventsForSelection(currentSnap);
    document.querySelectorAll('#eventFeed .ev-item').forEach((el) => {
      const id = el.dataset.id;
      el.classList.toggle('hover-hit', hoveredFeedIds.has(id));
      el.classList.toggle('selected', id === selectedEventId || acctHits.has(id));
    });
  }

  function bindFeedEvents() {
    const feed = $('eventFeed');
    let lastHoverId = null;
    feed.addEventListener('scroll', () => {
      if (feedRafPending) return;
      feedRafPending = true;
      requestAnimationFrame(() => {
        feedRafPending = false;
        renderFeedWindow();
      });
    }, { passive: true });
    feed.addEventListener('mouseover', (e) => {
      const item = e.target.closest('.ev-item');
      const id = item ? item.dataset.id : null;
      if (id === lastHoverId) return;
      lastHoverId = id;
      highlightHover(id);
    });
    feed.addEventListener('mouseout', (e) => {
      if (!e.relatedTarget || !feed.contains(e.relatedTarget)) {
        lastHoverId = null;
        highlightHover(null);
      }
    });
    feed.addEventListener('click', (e) => {
      const item = e.target.closest('.ev-item');
      if (item && item.dataset.id) {
        closeMobileDrawer();
        openEditor(item.dataset.id);
      }
    });
    feed.addEventListener('focusin', (e) => {
      const item = e.target.closest('.ev-item');
      if (item && item.dataset.id) {
        focusedFeedEventId = item.dataset.id;
      }
    });
    feed.addEventListener('keydown', (e) => {
      if (isComposingEvent(e)) return;
      const item = e.target.closest('.ev-item');
      if (!item || !item.dataset.id) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openEditor(item.dataset.id);
        return;
      }
      const idx = events.findIndex((x) => x.id === item.dataset.id);
      if (idx < 0) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); scrollFeedToIndex(idx + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); scrollFeedToIndex(idx - 1); }
      else if (e.key === 'Home') { e.preventDefault(); scrollFeedToIndex(0); }
      else if (e.key === 'End') { e.preventDefault(); scrollFeedToIndex(events.length - 1); }
    });
  }

  function highlightHover(evId) {
    const hit = touchedAccountsForEvent(currentSnap, evId);
    document.querySelectorAll('[data-acct]').forEach((row) => {
      row.classList.toggle('hover-hit', Boolean(evId) && hit.has(row.dataset.acct));
    });
    if (evId && currentSnap) {
      const cache = getSnapCache(currentSnap);
      const evObj = cache.eventById.get(evId);
      const cfSet = new Set();
      if (evObj) {
        for (const l of evObj.lines) {
          if (l.code === '1100' && l.cfCat) cfSet.add(l.cfCat);
        }
      }
      document.querySelectorAll('[data-cfcat]').forEach((row) => {
        row.classList.toggle('hover-hit', cfSet.has(row.dataset.cfcat));
      });
    } else {
      document.querySelectorAll('[data-cfcat]').forEach((row) => {
        row.classList.remove('hover-hit');
      });
    }
  }

  function pulseNum(el, key, text) {
    lastSummary[key] = text;
    el.textContent = text;
  }

  /* ---- Header & Replay Bar ---- */
  function renderHeader(snap) {
    const inv = snap.invariants;
    const elig = X.checkWorkbookEligibility(snap);
    const alertEl = $('unbalancedAlert');
    if (inv.ok && elig.ok) {
      alertEl.classList.add('hidden');
      alertEl.textContent = '';
      $('btnExport').disabled = false;
    } else {
      alertEl.classList.remove('hidden');
      alertEl.textContent = !inv.safeIntOk
        ? 'ยอดเงินเกินขอบเขต'
        : (!inv.ok ? `ไม่ดุล ${fmt(inv.bsDiff)}` : 'เกินเพดาน Export ของ Excel');
      $('btnExport').disabled = true;
    }
    $('btnUndo').disabled = undoStack.length === 0;

    const cashEl = $('sumCash');
    cashEl.className = snap.balanceSheet.cash < 0 ? 'neg' : '';
    pulseNum(cashEl, 'cash', fmt(snap.balanceSheet.cash));

    const netEl = $('sumNet');
    netEl.className = snap.income.netIncome > 0 ? 'pos' : snap.income.netIncome < 0 ? 'neg' : '';
    pulseNum(netEl, 'net', fmt(snap.income.netIncome));

    pulseNum($('sumAssets'), 'assets', fmt(snap.balanceSheet.totalAssets));
    pulseNum($('sumLiab'), 'liab', fmt(snap.balanceSheet.totalLiabilities));
    pulseNum($('sumEquity'), 'equity', fmt(snap.balanceSheet.totalEquity));

    const wb = $('warningsBar');
    if (!snap.warnings.length) {
      wb.classList.add('hidden');
      wb.textContent = '';
    } else {
      wb.classList.remove('hidden');
      wb.textContent = 'แจ้งเตือน: ' + snap.warnings.join(' / ');
    }

    const isPast = replayStep < events.length;
    $('replayBar').classList.toggle('is-past', isPast);
    $('replaySlider').max = String(events.length);
    $('replaySlider').value = String(replayStep);
    const cnt = $('replayCount');
    cnt.textContent = `${replayStep}/${events.length}`;
    cnt.title = isPast ? 'คลิกเพื่อกลับรายการล่าสุด' : 'อยู่ที่รายการล่าสุดแล้ว';
    $('replayPrev').disabled = replayStep <= 0;
    $('replayNext').disabled = !isPast;
  }

  /* ---- Statement Table Renderer ---- */
  function pRow(label, val, cls, acct, note, hitSet) {
    const isHit = acct && hitSet && hitSet.has(acct);
    const isSel = acct && selectedAccountCode === acct;
    const classes = [cls || '', acct ? 'clickable' : '', (isHit || isSel) ? 'hit' : ''].filter(Boolean).join(' ');
    const attrs = [
      acct ? `data-acct="${acct}" tabindex="0"` : '',
      note ? `data-fx="${esc(note)}"` : '',
    ].filter(Boolean).join(' ');
    const vCls = val < 0 && !String(cls || '').includes('chk') ? ' neg' : '';
    return `<tr class="${classes}" ${attrs}><td>${esc(label)}</td><td class="num${vCls}">${fmt(val)}</td></tr>`;
  }

  function pSec(label) {
    return `<tr class="sec"><td colspan="2">${esc(label)}</td></tr>`;
  }

  function clearHoverHits() {
    hoveredFeedIds = new Set();
    document.querySelectorAll('.hover-hit').forEach((el) => el.classList.remove('hover-hit'));
  }

  function highlightAccountHover(code) {
    clearHoverHits();
    if (!code) return;
    hoveredFeedIds = matchingEventsForAccount(currentSnap, code);
    syncFeedHighlightClasses();
    document.querySelectorAll(`tr[data-acct="${code}"]`).forEach((row) => {
      row.classList.add('hover-hit');
    });
  }

  function highlightCfCatHover(cfCat) {
    clearHoverHits();
    if (!cfCat) return;
    hoveredFeedIds = matchingEventsForCfCat(currentSnap, cfCat);
    syncFeedHighlightClasses();
    document.querySelectorAll(`tr[data-cfcat="${cfCat}"]`).forEach((row) => {
      row.classList.add('hover-hit');
    });
  }

  function highlightEventHover(evId) {
    clearHoverHits();
    if (!evId) return;
    hoveredFeedIds = new Set([evId]);
    syncFeedHighlightClasses();
    const hit = touchedAccountsForEvent(currentSnap, evId);
    document.querySelectorAll('[data-acct]').forEach((row) => {
      if (hit.has(row.dataset.acct)) row.classList.add('hover-hit');
    });
  }

  function activateRow(rowEl) {
    clearHoverHits();
    if (rowEl.dataset.ev) {
      openEditor(rowEl.dataset.ev);
      return;
    }
    let restoreSelector = null;
    if (rowEl.dataset.cfcat) {
      const cat = rowEl.dataset.cfcat;
      selectedEventId = null;
      selectedAccountCode = null;
      selectedCfCat = selectedCfCat === cat ? null : cat;
      restoreSelector = `tr[data-cfcat="${cat}"]`;
    } else if (rowEl.dataset.acct) {
      const code = rowEl.dataset.acct;
      selectedEventId = null;
      selectedCfCat = null;
      selectedAccountCode = selectedAccountCode === code ? null : code;
      restoreSelector = `tr[data-acct="${code}"]`;
    }
    renderAll(true);
    if (restoreSelector && typeof document !== 'undefined' && typeof document.querySelector === 'function') {
      const refocus = document.querySelector(restoreSelector);
      if (refocus && typeof refocus.focus === 'function') refocus.focus({ preventScroll: true });
    }
  }

  function wireGridCells(container) {
    container.querySelectorAll('tr[data-acct], tr[data-cfcat], tr[data-ev]').forEach((rowEl) => {
      rowEl.addEventListener('mouseenter', () => {
        if (rowEl.dataset.ev) highlightEventHover(rowEl.dataset.ev);
        else if (rowEl.dataset.cfcat) highlightCfCatHover(rowEl.dataset.cfcat);
        else if (rowEl.dataset.acct) highlightAccountHover(rowEl.dataset.acct);
      });
      rowEl.addEventListener('mouseleave', clearHoverHits);
      rowEl.addEventListener('click', () => activateRow(rowEl));
      rowEl.addEventListener('keydown', (e) => {
        if (isComposingEvent(e)) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activateRow(rowEl);
        }
      });
    });
  }

  function showOpt(val, acct, hit) {
    return val !== 0 || (acct && (hit.has(acct) || selectedAccountCode === acct));
  }

  function bsBlock(snap, hit) {
    const b = snap.balanceSheet;
    const ok = b.bsDiff === 0;
    const hasAllow = showOpt(b.allowanceBadDebt, '1125', hit);
    const hasPrepaid = showOpt(b.prepaid, '1140', hit);
    const hasAccumDep = showOpt(b.accumDep, '1215', hit);
    const hasIntang = showOpt(b.intangibleGross, '1220', hit);
    const hasAccumAmort = showOpt(b.accumAmort, '1225', hit);
    const hasTaxPay = showOpt(b.taxPayable, '2130', hit);
    const hasUnearned = showOpt(b.unearned, '2140', hit);
    const showNonCurSub = hasAccumDep || hasIntang || hasAccumAmort;
    return `<div>
      <h3 class="stmt-heading">งบแสดงฐานะการเงิน<span>Balance Sheet</span></h3>
      <table class="paper">
        ${pSec('สินทรัพย์')}
        ${pRow('เงินสดและธนาคาร', b.cash, 'indent', '1100', 'เงินสดและธนาคาร', hit)}
        ${pRow('ลูกหนี้การค้า', b.arGross, 'indent', '1120', 'ลูกหนี้การค้า', hit)}
        ${hasAllow ? pRow('หัก: ค่าเผื่อหนี้สงสัยจะสูญ', -b.allowanceBadDebt, 'indent', '1125', 'ค่าเผื่อหนี้สงสัยจะสูญ', hit) : ''}
        ${pRow('สินค้าคงเหลือ', b.inventory, 'indent', '1130', 'สินค้าคงเหลือ', hit)}
        ${hasPrepaid ? pRow('ค่าใช้จ่ายจ่ายล่วงหน้า', b.prepaid, 'indent', '1140', 'ค่าใช้จ่ายจ่ายล่วงหน้า', hit) : ''}
        ${pRow('รวมสินทรัพย์หมุนเวียน', b.currentAssets, 'sub')}
        ${pRow('อุปกรณ์และเครื่องมือ', b.equipmentGross, 'indent', '1210', 'อุปกรณ์และเครื่องมือ', hit)}
        ${hasAccumDep ? pRow('หัก: ค่าเสื่อมราคาสะสม', -b.accumDep, 'indent', '1215', 'ค่าเสื่อมราคาสะสม', hit) : ''}
        ${hasIntang ? pRow('สินทรัพย์ไม่มีตัวตน', b.intangibleGross, 'indent', '1220', 'สินทรัพย์ไม่มีตัวตน', hit) : ''}
        ${hasAccumAmort ? pRow('หัก: ค่าตัดจำหน่ายสะสม', -b.accumAmort, 'indent', '1225', 'ค่าตัดจำหน่ายสะสม', hit) : ''}
        ${showNonCurSub ? pRow('รวมสินทรัพย์ไม่หมุนเวียนสุทธิ', b.nonCurrentAssets, 'sub') : ''}
        ${pRow('รวมสินทรัพย์', b.totalAssets, 'tot')}
        ${pSec('หนี้สินและส่วนของเจ้าของ')}
        ${pRow('เจ้าหนี้การค้า', b.ap, 'indent', '2110', 'เจ้าหนี้การค้า', hit)}
        ${pRow('ค่าใช้จ่ายค้างจ่าย', b.accrued, 'indent', '2120', 'ค่าใช้จ่ายค้างจ่าย', hit)}
        ${hasTaxPay ? pRow('ภาษีเงินได้ค้างจ่าย', b.taxPayable, 'indent', '2130', 'ภาษีเงินได้ค้างจ่าย', hit) : ''}
        ${hasUnearned ? pRow('รายได้รับล่วงหน้า', b.unearned, 'indent', '2140', 'รายได้รับล่วงหน้า', hit) : ''}
        ${pRow('เงินกู้ยืมระยะยาว', b.loan, 'indent', '2210', 'เงินกู้ยืมระยะยาว', hit)}
        ${pRow('รวมหนี้สิน', b.totalLiabilities, 'sub')}
        ${pRow('ทุนเจ้าของ', b.capital, 'indent', '3100', 'ทุนเจ้าของ', hit)}
        ${pRow('กำไรสะสม', b.retainedEarnings, 'indent', 'RE', 'กำไรสะสม (สุทธิหลังหักถอนใช้)', hit)}
        ${pRow('รวมหนี้สินและทุน', b.totalLiabEquity, 'tot')}
        ${pRow(ok ? 'ดุล (ผลต่าง 0.00)' : 'ไม่ดุล', b.bsDiff, ok ? 'chk-ok' : 'chk-err')}
      </table>
    </div>`;
  }

  function isBlock(snap, hit) {
    const i = snap.income;
    const optOpex = [
      ['ค่าอินเทอร์เน็ต/ซอฟต์แวร์', i.software, '5240'],
      ['ค่าโฆษณา/การตลาด', i.marketing, '5250'],
      ['ค่าขนส่ง/เดินทาง', i.transport, '5260'],
      ['ค่าใช้จ่ายดำเนินงานอื่น', i.otherOpex, '5270'],
      ['ค่าเสื่อมราคา', i.depreciation, '5280'],
      ['ค่าตัดจำหน่าย', i.amortization, '5285'],
      ['หนี้สงสัยจะสูญ', i.badDebt, '5290'],
    ].filter(([, val, code]) => showOpt(val, code, hit))
      .map(([lbl, val, code]) => pRow(lbl, -val, 'indent', code, lbl, hit))
      .join('');
    const hasOtherInc = showOpt(i.otherIncome, '4200', hit);
    const hasTax = showOpt(i.incomeTax, '5410', hit);
    const showEbt = hasOtherInc || hasTax;
    return `<div>
      <h3 class="stmt-heading">งบกำไรขาดทุน<span>Income Statement</span></h3>
      <table class="paper">
        ${pRow('รายได้จากการขาย', i.revenue, '', '4100', 'รายได้จากการขาย', hit)}
        ${pRow('ต้นทุนขาย', -i.cogs, 'indent', '5100', 'ต้นทุนขาย', hit)}
        ${pRow('กำไรขั้นต้น', i.grossProfit, 'sub')}
        ${pSec('ค่าใช้จ่ายดำเนินงาน')}
        ${pRow('ค่าเช่าและสถานที่', -i.rent, 'indent', '5210', 'ค่าเช่าและสถานที่', hit)}
        ${pRow('ค่าจ้าง/เงินเดือน', -i.salaries, 'indent', '5220', 'ค่าจ้าง/เงินเดือน', hit)}
        ${pRow('ค่าน้ำและค่าไฟ', -i.utilities, 'indent', '5230', 'ค่าน้ำและค่าไฟ', hit)}
        ${optOpex}
        ${pRow('กำไรจากการดำเนินงาน', i.operatingProfit, 'sub')}
        ${hasOtherInc ? pRow('รายได้อื่น', i.otherIncome, 'indent', '4200', 'รายได้อื่น', hit) : ''}
        ${pRow('ดอกเบี้ยจ่าย', -i.interest, 'indent', '5310', 'ดอกเบี้ยจ่าย', hit)}
        ${showEbt ? pRow('กำไรก่อนภาษี (EBT)', i.ebt, 'sub') : ''}
        ${hasTax ? pRow('ภาษีเงินได้', -i.incomeTax, 'indent', '5410', 'ภาษีเงินได้', hit) : ''}
        ${pRow('กำไรสุทธิ', i.netIncome, 'tot', 'IS_NET', 'กำไรสุทธิ', hit)}
      </table>
      ${(snap.balanceSheet.inventory > 0 && i.revenue > 0 && i.cogs === 0)
        ? '<div class="stmt-note">ยังไม่ได้ระบุต้นทุนสินค้าที่ขาย (กำไรนี้ยังไม่หักต้นทุนของที่ซื้อเข้าสต็อก)</div>'
        : ''}
    </div>`;
  }

  function cfRow(label, val, catKey, tip, selectedEvCfCats) {
    const isSel = selectedCfCat === catKey || (selectedEvCfCats && selectedEvCfCats.has(catKey));
    const classes = ['indent', 'clickable', isSel ? 'hit' : ''].filter(Boolean).join(' ');
    const vCls = val < 0 ? ' neg' : '';
    return `<tr class="${classes}" data-cfcat="${catKey}" tabindex="0" data-fx="${esc(tip)}"><td>${esc(label)}</td><td class="num${vCls}">${fmt(val)}</td></tr>`;
  }

  function cfBlock(snap, hit) {
    const c = snap.cashFlow;
    const k = c.cats;
    const diff = c.netChange - snap.balanceSheet.cash;
    const selectedEvCfCats = new Set();
    if (selectedEventId && snap) {
      const evObj = getSnapCache(snap).eventById.get(selectedEventId);
      if (evObj) {
        for (const l of evObj.lines) {
          if (l.code === '1100' && l.cfCat) selectedEvCfCats.add(l.cfCat);
        }
      }
    }
    const renderCfLines = (items) => items
      .filter(([, val]) => val !== 0)
      .map(([lbl, val, catKey, tip]) => cfRow(lbl, val, catKey, tip, selectedEvCfCats))
      .join('');
    const opLines = renderCfLines([
      ['รับจากลูกค้า/มัดจำ', k.op_customers, 'op_customers', 'ขายสด รับลูกหนี้ และเงินมัดจำ'],
      ['รับรายได้อื่น', k.op_other_in, 'op_other_in', 'เงินสดรับจากรายได้อื่น'],
      ['จ่ายซื้อสินค้า/เจ้าหนี้', k.op_suppliers, 'op_suppliers', 'ซื้อสต็อกเงินสดและจ่ายเจ้าหนี้การค้า'],
      ['จ่ายค่าใช้จ่าย / ล่วงหน้า', k.op_expenses, 'op_expenses', 'จ่ายค่าใช้จ่ายดำเนินงาน ค้างจ่าย และจ่ายล่วงหน้า'],
      ['จ่ายดอกเบี้ย', k.op_interest, 'op_interest', 'เงินสดจ่ายดอกเบี้ย'],
      ['จ่ายภาษีเงินได้', k.op_tax, 'op_tax', 'เงินสดจ่ายภาษีเงินได้/ภาษีค้างจ่าย'],
    ]);
    const invLines = renderCfLines([
      ['จ่ายซื้ออุปกรณ์', k.inv_equipment, 'inv_equipment', 'เงินสดซื้ออุปกรณ์ร้าน'],
      ['จ่ายซื้อสินทรัพย์ไม่มีตัวตน', k.inv_intangible, 'inv_intangible', 'เงินสดซื้อลิขสิทธิ์ สิทธิบัตร ซอฟต์แวร์'],
    ]);
    const finLines = renderCfLines([
      ['รับจากเจ้าของลงทุน', k.fin_invest, 'fin_invest', 'เจ้าของใส่เงินเพิ่ม'],
      ['รับจากเงินกู้ยืม', k.fin_loan_in, 'fin_loan_in', 'รับเงินกู้ธนาคาร'],
      ['จ่ายคืนเงินต้นกู้', k.fin_loan_out, 'fin_loan_out', 'ชำระคืนเงินต้นกู้'],
      ['เจ้าของถอนใช้ส่วนตัว', k.fin_drawings, 'fin_drawings', 'เงินสดถอนใช้ส่วนตัว'],
    ]);
    return `<div>
      <h3 class="stmt-heading">งบกระแสเงินสด<span>Cash Flow</span></h3>
      <table class="paper">
        ${opLines ? pSec('ดำเนินงาน (Operating)') + opLines + pRow('สุทธิดำเนินงาน', c.operating, 'sub') : pRow('ดำเนินงาน (Operating)', c.operating, '', '1100', 'เงินสดดำเนินงาน', hit)}
        ${invLines ? pSec('ลงทุน (Investing)') + invLines + pRow('สุทธิลงทุน', c.investing, 'sub') : pRow('ลงทุน (Investing)', c.investing, '', '1100', 'เงินสดลงทุน', hit)}
        ${finLines ? pSec('จัดหาเงิน (Financing)') + finLines + pRow('สุทธิจัดหาเงิน', c.financing, 'sub') : pRow('จัดหาเงิน (Financing)', c.financing, '', '1100', 'เงินสดจัดหาเงิน', hit)}
        ${pRow('เงินสดเปลี่ยนสุทธิ', c.netChange, 'sub')}
        ${pRow('เงินสดต้นงวด', 0, 'indent')}
        ${pRow('เงินสดปลายงวด', c.endingCash, 'tot', '1100', 'เงินสดปลายงวด', hit)}
        ${pRow(diff === 0 ? 'ตรงกับงบฐานะฯ' : 'ไม่ตรงงบฐานะฯ', diff, diff === 0 ? 'chk-ok' : 'chk-err')}
      </table>
    </div>`;
  }

  function buildAll3Sheet(snap) {
    const hit = touchedAccountsForEvent(snap, selectedEventId);
    return `<div class="paper-grid">${bsBlock(snap, hit)}${isBlock(snap, hit)}${cfBlock(snap, hit)}</div>`;
  }

  function buildSingleSheet(snap, kind) {
    const hit = touchedAccountsForEvent(snap, selectedEventId);
    if (kind === 'bs') return `<div class="paper-single">${bsBlock(snap, hit)}</div>`;
    if (kind === 'is') return `<div class="paper-single">${isBlock(snap, hit)}</div>`;
    if (kind === 'cf') return `<div class="paper-single">${cfBlock(snap, hit)}</div>`;
    const eq = snap.equity;
    return `<div class="paper-single">
      <h3 class="stmt-heading">งบแสดงการเปลี่ยนแปลงส่วนของเจ้าของ<span>Changes in Equity</span></h3>
      <table class="paper">
        ${pRow('ทุนต้นงวด', eq.opening, '')}
        ${pRow('เจ้าของลงทุนเพิ่ม', eq.capital, 'indent', '3100', 'ทุนเจ้าของ', hit)}
        ${pRow('กำไรสุทธิ', eq.netIncome, 'indent', 'IS_NET', 'กำไรสุทธิ', hit)}
        ${pRow('เงินถอนใช้ส่วนตัว', -eq.drawings, 'indent', '3200', 'เงินถอนใช้ส่วนตัว', hit)}
        ${pRow('ส่วนของเจ้าของปลายงวด', eq.ending, 'tot')}
      </table>
    </div>`;
  }

  /* ---- Paginated + Always-Searchable Journal ---- */
  function filterJournalRows(allRows, q) {
    const raw = String(q || '').trim().toLowerCase();
    if (!raw) return allRows;
    if (/^#\d+$/.test(raw)) {
      const targetNo = raw.slice(1);
      return allRows.filter((r) => String(r.no) === targetNo);
    }
    return allRows.filter((r) => (
      String(r.no) === raw
      || r.code.includes(raw)
      || r.name.toLowerCase().includes(raw)
      || (r.note || '').toLowerCase().includes(raw)
      || r.date.includes(raw)
    ));
  }

  function renderJournalBodyHtml(rows, snap) {
    if (!rows.length) {
      return `<tr><td colspan="6" style="padding:18px 6px;color:var(--muted)">ไม่พบรายการ</td></tr>`
        + `<tr class="tot"><td colspan="4">รวมทั้งสมุดรายวัน</td><td class="num">${fmt(snap.invariants.tbDr)}</td><td class="num">${fmt(snap.invariants.tbCr)}</td></tr>`;
    }
    const body = rows.map((r) => `<tr class="clickable" data-ev="${esc(r.eventId)}" tabindex="0">
      <td class="ctr nw" style="color:var(--muted)">${r.no}</td>
      <td class="nw" style="color:var(--muted)">${esc(r.date)}</td>
      <td>${esc(r.note || r.type)}</td>
      <td class="nw"><span class="mono">${r.code}</span> ${esc(r.name)}</td>
      <td class="num">${r.dr ? fmt(r.dr) : ''}</td>
      <td class="num">${r.cr ? fmt(r.cr) : ''}</td>
    </tr>`).join('');
    return body + `<tr class="tot"><td colspan="4">รวมทั้งสมุดรายวัน</td><td class="num">${fmt(snap.invariants.tbDr)}</td><td class="num">${fmt(snap.invariants.tbCr)}</td></tr>`;
  }

  function buildJournalSheet(snap) {
    const filtered = filterJournalRows(snap.journal, journalQuery);
    const totalPages = Math.max(1, Math.ceil(filtered.length / JOURNAL_PAGE_SIZE));
    if (journalPage > totalPages) journalPage = totalPages;
    if (journalPage < 1) journalPage = 1;
    const start = (journalPage - 1) * JOURNAL_PAGE_SIZE;
    const slice = filtered.slice(start, start + JOURNAL_PAGE_SIZE);
    const showFrom = filtered.length ? start + 1 : 0;
    const showTo = start + slice.length;
    const showPager = totalPages > 1;

    const barHtml = `<div class="journal-bar">
      <input id="jSearch" class="j-search" type="search" value="${esc(journalQuery)}" placeholder="ค้นหา #1 / รายการ / รหัสบัญชี" aria-label="ค้นหาสมุดรายวัน" />
      <div class="j-pager"${showPager ? '' : ' hidden'}>
        <span id="jInfo" class="j-info">แสดง ${showFrom.toLocaleString()}–${showTo.toLocaleString()} จาก ${filtered.length.toLocaleString()} แถว</span>
        <button id="jPrev" class="r-btn" type="button" ${journalPage <= 1 ? 'disabled' : ''}>◀</button>
        <span id="jPageLbl" class="j-info">หน้า ${journalPage}/${totalPages}</span>
        <button id="jNext" class="r-btn" type="button" ${journalPage >= totalPages ? 'disabled' : ''}>▶</button>
        <button id="jLast" class="r-btn" type="button" ${journalPage >= totalPages ? 'disabled' : ''}>ล่าสุด</button>
      </div>
    </div>`;

    return `<div class="paper-wide">
      <h3 class="stmt-heading">สมุดรายวันทั่วไป · บันทึกเดบิต/เครดิตทุกรายการ<span>Journal</span></h3>
      ${barHtml}
      <table class="paper">
        <thead><tr><th class="ctr">#</th><th>วันที่</th><th>รายการ</th><th>บัญชี</th><th class="num">Dr.</th><th class="num">Cr.</th></tr></thead>
        <tbody id="jTbody">${renderJournalBodyHtml(slice, snap)}</tbody>
      </table>
    </div>`;
  }

  function updateJournalInPlace(snap) {
    const filtered = filterJournalRows(snap.journal, journalQuery);
    const totalPages = Math.max(1, Math.ceil(filtered.length / JOURNAL_PAGE_SIZE));
    if (journalPage > totalPages) journalPage = totalPages;
    if (journalPage < 1) journalPage = 1;
    const start = (journalPage - 1) * JOURNAL_PAGE_SIZE;
    const slice = filtered.slice(start, start + JOURNAL_PAGE_SIZE);
    const tbody = $('jTbody');
    if (tbody) {
      tbody.innerHTML = renderJournalBodyHtml(slice, snap);
      wireGridCells(tbody);
    }
    const pager = document.querySelector('.j-pager');
    if (pager) pager.hidden = totalPages <= 1;
    const info = $('jInfo');
    if (info) info.textContent = `แสดง ${(filtered.length ? start + 1 : 0).toLocaleString()}–${(start + slice.length).toLocaleString()} จาก ${filtered.length.toLocaleString()} แถว`;
    const lbl = $('jPageLbl');
    if (lbl) lbl.textContent = `หน้า ${journalPage}/${totalPages}`;
    const prev = $('jPrev');
    if (prev) prev.disabled = journalPage <= 1;
    const next = $('jNext');
    if (next) next.disabled = journalPage >= totalPages;
    const last = $('jLast');
    if (last) last.disabled = journalPage >= totalPages;
  }

  function wireJournalControls(snap) {
    const search = $('jSearch');
    if (search) {
      search.addEventListener('input', (e) => {
        journalQuery = e.target.value;
        journalPage = 1;
        updateJournalInPlace(currentSnap || snap);
      });
    }
    const prev = $('jPrev');
    if (prev) prev.addEventListener('click', () => { journalPage -= 1; updateJournalInPlace(currentSnap || snap); });
    const next = $('jNext');
    if (next) next.addEventListener('click', () => { journalPage += 1; updateJournalInPlace(currentSnap || snap); });
    const last = $('jLast');
    if (last) last.addEventListener('click', () => {
      const f = filterJournalRows((currentSnap || snap).journal, journalQuery);
      journalPage = Math.max(1, Math.ceil(f.length / JOURNAL_PAGE_SIZE));
      updateJournalInPlace(currentSnap || snap);
    });
  }

  function buildTbSheet(snap) {
    const ok = snap.invariants.tbDiff === 0;
    const hit = touchedAccountsForEvent(snap, selectedEventId);
    const shown = snap.trialBalance.filter((a) => CORE_SET.has(a.code) || a.dr > 0 || a.cr > 0 || hit.has(a.code) || selectedAccountCode === a.code);
    const rows = shown.map((a) => {
      const isHit = hit.has(a.code) || selectedAccountCode === a.code;
      return `<tr class="clickable${isHit ? ' hit' : ''}" data-acct="${a.code}" tabindex="0">
        <td class="mono" style="width:68px">${a.code}</td>
        <td>${esc(a.name)}</td>
        <td class="num">${a.dr ? fmt(a.dr) : ''}</td>
        <td class="num">${a.cr ? fmt(a.cr) : ''}</td>
        <td class="num">${a.balance ? fmt(a.balance) : ''}</td>
      </tr>`;
    }).join('');
    return `<div class="paper-wide" style="max-width:780px">
      <h3 class="stmt-heading">งบทดลอง · เช็กยอดซ้ายขวาเท่ากัน<span>Trial Balance</span></h3>
      <table class="paper">
        <thead><tr><th>รหัส</th><th>บัญชี</th><th class="num">รวม Dr.</th><th class="num">รวม Cr.</th><th class="num">คงเหลือ</th></tr></thead>
        <tbody>${rows}
          <tr class="${ok ? 'chk-ok' : 'chk-err'}"><td colspan="2">${ok ? 'ดุล (ผลต่าง 0.00)' : 'ไม่ดุล ส่วนต่าง ' + fmt(snap.invariants.tbDiff)}</td><td class="num">${fmt(snap.invariants.tbDr)}</td><td class="num">${fmt(snap.invariants.tbCr)}</td><td class="num">${fmt(snap.invariants.tbDiff)}</td></tr>
        </tbody>
      </table>
    </div>`;
  }

  function buildFlowBridgeHtml(inc) {
    const netCls = inc.netIncome < 0 ? ' class="neg"' : '';
    const extraInc = inc.otherIncome !== 0 ? `<span>+ รายได้อื่น ${fmt(inc.otherIncome)}</span>` : '';
    const extraTax = inc.incomeTax !== 0 ? `<span>− ภาษี ${fmt(inc.incomeTax)}</span>` : '';
    return `<span>งบกำไรขาดทุน:</span>`
      + `<span>รายได้ ${fmt(inc.revenue)}</span>`
      + extraInc
      + `<span>− ต้นทุน ${fmt(inc.cogs)}</span>`
      + `<span>− คชจ./ดอกเบี้ย ${fmt(inc.opex + inc.interest)}</span>`
      + extraTax
      + `<span>= กำไรสุทธิ <strong${netCls}>${fmt(inc.netIncome)}</strong></span>`;
  }

  function getFlowData(snap) {
    const last = snap.events[snap.events.length - 1];
    const lastBaseTone = last ? (TYPE_TONE[last.type] || 'neutral') : 'neutral';
    const lastTone = last && last.payMode === 'credit' ? 'neutral' : lastBaseTone;
    const lastSign = lastBaseTone === 'in' ? '+' : lastBaseTone === 'out' ? '-' : '';
    const capHtml = !last
      ? `<div class="flow-cap-title">เริ่มต้น 0.00 บาท</div><div class="flow-cap-sub">เลื่อนแถบด้านล่างขวาเพื่อดูผลกระทบของแต่ละรายการ</div>`
      : `<div class="flow-cap-title"><span>${last.no}. ${esc(last.note || last.type)}</span><span class="flow-cap-amt ${lastTone}">${lastSign}${fmt(last.amountSatang)}</span></div>`
        + `<div class="flow-cap-sub">${esc(last.summary)}</div>`
        + `<div class="flow-cap-dr">${last.lines.map((l) => `${l.dr ? 'Dr.' : 'Cr.'} ${l.code} ${esc(l.name)} ${fmt(l.dr || l.cr)}`).join('  |  ')}</div>`;
    const touched = new Set(last ? last.lines.map((l) => l.code) : []);
    const hasAny = (codes) => codes.some((k) => touched.has(k));
    const b = snap.balanceSheet;
    const inc = snap.income;
    const accCol = '#047857';
    const boxes = [
      { code: '1100', label: 'เงินสด/ธนาคาร', val: b.cash, col: 0, row: 0, tone: accCol },
      { code: '1120', label: b.allowanceBadDebt !== 0 ? 'ลูกหนี้สุทธิ' : 'ลูกหนี้', val: b.arNet, col: 0, row: 1, tone: '#1D4ED8',
        hi: hasAny(['1120', '1125']) },
      { code: '1130', label: b.prepaid !== 0 ? 'สต็อก/ล่วงหน้า' : 'สต็อก', val: b.inventory + b.prepaid, col: 0, row: 2, tone: '#2563EB',
        hi: hasAny(['1130', '1140']) },
      { code: '1210', label: (b.intangibleGross !== 0 || b.accumDep !== 0 || b.accumAmort !== 0) ? 'อุปกรณ์/ไม่มีตัวตนสุทธิ' : 'อุปกรณ์', val: b.nonCurrentAssets, col: 0, row: 3, tone: '#4B5563',
        hi: hasAny(['1210', '1215', '1220', '1225']) },
      { code: '2110', label: 'เจ้าหนี้', val: b.ap, col: 1, row: 0, tone: '#B45309' },
      { code: '2120', label: (b.taxPayable !== 0 || b.unearned !== 0) ? 'ค้างจ่าย/รับล่วงหน้า' : 'ค้างจ่าย', val: b.accrued + b.taxPayable + b.unearned, col: 1, row: 1, tone: '#B45309',
        hi: hasAny(['2120', '2130', '2140']) },
      { code: '2210', label: 'เงินกู้', val: b.loan, col: 1, row: 2, tone: '#92400E' },
      { code: '3100', label: 'ทุน/กำไรสะสม', val: b.totalEquity, col: 1, row: 3, tone: '#374151',
        hi: hasAny(['3100', ...RE_CODES]) },
    ];
    const maxAbs = Math.max(10000, ...boxes.map((x) => Math.abs(x.val)));
    return { capHtml, touched, b, inc, boxes, maxAbs };
  }

  function buildFlowHtml(snap) {
    const { capHtml, touched, b, inc, boxes, maxAbs } = getFlowData(snap);
    const cardBg = '#FFFFFF';
    const hitBg = '#F4F4F5';
    const borderCol = '#E0E0E0';
    const accCol = '#047857';
    const textCol = '#111111';
    const trackCol = '#EFEFEF';
    const errCol = '#B91C1C';
    const eqCol = b.bsDiff === 0 ? accCol : errCol;
    return `<div class="flow-wrap" id="flowRoot">
      <div class="flow-tab-hint">Flow · รายการนี้ทำให้ยอดไหนเปลี่ยน</div>
      <div class="flow-caption" id="flowCap">${capHtml}</div>
      <div class="flow-svg-wrap"><svg viewBox="0 0 800 365" xmlns="http://www.w3.org/2000/svg">
        <text id="flowTotA" x="180" y="30" text-anchor="middle" font-size="16" font-weight="700" fill="${textCol}">สินทรัพย์ ${fmt(b.totalAssets)}</text>
        <text id="flowTotLE" x="620" y="30" text-anchor="middle" font-size="16" font-weight="700" fill="${textCol}">หนี้สิน+ทุน ${fmt(b.totalLiabEquity)}</text>
        <text id="flowEqSym" class="flow-eq-sym" x="400" y="190" text-anchor="middle" dominant-baseline="central" font-size="72" font-weight="600" fill="${eqCol}">${b.bsDiff === 0 ? '=' : '≠'}</text>
        ${boxes.map((x) => {
          const gx = x.col === 0 ? 35 : 475;
          const gy = 50 + x.row * 74;
          const on = x.hi || touched.has(x.code);
          const w = Math.max(0, Math.min(262, (Math.abs(x.val) / maxAbs) * 262));
          return `<g data-flow-code="${x.code}">
            <rect class="flow-box-rect" x="${gx}" y="${gy}" width="290" height="58" rx="12" fill="${on ? hitBg : cardBg}" stroke="${on ? textCol : borderCol}" stroke-width="${on ? 1.75 : 1}"/>
            <text class="flow-lbl" x="${gx + 14}" y="${gy + 24}" font-size="15" font-weight="600" fill="${textCol}">${esc(x.label)}</text>
            <text class="flow-val" x="${gx + 276}" y="${gy + 24}" text-anchor="end" font-size="15" font-weight="700" fill="${x.val < 0 ? errCol : textCol}">${fmt(x.val)}</text>
            <rect x="${gx + 14}" y="${gy + 37}" width="262" height="10" rx="5" fill="${trackCol}"/>
            <rect class="flow-bar-fill" x="${gx + 14}" y="${gy + 37}" width="${w.toFixed(1)}" style="width:${w.toFixed(1)}px" height="10" rx="5" fill="${x.val < 0 ? errCol : x.tone}"/>
          </g>`;
        }).join('')}
      </svg></div>
      <div class="flow-pnl-bridge" id="flowBridge">${buildFlowBridgeHtml(inc)}</div>
    </div>`;
  }

  function patchFlowInPlace(snap) {
    const { capHtml, touched, b, inc, boxes, maxAbs } = getFlowData(snap);
    const accCol = '#047857';
    const textCol = '#111111';
    const errCol = '#B91C1C';
    const hitBg = '#F4F4F5';
    const cap = $('flowCap');
    if (cap) cap.innerHTML = capHtml;
    const totA = $('flowTotA');
    if (totA) totA.textContent = `สินทรัพย์ ${fmt(b.totalAssets)}`;
    const totLE = $('flowTotLE');
    if (totLE) totLE.textContent = `หนี้สิน+ทุน ${fmt(b.totalLiabEquity)}`;
    const eqCol = b.bsDiff === 0 ? accCol : errCol;
    const eqSym = $('flowEqSym');
    if (eqSym) { eqSym.setAttribute('fill', eqCol); eqSym.textContent = b.bsDiff === 0 ? '=' : '≠'; }
    boxes.forEach((x) => {
      const g = document.querySelector(`g[data-flow-code="${x.code}"]`);
      if (!g) return;
      const on = x.hi || touched.has(x.code);
      const w = Math.max(0, Math.min(262, (Math.abs(x.val) / maxAbs) * 262));
      const box = g.querySelector('.flow-box-rect');
      if (box) {
        box.setAttribute('fill', on ? hitBg : '#FFFFFF');
        box.setAttribute('stroke', on ? textCol : '#E0E0E0');
        box.setAttribute('stroke-width', on ? '1.75' : '1');
      }
      const lbl = g.querySelector('.flow-lbl');
      if (lbl) lbl.textContent = x.label;
      const val = g.querySelector('.flow-val');
      if (val) {
        val.textContent = fmt(x.val);
        val.setAttribute('fill', x.val < 0 ? errCol : textCol);
      }
      const bar = g.querySelector('.flow-bar-fill');
      if (bar) {
        bar.setAttribute('width', w.toFixed(1));
        bar.style.width = w.toFixed(1) + 'px';
        bar.setAttribute('fill', x.val < 0 ? errCol : x.tone);
      }
    });
    const bridge = $('flowBridge');
    if (bridge) bridge.innerHTML = buildFlowBridgeHtml(inc);
  }

  function formatThaiShortDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return String(iso || '');
    const yBe = Number(m[1]) + 543;
    const mo = Number(m[2]);
    const d = Number(m[3]);
    return `${d} ${THAI_MONTHS_SHORT[mo - 1] || m[2]} ${yBe}`;
  }

  function stmtMetaHtml(snap) {
    const p = snap && snap.period;
    const periodStr = p && p.start && p.end
      ? (activeView === 'bs'
        ? `ณ วันที่ ${formatThaiShortDate(p.end)}`
        : (p.start === p.end
          ? `วันที่ ${formatThaiShortDate(p.start)}`
          : `ช่วงวันที่ ${formatThaiShortDate(p.start)} ถึง ${formatThaiShortDate(p.end)}`))
      : '';
    if (!businessName && !periodStr && !isSampleMode) return '';
    const left = businessName ? `<strong>${esc(businessName)}</strong>` : (isSampleMode ? '<strong>ร้านตัวอย่าง</strong>' : '');
    return `<div class="stmt-meta">${left}${periodStr ? `<span>${esc(periodStr)}</span>` : ''}</div>`;
  }

  function renderSheet(snap) {
    const vp = $('sheetViewport');
    const isTabSwitch = activeView !== lastRenderedView;
    if (activeView === 'flow' && !isTabSwitch && $('flowRoot')) {
      patchFlowInPlace(snap);
      return;
    }
    const meta = activeView === 'flow' ? '' : stmtMetaHtml(snap);
    if (activeView === 'all3') vp.innerHTML = meta + buildAll3Sheet(snap);
    else if (activeView === 'bs' || activeView === 'is' || activeView === 'cf' || activeView === 'equity') {
      vp.innerHTML = meta + buildSingleSheet(snap, activeView);
    } else if (activeView === 'journal') {
      vp.innerHTML = meta + buildJournalSheet(snap);
      wireJournalControls(snap);
    } else if (activeView === 'tb') vp.innerHTML = meta + buildTbSheet(snap);
    else vp.innerHTML = buildFlowHtml(snap);
    if (isTabSwitch && vp.firstElementChild) {
      vp.firstElementChild.classList.add('sheet-enter');
    }
    lastRenderedView = activeView;
    wireGridCells(vp);
  }

  function openMobileDrawer() {
    const dr = $('railDrawer');
    const bd = $('mobileDrawerBackdrop');
    const btn = $('btnMobileDrawer');
    if (dr) dr.classList.add('open');
    if (bd) bd.classList.remove('hidden');
    if (btn) btn.setAttribute('aria-expanded', 'true');
  }

  function closeMobileDrawer() {
    const dr = $('railDrawer');
    const bd = $('mobileDrawerBackdrop');
    const btn = $('btnMobileDrawer');
    if (dr) dr.classList.remove('open');
    if (bd) bd.classList.add('hidden');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function renderAll(skipSave, saveOpts) {
    currentSnap = getCurrentSnap();
    renderSampleBanner();
    renderHeader(currentSnap);
    renderFeedWindow();
    renderSheet(currentSnap);
    const mc = $('btnMobileCount');
    if (mc) mc.textContent = `${events.length.toLocaleString()} รายการ`;
    if (!skipSave) saveState(saveOpts);
  }

  /* ---- Draggable Column Splitter ---- */
  function initSplitter() {
    const splitter = $('colSplitter');
    const ws = $('workspace');
    let dragging = false;

    splitter.addEventListener('pointerdown', (e) => {
      dragging = true;
      ws.classList.add('resizing');
      splitter.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    splitter.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      applyLeftWidth(e.clientX);
    });
    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      ws.classList.remove('resizing');
      try { splitter.releasePointerCapture(e.pointerId); } catch (_) {}
      persistLayout();
    };
    splitter.addEventListener('pointerup', endDrag);
    splitter.addEventListener('pointercancel', endDrag);
    splitter.addEventListener('dblclick', () => {
      applyLeftWidth(DEFAULT_LEFT_W);
      persistLayout();
    });
    splitter.addEventListener('keydown', (e) => {
      if (isComposingEvent(e)) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); applyLeftWidth(leftWidth - 20); persistLayout(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); applyLeftWidth(leftWidth + 20); persistLayout(); }
      else if (e.key === 'Home') { e.preventDefault(); applyLeftWidth(DEFAULT_LEFT_W); persistLayout(); }
    });
    window.addEventListener('resize', () => {
      applyLeftWidth(leftWidth);
      renderFeedWindow();
    });
  }

  /* ---- Composer & Batch Review ---- */
  function showFeedback(text, isInfo, choices, prefill) {
    const fb = $('quickFeedback');
    fb.className = 'rail-feedback' + (isInfo ? ' info' : '');
    if (!choices || !choices.length) {
      activeChoicesSourceText = null;
      if (isInfo) {
        fb.textContent = text;
        return;
      }
      fb.innerHTML = `<div>${esc(text)}</div><div class="choice-list"><button type="button" class="choice-btn open-manual-btn">กรอกแบบละเอียด</button></div>`;
      const manualBtn = fb.querySelector('.open-manual-btn');
      if (manualBtn) {
        manualBtn.addEventListener('click', () => {
          fb.classList.add('hidden');
          openEditor(null, prefill);
        });
      }
      return;
    }
    activeChoicesSourceText = $('composerInput').value;
    fb.innerHTML = `<div>${esc(text)}</div><div class="choice-list">`
      + choices.map((c, i) => `<button type="button" class="choice-btn" data-i="${i}">${esc(c.label)}</button>`).join('')
      + `</div>`;
    fb.querySelectorAll('.choice-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (activeChoicesSourceText !== null && $('composerInput').value !== activeChoicesSourceText) {
          activeChoicesSourceText = null;
          showFeedback('ข้อความเปลี่ยนแล้ว กรุณากด Enter ใหม่อีกครั้ง', false);
          return;
        }
        const picked = choices[Number(btn.dataset.i)];
        if (picked.reparseText) {
          const next = E.parseQuickText(picked.reparseText);
          if (next.status === 'ready' && next.draft) {
            if (addFromDraft({ ...next.draft, date: picked.date || next.draft.date, note: picked.originalNote || next.draft.note })) {
              activeChoicesSourceText = null;
              $('composerInput').value = '';
              const extra = next.draft.type === 'buy_inventory' ? ' (ยังไม่หักต้นทุนจนกว่าจะขายและกรอกต้นทุน)' : '';
              showFeedback(`เพิ่มแล้ว: ${next.reason || picked.label}${extra}`, true);
            }
          } else if (next.status === 'ambiguous') {
            const kept = (next.choices || []).map((c) => (
              c.draft ? { ...c, draft: { ...c.draft, date: picked.date || c.draft.date, note: picked.originalNote || c.draft.note } } : c
            ));
            showFeedback(next.message, false, kept);
          } else {
            showFeedback(next.message || 'ไม่พบจำนวนเงิน เช่น "ขายของ 1200"', false);
          }
          return;
        }
        if (addFromDraft(picked.draft)) {
          activeChoicesSourceText = null;
          $('composerInput').value = '';
          const extra = picked.draft && picked.draft.type === 'buy_inventory' ? ' (ยังไม่หักต้นทุนจนกว่าจะขายและกรอกต้นทุน)' : '';
          showFeedback(`เพิ่มแล้ว: ${picked.label}${extra}`, true);
        }
      });
    });
  }

  function draftToEvent(draft, existingIds) {
    const amt = E.parseBahtToSatang(draft.amount);
    if (!amt.ok) return null;
    const def = EVENT_TYPE_MAP[draft.type];
    if (!def) return null;
    let costSatang = 0;
    if (def.needsCost && draft.cost && String(draft.cost).trim() !== '') {
      const c = E.parseBahtToSatang(draft.cost);
      if (c.ok) costSatang = c.value;
    }
    let dateIso = isoFromDate(new Date());
    if (draft.date) {
      const dtCheck = E.parseValidIsoDate(draft.date);
      if (dtCheck.ok) dateIso = dtCheck.iso;
    }
    const payMode = (def.payModes.length && draft.payMode === 'credit') ? 'credit' : 'cash';
    const id = generateEventId(existingIds);
    if (existingIds) existingIds.add(id);
    return {
      id,
      date: dateIso,
      type: draft.type,
      expenseCode: def.hasSubType ? (draft.expenseCode || '5270') : undefined,
      payTarget: def.hasPayTarget ? (draft.payTarget || '2110') : undefined,
      adjustKind: def.hasAdjustType ? (draft.adjustKind || 'depreciation') : undefined,
      prepaidKind: def.hasPrepaidKind ? (draft.prepaidKind || 'operating') : undefined,
      amountSatang: amt.value,
      costSatang,
      payMode,
      note: draft.note || '',
    };
  }

  function addFromDraft(draft) {
    if (hydrating || autosaveBlocked) return false;
    const ev = draftToEvent(draft);
    if (!ev) { showFeedback('จำนวนเงินไม่ถูกต้อง', false); return false; }
    const clearingSample = isSampleMode;
    const baseEvents = clearingSample ? [] : events.slice();
    const nextEvents = baseEvents.concat([ev]);
    const pre = preflightEvents(nextEvents);
    if (!pre.ok) { showFeedback('เพิ่มไม่ได้: ' + pre.error, false); return false; }
    pushUndo(clearingSample ? { op: 'replace', events: events.slice(), isSample: true, businessName } : { op: 'delete', id: ev.id });
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; $('toast').classList.add('hidden'); }
    events = nextEvents;
    isSampleMode = false;
    markEventsChanged();
    lastAddedIds = new Set([ev.id]);
    replayStep = events.length;
    selectedEventId = ev.id;
    selectedAccountCode = null;
    selectedCfCat = null;
    journalPage = Math.max(1, Math.ceil((getFullSnap().journal.length || 1) / JOURNAL_PAGE_SIZE));
    renderAll(false, {
      pendingOp: clearingSample ? { op: 'replace', events: [ev], isSample: false } : { op: 'push', events: [ev] },
    });
    scrollFeedToBottom();
    return true;
  }

  function getFocusableElements(container) {
    return [...container.querySelectorAll('button, [href], input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])')]
      .filter((el) => !el.disabled && !el.closest('.hidden') && el.offsetParent !== null);
  }

  function restoreModalFocus() {
    const el = lastFocusedEl;
    const evId = lastFocusedEventId;
    const rowSel = lastFocusedRowSelector;
    lastFocusedEl = null;
    lastFocusedEventId = null;
    lastFocusedRowSelector = null;
    if (el && el.isConnected !== false && typeof el.focus === 'function') {
      try { el.focus(); return; } catch (_) {}
    }
    if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
      if (rowSel) {
        const r = document.querySelector(rowSel);
        if (r && typeof r.focus === 'function') { try { r.focus(); return; } catch (_) {} }
      }
      if (evId) {
        const escId = (typeof CSS !== 'undefined' && typeof CSS.escape === 'function')
          ? CSS.escape(evId)
          : evId.replace(/["\\]/g, '\\$&');
        const node = document.querySelector(`#eventFeed .ev-item[data-id="${escId}"]`);
        if (node && typeof node.focus === 'function') { try { node.focus(); return; } catch (_) {} }
      }
    }
  }

  function applyQueuedRemoteIfClosed() {
    if (queuedRemoteInfo && !isModalOpen()) {
      const info = queuedRemoteInfo;
      queuedRemoteInfo = null;
      applyParsedState(info);
      undoStack = [];
      renderAll(true);
      showToast('อัปเดตข้อมูลล่าสุดจากอีกแท็บแล้ว');
    }
  }

  function openBatchReview(text) {
    if (hydrating || autosaveBlocked) return;
    lastFocusedEl = document.activeElement;
    modalBaseRev = currentRev;
    queuedRemoteInfo = null;
    const cleanText = String(text || '');
    const showInput = !cleanText.trim();
    $('batchInputWrap').classList.toggle('hidden', !showInput);
    $('batchPasteInput').value = cleanText;
    batchAnalyzedText = cleanText;
    batchIsStale = false;
    batchState = showInput ? { lines: [], counts: { ready: 0, ambiguous: 0, error: 0 }, truncated: false, totalLines: 0, limit: E.MAX_BATCH_LINES } : E.parseBatchText(cleanText);
    renderBatchModal();
    $('batchBackdrop').classList.remove('hidden');
    if (showInput) $('batchPasteInput').focus();
    else $('batchClose').focus();
  }

  function closeBatchModal() {
    $('batchBackdrop').classList.add('hidden');
    batchState = null;
    batchIsStale = false;
    restoreModalFocus();
    applyQueuedRemoteIfClosed();
  }

  function recountBatch() {
    const counts = { ready: 0, ambiguous: 0, error: 0 };
    for (const l of batchState.lines) counts[l.status] += 1;
    batchState.counts = counts;
  }

  function renderBatchModal() {
    if (!batchState) return;
    recountBatch();
    const { ready, ambiguous, error } = batchState.counts;
    $('batchSummary').innerHTML = `
      <span class="b-badge b-ready">พร้อมเพิ่ม ${ready}</span>
      <span class="b-badge b-amb">ต้องเลือก ${ambiguous}</span>
      <span class="b-badge b-err">อ่านไม่ได้ ${error}</span>
      <span style="color:var(--muted);margin-left:auto">รวม ${batchState.lines.length} บรรทัด</span>
    `;
    const trunc = $('batchTrunc');
    if (batchState.truncated) {
      trunc.classList.remove('hidden');
      trunc.textContent = `วางมา ${batchState.totalLines} บรรทัด จำกัดสูงสุด ${batchState.limit} บรรทัดต่อรอบ (ส่วนที่เกินยังไม่ถูกนำเข้า)`;
    } else trunc.classList.add('hidden');

    const list = $('batchList');
    if (!batchState.lines.length) {
      list.innerHTML = '<div style="text-align:center;color:var(--muted);padding:24px">ไม่มีรายการในคิว วางข้อความด้านบนแล้วกดวิเคราะห์รายการ</div>';
    } else {
      list.innerHTML = batchState.lines.map((l, idx) => {
        let modeText = 'จ่าย/รับแล้ว';
        if (l.draft) {
          if (NONCASH_TYPES.has(l.draft.type)) modeText = 'ไม่ใช้เงินสด';
          else if (l.draft.payMode === 'credit') modeText = 'เชื่อ/ค้าง';
        }
        const dateTag = l.draft && l.draft.date ? ` / วันที่ ${esc(l.draft.date)}` : '';
        const baseLabel = l.draft && EVENT_TYPE_MAP[l.draft.type] ? EVENT_TYPE_MAP[l.draft.type].label : (l.draft ? l.draft.type : '');
        const subHint = (l.draft && l.draft.type === 'expense' && l.reason && l.reason !== baseLabel) ? `: ${l.reason}` : '';
        const typeLabel = baseLabel + subHint;
        const meta = l.status === 'ready'
          ? `${esc(typeLabel)} (${modeText}) / ${esc(l.draft.amount)} บาท${dateTag}`
          : esc(l.message);
        const choicesHtml = l.status === 'ambiguous' && l.choices.length
          ? `<div class="choice-list">${l.choices.map((c, ci) =>
              `<button type="button" class="choice-btn" data-row="${idx}" data-choice="${ci}">${esc(c.label)}</button>`
            ).join('')}</div>`
          : '';
        return `<div class="b-row ${l.status}">
          <div class="b-row-top">
            <div class="b-raw"><span class="b-num">#${l.lineNo}</span>${esc(l.raw)}</div>
            <button type="button" class="b-remove" data-del="${idx}" title="ข้ามบรรทัดนี้">ข้าม</button>
          </div>
          <div class="b-meta">${meta}</div>
          ${choicesHtml}
        </div>`;
      }).join('');

      list.querySelectorAll('[data-choice]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const row = batchState.lines[Number(btn.dataset.row)];
          const picked = row.choices[Number(btn.dataset.choice)];
          if (picked.reparseText) {
            const next = E.parseQuickText(picked.reparseText);
            if (next.status === 'ready' && next.draft) {
              row.status = 'ready';
              row.draft = { ...next.draft, date: picked.date || next.draft.date, note: picked.originalNote || row.raw };
              row.reason = `${picked.label} / ${next.reason}`;
              row.choices = [];
            } else if (next.status === 'ambiguous') {
              row.message = `${picked.label}: ${next.message}`;
              row.choices = (next.choices || []).map((c) => (
                c.draft ? { ...c, draft: { ...c.draft, date: picked.date || c.draft.date, note: picked.originalNote || row.raw } } : c
              ));
            } else {
              row.status = 'error';
              row.message = next.message || 'ไม่สามารถอ่านรายการนี้ได้';
              row.choices = [];
            }
            renderBatchModal();
            return;
          }
          row.status = 'ready';
          row.draft = picked.draft;
          row.reason = `เลือก "${picked.label}"`;
          row.choices = [];
          renderBatchModal();
        });
      });
      list.querySelectorAll('[data-del]').forEach((btn) => {
        btn.addEventListener('click', () => {
          batchState.lines.splice(Number(btn.dataset.del), 1);
          renderBatchModal();
        });
      });
    }
    $('batchCommit').textContent = batchIsStale
      ? 'กรุณากดวิเคราะห์รายการใหม่'
      : `เพิ่มเฉพาะแถวที่พร้อม (${ready})`;
    $('batchCommit').disabled = batchIsStale || ready === 0;
  }

  function commitBatch() {
    if (!batchState || hydrating || autosaveBlocked || batchIsStale) return;
    if (queuedRemoteInfo && queuedRemoteInfo.rev > modalBaseRev) {
      handleRemoteConflict(queuedRemoteInfo);
      return;
    }
    const baseRev = modalBaseRev;
    const clearingSample = isSampleMode;
    const existingIds = clearingSample ? new Set() : new Set(getEventIdSet());
    const toAdd = [];
    const remaining = [];
    for (const l of batchState.lines) {
      if (l.status !== 'ready' || !l.draft) {
        remaining.push(l);
        continue;
      }
      const ev = draftToEvent(l.draft, existingIds);
      if (ev) toAdd.push(ev);
      else remaining.push(l);
    }
    if (!toAdd.length) return;
    const baseEvents = clearingSample ? [] : events;
    const nextEvents = baseEvents.concat(toAdd);
    const pre = preflightEvents(nextEvents);
    if (!pre.ok) { showToast('เพิ่มไม่ได้: ' + pre.error, true); return; }
    pushUndo(clearingSample
      ? { op: 'replace', events: events.slice(), isSample: true, businessName }
      : { op: 'delete_many', ids: toAdd.map((ev) => ev.id) });
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; $('toast').classList.add('hidden'); }
    events = nextEvents;
    isSampleMode = false;
    markEventsChanged();
    lastAddedIds = new Set(toAdd.map((ev) => ev.id));
    replayStep = events.length;
    selectedEventId = toAdd[toAdd.length - 1].id;
    selectedAccountCode = null;
    selectedCfCat = null;
    $('composerInput').value = '';
    activeChoicesSourceText = null;
    $('quickFeedback').classList.add('hidden');
    $('quickFeedback').textContent = '';
    if (remaining.length === 0) {
      closeBatchModal();
    }
    renderAll(false, {
      baseRev,
      pendingOp: clearingSample
        ? { op: 'replace', events: toAdd, isSample: false }
        : { op: 'push', events: toAdd },
    });
    scrollFeedToBottom();
    if (remaining.length > 0 && batchState) {
      batchState.lines = remaining;
      const remText = remaining.map((l) => l.raw).join('\n');
      $('batchPasteInput').value = remText;
      batchAnalyzedText = remText;
      batchIsStale = false;
      modalBaseRev = currentRev;
      $('batchInputWrap').classList.remove('hidden');
      renderBatchModal();
      showToast(`เพิ่มแล้ว ${toAdd.length} รายการ (เหลือ ${remaining.length} รายการที่ต้องตรวจ)`);
    } else {
      showToast(`เพิ่มแล้ว ${toAdd.length} รายการ`);
    }
  }

  function handleComposer(e) {
    e.preventDefault();
    if (hydrating || autosaveBlocked) return;
    const raw = $('composerInput').value;
    if (!raw.trim()) return;
    if (/\r?\n/.test(raw.trim())) { openBatchReview(raw); return; }
    const res = E.parseQuickText(raw);
    if (res.status === 'ready') {
      if (addFromDraft(res.draft)) {
        $('composerInput').value = '';
        const extra = res.draft && res.draft.type === 'buy_inventory'
          ? ' (ยังไม่หักต้นทุนจนกว่าจะขายและกรอกต้นทุน)'
          : '';
        showFeedback(`เพิ่มแล้ว: ${res.reason}${extra}`, true);
        scrollFeedToBottom();
      }
    } else if (res.status === 'ambiguous') {
      showFeedback(res.message, false, res.choices, res.prefill);
    } else {
      showFeedback(res.message || 'ไม่พบจำนวนเงิน เช่น "ขายของ 1200"', false, null, res.prefill);
    }
  }

  /* ---- Dropdowns & Event Editor Modal ---- */
  function closeAllDropdowns() {
    document.querySelectorAll('.dd-menu').forEach((m) => m.classList.add('hidden'));
    document.querySelectorAll('.dd-btn').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  }

  function setupDropdown(prefix, items, onPick) {
    const input = $(prefix);
    const btn = $(prefix + 'Btn');
    const textEl = $(prefix + 'Text');
    const menu = $(prefix + 'Menu');

    function setValue(val, silent) {
      const found = items.find((it) => it.value === val) || items[0];
      input.value = found.value;
      textEl.textContent = found.label;
      menu.innerHTML = items.map((it) =>
        `<button type="button" class="dd-opt${it.value === found.value ? ' on' : ''}" data-val="${esc(it.value)}" role="option">`
        + `<strong>${esc(it.label)}</strong>`
        + (it.hint ? `<span>${esc(it.hint)}</span>` : '')
        + `</button>`
      ).join('');
      menu.querySelectorAll('.dd-opt').forEach((opt) => {
        opt.addEventListener('click', (e) => {
          e.stopPropagation();
          setValue(opt.dataset.val, false);
          closeAllDropdowns();
        });
      });
      if (!silent && onPick) onPick(found.value);
    }

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = menu.classList.contains('hidden');
      closeAllDropdowns();
      if (willOpen) {
        menu.classList.remove('hidden');
        btn.setAttribute('aria-expanded', 'true');
      }
    });

    setValue(items[0].value, true);
    return { setValue };
  }

  let ddType, ddExpense, ddPayTarget, ddAdjust, ddPrepaidKind;

  function syncModalFields() {
    const type = $('edType').value;
    const def = EVENT_TYPE_MAP[type] || E.EVENT_TYPES[0];
    $('edCostWrap').classList.toggle('hidden', !def.needsCost);
    $('edExpenseWrap').classList.toggle('hidden', !def.hasSubType);
    $('edPayTargetWrap').classList.toggle('hidden', !def.hasPayTarget);
    $('edAdjustWrap').classList.toggle('hidden', !def.hasAdjustType);
    $('edPrepaidKindWrap').classList.toggle('hidden', !def.hasPrepaidKind);
    $('edCreditWrap').classList.toggle('hidden', def.payModes.length === 0);
    if (def.payModes.length) $('edCreditLabel').textContent = def.creditLabel || 'ติดไว้ก่อน';
  }

  function openEditor(eventId, prefill) {
    if (hydrating || autosaveBlocked) return;
    closeAllDropdowns();
    lastFocusedEl = document.activeElement;
    lastFocusedEventId = eventId || null;
    lastFocusedRowSelector = (lastFocusedEl && lastFocusedEl.dataset && lastFocusedEl.dataset.ev)
      ? `tr[data-ev="${lastFocusedEl.dataset.ev}"]`
      : null;
    modalBaseRev = currentRev;
    queuedRemoteInfo = null;
    editingEventId = eventId || null;
    editingInitialDefaultNote = null;
    editingInitialAmountSatang = null;
    $('edError').classList.add('hidden');
    if ($('edNoteAmtHint')) { $('edNoteAmtHint').classList.add('hidden'); $('edNoteAmtHint').innerHTML = ''; }
    if (editingEventId) {
      const ev = events.find((x) => x.id === editingEventId);
      if (!ev) return;
      editingInitialDefaultNote = computeDefaultNoteForEvent(ev);
      editingInitialAmountSatang = ev.amountSatang;
      $('editorTitle').textContent = 'แก้ไขรายการ';
      ddType.setValue(ev.type, true);
      $('edAmount').value = E.formatSatangPlain(ev.amountSatang);
      $('edCost').value = ev.costSatang ? E.formatSatangPlain(ev.costSatang) : '';
      ddExpense.setValue(ev.expenseCode || '5270', true);
      ddPayTarget.setValue(ev.payTarget || '2110', true);
      ddAdjust.setValue(ev.adjustKind || 'depreciation', true);
      ddPrepaidKind.setValue(ev.prepaidKind || 'operating', true);
      $('edCredit').checked = ev.payMode === 'credit';
      setDateLockFromIso(ev.date || isoFromDate(new Date()));
      $('edNote').value = ev.note || '';
      $('edDelete').classList.remove('hidden');
    } else {
      $('editorTitle').textContent = 'เพิ่มรายการใหม่';
      const pf = prefill && typeof prefill === 'object' ? prefill : null;
      ddType.setValue(pf && pf.type && EVENT_TYPE_MAP[pf.type] ? pf.type : 'sale', true);
      $('edAmount').value = pf && pf.amount ? String(pf.amount) : '';
      $('edCost').value = '';
      ddExpense.setValue('5210', true);
      ddPayTarget.setValue('2110', true);
      ddAdjust.setValue('depreciation', true);
      ddPrepaidKind.setValue('operating', true);
      $('edCredit').checked = false;
      if (pf && pf.date) {
        setDateLockFromIso(pf.date);
      } else if (pf && typeof pf.relativeOffsetDays === 'number' && Number.isFinite(pf.relativeOffsetDays)) {
        const d = new Date();
        d.setDate(d.getDate() + pf.relativeOffsetDays);
        setDateLockFromIso(isoFromDate(d));
      } else {
        setDateLockFromIso(isoFromDate(new Date()));
      }
      $('edNote').value = pf && pf.note ? String(pf.note) : '';
      $('edDelete').classList.add('hidden');
    }
    syncModalFields();
    $('editorBackdrop').classList.remove('hidden');
    $('edAmount').focus();
  }

  function updateNoteAmtHint() {
    const box = $('edNoteAmtHint');
    if (!box) return;
    const hide = () => { box.classList.add('hidden'); box.innerHTML = ''; };
    if (!editingEventId || editingInitialAmountSatang == null) { hide(); return; }
    const amt = E.parseBahtToSatang($('edAmount').value);
    if (!amt.ok || amt.value === editingInitialAmountSatang) { hide(); return; }
    const note = $('edNote').value;
    const tokenRe = /(?<![0-9๐-๙/.,])[0-9๐-๙][0-9๐-๙,]*(?:\.[0-9๐-๙]{1,2}|\.-)?(?![0-9๐-๙/.,])/g;
    const matches = [...note.matchAll(tokenRe)].filter((m) => {
      const parsed = E.parseBahtToSatang(E.normalizeThaiDigits(m[0]).replace(/\.-$/, ''));
      return parsed.ok && parsed.value === editingInitialAmountSatang;
    });
    if (matches.length !== 1) { hide(); return; }
    const m = matches[0];
    const oldMatch = m[0];
    const newPlain = E.formatSatangPlain(amt.value);
    const newBase = amt.value % 100 === 0 ? newPlain.slice(0, -3) : newPlain;
    const newDisp = oldMatch.includes(',')
      ? newBase.replace(/^(\d+)/, (s) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ','))
      : newBase;
    box.classList.remove('hidden');
    box.innerHTML = `<span>เปลี่ยนยอดเป็น ${esc(newDisp)} บาทแล้ว ข้อความเดิมยังระบุ ${esc(oldMatch)}</span>`
      + `<button type="button" class="choice-btn note-amt-fix">เปลี่ยนเลขในคำอธิบาย</button>`;
    const btn = box.querySelector('.note-amt-fix');
    if (btn) {
      btn.addEventListener('click', () => {
        const cur = $('edNote').value;
        if (cur.slice(m.index, m.index + oldMatch.length) === oldMatch) {
          $('edNote').value = cur.slice(0, m.index) + newDisp + cur.slice(m.index + oldMatch.length);
        }
        hide();
      });
    }
  }

  function closeEditor() {
    closeAllDropdowns();
    $('editorBackdrop').classList.add('hidden');
    editingEventId = null;
    editingInitialDefaultNote = null;
    editingInitialAmountSatang = null;
    if ($('edNoteAmtHint')) { $('edNoteAmtHint').classList.add('hidden'); $('edNoteAmtHint').innerHTML = ''; }
    restoreModalFocus();
    applyQueuedRemoteIfClosed();
  }

  function saveEditor(e) {
    e.preventDefault();
    if (hydrating || autosaveBlocked) return;
    if (queuedRemoteInfo && queuedRemoteInfo.rev > modalBaseRev) {
      handleRemoteConflict(queuedRemoteInfo);
      return;
    }
    const baseRev = modalBaseRev;
    const err = $('edError');
    err.classList.add('hidden');
    const dt = validateDateLockFields();
    if (!dt.ok) { err.textContent = dt.error; err.classList.remove('hidden'); return; }
    const amt = E.parseBahtToSatang($('edAmount').value);
    if (!amt.ok) { err.textContent = amt.error; err.classList.remove('hidden'); return; }
    const type = $('edType').value;
    const def = EVENT_TYPE_MAP[type];
    let costSatang = 0;
    const rawCost = E.normalizeThaiDigits($('edCost').value).trim();
    if (def.needsCost && rawCost) {
      if (/^0+(?:\.0{1,2})?$/.test(rawCost)) {
        costSatang = 0;
      } else {
        const c = E.parseBahtToSatang(rawCost);
        if (!c.ok) { err.textContent = 'ต้นทุน: ' + c.error; err.classList.remove('hidden'); return; }
        costSatang = c.value;
      }
    }
    const expCode = def.hasSubType ? $('edExpense').value : undefined;
    const adjKind = def.hasAdjustType ? $('edAdjust').value : undefined;
    const ppKind = def.hasPrepaidKind ? $('edPrepaidKind').value : undefined;
    const defaultNote = computeDefaultNoteForEvent({
      type, expenseCode: expCode, adjustKind: adjKind, prepaidKind: ppKind,
    });
    const rawNote = $('edNote').value.trim();
    const noteToSave = (!rawNote || (editingEventId && editingInitialDefaultNote && rawNote === editingInitialDefaultNote))
      ? defaultNote
      : rawNote;
    const payload = {
      date: dt.iso,
      type,
      amountSatang: amt.value,
      costSatang,
      payMode: def.payModes.length && $('edCredit').checked ? 'credit' : 'cash',
      expenseCode: expCode,
      payTarget: def.hasPayTarget ? $('edPayTarget').value : undefined,
      adjustKind: adjKind,
      prepaidKind: ppKind,
      note: noteToSave,
    };
    const isNew = !editingEventId;
    const clearingSample = isNew && isSampleMode;
    const nextEvents = clearingSample ? [] : events.slice();
    let updatedEv = null;
    let oldEv = null;
    if (editingEventId) {
      const idx = nextEvents.findIndex((x) => x.id === editingEventId);
      if (idx >= 0) {
        oldEv = nextEvents[idx];
        updatedEv = { ...oldEv, ...payload };
        nextEvents[idx] = updatedEv;
      }
    } else {
      updatedEv = { id: generateEventId(), ...payload };
      nextEvents.push(updatedEv);
    }
    if (!updatedEv) return;
    const pre = preflightEvents(nextEvents);
    if (!pre.ok) { err.textContent = 'บันทึกไม่ได้: ' + pre.error; err.classList.remove('hidden'); return; }
    const inverseOp = clearingSample
      ? { op: 'replace', events: events.slice(), isSample: true, businessName }
      : (isNew ? { op: 'delete', id: updatedEv.id } : { op: 'update', event: oldEv });
    const pendingOp = clearingSample
      ? { op: 'replace', events: [updatedEv], isSample: false }
      : (isNew ? { op: 'push', events: [updatedEv] } : { op: 'update', event: updatedEv });
    pushUndo(inverseOp);
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; $('toast').classList.add('hidden'); }
    events = nextEvents;
    if (isNew) {
      isSampleMode = false;
      lastAddedIds = new Set([updatedEv.id]);
      replayStep = events.length;
    }
    selectedEventId = updatedEv.id;
    markEventsChanged();
    closeEditor();
    renderAll(false, { baseRev, pendingOp });
    if (isNew) scrollFeedToBottom();
  }

  /* ---- JSON Save / Load ---- */
  function saveJsonBackup() {
    const obj = { schema_version: SCHEMA_VERSION, app: 'Acsy', rev: currentRev, businessName, events };
    const payload = events.length > 2000 ? JSON.stringify(obj) : JSON.stringify(obj, null, 2);
    const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'acsy-backup.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('บันทึกงานไว้ทำต่อแล้ว (acsy-backup.json)');
  }

  function loadJsonFile(file) {
    if (!file || hydrating || autosaveBlocked) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        if (!parsed || typeof parsed !== 'object' || parsed.schema_version !== SCHEMA_VERSION) {
          showToast(`ไม่รองรับไฟล์ schema_version นี้ (รองรับเวอร์ชัน ${SCHEMA_VERSION})`, true);
          return;
        }
        const v = validateEventsArray(parsed.events);
        if (!v.ok) { showToast('เปิดไฟล์ไม่สำเร็จ: ' + v.error, true); return; }
        const biz = validateBusinessName(parsed.businessName);
        if (!biz.ok) { showToast('เปิดไฟล์ไม่สำเร็จ: ชื่อกิจการไม่ถูกต้อง', true); return; }
        const pre = preflightEvents(v.events);
        if (!pre.ok) { showToast('เปิดไฟล์ไม่สำเร็จ: ' + pre.error, true); return; }
        if (events.length > 0 && !isSampleMode) {
          const ok = window.confirm(`ต้องการเปิดไฟล์ใหม่ทับรายการปัจจุบัน (${events.length.toLocaleString()} รายการ) ใช่ไหม?`);
          if (!ok) return;
        }
        const inverseOp = events.length <= LOCAL_STORAGE_MAX_EVENTS
          ? { op: 'replace', events: events.slice(), isSample: isSampleMode, businessName }
          : null;
        const pendingOp = v.events.length <= LOCAL_STORAGE_MAX_EVENTS
          ? { op: 'replace', events: v.events, isSample: false, businessName: biz.value }
          : null;
        pushUndo(inverseOp);
        events = v.events;
        businessName = biz.value;
        isSampleMode = false;
        markEventsChanged();
        replayStep = events.length;
        selectedEventId = null;
        selectedAccountCode = null;
        selectedCfCat = null;
        journalPage = 1;
        journalQuery = '';
        renderAll(false, { pendingOp });
        showToast(`เปิดงานเก่าแล้ว ${events.length.toLocaleString()} รายการ`);
      } catch (_) {
        showToast('ไฟล์ JSON เสียหรือไม่ถูกต้อง', true);
      }
    };
    reader.readAsText(file, 'utf-8');
  }

  /* ---- Init ---- */
  ddType = setupDropdown('edType', E.EVENT_TYPES.map((t) => ({ value: t.id, label: t.label, hint: t.hint })), syncModalFields);
  ddExpense = setupDropdown('edExpense', E.EXPENSE_KINDS.map((k) => ({ value: k.code, label: k.label, hint: '' })));
  ddPayTarget = setupDropdown('edPayTarget', E.PAY_TARGETS.map((p) => ({ value: p.value, label: p.label, hint: p.hint })));
  ddAdjust = setupDropdown('edAdjust', E.ADJUST_KINDS.map((k) => ({ value: k.id, label: k.label, hint: k.hint })));
  ddPrepaidKind = setupDropdown('edPrepaidKind', E.PREPAID_KINDS.map((k) => ({ value: k.id, label: k.label, hint: k.hint })));

  document.addEventListener('click', (e) => {
    closeAllDropdowns();
    const more = $('moreMenu');
    if (more && more.open && !more.contains(e.target)) {
      more.open = false;
    }
  });
  document.addEventListener('keydown', (e) => {
    if (isComposingEvent(e)) return;
    if (e.key === 'Escape') {
      const dr = $('railDrawer');
      if (dr && dr.classList.contains('open')) {
        closeMobileDrawer();
        return;
      }
      const openDd = document.querySelector ? document.querySelector('.dd-menu:not(.hidden)') : null;
      if (openDd) {
        closeAllDropdowns();
        return;
      }
      const more = $('moreMenu');
      if (more && more.open) {
        more.open = false;
        return;
      }
      if (!$('editorBackdrop').classList.contains('hidden')) closeEditor();
      if (!$('batchBackdrop').classList.contains('hidden')) closeBatchModal();
      return;
    }
    if (e.key === 'Tab') {
      const openModal = !$('editorBackdrop').classList.contains('hidden')
        ? $('editorBackdrop')
        : (!$('batchBackdrop').classList.contains('hidden') ? $('batchBackdrop') : null);
      if (openModal) {
        const focusable = getFocusableElements(openModal);
        if (focusable.length) {
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (e.shiftKey && (document.activeElement === first || !openModal.contains(document.activeElement))) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && (document.activeElement === last || !openModal.contains(document.activeElement))) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    }
  });
  document.querySelectorAll('.dl-arrow').forEach((btn) => {
    btn.addEventListener('click', () => stepDateLock(btn.dataset.dl, Number(btn.dataset.dir)));
  });
  [['dlDay', 'day'], ['dlMonth', 'month'], ['dlYear', 'year']].forEach(([id, part]) => {
    const inp = $(id);
    inp.addEventListener('wheel', (e) => {
      if (document.activeElement !== inp) return;
      e.preventDefault();
      stepDateLock(part, e.deltaY < 0 ? 1 : -1);
    }, { passive: false });
    inp.addEventListener('keydown', (e) => {
      if (isComposingEvent(e)) return;
      if (e.key === 'ArrowUp') { e.preventDefault(); stepDateLock(part, 1); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); stepDateLock(part, -1); }
    });
    inp.addEventListener('blur', validateDateLockOnBlur);
    inp.addEventListener('focus', () => inp.select());
  });
  $('btnDateToday').addEventListener('click', () => setDateLockFromIso(isoFromDate(new Date())));
  $('btnDateYesterday').addEventListener('click', () => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    setDateLockFromIso(isoFromDate(d));
  });

  $('composerForm').addEventListener('submit', handleComposer);
  $('composerInput').addEventListener('input', () => {
    if (activeChoicesSourceText !== null && $('composerInput').value !== activeChoicesSourceText) {
      activeChoicesSourceText = null;
      $('quickFeedback').classList.add('hidden');
    }
  });
  $('composerInput').addEventListener('keydown', (e) => {
    if (isComposingEvent(e)) return;
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleComposer(e); }
  });
  $('composerInput').addEventListener('paste', (e) => {
    const text = (e.clipboardData || window.clipboardData).getData('text');
    if (text && /\r?\n/.test(text.trim())) {
      e.preventDefault();
      const existing = $('composerInput').value.trim();
      openBatchReview(existing ? (existing + '\n' + text) : text);
    }
  });
  document.querySelectorAll('.qpill[data-preset]').forEach((b) => {
    b.addEventListener('click', () => {
      activeChoicesSourceText = null;
      $('quickFeedback').classList.add('hidden');
      $('composerInput').value = b.dataset.preset;
      $('composerInput').focus();
    });
  });

  $('btnManualOpen').addEventListener('click', () => openEditor(null));
  $('btnComposerPlus').addEventListener('click', () => openEditor(null));
  if ($('btnMobileDrawer')) $('btnMobileDrawer').addEventListener('click', openMobileDrawer);
  if ($('btnMobileCount')) $('btnMobileCount').addEventListener('click', openMobileDrawer);
  if ($('btnCloseDrawer')) $('btnCloseDrawer').addEventListener('click', closeMobileDrawer);
  if ($('mobileDrawerBackdrop')) $('mobileDrawerBackdrop').addEventListener('click', closeMobileDrawer);
  $('btnBatchOpen').addEventListener('click', () => { $('moreMenu').open = false; openBatchReview($('composerInput').value || ''); });
  $('batchPasteInput').addEventListener('input', () => {
    if (!batchState) return;
    const stale = $('batchPasteInput').value !== batchAnalyzedText;
    if (stale !== batchIsStale) {
      batchIsStale = stale;
      renderBatchModal();
    }
  });
  $('batchAnalyze').addEventListener('click', () => {
    const raw = $('batchPasteInput').value || '';
    batchAnalyzedText = raw;
    batchIsStale = false;
    batchState = E.parseBatchText(raw);
    renderBatchModal();
  });
  $('batchClose').addEventListener('click', closeBatchModal);
  $('batchCancel').addEventListener('click', closeBatchModal);
  $('batchCommit').addEventListener('click', commitBatch);
  $('batchBackdrop').addEventListener('pointerdown', (e) => { batchBackdropDown = (e.target === $('batchBackdrop')); });
  $('batchBackdrop').addEventListener('click', (e) => {
    if (batchBackdropDown && e.target === $('batchBackdrop')) closeBatchModal();
    batchBackdropDown = false;
  });

  $('editorForm').addEventListener('submit', saveEditor);
  $('edAmount').addEventListener('input', updateNoteAmtHint);
  $('edNote').addEventListener('input', updateNoteAmtHint);
  $('editorClose').addEventListener('click', closeEditor);
  $('edCancel').addEventListener('click', closeEditor);
  $('editorBackdrop').addEventListener('pointerdown', (e) => { editorBackdropDown = (e.target === $('editorBackdrop')); });
  $('editorBackdrop').addEventListener('click', (e) => {
    if (editorBackdropDown && e.target === $('editorBackdrop')) closeEditor();
    editorBackdropDown = false;
  });
  $('edDelete').addEventListener('click', () => {
    if (!editingEventId || hydrating || autosaveBlocked) return;
    if (queuedRemoteInfo && queuedRemoteInfo.rev > modalBaseRev) {
      handleRemoteConflict(queuedRemoteInfo);
      return;
    }
    const baseRev = modalBaseRev;
    const delId = editingEventId;
    const idx = events.findIndex((x) => x.id === delId);
    if (idx < 0) return;
    const oldEv = events[idx];
    pushUndo({ op: 'insert', index: idx, event: oldEv });
    events.splice(idx, 1);
    markEventsChanged();
    if (idx < replayStep) replayStep -= 1;
    replayStep = Math.max(0, Math.min(replayStep, events.length));
    if (selectedEventId === delId) selectedEventId = null;
    closeEditor();
    renderAll(false, { baseRev, pendingOp: { op: 'delete', id: delId } });
  });

  $('btnUndo').addEventListener('click', () => {
    if (!undoStack.length || hydrating || autosaveBlocked) return;
    const snapState = undoStack.pop();
    events = snapState.events;
    isSampleMode = Boolean(snapState.isSampleMode);
    if (typeof snapState.businessName === 'string') businessName = snapState.businessName;
    replayStep = Math.max(0, Math.min(events.length, snapState.replayStep));
    markEventsChanged();
    selectedEventId = null;
    selectedCfCat = null;
    $('quickFeedback').classList.add('hidden');
    $('quickFeedback').textContent = '';
    renderAll(false, { pendingOp: snapState.inverseOp || null });
    showToast('ย้อนกลับ 1 ขั้นแล้ว');
  });
  $('btnBusinessName').addEventListener('click', () => {
    $('moreMenu').open = false;
    if (hydrating || autosaveBlocked) return;
    const next = typeof window.prompt === 'function'
      ? window.prompt('ชื่อกิจการ (แสดงบนหัวกระดาษและไฟล์ Excel):', businessName)
      : null;
    if (next === null) return;
    const clean = next.trim();
    if (clean.length > 120 || ID_CTRL_RE.test(clean)) {
      showToast('ชื่อกิจการต้องยาวไม่เกิน 120 ตัวอักษร', true);
      return;
    }
    const prevName = businessName;
    pushUndo({ op: 'set_business_name', businessName: prevName });
    businessName = clean;
    renderAll(false, { pendingOp: { op: 'set_business_name', businessName: clean } });
    showToast(clean ? `ตั้งชื่อกิจการเป็น "${clean}" แล้ว` : 'ลบชื่อกิจการแล้ว');
  });
  $('btnSample').addEventListener('click', () => {
    if (hydrating || autosaveBlocked) return;
    $('moreMenu').open = false;
    if (events.length > 0 && !isSampleMode) {
      const ok = window.confirm(`ต้องการโหลดร้านตัวอย่างทับรายการปัจจุบัน (${events.length.toLocaleString()} รายการ) ใช่ไหม?`);
      if (!ok) return;
    }
    const nextEvents = E.SAMPLE_EVENTS.map((e) => ({ ...e }));
    const inverseOp = events.length <= LOCAL_STORAGE_MAX_EVENTS
      ? { op: 'replace', events: events.slice(), isSample: isSampleMode, businessName }
      : null;
    pushUndo(inverseOp);
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; $('toast').classList.add('hidden'); }
    events = nextEvents;
    isSampleMode = true;
    markEventsChanged();
    replayStep = events.length; selectedEventId = null; selectedAccountCode = null; selectedCfCat = null;
    journalPage = 1; journalQuery = '';
    $('quickFeedback').classList.add('hidden');
    renderAll(false, { pendingOp: { op: 'replace', events: nextEvents, isSample: true } });
  });
  $('btnReset').addEventListener('click', () => {
    if (hydrating || autosaveBlocked) return;
    $('moreMenu').open = false;
    if (events.length > 0) {
      const ok = window.confirm(`ต้องการล้างรายการทั้งหมด (${events.length.toLocaleString()} รายการ) ใช่ไหม?`);
      if (!ok) return;
    }
    const inverseOp = events.length <= LOCAL_STORAGE_MAX_EVENTS
      ? { op: 'replace', events: events.slice(), isSample: isSampleMode, businessName }
      : null;
    pushUndo(inverseOp);
    events = []; isSampleMode = false; markEventsChanged();
    replayStep = 0; selectedEventId = null; selectedAccountCode = null; selectedCfCat = null;
    journalPage = 1; journalQuery = '';
    $('quickFeedback').classList.add('hidden');
    renderAll(false, { pendingOp: { op: 'reset' } });
  });

  $('btnSaveJsonMenu').addEventListener('click', () => { $('moreMenu').open = false; saveJsonBackup(); });
  $('btnLoadJsonMenu').addEventListener('click', () => { $('moreMenu').open = false; $('jsonFileInput').click(); });
  $('jsonFileInput').addEventListener('change', (e) => { loadJsonFile(e.target.files[0]); e.target.value = ''; });

  $('btnExport').addEventListener('click', () => {
    if (replayStep < events.length) {
      const ok = window.confirm(`กำลังดูย้อนหลังอยู่ที่ ${replayStep} / ${events.length} รายการ\nต้องการ Export เฉพาะ ${replayStep} รายการนี้ใช่ไหม?`);
      if (!ok) return;
    }
    const snap = getCurrentSnap();
    const elig = X.checkWorkbookEligibility(snap);
    if (!snap.invariants.ok || !elig.ok) {
      showToast('Export ไม่สำเร็จ: ' + (elig.reason || 'ข้อมูลไม่ดุล'), true);
      return;
    }
    try {
      const blob = new Blob([X.buildWorkbook(snap, { businessName })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'acsy-statements.xlsx';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      showToast('Export ไม่สำเร็จ: ' + err.message, true);
    }
  });

  document.querySelectorAll('.sheet-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      activeView = tab.dataset.view;
      document.querySelectorAll('.sheet-tab').forEach((t) => {
        const is = t.dataset.view === activeView;
        t.classList.toggle('active', is);
        t.setAttribute('aria-selected', String(is));
      });
      if (typeof tab.scrollIntoView === 'function') tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      renderSheet(currentSnap || getCurrentSnap());
    });
  });

  $('replayPrev').addEventListener('click', () => { replayStep -= 1; renderAll(true); });
  $('replayNext').addEventListener('click', () => { replayStep += 1; renderAll(true); });
  $('replayCount').addEventListener('click', () => { if (replayStep < events.length) { replayStep = events.length; renderAll(true); } });
  $('replaySlider').addEventListener('input', (e) => {
    pendingReplayVal = Number(e.target.value);
    if (replayRafPending) return;
    replayRafPending = true;
    requestAnimationFrame(() => {
      replayRafPending = false;
      if (pendingReplayVal !== null) {
        replayStep = pendingReplayVal;
        pendingReplayVal = null;
        renderAll(true);
      }
    });
  });

  window.addEventListener('beforeunload', (e) => {
    if (inFlightCommits > 0 && pendingWriteFailed) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
  window.addEventListener('pagehide', () => { if (pendingCommitPayload) persistNow(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && pendingCommitPayload) persistNow();
  });

  bindFeedEvents();
  initCrossTabSync();
  loadInitialState();
  initSplitter();
  renderAll(true);
  hydrateFromIdb();
})();
