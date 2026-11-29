# 06 – Gamification & Ökonomie

Ab Tag eins Teil der Architektur. Clientseitig hört `game/` auf `RideEvent`s und zeigt **vorläufige** Werte live an; **verbindlich** (autoritativ) sind XP, Level, Volts-Kontostand und Inventar auf dem Server (ADR-005). `game/` schreibt nie in `RideState`.

## Fortlaufender Fortschritt

Henry präzisiert am 24.11.2026 den Zielzustand: Gewöhnliches Fahren verdient Fortschritt während der Fahrt. Das gilt unabhängig von manuell gestarteten oder beendeten Aufnahmefenstern. Eine animierte Vorschau mit ausschließlicher Vergabe beim Fahrtende erfüllt diesen Auftrag nicht.

Der Client zeigt die laufende Entwicklung. Der Server prüft und bestätigt aufeinanderfolgende Fahrtabschnitte. Bereits bestätigter Fortschritt bleibt bei Reload oder Abbruch erhalten. Offlinewerte bleiben bis zur Prüfung als unbestätigt erkennbar. Wiederholungen und überlappende Abschnitte dürfen keine Doppelvergütung auslösen. Kontowechsel dürfen keine Abschnitte einem anderen Konto zuordnen.

Die abschnittsweise Prüfung muss Bruchteile, die bestehenden Rundungsregeln und das gemeinsame Tageslimit erhalten. Sim-Fahrten erhalten keine Kontobelohnungen. Eine BLE-Selbstauskunft ist kein Hardwareattest. Numerische Fahrtfakten ersetzen keine Quellen- und Plausibilitätsprüfung.

E6-02 liefert reine Zahlenangebote. [E6-03](specs/E6-03-native-ride-facts.md) liefert die unveränderlichen nativen Tickfakten. [E6-04](specs/E6-04-ride-progress-journal.md) projiziert daraus HR-freie Checkpoints im Engine-Worker, unabhängig vom Aufnahmefenster. Der Projector besitzt keine Persistenz, kein Konto und keine Vergabepolitik. Bestehende Aufnahmen und Strava-Zuordnungen werden nicht neu bewertet.

[E6-07](specs/E6-07-progress-policy.md) bis [E6-10](specs/E6-10-progress-server-intake.md) sind implementiert und softwaregeprüft. Automatische Kontobelohnung ist standardmäßig deaktiviert. Eine Aktivierung gilt erst ab der nächsten Fahrt. Ein Widerruf stoppt neue Speicherung und Uploads sofort. Die lokale Outbox speichert höchstens 1200 Batches pro Konto und API-Origin ohne stille Löschung. Sim wird weder gespeichert noch hochgeladen.

Der Server bucht einen akzeptierten Bereich atomar ins Volts-Ledger. Er bestimmt den Belohnungstag aus `endedAtMs`, prüft Consent und Session in der Schreibtransaktion und erzeugt weder XP noch synthetische Fahrten. Die produktive Quellenpolitik bleibt deaktiviert. Hardwareabnahme und Bereitstellung sind separate Nachweise.

## Volts – die Ingame-Währung

Volts sind Voltonauts Währung, vergleichbar mit Zwifts Ingame-Währung: man verdient sie durch Leistung auf dem Rad und gibt sie im Garage-Shop für Räder, Laufräder und Kleidung aus.

### Darstellung: Blitze ⚡

- Stand [E6-11](specs/E6-11-progress-display.md): Das HUD zeigt oben rechts `⚡ <vorläufig> · <bestätigt> · <Status>`. Die Vorschau rechnet mit `calculateBaseRewards` aus nativen Checkpoint-Fakten, ohne Tageslimit. Bestätigt sind nur Volts aus Server-Quittungen des laufenden Journals. Status: Sim, Gast, aus, ausstehend, wird synchronisiert, offline, Fehler, bestätigt. Die Historie bestätigter Fahrten und der Server-Kontostand stehen im Konto-Menü. Animation und Blitz-Partikel folgen später.
- Symbol ist ein **kleiner Blitz**. HUD: animierter Blitz-Zähler oben rechts; bei jedem verdienten Volt-Paket „fliegt" ein Blitz in den Zähler (Partikel + kurzer Glow, max. 1 Animation/s, damit es nicht nervt).
- **In-World-Pickups:** schwebende, rotierende Blitz-Sprites/Meshes über der Straße (Emissive-Material, leichte Bloom-Aura, Sammel-Sound). Positionen deterministisch pro Route (`route.seed`), z. B. alle 1–2 km und auf Bergwertungen dichter. Einsammeln = Fahrer passiert die Distanzmarke (keine Lenkung nötig).
- Zusammenfassung nach der Fahrt: Blitz-Regen-Animation mit Aufschlüsselung (Arbeit, Höhenmeter, Pickups, Boni).
- Asset: eigenes Low-Poly-Blitz-Mesh (Blender, CC0) + Icon als SVG; Farbe Elektrisch-Gelb `#FFD60A` mit Cyan-Akzent.

