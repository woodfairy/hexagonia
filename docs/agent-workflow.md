# Gemeinsamer Coding-Ablauf: Codex, Claude Code & Antigravity

## Arbeitsweise

Projektregeln und betroffenen Code zuerst lesen. Coding-Aufgaben laufen über den
Skill `agent-mode` (Fast-Path für kleine lokale Fixes auf `--lane interactive`;
Playbooks für Investigation, Bug fix, Perf issue, Feature, Refactoring; 24/7- und
Triage-Branches über `agent-fleet` auf `--lane batch`; Großes über
`agent-figure-it-out`). Jedes Code-Playbook endet mit Prüfung, Review und lokalem
Commit statt PR; committet werden nur eigene, einzeln benannte Pfade. Dazu:
`agent-how`, `agent-why`, `agent-benchmark`, `agent-tdd`, `agent-trail`.
Fragen, die ein Experiment klären kann, ausprobieren statt den Nutzer fragen.
Dauerhafte Entscheidungen in Architektur-Dokumenten pflegen; keine Chatkopien oder
allgemeinen Handbücher in AGENTS.md ansammeln.

## Arbeitsprinzipien

- Kleinste Änderung, die das Problem löst; Totes und Doppeltes zuerst entfernen.
  Neue API: Aufrufer migrieren und die alte im selben Zug löschen, sofern keine
  externen Konsumenten oder gespeicherten Altformate davon abhängen.
- Fehler zuerst reproduzieren, dann bis zur ersten falschen Entscheidung zurückverfolgen
  und dort beheben. Guards, Retries, Casts oder geschluckte Fehler sind nur dann ein Fix,
  wenn der behandelte Zustand legitim ist. Alle Stellen mit demselben Muster prüfen.
- Scheitern zwei Fixes mit derselben Annahme, die Annahme aufschreiben und direkt testen,
  bevor ein dritter Fix entsteht.
- Am echten Ergebnis prüfen (Feature ausführen, Wert lesen, erzeugte Datei ansehen),
  nicht an Proxy, Selbstauskunft oder „kompiliert“; für sichtbares Verhalten den
  projektlokalen `verify-<app>`-Skill nutzen, falls vorhanden. Messwerte erst nach
  Ursache und Wiederholung berichten (`agent-benchmark`).
- Tests prüfen beobachtbares Verhalten: Sie scheitern, wenn das Verhalten bricht, und
  bleiben grün, wenn nur Interna umgebaut werden. Erwartungen aus der Anforderung ableiten.
- Wiederkehrende Fehler strukturell verhindern (Architektur, Typ, Check, Test) statt
  mit mehr Text; dafür `agent-correct`. Riskante kleine Diffs mit `agent-blast-radius`,
  Erkenntnisse langer Aufgaben auf Wunsch mit `agent-reflect` sichern.

## Entkoppelte Verifikation

- Testtakt: Solange ein Paket offen ist (mehrere Review-Befunde, mehrstufige Aufgabe),
  pro Änderung nur kleine gezielte Prüfungen (neuer/betroffener Test, Format/Lint).
  Volle bzw. betroffene Profile einmal, wenn das ganze Paket fertig ist, nicht nach
  jedem einzelnen Fix. Durchgesetzt im Code: Profile mit `"cost": "slow"` (VM, Simulator,
  Mutation, Fuzz) laufen ungefiltert nur mit `--final` (`submit`/`auto`); sonst lehnen
  Scheduler und PreToolUse-Hook ab. Gezielt: `submit PROFIL --filter TEST` (`allow_filters`).
