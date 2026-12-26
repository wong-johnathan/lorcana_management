# Hermes Context: Lorcana Inventory Manager

This file is the high-signal working context for AI contributors. Keep it concise and update it when architecture, workflows, or product contracts change.

## Project identity

- **Repo:** `wong-johnathan/lorcana_management`
- **Purpose:** A dark-themed Disney Lorcana TCG collection manager for browsing the card database, tracking a personal inventory, estimating master-set costs, checking market prices, and sharing read-only public collections.
- **Primary deployment model:** Docker Compose with prebuilt DockerHub images for production.
- **Important distinction:** This is the original Express/React app. A separate Next.js SEO rebuild exists in another repo; do not mix assumptions from that project into this one.

## Stack at a glance

| Layer | Technology | Key paths |
|---|---|---|
| Frontend | React 19, Vite, TypeScript, Tailwind CSS, React Router 7 | `client/`, `client/src/` |
| Backend | Express 5, TypeScript | `server/src/` |
| ORM / DB | Prisma, PostgreSQL 16 | `server/prisma/` |
| Auth | JWT + bcrypt, token stored in localStorage | `server/src/routes/auth.ts`, `client/src/context/AuthContext.tsx` |
| Card source | LorcanaJSON local/remote sync | `server/data/allCards.json`, `server/src/services/cardSync.ts` |
| Price source | tcgcsv.com bulk prices | `server/src/services/priceSync.ts` |
| Infra | Docker Compose, nginx, GitHub Actions | `docker-compose*.yml`, `nginx/`, `.github/workflows/ci.yml` |

## Runtime architecture

```text
Browser React SPA
  -> nginx / Vite dev proxy
  -> Express API on :3001
  -> PostgreSQL via Prisma
  -> MinIO/S3-compatible object storage for public profile images and cached card artwork

External data paths:
  LorcanaJSON -> allCards.json -> Card table
  tcgcsv.com  -> TcgcsvPriceSnapshot history + CardPrice current cache -> displayPrice on Card
  Search/SearXNG + DeepSeek -> MarketIntelligenceReport table
  Profile photos -> MinIO bucket -> https://minio.johnathanwwh.com/<bucket>/<key>
  Card artwork -> /api/card-images/:cardId -> MinIO card-image bucket, with Card.imageUrl fallback
```

The API is mounted under `/api`:

