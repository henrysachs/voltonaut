# 07 – Roadmap (Etappen)

Jede Etappe endet mit einem lauffähigen Stand (Web auf Cloudflare Pages, Server lokal/CI und – sobald freigeschaltet – auf dem VPS) und grünem `mise run check`. Hardware-Risiken (E1/E2) werden früh geklärt. **E0–E4 brauchen kein Login** (Solo, Sim, lokales Profil); Accounts kommen in E5, bevor Ökonomie (E6) und Garage/Shop (E7) darauf aufbauen. Solo/Gast/Sim bleiben immer ohne Server lauffähig.

**Spiel-Ambition:** Voltonaut wird ein vollwertiges 3D-Spiel (PBR, Schatten, Tageszeit/Wetter, Bots mit Windschatten, Zuschauer, Effekte, Sound, Cinematic-Kameras – `04-world-3d.md`). Das MVP (E6) ist bewusst schlanker; E4 legt aber schon die Spiel-Architektur (System-Scheduler, Asset-Pipeline, Budgets, visuelle Tests), damit E8/E10 nur noch Inhalte und Systeme ergänzen.

Jede Aufgabe = Spec in `docs/specs/` mit diesen Abnahmekriterien; Review durch zweiten Agenten (`10-testing.md` §10). Checkboxen beim Erledigen abhaken.

---

## E0 – Fundament: Monorepo, Leitplanken, Sim-Modus, CI, Server-Gerüst, Deploy

**Ziel:** Leeres, aber vollständig verdrahtetes und abgesichertes System. Jeder Agent kann `mise install && mise run check` ausführen; Web läuft auf Cloudflare Pages (sobald Secrets da sind), Server läuft lokal und in CI.

- [x] pnpm-Workspace: `apps/web`, `apps/server`, `packages/{shared,engine,rules,ble}` (ADR-006), `workspace:*`, `save-exact`
- [x] `mise.toml`: Node + pnpm exakt gepinnt; Tasks `install, dev, dev:web, dev:server, fmt, fmt:check, lint, fix, typecheck, depcruise, guard, test, test:e2e, check, check:mutation, build, assets, perf, golden:update, visual:update`
- [x] `tsconfig.base.json` strengstens + Project References; `lib` ohne DOM/Node in shared/engine/rules
- [x] Oxlint: `oxlint.config.ts` mit vendortem **anti-slop** (`tools/oxlint/anti-slop/`, `UPSTREAM.md`), `oxlint` + `@oxlint/plugins` exakt gleiche Version, `oxlint-tsgolint`, Warnungen = Fehler
- [x] Oxfmt (exakt gepinnt) + Ignore-Liste
- [x] `.dependency-cruiser.cjs` mit allen Regeln aus `09-tooling.md` §6, inkl. Negativtest (ein absichtlich verbotener Import in einer Test-Fixture schlägt fehl)
- [x] `scripts/guard.mjs` (Escape-Hatches, gelockerte Configs, geschützte Dateien ohne ADR/Label, Deps ohne `docs/dependencies.md`)
- [x] Vitest-Workspace inkl. Coverage-Schwellen, fast-check, Stryker-Config (engine/rules), Playwright (Chromium, Sim-Modus, Screenshot-Setup im Playwright-Docker-Image)
- [x] `packages/shared`: Typen aus `01-architecture.md`, Zod-Basis, Event-Bus-Typen
- [x] `packages/ble/sim`: Sim-Trainer und Sim-Pulsgurt als geskriptete Peripherie hinter `BleTransport` ([E0-15](specs/E0-15-sim-ble-transport.md), FakePlay entfernt) + Keyboard (↑/↓); `?sim=1` im Composition Root; Test-Uhr
- [x] `apps/web`: Minimal-HUD (Watt, Kadenz, Puls, Gang) mit Sim-Werten; erster E2E-Test
- [x] `apps/server`: NestJS-App mit `HealthModule` (`GET /healthz` → Version, Uptime), Vitest + `unplugin-swc`, Supertest-Test
- [x] CI: `check.yml` (nur `mise run check`), `mutation.yml` (Pfadfilter + nightly), `deploy-web.yml` (Cloudflare Pages via `wrangler pages deploy`, Preview pro PR; übersprungen bis `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID` gesetzt), `deploy-server.yml` (vorhanden, deaktiviert)
- [x] Server-Gerüst läuft lokal (`mise run dev:server`) und in CI (Health-Test, Image-Build); Dockerfile, Compose-Datei mit Traefik-Labels und Litestream-Sidecar sowie Deploy-Skript liegen dokumentiert im Repo (`deploy/`)
- [x] _(Nach Henrys Produktionsfreigabe)_ **E0-opt – VPS-Deploy:** [E0-04](specs/E0-04-production-rollout.md) belegt den CI-Release `916edbb` mit eigenem Compose-Projekt im vorhandenen Traefik-Netz. `https://api.voltonaut.stammkneipe.dev/healthz` antwortet mit 200 und gültigem TLS. Privates OIDC, UID-1000-SQLite, Persistenz und CORS sind geprüft. Seit Henrys Auftrag vom 23.11.2026 bleiben Main-Deploys dauerhaft aktiviert. GitHub-Environment `production` behält seine manuelle Freigabe. Auf Henrys ausdrücklichen Wunsch ohne Backup; Anbieter-/Hardwarepiloten bleiben getrennte Abnahmen.
- [ ] _(Teil von E0-opt, nicht von E0 – E0 selbst bleibt unverändert)_ **Observability-Grund verdrahten** (ADR-010, `11-observability.md`): strukturierte JSON-Logs (pino) nach stdout mit `trace_id`/`span_id`; OTel-Traces per OTLP an Alloy/Tempo; `/metrics` (OTel Prometheus Exporter) nur intern im Docker-Netz, nicht über Traefik; No-Op in Dev/Tests. OTLP-Endpunkte und Observability-Netzname beim Deploy aus der Financensor-Compose eintragen (**TODO**). Grafana-Dashboards und Alarme unter `ops/grafana/` sind spätere Liefergegenstände nach dem ersten Deploy.
- [x] `CODEOWNERS`, Branch-Ruleset für `main` (`09-tooling.md` §8), `docs/specs/_template.md`, `docs/specs/_review-checklist.md`, `docs/dependencies.md`, `apps/web/public/assets/LICENSES.md`
      **Abnahme:** Frischer Clone: `mise install && mise run install && mise run check` grün; `?sim=1` zeigt laufende Werte, Pfeiltasten ändern den Gang; PR mit absichtlich verbotenem Import, `@ts-ignore` oder gelockerter Regel wird von CI abgelehnt; nach Setzen der Cloudflare-Secrets ist `https://voltonaut.stammkneipe.dev` (bzw. `https://voltonaut.pages.dev`) erreichbar und jeder PR bekommt eine Preview-URL; Server-Health-Test grün in CI.

