# Hexagonia — Offene Punkte & Release-Checkliste

> **Stand:** Lokaler Arbeitsstand auf Basis von `4ca97a4` (`master`).
> Track 1 (offizielle 2025-Seefahrer-Erweiterung + Server-Hardening + Gate-1-Review), Track 2 (Clean-Break 3D-Engine, Game-UI, Sanzo-Wada-CI-Farbsystem + Gate-2-Review) sowie alle unten als erledigt markierten Produktions-, Test-, Bundle-, CI-, Favicon-/Doku- und Soundtrack-Player-Arbeiten sind implementiert und automatisiert verifiziert.

Nachfolgend ist der aktuelle Stand aller Punkte für Produktion, Geräte-QA und Wartbarkeit dokumentiert.

---

## 1. Vor dem Produktiv-Rollout (Hohe Priorität)

- [x] **GitHub-Actions-Build prüfen (`.github/workflows/docker-images.yml`)**
  - Geprüft via `gh run view 47109864292` (Commit `4ca97a4`, beinhaltet `727d818`; Lauf `47109487553` wurde lediglich durch `concurrency: cancel-in-progress` abgelöst): `changes`, `prepare-contexts`, `package-web-amd64`, `package-web-arm64`, `package-server-amd64`, `package-server-arm64` und `merge` sind vollständig grün durchgelaufen (4m31s).
  - Zusätzlich werden sowohl Standard- als auch Profiling-Web-Build (`pnpm build:web` + `pnpm build:web:profiling`) lokal über `agent-verify.py` (`web-build`) geprüft.
- [x] **Live-PostgreSQL- & Schema-v12-Smoke-Test (lokal gegen echtes PostgreSQL 16)**
  - Vollständige PostgreSQL-16-Integrationssuite in `apps/server/tests/postgres.integration.test.ts` + Runner `apps/server/scripts/run-pg-integration.mjs` (`server-pg-integration` in `.agent/verify.json`) erstellt und gegen einen echten `postgres:16-alpine`-Container ausgeführt.
  - Abgedeckt: transaktionale Match-Erstellung/Transitions-Rollbacks, automatischer Startup-Reset inkompatibler `< v12`-Partien (`resetLegacyMatches` -> `match.terminated.schema_mismatch`) bei Erhalt von `v12`-Partien, Auth/Cookies/Locale-Persistenz, reCAPTCHA (`fail-closed`, `fail-open`, gültiges Token), Raum-/Match-Lifecycle, Server-Neustart mit WebSocket-Reconnect, `match.unsubscribe` sowie Admin-CRUD/Match-Reset-/Room-Close-Schutzregeln (Siegesbildschirm & Rückkehr in die Lobby werden zusätzlich im Browser-E2E `web-e2e` und `web-multiplayer-e2e` geprüft).
  - Dabei wurde zudem ein echter WebSocket-Auth-Race-Bug in `apps/server/src/app.ts` behoben (sofort nach Upgrade eintreffende Frames werden jetzt synchron gepuffert, bevor `getUserFromRequest` auflöst).
- [ ] **Produktiv-Datenbank vor Rollout prüfen (Live-Server-Check)**
  - Vor dem Produktiv-Deploy auf dem Zielserver prüfen, ob offene Partien mit älterem Schema (`< 12`) beendet oder angekündigt werden sollten (beim Server-Start setzt `resetLegacyMatches` inkompatible Partien automatisch sauber in den Raum zurück).
- [x] **Echter Multi-Client-WebSocket-Durchlauf**
  - Automatisierter 3-Browser-E2E-Test (`apps/web/scripts/e2e-multiplayer-verify.mjs`, Profil `web-multiplayer-e2e`) gegen echten Fastify-Server (`apps/server`) und echtes PostgreSQL 16 implementiert und bestanden (`0` Konsolenfehler): 3 echte Registrierungen/Logins, Raum erstellen & per Code beitreten, Match-Start, Live-Fastify-Neustart mit automatischem WebSocket-Reconnect aller 3 Browser, Live-Spielerhandel (Angebot + Annahme über Trade-Ribbon), gleichzeitiger 7er-Abwurf über 2 Browser ohne Race, Räuber-/Piraten-Banner und sauberer Match-Austritt (`match.unsubscribe`).

