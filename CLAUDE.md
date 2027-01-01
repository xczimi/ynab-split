# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

YNAB Split is a browser-only Vue 3 app (no backend) that loads Orange-flagged transactions from two YNAB budgets — one per partner — and works out who owes whom. It auto-designates transactions (transfers, household, trips), assigns each an owner, and presents a settlement balance grouped into trips and calendar quarters.

## Commands

```bash
npm start                  # Dev server on localhost:8080 (sets VUE_APP_REDIRECT_URI for local OAuth)
npm run build              # Production bundle to dist/build.js
npm test                   # All Jest suites
npm run check              # Tests + build — the single pre-push verification
npm test -- --coverage     # Coverage report (thresholds enforced)

npm test -- src/utils/designations/settlement.test.js   # One file
npm test -- -t "markSettled"                            # Tests matching a name
```

- Node 26 is pinned in `mise.toml` and `.nvmrc`; CI reads `.nvmrc`. Keep the two in step. Use `mise exec -- npm test` if the `node` on PATH isn't mise's. The dev server, webpack CLI and YNAB SDK need Node 22.18 or later.
- The project is ESM (`"type": "module"`); Jest runs untransformed via `--experimental-vm-modules`, so test files need explicit `.js` extensions on relative imports.
- There is no linter or formatter configured.
- Test runs print `console.warn` stack traces about `localStorage` being unavailable. That is expected: suites that don't mock `localStorage` fall through the loaders' `try/catch` to defaults.
- Pull requests run tests (with coverage thresholds) and the build (`.github/workflows/ci.yaml`). Pushes to `main` run tests, build, and deploy `public/` + `dist/` to GitHub Pages (`.github/workflows/gh-deploy.yaml`).
- The site is served from `/ynab-split/` on GitHub Pages, not the domain root. Bootstrap and Font Awesome are bundled from npm (`src/main.js`), and webpack's `publicPath: "auto"` is what makes the icon fonts resolve under that sub-path — don't hardcode an absolute path or add CDN copies back to `public/index.html`.

## Architecture

### Data flow

```
Budget.vue (×2) fetches via utils/transactions.js  → only Orange-flagged, since App.sinceDate
  → emits transactions-loaded → App.vue tags each with source: 'left' | 'right'
  → App.transactionsWithDesignations (computed)  ← the single pipeline output
      addHashtagsToTransactions:  household → transfer → custom rules → enrich (flags + ownerSide)
      processTransactionsWithTrips: drop household/transfers → group by date gaps → name trips
  → passed as a prop to every display component
```

All state lives in `App.vue` (Options API). Components are display-only and derive what they need from the `transactionsWithDesignations` prop; there is no store.

**Loading gate.** `transactionsWithDesignations` runs the pipeline only when *both* budgets are selected and neither is loading; otherwise it returns transactions with empty designations. Transfer detection needs both sides, so partial processing would produce wrong tags. Consequence: the Trip Analysis tab is *visible* with one budget, but trips only appear once both are loaded.

**Auto-tags go through the memo.** Rules append `#household` / `#transfer` / custom hashtags to the in-memory `memo`, then `enrichWithHashtagInfo` re-parses the memo into `hashtags`, `hasTransferTag`, `hasHouseholdTag`, `hasTripTag`. A hashtag the user typed in YNAB and one a rule added are therefore indistinguishable downstream (except via the `autoTaggedAs*` flags). Nothing is written back to YNAB, and manual edits in the UI are in-memory only.

### Designation system (`src/utils/designations/`)

Pure functions, apart from the `localStorage` loaders in `config.js`. `index.js` is the barrel and the import target for new code. `src/utils/designator.js` and `src/utils/trips.js` are thin legacy re-export wrappers that `App.vue` still imports through — don't add logic there.