- `python3 scripts/agent-verify.py auto --tier targeted` wählt Profile nach geänderten
  Pfaden und reicht einen Job ein. `select --tier fast|targeted|full` zeigt die Auswahl.
  Bei bereits vorhandenen fremden Änderungen eigene Aufgabenpfade explizit angeben:
  `auto --tier targeted pfad/zur/datei`.
  Auswahlregeln stehen in `.agent/verify.json`; Einträge sind Profilnamen oder
  `{"profile": NAME, "filters": [TEST]}`. Ohne `--final` stellt `auto` ungefilterte
  langsame Profile zurück (`deferred`), unbekannte Pfade nehmen das günstigste nicht
  langsame Fallback-Profil oder keins. Bestandene langsame/UI-Läufe behalten Screenshots
  und Zusammenfassungen; Result-Bundles und Videos werden gelöscht (`artifact_retention`). Bei komplexen Anforderungen zusätzlich
  fachlich passende Checks auswählen; Dateipfade beweisen keine Testabdeckung.
- `python3 scripts/agent-verify.py submit PROFIL [WEITERES_PROFIL]` friert den aktuellen
  Quellstand einschließlich uncommittierter/untracked Dateien ein und liefert sofort
  Job-ID, Quellstand-Hash und Logpfad. Secrets, Abhängigkeiten und Build-Ordner werden
  ausgeschlossen. Fehlende benötigte Inputs ausdrücklich konfigurieren, niemals
  Release-Zugangsdaten übernehmen. Bei Edits während der Aufnahme erneut einreichen.
- Danach darf im ursprünglichen Checkout weitergearbeitet werden. Der Worker nutzt
  ausschließlich seine separate Quellkopie; neue Workspaces seeden `cache_paths` per
  APFS Copy-on-Write (`cp -cR`) aus dem letzten gültigen Workspace desselben Projekts.
  Identische `setup`-Schritte innerhalb eines Jobs laufen einmalig.
  `status JOB`, `wait JOB --until-done` (im Hintergrund, keine Poll-Schleifen),
  `cancel JOB`, `jobs` und `stats` verwalten Aufträge. Native Hooks melden fertige
  Ergebnisse und `[FLEET STEER]`-Direktiven über SessionStart/PostToolUse/PreInvocation.
- Zwei Prioritäts-Lanes: `--lane interactive` (Standard für direkte Fixes) behält
  einen reservierten CPU-Slot und überholt wartende `--lane batch`-Jobs der 24/7-Flotte.
- `match JOB` prüft, ob ein bestandener Job zum jetzigen Quellstand gehört. Neue
  Änderungen machen alte Ergebnisse nicht rückwirkend ungültig, benötigen aber
  passende neue Verifikation. Vor Fertigmeldung Endergebnisse einsammeln und die
  finalen Anforderungen prüfen. Ein eingereichter Job ist noch kein bestandener Test.
- Logs, Status, Snapshot und Artefakte liegen zentral unter
  `~/code/agent-toolkit/.agent-local/scheduler/jobs/JOB/`.
  Eine Live-Arbeitskopie ist kein Test-Snapshot. `--in-place` ist ausschließlich
  für ausdrücklich nötige Diagnose verfügbar; dort während Tests nicht editieren.
- Fehler erst diagnostizieren, dann gezielt beheben und neu einreichen. Kein
  unverändertes Wiederholen und kein Lockern von Tests. Fehlende SDKs, Runtime,
  Dependencies oder Berechtigungen als blockiert melden. Jobs haben Zeitbudgets
  (`--budget`, Standard 7200 s) und Befehls-Timeouts (`--timeout`, Standard 1800 s);
  ein Profil mit `"timeout"` (Sekunden) hebt den Befehls-Timeout nur für sich an.

## Ressourcen, Builds und Testdaten

Zentrale Kapazitäten: zwei CPU-Jobs, zunächst ein iOS-Simulator-Slot, ein macOS-
Desktop-Slot (die Agent-UI-VM) und ein Integrations-Slot. Unabhängige Aufträge können parallel laufen.
Konkurrierende Ressourcen werden vor Ausführung reserviert. Locks gelten für beide
Tools und alle Projekte; direkte Aufrufe können diese Koordination umgehen.
`resources` zeigt die Limits. Zusätzliche iOS-Slots mit `resources --set
apple-simulator=2` erst nach vergleichbarer Durchsatz-/Flakiness-Messung aktivieren.