---

## 2. Geräte-, Browser- & Szenario-QA (Mittlere Priorität)

- [x] **Automatisierte Cross-Browser-Prüfung (Chromium, Firefox, WebKit / Safari-Engine)**
  - Alle 3 Browser-Engines (Chromium, Firefox, WebKit) auf `390×844` Hochformat und `844×390` Querformat inkl. simulierter Notch-Safe-Area-Insets (`--safe-top`, `--safe-bottom`) und 6-Track-Musikplayer geprüft: `60–61 FPS`, `0` horizontaler Überlauf, `0` Konsolenfehler.
  - Durch Cross-Browser-QA entdeckte und behobene Defekte: ungültiges `<svg height="auto">` in `apps/web/src/art/ScenarioArt.tsx` (Chromium/WebKit-Fehler), 6-px-Überlappung zwischen Crest-Bar und Spielerleiste im Handy-Querformat (`apps/web/src/game-ui/styles/hud.css`), fehlende `web-haptics`-Verdrahtung und verfrühtes Entfernen der Audio-Unlock-Listener sowie Async-Play/Pause-Race in `apps/web/src/audio/soundEngine.ts`.
  - Persistenter **Soundtrack-Player (`MusicPlayerPill`)** mit automatischer Wiedergabe beim Start (*Build It Up* auf der Startseite -> *Hexagonia* nach Login, Zyklus über alle 6 Songs oder Einzeltitel-Loop, `localStorage`-Persistenz) auf allen Screens (TitleScreen, HarborLobby, ChartTableRoom, TopCrestBar + SettingsModal) wiederhergestellt.
- [ ] **Physische Mobilgeräte-Stichprobe (echtes iPhone / Android-Handy)**
  - Auf echter Mobil-Hardware nach dem Rollout kurz gegenprüfen: Multi-Touch-Pinch-Zoom/Orbit-Haptik, Taptic-Engine-Ausgabe, Lautsprecher-Autoplay nach erstem Tippen sowie reale Thermik/GPU-Last in den Qualitätsstufen `low` / `medium` / `high` (Qualitätsstufen-Umschaltung ist in `web-e2e` bereits automatisiert verifiziert).
- [x] **UI- & 3D-Verifikation aller Spezial-Szenarien (Screenshots + DOM-/Unit-Checks)**
  - `apps/web/scripts/e2e-visual-verify.mjs` (`web-e2e`) auf 18 visuelle & DOM-geprüfte Szenen erweitert und per Screenshot-Prüfung abgenommen (`0` Konsolenfehler; Spielregeln & Aktionspfade vollständig durch `packages/rules/tests/` und `apps/web/tests/` abgedeckt):
    - **Neue Welt (`seafarers.new_world`):** Welt-Editor-Palette (`scenario_setup`, Phase `tiles` + `boardHighlights`-Unit-Tests für `tiles`/`tokens`/`ports`)
    - **Die Pirateninseln (`seafarers.pirate_islands`):** 3D-Darstellung von Kriegsschiffen, beschädigter & eroberter Festung (Garnison ohne Siedlungs-Clipping)
    - **Die Nebelinseln (`seafarers.fog_islands`):** 3D-Darstellung von Nebel- und aufgedeckten Gold-/Wald-Feldern
    - **Tuch für Catan (`seafarers.cloth_for_catan`):** Dorf-/Tuch-Zähler & Räuber-/Piraten-Banner (+ Piratenraub-Logik Ressource vs. Tuch in `apps/web/tests/pirateSteal.test.ts`)
    - **Der vergessene Stamm (`seafarers.forgotten_tribe`):** Hafenmarker-Auswahlbanner (`2:1 Erz` / `3:1`) & Küsten-Highlights
    - **5–6-Spieler-Partien (`seafarers.six_islands`):** 6-Insel-Archipel, 6-Spieler-Leiste & `paired_player_action`
    - **Qualitätsstufen (`low` / `medium` / `high`), Hoch-/Querformat mit Safe-Area-Insets & portaliertes 6-Song-Musikplayer-Popover (Desktop + 390-px-Mobil-Clamping)**.

