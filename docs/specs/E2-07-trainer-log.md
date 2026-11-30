# Spec E2-07 – Zeitgestempeltes Trainerprotokoll für die Probefahrt

- **Roadmap-Bezug:** `docs/07-roadmap.md` → E2, Checkbox „Testfahrt-Protokoll mit Henry: 3 Gänge × 3 Steigungen, subjektives Gefühl + Logs“ (Teil „Logs“); Issue #55 (Einheit U1), Tracking #194
- **Status:** Review
- **Betroffene Module:** `packages/ble` (`ftms/controlSession.ts`, `ftms/controlProcedure.ts`, `ftms/adapter.ts`, `ftms/controlConnection.ts`, `devices.ts`, `isolatedTrainerLog.ts`, `trainerLog*.ts`), `apps/web/src/rideDevices.ts`, `apps/web/src/ui/connect`

## Ziel

Nach der ersten echten Probefahrt (Mo 30.11.2026) lädt Henry ein JSON-Protokoll herunter. Es zeigt für jedes Trainerziel, jeden Control-Point-Write und jede Antwort die Zeit. Bisher zeigten Gerätedialog und HUD nur den letzten Zustand ohne Zeit; für die Abnahme von #55 (< 300 ms, ACKs, Reconnect, Rechteverlust, keine alten Ziele) gab es keinen Beleg.

## Datenform

`tMs` ist die monotone Zeit in ms seit Protokollstart aus der injizierten Uhr (`performance.now()`), `startedAt` der einzige Wanduhr-Anker (ISO 8601). Bytes sind Hex mit Leerzeichen.

| `kind`          | Quelle                                    | Felder                                         |
| --------------- | ----------------------------------------- | ---------------------------------------------- |
| `device`        | Trainer-Adapter nach GATT-Connect         | `name` (Gerätename)                            |
| `connection`    | Bus `device.status` des Trainers          | `status`                                       |
| `shift`         | Bus `controller.button`, nur Druck        | `direction`, `source` (`keyboard`, Play-Seite) |
| `target`        | Session reiht neues Engine-Ziel ein       | `command` (Grade, Wind, Crr, Cw), `bytes`      |
| `write`         | Prozedur übergibt Write an den Transport  | `opCode`, `bytes`                              |
| `result`        | Control-Point-Indication                  | `opCode`, `result`                             |
| `invalidResult` | nicht lesbare Indication                  | `bytes`                                        |
| `timeout`       | Frist von 3 s abgelaufen                  | `opCode` (Zahl oder `subscribe`)               |
| `writeFailed`   | nativer Write abgelehnt                   | `opCode`                                       |
| `authority`     | jeder Authority-Wechsel                   | `authority` (inkl. `reason`/`step`)            |
| `machineStatus` | Fitness Machine Status `0x2ADA`           | `bytes` (erstes Byte = Op-Code)                |
| `sample`        | Bus `trainer.data`, höchstens alle 200 ms | `powerW`, `cadenceRpm`, `speedMps` (falls da)  |

Export (`TrainerLogExport`): `format: "voltonaut.trainer-log"`, `version: 1`, `startedAt`, `exportedAtMs`, `capacity`, `droppedEntries`, `summary`, `entries`. Beide Latenzen zählen nur bei aktiver Steuerung (Nearest-Rank p50/p95, Maximum, Anzahl):

- `summary.shiftToAckMs` misst vom Schaltdruck bis zur Erfolgs-Indication des ersten `0x11`-Writes, der ein nach dem Druck eingereihtes Ziel trägt. Das schließt den Takt der Engine (ein reguläres Kommando je 5 Ticks bei 20 Hz) und den 250-ms-Slot ein und ist die Zahl für „< 300 ms nach Schalten“. Ein Druck ohne eigenes Ziel vor dem nächsten Druck (Gangende, Drücke, die sich in einem Tick aufheben) zählt nicht. Ein letzter Druck ohne eigenes Ziel paart sich mit dem nächsten Ziel; lange Werte daher an den Einträgen prüfen.
- `summary.ackLatencyMs` misst vom ersten eingereihten Ziel bis zur Erfolgs-Indication des `0x11`-Writes, der es oder ein neueres Ziel trägt.

