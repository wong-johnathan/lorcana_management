# Supplemental promo catalog

Collected 2026-11-30 from TCGCSV category 71, group IDs 23234 (Disney Lorcana Promo Cards), 17690 (D23 Promos), 23305 (Disney100 Promos), products and prices endpoints.
Only products marked Promo with a card type, collector number, ink type, and explicit Normal/Cold Foil/Holofoil subtype were included. Products already linked in the bundled LorcanaJSON catalog were excluded. No prices or speculative finish classifications are stored; regular TCGCSV sync supplies prices.
Holofoil is represented by the application's existing premium finish bucket (Lava marker), not an assertion about the actual foil pattern.
Negative external IDs (-TCGplayer product ID) distinguish supplemental printings; if the same TCGPlayer ID is already present in production with a canonical positive external ID the seeder skips it. When a later LorcanaJSON sync explicitly links the same product and no canonical row exists, the sync adopts the supplemental row by changing its external ID in place, retaining inventory references. If both already exist, it does not merge or delete either automatically.