---

## 3. Technische Nacharbeiten & Wartbarkeit (Niedrige Priorität / Follow-ups)

- [x] **Server-seitiges `match.unsubscribe` im WebSocket-Protokoll & `RealtimeHub.dispose()`**
  - `{ type: "match.unsubscribe"; matchId?: string }` in `packages/shared/src/game.ts`, `apps/server/src/wsSchemas.ts`, `apps/server/src/realtime.ts` (inkl. `pendingMatchId`-Race-Schutz gegen paralleles `subscribeMatch` und `dispose()` im `onClose`-Hook in `apps/server/src/app.ts`) sowie `apps/web/src/state/wsClient.ts` ergänzt und per Unit-, PG16-Integrations- und 3-Browser-E2E-Test verifiziert.
- [x] **Bundle-Splitting (`apps/web`) optimiert**
  - `React.lazy` + `<Suspense>` für `MatchHud`, `AdminModal`, `CodexModal`, `SettingsModal`, `ChartTableRoom`, `HarborLobby` und `VictoryOverlay` (`apps/web/src/game-ui/GameShell.tsx`), dynamisches Nachladen von `ShowcaseBoard` (`apps/web/src/scene/core/SceneEngine.ts`) sowie gezieltes Rollup-`manualChunks` (`three-controls`, `three-core`, `three-vendor`, `react-vendor`, `scene-3d`, `locales`) in `apps/web/vite.config.ts`.
  - Ergebnis: Initial-App-Chunk `index.js` von `539.77 kB` auf `74.79 kB` (`20.35 kB` gzip) reduziert; **keine Chunks > 500 kB** und **keine Vite-Größenwarnungen** mehr (Standard- und Profiling-Build).
- [x] **Automatisierte Testlücken geschlossen**
  - **Frontend-Unit-Tests (`apps/web`):** Vitest (`apps/web/vitest.config.ts`, Profil `web-test` in `.agent/verify.json`) mit 5 Testsuiten (`boardHighlights`, `wsClient`, `stores`, `pirateSteal`, `soundEngine`) eingerichtet.
  - **PostgreSQL-Integrationstests (`apps/server`):** Echte PostgreSQL-16-Transaktions-, HTTP-, Auth-, reCAPTCHA-, WebSocket- und Admin-Integrationstests in `apps/server/tests/postgres.integration.test.ts` (Profil `server-pg-integration`).
- [x] **Favicons & `README.md` auf den neuen Stand gebracht**
  - Kanonisches Sanzo-Wada-Hexagon-Icon (`assets/img/hexa.svg` & `assets/img/hexa.png`, `#12354e` *Dark Tyrian Blue*) + reproduzierbarer Node-Generator (`apps/web/scripts/generateFavicons.mjs`, ersetzt altes `generateFavicons.py`), alle PNGs, Multi-Res-`favicon.ico`, `site.webmanifest` und `browserconfig.xml` aktualisiert und visuell geprüft.
  - `README.md` vollständig auf Basisspiel + alle 9 offiziellen 2025-Seefahrer-Szenarien, Sanzo-Wada-CI, Soundtrack-Player, Testsuiten und `agent-verify`-Workflow aktualisiert.
- [x] **CI-Qualitätsgate vor Docker-Image-Publish ergänzt**
  - Neuer Pflicht-Job `verify` (mit `postgres:16-alpine`-Service) in `.github/workflows/docker-images.yml` für `build:libs`, `typecheck`, `@hexagonia/rules`, `@hexagonia/server` (Unit + PostgreSQL-16-Integration) und `@hexagonia/web` (Unit); `package-web-*`, `package-server-*` und `merge` hängen jetzt zwingend von `verify` ab.
