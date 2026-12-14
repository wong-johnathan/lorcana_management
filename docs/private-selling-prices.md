# Private selling prices in the Card Database

Sign in and open **Card Database**. **Show my selling prices** starts off and is remembered by account, including across devices. With it off, signed-in users see the current TCGplayer market quote in USD (synced through TCGCSV); their Collector display currency, if set, appears as a secondary quote. With it on, the original USD quote appears next to the private selling price. The display-currency preference does not affect suggestions. Suggestions are never used to create, edit, or reprice listings; public cards, price history, and inventory are unchanged.

## Set your rules

1. Open **Edit selling price rules**. The dialog keeps edits private until you select **Save rules**. Cancel or press Escape to discard the draft.
2. Choose **SGD · use the USD number** to treat US$5 as S$5, or **SGD · use my exchange rate** to convert the quote first. For **Custom currency**, enter a three-letter **Currency code** and a **Conversion rate** in units per USD. For example, MYR and 4.50 turn a US$10 quote into MYR 45.00 before the rule multiplier. A ×1.5 rule yields MYR 67.50. Minimums are interpreted in the selected currency and keep their numeric value when you switch. The rate is saved per account and stays fixed until you edit it.
3. Set rarity, Playable tag, multiplier and minimum. Blank rarity and **Any tag** match all values. Move specific rules above broader rules using the arrows. The first matching rule applies to each finish’s own quote. Rules are identified by position.
4. Preview a card and optionally simulate its Playable tag. Each suggestion is the larger of the minimum and the starting amount times the multiplier, rounded once to the nearest cent with half cents rounded up. For example, 0.35 × 1.5 gives 0.53.
5. Save to update the private grid and card details. Older finish-specific rules keep their existing scope until you save a new draft. Review their order before saving because the new rules cover all finishes.

The optional preset replaces the draft. It uses a 0.50 floor for Common cards, ×1.4 for Playable, ×1.5 for Legendary, and ×1.6 for Playable Legendary cards. It has no catch-all rule.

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
| PUT | `/rules` | `{ currencyMode, currencyCode, fxRate, rules }` (use `custom` with a three-letter code and positive rate, `fx` for SGD conversion, or `direct` with a null rate) |
| PUT | `/playable` | `{ cardIds, playable }` (1–200 card IDs, applies as one batch) |

Generate Prisma Client and apply the normal migration chain before starting the updated server. The custom currency migration adds a nullable currency code. Existing SGD settings are unchanged. Any saved open-currency settings become USD at a rate of 1 to preserve the numeric prices.
