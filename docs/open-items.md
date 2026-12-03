# Hexagonia — Offene Punkte & Release-Checkliste

> **Stand:** Commit `727d818` auf `master` (gepusht nach `origin/master`).
> Track 1 (offizielle 2025-Seefahrer-Erweiterung + Server-Hardening + Gate-1-Review) und Track 2 (Clean-Break 3D-Engine, Game-UI, Sanzo-Wada-CI-Farbsystem + Gate-2-Review) sind implementiert und automatisiert verifiziert (`73/73` Rules-Tests, `16/16` Server-Unit-Tests, `4/4` Builds & Typechecks, `10/10` Headless-Chromium-E2E-Screenshots mit `0` Konsolenfehlern).

Nachfolgend sind alle noch offenen Punkte für Produktion, Geräte-QA und künftige Wartbarkeit strukturiert festgehalten.

---

## 1. Vor dem Produktiv-Rollout (Hohe Priorität)

- [ ] **GitHub-Actions-Build prüfen (`.github/workflows/docker-images.yml`)**
  - Kontrollieren, dass der durch `727d818` ausgelöste Multi-Arch-Build für `ghcr.io/woodfairy/hexagonia-server` und `ghcr.io/woodfairy/hexagonia-web` (inkl. `pnpm build:web:profiling`) ohne Fehler durchläuft.
- [ ] **Live-PostgreSQL- & Schema-v12-Smoke-Test**
  - `CURRENT_MATCH_SCHEMA_VERSION` wurde auf `12` erhöht (`packages/rules/src/schema.ts`). Bestehende offene Partien mit älterem Schema (`< 12`) in einer laufenden Datenbank sind nicht kompatibel und müssen vor dem Rollout beendet bzw. bereinigt werden.
  - Gegen eine echte PostgreSQL-16-Instanz (`docker compose up -d`) prüfen: Registrierung/Login (inkl. `RECAPTCHA_SITE_KEY`/`RECAPTCHA_SECRET_KEY` falls aktiv), Raum erstellen/beitreten, Match starten, Server-Neustart mit WebSocket-Reconnect, Spielende + Rückkehr in die Lobby, Admin-Reset.
- [ ] **Echter Multi-Client-WebSocket-Durchlauf**
  - Der automatisierte `web-e2e`-Lauf (`apps/web/scripts/e2e-visual-verify.mjs`) nutzt einen lokalen In-Process-Mock-Server mit echter `@hexagonia/rules`-Engine. Ein Durchlauf mit 3–4 parallelen Browser-Sessions gegen den echten Fastify-Server (`apps/server`) steht noch aus (Spielerhandel, gleichzeitiger 7er-Abwurf, Räuber/Pirat, Match-Wechsel).

---

## 2. Manuelle Geräte-, Browser- & Szenario-QA (Mittlere Priorität)

- [ ] **iOS Safari / Android Chrome / Firefox prüfen**
  - Bisherige visuelle & E2E-Prüfung lief in Headless-Chromium (1440×900, 1280×720, 390×844). Auf echten Mobilgeräten prüfen:
    - WebGL-Framerate & Speicherverbrauch in den Qualitätsstufen `low` / `medium` / `high`
    - Multi-Touch Pinch-Zoom & Orbit vs. Einzel-Tap auf Kanten/Knoten/Felder
    - Web-Audio-Autoplay-Freischaltung nach erstem Tap (6 MP3-Tracks + 17 prozedurale SFX) und Haptics (`web-haptics`)
    - Safe-Area-Insets (`env(safe-area-inset-*)`) im Hoch- und Querformat.
