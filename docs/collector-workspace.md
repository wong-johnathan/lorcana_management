# Collector workspace

Open **Inventory → Collector workspace** (authenticated). Five sections:
- **Overview**: priced collection value, total/unique counts, surplus value according to existing keep policy, valuation and recorded-cost coverage, finish/rarity/set breakdown, portfolio history and personal movers.
- **Completion**: set and finish progress against separate collection targets, missing quantities and priced completion cost. The default targets are saved in the current browser per user; individual variant goals are stored on the server.
- **Bulk edit** supports exact quantities, batch changes, and CSV or TSV imports. Use the exact Card ID template or an inventory CSV with four or seven columns. Imported missing rows/variants are left unchanged. Unknown or ambiguous identifiers are rejected. Stage a full import, then review up to 500 **changed** cards per atomic batch. Remaining changes stay staged for subsequent previews. Latest safe action can be undone in Inventory Activity.
- **Wishlist & costs**: desired total, target USD purchase price, priority, per-copy average acquisition cost, per-variant goal. Values are optional; absent prices/costs are not treated as known zero.
- **Ledger**: private purchase/sale records. The ledger records financial history only (it does not modify physical inventory or calculate FIFO). Users can enter a sale's acquisition cost to compute realised P/L.

Historical portfolio balance is reconstructed from recorded inventory operations and completed daily TCGCSV snapshots for up to 90 days. No balances are fabricated before recording began. The separate 'Today's holdings at past prices' mode measures a constant basket, and 1/7/30-day impacts use only copies with comparable prices; dates and coverage are shown. Missing prices are excluded from estimates.

USD is the storage and calculation basis. Display-only conversions to SGD/EUR/GBP use Frankfurter, cached for an hour; invalid/unavailable rates fall back to USD and last-known data is labelled. Selected rates are shared with card grid, price tables, price history, market movers, master set and inventory totals. Filters, exports and ledger inputs remain USD. The exchange rate is not a historical FX conversion.

Artwork: the client tries cached artwork, then original URL, then a local placeholder. The server retries a bounded queue of failed source/cache requests every 15 minutes, and failed redirects are not cached for a day. Catalog health is visible only to operators (database role or `OPERATOR_USERNAMES`; see README) and counts missing source art, uncached art, unpriced cards and supplemental promo records. See server/data/SUPPLEMENTAL_PROMOS.md for source and coverage constraints.

Schema changes are additive except the expansion of the inventory-preview action check to include EDIT. Existing inventory counts and public collection controls are preserved.

## Export inventory

Open **Inventory → Collection → CSV**. Choose **Export all**, apply a search or filter and choose **Export filtered**, or check individual cards and choose **Export selected**. Selections carry across filters and between Rows and Grid while CSV is open. **Select all shown** affects only the current results. **Clear selection** also clears hidden cards.

Each owned finish gets one row with Set Number, Card Number, Variant, Count, Name, Color, and Rarity. Name includes the subtitle when present. **Collector workspace → Bulk edit → Export selected CSV** uses saved inventory quantities and skips unowned cards. The separate Card ID template includes staged changes.
