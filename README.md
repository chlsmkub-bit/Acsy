# Acsy

Live demo: https://chlsmkub-bit.github.io/Acsy/

Single-file double-entry accounting web app (`index.html`).
Enter Thai business events to generate balanced journal entries, 4 financial statements, and a formula-driven `.xlsx` workbook locally in the browser.

## Features
- **31-account simplified Thai chart of accounts:** 9 assets (including contra-assets `1125`, `1215`, `1225` and `1140` prepaid expenses), 5 liabilities (including `2130` income tax payable and `2140` unearned revenue), 2 equity, 2 revenue (including `4200` other income), and 13 expense/tax accounts.
- **18 event types:** daily operations, credit sales and purchases, 6 `pay_ap` settlement targets (including credit equipment/intangible payables and accrued interest), prepaid operating vs prepaid interest subtypes (`op_expenses` / `op_interest`), non-cash adjustments (`depreciation`, `amortization`, `bad_debt`), and entered income tax amounts.
- **Integer satang math:** stores amounts in integer satang in JavaScript (not floating point for storage), formats with integer division/remainder, checks `Number.isSafeInteger`, and enforces Excel's 15-significant-digit ceiling (`9,999,999,999,999.99` THB). Excel sheets sum hidden integer-satang columns (`K:L` on `Journal`, `G:I` on `Trial_Balance`) and divide by 100 for display to prevent IEEE-754 drift at large totals.
- **Local rule-based Thai parser:** no AI API; evaluates all matching rules and holds when ambiguous, conflicting, or unrecognized; checks payer/payee polarity, card and instalment terms, loan repayment vs new loan, unpaid debtors, owner capital vs purchases, damaged/lost equipment, labeled IDs/account/tax/SKU/order numbers, satang and foreign currencies, unit-rate syntax, tax aliases (`VAT`/`WHT`), reversals, deposit refunds, cancellations, and relative or 2-digit dates.
- **6-sheet `.xlsx` export:** `Journal`, `Trial_Balance`, `Income_Statement`, `Changes_in_Equity`, `Balance_Sheet`, and `Cash_Flow` (Direct Method), with optional business name and period/as-of date subtitles in row 2.
  - `Journal` wraps rows in an Excel Table (`tblJournal`, `A5:O...`) with totals above data (rows 3-4) and all formula ranges starting at header row 5 so inserting rows above row 6 is counted automatically. Hidden columns `K:O` hold integer-satang helpers (`IF(I6="","",ROUND(I6*100,0))`), per-row sign/decimal/leg validation (`Err_row`), and per-entry balance checks (`Entry_bal`, `Entry_diff` using non-volatile `INDEX`/`ROW`); `H4` aggregates missing helpers, invalid rows, and unbalanced entries. `Trial_Balance` row 36 reconciles mapped totals against the entire `Journal`.
  - Writes Excel date serials (`yyyy-mm-dd`), strips illegal XML 1.0 control characters, escapes literal `_xHHHH_` sequences, truncates strings safely at 32,767 UTF-16 units, re-checks per-entry balances, row numbering/eventId 1:1 correspondence, account codes, cash-flow group/category pairs, `traceByAccount`, and all statement caches before export, and uses fixed ZIP timestamps.
- **Local storage and scale:** virtualized event feed (`62px` rows, proportional scroll mapping above 10M px, roving keyboard navigation), searchable/paginated `Journal` (`250` rows/page), cached 2-way cross-highlighting (with exact Cash Flow category matching), first-run sample banner that clears automatically on the first real entry, confirmation before replacing existing books with Sample or JSON import, batch review that retains unresolved rows, optional business name setting, Undo preserving Replay cutoff, UUID event IDs, strict JSON import validation (requiring string notes and valid ISO dates), and revision/lineage-checked atomic `IndexedDB` persistence with queued-descendant invalidation on conflict, synchronous `IDBObjectStore.put` error rollback, atomic pending-op replay for add/edit/delete/Undo/Reset/Sample/JSON (quarantining malformed logs), `QuotaExceededError` warnings, and a read-only recovery banner that surfaces valid `IndexedDB` data when `localStorage` is corrupt and stays locked until durable reset succeeds.
- **Offline single file:** embeds OFL 1.1 webfonts (`Inter` + `Noto Sans Thai`) and the logo; makes no external resource requests (checked across `src`, `href`, `url()`, and `srcset` attributes).

## Limits & Non-Goals
- **Single period per file:** no multi-period closing or opening-balance rollover (keep one `.json` backup per period).
- Does not compute or file Thai VAT, withholding tax (WHT), or corporate tax rules.
- Does not calculate depreciation schedules or fixed-asset disposal gain/loss.
- Not a multi-user ERP or cloud accounting service.

## Run Locally
Double-click `index.html` in a desktop browser.

## Development & Tests
Requires Node.js >= 18 (no npm packages required).

```bash
npm run build        # Bundle src/ + assets/ into index.html with integrity checks
npm test             # Run engine (442 parser cases), xlsx (382 sample formulas), and 20 app tests
npm run test:stress  # Run 10,000 & 100,000 entry stress tests
npm run check        # Run build + tests + stress tests
```

## Benchmarks
Measured with `npm run test:stress` on Windows / Node.js v24.19.0 (seeded PRNG covering all 31 accounts and 18 event types, including hidden validation columns `K:O` inside `tblJournal`):

| Scale | Journal Rows | Engine Compute | `.xlsx` Export | `.xlsx` Size | Node Heap After Export | Invariants |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 10,000 events | 28,282 | 41 ms | 724 ms | 31.29 MiB | 74.2 MiB | `ok` (`bsDiff = 0`, `cfDiff = 0`, `tbDiff = 0`) |
| 100,000 events | 281,624 | 381 ms | 7,033 ms | 322.24 MiB | 182.8 MiB | `ok` (`bsDiff = 0`, `cfDiff = 0`, `tbDiff = 0`) |

Also opened and recalculated in Desktop Microsoft Excel 16 (`CalculateFullRebuild()`, 0 formula errors):
- `empty.xlsx` (`414 ms`, `tbl=$A$5:$O$6`, all checks `0`)
- `sample.xlsx` (`Insert Table Rows Above` row 6 updates `I3 = 342249`, `Rent = 12999`, all checks `0`; `appendPair` with blank unused legs keeps `H4 = 0`)
- `two.xlsx` tamper probes (`pair-5` -> `H4 = 2`, `pair0` -> `H4 = 2`, `fraction 1.004` -> `H4 = 1`, offsetting `balance` -> `H4 = 2`)
- `dirty.xlsx` (`H4 = 0`, 1900 serials `1`/`59`/`61`, `=CMD|audit` and `_x0041_` kept as text)
- `prec100000.xlsx` (`25,992 ms`, exact `9,900,000,000,100.00` across `Journal` and `Income_Statement`, all checks `0`)
- `big100k.xlsx` (`289,522` rows, `329.22 MiB`, open `28,178 ms`, total with `CalculateFullRebuild()` `41,393 ms`, all checks `0`)

## Disclosure
Built as a personal open-source project with AI coding assistance; accounting rules, edge cases, UI direction, and verification criteria were set and reviewed by the repository owner.

## License
- Code: [MIT License](LICENSE)
- Embedded fonts (`Inter`, `Noto Sans Thai`): SIL Open Font License 1.1, see [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)