Beides ist **ACK-Latenz, nicht der gefühlte Widerstand**; den liest man nach der Fahrt aus `sample.powerW`. Dazu `timeouts`, `failures` (Authority `failed`), `controlLost` (Authority `lost`) und `reconnects` (Verbindung `reconnecting`).

**Speicher:** Ringpuffer mit 120 000 Einträgen. Ungünstigster Fall je Fahrsekunde: vier `0x11`-Zyklen im 250-ms-Takt mit Ziel, Write, Ergebnis und Status (16) plus fünf Samples, also 21 Einträge/s. 75 min × 60 s × 21 = 94 500. 120 000 reichen damit für etwa 95 min, auf einer echten Fahrt weit länger.

**Besitz:** Die Fakten entstehen in `packages/ble`; dort liegt auch der Recorder (`trainerLogRecorder.ts`). Gründe: Op-Codes und die Paarung Write ↔ Antwort sind Protokollwissen, Pakete dürfen nichts aus Apps importieren (die Sink-Schnittstelle muss also ohnehin in `ble` liegen), und `ControlTestRig` prüft alles ohne DOM. Trainercode hält die Senke nur als `IsolatedTrainerLog` (`isolatedTrainerLog.ts`), den `createFtmsControl` einmal je Trainer erzeugt; auch der Gerätename des Adapters läuft hindurch. Wirft `record()`, endet der Fehler dort, und weder Write noch Authority-Wechsel noch Sitzung ändern sich. Der Typ ist nominal, Steueroptionen nehmen keine rohe Senke an. `game/` besitzt Fahrtzustand aus Engine-Ereignissen; dieses Protokoll ist Gerätezustand („Verbindungsstatus, Rohdaten der Geräte → devices/ je Adapter“, `docs/01-architecture.md`). Der Composition Root (`rideDevices.ts`) erzeugt ein Protokoll pro Seitenaufruf, die UI ruft nur `export()`.

## Abnahmekriterien

- [x] AK1 – Jeder Eintrag trägt `tMs` aus der injizierten Uhr; der Export hat genau einen Anker `startedAt`.
- [x] AK2 – Das Protokoll enthält alle Arten aus der Tabelle oben mit den genannten Feldern.
- [x] AK3 – Das Protokoll sendet, wiederholt und verzögert kein Kommando (`AGENTS.md` §3 Regel 9): Dieselbe Skriptfahrt (Coalescing, Kadenzverlust, Timeout, Reconnect, Rechteverlust) erzeugt ohne Protokoll, mit Protokoll, mit übergelaufenem Ringpuffer (Kapazität 1) und mit einer Senke, die bei jedem Fakt wirft, identische Writes (Op-Code, Bytes, Modus, Zeit) und dieselben veröffentlichten Authority-Zustände. Über den Trainer-Adapter verbindet und aktiviert eine werfende Senke genauso. Zwei Handmutanten (Flush über `setTimeout`, doppelter Write) und das Entfernen der Isolation lassen die Tests scheitern.
- [x] AK4 – Nach einem Timeout folgt kein Ziel und kein Write bis zu einer neuen Sitzung; das zeitüberschrittene Ziel wird nie wiederholt.
- [x] AK5 – Ringpuffer mit 120 000 Einträgen überschreibt die ältesten und zählt sie in `droppedEntries`.
- [x] AK6 – `summary` wie oben (`shiftToAckMs`, `ackLatencyMs`, Zähler), mit Hinweistext „not the felt resistance change“; `shiftToAckMs` an Skriptlogs mit bekannter Antwort geprüft (u. a. der Review-Lauf: Schalten 622 ms, Write und ACK 814 ms → 192 ms, Ziel → ACK 158 ms).
- [x] AK7 – Knopf „Trainerprotokoll exportieren (JSON)“ in den technischen Details der Trainerkarte; Download per Blob nur auf Klick; `parseTrainerLogExport` liest die Datei wieder ein.
- [x] AK8 – Sim-E2E: Widerstand aktivieren, schalten, exportieren; das JSON enthält `shift` → `target` → `0x11`-`write` → Erfolgs-`result` in dieser Reihenfolge (`summary.shiftToAckMs.count` ≥ 1, und `summary` stimmt mit `summarizeTrainerLog(entries)` überein).
- [x] AK9 – Keine Geheimnisse und keine personenbezogenen Daten außer dem Gerätenamen; die Geräte-ID wird bewusst nicht protokolliert.