### Verdienformel (pro Fahrt, Server berechnet nach)

```
volts_work   = floor(arbeit_kJ × 1.0)            // 1 Volt pro kJ mechanischer Arbeit
volts_climb  = floor(hoehenmeter × 1.5)          // Bergbonus
volts_pickup = Σ eingesammelte Blitze × 10       // nur Pickups, deren Distanzmarke laut Ride-Samples passiert wurde
volts_bonus  = Segment-PB 50 · Badge 100–500 · erste Fahrt des Tages 25
volts_total  = min(volts_work + volts_climb + volts_pickup + volts_bonus, restbudget_des_tages)
```

Größenordnung: 1 h @ 180 W ≈ 650 kJ, 300 Hm, 8 Pickups → ≈ 650 + 450 + 80 = **≈ 1 180 Volts/h**.
Regeln: keine Volts im Sim-Modus und ohne echten Leistungsmesser; Abfahrt ohne Treten bringt 0 kJ. Werte sind Startwerte ⚠️, nach 2–3 Wochen Nutzung nachjustieren.

Das Tageslimit beträgt **3000 Volts über alle Fahrten zusammen**, nicht je Fahrt. Volts-Boni aus dem Season Pass zählen nicht dagegen ([E6-06](specs/E6-06-season-pass.md)). Eine spätere Erhöhung des Limits ist vorgesehen. Der Server muss das verbleibende Budget rekonstruieren. Ein reines Zahlenangebot entscheidet nicht über Quellenakzeptanz oder tatsächliche Vergabe.

### Reines Basisangebot aus E6-02

`packages/rules` berechnet mit `calculateBaseRewards` ein unverbindliches `base_quote` aus validierten aggregierten Fahrtfakten. Das Angebot enthält ausschließlich Basis-XP und `volts_work + volts_climb`. Pickups, PBs, Badges und Erstfahrtboni bleiben offen. Die oben beschriebenen zusätzlichen Vergabefunktionen sind damit nicht implementiert.

`energyKj` bezeichnet mechanische Arbeit, keine Kalorien. `elevationGainM` enthält die gesamten positiven Höhenmeter. Die Volts-Höhenformel verwendet nicht die für XP gefilterten aktiven Höhenmeter.

`applyDailyLimit` erhält das Angebot und ein explizites Tagesrestbudget von 0 bis 3000. Es liefert `quotedVolts = min(candidate.total, budget)`, `withheldVolts = candidate.total - quotedVolts` und `remainingVolts = budget - quotedVolts`. Der Aufrufer reicht den Rest für weitere Angebote weiter. Rules besitzt keine Uhr, keinen Tageswechsel und keine Speicherung.

Jede öffentliche Rechenfunktion validiert ihre Eingaben erneut mit den eigenen Shared-Schemas und rechnet ausschließlich mit der geparsten Kopie. Objektmarken und `readonly` ersetzen diese Prüfung nicht. Eine Spread-Kopie kann ihre TypeScript-Marke trotz ungültiger Feldänderung behalten. `BaseVoltsQuoteSchema` verlangt sichere nichtnegative Ganzzahlen und `total == work + climb`. Zusätzliche Objektfelder sind ungültig. Ungültige Eingaben werfen einen Validierungsfehler, statt ein geklemmtes Angebot zu erzeugen.

Die Shared-Schemas begrenzen effektive Rohwerte wie die bestehenden Fahrtverträge auf 0–2000 W und 0–200 rpm. Aktive Zeit ist auf das bestehende Aufnahmefenster von sechs Stunden begrenzt. Strecke, gesamte und aktive Höhe sowie Arbeit sind jeweils auf `10^12` in ihrer benannten Einheit begrenzt. Diese reine Zahlengrenze hält die größten Basis-XP bei `2 020 000 000 360` und Basis-Volts bei `2 500 000 000 000`, sicher unter `Number.MAX_SAFE_INTEGER`. Sie ist kein physikalischer Plausibilitätsnachweis. Aktive Höhe darf die gesamte Höhe nicht übersteigen. Ungültige Eingaben werden verworfen, nicht geklemmt.

Die spätere Ermittlung tatsächlicher aktiver Fakten und die serverseitige Vergabe bleiben getrennte Aufgaben. Der letzte Snapshot und eine Batchdauer reichen dafür nicht. Weder synthetische Fakten noch Replay-Konsistenz oder BLE-Selbstauskunft autorisieren eine Buchung. Hardwareabnahme und Bereitstellung gehören nicht zu E6-02.

