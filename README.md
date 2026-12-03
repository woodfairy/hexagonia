# Hexagonia

Monorepo for a browser-based, real-time 3D Catan & **2025 Seafarers** strategy game with server-authoritative rules, PostgreSQL 16 persistence, and a custom Sanzo Wada visual identity.

- **`apps/server`**: Fastify 5 + WebSocket backend (`@fastify/websocket`), Argon2id cookie sessions, optional reCAPTCHA registration protection, Zod-validated WebSocket actions, serialized per-match transitions, and PostgreSQL 16 persistence (`CURRENT_MATCH_SCHEMA_VERSION = 12`)
- **`apps/web`**: React 19 + Three.js 3D tabletop archipelago (GLSL ocean & sky shaders, all 9 biomes, 3D dice tray, interactive placement ghosts, quality tiers `low`–`ultra`, persistent 6-track soundtrack player with autoplay, 17 procedural Web Audio SFX, `web-haptics` support, and DE/EN localization)
- **`packages/shared`**: shared WebSocket/HTTP protocol types, scenario catalog, resource math, and configuration resolvers
- **`packages/rules`**: deterministic, server-authoritative rules engine covering the Base Game and all **9 official 2025 Seafarers scenarios** (3–4p & 5–6p, official fixed & variable layouts, special build phase & paired-player turns)

---

## Features & Scenarios

### Base Game & 2025 Seafarers Expansion
- **Base Game (`base.standard`)**: Official variable and beginner setups, 3–4p and 5–6p extended boards, robber, maritime & player trades, development cards, Longest Road / Largest Army.
- **Official 2025 Seafarers Scenarios (`seafarers.*`)**:
  1. *Heading for New Shores* (`seafarers.heading_for_new_shores`)
  2. *The Four Islands* / *The Six Islands* (`seafarers.four_islands`, `seafarers.six_islands`)
  3. *The Fog Islands* (`seafarers.fog_islands`) — live fog-tile discovery on ship build & instant yield/gold selection
  4. *Through the Desert* (`seafarers.through_the_desert`)
  5. *The Forgotten Tribe* (`seafarers.forgotten_tribe`) — discoverable harbor tokens placed on coastal edges/vertices
  6. *Cloth for Catan* (`seafarers.cloth_for_catan`) — villages, cloth supply & counters, pirate resource-or-cloth stealing
  7. *The Pirate Islands* (`seafarers.pirate_islands`) — pirate fleet patrol, warship upgrades, fortress assaults & capture
  8. *The Wonders of Catan* (`seafarers.wonders_of_catan`) — 5 unique 3D wonders with staged construction & victory conditions
  9. *New World* (`seafarers.new_world`) — interactive collaborative `scenario_setup` world editor (terrain tiles, number tokens, harbors, ready state)

### Visual Identity & Audio
- **Sanzo Wada CI Color System**: Every 2D HUD surface, SVG card, favicon, and 3D biome/shader color is derived strictly from Sanzo Wada's *Haishoku Sōkan* (`#12354e` *Dark Tyrian Blue* lacquer, `#f5ecc2` *Sulpher Yellow* washi parchment, `#e2b540` *Yellow Ocher* antique brass, `#a62c37` *Carmine Red* seals). See [`docs/color-ci.md`](docs/color-ci.md).
- **Soundtrack & SFX**: 6 original MP3 tracks (`apps/web/public/audio/songs/`) with automatic startup playback (browser gesture unlock), playlist cycle & single-track repeat modes, persistent preferences, plus 17 procedural Web Audio SFX and `web-haptics` tactile feedback.

---

## Development

### Prerequisites
- Node.js `22+` (with `corepack enable` for `pnpm@10.0.0`)
- Docker / OrbStack (for PostgreSQL 16)

### Local Setup
1. Copy `.env.example` to `.env`.
2. Start PostgreSQL 16:
   ```sh
   docker compose up postgres -d
   ```
3. Install workspace dependencies:
   ```sh
   pnpm install
   ```
4. Start backend and frontend in separate terminals:
   ```sh
   pnpm dev:server
   pnpm dev:web
   ```

To regenerate the canonical brand mark (`assets/img/hexa.svg`, `assets/img/hexa.png`) and all Sanzo Wada favicons/manifests:
```sh
pnpm --filter @hexagonia/web run generate:favicons
```

---

## Testing & Verification (`agent-verify`)

This repository uses the isolated snapshot verification runner documented in [`docs/agent-workflow.md`](docs/agent-workflow.md) and configured in [`.agent/verify.json`](.agent/verify.json):

```sh
# Risk-based targeted verification (submits an isolated snapshot job)
python3 scripts/agent-verify.py auto --tier targeted

# Specific profiles
python3 scripts/agent-verify.py submit typecheck rules-test server-test web-test
python3 scripts/agent-verify.py submit server-pg-integration   # real PostgreSQL 16 + HTTP + WS tests
python3 scripts/agent-verify.py submit web-e2e --final         # headless Chromium WebGL + UI E2E
python3 scripts/agent-verify.py submit full                    # full workspace build, typecheck & unit suites
```

Direct package test scripts (used inside CI and scheduler jobs):
- **Rules engine**: `pnpm --filter @hexagonia/rules exec vitest run`
- **Server unit tests**: `pnpm --filter @hexagonia/server run test:unit`
- **Server PostgreSQL 16 integration tests**: `pnpm --filter @hexagonia/server run test:integration` (uses `DATABASE_URL` if set, otherwise starts and cleans up an ephemeral `postgres:16-alpine` container)
- **Web unit tests**: `pnpm --filter @hexagonia/web run test:unit`
- **Web visual E2E**: `node apps/web/scripts/e2e-visual-verify.mjs`

---

## CI & Docker

### CI Quality Gate (`.github/workflows/docker-images.yml`)
Every non-docs pull request and push to `main`/`master` runs a mandatory `verify` job before any Docker image is built or published to GHCR:
1. Build shared & rules libraries (`pnpm run build:libs`)
2. Full workspace TypeScript check (`pnpm -r run typecheck`)
3. `@hexagonia/rules` Vitest suite
4. `@hexagonia/server` unit tests
5. `@hexagonia/server` PostgreSQL 16 integration tests (against a live `postgres:16-alpine` CI service)
6. `@hexagonia/web` Vitest unit tests

Only after `verify` succeeds do the multi-arch (`linux/amd64` + `linux/arm64`) Docker image jobs build and publish:
- `ghcr.io/woodfairy/hexagonia-server`
- `ghcr.io/woodfairy/hexagonia-web`

Set the optional repository variable `CI_ARM64_RUNNER` to a native arm64 runner label if you want `linux/arm64` packaging to run natively; otherwise it uses QEMU on `ubuntu-24.04`.

### Running with Docker Compose
`docker-compose.yml` pulls the prebuilt multi-arch images from GHCR by default (override `GHCR_OWNER` / `IMAGE_TAG` in `.env`):

1. Copy `.env.example` to `.env`.
2. If the GHCR packages are private, run `docker login ghcr.io`.
3. Pull and start the stack:
   ```sh
   docker compose pull
   docker compose up -d
   ```

The web image serves the built app via Nginx 1.30 on port `4173` and proxies `/api` and `/ws` internally to the `server` container. It includes both the standard production bundle and a React profiling bundle (`command: ["profiling"]`).

> **Note on Schema Version 12:** On startup, the server automatically checks open matches in PostgreSQL and cleanly resets any incompatible legacy matches (`schemaVersion < 12`) back to their open room (`match.terminated.schema_mismatch`).