## Testplan (`docs/10-testing.md`)

| AK                 | Ebene      | Datei                                              |
| ------------------ | ---------- | -------------------------------------------------- |
| AK1–AK4            | Unit (Rig) | `packages/ble/src/ftms/control.log.test.ts`        |
| AK1, AK2, AK5, AK6 | Unit       | `packages/ble/src/trainerLog.test.ts`              |
| AK7, AK9           | Unit (Sim) | `apps/web/src/ui/connect/trainerLogExport.test.ts` |
| AK7, AK8           | E2E (Sim)  | `apps/web/e2e/trainer-log.spec.ts`                 |

## Nutzung am Montag

1. Seite laden und bis zum Export **nicht neu laden**: Das Protokoll liegt nur im Speicher und beginnt beim Laden.
2. Geräte verbinden, Widerstand aktivieren, fahren.
3. Danach: Geräte verbinden → Trainer → Technische Details → „Trainerprotokoll exportieren (JSON)“.
4. Auswertung: `summary.shiftToAckMs` (Schalten → ACK) ist die Zahl für „< 300 ms nach Schalten“; `ackLatencyMs` (Ziel → ACK) trennt Trainer und Funk vom Takt; dazu Timeouts, Verluste und Reconnects. Gefühlte Änderung aus `sample.powerW` nach `shift`/`target`. `parseTrainerLogExport` und `summarizeTrainerLog` aus `@voltonaut/ble` lesen und rechnen die Datei nach.

## Nicht-Ziele

- Keine Speicherung über ein Neuladen hinaus, kein Upload, kein Strava.
- Keine Änderung an Steuerlogik, Takt oder Engine.
- Kein Gangwechsel-Flag am Ziel: Der `shift`-Eintrag steht davor. Ein Flag hätte `TrainerEngineUpdate` nur für das Protokoll erweitert.

## Offene Fragen / Risiken

- Nachweisstand: implementiert, softwaregeprüft (Unit, Rig, Sim-E2E), **Hardwareabnahme offen**.
- **Takt begrenzt die Latenz schon ohne Funk.** In 20 Sim-E2E-Läufen unter paralleler Playwright-Last lag Schalten → ACK bei 52–353 ms, 4 von 20 über 300 ms. Die Sim-ACKs kommen sofort; die Wartezeit entsteht vor dem Write. Trifft ein Ziel im laufenden 250-ms-Slot ein, schreibt es erst der nächste 100-ms-Tick nach Slotende: in allen 19 wartenden Fällen 299–311 ms nach dem vorherigen `0x11`-Write, konstruktionsbedingt bis 350 ms, wenn dieser Write nicht auf einem Tick lag (Lauf vom 30.11.: Write ohne Tick bei 570 ms, nächster Write bei 912 ms, also 342 ms; Schalten → ACK 305 ms). Trifft ein Ziel nach Slotende ein, geht es sofort hinaus (Review-Lauf: 256 und 258 ms Abstand). Rund 300 ms ist also der ungünstige Fall, nicht die Regel. Auf echter Hardware kommt die Funk-Laufzeit hinzu. Ob das < 300-ms-Ziel so erreichbar ist, entscheidet die Probefahrt; `shiftToAckMs` zeigt es.
- Status-Notifications werden erst ab der Freigabe abonniert (bestehendes Verhalten); vorher gibt es keine `machineStatus`-Einträge.
- Nach Reconnect und neuer Freigabe schreibt die Session das aktuelle Engine-Ziel, nicht das zeitüberschrittene. Das Protokoll unterscheidet beide über Bytes und Zeit.

## Doku-Updates

- [x] Spec · [x] Roadmap-Hinweis (Checkbox bleibt offen bis zur Fahrt) · [x] `docs/02-bluetooth.md` · [ ] ADR (keine neue Abhängigkeit, keine Leitplanke)