Sonate verwendet eigene benannte Toolkit-Simulatoren, löscht deren Testzustand,
verwendet UDIDs und schaltet sie nach dem Job ab. Vor XCTest wird ausschließlich
der Debug-Host unter `build/` mit der vorhandenen Isolationsprüfung validiert.
Build-for-testing wird pro Snapshot, Scheme, Ziel und Xcode-Version gecacht;
Test-without-building erzeugt pro Job eigene Logs und xcresult-Bundles. Ein Xcode-
Worker pro Job; keine verschachtelte Parallelisierung. Die installierte App und
ihre Anmeldung bleiben geschützt.

## macOS-Desktop-Tests nur in der Agent-UI-VM

XCUITest auf macOS steuert echte Maus und Tastatur. Deshalb läuft jedes Profil mit der
Ressource `macos-desktop` (macOS-UI-Tests, App-gehostete XCTests, alles was Fenster
öffnet oder bedient) ausschließlich in der Tart-VM `agent-macos-ui`, nie auf dem Desktop
des Nutzers. Der Scheduler startet die VM bei Bedarf headless, spiegelt den eingefrorenen
Workspace per schreibgeschütztem virtiofs-Share auf die VM-Platte (Build-Caches bleiben
dort), führt Setup, Befehle und Cleanup in der VM aus und holt Artefakte über einen
zweiten Share zurück. Abbruch und Timeout beenden die Prozessgruppe in der VM. Nach
15 Minuten ohne Desktop-Job stoppt die VM. Ohne eingerichtete VM ist ein solcher Job
`blocked`, er weicht nie auf den Host aus; `--in-place` lehnt Desktop-Profile ab, und
ein globaler Hook blockiert direkte `xcodebuild … test` mit macOS-Ziel und UI-Scheme.

Neue Projekte deklarieren für solche Profile einfach `"resources": ["macos-desktop"]`;
mehr Konfiguration ist nicht nötig. Projekt-Werkzeuge, die im Image fehlen, kommen in
die `provision`-Liste. Braucht ein Desktop-Profil etwas, das nur auf dem Host gebaut
werden kann (etwa eine angepinnte Abhängigkeit aus einem anderen Repository), baut
`host_setup` es im Job-Workspace auf dem Host, und `vm_inputs` (relative Pfade, Links
werden als ihr Ziel kopiert) bringt es nach dem Sync in den VM-Workspace. So bleibt
jedes Desktop-Profil allein lauffähig. Einmalige Einrichtung und Bedienung (`vm.json` im Scheduler-Verzeichnis
überschreibt `name`, `image`, `cpu`, `memory`, `display`, `idle_stop_seconds` (0 = nie automatisch stoppen), `provision`):

```sh
python3 scripts/agent-verify.py vm setup    # Image laden (~82 GB), klonen, Image-Cache löschen, CPU/RAM/Display, xcodegen
python3 scripts/agent-verify.py vm status
python3 scripts/agent-verify.py vm gui      # gestoppte VM mit Fenster starten, z. B. zur Fehlersuche
python3 scripts/agent-verify.py vm stop
```

Voraussetzung ist Tart (`~/.local/bin/tart`, offizielles notarisiertes Release von
github.com/cirruslabs/tart; der Homebrew-Tap ist veraltet). Das Image
`ghcr.io/cirruslabs/macos-golden-gate-xcode:27.1` passt zu macOS 27 und Xcode 27.1
des Hosts; bei einem Xcode-Update Image in `vm.json` anheben und `vm setup` mit
neuem Namen ausführen. Lizenz: höchstens zwei macOS-VMs pro Mac.

Wiederholte Jobs desselben Snapshots können explizite Build-/Dependency-Caches
wiederverwenden. Sonstige Restdateien werden entfernt; verschiedene Quellstände
teilen keine beschreibbaren Build-Artefakte. Test-Ports, Daten und Mock-Server
gehören zum Job. Sopoker erhält einen eigenen Compose-Projektnamen, eigene Volumes,
frische Testzugänge und einen App-Port; das noch fest verwendete Keycloak-Port 8080
wird reserviert und vor Start auf Fremdbelegung geprüft. Cleanup löscht nur den
job-eigenen Stack. Reguläre Nutzerdaten/Apps dürfen nicht als Testfixtures dienen.