[E6-05](specs/E6-05-volts-ledger.md) ergänzt das serverseitige SQLite-Journal. Belohnung und Abbuchung sind idempotent und atomar; Kontostand und Tagesbudget werden aus dem Journal summiert. Zusammenhängende Bereiche erhalten kumulative Fakten; das Ledger bucht die Differenz zur vorherigen kumulierten Rundung. Dadurch ergibt die Summe aller Bereiche exakt die Ganzfahrt-Rundung. Checkpoint-Freigabe, Quellenpolitik, Mitternachtsfahrten, Shop-Käufe und bestehende Fahrten bleiben ausdrücklich unverändert.

### Shop & Freischalt-Ökonomie

| Seltenheit | Preis (Volts) | ≈ Fahrstunden | Zusätzliche Bedingung |
| ---------- | ------------- | ------------- | --------------------- |
| common     | 1 500         | ~1,3          | –                     |
| rare       | 6 000         | ~5            | Level ≥ 5             |
| epic       | 20 000        | ~17           | Level ≥ 15            |
| legendary  | 60 000        | ~50           | Level ≥ 30 oder Badge |

> **Übergang (E7-02, ADR-031 §4):** Der Server prüft das Mindestlevel noch nicht, weil die Progression fehlt. Bis dahin sind alle Shop-Items bei genug Volts kaufbar; Volts gibt es vorerst nur per Operator-Gutschrift. Die Levelprüfung muss spätestens mit den Fahrtbelohnungen (#59) aktiv werden. Schon gekaufte Items bleiben im Besitz.

- Manche Items sind **nicht kaufbar**, sondern nur über Level, Badges oder Distanz-Meilensteine erreichbar (z. B. KOM-Trikot nur per `kom-hunter`).
- Käufe sind endgültig (kein Wiederverkauf in v1); Kauf ist eine **Server-Transaktion** (Kontostand prüfen, abbuchen, Inventar ergänzen – atomar).
- Kontostand und Transaktionen als Ledger (`volts_ledger`), Kontostand = Summe; nie direkt überschreiben.

```ts
type UnlockRule =
  | { kind: "default" }
  | { kind: "level"; level: number }
  | { kind: "badge"; badgeId: string }
  | { kind: "distanceTotal"; km: number }
  | { kind: "shop"; priceVolts: number; minLevel?: number };
```

### Power-ups (optional, später)

Seltene Pickups neben den Blitzen (Aero-Boost, Leichtgewicht, Windschatten-Magnet, `04-world-3d.md` §7). Aktivierung per Play-Power-up-Taste; physikrelevant → im Ride-Upload protokolliert, serverseitig nachgerechnet; Segmentzeiten mit Power-up werden getrennt markiert. Kosten nichts, bringen keine Volts.

Davon getrennt gibt es den **Spaß-Modus** ([E9-01](specs/E9-01-fun-mode-items.md), [ADR-028](decisions/ADR-028-ride-modes-and-fun-items.md)). Er hat eigene Item-Boxen und Items, und für ihn gilt die Protokollierung oben ausdrücklich nicht: Er erzeugt keine Belohnungen, keine Fortschritts-Checkpoints und keine Aufnahme. Wer ihn in einer Sitzung betritt, macht alle späteren Aufnahmen dieser Sitzung zu rein lokalen Aufnahmen (Grund `ride_mode`), weil das Aufnahmeprotokoll keinen Modus kennt und der Server nur ohne Modus nachrechnet. Eine nachrechenbare Variante wäre ein eigener Schritt (Modus- und Item-Einträge in RecordingV2).

## XP & Level

- XP pro Fahrt: **20 XP/km** + **2 XP/Hm** + **1 XP/Minute** + Boni (Segment-PB 50, Badge 100–500, erste Fahrt des Tages 25).
- XP nur bei effektiven Rohwerten `powerW > 30` und `cadenceRpm > 20`, nicht bei geglätteten HUD-Werten. Beide Grenzen sind strikt. Sim-Modus vergibt keine XP. Das reine Schwellenprädikat `isXpActive` ermittelt noch keine aktiven Fahrtfakten.
- Basis-XP werden aus `activeDistanceM`, `activeElevationGainM` und `activeTimeS` berechnet. Jeder Bestandteil wird **einmal nach Aggregation der ganzen Fahrt abgerundet**, danach werden die drei Ganzzahlen summiert. Nicht pro Tick und nicht erst die ungerundete Gesamtsumme abrunden.
- Level 1 beginnt bei **0 Gesamt-XP**. Level 0 ist ungültig. Für Level 2 bis 50 gilt `xpForLevel(n) = round(500 · n^1.6)` → Level 2 = 1516 XP, Level 10 = 19 905 XP. `levelForXp` liefert die höchste erreichte Stufe, maximal 50. Gesamt-XP müssen sichere nichtnegative Ganzzahlen sein. ⚠️ Kurve justieren.
- Jedes Level vergibt mindestens ein Item oder Volts-Bonus. Noch nicht umgesetzt: `packages/rules/src/levels.ts` enthält bisher nur die Kurve, Server und Client teilen das Paket.

## Season Pass

Spec: [E6-06](specs/E6-06-season-pass.md). Eine Saison dauert 8 bis 12 Wochen und hat mindestens 20 Stufen. Saisonpunkte entsprechen den Basis-XP derselben bestätigten Fahrtabschnitte. Pro Abschnitt zählt die Differenz der kumulierten Fahrtpunkte, damit die Rundung der ganzen Fahrt gilt. Ein Abschnitt zählt, wenn seine Fahrzeit im Zeitraum liegt (Start inklusive, Ende exklusiv). Jede Stufe vergibt ein Saison-Item (`UnlockRule` `{ kind: "season" }`) oder einen Volts-Bonus, und zwar genau einmal. Verdiente Items bleiben nach Saisonende. `season-01`: 20 Stufen zu je 1 800 Punkten ⚠️ Startwert. Bisher sind nur Schemas, Rechenlogik und Daten umgesetzt, keine Vergabe.

## Badges / Achievements (Startliste)

| ID                                                                                                                                                                | Bedingung                         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `first-ride`                                                                                                                                                      | erste Fahrt beendet               |
| `hour-of-power`                                                                                                                                                   | 60 min am Stück                   |
| `century-km`                                                                                                                                                      | 100 km gesamt                     |
| `everest-lite`                                                                                                                                                    | 1 000 Hm in einer Woche           |
| `kom-hunter`                                                                                                                                                      | KOM-Segment 5× gefahren           |
| `streak-7`                                                                                                                                                        | 7 Tage in Folge gefahren          |
| `gear-masher`                                                                                                                                                     | 200 Schaltvorgänge in einer Fahrt |
| `bolt-collector`                                                                                                                                                  | 100 Blitz-Pickups gesamt          |
| `night-owl`                                                                                                                                                       | Fahrt nach 22 Uhr (Lokalzeit)     |
| Badges als Daten + reine Prädikat-Funktion `(ctx: BadgeContext) => boolean` in `shared/`, damit Client (Vorschau) und Server (verbindlich) dieselbe Logik nutzen. |

## Segmente

- Definition in der Route (`SegmentDef`: `sprint` | `kom` | `lap`, `startM`–`endM`).
- Erkennung in `engine` über `segment.entered/exited`. Die vorhandenen Ereigniszeiten markieren das Tickende (0,05 s), nicht interpolierte Grenzübertritte. [E6-01](specs/E6-01-visible-segments.md) zeigt daraus eine ausdrücklich vorläufige Spielsession-Vorschau mit laufender Zeit, Restdistanz und letztem Abschluss je Segment und Runde. Auto-Pause hält die Enginezeit und damit die laufende Segmentzeit an. Zeitlücken, fehlende Grenzen und Engineausfall entwerten betroffene Versuche.
- Interpolierte Grenzzeiten, Live-Delta zur bestätigten PB und serverseitige PBs bleiben Zielzustand. Die Vorschau gehört nicht zum gewählten Aufnahmefenster und schreibt weder PBs noch Belohnungen, Aufnahmeresultate oder Exporte.
- PBs liegen auf dem Server (pro Account), lokal gecacht. Ghost der PB-Fahrt (1-Hz-Positionen) später.

## Fahrtzusammenfassung

Distanz, Zeit, Hm, Ø/Max-Watt, Ø-Kadenz, Ø/Max-Puls, kJ, XP, Volts (vorläufig → nach Sync „bestätigt"), neue Badges/Unlocks/PBs.

## Speicherung (ADR-005)

- **Server (autoritativ):** Account, Rider-Profil, Inventar, XP/Level, Volts-Ledger, Badges, PBs, Fahrt-Zusammenfassungen (+ komprimierte 1-Hz-Samples für Plausibilitätsprüfung, Aufbewahrung begrenzt).
- **Client (Cache + Outbox):** IndexedDB-Spiegel von Profil/Inventar/Progression für Offline-Start; abgeschlossene Fahrten landen in einer **Outbox** und werden beim nächsten Online-Kontakt hochgeladen (idempotent über `rideId` = UUID).
- **Gastmodus:** ohne Account fahrbar; Fahrten bleiben lokal und können innerhalb von 30 Tagen nach Account-Erstellung nachträglich hochgeladen werden.