- `/api/auth` — register/login/config.
- `/api/cards` — card database, filters, card detail, master-set estimates, global TCGCSV price movers (`/price-movers`), and per-card TCGCSV price history (`/:id/price-history`) with variant/field/range controls, summary metrics, and empty reasons.
  - Price history reports `rangeStart` (the first priced point inside the selected range), so `changeAmount`/`changePercent` describe the whole window rather than the last two snapshots — a flat final day must not report 0.00% while the range moved.
  - It also reports `earliestSourceUpdatedAt`, `latestSourceUpdatedAt`, and `availableDays` (the day span the card's stored history actually covers). The chart hides range buttons wider than `availableDays` and offers `All` instead, so a window with no history is never selectable.
- `/api/card-images/:cardId` — app-controlled card artwork URL; serves MinIO/S3 cached copies when present, otherwise fetches `Card.imageUrl`, stores the image, updates card cache metadata, and falls back to the original URL on cache failure.
- `/api/inventory` — authenticated inventory CRUD, stats, CSV export, wipe, keep policy/overrides, and bulk trim of surplus copies.
- `/api/sync` — authenticated card sync and price sync, with progress/status endpoints.
- `/api/settings` — authenticated profile settings, currently public collection visibility.
- `/api/public` — read-only public collection endpoint.

## Product surfaces and current feature set

### Public / shared surfaces

- `/database` — searchable/paginated card database.
  - Filters: search, color, set, rarity, subtype/type, character, card type, ownership, price status/variant.
  - Sorts by numeric set number, numeric collector number, card number, then name; price sort is also supported.
  - Card clicks open `CardDetail`; direct route `/database/:cardId` exists for full card detail.
- `/master-set` — master-set cost calculator.
  - Estimates selected rarities and selected variants using configurable price field (`marketPrice`, `lowPrice`, `midPrice`, `highPrice`).
  - User-facing `Foil` aliases price rows like `Foil`, `Cold Foil`, and `Holofoil` where needed.
  - Drilldowns open in-page card-grid modals and support CSV export.
- `/market-movers` — Phase 1 global price movement leaderboard backed by `TcgcsvPriceSnapshot`.
  - Controls: window (`24h`, `7d`, `30d`, `90d`), movement type (`gainers`, `losers`, `volatile`, `dollars`), variant (defaults to all variants), rarity (`Common` through `Iconic`/`Enchanted`/`Epic`, or all), price field, and minimum thresholds (`minPrevPrice`, `minCurrentPrice`, `minChangePercent`, where the percent minimum ignores sign).
  - Variant defaults to all variants because Enchanted/Epic/Iconic cards are Holofoil-only printings in TCGCSV; pinning `Normal` silently hides them and the UI shows an inline hint when a premium rarity is selected.
  - Windows longer than the captured history return `NO_COMPARISON_RUN` with `earliestSourceUpdatedAt`, and the UI explains that history only goes back that far. Snapshot history currently starts around 2026-09-30, so `30d`/`90d` stay empty until daily snapshots accumulate.
  - The comparison run is the completed run **nearest the window target**, not the newest run at or before it: TCGCSV build timestamps drift by seconds daily, so the run *on* the target day could land a few seconds late and be skipped, quietly making "7D" an 8-day comparison with the choice flipping on that day's drift. A run more than one cadence (1 day) from the target is rejected so an undersized window is never labelled as a wider one.
  - A card missing from the comparison run falls back to its own nearest snapshot at or before the target, within one cadence. Upstream TCGCSV product drops would otherwise silently remove a card from every window even though it has prices on both sides of it.
  - Zero-change cards stay out of the ranked list by design, so `items` can be empty while cards were comparable. The response carries `comparedCount`, `unchangedCount`, `movedCount`, `gainersCount`, and `losersCount`, and the UI states "N of M comparable cards rose · K fell · J unchanged" (or why nothing matched) instead of showing a blank list that looks broken. Direction matters for the copy: an empty **Top gainers** list on an Iconic 7D window is really "no comparable cards rose — 3 fell. Try Top losers", and a minimum threshold that emptied the list must say so rather than blaming a quiet market.
  - It is market-wide only; inventory/portfolio gain-loss views are a later phase.
  - Every control is mirrored into the URL query (`window`, `type`, `variant`, `rarity`, `field`, `minPrevPrice`, `minCurrentPrice`, `minChangePercent`) so a view can be shared, bookmarked, or reloaded. The URL is the single source of truth: `client/src/utils/priceMoverParams.ts` parses/serialises it, only non-default values are written, unknown values degrade to defaults, and writes use `replace: true` so typing in a minimum field does not flood browser history.
- `/collection/:userId` — public read-only collection share page.
  - Only visible when the owner enables sharing in settings.
  - Reuses the database-style card grid and filters, but must remain read-only: no add/remove/wipe/stepper controls.
  - Includes collection stats and estimated value when prices exist.

### Authenticated surfaces

- `/inventory` — the user's collection.
  - Supports filters, stats, total value, missing-price count, per-set breakdown, CSV export, wipe, and item removal.
  - Supports both rows and grid views; the selected view is stored in localStorage.
  - Bulk trim (`POST /api/inventory/remove-extras`) cuts owned normal/foil/holofoil counts down to the current keep policy/overrides and reports `updatedEntries`, `deletedEntries`, and `removedCopies`.
- `/settings` — profile settings.
  - Public collection toggle and copyable public URL.
- Auth flows:
  - Login/register are username/password backed by bcrypt and JWT.
  - Registration can be disabled with `REGISTER=false`.
  - The client auto-logs out when JWTs are expired or when API returns `401` with `Invalid or expired token`.

### Inventory variant model

Inventory tracks three quantities per card:

- `quantity` — normal copies.
- `foilQuantity` — regular foil / Silver-style copies.
- `holofoilQuantity` — premium/holofoil-style copies.

Variant availability comes from LorcanaJSON `Card.foilTypes`, not hardcoded rarity rules. Reuse `client/src/utils/cardVariants.ts` for UI derivation. The backend validates requested quantities against available variants; UI hiding is not the security boundary.

Typical mapping:

- `None` -> Normal.
- `Silver` -> Foil.
- premium foil types such as `Lava`, `Magma`, `Satin`, `Lore`, `Glitter`, `Tinsel`, etc. -> Holofoil.

### Card detail and Market Intelligence

`CardDetail` is a full-screen modal used by database, inventory, master-set, and public collection flows. It shows large art, stats/abilities, current prices, a lightweight TCGCSV historical price chart, market links, collection counts, add controls when allowed, and links to Intelligence for eligible printings.

Market links use card name/subtitle/card number where appropriate:

- eBay sold/live/auction queries include short card number.
- TCGPlayer and Facebook queries use name/subtitle without card number.

Signed-in users can open [Market Intelligence](docs/market-intelligence.md) for premium card research. The Intelligence workspace also handles scheduled and operator bulk research.

## Data model summary

Prisma models live in `server/prisma/schema.prisma`:

- `Card` — Lorcana card metadata, original `imageUrl`, optional MinIO/S3 card-image cache metadata (`imageObjectKey`, `imageCachedAt`, `imageContentType`), LorcanaJSON external ID, optional TCGPlayer ID, display price, `foilTypes`, relations to prices/inventory.
- `CardPrice` — current per-card price rows by variant with low/mid/high/market prices.
- `TcgcsvPriceSnapshotRun` / `TcgcsvPriceSnapshot` — daily historical TCGCSV price snapshots keyed by source build timestamp, product ID, and variant. These preserve prices even before LorcanaJSON maps a card to `tcgPlayerId`.
- `MarketIntelligenceReport` and `MarketIntelligenceBulkJob` — shared research and operator job progress.
- `User` — username, optional password hash / Google identity, verified email timestamp, public sharing flag.
- `UserProfile` — optional public profile fields and profile image URL/object key.
- `InventoryEntry` — one row per user/card with normal, foil, and holofoil counts.
- `UserInventoryPolicy` / `CardRetentionOverride` — default and per-card keep quantities used by bulk trim.

When schema changes, commit both `schema.prisma` and a matching migration directory under `server/prisma/migrations/`. CI/prod use `npx prisma migrate deploy`; a green TypeScript build does not prove migrations are correct.

## What has already been done

High-level completed work in this repo:

- Core React SPA + Express API + PostgreSQL/Prisma foundation.
- JWT auth with configurable registration, token-expiry handling, and auth-gated routes.
- LorcanaJSON card ingestion from local JSON and remote refresh.
- Card database with rich filters, pagination, numeric set/card ordering, card detail modals, and price filters.
- Personal inventory CRUD with normal/foil/holofoil counts, value stats, CSV export, and wipe support.
- Variant-aware inventory controls based on LorcanaJSON `foilTypes`.
- tcgcsv bulk price sync with scheduled daily refresh at 21:00 UTC, startup freshness check, current-price cache updates, daily historical snapshot storage, a global `/market-movers` price movement leaderboard, and a CardDetail price-history chart backed by `TcgcsvPriceSnapshot`.
- Market Intelligence research and operator bulk jobs for selected rarities.
- Public collection sharing with read-only database-style card grid.
- Master-set cost calculator with variant/rarity selection, price-field selection, drilldown modals, and CSV export.
- Production Docker Compose, nginx reverse proxy, GitHub Actions CI/CD, and DockerHub image publishing.
- Old scanner flows were removed. The standalone browser experiment at `/beta/artwork-test` in `spikes/002-artwork-lab/` compares pHash, ORB and MobileNetV3 on uploads, synthetic tests and a single camera capture. See its README for build and verification commands.
- Marketplace, enquiry/messaging, in-app notifications, Extras for Sale listings, and profile trade references were removed end to end (code, routes, UI, tests, and tables) via the `20261010141500_remove_marketplace_and_messages` migration. The app is deliberately scoped to the card database, inventory, price tracking, Market Intelligence, and outbound links to TCGplayer/CardTrader/Cardmarket/eBay.

## Known constraints and traps

- **Marketplace and messaging are intentionally absent.** Do not reintroduce listings, enquiries, offers, reservations, notifications, or profile references. `MarketplaceLink` is only the outbound card-shop link button; its name is legacy.
- **Artwork test is a standalone top-level document.** Vite and nginx serve `/beta/artwork-test` before the SPA fallback. It has no login, API calls or inventory writes. Open the path with a document navigation. The nginx build prepares the scanner while the client scripts stage it under the generated `public/beta/artwork-test/` folder. Its OpenCV and ONNX runtimes, model, reference data and test images are build outputs. Do not commit them or add production scanner dependencies without an explicit request.
- **LorcanaJSON coverage gap:** It covers expansion/quest sets, not all promos/championship/league/event exclusives. Promo support needs a supplemental source/seed plan.
- **tcgcsv data can be partial:** Some group price endpoints return missing data. That is often upstream data absence, not a local bug.
- **New sets may lack `tcgPlayerId`:** Price sync depends on LorcanaJSON external links. If IDs are missing, price matching will be zero even when tcgcsv has prices.
- **Express route order matters:** Specific routes such as `/filters`, `/master-set/estimate`, and `/:id/price-history` must be registered before generic `/:id` handlers.
- **Auth expiry chain matters:** Keep the API client's 401 `auth:expired` event and `AuthContext` listener intact.
- **SPA cache trap:** New routes can appear broken in normal browsers if nginx serves a cached `index.html`; production nginx should avoid long-lived caching for the HTML shell while keeping hashed assets cacheable.
- **Public collection must stay read-only:** Reuse display components carefully; do not leak authenticated inventory actions into public routes.
- **Profile images use MinIO in production:** Compose sets `OBJECT_STORAGE_DRIVER=s3`, internal `S3_ENDPOINT=http://minio:9000`, and browser-facing `S3_PUBLIC_URL=https://minio.johnathanwwh.com`. Existing old-host URLs are migrated from `https://lorcana-minio.johnathanwwh.com` to the new hostname.

## Contribution workflow

1. **Start from the real code, not memory.** Inspect the relevant route/component/schema before editing.
2. **Keep contracts aligned across layers.** If API response shape changes, update `client/src/types/index.ts`, `client/src/services/api.ts`, affected UI, server route, and Prisma migration if needed.
3. **Prefer shared helpers over duplicate logic.** Variant behavior belongs in `client/src/utils/cardVariants.ts` and backend validation helpers, not per-page ad hoc conditions.
4. **Preserve route behavior.** Public routes (`/database`, `/master-set`, `/collection/:userId`) must work without auth. Authenticated routes (`/inventory`, `/settings`) must remain gated.
5. **Use user-visible errors for async actions.** Sync/research/import buttons should not fail silently with only `console.error`.
6. **Do not add dependencies casually.** This is a small full-stack app; earn every new package.
7. **Commit migrations with schema changes.** Never rely on generated Prisma client changes alone.
8. **For docs-only changes, at minimum run a diff/status check. For code changes, run the CI-equivalent checks below before pushing.**

## Local verification commands

From repo root:

```bash
# Server
cd server
npm ci
npx prisma generate
npx tsc --noEmit

# Client
cd ../client
npm ci
npx tsc --noEmit
npm run build

# Compose validation from repo root
cd ..
docker compose config
docker compose -f docker-compose.prod.yml config
```

Both packages define `test:coverage` (Vitest) with a 90% branch/statement/function/line threshold. Client E2E uses Playwright: `cd client && npx playwright test`.

## Push / CI expectations

GitHub Actions runs on pushes and pull requests targeting `main`:

1. **Type Check** — server/client install, Prisma generate, `tsc --noEmit`.
2. **Unit Tests** — migrations against PostgreSQL, then skips if no test script exists.
3. **Build** — server `tsc`, client `npm run build`.
4. **Build & Push Docker Images** — main push only, publishes server and nginx images to DockerHub.

After pushing to `main`, check the Actions run and do not call the work complete until CI is green or the failing job is identified.