- `processor.js` — orchestrates the pipeline order above.
- `rules/transferRule.js` — a transfer is a pair with equal absolute amount, **opposite signs**, different budgets, within 3 days. The opposite-sign requirement keeps a shared expense from being mistaken for its own reimbursement.
- `rules/householdRule.js` — user-selected category IDs first, then name patterns on category / category group (`defaultConfig.household`).
- `rules/ownerRule.js` — sets `ownerSide` (`'left' | 'right' | 'shared'`). Precedence: `#shared` > `#<person-slug>` > category→owner map > shared. Transfers skip this rule and are always `shared`.
- `rules/tripRule.js` + `extractors/tripGrouper.js` — consecutive transactions within a 2-day gap spanning 2+ unique dates form a trip; named from a manual `#trip…` hashtag or auto-generated (`trip2024Jan15`).
- `rules/categoryRule.js` — user-defined rules from `localStorage`.

**Reactive config.** `App.vue` passes `householdCategoryIds` and `ownership` into `addHashtagsToTransactions` from its own reactive state so the computed re-evaluates when settings change. The rules fall back to reading `localStorage` only when these aren't passed. Keep threading new settings through `userConfig` the same way — a `localStorage` read inside a rule is invisible to Vue.

### Settlement and Funded Groups

`settlement.js` and `groups.js` are the money logic. `docs/funded-groups.md` is the design note; §9 is the authoritative settlement model.

- **Sign convention:** a positive balance means the **right** person owes the **left** person. Everything (`contribution`, `net`, `runningBalance`) uses it.
- `transactionContribution(t)` = payer sign × `-amount` × the non-payer's share (0.5 shared, 0 if the payer owns it, 1 if the other person owns it).
- `computeSettlement` → `{ net, direction, series }`. `net` is the single source of truth for the headline; `App.vue`, `Budget.vue`, `BalanceTimeline.vue` and `FundedGroups.vue` all derive from it.
- **Clearings** are transfer-tagged transactions (settle-ups). They move the balance but belong to no group.
- `markSettled` walks the whole ledger oldest→newest and marks everything up to the *last* point where the running balance reached or crossed zero as settled. Strict by design: debt that was only partly paid down stays open.
- `buildGroups` partitions non-clearing transactions into `trip:<name>` or `quarter:<YYYY-Qn>` groups with status `settled | partial | open`. Each group's `runningBalance` is the full-timeline balance (clearings included) as of its last date, so the final group's `runningBalance` equals `net` by construction. Tests assert this reconciliation against the fixture — preserve it when changing either file.

### Conventions

- Amounts are YNAB **milliunits** (1000 = $1.00); negative = outflow.
- Dates are ISO strings in **America/Vancouver** via Luxon, and are compared lexicographically when sorting.
- Never mutate transactions; every pipeline stage returns new objects (`{ ...t, … }`).
- Browser storage — `sessionStorage`: `ynab_access_token`. `localStorage`: `ynab_left_budget_id`, `ynab_right_budget_id`, `budget_color_left`, `budget_color_right`, `custom_designations`, `household_category_ids`, `person_names`, `category_owners`.
- OAuth client ID and production redirect URI are in `src/config.json`; `VUE_APP_REDIRECT_URI` overrides the redirect at build time (webpack `DefinePlugin`).
- `window.ynabDebug` (`src/utils/debug.js`) exposes the processed transactions in the browser console — `ynabDebug.help()` lists commands. Prefer it over heavier tooling for inspecting live data.

## Testing

Unit tests sit next to their module (`*.test.js`); `test/integration.test.js` runs the full pipeline over `test/fixtures/sample-transactions.json` (161 transactions from two budgets — derived from real data, with IDs, payees, accounts, memo text and amounts obfuscated; dates, categories and hashtags are real) and acts as the oracle for transfer, trip, ownership and settlement behaviour.

Coverage is collected only from `src/utils/designations/**` and the two legacy wrappers (thresholds: 80% statements/functions/lines, 65% branches). Vue components and `transactions.js` have no tests, so logic that needs testing belongs in `designations/`, not in a component.

## Things that look live but aren't

- `README.md` and the logged-out landing copy in `App.vue` are inherited from the upstream YNAB API Starter Kit and don't describe this app.
- `HouseholdSummary.vue` is not mounted anywhere; `Transactions.vue` is imported in `App.vue` but never rendered.
- `docs/product.md` (product overview and requirements) predates ownership and Funded Groups in places — it still describes settlement as a halved running total and lists a Household Summary on the Joint Spending tab. Trust the code and `docs/funded-groups.md` where they disagree.
- `.scratch/` holds throwaway analysis scripts, not app code.
