# Lorcana Inventory Manager

A personal card inventory system for **Disney Lorcana TCG** collectors. Track your collection and browse the full catalog — all through a dark-themed responsive web app.

## Features

- **📊 Collection Tracking** — Track normal and foil/enchanted quantities separately. Stats dashboard shows unique cards, total count, and per-set completion breakdowns.
- **🔍 Full Card Database** — Browse every Lorcana card ever released with rich filtering by set, color, rarity, type, character, and ownership status (Owned / Not Owned).
- **eBay Singapore auctions** — Open **Movers** to browse Lorcana Grade 10 auctions ending soonest. Bookmark or share `/psa10` for listings matching “PSA 10”.
- **Playable stars** — Star a card in the Database to mark all its reprints and variants. Paste a [decklist](docs/private-selling-prices.md#import-and-export-playables) to add, remove or replace stars. Export your Playables as a text file.
- **Private Selling Prices** — Signed-in accounts can compare TCGplayer USD market quotes with private suggestions in SGD or a custom currency from [their own rules and Playable tags](docs/private-selling-prices.md).
- **👥 Multi-User** — Each collector gets their own account with JWT auth. Inventories are isolated per user.
- **📱 Responsive** — Bottom tab navigation on mobile, sidebar on desktop.
- **🔄 Auto-Synced Data** — Card data sourced from [LorcanaJSON](https://lorcanajson.org/), seeded on startup and refreshable when new sets drop.

## Binder scanner beta

Open `/beta/binder-test` directly or select **Binder** in [Ink Lab](spikes/002-artwork-lab/README.md) at `/beta/artwork-test`. The original scanner still runs locally. The binder page uses the app server and its seeded card catalog and works without building the standalone scanner assets.

1. On a phone, tap **Take photo** once and allow camera access. Tap the shutter for each page, use **Undo** to remove the last shot, and tap **Done** to review the photos. The rear camera stays open between shots and stops when you leave the camera or switch tabs. Browsers without live camera access can still use the phone’s single-photo picker. You can also use **Choose photos** or **Add photos** to select existing JPG, PNG or WebP files. Mix up to 12 photos per scan, each up to 20 MB. Use one page per photo and avoid overlapping views. Each visible pocket counts once. Hidden cards behind a visible card cannot be counted.
2. **Scan photos** sends one resized JPEG at a time to DeepSeek Flash for recognition. Successful pages stay in the tab during a retry. Ink Lab does not store the photos or results. Check for sensitive details in screenshots before scanning. DeepSeek processes the submitted images under its own policies.
3. Review quantities, choose uncertain printings, and check finishes. Duplicate copies of the same printing and finish share a row. Use the photo links to compare results, remove false matches or add missed cards. The multiplier starts at ×1 and can be set for all rows or individually. Each unit price is TCGplayer market USD times the multiplier, rounded to cents before multiplying by quantity. For uncertain printings with a matching title, the review shows catalog artwork and an estimated price or range. When Ink Lab thumbnails are available, the browser compares artwork locally to suggest likely printings without another DeepSeek request. Tap a thumbnail to select a printing. If the scanner only reads a name, the choices show subtitles, collector numbers, sets and available market prices. Tap **Show more** to see additional options. These pockets stay separate and unpriced until you choose a card. Use **Search** for other printings. Rows without a matching price are excluded from the total.
4. **Export CSV** before refreshing. Unconfirmed printings and prices stay blank in the CSV. This beta does not change inventory or saved selling rules.

**Photo orientation** — Ink Lab checks all four directions on your device before uploading. It marks corrected pages **Auto-rotated** and leaves uncertain photos as they are. Check the preview and tap the rotate arrow to turn a page clockwise. Rotating a scanned page clears that page’s result and resets review edits. Other successful pages keep their results.

**How matches work** — Tap the match label beside a photo link to see what DeepSeek read. The server checks the name, subtitle, cost, strength, willpower, ability text, collector number and set against the app’s LorcanaJSON catalog. A unique full title can match even when DeepSeek flags uncertainty. If only one printing exists for a name, the catalog can correct a misread subtitle. Conflicting numbers or stats require review. Shared character stats alone cannot distinguish reprints.

**Access and cost** — By default only signed-in [operators](docs/personal-ai.md) can scan. Configure the server's `DEEPSEEK_API_KEY` in environment mode or use a shared stored DeepSeek key. The scanner always uses the vision-capable `deepseek-flash` model. Disabling shared AI disables recognition. To let anyone with access to the deployment spend the shared scan budget, explicitly set `BINDER_PUBLIC_SCANS=true` and recreate the server container. Each photo or retry can incur a provider charge. A rolling limit of 60 starts per hour and three concurrent calls applies across all scans per server process. Each request accepts up to 3 MiB of JPEG data and up to 36 detected pockets.

## Tech Stack

| Layer    | Tech                                                              |
| -------- | ----------------------------------------------------------------- |
| Frontend | React 19, Vite, TypeScript, Tailwind CSS, React Router            |
| Backend  | Express 5, TypeScript, Prisma ORM                                 |
| Database | PostgreSQL 16                                                     |
| Auth     | JWT (bcrypt password hashing)                                     |
| Infra    | Docker Compose, Nginx reverse proxy, GitHub Actions CI/CD         |

## Quick Start (Docker)

```bash
# Clone
git clone https://github.com/wong-johnathan/lorcana_management.git
cd lorcana_management

# Launch dev stack (PostgreSQL + server + nginx + Vite dev server)
docker compose --profile dev up -d

# Open http://localhost:5173
```

The server auto-runs Prisma migrations and seeds the card database from LorcanaJSON on first start.

## Architecture

```
┌──────────────┐     ┌──────────────┐     ┌──────────────┐
│   React SPA  │────▶│    Nginx     │────▶│   Express    │──▶ PostgreSQL
│  (Vite dev)  │     │  (reverse    │     │   API (3001) │    (card data,
│  :5173       │     │   proxy)     │     │              │     users,
│              │     │  :80         │     │              │     inventory)
└──────────────┘     └──────────────┘     └──────┬───────┘
```

## Development (local, no Docker)

```bash
# Terminal 1: PostgreSQL
docker run --name lorcana-pg -e POSTGRES_USER=lorcana \
  -e POSTGRES_PASSWORD=lorcana -e POSTGRES_DB=lorcana_inventory \
  -p 5434:5432 -d postgres:16-alpine

# Terminal 2: Server
cd server
cp .env.example .env   # edit DATABASE_URL + JWT_SECRET
npm install
npx prisma migrate deploy
npm run seed
npm run dev             # :3001

# Terminal 3: Client
cd client
npm install
npm run dev             # :5173
```

## API Overview

### Auth
| Method | Endpoint              | Description            |
| ------ | --------------------- | ---------------------- |
| POST   | `/api/auth/register`  | Create account         |
| POST   | `/api/auth/login`     | Get JWT token          |

### Cards
| Method | Endpoint              | Description                          |
| ------ | --------------------- | ------------------------------------ |
| GET    | `/api/cards`          | List/search/filter all cards         |
| GET    | `/api/cards/:id`      | Single card details                  |
| GET    | `/api/cards/filters`  | Available filter values              |

### Inventory (authenticated)
| Method | Endpoint               | Description                  |
| ------ | ---------------------- | ---------------------------- |
| GET    | `/api/inventory`       | List user's collection       |
| GET    | `/api/inventory/stats` | Collection statistics        |
| POST   | `/api/inventory`       | Add card to inventory        |
| PATCH  | `/api/inventory/:id`   | Update quantity              |
| DELETE | `/api/inventory/:id`   | Remove card                  |

## Production Deployment

```bash
# Build and push Docker images to DockerHub
# (handled automatically by CI on push to main)

# On your server:
git pull
cat > .env <<'EOF'
JWT_SECRET=your-secure-secret
MINIO_ROOT_USER=your-minio-user
MINIO_ROOT_PASSWORD=your-minio-password
S3_PUBLIC_URL=https://minio.johnathanwwh.com
EOF
docker compose -f docker-compose.prod.yml up -d
```

Production uses pre-built images from DockerHub (`wongjohnathanwh741/lorcana-server`, `wongjohnathanwh741/lorcana-nginx`) and stores public profile images in MinIO. `S3_PUBLIC_URL` must stay browser-reachable; the current public hostname is `https://minio.johnathanwwh.com`.

### Operator access (optional)

Create your account first, then add the **existing, trusted login username(s)** to your server's `.env`:

```dotenv
OPERATOR_USERNAMES=jw1005,anotheradmin
```

Both Compose files pass this variable to the server. Names are comma-separated, case-insensitive in the configuration, and surrounding spaces are ignored. An unset/empty value grants no environment-based roles. Existing database-assigned `isOperator` roles still work; removing a name revokes the environment-based grant without changing database roles. Configured names are reserved from new public/Google registrations.

After editing the production Compose file and `.env`, recreate the server container (a restart alone does not change its environment):

```bash
docker compose -f docker-compose.prod.yml up -d --force-recreate server
```

Operator access includes the catalog-health tool. The Collector workspace only shows Catalog health to operators; the backend checks permission on every operator request. Watchtower updates images, not local Compose configuration.

### AI Market Intelligence (authenticated users)

Open **Intelligence** after login. Research covers only Iconic, Enchanted, Special, Promo and Epic printings; the database and inventory still include every rarity. The four-tab workspace uses historical TCGCSV data, shared DeepSeek reports and existing SearXNG search evidence. Add optional `INTELLIGENCE_DAILY_CARDS=6` to your `.env` to change the number of scheduled premium card reports (0 disables automatic card research only). Operators can run **Analyse All Collectibles** on the Intelligence Overview, with persistent progress, pause, resume and cancel; the manual queue is independent of the daily limit. Market Intelligence defaults to **DeepSeek V4 Pro + DeepSeek Search**, using the existing `DEEPSEEK_API_KEY`. Optional `.env` settings `DEEPSEEK_MODEL=deepseek-flash` and `AI_SEARCH_PROVIDER=searxng` switch to the cheaper model or the existing SearXNG provider respectively (`SEARXNG_URL` is used only for SearXNG). Compose passes these variables to the server; after editing an existing deployment's compose/environment, recreate the server container to apply the override. Price-only tools remain available if the AI provider is not configured. See [AI Market Intelligence](docs/market-intelligence.md) for data methodology, research signals and limits.

## CI/CD

GitHub Actions pipeline on every push to `main`:

1. **Type Check** — `tsc --noEmit` on both server and client
2. **Unit Tests** — PostgreSQL service container, migrations, test suites
3. **Build** — Production builds for server + client
4. **Docker Publish** — Builds and pushes images to DockerHub with `latest` and commit-SHA tags

## Project Structure

```
lorcana_management/
├── client/                    # React frontend
│   ├── src/
│   │   ├── components/        # CardGrid, CardDetail, FilterBar, Layout
│   │   ├── pages/             # InventoryPage, DatabasePage, LoginPage
│   │   ├── context/           # AuthContext
│   │   ├── services/          # API client
│   │   └── types/             # TypeScript interfaces
│   └── Dockerfile
├── server/                    # Express backend
│   ├── src/
│   │   ├── routes/            # auth, cards, inventory, sync
│   │   ├── middleware/        # JWT authentication
│   │   └── services/          # cardSync (LorcanaJSON), price sync, Market Intelligence
│   ├── prisma/
│   │   ├── schema.prisma      # Card, User, InventoryEntry
│   │   ├── migrations/
│   │   └── seed.ts
│   ├── data/
│   │   └── allCards.json      # LorcanaJSON dataset
│   └── Dockerfile
├── nginx/                     # Reverse proxy config + Dockerfile
├── docker-compose.yml         # Dev stack (with Vite HMR)
├── docker-compose.prod.yml    # Production stack (pre-built images)
└── .github/workflows/ci.yml   # CI/CD pipeline
```

## Data Model

- **Card** — Full Lorcana card data (name, color, set, rarity, stats, abilities, image) sourced from LorcanaJSON
- **User** — Username + bcrypt-hashed password, JWT auth
- **InventoryEntry** — Per-user, per-card: `quantity` (normal copies) + `foilQuantity` (foil/enchanted copies), with a unique constraint on `(userId, cardId)`

## Removing Marketplace and Messages from an existing installation

Stop the old server instances before upgrading. The normal Prisma deployment applies
`20261214000000_remove_marketplace_and_messages` and permanently deletes listings,
enquiries, messages, read states, reviews, references, reports, transactions and
their inventory activity. Pending inventory previews must be recreated. Current
inventory quantities, manual history, private ledger entries and profiles remain.

On the production MinIO installation (`S3_PUBLIC_URL=https://minio.johnathanwwh.com`),
the server checks that Prisma applied the migration before clearing listing photos
on startup. It retries failures every five minutes. Look for
`Removal migration applied and listing photo prefix verified empty` in server logs.

For other installations or previous storage locations, run the cleanup with the
original storage configuration and mounted uploads.

```sh
docker compose -f docker-compose.prod.yml exec server npx tsx scripts/removeListingPhotos.ts --apply
```

This removes only `listing-photos/` in the configured storage. For S3 or MinIO,
the command requires permission to list and delete object versions, including
delete markers. For local storage it uses the server's upload directory.
Repeat for any previous storage locations. Profile and card images are preserved.
