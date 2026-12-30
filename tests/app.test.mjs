import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const engineSrc = fs.readFileSync(path.join(root, 'src/engine.js'), 'utf8');
const xlsxSrc = fs.readFileSync(path.join(root, 'src/xlsx-export.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(root, 'src/app.js'), 'utf8');

function createDeferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function createHarness({
  lsInitial = {},
  idbInitial = null,
  failIdbOpen = false,
  noIdb = false,
  manualIdbOpen = false,
  throwOnPut = false,
  throwQuotaOnPending = false,
  failDeleteDb = false,
} = {}) {
  const els = new Map();
  const docListeners = {};
  const winListeners = {};
  const lsStore = new Map(Object.entries(lsInitial));
  const pendingOpenResolvers = [];
  let idbData = idbInitial === null ? null : structuredClone(idbInitial);
  let idbWrites = 0;
  let idbWriteResolvers = [];
  let confirmReply = true;
  let bcInstance = null;
  let dynFailOpen = failIdbOpen;
  let dynThrowPut = throwOnPut;
  let dynThrowQuota = throwQuotaOnPending;
  let dynFailDelete = failDeleteDb;
  let dynManualOpen = manualIdbOpen;

  function makeEl(id = '', tag = 'div') {
    const listeners = {};
    const classSet = new Set();
    const el = {
      id,
      tagName: tag.toUpperCase(),
      value: '',
      textContent: '',
      innerHTML: '',
      title: '',
      disabled: false,
      checked: false,
      open: false,
      hidden: false,
      scrollTop: 0,
      clientHeight: 600,
      offsetParent: {},
      style: { setProperty() {} },
      dataset: {},
      get className() { return [...classSet].join(' '); },
      set className(val) {
        classSet.clear();
        String(val || '').split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
      },
      classList: {
        add: (...cs) => cs.forEach((c) => classSet.add(c)),
        remove: (...cs) => cs.forEach((c) => classSet.delete(c)),
        toggle: (c, force) => {
          const next = force === undefined ? !classSet.has(c) : Boolean(force);
          if (next) classSet.add(c); else classSet.delete(c);
          return next;
        },
        contains: (c) => classSet.has(c),
      },
      addEventListener(type, fn) {
        if (!listeners[type]) listeners[type] = [];
        listeners[type].push(fn);
      },
      dispatchEvent(ev) {
        const event = {
          preventDefault() {},
          stopPropagation() {},
          target: el,
          currentTarget: el,
          ...ev,
        };
        for (const fn of (listeners[event.type] || [])) fn(event);
      },
      setAttribute() {},
      getAttribute() { return null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      closest() { return null; },
      focus() { docActiveEl = el; },
      select() {},
      click() { this.dispatchEvent({ type: 'click' }); },
      remove() {},
      contains(target) { return target === el; },
      setPointerCapture() {},
      releasePointerCapture() {},
      offsetWidth: 0,
      files: [],
    };
    return el;
  }

  let docActiveEl = null;
  const getEl = (id) => {
    if (!els.has(id)) els.set(id, makeEl(id));
    return els.get(id);
  };

  // Seed recovery banner & virtual feed querySelector elements
  const recBox = getEl('storageRecovery');
  const recDl = makeEl('recDl', 'button');
  const recReset = makeEl('recReset', 'button');
  const recUseIdb = makeEl('recUseIdb', 'button');
  recBox.querySelector = (sel) => (
    sel === '.rec-dl' ? recDl : sel === '.rec-reset' ? recReset : sel === '.rec-use-idb' ? recUseIdb : null
  );
  const feedEl = getEl('eventFeed');
  const feedSpacer = makeEl('feedSpacer', 'div');
  const feedWin = makeEl('feedWin', 'div');
  feedEl.querySelector = (sel) => (sel === '.feed-spacer' ? feedSpacer : sel === '.feed-window' ? feedWin : null);
  const sendBtn = makeEl('sendBtn', 'button');
  // Seed initial hidden classes matching template.html
  getEl('editorBackdrop').classList.add('hidden');
  getEl('batchBackdrop').classList.add('hidden');
  getEl('storageRecovery').classList.add('hidden');
  getEl('sampleBanner').classList.add('hidden');
  getEl('quickFeedback').classList.add('hidden');
  getEl('edError').classList.add('hidden');
  getEl('edTypeMenu').classList.add('dd-menu', 'hidden');

  class MockFileReader {
    readAsText(file) {
      this.result = file.content;
      if (this.onload) this.onload();
    }
  }

  class MockBroadcastChannel {
    constructor() { this.onmessage = null; bcInstance = this; }
    postMessage() {}
  }

  const mockIdb = {
    deleteDatabase() {
      const req = { onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => {
        if (dynFailDelete) {
          if (req.onerror) req.onerror();
          return;
        }
        idbData = null;
        dynFailOpen = false;
        if (req.onsuccess) req.onsuccess();
      });
      return req;
    },
    open() {
      const req = { result: null, error: null, onupgradeneeded: null, onsuccess: null, onerror: null };
      const finishOpen = () => {
        if (dynFailOpen) {
          req.error = new Error('Simulated IDB open failure');
          if (req.onerror) req.onerror();
          return;
        }
        const db = {
          objectStoreNames: { contains: () => true },
          createObjectStore() {},
          close() {},
          transaction() {
            let aborted = false;
            const tx = {
              error: null,
              oncomplete: null,
              onerror: null,
              onabort: null,
              abort() {
                aborted = true;
                queueMicrotask(() => {
                  if (tx.onabort) tx.onabort();
                });
              },
              objectStore() {
                return {
                  get() {
                    const gr = { result: undefined, onsuccess: null };
                    queueMicrotask(() => {
                      gr.result = idbData === null ? undefined : structuredClone(idbData);
                      if (gr.onsuccess) gr.onsuccess();
                      if (!aborted) {
                        queueMicrotask(() => {
                          if (!aborted && tx.oncomplete) tx.oncomplete();
                        });
                      }
                    });
                    return gr;
                  },
                  put(val) {
                    if (dynThrowPut) {
                      throw new Error('Simulated synchronous IDB put throw');
                    }
                    idbWrites += 1;
                    idbData = structuredClone(val);
                    const pr = { onsuccess: null };
                    queueMicrotask(() => {
                      if (pr.onsuccess) pr.onsuccess();
                      const waiters = idbWriteResolvers;
                      idbWriteResolvers = [];
                      waiters.forEach((fn) => fn());
                      if (!aborted) {
                        queueMicrotask(() => {
                          if (!aborted && tx.oncomplete) tx.oncomplete();
                        });
                      }
                    });
                    return pr;
                  },
                };
              },
            };
            return tx;
          },
        };
        req.result = db;
        if (req.onsuccess) req.onsuccess();
      };
      if (dynManualOpen) pendingOpenResolvers.push(finishOpen);
      else queueMicrotask(finishOpen);
      return req;
    },
  };

  const sandbox = {
    console, Date, Math, JSON, Number, String, Boolean, Array, Object,
    Set, Map, WeakMap, RegExp, Error, Promise, Uint8Array, Uint32Array,
    TextEncoder, Buffer, crypto, setTimeout, clearTimeout,
    requestAnimationFrame: (fn) => fn(),
    BroadcastChannel: MockBroadcastChannel,
    FileReader: MockFileReader,
    Blob: class { constructor(parts) { this.parts = parts; } },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} },
    localStorage: {
      getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
      setItem: (k, v) => {
        if (dynThrowQuota && k === 'acsy_pending_v1') throw new Error('QuotaExceededError');
        lsStore.set(k, String(v));
      },
      removeItem: (k) => lsStore.delete(k),
    },
    document: {
      documentElement: { style: { setProperty() {} } },
      body: { appendChild() {} },
      visibilityState: 'visible',
      get activeElement() { return docActiveEl; },
      getElementById: (id) => getEl(id),
      querySelector: (sel) => {
        if (sel === '#composerForm .send-btn') return sendBtn;
        if (sel === '.dd-menu:not(.hidden)') {
          for (const el of els.values()) {
            if (el.classList.contains('dd-menu') && !el.classList.contains('hidden')) return el;
          }
        }
        return null;
      },
      querySelectorAll: (sel) => {
        if (sel === '.dd-menu') return [...els.values()].filter((el) => el.classList.contains('dd-menu'));
        return [];
      },
      createElement: (tag) => makeEl('', tag),
      addEventListener(type, fn) {
        if (!docListeners[type]) docListeners[type] = [];
        docListeners[type].push(fn);
      },
      dispatchEvent(ev) {
        for (const fn of (docListeners[ev.type] || [])) fn({ preventDefault() {}, stopPropagation() {}, ...ev });
      },
    },
    window: {
      innerWidth: 1440,
      confirm: () => confirmReply,
      addEventListener(type, fn) {
        if (!winListeners[type]) winListeners[type] = [];
        winListeners[type].push(fn);
      },
      dispatchEvent(ev) {
        for (const fn of (winListeners[ev.type] || [])) fn({ preventDefault() {}, stopPropagation() {}, ...ev });
      },
    },
  };
  if (!noIdb) sandbox.indexedDB = mockIdb;
  sandbox.window.window = sandbox.window;
  sandbox.globalThis = sandbox;
  sandbox.window.crypto = crypto;

  vm.runInNewContext(engineSrc, sandbox, { filename: 'engine.js' });
  vm.runInNewContext(xlsxSrc, sandbox, { filename: 'xlsx-export.js' });
  sandbox.window.LedgerEngine = sandbox.LedgerEngine;
  sandbox.window.LedgerXlsx = sandbox.LedgerXlsx;
  vm.runInNewContext(appSrc, sandbox, { filename: 'app.js' });

  const drainMicrotasks = async (turns = 12) => {
    for (let i = 0; i < turns; i++) await Promise.resolve();
  };

  return {
    sandbox,
    getEl,
    recReset,
    recUseIdb,
    lsStore,
    getIdbData: () => idbData,
    setIdbData: (d) => { idbData = structuredClone(d); },
    getIdbWrites: () => idbWrites,
    setConfirm: (v) => { confirmReply = v; },
    setManualOpen: (v) => { dynManualOpen = v; },
    setThrowOnPut: (v) => { dynThrowPut = v; },
    setThrowQuota: (v) => { dynThrowQuota = v; },
    setFailDeleteDb: (v) => { dynFailDelete = v; },
    releaseNextOpen: () => { const fn = pendingOpenResolvers.shift(); if (fn) fn(); },
    drainMicrotasks,
    triggerStorageEvent(key, newValue) {
      sandbox.window.dispatchEvent({ type: 'storage', key, newValue: typeof newValue === 'string' ? newValue : JSON.stringify(newValue) });
    },
    importJson(obj) {
      const inp = getEl('jsonFileInput');
      inp.files = [{ content: typeof obj === 'string' ? obj : JSON.stringify(obj) }];
      inp.dispatchEvent({ type: 'change' });
    },
  };
}

const mkSale = (id, amt = 10000, date = '2026-12-01', note = '') => ({
  id, date, type: 'sale', amountSatang: amt, costSatang: 0, payMode: 'cash', note,
});

// Test 1: Higher revision in localStorage wins over stale IDB
{
  const h = createHarness({
    lsInitial: {
      acsy_ledger_v1: JSON.stringify({
        schema_version: 1, rev: 5,
        events: [mkSale('a', 10000), mkSale('b', 20000), mkSale('c', 30000)],
      }),
    },
    idbInitial: { schema_version: 1, rev: 2, events: [mkSale('a', 10000)] },
  });
  await h.drainMicrotasks(20);
  assert.equal(h.getEl('replayCount').textContent, '3/3', 'Newer localStorage revision must win over older IDB');
}

// Test 2: Future schema_version in IDB is NEVER overwritten & blocks editing
{
  const futureDb = { schema_version: 2, events: [mkSale('real1', 999999, '2026-12-01', 'keep me')] };
  const h = createHarness({ idbInitial: futureDb });
  await h.drainMicrotasks(20);
  assert.deepEqual(h.getIdbData(), futureDb);
  assert.equal(h.getIdbWrites(), 0);
  assert.equal(h.getEl('storageRecovery').classList.contains('hidden'), false);
  assert.equal(h.getEl('composerInput').disabled, true, 'Editing must stay disabled during blocked recovery (#20)');
}

// Test 3: Corrupt LS alongside valid IDB still triggers recovery & preserves raw LS (#05)
{
  const h = createHarness({
    lsInitial: { acsy_ledger_v1: '{bad-json' },
    idbInitial: { schema_version: 1, rev: 1, events: [mkSale('ok1', 10000)] },
  });
  await h.drainMicrotasks(20);
  assert.equal(h.getEl('storageRecovery').classList.contains('hidden'), false, 'Corrupt LS must show recovery even when IDB is valid');
  assert.equal(h.lsStore.get('acsy_ledger_v1'), '{bad-json', 'Corrupt LS must never be silently overwritten');
  assert.equal(h.getIdbWrites(), 0);
}

// Test 4: IDB open/read failure blocks writes and never unlocks sample data (#04)
{
  const h = createHarness({ failIdbOpen: true });
  await h.drainMicrotasks(20);
  assert.equal(h.getEl('storageRecovery').classList.contains('hidden'), false);
  assert.equal(h.getEl('composerInput').disabled, true, 'Unread IDB must block editing');
  assert.equal(h.getIdbWrites(), 0);
}

// Test 5: Recovery reset initializes an EMPTY ledger, not sample data (#20)
{
  const h = createHarness({ lsInitial: { acsy_ledger_v1: '{bad' } });
  await h.drainMicrotasks(20);
  h.setConfirm(true);
  h.recReset.dispatchEvent({ type: 'click' });
  await h.drainMicrotasks(20);
  assert.equal(h.getEl('replayCount').textContent, '0/0', 'Recovery reset must create an empty ledger');
  assert.equal(h.getEl('composerInput').disabled, false);
  assert.equal(h.getIdbData().events.length, 0);
}

// Test 6: Slow hydration keeps composer disabled and splitter does NOT overwrite IDB (#03)
{
  const h = createHarness({
    idbInitial: { schema_version: 1, rev: 40, events: [mkSale('r1'), mkSale('r2'), mkSale('r3'), mkSale('r4')] },
    manualIdbOpen: true,
  });
  assert.equal(h.getEl('composerInput').disabled, true);
  h.getEl('colSplitter').dispatchEvent({ type: 'keydown', key: 'ArrowRight' });
  await h.drainMicrotasks(10);
  assert.equal(h.getIdbWrites(), 0, 'Splitter must never write ledger state');
  assert.ok(h.lsStore.has('acsy_layout_v1'), 'Layout must save separately');
  h.releaseNextOpen();
  await h.drainMicrotasks(25);
  assert.equal(h.getEl('replayCount').textContent, '4/4');
  assert.equal(h.getEl('composerInput').disabled, false);
  assert.equal(h.getIdbData().rev, 40, 'IDB rev 40 must remain untouched');
}

// Test 7: Strict JSON import rejects malformed dates, missing date, control chars in ID (#07), cost on loan (#22), and overflow (#19/#32)
{
  const h = createHarness();
  await h.drainMicrotasks(20);
  const baseCount = h.getEl('replayCount').textContent;
  const badPayloads = [
    { schema_version: 1, events: [mkSale('dup'), mkSale('dup')] },
    { schema_version: 1, events: [mkSale('a\rb'), mkSale('a\nb')] },
    { schema_version: 1, events: [{ id: 'nodate', type: 'sale', amountSatang: 100 }] },
    { schema_version: 1, events: [mkSale('d1', 100, '2025-02-31')] },
    { schema_version: 1, events: [mkSale('d2', 100, '31/12/2568')] },
    { schema_version: 1, events: [{ id: 'd3', date: '2026-12-01', type: 'sale', amountSatang: 100, payMode: 'credt' }] },
    { schema_version: 1, events: [{ id: 'd4', date: '2026-12-01', type: 'loan', amountSatang: 100, costSatang: 32 }] },
    { schema_version: 1, events: [mkSale('o1', 999999999999999), mkSale('o2', 100)] },
    { schema_version: 1, events: [mkSale('o3', 1000000000000000)] },
  ];
  for (const p of badPayloads) {
    h.importJson(p);
    assert.equal(h.getEl('replayCount').textContent, baseCount, 'Malformed JSON import must be rejected: ' + JSON.stringify(p));
    assert.equal(h.getEl('toast').className.includes('err'), true);
  }
  // Valid Thai-digit date is normalized to canonical ASCII ISO (#21)
  h.importJson({ schema_version: 1, events: [mkSale('th1', 10000, '๒๐๒๖-๐๑-๐๑', 'thai-date')] });
  await h.drainMicrotasks(20);
  assert.equal(h.getIdbData().events[0].date, '2026-01-01', 'Thai digits in imported date must normalize to ASCII ISO');
  // Expense without expenseCode defaults to 5270 in editor (#22)
  h.importJson({ schema_version: 1, events: [{ id: 'ex1', date: '2026-01-01', type: 'expense', amountSatang: 100 }] });
  await h.drainMicrotasks(20);
  assert.equal(h.getIdbData().events[0].expenseCode, '5270');
}

// Test 8: Unique UUIDs, rev increments on every edit (kills M29), Undo restores length (kills M26), and preserves Replay cutoff (kills M37)
{
  const h = createHarness();
  await h.drainMicrotasks(20);
  h.setConfirm(true);
  h.getEl('btnReset').dispatchEvent({ type: 'click' });
  await h.drainMicrotasks(20);
  const revAfterReset = h.getIdbData().rev;
  h.getEl('composerInput').value = 'ขายของ 100 ต้นทุน 40';
  h.getEl('composerForm').dispatchEvent({ type: 'submit' });
  await h.drainMicrotasks(20);
  assert.ok(h.getIdbData().rev > revAfterReset, 'Every edit must increment rev (kills M29)');
  assert.equal(h.getIdbData().events[0].costSatang, 4000, 'Composer must preserve sale cost (kills M33)');
  const firstId = h.getIdbData().events[0].id;
  assert.ok(firstId.startsWith('e-'));

  h.getEl('composerInput').value = 'ขายกาแฟ 200';
  h.getEl('composerForm').dispatchEvent({ type: 'submit' });
  await h.drainMicrotasks(20);
  assert.notEqual(h.getIdbData().events[1].id, firstId);

  // Move Replay to 1/2, add third event via Batch, Undo -> must restore 1/2 (kills M26 & M37 & M34)
  h.getEl('replayPrev').dispatchEvent({ type: 'click' });
  assert.equal(h.getEl('replayCount').textContent, '1/2');
  h.getEl('composerInput').value = 'ขายของ 300\nขายของ 400';
  h.getEl('composerForm').dispatchEvent({ type: 'submit' });
  h.getEl('batchCommit').dispatchEvent({ type: 'click' });
  await h.drainMicrotasks(20);
  assert.equal(h.getEl('replayCount').textContent, '4/4');
  assert.equal(h.getEl('sumCash').textContent, '1,000.00', 'Batch commit must invalidate cached full ledger (kills M34)');
  h.getEl('btnUndo').dispatchEvent({ type: 'click' });
  await h.drainMicrotasks(20);
  assert.equal(h.getEl('replayCount').textContent, '1/2', 'Undo must restore pre-append length and Replay cutoff (kills M26 & M37)');
}

// Test 9: Delete on both sides of Replay cutoff (kills M36) & checked credit posts AR (kills M35)
{
  const h = createHarness();
  await h.drainMicrotasks(20);
  h.setConfirm(true);
  h.getEl('btnReset').dispatchEvent({ type: 'click' });
  await h.drainMicrotasks(20);
  // Add credit sale via Editor (kills M35)
  h.getEl('btnManualOpen').dispatchEvent({ type: 'click' });
  h.getEl('edAmount').value = '500';
  h.getEl('edCredit').checked = true;
  h.getEl('dlYear').value = '69';
  h.getEl('dlMonth').value = '11';
  h.getEl('dlDay').value = '05';
  h.getEl('editorForm').dispatchEvent({ type: 'submit' });
  await h.drainMicrotasks(20);
  assert.equal(h.getIdbData().events[0].payMode, 'credit', 'Checked credit box must save credit sale (kills M35)');
  assert.equal(h.getIdbData().events[0].date, '2026-11-05', '2-digit BE year 69 without blur must save 2026-11-05');
  assert.equal(h.getEl('sumCash').textContent, '0.00', 'Credit sale must not add cash');

  // Delete on both sides of Replay cutoff (kills M36)
  h.getEl('composerInput').value = 'ขาย 100';
  h.getEl('composerForm').dispatchEvent({ type: 'submit' });
  h.getEl('composerInput').value = 'ขาย 200';
  h.getEl('composerForm').dispatchEvent({ type: 'submit' });
  await h.drainMicrotasks(20);
  const allIds = h.getIdbData().events.map((x) => x.id);
  h.getEl('replayPrev').dispatchEvent({ type: 'click' }); // 2/3
  assert.equal(h.getEl('replayCount').textContent, '2/3');
  // Feed openEditor via direct click on first event? Use feed item helper via editing first ID:
  const feedEl = h.getEl('eventFeed');
  feedEl.dispatchEvent({ type: 'click', target: { closest: () => ({ dataset: { id: allIds[0] } }) } });
  h.getEl('edDelete').dispatchEvent({ type: 'click' });
  await h.drainMicrotasks(20);
  assert.equal(h.getEl('replayCount').textContent, '1/2', 'Deleting before Replay cutoff must decrement replayStep (kills M36)');
  // Delete after Replay cutoff (last event)
  feedEl.dispatchEvent({ type: 'click', target: { closest: () => ({ dataset: { id: allIds[2] } }) } });
  h.getEl('edDelete').dispatchEvent({ type: 'click' });
  await h.drainMicrotasks(20);
  assert.equal(h.getEl('replayCount').textContent, '1/1', 'Deleting after Replay cutoff must keep replayStep');

  // Invalid day 99 on blur keeps raw text and shows error (#23)
  h.getEl('btnManualOpen').dispatchEvent({ type: 'click' });
  h.getEl('dlDay').value = '99';
  h.getEl('dlDay').dispatchEvent({ type: 'blur' });
  assert.equal(h.getEl('dlDay').value, '99', 'Invalid blur must keep typed value visible');
  assert.equal(h.getEl('edError').classList.contains('hidden'), false, 'Invalid blur must display error');
  h.getEl('edCancel').dispatchEvent({ type: 'click' });
}

// Test 10: Batch stale edit invalidates commit (#17) & Composer stale choice blocked (#18)
{
  const h = createHarness();
  await h.drainMicrotasks(20);
  h.getEl('composerInput').value = '';
  h.getEl('btnBatchOpen').dispatchEvent({ type: 'click' });
  h.getEl('batchPasteInput').value = 'ขาย 111\nขาย 222';
  h.getEl('batchAnalyze').dispatchEvent({ type: 'click' });
  assert.equal(h.getEl('batchCommit').disabled, false);
  h.getEl('batchPasteInput').value = 'ขาย 910';
  h.getEl('batchPasteInput').dispatchEvent({ type: 'input' });
  assert.equal(h.getEl('batchCommit').disabled, true, 'Editing Batch textarea must disable Commit until re-analyzed (#17)');
  h.getEl('batchClose').dispatchEvent({ type: 'click' });

  h.getEl('composerInput').value = 'งง 560';
  h.getEl('composerForm').dispatchEvent({ type: 'submit' });
  assert.equal(h.getEl('quickFeedback').classList.contains('hidden'), false);
  h.getEl('composerInput').value = 'ขาย 789';
  h.getEl('composerInput').dispatchEvent({ type: 'input' });
  assert.equal(h.getEl('quickFeedback').classList.contains('hidden'), true, 'Changing composer input must clear stale choices (#18)');
}

// Test 11: Equal remote rev cannot silently replace local state (kills M32) & remote update clears Undo (#02)
{
  const h = createHarness({
    idbInitial: { schema_version: 1, rev: 5, events: [mkSale('local1', 10000)] },
  });
  await h.drainMicrotasks(20);
  h.triggerStorageEvent('acsy_ledger_v1', { schema_version: 1, rev: 5, events: [mkSale('r1', 90000), mkSale('r2', 90000)] });
  assert.equal(h.getEl('replayCount').textContent, '1/1', 'Equal remote rev must not overwrite local state (kills M32)');
  h.getEl('composerInput').value = 'ขาย 50';
  h.getEl('composerForm').dispatchEvent({ type: 'submit' });
  await h.drainMicrotasks(20);
  assert.equal(h.getEl('btnUndo').disabled, false);
  h.triggerStorageEvent('acsy_ledger_v1', { schema_version: 1, rev: 9, events: [mkSale('remote1', 50000)] });
  assert.equal(h.getEl('replayCount').textContent, '1/1');
  assert.equal(h.getEl('btnUndo').disabled, true, 'Remote replacement must clear Undo stack (#02)');
}

// Test 12: >2,000 events never writes LS even when IDB unavailable (kills M28) & pending log survives instant exit (#06)
{
  const bigEvents = Array.from({ length: 2001 }, (_, i) => mkSale('b' + i, 100));
  const hNoIdb = createHarness({
    noIdb: true,
    idbInitial: null,
  });
  hNoIdb.importJson({ schema_version: 1, events: bigEvents });
  await hNoIdb.drainMicrotasks(20);
  assert.equal(hNoIdb.lsStore.has('acsy_ledger_v1'), false, 'Over 2,000 events must never write full LS payload (kills M28)');

  // Test #06 pending op replay on startup
  const seed = { schema_version: 1, rev: 10, events: bigEvents };
  const pendingOp = {
    schema_version: 1,
    baseRev: 10,
    rev: 11,
    ops: [{ op: 'push', events: [mkSale('b2001', 31600, '2026-12-30', 'instant-exit')] }],
  };
  const hReplay = createHarness({
    idbInitial: seed,
    lsInitial: { acsy_pending_v1: JSON.stringify(pendingOp) },
  });
  await hReplay.drainMicrotasks(30);
  assert.equal(hReplay.getEl('replayCount').textContent, '2002/2002', 'Pending op must replay on startup (#06)');
  assert.equal(hReplay.getIdbData().events.length, 2002);
  assert.equal(hReplay.lsStore.has('acsy_pending_v1'), false, 'Pending log must clear after IDB commit');
}

// Test 13: Cross-tab modal conflict rejects stale save (#01)
{
  const h = createHarness({
    idbInitial: { schema_version: 1, rev: 1, events: [mkSale('e1', 10000)] },
  });
  await h.drainMicrotasks(20);
  h.getEl('btnManualOpen').dispatchEvent({ type: 'click' });
  // Simulate another tab committing rev 2 to IDB while Editor is open
  h.setIdbData({ schema_version: 1, rev: 2, events: [mkSale('e1', 10000), mkSale('e2', 20500)] });
  h.getEl('edAmount').value = '999';
  h.getEl('editorForm').dispatchEvent({ type: 'submit' });
  await h.drainMicrotasks(30);
  assert.equal(h.getIdbData().events.length, 2, 'Stale modal save must not overwrite remote IDB rev 2 (#01)');
  assert.equal(h.getIdbData().rev, 2);
  assert.equal(h.getEl('replayCount').textContent, '2/2');
}

// Test 14: Queued consecutive adds invalidate descendants on conflict (Codex #1)
{
  const h = createHarness({
    idbInitial: { schema_version: 1, rev: 2, commitId: 'c-2', events: [mkSale('base', 10100)] },
  });
  await h.drainMicrotasks(25);
  h.setManualOpen(true);
  h.getEl('composerInput').value = 'ขาย 505';
  h.getEl('composerForm').dispatchEvent({ type: 'submit' });
  h.getEl('composerInput').value = 'ขาย 506';
  h.getEl('composerForm').dispatchEvent({ type: 'submit' });
  // Remote tab commits rev 3 with 202 before A's first queued open finishes
  h.setIdbData({ schema_version: 1, rev: 3, commitId: 'c-remote-3', events: [mkSale('base', 10100), mkSale('rem', 20200)] });
  h.releaseNextOpen();
  await h.drainMicrotasks(30);
  h.releaseNextOpen();
  await h.drainMicrotasks(30);
  assert.equal(h.getIdbData().rev, 3, 'Second queued add must NOT overwrite winning rev 3 (Codex #1)');
  assert.equal(h.getIdbData().events.length, 2);
  assert.equal(h.getEl('sumCash').textContent, '303.00');
  assert.equal(h.lsStore.has('acsy_pending_v1'), false, 'Pending log cleared on conflict');
}

// Test 15: Pending log written for Undo, Reset, Sample, and JSON Import + QuotaExceededError toast (Codex #2, #3)
{
  const big = Array.from({ length: 2001 }, (_, i) => mkSale('u' + i, 100));
  const h = createHarness({ idbInitial: { schema_version: 1, rev: 10, events: big } });
  await h.drainMicrotasks(25);
  h.setManualOpen(true);
  h.getEl('composerInput').value = 'ขาย 888';
  h.getEl('composerForm').dispatchEvent({ type: 'submit' });
  assert.ok(h.lsStore.has('acsy_pending_v1'), 'Add must write pending op');
  h.getEl('btnUndo').dispatchEvent({ type: 'click' });
  const pendingUndo = JSON.parse(h.lsStore.get('acsy_pending_v1'));
  assert.equal(pendingUndo.ops[pendingUndo.ops.length - 1].op, 'delete', 'Undo must log inverse delete op (Codex #2)');
  h.setConfirm(true);
  h.getEl('btnReset').dispatchEvent({ type: 'click' });
  const pendingReset = JSON.parse(h.lsStore.get('acsy_pending_v1'));
  assert.equal(pendingReset.ops[pendingReset.ops.length - 1].op, 'reset', 'Reset must log reset op (Codex #2)');
  h.getEl('btnSample').dispatchEvent({ type: 'click' });
  const pendingSample = JSON.parse(h.lsStore.get('acsy_pending_v1'));
  assert.equal(pendingSample.ops[pendingSample.ops.length - 1].op, 'replace', 'Sample must log replace op');

  // QuotaExceededError surfaces warning immediately
  const hQ = createHarness({ idbInitial: { schema_version: 1, rev: 10, events: big }, throwQuotaOnPending: true });
  await hQ.drainMicrotasks(25);
  hQ.setManualOpen(true);
  hQ.getEl('composerInput').value = 'ขาย 999';
  hQ.getEl('composerForm').dispatchEvent({ type: 'submit' });
  assert.equal(hQ.getEl('toast').className.includes('err'), true, 'QuotaExceededError must surface warning immediately (Codex #3)');
}

// Test 16: Malformed pending logs are quarantined intact and never mutate IDB (Codex #4)
{
  for (const badPending of [
    { schema_version: 1, baseRev: 10, rev: 'bad', ops: [{ op: 'delete', id: '0' }] },
    { schema_version: 1, baseRev: 10, rev: 13, ops: [{ op: 'push', events: [mkSale('x3', 100)] }, null, { op: 'oops' }] },
    { schema_version: 1, baseRev: 10, rev: 12, ops: [{ op: 'delete', id: '0' }] }, // non-contiguous
  ]) {
    const raw = JSON.stringify(badPending);
    const seed = { schema_version: 1, rev: 10, events: [mkSale('0', 100), mkSale('1', 100)] };
    const h = createHarness({ idbInitial: seed, lsInitial: { acsy_pending_v1: raw } });
    await h.drainMicrotasks(30);
    assert.equal(h.getIdbData().rev, 10, 'Malformed pending must not advance IDB rev');
    assert.equal(h.getIdbData().events.length, 2, 'Malformed pending must not delete/add rows');
    assert.equal(h.lsStore.get('acsy_pending_v1'), raw, 'Malformed pending must be quarantined intact');
  }
  // Equal rev valid pending clears cleanly
  const hEq = createHarness({
    idbInitial: { schema_version: 1, rev: 10, events: [mkSale('0', 100)] },
    lsInitial: { acsy_pending_v1: JSON.stringify({ schema_version: 1, baseRev: 9, rev: 10, ops: [{ op: 'push', events: [mkSale('0', 100)] }] }) },
  });
  await hEq.drainMicrotasks(30);
  assert.equal(hEq.lsStore.has('acsy_pending_v1'), false);
}

// Test 17: Synchronous IDB.put throw & post-startup CORRUPT_REMOTE roll back cleanly (Codex #5, #13)
{
  const hThrow = createHarness({ idbInitial: { schema_version: 1, rev: 2, events: [mkSale('a', 10100)] } });
  await hThrow.drainMicrotasks(25);
  hThrow.setThrowOnPut(true);
  hThrow.getEl('composerInput').value = 'ขาย 505';
  hThrow.getEl('composerForm').dispatchEvent({ type: 'submit' });
  await hThrow.drainMicrotasks(40);
  assert.equal(hThrow.getEl('replayCount').textContent, '1/1', 'Sync IDB.put throw must roll back UI (Codex #5)');
  assert.equal(hThrow.getEl('toast').className.includes('err'), true, 'Sync IDB.put throw must show error toast');

  const hCorrupt = createHarness({ idbInitial: { schema_version: 1, rev: 8, events: [mkSale('a', 100), mkSale('b', 100)] } });
  await hCorrupt.drainMicrotasks(25);
  hCorrupt.setIdbData({ bad: 1 });
  hCorrupt.getEl('composerInput').value = 'ขาย 770';
  hCorrupt.getEl('composerForm').dispatchEvent({ type: 'submit' });
  await hCorrupt.drainMicrotasks(35);
  assert.equal(hCorrupt.getEl('composerInput').disabled, true, 'CORRUPT_REMOTE must disable editing (Codex #13)');
  assert.equal(hCorrupt.getEl('replayCount').textContent, '2/2', 'CORRUPT_REMOTE must roll back UI to last committed snapshot');
}

// Test 18: Corrupt LS + valid IDB surfaces valid IDB, preserves rev on reset; failed IDB open stays locked (Codex #12, #14)
{
  const hRec = createHarness({
    lsInitial: { acsy_ledger_v1: '{bad' },
    idbInitial: { schema_version: 1, rev: 10, events: [mkSale('a', 100), mkSale('b', 100)] },
  });
  await hRec.drainMicrotasks(25);
  assert.equal(hRec.getEl('replayCount').textContent, '2/2', 'Corrupt LS with valid IDB must show valid IDB ledger (Codex #12)');
  hRec.setConfirm(true);
  hRec.recReset.dispatchEvent({ type: 'click' });
  await hRec.drainMicrotasks(30);
  assert.equal(hRec.getIdbData().rev, 11, 'Recovery reset must preserve revision continuity (10 -> 11)');

  const hOpenFail = createHarness({ failIdbOpen: true, failDeleteDb: true });
  await hOpenFail.drainMicrotasks(25);
  hOpenFail.setConfirm(true);
  hOpenFail.recReset.dispatchEvent({ type: 'click' });
  await hOpenFail.drainMicrotasks(30);
  assert.equal(hOpenFail.getEl('composerInput').disabled, true, 'Failed delete/reset must keep editing locked (Codex #14)');
  assert.equal(hOpenFail.getEl('toast').className.includes('err'), true);
}

// Test 19: Claude Round-4 UX fixes (#2 confirm, #13 year 26, #14 batch keep unresolved, #15 sample auto-clear, #16 wheel, #20 Escape, #21 default note, #22 paste, #28)
{
  const h = createHarness();
  await h.drainMicrotasks(25);
  assert.equal(h.getEl('sampleBanner').classList.contains('hidden'), false, 'First run must show sample banner (#15)');
  // First real entry clears sample automatically
  h.getEl('composerInput').value = 'ขายกาแฟ 1200';
  h.getEl('composerForm').dispatchEvent({ type: 'submit' });
  await h.drainMicrotasks(25);
  assert.equal(h.getEl('replayCount').textContent, '1/1', 'First real entry must replace sample data (#15)');
  assert.equal(h.getEl('sumCash').textContent, '1,200.00');
  assert.equal(h.getEl('sampleBanner').classList.contains('hidden'), true);

  // Confirm cancel preserves books on Sample & JSON (#2)
  h.setConfirm(false);
  h.getEl('btnSample').dispatchEvent({ type: 'click' });
  assert.equal(h.getEl('replayCount').textContent, '1/1', 'Declining sample confirm must keep real entries (#2)');
  h.importJson({ schema_version: 1, events: [mkSale('j1', 500)] });
  assert.equal(h.getEl('replayCount').textContent, '1/1', 'Declining JSON confirm must keep real entries (#2)');
  h.setConfirm(true);

  // Numeric note rejected strictly (#28b)
  h.importJson({ schema_version: 1, events: [{ id: 'n1', date: '2026-12-01', type: 'sale', amountSatang: 100, note: 12345 }] });
  assert.equal(h.getEl('toast').className.includes('err'), true, 'Numeric note must be rejected (#28b)');

  // Editor year 26 -> 2026 (#13), cost 0.00 accepted (#28a), default note updates on type change (#21), Escape closes dropdown only (#20)
  h.getEl('btnManualOpen').dispatchEvent({ type: 'click' });
  h.getEl('edAmount').value = '300';
  h.getEl('edCost').value = '0.00';
  h.getEl('dlYear').value = '26';
  h.getEl('dlMonth').value = '12';
  h.getEl('dlDay').value = '30';
  h.getEl('edTypeMenu').classList.remove('hidden');
  h.sandbox.document.dispatchEvent({ type: 'keydown', key: 'Escape' });
  assert.equal(h.getEl('edTypeMenu').classList.contains('hidden'), true, 'Escape must close open dropdown (#20)');
  assert.equal(h.getEl('editorBackdrop').classList.contains('hidden'), false, 'Escape with dropdown open must NOT close editor (#20)');
  h.getEl('editorForm').dispatchEvent({ type: 'submit' });
  await h.drainMicrotasks(25);
  const saved = h.getIdbData().events[1];
  assert.equal(saved.date, '2026-12-30', 'Editor 2-digit year 26 must save 2026, not 1983 (#13)');
  assert.equal(saved.costSatang, 0, 'Cost 0.00 must be accepted as zero (#28a)');

  // Unfocused wheel on dlDay does NOT change day (#16)
  h.getEl('btnManualOpen').dispatchEvent({ type: 'click' });
  const dayBefore = h.getEl('dlDay').value;
  h.getEl('edAmount').focus();
  h.getEl('dlDay').dispatchEvent({ type: 'wheel', deltaY: 100 });
  assert.equal(h.getEl('dlDay').value, dayBefore, 'Unfocused wheel over date field must not change date (#16)');
  h.getEl('edCancel').dispatchEvent({ type: 'click' });

  // Batch commit keeps unresolved rows (#14) & paste preserves typed composer text (#22)
  h.getEl('composerInput').value = 'ขายเค้ก 990';
  h.getEl('composerInput').dispatchEvent({ type: 'paste', clipboardData: { getData: () => 'ขายชา 200\nโบนัส 5000' } });
  assert.equal(h.getEl('batchPasteInput').value, 'ขายเค้ก 990\nขายชา 200\nโบนัส 5000', 'Paste must preserve typed text (#22)');
  h.getEl('batchCommit').dispatchEvent({ type: 'click' });
  await h.drainMicrotasks(25);
  assert.equal(h.getEl('batchBackdrop').classList.contains('hidden'), false, 'Batch modal must stay open with unresolved rows (#14)');
  assert.ok(h.getEl('batchPasteInput').value.includes('โบนัส 5000'));
  // Stale batch edit blocks direct commit click
  h.getEl('batchPasteInput').value = 'ขายใหม่ 100';
  h.getEl('batchPasteInput').dispatchEvent({ type: 'input' });
  const countBefore = h.getIdbData().events.length;
  h.getEl('batchCommit').dispatchEvent({ type: 'click' });
  await h.drainMicrotasks(20);
  assert.equal(h.getIdbData().events.length, countBefore, 'Stale batch click must be blocked');
  h.getEl('batchClose').dispatchEvent({ type: 'click' });
}

// Test 20: Virtual scroll proportional scaling, multi-op replay baseRev, safe-int preflight, default note update, 500-line batch perf
{
  // 20a. Virtual scroll proportional scaling (>10M px)
  const hVs = createHarness();
  await hVs.drainMicrotasks(25);
  const vsCount = 162000;
  const vsEvents = Array.from({ length: vsCount }, (_, i) => mkSale('v' + i, 100));
  hVs.importJson({ schema_version: 1, events: vsEvents });
  await hVs.drainMicrotasks(30);
  const feedEl = hVs.getEl('eventFeed');
  const feedWin = feedEl.querySelector('.feed-window');
  const maxScroll = 10000000 - 600;
  feedEl.scrollTop = Math.floor(maxScroll / 2);
  feedEl.dispatchEvent({ type: 'scroll' });
  assert.ok(feedWin.innerHTML.includes('v81000') || feedWin.innerHTML.includes('v8099'), 'Midpoint virtual scroll must render middle rows');
  feedEl.scrollTop = maxScroll;
  feedEl.dispatchEvent({ type: 'scroll' });
  assert.ok(feedWin.innerHTML.includes(`v${vsCount - 1}`), 'Bottom virtual scroll must render final row');

  // 20b. Multi-op pending replay uses baseRev (10), NOT currentRev (12), catching rev 11 conflict
  const seedMulti = { schema_version: 1, rev: 10, commitId: 'c10', events: [mkSale('m0', 100)] };
  const pendingMulti = {
    schema_version: 1,
    baseRev: 10,
    rev: 12,
    ops: [
      { op: 'push', events: [mkSale('m1', 100)] },
      { op: 'push', events: [mkSale('m2', 100)] },
    ],
  };
  const hMulti = createHarness({
    idbInitial: seedMulti,
    lsInitial: { acsy_pending_v1: JSON.stringify(pendingMulti) },
    manualIdbOpen: true,
  });
  hMulti.releaseNextOpen(); // initial hydrate load
  await hMulti.drainMicrotasks(15);
  // Another tab commits rev 11 before replay's commit opens
  hMulti.setIdbData({ schema_version: 1, rev: 11, commitId: 'c11-rem', events: [mkSale('m0', 100), mkSale('rem', 500)] });
  hMulti.releaseNextOpen(); // replay commit open
  await hMulti.drainMicrotasks(35);
  assert.equal(hMulti.getIdbData().rev, 11, 'Multi-op replay must conflict against remote rev 11 (expectedBaseRev=10)');
  assert.equal(hMulti.getIdbData().events[1].id, 'rem');

  // 20c. preflightEvents safe-int overflow guard
  const hOv = createHarness();
  await hOv.drainMicrotasks(25);
  const ovEvents = Array.from({ length: 10 }, (_, i) => mkSale('ov' + i, 990000000000000));
  const beforeOv = hOv.getEl('replayCount').textContent;
  hOv.importJson({ schema_version: 1, events: ovEvents });
  assert.equal(hOv.getEl('replayCount').textContent, beforeOv, 'Safe-int overflow import must be rejected');
  assert.equal(hOv.getEl('toast').className.includes('err'), true);

  // 20d. Edit default note updates when type changes (Claude #21)
  const hNote = createHarness({ idbInitial: { schema_version: 1, rev: 1, events: [mkSale('n1', 100, '2026-12-01', 'ขายสินค้า')] } });
  await hNote.drainMicrotasks(25);
  hNote.getEl('eventFeed').dispatchEvent({ type: 'click', target: { closest: () => ({ dataset: { id: 'n1' } }) } });
  hNote.getEl('edType').value = 'expense';
  hNote.getEl('edExpense').value = '5210';
  hNote.getEl('editorForm').dispatchEvent({ type: 'submit' });
  await hNote.drainMicrotasks(25);
  assert.equal(hNote.getIdbData().events[0].note, 'ค่าเช่า', 'Default note must update to new type default on edit (#21)');

  // 20e. 500-line batch commit on 10,000-event ledger stays fast (Claude #28c)
  const tenK = Array.from({ length: 10000 }, (_, i) => mkSale('k' + i, 100));
  const hPerf = createHarness({ idbInitial: { schema_version: 1, rev: 1, events: tenK } });
  await hPerf.drainMicrotasks(25);
  const lines500 = Array.from({ length: 500 }, (_, i) => `ขายกาแฟ ${100 + i}`).join('\n');
  hPerf.getEl('btnBatchOpen').dispatchEvent({ type: 'click' });
  hPerf.getEl('batchPasteInput').value = lines500;
  hPerf.getEl('batchAnalyze').dispatchEvent({ type: 'click' });
  const t0 = Date.now();
  hPerf.getEl('batchCommit').dispatchEvent({ type: 'click' });
  const batchMs = Date.now() - t0;
  await hPerf.drainMicrotasks(25);
  assert.equal(hPerf.getIdbData().events.length, 10500);
  assert.ok(batchMs < 500, `500-line batch commit on 10k ledger took ${batchMs}ms (expected <500ms)`);
}

console.log(JSON.stringify({
  appTests: 'PASS',
  checks: 20,
  storageRevAndRecovery: true,
  crossTabAndUndoProtected: true,
  strictJsonImport: true,
  uniqueIds: true,
  dateLockAndStaleGuards: true,
  round3And4Covered: true,
}, null, 2));
