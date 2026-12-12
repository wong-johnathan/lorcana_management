# Private selling prices in the Card Database

Sign in and open **Card Database**. **Show my selling prices** starts off and is remembered by account, including across devices. With it off, signed-in users see the current TCGplayer market quote in USD (synced through TCGCSV); their Collector display currency, if set, appears as a secondary quote. With it on, the original USD quote appears next to the private SGD suggestion. The display-currency preference does not affect suggestions. Suggestions are never used to create, edit, or reprice listings; public cards, price history, and inventory are unchanged.

## Set your rules

1. Open **Edit selling price rules** and choose a currency mode:
   - **Direct:** reuse the USD number as an SGD starting value. US$5 starts at S$5; this is not an FX conversion.
   - **FX:** multiply the USD quote by your own SGD-per-USD rate first. No live rate or default rate is supplied.
2. Add rules, or load the optional preset into the draft. Each rule has a name, rarity, finish, Playable tag filter, multiplier, and SGD minimum. Leave rarity blank, or choose **Any finish** / **Any tag**, to match without that condition. A rule's specified conditions must all match.
3. Use the arrows to place specific rules above broad ones. The first match wins. The result is `max(starting SGD × multiplier, minimum SGD)`, rounded once to the nearest cent, with half cents rounded up (US$0.35 × 1.5 is S$0.53 in Direct mode). Enter minimums in whole cents; S$1.005 is not valid.
4. Preview a loaded card and optionally simulate its Playable tag without saving or changing the tag. Save the rules when ready. The preset replaces the draft only; no rules are installed automatically.

The preset uses a S$0.50 floor for Common, ×1.4 for Playable, ×1.5 for Legendary **or** Cold Foil, and ×1.6 when Playable and either premium condition match. The common floor still applies when a more specific preset rule matches. The two premium conditions do not stack; there is no catch-all rule in the preset.

## Apply Playable tags

Use **Mark Playable** in a card's Database detail, or **Manage Playable tags** to select and review up to 200 cards before marking or untagging them together. The bulk selection is kept when you filter while tag mode is open. Tags are explicit, private, and attached to a catalog card (all its finishes), not inferred from ownership, deck lists, or card stats.

## Quotes and missing data

Each available finish has its own row. Normal and Holofoil require their own TCGCSV labels. `Foil` is accepted as the Cold Foil alias only for a card with the Cold Foil finish and only when no `Cold Foil` row exists. Quotes that cannot be paired to a finish are still visible in USD but aren't used in suggestions. A missing market quote never yields a suggestion, even with a minimum; a quote with no matching rule remains visible by itself. The optional PriceCharting comparison is deferred.

## API and migration

All `/api/selling-prices` endpoints require an active account; the server derives the account from the bearer token, not URL or body fields. Responses are private and non-cacheable. Browser tabs synchronize sign-in and sign-out; on a session change the Database discards unsaved pricing edits and cancels outstanding pricing requests. A write already processed by the server cannot be undone by cancelling it in the browser.

| Method | Path under `/api/selling-prices` | Body |
| --- | --- | --- |
| GET | `/` | Returns the toggle, selected currency mode, ordered rules and Playable card IDs |
| PUT | `/visibility` | `{ show }` |
| PUT | `/rules` | `{ currencyMode, fxRate, rules }` (`fxRate: null` for `direct`) |
| PUT | `/playable` | `{ cardIds, playable }` (1–200 card IDs, applies as one batch) |

Generate Prisma Client and apply the normal migration chain before starting the updated server. `server/prisma/migrations/20261212000000_private_selling_prices/migration.sql` creates two private tables with cascading foreign keys; it does not backfill or change existing settings, cards, quotes, listings, or history.