- [ ] **Manuelle UI-Stichprobe der Spezial-Szenarien (3D + Prompts)**
  - Alle 9 Seefahrer-Szenarien (3–4p & 5–6p, Fixed & Variable) sind regeltechnisch über `packages/rules/tests/` abgedeckt; im Browser wurde bisher primär *Die Wunder von Catan* vollständig durchgespielt. Visuell/interaktiv noch durchspielen:
    - **Neue Welt (`seafarers.new_world`):** Interaktiver Welt-Editor (`scenario_setup`) für Felder, Zahlenchips, Häfen & Abschluss
    - **Die Pirateninseln (`seafarers.pirate_islands`):** Kriegsschiff-Aufwertung, Festungsangriff & Eroberung (Garnison ohne Siedlungs-Clipping)
    - **Die Nebelinseln (`seafarers.fog_islands`):** Aufdeckung per Schiffsbau inkl. Sofort-Ertrag / Gold-Auswahl
    - **Tuch für Catan (`seafarers.cloth_for_catan`):** Dorf-Anbindung, Tuch-Zähler & Piratenraub (Ressource vs. Tuch) bei ≥ 2 Gegnern
    - **Der vergessene Stamm (`seafarers.forgotten_tribe`):** Hafenmarker-Platzierung auf Küstenkanten/Knoten
    - **5–6-Spieler-Partien:** Große Archipel-Layouts & Sonderbauphase / `paired_player_action`.

---

## 3. Technische Nacharbeiten & Wartbarkeit (Niedrige Priorität / Follow-ups)

- [ ] **Server-seitiges `match.unsubscribe` im WebSocket-Protokoll ergänzen**
  - `apps/web/src/state/matchStore.ts` verwirft Snapshots/Events sauber, sobald der Client ein Match verlässt. Auf Serverseite (`apps/server/src/realtime.ts`) existiert jedoch noch kein expliziter `match.unsubscribe`-Nachrichtentyp, sodass ein offener Socket bis zur nächsten Subscription weiterhin verworfene Broadcasts des alten Matches empfangen kann.
- [ ] **Bundle-Splitting (`apps/web`) optimieren**
  - Vite meldet aktuell zwei Chunks > 500 kB (`three-vendor` ~539 kB, App-Chunk `index` ~540 kB). Lazy-Loading (`React.lazy`) für `CodexModal`, `SettingsModal`, `AdminModal` und `ShowcaseBoard` reduziert den Initial-Load spürbar.
- [ ] **Automatisierte Testlücken schließen**
  - **Frontend-Unit-Tests (`apps/web`):** `pnpm --filter @hexagonia/web test:unit` ist noch ein Platzhalter (`apps/web/package.json`). Sinnvolle erste Tests: `computeBoardHighlights`, `wsClient`-Reconnect/Queue-Handling, `matchStore`/`roomStore` und Piratenraub-Logik in `BlockingPrompts`.
  - **PostgreSQL-Integrationstests (`apps/server`):** `apps/server/tests/server.test.ts` (16 Tests) testet `wsSchemas`, `RealtimeHub` und Raumkonfiguration mit gemockter Persistenz; echte DB-Transaktions- und HTTP-Integrationstests (Auth, Cookies, reCAPTCHA, Admin-Routen) fehlen noch.
- [ ] **Favicons & `README.md` auf den neuen Stand bringen**
  - `apps/web/public/favicon/` (Quell-PNG `assets/img/hexa.png` sowie statische `site.webmanifest`/`browserconfig.xml`) stammt noch aus dem Pre-Wada-Design (im Build injiziert `vite.config.ts` bereits `#12354e` *Dark Tyrian Blue*).
  - `README.md` beschreibt noch den alten Basisspiel-Umfang und sollte um die 2025-Seefahrer-Erweiterung, das Sanzo-Wada-CI (`docs/color-ci.md`) und den `agent-verify`-Workflow (`docs/agent-workflow.md`) ergänzt werden.
- [ ] **CI-Qualitätsgate vor Docker-Image-Publish prüfen**
  - Sicherstellen, dass `.github/workflows/docker-images.yml` (oder ein dedizierter CI-Workflow) `typecheck`, `rules-test` und `server-test` vor dem Veröffentlichen neuer GHCR-Images verpflichtend ausführt.
