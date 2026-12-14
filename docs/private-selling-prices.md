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

Sign in and tap the star on a Database card or in its details, even with selling prices hidden. A gold star marks every printing of that card as Playable for your account. Tap any of those stars to remove the tag from the whole group. Each printing and finish keeps its own market quote.

The Database shows both the number of distinct Playables and the number of catalog printings they cover. Choose **Playable only** or **Non-playable only** to filter the full catalog alongside your other filters.

To start over, choose **Clear all Playables**, review the account totals, then confirm **Clear all stars**. This includes cards hidden by filters. Your inventory, selling rules and other users’ stars stay unchanged.

## Import and export Playables

Choose **Import Playables** in the Card Database. Paste decklist text from Dreamborn or duels.ink, or load a UTF-8 `.txt` file. Use one full card title per line. You can mix formats.

```text
4 Elsa - Snow Queen
4x Mickey Mouse - Brave Little Tailor
A Whole New World
```

| Mode | Effect |
| --- | --- |
| **Add to existing** (default) | Star new cards and keep all existing stars. You can add several decks in succession. |
| **Remove from existing** | Unstar only the cards on the list. |
| **Replace all** | Keep exactly the cards on the list. Review the removals and choose **Confirm replacement**. |

Choose **Preview list** to see the matches across the full catalog. Quantities and duplicate printings count once. Include the subtitle for characters with multiple versions. Choose a suggested correction, skip a line or edit the list to resolve every uncertain match before saving. Changes apply to all reprints and variations, including cards outside your current filters. Inventory quantities and selling rules stay unchanged.

Use **Export Playables** to download your account’s stars as `lorcana-playables.txt`. The file contains one line per card family with a quantity of 1. You can import it later using **Replace all** to restore your selection.

The maximum input is 256 KB, 5,000 non-empty lines and 256 characters per line. A list must match at least one card. Use **Clear all Playables** to remove every star.

## Quotes and missing data

Each available finish has its own row. Normal and Holofoil require their own TCGCSV labels. `Foil` is accepted as the Cold Foil alias only for a card with the Cold Foil finish and only when no `Cold Foil` row exists. Quotes that cannot be paired to a finish are still visible in USD but aren't used in suggestions. A missing market quote never yields a suggestion, even with a minimum; a quote with no matching rule remains visible by itself. The optional PriceCharting comparison is deferred.

## API and migration

All `/api/selling-prices` endpoints require an active account; the server derives the account from the bearer token, not URL or body fields. Responses are private and non-cacheable. Browser tabs synchronize sign-in and sign-out; on a session change the Database discards unsaved pricing edits and cancels outstanding pricing requests. A write already processed by the server cannot be undone by cancelling it in the browser.

| Method | Path under `/api/selling-prices` | Body |
| --- | --- | --- |
| GET | `/` | Returns the toggle, selected currency mode, ordered rules and the Playable summary (`playableFamilyCount` and expanded `playableCardIds`) |
| PUT | `/visibility` | `{ show }` |
| PUT | `/rules` | `{ currencyMode, currencyCode, fxRate, rules }` (use `custom` with a three-letter code and positive rate, `fx` for SGD conversion, or `direct` with a null rate) |
| PUT | `/playable` | `{ cardIds, playable }` (1–200 card IDs, applies to whole families and returns the updated summary) |
| DELETE | `/playable` | Clears the signed-in user’s stars and returns the empty summary |
| POST | `/playable/import` | Preview `{ text, mode }` with mode `add`, `remove` or `replace`. Returns matches, duplicate count, issues, replacement removals and a revision. |
| PUT | `/playable/import` | Apply `{ text, mode, revision }` atomically. Replace also requires `confirmReplace: true`. The server rechecks the preview and returns 409 if the stars changed. |
| GET | `/playable/export` | Returns `{ text }` for the signed-in account. |

Signed-in clients can filter `GET /api/cards` with `playable=yes` or `playable=no` before pagination.

Generate Prisma Client and apply the normal migration chain before starting the updated server. The custom currency migration adds a nullable currency code. Existing SGD settings are unchanged. Any saved open-currency settings become USD at a rate of 1 to preserve the numeric prices.


The Playable families migration groups existing tags by card type and full title, including subtitle. Full catalog syncs also follow reprint, variant and promo links, including renamed editions. Existing stars automatically cover newly synced members of the same family.