Korrektur vom 20.11.2026: Die beiden E0-opt-Punkte waren versehentlich abgehakt. `SERVER_DEPLOY_ENABLED=false`; Observability ist noch nicht verdrahtet. Die Korrektur dokumentiert offene Arbeit, keine neue Lieferung.

Freigabe vom 21.11.2026: Henry beauftragt Web- und API-Produktionsdeploy sowie eine einmalige sichere OIDC-Provisionierung. Der Betrieb erfolgt ausdrücklich ohne Backup nach [ADR-020](decisions/ADR-020-explicit-production-provisioning.md). [E0-04](specs/E0-04-production-rollout.md) trennt Vorbereitung von tatsächlicher Bereitstellung. Die VPS-Checkbox bleibt bis zum öffentlichen API-Nachweis offen.

Erster Web-Deploy am 20.11.2026: [Sim-Fahrt](https://voltonaut.pages.dev/?sim=1) und [Sniffer](https://voltonaut.pages.dev/debug/ble.html) sind auf dem geprüften `main` veröffentlicht. Die eigene Domain ist eingerichtet. API und automatische Deploys bleiben aus. Nachweise und Grenzen stehen in [E0-02](specs/E0-02-first-web-deploy.md).

## E1 – Bluetooth-Sniffer, Puls, FTMS lesen

**Ziel:** Echte Geräte sehen und verstehen. Grundlage fürs Reverse Engineering.

- [ ] `apps/web/debug/ble.html` nach Spezifikation `02-bluetooth.md` §5 (Scan, GATT-Explorer, Logger, Marker, Presets, Export)
- [ ] `packages/ble/hrs`: Parser `0x2A37` + Adapter; **ReplayTransport** + Replay-Tests aus Fixtures (`10-testing.md` §2)
- [ ] `packages/ble/ftms`: Parser `0x2AD2` (Flags inkl. invertiertem Bit 0, uint24, Kadenz ×0,5), Feature-Lesen `0x2ACC`
- [ ] `packages/ble/cps`: Fallback-Parser `0x2A63` (nur lesen)
- [ ] Verbinden-Dialog im Spiel, Statusanzeige pro Gerät, Reconnect bei Abbruch (Backoff 1/2/5 s)
- [ ] **Hardware-Session mit Henry:** GATT-Exporte Trainer, Pulsgurt, beide Play-Griffe → `fixtures/ble/` (Firmware-Versionen notieren)
      **Abnahme:** Echter Puls und echte Watt/Kadenz im HUD; Sniffer-Exporte aller drei Geräte eingecheckt; `02-bluetooth.md` mit Befunden aktualisiert.

## E2 – Play-Controller-Mapping, virtuelles Schalten, FTMS-Steuerung

**Ziel:** Schalten mit den Zwift-Play-Griffen (LS = runter, RS = hoch) verändert den Widerstand spürbar.

Teilschritt [E2-02](specs/E2-02-verified-play-input.md) verbindet beide hardwarebelegten `0x07`-Griffe mit den virtuellen Gängen und ergänzt den Decoder im BLE-Labor. Klartextantwort, digitale Zuordnung und Flankenerkennung sind durch Capture und Softwaretests belegt. Firmware, reale Parallelverbindungen und Trainersteuerung bleiben offen. Die umfassenderen Checkboxen unten bleiben deshalb offen.

Teilschritt [E2-03](specs/E2-03-ftms-virtual-shifting.md) verbindet die vorhandenen Strategy-A-Worker-Kommandos nach ausdrücklicher Freigabe mit serialisierten FTMS-Verfahren und ACKs. Native Browser-Fakes prüfen Play → Engine → reale Adapter-/Transportlogik; sie sind keine Hardwareabnahme. Kalibrierung, physisches Gefühl, Funkbetrieb und Latenzziel bleiben offen; deshalb keine vollständige E2-Checkbox vorzeitig abhaken.

Teilschritt [E2-07](specs/E2-07-trainer-log.md) zeichnet für die Probefahrt ein zeitgestempeltes Trainerprotokoll auf (Ziel, Write, ACK/Timeout, Authority, Status, Verbindung, Schaltdrücke, Messwerte) und exportiert es als JSON. Das liefert die „Logs“ der Testfahrt-Checkbox; Fahrt, Gefühl und Hardwareabnahme stehen aus, die Checkbox bleibt offen.

Teilschritt [E2-06](specs/E2-06-play-reconnect-shifts.md) belegt 100 Drücke über beide Play-Adapter, Bus, Worker und Engine mit genau 100 Gangschritten, auch über Reconnects. Bekannte Grenze: Wird eine Seitentaste über die ganze Unterbrechung gehalten, schaltet derselbe Druck nach dem Reconnect ein zweites Mal, sobald der Griff ein Paket sendet; am rechten Griff genügt eine Bewegung des Paddels. Stand: softwaregeprüft, Hardwareabnahme offen.

- [ ] Play-Firmware feststellen (1.x: 2 Verbindungen, `0x07` / 2.0.1: 1 Verbindung, vermutlich `0x23`)
- [ ] Klartext-Handshake („RideOn") + eigener Mini-Protobuf-Decoder für `0x07`, Bitmap-Decoder `0x23` – beide gegen Sniffer-Fixtures; ButtonMap-JSON
- [ ] Bei FW 1.x: zwei Griffe parallel verbinden und zuordnen (Device-Typ 2/3), getrennter Reconnect
- [ ] Entprellung/Dedupe, Flankenerkennung, optional Auto-Repeat bei Halten
- [ ] Haptik-Feedback beim Schalten (`0x12…`-Kommando), abschaltbar
- [ ] Fallback: verschlüsselter Handshake nur falls Klartext scheitert (separates Ticket, AES-CCM-Lib nötig)
- [ ] `packages/engine/gears`: 24-Gang-Preset, Shift-Intents, Anzeige im HUD
- [ ] `packages/ble/ftms` Control Point: Write-Queue, Indications, Request Control, Start, `0x11`-Encoder (geclampt), Fehler-/Permission-Lost-Handling
- [ ] Trainer-Strategie A (Effective Grade) + B (Virtual-Power ERG) hinter Schalter
- [ ] Kalibrier-Assistent: physische Übersetzung + Trainer-Masse (siehe `03` §3–4)
- [ ] Testfahrt-Protokoll mit Henry: 3 Gänge × 3 Steigungen, subjektives Gefühl + Logs
      **Abnahme:** Schalten an beiden Griffen funktioniert zuverlässig (100 Drücke, 0 verloren, 0 doppelt); Widerstandsänderung < 300 ms spürbar; ADR zur gewählten Strategie ergänzt.

## E3 – Engine-Physik

**Ziel:** Realistisches virtuelles Tempo auf einem Höhenprofil.

- [ ] `packages/engine/physics` nach `03` §2, deterministischer Tick; Golden-Fahrten + fast-check-Properties; Mutation-Score ≥ 80 %
- [ ] `ElevationProfile` mit `elevationAt`/`gradeAt(smoothing)`; Test-Route als reine Daten
- [ ] RideState-Summen (Distanz, Hm, kJ, Zeit), Auto-Pause, Datenausfall-Verhalten
- [ ] Engine → Trainer: Grade aus Route + Gang, Rate-Limit 4 Hz
- [ ] Rider-Profil-Screen (`03` §2a: Gewicht, Größe, Rad, Kettenblatt/Cog, Gang-Preset; später FTP) – in E3 lokal gespeichert, ab E5 mit Account synchronisiert
      **Abnahme:** 60-min-Sim-Fahrt mit festem Watt-Profil liefert erwartete Distanz ± 2 %; auf echter Rolle fühlt sich der Test-Anstieg wie Anstieg an.

## E4 – Erste 3D-Welt: Spiel-Fundament

**Ziel:** Das „Zwift-Gefühl" – und die Architektur für ein großes Spiel.

Teilschritt [E4-02](specs/E4-02-first-ride-scene.md) ergänzt eine erste fahrbare Szene auf der vorhandenen E3-Testroute. Die vollständigen E4-Kriterien bleiben offen.

Teilschritt [E4-03](specs/E4-03-lake-forest-world.md) ergänzt begrenztes Relief, einen See mit Ufer, instanzierten Wald und Kilometermarken auf derselben 10-km-Testrunde. Terrain-Streaming, LOD, neue Routendaten, Asset-Pipeline und die Hardware-Abnahme bleiben offen.

Die softwaregeprüften Teilschritte [E4-04](specs/E4-04-render-worker-isolation.md) und [E4-05](specs/E4-05-ingame-menu.md) trennen native Renderwartezeiten vom Fahrbetrieb und halten Welt und HUD neben einem Ingame-Menü sichtbar. Geräte, Profil, Aufnahmen und Konto bleiben bedienbar, ohne die Fahrt zu pausieren. Die gemeinsame Kombination mit FTMS-Steuerung ist softwaregeprüft; reale Hardware-FPS und die gemeinsame Probefahrt bleiben offen. Das vollständige Spiel-HUD ist damit nicht abgenommen.

[E4-06](specs/E4-06-integrated-ride-cockpit.md) überarbeitet diese Darstellung auf Henrys Wunsch zur bildschirmfüllenden Spielansicht mit überlagerten Instrumenten. Der begrenzte Umbau ist als `c0e300f` bereitgestellt und öffentlich softwaregeprüft; der spätere Betriebsnachtrag in PR #38 präzisiert den gemergten Spec-Stand. Fortlaufende Belohnungsbuchungen sind davon getrennt und dürfen nicht durch erfundene HUD-Kontostände ersetzt werden.

[E4-07](specs/E4-07-accessible-ride-menus.md) macht Fahrtmenü und Gerätefenster per Außenklick oder Außentap schließbar und vereinfacht die Gerätebedienung. Der begrenzte Umbau ist regulär und unabhängig am gebauten Artefakt softwaregeprüft; die Bereitstellung steht noch aus.

[E4-08](specs/E4-08-starter-blender-assets.md) liefert einen eigenen Blender-Roadbike, eine Kiefer und ein Felscluster samt Vorschauen, Manifest und Lizenznachweis. Export, Blender-Reimport, Asset-Validator, vollständiges Gate, Build und unabhängiges Review sind softwaregeprüft. Laufzeitintegration, Fahreranimation, Meshopt/KTX2 und Performance-Nachweis bleiben offen; die vollständigen E4-Checkboxen unten bleiben deshalb unverändert.

[E4-09](specs/E4-09-realistic-procedural-bike.md) ersetzt das Zylinder-Rad in Spiel und Garage durch ein prozedurales Rennrad mit echter Rahmengeometrie, vollständigem Antrieb, Scheibenbremsen und Cockpit. Rahmen und Laufräder sind über `assetRef` datengetriebene, erweiterbare Specs. Die Beine treten per Zwei-Knochen-IK. [E4-10](specs/E4-10-detailed-procedural-rider.md) ersetzt den provisorischen Fahrerkörper durch einen detaillierten, geskinnten Fahrer mit Gesicht, Helm, Handschuhen, Schuhen und gemalten Trikotdesigns. Die Checkbox bleibt offen, bis Oberkörperbewegung, Wiegetritt (henrysachs/voltonaut#69) und ein LOD für Bots folgen.

[E4-11](specs/E4-11-in-ride-menu-redesign.md) vereinheitlicht Fahrtmenü, Gerätedialog und Garage mit gemeinsamen Tokens, klaren Button-Zuständen, einem festen Menüraster und sichtbaren Scrollzuständen. Tabs und Inhalte bleiben von 320 bis 1440 px ohne Überlappung erreichbar. Der begrenzte Umbau ist am tatsächlich gebauten Artefakt softwaregeprüft und unabhängig reviewed. Echte GPU-FPS mit Glas-Look und Henrys Screenshot-Freigabe bleiben offen.

- [ ] `RenderSystem`-Scheduler (ADR-008), Qualitätsstufen Low–Ultra, dynamische Auflösung, Debug-Overlay (`renderer.info`, fps)
- [ ] PBR-Rendering, HDRI-Umgebung (PMREM), Sonnenlicht mit **Cascaded Shadow Maps**, Kontaktschatten
- [ ] „Voltonaut Loop" (~12 km: See, Wald, KOM, Sprint) als Route-Daten; Straßen-Mesh mit Markierungen/Randsteinen; Terrain-Chunks mit LOD + Geomorphing; Splat-Texturen
- [ ] Vegetation per Instancing + Impostoren, Poisson-Scatter per Seed
- [ ] Asset-Pipeline `mise run assets` (glTF → meshopt + KTX2), Asset-Budget-Check im `check`
- [ ] Rad + Fahrer (CC0-Basis/Blender), Kurbel synchron zur Kadenz, Beine per IK, Laufräder nach Tempo
- [ ] Kameras: Verfolger, Nah, Helikopter, Ego; Speed-FOV
- [ ] Spiel-HUD (`04` §9) inkl. Mini-Höhenprofil und Mini-Map
- [ ] Visuelle Regressionstests (deterministische Szene) + Performance-Budget-Szene (`10-testing.md` §7–8)
      **Abnahme:** ≥ 60 fps p50 auf Henrys Laptop (High oder Medium, `mise run perf`); Beine sichtbar synchron zur echten Kadenz; Runde schließt nahtlos; Budget- und Screenshot-Tests grün.

## E5 – Backend-Grundlage & Accounts

**Ziel:** Server auf dem Hetzner-VPS läuft; man kann sich anmelden, Profil und Fahrten werden synchronisiert. Solo/Gast/Sim funktionieren weiterhin ohne Server.

- [ ] `database/`-Modul: Drizzle + SQLite (WAL), `drizzle-kit`-Migrationen, Litestream-Backup aktiv
- [ ] Zod-API-Schemas in `packages/shared/src/api` + Contract-Fixtures (`fixtures/api/`), Response-Validierung im Test-Interceptor
- [x] Auth-Grundlage aus PR #6 integriert; lokale Accounts und Sessions mit stabiler `users.id`. Seit `191d4e8` auf `main`. Cloudflare-OIDC ist damit noch nicht implementiert.
- [ ] Auth über Cloudflare Access OIDC (ADR-013, [E5-03](specs/E5-03-cloudflare-access-oidc.md)): Code Flow + PKCE, sichere Login-Transaktion, explizite Identitätsverknüpfung, lokale Bearer-Session, Logout, Rate-Limits, Login-Klick und exaktes CORS. Kein Access-Proxy vor Webseite oder API. App, Zwei-Personen-Pilot-Policy und sichere Credential-Hinterlegung sind nach separater Freigabe eingerichtet, siehe [E5-04](specs/E5-04-access-oidc-pilot-setup.md). Die API meldet `Teams Free Base`. Seats, echte Pilot-Anmeldung, Laufzeitumsetzung und Produktionsfreigabe stehen aus. Magic Link nach Cutover deaktivieren oder entfernen; Mailversand nur optional für Transaktionsmails oder ausdrücklich gewählten Legacy-/Entwicklungsbetrieb, keine Mailzugangsdaten als OIDC-Startvoraussetzung.
- [ ] `accounts/`: RiderProfile GET/PUT (ersetzt lokales Profil aus E3, Migration lokal → Account)
- [x] [E5-10](specs/E5-10-membership-admin.md): Normal/Premium/Pro und unabhängiges VIP manuell im Konto-Overlay verwalten. Serverberechtigung bleibt getrennt. Additive Migration, Operator-CLI, Sessiongrenzen und Bestätigungsrennen sind softwaregeprüft und unabhängig geprüft. CI, Integration, Bereitstellung und Henrys erster bestätigter Adminzugang stehen noch aus. Keine Preise oder Spielsperren.
- [ ] `rides/`: Upload (idempotent), Plausibilitätsprüfung Stufe 1–4 (`08-backend.md`), Fahrthistorie
- [ ] Client `sync/`: Cache, Outbox mit Retry, Gastmodus, Status-Anzeige „offline / synchronisiert"
- [x] `@nestjs/throttler` und [E5-11](specs/E5-11-account-data-export-deletion.md): Kontodaten exportieren und löschen. Export einschließlich Identitäten und Volts-Journal, atomare Löschung, HMAC-Identitätssperren, späte Schreib-/Link-Guards, Outbox-Bereinigung und Browserfluss sind implementiert und durch fokussierte Tests belegt. Vollständiges Gate auf dem integrierten Head, erneutes unabhängiges Review, CI und Bereitstellung bleiben getrennte Nachweise.
- [ ] VPS-Deploy aktiv (Voraussetzung: E0-opt erledigt)
- [ ] Domänen-Metriken (ADR-010): OIDC-Login success/failed ohne Identitäts- oder Tokenlabels, Fahrt-Uploads accepted/flagged/rejected, SQLite- und Litestream-Gesundheit (Backup-Lag)
- [ ] Tests: `@nestjs/testing` + Supertest, Golden-Fahrten auch gegen `POST /v1/rides`, Plausibilitäts-Fixtures (echte Fahrt ok, manipulierte Fahrt flagged)
      **Abnahme:** Henry meldet sich am Laptop an, fährt eine Stunde, Fahrt erscheint in der Server-Historie; Fahrt offline gefahren wird später automatisch hochgeladen; Sim-Fahrt bringt keine Belohnung.

## E6 – Gamification & Volts-Ökonomie (→ MVP)

**Ziel:** Jede Fahrt bringt verbindlichen Fortschritt – mit Spielgefühl.

Präzisierung vom 24.11.2026: Fortschritt entsteht bereits während gewöhnlicher Fahrt, unabhängig vom Aufnahme-Knopf. Der Server bestätigt Fahrtabschnitte; bestätigte Gewinne bleiben bei Abbruch erhalten. Die erste verbindliche Volts-Buchung ist implementiert und softwaregeprüft. Produktive Quellenfreigabe und Hardwareabnahme bleiben offen.

- [ ] `progression/`: XP/Level serverseitig aus akzeptierten Fahrten; Level-Up-Effekt im Client
  - [x] [E6-02](specs/E6-02-base-reward-quotes.md): reine Basisangebote für XP, Level und Volts mit explizitem Tagesrestbudget softwaregeprüft. Keine Vergabe oder Kontobuchung.
  - [x] [E6-03](specs/E6-03-native-ride-facts.md): native Tickfakten für spätere laufende Auswertung. Gate, Mutation, Build, Basisvergleich und unabhängiges Review softwaregeprüft. Keine Uploads, Freigaben oder Belohnungsbuchungen; Deployment folgt mit dem Merge.
  - [x] [E6-04](specs/E6-04-ride-progress-journal.md): HR-freie, unveränderliche Checkpoint-Projektion aus genau einem Advance pro Wake. Gesamtgate, Mutation, Build, Basisverhalten und unabhängiges Review softwaregeprüft. Der Projector besitzt keine Persistenz; E6-07 bis E6-10 ergänzen Outbox und Serverbuchung.
- [x] [E6-05](specs/E6-05-volts-ledger.md): `economy/`-Volts-Ledger, Verdienformel (`06`), Tageslimit; Property-Test „Kontostand nie negativ". Kumulative Tickbereiche, Tagesbudget und echte SQLite-Konkurrenz softwaregeprüft. Automatische Progress-Buchung ist in E6-07 bis E6-10 softwaregeprüft und produktiv weiterhin gesperrt. Shop-Kauf und Hardwareabnahme bleiben getrennt.
  - [x] [E6-07](specs/E6-07-progress-policy.md): Transport-, Quellen-, Zustimmungs- und UTC-Tagespolitik softwaregeprüft. Produktive Quellenpolitik bleibt deaktiviert.
  - [x] [E6-08](specs/E6-08-progress-consent.md): versionierte, widerrufbare Zustimmung und globale Journal-/Sessionbindung softwaregeprüft.
  - [x] [E6-09](specs/E6-09-progress-outbox.md): HR-freie lokale Outbox mit Offline-Status, Kapazität und idempotentem Retry softwaregeprüft. Echte Browser-IDB-Offlineprüfung bleibt offen.
  - [x] [E6-10](specs/E6-10-progress-server-intake.md): authentifizierte Checkpoint-Annahme und atomare Volts-Buchung softwaregeprüft. Keine XP, synthetischen Fahrten oder produktive Quellenfreigabe.
  - [ ] [E6-11](specs/E6-11-progress-display.md) (#61): HUD-Vorschau und vom Server bestätigte Volts der laufenden Fahrt, Status für ausstehend, offline und Fehler, Historie bestätigter Journale im Konto-Menü. Implementiert und softwaregeprüft; Review, Merge und Hardwareabnahme offen.
- [ ] Domänen-Metriken: Volts-Ledger-Einträge und -Summe (Tageswerte in Grafana aus Countern, keine Datums-Labels)
- [ ] **Blitz-Pickups ⚡** in der Welt (Emissive + Bloom, Funken-Partikel, Flug in den HUD-Zähler), serverseitige Pickup-Prüfung
- [ ] GPU-Partikelsystem (Basis für alle späteren Effekte)
- [ ] Season Pass ([E6-06](specs/E6-06-season-pass.md)): Phase A (Schemas, reine Rechenlogik, `season-01` als Daten) in Arbeit; Vergabe und Menü warten auf bestätigte Abschnitte und Server-Inventar
- [ ] Segmente (1 Sprint, 1 KOM) mit Banner-Torbögen, Countdown-Flaggen, Live-Delta, PB-Konfetti; PBs serverseitig
  - [x] [E6-01](specs/E6-01-visible-segments.md): vorläufige Sprint-/KOM-Anzeige mit laufender Zeit, Restdistanz und Rundenergebnis softwaregeprüft. Keine bestätigten PBs oder Belohnungsbuchungen.
- [ ] Zielbogen/Rundenanzeige; 9 Start-Badges (Prädikate in `packages/rules`)
- [ ] Fahrtzusammenfassung: vorläufig → bestätigt (Blitz-Regen-Animation)
- [ ] Erste Sounds: Wind, Freilauf, Schalten, Blitz-Sammeln, PB-Fanfare
      **Abnahme:** Nach einer echten Stunde zeigt der Server XP, Level, Volts, PBs und Badges; identisch auf zweitem Browser nach Login; E2E „fahren → Blitz sammeln → Volts bestätigt" grün.

## E7 – Customizing, Garage & Shop

**Ziel:** Eigener Fahrer, eigenes Rad, Freischalten mit Volts.

[E7-01](specs/E7-01-garage-shop-foundation.md) liefert den softwaregeprüften Tab „Garage / Shop" mit striktem Katalog, Slot- und Farbauswahl, provisorischer 3D-Vorschau sowie Freischaltbedingungen und Preisen. Vollständiges Gate, Mutation, Build und unabhängiges Review sind grün. Käufe, Besitz und dauerhaftes Ausrüsten bleiben deaktiviert. Die vollständigen E7-Kriterien, Merge und Bereitstellung bleiben offen.

[E7-02](specs/E7-02-server-inventory-shop.md) ergänzt das Server-Inventar mit atomaren, idempotenten Käufen, die Operator-Gutschrift `admin credit` und den aktiven Kaufknopf der Garage für angemeldete Fahrer. Das Mindestlevel bleibt bis zur Progression ungeprüft (ADR-031). Stand: implementiert und softwaregeprüft (Unit, Integration, E2E im Gastmodus); Merge, Bereitstellung und Henrys Abnahme offen. Ausrüsten nur besessener Items folgt mit #65.

[E7-03](specs/E7-03-purchase-confirmation.md) macht den Kauf zweistufig: „Kaufen (n ⚡)“ öffnet eine Bestätigung mit Preis und Kontostand danach, der Fokus liegt auf „Abbrechen“. Stand: implementiert und softwaregeprüft (Unit, E2E angemeldet mit gemocktem Server); Merge und Bereitstellung offen.

[E7-04](specs/E7-04-operator-grant-audit.md) ordnet jede Volts-Gutschrift einem aktiven Admin-Konto zu (`admin credit --operator <adminUserId> …`). Ältere Gutschriften bleiben als „Operator unbekannt (vor Einführung)“ markiert. Stand: implementiert und softwaregeprüft (Integration, Migration, CLI); Merge und Bereitstellung offen.

[E7-05](specs/E7-05-garage-loadout.md) speichert die Ausrüstung pro Konto (`GET`/`PUT /v1/me/loadout`, nur besessene Items und Katalogfarben), zeigt in der Garage je Item „ausgerüstet“, „besessen“, „käuflich“ oder „gesperrt“ und überträgt die Ausrüstung per `render.look` an den Fahrer in der laufenden Fahrt. Stand: implementiert und softwaregeprüft; Merge, Bereitstellung und Henrys Abnahme offen.

[E7-06](specs/E7-06-garage-showroom.md) ergänzt Studio-Licht, Boden und Drehteller, eine begrenzte Orbit-Kamera für Maus, Touch und Tastatur sowie Reduced-Motion-Verhalten. Der Fotomodus zeigt die Vorschau als Bühne und lädt nur den Preview-Canvas als PNG. Stand: implementiert und softwaregeprüft mit 53 Garage-Unit-Tests, 17 gezielten E2Es und 65 zusätzlichen Garage-, Kauf-, Menü- und Layout-Regressionen. Screenshots und das decodierte PNG sind Test-Anhänge. Unabhängiges Review ist grün. Henrys Sichtprüfung, Merge und Bereitstellung bleiben offen. Die vollständige E7-Checkbox bleibt deshalb unverändert.

- [ ] Modulare Rider-/Bike-Modelle mit Slots und Farbmasken (`05`), Skalierung nach `heightCm`
- [ ] Item-Katalog (`packages/rules/data/catalog`) + Schema-Test; Start-Katalog
- [ ] `inventory/` + `POST /v1/shop/purchase` (atomar), Ausrüsten nur besessener Items (E7-02, E7-05 softwaregeprüft; Abnahme offen)
- [ ] Garage-Showroom (Studio-Licht, Drehteller, Fotomodus), Shop mit Preisen in ⚡, gesperrte Items mit Bedingung
- [ ] Wiegetritt/Ducken-Posen, Kurvenneigung
      **Abnahme:** Henry kauft ein Laufrad mit Volts und rüstet es aus; nach Reload/anderem Browser identisch; Kauf ohne genug Volts abgelehnt; visuelle Tests der Garage grün.

## E8 – Lebendige Welt: Bots, Windschatten, Tageszeit, Wetter, Atmosphäre

**Ziel:** Aus der Strecke wird eine Spielwelt.

[E8-01](specs/E8-01-deterministic-environment.md) ergänzt den ersten deterministischen Umweltschnitt im Render-Worker. Tageszeit und Wetter steuern Himmel, Sonne, Nebel und Regen ohne Änderung an Physik oder Fahrereingaben. Low deaktiviert Regen und Schatten. Der korrigierte Regen ist im Browser-Screenshot sichtbar. Vollständiges Gate, Build und unabhängiges Review sind grün. Merge, CI und Bereitstellung stehen noch aus. Nasse Straßen, Wolken, Sterne, Mond, Radlicht und vollständige Wetterübergänge bleiben offen.

- [ ] **AI-Bots** (`packages/engine/bots`): Persönlichkeiten, Gruppen, Attacken, Sprints; Fahrer-LODs + Impostoren
- [ ] **Windschatten** in der Engine (auch Trainer-Widerstand) + sichtbarer Effekt (HUD-Indikator, Luftstrom-Partikel, leiserer Wind)
- [ ] Spurwahl/Überholen (laterale Position)
- [ ] **Day/Night-Zyklus** (Sonne, Sky, Sterne, Laternen, Radlicht) und **Wetter** (Wolken, Nebel, Regen mit nasser Straße, Wind-Animation)
- [ ] **Post-Processing:** SMAA, Bloom, SSAO (High), Farb-LUT pro Biom, Tiefenunschärfe für Cinematic
- [ ] **Roadside life:** Zuschauer mit Vertex-Animation an KOM/Sprint/Ziel, Fahnen, Tiere, Vögel, Verpflegungsstand
  - [ ] [E8-02](specs/E8-02-roadside-billboards.md): Billboards mit 3 pro km, Prioritätsorten im Raster, drei rotierenden Platzhaltermotiven, 2 Draw Calls ohne Schattenpass und freier Kamerasicht im Sim-Modus softwaregeprüft. Kongstrong-Motiv mit Lizenz und Messung auf Henrys Laptop stehen aus.
- [ ] **Kameras:** TV-Seitenkamera, **Cinematic-Modus** mit automatischem Schnitt, Fotomodus
- [ ] **Audio/Musik:** räumlicher Jubel, Reifen/Untergrund, Wetter-Ambience, Biom-Musik (CC0/eigen), Mixer
- [ ] Performance-Budget-Szene „Peloton am KOM" (30 Bots, Regen, Abend) im Budget
      **Abnahme:** 60-min-Fahrt mit 20 Bots bei Wetterwechsel und Sonnenuntergang ≥ 60 fps p50 auf Henrys Laptop (Medium); Windschatten messbar (Golden-Test) und spürbar; visuelle Tests für Tag/Nacht/Regen grün.

## E9 – Live-Gruppenfahrten

**Ziel:** Mit Freunden gemeinsam fahren.

- [ ] `live/`: `LiveGateway` (`@nestjs/websockets` + `platform-ws`), Auth im ersten Frame, Räume (Route + Raumcode), Limits
- [ ] Client `net/`: Join, 2–4 Hz State, Interpolation, Reconnect; Contract-Tests der WS-Schemas
- [ ] Remote-Fahrer als `RiderView` (Name-Tag, Avatar aus Server); Windschatten hinter Freunden (v2, Latenz prüfen)
- [ ] `mise run sim:crowd` (Fake-Clients für Lasttest)
- [ ] Domänen-Metriken: aktive Fahrten, offene WebSocket-Verbindungen, Gruppenfahrt-Räume
- [ ] Spaß-Modus ([E9-01](specs/E9-01-fun-mode-items.md), #45): Phase 1 (Item-Boxen, Power-ups solo) im Sim-Modus softwaregeprüft, Hardware und Review offen; Malus gegen Bots nach #70, gegen Freunde nach #73/#74
      **Abnahme:** Zwei Accounts sehen sich flüssig auf derselben Strecke; Server übersteht Client-Abbrüche; 30 Fake-Clients ohne Ruckeln.

## E10 – Mehr Spiel: Inhalte & Extras

- [ ] Biome Küste, Alpenpass (Serpentinen), Nachtstadt (Neon); Streckenauswahl mit Vorschau
  - [ ] Nachtstadt als Cyberpunk-Megacity ([E10-15](specs/E10-15-night-city-megacity.md), #151): Türme mit Fenstern, Neon mit Bloom, Laternenlicht auf der Fahrbahn, Tag und Nacht unterscheidbar. Softwaregeprüft; Optik und ADR-035 am 2026-11-27 von Henry freigegeben; Hardware (#86) offen.
- [ ] Zusammenhängende Welt: Straßennetz, Höhenraster, Biome als Regionen ([ADR-033](decisions/ADR-033-connected-worlds.md), #150)
  - [x] Schritt 1 ([E10-11](specs/E10-11-connected-world.md)): Welt-Datentypen mit Knoten, Abschnitten, Wegen und Regionen in `packages/engine`; Höhenstetigkeit an Knoten und Krümmungsgrenze je Sehne geprüft; bestehende Strecken sind je eine Welt mit einem Weg, Golden-Fahrten bit-identisch. Gemergt mit #158.
  - [ ] Schritt 2 ([E10-12](specs/E10-12-world-heightfield.md)): Höhenraster der Welt in 256-m-Kacheln ersetzt den Geländestreifen, auch für Küste, Alpenpass und Nachtstadt (#138); Korridor-Einebnung mit tieferer Straße als Gewinner; exakter Abstandstest für alle sechs Routen (≥ 5 cm, gemessen 6 cm). Softwaregeprüft, CI und Review offen; Render-Budget auf echter Hardware offen (#86).
  - [x] Schritt 4 ([E10-13](specs/E10-13-world-recording-contract.md)): Aufnahme-, Spur- und Progress-Vertrag mit `worldId`, `worldRevision` und `pathId`; Server rechnet Weltwege mit `replayRevision: "world-path-1"` nach; Altaufnahmen mit `routeId`/`routeRevision` bleiben lesbar und werden nicht neu bewertet; Migration `0015` erhält alle Progress-Journale. Gemergt mit #164.
  - [ ] Schritt 3 ([E10-14](specs/E10-14-voltonaut-world.md), #171): Welt `voltonaut` mit Wald, Küste und Nachtstadt als Regionen, Übergangsstraßen und 23-km-Voltonaut-Tour; Regionsfarben überblenden, Ausstattung je Region nur in Sichtweite, Nebenstraßen gezeichnet. Softwaregeprüft, CI und Review offen; Atmosphäre je Region und Alpenpass folgen.
  - [ ] Region Weinberge ([E10-17](specs/E10-17-region-weinberge.md), #146): Weg „Weinberg-Intervalle“ (12,4 km, neun Rampen mit 3,5–6,8 %, KOM-Segment) als Region zwischen Wald und Küste in Welt `voltonaut` Revision `2`; Rebzeilen entlang der Höhenlinien, Zypressen und Steinhäuser instanziert, Server rechnet Revision `2` nach, Revision `1` bleibt nachrechenbar. Softwaregeprüft, CI und Review offen; Hardware offen; Atmosphäre je Region folgt.
  - [ ] Schritt 5: Abbiegen und Mini-Map (#85)
- [ ] Themenwelten (#159): originale Fantasiewelten als eigene Welten nach ADR-033 §1
  - [ ] [E10-16](specs/E10-16-felsental-world.md): Steinzeit-Welt `felsental` mit 9-km-Talrunde, Steinbruch-KOM (2 km, 4–7 %), Felsenhäusern, Palmen und Farnen, Dino-Statuen und vier glühenden Vulkanen; der Server rechnet Weltwege nach. Implementiert; AK1–AK8 durch Tests und Sim-Messläufe belegt, Rundenspitze 122 Draw Calls / 277 k Dreiecke (SwiftShader); Dom, Tunnel und Tür jedes Hauses bestehen die Bodeninvariante aus E10-15 als stehende Teile. CI und Review am neuen Head von PR #182 offen. Offen sind außerdem Henrys Optikfreigabe der Screenshots, das Render-Budget auf echter Hardware (#86) und die Bereitstellung. Dark-Fantasy (#179), Wüstenplanet (#180) und Steinzeit-Rad (#181) folgen in eigenen Issues; die Neon-Megacity geht in #151 auf.
- [ ] **Power-ups** (Aero-Boost, Leichtgewicht, Windschatten-Magnet) inkl. serverseitiger Nachrechnung
- [ ] Ghost der PB-Fahrt; Events/Herausforderungen (z. B. „Wochen-KOM")
- [ ] GPX-Import (optional), FIT-Export (Strava/Garmin)
- [ ] Optionale ERG-Workouts (nutzt `ftpW`)
- [ ] Weitere Login-Methoden wie Passkeys im Broker prüfen; keine parallele direkte Auth-Implementierung ohne neue Entscheidung (ADR-013)
- [ ] WebGPU-Renderer und Ultra-Qualität evaluieren ([E10-10](specs/E10-10-webgpu-evaluation.md), [Issue #79](https://github.com/henrysachs/voltonaut/issues/79)). Entscheidung angenommen (2026-11-27): kein zweites Render-Backend, Ultra zurückgestellt ([ADR-030](decisions/ADR-030-webgpu-renderer.md)). Backend-Nachweis offen.
- [ ] Onboarding, Einstellungen, Barrierefreiheit HUD
- [ ] Installierbare PWA ([E10-09](specs/E10-09-installable-pwa.md), [Issue #88](https://github.com/henrysachs/voltonaut/issues/88))
  - [x] Manifest, Icons, versionierter App-Shell-Cache, kontrolliertes Update und Menü „App" am gebauten Artefakt softwaregeprüft (Offline-Reload, kein Cache für API-Daten).
  - [ ] Installation und Standalone-Start auf echtem Desktop- und Android-Gerät; Web Bluetooth in der installierten PWA an Henrys Trainer.
- [ ] Optionale Client-Telemetrie (ADR-010): aggregierte FPS/Framezeit und BLE-Trennungen sowie Fehler-Signaturen an einen eigenen Server-Endpunkt, keine Third-Party-Tracker
- [ ] Strava-Integration (optional): OAuth-Verbindung eines Strava-Kontos, akzeptierte Fahrt als Activity hochladen
  - [x] [E10-04](specs/E10-04-complete-ride-delivery.md): Worker-Journal, kanonische API und ausdrücklicher dauerhafter TCX-Versand gegen lokale Testanbieter softwaregeprüft. Bestehende Aufnahmen bleiben erhalten.
  - [ ] Echter Anbieterpilot mit Zustimmung, Callback-/Logprüfung, Sichtbarkeit und Betriebsfreigabe. Replay-Konsistenz bleibt ausdrücklich kein Hardwareattest.