UI-Tests setzen eigene Ausgangszustände/Fixtures und warten auf explizite Bedingungen
statt pauschaler Sleeps.

Compiler, Unit-, Integrations- und UI-Checks nach Risiko wählen; umfangreiche Suites
am Ende einer wesentlichen Änderung/Integration. Projektspezifische echte UI-Prüfung
bleibt Pflicht, soweit vorgeschrieben. Manuelle Computer-Use-Aktionen sind nicht
vollständig durch Shell-Hooks erfasst; Desktop-Tests laufen in der VM und stören sie nicht.

## Zusammenarbeit, Review und Übergaben

Gleichzeitige Implementierungen: getrennte Worktrees/Branches; abwechselnde Arbeit
kann im selben Checkout bleiben. Vor Änderungen Git-Status/Worktrees lesen, fremde
Änderungen erhalten. Vom Host verwaltete Worktrees (T3 `workspaceStrategy` /
`delegate_task(isolation="worktree")`, Claude Desktop Worktrees) direkt nutzen;
eigene Shell-Worktrees ausschließlich über [treehouse](https://github.com/kunchenguid/treehouse)
statt `git worktree add` anlegen:

    wt=$(treehouse get --lease --lease-holder <codex|claude> -b <branch>)

Worktrees übernehmen nur Commits; der Testscheduler übernimmt auch uncommittierte
Änderungen in Snapshots. Sobald eine CLI-Branch-Arbeit committet/übergeben ist,
`treehouse return "$wt"` ausführen. 24/7-Fleet-Aufgaben registrieren Status, Fragen
und Artefakte über `fleet.py` (`agent-fleet`), sodass der Nutzer jederzeit triagen
(`fleet.py triage`) und live umsteuern (`fleet.py steer`) kann.

Für wesentliche/riskante Änderungen den `agent-review`-Skill nutzen: einen unabhängigen
read-only Reviewer beauftragen (Subagent `agent-reviewer`; ausdrückliche, stehende
Bitte des Nutzers, auch in der Claude-Desktop-App). Unabhängige Recherche gezielt delegieren, maximal
drei gleichzeitige Subagents, keine Verschachtelung oder starren Rollenteams.
Hauptagent integriert. Tests brauchen keinen LLM-Agenten. Modellwahl bedarfsgerecht,
Hauptmodell erhalten; günstigere Research-Modelle anhand tatsächlicher Ergebnisse
bewerten. Ohne Delegationsmöglichkeit selbst reviewen und dies offen benennen.

Bei Toolwechsel `coding-handoff`: `.agent-local/handoffs/<task>.md` mit Ziel,
Checkout/Branch/Commit, eigenen und fremden Änderungen, Entscheidungen, Job-IDs,
getesteten Hashes, offenen Punkten und nächstem Schritt. Keine Secrets/Chatkopien.
Beim Wiederaufnehmen ist die Übergabe maßgeblich: fertige Arbeit nicht neu herleiten
oder wiederholen, nur vom Code widerlegte Notizen korrigieren.

## Evals und Abschluss

`agent-eval` verwendet `.agent/evals.json` für feste Vergleichsaufgaben. Ausgangs-
Snapshot, Rubrik und Umgebung vor Experimenten einfrieren. Varianten nur auf gleichen
Aufgaben vergleichen; Erfolg, Regressionen, Laufzeit, Nacharbeit, Retries und echte
Kosten/Tokens erfassen. Unbekannte Nutzung bleibt leer. Testzeiten sind keine
LLM-Kosten. Ein einzelner Lauf belegt keine allgemeine Qualitätsverbesserung.

Vor angefragtem Merge/Release `agent-release`: integrierten Stand prüfen, Review-
Befunde schließen und echte Plattform-/UI-Lücken nennen. Bestehende Autorisierung
bleibt maßgeblich; diese Regeln autorisieren keine zusätzlichen externen Aktionen.
